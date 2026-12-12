#!/usr/bin/env node
/**
 * wf-lint.mjs — Static structural linter for MTNode workflows & canvas_edit plans.
 *
 * Usage:
 *   node wf-lint.mjs <workflow.json>
 *   node wf-lint.mjs --stdin < workflow.json
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const CTRL_KINDS = new Set([
  "control", "judge", "wait_file", "timer", "delayer",
  "sequencer", "gate", "splitter", "counter", "mutex",
]);
const PROC_CTRL_OUT = { proc_text: 1, proc_image: 1, agent_task: 1, moss_music: 3 };
const PARAM_PORT = 9001;

function parentOf(n) {
  return String((n && n.parentSuperId) || "");
}

function isBatchContainer(n) {
  return !!(n && n.kind === "super" && n.batchLoop && !n.db && !n.tool);
}

function isSmartAgent(n) {
  return !!(n && (n.kind === "agent_task" || (n.kind === "proc_text" && n.agent)));
}

function isSave(n) {
  return !!(
    n &&
    (n.kind === "save" || n.kind === "save_text" || n.kind === "save_image" || n.kind === "save_pdf")
  );
}

function wireFromIsControl(fromNode, fromIndex) {
  if (!fromNode) return false;
  if (CTRL_KINDS.has(fromNode.kind)) return true;
  const fi = Number(fromIndex || 0);
  if (typeof PROC_CTRL_OUT[fromNode.kind] === "number" && fi >= PROC_CTRL_OUT[fromNode.kind]) {
    return true;
  }
  if (fromNode.kind === "function") {
    const outs = Array.isArray(fromNode.outputs) ? fromNode.outputs : [];
    return fi >= outs.length;
  }
  if (isBatchContainer(fromNode)) {
    const outs = (fromNode.batchConfig && fromNode.batchConfig.outputs) || [{ id: "out_1" }];
    return fi >= outs.length;
  }
  return false;
}

/**
 * Lint an MTNode workflow JSON object ({ nodes, wires, marks, groups }).
 * @param {object} wf
 * @returns {{ ok: boolean, errors: string[], warnings: string[], stats: object }}
 */
