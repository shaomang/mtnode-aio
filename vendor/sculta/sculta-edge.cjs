/**
 * sculta-3d/edge — Zero-dependency, pure Web-standard WebAssembly API for Sculta.
 *
 * Works in Cloudflare Workers, Vercel Edge, Netlify Edge, Fastly Compute,
 * Deno Deploy, Supabase Edge Functions, browsers, Web Workers, Bun, and Node.js.
 * Contains zero Node.js built-in imports.
 */

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8");

let defaultEnginePromise = null;
let defaultFileLoader = null;
let defaultWasmModule = null;
const moduleEngineCache = new WeakMap();

/** @internal Registered by lib/index.mjs for Node.js/Bun/Deno local file loading. */
function _setDefaultFileLoader(fn) {
  defaultFileLoader = fn;
}

/** @internal Registered by lib/workerd.mjs for zero-boilerplate Cloudflare Workers. */
function _setDefaultWasmModule(mod) {
  defaultWasmModule = mod;
}

function evictEngine(engine) {
  if (engine._evict) {
    engine._evict();
  }
}

function parseDialectCode(dialect) {
  const norm = String(dialect ?? "pipe").trim().toLowerCase();
  if (norm === "pipe" || norm === "sculta-pipe" || norm === "a" || norm === "default") {
    return 0;
  }
  if (norm === "compact" || norm === "dsl" || norm === "sculta-dsl" || norm === "b") {
    return 1;
  }
  throw new Error(`unknown dialect '${dialect}' (use 'pipe' or 'compact')`);
}

// Preview sizes cross a u32 WASM boundary. Preserve zero as the default sentinel.
function previewSize(size) {
  if (!Number.isInteger(size) || size < 0 || size > 0xffffffff) {
    throw new RangeError("Sculta preview size must be a non-negative 32-bit integer");
  }
  return size;
}

function nowMs() {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

class ScultaEngine {
  constructor(instance, onTrap = null) {
    this.exports = instance.exports;
    if (typeof this.exports.sculta_boolean_nudge_policy_version !== "function" ||
        this.exports.sculta_boolean_nudge_policy_version() !== 2) {
      throw new Error("SCULTA_WASM_POLICY_MISMATCH: rebuild WASM from the matching source");
    }
    this.memory = instance.exports.memory;
    if (!(this.memory instanceof WebAssembly.Memory)) {
      throw new TypeError("WASM instance is missing Sculta engine export 'memory'");
    }
    if (typeof this.exports.sculta_session_new !== "function") {
      throw new TypeError("WASM instance is missing Sculta engine export 'sculta_session_new'");
    }
    this._evict = onTrap;
    this._trapped = false;
  }

  _run(fn) {
    try {
      return fn();
    } catch (err) {
      // Rust wasm32-unknown-unknown aborts on trap/OOM, which can leave RefCell
      // state poisoned. Mark trapped and evict this cached instance so the next request recovers cleanly.
      if (typeof WebAssembly !== "undefined" && err instanceof WebAssembly.RuntimeError) {
        this._trapped = true;
        evictEngine(this);
      }
      throw err;
    }
  }

  _withUtf8(str, fn) {
    return this._withBytes(encoder.encode(str ?? ""), fn);
  }

  _withBytes(bytes, fn) {
    return this._run(() => {
      const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes ?? 0);
      const ptr = this.exports.sculta_alloc(buf.length);
      try {
        if (buf.length > 0) {
          new Uint8Array(this.memory.buffer, ptr, buf.length).set(buf);
        }
        return fn(ptr, buf.length);
      } catch (err) {
        if (typeof WebAssembly !== "undefined" && err instanceof WebAssembly.RuntimeError) {
          this._trapped = true;
        }
        throw err;
      } finally {
        if (!this._trapped) {
          this.exports.sculta_dealloc(ptr, buf.length);
        }
      }
    });
  }

  _readResultBytes() {
    return this._run(() => {
      const ptr = this.exports.sculta_result_ptr();
      const len = this.exports.sculta_result_len();
      const isErr = this.exports.sculta_result_is_err() !== 0;
      const copy = new Uint8Array(this.memory.buffer, ptr, len).slice();
      if (isErr) {
        throw new Error(decoder.decode(copy));
      }
      return copy;
    });
  }

  _readResultString() {
    return decoder.decode(this._readResultBytes());
  }

  /** Return the compact language reference or formal GBNF grammar. */
  spec({ dialect = "pipe", gbnf = false } = {}) {
    return this._run(() => {
      const d = parseDialectCode(dialect);
      this.exports.sculta_spec(d, gbnf ? 1 : 0);
      return this._readResultString();
    });
  }

  /** Return progressive on-demand domain spec (`deform|curves|uv|remesh|scene`). */
  specTopic(topic) {
    return this._withUtf8(topic, (ptr, len) => {
      this.exports.sculta_spec_topic(ptr, len);
      return this._readResultString();
    });
  }

  /** Create a stateful transactional 3D modeling session. */
  createSession() {
    const id = this._run(() => this.exports.sculta_session_new());
    return new ScultaSession(this, id);
  }
}

