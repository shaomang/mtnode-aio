/* renderer/app-research-academic-ui.js — Thin, persistent, zero-LLM-pipeline Academic Workbench UI.
 *
 * Strictly MCP-First: provides deterministic local primitives (evidence audit, synthesis matrix,
 * SM-2 flashcards, GB/T 7714 / APA / IEEE / MLA / Chicago citations, BibTeX/RIS/CNKI import,
 * zero-dep LaTeX/Word/PDF/MD export, fielded vault search, version diff) and one-click task briefs
 * to hand off AI-heavy work (lit review, matrix filling, verification, custom Remotion TSX videos)
 * to external Agents via `mtnode_research` MCP.
 *
 * Persistent rule (AGENTS.md): dialogs with inputs/settings NEVER close on backdrop click;
 * only via ✕ button or Esc.
 */
(function () {
  "use strict";

  const MATRIX_REL = "research/matrix.json";
  const CARDS_REL = "research/flashcards.json";
  let openMask = null;
  let openEsc = null;
  let activeTab = "audit";
  let searchKeyWired = false;

  const R = () => window.MTResearch || null;
  const RS = () => (window.MTResearchState || (R() && R().state) || {});
  const C = () => window.MTResearchCore || null;
  const Cite = () => window.MTResearchCite || null;
  const Acad = () => window.MTResearchAcademic || null;
  const api = () => window.api || {};
  const t = (s) => (R() && typeof R().t === "function" ? R().t(s) : s);
  const el = (tag, cls, txt) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (txt != null) n.textContent = String(txt);
    return n;
  };
  const toastSafe = (msg, kind) => {
    try {
      if (R() && typeof R().toast === "function") R().toast(msg, kind);
      else if (typeof toast === "function") toast(msg, kind);
    } catch (_) {}
  };
  const joinP = (a, b) => {
    if (R() && typeof R().joinP === "function") return R().joinP(a, b);
    return String(a || "").replace(/[\\/]+$/, "") + "/" + String(b || "").replace(/^[\\/]+/, "");
  };
  const copyText = async (txt) => {
    const s = String(txt == null ? "" : txt);
    try {
      if (typeof appClipboardCopy === "function") return await appClipboardCopy(s);
      if (typeof appClipboardWrite === "function") return await appClipboardWrite(s);
    } catch (_) {}
    return false;
  };
  async function readJson(rel, fallback) {
    const root = RS().root;
    if (!root || typeof api().fileReadText !== "function") return fallback;
    try {
      const r = await api().fileReadText(joinP(root, rel));
      if (!r || !r.exists || !r.content) return fallback;
      return JSON.parse(r.content);
    } catch (_) {
      return fallback;
    }
  }
  async function writeTextInRoot(rel, content, logKind) {
    const root = RS().root;
    if (!root) throw new Error(t("请先打开已初始化的研究目录"));
    const abs = joinP(root, rel);
    const parent = abs.replace(/[\\/][^\\/]+$/, "");
    try {
      if (typeof api().fileMkdir === "function") await api().fileMkdir(parent);
    } catch (_) {}
    let before = "";
    try {
      const prev = await api().fileReadText(abs);
      if (prev && prev.exists) before = String(prev.content || "");
    } catch (_) {}
    await api().fileWriteText(abs, String(content == null ? "" : content));
    if (logKind && R() && typeof R().logChange === "function") {
      try {
        await R().logChange(logKind, rel, before, String(content == null ? "" : content));
      } catch (_) {}
    }
    return abs;
  }

  /* ── Persistent Modal Shell ── */
  function closeModal() {
    if (openEsc) document.removeEventListener("keydown", openEsc, true);
    openEsc = null;
    if (openMask) openMask.remove();
    openMask = null;
  }
  function createModal(title, small) {
    closeModal();
    const mask = el("div", "rs-acad-mask");
    const dlg = el("div", "rs-acad-dlg" + (small ? " sm" : ""));
    const head = el("div", "rs-acad-head");
    head.appendChild(el("b", "", title));
    head.appendChild(el("span", "rs-grow", ""));
    const closeBtn = el("button", "rs-btn", "✕");
    closeBtn.type = "button";
    closeBtn.title = t("关闭 (Esc)");
    closeBtn.onclick = closeModal;
    head.appendChild(closeBtn);
    dlg.appendChild(head);
    mask.appendChild(dlg);
    document.body.appendChild(mask);
    openMask = mask;
    openEsc = (ev) => {
      if (ev.key === "Escape") {
        ev.stopPropagation();
        closeModal();
      }
    };
    document.addEventListener("keydown", openEsc, true);
    return { mask, dlg, head, close: closeModal };
  }

  /* ── Academic Workbench Tabs ── */
  function open(tab) {
    activeTab = tab || activeTab || "audit";
    if (!RS().root) {
      toastSafe(t("请先打开或初始化一个研究画布"), "warn");
      return;
    }
    const { dlg } = createModal("🎓 " + t("学术台 · 确定性内核 + MCP 协同"), false);
    const tabsEl = el("div", "rs-acad-tabs");
    const bodyEl = el("div", "rs-acad-body");
    dlg.appendChild(tabsEl);
    dlg.appendChild(bodyEl);

    const tabs = [
      ["audit", t("证据体检")],
      ["matrix", t("文献矩阵")],
      ["cards", t("记忆卡片")],
      ["export", t("学术导出")],
      ["search", t("全文检索")],
      ["mcp", t("外部 Agent / MCP")],
    ];
    const renderTabs = () => {
      tabsEl.innerHTML = "";
      for (const [id, label] of tabs) {
        const b = el("button", "rs-acad-tab" + (activeTab === id ? " on" : ""), label);
        b.type = "button";
        b.onclick = () => {
          activeTab = id;
          renderTabs();
          void renderTab(bodyEl, id);
        };
        tabsEl.appendChild(b);
      }
    };
    renderTabs();
    void renderTab(bodyEl, activeTab);
  }

  async function renderTab(body, id) {
    body.innerHTML = "";
    if (id === "audit") return renderAudit(body);
    if (id === "matrix") return renderMatrix(body);
    if (id === "cards") return renderCards(body);
    if (id === "export") return renderExport(body);
    if (id === "search") return renderSearch(body);
    if (id === "mcp") return renderMcp(body);
  }

  function renderAudit(body) {
    const A = Acad();
    if (!A) {
      body.appendChild(el("div", "rs-acad-muted", t("学术内核未加载（research-academic.js）")));
      return;
    }
    const graph = RS().graph || (C() && C().buildGraph ? C().buildGraph(RS().notes || [], RS().lib || []) : { nodes: [], edges: [] });
    const rep = A.auditVault(graph, RS().notes || [], RS().lib || []);
    const s = rep.summary;

    const top = el("div", "rs-acad-row");
    for (const [k, v] of [
      [t("笔记"), s.notes],
      [t("文献"), s.papers],
      [t("论断"), s.claims],
      [t("核验覆盖率"), s.verifyCoveragePct + "%"],
      [t("反驳冲突"), s.contradictions],
      [t("无支撑论断"), s.ungroundedClaims],
      [t("缺失引用"), s.missingCitations],
      [t("悬空双链"), s.danglingLinks],
      [t("孤立笔记"), s.orphans],
    ]) {
      const chip = el("span", "rs-acad-badge" + (k === t("反驳冲突") && v > 0 ? " warn" : k === t("核验覆盖率") && s.verifyCoveragePct >= 80 ? " ok" : ""), k + ": " + v);
      top.appendChild(chip);
    }
    const cpBtn = el("button", "rs-btn primary", t("复制核验任务给外部 Agent"));
    cpBtn.onclick = async () => {
      const brief = A.buildMcpTaskBrief("verify", { root: RS().root, title: (RS().meta && RS().meta.title) || "" });
      await copyText(brief);
      toastSafe(t("已复制核验任务单，请粘贴到外部 Agent（Claude Code / Codex / Cursor 等）"));
    };
    top.appendChild(cpBtn);
    body.appendChild(top);

    const section = (title, items, fmt) => {
      const card = el("div", "rs-acad-card");
      card.appendChild(el("b", "", title + " (" + items.length + ")"));
      if (!items.length) {
        card.appendChild(el("div", "rs-acad-muted", t("暂无问题")));
      } else {
        for (const it of items.slice(0, 30)) {
          const row = el("div", "rs-acad-row");
          row.style.marginBottom = "4px";
          row.appendChild(el("span", "", fmt(it)));
          if (it.path && R() && typeof R().openNote === "function") {
            const go = el("button", "rs-tool", t("打开"));
            go.onclick = () => {
              closeModal();
              void R().openNote(it.path, { line: it.line || 1 });
            };
            row.appendChild(go);
          }
          card.appendChild(row);
        }
      }
      body.appendChild(card);
    };

    section(t("冲突 / 反驳"), rep.contradictions, (x) => x.fromLabel + " ⇢ " + x.toLabel);
    section(t("缺少引用支撑的论断"), rep.ungroundedClaims, (x) => "[" + x.verify + "] " + x.label + (x.path ? " (" + x.path + ")" : ""));
    section(t("正文引用但未入库的 citeKey"), rep.topMissingCitations, (x) => "@" + x.key + " × " + x.count);
    section(t("高频被引文献（本地入度）"), rep.topCitedPapers, (x) => "@" + x.citeKey + " · " + x.label + " (" + x.inDegree + ")");
    section(t("悬空双链"), rep.danglingLinks, (x) => "[[" + x.label + "]]");
    section(t("孤立笔记"), rep.orphans, (x) => x.label + " (" + x.path + ")");
  }

  async function renderMatrix(body) {
    const A = Acad();
    if (!A) return;
    const saved = await readJson(MATRIX_REL, null);
    let mat = A.normalizeMatrix(saved || A.matrixFromVault(RS().lib || []));

    const draw = () => {
      body.innerHTML = "";
      const bar = el("div", "rs-acad-row");
      const syncBtn = el("button", "rs-btn", t("从文献库同步行"));
      syncBtn.onclick = () => {
        mat = A.matrixFromVault(RS().lib || [], mat);
        draw();
      };
      const addColBtn = el("button", "rs-btn", "＋ " + t("加列"));
      const colIn = el("input", "rs-acad-in");
      colIn.placeholder = t("新列名，如：评估指标");
      addColBtn.onclick = () => {
        const nm = String(colIn.value || "").trim();
        if (!nm || mat.columns.indexOf(nm) >= 0) return;
        mat.columns.push(nm);
        for (const r of mat.rows) r.cells[nm] = "";
        colIn.value = "";
        draw();
      };
      const saveBtn = el("button", "rs-btn primary", t("保存矩阵"));
      saveBtn.onclick = async () => {
        mat.updatedAt = Date.now();
        await writeTextInRoot(MATRIX_REL, JSON.stringify(mat, null, 2), t("更新文献矩阵"));
        toastSafe(t("已保存 ") + MATRIX_REL);
      };
      const mdBtn = el("button", "rs-btn", t("导出 MD"));
      mdBtn.onclick = async () => {
        const abs = await writeTextInRoot("exports/literature-matrix.md", A.matrixToMarkdown(mat));
        toastSafe(t("已导出：") + abs);
      };
      const csvBtn = el("button", "rs-btn", t("导出 CSV"));
      csvBtn.onclick = async () => {
        const abs = await writeTextInRoot("exports/literature-matrix.csv", A.matrixToCsv(mat));
        toastSafe(t("已导出：") + abs);
      };
      const mcpBtn = el("button", "rs-btn", t("复制填表任务给外部 Agent"));
      mcpBtn.onclick = async () => {
        await copyText(A.buildMcpTaskBrief("matrix", { root: RS().root, title: (RS().meta && RS().meta.title) || "" }));
        toastSafe(t("已复制矩阵填表任务单"));
      };
      bar.append(syncBtn, colIn, addColBtn, saveBtn, mdBtn, csvBtn, mcpBtn);
      body.appendChild(bar);

      if (!mat.rows.length) {
        body.appendChild(el("div", "rs-acad-muted", t("矩阵为空：先向文献库添加文献，或点击「从文献库同步行」。")));
        return;
      }
      const tbl = el("table", "rs-acad-table");
      const thead = el("thead");
      const hr = el("tr");
      hr.appendChild(el("th", "", t("文献")));
      hr.appendChild(el("th", "", t("年份")));
      for (const c of mat.columns) hr.appendChild(el("th", "", c));
      thead.appendChild(hr);
      tbl.appendChild(thead);

      const tbody = el("tbody");
      for (const row of mat.rows) {
        const tr = el("tr");
        tr.appendChild(el("td", "", (row.citeKey ? "@" + row.citeKey + "\n" : "") + (row.title || "")));
        tr.appendChild(el("td", "", row.year || ""));
        for (const c of mat.columns) {
          const td = el("td");
          const ta = el("textarea", "rs-acad-in");
          ta.rows = 2;
          ta.style.width = "100%";
          ta.style.minWidth = "130px";
          ta.value = String((row.cells && row.cells[c]) || "");
          ta.oninput = () => {
            row.cells[c] = ta.value;
          };
          td.appendChild(ta);
          tr.appendChild(td);
        }
        tbody.appendChild(tr);
      }
      tbl.appendChild(tbody);
      body.appendChild(tbl);
    };
    draw();
  }

  async function renderCards(body) {
    const A = Acad();
    if (!A) return;
    let cards = await readJson(CARDS_REL, []);
    if (!Array.isArray(cards)) cards = [];
    let reveal = false;

    const saveCards = async () => {
      await writeTextInRoot(CARDS_REL, JSON.stringify(cards, null, 2), t("更新记忆卡片"));
    };
    const draw = () => {
      body.innerHTML = "";
      const due = A.dueCards(cards);
      const bar = el("div", "rs-acad-row");
      bar.appendChild(el("span", "rs-acad-badge", t("总计 ") + cards.length + " · " + t("待复习 ") + due.length));
      const extBtn = el("button", "rs-btn primary", t("从笔记抽取卡片"));
      extBtn.onclick = async () => {
        const before = cards.length;
        cards = A.extractCards(RS().notes || [], cards);
        await saveCards();
        toastSafe(t("新增 ") + (cards.length - before) + t(" 张卡片"));
        draw();
      };
      const ankiBtn = el("button", "rs-btn", t("导出 Anki TSV"));
      ankiBtn.onclick = async () => {
        const abs = await writeTextInRoot("exports/flashcards-anki.tsv", A.cardsToAnkiTsv(cards));
        toastSafe(t("已导出：") + abs);
      };
      const quizBtn = el("button", "rs-btn", t("导出自测 MD"));
      quizBtn.onclick = async () => {
        const abs = await writeTextInRoot("exports/flashcards-quiz.md", A.cardsToQuizMarkdown(cards));
        toastSafe(t("已导出：") + abs);
      };
      bar.append(extBtn, ankiBtn, quizBtn);
      body.appendChild(bar);

      if (!due.length) {
        body.appendChild(el("div", "rs-acad-card", cards.length ? t("今日待复习已全部完成！") : t("暂无卡片：点击「从笔记抽取卡片」，会从 [!term] / [!theorem] / [!claim] / [!question] 自动抽取。")));
        return;
      }
      const cur = due[0];
      const box = el("div", "rs-acad-card");
      box.appendChild(el("div", "rs-acad-muted", (cur.tag || "") + (cur.path ? " · " + cur.path : "")));
      const front = el("div", "", cur.front);
      front.style.fontSize = "15px";
      front.style.fontWeight = "600";
      front.style.margin = "8px 0";
      box.appendChild(front);

      if (!reveal) {
        const showBtn = el("button", "rs-btn primary", t("显示答案"));
        showBtn.onclick = () => {
          reveal = true;
          draw();
        };
        box.appendChild(showBtn);
      } else {
        const back = el("pre", "rs-acad-pre", cur.back);
        box.appendChild(back);
        const rateRow = el("div", "rs-acad-row");
        rateRow.style.marginTop = "10px";
        for (const [q, label] of [
          [1, t("忘了 (1)")],
          [3, t("困难 (3)")],
          [4, t("一般 (4)")],
          [5, t("简单 (5)")],
        ]) {
          const rb = el("button", "rs-btn", label);
          rb.onclick = async () => {
            const updated = A.sm2Review(cur, q);
            const idx = cards.findIndex((x) => x.id === cur.id);
            if (idx >= 0) cards[idx] = updated;
            await saveCards();
            reveal = false;
            draw();
          };
          rateRow.appendChild(rb);
        }
        box.appendChild(rateRow);
      }
      body.appendChild(box);
    };
    draw();
  }

  function renderExport(body) {
    const Ct = Cite();
    if (!Ct) {
      body.appendChild(el("div", "rs-acad-muted", t("引用内核未加载（research-cite.js）")));
      return;
    }
    const row = el("div", "rs-acad-row");
    const scopeSel = el("select", "rs-acad-sel");
    scopeSel.appendChild(new Option(t("当前笔记"), "cur"));
    scopeSel.appendChild(new Option(t("全部核心笔记合并"), "all"));
    const styleSel = el("select", "rs-acad-sel");
    for (const s of Ct.STYLES) styleSel.appendChild(new Option(s.label, s.id));
    const texTplSel = el("select", "rs-acad-sel");
    texTplSel.appendChild(new Option("LaTeX · ctexart + GB/T 7714", "ctex-gbt7714"));
    texTplSel.appendChild(new Option("LaTeX · IEEEtran", "ieee"));
    texTplSel.appendChild(new Option("LaTeX · article + natbib", "generic"));
    row.append(el("span", "", t("范围：")), scopeSel, el("span", "", t("引文格式：")), styleSel, el("span", "", t("LaTeX 模板：")), texTplSel);
    body.appendChild(row);

    const getSource = () => {
      if (scopeSel.value === "cur" && RS().curPath) {
        return { title: RS().curPath.split("/").pop().replace(/\.md$/i, ""), md: RS().md || "" };
      }
      const notes = (RS().notes || []).filter((n) => !n.meta || !n.meta.derived);
      const md = notes.map((n) => String(n.md || "").replace(/^\uFEFF?---[\s\S]*?---\s*/, "")).join("\n\n---\n\n");
      return { title: (RS().meta && RS().meta.title) || "research-export", md };
    };
    const safeName = (s) => String(s || "export").replace(/[\\/:*?"<>|\s]+/g, "-").slice(0, 48) || "export";

    const outMsg = el("div", "rs-acad-muted", "");
    const btns = el("div", "rs-acad-row");
    const addExp = (label, fn) => {
      const b = el("button", "rs-btn", label);
      b.onclick = async () => {
        try {
          const msg = await fn();
          outMsg.textContent = msg;
          toastSafe(msg);
        } catch (e) {
          outMsg.textContent = String((e && e.message) || e);
          toastSafe(outMsg.textContent, "err");
        }
      };
      btns.appendChild(b);
    };
    addExp(t("导出 PDF"), async () => {
      const src = getSource();
      const md = Ct.compileToPrintableMd(src.md, RS().lib || [], { title: src.title, style: styleSel.value });
      const outPath = joinP(RS().root, "exports/" + safeName(src.title) + ".pdf");
      if (typeof api().fileWritePdf !== "function") throw new Error(t("当前环境不支持 fileWritePdf"));
      const r = await api().fileWritePdf({ outPath, content: md, title: src.title, pageNumbers: true });
      if (!r || !r.ok) throw new Error((r && r.error) || t("PDF 导出失败"));
      return t("已导出 PDF：") + (r.path || outPath);
    });
    addExp(t("导出 LaTeX + .bib"), async () => {
      const src = getSource();
      const built = Ct.compileToLatex(src.md, RS().lib || [], { title: src.title, template: texTplSel.value });
      const base = safeName(src.title);
      const pTex = await writeTextInRoot("exports/" + base + ".tex", built.tex);
      const pBib = await writeTextInRoot("exports/references.bib", built.bib);
      return t("已导出 LaTeX：") + pTex + " · " + pBib;
    });
    addExp(t("导出 Word (.doc/HTML)"), async () => {
      const src = getSource();
      const html = Ct.compileToAcademicHtml(src.md, RS().lib || [], { title: src.title, style: styleSel.value });
      const abs = await writeTextInRoot("exports/" + safeName(src.title) + ".doc", html);
      return t("已导出 Word 兼容稿：") + abs;
    });
    addExp(t("导出引文展开 MD"), async () => {
      const src = getSource();
      const md = Ct.compileToPrintableMd(src.md, RS().lib || [], { title: src.title, style: styleSel.value });
      const abs = await writeTextInRoot("exports/" + safeName(src.title) + ".resolved.md", md);
      return t("已导出 Markdown：") + abs;
    });
    addExp(t("导出 BibTeX"), async () => {
      const bib = C() && C().cslToBibtex ? (RS().lib || []).map((it) => C().cslToBibtex(it)).join("\n\n") : "";
      const abs = await writeTextInRoot("exports/library.bib", bib);
      return t("已导出 BibTeX：") + abs;
    });
    addExp(t("导出 RIS"), async () => {
      const ris = Ct.cslToRis(RS().lib || []);
      const abs = await writeTextInRoot("exports/library.ris", ris);
      return t("已导出 RIS：") + abs;
    });
    body.appendChild(btns);
    body.appendChild(outMsg);
    body.appendChild(
      el(
        "div",
        "rs-acad-card rs-acad-muted",
        t("全部导出均为零依赖确定性转换（不内置 TeX 编译器 / Pandoc）。如需把 .tex 编译为期刊排版 PDF，可用外部 Tectonic / Typst / Pandoc，或让外部 Agent 通过 MCP 接管。"),
      ),
    );
  }

  function renderSearch(body) {
    const A = Acad();
    if (!A) return;
    const bar = el("div", "rs-acad-row");
    const inp = el("input", "rs-acad-in");
    inp.style.flex = "1 1 auto";
    inp.placeholder = t("输入关键词或字段过滤：kind:claim verify:unverified tag:方法 author:Vaswani year:2023 cite:key has:formula");
    const go = el("button", "rs-btn primary", t("检索"));
    bar.append(inp, go);
    body.appendChild(bar);
    const out = el("div", "");
    body.appendChild(out);
    const run = () => {
      out.innerHTML = "";
      const hits = A.searchVault(RS().notes || [], RS().lib || [], inp.value);
      out.appendChild(el("div", "rs-acad-muted", t("命中 ") + hits.length + t(" 篇")));
      for (const h of hits.slice(0, 60)) {
        const card = el("div", "rs-acad-card");
        const top = el("div", "rs-acad-row");
        top.appendChild(el("b", "", h.title));
        top.appendChild(el("span", "rs-acad-muted", h.path + ":" + h.line));
        const b = el("button", "rs-tool", t("打开"));
        b.onclick = () => {
          closeModal();
          if (R() && typeof R().openNote === "function") void R().openNote(h.path, { line: h.line });
        };
        top.appendChild(b);
        card.appendChild(top);
        card.appendChild(el("div", "rs-acad-muted", h.snippet));
        out.appendChild(card);
      }
    };
    go.onclick = run;
    inp.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") run();
    });
    run();
    setTimeout(() => inp.focus(), 20);
  }

  function renderMcp(body) {
    const A = Acad();
    if (!A) return;
    body.appendChild(
      el(
        "div",
        "rs-acad-card",
        t("MTNode 遵循 MCP 优先架构：本地只保留轻量、确定性、可验证的学术底座，把文献深读、综述撰写、证据核验、自定义 Remotion 视频创作等快速迭代的 AI 能力全部交给外部 Agent 通过 `mtnode_research` MCP 工具执行。"),
      ),
    );
    const tasks = [
      ["lit-review", t("系统文献综述"), t("调用 OpenAlex/Crossref/arXiv/PubMed 检索入库、建矩阵、产出带引用综述")],
      ["matrix", t("文献对比矩阵提取"), t("批量读文献库并回填 research/matrix.json")],
      ["verify", t("证据与引用核验"), t("读取 audit_evidence，核实无证据论断与缺失 citeKey")],
      ["defense-slides", t("答辩/汇报演示脚本"), t("编排含讲者备注的 Markdown 脚本并写入 slides")],
      ["remotion-video", t("自定义 Remotion TSX 视频"), t("让外部 Agent 编写任意 Composition.tsx 工程树，直接调用 MTNode 本地 Remotion 渲染 MP4")],
    ];
    for (const [id, title, desc] of tasks) {
      const card = el("div", "rs-acad-card");
      const row = el("div", "rs-acad-row");
      row.appendChild(el("b", "", title));
      row.appendChild(el("span", "rs-grow", ""));
      const btn = el("button", "rs-btn primary", t("复制任务单"));
      btn.onclick = async () => {
        const text = A.buildMcpTaskBrief(id, { root: RS().root, title: (RS().meta && RS().meta.title) || "" });
        await copyText(text);
        toastSafe(t("已复制任务单：") + title);
      };
      row.appendChild(btn);
      card.appendChild(row);
      card.appendChild(el("div", "rs-acad-muted", desc));
      body.appendChild(card);
    }
    const info = el("div", "rs-acad-card");
    info.appendChild(el("b", "", "mtnode_research MCP 常用入口"));
    info.appendChild(
      el(
        "pre",
        "rs-acad-pre",
        [
          "工具: mtnode_research (33 actions: status/list_notes/read_note/write_note/search_vault/list_library/add_literature/import_bibliography/format_citations/search_academic/audit_evidence/get_matrix/upsert_matrix/get_flashcards/upsert_flashcards/parse_document/export_document/save_slide_script/export_slides/remotion_status/render_remotion_video ...)",
          "只读资源: mtnode://research/overview | mtnode://research/library | mtnode://research/audit",
          "提示词模板: research_lit_review | research_remotion_video",
        ].join("\n"),
      ),
    );
    body.appendChild(info);
  }

  /* ── Literature Panel Enhancements ── */
  function openSearchImportModal() {
    const Ct = Cite();
    const { dlg } = createModal("🔍 " + t("学术检索与书目导入"), true);
    const tabs = el("div", "rs-acad-tabs");
    const body = el("div", "rs-acad-body");
    dlg.appendChild(tabs);
    dlg.appendChild(body);
    let mode = "search";
    const paint = () => {
      tabs.innerHTML = "";
      for (const [id, label] of [
        ["search", t("多源检索 / DOI")],
        ["import", t("粘贴/导入 BibTeX · RIS · CNKI · CSL")],
      ]) {
        const b = el("button", "rs-acad-tab" + (mode === id ? " on" : ""), label);
        b.onclick = () => {
          mode = id;
          paint();
        };
        tabs.appendChild(b);
      }
      body.innerHTML = "";
      if (mode === "search") {
        const row = el("div", "rs-acad-row");
        const srcSel = el("select", "rs-acad-sel");
        for (const [v, l] of [
          ["doi", "DOI"],
          ["openalex", "OpenAlex"],
          ["crossref", "Crossref"],
          ["arxiv", "arXiv"],
          ["pubmed", "PubMed"],
          ["s2", "Semantic Scholar"],
        ]) srcSel.appendChild(new Option(l, v));
        const qIn = el("input", "rs-acad-in");
        qIn.style.flex = "1 1 auto";
        qIn.placeholder = t("输入 DOI 或检索关键词…");
        const go = el("button", "rs-btn primary", t("检索"));
        row.append(srcSel, qIn, go);
        body.appendChild(row);
        const resEl = el("div", "");
        body.appendChild(resEl);
        const run = async () => {
          const q = String(qIn.value || "").trim();
          if (!q) return;
          resEl.innerHTML = "";
          resEl.appendChild(el("div", "rs-acad-muted", t("检索中…")));
          try {
            let items = [];
            const r = R();
            if (srcSel.value === "doi") {
              const one = await r.litLookupDoi(q);
              if (one) items = [one];
            } else if (srcSel.value === "openalex") items = await r.litSearchOpenAlex(q, 10);
            else if (srcSel.value === "crossref") items = await r.litSearchCrossref(q, 10);
            else if (srcSel.value === "arxiv") items = await r.litSearchArxiv(q, 10);
            else if (srcSel.value === "pubmed") items = await r.litSearchPubMed(q, 10);
            else if (srcSel.value === "s2") items = await r.litSearchS2(q, 10);
            resEl.innerHTML = "";
            if (!items.length) return resEl.appendChild(el("div", "rs-acad-muted", t("未找到匹配文献")));
            for (const it of items) {
              const card = el("div", "rs-acad-card");
              const top = el("div", "rs-acad-row");
              top.appendChild(el("b", "", it.title || it.DOI || "(untitled)"));
              const add = el("button", "rs-btn primary", t("入库"));
              add.onclick = async () => {
                if (Ct) {
                  const m = Ct.mergeLibrary(RS().lib || [], [it]);
                  await R().saveLibrary(m.library, t("添加文献"));
                  toastSafe(m.added ? t("已入库") : t("已合并重复文献元数据"));
                } else {
                  await R().addToLib([it], srcSel.value);
                }
                R().renderLit();
                add.disabled = true;
                add.textContent = t("已入库");
              };
              top.appendChild(add);
              card.appendChild(top);
              const meta = [
                (it.author || []).slice(0, 3).map((a) => a.family).filter(Boolean).join(", "),
                it.containerTitle,
                it.issued && it.issued["date-parts"] && it.issued["date-parts"][0] ? it.issued["date-parts"][0][0] : "",
                it.citationCount != null ? t("被引 ") + it.citationCount : "",
              ].filter(Boolean).join(" · ");
              card.appendChild(el("div", "rs-acad-muted", meta));
              resEl.appendChild(card);
            }
          } catch (e) {
            resEl.innerHTML = "";
            resEl.appendChild(el("div", "rs-acad-muted", String((e && e.message) || e)));
          }
        };
        go.onclick = () => void run();
        qIn.addEventListener("keydown", (ev) => {
          if (ev.key === "Enter") void run();
        });
      } else {
        const ta = el("textarea", "rs-acad-ta");
        ta.rows = 10;
        ta.placeholder = t("粘贴 BibTeX / RIS / EndNote / 知网(CNKI) / CSL-JSON 文本…");
        body.appendChild(ta);
        const row = el("div", "rs-acad-row");
        const impBtn = el("button", "rs-btn primary", t("解析并去重入库"));
        const msg = el("span", "rs-acad-muted", "");
        impBtn.onclick = async () => {
          if (!Ct) return;
          const parsed = Ct.parseAnyBibliography(ta.value);
          if (!parsed.items.length) {
            msg.textContent = t("未解析出文献条目（格式：") + parsed.format + "）";
            return;
          }
          const merged = Ct.mergeLibrary(RS().lib || [], parsed.items);
          await R().saveLibrary(merged.library, t("导入文献"));
          R().renderLit();
          msg.textContent = t("已识别 ") + parsed.format + t(" · 新增 ") + merged.added + t(" · 合并 ") + merged.merged;
          toastSafe(msg.textContent);
        };
        row.append(impBtn, msg);
        body.appendChild(row);
      }
    };
    paint();
  }

  function openCiteExportModal() {
    const Ct = Cite();
    if (!Ct) return;
    const { dlg } = createModal("📋 " + t("引文格式化与书目导出"), true);
    const body = el("div", "rs-acad-body");
    dlg.appendChild(body);
    const row = el("div", "rs-acad-row");
    const sel = el("select", "rs-acad-sel");
    for (const s of Ct.STYLES) sel.appendChild(new Option(s.label, s.id));
    const cp = el("button", "rs-btn primary", t("复制全部引文"));
    const cpBib = el("button", "rs-btn", t("复制 BibTeX"));
    const cpRis = el("button", "rs-btn", t("复制 RIS"));
    row.append(sel, cp, cpBib, cpRis);
    body.appendChild(row);
    const pre = el("pre", "rs-acad-pre");
    pre.style.maxHeight = "55vh";
    body.appendChild(pre);
    const paint = () => {
      pre.textContent = Ct.formatBibliography(RS().lib || [], sel.value).join("\n\n") || t("文献库为空");
    };
    sel.onchange = paint;
    cp.onclick = async () => {
      await copyText(pre.textContent);
      toastSafe(t("已复制引文列表"));
    };
    cpBib.onclick = async () => {
      const bib = C() && C().cslToBibtex ? (RS().lib || []).map((it) => C().cslToBibtex(it)).join("\n\n") : "";
      await copyText(bib);
      toastSafe(t("已复制 BibTeX"));
    };
    cpRis.onclick = async () => {
      await copyText(Ct.cslToRis(RS().lib || []));
      toastSafe(t("已复制 RIS"));
    };
    paint();
  }

  function openLitMetaEditor(it) {
    const key = it.citeKey || it.id;
    const { dlg } = createModal(t("编辑文献元数据 · @") + key, true);
    const body = el("div", "rs-acad-body");
    dlg.appendChild(body);
    const stSel = el("select", "rs-acad-sel");
    for (const [v, l] of [
      ["unread", t("未读")],
      ["reading", t("在读")],
      ["skimmed", t("已略读")],
      ["read", t("已精读")],
    ]) {
      const o = new Option(l, v);
      if ((it.readStatus || "unread") === v) o.selected = true;
      stSel.appendChild(o);
    }
    const rateSel = el("select", "rs-acad-sel");
    for (let i = 0; i <= 5; i++) {
      const o = new Option(i ? "★".repeat(i) : t("未评分"), String(i));
      if (Number(it.rating || 0) === i) o.selected = true;
      rateSel.appendChild(o);
    }
    const tagsIn = el("input", "rs-acad-in");
    tagsIn.style.flex = "1 1 auto";
    tagsIn.placeholder = t("标签，逗号分隔");
    tagsIn.value = (Array.isArray(it.tags) ? it.tags : []).join(", ");
    const noteTa = el("textarea", "rs-acad-ta");
    noteTa.rows = 6;
    noteTa.placeholder = t("阅读笔记 / 关键发现…");
    noteTa.value = String(it.userNote || "");
    const r1 = el("div", "rs-acad-row");
    r1.append(el("span", "", t("状态：")), stSel, el("span", "", t("评分：")), rateSel);
    const r2 = el("div", "rs-acad-row");
    r2.append(el("span", "", t("标签：")), tagsIn);
    const save = el("button", "rs-btn primary", t("保存"));
    save.onclick = async () => {
      const next = (RS().lib || []).map((x) => {
        if ((x.citeKey || x.id) !== key) return x;
        return Object.assign({}, x, {
          readStatus: stSel.value,
          rating: Number(rateSel.value) || 0,
          tags: tagsIn.value.split(/[,，]/).map((s) => s.trim()).filter(Boolean),
          userNote: noteTa.value,
        });
      });
      await R().saveLibrary(next, t("更新文献元数据"));
      R().renderLit();
      closeModal();
      toastSafe(t("已保存文献元数据"));
    };
    body.append(r1, r2, noteTa, save);
  }

  function decorateLitPanel(host, tools, list, lib) {
    if (!tools || tools.dataset.acadWired === "1") return;
    tools.dataset.acadWired = "1";
    const btnSearch = el("button", "rs-btn", "🔍 " + t("检索/导入"));
    btnSearch.onclick = openSearchImportModal;
    const btnCite = el("button", "rs-btn", "📋 " + t("引文/导出"));
    btnCite.onclick = openCiteExportModal;
    tools.append(btnSearch, btnCite);

    const items = list ? list.querySelectorAll(".rs-lit-item") : [];
    const STATUS_CN = { unread: t("未读"), reading: t("在读"), skimmed: t("略读"), read: t("精读") };
    (Array.isArray(lib) ? lib : []).forEach((it, idx) => {
      const row = items[idx];
      if (!row || !it) return;
      const badges = el("div", "rs-acad-badges");
      if (it.readStatus) badges.appendChild(el("span", "rs-acad-badge", STATUS_CN[it.readStatus] || it.readStatus));
      if (it.rating > 0) badges.appendChild(el("span", "rs-acad-badge ok", "★".repeat(Math.min(5, it.rating))));
      if (typeof it.citationCount === "number") badges.appendChild(el("span", "rs-acad-badge", t("被引 ") + it.citationCount));
      if (Array.isArray(it.tags)) {
        for (const tg of it.tags.slice(0, 3)) badges.appendChild(el("span", "rs-acad-badge", "#" + tg));
      }
      if (badges.children.length) row.insertBefore(badges, row.querySelector(".rs-lit-acts"));

      const acts = row.querySelector(".rs-lit-acts");
      if (acts) {
        const cp = el("button", "rs-tool", t("引文"));
        cp.title = t("复制 GB/T 7714 格式引文");
        cp.onclick = async () => {
          const Ct = Cite();
          const txt = Ct ? Ct.formatEntry(it, "gbt7714") : "@" + (it.citeKey || it.id);
          await copyText(txt);
          toastSafe(t("已复制引文"));
        };
        const ed = el("button", "rs-tool", t("标注"));
        ed.title = t("编辑阅读状态 / 评分 / 标签 / 笔记");
        ed.onclick = () => openLitMetaEditor(it);
        acts.append(cp, ed);
      }
    });
  }

  /* ── Persistent Version Diff Modal ── */
  async function openDiff(basePath, goldPaths, pool) {
    const A = Acad();
    if (!A || !RS().root) return;
    const peers = (Array.isArray(pool) ? pool : [])
      .map((m) => (typeof m === "string" ? m : m && m.path))
      .filter(Boolean);
    const { dlg } = createModal("⇄ " + t("版本差异对比"), false);
    const body = el("div", "rs-acad-body");
    dlg.appendChild(body);
    const selRow = el("div", "rs-acad-row");
    const leftSel = el("select", "rs-acad-sel");
    const rightSel = el("select", "rs-acad-sel");
    for (const p of peers) {
      leftSel.appendChild(new Option(p, p));
      rightSel.appendChild(new Option(p, p));
    }
    if (basePath) leftSel.value = basePath;
    const other = (goldPaths || []).find((p) => p !== basePath) || peers.find((p) => p !== basePath) || basePath;
    if (other) rightSel.value = other;
    selRow.append(el("span", "", t("基准：")), leftSel, el("span", "", "vs"), rightSel);
    body.appendChild(selRow);
    const diffBox = el("div", "rs-acad-diff");
    body.appendChild(diffBox);
    const render = async () => {
      const a = await R().readText(joinP(RS().root, leftSel.value));
      const b = await R().readText(joinP(RS().root, rightSel.value));
      const rows = A.lineDiff(a || "", b || "");
      diffBox.innerHTML = "";
      for (const r of rows.slice(0, 600)) {
        const line = el("div", "rs-acad-diff-line " + (r.kind === "add" ? "add" : r.kind === "del" ? "del" : ""), (r.kind === "add" ? "+ " : r.kind === "del" ? "- " : "  ") + r.text);
        diffBox.appendChild(line);
      }
    };
    leftSel.onchange = () => void render();
    rightSel.onchange = () => void render();
    void render();
  }

  /* ── Ctrl+Shift+F inside Research View ── */
  if (!searchKeyWired) {
    searchKeyWired = true;
    window.addEventListener(
      "keydown",
      (ev) => {
        if (!(ev.ctrlKey || ev.metaKey) || !ev.shiftKey || ev.altKey) return;
        if (String(ev.key || "").toLowerCase() !== "f") return;
        const pane = document.getElementById("researchPane");
        if (!pane || pane.style.display === "none") return;
        ev.preventDefault();
        ev.stopPropagation();
        open("search");
      },
      true,
    );
  }

  window.MTResearchAcademicUI = {
    open,
    close: closeModal,
    openSearch: () => open("search"),
    openDiff,
    decorateLitPanel,
  };
})();
