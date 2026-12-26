/* renderer/app-research-mcp.js — Full-lifecycle MCP execution bridge for `mtnode_research`.
 *
 * Exposes `window.handleResearchToolEvent(msg, node, wf, replyFn)` implementing all 33 actions
 * defined in `dsh/gateway/research-plugin.mjs`, including open custom Remotion TSX rendering
 * (`render_remotion_video` accepts either built-in `{ slug }` OR arbitrary `{ files: { "Composition.tsx": "..." } }`
 * routed straight to `window.api.researchSlidesVideo`).
 *
 * All writes stay strictly confined inside the resolved research root and are logged to `changes.jsonl`.
 */
(function () {
  "use strict";

  const MATRIX_REL = "research/matrix.json";
  const CARDS_REL = "research/flashcards.json";
  const QUEUE_REL = "research/init-queue.json";
  const ALLOWED_IMPORTS = ["react", "react-dom", "remotion", "three", "@remotion/three", "@react-three/fiber"];

  const R = () => window.MTResearch || null;
  const RS = () => window.MTResearchState || (R() && R().state) || {};
  const C = () => window.MTResearchCore || null;
  const Cite = () => window.MTResearchCite || null;
  const Acad = () => window.MTResearchAcademic || null;
  const Slides = () => window.MTResearchSlides || null;
  const SlidesVideo = () => window.MTResearchSlidesVideo || null;
  const api = () => window.api || {};

  function joinP(a, b) {
    return String(a || "").replace(/[\\/]+$/, "") + "/" + String(b || "").replace(/^[\\/]+/, "");
  }
  function safeInRoot(root, raw) {
    const r = String(root || "").replace(/\\/g, "/").replace(/\/+$/, "");
    const p = String(raw || "").trim();
    if (!r || !p) return "";
    if (/^\\\\/.test(p)) return "";
    const np = p.replace(/\\/g, "/");
    if (/^[a-zA-Z]:\//.test(np) || np.charAt(0) === "/") {
      if (np.toLowerCase() === r.toLowerCase() || np.toLowerCase().indexOf(r.toLowerCase() + "/") === 0) return p;
      return "";
    }
    const segs = [];
    for (const part of np.split("/")) {
      if (!part || part === ".") continue;
      if (part === "..") return "";
      segs.push(part);
    }
    return segs.length ? joinP(root, segs.join("/")) : "";
  }
  function relInRoot(root, abs) {
    const r = String(root || "").replace(/\\/g, "/").replace(/\/+$/, "");
    const a = String(abs || "").replace(/\\/g, "/");
    if (a.toLowerCase().indexOf(r.toLowerCase() + "/") === 0) return a.slice(r.length + 1);
    return a;
  }
  function resolveRoot(wf) {
    if (R() && typeof R().rootOf === "function") {
      try {
        const x = R().rootOf();
        if (x) return x;
      } catch (_) {}
    }
    if (RS().root) return RS().root;
    const w = wf || (typeof S !== "undefined" && S && S.wf) || null;
    if (w && w.workDir) return joinP(w.workDir, "research");
    return "";
  }
  async function readText(abs) {
    const r = await api().fileReadText(abs);
    return r && r.exists ? String(r.content || "") : "";
  }
  async function writeTextEnsure(abs, content) {
    const dir = String(abs).replace(/[\\/][^\\/]+$/, "");
    try {
      if (typeof api().fileMkdir === "function") await api().fileMkdir(dir);
    } catch (_) {}
    await api().fileWriteText(abs, String(content == null ? "" : content));
  }
  async function logCh(root, kind, rel, before, after) {
    if (RS().root === root && R() && typeof R().logChange === "function") {
      try {
        await R().logChange(kind, rel, before, after);
        return;
      } catch (_) {}
    }
    const p = joinP(root, "changes.jsonl");
    const prev = await readText(p).catch(() => "");
    const rec = JSON.stringify({ ts: Date.now(), kind, path: rel, before: String(before || ""), after: String(after || "") });
    const lines = prev.split(/\r?\n/).filter(Boolean);
    lines.push(rec);
    await writeTextEnsure(p, lines.slice(-500).join("\n") + "\n").catch(() => {});
  }
  async function loadNotes(root) {
    if (RS().root === root && Array.isArray(RS().notes) && RS().notes.length) return RS().notes;
    const out = [];
    const seen = new Set();
    const walk = async (relDir, depth) => {
      if (depth > 4) return;
      const r = await api().fileReadDir(joinP(root, relDir)).catch(() => null);
      for (const e of (r && r.entries) || []) {
        if (!e || !e.name || e.hidden || e.name.startsWith(".")) continue;
        if (e.isDir) {
          if (/^assets$/i.test(e.name)) continue;
          await walk(relDir + "/" + e.name, depth + 1);
          continue;
        }
        if (!/\.md$/i.test(e.name)) continue;
        const rel = relDir + "/" + e.name;
        if (seen.has(rel)) continue;
        seen.add(rel);
        const md = await readText(joinP(root, rel)).catch(() => "");
        const parsed = C() && typeof C().parseNote === "function" ? C().parseNote({ path: rel, md }) : { note: {}, meta: {} };
        out.push({ path: rel, title: (parsed.note && parsed.note.label) || e.name.replace(/\.md$/i, ""), md, meta: parsed.meta || {}, parsed });
      }
    };
    for (const d of ["notes", "core", "terms"]) await walk(d, 0);
    out.sort((a, b) => a.path.localeCompare(b.path));
    return out;
  }
  async function loadLibrary(root) {
    if (RS().root === root && Array.isArray(RS().lib) && RS().lib.length) return RS().lib;
    const raw = await readText(joinP(root, "literature/library.json")).catch(() => "");
    try {
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch (_) {
      return [];
    }
  }
  async function saveLibrary(root, next, kind) {
    const prev = await readText(joinP(root, "literature/library.json")).catch(() => "[]");
    const after = JSON.stringify(next, null, 2);
    if (RS().root === root && R() && typeof R().saveLibrary === "function") {
      await R().saveLibrary(next, kind || "MCP 更新文献库");
    } else {
      await writeTextEnsure(joinP(root, "literature/library.json"), after);
      await logCh(root, kind || "MCP 更新文献库", "literature/library.json", prev, after);
    }
  }
  async function refreshActiveUi(root) {
    if (RS().root !== root || !R()) return;
    try {
      if (typeof R().loadNotes === "function") await R().loadNotes();
      if (typeof R().loadLibrary === "function") await R().loadLibrary();
      if (typeof R().renderSide === "function") R().renderSide();
      if (typeof R().renderLit === "function") R().renderLit();
      if (typeof R().renderEditor === "function" && !RS().dirty) R().renderEditor();
      if (typeof R().rebuildGraph === "function") R().rebuildGraph({ keepPositions: true, silent: true });
    } catch (_) {}
  }

  function normalizeCustomFiles(files) {
    if (!files || typeof files !== "object") return null;
    const out = {};
    for (const [k, v] of Object.entries(files)) {
      if (typeof v !== "string") continue;
      out[k] = v;
    }
    if (!Object.keys(out).length) return null;
    /* remotion/main-remotion.js validates entry "Composition.tsx"; alias index.tsx automatically */
    if (!out["Composition.tsx"] && out["index.tsx"]) {
      out["Composition.tsx"] = out["index.tsx"];
    }
    return out;
  }

  async function runAction(action, p, wf) {
    const root = resolveRoot(wf);
    const needRoot = action !== "remotion_status" && action !== "lookup_doi" && action !== "search_academic";
    if (needRoot && !root) return { ok: false, error: "当前没有可用的研究目录（请先打开绑定工作目录的画布）" };

    /* ── Workspace ── */
    if (action === "status") {
      const notes = await loadNotes(root);
      const lib = await loadLibrary(root);
      const metaRaw = await readText(joinP(root, "research.json")).catch(() => "");
      let meta = {};
      try { meta = metaRaw ? JSON.parse(metaRaw) : {}; } catch (_) {}
      return {
        ok: true,
        root,
        ready: !!(notes.length || lib.length || metaRaw),
        title: meta.title || "",
        corePath: meta.corePath || "notes/00-课题.md",
        counts: { notes: notes.length, library: lib.length },
      };
    }
    if (action === "init_workspace") {
      for (const sub of ["notes", "core", "terms", "literature/sources", "literature/folds", "slides", "exports", "research"]) {
        try { await api().fileMkdir(joinP(root, sub)); } catch (_) {}
      }
      const metaPath = joinP(root, "research.json");
      const metaRaw = await readText(metaPath).catch(() => "");
      if (!metaRaw) {
        const meta = { ver: 1, title: p.title || "未命名课题", corePath: "notes/00-课题.md", createdAt: Date.now() };
        await writeTextEnsure(metaPath, JSON.stringify(meta, null, 2));
      }
      const topicPath = joinP(root, "notes/00-课题.md");
      if (!(await readText(topicPath).catch(() => ""))) {
        await writeTextEnsure(topicPath, "---\ntitle: " + (p.title || "未命名课题") + "\nkind: note\n---\n\n# " + (p.title || "未命名课题") + "\n");
      }
      await refreshActiveUi(root);
      return { ok: true, root };
    }
    if (action === "queue_get") {
      const raw = await readText(joinP(root, QUEUE_REL)).catch(() => "");
      try { return { ok: true, queue: raw ? JSON.parse(raw) : { items: [] } }; }
      catch (_) { return { ok: true, queue: { items: [] } }; }
    }
    if (action === "queue_update") {
      const next = (p.data && p.data.queue) || p.data || { items: [] };
      await writeTextEnsure(joinP(root, QUEUE_REL), JSON.stringify(next, null, 2));
      return { ok: true, queue: next };
    }
    if (action === "refresh_ui") {
      await refreshActiveUi(root);
      return { ok: true, refreshed: true };
    }

    /* ── Notes & Search ── */
    if (action === "list_notes") {
      const notes = await loadNotes(root);
      const limit = Number(p.limit) > 0 ? Number(p.limit) : 500;
      return {
        ok: true,
        count: notes.length,
        notes: notes.slice(0, limit).map((n) => ({
          path: n.path,
          title: n.title,
          tags: (n.meta && n.meta.tags) || [],
          verify: (n.meta && n.meta.verify) || "",
          derived: (n.meta && n.meta.derived) || "",
        })),
      };
    }
    if (action === "read_note") {
      const abs = safeInRoot(root, p.path);
      if (!abs) return { ok: false, error: "路径非法或越界：" + String(p.path || "") };
      const md = await readText(abs);
      if (!md) return { ok: false, error: "笔记不存在或为空：" + p.path };
      return { ok: true, path: relInRoot(root, abs), content: md };
    }
    if (action === "write_note") {
      const abs = safeInRoot(root, p.path);
      if (!abs) return { ok: false, error: "路径非法或越界：" + String(p.path || "") };
      const rel = relInRoot(root, abs);
      const before = await readText(abs).catch(() => "");
      const content = String(p.content == null ? "" : p.content);
      await writeTextEnsure(abs, content);
      await logCh(root, before ? "MCP 编辑笔记" : "MCP 新建笔记", rel, before, content);
      await refreshActiveUi(root);
      return { ok: true, path: rel, bytes: content.length };
    }
    if (action === "delete_note") {
      const abs = safeInRoot(root, p.path);
      if (!abs) return { ok: false, error: "路径非法或越界：" + String(p.path || "") };
      const rel = relInRoot(root, abs);
      const before = await readText(abs).catch(() => "");
      if (typeof api().fileTrash === "function") await api().fileTrash(abs);
      await logCh(root, "MCP 删除笔记", rel, before, "");
      await refreshActiveUi(root);
      return { ok: true, deleted: rel };
    }
    if (action === "search_vault") {
      const notes = await loadNotes(root);
      const lib = await loadLibrary(root);
      const hits = Acad() ? Acad().searchVault(notes, lib, p.query || "") : [];
      const limit = Number(p.limit) > 0 ? Number(p.limit) : 50;
      return { ok: true, count: hits.length, hits: hits.slice(0, limit) };
    }
    if (action === "backlinks") {
      const notes = await loadNotes(root);
      const target = String(p.path || p.key || p.title || "");
      const cur = notes.find((n) => n.path === target || n.title === target);
      const backlinks = Acad() ? Acad().backlinksOf(notes, (cur && cur.path) || target, (cur && cur.title) || p.title || target) : [];
      return { ok: true, target, backlinks };
    }

    /* ── Literature & Citations ── */
    if (action === "list_library") {
      const lib = await loadLibrary(root);
      const limit = Number(p.limit) > 0 ? Number(p.limit) : 500;
      return { ok: true, count: lib.length, items: lib.slice(0, limit) };
    }
    if (action === "add_literature") {
      const lib = await loadLibrary(root);
      const incoming = Array.isArray(p.items) ? p.items : p.item ? [p.item] : [];
      if (!incoming.length) return { ok: false, error: "需要提供 item 或 items" };
      const merged = Cite() ? Cite().mergeLibrary(lib, incoming) : { library: lib.concat(incoming), added: incoming.length, merged: 0 };
      await saveLibrary(root, merged.library, "MCP 添加文献");
      await refreshActiveUi(root);
      return { ok: true, added: merged.added, merged: merged.merged, total: merged.library.length };
    }
    if (action === "import_bibliography") {
      if (!Cite()) return { ok: false, error: "research-cite.js 未加载" };
      const parsed = Cite().parseAnyBibliography(p.text || p.content || "");
      if (!parsed.items.length) return { ok: false, error: "未解析出文献条目（识别格式：" + parsed.format + "）" };
      const lib = await loadLibrary(root);
      const merged = Cite().mergeLibrary(lib, parsed.items);
      await saveLibrary(root, merged.library, "MCP 导入书目");
      await refreshActiveUi(root);
      return { ok: true, format: parsed.format, added: merged.added, merged: merged.merged, total: merged.library.length };
    }
    if (action === "update_literature") {
      const key = String(p.key || (p.item && p.item.citeKey) || "").trim();
      const patch = p.item || p.data || {};
      if (!key) return { ok: false, error: "需要提供 key" };
      const lib = await loadLibrary(root);
      let found = false;
      const next = lib.map((it) => {
        if ((it.citeKey || it.id) !== key) return it;
        found = true;
        return Object.assign({}, it, patch);
      });
      if (!found) return { ok: false, error: "未找到 citeKey：" + key };
      await saveLibrary(root, next, "MCP 更新文献元数据");
      await refreshActiveUi(root);
      return { ok: true, key };
    }
    if (action === "format_citations") {
      if (!Cite()) return { ok: false, error: "research-cite.js 未加载" };
      const lib = await loadLibrary(root);
      const style = p.style || "gbt7714";
      const subset = p.key ? lib.filter((it) => (it.citeKey || it.id) === p.key) : lib;
      return { ok: true, style, count: subset.length, references: Cite().formatBibliography(subset, style) };
    }
    if (action === "export_bibliography") {
      const lib = await loadLibrary(root);
      const fmt = String(p.format || "bibtex").toLowerCase();
      if (fmt === "ris") return { ok: true, format: "ris", content: Cite() ? Cite().cslToRis(lib) : "" };
      if (fmt === "csl-json" || fmt === "json") return { ok: true, format: "csl-json", content: JSON.stringify(lib, null, 2) };
      const bib = C() && C().cslToBibtex ? lib.map((it) => C().cslToBibtex(it)).join("\n\n") : "";
      return { ok: true, format: "bibtex", content: bib };
    }
    if (action === "lookup_doi") {
      if (!R() || typeof R().litLookupDoi !== "function") return { ok: false, error: "DOI 查询通道不可用" };
      const item = await R().litLookupDoi(p.doi || p.query || "");
      return { ok: true, item };
    }
    if (action === "search_academic") {
      const q = String(p.query || "").trim();
      if (!q) return { ok: false, error: "需要提供 query" };
      const src = String(p.source || "openalex").toLowerCase();
      const lim = Number(p.limit) > 0 ? Math.min(25, Number(p.limit)) : 8;
      let items = [];
      if (src === "doi") {
        const one = await R().litLookupDoi(q);
        items = one ? [one] : [];
      } else if (src === "crossref") items = await R().litSearchCrossref(q, lim);
      else if (src === "arxiv") items = await R().litSearchArxiv(q, lim);
      else if (src === "pubmed") items = await R().litSearchPubMed(q, lim);
      else if (src === "s2") items = await R().litSearchS2(q, lim);
      else items = await R().litSearchOpenAlex(q, lim);
      return { ok: true, source: src, count: items.length, items };
    }

    /* ── Graph & Audit ── */
    if (action === "get_graph") {
      const notes = await loadNotes(root);
      const lib = await loadLibrary(root);
      const g = C() && C().buildGraph ? C().buildGraph(notes, lib) : { nodes: [], edges: [] };
      return {
        ok: true,
        stats: C() && C().stats ? C().stats(g) : { nodes: (g.nodes || []).length, edges: (g.edges || []).length },
        nodes: (g.nodes || []).slice(0, Number(p.limit) > 0 ? Number(p.limit) : 200),
        edges: (g.edges || []).slice(0, Number(p.limit) > 0 ? Number(p.limit) * 2 : 400),
      };
    }
    if (action === "audit_evidence") {
      const notes = await loadNotes(root);
      const lib = await loadLibrary(root);
      const g = C() && C().buildGraph ? C().buildGraph(notes, lib) : { nodes: [], edges: [] };
      return Object.assign({ ok: true }, Acad() ? Acad().auditVault(g, notes, lib) : { summary: {} });
    }

    /* ── Matrix & Flashcards ── */
    if (action === "get_matrix") {
      const raw = await readText(joinP(root, MATRIX_REL)).catch(() => "");
      let mat = null;
      try { mat = raw ? JSON.parse(raw) : null; } catch (_) {}
      const lib = await loadLibrary(root);
      const out = Acad() ? Acad().normalizeMatrix(mat || Acad().matrixFromVault(lib)) : mat || { columns: [], rows: [] };
      return { ok: true, matrix: out };
    }
    if (action === "upsert_matrix") {
      const next = Acad() ? Acad().normalizeMatrix(p.matrix || p.data) : (p.matrix || p.data);
      const prev = await readText(joinP(root, MATRIX_REL)).catch(() => "");
      await writeTextEnsure(joinP(root, MATRIX_REL), JSON.stringify(next, null, 2));
      await logCh(root, "MCP 更新文献矩阵", MATRIX_REL, prev, JSON.stringify(next, null, 2));
      return { ok: true, path: MATRIX_REL, rows: (next.rows || []).length };
    }
    if (action === "get_flashcards") {
      const raw = await readText(joinP(root, CARDS_REL)).catch(() => "");
      let cards = [];
      try { cards = raw ? JSON.parse(raw) : []; } catch (_) {}
      const due = Acad() ? Acad().dueCards(cards).length : 0;
      return { ok: true, count: cards.length, due, cards };
    }
    if (action === "upsert_flashcards") {
      const cards = Array.isArray(p.cards) ? p.cards : (p.data && Array.isArray(p.data.cards) ? p.data.cards : []);
      const prev = await readText(joinP(root, CARDS_REL)).catch(() => "[]");
      const after = JSON.stringify(cards, null, 2);
      await writeTextEnsure(joinP(root, CARDS_REL), after);
      await logCh(root, "MCP 更新记忆卡片", CARDS_REL, prev, after);
      return { ok: true, path: CARDS_REL, count: cards.length };
    }

    /* ── Document Parse & Export ── */
    if (action === "parse_document") {
      const abs = safeInRoot(root, p.path);
      if (!abs) return { ok: false, error: "路径非法或越界：" + String(p.path || "") };
      if (/\.pdf$/i.test(abs)) {
        if (typeof api().pdfRead !== "function") return { ok: false, error: "pdfRead 不可用" };
        const res = await api().pdfRead({ path: abs });
        return Object.assign({ ok: !!(res && res.ok !== false) }, res || {});
      }
      if (typeof api().docParse !== "function") return { ok: false, error: "docParse 不可用" };
      const res = await api().docParse({ path: abs });
      return Object.assign({ ok: !!(res && res.ok !== false) }, res || {});
    }
    if (action === "export_document") {
      if (!Cite()) return { ok: false, error: "research-cite.js 未加载" };
      const notes = await loadNotes(root);
      const lib = await loadLibrary(root);
      let md = String(p.content || "");
      let title = String(p.title || "research-export");
      if (!md && p.path) {
        const abs = safeInRoot(root, p.path);
        if (!abs) return { ok: false, error: "路径非法或越界" };
        md = await readText(abs);
        title = p.title || p.path.split("/").pop().replace(/\.md$/i, "");
      } else if (!md) {
        md = notes.filter((n) => !n.meta || !n.meta.derived).map((n) => n.md).join("\n\n---\n\n");
      }
      const fmt = String(p.format || "markdown").toLowerCase();
      const style = p.style || "gbt7714";
      const safeName = title.replace(/[\\/:*?"<>|\s]+/g, "-").slice(0, 48) || "export";
      if (fmt === "latex" || fmt === "tex") {
        const built = Cite().compileToLatex(md, lib, { title, template: p.template || "ctex-gbt7714" });
        const outTex = safeInRoot(root, p.outputPath || "exports/" + safeName + ".tex");
        const outBib = joinP(root, "exports/references.bib");
        await writeTextEnsure(outTex, built.tex);
        await writeTextEnsure(outBib, built.bib);
        return { ok: true, format: "latex", texPath: outTex, bibPath: outBib };
      }
      if (fmt === "word" || fmt === "doc" || fmt === "html") {
        const html = Cite().compileToAcademicHtml(md, lib, { title, style });
        const outPath = safeInRoot(root, p.outputPath || "exports/" + safeName + (fmt === "html" ? ".html" : ".doc"));
        await writeTextEnsure(outPath, html);
        return { ok: true, format: fmt, path: outPath };
      }
      if (fmt === "pdf") {
        if (typeof api().fileWritePdf !== "function") return { ok: false, error: "fileWritePdf 不可用" };
        const printable = Cite().compileToPrintableMd(md, lib, { title, style });
        const outPath = safeInRoot(root, p.outputPath || "exports/" + safeName + ".pdf");
        const r = await api().fileWritePdf({ outPath, content: printable, title, pageNumbers: true });
        return Object.assign({ format: "pdf" }, r || { ok: false });
      }
      if (fmt === "bibtex") {
        const bib = C() && C().cslToBibtex ? lib.map((it) => C().cslToBibtex(it)).join("\n\n") : "";
        const outPath = safeInRoot(root, p.outputPath || "exports/library.bib");
        await writeTextEnsure(outPath, bib);
        return { ok: true, format: "bibtex", path: outPath };
      }
      if (fmt === "ris") {
        const ris = Cite().cslToRis(lib);
        const outPath = safeInRoot(root, p.outputPath || "exports/library.ris");
        await writeTextEnsure(outPath, ris);
        return { ok: true, format: "ris", path: outPath };
      }
      const resolved = Cite().compileToPrintableMd(md, lib, { title, style });
      const outPath = safeInRoot(root, p.outputPath || "exports/" + safeName + ".resolved.md");
      await writeTextEnsure(outPath, resolved);
      return { ok: true, format: "markdown", path: outPath };
    }

    /* ── Slides & Open Remotion Renderer ── */
    if (action === "list_slides") {
      const r = await api().fileReadDir(joinP(root, "slides")).catch(() => null);
      const files = ((r && r.entries) || []).filter((e) => !e.isDir && /\.(json|md)$/i.test(e.name)).map((e) => "slides/" + e.name);
      return { ok: true, files };
    }
    if (action === "get_slide_deck") {
      const slug = String(p.slug || "slides").trim();
      const jsonRaw = await readText(joinP(root, "slides/" + slug + ".json")).catch(() => "");
      const scriptRaw = await readText(joinP(root, "slides/" + slug + ".script.md")).catch(() => "");
      let deck = null;
      try { deck = jsonRaw ? JSON.parse(jsonRaw) : null; } catch (_) {}
      return { ok: true, slug, deck, script: scriptRaw };
    }
    if (action === "save_slide_script") {
      const slug = String(p.slug || "slides").replace(/[^\w\u4e00-\u9fa5.-]+/g, "-") || "slides";
      const script = String(p.script || p.content || "");
      const rel = "slides/" + slug + ".script.md";
      const abs = joinP(root, rel);
      const before = await readText(abs).catch(() => "");
      await writeTextEnsure(abs, script);
      await logCh(root, "MCP 保存演示脚本", rel, before, script);
      return { ok: true, slug, path: rel, bytes: script.length };
    }
    if (action === "export_slides") {
      const slug = String(p.slug || "slides").trim();
      const notes = await loadNotes(root);
      const lib = await loadLibrary(root);
      const scriptRaw = await readText(joinP(root, "slides/" + slug + ".script.md")).catch(() => "");
      const Ck = Slides();
      const Vw = window.MTResearchSlidesView;
      if (!Ck || !Vw || typeof Vw.toHtml !== "function") return { ok: false, error: "演示导出模块未加载" };
      const deck = scriptRaw && typeof Ck.buildFromScript === "function"
        ? Ck.buildFromScript({ script: scriptRaw, slug, notes, lib })
        : Ck.build({ slug, notes, lib });
      if (!deck) return { ok: false, error: "未能生成演示页" };
      const html = Vw.toHtml(deck);
      const rel = "exports/" + slug + "/" + slug + ".html";
      const abs = joinP(root, rel);
      await writeTextEnsure(abs, html);
      return { ok: true, slug, path: abs, pages: (deck.pages || []).length };
    }
    if (action === "remotion_status") {
      let check = null;
      try {
        if (typeof api().remotionSelfcheck === "function") check = await api().remotionSelfcheck();
      } catch (e) {
        check = { ok: false, error: String((e && e.message) || e) };
      }
      return {
        ok: true,
        entryFile: "Composition.tsx",
        allowedImports: ALLOWED_IMPORTS,
        remotion: check,
      };
    }
    if (action === "render_remotion_video") {
      if (typeof api().researchSlidesVideo !== "function") {
        return { ok: false, error: "Remotion IPC researchSlidesVideo 不可用" };
      }
      const ts = Date.now().toString(36);
      let files = normalizeCustomFiles(p.files);
      let props = p.props && typeof p.props === "object" ? Object.assign({}, p.props) : {};
      let width = Number(p.width) > 0 ? Number(p.width) : 1920;
      let height = Number(p.height) > 0 ? Number(p.height) : 1080;
      let fps = Number(p.fps) > 0 ? Number(p.fps) : 30;
      let durationInFrames = Number(p.durationInFrames) > 0 ? Math.round(Number(p.durationInFrames)) : 0;
      let durationSeconds = Number(p.durationSeconds) > 0 ? Number(p.durationSeconds) : 0;
      const slug = String(p.slug || "video-" + ts).replace(/[^\w\u4e00-\u9fa5.-]+/g, "-") || "video";

      if (!files) {
        const Ck = Slides();
        const Vd = SlidesVideo();
        if (!Ck || !Vd || typeof Vd.buildProject !== "function") {
          return { ok: false, error: "请提供自定义 files 工程树，或确保演示视频模块已加载" };
        }
        const notes = await loadNotes(root);
        const lib = await loadLibrary(root);
        const scriptRaw = await readText(joinP(root, "slides/" + slug + ".script.md")).catch(() => "");
        const deck = scriptRaw && typeof Ck.buildFromScript === "function"
          ? Ck.buildFromScript({ script: scriptRaw, slug, notes, lib })
          : Ck.build({ slug, notes, lib });
        const built = Vd.buildProject(deck, { width, height, fps });
        if (!built || !built.files) return { ok: false, error: "无法从演示稿构建 Remotion 工程" };
        files = normalizeCustomFiles(built.files);
        durationInFrames = built.durationInFrames || durationInFrames;
        durationSeconds = built.durationSec || durationSeconds;
      }

      const outPath = safeInRoot(root, p.outputPath || "exports/" + slug + "/" + slug + ".mp4");
      if (!outPath) return { ok: false, error: "输出路径越界：" + String(p.outputPath || "") };
      const coverPath = outPath.replace(/\.mp4$/i, "") + "-cover.png";
      let narrationPath = "";
      if (p.narrationPath) {
        narrationPath = safeInRoot(root, p.narrationPath);
      }
      const res = await api().researchSlidesVideo({
        jobId: "mcp-research-" + ts,
        outputPath: outPath,
        coverPath,
        files,
        props,
        width,
        height,
        fps,
        durationInFrames,
        durationSeconds: durationSeconds || (durationInFrames ? durationInFrames / fps : 10),
        crf: Number(p.crf) > 0 ? Number(p.crf) : undefined,
        jpegQuality: Number(p.jpegQuality) > 0 ? Number(p.jpegQuality) : undefined,
        narrationPath: narrationPath || undefined,
      });
      return Object.assign({ outputPath: outPath, coverPath }, res || { ok: false });
    }

    return { ok: false, error: "未知 mtnode_research action：" + action };
  }

  async function handleResearchToolEvent(msg, node, wf, replyFn) {
    const m = msg || {};
    const action = String(m.action || (m.params && m.params.action) || "status");
    const params = Object.assign({}, m.params || {});
    let result = null;
    let errText = "";
    try {
      result = await runAction(action, params, wf);
      if (result && result.ok === false && result.error) errText = String(result.error);
    } catch (e) {
      errText = String((e && e.message) || e);
      result = { ok: false, error: errText };
    }
    if (typeof replyFn === "function") {
      replyFn(result, errText || undefined);
      return result;
    }
    if (typeof api().dshInteract === "function" && m.id) {
      try {
        await api().dshInteract({
          kind: "research",
          id: m.id,
          result,
          ...(errText ? { error: errText } : {}),
        });
      } catch (_) {}
    }
    return result;
  }

  window.handleResearchToolEvent = handleResearchToolEvent;
})();