class ScultaSession {
  constructor(engine, id) {
    this._engine = engine;
    this._id = id;
    this._freed = false;
  }

  _checkOpen() {
    if (this._freed) {
      throw new Error("ScultaSession has been freed");
    }
  }

  /** Set the session model unit (`m`, `cm`, `mm`, `um`, `in`, `ft`). */
  setUnit(unit) {
    this._checkOpen();
    return this._engine._withUtf8(String(unit), (up, ul) => {
      this._engine.exports.sculta_session_set_unit(this._id, up, ul);
      return this._engine._readResultString();
    });
  }

  /** Attach an in-memory binary asset (`.glb`, `.obj`, `.stl`) for `load("name")` calls in WASM. */
  insertAsset(name, bytes) {
    this._checkOpen();
    return this._engine._withUtf8(String(name), (np, nl) =>
      this._engine._withBytes(bytes, (dp, dl) => {
        this._engine.exports.sculta_session_insert_asset(this._id, np, nl, dp, dl);
        return this._engine._readResultString();
      })
    );
  }

  /** Evaluate Sculta-Pipe (or compact) code transactionally; returns parsed Observation. */
  eval(code, { dialect = "pipe", strict = true, unit } = {}) {
    this._checkOpen();
    const d = parseDialectCode(dialect);
    const t0 = nowMs();
    this._engine._withUtf8(code, (ptr, len) => {
      if (unit == null) {
        this._engine.exports.sculta_session_eval(this._id, ptr, len, d, strict ? 1 : 0);
      } else {
        this._engine._withUtf8(String(unit), (up, ul) =>
          this._engine.exports.sculta_session_eval_with_unit(this._id, ptr, len, d, strict ? 1 : 0, up, ul)
        );
      }
    });
    const obs = JSON.parse(this._engine._readResultString());
    const ms = nowMs() - t0;
    obs.elapsed_ms = Number(ms.toFixed(2));
    if (typeof obs.text === "string") {
      obs.text = obs.text.replace("[0.00ms]", `[${ms.toFixed(2)}ms]`);
    }
    return obs;
  }

  /** Inspect current scene state without mutating it. */
  inspect() {
    this._checkOpen();
    this._engine._run(() => this._engine.exports.sculta_session_inspect(this._id));
    return JSON.parse(this._engine._readResultString());
  }

  /** Inspect a single named part's invariants, tags, and sync status. */
  inspectPart(part) {
    this._checkOpen();
    return this._engine._withUtf8(String(part || ""), (pp, pl) => {
      this._engine.exports.sculta_session_inspect_part(this._id, pp, pl);
      return this._engine._readResultString();
    });
  }

