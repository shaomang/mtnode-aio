"use strict";
/**
 * audio-restore/main-audio-restore.js — Apollo 音质修复本地插件宿主（audio.cpp · 44.1kHz MP3 失真修复）。
 * 端口：8794；引擎：audiocpp_server.exe。
 */
const fs = require("fs");
const path = require("path");
const installHost = require("../plugins/main-install.js");
const selfcheck = require("../plugins/plugin-selfcheck.js");
const clients = require("../music-common/engine-clients.js");
const { createNativeMusicHost, detectAudiocppBackend } = require("../music-common/native-music-host.js");

const PLUGIN_ID = "audio-restore-local";
const DEFAULT_PORT = 8794;
const MODEL_REL = "models/apollo/apollo-orig.gguf";

function writeServerConfig(cfg, installDir, port, exe) {
  const modelPath = path.join(installDir, MODEL_REL);
  if (!fs.existsSync(modelPath)) throw new Error("未找到 Apollo 权重：" + MODEL_REL);
  const backend = detectAudiocppBackend(cfg, exe);
  const cfgObj = {
    host: "127.0.0.1",
    port,
    backend,
    lazy_load: true,
    max_loaded_models: 1,
    models: [
      {
        id: "apollo",
        family: "apollo",
        path: modelPath,
        task: "s2s",
        mode: "offline",
        default_request_options: {
          audio_chunk_duration_sec: 6,
          audio_chunk_overlap_sec: 1,
          edge_pad_duration_sec: 1,
        },
      },
    ],
  };
  const out = path.join(installDir, "server.json");
  fs.writeFileSync(out, JSON.stringify(cfgObj, null, 2), "utf8");
  return out;
}

const host = createNativeMusicHost({
  pluginId: PLUGIN_ID,
  ipcPrefix: "audiorestore",
  title: "Apollo 音质修复",
  subtitle: "audio.cpp · 44.1kHz 去除 MP3 压缩失真与高频毛刺",
  consoleHint: "audio.cpp (audiocpp_server.exe) · 端口 8794 · 6s 分窗 + 1s 重叠，长音频低显存",
  packDirName: "audio-restore-pack",
  dataSubdir: "audio-restore-local",
  engineKind: "audiocpp",
  exeName: "audiocpp_server.exe",
  defaultPort: DEFAULT_PORT,
  diskHintGb: 2,
  lockKind: "audio_restore",
  installSkill: "audio-restore-local-install",
  defaultOptions: { chunkSec: 6, overlapSec: 1 },
  isWeightsReady(installDir) {
    return fs.existsSync(path.join(installDir, MODEL_REL));
  },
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

    const outDir = params.outputDir
      ? String(params.outputDir)
      : ctx.assetDirFor(params.workflowId || "default");
    fs.mkdirSync(outDir, { recursive: true });
    const filename = String(params.filename || `apollo-restored-${Date.now()}.wav`);
    const outPath = path.join(outDir, filename);

    ctx.onProgress({ pct: 20, message: "Restoring audio with Apollo..." });
    const res = await clients.audiocppRunTask(
      ctx.baseUrl,
      "apollo",
      {
        audio: conv.path,
        audio_chunk_duration_sec: Math.max(2, Math.min(20, Number(params.chunkSec) || 6)),
        audio_chunk_overlap_sec: Math.max(0.2, Math.min(4, Number(params.overlapSec) || 1)),
        edge_pad_duration_sec: 1,
      },
      { signal: ctx.signal, onReq: ctx.onReq },
    );

    let bytes = null;
    if (typeof res.audio === "string" && res.audio.length) {
      bytes = clients.readArtifactBytes({ audio: res.audio });
    }
    if (!bytes || !bytes.length) {
      const artifacts = Array.isArray(res.artifacts) ? res.artifacts : [];
      const audioArt = artifacts.find((a) => a && (a.kind === "audio" || a.payload || a.audio || a.path)) || null;
      bytes = audioArt ? clients.readArtifactBytes(audioArt) : null;
    }
    if (!bytes || !bytes.length) {
      return { ok: false, error: "empty_audio", message: "Apollo 未返回修复音频" };
    }
    fs.writeFileSync(outPath, bytes);
    ctx.onProgress({ pct: 100, message: "Done" });
    return { ok: true, path: outPath, outputDir: outDir, bytes: bytes.length };
  },
});

async function selfcheckAudioRestore(ctx) {
  const dir = (ctx && ctx.installDir) || host.getInstallDir();
  const exe = host.findExe(dir);
  const weightOk = !!(dir && fs.existsSync(path.join(dir, MODEL_REL)));
  if (!exe || !weightOk) {
    return {
      ok: false,
      error: "missing_files",
      steps: [
        { id: "exe", title: "检查 audiocpp_server.exe", status: exe ? "ok" : "fail", detail: exe || "未找到" },
        { id: "weights", title: "检查 Apollo 权重", status: weightOk ? "ok" : "fail", detail: MODEL_REL },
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
    outputDir: artDir,
    filename: "selfcheck-restored.wav",
  });
  if (!r || !r.ok) return { ok: false, error: (r && (r.message || r.error)) || "selfcheck_failed" };
  return {
    ok: true,
    artifacts: [{ path: r.path, label: "Apollo 修复冒烟音频" }],
    steps: [
      { id: "exe", title: "检查 audiocpp_server.exe", status: "ok", detail: exe },
      { id: "weights", title: "检查 Apollo 权重", status: "ok", detail: MODEL_REL },
      { id: "run", title: "1s 音质修复冒烟", status: "ok", detail: r.path },
    ],
  };
}

function registerAudioRestoreIpc(deps) {
  host.registerIpc(deps);
  installHost.registerInstallTarget({
    id: PLUGIN_ID,
    key: "audiorestore",
    name: "Apollo 音质修复",
    skill: "audio-restore-local-install",
    kindLabel: "本地后端",
    packRoots: [host.bundledPackRoot()],
    getInstallDir: () => host.getInstallDir(),
    cancel: async () => await host.cancelInstall(),
  });
  selfcheck.registerPluginSelfcheck({
    id: PLUGIN_ID,
    key: "audiorestore",
    label: "Apollo 音质修复",
    kind: "install",
    check: (ctx) => selfcheckAudioRestore(ctx),
  });
}

module.exports = {
  PLUGIN_ID,
  DEFAULT_PORT,
  registerAudioRestoreIpc,
  shutdownAudioRestoreUiOnly: () => host.closeConsole(),
  vramHooks: () => host.vramHooks(),
  selfcheckAudioRestore,
  host,
};
