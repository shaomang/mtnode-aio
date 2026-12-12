#!/usr/bin/env node
/**
 * bench-workflow-build.mjs — Real-machine isolated Electron benchmark for DeepSeek
 * workflow-building token cost, step count, wall-clock time, and batch correctness.
 *
 * Usage:
 *   node scripts/bench-workflow-build.mjs --label baseline --out bench-baseline.json
 *   node scripts/bench-workflow-build.mjs --label after --provider mtnode_deepseek --model deepseek-v4-flash
 */
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { lintWorkflow } from "../mtnode-agent-skills/mtnode/workflow-design/scripts/wf-lint.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const BENCH_PROMPT = [
  "请在当前空白画布上搭建一个「多风格分镜批量生成工作流」：",
  "1. 左侧建 2 个文本输入节点（「主线场景 A」「支线场景 B」，分别写一句示例场景文案），连入一个「批量清单」节点聚合，并在批量清单里额外预置 2 条手动场景条目（共 4 条待处理场景）；另建 1 个「公共美术风格」文本输入节点作为共享约束。",
  "2. 中间建一个「显式批量容器」（迭代入接批量清单，共享入接公共美术风格，并发 3），容器内部用 2 步单条处理：先用 proc_text 扩写单条分镜脚本（同时引用当前场景与共享风格），再接一个 function 节点格式化为结构化分镜卡并汇入容器输出。",
  "3. 右侧容器输出分别接入：① 一个 function 节点做全批统计汇总，② 一个 proc_text 节点做整批视觉总评，③ 接一个 save 节点保存总评为 out/分镜总评.md。",
  "4. 配 1 个 control（▶）控制节点实现一键运行（连接到批量容器端口 0），并用 groups 划分输入区、批量处理区、汇总输出区，最后自动排版。",
].join("\n");

function parseArgs(argv) {
  const out = { label: "run", out: "", provider: "", model: "", timeoutSec: 240 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i];
    if (a === "--label") out.label = next() || "run";
    else if (a === "--out") out.out = next() || "";
    else if (a === "--provider") out.provider = next() || "";
    else if (a === "--model") out.model = next() || "";
    else if (a === "--timeout") out.timeoutSec = Number(next()) || 240;
  }
  return out;
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const p = srv.address().port;
      srv.close(() => resolve(p));
    });
  });
}

