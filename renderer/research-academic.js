/* renderer/research-academic.js — Deterministic academic analysis, matrix, SM-2 flashcards,
 * fielded search, backlinks, line diff, deck templates & MCP task briefs (UMD, zero deps).
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.MTResearchAcademic = factory();
  }
})(typeof window !== "undefined" ? window : globalThis, function () {
  "use strict";

  const str = (v) => (v == null ? "" : String(v));
  const trim = (v) => str(v).trim();
  const normPath = (p) => str(p).replace(/\\/g, "/").replace(/^\.\//, "");

  /* ── Evidence & Vault Audit ── */
  function auditVault(graph, docs, library) {
    const g = graph || { nodes: [], edges: [] };
    const nodes = Array.isArray(g.nodes) ? g.nodes : [];
    const edges = Array.isArray(g.edges) ? g.edges : [];
    const list = Array.isArray(docs) ? docs : [];
    const lib = Array.isArray(library) ? library : [];
    const libKeys = new Set();
    for (const it of lib) {
      if (it && it.citeKey) libKeys.add(String(it.citeKey));
      if (it && it.id) libKeys.add(String(it.id));
    }

    const byVerify = { verified: 0, doubt: 0, unverified: 0 };
    const contradictions = [];
    const ungroundedClaims = [];
    const danglingLinks = [];
    const missingCiteMap = new Map();
    const citeDegree = new Map();
    const noteAdj = new Map();

    const refutesEdges = edges.filter((e) => e.kind === "refutes");
    const byId = new Map(nodes.map((n) => [n.id, n]));
    for (const e of edges) {
      if (e.from) noteAdj.set(e.from, (noteAdj.get(e.from) || 0) + 1);
      if (e.to) noteAdj.set(e.to, (noteAdj.get(e.to) || 0) + 1);
      if (e.kind === "cites" && e.to) {
        citeDegree.set(e.to, (citeDegree.get(e.to) || 0) + 1);
      }
    }
    for (const e of refutesEdges) {
      const a = byId.get(e.from);
      const b = byId.get(e.to);
      contradictions.push({
        from: e.from,
        to: e.to,
        fromLabel: a ? a.label : e.from,
        toLabel: b ? b.label : e.to,
        path: a ? a.path : "",
        line: a ? a.line : 0,
      });
    }

    const claimNodes = nodes.filter((n) => n.kind === "claim");
    for (const c of claimNodes) {
      const v = c.verify === "verified" || c.verify === "doubt" ? c.verify : "unverified";
      byVerify[v]++;
      const hasSupport = edges.some((e) => (e.kind === "cites" || e.kind === "supports") && (e.from === c.id || e.to === c.id));
      if (!hasSupport) {
        ungroundedClaims.push({ id: c.id, label: c.label, path: c.path || "", line: c.line || 0, verify: v });
      }
    }

    for (const n of nodes) {
      if (n.missing) danglingLinks.push({ id: n.id, label: n.label, kind: n.kind, path: n.path || "" });
    }

    // Missing citations from raw Markdown docs + co-citation pairs
    const coCite = new Map();
    const citeRe = /\[(-?@[^\]\n]{1,240})\]/g;
    for (const doc of list) {
      const md = str(doc && doc.md);
      const citedInDoc = new Set();
      let m;
      citeRe.lastIndex = 0;
      while ((m = citeRe.exec(md))) {
        const keys = m[1]
          .split(/[;,]/)
          .map((k) => k.replace(/^\s*-?@+\s*/, "").trim().split(/[\s,]+/)[0] || "")
          .filter((k) => /^[\p{L}\p{N}_:./-]+$/u.test(k));
        for (const k of keys) {
          citedInDoc.add(k);
          if (!libKeys.has(k)) missingCiteMap.set(k, (missingCiteMap.get(k) || 0) + 1);
        }
      }
      const arr = [...citedInDoc].sort();
      for (let i = 0; i < arr.length; i++) {
        for (let j = i + 1; j < arr.length; j++) {
          const pk = arr[i] + "||" + arr[j];
          coCite.set(pk, (coCite.get(pk) || 0) + 1);
        }
      }
    }

    const orphans = nodes
      .filter((n) => n.kind === "note" && !n.missing && !(noteAdj.get(n.id) || 0))
      .map((n) => ({ id: n.id, label: n.label, path: n.path || "" }));

    const topMissingCitations = [...missingCiteMap.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 20)
      .map(([key, count]) => ({ key, count }));

    const topCitedPapers = [...citeDegree.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 20)
      .map(([id, inDegree]) => {
        const n = byId.get(id);
        return { id, citeKey: (n && n.citeKey) || id.replace(/^paper:/, ""), label: (n && n.label) || id, inDegree };
      });

    const coCitations = [...coCite.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 15)
      .map(([pair, count]) => {
        const [a, b] = pair.split("||");
        return { a, b, count };
      });

    const totalClaims = claimNodes.length;
    const coverage = totalClaims ? Math.round((byVerify.verified / totalClaims) * 100) : 100;

    return {
      summary: {
        notes: nodes.filter((n) => n.kind === "note" && !n.missing).length,
        papers: lib.length,
        claims: totalClaims,
        verifyCoveragePct: coverage,
        byVerify,
        contradictions: contradictions.length,
        ungroundedClaims: ungroundedClaims.length,
        missingCitations: topMissingCitations.length,
        danglingLinks: danglingLinks.length,
        orphans: orphans.length,
      },
      contradictions,
      ungroundedClaims,
      topMissingCitations,
      topCitedPapers,
      coCitations,
      danglingLinks,
      orphans,
    };
  }

  /* ── Literature Synthesis Matrix ── */
  const DEFAULT_MATRIX_COLS = ["研究问题", "方法", "数据/样本", "核心结论", "局限性", "启示/关联"];
  function normalizeMatrix(raw) {
    const r = raw && typeof raw === "object" ? raw : {};
    const columns = Array.isArray(r.columns) && r.columns.length
      ? r.columns.map((c) => trim(c)).filter(Boolean)
      : DEFAULT_MATRIX_COLS.slice();
    const rows = Array.isArray(r.rows)
      ? r.rows
          .filter((row) => row && typeof row === "object")
          .map((row) => {
            const cells = {};
            const src = row.cells && typeof row.cells === "object" ? row.cells : {};
            for (const c of columns) cells[c] = str(src[c] || "");
            return {
              citeKey: trim(row.citeKey || row.key || ""),
              title: trim(row.title || ""),
              year: str(row.year || ""),
              cells,
            };
          })
          .filter((row) => row.citeKey || row.title)
      : [];
    return { ver: 1, columns, rows, updatedAt: r.updatedAt || Date.now() };
  }
  function matrixFromVault(library, existing) {
    const m = normalizeMatrix(existing);
    const seen = new Set(m.rows.map((r) => r.citeKey).filter(Boolean));
    for (const it of Array.isArray(library) ? library : []) {
      const k = trim(it.citeKey || it.id || "");
      if (!k || seen.has(k)) continue;
      seen.add(k);
      const cells = {};
      for (const c of m.columns) cells[c] = "";
      if (it.tldr && m.columns.indexOf("核心结论") >= 0) cells["核心结论"] = str(it.tldr);
      else if (it.abstract && m.columns.indexOf("研究问题") >= 0) cells["研究问题"] = str(it.abstract).slice(0, 140);
      const yr =
        it.issued && Array.isArray(it.issued["date-parts"]) && it.issued["date-parts"][0]
          ? String(it.issued["date-parts"][0][0] || "")
          : "";
      m.rows.push({
        citeKey: k,
        title: trim(Array.isArray(it.title) ? it.title[0] : it.title || k),
        year: yr,
        cells,
      });
    }
    return m;
  }
  function matrixToMarkdown(matrix) {
    const m = normalizeMatrix(matrix);
    const head = ["文献", "年份"].concat(m.columns);
    const sep = head.map(() => "---");
    const lines = ["| " + head.join(" | ") + " |", "| " + sep.join(" | ") + " |"];
    for (const r of m.rows) {
      const vals = [r.citeKey ? "@" + r.citeKey + " " + r.title : r.title, r.year]
        .concat(m.columns.map((c) => str((r.cells && r.cells[c]) || "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ")));
      lines.push("| " + vals.join(" | ") + " |");
    }
    return lines.join("\n") + "\n";
  }
  function csvCell(v) {
    const s = str(v).replace(/\r?\n/g, " ");
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function matrixToCsv(matrix) {
    const m = normalizeMatrix(matrix);
    const head = ["citeKey", "title", "year"].concat(m.columns);
    const lines = [head.map(csvCell).join(",")];
    for (const r of m.rows) {
      lines.push([r.citeKey, r.title, r.year].concat(m.columns.map((c) => (r.cells && r.cells[c]) || "")).map(csvCell).join(","));
    }
    return "\uFEFF" + lines.join("\r\n") + "\r\n";
  }

  /* ── SM-2 Flashcards & Active Recall ── */
  function extractCards(docs, existing) {
    const exList = Array.isArray(existing) ? existing : [];
    const byId = new Map(exList.map((c) => [c.id, Object.assign({}, c)]));
    const out = exList.map((c) => Object.assign({}, c));
    const push = (id, front, back, tag, path) => {
      const cleanF = trim(front);
      const cleanB = trim(back);
      if (!cleanF || !cleanB || byId.has(id)) return;
      const card = {
        id,
        front: cleanF,
        back: cleanB,
        tag: trim(tag || "concept"),
        path: normPath(path || ""),
        interval: 0,
        ease: 2.5,
        reps: 0,
        due: Date.now(),
      };
      byId.set(id, card);
      out.push(card);
    };
    for (const doc of Array.isArray(docs) ? docs : []) {
      const p = normPath(doc && doc.path);
      const lines = str(doc && doc.md).replace(/\r\n?/g, "\n").split("\n");
      for (let i = 0; i < lines.length; i++) {
        const m = /^>\s*\[!(term|theorem|claim|question|formula)\]\s*(.*)$/i.exec(lines[i].trim());
        if (!m) continue;
        const kind = m[1].toLowerCase();
        const title = trim(m[2]) || kind;
        const body = [];
        for (let j = i + 1; j < lines.length && /^\s*>/.test(lines[j]); j++) {
          body.push(lines[j].replace(/^\s*>\s?/, ""));
        }
        const back = body.join("\n").trim();
        if (back.length >= 4) {
          push("card:" + kind + ":" + p + ":" + title.slice(0, 40), "[" + kind + "] " + title, back, kind, p);
        }
      }
    }
    return out;
  }
  function sm2Review(card, quality, nowMs) {
    const q = Math.max(0, Math.min(5, Math.round(Number(quality) || 0)));
    const now = Number(nowMs) || Date.now();
    const next = Object.assign({ interval: 0, ease: 2.5, reps: 0 }, card);
    if (q < 3) {
      next.reps = 0;
      next.interval = 1;
    } else {
      if (next.reps === 0) next.interval = 1;
      else if (next.reps === 1) next.interval = 6;
      else next.interval = Math.round(next.interval * next.ease);
      next.reps += 1;
    }
    next.ease = Math.max(1.3, Number((next.ease + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))).toFixed(2)));
    next.due = now + next.interval * 86400000;
    next.lastReviewed = now;
    return next;
  }
  function dueCards(cards, nowMs) {
    const now = Number(nowMs) || Date.now();
    return (Array.isArray(cards) ? cards : [])
      .filter((c) => !c.due || Number(c.due) <= now)
      .sort((a, b) => (Number(a.due) || 0) - (Number(b.due) || 0));
  }
  function cardsToAnkiTsv(cards) {
    return (Array.isArray(cards) ? cards : [])
      .map((c) => {
        const f = str(c.front).replace(/\t/g, " ").replace(/\r?\n/g, "<br>");
        const b = str(c.back).replace(/\t/g, " ").replace(/\r?\n/g, "<br>");
        const tag = str(c.tag || "mtnode").replace(/\s+/g, "_");
        return f + "\t" + b + "\t" + tag;
      })
      .join("\n") + "\n";
  }
  function cardsToQuizMarkdown(cards) {
    const lines = ["# 复习测验（自测卡）", ""];
    (Array.isArray(cards) ? cards : []).forEach((c, i) => {
      lines.push("## Q" + (i + 1) + ". " + str(c.front), "", "<details><summary>展开答案</summary>", "", str(c.back), "", "</details>", "");
    });
    return lines.join("\n");
  }

  /* ── Fielded Vault Search & Backlinks ── */
  function searchVault(docs, library, query) {
    const raw = trim(query);
    const filters = [];
    const terms = [];
    const tokRe = /(kind|verify|tag|author|year|cite|has):("[^"]+"|\S+)/gi;
    let rest = raw.replace(tokRe, (_, k, v) => {
      filters.push({ k: k.toLowerCase(), v: v.replace(/^"|"$/g, "").toLowerCase() });
      return " ";
    });
    for (const w of rest.split(/\s+/)) {
      if (w.trim()) terms.push(w.trim().toLowerCase());
    }
    const libByKey = new Map();
    for (const it of Array.isArray(library) ? library : []) {
      const k = trim(it.citeKey || it.id || "");
      if (k) libByKey.set(k.toLowerCase(), it);
    }

    const hits = [];
    for (const doc of Array.isArray(docs) ? docs : []) {
      const md = str(doc && doc.md);
      const low = md.toLowerCase();
      const meta = (doc && doc.meta) || {};
      const title = str((doc && doc.title) || "");
      const tags = (Array.isArray(meta.tags) ? meta.tags : []).map((t) => str(t).toLowerCase());
      const verify = str(meta.verify || "").toLowerCase();
      const kind = str(meta.kind || "").toLowerCase();
      const hay = (title + "\n" + str(doc && doc.path) + "\n" + md).toLowerCase();

      let ok = true;
      for (const f of filters) {
        if (f.k === "kind" && kind !== f.v && low.indexOf("[!" + f.v + "]") < 0) ok = false;
        else if (f.k === "verify" && verify !== f.v && low.indexOf(f.v) < 0) ok = false;
        else if (f.k === "tag" && !tags.some((t) => t.indexOf(f.v) >= 0)) ok = false;
        else if (f.k === "year" && str(meta.date || meta.year || "").indexOf(f.v) < 0 && low.indexOf(f.v) < 0) ok = false;
        else if (f.k === "cite" && low.indexOf("@" + f.v) < 0) ok = false;
        else if (f.k === "author") {
          const auOk = str(meta.author || "").toLowerCase().indexOf(f.v) >= 0 ||
            [...libByKey.values()].some((it) => {
              const nm = JSON.stringify(it.author || "").toLowerCase();
              return nm.indexOf(f.v) >= 0 && it.citeKey && low.indexOf("@" + it.citeKey.toLowerCase()) >= 0;
            });
          if (!auOk) ok = false;
        } else if (f.k === "has" && f.v === "formula" && !/\$\$|\$[^$\n]+\$/.test(md)) ok = false;
        if (!ok) break;
      }
      if (!ok) continue;
      for (const t of terms) {
        if (hay.indexOf(t) < 0) { ok = false; break; }
      }
      if (!ok) continue;

      let line = 1;
      let snippet = md.slice(0, 140).replace(/\s+/g, " ");
      if (terms.length) {
        const idx = low.indexOf(terms[0]);
        if (idx >= 0) {
          line = md.slice(0, idx).split(/\r?\n/).length;
          const a = Math.max(0, idx - 40);
          snippet = md.slice(a, idx + 100).replace(/\s+/g, " ");
        }
      }
      hits.push({ path: normPath(doc.path), title: title || doc.path, line, snippet, tags: meta.tags || [], verify: meta.verify || "" });
    }
    return hits;
  }

  function backlinksOf(docs, targetPath, targetTitle) {
    const tp = normPath(targetPath);
    const stem = tp.split("/").pop().replace(/\.md$/i, "").toLowerCase();
    const tName = trim(targetTitle).toLowerCase();
    const out = [];
    const wikiRe = /\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g;
    for (const doc of Array.isArray(docs) ? docs : []) {
      const dp = normPath(doc && doc.path);
      if (!dp || dp === tp) continue;
      const md = str(doc && doc.md);
      let m;
      wikiRe.lastIndex = 0;
      while ((m = wikiRe.exec(md))) {
        const raw = trim(m[1]).toLowerCase();
        if (raw === tName || raw === stem || normPath(raw) === tp.toLowerCase()) {
          const a = Math.max(0, m.index - 32);
          const excerpt = md.slice(a, m.index + m[0].length + 48).replace(/\s+/g, " ").trim();
          out.push({ path: dp, title: doc.title || dp, excerpt });
          break;
        }
      }
    }
    return out;
  }

  /* ── Line Diff (LCS) ── */
  function lineDiff(before, after) {
    const a = str(before).replace(/\r\n?/g, "\n").split("\n");
    const b = str(after).replace(/\r\n?/g, "\n").split("\n");
    const n = a.length;
    const m = b.length;
    if (n * m > 400000) {
      // Large-file fast fallback: simple prefix/suffix trim
      let p = 0;
      while (p < n && p < m && a[p] === b[p]) p++;
      let s = 0;
      while (s < n - p && s < m - p && a[n - 1 - s] === b[m - 1 - s]) s++;
      const rows = [];
      for (let i = 0; i < p; i++) rows.push({ kind: "eq", text: a[i] });
      for (let i = p; i < n - s; i++) rows.push({ kind: "del", text: a[i] });
      for (let i = p; i < m - s; i++) rows.push({ kind: "add", text: b[i] });
      for (let i = n - s; i < n; i++) rows.push({ kind: "eq", text: a[i] });
      return rows;
    }
    const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    const out = [];
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (a[i] === b[j]) { out.push({ kind: "eq", text: a[i] }); i++; j++; }
      else if (dp[i + 1][j] >= dp[i][j + 1]) { out.push({ kind: "del", text: a[i] }); i++; }
      else { out.push({ kind: "add", text: b[j] }); j++; }
    }
    while (i < n) out.push({ kind: "del", text: a[i++] });
    while (j < m) out.push({ kind: "add", text: b[j++] });
    return out;
  }

  /* ── Academic Slide Deck Templates ── */
  const ACADEMIC_DECK_TEMPLATES = [
    {
      id: "seminar",
      label: "组会汇报",
      minutes: 15,
      brief: { mode: "slides", minutes: 15, style: "editorial", extra: "突出研究动机、核心方法改动、关键实验对比与下一步计划。" },
    },
    {
      id: "defense",
      label: "开题/答辩",
      minutes: 25,
      brief: { mode: "slides", minutes: 25, style: "editorial", extra: "覆盖课题背景、文献综述、技术路线、创新点、可行性/进度与结论。" },
    },
    {
      id: "lecture",
      label: "课程讲义",
      minutes: 45,
      brief: { mode: "both", minutes: 45, style: "minimal", extra: "循序渐进：定义、直觉例子、定理推导、典型例题与课堂思考题。" },
    },
    {
      id: "conference",
      label: "顶会演讲",
      minutes: 10,
      brief: { mode: "both", minutes: 10, style: "kinetic", extra: "高密度节奏：痛点 -> 核心洞察 -> 1-2 个主结果图 -> 局限与启示。" },
    },
  ];

  /* ── External Agent / MCP Task Briefs ── */
  function buildMcpTaskBrief(kind, ctx) {
    const c = ctx || {};
    const topic = trim(c.topic || c.title || "当前研究课题");
    const root = trim(c.root || "");
    const header = "请通过 MTNode 的 `mtnode_research` MCP 工具协同完成以下任务" + (root ? "（研究目录：" + root + "）" : "") + "：\n\n";
    if (kind === "remotion-video") {
      return (
        header +
        "任务：为「" + topic + "」制作定制 Remotion 讲解视频。\n" +
        "步骤：\n" +
        "1. 先调用 `mtnode_research({ action: \"status\" })`、`list_notes` 与 `get_slide_deck` 读取课题内容。\n" +
        "2. 用你最擅长的 React / Remotion / Three.js 设计任意自定义分镜工程（`files: { \"Composition.tsx\": \"...\", ... }`，导出 `Main` 与 `inputs` 契约，仅 import react/react-dom/remotion/three/@remotion/three/@react-three/fiber 或相对路径）。\n" +
        "3. 调用 `mtnode_research({ action: \"render_remotion_video\", files: { ... }, width: 1920, height: 1080, fps: 30, durationSeconds: 60 })` 直接使用 MTNode 本地 Remotion 渲染器导出 MP4。\n" +
        "4. 将最终成片路径和分镜摘要返回给我。"
      );
    }
    if (kind === "matrix") {
      return (
        header +
        "任务：基于文献库与笔记提取「" + topic + "」的文献对比矩阵。\n" +
        "步骤：\n" +
        "1. 调用 `mtnode_research({ action: \"list_library\" })` 和 `get_matrix`。\n" +
        "2. 对每篇文献补全列：研究问题、方法、数据/样本、核心结论、局限性、启示/关联（找不到原文则标注“待查全文”）。\n" +
        "3. 调用 `mtnode_research({ action: \"upsert_matrix\", matrix: ... })` 写回 MTNode。"
      );
    }
    if (kind === "verify") {
      return (
        header +
        "任务：对「" + topic + "」执行证据与引用核验。\n" +
        "步骤：\n" +
        "1. 调用 `mtnode_research({ action: \"audit_evidence\" })` 获取无证据论断、冲突与缺失引用。\n" +
        "2. 使用 `lookup_doi` / `search_academic` 核实关键文献元数据并补入文献库（`add_literature`）。\n" +
        "3. 对已核实论断在笔记中补上来源引用 `[@key]` 并通过 `write_note` 保存（自动写入 `changes.jsonl`）。"
      );
    }
    if (kind === "defense-slides") {
      return (
        header +
        "任务：为「" + topic + "」编写高质量答辩/汇报演示脚本。\n" +
        "步骤：\n" +
        "1. 读取核心笔记与 `audit_evidence` 结果。\n" +
        "2. 编排结构化 Markdown 演示脚本（含 `## ` 标题、要点、公式与 `<!-- note: 讲者备注 -->`）。\n" +
        "3. 调用 `mtnode_research({ action: \"save_slide_script\", slug: \"defense\", script: \"...\" })` 并可按需 `export_slides`。"
      );
    }
    return (
      header +
      "任务：围绕「" + topic + "」做系统文献综述。\n" +
      "步骤：\n" +
      "1. 调用 `mtnode_research({ action: \"status\" })` 与 `search_academic` 检索 OpenAlex / Crossref / arXiv / PubMed。\n" +
      "2. 用 `add_literature` 批量去重入库并补全摘要与 DOI。\n" +
      "3. 用 `upsert_matrix` 建立对比矩阵，用 `write_note` 产出综述草稿（所有引用使用 `[@citeKey]`）。"
    );
  }

  return {
    DEFAULT_MATRIX_COLS,
    ACADEMIC_DECK_TEMPLATES,
    auditVault,
    normalizeMatrix,
    matrixFromVault,
    matrixToMarkdown,
    matrixToCsv,
    extractCards,
    sm2Review,
    dueCards,
    cardsToAnkiTsv,
    cardsToQuizMarkdown,
    searchVault,
    backlinksOf,
    lineDiff,
    buildMcpTaskBrief,
  };
});
