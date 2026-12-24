"use strict";
/**
 * director-sculta.js — 导演台 Sculta WASM 白模建模引擎（主进程纯 Node CommonJS）
 * ============================================================================
 * 零外部依赖，直接从 vendor/sculta/sculta.wasm 读取 WebAssembly 字节并实例化，
 * 支持在 app.asar 内运行。导出：
 *   - getSpec({ dialect, topic, gbnf })
 *   - buildPrevizScene({ scultaCode, unit, strict, projectDir, prefix, renderPreviewPng, previewSize, previewView })
 *
 * 坐标系说明：
 *   Sculta-Pipe 为 Z-up，导出的 .glb 自动转换为 glTF Y-up（米）。
 *   因此观察 bbox（Z-up）转为 Y-up 坐标为：(x, z, -y)。
 */

const fs = require("fs");
const path = require("path");
const scultaEdge = require("./vendor/sculta/sculta-edge.cjs");

const WASM_PATH = path.join(__dirname, "vendor", "sculta", "sculta.wasm");
let _enginePromise = null;

function ensureEngine() {
  if (!_enginePromise) {
    _enginePromise = (async () => {
      const wasmBytes = fs.readFileSync(WASM_PATH);
      return await scultaEdge.loadSculta(wasmBytes);
    })().catch((err) => {
      _enginePromise = null;
      throw err;
    });
  }
  return _enginePromise;
}

function safePrefix(prefix) {
  const s = String(prefix || "previz")
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 36);
  return s || "previz";
}

function writeAtomic(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = filePath + ".tmp." + process.pid + "." + Date.now() + "." + Math.random().toString(36).slice(2, 6);
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, filePath);
}

function scultaBboxToYUp(bboxMin, bboxMax) {
  if (!Array.isArray(bboxMin) || !Array.isArray(bboxMax)) {
    return { min: [-1, 0, -1], max: [1, 2, 1], center: [0, 1, 0], radius: 2.2 };
  }
  const minX = Number(bboxMin[0]) || 0;
  const maxX = Number(bboxMax[0]) || 0;
  const minY = Number(bboxMin[1]) || 0;
  const maxY = Number(bboxMax[1]) || 0;
  const minZ = Number(bboxMin[2]) || 0;
  const maxZ = Number(bboxMax[2]) || 0;
  // Sculta Z-up -> glTF Y-up: (x, z, -y)
  const yMin = [minX, minZ, -maxY];
  const yMax = [maxX, maxZ, -minY];
  const center = [
    (yMin[0] + yMax[0]) / 2,
    (yMin[1] + yMax[1]) / 2,
    (yMin[2] + yMax[2]) / 2,
  ];
  const dx = yMax[0] - yMin[0];
  const dy = yMax[1] - yMin[1];
  const dz = yMax[2] - yMin[2];
  const radius = Math.max(0.5, Math.sqrt(dx * dx + dy * dy + dz * dz) / 2);
  const r2 = (v) => Math.round(v * 1000) / 1000;
  return {
    min: yMin.map(r2),
    max: yMax.map(r2),
    center: center.map(r2),
    radius: r2(radius),
  };
}

