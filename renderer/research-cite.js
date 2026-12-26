/* renderer/research-cite.js — Deterministic bibliography, citation & export kernel (UMD, zero deps).
 *
 * Covers:
 *   - Parsers / serializers: RIS, EndNote Tagged (CNKI/Wanfang/NoteExpress), CSL-JSON, auto-detect
 *   - Citation styles: GB/T 7714-2015 numeric (`gbt7714`), author-year (`gbt7714-ay`), APA 7 (`apa`),
 *     IEEE (`ieee`), MLA 9 (`mla`), Chicago 17 (`chicago`)
 *   - Markdown citation resolution (`resolveMarkdownCitations`)
 *   - Deduplication & metadata merge (`findDuplicate`, `mergeLibrary`)
 *   - Deterministic compilers: LaTeX (`generic` / `ctex-gbt7714` / `ieee`), Word-compatible HTML, printable MD
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    let core = null;
    try {
      core = require("./research-core.js");
    } catch (_) {}
    module.exports = factory(core);
  } else {
    root.MTResearchCite = factory(root.MTResearchCore || null);
  }
})(typeof window !== "undefined" ? window : globalThis, function (core) {
  "use strict";

  const str = (v) => (v == null ? "" : String(v));
  const trim = (v) => str(v).trim();
  const isCjk = (s) => /[\u3400-\u9fff]/.test(str(s));

  const STYLES = [
    { id: "gbt7714", label: "GB/T 7714-2015 顺序编码制" },
    { id: "gbt7714-ay", label: "GB/T 7714-2015 著者-出版年制" },
    { id: "apa", label: "APA 7th" },
    { id: "ieee", label: "IEEE" },
    { id: "mla", label: "MLA 9th" },
    { id: "chicago", label: "Chicago 17th" },
  ];

  /* ── Helpers ── */
  function yearOf(it) {
    if (!it) return "";
    if (it.issued && Array.isArray(it.issued["date-parts"]) && it.issued["date-parts"][0]) {
      const y = it.issued["date-parts"][0][0];
      if (y) return String(y);
    }
    const m = /\b(1[5-9]\d{2}|20\d{2}|2100)\b/.exec(str(it.year || it.date || ""));
    return m ? m[1] : "";
  }
  function titleOf(it) {
    if (!it) return "";
    const t = Array.isArray(it.title) ? it.title[0] : it.title;
    return trim(t);
  }
  function containerOf(it) {
    if (!it) return "";
    const c = it.containerTitle || it["container-title"] || it.journal || it.booktitle || "";
    return trim(Array.isArray(c) ? c[0] : c);
  }
  function authorsOf(it) {
    const arr = Array.isArray(it && it.author) ? it.author : [];
    return arr
      .map((a) => {
        if (!a) return null;
        if (typeof a === "string") return splitName(a);
        return { family: trim(a.family || a.literal || a.name || ""), given: trim(a.given || "") };
      })
      .filter((a) => a && (a.family || a.given));
  }
  function splitName(raw) {
    const s = trim(raw);
    if (!s) return null;
    if (s.indexOf(",") >= 0) {
      const p = s.split(",");
      return { family: trim(p[0]), given: trim(p.slice(1).join(" ")) };
    }
    if (isCjk(s) && s.length <= 4 && s.indexOf(" ") < 0) {
      return { family: s, given: "" };
    }
    const parts = s.split(/\s+/).filter(Boolean);
    if (parts.length === 1) return { family: parts[0], given: "" };
    return { family: parts.pop(), given: parts.join(" ") };
  }
  function citeKeyOf(it) {
    if (it && trim(it.citeKey)) return trim(it.citeKey);
    if (core && typeof core.citeKeyOf === "function") return core.citeKeyOf(it);
    const au = authorsOf(it)[0];
    const fam = (au ? au.family : "ref").replace(/[^\p{L}\p{N}]+/gu, "").toLowerCase() || "ref";
    const yr = yearOf(it) || "nd";
    const kw = titleOf(it)
      .split(/\s+/)
      .find((w) => w.length > 2) || "work";
    return fam + yr + kw.replace(/[^\p{L}\p{N}]+/gu, "").toLowerCase().slice(0, 12);
  }
  function doiNorm(d) {
    return trim(d)
      .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "")
      .replace(/^doi:\s*/i, "")
      .toLowerCase();
  }
  function titleNorm(t) {
    return str(t)
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, "")
      .trim();
  }
  function initials(given, opts) {
    const o = opts || {};
    const parts = trim(given)
      .replace(/\./g, " ")
      .split(/[\s-]+/)
      .filter(Boolean);
    return parts.map((p) => p.charAt(0).toUpperCase() + (o.dot === false ? "" : ".")).join(o.space === false ? "" : " ");
  }
  function fmtAuthorGbt(a) {
    if (isCjk(a.family) && !a.given) return a.family;
    const fam = a.family.toUpperCase();
    const ini = initials(a.given, { dot: false, space: true });
    return ini ? fam + " " + ini : fam;
  }
  function fmtAuthorApa(a) {
    if (isCjk(a.family) && !a.given) return a.family;
    const ini = initials(a.given, { dot: true, space: true });
    return ini ? a.family + ", " + ini : a.family;
  }
  function fmtAuthorIeee(a) {
    if (isCjk(a.family) && !a.given) return a.family;
    const ini = initials(a.given, { dot: true, space: true });
    return ini ? ini + " " + a.family : a.family;
  }
  function fmtAuthorFull(a, invertFirst) {
    if (isCjk(a.family) && !a.given) return a.family;
    if (invertFirst) return a.given ? a.family + ", " + a.given : a.family;
    return a.given ? a.given + " " + a.family : a.family;
  }
  function gbtTypeCode(type) {
    const t = trim(type).toLowerCase();
    if (t === "book") return "M";
    if (t === "chapter" || t === "incollection") return "M";
    if (t === "paper-conference" || t === "inproceedings" || t === "conference") return "C";
    if (t === "thesis" || t === "phdthesis" || t === "mastersthesis") return "D";
    if (t === "report" || t === "techreport") return "R";
    if (t === "patent") return "P";
    if (t === "webpage" || t === "online") return "EB/OL";
    if (t === "dataset") return "DS";
    return "J";
  }

  /* ── RIS parser & serializer ── */
  const RIS_TO_CSL = {
    JOUR: "article",
    EJOUR: "article",
    CONF: "paper-conference",
    CPAPER: "paper-conference",
    BOOK: "book",
    CHAP: "chapter",
    THES: "thesis",
    RPRT: "report",
    ELEC: "webpage",
    WEB: "webpage",
    DATA: "dataset",
    GEN: "article",
  };
  const CSL_TO_RIS = {
    article: "JOUR",
    "article-journal": "JOUR",
    "paper-conference": "CONF",
    book: "BOOK",
    chapter: "CHAP",
    thesis: "THES",
    report: "RPRT",
    webpage: "ELEC",
    dataset: "DATA",
  };
  function parseRis(text) {
    const lines = str(text).replace(/^\uFEFF/, "").split(/\r?\n/);
    const out = [];
    let cur = null;
    const ensure = () => {
      if (!cur) cur = { type: "article", author: [], keywordList: [] };
      return cur;
    };
    for (const raw of lines) {
      const m = /^([A-Z][A-Z0-9])\s*-\s?(.*)$/.exec(raw);
      if (!m) continue;
      const tag = m[1];
      const val = trim(m[2]);
      if (tag === "TY") {
        cur = { type: RIS_TO_CSL[val.toUpperCase()] || "article", author: [], keywordList: [] };
        continue;
      }
      if (tag === "ER") {
        if (cur && (cur.title || cur.DOI || cur.author.length)) {
          if (cur.keywordList.length) cur.keyword = cur.keywordList.join(", ");
          delete cur.keywordList;
          if (cur.sp) {
            cur.page = cur.ep ? cur.sp + "-" + cur.ep : cur.sp;
            delete cur.sp;
            delete cur.ep;
          }
          if (!cur.id) cur.id = cur.DOI || cur.PMID || "";
          cur.citeKey = citeKeyOf(cur);
          out.push(cur);
        }
        cur = null;
        continue;
      }
      const it = ensure();
      if (tag === "TI" || tag === "T1") it.title = it.title || val;
      else if (tag === "AU" || tag === "A1") {
        const nm = splitName(val);
        if (nm) it.author.push(nm);
      } else if (tag === "JO" || tag === "JF" || tag === "T2" || tag === "BT") {
        it.containerTitle = it.containerTitle || val;
      } else if (tag === "PY" || tag === "Y1" || tag === "DA") {
        const ym = /\b(1[5-9]\d{2}|20\d{2})\b/.exec(val);
        if (ym) it.issued = { "date-parts": [[Number(ym[1])]] };
      } else if (tag === "VL") it.volume = val;
      else if (tag === "IS") it.issue = val;
      else if (tag === "SP") it.sp = val;
      else if (tag === "EP") it.ep = val;
      else if (tag === "DO") it.DOI = doiNorm(val);
      else if (tag === "UR" || tag === "L1") it.URL = it.URL || val;
      else if (tag === "PB") it.publisher = val;
      else if (tag === "AB" || tag === "N2") it.abstract = it.abstract ? it.abstract + " " + val : val;
      else if (tag === "KW") it.keywordList.push(val);
      else if (tag === "SN") it.ISSN = val;
      else if (tag === "AN") it.PMID = it.PMID || val;
      else if (tag === "ID") it.citeKey = val;
    }
    return out;
  }
  function cslToRis(items) {
    const list = Array.isArray(items) ? items : items ? [items] : [];
    return list
      .map((it) => {
        const lines = [];
        lines.push("TY  - " + (CSL_TO_RIS[trim(it.type).toLowerCase()] || "JOUR"));
        const k = citeKeyOf(it);
        if (k) lines.push("ID  - " + k);
        const ti = titleOf(it);
        if (ti) lines.push("TI  - " + ti);
        for (const a of authorsOf(it)) {
          lines.push("AU  - " + (a.given ? a.family + ", " + a.given : a.family));
        }
        const ct = containerOf(it);
        if (ct) lines.push("JO  - " + ct);
        const yr = yearOf(it);
        if (yr) lines.push("PY  - " + yr);
        if (it.volume) lines.push("VL  - " + it.volume);
        if (it.issue) lines.push("IS  - " + it.issue);
        if (it.page) {
          const pp = str(it.page).split(/[-–—]+/);
          if (pp[0]) lines.push("SP  - " + trim(pp[0]));
          if (pp[1]) lines.push("EP  - " + trim(pp[1]));
        }
        if (it.publisher) lines.push("PB  - " + it.publisher);
        if (it.DOI) lines.push("DO  - " + it.DOI);
        if (it.URL) lines.push("UR  - " + it.URL);
        if (it.abstract) lines.push("AB  - " + str(it.abstract).replace(/\r?\n/g, " "));
        if (it.keyword) {
          for (const kw of str(it.keyword).split(/[,;，；]/)) {
            if (trim(kw)) lines.push("KW  - " + trim(kw));
          }
        }
        lines.push("ER  - ");
        return lines.join("\n");
      })
      .join("\n\n");
  }

  /* ── EndNote Tagged parser (CNKI / Wanfang / NoteExpress compatible) ── */
  const ENDNOTE_TYPE_MAP = {
    "journal article": "article",
    "conference proceedings": "paper-conference",
    "conference paper": "paper-conference",
    book: "book",
    thesis: "thesis",
    "doctoral dissertation": "thesis",
    report: "report",
    patent: "patent",
    "electronic source": "webpage",
    "期刊": "article",
    "学位论文": "thesis",
    "硕士": "thesis",
    "博士": "thesis",
    "会议": "paper-conference",
    "专著": "book",
    "图书": "book",
    "报纸": "article",
    "报告": "report",
  };
  function parseEndNote(text) {
    const blocks = str(text)
      .replace(/^\uFEFF/, "")
      .replace(/\r\n?/g, "\n")
      .split(/\n{2,}/);
    const out = [];
    for (const blk of blocks) {
      if (!/%\w\s/.test(blk)) continue;
      const it = { type: "article", author: [], keywordList: [] };
      let lastTag = "";
      for (const raw of blk.split("\n")) {
        const m = /^%([A-Za-z0-9])\s+(.*)$/.exec(raw);
        if (!m) {
          if (lastTag === "X" && raw.trim()) it.abstract = (it.abstract ? it.abstract + " " : "") + raw.trim();
          continue;
        }
        const tag = m[1];
        const val = trim(m[2]);
        lastTag = tag;
        if (tag === "0") {
          const low = val.toLowerCase();
          it.type = ENDNOTE_TYPE_MAP[low] || ENDNOTE_TYPE_MAP[val] || "article";
        } else if (tag === "A") {
          const nm = splitName(val);
          if (nm) it.author.push(nm);
        } else if (tag === "T") it.title = it.title || val;
        else if (tag === "J" || tag === "B") it.containerTitle = it.containerTitle || val;
        else if (tag === "D") {
          const ym = /\b(1[5-9]\d{2}|20\d{2})\b/.exec(val);
          if (ym) it.issued = { "date-parts": [[Number(ym[1])]] };
        } else if (tag === "V") it.volume = val;
        else if (tag === "N") it.issue = val;
        else if (tag === "P") it.page = val;
        else if (tag === "I") it.publisher = val;
        else if (tag === "R") {
          const dm = /(10\.\d{4,9}\/[^\s]+)/.exec(val);
          if (dm) it.DOI = doiNorm(dm[1]);
        } else if (tag === "U") it.URL = it.URL || val;
        else if (tag === "X") it.abstract = it.abstract ? it.abstract + " " + val : val;
        else if (tag === "K") it.keywordList.push(val);
        else if (tag === "@") it.ISSN = val;
      }
      if (!it.title && !it.DOI && !it.author.length) continue;
      if (it.keywordList.length) it.keyword = it.keywordList.join(", ");
      delete it.keywordList;
      it.id = it.DOI || it.id || "";
      it.citeKey = citeKeyOf(it);
      out.push(it);
    }
    return out;
  }

  /* ── CSL-JSON parser ── */
  function parseCslJson(text) {
    const raw = typeof text === "string" ? JSON.parse(text.replace(/^\uFEFF/, "")) : text;
    const arr = Array.isArray(raw) ? raw : raw && Array.isArray(raw.items) ? raw.items : raw ? [raw] : [];
    return arr
      .filter((x) => x && typeof x === "object")
      .map((x) => {
        const out = Object.assign({}, x);
        if (!out.containerTitle && out["container-title"]) out.containerTitle = out["container-title"];
        if (out.DOI) out.DOI = doiNorm(out.DOI);
        if (!out.citeKey) out.citeKey = citeKeyOf(out);
        return out;
      });
  }

  /* ── Auto-detect bibliography parser ── */
  function parseAnyBibliography(text) {
    const s = str(text).replace(/^\uFEFF/, "").trim();
    if (!s) return { format: "empty", items: [] };
    if (s.charAt(0) === "[" || s.charAt(0) === "{") {
      try {
        return { format: "csl-json", items: parseCslJson(s) };
      } catch (_) {}
    }
    if (/^TY\s*-\s+/m.test(s)) return { format: "ris", items: parseRis(s) };
    if (/^%0\s+/m.test(s) || /^%T\s+/m.test(s)) return { format: "endnote", items: parseEndNote(s) };
    if (core && typeof core.parseBibtex === "function" && /@\w+\s*[{(]/.test(s)) {
      return { format: "bibtex", items: core.parseBibtex(s) };
    }
    return { format: "unknown", items: [] };
  }

  /* ── Citation formatting ── */
  function formatEntry(it, style, index) {
    const st = trim(style).toLowerCase() || "gbt7714";
    const au = authorsOf(it);
    const yr = yearOf(it) || "n.d.";
    const ti = titleOf(it) || "(Untitled)";
    const ct = containerOf(it);
    const vol = trim(it.volume);
    const iss = trim(it.issue);
    const pg = trim(it.page);
    const doi = doiNorm(it.DOI);
    const pub = trim(it.publisher);

    if (st === "gbt7714" || st === "gbt7714-ay") {
      const hasZh = isCjk(ti) || au.some((a) => isCjk(a.family));
      const etAl = hasZh ? "等" : "et al";
      const auStr = au.length
        ? (au.length > 3 ? au.slice(0, 3).map(fmtAuthorGbt).join(", ") + ", " + etAl : au.map(fmtAuthorGbt).join(", "))
        : "";
      const code = gbtTypeCode(it.type);
      let ref = "";
      if (st === "gbt7714-ay") {
        ref = (auStr ? auStr + ". " : "") + yr + ". " + ti + "[" + code + "]";
      } else {
        ref = (auStr ? auStr + ". " : "") + ti + "[" + code + "]";
      }
      if (ct) {
        ref += ". " + ct + (st === "gbt7714-ay" ? "" : ", " + yr);
        if (vol) ref += ", " + vol;
        if (iss) ref += "(" + iss + ")";
        if (pg) ref += ": " + pg;
      } else if (pub) {
        ref += ". " + pub + (st === "gbt7714-ay" ? "" : ", " + yr);
      } else if (st !== "gbt7714-ay" && yr !== "n.d.") {
        ref += ", " + yr;
      }
      ref += ".";
      if (doi) ref += " DOI:" + doi + ".";
      else if (it.URL && code === "EB/OL") ref += " " + it.URL + ".";
      return st === "gbt7714" && index ? "[" + index + "] " + ref : ref;
    }

    if (st === "apa") {
      const auStr = au.length
        ? au.length === 1
          ? fmtAuthorApa(au[0])
          : au.length <= 20
            ? au.slice(0, -1).map(fmtAuthorApa).join(", ") + ", & " + fmtAuthorApa(au[au.length - 1])
            : au.slice(0, 19).map(fmtAuthorApa).join(", ") + ", ... " + fmtAuthorApa(au[au.length - 1])
        : "";
      let ref = (auStr ? auStr + " " : "") + "(" + yr + "). " + ti + ".";
      if (ct) {
        ref += " *" + ct + "*";
        if (vol) ref += ", *" + vol + "*";
        if (iss) ref += "(" + iss + ")";
        if (pg) ref += ", " + pg;
        ref += ".";
      } else if (pub) {
        ref += " " + pub + ".";
      }
      if (doi) ref += " https://doi.org/" + doi;
      else if (it.URL) ref += " " + it.URL;
      return ref;
    }

    if (st === "ieee") {
      const auStr = au.length
        ? au.length > 6
          ? fmtAuthorIeee(au[0]) + " et al."
          : au.length === 1
            ? fmtAuthorIeee(au[0])
            : au.slice(0, -1).map(fmtAuthorIeee).join(", ") + ", and " + fmtAuthorIeee(au[au.length - 1])
        : "";
      let ref = (index ? "[" + index + "] " : "") + (auStr ? auStr + ", " : "") + '"' + ti + ',"';
      if (ct) ref += " *" + ct + "*,";
      if (vol) ref += " vol. " + vol + ",";
      if (iss) ref += " no. " + iss + ",";
      if (pg) ref += " pp. " + pg + ",";
      ref += " " + yr + ".";
      if (doi) ref += " doi: " + doi + ".";
      return ref;
    }

    if (st === "mla") {
      const auStr = au.length
        ? au.length === 1
          ? fmtAuthorFull(au[0], true)
          : au.length === 2
            ? fmtAuthorFull(au[0], true) + ", and " + fmtAuthorFull(au[1], false)
            : fmtAuthorFull(au[0], true) + ", et al."
        : "";
      let ref = (auStr ? auStr + ". " : "") + '"' + ti + '."';
      if (ct) {
        ref += " *" + ct + "*,";
        if (vol) ref += " vol. " + vol + ",";
        if (iss) ref += " no. " + iss + ",";
        ref += " " + yr + ",";
        if (pg) ref += " pp. " + pg + ".";
        else ref = ref.replace(/,$/, ".");
      } else {
        if (pub) ref += " " + pub + ",";
        ref += " " + yr + ".";
      }
      if (doi) ref += " https://doi.org/" + doi + ".";
      return ref;
    }

    // chicago
    const auStr = au.length
      ? au.length === 1
        ? fmtAuthorFull(au[0], true)
        : au.length <= 3
          ? [fmtAuthorFull(au[0], true)].concat(au.slice(1, -1).map((a) => fmtAuthorFull(a, false))).join(", ") +
            ", and " + fmtAuthorFull(au[au.length - 1], false)
          : fmtAuthorFull(au[0], true) + " et al."
      : "";
    let ref = (auStr ? auStr + ". " : "") + '"' + ti + '."';
    if (ct) {
      ref += " *" + ct + "*";
      if (vol) ref += " " + vol;
      if (iss) ref += ", no. " + iss;
      ref += " (" + yr + ")";
      if (pg) ref += ": " + pg;
      ref += ".";
    } else {
      if (pub) ref += " " + pub + ",";
      ref += " " + yr + ".";
    }
    if (doi) ref += " https://doi.org/" + doi + ".";
    return ref;
  }

  function formatInText(items, style) {
    const list = (Array.isArray(items) ? items : items ? [items] : []).filter(Boolean);
    if (!list.length) return "";
    const st = trim(style).toLowerCase() || "gbt7714";
    if (st === "gbt7714" || st === "ieee") {
      const nums = list.map((x) => (typeof x === "number" ? x : x.index || 1));
      return "[" + nums.join(", ") + "]";
    }
    const parts = list.map((it) => {
      const au = authorsOf(it);
      const yr = yearOf(it) || "n.d.";
      const lead = !au.length
        ? titleOf(it).slice(0, 12)
        : au.length === 1
          ? au[0].family
          : au.length === 2
            ? au[0].family + (st === "apa" ? " & " : " and ") + au[1].family
            : au[0].family + (isCjk(au[0].family) ? "等" : " et al.");
      if (st === "mla") return lead;
      return lead + ", " + yr;
    });
    return "(" + parts.join("; ") + ")";
  }

  function formatBibliography(library, style, opts) {
    const o = opts || {};
    const list = Array.isArray(library) ? library.slice() : [];
    const st = trim(style).toLowerCase() || "gbt7714";
    if (o.sort !== false && st !== "gbt7714" && st !== "ieee") {
      list.sort((a, b) => formatEntry(a, st).localeCompare(formatEntry(b, st)));
    }
    return list.map((it, idx) => formatEntry(it, st, idx + 1));
  }

  function resolveMarkdownCitations(md, library, style) {
    const st = trim(style).toLowerCase() || "gbt7714";
    const byKey = new Map();
    for (const it of Array.isArray(library) ? library : []) {
      const k = citeKeyOf(it);
      if (k) byKey.set(k, it);
      if (it.id) byKey.set(String(it.id), it);
    }
    const order = [];
    const numMap = new Map();
    const re = /\[(-?@[^\]\n]{1,240})\]/g;
    const text = str(md).replace(re, (all, inner) => {
      const keys = String(inner)
        .split(/[;,]/)
        .map((k) => k.replace(/^\s*-?@+\s*/, "").trim().split(/[\s,]+/)[0] || "")
        .filter((k) => /^[\p{L}\p{N}_:./-]+$/u.test(k));
      if (!keys.length) return all;
      const items = [];
      for (const k of keys) {
        const it = byKey.get(k);
        if (!it) {
          items.push({ title: k, author: [{ family: k, given: "" }], index: "?" });
          continue;
        }
        const ck = citeKeyOf(it);
        if (!numMap.has(ck)) {
          order.push(it);
          numMap.set(ck, order.length);
        }
        items.push(Object.assign({}, it, { index: numMap.get(ck) }));
      }
      return formatInText(items, st);
    });
    const references = order.map((it, i) => formatEntry(it, st, i + 1));
    return { text, references, citedCount: order.length };
  }

  /* ── Dedup & metadata merge ── */
  const READ_STATUSES = ["unread", "reading", "read", "skimmed"];
  function findDuplicate(library, item) {
    if (!item || !Array.isArray(library)) return -1;
    const doi = doiNorm(item.DOI);
    const arxiv = trim(item.arxiv).toLowerCase().replace(/v\d+$/i, "");
    const pmid = trim(item.PMID);
    const tn = titleNorm(titleOf(item));
    const yr = yearOf(item);
    for (let i = 0; i < library.length; i++) {
      const ex = library[i];
      if (!ex) continue;
      if (doi && doiNorm(ex.DOI) === doi) return i;
      if (arxiv && trim(ex.arxiv).toLowerCase().replace(/v\d+$/i, "") === arxiv) return i;
      if (pmid && trim(ex.PMID) === pmid) return i;
      if (tn && tn.length >= 12 && titleNorm(titleOf(ex)) === tn && (!yr || !yearOf(ex) || yearOf(ex) === yr)) return i;
    }
    return -1;
  }
  function mergeItemMeta(base, incoming) {
    const out = Object.assign({}, base);
    for (const k of ["DOI", "URL", "oaUrl", "arxiv", "PMID", "abstract", "tldr", "volume", "issue", "page", "publisher", "containerTitle", "keyword", "userNote"]) {
      if (!out[k] && incoming[k]) out[k] = incoming[k];
    }
    if (typeof incoming.citationCount === "number" && (typeof out.citationCount !== "number" || incoming.citationCount > out.citationCount)) {
      out.citationCount = incoming.citationCount;
    }
    if ((!Array.isArray(out.author) || !out.author.length) && Array.isArray(incoming.author) && incoming.author.length) {
      out.author = incoming.author;
    }
    const tags = new Set([...(Array.isArray(out.tags) ? out.tags : []), ...(Array.isArray(incoming.tags) ? incoming.tags : [])].filter(Boolean));
    if (tags.size) out.tags = [...tags];
    const cols = new Set([...(Array.isArray(out.collections) ? out.collections : []), ...(Array.isArray(incoming.collections) ? incoming.collections : [])].filter(Boolean));
    if (cols.size) out.collections = [...cols];
    if (!out.readStatus && READ_STATUSES.indexOf(incoming.readStatus) >= 0) out.readStatus = incoming.readStatus;
    if (!out.rating && Number(incoming.rating) > 0) out.rating = Math.min(5, Math.max(1, Number(incoming.rating)));
    if (!out.citeKey) out.citeKey = citeKeyOf(out);
    return out;
  }
  function mergeLibrary(existing, incoming) {
    const next = (Array.isArray(existing) ? existing : []).map((x) => Object.assign({}, x));
    let added = 0;
    let merged = 0;
    for (const it of Array.isArray(incoming) ? incoming : []) {
      if (!it || typeof it !== "object") continue;
      const idx = findDuplicate(next, it);
      if (idx >= 0) {
        next[idx] = mergeItemMeta(next[idx], it);
        merged++;
      } else {
        const clean = Object.assign({}, it);
        clean.citeKey = citeKeyOf(clean);
        next.push(clean);
        added++;
      }
    }
    return { library: next, added, merged };
  }

  /* ── Deterministic compilers (zero heavy deps) ── */
  function escTex(s) {
    return str(s)
      .replace(/\\/g, "\\textbackslash{}")
      .replace(/([&%$#_{}])/g, "\\$1")
      .replace(/~/g, "\\textasciitilde{}")
      .replace(/\^/g, "\\textasciicircum{}");
  }
  function texInline(line) {
    const parts = str(line).split(/(\$\$[\s\S]+?\$\$|\$[^$\n]+\$)/g);
    return parts
      .map((p, i) => {
        if (i % 2 === 1) return p;
        return escTex(p)
          .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, t, a) => a || t)
          .replace(/\[(-?@[^\]\n]+)\]/g, (_, inner) => {
            const keys = inner
              .split(/[;,]/)
              .map((k) => k.replace(/^\s*-?@+\s*/, "").trim().split(/[\s,]+/)[0] || "")
              .filter(Boolean);
            return keys.length ? "\\cite{" + keys.join(",") + "}" : "";
          })
          .replace(/\*\*([^*]+)\*\*/g, "\\textbf{$1}")
          .replace(/\*([^*]+)\*/g, "\\emph{$1}");
      })
      .join("");
  }
  function stripFm(md) {
    const m = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(str(md));
    if (!m) return { meta: {}, body: str(md) };
    const meta = {};
    for (const ln of m[1].split(/\r?\n/)) {
      const kv = /^([^:]+):\s*(.*)$/.exec(ln);
      if (kv) meta[trim(kv[1])] = trim(kv[2]).replace(/^["']|["']$/g, "");
    }
    return { meta, body: str(md).slice(m[0].length) };
  }
  function compileToLatex(md, library, opts) {
    const o = opts || {};
    const tpl = trim(o.template || "ctex-gbt7714").toLowerCase();
    const { meta, body } = stripFm(md);
    const title = trim(o.title || meta.title || "Untitled Document");
    const author = trim(o.author || meta.author || "");
    const lines = body.replace(/\r\n?/g, "\n").split("\n");
    const texBody = [];
    let inList = false;
    const closeList = () => {
      if (inList) {
        texBody.push("\\end{itemize}");
        inList = false;
      }
    };
    for (const ln of lines) {
      const t = ln.trim();
      if (!t) { closeList(); texBody.push(""); continue; }
      const h = /^(#{1,3})\s+(.*)$/.exec(t);
      if (h) {
        closeList();
        const cmd = h[1].length === 1 ? "section" : h[1].length === 2 ? "subsection" : "subsubsection";
        texBody.push("\\" + cmd + "{" + texInline(h[2]) + "}");
        continue;
      }
      const li = /^[-*+]\s+(.*)$/.exec(t);
      if (li) {
        if (!inList) { texBody.push("\\begin{itemize}"); inList = true; }
        texBody.push("  \\item " + texInline(li[1]));
        continue;
      }
      closeList();
      if (/^>/.test(t)) {
        const qt = t.replace(/^>\s?/, "");
        if (/^\[!/.test(qt)) continue;
        texBody.push("\\begin{quote}" + texInline(qt) + "\\end{quote}");
        continue;
      }
      texBody.push(texInline(ln));
    }
    closeList();
    let preamble = "";
    let bibBlock = "";
    if (tpl === "ieee") {
      preamble = "\\documentclass[conference]{IEEEtran}\n\\usepackage{amsmath,amssymb,graphicx,hyperref}\n";
      bibBlock = "\\bibliographystyle{IEEEtran}\n\\bibliography{references}\n";
    } else if (tpl === "generic") {
      preamble = "\\documentclass[11pt,a4paper]{article}\n\\usepackage{amsmath,amssymb,graphicx,hyperref,natbib}\n";
      bibBlock = "\\bibliographystyle{plainnat}\n\\bibliography{references}\n";
    } else {
      preamble = "\\documentclass[11pt,a4paper]{ctexart}\n\\usepackage{amsmath,amssymb,graphicx,hyperref}\n\\usepackage[numbers]{gbt7714}\n";
      bibBlock = "\\bibliographystyle{gbt7714-numerical}\n\\bibliography{references}\n";
    }
    const tex = [
      preamble,
      "\\title{" + escTex(title) + "}",
      author ? "\\author{" + escTex(author) + "}" : "",
      "\\date{\\today}",
      "\\begin{document}",
      "\\maketitle",
      "",
      texBody.join("\n"),
      "",
      bibBlock,
      "\\end{document}",
      "",
    ]
      .filter((x) => x !== null)
      .join("\n");
    const bib = core && typeof core.cslToBibtex === "function"
      ? (Array.isArray(library) ? library : []).map((it) => core.cslToBibtex(it)).join("\n\n")
      : "";
    return { tex, bib, template: tpl };
  }

  function escHtml(s) {
    return str(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
  function compileToPrintableMd(md, library, opts) {
    const o = opts || {};
    const style = o.style || "gbt7714";
    const { meta, body } = stripFm(md);
    const res = resolveMarkdownCitations(body, library, style);
    const parts = [];
    if (o.title || meta.title) parts.push("# " + (o.title || meta.title), "");
    parts.push(res.text.trim());
    if (res.references.length) {
      parts.push("", "## 参考文献", "");
      for (const r of res.references) parts.push(r, "");
    }
    return parts.join("\n");
  }
  function compileToAcademicHtml(md, library, opts) {
    const o = opts || {};
    const printable = compileToPrintableMd(md, library, o);
    const lines = printable.split("\n");
    const htmlBody = [];
    for (const ln of lines) {
      const t = ln.trim();
      if (!t) continue;
      if (/^###\s+/.test(t)) htmlBody.push("<h3>" + escHtml(t.replace(/^###\s+/, "")) + "</h3>");
      else if (/^##\s+/.test(t)) htmlBody.push("<h2>" + escHtml(t.replace(/^##\s+/, "")) + "</h2>");
      else if (/^#\s+/.test(t)) htmlBody.push("<h1>" + escHtml(t.replace(/^#\s+/, "")) + "</h1>");
      else if (/^[-*+]\s+/.test(t)) htmlBody.push("<p style='margin:4px 0 4px 1.6em;'>• " + escHtml(t.replace(/^[-*+]\s+/, "")) + "</p>");
      else htmlBody.push("<p>" + escHtml(t).replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>").replace(/\*([^*]+)\*/g, "<i>$1</i>") + "</p>");
    }
    return [
      "<!doctype html>",
      '<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" lang="zh-CN">',
      "<head><meta charset='utf-8'><title>" + escHtml(o.title || "Academic Export") + "</title>",
      "<style>body{font-family:'Times New Roman','SimSun',serif;font-size:11pt;line-height:1.6;max-width:740px;margin:28px auto;color:#111;}",
      "h1{font-size:18pt;border-bottom:1px solid #ccc;padding-bottom:6px;}h2{font-size:14pt;margin-top:20px;}h3{font-size:12pt;}p{margin:8px 0;text-align:justify;}</style>",
      "</head><body>",
      htmlBody.join("\n"),
      "</body></html>",
    ].join("\n");
  }

  return {
    STYLES,
    READ_STATUSES,
    parseRis,
    cslToRis,
    parseEndNote,
    parseCslJson,
    parseAnyBibliography,
    formatEntry,
    formatInText,
    formatBibliography,
    resolveMarkdownCitations,
    findDuplicate,
    mergeLibrary,
    compileToLatex,
    compileToAcademicHtml,
    compileToPrintableMd,
    citeKeyOf,
  };
});
