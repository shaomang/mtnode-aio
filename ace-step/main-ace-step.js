"use strict";
/**
 * ace-step/main-ace-step.js — ACE-Step 1.5 (acestep.cpp) 本地插件宿主。
 * 端口：8792；引擎：ace-server.exe（免 Python，支持 text2music / cover / remix / repaint / extract / complete）。
 */
const fs = require("fs");
const path = require("path");
const installHost = require("../plugins/main-install.js");
const selfcheck = require("../plugins/plugin-selfcheck.js");
const clients = require("../music-common/engine-clients.js");
const { createNativeMusicHost } = require("../music-common/native-music-host.js");

const PLUGIN_ID = "ace-step-local";
const DEFAULT_PORT = 8792;

const VARIANTS = [
  { id: "minimal", label: "轻量（Turbo Q4 + 0.6B · ~3.3GB）", desc: "acestep-v15-turbo-Q4_K_M + LM 0.6B + Qwen3-Emb + VAE" },
  { id: "recommended-light", label: "推荐（XL-Turbo Q4 + 1.7B · ~6GB）", desc: "acestep-v15-xl-turbo-Q4_K_M + LM 1.7B + Qwen3-Emb + VAE" },
  { id: "balanced", label: "均衡（XL-Turbo Q6 + 1.7B · ~7.2GB）", desc: "acestep-v15-xl-turbo-Q6_K + LM 1.7B + Qwen3-Emb + VAE" },
  { id: "quality-q8", label: "高质（XL-Turbo Q8 + 4B · ~10.9GB）", desc: "acestep-v15-xl-turbo-Q8_0 + LM 4B + Qwen3-Emb + VAE" },
];

const VARIANT_FILES = {
  minimal: ["acestep-v15-turbo-Q4_K_M.gguf", "acestep-5Hz-lm-0.6B-Q8_0.gguf", "Qwen3-Embedding-0.6B-Q8_0.gguf", "vae-BF16.gguf"],
  "recommended-light": ["acestep-v15-xl-turbo-Q4_K_M.gguf", "acestep-5Hz-lm-1.7B-Q8_0.gguf", "Qwen3-Embedding-0.6B-Q8_0.gguf", "vae-BF16.gguf"],
  balanced: ["acestep-v15-xl-turbo-Q6_K.gguf", "acestep-5Hz-lm-1.7B-Q8_0.gguf", "Qwen3-Embedding-0.6B-Q8_0.gguf", "vae-BF16.gguf"],
  "quality-q8": ["acestep-v15-xl-turbo-Q8_0.gguf", "acestep-5Hz-lm-4B-Q8_0.gguf", "Qwen3-Embedding-0.6B-Q8_0.gguf", "vae-BF16.gguf"],
};

function hasAnyCompleteVariant(installDir, preferred) {
  const modelsDir = path.join(installDir, "models");
  const order = [preferred || "recommended-light", "recommended-light", "minimal", "balanced", "quality-q8"];
  for (const v of order) {
    const names = VARIANT_FILES[v];
    if (!names) continue;
    if (names.every((n) => fs.existsSync(path.join(modelsDir, n)))) return v;
  }
  return "";
}

