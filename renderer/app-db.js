"use strict";
/* ============ 数据库节点层（事实收纳 → 编译副本 → 工具查询） ============ */

/* 确定性哈希（FNV-1a 32bit）：文件内容指纹，供索引去重与变更比对 */
function dbHash(s) {
  let h = 0x811c9dc5;
  const str = String(s == null ? "" : s);
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16);
}

/* 可作文本索引的扩展名（二进制/音视频一律不读） */
const DB_TEXT_EXT = new Set([
  "txt", "md", "markdown", "yaml", "yml", "json", "csv", "tsv", "log",
  "xml", "html", "htm", "css", "js", "ts", "py", "mjs", "cjs", "jsonc",
  "toml", "ini", "sql", "sh", "bat", "ps1",
]);
function dbTextishFile(name) {
  const s = String(name || "");
  const i = s.lastIndexOf(".");
  if (i <= 0 || i === s.length - 1) return false;
  return DB_TEXT_EXT.has(s.slice(i + 1).toLowerCase());
}

/* 收集数据库节点的候选记录（内部信息节点 + 子文件夹文本文件）：
   返回带内容哈希的完整记录数组。编译与「检查更新」共用。 */
async function collectDbRecords(node) {
  const records = [];
  /* 1. 内部信息节点（文本内容 / 目标 / 说明） */
  const kids = superChildrenOf(node.id).filter((c) => !isSuperIoNode(c));
  for (const c of kids) {
    if (c.kind === "input_text") {
      const content = String(
        (c.batch && Array.isArray(c.entries) && c.entries.length
          ? c.entries.map((e) => (e && e.content) || "").join("\n")
          : c.text) || "",
      ).trim();
      if (content) {
        records.push({
          id: "rec_" + c.id,
          source: "node:" + c.id,
          kind: "fact",
          title: c.title || "",
          content,
          file: "",
          size: content.length,
          mtime: 0,
          hash: dbHash(content),
        });
      }
    } else {
      const desc = [c.title, c.goal, c.note, c.prompt]
        .filter((x) => typeof x === "string" && x.trim())
        .join(" ")
        .trim();
      if (desc) {
        records.push({
          id: "rec_" + c.id,
          source: "node:" + c.id,
          kind: "meta",
          title: c.title || "",
          content: desc,
          file: "",
          size: desc.length,
          mtime: 0,
          hash: dbHash(desc),
        });
      }
    }
  }
  /* 2. 子文件夹文本文件 */
  const dir = dbNodeDir(node);
  if (dir) {
    const lr = await window.api.fileListDir(dir).catch(() => null);
    if (lr && lr.ok && Array.isArray(lr.list)) {
      for (const f of lr.list) {
        if (!f || !dbTextishFile(f.name)) continue;
        if (f.size > 512 * 1024) continue;
        const full = window.api.pathJoin(dir, f.rel);
        const rr = await window.api.fileReadText(full).catch(() => null);
        const content = rr && rr.ok && rr.exists ? String(rr.content || "") : "";
        records.push({
          id: "rec_f_" + dbHash(f.rel),
          source: "file:" + f.rel,
          kind: "file",
          title: f.name,
          content,
          file: f.rel,
          size: Number(f.size) || 0,
          mtime: Number(f.mtime) || 0,
          hash: dbHash(content || f.rel),
        });
      }
    }
  }
  /* 3. 去重：同 hash + 同 title 只留一条（信息节点优先于文件） */
  const seen = new Set();
  return records.filter((r) => {
    const k = (r.hash || "") + "|" + (r.title || "");
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
function dbNodeDir(node) {
  const ws = String(S.wf.workspace || "").trim();
  const sf = String(node && node.subFolder || "").trim();
  if (!ws || !sf) return "";
  return window.api.pathJoin(ws, sf);
}
/* 手动编译（唯一入口）：内容哈希增量 diff 由主进程 SQLite 完成；
   节点只保存轻量清单（无全文），大库不膨胀画布档案 */
async function compileDbSuper(node) {
  if (!node || node.kind !== "super" || !node.db) return;
  if (node._dbCompiling) return;
  node._dbCompiling = true;
  renderCanvas();
  try {
    const dir = dbNodeDir(node);
    const records = await collectDbRecords(node);
    if (!dir) {
      toast(
        I18n.t("未设置工作目录或子文件夹：文件记录无法入库（仅内部信息节点可编译）"),
        "warn",
      );
    }
    let changes = { added: 0, updated: 0, removed: 0, total: records.length };
    if (dir) {
      const r = await window.api.dbCompile(dir, records).catch(() => null);
      if (!r || !r.ok) throw new Error((r && r.error) || I18n.t("SQLite 编译失败"));
      changes = r;
    }
    /* 清单（无全文）：供副本展示与「检查更新」比对 */
    node.dbIndex = {
      compiledAt: Date.now(),
      folder: String(node.subFolder || "").trim(),
      count: changes.total,
      added: changes.added,
      updated: changes.updated,
      removed: changes.removed,
      records: records.map((r) => ({
        id: r.id,
        source: r.source,
        kind: r.kind,
        title: r.title,
        file: r.file,
        size: r.size,
        mtime: r.mtime,
        hash: r.hash,
      })),
    };
    /* 生成 / 刷新副本节点（供其他节点连线引用） */
    const existing = (S.wf.nodes || []).find(
      (n) => n.kind === "db_replica" && n.dbNodeId === node.id,
    );
    if (existing) {
      existing.dbName = node.title;
      existing.compiledAt = node.dbIndex.compiledAt;
      existing.count = changes.total;
    } else {
      const rep = makeNode("db_replica", node.x + node.w + 60, node.y);
      rep.dbNodeId = node.id;
      rep.dbName = node.title;
      rep.compiledAt = node.dbIndex.compiledAt;
      rep.count = changes.total;
      rep.parentTaskId = node.parentTaskId || "";
      rep.parentSuperId = "";
      rep.title = uniqueNodeTitle(I18n.t("数据库副本") + " · " + (node.title || ""));
      S.wf.nodes.push(rep);
    }
    pushHistory();
    scheduleSave(true);
    renderCanvas();
    toast(
      I18n.t("增量编译完成：+{a} 新增 · ~{u} 更新 · −{r} 移除 · 共 {t} 条", {
        a: changes.added,
        u: changes.updated,
        r: changes.removed,
        t: changes.total,
      }),
      "ok",
    );
  } catch (e) {
    toast(
      I18n.t("数据库编译失败：") + ((e && e.message) || String(e)),
      "err",
    );
  } finally {
    node._dbCompiling = false;
    renderCanvas();
  }
}
/* 数据库形态：内嵌查询 / 调试控制台（调试工具集） */
function renderDbConsoleBody(node, body) {
  const idx = node.dbIndex;
  const st =
    node._dbConsole ||
    (node._dbConsole = { q: "", results: null, calc: null, dirty: null });
  /* 状态行 */
  const meta = document.createElement("div");
  meta.className = "n-db-console-meta";
  meta.innerHTML =
    "<b>" +
    escapeHtml(node.title || "") +
    "</b> · " +
    (idx
      ? idx.count + I18n.t(" 条") + " · " + fmtTime(idx.compiledAt)
      : I18n.t("未编译")) +
    (idx && (idx.added || idx.updated || idx.removed)
      ? " · " +
        I18n.t("上次增量 +{a}/~{u}/−{r}", {
          a: idx.added,
          u: idx.updated,
          r: idx.removed,
        })
      : "") +
    (idx && idx.folder
      ? ' · <span class="n-db-console-folder">' + escapeHtml(idx.folder) + "</span>"
      : "");
  body.appendChild(meta);
  /* 折叠态双击进入子画布（数据库形态）：控制台内嵌大量交互控件，
     故只绑顶部 meta 标题行这类非交互区，并显式跳过 input/textarea/select/button/.port，
     避免与文本选词、按钮点击冲突。复用节点层折叠卡同一个 enterSuper（本节点即 kind==="super"），
     不造第二套 focus 逻辑。 */
  meta.addEventListener("dblclick", (ev) => {
    if (ev.target && ev.target.closest) {
      if (
        ev.target.closest("input") ||
        ev.target.closest("textarea") ||
        ev.target.closest("select") ||
        ev.target.closest("button") ||
        ev.target.closest(".port")
      )
        return;
    }
    ev.preventDefault();
    ev.stopPropagation();
    enterSuper(node);
  });
  /* 引用提示：!@ 引用方式 + 只读说明（所有处理节点通用，可经 agent 完全增删改查） */
  const hint = document.createElement("div");
  hint.className = "n-db-console-hint";
  const safeHintTitle = escapeHtml(node.title || "");
  hint.innerHTML =
    "📌 " +
    I18n.t("在任意处理节点的 prompt/task 中写 !@数据库标题 即可引用本数据库（无需连线）。") +
    "<br>" +
    I18n.t(
      "智能 / agent 节点：得到「【数据库：标题】」指针，并可用 mtnode_db 工具对本库完整增删改查——",
    ) +
    I18n.t("查：") + "list / get / query（返回 provenance 溯源 + sql 实际访问语句 + data 结构化数据）；" +
    I18n.t("增 / 改：") + "write（records，缺 id 自动生成）；" +
    I18n.t("删：") + "delete（ids）。" +
    "<br>" +
    I18n.t(
      "纯文本（非智能）节点：仅得到「【数据库：标题】」指针占位，不注入本库内容，也不调用工具。",
    ) +
    "<br><code>!@" + safeHintTitle + "</code>";
  body.appendChild(hint);
  /* 查询行（FTS5 BM25 + 结构化过滤） */
  const qrow = document.createElement("div");
  qrow.className = "n-db-console-row";
  const qin = document.createElement("input");
  qin.type = "text";
  qin.className = "n-db-console-input";
  qin.placeholder = I18n.t("查询（支持 title: / file: / kind: 过滤）…");
  qin.value = st.q || "";
  const qbtn = document.createElement("button");
  qbtn.type = "button";
  qbtn.className = "mini";
  qbtn.textContent = I18n.t("查询");
  const runQuery = async () => {
    const q = qin.value.trim();
    if (!q) {
      toast(I18n.t("输入查询内容"), "warn");
      return;
    }
    st.q = q;
    const dir = dbNodeDir(node);
    if (!dir) {
      st.results = { error: I18n.t("未设置工作目录/子文件夹，无法查询") };
      renderCanvas();
      return;
    }
    const r = await window.api.dbQuery(dir, q, 6).catch(() => null);
    st.results =
      r && r.ok ? r : { error: (r && r.error) || I18n.t("查询失败") };
    renderCanvas();
  };
  qbtn.onclick = runQuery;
  qin.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") runQuery();
  });
  qrow.append(qin, qbtn);
  body.appendChild(qrow);
  /* 结果区（全部带溯源） */
  const res = document.createElement("div");
  res.className = "n-db-console-results";
  if (st.results && st.results.error) {
    res.innerHTML =
      '<div class="n-db-orphan">' + escapeHtml(st.results.error) + "</div>";
  } else if (st.results) {
    if (!st.results.found) {
      res.innerHTML =
        '<div class="n-db-orphan">' +
        escapeHtml(st.results.none || I18n.t("无匹配记录")) +
        "</div>";
    } else {
      for (const h of st.results.results || []) {
        const row = document.createElement("div");
        row.className = "n-db-console-hit";
        row.innerHTML =
          '<div class="n-db-console-hit-head"><span class="n-db-rid">' +
          escapeHtml(h.id) +
          '</span><span class="n-db-rtitle">' +
          escapeHtml(h.title || "") +
          '</span><span class="n-db-rkind">' +
          escapeHtml(h.kind || "") +
          "</span></div>" +
          '<div class="n-db-console-snip">' +
          escapeHtml(h.snippet || "") +
          "</div>" +
          '<div class="n-db-console-src">' +
          escapeHtml(h.source || "") +
          "</div>";
        res.appendChild(row);
      }
    }
  }
  body.appendChild(res);
  /* calc 行（数字计算交给代码） */
  const crow = document.createElement("div");
  crow.className = "n-db-console-row";
  const cin = document.createElement("input");
  cin.type = "text";
  cin.className = "n-db-console-input";
  cin.placeholder = I18n.t("calc：数字 + - * / % ( )");
  const cbtn = document.createElement("button");
  cbtn.type = "button";
  cbtn.className = "mini";
  cbtn.textContent = "calc";
  const calcout = document.createElement("span");
  calcout.className = "n-db-console-calc";
  if (st.calc) calcout.textContent = "= " + st.calc;
  const runCalc = async () => {
    const r = await window.api.dbCalc(cin.value).catch(() => null);
    st.calc =
      r && r.ok ? String(r.value) : (r && r.error) || I18n.t("表达式非法");
    renderCanvas();
  };
  cbtn.onclick = runCalc;
  cin.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") runCalc();
  });
  crow.append(cin, cbtn, calcout);
  body.appendChild(crow);
  /* 操作行 */
  const orow = document.createElement("div");
  orow.className = "n-db-console-ops";
  const dirtyBtn = document.createElement("button");
  dirtyBtn.type = "button";
  dirtyBtn.className = "mini";
  dirtyBtn.textContent = I18n.t("检查更新");
  dirtyBtn.onclick = async () => {
    dirtyBtn.textContent = "…";
    const d = await dbDirtyCheck(node);
    st.dirty = d;
    renderCanvas();
  };
  const compileBtn = document.createElement("button");
  compileBtn.type = "button";
  compileBtn.className = "mini";
  compileBtn.textContent = node._dbCompiling ? "…" : I18n.t("编译（增量）");
  compileBtn.onclick = () => compileDbSuper(node);
  const openBtn = document.createElement("button");
  openBtn.type = "button";
  openBtn.className = "mini";
  openBtn.textContent = I18n.t("打开子文件夹");
  openBtn.onclick = async () => {
    const dir = dbNodeDir(node);
    if (!dir) {
      toast(I18n.t("未设置工作目录/子文件夹"), "warn");
      return;
    }
    await window.api.shellOpenPath(dir).catch(() => {});
  };
  orow.append(dirtyBtn, compileBtn, openBtn);
  body.appendChild(orow);
  /* 检查更新结果 */
  if (st.dirty) {
    const d = st.dirty;
    const dr = document.createElement("div");
    dr.className = "n-db-console-dirty";
    dr.textContent = d.error
      ? d.error
      : I18n.t(
          "待入库：+{a} 新增 · ~{c} 变更 · −{r} 移除（点击「编译（增量）」生效）",
          { a: d.added, c: d.changed, r: d.removed },
        );
    body.appendChild(dr);
  }
}
/* 检查更新（不编译、不读文件内容）：清单 vs 磁盘文件(size+mtime) vs 内部节点哈希 */
async function dbDirtyCheck(node) {
  if (!node || !node.db) return { added: 0, removed: 0, changed: 0, error: "" };
  try {
    const manifest = (node.dbIndex && node.dbIndex.records) || [];
    const added = [],
      removed = [],
      changed = [];
    /* 内部节点：重算候选哈希（便宜） */
    const cur = await collectDbRecords(node);
    const curBySource = new Map(cur.map((r) => [r.source, r]));
    const manBySource = new Map(manifest.map((r) => [r.source, r]));
    for (const [src, r] of curBySource) {
      if (!src.startsWith("node:")) continue;
      const m = manBySource.get(src);
      if (!m) added.push(src);
      else if (m.hash !== r.hash) changed.push(src);
    }
    for (const [src] of manBySource) {
      if (!src.startsWith("node:")) continue;
      if (!curBySource.has(src)) removed.push(src);
    }
    /* 文件：目录列举 vs 清单 size+mtime */
    const dir = dbNodeDir(node);
    if (dir) {
      const lr = await window.api.fileListDir(dir).catch(() => null);
      const disk = new Map();
      if (lr && lr.ok && Array.isArray(lr.list)) {
        for (const f of lr.list) {
          if (!f || !dbTextishFile(f.name)) continue;
          disk.set("file:" + f.rel, { size: f.size, mtime: f.mtime });
        }
      }
      for (const [src, st] of disk) {
        const m = manBySource.get(src);
        if (!m) added.push(src);
        else if (Number(m.size || 0) !== Number(st.size || 0) || Number(m.mtime || 0) !== Number(st.mtime || 0))
          changed.push(src);
      }
      for (const [src, m] of manBySource) {
        if (!src.startsWith("file:")) continue;
        if (!disk.has(src)) removed.push(src);
      }
    }
    return { added: added.length, removed: removed.length, changed: changed.length, error: "" };
  } catch (e) {
    return { added: 0, removed: 0, changed: 0, error: (e && e.message) || String(e) };
  }
}

/* ==========================================================================
   数据库 · 文件节点(input_file) / 表节点(db_table)：批量导入文件并「建表」
   - 文件节点：批量导入任意文件，复制进数据库子文件夹
   - 表节点：读取连入的文件节点 → agent 抽元数据得到表单 → 用户确认 → 按表单建表
   - 非文本文件 → 「文件名」「内容说明」索引；图像 → 询问是否识图，结果填内容说明
   ========================================================================== */
const DB_IMG_EXT = new Set([
  "png", "jpg", "jpeg", "webp", "gif", "bmp", "svg", "ico", "avif", "tif", "tiff",
]);
function dbFileType(name) {
  const s = String(name || "");
  const i = s.lastIndexOf(".");
  if (i <= 0 || i === s.length - 1) return "binary";
  const ext = s.slice(i + 1).toLowerCase();
  if (DB_TEXT_EXT.has(ext)) return "text";
  if (DB_IMG_EXT.has(ext)) return "image";
  return "binary";
}
function dbHumanSize(b) {
  const n = Number(b) || 0;
  if (n < 1024) return n + " B";
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
  if (n < 1024 * 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + " MB";
  return (n / 1024 / 1024 / 1024).toFixed(2) + " GB";
}
/* 向上找所属「数据库」节点层（支持嵌套，取最近一层 db:true） */
function dbSuperOfTable(node) {
  let cur = node;
  const seen = new Set();
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    if (cur.kind === "super" && cur.db) return cur;
    cur = cur.parentSuperId ? nodeById(cur.parentSuperId) : null;
  }
  return null;
}
function dbSuperDir(node) {
  return dbNodeDir(dbSuperOfTable(node));
}
function dbTableStem(node) {
  const safe = String(node.title || "表").replace(/[^\w\u4e00-\u9fff-]+/g, "_");
  return "表_" + safe;
}
async function dbPathExists(p) {
  return !!(await window.api.fileExists(p).catch(() => false));
}
async function dbUniqueDest(dir, name) {
  let base = name, ext = "";
  const i = name.lastIndexOf(".");
  if (i > 0) { base = name.slice(0, i); ext = name.slice(i); }
  let p = window.api.pathJoin(dir, name);
  let n = 1;
  while (await dbPathExists(p)) {
    p = window.api.pathJoin(dir, base + "-" + n + ext);
    n++;
  }
  return p;
}
/* 文件节点内单个文件的展示行 + 移除 */
function dbFileRowEl(node, f) {
  const row = document.createElement("div");
  row.className = "db-file-row";
  const ico = document.createElement("span");
  ico.className = "db-file-ico";
  ico.textContent = f.type === "image" ? "🖼" : f.type === "text" ? "📄" : "📦";
  const nm = document.createElement("span");
  nm.className = "db-file-name";
  nm.textContent = f.name || "";
  nm.title = f.path || "";
  const sz = document.createElement("span");
  sz.className = "db-file-size";
  sz.textContent = dbHumanSize(f.size);
  const tp = document.createElement("span");
  tp.className = "db-file-type";
  tp.textContent = f.type;
  const del = document.createElement("button");
  del.className = "mini";
  del.textContent = "✕";
  del.addEventListener("click", () => {
    const i = (node.files || []).indexOf(f);
    if (i >= 0) node.files.splice(i, 1);
    clearDownstream(node.id);
    scheduleSave();
    renderCanvas();
  });
  /* PDF：行上直接给「预览」+「解析为 Markdown」两个入口。
     「预览」走应用内预览浮层（renderer/app-pdfview.js：翻页 / 缩放，页面图走主进程
     pdf:render）；要看矢量原样式 / 批注 / 可搜索文本，预览窗里那颗「系统阅读器」就是。
     解析是**用户主动点**才发生的动作，绝不会在拖入时自动跑。
     **原样保留这一行的 binary 记录**：解析产物只写成源文件同目录的 <同名>.md 并交给 Markdown 编辑器，
     不改 f.type / 不换引用，文件节点连给「表」的还是那份原始文件。 */
  const isPdf = /\.pdf$/i.test(String(f.name || f.path || ""));
  if (isPdf) {
    const openBtn = document.createElement("button");
    openBtn.className = "mini";
    openBtn.textContent = I18n.t("预览");
    openBtn.title = I18n.t("应用内预览 PDF（翻页 / 缩放；窗里可切到系统阅读器）");
    openBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (typeof openPdfPreview === "function") {
        openPdfPreview(f.path, { title: f.name || "" });
        return;
      }
      window.api.shellOpenPath(f.path);
    });
    const cells = [ico, nm, sz, tp, openBtn];
    if (typeof openPdfParse === "function") {
      const parseBtn = document.createElement("button");
      parseBtn.className = "mini";
      parseBtn.textContent = I18n.t("解析为 Markdown");
      parseBtn.title = I18n.t(
        "抽取 PDF 文本层转 Markdown；扫描件无文本层时逐页识图（公式还原为 LaTeX）。原文件记录不变。",
      );
      parseBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        openPdfParse(f.path, {});
      });
      cells.push(parseBtn);
    }
    row.append(...cells, del);
    return row;
  }
  row.append(ico, nm, sz, tp, del);
  return row;
}
/* 文件节点：批量导入任意文件 → 复制进数据库子文件夹 */
async function dbImportFiles(node) {
  const dir = dbSuperDir(node);
  if (!dir) {
    toast(I18n.t("未设置工作目录/子文件夹，无法导入文件"), "warn");
    return;
  }
  const r = await window.api.fileOpenDialog({
    title: I18n.t("导入任意文件（可多选）"),
    filters: [],
    multi: true,
  });
  if (!r.paths || !r.paths.length) return;
  const files = node.files || (node.files = []);
  let added = 0;
  for (const p of r.paths) {
    const name = String(p).split(/[\\/]/).pop() || "file";
    const dest = await dbUniqueDest(dir, name);
    await window.api.fileCopyAssetTo(p, dest).catch(() => {});
    const st = await window.api.fileStat(dest).catch(() => null);
    const nf = name;
    files.push({
      id: uid("f"),
      name: String(dest).split(/[\\/]/).pop() || nf,
      path: dest,
      rel: window.api.pathRelative(dir, dest) || nf,
      size: (st && st.size) || 0,
      mtime: (st && st.mtime) || 0,
      type: dbFileType(dest),
    });
    added++;
  }
  clearDownstream(node.id);
  scheduleSave();
  renderCanvas();
  toast(I18n.t("已导入 ") + added + I18n.t(" 个文件"), "ok");
}
/* 收集连入的「文件节点」中的文件（向上游递归，含全局广播的 input_file） */
function dbTableConnectedFiles(node) {
  const files = [];
  const seen = new Set();
  const walk = (n) => {
    if (!n || seen.has(n.id)) return;
    seen.add(n.id);
    if (n.kind === "input_file") {
      for (const f of (n.files || [])) files.push(Object.assign({}, f, { srcNode: n.id }));
    }
    for (const w of (S.wf.wires || [])) {
      if (w.to !== n.id) continue;
      walk(nodeById(w.from));
    }
  };
  walk(node);
  return files;
}
/* 识图路由（去闸）：默认不另挑模型 —— 直接让调用方用自己的当前模型跑。
   以前这里是「找一个已保存的视觉模型」，找不到就不识图；现在默认就当当前模型能识图，
   真不支持时由上游 API 报错，按原样带出（见 dbVisionFailText）。
   返回 null = 不指定 provider / model，走调用方的当前模型 / 默认路由。 */
function dbFirstVisionModel() {
  return null;
}
/* 上游是否明确说「这个模型不吃图片」：命中才把报错翻成「当前模型不支持图片输入」，
   其它错误一律照旧（不替上游编理由）。 */
const VISION_UNSUPPORTED_RE = new RegExp(
  [
    "(?:不支持|无法(?:识别|处理)|not\\s+support(?:ed)?|does\\s*n[o']t\\s+support|unsupported|invalid)",
    "[^.。\\n]{0,40}",
    "(?:图片|图像|视觉|image|vision|multimodal|modality)",
  ].join(""),
  "i",
);
const VISION_UNSUPPORTED_REV_RE =
  /(?:image|vision|multimodal|modality)[^.\n]{0,30}(?:not supported|unsupported|not allowed)/i;
function visionImageUnsupportedText(text) {
  const s = String(text || "");
  return VISION_UNSUPPORTED_RE.test(s) || VISION_UNSUPPORTED_REV_RE.test(s);
}
/* 识图失败文案：API 明确说「不吃图片」→「当前模型不支持图片输入：<上游报错>」；
   其它失败保持旧口径的占位（不打断建表流程）。 */
function dbVisionFailText(err) {
  const msg = String((err && err.message) || err || "").trim();
  if (!msg || !visionImageUnsupportedText(msg)) return "(未识别)";
  return "(" + I18n.t("当前模型不支持图片输入") + "：" + msg + ")";
}
/* 图像识图：返回内容说明（失败则回退为占位）
   注：这三处内部抽取跑（识图 / 建表列结构 / 行抽取）写死 standard 是**刻意选择**，
   不是界面默认档的兜底（默认档真源见 app.js 的 AGENT_PRESET_DEFAULT，现已是 minimal）：
   它们要的是可被 JSON 解析器直接吞下的规整输出，与用户在界面上选哪档无关。 */
async function dbRecognizeImage(node, absPath) {
  /* 去闸：不再先找「已保存的视觉模型」（见 dbFirstVisionModel），
     就用当前 / 默认模型直跑；不吃图片时由 dbVisionFailText 如实写出来。 */
  const opts = { node, effort: "low", preset: "standard" };
  try {
    const text = await dshRunTask(
      "请阅读图片并给出内容说明（70 字以内，只输出说明正文，不要前缀或解释）。",
      Object.assign({}, opts, { images: [absPath] }),
    );
    const t = String(text || "").trim().slice(0, 240);
    return t || "(未识别)";
  } catch (e) {
    return dbVisionFailText(e);
  }
}
function dbParseColumnsJson(text) {
  const s = String(text || "");
  const m = s.match(/\[[\s\S]*\]/);
  if (!m) return [];
  try {
    const arr = JSON.parse(m[0]);
    if (!Array.isArray(arr)) return [];
    return arr
      .map((c) => ({
        name: String((c && c.name) || "").trim(),
        type: String((c && c.type) || "text").trim() || "text",
        desc: String((c && c.desc) || "").trim(),
      }))
      .filter((c) => c.name);
  } catch (_) {
    return [];
  }
}
function dbParseRowJson(text) {
  const s = String(text || "");
  const m = s.match(/\{[\s\S]*\}/);
  if (!m) return {};
  try {
    const o = JSON.parse(m[0]);
    return o && typeof o === "object" ? o : {};
  } catch (_) {
    return {};
  }
}
/* agent 提议「表」的统一列结构（来自文本文件内容样本） */
async function dbProposeColumns(node, samples) {
  const defCols = [
    { name: "文件名", type: "text", desc: "文件名称" },
    { name: "内容说明", type: "text", desc: "文件内容概要说明" },
  ];
  if (!samples.length) return defCols.slice();
  const brief = samples
    .slice(0, 6)
    .map((s) => "### " + s.name + "\n" + String(s.content || "").slice(0, 3000))
    .join("\n\n");
  const prompt =
    "下面是若干文本文件的内容样本。请为它们提炼一个统一的「表」列结构（字段名、类型、说明），用来把这些文件内容整理成行。只输出一个 JSON 数组，元素形如 {\"name\":\"字段名\",\"type\":\"字段类型\",\"desc\":\"字段说明\"}。列不要超过 8 个，不要输出任何其他文字。\n\n" +
    brief;
  let text = "";
  try {
    text = await dshRunTask(prompt, { node, effort: "high", preset: "standard" });
  } catch (_) {
    text = "";
  }
  const cols = dbParseColumnsJson(text);
  if (!cols.some((c) => /文件名|filename/i.test(c.name))) cols.unshift(defCols[0]);
  if (!cols.some((c) => /内容说明|description/i.test(c.name))) cols.push(defCols[1]);
  return cols.length ? cols : defCols.slice();
}
/* 解析 JSON 数组 [{file, ...}] → { 文件名: {列: 值} } */
function dbParseRowsJson(text) {
  const s = String(text || "");
  const m = s.match(/\[[\s\S]*\]/);
  if (!m) return {};
  let arr = null;
  try {
    arr = JSON.parse(m[0]);
  } catch (_) {
    return {};
  }
  if (!Array.isArray(arr)) return {};
  const out = {};
  for (const r of arr) {
    const fn = String((r && (r.file || r._file)) || "").trim();
    if (!fn) continue;
    const obj = {};
    for (const k of Object.keys(r || {})) {
      if (k === "file" || k === "_file") continue;
      obj[k] = r[k];
    }
    out[fn] = obj;
  }
  return out;
}
/* 按字符数把文本文件内容分批：软界 5 万 / 硬界 8 万；截断只在换行处，无换行则以整个文件为单位 */
function dbBuildTextBatches(entries) {
  const SOFT = 50000;
  const HARD = 80000;
  const batches = [];
  let cur = [];
  let curLen = 0;
  const flush = () => {
    if (cur.length) {
      batches.push(cur);
      cur = [];
      curLen = 0;
    }
  };
  /* 尝试把 content 放进 budget 内：放得下则整文；放不下则切到最后一个换行；无换行则返回 null（文件为单位） */
  const fit = (content, budget) => {
    if (content.length <= budget) return { content, truncated: false };
    const at = content.lastIndexOf("\n", budget);
    if (at >= 0) return { content: content.slice(0, at + 1), truncated: true };
    return null;
  };
  for (const e of entries) {
    const content = e.content || "";
    let put = fit(content, HARD - curLen);
    if (!put && cur.length) {
      flush();
      put = fit(content, HARD);
    }
    if (!put) {
      /* 批内放不下且无法按换行截断（截断区无换行）→ 以整个文件为单位独占一批 */
      flush();
      put = { content, truncated: true };
    }
    cur.push({ name: e.name, content: put.content, truncated: put.truncated });
    curLen += put.content.length;
    if (curLen >= SOFT) flush();
  }
  flush();
  return batches;
}
/* 用「子代理」按批次批量抽取每行的列值（每批次一次模型调用，自带正确 prompt） */
async function dbExtractRowsBatch(node, columns, batch) {
  const colDescs = columns
    .map((c) => c.name + (c.desc ? "（" + c.desc + "）" : ""))
    .join("，");
  const prompt =
    /* 子代理派单的固定前言可被「设置 → 内置能力」覆盖（id: subagent.db_extract_rows）：
       覆盖后自带的字段 / 数据由下面照常拼在后面，所以默认路径逐字不变。 */
    PS(
      "subagent.db_extract_rows",
      "你是数据抽取子代理。下面给出若干文本文件的名称与内容（可能因篇幅截断）。请为【每个文件】分别抽取一行，按给定「表」的字段取该文件对应字段的值。" +
        "只输出一个 JSON 数组，每个元素形如 {\"file\":\"文件名\",\"字段名\":\"字段值\"}。键为字段名，值为该文件对应字段的取值；没有的字段可省略，不要臆造。" +
        "元素里的 file 必须与输入中的文件名完全一致。只输出数组，不要任何其他文字。",
      { columns: colDescs },
    ) +
    "\n\n字段：" +
    colDescs +
    "\n\n" +
    batch
      .map(
        (b) =>
          "### 文件：" +
          b.name +
          (b.truncated ? "（内容因篇幅截断）" : "") +
          "\n" +
          b.content,
      )
      .join("\n\n");
  let text = "";
  try {
    text = await dshRunTask(prompt, { node, effort: "high", preset: "standard" });
  } catch (_) {
    text = "";
  }
  return dbParseRowsJson(text);
}
/* 用户确认表单（列定义）：可增删改；返回列数组，取消返回 null */
function dbAskUserForm(node, columns) {
  return new Promise((resolve) => {
    openOverlay(I18n.t("确认表单（建表元数据）"), { persistent: true });
    const body = $("#ovBody");
    body.classList.add("db-form-body");
    const hint = document.createElement("div");
    hint.className = "db-form-hint";
    hint.textContent = I18n.t(
      "请核对并修正下方字段（列）定义；确认后，所有连入的文件将按此表单建表。",
    );
    body.appendChild(hint);
    const wrap = document.createElement("div");
    wrap.className = "db-form-cols";
    const renderCols = () => {
      wrap.innerHTML = "";
      columns.forEach((c, idx) => {
        const row = document.createElement("div");
        row.className = "db-form-col-row";
        const nameInp = document.createElement("input");
        nameInp.type = "text";
        nameInp.value = c.name;
        nameInp.addEventListener("change", () => { c.name = nameInp.value.trim(); });
        const typeSel = document.createElement("select");
        ["text", "number", "date", "bool"].forEach((t) => {
          const o = document.createElement("option");
          o.value = t;
          o.textContent = t;
          if (c.type === t) o.selected = true;
          typeSel.appendChild(o);
        });
        typeSel.addEventListener("change", () => { c.type = typeSel.value; });
        const descInp = document.createElement("input");
        descInp.type = "text";
        descInp.value = c.desc || "";
        descInp.addEventListener("change", () => { c.desc = descInp.value.trim(); });
        const del = document.createElement("button");
        del.className = "mini";
        del.textContent = "✕";
        del.addEventListener("click", () => { columns.splice(idx, 1); renderCols(); });
        row.append(nameInp, typeSel, descInp, del);
        wrap.appendChild(row);
      });
    };
    renderCols();
    body.appendChild(wrap);
    const addBtn = document.createElement("button");
    addBtn.className = "mini";
    addBtn.textContent = "＋ 添加列";
    addBtn.addEventListener("click", () => {
      columns.push({ name: "新列", type: "text", desc: "" });
      renderCols();
    });
    body.appendChild(addBtn);
    const foot = $("#ovFoot");
    const cancel = document.createElement("button");
    cancel.className = "mini";
    cancel.textContent = I18n.t("取消");
    cancel.addEventListener("click", () => { closeOverlay(); resolve(null); });
    const ok = document.createElement("button");
    ok.className = "primary";
    ok.textContent = I18n.t("确认并建表");
    ok.addEventListener("click", () => {
      const cols = columns.filter((c) => c.name.trim());
      closeOverlay();
      resolve(cols);
    });
    foot.append(cancel, ok);
  });
}
function dbCsvCell(s) {
  return '"' + String(s == null ? "" : s).replace(/"/g, '""') + '"';
}
async function dbSaveTable(node, columns, rows) {
  const dir = dbSuperDir(node);
  if (!dir) return;
  const stem = dbTableStem(node);
  const schemaPath = window.api.pathJoin(dir, stem + ".schema.yml");
  const dataPath = window.api.pathJoin(dir, stem + ".table.csv");
  const schemaLines = ["# 表结构（由「表」节点建表生成）", "columns:"];
  for (const c of columns)
    schemaLines.push(
      "  - name: " + JSON.stringify(c.name) + "\n    type: " + c.type + "\n    desc: " + JSON.stringify(c.desc || ""),
    );
  schemaLines.push("rows: " + rows.length);
  await window.api.fileWriteText(schemaPath, schemaLines.join("\n")).catch(() => {});
  const colNames = columns.map((c) => c.name);
  const csvRows = [colNames.join(",")];
  for (const r of rows)
    csvRows.push(colNames.map((cn) => dbCsvCell(r[cn])).join(","));
  await window.api.fileWriteText(dataPath, csvRows.join("\n")).catch(() => {});
  node.schemaFile = schemaPath;
  node.dataFile = dataPath;
  node.builtAt = Date.now();
}
/* 建表主流程 */
async function runDbTableBuild(node) {
  if (!node || node.building) return;
  const files = dbTableConnectedFiles(node).filter((f) => f && f.path);
  if (!files.length) {
    toast(
      I18n.t("请先把「文件节点」连接到本「表」节点，并在文件节点里导入文件"),
      "warn",
    );
    return;
  }
  node.building = true;
  node.error = "";
  renderCanvas();
  try {
    const samples = [];
    const images = [];
    for (const f of files) {
      if (f.type === "text") {
        const rr = await window.api.fileReadText(f.path).catch(() => null);
        const content = rr && rr.ok && rr.exists ? String(rr.content || "") : "";
        if (content) samples.push({ name: f.name, content });
      } else if (f.type === "image") {
        images.push(f);
      }
    }
    /* 图像：询问是否识图，结果填入内容说明 */
    const descMap = {};
    for (const img of images) {
      let want = false;
      try {
        want = confirm(
          I18n.t("图像「{n}」需要内容说明，是否进行识图处理？", { n: img.name }),
        );
      } catch (_) {}
      descMap[img.path] = want ? await dbRecognizeImage(node, img.path) : "(未识别)";
    }
    const columns = await dbProposeColumns(node, samples, images, descMap);
    const form = await dbAskUserForm(node, columns);
    if (!form || !form.length) {
      node.building = false;
      renderCanvas();
      toast(I18n.t("已取消建表"), "warn");
      return;
    }
    /* 按表单建表：每个文件 = 一行 */
    const rows = [];
    const nameCol = form.find((c) => /文件名|filename/i.test(c.name));
    const descCol = form.find((c) => /内容说明|description/i.test(c.name));
    /* 文本文件：先读全量内容，再按字符数分批（软 5 万 / 硬 8 万），用「子代理」逐批抽列值 */
    const textFileMap = new Map(); // f.path -> {file, name, content}
    for (const f of files) {
      if (f.type !== "text") continue;
      const rr = await window.api.fileReadText(f.path).catch(() => null);
      const content = rr && rr.ok && rr.exists ? String(rr.content || "") : "";
      textFileMap.set(f.path, { file: f, name: f.name, content });
    }
    const rowMap = {}; // 文件名 -> {列: 值}
    const batches = dbBuildTextBatches([...textFileMap.values()]);
    for (const batch of batches) {
      const got = await dbExtractRowsBatch(node, form, batch);
      for (const b of batch) {
        if (!got[b.name] || !Object.keys(got[b.name]).length) continue;
        rowMap[b.name] = got[b.name];
      }
    }
    for (const f of files) {
      const row = {};
      if (f.type === "text") {
        const meta = textFileMap.get(f.path);
        const content = meta ? meta.content : "";
        const vals = rowMap[f.name] || {};
        for (const c of form) {
          const v = vals[c.name];
          if (v != null && String(v) !== "") row[c.name] = String(v);
          else if (c === nameCol) row[c.name] = f.name;
          else if (c === descCol) row[c.name] = String(content || "").slice(0, 300);
          else row[c.name] = "";
        }
      } else {
        for (const c of form) {
          if (c === nameCol) row[c.name] = f.name;
          else if (c === descCol)
            row[c.name] = descMap[f.path] || (f.type === "image" ? "(未识别)" : "");
          else row[c.name] = "";
        }
      }
      row._file = f.name;
      rows.push(row);
    }
    await dbSaveTable(node, form, rows);
    node.tableDef = form;
    node.rows = rows;
    node.builtAt = Date.now();
    node.building = false;
    pushHistory();
    scheduleSave(true);
    renderCanvas();
    toast(
      I18n.t("建表完成：{c} 列 · {r} 行", { c: form.length, r: rows.length }),
      "ok",
    );
  } catch (e) {
    node.building = false;
    node.error = (e && e.message) || String(e);
    renderCanvas();
    toast(I18n.t("建表失败：") + node.error, "err");
  }
}

/* ---------- 接线检测：智能节点上游（输入连线，递归）是否接入了数据库副本 ---------- */
function dbReplicaSourcesInWf(node, wf) {
  const nodes = (wf && wf.nodes) || [];
  const wires = (wf && wf.wires) || [];
  const byId = (id) => nodes.find((n) => n.id === id);
  const out = [];
  const seen = new Set();
  const walk = (n) => {
    if (!n || seen.has(n.id)) return;
    seen.add(n.id);
    for (const w of wires) {
      if (w.to !== n.id) continue;
      const src = byId(w.from);
      if (!src) continue;
      if (src.kind === "db_replica") {
        if (!out.some((r) => r.id === src.id)) out.push(src);
      } else {
        walk(src);
      }
    }
  };
  walk(node);
  return out;
}
function dbNodesForInWf(node, wf) {
  const out = [];
  const nodes = (wf && wf.nodes) || [];
  const byId = (id) => nodes.find((n) => n.id === id);
  for (const r of dbReplicaSourcesInWf(node, wf)) {
    const db = byId(r.dbNodeId);
    if (
      db &&
      db.kind === "super" &&
      db.db &&
      db.dbIndex &&
      Array.isArray(db.dbIndex.records) &&
      !out.some((x) => x.id === db.id)
    )
      out.push(db);
  }
  return out;
}

/* 所有已编译的数据库节点层（供 !@ 引用解析） */
function compiledDbSupers(wf) {
  return ((wf && wf.nodes) || []).filter(
    (n) =>
      n &&
      n.kind === "super" &&
      n.db &&
      n.dbIndex &&
      Array.isArray(n.dbIndex.records),
  );
}
/* 扫描节点本次运行的 prompt/task，找出 !@标题 引用的数据库节点 */
function dbNodesReferencedByBang(node, wf) {
  const p = String(procPromptForRun(node) || "");
  if (!p.includes("!@")) return [];
  const supers = compiledDbSupers(wf);
  if (!supers.length) return [];
  const out = [];
  const seen = new Set();
  /* 与 resolveDbBangRefs 同一套切词：库标题带空格也不会只读到前半截 */
  for (const h of atMentionsOf(p, supers.map((s) => s.title), { bang: true })) {
    const tok = (h.name || h.token).trim();
    if (!tok || seen.has(tok)) continue;
    seen.add(tok);
    const db =
      supers.find((s) => s.title === tok) ||
      supers.find((s) => (s.title || "").startsWith(tok));
    if (db && !out.some((x) => x.id === db.id)) out.push(db);
  }
  return out;
}
/* 本节点可访问的数据库 = 连线接入的副本库 + !@ 引用的库 */
function dbNodesForRun(node, wf) {
  const out = dbNodesForInWf(node, wf);
  for (const d of dbNodesReferencedByBang(node, wf)) {
    if (!out.some((x) => x.id === d.id)) out.push(d);
  }
  return out;
}

/* 把 prompt 里的 !@标题 数据库引用替换为可读指针（避免被 @ 正则吃掉），并顺手收集引用库
   切词与 @ 引用同源（atMentionsOf 的 bang 口径）：库标题本身可以含空格。 */
function resolveDbBangRefs(prompt, node) {
  const p = String(prompt || "");
  if (!p.includes("!@")) return { prompt: p, dbs: [] };
  const supers = compiledDbSupers(S.wf);
  const dbs = [];
  const out = eachAtMention(
    p,
    supers.map((s) => s.title),
    null,
    (h) => {
      const t = (h.name || h.token).trim();
      if (!t) return null;
      const db =
        supers.find((s) => s.title === t) ||
        supers.find((s) => (s.title || "").startsWith(t));
      if (db) {
        if (!dbs.some((x) => x.id === db.id)) dbs.push(db);
        return I18n.t("【数据库：{t}】", { t: db.title });
      }
      return I18n.t("【数据库：{t}】", { t });
    },
    { bang: true },
  );
  return { prompt: out, dbs };
}

/* ---------- 宿主侧 mtnode_db 事件处理（工具调用 → SQLite/FTS5 查询 → 应答） ---------- */
function dbNodeDirInWf(db, wf) {
  const ws = String((wf && wf.workspace) || "").trim();
  const sf = String((db && db.subFolder) || "").trim();
  if (!ws || !sf) return "";
  return window.api.pathJoin(ws, sf);
}
async function dbLogToStore(db, wf, node, action, q, hits) {
  const dir = dbNodeDirInWf(db, wf);
  if (!dir) return;
  try {
    await window.api.dbLog(dir, {
      node: (node && node.title) || "",
      action,
      q: String(q || "").slice(0, 200),
      hits: Number(hits) || 0,
    });
  } catch (_) {}
}
/* ---------- 宿主侧 mtnode_assets 事件处理（素材库 / 窗口截图 → 应答） ----------
   dsh/gateway/assets-plugin.mjs 那只工具的唯一宿主分发口。动作→许可键的映射真源在
   app-nodes.js 的 assetsToolKeyOf（一个许可项 = 一个工具：整只被拒就整只不注册）。
   实现体在 app-assets.js（handleAssetEvent，读库 / 读条目 / 拍图落盘）。

   回执通道：默认走 dshInteract（自家 Agent 那一轮，网关按 id 认领）；
   第三方 MCP 客户端（主进程 mcp-server.js）推来的帧**不在任何 dsh 轮里**，
   由 renderer/mcp-bridge.js 传 reply 覆盖成本桥的回执（window.api.mcpInteract）——
   不覆盖就会把结果写给一个没人认领的 id，客户端一直等到超时。 */
function handleAssetToolEvent(data, runKey, replyOverride) {
  const id = data && data.id;
  if (!id) return;
  const reply =
    typeof replyOverride === "function"
      ? replyOverride
      : (result, error) =>
          window.api
            .dshInteract({ kind: "asset", id, result, error: error || undefined })
            .catch(() => {});
  const p = (data && data.params) || {};
  const action = String((data && data.action) || p.action || "list").trim();
  const key = typeof assetsToolKeyOf === "function" ? assetsToolKeyOf(action) : "assets_read";
  const mode =
    typeof agentToolMode === "function" ? agentToolMode(key, runKey) : "allow";
  if (mode === "deny") {
    const err =
      typeof agentToolDeniedError === "function"
        ? agentToolDeniedError(key, "mtnode_assets").message
        : I18n.t("当前工具预设不允许：") + "mtnode_assets";
    reply({ ok: false, error: err });
    return;
  }
  if (!window.__mtnodeAssetOp) {
    reply({
      ok: false,
      error: I18n.t("素材库界面未就绪（app-assets.js）"),
    });
    return;
  }
  window.__mtnodeAssetOp({ action: action, params: p, actor: String((data && data.actor) || "agent") })
    .then((result) => reply(result))
    .catch((e) => reply({ ok: false, error: String((e && e.message) || e) }));
}

async function handleDbToolEvent(data, node, wf, replyOverride) {
  const id = data && data.id;
  const reply =
    typeof replyOverride === "function"
      ? replyOverride
      : (result) => window.api.dshInteract({ kind: "db", id, result }).catch(() => {});
  if (!id) return;
  try {
    /* 工具参数经网关放在 data.params（帧顶层只有 action） */
    const p = (data && data.params) || {};
    const dbs = dbNodesForRun(node, wf);
    if (!dbs.length) {
      reply({
        ok: false,
        error: I18n.t(
          "当前任务未接入数据库：请先在数据库节点上「编译」，再将该数据库副本节点连到输入端，或在 prompt 中用 !@数据库标题 引用",
        ),
      });
      return;
    }
    /* 可选：用 database 参数把操作限定到某一具体库（否则作用于全部引用库） */
    const target = String((data && data.database) || p.database || "").trim();
    const scope = target
      ? dbs.filter(
          (d) =>
            (d.title || "") === target ||
            (d.title || "").startsWith(target) ||
            (d.dbIndex && d.dbIndex.folder === target),
        )
      : dbs;
    if (target && !scope.length) {
      reply({
        ok: false,
        error: I18n.t("未找到名为「{t}」的数据库。可用的：{list}", {
          t: target,
          list: dbs.map((d) => d.title || "").join("、"),
        }),
      });
      return;
    }
    const action = String(
      (data && data.action) || p.action || "list",
    );
    if (action === "calc") {
      const r = await window.api.dbCalc(p.expr).catch(() => null);
      reply(r || { ok: false, error: I18n.t("calc 失败") });
      return;
    }
    if (action === "write") {
      const rec = (p && (p.records || p.record)) || [];
      /* 给 agent 写入的记录打上溯源 source（非 node:/file: 来源则标记为 agent:），便于持久化与追溯 */
      const records = (Array.isArray(rec) ? rec : [rec])
        .filter(Boolean)
        .map((r0) => {
          const r = { ...r0 };
          const s = String(r.source || "");
          if (!s.startsWith("node:") && !s.startsWith("file:") && !s.startsWith("agent:"))
            r.source = "agent:" + ((node && node.title) || "");
          return r;
        });
      const per = [];
      for (const d of scope) {
        const dir = dbNodeDirInWf(d, wf);
        if (!dir) continue;
        const r = await window.api.dbWrite(dir, records).catch(() => null);
        per.push({
          database: d.title || "",
          ok: !!(r && r.ok),
          ...(r && r.ok ? { written: r.written } : { error: r && r.error }),
        });
      }
      reply({ ok: true, action: "write", databases: per });
      return;
    }
    if (action === "delete") {
      const ids = (p && (p.ids || (p.id ? [p.id] : []))) || [];
      const per = [];
      for (const d of scope) {
        const dir = dbNodeDirInWf(d, wf);
        if (!dir) continue;
        const r = await window.api.dbDelete(dir, ids).catch(() => null);
        per.push({
          database: d.title || "",
          ok: !!(r && r.ok),
          ...(r && r.ok ? { deleted: r.deleted } : { error: r && r.error }),
        });
      }
      reply({ ok: true, action: "delete", databases: per });
      return;
    }
    if (action === "list") {
      const per = [];
      let total = 0;
      for (const d of scope) {
        const dir = dbNodeDirInWf(d, wf);
        if (!dir) {
          per.push({
            database: d.title || "",
            folder: (d.dbIndex && d.dbIndex.folder) || "",
            compiledAt: (d.dbIndex && d.dbIndex.compiledAt) || 0,
            count: 0,
            sql: "",
            provenance: [],
            data: [],
            titles: [],
          });
          continue;
        }
        const r = await window.api.dbList(dir).catch(() => null);
        const list = r && r.ok && Array.isArray(r.records) ? r.records : [];
        total += r && r.ok ? Number(r.count) || list.length : 0;
        per.push({
          database: d.title || "",
          folder: (d.dbIndex && d.dbIndex.folder) || "",
          compiledAt: (d.dbIndex && d.dbIndex.compiledAt) || 0,
          count: list.length,
          sql: (r && r.sql) || "",
          provenance: list.map((x) => ({
            id: x.id,
            title: x.title || "",
            kind: x.kind || "",
            source: x.source || "",
            file: x.file || "",
          })),
          data: list,
          titles: list.slice(0, 200).map(
            (x) =>
              x.id + " | " + (x.title || "") + " | " + (x.kind || "") + (x.file ? " | " + x.file : ""),
          ),
        });
      }
      reply({ ok: true, action: "list", databases: per, total });
      return;
    }
    if (action === "get") {
      const rid = String((data && data.id) || p.id || "");
      for (const d of scope) {
        const dir = dbNodeDirInWf(d, wf);
        if (!dir) continue;
        const r = await window.api.dbGet(dir, rid).catch(() => null);
        if (r && r.ok) {
          dbLogToStore(d, wf, node, "get", rid, 1);
          reply({
            ok: true,
            action: "get",
            database: d.title || "",
            provenance: [
              { id: r.record.id, title: r.record.title, source: r.record.source },
            ],
            sql: r.sql || "",
            data: r.record,
          });
          return;
        }
      }
      reply({ ok: false, error: I18n.t("数据库中没有该记录：") + rid });
      return;
    }
    /* query（FTS5 BM25 排序 + 结构化过滤，读结果带溯源 + SQL + 结构化 JSON） */
    const q = String((data && data.q) || p.q || "").trim();
    if (!q) {
      reply({ ok: false, error: I18n.t("query 需要 q 参数") });
      return;
    }
    const all = [];
    const sqlPer = [];
    for (const d of scope) {
      const dir = dbNodeDirInWf(d, wf);
      if (!dir) continue;
      const r = await window.api.dbQuery(dir, q, 6).catch(() => null);
      if (r && r.ok && Array.isArray(r.results)) {
        if (r.results.length) {
          for (const h of r.results) all.push({ database: d.title || "", ...h });
          sqlPer.push({ database: d.title || "", sql: r.sql || "" });
        }
      }
    }
    const top = all.slice(0, 6);
    /* 按数据库映射本次实际访问语句，便于把 sql 附到每条记录上 */
    const sqlMap = new Map(sqlPer.map((x) => [x.database, x.sql || ""]));
    for (const d of scope) {
      const dir = dbNodeDirInWf(d, wf);
      if (dir) dbLogToStore(d, wf, node, "query", q, top.length);
    }
    reply({
      ok: true,
      action: "query",
      query: q,
      found: top.length,
      provenance: top.map((h) => ({
        id: h.id,
        title: h.title,
        source: h.source,
        kind: h.kind,
        file: h.file,
        database: h.database,
      })),
      /* 访问数据库的语句（SQL / FTS5 查询），按数据库一份 */
      sql: sqlPer,
      /* 结构化输出（JSON 行），每条额外带 sql（该条所在库的访问语句 + 溯源 database） */
      data: top.map((h) => ({ ...h, sql: sqlMap.get(h.database) || "" })),
      ...(top.length === 0
        ? { none: I18n.t("数据库中没有匹配该查询的记录") }
        : {}),
    });
  } catch (e) {
    reply({ ok: false, error: (e && e.message) || String(e) });
  }
}
/* ---------- 宿主侧 mtnode_facts 事件处理（AI 事实库读写 → 应答） ---------- */
function handleAiFactsToolEvent(data, wf, replyOverride) {
  const id = data && data.id;
  if (!id) return;
  const reply =
    typeof replyOverride === "function"
      ? replyOverride
      : (result, error) =>
          window.api
            .dshInteract({ kind: "facts", id, result, error: error || undefined })
            .catch(() => {});
  const canvasId = String((wf && wf.id) || "");
  if (!canvasId) {
    reply({ ok: false, error: I18n.t("当前没有绑定画布") });
    return;
  }
  const A = window.MTNodeAiFacts;
  if (!A || typeof A.op !== "function") {
    reply({ ok: false, error: I18n.t("AI 事实库模块未就绪（app-ai-facts.js）") });
    return;
  }
  const p = (data && data.params) || {};
  const action = String((data && data.action) || p.action || "list").trim();
  Promise.resolve(A.op({ action: action, params: p }, canvasId))
    .then((result) => reply(result))
    .catch((e) => reply({ ok: false, error: String((e && e.message) || e) }));
}
/* ---------- Agent 语言口味：界面语言 = agent 的交流与回答语言 ----------
   文案真源在 renderer/i18n.js 的 agentLangTaste()，这里只做兜底封装；
   所有 agent 运行（会话 / 智能节点 / 助手 / 计划子任务 / 开发节点建议·问询·开发）
   都经 dshRunTask 的 systemPrompt 统一带上这一段。 */
function agentLangTasteNote() {
  try {
    return typeof I18n !== "undefined" && typeof I18n.agentLangTaste === "function"
      ? I18n.agentLangTaste()
      : "";
  } catch (_) {
    return "";
  }
}

/* ---------- 提示词接地：接入数据库的智能节点注入事实纪律 ---------- */
function agentDbGroundingNote(node, wf) {
  if (!node) return "";
  const dbs = dbNodesForRun(node, wf);
  if (!dbs.length) return "";
  const names = I18n.listJoin(
    dbs.map((d) => "「" + (d.title || "") + "」(" + (d.dbIndex.records || []).length + I18n.t(" 条") + ")"),
  );
  return [
    "【数据库接入 · 事实强制约束】",
    I18n.t("本任务已接入数据库：") + names + "。",
    I18n.t(
      "1. 一切事实（名称 / 数字 / 价格 / 条款 / 路径）必须通过 mtnode_db 工具查询，回答只陈述工具返回的内容。",
    ),
    I18n.t("2. 每个关键断言都要注明引用来源：[记录id · 标题]。"),
    I18n.t(
      "3. mtnode_db 查不到的事实，必须明确回答「数据库中没有该信息」，禁止猜测、禁止用自身记忆补全。",
    ),
    I18n.t("4. 数字与日期计算必须用 mtnode_db 的 calc 动作，禁止心算。"),
    I18n.t(
      "5. 数据库未记载但任务需要的推断，必须明确标注「此为推断，数据库未记载」。",
    ),
    /* 6/7/8 条原文（各动作返回结构、write 的 records 字段、delete 的 ids）与
       mtnode_db 工具说明是同一份机制抄两遍 —— 每步都在重发。机制只留在工具描述里，
       这里只补一句指向它，外加「写前先查」这条行为纪律。 */
    I18n.t(
      "6. 各动作与记录字段的口径以 mtnode_db 工具说明为准（list / get / query / write / delete / calc）；写 / 删之前先 query 确认，避免重复记录。",
    ),
  ].join("\n");
}

/* ── 按步切段的运行轨迹（思考 / 正文 / 工具 / 错误 各归各位）──────────────
   一次 run 一条轨迹，挂在 S.runTrace[runKey]。runKey 与取消句柄同键：
   节点 = node.id、会话 = agent:<id>、画布助手 = assist。
   段模型 items: [{ k:'think'|'say'|'tool'|'err', text, step, callId }]
     · reasoning → think 段：按「够长才收口」合并 —— 同一条流的增量原样相接，跨
       step / 跨工具用换行；没写够阈值就保持开放继续吸碎片，写够了才在本流的工具 /
       换 step 处收口（保留「思考 → 工具 → 思考」的交替）。同一轮里并发到达的其它流
       （子代理 / 续跑轮）的正文 / 工具不参与本流收口，否则每来一块就断一段
     · text      → say 段 ：收到 say-end（正文块收尾）或本流开口即封口
     · tool      → 只挂 callId，不再往思考文本里混「🔧 工具名」
     · error     → err 段
   切段依据是网关新字段 turn/step 与 say-end 事件；老网关不给这些字段时统一按
   step 0 归段，退化成「一段 think + 一段 say」的旧语义，渲染层无需分版本兼容。 */
function traceRunKey(runKey) {
  return String(runKey || "default");
}
function traceNum(v, fallback) {
  const n =
    typeof v === "string" && v.trim() !== ""
      ? Number(v)
      : typeof v === "number"
        ? v
        : NaN;
  return Number.isFinite(n) ? n : fallback;
}
/* 新开一轮：该 runKey 的轨迹从零开始（同名 runKey 串行复用，不残留上一轮） */
function traceReset(runKey) {
  S.runTrace = S.runTrace || {};
  const tr = {
    items: [],
    /* 这条轨迹的运行键（节点 id / agent:<会话 id> / assist）：段收口时回调宿主
       （见 traceCloseThink 的 dshOnThinkClosed）要用它认领是哪一条会话的轨迹。 */
    key: traceRunKey(runKey),
    turn: 0,
    step: 0,
    /* 会话轮号（本次需求）：第 N 轮 = 该会话里用户第几次发送，由调用方随 opts.round 传进来，
       轮头编号只认它 —— 网关的 turn 是「模型往返次数」，一次发送里调几次工具就会 +1，
       按它分轮会把同一次发送的正文与工具调用拆到不同轮里去（见 dshRunTask 起始处的落号）。 */
    round: 0,
    /* 当前开放段所属的 `${turn}:${step}`、正在增长的思考段下标、按「流键」记的工具
       调用计数（判「思考增量是否还是同一条流」）与可续写正文标记。
       流键 = 网关给的会话 id（e.sid，并发子代理 / 续跑轮会各带各的），老网关没有就
       退化成 `turn:step`。同一轮里并发流的事件会交错到达，靠它区分，避免别的流的
       正文 / 工具把这条流的思考段切碎。 */
    _seg: "0:0",
    _thinkIdx: -1,
    _toolSeq: Object.create(null),
    _openSay: false,
    _calls: Object.create(null),
    /* 本次「开一轮」的时刻（本次需求 · 每步 token 丢失修复）：usage 明细现在**自带
       轮号 + 步号**（app-assist.js 的 usage 分支 → tokUsageStepNote），而每步明细挂在
       会话对象上（st._usageSteps）；同名 runKey 被连续复用（「立即终止 + 立刻重发」等）
       时，采集侧靠这个时刻判断「轨迹已新开一轮 → 上一轮的明细作废」，不必在 reset
       路径上再去够会话对象（本函数拿不到 st）。 */
    resetAt: Date.now(),
  };
  S.runTrace[traceRunKey(runKey)] = tr;
  return tr;
}
function traceOf(runKey) {
  S.runTrace = S.runTrace || {};
  const k = traceRunKey(runKey);
  return S.runTrace[k] || traceReset(k);
}
/* 思考碎片阈值：模型逐步思考时每步只吐十几 / 几十个字。规则是「够长才收口」——
   一段思考写到本阈值，遇到工具调用 / 换 step 就封口，时间线保留「思考 → 工具 →
   思考」的交替；没写够就保持开放，让后续 step 的思考继续并进来，避免攒出成排
   「◉ 思考 · 8 字」的小块。只为减少 DOM 段数与整表重绘，不改变文本内容。 */
const THINK_TINY_CHARS = 64;
/* 把思考增量并进当前段：同一条思考流的增量原样相接（reasoning-delta 是逐块增量，
   插任何字符都会把字词拆开）；跨 step / 跨工具 = 另一段思考，用换行分隔。
   接缝任一侧已有空白则不重复插换行，避免出现双换行。 */
function joinThinkText(prev, body, sameStream) {
  const a = String(prev == null ? "" : prev);
  const b = String(body == null ? "" : body);
  if (!a) return b;
  if (!b) return a;
  if (sameStream) return a + b;
  if (/\s$/.test(a) || /^\s/.test(b)) return a + b;
  return a + "\n" + b;
}
/* 流键：区分同一轮里并发到达的事件流（网关带会话 id 时按会话分，老网关退化成
   按 `turn:step` 分）。思考增量、工具调用计数都按它记账。 */
function traceStreamKey(e, turn, step) {
  const sid = e && e.sid != null ? String(e.sid) : "";
  return sid ? "s:" + sid : turn + ":" + step;
}
/* 某条流上已发生过的工具调用次数（判「思考增量还是不是同一条流」） */
function traceToolSeq(tr, key) {
  return (tr && tr._toolSeq && Number(tr._toolSeq[key])) || 0;
}
/* 当前仍开放的思考段（下标由 tracePush 维护） */
function traceThinkOpenItem(tr) {
  if (!tr || !tr.items || tr._thinkIdx < 0) return null;
  const it = tr.items[tr._thinkIdx];
  return it && it.k === "think" && it.open === true ? it : null;
}
/* 这个事件是否属于「当前开放思考段」那条流：决定它能不能收口该段。
   有会话 id 就按 id 判；没有就只认同一步的事件 —— 这样另一条并发流（子代理 /
   续跑轮）的正文 / 工具不会把这条流的思考段切成一堆几个字的小块。 */
function traceThinkEventSameStream(tr, e, turn, step) {
  const it = traceThinkOpenItem(tr);
  if (!it || it.turn !== turn) return false;
  const sid = e && e.sid != null ? String(e.sid) : "";
  if (it.sid || sid) return (it.sid || "") === sid;
  return it.step === step;
}
/* 边界（工具调用 / 换 step）处收口当前思考段：只有已经写够阈值才收口 —— 够长的
   思考本就该与工具调用交替成块；没写够就保持开放，让后续 step 的思考继续并进来
   （否则每步十几字的碎片会散成几十个块）。返回是否收口。 */
function traceThinkCloseIfBig(tr) {
  if (!tr || !tr.items) return false;
  const idx = tr._thinkIdx;
  const it = idx >= 0 ? tr.items[idx] : null;
  if (!it || it.k !== "think") return false;
  if (String(it.text || "").length < THINK_TINY_CHARS) return false;
  traceCloseThink(tr);
  return true;
}
/* 收口当前开放的思考段：清掉「仍在流式增长」标记（渲染层据此认流式尾段），
   turn 切换、同一条流开口说话 / 报错、以及写够阈值后过边界（traceThinkCloseIfBig）
   时调用，下一段思考另起一段。 */
function traceCloseThink(tr) {
  if (!tr) return;
  const idx = tr._thinkIdx;
  const it = idx >= 0 && tr.items ? tr.items[idx] : null;
  const wasOpen = !!(it && it.k === "think" && it.open === true);
  if (it && tr.items) it.open = false;
  tr._thinkIdx = -1;
  /* 一段思考真的收口了 → 通知宿主补落一次盘（会话侧把轮中快照从 2s 放到 5s，
     靠这一下保证「一次思考写完就已经在盘上」）。回调是可选钩子：节点 / 助手等
     没有定义它的运行照旧什么都不做。 */
  if (wasOpen && typeof dshOnThinkClosed === "function") {
    try {
      dshOnThinkClosed(String(tr.key || ""));
    } catch (_) {}
  }
}
/* 收口当前开放的正文段（与 traceCloseThink 对称）：清掉段上的「仍在流式增长」标记。
   渲染层据此区分「还在逐 token 增长的尾段」与「已定稿的正文段」——定稿段一律按
   markdown 渲染（见 app-assist.js agentLiveSegsEl），否则会话最终答复（按定义就是
   最后一个正文段）会一直停在未渲染原文的状态，直到本轮整体重绘才变回来。
   所有原本把 tr._openSay 置 false 的地方（say-end 收尾 / 换 turn / 换 step / 调工具 /
   报错）都改走这里：语义不变，额外把最后那个 say 段标记为已定稿。 */
function traceCloseSay(tr) {
  if (!tr) return;
  tr._openSay = false;
  const items = tr.items;
  const last = items && items.length ? items[items.length - 1] : null;
  if (last && last.k === "say" && last.open !== false) last.open = false;
}
/* ── 续跑起步前「切开」思考段：上一段收口，新一轮的思考另起一段（一段都不删）──
   续跑轮（keepTrace）按续跑契约不 reset 轨迹：已经写出来的**正文**必须留在轨迹里，
   归档段才能还原「前半 + 续写后半」（见 traceSegmentsOf / dshMsgSegsViewable）。
   思考段同理必须留：它是这一轮**已经发生过**的过程记录，随消息落进
   msg.reasoning / msg.segments 存档（需求「一轮结束后不要自动隐藏或删除思考」）。
   旧口径在续跑起步时把 think 段整段摘掉 —— 那是**错误移除**：用户已经看到的思考
   会从时间线上消失，而且再也归档不回来（正文留着、思考没了的怪状态）。
   真正的病根是「新思考并进旧段」：续跑轮沿用同一 runKey、同一份轨迹，
   traceThinkOpenItem 会把新推理并进那条仍开放的旧思考段（traceText('think') = 旧 + 新），
   界面上看起来就是「思考框挂着上一失败轮的旧思考」。所以这里只做**切开**：
   把当前开放的思考段收口（open=false → 渲染成一块独立的折叠块），段下标复位，
   下一段思考自会另起一块 —— 旧思考原样可回看，新思考也不再与它混成一段。
   判据 = opts.resumeSession（真·续跑起步）：长任务纠错轮那类 keepTrace 不带
   resumeSession，不在这里切。 */
function traceSplitThink(runKey) {
  const tr = S.runTrace && S.runTrace[traceRunKey(runKey)];
  if (!tr || !Array.isArray(tr.items) || !tr.items.length) return tr || null;
  /* 只收口、不复位工具记账：callId 去重表与逐流工具计数跨续跑轮继续有效
     （复位会让续跑轮重复上报的同一次工具调用又落一段）。 */
  traceCloseThink(tr);
  /* 「正文仍在续写」标记按末段重算：末段仍是那条没收口的 say 就保留
     （续跑轮的正文接回「前半 + 续写后半」的同一条）；末段已被工具 / 错误 / 思考
     收过口（此时 open 已是 false）自然判 false，续跑轮的正文另起一段。 */
  const last = tr.items.length ? tr.items[tr.items.length - 1] : null;
  tr._openSay = !!(last && last.k === "say" && last.open === true);
  tr._seg = tr.turn + ":" + tr.step;
  return tr;
}
/* 追加一条轨迹事件。kind = think | say | tool | err；say-end / turn / step 只封口不成段 */
function tracePush(runKey, kind, txt, ev) {
  if (!kind) return null;
  const tr = traceOf(runKey);
  const e = ev || {};
  /* 段的真实起始时刻（本次需求「时间应当在每一项」）：事件**到达**这一刻记一次，
     与工具调用记录（app-assist.js 的 st._liveTools[].at = Date.now()）同一口径 ——
     网关事件本身不带时间戳，这里不拿 turn/step 之类的序号去推算时刻。
     只在**新起一段**时写：后续增量续写同一段时不覆盖，段上留的是它开头那一刻。 */
  const atNow = Date.now();
  if (kind === "say-end") {
    traceCloseSay(tr);
    return null;
  }
  if (kind === "turn" || kind === "step") {
    /* 边界事件在老网关 / session-event 透传里可能不带 turn/step 数字：
       这里只负责封口，真正的数字由随后第一个增量事件带进来。
       换 turn 一律收口思考段；同轮内的 step 边界不在这里收口 —— 交给增量事件
       按「同一条流」判定（见 traceThinkEventSameStream），否则另一条并发流换 step
       也会把这条流的思考段切碎。 */
    if (kind === "turn") {
      tr.turn = traceNum(e.turn, tr.turn);
      traceCloseThink(tr);
    } else tr.step = traceNum(e.step, tr.step);
    traceCloseSay(tr);
    return null;
  }
  const turn = traceNum(e.turn, tr.turn);
  const step = traceNum(e.step, tr.step);
  if (turn !== tr.turn) traceCloseThink(tr);
  tr.turn = turn;
  tr.step = step;
  const seg = turn + ":" + step;
  if (seg !== tr._seg) {
    tr._seg = seg;
    traceCloseSay(tr);
  }
  const items = tr.items;
  const last = items[items.length - 1];
  const callId = e.callId == null ? "" : String(e.callId);
  if (kind === "tool-prep") {
    /* 准备态（本次需求）：同一个 callId 反复刷新同一项 —— 参数还在流进来，
       卡片先在时间线上占住位置，显示「正在准备内容 N KB」。
       注意**不写 tr._calls**：那是「这条调用已经成段」的去重账，真 tool/call 到了还得成段。 */
    if (!callId) return null;
    const bytes = Math.max(0, Number(e.bytes) || 0);
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i];
      if (it && it.k === "tool" && String(it.callId || "") === callId) {
        it.prep = { bytes, name: String(e.name || it.name || "") };
        if (!it.name && e.name) it.name = String(e.name);
        return it;
      }
    }
    if (last && last.k === "say" && last.open) traceCloseSay(tr);
    const nit = {
      k: "tool",
      text: "",
      step,
      callId,
      at: atNow,
      name: String(e.name || ""),
      prep: { bytes, name: String(e.name || "") },
    };
    items.push(nit);
    return nit;
  }
  if (kind === "ctx") {
    /* 上下文注入行（本次需求）：只占一条普通段落，不参与正文拼接
       （dshMsgSegsViewable 只按 say 段重建正文，故不影响该判据）。 */
    const note = String(txt || "").trim();
    if (!note) return null;
    if (last && last.k === "ctx" && last.text === note) return last;
    traceCloseSay(tr);
    const cit = {
      k: "ctx",
      text: note,
      step,
      callId: "",
      at: atNow,
      ctxKind: e.ctxKind ? String(e.ctxKind) : "change",
      names: e.names || null,
    };
    items.push(cit);
    return cit;
  }
  if (kind === "compact") {
    /* 自动压缩（任务 3/8）：网关的 compaction 帧按 phase 分三拍到达，同一次压缩共用
       一个段 —— start 起行（「正在压缩上文…」），summary 就地补统计与摘要正文，
       end 只负责收口（带 error 时另起一条失败段）。
       本段**不参与正文拼接**（dshMsgSegsViewable 只认 say / err），压缩失败也不写进
       会话正文：它是过程记录，不是模型的答复。 */
    const phase = String(e.phase || "");
    const lastCompact = () => {
      for (let i = items.length - 1; i >= 0; i--) {
        const x = items[i];
        if (x && x.k === "compact") return x;
      }
      return null;
    };
    const prevC = lastCompact();
    if (phase === "summary") {
      /* 摘要落在 start 那个段上（没有 start 就自建一条：老网关 / 丢帧时也留得下） */
      const it =
        prevC && prevC.phase !== "error" && prevC.phase !== "summary"
          ? prevC
          : null;
      const target =
        it ||
        (() => {
          const n = { k: "compact", text: "", step, callId: "", at: atNow, phase: "start" };
          items.push(n);
          return n;
        })();
      target.phase = "summary";
      target.text = String(e.text || "");
      target.shadowedCount = Math.max(0, Number(e.shadowedCount) || 0);
      target.shadowedTokenCount = Math.max(0, Number(e.shadowedTokenCount) || 0);
      target.provider = String(e.provider || "");
      target.model = String(e.model || "");
      target.usage = e.usage && typeof e.usage === "object" ? e.usage : null;
      target.tools = Array.isArray(e.tools) ? e.tools : [];
      traceCloseSay(tr);
      return target;
    }
    if (phase === "end") {
      const err = String(e.error || "");
      if (!err) {
        if (prevC && prevC.phase !== "error") prevC.doneAt = atNow;
        return prevC || null;
      }
      traceCloseSay(tr);
      /* 只起了头就失败（没有摘要）：把那条「正在压缩上文…」就地改成失败行 ——
         不留下一条永远转不动的进行中行，也不并出两条。 */
      if (prevC && prevC.phase === "start") {
        prevC.phase = "error";
        prevC.text = err;
        prevC.doneAt = atNow;
        return prevC;
      }
      const n = {
        k: "compact",
        text: err,
        step,
        callId: "",
        at: atNow,
        phase: "error",
        doneAt: atNow,
      };
      items.push(n);
      return n;
    }
    /* phase = start（以及没有 phase 的兜底帧）：同一次压缩重复到达只起一行 */
    if (prevC && prevC.phase === "start" && !prevC.doneAt) return prevC;
    traceCloseSay(tr);
    const it = { k: "compact", text: "", step, callId: "", at: atNow, phase: "start" };
    items.push(it);
    return it;
  }
  if (kind === "tool") {
    if (callId && tr._calls[callId]) return null;
    if (callId) tr._calls[callId] = 1;
    const tKey = traceStreamKey(e, turn, step);
    tr._toolSeq[tKey] = traceToolSeq(tr, tKey) + 1;
    /* 够长的思考在「本流」的工具调用处收口 → 保留「思考 → 工具 → 思考」的交替
       时间线；过短的保持开放，本流下一步的思考继续并回来（见 traceThinkCloseIfBig）。
       另一条并发流的工具调用不碰这条流的思考段。 */
    if (traceThinkEventSameStream(tr, e, turn, step)) traceThinkCloseIfBig(tr);
    /* 工具调用截断的是「正文」续写：已写出来的正文段先收口定稿再落工具段
       （顺序不能反 —— traceCloseSay 认出的是当时最后那一条 say 段）；
       思考段的开合交给上面的收口判定。 */
    traceCloseSay(tr);
    const it = { k: "tool", text: "", step, callId, at: atNow };
    items.push(it);
    return it;
  }
  if (kind === "err") {
    const msg = String(txt || "");
    if (!msg) return null;
    if (traceThinkEventSameStream(tr, e, turn, step)) traceCloseThink(tr);
    if (last && last.k === "err" && last.step === step) {
      last.text += (last.text ? "\n" : "") + msg;
      return last;
    }
    traceCloseSay(tr);
    const it = { k: "err", text: msg, step, callId, at: atNow };
    items.push(it);
    return it;
  }
  if (kind === "steer") {
    /* 轮内插话（本次需求 · 用户口径「插话应当插入会话中，而不是在整个会话的前面或后面」）：
       它是**时间线上的一项**，落在插话发生的这一刻 —— 之前的思考 / 正文就地收口（之后
       产生的思考 / 工具 / 正文另起一段、排在它下面），于是会话读起来是
       「…过程 → ⚡插话 → 之后的过程与答复」，而不是被挪到整段会话的开头或末尾。
       不参与正文拼接（dshMsgSegsViewable 只认 say / err），随本轮段快照落盘。 */
    const msg = String(txt || "").trim();
    if (!msg) return null;
    traceCloseThink(tr);
    traceCloseSay(tr);
    const it = { k: "steer", text: msg, step, callId: "", at: atNow };
    items.push(it);
    return it;
  }
  if (kind !== "think" && kind !== "say") return null;
  const body = String(txt || "");
  if (!body) return null;
  if (kind === "think") {
    /* 只并进「当前仍开放」的思考段（下标由 traceThinkCloseIfBig 维护）：段一收口，
       下一段思考就另起一块 —— 于是「思考 → 工具 → 思考」的交替得以保留，而没写够
       阈值的小段会一直开放、把后续 step 的碎片吸进来，不会散成几十个小块。
       并发流（子代理 / 续跑轮）交错到达时也并进同一段：老网关不给会话 id 就分不清
       哪条流，宁可并在一起，也绝不能每来一个碎片就断一段 —— 那正是「思考被拆成几个
       字」的成因。段上记着自己的 turn/step/sid 与工具计数，供收口 / 分隔判定。 */
    const sid = e.sid != null ? String(e.sid) : "";
    let it = traceThinkOpenItem(tr);
    /* 同一条流换 step = 另一段推理：已经写够的收口，让它与后续工具 / 思考交替；
       还没写够的保持开放，继续并进来（防碎片）。 */
    if (it && it.step !== step && (it.sid || "") === sid && traceThinkCloseIfBig(tr))
      it = null;
    if (it) {
      /* 同一条思考流的增量：还在同一 turn+step、且自上次追加以来这条流没发生过工具
         调用。这种必须原样相接 —— reasoning-delta 是逐块增量，插空格会把「字与词」
         拆开（正是「字符间被插入空格」的成因）；跨 step / 跨工具才是另一段思考，
         换行分隔。 */
      const seq = traceToolSeq(tr, traceStreamKey(e, turn, step));
      const sameStream =
        it.step === step &&
        (it.sid || "") === sid &&
        (Number(it.toolSeq) || 0) === seq;
      it.text = joinThinkText(it.text, body, sameStream);
      it.step = step;
      it.toolSeq = seq;
      return it;
    }
    const nit = {
      k: "think",
      text: body,
      step,
      turn,
      callId: "",
      at: atNow,
      open: true,
      sid,
      toolSeq: traceToolSeq(tr, traceStreamKey(e, turn, step)),
    };
    items.push(nit);
    tr._thinkIdx = items.length - 1;
    /* 思考段一旦插进来，「正文仍在续写」的状态就作废（走唯一收口出口，不另写一处
       赋值）：否则之后的正文会拿末段（think）去判「还能接回那条 say 吗」而失败，
       于是同一句正文被切成两段。 */
    traceCloseSay(tr);
    return nit;
  }
  /* 正文段：同一条流开口（真的写了非空白字符）= 该流思考收口，之后的思考另起一段。
     纯空白增量（适配器在思考之间夹的换行）不算开口，不打断当前思考段；另一条并发流
     的正文（step 不同 / 会话 id 不同）同样不打断 —— 那正是「思考被拆成几个字」的成因。 */
  if (String(body).trim() && traceThinkEventSameStream(tr, e, turn, step))
    traceCloseThink(tr);
  if (tr._openSay && last && last.k === "say") {
    last.text += body;
    return last;
  }
  const it = { k: "say", text: body, step, callId: "", at: atNow, open: true };
  items.push(it);
  tr._openSay = true;
  return it;
}
/* 某一类轨迹的全文（think / say / err）：段与段之间空一行，便于按步折叠展示 */
function traceText(runKey, kind) {
  const tr = S.runTrace && S.runTrace[traceRunKey(runKey)];
  if (!tr || !kind) return "";
  return tr.items
    .filter((it) => it.k === kind && it.text)
    .map((it) => it.text)
    .join("\n\n");
}
/* ── 消费侧统一口径：节点输出区 / 会话正文 / 助手侧栏都从这里取分段文本 ──
   正文（say）按段显示、段间保留空行；错误段以「⚠ 」段落附在尾部，与旧的
   _pendingAnswer 追加口径一致（stripStreamErrors 仍能整行剥掉）。
   没有轨迹时（非 dsh 运行 / 异常路径）回退到调用方给的旧缓冲，显示不退化。 */
function traceSayDisplay(runKey, fallback) {
  const body = traceText(runKey, "say");
  const errs = traceText(runKey, "err")
    .split("\n\n")
    .filter(Boolean)
    .map((s) => "⚠ " + s)
    .join("\n\n");
  const out = body && errs ? body + "\n\n" + errs : body || errs;
  return out || String(fallback || "");
}
/* 思考（think）按段文本；老缓冲里可能残留「🔧 工具名」行，抹掉后再返回 */
function traceThinkDisplay(runKey, fallback) {
  return traceText(runKey, "think") || stripToolLines(String(fallback || ""));
}
/* 兼容旧版内存缓冲：思考流曾把「🔧 工具名」混进正文，这里按行剔除 */
function stripToolLines(t) {
  const s = String(t || "");
  if (!s || s.indexOf("🔧") < 0) return s;
  return s
    .split("\n")
    .filter((l) => !/^\s*🔧/.test(l))
    .join("\n");
}
/* 分段快照：think / say / err 带正文，tool 只留 callId 与 step（工具明细在 m.tools），
   每段另带这一轮的会话轮号 round（本次需求，见 traceSegmentsOf 内的注释）。
   随助手消息存档，重绘后仍能按同一步序还原「思考 · 正文 · 工具」的交替。
   只有 say / err 过限长闸；think 整段照收 —— 需求「一轮结束后不要自动隐藏或删除
   思考」，裁剪 / 丢弃思考段就是思考从会话里消失。 */
const TRACE_SEG_MAX_CHARS = 60000;
function traceSegmentsOf(runKey) {
  const tr = S.runTrace && S.runTrace[traceRunKey(runKey)];
  if (!tr || !Array.isArray(tr.items) || !tr.items.length) return [];
  /* 段快照带上这一轮的会话轮号（本次需求）：落盘后重画仍按「第 N 轮」分组。
     轨迹上没有轮号（老数据 / 非会话运行）就写 null —— 读取端据此保留「全部」兜底，
     绝不按消息顺序推断轮号（用户口径）。 */
  const round = traceNum(tr.round, 0) || null;
  const out = [];
  let budget = TRACE_SEG_MAX_CHARS;
  for (const it of tr.items) {
    /* 每段带上它自己的**真实起始时刻**（本次需求「时间应当在每一项」）：
       段一旦落盘，重开会话后每项左侧照样显示各自的秒级时刻；老存档没有这个字段的
       段拿不到（渲染层回落显示所属消息时刻并注明，绝不拿顺序推算时刻）。 */
    const at = Number(it.at) || 0;
    if (it.k === "tool") {
      out.push({ k: "tool", step: it.step, callId: it.callId || "", round, at });
      continue;
    }
    /* 自动压缩段（任务 3/8）：无正文的阶段（start / end）也要落盘，否则重启后
       「这次压缩过」这件事就没了；摘要正文与统计照实际有值才写。 */
    if (it.k === "compact") {
      let ctext = String(it.text || "");
      if (ctext) {
        if (budget <= 0) ctext = "";
        else if (ctext.length > budget) {
          ctext = ctext.slice(0, budget);
          budget = 0;
        } else budget -= ctext.length;
      }
      const c = {
        k: "compact",
        step: it.step,
        round,
        at,
        phase: String(it.phase || "start"),
      };
      if (ctext) c.text = ctext;
      if (Number(it.shadowedCount) > 0) c.shadowedCount = Number(it.shadowedCount);
      if (Number(it.shadowedTokenCount) > 0)
        c.shadowedTokenCount = Number(it.shadowedTokenCount);
      if (it.provider) c.provider = String(it.provider);
      if (it.model) c.model = String(it.model);
      if (it.usage && typeof it.usage === "object") c.usage = it.usage;
      if (Array.isArray(it.tools) && it.tools.length)
        c.tools = it.tools.slice(0, 20).map((t) => ({
          name: String((t && t.name) || ""),
          result: String((t && t.result) || "").slice(0, 500),
        }));
      if (Number(it.doneAt) > 0) c.doneAt = Number(it.doneAt);
      out.push(c);
      continue;
    }
    let text = String(it.text || "");
    if (!text) continue;
    if (it.k !== "think") {
      if (budget <= 0) continue;
      if (text.length > budget) {
        text = text.slice(0, budget);
        budget = 0;
      } else {
        budget -= text.length;
      }
    }
    out.push({ k: it.k, step: it.step, text, round, at });
  }
  return out;
}

/* 段快照落盘共用：先过限长闸（app-assist.js 的 agentSegsForDisk，未加载时原样），
   再确认这些段能按时间线还原出与 content 完全一致的正文才留下，
   避免对不上号的段白占存档。调用时机：msg.content 已写好。 */
function attachTraceSegments(msg, runKey) {
  if (!msg || !runKey) return msg;
  let segs = traceSegmentsOf(runKey);
  if (segs.length < 2) return msg;
  if (typeof agentSegsForDisk === "function") segs = agentSegsForDisk(segs);
  if (!segs || segs.length < 2) return msg;
  msg.segments = segs;
  /* 正文对不上（say 段被单段上限截过 / 老数据裁过）时的旧口径是**整份 delete msg.segments**
     —— 那等于把这一轮的时间线（含全部思考段）一起丢掉：思考不再随消息存档，重绘后会话里
     就只剩正文，用户看到的正是「思考内容被移除了」。
     新口径分两种，绝不整份丢：
       · 段里还有思考 → 留着，只标 _segNoBody（渲染层据此不拿段重建正文，见 app-assist 的
         dshMsgSegsViewable / dshMsgBlock：正文走 m.content，思考照旧按段渲染）；
       · 段里没有思考（只有对不上的 say / err）→ 段本身没信息量，仍按旧口径丢掉。 */
  if (typeof dshMsgSegsViewable === "function" && !dshMsgSegsViewable(msg)) {
    const hasThink = segs.some((s) => s && s.k === "think" && String(s.text || "").trim());
    if (!hasThink) delete msg.segments;
    else msg._segNoBody = true;
  }
  return msg;
}
/* 网关事件 → 轨迹：在 dshRunTask 内统一喂，节点 / 会话 / 助手共用同一套切段规则 */
function traceFeedEvent(runKey, type, d) {
  const e = d || {};
  if (type === "reasoning") {
    if (e.text) tracePush(runKey, "think", e.text, e);
  } else if (type === "text") {
    if (e.text) tracePush(runKey, "say", e.text, e);
  } else if (type === "say-end") {
    tracePush(runKey, "say-end", "", e);
  } else if (type === "tool") {
    tracePush(runKey, "tool", "", e);
  } else if (type === "tool-preparing") {
    /* 工具准备态（本次需求 · 对齐上游 preparing 阶段）：参数还在流进来时先占一行卡片，
       显示「正在准备内容 N KB」。同一个 callId 会被多次刷新，只更新那一项、不新起段。 */
    tracePush(runKey, "tool-prep", "", e);
  } else if (type === "compaction") {
    /* 自动压缩（任务 3/8）：网关把 compaction/start · summary · end 转成专用帧
       compaction（phase 区分三段，见 dsh/gateway/gateway.mjs 的 mapNotification）。
       它落成一条 k:'compact' 的过程段，随 m.segments 一起落盘 —— 重启后仍可回看。 */
    tracePush(runKey, "compact", "", e);
  } else if (type === "error") {
    if (e.message) tracePush(runKey, "err", String(e.message), e);
  } else if (type === "session-event") {
    const t = e.type;
    if (t === "turn/start" || t === "turn/end")
      tracePush(runKey, "turn", "", e.data || {});
    else if (t === "step/start" || t === "step/end")
      tracePush(runKey, "step", "", e.data || {});
    else if (t === "developer/message") {
      /* 上下文注入行（本次需求 · 对齐上游 context 行）：上游 Chat 默认不显示普通上下文注入，
         只在**工具集发生变化**时留一行（dsh-client-ui-chat 的 chat-visibility 口径）。
         这里只认工具增删两类块，其余（普通 developer 指令）照上游一并隐藏。 */
      const note = traceContextNoteOf(e.data);
      if (note) tracePush(runKey, "ctx", note.text, { ctxKind: note.kind, names: note.names });
    }
  }
}

/* developer/message 里的「工具增删」摘要：抽不出工具增删就返回 null（整行不显示）。
   块形状见 @deepseek-ai/dsh-llm/types 的 ToolAdditionBlock / ToolRemovalBlock
   （type: 'tool-addition' | 'tool-removal' + toolName），上游文案见 dsh-client-ui-chat
   的 message.toolAdded / message.toolRemoved / message.toolsAdded / message.toolsChanged。 */
function traceContextNoteOf(data) {
  const msg = data && (data.message || data);
  const blocks = Array.isArray(msg && msg.content) ? msg.content : [];
  const added = [];
  const removed = [];
  for (const b of blocks) {
    if (!b || typeof b !== "object") continue;
    const nm = b.toolName == null ? "" : String(b.toolName);
    if (!nm) continue;
    if (b.type === "tool-addition") added.push(nm);
    else if (b.type === "tool-removal") removed.push(nm);
  }
  if (!added.length && !removed.length) return null;
  return {
    kind: added.length && removed.length ? "change" : added.length ? "add" : "remove",
    text: added.join("\n") + (added.length && removed.length ? "\n" : "") + removed.join("\n"),
    names: { added, removed },
  };
}

/* 运行一次 agent 任务；返回最终文本。onEvent(type, data) 观察流式事件。 */
/* ---------- 出错自动重发（宿主侧最外层重试 · 需求「429 不要跳过下一个任务」） ----------
 * 网关一次 error = 整轮失败。旧行为：会话落一条「（错误：…）」就完事，计划执行器
 * 把这一项记为 failed 并**直接接着跑下一项** —— 用户看到的是「429 一响，任务全跳过」。
 * 现在在最外面补一道闸：一次运行失败 → 等一会儿 → **原样重发这一轮**（同 input、同 runKey、
 * 同轨迹口径；重发那一轮开头 traceReset 会把上一轮的部分正文与 ⚠ 错误行一起清掉），
 * 最多 DSH_RETRY_MAX 次。等待窗口里这一轮仍算「在跑」：计划不会往下走、用户新消息
 * 照旧进发送队列、左下角运行队列仍然挂着这条会话 —— 正是「不跳过，等一会儿重发」。
 * 绝不重发的两种情形：
 *   · 用户主动终止（错误文案是取消类 / 节点 _aborted / 等待中被 ■ 打断）；
 *   · 重发也不可能变好的配置类错误（没配 API Key、任务内容为空、工作范围受限）。
 * 引擎内部另有一层 @deepseek-ai/dsh-llm-retry（按服务商 retryPolicy，见 cordis.yml），
 * 那一层管单次模型请求；本层管「整轮消息」，两者互不替代。
 * ---------- 优先续跑（重发闸的新默认 · 「原样重发」退为兜底） ----------
 * 整轮重发的代价是前功尽弃：模型上下文从零重建，已经写出来的几千字白烧一遍 token。
 * 现在重发前先试着接着写：
 *   · dshRunOnce 捕获网关报回的本轮 dsh 会话 id（session 帧，以及 done / error 上的
 *     data.sessionId），连同这一轮的配置指纹 sig 存进 S._runSession[runKey]，
 *     本轮成功结束后清掉该键；
 *   · 失败要重发时：会话在、指纹没变 → 下一 attempt 发
 *     dshResumeDirective 的「从中断处接着写」指令 + resumeSession，运行时沿用原上下文
 *     （见 dsh/DESIGN.md 断点续跑契约），不再重发任务原文；已累计的正文以 seedText
 *     带进 dshRunOnce，所以返回给调用方的仍是整轮完整正文；keepTrace 让失败轮的
 *     轨迹不被抹掉，归档段仍能还原「前半 + 续写后半」；
 *   · 续不上（没抓到会话 / 指纹变了）就退回上面的整轮重发；
 *   · 「一个字都还没写出来」**不算**续不上（本次修复）：模型常常先发思考 / 工具调用、
 *     正文一个字没落就在流里报错（典型现场 `DeepSeek Messages stream: tool input is
 *     invalid JSON`），此时会话里已经有这一轮的用户任务、以及此前跑完的工具结果 ——
 *     整轮重发等于把中断前的全部内容（工具调用与其结果、上下文）丢掉重跑一遍，正是
 *     用户报的「整轮会话完全重跑」。会话真没落盘时网关会回 RESUME_UNAVAILABLE，
 *     宿主立刻退回整轮重发，不需要宿主侧先猜；
 *   · 网关点名 RESUME_UNAVAILABLE（会话不可续跑：盘上无日志、或运行时经 session/resume
 *     握手也恢复不了 —— 宿主只认这个前缀，见 dshResumeUnavailable）时立刻用原始 input
 *     整轮重发；老网关没有握手桥、原样透传运行时 id collision（见 dshResumeCollision）
 *     时同样整轮重发，且这一次不计入 DSH_RETRY_MAX 预算 —— 它只是续不上，不是又
 *     失败了一次。（续跑三态：同进程复用 / 跨进程盘上恢复 / 整轮重发兜底，见
 *     dsh/DESIGN.md「断点续跑契约」。） */
const DSH_RETRY_FIRST_DELAY_MS = 30000; /* 需求指定：首次错误（如 429）等 30 秒后重新发送 */
const DSH_RETRY_AGAIN_DELAY_MS = 60000; /* 需求指定：第二次起每次等 1 分钟再重新发送 */
/* 重发前的等待窗口随重试次数递增：第 1 次错等 30 秒（给限流 / 瞬时故障缓一缓），
   第 2 次起等 1 分钟（连续失败说明上游吃紧，留更长间隔）。tryIndex 为当前第几次重发（1 起）。 */
function dshRetryDelayMs(tryIndex) {
  return tryIndex <= 1 ? DSH_RETRY_FIRST_DELAY_MS : DSH_RETRY_AGAIN_DELAY_MS;
}
const DSH_RETRY_MAX = 5; /* 上限：持续限流也不能无限占着这一轮 */
const DSH_RESUME_UNAVAILABLE = /^RESUME_UNAVAILABLE\b/; /* 网关固定的「不可续跑」标记 */

/* 续跑点名的会话「盘上有日志但接不上」（运行时侧 id collision）：dsh-session-persistence
   在会话/created 时发现盘上旧日志与实时会话的前缀对不上，会硬抛这几句。接入 session/resume
   桥（plugins/session-resume-server.mjs）后，续跑轮会先握手让运行时从盘上恢复（跨进程真续），
   同进程命中更是零开销 —— collision 只剩兜底路径才出现：老网关没有握手桥而回落 create
   语义（新 runtime 以「新会话 + 只有续跑指令的 seed」去碰盘上旧日志 → 冲突报错），或
   恢复被拒后仍落到 create 路径；即「文件在盘 ≠ 续得上」的最终形态。
   这类报文对宿主与 RESUME_UNAVAILABLE 同义：续不上 → 立即用原始 input 整轮重发，
   绝不拿同一个 dead id 连撞 5 次重发预算（用户只看到莫名 id collision 报错）。
   （三态与握手细节见 dsh/DESIGN.md「断点续跑契约」。） */
const DSH_RESUME_COLLISION = /\(id collision\)|persisted log on disk|does not match this live session|persisted at a different cwd|bound to a different live session/;

/* 报文是否属「运行时续不上」的 id collision 家族（网关新版本会先转译成
   RESUME_UNAVAILABLE 前缀；老网关原样透传时这里兜底识别） */
function dshResumeCollision(msg) {
  return DSH_RESUME_COLLISION.test(String(msg || ""));
}

/* 本轮配置指纹：原七项（workspace|model|provider|preset|effort|pure|maxTokens）
   + 网关 runtimeKey 的同源成分（见 dsh/gateway/gateway.mjs getRuntime →
   runtimeKey / provHash：apiKey secret、baseUrl、webSearchKey 前缀 ws:、persona
   hp:、工具集 tl:、envPatch 服务商密钥表、officialModels 官方可吃图模型清单）的稳定哈希。缺失字段一律按空串计
   （调用点只传它拿得到的值，如分节快照口径只传配置七项也合法）。
   指纹变了 = 这一次运行与那条会话不是同一套配置跑出来的，续跑会把别的配置的上下文
   灌进本轮，只能整轮重发。
   为什么必须带 runtimeKey 同源成分：网关的 runtime key 由上述全部成分拼成，任一
   成分漂移（密钥 / 端点 / 联网搜索 Key / 人设 / 工具集 / 服务商密钥表 / 官方模型清单）都会让网关
   另起一台新 runtime；此时若宿主侧签名还判「一致」、点名续跑那条旧会话，即使
   session/resume 握手能把旧日志从盘上恢复为 live，恢复出来的也是**旧配置的上下文**，
   与本轮不符 —— 等价于「假装续上，实则换配置冷起」（老网关/老运行时无握手桥时则
   直接撞 id collision）。把这些成分纳入签名后，漂移即判整轮重发，从根上杜绝该场景。 */
function dshRunSigOf(p) {
  return dbHash(
    [
      p.workspace || "",
      p.model || "",
      p.provider || "",
      p.preset || "",
      p.effort || "",
      p.pure ? 1 : 0,
      /* 按运行裁剪可见工具集（精简工具负载 / 用户声明与画布无关）：
         两者都改网关 runtime key 与固定前缀的 tools 段 → 漂移 = 换 runtime 冷起，
         必须进签名，否则会把「旧可见集的会话」当同配置续跑。 */
      p.lean ? 1 : 0,
      p.noCanvas ? 1 : 0,
      /* 真机调试档（应用开发会话）：网关 runtime key 的 ad: 成分 */
      p.appDebug ? 1 : 0,
      /* 开发调试档（mtnode_dev，扩展能力管理里的总开关）：网关 runtime key 的 dd: 成分 */
      p.devDebug ? 1 : 0,
      /* hideTools 名单通道：网关把规范后的名单打进 runtime key 的 hx: 指纹 */
      p.hide || "",
      p.maxTokens == null ? "" : p.maxTokens,
      /* ── runtimeKey 同源成分（对齐网关 getRuntime 的指纹输入）── */
      p.apiKey || "", /* runtimeKey 的 apiKey secret（sha1 前 12 hex 的原文输入） */
      p.baseUrl || "", /* runtimeKey 的 baseUrl */
      p.webSearchKey || "", /* provHash 的 ws:（联网搜索 Key，取原文） */
      p.persona || "", /* provHash 的 hp:（hostPersona 哈希的原文输入） */
      p.tools || "", /* provHash 的 tl:（工具描述子 JSON，取原文） */
      p.envPatch || "", /* provHash 的 envPatch（服务商密钥表 JSON，取原文） */
      p.officialModels || "", /* 官方可吃图模型清单 JSON（取原文；名单漂移 = 换 runtime） */
      p.chatBare ? 1 : 0,
    ].join("|"),
  );
}

/* 上一轮的服务端工具账本（msg.webTools 里 kind === "server-tool-calls" 的原样 data）：
   「阅读链接」的 call 带 signature —— 下一轮必须原样回传，否则那次抓取的正文会被上游
   静默丢掉且不报错（探针文档 §5 的 G1/G2 对照：带 signature 331 字符逐字命中，删掉只剩
   61 字的「我无法逐字引用」）。这里只做「取最近若干条 / 条数与字节双重封顶」，
   **一个字段都不改写**（不裁 signature、不扁平化、不排序）。
   三重上限的理由：signature 一条约 1904 字符，整份历史带上会白白撑爆每轮请求。 */
function dshWebToolReplayOf(st, opts) {
  const o = opts || {};
  const maxMsgs = Number(o.maxMsgs) || 8;
  const maxBlocks = Number(o.maxBlocks) || 24;
  const maxBytes = Number(o.maxBytes) || 64 * 1024;
  const msgs = st && Array.isArray(st.messages) ? st.messages : [];
  const pick = [];
  let seen = 0;
  for (let i = msgs.length - 1; i >= 0 && seen < maxMsgs; i--) {
    const m = msgs[i];
    if (!m || m.role !== "assistant" || !Array.isArray(m.webTools)) continue;
    let hit = 0;
    for (const b of m.webTools) {
      if (!b || b.kind !== "server-tool-calls" || !b.data) continue;
      pick.push(b.data);
      hit++;
    }
    /* 只算真带账本的那几条消息：空 webTools 不该占名额 —— 否则最近 8 条里挤进几条
       开着网却没搜的轮次，真正该回放的签名反而被挤出上限 */
    if (hit) seen++;
  }
  /* 从最近往前取，超上限就丢最老的（更早那几轮的 signature 已经不在上下文窗口里） */
  const out = [];
  let bytes = 0;
  for (let i = pick.length - 1; i >= 0; i--) {
    const d = pick[i];
    let size = 0;
    try {
      size = JSON.stringify(d).length;
    } catch (_) {
      size = 0;
    }
    if (out.length >= maxBlocks || (out.length && bytes + size > maxBytes)) break;
    out.unshift(d);
    bytes += size;
  }
  return out.length ? out : null;
}
/* 设置里的「精简工具负载」开关（默认关 → 行为与此前逐字一致）。唯一读点在
   dshRunOnce 拼 runParams.lean 处。开了它，运行时干脆不注册 mtnode_app /
   mtnode_vision（两者合计 ~4.9K 字符，每一步都随固定前缀重发一遍）。 */
function dshLeanToolsOn() {
  return !!(S.config && S.config.dsh && S.config.dsh.leanToolPayload);
}

/* 「扩展能力管理 → 开发调试」总开关（默认关）。开了它，每一轮都带 devDebug=1 →
   网关注册 mtnode_dev（自己起一只隔离调试实例 + CDP 驱动 + reload/restart 复验）。
   与 appDebug（mtnode_gui，只给应用开发会话）是两件事：那个点用户正在用的窗口，
   这个只碰 agent 自己 spawn 的那只，数据目录还有主进程侧的硬校验。 */
function dshDevToolsOn() {
  return !!(S.config && S.config.dsh && S.config.dsh.devTools);
}

/* lean / noCanvas 两个整档闸各自裁掉的名字（与 dsh/gateway/canvas-plugin.mjs 里的
   LEAN_DROP_WHEN_LEAN / CANVAS_FREE_DROP 同值 —— 那边是真源，改那边记得改这里）。
   宿主侧列这份只为「别把已经被整档闸裁掉的名字再重复写进 hideTools 名单」：重复不致错
   （注册口取并集），但会让网关那句「本轮不注册的工具」与「精简工具负载」说两遍。 */
const DSH_TOOLS_DROPPED_BY_LEAN = ["mtnode_app", "mtnode_vision"];
const DSH_TOOLS_DROPPED_BY_NO_CANVAS = [
  "mtnode_canvas_get",
  "mtnode_canvas_edit",
  "mtnode_app",
];
/* 开发绑定会话（Gate A）画布三件套全裁：mtnode_canvas_get 的整张快照、mtnode_app 的画布
   目录、以及 mtnode_canvas_edit 的建图 schema 对它都没有信息量（改代码读的是项目根真实
   文件）。本会话不读也不改画布 —— 不回写本节点的 note / devStatus / devFiles（见
   app-assist.js noRead 人设与任务书），因此 mtnode_canvas_edit 留着只是每步重发约 19K
   字符（schema 本身，约 7K token）。合计约 29K 字符/步不再重发。
   这份名单是 DSH_TOOLS_DROPPED_BY_NO_CANVAS 的子集：dshHiddenToolsFor 的 covered 判据
   会把 noCanvas 整档已裁的名字剔掉，两档同时成立时不会重复下发。 */
const DSH_TOOLS_DROPPED_BY_NO_READ = [
  "mtnode_canvas_get",
  "mtnode_canvas_edit",
  "mtnode_app",
];
/* 画布智能节点（agent_task / proc_text 智能模式）：读画布与「节点与连线」本轮放行
   （组输入注入的是节点 id 清单，模型得自己去取正文；用户明确要求时也该能建节点 / 接线），
   但**应用两件套仍然藏掉** —— 画布改名 / 删画布 / 装插件不属于节点该干的事。 */
const DSH_TOOLS_DROPPED_BY_NODE_AGENT = ["mtnode_app"];

/* 画布智能节点的本轮工具许可（随 run 参数下发，见 setRunToolPolicy）：
   · canvas_read / canvas_nodes 放行 —— 读画布、建节点与连线不再逐次弹审批；
     「动现有节点之前先问用户」由提示词纪律约束，不再靠审批卡；
   · 控制类节点 / 节点层（含改画布名）/ 绘图 / 排版与成组 = 询问；
   · 应用操作与删除画布 = 拒绝（mtnode_app 本轮也不注册）。
   这是节点运行的作用域策略，不写全局预设表 —— 助手 / 会话的许可口径一个字不动。 */
const NODE_AGENT_TOOL_POLICY = {
  canvas_read: "allow",
  canvas_nodes: "allow",
  canvas_control: "ask",
  canvas_super: "ask",
  canvas_draw: "ask",
  canvas_layout: "ask",
  app_ops: "deny",
  app_delete: "deny",
};

/* 按运行要隐藏的工具名（第三个闸：随 run 参数 hideTools 下发网关 → runtime key 的
   hx: 指纹 + spawn env MTNODE_HIDE_TOOLS → 注册口不注册 / mtnode-tool-visibility 插件
   在 agent 作用域 ctx.tools.restrict({deny}) 摘除）。判据主要来自「这一轮宿主会不会
   直接拒绝这个调用」，另加一条纯省 token 的（第三个点）：
   · Agent 工具许可预设里被拒到点上的类别（映射真源 app-nodes.js agentDeniedToolNames）；
     带 o.runKey 时按**该轮**的工具许可算（「一人公司」专家自带 perm.toolAllow），
     不带就按全局预设 —— 助手 / 老会话 / 裸节点行为一字不变；
   · 本轮没接入任何数据库副本 → mtnode_db（未接入时宿主一律回「当前任务未接入数据库」）；
   · 开发绑定会话（noCanvasRead）→ 画布三件套：它本就不读也不改画布，开发改的是项目根
     里的真实文件，整张画布快照与建图 schema 对这个会话都没有信息量（也不回写任何节点）。
   输出排序去重：同一档每轮逐字相同，runtime key 才稳定，同档会话共享一台运行时、
   每一步前缀一致 —— 轮内改可见集是从第一个变化的 schema 起整段缓存失效，赔得更多。
   工具族按需注册（browser_* / 素材 / 音视频）也走这条通道：这一轮原话（+ 最近几轮用户
   消息）一句都没提到就整族点名藏掉（判据真源 app-nodes.js agentHiddenToolNames）。 */
/* IM 远控精简工具档摘除名单（全在 dsh/gateway/tool-visibility.mjs 的 HIDEABLE_TOOLS 白名单里）：
   手机上点不到桌面弹窗（ask_user_question），也不需要目标/清单/子代理/后台作业编排，整批摘除可省大量 schema token。 */
const DSH_TOOLS_DROPPED_BY_IM_SLIM = [
  "ask_user_question",
  "todo_write",
  "create_goal",
  "get_goal",
  "update_goal",
  "subagent",
  "subagent_fork",
  "list_agents",
  "send_message",
  "interrupt_agent",
  "job_list",
  "job_output",
  "job_kill",
];

/* 简单问答 / 闲聊路由（chatSlim）：去掉画布、重型编排、清单/技能目录与冗余编辑工具，仅保留基础能力以大幅省 token。 */
const DSH_TOOLS_DROPPED_BY_CHAT_SLIM = DSH_TOOLS_DROPPED_BY_IM_SLIM.concat([
  "skill",
  "str_replace_editor",
  "workflow",
  "exit_plan_mode",
  "working_directory",
  "mtnode_manifest",
  "mtnode_screenshot",
  "mtnode_vision",
  "mtnode_canvas_edit",
  "mtnode_canvas_get",
  "mtnode_app",
]);

function dshHiddenToolsFor(o) {
  if (!o || o.pure) return [];
  let names = [];
  try {
    names =
      typeof agentDeniedToolNames === "function"
        ? agentDeniedToolNames(o.runKey)
        : [];
  } catch (_) {
    names = [];
  }
  names = Array.from(names || []);
  if (o.imSlim) for (const n of DSH_TOOLS_DROPPED_BY_IM_SLIM) names.push(n);
  if (o.chatSlim) for (const n of DSH_TOOLS_DROPPED_BY_CHAT_SLIM) names.push(n);
  if (!o.dbGrounded) names.push("mtnode_db");
  /* 开发绑定会话（noCanvasRead）：画布三件套点名进名单（含 mtnode_canvas_edit）。走的是
     「按名字」这条通道，而不是 MTNODE_NO_CANVAS 整档闸 —— 这一档只是不碰画布，别的画布
     干线与大档位互不牵连。若 lean / noCanvas 已经把这些名字裁掉，
     下面 covered 判据让它不重复出现。 */
  if (o.noCanvasRead) for (const n of DSH_TOOLS_DROPPED_BY_NO_READ) names.push(n);
  /* 画布智能节点：读画布 / 改画布本轮都放行，只把应用两件套点名藏掉。 */
  if (o.nodeAgent) for (const n of DSH_TOOLS_DROPPED_BY_NODE_AGENT) names.push(n);
  /* 工具族按需注册（browser_* / 素材 / 音视频）：这一轮原话 + 最近几轮用户消息一句都没
     提到，就整族点名藏掉（判据真源 app-nodes.js agentHiddenToolNames）。判据只在这一处算
     （spawn 时定档、轮内不变）：o.roundText 是这一轮用户原话（dshRunTask 冻结后随 baseOpts
     透传，续跑 / 重发轮读到的仍是同一份原文），o.roundHistory 是最近几轮用户消息。
     判据函数缺失（老沙箱只抠单文件）按「不裁」处理。 */
  if (typeof agentHiddenToolNames === "function") {
    let family = [];
    try {
      family = agentHiddenToolNames(o.roundText, o.roundHistory);
    } catch (_) {
      family = [];
    }
    for (const n of family) {
      /* noBrowser 整档闸已经让 browser_* 一个都不注册：不重复点名（同一件事不说两遍） */
      if (o.noBrowser && n.indexOf("browser_") === 0) continue;
      if (o.hasImages && n === "mtnode_vision") continue;
      names.push(n);
    }
  }
  const covered = {};
  if (o.lean) for (const n of DSH_TOOLS_DROPPED_BY_LEAN) covered[n] = 1;
  if (o.noCanvas) for (const n of DSH_TOOLS_DROPPED_BY_NO_CANVAS) covered[n] = 1;
  const seen = {};
  const out = [];
  for (const n of names) {
    const s = String(n || "").trim();
    if (!s || seen[s] || covered[s]) continue;
    seen[s] = 1;
    out.push(s);
  }
  return out.sort();
}

/* 续跑指令：只说「从中断处接着写」，绝不带任务原文 —— 原文已经在那份 session 的
   上下文里，再塞一遍等于让模型从头重写（文案经 I18n.t，跟随界面语言）。 */
function dshResumeDirective(errMsg) {
  const s = String(errMsg || "")
    .replace(/\s+/g, " ")
    .trim();
  const brief = s.length > 160 ? s.slice(0, 160) + "…" : s;
  return (
    I18n.t("【续跑】上一轮回答在中途报错：") +
    (brief || I18n.t("（无错误信息）")) +
    "\n" +
    dshResumeInstruction()
  );
}

/* 续跑指令的正文（「从中断处接着写」那一段）唯一真源：
   出错重发的 dshResumeDirective 与「用户暂停后点继续」的 dshPausedResumeDirective 共用，
   两条路径只是抬头不同（一个报错误、一个是手动暂停）。 */
function dshResumeInstruction() {
  return I18n.t(
    "请在原有上下文的基础上，从刚才中断的地方继续把任务做完：直接往下输出剩余内容，" +
      "不要重复已经写出的部分，也不要重新从头开始或再次复述任务。",
  );
}

/* 暂停后「继续」的指令：与续跑同一口径（沿用那条 dsh 会话、绝不复述任务），
   但明说这一轮是用户按停的，让模型知道自己上次是被打断而不是自然结束。
   这两句都是**发给模型**的指令文本 —— 与 dshResumeDirective 同规矩保持中文，
   不进 i18n 词表（界面语言只决定「交流口味」，另由 I18n.agentLangTaste 那段下达；
   模型面向的指令在两种界面语言下都该是同一份，见 AGENTS.md「提示词单一真源」）。 */
function dshPausedResumeDirective() {
  return (
    I18n.t("【继续】上一轮回答被你手动暂停在半路，现在已经恢复运行。") +
    "\n" +
    dshResumeInstruction()
  );
}

/* 429 / 主动终止等中断后点「继续」的指令：与暂停续跑同一口径（沿用那条 dsh 会话、绝不复述任务），
   告知模型上一轮中途中断，从中断处接着往下做。 */
function dshInterruptedResumeDirective(info) {
  const outcome = info && info.outcome ? String(info.outcome) : "";
  const err = info && info.err ? String(info.err).replace(/\s+/g, " ").trim() : "";
  const brief = err.length > 160 ? err.slice(0, 160) + "…" : err;
  const head =
    outcome === "cancelled"
      ? I18n.t("【继续】上一轮回答在中途被手动终止，现在恢复继续。")
      : I18n.t("【继续】上一轮回答在中途因异常中断") +
        (brief ? "（" + brief + "）" : "") +
        I18n.t("，现在恢复继续。");
  return head + "\n" + dshResumeInstruction();
}

/* 网关说「这个会话在本机不可续跑」？（会话文件被清理 / id 不属于这台机器） */
function dshResumeUnavailable(msg) {
  return DSH_RESUME_UNAVAILABLE.test(String(msg || ""));
}

/* 可续跑的会话登记：这一轮登记过 session id，且它的配置指纹与刚失败的这一轮一致
   （不是别的轮次留在表里的旧条目）。不满足返回 null → 退回整轮重发。
   指纹口径 = dshRunSigOf 全量成分（含网关 runtimeKey 同源成分）：apiKey / baseUrl /
   webSearchKey / persona / tools / envPatch 任一漂移都会让网关另起 runtime —— 即便
   session/resume 握手把旧会话恢复为 live，恢复出的也是旧配置的上下文，必须在此判
   null、整轮重发。 */
function dshResumableSession(runKey) {
  const sess = S._runSession && S._runSession[runKey];
  if (!sess || !sess.sid) return null;
  const cur = S._runSig && S._runSig[runKey];
  if (!cur || sess.sig !== cur) return null;
  return sess;
}

/* 重发判据：取消 / 终止类与配置类不重发，其余（429 / RATE_LIMIT / 5xx / 网络 / 引擎掉线）都重发 */
function dshRunRetryable(msg) {
  const s = String(msg || "");
  if (!s.trim()) return false;
  if (typeof isCancelishError === "function" && isCancelishError(s)) return false;
  /* 「已手动终止」「运行长时间无响应，已自动终止」这类宿主自己收尾的报文：
     词表里的整词（已终止 / 已请求终止）都不含它们 —— 旧判据把它们当「引擎掉线」
     重烧 5 轮，用户明明按了停止。终止 / 中止 一律判死（只在本闸内收，
     不去动那个被界面多处复用的显示判据 isCancelishError）。 */
  if (/终止|中止/.test(s)) return false;
  if (
    /* 范围被拒（助手「仅当前画布」/ 会话所属画布）与所属画布已删都是「重发也不会有别的
       结果」：判据串与 app-nodes.js 的 scopeBlocked、app.js 的 sessionWfDeletedError 同源。
       「工作范围为「当前画布」」一条留给工作区那层的范围受限文案。 */
    /未配置|API Key|任务内容为空|工作范围为「当前画布」|工作范围是「仅当前画布」|无法访问其他画布|无法读取或操作其他画布|本会话所属画布已被删除|智能能力未启用/.test(
      s,
    )
  )
    return false;
  /* 403「not eligible」= 这家服务商 / 这个套餐没买到这个模型。实测记法：阿里云百炼
     Token Plan 域名对**所有**模型都回 403 {"type":"AccessDenied.Unpurchased",
     "message":"Access to model denied. Please make sure you are eligible…"}。
     等待 5 秒 / 60 秒再原样重发是同一个模型、同一把 Key、同一份套餐 —— 结果一模一样，
     只会白等 5 分钟、让用户以为程序卡住。判据与 renderer/app-assist.js 的
     dshAccessDeniedText 同源；真要修得靠换模型 / 换服务商 / 开通套餐，不是重发。 */
  if (
    /AccessDenied|Unpurchased|not eligible|not_eligible|ineligible|(^|[^0-9])403([^0-9]|$)/i.test(
      s,
    )
  )
    return false;
  return true;
}

/* 与 dshRunOnce 同一口径算出取消句柄键（会话 agent:<id> / 节点 node.id / 助手 assist） */
function dshRunKeyOf(opts) {
  return String(opts.runKey || (opts.node && opts.node.id) || "default");
}

/* ── 完成音的时基（本次需求：「全部完成」那一档整体下线）──
   只剩**一种**声音：任何一件任务跑完就响一声（E5→A5，两音各 0.18s）。判据 =
   运行队列前后对比：上拍还在队列里的一条运行项这一拍不见了 = 它完成了（见
   dshRunQueueDoneCheck）。只认「正在跑」的行，且换了键但活还在的行不算完成
   （暂停↔运行 / 会话↔并行组 / 开发块行折叠都不发声）；被用户手动停止 / 取消的也不算。
   于是「最后一件跑完」= 队列里最后一条在飞的行消失，响的就是这同一声普通短促音 ——
   全部完成与单件完成听感完全一致，**没有**额外的一声、没有 1.5 倍音量档、
   也没有「队列空 + 空闲确认窗」那套判定（dshRunAllDoneCheck / _queueIdleAt /
   _queueRanAt / dshRunBusy 一并删除）。判据里没有时长门槛：干完那一刻就响。
   挂在 S 上的两张表：
     _runLongAt[runKey]  = 本轮的起跑时刻（毫秒）—— 留作诊断（哪一轮还挂着）；
     _runUserAt[runKey]  = 你在这一轮最近一次回答 / 审批的时刻（留作诊断）；
     _doneSoundAt        = 上一次短促音的时刻（同一瞬并行收尾据此合并成一声）。 */
/* 同一瞬间并行收尾（并行任务 / 批处理）合成一声：这一窗内的后续完成不再单独发声 */
const DSH_DONE_SOUND_MERGE_MS = 500;
function dshRunLongMark(runKey) {
  if (!runKey || typeof S === "undefined" || !S) return;
  S._runLongAt = S._runLongAt || {};
  S._runLongAt[runKey] = Date.now();
}

function dshRunUserMark(runKey) {
  const k = String(runKey || "");
  if (!k || (typeof S === "undefined" || !S)) return;
  S._runUserAt = S._runUserAt || {};
  S._runUserAt[k] = Date.now();
}
/* 本轮被替换（同一 runKey 新一轮开跑）或收尾时清掉自己的两份登记，键不残留 */
function dshRunLongDrop(runKey) {
  if (typeof S === "undefined" || !S || !runKey) return;
  if (S._runLongAt) delete S._runLongAt[runKey];
  if (S._runUserAt) delete S._runUserAt[runKey];
}
/* ── 任务级短促音：任何一件任务跑完就一声（本次需求，队列前后对比判定）──
   运行队列（collectRunQueueAll）就是「全应用正在跑的活」的唯一总览：智能体会话 / 画布
   节点 / 开发块 / 画布助手 / 后端媒体生成 / 排队项 / 批处理都在里面。上拍还在的一项这一拍
   不见了 = 它结束了 —— 只要不是被你手动停止 / 取消（节点 _aborted / 明确取消的条目），
   就发一声短促音。为什么走队列对比：这些类型各有各的收尾分支（app-nodes 的媒体链、
   批处理级联、app-db 的智能运行…），逐条埋钩子必漏；队列是全应用唯一汇总处，一处覆盖全部。
   毫秒级的函数节点 / 执行节点不发声（用户口径：这类短活会响成噪音）。
   同一瞬间并行收尾（并行任务 / 批处理一批跑完）合并成一声：靠 DSH_DONE_SOUND_MERGE_MS。 */
function dshRunQueueIsShortLived(node) {
  const k = node && node.kind;
  return k === "function" || k === "execute";
}
/* 这一项是自己收尾的、还是被用户终止的？只认显式证据：节点 _aborted（全仓唯一停止入口
   bumpNodeStop 一定同时置它，见 app-nodes.js）与媒体链的「已取消 / cancelled」状态。
   拿不准时按「完成任务」处理（宁可多响一声，也不让一次真正的完成安静地溜走）。 */
function dshRunItemCancelled(it) {
  try {
    const n = it && it.node;
    if (n && n._aborted) return true;
    const txt = String((it && it.stateText) || "");
    if (txt.indexOf("已取消") >= 0 || txt.indexOf("已终止") >= 0) return true;
  } catch (_) {}
  return false;
}
/* 这一行的状态（面板三枚举 run / wait / paused）。**只把「正在跑」的行算作在飞**
   （修复 · 症状「会话一开始先响一声」）：排队中与已暂停都不是在飞的任务，可它们的行键
   会随状态换 —— 会话「已暂停」行是 paused:<id>，点「继续」后那一行消失、运行行 sess:<id>
   才出现，旧版把「键不见了」直接当「跑完了」，于是每点一次「继续」都先响一声短促音。
   行上没有 state（老快照 / 单测桩）按 run 处理，口径与面板的 state 三枚举同源。 */
function dshRunQueueRowState(it) {
  return String((it && it.state) || "run");
}
/* 当前队列里仍活着的「事」：type:id + 节点 id + 会话归属的开发块 id。
   行键变了但这里命中 = 同一件事换了一行（暂停↔运行 / 会话↔并行组 / 开发块行折叠），
   那不是「跑完了」，不发声。 */
function dshRunLiveOwners(items) {
  const live = new Set();
  for (const it of items) {
    if (!it) continue;
    const id = String(it.id || "");
    if (id) live.add(String(it.type || "") + ":" + id);
    const nid = String((it.node && it.node.id) || "");
    if (nid) live.add("nodeid:" + nid);
    /* 开发块行被折叠掉时（同一块 ≥2 条开发会话并行，见 app.js dropSessOnlyDevRows），
       剩下的那几行会话各自带着 devNode —— 按它把「这块还活着」认回来 */
    const dn = it.devNode;
    if (dn && dn.id) live.add("nodeid:" + String(dn.id));
  }
  return live;
}
function dshRunRowStillAlive(rec, live) {
  if (!rec || !live || !live.size) return false;
  const id = String(rec.id || "");
  if (id && live.has(String(rec.type || "") + ":" + id)) return true;
  const nid = String((rec.node && rec.node.id) || "");
  if (nid && live.has("nodeid:" + nid)) return true;
  return false;
}
/* 快照：key → { node, sess, type, id, stateText, at }。node / stateText 都留着 —— 判定
    「是不是被手动停止」要看节点上的 _aborted 与队列行上的取消文案（只留 node 会把「已取消」
    的文案丢掉）；type / id 留着判「这一行是不是换了键但活还在」（见 dshRunRowStillAlive）。
    at = 我们第一次看见它在队列里的时刻（只用于诊断，不参与判定 —— 用户口径是
    「任何任务跑完都响」，没有最低时长门槛）。 */
function dshRunQueueDoneCheck() {
  if (typeof S === "undefined" || !S) return;
  try {
    const q = typeof collectRunQueueAll === "function" ? collectRunQueueAll() : [];
    const items = Array.isArray(q) ? q : (q && q.items) || [];
    S._runQueueSeen = S._runQueueSeen || {};
    const seen = S._runQueueSeen;
    const now = Date.now();
    let doneCount = 0;
    const cur = {};
    for (const it of items) {
      const k = String((it && it.key) || "");
      if (!k) continue;
      cur[k] = true;
      /* 子代理行（type 'subagent'）：只在运行队列里「看得见、停得掉」，不参与完成音判定 ——
         它通常与父会话那一轮同时收尾，两边各响一声会把一次任务听成两次；本需求也不改
         既有的收尾听感（用户只要求「看得见」，没要求多一声）。 */
      if (String((it && it.type) || "") === "subagent") continue;
      /* 排队 / 已暂停：不是在飞的任务，不进快照（它的键会随状态换，见 dshRunQueueRowState） */
      if (dshRunQueueRowState(it) !== "run") continue;
      if (!seen[k])
        seen[k] = {
          node: (it && it.node) || null,
          sess: (it && it.sess) || null,
          type: String((it && it.type) || ""),
          id: String((it && it.id) || ""),
          stateText: String((it && it.stateText) || ""),
          at: now,
        };
    }
    const live = dshRunLiveOwners(items);
    const doneRecs = [];
    for (const k of Object.keys(seen)) {
      if (cur[k]) continue;
      const rec = seen[k] || {};
      delete seen[k];
      if (dshRunQueueIsShortLived(rec.node)) continue; /* 函数 / 执行节点：毫秒级短活不响 */
      /* 行键没了但这件事还活着（换了一行）：不是完成，不发声 */
      if (dshRunRowStillAlive(rec, live)) continue;
      /* 被手动停止 / 取消：不算「完成」，不发这一声 */
      if (dshRunItemCancelled({ node: rec.node, stateText: rec.stateText })) continue;
      doneRecs.push(rec);
      doneCount++;
    }
    if (!doneCount) return;
    /* 同一瞬间并行收尾只响一声（合并窗内的后续完成不再单独发声）。
       这里就是**唯一**的发声点：最后一件跑完也走这一条 —— 全部完成与单件完成
       响的是同一把音色、同一档音量，没有任何收尾专属的补响（见本段开头的说明）。 */
    const lastShort = Number(S._doneSoundAt) || 0;
    const merged = !!(lastShort && now - lastShort < DSH_DONE_SOUND_MERGE_MS);
    if (!merged) playTaskDoneSound();
    /* 本次需求：完成时还要「弹」——系统通知 + 右下角完成卡片（非前台时才弹，判定在
       app-notify.js 里；它自己再按 500ms 合并窗合成一条「N 项任务已完成」，所以这里
       即使在音效合并窗内也照发，两件事互不牵连）。开关也分开：上面只看「任务完成音效」，
       这里只看 S.config.dsh.donePopup。 */
    try {
      if (typeof notifyTaskDone === "function") notifyTaskDone(doneRecs);
    } catch (_) {}
  } catch (_) {}
}

/* 本轮活动流（浏览器活动右边栏）的归属会话：**渲染层会话 id**（agentSessions 的 as…）。
   网关按它给这一轮的浏览器动作 / 命令 / 文件摘要盖章（见 dsh/gateway 的 hostSessionTagOf），
   面板据此只显示当前会话的活动、切会话即切换。三个来源按优先级：
     ① opts.hostSessionId（调用方点名）；
     ② runKey = "agent:<会话id>"（会话聊天 / 计划执行 / 长任务续跑都是这个形状）；
     ③ 画布智能任务节点绑定的会话（node.agentSessionId）。
   助手（runKey "assist"）与未绑定节点返回空串＝不带归属，那类条目不算进任何会话的账。 */
function dshHostSessionIdOf(runKey, opts) {
  const explicit = String((opts && opts.hostSessionId) || "").trim();
  if (explicit) return explicit;
  const key = String(runKey || "");
  if (key.slice(0, 6) === "agent:") {
    const sid = key.slice(6).trim();
    /* 占位空会话（开发页首轮那种 \u0000 开头的假 id）不是真会话，不盖章 */
    if (sid && sid.charCodeAt(0) !== 0) return sid;
  }
  const node = opts && opts.node;
  return String((node && node.agentSessionId) || "").trim();
}

/* ── 终止戳：这一轮是不是被「判死」了（重发闸唯一的判据） ──
   写入方 = 所有终止入口共用的 dshCancelActive（app.js / app-agent.js 两份同名实现，
   会话 ■ / 节点 ■ / 全部终止 / 运行队列行 / 提问卡「稍后·中断」/ 看门狗静默超时都走它）；
   消费方 = 下面 dshRunTask 的重发闸。
   为什么必须有一枚戳、不能只看报错文案：用户按停止 → 网关关掉这一轮的运行时进程 →
   回给宿主的多半是工程报文（"Harness runtime closed" / "runtime is not running" /
   "transport closed" / 进程退出码），一个「取消 / 终止」字样都没有 —— 旧判据把它们
   当「引擎掉线」，于是「按了停止反而进入 5 秒 × 5 次重发」，钱照烧、界面照动。
   记的是**单调递增代号**而不是时间戳：不依赖时钟粒度；比较口径 = 「本轮起跑之后代号
   有没有变过」，所以「先停止、再发新消息」的下一轮不会被上一轮的停止误判死。
   不带 runKey 的「全部终止」盖全局 '*'：连还没占上取消句柄（正在异步起 runtime）的
   在途轮也一并判死。静默超时的自动终止同样判死 —— 30 分钟无响应再重烧 5 轮
   （每轮上限又是 30 分钟）不叫恢复，叫拖死界面。 */
function dshStopMark(runKey, opts) {
  if (typeof S === "undefined" || !S) return 0;
  S._runStop = S._runStop || {};
  const seq = (Number(S._runStopSeq) || 0) + 1;
  S._runStopSeq = seq;
  const k = String(runKey == null ? "" : runKey).trim();
  S._runStop[k || "*"] = seq;
  /* auto = 这不是用户按的停（看门狗「长时间无响应 / 交互等待超时」自己收的摊）：
     两种情况在界面上必须分开说 —— 前者是「用户主动关闭会话」，后者是真异常，
     不能拿同一句中性文案把自动终止也盖掉（判据见 dshRunAutoStoppedSinceStart）。 */
  S._runStopAuto = S._runStopAuto || {};
  if (opts && opts.auto) S._runStopAuto[k || "*"] = seq;
  else delete S._runStopAuto[k || "*"];
  return seq;
}
/* 这一轮当前的终止代号：自身键与全局 '*' 取大（'*' = 有人喊过「全部终止」） */
function dshStopSeqOf(runKey) {
  const m = (S && S._runStop) || {};
  const a = Number(m[runKey]) || 0;
  const b = Number(m["*"]) || 0;
  return a > b ? a : b;
}
/* 本轮起跑（base = 起跑时读到的代号）之后是否被判过死 */
function dshStopStamped(runKey, base) {
  return dshStopSeqOf(runKey) > (Number(base) || 0);
}

/* ── 「用户主动关闭」判定（本次需求） ─────────────────────────────────────
   现场：用户按会话里的 ■（或删掉正在跑的会话 / 全部终止）时，网关把这台运行时优雅关掉，
   SDK 客户端随即把工程报文回给宿主：
       dsh profile "sdk": DeepSeek Harness runtime exited
       exit code: 0
       stderr tail:
       [ix-speech] speech providers=0 []
       dsh: warning: 2 entries did not activate
       compaction-basic (...): ValidationError: ...
   这不是故障，是「用户自己关掉了这一轮」。旧实现把它当错误落成 err 段 / 红 toast，
   用户看到的就是一屏 stderr。判据两条，缺一不可：
     ① 本轮起跑之后真的盖过终止戳（dshStopMark：用户确实按了停）；
     ② 退出码是 0（网关关进程的正常收尾）。
   退出码非 0（被强杀 / 崩溃）照旧报错 —— 那可能是真故障，绝不能用一句
   「用户主动关闭会话」掩盖掉。命中后的呈现统一为 USER_CLOSED_TEXT：会话里是一条
   中性状态行 + 折叠的原始报文（见 app-assist.js 的 userClosedRowEl / 下面的
   userClosedTrace），节点 / 助手 / 计划并行组只换文案、不弹红 toast。 */
const USER_CLOSED_TEXT = "用户主动关闭会话";
const USER_CLOSED_SRC = "user-closed";
function dshUserClosedText() {
  return typeof I18n !== "undefined" ? I18n.t(USER_CLOSED_TEXT) : USER_CLOSED_TEXT;
}
/* 本轮起跑时读到的终止代号（dshRunTask 登记）：事件侧（dshRunOnce 的 error 帧）也要能
   判「这一轮到底按没按过停」——它拿不到 dshRunTask 里的局部 stopBase。 */
function dshRunStopBaseSet(runKey, base) {
  if (typeof S === "undefined" || !S) return;
  S._runStopBase = S._runStopBase || {};
  S._runStopBase[runKey] = Number(base) || 0;
}
function dshRunStopBaseClear(runKey) {
  if (typeof S === "undefined" || !S || !S._runStopBase) return;
  delete S._runStopBase[runKey];
}
function dshRunStoppedSinceStart(runKey) {
  if (typeof S === "undefined" || !S || !S._runStopBase) return false;
  if (!Object.prototype.hasOwnProperty.call(S._runStopBase, runKey)) return false;
  return dshStopStamped(runKey, S._runStopBase[runKey]);
}
/* 本轮起跑之后那次终止是不是**自动**终止（看门狗收的摊，不是用户按的停）：
   自动终止也盖终止戳（否则重发闸会接着烧钱），但界面文案必须区分 —— 它不能
   冒充「用户主动关闭会话」。 */
function dshRunAutoStoppedSinceStart(runKey) {
  if (typeof S === "undefined" || !S || !S._runStopBase) return false;
  if (!Object.prototype.hasOwnProperty.call(S._runStopBase, runKey)) return false;
  const base = Number(S._runStopBase[runKey]) || 0;
  const m = (S && S._runStopAuto) || {};
  const a = Number(m[runKey]) || 0;
  const b = Number(m["*"]) || 0;
  return (a > b ? a : b) > base;
}
/* 报文像不像「运行时被优雅关掉」：退出码 0 + 进程 / 传输已断。
   两种文形都要认：SDK 的 closedError（runtime exited / runtime is not running）与
   TransportClosedError 的 reason（transport closed / Harness runtime closed）。 */
function dshRuntimeCleanExitText(msg) {
  const s = String(msg || "");
  if (!s.trim()) return false;
  if (!/exit code:\s*0(?![\d])/i.test(s)) return false;
  return /runtime (?:exited|closed|is not running)|Harness runtime closed|transport closed/i.test(s);
}
/* 命中 = 这次失败其实是用户自己关的 → 返回一枚带标记的 Error（detail = 原始报文）。
   未命中返回 null（调用方按原样报错）。 */
function dshUserClosedErrorOf(runKey, raw) {
  if (!dshRuntimeCleanExitText(raw)) return null;
  if (!dshRunStoppedSinceStart(runKey)) return null;
  /* 自动终止（看门狗静默超时）不算用户关闭：退出码就算是 0 也照旧报错。 */
  if (dshRunAutoStoppedSinceStart(runKey)) return null;
  const err = new Error(dshUserClosedText());
  err.userClosed = true;
  err.detail = String(raw || "");
  return err;
}
function dshIsUserClosedError(e) {
  return !!(e && e.userClosed);
}

/* 续跑不可用的原因（消费方据此给 toast 措辞；返回 null = 本轮可续跑）：
   · 'no-session' —— 本轮还没登记到网关报回的 session id（很早期就挂了 / 宿主没接入续跑）；
   · 'sig-drift'  —— 会话在，但配置指纹变了：不是同一套配置跑出来的。指纹含网关
      runtimeKey 同源成分（apiKey / baseUrl / webSearchKey / persona / tools /
      envPatch），这些漂移 = 网关会另起新 runtime —— 即便握手把旧会话恢复为 live，
      恢复出的也是旧配置的上下文，只能整轮重发（杜绝「假装续上，实则换配置冷起」）；
   「一个字都还没写出来」不在此列（本次修复）：那时会话里已有本轮的用户任务与已跑完的
   工具结果，正是最该保留的东西（见上方重发闸注释与 dsh/DESIGN.md 断点续跑契约）。 */
function dshResumeBlockReason(runKey) {
  const sess = dshResumableSession(runKey);
  if (!sess) {
    const had = S._runSession && S._runSession[runKey];
    const cur = S._runSig && S._runSig[runKey];
    if (had && cur && had.sig !== cur) return "sig-drift";
    return "no-session";
  }
  return null;
}

/* 这一次重发算「续写」还是「整轮重发」（消费方据此决定清不清失败轮的残文）：
   · resumed=true  —— 重发点名沿用失败轮那条 dsh 会话（resumeSession），新内容接在
     **同一条逻辑轮次**后面：已显示的部分正文 / 工具列表 / 思考槽一律保留；
   · resumed=false —— 整轮重发（新铸会话、上文全丢）：照旧清空重画，否则同一轮
     内容会叠两遍。
   判据与重发闸同源：本轮已在续跑通道上（opts.resumeSession）、或该 runKey 登记过
   可续跑的会话（配置指纹一致，见 dshResumableSession）都算续写；网关已判
   RESUME_UNAVAILABLE（会话不可续跑：盘上无日志、或运行时握手也恢复不了）时一律
   false，退回整轮重发。
   指纹口径含网关 runtimeKey 同源成分：apiKey / baseUrl / webSearchKey / persona /
   tools / envPatch 任一漂移时 dshResumableSession 已判 null → resumed=false
   （整轮重发），绝不在配置已变时点名续跑旧会话 —— 哪怕握手能把旧会话恢复为 live，
   恢复出的也是旧配置的上下文。
   宿主完全没接入续跑（没有会话登记）时也恒为 false，与接入前行为一字不差。
   与重发闸逐条同源：会话在（dshResumableSession 非 null，指纹一致）就算续写 ——
   不再要求「已经攒到正文字数」。模型可能只发了个工具调用 / 思考就在流里报错
   （`tool input is invalid JSON` 这类），一个字没写但会话里已有本轮任务与跑完的
   工具结果；那次重发闸走的是真续跑，这里也必须报 resumed=true，否则消费方把同一轮
   的正文 / 工具 / 思考全清掉，用户看到的就是「整轮完全重跑」。 */
function dshRetryResumed(opts, msg, runKey) {
  if (dshResumeUnavailable(msg) || dshResumeCollision(msg)) return false;
  if (opts && opts.resumeSession) return true;
  return (
    typeof dshResumableSession === "function" &&
    !!dshResumableSession(runKey)
  );
}

/* 重发等待窗口：先占一个「本轮仍在途」的取消句柄，用户此刻按 ■ 也能立刻打断
   （dshCancelActive 删掉句柄 = 用户不要这一轮了 → 不再重发）。
   句柄已被别的新一轮接管时同样不重发，绝不与新一轮抢同一个 runKey。
   等待不是「睡满 N 秒再醒」：旧实现只在 setTimeout 到点时看一眼，用户按了停止也要
   把剩下的秒数等完（停止最慢 5 秒才生效）。现在每 ~100ms 醒一次，句柄一没就立刻收尾。 */
function dshRetryWait(runKey, delayMs) {
  S._runCancels = S._runCancels || {};
  if (S._runCancels[runKey]) return Promise.resolve(false);
  const ticket = { cancelTag: runKey, workspace: "", _retryWait: true };
  S._runCancels[runKey] = ticket;
  const total = Math.max(0, Number(delayMs) || 0);
  const startedAt = Date.now();
  return new Promise((resolve) => {
    const tick = () => {
      const cur = S._runCancels && S._runCancels[runKey];
      /* 句柄被删（用户按 ■ / 看门狗判死）或被新一轮接管 → 这一轮不再重发 */
      if (cur !== ticket) {
        resolve(false);
        return;
      }
      const left = total - (Date.now() - startedAt);
      if (left <= 0) {
        delete S._runCancels[runKey];
        resolve(true);
        return;
      }
      setTimeout(tick, Math.min(100, left));
    };
    tick();
  });
}

/* 一次智能运行的唯一入口：失败自动等一会儿（首错 30s、第 2 次起 60s）再重发（见上），真正发请求的是 dshRunOnce。
   重发的新默认是「优先续跑」：拿得到本轮会话就发续跑指令接着写，续不上才整轮重发。 */
/* 本轮随消息下发的图像附件（本机绝对路径数组）。真源 = **这一轮新增**的那段正文里的
   内嵌图行（会话 / 开发节点正文框写的 `![名称](绝对路径)`，解析在共享模块
   renderer/app-inline-img.js 的 absImgPaths 里）。
   为什么只认这一轮：历史轮的图早就随历史落在会话上下文里（运行时每步都会带上），
   宿主每轮再发一遍 = 同一张图反复计费；暂停续跑轮同理，那份会话里图已经在上下文里。
   网关侧（dsh/gateway/gateway.mjs 的 attachImages）把这些路径写进附件对象库
   （<DSH_HOME>/attachments/v1，内容寻址），再把用户消息拼成「文本块 + image 内容块」。
   共享模块缺席（老构建 / 切片冒烟）→ 空数组，行为与改动前一字不差。 */
function dshRunImages(text) {
  const m = typeof window !== "undefined" ? window.MTInlineImg : null;
  if (!m || typeof m.absImgPaths !== "function") return [];
  try {
    return m.absImgPaths(text);
  } catch (_) {
    return [];
  }
}
/* ── 会话 / 助手 / 节点这一轮被服务商拒了模型时，问用户要不要换一个模型重发 ──
   「not eligible」= 这家服务商 / 这个套餐没买到这个模型（实测阿里云百炼 Token Plan 域名对
   所有模型都回 403 AccessDenied.Unpurchased）。原样重发是同一模型、同一把 Key、同一份套餐，
   结果一模一样 —— 所以既不白等 5×（见 dshRunRetryable），也不静默降级到别家（会话选好的
   模型不能被程序悄悄换掉），而是弹窗请用户拍板：换 = 这一轮就用新模型重发并记住选择。
   判据与 renderer/app-assist.js 的 dshAccessDeniedText 同源。 */
function dshRunAccessDenied(msg) {
  const s = String(msg || "");
  if (!s.trim()) return false;
  return /AccessDenied|Unpurchased|not eligible|not_eligible|ineligible|(^|[^0-9])403([^0-9]|$)/i.test(
    s,
  );
}
/* 本轮实际下发的服务商 / 模型：dshRunOnce 的解析口径（opts.provider 缺省 = DeepSeek
   官方路由；模型没填时取该路由第一只）。弹窗与切换都必须按这个口径，否则用户看到的是
   一只「其实没被使用」的模型名。 */
function dshRunRouteOf(opts) {
  const provider = String((opts && opts.provider) || "deepseek-official").trim();
  let model = String((opts && opts.model) || "").trim();
  if (!model) {
    let models = [];
    try {
      models =
        typeof agentModelsForRoute === "function"
          ? agentModelsForRoute(provider) || []
          : [];
    } catch (_) {}
    model = String(models[0] || "");
  }
  return { provider: provider || "deepseek-official", model: model };
}
/* 候选路由：本轮这条在前，其后其它可用路由（有 API Key 的才算可用）
   → 默认选项 = 同家换模型，没有则换到下一条可用路由 */
function dshRunRoutes(cur, extra) {
  const out = [];
  const push = (r) => {
    const rr = String(r || "").trim();
    if (!rr || out.indexOf(rr) >= 0) return;
    let ok = null;
    try {
      ok =
        typeof providerForAgentRoute === "function"
          ? providerForAgentRoute(rr)
          : null;
    } catch (_) {}
    if (ok && String(ok.apiKey || "").trim()) out.push(rr);
  };
  const c = String(cur || "").trim();
  if (c) out.push(c);
  push(extra);
  try {
    if (typeof agentRouteOptions === "function")
      for (const r of agentRouteOptions()) push(r);
  } catch (_) {}
  try {
    if (typeof preferredAgentProviderRoute === "function")
      push(preferredAgentProviderRoute());
  } catch (_) {}
  try {
    if (typeof defaultAgentProviderRoute === "function")
      push(defaultAgentProviderRoute());
  } catch (_) {}
  return out;
}
/* 返回 {route, model}（用户同意换）或 null（不换 / 没有别的可选） */
async function dshRunAskSwitchModel(opts, errText) {
  if (typeof confirmDialog !== "function") return null;
  const cur = dshRunRouteOf(opts);
  const nameOf = (r) =>
    typeof agentProviderNameNow === "function" ? agentProviderNameNow(r) : r;
  const extra =
    typeof agentSessionProviderRoute === "function"
      ? agentSessionProviderRoute(
          typeof agentSessionState === "function" ? agentSessionState() : null,
        )
      : "";
  const routes = dshRunRoutes(cur.provider, extra);
  const alts = [];
  for (const r of routes) {
    let models = [];
    try {
      models =
        typeof agentModelsForRoute === "function"
          ? agentModelsForRoute(r) || []
          : [];
    } catch (_) {}
    for (const m of models) {
      const mm = String(m || "").trim();
      if (!mm) continue;
      if (r === cur.provider && mm === cur.model) continue;
      alts.push({ route: r, model: mm });
    }
  }
  if (!alts.length) return null;
  const picked = alts[0];
  const lines = [
    I18n.t(
      "模型服务返回 403：该模型/套餐未开通（服务商原话：Access to model denied… not eligible）。",
    ),
    "",
    I18n.t("当前：") + nameOf(cur.provider) + " · " + (cur.model || I18n.t("（未选择）")),
  ];
  if (String(errText || "").trim())
    lines.push(I18n.t("原始报文：") + String(errText).slice(0, 200));
  lines.push("");
  lines.push(
    I18n.t("换一个模型重发这一轮？将改用：") +
      nameOf(picked.route) +
      " · " +
      picked.model,
  );
  const ok = await confirmDialog(lines.join("\n"), {
    title: I18n.t("换模型"),
    okText: I18n.t("换并重试"),
    cancelText: I18n.t("不换"),
  });
  return ok ? picked : null;
}

/* ── 会话最忙时画布交互优先（本次需求）· 帧预算调度器接入 ───────────────────────
 * 网关的正文 / 思考是**逐 token 的增量帧**（一次长回答数千帧）。过去每一帧都在 IPC 回调里
 * 当场派给界面（opts.onEvent → 写 textContent / 贴底滚动 / 整表重建），用户这时候正在拖节点，
 * 手上就掉帧。这里只改**调度**，一帧的处理内容一字不动：
 *   · 增量帧（text / reasoning）：到达时先把文字累进缓冲（与逐帧追加的结果完全一致），
 *     再合流到下一帧派发一次 —— 同一帧里的多帧只画一遍；
 *   · 其余帧（tool / tool-result / usage / done / error / canvas / question / …）：
 *     **先 flush 这一轮攒着的增量**再当场处理，所以派发顺序仍然等于到达顺序，
 *     done / error 看到的一定是完整正文；
 *   · 一帧的预算由 app-frame-budget.js 兜着（8ms），超了就把剩下的帧留到下一帧（让帧）。
 * 没有调度器（node 冒烟单测 / 老壳）时全部退回逐帧同步派发，行为与改动前一致。 */
const DSH_EV_COALESCE_TYPES = { text: 1, reasoning: 1 };
const dshEvDeltaBuf = new Map(); /* "runKey|type" → { text, data } 累加中的增量 */

/* 增量缓冲 / 排队项的键：一轮 + 一类 */
function dshEvDeltaKey(runKey, type) {
  return String(runKey) + "|" + String(type);
}

function dshSchedNoteRun(delta) {
  try {
    const sc = window.MTNodeSched;
    if (sc && typeof sc.noteRun === "function") sc.noteRun(delta);
  } catch (_) {}
}
/* 把某一轮攒着的增量立刻派发掉（FIFO）：非增量帧进场前、本轮收尾前都走它 */
function dshEvFlushRun(runKey) {
  try {
    const sc = window.MTNodeSched;
    if (sc && typeof sc.flushPrefix === "function")
      return sc.flushPrefix("dshev:" + String(runKey) + "|");
  } catch (_) {}
  return 0;
}
/* 一帧真正的派发（诊断 span + 交给各自的 onEvent）：与改造前逐帧那一次调用等价 */
function dshEvDispatch(opts, msg) {
  try {
    const P = window.MTNodePerf;
    if (P && typeof P.span === "function")
      P.span("dsh:" + String(msg.type || ""), () => opts.onEvent(msg.type, msg.data || {}));
    else opts.onEvent(msg.type, msg.data || {});
  } catch (_) {}
}

function dshRunTask(input, opts) {
  opts = opts || {};
  /* 首次使用闸（renderer/app-deepseek-onboard.js）：这一轮实际要跑的路由就是
     DeepSeek 官方（含「还没选过」的默认路由）而官方 API Key 尚未配置 →
     先弹图文引导窗（注册 / 充值 / 拿 Key / 填进供应商），不发起任何请求、不烧 Token。
     别家服务商（mtnode_xxx）有自己的 Key，不放这条闸。 */
  if (typeof dsEnsureModelReady === "function") {
    let gateRoute = String(opts.provider || "").trim();
    if (!gateRoute && typeof dshDefaultProviderRoute === "function") {
      try {
        gateRoute = String(dshDefaultProviderRoute() || "");
      } catch (_) {}
    }
    if (!dsEnsureModelReady(gateRoute)) {
      return Promise.reject(
        typeof dsMissingKeyError === "function"
          ? dsMissingKeyError()
          : new Error(I18n.t("未配置 API Key（请在「设置 · API/配置」中填写）")),
      );
    }
  }
  /* 中间产物（工作流随包带来的）：起跑前先铺回节点工作目录，并把清单写进输入，
     让 agent 优先复用上一次的产出（实现见 renderer/app-workflows.js
     wfArtifactsSeedWorkspace）。只做一次（_artifactsSeeded 防递归）。 */
  if (
    !opts._artifactsSeeded &&
    opts.node &&
    typeof wfArtifactsSeedWorkspace === "function" &&
    typeof wfArtifactsNeedSeed === "function" &&
    wfArtifactsNeedSeed(opts.node)
  ) {
    return Promise.resolve(wfArtifactsSeedWorkspace(opts.node))
      .catch(() => "")
      .then((seed) =>
        dshRunTask(
          seed ? String(input == null ? "" : input) + "\n\n" + seed : input,
          Object.assign({}, opts, { _artifactsSeeded: 1 }),
        ),
      );
  }
  const runKey = dshRunKeyOf(opts);
  /* 本轮 Token 台账的「会话轮次」归属键与标题（additive，只影响轮次明细，不动合计口径）：
     tokRoundKey 缺省 = runKey（agent:<会话id> / 节点 id / assist / default）；
     标题优先调用方给的计划任务标题（tokTitle），否则由输入文本前 24 字回落
     （清洗口径见 app-agent.js tokRoundTitleOf）；都没有时留空，展示层回落「未命名轮次」。
     在这里算一次并随 baseOpts 透传，重发（续跑 / 整轮）不会换标题。 */
  const tokRoundKey = String(opts.tokRoundKey || runKey || "default");
  const tokTitleInfo =
    typeof tokRoundTitleOf === "function"
      ? tokRoundTitleOf(input, { tokTitle: opts.tokTitle })
      : { title: String(opts.tokTitle || "").trim(), from: opts.tokTitle ? "plan" : "" };
  /* 起跑时读到的终止代号：重发闸拿它比对，判「这一轮是不是在跑的中途被 ■ 停掉了」。
     真源 = dshStopMark（所有终止入口共用的 dshCancelActive 负责盖）。 */
  const stopBase = dshStopSeqOf(runKey);
  /* 登记这一轮的起跑代号：事件侧（dshRunOnce 收 error 帧时）靠它判「用户按没按过停」，
     收尾时（无论成败）清掉，绝不让上一轮的戳漂到下一轮。 */
  dshRunStopBaseSet(runKey, stopBase);
  /* 同一条会话新起一轮：上一轮留下的「这一轮已经结束」态卡片到此为止
     （要重发有痕迹里那枚键；不撤就会一轮一轮攒下去） */
  try {
    ixDropEndedCards(runKey);
  } catch (_) {}
  let tries = 0;
  /* 调用方（中断续跑 / 暂停继续）显式带来的 resumeSession / autoResumeSession：若首次就撞
     RESUME_UNAVAILABLE 或 id collision，立即切回完整 fallbackInput + fallbackSystemPrompt 整轮重发（不占 5 次预算）。 */
  const callerSid = String(opts.resumeSession || opts.autoResumeSession || "").trim();
  let callerResumeDropped = false;
  /* 已累计正文：包一层 onEvent 把各轮的 text 增量攒下来 —— 续跑那一轮拿它当
     seedText，所以 dshRunOnce 返回的仍是「前半 + 续写后半」的整轮完整正文 */
  let carried = "";
  const userOnEvent = typeof opts.onEvent === "function" ? opts.onEvent : null;
  const baseOpts = Object.assign({}, opts, {
    tokRoundKey: tokRoundKey,
    tokTitle: tokTitleInfo.title,
    tokTitleFrom: tokTitleInfo.from,
    /* 这一轮的用户原话（起跑时冻结一次）：工具族按需注册（browser_* / 素材 / 音视频）的
       判据只读它 —— 续跑 / 整轮重发轮的 input 已经换成续跑指令，再拿 input 当「这轮在
       干什么」的依据，会让浏览器 / 音视频工具在续跑中途掉线，同时换掉 runtime key。 */
    roundText: String(input == null ? "" : input),
    onEvent: (type, data) => {
      if (type === "text" && data && data.text) carried += String(data.text);
      if (userOnEvent) {
        try {
          userOnEvent(type, data);
        } catch (_) {}
      }
    },
  });
  const notifyRetry = (probeOpts, msg, delayMs, carriedChars, resume) => {
    /* 通知调用方本轮重发的口径（resumed 见 dshRetryResumed）：
       · resumed=true  → 续写：已显示的部分正文 / 工具列表保留（那是同一轮的内容）；
                         思考槽由消费方按「本尝试」重置（思考不跨尝试累计）；
       · resumed=false → 整轮重发：清掉上一轮残文（否则重发后内容会叠两遍）
       carriedChars = 这一次重发还替调用方守着多少已写正文（整轮重发记 0）。
       关键：resume 是**这一次重发到底怎么发**的裁定结果（由调用点显式给出，与
       attempt() 收到的是同一个值），不是「按登记表猜一个」—— 猜错的那一次会让
       消费方保留一份实际已被整轮重发顶掉的思考槽 / 残文（残留旧思考的成因）。 */
    const willResume = resume
      ? true
      : dshRetryResumed(probeOpts, msg, runKey);
    try {
      if (typeof opts.onEvent === "function")
        opts.onEvent("retry", {
          attempt: tries,
          max: DSH_RETRY_MAX,
          delayMs,
          message: msg,
          resumed: willResume,
          carriedChars: carriedChars || 0,
        });
    } catch (_) {}
  };
  /* resume = {sid, err}：沿用的会话 id + 刚失败的报错（写进续跑指令）；null = 整轮重发；
     switchTo = {route, model}：这一轮被服务商拒了模型、用户同意换模型 → 换路由整轮重发 */
  const attempt = (resume, switchTo) => {
    const sid = resume && resume.sid ? String(resume.sid) : "";
    /* 整轮重发从零累计（新会话会把全文重写一遍）；续跑轮沿用已累计的半截正文 */
    if (!sid) carried = "";
    const nextOpts = switchTo
      ? Object.assign({}, baseOpts, {
          provider: switchTo.route,
          model: switchTo.model,
        })
      : sid
        ? Object.assign({}, baseOpts, {
          resumeSession: sid,
          /* 同一个会话的 system 已经落在那份 session 里：再下发只会污染上下文
             （宿主人设一节因此为空；dshRunOnce 识别这一轮走 full 旁路并作废分节快照） */
          systemPrompt: "",
          seedText: carried,
          keepTrace: true,
        })
      : baseOpts;
    return dshRunOnce(
      sid ? dshResumeDirective(resume.err) : input,
      nextOpts,
    ).catch(async (err) => {
      const msg = (err && err.message) || String(err || "");
      const node = opts.node;
      if (node && node._aborted) throw err;
      /* 本轮已被判死（有人调了 dshCancelActive：■ 停止 / 全部终止 / 中断任务 /
         看门狗静默超时）→ 立即收口，一次都不重发，也不走下面「不可续跑 → 整轮重发」
         那条快速通道。需求口径：「停止模型或会话时，应当立即停止，而不是进入 5 次重试」。
         终止时刻与本轮重叠时（如 429 之后已进入等待窗口）多半就是这条路径 ——
         网关把运行时关掉后回来的工程报文（"Harness runtime closed" 等）不含取消字样，
         只有这枚戳认得它。保留原始报错当收尾文案更有信息量，但它必须先是取消类文案。 */
      if (dshStopStamped(runKey, stopBase)) {
        /* 用户按停 + 运行时干净退出（exit code: 0）= 用户主动关闭：中性收尾，
           不把 stderr 当错误甩给界面。退出码非 0 / 判不出的照旧按报错收场。 */
        const uc = dshUserClosedErrorOf(runKey, msg);
        if (uc) throw uc;
        throw isCancelishError(msg) || /终止|中止/.test(msg)
          ? err
          : new Error(I18n.t("已手动终止"));
      }
      if (
        callerSid &&
        !sid &&
        !callerResumeDropped &&
        (dshResumeUnavailable(msg) || dshResumeCollision(msg))
      ) {
        callerResumeDropped = true;
        if (opts.fallbackInput != null) input = opts.fallbackInput;
        if (opts.fallbackSystemPrompt != null)
          baseOpts.systemPrompt = opts.fallbackSystemPrompt;
        delete baseOpts.resumeSession;
        delete baseOpts.autoResumeSession;
        delete baseOpts.resumeSessionSig;
        delete baseOpts.resumeInput;
        if (S._runSession) delete S._runSession[runKey];
        notifyRetry(baseOpts, msg, 0, 0, null);
        try {
          toast(
            I18n.t("该会话已不可续跑，立即用原任务整轮重发（不计入重发次数）"),
            "warn",
          );
        } catch (_) {}
        carried = "";
        const go = await dshRetryWait(runKey, 0);
        if (!go) throw new Error(I18n.t("已手动终止"));
        return attempt(null);
      }
      /* 续跑点名的会话在本机不可续跑：立刻用原始 input 整轮重发，不消耗 5 次
         重发预算 —— 它只是续不上，不是又失败了一次（见上方续跑闸注释）。
         识别口径两类：网关固定的 RESUME_UNAVAILABLE 前缀（盘上无日志 / 运行时握手
         也恢复不了），以及运行时侧 id collision 家族（老网关没有握手桥而回落 create
         语义撞盘上旧日志、原样透传时在这里兜底；新网关会先转译成
         RESUME_UNAVAILABLE 前缀）。 */
      if (sid && (dshResumeUnavailable(msg) || dshResumeCollision(msg))) {
        /* 立刻退回整轮重发：resume=null 显式告诉消费方「失败轮的残文 / 思考槽清掉」 */
        notifyRetry(baseOpts, msg, 0, 0, null);
        try {
          toast(
            I18n.t("该会话已不可续跑，立即用原任务整轮重发（不计入重发次数）"),
            "warn",
          );
        } catch (_) {}
        carried = "";
        const go = await dshRetryWait(runKey, 0);
        if (!go) throw new Error(I18n.t("已手动终止"));
        return attempt(null);
      }
      if (tries >= DSH_RETRY_MAX || !dshRunRetryable(msg)) {
        /* 403「not eligible」不是「本轮又失败一次」，而是这一轮的模型 / 套餐本来就没开通：
           用户最想要的是「给我换成能用的模型再来」，所以这里弹一次窗问一句，同意就换路由
           整轮重发（不占 5 次重发预算、不静默降级，用户答不换就照原样报错）。 */
        if (
          typeof dshRunAccessDenied === "function" &&
          dshRunAccessDenied(msg)
        ) {
          const sw =
            typeof dshRunAskSwitchModel === "function"
              ? await dshRunAskSwitchModel(baseOpts, msg)
              : null;
          if (dshStopStamped(runKey, stopBase))
            throw new Error(I18n.t("已手动终止"));
          if (sw) {
            try {
              toast(I18n.t("已改用：") + sw.route + " · " + sw.model, "ok");
            } catch (_) {}
            notifyRetry(baseOpts, msg, 0, 0, null);
            return attempt(null, sw);
          }
        }
        throw err;
      }
      tries++;
      const delayMs = dshRetryDelayMs(tries); /* 首错 30s，第 2 次起 60s */
      const brief = msg.length > 120 ? msg.slice(0, 120) + "…" : msg;
      /* 优先续跑的判据：本轮登记过会话且配置指纹没变（dshResumableSession，
         指纹含网关 runtimeKey 同源成分：apiKey / baseUrl / webSearchKey / persona /
         tools / envPatch —— 这些漂移 = 网关另起 runtime 冷起伪续跑，必须退回整轮重发）。
         **不看已经写出来多少正文**（本次修复）：模型先发工具调用 / 思考、正文一个字没落
         就在流里报错（`tool input is invalid JSON` 等）时，会话里已有本轮任务与此前跑完
         的工具结果，整轮重发会把中断前全部内容丢掉重跑。会话真没落盘时网关会回
         RESUME_UNAVAILABLE，下面的快速通道立刻退回整轮重发（不占重发预算）。
         resumeBlocked 区分「为什么续不上」，配置漂移时给用户明确 toast。 */
      const sess = dshResumableSession(runKey);
      const next = sess ? { sid: sess.sid, err: msg } : null;
      const resumeBlocked = dshResumeBlockReason(runKey);
      const chars = next ? carried.length : 0;
      /* 裁定与通知同源：next 是这一次实际怎么发的唯一真源（null = 整轮重发） */
      notifyRetry(next ? { resumeSession: next.sid } : baseOpts, msg, delayMs, chars, next);
      try {
        toast(
          I18n.t("本轮出错，") +
            Math.round(delayMs / 1000) +
            (next
              ? I18n.t(" 秒后从中断处继续（第 ")
              : I18n.t(" 秒后整轮重发（第 ")) +
            tries +
            "/" +
            DSH_RETRY_MAX +
            I18n.t(
              next
                ? " 次）· 已写内容不重烧 · "
                : resumeBlocked === "sig-drift"
                  ? " 次）· 运行配置已变化，无法从中断处续跑 · "
                  : " 次）· 不跳到下一个任务 · ",
            ) +
            brief,
          "warn",
        );
      } catch (_) {}
      const go = await dshRetryWait(runKey, delayMs);
      if (!go) throw new Error(I18n.t("已手动终止"));
      return attempt(next);
    });
  };
  return attempt(null).then(
    (v) => {
      /* 收尾（无论成败）摘掉起跑代号：下一轮重新登记自己的，绝不吃上一轮的终止戳 */
      dshRunStopBaseClear(runKey);
      return v;
    },
    (err) => {
      /* 彻底放弃这一轮：它登记的可续跑会话到此作废，别留给下一次运行 */
      if (S._runSession) delete S._runSession[runKey];
      dshRunStopBaseClear(runKey);
      throw err;
    },
  );
}

/* ── 本轮运行的「绑定画布」：会话所属画布，不是用户此刻看到的画布 ──
   过去这里每轮现取 S.wf：用户在会话跑着的时候切去别的画布干活，会话的画布读写、
   工作区、数据库接地就整轮漂到那张图上（本轮改动全落错地方）。现在归属真源只有一个：
   会话创建时绑下的 canvasWfId（app-assist.js），按 id 解析回画布对象见 app.js
   wfOfCanvasIdForRun（前台 → 内存袋 → 读盘，画布已删直接抛明确错，绝不漂）。
   解析不到归属的运行才跟着用户看到的画布：裸节点运行（节点本就活在前台画布上）、
   以及没有 canvasWfId 的老会话 —— 助手会话同样在建立那一刻绑画布（不再现取前台），
   所以它也不随切图漂；没有 canvasWfId 的老会话在本轮就地补绑一次并落盘，
   从下一轮起它就是稳定真源。
    助手那一轮（runKey "assist"）的归属 = 助手栏此刻绑定的那条会话，与快照 / 提示词 /
    输入框 / 文件面板同一个真源（app-assist.js assistBoundSession + canvasWfId）。 */
async function dshResolveRunBoundWf(opts) {
  /* 归属会话的唯一读法：runKey agent:<id> / planpar / 节点绑定会话，之外还有**助手那一轮**
     （runKey 恒为 "assist"，agentSessionOfRun 认不出它）—— 助手栏那一轮同样是「一条会话在跑」，
     它的所属画布只能问 assistBoundSession()，不能按 S.wf 现取。工具 / 数据库 / 工作区 /
     画布事件路由因此与助手栏、会话视图、文件面板落在同一张图画布上。 */
  let sess =
    typeof agentSessionOfRun === "function" ? agentSessionOfRun(opts) : null;
  if (!sess && String((opts && opts.runKey) || "") === "assist" && typeof assistBoundSession === "function")
    sess = assistBoundSession();
  const id = String((opts && opts.canvasWfId) || (sess && sess.canvasWfId) || "").trim();
  const cur =
    (typeof currentVisibleWf === "function" ? currentVisibleWf() : null) || S.wf || null;
  if (!id) {
    if (sess && cur && cur.id) {
      try {
        sess.canvasWfId = String(cur.id);
        /* 补绑的同时把当时的工作目录也冻结（本次需求 · 用户已确认的严格冻结口径）：
           老会话第一次开轮就地补绑画布，目录一并定下来；此后切画布不再变。
           目录已经有值（手填 / 冻结过）→ 一个字不动。助手会话只补绑、**不冻结**：
           它的目录按所属画布现算（app-assist.js assistWorkspaceInfo），落成快照就等于
           又回到「目录冻结在某一版画布上」的老口径。 */
        if (
          !sess.assist &&
          !String(sess.workspace || "").trim() &&
          typeof agentWorkspaceInfo === "function" &&
          typeof agentSetSessionWorkspace === "function"
        ) {
          const frozen = String(agentWorkspaceInfo(sess).path || "").trim();
          if (frozen) await agentSetSessionWorkspace(sess, frozen);
        }
        if (typeof persistAgentSession === "function")
          Promise.resolve(persistAgentSession()).catch(() => {});
      } catch (_) {}
    }
    return cur;
  }
  if (typeof wfOfCanvasIdForRun !== "function") return cur;
  return await wfOfCanvasIdForRun(id);
}

/* ── 按运行的写根（runKey 作用域）──
   某些运行自带一份「可写目录」：团队专家要就地维护「团队事实库」，而库目录常在会话工作区
   之外（库目录由用户选定的项目文件夹根 / 画布工作区决定），写入会触发 dsh
   沙箱升权审批。expertRunParams 把库目录 / 共享图片目录随 opts.writeRoots 下发，这里按
   runKey 装好；审批帧里抽出的路径全部落在写根内时，宿主直接回 allowed-once，专家逐次
   建档不再弹窗。与按运行的工具许可同口径：下一轮没带 writeRoots 即清掉该键，缺省一字不变。 */
function setRunWriteRoots(runKey, roots) {
  const k = String(runKey || "").trim();
  if (!k) return [];
  const uniq = [
    ...new Set(
      (Array.isArray(roots) ? roots : []).map((p) => normFsPath(p)).filter(Boolean),
    ),
  ];
  if (!uniq.length) {
    if (S._runWriteRoots) delete S._runWriteRoots[k];
    return [];
  }
  S._runWriteRoots = S._runWriteRoots || {};
  S._runWriteRoots[k] = uniq;
  return uniq;
}
function runWriteRootsOf(runKey) {
  const k = String(runKey || "").trim();
  const store = S && S._runWriteRoots;
  return (k && store && store[k]) || [];
}

/* 从一次工具调用的入参里抽出目标路径（绝对化）：只认路径类键与绝对路径字面量，
   `content` / `justification` 这类正文与说明一律不取。相对路径按本轮工作区解析 ——
   write / edit 的 file_path 常见是相对路径。 */
function collectRunWritePaths(argsRaw, workspace) {
  const out = [];
  let obj = null;
  if (typeof argsRaw === "string") {
    try {
      obj = JSON.parse(argsRaw);
    } catch (_) {
      obj = null;
    }
  } else if (argsRaw && typeof argsRaw === "object") obj = argsRaw;
  if (!obj || typeof obj !== "object") return out;
  const ws = normFsPath(workspace);
  /* 绝对路径判据：两种分隔符都认（`E:/x` 与 `E:\x` 都算绝对）。只认反斜杠时，
     正斜杠的绝对路径会被当成相对路径而拼上本轮工作区，拼出来一个不存在的路径
     → 路径不在写根内 → 写入拿不到自动放行。 */
  const isAbs = (s) => /^[a-zA-Z]:[\\/]|^[\\/]{2}/.test(s);
  const walk = (v, key) => {
    if (v == null) return;
    if (typeof v === "string") {
      const s = v.trim();
      if (!s) return;
      const k = String(key || "").toLowerCase();
      if (!/path|file|dir|folder|target|dest/.test(k) && !isAbs(s)) return;
      out.push(isAbs(s) ? normFsPath(s) : normFsPath((ws ? ws + "\\" : "") + s));
      return;
    }
    if (Array.isArray(v)) {
      v.forEach((x, i) => walk(x, key || i));
      return;
    }
    if (typeof v === "object") {
      for (const [k, val] of Object.entries(v)) walk(val, k);
    }
  };
  walk(obj, "");
  return out;
}

/* 审批帧是否属于「本轮写根内的沙箱升权」：是则宿主直接放行（allowed-once），不弹卡片。
   只在能确证「至少抽到一个路径、且全部路径都在写根内」时放行 —— 抽不到路径 / 任一
   路径在写根外都照旧走人工审批。专家许可显式拒绝写文件（fs_write=deny）时也不放行。
   callArgs = 本轮 callId → 工具入参（dshRunOnce 在 tool 帧上现采），用于拿到 file_path。 */
function autoApproveRunWrite(data, runKey, workspace, callArgs) {
  const roots = runWriteRootsOf(runKey);
  if (!roots.length) return false;
  if (!data || !data.id) return false;
  const reason = String(data.reason || "");
  /* 只接沙箱升权请求；其它审批（工具许可、危险操作）照旧交用户 */
  if (reason.indexOf("escalate sandbox to ") !== 0) return false;
  if (typeof agentToolMode === "function" && agentToolMode("fs_write", runKey) === "deny")
    return false;
  const args = (data && data.callId && callArgs && callArgs[data.callId]) || "";
  /* 优先以「这次调用自己的目标路径」（入参里的 file_path 等）作判据：升权理由
     （justification）是模型自由文本，里面常顺带提到别的路径（读过的文件、工作区、
     资料目录），把它和入参混成一个集合做 every 判定，会把一次完全正当的库内写入
     否掉 —— 专家于是每次都被弹审批卡。入参拿不到路径时才退回理由文本里的路径。 */
  const argPaths = collectRunWritePaths(args, workspace);
  const paths = [
    ...new Set(
      (argPaths.length ? argPaths : extractPathsFromText(reason).map(normFsPath)).filter(
        Boolean,
      ),
    ),
  ];
  if (!paths.length) return false;
  if (!paths.every((p) => pathAllowedByList(p, roots))) return false;
  try {
    window.api
      .dshInteract({ kind: "approval", id: data && data.id, outcome: "allowed-once" })
      .catch(() => {});
  } catch (_) {}
  return true;
}

/* ── 沙箱拒绝一律问用户（沙箱升权审批的宿主侧）──
   运行时在沙箱拒绝工作区外的写 / 执行后，会带一句「retry this exact … once with
   sandbox_permissions + justification」的提示；模型照提示重试时，工具层才发起这次
   approval/request。宿主在这里做三件事：
     1) 认出这是「沙箱升权」而不是别的工具许可询问（判据 = reason 前缀）；
     2) 用户在本会话里已经选过「本会话后续都放行」→ 直接回 allowed-once，不再弹卡；
     3) 其余走交互卡片，卡片给三个出口：允许一次 / 本会话后续都放行 / 拒绝。
   逐轮记忆而不是落盘：作用域就是这次运行（会话 = agent:<id>；节点 = 节点 id），
   启动时清零，与「本会话」的语义一致。记忆键 = runKey + 升权目标模式，认不出模式
   就只当普通条目（不记忆、每次都问），绝不因为「认不出」而静默放行。 */
function dshSandboxEscalationReason(data) {
  const reason = String((data && data.reason) || "");
  return reason.indexOf("escalate sandbox to ") === 0 ? reason : "";
}
function sandboxEscalationModeOf(reason) {
  const m = /^escalate sandbox to ([a-z-]+):/.exec(String(reason || ""));
  return m ? m[1] : "";
}
function sandboxEscalationJustificationOf(reason) {
  return String(reason || "").replace(/^escalate sandbox to [a-z-]+:\s*/, "");
}
function sandboxSessionModeKey(runKey, mode) {
  return String(runKey || "") + "|" + String(mode || "");
}
function sandboxSessionAllowed(runKey, mode) {
  const key = sandboxSessionModeKey(runKey, mode);
  return !!key && !!((S && S._sandboxEscalateOk) || {})[key];
}
function rememberSandboxSessionAllow(runKey, mode) {
  const key = sandboxSessionModeKey(runKey, mode);
  if (!key || key.indexOf("|") === 0) return false;
  if (!S._sandboxEscalateOk) S._sandboxEscalateOk = {};
  S._sandboxEscalateOk[key] = Date.now();
  return true;
}
/* 本会话已放行过的同一个升权模式 → 直接放行（不再打扰用户）；其余交人工卡片。
   与 autoApproveRunWrite（写根内的自动放行）同一形状：都是替用户回答一帧。 */
function dshAutoApproveSandboxSession(data, runKey) {
  const reason = dshSandboxEscalationReason(data);
  if (!reason) return false;
  if (!sandboxSessionAllowed(runKey, sandboxEscalationModeOf(reason))) return false;
  answerSandboxEscalation(data, "allowed-once");
  return true;
}
function answerSandboxEscalation(data, outcome) {
  try {
    window.api
      .dshInteract({ kind: "approval", id: data && data.id, outcome })
      .catch(() => {});
  } catch (_) {}
}
/* 卡片上「本会话后续都放行」：先记住再回允许一次（本轮这次调用也要能落地）。
   记忆只按「升权目标模式」记，不按路径：同一模式内放宽到多写一个目录不必反复问；
   模式更高（如 workspace-write → danger-full-access）仍会重新询问。 */
function dshApproveSandboxSession(it) {
  const data = (it && it.data) || {};
  const mode = sandboxEscalationModeOf(dshSandboxEscalationReason(data));
  if (mode) {
    rememberSandboxSessionAllow(it && it.runKey, mode);
    toast(I18n.t("本会话后续同类沙箱放行已记住：") + mode, "ok");
  }
  answerSandboxEscalation(data, "allowed-once");
}
/* 交互面板卡片用：沙箱升权请求的展示信息（标题 / 说明 / 目标模式 / 是否可记忆）。 */
function dshSandboxAskInfo(data) {
  const reason = dshSandboxEscalationReason(data);
  if (!reason) return null;
  return {
    mode: sandboxEscalationModeOf(reason),
    justification: sandboxEscalationJustificationOf(reason),
  };
}

/* 单次运行（一次请求 = 一轮）：组装 runParams、挂取消句柄、收流式事件 */
function dshRunOnce(input, opts) {
  opts = opts || {};
  /* 按运行的工具许可（app-nodes.js 的 S._runToolPolicy）：本轮 opts 带了 toolPolicy /
     toolAllow 就装进该 runKey 的作用域，没带就清掉同键旧策略 → 缺省回退全局预设。
     必须在这里（hideTools 名单与工具许可提示词之前）同步装好，本轮 canvas / app / vision
     的 ensureAgentTool 与 dshHiddenToolsFor 才看得到这份策略。runKey 隔离保证群聊里
     每位专家各跑一轮互不串味；「一人公司」专家即经 expertRunParams 传入 perm.toolAllow。 */
  if (typeof setRunToolPolicy === "function")
    setRunToolPolicy(
      dshRunKeyOf(opts),
      opts.toolPolicy || opts.toolAllow || null,
    );
  /* 按运行的写根（见上方 setRunWriteRoots）：本轮带了 writeRoots 就装进该 runKey，
     没带即清掉同键旧值 —— 审批自动放行只在本轮生效，不跨轮残留。 */
  setRunWriteRoots(dshRunKeyOf(opts), opts.writeRoots || null);
  /* 终止代号基线：装配这一段是异步的（工作目录探测 / 分节快照 / 工具快照都要读盘），
     期间用户完全可能已经按了 ■ —— 那一刻取消句柄还没登记，dshCancelActive 抓不到这一轮
     （网关侧另有 wantCancelTag 兜「已发到网关」的早到取消，宿主这段空白只能自己判）。
     所以到真要发请求之前用终止戳补判一次：被判死就一个 token 都不烧。 */
  const stopBase = dshStopSeqOf(dshRunKeyOf(opts));
  const sup = dshSupported();
  if (!sup.ok) return Promise.reject(new Error(sup.reason));
  const d = (S.config && S.config.dsh) || {};
  const piProvs = mtnodePiProviders();
  /* 设置 · 默认模型（全应用唯一一份默认，本次需求）：
     · 本轮没给 model = 这条会话自己没选过 → 按设置取；设置的模型挂不上会话那家服务商时，
       「提供商 + 模型」成对按设置拨正（绝不出现 A 家模型配 B 家路由）；
       设置里也没选模型 → 才回落到该服务商清单第一只（旧口径）。
     · 旧实现无条件取清单第一只 —— 设置里选的默认模型对会话完全不起作用。 */
  const ownProvider = String(opts.provider || "").trim();
  const dfltModel =
    typeof dshDefaultModelValue === "function" ? dshDefaultModelValue() : "";
  const dfltProvider =
    typeof dshDefaultProviderRoute === "function"
      ? dshDefaultProviderRoute()
      : "";
  let provider = ownProvider || dfltProvider || "deepseek-official";
  /* 陈旧路由自愈：mtnode_<id> 这一族只有真在 mtnodePiProviders 表里的那几条才有适配器
     （官方 DeepSeek 卡故意不进这张表 —— 它走 llm-deepseek 的 deepseek-official 路由）。
     老版本存下来的「自配 DeepSeek 卡 → mtnode_deepseek」这类路由发出去只会换来
     引擎一句 no adapter registered for provider，宿主再按重发闸一轮轮重试，1 分钟起步、
     一个 token 都不出。这里就地按服务商 id 回查：能拨正就拨正（同一张卡、同一个 Key、
     同一个端点，不存在「换家」），并把拨正结果写回会话，别让它下一轮再犯。 */
  if (
    provider.indexOf("mtnode_") === 0 &&
    !piProvs.some((x) => "mtnode_" + x.route === provider)
  ) {
    const healId = provider.slice("mtnode_".length);
    const healCard =
      ((S.config && S.config.providers) || []).find(
        (x) => x && String(x.id || "") === healId,
      ) || null;
    let healHost = "";
    try {
      healHost = new URL((healCard && healCard.baseUrl) || "").hostname.toLowerCase();
    } catch (_) {}
    const healed =
      healHost.indexOf("deepseek") >= 0
        ? "deepseek-official"
        : typeof agentRouteFromProviderId === "function"
          ? agentRouteFromProviderId(healId)
          : "";
    if (healed && healed !== provider) {
      try {
        const stHeal =
          typeof agentSessionOfRun === "function" ? agentSessionOfRun(opts) : null;
        if (stHeal && String(stHeal.provider || "") === provider) {
          stHeal.provider = healed;
          if (typeof agentFlushSessionSaveQuiet === "function")
            agentFlushSessionSaveQuiet();
        }
      } catch (_) {}
      console.warn("[dsh] 路由自愈：" + provider + " → " + healed);
      provider = healed;
      if (
        String(opts.model || "").trim() &&
        typeof dshModelFitsRouteNow === "function" &&
        !dshModelFitsRouteNow(provider, opts.model)
      )
        opts.model = "";
    }
  }
  if (!String(opts.model || "").trim()) {
    if (
      dfltModel &&
      (!ownProvider ||
        (typeof dshModelFitsRouteNow === "function" &&
          dshModelFitsRouteNow(ownProvider, dfltModel)))
    ) {
      opts.model = dfltModel;
    } else if (dfltModel) {
      provider = dfltProvider || provider;
      opts.model = dfltModel;
    } else {
      const routeModels = agentModelsForRoute(provider);
      if (routeModels.length) opts.model = routeModels[0];
    }
  }
  /* 兜底之后本轮就按 provider 走：键、baseUrl、事件里报的提供商都以它为准 ——
     否则「提供商按设置拨正了、但 opts.provider 还留着旧值」会在下游再配错一次。 */
  opts.provider = provider;
  /* 对话路由密钥；联网搜索固定走 DeepSeek Anthropic 端点，需单独注入官方 Key */
  const dsProv = dshProvider();
  let apiKey = (dsProv && dsProv.apiKey) || "";
  let baseUrl = (dsProv && dsProv.baseUrl) || "";
  if (provider !== "deepseek-official") {
    const mp = piProvs.find((x) => "mtnode_" + x.route === provider);
    if (mp) {
      apiKey = mp.apiKey;
      baseUrl = mp.baseUrl;
    } else {
      /* pi-ai 目录路由:需在引擎 settings.yaml 配置 profile,否则报 MISSING_CREDENTIAL */
      apiKey = "";
      baseUrl = "";
    }
  }
  const webSearchApiKey =
    String((dsProv && dsProv.apiKey) || "").trim() ||
    (provider === "deepseek-official" ? String(apiKey || "").trim() : "");
  /* 本轮绑定画布（= 会话「所属画布」）：解析可能要读盘，故在第一个 then 里定下来，
     之后工作区、工具快照、数据库接地、画布事件路由全用它，绝不再现取 S.wf。 */
  let boundWf = null;
  /* 工作区按绑定画布解析（优先级一字不改：手填 > 该画布项目根 > 该画布目录 > 默认目录） */
  const wsOfRun = (node) =>
    typeof dshWorkspaceOfWf === "function"
      ? dshWorkspaceOfWf(node, boundWf)
      : dshWorkspaceOf(node);
  return Promise.resolve()
    .then(async () => {
      boundWf = await dshResolveRunBoundWf(opts);
      let ws = String(opts.workspace || wsOfRun(opts.node) || "").trim();
      /* 会话工作目录「创建即冻结」（本次需求 · 用户已确认）：目录只在会话建立那一刻定下，
         之后只有用户手动点选能改。所以这里**不替它归位 / 清空**（画布 / 节点自己的无效
         路径照旧清理），只把会话打上失效标记，本轮退到应用默认目录。 */
      const sessRun =
        typeof agentSessionOfRun === "function" ? agentSessionOfRun(opts) : null;
      if (ws && typeof pathIsExistingDir === "function") {
        if (!(await pathIsExistingDir(ws))) {
          await wipeMatchingWorkspaces(ws);
          if (sessRun) {
            sessRun._wsInvalid = true;
            /* 失效标记要在会话行上看得见（这是本轮唯一的提示口，不弹 toast） */
            try {
              if (typeof renderAgentSessionSidebar === "function") renderAgentSessionSidebar();
            } catch (_) {}
          }
          ws = String(S.dshWorkspaceFallback || "").trim();
        } else if (sessRun && sessRun._wsInvalid) {
          /* 目录回来了（用户把项目搬回来 / 重新挂载）：警示标自动撤掉 */
          sessRun._wsInvalid = false;
          try {
            if (typeof renderAgentSessionSidebar === "function") renderAgentSessionSidebar();
          } catch (_) {}
        }
      }
      return ws || S.dshWorkspaceFallback || "";
    })
    .then(async (workspace) => {
  /* 本轮绑定画布 = 会话「所属画布」（上一个 then 里按 canvasWfId 解析，可能要读盘）；
     解析不到对象才退回用户此刻看到的画布。此后工作区、工具快照、数据库接地、
     beginCanvasRun 与画布事件路由全用这一个对象 —— 用户中途切画布，本轮不漂。 */
  if (!boundWf) boundWf = currentVisibleWf() || S.wf;
  const nodeLock = isCanvasScopedAgentNode(opts.node);
  /* 提示词档位（用户口径 · 三档互斥，判据由调用方给：会话侧 app-assist.js agentSessionSend）：
     · pureOn  = 真·纯净模式（opts.pure）：**真正的无 prompt** —— 分节表整份为空，systemPrompt
       空串；网关侧再按 pure 标记强制空预设文本，运行时 pure-prompt 插件清空 sections/contexts。
     · trimOn  = 基线条（opts.trim：纯净关、其它模式也关）：只按本轮用户原话命中注入分节
       （命中表真源 renderer/app-prompt-sections.js 的 promptTrimSections，与会话侧同一个函数），
       一节都没命中 → systemPrompt 空串。这正是「纯净模式」改语义之前那份设置，现在是普通轮默认。
     · 两者都不是 = 全量注入（「先拷问需求 / 快速热修」轮：那两段契约必须贴进 system prompt）。
     工具侧口径（用户口径 · 本轮修正）：**纯净轮只摘 MTNode 注入的工具** —— 提示词清零之后剩下的全是
     工具定义（实测纯净轮首步 36,341 token 里 23,739 是工具 schema，比普通轮还多 7.3K），
     所以网关按 pure 位下发 MTNODE_PURE_TOOLS，运行时装 restrict({ deny: PURE_DROP_TOOLS })：
     只摘 MTNode 自有工具（画布 / 数据库 / 识图子代理 / 浏览器 / 媒体 / 素材），引擎自带的读 / 写 / 命令 / 联网 / read_image 识图照常可用（真源 dsh/gateway/tool-visibility.mjs）。
     基线条与全量档照旧全量注册（dsh/gateway/cordis.yml 里的 MTNODE_PURE 门控早已摘掉）。
     下面 leanOn / canvasFreeOn / noReadOn 这些「pure 归零」的判据保留：纯净轮有更强的一档，
     这几位的结论在 pure 轮里不再有实际作用（只减不加）。 */
  const pureOn = !!opts.pure;
  const trimOn = !pureOn && !!opts.trim;
  /* 按运行裁剪可见工具集（下发网关 → spawn env → canvas-plugin 的 register()）：
     · leanOn = 设置「精简工具负载」：整个不注册 mtnode_app / mtnode_vision；
     · noCanvasOn = 用户声明「与画布无关」（opts.noCanvas）：这一轮本来就不碰画布，
       那约 25,993 字符的画布工具定义干脆不发（每步约省 7K token），mtnode_vision 仍保留。
       来源：会话输入区「与画布无关」chip 与助手栏同名开关（Gate B），
       由调用方经 opts.noCanvas 传进来（app-assist.js agentSessionSend / assistSend）。
     两者都改 runtime key 与固定前缀形状 → 一并进 runSig（见 dshRunSigOf）。 */
  const leanOn = dshLeanToolsOn() && !pureOn;
  /* 用户声明档（与 nodeLock 区分开：nodeLock 的人设与技能索引口径本轮照旧不改） */
  const canvasFreeOn = !!opts.noCanvas && !pureOn;
  /* 画布智能节点本轮**不再整档裁掉画布三件套**（本次需求）：组输入注入的是组内节点清单，
     模型要能自己去读正文（canvas_read 放行）、也允许按用户要求建节点 / 连线（canvas_nodes
     放行）；控制类 / 节点层 / 绘图 / 排版 = 询问（见 NODE_AGENT_TOOL_POLICY），应用两件套
     仍由 hideTools 点名藏掉。整档闸只留给用户声明的「与画布无关」。 */
  const noCanvasOn = canvasFreeOn && !pureOn;
  /* 真机调试档（mtnode_gui）：只有「属于某个应用」的会话（应用开发 / 版本合并）由调用方
     打 opts.appDebug → 运行时才注册 GUI 工具，会话因此能开应用自己的窗口、点一遍、截图。
     判据由宿主按会话的 appId 给（见 app-assist.js agentSessionSend），与画布两个整档标记
     互不影响；pure 轮归零。可见集变化由 ad: 指纹与 runSig 的 appDebug 成分承载。 */
  const appDebugOn = !!opts.appDebug && !pureOn;
  /* 开发调试档（mtnode_dev）：判据是「扩展能力管理 → 开发调试」总开关（默认关，写 config.json
     的 dsh.devTools）。开着 = 每一轮都注册调试工具，agent 因此能自己起一只隔离实例、CDP 驱动、
     改完 reload/restart 复验；关着 = 一步都不发它的工具定义。 */
  const devDebugOn = dshDevToolsOn() && !pureOn;
  /* 读图裁剪（点名画布三件套，含 mtnode_canvas_edit）：开发绑定会话由宿主打标
     noCanvasRead（真源 app.js createDevSessionForNode：mode === "dev" 时置位、随会话
     落盘），经 agentSessionSend → dshRunTask 的 baseOpts 原样透到这里。它不动上面两个
     整档标记，只往 hideTools 名单里点名 mtnode_canvas_get / mtnode_canvas_edit /
     mtnode_app（约 29K 字符/步）—— 本会话按契约不回写本节点任何字段，改图能力整份不发。
     可见集变化已经由 hideTools 进 runSig 的 hide: 与网关 hx: 指纹，不必另加签名成分。
     整档闸已生效时（canvasFreeOn）这一位无需再点名：三件套本来就不注册。 */
  const noReadOn = !!opts.noCanvasRead && !pureOn && !canvasFreeOn;
  /* 技能索引档位：无读画布的那几轮（Gate A 开发绑定会话、Gate B 用户声明「与画布无关」）
     不下发画布类技能条目 —— 条目指向的操作规范本轮执行不了，留着只是白占前缀 + 诱导模型
     去调不存在的工具。档位名真源 = app-agent.js MTNODE_SKILL_INDEX_TRIM（这里写字面量，
     免得测试沙箱缺这个跨文件常量）。nodeLock（画布智能节点）本轮不改（它的人设另有出处，
     行为照旧）。 */
  const indexBlock = await mtnodeInternalSkillIndexBlock(
    /* 「快速热修」轮（opts.hotfix，由调用方按 hotfixTurn / assistHotfix 下发）：
       热修契约明说「不加载内置技能 mtnode-grill-me、不走整轮前沿拷问」，
       索引里再挂一条需求拷问就是同一轮两份相反指令（用户实报的 agent 困惑）。
       与无画布档可叠加 → 组合档名。 */
    [
      noReadOn || canvasFreeOn ? "noCanvas" : "",
      !!opts.hotfix && !pureOn ? "hotfix" : "",
    ]
      .filter(Boolean)
      .join("+") || "",
  );
  /* 数据库接地注记：非空 = 本轮真接入了数据库副本（连线进来的副本 + prompt 里的
     !@数据库标题）。先算出来，两处共用同一判据 —— 注记与 mtnode_db 的存在性必须
     同进同退，绝不允许「提示词说接了库、工具却不在」或反过来。 */
  const dbGrounding = pureOn ? "" : agentDbGroundingNote(opts.node, boundWf);
  /* 并行运行:取消句柄按 runKey 隔离(会话=agent:<id>,节点=node.id,助手=assist)。
     systemPrompt 分节快照也以它为主键。**提前到这里**：按运行的工具许可（hideTools 名单、
     工具许可提示词、canvas/app/vision 的 ensureAgentTool）都以它为作用域，必须先定型。 */
  const runKey = String(opts.runKey || (opts.node && opts.node.id) || "default");
  /* 画布智能节点：本轮装一份作用域工具许可（读画布 / 节点与连线放行，控制类 / 节点层 /
     绘图 / 排版询问，应用与删除画布拒绝）。调用方显式带了 toolPolicy / toolAllow
     （专家运行）就以它为准 —— 那是更外层、更具体的授权。 */
  if (
    nodeLock &&
    !pureOn &&
    !(opts.toolPolicy || opts.toolAllow) &&
    typeof setRunToolPolicy === "function"
  )
    setRunToolPolicy(runKey, NODE_AGENT_TOOL_POLICY);
  /* 浏览器工具（browser_*）的整档闸：用户已确认的口径「仅会话；纯净模式与画布节点不注册」。
     必须在这里定下来 —— hideTools 名单要用它避开「整档已裁的名字再点名一遍」。 */
  const noBrowserOn = (nodeLock || canvasFreeOn) && !pureOn;
  /* 第三个闸：按名字的隐藏名单（见 dshHiddenToolsFor）：按本轮 runKey 的策略生成，
     专家运行因此能整档摘掉画布 / 应用 / 识图类工具（每步约省 26K 字符）。 */
  const hideToolsOn = dshHiddenToolsFor({
    pure: pureOn,
    runKey,
    dbGrounded: !!String(dbGrounding || "").trim(),
    lean: leanOn,
    noCanvas: noCanvasOn,
    noCanvasRead: noReadOn,
    nodeAgent: nodeLock && !pureOn /* 画布智能节点：只藏应用两件套（读画布 / 改画布放行） */,
    /* 工具族按需注册（browser_* / 素材 / 音视频）：判据 = 这一轮原话 + 最近几轮用户消息
       （dshRunTask 冻结在 opts.roundText；续跑轮也不会换成续跑指令）。noBrowser 已整档
       裁掉 browser_* 时不再重复点名。 */
    noBrowser: noBrowserOn,
    imSlim: !!opts.imSlim,
    chatSlim: !!opts.chatSlim,
    hasImages: !!(Array.isArray(opts.images) && opts.images.length),
    roundText: String(opts.roundText == null ? input == null ? "" : input : opts.roundText),
    roundHistory: opts.roundHistory,
  });
  /* 用户工具描述子（func call 单一真源，见 app-tools.js）：本轮绑定画布（= 会话所属画布）
     上的工具节点 + 工具库中开启「随时可调用」的工具。用 boundWf 而不是 S.wf：画布看着 A、
     工具与库接地按 B 的串台从此不可能 —— 描述子来自哪张图，tool-run 帧就只在那张图上找
     执行目标。
     纯净模式不再下发这些描述子（网关 handleRun 按 pure 清空 toolsJson）：工具节点属 MTNode
     注入，纯净轮只留引擎自带的能力 —— 这是「纯净」的应有含义，不是漏发。 */
  const agentTools = await agentUserToolsSnapshot(boundWf);
  /* 分节装配要先有配置指纹（快照的准入条件），而 dshRunSigOf 先读基础七项
     （workspace/model/provider/preset/effort/pure/maxTokens）再读网关 runtimeKey
     同源成分 —— 先把它们全定成局部量，探针与 runParams 共用同一份取值：
     本轮探针与续跑重发之间这些成分若漂移，网关会另起 runtime（即便握手把旧会话
    恢复出来，也是旧配置的上下文），所以它们必须进签名（见 dshRunSigOf 注释）。 */
  const runModel = opts.model || d.model || "deepseek-flash";
  const runMaxTokens = (() => {
    const t = effectiveDshMaxTokens(d.maxTokens);
    return t > 0 ? t : undefined;
  })();
  const runPreset = (() => {
    /* 纯净轮与基线条都用网关的 pure 档（预设文本 = 空串）：基线条要的就是「只有命中的那几节，
       没有角色前缀」—— 与它改语义之前（还叫纯净模式时）的产物逐字一致。 */
    if (pureOn || trimOn) return "pure";
    const p = opts.preset || d.preset || AGENT_PRESET_DEFAULT;
    /* 画布智能节点（nodeLock）跑内部 node 档：以办事为主，画布读取与节点 / 连线按
       本轮工具许可放行。判定 keyed 在「默认档」
       上而不是某个档名上 —— 默认档已从 standard 换成 minimal，老画布节点存的
       "standard" 与新默认都照常落到 node 档（行为逐字不变）；用户为节点显式
       挑选的其它档（code / cordis / lean）不改写。 */
    return nodeLock && (p === "standard" || p === AGENT_PRESET_DEFAULT)
      ? "node"
      : p;
  })();
  const runEffort = dshEffortOf(
    opts.effort,
    !!(opts.node && opts.node.kind === "proc_text"),
  );
  /* 联网搜索（DeepSeek 服务端工具）：设置里那枚全局开关（默认开）× 本路由能不能吃这套
     协议（判据真源 = app-agent.js 的 dshWebSearchOn / providerSupportsServerWebTools）。
     两项都成立才下发 —— 网关据此决定请求体里声明不声明 deepseek_web_search /
     deepseek_read_url，并把它折进 runtime key（wt: 指纹；换档 = 换 runtime）。
     思考档不另传：网关按本轮 effort 自己判（开着思考时上游走 deep_search —— kind 由服务端
     决定，协议里没有「强制深度搜索」的客户端参数，见 docs/deepseek-web-tools-probe.md §2.2）。 */
  const runWebSearch =
    typeof dshWebSearchOn === "function" &&
    typeof providerSupportsServerWebTools === "function" &&
    dshWebSearchOn() &&
    providerSupportsServerWebTools(provider);
  /* 跨轮回放：上一轮抓过的链接要把原始扩展块（deepseek_read_url 的 signature）原样带回去，
     否则下一轮那次抓取的正文会被上游静默丢掉且不报错（探针文档 §5）。数据源 = 本会话
     已落盘的助手消息里的 msg.webTools（见 app-assist.js 的 agentRoundMsgTail）。 */
  const runWebToolReplay = runWebSearch
    ? dshWebToolReplayOf(
        typeof agentSessionOfRun === "function" ? agentSessionOfRun(opts) : null,
      )
    : null;

  /* runtimeKey 同源成分的宿主侧取值（网关 getRuntime 的指纹输入，见 dshRunSigOf）：
     · apiKey / baseUrl / webSearchApiKey 上面已按路由定好（本路由密钥、端点、联网搜索 Key）；
     · persona = 本轮下发的宿主人设（主链路恒空，桌宠类独立进程由 main 直传 hostPersona）；
     · tools = 本轮工具描述子原文（网关 normRunTools → JSON 哈希 tl: 进 runtime key，
       工具集漂移 → 换 runtime 冷起 → 续跑点名撞 id collision，必须进签名）；
     · envPatch = 网关注入运行时的服务商密钥表 MTNODE_KEY_i 同源投影（= mtnodeProviders
       里每个可用服务商的 route/baseUrl/apiKey/api/models；key 表与端点模型任一漂移
       都让网关另起 runtime）。只取网关消费的字段，不含展示用 name。 */
  const runPersona = String(opts.persona || "").trim();
  const runToolsJson =
    agentTools.descs && agentTools.descs.length
      ? JSON.stringify(agentTools.descs)
      : "";
  const runEnvPatch =
    piProvs && piProvs.length
      ? JSON.stringify(
          piProvs.map((x) => ({
            route: x.route,
            baseUrl: x.baseUrl,
            apiKey: x.apiKey,
            api: x.api,
            models: x.models || [],
          })),
        )
      : "";
  /* 官方可吃图模型清单（只有 deepseek-official 路由下发，非官方路由一律不传 ->
     老网关忽略未知字段即行为不变）：网关凭它知道「本轮这条官方路由到底有哪些模型
     能吃图」，不必自己再猜服务商侧的模型清单。真源与 app-agent.js 的
      visionModelsForProvider("deepseek-official") 同一判据（input 含 image = 吃图），
     来源 = 该服务商实际配置 / 下发的官方目录 S.providerCatalog.deepseek；非吃图的
     也照实带着并标 image:false，让网关看到完整官方清单。目录缺席（懒加载未完成）时
     整条不下发 = 退回老路径。 */
  const runOfficialModels = (() => {
    if (provider !== "deepseek-official") return null;
    const list =
      S.providerCatalog && Array.isArray(S.providerCatalog.deepseek)
        ? S.providerCatalog.deepseek
        : [];
    const out = [];
    for (const m of list) {
      if (!m || !m.id) continue;
      out.push({
        id: String(m.id),
        name: String(m.name || m.id),
        image:
          typeof modelIsVision === "function"
            ? !!modelIsVision(m)
            : !!(Array.isArray(m.input) && m.input.includes("image")),
      });
    }
    return out.length ? out : null;
  })();
  const runOfficialModelsJson = runOfficialModels
    ? JSON.stringify(runOfficialModels)
    : "";
  const runSig = dshRunSigOf({
    workspace,
    model: runModel,
    provider,
    preset: runPreset,
    effort: runEffort,
    pure: pureOn,
    lean: leanOn,
    noCanvas: noCanvasOn,
    /* 真机调试档（应用开发会话）：换档 = 网关 ad: 指纹变 → 另一台 runtime，
       与 lean / noCanvas 同一判据，必须进签名（否则会把没 GUI 工具的旧会话当同配置续跑）。 */
    appDebug: appDebugOn,
    /* 开发调试档（mtnode_dev）：与 lean / noCanvas / appDebug 同一判据 —— 换档 = 网关 dd:
       指纹变 → 另起 runtime（否则会把「没调试工具的旧会话」当同配置续跑）。 */
    devDebug: devDebugOn,
    /* 名单通道也进签名：隐藏名单变化 = 网关 hx: 指纹变化 → 另起 runtime，点名续跑
       旧会话等于把别的可见集的上下文灌进本轮（与 lean / noCanvas 同一判据）。 */
    hide: hideToolsOn.join(","),
    maxTokens: runMaxTokens,
    /* runtimeKey 同源成分（漂移 = 网关换 runtime 冷起，握手恢复也只拿回旧配置的上下文，
       必须进签名 → 漂移即判整轮重发） */
    apiKey,
    baseUrl,
    webSearchKey: webSearchApiKey,
    persona: runPersona,
    tools: runToolsJson,
    envPatch: runEnvPatch,
    /* 官方可吃图模型清单也进签名（口径同 envPatch 的服务商密钥表）：清单漂移 =
       网关换 runtime 冷起，此时握手恢复出来的只是旧配置的上下文，必须判整轮重发。 */
    officialModels: runOfficialModelsJson,
    /* 联网搜索总开关也进签名：它决定网关 runtime key 的 wt: 成分（换档 = 换一台 runtime）。
       不把回放内容算进来 —— 那是每轮变化的数据，不是 runtime 配置。 */
    webTools: runWebSearch ? 1 : 0,
    chatBare: !!opts.chatBare,
  });
  /* 调用方携带了中断/暂停续跑会话且同时给出预期配置指纹 resumeSessionSig：
     先核对本轮 runSig —— 若配置（模型/服务商/档位/工具集等）已变化，自动退回完整
     fallbackInput / fallbackSystemPrompt 走新会话，绝不拿旧配置硬续；
     若一致且附带了 resumeInput（如新发消息只传 latest），才精简下发。 */
  const rawResumeSid = String(opts.resumeSession || opts.autoResumeSession || "").trim();
  const wantResumeSig = String(opts.resumeSessionSig || "").trim();
  const resumeSigOk = !wantResumeSig || wantResumeSig === runSig;
  if (rawResumeSid && !resumeSigOk) {
    if (opts.fallbackInput != null) input = opts.fallbackInput;
    const nextSys =
      opts.fallbackSystemPrompt != null
        ? opts.fallbackSystemPrompt
        : opts.systemPrompt;
    opts = Object.assign({}, opts, {
      resumeSession: "",
      autoResumeSession: "",
      resumeSessionSig: "",
      resumeInput: undefined,
      systemPrompt: nextSys,
    });
  } else if (rawResumeSid && resumeSigOk && !String(opts.resumeSession || "").trim()) {
    opts = Object.assign({}, opts, { resumeSession: rawResumeSid });
  }
  /* 命中不到完整一节的情况（续跑轮的宿主人设已经落在被 resumed 的 session 里，见 dshRunTask
     的 systemPrompt:""；纯净轮一节都不发、基线条只发命中的那几节）一律作废快照并走全量旁路
     —— 绝不允许「上一轮发过」被当成本轮可以省的依据。 */
  const resumeRound = !!String(opts.resumeSession || "").trim();
  if (resumeRound && opts.resumeInput != null) {
    input = opts.resumeInput;
    opts = Object.assign({}, opts, { systemPrompt: "" });
  }
  if (pureOn || trimOn || resumeRound) invalidatePromptSections(runKey);
  /* 基线条的命中表（真源 = app-prompt-sections.js 的 promptTrimSections，会话侧
     agentSessionSend 用的是同一个函数）：输入 = **这一轮用户自己说的那句话**
     （opts.userText —— 调用方在拼【系统注入 · 本轮流程指令】之前就把它交进来）。
     一节都没命中 → 空表 → 下面出空串。
     为什么不能拿 input / roundText 算（真机现场 · 纯闲聊也下发 2849 字符）：会话侧 input =
     「用户(最新)：<原话>」+「【系统注入 · 本轮流程指令】…」，而那段指令文本自己就带
     「Skill」「画布」「节点」这些字（见 app-plan.js 的 planFlowDirective）—— 拿整条 input
     去算命中，命中表恒为真，这一档等于永远不生效。roundText 仍留给工具族按需注册
     （那边的判据本来就该看整轮输入），分节命中只看 userText。 */
  const pureInput =
    opts.userText == null
      ? String(opts.roundText == null ? (typeof input === "string" ? input : "") : opts.roundText)
      : String(opts.userText);
  const pureSections =
    trimOn && typeof promptTrimSections === "function"
      ? promptTrimSections(pureInput, { planMode: !!opts.planMode })
      : null;
  /* 七段片段来源与改造前一字不差，只把「顺序 + 丢空节 + 拼接」交给内核：
     节序即历史顺序（语言口味放最后，紧贴上下文尾部模型最容易照做），nodeLock 决定
     要不要 node_capability 节；diff 出厂关闭 → text 与旧的 join("\n\n") 逐字节等价。 */
  const promptSectionParts = [
    {
      id: PROMPT_SECTION_IDS.persona_host,
      text: opts.systemPrompt || "",
    },
    { id: PROMPT_SECTION_IDS.skill_index, text: indexBlock },
    {
      id: PROMPT_SECTION_IDS.db_grounding,
      text: dbGrounding,
    },
    {
      id: PROMPT_SECTION_IDS.tool_policy,
      /* 「本轮不注册读画布工具」那句只在 Gate A 单独生效时说：一旦走整档闸
         （用户声明与画布无关），连 mtnode_canvas_edit 都没注册，那句「收尾用 edit
         改本节点」就成了假指令 —— 此时改由人设说明整档口径。 */
      text: agentToolPolicySystemNote({
        nodeLock,
        noCanvasRead: noReadOn && !noCanvasOn,
        runKey,
      }),
    },
    {
      id: PROMPT_SECTION_IDS.node_capability,
      text: nodeLock ? agentNodeCapabilityNote() : "",
    },
    {
      id: PROMPT_SECTION_IDS.plan_mode,
      text: opts.planMode ? planModeSystemNote() : "",
    },
    /* 语言口味放最后（节序表把它钉在末位）：紧贴上下文尾部，模型最容易照做 */
    { id: PROMPT_SECTION_IDS.lang_taste, text: agentLangTasteNote() },
  ];
  /* 分节取舍：
     · 纯净轮（pureOn）→ **整份空表**：真正的无 prompt（人设 / 技能索引 / 接地注记 / 许可注记 /
       计划注记 / 语言口味一节都不发，连 persona_host 也不发）。
     · 基线条（trimOn）→ 只留本轮原话命中的那几节（persona_host 由调用方按同一份命中表裁过，
       原样透传，它也可能是空串 → buildSections 照旧丢空节）；一节都没命中 → 空表。
     · 其余（全量档：拷问 / 热修轮）→ 原样全发。 */
  const promptSections = buildSections(
    pureOn
      ? []
      : trimOn
        ? /* 命中表函数不在（老沙箱只抠单文件）时基线条退回「什么都不发」 */
          !pureSections
          ? []
          : promptSectionParts.filter(
              (p) =>
                p.id === PROMPT_SECTION_IDS.persona_host ||
                pureSections.has(p.id),
            )
        : promptSectionParts,
  );
  const promptRender = renderSections(runKey, promptSections, {
    sig: runSig,
    full: resumeRound,
    /* 纯净轮 / 基线条每轮现算（基线条的命中表随本轮原话变），不留快照 —— 绝不让
       「上一轮发过」成为下一轮可以省的依据（与上面那句 invalidate 同一口径）。 */
    record: !pureOn && !trimOn,
  });
  const runParams = {
    workspace,
    input: String(input || ""),
    model: runModel,
    maxTokens: runMaxTokens,
    apiKey,
    baseUrl,
    webSearchApiKey,
    /* 工具节点函数调用清单：网关按指纹分池并注入运行时 tools-plugin.mjs */
    tools: agentTools.descs,
    /* 纯净轮 = 空串（真正的无 prompt）；基线条 = 命中哪几节就发哪几节，一节都没命中时
       promptRender.text 自然也是空串；全量档 = 整段。*/
    systemPrompt: promptRender.text,
    /* 跨轮注入预留的出参（runKey + sig + 每节哈希）：老网关忽略即降级保底，
       等 dsh 线协议支持 session 常驻后据此只重注变化分节 */
    sectionCache: promptRender.sectionCache,
    /* pure 标记必须原样下发网关：gateway 据此强制空预设文本，并给运行时进程
       注入 MTNODE_PURE（引擎侧 pure-prompt 插件与 cordis 门控全看这个环境变量）。
       此前 runParams 漏掉该字段 → 网关 pureFlag 恒为 false，纯净分支沦为死代码，
       这正是「纯净模式实现有误」的根因。 */
    pure: pureOn,
    /* 按运行裁剪可见工具集的两个整档标记（见上方 leanOn / noCanvasOn）：网关把它们
       注入 spawn env（MTNODE_LEAN_TOOLS / MTNODE_NO_CANVAS）并写进 runtime key。
       老网关忽略未知字段 = 全量注册，降级保底。 */
    lean: leanOn,
    noCanvas: noCanvasOn,
    /* 第三个通道：按名字的隐藏名单（见 dshHiddenToolsFor）。网关归一（白名单 + 去重
       + 排序）后进 runtime key 的 hx: 指纹并注入 MTNODE_HIDE_TOOLS；空名单不下发
       （= 老网关同一条路径，可见集一字不变）。 */
    hideTools: hideToolsOn.length ? hideToolsOn : undefined,
    /* 第四个整档标记：浏览器工具（browser_*，仅会话可用）。用户已确认的口径
       「仅会话；纯净模式与画布节点不注册」：
         · 画布智能节点（nodeLock）= 没人看着的自动运行 → 整只不注册；
         · 用户声明「与画布无关」的会话 → 一并按不注册处理（那个开关的意图是省 token /
           与工程无关，不是「让浏览器自动跑」）。
       网关把它注入 spawn env（MTNODE_NO_BROWSER）并写进 runtime key：可见集变了就
       换一台运行时，与 lean / noCanvas 同一判据。老网关忽略未知字段 = 照旧注册。 */
    noBrowser: noBrowserOn,
    /* 第五个整档标记：真机调试（mtnode_gui，只有「属于某个应用」的会话带这一位，
       见上方 appDebugOn）。网关把它注入 spawn env（MTNODE_APP_DEBUG）并写进 runtime key：
       会话因此能开应用自己的窗口、点一遍、读文字、截图；其余会话与节点不注册它。
       老网关忽略未知字段 = 少一个工具，降级保底。 */
    appDebug: appDebugOn,
    /* 开发调试档（mtnode_dev）：网关把它注入 spawn env（MTNODE_DEV_DEBUG）并写进 runtime key。
       默认关（扩展能力管理里的总开关）→ 老网关忽略未知字段 = 少一个工具，降级保底。 */
    devDebug: devDebugOn,
    preset: runPreset,
    effort: runEffort,
    provider,
    /* 联网搜索（DeepSeek 服务端工具）总开关：true = 本轮请求体声明 deepseek_web_search /
       deepseek_read_url。老网关忽略未知字段 = 一条都不声明（联网搜索不可用，其余行为不变）。 */
    webTools: { enabled: runWebSearch },
    /* 上一轮的工具账本原文（含 signature）：给适配器拼回 assistant 消息用；空 = 不下发。
       只在开关打开时带 —— 关掉就没有「回放」这回事。 */
    webToolReplay: runWebToolReplay || undefined,
    mtnodeProviders: piProvs,
    /* 官方可吃图模型清单（仅 deepseek-official 路由带，见 runOfficialModels）：
       网关据它判「本轮这条官方路由有哪些模型能吃图」。纯追加 —— 老网关忽略该字段。 */
    officialModels: runOfficialModels || undefined,
    /* 允许单次运行显式覆盖权限档（如开发节点「问询」强制 read-only 只读回答）；
       未指定时沿用全局预设 / 节点自身设定 */
    permissionPreset:
      opts.permissionPreset || resolveNodePermissionPreset(opts.node, d),
    /* 图像输入(绝对路径,网关写入附件库后随消息发给视觉模型) */
    images:
      Array.isArray(opts.images) && opts.images.length
        ? opts.images.slice()
        : undefined,
    /* 会话附件（PDF / Word / 文本 / 表格）：每项 {fileId, name, kind, size, purpose, host, at,
       path}（上传失败那条只有 path，网关退化成把本机路径交给模型）。网关把 file_id 写进
       用户消息末尾的附件标记，运行时在 fetch 层还原成服务商原生的附件部分 ——
       标记格式与自我保护见 dsh/gateway/llm-attachments.mjs。 */
    files:
      Array.isArray(opts.files) && opts.files.length ? opts.files.slice() : undefined,
    /* 断点续跑（重发闸的「优先续跑」分支）：点名沿用上一轮那条 dsh 会话，
       运行时带着原上下文继续，而不是新铸一个空会话。网关判它在本机不可续跑时
       以 RESUME_UNAVAILABLE 报错收轮、绝不静默新铸，由 dshRunTask 退回整轮重发。 */
    resumeSession: String(opts.resumeSession || "").trim() || undefined,
    /* 活动流（浏览器活动右边栏）的归属会话＝渲染层会话 id：网关拿它给这一轮的
       浏览器动作 / 命令 / 文件摘要盖章，面板据此「跟随当前会话」过滤
       （见 dsh/gateway 的 hostSessionTagOf 与 renderer/app-browser.js 的 BA.setSession）。
       取值：调用方显式给的 opts.hostSessionId > runKey 里的会话（会话聊天 / 计划执行 /
       长任务续跑都是 runKey = "agent:<会话id>"）> 节点绑定的会话（画布上的智能任务节点）。
       都没有（助手 / 未绑定节点）＝不带，那类条目不算进任何会话的账上。 */
    hostSessionId: dshHostSessionIdOf(runKey, opts),
    chatBare: !!opts.chatBare,
  };
  /* 本轮配置指纹：与网关报回的 session id 一起登记（见 captureRunSession），
     重发闸据此判断「这条会话还是不是这一套配置跑出来的」；runSig 已在分节装配前
     算出，口径 = dshRunSigOf 全量成分（含网关 runtimeKey 同源成分：apiKey / baseUrl /
     webSearchKey / persona / tools / envPatch）—— 这些漂移即换 runtime 冷起，
     握手恢复也只拿回旧配置的上下文，指纹变化正是退回整轮重发的判据。 */
  S._runSig = S._runSig || {};
  S._runSig[runKey] = runSig;
  /* 可续跑会话登记表：session 帧最先到达，done / error 上的 sessionId 兜底 */
  S._runSession = S._runSession || {};
  const captureRunSession = (id) => {
    const sid = String(id || "").trim();
    if (!sid) return;
    S._runSession[runKey] = { sid: sid, sig: runSig, at: Date.now() };
    if (typeof opts.onSession === "function") {
      try {
        opts.onSession({ sid: sid, sig: runSig, runKey: runKey });
      } catch (_) {}
    }
  };
  /* 本次 run 的工具定位表：tool-run 帧按描述子 key 回来时在这里找执行目标 */
  S._runToolDescs = S._runToolDescs || {};
  S._runToolDescs[runKey] = agentTools.byKey;
  /* 这一轮的「来自」归属：提问 / 审批卡片头部那行文案 + 点击跳转目标。
     runKey 已在组装 runParams 之前定型（会话 = agent:<id> / 节点 = node.id / 助手 = assist），
     这里只读不算，一次 run 定一次归属，后续推卡片直接复用。 */
  const ixSrc = dshIxSrcOf(opts, runKey);
  /* 起轮前的最后一道闸：装配这一大段（读盘 / 分节 / 工具快照）跑完，用户早就按过 ■ 了
     → 一个请求都不发。取消句柄此刻还没登记，网关侧的早到取消（wantCancelTag）只覆盖
     已送达网关的轮次，这段空白只能靠终止戳自己判。 */
  if (dshStopStamped(runKey, stopBase)) {
    if (S._runToolDescs) delete S._runToolDescs[runKey];
    return Promise.reject(new Error(I18n.t("已手动终止")));
  }
  /* 网关凭 cancelTag 精确关闭「这一次运行」自己的运行时进程。
     dsh 线协议没有逐轮取消，过去只能按工作目录整批关 → 停一个会话会把同目录的
     其它会话（含画布助手）一起打断。 */
  runParams.cancelTag = runKey;
  S._runCancels = S._runCancels || {};
  /* 本轮轨迹开一盏：按步切段的运行轨迹与取消句柄同键，互不串台。
     续跑那一轮（keepTrace）例外：失败轮已经写出来的前半正文必须留在轨迹里，
     续写接在后面，归档段才能还原「前半 + 续写后半」这条完整时间线。
     续跑起步（opts.resumeSession 非空）额外把轨迹里的**思考**段切开（收口，不删）：
     已经思考过的内容原样留在时间线上，新一轮的思考另起一段，不与上一段混成一块
     （见 traceSplitThink —— 旧口径在这里整段摘掉，等于把会话里的思考内容删了）。 */
  if (!opts.keepTrace) traceReset(runKey);
  else if (opts.resumeSession) traceSplitThink(runKey);
  /* 会话轮号落号（本次需求 · 用户已确认口径）：第 N 轮 = 该会话里用户第几次发送，
     由调用方（app-assist 的 agentRoundOfRun）算好随 opts.round 透传。
     轮头编号**只认它**，不再用网关的 turn 值：turn 是模型往返次数，一次发送里调几次
     工具就会 +1，按它分轮会把同一次发送的正文与工具调用拆到不同的轮头里
     （用户报的「一个在第一轮、一个在全部」正是这个成因 + 段上没记轮号）。
     keepTrace（5s×5 重发 / 续跑 / 长任务纠错轮）沿用开轮时那一个号：同一逻辑轮不换轮头；
     keepTrace 又没带号时保留轨迹上原有的号。拿不到号（非会话运行）就留 0 = 不编号。 */
  {
    const rn = traceNum(opts.round, 0);
    if (rn > 0) traceOf(runKey).round = rn;
  }
  /* 本次运行的唯一实例标识：同 runKey 可能被连续两轮复用（如「立即终止 + 立刻重发」），
     旧一轮的 finish 只能删自己的条目，绝不能误删新一轮的 —— 否则新一轮会被看门狗
     当成「已手动终止」、回复变成（已终止），两轮乱序。 */
  const runInst = {};
  S._runCancels[runKey] = {
    cancelTag: runKey,
    workspace: runParams.workspace,
    model: runParams.model,
    maxTokens: runParams.maxTokens,
    apiKey: runParams.apiKey,
    baseUrl: runParams.baseUrl,
    _runInst: runInst,
  };
  /* 本次运行的 Token 台账归属：会话 / 绑定节点的会话 / 画布助手 */
  const tokOwner =
    typeof tokOwnerForRun === "function" ? tokOwnerForRun(opts) : null;
  /* 轮次归属键（dshRunTask 算好随 opts 透传）：缺省回落 runKey，只用于逐轮明细 */
  const tokRoundKey = String(opts.tokRoundKey || runKey || "default");
  const t0 = Date.now();
  /* 起跑即登记（见 dshRunLongMark）：留作诊断（哪一轮还挂着，配 dshRunLongDrop 成对清） */
  dshRunLongMark(runKey);
  /* 交互面板:仅首个 run 清空,后续 run 保留其他会话/节点在途的提问与审批 */
  if (!(S._runCount || 0)) ixReset();
  S._runCount = (S._runCount || 0) + 1;
  /* 会话最忙时画布交互优先（本次需求）：把「有一轮在跑」这件事记到帧预算调度器上 ——
     自动保存的调度窗口按它放宽，会话侧的排队项也按它让帧（见 app-frame-budget.js）。 */
  dshSchedNoteRun(1);
  if (opts.node && isAgentSuperPerm(opts.node) && opts.node.agentPermOutside === "ask") {
    if (S._agentPermSessionPaths) delete S._agentPermSessionPaths[opts.node.id];
  }
  /* 绑定本次运行的画布 = 上面解析出的会话所属画布：beginCanvasRun / endCanvasRun 继续成对
     （栈顶供「有画布写入在飞」判定与既有 canvas 事件路由用），用户中途切去别的画布干活
     也不会把本轮归属换成另一张图。 */
  beginCanvasRun(boundWf);
  const scopeLock = nodeLock;
  if (scopeLock) {
    S._canvasNodeAgentDepth = (S._canvasNodeAgentDepth || 0) + 1;
    /* 只记「此刻有画布智能节点在跑」这一层（restrictOtherCanvases 用它把可见范围锁在
       本轮绑定的那张画布上）。**不再**给这一轮挂画布硬锁：本次需求起，智能节点可以用
       canvas_read 读画布、用 canvas_nodes 建节点 / 连线（临界类别走工具许可询问），
       硬锁会让「读画布」这条授权兑现不了（见 NODE_AGENT_TOOL_POLICY）。 */
  }
  if (opts.node && boundWf) {
    S.nodeWfId = S.nodeWfId || {};
    S.nodeWfId[opts.node.id] = boundWf.id;
    rememberWf(boundWf);
  }
  /* 节点级工具轨迹(思考弹窗展开查看参数/结果) */
  if (opts.node) {
    S.nodeTools = S.nodeTools || {};
    S.nodeTools[opts.node.id] = [];
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    let seenError = "";
    /* 用户主动关闭时的原始报文（判据见 dshUserClosedErrorOf）：非空 = 这一轮是用户
       自己关掉的，收尾走中性状态行，既不当错误、也不落 err 段、也不发给界面。 */
    let userClosedRaw = "";
    /* 取消句柄消失的那一刻（0 = 句柄还在）：终止兜底从这一刻起算宽限，
       不看 lastActivity —— 见下方 watchdog 注释 */
    let cancelSeenAt = 0;
    /* SDK finalResponse 只含最后一条 assistant 正文;累计全部 text-delta 才是完整输出。
       续跑那一轮从已累计的半截正文起步（seedText），返回值才是整轮完整正文 */
    let accText = String(opts.seedText || "");
    /* 本轮 callId → 工具入参（tool 帧现采）：沙箱升权审批帧只带 justification，
       目标路径得从这次调用的 file_path 里取，见 autoApproveRunWrite。 */
    const runCallArgs = Object.create(null);
    /* 看门狗：网关 / 运行时卡住（harness.run 不返回、不发 done）时保证本轮一定收尾，
       渲染层绝不永久等待 —— 否则 assistRunning / st.running 残留 true，新消息全被丢弃，
       AI 回复永不追加，列表最底层永远停在旧会话内容（画布助手卡死 Bug 的根因）。
       - 终止宽限：用户点「■ 终止」后 dshCancelActive 会删掉 _runCancels 条目，
         若网关 N 秒内不响应取消 → 兜底强制 finish；
       - 静默超时：超过 DSH_RUN_IDLE_TIMEOUT_MS 无任何事件、且没有待处理提问/审批
         （模型在等用户回答是合法静默）→ 自动取消并终止。 */
    const DSH_WATCHDOG_INTERVAL_MS = 5000;
    const DSH_CANCEL_GRACE_MS = 10000;
    const DSH_RUN_IDLE_TIMEOUT_MS = 30 * 60 * 1000;
    /* 有未消费的提问 / 审批 / **浏览器求助卡片** / **画布确认框**时**永久等待**
       （本次需求 · 拷问共识：所有「等用户回应」的东西一条口径）：
       原实现给 2 小时，超时后自动取消 —— 用户正好在登录 / 看页面 / 慢慢填答案时，
       这一刀下来就是「我明明答了，会话却自己停了」。现在只要还有东西在等用户
       （pendingWait > 0）就不设上限：唯一能结束这一问的是用户自己（作答 / 稍后 / 中断 /
       确认或拒绝那张框）。真正的「引擎挂了」由会话里的终止键与各卡片自己的出口兜。 */
    const DSH_IX_WAIT_TIMEOUT_MS = Number.POSITIVE_INFINITY;
    let lastActivity = Date.now();
    const finish = (ok, val, keepRunSession) => {
      if (settled) return;
      settled = true;
      clearInterval(watchdog);
      /* 这一轮攒着还没派发的增量帧先补派一次（收尾路径可能来自看门狗 / 手动终止，
         最后半截正文不能因为排队被吞掉；正常 done 路径在这次收尾前已经 flush 过） */
      dshEvFlushRun(runKey);
      /* 本轮工具定位表只活到本轮结束：下一轮重收集（画布 / 工具库可能已变） */
      if (S._runToolDescs) delete S._runToolDescs[runKey];
      /* 只删自己这一轮登记的条目：同 runKey 的下一轮可能已覆盖它（见 runInst 注释），
         误删会让新一轮被看门狗当成「已手动终止」 */
      if (S._runCancels) {
        const cur = S._runCancels[runKey];
        if (cur && cur._runInst === runInst) {
          delete S._runCancels[runKey];
          /* 同一 runKey 被新一轮顶掉时也要清长任务时基，否则键会一直挂着 */
          dshRunLongDrop(runKey);
        }
      }
      S._runCount = Math.max(0, (S._runCount || 1) - 1);
      /* 与起跑那一笔成对：这一轮不再占用「会话在跑」的那档调度窗口 */
      dshSchedNoteRun(-1);
      /* 本轮收尾把这一轮推上来的卡片**按族收口**（见 ixEndRound）：危险动作确认卡当场
         撤卡，提问卡 / 审批卡 / **浏览器求助卡**（本次需求：求助卡与询问卡同族）转
         「这一轮已经结束」态留住（回答没丢，卡上给一枚键把它当新消息发出去），
         并在会话里落一行可复核的痕迹。另一条在途会话的卡片不受影响（只按 runKey 过滤） */
      ixEndRound(runKey);
      /* 同理撤掉这一轮挂起的宿主确认框（画布修改 / 危险操作）：本轮已经封口，
         再留着就是一张点「确认」也没人回执的死框 */
      if (typeof canvasConfirmDropRun === "function")
        canvasConfirmDropRun(runKey);
      endCanvasRun(boundWf);
      /* 编辑事务的回合末收口（开关 canvases.editTxn = on 才有攒着的）：本轮攒下的
         「该重绘 / 该落盘」在这里各做一次 —— 放在 endCanvasRun 之后，此时画布可见性
         已按运行前的归属还原，用户看到的就是最终那一屏。开关 off 时这里是空操作。 */
      if (typeof commitCanvasEditTxn === "function") commitCanvasEditTxn(runKey);
      if (scopeLock) {
        S._canvasNodeAgentDepth = Math.max(
          0,
          (S._canvasNodeAgentDepth || 1) - 1,
        );
      }
      /* 本轮跑完了（成功）：它登记的可续跑会话就此作废，绝不留给下一次运行 ——
         下一次是新的任务，拿旧会话续跑会把上一轮的上下文灌进来。
         失败收尾不清：正是失败那一轮留着的会话才是重发闸的续跑原料。
         被用户「⏸暂停」收尾的这一轮也不清（keepRunSession）：暂停不是跑完，
         会话留在表里，宿主点「继续」时按它点名那条 dsh 会话从中断处接下去。 */
      if (ok && !keepRunSession && S._runSession) delete S._runSession[runKey];
      if (ok) resolve(val);
      else reject(val instanceof Error ? val : new Error(String(val || "")));
    };
    const watchdog = setInterval(() => {
      if (settled) return;
      /* 每拍兜底自毁：网关被强杀 / 老版网关不发撤帧时 ix-drop 不会来，挂起的
         宿主确认框靠同一个判活口径（取消句柄是否还在）自动消失 */
      if (typeof canvasConfirmPruneOrphans === "function")
        canvasConfirmPruneOrphans();
      const h = S._runCancels && S._runCancels[runKey];
      const idle = Date.now() - lastActivity;
      if (!h || (h && h._runInst !== runInst)) {
        /* 条目被 dshCancelActive 删除 = 用户请求终止；或已被同 runKey 的新一轮覆盖。
           兜底收尾按「句柄消失多久」起算（cancelSeenAt），不看 lastActivity：本轮被判死之后
           网关若还在吐帧，idle 会被这些帧一路刷新，旧口径下「已请求终止」可以永远不落地
           （停止不生效、running 一直挂着、这一轮还占着重发判定）。 */
        if (!cancelSeenAt) cancelSeenAt = Date.now();
        if (Date.now() - cancelSeenAt >= DSH_CANCEL_GRACE_MS)
          finish(false, new Error(I18n.t("已手动终止")));
        return;
      }
      cancelSeenAt = 0;
      /* 模型等待用户回答（提问 / 审批 / 求助卡 / 画布确认框）时没有任何事件，属合法静默：
         这些一律**永久等待**（上限见 DSH_IX_WAIT_TIMEOUT_MS），只有真的一个等用户的
         东西都没有时才按静默上限兜底，免得引擎挂死时 UI 无限卡着。
         只数本 runKey 的：全局条数会把「别的会话正挂着提问」算进本轮静默。 */
      const pendingIx = ((S.activeIx && S.activeIx.items) || []).filter(
        (x) => x && x.runKey === runKey,
      ).length;
      const pendingWait =
        pendingIx +
        (typeof canvasConfirmPendingOf === "function" ? canvasConfirmPendingOf(runKey) : 0);
      if (idle >= (pendingWait ? DSH_IX_WAIT_TIMEOUT_MS : DSH_RUN_IDLE_TIMEOUT_MS)) {
        try {
          dshCancelActive(runKey, { auto: true });
        } catch (_) {}
        finish(
          false,
          new Error(
            I18n.t(
              pendingWait
                ? "交互等待超时，已自动终止"
                : "运行长时间无响应，已自动终止",
            ),
          ),
        );
      }
    }, DSH_WATCHDOG_INTERVAL_MS);
    window.api
      .dshRun(
        runParams,
        (msg) => {
          if (settled) return;
          /* 任何业务事件（含 canvas / db 工具回执）都刷新看门狗的活动时间戳 */
          lastActivity = Date.now();
          /* 断点续跑的原料：网关在起真实轮之前就把本轮 dsh session id 报回来
             （session 帧，运行时自行改铸 id 时还会再报一次），done / error 上各带
             一份兜底 —— 拿到它，这一轮失败后才有可能接着写而不是从头再烧一遍。
             本轮成功结束时在 finish 里清掉这个键。 */
          if (msg.type === "session") {
            captureRunSession(msg.data && msg.data.sessionId);
          } else if (
            (msg.type === "done" || msg.type === "error") &&
            msg.data &&
            msg.data.sessionId
          ) {
            captureRunSession(msg.data.sessionId);
          }
          if (msg.type === "canvas") {
            /* 把这一轮的 runKey 与帧上的 sessionId 透传给宿主：确认框据此登记归属，
               本轮结束 / 被终止时才能自动撤框（见 app-nodes.js canvasConfirm*）。
               wf = 本轮绑定画布（= 会话「所属画布」）：画布写与应用写一律按它路由，
               不再依赖运行栈栈顶 —— 用户切去别的画布干活时，会话的改动仍精准命中
               它自己那张图，也绝不会顺手写进用户正开着的前台画布。 */
            handleCanvasEvent(msg.data || {}, {
              planMode: !!opts.planMode,
              runKey,
              sessionId: (msg.data && msg.data.sessionId) || "",
              wf: boundWf,
              /* 画布事件路由不再按「是不是画布智能节点」拒帧：智能节点与其它轮一样
                 走本轮工具许可（读画布 / 节点与连线放行，见 NODE_AGENT_TOOL_POLICY）。 */
              nodeLock,
            });
            return;
          }
          if (msg.type === "db") {
            handleDbToolEvent(msg.data || {}, opts.node, boundWf);
            return;
          }
          if (msg.type === "gui") {
            /* 真机调试（mtnode_gui · 应用开发会话）：GUI 动作只有主进程能执行，
               这里转一次手（api.dshGuiRun），回执经 dshInteract kind:'gui' 回网关。
               见 app-nodes.js 的 handleGuiToolEvent。 */
            if (typeof handleGuiToolEvent === "function")
              handleGuiToolEvent(msg.data || {}, { runKey });
            return;
          }
          if (msg.type === "dev") {
            /* 开发调试（mtnode_dev · 「开发调试」总开关打开的那一轮）：起实例 / CDP 动作
               同样只有主进程能执行，这里转一次手（api.dshDevRun），回执经
               dshInteract kind:'dev' 回网关。见 app-nodes.js 的 handleDevToolEvent。 */
            if (typeof handleDevToolEvent === "function")
              handleDevToolEvent(msg.data || {}, { runKey });
            return;
          }
          if (msg.type === "manifest") {
            /* 项目 manifest 工具（mtnode_manifest）：宿主按「显式 root > 画布工作目录」
               读写 <root>/manifest.json（数据层 manifest-store.js），结果经
               dshInteract kind:'manifest' 回传。没有工作目录 / 没 init 都回错误文本
               （工具失败但会话不中断，与 db / facts 同一口径）。见 app-manifest.js。 */
            if (typeof handleManifestToolEvent === "function")
              handleManifestToolEvent(msg.data || {}, opts.node, boundWf);
            return;
          }
          if (msg.type === "shot") {
            /* 截屏标注工具（mtnode_screenshot）：先弹一只对话框（写一句话 + 可选本机图片
               路径），用户点「开始截图…」才冻结鼠标那块屏，框选 → 标注 → 完成，回执把
               「图（截图或他给的路径）+ 编号清单 + 他写的那句话」送回去（kind:'shot'）。
               用户取消 = canceled，工具以正常结果收场，会话不中断。实现体在 app-shot.js。 */
            try {
              if (window.MTNodeShot && typeof window.MTNodeShot.handleToolEvent === "function")
                window.MTNodeShot.handleToolEvent(msg.data || {});
            } catch (_) {}
            return;
          }
          if (msg.type === "facts") {
            /* AI 事实库工具（mtnode_facts）：宿主按本轮绑定画布读写本画布的 ai-facts.json，
               结果经 dshInteract kind:'facts' 回传。没有绑定画布就回错误文本（会话不中断，
               与 db / tool-run 同一口径）。实现体在 app-ai-facts.js。 */
            handleAiFactsToolEvent(msg.data || {}, boundWf);
            return;
          }
          if (msg.type === "recall") {
            /* 会话反查工具（mtnode_recall）：宿主按「本轮绑定会话 > 显式 sessionId」读自己
               的会话存储 —— 上下文被手动压缩（_fold）、被运行时自动压缩（压缩记录里
               kind:'auto' 那一类）、或被 AGENT_HIST_MAX_CHARS 从最早处截断之后，早期原文仍在盘上，
               四个动作（outline / search / read / context）按索引 / 关键词 / 区间把它取回来，
               全部只读、单次调用可重复。条数与字数上限一律由宿主夹住（见
               app-session-recall.js 的常量），绝不把整份会话塞进回包。
               结果经 dshInteract kind:'recall' 回传。没有绑定会话 / 读不到会话文件一律回
               错误文本（这一次工具调用失败，会话不中断，与 db / facts / manifest 同一口径）。 */
            if (typeof handleSessionRecallToolEvent === "function")
              handleSessionRecallToolEvent(msg.data || {}, { runKey: runKey, node: opts.node });
            return;
          }
          if (msg.type === "asset") {
            /* 素材库 / 窗口截图工具（mtnode_assets）：宿主读库、读条目、拍窗口静帧，
                结果经 dshInteract kind:'asset' 回传。许可闸在 assetToolEventReplied 里
                按「素材库与截图」（assets_read）判：拒 = ok:false 错误文本回执，
                会话不中断（与 db / tool-run 同一口径）。 */
            handleAssetToolEvent(msg.data || {}, runKey);
            return;
          }
          if (msg.type === "tool-run") {
            /* 工具节点 func call：宿主执行节点内部图并回执结果；任何失败都以
               错误文本回执（会话不中断），见 app-tools.js handleToolRunEvent。
               执行目标按本轮绑定画布找（描述子就是从那张图收集的），不看 S.wf。 */
            try {
              handleToolRunEvent(msg.data || {}, {
                runKey,
                wf: boundWf,
                toolDescs: (S._runToolDescs && S._runToolDescs[runKey]) || {},
              });
            } catch (_) {}
            return;
          }
          if (msg.type === "error" && msg.data && msg.data.message) {
            /* 用户主动关闭：这条工程报文不是故障（判据见 dshUserClosedErrorOf）→
               不记 seenError、不进轨迹 err 段、也不派给界面；收尾按中性状态呈现。 */
            if (dshUserClosedErrorOf(runKey, msg.data.message))
              userClosedRaw = String(msg.data.message);
            else seenError = msg.data.message;
          }
          if (msg.type === "approval") {
            const node = opts.node;
            if (
              node &&
              isAgentSuperPerm(node) &&
              node.agentPermOutside === "ask"
            ) {
              handleSuperAskApproval(node, msg.data || {}, workspace).then(
                (handled) => {
                  if (!handled) ixPush("approval", msg.data || {}, runKey, ixSrc);
                },
              );
              return;
            }
            /* 本会话已放行过的同类沙箱升权（用户点过「本会话后续都放行」）：
               直接放行，不弹卡 —— 沙箱拒绝第一次问过，后续同类不再打扰 */
            if (dshAutoApproveSandboxSession(msg.data || {}, runKey)) return;
            /* 本轮写根内的沙箱升权（团队专家维护事实库）：直接放行，不弹卡片 */
            if (autoApproveRunWrite(msg.data || {}, runKey, workspace, runCallArgs))
              return;
            ixPush("approval", msg.data || {}, runKey, ixSrc);
            return;
          }
          if (msg.type === "question") {
            ixPush(msg.type, msg.data || {}, runKey, ixSrc);
          }
          /* 会话自己的浏览器：确认框（风险域名 / 危险动作）与求助卡（登录墙 / 待验证 /
             需要补充信息 / 卡住）。两者走同一条 browser 帧，渲染器是下面同一张卡；
             活动流条目（browser-act）由 app-browser.js 的全局订阅单独收，不在这里处理。 */
          if (msg.type === "browser") {
            ixPush("browser-help", msg.data || {}, runKey, ixSrc);
          }
          /* 运行时撤问(提问被中止 / 审批被取消):同步撤卡,别留幽灵卡片 */
          if (msg.type === "ix-drop") {
            const dropId = (msg.data && msg.data.id) || "";
            ixDrop(dropId);
            /* 网关撤销画布 / 危险操作帧时同样补发 ix-drop（data.kind = canvas）：
               那一帧的宿主确认框必须一起消失，不能等用户去点一个没人听的「确认」 */
            if (typeof canvasConfirmDrop === "function")
              canvasConfirmDrop(dropId);
            return;
          }
          /* Token 消耗实时入账（按模型），会话末尾的报告 Badge 靠它增长；
             第三参带上本轮轮次归属与标题（在途轮次，收尾时转成正式明细） */
          /* 压缩轮（tokCompaction）不写实时台账：它与会话运行共用同一个 owner 与 runKey，
             混进 _tokLive 会污染正在跑那一轮的实时数字，也会在那边收尾时被重复计一遍。
             压缩的用量在 done 帧单独立一条「上下文压缩」轮次（见下方 tokAddCompactionRound）。 */
          if (msg.type === "usage" && tokOwner && !opts.tokCompaction && typeof tokLiveAdd === "function") {
            try {
              tokLiveAdd(tokOwner, msg.data || {}, {
                runKey: tokRoundKey,
                title: opts.tokTitle,
                titleFrom: opts.tokTitleFrom,
                startedAt: t0,
              });
            } catch {}
          }
          if (msg.type === "text" && msg.data && msg.data.text)
            accText += msg.data.text;
          if (opts.node && (msg.type === "tool" || msg.type === "tool-result")) {
            const list = S.nodeTools && S.nodeTools[opts.node.id];
            if (list && msg.data) {
              if (msg.type === "tool" && msg.data.name) {
                if (!list.some((x) => x.callId === msg.data.callId))
                  list.push({
                    callId: msg.data.callId,
                    turn: msg.data.turn,
                    step: msg.data.step,
                    name: msg.data.name,
                    args: msg.data.args || "",
                    result: null,
                    error: null,
                    at: Date.now(),
                  });
                /* agent 用 todo_write 建的任务清单：节点内运行也镜像到它绑定的会话面板 */
                if (
                  /todo/i.test(String(msg.data.name || "")) &&
                  opts.node.agentSessionId
                ) {
                  const sess = agentSessions().find(
                    (s) => s.id === opts.node.agentSessionId,
                  );
                  if (sess) agentApplyTodoWrite(sess, msg.data.args);
                }
              } else if (msg.type === "tool-result" && msg.data.callId) {
                const t = list.find((x) => x.callId === msg.data.callId);
                if (t) {
                  t.result = Array.isArray(msg.data.content) ? msg.data.content : [];
                  t.error = msg.data.error || null;
                }
              }
            }
          }
          /* 按步切段的运行轨迹：所有 run（节点 / 会话 / 助手）都在此统一采集，
             再交给各自的 onEvent 做界面刷新。
             用户主动关闭的那一帧错误除外：它不进轨迹（否则 err 段会把一屏 stderr
             永久写进会话正文），也不派给界面（各自的 error 分支只认真故障）。 */
          if (msg.type === "tool" && msg.data && msg.data.callId)
            runCallArgs[msg.data.callId] = msg.data.args || "";
          const userClosedFrame =
            !!userClosedRaw &&
            msg.type === "error" &&
            String((msg.data && msg.data.message) || "") === userClosedRaw;
          if (!userClosedFrame) {
            try { traceFeedEvent(runKey, msg.type, msg.data || {}); } catch {}
          }
          /* 会话桥（Paseo 手机端）：把**已经在跑的那一轮**的事件复制一份推给主进程 → SSE。
             这里是唯一同时拿得到 runKey 与 msg 的收口点，所以归属会话（as…）在这一句里定死，
             下游（session-bridge.js → 桥）不用再猜。没人观察时 isRemoteWatching() 为假，
             这一次函数调用都没有额外开销（正常本机使用完全不进这条链）。 */
          try {
            if (window.MTNodeSession && typeof window.MTNodeSession.onRunEvent === "function")
              window.MTNodeSession.onRunEvent(runKey, msg.type, msg.data || {}, msg.reqId);
          } catch {}
          if (opts.onEvent && !userClosedFrame) {
            /* 诊断（app-render-perf.js）：网关逐帧事件在渲染层的整段处理耗时。trace 关着时
               是一次直通调用；开着时只有超过 50ms 才打一行 —— 会话运行期间画布卡顿到底卡在
               哪一类帧上（text / reasoning / tool / usage）就靠这一行认。
               调度（本次需求 · 会话最忙时画布交互优先）：正文 / 思考这两类增量帧合流到下一帧
               派发，其余帧先 flush 再当场处理 —— 派发顺序仍等于到达顺序（见上方 helper 注释）。 */
            const evType = String(msg.type || "");
            const evData = msg.data || {};
            const canCoalesce =
              !!DSH_EV_COALESCE_TYPES[evType] &&
              typeof evData.text === "string" &&
              !!evData.text;
            const sc =
              canCoalesce && typeof window !== "undefined" ? window.MTNodeSched : null;
            if (sc && typeof sc.post === "function") {
              const bufKey = dshEvDeltaKey(runKey, evType);
              let buf = dshEvDeltaBuf.get(bufKey);
              if (!buf) {
                buf = { text: "", data: evData };
                dshEvDeltaBuf.set(bufKey, buf);
              }
              buf.text += evData.text;
              sc.post("dshev:" + bufKey, () => {
                const cur = dshEvDeltaBuf.get(bufKey);
                if (!cur) return;
                dshEvDeltaBuf.delete(bufKey);
                dshEvDispatch(opts, {
                  type: evType,
                  data: Object.assign({}, cur.data, { text: cur.text }),
                });
              });
            } else {
              dshEvFlushRun(runKey);
              dshEvDispatch(opts, { type: evType, data: evData });
            }
          }
          if (msg.type === "done") {
            /* 完成音效：**不在这里发声**。任务级短促音由 dshRunQueueDoneCheck 按运行队列
               前后对比判定（任何一件任务跑完都响一声，最后一件也是它）—— 不在这条分支上，
               这里只负责收尾记账。 */
            const data = msg.data || {};
            /* 一轮结束：把本次用量按模型并进所属会话的累计台账（并落一条逐轮明细）。
               压缩轮走专用入账（tokAddCompactionRound）：标题固定「上下文压缩」，
               且绝不调 tokMergeRun —— 后者会清空 owner._tokLive，压缩发生在运行中时
               会把在途那一轮的实时台账踩掉。 */
            if (tokOwner && opts.tokCompaction && typeof tokAddCompactionRound === "function") {
              try {
                tokAddCompactionRound(tokOwner, data.metrics, {
                  startedAt: t0,
                  endedAt: Date.now(),
                  runKey: tokRoundKey,
                  provider: opts.provider,
                  model: opts.model,
                });
              } catch {}
            } else if (tokOwner && typeof tokMergeRun === "function") {
              try {
                tokMergeRun(tokOwner, data.metrics, {
                  startedAt: t0,
                  runKey: tokRoundKey,
                  title: opts.tokTitle,
                  titleFrom: opts.tokTitleFrom,
                });
              } catch {}
            }
            if (opts.onDone) {
              try { opts.onDone(data); } catch {}
            }
            /* 网关常先 emit error 再 done(空正文);不可吞掉 seenError 当成成功空回复。
               用户主动关闭那一轮同理要收手（不能当成「跑完了」往会话里写空回复），
               但收尾的是一枚带 userClosed 标记的中性错误 —— 调用方据此只画状态行。 */
            if (userClosedRaw) {
              finish(
                false,
                dshUserClosedErrorOf(runKey, userClosedRaw) ||
                  Object.assign(new Error(dshUserClosedText()), {
                    userClosed: true,
                    detail: userClosedRaw,
                  }),
              );
            } else if (data.cancelled) {
              if (dshRunAutoStoppedSinceStart(runKey)) {
                finish(false, new Error(I18n.t("已手动终止")));
              } else {
                finish(
                  false,
                  Object.assign(new Error(dshUserClosedText()), {
                    userClosed: true,
                    detail: "",
                  }),
                );
              }
            } else if (seenError) {
              finish(false, new Error(String(seenError)));
            } else {
              /* data.paused = 用户按「⏸暂停」让这一轮停在当前步（网关保证暂停轮不会有
                 error 事件，所以绝不会被上面的重发闸当 429 类失败连重发 5 次）。
                 暂停不是跑完：本轮文字照现状定稿，但那可续跑的会话登记要留着，
                 宿主点「继续」时按它点名原来的 dsh 会话从中断处接下去。 */
              finish(
                true,
                String(accText || data.finalResponse || ""),
                !!data.paused,
              );
            }
          }
        }
      )
      .then((res) => {
        if (res && res.ok === false && !settled) {
          finish(false, new Error(res.error || I18n.t("智能能力启动失败")));
        }
      })
      .catch((e) => {
        if (!settled) {
          const uc = userClosedRaw ? dshUserClosedErrorOf(runKey, userClosedRaw) : null;
          finish(
            false,
            uc || new Error(seenError || (e && e.message) || String(e)),
          );
        }
      });
  });
    });
}

/* 智能任务节点正在跑、且已关联到该会话时,会话页应镜像节点的流式日志 */
function liveNodeForSession(st) {
  if (!st || !st.id) return null;
  const scan = (wf) => {
    if (!wf || !Array.isArray(wf.nodes)) return null;
    for (const n of wf.nodes) {
      if (n.kind === "agent_task" && n.running && n.agentSessionId === st.id)
        return n;
    }
    return null;
  };
  return (
    scan(S.wf) ||
    Object.keys(S.wfBag || {})
      .map((id) => scan(S.wfBag[id]))
      .find(Boolean) ||
    null
  );
}
function sessionIsRunning(st) {
  return !!(st && (st.running || liveNodeForSession(st)));
}
/* 是否存在任一智能会话在运行(并行会话互不干扰,仅用于画布确认/保存锁定/运行指示) */
function anyAgentSessionRunning() {
  return agentSessions().some((s) => sessionIsRunning(s));
}

function refreshLiveDshOutTools(node) {
  if (!node) return;
  const owner = ownerWfOfNode(node);
  if (!(owner && S.wf && owner.id === S.wf.id)) return;
  const tools = (S.nodeTools && S.nodeTools[node.id]) || [];
  const fill = (box) => {
    if (!box) return;
    box.innerHTML = "";
    for (const t of tools) box.appendChild(dshToolDetailsEl(t, true, node.id));
  };
  fill(document.getElementById("dsh-out-tools-" + node.id));
  fill(document.getElementById("agent-node-tools-" + node.id));
  autoFitOutputHeight(node);
  scrollAgentConv(node);
}

/* 节点智能运行的流式事件:右侧 Output + 已打开的关联智能会话同步刷新 */
function onDshNodeEvent(node, attemptT, type, data) {
  if (!node) return;
  /* 出错自动重发（dshRunTask 触发 retry 事件 · 需求「429 不跳过下一个任务」）：
     清不清残文看 resumed ——
     · resumed=true（续写）：新内容接在**同一条逻辑轮次**后面，已显示的部分正文 /
       工具清单 / 思考槽一律保留，这里什么都不清（清了等于把已经说出去的话抹掉）；
     · resumed=false（整轮重发）：上一失败轮的部分正文 / ⚠ 错误行 / 思考槽先清空，
       重发那一轮从零流式，不会把失败轮内容叠两遍；节点工具清单由 dshRunOnce 自行重置 */
  if (type === "retry") {
    if (data && data.resumed) return;
    node._pendingAnswer = "";
    if (S.thinking) {
      if (!S.thinking[node.id]) S.thinking[node.id] = [];
      S.thinking[node.id][attemptT || 0] = "";
    }
    const el = document.getElementById("dsh-out-stream-" + node.id);
    if (el) {
      el.classList.add("n-empty");
      el.textContent = "";
    }
    const nel = document.getElementById("agent-node-stream-" + node.id);
    if (nel) nel.textContent = "";
    autoFitOutputHeight(node);
    scrollAgentConv(node);
    return;
  }
  /* 思考流只装 reasoning：工具调用走 S.nodeTools 与运行轨迹的 tool 段，
     不再把「🔧 工具名」混进思考文本 */
  if (type === "reasoning" && data.text)
    pushThinking(node.id, attemptT || 0, data.text);
  const owner = ownerWfOfNode(node);
  const viewing = !!(owner && S.wf && owner.id === S.wf.id);
  /* 输出区按段渲染：轨迹里每个 say / err 段独立成段（段间空行），
     多次「思考 → 工具 → 说一段」不再被拼成一整坨连续文本 */
  const outText = () => traceSayDisplay(node.id, node._pendingAnswer);
  const paintStream = () => {
    const t = outText();
    const el = document.getElementById("dsh-out-stream-" + node.id);
    if (el) {
      el.classList.remove("n-empty");
      el.textContent = t;
    }
    const nel = document.getElementById("agent-node-stream-" + node.id);
    if (nel) nel.textContent = t;
    autoFitOutputHeight(node);
    scrollAgentConv(node);
  };
  if (type === "text" && data.text) {
    node._pendingAnswer = (node._pendingAnswer || "") + data.text;
    if (viewing) paintStream();
  }
  if (type === "error" && data && data.message) {
    if (node._aborted || isCancelishError(data.message)) return;
    node._pendingAnswer = (node._pendingAnswer || "") + "\n⚠ " + data.message;
    if (viewing) paintStream();
  }
  if (type === "reasoning" && viewing) {
    const think = document.getElementById("agent-node-think-" + node.id);
    if (think) {
      /* 内联思考块（CSS max-height:200px 独立滚动条）：以前每次写入都无条件
         scrollTop = scrollHeight，用户根本翻不上去。改为与会话侧同一套判定：
         贴底才跟随、上翻即脱离、滚回底部自动恢复。 */
      const tKey = "agent-node-think-" + node.id;
      think.textContent =
        traceThinkDisplay(node.id, thinkingTextOf(node)) || "";
      /* 节点重绘 → 全新元素（scrollTop 被冲成 0）：把用户的滚动位置搬回来 */
      if (think._convStickBound) stickScrollToBottom(think);
      else restoreStickPos(think, tKey);
      saveStickPos(think, tKey);
    }
  }
  if (type === "tool" || type === "tool-result") refreshLiveDshOutTools(node);
  if (node.kind !== "agent_task" || !node.agentSessionId) return;
  if (S.view !== "agent") return;
  const st = agentSessionState();
  if (!st || st.id !== node.agentSessionId) return;
  if (type === "tool" || type === "tool-result") {
    renderAgentSession();
    return;
  }
  const thinkEl = document.getElementById("agent-think");
  const streamEl = document.getElementById("agent-stream");
  if (!thinkEl && !streamEl) {
    renderAgentSession();
    return;
  }
  if (thinkEl) updateAgentThinkEl(st, node);
  if (streamEl) streamEl.textContent = outText();
  const list = $("#agentList");
  scrollElToBottomIfStuck(list);
}

/* 内置完成音的音量：设置里「完成音效音量」滑杆的百分比（0~100，默认 35）。
   只在 0~100 的有限数字上取值；其余（未设 / 越界 / 非数字）一律回落到默认 35。
   0.34 = 滑杆拉满时的增益（35% 对应 0.119，与早先固定幅度 0.14 的内置音听感相当，
   并行的低一个八度分音贡献了低频能量）。 */
const DSH_DONE_SOUND_VOL_DEFAULT = 35;
function doneSoundVolumePct() {
  const d = (typeof S !== "undefined" && S && S.config && S.config.dsh) || {};
  const n = Number(d.doneSoundVolume);
  if (!isFinite(n) || n <= 0) return n === 0 ? 0 : DSH_DONE_SOUND_VOL_DEFAULT;
  return Math.max(0, Math.min(100, n));
}
/* 完成音的音量系数（0~1）：滑杆百分比 → 增益。
   **只有这一档**：任务完成与「全部完成」共用它 —— 本次需求把收尾那一声 ×1.5 的倍数档
   整体删除（连同上限常量），自定义音效文件也不再分档（见 playDoneSoundFile）。 */
function doneSoundGain() {
  return (doneSoundVolumePct() / 100) * 0.34;
}
/* ── 完成音的音色真源 ──
   只有**一把**音色：任务完成短促音 = 合成双音 E5 → A5（约 0.42s），
   任何一件任务跑完响它 —— 最后一件跑完也是它，全部完成没有额外一声、没有放大档。
   原来的第二把音色（长任务音效：三音上行 C6→E6→G6 / 随包 renderer/sounds/all-done.wav）
   与承载它的主进程提醒音通道早已下线，这里的表就是全仓唯一的完成音音色真源。 */
const DONE_TONE_DING = [
  [659.25, 0, 0.18],
  [880, 0.18, 0.18],
];
/* 每音衰减率 / 整段余韵时长：WebAudio 按这两张表画包络 */
const DONE_DECAY_DING = [9, 9];
const DONE_TAIL_DING = 0.06;
/* WebAudio 包络的终点值：exp(-dur × decay)（起点 0.0001 → 峰值 → 这个终点，
   总长 = dur + tail）。夹一道 0.25 上限：深度衰减的档位算出高于峰值的终点会变成
   「先弱后强」，所以终点必须留在峰值之下（见 playBuiltinTones 里那一夹）。 */
function doneNoteFloor(decay, dur) {
  const v = Math.exp(-Math.max(0.5, Number(decay) || 9) * Math.max(0.02, Number(dur) || 0.16));
  return Math.max(0.00004, Math.min(0.25, v));
}
/* 完成音 / 提示音共用的 AudioContext：懒创建 + 每次发声前确保在跑。
   旧版只在建好那一刻 `if (state === "suspended") resume()` 一次：Windows 上音频会话被系统
   打断（独占设备 / 睡眠唤醒 / 切输出设备）时 context 会落到 suspended / interrupted，
   之后再也回不到 running —— 那一拍就静音了，而且只有等下一次用户点界面（一次用户手势）
   才可能恢复，看起来就像「后台不响、切回来才响」。这里挂 onstatechange 一直续，resume 幂等。 */
function doneAudioCtx() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  if (!S._audioCtx) {
    S._audioCtx = new AC();
    S._audioCtx.onstatechange = () => {
      try {
        if (S._audioCtx && S._audioCtx.state !== "running")
          S._audioCtx.resume().catch(() => {});
      } catch (_) {}
    };
  }
  const ac = S._audioCtx;
  if (ac.state !== "running") {
    try { ac.resume().catch(() => {}); } catch (_) {}
  }
  return ac;
}
/* 内置完成音 → WebAudio（唯一实现；主进程没有发声通道，只有判定心跳）。
   只有一档音量（doneSoundGain()）—— 没有「收尾更响」的 final 档。 */
function playBuiltinTones(notes, decays, tail) {
  const amp = doneSoundGain();
  if (!(amp > 0)) return; /* 滑杆拉到 0 = 静音（开关仍是开，只是不想被打扰） */
  const ac = doneAudioCtx();
  if (!ac) return;
  const t0 = ac.currentTime;
  notes.forEach(([f, off, dur], ix) => {
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.type = "sine";
    o.frequency.value = f;
    const d = (decays && decays[ix]) || 9;
    const end = off + dur + (ix === notes.length - 1 ? Number(tail) || 0 : 0);
    /* 衰减终点：peak × exp(-dur × decay)；但**必须留在峰值之下**（深度衰减的档位算出
       0.5 倍峰值就会变成「先弱后强」，听感不对），所以再夹一道 0.85 倍峰值上限。 */
    const floor = Math.max(
      0.00004,
      Math.min(amp * 0.85, amp * doneNoteFloor(d, dur), 0.25),
    );
    g.gain.setValueAtTime(0.0001, t0 + off);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, amp), t0 + off + 0.02);
    g.gain.exponentialRampToValueAtTime(floor, t0 + off + dur);
    if (end > off + dur) g.gain.exponentialRampToValueAtTime(0.00004, t0 + end);
    o.connect(g);
    g.connect(ac.destination);
    o.start(t0 + off);
    o.stop(t0 + end + 0.02);
  });
}
/* ── 完成音的发声（一把音色 · 一档音量）──
   只有一种声音：任何一件任务跑完（含最后一件）= 内置短促双音 E5→A5（合成）。
   「全部完成」不再单独发声、也不再有 ×1.5 音量档（本次需求：两者没区别）。
   共用完成音效开关与音量滑杆；自定义音频文件设了就用用户选的音，留空用内置音。
   原来的「长任务音效」（全局三音上行 / 随包 all-done.wav）早已移除。
   发声只走页面内 WebAudio / <audio>：提醒音的主进程通道（preload 的 soundAlert →
    sound-alert.js）早已下线，主进程只剩下「判定心跳」（sound:watch → sound:tick）。
  后台能不能按时响，取决于两件事，两件都做了：
    ① 判定时机 —— 不能只靠渲染层定时器（后台节流会把那一拍推迟到窗口重新激活），
       由主进程心跳驱动（见 app.js 的 syncSoundWatch / onSoundTick）；
    ② 音频输出 —— 建好 AudioContext 后一直续跑（见 doneAudioCtx 的 onstatechange），
       窗口重新激活时再补一次判定（那条路不会重复响）。 */
function playTaskDoneSound() {
  const d = (S.config && S.config.dsh) || {};
  if (d.doneSound === false) return;
  /* 落点登记：同一瞬并行收尾据此合并成一声（见 dshRunQueueDoneCheck） */
  S._doneSoundAt = String(Date.now());
  const file = d.doneSoundFile || "";
  if (!playDoneSoundFile(file)) builtinDoneDing();
}
/* 设置内试听：忽略开关与冷却（用户主动点击）。
  听到的就是任务跑完那一刻真实的那一声（没有「收尾更响」的另一档）。 */
function previewDoneSound(file) {
  if (!playDoneSoundFile(file)) builtinDoneDing();
}
/* 设置内调音量时试听内置音（带自定义文件时也响内置音，否则用户调滑杆听不出任何变化）；
  滑杆拉到哪一档，任务跑完那一声就有多响。 */
function previewDoneSoundVolume() {
  builtinDoneDing();
}

/* 任务完成短促音（唯一一把音色）：E5 → A5 双音，约 0.42 秒。
  只有一档音量：任务完成与「全部完成」是同一声（本次需求）。 */
function builtinDoneDing() {
  const amp = doneSoundGain();
  if (!(amp > 0)) return; /* 滑杆拉到 0 = 静音（开关仍是开，只是不想被打扰） */
  playBuiltinTones(DONE_TONE_DING, DONE_DECAY_DING, DONE_TAIL_DING);
}
/* 提问/审批提示音:内置短促双音(440→660),或用自定义文件。固定幅度 0.12 =
   完成音滑杆 35% 那一档（提问音不跟完成音音量滑杆走，见 playIxSound）。
   主进程提醒音通道本次下线，这一声同样只走页面内 WebAudio。 */
function builtinIxBeep() {
  const ac = doneAudioCtx();
  if (!ac) return;
  const t0 = ac.currentTime;
  [
    [440, 0],
    [660, 0.14],
  ].forEach(([f, off]) => {
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.type = "sine";
    o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t0 + off);
    g.gain.exponentialRampToValueAtTime(0.12, t0 + off + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + off + 0.12);
    o.connect(g);
    g.connect(ac.destination);
    o.start(t0 + off);
    o.stop(t0 + off + 0.14);
  });
}
function playIxSound() {
  const d = (S.config && S.config.dsh) || {};
  if (d.askSound === false) return;
  if (!playDoneSoundFile(d.askSoundFile || "")) builtinIxBeep();
}
/* 自定义音效文件：走页面里的 <audio>（主进程提醒音通道早已下线）。
   只有一档音量 0.5（<audio> 自己的响度口径）—— 不存在「收尾更响」的 0.75 档。
   返回 false = 没文件 / 播不动，调用方照旧回落到内置音。 */
function playDoneSoundFile(file) {
  if (!file) return false;
  try {
    const a = new Audio(window.api.toFileUrl(file));
    a.volume = 0.5;
    a.play().catch(() => {});
    return true;
  } catch {
    return false;
  }
}
/* ── 交互面板:dsh 提问(ask_user)/ 审批(approval)的宿主侧 UI ── */
/* 一次 run 的来源归属 → 卡片头部那行「来自：」+ 点击跳转目标。
   并行运行时（多个会话 / 多个节点 / 助手同时在跑）不标来源，用户根本分不清
   是谁在等自己回答。分类口径与运行队列（collectRunQueueAll）保持一致：
     - opts.node                     画布上的智能节点（agent_task / 智能文本 / 计划节点模式）
     - runKey === "assist"           画布助手
     - runKey === "agent:<id>"       智能会话；带 _devContract = 开发 / 细化绑定会话
     - runKey === "devsuggest:<id>"  功能块的「建议」只读调研
     - runKey === "devask:<id>"      功能块的「问询」只读回答
   其余（如计划并行子任务）拿不到更细的归属 → label 留空，卡片不显示来源行。 */
function dshIxSrcOf(opts, runKey) {
  const key = String(runKey || "");
  const src = { type: "", label: "", id: "", wfId: "", hint: "" };
  /* 标题可能很长（会话标题常被拿首句当名）：卡片只有一行，掐断加省略号 */
  const clip = (s) => {
    const t = String(s || "").replace(/\s+/g, " ").trim();
    return t.length > 24 ? t.slice(0, 24) + "…" : t;
  };
  const wfOf = (n) => {
    try {
      return typeof ownerWfOfNode === "function" ? ownerWfOfNode(n) : S.wf;
    } catch (_) {
      return S.wf;
    }
  };
  try {
    const node = opts && opts.node;
    if (node && node.id) {
      const w = wfOf(node);
      const name = clip(node.title) || I18n.t("（未命名）");
      const wfName = String((w && (w.name || w.id)) || "");
      src.type = "node";
      src.id = String(node.id);
      src.wfId = (w && w.id) || "";
      /* 画布名一并带上：跨画布运行时只给节点标题照样找不到人在哪 */
      src.label = wfName
        ? I18n.t("智能节点「{n}」· {w}", { n: name, w: wfName })
        : I18n.t("智能节点「{n}」", { n: name });
      src.hint = I18n.t("点击定位到节点");
      return src;
    }
    if (key === "assist") {
      src.type = "assist";
      src.label = I18n.t("画布助手");
      src.hint = I18n.t("点击打开画布助手");
      return src;
    }
    if (key.indexOf("agent:") === 0) {
      const sid = key.slice(6);
      const st =
        typeof agentSessionById === "function" ? agentSessionById(sid) : null;
      const name = clip((st && st.title) || "") || I18n.t("（未命名）");
      src.type = "session";
      src.id = String((st && st.id) || sid);
      /* 开发 / 细化绑定会话：任务书契约挂在 _devContract 上，必须一眼区别于普通会话 */
      src.label =
        st && st._devContract
          ? I18n.t("开发/细化会话「{n}」", { n: name })
          : name;
      src.hint = I18n.t("点击打开该会话");
      return src;
    }
    const dm = /^dev(suggest|ask):(.+)$/.exec(key);
    if (dm) {
      const n =
        typeof runQueueLookupNode === "function"
          ? runQueueLookupNode(dm[2])
          : typeof nodeById === "function"
            ? nodeById(dm[2])
            : null;
      const name = clip((n && n.title) || "") || I18n.t("（未命名）");
      const w = n ? wfOf(n) : S.wf;
      src.type = "dev";
      src.id = dm[2];
      src.wfId = (w && w.id) || "";
      src.label =
        dm[1] === "suggest"
          ? I18n.t("功能块「{n}」的建议", { n: name })
          : I18n.t("功能块「{n}」的问询", { n: name });
      src.hint = I18n.t("点击查看调研进度");
      return src;
    }
    return src;
  } catch (_) {
    return src;
  }
}
/* 点卡片来源行：跳回发起这一轮的地方。跳转口径抄运行队列（jumpRunQueueItem）：
   会话 → 切 agent 视图并置为活动会话；节点 → 切回画布、跨画布先 loadWorkflow、
   再 focusNode 让镜头定位；助手 → 打开助手抽屉。全部 try 住，目标可能已经没了。 */
async function ixSrcJump(src) {
  if (!src || !src.type) return;
  try {
    if (src.type === "assist") {
      if (typeof setAssistOpen === "function") setAssistOpen(true);
      return;
    }
    if (src.type === "session") {
      const st =
        typeof agentSessionById === "function"
          ? agentSessionById(src.id)
          : null;
      if (!st) {
        toast(I18n.t("会话已不存在"), "warn");
        return;
      }
      if (typeof setView === "function" && S.view !== "agent")
        setView("agent");
      S.agentActiveId = st.id;
      if (typeof agentFlushSessionSaveQuiet === "function") await agentFlushSessionSaveQuiet();
      if (typeof renderAgentSession === "function") renderAgentSession();
      if (typeof renderAgentSessionSidebar === "function")
        renderAgentSessionSidebar();
      return;
    }
    const n =
      (typeof runQueueLookupNode === "function"
        ? runQueueLookupNode(src.id)
        : null) ||
      (typeof nodeById === "function" ? nodeById(src.id) : null);
    if (!n) {
      toast(I18n.t("节点已不存在"), "warn");
      return;
    }
    if (typeof setView === "function" && S.view === "agent")
      setView("workflow");
    if (src.wfId && S.wf && src.wfId !== S.wf.id && typeof loadWorkflow === "function")
      await loadWorkflow(src.wfId);
    if (typeof focusNode === "function") focusNode(n.id);
    /* 功能块的「建议 / 问询」在跑：定位节点之外再打开那个进度窗口（与队列点行一致） */
    if (src.type === "dev") {
      try {
        if (
          typeof devSuggestJobBusy === "function" &&
          typeof devSuggestShowJob === "function" &&
          devSuggestJobBusy(n)
        ) {
          devSuggestShowJob(devSuggestJobBusy(n));
        } else if (
          typeof devAskJobBusy === "function" &&
          typeof devAskShowJob === "function" &&
          devAskJobBusy(n)
        ) {
          devAskShowJob(devAskJobBusy(n));
        }
      } catch (_) {}
    }
  } catch (_) {
    toast(I18n.t("节点不在当前画布"), "warn");
  }
}
/* 「稍后（终止本轮）」出口：提问 / 审批都是运行时进程在等一次回答，线协议里没有
   「挂起、回头再答」这一档 —— 唯一的「先放着」就是把这一轮停下来（之后用户重发）。
   只取消这一轮自己的 runKey，同目录其它在途运行不受影响。 */
function ixDeferRun(it) {
  const runKey = String((it && it.runKey) || "");
  if (it && it.data && it.data.id) ixDrop(it.data.id);
  try {
    if (runKey) dshCancelActive(runKey);
  } catch (_) {}
  toast(I18n.t("已稍后处理：本轮已终止"), "ok");
}
function ixReset() {
  S.activeIx = { items: [] };
  ixDraft = Object.create(null); /* 整窗作废：草稿跟着一起清，不留到下一轮串题 */
  ixFocusMemo = null;
  renderIxPanel();
}
/* ── 询问窗（#ixPanel）位置：可拖出 footer、也要能一键收回 ────────────────
   原来这只面板钉死在 left:50% / bottom:44px，正好压在状态栏上沿：
   拷问轮里问题一多，面板就把画布中间那一块盖住，用户想看画布只能先关掉、
   回来又得重新找。现在头部就是拖拽手柄（拖动改 left/top，位置记 localStorage），
   拖到窗口底部（footer / 状态栏那一条，容忍 12px 误差）=「收到 footer 里」，
   面板自动切成一条紧凑条（只留头部计数行，点一下再展开），
   画布因此完全露出来；双击头部 = 取消自定位置，回到默认的底部居中。 */
const IXPOS_KEY = "mtnode.ixPanel.pos";
const IXPOS_DOCK_PX = 12;
function ixPosLoad() {
  try {
    const j = JSON.parse(localStorage.getItem(IXPOS_KEY) || "null");
    if (j && isFinite(j.left) && isFinite(j.top))
      return { left: Number(j.left), top: Number(j.top) };
  } catch (_) {}
  return null;
}
function ixPosSave(p) {
  try {
    localStorage.setItem(
      IXPOS_KEY,
      JSON.stringify({ left: Math.round(p.left), top: Math.round(p.top) }),
    );
  } catch (_) {}
}
function ixPosClear() {
  try {
    localStorage.removeItem(IXPOS_KEY);
  } catch (_) {}
}
/* 摆放：把记住的位置套上去（没有记录 = 保持 CSS 的底部居中），并夹进视口。
   收起态（只剩头部）也按整窗高度折算 —— 否则展开时正文会掉到窗口外。 */
function applyIxPos(el) {
  if (!el) return;
  const p = ixPosLoad();
  if (!p) {
    ixPosResetStyle(el);
    return;
  }
  const vw = window.innerWidth;
  const w = el.offsetWidth || 420;
  const h = el.classList.contains("ix-docked")
    ? Math.max(el.offsetHeight || 0, Math.round(window.innerHeight * 0.78))
    : el.offsetHeight || 60;
  el.style.left = Math.max(4, Math.min(Math.round(p.left), Math.max(4, vw - w - 4))) + "px";
  el.style.top = Math.max(4, Math.min(Math.round(p.top), Math.max(4, window.innerHeight - h - 8))) + "px";
  el.style.right = "auto";
  el.style.bottom = "auto";
  el.style.transform = "none";
}
/* 「收进 footer」判定：拖到窗口底部（footer / 状态栏那一条，容忍 12px 误差）就算。
   量的是「未收起的整窗」底边，不是当前 rect —— 收起后高度只剩头部，
   再拿 rect 量会把 bottom 抬起来，状态来回闪。 */
function ixDockedAt(top, fullH) {
  const vh = window.innerHeight;
  return top + Math.max(0, fullH) >= vh - IXPOS_DOCK_PX;
}
function ixDockApply(el, docked) {
  const was = el.classList.contains("ix-docked");
  el.classList.toggle("ix-docked", docked);
  if (docked) el.title = I18n.t("已收进底栏：点一下展开，拖回画布上方即恢复");
  else el.removeAttribute("title");
  return was !== docked;
}
/* 重绘后按记住的位置恢复：位置落在窗口底 → 仍是收起态（只留头部那一条） */
function ixRestorePos(el) {
  if (!el) return;
  const p = ixPosLoad();
  if (!p) {
    ixPosResetStyle(el);
    return;
  }
  const fullH = Math.max(el.offsetHeight || 0, Math.round(window.innerHeight * 0.78));
  ixDockApply(el, ixDockedAt(p.top, fullH));
  applyIxPos(el);
}
/* 回到默认位置：底部居中，紧贴 footer 上沿（CSS 的 left:50% / bottom:44px） */
function ixPosResetStyle(el) {
  el.style.left = "";
  el.style.top = "";
  el.style.right = "";
  el.style.bottom = "";
  el.style.transform = "";
  el.classList.remove("ix-docked");
  el.removeAttribute("title");
}
/* ── 新的一问到达 = 这只窗必须立刻回到用户眼前 ────────────────────────────
   位置记忆有可能正停在「收进底栏」（只剩头部一条）或上一轮的旧坐标上：用户不点
   一下就看不到问题，而模型正卡在这一问上干等。所以每有新卡进来：
     ① 取消收起态（把正文放开）；
     ② 把记住的 top 抬到「未收起的整窗完整可见」处 —— 收起态的落点本就贴着窗口底，
        按原样套上去不只是看不见，下一轮重绘还会被 ixRestorePos 原样收回底栏；
     ③ 本来就在屏上的窗再让头部闪两下（.ix-head.ix-attn）喊人。
   抬高口径必须与 ixRestorePos / ixDockedAt 完全一致（未收起的整窗按 78vh 折算），
   并多留 4px：落点刚好落在「收起判定线」上方，重绘多少次都还是展开态。
   只在「有新卡进来」时走这条路径：用户自己拖出去 / 主动收起的摆放习惯照旧保留，
   答题过程中的重绘（ixDrop）不打扰。 */
let ixFreshCard = false; /* 本次重绘来自新卡到达 */
let ixFreshPulse = false; /* 到达时这只窗本来就在屏上（才需要闪一下） */
let ixAttnTimer = 0;
function ixRevealNewCard(el, pulse) {
  if (!el) return;
  /* 先放开收起态再量高度：收起的窗只有头部那样高，按它折算 top 会算出一个
     仍贴着窗口底的落点，ixRestorePos 又会把窗原样收回底栏。 */
  el.classList.remove("ix-docked");
  el.removeAttribute("title");
  const p = ixPosLoad();
  if (p) {
    const vh = window.innerHeight;
    const fullH = Math.max(el.offsetHeight || 0, Math.round(vh * 0.78));
    ixPosSave({
      left: p.left,
      top: Math.min(p.top, Math.max(4, vh - fullH - (IXPOS_DOCK_PX + 4))),
    });
  }
  ixRestorePos(el);
  if (!pulse) return;
  const head = el.querySelector(".ix-head");
  if (!head) return;
  head.classList.add("ix-attn");
  clearTimeout(ixAttnTimer);
  ixAttnTimer = setTimeout(() => head.classList.remove("ix-attn"), 1600);
}
/* 头部拖拽（位置记忆 + 底部收起）。按钮 / 输入框上的按下不算拖，避免误触发。 */
function ixMakeDraggable(box) {
  const head = box.querySelector(".ix-head");
  if (!head || head.dataset.drag === "1") return;
  head.dataset.drag = "1";
  head.title = I18n.t("按住头部拖动这只窗（拖到底部 = 收进底栏）；双击回到默认位置");
  head.addEventListener("mousedown", (ev) => {
    if (ev.button !== 0) return;
    if (ev.target.closest("button,input,textarea,select,a")) return;
    beginIxDrag(box, head, ev);
  });
  /* 双击头部 = 忘掉自定位置，回到默认的底部居中 */
  head.addEventListener("dblclick", (ev) => {
    if (ev.target.closest("button,input,textarea,select,a")) return;
    ixPosClear();
    ixPosResetStyle(box);
    const t = box.querySelector(".ix-head");
    if (t) t.title = I18n.t("按住头部拖动这只窗（拖到底部 = 收进底栏）；双击回到默认位置");
  });
  /* 收起成一条时，点一下头部就展开（头部那两个按钮仍然只做它自己的事） */
  head.addEventListener("click", (ev) => {
    if (!box.classList.contains("ix-docked")) return;
    if (ev.target.closest("button,input,textarea,select,a")) return;
    ixPosClear();
    ixPosResetStyle(box);
    const t = box.querySelector(".ix-head");
    if (t) t.title = I18n.t("按住头部拖动这只窗（拖到底部 = 收进底栏）；双击回到默认位置");
  });
  /* 滚轮停在头部（拖动条）那一条上也要能把正文滚起来：从前滚动条挂在整只窗上，
     滚轮在窗内哪儿都灵；现在滚动归 .ix-body，不转发这一下就等于在头部上滚不动。 */
  head.addEventListener(
    "wheel",
    (ev) => {
      const b = box.querySelector(".ix-body");
      if (!b) return;
      const before = b.scrollTop;
      b.scrollTop = before + (Number(ev.deltaY) || 0);
      if (b.scrollTop !== before) ev.preventDefault();
    },
    { passive: false },
  );
  /* 窗口尺寸变了按记住的位置重夹一次：不然改过窗口大小，窗可能落在视口外找不到 */
  if (window.__ixPosResize !== 1) {
    window.__ixPosResize = 1;
    window.addEventListener("resize", () => {
      const b = document.getElementById("ixPanel");
      if (b) ixRestorePos(b);
    });
  }
}
function beginIxDrag(box, head, ev) {
  ev.preventDefault();
  const r = box.getBoundingClientRect();
  const w = r.width;
  /* 整窗高度：收起态起拖时 rect 只有头部高，用 max-height 口径折算 */
  const fullH = Math.max(r.height, Math.round(window.innerHeight * 0.78));
  /* 从 bottom 定位切到 left/top：left/top = 当前视觉位置，切过去不跳 */
  box.style.left = Math.round(r.left) + "px";
  box.style.top = Math.round(r.top) + "px";
  box.style.right = "auto";
  box.style.bottom = "auto";
  box.style.transform = "none";
  box.classList.add("ix-dragging");
  const sx = ev.clientX;
  const sy = ev.clientY;
  let moved = false;
  let docked = box.classList.contains("ix-docked");
  let dropTop = r.top;
  const move = (e) => {
    const dx = e.clientX - sx;
    const dy = e.clientY - sy;
    if (!moved && Math.abs(dx) + Math.abs(dy) < 3) return;
    moved = true;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    /* 拖拽期间用实时位置落值（applyIxPos 读的是记住的位置，得等 mouseup 才生效）。
       横向夹在视口内；纵向只保证头部不进窗口顶，下方特意允许一路压到窗口底 ——
       「收进 footer」就是靠这个落点判定的，按整窗高度硬夹会永远够不到。 */
    box.style.left =
      Math.max(4, Math.min(Math.round(r.left + dx), Math.max(4, vw - w - 4))) + "px";
    const topTarget = r.top + dy;
    /* 纵向只保证头部不出窗口：下方特意允许一路压到窗口底 ——「收进 footer」
       就是靠这个落点判定的，按整窗高度硬夹会永远够不到 */
    box.style.top =
      Math.max(4, Math.min(Math.round(topTarget), Math.max(4, vh - head.offsetHeight - 4))) + "px";
    docked = ixDockedAt(topTarget, fullH);
    ixDockApply(box, docked);
    dropTop = topTarget;
  };
  const up = () => {
    document.removeEventListener("mousemove", move);
    document.removeEventListener("mouseup", up);
    box.classList.remove("ix-dragging");
    if (!moved) return;
    /* top 存「拖到的位置」：收起态只剩头部，此时量 offsetTop 拿到的是收起来后的
       坐标，展开时会整窗往下掉 —— 统一按拖拽落点记，展开 / 收起两边都能还原 */
    ixPosSave({
      left: parseFloat(box.style.left) || r.left,
      top: Math.round(dropTop),
    });
    applyIxPos(box);
  };
  document.addEventListener("mousemove", move);
  document.addEventListener("mouseup", up);
}
/* ── 询问卡的「多选题」（本次开发需求：应当多选却变成单选）────────────────────
   多选在链路上只有一个真源：模型给 `multi_select: true`（工具 schema 的字段名是
   下划线写法；服务内部叫 multiSelect，老网关经 camelCase 过来的也认）。
   但「单选 vs 多选」此前**全押在模型记得写这个字段**上：
     · 工具 schema 里它没有默认值（Defaults to false），描述只有一行，模型经常不写；
     · 各会话契约 / 拷问模式提示此前也没提它（只有 mtnode-grill-me 技能里一句）；
     · 模型若写成 camelCase `multiSelect`，dsh 的入参 schema 只收 multi_select（宽松
       对象会静默丢掉这个未知键），一路到卡片上就只剩多选缺失。
   结果是用户在卡片上勾第二项时第一项被取消（radio）——「应当全选，变成了单选」。
   这里做两件事，顺序即优先级：
     1) 归一：`multiSelect` / `multi_select` 任一为真都算多选（老网关 / 别名都认）；
     2) 兜底：模型没写时，就看题面 / 标题 / 选项文本是否明说「可多选 / 多选 / 全选 /
        勾选所有 / select all / multiple / choose several…」——明说可多选的题一律给
        多选框。宁可多给一个勾选框（勾一个也照样能提交），也不要让用户想多选时勾不上。
   判据只认这些**明确**词，不搞「答案看起来像并列」那种猜测：收尾确认卡（只留推荐项
   与「还要改，我补充」两项、二选一）不该被误判成多选。 */
const IX_MULTI_RE = /多选|可多选|复选|全选|勾选所有|全部勾选|都要|多答案|一到多项|多项可选|select\s+all|multi[-_ ]?select|multiple\s+(?:choice|answer|option|selection)|choose\s+(?:several|multiple|any\s+number)|pick\s+(?:several|multiple|any\s+number)|all\s+that\s+apply|any\s+number\s+of/i;
function ixMultiOf(q) {
  q = q && typeof q === "object" ? q : {};
  /* 1) 显式声明优先：字段名两种写法都认（真值只有「真」，缺省 / 假一律不当多选） */
  if (q.multiSelect === true || q.multi_select === true) return true;
  /* 2) 文本兜底：题面 + 短标题 + 选项标签里明说可多选 */
  const bits = [q.question, q.header];
  for (const o of Array.isArray(q.options) ? q.options : [])
    bits.push(o && typeof o === "object" ? o.label : o);
  return IX_MULTI_RE.test(bits.filter(Boolean).map((x) => String(x)).join(" \n "));
}
/* ── 求助卡的题面归一（本次需求：求助卡 = 询问模式那张卡）────────────────────
   与询问卡同一份题面（id / question / header / detail / options[{label,description}] /
   multiSelect），差别只在渲染时多带浏览器独有的两行（当前 URL + 页面截图）。
   归一在**收卡这一拍**做（ixPush），后面所有消费者（渲染 / 采集答案 / 回答气泡 /
   轮末收口）看到的就是同一份题面，绝不各算一份：
     · 网关（新契约）已把 questions[] 归一；老网关只给 message + options；
     · 整张卡一道题都没有 → 合成一道（题面 = 求助说明，取不到就用卡上的标题）；
     · 整张卡一个选项都没有 → 给第一道题补一枚「我已处理，继续」——
       等价于旧求助卡上那枚同名按钮：求助卡总得有个「没什么可选的，我处理完了」的出口。
       手填与选项互斥（见渲染时那条规则），想写字的用户照旧直接写。 */
function ixHelpQuestionsOf(d) {
  d = d || {};
  const src = Array.isArray(d.questions) ? d.questions : [];
  const pickOpt = (o) => {
    if (o && typeof o === "object") {
      const label = String(o.label || o.title || "").trim();
      if (!label) return null;
      const description = String(o.description || o.desc || "").trim();
      return description ? { label, description } : { label };
    }
    const label = String(o == null ? "" : o).trim();
    return label ? { label } : null;
  };
  const out = [];
  for (const q of src) {
    if (!q || typeof q !== "object") continue;
    out.push({
      id: String(q.id || "").trim() || "q" + (out.length + 1),
      question: String(q.question || "").trim(),
      header: String(q.header || "").trim(),
      detail: String(q.detail || "").trim(),
      options: (Array.isArray(q.options) ? q.options : []).map(pickOpt).filter(Boolean),
      /* 两种字段名 + 文本兜底都收（见上面 ixMultiOf；求助卡与询问卡同一套口径） */
      multiSelect: ixMultiOf(q),
    });
  }
  if (!out.length) {
    const opts = (Array.isArray(d.options) ? d.options : []).map(pickOpt).filter(Boolean);
    out.push({
      id: "q1",
      question:
        String(d.message || "").trim() ||
        String(d.title || "").trim() ||
        I18n.t("浏览器需要你帮忙"),
      header: "",
      detail: "",
      options: opts,
      multiSelect: false,
    });
  }
  if (!out.some((q) => q.options.length)) out[0].options = [{ label: I18n.t("我已处理，继续") }];
  return out;
}
/* ── 手机端（Paseo）会话：**不开询问卡**（本次需求 · 用户确认的口径）──────────────
   现场：用手机 Paseo 接管一条会话时，模型一问话就在电脑上开一张询问卡 —— 而 Paseo
   **没有关掉 MTNode 界面上那张卡的能力**，卡就一直挂着、挡在眼前（用户报的「弹窗卡住」）。
   口径（用户确认）：认「这条会话正被手机端驱动」为判据 —— 那条通道走的就是 Paseo 桥自己
   开的观察（`session/watch`，登记在 renderer/app-session-bridge.js 的 remoteDriven 名单里），
   凡是被它登记过的会话，**电脑侧不再开卡**，改在会话里落一行可读痕迹（谁也不白等）。
   手机侧本来就是纯文字：桥把题面 / 选项拼成一条可读消息发下去（paseo/acp-bridge.mjs 的
   questionChatText），用户回一条消息就是答案，桥按题 id 对齐成 answers[] 打回
   session/approval —— 这条链与「电脑上有没有开卡」无关，所以不开卡不会让模型收不到答案。
   谁在作答也写进痕迹里，电脑前的人一眼看得出「这一问在手机上答」。 */
function ixSessionOfRun(runKey) {
  const k = String(runKey || "");
  return k.slice(0, 6) === "agent:" ? k.slice(6).trim() : "";
}
function ixRemoteDriven(runKey) {
  const sid = ixSessionOfRun(runKey);
  if (!sid) return false;
  try {
    const ses = window.MTNodeSession;
    if (ses && typeof ses.isRemoteDriven === "function") return !!ses.isRemoteDriven(sid);
    const reg = window.__mtnodeRemoteDriven;
    return !!(reg && typeof reg.has === "function" && reg.has(sid));
  } catch (_) {
    return false;
  }
}
/** 手机上那条回答的落点说明（痕迹尾部一行）：答案会落回这条会话，不是没答 */
function ixRemoteAnswerNote() {
  return I18n.t("（这条会话正被手机端接管：提问与选项以纯文字发到手机上，在手机输入框里回一条消息即为答案，会落回这条会话。）");
}
/** 手机上作答：这一问在电脑上不再开卡（approval=true 时那句「谁在给按钮」另算） */
function ixRemoteAskTrace(runKey, data, what) {
  const d = data && typeof data === "object" ? data : {};
  const title = String(d.title || d.tool || d.name || "").trim();
  const head = String(what || "").trim() || I18n.t("模型在问你一件事");
  ixRoundEndTrace(
    runKey,
    I18n.t("📱 {what}{title}：这条会话正被手机端接管，电脑上不再弹出询问卡 —— 题面与选项以纯文字发到手机上。", {
      what: head,
      title: title ? "（" + title + "）" : "",
    }) +
      "\n" +
      ixRemoteAnswerNote(),
  );
}
/** 这张卡是不是「正被手机端驱动的会话」上的询问类卡（提问 / 浏览器求助卡）。
 *  审批卡与危险动作确认卡**不在其列**（它们另有手机侧权限卡通道，本轮不动）。 */
function ixRemoteAskKind(kind) {
  const k = String(kind || "");
  return k === "question" || k === "browser-help";
}
/** 会话桥在同一会话变成「被手机端驱动」时顺手收掉已经开着的询问卡（晚到一拍的死卡） */
function ixDropQuestionCardsOf(sessionId) {
  const sid = String(sessionId || "").trim();
  if (!sid || !S.activeIx || !S.activeIx.items.length) return 0;
  const hit = S.activeIx.items.filter(
    (x) =>
      !!x &&
      ixRemoteAskKind(x.kind) &&
      (!x.runKey || ixSessionOfRun(x.runKey) === sid),
  );
  for (const it of hit) {
    if (it.data && it.data.id) {
      ixDrop(it.data.id);
      ixRoundEndTrace(
        it.runKey,
        I18n.t("📱 这条会话已由手机端接管：上面那张询问卡已撤，题面会以纯文字发到手机上作答。") +
          "\n" +
          ixRemoteAnswerNote(),
      );
    }
  }
  return hit.length;
}
/* 给渲染层那一半（renderer/app-session-bridge.js）用：会话变成「被手机端驱动」时收掉
   已经开着的询问卡。app-db.js 的顶层函数本来就挂在 window 上（app-browser.js 也这么用
   ixPush / ixDrop），这里显式再挂一次，免得依赖「加载顺序 / 严格模式」这类偶然。 */
try {
  window.ixDropQuestionCardsOf = ixDropQuestionCardsOf;
} catch (_) {}
function ixPush(kind, data, runKey, src) {
  if (!S.activeIx) S.activeIx = { items: [] };
  /* 先清孤儿卡，再决定这张要不要收 */
  ixPruneOrphanCards();
  /* 正被手机端接管的会话：询问类卡**不开**（口径与理由见上面 ixRemoteDriven 那一段） */
  if (ixRemoteAskKind(kind) && ixRemoteDriven(runKey)) {
    ixRemoteAskTrace(
      runKey,
      data,
      kind === "question"
        ? I18n.t("模型在问你一件事")
        : I18n.t("会话在等你处理浏览器上的事"),
    );
    renderIxPanel();
    return;
  }
  /* 发起轮已经结束（取消句柄被删）→ 这一帧的答案注定没人接，
     收进来就是一张点了没反应的死卡，直接丢弃 */
  const deadRun = !!runKey && !(S._runCancels && S._runCancels[runKey]);
  if (deadRun) {
    /* 本次需求：「弹到眼前或明确说清」—— 静默丢卡恰恰是两者都没做到。
       发起轮已经不在时卡片确实不该显示（点了也没人接），但**不能一声不响**：
       会话里落一行可复核的痕迹 + 一枚提示，用户至少知道刚才有过一张卡。 */
    ixRoundEndTrace(
      runKey,
      I18n.t("⏹ 有一张卡片没能弹出（发起这一轮已经结束）：它不再显示，需要的话请重发本轮。"),
    );
    try {
      if (typeof toast === "function")
        toast(I18n.t("有一张卡片没能弹出：发起这一轮已经结束"), "warn");
    } catch (_) {}
  }
  if (!deadRun) {
    /* 求助卡（kind:'help'）先把题面归一：与询问卡同一份 questions[]，
       渲染 / 采集 / 气泡 / 轮末收口往后都只认这一份（见 ixHelpQuestionsOf）。 */
    if (kind === "browser-help" && data && data.kind === "help")
      data.questions = ixHelpQuestionsOf(data);
    /* 记下这张卡片属于哪一次运行(runKey):收尾时只清自己这轮的,
       避免一条会话结束误清另一条在途会话的提问;src 是它的「来自：」归属（卡片头部一行） */
    S.activeIx.items.push({
      kind,
      data,
      runKey: runKey || "",
      /* 这张卡进来的时刻：危险动作确认卡的「已等 N 秒」常驻行按它起算（重绘不重置） */
      at: Date.now(),
      src: src && src.label ? src : null,
    });
    /* 新的一问：重绘时把窗重新露出来（可能正收在底栏 / 停在旧坐标上）；
       本来就在屏上的才闪头部，首次弹出只是「出现」，不必喊人 */
    ixFreshCard = true;
    ixFreshPulse = !!document.getElementById("ixPanel");
    playIxSound();
    /* 本次需求：模型停下来等你回应的这一刻，非前台时也发一条系统通知（提示音照旧响）。
       应用内不再加浮层 —— 提问 / 审批卡本身就在界面上，重复弹只是噪声。 */
    try {
      if (typeof notifyWaitingForUser === "function") notifyWaitingForUser(kind, data, src);
    } catch (_) {}
  }
  renderIxPanel();
}
function ixDrop(id) {
  ixWaitStop(id);
  if (!S.activeIx) return;
  S.activeIx.items = S.activeIx.items.filter((x) => x.data.id !== id);
  ixDraftDropCard(id); /* 卡没了 = 它的草稿也没意义，别留着下张同 id 的卡把旧字捞回来 */
  renderIxPanel();
}
function ixDropRun(runKey) {
  if (!runKey || !S.activeIx || !S.activeIx.items.length) return;
  /* 按 runKey 过滤:只清这一轮推上来的卡片,其余在途运行的卡片保留 */
  const items = S.activeIx.items.filter((x) => x.runKey !== runKey);
  if (items.length === S.activeIx.items.length) return;
  for (const x of S.activeIx.items)
    if (x.runKey === runKey && x.data && x.data.id) ixWaitStop(x.data.id);
  /* 这一轮被撤了，它各家卡上的草稿一起作废（同一判活口径） */
  for (const x of S.activeIx.items)
    if (x.runKey === runKey && x.data && x.data.id) ixDraftDropCard(x.data.id);
  S.activeIx.items = items;
  renderIxPanel();
}
/* ── 轮次收尾时的卡片收口（本次需求 · 拷问共识）─────────────────────────────
   症状：点浏览器求助卡上的按钮，右下角弹出「这张卡已失效（发起轮已结束）」。
   根因：卡所属的那一轮早已收尾（网关侧 bridgePending 里那条 pending 已删），卡片却
   还挂在屏上 —— 回执帧一到网关只能回 { ok:true, stale:true }（见 dsh/gateway/gateway.mjs
   的 interact 分支与 diag `interact stale browser`），渲染层 ixFinalizeCard 就把它翻成
   一条 warn toast。与 30 秒 interact 超时无关。
   本次改版后的两族口径（用户已确认）：
     · 询问模式那一族（提问卡 / **浏览器求助卡**）：**留住并转「这一轮已经结束」态** ——
       卡上就地说明 + 一枚「把这句回答作为新消息发给模型」（回答本身没丢，重发即见效）；
     · 危险动作确认卡：**当场撤卡**（一次性闸门，撤卡不丢东西），会话里落一行痕迹
       说明「这一轮已经结束」。
   两族的痕迹都落盘、重开可见、**不进模型上下文**，并自带「重发本轮」出口。
   ★ 本次需求（真 bug 修复）：上面那句「点按钮只撞 stale」的根因已在网关侧修掉 ——
   interact 的 browser 分支曾二次取 pending（那一拍它已经被删掉）而**恒回 stale**，
   答案被就地丢掉、模型白等（实证 2026-10-08 08:30 dsh.log `interact stale browser
   id=ea54e4fa…`）。所以这里的 stale 收口从此退回「发起轮真的已经结束」这一种情况；
   万一再遇到「发起轮明明还在跑」，ixEndCardOnStale 会如实说明并给「终止这一轮」的出口，
   不再一律说「这一轮已经结束」。 */
const IX_ROUND_END_SRC = "ix-round-end";
/* 「本轮这一张卡是不是询问模式那一族」（本次需求）：提问卡与浏览器求助卡（kind:'help'）
   同族 —— 答案落进会话、轮末转「这一轮已经结束」态留住，两处口径完全一致。
   浏览器帧里 kind:'confirm'（危险动作确认卡）仍是单独一族：一次性闸门，
   轮末照旧当场撤卡（本次不改它）。 */
function ixIsHelpCard(it) {
  return !!(it && it.kind === "browser-help" && it.data && it.data.kind === "help");
}
function ixEndedKindOf(it) {
  if (!it) return "";
  if (it.kind === "question" || it.kind === "approval") return it.kind;
  return ixIsHelpCard(it) ? "help" : "";
}

/* 同一条会话新起一轮：上一轮留下的「已结束」态卡片到此为止（要重发有痕迹里那枚键） */
function ixDropEndedCards(runKey) {
  const k = String(runKey || "");
  if (!k || !S.activeIx || !S.activeIx.items.length) return;
  const items = S.activeIx.items.filter((x) => !(x.ended && x.runKey === k));
  if (items.length === S.activeIx.items.length) return;
  S.activeIx.items = items;
  renderIxPanel();
}
/* 本轮收尾：卡片按族收口 + 落一行痕迹。
   只有「这一轮确实有卡片被收口」时才写痕迹 —— 正常跑完的一轮不刷屏。 */
function ixEndRound(runKey) {
  const k = String(runKey || "");
  if (!k || !S.activeIx || !S.activeIx.items.length) return;
  const mine = S.activeIx.items.filter((x) => x.runKey === k);
  if (!mine.length) return;
  for (const it of mine) {
    if (ixEndedKindOf(it)) {
      /* 提问 / 审批 / 求助卡：留住并转「已结束」态。卡面上已经写好的答案就地收下来，
         那一枚「把这句回答作为新消息发给模型」靠它 —— 采集口径与提交时同源。 */
      it.ended = true;
      it.endedAt = Date.now();
      if (it.endedText == null)
        it.endedText =
          it.kind === "approval"
            ? String(it.endedText || "")
            : ixEndedAnswerTextOf(it, ixCollectAnswers(it));
    } else if (it.data && it.data.id) {
      /* 危险动作确认卡：当场撤卡（本地动作走 BA.realWindow / BA.setTakeover，
         不依赖网关那一问；画布确认框另有 canvasConfirmDropRun 一并收） */
      ixDrop(it.data.id);
    }
  }
  ixRoundEndTrace(
    k,
    I18n.t("⏹ 这一轮已经结束：上面那张卡已收口，模型不再等它了。"),
  );
  renderIxPanel();
}
/* 「用户主动关闭会话」状态行（本次需求）：
   与「这一轮已经结束」同一套痕迹口径 —— 落盘、重开可见、**不进模型上下文**
   （agentHistoryEntries 按 _src 过滤；content 为空，本来就进不去）。
   detail = 原始工程报文（exit code / stderr tail），默认折叠，点「详情」才展开
   （渲染在 app-assist.js 的 userClosedRowEl）。content 刻意留空：这一行不是
   模型说的话，也不是用户说的话，渲染层按 _src 单独画。 */
function userClosedTrace(runKey, detail) {
  const k = String(runKey || "");
  const sid = k.slice(0, 6) === "agent:" ? k.slice(6).trim() : "";
  if (!sid || typeof agentSessionById !== "function") return 0;
  const st = agentSessionById(sid);
  if (!st || !st.id) return 0;
  st.messages = Array.isArray(st.messages) ? st.messages : [];
  const at = Date.now();
  st.messages.push({
    role: "user",
    content: "",
    at: at,
    _src: USER_CLOSED_SRC,
    _roundKey: k,
    _detail: String(detail || "").slice(0, 4000),
  });
  /* 本轮收尾会自己整表重绘（app-assist 的 finally），这里不抢先渲染 */
  return at;
}

/* 「这一轮已经结束」痕迹：轮次收尾时卡片收口后落的一行界面痕迹 ——
   落盘、重开可见、**不进模型上下文**（见 agentHistoryEntries / agentConfirmedHistoryEntries
   的过滤）。同一轮只落一条：收尾收口与「点到残留的死卡」两条路都可能想写它。 */
function ixRoundEndTrace(runKey, text) {
  const k = String(runKey || "");
  const sid = k.slice(0, 6) === "agent:" ? k.slice(6).trim() : "";
  if (!sid || typeof agentSessionById !== "function") return 0;
  const st = agentSessionById(sid);
  if (!st || !st.id) return 0;
  st.messages = Array.isArray(st.messages) ? st.messages : [];
  for (let i = st.messages.length - 1; i >= 0; i--) {
    const m = st.messages[i];
    if (!m || m._src !== IX_ROUND_END_SRC) continue;
    if (String(m._roundKey || "") === k) return 0; /* 同一轮已有痕迹，不重复写 */
    break;
  }
  const at = Date.now();
  st.messages.push({
    role: "user",
    content: String(
      text || I18n.t("⏹ 这一轮已经结束：上面那张卡已收口，模型不再等它了。"),
    ),
    at: at,
    _src: IX_ROUND_END_SRC,
    _roundKey: k,
  });
  /* 消息一条不裁（本次需求 · 用户口径「保留全部」，口径说明在 app-assist.js
     「会话消息不做条数裁剪」那一段）：这里原来与开轮 / 落盘同源调用按轮裁剪的那个函数
     （agent-assist 侧已整体删除）、模块未加载时还就地按 1920 条兜底 —— 两处都删掉，
     免得旧上限从这里又漏回来。 */
  /* 轮末痕迹是这一轮的产出：点名这条会话盖一次时间戳（收口走 agentTouchSession） */
  try {
    if (typeof agentTouchSession === "function") agentTouchSession(st);
  } catch (_) {}
  /* 正在跑的那一轮占着界面：只落库，等本轮收尾自会重绘（与 ixCommitAnswerToSession 同口径） */
  try {
    if (typeof sessionIsRunning === "function" && sessionIsRunning(st)) return at;
    if (typeof agentViewIs === "function" && agentViewIs(st)) {
      if (typeof renderAgentSession === "function") renderAgentSession();
    } else if (typeof renderAgentSessionSidebar === "function") {
      renderAgentSessionSidebar();
    }
  } catch (_) {}
  return at;
}
/* 痕迹那一行自带的出口：「重发本轮」= 终止当前这一轮 + 把最后一条用户消息再发一次
   （求助卡专属的「无进展提示」横幅已随本次改版下线，这里只剩这一条痕迹带它）。 */
function ixRoundEndPaint(row, m) {
  if (!row || !m) return;
  const prev = row.querySelector(".ix-roundend");
  if (prev) prev.remove();
  const k = String(m._roundKey || "");
  const sid = k.slice(0, 6) === "agent:" ? k.slice(6).trim() : "";
  const box = document.createElement("div");
  box.className = "ix-stall ix-roundend";
  const t = document.createElement("div");
  t.className = "ix-stall-txt";
  t.textContent = I18n.t("这一轮已经结束。要从头再跑一遍就点「重发本轮」。");
  box.appendChild(t);
  const btns = document.createElement("div");
  btns.className = "ix-stall-btns";
  const again = document.createElement("button");
  again.type = "button";
  again.className = "mini primary";
  again.textContent = I18n.t("重发本轮");
  again.title = I18n.t("先终止当前这一轮，再把最后一条用户消息重新发一次");
  again.onclick = () => ixBrowserResend(sid);
  btns.appendChild(again);
  box.appendChild(btns);
  row.appendChild(box);
}
/* 卡面当前这份答案（提问卡）：提交（ixAnswerQuestion）与「轮次收尾时收口」（ixEndRound）
   两处共用同一份采集口径，否则卡上留着的回答与提交的那份会不一样。 */
function ixCollectAnswers(it) {
  const id = String((it && it.data && it.data.id) || "");
  const card = id ? document.getElementById("ixCard_" + id) : null;
  const answers = [];
  const byQ = {};
  if (card) {
    for (const inp of card.querySelectorAll("input")) {
      if (!inp.dataset.qid) continue;
      (byQ[inp.dataset.qid] = byQ[inp.dataset.qid] || []).push(inp);
    }
  }
  for (const q of (it && it.data && it.data.questions) || []) {
    const inputs = byQ[q.id] || [];
    const selected = [];
    let custom;
    for (const inp of inputs) {
      if (inp.type === "text") {
        if (inp.value.trim()) custom = inp.value.trim();
      } else if (inp.checked) {
        selected.push(inp.value);
      }
    }
    answers.push({
      id: q.id,
      selected: custom ? [custom] : selected,
      ...(custom ? { custom } : {}),
    });
  }
  return answers;
}
/* 这份回答的正文（按不下去/没写时回空串 = 卡上不给重发键，免得发一句空话出去）。
   提问卡 / 求助卡复用回答气泡那套「题面 → 答案」正文（与 ixCommitAnswerToSession 字字一致）。 */
function ixEndedAnswerTextOf(it, answers) {
  if (!it) return "";
  if (!ixEndedKindOf(it)) return "";
  if (it.kind === "approval") return String(it.endedText || "");
  const pairs = ixAnswerPairsOf(it, answers || []);
  if (!pairs.some((p) => p && String(p.a || "").trim())) return "";
  return ixAnswerBubbleText(pairs);
}
function ixApprovalAnswerText(outcome) {
  const yes = String(outcome || "") === "allowed-once";
  return I18n.t("【我对上面审批的回答】") + "\n· " + (yes ? I18n.t("允许这一次") : I18n.t("拒绝"));
}
/* 点到「已经失效」的提问 / 审批卡：不再弹右下角红字（用户口径：stale 静默化），
   改成卡上就地收口 —— 说明这一轮已经结束 + 把这句回答当新消息发出去的出口。 */
function ixEndCardOnStale(it, answerText) {
  if (!it || !it.data || !it.data.id) return;
  it.ended = true;
  it.endedAt = Date.now();
  if (answerText != null) it.endedText = String(answerText || "");
  /* 本次需求：stale 不再一律说「这一轮已经结束」——那一句在「发起轮其实还在跑」时是假话
     （实证：模型还在那一问上等，用户却被告知这一轮结束了）。真话分两种，出口也不同：
       · 发起轮仍在跑 → 如实说「这一问没能送达」，并给「终止这一轮」的出口（模型正卡着）；
       · 发起轮真的结束了 → 沿用原话术（回答没丢，可当新消息重发）。 */
  const live = !!(it.runKey && S._runCancels && S._runCancels[it.runKey]);
  it.endedLive = live;
  ixRoundEndTrace(
    it.runKey,
    live
      ? I18n.t("⏹ 这一问没能送达（发起轮仍在跑）：卡片已收口，模型可能仍在这一问上等着 —— 卡上给了「终止这一轮」的出口。")
      : I18n.t("⏹ 这一轮已经结束：那张卡已收口，你的回答没能送达模型（可把它作为新消息再发一次）。"),
  );
  renderIxPanel();
}
/* 「这一轮已经结束」态的卡片（提问卡 / 审批卡专用，见 ixEndRound / ixEndCardOnStale）：
   只留两件事 —— ① 就地说明这一轮已结束、回答送不到模型；② 一枚把这份回答当成
   **新的一句用户消息**发出去的出口。原来的「回答 / 允许一次 / 拒绝 / 稍后 / 中断」
   一律不下发：它们的回执注定撞 stale，留着就是「点了就报错」。 */
function ixRenderEndedCard(card, it) {
  card.classList.add("ix-ended");
  /* 「发起轮仍在跑」与「真的结束了」两态（本次需求，见 ixEndCardOnStale）：
     前者要把「模型可能还在等」说清并给终止出口，后者照旧。 */
  const live = !!it.endedLive;
  const t1 = document.createElement("div");
  t1.className = "ix-title";
  t1.textContent = live
    ? I18n.t("⏹ 这一问没能送达（发起轮仍在跑）")
    : I18n.t("⏹ 这一轮已经结束");
  card.appendChild(t1);
  const note = document.createElement("div");
  note.className = "ix-detail ix-ended-note";
  note.style.fontFamily = "inherit";
  note.textContent = live
    ? it.kind === "approval"
      ? I18n.t("这次审批没能送出去，而发起它的那一轮还在跑：模型可能仍在等你的选择。")
      : I18n.t("这一问在网关侧失效了，而发起它的那一轮还在跑：模型可能仍在这一问上等着。")
    : it.kind === "approval"
      ? I18n.t("发起这次审批的那一轮已经结束，你的选择送不到模型了。")
      : I18n.t("发起这一问的那一轮已经结束，你的回答送不到模型了。");
  card.appendChild(note);
  if (live) {
    const order = document.createElement("div");
    order.className = "ix-detail ix-ended-order";
    order.style.fontFamily = "inherit";
    order.textContent = I18n.t(
      "建议顺序：先「终止这一轮」（模型不再白等），再把上面这份回答作为新消息发出去。",
    );
    card.appendChild(order);
  }
  const txt = String(it.endedText || "").trim();
  if (txt) {
    const val = document.createElement("div");
    val.className = "ix-detail ix-ended-answer";
    val.style.fontFamily = "inherit";
    val.textContent = txt;
    card.appendChild(val);
  }
  const row = document.createElement("div");
  row.className = "ix-btns";
  if (live) {
    /* 模型可能正卡在这一问上：给一个「终止这一轮」的出口，别让它一直挂着 */
    const stop = document.createElement("button");
    stop.className = "mini danger";
    stop.textContent = I18n.t("终止这一轮");
    stop.title = I18n.t("模型可能还在等这一问：先终止它，再把这份回答作为新消息发出去");
    stop.onclick = () => ixAbortRun(it);
    row.appendChild(stop);
  }
  if (txt) {
    const again = document.createElement("button");
    again.className = "mini primary";
    again.textContent = I18n.t("把这句回答作为新消息发给模型");
    again.title = I18n.t("直接新起一轮，把上面这份回答原样发给模型");
    again.onclick = () => ixResendEndedAnswer(it);
    row.appendChild(again);
  } else {
    const hint = document.createElement("div");
    hint.className = "ix-detail";
    hint.style.fontFamily = "inherit";
    hint.textContent = I18n.t("这张卡上没有写下回答；要接着做，请点上面那行痕迹里的「重发本轮」。");
    card.appendChild(hint);
  }
  const drop = document.createElement("button");
  drop.className = "mini danger";
  drop.textContent = I18n.t("撤掉这张卡");
  drop.onclick = () => ixDrop(it.data.id);
  row.appendChild(drop);
  card.appendChild(row);
}
/* 把「已结束」卡上留着的回答当成新的一句用户消息发出去（用户口径：直接发，不二次确认）。
   会话按卡自己的归属取（runKey = agent:<会话id>），绝不回落到「当前活动会话」。 */
function ixResendEndedAnswer(it) {
  const text = String((it && it.endedText) || "").trim();
  const st = ixAnswerSessionOf(it);
  if (it && it.data && it.data.id) ixDrop(it.data.id);
  if (!st || !text) {
    toast(I18n.t("这条会话已经不在，无法重发"), "warn");
    return;
  }
  try {
    if (typeof agentSessionSend === "function")
      void agentSessionSend(text, { sessionId: String(st.id) });
    else toast(I18n.t("这条会话已经不在，无法重发"), "warn");
  } catch (e) {
    toast(I18n.t("重发失败：") + ((e && e.message) || String(e)), "warn");
  }
}
/* 本地兜底撤卡：卡片所属那一轮的取消句柄已经不在 _runCancels 里 = 那一轮已经结束
   （正常收尾 / 用户点终止 / 看门狗兜底），网关的 ix-drop 却没来（进程被强杀、
   老版网关不认识撤卡帧）。这种卡点任何选项都会撞「交互已失效」，是永不消失的死卡，
   所以在每次推送与重绘前先把孤儿卡清掉。runKey 为空的卡不做归属判定，保留。
   返回是否删过，由调用方决定是否重绘（本函数不自己重绘，避免递归）。 */
function ixPruneOrphanCards() {
  if (!S.activeIx || !S.activeIx.items || !S.activeIx.items.length) return false;
  const live = S._runCancels || {};
  /* 判活：取消句柄还在 = 那一轮还在跑。两种例外保留不动 ——
       ① runKey 为空的卡不归属任何轮次（渲染层本地调用，老行为）；
       ② `ended` 卡是**故意**留着的（提问 / 审批卡转「这一轮已经结束」态，见 ixEndRound）：
          它的轮次本就该已经结束，按判活口径清掉就等于把用户还没发出去的回答丢了。 */
  const items = S.activeIx.items.filter((x) => !x.runKey || live[x.runKey] || x.ended);
  if (items.length === S.activeIx.items.length) return false;
  for (const x of S.activeIx.items)
    if (items.indexOf(x) < 0 && x.data && x.data.id) ixDraftDropCard(x.data.id);
  S.activeIx.items = items;
  return true;
}
/* 宿主确认框（画布修改 / 危险操作）与卡片共用同一套判活口径，挂在同一清理节奏上。
   注意：即使本轮没有任何提问卡片也要扫 —— 否则「只弹确认框、没弹提问」的死框
   永远等不到清理入口。 */
function ixPruneAllInteraction() {
  ixPruneOrphanCards();
  if (typeof canvasConfirmPruneOrphans === "function")
    canvasConfirmPruneOrphans();
}
/* 交互回执统一收尾：无论网关说 stale（pending 已没了）还是真失败，这张卡都不该
   再留在屏上 —— 网关侧没人接这帧，继续显示只会变成点了没反应的死卡。 */
function ixFinalizeCard(it, why) {
  if (it && it.data && it.data.id) ixDrop(it.data.id);
  if (why) toast(why, "warn");
}
/* 幂等：一次点击只发一帧。重复点击既没有意义（网关侧 pending 已删），
   也会让第二次必然撞上 stale。返回 true = 本次是首次提交，可以发帧。 */
function ixMarkFirstSend(it) {
  if (!it || it._ixSent) return false;
  it._ixSent = true;
  return true;
}
/* ── 询问窗答案落进会话消息（本 bug 的直接修复）─────────────────────────
   此前一次询问的回答只经 window.api.dshInteract 作为「工具结果」回到运行时：
   同一轮内模型确实看得到，但它**从不进会话消息**（agentSessions[].messages），
   而渲染层每一轮的用户输入都是拿 st.messages 拼出来的（app-assist.js
   agentSessionSend 的 hist 段）。于是任务一旦中断 / 停止 / 运行时被回收，
   再次起轮时那份上下文里就没有用户答过什么 —— 用户看到的就是「重新任务后
   丢失我的全部回答」，模型也只能把已经确认过的问题再问一遍。
   现在把「问题 → 所选答案」作为一条普通用户消息写进会话：它随 persistAgentSession
   落盘，也自然参与之后的每一轮 hist 拼装（题 id 去重取最新见 ixAnswerBubbleText 的
   answer 记录与会话历史段的构造）。 */
function ixAnswerSessionOf(it) {
  const runKey = String((it && it.runKey) || "");
  const sid =
    runKey.slice(0, 6) === "agent:"
      ? runKey.slice(6).trim()
      : typeof activeAgentId === "function"
        ? String(activeAgentId() || "")
        : "";
  const st = sid && typeof agentSessionById === "function" ? agentSessionById(sid) : null;
  return st && st.id ? st : null;
}
/* 卡片上每道题的「题面」与用户最终给出的答案。
   answers 与 questions 按 id 对齐；手填（custom）优先，与 ixAnswerQuestion 回传口径同源 ——
   界面气泡、落库正文、之后补进上下文的文字三处必须字字一致，否则用户对不上账。
   ★ 手机端（Paseo 表单）回来的答案只有 selected[]、没有 custom 键，所以这里**先看 custom、
     再从 selected 里取** —— 少这一步会出「手机上明明答了、气泡里却写着（未作答）」。 */
function ixAnswerTextOf(a) {
  if (!a) return "";
  const sel = Array.isArray(a.selected) ? a.selected.filter((x) => String(x || "").trim()) : [];
  return sel.join(" / ");
}
function ixAnswerPairsOf(it, answers) {
  const qs = (it && it.data && it.data.questions) || [];
  const byId = {};
  for (const a of answers || []) if (a && a.id != null) byId[String(a.id)] = a;
  const out = [];
  const seen = {};
  for (const q of qs) {
    const id = String((q && q.id) || "");
    if (id) seen[id] = 1;
    const a = byId[id] || null;
    out.push({ id: id, q: String((q && q.question) || "").trim(), a: ixAnswerTextOf(a) });
  }
  /* 卡片里没列出来的题（老网关不带 questions 数组）：按回传顺序补上，答案一个都不丢 */
  for (const a of answers || []) {
    const id = String((a && a.id) || "");
    if (id && seen[id]) continue;
    out.push({ id: id, q: "", a: ixAnswerTextOf(a) });
  }
  return out;
}
function ixAnswerBubbleText(pairs) {
  const lines = ["【我对上面问题的回答】"];
  for (const p of pairs || []) {
    lines.push("· " + (p.q || p.id || "") + " → " + (p.a || I18n.t("（未作答）")));
  }
  return lines.join("\n");
}
/* 提交成功即落库并上屏；失败 / stale / 未提交一律不落（见 ixAnswerQuestion 的调用点）。 */
function ixCommitAnswerToSession(it, answers) {
  const st = ixAnswerSessionOf(it);
  if (!st) return;
  const pairs = ixAnswerPairsOf(it, answers);
  if (!pairs.length) return;
  const um = {
    role: "user",
    content: ixAnswerBubbleText(pairs),
    at: Date.now(),
    _src: "ix-answer",
    _ixQids: pairs.map((p) => p.id).filter(Boolean),
  };
  st.messages = Array.isArray(st.messages) ? st.messages : [];
  st.messages.push(um);
  /* 消息一条不裁（本次需求 · 用户口径「保留全部」，口径说明在 app-assist.js
     「会话消息不做条数裁剪」那一段）：这里的按轮裁切与 1920 条兜底一并删除。 */
  /* 用户亲口答的这轮提问是会话里的真内容（一条用户消息）：点名这条会话盖一次时间戳 */
  try {
    if (typeof agentTouchSession === "function") agentTouchSession(st);
  } catch (_) {}
  /* 正在跑的那一轮占着界面：只落库，等本轮收尾自会重绘（此时插进去会打断输出） */
  try {
    if (typeof sessionIsRunning === "function" && sessionIsRunning(st)) return;
    if (typeof agentViewIs === "function" && agentViewIs(st)) {
      if (typeof renderAgentSession === "function") renderAgentSession();
    } else if (typeof renderAgentSessionSidebar === "function") renderAgentSessionSidebar();
  } catch (_) {}
}
/* ── 会话历史段（每轮随输入重发的上文）的字符预算 ─────────────────────────────
   唯一真源：会话视图（app-assist.js agentSessionSend 的 hist）与右侧助手栏
   （assistSend 的 hist）共用这一份数。
   沿革（本次修复）：过去调用方写死 maxChars: 4000 —— 多轮会话里一两条长回复就把它
   填满，更早的轮次被整段挤掉。于是用户对**前几轮**的回复加批注时，批注块里的
   「> 原文」在模型上下文里根本不存在，模型只能回「找不到这段内容」（用户实报）。
   现在的口径 = **前面所有轮都进上下文**，只留一道防爆上限：
     · 网关给每条路由声明的上下文窗口是 1,000,000 token（dsh/gateway/gateway.mjs 的
       ROUTE_CONTEXT_WINDOW），压缩触发线最低一档是 150,000 token
       （dsh-compact-policy.js 的 TRIGGER_TOKENS.frugal）；
     · 1 token ≈ 2 字符（app-dsh-compact.js 的 COMPACT_CHARS_PER_TOKEN）；
     · 200,000 字符 ≈ 100,000 token，落在最低触发线之下 —— 历史段自己不会把一次请求
       顶到压缩线上，同时足够装下几十轮正常对话。
   为什么仍要有上限而不是 Infinity：一条几百轮的极端长会话若整段重发，输入会超出模型
   窗口直接 400（整轮报废）。真被砍时由调用方在段首写明「更早的 N 条已省略」——
   砍掉的轮次模型是真看不见，不能让它以为自己看全了。 */
const AGENT_HIST_MAX_CHARS = 200000;
/* 按字符预算从**最早处**丢、始终保留最近的若干条（会话侧 / 助手侧共用一份实现）。
   opts.textOf = 取该条正文的函数（默认元素本身就是字符串）。
   返回 { rows, dropped, total }：dropped = 被丢掉的条数（0 = 一条没丢，全在上下文里）。 */
function agentHistTrimTail(list, opts) {
  opts = opts || {};
  const arr = Array.isArray(list) ? list.slice() : [];
  const textOf = typeof opts.textOf === "function" ? opts.textOf : (x) => x;
  const cap = Math.max(0, Number(opts.maxChars) || AGENT_HIST_MAX_CHARS);
  const sizeOf = (x) => String(textOf(x) == null ? "" : textOf(x)).length + 8;
  let total = 0;
  for (const x of arr) total += sizeOf(x);
  let rows = arr;
  let dropped = 0;
  while (rows.length > 1 && total > cap) {
    total -= sizeOf(rows[0]);
    rows = rows.slice(1);
    dropped++;
  }
  return { rows: rows, dropped: dropped, total: arr.length };
}
/* 会话历史段（每轮随输入重发的那一段，见 app-assist.js agentSessionSend 的 hist）：
   过去只用「m.content」，于是询问窗答案这类没有正文形态的记录进不去。这里统一构造：
     · 普通用户 / 助手消息按出现顺序保留，同文去重（用户手打重复也照实去重）；
     · 回答气泡按题 id 去重取最新（同一题重答只留最后一次）；
     · 整段按字符数封顶（预算见 AGENT_HIST_MAX_CHARS），超出从最早的记录开始丢；
     · opts.stats（可选出参）= 把 { dropped, total } 写回调用方给的那个对象，
       调用方据此在段首写明省略了几条（口径变了但返回形状不变）。
   返回的每一条带 role，调用方自己决定前缀怎么写。 */
function agentHistoryEntries(st, opts) {
  opts = opts || {};
  const src = Array.isArray(st && st.messages) ? st.messages.slice() : [];
  const skipLast = opts.skipLast !== false;
  if (skipLast && src.length) src.pop();
  const seenText = Object.create(null);
  /* 同一题重答只留最新一次：先算出每个题 id 最后出现在哪条索引上（正文相同与否都算），
     正文级去重管不到「同一题的两个不同答案气泡」——那正是用户改口后必须只留最新答案的场景。 */
  const lastQidAt = Object.create(null);
  for (let i = 0; i < src.length; i++) {
    const m = src[i];
    if (!m || m.role !== "user" || String(m._src || "") !== "ix-answer") continue;
    for (const qid of m._ixQids || []) {
      const k = String(qid || "");
      if (k) lastQidAt[k] = i;
    }
  }
  /* 中途中断（429 / 主动终止 / 超时）轮次的过程摘要：仅当消息带 _interrupted 标记，
     或正文中没有任何正文却保留了思考/工具/分段时构造，正常已完成消息原样透传不变。
     注意：本函数会被 smoke 测试单独抠进 vm 沙箱，不依赖外部新 helper。 */
  const interruptedTextOf = (m, curTxt) => {
    if (!m || m.role !== "assistant") return curTxt;
    const rsnRaw = String(m.reasoning || "").trim();
    const segs = Array.isArray(m.segments) ? m.segments : [];
    const tools = Array.isArray(m.tools) ? m.tools : [];
    const hasProc = !!(rsnRaw || tools.length || segs.length);
    if (!m._interrupted && (curTxt || !hasProc)) return curTxt;
    const isBarePlaceholder =
      !curTxt ||
      /^(?:（错误：[\s\S]*）|助手失败：[\s\S]*|（已终止）)$/.test(curTxt);
    let body = isBarePlaceholder ? "" : curTxt;
    if (!body && segs.length) {
      body = segs
        .filter((s) => s && s.k === "say" && String(s.text || "").trim())
        .map((s) => String(s.text || ""))
        .join("\n\n")
        .trim();
    }
    const parts = [];
    if (body) parts.push(body);
    const procLines = [];
    if (tools.length) {
      const toolRows = tools.slice(-20).map((t) => {
        if (!t) return "";
        const nm = String(t.name || "tool");
        const argStr =
          typeof t.args === "string"
            ? t.args
            : t.args != null
              ? JSON.stringify(t.args)
              : "";
        const argClip = argStr.replace(/\s+/g, " ").trim().slice(0, 120);
        let resStr = "";
        if (t.error) resStr = "失败: " + String(t.error).replace(/\s+/g, " ").trim().slice(0, 120);
        else if (Array.isArray(t.result) && t.result.length) {
          resStr = t.result
            .map((b) => (b && typeof b.text === "string" ? b.text : ""))
            .filter(Boolean)
            .join(" ")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 160);
        }
        return "· " + nm + (argClip ? "(" + argClip + ")" : "") + (resStr ? " → " + resStr : "");
      }).filter(Boolean);
      if (toolRows.length) procLines.push("工具调用：\n" + toolRows.join("\n"));
    }
    let thinkTxt = rsnRaw;
    if (!thinkTxt && segs.length) {
      thinkTxt = segs
        .filter((s) => s && s.k === "think" && String(s.text || "").trim())
        .map((s) => String(s.text || ""))
        .join("\n\n")
        .trim();
    }
    if (thinkTxt) {
      const THINK_TAIL_MAX = 2400;
      const tail =
        thinkTxt.length > THINK_TAIL_MAX
          ? "…" + thinkTxt.slice(thinkTxt.length - THINK_TAIL_MAX)
          : thinkTxt;
      procLines.push("思考过程（尾部摘要）：\n" + tail);
    }
    if (m._interruptErr) {
      procLines.push("中断原因：" + String(m._interruptErr).slice(0, 200));
    } else if (m._interrupted === "cancelled") {
      procLines.push("中断原因：用户主动中断");
    } else if (m._interrupted === "auto-stop") {
      procLines.push("中断原因：超时自动终止");
    }
    if (procLines.length) {
      parts.push("【上一轮中途中断前的执行过程】\n" + procLines.join("\n"));
    }
    return parts.join("\n\n").trim();
  };
  const rows = [];
  for (let i = 0; i < src.length; i++) {
    const m = src[i];
    if (!m || !m.role || typeof m.content !== "string") continue;
    const rawTxt = m.content.trim();
    const txt = interruptedTextOf(m, rawTxt);
    if (!txt) continue;
    /* 任务书 kick 不进历史段：那份契约（含本次开发需求）每轮随系统提示注入，
       抄进用户输入只会白烧 token 并盖掉真正要保留的问答记录。 */
    if (String(m._src || "") === "dev-node") continue;
    /* 浏览器求助的「已回应，模型继续中 / 等待模型继续…」是**给用户看的**界面痕迹
       （本次需求），不进模型上下文：模型刚亲口拿到那一问的结果，再抄一份「已回应」
       只会白烧 token 并让它以为自己还要再确认一次。 */
    if (String(m._src || "") === "ix-browser") continue;
    /* 「这一轮已经结束」痕迹同理（本次需求：轮次收尾时卡片收口的界面痕迹，
       同样是给用户看的，不是用户说过的话） */
    if (String(m._src || "") === "ix-round-end") continue;
    /* 研究初始化的过程行（app-research-init.js 的 initNote）同理：那是给用户看的过程
       （复制文件 / 转 PDF / 队列就绪），不是模型说过的话 —— 抄进上下文只会白烧 token */
    if (String(m._src || "") === "ix-init-progress") continue;
    /* 「用户主动关闭会话」状态行同理（本次需求）：它是界面状态，不是用户说过的话 */
    if (String(m._src || "") === USER_CLOSED_SRC) continue;
    /* 手动压缩折起来的历史（本次开发需求 · 拷问共识）：它们已经被收进摘要，**不再进
       模型上下文** —— 折叠行只负责界面回看（app-assist.js 的 agentFoldRowEl）。
       这里是「压缩生效」的**唯一过滤点**：压缩不删任何一条消息，只给它们盖 `_fold`
       标记（agentCompactRun），上下文因此只剩「（上文已压缩）+ 摘要」那一条。
       注意：会话的轮次 / 时间区间 / 轨迹 / Token 报告 / 导出照旧包含这些消息（用户口径）。 */
    if (m._fold) continue;
    if (m.role === "user" && String(m._src || "") === "ix-answer") {
      /* 这张卡答过的题里，只要有一题的最新答案不在这条上 → 这条是旧版，整条丢掉 */
      let stale = false;
      for (const qid of m._ixQids || []) {
        const k = String(qid || "");
        if (k && lastQidAt[k] !== i) {
          stale = true;
          break;
        }
      }
      if (stale) continue;
    }
    const key = m.role + "\u0000" + txt;
    if (seenText[key]) continue;
    seenText[key] = 1;
    /* opts.withMsg = 把源消息一并带出（压缩正文要按消息顺序把该条的 m.tools 插进去，
       见 app-assist.js 的 agentCompactTurnsOf）：过滤 / 去重口径仍只在这一处，
       调用方不必自己再走一遍 _fold / _src 判据。默认不带，返回值形状不变。 */
    rows.push(opts.withMsg ? { role: m.role, text: txt, msg: m } : { role: m.role, text: txt });
  }
  const trimmed = agentHistTrimTail(rows, {
    maxChars: opts.maxChars,
    textOf: (r) => r.text,
  });
  if (opts.stats && typeof opts.stats === "object") {
    opts.stats.dropped = trimmed.dropped;
    opts.stats.total = trimmed.total;
  }
  return trimmed.rows;
}

/* 助手栏历史构建共用的中断过程摘要（与 agentHistoryEntries 内的 interruptedTextOf 同口径） */
function agentMsgInterruptedDigest(m) {
  if (!m || typeof m.content !== "string") return "";
  const curTxt = m.content.trim();
  if (m.role !== "assistant") return curTxt;
  const rsnRaw = String(m.reasoning || "").trim();
  const segs = Array.isArray(m.segments) ? m.segments : [];
  const tools = Array.isArray(m.tools) ? m.tools : [];
  const hasProc = !!(rsnRaw || tools.length || segs.length);
  if (!m._interrupted && (curTxt || !hasProc)) return curTxt;
  const isBarePlaceholder =
    !curTxt ||
    /^(?:（错误：[\s\S]*）|助手失败：[\s\S]*|（已终止）)$/.test(curTxt);
  let body = isBarePlaceholder ? "" : curTxt;
  if (!body && segs.length) {
    body = segs
      .filter((s) => s && s.k === "say" && String(s.text || "").trim())
      .map((s) => String(s.text || ""))
      .join("\n\n")
      .trim();
  }
  const parts = [];
  if (body) parts.push(body);
  const procLines = [];
  if (tools.length) {
    const toolRows = tools.slice(-20).map((t) => {
      if (!t) return "";
      const nm = String(t.name || "tool");
      const argStr =
        typeof t.args === "string"
          ? t.args
          : t.args != null
            ? JSON.stringify(t.args)
            : "";
      const argClip = argStr.replace(/\s+/g, " ").trim().slice(0, 120);
      let resStr = "";
      if (t.error) resStr = "失败: " + String(t.error).replace(/\s+/g, " ").trim().slice(0, 120);
      else if (Array.isArray(t.result) && t.result.length) {
        resStr = t.result
          .map((b) => (b && typeof b.text === "string" ? b.text : ""))
          .filter(Boolean)
          .join(" ")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 160);
      }
      return "· " + nm + (argClip ? "(" + argClip + ")" : "") + (resStr ? " → " + resStr : "");
    }).filter(Boolean);
    if (toolRows.length) procLines.push("工具调用：\n" + toolRows.join("\n"));
  }
  let thinkTxt = rsnRaw;
  if (!thinkTxt && segs.length) {
    thinkTxt = segs
      .filter((s) => s && s.k === "think" && String(s.text || "").trim())
      .map((s) => String(s.text || ""))
      .join("\n\n")
      .trim();
  }
  if (thinkTxt) {
    const THINK_TAIL_MAX = 2400;
    const tail =
      thinkTxt.length > THINK_TAIL_MAX
        ? "…" + thinkTxt.slice(thinkTxt.length - THINK_TAIL_MAX)
        : thinkTxt;
    procLines.push("思考过程（尾部摘要）：\n" + tail);
  }
  if (m._interruptErr) {
    procLines.push("中断原因：" + String(m._interruptErr).slice(0, 200));
  } else if (m._interrupted === "cancelled") {
    procLines.push("中断原因：用户主动中断");
  } else if (m._interrupted === "auto-stop") {
    procLines.push("中断原因：超时自动终止");
  }
  if (procLines.length) {
    parts.push("【上一轮中途中断前的执行过程】\n" + procLines.join("\n"));
  }
  return parts.join("\n\n").trim();
}
/* 「用户已确认过的东西」= 询问窗回答气泡 + 用户自己发的消息（不含 AI 回复）。
   续跑兜底专用（见 app-assist.js agentSessionSend 的续跑轮补段）：只带用户侧确认过的
   结论，不带助手正文，避免与那份 session 里的历史重复一大段。
   返回顺序 = 会话语义顺序（气泡与用户消息按 at 排）。 */
function agentConfirmedHistoryEntries(st, opts) {
  opts = opts || {};
  const src = Array.isArray(st && st.messages) ? st.messages.slice() : [];
  const rows = [];
  for (const m of src) {
    if (!m || typeof m.content !== "string") continue;
    const txt = m.content.trim();
    if (!txt) continue;
    const isAnswer = m.role === "user" && String(m._src || "") === "ix-answer";
    if (m.role !== "user") continue;
    /* 任务书 kick 不进这一段：那份契约每轮随系统提示注入，重复写只是白烧 token */
    if (String(m._src || "") === "dev-node") continue;
    /* 浏览器求助的界面痕迹同理（见 agentHistoryEntries）：它是给用户看的，不是用户说的话 */
    if (String(m._src || "") === "ix-browser") continue;
    /* 「这一轮已经结束」痕迹同样不进这一段（同上） */
    if (String(m._src || "") === "ix-round-end") continue;
    /* 手动压缩折起来的历史同理（本次开发需求）：那段已收进摘要、不再进上下文，
       连续跑兜底这条路径也不把它们抄回来（口径同 agentHistoryEntries 的 _fold 过滤） */
    if (m._fold) continue;
    rows.push({ at: Number(m.at) || 0, text: txt, answer: isAnswer, qids: m._ixQids || [] });
  }
  /* 回答气泡按题 id 去重取最新；用户消息按原文去重（与 agentHistoryEntries 同源口径） */
  const latestByQid = Object.create(null);
  rows.forEach((r, i) => {
    if (r.answer) for (const q of r.qids) latestByQid[String(q || "")] = i;
  });
  const seen = Object.create(null);
  const kept = [];
  rows.forEach((r, i) => {
    if (r.answer && r.qids.length) {
      const stale = r.qids.every((q) => latestByQid[String(q || "")] !== i);
      if (stale) return;
    }
    if (seen[r.text]) return;
    seen[r.text] = 1;
    kept.push(r);
  });
  kept.sort((a, b) => (a.at || 0) - (b.at || 0));
  let out = kept;
  const cap = Math.max(0, Number(opts.maxChars) || 4000);
  const size = (list) => list.reduce((n, r) => n + r.text.length + 8, 0);
  while (out.length > 1 && size(out) > cap) out = out.slice(1);
  return out;
}
/* ── 「回答」这一下（提问卡 / 求助卡同一个出口，本次需求）──────────────────────
   求助卡与询问卡是同一张卡：答案同样按题采集（ixCollectAnswers）、同样以 answers[]
   回执（求助帧走网关的 browser 通道，kind:'browser'；提问帧走 kind:'question'）、
   同样落进会话消息（进上下文 + 界面留痕）。两族的差别只剩通道名与卡片上多出来的
   浏览器上下文（URL / 截图）。 */
function ixAnswerChannelOf(it) {
  return ixIsHelpCard(it) ? "browser" : "question";
}
function ixAnswerQuestion(it) {
  if (!ixMarkFirstSend(it)) return;
  const card = document.getElementById("ixCard_" + it.data.id);
  if (!card) return;
  /* 采集口径抽成 ixCollectAnswers：提交与「轮次收尾时收口」（ixEndRound）共用一份 */
  const answers = ixCollectAnswers(it);
  const isHelp = ixIsHelpCard(it);
  window.api
    .dshInteract({ kind: ixAnswerChannelOf(it), id: it.data.id, answers })
    .then((res) => {
      if (res && res.stale)
        /* stale = 发起这一问的那一轮已经结束（网关侧 pending 已删）：不再弹右下角红字，
           改成卡上就地收口 —— 回答没丢，卡上那枚键把它当新的一句用户消息发出去
           （见 ixRenderEndedCard）。 */
        return ixEndCardOnStale(it, ixEndedAnswerTextOf(it, answers));
      if (res && res.ok === false) throw new Error(res.error);
      /* 你答了这一轮：登记回话时刻（诊断用，见 dshRunUserMark）。
         完成音的判定不看这个时刻 —— 只看运行队列的前后对比。 */
      dshRunUserMark(String(it.runKey || ""));
      /* 提交成功 = 用户真的答了这一轮：先落进会话消息（进上下文 + 界面留痕），再撤卡。
         失败 / stale 的路径不走这里 —— 那不是答案，不该被当成「用户已确认」写进上下文。 */
      ixCommitAnswerToSession(it, answers);
      ixDrop(it.data.id);
      /* 求助卡答完 = 用户处理完了：登录类那一问的接管由网关在收场时自动交还
         （见 gateway.mjs 的 help 分支），这里只顺手刷一次右栏活动流。 */
      if (isHelp) {
        try {
          if (window.BrowserAct) void window.BrowserAct.reload();
        } catch (_) {}
      }
    })
    .catch((e) =>
      ixFinalizeCard(
        it,
        I18n.t("回答失败：") + ((e && e.message) || String(e)),
      ),
    );
}
/* 危险动作确认卡的一次性闸门回执（本次不改它：outcome = allowed-once | rejected）。
   本次需求（「答了卡、模型不往下走」的直接成因之一）：
     `_ixSent` 原来在入口就置位，**失败也照样锁死** —— 网关那一发超时 / IPC 报错之后，
     卡还留在屏上，可它后面每一次点击（「允许这一次」「拒绝」）都在第一行被静默 return。
     用户看到的就是「点了没反应」，而模型那边仍在等这一问，整条会话就此停住。
     现在只有**回执真的送到网关**才保持锁定；失败 / stale 一律解锁并写明原因，
     用户可以直接再点一次（绝不会出现「一次失败 = 这张卡永久哑掉」）。 */
function ixAnswerBrowser(it, outcome, extra) {
  if (!ixMarkFirstSend(it)) return;
  const d = it.data || {};
  const unlock = (why) => {
    /* 解锁 = 允许这张卡再发一帧；同时把卡上按钮的临时态撤回去 */
    it._ixSent = false;
    if (it._ixAnswering) it._ixAnswering = false;
    if (why) toast(why, "warn");
  };
  let p;
  try {
    p = window.api.dshInteract(
      Object.assign(
        { kind: "browser", id: d.id, outcome, sessionId: d.sessionId || "" },
        extra || {},
      ),
    );
  } catch (e) {
    return unlock(I18n.t("提交失败：") + ((e && e.message) || String(e)));
  }
  p.then((res) => {
    if (res && res.stale) {
      /* 网关侧这一问已经作废（发起轮已结束）—— 卡当场收口。
         用户口径（拷问共识）：stale 静默化 —— 撤卡 + 会话里落一行「这一轮已经结束」
         痕迹（带「重发本轮」出口），右下角不再弹红字。 */
      ixDrop(d.id);
      ixRoundEndTrace(
        it.runKey,
        I18n.t("⏹ 这一轮已经结束：那张浏览器确认卡已收口，你的回应没能送达模型。"),
      );
      return;
    }
    if (res && res.ok === false)
      return unlock(I18n.t("提交失败：") + String(res.error || ""));
    ixDrop(d.id);
    try {
      if (window.BrowserAct) void window.BrowserAct.reload();
    } catch (_) {}
  }).catch((e) =>
    unlock(I18n.t("提交失败：") + ((e && e.message) || String(e))),
  );
}

/* ── 已撤：求助卡的「已回应，模型继续中」＋ 60 秒无进展看门狗（本次需求）────────
   求助卡改成与询问模式完全同一套之后，这两样求助卡专属的可见态一并下线（用户已确认）：
     · 「⏳ 模型正在等你的回应 · 已等 N 秒」常驻行 —— 询问卡没有它；
     · 答完落的「已回应，模型继续中」痕迹 + 60 秒无新进展的「重发本轮 / 终止本轮」横幅
       —— 询问卡也没有；用户答完的可见凭据改为会话里那条回答气泡（ixCommitAnswerToSession，
       与询问模式同源）。
   **不要再把它们加回来**：回归口径见 test/smoke-browser.js [7]。
   IX_BROWSER_NOTE_SRC 仍留着 —— 老会话里落过盘的「已回应，模型继续中」记录还在，
   「重发本轮」挑最后一条用户消息时必须继续跳过它（它只是界面痕迹，不是用户说的话）。 */
const IX_BROWSER_NOTE_SRC = "ix-browser";
/* 「重发本轮」：终止当前这一轮 → 把最后一条用户消息再发一次。
   找不到最后一条用户消息（例如首轮就是开发任务书）时发一句「继续」兜底 ——
   无论哪条路，模型都会带着「求助卡已被收走」继续往下走。 */
function ixBrowserResend(sid) {
  const runKey = "agent:" + String(sid || "");
  try {
    dshCancelActive(runKey);
  } catch (_) {}
  ixDropRun(runKey);
  const st =
    typeof agentSessionById === "function" ? agentSessionById(String(sid)) : null;
  let text = "";
  const list = (st && Array.isArray(st.messages) && st.messages) || [];
  for (let i = list.length - 1; i >= 0; i--) {
    const m = list[i];
    if (!m || m.role !== "user" || typeof m.content !== "string") continue;
    if (String(m._src || "") === IX_BROWSER_NOTE_SRC) continue;
    /* 「这一轮已经结束」痕迹自己也是 user 行（_src 同上那类界面痕迹）：
       拿它当「最后一条用户消息」重发出去只会把痕迹再抄一遍 */
    if (String(m._src || "") === IX_ROUND_END_SRC) continue;
    if (!m.content.trim()) continue;
    text = m.content;
    break;
  }
  if (!text) text = I18n.t("继续");
  setTimeout(() => {
    try {
      /* 归属会话必须显式点名（agentSessionSend(text, { sessionId })）：
         原来的三参写法把 sid 当正文发给了**当前活动会话**，重发键因此发错地方 */
      if (typeof agentSessionSend === "function")
        void agentSessionSend(text, { sessionId: String(sid), resend: true });
      else toast(I18n.t("这条会话已经不在，无法重发"), "warn");
    } catch (e) {
      toast(I18n.t("重发失败：") + ((e && e.message) || String(e)), "warn");
    }
  }, 500);
}

/* 帮助卡里显示的本机截图：优先走已有的内嵌图片转 URL 入口（file:// 直读会被
   webSecurity 拦掉）；拿不到就退回 file:// 让浏览器自己在允许范围内试一次。 */
function inlineImgSrcOf(p) {
  const s = String(p || "");
  if (!s) return "";
  try {
    if (typeof absImgSrc === "function") {
      const u = absImgSrc(s);
      if (u) return u;
    }
  } catch (_) {}
  try {
    return encodeURI("file:///" + s.replace(/\\/g, "/"));
  } catch (_) {
    return "";
  }
}

function ixAnswerApproval(it, outcome) {
  if (!ixMarkFirstSend(it)) return;
  window.api
    .dshInteract({ kind: "approval", id: it.data.id, outcome })
    .then((res) => {
      if (res && res.stale)
        /* 与提问同口径（本次需求 · 拷问共识）：stale 静默化 —— 卡上就地收口，
           你刚才的选择没丢，那枚键把它当新的一句用户消息发出去。 */
        return ixEndCardOnStale(it, ixApprovalAnswerText(outcome));
      if (res && res.ok === false) throw new Error(res.error);
      /* 与提问同口径：审批也是「你回过话」，这一轮的托管计时从这里重新起算 */
      dshRunUserMark(String(it.runKey || ""));
      ixDrop(it.data.id);
    })
    .catch((e) =>
      ixFinalizeCard(
        it,
        I18n.t("审批失败：") + ((e && e.message) || String(e)),
      ),
    );
}
/* 「稍后（终止本轮）」出口：提问 / 审批都只有这一次运行的进程在等回答，
   来不及处理时不能把卡片晾在这儿（看门狗只能按 2 小时上限兜底），
   所以两种卡片的按钮行末尾都给一个「稍后」—— 撤卡 + 终止这一轮自己。 */
function ixLaterButton(it) {
  const b = document.createElement("button");
  b.className = "mini ix-later";
  b.textContent = I18n.t("稍后（终止本轮）");
  b.title = I18n.t("先不回答：终止发起这张卡片的这一轮运行");
  b.onclick = () => ixDeferRun(it);
  return b;
}
/* ── 「中断任务」出口 ──
   与「稍后」的区别（写在中断按钮的 title 提示里）：稍后 = 暂时不答、把这轮停掉；
   中断 = 明确放弃这次提问，并给运行时一个**失败**回执 —— 先发 kind:'abort'
   （网关 gateway.mjs 的 interact 与桥侧 t:'abort' 都已支持：ask_user_question 直接
   reject，而不是回一份空 selected 的答案把模型骗过去继续跑），
   再终止发起这张卡片的那一轮，最后撤掉该轮全部卡片
   （网关的 ix-drop 可能因进程被强杀而不来，这里本地兜底，绝不留死卡）。 */
function ixAckAbort(it) {
  const id = it && it.data && it.data.id;
  if (!id || it._ixSent) return; /* 已回答 / 已中断过的卡不再发第二帧 */
  it._ixSent = true;
  try {
    Promise.resolve(window.api.dshInteract({ kind: "abort", id })).catch(() => {});
  } catch (_) {}
}
function ixAbortRun(it) {
  ixAckAbort(it);
  const runKey = String((it && it.runKey) || "");
  if (!runKey) {
    /* 归属丢失的卡：无轮可停，撤卡 + 已发中止回执即可 */
    if (it && it.data && it.data.id) ixDrop(it.data.id);
    toast(I18n.t("已中断该询问"), "ok");
    return;
  }
  try {
    dshCancelActive(runKey);
  } catch (_) {}
  ixDropRun(runKey);
  toast(I18n.t("已中断任务：本轮已终止"), "ok");
}
/* 面板头部「全部中断」：多条运行并行时逐轮执行同样的动作，不用一张张点 */
function ixAbortAllRuns() {
  const items = ((S.activeIx && S.activeIx.items) || []).slice();
  if (!items.length) return;
  const keys = [];
  for (const it of items) {
    ixAckAbort(it);
    const k = String(it.runKey || "");
    if (k && !keys.includes(k)) keys.push(k);
  }
  for (const k of keys) {
    try {
      dshCancelActive(k);
    } catch (_) {}
  }
  ixReset();
  toast(
    I18n.t("已中断全部在途任务（{n} 轮）", { n: keys.length || items.length }),
    "ok",
  );
}
function ixAbortButton(it) {
  const b = document.createElement("button");
  b.className = "mini danger ix-abort";
  b.textContent = I18n.t("中断任务");
  b.title = I18n.t(
    "中断：撤掉本轮全部询问并终止这一轮，模型侧收到「已中断」失败回执（不同于「稍后」）",
  );
  b.onclick = () => ixAbortRun(it);
  return b;
}
/* ── 询问窗草稿：面板是**整窗重绘**式渲染，绝不拿用户填到一半的内容当代价 ──────
   根因（本次开发需求）：renderIxPanel() 每次重绘都 box.innerHTML="" 之后重建整只窗，
   于是「并行多条会话 / 多轮同时各弹一张卡」时，后到的卡一进来重绘，前一张卡里用户
   已经打好的「其他（自定义回答）」与已勾选项就被静默清空 —— 用户看到的就是
   「弹出多个询问窗时，前一个询问窗的内容被清空重置」。
   口径（已与用户确认）：
     · 界面仍是一只窗、不做可叠多窗；重绘前把当前卡面抄进本模块内存，重绘后原样回填
       （含勾选态与「选项 / 手填互斥」的既有语义）；
     · 草稿活到该卡被提交 / 被撤（ixDrop / ixDropRun / ixReset）为止，**不落盘、不跨重启**；
     · 静默保留，不加提示、不加词条。
   键 = 卡 id + 题 id：题 id 在一条会话里可能重复（q1 / confirm），只有带上卡 id 才不串题。 */
let ixDraft = Object.create(null); /* { [卡id]: { [题id]: { text, checked } } } */
function ixDraftCardOf(cardId) {
  const k = String(cardId || "");
  if (!k) return null;
  if (!ixDraft[k]) ixDraft[k] = Object.create(null);
  return ixDraft[k];
}
/** 该卡草稿里这一题有没有「用户真的动过」的痕迹（空卡不入库，免得白占） */
function ixDraftAlive(qd) {
  return !!qd && (!!String(qd.text || "").length || (qd.checked && qd.checked.length > 0));
}
function ixDraftDropCard(cardId) {
  const k = String(cardId || "");
  if (k && ixDraft[k]) delete ixDraft[k];
}
/** 重绘前：把当前 DOM 上这一轮的选择 / 手填抄下来（按卡 id + 题 id 归位） */
function ixDraftSaveFromDom() {
  if (typeof document === "undefined" || !document.getElementById) return;
  const box = document.getElementById("ixPanel");
  if (!box || typeof box.querySelectorAll !== "function") return;
  for (const inp of box.querySelectorAll(".ix-custom")) {
    const card = inp.closest ? inp.closest(".ix-card") : null;
    if (!card || !card.id || card.id.slice(0, 7) !== "ixCard_") continue;
    const d = ixDraftCardOf(card.id.slice(7));
    if (!d) continue;
    const qid = String(inp.dataset && inp.dataset.qid ? inp.dataset.qid : "");
    if (!qid) continue;
    const qd = d[qid] || (d[qid] = { text: "", checked: [] });
    qd.text = String(inp.value || "");
    if (!ixDraftAlive(qd)) delete d[qid];
  }
  for (const inp of box.querySelectorAll(".ix-opt input")) {
    const card = inp.closest ? inp.closest(".ix-card") : null;
    if (!card || !card.id || card.id.slice(0, 7) !== "ixCard_") continue;
    const d = ixDraftCardOf(card.id.slice(7));
    if (!d) continue;
    const qid = String(inp.dataset && inp.dataset.qid ? inp.dataset.qid : "");
    if (!qid) continue;
    const qd = d[qid] || (d[qid] = { text: "", checked: [] });
    const i = qd.checked.indexOf(String(inp.value));
    if (inp.checked) {
      if (i < 0) qd.checked.push(String(inp.value));
    } else if (i >= 0) qd.checked.splice(i, 1);
    if (!ixDraftAlive(qd)) delete d[qid];
  }
  /* 抄完把「选项 / 手填互斥」这条既有不变式在草稿层面收口：两者同时留值 = 提交时自相矛盾
     （ixAnswerQuestion 的手填优先会让勾选白勾）。只在草稿里落一条，不碰面板显示 ——
     真实操作路径下本来就是互斥的（onCustomInput / 选项 change），这里收的是
     「历史草稿 + 本轮新操作」叠加出来的那种混合态。 */
  for (const cardId in ixDraft) {
    const dc = ixDraft[cardId];
    if (!dc) continue;
    for (const qid in dc) {
      const qd = dc[qid];
      if (qd && String(qd.text || "").length && qd.checked && qd.checked.length) qd.checked.length = 0;
    }
  }
}
/* ── 焦点 / 光标位置：重绘会把正在打字的输入框整个换掉，保住位置才叫「没打扰」 ──
   只认「光标本来就在询问窗里」这一种；抄的是卡 id + 题 id + 选择区间，回来时按键找回。 */
let ixFocusMemo = null;
function ixFocusSaveFromDom() {
  ixFocusMemo = null;
  if (typeof document === "undefined" || !document.getElementById) return;
  const ac = document.activeElement;
  if (!ac || typeof ac.closest !== "function") return;
  const card = ac.closest(".ix-card");
  if (!card || !card.id || card.id.slice(0, 7) !== "ixCard_") return;
  const cls = String(ac.className || "");
  const which = cls.indexOf("ix-custom") >= 0 ? "custom" : "opt";
  const qid = String(ac.dataset && ac.dataset.qid ? ac.dataset.qid : "");
  if (!qid) return;
  let start = null;
  let end = null;
  try {
    if (typeof ac.selectionStart === "number") {
      start = ac.selectionStart;
      end = ac.selectionEnd;
    }
  } catch (_) {}
  ixFocusMemo = { card: card.id.slice(7), qid, which, value: String(ac.value || ""), start, end };
}
function ixFocusRestoreToDom() {
  const m = ixFocusMemo;
  ixFocusMemo = null;
  if (!m || typeof document === "undefined" || !document.getElementById) return;
  const box = document.getElementById("ixPanel");
  if (!box || typeof box.querySelectorAll !== "function") return;
  const sel = m.which === "custom" ? ".ix-custom" : ".ix-opt input";
  for (const inp of box.querySelectorAll(sel)) {
    const card = inp.closest ? inp.closest(".ix-card") : null;
    if (!card || card.id.slice(7) !== m.card) continue;
    if (String(inp.dataset && inp.dataset.qid ? inp.dataset.qid : "") !== m.qid) continue;
    if (m.which === "custom" && String(inp.value || "") !== m.value) continue;
    try {
      inp.focus({ preventScroll: true });
    } catch (_) {
      try {
        inp.focus();
      } catch (_) {}
    }
    try {
      if (m.start != null && typeof inp.setSelectionRange === "function")
        inp.setSelectionRange(m.start, m.end == null ? m.start : m.end);
    } catch (_) {}
    return;
  }
}

/* ── 询问卡正文：一句话题面 + 「📋 总结」区（本次开发需求）──────────────────
   模型侧 ask_user_question 的 schema 只有 id / question / header / options /
   multi_select 五项（没有 summary 那一格，detail 在本链路上也永远为空），长文本
   只能落在 question 里。拷问 / 询问流程的**收尾确认卡**正是把整份共识塞进
   question：这里原来走 textContent、`.ix-q` 又没有 pre-wrap —— 多行共识被 HTML
   折成一整坨，用户看到的就是「最后的总结询问过于杂乱」。
   现在按确认过的口径切成两块：
     · 首行 = 一句话题面（.ix-q，大字、纯文本：保住「要你确认什么」第一眼可见）；
     · 其余 = 总结区（.ix-summary：小标题「📋 总结」+ 渲染后的 Markdown +
       限高内滚 + 「复制总结 Markdown」），一律启用、不设长度门槛；
   没有其余内容 ≠ 有总结：那时不出现总结区（绝不把题面再抄一遍）。
   渲染一律走全站唯一入口 renderMarkdown（GFM 表格 / 公式 / 链接安全），拿不到它
   或它抛错时回落成转义后的纯文本 —— 卡片宁可朴素，也不能白屏或被执行注入。 */
function ixSummarySplit(text) {
  const raw = String(text == null ? "" : text).replace(/\r\n?/g, "\n").trim();
  if (!raw) return { title: "", body: "" };
  const cut = raw.indexOf("\n");
  if (cut < 0) return { title: raw, body: "" };
  return { title: raw.slice(0, cut).trim(), body: raw.slice(cut + 1).trim() };
}
/* 选项文本的行内 Markdown（只做行内子集：`code` / **粗体** / *斜体*）。
   模型常把推荐项写成 **xxx（推荐）**、把标识符包进反引号，不渲染就是满屏星号
   （「最后的总结询问过于杂乱」的一半来源）；块级结构一概不认 —— 选项是单行标签，
   不是文档。先转义再替换，与 renderMarkdown 同一条安全纪律：HTML 标签进不来，
   星号与反引号照旧是普通字符。 */
function ixEsc(text) {
  /* 与 app.js 的 escapeHtml 同一口径（它就是全站唯一实现）；被单独抠出来跑等边角
     拿不到它时，就地做同一份转义 —— 绝不返回未转义的原文。 */
  if (typeof escapeHtml === "function") return escapeHtml(text);
  return String(text == null ? "" : text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
function ixInlineMd(text) {
  const s = String(text == null ? "" : text);
  return ixEsc(s)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    /* 斜体只认「星号紧贴非空白内容」的写法：`2 * 3 * 4` 这类算式不当斜体 */
    .replace(/(^|[^*])\*([^\s*][^*\n]*?)\*/g, "$1<em>$2</em>");
}
/* 一段 Markdown 的 HTML（限高与内滚交给 CSS 的 .ix-md-block） */
function ixMdHtml(text) {
  const s = String(text == null ? "" : text);
  try {
    if (typeof renderMarkdown === "function") return renderMarkdown(s);
  } catch (e) {
    try {
      console.error("询问卡 Markdown 渲染失败", e);
    } catch (_) {}
  }
  return "<pre>" + ixEsc(s) + "</pre>";
}
function ixMdBlock(text, cls) {
  const md = document.createElement("div");
  md.className = "md ix-md-block" + (cls ? " " + cls : "");
  md.innerHTML = ixMdHtml(text);
  return md;
}
/* 写剪贴板：走全渲染层唯一出口（renderer/app-clipboard.js 的三级链路：
   ① navigator.clipboard.writeText → ② preload 桥 → ③ execCommand 兜底）。
   原来这里「失败就只当没复制、不报错」—— 用户点一下没有任何反馈，等于静默丢东西；
   现在失败也弹准确原因（与全仓复制按钮同一口径）。 */
function ixCopyText(txt, okMsg) {
  const s = String(txt == null ? "" : txt);
  const done = () => {
    try {
      if (typeof toast === "function") toast(okMsg, "ok");
    } catch (_) {}
  };
  const fail = (r) => {
    try {
      if (typeof toast === "function") toast(appClipboardFailureText(r || {}), "err");
    } catch (_) {}
  };
  try {
    if (typeof appClipboardWrite === "function") appClipboardWrite(s).then((r) => (r && r.ok ? done() : fail(r)), fail);
    else if (typeof dshClipboardWrite === "function") dshClipboardWrite(s).then((r) => (r && r.ok ? done() : fail(r)), fail);
  } catch (_) {}
}
/* 总结区：小标题 + 「复制总结 Markdown」+ 渲染后的正文。复制取**渲染前的源码**
   （用户要的是能贴去别处的 Markdown，不是富文本）。 */
function ixSummaryBlock(bodyText) {  const wrap = document.createElement("div");
  wrap.className = "ix-summary";
  const head = document.createElement("div");
  head.className = "ix-summary-head";
  const title = document.createElement("span");
  title.className = "ix-summary-title";
  title.textContent = I18n.t("📋 总结");
  head.appendChild(title);
  const copy = document.createElement("button");
  copy.type = "button";
  copy.className = "mini ix-summary-copy";
  copy.textContent = I18n.t("复制总结 Markdown");
  copy.title = I18n.t("把这一段总结的 Markdown 原文（渲染前的源码）复制到剪贴板");
  copy.onclick = () => ixCopyText(bodyText, I18n.t("已复制总结 Markdown"));
  head.appendChild(copy);
  wrap.appendChild(head);
  wrap.appendChild(ixMdBlock(bodyText, "ix-summary-md"));
  return wrap;
}
/* 回填一题的草稿（见上面 ixDraft 段）：先恢复勾选，再按「选项 / 手填互斥」还原手填。
   顺序不能反 —— 与用户手填时同一条规则（onCustomInput 会撤掉已勾选项），
   否则「回填了文字却还留着勾选」这一对矛盾会在提交时打架。
   勾选按 value 对号：同一个 label 出现两次时浏览器本来就只认其中一个，这里一视同仁。 */
function ixRestoreQuestionDraft(card, q, custom, optInputs, onCustomInput) {
  const d = ixDraftCardOf(card.id.slice(7));
  const qd = d ? d[String(q.id)] : null;
  if (!qd) return;
  const picked = qd.checked || [];
  for (let i = 0; i < optInputs.length; i++) {
    const inp = optInputs[i];
    inp.checked = picked.indexOf(String(inp.value)) >= 0;
  }
  const text = String(qd.text || "");
  if (text) {
    custom.value = text;
    if (typeof onCustomInput === "function") onCustomInput();
  } else {
    /* 草稿里没留手填（或已被选项互相清掉）→ 一并清空，保证「面板显示的就是会提交的」 */
    custom.value = "";
  }
}

/* ── 题面渲染：提问卡与浏览器求助卡**共用同一份**（本次需求）──────────────────
   一段 questions[] → 卡片上的题面 / 选项行 / 自定义回答输入框。
   两族卡片的差别只剩卡片头部那几行上下文（求助卡多标题 / 当前 URL / 页面截图），
   题面这一层完全同源 —— 口径改一处两族一起变，不会再长出一条求助卡专属分支。
   radio 的 name 是整个 document 的互斥域：原来只用 "ix_" + q.id，两条并行运行的题 id
   常常都是 q1 / confirm —— B 卡一选就把 A 卡的选中取消，A 卡提交时 inp.checked 全 false
   → selected 空 → 模型收到空答案，表现正是「任何选项都不起作用」。
   分组键必须是「卡片 id + 卡内题序」。 */
function ixRenderQuestions(card, it, questions) {
  if (!card) return;
  const d = (it && it.data) || {};
  const qs = Array.isArray(questions) ? questions : [];
  const ixGroup = "ix_" + String(d.id || "card") + "_";
  let ixQi = 0;
  for (const q of qs) {
    if (!q || typeof q !== "object") continue;
    const qGroup = ixGroup + ixQi++;
    /* 题面首行 = 一句话问题，其余 = 总结区（见 ixSummarySplit 上方那一段）：
       拷问 / 询问流程的收尾确认卡把整份共识写在 question 里，切出来交给
       renderMarkdown 渲染，才不会挤成一坨。 */
    const qParts = ixSummarySplit(q.question);
    const qt = document.createElement("div");
    qt.className = "ix-q";
    qt.textContent = (q.header ? q.header + " · " : "") + qParts.title;
    card.appendChild(qt);
    if (qParts.body) card.appendChild(ixSummaryBlock(qParts.body));
    if (q.detail) {
      const det = document.createElement("div");
      det.className = "ix-detail";
      det.textContent = q.detail;
      card.appendChild(det);
    }
    const opts = Array.isArray(q.options) ? q.options : [];
    /* 这一题能不能多选：显式 multi_select 真源 + 文本兜底（见 ixMultiOf）。
       单选（radio）与多选（checkbox）全押这一个判据上 —— 别再各处各读一次字段。 */
    const multi = ixMultiOf(q);
    /* 手填与选项互斥要用到本题全部选项输入框 */
    const optInputs = [];
    if (opts.length) {
      const ol = document.createElement("div");
      ol.className = "ix-opts";
      /* 多选是**显式**告示：选项换成勾选框时，题面里给一行小字说明
         （单选卡不加，免得每张卡都多一行噪音）。 */
      if (multi) {
        const hint = document.createElement("div");
        hint.className = "ix-opt-multi";
        hint.textContent = I18n.t("☑ 可多选：这一题能同时勾选多项");
        ol.appendChild(hint);
      }
      for (const o of opts) {
        const label = String((o && o.label) || "").trim();
        if (!label) continue;
        const lab = document.createElement("label");
        lab.className = "ix-opt";
        const cb = document.createElement("input");
        cb.type = multi ? "checkbox" : "radio";
        cb.name = qGroup;
        cb.value = label;
        cb.dataset.qid = q.id;
        /* 选项做成「勾选框 + 两行文字列」：第二行显示 description（一句话理由）。
           原来理由只挂在 title 上，鼠标不悬停就看不到 —— 需求拷问（grill-me）
           整轮的推荐依据全指望这一句，看不到等于没问。 */
        const txt = document.createElement("span");
        txt.className = "ix-opt-label";
        /* 行内 Markdown 子集：模型写 `**xxx（推荐）**` / 反引号标识符时不外露星号 */
        txt.innerHTML = ixInlineMd(label);
        const desc = String((o && o.description) || "").trim();
        if (desc) {
          const sp = document.createElement("span");
          sp.className = "ix-opt-desc";
          sp.innerHTML = ixInlineMd(desc);
          txt.appendChild(sp);
          lab.title = desc;
        }
        lab.appendChild(cb);
        lab.appendChild(txt);
        ol.appendChild(lab);
        optInputs.push(cb);
      }
      card.appendChild(ol);
    }
    const custom = document.createElement("input");
    custom.type = "text";
    custom.className = "ix-custom";
    custom.placeholder = I18n.t("其他（自定义回答，选填）");
    custom.dataset.qid = q.id;
    /* 手填与选项互斥：这一格是「其他（自定义回答）」而不是补充说明，
       两边同时留值会让提交带着「别的选项」一起走（模型因此不认手填值）。
       开始手填就撤掉已勾选项；改点选项就清掉手填文字，最终只留一种意图。
       重绘后的回填也走同一条规则（见下面 ixRestoreQuestionDraft）：
       回填写了字，就与「撤掉已勾选项」等价 —— 否则填的字与选中的项会在提交时打架。 */
    const onCustomInput = () => {
      if (!custom.value.trim()) return;
      for (const c of optInputs) c.checked = false;
    };
    custom.addEventListener("input", onCustomInput);
    for (const c of optInputs) {
      c.addEventListener("change", () => {
        if (c.checked) custom.value = "";
      });
    }
    card.appendChild(custom);
    /* 回填这一题上次（上一次重绘前）填的内容：并行多条会话 / 多轮同时各弹一张卡时，
       后到的卡一进来就会重绘整窗，前一张卡里已经打好的字与已勾选项不许被冲掉。 */
    ixRestoreQuestionDraft(card, q, custom, optInputs, onCustomInput);
  }
}

/* ── 危险动作确认卡的常驻可见态：卡还在 = 模型还在等（本次需求）──────────────
   等待口径改成**永久等待、不超时**之后，用户最需要知道的一件事就是「它还在等，
   不是我点了没反应」。这一块给每张确认卡挂一行「模型正在等你回应 · 已等 N 秒」，
   按卡 id 记账，1 秒刷一次（只改这一行的文字，不重绘整只面板）。
   求助卡（kind:'help'）改成与询问模式同一张卡之后不再有这一行（询问卡没有），
   所以这里的调用方只剩确认卡（见 renderIxPanel 的 browser-help 分支）。 */
const _ixWaitTimers = new Map();
function ixWaitStop(id) {
  const k = String(id || "");
  const t = _ixWaitTimers.get(k);
  if (t) clearInterval(t);
  _ixWaitTimers.delete(k);
}
function ixWaitStopAll() {
  for (const t of _ixWaitTimers.values()) clearInterval(t);
  _ixWaitTimers.clear();
}
function ixWaitStart(id, el, sig) {
  const k = String(id || "");
  if (!el) return;
  ixWaitStop(k);
  const t0 = Number(sig) || Date.now();
  const secs = () => Math.max(0, Math.round((Date.now() - t0) / 1000));
  const paint = () => {
    el.textContent = I18n.t("⏳ 模型正在等你的回应 · 已等 {n} 秒（不会超时自动跳过）", {
      n: secs(),
    });
  };
  paint();
  _ixWaitTimers.set(
    k,
    setInterval(() => {
      /* 卡被撤了 / 面板被整只重画（元素已脱离文档，新的一行自己会重新起表）→ 收掉 */
      if (!el.isConnected) return ixWaitStop(k);
      paint();
    }, 1000),
  );
}

/* 卡片上补一行说明（幂等：同一张卡只留一行） */
function ixCardNote(card, text) {
  if (!card) return;
  const old = card.querySelector(".ix-detail.ix-auto-note");
  if (old) old.remove();
  const n = document.createElement("div");
  n.className = "ix-detail ix-auto-note";
  n.style.fontFamily = "inherit";
  n.textContent = String(text || "");
  card.appendChild(n);
}

/* ── 登录 / 验证码求助卡：自动切真窗口（本次需求 · 拷问共识）──────────────
   为什么需要它：会话自动拉起的那只浏览器是**无窗口（headless）**跑的 —— 右栏实况
   里能看画面，但「登录 / 验证码要你亲自看一眼并输入」这件事在无窗口那只上做不到
   （CDP 里没有窗口可显形）。所以登录类求助卡一到，就把那只**温和关掉、重开一只带
   窗口的**并摆到眼前（同一用户目录 + 当前 URL 带回，登录态与页面填了一半的内容不
   丢）。接管由网关在这一问开始时给（见 gateway.mjs 的 help 分支），用户答完那一问即
   自动交还 —— 卡上没有按钮，所以这里只管窗口形态，不碰接管态。
   前提（缺一不做，只给说明 + 让用户去右栏实况区点那枚「用真窗口打开」小键）：
     · 那只真的没窗口（status.headless）；
     · 没有别的会话正驱动它（driver 为空或就是本条会话）；
     · 用户已经亲手把它收回右栏过一次 → 不再自动往外切，尊重他的选择。
   每张卡只自动尝试一次，避免反复「关掉重开」。 */
const _ixAutoWinTried = new Set();
async function ixMaybeAutoRealWindow(it, card) {
  const d = (it && it.data) || {};
  if (!d.id || d.kind !== "help" || d.helpKind !== "login") return;
  if (_ixAutoWinTried.has(String(d.id))) return;
  const BA = (() => {
    try {
      return window.BrowserAct || null;
    } catch (_) {
      return null;
    }
  })();
  if (!BA || typeof BA.realWindow !== "function" || typeof BA.browser !== "function") return;
  _ixAutoWinTried.add(String(d.id));
  let st = null;
  try {
    st = await BA.browser("status");
  } catch (_) {
    st = null;
  }
  /* 本次需求：这一条链上**每一处早退都要留下说法**（「弹到眼前或明确说清」）。
     从前有三处直接 return，用户看到的就是「它求助于我，却什么窗口都没出现」。 */
  if (!st || st.ok === false) {
    ixCardNote(
      card,
      I18n.t("没能确认浏览器状态，自动切真窗口这一步跳过了：可以在右栏实况里操作，或点「用真窗口打开」。"),
    );
    return;
  }
  const sid = String(d.sessionId || "");
  const driver = String(st.driver || "");
  if (driver && sid && driver !== sid) {
    ixCardNote(
      card,
      I18n.t("浏览器此刻由另一条会话驱动，没有抢过来：点「用真窗口打开」可以把这只换成带窗口的。"),
    );
    return;
  }
  if (BA.userChoice && BA.sessionId && BA.userChoice.get(BA.sessionId) === false) {
    ixCardNote(
      card,
      I18n.t("你此前把浏览器收回右栏过，这次不自动往外弹窗口：要真窗口点「用真窗口打开」。"),
    );
    return;
  }
  if (!st.running) {
    ixCardNote(
      card,
      I18n.t("浏览器没在跑，没有窗口可弹：让会话先用浏览器，或在右栏实况里操作。"),
    );
    return;
  }
  /* 无窗口那只（headless）与「已经是带窗口、只是被移出屏外」（parked）走同一条路：
     都要把它变成一只看得见、摆在眼前的窗口。后者从前被静默跳过 —— 而那正是
     「求助了却没弹窗」最常见的现场（用户先前点过「用真窗口打开」，随后被收回右栏）。 */
  if (!st.headless && !st.parked) return; /* 已经有真窗口摆在屏幕上：没什么可切的 */
  const ok = await BA.realWindow(true, sid);
  if (!ok)
    ixCardNote(
      card,
      I18n.t("自动切真窗口没成功：可以在右栏实况里操作，或再点一次「用真窗口打开」。"),
    );
}

function renderIxPanel() {
  /* 每次重绘先做一次孤儿清理（网关没发撤卡帧时的本地兜底）：提问 / 审批卡片
     与宿主确认框一起扫 —— 只有确认框、没有卡片时本函数也会被 ixReset 带进来 */
  ixPruneAllInteraction();
  /* 重绘 = 整窗重建（下面 box.innerHTML = ""）：先把用户已经填的抄下来，
     重建完再回填，否则后到的卡进来一次就把前一张卡的内容冲干净（见 ixDraft 段） */
  ixDraftSaveFromDom();
  ixFocusSaveFromDom();
  const items = (S.activeIx && S.activeIx.items) || [];
  /* 询问窗来了新的待回应项 → 内置 TTS 只报固定一句「有新的询问等你回应」，不念题面
     （见 renderer/app-tts.js 的 onAsk；题面在卡片 / 任务栏通知里看）。只按「待回应条数变多」
     触发：重绘 / 收口 / 撤卡都不重复开口。 */
  try {
    const pending = items.filter((x) => !x.ended);
    if (
      pending.length > (renderIxPanel._ttsSeenN || 0) &&
      window.MTNodeTts &&
      window.MTNodeTts.onAsk
    )
      window.MTNodeTts.onAsk();
    renderIxPanel._ttsSeenN = pending.length;
  } catch (_) {}
  let box = $("#ixPanel");
  if (!items.length) {
    if (box) box.remove();
    ixWaitStopAll();
    ixFreshCard = false;
    ixFreshPulse = false;
    return;
  }
  if (!box) {
    box = document.createElement("div");
    box.id = "ixPanel";
    document.body.appendChild(box);
  }
  box.innerHTML = "";
  const head = document.createElement("div");
  head.className = "ix-head";
  const headTxt = document.createElement("span");
  headTxt.className = "ix-head-txt";
  /* 头部计数只数「还在等回应的」：转成「这一轮已经结束」态的卡片（见 ixEndRound）
     不再等任何人，把它们算进「模型等待你的回应」就是一句假话。它们仍留在窗里
     （说明 + 重发键），所以额外带一句「已收口 N 项」交代它们的存在。 */
  const ixPendingN = items.filter((x) => !x.ended).length;
  const ixEndedN = items.length - ixPendingN;
  headTxt.textContent =
    I18n.t("🐋 模型等待你的回应（") +
    ixPendingN +
    I18n.t(" 项）") +
    (ixEndedN ? I18n.t(" · 已收口 ") + ixEndedN + I18n.t(" 项") : "");
  head.appendChild(headTxt);
  /* 头部总出口：一次性中断所有在途询问（逐轮发 abort + 停轮） */
  const abortAll = document.createElement("button");
  abortAll.className = "mini danger ix-abort ix-abort-all";
  abortAll.textContent = I18n.t("全部中断");
  abortAll.title = I18n.t("中断所有在途运行并撤掉它们的全部询问卡片");
  abortAll.onclick = () => ixAbortAllRuns();
  head.appendChild(abortAll);
  box.appendChild(head);
  /* 头部是这只窗的拖动条，必须钉在窗顶：卡片一律进这只内容滚动容器（.ix-body），
     滚动只发生在它身上 —— 以前滚动条挂在 #ixPanel 自己身上，问题 / 总结一长，
     往下滚就把拖动条一起滚出视野（本次开发需求：「拖动条不应跟着下方下拉」）。
     容器与头部之间不留缝（零缝 + 一条 1px 分隔线，见 css/dsh.css 的 .ix-head /
     .ix-body），多张卡片之间仍保留原来的 6px。 */
  const body = document.createElement("div");
  body.className = "ix-body";
  box.appendChild(body);
  for (const it of items) {
    const card = document.createElement("div");
    card.className = "ix-card";
    card.id = "ixCard_" + it.data.id;
    /* 来源行放卡片最顶：多条运行并行时先回答「这是谁在问」，点一下跳回去 */
    if (it.src && it.src.label) {
      const s = document.createElement("div");
      s.className = "ix-src";
      s.textContent = I18n.t("来自：") + it.src.label;
      if (it.src.hint) s.title = it.src.hint;
      s.onclick = () => ixSrcJump(it.src);
      card.appendChild(s);
    }
    /* 「这一轮已经结束」态（提问卡 / 审批卡，见 ixEndRound / ixEndCardOnStale）：
       只留说明 + 一枚把回答当新消息发出去的出口，正常的提交 / 稍后 / 中断键一律不下发
       —— 它们的回执注定撞 stale，留着就是「点了就报错」。 */
    if (it.ended) {
      ixRenderEndedCard(card, it);
      body.appendChild(card);
      continue;
    }
    if (it.kind === "browser-help" && ixIsHelpCard(it)) {
      /* ── 求助卡：**就是询问模式那张卡**（本次需求 · 用户已确认）──────────────
         题面 / 选项 / 自定义回答 / 「回答」键与提问卡完全同一套（共用 ixRenderQuestions），
         求助卡只多带三样浏览器上下文：kind 的标题一行、当时那个页面的 URL 一行、
         页面截图缩略图（仍可点开大图）。浏览器专属的那几枚按钮（接管、真窗口、处理完、撤卡）
         与专属可见态（已等 N 秒常驻行、60 秒无进展提示）一律下架：卡上只剩
         「回答 / 稍后 / 中断」。
         真窗口与接管去了别处：接管 = 登录类求助自动进入、答完由网关自动交还；
         真窗口 = 右栏浏览器实况区那枚「用真窗口打开 / 收回」小键（app-browser.js）。 */
      const d = it.data || {};
      card.classList.add("ix-browser-help");
      /* 提醒：这张卡可能在用户没看这一条会话时到达 —— 弹一枚提示让他知道
         「有张浏览器卡在等他」（保留：多会话并行时它是「谁在问、去哪看现场」的指引）。 */
      try {
        if (typeof toast === "function")
          toast(I18n.t("会话在浏览器上需要你帮忙（点「浏览器活动」右边栏查看）"), "warn");
      } catch (_) {}
      const t1 = document.createElement("div");
      t1.className = "ix-title";
      t1.textContent = "🌐 " + String(d.title || I18n.t("浏览器需要你帮忙"));
      card.appendChild(t1);
      /* 求助正文（模型写的，常带步骤 / 列表）也走同一套 Markdown 渲染：
         .ix-help-msg 只当外壳（浅底 + 左侧竖条），块级排版交给里面的 .md ——
         它自己那句 white-space: pre-wrap 会盖掉 .md 的 normal，所以正文放里层。 */
      if (String(d.message || "").trim()) {
        const m = document.createElement("div");
        m.className = "ix-help-msg";
        m.appendChild(ixMdBlock(String(d.message || ""), "ix-help-md"));
        card.appendChild(m);
      }
      if (d.url) {
        const u = document.createElement("div");
        u.className = "ix-detail";
        u.textContent = String(d.url);
        card.appendChild(u);
      }
      if (d.screenshotPath) {
        const wrap = document.createElement("div");
        wrap.className = "ix-shot";
        const img = document.createElement("img");
        img.src = inlineImgSrcOf(d.screenshotPath);
        img.title = I18n.t("点一下看大图");
        img.onclick = () => {
          if (typeof openImgLb === "function") openImgLb(d.screenshotPath);
        };
        wrap.appendChild(img);
        card.appendChild(wrap);
      }
      if (d.note) {
        const n = document.createElement("div");
        n.className = "ix-detail";
        n.textContent = String(d.note);
        card.appendChild(n);
      }
      /* 题面：与询问卡同一份渲染器（收卡时已由 ixHelpQuestionsOf 归一） */
      ixRenderQuestions(card, it, d.questions || []);
      const row = document.createElement("div");
      row.className = "ix-btns";
      const submit = document.createElement("button");
      submit.className = "mini primary";
      submit.textContent = I18n.t("回答");
      submit.onclick = () => ixAnswerQuestion(it);
      row.appendChild(submit);
      row.appendChild(ixLaterButton(it));
      row.appendChild(ixAbortButton(it));
      card.appendChild(row);
      /* 登录 / 验证码类：那只没窗口就自动切真窗口（见 ixMaybeAutoRealWindow） */
      void ixMaybeAutoRealWindow(it, card);
    } else if (it.kind === "browser-help") {
      /* ── 危险动作确认卡（kind:'confirm'）：本次**不改**（用户已确认）────────
         它是一次性闸门（允许这一次 / 拒绝），语义与提问不同：卡面照旧、轮末照旧当场
         撤卡（见 ixEndRound）、「模型正在等你的回应 · 已等 N 秒」常驻行照旧。 */
      const d = it.data || {};
      card.classList.add("ix-browser-help");
      /* 常驻等待行：卡还在 = 模型还在等你（永久等待之后，这是「不是它卡死了」的可见凭据）。
         它排在所有按钮之后、由本块末尾启动；每张卡只留一行。 */
      const waitEl = document.createElement("div");
      waitEl.className = "ix-detail ix-wait-line";
      waitEl.style.fontFamily = "inherit";
      card.appendChild(waitEl);
      /* 提醒：这张卡可能在用户没看这一条会话时到达 —— 弹一枚提示让他知道
         「有张浏览器卡在等他」，点提示直接跳到会话右边栏「浏览器活动」（不抢焦点、
         不自动切会话：用户可能正在别的会话里打字）。 */
      try {
        if (typeof toast === "function")
          toast(I18n.t("浏览器操作需要你确认（点「浏览器活动」右边栏查看）"), "warn");
      } catch (_) {}
      const t1 = document.createElement("div");
      t1.className = "ix-title";
      t1.textContent = "⚠ " + String(d.title || I18n.t("浏览器操作需要你确认"));
      card.appendChild(t1);
      if (d.url) {
        const u = document.createElement("div");
        u.className = "ix-detail";
        u.textContent = String(d.url);
        card.appendChild(u);
      }
      if (String(d.message || "").trim()) {
        const m = document.createElement("div");
        m.className = "ix-help-msg";
        m.appendChild(ixMdBlock(String(d.message || ""), "ix-help-md"));
        card.appendChild(m);
      }
      if (d.note) {
        const n = document.createElement("div");
        n.className = "ix-detail";
        n.textContent = String(d.note);
        card.appendChild(n);
      }
      if (d.screenshotPath) {
        const wrap = document.createElement("div");
        wrap.className = "ix-shot";
        const img = document.createElement("img");
        img.src = inlineImgSrcOf(d.screenshotPath);
        img.title = I18n.t("点一下看大图");
        img.onclick = () => {
          if (typeof openImgLb === "function") openImgLb(d.screenshotPath);
        };
        wrap.appendChild(img);
        card.appendChild(wrap);
      }
      const row = document.createElement("div");
      row.className = "ix-btns";
      const allow = document.createElement("button");
      allow.className = "mini primary";
      allow.textContent = I18n.t("允许这一次");
      allow.onclick = () => ixAnswerBrowser(it, "allowed-once");
      const deny = document.createElement("button");
      deny.className = "mini danger";
      deny.textContent = I18n.t("拒绝");
      deny.onclick = () => ixAnswerBrowser(it, "rejected");
      row.appendChild(allow);
      row.appendChild(deny);
      row.appendChild(ixLaterButton(it));
      row.appendChild(ixAbortButton(it));
      card.appendChild(row);
      ixWaitStart(d.id, waitEl, Number(it.at) || Date.now());
    } else if (it.kind === "approval") {
      const d = it.data;
      /* 沙箱升权（沙箱拒绝了这次访问）单独成卡：标题点明是「沙箱放行」，正文给出
         目标模式与模型写的理由，多一个「本会话后续都放行」出口 —— 需求原话就是
         「问这次是否放行 + 是否本会话后续都放行」。其它工具许可审批维持原样。 */
      const sb = dshSandboxAskInfo(d);
      const t1 = document.createElement("div");
      t1.className = "ix-title";
      t1.textContent = sb
        ? I18n.t("🧱 沙箱放行 · ") + (d.toolName || I18n.t("工具"))
        : I18n.t("🔐 权限审批 · ") + (d.toolName || I18n.t("工具"));
      card.appendChild(t1);
      const detailText = sb
        ? (sb.mode ? I18n.t("沙箱拒绝了这次访问，请确认是否放行。目标权限：") + sb.mode + "\n" : "") +
          (sb.justification ? I18n.t("说明：") + sb.justification : "")
        : String(d.reason || "");
      if (detailText) {
        /* 审批说明 / 模型写的理由与提问卡同一套 Markdown 渲染（同样限高内滚）：
           多行说明（目标权限 + 说明）不再挤成一行，长理由也不会把按钮挤出屏幕。
           沙箱那句固定的操作提示（下面 note）是我们自己的短文案，保持原样式。 */
        card.appendChild(ixMdBlock(detailText, "ix-approval-md"));
      }
      if (sb) {
        const note = document.createElement("div");
        note.className = "ix-detail";
        note.textContent = I18n.t(
          "「允许一次」仅这次的调用有效；「本会话后续都放行」记住后，本会话里同类沙箱放行不再询问；「拒绝」则阻止本次调用。",
        );
        card.appendChild(note);
      }
      const row = document.createElement("div");
      row.className = "ix-btns";
      const allow = document.createElement("button");
      allow.className = sb ? "mini" : "mini primary";
      allow.textContent = I18n.t("允许一次");
      allow.onclick = () => ixAnswerApproval(it, "allowed-once");
      const deny = document.createElement("button");
      deny.className = "mini danger";
      deny.textContent = I18n.t("拒绝");
      deny.onclick = () => ixAnswerApproval(it, "rejected");
      row.appendChild(allow);
      if (sb) {
        const sess = document.createElement("button");
        sess.className = "mini primary";
        sess.textContent = I18n.t("本会话后续都放行");
        sess.onclick = () => {
          if (!ixMarkFirstSend(it)) return;
          dshApproveSandboxSession(it);
          ixDrop(d.id);
        };
        row.appendChild(sess);
      }
      row.appendChild(deny);
      row.appendChild(ixLaterButton(it));
      row.appendChild(ixAbortButton(it));
      card.appendChild(row);
    } else {
      /* 询问卡（提问）：题面与求助卡**同一份**渲染器（见 ixRenderQuestions），
         按钮行是询问模式那三枚（回答 / 稍后 / 中断）。 */
      ixRenderQuestions(card, it, (it.data && it.data.questions) || []);
      const row = document.createElement("div");
      row.className = "ix-btns";
      const submit = document.createElement("button");
      submit.className = "mini primary";
      submit.textContent = I18n.t("回答");
      submit.onclick = () => ixAnswerQuestion(it);
      row.appendChild(submit);
      row.appendChild(ixLaterButton(it));
      row.appendChild(ixAbortButton(it));
      card.appendChild(row);
    }
    body.appendChild(card);
  }
  /* 每次重绘都把「记住的位置 / 底部收起态」恢复一次：面板是重绘式渲染，
     位置只挂在样式上，不补这一下拖动过的窗会跳回默认的底部居中。 */
  ixMakeDraggable(box);
  ixRestorePos(box);
  /* 刚收进一张新卡 → 再露一次：取消收起态 + 夹回视口（+ 头部闪两下）。
     ixRestorePos 只会「照记忆还原」，收起态会被原样还回来，所以必须排在它后面。 */
  if (ixFreshCard) {
    const pulse = ixFreshPulse;
    ixFreshCard = false;
    ixFreshPulse = false;
    ixRevealNewCard(box, pulse);
  }
  /* 重绘收尾：把「本来在打字」的光标放回原处（按卡 id + 题 id 找回，值不吻合就不硬塞） */
  ixFocusRestoreToDom();
}

/* ── 主题(industrial = 默认 MTNode, dsh = DSH, endfield = 终末地, light = 亮色) ──
   四档主题共用同一套皮肤（终末地那套：直角 / 45° 切角 / 发丝线 / 等宽读数 / 呼吸），
   颜色真源在 css/theme-endfield.css 的 body.ef-skin 槽位里；四档都挂 ef-skin，
   各主题只在那份 CSS 的「一·二」里换回自己的强调色（青 / 蓝 / 信号黄）。
   亮色（light）：形状仍吃同一套皮肤，颜色由 css/theme-daylight.css 的令牌层整段重映射。
   验收闸门：node test/verify-theme-light-contrast.js。

   **THEMES 表与「挂 ef-skin / theme-* 类 + 注入 #themeStyle 强调色」这套 DOM 活都不在这里**：
   它们在 renderer/theme-boot.js（全仓唯一真源）—— 那份脚本是 <body> 的第一个子元素，
   首帧之前就把主题落定；以前这里要等 config:load 回来才调 applyTheme，开机头一秒是没挂
   皮肤的旧样式。本函数只负责「写配置 + 联动别的东西」，切换时照样立即换肤。 */
function applyTheme(name) {
  /* theme-boot.js 是 <body> 第一个子元素，正常一定已装载；万一没装载（单独引用本文件的页面）
     就退回一个能用的名字，别让换肤把后续写盘 / 联动全带崩。 */
  const theme = window.MTTheme ? window.MTTheme.apply(name) : (THEMES[name] ? name : "skeuo-dark");
  const isLight = window.MTTheme && window.MTTheme.isLight ? window.MTTheme.isLight(theme) : theme === "light";
  const skin = window.MTTheme && window.MTTheme.getSkin ? window.MTTheme.getSkin(theme) : "ef";
  S.config.theme = theme;
  /* DeepSeek 引导海报有深 / 亮两版：切主题时正在显示的那一张当场换掉，不留深色残留 */
  const poster = document.getElementById("dsKeyPoster");
  if (poster) poster.src = isLight ? "deepseek-guide-light.svg" : "deepseek-guide.svg";
  window.api.configSave(S.config).catch(() => {});
  try {
    window.dispatchEvent(new CustomEvent("mtnode:theme-change", { detail: { theme, isLight, skin } }));
  } catch (_) {}
  if (S.view === "agent") renderAgentSession();
}

/* dsh 任务节点判定：智能任务节点，或开启智能模式的文本处理节点 */
function isDshTask(n) {
  return !!(n && (n.kind === "agent_task" || (n.kind === "proc_text" && n.agent)));
}

function isAgentSuperPerm(n) {
  return !!(isDshTask(n) && n.agentPerm === "super");
}

function normalizeAgentPermOutside(v) {
  return v === "ask" || v === "direct" ? v : "";
}

/** 本节点本次运行应使用的 dsh permissionPreset */
function resolveNodePermissionPreset(node, d) {
  d = d || {};
  if (isAgentSuperPerm(node)) {
    return node.agentPermOutside === "ask"
      ? "mtnode-super-ask"
      : "danger-full-access";
  }
  return d.permissionPreset || "mtnode-unattended";
}

function normFsPath(p) {
  let s = String(p || "").trim().replace(/\//g, "\\");
  if (!s) return "";
  if (/^[a-zA-Z]:\\/.test(s)) s = s.charAt(0).toUpperCase() + s.slice(1);
  return s.replace(/\\+$/, "");
}

function pathUnderRoot(target, root) {
  const t = normFsPath(target).toLowerCase();
  const r = normFsPath(root).toLowerCase();
  if (!t || !r) return false;
  return t === r || t.startsWith(r + "\\");
}

function extractPathsFromText(text) {
  const s = String(text || "");
  const out = [];
  /* 盘符后的分隔符两种写法都认（`E:\…` 与 `E:/…`）：模型与工具入参里
     正斜杠写法很常见，只认反斜杠会把「本轮写根内的合法写入」漏判成写根外，
     专家于是拿不到自动放行（见 autoApproveRunWrite）。 */
  const re =
    /(?:[a-zA-Z]:[\\/]|\\\\[^\\\s"'<>|]+)[^\s"'<>|]*/g;
  let m;
  while ((m = re.exec(s))) {
    let p = m[0].replace(/[),.;]+$/, "");
    if (p.length >= 3) out.push(normFsPath(p));
  }
  return out;
}

function extractPathsFromToolArgs(args) {
  const out = [];
  if (args == null) return out;
  let obj = args;
  if (typeof args === "string") {
    const s = args.trim();
    try {
      if (s.startsWith("{") || s.startsWith("[")) obj = JSON.parse(s);
      else {
        out.push(...extractPathsFromText(s));
        return out;
      }
    } catch {
      out.push(...extractPathsFromText(s));
      return out;
    }
  }
  const walk = (v, key) => {
    if (v == null) return;
    if (typeof v === "string") {
      const k = String(key || "").toLowerCase();
      if (
        /path|file|dir|cwd|folder|workspace|target|src|dest|destination/.test(k) ||
        /^[a-zA-Z]:\\/.test(v) ||
        v.startsWith("\\\\")
      ) {
        out.push(...extractPathsFromText(v));
        if (/^[a-zA-Z]:\\|^\\\\/.test(v.trim())) out.push(normFsPath(v.trim()));
      }
      return;
    }
    if (Array.isArray(v)) {
      v.forEach((x, i) => walk(x, key || i));
      return;
    }
    if (typeof v === "object") {
      for (const [k, val] of Object.entries(v)) walk(val, k);
    }
  };
  walk(obj, "");
  return [...new Set(out.filter(Boolean))];
}

function agentPermSessionPaths(nodeId) {
  if (!S._agentPermSessionPaths) S._agentPermSessionPaths = {};
  if (!S._agentPermSessionPaths[nodeId]) S._agentPermSessionPaths[nodeId] = [];
  return S._agentPermSessionPaths[nodeId];
}

function pathAllowedByList(path, list) {
  const p = normFsPath(path);
  if (!p) return false;
  for (const root of list || []) {
    if (pathUnderRoot(p, root)) return true;
  }
  return false;
}

function pickOutsidePathRoot(paths, workspace) {
  const ws = normFsPath(workspace);
  for (const p of paths || []) {
    if (ws && pathUnderRoot(p, ws)) continue;
    return p;
  }
  return "";
}

function confirmAgentOutsideMode() {
  return new Promise((resolve) => {
    openOverlay(I18n.t("超级权限 · 外部路径策略"));
    overlayPersistent = true;
    const body = $("#ovBody");
    const foot = $("#ovFoot");
    body.innerHTML = "";
    const p = document.createElement("p");
    p.style.cssText = "margin:0 0 10px; line-height:1.7; font-size:13px";
    p.textContent = I18n.t(
      "已开启超级权限：Agent 可访问本机任意位置（用于辅助编程等高级任务）。首次请选择访问工作区以外路径时的策略：",
    );
    body.appendChild(p);
    const note = document.createElement("div");
    note.style.cssText = "color:var(--muted); font-size:12px; line-height:1.6";
    note.textContent = I18n.t(
      "「是否允许访问」：每次触及未授权的外部路径时弹窗确认（可拒绝 / 允许一次 / 始终允许该路径及子路径）。「直接访问」：不再询问。",
    );
    body.appendChild(note);
    foot.innerHTML = "";
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      closeOverlay();
      resolve(v);
    };
    const cancel = document.createElement("button");
    cancel.className = "mini";
    cancel.textContent = I18n.t("取消");
    cancel.onclick = () => finish(null);
    const ask = document.createElement("button");
    ask.className = "mini primary";
    ask.textContent = I18n.t("是否允许访问");
    ask.onclick = () => finish("ask");
    const direct = document.createElement("button");
    direct.className = "mini";
    direct.textContent = I18n.t("直接访问");
    direct.onclick = () => finish("direct");
    foot.appendChild(cancel);
    foot.appendChild(direct);
    foot.appendChild(ask);
  });
}

function confirmAgentOutsidePath(params) {
  params = params || {};
  return new Promise((resolve) => {
    openOverlay(I18n.t("允许访问外部路径？"));
    overlayPersistent = true;
    const body = $("#ovBody");
    const foot = $("#ovFoot");
    body.innerHTML = "";
    const p = document.createElement("p");
    p.style.cssText = "margin:0 0 10px; line-height:1.7; font-size:13px";
    p.textContent = I18n.t(
      "超级权限节点请求访问工作区以外的路径。请选择是否允许该路径及其子路径。",
    );
    body.appendChild(p);
    const detail = document.createElement("div");
    detail.style.cssText =
      "color:var(--muted); font-size:12px; margin-bottom:8px; white-space:pre-wrap; word-break:break-all";
    const path = String(params.path || "").trim();
    const tool = String(params.toolName || "").trim();
    const reason = String(params.reason || "").trim();
    detail.textContent =
      (path ? I18n.t("路径：") + path + "\n" : "") +
      (tool ? I18n.t("工具：") + tool + "\n" : "") +
      (reason && reason !== path ? I18n.t("说明：") + reason.slice(0, 600) : "");
    body.appendChild(detail);
    const note = document.createElement("div");
    note.style.cssText = "margin-top:6px; color:var(--orange2); font-size:11.5px";
    note.textContent = I18n.t(
      "「始终允许」写入本节点；「允许一次」仅本次运行有效；「拒绝」则阻止本次调用。",
    );
    body.appendChild(note);
    foot.innerHTML = "";
    let done = false;
    const finish = (outcome) => {
      if (done) return;
      done = true;
      closeOverlay();
      resolve(outcome);
    };
    const deny = document.createElement("button");
    deny.className = "mini danger";
    deny.textContent = I18n.t("拒绝");
    deny.onclick = () => finish("deny");
    const once = document.createElement("button");
    once.className = "mini";
    once.textContent = I18n.t("允许一次");
    once.onclick = () => finish("once");
    const always = document.createElement("button");
    always.className = "mini primary";
    always.textContent = I18n.t("始终允许");
    always.onclick = () => finish("always");
    foot.appendChild(deny);
    foot.appendChild(once);
    foot.appendChild(always);
  });
}

async function toggleAgentNodePerm(node) {
  if (!isDshTask(node)) return;
  if (node.agentPerm === "super") {
    pushHistory();
    node.agentPerm = "canvas";
    scheduleSave();
    renderCanvas();
    toast(I18n.t("已切换为画布权限（工作区沙箱）"), "ok");
    return;
  }
  let outside = normalizeAgentPermOutside(node.agentPermOutside);
  if (!outside) {
    const pick = await confirmAgentOutsideMode();
    if (!pick) return;
    outside = pick;
  }
  pushHistory();
  node.agentPerm = "super";
  node.agentPermOutside = outside;
  if (!Array.isArray(node.agentPermAlwaysPaths)) node.agentPermAlwaysPaths = [];
  scheduleSave();
  renderCanvas();
  toast(
    outside === "ask"
      ? I18n.t("已开启超级权限（外部路径将询问）")
      : I18n.t("已开启超级权限（外部路径直接访问）"),
    "ok",
  );
}

function agentPermButtonEl(node) {
  const btn = document.createElement("button");
  btn.type = "button";
  const superOn = isAgentSuperPerm(node);
  btn.className = "n-agent-perm" + (superOn ? " on" : "");
  btn.textContent = superOn ? I18n.t("超级") : I18n.t("画布");
  const outside = normalizeAgentPermOutside(node.agentPermOutside);
  btn.title = superOn
    ? I18n.t("超级权限：可访问全主机") +
      (outside === "ask"
        ? I18n.t(" · 外部路径询问")
        : I18n.t(" · 外部路径直接访问")) +
      I18n.t("（点击切回画布权限）")
    : I18n.t("画布权限：工作区沙箱（点击开启超级权限）");
  btn.onclick = (ev) => {
    ev.stopPropagation();
    toggleAgentNodePerm(node);
  };
  return btn;
}

async function handleSuperAskApproval(node, data, workspace) {
  if (!isAgentSuperPerm(node) || node.agentPermOutside !== "ask") return false;
  const id = data && data.id;
  if (!id) return false;
  const toolName = String((data && (data.toolName || data.name)) || "");
  const reason = String((data && data.reason) || "");
  const callId = data && data.callId;
  let paths = extractPathsFromText(reason);
  if (callId && S.nodeTools && S.nodeTools[node.id]) {
    const hit = S.nodeTools[node.id].find((t) => t.callId === callId);
    if (hit) paths = paths.concat(extractPathsFromToolArgs(hit.args));
  }
  paths = [...new Set(paths.map(normFsPath).filter(Boolean))];
  const ws = normFsPath(workspace);
  const outside = paths.filter((p) => !(ws && pathUnderRoot(p, ws)));
  const answer = (outcome) =>
    window.api
      .dshInteract({ kind: "approval", id, outcome })
      .catch(() => {});

  if (!outside.length) {
    /* 能判定为工作区内，或完全抽不出路径：工作区内 / 非路径工具自动放行。
       若工具名像文件/终端且无路径可读，仍弹窗以免静默越权。 */
    const risky =
      !paths.length &&
      /bash|pwsh|shell|fs|file|write|edit|read|glob|grep|str_replace|powershell/i.test(
        toolName,
      );
    if (!risky) {
      await answer("allowed-once");
      return true;
    }
    const outcome = await confirmAgentOutsidePath({
      path: "",
      toolName,
      reason: reason || I18n.t("未能解析具体路径，请根据工具与说明判断是否放行。"),
    });
    if (outcome === "deny") await answer("rejected");
    else await answer("allowed-once");
    return true;
  }
  const always = node.agentPermAlwaysPaths || [];
  const session = agentPermSessionPaths(node.id);
  if (outside.every((p) => pathAllowedByList(p, always) || pathAllowedByList(p, session))) {
    await answer("allowed-once");
    return true;
  }
  const root = pickOutsidePathRoot(outside, ws) || outside[0];
  const outcome = await confirmAgentOutsidePath({
    path: root,
    toolName,
    reason,
  });
  if (outcome === "always") {
    if (!Array.isArray(node.agentPermAlwaysPaths)) node.agentPermAlwaysPaths = [];
    const n = normFsPath(root);
    if (n && !node.agentPermAlwaysPaths.some((x) => normFsPath(x) === n)) {
      node.agentPermAlwaysPaths.push(n);
      scheduleSave();
    }
    await answer("allowed-once");
  } else if (outcome === "once") {
    const n = normFsPath(root);
    if (n && !pathAllowedByList(n, session)) session.push(n);
    await answer("allowed-once");
  } else {
    await answer("rejected");
  }
  return true;
}

/* 任务文本(智能任务节点用 task 字段,文本处理用 prompt 字段) */
function procPromptOf(n) {
  /* 仅反映输入框当前内容；勿回退已发送暂存，否则重绘会盖住用户新输入 */
  return n && n.kind === "agent_task" ? n.task || "" : (n && n.prompt) || "";
}
/* 本次运行用的任务文本：发送后 task 已空，取 agentTaskSent */
function procPromptForRun(n) {
  let raw = "";
  if (n && n.kind === "agent_task") {
    const sent = S.agentTaskSent && S.agentTaskSent[n.id];
    if (sent) raw = sent;
  }
  if (!raw) raw = procPromptOf(n);
  if (
    raw &&
    n &&
    typeof window !== "undefined" &&
    window.MTBatch &&
    typeof window.MTBatch.activeBatchCtxFor === "function"
  ) {
    const bctx = window.MTBatch.activeBatchCtxFor(n);
    if (bctx) {
      let out = window.MTBatch.renderBatchTemplates(raw, bctx);
      if (bctx.override && bctx.override.extraPrompt && String(bctx.override.extraPrompt).trim()) {
        out = (out ? out + "\n\n" : "") + String(bctx.override.extraPrompt).trim();
      }
      return out;
    }
  }
  return raw;
}
function setProcPrompt(n, v) {
  if (n && n.kind === "agent_task") n.task = v;
  else if (n) n.prompt = v;
}
function clearAgentTaskSent(n) {
  if (n && S.agentTaskSent) delete S.agentTaskSent[n.id];
}

/* 节点工作目录(智能任务用 workspace,文本处理用 agentWorkspace) */
function dshWsOf(n) {
  return n && n.kind === "agent_task" ? n.workspace || "" : (n && n.agentWorkspace) || "";
}
function setDshWs(n, v) {
  if (n && n.kind === "agent_task") n.workspace = v;
  else if (n) n.agentWorkspace = v;
}

/* 目录选择器：弹出系统文件夹窗口，回填输入框 */
async function pickFolder(inp, onChange) {
  const r = await window.api.fileOpenDialog({ title: I18n.t("选择工作目录"), directory: true });
  if (!r || !r.path) return;
  inp.value = r.path;
  if (onChange) onChange(r.path);
}

/* 在资源管理器中打开工作目录（空则回落到应用默认目录） */
async function openWorkspaceFolder(dir) {
  const p =
    String(dir || "").trim() ||
    String(S.dshWorkspaceFallback || "").trim();
  if (!p) {
    toast(I18n.t("尚未设置工作目录"), "warn");
    return;
  }
  try {
    if (!window.api || !window.api.shellOpenPath) {
      toast(I18n.t("无法打开文件夹"), "warn");
      return;
    }
    const r = await window.api.shellOpenPath(p);
    if (r && r.ok === false)
      toast(I18n.t("无法打开文件夹：") + (r.error || ""), "warn");
  } catch (e) {
    toast(I18n.t("无法打开文件夹：") + ((e && e.message) || e), "warn");
  }
}

function workspaceOpenButton(getPath) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "mini btn-sq ws-open";
  b.textContent = "📂";
  b.title = I18n.t("在资源管理器中打开该文件夹");
  b.addEventListener("mousedown", (ev) => ev.stopPropagation());
  b.onclick = (ev) => {
    ev.stopPropagation();
    const p = typeof getPath === "function" ? getPath() : getPath;
    openWorkspaceFolder(p);
  };
  return b;
}

/* 设置项目目的地文件夹：文件夹 + 定位针图标 */
const WS_BROWSE_ICON_SVG =
  '<svg viewBox="0 0 16 16" aria-hidden="true">' +
  '<path d="M2.4 4.3h3.4l1.1 1.15h6.7c.44 0 .8.36.8.8v5.55c0 .44-.36.8-.8.8H2.4a.8.8 0 0 1-.8-.8V5.1c0-.44.36-.8.8-.8z" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"/>' +
  '<path d="M8.1 7.05c1.05 0 1.9.82 1.9 1.82 0 1.35-1.9 3.05-1.9 3.05S6.2 10.22 6.2 8.87c0-1 .85-1.82 1.9-1.82z" fill="none" stroke="currentColor" stroke-width="1.15" stroke-linejoin="round"/>' +
  '<circle cx="8.1" cy="8.85" r=".55" fill="currentColor"/>' +
  "</svg>";

function fillWorkspaceBrowseIcon(btn) {
  if (!btn) return;
  btn.innerHTML = WS_BROWSE_ICON_SVG;
  btn.setAttribute("aria-label", I18n.t("设置项目目的地文件夹"));
}

/* 弹出系统文件夹窗口，回填输入框（设置项目目的地）。
   点击与双击都触发：双击在只读框上等于「直接选目录」（见 workspaceReadOnlyGuard）。 */
function workspaceBrowseButton(inp, onPicked) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "mini btn-sq ws-browse";
  fillWorkspaceBrowseIcon(b);
  b.addEventListener("mousedown", (ev) => ev.stopPropagation());
  const run = (ev) => {
    ev.stopPropagation();
    pickFolder(inp, onPicked);
  };
  b.onclick = run;
  b.ondblclick = run;
  return b;
}

/* ── 外层工作目录输入一律只读 ──────────────────────────────────────────────
   为什么：工作目录是「画布项目目录 / 助手工作区 / 功能块项目文件夹」这类**外层**
   设置，落盘、执行节点、相对路径解析全按它走。手打一个字错（少个斜杠、目录名里
   混了空格）不会当场报错，而是等到很深的写盘步骤才失败，用户只看到一句「写入失败」。
   所以这些输入框不接受键入：目录一律经系统文件夹选择器（窗口里可以直接新建）。
   手里已有路径的场景留一条路：双击 = 直接弹选择器，Ctrl+V = 把剪贴板里的路径落进框
   （守卫直接赋值并派发 change，不经过原生插入）。 */

/* 只读守卫：拦住一切键盘输入（含拖入文本 / 输入法提交 → beforeinput），
   Esc / Enter 等无字符按键放行；点框、双击、粘贴各给一句该走哪里的提示。
   建出来即只读（inp.readOnly = true），且**没有恢复可编辑的入口** —— 外层工作目录
   不给打错字的机会：没有 unlock()，lockKeys(false) 也只是放开「粘贴 / 双击」两条路。
   guard.lockKeys(true) 占死这两条路（如助手「仅当前画布」只能跟随画布口径）。
   guard.browse(fn) 登记「双击 = 直接选目录」；guard.hint(text) 换提示语。 */
function workspaceReadOnlyGuard(inp) {
  let browseFn = null;
  let keysLocked = false;
  const guard = {
    lockKeys: () => {},
    hint: () => {},
    browse: (fn) => {
      browseFn = typeof fn === "function" ? fn : null;
    },
  };
  if (!inp) return guard;
  const baseTitle = I18n.t("工作目录只读：点右侧「选择文件夹」按钮选目录");
  let hintText = "";
  let hintShown = "";
  const hintTitle = () => (hintText ? baseTitle + "（" + hintText + "）" : baseTitle);
  const showHint = () => {
    const t = hintTitle();
    inp.title = t;
    /* 双击 / 粘贴的提示只在两种行为上各说一次，不反复刷屏 */
    if (hintShown !== t && typeof toast === "function") {
      toast(t, "warn");
      hintShown = t;
    }
  };
  guard.hint = (text) => {
    hintText = String(text || "");
    inp.title = hintTitle();
  };
  guard.lockKeys = (flag) => {
    keysLocked = !!flag;
    /* 只加锁不放开：只读是常驻态，locked(false) 也不得变回可编辑 */
    if (keysLocked) inp.readOnly = true;
  };
  const stopsKey = (ev) => {
    if (!inp.readOnly && !keysLocked) return false;
    const k = String((ev && ev.key) || "");
    /* 无字符按键（Esc / 回车 / 方向键 / Tab / 修饰键）不拦：不产生错路径 */
    return k.length === 1 || k === "Backspace" || k === "Delete" || k === "Spacebar";
  };
  inp.addEventListener("keydown", (ev) => {
    if (!stopsKey(ev)) return;
    ev.preventDefault();
    showHint();
  });
  /* 输入法逐字提交绕开 keydown：在 beforeinput 拦（没有该事件的老宿主退回 keydown 口径） */
  inp.addEventListener("beforeinput", (ev) => {
    if (!inp.readOnly && !keysLocked) return;
    const t = String((ev && ev.inputType) || "");
    if (t.indexOf("delete") === 0) return;
    ev.preventDefault();
    showHint();
  });
  /* 拖进来的文本同样落不成路径 */
  inp.addEventListener("drop", (ev) => {
    if (!inp.readOnly && !keysLocked) return;
    ev.preventDefault();
    showHint();
  });
  /* 双击：直接弹系统文件夹选择器（省一次「找按钮」）；被 lockKeys 占住时只提示 */
  inp.addEventListener("dblclick", () => {
    if (keysLocked) return showHint();
    if (browseFn) browseFn();
    else showHint();
  });
  /* Ctrl+V：临时解锁一次，粘贴的值落进框后立刻回只读并派发 change
     （校验 / 落盘仍走各输入原有的 change 逻辑，不在守卫里另写一套） */
  inp.addEventListener("paste", (ev) => {
    ev.preventDefault();
    /* lockKeys = 连粘贴也不给（助手「仅当前画布」只能跟随画布口径） */
    if (keysLocked) return showHint();
    const text = String((ev.clipboardData && ev.clipboardData.getData("text")) || "").trim();
    if (!text) return showHint();
    inp.value = text;
    inp.dispatchEvent(new Event("change"));
  });
  inp.readOnly = true;
  inp.title = baseTitle;
  return guard;
}


