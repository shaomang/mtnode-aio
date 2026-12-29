"use strict";
/* main/docs-ipc.js — 应用内文档中心主进程服务（使用手册 + 62 篇节点指南）
 * 特性：
 *   · 异步并发预热并缓存内存检索索引（不读取/编码 SVG 图片，检索 <1ms）
 *   · 统一检索手册与节点指南（保持原有 { id, title, section, snippet, score } 兼容，并增补 kind / matchHeading）
 *   · 按当前页面与问题检索相关切片（docs:context）供答疑助手更快更准地作答
 *   · 保持 guides/manual/index.json 与 guides/nodes/index.json 完全向下兼容
 */

const fs = require("fs");
const fsp = fs.promises;
const path = require("path");

const MANUAL_PAGE_ALIASES = {
  "marks-groups": "nodes-wires",
  rollback: "nodes-wires",
  "quick-build": "workflows",
  approvals: "dsh",
  "md-editing": "ai-review",
  "moss-music": "media-gen",
  "blender-local": "mcp-server",
  "windows-run": "faq",
  glossary: "faq",
  manifest: "dev-nodes",
};

const NODE_CATEGORY_FALLBACK = {
  input: { zh: "输入与数据", en: "Inputs & Data" },
  ai: { zh: "AI 生成与处理", en: "AI Processing" },
  media: { zh: "音视频与本地模型", en: "Media & Local Models" },
  qa: { zh: "质检门禁", en: "Quality Assurance" },
  flow: { zh: "流程控制", en: "Flow Control" },
  tools: { zh: "工具、代码与容器", en: "Tools, Code & Containers" },
  output: { zh: "保存与输出", en: "Save & Output" },
};

function mimeOfExt(ext) {
  switch (String(ext || "").toLowerCase()) {
    case ".svg": return "image/svg+xml";
    case ".png": return "image/png";
    case ".webp": return "image/webp";
    case ".gif": return "image/gif";
    case ".jpg":
    case ".jpeg": return "image/jpeg";
    default: return "application/octet-stream";
  }
}

