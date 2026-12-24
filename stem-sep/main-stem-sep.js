"use strict";
/**
 * stem-sep/main-stem-sep.js — 音频分轨分离本地插件宿主（audio.cpp · HT-Demucs 6 轨 / DeFormer / BS-RoFormer SW）。
 * 端口：8793；引擎：audiocpp_server.exe。
 */
const fs = require("fs");
const path = require("path");
const installHost = require("../plugins/main-install.js");
const selfcheck = require("../plugins/plugin-selfcheck.js");
const clients = require("../music-common/engine-clients.js");
const { createNativeMusicHost, detectAudiocppBackend } = require("../music-common/native-music-host.js");

const PLUGIN_ID = "stem-sep-local";
const DEFAULT_PORT = 8793;

const MODEL_SPECS = [
  { id: "htdemucs", family: "htdemucs_6stems", rel: "models/htdemucs/htdemucs-6stems-f16.gguf", label: "HT-Demucs 6 轨（55MB · 默认）" },
  { id: "deformer_s", family: "deformer", rel: "models/deformer/deformer-s-f32.gguf", label: "DeFormer S（184MB · 选装）" },
  { id: "deformer_m", family: "deformer", rel: "models/deformer/deformer-m-f32.gguf", label: "DeFormer M（610MB · 选装）" },
  { id: "bs_roformer_sw", family: "bs_roformer", rel: "models/bs-roformer-sw/bs-roformer-sw-f16.gguf", label: "BS-RoFormer SW（350MB · 选装）" },
];

const STEM_KEYS = ["vocals", "accompaniment", "drums", "bass", "guitar", "piano", "other"];

function availableModels(installDir) {
  return MODEL_SPECS.filter((m) => fs.existsSync(path.join(installDir, m.rel))).map((m) => ({
    id: m.id,
    family: m.family,
    path: path.join(installDir, m.rel),
    task: "sep",
    mode: "offline",
  }));
}

function writeServerConfig(cfg, installDir, port, exe) {
  const models = availableModels(installDir);
  if (!models.length) throw new Error("未找到任何分轨模型权重（默认 htdemucs-6stems-f16.gguf）");
  const backend = detectAudiocppBackend(cfg, exe);
  const cfgObj = {
    host: "127.0.0.1",
    port,
    backend,
    lazy_load: true,
    max_loaded_models: 1,
    models,
  };
  const out = path.join(installDir, "server.json");
  fs.writeFileSync(out, JSON.stringify(cfgObj, null, 2), "utf8");
  return out;
}

const host = createNativeMusicHost({
  pluginId: PLUGIN_ID,
  ipcPrefix: "stemsep",
  title: "音频分轨分离",
  subtitle: "audio.cpp · HT-Demucs 6 轨 / DeFormer S·M / BS-RoFormer SW",
  consoleHint: "audio.cpp (audiocpp_server.exe) · 端口 8793 · 免 Python，6 轨 / 2 轨高质量分离",
  packDirName: "stem-sep-pack",
  dataSubdir: "stem-sep-local",
  engineKind: "audiocpp",
  exeName: "audiocpp_server.exe",
  defaultPort: DEFAULT_PORT,
  diskHintGb: 3,
  lockKind: "audio_stem_sep",
  installSkill: "stem-sep-local-install",
  defaultOptions: { sepModel: "htdemucs" },
  variants: MODEL_SPECS.map((m) => ({ id: m.id, label: m.label, desc: m.rel })),
  isWeightsReady(installDir) {
    return availableModels(installDir).length > 0;
  },
  listInstalledModels: availableModels,
  buildLaunchSpec(cfg, installDir, port, exe) {
    const cfgPath = writeServerConfig(cfg, installDir, port, exe);
    const logPath = path.join(host.pluginRoot(), "console.log");
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    return {
      args: ["--config", cfgPath, "--no-ui", "--log", "--log-file", logPath],
      cwd: path.dirname(exe),
    };
  },
  async executeRun(ctx, params) {
    const audioPath = String(params.audioPath || "").trim();
    if (!audioPath || !fs.existsSync(audioPath)) {
      return { ok: false, error: "audio_missing", message: "未找到输入音频文件" };
    }
    const conv = await clients.ensureWavForEngine(audioPath, ctx.tmpDir, {
      sampleRate: 44100,
      channels: 2,
      dataDir: ctx.dataDir,
    });
    if (conv.temp) ctx.registerCleanup(conv.cleanup);

    const modelId = String(params.sepModel || ctx.cfg.sepModel || "htdemucs");
    const outDir = params.outputDir
      ? String(params.outputDir)
      : path.join(ctx.assetDirFor(params.workflowId || "default"), "stems-" + Date.now());
    fs.mkdirSync(outDir, { recursive: true });

    const req = { audio: conv.path };
    if (modelId.startsWith("deformer") && Number.isFinite(Number(params.overlapSeconds))) {
      req.overlap_seconds = Math.max(0, Math.min(3.9, Number(params.overlapSeconds)));
    }
    if (modelId === "bs_roformer_sw" && [1, 2, 4, 8].includes(Number(params.numOverlap))) {
      req.num_overlap = Number(params.numOverlap);
    }

    ctx.onProgress({ pct: 15, message: `Separating stems (${modelId})...` });
    const res = await clients.audiocppRunTask(ctx.baseUrl, modelId, req, {
      signal: ctx.signal,
      onReq: ctx.onReq,
    });

    const stems = {};
    // audio.cpp v0.9.6 返回 named_audio_outputs: [{ id, audio: "<base64 wav>", sample_rate, channels }]
    const namedOutputs = Array.isArray(res.named_audio_outputs) ? res.named_audio_outputs : [];
    for (const item of namedOutputs) {
      const id = String((item && item.id) || "").toLowerCase();
      if (!id) continue;
      const bytes = clients.readArtifactBytes(item);
      if (!bytes || !bytes.length) continue;
      const normKey = id === "no_vocals" || id === "instrumental" ? "accompaniment" : id;
      const outFile = path.join(outDir, normKey + ".wav");
      fs.writeFileSync(outFile, bytes);
      stems[normKey] = outFile;
    }
    const artifacts = Array.isArray(res.artifacts) ? res.artifacts : [];
    for (const art of artifacts) {
      const id = String((art && art.id) || "").toLowerCase();
      if (!id) continue;
      const bytes = clients.readArtifactBytes(art);
      if (!bytes || !bytes.length) continue;
      const normKey = id === "no_vocals" || id === "instrumental" ? "accompaniment" : id;
      const outFile = path.join(outDir, normKey + ".wav");
      fs.writeFileSync(outFile, bytes);
      stems[normKey] = outFile;
    }

    // 兼容部分服务返回 stems map
    if (!Object.keys(stems).length && res.stems && typeof res.stems === "object") {
      for (const [k, v] of Object.entries(res.stems)) {
        const normKey = k === "no_vocals" || k === "instrumental" ? "accompaniment" : k;
        if (typeof v === "string" && fs.existsSync(v)) stems[normKey] = v;
      }
    }

    // 若 6 轨模型未直接给 accompaniment，用非 vocals 轨混音合成伴奏
    if (!stems.accompaniment) {
      const nonVocal = Object.entries(stems)
        .filter(([k]) => k !== "vocals" && STEM_KEYS.includes(k))
        .map(([, p]) => p);
      if (nonVocal.length) {
        const accPath = path.join(outDir, "accompaniment.wav");
        const mixed = await clients.mixStemsToAccompaniment(nonVocal, accPath, ctx.dataDir);
        if (mixed) stems.accompaniment = accPath;
      }
    }

    const firstPath = stems.vocals || stems.accompaniment || Object.values(stems)[0] || "";
    ctx.onProgress({ pct: 100, message: "Done" });
    return {
      ok: true,
      model: modelId,
      outputDir: outDir,
      path: firstPath,
      stems,
    };
  },
});