async function waitForPageTarget(port, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json`);
      if (r.ok) {
        const list = await r.json();
        const t = list.find(
          (x) =>
            x &&
            x.type === "page" &&
            typeof x.url === "string" &&
            x.url.includes("renderer/index.html") &&
            x.webSocketDebuggerUrl,
        );
        if (t) return t;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("Timed out waiting for Electron CDP renderer/index.html target");
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.errors = [];
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener("open", () => resolve());
      this.ws.addEventListener("error", (e) => reject(new Error("WebSocket error: " + (e.message || e.type))));
    });
    this.ws.addEventListener("message", (ev) => {
      let msg = null;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      } else if (msg.method === "Runtime.exceptionThrown") {
        const d = msg.params && msg.params.exceptionDetails;
        this.errors.push("exception: " + ((d && (d.text || (d.exception && d.exception.description))) || JSON.stringify(d)));
      } else if (msg.method === "Runtime.consoleAPICalled" && msg.params && msg.params.type === "error") {
        const args = (msg.params.args || []).map((a) => a.value || a.description || "").join(" ");
        this.errors.push("console.error: " + args);
      }
    });
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res && res.exceptionDetails) {
      const ex = res.exceptionDetails;
      const desc = (ex.exception && (ex.exception.description || ex.exception.value)) || ex.text || JSON.stringify(ex);
      throw new Error("CDP eval exception: " + desc);
    }
    return res && res.result ? res.result.value : undefined;
  }

  close() {
    try { this.ws.close(); } catch {}
  }
}

/* ── Session JSONL / ZSTD decoder (mirrors scripts/audit-token-usage.mjs) ── */
const ZSTD_MAGIC = 4247762216;
const FLUSH = zlib.constants.ZSTD_e_flush;

function scanZstdFrames(buf) {
  const frames = [];
  let o = 0;
  while (o + 4 <= buf.length) {
    const start = o;
    if (buf.readUInt32LE(o) !== ZSTD_MAGIC) break;
    o += 4;
    const d = buf.readUInt8(o);
    o += 1;
    if ((d & 24) !== 0) break;
    const single = (d & 32) !== 0;
    const checksum = (d & 4) !== 0;
    const dictFlag = d & 3;
    const sizeFlag = d >>> 6;
    const dictBytes = dictFlag === 3 ? 4 : dictFlag;
    const contentBytes = sizeFlag === 0 ? (single ? 1 : 0) : 1 << sizeFlag;
    o += (single ? 0 : 1) + dictBytes + contentBytes;
    let complete = o <= buf.length;
    while (complete) {
      if (buf.length - o < 3) { complete = false; break; }
      const bh = buf.readUIntLE(o, 3);
      o += 3;
      const last = (bh & 1) !== 0;
      const type = (bh >>> 1) & 3;
      const size = bh >>> 3;
      if (type === 3) { complete = false; o = buf.length; break; }
      o += type === 1 ? 1 : size;
      if (buf.length - o < 0) { complete = false; break; }
      if (last) break;
    }
    if (!complete) break;
    if (checksum) {
      if (buf.length - o < 4) break;
      o += 4;
    }
    frames.push({ start, end: o });
  }
  return frames;
}

function decodeFrame(bytes) {
  try { return zlib.zstdDecompressSync(bytes).toString("utf8"); } catch {
    try { return zlib.zstdDecompressSync(bytes, { finishFlush: FLUSH }).toString("utf8"); } catch { return ""; }
  }
}

function readSessionRecords(file) {
  const buf = fs.readFileSync(file);
  const chunks = path.basename(file) === "session.jsonl"
    ? [buf.toString("utf8")]
    : scanZstdFrames(buf).map((f) => decodeFrame(buf.subarray(f.start, f.end)));
  const recs = [];
  for (const c of chunks) {
    for (const line of c.split("\n")) {
      if (!line) continue;
      try { recs.push(JSON.parse(line)); } catch {}
    }
  }
  return recs;
}

function textOf(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  let s = "";
  for (const b of content) {
    if (!b || typeof b !== "object") continue;
    if (b.type === "text" || b.type === "reasoning") s += String(b.text || "");
    else if (b.type === "tool-result") s += textOf(b.content);
    else if (b.type === "image") s += "[image]";
    else if (b.type === "tool-call") s += String(b.arguments || "");
  }
  return s;
}

function collectDshTelemetry(dshHome) {
  const sessRoot = path.join(dshHome, "sessions");
  const files = [];
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(p);
      else if (/^session(\.v\d+)?\.jsonl(\.zstd)?$/.test(ent.name)) files.push(p);
    }
  };
  walk(sessRoot);

  const summary = {
    sessionFiles: files.length,
    provider: "",
    model: "",
    steps: 0,
    turns: 0,
    systemChars: 0,
    toolsChars: 0,
    toolCount: 0,
    promptTokens: 0,
    inputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    firstPromptTokens: 0,
    maxPromptTokens: 0,
    cacheHitRate: 0,
    totalToolCalls: 0,
    toolCalls: [],
    toolCallCounts: {},
    toolResultCharsByTool: {},
    skillCalls: [],
    totalSkillReturnChars: 0,
  };

  const matchingFiles = [];
  for (const file of files) {
    const recs = readSessionRecords(file);
    const hasBenchPrompt = recs.some(
      (r) => r.type === "user/message" && textOf(r.data && r.data.content).includes("多风格分镜批量生成工作流"),
    );
    if (hasBenchPrompt) matchingFiles.push({ file, recs });
  }
  const targetFiles = matchingFiles.length ? matchingFiles : files.map((file) => ({ file, recs: readSessionRecords(file) }));
  summary.sessionFiles = targetFiles.length;

  for (const { recs } of targetFiles) {
    const callInfo = new Map();
    for (const r of recs) {
      const d = r.data || {};
      if (r.type === "request/header") {
        const h = d.header || {};
        summary.systemChars = Math.max(summary.systemChars, String(h.system || "").length);
        const tools = Array.isArray(h.tools) ? h.tools : [];
        summary.toolCount = Math.max(summary.toolCount, tools.length);
        let tc = 0;
        for (const t of tools) tc += JSON.stringify(t).length;
        summary.toolsChars = Math.max(summary.toolsChars, tc);
      } else if (r.type === "request/context") {
        if (d.provider) summary.provider = String(d.provider);
        if (d.model) summary.model = String(d.model);
      } else if (r.type === "turn/start") {
        summary.turns++;
      } else if (r.type === "step/start") {
        summary.steps++;
      } else if (r.type === "tool/call") {
        const name = String(d.name || "(unknown)");
        const argsStr = String(d.arguments || "");
        summary.totalToolCalls++;
        summary.toolCallCounts[name] = (summary.toolCallCounts[name] || 0) + 1;
        summary.toolCalls.push({ name, argsChars: argsStr.length });
        if (d.callId) callInfo.set(d.callId, { name, args: argsStr });
      } else if (r.type === "tool/result") {
        const cid = d.message && d.message.source && d.message.source.callId;
        const info = callInfo.get(cid) || { name: "(unmapped)", args: "" };
        const chars = textOf(d.message && d.message.content).length;
        summary.toolResultCharsByTool[info.name] = (summary.toolResultCharsByTool[info.name] || 0) + chars;
        if (info.name === "skill" || info.name === "read") {
          summary.skillCalls.push({ tool: info.name, args: info.args.slice(0, 120), returnChars: chars });
          if (info.name === "skill") summary.totalSkillReturnChars += chars;
        }
      } else if (r.type === "assistant/message") {
        const u = d.usage || {};
        const p = (u.inputTokens || 0) + (u.cacheReadTokens || 0) + (u.cacheWriteTokens || 0);
        summary.promptTokens += p;
        summary.inputTokens += Number(u.inputTokens || 0);
        summary.cacheReadTokens += Number(u.cacheReadTokens || 0);
        summary.cacheWriteTokens += Number(u.cacheWriteTokens || 0);
        summary.outputTokens += Number(u.outputTokens || 0);
        summary.reasoningTokens += Number(u.reasoningTokens || 0);
        if (!summary.firstPromptTokens && p > 0) summary.firstPromptTokens = p;
        if (p > summary.maxPromptTokens) summary.maxPromptTokens = p;
      }
    }
  }
  const denom = summary.cacheReadTokens + summary.inputTokens;
  summary.cacheHitRate = denom ? Number((summary.cacheReadTokens / denom).toFixed(4)) : 0;
  return summary;
}

function evaluateBenchmarkWorkflow(wf, resolvedBatchCount) {
  const nodes = Array.isArray(wf && wf.nodes) ? wf.nodes : [];
  const wires = Array.isArray(wf && wf.wires) ? wf.wires : [];
  const marks = Array.isArray(wf && wf.marks) ? wf.marks : [];
  const lint = lintWorkflow(wf);

  const ib = nodes.find((n) => n.kind === "input_batch");
  const ibInWires = ib ? wires.filter((w) => !w.rel && w.to === ib.id) : [];
  const ibManual = ib && Array.isArray(ib.items) ? ib.items.filter((x) => x && x.enabled !== false) : [];

  const bc = nodes.find((n) => n.kind === "super" && n.batchLoop);
  const bcInputs = (bc && bc.batchConfig && bc.batchConfig.inputs) || [];
  const bcInner = bc ? nodes.filter((n) => n.parentSuperId === bc.id) : [];
  const bcInnerIds = new Set(bcInner.map((n) => n.id));
  const bcBridgeIn = bc ? wires.filter((w) => !w.rel && w.from === bc.id && bcInnerIds.has(w.to)) : [];
  const bcSinkOut = bc ? wires.filter((w) => !w.rel && w.to === bc.id && bcInnerIds.has(w.from)) : [];

  const outFns = bc ? wires.filter((w) => !w.rel && w.from === bc.id).map((w) => nodes.find((n) => n.id === w.to)).filter(Boolean) : [];
  const hasOutFn = outFns.some((n) => n.kind === "function");
  const hasOutProc = outFns.some((n) => n.kind === "proc_text");
  const hasSave = nodes.some((n) => n.kind === "save" || n.kind === "save_text");
  const groups = Array.isArray(wf && wf.groups) ? wf.groups : [];
  const hasControl = nodes.some((n) => n.kind === "control" && n.ctrlAction !== "clear");
  const hasLegacySplitMerge = nodes.some(
    (n) => n.kind === "split" || n.kind === "merge" || ((n.kind === "input_text" || n.kind === "input_image") && n.batch === true),
  );

  const checks = {
    inputBatchExists: !!ib,
    inputBatchWired2Sources: ibInWires.length >= 2,
    inputBatchManual2Items: ibManual.length >= 2,
    batchContainerExists: !!bc,
    batchContainerIterAndShared: bcInputs.some((p) => p.mode === "iter") && bcInputs.some((p) => p.mode === "shared"),
    batchContainerResolved4: Number(resolvedBatchCount || 0) === 4,
    batchInnerHasProcAndFn: bcInner.some((n) => n.kind === "proc_text") && bcInner.some((n) => n.kind === "function"),
    batchInnerBridgedAndSunk: bcBridgeIn.length >= 1 && bcSinkOut.length >= 1,
    downstreamFnProcSave: hasOutFn && hasOutProc && hasSave,
    hasControlAndZones: hasControl && (groups.length >= 1 || marks.length >= 1),
    noLegacySplitMerge: !hasLegacySplitMerge,
    lintZeroErrors: lint.errors.length === 0,
  };
  const passedCount = Object.values(checks).filter(Boolean).length;
  const totalChecks = Object.keys(checks).length;

  return { checks, passedCount, totalChecks, allPassed: passedCount === totalChecks, lint };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const port = await findFreePort();
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), `mtnode-bench-${args.label}-`));
  const dataDir = path.join(tempRoot, "pipeline-console");
  const saveDir = path.join(dataDir, "save");
  fs.mkdirSync(saveDir, { recursive: true });

  const userCfgPath = path.join(process.env.APPDATA || "", "pipeline-console", "pipeline-console", "config.json");
  if (!fs.existsSync(userCfgPath)) {
    throw new Error("Missing user config.json at " + userCfgPath);
  }
  const cfg = JSON.parse(fs.readFileSync(userCfgPath, "utf8"));
  cfg.dsh = cfg.dsh || {};
  cfg.dsh.assistCanvasMode = "all";
  cfg.dsh.assistAutoApprove = true;
  if (args.provider) cfg.dsh.provider = args.provider;
  if (args.model) cfg.dsh.model = args.model;
  cfg.activeWorkflowId = "bench_wf";
  fs.writeFileSync(path.join(dataDir, "config.json"), JSON.stringify(cfg, null, 2), "utf8");

  const emptyWf = {
    id: "bench_wf",
    name: "工作流构建压测画布",
    nodes: [],
    wires: [],
    marks: [],
    groups: [],
  };
  fs.writeFileSync(path.join(saveDir, "bench_wf.json"), JSON.stringify(emptyWf, null, 2), "utf8");

  const electronExe = path.join(REPO_ROOT, "node_modules", "electron", "dist", "electron.exe");
  const env = Object.assign({}, process.env, { MTNODE_DATA_DIR: tempRoot });
  delete env.ELECTRON_RUN_AS_NODE;

  console.log(`[bench:${args.label}] Booting Electron on CDP port ${port} (tempDir: ${tempRoot})`);
  const child = spawn(electronExe, [".", `--remote-debugging-port=${port}`], {
    cwd: REPO_ROOT,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });

  let cdp = null;
  let report = null;
  try {
    const target = await waitForPageTarget(port, 30000);
    cdp = new CdpClient(target.webSocketDebuggerUrl);
    await cdp.ready;
    await cdp.send("Runtime.enable");
    await cdp.send("Page.enable");

    const booted = await cdp.eval(`
      (async () => {
        for (let i = 0; i < 100; i++) {
          if (
            typeof newAgentSession === "function" &&
            typeof agentSessionSend === "function" &&
            typeof loadWorkflow === "function" &&
            typeof MTBatch !== "undefined" &&
            typeof S !== "undefined" && S
          ) {
            return { ok: true };
          }
          await new Promise(r => setTimeout(r, 150));
        }
        return { ok: false };
      })()
    `);
    if (!booted || !booted.ok) throw new Error("Renderer did not finish booting");

    const sendPromise = cdp.eval(`
      (async () => {
        await loadWorkflow("bench_wf");
        S.wf.nodes = [];
        S.wf.wires = [];
        S.wf.marks = [];
        S.wf.groups = [];
        if (typeof persistWf === "function") await persistWf(S.wf);
        renderCanvas();

        const st = newAgentSession();
        window.__benchSt = st;
        st.canvasWfId = "bench_wf";
        st.grill = false;
        st.pure = false;
        st.canvasFree = false;
        st.noCanvasRead = false;
        ${args.provider ? `st.provider = ${JSON.stringify(args.provider)};` : ""}
        ${args.model ? `st.model = ${JSON.stringify(args.model)};` : ""}

        window.__benchDone = false;
        window.__benchT0 = Date.now();
        agentSessionSend(${JSON.stringify(BENCH_PROMPT)}, { sessionId: st.id }).finally(() => {
          window.__benchDone = true;
          window.__benchElapsedMs = Date.now() - window.__benchT0;
        });
        return { started: true };
      })()
    `);
    await sendPromise;

    const deadline = Date.now() + Math.round(args.timeoutSec * 1000);
    while (Date.now() < deadline) {
      const done = await cdp.eval(`!!window.__benchDone`);
      if (done) break;
      await new Promise((r) => setTimeout(r, 500));
    }

    const runRes = await cdp.eval(`
      (async () => {
        const st = window.__benchSt || {};
        if (!window.__benchDone && typeof agentSessionStop === "function" && st.id) {
          try { await agentSessionStop(st.id); } catch {}
          await new Promise(r => setTimeout(r, 400));
        }
        const elapsedMs = window.__benchElapsedMs || (Date.now() - (window.__benchT0 || Date.now()));
        const bc = (S.wf.nodes || []).find(n => n.kind === "super" && n.batchLoop);
        let resolvedTotal = 0;
        try {
          if (bc && typeof MTBatch !== "undefined") {
            resolvedTotal = Number((MTBatch.resolveContainerIterations(bc) || {}).total || 0);
          }
        } catch (e) {}

        const lastAssistant = (st.messages || []).slice().reverse().find(m => m && m.role === "assistant");
        return {
          elapsedMs,
          timedOut: !window.__benchDone,
          error: st.error || "",
          provider: st.provider || "",
          model: st.model || "",
          wf: JSON.parse(JSON.stringify(S.wf)),
          resolvedTotal,
          assistantText: lastAssistant ? String(lastAssistant.content || "").slice(0, 1200) : "",
        };
      })()
    `);

    if (cdp) { cdp.close(); cdp = null; }
    try { child.kill("SIGTERM"); } catch {}
    await new Promise((r) => setTimeout(r, 1200));
    try { child.kill("SIGKILL"); } catch {}
    await new Promise((r) => setTimeout(r, 400));

    const telemetry = collectDshTelemetry(path.join(dataDir, "dsh-home"));
    const evalRes = evaluateBenchmarkWorkflow(runRes.wf, runRes.resolvedTotal);

    report = {
      label: args.label,
      timestamp: new Date().toISOString(),
      provider: telemetry.provider || runRes.provider,
      model: telemetry.model || runRes.model,
      elapsedSec: Number((runRes.elapsedMs / 1000).toFixed(2)),
      timedOut: runRes.timedOut,
      sessionError: runRes.error,
      cdpErrors: cdp ? cdp.errors : [],
      telemetry,
      evaluation: evalRes,
      wfStats: {
        nodes: (runRes.wf.nodes || []).length,
        wires: (runRes.wf.wires || []).length,
        marks: (runRes.wf.marks || []).length,
        nodeKinds: (runRes.wf.nodes || []).map((n) => ({ id: n.id, kind: n.kind, title: n.title, batchLoop: !!n.batchLoop, parentSuperId: n.parentSuperId || "" })),
      },
      assistantPreview: runRes.assistantText,
    };

    if (args.out) {
      fs.writeFileSync(args.out, JSON.stringify(report, null, 2), "utf8");
    }
    console.log(JSON.stringify({
      label: report.label,
      provider: report.provider,
      model: report.model,
      elapsedSec: report.elapsedSec,
      steps: report.telemetry.steps,
      totalToolCalls: report.telemetry.totalToolCalls,
      toolCallCounts: report.telemetry.toolCallCounts,
      promptTokens: report.telemetry.promptTokens,
      inputTokens: report.telemetry.inputTokens,
      cacheReadTokens: report.telemetry.cacheReadTokens,
      outputTokens: report.telemetry.outputTokens,
      skillCalls: report.telemetry.skillCalls,
      passedChecks: `${evalRes.passedCount}/${evalRes.totalChecks}`,
      checks: evalRes.checks,
      lintErrors: evalRes.lint.errors,
      lintWarnings: evalRes.lint.warnings,
    }, null, 2));
  } finally {
    if (cdp) try { cdp.close(); } catch {}
    try { child.kill("SIGKILL"); } catch {}
    await new Promise((r) => setTimeout(r, 300));
    try { fs.rmSync(tempRoot, { recursive: true, force: true }); } catch {}
  }
}

main().catch((err) => {
  console.error("BENCH FAILED:", err);
  process.exit(1);
});