const host = createNativeMusicHost({
  pluginId: PLUGIN_ID,
  ipcPrefix: "acestep",
  title: "ACE-Step 1.5",
  subtitle: "acestep.cpp 原生全能音乐引擎 · 生成 / 翻唱 / 混音 / 重绘",
  consoleHint: "acestep.cpp (ace-server.exe) · 端口 8792 · 免 Python，支持 CUDA / Vulkan / CPU",
  packDirName: "ace-step-pack",
  dataSubdir: "ace-step-local",
  engineKind: "acestep",
  exeName: "ace-server.exe",
  defaultPort: DEFAULT_PORT,
  diskHintGb: 16,
  lockKind: "music_studio_gen",
  installSkill: "ace-step-local-install",
  defaultOptions: { variant: "recommended-light", think: true },
  variants: VARIANTS,
  isWeightsReady(installDir, cfg) {
    return !!hasAnyCompleteVariant(installDir, cfg && cfg.variant);
  },
  buildLaunchSpec(cfg, installDir, port, exe) {
    const args = [
      "--models",
      path.join(installDir, "models"),
      "--host",
      "127.0.0.1",
      "--port",
      String(port),
    ];
    const devRaw = String((cfg && cfg.device) || "auto").trim().toLowerCase();
    if (devRaw && devRaw !== "auto") {
      const devMap = { cuda: "CUDA0", vulkan: "Vulkan0", cpu: "CPU", mtl: "MTL0" };
      args.push("--device", devMap[devRaw] || String(cfg.device).trim());
    }
    return { args, cwd: path.dirname(exe) };
  },
  async executeRun(ctx, params) {
    const outDir = params.outputDir
      ? String(params.outputDir)
      : ctx.assetDirFor(params.workflowId || "default");
    fs.mkdirSync(outDir, { recursive: true });
    const filename = String(params.filename || `ace-step-${Date.now()}.wav`);
    const outputPath = path.join(outDir, filename);

    let sourceAudioPath = "";
    if (params.sourceAudioPath && fs.existsSync(params.sourceAudioPath)) {
      const conv = await clients.ensureWavForEngine(params.sourceAudioPath, ctx.tmpDir, {
        sampleRate: 44100,
        channels: 2,
        dataDir: ctx.dataDir,
      });
      if (conv.temp) ctx.registerCleanup(conv.cleanup);
      sourceAudioPath = conv.path;
    }
    let refAudioPath = "";
    if (params.refAudioPath && fs.existsSync(params.refAudioPath)) {
      const conv = await clients.ensureWavForEngine(params.refAudioPath, ctx.tmpDir, {
        sampleRate: 44100,
        channels: 2,
        dataDir: ctx.dataDir,
      });
      if (conv.temp) ctx.registerCleanup(conv.cleanup);
      refAudioPath = conv.path;
    }

    const res = await clients.acestepGenerate(
      ctx.baseUrl,
      Object.assign({}, params, { outputPath, sourceAudioPath, refAudioPath }),
      {
        signal: ctx.signal,
        onProgress: ctx.onProgress,
        onJobId: ctx.onJobId,
        onReq: ctx.onReq,
      },
    );
    return {
      ok: true,
      path: res.path,
      outputDir: outDir,
      bytes: res.bytes,
      seed: res.seed,
      taskType: res.taskType,
      engine: "ace_step",
    };
  },
});

async function selfcheckAceStep(ctx) {
  const dir = (ctx && ctx.installDir) || host.getInstallDir();
  const exe = host.findExe(dir);
  const v = dir ? hasAnyCompleteVariant(dir, host.loadConfig().variant) : "";
  if (!exe || !v) {
    return {
      ok: false,
      error: "missing_files",
      steps: [
        { id: "exe", title: "检查 ace-server.exe", status: exe ? "ok" : "fail", detail: exe || "未找到" },
        { id: "weights", title: "检查 GGUF 权重", status: v ? "ok" : "fail", detail: v || "未找到" },
      ],
    };
  }
  const wait = ctx && typeof ctx.waitMediaLock === "function" ? await ctx.waitMediaLock() : { ok: true };
  if (!wait || !wait.ok) return { ok: false, skipped: true, reason: (wait && wait.reason) || "busy" };
  const artDir = (ctx && ctx.artifactDir) || host.pluginRoot();
  fs.mkdirSync(artDir, { recursive: true });
  const outPath = path.join(artDir, "selfcheck-acestep.wav");
  const r = await host.executeRun({
    nodeId: "selfcheck-" + PLUGIN_ID,
    _skipGlobalLock: true,
    prompt: "Clean acoustic guitar loop, 96 BPM",
    lyrics: "[instrumental]",
    taskType: "text2music",
    audioDuration: 10,
    steps: 4,
    think: false,
    outputDir: artDir,
    filename: "selfcheck-acestep.wav",
  });
  if (!r || !r.ok) return { ok: false, error: (r && (r.message || r.error)) || "selfcheck_failed" };
  return {
    ok: true,
    artifacts: [{ path: outPath, label: "ACE-Step 自检音频" }],
    steps: [
      { id: "exe", title: "检查 ace-server.exe", status: "ok", detail: exe },
      { id: "weights", title: "检查 GGUF 权重", status: "ok", detail: v },
      { id: "gen", title: "试生成 10s 音频", status: "ok", detail: outPath },
    ],
  };
}

function registerAceStepIpc(deps) {
  host.registerIpc(deps);
  installHost.registerInstallTarget({
    id: PLUGIN_ID,
    key: "acestep",
    name: "ACE-Step 1.5",
    skill: "ace-step-local-install",
    kindLabel: "本地后端",
    packRoots: [host.bundledPackRoot()],
    getInstallDir: () => host.getInstallDir(),
    cancel: async () => await host.cancelInstall(),
  });
  selfcheck.registerPluginSelfcheck({
    id: PLUGIN_ID,
    key: "acestep",
    label: "ACE-Step 1.5",
    kind: "music",
    check: (ctx) => selfcheckAceStep(ctx),
  });
}

module.exports = {
  PLUGIN_ID,
  DEFAULT_PORT,
  registerAceStepIpc,
  shutdownAceStepUiOnly: () => host.closeConsole(),
  vramHooks: () => host.vramHooks(),
  selfcheckAceStep,
  host,
};