export function lintWorkflow(wf) {
  const errors = [];
  const warnings = [];
  const doc = wf && typeof wf === "object" ? wf : {};
  const nodes = Array.isArray(doc.nodes) ? doc.nodes : [];
  const allWires = Array.isArray(doc.wires) ? doc.wires : [];
  const wires = allWires.filter((w) => w && !w.rel);

  const byId = new Map();
  const titleSeen = new Map();
  for (const n of nodes) {
    if (!n || !n.id) {
      errors.push("存在缺少 id 的节点");
      continue;
    }
    byId.set(n.id, n);
    const title = String(n.title || "").trim();
    if (!title) {
      errors.push(`节点 ${n.id} 缺少标题 (title)`);
    } else if (titleSeen.has(title)) {
      errors.push(`存在重复节点标题「${title}」(${titleSeen.get(title)} 与 ${n.id})`);
    } else {
      titleSeen.set(title, n.id);
    }
    if (n.kind === "split" || n.kind === "merge") {
      warnings.push(`节点「${title || n.id}」使用了旧版 ${n.kind}，建议改用 input_batch + super(batchLoop:true)`);
    }
    if ((n.kind === "input_text" || n.kind === "input_image") && n.batch) {
      warnings.push(`节点「${title || n.id}」启用了旧版隐式 batch 开关，建议改用 input_batch`);
    }
  }

  for (const w of wires) {
    const a = byId.get(w.from);
    const b = byId.get(w.to);
    if (!a || !b) {
      errors.push(`连线 ${w.id || "?"} 指向不存在的节点 (${w.from} -> ${w.to})`);
      continue;
    }
    if (w.from === w.to) {
      errors.push(`节点「${a.title || a.id}」存在自环连线`);
      continue;
    }
    const pa = parentOf(a);
    const pb = parentOf(b);
    const legal = pa === pb || pa === b.id || pb === a.id;
    if (!legal) {
      errors.push(
        `跨节点层违规直连: 「${a.title || a.id}」(${pa || "root"}) -> 「${b.title || b.id}」(${pb || "root"})，必须经边界端子逐层中转`,
      );
    }
  }

  let inputBatchCount = 0;
  let batchContainerCount = 0;
  let maxResolvedBatchSize = 0;

  for (const n of nodes) {
    if (!n || !n.id) continue;
    const lbl = n.title || n.id;

    if (n.kind === "input_batch") {
      inputBatchCount++;
      const inWires = wires.filter((w) => w.to === n.id);
      for (const w of inWires) {
        const src = byId.get(w.from);
        if (wireFromIsControl(src, w.fromIndex)) {
          errors.push(`批量清单「${lbl}」不能接入控制线（来自「${(src && src.title) || w.from}」）`);
        }
      }
      const manual = Array.isArray(n.items) ? n.items.filter((it) => it && it.enabled !== false).length : 0;
      if (inWires.length + manual === 0) {
        warnings.push(`批量清单「${lbl}」既无上游连线也无启用条目`);
      }
    }

    if (isBatchContainer(n)) {
      batchContainerCount++;
      const cfg = n.batchConfig || {};
      const ins = Array.isArray(cfg.inputs) ? cfg.inputs : [];
      const outs = Array.isArray(cfg.outputs) ? cfg.outputs : [];
      if (!ins.length) errors.push(`批量容器「${lbl}」缺少 batchConfig.inputs`);
      if (!outs.length) errors.push(`批量容器「${lbl}」缺少 batchConfig.outputs`);

      const inner = nodes.filter((c) => c && parentOf(c) === n.id);
      const innerIds = new Set(inner.map((c) => c.id));
      if (!inner.length) {
        errors.push(`批量容器「${lbl}」内部没有子节点 (parentSuperId="${n.id}")`);
      }

      const outerIn = wires.filter((w) => w.to === n.id && !innerIds.has(w.from));
      for (const w of outerIn) {
        const src = byId.get(w.from);
        const ti = Number(w.toIndex || 0);
        const isCtrl = wireFromIsControl(src, w.fromIndex);
        if (isCtrl && ti !== 0) {
          errors.push(`批量容器「${lbl}」的控制输入必须接端口 0（当前接了端口 ${ti}）`);
        } else if (!isCtrl && (ti < 1 || ti > ins.length)) {
          errors.push(`批量容器「${lbl}」外侧数据端口 toIndex=${ti} 越界（应为 1..${ins.length}）`);
        }
      }

      const bridgeIn = wires.filter((w) => w.from === n.id && innerIds.has(w.to));
      if (inner.length && !bridgeIn.length) {
        errors.push(`批量容器「${lbl}」未从边界输入端口(1..${ins.length})桥接到内部子节点`);
      }
      for (const w of bridgeIn) {
        const fi = Number(w.fromIndex || 0);
        if (fi < 0 || fi > ins.length) {
          errors.push(`批量容器「${lbl}」向内桥接 fromIndex=${fi} 越界（应为 0..${ins.length}）`);
        }
      }

      const sinkOut = wires.filter((w) => w.to === n.id && innerIds.has(w.from));
      if (inner.length && !sinkOut.length) {
        errors.push(`批量容器「${lbl}」未从内部最终节点回连到容器输出端子 (toIndex: 0)`);
      }
      for (const w of sinkOut) {
        const ti = Number(w.toIndex || 0);
        if (ti < 0 || ti > outs.length) {
          errors.push(`批量容器「${lbl}」内部汇流 toIndex=${ti} 越界（应为 0..${outs.length}）`);
        }
      }
    }

    if (n.kind === "function") {
      const ins = Array.isArray(n.inputs) ? n.inputs : [];
      const outs = Array.isArray(n.outputs) ? n.outputs : [];
      for (const w of wires) {
        if (w.to === n.id) {
          const ti = Number(w.toIndex || 0);
          if (ti !== PARAM_PORT && (ti < 0 || ti > ins.length)) {
            errors.push(`函数节点「${lbl}」入参端口 toIndex=${ti} 越界（0=控制, 1..${ins.length}=入参）`);
          }
        }
        if (w.from === n.id) {
          const fi = Number(w.fromIndex || 0);
          if (fi < 0 || fi > outs.length) {
            errors.push(`函数节点「${lbl}」输出端口 fromIndex=${fi} 越界（0..${outs.length - 1}=出参, ${outs.length}=控制）`);
          }
        }
      }
    }

    if (n.kind === "proc_text" || n.kind === "proc_image") {
      const prompt = String(n.prompt || "");
      const dataWires = wires.filter((w) => {
        if (w.to !== n.id || Number(w.toIndex) === PARAM_PORT) return false;
        const src = byId.get(w.from);
        return src && !wireFromIsControl(src, w.fromIndex);
      });
      for (const w of dataWires) {
        const src = byId.get(w.from);
        if (!src || !src.title) continue;
        if (!prompt.includes("@" + src.title)) {
          const hasTag =
            Array.isArray(src.tags) && src.tags.some((tg) => tg && prompt.includes("@" + tg));
          const hasTpl = isBatchContainer(src) && /\{\{[^}]+\}\}/.test(prompt);
          if (!hasTag && !hasTpl) {
            warnings.push(
              `节点「${lbl}」已连线「${src.title}」但 prompt 未包含 @${src.title}（${n.kind === "proc_image" ? "图像将不会被模型看到" : "上游正文不会按位置注入"}）`,
            );
          }
        }
      }
    }

    if (isSave(n)) {
      const inData = wires.filter(
        (w) => w.to === n.id && !wireFromIsControl(byId.get(w.from), w.fromIndex),
      );
      for (const w of inData) {
        const src = byId.get(w.from);
        if (isSmartAgent(src)) {
          errors.push(`保存节点「${lbl}」不能直接接在智能节点「${src.title || src.id}」之后`);
        }
      }
    }

    if (n.kind === "control") {
      if (n.ctrlAction === "clear") {
        warnings.push(`控制节点「${lbl}」使用了 ctrlAction=clear（不建议自动清空画布）`);
      }
      const outs = wires.filter((w) => w.from === n.id);
      if (!outs.length) {
        warnings.push(`控制节点「${lbl}」未连接任何下游目标`);
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    stats: {
      nodes: nodes.length,
      wires: allWires.length,
      marks: Array.isArray(doc.marks) ? doc.marks.length : 0,
      inputBatchCount,
      batchContainerCount,
      maxResolvedBatchSize,
    },
  };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const arg = process.argv[2];
  let raw = "";
  if (!arg || arg === "--stdin") {
    raw = readFileSync(0, "utf8");
  } else {
    raw = readFileSync(arg, "utf8");
  }
  const doc = JSON.parse(raw);
  const res = lintWorkflow(doc);
  console.log(JSON.stringify(res, null, 2));
  process.exit(res.ok ? 0 : 1);
}