function stripMarkdownForSearch(md) {
  return String(md || "")
    .replace(/!\[[^\]]*\]\([^)]+\)/g, " ")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[#>*`|_\[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractHeadings(md) {
  const out = [];
  for (const line of String(md || "").split(/\r?\n/)) {
    const m = /^(#{1,3})\s+(.+?)\s*$/.exec(line);
    if (m) out.push({ level: m[1].length, text: m[2].replace(/[*`]/g, "").trim() });
  }
  return out;
}

function extractTitle(md, fallback) {
  const m = /^#\s+(.+?)\s*$/m.exec(String(md || ""));
  return m ? m[1].replace(/[*`]/g, "").trim() : fallback;
}

function normLocale(locale) {
  return String(locale || "").toLowerCase().startsWith("en") ? "en" : "zh";
}

function safeDocId(id) {
  return String(id || "").replace(/[^a-z0-9_-]/gi, "");
}

function resolveManualPageId(id) {
  const safe = safeDocId(id);
  return MANUAL_PAGE_ALIASES[safe] || safe;
}

function createDocsService({ appRoot, ipcMain }) {
  const join = path.join;
  const docsManualRoot = () => join(appRoot, "guides", "manual");
  const docsNodesRoot = () => join(appRoot, "guides", "nodes");
  const docsChangelogRoot = () => join(appRoot, "changelog");

  let changelogCache = { stamp: "", entries: null };

  function parseSemver(s) {
    return String(s || "")
      .replace(/^v/i, "")
      .split(".")
      .map((n) => parseInt(n, 10) || 0);
  }

  function cmpVerDesc(a, b) {
    const pa = parseSemver(a);
    const pb = parseSemver(b);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const d = (pb[i] || 0) - (pa[i] || 0);
      if (d !== 0) return d;
    }
    return 0;
  }

  function parseChangelogMd(fname, raw) {
    const lines = String(raw || "").replace(/\r\n/g, "\n").split("\n");
    let version = fname.replace(/\.md$/i, "");
    let displayVersion = version;
    let date = "";
    let summary = "";
    const sections = [];
    let cur = null;
    for (const line of lines) {
      const t = line.trim();
      if (!t) continue;
      const hm = t.match(/^#\s+(v[\d.]+)(?:\s+([^（(\r\n]+))?(?:[（(]([^）)]+)[）)])?/i);
      if (hm) {
        version = hm[1];
        const suffix = (hm[2] || "").trim();
        displayVersion = suffix ? version + " " + suffix : version;
        date = (hm[3] || "").trim();
        continue;
      }
      const sm = t.match(/^##\s+(.+)$/);
      if (sm) {
        cur = { title: sm[1].trim(), items: [] };
        sections.push(cur);
        continue;
      }
      const im = t.match(/^[-*]\s+(.+)$/);
      if (im) {
        if (!cur) {
          cur = { title: "变更", items: [] };
          sections.push(cur);
        }
        cur.items.push(im[1].trim());
        continue;
      }
      if (!summary && !cur) summary = t;
      else if (cur && cur.items.length) cur.items[cur.items.length - 1] += " " + t;
    }
    return { version, displayVersion, date, summary, sections };
  }

  function loadChangelogEntries() {
    const root = docsChangelogRoot();
    let files;
    try {
      files = fs.readdirSync(root).filter((f) => /^v\d.*\.md$/i.test(f)).sort();
    } catch (err) {
      return { ok: false, error: (err && err.message) || String(err), entries: [] };
    }
    let maxMtime = 0;
    for (const f of files) {
      const mt = mtimeOf(join(root, f));
      if (mt > maxMtime) maxMtime = mt;
    }
    const stamp = files.join("|") + ":" + maxMtime;
    if (changelogCache.entries && changelogCache.stamp === stamp) {
      return { ok: true, entries: changelogCache.entries };
    }
    const entries = [];
    for (const f of files) {
      try {
        const raw = fs.readFileSync(join(root, f), "utf8");
        entries.push(parseChangelogMd(f, raw));
      } catch (_) {}
    }
    entries.sort((a, b) => cmpVerDesc(a.version, b.version));
    changelogCache = { stamp, entries };
    return { ok: true, entries };
  }

  function loadMarkdownPack(root, id, locale) {
    const safe = safeDocId(id);
    if (!safe) return { ok: false, error: "bad id" };
    const loc = normLocale(locale);
    const candidates = [];
    if (loc === "en") candidates.push(join(root, "en", safe + ".md"));
    candidates.push(join(root, safe + ".md"));
    let mdPath = "";
    for (const p of candidates) {
      if (fs.existsSync(p)) {
        mdPath = p;
        break;
      }
    }
    if (!mdPath) return { ok: false, error: "missing", id: safe };
    let markdown = "";
    try {
      markdown = fs.readFileSync(mdPath, "utf8");
    } catch (err) {
      return { ok: false, error: (err && err.message) || String(err) };
    }
    if (markdown.indexOf("![") < 0) {
      const thumb = join(root, "img", safe + ".svg");
      if (fs.existsSync(thumb)) {
        const line = "![diagram](img/" + safe + ".svg)";
        const lines = markdown.split(/\r?\n/);
        let at = 0;
        while (at < lines.length && !lines[at].trim()) at++;
        if (at < lines.length && /^#{1,6}\s/.test(lines[at])) {
          const add = ["", line];
          if (at + 1 < lines.length && lines[at + 1].trim()) add.push("");
          lines.splice(at + 1, 0, ...add);
        } else lines.unshift(line, "");
        markdown = lines.join("\n");
      }
    }
    const assets = {};
    const re = /!\[[^\]]*\]\(([^)]+)\)/g;
    let m;
    const normRoot = root.replace(/\\/g, "/").toLowerCase();
    while ((m = re.exec(markdown))) {
      const rel = String(m[1] || "").trim().replace(/\\/g, "/");
      if (!rel || rel.indexOf("..") >= 0 || /^[a-z]+:/i.test(rel)) continue;
      const abs = join(root, rel);
      const normAbs = abs.replace(/\\/g, "/").toLowerCase();
      if (normAbs !== normRoot && !normAbs.startsWith(normRoot + "/")) continue;
      if (!fs.existsSync(abs)) continue;
      try {
        const buf = fs.readFileSync(abs);
        const mime = mimeOfExt(path.extname(abs));
        assets[rel] = "data:" + mime + ";base64," + buf.toString("base64");
      } catch (_) {}
    }
    return { ok: true, id: safe, markdown, assets };
  }

  function loadDocsCatalog() {
    const p = join(docsManualRoot(), "index.json");
    try {
      const raw = JSON.parse(fs.readFileSync(p, "utf8"));
      if (!raw || !Array.isArray(raw.sections))
        return { ok: false, error: "bad catalog" };
      return { ok: true, catalog: raw };
    } catch (err) {
      return { ok: false, error: (err && err.message) || String(err) };
    }
  }

  function loadNodeIndexRaw() {
    const p = join(docsNodesRoot(), "index.json");
    try {
      const raw = JSON.parse(fs.readFileSync(p, "utf8"));
      if (!raw || !Array.isArray(raw.ids)) return { ok: false, error: "bad node index" };
      return { ok: true, raw };
    } catch (err) {
      return { ok: false, error: (err && err.message) || String(err) };
    }
  }

  async function readMdOnlyAsync(root, id, locale) {
    const safe = safeDocId(id);
    if (!safe) return "";
    const loc = normLocale(locale);
    const candidates = loc === "en"
      ? [join(root, "en", safe + ".md"), join(root, safe + ".md")]
      : [join(root, safe + ".md")];
    for (const p of candidates) {
      try {
        return await fsp.readFile(p, "utf8");
      } catch (_) {}
    }
    return "";
  }

  function mtimeOf(p) {
    try {
      return fs.statSync(p).mtimeMs || 0;
    } catch (_) {
      return 0;
    }
  }

  const indexCache = {
    zh: { stamp: "", entries: null, bundle: "", nodeCatalog: null },
    en: { stamp: "", entries: null, bundle: "", nodeCatalog: null },
  };
  const indexBuildPromises = { zh: null, en: null };

  function currentStamp() {
    return (
      mtimeOf(join(docsManualRoot(), "index.json")) +
      ":" +
      mtimeOf(join(docsNodesRoot(), "index.json"))
    );
  }

  async function buildLocaleIndex(locale) {
    const loc = normLocale(locale);
    const stamp = currentStamp();
    const slot = indexCache[loc];
    if (slot.entries && slot.stamp === stamp) return slot;
    if (indexBuildPromises[loc]) return indexBuildPromises[loc];

    const p = (async () => {
      const entries = [];
      const catRes = loadDocsCatalog();
      const manualRoot = docsManualRoot();
      const nodesRoot = docsNodesRoot();
      const bundleParts = [];
      let bundleLen = 0;
      const MAX_BUNDLE = 120000;
      const PAGE_MAX = 6000;

      if (catRes.ok) {
        const tasks = [];
        for (const sec of catRes.catalog.sections || []) {
          const secTitle = (sec.title && (sec.title[loc] || sec.title.zh || sec.title.en)) || sec.id || "";
          for (const page of sec.pages || []) {
            if (!page || !page.id) continue;
            const pid = page.id;
            const pageTitle = (page.title && (page.title[loc] || page.title.zh || page.title.en)) || pid;
            tasks.push(
              readMdOnlyAsync(manualRoot, pid, loc).then((md) => ({
                kind: "manual",
                id: pid,
                title: pageTitle,
                section: secTitle,
                sectionId: sec.id || "",
                md,
              })),
            );
          }
        }
        const loaded = await Promise.all(tasks);
        for (const item of loaded) {
          const headings = extractHeadings(item.md);
          const plain = stripMarkdownForSearch(item.md);
          entries.push({
            kind: "manual",
            id: item.id,
            title: item.title,
            section: item.section,
            sectionId: item.sectionId,
            titleLow: (item.title + " " + item.section + " " + item.id).toLowerCase(),
            headings,
            headingsLow: headings.map((h) => h.text.toLowerCase()),
            plain,
            plainLow: plain.toLowerCase(),
            rawTrim: String(item.md || "").replace(/!\[[^\]]*\]\([^)]+\)/g, "").trim(),
          });
          if (item.rawTrim || item.md) {
            let body = String(item.md || "").replace(/!\[[^\]]*\]\([^)]+\)/g, "").trim();
            if (body.length > PAGE_MAX) body = body.slice(0, PAGE_MAX) + "\n…";
            if (bundleLen < MAX_BUNDLE) {
              const chunk = "\n\n## " + item.section + " / " + item.title + "\n\n" + body;
              const take = bundleLen + chunk.length > MAX_BUNDLE ? chunk.slice(0, Math.max(0, MAX_BUNDLE - bundleLen)) : chunk;
              bundleParts.push(take);
              bundleLen += take.length;
            }
          }
        }
      }

      const nodeIdxRes = loadNodeIndexRaw();
      const nodeSections = [];
      if (nodeIdxRes.ok) {
        const raw = nodeIdxRes.raw;
        const cats = Array.isArray(raw.categories) ? raw.categories : null;
        const catById = new Map();
        const sectionsDef = cats
          ? cats.map((c) => ({
              id: c.id,
              title: c.title || NODE_CATEGORY_FALLBACK[c.id] || { zh: c.id, en: c.id },
              ids: Array.isArray(c.ids) ? c.ids : [],
            }))
          : [{ id: "all", title: { zh: "全部节点", en: "All Nodes" }, ids: raw.ids }];

        const covered = new Set();
        for (const s of sectionsDef) {
          for (const nid of s.ids) {
            covered.add(nid);
            catById.set(nid, s);
          }
        }
        const extraIds = raw.ids.filter((nid) => !covered.has(nid));
        if (extraIds.length) {
          sectionsDef.push({ id: "other", title: { zh: "其他节点", en: "Other Nodes" }, ids: extraIds });
          for (const nid of extraIds) catById.set(nid, sectionsDef[sectionsDef.length - 1]);
        }

        const nodeLoaded = await Promise.all(
          raw.ids.map((nid) =>
            readMdOnlyAsync(nodesRoot, nid, loc).then((md) => ({ id: nid, md })),
          ),
        );
        const nodeMap = new Map();
        for (const n of nodeLoaded) {
          if (!n.md) continue;
          const secDef = catById.get(n.id);
          const secTitle = secDef
            ? (secDef.title[loc] || secDef.title.zh || secDef.title.en || secDef.id)
            : (loc === "en" ? "Node Guides" : "节点指南");
          const pageTitle = extractTitle(n.md, n.id);
          const headings = extractHeadings(n.md);
          const plain = stripMarkdownForSearch(n.md);
          const entry = {
            kind: "node",
            id: n.id,
            title: pageTitle,
            section: secTitle,
            sectionId: secDef ? secDef.id : "other",
            titleLow: (pageTitle + " " + secTitle + " " + n.id).toLowerCase(),
            headings,
            headingsLow: headings.map((h) => h.text.toLowerCase()),
            plain,
            plainLow: plain.toLowerCase(),
            rawTrim: String(n.md || "").replace(/!\[[^\]]*\]\([^)]+\)/g, "").trim(),
          };
          entries.push(entry);
          nodeMap.set(n.id, { id: n.id, title: pageTitle, summary: plain.slice(0, 120) });
        }

        for (const s of sectionsDef) {
          const pages = s.ids.map((nid) => nodeMap.get(nid)).filter(Boolean);
          if (!pages.length) continue;
          nodeSections.push({ id: s.id, title: s.title, pages });
        }
      }

      slot.stamp = stamp;
      slot.entries = entries;
      slot.bundle = bundleParts.join("");
      slot.nodeCatalog = { total: Array.from(nodeSections).reduce((a, s) => a + s.pages.length, 0), sections: nodeSections };
      return slot;
    })();

    indexBuildPromises[loc] = p;
    try {
      return await p;
    } finally {
      indexBuildPromises[loc] = null;
    }
  }

  function scoreEntries(entries, query, scope) {
    const q = String(query || "").trim().toLowerCase();
    if (!q) return [];
    const terms = q.split(/\s+/).filter(Boolean);
    const hits = [];
    for (const e of entries) {
      if (scope === "manual" && e.kind !== "manual") continue;
      if (scope === "node" && e.kind !== "node") continue;
      const titleMatch = terms.every((t) => e.titleLow.indexOf(t) >= 0);
      const idExact = e.id.toLowerCase() === q;
      const headingHit = e.headings.find((h, i) => terms.every((t) => e.headingsLow[i].indexOf(t) >= 0));
      const bodyMatch = e.plainLow && terms.every((t) => e.plainLow.indexOf(t) >= 0);
      if (!titleMatch && !headingHit && !bodyMatch) continue;
      let snippet = "";
      if (bodyMatch) {
        const idx = e.plainLow.indexOf(terms[0]);
        if (idx >= 0) {
          const s = Math.max(0, idx - 28);
          const end = Math.min(e.plain.length, idx + 82);
          snippet = (s > 0 ? "…" : "") + e.plain.slice(s, end).trim() + (end < e.plain.length ? "…" : "");
        }
      }
      let score = 1;
      if (bodyMatch) score = 1;
      if (headingHit) score = 2;
      if (titleMatch) score = bodyMatch ? 4 : 3;
      if (idExact) score = 6;
      if (e.kind === "manual") score += 0.2;
      hits.push({
        kind: e.kind,
        id: e.id,
        title: e.title,
        section: e.section,
        snippet,
        matchHeading: headingHit ? headingHit.text : "",
        score,
      });
    }
    hits.sort((a, b) => b.score - a.score);
    return hits;
  }

  function register() {
    ipcMain.handle("guide:load", (e, opts) => {
      opts = opts || {};
      return loadMarkdownPack(docsNodesRoot(), opts.id, opts.locale);
    });
    ipcMain.handle("docs:catalog", () => loadDocsCatalog());
    ipcMain.handle("docs:nodeCatalog", async (e, opts) => {
      opts = opts || {};
      const slot = await buildLocaleIndex(opts.locale);
      return { ok: true, catalog: slot.nodeCatalog };
    });
    ipcMain.handle("docs:load", (e, opts) => {
      opts = opts || {};
      const rawId = String(opts.id || "").trim();
      if (rawId.startsWith("node:")) {
        return loadMarkdownPack(docsNodesRoot(), rawId.slice(5), opts.locale);
      }
      return loadMarkdownPack(docsManualRoot(), resolveManualPageId(rawId), opts.locale);
    });
    ipcMain.handle("docs:search", async (e, opts) => {
      opts = opts || {};
      const q = String(opts.query || "").trim();
      if (!q) return { ok: true, hits: [] };
      const slot = await buildLocaleIndex(opts.locale);
      const scope = opts.scope === "manual" || opts.scope === "node" ? opts.scope : "all";
      const hits = scoreEntries(slot.entries || [], q, scope);
      return { ok: true, hits: hits.slice(0, 60) };
    });
    ipcMain.handle("docs:bundle", async (e, opts) => {
      opts = opts || {};
      const slot = await buildLocaleIndex(opts.locale);
      return { ok: true, text: slot.bundle || "", bytes: (slot.bundle || "").length };
    });
    ipcMain.handle("docs:changelog", () => loadChangelogEntries());
    ipcMain.handle("docs:context", async (e, opts) => {
      opts = opts || {};
      const loc = normLocale(opts.locale);
      const slot = await buildLocaleIndex(loc);
      const entries = slot.entries || [];
      const MAX_CHARS = 24000;
      const chunks = [];
      let total = 0;
      const used = new Set();

      const addEntry = (ent, cap) => {
        if (!ent) return;
        const key = ent.kind + ":" + ent.id;
        if (used.has(key) || total >= MAX_CHARS) return;
        used.add(key);
        let body = ent.rawTrim || "";
        if (cap && body.length > cap) body = body.slice(0, cap) + "\n…";
        const tag = ent.kind === "node" ? (loc === "en" ? "Node Guide" : "节点指南") : (loc === "en" ? "Manual" : "手册");
        const block = "\n\n## [" + tag + "] " + ent.section + " / " + ent.title + "\n\n" + body;
        const take = total + block.length > MAX_CHARS ? block.slice(0, Math.max(0, MAX_CHARS - total)) : block;
        chunks.push(take);
        total += take.length;
      };

      const rawPid = String(opts.pageId || "").trim();
      if (rawPid) {
        const isNode = rawPid.startsWith("node:");
        const pid = isNode ? safeDocId(rawPid.slice(5)) : resolveManualPageId(rawPid);
        const cur = entries.find((x) => x.kind === (isNode ? "node" : "manual") && x.id === pid);
        addEntry(cur, 7000);
      }
      const q = String(opts.query || "").trim();
      if (q) {
        const qTokens = q
          .toLowerCase()
          .replace(/[？?！!，,。.\s/、；;：:（）()「」『』【】""'']+/g, " ")
          .split(/\s+/)
          .filter((t) => t.length >= 2);
        const scored = [];
        for (const ent of entries) {
          let s = 0;
          if (ent.titleLow.includes(q.toLowerCase())) s += 10;
          for (const tk of qTokens) {
            if (ent.titleLow.includes(tk)) s += 4;
            if (ent.headingsLow.some((h) => h.includes(tk))) s += 2;
            if (ent.plainLow.includes(tk)) s += 1;
          }
          if (s > 0) scored.push({ ent, s });
        }
        scored.sort((a, b) => b.s - a.s);
        for (const item of scored.slice(0, 6)) addEntry(item.ent, 4200);
      }
      if (chunks.length <= 1) {
        for (const id of ["overview", "faq"]) {
          addEntry(entries.find((x) => x.kind === "manual" && x.id === id), 4000);
        }
      }
      return { ok: true, text: chunks.join(""), bytes: total, count: used.size };
    });
  }

  return {
    register,
    loadMarkdownPack,
    loadDocsCatalog,
    loadChangelogEntries,
    resolveManualPageId,
    buildLocaleIndex,
    MANUAL_PAGE_ALIASES,
    docsManualRoot,
    docsNodesRoot,
  };
}

module.exports = { createDocsService, MANUAL_PAGE_ALIASES, resolveManualPageId };