  /** Return `{ rev, stale_render, stale_export, text }` sync freshness status. */
  syncStatus() {
    this._checkOpen();
    this._engine._run(() => this._engine.exports.sculta_session_sync_status(this._id));
    return JSON.parse(this._engine._readResultString());
  }

  /** Run deterministic Layer A craftsmanship lint & pairwise assembly contact graph. */
  lint({ includeRawBox = false } = {}) {
    this._checkOpen();
    this._engine._run(() =>
      this._engine.exports.sculta_session_lint(this._id, includeRawBox ? 1 : 0)
    );
    return JSON.parse(this._engine._readResultString());
  }

  /** Copy-on-write state control: checkpoint | rollback | undo | reset. */
  tx(action, tag = "") {
    this._checkOpen();
    return this._engine._withUtf8(action, (ap, al) =>
      this._engine._withUtf8(tag ?? "", (tp, tl) => {
        this._engine.exports.sculta_session_tx(this._id, ap, al, tp, tl);
        return this._engine._readResultString();
      })
    );
  }

  /** Export bytes for .glb, .step, .3mf, .stl, .obj, .svg, or .png (quad|front|back|right|left|top|iso). */
  exportBytes(format, { part = "", size = 512, view = "quad" } = {}) {
    this._checkOpen();
    const normFmt = String(format ?? "").replace(/^\./, "").toLowerCase();
    const normView = String(view ?? "quad").trim();
    const sizeArg = normFmt === "png" ? previewSize(size) : 0;
    if (
      normFmt === "png" &&
      normView.toLowerCase() !== "quad" &&
      typeof this._engine.exports.sculta_session_export_png_view === "function"
    ) {
      if (typeof this._engine.exports.sculta_session_export_view_png === "function") {
        return this.exportViewPngBytes({ part, size, view: normView });
      }
      return this._engine._withUtf8(part || "", (pp, pl) =>
        this._engine._withUtf8(normView, (vp, vl) => {
          this._engine.exports.sculta_session_export_png_view(this._id, pp, pl, vp, vl, sizeArg);
          return this._engine._readResultBytes();
        })
      );
    }
    return this._engine._withUtf8(format, (ep, el) =>
      this._engine._withUtf8(part || "", (pp, pl) => {
        this._engine.exports.sculta_session_export(this._id, ep, el, pp, pl, sizeArg);
        return this._engine._readResultBytes();
      })
    );
  }

  /** Export all named scene parts as bytes (`.glb` default; also `.obj`, `.3mf`, `.stl`, `.step`, `.svg`, `.png`). */
  exportSceneBytes(format = "glb") {
    this._checkOpen();
    const ext = String(format ?? "glb").replace(/^\./, "").toLowerCase();
    if (ext === "glb" || !this._engine.exports.sculta_session_export_scene_format) {
      if (ext !== "glb") {
        throw new Error(`multi-part scene export for '.${ext}' requires updated WASM binary`);
      }
      this._engine._run(() => this._engine.exports.sculta_session_export_scene(this._id));
      return this._engine._readResultBytes();
    }
    return this._engine._withUtf8(ext, (ep, el) => {
      this._engine.exports.sculta_session_export_scene_format(this._id, ep, el);
      return this._engine._readResultBytes();
    });
  }

  /** Render a studio PNG preview (`quad|front|back|right|left|top|iso`) of all named scene parts combined. */
  exportScenePngBytes(size = 512, view = "quad") {
    this._checkOpen();
    const sizeArg = previewSize(size);
    const normView = String(view ?? "quad").trim();
    if (
      normView.toLowerCase() !== "quad" &&
      typeof this._engine.exports.sculta_session_export_scene_png_view === "function"
    ) {
      if (typeof this._engine.exports.sculta_session_export_view_png === "function") {
        return this.exportViewPngBytes({ scene: true, size, view: normView });
      }
      return this._engine._withUtf8(normView, (vp, vl) => {
        this._engine.exports.sculta_session_export_scene_png_view(this._id, vp, vl, sizeArg);
        return this._engine._readResultBytes();
      });
    }
    this._engine._run(() =>
      this._engine.exports.sculta_session_export_scene_png(this._id, sizeArg)
    );
    return this._engine._readResultBytes();
  }