async function selfcheckStemSep(ctx) {
  const dir = (ctx && ctx.installDir) || host.getInstallDir();
  const exe = host.findExe(dir);
  const models = dir ? availableModels(dir) : [];
  if (!exe || !models.length) {
    return {
      ok: false,
      error: "missing_files",
      steps: [
        { id: "exe", title: "检查 audiocpp_server.exe", status: exe ? "ok" : "fail", detail: exe || "未找到" },
        { id: "weights", title: "检查分轨权重", status: models.length ? "ok" : "fail", detail: models.map((m) => m.id).join(", ") || "未找到" },
      ],
    };
  }
  const wait = ctx && typeof ctx.waitMediaLock === "function" ? await ctx.waitMediaLock() : { ok: true };
  if (!wait || !wait.ok) return { ok: false, skipped: true, reason: (wait && wait.reason) || "busy" };
  const artDir = (ctx && ctx.artifactDir) || host.pluginRoot();
  const testWav = path.join(artDir, "selfcheck-in.wav");
  clients.writeTestSineWav(testWav, { seconds: 1, sampleRate: 44100, channels: 2 });
  const r = await host.executeRun({
    nodeId: "selfcheck-" + PLUGIN_ID,
    _skipGlobalLock: true,
    audioPath: testWav,
    sepModel: models[0].id,
    outputDir: path.join(artDir, "stems"),
  });
  if (!r || !r.ok) return { ok: false, error: (r && (r.message || r.error)) || "selfcheck_failed" };
  return {
    ok: true,
    artifacts: Object.entries(r.stems || {}).map(([k, p]) => ({ path: p, label: k })),
    steps: [
      { id: "exe", title: "检查 audiocpp_server.exe", status: "ok", detail: exe },
      { id: "weights", title: "检查分轨权重", status: "ok", detail: models[0].id },
      { id: "sep", title: "1s 分轨冒烟", status: "ok", detail: Object.keys(r.stems || {}).join(", ") },
    ],
  };
}

function registerStemSepIpc(deps) {
  host.registerIpc(deps);
  installHost.registerInstallTarget({
    id: PLUGIN_ID,
    key: "stemsep",
    name: "音频分轨分离",
    skill: "stem-sep-local-install",
    kindLabel: "本地后端",
    packRoots: [host.bundledPackRoot()],
    getInstallDir: () => host.getInstallDir(),
    cancel: async () => await host.cancelInstall(),
  });
  selfcheck.registerPluginSelfcheck({
    id: PLUGIN_ID,
    key: "stemsep",
    label: "音频分轨分离",
    kind: "install",
    check: (ctx) => selfcheckStemSep(ctx),
  });
}

module.exports = {
  PLUGIN_ID,
  DEFAULT_PORT,
  registerStemSepIpc,
  shutdownStemSepUiOnly: () => host.closeConsole(),
  vramHooks: () => host.vramHooks(),
  selfcheckStemSep,
  host,
};
