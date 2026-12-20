"use strict";
/* main/workflow-backup.js — 工作流定时异步快照备份（并发限流 4） */

const fs = require("fs");
const fsp = fs.promises;
const path = require("path");

const WF_BACKUP_MS = 5 * 60 * 1000;
const WF_BACKUP_KEEP = 72;

function createWorkflowBackup({ getDataDir, wfIdOk, mk }) {
  const backupDir = () => path.join(getDataDir(), "save-backups");
  let running = false;

  async function tick() {
    if (running) return;
    running = true;
    try {
      const srcDir = mk(path.join(getDataDir(), "save"));
      const bakRoot = mk(backupDir());
      const entries = await fsp.readdir(srcDir);
      const jsonFiles = entries.filter((f) => f.endsWith(".json") && wfIdOk(f.slice(0, -5)));
      const CONC = 4;
      let cursor = 0;
      async function worker() {
        for (;;) {
          const i = cursor++;
          if (i >= jsonFiles.length) return;
          const f = jsonFiles[i];
          const id = f.slice(0, -5);
          const src = path.join(srcDir, f);
          let st;
          try {
            st = await fsp.stat(src);
          } catch {
            continue;
          }
          const dir = mk(path.join(bakRoot, id));
          let files = [];
          try {
            const names = (await fsp.readdir(dir)).filter((b) => b.startsWith(id + "-") && b.endsWith(".json"));
            const stats = await Promise.all(
              names.map(async (b) => {
                try {
                  const s = await fsp.stat(path.join(dir, b));
                  return { b, t: s.mtimeMs };
                } catch {
                  return null;
                }
              }),
            );
            files = stats.filter(Boolean).sort((a, b) => b.t - a.t);
          } catch {}
          if (files.length && st.mtimeMs <= files[0].t) continue;
          const name = id + "-" + new Date().toISOString().replace(/[:.]/g, "-") + ".json";
          try {
            await fsp.copyFile(src, path.join(dir, name));
          } catch {
            continue;
          }
          files = [{ b: name, t: st.mtimeMs }].concat(files);
          await Promise.all(
            files.slice(WF_BACKUP_KEEP).map((old) =>
              fsp.unlink(path.join(dir, old.b)).catch(() => {}),
            ),
          );
        }
      }
      await Promise.all(Array.from({ length: Math.min(CONC, jsonFiles.length) }, () => worker()));
    } catch {
      /* 备份失败绝不影响应用 */
    } finally {
      running = false;
    }
  }

  function status() {
    try {
      const dir = mk(backupDir());
      let count = 0;
      let latest = 0;
      for (const id of fs.readdirSync(dir)) {
        try {
          const d = path.join(dir, id);
          if (!fs.statSync(d).isDirectory()) continue;
          for (const b of fs.readdirSync(d)) {
            if (!b.endsWith(".json")) continue;
            count++;
            const s = fs.statSync(path.join(d, b));
            const born = s.birthtimeMs || s.mtimeMs;
            if (born > latest) latest = born;
          }
        } catch {}
      }
      return { ok: true, dir, count, latest };
    } catch (err) {
      return { ok: false, error: (err && err.message) || String(err) };
    }
  }

  return { tick, status, backupDir, WF_BACKUP_MS, WF_BACKUP_KEEP };
}

module.exports = { createWorkflowBackup, WF_BACKUP_MS, WF_BACKUP_KEEP };