async function getSpec(opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  try {
    const engine = await ensureEngine();
    if (o.topic && String(o.topic).trim()) {
      const topic = String(o.topic).trim();
      return { ok: true, topic, spec: engine.specTopic(topic) };
    }
    const spec = engine.spec({
      dialect: o.dialect || "pipe",
      gbnf: !!o.gbnf,
    });
    return { ok: true, dialect: o.dialect || "pipe", gbnf: !!o.gbnf, spec };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

async function buildPrevizScene(opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  const scultaCode = String(o.scultaCode || "").trim();
  if (!scultaCode) {
    return { ok: false, error: "Sculta-Pipe 建模代码不能为空" };
  }
  const projectDir = String(o.projectDir || "").trim();
  if (!projectDir) {
    return { ok: false, error: "缺少 projectDir" };
  }

  let engine;
  try {
    engine = await ensureEngine();
  } catch (e) {
    return { ok: false, error: "加载 Sculta WASM 失败：" + String((e && e.message) || e) };
  }

  const session = engine.createSession();
  try {
    const unit = String(o.unit || "m").trim() || "m";
    try { session.setUnit(unit); } catch (_) {}

    const strict = o.strict !== false;
    const obs = session.eval(scultaCode, { strict, unit });
    if (!obs || obs.ok === false) {
      return {
        ok: false,
        error: (obs && obs.text) || "Sculta 建模脚本执行失败",
        warnings: (obs && obs.warnings) || [],
        elapsedMs: (obs && obs.elapsed_ms) || 0,
      };
    }

    const partsObj = obs.parts && typeof obs.parts === "object" ? obs.parts : {};
    const parts = [];
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const [name, inv] of Object.entries(partsObj)) {
      if (!inv || typeof inv !== "object") continue;
      const bMin = Array.isArray(inv.bbox_min) ? inv.bbox_min : [0, 0, 0];
      const bMax = Array.isArray(inv.bbox_max) ? inv.bbox_max : [0, 0, 0];
      minX = Math.min(minX, Number(bMin[0]) || 0);
      minY = Math.min(minY, Number(bMin[1]) || 0);
      minZ = Math.min(minZ, Number(bMin[2]) || 0);
      maxX = Math.max(maxX, Number(bMax[0]) || 0);
      maxY = Math.max(maxY, Number(bMax[1]) || 0);
      maxZ = Math.max(maxZ, Number(bMax[2]) || 0);
      parts.push({
        name,
        verts: Number(inv.verts) || 0,
        tris: Number(inv.tris) || 0,
        watertight: !!inv.watertight,
        bbox_min: bMin.map((n) => Math.round((Number(n) || 0) * 1000) / 1000),
        bbox_max: bMax.map((n) => Math.round((Number(n) || 0) * 1000) / 1000),
        size: Array.isArray(inv.size) ? inv.size.map((n) => Math.round((Number(n) || 0) * 1000) / 1000) : [0, 0, 0],
      });
    }

    const bbox = Number.isFinite(minX)
      ? { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] }
      : { min: [-1, -1, 0], max: [1, 1, 2] };
    const yup = scultaBboxToYUp(bbox.min, bbox.max);

    let glbBytes;
    if (parts.length >= 1) {
      try {
        glbBytes = session.exportSceneBytes("glb");
      } catch (_) {
        glbBytes = session.exportBytes("glb");
      }
    } else {
      glbBytes = session.exportBytes("glb");
    }

    if (!glbBytes || !glbBytes.length) {
      return { ok: false, error: "Sculta 未导出有效 GLB 模型字节" };
    }

    const ts = Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 5);
    const pfx = safePrefix(o.prefix || "previz");
    const outDir = path.join(path.resolve(projectDir), "media", "previz");
    const glbPath = path.join(outDir, `${pfx}_${ts}.glb`);
    writeAtomic(glbPath, Buffer.from(glbBytes));

    let pngPath = "";
    if (o.renderPreviewPng !== false) {
      try {
        const size = Math.max(128, Math.min(1024, Math.round(Number(o.previewSize) || 512)));
        const view = String(o.previewView || "iso");
        const pngBytes = parts.length >= 1
          ? session.exportScenePngBytes(size, view)
          : session.exportBytes("png", { size, view });
        if (pngBytes && pngBytes.length) {
          pngPath = path.join(outDir, `${pfx}_${ts}_sculta.png`);
          writeAtomic(pngPath, Buffer.from(pngBytes));
        }
      } catch (_) {}
    }

    let lint = null;
    try {
      const lr = session.lint();
      if (lr && typeof lr === "object") {
        lint = {
          clean: !!lr.clean,
          findings: Array.isArray(lr.findings) ? lr.findings.slice(0, 12) : [],
          text: String(lr.text || ""),
        };
      }
    } catch (_) {}

    return {
      ok: true,
      glbPath,
      pngPath,
      glbBytes: glbBytes.length,
      unit,
      parts,
      bbox,
      gltfCenterYUp: yup.center,
      gltfRadius: yup.radius,
      gltfBboxYUp: { min: yup.min, max: yup.max },
      booleanApproximate: !!obs.boolean_approximate,
      warnings: Array.isArray(obs.warnings) ? obs.warnings : [],
      lint,
      elapsedMs: Number(obs.elapsed_ms) || 0,
      text: String(obs.text || ""),
    };
  } catch (e) {
    return {
      ok: false,
      error: String((e && e.message) || e),
    };
  } finally {
    try { session.free(); } catch (_) {}
  }
}

module.exports = {
  WASM_PATH,
  ensureEngine,
  getSpec,
  buildPrevizScene,
  scultaBboxToYUp,
};
