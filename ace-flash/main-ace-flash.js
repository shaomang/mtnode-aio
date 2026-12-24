"use strict";
/**
 * ace-flash/main-ace-flash.js — ACE Music V1 Flash (acemusic.cpp) 本地插件宿主。
 * 端口：8791；引擎：am-server.exe（免 Python，CUDA 13 / CUDA 12 / Vulkan / CPU）。
 */
const fs = require("fs");
const path = require("path");
const installHost = require("../plugins/main-install.js");
const installKill = require("../plugins/install-cancel.js");
const selfcheck = require("../plugins/plugin-selfcheck.js");
const clients = require("../music-common/engine-clients.js");
const { createNativeMusicHost } = require("../music-common/native-music-host.js");

const PLUGIN_ID = "ace-flash-local";
const DEFAULT_PORT = 8791;

const VARIANTS = [
  { id: "q8_0", label: "Q8_0（推荐 · ~6GB）", desc: "LM Q8_0 + DiT Q8_0 + Decoder F32（8GB+ 显存推荐）" },
  { id: "q6_k", label: "Q6_K（均衡 · ~4.8GB）", desc: "LM Q6_K + DiT Q6_K + Decoder F32（6GB+ 显存推荐）" },
  { id: "q5_k_m", label: "Q5_K_M（轻量 · ~4.4GB）", desc: "LM Q5_K_M + DiT Q5_K_M + Decoder F32（低显存推荐）" },
  { id: "bf16", label: "BF16（原精度 · ~10.5GB）", desc: "LM BF16 + DiT BF16 + Decoder F32（16GB+ 显存推荐）" },
];

const VARIANT_FILES = {
  q8_0: ["ACE-Music-V1-Flash-lm-Q8_0.gguf", "ACE-Music-V1-Flash-dit-Q8_0.gguf", "ACE-Music-V1-Flash-decoder-F32.gguf"],
  q6_k: ["ACE-Music-V1-Flash-lm-Q6_K.gguf", "ACE-Music-V1-Flash-dit-Q6_K.gguf", "ACE-Music-V1-Flash-decoder-F32.gguf"],
  q5_k_m: ["ACE-Music-V1-Flash-lm-Q5_K_M.gguf", "ACE-Music-V1-Flash-dit-Q5_K_M.gguf", "ACE-Music-V1-Flash-decoder-F32.gguf"],
  bf16: ["ACE-Music-V1-Flash-lm-BF16.gguf", "ACE-Music-V1-Flash-dit-BF16.gguf", "ACE-Music-V1-Flash-decoder-F32.gguf"],
};

function resolveVariantFiles(installDir, variant) {
  const order = [variant || "q8_0", "q8_0", "q6_k", "q5_k_m", "bf16"];
  const modelsDir = path.join(installDir, "models");
  for (const v of order) {
    const names = VARIANT_FILES[v];
    if (!names) continue;
    const paths = names.map((n) => path.join(modelsDir, n));
    if (paths.every((p) => fs.existsSync(p))) {
      return { variant: v, lm: paths[0], dit: paths[1], decoder: paths[2] };
    }
  }
  return null;
}

