"use strict";
/**
 * MTNode 算力共享 — 阅后即焚沙箱目录管理器（纯 Node，零依赖）。
 *
 * 硬约束（AGENTS.md）：
 *   · 所有临时沙箱必须落在 `<userData>/compute-sandbox/<jobId>/`，严禁落入应用安装目录；
 *   · 任何任务进入终态后必须立即销毁目录；应用启动/退出时自动清扫崩溃残留。
 */

const fs = require("fs");
const path = require("path");

const SANDBOX_DIRNAME = "compute-sandbox";
const SAFE_JOB_ID_RE = /^[a-zA-Z0-9_-]{3,80}$/;

function assertSafeJobId(jobId) {
  const id = String(jobId || "").trim();
  if (!SAFE_JOB_ID_RE.test(id)) throw new Error("invalid_sandbox_job_id: " + id);
  return id;
}

function createSandboxManager(opts) {
  const o = opts || {};
  const getDataDir = typeof o.getDataDir === "function" ? o.getDataDir : () => String(o.dataDir || "");
  const appRoot = o.appRoot ? path.resolve(String(o.appRoot)) : "";

  function sandboxRoot() {
    const base = path.resolve(String(getDataDir() || ""));
    if (!base) throw new Error("missing_sandbox_data_dir");
    const root = path.join(base, SANDBOX_DIRNAME);
    if (appRoot && (root === appRoot || root.startsWith(appRoot + path.sep))) {
      throw new Error("sandbox_forbidden_inside_app_dir: " + root);
    }
    return root;
  }

  function createJobDir(jobId) {
    const id = assertSafeJobId(jobId);
    const root = sandboxRoot();
    const dir = path.join(root, id);
    if (!dir.startsWith(root + path.sep)) throw new Error("sandbox_path_escape");
    const inDir = path.join(dir, "in");
    const outDir = path.join(dir, "out");
    const cipherDir = path.join(dir, "cipher");
    fs.mkdirSync(inDir, { recursive: true });
    fs.mkdirSync(outDir, { recursive: true });
    fs.mkdirSync(cipherDir, { recursive: true });
    return { jobId: id, dir, inDir, outDir, cipherDir };
  }

  function destroyJobDir(jobId) {
    try {
      const id = assertSafeJobId(jobId);
      const root = sandboxRoot();
      const dir = path.join(root, id);
      if (!dir.startsWith(root + path.sep)) return false;
      if (fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
      return true;
    } catch {
      return false;
    }
  }

  /** 启动或退出时清扫所有残留沙箱目录（maxAgeMs = 0 表示全清）。 */
  function sweepAll(maxAgeMs = 0) {
    let removed = 0;
    try {
      const root = sandboxRoot();
      if (!fs.existsSync(root)) return { ok: true, removed: 0 };
      const now = Date.now();
      const entries = fs.readdirSync(root);
      for (const name of entries) {
        const full = path.join(root, name);
        try {
          const st = fs.statSync(full);
          if (maxAgeMs > 0 && now - st.mtimeMs < maxAgeMs) continue;
          fs.rmSync(full, { recursive: true, force: true });
          removed++;
        } catch {}
      }
      return { ok: true, removed };
    } catch (e) {
      return { ok: false, removed, error: String((e && e.message) || e) };
    }
  }

  return {
    sandboxRoot,
    createJobDir,
    destroyJobDir,
    sweepAll,
  };
}

module.exports = {
  SANDBOX_DIRNAME,
  createSandboxManager,
};
