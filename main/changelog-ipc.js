"use strict";
/* main/changelog-ipc.js — 应用内更新日志主进程服务（docs:changelog）
 * 原先寄居在 main/docs-ipc.js；文档中心移除后独立保留，供「应用详情 → 更新日志」使用。
 */

const fs = require("fs");
const path = require("path");

function mtimeOf(p) {
  try {
    return fs.statSync(p).mtimeMs || 0;
  } catch (_) {
    return 0;
  }
}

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

function createChangelogService({ appRoot, ipcMain }) {
  const join = path.join;
  const docsChangelogRoot = () => join(appRoot, "changelog");
  let changelogCache = { stamp: "", entries: null };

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

  function register() {
    ipcMain.handle("docs:changelog", () => loadChangelogEntries());
  }

  return {
    register,
    loadChangelogEntries,
  };
}

module.exports = { createChangelogService };