  /** Render a named view (`quad|front|back|right|left|top|iso`) PNG for a part or the full scene. */
  exportViewPngBytes({
    part = "", size = 512, view = "quad", scene = false, markRendered = true,
    transparent = false, labels = true,
  } = {}) {
    this._checkOpen();
    const sizeArg = previewSize(size);
    const render = this._engine.exports.sculta_session_export_view_png_opts;
    if (!render && (transparent || !labels)) {
      throw new Error("PNG background and label options require an updated sculta.wasm");
    }
    if (!render && !markRendered) {
      if (scene && typeof this._engine.exports.sculta_session_export_scene_png_view === "function") {
        return this._engine._withUtf8(view || "quad", (vp, vl) => {
          this._engine.exports.sculta_session_export_scene_png_view(this._id, vp, vl, sizeArg);
          return this._engine._readResultBytes();
        });
      }
      if (!scene && typeof this._engine.exports.sculta_session_export_png_view === "function") {
        return this._engine._withUtf8(part || "", (pp, pl) =>
          this._engine._withUtf8(view || "quad", (vp, vl) => {
            this._engine.exports.sculta_session_export_png_view(this._id, pp, pl, vp, vl, sizeArg);
            return this._engine._readResultBytes();
          })
        );
      }
    }
    return this._engine._withUtf8(part || "", (pp, pl) =>
      this._engine._withUtf8(view || "quad", (vp, vl) => {
        if (render) {
          render(this._id, pp, pl, sizeArg, vp, vl,
            scene ? 1 : 0, transparent ? 1 : 0, labels ? 0 : 1, markRendered ? 1 : 0);
        } else {
          this._engine.exports.sculta_session_export_view_png(this._id, pp, pl, sizeArg, vp, vl, scene ? 1 : 0);
        }
        return this._engine._readResultBytes();
      })
    );
  }

  /** Whether the loaded WASM module supports deferred render-freshness tracking. */
  canMarkRendered() {
    return typeof this._engine.exports.sculta_session_mark_rendered === "function";
  }

  /** Record that the current scene revision has been visually rendered (e.g. after writing a PNG). */
  markRendered() {
    this._checkOpen();
    if (typeof this._engine.exports.sculta_session_mark_rendered === "function") {
      this._engine._run(() => this._engine.exports.sculta_session_mark_rendered(this._id));
      this._engine._readResultString();
    }
  }

  /** Render a 1200x900 engineering SVG blueprint of all named scene parts combined. */
  exportSceneSvg() {
    this._checkOpen();
    this._engine._run(() => this._engine.exports.sculta_session_export_scene_svg(this._id));
    return this._engine._readResultString();
  }

  /** Compute MeshInvariants JSON for the current or named part. */
  invariants(part = "") {
    this._checkOpen();
    this._engine._withUtf8(part || "", (pp, pl) => {
      this._engine.exports.sculta_session_invariants(this._id, pp, pl);
    });
    return JSON.parse(this._engine._readResultString());
  }

  /** Compile (lazily cached) geometric facts (planes, bores/bosses, symmetry, wall thickness) for a part. */
  features(part = "") {
    this._checkOpen();
    this._engine._withUtf8(part || "", (pp, pl) => {
      this._engine.exports.sculta_session_features(this._id, pp, pl);
    });
    return JSON.parse(this._engine._readResultString());
  }

  /** Free session memory in the WASM heap. */
  free() {
    if (!this._freed) {
      this._freed = true;
      if (!this._engine._trapped) {
        this._engine._run(() => this._engine.exports.sculta_session_free(this._id));
      }
    }
  }
}

function isWebUrl(source) {
  if (source instanceof URL) {
    return source.protocol !== "file:";
  }
  if (typeof source === "string") {
    return /^(?:https?|blob|data):/i.test(source);
  }
  return false;
}

