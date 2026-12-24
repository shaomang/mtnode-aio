"use strict";
/**
 * audio-midi/main-audio-midi.js — MuScriptor 音频转多乐器 MIDI 本地插件宿主（audio.cpp）。
 * 端口：8795；引擎：audiocpp_server.exe。
 */
const fs = require("fs");
const path = require("path");
const installHost = require("../plugins/main-install.js");
const selfcheck = require("../plugins/plugin-selfcheck.js");
const clients = require("../music-common/engine-clients.js");
const { createNativeMusicHost, detectAudiocppBackend } = require("../music-common/native-music-host.js");

const PLUGIN_ID = "audio-midi-local";
const DEFAULT_PORT = 8795;

const VARIANTS = [
  { id: "small", label: "Small（103M · 0.4GB）", desc: "速度最快，适合轻快草稿扒谱" },
  { id: "medium", label: "Medium（307M · 1.2GB · 默认）", desc: "均衡推荐" },
  { id: "large", label: "Large（1.4B · 5.5GB）", desc: "最高精度多乐器扒谱" },
];

function modelDirOf(installDir, variant) {
  return path.join(installDir, "models", "muscriptor-" + variant);
}

function availableModels(installDir) {
  const out = [];
  for (const v of ["small", "medium", "large"]) {
    const d = modelDirOf(installDir, v);
    if (fs.existsSync(path.join(d, "model.safetensors")) && fs.existsSync(path.join(d, "config.json"))) {
      out.push({
        id: "muscriptor-" + v,
        variant: v,
        family: "muscriptor",
        path: d,
        task: "midi",
        mode: "offline",
      });
    }
  }
  return out;
}

function writeServerConfig(cfg, installDir, port, exe) {
  const models = availableModels(installDir);
  if (!models.length) throw new Error("未找到 MuScriptor 模型权重（small/medium/large）");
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
  ipcPrefix: "audiomidi",
  title: "MuScriptor 音频转 MIDI",
  subtitle: "audio.cpp · 多乐器音频转标准 .mid 与音符事件摘要",
  consoleHint: "audio.cpp (audiocpp_server.exe) · 端口 8795 · MuScriptor (CC BY-NC 4.0)",
  packDirName: "audio-midi-pack",
  dataSubdir: "audio-midi-local",
  engineKind: "audiocpp",
  exeName: "audiocpp_server.exe",
  defaultPort: DEFAULT_PORT,
  diskHintGb: 8,
  lockKind: "audio_to_midi",
  installSkill: "audio-midi-local-install",
  defaultOptions: { variant: "medium" },
  variants: VARIANTS,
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

    const installed = availableModels(ctx.installDir);
    const wanted = String(params.midiModel || ctx.cfg.variant || "medium");
    const chosen = installed.find((m) => m.variant === wanted) || installed[0];
    if (!chosen) return { ok: false, error: "weights_missing", message: "未找到已安装的 MuScriptor 模型" };

    const outDir = params.outputDir
      ? String(params.outputDir)
      : ctx.assetDirFor(params.workflowId || "default");
    fs.mkdirSync(outDir, { recursive: true });
    const filename = String(params.filename || `transcribed-${Date.now()}.mid`).replace(/(\.mid)?$/i, ".mid");
    const outPath = path.join(outDir, filename);

    const req = { audio: conv.path, output_format: "midi" };
    const instRaw = Array.isArray(params.instruments)
      ? params.instruments
      : String(params.instruments || "")
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
    if (instRaw.length) req.instruments = instRaw;
    if (Number(params.numBeams) > 0) req.num_beams = Math.floor(Number(params.numBeams));
    if (Number(params.temperature) > 0) {
      req.do_sample = true;
      req.temperature = Number(params.temperature);
    }

    ctx.onProgress({ pct: 20, message: `Transcribing to MIDI (${chosen.id})...` });
    const res = await clients.audiocppRunTask(ctx.baseUrl, chosen.id, req, {
      signal: ctx.signal,
      onReq: ctx.onReq,
    });

    const artifacts = Array.isArray(res.artifacts) ? res.artifacts : [];
    const midiArt = artifacts.find((a) => a && (a.kind === "midi" || String(a.id || "").includes("midi"))) || artifacts[0] || null;
    const bytes = midiArt ? clients.readArtifactBytes(midiArt) : null;
    if (!bytes || !bytes.length) {
      return { ok: false, error: "empty_midi", message: "MuScriptor 未返回 MIDI 数据" };
    }
    fs.writeFileSync(outPath, bytes);
    const summary = clients.summarizeMidiFile(outPath);
    const json = JSON.stringify(
      {
        ok: true,
        model: chosen.id,
        midiPath: outPath,
        instruments: instRaw,
        summary,
        at: new Date().toISOString(),
      },
      null,
      2,
    );
    ctx.onProgress({ pct: 100, message: "Done" });
    return {
      ok: true,
      model: chosen.id,
      path: outPath,
      outputDir: outDir,
      summary,
      json,
    };
  },
});

async function selfcheckAudioMidi(ctx) {
  const dir = (ctx && ctx.installDir) || host.getInstallDir();
  const exe = host.findExe(dir);
  const models = dir ? availableModels(dir) : [];
  if (!exe || !models.length) {
    return {
      ok: false,
      error: "missing_files",
      steps: [
        { id: "exe", title: "检查 audiocpp_server.exe", status: exe ? "ok" : "fail", detail: exe || "未找到" },
        { id: "weights", title: "检查 MuScriptor 权重", status: models.length ? "ok" : "fail", detail: models.map((m) => m.id).join(", ") || "未找到" },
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
    midiModel: models[0].variant,
    outputDir: artDir,
    filename: "selfcheck.mid",
  });
  if (!r || !r.ok) return { ok: false, error: (r && (r.message || r.error)) || "selfcheck_failed" };
  return {
    ok: true,
    artifacts: [{ path: r.path, label: "MuScriptor 自检 MIDI" }],
    steps: [
      { id: "exe", title: "检查 audiocpp_server.exe", status: "ok", detail: exe },
      { id: "weights", title: "检查 MuScriptor 权重", status: "ok", detail: models[0].id },
      { id: "run", title: "1s 转 MIDI 冒烟", status: "ok", detail: r.path },
    ],
  };
}

function registerAudioMidiIpc(deps) {
  host.registerIpc(deps);
  installHost.registerInstallTarget({
    id: PLUGIN_ID,
    key: "audiomidi",
    name: "MuScriptor 音频转 MIDI",
    skill: "audio-midi-local-install",
    kindLabel: "本地后端",
    packRoots: [host.bundledPackRoot()],
    getInstallDir: () => host.getInstallDir(),
    cancel: async () => await host.cancelInstall(),
  });
  selfcheck.registerPluginSelfcheck({
    id: PLUGIN_ID,
    key: "audiomidi",
    label: "MuScriptor 音频转 MIDI",
    kind: "install",
    check: (ctx) => selfcheckAudioMidi(ctx),
  });
}

module.exports = {
  PLUGIN_ID,
  DEFAULT_PORT,
  registerAudioMidiIpc,
  shutdownAudioMidiUiOnly: () => host.closeConsole(),
  vramHooks: () => host.vramHooks(),
  selfcheckAudioMidi,
  host,
};
