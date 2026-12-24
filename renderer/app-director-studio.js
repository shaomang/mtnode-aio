"use strict";
/* ============================================================================
 * renderer/app-director-studio.js — 导演台 v3 作品首页 Dashboard & 画布中控
 *   · 作品首页（12 列可拖拽缩放吸附网格 Dashboard：本地封面/模块显隐/自由增删改查/文件同步/打开目录/安全删除）
 *   · 全局文档（全高编辑模式，支持自定义分类与自动注入提示词）
 *   · 素材库（汇总全作品全局/章节素材与生成产物 + 占位待补图 + AI 生图 + MTNode 素材库双向同步）
 *   · 作品设置（基础规格、工作目录、文件系统投影状态、打开目录、安全删除）
 *   · 画布与中控（画布双向同步 + 后端健康表 + MCP mtnode_director 状态与审计）
 * ========================================================================== */
(function () {
  const C = () => window.MTDirectorCore;
  const E = () => window.MTDirectorEngine;
  const api = () => window.api || {};

  function el(tag, cls, txt) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (txt != null) n.textContent = txt;
    return n;
  }

  function autoFitTextarea(ta, maxH) {
    if (!ta) return;
    const cap = Number(maxH) > 0 ? Number(maxH) : 220;
    ta.style.height = "auto";
    const sh = ta.scrollHeight || 0;
    if (sh > 0) {
      const next = Math.min(cap, Math.max(40, sh));
      ta.style.height = `${next}px`;
      ta.style.overflowY = sh > cap ? "auto" : "hidden";
    }
  }

  function createAutoTextarea(cls, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const ta = document.createElement("textarea");
    ta.className = cls || "dr-textarea sm dr-auto-ta";
    ta.rows = Number(o.rows) > 0 ? Number(o.rows) : 2;
    if (o.placeholder) ta.placeholder = o.placeholder;
    if (o.value !== undefined) ta.value = String(o.value == null ? "" : o.value);
    const fit = () => autoFitTextarea(ta, o.maxHeight);
    ta.addEventListener("input", fit);
    requestAnimationFrame(fit);
    return ta;
  }

  function encodeThumbPathSegs(p) {
    return String(p || "")
      .replace(/\\/g, "/")
      .split("/")
      .filter((s) => s !== "")
      .map((s) => encodeURIComponent(s))
      .join("/");
  }

  function thumbUrlOf(p, edge) {
    if (!p) return "";
    const s = String(p).trim();
    if (!s) return "";
    if (/^(?:mtnode-thumb:|data:|blob:|https?:|file:)/i.test(s)) return s;
    const e = Number(edge) > 0 ? Math.round(Number(edge)) : 400;
    if (/\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(s)) {
      if (typeof mediaPosterUrl === "function") return mediaPosterUrl(s, "", e);
      return "mtnode-thumb://video/" + encodeThumbPathSegs(s) + "?e=" + e;
    }
    if (typeof thumbUrlWithBust === "function") return thumbUrlWithBust(s, null, e);
    return "mtnode-thumb://img/" + encodeThumbPathSegs(s) + "?e=" + e;
  }

  function createThumbImg(p, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const img = document.createElement("img");
    img.loading = "lazy";
    img.decoding = "async";
    const isVid = /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(String(p || ""));
    img.src = thumbUrlOf(p, o.edge || 400);
    img.onerror = () => {
      if (!isVid && !img.dataset.fb) {
        img.dataset.fb = "1";
        const fbUrl = mediaUrlOf(p);
        if (fbUrl && fbUrl !== img.src) {
          img.src = fbUrl;
          return;
        }
      }
      if (o.container && o.fallbackText !== undefined) {
        img.replaceWith(el("span", "dr-mu dr-thumb-fb", String(o.fallbackText || "")));
      } else {
        img.style.display = "none";
      }
    };
    return img;
  }

  function mediaUrlOf(p) {
    if (!p) return "";
    try { if (api().toFileUrl) return api().toFileUrl(p); } catch (_) {}
    return p;
  }

  async function peekMediaFile(filePath, project, notify) {
    const raw = String(filePath || "").trim();
    if (!raw) {
      notify && notify("暂无可预览的本地文件", "warn");
      return false;
    }
    if (typeof openFilePeek !== "function") {
      notify && notify("文件预览面板未就绪", "warn");
      return false;
    }
    const baseDir = (project && project.workDir) || "";
    try {
      if (openFilePeek(raw, baseDir ? { base: baseDir } : undefined)) return true;
    } catch (_) {}
    if (project && project.id && typeof api().directorResolveFile === "function") {
      try {
        const res = await api().directorResolveFile({ projectId: project.id, path: raw });
        if (res && res.ok && res.path && openFilePeek(res.path, baseDir ? { base: baseDir } : undefined)) {
          return true;
        }
      } catch (_) {}
    }
    notify && notify("无法打开预览：未找到本地文件", "warn");
    return false;
  }

  function escHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function safeMdEscape(text) {
    return String(text == null ? "" : text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/"/g, "&quot;")
      .split(/\r?\n/)
      .map((line) => {
        const m = /^([ \t]*(?:>[ \t]?)+)([\s\S]*)$/.exec(line);
        if (m) return m[1] + m[2].replace(/>/g, "&gt;");
        return line.replace(/>/g, "&gt;");
      })
      .join("\n");
  }

  function decodeHtmlEntities(s) {
    return String(s == null ? "" : s)
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&#x27;/gi, "'")
      .replace(/&amp;/g, "&");
  }

  const FILE_EXT_RE_STR = "md|markdown|txt|png|jpe?g|webp|gif|bmp|svg|avif|mp4|mov|webm|mkv|avi|m4v|wav|mp3|flac|aac|ogg|json|bjson|ya?ml|py|js|mjs|cjs|ts|tsx|jsx|ps1|sh|cmd|bat|pdf|srt|edl|fcpxml|otio|csv";
  const INLINE_FILE_EXACT_RE = new RegExp(`^(?:[A-Za-z]:[\\\\/]|\\.{0,2}[\\\\/])?[\\w\\u4e00-\\u9fa5. \\/-]+\\.(?:${FILE_EXT_RE_STR})$`, "i");
  const BARE_FILE_TOKEN_RE = new RegExp(`(^|[^\\w/\\\\:@.-])((?:[A-Za-z]:[\\\\/]|\\.{1,2}[\\\\/])?(?:[\\w\\u4e00-\\u9fa5.-]+[\\\\/])*[\\w\\u4e00-\\u9fa5-]+\\.(?:${FILE_EXT_RE_STR}))(?=$|[^\\w.-])`, "gi");

  function preserveFileLinksInMd(raw) {
    const items = [];
    const lines = String(raw == null ? "" : raw).split(/\r?\n/);
    let inFence = false;
    const out = lines.map((line) => {
      if (/^\s*```/.test(line)) { inFence = !inFence; return line; }
      if (inFence) return line;
      return line.replace(/(!?)\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (full, bang, label, target) => {
        if (bang === "!") return full;
        const tgt = String(target || "").trim();
        if (/^(?:https?:|mailto:|#)/i.test(tgt)) return full;
        const isFile = /^file:\/\//i.test(tgt) || INLINE_FILE_EXACT_RE.test(tgt.split("#")[0].split("?")[0]);
        if (!isFile) return full;
        const idx = items.length;
        items.push({ label, target: tgt });
        return `\uE030DRFL${idx}\uE031`;
      });
    });
    return { md: out.join("\n"), items };
  }

  function restoreFileLinksInHtml(html, items) {
    if (!items || !items.length) return html;
    return String(html || "").replace(/\uE030DRFL(\d+)\uE031/g, (_m, idx) => {
      const it = items[Number(idx)];
      if (!it) return "";
      const refEsc = escHtml(it.target);
      return `<a href="#" class="dr-file-link" data-file-ref="${refEsc}" data-md-href="${refEsc}" title="点击在右侧预览：${refEsc}">${escHtml(it.label)}</a>`;
    });
  }

  function renderPeleDiagrams(html, editable) {
    if (!window.MTPele || typeof window.MTPele.render !== "function") return html;
    const ceAttr = editable ? ' contenteditable="false"' : "";
    let out = String(html || "").replace(
      /<pre><code class="language-(mermaid|pele|flowchart)">([\s\S]*?)<\/code><\/pre>/gi,
      (all, lang, code) => {
        const src = decodeHtmlEntities(code).trim();
        try {
          const r = window.MTPele.render(src);
          if (r && r.svg) {
            return `<div class="dr-pele" data-dr-pele-lang="${escHtml(lang.toLowerCase())}" data-dr-pele-src="${escHtml(src)}"${ceAttr} title="点击放大查看图示">${r.svg}</div>`;
          }
        } catch (_) {}
        return all;
      },
    );
    out = out.replace(
      /<pre><code>([\s\S]*?)<\/code><\/pre>/gi,
      (all, code) => {
        const src = decodeHtmlEntities(code).trim();
        const firstLine = src.split(/\r?\n/).map((l) => l.trim()).find(Boolean) || "";
        if (!/^(?:flowchart|graph|sequenceDiagram|mindmap)\b/i.test(firstLine)) return all;
        try {
          const r = window.MTPele.render(src);
          if (r && r.svg) {
            return `<div class="dr-pele" data-dr-pele-lang="mermaid" data-dr-pele-src="${escHtml(src)}"${ceAttr} title="点击放大查看图示">${r.svg}</div>`;
          }
        } catch (_) {}
        return all;
      },
    );
    return out;
  }

  function linkifyDirectorFiles(html) {
    let out = String(html || "");
    // 1. 行内 <code>文件名</code>（不在 <pre> 或 <a> 内）
    const chunks = [];
    let skipDepth = 0;
    const parts = out.split(/(<pre\b[^>]*>|<\/pre>|<a\b[^>]*>|<\/a>|<svg\b[^>]*>|<\/svg>)/gi);
    for (let i = 0; i < parts.length; i++) {
      const seg = parts[i];
      if (/^<(?:pre|a|svg)\b/i.test(seg)) { skipDepth++; chunks.push(seg); continue; }
      if (/^<\/(?:pre|a|svg)>/i.test(seg)) { skipDepth = Math.max(0, skipDepth - 1); chunks.push(seg); continue; }
      if (skipDepth > 0) { chunks.push(seg); continue; }
      let s = seg.replace(/<code>([^<]+)<\/code>/gi, (all, inner) => {
        const txt = decodeHtmlEntities(inner).trim();
        if (!txt || /\s{2,}/.test(txt) || /^https?:/i.test(txt)) return all;
        if (!INLINE_FILE_EXACT_RE.test(txt)) return all;
        if (/^v?\d+\.\d+\.\d+$/i.test(txt)) return all;
        const refEsc = escHtml(txt);
        return `<a href="#" class="dr-file-link is-code" data-file-ref="${refEsc}" data-was-code="1" title="点击在右侧预览：${refEsc}"><code>${inner}</code></a>`;
      });
      // 2. 正文纯文本中的裸文件名 / 路径（跳过标签与 <code> 内容）
      let inCode = false;
      const subParts = s.split(/(<[^>]+>)/g);
      for (let j = 0; j < subParts.length; j++) {
        const sp = subParts[j];
        if (!sp) continue;
        if (sp.charAt(0) === "<") {
          if (/^<code\b/i.test(sp)) inCode = true;
          else if (/^<\/code>/i.test(sp)) inCode = false;
          continue;
        }
        if (inCode) continue;
        subParts[j] = sp.replace(BARE_FILE_TOKEN_RE, (m, lead, fn) => {
          if (/^v?\d+\.\d+\.\d+$/i.test(fn)) return m;
          if (/^\d+\.\d+\.(?:md|txt)$/i.test(fn)) return m;
          if (/\.\.\./.test(fn) || /\.\./.test(fn)) return m;
          const refDec = decodeHtmlEntities(fn);
          const refEsc = escHtml(refDec);
          return `${lead}<a href="#" class="dr-file-link" data-file-ref="${refEsc}" title="点击在右侧预览：${refEsc}">${fn}</a>`;
        });
      }
      chunks.push(subParts.join(""));
    }
    return chunks.join("");
  }

  function renderMdHtml(raw, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const s = String(raw == null ? "" : raw);
    if (!s.trim()) return "";
    const picked = preserveFileLinksInMd(s);
    let html = "";
    if (window.MTRender && typeof window.MTRender.toHtml === "function") {
      try {
        html = window.MTRender.toHtml(picked.md, {
          fileUrl: mediaUrlOf,
          escapeHtml: safeMdEscape,
        });
      } catch (_) {}
    }
    if (!html && typeof renderMarkdown === "function") {
      try { html = renderMarkdown(picked.md); } catch (_) {}
    }
    if (!html && typeof mdToRichHtml === "function") {
      try { html = mdToRichHtml(picked.md); } catch (_) {}
    }
    if (!html) html = "<pre>" + escHtml(s) + "</pre>";
    html = restoreFileLinksInHtml(html, picked.items);
    html = renderPeleDiagrams(html, !!o.editable);
    html = linkifyDirectorFiles(html);
    return html;
  }

  async function openDirectorFileRef(ref, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const workId = (o.project && o.project.id) || o.workId || "";
    const notifyFn = typeof o.notify === "function" ? o.notify : () => {};
    if (!ref) return;
    let abs = "";
    if (api().directorResolveFile) {
      try {
        const r = await api().directorResolveFile({ workId, ref });
        if (r && r.ok && r.path) abs = r.path;
        else {
          notifyFn((r && r.error) || `未找到文件：${ref}`, "warn");
          return;
        }
      } catch (e) {
        notifyFn(`解析文件失败：${(e && e.message) || e}`, "err");
        return;
      }
    } else if (/^[A-Za-z]:[\\/]|^file:/i.test(ref)) {
      abs = ref.replace(/^file:\/\/\/?/i, "");
    }
    if (!abs) {
      notifyFn(`未找到文件：${ref}`, "warn");
      return;
    }
    if (typeof window.openFilePeek === "function") {
      window.openFilePeek(abs, { mode: "read" });
    } else {
      notifyFn(`右侧预览组件不可用：${abs}`, "warn");
    }
  }

  function wirePreviewMediaAndLinks(root, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    if (!root) return;
    root.querySelectorAll("img").forEach((im) => {
      im.loading = "lazy";
      im.decoding = "async";
      im.onerror = () => {
        if (im.dataset.fb) { im.style.display = "none"; return; }
        im.dataset.fb = "1";
        im.style.display = "none";
      };
    });
    root.querySelectorAll(".dr-pele").forEach((box) => {
      box.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const svgEl = box.querySelector("svg");
        if (!svgEl || typeof o.openModal !== "function") return;
        const rawSrc = box.getAttribute("data-dr-pele-src") || "";
        const firstLine = rawSrc.split(/\r?\n/).map((l) => l.trim()).find(Boolean) || "";
        const isFlow = /^(?:flowchart|graph)\b/i.test(firstLine);
        const srcOrientM = /^(?:flowchart|graph)\s+(TD|TB|LR|RL|BT)\b/i.exec(firstLine);
        const origOrient = srcOrientM ? srcOrientM[1].toUpperCase() : "TD";
        let orient = isFlow && (origOrient === "LR" || origOrient === "RL") ? "TD" : origOrient;
        let scale = 1.0;
        let baseW = 640;

        const wrap = el("div", "dr-pele-zoom");
        const bar = el("div", "dr-pele-zoom-bar");
        const leftG = el("div", "dr-row-nw");
        const rightG = el("div", "dr-row-nw");
        const stage = el("div", "dr-pele-zoom-stage");
        const pctLbl = el("span", "dr-mono dr-mu", "100%");
        pctLbl.style.minWidth = "44px";
        pctLbl.style.textAlign = "center";

        const applyScale = () => {
          const cur = stage.querySelector("svg");
          if (cur && baseW > 0) {
            cur.style.width = `${Math.round(baseW * scale)}px`;
            cur.style.height = "auto";
          }
          pctLbl.textContent = `${Math.round(scale * 100)}%`;
        };

        const renderZoomSvg = () => {
          if (rawSrc && window.MTPele && typeof window.MTPele.render === "function") {
            let srcNow = rawSrc;
            if (isFlow) {
              if (/^(?:flowchart|graph)\s+(?:TD|TB|LR|RL|BT)\b/im.test(srcNow)) {
                srcNow = srcNow.replace(/^(flowchart|graph)\s+(?:TD|TB|LR|RL|BT)\b/im, `$1 ${orient}`);
              } else {
                srcNow = srcNow.replace(/^(flowchart|graph)\b/im, `$1 ${orient}`);
              }
            }
            const r = window.MTPele.render(srcNow);
            if (r && r.svg) {
              stage.innerHTML = r.svg;
              baseW = Math.max(240, Number(r.width) || 640);
              applyScale();
              return;
            }
          }
          stage.innerHTML = svgEl.outerHTML;
          baseW = Math.max(240, Number(svgEl.getAttribute("width")) || 640);
          applyScale();
        };

        if (isFlow) {
          const seg = el("div", "dr-seg");
          const bTd = el("button", orient === "TD" ? "on" : "", "竖式 (TD)");
          const bLr = el("button", orient === "LR" ? "on" : "", "横式 (LR)");
          bTd.type = "button";
          bLr.type = "button";
          bTd.onclick = () => { orient = "TD"; bTd.classList.add("on"); bLr.classList.remove("on"); renderZoomSvg(); };
          bLr.onclick = () => { orient = "LR"; bLr.classList.add("on"); bTd.classList.remove("on"); renderZoomSvg(); };
          seg.append(bTd, bLr);
          leftG.appendChild(seg);
        }

        const zOut = el("button", "dr-btn xs", "−");
        const zIn = el("button", "dr-btn xs", "+");
        const zFit = el("button", "dr-btn xs", "适应");
        zOut.type = zIn.type = zFit.type = "button";
        zOut.onclick = () => { scale = Math.max(0.4, Math.round((scale - 0.2) * 10) / 10); applyScale(); };
        zIn.onclick = () => { scale = Math.min(2.8, Math.round((scale + 0.2) * 10) / 10); applyScale(); };
        zFit.onclick = () => {
          const availW = Math.max(300, (stage.clientWidth || 720) - 36);
          scale = Math.max(0.4, Math.min(1.6, Math.round((availW / baseW) * 100) / 100));
          applyScale();
        };
        rightG.append(zOut, pctLbl, zIn, zFit);
        bar.append(leftG, rightG);
        wrap.append(bar, stage);
        renderZoomSvg();

        o.openModal("流程图大图预览", wrap, [{ label: "关闭", primary: true, onClick: o.closeModal }], {
          wide: true,
          width: "min(1080px, 94vw)",
          height: "min(84vh, 780px)",
        });
      });
    });
    root.querySelectorAll("a").forEach((a) => {
      a.addEventListener("click", (ev) => {
        const fileRef = a.getAttribute("data-file-ref");
        if (fileRef) {
          ev.preventDefault();
          ev.stopPropagation();
          openDirectorFileRef(fileRef, o);
          return;
        }
        const href = String(a.getAttribute("href") || "").trim();
        if (!href || href === "#" || href.charAt(0) === "#") {
          ev.preventDefault();
          return;
        }
        ev.preventDefault();
        if (/^https?:/i.test(href) && typeof api().openExternal === "function") {
          api().openExternal(href);
        }
      });
    });
  }

  function renderMarkdownPreview(raw, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const div = el("div", "dr-md-view md" + (o.compact ? " dr-md-compact" : ""));
    const s = String(raw == null ? "" : raw);
    if (!s.trim()) {
      div.appendChild(el("div", "dr-mu", o.placeholder || "（尚未填写内容）"));
      return div;
    }
    div.innerHTML = renderMdHtml(s, { editable: false });
    wirePreviewMediaAndLinks(div, o);
    return div;
  }

  function createMarkdownEditor(opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    let mode = o.defaultMode === "source" ? "source" : "rich";
    let raw = String(o.value == null ? "" : o.value);
    let dirty = false;
    let syncTimer = 0;
    let richEl = null;
    let srcEl = null;

    const wrap = el("div", "dr-md-editor" + (o.flex ? " is-flex" : ""));
    const bar = el("div", "dr-md-bar");
    const tools = el("div", "dr-md-tools");
    const right = el("div", "dr-row-nw");
    if (o.extraRightEl) right.appendChild(o.extraRightEl);

    const seg = el("div", "dr-seg");
    const bRich = el("button", "", "Markdown");
    const bSrc = el("button", "", "源码");
    bRich.type = "button";
    bSrc.type = "button";
    bRich.title = "所见即所得 Markdown 编辑（默认）";
    bSrc.title = "切换到原始 Markdown 源码修改";
    seg.append(bRich, bSrc);
    right.appendChild(seg);
    bar.append(tools, right);

    const body = el("div", "dr-md-body");
    wrap.append(bar, body);

    const clearSyncTimer = () => {
      if (syncTimer) { clearTimeout(syncTimer); syncTimer = 0; }
    };

    const emitChange = (val) => {
      if (typeof o.onChange === "function") o.onChange(val);
    };

    const readRichMarkdown = () => {
      if (!richEl || !dirty) return raw;
      const htmlNow = String(richEl.innerHTML || "").trim();
      const textNow = String(richEl.textContent || "").trim();
      if (!textNow && !/<(?:img|hr|table|pre|svg)\b/i.test(htmlNow)) return "";
      if (typeof richToMarkdown === "function") {
        try {
          const clone = richEl.cloneNode(true);
          clone.querySelectorAll("[data-dr-pele-src]").forEach((node) => {
            const lang = node.getAttribute("data-dr-pele-lang") || "mermaid";
            const src = node.getAttribute("data-dr-pele-src") || "";
            const pre = document.createElement("pre");
            const code = document.createElement("code");
            code.className = "language-" + lang;
            code.textContent = src;
            pre.appendChild(code);
            node.replaceWith(pre);
          });
          clone.querySelectorAll("a.dr-file-link").forEach((a) => {
            const mdHref = a.getAttribute("data-md-href");
            if (mdHref) {
              a.setAttribute("href", mdHref);
              a.removeAttribute("data-file-ref");
              a.removeAttribute("data-md-href");
            } else if (a.getAttribute("data-was-code") === "1") {
              const code = a.querySelector("code");
              if (code) a.replaceWith(code);
              else a.replaceWith(document.createTextNode(a.textContent || ""));
            } else {
              a.replaceWith(document.createTextNode(a.textContent || ""));
            }
          });
          const md = richToMarkdown(clone);
          if (md != null) return String(md);
        } catch (_) {}
      }
      return String(richEl.innerText || "");
    };

    const flushRich = () => {
      clearSyncTimer();
      if (mode === "rich" && richEl && dirty) {
        raw = readRichMarkdown();
        emitChange(raw);
      }
    };

    const markRichDirty = () => {
      dirty = true;
      clearSyncTimer();
      syncTimer = setTimeout(() => {
        syncTimer = 0;
        if (mode === "rich" && richEl) {
          raw = readRichMarkdown();
          emitChange(raw);
        }
      }, 160);
    };

    const wrapSelectionTag = (tag) => {
      if (!richEl) return;
      const sel = window.getSelection();
      if (!sel || !sel.rangeCount || !richEl.contains(sel.anchorNode)) return;
      const r = sel.getRangeAt(0);
      const node = document.createElement(tag);
      node.appendChild(r.extractContents());
      if (!node.textContent) node.textContent = "code";
      r.insertNode(node);
      r.setStartAfter(node);
      r.collapse(true);
      sel.removeAllRanges();
      sel.addRange(r);
      markRichDirty();
    };

    const insertCodeBlock = () => {
      if (!richEl) return;
      const sel = window.getSelection();
      const txt = sel && sel.rangeCount && richEl.contains(sel.anchorNode) ? sel.toString() : "";
      const html = `<pre><code>${escHtml(txt || "代码")}</code></pre><p><br></p>`;
      const frag = document.createRange().createContextualFragment(html);
      const last = frag.lastChild;
      if (sel && sel.rangeCount && richEl.contains(sel.anchorNode)) {
        const r = sel.getRangeAt(0);
        r.deleteContents();
        r.insertNode(frag);
        if (last) {
          const nr = document.createRange();
          nr.setStart(last, 0);
          nr.collapse(true);
          sel.removeAllRanges();
          sel.addRange(nr);
        }
      } else {
        richEl.appendChild(frag);
      }
      markRichDirty();
    };

    const execRich = (action) => {
      if (!richEl) return;
      try { richEl.focus(); } catch (_) {}
      const cmd = (c, v) => {
        try { document.execCommand(c, false, v); } catch (_) {}
        markRichDirty();
      };
      switch (action) {
        case "h1":
        case "h2":
        case "h3": return cmd("formatBlock", action);
        case "p": return cmd("formatBlock", "p");
        case "bold": return cmd("bold");
        case "italic": return cmd("italic");
        case "strike": return cmd("strikeThrough");
        case "quote": return cmd("formatBlock", "blockquote");
        case "ul": return cmd("insertUnorderedList");
        case "ol": return cmd("insertOrderedList");
        case "inlineCode": return wrapSelectionTag("code");
        case "code": return insertCodeBlock();
        case "undo": return cmd("undo");
        case "redo": return cmd("redo");
      }
    };

    const mkTool = (act, label, title, html) => {
      const b = el("button", "rv-tool");
      b.type = "button";
      b.title = title || label;
      if (html) b.innerHTML = html;
      else b.textContent = label;
      b.addEventListener("mousedown", (ev) => ev.preventDefault());
      b.onclick = (ev) => { ev.preventDefault(); ev.stopPropagation(); execRich(act); };
      tools.appendChild(b);
    };
    const mkSep = () => tools.appendChild(el("i", "rv-tool-sep"));

    mkTool("h1", "H1", "一级标题");
    mkTool("h2", "H2", "二级标题");
    mkTool("h3", "H3", "三级标题");
    mkTool("p", "¶", "正文段落");
    mkSep();
    mkTool("bold", "B", "加粗", "<b>B</b>");
    mkTool("italic", "I", "斜体", "<i>I</i>");
    mkTool("strike", "S", "删除线", "<s>S</s>");
    mkTool("quote", "❝", "引用");
    mkSep();
    mkTool("ul", "•≡", "无序列表");
    mkTool("ol", "1.", "有序列表");
    mkSep();
    mkTool("inlineCode", "⟨⟩", "行内代码");
    mkTool("code", "{;}", "代码块");
    mkSep();
    mkTool("undo", "↶", "撤销");
    mkTool("redo", "↷", "重做");

    const renderSurface = (autoFocus) => {
      clearSyncTimer();
      body.innerHTML = "";
      richEl = null;
      srcEl = null;
      bRich.classList.toggle("on", mode === "rich");
      bSrc.classList.toggle("on", mode === "source");
      tools.style.display = mode === "rich" ? "flex" : "none";

      if (mode === "source") {
        const ta = el("textarea", "dr-textarea dr-mono dr-md-src");
        ta.spellcheck = false;
        ta.placeholder = o.placeholder || "在此输入 Markdown 源码…";
        if (!o.flex && o.minHeight) ta.style.minHeight = `${o.minHeight}px`;
        ta.value = raw;
        if (window.MTMdEdit && typeof window.MTMdEdit.bindSource === "function") {
          try { window.MTMdEdit.bindSource(ta); } catch (_) {}
        }
        ta.addEventListener("input", () => {
          raw = ta.value;
          dirty = true;
          emitChange(raw);
        });
        body.appendChild(ta);
        srcEl = ta;
        if (autoFocus) { try { ta.focus(); } catch (_) {} }
      } else {
        const ed = el("div", "dr-md-rich dr-md-view md");
        ed.contentEditable = "true";
        ed.spellcheck = false;
        ed.setAttribute("role", "textbox");
        ed.setAttribute("aria-multiline", "true");
        ed.setAttribute("data-placeholder", o.placeholder || "在此直接编辑 Markdown 内容…");
        if (!o.flex && o.minHeight) ed.style.minHeight = `${o.minHeight}px`;
        ed.innerHTML = renderMdHtml(raw, { editable: true }) || "<p><br></p>";
        wirePreviewMediaAndLinks(ed, o);
        if (window.MTMdEdit && typeof window.MTMdEdit.bindRich === "function") {
          try { window.MTMdEdit.bindRich(ed); } catch (_) {}
        }
        ed.addEventListener("paste", (ev) => {
          if (ev.__mtMdPaste) return;
          const dt = ev.clipboardData;
          const t = dt ? dt.getData("text/plain") : "";
          if (!t) return;
          ev.preventDefault();
          try { document.execCommand("insertText", false, t); } catch (_) {}
          markRichDirty();
        });
        ed.addEventListener("input", markRichDirty);
        ed.addEventListener("blur", flushRich);
        body.appendChild(ed);
        richEl = ed;
        if (autoFocus) { try { ed.focus(); } catch (_) {} }
      }
    };

    const getValue = () => {
      if (mode === "source" && srcEl) {
        raw = srcEl.value;
        return raw;
      }
      if (mode === "rich" && richEl && dirty) {
        raw = readRichMarkdown();
      }
      return raw;
    };

    const setValue = (nextMd) => {
      clearSyncTimer();
      raw = String(nextMd == null ? "" : nextMd);
      dirty = false;
      renderSurface(false);
    };

    const setMode = (nextMode) => {
      const target = nextMode === "source" ? "source" : "rich";
      if (target === mode) return;
      raw = getValue();
      mode = target;
      dirty = false;
      renderSurface(true);
      if (typeof o.onModeChange === "function") o.onModeChange(mode);
    };

    bRich.onclick = () => setMode("rich");
    bSrc.onclick = () => setMode("source");
    renderSurface(false);

    return {
      el: wrap,
      getValue,
      setValue,
      getMode: () => mode,
      setMode,
    };
  }

  function copyText(txt, okMsg, notify) {
    if (!txt) return;
    if (typeof appClipboardWrite === "function") {
      appClipboardWrite(String(txt));
      notify && notify(okMsg || "已复制", "ok");
    }
  }

  let _mcpPopEl = null;
  let _mcpPopCleanup = null;

  function closeMcpPromptPopover() {
    if (_mcpPopCleanup) {
      try { _mcpPopCleanup(); } catch (_) {}
      _mcpPopCleanup = null;
    }
    if (_mcpPopEl && _mcpPopEl.parentNode) {
      _mcpPopEl.parentNode.removeChild(_mcpPopEl);
    }
    _mcpPopEl = null;
  }

  function showMcpPromptPopover({ title, text, anchorEl, badge, notify } = {}) {
    const content = String(text == null ? "" : text);
    if (!content) return null;
    let copied = false;
    try {
      if (typeof appClipboardWrite === "function") {
        appClipboardWrite(content);
        copied = true;
      }
    } catch (_) {}
    if (typeof document === "undefined" || !document.body) {
      if (notify && copied) notify(`已复制：${title || "MCP 指令"}`, "ok");
      return null;
    }
    closeMcpPromptPopover();

    const pop = el("div", "dr-mcp-pop");
    pop.setAttribute("role", "status");
    pop.setAttribute("aria-live", "polite");

    const hd = el("div", "dr-mcp-pop-hd");
    const ttl = el("strong", "dr-mcp-pop-title", title || "MCP 指令已生成");
    const bdg = el("span", "dr-mcp-pop-badge", badge || (copied ? "✓ 已自动复制到剪贴板" : "请手动复制"));
    const hdActs = el("div", "dr-row-nw");
    const copyBtn = el("button", "dr-btn xs pri", "复制");
    copyBtn.type = "button";
    copyBtn.onclick = (ev) => {
      ev.stopPropagation();
      try {
        if (typeof appClipboardWrite === "function") appClipboardWrite(content);
        bdg.textContent = "✓ 已复制到剪贴板";
        notify && notify("已重新复制到剪贴板", "ok");
      } catch (_) {}
    };
    const closeBtn = el("button", "dr-btn xs", "✕");
    closeBtn.type = "button";
    closeBtn.onclick = (ev) => {
      ev.stopPropagation();
      closeMcpPromptPopover();
    };
    hdActs.append(copyBtn, closeBtn);
    hd.append(ttl, bdg, hdActs);

    // 严格使用只读 <pre>（无任何 input/textarea/select），属于瞬时提示小窗
    const pre = el("pre", "dr-mcp-pop-pre", content);
    const ft = el("div", "dr-mcp-pop-ft", "可直接粘贴给第三方 Agent 调用 · 点击窗口外任意处或按 Esc 关闭");
    pop.append(hd, pre, ft);
    document.body.appendChild(pop);

    // 智能定位到锚点附近并钳制在视口内
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    const pw = Math.min(540, vw - 24);
    pop.style.width = `${pw}px`;
    const pr = pop.getBoundingClientRect();
    let left = Math.round((vw - pr.width) / 2);
    let top = Math.round((vh - pr.height) / 2);
    if (anchorEl && typeof anchorEl.getBoundingClientRect === "function") {
      const ar = anchorEl.getBoundingClientRect();
      if (ar.width || ar.height) {
        left = Math.round(Math.min(vw - pr.width - 12, Math.max(12, ar.left)));
        const below = ar.bottom + 8;
        const above = ar.top - pr.height - 8;
        top = below + pr.height <= vh - 12 ? below : (above >= 12 ? above : Math.max(12, vh - pr.height - 12));
      }
    }
    pop.style.left = `${Math.max(12, left)}px`;
    pop.style.top = `${Math.max(12, top)}px`;

    const onOutside = (ev) => {
      if (!_mcpPopEl) return;
      if (_mcpPopEl.contains(ev.target)) return;
      if (anchorEl && anchorEl.contains && anchorEl.contains(ev.target)) return;
      closeMcpPromptPopover();
    };
    const onKey = (ev) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        closeMcpPromptPopover();
      }
    };
    const timer = setTimeout(() => {
      document.addEventListener("pointerdown", onOutside, true);
      document.addEventListener("keydown", onKey, true);
    }, 0);
    _mcpPopEl = pop;
    _mcpPopCleanup = () => {
      clearTimeout(timer);
      document.removeEventListener("pointerdown", onOutside, true);
      document.removeEventListener("keydown", onKey, true);
    };
    return pop;
  }

  /* ── 单实例卡片音频试听器（避免多个音频叠播或切页后继续发声）──────────── */
  let _cardAudioEl = null;
  let _cardAudioPath = "";
  let _cardAudioBtn = null;

  function stopCardAudio() {
    if (_cardAudioBtn) {
      _cardAudioBtn.textContent = "▶";
      _cardAudioBtn.classList.remove("is-playing");
      _cardAudioBtn = null;
    }
    if (_cardAudioEl) {
      try {
        _cardAudioEl.pause();
        _cardAudioEl.removeAttribute("src");
        _cardAudioEl.load();
      } catch (_) {}
      _cardAudioEl = null;
    }
    _cardAudioPath = "";
  }

  function toggleCardAudio(filePath, btnEl, notify) {
    const p = String(filePath || "").trim();
    if (!p) { notify && notify("暂无可试听的音频文件", "warn"); return; }
    if (_cardAudioEl && _cardAudioPath === p && !_cardAudioEl.paused) {
      stopCardAudio();
      return;
    }
    stopCardAudio();
    const audio = new Audio();
    audio.src = mediaUrlOf(p);
    _cardAudioEl = audio;
    _cardAudioPath = p;
    if (btnEl) {
      _cardAudioBtn = btnEl;
      btnEl.textContent = "⏸";
      btnEl.classList.add("is-playing");
    }
    audio.addEventListener("ended", () => { if (_cardAudioEl === audio) stopCardAudio(); });
    audio.addEventListener("error", () => {
      if (_cardAudioEl === audio) stopCardAudio();
      notify && notify("音频无法播放，请检查文件路径", "warn");
    });
    const pr = audio.play();
    if (pr && typeof pr.catch === "function") {
      pr.catch(() => {
        if (_cardAudioEl === audio) stopCardAudio();
        notify && notify("音频播放失败", "warn");
      });
    }
  }

  function parseSunoPromptIntoProfile(promptText, negText, ap) {
    const raw = String(promptText || "").trim();
    if (!raw || !ap) return false;
    const styleM = raw.match(/(?:^|\n)\s*(?:style|styles|风格)\s*[:：]\s*([^\n]+)/i);
    const titleM = raw.match(/(?:^|\n)\s*(?:title|标题|曲名)\s*[:：]\s*([^\n]+)/i);
    const lyricsM = raw.match(/(?:^|\n)\s*(?:lyrics|歌词)\s*[:：]\s*([\s\S]+)$/i);
    if (styleM) ap.styleTags = styleM[1].trim();
    if (titleM) ap.title = titleM[1].trim();
    if (lyricsM) {
      ap.lyrics = lyricsM[1].trim();
      ap.instrumental = false;
    } else if (/\[(verse|chorus|bridge|intro|outro)/i.test(raw)) {
      const idx = raw.search(/\[(verse|chorus|bridge|intro|outro)/i);
      if (idx > 0 && !styleM) ap.styleTags = raw.slice(0, idx).replace(/[\s,，]+$/, "").trim();
      ap.lyrics = raw.slice(idx).trim();
      ap.instrumental = false;
    } else if (!styleM) {
      ap.styleTags = raw.replace(/\s+/g, " ").trim();
    }
    if (negText && String(negText).trim()) ap.negativeTags = String(negText).trim();
    return true;
  }

  /* ── 通用瞬时右键菜单 & 持久化重命名/确认弹窗 ──────────────────────────── */
  let activeCtxState = null;

  function closeContextMenu() {
    if (!activeCtxState) return;
    const st = activeCtxState;
    activeCtxState = null;
    if (st.anchorEl && st.anchorEl.classList) st.anchorEl.classList.remove("dr-ctx-active");
    if (st.menu && st.menu.parentNode) st.menu.parentNode.removeChild(st.menu);
    document.removeEventListener("mousedown", st.onOutside, true);
    document.removeEventListener("keydown", st.onKey, true);
    document.removeEventListener("scroll", st.onScroll, true);
    window.removeEventListener("resize", st.onWinClose);
    window.removeEventListener("blur", st.onWinClose);
  }

  function openContextMenu(ev, items, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    if (o.ignoreInputs !== false && ev && ev.target && typeof ev.target.closest === "function") {
      if (ev.target.closest("input, textarea, select, [contenteditable='true']")) return;
    }
    if (ev && typeof ev.preventDefault === "function") ev.preventDefault();
    if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
    closeContextMenu();

    const raw = (Array.isArray(items) ? items : []).filter(Boolean);
    const cleaned = [];
    for (const it of raw) {
      if (it.sep) {
        if (cleaned.length && !cleaned[cleaned.length - 1].sep && !cleaned[cleaned.length - 1].header) {
          cleaned.push(it);
        }
      } else {
        cleaned.push(it);
      }
    }
    while (cleaned.length && cleaned[cleaned.length - 1].sep) cleaned.pop();
    if (!cleaned.length || !cleaned.some((x) => !x.sep && !x.header)) return;

    const menu = el("div", "dr-ctx-menu");
    menu.setAttribute("role", "menu");
    cleaned.forEach((it) => {
      if (it.sep) {
        menu.appendChild(el("div", "dr-ctx-sep"));
        return;
      }
      if (it.header) {
        const hd = el("div", "dr-ctx-header", it.header);
        hd.title = it.header;
        menu.appendChild(hd);
        return;
      }
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "dr-ctx-item" + (it.danger ? " is-danger" : "");
      btn.setAttribute("role", "menuitem");
      btn.disabled = !!it.disabled;
      if (it.title) btn.title = it.title;
      const ico = el("span", "dr-ctx-ico", it.icon || "");
      const lbl = el("span", "dr-ctx-lbl", it.label || "");
      btn.append(ico, lbl);
      if (it.shortcut) btn.appendChild(el("span", "dr-ctx-k", it.shortcut));
      btn.onclick = (e) => {
        e.stopPropagation();
        if (btn.disabled) return;
        closeContextMenu();
        if (typeof it.onClick === "function") it.onClick();
      };
      menu.appendChild(btn);
    });

    menu.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    document.body.appendChild(menu);

    const x = ev && Number.isFinite(Number(ev.clientX)) ? Number(ev.clientX) : 120;
    const y = ev && Number.isFinite(Number(ev.clientY)) ? Number(ev.clientY) : 120;
    const rect = menu.getBoundingClientRect();
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    const left = Math.max(8, Math.min(x, vw - Math.max(rect.width, 168) - 8));
    const top = Math.max(8, Math.min(y, vh - Math.max(rect.height, 40) - 8));
    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(top)}px`;

    const anchorEl = o.anchorEl || (ev && ev.currentTarget) || null;
    if (anchorEl && anchorEl.classList) anchorEl.classList.add("dr-ctx-active");

    const onOutside = (e) => {
      if (e && e.target && menu.contains(e.target)) return;
      closeContextMenu();
    };
    const onKey = (e) => {
      if (!e || e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      closeContextMenu();
    };
    const onScroll = (e) => {
      if (e && e.target && menu.contains(e.target)) return;
      closeContextMenu();
    };
    const onWinClose = () => closeContextMenu();

    activeCtxState = { menu, anchorEl, onOutside, onKey, onScroll, onWinClose };
    setTimeout(() => {
      if (!activeCtxState || activeCtxState.menu !== menu) return;
      document.addEventListener("mousedown", onOutside, true);
      document.addEventListener("keydown", onKey, true);
      document.addEventListener("scroll", onScroll, true);
      window.addEventListener("resize", onWinClose);
      window.addEventListener("blur", onWinClose);
    }, 0);
  }

  function openRenameModal({ openModal, closeModal, title, label, value, placeholder, allowEmpty, onConfirm }) {
    if (typeof openModal !== "function") return;
    const bd = el("div", "dr-col");
    bd.style.gap = "8px";
    if (label) bd.appendChild(el("div", "dr-mu", label));
    const inp = el("input", "dr-input");
    inp.style.width = "100%";
    inp.value = String(value == null ? "" : value);
    if (placeholder) inp.placeholder = placeholder;
    bd.appendChild(inp);

    const submit = () => {
      const next = inp.value.trim();
      if (!allowEmpty && !next) return;
      closeModal && closeModal();
      if (typeof onConfirm === "function") onConfirm(next);
    };
    inp.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        submit();
      }
    });
    openModal(title || "重命名", bd, [
      { label: "取消", onClick: closeModal },
      { label: "确定", primary: true, onClick: submit },
    ]);
    requestAnimationFrame(() => {
      try { inp.focus(); inp.select(); } catch (_) {}
    });
  }

  function openConfirmModal({ openModal, closeModal, title, message, confirmLabel, danger, onConfirm }) {
    if (typeof openModal !== "function") return;
    const bd = el("div", "dr-col");
    const msg = el("div", "", message || "确定执行该操作吗？");
    msg.style.lineHeight = "1.55";
    bd.appendChild(msg);
    openModal(title || "确认操作", bd, [
      { label: "取消", onClick: closeModal },
      {
        label: confirmLabel || "确定",
        primary: !danger,
        danger: !!danger,
        onClick: () => {
          closeModal && closeModal();
          if (typeof onConfirm === "function") onConfirm();
        },
      },
    ]);
  }

  function revealFileInExplorer(filePath, notify) {
    const p = String(filePath || "").trim();
    if (!p) { notify && notify("暂无可定位的本地文件", "warn"); return; }
    if (typeof api().shellShowItem === "function") {
      try {
        api().shellShowItem(p);
        notify && notify("已在资源管理器中定位文件", "ok");
      } catch (e) {
        notify && notify("打开资源管理器失败：" + ((e && e.message) || e), "err");
      }
    } else {
      notify && notify("当前环境不支持定位本地文件", "warn");
    }
  }

  function reindexChapters(project) {
    (project.chapters || []).forEach((c, i) => { if (c) c.index = i + 1; });
  }

  function duplicateChapter(project, ch) {
    const cp = C().clone(ch);
    cp.id = C().uid("ch");
    cp.title = `${ch.title || "章节"} 副本`;
    if (Array.isArray(cp.docs)) cp.docs.forEach((d) => { if (d) d.id = C().uid("doc"); });
    if (Array.isArray(cp.assets)) cp.assets.forEach((a) => { if (a) a.id = C().uid("ast"); });
    const shotIdMap = new Map();
    if (Array.isArray(cp.shots)) {
      cp.shots.forEach((s) => {
        if (!s) return;
        const oldId = s.id;
        s.id = C().uid("shot");
        shotIdMap.set(oldId, s.id);
        if (Array.isArray(s.subShots)) s.subShots.forEach((ss) => { if (ss) ss.id = C().uid("sub"); });
        if (Array.isArray(s.takes)) s.takes.forEach((tk) => { if (tk) tk.id = C().uid("take"); });
        if (s.selectedTakeId && !s.takes.some((t) => t && t.id === s.selectedTakeId)) {
          s.selectedTakeId = (s.takes[0] && s.takes[0].id) || "";
        }
      });
    }
    if (cp.timeline && Array.isArray(cp.timeline.clips)) {
      cp.timeline.clips.forEach((cl) => {
        if (!cl) return;
        cl.id = C().uid("clip");
        if (cl.fromShotId && shotIdMap.has(cl.fromShotId)) cl.fromShotId = shotIdMap.get(cl.fromShotId);
      });
    }
    const idx = project.chapters.findIndex((c) => c && c.id === ch.id);
    project.chapters.splice(idx >= 0 ? idx + 1 : project.chapters.length, 0, cp);
    reindexChapters(project);
    return cp;
  }

  function duplicateGlobalDoc(project, doc) {
    const cp = C().clone(doc);
    cp.id = C().uid("doc");
    cp.title = `${doc.title || "未命名文档"} 副本`;
    cp.rev = 1;
    cp.updatedAt = C().nowIso();
    const idx = project.global.docs.findIndex((d) => d && d.id === doc.id);
    project.global.docs.splice(idx >= 0 ? idx + 1 : project.global.docs.length, 0, cp);
    for (const ch of project.chapters || []) {
      if (Array.isArray(ch.activatedGlobalDocIds) && ch.activatedGlobalDocIds.includes(doc.id) && !ch.activatedGlobalDocIds.includes(cp.id)) {
        ch.activatedGlobalDocIds.push(cp.id);
      }
    }
    return cp;
  }

  function ensureDash(project) {
    C().ensureDashboardGridLayout(project);
    return project.dashboard;
  }

  /* ── 安全删除作品弹窗（persistent，默认不勾选移至回收站）────────────────── */
  function openDeleteWorkModal(ctx) {
    const { project, notify, openModal, closeModal } = ctx;
    const bd = el("div", "dr-col");
    bd.appendChild(el("div", "", `确定删除作品「${project.name || "未命名作品"}」？`));
    const hint = el("div", "dr-mu", "默认仅从作品列表中移除记录，本地源文件完整保留在磁盘上。");
    hint.style.lineHeight = "1.5";
    bd.appendChild(hint);

    const chkRow = el("label", "dr-row-nw dr-card");
    chkRow.style.cssText = "padding:8px 10px;margin-top:6px;cursor:pointer;";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = false;
    const txt = el("span", "", "同时删除关联源文件（移至系统回收站）");
    chkRow.append(cb, txt);
    bd.appendChild(chkRow);

    const extraWarn = el("div", "dr-mu", "勾选后将把作品目录（及已同步的 .mtnode-director 镜像）移至系统回收站，可在回收站中恢复。");
    extraWarn.style.fontSize = "11px";
    bd.appendChild(extraWarn);

    openModal("删除作品", bd, [
      { label: "取消", onClick: closeModal },
      {
        label: "确认删除",
        danger: true,
        onClick: async () => {
          const deleteFiles = !!cb.checked;
          const r = await api().directorDeleteProject({ id: project.id, deleteFiles });
          if (!r || !r.ok) {
            notify((r && r.error) || "删除作品失败", "err");
            return;
          }
          closeModal();
          notify(deleteFiles ? "已删除作品并将关联源文件移至回收站" : "已从列表移除作品（本地源文件已保留）", "ok");
          await ctx.refreshProjects();
        },
      },
    ]);
  }

  async function openProjectFolderAction(project, notify) {
    if (!api().directorOpenFolder) {
      notify("缺少打开项目文件夹接口", "err");
      return;
    }
    const r = await api().directorOpenFolder({ workId: project.id });
    if (!r || !r.ok) {
      notify((r && r.error) || "打开项目文件夹失败", "err");
    }
  }

  /* ── 全局文档编辑弹窗（persistent，支持自由增删改查 + 自定义分类 + 网格尺寸）── */
  function openDocEditorModal(ctx, docObj, isNew) {
    const { project, saveProject, rerender, notify, openModal, closeModal } = ctx;
    ensureDash(project);
    const d = docObj
      ? docObj
      : C().createDefaultDoc({ category: "custom", title: "新全局内容", showOnDashboard: true });

    const bd = el("div", "dr-col");
    const grid = el("div", "dr-kv");

    grid.appendChild(el("span", "dr-mu", "标题"));
    const nm = el("input", "dr-input sm");
    nm.value = d.title || "";
    nm.placeholder = "例如：总方案 / 分镜铁律 / 商单植入规范";
    grid.appendChild(nm);

    grid.appendChild(el("span", "dr-mu", "预设分类"));
    const catSel = el("select", "dr-select sm");
    C().GLOBAL_DOC_CATS.forEach((c) => {
      const o = el("option", "", c.label);
      o.value = c.id;
      if (d.category === c.id) o.selected = true;
      catSel.appendChild(o);
    });
    grid.appendChild(catSel);

    grid.appendChild(el("span", "dr-mu", "自定义分类名"));
    const clInp = el("input", "dr-input sm");
    clInp.value = d.categoryLabel || "";
    clInp.placeholder = "可选，留空使用预设分类名（迎合任意作品类型）";
    grid.appendChild(clInp);

    grid.appendChild(el("span", "dr-mu", "首页显示"));
    const layRow = el("div", "dr-row");
    const showL = el("label", "dr-row-nw");
    const showC = document.createElement("input"); showC.type = "checkbox"; showC.checked = d.showOnDashboard !== false;
    showL.append(showC, el("span", "dr-mu", "陈列在首页网格"));
    const injL = el("label", "dr-row-nw");
    const injC = document.createElement("input"); injC.type = "checkbox"; injC.checked = !!d.injectToPrompt;
    injL.append(injC, el("span", "dr-mu", "自动注入分镜编译"));
    layRow.append(showL, injL);
    grid.appendChild(layRow);
    bd.appendChild(grid);

    const bar = el("div", "dr-row dr-between");
    bar.style.marginTop = "6px";
    bar.appendChild(el("span", "dr-lbl", "正文内容（默认 Markdown 编辑，右上角可切换源码 · 自动同步至 global/*.md）"));
    const impBtn = el("button", "dr-btn xs", "导入本地 .md/.txt");
    const mdEd = createMarkdownEditor({
      value: d.content || "",
      placeholder: "在此编写内容（支持 Markdown，可右上角切换源码）…",
      minHeight: 280,
      defaultMode: "rich",
      project,
      notify,
      openModal,
      closeModal,
    });
    impBtn.onclick = async () => {
      const pick = await api().directorPickFile({ title: "导入文本内容", filters: [{ name: "Docs", extensions: ["md", "txt"] }] });
      if (!pick || pick.canceled || !pick.path) return;
      if (!api().fileReadText) { notify("缺少 fileReadText 接口", "err"); return; }
      const txt = await api().fileReadText(pick.path);
      const content = typeof txt === "string" ? txt : (txt && txt.text) || "";
      mdEd.setValue(content);
      if (!nm.value.trim()) nm.value = pick.path.split(/[\\/]/).pop().replace(/\.[^.]+$/, "");
      notify("已导入文本", "ok");
    };
    bar.appendChild(impBtn);
    bd.append(bar, mdEd.el);

    const btns = [];
    if (!isNew) {
      btns.push({
        label: "删除该项",
        danger: true,
        onClick: () => {
          project.global.docs = project.global.docs.filter((x) => x.id !== d.id);
          for (const ch of project.chapters || []) {
            ch.activatedGlobalDocIds = (ch.activatedGlobalDocIds || []).filter((x) => x !== d.id);
          }
          saveProject();
          closeModal();
          rerender();
          notify("已删除全局内容", "ok");
        },
      });
    }
    btns.push({ label: "取消", onClick: closeModal });
    btns.push({
      label: isNew ? "添加到作品" : "保存并同步",
      primary: true,
      onClick: () => {
        d.title = nm.value.trim() || "未命名文档";
        d.category = catSel.value;
        d.categoryLabel = clInp.value.trim();
        d.showOnDashboard = showC.checked;
        d.injectToPrompt = injC.checked;
        d.content = mdEd.getValue();
        d.updatedAt = C().nowIso();
        if (isNew) {
          d.grid = null;
          project.global.docs.push(d);
        } else {
          d.rev = Math.max(1, Number(d.rev) || 1) + 1;
        }
        C().ensureDashboardGridLayout(project);
        saveProject();
        closeModal();
        rerender();
        notify(isNew ? "已新增全局内容" : "已保存并同步文件", "ok");
      },
    });
    openModal(isNew ? "新增全局内容" : `编辑全局内容 · ${d.title}`, bd, btns, { wide: true });
  }

  /* ── Persistent「首页设置」弹窗（显隐 + 网格宽高 + 一键重排）─────────── */
  function openCustomizeDashboardModal(ctx) {
    const { project, saveProject, rerender, notify, openModal, closeModal } = ctx;
    const dash = ensureDash(project);
    const localDash = C().clone(dash);
    const docsDraft = C().sortDocsByGrid(project.global.docs).map((d) => ({
      docId: d.id,
      title: d.title,
      cat: C().docCategoryLabelOf(d),
      showOnDashboard: d.showOnDashboard !== false,
      w: (d.grid && d.grid.w) || 6,
      h: (d.grid && d.grid.h) || 4,
    }));

    const bd = el("div", "dr-col");
    bd.appendChild(el("div", "dr-lbl", "内置看板模块（12 列吸附网格，也可直接在首页拖拽标题与边角缩放）"));
    const modWrap = el("div", "dr-col");
    const addModRow = (label, checked, onChk, gridKey) => {
      const r = el("div", "dr-row dr-between dr-card");
      r.style.padding = "6px 10px";
      const lb = el("label", "dr-row-nw");
      const cb = document.createElement("input"); cb.type = "checkbox"; cb.checked = checked;
      cb.onchange = () => onChk(cb.checked);
      lb.append(cb, el("span", "", label));
      r.appendChild(lb);
      if (gridKey) {
        const g = localDash[gridKey] || { w: 12, h: 3 };
        const right = el("div", "dr-row-nw");
        const wI = el("input", "dr-input sm dr-mono"); wI.type = "number"; wI.min = "3"; wI.max = "12"; wI.style.width = "54px"; wI.value = String(g.w);
        wI.onchange = () => { g.w = Math.max(3, Math.min(12, Math.round(Number(wI.value) || 12))); localDash[gridKey] = g; };
        const hI = el("input", "dr-input sm dr-mono"); hI.type = "number"; hI.min = "2"; hI.max = "12"; hI.style.width = "54px"; hI.value = String(g.h);
        hI.onchange = () => { g.h = Math.max(2, Math.min(12, Math.round(Number(hI.value) || 3))); localDash[gridKey] = g; };
        right.append(el("span", "dr-mu", "宽"), wI, el("span", "dr-mu", "高"), hI);
        r.appendChild(right);
      }
      modWrap.appendChild(r);
    };
    addModRow("作品封面横幅", localDash.showCover !== false, (v) => { localDash.showCover = v; });
    addModRow("作品规格与进度 KPI", localDash.showSpecs !== false, (v) => { localDash.showSpecs = v; });
    addModRow("章节一览（第 X 章 / 集）", localDash.showChapters !== false, (v) => { localDash.showChapters = v; }, "chaptersGrid");
    addModRow("素材精选画廊", localDash.showAssets !== false, (v) => { localDash.showAssets = v; }, "assetsGrid");
    bd.appendChild(modWrap);

    bd.appendChild(el("div", "dr-lbl", "全局文档卡片显隐与网格尺寸（W: 3-12 列 · H: 2-12 行）"));
    if (!docsDraft.length) {
      bd.appendChild(el("div", "dr-mu", "暂无全局文档，可点击左下角新增。"));
    } else {
      const listEl = el("div", "dr-col");
      docsDraft.forEach((it) => {
        const r = el("div", "dr-row dr-between dr-card");
        r.style.padding = "6px 10px";
        const lb = el("label", "dr-row-nw");
        const cb = document.createElement("input"); cb.type = "checkbox"; cb.checked = it.showOnDashboard;
        cb.onchange = () => { it.showOnDashboard = cb.checked; };
        lb.append(cb, el("span", "", it.title), el("span", "dr-chip", it.cat));
        const ctrl = el("div", "dr-row-nw");
        const wI = el("input", "dr-input sm dr-mono"); wI.type = "number"; wI.min = "3"; wI.max = "12"; wI.style.width = "54px"; wI.value = String(it.w);
        wI.onchange = () => { it.w = Math.max(3, Math.min(12, Math.round(Number(wI.value) || 6))); };
        const hI = el("input", "dr-input sm dr-mono"); hI.type = "number"; hI.min = "2"; hI.max = "12"; hI.style.width = "54px"; hI.value = String(it.h);
        hI.onchange = () => { it.h = Math.max(2, Math.min(12, Math.round(Number(hI.value) || 4))); };
        ctrl.append(el("span", "dr-mu", "宽"), wI, el("span", "dr-mu", "高"), hI);
        r.append(lb, ctrl);
        listEl.appendChild(r);
      });
      bd.appendChild(listEl);
    }

    openModal("首页设置", bd, [
      {
        label: "删除作品",
        danger: true,
        onClick: () => { closeModal(); openDeleteWorkModal(ctx); },
      },
      {
        label: "+ 新增全局内容",
        onClick: () => { closeModal(); openDocEditorModal(ctx, null, true); },
      },
      {
        label: "重置网格排布",
        onClick: () => {
          C().ensureDashboardGridLayout(project, { reset: true });
          saveProject();
          closeModal();
          rerender();
          notify("已重置首页网格排布", "ok");
        },
      },
      { label: "取消", onClick: closeModal },
      {
        label: "保存首页布局",
        primary: true,
        onClick: () => {
          project.dashboard = C().createDefaultDashboard(localDash);
          for (const lay of docsDraft) {
            const target = project.global.docs.find((d) => d.id === lay.docId);
            if (!target) continue;
            target.showOnDashboard = !!lay.showOnDashboard;
            target.grid = C().normalizeGridRect(Object.assign({}, target.grid || { x: 0, y: 0 }, { w: lay.w, h: lay.h }));
          }
          C().ensureDashboardGridLayout(project);
          saveProject();
          closeModal();
          rerender();
          notify("首页布局已更新", "ok");
        },
      },
    ], { wide: true });
  }

  /* ── 1. 作品首页总入口（4 子视图：首页看板 / 全局文档 / 素材库 / 作品设置）── */
  function renderGlobalView(host, ctx) {
    const { state, project, rerender } = ctx;
    ensureDash(project);
    const mode = state.globalMode || "dashboard";

    host.style.gridTemplateColumns = "minmax(0, 1fr)";
    host.style.gridTemplateRows = "40px minmax(0, 1fr)";

    const sub = el("div", "dr-dash-subbar");
    const seg = el("div", "dr-seg");
    const allWorkAssetCnt = C().collectAllWorkAssets(project).length;
    [
      ["dashboard", "首页看板"],
      ["docs", `全局文档 (${project.global.docs.length})`],
      ["assets", `素材库 (${allWorkAssetCnt})`],
      ["settings", "作品设置"],
    ].forEach(([id, lbl]) => {
      const b = el("button", mode === id ? "on" : "", lbl);
      b.onclick = () => { state.globalMode = id; rerender(); };
      seg.appendChild(b);
    });
    sub.appendChild(seg);
    sub.appendChild(el("div", "dr-spacer", ""));
    const addGlobalB = el("button", "dr-btn pri sm dr-icon-btn", "+");
    addGlobalB.id = "btnDashAdd";
    addGlobalB.type = "button";
    addGlobalB.title = "新增全局内容";
    addGlobalB.onclick = () => openDocEditorModal(ctx, null, true);
    if (mode === "dashboard") {
      const editB = el("button", "dr-btn sm dr-icon-btn" + (state.dashboardEditMode ? " is-breathe" : ""), "✎");
      editB.id = "btnDashEdit";
      editB.type = "button";
      editB.title = state.dashboardEditMode ? "退出编辑布局" : "编辑布局（可拖拽调整与隐藏）";
      editB.onclick = () => {
        state.dashboardEditMode = !state.dashboardEditMode;
        rerender();
      };
      sub.appendChild(editB);
    }
    const cfgDashB = el("button", "dr-btn sm dr-icon-btn", "⚙");
    cfgDashB.id = "btnDashSettings";
    cfgDashB.type = "button";
    cfgDashB.title = "设置";
    cfgDashB.onclick = () => openCustomizeDashboardModal(ctx);
    sub.append(addGlobalB, cfgDashB);
    host.appendChild(sub);

    const content = el("div");
    content.style.cssText = "min-height:0;overflow:hidden;display:flex;flex-direction:column;background:var(--bg);";
    host.appendChild(content);

    if (mode === "dashboard") renderDashboardHome(content, ctx);
    else if (mode === "docs") renderGlobalDocsMain(content, ctx);
    else if (mode === "assets") renderGlobalAssetsMain(content, ctx);
    else renderWorkSettingsMain(content, ctx);
  }

  /* ── 1A. Dashboard 首页看板（iOS 式拖拽 & 精确像素吸附 12 列网格）────────── */
  function gridMetrics(gridEl) {
    const gap = C().DASHBOARD_GAP_PX || 10;
    const cols = C().DASHBOARD_GRID_COLS || 12;
    const rowH = C().DASHBOARD_ROW_PX || 64;
    const width = Math.max(320, gridEl.clientWidth || gridEl.getBoundingClientRect().width || 800);
    const colW = (width - gap * (cols - 1)) / cols;
    return { gap, cols, rowH, colW, colPitch: colW + gap, rowPitch: rowH + gap, width };
  }

  function applyPxRect(elNode, rect, m) {
    elNode.style.left = `${rect.x * m.colPitch}px`;
    elNode.style.top = `${rect.y * m.rowPitch}px`;
    elNode.style.width = `${rect.w * m.colW + Math.max(0, rect.w - 1) * m.gap}px`;
    elNode.style.height = `${rect.h * m.rowH + Math.max(0, rect.h - 1) * m.gap}px`;
  }

  function updateGridContainerHeight(gridEl, items, m) {
    const maxRow = (items || []).reduce((mx, it) => Math.max(mx, ((it.grid || it.rect).y || 0) + ((it.grid || it.rect).h || 2)), 3);
    gridEl.style.height = `${Math.max(240, maxRow * m.rowPitch + 16)}px`;
  }

  function bindGridCardInteraction(gridEl, cardEl, cardId, mode, handleEl, metaMap, project, saveProject, rerender) {
    handleEl.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0) return;
      if (mode === "move" && ev.target.closest("button,input,select,textarea,.dr-rz-e,.dr-rz-s,.dr-rz-se")) return;
      ev.stopPropagation();

      const startX = ev.clientX;
      const startY = ev.clientY;
      const orig = Object.assign({}, metaMap.get(cardId).rect);
      let started = false;
      let m = null;
      let origPx = null;
      let ghost = null;
      let badge = null;
      let latestResolved = null;

      const beginDrag = () => {
        started = true;
        m = gridMetrics(gridEl);
        origPx = {
          left: orig.x * m.colPitch,
          top: orig.y * m.rowPitch,
          width: orig.w * m.colW + Math.max(0, orig.w - 1) * m.gap,
          height: orig.h * m.rowH + Math.max(0, orig.h - 1) * m.gap,
        };
        gridEl.style.setProperty("--g-col-pitch", `${m.colPitch}px`);
        gridEl.style.setProperty("--g-row-pitch", `${m.rowPitch}px`);
        gridEl.classList.add("is-interacting");
        cardEl.classList.add(mode === "move" ? "is-dragging" : "is-resizing");
        ghost = el("div", "dr-grid-ghost");
        applyPxRect(ghost, orig, m);
        gridEl.appendChild(ghost);
        badge = el("div", "dr-grid-size-badge", mode === "move" ? `(${orig.x},${orig.y}) ${orig.w}×${orig.h}` : `${orig.w}×${orig.h}`);
        cardEl.appendChild(badge);
      };

      const onMove = (mv) => {
        const dx = mv.clientX - startX;
        const dy = mv.clientY - startY;
        if (!started) {
          if (Math.hypot(dx, dy) < 4) return;
          mv.preventDefault();
          beginDrag();
        }
        let next = Object.assign({}, orig);
        if (mode === "move") {
          const curLeft = Math.max(0, Math.min(m.width - origPx.width, origPx.left + dx));
          const curTop = Math.max(0, origPx.top + dy);
          cardEl.style.left = `${curLeft}px`;
          cardEl.style.top = `${curTop}px`;
          next.x = Math.round(curLeft / m.colPitch);
          next.y = Math.round(curTop / m.rowPitch);
        } else {
          let curW = origPx.width;
          let curH = origPx.height;
          if (mode === "e" || mode === "se") curW = Math.max(3 * m.colW, Math.min(m.width - origPx.left, origPx.width + dx));
          if (mode === "s" || mode === "se") curH = Math.max(2 * m.rowH, origPx.height + dy);
          cardEl.style.width = `${curW}px`;
          cardEl.style.height = `${curH}px`;
          if (mode === "e" || mode === "se") next.w = Math.round((curW + m.gap) / m.colPitch);
          if (mode === "s" || mode === "se") next.h = Math.round((curH + m.gap) / m.rowPitch);
        }
        next = C().normalizeGridRect(next, orig, m.cols);
        applyPxRect(ghost, next, m);
        badge.textContent = mode === "move" ? `(${next.x},${next.y}) ${next.w}×${next.h}` : `${next.w}×${next.h}`;

        const items = [];
        metaMap.forEach((meta, id) => {
          items.push({ id, grid: id === cardId ? next : meta.rect });
        });
        latestResolved = C().moveGridCard(items, cardId, next, m.cols);
        for (const it of latestResolved) {
          if (it.id === cardId) continue;
          const meta = metaMap.get(it.id);
          if (meta && meta.el) applyPxRect(meta.el, it.grid, m);
        }
        updateGridContainerHeight(gridEl, latestResolved, m);
      };

      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        if (!started) return;

        gridEl.classList.remove("is-interacting");
        cardEl.classList.remove("is-dragging", "is-resizing");
        if (ghost) ghost.remove();
        if (badge) badge.remove();

        if (!latestResolved) {
          applyPxRect(cardEl, orig, m);
          return;
        }
        for (const it of latestResolved) {
          const meta = metaMap.get(it.id);
          if (!meta) continue;
          meta.rect = it.grid;
          if (meta.el) applyPxRect(meta.el, it.grid, m);
          if (it.id === "__chapters__") project.dashboard.chaptersGrid = it.grid;
          else if (it.id === "__assets__") project.dashboard.assetsGrid = it.grid;
          else if (meta.doc) meta.doc.grid = it.grid;
        }
        updateGridContainerHeight(gridEl, latestResolved, m);
        C().ensureDashboardGridLayout(project);
        const finalArr = [];
        metaMap.forEach((meta, id) => {
          let r = meta.rect;
          if (id === "__chapters__") r = project.dashboard.chaptersGrid;
          else if (id === "__assets__") r = project.dashboard.assetsGrid;
          else if (meta.doc && meta.doc.grid) r = meta.doc.grid;
          meta.rect = r;
          if (meta.el) applyPxRect(meta.el, r, m);
          finalArr.push({ grid: r });
        });
        updateGridContainerHeight(gridEl, finalArr, m);
        saveProject();
        if (started) {
          const suppressClick = (ce) => {
            ce.preventDefault();
            ce.stopPropagation();
            ce.stopImmediatePropagation();
          };
          window.addEventListener("click", suppressClick, true);
          setTimeout(() => { window.removeEventListener("click", suppressClick, true); }, 60);
        }
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    });
  }

  function renderDashboardHome(container, ctx) {
    const { state, project, saveProject, rerender, notify } = ctx;
    const dash = ensureDash(project);
    const sc = el("div", "dr-scroll");
    sc.dataset.drScroll = "dashboard";
    const wrap = el("div", "dr-dash-wrap");
    sc.appendChild(wrap);
    container.appendChild(sc);

    const chapters = project.chapters || [];
    const totalShots = chapters.reduce((s, c) => s + ((c.shots && c.shots.length) || 0), 0);
    const approvedShots = chapters.reduce((s, c) => s + ((c.shots || []).filter((sh) => sh && sh.status === "approved").length), 0);
    const ironCount = project.global.docs.filter((d) => d.category === "iron_rules").length;

    // Hero 横幅卡
    const hero = el("div", "dr-dash-hero" + (dash.showCover === false ? " no-cover" : ""));
    if (dash.showCover !== false) {
      const cov = el("div", "dr-dash-cover" + (!dash.coverPath ? " is-empty" : ""));
      if (dash.coverPath) {
        cov.appendChild(createThumbImg(dash.coverPath, { edge: 640 }));
      } else {
        cov.appendChild(el("div", "", "作品封面"));
        cov.appendChild(el("div", "dr-mu", "上传本地图片以快速标识作品"));
      }
      const acts = el("div", "dr-dash-cover-acts");
      const upB = el("button", "dr-btn xs", dash.coverPath ? "换封面" : "上传封面");
      upB.onclick = async () => {
        const pick = await api().directorPickFile({ title: "选择作品封面图", filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp"] }] });
        if (!pick || pick.canceled || !pick.path) return;
        const imp = await api().directorImportMedia({ projectId: project.id, srcPath: pick.path, category: "cover" });
        if (!imp || !imp.ok) { notify((imp && imp.error) || "导入封面失败", "err"); return; }
        dash.coverPath = imp.path;
        dash.showCover = true;
        saveProject();
        rerender();
        notify("封面已更新", "ok");
      };
      acts.append(upB);
      if (dash.coverPath) {
        const rmB = el("button", "dr-btn xs bad", "移除");
        rmB.onclick = () => { dash.coverPath = ""; saveProject(); rerender(); };
        acts.appendChild(rmB);
      }
      cov.appendChild(acts);
      hero.appendChild(cov);
    }

    const hMain = el("div", "dr-dash-hero-main");
    const hTop = el("div", "dr-col");
    const titleRow = el("div", "dr-row dr-between");
    const leftT = el("div", "dr-row");
    leftT.append(
      el("span", "dr-dash-title", project.name || "未命名作品"),
      el("span", "dr-chip", `${project.look.aspectRatio} · ${project.look.fps}fps · ${project.look.resolution}`),
    );
    titleRow.appendChild(leftT);
    const editMeta = el("button", "dr-btn xs", "编辑作品信息");
    editMeta.onclick = () => { state.globalMode = "settings"; rerender(); };
    titleRow.appendChild(editMeta);
    hTop.appendChild(titleRow);
    hTop.appendChild(el("div", "dr-mu", project.logline || "暂无梗概，可在「作品设置」中补充作品简介与视觉风格。"));
    hMain.appendChild(hTop);

    if (dash.showSpecs !== false) {
      const kpis = el("div", "dr-dash-kpis");
      const addKpi = (val, lbl) => {
        const k = el("div", "dr-kpi");
        k.append(el("span", "dr-kpi-val", String(val)), el("span", "dr-kpi-lbl", lbl));
        kpis.appendChild(k);
      };
      addKpi(chapters.length, "章节数");
      addKpi(`${approvedShots}/${totalShots}`, "片段已通过");
      addKpi(project.global.docs.length, "全局文档");
      addKpi(ironCount, "铁律文档");
      addKpi(C().collectAllWorkAssets(project).length, "作品素材");
      hMain.appendChild(kpis);
    }

    const hActs = el("div", "dr-row");
    const newChB = el("button", "dr-btn pri sm", "+ 新建章节");
    newChB.onclick = () => {
      const idx = chapters.length + 1;
      const nc = C().createDefaultChapter(idx, `第 ${idx} 章`, {
        look: project.look,
        activatedGlobalDocIds: project.global.docs.map((d) => d.id),
        activatedGlobalAssetIds: project.global.assets.map((a) => a.id),
      });
      project.chapters.push(nc);
      saveProject();
      rerender();
      notify(`已新建「${nc.title}」并激活全部全局内容`, "ok");
    };
    const openDirB = el("button", "dr-btn sm", "打开项目文件夹");
    openDirB.onclick = () => openProjectFolderAction(project, notify);
    hActs.append(newChB, openDirB);
    hMain.appendChild(hActs);
    hero.appendChild(hMain);
    wrap.appendChild(hero);

    // 12 列可拖拽缩放吸附网格
    const cards = [];
    if (dash.showChapters !== false) {
      cards.push({ id: "__chapters__", kind: "chapters", rect: C().normalizeGridRect(dash.chaptersGrid, { x: 0, y: 0, w: 12, h: 3 }) });
    }
    if (dash.showAssets !== false) {
      cards.push({ id: "__assets__", kind: "assets", rect: C().normalizeGridRect(dash.assetsGrid, { x: 0, y: 7, w: 12, h: 3 }) });
    }
    const isEdit = !!state.dashboardEditMode;
    const sortedDocs = C().sortDocsByGrid(project.global.docs);
    sortedDocs.forEach((doc, rankIdx) => {
      if (doc.showOnDashboard === false) return;
      cards.push({ id: doc.id, kind: "doc", doc, rankIdx, rect: C().normalizeGridRect(doc.grid, { x: 0, y: 0, w: 6, h: 4 }) });
    });
    cards.sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);

    const grid = el("div", "dr-bento-grid" + (isEdit ? " is-edit-mode" : ""));
    const metaMap = new Map();

    const mountHandles = (cardEl, _hdEl, cardId, _ftEl) => {
      if (!isEdit) return;
      const rzE = el("div", "dr-rz-e");
      const rzS = el("div", "dr-rz-s");
      const rzSE = el("div", "dr-rz-se");
      rzE.title = "拖拽调整宽度（吸附网格）";
      rzS.title = "拖拽调整高度（吸附网格）";
      rzSE.title = "拖拽调整宽高（吸附网格）";
      cardEl.append(rzE, rzS, rzSE);
      bindGridCardInteraction(grid, cardEl, cardId, "move", cardEl, metaMap, project, saveProject, rerender);
      bindGridCardInteraction(grid, cardEl, cardId, "e", rzE, metaMap, project, saveProject, rerender);
      bindGridCardInteraction(grid, cardEl, cardId, "s", rzS, metaMap, project, saveProject, rerender);
      bindGridCardInteraction(grid, cardEl, cardId, "se", rzSE, metaMap, project, saveProject, rerender);
    };

    cards.forEach((entry) => {
      if (entry.kind === "chapters") {
        const card = el("div", "dr-grid-card");
        const hd = el("div", "dr-grid-hd");
        const lt = el("div", "dr-row-nw");
        if (isEdit) lt.appendChild(el("span", "dr-grid-grip", "⋮⋮"));
        lt.appendChild(el("span", "dr-pt", `章节一览 (${chapters.length})`));
        const rt = el("div", "dr-row-nw");
        const addC = el("button", "dr-btn xs pri", "+ 新建章节");
        addC.onclick = () => newChB.onclick();
        rt.appendChild(addC);
        if (isEdit) {
          const hideC = el("button", "dr-btn xs", "隐藏");
          hideC.onclick = () => { dash.showChapters = false; saveProject(); rerender(); };
          rt.appendChild(hideC);
        }
        hd.append(lt, rt);

        const body = el("div", "dr-grid-body");
        const chGrid = el("div", "dr-ch-grid");
        const mkSvgIco = (pathMarkup, cls) => {
          const span = el("span", "dr-ch-ico" + (cls ? " " + cls : ""));
          span.innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true">${pathMarkup}</svg>`;
          return span;
        };
        const ICO_CHECK = '<circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5.2 8.2l1.9 1.9 3.7-3.9" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"/>';
        const ICO_DOC = '<path d="M3.6 2.4h6l2.8 2.8v8.4H3.6z" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/><path d="M9.4 2.4v3h3M5.8 8.4h4.4M5.8 11h3.2" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>';
        const ICO_ASSET = '<path d="M8 2.2l5.4 2.9L8 8 2.6 5.1z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M2.6 8.3L8 11.2l5.4-2.9M2.6 11.2L8 14.1l5.4-2.9" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"/>';

        chapters.forEach((ch) => {
          const tile = el("div", "dr-ch-tile");
          const sCnt = (ch.shots || []).length;
          const aCnt = (ch.shots || []).filter((sh) => sh && sh.status === "approved").length;
          const docCnt = (ch.activatedGlobalDocIds || []).length;
          const astCnt = (ch.activatedGlobalAssetIds || []).length;
          const pct = sCnt ? Math.round((aCnt / sCnt) * 100) : 0;

          const top = el("div", "dr-ch-top");
          const tEl = el("div", "dr-ch-title", ch.title);
          tEl.title = ch.title;
          top.append(tEl, el("span", "dr-chip dr-mono dr-ch-cnt", `${sCnt} 段`));

          const foot = el("div", "dr-ch-foot");
          const stats = el("div", "dr-ch-stats");
          const stPass = el("span", "dr-ch-stat" + (sCnt > 0 && aCnt === sCnt ? " is-ok" : ""));
          stPass.title = `已通过片段 ${aCnt} / ${sCnt}`;
          stPass.append(mkSvgIco(ICO_CHECK), el("span", "dr-mono", `${aCnt}/${sCnt}`));

          const stDoc = el("span", "dr-ch-stat");
          stDoc.title = `已激活全局文档 ${docCnt}`;
          stDoc.append(mkSvgIco(ICO_DOC), el("span", "dr-mono", String(docCnt)));

          const stAst = el("span", "dr-ch-stat");
          stAst.title = `已激活全局素材 ${astCnt}`;
          stAst.append(mkSvgIco(ICO_ASSET), el("span", "dr-mono", String(astCnt)));

          stats.append(stPass, stDoc, stAst);
          const prog = el("div", "dr-prog");
          const bar = document.createElement("i"); bar.style.width = pct + "%";
          prog.appendChild(bar);
          foot.append(stats, prog);

          tile.append(top, foot);
          tile.onclick = () => {
            state.chapterId = ch.id;
            state.selectedShotId = (ch.shots && ch.shots[0] && ch.shots[0].id) || "";
            state.tab = "chapter";
            rerender();
          };
          tile.addEventListener("contextmenu", (ev) => {
            openContextMenu(ev, [
              { header: ch.title || "章节" },
              {
                label: "进入章节",
                onClick: () => {
                  state.chapterId = ch.id;
                  state.selectedShotId = (ch.shots && ch.shots[0] && ch.shots[0].id) || "";
                  state.tab = "chapter";
                  rerender();
                },
              },
              {
                label: "重命名章节",
                onClick: () => openRenameModal({
                  openModal: ctx.openModal,
                  closeModal: ctx.closeModal,
                  title: "重命名章节",
                  label: "输入新的章节标题：",
                  value: ch.title || "",
                  onConfirm: (next) => { ch.title = next; saveProject(); rerender(); notify("已重命名章节", "ok"); },
                }),
              },
              {
                label: "在剪辑台打开",
                onClick: () => {
                  state.chapterId = ch.id;
                  state.tab = "chapter";
              state.chapterSubTab = "nle";
                  rerender();
                },
              },
              {
                label: "复制章节",
                onClick: () => {
                  const cp = duplicateChapter(project, ch);
                  saveProject();
                  rerender();
                  notify(`已复制为「${cp.title}」`, "ok");
                },
              },
              { sep: true },
              {
                label: "删除章节",
                danger: true,
                onClick: () => openConfirmModal({
                  openModal: ctx.openModal,
                  closeModal: ctx.closeModal,
                  title: "删除章节",
                  message: `确定删除章节「${ch.title}」及其中的 ${sCnt} 个片段吗？可通过撤销恢复。`,
                  confirmLabel: "删除章节",
                  danger: true,
                  onConfirm: () => {
                    project.chapters = (project.chapters || []).filter((x) => x && x.id !== ch.id);
                    reindexChapters(project);
                    if (state.chapterId === ch.id) {
                      state.chapterId = (project.chapters[0] && project.chapters[0].id) || "";
                      state.selectedShotId = "";
                    }
                    saveProject();
                    rerender();
                    notify(`已删除章节「${ch.title}」`, "ok");
                  },
                }),
              },
            ], { anchorEl: tile });
          });
          chGrid.appendChild(tile);
        });
        body.appendChild(chGrid);
        card.append(hd, body);
        card.addEventListener("contextmenu", (ev) => {
          if (ev.target && ev.target.closest && ev.target.closest(".dr-ch-tile")) return;
          openContextMenu(ev, [
            { header: "章节一览" },
            { label: "新建章节", onClick: () => newChB.onclick() },
            {
              label: isEdit ? "完成布局编辑" : "编辑首页布局",
              onClick: () => { state.dashboardEditMode = !state.dashboardEditMode; rerender(); },
            },
            { sep: true },
            {
              label: "在首页隐藏",
              onClick: () => { dash.showChapters = false; saveProject(); rerender(); notify("已从首页隐藏「章节一览」", "ok"); },
            },
          ], { anchorEl: card });
        });
        grid.appendChild(card);
        metaMap.set(entry.id, { el: card, rect: entry.rect, doc: null });
        mountHandles(card, hd, entry.id, null);
        return;
      }

      if (entry.kind === "assets") {
        const allEntries = C().collectAllWorkAssets(project);
        const card = el("div", "dr-grid-card");
        const hd = el("div", "dr-grid-hd");
        const lt = el("div", "dr-row-nw");
        if (isEdit) lt.appendChild(el("span", "dr-grid-grip", "⋮⋮"));
        lt.appendChild(el("span", "dr-pt", `素材精选 (${allEntries.length})`));
        const rt = el("div", "dr-row-nw");
        const mg = el("button", "dr-btn xs", "管理全部");
        mg.onclick = () => { state.globalMode = "assets"; rerender(); };
        rt.appendChild(mg);
        if (isEdit) {
          const hideA = el("button", "dr-btn xs", "隐藏");
          hideA.onclick = () => { dash.showAssets = false; saveProject(); rerender(); };
          rt.appendChild(hideA);
        }
        hd.append(lt, rt);

        const body = el("div", "dr-grid-body");
        if (!allEntries.length) {
          body.appendChild(el("div", "dr-mu", "暂无素材，点击「管理全部」新增角色、场景、道具或参考图。"));
        } else {
          const strip = el("div", "dr-dash-ast-strip");
          allEntries.slice(0, 12).forEach((ent) => {
            const a = ent.asset;
            const mini = el("div", "dr-dash-ast-mini");
            const cov = el("div", "cov");
            const tp = C().assetThumbPathOf(a);
            const kindLabel = (C().ASSET_KINDS.find((k) => k.id === a.kind) || {}).label || a.kind;
            if (tp && /\.(png|jpe?g|webp|bmp|gif|avif|svg)$/i.test(tp)) {
              cov.appendChild(createThumbImg(tp, { edge: 320, container: cov, fallbackText: kindLabel }));
            } else {
              cov.textContent = ent.isPlaceholder ? `${kindLabel}·占位` : kindLabel;
            }
            mini.append(cov, el("div", "nm", `@${a.handle || a.name}`));
            mini.onclick = () => {
              state.globalMode = "assets";
              state.globalAssetDomain = C().mediaDomainOfAsset(a);
              state.selectedGlobalAssetKey = ent.key;
              state.selectedGlobalAssetId = a.id;
              rerender();
            };
            mini.addEventListener("contextmenu", (ev) => {
              openContextMenu(ev, [
                { header: a.name || "素材" },
                {
                  label: "查看 / 编辑详情",
                  onClick: () => {
                    state.globalMode = "assets";
                    state.globalAssetDomain = C().mediaDomainOfAsset(a);
                    state.selectedGlobalAssetKey = ent.key;
                    state.selectedGlobalAssetId = a.id;
                    rerender();
                  },
                },
                tp ? { label: "右侧预览", onClick: () => { if (typeof openFilePeek === "function") openFilePeek(tp); } } : null,
                ent.scope !== "generated" ? {
                  label: "重命名",
                  onClick: () => openRenameModal({
                    openModal: ctx.openModal,
                    closeModal: ctx.closeModal,
                    title: "重命名素材",
                    label: "输入新的素材名称：",
                    value: a.name || "",
                    onConfirm: (next) => {
                      const prev = a.name;
                      a.name = next;
                      if (!a.handle || a.handle === prev) a.handle = next;
                      saveProject();
                      rerender();
                      notify("已重命名素材", "ok");
                    },
                  }),
                } : null,
                {
                  label: "复制 @引用名",
                  onClick: () => copyText(`@${a.handle || a.name}`, `已复制 @${a.handle || a.name}`, notify),
                },
                tp ? { label: "在资源管理器中显示", onClick: () => revealFileInExplorer(tp, notify) } : null,
              ], { anchorEl: mini });
            });
            strip.appendChild(mini);
          });
          body.appendChild(strip);
        }
        card.append(hd, body);
        card.addEventListener("contextmenu", (ev) => {
          if (ev.target && ev.target.closest && ev.target.closest(".dr-dash-ast-mini")) return;
          openContextMenu(ev, [
            { header: "素材精选" },
            { label: "管理全部素材", onClick: () => { state.globalMode = "assets"; rerender(); } },
            {
              label: isEdit ? "完成布局编辑" : "编辑首页布局",
              onClick: () => { state.dashboardEditMode = !state.dashboardEditMode; rerender(); },
            },
            { sep: true },
            {
              label: "在首页隐藏",
              onClick: () => { dash.showAssets = false; saveProject(); rerender(); notify("已从首页隐藏「素材精选」", "ok"); },
            },
          ], { anchorEl: card });
        });
        grid.appendChild(card);
        metaMap.set(entry.id, { el: card, rect: entry.rect, doc: null });
        mountHandles(card, hd, entry.id, null);
        return;
      }

      // 全局文档卡
      const doc = entry.doc;
      const card = el("div", "dr-grid-card");
      const hd = el("div", "dr-grid-hd");
      const lt = el("div", "dr-row-nw");
      lt.style.minWidth = "0";
      if (isEdit) lt.appendChild(el("span", "dr-grid-grip", "⋮⋮"));
      lt.append(
        el("span", doc.category === "iron_rules" ? "dr-chip er" : "dr-chip", C().docCategoryLabelOf(doc)),
        el("span", "dr-pt", doc.title),
      );
      if (doc.injectToPrompt) lt.appendChild(el("span", "dr-chip ok", "注入分镜"));

      const rt = el("div", "dr-row-nw");
      const edB = el("button", "dr-btn xs", "编辑");
      edB.onclick = () => openDocEditorModal(ctx, doc, false);
      rt.appendChild(edB);
      if (isEdit) {
        const hdB = el("button", "dr-btn xs", "隐藏");
        hdB.onclick = () => { doc.showOnDashboard = false; saveProject(); rerender(); };
        rt.appendChild(hdB);
      }
      hd.append(lt, rt);

      const body = el("div", "dr-grid-body");
      body.appendChild(renderMarkdownPreview(doc.content, {
        compact: true,
        project,
        notify,
        openModal: ctx.openModal,
        closeModal: ctx.closeModal,
        placeholder: "（尚未填写内容，点击「编辑」补充或导入本地 Markdown）",
      }));

      const ft = el("div", "dr-grid-ft");
      if (isEdit) ft.style.cursor = "grab";
      const rel = C().globalDocRelPath(doc, entry.rankIdx);
      ft.append(el("span", "dr-mu dr-mono", `${rel} · v${doc.rev || 1}`), el("span", "dr-mu", `${String(doc.content || "").length} 字`));
      card.append(hd, body, ft);
      card.addEventListener("contextmenu", (ev) => {
        openContextMenu(ev, [
          { header: doc.title || "全局文档" },
          { label: "编辑内容", onClick: () => openDocEditorModal(ctx, doc, false) },
          {
            label: "重命名",
            onClick: () => openRenameModal({
              openModal: ctx.openModal,
              closeModal: ctx.closeModal,
              title: "重命名全局文档",
              label: "输入新的文档标题：",
              value: doc.title || "",
              onConfirm: (next) => { doc.title = next; doc.updatedAt = C().nowIso(); saveProject(); rerender(); notify("已重命名文档", "ok"); },
            }),
          },
          {
            label: doc.injectToPrompt ? "取消注入分镜" : "开启注入分镜",
            onClick: () => { doc.injectToPrompt = !doc.injectToPrompt; saveProject(); rerender(); },
          },
          {
            label: "在全局文档视图打开",
            onClick: () => { state.globalMode = "docs"; state.selectedGlobalDocId = doc.id; rerender(); },
          },
          {
            label: "复制文档",
            onClick: () => {
              const cp = duplicateGlobalDoc(project, doc);
              saveProject();
              rerender();
              notify(`已复制为「${cp.title}」`, "ok");
            },
          },
          {
            label: "在首页隐藏",
            onClick: () => { doc.showOnDashboard = false; saveProject(); rerender(); },
          },
          { sep: true },
          {
            label: "删除文档",
            danger: true,
            onClick: () => openConfirmModal({
              openModal: ctx.openModal,
              closeModal: ctx.closeModal,
              title: "删除全局文档",
              message: `确定删除全局文档「${doc.title}」吗？可通过撤销恢复。`,
              confirmLabel: "删除",
              danger: true,
              onConfirm: () => {
                project.global.docs = project.global.docs.filter((x) => x.id !== doc.id);
                for (const ch of project.chapters || []) {
                  ch.activatedGlobalDocIds = (ch.activatedGlobalDocIds || []).filter((x) => x !== doc.id);
                }
                if (state.selectedGlobalDocId === doc.id) state.selectedGlobalDocId = "";
                saveProject();
                rerender();
                notify("已删除全局文档", "ok");
              },
            }),
          },
        ], { anchorEl: card });
      });
      grid.appendChild(card);
      metaMap.set(entry.id, { el: card, rect: entry.rect, doc });
      mountHandles(card, hd, entry.id, ft);
    });
    wrap.appendChild(grid);

    const layoutNow = () => {
      const m = gridMetrics(grid);
      grid.style.setProperty("--g-col-pitch", `${m.colPitch}px`);
      grid.style.setProperty("--g-row-pitch", `${m.rowPitch}px`);
      const arr = [];
      metaMap.forEach((meta) => {
        applyPxRect(meta.el, meta.rect, m);
        arr.push({ grid: meta.rect });
      });
      updateGridContainerHeight(grid, arr, m);
    };
    layoutNow();
    requestAnimationFrame(layoutNow);
    if (window._drGridRO) { try { window._drGridRO.disconnect(); } catch (_) {} window._drGridRO = null; }
    if (typeof ResizeObserver === "function") {
      const ro = new ResizeObserver(() => {
        if (!document.body.contains(grid)) { ro.disconnect(); return; }
        layoutNow();
      });
      ro.observe(grid);
      window._drGridRO = ro;
    }
  }

  /* ── 1B. 全局文档（全高编辑模式）────────────────────────────────────────── */
  function renderGlobalDocsMain(container, ctx) {
    const { state, project, saveProject, rerender, notify } = ctx;
    const cat = state.globalDocCat || "all";
    const sorted = C().sortDocsByGrid(project.global.docs);
    const list = cat === "all" ? sorted : sorted.filter((d) => d.category === cat);
    const wrap = el("div");
    wrap.style.cssText = "display:grid;grid-template-columns:280px minmax(0,1fr);height:100%;min-height:0;overflow:hidden;";
    container.appendChild(wrap);

    const col = el("div", "dr-pn dr-bdr");
    const cPh = el("div", "dr-ph dr-between");
    const catSel = el("select", "dr-select sm");
    [["all", "全部类别"], ...C().GLOBAL_DOC_CATS.map((c) => [c.id, c.label])].forEach(([id, lbl]) => {
      const o = el("option", "", lbl); o.value = id; if (cat === id) o.selected = true; catSel.appendChild(o);
    });
    catSel.onchange = () => { state.globalDocCat = catSel.value; rerender(); };
    const addB = el("button", "dr-btn xs pri", "+ 新建");
    addB.onclick = () => openDocEditorModal(ctx, null, true);
    cPh.append(catSel, addB);
    col.appendChild(cPh);

    const cSc = el("div", "dr-scroll");
    cSc.dataset.drScroll = "gdocs-list";
    if (!list.length) cSc.appendChild(el("div", "dr-mu", "暂无文档，点击「+ 新建」。"));
    list.forEach((d) => {
      const card = el("div", "dr-card" + (d.id === state.selectedGlobalDocId ? " on" : ""));
      card.style.cssText = "margin-bottom:6px;cursor:pointer;";
      const r1 = el("div", "dr-row dr-between");
      const lt = el("div", "dr-row-nw");
      lt.append(el("span", "", d.title || "未命名"));
      r1.append(lt, el("span", "dr-chip", C().docCategoryLabelOf(d)));
      card.append(r1, el("div", "dr-mu", `v${d.rev || 1} · ${(d.content || "").length} 字${d.showOnDashboard === false ? " · 首页隐藏" : ""}`));
      card.onclick = () => { state.selectedGlobalDocId = d.id; rerender(); };
      card.addEventListener("contextmenu", (ev) => {
        openContextMenu(ev, [
          { header: d.title || "全局文档" },
          { label: "弹窗编辑", onClick: () => openDocEditorModal(ctx, d, false) },
          {
            label: "重命名",
            onClick: () => openRenameModal({
              openModal: ctx.openModal,
              closeModal: ctx.closeModal,
              title: "重命名全局文档",
              label: "输入新的文档标题：",
              value: d.title || "",
              onConfirm: (next) => { d.title = next; d.updatedAt = C().nowIso(); saveProject(); rerender(); notify("已重命名文档", "ok"); },
            }),
          },
          {
            label: d.injectToPrompt ? "取消注入分镜" : "开启注入分镜",
            onClick: () => { d.injectToPrompt = !d.injectToPrompt; saveProject(); rerender(); },
          },
          {
            label: d.showOnDashboard === false ? "在首页陈列" : "在首页隐藏",
            onClick: () => { d.showOnDashboard = d.showOnDashboard === false; saveProject(); rerender(); },
          },
          {
            label: "复制文档",
            onClick: () => {
              const cp = duplicateGlobalDoc(project, d);
              state.selectedGlobalDocId = cp.id;
              saveProject();
              rerender();
              notify(`已复制为「${cp.title}」`, "ok");
            },
          },
          { sep: true },
          {
            label: "删除文档",
            danger: true,
            onClick: () => openConfirmModal({
              openModal: ctx.openModal,
              closeModal: ctx.closeModal,
              title: "删除全局文档",
              message: `确定删除全局文档「${d.title}」吗？可通过撤销恢复。`,
              confirmLabel: "删除",
              danger: true,
              onConfirm: () => {
                project.global.docs = project.global.docs.filter((x) => x.id !== d.id);
                for (const ch of project.chapters || []) {
                  ch.activatedGlobalDocIds = (ch.activatedGlobalDocIds || []).filter((x) => x !== d.id);
                }
                if (state.selectedGlobalDocId === d.id) state.selectedGlobalDocId = "";
                saveProject();
                rerender();
                notify("已删除全局文档", "ok");
              },
            }),
          },
        ], { anchorEl: card });
      });
      cSc.appendChild(card);
    });
    col.appendChild(cSc);
    wrap.appendChild(col);

    const ed = el("div", "dr-pn");
    const doc = sorted.find((d) => d.id === state.selectedGlobalDocId) || list[0] || null;
    if (doc) state.selectedGlobalDocId = doc.id;
    if (!doc) {
      const empty = el("div", "dr-scroll");
      empty.dataset.drScroll = "gdocs-empty";
      empty.appendChild(el("div", "dr-mu", "选择或新建一篇全局文档。"));
      ed.appendChild(empty);
      wrap.appendChild(ed);
      return;
    }
    const ePh = el("div", "dr-ph");
    const titleInp = el("input", "dr-input sm");
    titleInp.value = doc.title || "";
    titleInp.style.cssText = "width:180px;font-weight:700;";
    titleInp.onchange = () => { doc.title = titleInp.value.trim() || "未命名文档"; doc.updatedAt = C().nowIso(); saveProject(); rerender(); };
    const injL = el("label", "dr-row-nw");
    const injC = document.createElement("input"); injC.type = "checkbox"; injC.checked = !!doc.injectToPrompt;
    injC.onchange = () => { doc.injectToPrompt = injC.checked; saveProject(); };
    injL.append(injC, el("span", "dr-mu", "注入分镜"));
    const dashL = el("label", "dr-row-nw");
    const dashC = document.createElement("input"); dashC.type = "checkbox"; dashC.checked = doc.showOnDashboard !== false;
    dashC.onchange = () => { doc.showOnDashboard = dashC.checked; saveProject(); };
    dashL.append(dashC, el("span", "dr-mu", "首页陈列"));
    const impB = el("button", "dr-btn xs", "导入文本");
    const mdEd = createMarkdownEditor({
      value: doc.content || "",
      flex: true,
      defaultMode: state.docEditMode || "rich",
      placeholder: "在此直接编辑 Markdown 文档（右上角可切换源码）…",
      project,
      notify,
      openModal: ctx.openModal,
      closeModal: ctx.closeModal,
      onModeChange: (m) => { state.docEditMode = m; },
      onChange: (val) => { doc.content = val; doc.updatedAt = C().nowIso(); saveProject(true); },
    });
    impB.onclick = async () => {
      const pick = await api().directorPickFile({ title: "导入全局文档", filters: [{ name: "Docs", extensions: ["md", "txt"] }] });
      if (!pick || pick.canceled || !pick.path) return;
      const txt = await api().fileReadText(pick.path);
      doc.content = typeof txt === "string" ? txt : (txt && txt.text) || "";
      mdEd.setValue(doc.content);
      saveProject();
      notify("已导入文本", "ok");
    };
    const delB = el("button", "dr-btn sm bad", "删除");
    delB.onclick = () => {
      project.global.docs = project.global.docs.filter((x) => x.id !== doc.id);
      for (const ch of project.chapters || []) ch.activatedGlobalDocIds = (ch.activatedGlobalDocIds || []).filter((x) => x !== doc.id);
      state.selectedGlobalDocId = "";
      saveProject();
      rerender();
    };
    ePh.append(titleInp, injL, dashL, el("div", "dr-spacer", ""), impB, delB);
    ed.appendChild(ePh);

    const eBd = el("div");
    eBd.style.cssText = "flex:1;min-height:0;padding:10px;display:flex;flex-direction:column;";
    eBd.appendChild(mdEd.el);
    ed.appendChild(eBd);
    wrap.appendChild(ed);
  }

  /* ── 共用编辑组件：基础设定表单 + 按品牌模型提示词 ─────────────────────────────── */
  function renderSpecForm({ spec, onChange, addPlaceholder }) {
    const wrap = el("div", "dr-spec-list");
    const list = Array.isArray(spec) ? spec : [];

    list.forEach((item, idx) => {
      const row = el("div", "dr-spec-row");
      const keyEl = el("span", "dr-spec-key", item.label || item.key);
      keyEl.title = `${item.label || item.key} (${item.key})`;
      const inp = createAutoTextarea("dr-textarea sm dr-auto-ta", {
        rows: 2,
        value: item.value || "",
        placeholder: `填写${item.label || item.key}…`,
      });
      inp.oninput = () => {
        item.value = inp.value;
        onChange && onChange(list, false);
      };
      inp.onchange = () => {
        onChange && onChange(list, true);
      };
      const rm = el("button", "dr-btn xs bad", "✕");
      rm.title = "删除该字段";
      rm.style.padding = "0 4px";
      rm.onclick = () => {
        list.splice(idx, 1);
        onChange && onChange(list, true, true);
      };
      row.append(keyEl, inp, rm);
      wrap.appendChild(row);
    });

    const addRow = el("div", "dr-spec-add");
    const kInp = el("input", "dr-input sm");
    kInp.placeholder = "自定义字段名";
    const vInp = createAutoTextarea("dr-textarea sm dr-auto-ta", {
      rows: 2,
      placeholder: addPlaceholder || "字段内容（如：左眼疤痕 / 道具材质）",
    });
    const addB = el("button", "dr-btn xs pri", "+ 添加");
    const doAdd = () => {
      const lbl = kInp.value.trim();
      if (!lbl) return;
      list.push({
        id: "sp_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 5),
        key: lbl,
        label: lbl,
        value: vInp.value.trim(),
        standard: false,
      });
      kInp.value = "";
      vInp.value = "";
      autoFitTextarea(vInp);
      onChange && onChange(list, true, true);
    };
    addB.onclick = doAdd;
    vInp.onkeydown = (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); doAdd(); } };
    addRow.append(kInp, vInp, addB);
    wrap.appendChild(addRow);
    return wrap;
  }

  function openAddPromptTargetModal({ catalog, existingTargets, entityLabel, openModal, closeModal, onAdd }) {
    const labelName = String(entityLabel || "生成模型");
    const bd = el("div", "dr-col");
    bd.appendChild(el("div", "dr-mu", `选择预设平台 / 模型，或直接输入自定义${labelName}名称：`));
    const pills = el("div", "dr-target-pills");
    const used = new Set((existingTargets || []).map((t) => t.targetId));
    catalog.forEach((c) => {
      const btn = el("button", "dr-target-pill", c.label + (used.has(c.id) ? " ✓" : ""));
      btn.type = "button";
      btn.title = c.hint || "";
      btn.onclick = () => {
        if (c.id === "custom") return;
        closeModal();
        onAdd({ targetId: c.id, label: c.label, category: c.category });
      };
      pills.appendChild(btn);
    });
    bd.appendChild(pills);

    const kv = el("div", "dr-kv");
    kv.style.marginTop = "8px";
    kv.appendChild(el("span", "dr-mu", "自定义模型名"));
    const nameInp = el("input", "dr-input sm");
    nameInp.placeholder = "例如：Flux Dev Lora / Runway Gen-4 / 内部模型";
    kv.appendChild(nameInp);
    kv.appendChild(el("span", "dr-mu", "类别"));
    const catSel = el("select", "dr-select sm");
    const defaultCat = (catalog[0] && catalog[0].category) || "image";
    [["image", "生图模型"], ["video", "视频生成模型"], ["audio", "音频生成模型"]].forEach(([v, l]) => {
      const o = el("option", "", l); o.value = v; if (v === defaultCat) o.selected = true; catSel.appendChild(o);
    });
    kv.appendChild(catSel);
    bd.appendChild(kv);

    openModal(`添加${labelName}提示词`, bd, [
      { label: "取消", onClick: closeModal },
      {
        label: "添加自定义模型",
        primary: true,
        onClick: () => {
          const lbl = nameInp.value.trim();
          if (!lbl) return;
          const tid = lbl.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, "_").slice(0, 32) || ("custom_" + Date.now().toString(36));
          closeModal();
          onAdd({ targetId: tid, label: lbl, category: catSel.value });
        },
      },
    ]);
  }

  function renderPromptTargetsBar({
    targets, catalog, activeTargetId, entityLabel,
    onSelect, onAdd, onRename, onDelete, onLocalAgent, onMcpGenerate, onDispatchAgent, onLocalAi, notify, openModal, closeModal,
  }) {
    const labelName = String(entityLabel || "生成模型");
    const wrap = el("div", "dr-col");
    wrap.style.gap = "6px";
    const pills = el("div", "dr-target-pills");
    const list = Array.isArray(targets) ? targets : [];
    const active = list.find((t) => t.targetId === activeTargetId) || list[0] || null;

    list.forEach((t) => {
      const p = el("button", "dr-target-pill" + (active && active.targetId === t.targetId ? " on" : ""), t.label);
      p.type = "button";
      p.title = `模型 ID：${t.targetId} · 来源：${t.source || "manual"}`;
      p.onclick = () => onSelect && onSelect(t.targetId);
      p.addEventListener("contextmenu", (ev) => {
        openContextMenu(ev, [
          { header: t.label || t.targetId },
          { label: "切换到此模型", onClick: () => onSelect && onSelect(t.targetId) },
          typeof onRename === "function" ? {
            label: "重命名标签",
            onClick: () => openRenameModal({
              openModal,
              closeModal,
              title: "重命名模型标签",
              label: "输入新的模型标签：",
              value: t.label || "",
              onConfirm: (next) => onRename(t, next),
            }),
          } : null,
          {
            label: "本地 Agent 生成",
            onClick: () => {
              if (typeof onLocalAgent === "function") onLocalAgent(t);
              else if (typeof onDispatchAgent === "function") onDispatchAgent(t);
              else if (typeof onLocalAi === "function") onLocalAi(t);
            },
          },
          {
            label: "MCP 生成并复制",
            onClick: () => {
              if (typeof onMcpGenerate === "function") onMcpGenerate(t);
              else if (typeof onDispatchAgent === "function") onDispatchAgent(t);
            },
          },
          { sep: true },
          {
            label: "删除模型",
            danger: true,
            onClick: () => onDelete && onDelete(t),
          },
        ], { anchorEl: p });
      });
      pills.appendChild(p);
    });

    const addB = el("button", "dr-btn xs", `+ 添加${labelName}`);
    addB.type = "button";
    addB.onclick = () => openAddPromptTargetModal({ catalog, existingTargets: list, entityLabel: labelName, openModal, closeModal, onAdd });
    pills.appendChild(addB);
    wrap.appendChild(pills);

    if (active) {
      const bar = el("div", "dr-row");
      const localB = el("button", "dr-btn xs cyan", "本地 Agent");
      localB.type = "button";
      localB.title = "派发给 MTNode 本地 Agent 生成并写回";
      localB.onclick = () => {
        if (typeof onLocalAgent === "function") onLocalAgent(active);
        else if (typeof onDispatchAgent === "function") onDispatchAgent(active);
        else if (typeof onLocalAi === "function") onLocalAi(active);
      };
      const mcpB = el("button", "dr-btn xs pri", "MCP 生成");
      mcpB.type = "button";
      mcpB.title = "生成面向第三方 Agent 的 MCP 提示词并复制到剪贴板";
      mcpB.onclick = () => {
        if (typeof onMcpGenerate === "function") onMcpGenerate(active);
        else if (typeof onDispatchAgent === "function") onDispatchAgent(active);
      };
      const rmB = el("button", "dr-btn xs bad", "删除模型");
      rmB.type = "button";
      rmB.onclick = () => onDelete && onDelete(active);
      const srcChip = el("span", "dr-chip", active.source === "local_ai" ? "本地AI" : active.source === "agent" ? "Agent" : "手动");
      bar.append(srcChip, localB, mcpB, rmB);
      wrap.appendChild(bar);
    }
    return wrap;
  }

  function formatAuditTs(ts) {
    if (!ts) return "--";
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return String(ts).slice(5, 19);
    const p2 = (n) => String(n).padStart(2, "0");
    return `${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
  }

  /* ── 1C. 作品素材库（全作品汇总 + 引用分镜单行 + 占位补图 + MTNode 素材库双向同步）── */
  function openImportFromAssetLibModal(ctx) {
    const { project, openModal, closeModal, notify, reloadCurrentWork } = ctx;
    const body = el("div", "dr-col");
    body.style.minHeight = "340px";
    const bar = el("div", "dr-row");
    const qInp = el("input", "dr-input sm");
    qInp.placeholder = "搜索 MTNode 素材库（名称 / 分类 / 描述）…";
    qInp.style.flex = "1";
    const scopeSel = el("select", "dr-select sm");
    const og = el("option", "", "导入至：全局素材"); og.value = "global"; scopeSel.appendChild(og);
    (project.chapters || []).forEach((ch) => {
      const o = el("option", "", `导入至：第 ${ch.index} 幕 · ${ch.title}`);
      o.value = ch.id;
      scopeSel.appendChild(o);
    });
    const searchB = el("button", "dr-btn sm", "查询");
    bar.append(qInp, scopeSel, searchB);
    body.appendChild(bar);

    const listWrap = el("div", "dr-lib-pick-list");
    listWrap.appendChild(el("div", "dr-mu", "正在读取 MTNode 素材库…"));
    body.appendChild(listWrap);

    const picked = new Set();
    let libItems = [];

    const drawList = () => {
      listWrap.innerHTML = "";
      if (!libItems.length) {
        listWrap.appendChild(el("div", "dr-mu", "未找到匹配的 MTNode 素材库条目。"));
        return;
      }
      libItems.forEach((it) => {
        const row = el("label", "dr-lib-pick-row");
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = picked.has(it.id);
        cb.onchange = () => { if (cb.checked) picked.add(it.id); else picked.delete(it.id); };
        const info = el("div", "dr-col");
        info.style.gap = "2px";
        info.style.flex = "1";
        info.style.minWidth = "0";
        info.append(
          el("div", "", it.displayName || it.rel),
          el("div", "dr-mu dr-mono", `${it.category || "根目录"} · ${it.itemCount || 0} 项`),
        );
        row.append(cb, info);
        listWrap.appendChild(row);
      });
    };

    const loadLib = async () => {
      listWrap.innerHTML = "";
      listWrap.appendChild(el("div", "dr-mu", "正在读取 MTNode 素材库…"));
      const r = await api().directorAgentOp({
        action: "asset_library_list",
        params: { data: { filter: qInp.value.trim(), limit: 120 } },
      });
      if (!r || !r.ok) {
        listWrap.innerHTML = "";
        listWrap.appendChild(el("div", "dr-mu", (r && r.error) || "读取 MTNode 素材库失败"));
        return;
      }
      libItems = Array.isArray(r.assets) ? r.assets : [];
      drawList();
    };
    searchB.onclick = loadLib;
    qInp.addEventListener("keydown", (e) => { if (e.key === "Enter") loadLib(); });
    loadLib();

    openModal("从 MTNode 素材库复制到本作品", body, [
      { label: "取消", onClick: closeModal },
      {
        label: "复制到本作品",
        primary: true,
        onClick: async () => {
          if (!picked.size) { notify("请先勾选要复制的素材", "warn"); return; }
          const sc = scopeSel.value;
          const r = await api().directorAgentOp({
            action: "import_from_asset_library",
            params: {
              workId: project.id,
              chapterId: sc !== "global" ? sc : undefined,
              data: {
                scope: sc !== "global" ? "chapter" : "global",
                libraryAssetIds: Array.from(picked),
                activateInAllChapters: sc === "global",
              },
            },
          });
          if (!r || !r.ok) { notify((r && r.error) || "复制失败", "err"); return; }
          closeModal();
          notify(`已从素材库复制 ${r.count || picked.size} 个素材到本作品`, "ok");
          if (typeof reloadCurrentWork === "function") await reloadCurrentWork();
        },
      },
    ], { wide: true });
  }

  function renderAudioRefGallery({ asset, project, saveProject, rerender, notify, openModal, closeModal, isChapterAsset }) {
    C().syncAssetRefFields(asset);
    const card = el("div", "dr-layer-card");
    const hd = el("div", "dr-layer-hd");
    const lt = el("div", "dr-row-nw");
    lt.append(el("span", "dr-lbl", `音频版本画廊 (${asset.refGallery.length})`), el("span", "dr-mu", "支持干声/混音/多版本"));
    const addB = el("button", "dr-btn xs pri", "+ 添加音频");
    addB.onclick = async () => {
      const pick = await api().directorPickFile({
        title: "选择音频文件（可多选）",
        multi: true,
        filters: [{ name: "Audio", extensions: ["mp3", "wav", "ogg", "flac", "aac", "m4a"] }],
      });
      if (!pick || pick.canceled) return;
      const paths = Array.isArray(pick.paths) && pick.paths.length ? pick.paths : pick.path ? [pick.path] : [];
      if (!paths.length) return;
      for (const fp of paths) {
        const imp = await api().directorImportMedia({ projectId: project.id, srcPath: fp, category: "audio" });
        const savedPath = (imp && imp.ok && imp.path) ? imp.path : fp;
        const norm = String(savedPath).replace(/\\/g, "/").toLowerCase();
        if (asset.refGallery.some((x) => x.path.replace(/\\/g, "/").toLowerCase() === norm)) continue;
        asset.refGallery.push({
          id: C().uid("rg"),
          label: fp.split(/[\\/]/).pop().replace(/\.[^.]+$/, ""),
          role: asset.refGallery.length === 0 ? "master" : "take",
          path: savedPath,
          isPrimary: asset.refGallery.length === 0,
        });
      }
      asset.placeholder = false;
      C().syncAssetRefFields(asset);
      saveProject();
      rerender();
      notify(`已添加 ${paths.length} 个音频版本`, "ok");
    };
    hd.append(lt, addB);
    card.appendChild(hd);

    if (!asset.refGallery.length) {
      card.appendChild(el("div", "dr-mu", "暂无音频文件，可点击「+ 添加音频」或在上方直接生成。"));
      return card;
    }

    const listEl = el("div", "dr-audio-ver-list");
    asset.refGallery.forEach((item) => {
      const row = el("div", "dr-audio-ver-row" + (item.isPrimary ? " is-primary" : ""));
      const playB = el("button", "dr-btn xs dr-audio-play-btn", "▶");
      playB.type = "button";
      playB.title = "试听该版本";
      playB.onclick = (ev) => { ev.stopPropagation(); toggleCardAudio(item.path, playB, notify); };

      const nm = el("span", "dr-ellip dr-audio-ver-name", item.label || item.path.split(/[\\/]/).pop());
      nm.title = item.path;
      nm.onclick = () => { if (typeof openFilePeek === "function") openFilePeek(item.path); };

      const rSel = el("select", "dr-select sm");
      rSel.style.cssText = "height:20px;font-size:10px;padding:0 3px;width:82px;flex:none;";
      (C().AUDIO_REF_ROLES || []).forEach((rl) => {
        const o = el("option", "", rl.label);
        o.value = rl.id;
        if (item.role === rl.id) o.selected = true;
        rSel.appendChild(o);
      });
      rSel.onchange = () => { item.role = rSel.value; C().syncAssetRefFields(asset); saveProject(); };

      const pBtn = el("button", "dr-btn xs" + (item.isPrimary ? " pri" : ""), item.isPrimary ? "主" : "设主");
      pBtn.type = "button";
      pBtn.onclick = () => {
        asset.refGallery.forEach((g) => { g.isPrimary = g.id === item.id; });
        C().syncAssetRefFields(asset);
        saveProject();
        rerender();
      };
      const rmBtn = el("button", "dr-btn xs bad", "✕");
      rmBtn.type = "button";
      const rmItem = () => {
        const rmNorm = String(item.path || "").replace(/\\/g, "/").toLowerCase();
        asset.refGallery = asset.refGallery.filter((g) => g.id !== item.id);
        if (asset.mediaPath && asset.mediaPath.replace(/\\/g, "/").toLowerCase() === rmNorm) asset.mediaPath = "";
        C().syncAssetRefFields(asset);
        saveProject();
        rerender();
      };
      rmBtn.onclick = rmItem;

      row.addEventListener("contextmenu", (ev) => {
        openContextMenu(ev, [
          { header: item.label || "音频版本" },
          { label: "试听 / 停止", onClick: () => toggleCardAudio(item.path, playB, notify) },
          { label: "右侧波形预览", onClick: () => { if (typeof openFilePeek === "function") openFilePeek(item.path); } },
          typeof openModal === "function" ? {
            label: "重命名标签",
            onClick: () => openRenameModal({
              openModal, closeModal,
              title: "重命名音频版本",
              label: "输入新的版本名：",
              value: item.label || "",
              onConfirm: (next) => { item.label = next; C().syncAssetRefFields(asset); saveProject(); rerender(); notify("已重命名音频版本", "ok"); },
            }),
          } : null,
          !item.isPrimary ? {
            label: "设为主音频",
            onClick: () => {
              asset.refGallery.forEach((g) => { g.isPrimary = g.id === item.id; });
              C().syncAssetRefFields(asset);
              saveProject();
              rerender();
            },
          } : null,
          { label: "在资源管理器中显示", onClick: () => revealFileInExplorer(item.path, notify) },
          { sep: true },
          { label: "移除版本", danger: true, onClick: rmItem },
        ], { anchorEl: row });
      });

      row.append(playB, nm, rSel, pBtn, rmBtn);
      listEl.appendChild(row);
    });
    card.appendChild(listEl);
    return card;
  }

  function renderAudioAssetInspector({ ast, selEntry, ownerCh, isChapterAsset, ctx, iSc }) {
    const { state, project, saveProject, rerender, notify } = ctx;
    if (!ast.audioProfile || typeof ast.audioProfile !== "object") {
      ast.audioProfile = C().createDefaultAudioProfile({ role: C().audioRoleOfAsset(ast) }, ast.voiceBinding);
    }
    const ap = ast.audioProfile;
    const role = ap.role || "voice";
    const audioProvs = state.audioProviders || { voice: [], bgm: [], sfx: [], breezePresets: [] };
    const breezePresets = Array.isArray(audioProvs.breezePresets) ? audioProvs.breezePresets : [];

    // 音频定位切换条：配音 / 背景音乐 / 音效
    const roleSeg = el("div", "dr-seg dr-audio-role-seg");
    roleSeg.style.marginBottom = "10px";
    C().AUDIO_ROLES.forEach((r) => {
      const b = el("button", role === r.id ? "on" : "", `${r.icon} ${r.short}`);
      b.type = "button";
      b.title = r.label;
      b.onclick = () => {
        if (ap.role === r.id) return;
        const hadValues = Array.isArray(ast.spec) && ast.spec.some((x) => x && String(x.value || "").trim());
        ap.role = r.id;
        ap.provider = r.id === "sfx" ? "manual" : "auto";
        if (!hadValues) ast.spec = C().createDefaultSpecForAsset("audio", null, ast.description || "", r.id);
        saveProject();
        rerender();
      };
      roleSeg.appendChild(b);
    });
    iSc.appendChild(roleSeg);

    // 主音频播放器
    const primaryAudioPath = C().assetThumbPathOf(ast) || ast.mediaPath || "";
    if (primaryAudioPath && /\.(mp3|wav|ogg|flac|aac|m4a)$/i.test(primaryAudioPath)) {
      const playerCard = el("div", "dr-audio-player-card");
      const audioEl = document.createElement("audio");
      audioEl.controls = true;
      audioEl.preload = "metadata";
      audioEl.className = "dr-audio-player";
      audioEl.src = mediaUrlOf(primaryAudioPath);
      const pMeta = el("div", "dr-row dr-between");
      const pvBtn = el("button", "dr-btn xs", "波形预览");
      pvBtn.type = "button";
      pvBtn.dataset.drPeekTrigger = "1";
      pvBtn.onclick = () => peekMediaFile(primaryAudioPath, project, notify);
      pMeta.append(
        el("span", "dr-mu dr-mono dr-ellip", primaryAudioPath.split(/[\\/]/).pop()),
        pvBtn,
      );
      playerCard.append(audioEl, pMeta);
      iSc.appendChild(playerCard);
    }

    // 多音频版本画廊
    iSc.appendChild(renderAudioRefGallery({
      asset: ast,
      project,
      saveProject,
      rerender,
      notify,
      openModal: ctx.openModal,
      closeModal: ctx.closeModal,
      isChapterAsset,
    }));

    // 定位专属生成面板
    const genCard = el("div", "dr-layer-card");
    const gHd = el("div", "dr-layer-hd");
    const rInfo = C().audioRoleInfo(role);
    gHd.append(
      el("span", "dr-layer-badge", `${rInfo.icon} ${rInfo.label}`),
      el("span", "dr-mu", role === "bgm" ? "Suno / YuE2" : role === "voice" ? "Breeze / DeepSeek / MOSS" : "导入 / Agent"),
    );
    genCard.appendChild(gHd);

    const runAudioGen = async (extraOpts) => {
      if (!window.MTDirectorMcp || typeof window.MTDirectorMcp.execute !== "function") { notify("导演台执行桥未就绪", "err"); return; }
      if (ctx.saveProjectNow) await ctx.saveProjectNow();
      notify(`正在生成${rInfo.short}…`, "ok");
      const r = await window.MTDirectorMcp.execute("generate_asset_audio", {
        workId: project.id,
        chapterId: isChapterAsset ? ownerCh.id : undefined,
        assetId: ast.id,
        data: Object.assign({ scope: isChapterAsset ? "chapter" : "global", role }, extraOpts || {}),
      }, { fromUi: true });
      if (!r || !r.ok) { notify((r && r.error) || "音频生成失败", "err"); return; }
      notify(`${rInfo.short}生成成功（${r.engine || "AI"}）`, "ok");
      if (ctx.reloadCurrentWork) await ctx.reloadCurrentWork();
    };

    if (role === "voice") {
      const kv = el("div", "dr-kv");
      // 绑定角色
      kv.appendChild(el("span", "dr-mu", "绑定角色"));
      const chSel = el("select", "dr-select sm");
      const emptyO = el("option", "", "（不绑定特定角色）"); emptyO.value = ""; chSel.appendChild(emptyO);
      (project.global.assets || []).filter((x) => x && x.kind === "character").forEach((c) => {
        const o = el("option", "", `${c.name} (@${c.handle || c.name})`);
        o.value = c.id;
        if (ap.characterId === c.id) o.selected = true;
        chSel.appendChild(o);
      });
      chSel.onchange = () => { ap.characterId = chSel.value; saveProject(); };
      kv.appendChild(chSel);

      // 提供商
      kv.appendChild(el("span", "dr-mu", "配音提供商"));
      const provSel = el("select", "dr-select sm");
      const vProvs = (audioProvs.voice && audioProvs.voice.length) ? audioProvs.voice : [
        { id: "auto", label: "自动选择就绪引擎", statusText: "" },
        { id: "breeze", label: "Breeze TTS 2（本地）", statusText: "" },
        { id: "deepseek_tts", label: "DeepSeek 语音（云端）", statusText: "" },
        { id: "mosstts", label: "MOSS-TTS-Nano（内置）", statusText: "" },
      ];
      vProvs.forEach((p) => {
        const o = el("option", "", `${p.label}${p.statusText ? " · " + p.statusText : ""}`);
        o.value = p.id;
        if ((ap.provider || "auto") === p.id) o.selected = true;
        provSel.appendChild(o);
      });
      provSel.onchange = () => {
        ap.provider = provSel.value;
        if (!ast.voiceBinding) ast.voiceBinding = {};
        ast.voiceBinding.engine = ap.provider;
        saveProject();
        rerender();
      };
      kv.appendChild(provSel);

      if (ap.provider === "deepseek_tts") {
        kv.appendChild(el("span", "dr-mu", "DeepSeek 音色"));
        const dsSel = el("select", "dr-select sm");
        [["stella", "stella（女声）"], ["tide", "tide（男声）"]].forEach(([v, l]) => {
          const o = el("option", "", l); o.value = v; if (ap.deepseekVoice === v) o.selected = true; dsSel.appendChild(o);
        });
        dsSel.onchange = () => { ap.deepseekVoice = dsSel.value; saveProject(); };
        kv.appendChild(dsSel);
      } else {
        kv.appendChild(el("span", "dr-mu", "预设音色"));
        if (breezePresets.length) {
          const prSel = el("select", "dr-select sm");
          const noneO = el("option", "", "（自动 / 使用参考音频）"); noneO.value = ""; prSel.appendChild(noneO);
          breezePresets.forEach((bp) => {
            const id = String(bp.id || bp.presetId || "");
            const o = el("option", "", String(bp.name || bp.label || id));
            o.value = id;
            if (ap.voicePresetId === id) o.selected = true;
            prSel.appendChild(o);
          });
          prSel.onchange = () => {
            ap.voicePresetId = prSel.value;
            if (!ast.voiceBinding) ast.voiceBinding = {};
            ast.voiceBinding.presetId = ap.voicePresetId;
            saveProject();
          };
          kv.appendChild(prSel);
        } else {
          const prInp = el("input", "dr-input sm");
          prInp.value = ap.voicePresetId || "";
          prInp.placeholder = "Breeze 预设音色 ID（可选）";
          prInp.onchange = () => {
            ap.voicePresetId = prInp.value.trim();
            if (!ast.voiceBinding) ast.voiceBinding = {};
            ast.voiceBinding.presetId = ap.voicePresetId;
            saveProject();
          };
          kv.appendChild(prInp);
        }

        kv.appendChild(el("span", "dr-mu", "克隆参考音"));
        const refRow = el("div", "dr-row-nw");
        const refInp = el("input", "dr-input sm dr-mono");
        refInp.style.flex = "1";
        refInp.value = ap.refAudioPath || "";
        refInp.placeholder = "可选：音色克隆样本路径";
        refInp.onchange = () => {
          ap.refAudioPath = refInp.value.trim();
          if (!ast.voiceBinding) ast.voiceBinding = {};
          ast.voiceBinding.refAudio = ap.refAudioPath;
          saveProject();
        };
        const refPick = el("button", "dr-btn xs", "选");
        refPick.type = "button";
        refPick.onclick = async () => {
          const pick = await api().directorPickFile({ title: "选择音色参考音频", filters: [{ name: "Audio", extensions: ["wav", "mp3", "m4a", "flac", "ogg"] }] });
          if (!pick || pick.canceled || !pick.path) return;
          const imp = await api().directorImportMedia({ projectId: project.id, srcPath: pick.path, category: "audio" });
          ap.refAudioPath = (imp && imp.ok && imp.path) ? imp.path : pick.path;
          refInp.value = ap.refAudioPath;
          if (!ast.voiceBinding) ast.voiceBinding = {};
          ast.voiceBinding.refAudio = ap.refAudioPath;
          saveProject();
        };
        refRow.append(refInp, refPick);
        kv.appendChild(refRow);

        kv.appendChild(el("span", "dr-mu", "模式 / 语速"));
        const msRow = el("div", "dr-row-nw");
        const modeSel = el("select", "dr-select sm");
        [["auto", "自动"], ["clone", "克隆"], ["design", "设计"]].forEach(([v, l]) => {
          const o = el("option", "", l); o.value = v; if ((ap.voiceMode || "auto") === v) o.selected = true; modeSel.appendChild(o);
        });
        modeSel.onchange = () => { ap.voiceMode = modeSel.value; saveProject(); };
        const spdInp = el("input", "dr-input sm dr-mono");
        spdInp.type = "number"; spdInp.step = "0.05"; spdInp.min = "0.5"; spdInp.max = "2";
        spdInp.style.width = "64px";
        spdInp.value = String(ap.speed || 1);
        spdInp.onchange = () => { ap.speed = Math.max(0.5, Math.min(2, Number(spdInp.value) || 1)); saveProject(); };
        const clLbl = el("label", "dr-row-nw");
        const clCb = document.createElement("input"); clCb.type = "checkbox"; clCb.checked = !!ap.useCloud;
        clCb.onchange = () => { ap.useCloud = clCb.checked; saveProject(); };
        clLbl.append(clCb, el("span", "dr-mu", "☁云"));
        msRow.append(modeSel, spdInp, el("span", "dr-mu", "x"), clLbl);
        kv.appendChild(msRow);
      }

      genCard.appendChild(kv);
      const instTa = createAutoTextarea("dr-textarea sm dr-auto-ta", { rows: 2, value: ap.instruction || "", placeholder: "语气 / 情绪表演指令（如：低沉冷静、语速克制、略带疲惫）" });
      instTa.oninput = () => { ap.instruction = instTa.value; saveProject(true); };
      const lineTa = createAutoTextarea("dr-textarea sm dr-auto-ta", { rows: 3, value: ap.sampleLine || "", placeholder: "试听台词 / 配音正文（生成后自动加入音频版本并设为主音频）" });
      lineTa.oninput = () => { ap.sampleLine = lineTa.value; saveProject(true); };
      const genB = el("button", "dr-btn pri sm", "🎙 生成配音");
      genB.type = "button";
      genB.onclick = () => runAudioGen({ text: lineTa.value, instruction: instTa.value });
      genCard.append(instTa, lineTa, genB);
    } else if (role === "bgm") {
      const kv = el("div", "dr-kv");
      kv.appendChild(el("span", "dr-mu", "配乐提供商"));
      const provSel = el("select", "dr-select sm");
      const bProvs = (audioProvs.bgm && audioProvs.bgm.length) ? audioProvs.bgm : [
        { id: "auto", label: "自动选择就绪引擎", statusText: "" },
        { id: "suno", label: "Suno（云端 MCP 配乐）", statusText: "" },
        { id: "yue2", label: "YuE2（本地配乐生成）", statusText: "" },
      ];
      bProvs.forEach((p) => {
        const o = el("option", "", `${p.label}${p.statusText ? " · " + p.statusText : ""}`);
        o.value = p.id;
        if ((ap.provider || "auto") === p.id) o.selected = true;
        provSel.appendChild(o);
      });
      provSel.onchange = () => { ap.provider = provSel.value; saveProject(); rerender(); };
      kv.appendChild(provSel);

      kv.appendChild(el("span", "dr-mu", "时长 / BPM"));
      const dbRow = el("div", "dr-row-nw");
      const durInp = el("input", "dr-input sm dr-mono");
      durInp.type = "number"; durInp.min = "5"; durInp.max = "300"; durInp.style.width = "62px";
      durInp.value = String(ap.durationSec || 30);
      durInp.onchange = () => { ap.durationSec = Math.max(5, Math.min(300, Number(durInp.value) || 30)); saveProject(); };
      const bpmInp = el("input", "dr-input sm dr-mono");
      bpmInp.type = "number"; bpmInp.min = "0"; bpmInp.max = "260"; bpmInp.style.width = "62px";
      bpmInp.value = String(ap.bpm || 0); bpmInp.placeholder = "BPM";
      bpmInp.onchange = () => { ap.bpm = Math.max(0, Math.round(Number(bpmInp.value) || 0)); saveProject(); };
      const lpLbl = el("label", "dr-row-nw");
      const lpCb = document.createElement("input"); lpCb.type = "checkbox"; lpCb.checked = !!ap.loopable;
      lpCb.onchange = () => { ap.loopable = lpCb.checked; saveProject(); };
      lpLbl.append(lpCb, el("span", "dr-mu", "循环"));
      dbRow.append(durInp, el("span", "dr-mu", "s"), bpmInp, lpLbl);
      kv.appendChild(dbRow);

      kv.appendChild(el("span", "dr-mu", "曲名 / 格式"));
      const tfRow = el("div", "dr-row-nw");
      const ttlInp = el("input", "dr-input sm");
      ttlInp.style.flex = "1";
      ttlInp.value = ap.title || "";
      ttlInp.placeholder = "曲目标题（Suno 可选）";
      ttlInp.onchange = () => { ap.title = ttlInp.value; saveProject(); };
      const fmtSel = el("select", "dr-select sm");
      [["mp3", "MP3"], ["wav", "WAV"]].forEach(([v, l]) => {
        const o = el("option", "", l); o.value = v; if ((ap.format || "mp3") === v) o.selected = true; fmtSel.appendChild(o);
      });
      fmtSel.onchange = () => { ap.format = fmtSel.value; saveProject(); };
      tfRow.append(ttlInp, fmtSel);
      kv.appendChild(tfRow);

      kv.appendChild(el("span", "dr-mu", "人声 / 选项"));
      const optRow = el("div", "dr-row-nw");
      const instLbl = el("label", "dr-row-nw");
      const instCb = document.createElement("input"); instCb.type = "checkbox"; instCb.checked = !!ap.instrumental;
      instCb.onchange = () => { ap.instrumental = instCb.checked; saveProject(); };
      instLbl.append(instCb, el("span", "dr-mu", "纯音乐"));
      const vgSel = el("select", "dr-select sm");
      [["", "人声默认"], ["m", "男声"], ["f", "女声"]].forEach(([v, l]) => {
        const o = el("option", "", l); o.value = v; if ((ap.vocalGender || "") === v) o.selected = true; vgSel.appendChild(o);
      });
      vgSel.onchange = () => { ap.vocalGender = vgSel.value; saveProject(); };
      const clLbl = el("label", "dr-row-nw");
      const clCb = document.createElement("input"); clCb.type = "checkbox"; clCb.checked = !!ap.useCloud;
      clCb.onchange = () => { ap.useCloud = clCb.checked; saveProject(); };
      clLbl.append(clCb, el("span", "dr-mu", "☁云"));
      optRow.append(instLbl, vgSel, clLbl);
      kv.appendChild(optRow);
      genCard.appendChild(kv);

      const styleTa = createAutoTextarea("dr-textarea sm dr-auto-ta", { rows: 2, value: ap.styleTags || "", placeholder: "Suno / YuE2 风格标签（如：cinematic orchestral, dark synth bass, war drums, 120 BPM）" });
      styleTa.oninput = () => { ap.styleTags = styleTa.value; saveProject(true); };
      const negTa = createAutoTextarea("dr-textarea sm dr-auto-ta", { rows: 1, value: ap.negativeTags || "", placeholder: "排除标签（可选，如：vocals, pop, lo-fi）" });
      negTa.oninput = () => { ap.negativeTags = negTa.value; saveProject(true); };
      const lyrTa = createAutoTextarea("dr-textarea sm dr-mono dr-auto-ta", { rows: 4, value: ap.lyrics || "", placeholder: "歌词 / 曲式段落（可选，如 [Intro] / [Verse] / [Chorus]）" });
      lyrTa.oninput = () => { ap.lyrics = lyrTa.value; saveProject(true); };
      const genB = el("button", "dr-btn pri sm", "🎵 生成背景音乐");
      genB.type = "button";
      genB.onclick = () => runAudioGen({
        style: styleTa.value,
        negativeTags: negTa.value,
        lyrics: lyrTa.value,
        title: ap.title || ast.name,
        instrumental: !!ap.instrumental,
        vocalGender: ap.vocalGender,
        durationSec: Number(ap.durationSec) || 30,
        format: ap.format || "mp3",
      });
      genCard.append(styleTa, negTa, lyrTa, genB);
    } else {
      const kv = el("div", "dr-kv");
      kv.appendChild(el("span", "dr-mu", "音效分类"));
      const sSel = el("select", "dr-select sm");
      (C().AUDIO_SFX_CATEGORIES || []).forEach((c) => {
        const o = el("option", "", c.label); o.value = c.id; if ((ap.sfxCategory || "foley") === c.id) o.selected = true; sSel.appendChild(o);
      });
      sSel.onchange = () => { ap.sfxCategory = sSel.value; saveProject(); };
      kv.appendChild(sSel);

      kv.appendChild(el("span", "dr-mu", "时长 / 循环"));
      const dlRow = el("div", "dr-row-nw");
      const durInp = el("input", "dr-input sm dr-mono");
      durInp.type = "number"; durInp.step = "0.5"; durInp.min = "0.5"; durInp.max = "120"; durInp.style.width = "64px";
      durInp.value = String(ap.durationSec || 3);
      durInp.onchange = () => { ap.durationSec = Math.max(0.5, Number(durInp.value) || 3); saveProject(); };
      const lpLbl = el("label", "dr-row-nw");
      const lpCb = document.createElement("input"); lpCb.type = "checkbox"; lpCb.checked = !!ap.loopable;
      lpCb.onchange = () => { ap.loopable = lpCb.checked; saveProject(); };
      lpLbl.append(lpCb, el("span", "dr-mu", "可循环铺底"));
      dlRow.append(durInp, el("span", "dr-mu", "s"), lpLbl);
      kv.appendChild(dlRow);
      genCard.appendChild(kv);
      genCard.appendChild(el("div", "dr-mu", "音效支持导入本地 WAV/MP3 或在下方编写 ElevenLabs SFX / Stable Audio 提示词交由第三方 Agent 生成导入。"));
    }
    iSc.appendChild(genCard);

    // 基础设定表单（按音频定位切换模板）
    const l1 = el("div", "dr-layer-card");
    const l1Hd = el("div", "dr-layer-hd");
    l1Hd.append(el("span", "dr-layer-badge", "基础设定"), el("span", "dr-mu", `${rInfo.short}专属字段 · 可自由增删`));
    l1.appendChild(l1Hd);
    l1.appendChild(renderSpecForm({
      spec: ast.spec,
      addPlaceholder: role === "bgm" ? "如：史诗弦乐 + 重低音" : role === "voice" ? "如：清冷克制女声" : "如：湿石板急促脚步",
      onChange: (nextSpec, flush, needRender) => {
        ast.spec = nextSpec;
        const plain = C().specToPlainText(nextSpec);
        if (plain) { ast.appearancePrompt = plain; ast.description = plain; }
        saveProject(!flush);
        if (needRender) rerender();
      },
    }));
    iSc.appendChild(l1);

    // 音频模型提示词（按平台）
    const l2 = el("div", "dr-layer-card");
    const l2Hd = el("div", "dr-layer-hd");
    l2Hd.append(el("span", "dr-layer-badge l2", "音频模型提示词"), el("span", "dr-mu", role === "bgm" ? "Suno / YuE2 / Udio" : role === "voice" ? "Breeze / DeepSeek" : "ElevenLabs SFX / Stable Audio"));
    l2.appendChild(l2Hd);
    const catalog = C().audioPromptTargetsForRole(role);
    const activeTarget = ast.promptTargets.find((t) => t.targetId === ast.activePromptTargetId) || ast.promptTargets[0] || null;
    if (activeTarget) ast.activePromptTargetId = activeTarget.targetId;
    l2.appendChild(renderPromptTargetsBar({
      targets: ast.promptTargets,
      catalog,
      activeTargetId: ast.activePromptTargetId,
      entityLabel: "音频生成模型",
      notify,
      openModal: ctx.openModal,
      closeModal: ctx.closeModal,
      onSelect: (tid) => { ast.activePromptTargetId = tid; saveProject(true); rerender(); },
      onRename: (t, nextLabel) => { t.label = nextLabel; t.updatedAt = C().nowIso(); saveProject(); rerender(); notify("已重命名模型", "ok"); },
      onAdd: ({ targetId, label, category }) => {
        let hit = ast.promptTargets.find((t) => t.targetId === targetId);
        if (!hit) {
          hit = { id: "pt_" + targetId + "_" + Date.now().toString(36).slice(-3), targetId, label, category: category || "audio", prompt: "", negativePrompt: "", params: "", source: "manual", updatedAt: C().nowIso() };
          ast.promptTargets.push(hit);
        }
        ast.activePromptTargetId = hit.targetId;
        saveProject();
        rerender();
      },
      onDelete: (t) => {
        ast.promptTargets = ast.promptTargets.filter((x) => x.targetId !== t.targetId);
        ast.activePromptTargetId = (ast.promptTargets[0] && ast.promptTargets[0].targetId) || "";
        saveProject();
        rerender();
      },
      onLocalAgent: (t) => {
        const msg = C().buildTargetPromptMcpPrompt({ entityType: isChapterAsset ? "chapter_asset" : "global_asset", work: project, chapter: ownerCh || null, asset: ast, target: t });
        if (typeof agentSessionSend === "function") { agentSessionSend(msg); notify(`已派发给本地 Agent 生成 ${t.label} 提示词`, "ok"); }
        else showMcpPromptPopover({ title: `${t.label} MCP 指令`, text: msg, badge: "未检测到活跃本地会话 · 已自动复制", notify });
      },
      onMcpGenerate: (t) => {
        const msg = C().buildTargetPromptMcpPrompt({ entityType: isChapterAsset ? "chapter_asset" : "global_asset", work: project, chapter: ownerCh || null, asset: ast, target: t });
        showMcpPromptPopover({ title: `${t.label} · MCP 提示词`, text: msg, notify });
      },
    }));
    if (!activeTarget) {
      l2.appendChild(el("div", "dr-mu", `点击「+ 添加音频生成模型」创建 ${role === "bgm" ? "Suno / YuE2 / Udio" : role === "voice" ? "Breeze TTS / DeepSeek" : "ElevenLabs SFX / Stable Audio"} 提示词。`));
    } else {
      const pta = el("textarea", "dr-textarea dr-mono");
      pta.rows = 5;
      pta.value = activeTarget.prompt || "";
      pta.placeholder = `输入针对 ${activeTarget.label} 的提示词…`;
      pta.oninput = () => { activeTarget.prompt = pta.value; activeTarget.source = "manual"; activeTarget.updatedAt = C().nowIso(); saveProject(true); };
      const nta = createAutoTextarea("dr-textarea sm dr-auto-ta", { rows: 2, value: activeTarget.negativePrompt || "", placeholder: "排除标签 / 负向描述（可选）" });
      nta.oninput = () => { activeTarget.negativePrompt = nta.value; saveProject(true); };
      l2.append(pta, nta);
      if (role === "bgm" && /suno|udio|yue/i.test(activeTarget.targetId)) {
        const applyB = el("button", "dr-btn xs cyan", "应用到上方配乐参数");
        applyB.type = "button";
        applyB.onclick = () => {
          if (parseSunoPromptIntoProfile(pta.value, nta.value, ap)) {
            saveProject();
            rerender();
            notify("已解析并回填风格/歌词/排除标签", "ok");
          }
        };
        l2.appendChild(applyB);
      }
    }
    iSc.appendChild(l2);
  }

  function renderVideoAssetInspector({ ast, ownerCh, isChapterAsset, ctx, iSc }) {
    const { project, saveProject, rerender, notify } = ctx;
    const vidPath = C().assetThumbPathOf(ast) || ast.mediaPath || "";
    if (vidPath && /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(vidPath)) {
      const vCard = el("div", "dr-audio-player-card");
      const vid = document.createElement("video");
      vid.controls = true;
      vid.preload = "metadata";
      vid.playsInline = true;
      vid.poster = thumbUrlOf(vidPath, 480);
      vid.style.cssText = "width:100%;max-height:200px;border-radius:6px;background:#000;";
      vid.src = mediaUrlOf(vidPath);
      const vMeta = el("div", "dr-row dr-between");
      const vPeekB = el("button", "dr-btn xs pri", "右侧大图预览");
      vPeekB.type = "button";
      vPeekB.dataset.drPeekTrigger = "1";
      vPeekB.onclick = () => peekMediaFile(vidPath, project, notify);
      vMeta.append(
        el("span", "dr-mu dr-mono dr-ellip", vidPath.split(/[\\/]/).pop()),
        vPeekB,
      );
      vCard.append(vid, vMeta);
      iSc.appendChild(vCard);
    }
    const kv = el("div", "dr-kv");
    kv.style.marginBottom = "10px";
    kv.appendChild(el("span", "dr-mu", "视频定位"));
    const vrSel = el("select", "dr-select sm");
    (C().VIDEO_ROLES || []).forEach((vr) => {
      const o = el("option", "", vr.label);
      o.value = vr.id;
      if ((ast.videoRole || "ref_clip") === vr.id) o.selected = true;
      vrSel.appendChild(o);
    });
    vrSel.onchange = () => { ast.videoRole = vrSel.value; saveProject(); rerender(); };
    kv.appendChild(vrSel);
    iSc.appendChild(kv);

    const l1 = el("div", "dr-layer-card");
    const l1Hd = el("div", "dr-layer-hd");
    l1Hd.append(el("span", "dr-layer-badge", "基础设定"), el("span", "dr-mu", "可自由增删键值"));
    l1.appendChild(l1Hd);
    l1.appendChild(renderSpecForm({
      spec: ast.spec,
      addPlaceholder: "如：推轨长镜头 / 雨夜氛围",
      onChange: (nextSpec, flush, needRender) => {
        ast.spec = nextSpec;
        const plain = C().specToPlainText(nextSpec);
        if (plain) { ast.appearancePrompt = plain; ast.description = plain; }
        saveProject(!flush);
        if (needRender) rerender();
      },
    }));
    iSc.appendChild(l1);
    const l2 = el("div", "dr-layer-card");
    l2.appendChild(el("div", "dr-layer-hd")).append(el("span", "dr-layer-badge l2", "视频模型提示词"), el("span", "dr-mu", "可灵 / Wan / H3 / Veo"));
    const activeTarget = ast.promptTargets.find((t) => t.targetId === ast.activePromptTargetId) || ast.promptTargets[0] || null;
    if (activeTarget) ast.activePromptTargetId = activeTarget.targetId;
    l2.appendChild(renderPromptTargetsBar({
      targets: ast.promptTargets,
      catalog: C().SHOT_PROMPT_TARGETS,
      activeTargetId: ast.activePromptTargetId,
      entityLabel: "视频生成模型",
      notify,
      openModal: ctx.openModal,
      closeModal: ctx.closeModal,
      onSelect: (tid) => { ast.activePromptTargetId = tid; saveProject(true); rerender(); },
      onRename: (t, nextLabel) => { t.label = nextLabel; t.updatedAt = C().nowIso(); saveProject(); rerender(); notify("已重命名模型", "ok"); },
      onAdd: ({ targetId, label, category }) => {
        let hit = ast.promptTargets.find((t) => t.targetId === targetId);
        if (!hit) {
          hit = { id: "pt_" + targetId + "_" + Date.now().toString(36).slice(-3), targetId, label, category: category || "video", prompt: "", negativePrompt: "", params: "", source: "manual", updatedAt: C().nowIso() };
          ast.promptTargets.push(hit);
        }
        ast.activePromptTargetId = hit.targetId;
        saveProject();
        rerender();
      },
      onDelete: (t) => {
        ast.promptTargets = ast.promptTargets.filter((x) => x.targetId !== t.targetId);
        ast.activePromptTargetId = (ast.promptTargets[0] && ast.promptTargets[0].targetId) || "";
        saveProject();
        rerender();
      },
      onLocalAgent: (t) => {
        const msg = C().buildTargetPromptMcpPrompt({ entityType: isChapterAsset ? "chapter_asset" : "global_asset", work: project, chapter: ownerCh || null, asset: ast, target: t });
        if (typeof agentSessionSend === "function") { agentSessionSend(msg); notify(`已派发给本地 Agent 生成 ${t.label} 提示词`, "ok"); }
        else showMcpPromptPopover({ title: `${t.label} MCP 指令`, text: msg, badge: "未检测到活跃本地会话 · 已自动复制", notify });
      },
      onMcpGenerate: (t) => {
        const msg = C().buildTargetPromptMcpPrompt({ entityType: isChapterAsset ? "chapter_asset" : "global_asset", work: project, chapter: ownerCh || null, asset: ast, target: t });
        showMcpPromptPopover({ title: `${t.label} · MCP 提示词`, text: msg, notify });
      },
    }));
    if (activeTarget) {
      const pta = el("textarea", "dr-textarea dr-mono");
      pta.rows = 4;
      pta.value = activeTarget.prompt || "";
      pta.oninput = () => { activeTarget.prompt = pta.value; activeTarget.source = "manual"; saveProject(true); };
      l2.appendChild(pta);
    }
    iSc.appendChild(l2);
  }

  function renderGlobalAssetsMain(container, ctx) {
    const { state, project, saveProject, rerender, notify } = ctx;
    const domain = state.globalAssetDomain || "image"; // image | audio | video | all
    const scopeFilter = state.globalAssetScope || "all";
    const kindFilter = state.globalAssetKind || "all";
    const audioRoleFilter = state.globalAudioRole || "all";
    const videoRoleFilter = state.globalVideoRole || "all";
    const onlyPh = !!state.globalAssetPlaceholderOnly;
    const allEntries = C().collectAllWorkAssets(project, { includeGenerated: true });
    const allGroups = C().groupAssetLibraryEntries(allEntries);
    const imgCount = allGroups.filter((g) => g.mediaDomain === "image").length;
    const audCount = allGroups.filter((g) => g.mediaDomain === "audio").length;
    const vidCount = allGroups.filter((g) => g.mediaDomain === "video").length;

    const list = allEntries
      .filter((e) => {
        const dm = e.mediaDomain || C().mediaDomainOfAsset(e.asset);
        return domain === "all" || dm === domain;
      })
      .filter((e) => {
        if (scopeFilter === "all") return true;
        if (scopeFilter === "global") return e.scope === "global";
        if (scopeFilter === "generated") return e.scope === "generated";
        return e.chapterId === scopeFilter && e.scope === "chapter";
      })
      .filter((e) => {
        if (domain === "audio") {
          return audioRoleFilter === "all" || (e.audioRole || C().audioRoleOfAsset(e.asset)) === audioRoleFilter;
        }
        if (domain === "video") {
          return videoRoleFilter === "all" || (e.asset.videoRole || "ref_clip") === videoRoleFilter;
        }
        return kindFilter === "all" || e.asset.kind === kindFilter;
      })
      .filter((e) => !onlyPh || e.isPlaceholder);
    const groups = C().groupAssetLibraryEntries(list);

    const wrap = el("div");
    wrap.style.cssText = "display:grid;grid-template-columns:minmax(0,1fr) 428px;height:100%;min-height:0;overflow:hidden;";
    container.appendChild(wrap);

    const left = el("div", "dr-pn bg");
    // 三大媒体子库切换栏
    const domBar = el("div", "dr-domain-bar dr-bdb");
    const domSeg = el("div", "dr-seg");
    [
      ["image", `🖼 图像素材库 (${imgCount})`],
      ["audio", `🎧 音频素材库 (${audCount})`],
      ["video", `🎬 视频素材库 (${vidCount})`],
      ["all", `全部 (${allGroups.length})`],
    ].forEach(([id, lbl]) => {
      const b = el("button", domain === id ? "on" : "", lbl);
      b.type = "button";
      b.onclick = () => {
        stopCardAudio();
        state.globalAssetDomain = id;
        state.globalAssetKind = "all";
        rerender();
      };
      domSeg.appendChild(b);
    });
    const impLibB = el("button", "dr-btn sm", "从素材库引入");
    impLibB.id = "btnDirectorImportLib";
    impLibB.type = "button";
    impLibB.title = "从 MTNode 跨作品素材库复制素材到本作品";
    impLibB.onclick = () => openImportFromAssetLibModal(ctx);
    const syncLibB = el("button", "dr-btn sm cyan", "同步到素材库");
    syncLibB.id = "btnDirectorSyncLib";
    syncLibB.type = "button";
    syncLibB.title = "将本作品素材按结构同步至 MTNode 素材库（跨作品复用）";
    syncLibB.onclick = async () => {
      if (ctx.saveProjectNow) await ctx.saveProjectNow();
      syncLibB.disabled = true;
      syncLibB.textContent = "同步中…";
      try {
        const r = await api().directorAgentOp({
          action: "sync_to_asset_library",
          params: { workId: project.id, data: { includeGenerated: true, includePlaceholders: true } },
        });
        if (!r || !r.ok) { notify((r && r.error) || "同步素材库失败", "err"); return; }
        notify(`已同步至 MTNode 素材库：新增 ${r.created} · 更新 ${r.updated}（共 ${r.total} 项）`, "ok");
        if (ctx.reloadCurrentWork) await ctx.reloadCurrentWork();
      } finally {
        syncLibB.disabled = false;
        syncLibB.textContent = "同步到素材库";
      }
    };
    domBar.append(domSeg, el("div", "dr-spacer", ""), impLibB, syncLibB);
    left.appendChild(domBar);

    const lPh = el("div", "dr-ph");
    const sSel = el("select", "dr-select sm");
    [["all", "全部来源"], ["global", "全局通用"], ...(project.chapters || []).map((c) => [c.id, `第${c.index}幕 · ${c.title}`]), ["generated", "生成产物 / 预演"]].forEach(([id, lbl]) => {
      const o = el("option", "", lbl); o.value = id; if (scopeFilter === id) o.selected = true; sSel.appendChild(o);
    });
    sSel.onchange = () => { state.globalAssetScope = sSel.value; rerender(); };
    lPh.appendChild(sSel);

    const createAssetInScope = (over) => {
      const ast = C().createDefaultAsset(over);
      const targetCh = (scopeFilter !== "all" && scopeFilter !== "global" && scopeFilter !== "generated")
        ? (project.chapters || []).find((c) => c.id === scopeFilter)
        : null;
      if (targetCh) {
        targetCh.assets.push(ast);
        state.selectedGlobalAssetKey = targetCh.id + ":" + ast.id;
      } else {
        project.global.assets.push(ast);
        state.selectedGlobalAssetKey = "global:" + ast.id;
      }
      state.selectedGlobalAssetId = ast.id;
      saveProject();
      rerender();
    };

    if (domain === "audio") {
      const rSel = el("select", "dr-select sm");
      [["all", "全部定位"], ...C().AUDIO_ROLES.map((r) => [r.id, `${r.icon} ${r.label}`])].forEach(([id, lbl]) => {
        const o = el("option", "", lbl); o.value = id; if (audioRoleFilter === id) o.selected = true; rSel.appendChild(o);
      });
      rSel.onchange = () => { state.globalAudioRole = rSel.value; rerender(); };
      lPh.appendChild(rSel);
      const addVoice = el("button", "dr-btn sm pri", "+ 配音");
      addVoice.onclick = () => createAssetInScope({ kind: "audio", audioProfile: { role: "voice" }, name: "新配音音色" });
      const addBgm = el("button", "dr-btn sm pri", "+ 配乐");
      addBgm.onclick = () => createAssetInScope({ kind: "audio", audioProfile: { role: "bgm" }, name: "新背景音乐" });
      const addSfx = el("button", "dr-btn sm", "+ 音效");
      addSfx.onclick = () => createAssetInScope({ kind: "audio", audioProfile: { role: "sfx" }, name: "新音效" });
      lPh.append(addVoice, addBgm, addSfx);
    } else if (domain === "video") {
      const vSel = el("select", "dr-select sm");
      [["all", "全部视频定位"], ...(C().VIDEO_ROLES || []).map((r) => [r.id, r.label])].forEach(([id, lbl]) => {
        const o = el("option", "", lbl); o.value = id; if (videoRoleFilter === id) o.selected = true; vSel.appendChild(o);
      });
      vSel.onchange = () => { state.globalVideoRole = vSel.value; rerender(); };
      const addV = el("button", "dr-btn pri sm", "+ 新建视频素材");
      addV.onclick = () => createAssetInScope({ kind: "video", videoRole: videoRoleFilter !== "all" ? videoRoleFilter : "ref_clip", name: "新视频素材" });
      lPh.append(vSel, addV);
    } else {
      const kSel = el("select", "dr-select sm");
      const kindOpts = domain === "image"
        ? C().ASSET_KINDS.filter((k) => k.id !== "audio" && k.id !== "video")
        : C().ASSET_KINDS;
      [["all", domain === "image" ? "全部图像类型" : "全部类型"], ...kindOpts.map((k) => [k.id, k.label])].forEach(([id, lbl]) => {
        const o = el("option", "", lbl); o.value = id; if (kindFilter === id) o.selected = true; kSel.appendChild(o);
      });
      kSel.onchange = () => { state.globalAssetKind = kSel.value; rerender(); };
      const addA = el("button", "dr-btn pri sm", domain === "image" ? "+ 新建图像素材" : "+ 新建素材");
      addA.onclick = () => {
        const kind = kindFilter !== "all" ? kindFilter : "character";
        createAssetInScope({ kind, name: `新${(C().ASSET_KINDS.find((k) => k.id === kind) || {}).label || "素材"}` });
      };
      lPh.append(kSel, addA);
    }

    const phLbl = el("label", "dr-row-nw");
    const phCb = document.createElement("input"); phCb.type = "checkbox"; phCb.checked = onlyPh;
    phCb.onchange = () => { state.globalAssetPlaceholderOnly = phCb.checked; rerender(); };
    phLbl.append(phCb, el("span", "dr-mu", "仅占位"));
    lPh.appendChild(phLbl);
    left.appendChild(lPh);

    const sc = el("div", "dr-scroll");
    sc.dataset.drScroll = "gassets-list";
    if (!list.length) {
      const emptyTip = domain === "audio"
        ? "音频素材库暂无内容，点击「+ 配音 / + 配乐 / + 音效」或「从素材库引入」。"
        : domain === "video"
          ? "视频素材库暂无内容，点击「+ 新建视频素材」或在片段中生成视频。"
          : "当前筛选下暂无内容，可点击「+ 新建素材」或「从素材库引入」。";
      sc.appendChild(el("div", "dr-mu", emptyTip));
    }
    const grid = el("div", "dr-asset-grid");
    groups.forEach((grp) => {
      const selMember = grp.members.find((m) => (state.selectedGlobalAssetKey && state.selectedGlobalAssetKey === m.key)
        || (!state.selectedGlobalAssetKey && state.selectedGlobalAssetId === m.asset.id)) || null;
      const isSel = !!selMember;
      const ent = selMember || grp.primary;
      const a = ent.asset;
      const entDomain = ent.mediaDomain || C().mediaDomainOfAsset(a);
      const slotCls = "dr-asset-slot"
        + (grp.stackDepth === 2 ? " is-stack-2" : grp.stackDepth === 1 ? " is-stack-1" : "")
        + (isSel ? " on" : "");
      const slot = el("div", slotCls);
      if (grp.stackCount > 1) {
        slot.title = `包含 ${grp.stackCount} 项同类内容` + (grp.members.length > 1 ? `：${grp.members.map((m) => m.asset.name).slice(0, 5).join(" / ")}` : "");
      }
      const card = el("div", "dr-asset-card" + (isSel ? " on" : "") + (entDomain === "audio" ? " is-audio" : entDomain === "video" ? " is-video" : ""));
      const cov = el("div", "dr-asset-cover" + (entDomain === "audio" ? " dr-audio-cover" : ""));
      const tp = C().assetThumbPathOf(a);
      const kindLabel = (C().ASSET_KINDS.find((k) => k.id === a.kind) || {}).label || a.kind;

      if (entDomain === "audio") {
        const aRole = ent.audioRole || C().audioRoleOfAsset(a);
        const rInfo = C().audioRoleInfo(aRole);
        const wave = el("div", "dr-audio-wave-bars");
        [24, 52, 38, 76, 44, 62, 30, 84, 48, 66, 28, 56].forEach((h) => {
          const b = document.createElement("i");
          b.style.height = `${h}%`;
          wave.appendChild(b);
        });
        cov.appendChild(wave);
        cov.appendChild(el("span", "dr-audio-role-chip", `${rInfo.icon} ${rInfo.short}`));
        if (tp && /\.(mp3|wav|ogg|flac|aac|m4a)$/i.test(tp)) {
          const pBtn = el("button", "dr-audio-play-btn is-overlay", "▶");
          pBtn.type = "button";
          pBtn.title = "试听 / 停止";
          pBtn.onclick = (ev) => { ev.stopPropagation(); toggleCardAudio(tp, pBtn, notify); };
          cov.appendChild(pBtn);
        } else if (ent.isPlaceholder) {
          cov.appendChild(el("span", "dr-chip wa dr-audio-ph-chip", "待生成/导入"));
        }
      } else if (tp && /\.(png|jpe?g|webp|bmp|gif|avif|svg|mp4|mov|webm|mkv|avi|m4v)$/i.test(tp)) {
        cov.appendChild(createThumbImg(tp, { edge: 400, container: cov, fallbackText: kindLabel }));
        if (entDomain === "video") {
          cov.dataset.drPeekTrigger = "1";
          cov.style.cursor = "pointer";
          cov.title = "点击预览视频";
          const vPlayBtn = el("button", "dr-video-play-btn", "▶");
          vPlayBtn.type = "button";
          vPlayBtn.dataset.drPeekTrigger = "1";
          vPlayBtn.title = "点击预览视频";
          vPlayBtn.onclick = (ev) => {
            ev.stopPropagation();
            state.selectedGlobalAssetKey = ent.key;
            state.selectedGlobalAssetId = a.id;
            rerender();
            peekMediaFile(tp, project, notify);
          };
          cov.appendChild(vPlayBtn);
          cov.onclick = (ev) => {
            ev.stopPropagation();
            state.selectedGlobalAssetKey = ent.key;
            state.selectedGlobalAssetId = a.id;
            rerender();
            peekMediaFile(tp, project, notify);
          };
        }
      } else if (ent.isPlaceholder) {
        const ph = el("div", "dr-asset-placeholder");
        ph.append(el("span", "", kindLabel), el("span", "dr-chip wa", entDomain === "video" ? "占位待补视频" : "占位待补图"));
        cov.appendChild(ph);
      } else {
        cov.textContent = kindLabel;
      }
      const badgeTxt = ent.scope === "global" ? "全局" : ent.scope === "generated" ? `产物·${ent.shotCode || ""}` : `第${ent.chapterIndex}幕`;
      cov.appendChild(el("span", "dr-asset-scope-badge", badgeTxt));
      if (grp.stackCount > 1) {
        const scBadge = el("span", "dr-stack-count", `⧉ ${grp.stackCount}`);
        scBadge.title = `同类合并 ${grp.stackCount} 项（选中后可在右侧切换）`;
        cov.appendChild(scBadge);
      }
      const meta = el("div");
      meta.style.padding = "7px 8px";
      const usage = C().formatAssetUsageLine(grp.refCodes.length ? grp.refCodes : ent.refCodes, 2);
      const refLine = el("div", "dr-asset-refs", usage.text);
      refLine.title = usage.title;
      const subTxt = entDomain === "audio"
        ? `@${a.handle || a.name} · ${C().audioRoleInfo(ent.audioRole || C().audioRoleOfAsset(a)).short}${(a.audioProfile && a.audioProfile.durationSec) ? ` ${a.audioProfile.durationSec}s` : ""}`
        : grp.isGenGroup && grp.members.length > 1
          ? `${grp.members.length} 个版本 · ${ent.isSelectedTake ? "已采用" : "候选"}`
          : `@${a.handle || a.name} · v${a.rev || 1}`;
      meta.append(
        el("div", "dr-ellip", grp.members.length > 1 ? grp.displayTitle : a.name),
        el("div", "dr-mu dr-mono dr-ellip", subTxt),
        refLine,
      );
      card.append(cov, meta);
      card.onclick = () => {
        state.selectedGlobalAssetKey = ent.key;
        state.selectedGlobalAssetId = a.id;
        rerender();
      };
      if (entDomain === "video" && tp) {
        card.addEventListener("dblclick", () => peekMediaFile(tp, project, notify));
      }
      card.addEventListener("contextmenu", (ev) => {
        if (ent.scope === "generated") {
          openContextMenu(ev, [
            { header: a.name || "生成产物" },
            a.mediaPath ? { label: "右侧预览", onClick: () => { if (typeof openFilePeek === "function") openFilePeek(a.mediaPath); } } : null,
            (entDomain === "audio" && a.mediaPath) ? { label: "试听 / 停止", onClick: () => toggleCardAudio(a.mediaPath, null, notify) } : null,
            ent.chapterId ? {
              label: "跳转到所属片段",
              onClick: () => {
                state.chapterId = ent.chapterId;
                if (ent.shotId) state.selectedShotId = ent.shotId;
                state.tab = "chapter";
                rerender();
              },
            } : null,
            a.mediaPath ? { label: "在资源管理器中显示", onClick: () => revealFileInExplorer(a.mediaPath, notify) } : null,
            a.mediaPath ? { label: "复制文件路径", onClick: () => copyText(a.mediaPath, "已复制文件路径", notify) } : null,
          ], { anchorEl: card });
          return;
        }
        const entOwnerCh = ent.chapterId ? (project.chapters || []).find((c) => c.id === ent.chapterId) : null;
        const entIsCh = !!(ent.scope === "chapter" && entOwnerCh);
        openContextMenu(ev, [
          { header: a.name || "素材" },
          {
            label: "查看详情",
            onClick: () => { state.selectedGlobalAssetKey = ent.key; state.selectedGlobalAssetId = a.id; rerender(); },
          },
          (entDomain === "audio" && tp) ? { label: "试听 / 停止", onClick: () => toggleCardAudio(tp, null, notify) } : null,
          tp ? { label: entDomain === "audio" ? "右侧波形预览" : "预览文件", onClick: () => { if (typeof openFilePeek === "function") openFilePeek(tp); } } : null,
          {
            label: "重命名",
            onClick: () => openRenameModal({
              openModal: ctx.openModal,
              closeModal: ctx.closeModal,
              title: "重命名素材",
              label: "输入新的素材名称：",
              value: a.name || "",
              onConfirm: (next) => {
                const prev = a.name;
                a.name = next;
                if (!a.handle || a.handle === prev) a.handle = next;
                saveProject();
                rerender();
                notify("已重命名素材", "ok");
              },
            }),
          },
          {
            label: "复制 @引用名",
            onClick: () => copyText(`@${a.handle || a.name}`, `已复制 @${a.handle || a.name}`, notify),
          },
          {
            label: "复制素材",
            onClick: () => {
              const cp = C().clone(a);
              cp.id = C().uid("ast");
              cp.name = `${a.name || "素材"} 副本`;
              cp.handle = `${(a.handle || a.name || "asset").replace(/\s+/g, "_")}_copy`;
              delete cp.libraryRef;
              if (entIsCh) {
                entOwnerCh.assets.push(cp);
                state.selectedGlobalAssetKey = entOwnerCh.id + ":" + cp.id;
              } else {
                project.global.assets.push(cp);
                state.selectedGlobalAssetKey = "global:" + cp.id;
              }
              state.selectedGlobalAssetId = cp.id;
              saveProject();
              rerender();
              notify(`已复制为「${cp.name}」`, "ok");
            },
          },
          { sep: true },
          {
            label: entDomain === "audio" ? "导入本地音频…" : entDomain === "video" ? "导入本地视频…" : "导入本地文件…",
            onClick: async () => {
              const filters = entDomain === "audio"
                ? [{ name: "Audio", extensions: ["mp3", "wav", "ogg", "flac", "aac", "m4a"] }]
                : entDomain === "video"
                  ? [{ name: "Video", extensions: ["mp4", "mov", "webm", "mkv", "avi", "m4v"] }]
                  : undefined;
              const pick = await api().directorPickFile({ title: "导入素材文件", filters });
              if (!pick || pick.canceled || !pick.path) return;
              const imp = await api().directorImportMedia({ projectId: project.id, srcPath: pick.path, category: entDomain === "audio" ? "audio" : (entIsCh ? "chapter_assets" : "global_assets") });
              if (!imp || !imp.ok) { notify((imp && imp.error) || "导入失败", "err"); return; }
              a.mediaPath = imp.path;
              a.placeholder = false;
              if (!Array.isArray(a.refGallery)) a.refGallery = [];
              a.refGallery.forEach((g) => { g.isPrimary = false; });
              a.refGallery.unshift({
                id: C().uid("rg"),
                label: entDomain === "audio" ? "主音频" : entDomain === "video" ? "主视频" : "主图",
                role: entDomain === "audio" ? "master" : entDomain === "video" ? "ref_clip" : "concept",
                path: imp.path,
                isPrimary: true,
              });
              C().syncAssetRefFields(a);
              saveProject();
              rerender();
              notify("素材文件已导入", "ok");
            },
          },
          entDomain === "audio" ? {
            label: "AI 生成音频",
            onClick: async () => {
              if (!window.MTDirectorMcp || typeof window.MTDirectorMcp.execute !== "function") { notify("导演台执行桥未就绪", "err"); return; }
              if (ctx.saveProjectNow) await ctx.saveProjectNow();
              notify("正在生成音频…", "ok");
              const r = await window.MTDirectorMcp.execute("generate_asset_audio", {
                workId: project.id,
                chapterId: entIsCh ? entOwnerCh.id : undefined,
                assetId: a.id,
                data: { scope: entIsCh ? "chapter" : "global" },
              }, { fromUi: true });
              if (!r || !r.ok) { notify((r && r.error) || "音频生成失败", "err"); return; }
              notify(`音频生成成功（${r.engine || "AI"}）`, "ok");
              if (ctx.reloadCurrentWork) await ctx.reloadCurrentWork();
            },
          } : entDomain === "image" ? {
            label: ent.isPlaceholder ? "AI 补充图像" : "AI 生成定妆图",
            onClick: async () => {
              if (!window.MTDirectorMcp || typeof window.MTDirectorMcp.execute !== "function") { notify("导演台执行桥未就绪", "err"); return; }
              if (ctx.saveProjectNow) await ctx.saveProjectNow();
              notify("正在生成素材参考图…", "ok");
              const tList = Array.isArray(a.promptTargets) ? a.promptTargets : [];
              const actT = tList.find((t) => t.targetId === a.activePromptTargetId) || tList[0] || null;
              const r = await window.MTDirectorMcp.execute("generate_asset_image", {
                workId: project.id,
                chapterId: entIsCh ? entOwnerCh.id : undefined,
                assetId: a.id,
                data: {
                  scope: entIsCh ? "chapter" : "global",
                  targetId: actT ? actT.targetId : "",
                  prompt: (actT && actT.prompt) || a.appearancePrompt || C().specToPlainText(a.spec) || a.name,
                },
              }, { fromUi: true });
              if (!r || !r.ok) { notify((r && r.error) || "生成失败", "err"); return; }
              notify("图像已生成并补全", "ok");
              if (ctx.reloadCurrentWork) await ctx.reloadCurrentWork();
            },
          } : null,
          entIsCh ? {
            label: "提升为全局素材",
            onClick: () => {
              entOwnerCh.assets = (entOwnerCh.assets || []).filter((x) => x.id !== a.id);
              project.global.assets.push(a);
              (project.chapters || []).forEach((c) => {
                if (!c.activatedGlobalAssetIds.includes(a.id)) c.activatedGlobalAssetIds.push(a.id);
              });
              state.selectedGlobalAssetKey = "global:" + a.id;
              saveProject();
              rerender();
              notify("已提升为全局素材", "ok");
            },
          } : {
            label: "激活到全部章节",
            onClick: () => {
              for (const ch of project.chapters || []) {
                if (!ch.activatedGlobalAssetIds.includes(a.id)) ch.activatedGlobalAssetIds.push(a.id);
              }
              saveProject();
              notify("已在全部章节激活 @" + (a.handle || a.name), "ok");
            },
          },
          tp ? { label: "在资源管理器中显示", onClick: () => revealFileInExplorer(tp, notify) } : null,
          { sep: true },
          {
            label: "删除素材",
            danger: true,
            onClick: () => openConfirmModal({
              openModal: ctx.openModal,
              closeModal: ctx.closeModal,
              title: "删除素材",
              message: `确定删除素材「${a.name}」吗？相关章节激活与片段引用将同步移除。`,
              confirmLabel: "删除",
              danger: true,
              onConfirm: () => {
                if (entIsCh) {
                  entOwnerCh.assets = (entOwnerCh.assets || []).filter((x) => x.id !== a.id);
                } else {
                  project.global.assets = project.global.assets.filter((x) => x.id !== a.id);
                }
                for (const ch of project.chapters || []) {
                  ch.activatedGlobalAssetIds = (ch.activatedGlobalAssetIds || []).filter((x) => x !== a.id);
                  for (const sh of ch.shots || []) sh.refs = (sh.refs || []).filter((r) => r.assetId !== a.id);
                }
                if (state.selectedGlobalAssetKey === ent.key) state.selectedGlobalAssetKey = "";
                if (state.selectedGlobalAssetId === a.id) state.selectedGlobalAssetId = "";
                saveProject();
                rerender();
                notify("已删除素材", "ok");
              },
            }),
          },
        ], { anchorEl: card });
      });
      slot.appendChild(card);
      grid.appendChild(slot);
    });
    sc.appendChild(grid);
    left.appendChild(sc);
    wrap.appendChild(left);

    const insp = el("div", "dr-pn dr-bdl");
    const iPh = el("div", "dr-ph");
    iPh.appendChild(el("span", "dr-pt", domain === "audio" ? "音频素材详情" : domain === "video" ? "视频素材详情" : "素材详情"));
    insp.appendChild(iPh);
    const iSc = el("div", "dr-scroll");
    iSc.dataset.drScroll = "gassets-detail";
    const activeGroup = groups.find((g) => g.members.some((m) => state.selectedGlobalAssetKey && m.key === state.selectedGlobalAssetKey))
      || groups.find((g) => g.members.some((m) => state.selectedGlobalAssetId && m.asset.id === state.selectedGlobalAssetId))
      || groups[0]
      || null;
    const selEntry = activeGroup
      ? (activeGroup.members.find((m) => state.selectedGlobalAssetKey && m.key === state.selectedGlobalAssetKey)
        || activeGroup.members.find((m) => state.selectedGlobalAssetId && m.asset.id === state.selectedGlobalAssetId)
        || activeGroup.primary)
      : null;
    if (selEntry) {
      state.selectedGlobalAssetKey = selEntry.key;
      state.selectedGlobalAssetId = selEntry.asset.id;
    }
    if (activeGroup && activeGroup.members.length > 1) {
      const sBar = el("div", "dr-stack-bar");
      const sHd = el("div", "dr-row dr-between");
      sHd.append(
        el("span", "dr-lbl", `${activeGroup.isGenGroup ? "同片段版本" : "同类合并"} (${activeGroup.members.length})`),
        el("span", "dr-mu", "点击切换"),
      );
      const chips = el("div", "dr-stack-chips");
      activeGroup.members.forEach((m) => {
        const isCur = selEntry && m.key === selEntry.key;
        const shortLbl = activeGroup.isGenGroup
          ? (m.genSubType === "take"
            ? `${m.takeSuffix || "1#"}${m.isSelectedTake ? " ✓" : ""}`
            : m.genSubType === "start_frame"
              ? "首帧"
              : m.genSubType === "previz"
                ? "3D白模"
                : m.genSubType === "dialogue"
                  ? "对白"
                  : m.asset.name)
          : (m.scope === "global" ? `${m.asset.name}·全` : `${m.asset.name}·第${m.chapterIndex}幕`);
        const cb = el("button", "dr-stack-chip" + (isCur ? " on" : "") + (m.isSelectedTake ? " is-adopted" : ""), shortLbl);
        cb.type = "button";
        cb.title = m.asset.name + (m.isSelectedTake ? "（当前已采用）" : "");
        cb.onclick = () => {
          state.selectedGlobalAssetKey = m.key;
          state.selectedGlobalAssetId = m.asset.id;
          rerender();
        };
        if (m.scope === "generated" && m.asset.mediaPath) {
          cb.addEventListener("contextmenu", (ev) => {
            openContextMenu(ev, [
              { header: m.asset.name },
              { label: "右侧预览", onClick: () => peekMediaFile(m.asset.mediaPath, project, notify) },
              (m.takeId && m.shotId && !m.isSelectedTake) ? {
                label: "设为该片段采用 Take",
                onClick: () => {
                  const chHit = (project.chapters || []).find((c) => c.id === m.chapterId);
                  const shHit = chHit && (chHit.shots || []).find((s) => s.id === m.shotId);
                  if (!shHit) return;
                  shHit.selectedTakeId = m.takeId;
                  (shHit.takes || []).forEach((t) => { if (t) t.status = t.id === m.takeId ? "selected" : "candidate"; });
                  saveProject();
                  rerender();
                  notify(`已采用 ${shHit.code} · Take ${m.takeSuffix || "1#"}`, "ok");
                },
              } : null,
              { label: "在资源管理器中显示", onClick: () => revealFileInExplorer(m.asset.mediaPath, notify) },
            ], { anchorEl: cb });
          });
        }
        chips.appendChild(cb);
      });
      sBar.append(sHd, chips);
      iSc.appendChild(sBar);
    }
    const ast = selEntry ? selEntry.asset : null;
    const ownerCh = selEntry && selEntry.chapterId ? (project.chapters || []).find((c) => c.id === selEntry.chapterId) : null;
    const isChapterAsset = !!(selEntry && selEntry.scope === "chapter" && ownerCh);
    const isGenerated = !!(selEntry && selEntry.scope === "generated");
    if (!ast) {
      iSc.appendChild(el("div", "dr-mu", "选择左侧素材或产物以查看详情。"));
    } else if (isGenerated) {
      const usage = C().formatAssetUsageLine(selEntry.refCodes, 6);
      const genDom = selEntry.mediaDomain || C().mediaDomainOfAsset(ast);
      iSc.append(
        el("div", "dr-row", "").appendChild(el("span", "dr-chip run", `生成产物 · 第${selEntry.chapterIndex}幕`)).parentNode,
        el("div", "dr-lbl", ast.name),
        el("div", "dr-mu", ast.description || "片段生成结果或 3D 白模产物"),
        el("div", "dr-mu dr-mono", usage.title),
      );
      if (ast.mediaPath) {
        if (genDom === "audio") {
          const aud = document.createElement("audio");
          aud.controls = true; aud.className = "dr-audio-player"; aud.style.marginTop = "10px";
          aud.src = mediaUrlOf(ast.mediaPath);
          iSc.appendChild(aud);
        } else if (genDom === "video") {
          const vCard = el("div", "dr-audio-player-card");
          vCard.style.marginTop = "10px";
          const vid = document.createElement("video");
          vid.controls = true;
          vid.preload = "metadata";
          vid.playsInline = true;
          vid.poster = thumbUrlOf(ast.mediaPath, 480);
          vid.style.cssText = "width:100%;max-height:220px;border-radius:6px;background:#000;";
          vid.src = mediaUrlOf(ast.mediaPath);
          vCard.appendChild(vid);
          iSc.appendChild(vCard);
        } else {
          const pv = el("div", "dr-asset-cover");
          pv.dataset.drPeekTrigger = "1";
          pv.style.marginTop = "10px";
          pv.style.height = "190px";
          pv.style.cursor = "pointer";
          pv.appendChild(createThumbImg(ast.mediaPath, { edge: 480, container: pv, fallbackText: ast.kind }));
          pv.onclick = () => peekMediaFile(ast.mediaPath, project, notify);
          iSc.appendChild(pv);
        }
        const openB = el("button", "dr-btn sm pri", genDom === "audio" ? "右侧波形预览" : genDom === "video" ? "右侧大图预览" : "右侧预览");
        openB.type = "button";
        openB.dataset.drPeekTrigger = "1";
        openB.style.marginTop = "8px";
        openB.onclick = () => peekMediaFile(ast.mediaPath, project, notify);
        iSc.appendChild(openB);
      }
    } else {
      const astDomain = C().mediaDomainOfAsset(ast);
      if (!Array.isArray(ast.spec)) {
        ast.spec = C().createDefaultSpecForAsset(ast.kind, null, ast.appearancePrompt || ast.description, ast.kind === "audio" ? C().audioRoleOfAsset(ast) : "");
      }
      if (!Array.isArray(ast.promptTargets)) ast.promptTargets = [];

      const scopeRow = el("div", "dr-row dr-between");
      scopeRow.style.marginBottom = "8px";
      const sChips = el("div", "dr-row");
      sChips.appendChild(el("span", isChapterAsset ? "dr-chip run" : "dr-chip ok", isChapterAsset ? `第${selEntry.chapterIndex}幕 · ${selEntry.chapterTitle}` : "全局通用"));
      if (selEntry.isPlaceholder) sChips.appendChild(el("span", "dr-chip wa", astDomain === "audio" ? "待生成/导入" : astDomain === "video" ? "占位待补视频" : "占位待补图"));
      if (ast.libraryRef && ast.libraryRef.rel) {
        const lc = el("span", "dr-chip", "已同步库");
        lc.title = ast.libraryRef.rel;
        sChips.appendChild(lc);
      }
      scopeRow.appendChild(sChips);
      if (isChapterAsset) {
        const promoteB = el("button", "dr-btn xs cyan", "提升为全局");
        promoteB.onclick = () => {
          ownerCh.assets = (ownerCh.assets || []).filter((x) => x.id !== ast.id);
          project.global.assets.push(ast);
          (project.chapters || []).forEach((c) => {
            if (!c.activatedGlobalAssetIds.includes(ast.id)) c.activatedGlobalAssetIds.push(ast.id);
          });
          state.selectedGlobalAssetKey = "global:" + ast.id;
          saveProject();
          rerender();
          notify("已提升为全局素材", "ok");
        };
        scopeRow.appendChild(promoteB);
      }
      iSc.appendChild(scopeRow);

      const kv = el("div", "dr-kv");
      kv.style.marginBottom = "10px";
      kv.appendChild(el("span", "dr-mu", "名称"));
      const nm = el("input", "dr-input sm"); nm.value = ast.name || "";
      nm.onchange = () => { ast.name = nm.value.trim() || ast.name; if (!ast.handle) ast.handle = ast.name; saveProject(); rerender(); };
      kv.appendChild(nm);

      kv.appendChild(el("span", "dr-mu", "@引用名"));
      const hd = el("input", "dr-input sm dr-mono"); hd.value = ast.handle || ast.name || "";
      hd.onchange = () => { ast.handle = hd.value.replace(/^@+/, "").trim() || ast.name; saveProject(); rerender(); };
      kv.appendChild(hd);

      kv.appendChild(el("span", "dr-mu", "类型"));
      const kd = el("select", "dr-select sm");
      C().ASSET_KINDS.forEach((k) => { const o = el("option", "", k.label); o.value = k.id; if (ast.kind === k.id) o.selected = true; kd.appendChild(o); });
      kd.onchange = () => {
        ast.kind = kd.value;
        if (ast.kind === "audio" && !ast.audioProfile) ast.audioProfile = C().createDefaultAudioProfile({ role: "voice" }, ast.voiceBinding);
        if (state.globalAssetDomain !== "all") state.globalAssetDomain = C().mediaDomainOfAsset(ast);
        saveProject();
        rerender();
      };
      kv.appendChild(kd);

      const usage = C().formatAssetUsageLine(selEntry.refCodes, 8);
      kv.appendChild(el("span", "dr-mu", "引用片段"));
      const uVal = el("span", "dr-mu dr-mono dr-ellip", usage.text);
      uVal.title = usage.title;
      kv.appendChild(uVal);
      iSc.appendChild(kv);

      if (astDomain === "audio") {
        renderAudioAssetInspector({ ast, selEntry, ownerCh, isChapterAsset, ctx, iSc });
      } else if (astDomain === "video") {
        renderVideoAssetInspector({ ast, ownerCh, isChapterAsset, ctx, iSc });
      } else {
        // 同实体多参考图画廊（概念图 / 三视图 / Logo修正 / 人脸参考等）
        iSc.appendChild(renderAssetRefGallery({
          asset: ast,
          project,
          saveProject,
          rerender,
          notify,
          openModal: ctx.openModal,
          closeModal: ctx.closeModal,
        }));

        // 基础设定表单
        const l1 = el("div", "dr-layer-card");
        const l1Hd = el("div", "dr-layer-hd");
        l1Hd.append(el("span", "dr-layer-badge", "基础设定"), el("span", "dr-mu", "可自由增删键值"));
        l1.appendChild(l1Hd);
        l1.appendChild(renderSpecForm({
          spec: ast.spec,
          addPlaceholder: "字段值（如：银色短发 / 左肩徽章）",
          onChange: (nextSpec, flush, needRender) => {
            ast.spec = nextSpec;
            const plain = C().specToPlainText(nextSpec);
            if (plain) { ast.appearancePrompt = plain; ast.description = plain; }
            saveProject(!flush);
            if (needRender) rerender();
          },
        }));
        iSc.appendChild(l1);

        // 按模型品牌划分的提示词（同类型共用）
        const l2 = el("div", "dr-layer-card");
        const l2Hd = el("div", "dr-layer-hd");
        l2Hd.append(el("span", "dr-layer-badge l2", "模型提示词（按品牌）"), el("span", "dr-mu", "按品牌区分 · 同类型共用"));
        l2.appendChild(l2Hd);
        const activeTarget = ast.promptTargets.find((t) => t.targetId === ast.activePromptTargetId) || ast.promptTargets[0] || null;
        if (activeTarget) ast.activePromptTargetId = activeTarget.targetId;
        l2.appendChild(renderPromptTargetsBar({
          targets: ast.promptTargets,
          catalog: C().IMAGE_PROMPT_TARGETS,
          activeTargetId: ast.activePromptTargetId,
          entityLabel: "生图模型",
          notify,
          openModal: ctx.openModal,
          closeModal: ctx.closeModal,
          onSelect: (tid) => { ast.activePromptTargetId = tid; saveProject(true); rerender(); },
          onRename: (t, nextLabel) => { t.label = nextLabel; t.updatedAt = C().nowIso(); saveProject(); rerender(); notify("已重命名模型", "ok"); },
          onAdd: ({ targetId, label, category }) => {
            let hit = ast.promptTargets.find((t) => t.targetId === targetId);
            if (!hit) {
              hit = { id: "pt_" + targetId + "_" + Date.now().toString(36).slice(-3), targetId, label, category, prompt: "", negativePrompt: "", params: "", source: "manual", updatedAt: C().nowIso() };
              ast.promptTargets.push(hit);
            }
            ast.activePromptTargetId = hit.targetId;
            saveProject();
            rerender();
          },
          onDelete: (t) => {
            ast.promptTargets = ast.promptTargets.filter((x) => x.targetId !== t.targetId);
            ast.activePromptTargetId = (ast.promptTargets[0] && ast.promptTargets[0].targetId) || "";
            saveProject();
            rerender();
          },
          onLocalAgent: (t) => {
            const msg = C().buildTargetPromptMcpPrompt({ entityType: "global_asset", work: project, asset: ast, target: t });
            if (typeof agentSessionSend === "function") { agentSessionSend(msg); notify(`已派发给本地 Agent 生成 ${t.label} 提示词`, "ok"); }
            else showMcpPromptPopover({ title: `${t.label} MCP 指令`, text: msg, badge: "未检测到活跃本地会话 · 已自动复制", notify });
          },
          onMcpGenerate: (t) => {
            const msg = C().buildTargetPromptMcpPrompt({ entityType: "global_asset", work: project, asset: ast, target: t });
            showMcpPromptPopover({ title: `${t.label} · MCP 提示词`, text: msg, notify });
          },
        }));

        if (!activeTarget) {
          l2.appendChild(el("div", "dr-mu", "点击「+ 添加生图模型」创建 Midjourney / GPT Image / FLUX / 自定义提示词。"));
        } else {
          const pta = el("textarea", "dr-textarea dr-mono");
          pta.rows = 5;
          pta.value = activeTarget.prompt || "";
          pta.placeholder = `输入针对 ${activeTarget.label} 的提示词…`;
          pta.oninput = () => { activeTarget.prompt = pta.value; activeTarget.source = "manual"; activeTarget.updatedAt = C().nowIso(); saveProject(true); };
          const nta = createAutoTextarea("dr-textarea sm dr-auto-ta", {
            rows: 2,
            value: activeTarget.negativePrompt || "",
            placeholder: "反向提示词（可选）",
          });
          nta.oninput = () => { activeTarget.negativePrompt = nta.value; saveProject(true); };
          const parInp = createAutoTextarea("dr-textarea sm dr-mono dr-auto-ta", {
            rows: 2,
            value: activeTarget.params || "",
            placeholder: "模型参数（如 --ar 16:9 --v 6.1）",
          });
          parInp.oninput = () => { activeTarget.params = parInp.value; saveProject(true); };
          l2.append(pta, nta, parInp);
        }
        iSc.appendChild(l2);
      }

      const actRow = el("div", "dr-row");
      actRow.style.marginTop = "6px";
      const impF = el("button", "dr-btn sm", astDomain === "audio" ? "导入本地音频" : astDomain === "video" ? "导入本地视频" : "导入本地文件");
      impF.onclick = async () => {
        const filters = astDomain === "audio"
          ? [{ name: "Audio", extensions: ["mp3", "wav", "ogg", "flac", "aac", "m4a"] }]
          : astDomain === "video"
            ? [{ name: "Video", extensions: ["mp4", "mov", "webm", "mkv", "avi", "m4v"] }]
            : undefined;
        const pick = await api().directorPickFile({ title: "导入素材文件", filters });
        if (!pick || pick.canceled || !pick.path) return;
        const imp = await api().directorImportMedia({ projectId: project.id, srcPath: pick.path, category: astDomain === "audio" ? "audio" : (isChapterAsset ? "chapter_assets" : "global_assets") });
        if (!imp.ok) { notify(imp.error, "err"); return; }
        ast.mediaPath = imp.path;
        ast.placeholder = false;
        if (!Array.isArray(ast.refGallery)) ast.refGallery = [];
        ast.refGallery.forEach((g) => { g.isPrimary = false; });
        ast.refGallery.unshift({
          id: C().uid("rg"),
          label: astDomain === "audio" ? "主音频" : astDomain === "video" ? "主视频" : "主图",
          role: astDomain === "audio" ? "master" : astDomain === "video" ? "ref_clip" : "concept",
          path: imp.path,
          isPrimary: true,
        });
        C().syncAssetRefFields(ast);
        saveProject();
        notify("素材文件已导入", "ok");
        rerender();
      };
      actRow.appendChild(impF);
      if (astDomain === "image") {
        const aiGen = el("button", "dr-btn cyan sm", selEntry.isPlaceholder ? "AI 补充图像" : "AI 生成定妆图");
        aiGen.onclick = async () => {
          if (!window.MTDirectorMcp || typeof window.MTDirectorMcp.execute !== "function") { notify("导演台执行桥未就绪", "err"); return; }
          await ctx.saveProjectNow();
          notify("正在生成素材参考图…", "ok");
          const targets = Array.isArray(ast.promptTargets) ? ast.promptTargets : [];
          const activeTarget = targets.find((t) => t.targetId === ast.activePromptTargetId) || targets[0] || null;
          const r = await window.MTDirectorMcp.execute("generate_asset_image", {
            workId: project.id,
            chapterId: isChapterAsset ? ownerCh.id : undefined,
            assetId: ast.id,
            data: {
              scope: isChapterAsset ? "chapter" : "global",
              targetId: activeTarget ? activeTarget.targetId : "",
              prompt: (activeTarget && activeTarget.prompt) || ast.appearancePrompt || C().specToPlainText(ast.spec) || ast.name,
            },
          }, { fromUi: true });
          if (!r || !r.ok) { notify((r && r.error) || "生成失败", "err"); return; }
          notify("图像已生成并补全", "ok");
          await ctx.reloadCurrentWork();
        };
        actRow.appendChild(aiGen);
      }
      if (!isChapterAsset) {
        const actAll = el("button", "dr-btn sm", "激活到全部章节");
        actAll.onclick = () => {
          for (const ch of project.chapters || []) {
            if (!ch.activatedGlobalAssetIds.includes(ast.id)) ch.activatedGlobalAssetIds.push(ast.id);
          }
          saveProject();
          notify("已在全部章节激活 @" + (ast.handle || ast.name), "ok");
        };
        actRow.appendChild(actAll);
      }
      const delB = el("button", "dr-btn sm bad", "删除");
      delB.onclick = () => {
        if (isChapterAsset && ownerCh) {
          ownerCh.assets = (ownerCh.assets || []).filter((x) => x.id !== ast.id);
        } else {
          project.global.assets = project.global.assets.filter((x) => x.id !== ast.id);
        }
        for (const ch of project.chapters || []) {
          ch.activatedGlobalAssetIds = (ch.activatedGlobalAssetIds || []).filter((x) => x !== ast.id);
          for (const sh of ch.shots || []) sh.refs = (sh.refs || []).filter((r) => r.assetId !== ast.id);
        }
        state.selectedGlobalAssetKey = "";
        state.selectedGlobalAssetId = "";
        saveProject();
        rerender();
      };
      actRow.appendChild(delB);
      iSc.appendChild(actRow);
    }
    insp.appendChild(iSc);
    wrap.appendChild(insp);
  }

  /* ── 1D. 作品基础设置与文件投影 ─────────────────────────────────────────── */
  function renderWorkSettingsMain(container, ctx) {
    const { project, saveProject, rerender, notify } = ctx;
    const sc = el("div", "dr-scroll");
    sc.dataset.drScroll = "work-settings";
    const card = el("div", "dr-card");
    card.style.maxWidth = "680px";
    card.appendChild(el("div", "dr-lbl", "作品基础参数与全局风格"));
    const kv = el("div", "dr-kv");

    kv.appendChild(el("span", "dr-mu", "作品名称"));
    const nm = el("input", "dr-input"); nm.value = project.name || "";
    nm.onchange = () => { project.name = nm.value.trim() || project.name; saveProject(); rerender(); };
    kv.appendChild(nm);

    kv.appendChild(el("span", "dr-mu", "一句话梗概"));
    const lg = createAutoTextarea("dr-textarea sm dr-auto-ta", {
      rows: 2,
      value: project.logline || "",
      placeholder: "概括核心故事、卖点或视觉方向…",
    });
    lg.onchange = () => { project.logline = lg.value; saveProject(); };
    kv.appendChild(lg);

    kv.appendChild(el("span", "dr-mu", "默认画幅"));
    const ar = el("select", "dr-select");
    ["16:9", "9:16", "1:1", "21:9", "4:3", "3:4"].forEach((r) => { const o = el("option", "", r); o.value = r; if (project.look.aspectRatio === r) o.selected = true; ar.appendChild(o); });
    ar.onchange = () => { project.look.aspectRatio = ar.value; saveProject(); };
    kv.appendChild(ar);

    kv.appendChild(el("span", "dr-mu", "帧率 (FPS)"));
    const fps = el("select", "dr-select");
    ["24", "25", "30", "60"].forEach((f) => { const o = el("option", "", f + " fps"); o.value = f; if (String(project.look.fps || 24) === f) o.selected = true; fps.appendChild(o); });
    fps.onchange = () => { project.look.fps = Number(fps.value); saveProject(); };
    kv.appendChild(fps);

    kv.appendChild(el("span", "dr-mu", "默认分辨率"));
    const res = el("select", "dr-select");
    ["480p", "720p", "1080p"].forEach((r) => { const o = el("option", "", r); o.value = r; if ((project.look.resolution || "720p").toLowerCase() === r) o.selected = true; res.appendChild(o); });
    res.onchange = () => { project.look.resolution = res.value; saveProject(); };
    kv.appendChild(res);

    kv.appendChild(el("span", "dr-mu", "工作目录镜像"));
    const wsRow = el("div", "dr-row-nw");
    const wsInp = el("input", "dr-input"); wsInp.style.flex = "1"; wsInp.value = project.workspaceDir || "";
    wsInp.placeholder = "可选：设置后可同步镜像到 <工作目录>/.mtnode-director/";
    wsInp.onchange = () => { project.workspaceDir = wsInp.value.trim(); saveProject(); };
    const wsPick = el("button", "dr-btn sm", "选择");
    wsPick.onclick = async () => {
      const p = await api().directorPickDir({ title: "选择作品工作目录" });
      if (p && !p.canceled && p.path) { project.workspaceDir = p.path; saveProject(); rerender(); }
    };
    const syncNow = el("button", "dr-btn sm cyan", "立即同步");
    syncNow.onclick = async () => {
      const r = await api().directorAgentOp({ action: "sync_work_files", params: { workId: project.id, options: { mirrorWorkspace: true } } });
      notify(r && r.ok ? "文件与索引已同步" + (r.mirror && r.mirror.ok ? "（含工作目录镜像）" : "") : (r && r.error) || "同步失败", r && r.ok ? "ok" : "err");
    };
    wsRow.append(wsInp, wsPick, syncNow);
    kv.appendChild(wsRow);
    card.appendChild(kv);

    card.appendChild(el("div", "dr-lbl", "全局画风提示词"));
    const st = el("textarea", "dr-textarea"); st.rows = 3; st.value = project.look.stylePrompt || "";
    st.oninput = () => { project.look.stylePrompt = st.value; saveProject(true); };
    card.appendChild(st);

    card.appendChild(el("div", "dr-lbl", "全局反向提示词"));
    const neg = el("textarea", "dr-textarea"); neg.rows = 2; neg.value = project.look.negativePrompt || "";
    neg.oninput = () => { project.look.negativePrompt = neg.value; saveProject(true); };
    card.appendChild(neg);

    const footRow = el("div", "dr-row");
    footRow.style.marginTop = "14px";
    const openDirS = el("button", "dr-btn sm", "打开项目文件夹");
    openDirS.onclick = () => openProjectFolderAction(project, notify);
    const delWork = el("button", "dr-btn bad sm", "删除当前作品");
    delWork.onclick = () => openDeleteWorkModal(ctx);
    footRow.append(openDirS, delWork);
    card.appendChild(footRow);
    sc.appendChild(card);
    container.appendChild(sc);
  }

  /* ── 2. 画布与中控工作区 ─────────────────────────────────────────────────── */
  function renderHubView(host, ctx) {
    const { state, project, chapter, rerender, notify } = ctx;
    host.style.gridTemplateColumns = "minmax(0, 1fr) minmax(0, 1fr)";
    host.style.gridTemplateRows = "minmax(0, 1fr)";

    const left = el("div", "dr-pn dr-bdr");
    const lPh = el("div", "dr-ph");
    lPh.appendChild(el("span", "dr-pt", "画布协同与本地后端"));
    left.appendChild(lPh);
    const ls = el("div", "dr-scroll");
    ls.dataset.drScroll = "hub-left";

    const br = el("div", "dr-card");
    br.style.marginBottom = "12px";
    br.appendChild(el("div", "dr-lbl", "画布双向桥接"));
    const bRow = el("div", "dr-row");
    const pushBtn = el("button", "dr-btn pri sm", "将当前章节推送至新画布");
    pushBtn.onclick = async () => {
      if (!chapter) return;
      const r = await E().pushChapterToCanvas(project, chapter, `导演台_${project.name}_${chapter.title}`);
      notify(r.ok ? `已创建画布「${r.name}」(${r.nodeCount} 节点)` : r.error, r.ok ? "ok" : "err");
    };
    const scanBtn = el("button", "dr-btn sm", "采集当前画布素材入全局");
    scanBtn.onclick = () => {
      const items = E().scanCurrentCanvasMedia();
      if (!items.length) { notify("当前画布暂无可采集媒体节点", "warn"); return; }
      let add = 0;
      items.forEach((it) => {
        if (!it.path || project.global.assets.some((a) => a.mediaPath === it.path)) return;
        project.global.assets.push(C().createDefaultAsset({
          kind: it.mediaType === "video" ? "video" : it.mediaType === "audio" ? "audio" : "image",
          name: it.title || "画布素材",
          mediaPath: it.path,
          description: it.prompt || "",
          turnaround: it.mediaType === "image" ? { front: it.path, side: "", back: "" } : { front: "", side: "", back: "" },
        }));
        add++;
      });
      ctx.saveProject();
      notify(`已采集 ${add} 项素材到作品全局库`, "ok");
      rerender();
    };
    const mfBtn = el("button", "dr-btn sm", "同步 Manifest");
    mfBtn.onclick = async () => {
      const r = await E().syncToManifest(project);
      notify(r.ok ? `已同步 ${r.assetOk} 条资产至 ${r.root}` : r.error, r.ok ? "ok" : "err");
    };
    bRow.append(pushBtn, scanBtn, mfBtn);
    br.appendChild(bRow);
    ls.appendChild(br);

    const engCard = el("div", "dr-card");
    const eHdr = el("div", "dr-row dr-between");
    eHdr.appendChild(el("span", "dr-lbl", "引擎健康状态"));
    const refBtn = el("button", "dr-btn xs", "刷新探测");
    refBtn.onclick = () => ctx.refreshBackends();
    eHdr.appendChild(refBtn);
    engCard.appendChild(eHdr);

    const tbl = el("table", "dr-tbl");
    const thead = el("thead"); thead.innerHTML = "<tr><th>引擎</th><th>分类</th><th>状态</th></tr>"; tbl.appendChild(thead);
    const tbody = el("tbody");
    (state.modelMatrix || []).forEach((m) => {
      const tr = el("tr");
      tr.append(el("td", "", m.label), el("td", "dr-mu", m.category));
      const tdS = el("td"); tdS.appendChild(el("span", m.healthy ? "dr-chip ok" : m.installed ? "dr-chip wa" : "dr-chip", m.statusText));
      tr.appendChild(tdS);
      tbody.appendChild(tr);
    });
    const ffTr = el("tr");
    ffTr.append(el("td", "", "FFmpeg（渲染成片 / 抽帧）"), el("td", "dr-mu", "media"));
    const ffTd = el("td"); ffTd.appendChild(el("span", state.ffmpegStatus.available ? "dr-chip ok" : "dr-chip er", state.ffmpegStatus.available ? "就绪" : "未找到"));
    ffTr.appendChild(ffTd);
    tbody.appendChild(ffTr);
    tbl.appendChild(tbody);
    engCard.appendChild(tbl);
    ls.appendChild(engCard);
    left.appendChild(ls);
    host.appendChild(left);

    const right = el("div", "dr-pn");
    const rPh = el("div", "dr-ph dr-between");
    rPh.appendChild(el("span", "dr-pt", "MCP 服务端 (mtnode_director)"));
    const rRef = el("button", "dr-btn xs", "刷新"); rRef.onclick = () => ctx.refreshMcp();
    rPh.appendChild(rRef);
    right.appendChild(rPh);
    const rs = el("div", "dr-scroll");
    rs.dataset.drScroll = "hub-right";

    const st = (state.mcpLive && state.mcpLive.status) || {};
    const infoCard = el("div", "dr-card");
    infoCard.style.marginBottom = "12px";
    infoCard.appendChild(el("div", "dr-lbl", "MCP 工具与低 Token 只读资源"));
    infoCard.appendChild(el("div", "", `运行状态：${st.running ? "运行中 · " + (st.url || "") : "未启动"}`));
    infoCard.appendChild(el("div", "dr-mu", "工具：mtnode_director（全生命周期托管，含 create_work / get_work_brief / work_dashboard_update / sync_work_files / open_work_folder / delete_work）"));
    infoCard.appendChild(el("div", "dr-mu dr-mono", "资源：mtnode://director/works · mtnode://director/work/{workId}/brief"));
    rs.appendChild(infoCard);

    const audCard = el("div", "dr-card");
    audCard.appendChild(el("div", "dr-lbl", "最近 MCP 调用审计（保留 7 天）"));
    const cutoffMs = Date.now() - 7 * 86400000;
    const audits = ((state.mcpLive && state.mcpLive.audit) || [])
      .filter((a) => {
        if (!a) return false;
        const t = Date.parse(a.ts || a.at || "");
        return !Number.isFinite(t) || t >= cutoffMs;
      })
      .sort((a, b) => String(b.ts || b.at || "").localeCompare(String(a.ts || a.at || "")));
    if (!audits.length) audCard.appendChild(el("div", "dr-mu", "近 7 天暂无调用记录。"));
    else {
      audits.slice(0, 30).forEach((a) => {
        const row = el("div", "dr-audit-row");
        const tsRaw = a.ts || a.at || "";
        const tsEl = el("span", "dr-audit-ts", formatAuditTs(tsRaw));
        tsEl.title = tsRaw || "";
        let label = a.tool || a.method || "-";
        if (a.args && typeof a.args === "string") {
          const m = a.args.match(/"action"\s*:\s*"([^"]+)"/);
          if (m) label += " · " + m[1];
        }
        const toolEl = el("span", "dr-mono", label);
        toolEl.style.cssText = "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;";
        toolEl.title = a.error ? `${label}\n${a.error}` : label;
        const msEl = el("span", "dr-mu dr-mono", Number.isFinite(Number(a.ms)) ? `${a.ms}ms` : "");
        row.append(tsEl, toolEl, msEl, el("span", a.ok === false ? "dr-chip er" : "dr-chip ok", a.ok === false ? "失败" : "成功"));
        audCard.appendChild(row);
      });
    }
    rs.appendChild(audCard);
    right.appendChild(rs);
    host.appendChild(right);
  }

  function renderAssetRefGallery({ asset, project, saveProject, rerender, notify, openModal, closeModal }) {
    C().syncAssetRefFields(asset);
    const card = el("div", "dr-layer-card");
    const hd = el("div", "dr-layer-hd");
    const lt = el("div", "dr-row-nw");
    lt.append(el("span", "dr-lbl", `多参考图画廊 (${asset.refGallery.length})`), el("span", "dr-mu", "点击图片可预览"));
    const addB = el("button", "dr-btn xs pri", "+ 添加参考图");
    addB.onclick = async () => {
      const pick = await api().directorPickFile({
        title: "选择多张参考图",
        multi: true,
        filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "bmp"] }],
      });
      if (!pick || pick.canceled) return;
      const paths = Array.isArray(pick.paths) && pick.paths.length ? pick.paths : pick.path ? [pick.path] : [];
      if (!paths.length) return;
      for (const fp of paths) {
        const norm = String(fp).replace(/\\/g, "/").toLowerCase();
        if (asset.refGallery.some((x) => x.path.replace(/\\/g, "/").toLowerCase() === norm)) continue;
        asset.refGallery.push({
          id: "rg_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 5),
          label: fp.split(/[\\/]/).pop().replace(/\.[^.]+$/, ""),
          role: "ref",
          path: fp,
          isPrimary: asset.refGallery.length === 0,
        });
      }
      C().syncAssetRefFields(asset);
      saveProject();
      rerender();
      notify(`已添加 ${paths.length} 张参考图`, "ok");
    };
    hd.append(lt, addB);
    card.appendChild(hd);

    if (!asset.refGallery.length) {
      card.appendChild(el("div", "dr-mu", "暂无参考图，可添加概念图、三视图、Logo 修正图或人脸参考图。"));
      return card;
    }

    const grid = el("div", "dr-ref-gallery");
    asset.refGallery.forEach((item) => {
      const it = el("div", "dr-rg-item" + (item.isPrimary ? " is-primary" : ""));
      const th = el("div", "dr-rg-thumb");
      th.title = item.path;
      th.appendChild(createThumbImg(item.path, { edge: 320, container: th, fallbackText: item.label || "图" }));
      th.onclick = () => {
        if (typeof openFilePeek === "function") openFilePeek(item.path);
        else if (typeof showToast === "function") showToast(item.path);
      };

      const meta = el("div", "dr-rg-meta");
      const rSel = el("select", "dr-select sm");
      rSel.style.cssText = "height:20px;font-size:10px;padding:0 3px;";
      (C().ASSET_REF_ROLES || []).forEach((rl) => {
        const o = el("option", "", rl.label);
        o.value = rl.id;
        if (item.role === rl.id) o.selected = true;
        rSel.appendChild(o);
      });
      rSel.onchange = () => { item.role = rSel.value; C().syncAssetRefFields(asset); saveProject(); };

      const btnR = el("div", "dr-row dr-between");
      const pBtn = el("button", "dr-btn xs" + (item.isPrimary ? " pri" : ""), item.isPrimary ? "主图" : "设主图");
      pBtn.style.cssText = "height:18px;font-size:9.5px;padding:0 4px;";
      pBtn.onclick = () => {
        asset.refGallery.forEach((g) => { g.isPrimary = g.id === item.id; });
        C().syncAssetRefFields(asset);
        saveProject();
        rerender();
      };
      const rmBtn = el("button", "dr-btn xs bad", "✕");
      rmBtn.style.cssText = "height:18px;font-size:9.5px;padding:0 4px;";
      const rmItem = () => {
        const rmNorm = String(item.path || "").replace(/\\/g, "/").toLowerCase();
        const isRm = (pStr) => !!pStr && String(pStr).replace(/\\/g, "/").toLowerCase() === rmNorm;
        asset.refGallery = asset.refGallery.filter((g) => g.id !== item.id);
        asset.refImages = asset.refGallery.map((g) => g.path);
        if (isRm(asset.mediaPath)) asset.mediaPath = "";
        if (asset.turnaround && typeof asset.turnaround === "object") {
          if (isRm(asset.turnaround.front)) asset.turnaround.front = "";
          if (isRm(asset.turnaround.side)) asset.turnaround.side = "";
          if (isRm(asset.turnaround.back)) asset.turnaround.back = "";
        }
        C().syncAssetRefFields(asset);
        saveProject();
        rerender();
      };
      rmBtn.onclick = rmItem;
      it.addEventListener("contextmenu", (ev) => {
        openContextMenu(ev, [
          { header: item.label || "参考图" },
          { label: "预览图片", onClick: () => { if (typeof openFilePeek === "function") openFilePeek(item.path); } },
          typeof openModal === "function" ? {
            label: "重命名标签",
            onClick: () => openRenameModal({
              openModal,
              closeModal,
              title: "重命名参考图标签",
              label: "输入新的标签名：",
              value: item.label || "",
              onConfirm: (next) => { item.label = next; C().syncAssetRefFields(asset); saveProject(); rerender(); notify("已重命名参考图", "ok"); },
            }),
          } : null,
          !item.isPrimary ? {
            label: "设为主图",
            onClick: () => {
              asset.refGallery.forEach((g) => { g.isPrimary = g.id === item.id; });
              C().syncAssetRefFields(asset);
              saveProject();
              rerender();
            },
          } : null,
          { label: "在资源管理器中显示", onClick: () => revealFileInExplorer(item.path, notify) },
          { sep: true },
          { label: "移除参考图", danger: true, onClick: rmItem },
        ], { anchorEl: it });
      });
      btnR.append(pBtn, rmBtn);
      meta.append(rSel, btnR);
      it.append(th, meta);
      grid.appendChild(it);
    });
    card.appendChild(grid);
    return card;
  }

  window.MTDirectorStudio = {
    renderGlobalView,
    renderHubView,
    renderSpecForm,
    renderPromptTargetsBar,
    renderAssetRefGallery,
    renderAudioRefGallery,
    stopCardAudio,
    toggleCardAudio,
    renderMarkdownPreview,
    createMarkdownEditor,
    renderMdHtml,
    formatAuditTs,
    createAutoTextarea,
    createThumbImg,
    thumbUrlOf,
    peekMediaFile,
    openContextMenu,
    closeContextMenu,
    openRenameModal,
    openConfirmModal,
    revealFileInExplorer,
    showMcpPromptPopover,
    closeMcpPromptPopover,
  };
})();