async function instantiateFromResponse(res) {
  if (!res.ok) {
    throw new Error(`Failed to fetch Sculta WASM (${res.status} ${res.statusText})`);
  }
  // Some runtimes accept only this exact header for streaming compilation.
  const contentType = res.headers.get("content-type");
  if (
    typeof WebAssembly.instantiateStreaming === "function" &&
    contentType === "application/wasm"
  ) {
    const { instance } = await WebAssembly.instantiateStreaming(res, {});
    return new ScultaEngine(instance);
  }
  const bytes = await res.arrayBuffer();
  const { instance } = await WebAssembly.instantiate(bytes, {});
  return new ScultaEngine(instance);
}

async function instantiateSource(rawSource) {
  const source = await rawSource;

  if (source instanceof ScultaEngine) {
    return source;
  }
  if (source instanceof WebAssembly.Instance) {
    return new ScultaEngine(source);
  }
  if (source instanceof WebAssembly.Module) {
    // Pre-compiled WebAssembly.Module path (Cloudflare Workers, Vercel Edge, Fastly, etc.)
    const instance = await WebAssembly.instantiate(source, {});
    return new ScultaEngine(instance);
  }
  if (source instanceof ArrayBuffer || ArrayBuffer.isView(source)) {
    const { instance } = await WebAssembly.instantiate(source, {});
    return new ScultaEngine(instance);
  }
  if (typeof Response !== "undefined" && source instanceof Response) {
    return instantiateFromResponse(source);
  }

  // String / URL / omitted default
  if (source != null) {
    if (!isWebUrl(source) && defaultFileLoader) {
      const bytes = await defaultFileLoader(source);
      if (bytes) {
        const { instance } = await WebAssembly.instantiate(bytes, {});
        return new ScultaEngine(instance);
      }
    }
    if (typeof fetch === "function") {
      return instantiateFromResponse(await fetch(source));
    }
    throw new Error(
      `Cannot load Sculta WASM from "${source}" in this runtime. Pass a WebAssembly.Module, Uint8Array, ArrayBuffer, or Response.`
    );
  }

  // Default source (no argument passed)
  if (defaultFileLoader) {
    const bytes = await defaultFileLoader(undefined);
    if (bytes) {
      const { instance } = await WebAssembly.instantiate(bytes, {});
      return new ScultaEngine(instance);
    }
  }
  if (typeof fetch === "function") {
    try {
      const defaultUrl = new URL("../wasm/sculta.wasm", null);
      return await instantiateFromResponse(await fetch(defaultUrl));
    } catch (err) {
      throw new Error(
        `Sculta WASM could not be auto-loaded in this runtime (${err instanceof Error ? err.message : String(err)}). ` +
          `Pass a pre-compiled WebAssembly.Module (e.g. \`import wasm from "sculta-3d/wasm"; await loadSculta(wasm)\`), Uint8Array, Response, or URL.`
      );
    }
  }
  throw new Error(
    `Sculta WASM could not be auto-loaded in this runtime. ` +
      `Pass a WebAssembly.Module (e.g. \`import wasm from "sculta-3d/wasm"; await loadSculta(wasm)\`), Uint8Array, ArrayBuffer, or Response.`
  );
}

/**
 * Load and instantiate the Sculta WASM engine (cached by default).
 *
 * Accepts a pre-compiled `WebAssembly.Module` (Cloudflare Workers / Edge),
 * `WebAssembly.Instance`, `Uint8Array` / `ArrayBuffer`, `Response` (or `fetch()` Promise),
 * `URL` / path string, or omitted to auto-load bundled `wasm/sculta.wasm`.
 */