const host = createNativeMusicHost({
  pluginId: PLUGIN_ID,
  ipcPrefix: "aceflash",
  title: "ACE Music V1 Flash",
  subtitle: "acemusic.cpp 原生整曲生成 · 支持 ABC 乐谱与 Low VRAM",
  consoleHint: "acemusic.cpp (am-server.exe) · 端口 8791 · 免 Python，支持 CUDA / Vulkan / CPU",
  packDirName: "ace-flash-pack",
  dataSubdir: "ace-flash-local",
  engineKind: "acemusic",
  exeName: "am-server.exe",
  defaultPort: DEFAULT_PORT,
  diskHintGb: 12,
  lockKind: "music_studio_gen",
  installSkill: "ace-flash-local-install",
  defaultOptions: { variant: "q8_0", lowVram: "off" },
  variants: VARIANTS,
  isWeightsReady(installDir, cfg) {
    return !!resolveVariantFiles(installDir, cfg && cfg.variant);
  },
  buildLaunchSpec(cfg, installDir, port, exe, runParams) {
    const files = resolveVariantFiles(installDir, cfg && cfg.variant);
    if (!files) throw new Error("ACE Music V1 Flash 模型权重未就绪");
    const args = [
      "--lm",
      files.lm,
      "--dit",
      files.dit,
      "--decoder",
      files.decoder,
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
    const lv = String(
      (runParams && runParams.lowVram) || (cfg && cfg.lowVram) || "off",
    ).trim().toLowerCase();
    if (lv === "on" || lv === "true" || lv === "1") args.push("--low-vram");
    return { args, cwd: path.dirname(exe) };
  },
  async executeRun(ctx, params) {
    const outDir = params.outputDir
      ? String(params.outputDir)
      : ctx.assetDirFor(params.workflowId || "default");
    fs.mkdirSync(outDir, { recursive: true });
    const filename = String(params.filename || `ace-flash-${Date.now()}.wav`);
    const outputPath = path.join(outDir, filename);
    const res = await clients.acemusicGenerate(
      ctx.baseUrl,
      Object.assign({}, params, { outputPath }),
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
      engine: "ace_flash",
      replay: res.replay || null,
    };
  },
});

async function selfcheckAceFlash(ctx) {
  const dir = (ctx && ctx.installDir) || host.getInstallDir();
  const exe = host.findExe(dir);
  const files = dir ? resolveVariantFiles(dir, host.loadConfig().variant) : null;
  if (!exe || !files) {
    return {
      ok: false,
      error: "missing_files",
      steps: [
        { id: "exe", title: "检查 am-server.exe", status: exe ? "ok" : "fail", detail: exe || "未找到" },
        { id: "weights", title: "检查 GGUF 权重", status: files ? "ok" : "fail", detail: files ? files.variant : "未找到" },
      ],
    };
  }
  const wait = ctx && typeof ctx.waitMediaLock === "function" ? await ctx.waitMediaLock() : { ok: true };
  if (!wait || !wait.ok) {
    return { ok: false, skipped: true, reason: (wait && wait.reason) || "busy" };
  }
  const artDir = (ctx && ctx.artifactDir) || host.pluginRoot();
  fs.mkdirSync(artDir, { recursive: true });
  const outPath = path.join(artDir, "selfcheck-flash.wav");
  const r = await host.executeRun({
    nodeId: "selfcheck-" + PLUGIN_ID,
    _skipGlobalLock: true,
    prompt: "Soft ambient synth pad, 100 BPM",
    lyrics: "[instrumental]",
    audioDuration: 10,
    steps: 4,
    outputDir: artDir,
    filename: "selfcheck-flash.wav",
  });
  if (!r || !r.ok) {
    return { ok: false, error: (r && (r.message || r.error)) || "selfcheck_failed" };
  }
  return {
    ok: true,
    artifacts: [{ path: outPath, label: "ACE Flash 自检音频" }],
    steps: [
      { id: "exe", title: "检查 am-server.exe", status: "ok", detail: exe },
      { id: "weights", title: "检查 GGUF 权重", status: "ok", detail: files.variant },
      { id: "gen", title: "试生成 10s 音频", status: "ok", detail: outPath },
    ],
  };
}

function registerAceFlashIpc(deps) {
  host.registerIpc(deps);
  installHost.registerInstallTarget({
    id: PLUGIN_ID,
    key: "aceflash",
    name: "ACE Music V1 Flash",
    skill: "ace-flash-local-install",
    kindLabel: "本地后端",
    packRoots: [host.bundledPackRoot()],
    getInstallDir: () => host.getInstallDir(),
    cancel: async () => await host.cancelInstall(),
  });
  selfcheck.registerPluginSelfcheck({
    id: PLUGIN_ID,
    key: "aceflash",
    label: "ACE Music V1 Flash",
    kind: "music",
    check: (ctx) => selfcheckAceFlash(ctx),
  });
}

module.exports = {
  PLUGIN_ID,
  DEFAULT_PORT,
  registerAceFlashIpc,
  shutdownAceFlashUiOnly: () => host.closeConsole(),
  vramHooks: () => host.vramHooks(),
  selfcheckAceFlash,
  host,
};
