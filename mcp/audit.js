"use strict";
/* mcp/audit.js — 非阻塞异步串行审计日志（按天轮转、内存环形缓冲即时可读） */

const fs = require("fs");
const path = require("path");
const { nowIso } = require("./constants.js");

const DAY_MS = 86400000;

function createAuditStore({ auditDir, keepDays = 7, onError = () => {} }) {
  const recent = [];
  let auditSeq = 0;
  let dirReady = false;
  let lastPruneDay = "";
  let writeChain = Promise.resolve();

  function auditFile(day) {
    return path.join(auditDir, "mcp-" + day + ".jsonl");
  }

  function ensureDir() {
    if (dirReady) return Promise.resolve();
    return fs.promises.mkdir(auditDir, { recursive: true }).then(() => {
      dirReady = true;
    });
  }

  function prune() {
    const today = new Date().toISOString().slice(0, 10);
    lastPruneDay = today;
    const cutoffMs = Date.now() - keepDays * DAY_MS;
    for (let i = recent.length - 1; i >= 0; i--) {
      const t = Date.parse(recent[i] && recent[i].ts);
      if (Number.isFinite(t) && t < cutoffMs) recent.splice(i, 1);
    }
    try {
      const keep = new Set();
      for (let i = 0; i < keepDays; i++) {
        const d = new Date(Date.now() - i * DAY_MS);
        keep.add(d.toISOString().slice(0, 10));
      }
      for (const f of fs.readdirSync(auditDir)) {
        const m = /^mcp-(\d{4}-\d{2}-\d{2})\.jsonl$/.exec(f);
        if (m && !keep.has(m[1])) fs.unlinkSync(path.join(auditDir, f));
      }
    } catch {
      /* 目录不存在 / 权限问题：审计不该影响服务 */
    }
  }

  function record(entry) {
    const day = new Date().toISOString().slice(0, 10);
    if (day !== lastPruneDay) prune();
    auditSeq += 1;
    const ts = entry && entry.ts ? entry.ts : nowIso();
    const line = Object.assign({ ts, seq: auditSeq }, entry);
    recent.unshift(line);
    if (recent.length > 200) recent.pop();
    const payload = JSON.stringify(line) + "\n";
    writeChain = writeChain
      .then(() => ensureDir())
      .then(() => fs.promises.appendFile(auditFile(day), payload, "utf8"))
      .catch((e) => {
        dirReady = false;
        onError("写审计失败：" + ((e && e.message) || e));
      });
    return line;
  }

  function read(limit) {
    const n = Math.max(1, Math.min(500, Number(limit) || 50));
    const today = new Date().toISOString().slice(0, 10);
    if (today !== lastPruneDay) prune();
    const cutoffMs = Date.now() - keepDays * DAY_MS;
    const out = [];
    const days = [];
    for (let i = 0; i < keepDays; i++) {
      days.push(new Date(Date.now() - i * DAY_MS).toISOString().slice(0, 10));
    }
    for (const d of days) {
      let txt = "";
      try {
        txt = fs.readFileSync(auditFile(d), "utf8");
      } catch {
        continue;
      }
      const lines = txt.split("\n").filter(Boolean);
      for (let i = lines.length - 1; i >= 0 && out.length < n; i--) {
        try {
          const parsed = JSON.parse(lines[i]);
          const t = Date.parse(parsed && parsed.ts);
          if (Number.isFinite(t) && t < cutoffMs) continue;
          out.push(parsed);
        } catch {
          /* 半截行忽略 */
        }
      }
      if (out.length >= n) break;
    }
    const have = new Set(out.map((x) => x.seq).filter((x) => x !== undefined));
    for (const r of recent) {
      if (out.length >= n) break;
      const t = Date.parse(r && r.ts);
      if (Number.isFinite(t) && t < cutoffMs) continue;
      if (r.seq !== undefined && have.has(r.seq)) continue;
      out.push(r);
    }
    out.sort((a, b) => String(b.ts).localeCompare(String(a.ts)));
    return out.slice(0, n).sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
  }

  function flush() {
    return writeChain;
  }

  return { prune, record, read, flush };
}

module.exports = { createAuditStore };