async function loadSculta(wasmSource, { fresh = false } = {}) {
  if (!fresh && wasmSource == null && defaultEnginePromise) {
    return defaultEnginePromise;
  }

  let effectiveSource = wasmSource ?? defaultWasmModule;
  if (effectiveSource != null && typeof effectiveSource.then === "function") {
    effectiveSource = await effectiveSource;
  }

  if (!fresh) {
    if (wasmSource == null && defaultEnginePromise) {
      return defaultEnginePromise;
    }
    if (effectiveSource instanceof WebAssembly.Module) {
      const cached = moduleEngineCache.get(effectiveSource);
      if (cached) return cached;
    }
  }

  let loader;
  const evict = () => {
    if (defaultEnginePromise === loader) defaultEnginePromise = null;
    if (
      effectiveSource instanceof WebAssembly.Module &&
      moduleEngineCache.get(effectiveSource) === loader
    ) {
      moduleEngineCache.delete(effectiveSource);
    }
  };

  loader = instantiateSource(effectiveSource).then((engine) => {
    if (!fresh && !(effectiveSource instanceof ScultaEngine)) {
      engine._evict = evict;
    }
    return engine;
  });

  if (!fresh) {
    if (effectiveSource instanceof WebAssembly.Module) {
      moduleEngineCache.set(effectiveSource, loader);
      if (wasmSource == null && !defaultEnginePromise) {
        defaultEnginePromise = loader;
      }
    } else if (wasmSource == null) {
      defaultEnginePromise = loader;
    }
    loader.catch(evict);
  }

  return loader;
}

async function acquireHealthyEngine(wasmSource) {
  let engine = await loadSculta(wasmSource);
  if (engine._trapped) {
    engine = await loadSculta(wasmSource, { fresh: true });
  }
  return engine;
}

/** One-shot helper: evaluate Sculta-Pipe script and return Observation. */
async function evalPipe(code, opts = {}) {
  const engine = await acquireHealthyEngine(opts.wasm);
  const s = engine.createSession();
  try {
    return s.eval(code, opts);
  } finally {
    s.free();
  }
}

/** One-shot helper: evaluate script and export binary bytes (.glb/.step/.3mf/.stl/.obj/.svg/.png). */
async function exportMesh(code, format = "glb", opts = {}) {
  if (opts.scene && opts.part) {
    throw new Error("Choose 'part' or 'scene=true' for export, not both");
  }
  const engine = await acquireHealthyEngine(opts.wasm);
  const s = engine.createSession();
  try {
    const obs = s.eval(code, opts);
    if (obs.boolean_approximate !== false) {
      throw new Error("SCULTA_BOOLEAN_APPROXIMATE: use a session to review the shifted Boolean before exporting bytes");
    }
    if (opts.scene) {
      const ext = String(format ?? "glb").replace(/^\./, "").toLowerCase();
      if (ext === "png") return s.exportScenePngBytes(opts.size ?? 512, opts.view ?? "quad");
      if (ext === "svg") return encoder.encode(s.exportSceneSvg());
      return s.exportSceneBytes(ext);
    }
    return s.exportBytes(format, opts);
  } finally {
    s.free();
  }
}

/** One-shot helper: evaluate script and render a 4-view studio PNG (Uint8Array). */
async function renderPng(code, size = 512, opts = {}) {
  return exportMesh(code, "png", { ...opts, size });
}

/** One-shot helper: evaluate script and render a 1200x900 engineering SVG blueprint string. */
async function drawSvg(code, opts = {}) {
  const bytes = await exportMesh(code, "svg", opts);
  return decoder.decode(bytes);
}

/** Return the compact language reference or formal GBNF grammar. */
async function getSpec(opts = {}) {
  const engine = await loadSculta(opts.wasm);
  return engine.spec(opts);
}

/** Return progressive on-demand domain spec (`deform|curves|uv|remesh|scene`). */
async function getSpecTopic(topic, opts = {}) {
  const engine = await loadSculta(opts.wasm);
  return engine.specTopic(topic);
}

module.exports = { _setDefaultFileLoader, _setDefaultWasmModule, ScultaEngine, ScultaSession, loadSculta, evalPipe, exportMesh, renderPng, drawSvg, getSpec, getSpecTopic };
