"use strict";
/**
 * Minimax H3（24G）插件主进程：
 * - 安装目录 / 脚手架 / dsh 安装编排
 * - ComfyUI 后端单例（detached；MTNode 完全退出时由主进程统一结束，见 main.js 的 before-quit）
 * - 全局生成锁、GPU 监视、控制台窗、视频生成
 */
const {
  BrowserWindow,
  ipcMain,
  dialog,
  screen,
  app,
  shell,
  session,
} = require("electron");
const path = require("path");
const fs = require("fs");
const os = require("os");
const http = require("http");
const { spawn, execFile } = require("child_process");
const { gpuExecFile } = require("../gpu-poll.js"); /* 显存读数统一出口：去重缓存 + 搬出主线程（见该文件头） */
const crypto = require("crypto");
const { resolveDshRunAuth } = require("../dsh/mtnode-llm-creds.js");
const {
  verGt,
  verMax,
  fetchBuffer,
  fetchRemoteManifest,
  downloadRuntimeTo,
} = require("../plugins/runtime-feed.js");
const {
  refreshStaleLock,
  tryAcquireLock,
  clearLock,
  releaseLock,
  busyMessage,
  registerHostProbe,
} = require("../media-gen-global-lock.js");
const h3wf = require("./h3-workflows.js");
const h3Community = require("./h3-community-presets.js");
const assetDl = require("../comfy/comfy-asset-downloader.js");
/* 插件报错总线：失败出口统一上报主窗口（跨窗可见 + 一键自我修复），见 plugin-error-repair.js */
const pluginErrors = require("../plugin-error-repair.js");
/* 安装窗编排（主进程单例，见 plugins/main-install.js）：安装脚本的步骤行上报给它，
   窗口里逐步骤显示；失败就地给「交给 mtnode 会话修复」，不再静默转 Agent 兜底 */
const installHost = require("../plugins/main-install.js");
const stepReporter = require("../plugins/install-step-reporter.js");
/* 安装中断核心：取消 = 置 installCancel + 强杀当前安装脚本的进程树（见 plugins/install-cancel.js） */
const installKill = require("../plugins/install-cancel.js");
/* 插件安装后自检内核（登记表 / 结果落盘 / 等全局媒体锁 / 产物目录 / 往安装窗推进度，
   唯一一处见 plugins/plugin-selfcheck.js）：本宿主只实现「视频类」那一步 —— 真出一次
   最低档视频，并在本文件（require 期）登记进它的注册表 */
const { registerPluginSelfcheck } = require("../plugins/plugin-selfcheck.js");
/* 控制台窗共享样式表（plugin-kit.css）的运行时同步：ui/ 复制到数据目录后，
   页面里的 ../../plugins/plugin-kit.css 落点也跟着变，必须把它一起补上（见该文件头） */
const { ensureKitForUiDir } = require("../plugins/plugin-kit-sync.js");
const { quietPython, pythonHealth, silentEnv, syncShims } = require("../backend-python.js");
/* 国内镜像源单一真源（pip / torch / 权重 / npm / git 代理）：见根目录 cn-mirrors.js */
const mirrors = require("../cn-mirrors.js");
const comfyConsole = require("../comfy/main-comfy-console.js");
const comfyTheme = require("../comfy/comfy-theme.js");
const comfyRuntime = require("../comfy/comfy-runtime.js");
const h3GraphCache = comfyRuntime.createGraphCacheTracker();

const PLUGIN_ID = "minimax-h3";
const H3_FEED = process.env.MTNODE_H3_URL || "http://mt-agent.com/mtnode/h3";
const DEFAULT_PORT = 8188;
const DISK_HINT_GB = 70;
/* 任务上限 / 无进度看门狗（用户口径：显存不够时 ComfyUI 不报错、只一直没进度，
   以前要死等满 1 小时；现在「多久没有进度」就当场判失败，并指向显存嫌疑）。
   · 生成 / 自建工作流：无进度 30 分钟中止，总上限 60 分钟（用户口径：H3 一次自建图 /
     分段衔接本来就可能要跑半小时，10 分钟会误杀健康任务）。
   · 独立后处理（超分 / 补帧）：逐帧过 GPU、进度事件稀疏，阈值放宽到 20 / 60 分钟。
   看门狗判据只认「采样 progress / 执行节点切换」这类真进度事件；
   轮询 history 本身不算进度（否则显存卡死时也会一直有「心跳」，治不了这个问题）。 */
const GENERATE_STALL_MS = 30 * 60 * 1000;
const GENERATE_MAX_MS = 60 * 60 * 1000;
const POST_STALL_MS = 20 * 60 * 1000;
const POST_MAX_MS = 60 * 60 * 1000;
/* 显存门槛（用户口径，写死、不新增任何设置项）：生成 / 自建要 14G 空闲，后处理 12G。 */
const vramPre = require("./vram-preflight.js");

/* 管理窗 Console 停靠面板：宽 360（与 h3/ui/index.html 的 .console-pane 成对）。
   窗口原本 420 宽，撑开后 780；收回去时主列必须回到原位，所以最小宽度钉 420。 */
const CONSOLE_PANE_W = 360;
const CONSOLE_PANE_MAX_W = 900;
const CONSOLE_WIN_MIN_W = 420;

/* EasyCache 在 MiniMax H3 上的质量安全档（4090 24G 实测口径，勿按官方默认随手改）。
 *
 * ComfyUI 原生 EasyCache 节点自带默认 0.2 / 0.15 / 0.95，那套是按「几十步的图像模型」
 * 调的；H3 的生成链只有 20 步（官方 template 靠 turbo LoRA 压到 4–8 步、根本不用
 * EasyCache），起点 0.15 会让缓存从第 3 步就生效，reuse 累计额度 0.2 又够大 ——
 * 结果第 3 步起大段步骤直接复用上一版输出，实测（864×480 / 20 步 / 同种子）：
 *   官方默认 0.2/0.15/0.95 → 与关缓存逐帧差异 mean 0.0385、max 0.1323，
 *                             相邻帧抖动 mean 0.0119（关缓存 0.0092），画面明显跳变/漂移；
 *   本档     0.08/0.30/0.90 → 差异 mean 0.004、抖动与关缓存基本一致（0.0092），
 *                             且仍能实打实跳步（有加速收益）。
 * 所以「开了 EasyCache 画质大幅下降」不是节点开关的问题，是这套复用阈值对 H3 的
 * 20 步 schedule 太激进。默认值按本档下发；用户在「高级参数」里的自定义值仍尊重，
 * 但夹到质量安全区间，避免再退回官方默认那种一开就废的档位。 */
const EASY_SAFE = {
  /* 三个都是「越小/越晚 = 画质越保真、越不加速」：reuse 小=更少跳步，start 大=更晚
   * 进缓存，end 小=更早退出。默认值是实测下与关缓存几乎一致、又能跳步的那一档。 */
  reuse: { min: 0.01, max: 0.2, value: 0.08 },
  start: { min: 0.15, max: 0.6, value: 0.3 },
  end: { min: 0.6, max: 1.0, value: 0.9 },
};

/** 夹取到 [min,max]；非有限数回落到 fallback。 */
function clampNum(v, min, max, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

const MODELS = {
  fl2va: "minimax_h3_fl2va_pruned_int8_convrot.safetensors",
  ref2va: "minimax_h3_ref2va_pruned_int8_convrot.safetensors",
  clip: "qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors",
  vaeVideo: "minimax_h3_video_vae_fp16.safetensors",
  vaeAudio: "minimax_h3_audio_vae_fp32.safetensors",
};

/* 官方 Comfy-Org/MiniMax-H3 16G 省显存权重档（无需额外 LoRA、ComfyUI 0.34+ / comfy_kitchen 原生支持）：
 *  · DiT pruned_w6a8（14.89 GB，比 int8_convrot 19.53 GB 少 4.64 GB，混合 asym_w4a8_int8 + int8_convrot）
 *  · Video VAE int8_convrot（2.62 GB，比 fp16 4.85 GB 少 2.23 GB 且 cu130 上解码更快） */
const MODELS_LOW_VRAM = {
  fl2va: "minimax_h3_fl2va_pruned_w6a8.safetensors",
  ref2va: "minimax_h3_ref2va_pruned_w6a8.safetensors",
  vaeVideo: "minimax_h3_video_vae_int8_convrot.safetensors",
};

const DEFAULT_RESERVE_VRAM_GB = 1;
const DEFAULT_VRAM_HEADROOM_GB = 1.5;
const OPT_VRAM_PROFILE_VER = 4;

const RATIOS = {
  "16:9": [1280, 704], /* 24G 安全上限（4090 实测：1344×768 必卡死，1280×704 安全） */
  "9:16": [704, 1280],
  "1:1": [768, 768],
  "4:3": [1024, 768],
  "3:4": [768, 1024],
  "21:9": [1280, 544],
};

/* 24G 显存安全上限（长边像素）；超限自动钳制到安全档，避免卡死 */
const VRAM_SAFE_MAX_DIM = 1280;
const VRAM_SAFE_MAX_MP = 0.98; /* ≈1280×768 */

/* 1080p 原生直出档（需配合 LowVRAM Head/FFN 分块；32 像素对齐） */
const RES_1080P_RATIOS = {
  "16:9": [1920, 1088],
  "9:16": [1088, 1920],
  "1:1": [1088, 1088],
  "4:3": [1440, 1088],
  "3:4": [1088, 1440],
  "21:9": [1920, 832],
};
const VRAM_1080P_MAX_DIM = 1920;
const VRAM_1080P_MAX_MP = 2.15; /* ≈1920×1088 = 2.09MP */

function resolveH3Resolution(ratio, outputRes) {
  const clamp32 = (v) => {
    let x = Math.max(32, Math.round(v / 32) * 32);
    if (x % 2) x += 1;
    return x;
  };
  const outRes = String(outputRes || "auto").trim().toLowerCase();
  const base = RATIOS[ratio] || RATIOS["16:9"];
  if (outRes === "1080p") {
    let [rw, rh] = (RES_1080P_RATIOS[ratio] || RES_1080P_RATIOS["16:9"]).slice();
    let clamped = false;
    if (Math.max(rw, rh) > VRAM_1080P_MAX_DIM || (rw * rh) / 1e6 > VRAM_1080P_MAX_MP) {
      const scale = Math.min(
        VRAM_1080P_MAX_DIM / Math.max(rw, rh),
        Math.sqrt((VRAM_1080P_MAX_MP * 1e6) / (rw * rh)),
      );
      rw = clamp32(rw * scale);
      rh = clamp32(rh * scale);
      clamped = true;
    }
    return { wh: [rw, rh], outRes, clamped, tier: "1080p", base };
  }
  let wh = base.slice();
  if (outRes !== "auto" && outRes !== "") {
    const targetShort = outRes === "480p" ? 480 : outRes === "720p" ? 720 : 0;
    if (targetShort > 0) {
      const [bw, bh] = base;
      const short = Math.min(bw, bh);
      const scale = targetShort / short;
      wh = [clamp32(bw * scale), clamp32(bh * scale)];
    }
  }
  let [rw, rh] = wh;
  let clamped = false;
  if (Math.max(rw, rh) > VRAM_SAFE_MAX_DIM || (rw * rh) / 1e6 > VRAM_SAFE_MAX_MP) {
    const scale = Math.min(
      VRAM_SAFE_MAX_DIM / Math.max(rw, rh),
      Math.sqrt((VRAM_SAFE_MAX_MP * 1e6) / (rw * rh)),
    );
    rw = clamp32(rw * scale);
    rh = clamp32(rh * scale);
    clamped = true;
  }
  return { wh: [rw, rh], outRes, clamped, tier: outRes || "auto", base };
}

/* 独立后处理（超分 / 补帧）模型：两者已从 MiniMax H3 生成链拆出，各自单独成图。
 *  Real-ESRGAN（x4plus 通用 / x2plus 原生 x2）走 ComfyUI 原生 UpscaleModelLoader +
 *  KJNodes 分块上采样；RIFE 由 ComfyUI-Frame-Interpolation 提供。
 *  x2plus 是可选权重：本机没有也能用 x2 倍率（走 x4 模型 + 输出端缩到 2 倍），
 *  只是中间张量仍按 x4 算 —— 见 pickNativeX2Model / upscaleFactorOfModel。 */
const POST_MODELS = {
  upscale: "RealESRGAN_x4plus.pth",
  upscaleX2: "RealESRGAN_x2plus.pth",
  rife: "rife47.pth",
};
/* 超分倍率（对外可选项）：2 = 输出相对源放大 2 倍，4 = Real-ESRGAN x4 原生倍率。 */
const POST_UPSCALE_SCALES = [2, 4];

/* 后处理 24G 安全档默认值（4090 24G 口径）：超分逐帧（per_batch=1）、RIFE 低显存
 * （batch_size=1 + 极小 clear_cache）。tile / lowVram 不直接进图（ComfyUI 的
 * UpscaleModelLoader / ImageUpscaleWithModelBatched 没有这两个输入），
 * 只在这里换算成 per_batch：lowVram 强制 1。 */
const POST_SAFE_DEFAULTS = {
  upscale: { model: POST_MODELS.upscaleX2, scale: 2, targetLongSide: 3840, perBatch: 1, tile: 0, lowVram: true },
  interp: { multiplier: 2, clearCacheEvery: 2, batchSize: 1, scaleFactor: 1.0 },
};
const POST_TARGET_LONG_SIDE_MIN = 1280;
/* ComfyUI 的 UpscaleModelLoader.model_name 是 combo：候选值 = upscale_models 目录下的
 * 「文件名（含扩展名）」。画布上老的 video_upscale 节点存的是不带扩展名的
 * "RealESRGAN_x4plus"，直接下发会被判 value_not_in_list 拒图。 */
const POST_MODEL_EXTS = [".pth", ".pt", ".safetensors", ".bin", ".onnx"];

/* ── 系统内存（RAM）闸：超分把 64G 内存跑满、显存反而空着 ──────────────────
 * 成因两层，都在 ComfyUI 侧，节点只是触发器：
 *  ① 启动参数没给 ComfyUI 的**系统内存缓存**任何上限 → 默认活跃阈值 10% 内存（2–10G）、
 *     非活跃阈值 100%（最高 128G）：节点产物（整段视频的帧张量，float32 一份就是几十 G）
 *     会被尽可能久地留在 RAM 里，机器 64G 直接见顶（见 comfy_execution/caching.py
 *     RAMPressureCache.ram_release 与 execution.py 的 ram_headroom）。
 *  ② 超分链的峰值本来就是「RAM 里同时躺着帧张量 + 张量 float32 副本」，与显存无关：
 *     KJNodes 的 ImageUpscaleWithModelBatched 是逐批过 GPU、结果 .cpu() 攒在 RAM，
 *     最后 torch.cat + .float() 再复制一份 —— 显存空着是正常的，瓶颈在 CPU 侧内存。
 * 所以这里做两件事：给后端加系统内存保留下限（--cache-ram，可在管理窗关掉），
 * 以及提交前按「源分辨率 + 帧数」估一次峰值内存，超预算就自动降目标长边（见
 * resolveUpscaleRamPlan / probeMp4Meta），而不是等机器被跑满。 */
const POST_CACHE_RAM_ACTIVE_GB = 8;
/** 系统内存保留比例：峰值预算 = min(可用内存, 总内存的一半) - POST_RAM_RESERVE_GB */
const POST_RAM_RESERVE_GB = 6;

/* ── 系统内存「持续攀升」护栏（后端进程本身不回收 → 每一单都比上一单更紧） ─────
 * 上面那套内存闸（估峰值 + --cache-ram + 预缩放）管的是**单次**峰值；实测还有第二层问题：
 *   ① ComfyUI 是常驻服务（stopBackend 只在用户点「停止」时才杀），`POST /free`
 *      只卸模型、不清 glibc 的 arena，一个跑了 N 单 4K 超分 / RIFE 的 Python 进程
 *      RSS 会一路上涨、**永不回落**（Windows 上尤其明显：malloc 不把大块还给系统）；
 *   ② 于是第 N+1 单的可用内存比第 2 单少得多，内存闸再准也只是「在一台越来越小的机器上收敛」。
 * 所以护栏要放在**任务之间**：每单收尾时量一次这台机器还剩多少内存、服务占了多少，
 * 「守住的量 > 一半内存」或「本机已不足 POST_MEM_RAIL_MIN_FREE_GB」就把后端重启回收
 * （不阻塞本次回执：后台等空闲再重启，下次任务自己拉起）。
 * 度量取 /system_stats 的 system.ram_free（后端自己报的事实）而不是宿主 os.freemem()：
 * 同一时刻同口径，算「守住的内存 = 这次量到的空闲 - 任务开始时看到的空闲」时不会被别的程序干扰。 */
const POST_MEM_RAIL_MIN_FREE_GB = 6;
/** 服务在两次采样之间「守住」的比例超过它 → 认为进程不回收（默认 0.5 = 一半内存） */
const POST_MEM_RAIL_KEEP_RATIO = 0.5;
/** 硬闸：启动任务前空闲内存低于总内存这个比例 → 先回收（哪怕还有余量也别在悬崖边跑） */
const POST_MEM_RAIL_GUARD_RATIO = 0.35;
/** /system_stats 内存采样的复用窗口：状态轮询每 4 秒一次，不许每次都打后端 */
const COMFY_RAM_STATS_TTL_MS = 60000;
/** 单个 float32 像素占 4 字节；图像张量一律 float32（ComfyUI IMAGE 口径） */
const BYTES_PER_F32_PX = 4;
/* OOM 判据：ComfyUI 把 torch 的显存报错放进 execution_error 的 messages，最终落在 err.detail。
 * 刻意只认「显存不足」这一族（含 Windows 的 "CUDA error: out of memory"），
 * 别的 CUDA 报错不降档重试，免得掩盖真问题。 */
const POST_OOM_RE =
  /out of memory|OutOfMemory|insufficient memory|allocation on device|CUBLAS_STATUS_ALLOC_FAILED|CUDNN_STATUS_ALLOC_FAILED/i;

/* ── 超分引擎选路：逐帧流式（默认）vs ComfyUI 图（兜底） ──────────────────────
 * 旧图链（LoadVideo → ImageUpscaleWithModelBatched → CreateVideo）把**整段视频的帧张量 +
 * float32 副本**全攒在系统内存里，峰值 ∝ 时长：15s@720p 走 x4 中间张量就 ~21GB，
 * 所以 64G 会见顶、16G 根本跑不动（成因见上面 RAM 闸注释与 h3-pack/post/stream_upscale.py 头注释）。
 * 新链逐帧 decode → 按 tile 分块过模型 → 立刻编码写盘，常驻内存只与「一个 tile + 一帧」有关，
 * 与时长无关 —— 16G 机器也能跑 15 秒级 x2/x4 超分。
 * 这里只做选路：能跑流式就走流式；缺脚本 / 缺 venv / 用户显式要图时原样回退旧图（控制台写明原因）。 */
const POST_STREAM_SCRIPT = "stream_upscale.py";
/* 流式补帧（RIFE）：脚本与超分同目录随包（h3-pack/post/），权重按 ComfyUI-Frame-Interpolation
 * 的既有落点探测 —— 顺序与 stream_interp.py 的 RIFE_WEIGHT_PREFERENCE 一字对齐，
 * 缺权重时选路直接回退图（见 resolvePostEngine 的 interp_weights_missing）。 */
const POST_STREAM_INTERP_SCRIPT = "stream_interp.py";
const POST_RIFE_WEIGHT_PREFERENCE = ["rife49.pth", "rife47.pth", "rife417.pth", "rife426.pth"];
const POST_STREAM_DEFAULT_TILE = 512;
const POST_STREAM_DEFAULT_OVERLAP = 16;
const POST_STREAM_DEFAULT_CRF = 17;
const POST_STREAM_DEFAULT_PRESET = "fast";
/** fp16 前向的显存下限（GB）：仅作小显存分块判定参考（CUDA 一律默认 fp16 更省显存且更快） */
const POST_STREAM_MIN_FP16_VRAM_GB = 6;

/** 源分辨率 → 目标长边像素（按比例，取偶） */
function postDimsForLongSide(width, height, longSide) {
  const w = Math.max(1, Math.round(Number(width) || 1));
  const h = Math.max(1, Math.round(Number(height) || 1));
  const long = Math.max(w, h);
  const target = Math.max(1, Math.round(Number(longSide) || long));
  const scale = target / long;
  let tw = Math.max(2, Math.round((w * scale) / 2) * 2);
  let th = Math.max(2, Math.round((h * scale) / 2) * 2);
  return [tw, th];
}

/* ── 超分倍率（x2 / x4） ───────────────────────────────────────────────────
 * 倍率决定两件事，二者必须分开看：
 *  ① 输出尺寸 = min(目标长边, 源长边 × 倍率) —— 「x2」= 画面只放大一倍；
 *  ② 模型固有倍数（权重名里的 x2 / x4）决定**中间张量**多大 —— 峰值内存的主项。
 * 本机只有 x4plus 时选 x2 也成立（输出端 ImageScale 从 x4 缩到 2 倍），
 * 但中间张量仍是 x4 口径，内存估算按模型算而不是按倍率算（见 upscaleFactorOfModel）。 */
function normalizeUpscaleScale(raw) {
  const n = Math.round(Number(raw) || 0);
  return POST_UPSCALE_SCALES.indexOf(n) >= 0 ? n : POST_SAFE_DEFAULTS.upscale.scale;
}

/** 权重文件名 → 模型固有放大倍数：带 x2 / 2x 的按 2，其余按 x4（Real-ESRGAN 家族口径）。 */
function upscaleFactorOfModel(name) {
  return /x2|2x/i.test(String(name == null ? "" : name)) ? 2 : 4;
}

/** 从本机 upscale_models 清单里挑一个原生 x2 权重（没有就返回空串，走 x4 模型兜底）。 */
function pickNativeX2Model(available) {
  if (!Array.isArray(available) || !available.length) return "";
  const x2 = available.filter((f) => upscaleFactorOfModel(f) === 2);
  if (!x2.length) return "";
  const key = (s) => String(s).toLowerCase();
  for (const f of x2) if (key(f) === key(POST_MODELS.upscaleX2)) return f;
  return x2[0];
}

/** 超分输出长边：倍率是上限（x2 不会被目标长边拉到 4 倍），目标长边仍是画质上限。 */
function upscaleOutputLongSide(targetLongSide, sourceLong, scale) {
  const k = normalizeUpscaleScale(scale);
  const cap = Math.max(0, Math.round(Number(sourceLong) || 0)) * k;
  const want = Math.round(Number(targetLongSide) || 0);
  if (cap <= 0) return want;
  if (want <= 0) return cap;
  return Math.min(want, cap);
}

/* ─────────────── MP4 元数据（估内存用，不解码视频） ───────────────
 * 只为「这一单要多少内存」服务：从 moov 里读 mvhd 的时长/时间基、视频轨的 tkhd 宽高与
 * stts 采样数（= 帧数）。全是容器级字段，不用 ffmpeg / 不用解码，毫秒级。
 * 读不到（fragmented mp4 / 异常文件）一律返回 null —— 估不出来的路径不阻断任务。 */

/** 会套子 box 的容器（递归只往这些里钻；别的 box 直接跳过，免得白扫几十 MB 的 mdat） */
const CONTAINER_BOXES = ["moov", "trak", "mdia", "minf", "stbl", "edts", "udta", "meta"];

/** 在 [start,end) 里**递归**找第一个 `type` box（moov 是嵌套的：trak → mdia → minf → stbl →
 *  stts，hdlr 也藏在 mdia 里，只看某一层会全部漏掉）。返回 { start, end } 或 null。 */
function findBoxDeep(buf, start, end, type) {
  let at = start;
  while (at + 8 <= end) {
    let size = buf.readUInt32BE(at);
    const t = buf.toString("latin1", at + 4, at + 8);
    let head = 8;
    if (size === 1) {
      if (at + 16 > end) return null;
      size = Number(buf.readBigUInt64BE(at + 8));
      head = 16;
    } else if (size === 0) {
      size = end - at;
    }
    if (size < head || at + size > end) return null;
    if (t === type) return { start: at + head, end: at + size };
    /* 容器：只往会套东西的 box 里钻，别的（mdat / 采样表叶子）不钻，免得白扫几十 MB */
    if (CONTAINER_BOXES.indexOf(t) >= 0) {
      const hit = findBoxDeep(buf, at + head, at + size, type);
      if (hit) return hit;
    }
    at += size;
  }
  return null;
}

/** 读一个 moov buffer：时长（秒）/ 视频轨帧数 / 视频轨宽高（按旋转矩阵换算成显示方向） */
function readMoovMeta(moov) {
  let duration = 0;
  let frames = 0;
  let width = 0;
  let height = 0;
  const mvhd = findBoxDeep(moov, 0, moov.length, "mvhd");
  if (mvhd) {
    const version = moov[mvhd.start];
    /* mvhd：ver/flags(4) + ctime + mtime + timescale(4) + duration(4/8)（ISO/IEC 14496-12）。
     * version 0 的 ctime/mtime 各 4 字节 → timescale 在 +12、duration 在 +16；
     * version 1 各 8 字节 → +20 / +24。别想当然：实测真实文件（ComfyUI 导出的 mp4）里
     * 把 ctime 当成 8 字节去读会拿到 timescale=0，读不出时长。 */
    const tsOff = mvhd.start + (version === 1 ? 20 : 12);
    const durOff = mvhd.start + (version === 1 ? 24 : 16);
    const timescale = tsOff + 4 <= mvhd.end ? moov.readUInt32BE(tsOff) : 0;
    const raw =
      durOff + 8 <= mvhd.end
        ? version === 1
          ? Number(moov.readBigUInt64BE(durOff))
          : moov.readUInt32BE(durOff)
        : 0;
    if (timescale > 0 && raw > 0) duration = raw / timescale;
  }
  /* 轨道要从 moov 里逐个 trak 走（hdlr / tkhd / stts 都藏在 trak → mdia → minf → stbl 下），
   * 只认第一条 hdlr.handler_type == 'vide' 的轨（音轨 tkhd 宽高为 0，认错了估出来是 0）。 */
  let at = 0;
  while (at + 8 <= moov.length) {
    let size = moov.readUInt32BE(at);
    const t = moov.toString("latin1", at + 4, at + 8);
    let head = 8;
    if (size === 1) {
      if (at + 16 > moov.length) break;
      size = Number(moov.readBigUInt64BE(at + 8));
      head = 16;
    } else if (size === 0) {
      size = moov.length - at;
    }
    if (size < head || at + size > moov.length) break;
    if (t === "trak") {
      const trakStart = at + head;
      const trakEnd = at + size;
      const hdlr = findBoxDeep(moov, trakStart, trakEnd, "hdlr");
      /* hdlr：version/flags(4) + pre_defined(4) + handler_type(4) */
      if (hdlr && moov.toString("latin1", hdlr.start + 8, hdlr.start + 12) === "vide") {
        const tkhd = findBoxDeep(moov, trakStart, trakEnd, "tkhd");
        if (tkhd) {
          const version = moov[tkhd.start];
          /* version 0：(ver/flags 4)(ctime 4)(mtime 4)(track_id 4)(reserved 4)(duration 4)
           *             (reserved 8)(layer 2)(alt 2)(volume 2)(reserved 2)(matrix 36)
           *             → w/h 各 16.16 定长点在 +76 / +80；version 1 表头多 12 字节 → +88 / +92。
           * （实测 ComfyUI 导出的 mp4 就是 +76 / +80，别把矩阵想成 8 字节对齐。） */
          const whOff = tkhd.start + (version === 1 ? 88 : 76);
          if (whOff + 8 <= tkhd.end) {
            const w = moov.readUInt32BE(whOff) / 65536;
            const h = moov.readUInt32BE(whOff + 4) / 65536;
            if (w > 0 && h > 0) {
              width = Math.round(w);
              height = Math.round(h);
            }
          }
          /* 旋转矩阵（36 字节 = 9 个 16.16 定长点，a 与 c 是第 1 / 第 5 个）：
           * a=c=0 或矩阵全零 → 画幅转了 90/270 度（或没写矩阵），显示宽高要对调；
           * 正常横片是 a=d=1、b=c=0（单位矩阵），绝不能当旋转把宽高换掉。 */
          const matOff = tkhd.start + (version === 1 ? 52 : 40);
          if (matOff + 20 <= tkhd.end) {
            const a = moov.readInt32BE(matOff) / 65536;
            const c = moov.readInt32BE(matOff + 16) / 65536;
            const d = moov.readInt32BE(matOff + 20) / 65536;
            const identity = Math.abs(a - 1) < 0.01 && Math.abs(d - 1) < 0.01 && !c;
            if (!identity && !a && !c && width && height) {
              const swap = width;
              width = height;
              height = swap;
            }
          }
        }
        const stts = findBoxDeep(moov, trakStart, trakEnd, "stts");
        if (stts) {
          /* stts：ver/flags(4) + entry_count(4) + [sample_count(4) + sample_delta(4)]×N
           * 帧数 = 各条 sample_count 之和（容器级，不解码）。
           * 注意 sample_count 在记录首字段 → 偏移是 +8 / +16…，别读成 sample_delta。 */
          const count = stts.start + 8 <= stts.end ? moov.readUInt32BE(stts.start + 4) : 0;
          let total = 0;
          for (let i = 0; i < count; i++) {
            const off = stts.start + 8 + i * 8;
            if (off + 8 > stts.end) break;
            total += moov.readUInt32BE(off);
          }
          if (total > 0) frames = total;
        }
        break; /* 只认第一条视频轨 */
      }
    }
    at += size;
  }
  return { duration, frames, width, height };
}

/** 读源视频容器元数据（只读头尾两个窗口，不整文件进内存） */
function probeMp4Meta(filePath) {
  let fd = null;
  try {
    const size = fs.statSync(filePath).size;
    if (!size || size < 16) return null;
    fd = fs.openSync(filePath, "r");
    /* moov 可能在前也可能在后（未 faststart 的导出在尾部），先扫头部；扫不到再扫尾部 24MB */
    const scan = (offset, len) => {
      const buf = Buffer.alloc(len);
      const n = fs.readSync(fd, buf, 0, len, offset);
      const view = n === len ? buf : buf.subarray(0, n);
      const found = findBoxDeep(view, 0, view.length, "moov");
      return found ? view.subarray(found.start, found.end) : null;
    };
    const head = scan(0, Math.min(size, 8 * 1024 * 1024));
    const moov =
      head ||
      (size > 8 * 1024 * 1024
        ? scan(Math.max(0, size - 24 * 1024 * 1024), Math.min(size, 24 * 1024 * 1024))
        : null);
    if (!moov) return null;
    const meta = readMoovMeta(moov);
    return meta.frames > 0 ? meta : null;
  } catch {
    return null;
  } finally {
    if (fd != null) {
      try {
        fs.closeSync(fd);
      } catch {}
    }
  }
}

/**
 * 源视频真实平均帧率（容器级：帧数 / 时长）。
 * 补帧的输出帧率必须是「源真帧率 × 倍率」，否则帧数翻倍而封装帧率没变 → 时长翻倍、播放变慢。
 * 渲染层用 <video> + requestVideoFrameCallback 探到的 fps 只是屏幕数帧的近似值
 * （实测把 24fps 量成 12~14），不能用来封装；这里只读 mp4 容器头，读不到返回 0 交调用方兜底。
 */
function containerVideoFps(filePath) {
  const meta = probeMp4Meta(String(filePath || ""));
  if (!meta || !(meta.frames > 0) || !(meta.duration > 0)) return 0;
  const fps = meta.frames / meta.duration;
  if (!Number.isFinite(fps) || fps < 1 || fps > 480) return 0;
  return Math.round(fps * 1000) / 1000;
}

/** 系统内存：总 / 可用（GB）。取不到（null）就按「不设预算」处理，绝不误降档。 */
function systemRamGb() {
  try {
    const total = Number(os.totalmem()) / 1024 ** 3;
    const free = Number(os.freemem()) / 1024 ** 3;
    return {
      total: Number.isFinite(total) && total > 0 ? total : null,
      free: Number.isFinite(free) && free >= 0 ? free : null,
    };
  } catch {
    return { total: null, free: null };
  }
}

/** 取 >0 的有限数，否则 null（缺字段 / 0 / NaN 一律当「没量到」） */
function posNumOrNull(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** GB 数值（保留 1 位），给控制台 / 状态回显用 */
function gb1(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 10) / 10 : null;
}

/** 显存预检回执 → 控制台一行：放行 / 用户强行 / 读不到 三种都要写清楚，别让人以为没查。 */
function vramSummaryText(pre) {
  const p = pre || {};
  const j = p.judge || {};
  if (j.skipped) return "显存读数不可用（" + j.skipped + "），本次不拦截";
  if (p.forced) {
    return (
      "用户选择「仍然执行」，已跳过显存拦截" +
      (j.card ? " · " + j.card + " 空闲 " + j.freeGb + "G / 需 " + j.minFreeGb + "G" : "")
    );
  }
  return (j.card || "GPU") + " 空闲 " + j.freeGb + "G ≥ " + j.minFreeGb + "G";
}

/* ComfyUI 的 /system_stats 里 system.ram_free / ram_total 是字节；
 * 不同版本可能改用 free_memory（MB）等别名，所以按候选键依次认。
 * probeComfy 只判状态码，这里顺手把它已经取过的那次响应缓存 60 秒给内存口径复用，
 * 免得状态轮询每 4 秒各打一次 /system_stats。 */
let comfyRamStatsCache = { at: 0, port: 0, origin: "", ram: null };

/**
 * 读一次后端的系统内存事实（空闲 / 总量，GB）。取不到返回 {free:null,total:null}
 * —— 量不到时所有护栏一律放行，绝不误杀任务。
 * @param {number} port
 * @param {{reuse?: boolean}} [opts] reuse=true（默认）时 60 秒内的同端口结果直接复用
 */
async function probeComfyRamStats(port, opts) {
  const p = Number(port) || DEFAULT_PORT;
  const reuse = !opts || opts.reuse !== false;
  const now = Date.now();
  if (reuse && comfyRamStatsCache.ram && comfyRamStatsCache.port === p && now - comfyRamStatsCache.at < COMFY_RAM_STATS_TTL_MS) {
    return comfyRamStatsCache.ram;
  }
  const empty = { free: null, total: null };
  let json = null;
  try {
    const r = await httpJson("GET", `http://127.0.0.1:${p}/system_stats`, null, 2500);
    json = (r && r.json) || null;
  } catch {
    json = null;
  }
  const sys = (json && json.system) || {};
  const bytes = (raw) => {
    const n = posNumOrNull(raw);
    return n == null ? null : (n > 1024 * 1024 ? n : n * 1024 * 1024) / 1024 ** 3;
  };
  const memPick = (bKeys, mbKeys) => {
    for (const k of bKeys) {
      const v = bytes(sys[k]);
      if (v != null) return v;
    }
    for (const k of mbKeys) {
      const n = posNumOrNull(sys[k]);
      if (n != null) return n / 1024;
    }
    return null;
  };
  const ram = {
    free: memPick(["ram_free"], ["free_memory", "ram_free_mb"]),
    total: memPick(["ram_total"], ["total_memory", "ram_total_mb"]),
  };
  comfyRamStatsCache = { at: now, port: p, origin: "comfy", ram };
  return ram;
}

/** 把这次任务前后两次采样的可用内存换算成「服务守住 / 本机紧张」判决。
 *  usedFrom 为 null（第一单量不到起点）时只能靠绝对水位判，判不出就返回 null = 放行。 */
function ramRailVerdict(beforeFreeGb, afterFreeGb, totalGb) {
  const before = posNumOrNull(beforeFreeGb);
  const after = posNumOrNull(afterFreeGb);
  const total = posNumOrNull(totalGb);
  const minFree = total ? total * (1 - POST_MEM_RAIL_GUARD_RATIO) : null;
  const keptGb = before != null && after != null && before - after > 0 ? before - after : 0;
  const keptRatio = total ? keptGb / total : null;
  const tightNow = after != null && (after <= POST_MEM_RAIL_MIN_FREE_GB || (minFree != null && after < minFree));
  const keepTooMuch = before != null && after != null && keptRatio != null && keptRatio > POST_MEM_RAIL_KEEP_RATIO;
  return {
    beforeGb: gb1(before),
    afterGb: gb1(after),
    totalGb: gb1(total),
    keptGb: gb1(keptGb),
    keptPct: keptRatio == null ? null : Math.round(keptRatio * 100),
    tightNow,
    keepTooMuch,
    recycle: !!(before != null && after != null && (tightNow || keepTooMuch)),
  };
}

/**
 * 等后端空闲（没有别的任务占着媒体锁 / 没有在跑的生成）最多 waitMs。
 * 回收是「任务之间」的动作：绝不能把另一个正在跑的任务的后端杀掉。
 */
async function waitBackendIdle(waitMs) {
  const deadline = Date.now() + Math.max(0, Number(waitMs) || 0);
  for (;;) {
    const lock = refreshStaleLock();
    if (!lock && !activeGenerate) return true;
    if (Date.now() >= deadline) return false;
    await sleep(2000);
  }
}

/**
 * 系统内存水位监视：每 2 秒采一次可用内存，记下最低值。
 * 只服务一件事 —— 把「跑满的是系统内存、显存反而空着」变成控制台里的实测数字，
 * 用户不必猜是不是显存不够（超分链本来就是逐帧过 GPU、帧张量攒在 RAM）。
 */
function startRamWatch() {
  const start = systemRamGb();
  const w = {
    minFree: start.free,
    total: start.total,
    stop() {
      if (w.timer) clearInterval(w.timer);
      w.timer = null;
      return w;
    },
  };
  try {
    w.timer = setInterval(() => {
      const now = systemRamGb();
      if (now.free != null && (w.minFree == null || now.free < w.minFree)) w.minFree = now.free;
    }, 2000);
    if (w.timer.unref) w.timer.unref();
  } catch {}
  return w;
}

/** 收尾：把这一单实测到的系统内存水位写进控制台（有压力才提醒，正常时只留一行事实）。 */
function appendPostRamReport(watch, ok) {
  if (!watch) return;
  const w = watch.stop();
  if (w.total == null || w.minFree == null) return;
  const used = Math.max(0, Math.round(w.total - w.minFree));
  appendConsole(
    "[post] " +
      (ok ? "完成" : "结束") +
      " · 系统内存最低剩 " +
      Math.round(w.minFree) +
      "G / 共 " +
      Math.round(w.total) +
      "G（峰值占用约 " +
      used +
      "G，均含系统与其它程序）",
  );
  if (w.minFree <= 2) {
    appendConsole(
      "[post] [warn] 本机系统内存已被跑满：这是超分链的固有峰值（整段视频的帧张量 + float32 副本都在 RAM，" +
        "逐帧过 GPU，所以显存反而是空的）。已启用 --cache-ram 在内存吃紧时释放 ComfyUI 的产物缓存；" +
        "仍吃紧请降目标长边 / 缩短时长 / 降帧率，或换内存更大的机器。",
    );
  }
}

/**
 * 超分单的峰值系统内存估算（GB）。
 * 峰值 ≈ max(源帧张量, 超分中间张量, 输出尺寸帧张量) + 一份同量级的拼接/float32 暂存 + 固定开销。
 * 依据 KJNodes ImageUpscaleWithModelBatched 的真实实现（逐批过 GPU → .cpu() 攒着 →
 * torch.cat → .float() 再复制一份），所以「显存空着、内存见顶」是这条链的常态。
 * 两个倍数分开算，别混：
 *  · 中间张量按**模型固有倍数**（权重名 x2 → 4 倍像素，x4 → 16 倍像素）——它是峰值主项，
 *    且只由源分辨率决定，与目标长边无关（所以只降目标长边对「进超分模型前的那些帧」没用，
 *    见 resolveUpscaleRamPlan 的预缩放）；
 *  · 输出张量按**用户选的倍率**（x2 时输出 = 源 × 2，输出端的 ImageScale 把 x4 模型的产物缩回来）。
 * upscaleOpts 省略时按 x4 模型 + x4 倍率（历史口径）。
 */
function estimateUpscaleRamGb(sourceW, sourceH, targetLongSide, frames, upscaleOpts) {
  const f = Math.max(0, Math.round(Number(frames) || 0));
  const sw = Math.max(0, Math.round(Number(sourceW) || 0));
  const sh = Math.max(0, Math.round(Number(sourceH) || 0));
  if (!f || !sw || !sh) return null;
  const gb = (px) => (px * f * BYTES_PER_F32_PX) / 1024 ** 3;
  const opts = upscaleOpts && typeof upscaleOpts === "object" ? upscaleOpts : {};
  const modelFactor = upscaleFactorOfModel(opts.model || POST_MODELS.upscale);
  const outScale = normalizeUpscaleScale(opts.scale);
  const sourceGb = gb(Math.floor(sw / 2) * 2 * (Math.floor(sh / 2) * 2));
  const mid = gb(Math.floor(sw / 2) * 2 * modelFactor * (Math.floor(sh / 2) * 2 * modelFactor));
  let target = 0;
  const long = Math.max(sw, sh);
  if (Number(targetLongSide) > 0 && long > 0) {
    const outLong = upscaleOutputLongSide(
      Math.max(POST_TARGET_LONG_SIDE_MIN, Math.round(Number(targetLongSide))),
      long,
      outScale,
    );
    const [tw, th] = postDimsForLongSide(sw, sh, Math.max(POST_TARGET_LONG_SIDE_MIN, outLong));
    target = gb(tw * th);
  }
  const peak = Math.max(sourceGb, mid, target);
  return Math.round((peak + peak * 0.6 + 1.5) * 10) / 10;
}

/** 按候选的超分参数估峰值（把「预缩放过的源尺寸」也算进去） */
function estimatePostPeakRamGb(srcW, srcH, upscaleOpts, frames) {
  const scale = Number(upscaleOpts && upscaleOpts.preScale);
  const k = Number.isFinite(scale) && scale > 0 && scale < 1 ? scale : 1;
  const long = Math.max(Number(srcW) || 0, Number(srcH) || 0);
  const preLong = k < 1 && long > 0 ? Math.max(1, Math.round(long * k)) : 0;
  const [w, h] = preLong > 0 ? postDimsForLongSide(srcW, srcH, preLong) : [srcW, srcH];
  return estimateUpscaleRamGb(
    w,
    h,
    (upscaleOpts && upscaleOpts.targetLongSide) || 0,
    frames,
    upscaleOpts,
  );
}

function planGbText(gb) {
  return gb == null ? "" : Math.round(Number(gb) * 10) / 10 + "G";
}

/**
 * 超分提交前的内存闸。峰值主项是「帧张量 × 模型倍数²（x4 权重 → ×16）」且只由源像素决定，
 * 所以依次做两件事：
 *  ① 目标长边二分（区间 [最低档, 请求值]）：目标越小 → 交回 RAM 的帧张量越小；
 *  ② 到最低档仍超预算 → **进超分前先把源帧整体缩到某个比例**（preScale / preDims）：
 *     源少 k² 倍，中间张量就少 k² 倍，这是唯一能真正压住峰值的杠杆（代价：最终画面是
 *     「缩了再放大」，不如直接从源放大细腻，但总比把整机内存跑满强）。
 * 预算 = min(当前可用内存, 总内存一半) - POST_RAM_RESERVE_GB；取不到元数据 / 系统内存则不调整。
 * 返回 { opts(含 preScale/preDims), meta, frames, budgetGb, beforeGb, afterGb, downgraded, overBudget }。
 */
function resolveUpscaleRamPlan(opts, sourceW, sourceH) {
  const plan = {
    meta: null,
    frames: 0,
    budgetGb: null,
    beforeGb: null,
    afterGb: null,
    downgraded: false,
    overBudget: false,
    stream: false,
  };
  let next = Object.assign({}, opts);
  const src = String(opts && opts.sourcePath ? opts.sourcePath : "");
  const meta = src ? probeMp4Meta(src) : null;
  if (!meta) return Object.assign(plan, { opts: next });
  plan.meta = {
    duration: Math.round((meta.duration || 0) * 100) / 100,
    width: meta.width,
    height: meta.height,
  };
  plan.frames = meta.frames;
  const w = Number(sourceW) || meta.width || 0;
  const h = Number(sourceH) || meta.height || 0;
  const ram = systemRamGb();
  if (ram.total) {
    const half = ram.total / 2;
    const usable = Math.min(ram.free != null ? ram.free : half, half);
    plan.budgetGb = Math.max(2, Math.round((usable - POST_RAM_RESERVE_GB) * 10) / 10);
  }
  plan.beforeGb = estimateUpscaleRamGb(w, h, next.targetLongSide, meta.frames, next);
  /* 流式档（超分 / 补帧共用这条判定）：超分新链逐帧 decode → 分块 → 立刻编码，
   * 补帧新链逐对插值 → 立刻编码，两者常驻内存都只与「当前那一帧 / tile + 模型」有关、
   * 与时长无关（见 h3-pack/post/stream_upscale.py 与 stream_interp.py 头注释），
   * 所以这里**不做任何降档**：不二分目标长边、也不做 preScale 预缩放、更不降倍率
   * —— 源越清晰成片越好，内存不再是约束。
   * 上面的 beforeGb 只是旧图链口径的对照数字，照样打进控制台。图档行为一字未变。 */
  if (String(next.engine || "") === "stream") {
    plan.stream = true;
    plan.afterGb = plan.beforeGb;
    return Object.assign(plan, { opts: next });
  }
  if (plan.beforeGb == null || plan.budgetGb == null || plan.beforeGb <= plan.budgetGb) {
    plan.afterGb = plan.beforeGb;
    return Object.assign(plan, { opts: next });
  }

  /* ① 目标长边二分：找「刚好放得进预算」的最大目标（画质损失最小的一档） */
  const reqTarget = Math.max(
    POST_TARGET_LONG_SIDE_MIN,
    Math.round(Number(next.targetLongSide) || POST_TARGET_LONG_SIDE_MIN),
  );
  let lo = POST_TARGET_LONG_SIDE_MIN;
  let hi = reqTarget;
  let best = null;
  for (let i = 0; i < 8 && lo <= hi; i++) {
    const mid = Math.floor((lo + hi) / 2);
    const probe = Object.assign({}, next, { targetLongSide: mid });
    const gb = estimatePostPeakRamGb(w, h, probe, meta.frames);
    if (gb != null && gb <= plan.budgetGb) {
      best = probe;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (best) {
    next = best;
    plan.downgraded = true;
    plan.afterGb = estimatePostPeakRamGb(w, h, next, meta.frames);
    return Object.assign(plan, { opts: next });
  }

  /* ② 目标已到最低档仍超预算（源本身太大）：进超分前预缩放源帧。
   *    步长 0.1 从大到小试，取「放得进预算且缩得最少」的那一档。 */
  const long = Math.max(Number(w) || 0, Number(h) || 0);
  let chosen = null;
  for (let step = 9; step >= 1; step--) {
    const k = step / 10;
    const preLong = Math.max(2, Math.round(long * k));
    const [pw, ph] = postDimsForLongSide(w, h, preLong);
    const cand = Object.assign({}, next, { preScale: k, preDims: [pw, ph], targetLongSide: preLong });
    const gb = estimatePostPeakRamGb(w, h, cand, meta.frames);
    if (gb != null && gb <= plan.budgetGb) {
      chosen = { opts: cand, gb };
      break;
    }
  }
  if (!chosen) {
    /* 连 0.1 倍都放不进预算：用最小档下发并标 overBudget，让控制台把代价说清楚 */
    const k = 0.1;
    const preLong = Math.max(2, Math.round(long * k));
    const [pw, ph] = postDimsForLongSide(w, h, preLong);
    const cand = Object.assign({}, next, { preScale: k, preDims: [pw, ph], targetLongSide: preLong });
    chosen = { opts: cand, gb: estimatePostPeakRamGb(w, h, cand, meta.frames) };
    plan.overBudget = true;
  }
  next = chosen.opts;
  plan.downgraded = true;
  plan.afterGb = chosen.gb;
  return Object.assign(plan, { opts: next });
}

/* ── 流式超分的运行件定位 ─────────────────────────────────────────────────
 * 解释器取 ComfyUI 隔离 venv（torch / av / kornia 都装在那里，与安装流程同一路径口径）；
 * 脚本取 h3-pack 整目录随包（build.json extraResources）——打包态从 process.resourcesPath
 * 拿（同 bundledPackRoot() 口径），再兜运行时更新包 packRoot()。 */

/** 流式超分用的解释器路径：<ComfyUI 目录>/venv/Scripts/pythonw.exe（不判存在，缺件时供日志指认；
 *  注意与 installDir 口径的 comfyVenvPython() 区分——这里吃的是 comfyDir() 的结果）。
 *  pythonw 而非 python.exe：GUI 子系统不分配控制台（Store 版 venv 的 python.exe shim 会弹终端窗），
 *  管道 stdout/stderr 照常写，见 backend-python.js */
function streamVenvPython(comfy) {
  const c = String(comfy || "");
  if (!c) return "";
  return quietPython(join(c, "venv", "Scripts", "python.exe"));
}

/** 流式超分脚本路径（不保证存在；取不到时返回首选候选，供控制台把缺件说清楚） */
function streamUpscaleScriptPath() {
  const cands = [];
  const push = (p) => {
    if (p && cands.indexOf(p) < 0) cands.push(p);
  };
  push(join(bundledPackRoot(), "post", POST_STREAM_SCRIPT));
  try {
    push(join(runtimePackRoot(), "post", POST_STREAM_SCRIPT));
  } catch {}
  for (const p of cands) {
    try {
      if (fs.existsSync(p)) return p;
    } catch {}
  }
  return cands[0] || "";
}

/** 流式补帧脚本路径（口径与 streamUpscaleScriptPath 一致：打包态 → 运行时更新包；不保证存在） */
function streamInterpScriptPath() {
  const cands = [];
  const push = (p) => {
    if (p && cands.indexOf(p) < 0) cands.push(p);
  };
  push(join(bundledPackRoot(), "post", POST_STREAM_INTERP_SCRIPT));
  try {
    push(join(runtimePackRoot(), "post", POST_STREAM_INTERP_SCRIPT));
  } catch {}
  for (const p of cands) {
    try {
      if (fs.existsSync(p)) return p;
    } catch {}
  }
  return cands[0] || "";
}

/* RIFE 权重探测结果的进程内缓存：一个 ComfyUI 目录只 stat 一遍
 * （流式补帧每单都要选路，权重不会在两次任务之间变，没必要反复读目录） */
let streamInterpWeightsCache = null; /* { comfy, path } */

/**
 * 探测本机已装的 RIFE 权重路径（口径与 stream_interp.py 的 _rife_dirs / discover_weights 一致：
 * custom_nodes/ComfyUI-Frame-Interpolation/ckpts/rife → ckpts/rife，先按官方文件名优先，
 * 再退目录内 rife*.pth 排序）。探测结果按 ComfyUI 目录缓存一次；找不到返回 ""（选路据此回退图）。
 */
function streamInterpWeightsPath(comfy) {
  const root = String(comfy || "");
  if (!root) return "";
  if (streamInterpWeightsCache && streamInterpWeightsCache.comfy === root) {
    return streamInterpWeightsCache.path;
  }
  const dirs = [
    join(root, "custom_nodes", "ComfyUI-Frame-Interpolation", "ckpts", "rife"),
    join(root, "ckpts", "rife"),
  ];
  let found = "";
  const isFile = (p) => {
    try {
      return fs.existsSync(p) && fs.statSync(p).isFile();
    } catch {
      return false;
    }
  };
  for (const d of dirs) {
    for (const name of POST_RIFE_WEIGHT_PREFERENCE) {
      if (isFile(join(d, name))) {
        found = join(d, name);
        break;
      }
    }
    if (found) break;
  }
  if (!found) {
    for (const d of dirs) {
      let names = [];
      try {
        names = fs
          .readdirSync(d)
          .filter((n) => /^rife.*\.pth$/i.test(n))
          .sort((a, b) => a.localeCompare(b));
      } catch {
        names = [];
      }
      if (names.length) {
        found = join(d, names[0]);
        break;
      }
    }
  }
  streamInterpWeightsCache = { comfy: root, path: found };
  return found;
}

/**
 * 超分引擎选路（纯函数，只吃事实、不碰文件系统）：给定环境事实决定走「逐帧流式」还是「图」。
 *  · upscale：默认流式（内存与时长无关）；显式 engine='graph' 或环境缺件时回退图；
 *  · interp（RIFE 补帧）：同样默认流式（常驻内存只与相邻两帧有关、与时长无关，
 *    见 h3-pack/post/stream_interp.py 头注释）；缺脚本 / 缺 venv / 缺 RIFE 权重时回退图；
 *  · 其它 kind → 图（原口径）。
 * ramInfo: { scriptExists, venvExists, weightsExists, forceGraph }
 * 返回 { engine:'stream'|'graph', reason }。
 */
function resolvePostEngine(kind, opts, ramInfo) {
  const info = ramInfo && typeof ramInfo === "object" ? ramInfo : {};
  if (kind === "interp") {
    const want = String((opts && opts.engine) || "stream").toLowerCase();
    if (want === "graph" || want === "comfy" || want === "legacy") {
      return { engine: "graph", reason: "requested_graph" };
    }
    const forced = String(info.forceGraph || "");
    if (forced) return { engine: "graph", reason: forced };
    if (!info.scriptExists) return { engine: "graph", reason: "interp_script_missing" };
    if (!info.venvExists) return { engine: "graph", reason: "interp_venv_missing" };
    if (!info.weightsExists) return { engine: "graph", reason: "interp_weights_missing" };
    return { engine: "stream", reason: "interp_default_stream" };
  }
  if (kind !== "upscale") return { engine: "graph", reason: "kind_not_upscale" };
  const want = String((opts && opts.engine) || "stream").toLowerCase();
  if (want === "graph" || want === "comfy" || want === "legacy") {
    return { engine: "graph", reason: "requested_graph" };
  }
  const forced = String(info.forceGraph || "");
  if (forced) return { engine: "graph", reason: forced };
  if (!info.scriptExists) return { engine: "graph", reason: "script_missing" };
  if (!info.venvExists) return { engine: "graph", reason: "venv_missing" };
  return { engine: "stream", reason: "default_stream" };
}

/** 补上视频扩展名（与 copyOutputToDir 的落名口径一致） */
function ensureVideoExt(name) {
  const n = String(name || "").trim() || "out.mp4";
  if (JOB_VIDEO_EXT_RE.test(n)) return n;
  return n + (path.extname(n) || ".mp4");
}

const POST_STREAM_DONE_EXIT_MS = 5000;
const POST_STREAM_EXIT_CLOSE_MS = 1500;
const POST_STREAM_KILL_SETTLE_MS = 3500;
const activeStreamKills = new Set();

function killActiveStreamJobs(why, targetNodeId) {
  const nid = targetNodeId ? String(targetNodeId) : "";
  for (const fn of [...activeStreamKills]) {
    if (nid && fn && fn.nodeId && fn.nodeId !== nid) continue;
    try {
      fn(why || "cancel");
    } catch {}
  }
}

/**
 * 逐帧分块流式超分：spawn ComfyUI venv python 跑 h3-pack/post/stream_upscale.py。
 * 内存与视频时长无关（见脚本头注释），所以 16G 机器也能跑 15 秒级 x2/x4 超分。
 * 入参：{ py, script, nodeId, sourcePath, outPath, modelPath, scale, targetLongSide,
 *         tile, overlap, precision, crf, preset, fps }
 * 进度：脚本 stdout 每帧一行 JSON（meta / progress / done / error）→ emitProgress。
 * 取消：activeGenerate.abort（用户停止 / 释放显存）→ 向子进程 stdin 写 cancel 后杀掉；
 *      脚本自己会删半成品（退出码 4）。
 * 成功 resolve { path, bytes, frames, seconds, peakRamMb, peakVramMb }；
 * 失败 reject（err.oom = true 表示显存/内存不足，供上层降档重试）。
 */
function runStreamUpscaleJob(job) {
  const j = job || {};
  const nodeId = String(j.nodeId || "");
  return new Promise((resolve, reject) => {
    const tileNum = Number(j.tile);
    const tileArg = Number.isFinite(tileNum) && tileNum > 0 ? Math.max(64, Math.round(tileNum)) : 0;
    const batchArg = Math.max(0, Math.min(16, Math.round(Number(j.batchSize) || 0)));
    const args = [
      String(j.script),
      "--input",
      String(j.sourcePath),
      "--output",
      String(j.outPath),
      "--model",
      String(j.modelPath || ""),
      "--scale",
      String(Math.round(Number(j.scale) || 2)),
      "--target-long-side",
      String(Math.max(0, Math.round(Number(j.targetLongSide) || 0))),
      "--tile",
      String(tileArg),
      "--overlap",
      String(Math.max(0, Math.round(Number(j.overlap) || 0))),
      "--batch-size",
      String(batchArg),
      "--precision",
      String(j.precision || "fp16"),
      "--codec",
      String(j.codec || "auto"),
      "--crf",
      String(Math.max(0, Math.round(Number(j.crf) || POST_STREAM_DEFAULT_CRF))),
      "--preset",
      String(j.preset || POST_STREAM_DEFAULT_PRESET),
      "--progress-every",
      "1",
    ];
    if (Number(j.fps) > 0) args.push("--fps", String(Number(j.fps)));
    appendConsole("[post] $ " + [String(j.py), ...args].join(" "));

    /* 体检（backend-python.js 的真源）：坏解释器（venv 基座被删）一 spawn 就弹 Python Launcher
       消息框，这里直接把这次后处理判失败，不弹框 */
    const bad = pythonHealth(String(j.py));
    if (!bad.ok) {
      reject(new Error(bad.message));
      return;
    }

    const env = Object.assign({}, process.env, {
      PYTHONIOENCODING: "utf-8",
      PYTHONUNBUFFERED: "1",
      MALLOC_ARENA_MAX: process.env.MALLOC_ARENA_MAX || "1",
    });
    let child;
    try {
      child = spawn(String(j.py), args, {
        cwd: path.dirname(String(j.script)) || undefined,
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
        env,
      });
    } catch (e) {
      reject(e);
      return;
    }

    let stdoutBuf = "";
    let stderrTail = "";
    let last = null; /* 最后一条 done / error 回执 */
    let killed = false;
    let settled = false;
    let exitCode = null;
    let doneTimer = null;
    let exitTimer = null;
    let killTimer = null;
    const ownActiveGen = activeGenerate;
    let poll = null;
    const cleanup = () => {
      if (poll) {
        clearInterval(poll);
        poll = null;
      }
      if (doneTimer) {
        clearTimeout(doneTimer);
        doneTimer = null;
      }
      if (exitTimer) {
        clearTimeout(exitTimer);
        exitTimer = null;
      }
      if (killTimer) {
        clearTimeout(killTimer);
        killTimer = null;
      }
      activeStreamKills.delete(killChild);
      if (activeGenerate && activeGenerate.streamKill === killChild) activeGenerate.streamKill = null;
      if (ownActiveGen && ownActiveGen.streamKill === killChild) ownActiveGen.streamKill = null;
    };
    const finish = (code, forcedAfterDone) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (stdoutBuf.trim()) {
        const tail = stdoutBuf;
        stdoutBuf = "";
        onLine(tail);
      }
      const streamCancelled =
        !forcedAfterDone &&
        (killed ||
          code === 4 ||
          (last && last.error === "cancelled") ||
          (activeGenerate && activeGenerate.abort) ||
          (ownActiveGen && ownActiveGen.abort));
      if (streamCancelled) {
        const err = new Error("cancelled");
        err.streamCancelled = true;
        reject(err);
        return;
      }
      const outPath = String((last && last.output) || j.outPath || "");
      const okDone = (code === 0 || forcedAfterDone) && last && last.type === "done" && last.ok && outPath && fs.existsSync(outPath);
      if (okDone) {
        let bytes = 0;
        try {
          bytes = fs.statSync(outPath).size || 0;
        } catch {}
        resolve({
          path: outPath,
          bytes,
          frames: Number(last.frames) || 0,
          seconds: Number(last.seconds) || 0,
          peakRamMb: Number(last.peakRamMb) || 0,
          peakVramMb: Number(last.peakVramMb) || 0,
        });
        return;
      }
      /* 没出成片：不留半成品（取消 / OOM / 失败都清掉；脚本自身也会尽力删一遍），
       * 交回上层决定是降档重试还是回退图路径。 */
      if (outPath) {
        try {
          if (fs.existsSync(outPath)) fs.rmSync(outPath, { force: true });
        } catch {}
      }
      const msg =
        (last && last.message) || stderrTail.trim() || "stream_upscale.py 退出码 " + code;
      const err = new Error("stream_upscale_failed: " + String(msg).slice(0, 800));
      err.code = code;
      err.detail = String(msg).slice(0, 800);
      err.oom = code === 3 || !!(last && last.error === "oom") || isPostOomError(msg);
      reject(err);
    };
    const killChild = (why) => {
      if (killed || settled) return;
      killed = true;
      if (doneTimer) {
        clearTimeout(doneTimer);
        doneTimer = null;
      }
      appendConsole("[post] 流式超分收到停止信号（" + String(why || "cancel") + "）→ 终止子进程");
      try {
        child.stdin.write("cancel\n");
      } catch {}
      try {
        if (child.stdin && !child.stdin.destroyed) child.stdin.end();
      } catch {}
      try {
        child.kill();
      } catch {}
      if (child && child.pid) {
        const t = setTimeout(() => {
          if (!settled && exitCode == null) killPidTree(child.pid).catch(() => {});
        }, 800);
        if (t.unref) t.unref();
      }
      killTimer = setTimeout(() => finish(4, false), POST_STREAM_KILL_SETTLE_MS);
      if (killTimer.unref) killTimer.unref();
    };
    killChild.nodeId = nodeId;
    activeStreamKills.add(killChild);
    if (activeGenerate && activeGenerate.nodeId === nodeId) activeGenerate.streamKill = killChild;
    poll = setInterval(() => {
      if ((activeGenerate && activeGenerate.abort) || (ownActiveGen && ownActiveGen.abort)) {
        killChild("activeGenerate.abort");
      }
    }, 300);

    const onLine = (line) => {
      const t = String(line || "").trim();
      if (!t) return;
      let ev = null;
      try {
        ev = JSON.parse(t);
      } catch {
        appendConsole("[post][stream] " + t);
        return;
      }
      if (!ev || typeof ev !== "object") return;
      if (ev.type === "meta") {
        const tileText = Number(ev.tile) > 0 ? "tile " + ev.tile : "整帧";
        const batchText = Number(ev.batchSize) > 1 ? " · batch " + ev.batchSize : "";
        const codecText = ev.codec ? " · " + ev.codec : "";
        appendConsole(
          "[post] 流式超分启动：" +
            ev.sourceWidth +
            "x" +
            ev.sourceHeight +
            " → " +
            ev.outWidth +
            "x" +
            ev.outHeight +
            " · " +
            String(ev.device || "") +
            " / " +
            String(ev.precision || "") +
            " · " +
            tileText +
            batchText +
            codecText +
            " · 音轨 " +
            (ev.audio ? "直拷" : "无"),
        );
        emitProgress({
          phase: "post",
          nodeId,
          message:
            "流式超分：" +
            ev.sourceWidth +
            "x" +
            ev.sourceHeight +
            " → " +
            ev.outWidth +
            "x" +
            ev.outHeight +
            " · " +
            String(ev.device || "") +
            " · " +
            tileText,
          pct: 2,
        });
      } else if (ev.type === "progress") {
        const frames = Number(ev.frames) || 0;
        const frame = Number(ev.frame) || 0;
        emitProgress({
          phase: "post",
          nodeId,
          message:
            "流式超分 " +
            frame +
            "/" +
            frames +
            " 帧 · 峰值内存 " +
            gb1((Number(ev.peakRamMb) || 0) / 1024) +
            "G" +
            (Number(ev.peakVramMb)
              ? " · 显存 " + gb1((Number(ev.peakVramMb) || 0) / 1024) + "G"
              : ""),
          pct: Math.max(2, Math.min(99, Math.round(Number(ev.pct) || 0))),
        });
      } else if (ev.type === "done" || ev.type === "error") {
        last = ev;
        try {
          if (child.stdin && !child.stdin.destroyed) child.stdin.end();
        } catch {}
        if (!settled && !doneTimer) {
          doneTimer = setTimeout(() => {
            doneTimer = null;
            if (settled || killed || (activeGenerate && activeGenerate.abort) || (ownActiveGen && ownActiveGen.abort)) {
              return;
            }
            appendConsole(
              "[post] 流式超分已输出 " + ev.type + " 但子进程未退出 → 强制回收子进程并继续收尾",
            );
            try {
              child.kill();
            } catch {}
            if (child && child.pid) killPidTree(child.pid).catch(() => {});
            finish(ev.type === "done" && ev.ok ? 0 : 1, ev.type === "done" && !!ev.ok);
          }, POST_STREAM_DONE_EXIT_MS);
          if (doneTimer.unref) doneTimer.unref();
        }
      } else {
        appendConsole("[post][stream] " + t);
      }
    };

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (c) => {
      stdoutBuf += c;
      let i;
      while ((i = stdoutBuf.indexOf("\n")) >= 0) {
        const line = stdoutBuf.slice(0, i);
        stdoutBuf = stdoutBuf.slice(i + 1);
        onLine(line);
      }
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (c) => {
      stderrTail = (stderrTail + c).slice(-4000);
      for (const ln of String(c).split(/\r?\n/)) {
        if (ln.trim()) appendConsole("[post][stream] " + ln.trim());
      }
    });
    child.on("error", (e) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(e);
    });
    child.on("exit", (code) => {
      exitCode = code;
      if (!settled && !exitTimer) {
        exitTimer = setTimeout(() => finish(code, false), POST_STREAM_EXIT_CLOSE_MS);
        if (exitTimer.unref) exitTimer.unref();
      }
    });
    child.on("close", (code) => finish(code, false));
  });
}

/**
 * 逐帧流式补帧：spawn ComfyUI venv python 跑 h3-pack/post/stream_interp.py。
 * 常驻内存只与「相邻两帧 + 模型」有关、与时长/总帧数无关（见脚本头注释），
 * 所以 16G 机器也能对 15 秒级视频做 2x / 4x 补帧（旧图链要把整段帧张量攒在 RAM 里）。
 * 入参：{ py, script, nodeId, sourcePath, outPath, modelPath, comfyRoot, multiplier,
 *         maxLongSide, scaleFactor, precision, clearCacheEvery, crf, preset, fps }
 * 进度：脚本 stdout 每帧一行 JSON（meta / progress / done / error）→ emitProgress。
 * 取消：activeGenerate.abort（用户停止 / 释放显存）→ 向子进程 stdin 写 cancel 后杀掉；
 *      脚本自己会删半成品（退出码 4）。
 * 成功 resolve { path, bytes, frames, seconds, peakRamMb, peakVramMb }；
 * 失败 reject（err.oom = true 表示显存/内存不足，供上层降档重试）。
 */
function runStreamInterpJob(job) {
  const j = job || {};
  const nodeId = String(j.nodeId || "");
  return new Promise((resolve, reject) => {
    const args = [
      String(j.script),
      "--input",
      String(j.sourcePath),
      "--output",
      String(j.outPath),
      "--multiplier",
      String(Math.max(1, Math.round(Number(j.multiplier) || 2))),
      "--max-long-side",
      String(Math.max(0, Math.round(Number(j.maxLongSide) || 0))),
      "--scale-factor",
      String(Number(j.scaleFactor) || 1.0),
      "--precision",
      String(j.precision || "fp16"),
      "--clear-cache-every",
      String(Math.max(1, Math.round(Number(j.clearCacheEvery) || 1))),
      "--crf",
      String(Math.max(0, Math.round(Number(j.crf) || POST_STREAM_DEFAULT_CRF))),
      "--preset",
      String(j.preset || POST_STREAM_DEFAULT_PRESET),
      "--progress-every",
      "1",
    ];
    /* 权重：宿主已探到就显式给（免脚本再 stat 一遍）；同时兜 --comfy-root 让脚本自己也能找 */
    if (j.modelPath) args.push("--model", String(j.modelPath));
    if (j.comfyRoot) args.push("--comfy-root", String(j.comfyRoot));
    if (Number(j.fps) > 0) args.push("--fps", String(Number(j.fps)));
    appendConsole("[post] $ " + [String(j.py), ...args].join(" "));

    /* 体检（backend-python.js 的真源）：坏解释器（venv 基座被删）一 spawn 就弹 Python Launcher
       消息框，这里直接把这次后处理判失败，不弹框 */
    const bad = pythonHealth(String(j.py));
    if (!bad.ok) {
      reject(new Error(bad.message));
      return;
    }

    const env = Object.assign({}, process.env, {
      PYTHONIOENCODING: "utf-8",
      PYTHONUNBUFFERED: "1",
      MALLOC_ARENA_MAX: process.env.MALLOC_ARENA_MAX || "1",
    });
    if (j.comfyRoot) env.MTNODE_COMFY_ROOT = String(j.comfyRoot);
    let child;
    try {
      child = spawn(String(j.py), args, {
        cwd: path.dirname(String(j.script)) || undefined,
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
        env,
      });
    } catch (e) {
      reject(e);
      return;
    }

    let stdoutBuf = "";
    let stderrTail = "";
    let last = null; /* 最后一条 done / error 回执 */
    let killed = false;
    let settled = false;
    let exitCode = null;
    let doneTimer = null;
    let exitTimer = null;
    let killTimer = null;
    const ownActiveGen = activeGenerate;
    let poll = null;
    const cleanup = () => {
      if (poll) {
        clearInterval(poll);
        poll = null;
      }
      if (doneTimer) {
        clearTimeout(doneTimer);
        doneTimer = null;
      }
      if (exitTimer) {
        clearTimeout(exitTimer);
        exitTimer = null;
      }
      if (killTimer) {
        clearTimeout(killTimer);
        killTimer = null;
      }
      activeStreamKills.delete(killChild);
      if (activeGenerate && activeGenerate.streamKill === killChild) activeGenerate.streamKill = null;
      if (ownActiveGen && ownActiveGen.streamKill === killChild) ownActiveGen.streamKill = null;
    };
    const finish = (code, forcedAfterDone) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (stdoutBuf.trim()) {
        const tail = stdoutBuf;
        stdoutBuf = "";
        onLine(tail);
      }
      const streamCancelled =
        !forcedAfterDone &&
        (killed ||
          code === 4 ||
          (last && last.error === "cancelled") ||
          (activeGenerate && activeGenerate.abort) ||
          (ownActiveGen && ownActiveGen.abort));
      if (streamCancelled) {
        const err = new Error("cancelled");
        err.streamCancelled = true;
        reject(err);
        return;
      }
      const outPath = String((last && last.output) || j.outPath || "");
      const okDone = (code === 0 || forcedAfterDone) && last && last.type === "done" && last.ok && outPath && fs.existsSync(outPath);
      if (okDone) {
        let bytes = 0;
        try {
          bytes = fs.statSync(outPath).size || 0;
        } catch {}
        resolve({
          path: outPath,
          bytes,
          frames: Number(last.frames) || 0,
          seconds: Number(last.seconds) || 0,
          peakRamMb: Number(last.peakRamMb) || 0,
          peakVramMb: Number(last.peakVramMb) || 0,
        });
        return;
      }
      /* 没出成片：不留半成品（取消 / OOM / 失败都清掉；脚本自身也会尽力删一遍），
       * 交回上层决定是降档重试还是回退图路径。 */
      if (outPath) {
        try {
          if (fs.existsSync(outPath)) fs.rmSync(outPath, { force: true });
        } catch {}
      }
      const msg =
        (last && last.message) || stderrTail.trim() || "stream_interp.py 退出码 " + code;
      const err = new Error("stream_interp_failed: " + String(msg).slice(0, 800));
      err.code = code;
      err.detail = String(msg).slice(0, 800);
      err.oom = code === 3 || !!(last && last.error === "oom") || isPostOomError(msg);
      reject(err);
    };
    const killChild = (why) => {
      if (killed || settled) return;
      killed = true;
      if (doneTimer) {
        clearTimeout(doneTimer);
        doneTimer = null;
      }
      appendConsole("[post] 流式补帧收到停止信号（" + String(why || "cancel") + "）→ 终止子进程");
      try {
        child.stdin.write("cancel\n");
      } catch {}
      try {
        if (child.stdin && !child.stdin.destroyed) child.stdin.end();
      } catch {}
      try {
        child.kill();
      } catch {}
      if (child && child.pid) {
        const t = setTimeout(() => {
          if (!settled && exitCode == null) killPidTree(child.pid).catch(() => {});
        }, 800);
        if (t.unref) t.unref();
      }
      killTimer = setTimeout(() => finish(4, false), POST_STREAM_KILL_SETTLE_MS);
      if (killTimer.unref) killTimer.unref();
    };
    killChild.nodeId = nodeId;
    activeStreamKills.add(killChild);
    if (activeGenerate && activeGenerate.nodeId === nodeId) activeGenerate.streamKill = killChild;
    poll = setInterval(() => {
      if ((activeGenerate && activeGenerate.abort) || (ownActiveGen && ownActiveGen.abort)) {
        killChild("activeGenerate.abort");
      }
    }, 300);

    const onLine = (line) => {
      const t = String(line || "").trim();
      if (!t) return;
      let ev = null;
      try {
        ev = JSON.parse(t);
      } catch {
        appendConsole("[post][stream] " + t);
        return;
      }
      if (!ev || typeof ev !== "object") return;
      if (ev.type === "meta") {
        appendConsole(
          "[post] 流式补帧启动：" +
            ev.sourceWidth +
            "x" +
            ev.sourceHeight +
            " · " +
            ev.multiplier +
            "x · RIFE " +
            String(ev.arch || "") +
            " · " +
            String(ev.device || "") +
            " / " +
            String(ev.precision || "") +
            " · 音轨 " +
            (ev.audio ? "直拷" : "无"),
        );
        emitProgress({
          phase: "post",
          nodeId,
          message:
            "流式补帧：" +
            ev.sourceWidth +
            "x" +
            ev.sourceHeight +
            " · " +
            ev.multiplier +
            "x · RIFE " +
            String(ev.arch || "") +
            " · " +
            String(ev.device || ""),
          pct: 2,
        });
      } else if (ev.type === "progress") {
        const frames = Number(ev.frames) || 0;
        const frame = Number(ev.frame) || 0;
        emitProgress({
          phase: "post",
          nodeId,
          message:
            "流式补帧 " +
            frame +
            "/" +
            frames +
            " 帧 · 已出 " +
            (Number(ev.outFrames) || 0) +
            " 帧 · 峰值内存 " +
            gb1((Number(ev.peakRamMb) || 0) / 1024) +
            "G" +
            (Number(ev.peakVramMb)
              ? " · 显存 " + gb1((Number(ev.peakVramMb) || 0) / 1024) + "G"
              : ""),
          pct: Math.max(2, Math.min(99, Math.round(Number(ev.pct) || 0))),
        });
      } else if (ev.type === "done" || ev.type === "error") {
        last = ev;
        try {
          if (child.stdin && !child.stdin.destroyed) child.stdin.end();
        } catch {}
        if (!settled && !doneTimer) {
          doneTimer = setTimeout(() => {
            doneTimer = null;
            if (settled || killed || (activeGenerate && activeGenerate.abort) || (ownActiveGen && ownActiveGen.abort)) {
              return;
            }
            appendConsole(
              "[post] 流式补帧已输出 " + ev.type + " 但子进程未退出 → 强制回收子进程并继续收尾",
            );
            try {
              child.kill();
            } catch {}
            if (child && child.pid) killPidTree(child.pid).catch(() => {});
            finish(ev.type === "done" && ev.ok ? 0 : 1, ev.type === "done" && !!ev.ok);
          }, POST_STREAM_DONE_EXIT_MS);
          if (doneTimer.unref) doneTimer.unref();
        }
      } else {
        appendConsole("[post][stream] " + t);
      }
    };

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (c) => {
      stdoutBuf += c;
      let i;
      while ((i = stdoutBuf.indexOf("\n")) >= 0) {
        const line = stdoutBuf.slice(0, i);
        stdoutBuf = stdoutBuf.slice(i + 1);
        onLine(line);
      }
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (c) => {
      stderrTail = (stderrTail + c).slice(-4000);
      for (const ln of String(c).split(/\r?\n/)) {
        if (ln.trim()) appendConsole("[post][stream] " + ln.trim());
      }
    });
    child.on("error", (e) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(e);
    });
    child.on("exit", (code) => {
      exitCode = code;
      if (!settled && !exitTimer) {
        exitTimer = setTimeout(() => finish(code, false), POST_STREAM_EXIT_CLOSE_MS);
        if (exitTimer.unref) exitTimer.unref();
      }
    });
    child.on("close", (code) => finish(code, false));
  });
}

let getDataDir = null;
let getMainWin = null;
let appRoot = null;
let getDsh = null;
/** 画布资产目录解析（main.js 传入的 assetDirFor(wfId)）：调用方没给输出路径时产物直接落这里，
 *  与 proc_image 同一去处（%APPDATA%\pipeline-console\assets\<wfId>） */
let assetDirFor = null;
let consoleWin = null;
let loadedUiStamp = ""; /* 管理窗当前已加载的 UI 指纹，变了就该 reload 而不是继续显示旧页面 */
/** Console 停靠面板：consolePaneW = 页面报来的面板宽度（0 = 收起），
 *  consolePaneApplied = 宿主真的往左撑开了多少像素（可能被屏幕边缘钳小）。
 *  收起时按 applied 还回去，窗口才不会走偏。 */
let consolePaneW = 0;
let consolePaneApplied = 0;
let installing = false;
let installCancel = false;
let gpuTimer = null;
/** @type {import('child_process').ChildProcess|null} */
let backendProc = null;
let backendStopSeq = 0;
let ramRecycleTimer = null;
/** @type {{ nodeId: string, abort?: boolean, promptId?: string, req?: import('http').ClientRequest|null }|null} */
let activeGenerate = null;

/* 全局媒体锁活性探针（判定口径见 media-gen-global-lock.js 头部）：
   内存里有没有在途任务 = 真相；后端进程已死 → 锁是死的（外置 ComfyUI 判不了，跳过）。
   不注册这个探针，锁文件就会被当成「没人认领的残留」当场清掉。 */
registerHostProbe("h3", {
  isBusy: () => (activeGenerate && activeGenerate.nodeId) || "",
  isAlive: () => {
    try {
      const meta = loadPidMeta();
      if (meta && meta.external) return true;
    } catch {}
    return backendRunning();
  },
});

/** dsh.run 鉴权：复用 MTNode 设置里的模型 API Key（非环境变量 / 非强制 deepseek-official）。 */
function h3DshAuthOrError() {
  const auth = resolveDshRunAuth(getDataDir());
  if (!auth.ok) return auth;
  return {
    ok: true,
    runFields: {
      model: auth.model,
      maxTokens: auth.maxTokens,
      apiKey: auth.apiKey,
      baseUrl: auth.baseUrl,
      webSearchApiKey: auth.webSearchApiKey,
      provider: auth.provider,
      mtnodeProviders: auth.mtnodeProviders,
    },
  };
}

function join(...a) {
  return path.join(...a);
}
function mk(p) {
  fs.mkdirSync(p, { recursive: true });
  return p;
}
function h3Root() {
  return mk(join(getDataDir(), "h3"));
}
/** 托管输出临时区：调用方没给输出路径、又拿不到画布资产目录时的兜底落点（数据目录内，不是应用文件夹） */
function h3TempOutDir() {
  return mk(join(h3Root(), "asset-tmp"));
}
/** 托管落点解析：优先画布资产目录 assetDirFor(wfId)，否则数据目录里的 asset-tmp。
 *  返回 { dir, warn }；warn 非空即回执要带的 managed_output_dir 说明（口径同其它本地后端）。
 *  注意：只有调用方**没给** outputDir 时才调用本函数 —— 显式传路径的分支一行不动。 */
function resolveManagedOutDir(wfId, askedFor) {
  let dir = "";
  const wf = String(wfId || "");
  if (wf && typeof assetDirFor === "function") {
    try {
      dir = String(assetDirFor(wf) || "");
    } catch {
      dir = "";
    }
  }
  if (!dir) dir = h3TempOutDir();
  mk(dir);
  return {
    dir,
    warn:
      "managed_output_dir: 调用方未指定 " + askedFor + "，产物落在应用托管目录（" + dir +
      "），未写入应用文件夹；需要固定位置请显式传 " + askedFor + "。",
  };
}
/** 托管兜底命名主干：<nodeId 尾 8 位>-<时间戳>（扩展名交给本宿主已有的 uniqueFileInDir 补 / 查重） */
function managedOutBaseName(nodeId, tag) {
  const tail = String(nodeId || "").slice(-8) || String(tag || "h3");
  return tail + "-" + Date.now();
}
function configPath() {
  return join(h3Root(), "config.json");
}
function installedMetaPath() {
  return join(h3Root(), "installed.json");
}
function pidPath() {
  return join(h3Root(), "backend-pid.json");
}
function consoleLogPath() {
  return join(h3Root(), "console.log");
}
function bundledPackRoot() {
  if (app.isPackaged) {
    const fromRes = join(process.resourcesPath, "h3-pack");
    if (fs.existsSync(fromRes)) return fromRes;
  }
  return join(appRoot || path.join(__dirname, ".."), "h3-pack");
}
function runtimePackRoot() {
  return join(h3Root(), "runtime");
}
function packVersionAt(dir) {
  try {
    const man = readJson(join(dir, "manifest.json"), null);
    return String((man && man.version) || "") || "";
  } catch {
    return "";
  }
}
function packRoot() {
  const bundled = bundledPackRoot();
  const runtime = runtimePackRoot();
  const rtVer = fs.existsSync(join(runtime, "manifest.json")) ? packVersionAt(runtime) : "";
  const bdVer = fs.existsSync(join(bundled, "manifest.json")) ? packVersionAt(bundled) : "";
  if (rtVer && bdVer && verGt(bdVer, rtVer)) return bundled;
  if (rtVer) return runtime;
  return bundled;
}
function uiEntry() {
  const packed = join(h3Root(), "ui", "index.html");
  if (fs.existsSync(packed)) return packed;
  return join(__dirname, "ui", "index.html");
}

function readJson(p, fb) {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return fb;
  }
}
function writeJson(p, v) {
  mk(path.dirname(p));
  const tmp = p + ".tmp" + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(v, null, 2), "utf8");
  fs.renameSync(tmp, p);
}

function normalizeReserveVramGb(v) {
  const n = Number(v);
  if (v == null || v === "" || !Number.isFinite(n) || n < 0) return DEFAULT_RESERVE_VRAM_GB;
  return Math.min(16, Math.round(n * 10) / 10);
}

function normalizeVramHeadroomGb(v) {
  const n = Number(v);
  if (v == null || v === "" || !Number.isFinite(n) || n < 0) return DEFAULT_VRAM_HEADROOM_GB;
  return Math.min(16, Math.round(n * 10) / 10);
}

function normalizeModelTier(v) {
  const s = String(v || "").trim().toLowerCase();
  if (s === "w6a8" || s === "int8" || s === "auto") return s;
  return "auto";
}

function defaultConfig() {
  return {
    installDir: "",
    port: DEFAULT_PORT,
    cudaPython: "",
    wantRunning: false,
    optVramProfileVer: OPT_VRAM_PROFILE_VER,
    /* 16G / 24G 防卡死与启动优化（24G 目标 18–20G Resident + 高速 DMA）：
     *  · optDisableDynamicVram：默认 false（保持 ComfyUI 0.34+ comfy-aimdo 动态显存开启）。
     *    Windows WDDM 下 torch.cuda.mem_get_info() 看不到其它进程占用的显存，关掉 DynamicVRAM
     *    会导致旧 ModelPatcher 误以为全卡空闲而把 DiT 硬塞进 WDDM 共享内存，卡死在节点 15
     *    （SamplerCustomAdvanced 0/20，GPU 功耗跌至 ~120W）。开启 DynamicVRAM 后 comfy-aimdo
     *    通过 NVML 实时感知全卡显存压力 + 配合采样前 VRAM_Debug 卸模型，稳定吃满目标显存预算。
     *  · optVramHeadroomGb：配合 DynamicVRAM 传 --vram-headroom（默认 1.5G），让 comfy-aimdo
     *    计入其它程序占用的显存并保留足够安全余量，避免 WDDM 共享内存溢出同时保持高权重驻留。
     *  · optDisableComfyCompiler：关闭 aimdo 内存图编译与 CUDA Graph 录制（默认开），避免
     *    malloc_graph 死锁 / 图打断与 Windows 栈溢出。
     *  · optDisablePinnedMemory：默认 false（启用 comfy-aimdo Pinned DMA，Windows 下由 ComfyUI
     *    自动封顶至物理内存 40%）；显著加快 DynamicVRAM 权重交换与多 LoRA 流式传输。
     *  · optReserveVramGb：预留安全垫，默认 1G；若用户手动勾选 --disable-dynamic-vram，
     *    启动时会自动叠加当前其它进程已占用的显存，防止旧分配器溢出 WDDM。
     *  · optExpandableSegments：仅配合 --disable-cuda-malloc 有效，cu130 默认关闭。 */
    optDisableDynamicVram: false,
    optDisableComfyCompiler: true,
    optDisablePinnedMemory: false,
    optFp16Intermediates: true,
    optExpandableSegments: false,
    optReserveVramGb: DEFAULT_RESERVE_VRAM_GB,
    optVramHeadroomGb: DEFAULT_VRAM_HEADROOM_GB,
    optModelTier: "auto",
    /* 后端 BLAS / OpenMP 线程上限：0 = 不改环境变量（留给想自己调的机器）。
     * 默认 8：线程池每个线程都有自己的 malloc arena 与缓冲，超分链的大块张量被摊在
     * 多份缓存里就再也回不到系统 —— 这是「内存持续攀升」的第二个来源。 */
    optArenaThreads: 8,
    /* ComfyUI 系统内存（RAM）缓存保留下限，单位 GB；0 = 不加 --cache-ram（退回归服务默认）。
     * 默认 8：超分链要在 RAM 里攒整段视频的帧张量，不给上限时 ComfyUI 会把中间产物留到
     * 128G 才放，64G 机器必被跑满（而显存空着）。见 POST_CACHE_RAM_ACTIVE_GB 注释。 */
    optCacheRamGb: POST_CACHE_RAM_ACTIVE_GB,
    /* 内存护栏：任务之间发现「服务守住的内存 > 一半内存」或本机已低于硬闸 → 重启后端回收。
     * 默认开：常驻的 Python 进程跑几单 4K 超分 / 补帧后 RSS 只涨不落，不回收就会一单比一单紧。
     * 关掉 = 只靠 --cache-ram 与提交前内存闸（单次峰值照旧压，进程本身不再重启）。 */
    optRebuildOnRamHigh: true,
  };
}
function loadConfig() {
  const raw = readJson(configPath(), {}) || {};
  const cfg = Object.assign(defaultConfig(), raw);
  /* 一次性迁移旧版配置：
   *  · v1→v2：把旧硬编码 4G reserve 与 cu130 冲突的 expandable_segments 迁到新默认；
   *  · v2→v3：v2 曾默认开启 --disable-dynamic-vram，导致 Windows WDDM 下其它进程占显存时
   *    卡死在节点 15（SamplerCustomAdvanced）；升级后恢复 DynamicVRAM + --vram-headroom 2，
   *    后续用户在 UI 手动改过的选项一律保留。 */
  const prevVer = Number(raw.optVramProfileVer || 0);
  if (prevVer < OPT_VRAM_PROFILE_VER) {
    if (prevVer < 2) {
      if (raw.optReserveVramGb === 4) cfg.optReserveVramGb = DEFAULT_RESERVE_VRAM_GB;
      if (raw.optExpandableSegments === true) cfg.optExpandableSegments = false;
    }
    if (prevVer < 3) {
      if (raw.optDisableDynamicVram === true) cfg.optDisableDynamicVram = false;
      if (raw.optVramHeadroomGb == null) cfg.optVramHeadroomGb = DEFAULT_VRAM_HEADROOM_GB;
    }
    if (prevVer < 4) {
      if (raw.optDisablePinnedMemory === true && os.totalmem() >= 24 * 1024 * 1024 * 1024) {
        cfg.optDisablePinnedMemory = false;
      }
      if (raw.optVramHeadroomGb === 2) cfg.optVramHeadroomGb = DEFAULT_VRAM_HEADROOM_GB;
      if (raw.optReserveVramGb === 1.5) cfg.optReserveVramGb = DEFAULT_RESERVE_VRAM_GB;
    }
    cfg.optVramProfileVer = OPT_VRAM_PROFILE_VER;
  }
  cfg.optReserveVramGb = normalizeReserveVramGb(cfg.optReserveVramGb);
  cfg.optVramHeadroomGb = normalizeVramHeadroomGb(cfg.optVramHeadroomGb);
  cfg.optModelTier = normalizeModelTier(cfg.optModelTier);
  /* 安装目录空着就按盘上事实认回来（见 recoverInstallDir）：画布 video_gen 只读这里，
   * 配置被清过之后用户补插件根目录 / 在安装窗选目录都不影响它，一路报 empty_dir。 */
  if (!String(cfg.installDir || "").trim()) {
    const back = recoverInstallDir();
    if (back) cfg.installDir = back;
  }
  return cfg;
}
function saveConfig(partial) {
  const next = Object.assign(loadConfig(), partial || {});
  writeJson(configPath(), next);
  return next;
}

function readManifest() {
  try {
    return readJson(join(packRoot(), "manifest.json"), {}) || {};
  } catch {
    return {};
  }
}

function syncScaffoldToInstall(installDir) {
  const root = String(installDir || "").trim();
  if (!root || !fs.existsSync(root)) return { ok: false, error: "no_install_dir" };
  const pack = packRoot();
  try {
    const srcApp = join(pack, "app");
    if (fs.existsSync(srcApp)) {
      const destApp = join(root, "app");
      mk(destApp);
      for (const name of fs.readdirSync(srcApp)) {
        if (!name.endsWith(".py")) continue;
        const s = join(srcApp, name);
        if (!fs.statSync(s).isFile()) continue;
        fs.copyFileSync(s, join(destApp, name));
      }
      try {
        const pyc = join(destApp, "__pycache__");
        if (fs.existsSync(pyc)) fs.rmSync(pyc, { recursive: true, force: true });
      } catch {}
    }
    const scriptsSrc = join(pack, "scripts");
    if (fs.existsSync(scriptsSrc)) {
      const dest = join(root, "scripts");
      mk(dest);
      for (const name of fs.readdirSync(scriptsSrc)) {
        const s = join(scriptsSrc, name);
        if (!fs.statSync(s).isFile()) continue;
        fs.copyFileSync(s, join(dest, name));
      }
    }
    for (const name of ["requirements.txt", "start_backend.cmd", "README.md"]) {
      const s = join(pack, name);
      if (fs.existsSync(s) && fs.statSync(s).isFile()) fs.copyFileSync(s, join(root, name));
    }
    /* 静默垫片：后端 spawn 时把 <installDir>/shims 挂在 PYTHONPATH 最前（silentEnv），
       所以这里必须把 pack 的 shims/ 一并同步 —— 本宿主只挑着拷 app/*.py，不显式拷就会漏。 */
    syncShims(pack, root);
    appendConsole("[sync] scaffold → " + root);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

let remoteManCache = { at: 0, man: null };
let remoteManPending = null;
let runtimeUpdating = false;

function catalogCachedPluginVersion() {
  try {
    const p = join(getDataDir(), "app-plugins", "catalog.json");
    const doc = readJson(p, null);
    const list = (doc && doc.plugins) || [];
    const hit = list.find(
      (x) => x && (x.id === PLUGIN_ID || x.handler === "h3" || x.kind === "h3"),
    );
    return String((hit && hit.version) || "") || "";
  } catch {
    return "";
  }
}

async function latestRemoteVersion() {
  if (remoteManPending) return remoteManPending;
  remoteManPending = (async () => {
    try {
      const man = await fetchRemoteManifest(H3_FEED, 8000);
      if (man && typeof man === "object") {
        remoteManCache = { at: Date.now(), man };
        return String(man.version || "");
      }
    } catch {}
    return String((remoteManCache.man && remoteManCache.man.version) || "");
  })();
  try {
    return await remoteManPending;
  } finally {
    remoteManPending = null;
  }
}

async function updatePluginRuntime() {
  if (runtimeUpdating) return { ok: false, error: "busy" };
  runtimeUpdating = true;
  try {
    const dest = runtimePackRoot();
    const r = await downloadRuntimeTo({
      feedBase: H3_FEED,
      destDir: dest,
      onProgress: (ev) => {
        emitProgress({
          phase: "update",
          step: ev.phase || "update",
          stepLabel:
            ev.phase === "download"
              ? "下载脚手架"
              : ev.phase === "extract"
                ? "解压安装"
                : ev.phase === "manifest"
                  ? "读取清单"
                  : "更新插件",
          message: ev.version ? "v" + ev.version : "",
          pct: Number(ev.pct) || 0,
        });
      },
    });
    const cfg = loadConfig();
    if (cfg.installDir) syncScaffoldToInstall(cfg.installDir);
    try {
      syncH3InstallSkill();
    } catch {}
    const man = readManifest();
    writeJson(installedMetaPath(), {
      ok: true,
      version: (r && r.version) || (man && man.version) || "0.0.0",
      installDir: cfg.installDir || "",
      updatedAt: new Date().toISOString(),
      source: (r && r.source) || H3_FEED,
    });
    appendConsole("[update] runtime v" + ((r && r.version) || "") + " → " + dest);
    emitProgress({ phase: "update", step: "done", stepLabel: "完成", pct: 100 });
    return { ok: true, version: (r && r.version) || "" };
  } catch (e) {
    const msg = String((e && e.message) || e);
    appendConsole("[update] failed: " + msg);
    emitProgress({ phase: "update", step: "error", message: msg, pct: 0, error: true });
    reportErr("runtime_update_failed", "插件运行时更新失败：" + msg, { phase: "update" });
    return { ok: false, error: msg };
  } finally {
    runtimeUpdating = false;
  }
}

function appendConsole(line) {
  try {
    const p = consoleLogPath();
    mk(path.dirname(p));
    fs.appendFileSync(p, String(line).replace(/\r?\n$/, "") + "\n", "utf8");
    const st = fs.statSync(p);
    if (st.size > 2 * 1024 * 1024) {
      const raw = fs.readFileSync(p, "utf8");
      fs.writeFileSync(p, raw.slice(-1024 * 1024), "utf8");
    }
  } catch {}
  broadcast("h3:console", { line: String(line) });
  if (_comfyReg) _comfyReg.broadcastEvent("comfy:console", { pluginId: PLUGIN_ID, line: String(line) });
}

function broadcast(channel, payload) {
  for (const w of BrowserWindow.getAllWindows()) {
    try {
      if (!w.isDestroyed()) w.webContents.send(channel, payload);
    } catch {}
  }
}

let sandboxProgressHook = null;
function emitProgress(ev) {
  const payload = Object.assign({ id: PLUGIN_ID, ts: Date.now() }, ev || {});
  if (typeof sandboxProgressHook === "function") {
    try { sandboxProgressHook(payload); } catch {}
  }
  broadcast("h3:progress", payload);
  if (_comfyReg) _comfyReg.broadcastEvent("comfy:progress", { pluginId: PLUGIN_ID, ...payload });
}

/**
 * 失败上报：控制台窗内的 toast 只有开着那只窗的人看得到，节点状态也只有一行字。
 * 这里把同一次失败送到报错总线，让主窗口出一份带日志尾部的报告（总线内部吞异常）。
 * extra 里可带 phase / nodeId / workflowId（= 画布 id），报告靠它归因到出问题的节点。
 */
function isCancelLikeErr(err) {
  const s = String(err || "").trim();
  return /^(cancelled|canceled|stopped|user_cancel|user_stopped|aborted)$/i.test(s) ||
    /已取消|用户主动停止|后端已被主动停止|execution interrupted/i.test(s);
}

function reportErr(code, message, extra) {
  try {
    pluginErrors.reportPluginError(
      PLUGIN_ID,
      Object.assign({ code, message: String(message || "") }, extra || {}),
    );
  } catch {}
}

function isAlivePid(pid) {
  const n = Number(pid);
  if (!n || !isFinite(n)) return false;
  try {
    process.kill(n, 0);
    return true;
  } catch {
    return false;
  }
}

function comfyDir(installDir) {
  const root = String(installDir || "").trim();
  if (!root) return "";
  const nested = join(root, "ComfyUI");
  if (fs.existsSync(join(nested, "main.py"))) return nested;
  if (fs.existsSync(join(root, "main.py"))) return root;
  return nested;
}

/** Older ComfyUI installs lack built-in ConcatenateVideo; sync lightweight compat node before startup */
function ensureConcatVideoCompatShim(comfy) {
  if (!comfy || !fs.existsSync(comfy)) return;
  const src = join(bundledPackRoot(), "scripts", "mtnode_concat_video_shim.py");
  if (!fs.existsSync(src)) return;
  const dstDir = join(comfy, "custom_nodes", "mtnode_concat_video_shim");
  const dst = join(dstDir, "__init__.py");
  const nextBuf = fs.readFileSync(src);
  try {
    if (fs.existsSync(dst)) {
      const curBuf = fs.readFileSync(dst);
      if (curBuf.equals(nextBuf)) return;
    }
  } catch {}
  mk(dstDir);
  fs.writeFileSync(dst, nextBuf);
}

/** Keep T8 plugin importable on ComfyUI builds without NonCausalViT3DDecoder and sync bundled bridge weights */
function ensureT8PluginCompat(comfy) {
  if (!comfy || !fs.existsSync(comfy)) return;
  const t8Dir = join(comfy, "custom_nodes", "comfyui-minimax-h3-audio-T8");
  if (!fs.existsSync(t8Dir)) return;
  const initPath = join(t8Dir, "__init__.py");
  try {
    if (fs.existsSync(initPath)) {
      const raw = fs.readFileSync(initPath, "utf8");
      const next = raw.replace(
        /class _PiH3Extension\(_AnyFlow2Extension\):\r?\n([ \t]+)async def get_node_list\(self\):\r?\n([ \t]+)from \.h3_t8\.nodes_pih3 import NODES\r?\n([ \t]+)return \[\*\(await super\(\)\.get_node_list\(\)\), \*NODES\]/,
        (m, indentMethod, indentBody) => {
          const eol = raw.includes("\r\n") ? "\r\n" : "\n";
          const inner = indentBody + "    ";
          return (
            "class _PiH3Extension(_AnyFlow2Extension):" +
            eol +
            indentMethod +
            "async def get_node_list(self):" +
            eol +
            indentBody +
            "try:" +
            eol +
            inner +
            "from .h3_t8.nodes_pih3 import NODES" +
            eol +
            indentBody +
            "except ImportError:" +
            eol +
            inner +
            "return await super().get_node_list()" +
            eol +
            indentBody +
            "return [*(await super().get_node_list()), *NODES]"
          );
        },
      );
      if (next !== raw) fs.writeFileSync(initPath, next, "utf8");
    }
  } catch {}
  try {
    const legacyPath = join(t8Dir, "h3_t8", "modular_sampling", "legacy_pass_through_nodes.py");
    if (fs.existsSync(legacyPath)) {
      const lRaw = fs.readFileSync(legacyPath, "utf8");
      const lNext = lRaw.replace(
        "schema.hidden = [io.Hidden.execution_list, io.Hidden.unique_id]",
        'schema.hidden = [h for h in (getattr(io.Hidden, "execution_list", None), io.Hidden.unique_id) if h is not None]',
      );
      if (lNext !== lRaw) fs.writeFileSync(legacyPath, lNext, "utf8");
    }
  } catch {}
  try {
    const srcBridgeDir = join(t8Dir, "models", "t8_compat");
    const dstBridgeDir = join(comfy, "models", "semantic_bridge", "t8_compat");
    if (fs.existsSync(srcBridgeDir)) {
      for (const f of fs.readdirSync(srcBridgeDir)) {
        if (!f.toLowerCase().endsWith(".safetensors")) continue;
        const srcFile = join(srcBridgeDir, f);
        const dstFile = join(dstBridgeDir, f);
        if (!fs.existsSync(dstFile)) {
          mk(dstBridgeDir);
          fs.copyFileSync(srcFile, dstFile);
        }
      }
    }
  } catch {}
}

function modelExists(comfy, relParts) {
  const p = join(comfy, ...relParts);
  try {
    return fs.existsSync(p) && fs.statSync(p).size > 1e6;
  } catch {
    return false;
  }
}

/* ===== 交付要件清单（安装 / 保底修复 / 自我修复三支共用同一份）=====
 * Agent 按提示词逐项交付，缺项就是交付缺项：提示词与收尾判定必须同源，否则提示词形同虚设。 */
/** 4K 超分补帧推荐链必须存在的 custom_nodes 目录 */
const REQUIRED_CUSTOM_NODE_DIRS = ["ComfyUI-KJNodes", "ComfyUI-Frame-Interpolation"];
/** TeaCache 已从推荐链移除（只保留 EasyCache 步缓存）：装不装都不算交付缺项 */
const OPTIONAL_CUSTOM_NODE_DIRS = ["ComfyUI-MiniMaxH3-TeaCache"];

function dirExists(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** 根据盘上已装权重 + 档位设置 + 当前空闲显存，挑出本次要用的 DiT 与 Video VAE。
 *  · 支持 24G 档（int8_convrot 19.53G）与 16G 官方轻量化档（pruned_w6a8 14.89G，无额外 LoRA）
 *  · Video VAE 盘上有 int8_convrot（2.62G，更快）时自动优先，否则用 fp16（4.85G）
 *  · auto 档：若盘上有 w6a8 且（空闲显存 < 20G 或没装 int8）→ 自动切 w6a8，否则沿用 int8。 */
function resolveInstalledModels(comfy, opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  const hasFlInt8 = !!comfy && modelExists(comfy, ["models", "diffusion_models", MODELS.fl2va]);
  const hasFlW6 = !!comfy && modelExists(comfy, ["models", "diffusion_models", MODELS_LOW_VRAM.fl2va]);
  const hasRefInt8 = !!comfy && modelExists(comfy, ["models", "diffusion_models", MODELS.ref2va]);
  const hasRefW6 = !!comfy && modelExists(comfy, ["models", "diffusion_models", MODELS_LOW_VRAM.ref2va]);
  const hasVaeFp16 = !!comfy && modelExists(comfy, ["models", "vae", MODELS.vaeVideo]);
  const hasVaeInt8 = !!comfy && modelExists(comfy, ["models", "vae", MODELS_LOW_VRAM.vaeVideo]);

  const tierReq = normalizeModelTier(o.modelTier);
  const freeGb = Number(o.freeVramGb);
  const preferLow =
    tierReq === "w6a8" || (tierReq === "auto" && Number.isFinite(freeGb) && freeGb > 0 && freeGb < 20);

  const pickPair = (hasInt8, hasW6, int8Name, w6Name) => {
    if (preferLow) {
      if (hasW6) return { file: w6Name, tier: "w6a8" };
      if (hasInt8) return { file: int8Name, tier: "int8" };
      return { file: w6Name, tier: "w6a8" };
    }
    if (tierReq === "int8") {
      if (hasInt8) return { file: int8Name, tier: "int8" };
      if (hasW6) return { file: w6Name, tier: "w6a8" };
      return { file: int8Name, tier: "int8" };
    }
    /* auto 且显存宽裕：优先 int8，缺 int8 时自动回落 w6a8 */
    if (hasInt8) return { file: int8Name, tier: "int8" };
    if (hasW6) return { file: w6Name, tier: "w6a8" };
    return { file: int8Name, tier: "int8" };
  };

  const fl = pickPair(hasFlInt8, hasFlW6, MODELS.fl2va, MODELS_LOW_VRAM.fl2va);
  const ref = pickPair(hasRefInt8, hasRefW6, MODELS.ref2va, MODELS_LOW_VRAM.ref2va);
  const vaeVideo = hasVaeInt8 ? MODELS_LOW_VRAM.vaeVideo : MODELS.vaeVideo;

  return {
    fl2va: fl.file,
    fl2vaTier: fl.tier,
    ref2va: ref.file,
    ref2vaTier: ref.tier,
    vaeVideo,
    vaeVideoTier: hasVaeInt8 ? "int8" : "fp16",
    inventory: {
      hasFlInt8,
      hasFlW6,
      hasRefInt8,
      hasRefW6,
      hasVaeFp16,
      hasVaeInt8,
      hasAnyW6: hasFlW6 || hasRefW6,
      hasAnyInt8: hasFlInt8 || hasRefInt8,
    },
  };
}

function projectSignals(dir) {
  const root = String(dir || "").trim();
  if (!root) {
    return {
      exists: false,
      scaffold: false,
      venv: false,
      models: false,
      hasPost: false,
      customNodes: false,
      ready: false,
      installComplete: false,
    };
  }
  const scaffold =
    fs.existsSync(join(root, "app", "pipeline.py")) ||
    fs.existsSync(join(root, "scripts", "setup_env.ps1")) ||
    fs.existsSync(join(root, "ComfyUI", "main.py")) ||
    fs.existsSync(join(root, "main.py"));
  const comfy = comfyDir(root);
  const venv = !!(comfy && fs.existsSync(join(comfy, "venv", "Scripts", "python.exe")));
  const inv = resolveInstalledModels(comfy).inventory;
  const hasFl = inv.hasFlInt8 || inv.hasFlW6;
  const hasVaeVideo = inv.hasVaeFp16 || inv.hasVaeInt8;
  const models =
    !!comfy &&
    hasFl &&
    modelExists(comfy, ["models", "text_encoders", MODELS.clip]) &&
    hasVaeVideo;
  const hasRef = !!comfy && (inv.hasRefInt8 || inv.hasRefW6);
  /* 4K 超分补帧后处理就绪：Real-ESRGAN + RIFE 模型都在 */
  const hasPost =
    !!comfy &&
    modelExists(comfy, ["models", "upscale_models", POST_MODELS.upscale]) &&
    modelExists(comfy, [
      "custom_nodes",
      "ComfyUI-Frame-Interpolation",
      "ckpts",
      "rife",
      POST_MODELS.rife,
    ]);
  /* 4K 超分补帧推荐链的 custom_nodes 清单（KJNodes 分块上采样 + Frame-Interpolation RIFE） */
  const customNodes =
    !!comfy && REQUIRED_CUSTOM_NODE_DIRS.every((n) => dirExists(join(comfy, "custom_nodes", n)));
  return {
    exists: fs.existsSync(root),
    scaffold,
    venv,
    models,
    hasRef2va: hasRef,
    modelInventory: inv,
    hasPost,
    customNodes,
    ready: scaffold && venv && models,
    /* 交付要件是否齐（不含 torch 版本 / comfy_kitchen / soundfile 这类要跑 python 的硬校验，
     * 那些由 healthCheckInstall 的 `python -m app` 收尾判定兜） */
    installComplete: scaffold && venv && models && hasPost && customNodes,
    comfyDir: comfy || "",
  };
}

/** 交付缺项（中文条目，用于收尾失败时的 reason / console / 进度文案）。空数组 = 文件层面要件齐。 */
function installDeliverableGaps(sig) {
  const s = sig || {};
  const gaps = [];
  if (!s.scaffold) gaps.push("脚手架缺失（app/scripts/ComfyUI 都没有）");
  if (!s.venv) gaps.push("ComfyUI\\venv 不存在（隔离 venv 未建）");
  if (!s.models) gaps.push("主模型权重不全（diffusion_models/" + MODELS.fl2va + "、text_encoders、vae）");
  if (!s.customNodes) gaps.push("custom_nodes 缺 " + REQUIRED_CUSTOM_NODE_DIRS.join(" + "));
  if (!s.hasPost) {
    gaps.push(
      "后处理权重不全（models/upscale_models/" + POST_MODELS.upscale + "、ComfyUI-Frame-Interpolation/ckpts/rife/" + POST_MODELS.rife + "）",
    );
  }
  return gaps;
}

function isSafeInstallDir(dir) {
  const raw = String(dir || "").trim();
  if (!raw) return { ok: false, error: "empty_dir" };
  const resolved = path.resolve(raw);
  const norm = resolved.replace(/[/\\]+$/, "");
  const rootMatch = /^[a-zA-Z]:\\?$/.test(norm) || norm === "/" || /^\\\\[^\\]+\\[^\\]+$/.test(norm);
  if (rootMatch) return { ok: false, error: "refuse_root" };
  const banned = [
    path.resolve("C:\\Windows"),
    path.resolve("C:\\Program Files"),
    path.resolve("C:\\Program Files (x86)"),
    path.resolve(process.env.SystemRoot || "C:\\Windows"),
  ];
  for (const b of banned) {
    if (norm.toLowerCase() === b.toLowerCase() || norm.toLowerCase().startsWith(b.toLowerCase() + path.sep)) {
      return { ok: false, error: "refuse_system" };
    }
  }
  return { ok: true, path: norm };
}

/**
 * 安装目录自愈：配置里空着时，用**盘上既有事实**把它认回来，并写回配置。
 *
 * 为什么需要：画布上的 video_gen 走本宿主的 loadConfig().installDir，一旦它被清空
 * （换过数据目录 / 配置被回滚或手改 / 早前只写了 installed.json），用户即便把插件根目录
 * 和安装窗里的目录都补齐也没用 —— 生成链照样在 isSafeInstallDir 里报一句裸的 empty_dir。
 * 来源按可信度取两处，且**只在目录真实存在时采纳**（不复活已删掉的路径，缺装仍如实报错）：
 *   ① installed.json 记的安装目录（installProject / 选择目录时写入）；
 *   ② 「插件根目录 + 默认子目录名」（plugins/plugin-root.js 的唯一口径，h3 → video）。
 * 写盘直接写 config.json，不走 saveConfig —— 否则 saveConfig → loadConfig → 这里 递归。
 */
function recoverInstallDir() {
  const cands = [];
  try {
    const meta = readJson(installedMetaPath(), null);
    if (meta && meta.installDir) cands.push(String(meta.installDir));
  } catch {}
  try {
    const { createPluginRoot } = require("../plugins/plugin-root.js");
    const mod = createPluginRoot({ getDataDir: () => String(getDataDir && getDataDir()) || "" });
    const d = mod.defaultDir(PLUGIN_ID);
    if (d) cands.push(String(d));
  } catch {}
  for (const raw of cands) {
    const safe = isSafeInstallDir(raw);
    if (!safe.ok) continue;
    let exists = false;
    try {
      exists = fs.existsSync(safe.path) && fs.statSync(safe.path).isDirectory();
    } catch {
      exists = false;
    }
    if (!exists) continue;
    try {
      const cur = readJson(configPath(), null);
      const next = cur && typeof cur === "object" && !Array.isArray(cur) ? cur : defaultConfig();
      next.installDir = safe.path;
      writeJson(configPath(), next);
      appendConsole("[config] installDir 为空 → 按盘上事实认回 " + safe.path);
    } catch {}
    return safe.path;
  }
  return "";
}

function freeDiskGb(dir) {
  return new Promise((resolve) => {
    try {
      if (process.platform !== "win32") return resolve(null);
      const drive = path.parse(path.resolve(dir)).root.replace(/\\/g, "");
      execFile(
        "powershell.exe",
        ["-NoProfile", "-Command", `(Get-PSDrive -Name '${drive.replace(":", "")}').Free / 1GB`],
        { windowsHide: true, timeout: 8000 },
        (err, stdout) => {
          if (err) return resolve(null);
          const n = parseFloat(String(stdout || "").trim());
          resolve(isFinite(n) ? Math.round(n * 10) / 10 : null);
        },
      );
    } catch {
      resolve(null);
    }
  });
}

function copyDirRecursive(src, dest, skipNames) {
  const skip = new Set(skipNames || [".venv", "ComfyUI", "models", "output", "__pycache__", ".git"]);
  mk(dest);
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    if (skip.has(ent.name)) continue;
    const s = join(src, ent.name);
    const d = join(dest, ent.name);
    if (ent.isDirectory()) copyDirRecursive(s, d, skip);
    else {
      mk(path.dirname(d));
      fs.copyFileSync(s, d);
    }
  }
}

/** 递归列出目录里的文件相对路径（统一用 "/" 分隔，便于比较）。 */
function listRelFiles(dir) {
  const out = [];
  let ents = [];
  try {
    ents = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const ent of ents) {
    const p = join(dir, ent.name);
    if (ent.isDirectory()) {
      for (const r of listRelFiles(p)) out.push(ent.name + "/" + r);
    } else out.push(ent.name);
  }
  return out.sort();
}

/** 运行时 UI 副本的内容指纹（文件名 + 大小 + mtime）。 */
function uiRuntimeStamp(dir) {
  try {
    const parts = listRelFiles(dir).map((rel) => {
      let size = 0;
      let mt = 0;
      try {
        const s = fs.statSync(join(dir, ...rel.split("/")));
        size = s.size;
        mt = Math.round(s.mtimeMs);
      } catch {}
      return rel + "|" + size + "|" + mt;
    });
    return crypto.createHash("sha1").update(parts.join("\n")).digest("hex").slice(0, 12);
  } catch {
    return "";
  }
}

/**
 * 把随包的 h3/ui 同步到可写数据目录（管理窗实际从这里加载）。
 * 只在内容真的不同时写盘，并返回 { changed }：openConsoleWindow 靠它决定要不要
 * reload 一个已经开着的窗口。不刷新就会出现「改了 UI 但界面照旧」——旧页面里弹窗
 * 样式已坏时，那个卸载确认框就永远关不掉。
 */
function ensureUiRuntime() {
  const srcUi = join(__dirname, "ui");
  const destUi = join(h3Root(), "ui");
  if (!fs.existsSync(srcUi)) return { changed: false, files: 0 };
  let changed = false;
  const rels = listRelFiles(srcUi);
  for (const rel of rels) {
    const s = join(srcUi, ...rel.split("/"));
    const d = join(destUi, ...rel.split("/"));
    let a = null;
    let b = null;
    try {
      a = fs.readFileSync(s);
    } catch {
      continue;
    }
    try {
      b = fs.readFileSync(d);
    } catch {}
    if (!b || !a.equals(b)) {
      mk(path.dirname(d));
      try {
        fs.copyFileSync(s, d);
        changed = true;
      } catch {}
    }
  }
  /* 源码里已经删掉的旧文件也要从副本里清掉，否则残留一份永远加载不到的死页面 */
  for (const rel of listRelFiles(destUi)) {
    if (rels.indexOf(rel) >= 0) continue;
    try {
      fs.rmSync(join(destUi, ...rel.split("/")), { force: true });
      changed = true;
    } catch {}
  }
  /* 数据目录副本里的页面，../../plugins/plugin-kit.css 指向 <数据目录>/plugins/ ：
     少了这一份，整窗样式全丢（白底 + 原生灰白控件）。见 plugins/plugin-kit-sync.js。 */
  const kit = ensureKitForUiDir(destUi);
  if (kit && kit.changed) changed = true;
  return { changed, files: rels.length, kit };
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
function sleepAbortable(ms) {
  const step = 200;
  return new Promise((resolve, reject) => {
    let left = Math.max(0, Number(ms) || 0);
    const tick = () => {
      if (activeGenerate && activeGenerate.abort) {
        reject(new Error("cancelled"));
        return;
      }
      if (left <= 0) {
        resolve();
        return;
      }
      const wait = Math.min(step, left);
      left -= wait;
      setTimeout(tick, wait);
    };
    tick();
  });
}

/** 根据 ComfyUI API 图里的 class_type 给 WS executing 事件可读阶段名，避免长时间只显示「执行节点 15」。 */
function friendlyComfyNodeLabel(promptGraph, nodeKey) {
  const id = String(nodeKey || "");
  if (!id) return "排队中…";
  const spec = promptGraph && typeof promptGraph === "object" ? promptGraph[id] : null;
  const ct = spec && spec.class_type ? String(spec.class_type) : "";
  if (ct === "SamplerCustomAdvanced" || ct === "KSampler" || ct === "KSamplerAdvanced") {
    return "采样初始化（等待首步 · 节点 " + id + "）";
  }
  if (ct === "VRAM_Debug") return "释放前序显存（节点 " + id + "）";
  if (ct === "CLIPLoader" || ct === "MiniMaxH3ImageToVideo" || ct === "MiniMaxH3ReferenceToVideo") {
    return "编码条件（节点 " + id + "）";
  }
  if (ct === "UNETLoader" || ct === "BasicGuider") return "加载主模型（节点 " + id + "）";
  if (ct === "VAEDecode" || ct === "VAEDecodeAudio") return "解码视频/音频（节点 " + id + "）";
  if (ct === "CreateVideo" || ct === "SaveVideo" || ct === "VHS_VideoCombine") {
    return "封装输出视频（节点 " + id + "）";
  }
  return "执行节点 " + id;
}

/** ComfyUI WS 真实进度（采样步 / 当前节点）；不可用则返回 null。
 *  onTick：每来一条消息就回调一次（看门狗用它记「最近一次真进度」的时间）。 */
function openComfyProgressWs(port, clientId, nodeId, onTick, promptGraph, onCachedNodes) {
  const WS = typeof WebSocket !== "undefined" ? WebSocket : null;
  if (!WS) {
    appendConsole("[progress] WebSocket unavailable — history poll only");
    return null;
  }
  let ws = null;
  let lastPct = 15;
  const tick = (what) => {
    if (typeof onTick !== "function") return;
    try {
      onTick(what);
    } catch {}
  };
  try {
    ws = new WS(`ws://127.0.0.1:${Number(port)}/ws?clientId=${encodeURIComponent(clientId)}`);
  } catch (e) {
    appendConsole("[progress] ws open failed: " + String((e && e.message) || e));
    return null;
  }
  ws.onmessage = (ev) => {
    let msg = null;
    try {
      msg = JSON.parse(String(ev.data || ""));
    } catch {
      return;
    }
    if (!msg || !msg.type) return;
    /* 排队 / 执行 / 采样 / 进度 —— 任何一条都算「后端还活着且在动」（看门狗心跳） */
    tick(msg.type);
    if (msg.type === "progress" && msg.data) {
      const v = Number(msg.data.value) || 0;
      const max = Math.max(1, Number(msg.data.max) || 1);
      lastPct = Math.min(92, 15 + Math.floor((v / max) * 75));
      emitProgress({
        phase: "generate",
        nodeId,
        message: "采样 " + v + "/" + max,
        pct: lastPct,
        progress: { value: v, max },
      });
    } else if (msg.type === "progress_state" && msg.data && msg.data.nodes) {
      /* ComfyUI 0.34+ 也会发 progress_state：找到当前 running 且有 max>0 的节点补同步步数 */
      const nodesMap = msg.data.nodes;
      for (const k of Object.keys(nodesMap)) {
        const st = nodesMap[k];
        if (!st || st.state !== "running") continue;
        const max = Number(st.max) || 0;
        const v = Number(st.value) || 0;
        if (max > 1 && v > 0) {
          lastPct = Math.min(92, 15 + Math.floor((v / max) * 75));
          emitProgress({
            phase: "generate",
            nodeId,
            message: "采样 " + v + "/" + max,
            pct: lastPct,
            progress: { value: v, max },
          });
          break;
        }
      }
    } else if (msg.type === "execution_cached" && msg.data && Array.isArray(msg.data.nodes)) {
      if (typeof onCachedNodes === "function") {
        try {
          onCachedNodes(msg.data.nodes);
        } catch {}
      }
    } else if (msg.type === "executing") {
      const n = msg.data && msg.data.node;
      emitProgress({
        phase: "generate",
        nodeId,
        message: n ? friendlyComfyNodeLabel(promptGraph, n) : "排队中…",
        pct: lastPct,
      });
    }
  };
  ws.onerror = () => {};
  return {
    close() {
      try {
        ws.close();
      } catch {}
    },
  };
}

function attachAbortableReq(req) {
  if (!activeGenerate) return;
  activeGenerate.req = req;
  const clear = () => {
    if (activeGenerate && activeGenerate.req === req) activeGenerate.req = null;
  };
  req.on("close", clear);
  req.on("error", clear);
}

function destroyActiveGenerateReq() {
  if (!activeGenerate) return;
  if (activeGenerate.abortController) {
    try {
      activeGenerate.abortController.abort();
    } catch {}
    activeGenerate.abortController = null;
  }
  if (!activeGenerate.req) return;
  try {
    activeGenerate.req.destroy(new Error("cancelled"));
  } catch {}
  activeGenerate.req = null;
}

function httpJson(method, url, body, timeoutMs, opts) {
  opts = opts || {};
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const data = body != null ? JSON.stringify(body) : null;
    const req = http.request(
      {
        hostname: u.hostname,
        port: u.port,
        path: u.pathname + u.search,
        method,
        headers: data
          ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) }
          : {},
        timeout: timeoutMs || 30000,
      },
      (res) => {
        let buf = "";
        let settled = false;
        const finish = (fn) => {
          if (settled) return;
          settled = true;
          fn();
        };
        res.on("data", (c) => {
          buf += c;
          if (opts.track !== false && activeGenerate && activeGenerate.abort) {
            try {
              req.destroy();
            } catch {}
            finish(() => reject(new Error("cancelled")));
          }
        });
        res.on("end", () => {
          finish(() => {
            try {
              resolve({ status: res.statusCode, json: JSON.parse(buf), raw: buf });
            } catch {
              resolve({ status: res.statusCode, json: null, raw: buf });
            }
          });
        });
      },
    );
    if (opts.track !== false) attachAbortableReq(req);
    req.on("error", (e) => {
      if (opts.track !== false && activeGenerate && activeGenerate.abort)
        reject(new Error("cancelled"));
      else reject(e);
    });
    req.on("timeout", () => {
      req.destroy();
      reject(new Error("timeout"));
    });
    if (data) req.write(data);
    req.end();
  });
}

async function interruptComfy(port, promptId) {
  const p = Number(port) || DEFAULT_PORT;
  const base = `http://127.0.0.1:${p}`;
  appendConsole("[cancel] comfy interrupt" + (promptId ? " prompt=" + promptId : ""));
  try {
    await httpJson("POST", `${base}/interrupt`, {}, 8000, { track: false });
  } catch {}
  const pid = String(promptId || "").trim();
  if (pid) {
    try {
      await httpJson(
        "POST",
        `${base}/queue`,
        { delete: [pid] },
        8000,
        { track: false },
      );
    } catch {}
  }
  try {
    await httpJson("POST", `${base}/queue`, { clear: true }, 8000, { track: false });
  } catch {}
}

async function probeComfy(port) {
  const p = Number(port) || DEFAULT_PORT;
  try {
    const r = await httpJson("GET", `http://127.0.0.1:${p}/system_stats`, null, 2500);
    return !!(r && r.status >= 200 && r.status < 500);
  } catch {
    return false;
  }
}

function loadPidMeta() {
  return readJson(pidPath(), null);
}
function savePidMeta(meta) {
  writeJson(pidPath(), meta);
}
function clearPidMeta() {
  try {
    if (fs.existsSync(pidPath())) fs.unlinkSync(pidPath());
  } catch {}
}

function backendRunning() {
  const meta = loadPidMeta();
  if (meta && isAlivePid(meta.pid)) return true;
  if (backendProc && backendProc.pid && !backendProc.killed) return true;
  return false;
}

function queryGpu() {
  return new Promise((resolve) => {
    gpuExecFile(
      "nvidia-smi",
      ["--query-gpu=name,memory.used,memory.total,utilization.gpu", "--format=csv,noheader,nounits"],
      { windowsHide: true, timeout: 4000 },
      (err, stdout) => {
        if (err) return resolve(null);
        const lines = String(stdout || "")
          .trim()
          .split(/\r?\n/)
          .filter((l) => l.trim() && !/no devices were found/i.test(l));
        if (!lines.length) return resolve(null);
        const num = (s) => {
          const n = Number(String(s == null ? "" : s).trim());
          return Number.isFinite(n) ? n : null;
        };
        const cards = [];
        for (const line of lines) {
          const parts = line.split(",").map((s) => s.trim());
          if (parts.length < 4) continue;
          const memUsed = num(parts[1]);
          const memTotal = num(parts[2]);
          const util = num(parts[3]);
          /* 显存/利用率取不到（[N/A]、ERR!）时按 null 处理，绝不把 NaN 发给界面 */
          if (memUsed == null && memTotal == null && util == null) continue;
          cards.push({
            index: cards.length,
            name: parts[0] || "",
            memUsed,
            memTotal,
            util,
            memPct:
              memTotal != null && memTotal > 0 && memUsed != null
                ? Math.round((memUsed / memTotal) * 1000) / 10
                : null,
          });
        }
        if (!cards.length) return resolve(null);
        /* 多卡时取占用最高的一张（生成实际发生在那张卡上），并标出是第几号卡 */
        cards.sort((a, b) => (b.memUsed || 0) - (a.memUsed || 0));
        const g = cards[0];
        if (cards.length > 1 && g.name) g.name = g.name + " · GPU" + g.index;
        resolve(g);
      },
    );
  });
}

function startGpuPolling() {
  if (gpuTimer) return;
  gpuTimer = setInterval(async () => {
    const gpu = await queryGpu();
    if (gpu) broadcast("h3:gpu", gpu);
  }, 2000);
  if (gpuTimer.unref) gpuTimer.unref();
}
function stopGpuPolling() {
  if (gpuTimer) {
    clearInterval(gpuTimer);
    gpuTimer = null;
  }
}

async function statusForUi() {
  const cfg = loadConfig();
  const man = readManifest();
  const sig = projectSignals(cfg.installDir);
  const installedMeta = readJson(installedMetaPath(), null);
  const port = Number(cfg.port) || DEFAULT_PORT;
  const comfyUp = await probeComfy(port);
  const lock = refreshStaleLock();
  let gpu = null;
  try {
    gpu = await queryGpu();
  } catch {
    gpu = null;
  }
  const version = (man && man.version) || (installedMeta && installedMeta.version) || "1.0.0";
  const feedVer = await latestRemoteVersion();
  const catVer = catalogCachedPluginVersion();
  const latestVersion = verMax(feedVer, catVer) || feedVer || catVer || "";
  const updateAvailable = !!(feedVer && verGt(feedVer, version));
  const stateSage = readSageProbe(cfg.installDir);
  return {
    ok: true,
    id: PLUGIN_ID,
    version,
    latestVersion,
    feedVersion: feedVer || "",
    catalogVersion: catVer || "",
    updateAvailable,
    updating: runtimeUpdating,
    diskHintGb: DISK_HINT_GB,
    installDir: cfg.installDir || "",
    project: sig,
    /* Sage 加速自检结果（读缓存；过期只后台补探，不堵状态刷新）—— 它是**必须项**，
       管理窗据此出红色横幅 / 高亮「Sage 加速」按钮；sageExempt 是用户显式声明放弃的出口 */
    sage: stateSage,
    sageExempt: sageExemptState(cfg.installDir, stateSage),
    sageRequired: !(stateSage && stateSage.ok),
    /* 后处理依赖体检（流式超分 / 补帧的 venv 依赖）：缺 cv2 只影响「其它用 cv2 的节点」
       （流式脚本已用 torch 缩放兜底），缺 torch / av / numpy / kornia 才是真跑不了。
       管理窗 / 控制台据此提示「重跑安装可补」，不必等到出片失败才发现。 */
    postDeps: readPostDepsProbe(cfg.installDir),
    installed: !!(installedMeta && installedMeta.ok) || sig.ready,
    installing,
    running: backendRunning() || comfyUp,
    comfyUp,
    /* 「ComfyUI 编辑界面」后台启动作业：管理窗据此常驻显示「正在启动后端…」/ 上次失败原因 */
    comfyStarting: !!comfyOpenJob.running,
    comfyStartError: comfyOpenJob.error || "",
    consoleOpen: !!(consoleWin && !consoleWin.isDestroyed()),
    port,
    comfyUrl: comfyUiUrl(port),
    lock,
    gpu,
    wantRunning: !!cfg.wantRunning,
    optDisableDynamicVram: cfg.optDisableDynamicVram === true,
    optDisableComfyCompiler: cfg.optDisableComfyCompiler !== false,
    optDisablePinnedMemory: cfg.optDisablePinnedMemory !== false,
    optFp16Intermediates: cfg.optFp16Intermediates !== false,
    optExpandableSegments: cfg.optExpandableSegments === true,
    optReserveVramGb: normalizeReserveVramGb(cfg.optReserveVramGb),
    optVramHeadroomGb: normalizeVramHeadroomGb(cfg.optVramHeadroomGb),
    optModelTier: normalizeModelTier(cfg.optModelTier),
    modelInventory: sig.modelInventory || null,
    optCacheRamGb: Number(cfg.optCacheRamGb) > 0 ? Math.round(Number(cfg.optCacheRamGb)) : 0,
    /* 内存护栏开关 + 最近一次回收时间：管理窗据此显示「服务进程已经回收过没有」 */
    optRebuildOnRamHigh: cfg.optRebuildOnRamHigh !== false,
    optArenaThreads: Number(cfg.optArenaThreads) > 0 ? Math.round(Number(cfg.optArenaThreads)) : 0,
    lastRecycleAt: Number(cfg.lastRecycleAt) > 0 ? Number(cfg.lastRecycleAt) : 0,
    memRail: comfyRamStatsCache.ram || null,
    consolePath: consoleLogPath(),
  };
}

function runPs(scriptPath, args, opts) {
  opts = opts || {};
  return new Promise((resolve, reject) => {
    const psArgs = ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", scriptPath, ...(args || [])];
    appendConsole(`$ powershell ${psArgs.join(" ")}`);
    const child = spawn("powershell.exe", psArgs, {
      cwd: opts.cwd || path.dirname(scriptPath),
      windowsHide: true,
      env: Object.assign({}, process.env, opts.env || {}),
    });
    /* 登记当前安装脚本：安装窗点「取消安装」时按进程树强杀它（否则脚本会一直跑到自己结束） */
    installKill.track(PLUGIN_ID, child);
    /* 安装窗的步骤流：脚本按协议打的 JSON 步骤行 → installHost，别的行 → 该步日志 */
    const rep = stepReporter.attach({
      pluginId: PLUGIN_ID,
      child,
      onEvent: (ev) => installHost.reportPluginStep(ev),
    });

    let out = "";
    child.stdout.on("data", (d) => {
      const s = d.toString();
      out += s;
      for (const line of s.split(/\r?\n/)) {
        if (line.trim()) appendConsole(line);
      }
      if (opts.onLine) opts.onLine(s);
      const m = s.match(/(\d+(?:\.\d+)?)\s*%/);
      if (m && opts.onPct) opts.onPct(Number(m[1]));
    });
    child.stderr.on("data", (d) => {
      const s = d.toString();
      out += s;
      for (const line of s.split(/\r?\n/)) {
        if (line.trim()) appendConsole("[err] " + line);
      }
    });
    child.on("error", (e) => {
      installKill.untrack(PLUGIN_ID);
      rep.finish({ ok: false, error: String((e && e.message) || e) });
      reject(e);
    });
    child.on("close", (code) => {
      installKill.untrack(PLUGIN_ID);
      const cancelled = !!installCancel;
      rep.finish(
        cancelled
          ? { ok: false, cancelled: true, error: "cancelled" }
          : { ok: code === 0, error: code === 0 ? "" : "exit " + code },
      );
      if (cancelled) return reject(new Error("cancelled"));
      if (code !== 0) reject(new Error(`exit ${code}: ${out.slice(-800)}`));
      else resolve(out);
    });
  });
}

async function installProject(opts) {
  opts = opts || {};
  if (installing) {
    reportErr("busy", "H3 已有安装 / 修复任务在跑，本次安装被拒", { phase: "install" });
    return { ok: false, error: "busy" };
  }
  const cfg = loadConfig();
  const safe = isSafeInstallDir(cfg.installDir);
  if (!safe.ok) return { ok: false, error: safe.error || "bad_dir" };
  const installDir = safe.path;
  mk(installDir);

  installing = true;
  installCancel = false;
  /* 安装窗的会话由 h3:install 入口先开（见 registerH3Ipc），这里只管跑安装并上报步骤行 */
  try {
    emitProgress({
      phase: "install",
      step: "disk",
      stepLabel: "检查磁盘空间",
      message: `建议预留 ≥${DISK_HINT_GB}GB`,
      pct: 3,
    });
    const free = await freeDiskGb(installDir);
    if (free != null && free < DISK_HINT_GB && !opts.force) {
      installing = false;
      reportErr("low_disk", `磁盘剩余约 ${free}GB，建议预留 ≥${DISK_HINT_GB}GB（模型约 42–65GB）`, {
        phase: "install",
      });
      installHost.failStep(
        PLUGIN_ID,
        "disk",
        `磁盘剩余约 ${free}GB，低于建议的 ${DISK_HINT_GB}GB。清理磁盘或换一个剩余空间足够的安装目录后重试。`,
      );
      installHost.finishPluginInstall({
        id: PLUGIN_ID,
        ok: false,
        error: "low_disk",
        hint: "磁盘剩余空间不足：重装只会再失败一次。清理磁盘，或在插件控制台换一个剩余空间足够的安装目录。",
      });
      return {
        ok: false,
        error: "low_disk",
        freeGb: free,
        needGb: DISK_HINT_GB,
        message: `磁盘剩余约 ${free}GB，建议预留 ≥${DISK_HINT_GB}GB（模型约 42–65GB）`,
        agentRecoverable: false,
      };
    }
    appendConsole(`disk free≈${free}GB (hint ≥${DISK_HINT_GB}GB)`);
    /* 本轮口径：安装改由**包内 install.ps1 逐步骤主导**（setup_env + download_models 合成，
       每步一条结构化步骤行）；Agent 只在用户点「交给 mtnode 会话修复」时接手。 */
    syncScaffoldToInstall(installDir);
    writeScaffoldRef(installDir);
    syncH3InstallSkill();
    const script = join(installDir, "scripts", "install.ps1");
    appendConsole("[install] script = " + script);
    appendConsole(mirrors.banner("h3 install"));
    const out = await runPs(script, ["-InstallDir", installDir, "-DiskHintGb", String(DISK_HINT_GB)], {
      cwd: installDir,
      /* 统一国内源（PIP_* 三件套压掉机器级 pip.ini 的不可达 extra-index）：见 ../cn-mirrors.js */
      env: Object.assign(
        mirrors.installEnv(),
        /* Sage 是必须项：用户已显式豁免时把这条声明传给安装脚本，让 install.ps1 的 sage
           步骤在装不上时按「已豁免」放行，而不是把整次安装判失败（唯一出口，见 sageExemptState） */
        sageEnvExemptOn() || sageExemptState(installDir, readSageProbe(installDir)).active
          ? { MT_H3_SAGE_EXEMPT: "1" }
          : {},
      ),
      onPct: (pct) =>
        emitProgress({
          phase: "install",
          step: "script",
          stepLabel: "逐步骤安装（ComfyUI / torch / 权重）",
          pct: 5 + pct * 0.9,
        }),
    });
    void out;
    const ok = fs.existsSync(join(installDir, ".install-ok"));
    if (!ok) throw new Error("install_incomplete_after_script");
    const man = readManifest();
    writeJson(installedMetaPath(), {
      ok: true,
      version: (man && man.version) || "1.0.0",
      installDir,
      installedAt: new Date().toISOString(),
    });
    emitProgress({ phase: "install", step: "done", pct: 100, done: true });
    appendConsole("[install] script complete");
    installHost.finishPluginInstall({ id: PLUGIN_ID, ok: true });
    return { ok: true, installDir };
  } catch (e) {
    const msg = String((e && e.message) || e);
    appendConsole("install failed: " + msg);
    emitProgress({ phase: "install", step: "error", message: msg, pct: 0, error: true });
    /* 不再自动转 Agent 兜底：失败停在安装窗的失败步上，等用户点「交给 mtnode 会话修复」 */
    installHost.finishPluginInstall({
      id: PLUGIN_ID,
      ok: false,
      error: msg === "cancelled" ? "安装已取消" : msg,
      hint: msg === "cancelled" ? "" : stepReporter.hintFor(msg + "\n" + String((consoleTail(8 * 1024) || {}).text || "")),
    });
    return { ok: false, error: msg };
  } finally {
    installing = false;
  }
}

function writeScaffoldRef(installDir) {
  const pack = packRoot();
  const refFile = join(installDir, ".scaffold-ref");
  try {
    fs.writeFileSync(refFile, pack + "\n", "utf8");
  } catch (e) {
    appendConsole("[scaffold-ref] warn: " + String((e && e.message) || e));
  }
  return pack;
}

function syncH3InstallSkill() {
  try {
    if (getDsh) {
      const dsh = getDsh();
      if (dsh && typeof dsh.syncInstallSkills === "function") dsh.syncInstallSkills();
    }
  } catch {}
  try {
    const skillSrc = join(
      appRoot || path.join(__dirname, ".."),
      "skills",
      "minimax-h3-install",
      "SKILL.md",
    );
    const dshHome = join(getDataDir(), "dsh-home", "skills", "minimax-h3-install");
    if (fs.existsSync(skillSrc)) {
      mk(dshHome);
      fs.copyFileSync(skillSrc, join(dshHome, "SKILL.md"));
      fs.writeFileSync(join(dshHome, ".install-only"), "1\n");
    }
  } catch {}
}

/**
 * Agent 主导安装 / 修复。脚手架包路径仅写入 .scaffold-ref 供 Agent 参考，不强制复制。
 */
async function agentInstallByAgent(opts) {
  opts = opts || {};
  const mode = opts.mode === "recover" ? "recover" : "install";
  if (installing) return { ok: false, error: "busy" };
  const cfg = loadConfig();
  const safe = isSafeInstallDir(cfg.installDir);
  if (!safe.ok) return { ok: false, error: safe.error || "bad_dir" };
  const installDir = safe.path;
  mk(installDir);

  if (!getDsh) return { ok: false, error: "no_dsh" };
  let dsh;
  try {
    dsh = getDsh();
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
  if (!dsh || typeof dsh.run !== "function") return { ok: false, error: "no_dsh" };

  const auth = h3DshAuthOrError();
  if (!auth.ok) {
    appendConsole("[agent-install] " + auth.error);
    return { ok: false, error: auth.error };
  }

  installing = true;
  installCancel = false;
  const failReason = String(opts.error || opts.reason || "");
  const marker = join(installDir, ".install-ok");
  try {
    if (fs.existsSync(marker)) fs.unlinkSync(marker);
  } catch {}

  const pack = writeScaffoldRef(installDir);
  syncH3InstallSkill();

  const stepLabel = mode === "recover" ? "Agent 保底修复" : "Agent 安装";
  emitProgress({
    phase: "install",
    step: mode === "recover" ? "agent_recover" : "agent_install",
    stepLabel,
    message: mode === "recover" ? "Agent 正在诊断并完成安装…" : "Agent 正在安装（脚手架仅作参考）…",
    pct: 12,
  });
  appendConsole(`[agent-install] mode=${mode}` + (failReason ? " reason=" + failReason : ""));
  appendConsole("[agent-install] llm route: " + auth.runFields.provider);
  appendConsole("[agent-install] SCAFFOLD_REF=" + pack + "（仅参考，勿当作已安装）");

  const workspace = mk(installDir);
  const reqId = "h3-" + mode + "-" + Date.now();
  const resultMarker = join(installDir, ".h3-agent-result");
  try {
    if (fs.existsSync(resultMarker)) fs.unlinkSync(resultMarker);
  } catch {}

  /* 三支（install / recover / selfRepair）共用同一份交付要件清单：Agent 按提示词逐项交付，
   * 提示词缺项 = 交付缺项，所以这里每一条都对应收尾判定（installDeliverableGaps / healthCheckInstall）。 */
  const venvPyRel = "ComfyUI\\venv\\Scripts\\python.exe";
  const requirements = [
    `1) 探测本机可用 CUDA Python，写入 ${join(installDir, ".cuda-python")}（单行绝对路径）。`,
    `2) 建立【隔离】ComfyUI venv（禁止 --system-site-packages），在 venv 内装 CUDA torch 与依赖（参考 SCAFFOLD_REF\\scripts\\setup_env.ps1 / repair_torch_kitchen.ps1 / patch_comfy_kitchen_typing.py）。`,
    `3) torch 版本硬校验：venv 内 torch.__version__ 必须 ≥ 2.9.1 且带 cu130（2.9.1+cu130 或更高的 cu130 构建）。` +
      `2.6.0+cu124 / cu126 一律不合格——ComfyUI 能启动但 comfy_kitchen 的 cuda backend 会被 disabled，首个 denoise forward 永久卡死。` +
      `自检（必须打印 ok）：${venvPyRel} -c "import torch;assert torch.cuda.is_available();assert 'cu130' in torch.__version__;import comfy_kitchen;print('ok',torch.__version__,torch.__file__)"；` +
      `并确认 torch.__file__ 落在 ComfyUI\\venv 内、comfy_kitchen 未被 disabled。`,
    `4) 自检 venv 内 import soundfile 成功（音频读写依赖，已列在 SCAFFOLD_REF\\requirements.txt）：` +
      `${venvPyRel} -c "import soundfile;print(soundfile.__version__)"。装不上就是交付缺项，要补到成功为止。`,
    `5) 下载/就绪模型权重（参考 SCAFFOLD_REF\\scripts\\download_models.ps1）：` +
      `models\\diffusion_models\\${MODELS.fl2va}、models\\text_encoders\\${MODELS.clip}、models\\vae\\${MODELS.vaeVideo}。`,
    `6) 后处理权重各就各位（4K 超分 + 补帧）：${POST_MODELS.upscale} → ComfyUI\\models\\upscale_models\\；` +
      `${POST_MODELS.rife} → ComfyUI\\custom_nodes\\ComfyUI-Frame-Interpolation\\ckpts\\rife\\。`,
    `7) ComfyUI\\custom_nodes 清单必须含 ${REQUIRED_CUSTOM_NODE_DIRS.join(" + ")}` +
      `（前者供分块上采样，后者供 RIFE 补帧）；${OPTIONAL_CUSTOM_NODE_DIRS.join(" + ")} 标注为备用（推荐链已移除 TeaCache，只保留 EasyCache 步缓存），没装不算失败。`,
    `8) 后处理依赖（流式超分 / 流式补帧都跑在这个 venv 里）：torch / av / numpy / kornia 必须在，` +
      `并补装 opencv-python-headless（建议 <5：opencv 5 会强制 numpy>=2，别为了它把能用的 venv 升大版本）。` +
      `装不上 opencv 只警告、不判失败（两个脚本缺 cv2 会退 torch 面积缩放照样出片），但要在结论里写明；` +
      `自检：${venvPyRel} -c "import importlib.util as u;print({m: u.find_spec(m) is not None for m in ['torch','av','numpy','kornia','cv2']})"。`,
    `9) 冒烟：venv python 下 import comfy_kitchen 与 torch.cuda 可用（即第 3 条那条命令），不要为此启动 ComfyUI 服务。`,
    `10) 注意力加速（**必须项**，「安装」流程必须覆盖这一项）：给 venv 补装 triton-windows + 与本 venv 配套的 sageattention 预编译 wheel —— ` +
      `口径见 skill「必须依赖：Sage Attention」一节（PyPI 上只有老的 sageattention 1.0.6，2.x 走 woct0rdho/SageAttention 的 release wheel，` +
      `文件名里的 cuNNN / torchX 必须对上本机 CUDA 大版本与 torch 版本）。装完用 venv python 自检：import triton + import sageattention 成对，` +
      `再真跑一次 sageattn 小 kernel。缺失 / 不可用就是交付缺项（宿主会拒绝启动后端、拒绝出片）；只有显卡不在内核白名单这类客观不可用，` +
      `才允许按「已豁免」交付并在结论里写明原因。`,
    `11) 收尾前自己先跑一次健康检查并在回复里带上退出码：在 INSTALL_DIR 下执行 ${venvPyRel} -m app ` +
      `（它打印 venv / 模型 / postModels / postDeps / cuda 的 JSON 报告），退出码 0 才算完成。` +
      `插件收尾还会再跑一次同样的检查，缺项迟早被判失败，别为了交差先写 ok=true。`,
  ].join("\n");
  const disciplines =
    `纪律（四条，一律遵守）：不要启动 ComfyUI；不要删除用户 output/；模型已齐则勿重下（只补缺的）；` +
    `Sage 加速（第 10 条）是必须项：装不上 / 自检不过就是交付失败，不要用「跳过即可」了事；已探测到可用则勿重复装。\n`;
  const handoff =
    `成功后：创建空文件 ${marker}，写入 ${resultMarker}（首行 ok=true，可附 reason= 摘要），回复 install_ok=1 与 cuda_python=<path> torch_file=<path> health_exit=0。\n` +
    `失败则 ${resultMarker} 写 ok=false 与 reason=<上面哪一条没交付 + 具体报错>`;

  const prompt = opts.selfRepair
    ? `请使用 skill「minimax-h3-install」的【自我修复】模式。\n` +
      `当前工作区（可写）= INSTALL_DIR=${installDir}\n` +
      `SCAFFOLD_REF=${pack}（仅参考）\n` +
      `任务：阅读下方 CONSOLE 日志，由你自行分析判断根因并完成修复。每人环境不同，不要套用不匹配的固定剧本。\n` +
      `skill 中「已知故障」仅当日志证据确实匹配时参考。优先修依赖/脚本/配置。\n` +
      (failReason ? `\n先前失败原因 / CONSOLE：\n${failReason}\n` : "") +
      `修复完成后，下面这份交付要件必须【逐条】成立（缺一条就是没修好），已满足的直接跳过：\n` +
      requirements +
      `\n` +
      disciplines +
      `成功后：创建空文件 ${marker}，写入 ${resultMarker}（首行 ok=true，可附 reason=已修复…），回复 repair_ok=1 与简要根因。\n` +
      `失败则 ${resultMarker} 写 ok=false 与 reason=<上面哪一条没交付 + 具体报错>`
    : `请使用 skill「minimax-h3-install」${
        mode === "recover" ? "完成或修复安装（保底修复；用户已确认）" : "端到端完成安装（主安装路径）"
      }。\n` +
      `当前工作区（可写）= INSTALL_DIR=${installDir}\n` +
      `SCAFFOLD_REF=${pack}\n` +
      `重要：内置脚手架/脚本仅作参考实现。请以 skill 目标为准自行准备 INSTALL_DIR（可按需从 SCAFFOLD_REF 复制或改写 app/scripts/requirements，也可等价实现）。不要假设插件已替你复制好脚手架。\n` +
      (failReason ? `先前失败原因 / CONSOLE：\n${failReason}\n` : "") +
      `要求（逐条交付，收尾会按这些判定）：\n` +
      requirements +
      `\n` +
      disciplines +
      handoff;

  try {
    appendConsole("[agent-install] workspace=" + workspace + " permission=danger-full-access");
    await dsh.run({
      reqId,
      workspace,
      input: prompt,
      preset: "standard",
      permissionPreset: "danger-full-access",
      ...auth.runFields,
    });
  } catch (e) {
    installing = false;
    const msg = String((e && e.message) || e);
    appendConsole("[agent-install] dsh.run failed: " + msg);
    emitProgress({ phase: "install", step: "error", message: msg, pct: 0, error: true });
    reportErr(msg, msg, { phase: "install" });
    return { ok: false, error: msg };
  }

  const deadline = Date.now() + 45 * 60 * 1000;
  let lastPct = 15;
  while (Date.now() < deadline) {
    if (installCancel) {
      try {
        dsh.cancel({ reqId });
      } catch {}
      installing = false;
      emitProgress({ phase: "install", step: "error", message: "cancelled", pct: 0, cancelled: true });
      return { ok: false, error: "cancelled", cancelled: true };
    }
    const sig = projectSignals(installDir);
    let marked = false;
    let agentSaidFail = null;
    try {
      marked = fs.existsSync(marker);
    } catch {}
    try {
      if (fs.existsSync(resultMarker)) {
        const raw = fs.readFileSync(resultMarker, "utf8");
        if (/^ok\s*=\s*false/im.test(raw)) {
          agentSaidFail = ((raw.match(/reason\s*=\s*(.+)/i) || [])[1] || "agent_reported_failure").trim();
        }
      }
    } catch {}
    if (agentSaidFail) {
      installing = false;
      emitProgress({ phase: "install", step: "error", message: agentSaidFail, pct: 0, error: true });
      reportErr(agentSaidFail, agentSaidFail, { phase: "install" });
      return { ok: false, error: agentSaidFail };
    }
    /* 收尾失败一律把 reason= 回写 .h3-agent-result（UI 与事后排查看同一份）。 */
    const failWith = (reason, extra) => {
      try {
        fs.writeFileSync(resultMarker, "ok=false\nreason=" + reason + "\n", "utf8");
      } catch {}
      try {
        dsh.cancel({ reqId });
      } catch {}
      installing = false;
      appendConsole("[agent-install] " + reason);
      emitProgress({ phase: "install", step: "error", message: reason, pct: 0, error: true });
      reportErr(reason, reason, { phase: "install" });
      return Object.assign({ ok: false, error: reason }, extra || {});
    };
    const gaps = installDeliverableGaps(sig);
    lastPct = Math.min(92, lastPct + 1);
    emitProgress({
      phase: "install",
      step: mode === "recover" ? "agent_recover" : "agent_install",
      stepLabel,
      message:
        marked || sig.installComplete
          ? gaps.length
            ? "收尾校验：交付还缺「" + gaps[0] + "」…"
            : "收尾校验：跑 python -m app 健康检查…"
          : sig.models
            ? "模型已就绪，等待收尾…"
            : sig.venv
              ? "环境已就绪，下载/校验模型中…"
              : mode === "recover"
                ? "Agent 正在修复安装…"
                : "Agent 正在安装…",
      pct: lastPct,
      subPct: sig.installComplete ? 100 : sig.models ? 80 : sig.venv ? 45 : 20,
    });
    /* 成功判定不再只看 .install-ok：先按交付要件清单核文件，再在 INSTALL_DIR 内跑一次
     * python -m app 健康检查，退出码 0 才算 ready（超时 / 非 0 一律按 reason= 判失败）。 */
    let hcOk = false;
    if (sig.installComplete || marked) {
      if (gaps.length) {
        if (marked) return failWith("deliverable_missing: " + gaps.join("；"), { missingDeliverables: gaps });
      } else {
        const hc = await healthCheckInstall(installDir);
        if (!hc.ok) {
          return failWith(
            "health_check_failed: " +
              (hc.reason || "exit_not_zero") +
              (hc.out ? " | " + hc.out.replace(/\s+/g, " ").trim().slice(-400) : ""),
          );
        }
        hcOk = true;
        appendConsole("[agent-install] health check ok（python -m app 退出码 0）");
      }
    }
    if (hcOk) {
      let cudaPython = cfg.cudaPython || "";
      try {
        const cp = join(installDir, ".cuda-python");
        if (fs.existsSync(cp)) cudaPython = fs.readFileSync(cp, "utf8").trim().split(/\r?\n/)[0] || cudaPython;
      } catch {}
      if (cudaPython) saveConfig({ cudaPython });
      const man = readManifest();
      writeJson(installedMetaPath(), {
        ok: true,
        version: (man && man.version) || "1.0.0",
        installDir,
        installedAt: new Date().toISOString(),
        installedByAgent: true,
        recoveredByAgent: mode === "recover",
      });
      try {
        dsh.cancel({ reqId });
      } catch {}
      installing = false;
      emitProgress({
        phase: "install",
        step: "done",
        message: mode === "recover" ? "Agent 保底安装完成" : "Agent 安装完成",
        pct: 100,
      });
      appendConsole("[agent-install] success");
      invalidateSageProbe();
      ensureSageProbe(installDir);
      return {
        ok: true,
        installDir,
        installedByAgent: true,
        recoveredByAgent: mode === "recover",
        version: (man && man.version) || "1.0.0",
      };
    }
    await sleep(3000);
  }

  try {
    dsh.cancel({ reqId });
  } catch {}
  installing = false;
  const msg = "agent_install_timeout";
  appendConsole("[agent-install] " + msg);
  emitProgress({ phase: "install", step: "error", message: msg, pct: 0, error: true });
  reportErr(msg, "Agent 安装超时（45 分钟未交付）：" + msg, { phase: "install" });
  return { ok: false, error: msg };
}

/** IPC 兼容：失败后的 Agent 再试 */
async function agentRecoverInstall(opts) {
  return agentInstallByAgent(Object.assign({}, opts || {}, { mode: "recover" }));
}

/**
 * 从 console 提取「最近失败焦点」+ 尾部上下文，供 dsh 自行分析（不做本地定论）。
 */
function extractConsoleForAgent(logText) {
  const raw = String(logText || "");
  const lines = raw.split(/\r?\n/);
  const markers = [];
  for (let i = 0; i < lines.length; i++) {
    const L = lines[i];
    if (
      /!!! Exception during processing !!!/i.test(L) ||
      /ModuleNotFoundError:/i.test(L) ||
      /ImportError:/i.test(L) ||
      /ValueError:/i.test(L) ||
      /\[job\] error:/i.test(L) ||
      /\[job\] backend start failed/i.test(L) ||
      /backend_exited/i.test(L) ||
      /^Traceback \(most recent call last\):/i.test(L)
    ) {
      markers.push(i);
    }
  }
  const start = markers.length ? markers[markers.length - 1] : Math.max(0, lines.length - 80);
  const focus = lines.slice(Math.max(0, start - 5), Math.min(lines.length, start + 50)).join("\n");
  const recentTail = lines.slice(-120).join("\n");
  return { focus, recentTail, markerLine: start };
}

function comfyVenvPython(installDir) {
  const py = join(String(installDir || ""), "ComfyUI", "venv", "Scripts", "python.exe");
  return fs.existsSync(py) ? quietPython(py) : "";
}

function runVenvPy(py, code) {
  return new Promise((resolve) => {
    /* 体检（backend-python.js 的真源）：基座解释器被删的 venv（手工删 conda 环境那类）一 spawn
       就弹一只「Python Launcher … No Python at …」的消息框（Sage 探针 / 冒烟每轮都走这里）——
       直接结算成一次失败的探测，不弹框。stale_python 会被 parseSageProbe / sageMissingHint 认出来。 */
    const bad = pythonHealth(py);
    if (!bad.ok) {
      /* 正文进控制台（人要读全），回执只留「标记 + 基座路径」—— parseSageProbe 只保留末 160 字符，
         标记必须落在末尾那一截里，sageMissingHint 才认得出并指向「重装」 */
      appendConsole("[probe] " + bad.message);
      return resolve({ code: 1, out: "stale_python: " + (bad.base || py) });
    }
    let child;
    try {
      child = spawn(py, ["-c", code], { windowsHide: true });
    } catch (e) {
      return resolve({ code: 1, out: String((e && e.message) || e) });
    }
    let out = "";
    child.stdout.on("data", (d) => {
      out += d.toString();
    });
    child.stderr.on("data", (d) => {
      out += d.toString();
    });
    child.on("close", (c) => resolve({ code: c || 0, out }));
    child.on("error", (e) => resolve({ code: 1, out: String((e && e.message) || e) }));
  });
}

/**
 * 收尾健康检查：在 INSTALL_DIR 内再跑一次 python -m app（脚手架 app/__main__.py 打印
 * venv / 模型 / postModels / cuda 的 JSON 报告，退出码 0 = 可信）。
 * 光认 .install-ok 会被 Agent 的一面之词放过，所以 ready 必须以这里为准。
 * 解释器优先 ComfyUI venv python，退回 .cuda-python 记录的解释器，再退回系统 python。
 * 返回 { ok, reason, out }；超时按失败处理。
 */
function healthCheckInstall(installDir, timeoutMs) {
  return new Promise((resolve) => {
    const root = String(installDir || "").trim();
    if (!root) return resolve({ ok: false, reason: "health_check_no_dir", out: "" });
    let py = comfyVenvPython(root);
    if (!py) {
      try {
        const cp = join(root, ".cuda-python");
        if (fs.existsSync(cp)) py = fs.readFileSync(cp, "utf8").trim().split(/\r?\n/)[0] || "";
      } catch {}
    }
    if (!py) py = "python";
    /* 体检（backend-python.js 的真源）：坏解释器（venv 基座被删）一 spawn 就弹 Python Launcher
       消息框，这里直接判这次健康检查失败（原因里带上那个基座路径，便于自我修复判因）。 */
    const bad = pythonHealth(py);
    if (!bad.ok) return resolve({ ok: false, reason: "stale_python: " + (bad.base || py), out: bad.message });
    const ms = Math.max(30000, Number(timeoutMs) || 300000);
    let out = "";
    let settled = false;
    let child;
    try {
      /* silentEnv：健康检查脚本自己也会调外部命令（venv 探针 / torch 探测），同一份静默口径 */
      child = spawn(py, ["-m", "app"], { cwd: root, windowsHide: true, env: silentEnv(root, process.env) });
    } catch (e) {
      return resolve({ ok: false, reason: "health_check_spawn_failed: " + String((e && e.message) || e), out: "" });
    }
    const finish = (ok, reason) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ ok, reason, out: out.slice(-2000) });
    };
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {}
      finish(false, "health_check_timeout_" + Math.round(ms / 1000) + "s");
    }, ms);
    if (timer.unref) timer.unref();
    child.stdout.on("data", (d) => {
      out += d.toString();
    });
    child.stderr.on("data", (d) => {
      out += d.toString();
    });
    child.on("error", (e) => finish(false, "health_check_error: " + String((e && e.message) || e)));
    child.on("close", (c) => finish(c === 0, c === 0 ? "" : "health_check_exit_" + c));
  });
}

/**
 * 自我修复：把 console 日志交给 dsh Agent 自行分析并修复（每人环境不同，不做本地定论短路）。
 */
async function selfRepairFromConsole(opts) {
  opts = opts || {};
  const cfg = loadConfig();
  const safe = isSafeInstallDir(cfg.installDir);
  if (!safe.ok) return { ok: false, error: safe.error || "bad_dir" };

  const tail = consoleTail(Number(opts.maxBytes) || 96 * 1024);
  const logText = String((tail && tail.text) || "").trim();
  if (!logText) {
    return {
      ok: false,
      error: "empty_console",
      message: "console 日志为空，请先运行一次生成或安装以产生日志",
    };
  }

  appendConsole("[self-repair] begin · console bytes≈" + logText.length + " → dsh");
  try {
    await stopBackend();
  } catch (e) {
    appendConsole("[self-repair] stop warn: " + String((e && e.message) || e));
  }

  const extracted = extractConsoleForAgent(logText);
  appendConsole("[self-repair] focus @line=" + extracted.markerLine);
  appendConsole("[self-repair] focus preview:\n" + String(extracted.focus || "").slice(0, 800));

  const hint =
    "【自我修复任务 · 由你（dsh）分析日志并修复】\n" +
    "每人环境与报错可能不同：请根据日志自行判断根因并动手修复，不要套用不匹配的旧故障剧本。\n" +
    "以「最近失败焦点」为准；更早的 Traceback 可能已过时，仅作参考。\n" +
    "skill「minimax-h3-install」中的已知故障章节仅当日志证据匹配时才可参考。\n" +
    "不要盲目重装已就绪的模型；不要启动 ComfyUI；不要删除 output/。\n\n" +
    "=== 最近失败焦点 ===\n```\n" +
    String(extracted.focus || "").slice(0, 10000) +
    "\n```\n\n" +
    "=== console 最近尾部（更多上下文） ===\n```\n" +
    String(extracted.recentTail || "").slice(0, 12000) +
    "\n```\n";

  const r = await agentInstallByAgent({
    mode: "recover",
    error: hint,
    selfRepair: true,
  });
  appendConsole("[self-repair] dsh done ok=" + !!(r && r.ok) + " err=" + ((r && r.error) || ""));
  return Object.assign({}, r || {}, {
    selfRepair: true,
    via: "dsh",
    consoleBytes: logText.length,
  });
}

function lastConsoleErrorSnippet(maxChars) {
  const n = Math.max(800, Number(maxChars) || 2400);
  try {
    const t = consoleTail(64 * 1024);
    const raw = String((t && t.text) || "");
    if (!raw.trim()) return "";
    const lines = raw.split(/\r?\n/);
    const errIdx = [...lines.keys()].reverse().find((i) =>
      /Traceback|Error:|ValueError|ModuleNotFoundError|ImportError|CUDA|backend_exited/i.test(
        lines[i],
      ),
    );
    if (errIdx == null) return raw.slice(-Math.min(n, raw.length));
    const slice = lines.slice(Math.max(0, errIdx - 8), Math.min(lines.length, errIdx + 40)).join("\n");
    return slice.length > n ? slice.slice(-n) : slice;
  } catch {
    return "";
  }
}

function killPidTree(pid) {
  return new Promise((resolve) => {
    if (!pid) return resolve();
    if (process.platform === "win32") {
      execFile("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true }, () => resolve());
    } else {
      try {
        process.kill(pid, "SIGTERM");
      } catch {}
      resolve();
    }
  });
}

function findListeningPid(listenPort) {
  return new Promise((resolve) => {
    const p = Number(listenPort);
    if (!p || process.platform !== "win32") return resolve(0);
    execFile("netstat.exe", ["-ano", "-p", "TCP"], { windowsHide: true, timeout: 4000 }, (err, stdout) => {
      if (err) return resolve(0);
      const re = new RegExp(`:${p}\\s+\\S+\\s+LISTENING\\s+(\\d+)`, "i");
      for (const line of String(stdout || "").split(/\r?\n/)) {
        const m = line.match(re);
        if (m) {
          const n = parseInt(m[1], 10);
          if (Number.isFinite(n) && n > 0) return resolve(n);
        }
      }
      resolve(0);
    });
  });
}

async function stopBackend(opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  backendStopSeq++;
  if (ramRecycleTimer) {
    clearTimeout(ramRecycleTimer);
    ramRecycleTimer = null;
  }
  const cfg = loadConfig();
  const port = Number(cfg.port) || DEFAULT_PORT;
  const meta = loadPidMeta();
  const pid = (meta && meta.pid) || (backendProc && backendProc.pid);
  appendConsole("stopping backend pid=" + pid + " port=" + port);
  if (backendProc) {
    try {
      backendProc.kill();
    } catch {}
    backendProc = null;
  }
  await killPidTree(pid);
  /* venv trampoline（如 standalone python）可能使监听进程脱离 pidMeta 进程树：按端口兜底清干净 */
  const listenPid = await findListeningPid(port);
  if (listenPid && listenPid !== Number(pid)) {
    appendConsole("killing orphan port :" + port + " listener pid=" + listenPid);
    await killPidTree(listenPid);
  }
  clearPidMeta();
  saveConfig({ wantRunning: false });
  if (!o.keepLock) clearLock();
  activeGenerate = null;
  clearWarmSlot("后端已停止");
  h3GraphCache.clear();
  comfyRuntime.clearPortCacheTracker(port);
  return { ok: true };
}

/**
 * 回收后端进程（内存护栏的动手那一步）：
 *   · 与 stopBackend 的区别是**不改 wantRunning / 不等用户点启动** —— 它只在服务本该继续
 *     待命时做一次「重启」：先把 pid 记下来、存好 wantRunning，停掉，再在后台重新拉起，
 *     重拉失败就报一条可读日志交给下次任务自己启动（不阻塞调用方、不影响任务回执）。
 *   · 只允许在任务之间调用；waitBackendIdle + 二次确认（锁与 activeGenerate 都空）之内
 *     才会真的杀进程，绝不打断别的任务。
 * 调用方拿到的是「有没有动手」的布尔值，回执已经发完，所以这里 await 的只是「空闲」。
 */
async function recycleBackendForRam(reason) {
  const cfg = loadConfig();
  const port = Number(cfg.port) || DEFAULT_PORT;
  if (!backendRunning() && !(await probeComfy(port))) return false;
  if (!(await waitBackendIdle(30000))) {
    appendConsole("[mem] 内存护栏：连 30 秒都没等到空闲，本次不回收（下个任务之间再试）");
    return false;
  }
  if (refreshStaleLock() || activeGenerate) return false; /* 二次确认：刚又有任务进来了 */
  appendConsole("[mem] 内存护栏：回收后端进程" + (reason ? " —— " + reason : ""));
  await stopBackend();
  const stopSeqAfter = backendStopSeq;
  saveConfig({ wantRunning: !!cfg.wantRunning, lastRecycleAt: Date.now() });
  if (!cfg.wantRunning) return true;
  if (ramRecycleTimer) {
    clearTimeout(ramRecycleTimer);
    ramRecycleTimer = null;
  }
  ramRecycleTimer = setTimeout(() => {
    ramRecycleTimer = null;
    if (backendStopSeq !== stopSeqAfter) return;
    startBackend()
      .then((r) => {
        if (r && r.cancelled) return;
        appendConsole(
          r && r.ok
            ? "[mem] 后端已重启待命 :" + (Number(r.port) || port) + "（内存已回收，下次任务直接复用）"
            : "[mem] 后端重启失败：" + String((r && r.error) || "unknown") + "（下次任务会自行拉起）",
        );
      })
      .catch((e) => appendConsole("[mem] 后端重启异常：" + String((e && e.message) || e)));
  }, 300);
  return true;
}

/** 「启动后端失败」给人看的文案：环境类错误码（目录没设 / 目录不合法）翻成人话，
 *  其余保持「启动后端失败：<码>」+ 宿主给的细节。用户看到的就这一句，别只丢码。 */
function backendStartFailText(err, detail) {
  const code = String(err || "");
  const d = String(detail || "").trim();
  const human =
    code === "empty_dir"
      ? "还没设置 H3 安装目录：打开「插件 · Minimax H3」点安装（或在安装窗里选一处目录）后再试"
      : code === "refuse_root" || code === "refuse_system"
        ? "H3 安装目录不能是盘符根 / 系统目录：请换成一个专门放插件的文件夹"
        : "";
  if (human) return d ? human + "\n" + d.slice(0, 1200) : human;
  return d ? "启动后端失败：" + code + "\n" + d.slice(0, 1200) : "启动后端失败：" + code;
}

/** 任务用：确保 ComfyUI 可用 */
async function ensureBackendReadyForJob() {  /* ① 先用后端自己报的内存事实看一眼：跑过多轮 4K 超分 / 补帧的服务进程 RSS 只涨不落，
   *    第 N 单比第 2 单的可用内存少得多（见 POST_MEM_RAIL_* 注释）。
   *    空闲内存已经低于硬闸、又确实是「量到的水位偏低」时，先回收再干活 —— 与其在
   *    一台被自己撑小的机器上再挤一单，不如花一次重载把内存要回来。 */
  const cfg0 = loadConfig();
  const port0 = Number(cfg0.port) || DEFAULT_PORT;
  const active0 = refreshStaleLock() || !!activeGenerate; /* 有任务在跑就绝不动后端 */
  if (backendRunning() && !active0 && cfg0.optRebuildOnRamHigh !== false) {
    const ram = await probeComfyRamStats(port0);
    if (ram.free != null && ram.total != null) {
      const verdict = ramRailVerdict(ram.free, ram.free, ram.total);
      if (verdict.tightNow) {
        await recycleBackendForRam(
          "启动任务前本机只剩 " +
            verdict.afterGb +
            "G / 共 " +
            verdict.totalGb +
            "G（低于硬闸），先回收服务进程再跑",
        );
      }
    }
  }
  const stopSeq0 = backendStopSeq;
  const started = await startBackend();
  if (!started || !started.ok) {
    if ((started && started.cancelled) || backendStopSeq !== stopSeq0) {
      return { ok: false, error: "stopped", cancelled: true, message: "后端已被主动停止" };
    }
    const err = (started && started.error) || "backend_start_failed";
    const detail = String((started && started.message) || "");
    reportErr(err, detail || err, { phase: "job" });
    return {
      ok: false,
      error: err,
      message: detail,
    };
  }
  const port = Number(started.port) || Number(loadConfig().port) || DEFAULT_PORT;
  if (await probeComfy(port)) return { ok: true, port, reused: !!started.reused };
  const deadline = Date.now() + 300000;
  appendConsole("[job] waiting for comfy on :" + port);
  while (Date.now() < deadline) {
    if (backendStopSeq !== stopSeq0) {
      return { ok: false, error: "stopped", cancelled: true, message: "后端已被主动停止" };
    }
    if (await probeComfy(port)) {
      appendConsole("[job] comfy ready :" + port);
      return { ok: true, port };
    }
    await sleep(2000);
    if (backendStopSeq !== stopSeq0) {
      return { ok: false, error: "stopped", cancelled: true, message: "后端已被主动停止" };
    }
    const meta = loadPidMeta();
    if (meta && meta.pid && !isAlivePid(meta.pid) && !meta.external) {
      const snip = lastConsoleErrorSnippet(1800);
      reportErr("backend_exited", "ComfyUI 进程退出" + (snip ? "：\n" + snip : ""), { phase: "job" });
      return {
        ok: false,
        error: "backend_exited",
        message:
          "ComfyUI 进程退出" +
          (snip ? "：\n" + snip.replace(/\x1b\[[0-9;]*m/g, "") : ""),
      };
    }
  }
  const snip = lastConsoleErrorSnippet(1200);
  reportErr("backend_start_timeout", "等待 ComfyUI 就绪超时" + (snip ? "；最近日志：\n" + snip : ""), {
    phase: "job",
  });
  return {
    ok: false,
    error: "backend_start_timeout",
    message:
      "等待 ComfyUI 就绪超时" +
      (snip ? "；最近日志：\n" + snip.replace(/\x1b\[[0-9;]*m/g, "") : ""),
  };
}

async function startBackend() {
  const stopSeq0 = backendStopSeq;
  const cfg = loadConfig();
  const safe = isSafeInstallDir(cfg.installDir);
  if (!safe.ok) {
    /* 目录没设 / 不合法：把原因说清楚（外层文案见 backendStartFailText），别只回一个码 */
    const why =
      safe.error === "empty_dir"
        ? "还没设置 H3 安装目录：打开「插件 · Minimax H3」点安装（或在安装窗里选一处目录）"
        : safe.error === "refuse_root" || safe.error === "refuse_system"
          ? "H3 安装目录不能是盘符根 / 系统目录，请换成一个专门放插件的文件夹"
          : "H3 安装目录不合法：" + String(safe.error || "bad_dir");
    appendConsole("[start] " + why);
    return { ok: false, error: safe.error || "bad_dir", message: why };
  }
  const installDir = safe.path;
  const sig = projectSignals(installDir);
  if (!sig.scaffold) {
    const why = "H3 后端尚未安装：安装目录里找不到 ComfyUI 脚手架（" + installDir + "），请先在插件里重跑安装";
    reportErr("not_installed", "H3 后端尚未安装：找不到 ComfyUI 脚手架", { phase: "start" });
    return { ok: false, error: "not_installed", message: why };
  }
  if (!sig.venv) {
    reportErr("no_venv", "H3 后端缺少 Python 环境（ComfyUI\\venv）", { phase: "start" });
    return {
      ok: false,
      error: "no_venv",
      message: "H3 后端缺少隔离 Python 环境（" + join(installDir, "ComfyUI", "venv") + "），请在插件里重跑安装",
    };
  }

  /* Sage 加速是必须项：启动前只做 import 快探测（10 分钟缓存，几秒内），不跑 kernel
     （kernel 试跑放在生成前那一档）。未就绪且未豁免 → 拒绝启动，**包括**「外部已在跑的
     后端」那条复用路径：带不带 Sage 是这套环境的属性，与谁把 ComfyUI 拉起来无关。 */
  const startSage = await ensureSageProbe(installDir);
  const startExempt = sageExemptState(installDir, startSage);
  if (!startSage || !startSage.ok) {
    const why = (startSage && startSage.why) || "probe_failed";
    if (!startExempt.active) {
      const msg =
        "Sage 加速未就绪（必须项）：后端不会在没有 Sage 的情况下启动。" +
        why + "。" + sageMissingHint(startSage) + "。" + sageExemptSnippet(installDir, startSage);
      appendConsole("[start] " + msg);
      reportErr("sage_required", msg, { phase: "start" });
      return { ok: false, error: "sage_required", message: msg, sage: startSage };
    }
    appendConsole(
      "[start] sage 未就绪但已豁免（" + startExempt.reason + "）：" + why + " —— 继续启动，按无 Sage 出片",
    );
  }

  const port = Number(cfg.port) || DEFAULT_PORT;
  if (await probeComfy(port)) {
    const meta = loadPidMeta();
    if (!meta || !isAlivePid(meta.pid)) {
      savePidMeta({ pid: 0, port, external: true, startedAt: Date.now() });
    }
    saveConfig({ wantRunning: true });
    appendConsole("comfy already up on :" + port);
    return { ok: true, reused: true, port };
  }

  const meta = loadPidMeta();
  if (meta && isAlivePid(meta.pid)) {
    saveConfig({ wantRunning: true });
    const waitUntil = Date.now() + 300000;
    appendConsole("backend pid alive, waiting for comfy :" + port);
    while (Date.now() < waitUntil) {
      if (backendStopSeq !== stopSeq0) {
        return { ok: false, error: "stopped", cancelled: true, message: "后端已被主动停止" };
      }
      if (await probeComfy(port)) {
        appendConsole("comfy ready (reused pid) :" + port);
        return { ok: true, reused: true, port, pid: meta.pid };
      }
      await sleep(2000);
      if (backendStopSeq !== stopSeq0) {
        return { ok: false, error: "stopped", cancelled: true, message: "后端已被主动停止" };
      }
      if (!isAlivePid(meta.pid)) {
        appendConsole("backend pid died while waiting for comfy");
        clearPidMeta();
        break;
      }
    }
    if (backendStopSeq !== stopSeq0) {
      return { ok: false, error: "stopped", cancelled: true, message: "后端已被主动停止" };
    }
    if (await probeComfy(port)) {
      return { ok: true, reused: true, port, pid: meta.pid };
    }
    appendConsole("comfy not up with live pid — killing stale process and respawning");
    await killPidTree(meta.pid);
    clearPidMeta();
    backendProc = null;
  }

  const comfy = comfyDir(installDir);
  try {
    ensureConcatVideoCompatShim(comfy);
    ensureT8PluginCompat(comfy);
  } catch {}
  const pyExe = join(comfy, "venv", "Scripts", "python.exe");
  if (!fs.existsSync(pyExe)) {
    reportErr("no_venv", "H3 后端缺少 Python 环境（" + pyExe + "）", { phase: "start" });
    return { ok: false, error: "no_venv" };
  }
  /* pythonw：GUI 子系统不分配控制台（Store 版 venv 的 python.exe shim 会再拉真解释器并弹终端窗） */
  const py = quietPython(pyExe);
  /* 起进程前体检（backend-python.js 的真源）：venv 的 pythonw.exe 只是重定向器，基座解释器被删
     （手工删 conda 环境那类）之后它每次都弹一只「Python Launcher … No Python at …」的消息框 ——
     坏了就报错、绝不 spawn。 */
  const pyBad = pythonHealth(py);
  if (!pyBad.ok) {
    reportErr("stale_python", pyBad.message, { phase: "start" });
    appendConsole("[start] " + pyBad.message);
    return { ok: false, error: "stale_python", detail: pyBad.base || py };
  }

  mk(path.dirname(consoleLogPath()));
  appendConsole("starting ComfyUI…");
  const outFd = fs.openSync(consoleLogPath(), "a");
  const args = ["main.py", "--listen", "127.0.0.1", "--port", String(port)];
  /* 根治空闲显存 <20G 卡死在节点 15（SamplerCustomAdvanced）的核心组合：
   *  ① 默认保持 DynamicVRAM 开启（comfy-aimdo 通过 NVML + WDDM 匹配实时感知其它进程显存占用），
   *     同时传 --vram-headroom（默认 2G）保证全卡至少留出 2G 真实空闲显存，避免 WDDM 共享内存溢出；
   *  ② 默认开启 --disable-comfy-compiler：彻底消除 malloc_graph 死锁 / 图打断与 Windows 栈溢出；
   *  ③ 若用户显式勾选 --disable-dynamic-vram，因为 Windows WDDM 下 torch.cuda.mem_get_info()
   *     看不到其它进程已占用的显存，这里自动用 nvidia-smi 测出当前外部显存占用并叠加进 --reserve-vram，
   *     避免旧 ModelPatcher 把 DiT 硬顶进共享内存导致卡死。 */
  const disableDynamic = cfg.optDisableDynamicVram === true;
  if (disableDynamic) args.push("--disable-dynamic-vram");
  if (cfg.optDisableComfyCompiler !== false) args.push("--disable-comfy-compiler");
  if (cfg.optDisablePinnedMemory === true) args.push("--disable-pinned-memory");
  if (cfg.optFp16Intermediates !== false) args.push("--fp16-intermediates");
  let reserveGb = normalizeReserveVramGb(cfg.optReserveVramGb);
  if (disableDynamic) {
    try {
      const reading = await vramPre.readVram();
      const cards = reading && Array.isArray(reading.cards) ? reading.cards : [];
      const best = cards.slice().sort((a, b) => Number(b.freeMb || 0) - Number(a.freeMb || 0))[0];
      if (best && Number(best.usedMb) > 512) {
        const extGb = Math.round((Number(best.usedMb) / 1024) * 10) / 10;
        const compensated = Math.min(16, Math.round((extGb + reserveGb) * 10) / 10);
        if (compensated > reserveGb) {
          appendConsole(
            "[launch] 检测到外部已占显存 " +
              extGb +
              "G，为 --disable-dynamic-vram 自动补齐 --reserve-vram=" +
              compensated +
              "G（防 Windows WDDM 共享内存卡死）",
          );
          reserveGb = compensated;
        }
      }
    } catch {}
  } else {
    const headroomGb = normalizeVramHeadroomGb(cfg.optVramHeadroomGb);
    if (headroomGb > 0) {
      args.push("--vram-headroom", String(headroomGb));
    }
  }
  if (reserveGb > 0) {
    args.push("--reserve-vram", String(reserveGb));
  }
  /* 系统内存缓存保留下限：ComfyUI 默认非活跃阈值 = 100% 内存（最高 128G），
   * 会把超分链的整段视频帧张量一直留在 RAM 里 → 64G 机器被跑满。
   * 给两个阈值（活跃 headroom / 非活跃 headroom）后，内存吃紧时它才开始释放缓存产物。
   * 0 / 非法值 = 不加这个参数，退回服务默认（留给想自己调的机器）。 */
  const cacheRamGb = Math.round(Number(cfg.optCacheRamGb));
  if (Number.isFinite(cacheRamGb) && cacheRamGb > 0) {
    const inactiveGb = Math.max(1, Math.floor(cacheRamGb / 2));
    args.push("--cache-ram", String(cacheRamGb), String(inactiveGb));
  }
  const env = Object.assign({}, process.env);
  /* expandable_segments 仅对 PyTorch 原生分配器生效；ComfyUI 在 cu130 上默认强制拼接
   * backend:cudaMallocAsync，并存时 PyTorch 会忽略 expandable_segments 且打警告。
   * 仅当用户显式开启 optExpandableSegments 时成对加上 --disable-cuda-malloc。 */
  if (cfg.optExpandableSegments === true) {
    args.push("--disable-cuda-malloc");
    const prev = String(env.PYTORCH_CUDA_ALLOC_CONF || "").trim();
    if (!/expandable_segments/i.test(prev)) {
      env.PYTORCH_CUDA_ALLOC_CONF = prev
        ? prev + ",expandable_segments:True"
        : "expandable_segments:True";
    }
  }
  /* 多线程 arena：默认按核数开一堆 malloc arena，超分链的「整段帧张量」全是大块，
   * 分散在多个 arena 里时谁都不肯把内存还给系统 → RSS 只涨不落（就是这次要治的「持续攀升」）。
   * 单 arena + 限线程能把这类碎片压掉一大截（顶多多线程分配串行一点，超分本来也不是 CPU 密集）。 */
  if (!String(env.MALLOC_ARENA_MAX || "").trim()) env.MALLOC_ARENA_MAX = "1";
  const arenaThreads = Math.round(Number(cfg.optArenaThreads));
  if (Number.isFinite(arenaThreads) && arenaThreads > 0) {
    const n = String(arenaThreads);
    if (!String(env.OMP_NUM_THREADS || "").trim()) env.OMP_NUM_THREADS = n;
    if (!String(env.MKL_NUM_THREADS || "").trim()) env.MKL_NUM_THREADS = n;
  }
  appendConsole(
    "[launch] flags=" +
      args.slice(1).join(" ") +
      (env.PYTORCH_CUDA_ALLOC_CONF ? " PYTORCH_CUDA_ALLOC_CONF=" + env.PYTORCH_CUDA_ALLOC_CONF : "")
  );
  const child = spawn(py, args, {
    cwd: comfy,
    detached: true,
    windowsHide: true,
    stdio: ["ignore", outFd, outFd],
    /* silentEnv：PYTHONPATH 最前挂 <installDir>/shims ⇒ ComfyUI 与它拉起的整条子树（自定义节点
       装依赖 / pip / ffmpeg …）默认不弹控制台窗，见 backend-python.js / docs/plugin-console-silence.md */
    env: silentEnv(installDir, env),
  });
  fs.closeSync(outFd);
  child.unref();
  backendProc = child;
  savePidMeta({ pid: child.pid, port, startedAt: Date.now(), installDir });
  saveConfig({ wantRunning: true });
  appendConsole("backend spawned pid=" + child.pid);

  const deadline = Date.now() + 300000;
  while (Date.now() < deadline) {
    if (backendStopSeq !== stopSeq0) {
      appendConsole("[start] backend stopped intentionally during startup");
      return { ok: false, error: "stopped", cancelled: true, message: "后端已被主动停止" };
    }
    if (await probeComfy(port)) {
      appendConsole("comfy ready :" + port);
      return { ok: true, pid: child.pid, port };
    }
    await sleep(2000);
    if (backendStopSeq !== stopSeq0) {
      appendConsole("[start] backend stopped intentionally during startup");
      return { ok: false, error: "stopped", cancelled: true, message: "后端已被主动停止" };
    }
    if (!isAlivePid(child.pid)) {
      clearPidMeta();
      const snip = lastConsoleErrorSnippet(1800);
      appendConsole("[start] backend exited early");
      reportErr("backend_exited", "ComfyUI 进程启动后退出" + (snip ? "：\n" + snip : ""), { phase: "start" });
      return {
        ok: false,
        error: "backend_exited",
        message:
          "ComfyUI 进程启动后退出" +
          (snip ? "：\n" + snip.replace(/\x1b\[[0-9;]*m/g, "") : ""),
      };
    }
  }
  const snip = lastConsoleErrorSnippet(1200);
  reportErr("backend_start_timeout", "等待 ComfyUI 就绪超时" + (snip ? "；最近日志：\n" + snip : ""), {
    phase: "start",
  });
  return {
    ok: false,
    error: "backend_start_timeout",
    pid: child.pid,
    port,
    starting: true,
    message:
      "等待 ComfyUI 就绪超时" +
      (snip ? "；最近日志：\n" + snip.replace(/\x1b\[[0-9;]*m/g, "") : ""),
  };
}

function uninstallPreview() {
  const cfg = loadConfig();
  const safe = isSafeInstallDir(cfg.installDir);
  if (!safe.ok) return { ok: false, error: safe.error || "bad_dir" };
  const root = safe.path;
  if (path.resolve(String(cfg.installDir || "")) !== path.resolve(root)) {
    return { ok: false, error: "dir_mismatch" };
  }
  const targets = [];
  const add = (rel, note) => {
    const p = join(root, rel);
    if (fs.existsSync(p)) targets.push({ path: p, rel, note: note || rel });
  };
  // Prefer deleting nested ComfyUI; if installDir IS ComfyUI, delete known subdirs carefully
  const comfy = comfyDir(root);
  if (comfy && path.resolve(comfy) !== path.resolve(root)) {
    add("ComfyUI", "ComfyUI 运行时与模型（体积很大）");
  } else if (comfy) {
    add("venv", "Python 虚拟环境");
    add("models", "模型权重");
    add("custom_nodes", "自定义节点");
  }
  add("app", "应用脚手架");
  add("scripts", "安装脚本");
  add("requirements.txt", "依赖清单");
  add("README.md", "说明");
  add("start_backend.cmd", "启动脚本");
  add("manifest.json", "清单");
  add(".gitignore", "gitignore");
  add(".cuda-python", "探测到的 CUDA Python 路径");
  return {
    ok: true,
    installDir: root,
    targets,
    keepOutput: true,
    note: "默认保留 output/ 与 ComfyUI/output/，不会删除。",
  };
}

async function uninstallProject(opts) {
  opts = opts || {};
  const prev = uninstallPreview();
  if (!prev.ok) return prev;
  if (!opts.confirm) return { ok: false, error: "need_confirm", preview: prev };

  await stopBackend();

  const cfg = loadConfig();
  const root = prev.installDir;
  if (path.resolve(cfg.installDir || "") !== path.resolve(root)) {
    return { ok: false, error: "dir_mismatch" };
  }
  const safe = isSafeInstallDir(root);
  if (!safe.ok) return { ok: false, error: safe.error };

  const deleted = [];
  const errors = [];
  for (const t of prev.targets) {
    try {
      fs.rmSync(t.path, { recursive: true, force: true });
      deleted.push(t.path);
      appendConsole("deleted " + t.path);
    } catch (e) {
      errors.push({ path: t.path, error: String((e && e.message) || e) });
    }
  }
  if (opts.deleteOutput) {
    for (const rel of ["output", join("ComfyUI", "output")]) {
      const out = join(root, rel);
      try {
        if (fs.existsSync(out)) {
          fs.rmSync(out, { recursive: true, force: true });
          deleted.push(out);
        }
      } catch (e) {
        errors.push({ path: out, error: String((e && e.message) || e) });
      }
    }
  }

  try {
    if (fs.existsSync(installedMetaPath())) fs.unlinkSync(installedMetaPath());
  } catch {}
  appendConsole("uninstall done; installDir retained: " + root);
  /* venv 已经没了：Sage 自检缓存必须一起作废，否则管理窗还会挂着「已装」十秒到十分钟 */
  invalidateSageProbe();
  return { ok: true, deleted, errors, installDir: root };
}

function calcLength(seconds) {
  const a = Math.max(5, Math.round(Number(seconds) * 24));
  return a + ((5 - (a % 17)) % 17);
}

/* 后端 MiniMaxH3ReferenceToVideo 的参考视频硬上限：ref_video_0..2（R2V 模式，与 h3-pack/README.md
 * 「视频 ≤3」同口径）。分段衔接在 R2V 下要占掉其中一路，所以封顶规则只有这一个真源。 */
const H3_REF_VIDEO_MAX = 3;

/** 内置图构建。
 *  notes：可选出参对象，本函数只往里写「需要让用户看见的图层面决策」（目前只有 R2V 分段衔接占用第几路
 *  参考视频），调用方（generateVideo）负责落日志；不传则不记，图本体不受影响。 */
function buildH3Workflow(params, uploaded, notes) {
  const nodes = {};
  let id = 1;
  const w = (cls, inputs) => ({ class_type: cls, inputs });
  const link = (nodeId, output) => [String(nodeId), output];
  const mode = params.mode === "r2v" ? "r2v" : "fl2va";
  const useRef = mode === "r2v";
  const dit =
    String(params.ditModel || "").trim() ||
    (useRef && params.hasRef2va !== false ? MODELS.ref2va : MODELS.fl2va);
  const vaeVideo = String(params.vaeVideoModel || "").trim() || MODELS.vaeVideo;

  const imageNodes = [];
  if (mode === "fl2va") {
    if (uploaded.first) {
      const nid = String(id++);
      const n = w("LoadImage", { image: uploaded.first });
      if (params.optionalFrames) n._meta = { title: "首帧图像（可选）" };
      nodes[nid] = n;
      imageNodes.push({ role: "first", nid });
    }
    if (uploaded.last) {
      const nid = String(id++);
      const n = w("LoadImage", { image: uploaded.last });
      if (params.optionalFrames) n._meta = { title: "末帧图像（可选）" };
      nodes[nid] = n;
      imageNodes.push({ role: "last", nid });
    }
  } else {
    (uploaded.refs || []).forEach((name, idx) => {
      const nid = String(id++);
      const n = w("LoadImage", { image: name });
      if (params.optionalFrames) n._meta = { title: "参考图 " + (idx + 1) + "（可选）" };
      nodes[nid] = n;
      imageNodes.push({ role: "ref", nid });
    });
  }

  const videoLinks = [];
  const videoAudioLinks = [];
  const videoNodePairs = [];
  (uploaded.videos || []).forEach((file, idx) => {
    const vn = String(id++);
    const vNode = w("LoadVideo", { file });
    if (params.optionalFrames) vNode._meta = { title: "参考视频 " + (idx + 1) + "（可选）" };
    nodes[vn] = vNode;
    const gn = String(id++);
    nodes[gn] = w("GetVideoComponents", { video: link(vn, 0) });
    videoLinks.push(link(gn, 0));
    videoAudioLinks.push(link(gn, 1));
    /* 记一下这条参考视频占的节点，分段衔接顶替它时要把两个空节点一起摘掉，别留在图里 */
    videoNodePairs.push([vn, gn]);
  });

  const audioLinks = [];
  (uploaded.audios || []).forEach((file, idx) => {
    const an = String(id++);
    const aNode = w("LoadAudio", { audio: file });
    if (params.optionalFrames) aNode._meta = { title: "参考音频 " + (idx + 1) + "（可选）" };
    nodes[an] = aNode;
    audioLinks.push(link(an, 0));
  });

  /* 分段衔接子图（内置 FL2VA / R2V 都生效；自建 ComfyUI 工作流不走这里）：
   *   上一段成片 → 末尾 chainFrames 帧 = 段间引导窗口（构图 / 角色 / 场景连续性的来源）。
   * FL2VA：再取该窗口最后一帧（=「帧数-1」）充当锚定构图的首帧；用户自备首帧时尊重用户首帧，
   *        衔接帧只作兜底（不覆盖）。
   * R2V ：MiniMaxH3ReferenceToVideo 没有 first_frame，锚只能是「一路参考视频」——该窗口的画面帧
   *        直接作为 ref_video_k（官方 <Video N> 语义含 video continuation / 续写起点）。
   *        ref_video_k 收 IMAGE 帧序列（与既有 GetVideoComponents 输出同口径，不必 CreateVideo 回灌
   *        成 VIDEO 再拆），且只喂画面不喂音轨：窗口只有 N 帧，配整段音轨会音画长度不匹配。
   * chainDenoise ∈ (0,1) 时落到 BasicScheduler.denoise = 引导加重绘（对引导区域重绘以重置画质，
   * 抑制长片逐段劣化）；0 / 1 = 纯引导（沿用全局 denoise）。 */
  const chainFrames = Math.max(1, Math.min(60, Math.round(Number(params.chainFrames) || 22)));
  let chainAnchor = null;
  let chainRefVideo = null;
  let chainVideoNote = "";
  if (uploaded.chain) {
    const chainLoadV = String(id++);
    nodes[chainLoadV] = w("LoadVideo", { file: uploaded.chain });
    const chainGetV = String(id++);
    nodes[chainGetV] = w("GetVideoComponents", { video: link(chainLoadV, 0) });
    /* batch_index 取负数 = 从末尾倒着数：窗口即上一段末尾 chainFrames 帧 */
    const chainWin = String(id++);
    nodes[chainWin] = w("ImageFromBatch", {
      image: link(chainGetV, 0),
      batch_index: -chainFrames,
      length: chainFrames,
    });
    if (mode === "fl2va") {
      /* 锚定帧 = 引导窗口最后一帧（等价「帧数-1」；用 -1 使上一段短于窗口时也不越界） */
      chainAnchor = String(id++);
      nodes[chainAnchor] = w("ImageFromBatch", {
        image: link(chainWin, 0),
        batch_index: -1,
        length: 1,
      });
    } else {
      /* R2V：末 N 帧窗口就是一路衔接参考视频（ref_video_* 收 IMAGE 帧序列，与既有 V1–V3 同口径，
       * 不必 CreateVideo 回灌成 VIDEO 再拆）；该路音轨留空。后端只收 3 路（H3_REF_VIDEO_MAX）：
       * 用户连满时顶掉最后一条 V3，并把话留给上层日志 —— 绝不静默丢。 */
      const chainImg = link(chainWin, 0);
      const refsFull = videoLinks.length >= H3_REF_VIDEO_MAX;
      if (refsFull) {
        /* 顶掉最后一条 V3：原来那两节点（LoadVideo + GetVideoComponents）一并摘掉，别在图里留孤儿 */
        const dropped = videoNodePairs[H3_REF_VIDEO_MAX - 1];
        if (dropped) dropped.forEach((nid) => delete nodes[nid]);
        videoLinks[H3_REF_VIDEO_MAX - 1] = chainImg;
        videoAudioLinks[H3_REF_VIDEO_MAX - 1] = null;
      } else {
        videoLinks.push(chainImg);
        videoAudioLinks.push(null);
      }
      chainRefVideo = chainImg;
      chainVideoNote =
        "分段衔接：上一段末尾 " + chainFrames + " 帧占用 V" + (refsFull ? H3_REF_VIDEO_MAX : videoLinks.length) +
        (refsFull ? "（该路原有参考视频本段未接入）" : "（续写引导）");
    }
  }
  /* 衔接是否真的进了图（两种模式任一命中即算）：引导加重绘的判据用它，与模式无关 */
  const chainActive = !!chainAnchor || !!chainRefVideo;
  /* 衔接占了哪一路参考视频 → 交给调用方落日志（图本体不受影响） */
  if (notes && chainVideoNote) notes.chainVideo = chainVideoNote;

  const vaeVideoNode = String(id++);
  const vaeAudioNode = String(id++);
  const unetNode = String(id++);
  const clipNode = String(id++);
  const h3Node = String(id++);
  let modelOut = unetNode;

  nodes[vaeVideoNode] = w("VAELoader", { vae_name: vaeVideo });
  nodes[vaeAudioNode] = w("VAELoader", { vae_name: MODELS.vaeAudio });
  nodes[unetNode] = w("UNETLoader", { unet_name: dit, weight_dtype: "default" });
  nodes[clipNode] = w("CLIPLoader", { clip_name: MODELS.clip, type: "minimax", device: "default" });

  /* 可选 LoRA 串联（仅挂接 MODEL 链路，不接 CLIP，避免损坏 Qwen3-VL 条件结构） */
  if (Array.isArray(params.loras)) {
    for (const lr of params.loras) {
      const loraName = String((lr && lr.name) || "").trim();
      if (!loraName) continue;
      const loraNode = String(id++);
      const str = Number.isFinite(Number(lr.strength)) ? Number(lr.strength) : 1.0;
      nodes[loraNode] = w("LoraLoaderModelOnly", {
        model: link(modelOut, 0),
        lora_name: loraName,
        strength_model: str,
      });
      modelOut = loraNode;
    }
  }

  if (mode === "r2v") {
    const h3Inputs = {
      clip: link(clipNode, 0),
      vae: link(vaeVideoNode, 0),
      audio_vae: link(vaeAudioNode, 0),
      prompt: params.prompt,
      width: params.width,
      height: params.height,
      length: params.length,
      ref_image_size: params.refImageSize || "match",
    };
    imageNodes.forEach((item, i) => {
      h3Inputs[`ref_image_${i}`] = link(item.nid, 0);
    });
    videoLinks.forEach((lk, i) => {
      h3Inputs[`ref_video_${i}`] = lk;
      if (videoAudioLinks[i]) h3Inputs[`ref_video_audio_${i}`] = videoAudioLinks[i];
    });
    audioLinks.forEach((lk, i) => {
      h3Inputs[`ref_audio_${i}`] = lk;
    });
    nodes[h3Node] = w("MiniMaxH3ReferenceToVideo", h3Inputs);
  } else {
    const h3Inputs = {
      clip: link(clipNode, 0),
      vae: link(vaeVideoNode, 0),
      prompt: params.prompt,
      width: params.width,
      height: params.height,
      length: params.length,
    };
    const first = imageNodes.find((x) => x.role === "first");
    const last = imageNodes.find((x) => x.role === "last");
    /* 有用户首帧则尊重用户首帧；否则用上一段成片的末帧充当锚定构图的首帧（分段衔接）。
     * 首帧一律先过 ImageScale 归一化到「本次画布 + 等比铺满 + 居中裁切」——与后端 last_frame 的口径
     * 完全一致（nodes_minimax_h3.py 的 _resize(..., "center")）。原因：后端对 first_frame 曾经是硬拉伸
     * （_resize(..., "disabled")），同一张图分别接首/末帧时，只要宽高比与输出不符，两端就是拉伸版 vs
     * 裁切版两张不同的张量，模型只能从一张走到另一张 → 表现为镜头推近 / 构图漂移 / 收不回原位（首尾
     * 同图也不 loop；1080×717 → 1280×704 实测首尾 PSNR 12.5dB）。这里先裁好，两端才对得上。 */
    const firstSrc = first ? link(first.nid, 0) : chainAnchor ? link(chainAnchor, 0) : null;
    if (firstSrc) {
      const firstFit = String(id++);
      nodes[firstFit] = w("ImageScale", {
        image: firstSrc,
        upscale_method: "lanczos",
        width: params.width,
        height: params.height,
        crop: "center",
      });
      h3Inputs.first_frame = link(firstFit, 0);
    }
    if (last) h3Inputs.last_frame = link(last.nid, 0);
    nodes[h3Node] = w("MiniMaxH3ImageToVideo", h3Inputs);
  }

  /* 24G 优化链（均可关，默认开）：Easy → Shift → (LowVRAM 或 Sol-Attn) → ChunkFFN → Sage
   * 注意：ComfyUI 原生 BlockSparseAttention 通过 double_block 传 attention= 参数，与 KJNodes 的
   * MiniMaxLowVRAMAttention（minimax_block_lowmem_forward 不接收 attention= 且自带 4K qkv chunk）冲突，
   * 开启 Sol-Attn 稀疏注意力时必须跳过 MiniMaxLowVRAMAttention，两者不可并存。
   * TeaCache 已移除（仅保留 EasyCache 步缓存） */
  if (params.optEasyCache !== false) {
    const easyNode = String(id++);
    nodes[easyNode] = w("EasyCache", {
      model: link(modelOut, 0),
      reuse_threshold: clampNum(params.easyReuse, EASY_SAFE.reuse.min, EASY_SAFE.reuse.max, EASY_SAFE.reuse.value),
      start_percent: clampNum(params.easyStart, EASY_SAFE.start.min, EASY_SAFE.start.max, EASY_SAFE.start.value),
      end_percent: clampNum(params.easyEnd, EASY_SAFE.end.min, EASY_SAFE.end.max, EASY_SAFE.end.value),
      verbose: !!params.easyVerbose,
    });
    modelOut = easyNode;
  }

  const shiftNode = String(id++);
  nodes[shiftNode] = w("MiniMaxH3SigmaShift", {
    model: link(modelOut, 0),
    shift_video: Number(params.shiftVideo) || 12,
    shift_audio: Number(params.shiftAudio) || 3,
  });
  modelOut = shiftNode;

  const useSparseAttn = params.optSparseAttn === true;
  if (!useSparseAttn && params.optLowVramAttn !== false) {
    const lowNode = String(id++);
    nodes[lowNode] = w("MiniMaxLowVRAMAttention", {
      model: link(modelOut, 0),
      head_chunks: Math.max(1, Number(params.lowVramHeadChunks) || 2),
    });
    modelOut = lowNode;
  }

  if (params.optChunkFfn !== false) {
    const chunkNode = String(id++);
    nodes[chunkNode] = w("MiniMaxChunkFeedForward", {
      model: link(modelOut, 0),
      chunks: Math.max(1, Number(params.chunkFfnChunks) || 2),
      seq_threshold: Math.max(
        256,
        Number(params.chunkFfnSeqThreshold) || (useSparseAttn ? 24576 : 16384),
      ),
    });
    modelOut = chunkNode;
  }

  const sageMode = String(params.sageMode || "disabled").trim() || "disabled";
  const useSage =
    params.optSageAttn !== false && !/^(disabled|off|none|false|0)$/i.test(sageMode);
  let modelForGuider = modelOut;
  if (useSage) {
    const sageNode = String(id++);
    nodes[sageNode] = w("PathchSageAttentionKJ", {
      model: link(modelOut, 0),
      sage_attention: sageMode === "disabled" ? "auto" : sageMode,
      allow_compile: !!params.sageCompile,
    });
    modelForGuider = sageNode;
  }
  if (useSparseAttn) {
    const sparseNode = String(id++);
    nodes[sparseNode] = w("BlockSparseAttention", {
      model: link(modelForGuider, 0),
      selection: "Sol-Attn (adaptive tau)",
      "selection.tau": clampNum(params.sparseAttnTau, 0.5, 3.0, 1.3),
      start_percent: clampNum(params.sparseAttnStart, 0, 1, 0.2),
      end_percent: clampNum(params.sparseAttnEnd, 0, 1, 1.0),
      dense_blocks: String(params.sparseAttnDenseBlocks || ""),
      min_tokens: Math.max(
        0,
        Math.round(params.sparseAttnMinTokens != null ? Number(params.sparseAttnMinTokens) : 12288),
      ),
      extra_tokens: Math.max(
        0,
        Math.min(256, Math.round(params.sparseAttnExtraTokens != null ? Number(params.sparseAttnExtraTokens) : 256)),
      ),
      sink_conditioning: String(params.sparseAttnSink || "exact_kv_and_rows"),
      verbose: false,
    });
    modelForGuider = sparseNode;
  }

  const noiseNode = String(id++);
  const schedNode = String(id++);
  const samplerNode = String(id++);
  const guiderNode = String(id++);
  const customNode = String(id++);
  const decodeNode = String(id++);
  const decodeAudioNode = String(id++);
  const createVideoNode = String(id++);
  const saveVideoNode = String(id++);

  nodes[noiseNode] = w("RandomNoise", { noise_seed: Number(params.seed) || 0 });
  /* 引导加重绘：分段衔接生效且重绘幅度 ∈ (0,1) 时，用它压低 denoise（对引导区域重绘、重置画面状态）；
   * 幅度 0 / 1 = 不加引导重绘（纯引导，沿用全局 denoise）。FL2VA / R2V 同口径（该节点与模式无关）。 */
  const chainRedraw = Number(params.chainDenoise);
  const useChainRedraw =
    !!chainActive && Number.isFinite(chainRedraw) && chainRedraw > 0 && chainRedraw < 1;
  nodes[schedNode] = w("BasicScheduler", {
    model: link(shiftNode, 0),
    scheduler: params.scheduler || "simple",
    steps: Number(params.steps) || 20,
    denoise: useChainRedraw ? chainRedraw : Number(params.denoise) || 1,
  });
  /* 采样前显存隔离栅栏（默认开）：条件编码（Qwen3-VL-32B 14.6G + VideoVAE 4.9G）完成后立刻卸载全部模型
   * 并清缓存，再进入 DiT 采样；避免 TE/VAE 与 15~20G DiT 在显存里撞车（ComfyUI 0.34+ DynamicVRAM 下
   * load_models_gpu 不会为动态模型卸载其它动态模型，实测正是 <20G 卡死在 Model Initializing 的直接诱因）。 */
  let condForGuider = link(h3Node, 0);
  if (params.optVramBarrier !== false) {
    const preVramNode = String(id++);
    nodes[preVramNode] = w("VRAM_Debug", {
      empty_cache: true,
      gc_collect: true,
      unload_all_models: true,
      any_input: link(h3Node, 0),
    });
    condForGuider = link(preVramNode, 0);
  }

  nodes[samplerNode] = w("KSamplerSelect", { sampler_name: params.sampler || "res_multistep" });
  nodes[guiderNode] = w("BasicGuider", { model: link(modelForGuider, 0), conditioning: condForGuider });
  nodes[customNode] = w("SamplerCustomAdvanced", {
    noise: link(noiseNode, 0),
    guider: link(guiderNode, 0),
    sampler: link(samplerNode, 0),
    sigmas: link(schedNode, 0),
    latent_image: link(h3Node, 1),
  });

  let latentForDecode = customNode;
  if (params.optVramBarrier !== false) {
    const vramNode = String(id++);
    nodes[vramNode] = w("VRAM_Debug", {
      empty_cache: true,
      gc_collect: true,
      unload_all_models: true,
      any_input: link(customNode, 0),
    });
    latentForDecode = vramNode;
  }

  nodes[decodeNode] = w("VAEDecode", {
    samples: link(latentForDecode, 0),
    vae: link(vaeVideoNode, 0),
  });
  nodes[decodeAudioNode] = w("VAEDecodeAudio", {
    samples: link(latentForDecode, 0),
    vae: link(vaeAudioNode, 0),
  });
  let videoImagesLink = link(decodeNode, 0);
  let videoFps = Number(params.fps) || 24;
  /* 注：4K 超分补帧已拆为独立后处理阶段（phase=post），生成阶段不再内嵌，
   * 避免采样模型 + 补帧/超分模型同时占显存。 */
  nodes[createVideoNode] = w("CreateVideo", {
    images: videoImagesLink,
    audio: link(decodeAudioNode, 0),
    fps: videoFps,
    bit_depth: Number(params.bitDepth) || 8,
  });
  nodes[saveVideoNode] = w("SaveVideo", {
    video: link(createVideoNode, 0),
    filename_prefix: params.filenamePrefix || "video/MiniMax_H3",
    format: params.videoFormat || "auto",
    codec: params.videoCodec || "auto",
  });

  return nodes;
}

/* ───────────── 独立后处理（超分 / 补帧，已从生成链拆出） ───────────── */

/** 超分模型名归一：只取文件名，并确保带扩展名（缺省按随包的 .pth 补）。
 *  兼容三种来源：老节点存的 "RealESRGAN_x4plus"、用户手填的完整路径、已带扩展名的正确值。 */
function normalizeUpscaleModelName(raw) {
  let name = String(raw == null ? "" : raw).trim().replace(/[\\/]+$/, "");
  if (!name) return POST_MODELS.upscale;
  name = name.split(/[\\/]/).pop();
  const lower = name.toLowerCase();
  for (const ext of POST_MODEL_EXTS) if (lower.endsWith(ext)) return name;
  const defExt = (POST_MODELS.upscale.match(/\.[a-z0-9]+$/i) || [".pth"])[0];
  return name + defExt;
}

/** 按 ComfyUI 真实 upscale_models 目录再校一次：
 *  ① 忽略大小写精确命中 → 用它；② 扩展名不同但文件名唯一（.pt / .safetensors）→ 用它；
 *  ③ 目录读不到（后端没装 / 路径不对）→ 返回归一化名 + available:null，不阻断，交给 ComfyUI 校验。
 *  返回 { model, available|null }；available 是该目录实际可用的文件名清单。 */
function resolveUpscaleModelForComfy(comfy, raw) {
  const wanted = normalizeUpscaleModelName(raw);
  const dir = comfy ? join(comfy, "models", "upscale_models") : "";
  let files = [];
  try {
    /* 只看带模型扩展名的文件：目录里的占位说明（put_models_here 之类）ComfyUI 也不会列进 combo */
    files = fs
      .readdirSync(dir)
      .filter((f) => {
        if (!POST_MODEL_EXTS.some((e) => String(f).toLowerCase().endsWith(e))) return false;
        try {
          return fs.statSync(join(dir, f)).isFile();
        } catch {
          return false;
        }
      });
  } catch {
    files = [];
  }
  if (!files.length) return { model: wanted, available: null };
  const key = (s) => String(s).toLowerCase();
  for (const f of files) if (key(f) === key(wanted)) return { model: f, available: files };
  const stem = key(wanted).replace(/\.[a-z0-9]+$/, "");
  const sameStem = files.filter((f) => key(f).replace(/\.[a-z0-9]+$/, "") === stem);
  if (sameStem.length === 1) return { model: sameStem[0], available: files };
  return { model: wanted, available: files };
}

/** 归一化后处理参数：CUDA 一律默认 fp16（半精度：显存减半、RTX Tensor Core 提速 3–4×）。 */
function resolvePostOptions(kind, raw) {
  const o = raw && typeof raw === "object" ? raw : {};
  if (kind === "interp") {
    const d = POST_SAFE_DEFAULTS.interp;
    const lowVram = o.lowVram !== false; /* 默认开 */
    const precReq = String(o.precision || "").toLowerCase();
    const precision = precReq === "fp32" ? "fp32" : "fp16";
    return {
      multiplier: Math.max(1, Math.min(4, Math.round(Number(o.multiplier) || d.multiplier))),
      clearCacheEvery: Math.max(
        1,
        Math.min(64, Math.round(Number(o.clearCacheEvery) || d.clearCacheEvery)),
      ),
      batchSize: 1, /* 24G 安全档：RIFE 逐帧，忽略更大的请求值 */
      scaleFactor: Number(o.scaleFactor) || d.scaleFactor,
      maxLongSide: Math.max(0, Math.round(Number(o.maxLongSide) || 0)),
      precision: precision,
      /* 引擎意向：'stream'（默认，内存与时长无关）/ 'graph'（显式要旧链）。
       * 环境缺件（脚本 / venv / RIFE 权重）时由 resolvePostEngine 决定实际走哪条。 */
      engine: String(o.engine || "").toLowerCase() === "graph" ? "graph" : "stream",
      lowVram,
    };
  }
  const d = POST_SAFE_DEFAULTS.upscale;
  const lowVram = o.lowVram !== false; /* 默认开 */
  const perBatchReq = Math.max(1, Math.round(Number(o.perBatch) || d.perBatch));
  const scale = normalizeUpscaleScale(o.scale != null ? o.scale : d.scale);
  /* tile：0 = 按空闲显存自动决定整帧直通（20G 显存下自动整帧 + 多帧批处理）；
   * <10G 小显存未指定 tile 时才默认回落 512 分块；用户显式指定 tile>0 时原样保留。 */
  const tileReq = Math.max(0, Math.round(Number(o.tile) || 0));
  const vramGb = Number(o.vramGb) > 0 ? Number(o.vramGb) : null;
  const smallVram = vramGb != null && vramGb < 10;
  const precReq = String(o.precision || "").toLowerCase();
  const precision = precReq === "fp32" ? "fp32" : "fp16";
  const tile = tileReq > 0 ? tileReq : smallVram ? POST_STREAM_DEFAULT_TILE : 0;
  const batchSize = Math.max(0, Math.min(16, Math.round(Number(o.batchSize) || 0)));
  const defaultModel = scale === 4 ? POST_MODELS.upscale : d.model;
  return {
    model: normalizeUpscaleModelName(o.model || defaultModel),
    /* 倍率：2 = 输出只放大 2 倍（默认推荐，更快更省显存），4 = x4 原生 */
    scale,
    targetLongSide: Math.max(
      POST_TARGET_LONG_SIDE_MIN,
      Math.round(Number(o.targetLongSide) || d.targetLongSide),
    ),
    perBatch: lowVram ? 1 : perBatchReq,
    tile: tile,
    batchSize: batchSize,
    overlap: Math.max(0, Math.round(Number(o.overlap) || POST_STREAM_DEFAULT_OVERLAP)),
    precision: precision,
    /* 引擎意向：'stream'（默认，内存与时长无关）/ 'graph'（显式要旧链）。
     * 环境缺件时由 resolvePostEngine 决定实际走哪条，并把结论写回这里。 */
    engine: String(o.engine || "").toLowerCase() === "graph" ? "graph" : "stream",
    lowVram,
  };
}

/** OOM 自动降一档：流式超分 = 保持 fp16 + batch 降为 1 + 缩小分块（绝不切 fp32，因为 fp32 显存翻倍！）。 */
function downgradePostOptions(kind, opts) {
  if (kind === "interp") {
    if (String(opts.engine || "") === "stream") {
      const cur = Math.max(0, Math.round(Number(opts.maxLongSide) || 0));
      const nextLong =
        cur > 0 ? Math.max(640, Math.round((cur * 0.75) / 2) * 2) : 0;
      return Object.assign({}, opts, {
        engine: "stream",
        precision: "fp16",
        maxLongSide: nextLong,
      });
    }
    return {
      multiplier: Math.min(2, opts.multiplier),
      clearCacheEvery: 1,
      batchSize: 1,
      scaleFactor: opts.scaleFactor,
    };
  }
  if (String(opts.engine || "") === "stream") {
    const curTile = Number(opts.tile) || 0;
    return Object.assign({}, opts, {
      engine: "stream",
      tile: curTile > 0 ? Math.max(64, Math.round(curTile / 2)) : POST_STREAM_DEFAULT_TILE,
      batchSize: 1,
      precision: "fp16",
    });
  }
  return {
    model: opts.model,
    scale: normalizeUpscaleScale(opts.scale),
    targetLongSide: Math.max(
      POST_TARGET_LONG_SIDE_MIN,
      Math.round(opts.targetLongSide / 2),
    ),
    perBatch: 1,
    tile: 0,
    engine: "graph",
    precision: opts.precision || "fp16",
    overlap: opts.overlap,
    lowVram: true,
  };
}

function isPostOomError(e) {
  const txt = String((e && (e.detail || e.message)) || e || "");
  return POST_OOM_RE.test(txt);
}

/**
 * 独立后处理工作流（与 MiniMax H3 生成彻底解耦）。
 *   kind='upscale' → Real-ESRGAN 超分（x4 / x2 权重）→ ImageScale 到输出长边；
 *   kind='interp'  → RIFE VFI 补帧（逐帧、低显存），fps 按倍数重算。
 * 两者都从源视频取帧与音轨，回 CreateVideo（音轨原样带回）+ SaveVideo。
 * 参数由 postProcessVideo 归一化后传入（见 resolvePostOptions）。
 * 输出长边 = min(目标长边, 源长边 × 倍率)：倍率 x2 时不会被目标长边拉成 4 倍；
 * 源分辨率（params.width / height）缺失时不追加缩放，保留权重原生尺寸。
 */
function buildPostWorkflow(params) {
  const p = params || {};
  const kind = p.kind === "interp" ? "interp" : "upscale";
  if (!p.videoPath) throw new Error("post_video_missing");
  const nodes = {};
  let id = 1;
  const w = (cls, inputs) => ({ class_type: cls, inputs });
  const link = (nodeId, output) => [String(nodeId), output];

  const loadV = String(id++);
  nodes[loadV] = w("LoadVideo", { file: p.videoPath });
  const getV = String(id++);
  nodes[getV] = w("GetVideoComponents", { video: link(loadV, 0) });

  let framesLink = link(getV, 0);
  let fps = Math.max(1, Number(p.fps) || 24);
  let tag = "upscaleX4";

  if (kind === "interp") {
    const it = p.interp || POST_SAFE_DEFAULTS.interp;
    const mult = Math.max(1, Math.min(8, Math.round(Number(it.multiplier) || 2)));
    const interpNode = String(id++);
    nodes[interpNode] = w("RIFE VFI", {
      ckpt_name: POST_MODELS.rife,
      frames: framesLink,
      clear_cache_after_n_frames: Math.max(1, Math.round(Number(it.clearCacheEvery) || 2)),
      multiplier: mult,
      fast_mode: false,
      ensemble: true,
      scale_factor: Number(it.scaleFactor) || 1.0,
      dtype: "float32",
      torch_compile: false,
      batch_size: Math.max(1, Math.round(Number(it.batchSize) || 1)),
    });
    framesLink = link(interpNode, 0);
    fps = Math.max(1, Math.round(fps * mult));
    tag = "interp" + mult + "x";
  } else {
    const up = p.upscale || POST_SAFE_DEFAULTS.upscale;
    /* 内存闸要求「进超分前先把源帧缩小」时，先插一层 ImageScale：
     * 源少 k² 倍，x4 中间张量就少 k² 倍 —— 这是唯一能压住峰值内存的杠杆（目标长边只管
     * 超分完成后交回 RAM 的那些帧）。见 resolveUpscaleRamPlan 的 preScale。 */
    const pre = Array.isArray(p.preDims) ? p.preDims : null;
    if (pre && Number(pre[0]) > 1 && Number(pre[1]) > 1) {
      const preNode = String(id++);
      nodes[preNode] = w("ImageScale", {
        image: framesLink,
        upscale_method: "lanczos",
        width: Math.max(2, Math.round(Number(pre[0]))),
        height: Math.max(2, Math.round(Number(pre[1]))),
        crop: "disabled",
      });
      framesLink = link(preNode, 0);
    }
    const upModelNode = String(id++);
    const upScale = normalizeUpscaleScale(
      up.scale != null ? up.scale : POST_SAFE_DEFAULTS.upscale.scale,
    );
    const defaultUpModel = upScale === 4 ? POST_MODELS.upscale : POST_MODELS.upscaleX2;
    nodes[upModelNode] = w("UpscaleModelLoader", {
      model_name: normalizeUpscaleModelName(up.model || defaultUpModel),
    });
    const upNode = String(id++);
    nodes[upNode] = w("ImageUpscaleWithModelBatched", {
      upscale_model: link(upModelNode, 0),
      images: framesLink,
      per_batch: Math.max(1, Math.round(Number(up.perBatch) || 1)),
    });
    framesLink = link(upNode, 0);
    const longSide = Math.round(Number(up.targetLongSide) || 0);
    if (longSide > 0 && Number(p.width) > 0 && Number(p.height) > 0) {
      /* 倍率是输出上限：x2 时把 x4 权重的产物缩回源 ×2（有原生 x2 权重时这里基本是原位）。
         tag 带上倍率，产物文件名自己说明这一单是几倍。 */
      const out = upscaleOutputLongSide(
        longSide,
        Math.max(Number(p.width), Number(p.height)),
        up.scale,
      );
      const [tw, th] = postDimsForLongSide(p.width, p.height, out);
      const scaleNode = String(id++);
      nodes[scaleNode] = w("ImageScale", {
        image: framesLink,
        upscale_method: "lanczos",
        width: tw,
        height: th,
        crop: "disabled",
      });
      framesLink = link(scaleNode, 0);
      tag = "upscale" + (normalizeUpscaleScale(up.scale) === 2 ? "X2_" : "") + out;
    }
  }

  const createVideoNode = String(id++);
  nodes[createVideoNode] = w("CreateVideo", {
    images: framesLink,
    audio: link(getV, 1),
    fps,
    bit_depth: Number(p.bitDepth) || 8,
  });
  const saveVideoNode = String(id++);
  nodes[saveVideoNode] = w("SaveVideo", {
    video: link(createVideoNode, 0),
    filename_prefix: p.filenamePrefix || "video/MiniMax_H3_post_" + tag,
    format: p.videoFormat || "auto",
    codec: p.videoCodec || "auto",
  });
  return nodes;
}

/* 后处理收尾段（释放权重 / 量显存 / 回收后端）的封顶时间。
 * 产物落盘、全局锁与 activeGenerate 都已经放掉，这段只是「打扫战场」。
 * 旧写法把它整段 await 在 IPC 回执之前：一旦其中任何一步卡住（4K 超分后
 * nvidia-smi 无响应、/free 不答、taskkill 拖死），h3:postProcess 就永远不返回 →
 * 画布上那颗超分 / 补帧节点一直停在「运行中」，而渲染层的媒体串行链正等着这个回执，
 * 于是后面所有媒体节点全被它堵死，连点 ✕ 停止也放不出来（用户报的现场：
 * 超分出了片、节点不结束、手动关闭照样堵）。现在给它封顶：超时只记一条日志，
 * 回执先发，打扫继续在后台跑。 */
const POST_TAIL_TIMEOUT_MS = 30000;

/** Promise 软超时：超时不抛错、不取消，只让调用方不再等它（后续仍在后台继续）。 */
function raceSoftTimeout(p, ms, what) {
  const limit = Math.max(1000, Number(ms) || POST_TAIL_TIMEOUT_MS);
  let timer = null;
  const wait = new Promise((res) => {
    timer = setTimeout(() => {
      timer = null;
      appendConsole(
        "[post] 收尾超时（" + Math.round(limit / 1000) + "s）：" + String(what || "") +
          " → 回执先发，收尾继续在后台跑（不影响已经落盘的产物）",
      );
      res(null);
    }, limit);
  });
  /* 不用 unref：封顶必须真的会到点（收尾正常落地时下面会 clearTimeout） */
  const job = Promise.resolve(p)
    .catch(() => null)
    .then((v) => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      return v;
    });
  return Promise.race([job, wait]);
}

/**
 * h3:postProcess —— 超分 / 补帧独立后处理任务。
 * 入参：{ nodeId, kind:'upscale'|'interp', sourcePath, fps, bitDepth, videoFormat,
 *         videoCodec, outputDir, filename, sourceWidth, sourceHeight,
 *         upscale:{model,scale,targetLongSide,perBatch,tile,lowVram,engine,precision,overlap},
 *         interp:{multiplier,clearCacheEvery,batchSize,scaleFactor,maxLongSide,lowVram,engine,precision} }
 * 复用全局媒体互斥锁、activeGenerate 取消、ComfyUI /free；提交前对齐显存（同一档后处理连续
 * 运行直接复用已加载权重，换类型 / 换权重 / 从生成切过来才释放，见 prepareModelSlot），
 * 首次 OOM 自动降一档重试一次。超分 / 补帧都走同一套引擎选路（见 resolvePostEngine）：
 *  · 'stream'（默认）：逐帧流式（超分 h3-pack/post/stream_upscale.py 分块 / 补帧
 *    h3-pack/post/stream_interp.py 逐对，都是 venv python 子进程）——
 *    超分常驻内存只与一个 tile 有关、补帧只与相邻两帧 + 模型有关，都与时长无关
 *    → 16G 机器也能跑 15 秒级视频；
 *  · 'graph'（兜底）：原 ComfyUI 图链（缺脚本 / 缺 venv / 缺权重 / 流式失败时自动回退）。
 */
async function postProcessVideo(params) {
  const req = params && typeof params === "object" ? params : {};
  const nodeId = String(req.nodeId || "");
  if (!nodeId) return { ok: false, error: "missing_node_id" };
  const kind = req.kind === "interp" ? "interp" : "upscale";
  const label = kind === "interp" ? "补帧" : "超分";
  const sourcePath = String(req.sourcePath || "").trim();
  if (!sourcePath) {
    return { ok: false, error: "missing_source", message: "缺少输入视频（" + label + "）" };
  }
  if (!fs.existsSync(sourcePath)) {
    return { ok: false, error: "source_missing", message: "输入视频不存在：" + sourcePath };
  }

  const acq = tryAcquireLock({
    nodeId,
    workflowId: String(req.canvasWorkflowId || "").trim(),
    kind: "video_gen",
    host: "h3",
  });
  if (!acq.ok) {
    if (acq.error === "missing_node_id") return { ok: false, error: "missing_node_id" };
    const lock = acq.lock;
    const msg = busyMessage(lock);
    appendConsole("[post] busy_other_node: " + ((lock && lock.nodeId) || ""));
    return { ok: false, error: "busy_other_node", lock, message: msg };
  }

  /** 系统内存水位监视：记下限，收尾时打印实测峰值（跑满的是内存、不是显存） */
  let memWatch = null;
  /* 内存护栏的「这一单开始前，这台机器还剩多少」：任务之间量一次，收尾再量一次，
   * 差值就是服务进程这一单守住没还的那部分（见 ramRailVerdict）。 */
  let ramBeforeFreeGb = null;
  let ramAfterFreeGb = null;
  let ramTotalGb = null;
  /* 本单有没有动过显存里的权重（prepareModelSlot 会 +1）：没动过就不在收尾重复释放 */
  const warmSeq0 = warmSlot.seq;
  /* 这一单成没成：成功才保持常驻（连续处理不重载），失败 / 取消一律释放残留 */
  let jobOk = false;
  const isSandbox = req.sandboxMode === true;
  const silentUi = req.silentUi === true || isSandbox;
  const hasSandboxProgress = typeof req.onProgress === "function";
  if (hasSandboxProgress) sandboxProgressHook = req.onProgress;
  try {
    appendConsole("[post] start kind=" + kind + " source=" + sourcePath);
    emitProgress({ phase: "post", nodeId, message: "正在启动后端…", pct: 2 });
    memWatch = startRamWatch();
    const ready = await ensureBackendReadyForJob();
    if (!ready.ok) {
      const err = ready.error || "backend_start_failed";
      const detail = String(ready.message || "").trim();
      clearLock();
      if (ready.cancelled || isCancelLikeErr(err)) {
        appendConsole("[post] cancelled before start: " + err);
        emitProgress({ phase: "post", nodeId, message: "已取消", cancelled: true, pct: 0 });
        return { ok: false, error: "cancelled", cancelled: true, message: "已取消" };
      }
      appendConsole("[post] backend start failed: " + err);
      if (detail) appendConsole(detail.slice(0, 2000));
      emitProgress({
        phase: "post",
        nodeId,
        message: detail ? detail.slice(0, 400) : err,
        error: true,
        pct: 0,
      });
      if (!silentUi) {
        reportErr(err, detail || err, {
          phase: "post",
          nodeId,
          workflowId: String(req.canvasWorkflowId || ""),
          nodeKind: "video_upscale/video_interp",
        });
      }
      return {
        ok: false,
        error: err,
        message: backendStartFailText(err, detail),
      };
    }

    const cfg = loadConfig();
    let port = Number(ready.port) || Number(cfg.port) || DEFAULT_PORT;
    const comfy = comfyDir(cfg.installDir);

    /* 连续跑同一套后处理权重：先对齐显存（见 prepareModelSlot 头部）—— 同签名复用，
       换类型 / 换权重 / 从生成切过来才先释放。必须放在显存预检**之前**：从生成切过来时
       先把常驻的 DiT / VAE 卸掉，卡才腾得出来；连着超分 / 补帧同一档时也不会被自己常驻的
       上一份权重拒单。 */
    const postModelHint = String(((kind === "interp" ? req.interp : req.upscale) || {}).model || "");
    emitProgress({ phase: "post", nodeId, message: "正在对齐显存（同一档连续后处理会直接复用）…", pct: 4 });
    const slot = await prepareModelSlot(port, "post:" + kind + ":" + postModelHint, label, {
      waitForFreeGb: vramPre.POST_MIN_FREE_GB,
    });

    /* 显存预检（后处理门槛 12G，见 vram-preflight.js 头部口径）：显存不够时 ComfyUI 不报错、
       只会一直没进度。forceVram = 用户已明确点过「仍然执行」（只对本次这一跑生效）。 */
    let postFreeVramGb = 0;
    if (slot.reused) {
      appendConsole("[vram] 同一套权重已在显存里 → 跳过本次显存预检（上一个同款任务已证明这张卡放得下）");
    } else {
      const checked = await ensureVramWithRecycle(port, {
        kind: "post",
        force: req.forceVram === true,
      });
      port = checked.port;
      const postVram = checked.gate;
      if (!postVram.ok) {
        clearLock();
        appendConsole("[post] reject: 显存不足 —— " + postVram.message);
        emitProgress({ phase: "post", nodeId, message: postVram.message, error: true, pct: 0 });
        if (!silentUi) {
          reportErr("vram_insufficient", postVram.message, {
            phase: "post",
            nodeId,
            workflowId: String(req.canvasWorkflowId || ""),
            nodeKind: "video_upscale/video_interp",
          });
        }
        return { ok: false, error: "vram_insufficient", message: postVram.message, gpu: postVram.judge };
      }
      if (postVram.judge && Number.isFinite(Number(postVram.judge.freeGb))) {
        postFreeVramGb = Number(postVram.judge.freeGb);
      }
      appendConsole("[post] vram ok " + vramSummaryText(postVram));
    }

    activeGenerate = { nodeId, abort: false, promptId: "", req: null };
    /* 系统内存水位（只为把「跑满的是内存、不是显存」变成控制台里的实测数字） */
    memWatch = startRamWatch();
    /* 内存护栏的起点：这一单开工前，后端自己报的可用 / 总内存（量不到就保持 null，收尾不判） */
    try {
      const ram0 = await probeComfyRamStats(port, { reuse: false });
      ramBeforeFreeGb = ram0.free;
      ramTotalGb = ram0.total;
      if (ram0.free != null) {
        appendConsole(
          "[mem] 开工前可用内存 " +
            gb1(ram0.free) +
            "G" +
            (ram0.total != null ? " / 共 " + gb1(ram0.total) + "G" : ""),
        );
      }
    } catch {}

    const sourceWidth = Number(req.sourceWidth) || Number(req.width) || 0;
    const sourceHeight = Number(req.sourceHeight) || Number(req.height) || 0;
    let ramFrames = 0; /* 容器里读到的真实帧数（读取失败保持 0） */
    const rawPostOpts = Object.assign(
      {},
      kind === "interp" ? req.interp : req.upscale,
      postFreeVramGb > 0 ? { vramGb: postFreeVramGb } : {},
    );
    let opts = resolvePostOptions(kind, rawPostOpts);
    if (kind === "upscale") {
      /* 引擎选路：默认逐帧流式（内存与时长无关，16G 也能跑 15 秒片）；缺脚本 / 缺 venv /
       * 显式要旧链时回退 ComfyUI 图（见 resolvePostEngine）。流式路径 PyAV 直接读源文件，
       * 不需要把源视频上传进 ComfyUI/input；图路径才需要（原逻辑挪到下面的图分支）。 */
      const venvPy = streamVenvPython(comfy);
      const streamScript = streamUpscaleScriptPath();
      const pick = resolvePostEngine(kind, opts, {
        scriptExists: !!streamScript && fs.existsSync(streamScript),
        venvExists: !!venvPy && fs.existsSync(venvPy),
      });
      opts = Object.assign({}, opts, { engine: pick.engine });
      appendConsole(
        "[post] 超分引擎 = " +
          (pick.engine === "stream" ? "逐帧流式（stream_upscale.py）" : "ComfyUI 图（兜底）") +
          " · 依据=" +
          pick.reason,
      );
      /* 后处理依赖体检：出片前就把「缺哪个 python 模块、怎么补」写进控制台
         （2026-xx 现场是出片后只剩一行 No module named 'cv2' + 静默回退图链）。
         缺 cv2 不影响流式出片 —— 脚本已用 torch 面积缩放兜底，只是其它用 cv2 的节点会缺依赖。 */
      const postDeps = await ensurePostDepsProbe(cfg.installDir);
      if (!postDeps.ok || postDeps.cv2Missing) {
        const bits = [];
        if ((postDeps.missing || []).length) bits.push("缺必装模块 " + postDeps.missing.join(", "));
        if (postDeps.cv2Missing) {
          bits.push("没有 cv2（流式脚本走 torch 缩放，不影响出片；其它用到 cv2 的节点会缺依赖）");
        }
        bits.push("重跑一次安装即可补齐（opencv-python-headless 由安装脚本补装）");
        appendConsole("[post][deps] " + bits.join("；"));
      }
      if (pick.engine === "graph") {
        appendConsole(
          "[post] 已回退图路径 · 原因=" +
            pick.reason +
            (pick.reason === "script_missing"
              ? "（缺流式脚本 " + streamScript + "）"
              : pick.reason === "venv_missing"
                ? "（缺 ComfyUI venv 解释器 " + venvPy + "）"
                : ""),
        );
      }
      /* 老节点里可能存着不带扩展名的 "RealESRGAN_x4plus"：model_name 是 combo，
       * 候选 = upscale_models 目录下的文件名，值不对 ComfyUI 直接判 value_not_in_list 拒图。
       * 这里按真实目录校正（忽略大小写 / 扩展名），仍然对不上就带着可用清单报错，别让用户猜。 */
      const m = resolveUpscaleModelForComfy(comfy, opts.model);
      const avail = Array.isArray(m.available) ? m.available : null;
      const gone = !!(avail && avail.length && !avail.includes(m.model));
      if (opts.scale === 2 && !gone && upscaleFactorOfModel(m.model) !== 2) {
        /* 选了 x2 倍率：本机有原生 x2 权重就顺手用（中间张量只有 x4 的 1/4，峰值内存直接降一档）；
         * 没有也能跑 —— 继续用 x4 权重，靠输出端的 ImageScale 缩到 2 倍，只是内存口径仍按 x4 估。 */
        const native = pickNativeX2Model(avail);
        if (native) {
          appendConsole("[post] 倍率 x2：改用原生 x2 权重 " + native + "（中间张量只有 x4 的 1/4，峰值内存最低）");
          opts = Object.assign({}, opts, { model: native });
        } else {
          appendConsole(
            "[post] 倍率 x2：本机没找到 x2 权重（" +
              POST_MODELS.upscaleX2 +
              "），用 " +
              m.model +
              " 超分后缩到 2 倍；中间张量仍按 x4 算，" +
              "想更省内存可把该权重放进 models/upscale_models 目录",
          );
          if (m.model !== opts.model) opts = Object.assign({}, opts, { model: m.model });
        }
      } else if (opts.scale === 4 && !gone && upscaleFactorOfModel(m.model) === 2) {
        const fbX4 = resolveUpscaleModelForComfy(comfy, POST_MODELS.upscale);
        if (avail && avail.includes(fbX4.model)) {
          appendConsole("[post] 倍率 x4：当前所选为原生 x2 权重，自动切换为 x4 权重 " + fbX4.model);
          opts = Object.assign({}, opts, { model: fbX4.model });
        }
      } else if (gone) {
        const list = avail.slice(0, 12).join("、") + (avail.length > 12 ? " …" : "");
        if (opts.scale === 2 && upscaleFactorOfModel(m.model) === 2) {
          /* 显式点名 x2 权重但本机没有：倍率本身仍然成立（x4 权重 + 输出端缩到 2 倍），
           * 不因为缺一个可选权重把整单拒掉，降级并写清楚。 */
          const fallback = resolveUpscaleModelForComfy(comfy, POST_MODELS.upscale);
          if (avail.includes(fallback.model)) {
            appendConsole(
              "[post] 倍率 x2：x2 权重 " + m.model + " 不存在（该目录可用：" + list + "），" +
                "改用 " + fallback.model + " 并在输出端缩到 2 倍",
            );
            opts = Object.assign({}, opts, { model: fallback.model });
          } else {
            throw new Error(
              "超分模型不存在：ComfyUI/models/upscale_models 里既没有 " +
                m.model +
                " 也没有 " +
                fallback.model +
                "（该目录可用：" +
                list +
                "）",
            );
          }
        } else {
          throw new Error(
            "超分模型不存在：ComfyUI/models/upscale_models 里没有 " + m.model + "（该目录可用：" + list + "）",
          );
        }
      } else if (m.model !== opts.model) {
        appendConsole("[post] upscale model 校正：" + opts.model + " → " + m.model);
        opts = Object.assign({}, opts, { model: m.model });
      }
      /* 内存闸：超分链的峰值是「整段视频的帧张量 + float32 副本」，全在系统内存里，
       * 显存反而是空的。提交前按源分辨率 + 容器里的帧数估一次：先二分目标长边，
       * 仍放不进预算就进超分前预缩放源帧（preScale），别等 64G 被跑满
       * （估不出帧数 / 读不到系统内存时原样放行，不误伤）。 */
      const ramPlan = resolveUpscaleRamPlan(
        Object.assign({}, opts, { sourcePath }),
        sourceWidth,
        sourceHeight,
      );
      if (ramPlan.meta) {
        ramFrames = ramPlan.frames || 0;
        appendConsole(
          "[post] 源视频 " +
            ramPlan.meta.width +
            "x" +
            ramPlan.meta.height +
            " · " +
            ramPlan.frames +
            " 帧 · " +
            ramPlan.meta.duration +
            "s → 预计峰值系统内存 " +
            (planGbText(ramPlan.beforeGb) || "?") +
            (ramPlan.budgetGb != null ? "（本机预算 " + ramPlan.budgetGb + "G）" : ""),
        );
      }
      if (ramPlan.stream) {
        appendConsole(
          "[post] 流式档：常驻内存只与一个 tile 有关、与时长无关（上面的估算只是旧图链口径的对照）" +
            " → 不做目标长边降档、不做 preScale · tile=" +
            opts.tile +
            " · " +
            opts.precision,
        );
      }
      if (ramPlan.downgraded) {
        const pre = Array.isArray(ramPlan.opts.preDims) ? ramPlan.opts.preDims : null;        const msg =
          "超分内存闸：按当前设置预计要 " +
          planGbText(ramPlan.beforeGb) +
          " 系统内存（源 " +
          ramPlan.meta.width +
          "x" +
          ramPlan.meta.height +
          " · " +
          ramPlan.frames +
          " 帧），" +
          (pre
            ? "已先把源帧缩到 " +
              pre[0] +
              "x" +
              pre[1] +
              "（" +
              Math.round(Number(ramPlan.opts.preScale) * 100) +
              "%）再进超分，目标长边 " +
              ramPlan.opts.targetLongSide +
              "px"
            : "已把目标长边降到 " + ramPlan.opts.targetLongSide + "px") +
          "（预计 " +
          planGbText(ramPlan.afterGb) +
          "）。峰值主项是「源像素 × 中间张量倍数²（x4 权重 = ×16 / x2 权重 = ×4）+ float32 副本」，" +
          "只跟帧数 / 源尺寸 / 超分倍率有关，所以显存空着是正常的：" +
          "超分是把帧张量攒在系统内存里、逐帧过 GPU。" +
          "想省内存可把倍率降到 x2（画面放大 2 倍，中间张量少 4 倍），" +
          "或减少帧数（缩短时长 / 降帧率）、换内存更大的机器。" +
          (ramPlan.overBudget ? "（连最小档都超出预算，本单仍有跑满内存的风险。）" : "");
        appendConsole("[post] " + msg);
        emitProgress({ phase: "post", nodeId, message: msg, pct: 4 });
        opts = ramPlan.opts;
      }
    }
    if (kind === "interp") {
      /* 引擎选路：默认逐帧流式（常驻内存只与相邻两帧 + 模型有关、与时长无关，16G 也能跑 15 秒片）；
       * 缺脚本 / 缺 venv / 缺 RIFE 权重 / 显式要旧链时回退 ComfyUI 图（见 resolvePostEngine）。
       * 流式路径 PyAV 直接读源文件，不需要先把源视频上传进 ComfyUI/input（图分支才需要）。 */
      const venvPy = streamVenvPython(comfy);
      const streamScript = streamInterpScriptPath();
      const weightsPath = streamInterpWeightsPath(comfy);
      const pick = resolvePostEngine(kind, opts, {
        scriptExists: !!streamScript && fs.existsSync(streamScript),
        venvExists: !!venvPy && fs.existsSync(venvPy),
        weightsExists: !!weightsPath,
      });
      opts = Object.assign({}, opts, { engine: pick.engine });
      appendConsole(
        "[post] 补帧引擎 = " +
          (pick.engine === "stream" ? "逐帧流式（stream_interp.py）" : "ComfyUI 图（兜底）") +
          " · 依据=" +
          pick.reason,
      );
      if (pick.engine === "graph") {
        appendConsole(
          "[post] 已回退图路径 · 原因=" +
            pick.reason +
            (pick.reason === "interp_script_missing"
              ? "（缺流式脚本 " + streamScript + "）"
              : pick.reason === "interp_venv_missing"
                ? "（缺 ComfyUI venv 解释器 " + venvPy + "）"
                : pick.reason === "interp_weights_missing"
                  ? "（缺 RIFE 权重，已搜 " +
                    join(comfy, "custom_nodes", "ComfyUI-Frame-Interpolation", "ckpts", "rife") +
                    " 与 " +
                    join(comfy, "ckpts", "rife") +
                    "）"
                  : ""),
        );
      }
      if (pick.engine === "stream") {
        /* 流式判定复用同一条纯函数（resolveUpscaleRamPlan）：它会置 plan.stream=true 后直接返回
         * ——不做 preScale、不二分目标长边、不降 multiplier。这里只取容器元数据打日志对照。 */
        const ramPlan = resolveUpscaleRamPlan(
          Object.assign({}, opts, { sourcePath }),
          sourceWidth,
          sourceHeight,
        );
        ramFrames = ramPlan.frames || 0;
        appendConsole(
          "[post] 流式补帧档：常驻内存只与相邻两帧 + 模型有关、与时长无关 → 不做预缩放 / 不降倍率" +
            " · 倍率 " +
            opts.multiplier +
            "x · " +
            opts.precision +
            (opts.maxLongSide > 0 ? " · 预缩放长边 " + opts.maxLongSide : "") +
            (ramPlan.meta
              ? " · 源 " +
                ramPlan.meta.width +
                "x" +
                ramPlan.meta.height +
                " · " +
                ramPlan.frames +
                " 帧 · " +
                ramPlan.meta.duration +
                "s"
              : ""),
        );
      }
    }
    appendConsole(
      "[post] " + (opts.engine === "stream" ? "流式档" : "24G 安全档") + " opts=" + JSON.stringify(opts),
    );

    /* 提交前显存已在本单开头对齐过（见 prepareModelSlot）；这里只补一次取消检查 */
    if (activeGenerate && activeGenerate.abort) throw new Error("cancelled");

    let outPath = "";
    let meta = null;
    let lastErr = null;
    /* 调用方没给 outputDir → 兜底复进应用托管目录（画布资产目录 / 数据目录 asset-tmp）：
       下面三条出片链（流式超分 / 流式补帧 / 图链）共用这个落点；显式传了 outputDir 的
       调用方走原路，一行不动（managedWarn 只在兜底分支非空）。 */
    const askedOutputDir = String(req.outputDir || "").trim();
    const managedOut = askedOutputDir ? null : resolveManagedOutDir(req.canvasWorkflowId, "outputDir");
    const exportDir = askedOutputDir || managedOut.dir;
    const managedWarn = managedOut ? managedOut.warn : "";
    if (managedWarn) appendConsole("[post] warn " + managedWarn);

    /* ── 流式超分：不吃 ComfyUI 图，直接由 venv python 逐帧出片（内存与时长无关） ── */
    if (kind === "upscale" && opts.engine === "stream") {
      const streamPy = streamVenvPython(comfy);
      const streamScript = streamUpscaleScriptPath();
      const exportDirEarly = exportDir;
      const preferredEarly = ensureVideoExt(
        String(req.filename || "").trim() ||
          (managedWarn ? managedOutBaseName(nodeId, "h3") : "post_" + kind + "_" + Date.now()),
      );
      const dst = exportDirEarly
        ? uniqueFileInDir(exportDirEarly, preferredEarly, ".mp4").path
        : uniqueFileInDir(join(comfy, "output", "post"), preferredEarly, ".mp4").path;
      const streamModelPath = join(comfy, "models", "upscale_models", opts.model);
      const runOnce = () =>
        runStreamUpscaleJob({
          py: streamPy,
          script: streamScript,
          nodeId,
          sourcePath,
          outPath: dst,
          modelPath: streamModelPath,
          scale: opts.scale,
          targetLongSide: opts.targetLongSide,
          tile: opts.tile,
          batchSize: opts.batchSize,
          overlap: opts.overlap,
          precision: opts.precision,
          crf: POST_STREAM_DEFAULT_CRF,
          preset: POST_STREAM_DEFAULT_PRESET,
          fps: Number(req.fps) || 0,
        });
      let fallbackWhy = "";
      if (!fs.existsSync(streamModelPath)) {
        /* 权重文件不在（resolveUpscaleModelForComfy 拿不到清单时会原样透传）：不白起子进程 */
        fallbackWhy = "超分权重文件不存在：" + streamModelPath;
      }
      for (let attempt = 0; attempt < 2 && !outPath && !fallbackWhy; attempt++) {
        try {
          const r = await runOnce();
          outPath = r.path;
          appendConsole(
            "[post] 流式超分完成 " +
              r.path +
              " · " +
              r.frames +
              " 帧 · 耗时 " +
              r.seconds +
              "s · 峰值内存 " +
              gb1((r.peakRamMb || 0) / 1024) +
              "G" +
              (r.peakVramMb ? " · 峰值显存 " + gb1(r.peakVramMb / 1024) + "G" : ""),
          );
        } catch (e) {
          if (
            (e && e.streamCancelled) ||
            String((e && e.message) || "") === "cancelled" ||
            (activeGenerate && activeGenerate.abort)
          ) {
            throw e;
          }
          lastErr = e;
          if (attempt === 0 && e && e.oom) {
            /* OOM 降档：保持 fp16，降为单帧并缩小分块，重试一次 */
            appendConsole(
              "[post] 流式超分 OOM → 降一档重试（降为单帧 + 缩小分块，保持 fp16）：" +
                String(e.detail || e.message).slice(0, 300),
            );
            opts = downgradePostOptions(kind, opts);
            appendConsole("[post] 降档 opts=" + JSON.stringify(opts));
            continue;
          }
          fallbackWhy = String(e.detail || e.message).slice(0, 400);
        }
      }
      if (!outPath) {
        /* 非 OOM 的流式失败（异常 / 非 0 退出）：按原样回退旧图链，并写明原因。
           缺 python 模块（典型：No module named 'cv2'）要额外给出「怎么修」——回退图链能用，
           但用户会以为流式已经生效，所以这里把缺的模块名与「重跑安装」一并写进同一条日志。 */
        opts = Object.assign({}, opts, { engine: "graph" });
        const whyText = String(
          fallbackWhy || String((lastErr && (lastErr.detail || lastErr.message)) || "unknown").slice(0, 400),
        );
        /* 模块名可能带引号（No module named 'cv2'），用 [^A-Za-z0-9_.]* 跳过去：别在正则里写
           引号字符类 —— 源码级冒烟（test/smoke-video-post.js 的 fnBody）用朴素括号 / 引号扫描
           切函数体，单个引号会让它把后面整段代码当成字符串。 */
        const missMod = /No module named[^A-Za-z0-9_.]*([A-Za-z0-9_.]+)/.exec(whyText);
        const missHint = missMod
          ? "；缺 python 模块 " +
            missMod[1] +
            "（ComfyUI venv）：重跑一次安装即可补齐" +
            (missMod[1] === "cv2" ? "（脚本已带 torch 缩放兜底，仍报这个错说明 post 脚本还是旧版，更新插件资源后重试）" : "")
          : "";
        appendConsole("[post] 流式超分未出片（" + whyText.slice(0, 400) + "）→ 已回退图路径" + missHint);
        try {
          if (fs.existsSync(dst)) fs.rmSync(dst, { force: true });
        } catch {}
      }
    }

    /* ── 流式补帧：不吃 ComfyUI 图，直接由 venv python 逐对插帧出片（内存与时长无关） ── */
    if (kind === "interp" && opts.engine === "stream") {
      const streamPy = streamVenvPython(comfy);
      const streamScript = streamInterpScriptPath();
      const weightsPath = streamInterpWeightsPath(comfy);
      const exportDirEarly = exportDir;
      const preferredEarly = ensureVideoExt(
        String(req.filename || "").trim() ||
          (managedWarn ? managedOutBaseName(nodeId, "h3") : "post_" + kind + "_" + Date.now()),
      );
      const dst = exportDirEarly
        ? uniqueFileInDir(exportDirEarly, preferredEarly, ".mp4").path
        : uniqueFileInDir(join(comfy, "output", "post"), preferredEarly, ".mp4").path;
      /* 输出帧率：一律交脚本按「容器真帧率 × 倍数」自己算（PyAV 读源文件的 average_rate）。
       * 绝不把界面探测的 req.fps 传过去：那个值来自 <video> 屏幕数帧，实测会把 24fps 量成
       * 12~14，按它封装等于帧数翻倍、帧率没翻倍 → 视频长度翻倍且播放变慢。 */
      const srcContainerFps = containerVideoFps(sourcePath);
      if (Number(req.fps) > 0 && srcContainerFps > 0 && Math.abs(Number(req.fps) - srcContainerFps) > 0.5) {
        appendConsole(
          "[post] 忽略界面探测帧率 " + Number(req.fps) + "（容器真值 " + srcContainerFps +
            "）→ 输出帧率按容器帧率 × " + opts.multiplier + "x",
        );
      }
      const runOnce = () =>
        runStreamInterpJob({
          py: streamPy,
          script: streamScript,
          nodeId,
          sourcePath,
          outPath: dst,
          modelPath: weightsPath,
          comfyRoot: comfy,
          multiplier: opts.multiplier,
          maxLongSide: opts.maxLongSide,
          scaleFactor: opts.scaleFactor,
          precision: opts.precision,
          clearCacheEvery: opts.clearCacheEvery,
          crf: POST_STREAM_DEFAULT_CRF,
          preset: POST_STREAM_DEFAULT_PRESET,
          /* fps 不传：由脚本按源容器帧率 × 倍率封装（见上面的注释） */
        });
      let fallbackWhy = "";
      for (let attempt = 0; attempt < 2 && !outPath && !fallbackWhy; attempt++) {
        try {
          const r = await runOnce();
          outPath = r.path;
          appendConsole(
            "[post] 流式补帧完成 " +
              r.path +
              " · " +
              r.frames +
              " 帧 · 耗时 " +
              r.seconds +
              "s · 峰值内存 " +
              gb1((r.peakRamMb || 0) / 1024) +
              "G" +
              (r.peakVramMb ? " · 峰值显存 " + gb1(r.peakVramMb / 1024) + "G" : ""),
          );
        } catch (e) {
          if (
            (e && e.streamCancelled) ||
            String((e && e.message) || "") === "cancelled" ||
            (activeGenerate && activeGenerate.abort)
          ) {
            throw e;
          }
          lastErr = e;
          if (attempt === 0 && e && e.oom) {
            /* OOM 降档：流式补帧档保持 fp16，显式给过 maxLongSide 时缩小一档，倍率不动，重试一次 */
            appendConsole(
              "[post] 流式补帧 OOM → 降一档重试（保持 fp16 并缩小预缩放长边）：" +
                String(e.detail || e.message).slice(0, 300),
            );
            opts = downgradePostOptions(kind, opts);
            appendConsole("[post] 降档 opts=" + JSON.stringify(opts));
            continue;
          }
          fallbackWhy = String(e.detail || e.message).slice(0, 400);
        }
      }
      if (!outPath) {
        /* 非 OOM 的流式失败（异常 / 非 0 退出）：按原样回退旧图链，并写明原因 */
        opts = Object.assign({}, opts, { engine: "graph" });
        appendConsole(
          "[post] 流式补帧未出片（" +
            (fallbackWhy || String((lastErr && (lastErr.detail || lastErr.message)) || "unknown").slice(0, 400)) +
            "）→ 已回退图路径",
        );
        try {
          if (fs.existsSync(dst)) fs.rmSync(dst, { force: true });
        } catch {}
      }
    }
    /* ── ComfyUI 图路径（补帧 / 流式缺件 / 流式失败后的兜底）：原链一字未改 ── */
    if (!outPath) {
      /* LoadVideo 只解析 ComfyUI/input 目录内的文件名：源视频先登记进 input */
      const videoPath = await uploadFileToComfy(port, sourcePath, "video");
      appendConsole("[post] source → input/" + videoPath);
      /* 补帧的 CreateVideo 帧率同样只认容器真值（界面探测值会把 24fps 量成 12~14，
       * 照它封装会让成片长度翻倍、变慢）；容器读不到才退回 req.fps。 */
      const graphSrcFps =
        kind === "interp" ? containerVideoFps(sourcePath) || Number(req.fps) || 24 : Number(req.fps) || 24;
      for (let attempt = 0; attempt < 2; attempt++) {
        const graph = buildPostWorkflow({
          kind,
          videoPath,
          fps: graphSrcFps,
          bitDepth: Number(req.bitDepth) || 8,
          videoFormat: req.videoFormat || "auto",
          videoCodec: req.videoCodec || "auto",
          filenamePrefix: String(req.filenamePrefix || "").trim(),
          width: sourceWidth,
          height: sourceHeight,
          upscale: kind === "upscale" ? opts : undefined,
          interp: kind === "interp" ? opts : undefined,
        });
        try {
          meta = await submitAndWaitComfy(port, crypto.randomUUID(), graph, nodeId, "post", {
            phase: "post",
            /* 产物节点 = 图里的 SaveVideo：history 里优先认它（见 pickJobVideoMeta） */
            preferredNodeId: findVideoOutputNodeId(graph),
            forceFresh: req.forceFresh === true,
          });
          lastErr = null;
          break;
        } catch (e) {
          if (String((e && e.message) || "") === "cancelled" || (activeGenerate && activeGenerate.abort)) {
            throw e;
          }
          lastErr = e;
          if (attempt === 0 && isPostOomError(e)) {
            appendConsole(
              "[post] OOM → 降一档重试：" +
                String((e && (e.detail || e.message)) || e).slice(0, 300),
            );
            opts = downgradePostOptions(kind, opts);
            appendConsole("[post] 降档 opts=" + JSON.stringify(opts));
            await comfyFreeModels(port);
            continue;
          }
          throw e;
        }
      }
      if (!meta) throw lastErr || new Error("post_failed");

      outPath = comfyOutputPath(comfy, meta.filename, meta.subfolder || "");
      /* 图链出片：落点 = 调用方给的 outputDir，或上面的托管兜底 exportDir（此时真的复制进去） */
      {
        const preferred =
          String(req.filename || "").trim() ||
          (managedWarn
            ? managedOutBaseName(nodeId, "h3") + (path.extname(meta.filename) || ".mp4")
            : meta.filename);
        outPath = await copyOutputToDir(
          comfy,
          meta.filename,
          meta.subfolder || "",
          exportDir,
          preferred,
        );
      }
    }

    if (activeGenerate && activeGenerate.abort) throw new Error("cancelled");
    if (!outPath || !fs.existsSync(outPath)) {
      throw new Error("output_file_missing: " + (outPath || ""));
    }
    let sz = 0;
    try {
      sz = fs.statSync(outPath).size || 0;
    } catch {}
    if (sz < 64) throw new Error("output_file_empty_or_too_small: " + outPath);

    clearLock();
    activeGenerate = null;
    emitProgress({ phase: "post", nodeId, message: label + "完成", pct: 100, done: true });
    appendConsole("[post] ok kind=" + kind + " path=" + outPath + " bytes=" + sz);
    appendConsole(
      "[post] " +
        (kind === "upscale"
          ? "倍率 x" +
            normalizeUpscaleScale(opts.scale) +
            " · 模型 " +
            opts.model +
            " · 输出长边=" +
            (sourceWidth > 0 && sourceHeight > 0
              ? upscaleOutputLongSide(
                  opts.targetLongSide,
                  Math.max(sourceWidth, sourceHeight),
                  opts.scale,
                )
              : opts.targetLongSide)
          : "倍率 " + opts.multiplier + "x") +
        (Array.isArray(opts.preDims) ? " · 超分前源帧 " + opts.preDims.join("x") : "") +
        (ramFrames > 0
          ? " · " +
            ramFrames +
            " 帧" +
            (opts.engine === "stream"
              ? kind === "interp"
                ? "（流式：常驻内存只与相邻两帧有关，与时长无关）"
                : "（流式：常驻内存只与一个 tile 有关，与时长无关）"
              : " · 峰值内存估算 " +
                planGbText(estimatePostPeakRamGb(sourceWidth, sourceHeight, opts, ramFrames)))
          : "") +
        (opts.engine === "stream"
          ? kind === "interp"
            ? " · 逐帧流式补帧 · " +
              opts.precision +
              (opts.maxLongSide > 0 ? " · 预缩放长边 " + opts.maxLongSide : "")
            : " · 逐帧流式 tile=" + opts.tile + " · " + opts.precision
          : "（超分链逐帧过 GPU，占用在 RAM 不在显存）"),
    );
    appendPostRamReport(memWatch, true);
    memWatch = null;
    jobOk = true;
    return {
      ok: true,
      path: outPath,
      message: "Saved: " + outPath,
      bytes: sz,
      warnings: managedWarn ? [managedWarn] : [],
    };
  } catch (e) {
    const err = String((e && (e.detail || e.message)) || e);
    const wasCancelled = !!(activeGenerate && activeGenerate.abort) || isCancelLikeErr(err);
    clearLock();
    activeGenerate = null;
    if (wasCancelled) {
      appendConsole("[post] cancelled: " + err);
      emitProgress({ phase: "post", nodeId, message: "已取消", cancelled: true, pct: 0 });
      appendPostRamReport(memWatch, false);
      memWatch = null;
      return { ok: false, error: "cancelled", cancelled: true, message: "已取消" };
    }
    appendConsole("[post] error: " + err);
    emitProgress({ phase: "post", nodeId, message: err, error: true, pct: 0 });
    if (!silentUi) {
      reportErr(err, err, {
        phase: "post",
        nodeId,
        workflowId: String(req.canvasWorkflowId || ""),
        nodeKind: "video_upscale/video_interp",
      });
    }
    appendPostRamReport(memWatch, false);
    memWatch = null;
    return { ok: false, error: err, message: err };
  } finally {
    if (memWatch) appendPostRamReport(memWatch, false);
    /* 收尾段整段封顶（见 POST_TAIL_TIMEOUT_MS 头部）：产物已落盘、锁已放掉，
       这里只是打扫 —— 绝不让它把回执（进而把画布节点与整条媒体串行链）拖死。 */
    const tail = (async () => {
      /* 服务常驻：同一套后处理权重连跑就保持常驻（不卸载 / 不重载），换权重 / 失败才释放
         —— 口径见 prepareModelSlot / finishModelUse 头部。 */
      try {
        const cfg = loadConfig();
        const freePort = Number(cfg.port) || DEFAULT_PORT;
        if (warmSlot.seq !== warmSeq0) await finishModelUse(freePort, jobOk, label);
        appendConsole("[post] 显存处理完毕");
        /* 内存护栏：/free 只卸模型、不清 glibc arena —— 刚这一单积下的帧张量缓存未必还回系统。
         * 这里量一次「任务之后还剩多少」，与任务开始时那次比较：
         * 服务守住超过一半内存 / 本机已低于硬闸 → 把后端回收掉（后台等空闲再重启，不阻塞本次回执）。
         * 判据只认后端自己报的 fact（同口径），量不到就一条都不动。 */
        if (!isSandbox && cfg.optRebuildOnRamHigh !== false && ramBeforeFreeGb != null) {
          ramAfterFreeGb = (await probeComfyRamStats(freePort, { reuse: false })).free;
          if (ramAfterFreeGb != null) {
            const v = ramRailVerdict(ramBeforeFreeGb, ramAfterFreeGb, ramTotalGb);
            appendConsole(
              "[mem] 这一单结束后：可用 " +
                (v.afterGb == null ? "?" : v.afterGb + "G") +
                " / 共 " +
                (v.totalGb == null ? "?" : v.totalGb + "G") +
                " · 服务这一单守住约 " +
                (v.keptGb == null ? "?" : v.keptGb + "G") +
                (v.keptPct == null ? "" : "（" + v.keptPct + "% 内存）") +
                (v.recycle ? " → 触发回收" : " → 未触发回收"),
            );
            if (v.recycle) {
              await recycleBackendForRam(
                "超分 / 补帧后服务守住 " +
                  (v.keptGb == null ? "?" : v.keptGb + "G") +
                  "（可用只剩 " +
                  (v.afterGb == null ? "?" : v.afterGb + "G") +
                  "），重启后端把内存还给系统",
              );
            }
          }
        }
      } catch (e) {
        appendConsole("[post] free warn: " + String((e && e.message) || e));
      }
    })();
    await raceSoftTimeout(tail, POST_TAIL_TIMEOUT_MS, kind + " 收尾（释放权重 / 量显存 / 回收后端）");
    if (hasSandboxProgress) sandboxProgressHook = null;
  }
}

function uploadFileToComfy(port, filePath, kind) {
  return new Promise((resolve, reject) => {
    const name = path.basename(filePath);
    const data = fs.readFileSync(filePath);
    const boundary = "----H3Boundary" + crypto.randomBytes(8).toString("hex");
    const fieldName = kind === "audio" ? "image" : "image"; // Comfy upload endpoint uses image field
    const preamble = Buffer.from(
      `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="${fieldName}"; filename="${name}"\r\n` +
        `Content-Type: application/octet-stream\r\n\r\n`,
    );
    const mid = Buffer.from(
      `\r\n--${boundary}\r\nContent-Disposition: form-data; name="overwrite"\r\n\r\ntrue` +
        `\r\n--${boundary}\r\nContent-Disposition: form-data; name="type"\r\n\r\ninput\r\n` +
        `--${boundary}--\r\n`,
    );
    const body = Buffer.concat([preamble, data, mid]);
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: "/upload/image",
        method: "POST",
        headers: {
          "Content-Type": `multipart/form-data; boundary=${boundary}`,
          "Content-Length": body.length,
        },
        timeout: 120000,
      },
      (res) => {
        let buf = "";
        res.on("data", (c) => (buf += c));
        res.on("end", () => {
          try {
            const j = JSON.parse(buf);
            resolve(j.name || j.filename || name);
          } catch (e) {
            reject(new Error("upload_parse: " + buf.slice(0, 200)));
          }
        });
      },
    );
    req.on("error", reject);
    req.on("timeout", () => {
      req.destroy();
      reject(new Error("upload_timeout"));
    });
    req.write(body);
    req.end();
  });
}

async function copyOutputToDir(comfy, filename, subfolder, exportDir, preferredName) {
  mk(exportDir);
  /* 后端回报的 subfolder 与实际落点可能不一致（自建工作流的 filename_prefix 层级最常见），
   *  先按实际位置找，别一上来就 output_missing。 */
  const src = comfyOutputPath(comfy, filename, subfolder);
  if (!fs.existsSync(src))
    throw new Error(
      "output_missing: " +
        src +
        "（后端回报的产物是 output/" +
        (subfolder ? subfolder + "/" : "") +
        filename +
        "，但该文件不存在——请到 ComfyUI 输出目录确认产物是否真的生成）",
    );
  let destName = preferredName || path.basename(filename);
  if (!JOB_VIDEO_EXT_RE.test(destName)) {
    const srcExt = path.extname(filename) || ".mp4";
    destName += srcExt;
  }
  const uniq = uniqueFileInDir(exportDir, destName, path.extname(destName) || ".mp4");
  fs.copyFileSync(src, uniq.path);
  if (uniq.renamed) {
    appendConsole("[job] target existed → saved as " + uniq.filename);
  }
  return uniq.path;
}

/* ── 产物 take 编号：目标文件已存在时固定用 #1、#2 … 标「第几个 take」 ──
 *  旧版本固定贴 _1，且渲染层把改名后的路径写回节点，于是同一路径反复跑会叠成 foo_1_1_1。
 *  这里统一：先剥掉末尾的 take 标记（#N 认号，_N / _0N 当旧标记剥掉），
 *  再从「上一个号 + 1」起找第一个空号 —— 号只增不减，绝不叠加后缀。 */
function takeStemParts(stem) {
  let base = String(stem || "");
  let from = 0;
  for (let k = 0; k < 8; k++) {
    const hash = base.match(/#(\d+)$/);
    if (hash) {
      const n = Number(hash[1]);
      if (!from && n > 0) from = n;
      base = base.slice(0, -hash[0].length);
      continue;
    }
    const legacy = base.match(/_0*[1-9]\d{0,2}$/);
    if (legacy) {
      base = base.slice(0, -legacy[0].length);
      continue;
    }
    break;
  }
  return { base: base || String(stem || ""), from };
}

function uniqueFileInDir(dir, preferredName, defaultExt) {
  mk(dir);
  let name = String(preferredName || "").trim() || "out" + (defaultExt || "");
  const extMatch = name.match(/(\.[a-z0-9]+)$/i);
  const ext = (extMatch && extMatch[1]) || defaultExt || "";
  const stem = ext ? name.slice(0, -ext.length) : name;
  const baseStem = stem || "out";
  if (!extMatch && ext) name = baseStem + ext;
  let dest = join(dir, name);
  if (!fs.existsSync(dest)) return { path: dest, filename: name, renamed: false };
  const tk = takeStemParts(baseStem);
  const head = tk.base || baseStem;
  for (let i = tk.from + 1; i < tk.from + 10000; i++) {
    const fn = head + "#" + i + ext;
    dest = join(dir, fn);
    if (!fs.existsSync(dest)) return { path: dest, filename: fn, renamed: true };
  }
  throw new Error("unique_filename_exhausted");
}

function isSageDisabledMode(mode) {
  return /^(disabled|off|none|false|0)?$/i.test(String(mode == null ? "disabled" : mode).trim());
}

/* ── Sage Attention（注意力加速）自检与补装 ────────────────────────────────
 * 为什么判据不是 `import sageattention` 一条就够（原来只判这一条）：
 *   · sageattention 的 core 在 **import 期**就 `from .triton.… import …` 拉 Triton kernel；
 *     Windows 上 PyPI 没有 `triton`（Linux-only），只装 sageattention 不装 triton-windows
 *     一样 import 失败 —— 两个包必须成对。
 *   · sm89（4090）走的是预编译 CUDA 内核 `_qattn_sm89`；架构不在内核白名单里等于没加速。
 *   · 判错的代价很大：工作流里挂了 PathchSageAttentionKJ 而包实际不可用时，ComfyUI 在
 *     /prompt 校验阶段就炸（invalid prompt: prompt_outputs_failed_validation），整次生成白跑。
 * 所以一次 python 探测同时报出 py / torch / cuda / sm / triton / sage 六项事实，
 * 结果缓存 10 分钟（import torch 要几秒，状态刷新每 4 秒一次，绝不能每次都探）。 */
const SAGE_PROBE_TTL_MS = 10 * 60 * 1000;
const SAGE_SUPPORTED_SM = ["sm75", "sm80", "sm86", "sm87", "sm89", "sm90", "sm100", "sm120", "sm121"];
const SAGE_RELEASE_API = "https://api.github.com/repos/woct0rdho/SageAttention/releases?per_page=30";
const SAGE_RELEASE_PAGE = "https://github.com/woct0rdho/SageAttention/releases";
/** 文件名事实：sageattention-2.2.0+cu130torch2.9.1.post6-cp310-abi3-win_amd64.whl
 *  （cuNNN = CUDA 13 与 12 不通用；abi3 = Python 稳定 ABI，cpX-abi3 支持 python >= X） */
const SAGE_WHEEL_RE =
  /^sageattention-(\d+\.\d+(?:\.\d+)?)\+cu(\d+)torch(\d+)\.(\d+)(?:\.(\d+))?(andhigher)?(?:\.post(\d+))?-(cp\d+)-(abi3|cp\d+)-win_amd64\.whl$/;
/** triton 与 torch 的配套（torch 自带哪个 triton，Windows 就得装对应大版本的 triton-windows） */
const TORCH_TRITON = { "2.5": "3.1", "2.6": "3.2", "2.7": "3.3", "2.8": "3.4", "2.9": "3.5", "2.10": "3.6" };

const SAGE_PROBE_PY = [
  "import json, sys",
  "o = {'py': '%d.%d' % sys.version_info[:2], 'torch': '', 'cuda': '', 'sm': '', 'triton': '', 'sage': '', 'why': ''}",
  "ws = []",
  "try:",
  "    import torch",
  "    o['torch'] = str(torch.__version__)",
  "    o['cuda'] = str(torch.version.cuda or '')",
  "    if torch.cuda.is_available():",
  "        o['sm'] = 'sm%d%d' % torch.cuda.get_device_capability(0)",
  "except Exception as e:",
  "    ws.append('torch:' + type(e).__name__)",
  "try:",
  "    import triton",
  "    o['triton'] = str(getattr(triton, '__version__', '') or 'yes')",
  "except Exception as e:",
  "    ws.append('triton:' + type(e).__name__)",
  "try:",
  "    import sageattention",
  "    o['sage'] = str(getattr(sageattention, '__version__', ''))",
  "    if not o['sage'] or o['sage'] == 'unknown':",
  "        from importlib.metadata import version as _v",
  "        o['sage'] = str(_v('sageattention'))",
  "except Exception as e:",
  "    ws.append('sage:' + type(e).__name__)",
  "o['archOk'] = (not o['sm']) or (o['sm'] in " + JSON.stringify(SAGE_SUPPORTED_SM) + ")",
  "if not o['archOk']:",
  "    ws.append('arch:' + o['sm'])",
  "o['why'] = ','.join(ws)",
  "o['ok'] = bool(o['triton'] and o['sage'] and o['archOk'])",
  "print(json.dumps(o))",
].join("\n");

/** 小尺寸真跑一次 kernel：能 import 不等于能算（缺对应架构的 .pyd 时是调用期才炸）。
 *  kind 区分两种失败：「launch」= 编译器进程（ptxas）自己没起来 —— 进程启动期的瞬时故障，
 *  与 Sage 装没装好无关；「calc」= 真的算不了（缺 .pyd / 非 finite / 无 GPU）。 */
const SAGE_SMOKE_PY = [
  "import json",
  "r = {'ok': False, 'why': '', 'kind': ''}",
  "try:",
  "    import torch",
  "    from sageattention import sageattn",
  "    if not torch.cuda.is_available():",
  "        r = {'ok': False, 'why': 'no_gpu', 'kind': 'nogpu'}",
  "    else:",
  "        q = torch.randn(1, 2, 128, 64, device='cuda', dtype=torch.float16)",
  "        o = sageattn(q, q, q, tensor_layout='NHD')",
  "        torch.cuda.synchronize()",
  "        fin = bool(torch.isfinite(o.float()).all().item())",
  "        r = {'ok': fin, 'why': '' if fin else 'nonfinite', 'kind': '' if fin else 'calc'}",
  "except Exception as e:",
  "    msg = type(e).__name__ + ': ' + str(e)[:180]",
  "    low = msg.lower()",
  "    kind = 'calc'",
  "    if 'ptxas' in low and ('--version' in low or 'returned non-zero exit' in low):",
  "        kind = 'launch'",
  "    r = {'ok': False, 'why': msg, 'kind': kind}",
  "print(json.dumps(r))",
].join("\n");

function vparts(s) {
  const m = String(s || "").match(/(\d+)\.(\d+)(?:\.(\d+))?/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3] || 0)] : [];
}
function vcmp(a, b) {
  a = a || [];
  b = b || [];
  for (let i = 0; i < 3; i++) {
    const d = (a[i] || 0) - (b[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

/** 从 GitHub release 资产里挑「与本 venv 配套」的那枚 wheel：
 *  CUDA 大版本必须一致，Python 走 abi3 下限 / 精确 tag，torch 精确同 minor 优先于 andhigher。 */
function pickSageWheel(releases, want) {
  const w = want || {};
  const wt = w.torch && w.torch.length ? w.torch : [];
  const out = [];
  for (const rel of Array.isArray(releases) ? releases : []) {
    for (const a of (rel && Array.isArray(rel.assets) ? rel.assets : [])) {
      const file = String((a && a.name) || "");
      const m = SAGE_WHEEL_RE.exec(file);
      if (!m) continue;
      const abi3 = m[9] === "abi3";
      /* "cp310" → minor 10，"cp39" → minor 9：Python 版本 tag 是 cp + 去点的版本号 */
      const cpMinor = Number(String(m[8]).slice(3));
      if (abi3 ? cpMinor > w.pyMinor : cpMinor !== w.pyMinor) continue;
      const cu = Number(m[2]);
      /* 轮子名里是三位数 CUDA（cu128 / cu130）→ 大版本 = 去掉末位 minor：130 → 13、128 → 12 */
      if (w.cudaMajor && Math.floor(cu / 10) !== w.cudaMajor) continue;
      const base = [Number(m[3]), Number(m[4]), Number(m[5] || 0)];
      const andHigher = !!m[6];
      let score;
      if (andHigher) {
        if (wt.length && vcmp(wt, base) < 0) continue;
        score = 1;
      } else {
        if (wt.length && (wt[0] !== base[0] || wt[1] !== base[1])) continue;
        score = 2;
      }
      out.push({
        file,
        url: String(a.browser_download_url || ""),
        pkgVer: m[1],
        cu: "cu" + cu,
        torchRaw: m[3] + "." + m[4] + (m[5] ? "." + m[5] : "") + (andHigher ? "andhigher" : ""),
        post: Number(m[7] || 0),
        abi3,
        score,
        release: String((rel && rel.tag_name) || ""),
      });
    }
  }
  out.sort((x, y) =>
    vcmp(vparts(y.pkgVer), vparts(x.pkgVer)) ||
    y.score - x.score ||
    y.post - x.post ||
    String(y.release).localeCompare(String(x.release)),
  );
  return out[0] || null;
}

function tritonWindowsSpec(torchParts) {
  const key = (torchParts && torchParts.length ? torchParts[0] + "." + torchParts[1] : "") || "";
  const t = TORCH_TRITON[key];
  return t ? "triton-windows==" + t + ".*" : "triton-windows";
}

let _sageProbe = null;
let _sageProbeRun = null;
let _sageProbeDir = "";

function invalidateSageProbe() {
  _sageProbe = null;
  _sageSmoke = null;
}
/** 缓存必须绑定安装目录：换目录 = 换 venv，旧目录「已装齐」的结论对新目录一律不成立。 */
function sageProbeFresh(dir) {
  return !!(_sageProbe && _sageProbeDir === String(dir || "") && Date.now() - _sageProbe.at < SAGE_PROBE_TTL_MS);
}
function parseSageProbe(out, code) {
  const lines = String(out || "").split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const L = lines[i].trim();
    if (!L.startsWith("{")) continue;
    try {
      const j = JSON.parse(L);
      return Object.assign({ probed: true, ok: false, why: "" }, j);
    } catch {}
  }
  return {
    probed: true,
    ok: false,
    why: "probe_failed(" + (code == null ? "?" : code) + "): " + String(out || "").slice(-160).replace(/\r?\n/g, " "),
  };
}
/** 跑一次真探测并写缓存（探完广播，管理窗自己刷新）。 */
async function runSageProbe(installDir) {
  const py = comfyVenvPython(installDir);
  let value;
  if (!py) value = { probed: true, ok: false, why: "no_venv" };
  else {
    const r = await runVenvPy(py, SAGE_PROBE_PY);
    value = parseSageProbe(r.out, r.code);
  }
  _sageProbe = { at: Date.now(), value };
  _sageProbeDir = String(installDir || "");
  broadcast("h3:sageChanged", value);
  return value;
}
/** 状态读的是缓存；过期就后台补一次，绝不把 4 秒一次的状态刷新堵在 python import 上。 */
function ensureSageProbe(installDir) {
  if (sageProbeFresh(installDir)) return Promise.resolve(_sageProbe.value);
  if (_sageProbeRun) return _sageProbeRun;
  _sageProbeRun = runSageProbe(installDir).finally(() => {
    _sageProbeRun = null;
  });
  return _sageProbeRun;
}
function readSageProbe(installDir) {
  if (!sageProbeFresh(installDir)) ensureSageProbe(installDir);
  return _sageProbe ? _sageProbe.value : { probed: false, ok: false, why: "checking" };
}

/* ── 后处理依赖体检（流式超分 / 补帧的 venv 依赖）──────────────────────────
 * 现场（2026-xx）：流式超分不出片，日志只有一行
 *   "stream_upscale_failed: ... No module named 'cv2'"
 * 然后宿主静默回退 ComfyUI 图链。根因不是显卡也不是权重，而是**安装漏了 opencv**：
 * ComfyUI 自带 requirements.txt 只有 numpy / av / kornia，h3-pack 的安装脚本也从没补过
 * opencv，而流式脚本缩帧时 import cv2 → 第一帧就炸。
 * 现在两边都堵住：脚本缺 cv2 也照跑（torch area 缩放），安装脚本显式装
 * opencv-python-headless；这里的探针只负责**把缺哪个模块说清楚**（出片前，而不是出片后）。
 * find_spec 不 import 模块（torch 要几秒），但结果照样缓存 10 分钟。 */
const POST_DEPS_PROBE_PY = [
  "import json",
  "import importlib.util as u",
  "o = {'cv2': '', 'av': '', 'numpy': '', 'kornia': '', 'torch': ''}",
  "for m in list(o):",
  "    try:",
  "        o[m] = 'yes' if u.find_spec(m) is not None else ''",
  "    except Exception:",
  "        o[m] = ''",
  "required = ['torch', 'av', 'numpy', 'kornia']",
  "o['missing'] = [m for m in required if not o[m]]",
  "o['cv2Missing'] = not o['cv2']",
  "o['ok'] = not o['missing']",
  "print(json.dumps(o))",
].join("\n");
const POST_DEPS_PROBE_TTL_MS = 10 * 60 * 1000;
let _postDepsProbe = null; /* { at, dir, value } */
let _postDepsRun = null;
let _postDepsWarned = ""; /* dir|missing 组合只往控制台喊一次，状态每 4 秒刷一次不能刷屏 */
function postDepsFresh(dir) {
  return !!(
    _postDepsProbe &&
    _postDepsProbe.dir === String(dir || "") &&
    Date.now() - _postDepsProbe.at < POST_DEPS_PROBE_TTL_MS
  );
}
function parsePostDepsProbe(out, code) {
  const lines = String(out || "").split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const L = lines[i].trim();
    if (!L.startsWith("{")) continue;
    try {
      return Object.assign({ probed: true, ok: false, missing: [], cv2Missing: false, why: "" }, JSON.parse(L));
    } catch {}
  }
  return {
    probed: true,
    ok: false,
    missing: [],
    cv2Missing: false,
    why: "probe_failed(" + (code == null ? "?" : code) + "): " + String(out || "").slice(-160).replace(/\r?\n/g, " "),
  };
}
async function runPostDepsProbe(installDir) {
  const py = comfyVenvPython(installDir);
  let value;
  if (!py) value = { probed: true, ok: false, missing: [], cv2Missing: false, why: "no_venv" };
  else {
    const r = await runVenvPy(py, POST_DEPS_PROBE_PY);
    value = parsePostDepsProbe(r.out, r.code);
  }
  _postDepsProbe = { at: Date.now(), dir: String(installDir || ""), value };
  return value;
}
function ensurePostDepsProbe(installDir) {
  if (postDepsFresh(installDir)) return Promise.resolve(_postDepsProbe.value);
  if (_postDepsRun) return _postDepsRun;
  _postDepsRun = runPostDepsProbe(installDir).finally(() => {
    _postDepsRun = null;
  });
  return _postDepsRun;
}
function readPostDepsProbe(installDir) {
  if (!postDepsFresh(installDir)) ensurePostDepsProbe(installDir);
  const v = _postDepsProbe && postDepsFresh(installDir) ? _postDepsProbe.value : null;
  const value = v || { probed: false, ok: false, missing: [], cv2Missing: false, why: "checking" };
  /* 缺件（必装 / 可选）只在第一次探到时往控制台喊一句，别把状态刷新变成刷屏 */
  const key = String(installDir || "") + "|" + (value.missing || []).join(",") + "|" + (value.cv2Missing ? "cv2" : "");
  if (value.probed && (value.missing || []).length && _postDepsWarned !== key) {
    _postDepsWarned = key;
    appendConsole(
      "[post][deps] ComfyUI venv 缺后处理依赖：" +
        value.missing.join(", ") +
        "（流式超分 / 补帧要它们）。重跑一次安装即可补齐。",
    );
  }
  return value;
}

/* ── kernel 试跑（生成前那一档，必须项）─────────────────────────────────
 * 「正确启动」不能只证明 import 成功：缺本机架构的 .pyd 时是**调用期**才炸，而工作流里挂了
 * PathchSageAttentionKJ 之后再炸，ComfyUI 会直接把 /prompt 打到 validation failed，白跑一轮。
 * 所以生成前真跑一次 sageattn 小张量并校验 finite。结果按 venv + 版本三件套缓存 10 分钟
 * （与 import 探测同一个 TTL），不会每次出片都多花几秒。 */
let _sageSmoke = null;
const SAGE_SMOKE_TTL_MS = 10 * 60 * 1000;
/** 编译器进程（ptxas）自己起不来 ≠ Sage 装坏了：0xC0000142 STATUS_DLL_INIT_FAILED 是进程
 *  启动期的瞬时故障（同时起的进程太多 / 内存吃紧 / 杀软拦截），过一会儿重试多半就好，
 *  重装 wheel 对它毫无作用。判据只认 ptxas 的 --version 调用失败，真编译错不算。 */
function isSageCompileLaunchFailure(why) {
  const s = String(why || "");
  return /ptxas/i.test(s) && /--version|returned non-zero exit|0xC0000142|3221225794/i.test(s);
}
async function ensureSageKernelSmoke(installDir, probe) {
  const py = comfyVenvPython(installDir);
  if (!py) return { ok: false, why: "no_venv" };
  const key = [String((probe && probe.sage) || ""), String((probe && probe.triton) || ""), String((probe && probe.sm) || "")].join("|");
  const ttl = _sageSmoke && _sageSmoke.ttl != null ? _sageSmoke.ttl : SAGE_SMOKE_TTL_MS;
  if (
    _sageSmoke &&
    _sageSmoke.dir === String(installDir || "") &&
    _sageSmoke.key === key &&
    Date.now() - _sageSmoke.at < ttl
  ) {
    return _sageSmoke;
  }
  /* 编译器进程起不来是瞬时的：当场重试一次，别让一次偶发把整个出片闸门关掉 */
  let j = { probed: true, ok: false, why: "unknown" };
  for (let i = 0; i < 2; i++) {
    const r = await runVenvPy(py, SAGE_SMOKE_PY);
    j = parseSageProbe(r.out, r.code);
    if (j.ok || !isSageCompileLaunchFailure(j.why)) break;
    if (i === 0) {
      appendConsole("[sage] kernel 试跑：编译器进程 ptxas 没起来（" + String(j.why || "").slice(0, 120) + "），1.5 秒后重试一次…");
      await new Promise((res) => setTimeout(res, 1500));
    }
  }
  const blip = !j.ok && isSageCompileLaunchFailure(j.why);
  _sageSmoke = {
    dir: String(installDir || ""),
    key,
    ok: !!j.ok,
    why: String(j.why || ""),
    at: Date.now(),
    /* 瞬时故障不缓存：下一次重试立刻重新验，而不是把 10 分钟的出片闸门钉在一个偶发上 */
    ttl: blip ? 0 : SAGE_SMOKE_TTL_MS,
  };
  if (!_sageSmoke.ok) appendConsole("[sage] kernel smoke failed: " + (_sageSmoke.why || "unknown"));
  else appendConsole("[sage] kernel smoke ok @ " + ((probe && probe.sm) || "?"));
  return _sageSmoke;
}

/** 缺包时给用户的口径：Sage 是必须项 —— 说清后果（后端不启动 / 不出片）与点哪儿能修好。
 *  why 由探测脚本按 torch / triton / sage / arch 逐项拼出来 —— 报准那一项，用户才知道补什么。 */
function sageMissingHint(probe) {
  const why = probe && probe.why ? String(probe.why) : "";
  if (/^arch:/.test(why)) return "（本机 GPU " + why.slice(5) + " 不在 Sage 支持列表，这一档优化跳过）";
  if (/no_venv/.test(why)) return "（venv 还没装好：先在插件卡片的安装窗里把后端装好）";
  if (/stale_python/.test(why))
    return "（解释器已失效：venv 的基座 Python 被删 / 搬走了，这个环境起不来 —— 在插件卡片的安装窗里重装可重建）";
  if (/^probe_failed/.test(why)) return "（自检没跑通：" + why.slice(0, 120) + "）";
  let need = "加速包";
  const miss = [];
  if (/triton/.test(why)) miss.push("triton-windows");
  if (/sage/.test(why)) miss.push("sageattention");
  if (miss.length) need = miss.join(" + ");
  else if (/torch/.test(why)) need = "torch 环境";
  return (
    "（缺 " +
    need +
    "）Windows 上需 triton-windows + 匹配本机 torch/CUDA 的 sageattention 预编译 wheel，" +
    "在 H3 插件窗点「Sage 加速」可一键补装"
  );
}

/* ── 豁免（唯一出口）─────────────────────────────────────────────────────
 * 口径（需求确认）：Sage 加速是 H3 的**必须项** —— 安装装不上就判安装失败、后端未就绪就
 * 拒绝启动、生成未就绪就阻断。撞上客观不可用（GPU 架构不在支持列表 / 本机 torch+CUDA 组合
 * 没发轮子 / 非 N 卡 / 离线）时，唯一出口是用户**显式**声明放弃：
 *   · 配置项 sageExempt { venv, sm }：写进 H3 的 config.json；
 *   · 环境变量 MT_H3_SAGE_EXEMPT=1：临时（本次运行）生效，安装脚本 install.ps1 同样认它。
 * 生效范围绑定环境：venv 路径不同 → 失效（换目录重装即重新变严）；记录的 sm 与实测不同 →
 * 失效（换显卡）。不放界面按钮：这是一条「我知道后果」的声明，不是顺手一点的开关。
 * 另：画布节点显式关掉 Sage（optSageAttn=false / sageMode=disabled）也按「已豁免」处理，
 * 但每条都留 warning，绝不静默。 */
function sageEnvExemptOn() {
  return /^(1|true|yes|on)$/i.test(String(process.env.MT_H3_SAGE_EXEMPT || "").trim());
}
/** 读配置里的豁免记录，并核对它与当前 venv 是否还是同一套环境：{ active, source, reason } */
function sageExemptState(installDir, probe) {
  if (sageEnvExemptOn()) return { active: true, source: "env", reason: "环境变量 MT_H3_SAGE_EXEMPT" };
  const cfg = loadConfig();
  const rec = cfg && cfg.sageExempt;
  if (!rec) return { active: false, source: "", reason: "" };
  if (rec === true) return { active: true, source: "config", reason: "配置项 sageExempt" };
  if (typeof rec !== "object") return { active: false, source: "", reason: "配置项 sageExempt 格式不对" };
  const wantVenv = String(rec.venv || "").trim();
  const curVenv = String(comfyVenvPython(installDir) || "");
  if (wantVenv && curVenv && path.resolve(wantVenv) !== path.resolve(curVenv)) {
    return { active: false, source: "", reason: "豁免绑定的 venv 已不是当前 venv（换环境自动失效）" };
  }
  const wantSm = String(rec.sm || "").trim().toLowerCase();
  const curSm = String((probe && probe.sm) || "").trim().toLowerCase();
  if (wantSm && curSm && wantSm !== curSm) {
    return { active: false, source: "", reason: "豁免绑定的是 " + wantSm + "，本机现在是 " + curSm + "（换卡自动失效）" };
  }
  return { active: true, source: "config", reason: "配置项 sageExempt" };
}
/** 错误正文里贴给用户的豁免片段：照抄进 config.json 就能声明放弃（含当前 venv / sm 事实）。 */
function sageExemptSnippet(installDir, probe) {
  const venv = String(comfyVenvPython(installDir) || join(String(installDir || ""), "ComfyUI", "venv", "Scripts", "python.exe"));
  const sm = String((probe && probe.sm) || "").trim();
  return (
    "若本机确实不支持 Sage（老卡 / 非 N 卡 / 该 torch 组合没发轮子），可显式豁免：" +
    "在 " + configPath() + " 顶层加 \"sageExempt\": {\"venv\": " + JSON.stringify(venv) +
    (sm ? ", \"sm\": " + JSON.stringify(sm) : "") +
    "}，或设环境变量 MT_H3_SAGE_EXEMPT=1（临时，本次运行有效）。"
  );
}

/** 生成前的 Sage 闸门（必须项）。返回 { ok, mode, code, message, exempted, warn }：
 *  · 画布显式关闭 = 用户已知后果的放弃 → 视为已豁免，放行但带 warn；
 *  · import 未就绪 / kernel 试跑失败且未豁免 → ok:false（调用方当场报错，不提交给 ComfyUI）。 */
async function resolveSageGateForGenerate(requested, installDir, optSageAttn) {
  const mode = String(requested == null || requested === "" ? "auto" : requested).trim() || "auto";
  if (optSageAttn === false || isSageDisabledMode(mode)) {
    return {
      ok: true,
      mode: "disabled",
      exempted: true,
      warn:
        "画布节点已关闭 Sage 加速（optSageAttn=false / sageMode=disabled）：按「已豁免」处理，" +
        "本次不带 PathchSageAttentionKJ，出片会慢约 1.5-2×",
    };
  }
  const py = comfyVenvPython(installDir);
  if (!py) {
    return {
      ok: false,
      mode: "disabled",
      code: "sage_required",
      message: "Sage 加速未就绪（必须项）：ComfyUI 的 venv 不存在。先点「安装」把后端装好（安装流程会把 Sage 一起装上）。",
    };
  }
  const probe = await ensureSageProbe(installDir);
  const exempt = sageExemptState(installDir, probe);
  if (!probe || !probe.ok) {
    const why = (probe && probe.why) || "probe_failed";
    if (!exempt.active) {
      return {
        ok: false,
        mode: "disabled",
        code: "sage_required",
        message:
          "Sage 加速未就绪（必须项，缺它不出片）：" + why + "。" +
          sageMissingHint(probe) + "。" + sageExemptSnippet(installDir, probe),
      };
    }
    return {
      ok: true,
      mode,
      exempted: true,
      warn:
        "Sage 加速未就绪但已豁免（" + exempt.reason + "）：本机按无 Sage 出片，慢约 1.5-2×。" +
        sageMissingHint(probe),
    };
  }
  const smoke = await ensureSageKernelSmoke(installDir, probe);
  if (!smoke.ok) {
    const why = "kernel 试跑失败：" + (smoke.why || "unknown");
    /* 编译器进程起不来是环境 / 资源层面的瞬时故障：不是 Sage 装坏了，重装也修不好，
       所以给「等一会儿重试」的口径，不挂那颗没用的「立即补装」。 */
    if (isSageCompileLaunchFailure(smoke.why)) {
      const blipMsg =
        "Sage 加速这次没能验过（必须项）：编译器进程 ptxas 起不来（" + String(smoke.why || "").slice(0, 160) + "）。" +
        "这是进程启动期的瞬时故障（同时起的进程太多 / 内存吃紧 / 杀软拦截 DLL），不是 Sage 装坏了 —— " +
        "等当前任务收尾、内存松开后直接重试即可，不用重装。已当场重试过一次仍如此时才需要看本机内存与安全软件。";
      if (!exempt.active) return { ok: false, mode: "disabled", code: "sage_compile_transient", message: blipMsg };
      return { ok: true, mode, exempted: true, warn: blipMsg + "（已豁免：" + exempt.reason + "，本机按无 Sage 出片）" };
    }
    if (!exempt.active) {
      return {
        ok: false,
        mode: "disabled",
        code: "sage_kernel_failed",
        message:
          "Sage 加速不可用（必须项）：" + why + "（能 import 不等于能算，多为缺本机架构的 .pyd）。" +
          "在 H3 插件窗点「Sage 加速」可重装/修复。" + sageExemptSnippet(installDir, probe),
      };
    }
    return {
      ok: true,
      mode,
      exempted: true,
      warn: "Sage 加速不可用但已豁免（" + exempt.reason + "）：" + why + "，本机按无 Sage 出片",
    };
  }
  return { ok: true, mode };
}

function runVenvPip(py, args, opts) {
  opts = opts || {};
  return new Promise((resolve) => {
    /* 国内源 + 用户覆盖（MT_H3_PIP_INDEX 优先，其次 MTNODE_PIP_INDEX）：见 ../cn-mirrors.js。
       **不加** `pip --isolated` —— 它忽略环境变量，机器级 pip.ini 里不可达的 extra-index
       （pypi.ngc.nvidia.com 那类）会照旧生效、每个包白等 5 次重试。 */
    const env = Object.assign(
      {},
      process.env,
      mirrors.installEnv(
        process.env.MT_H3_PIP_INDEX
          ? { PIP_INDEX_URL: process.env.MT_H3_PIP_INDEX, PIP_EXTRA_INDEX_URL: process.env.MT_H3_PIP_INDEX }
          : {},
      ),
      { PIP_DISABLE_PIP_VERSION_CHECK: "1" },
    );
    const full = ["-m", "pip", "install", ...args];
    appendConsole("$ venv pip install " + args.join(" "));
    /* 体检（backend-python.js 的真源）：坏解释器一 spawn 就弹 Python Launcher 消息框；补装前先拦 */
    const bad = pythonHealth(py);
    if (!bad.ok) return resolve({ code: 1, out: "stale_python: " + (bad.base || py) + " —— " + bad.message });
    /* silentEnv：pip 自己的构建子进程（ninja / cl.exe / python setup.py）也要静默 ——
       py 是 pythonw（无控制台），不挂垫片时它们每个都会新建一只终端窗 */
    const child = spawn(py, full, { windowsHide: true, env: silentEnv(opts.installDir, env) });
    let out = "";
    const onData = (d) => {
      const s = d.toString();
      out += s;
      for (const line of s.split(/\r?\n/)) {
        const t = line.trim();
        if (t) appendConsole("[pip] " + t);
      }
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("error", (e) => resolve({ code: 1, out: out + "\n" + String((e && e.message) || e) }));
    child.on("close", (c) => resolve({ code: c || 0, out }));
  });
}

function pipFailTail(out) {
  const lines = String(out || "").split(/\r?\n/).filter((l) => l.trim());
  return lines.slice(-4).join(" / ").slice(-400);
}

/** 一键补装注意力加速：triton-windows + 与本 venv 配套的 sageattention 预编译 wheel，
 *  装完立刻按生成期的同一口径自检。走的是 pip 直装（几秒），不占 Agent 轮次；
 *  失败时把原因与「自我修复」这条兜底路一起回给界面。 */
async function installSageAttention(opts) {
  opts = opts || {};
  if (installing) return { ok: false, error: "busy", message: "已有安装 / 修复任务在跑，先等它结束。" };
  const cfg = loadConfig();
  const safe = isSafeInstallDir(cfg.installDir);
  if (!safe.ok) return { ok: false, error: safe.error || "bad_dir" };
  const installDir = safe.path;
  const py = comfyVenvPython(installDir);
  if (!py) {
    return { ok: false, error: "no_venv", message: "还没有 ComfyUI venv：请先在插件卡片的安装窗里把后端装好，再补加速包。" };
  }
  if (backendRunning()) {
    return {
      ok: false,
      error: "backend_running",
      message: "后端正在运行，往用着的 venv 里写包不安全：请先点「手动停止」再补装。",
    };
  }
  const say = (message, pct) =>
    emitProgress({ phase: "install", step: "sage", stepLabel: "补装 Sage 加速", message, pct });
  const bump = () => {
    if (installCancel) throw new Error("cancelled");
  };
  installing = true;
  installCancel = false;
  try {
    say("读取 venv 里的 torch / CUDA / Python…", 6);
    invalidateSageProbe();
    const before = await ensureSageProbe(installDir);
    if (before && before.ok && !opts.force) {
      /* 「能 import」不等于「能算」：kernel 试跑挂了就得换轮子重装 —— 否则
         sage_kernel_failed 那张错误卡上的「立即补装」会什么都不做、直接回执已就绪。 */
      const pre = await ensureSageKernelSmoke(installDir, before);
      if (pre.ok) {
        return {
          ok: true,
          already: true,
          sage: before,
          kernelOk: true,
          message: "Sage 加速已就绪（sageattention " + before.sage + " · triton " + before.triton + " · " + (before.sm || "?") + "），无需补装。",
        };
      }
      /* 编译器进程起不来是瞬时故障（0xC0000142）：包本身完好，重装 wheel 只会白等一次下载，
         而且下次一样过不了 —— 直接如实回执「稍后重试」。 */
      if (isSageCompileLaunchFailure(pre.why)) {
        appendConsole("[sage] kernel 试跑：ptxas 起不来（" + (pre.why || "unknown") + "）→ 判定为瞬时故障，不重装");
        return {
          ok: false,
          error: "sage_compile_transient",
          kernelOk: false,
          sage: before,
          message:
            "Sage 加速包本身是好的，只是编译器进程 ptxas 这次起不来（" + String(pre.why || "").slice(0, 160) + "）。" +
            "这是瞬时故障（同时起的进程太多 / 内存吃紧 / 杀软拦截），不用重装：等当前任务收尾后直接重试。",
        };
      }
      appendConsole("[sage] import 正常但 kernel 试跑失败（" + (pre.why || "unknown") + "）→ 重装匹配的 wheel");
    }
    bump();
    const want = {
      pyMinor: Number(String((before && before.py) || "").split(".")[1]) || 10,
      torch: vparts(before && before.torch),
      cudaMajor: Number(String((before && before.cuda) || "").split(".")[0]) || 0,
    };
    if (want.torch.length < 2) {
      throw new Error(
        "venv 里 import torch 失败（" + ((before && before.why) || "unknown") + "）：请先点「自我修复」修好环境再补加速包。",
      );
    }
    /* 1) triton：sageattention 的量化 kernel 是 Triton 写的，Windows 上没有它 import 就失败 */
    if (before && before.triton) {
      say("triton " + before.triton + " 已在，跳过", 26);
    } else {
      const spec = tritonWindowsSpec(want.torch);
      say("pip install " + spec + " …", 26);
      let r = await runVenvPip(py, [spec], { installDir });
      if (r.code !== 0 && spec !== "triton-windows") {
        appendConsole("[sage] pinned triton-windows failed → retry latest");
        r = await runVenvPip(py, ["triton-windows"], { installDir });
      }
      if (r.code !== 0) throw new Error("triton-windows 安装失败：" + pipFailTail(r.out));
    }
    bump();
    /* 2) sageattention：PyPI 上只有老的 1.0.6（v1 且要现编译），2.x 走预编译 wheel */
    say("查 " + SAGE_RELEASE_PAGE + " 上匹配的 wheel…", 40);
    let picked = null;
    try {
      const rel = JSON.parse((await fetchBuffer(SAGE_RELEASE_API, null, 25000)).toString("utf8"));
      picked = pickSageWheel(rel, want);
    } catch (e) {
      appendConsole("[sage] release lookup failed: " + String((e && e.message) || e));
    }
    if (!picked) {
      throw new Error(
        "没找到匹配 Python 3." + want.pyMinor + " / torch " + want.torch.join(".") + " / CUDA " +
          (want.cudaMajor || "?") + " 的 sageattention 预编译 wheel（GitHub 不通或本机版本组合没出轮子）。" +
          "可点「自我修复」让 Agent 代装，或手动下载 " + SAGE_RELEASE_PAGE,
      );
    }
    say("下载 " + picked.file + " …", 48);
    const buf = await fetchBuffer(
      picked.url,
      (p) => {
        if (!p || !p.total) return;
        emitProgress({
          phase: "install",
          step: "sage",
          stepLabel: "补装 Sage 加速",
          message: "下载 " + picked.file,
          pct: 48 + Math.min(28, Math.round((p.got / p.total) * 28)),
        });
      },
      600000,
    );
    bump();
    const tmpDir = join(app.getPath("temp"), "mtnode-h3-sage");
    mk(tmpDir);
    const wheelPath = join(tmpDir, picked.file);
    fs.writeFileSync(wheelPath, buf);
    say("pip 安装 sageattention " + picked.pkgVer + "（" + picked.cu + " · torch" + picked.torchRaw + "）…", 80);
    const r2 = await runVenvPip(py, ["--no-deps", "--force-reinstall", wheelPath], { installDir });
    if (r2.code !== 0) throw new Error("sageattention 安装失败：" + pipFailTail(r2.out));
    /* 3) 自检：先按生成期同一口径探一遍，再真跑一次小 kernel（能 import ≠ 能算） */
    say("自检：import + 小尺寸 kernel 试跑…", 92);
    invalidateSageProbe();
    const after = await ensureSageProbe(installDir);
    if (!after || !after.ok) {
      throw new Error("装完自检仍不可用：" + ((after && after.why) || "probe_failed"));
    }
    const smoke = await ensureSageKernelSmoke(installDir, after);
    const blip = !smoke.ok && isSageCompileLaunchFailure(smoke.why);
    if (blip) appendConsole("[sage] kernel smoke: ptxas 起不来（" + (smoke.why || "") + "）→ 包已就位，属瞬时故障，稍后重试即可");
    else if (!smoke.ok) appendConsole("[sage] kernel smoke warn: " + smoke.why + "（import 正常；生成时若报错请点「自我修复」）");
    appendConsole(
      "[sage] ready: sageattention " + after.sage + " + triton " + after.triton + " @ " + (after.sm || "?"),
    );
    emitProgress({
      phase: "install",
      step: "done",
      stepLabel: "补装 Sage 加速",
      message:
        "Sage 加速" + (blip ? "包已就位（kernel 试跑被瞬时故障挡住：编译器进程起不来，稍后直接重试）" : "已就绪") +
        (smoke.ok ? "（kernel 试跑通过）" : blip ? "" : "（kernel 试跑有警告，见 Console）"),
      pct: 100,
    });
    return {
      ok: true,
      sage: after,
      kernelOk: !!smoke.ok,
      wheel: picked.file,
      message:
        "Sage 加速已装好：sageattention " + after.sage + " · triton " + after.triton + " · " + (after.sm || "?") +
        (smoke.ok ? " · kernel 试跑通过" : ""),
    };
  } catch (e) {
    const msg = String((e && e.message) || e);
    const cancelled = msg === "cancelled" || installCancel;
    appendConsole("[sage] install " + (cancelled ? "cancelled: " : "failed: ") + msg);
    emitProgress({
      phase: "install",
      step: "error",
      stepLabel: "补装 Sage 加速",
      message: cancelled ? "已取消" : msg,
      pct: 0,
      error: !cancelled,
      cancelled,
    });
    if (!cancelled) {
      reportErr("sage_install_failed", "补装 Sage 加速失败：" + msg, { phase: "install" });
    }
    return {
      ok: false,
      error: cancelled ? "cancelled" : "sage_install_failed",
      cancelled,
      message: cancelled ? "已取消" : msg,
    };
  } finally {
    installing = false;
    invalidateSageProbe();
    ensureSageProbe(installDir);
  }
}

/** 视频产物扩展名：ComfyUI 把「输入文件预览」与「保存下来的成片」塞在同一个 images 数组里，
 *  只能靠扩展名 + type 分辨（type = input / temp 的是预览，output 的才是产物）。 */
const JOB_VIDEO_EXT_RE = /\.(mp4|webm|mkv|mov)$/i;

/** 本次执行该认的产物节点 = 图里最后一个视频类 Save* 节点（多 Save 时末段即最终成片）。
 *  在 history outputs 里优先认它，避免抓成输入预览。 */
function findVideoOutputNodeId(graph) {
  let last = "";
  for (const [nid, n] of Object.entries(h3wf.isPlainObject(graph) ? graph : {})) {
    if (h3wf.isVideoOutputClass(n && n.class_type)) last = String(nid);
  }
  return last;
}

/** history 条目是否「输入 / 临时预览」（LoadVideo、LoadImage 这类带 ui 预览的输入节点也会进 history）。 */
function isInputPreviewEntry(it) {
  const t = String((it && it.type) || "").toLowerCase();
  return t === "input" || t === "temp";
}

/** 内置图（生成 / 超分 / 补帧）的产物判定：从一次执行的 history outputs 里挑「真正保存下来的视频」。
 *  为什么不能照旧「按节点顺序取第一个带 .mp4 的条目」：
 *  新版 ComfyUI 里 SaveVideo 与 LoadVideo 的 ui 都是 PreviewVideo，as_dict() 一律写成
 *  { images:[{filename,subfolder,type}], animated:[true] }（没有 videos 键，老代码那条判据恒空），
 *  而非产物节点只要返回过 ui 就会进 history。补帧 / 超分图第一步就是 LoadVideo（源视频先 upload
 *  进 ComfyUI/input，它回报的文件名就是那个上传名），节点编号又最小 → 「第一个 mp4」命中的是
 *  输入预览（type:"input"、subfolder:""），于是拿 input 里的源文件名去 output 根目录找 →
 *  output_missing: …\ComfyUI\output\1_1_1_1.mp4（真实成片其实在 …\ComfyUI\output\video\…）。
 *  r2v 带参考视频时同样走 LoadVideo，所以生成链也走这里。
 *  规则：① 只认视频扩展名；② 丢掉 input / temp 预览（宁可报「没有产物」，也不把源视频当产物拷出去）；
 *  ③ preferredNodeId（Save* 节点）命中即用；④ 否则取最后一个。 */
function pickJobVideoMeta(outputs, preferredNodeId) {
  const src = h3wf.isPlainObject(outputs) ? outputs : {};
  const found = [];
  for (const [nid, o] of Object.entries(src)) {
    if (!h3wf.isPlainObject(o)) continue;
    for (const key of ["videos", "gifs", "images"]) {
      const arr = o[key];
      if (!Array.isArray(arr)) continue;
      for (const it of arr) {
        if (!h3wf.isPlainObject(it)) continue;
        const fn = String(it.filename || "");
        if (!JOB_VIDEO_EXT_RE.test(fn) || isInputPreviewEntry(it)) continue;
        found.push({ nodeId: String(nid), filename: fn, subfolder: String(it.subfolder || ""), type: String(it.type || "") });
      }
    }
  }
  if (!found.length) return null;
  const pref = String(preferredNodeId || "");
  if (pref) {
    const hit = found.filter((f) => f.nodeId === pref);
    if (hit.length) return hit[hit.length - 1];
  }
  return found[found.length - 1];
}

/** 在 dir 下按文件名找实际落点（有限深度 / 有限条目，命中多个取最近修改的）。找不到返回 ""。 */
function findFileUnder(dir, name, maxDepth, budget) {
  const want = String(name || "").toLowerCase();
  if (!dir || !want) return "";
  let left = Number(budget) || 4000;
  const limit = Number(maxDepth) || 3;
  const stack = [{ d: dir, depth: 0 }];
  let hit = "";
  let hitM = -1;
  while (stack.length && left-- > 0) {
    const cur = stack.pop();
    if (cur.depth > limit) continue;
    let items = [];
    try {
      items = fs.readdirSync(cur.d, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const it of items) {
      if (left-- <= 0) break;
      const p = join(cur.d, it.name);
      if (it.isDirectory()) {
        stack.push({ d: p, depth: cur.depth + 1 });
        continue;
      }
      if (String(it.name).toLowerCase() !== want) continue;
      let m = 0;
      try {
        m = fs.statSync(p).mtimeMs || 0;
      } catch {}
      if (!hit || m >= hitM) {
        hit = p;
        hitM = m;
      }
    }
  }
  return hit;
}

/** ComfyUI 产物的真实路径：先按后端回报的 subfolder/filename 原样拼；对不上就在 output 下
 *  按文件名找一次（自建工作流的 filename_prefix 层级、或后端另配了 output 子目录都会导致
 *  回报路径与拼接路径不一致）。都找不到时仍返回原拼法，让调用方报出「后端说它在哪」。 */
function comfyOutputPath(comfy, filename, subfolder) {
  const exact = join(comfy, "output", subfolder || "", String(filename || ""));
  if (filename && fs.existsSync(exact)) return exact;
  const hit = findFileUnder(join(comfy, "output"), filename, 3, 4000);
  if (hit) {
    appendConsole(
      "[out] 后端回报的产物位置 output/" + (subfolder ? subfolder + "/" : "") + filename + " 不存在，改用实际落点 " + hit,
    );
    return hit;
  }
  return exact;
}

/** 收集一次执行的全部产物（自定义工作流用）：按节点/类别归集，默认取最后一个视频类产物。
 *  @returns {{meta:Object|null, collected:Array<{nodeId,kind,filename,subfolder,type}>}} */
function collectJobOutputs(outputs, preferredNodeId) {
  const found = [];
  for (const [nid, o] of Object.entries(h3wf.isPlainObject(outputs) ? outputs : {})) {
    const push = (kind, arr) => {
      if (!Array.isArray(arr)) return;
      for (const it of arr) {
        if (it && typeof it === "object" && !isInputPreviewEntry(it)) found.push({ nodeId: String(nid), kind, filename: String(it.filename || ""), subfolder: String(it.subfolder || ""), type: String(it.type || "") });
      }
    };
    push("video", o && o.videos);
    push("gif", o && o.gifs);
    push("audio", o && o.audio);
    const imgs = Array.isArray(o && o.images) ? o.images : [];
    for (const im of imgs) {
      if (!im || typeof im !== "object") continue;
      if (isInputPreviewEntry(im)) continue;
      const fn = String(im.filename || "");
      let kind = "image";
      if (/\.(gif)$/i.test(fn)) kind = "gif";
      else if (/\.(webp)$/i.test(fn)) kind = "webp";
      else if (JOB_VIDEO_EXT_RE.test(fn)) kind = "video";
      found.push({ nodeId: String(nid), kind, filename: fn, subfolder: String(im.subfolder || ""), type: String(im.type || "") });
    }
  }
  if (!found.length) return { meta: null, collected: found };
  const byId = (kinds) => found.filter((f) => String(f.nodeId) === preferredNodeId && kinds.includes(f.kind));
  if (preferredNodeId) {
    const hit = byId(["video"]).length ? byId(["video"]) : byId(["gif", "webp"]).length ? byId(["gif", "webp"]) : byId(["audio", "image"]);
    if (hit.length) return { meta: hit[0], collected: found };
  }
  const videos = found.filter((f) => f.kind === "video");
  if (videos.length) return { meta: videos[videos.length - 1], collected: found };
  const gifs = found.filter((f) => f.kind === "gif" || f.kind === "webp");
  if (gifs.length) return { meta: gifs[gifs.length - 1], collected: found };
  return { meta: found[found.length - 1], collected: found };
}

/** 把 /prompt 拒绝响应解析成节点/字段级可读错误。
 *  ComfyUI 的 message 常常只有一句「Value not in list」，真正有用的信息在
 *  errors[].details（收到了什么值、可选值有哪些）与 errors[].extra_info.input_name（是哪个字段）。
 *  一条 errors 出一行，不再只留第一条。 */
function parsePromptRejection(postedJson) {
  const j = h3wf.isPlainObject(postedJson) ? postedJson : {};
  const out = [];
  const ne = h3wf.isPlainObject(j.node_errors) ? j.node_errors : {};
  for (const [nid, rawErr] of Object.entries(ne)) {
    const e = h3wf.isPlainObject(rawErr) ? rawErr : {};
    const errs = Array.isArray(e.errors) ? e.errors : null;
    if (!errs || !errs.length) {
      out.push({
        nodeId: String(nid),
        classType: String(e.class_type || ""),
        input: String(e.input || ""),
        type: String(e.error_type || ""),
        message: errs ? String(JSON.stringify(errs)).slice(0, 300) : "",
        details: "",
      });
      continue;
    }
    for (const raw of errs) {
      const one = h3wf.isPlainObject(raw)
        ? raw
        : { message: typeof raw === "string" ? raw : String(JSON.stringify(raw)) };
      const extra = h3wf.isPlainObject(one.extra_info) ? one.extra_info : {};
      out.push({
        nodeId: String(nid),
        classType: String(e.class_type || ""),
        input: String(extra.input_name || e.input || ""),
        type: String(one.type || e.error_type || ""),
        message: String(one.message || ""),
        details: String(one.details || ""),
      });
    }
  }
  if (!out.length) {
    const em = j.error && typeof j.error === "object" ? String(j.error.message || "") : "";
    out.push({ nodeId: "", classType: "", input: "", type: "", message: em || String(j.error || "") || "未知错误", details: "" });
  }
  return out;
}

function formatPromptRejection(postedJson, workflowTitle) {
  const list = parsePromptRejection(postedJson);
  const head = "ComfyUI 拒绝了工作流" + (workflowTitle ? "（" + workflowTitle + "）" : "") + "：";
  if (!list.length) return head + "无详细信息";
  const lines = list.map((x) => {
    const where = [x.nodeId && "节点 " + x.nodeId, x.classType && ("(" + x.classType + ")"), x.input && ("字段 " + x.input), x.type && ("[" + x.type + "]")].filter(Boolean).join(" ");
    let msg = x.message || "未知错误";
    const details = String(x.details || "").trim();
    if (details && !msg.includes(details)) {
      msg += "：" + (details.length > 300 ? details.slice(0, 300) + "…" : details);
    }
    return (where ? where + "：" : "") + msg;
  });
  return head + "\n" + lines.join("\n");
}

/** 已知 ComfyUI 报错签名 → 中文可执行提示（只在 detail 末尾追加，不替换原文）。 */
const COMFY_SIGNATURE_HINTS = Object.freeze([
  {
    re: /No audio stream found in the file\.?/i,
    hint: "音频素材无音轨：该文件里没有可读的音频轨道，请改接到 视频N 端子，或换一个含音轨的文件",
  },
  {
    re: /expected m1 and m2 to have the same dtype/i,
    hint: "建议改回内置模板的 VAE 组合，或检查工作流里 VAE 相关节点的 dtype（fp16 / fp32 混用会报这个错）",
  },
  {
    re: /value_not_in_list|Value not in list/i,
    hint: "该字段是下拉候选，取值必须是后端本机目录里真实存在的文件名（含扩展名，如 RealESRGAN_x4plus.pth）：把模型文件放进对应目录，或改回括号里列出的名字",
  },
]);

function humanizeComfySignature(text) {
  const s = String(text || "");
  if (!s) return "";
  const out = [];
  for (const it of COMFY_SIGNATURE_HINTS) {
    if (it.re.test(s)) out.push(it.hint);
  }
  return out.join("；");
}

/** 取 traceback 末行（execution_error 里 exception_message 偶尔为空时的兜底）。 */
function lastTracebackLine(traceback) {
  const tb = Array.isArray(traceback) ? traceback : [];
  for (let i = tb.length - 1; i >= 0; i--) {
    const line = String(tb[i] == null ? "" : tb[i]).trim();
    if (line) return line;
  }
  return "";
}

/** 把 history.status.messages 里的 execution_error 摘成可读原因行。
 *  status_str 只有一句 'error'，真正有用的 node_id / node_type / exception_type /
 *  exception_message（必要时 traceback 末行兜底）都在 execution_error 条目里。 */
function parseExecutionErrorMessages(st) {
  const msgs = (st && Array.isArray(st.messages) && st.messages) || [];
  const out = [];
  for (const m of msgs) {
    if (!m || m[0] !== "execution_error") continue;
    const d = h3wf.isPlainObject(m[1]) ? m[1] : {};
    const where = [
      d.node_id != null && d.node_id !== "" ? "节点 " + d.node_id : "",
      d.node_type ? "（" + d.node_type + "）" : "",
    ]
      .filter(Boolean)
      .join(" ");
    const etype = String(d.exception_type || "").trim();
    let msg = String(d.exception_message || "").trim();
    if (!msg) msg = lastTracebackLine(d.traceback);
    let text = (where ? where + "：" : "") + ([etype, msg].filter(Boolean).join(": ") || "未知错误");
    const hint = humanizeComfySignature(etype + " " + msg);
    if (hint) text += "｜" + hint;
    out.push(text);
  }
  return out;
}

/** MP4 家族容器的音轨嗅探（只读盒结构，不解码）。
 *  返回 { isMp4:true, hasAudio:boolean }；非 MP4 家族 / moov 缺失 / 读失败一律返回 null（不拦截）。 */
function sniffMp4AudioTrack(filePath) {
  let fd = null;
  try {
    fd = fs.openSync(filePath, "r");
    const size = fs.fstatSync(fd).size;
    if (!size || size < 16) return null;
    /* 头部 64KB 认首个盒子；尾部 1MB 兜底（非 faststart 的 moov 常挂在文件尾） */
    const headLen = Math.min(65536, size);
    const head = Buffer.alloc(headLen);
    fs.readSync(fd, head, 0, headLen, 0);
    const firstType = head.length >= 8 ? head.toString("latin1", 4, 8) : "";
    if (!["ftyp", "moov", "free", "skip", "wide"].includes(firstType)) return null;
    let tail = Buffer.alloc(0);
    let tailStart = 0;
    if (size > headLen) {
      const tailLen = Math.min(1 << 20, size - headLen);
      tail = Buffer.alloc(tailLen);
      fs.readSync(fd, tail, 0, tailLen, size - tailLen);
      tailStart = size - tailLen;
    }
    const findMoov = (buf, base) => {
      const s = buf.toString("latin1");
      for (let i = 0; i + 8 <= s.length; i++) {
        if (s.slice(i + 4, i + 8) === "moov") return base + i;
      }
      return -1;
    };
    let moovAbs = findMoov(head, 0);
    if (moovAbs < 0 && tail.length) moovAbs = findMoov(tail, tailStart);
    if (moovAbs < 0) return null;
    const hdrLen = Math.min(16, size - moovAbs);
    const hdr = Buffer.alloc(hdrLen);
    const got = fs.readSync(fd, hdr, 0, hdrLen, moovAbs);
    const parsed = readMp4BoxHeader(hdr.subarray(0, got), 0);
    if (!parsed || parsed.type !== "moov") return null;
    const moovLen = Math.min(parsed.size, 64 * 1024 * 1024, size - moovAbs);
    if (moovLen < parsed.header) return null;
    const moov = Buffer.alloc(moovLen);
    fs.readSync(fd, moov, 0, moovLen, moovAbs);
    let hasSoun = false;
    eachMp4Box(moov, parsed.header, moovLen, (t, ps, pe) => {
      if (t !== "trak") return;
      eachMp4Box(moov, ps, pe, (t2, ps2, pe2) => {
        if (t2 !== "mdia") return;
        eachMp4Box(moov, ps2, pe2, (t3, ps3, pe3) => {
          /* hdlr 载荷：version+flags(4) predefined(4) handler_type(4) */
          if (t3 === "hdlr" && ps3 + 12 <= pe3 && moov.toString("latin1", ps3 + 8, ps3 + 12) === "soun") {
            hasSoun = true;
          }
        });
      });
    });
    return { isMp4: true, hasAudio: hasSoun };
  } catch {
    return null;
  } finally {
    if (fd != null) {
      try {
        fs.closeSync(fd);
      } catch {}
    }
  }
}

/** MP4 盒头：返回 { type, size, header }；size==1 走 64 位，size==0 到结尾。 */
function readMp4BoxHeader(buf, pos) {
  if (!buf || pos + 8 > buf.length) return null;
  let size = buf.readUInt32BE(pos);
  const type = buf.toString("latin1", pos + 4, pos + 8);
  let header = 8;
  if (size === 1) {
    if (pos + 16 > buf.length) return null;
    size = buf.readUInt32BE(pos + 8) * 4294967296 + buf.readUInt32BE(pos + 12);
    header = 16;
  } else if (size === 0) {
    size = buf.length - pos;
  }
  if (size < header) return null;
  return { type, size, header };
}

/** 顺序遍历 [start,end) 内的同级盒，回调 (type, payloadStart, boxEnd)。 */
function eachMp4Box(buf, start, end, fn) {
  let pos = start;
  while (pos + 8 <= end) {
    const h = readMp4BoxHeader(buf, pos);
    if (!h) return;
    const payloadStart = pos + h.header;
    const boxEnd = Math.min(end, pos + h.size);
    if (boxEnd <= pos) return;
    fn(h.type, payloadStart, boxEnd);
    pos = boxEnd;
  }
}

/** 提交 ComfyUI workflow 并轮询等待完成，返回输出视频 meta（filename/subfolder）。
 *  stage 用于日志与进度文案（"gen" | "post" | "custom"）。
 *  opts: { collect:boolean, preferredNodeId:string, workflowTitle:string } —— collect 时返回
 *  { videoMeta, collected }（收集任意 Save* 产物）；否则保持原行为只返回 videoMeta。 */
async function submitAndWaitComfy(port, clientId, promptGraph, nodeId, stage, opts) {
  const options = opts && typeof opts === "object" ? opts : {};
  const label = stage === "post" ? "后处理" : stage === "custom" ? "自建工作流" : "生成";
  /* 进度相位：独立后处理任务走 phase='post'（节点自己的进度条），其余一律 'generate' */
  const progPhase = options.phase === "post" ? "post" : "generate";
  const fp = comfyRuntime.graphExecutionFingerprint(promptGraph);
  if (options.forceFresh === true || h3GraphCache.has(fp)) {
    appendConsole(
      options.forceFresh === true
        ? "[cache] 强制全新运行（forceFresh）→ 先清理 ComfyUI 执行缓存（保留常驻权重）"
        : "[cache] 检测到与当前 ComfyUI 会话已缓存图一致 → 清理执行缓存后重新执行",
    );
    await comfyRuntime.clearComfyExecutionCache(port, { unloadModels: false });
    h3GraphCache.clear();
  }

  const collect = !!options.collect;
  const preferredNodeId = String(options.preferredNodeId || "");
  /* 无进度看门狗（见文件头 GENERATE_STALL_MS 注释）：只有「后端真在动」的事件才算进度，
     轮询 history 本身不算 —— 显存卡死时轮询照常返回，靠它计时等于没治。 */
  const isPost = stage === "post";
  const maxMs = isPost ? POST_MAX_MS : GENERATE_MAX_MS;
  const stallMs = isPost ? POST_STALL_MS : GENERATE_STALL_MS;
  let videoMeta = null;
  let collected = null;

  for (let attempt = 0; attempt < 2; attempt++) {
    const runGraph = comfyRuntime.stampOutputNodePrefixes(promptGraph);
    const reqClientId = attempt === 0 ? clientId : crypto.randomUUID();
    const wsCachedNodes = new Set();
    emitProgress({ phase: progPhase, nodeId, message: "提交 " + label + "…", pct: 12 });
    appendConsole("comfy prompt submit (" + stage + (attempt > 0 ? ", cache-retry" : "") + ")");
    const posted = await httpJson(
      "POST",
      `http://127.0.0.1:${port}/prompt`,
      { prompt: runGraph, client_id: reqClientId },
      60000,
    );
    if (!posted.json || posted.json.error) {
      const err = new Error("comfy_prompt_rejected");
      err.detail = formatPromptRejection(posted.json, options.workflowTitle);
      throw err;
    }
    const promptId = posted.json.prompt_id;
    activeGenerate.promptId = promptId;
    appendConsole("prompt_id=" + promptId);

    const lastEv = { at: Date.now(), what: "submit" };
    const noteProgress = (what) => {
      lastEv.at = Date.now();
      lastEv.what = String(what || "event");
    };
    const wsWatch = openComfyProgressWs(port, reqClientId, nodeId, noteProgress, runGraph, (nodes) => {
      for (const id of nodes || []) wsCachedNodes.add(String(id));
    });
    /* WS 不可用时没有任何「真进度」信号（ComfyUI 的 /history/<id> 在完成前是空的）——
       这时关掉无进度看门狗，只保留总上限，绝不把健康的长任务误杀。 */
    const stallEnabled = !!wsWatch;
    if (!stallEnabled) {
      appendConsole("[watchdog] 进度 WS 不可用 → 本次只按总上限 " + Math.round(maxMs / 60000) + " 分钟收口，不判「无进度」");
    }
    const deadline = Date.now() + maxMs;
    videoMeta = null;
    collected = null;
    let retryCached = false;
    try {
      while (Date.now() < deadline) {
        if (stallEnabled && Date.now() - lastEv.at > stallMs) {
          let card = null;
          try {
            const j = vramPre.judge((await vramPre.readVram()).cards, isPost ? vramPre.POST_MIN_FREE_GB : vramPre.GEN_MIN_FREE_GB);
            card = j && !j.skipped ? j : null;
          } catch {}
          const err = new Error("no_progress_timeout");
          err.stall = true;
          err.detail =
            (label + "已经 " + Math.round(stallMs / 60000) + " 分钟没有任何进度（最后一个事件：" + lastEv.what + "），已中止。") +
            "最常见的原因是显存不够：ComfyUI 不会报错，只会一直不出进度。" +
            (card ? "\n当前显存：" + card.card + " 已用 " + card.usedGb + "G / 共 " + card.totalGb + "G，只剩 " + card.freeGb + "G 空闲。" : "") +
            "\n请关掉其它占显存的程序后重跑（本次没有改动你的任何设置参数）。" +
            "\n若后端其实在排队等别的任务，控制台里能看到最近日志。";
          throw err;
        }
        if (activeGenerate && activeGenerate.abort) {
          try {
            await interruptComfy(port, promptId);
          } catch {}
          throw new Error("cancelled");
        }
        let hist;
        try {
          hist = await httpJson(
            "GET",
            `http://127.0.0.1:${port}/history/${encodeURIComponent(promptId)}`,
            null,
            20000,
          );
        } catch (e) {
          const msg = String((e && e.message) || e);
          if (msg === "cancelled" || (activeGenerate && activeGenerate.abort))
            throw new Error("cancelled");
          /* 轮询 /history 的超时与连接抖动**不是**任务失败：ComfyUI 在采样前的模型初始化
             （装载 15G TE / 20G DiT）会把 CPU 占满，aiohttp 的响应可能超过这次 20s 超时。
             旧写法把它当任务错误 → 节点在「刚提交、还在 Model Initializing」时就报一句裸
             "timeout" 收场，收尾再把后端停掉：用户看到的正是「点 ▶ 立刻自动结束、H3 根本没跑」。
             这里只记一行继续轮询；真卡死仍由无进度看门狗（stallMs）与总上限（maxMs）兜住。 */
          if (/timeout|ETIMEDOUT|ECONNRESET|ECONNREFUSED|socket hang up/i.test(msg)) {
            appendConsole("[watchdog] 轮询 " + label + " 暂时无响应（" + msg + "），继续等后端");
            await sleepAbortable(2500);
            continue;
          }
          throw e;
        }
        const item = hist.json && hist.json[promptId];
        if (item) {
          const st = item.status || {};
          if (
            st.status_str === "error" ||
            (st.messages || []).some((m) => m && m[0] === "execution_error")
          ) {
            const err = new Error(stage === "post" ? "post_execution_error" : "comfy_execution_error");
            /* 节点上直接显示真实原因：节点/类型/异常/消息（traceback 末行兜底），不再只给裸状态码 */
            const reasons = parseExecutionErrorMessages(st);
            const head = "ComfyUI 执行出错" + (options.workflowTitle ? "（" + options.workflowTitle + "）" : "") + "：";
            err.detail = reasons.length ? head + "\n" + reasons.join("\n") : head + "后端未给出具体原因";
            throw err;
          }
          if (st.completed || item.outputs) {
            if (
              attempt === 0 &&
              comfyRuntime.isFullyCachedExecution(runGraph, st.messages, wsCachedNodes)
            ) {
              appendConsole("[cache] ComfyUI 命中预存执行缓存（跳过采样/编码）→ 清理执行缓存并重试一次");
              retryCached = true;
              break;
            }
            const outputs = item.outputs || {};
            if (collect) {
              const r = collectJobOutputs(outputs, preferredNodeId);
              if (r.meta) {
                videoMeta = r.meta;
                collected = r.collected;
                break;
              }
              if (st.completed) throw new Error("no_workflow_output");
            } else {
              /* 产物判定见 pickJobVideoMeta：「取第一个 mp4」会抓成 LoadVideo 的输入预览 */
              videoMeta = pickJobVideoMeta(outputs, preferredNodeId);
              if (videoMeta) break;
              if (st.completed) throw new Error(stage === "post" ? "no_post_output" : "no_video_output");
            }
          }
          /* history 中的真实 progress（若有） */
          const msgs = st.messages || [];
          for (let i = msgs.length - 1; i >= 0; i--) {
            const m = msgs[i];
            if (m && m[0] === "progress" && m[1]) {
              const v = Number(m[1].value) || 0;
              const max = Math.max(1, Number(m[1].max) || 1);
              noteProgress("history progress " + v + "/" + max);
              const pct = Math.min(92, 15 + Math.floor((v / max) * 75));
              emitProgress({
                phase: progPhase,
                nodeId,
                message: (stage === "post" ? "后处理 " : stage === "custom" ? "执行 " : "采样 ") + v + "/" + max,
                pct,
              });
              break;
            }
          }
        }
        await sleepAbortable(2500);
      }
    } finally {
      if (wsWatch) wsWatch.close();
    }
    if (retryCached) {
      await comfyFreeModels(port);
      continue;
    }
    break;
  }
  if (!videoMeta) {
    const err = new Error("generate_timeout");
    err.detail =
      label + "超过总上限 " + Math.round(maxMs / 60000) + " 分钟仍未出结果，已中止。请检查显存 / 后端控制台日志后重跑。";
    throw err;
  }
  h3GraphCache.mark(fp);
  return collect ? { videoMeta, collected } : videoMeta;
}

function bestFreeGbFromReading(reading) {
  const cards = reading && reading.ok && Array.isArray(reading.cards) ? reading.cards : [];
  let best = null;
  for (const c of cards) {
    if (!c || c.freeMb == null) continue;
    const fg = Number(c.freeMb) / 1024;
    if (Number.isFinite(fg) && (best == null || fg > best)) best = fg;
  }
  return best;
}

/** 释放 ComfyUI 全部模型并轮询 NVML 等待显存真正归还（POST /free 仅异步设标志，立即返回会导致下一单误判显存不足）。 */
async function comfyFreeModels(port, opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  const waitForFreeGb = Number(o.waitForFreeGb) > 0 ? Number(o.waitForFreeGb) : 0;
  const maxWaitMs = Number(o.maxWaitMs) > 0 ? Number(o.maxWaitMs) : 15000;
  const before = await vramPre.readVram();
  const beforeFreeGb = bestFreeGbFromReading(before);

  const sendFree = async () => {
    try {
      await httpJson("POST", `http://127.0.0.1:${port}/free`, { unload_models: true, free_memory: true }, 30000);
      return true;
    } catch (e) {
      appendConsole("[post] /free warn: " + String((e && e.message) || e));
      return false;
    }
  };

  appendConsole("[post] freeing all models (POST /free)…");
  await sendFree();
  clearWarmSlot("模型已释放");
  h3GraphCache.clear();
  comfyRuntime.clearPortCacheTracker(port);

  if (!before.ok || beforeFreeGb == null) {
    await sleep(1500);
    appendConsole("[post] models freed");
    return;
  }
  if (waitForFreeGb > 0 && beforeFreeGb >= waitForFreeGb) {
    await sleep(500);
    appendConsole(`[post] models freed · 空闲 ${beforeFreeGb.toFixed(1)}G`);
    return;
  }

  const t0 = Date.now();
  let lastFreeGb = beforeFreeGb;
  let prevSampleGb = beforeFreeGb;
  let stableCount = 0;
  let retried = false;
  while (Date.now() - t0 < maxWaitMs) {
    await sleep(500);
    const r = await vramPre.readVram();
    const curFreeGb = bestFreeGbFromReading(r);
    if (curFreeGb == null) break;
    lastFreeGb = curFreeGb;
    if (waitForFreeGb > 0 && curFreeGb >= waitForFreeGb) {
      appendConsole(`[post] models freed · 空闲 ${curFreeGb.toFixed(1)}G (耗时 ${Date.now() - t0}ms)`);
      return;
    }
    const gainedGb = curFreeGb - beforeFreeGb;
    if (!waitForFreeGb) {
      if (Math.abs(curFreeGb - prevSampleGb) < 0.25) stableCount++;
      else stableCount = 0;
      if ((gainedGb >= 1.0 && stableCount >= 2) || (Date.now() - t0 >= 2500 && curFreeGb >= 14 && stableCount >= 2)) {
        appendConsole(`[post] models freed · 空闲 ${curFreeGb.toFixed(1)}G (耗时 ${Date.now() - t0}ms)`);
        return;
      }
    } else if (!retried && Date.now() - t0 >= 5000 && gainedGb < 0.5) {
      retried = true;
      appendConsole("[post] /free 后显存尚未明显回落，补发一次释放请求…");
      await sendFree();
    }
    prevSampleGb = curFreeGb;
  }
  appendConsole(`[post] models freed · 空闲 ${lastFreeGb.toFixed(1)}G (耗时 ${Date.now() - t0}ms)`);
}

/** 显存预检 + 软释放未收回残留显存时自动重启一次 ComfyUI 再复检（连续切换不同工作流不误拒单） */
async function ensureVramWithRecycle(port, opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  const kind = o.kind === "post" ? "post" : "gen";
  const force = o.force === true;
  let gate = await vramPre.gate({ kind, force });
  if (gate.ok || force) return { port, gate };
  const alive = backendRunning() || (await probeComfy(port));
  if (!alive) return { port, gate };
  appendConsole(
    "[vram] 软释放后显存仍不足（空闲 " +
      (gate.judge && gate.judge.freeGb != null ? gate.judge.freeGb : "?") +
      "G / 需 " +
      (gate.judge && gate.judge.minFreeGb != null ? gate.judge.minFreeGb : "?") +
      "G）→ 自动重启 ComfyUI 释放残留显存",
  );
  await stopBackend({ keepLock: true });
  const minGb = kind === "post" ? vramPre.POST_MIN_FREE_GB : vramPre.GEN_MIN_FREE_GB;
  const waitStart = Date.now();
  while (Date.now() - waitStart < 8000) {
    const fg = bestFreeGbFromReading(await vramPre.readVram());
    if (fg != null && fg >= minGb) break;
    await sleep(500);
  }
  const restarted = await ensureBackendReadyForJob();
  if (!restarted || !restarted.ok) return { port, gate };
  const nextPort = Number(restarted.port) || port;
  const nextGate = await vramPre.gate({ kind, force });
  return { port: nextPort, gate: nextGate };
}

/* ── 连续运行复用已加载权重（同一模型连跑不卸载 / 不重载） ─────────────────────
 * 用户口径：同一插件连续处理（例如连着出几条 H3 视频、连着超分几段）时，过去每单收尾都
 * POST /free 把 DiT / VAE 卸掉、下一单再重新加载 —— 白等几分钟，还多一轮显存分配抖动，
 * 而 ComfyUI 偶发卡死正是「上一单残留还挂在卡上」这一类。只有**换模型 / 换任务类型**才需要
 * 先释放；同一件事连跑就直接复用显存里已加载的权重。
 * 三条护栏（少一条就会变成「省了时间但攒显存」）：
 *   ① 签名不同（换生成形态 R2V↔FL2VA / 换自建工作流 / 生成↔后处理 / 换后处理权重）
 *      → 提交前照旧 POST /free 卸干净，绝不把旧的权重带进新模型；
 *   ② 同签名连跑 → 不动手，ComfyUI 自己复用显存里的权重（最省时间）；
 *   ③ 泄漏护栏：每单收尾量一次整卡占用，比「本轮首次常驻」涨过 H3_WARM_LEAK_MB
 *      → 立刻释放并重建基线（残留张量 / 碎片不跨多单累积）。
 * 空闲释放：vramHooks 登记了 keepWarmMs（H3_WARM_IDLE_MS）—— 收尾窗口内没有新任务，
 * 主进程 local-model-vram 会调 soft() 释放；别的后端起跑要显存时也会立刻释放它。
 */
const H3_WARM_IDLE_MS = 10 * 60 * 1000;
/* 连续同签名运行之间整卡占用允许的涨幅（MB）：超过就认为有残留没还，释放一次重建基线 */
const H3_WARM_LEAK_MB = 1024;

let warmSlot = { sig: "", at: 0, jobs: 0, baseUsedMb: null, seq: 0 };

/** 显存里的权重已不可信（卸载 / 停后端 / 换模型）：清签名，下一单重新加载 */
function clearWarmSlot(why) {
  const had = !!warmSlot.sig;
  warmSlot = { sig: "", at: 0, jobs: 0, baseUsedMb: null, seq: warmSlot.seq };
  h3GraphCache.clear();
  if (had && why) appendConsole("[vram] 已加载权重作废（" + why + "）");
}

/** 整卡已用显存（MB）；量不到返回 null（绝不因为读不到读数改变释放策略） */
async function currentVramUsedMb() {
  try {
    const r = await vramPre.readVram();
    const card = r && r.ok && Array.isArray(r.cards) ? r.cards[0] : null;
    const used = card ? Number(card.usedMb) : NaN;
    return Number.isFinite(used) ? used : null;
  } catch {
    return null;
  }
}

/**
 * 提交前对齐「显存里现在装的是不是这一单要用的那套权重」：
 *   · 同签名且还在常驻窗口内 → 直接复用（不 /free、不重载）；
 *   · 否则先 /free 卸干净（换模型 / 首次 / 上一轮已释放），再记下新签名。
 * 每次调用都会让 warmSlot.seq +1 —— 调用方据此判断「本单到底动没动过显存里的权重」。
 */
async function prepareModelSlot(port, sig, label, opts) {
  const want = String(sig || "");
  const now = Date.now();
  if (want && warmSlot.sig === want && now - warmSlot.at < H3_WARM_IDLE_MS) {
    warmSlot.at = now;
    warmSlot.seq += 1;
    appendConsole(
      "[vram] " +
        (label || want) +
        " 与上一单相同 → 复用已加载权重，不卸载 / 不重载（已连跑 " +
        warmSlot.jobs +
        " 单）",
    );
    return { reused: true };
  }
  if (warmSlot.sig && warmSlot.sig !== want) {
    appendConsole("[vram] 任务模型已变化（" + warmSlot.sig + " → " + (want || "?") + "）→ 先释放旧权重");
  }
  await comfyFreeModels(port, opts);
  warmSlot = { sig: want, at: Date.now(), jobs: 0, baseUsedMb: null, seq: warmSlot.seq + 1 };
  return { reused: false };
}

/**
 * 一单收尾：成功就保持常驻（连续处理不重载），失败 / 占用异常才释放。
 * jobOk=false（报错 / 取消）一律释放 —— 失败多半就是 OOM / 卡死，残留留在卡上只会拖累下一单。
 */
async function finishModelUse(port, jobOk, label) {
  if (!jobOk) {
    await comfyFreeModels(port);
    return;
  }
  if (!warmSlot.sig) {
    /* 本单中途释放过权重（OOM 降档重试 / 手动释放）：卡上已经没有可复用的东西，不留常驻 */
    appendConsole("[vram] 本单中途释放过权重 → 不保持常驻");
    return;
  }
  warmSlot.at = Date.now();
  warmSlot.jobs += 1;
  const used = await currentVramUsedMb();
  if (used != null && warmSlot.baseUsedMb == null) warmSlot.baseUsedMb = used;
  const grew = used != null && warmSlot.baseUsedMb != null ? used - warmSlot.baseUsedMb : null;
  if (grew != null && grew >= H3_WARM_LEAK_MB) {
    appendConsole(
      "[vram] 泄漏护栏：连续 " +
        warmSlot.jobs +
        " 单后整卡占用从 " +
        warmSlot.baseUsedMb +
        "MB 涨到 " +
        used +
        "MB（≥" +
        H3_WARM_LEAK_MB +
        "MB）→ 释放一次并重建基线",
    );
    await comfyFreeModels(port);
    return;
  }
  if (used != null && warmSlot.baseUsedMb != null && used < warmSlot.baseUsedMb) {
    warmSlot.baseUsedMb = used; /* 占用回落（后端自己卸了点东西）：基线跟着往下走 */
  }
  appendConsole(
    "[vram] " +
      (label || warmSlot.sig) +
      " 保持常驻（已连跑 " +
      warmSlot.jobs +
      " 单）：同一模型连续处理不卸载 / 不重载" +
      (used == null ? "" : " · 整卡已用 " + used + "MB") +
      " · " +
      Math.round(H3_WARM_IDLE_MS / 60000) +
      " 分钟无新任务或别的后端要显存时自动释放",
  );
}

/** h3:generate 的路由判定 —— 「这个任务走不走自建工作流分支」的唯一真源。
 *  自建 = params.customWorkflowId（H3 工作流库 id，由 video_gen 节点选择）；
 *  内置 FL2VA / R2V 链下发时带的是 **画布** id（params.canvasWorkflowId），
 *  它跟库 id 曾经挤在同一个 workflowId 键上，见非空即分叉 → 内置任务必报
 *  「工作流不存在（id=wf_…）」。现在只认 customWorkflowId；
 *  兜底：老载荷只带 workflowId 时，必须它在本机库里真存在才算自建（画布 id 不可能命中）。 */
function resolveCustomWorkflowId(params) {
  const o = params && typeof params === "object" ? params : {};
  const direct = String(o.customWorkflowId || "").trim();
  if (direct) return direct;
  const legacy = String(o.workflowId || "").trim();
  if (!legacy) return "";
  try {
    return workflowLibrary().get(legacy) ? legacy : "";
  } catch {
    return "";
  }
}

/** 库里查不到该 id 时的人话报错：区分「没选 / 选了但库里已经没有了」，并给出现有可选项。 */
function customWorkflowMissingMessage(wfId) {
  const id = String(wfId || "").trim();
  if (!id) return "未选择自建工作流（id 为空），请在 video_gen 节点设置窗里重新选择。";
  let titles = [];
  try {
    const listed = workflowLibrary().list();
    const arr = Array.isArray(listed) ? listed : (listed && listed.items) || [];
    titles = arr.map((it) => String((it && it.title) || "")).filter(Boolean);
  } catch {}
  return (
    "自建工作流不存在（id=" +
    id +
    "）：该条目不在本机 H3 工作流库里（可能已在管理窗口删除，或换了机器）。" +
    "请在 video_gen 节点设置窗的「自建 ComfyUI 工作流」里重新选择" +
    (titles.length
      ? "（库内现有：" + titles.slice(0, 6).join("、") + (titles.length > 6 ? " …" : "") + "）"
      : "，或先到 H3 管理窗口的「自建工作流」导入。")
  );
}

async function generateVideo(params) {
  params = params || {};
  const nodeId = String(params.nodeId || "");
  if (!nodeId) return { ok: false, error: "missing_node_id" };

  /* 自建库 id 与画布 id 各走各的键（见 resolveCustomWorkflowId 注释） */
  const customWfId = resolveCustomWorkflowId(params);
  const directGraph =
    params.customWorkflowGraph && typeof params.customWorkflowGraph === "object"
      ? params.customWorkflowGraph
      : null;

  /* 自建 id 在库里已经不存在 → 就地拒绝：不白等 ComfyUI 启动（分钟级），也不白占全局媒体锁 */
  if (customWfId) {
    if (!directGraph) {
      let known = true;
      try {
        known = !!workflowLibrary().get(customWfId);
      } catch {
        known = true; /* 库读取出错交给执行分支报真实原因，别在这里误判 */
      }
      if (!known) {
        const msg = customWorkflowMissingMessage(customWfId);
        appendConsole("[job] reject: " + msg);
        emitProgress({ phase: "generate", nodeId, message: msg, error: true, pct: 0 });
        if (!(params.silentUi === true || params.sandboxMode === true)) {
          reportErr("custom_workflow_missing", msg, {
            phase: "generate",
            nodeId,
            workflowId: String(params.canvasWorkflowId || ""),
            nodeKind: "video_gen",
          });
        }
        return { ok: false, error: "custom_workflow_missing", message: msg };
      }
    }
  }

  const acq = tryAcquireLock({
    nodeId,
    workflowId: String(params.canvasWorkflowId || "").trim() || customWfId,
    kind: "video_gen",
    host: "h3",
  });
  if (!acq.ok) {
    if (acq.error === "missing_node_id") return { ok: false, error: "missing_node_id" };
    const lock = acq.lock;
    const msg = busyMessage(lock);
    appendConsole("[job] busy_other_node: " + (lock && lock.nodeId ? lock.nodeId : ""));
    return {
      ok: false,
      error: "busy_other_node",
      lock,
      message: msg,
    };
  }

  /* 本单有没有动过显存里的权重（prepareModelSlot 会 +1）：没动过就不在收尾重复释放
     （例如显存预检直接拒单，卡上还是上一单常驻的权重，别把它卸掉） */
  const warmSeq0 = warmSlot.seq;
  /* 这一单成没成：成功才保持常驻（连续处理不重载），失败 / 取消一律释放残留 */
  let jobOk = false;
  const isSandbox = params.sandboxMode === true;
  const silentUi = params.silentUi === true || isSandbox;
  if (typeof params.onProgress === "function") sandboxProgressHook = params.onProgress;
  let sandboxComfyDir = "";
  let sandboxUploaded = null;
  let sandboxRawOutputPath = "";

  try {
    appendConsole("[job] start → generate → verify → stop");
    emitProgress({
      phase: "generate",
      nodeId,
      message: "正在启动后端…",
      pct: 2,
    });
    const ready = await ensureBackendReadyForJob();
    if (!ready.ok) {
      const err = ready.error || "backend_start_failed";
      const detail = String(ready.message || "").trim();
      clearLock();
      if (ready.cancelled || isCancelLikeErr(err)) {
        appendConsole("[job] cancelled before start: " + err);
        emitProgress({ phase: "generate", nodeId, message: "已取消", cancelled: true, pct: 0 });
        return { ok: false, error: "cancelled", cancelled: true, message: "已取消" };
      }
      appendConsole("[job] backend start failed: " + err);
      if (detail) appendConsole(detail.slice(0, 2000));
      emitProgress({
        phase: "generate",
        nodeId,
        message: detail ? detail.slice(0, 400) : err,
        error: true,
        pct: 0,
      });
      if (!silentUi) {
        reportErr(err, detail || err, {
          phase: "generate",
          nodeId,
          workflowId: String(params.canvasWorkflowId || ""),
          nodeKind: "video_gen",
        });
      }
      return {
        ok: false,
        error: err,
        message: backendStartFailText(err, detail),
      };
    }

    const cfg = loadConfig();
    let port = Number(ready.port) || Number(cfg.port) || DEFAULT_PORT;

    const installDir = cfg.installDir;
    const comfy = comfyDir(installDir);
    const sig = projectSignals(installDir);

    emitProgress({ phase: "generate", nodeId, message: "正在对齐显存（同一模型连续运行会直接复用）…", pct: 4 });

    /* 连续跑同一套权重：先对齐显存（见 prepareModelSlot 头部）——同签名复用、换模型先释放。
       必须在显存预检**之前**：卡上已经躺着同一套权重时，14G 空闲门槛对本次没有意义
       （上一个同款任务刚用它跑过），否则连跑第二单会被自己常驻的权重拒单。
       签名里带上「会改变权重加载方式」的开关（Sage / 低显存注意力 / 权重档位）：改了它们就当成换模型，
       老老实实释放重载一次，别把按旧方式补丁过的权重拿来跑新设置。 */
    const genSlotSig =
      "gen:" +
      (sig.hasRef2va ? "r2v" : "fl2va") +
      ":" +
      normalizeModelTier(cfg.optModelTier) +
      ":" +
      (params.optSageAttn !== false ? "sage" : "nosage") +
      ":" +
      (params.optLowVramAttn !== false ? "lowvram" : "nolowvram");
    const slot = await prepareModelSlot(
      port,
      customWfId ? "wf:" + customWfId : genSlotSig,
      customWfId ? "自建工作流" : "H3 生成（" + (sig.hasRef2va ? "R2V" : "FL2VA") + "）",
      { waitForFreeGb: vramPre.GEN_MIN_FREE_GB },
    );

    /* 显存预检（提交前，生成 / 自建 14G 空闲）：不够就当场拒绝，不提交给 ComfyUI 去卡死。
       forceVram = 用户已在节点确认窗里点过「仍然执行」，只对本次这一跑生效。 */
    let measuredFreeGb = null;
    if (slot.reused) {
      appendConsole("[vram] 同一套权重已在显存里 → 跳过本次显存预检（上一个同款任务已证明这张卡放得下）");
    } else {
      const checked = await ensureVramWithRecycle(port, {
        kind: "gen",
        force: params.forceVram === true,
      });
      port = checked.port;
      const genVram = checked.gate;
      if (!genVram.ok) {
        clearLock();
        appendConsole("[job] reject: 显存不足 —— " + genVram.message);
        emitProgress({ phase: "generate", nodeId, message: genVram.message, error: true, pct: 0 });
        if (!silentUi) {
          reportErr("vram_insufficient", genVram.message, {
            phase: "generate",
            nodeId,
            workflowId: String(params.canvasWorkflowId || ""),
            nodeKind: "video_gen",
          });
        }
        return { ok: false, error: "vram_insufficient", message: genVram.message, gpu: genVram.judge };
      }
      if (genVram.judge && Number.isFinite(Number(genVram.judge.freeGb))) {
        measuredFreeGb = Number(genVram.judge.freeGb);
      }
      appendConsole("[job] vram ok " + vramSummaryText(genVram));
    }

    activeGenerate = { nodeId, abort: false, promptId: "", req: null };
    emitProgress({ phase: "generate", nodeId, message: "准备工作流…", pct: 5 });

    /* 自建工作流：customWorkflowId（H3 库 id）非空 → 走独立执行分支 runCustomWorkflow。
     * 内置 FL2VA / R2V 生成链一字不动（超分 / 补帧已拆到 h3:postProcess，两分支都不再串跑）。 */
    if (customWfId) {
      return await runCustomWorkflow({
        params,
        port,
        installDir,
        comfy,
        wfId: customWfId,
        directGraph,
        freeVramGb: measuredFreeGb,
        onSuccess: () => {
          jobOk = true;
        },
      });
    }
    if (directGraph) {
      return await runCustomWorkflow({
        params,
        port,
        installDir,
        comfy,
        wfId: customWfId,
        directGraph,
        freeVramGb: measuredFreeGb,
        onSuccess: () => {
          jobOk = true;
        },
      });
    }

    /* Sage 必须项：生成前过闸。画布显式关闭 = 已豁免（仍留 warning）；import 未就绪 / kernel
       试跑失败且未豁免 → 当场报错，不把一个必炸的工作流提交给 ComfyUI。 */
    const optSageAttn = params.optSageAttn !== false;
    const sageGate = await resolveSageGateForGenerate(params.sageMode, installDir, optSageAttn);
    if (!sageGate.ok) {
      clearLock();
      appendConsole("[job] reject: " + sageGate.message);
      emitProgress({ phase: "generate", nodeId, message: sageGate.message, error: true, pct: 0 });
      if (!silentUi) {
        reportErr(sageGate.code || "sage_required", sageGate.message, {
          phase: "generate",
          nodeId,
          workflowId: String(params.canvasWorkflowId || ""),
          nodeKind: "video_gen",
        });
      }
      return { ok: false, error: sageGate.code || "sage_required", message: sageGate.message };
    }
    if (sageGate.warn) {
      appendConsole("[generate] " + sageGate.warn);
      emitProgress({ phase: "generate", nodeId, message: sageGate.warn, pct: 4 });
    }
    const sageMode = sageGate.mode;

    const ratio = params.ratio || "16:9";
    /* 输出分辨率档位：480p / 720p / 1080p（1080p 走 RES_1080P_RATIOS + 2.15MP 上限，不被 1280×704 钳掉） */
    const resPick = resolveH3Resolution(ratio, params.outputRes);
    const outRes = resPick.outRes;
    const wh = resPick.wh;
    if (outRes !== "auto" && outRes !== "") {
      appendConsole(
        "[generate] outputRes=" +
          outRes +
          " → " +
          wh[0] +
          "x" +
          wh[1] +
          "（原 " +
          resPick.base[0] +
          "x" +
          resPick.base[1] +
          "）",
      );
    }
    if (resPick.clamped) {
      appendConsole(
        "[generate] 分辨率超档位上限，钳制为 " + wh[0] + "x" + wh[1],
      );
    }
    const duration = Math.max(4, Math.min(15, Number(params.duration) || 5));
    const length = calcLength(duration);
    const mode = params.mode === "fl2va" ? "fl2va" : "r2v";

    const uploaded = { refs: [], videos: [], audios: [] };
    sandboxComfyDir = comfy;
    sandboxUploaded = uploaded;
    if (mode === "fl2va") {
      if (params.firstImage && fs.existsSync(params.firstImage)) {
        uploaded.first = await uploadFileToComfy(port, params.firstImage, "image");
      }
      if (params.lastImage && fs.existsSync(params.lastImage)) {
        uploaded.last = await uploadFileToComfy(port, params.lastImage, "image");
      }
    } else {
      for (const p of params.refImages || []) {
        if (p && fs.existsSync(p)) uploaded.refs.push(await uploadFileToComfy(port, p, "image"));
      }
      for (const p of params.refVideos || []) {
        if (p && fs.existsSync(p)) uploaded.videos.push(await uploadFileToComfy(port, p, "video"));
      }
      for (const p of params.refAudios || []) {
        if (p && fs.existsSync(p)) uploaded.audios.push(await uploadFileToComfy(port, p, "audio"));
      }
    }
    /* 分段衔接（FL2VA / R2V 通用，两种模式的用法见 buildH3Workflow 里的衔接子图注释）：
     * 上一段成片登记进 ComfyUI input —— LoadVideo 只认 input 目录里的文件名。
     * 文件不存在只记一行日志并跳过引导，不报错、不影响本段正常生成。 */
    const chainPath = String(params.chainVideoPath || "").trim();
    if (chainPath) {
      if (fs.existsSync(chainPath)) {
        uploaded.chain = await uploadFileToComfy(port, chainPath, "video");
        appendConsole("[generate] chain source → input/" + uploaded.chain);
      } else {
        appendConsole("[generate] 衔接视频不存在，已跳过段间引导：" + chainPath);
      }
    }

    if (activeGenerate && activeGenerate.abort) throw new Error("cancelled");

    const resolvedModels = resolveInstalledModels(comfy, {
      modelTier: cfg.optModelTier,
      freeVramGb: measuredFreeGb,
    });
    const chosenDit = mode === "r2v" && sig.hasRef2va ? resolvedModels.ref2va : resolvedModels.fl2va;
    const chosenDitTier =
      mode === "r2v" && sig.hasRef2va ? resolvedModels.ref2vaTier : resolvedModels.fl2vaTier;
    const tightVram = Number.isFinite(measuredFreeGb) && measuredFreeGb > 0 && measuredFreeGb < 17;
    const highRes = outRes === "1080p" || (wh[0] * wh[1]) / 1e6 > 1.2;

    const wfParams = {
      mode,
      ditModel: chosenDit,
      vaeVideoModel: resolvedModels.vaeVideo,
      prompt: String(params.prompt || ""),
      width: Number(params.width) || wh[0],
      height: Number(params.height) || wh[1],
      length,
      seed: Number(params.seed) || 0,
      steps: Number(params.steps) || 20,
      sampler: params.sampler || "res_multistep",
      scheduler: params.scheduler || "simple",
      denoise: params.denoise != null ? Number(params.denoise) : 1,
      shiftVideo: params.shiftVideo != null ? Number(params.shiftVideo) : 12,
      shiftAudio: params.shiftAudio != null ? Number(params.shiftAudio) : 3,
      optEasyCache: params.optEasyCache !== false,
      easyReuse: clampNum(params.easyReuse, EASY_SAFE.reuse.min, EASY_SAFE.reuse.max, EASY_SAFE.reuse.value),
      easyStart: clampNum(params.easyStart, EASY_SAFE.start.min, EASY_SAFE.start.max, EASY_SAFE.start.value),
      easyEnd: clampNum(params.easyEnd, EASY_SAFE.end.min, EASY_SAFE.end.max, EASY_SAFE.end.value),
      optLowVramAttn: params.optLowVramAttn !== false,
      /* 显存紧张（<17G 空闲）抬高分块；24G 标配空闲用 head_chunks=2 / seq_threshold=16384 平衡速度与 18-20G 驻留。 */
      lowVramHeadChunks: tightVram
        ? Math.max(6, Number(params.lowVramHeadChunks) || 2)
        : highRes
          ? Math.max(4, Number(params.lowVramHeadChunks) || 2)
          : params.lowVramHeadChunks != null
            ? Number(params.lowVramHeadChunks)
            : 2,
      optChunkFfn: params.optChunkFfn !== false,
      chunkFfnChunks: tightVram
        ? Math.max(3, Number(params.chunkFfnChunks) || 2)
        : params.chunkFfnChunks != null
          ? Number(params.chunkFfnChunks)
          : 2,
      chunkFfnSeqThreshold:
        params.chunkFfnSeqThreshold != null ? Number(params.chunkFfnSeqThreshold) : 16384,
      optVramBarrier: params.optVramBarrier !== false,
      optSageAttn,
      sageMode,
      sageCompile: !!params.sageCompile,
      fps: Number(params.fps) || 24,
      bitDepth: Number(params.bitDepth) || 8,
      videoFormat: params.videoFormat || "auto",
      videoCodec: params.videoCodec || "auto",
      filenamePrefix: params.filenamePrefix || "video/MiniMax_H3",
      refImageSize: params.refImageSize || "match",
      hasRef2va: sig.hasRef2va,
      /* 分段衔接（长视频无缝衔接）：成片走 uploaded.chain，这里只带两个数值参数 */
      chainFrames: params.chainFrames != null ? Number(params.chainFrames) : 22,
      chainDenoise: params.chainDenoise != null ? Number(params.chainDenoise) : 1,
    };
    appendConsole(
      "[generate] 权重=" +
        chosenDit +
        " (" +
        chosenDitTier +
        ") · vae=" +
        resolvedModels.vaeVideo +
        " · head_chunks=" +
        wfParams.lowVramHeadChunks +
        " · ffn_chunks=" +
        wfParams.chunkFfnChunks +
        (tightVram ? "（低显存分块增强）" : ""),
    );

    const clientId = crypto.randomUUID();
    /* 生成只出原生分辨率视频：超分 / 补帧已拆成独立后处理任务
     * （h3:postProcess → video_upscale / video_interp 节点），此处不再串跑后处理。
     * 老画布残留的 postEnabled / postInterp* 字段一律忽略，不报错。 */
    const graphNotes = {};
    const promptGraph = buildH3Workflow(wfParams, uploaded, graphNotes);
    /* 分段衔接在 R2V 下占了第几路参考视频（连满时会顶替 V3）→ 落控制台，绝不静默丢 */
    if (graphNotes.chainVideo) appendConsole("[generate] " + graphNotes.chainVideo);
    const finalVideoMeta = await submitAndWaitComfy(port, clientId, promptGraph, nodeId, "gen", {
      /* r2v 的参考视频同样走 LoadVideo → 优先认图里的 Save* 节点，别抓成输入预览 */
      preferredNodeId: findVideoOutputNodeId(promptGraph),
      forceFresh: params.forceFresh === true,
    });

    let outPath = comfyOutputPath(comfy, finalVideoMeta.filename, finalVideoMeta.subfolder || "");
    sandboxRawOutputPath = outPath;
    /* 调用方没给 outputDir → 兜底复进应用托管目录（画布资产目录 assetDirFor(canvasWorkflowId)，
       拿不到就落数据目录的 asset-tmp）；一律不写应用文件夹。显式传了 outputDir 的调用方一行不动。 */
    let managedWarn = "";
    let exportDir = String(params.outputDir || "").trim();
    if (!exportDir) {
      const m = resolveManagedOutDir(params.canvasWorkflowId, "outputDir");
      exportDir = m.dir;
      managedWarn = m.warn;
      appendConsole("[job] warn " + managedWarn);
    }
    if (exportDir) {
      const preferred =
        String(params.filename || "").trim() ||
        (managedWarn
          ? managedOutBaseName(nodeId, "h3") + (path.extname(finalVideoMeta.filename) || ".mp4")
          : finalVideoMeta.filename);
      outPath = await copyOutputToDir(
        comfy,
        finalVideoMeta.filename,
        finalVideoMeta.subfolder || "",
        exportDir,
        preferred,
      );
    }

    if (activeGenerate && activeGenerate.abort) throw new Error("cancelled");
    if (!outPath || !fs.existsSync(outPath)) {
      throw new Error("output_file_missing: " + (outPath || ""));
    }
    let sz = 0;
    try {
      sz = fs.statSync(outPath).size || 0;
    } catch {}
    if (sz < 64) throw new Error("output_file_empty_or_too_small: " + outPath);

    clearLock();
    activeGenerate = null;
    emitProgress({ phase: "generate", nodeId, message: "完成", pct: 100, done: true });
    appendConsole("[job] ok path=" + outPath + " bytes=" + sz);
    jobOk = true;
    return {
      ok: true,
      path: outPath,
      message: "Saved: " + outPath,
      bytes: sz,
      warnings: managedWarn ? [managedWarn] : [],
    };
  } catch (e) {
    const err = String((e && (e.detail || e.message)) || e);
    const wasCancelled = !!(activeGenerate && activeGenerate.abort) || isCancelLikeErr(err);
    clearLock();
    activeGenerate = null;
    if (wasCancelled) {
      appendConsole("[job] cancelled: " + err);
      emitProgress({ phase: "generate", nodeId, message: "已取消", cancelled: true, pct: 0 });
      return { ok: false, error: "cancelled", cancelled: true, message: "已取消" };
    }
    appendConsole("[job] error: " + err);
    emitProgress({ phase: "generate", nodeId, message: err, error: true, pct: 0 });
    if (!silentUi) {
      reportErr(err, err, {
        phase: "generate",
        nodeId,
        workflowId: String(params.canvasWorkflowId || ""),
        nodeKind: "video_gen",
      });
    }
    return { ok: false, error: err, message: err };
  } finally {
    sandboxProgressHook = null;
    if (activeGenerate && activeGenerate.nodeId === nodeId) { activeGenerate = null; clearLock(); }
    /* 沙箱模式阅后即焚：删掉 ComfyUI input/ 与 output/ 下本次生成的临时副本 */
    if (isSandbox && sandboxComfyDir) {
      try {
        if (sandboxRawOutputPath && fs.existsSync(sandboxRawOutputPath)) fs.unlinkSync(sandboxRawOutputPath);
      } catch {}
      if (sandboxUploaded) {
        const names = []
          .concat(sandboxUploaded.first ? [sandboxUploaded.first] : [])
          .concat(sandboxUploaded.last ? [sandboxUploaded.last] : [])
          .concat(sandboxUploaded.chain ? [sandboxUploaded.chain] : [])
          .concat(sandboxUploaded.refs || [])
          .concat(sandboxUploaded.videos || [])
          .concat(sandboxUploaded.audios || []);
        const inDir = path.join(sandboxComfyDir, "input");
        for (const nm of names) {
          try {
            const fp = path.join(inDir, String(nm || ""));
            if (nm && fs.existsSync(fp)) fs.unlinkSync(fp);
          } catch {}
        }
      }
    }
    /* 服务常驻：同一套生成权重连跑就保持常驻（不卸载 / 不重载），
     * 换模型或本单失败才释放 —— 口径见 prepareModelSlot / finishModelUse 头部。 */
    try {
      const cfg = loadConfig();
      const freePort = Number(cfg.port) || DEFAULT_PORT;
      if (warmSlot.seq !== warmSeq0) await finishModelUse(freePort, jobOk, "H3 生成");
    } catch (e) {
      appendConsole("[job] free warn: " + String((e && e.message) || e));
    }
  }
}

/* ═══════════ 安装后自检（视频类）：把「装好了」证成「真能出片」 ═══════════
 * 编排（谁跑 / 结果落哪 / 等锁排队 / 产物目录 / 往安装窗推进度）全在 plugins/plugin-selfcheck.js，
 * 本宿主只负责这一段业务：要件判据 → 环境体检 → 等全局生成锁 → 真出片 → 校验产物。
 * 档位一律取最低：4 秒（duration 的夹取下限）/ 480p（最小分辨率档）/ 20 步 ——
 * 自检要证明的是「这条链路通」，不是「出一支好片」；更大的档位只是白烧用户几分钟显卡。 */

/** 体检超时：healthCheckInstall 内部会把入参夹到 ≥30s（该函数的 Math.max(30000, …)），
 *  这里给 60s —— `python -m app` 只打印一份环境 JSON，正常几秒就退；
 *  给更长只会让「venv 基座被删」这类必失败的现场把安装窗拖住。 */
const SELFCHECK_HEALTH_TIMEOUT_MS = 60 * 1000;

/**
 * 视频类自检：ok:true = 这台机器**现在**真能出片（插件卡片据此打勾）。
 * 返回体口径见内核头部（{ ok, skipped?, reason?, note?, warnings?, artifacts?, steps?, error? }）；
 * 宿主侧契约：ctx.step({ title, status, detail }) / ctx.log(line) / ctx.waitMediaLock() / ctx.signal.aborted。
 */
async function selfcheckVideo(ctx) {
  const C = ctx || {};
  /* 每一步都写两处：ctx.step 推到安装窗当场看，steps 数组随结论落盘 ——
     用户关了安装窗再打开、或主窗口只看那份结果时，明细还得在（内核只负责把 steps 存下来）。 */
  const steps = [];
  const step = (title, status, detail) => {
    const s = {
      title: String(title || ""),
      status: String(status || "run"),
      detail: detail == null ? "" : String(detail),
    };
    steps.push(s);
    try {
      if (typeof C.step === "function") C.step(s);
    } catch {}
    return s;
  };
  const log = (line) => {
    try {
      if (typeof C.log === "function") C.log(line);
    } catch {}
  };
  const aborted = () => !!(C.signal && C.signal.aborted);
  const outCancelled = () => ({ ok: false, skipped: true, reason: "已取消", steps });

  if (aborted()) return outCancelled();

  /* ── 1. 安装信号：要件都不齐就别往后走（这一步只读文件，不碰后端、不烧显存） ──
   * 安装目录优先取内核给的 ctx.installDir；内核当前的 getInstallDirOf 接线回的是空串
   * （见 main.js 的 initPluginSelfcheck），所以再回落到本宿主自己的 config（loadConfig().installDir）
   * —— 只认 ctx 会把「已经装好」误判成「没装」。
   * 判据用本文件现成的 projectSignals().ready = 脚手架 && ComfyUI venv && 主权重三件齐。 */
  const installDir = String(C.installDir || "").trim() || String(loadConfig().installDir || "").trim();
  const sig = projectSignals(installDir);
  const miss = [];
  if (!installDir) miss.push("还没设过安装目录");
  if (!sig.scaffold) miss.push("脚手架缺失（app / scripts / ComfyUI 都没有）");
  if (!sig.venv) miss.push("ComfyUI\\venv 不在（隔离 venv 未建）");
  if (!sig.models) miss.push("主权重不全（diffusion_models / text_encoders / vae）");
  if (!sig.ready) {
    step("检查安装要件", "skip", miss.join("；"));
    log("[selfcheck] 要件不齐，跳过：" + miss.join("；"));
    return { ok: false, skipped: true, reason: "还没装好（缺要件）", note: miss.join("；"), steps };
  }
  step("检查安装要件", "ok", "脚手架 / venv / 主权重齐备（" + installDir + "）");

  /* ── 2. 环境体检：以 `python -m app` 的退出码为准（文件现成判据，比 .install-ok 那种
   *   「Agent 的一面之词」可信 —— torch / cuda / 依赖这些文件层面看不出来的坑都靠它兜） ── */
  const hc = await healthCheckInstall(installDir, SELFCHECK_HEALTH_TIMEOUT_MS);
  if (!hc.ok) {
    const why = String(hc.reason || "unknown");
    /* 脚本正文进 detail（人要读全），只留尾部，别把整份 JSON 灌进安装窗 */
    const tail = String(hc.out || "").trim().slice(-1500);
    step("环境体检（python -m app）", "fail", why + (tail ? "\n" + tail : ""));
    log("[selfcheck] 体检未通过：" + why);
    return { ok: false, error: "环境体检未通过：" + why + (tail ? "\n" + tail : ""), steps };
  }
  step("环境体检（python -m app）", "ok", "退出码 0");
  if (aborted()) return outCancelled();

  /* ── 3. 等全局生成锁：音视频全局只允许 1 个任务（media-gen-global-lock.js），
   *       自检也是出片，必须排在别人的生成后面，不抢锁也不占着锁干等 ── */
  if (typeof C.waitMediaLock !== "function") {
    step("等待全局生成锁", "fail", "内核没提供 waitMediaLock（版本不匹配）");
    return {
      ok: false,
      error: "自检内核不支持等全局生成锁（waitMediaLock 缺失），请更新应用后重试。",
      steps,
    };
  }
  step("等待全局生成锁", "run", "出片前等锁空闲（有别人在生成就排队）");
  const lock = await C.waitMediaLock();
  if (!lock || lock.ok !== true) {
    const reason = lock && lock.reason === "cancelled" ? "已取消" : "等全局生成锁超时";
    step("等待全局生成锁", "skip", reason);
    log("[selfcheck] " + reason + (lock && lock.message ? "：" + lock.message : ""));
    return { ok: false, skipped: true, reason, steps };
  }
  step("等待全局生成锁", "ok", "锁已空闲");

  /* ── 4. 真出片：走与画布节点完全同一条 generateVideo（只把档位压到最低） ──
   * 产物目录必须用内核给的本次自检目录；拿不到就**不生成** ——
   * generateVideo 在 outputDir 为空时会兜底复进画布资产目录（用户的正经产物区），
   * 自检的临时产物落到那儿，比不测更糟。 */
  const artifactDir = String(C.artifactDir || "").trim();
  if (!artifactDir) {
    step("准备产物目录", "fail", "内核没给自检产物目录（取不到数据目录）");
    return { ok: false, error: "自检产物目录不可用（取不到应用数据目录），本次不生成。", steps };
  }

  /* nodeId 必给：generateVideo 第一件事就是查它，缺了直接 missing_node_id。
     固定前缀 + 时间戳 —— 一眼认得出是自检单，也不会和画布节点 id 撞。 */
  const nodeId = "selfcheck-h3-" + Date.now();
  /* 取消要能真打断这一单：内核的 signal.abort() 会回调 signal.onAbort（它在 abort 里调），
     这里接上本宿主现成的 cancelGenerate(nodeId)（置 abort 标志 + interrupt ComfyUI + 释放锁 + 收尾停后端）。
     只靠 ctx.signal.aborted 轮询的话，用户点了「取消自检」得等整段视频跑完才收手。
     注：全局锁不在这里手工清 —— generateVideo 自己 tryAcquireLock，也自己 clearLock。 */
  if (C.signal && typeof C.signal === "object") {
    C.signal.onAbort = () => {
      try {
        cancelGenerate(nodeId);
      } catch (e) {
        log("[selfcheck] 取消时中断生成失败：" + String((e && e.message) || e));
      }
    };
  }

  step("生成最低档视频", "run", "4 秒 / 480p / 16:9 / 20 步 → 自检目录");
  let res = null;
  try {
    res = await generateVideo({
      nodeId,
      /* prompt 不留空：空提示词会被工作流层当成「没给输入」，自检要看的是这条链路能出片 */
      prompt: "selfcheck: a static gray frame",
      duration: 4, /* 夹取下限 4..15 → 最短的一支（帧数由 calcLength 算） */
      outputRes: "480p", /* 最小分辨率档（短边 480，仍按比例缩放并过 24G 红线钳制） */
      ratio: "16:9",
      steps: 20,
      /* ⚠ 输出路径参数名以 generateVideo 的实现为准：它认的是 outputDir（目录）+ filename（文件名主干），
         **没有** outputPath 这个键；产物落内核给的本次自检目录（绝不写应用文件夹）。 */
      outputDir: artifactDir,
      filename: "selfcheck.mp4",
      /* 自检不属于任何画布：不给画布 id，免得任何兜底分支跑去写画布资产目录 */
      canvasWorkflowId: "",
      /* 不传 mode（默认 r2v，无参考输入即纯文生视频那条链）、不传首末帧 / 参考素材 */
    });
  } catch (e) {
    const msg = String((e && (e.detail || e.message)) || e);
    step("生成最低档视频", "fail", msg);
    log("[selfcheck] 生成抛异常：" + msg);
    return { ok: false, error: "自检生成失败：" + msg, steps };
  }
  if (!res || res.ok !== true) {
    /* 带原文：generateVideo 的 message 里已经有后端 / 工作流那条真实原因，别吞成一句「失败」 */
    const msg = String((res && (res.message || res.error)) || "生成没有回执");
    step("生成最低档视频", "fail", msg);
    log("[selfcheck] 生成失败：" + msg);
    return { ok: false, error: msg, steps };
  }

  /* ── 5. 校验产物：路径存在 + 字节 > 0（generateVideo 里也有这两道，但自检的结论得自己算，
   *        不能只凭对方回了一句 ok） ── */
  const got = String(res.path || "").trim() || join(artifactDir, "selfcheck.mp4");
  let bytes = 0;
  try {
    bytes = fs.statSync(got).size || 0;
  } catch {
    bytes = 0;
  }
  if (!bytes) {
    step("校验产物", "fail", "产物不存在或是空文件：" + got);
    return {
      ok: false,
      error:
        "自检产物不存在或为空（" + got + "），生成回执：" + String(res.message || res.error || "ok"),
      steps,
    };
  }
  step("校验产物", "ok", path.basename(got) + " · " + bytes + " 字节");
  log("[selfcheck] 通过：" + got + "（" + bytes + " 字节）");

  /* 收尾再认一次取消：产物可能已经落盘，但用户中途点了取消 —— 如实报「已取消」，
     产物留在自检目录里（安装窗的「清理自检产物」会连目录一起删），不谎报通过。 */
  if (aborted()) return outCancelled();

  return {
    ok: true,
    artifacts: [{ path: got, label: "自检生成的视频" }],
    steps,
    warnings: Array.isArray(res.warnings) ? res.warnings : [],
  };
}

/* 登记（require 期就登记）：插件卡片的打勾、安装窗的「重新自检 / 取消 / 清理」都按这个 id 查表。
   与 installHost.registerInstallTarget 同一口径：id = PLUGIN_ID，key = "h3"。 */
registerPluginSelfcheck({
  id: PLUGIN_ID,
  key: "h3",
  label: "MiniMax H3 本地视频生成",
  kind: "video",
  check: selfcheckVideo,
});

/* ───────────── 自建 ComfyUI 工作流（任务 2–4） ───────────── */

/** 库实例：应用内注入 dataDir（与 main.js userData 一致） */
function workflowStore() {
  return h3wf.sharedStore(getDataDir());
}

function getComfyModelsDir(installDirOverride) {
  const dir = comfyDir(installDirOverride || loadConfig().installDir);
  return dir ? path.join(dir, "models") : "";
}

/** 根据工作流 id / API 图附着额外依赖模型与已知自定义节点的本地安装状态 */
function enrichWorkflowModelStatus(item, graph, installDirOverride) {
  const o = item && typeof item === "object" ? { ...item } : {};
  const preset = h3Community.getCommunityPreset(o.id);
  const targetGraph = graph || o.graph || null;
  const explicit =
    Array.isArray(o.requiredModels) && o.requiredModels.length
      ? o.requiredModels
      : preset
        ? preset.requiredModels
        : [];
  const specs = h3Community.resolveRequiredModelsForGraph(targetGraph, explicit);
  const comfy = comfyDir(installDirOverride || loadConfig().installDir);
  const modelsDir = getComfyModelsDir(installDirOverride);

  if (specs.length) {
    const chk = h3Community.inspectRequiredModels(
      modelsDir,
      specs.map((s) => s.key),
    );
    o.requiredModels = chk.items.map((it) => ({
      key: it.key,
      filename: it.filename,
      subdir: it.subdir,
      repo: it.repo,
      sizeBytes: it.sizeBytes,
      sizeLabel: it.sizeLabel,
      description: it.description,
      installed: it.installed,
      partialBytes: Number(it.partialBytes) || 0,
    }));
    o.modelsReady = chk.ready;
  } else {
    o.modelsReady = true;
  }

  if (comfy && targetGraph) {
    const nChk = assetDl.inspectRequiredNodePacks(comfy, targetGraph);
    o.requiredNodes = nChk.items;
    o.nodesReady = nChk.ready;
  } else {
    o.requiredNodes = [];
    o.nodesReady = true;
  }

  if (preset && !o.presetMeta) {
    o.presetMeta = {
      category: preset.category,
      categoryLabel: preset.categoryLabel,
      triggerWords: preset.triggerWords.slice(),
    };
  }
  return o;
}

/** 按需检查并自动后台拉取社区工作流或副本所需的自定义节点包与额外模型（LoRA 等，支持进度 + 断点续传） */
async function ensureWorkflowModelsForIdOrGraph({ id, graph, nodeId, signal, installDir, includeNodes = true } = {}) {
  const lib = workflowLibrary();
  const key = String(id || "").trim();
  const rec = key ? lib.get(key) : null;
  const targetGraph = graph || (rec && rec.graph) || null;
  const preset = h3Community.getCommunityPreset(key);
  const explicit =
    (rec && Array.isArray(rec.requiredModels) && rec.requiredModels) ||
    (preset && preset.requiredModels) ||
    [];
  const specs = h3Community.resolveRequiredModelsForGraph(targetGraph, explicit);
  const comfy = comfyDir(installDir || loadConfig().installDir);
  const modelsDir = getComfyModelsDir(installDir);
  const nodeChkPre = includeNodes !== false && comfy && targetGraph ? assetDl.inspectRequiredNodePacks(comfy, targetGraph) : { ready: true, items: [] };
  const missingNodePacks = (nodeChkPre.items || []).filter((it) => !it.installed);

  if (!specs.length && !missingNodePacks.length) {
    return { ok: true, modelsReady: true, nodesReady: true, downloaded: [], skipped: [], items: [] };
  }

  if (specs.length && !modelsDir) {
    return {
      ok: false,
      error: "comfy_models_dir_missing",
      message: "请先在 H3 安装窗口完成插件安装并配置 ComfyUI 目录，再拉取社区额外模型。",
    };
  }

  const pre = specs.length
    ? h3Community.inspectRequiredModels(
        modelsDir,
        specs.map((s) => s.key),
      )
    : { ready: true, items: [] };
  if (pre.ready && !missingNodePacks.length) {
    return {
      ok: true,
      modelsReady: true,
      nodesReady: true,
      downloaded: [],
      skipped: pre.items.map((i) => i.filename),
      items: pre.items,
    };
  }

  const missingNames = [
    ...missingNodePacks.map((i) => i.name),
    ...pre.items.filter((i) => !i.installed).map((i) => i.filename),
  ].join("、");
  appendConsole(`[wf-models] 检测到缺失依赖：${missingNames}，开始后台断点续传拉取…`);
  if (nodeId) {
    emitProgress({
      phase: "generate",
      nodeId,
      message: `正在拉取依赖：${missingNames}…`,
      pct: 7,
    });
  }

  const taskKey = `${PLUGIN_ID}::wf::${key || (nodeId ? "node_" + nodeId : "graph")}`;
  const totalCount = missingNodePacks.length + pre.items.filter((i) => !i.installed).length;
  const label = (rec && rec.title) || (preset && preset.title) || key || "MiniMax-H3 工作流依赖";

  return await comfyConsole.downloadMgr.runTask({
    taskKey,
    pluginId: PLUGIN_ID,
    workflowId: key,
    kind: missingNodePacks.length && !pre.items.some((i) => !i.installed) ? "node" : "model",
    label,
    total: totalCount || 1,
    signal,
    executor: async ({ signal: taskSignal, reportProgress }) => {
      if (missingNodePacks.length && comfy) {
        const nodeRes = await assetDl.ensureCustomNodesDownloaded({
          comfyDir: comfy,
          packs: targetGraph,
          signal: taskSignal,
          onLog: (line) => appendConsole(line),
          onProgress: (ev) => {
            reportProgress({ ...ev, kind: "node" });
            if (nodeId) {
              const mbDone = (ev.receivedBytes / 1024 / 1024).toFixed(1);
              const mbAll = ev.totalBytes > 0 ? (ev.totalBytes / 1024 / 1024).toFixed(1) : "?";
              emitProgress({
                phase: "generate",
                nodeId,
                message: `拉取节点包 ${ev.filename}（${ev.provider} · ${mbDone}/${mbAll} MB · ${ev.pct}%）`,
                pct: Math.min(12, 7 + Math.round(((ev.pct || 0) / 100) * 5)),
              });
            }
          },
        });
        try {
          ensureConcatVideoCompatShim(comfy);
          ensureT8PluginCompat(comfy);
        } catch {}
        comfyRuntime.invalidateOfflineNodeScanCache(comfy);
        if (!nodeRes || !nodeRes.ok) {
          return { ...(nodeRes || { ok: false, error: "node_download_failed" }), modelsReady: pre.ready, nodesReady: false };
        }
      }

      let dl = { ok: true, downloaded: [], skipped: pre.items.map((i) => i.filename), items: pre.items };
      if (specs.length && !pre.ready) {
        dl = await h3Community.ensureModelsDownloaded({
          comfyModelsDir: modelsDir,
          models: specs.map((s) => s.key),
          signal: taskSignal,
          onLog: (line) => appendConsole(line),
          onProgress: (ev) => {
            reportProgress({ ...ev, kind: "model" });
            if (nodeId) {
              const mbDone = (ev.receivedBytes / 1024 / 1024).toFixed(1);
              const mbAll = ev.totalBytes > 0 ? (ev.totalBytes / 1024 / 1024).toFixed(1) : "?";
              emitProgress({
                phase: "generate",
                nodeId,
                message: `拉取额外模型 ${ev.filename}（${ev.provider} · ${mbDone}/${mbAll} MB · ${ev.pct}%）`,
                pct: Math.min(20, 7 + Math.round(((ev.pct || 0) / 100) * 12)),
              });
            }
          },
        });
      }

      if (dl.downloaded && dl.downloaded.length) {
        _objectInfoCache = { port: 0, data: null, at: 0 };
      }
      if (dl.ok && key && typeof comfyConsole.broadcastToMain === "function") {
        try {
          comfyConsole.broadcastToMain("comfy:workflowUpdated", {
            pluginId: PLUGIN_ID,
            workflowId: key,
            title: label,
          });
        } catch {}
      }
      return {
        ...dl,
        modelsReady: !!dl.ok,
        nodesReady: true,
      };
    },
  });
}

/** 内置模板清单：由随包代码现算（不读库里可能过期的副本），只读 */
function builtinTemplateList() {
  const baseList = [
    {
      id: "builtin:fl2va",
      mode: "fl2va",
      title: "内置 FL2VA（模板）",
      notes: "首尾帧：给一张首帧（可选末帧）生成视频。",
      graph: builtinTemplateGraph("fl2va"),
    },
    {
      id: "builtin:r2v",
      mode: "r2v",
      title: "内置 R2V（模板）",
      notes: "多参考：用若干参考图生成视频。",
      graph: builtinTemplateGraph("r2v"),
    },
  ];
  /* 社区精选预设：默认开启 SageAttention + Sol-Attn 稀疏加速（长序列/720p+ 显著提速）与均衡分块 */
  const communityList = h3Community.buildCommunityBuiltinTemplates((presetParams, presetUploaded) =>
    buildH3Workflow(
      Object.assign(
        {
          prompt: "",
          width: 832,
          height: 480,
          length: calcLength(5),
          seed: 0,
          steps: 20,
          sampler: "res_multistep",
          scheduler: "simple",
          denoise: 1,
          optSageAttn: true,
          sageMode: "auto",
          optSparseAttn: true,
          chunkFfnChunks: 2,
          chunkFfnSeqThreshold: 24576,
          optionalFrames: true,
        },
        presetParams || {},
      ),
      presetUploaded || {},
    ),
  );
  return baseList.concat(communityList);
}

/** 三区目录（内置只读 / ComfyUI 只读镜像 / 我的）：库列表与 video_gen 节点共用这一份 */
let _wfLibrary = null;
function workflowLibrary() {
  const store = workflowStore();
  const comfyDir = comfyUserWorkflowsDir() || "";
  if (_wfLibrary && _wfLibrary.store === store) {
    _wfLibrary.setComfyDir(comfyDir);
    return _wfLibrary;
  }
  _wfLibrary = new h3wf.H3WorkflowLibrary({ store, builtins: builtinTemplateList(), comfyDir });
  return _wfLibrary;
}

let _objectInfoCache = { port: 0, data: null, at: 0 };
/** 拉取 ComfyUI /object_info（2 分钟缓存；后端未启动返回 null 而非失败） */
async function fetchObjectInfo(port) {
  const p = Number(port) || DEFAULT_PORT;
  if (_objectInfoCache.port === p && _objectInfoCache.data && Date.now() - _objectInfoCache.at < 120000) {
    return _objectInfoCache.data;
  }
  let data = null;
  try {
    const r = await httpJson("GET", `http://127.0.0.1:${p}/object_info`, null, 30000, { track: false });
    data = r.json && typeof r.json === "object" && !Array.isArray(r.json) ? r.json : null;
  } catch (e) {
    appendConsole("[wf] object_info unavailable: " + String((e && e.message) || e));
    data = null;
  }
  _objectInfoCache = { port: p, data, at: Date.now() };
  return data;
}

/** combo（下拉）字段的落点目录提示：命中就给「请往 ComfyUI/models/<目录> 放文件」的可执行文案。
 *  只覆盖 H3 常用的几类；没命中的字段退回通用文案，不猜目录。 */
const COMBO_FOLDER_HINTS = [
  { re: /文本编码器|text_encoder|clip/i, dir: "text_encoders" },
  { re: /lora/i, dir: "loras" },
  { re: /vae/i, dir: "vae" },
  { re: /放大|upscale|esrgan/i, dir: "upscale_models" },
  { re: /模型|unet|diffusion|checkpoint/i, dir: "diffusion_models" },
];

function comboFolderTip(field) {
  const f = String(field || "");
  for (const h of COMBO_FOLDER_HINTS) {
    if (h.re.test(f)) {
      return (
        "请往 ComfyUI/models/" + h.dir + " 放入至少一个文件" + (h.note ? "（" + h.note + "）" : "") + "，然后刷新"
      );
    }
  }
  return "该字段是必填下拉，请把对应的模型文件放进 ComfyUI 的模型目录（或在 ComfyUI 里刷新）后重试";
}

/** 从 /object_info 的一条输入定义里认出 combo：老式 ["a","b"] 与新式 ["COMBO",{options:[…]}] 都认。
 *  非 combo（"STRING" / "INT" 等）返回 null。 */
function comboOptionsOf(spec) {
  if (!Array.isArray(spec) || !spec.length) return null;
  const meta = h3wf.isPlainObject(spec[1]) ? spec[1] : {};
  const head = spec[0];
  if (Array.isArray(head)) return { options: head.map(String), meta };
  if (typeof head === "string" && head.toUpperCase() === "COMBO") {
    const list = Array.isArray(meta.options) ? meta.options : [];
    return { options: list.map(String), meta };
  }
  return null;
}

/** 必填 combo 空值运行时自愈。
 *  已入列的旧库记录里会残留空串下拉值（面板保存时的默认空值），ComfyUI 会以
 *  「Value not in list」直接拒单；随包 JSON 的修改不会回滚这些已入列记录，所以运行时补一次。
 *  刻意只处理「值 === ""」：非空但不存在的值（模型名拼写错误等）照旧让 ComfyUI 报错，不掩盖真实问题。
 *  返回 { graph, fixed }；某 combo 一个选项都没有时抛可执行的中文错误。 */
function healEmptyComboInputs(graph, objectInfo) {
  const fixed = [];
  if (!objectInfo || !h3wf.isPlainObject(graph)) return { graph, fixed };
  for (const [nid, node] of Object.entries(graph)) {
    const nodeObj = h3wf.isPlainObject(node) ? node : null;
    const cls = nodeObj ? String(nodeObj.class_type || "") : "";
    const inputs = nodeObj && h3wf.isPlainObject(nodeObj.inputs) ? nodeObj.inputs : null;
    const info = cls && h3wf.isPlainObject(objectInfo[cls]) ? objectInfo[cls] : null;
    const infoInput = info && h3wf.isPlainObject(info.input) ? info.input : null;
    if (!inputs || !infoInput) continue;
    const reqSchema = h3wf.isPlainObject(infoInput.required) ? infoInput.required : {};
    const optSchema = h3wf.isPlainObject(infoInput.optional) ? infoInput.optional : {};
    const schema = {
      ...reqSchema,
      ...optSchema,
    };
    for (const [reqField, spec] of Object.entries(reqSchema)) {
      if (reqField in inputs) continue;
      if (Array.isArray(spec) && String(spec[0] || "").toUpperCase() === "STRING") {
        const meta = h3wf.isPlainObject(spec[1]) ? spec[1] : null;
        if (meta && typeof meta.default === "string") {
          inputs[reqField] = meta.default;
          fixed.push({ nodeId: String(nid), classType: cls, field: reqField, to: meta.default });
          appendConsole("[wf] 必填字符串缺省自愈：" + nid + "." + reqField + " → " + JSON.stringify(meta.default));
        }
      }
    }
    for (const [field, raw] of Object.entries(inputs)) {
      const spec = schema[field];
      if (
        typeof raw === "string" &&
        Array.isArray(spec) &&
        String(spec[0] || "").toUpperCase() === "COMFY_DYNAMICCOMBO_V3" &&
        h3wf.isPlainObject(spec[1]) &&
        Array.isArray(spec[1].options)
      ) {
        const keys = spec[1].options
          .map((o) => (typeof o === "string" ? o : o && (o.key || o.name || o.value)))
          .map((s) => String(s || "").trim())
          .filter(Boolean);
        const curTrim = raw.trim();
        if (keys.length && !keys.includes(curTrim)) {
          const curLow = curTrim.toLowerCase();
          const matches = curLow ? keys.filter((k) => k.toLowerCase().startsWith(curLow)) : [];
          if (matches.length === 1) {
            inputs[field] = matches[0];
            fixed.push({ nodeId: String(nid), classType: cls, field, to: matches[0] });
            appendConsole("[wf] 动态下拉版本兼容自愈：" + nid + "." + field + " " + curTrim + " → " + matches[0]);
            continue;
          }
        }
      }
      if (raw !== "") continue;
      const combo = comboOptionsOf(spec);
      if (!combo) continue;
      /* 空串本身就是合法选项（可选下拉）时不动它 */
      if (combo.options.some((o) => String(o).trim() === "")) continue;
      const options = combo.options.filter((o) => String(o).trim() !== "");
      if (!options.length) {
        throw new Error(
          field + " 没有可选模型：" + comboFolderTip(field) + "（节点 " + nid + " · " + cls + "）",
        );
      }
      const def = combo.meta && combo.meta.default != null ? String(combo.meta.default) : "";
      const next = def && options.includes(def) ? def : options[0];
      inputs[field] = next;
      fixed.push({ nodeId: String(nid), classType: cls, field, to: next });
      appendConsole("[wf] 必填下拉空值自愈：" + nid + "." + field + " \"\" → " + next);
    }
  }
  return { graph, fixed };
}

/** /object_info 节点包校验：缺自定义节点 → 警告但不阻断（写入库条目 validation） */
async function validateWorkflowRecord(id) {
  const lib = workflowLibrary();
  const rec = lib.get(String(id || ""));
  if (!rec) return { ok: false, error: "工作流不存在：" + String(id || "") };
  if (!rec.graph) {
    return {
      ok: true,
      status: "skipped",
      message:
        "这条工作流没有可校验的 API 图" +
        (rec.executableReason ? "（" + rec.executableReason + "）" : "") +
        "，跳过节点校验。",
    };
  }
  const cfg = loadConfig();
  const port = Number(cfg.port) || DEFAULT_PORT;
  const info = await fetchObjectInfo(port);
  const checkedAt = new Date().toISOString();
  if (!info) {
    lib.setValidation(rec.id, { status: "skipped", checkedAt, error: "后端未运行，跳过校验" });
    return { ok: true, status: "skipped", message: "后端未运行，跳过校验（警告不阻断）" };
  }
  const graph = rec.graph || {};
  const missingMap = new Map();
  for (const [nid, node] of Object.entries(graph)) {
    const cls = node && node.class_type;
    if (!cls) continue;
    if (!info[cls]) {
      if (!missingMap.has(cls)) missingMap.set(cls, []);
      missingMap.get(cls).push(String(nid));
    }
  }
  const missing = [...missingMap.entries()].map(([class_type, nodeIds]) => ({ class_type, nodeIds }));
  const status = missing.length ? "missing_nodes" : "ok";
  lib.setValidation(rec.id, { status, checkedAt, missing });
  return {
    ok: true,
    status,
    missing,
    message: missing.length
      ? "缺 " + missing.length + " 个节点包：" + missing.map((m) => m.class_type).join("、")
      : "校验通过：全部节点均可识别",
  };
}

/** 自建工作流执行分支（generateVideo 分叉入口）。
 *  单阶段：不追加 4K 超分补帧、不做 24G 钳制、不读 duration/outputRes/post/postEnabled。
 *  抽卡（attempts）/ 进度 / 取消沿用现有链路（activeGenerate + emitProgress + interruptComfy）。 */
async function runCustomWorkflow(ctx) {
  const { params, port, installDir, comfy } = ctx;
  const nodeId = String(params.nodeId || "");
  const lib = workflowLibrary();
  const wfId = String(ctx.wfId || resolveCustomWorkflowId(params) || "").trim();
  const directGraph =
    ctx.directGraph ||
    (params.customWorkflowGraph && typeof params.customWorkflowGraph === "object"
      ? params.customWorkflowGraph
      : null);
  let rec = null;
  if (!directGraph) {
    rec = lib.get(wfId);
    if (!rec) throw new Error(customWorkflowMissingMessage(wfId));
    if (!rec.graph) {
      throw new Error(
        "这条工作流不能直接执行：" + (rec.executableReason || "转不成可执行图") + "请在节点里换一条，或先在库管理窗口「导入副本」后编辑。",
      );
    }
  }
  const graph = directGraph || rec.graph || {};
  const scan = h3wf.scanGraph(graph);
  const wfTitle = (rec && rec.title) || wfId || "compute_custom";

  emitProgress({ phase: "generate", nodeId, message: "加载自建工作流「" + wfTitle + "」…", pct: 6 });

  /* 社区精选工作流或副本若含额外 LoRA 依赖，运行前自动检查并从稳定镜像源按需拉取 */
  const modelAbort = new AbortController();
  if (activeGenerate) activeGenerate.abortController = modelAbort;
  const ensureRes = await ensureWorkflowModelsForIdOrGraph({
    id: wfId,
    graph,
    nodeId,
    installDir,
    signal: modelAbort.signal,
  });
  if (activeGenerate && activeGenerate.abortController === modelAbort) {
    activeGenerate.abortController = null;
  }
  if (!ensureRes || !ensureRes.ok) {
    throw new Error((ensureRes && ensureRes.message) || "社区依赖模型拉取失败");
  }
  if (activeGenerate && activeGenerate.abort) throw new Error("cancelled");

  /* 输出节点：默认取最后一个视频产物；用户可在映射里指定 customOutputNodeId */
  const outPick = h3wf.pickOutputNode(scan, String(params.customOutputNodeId || ""));

  /* 参数映射：节点面板存的自定义表优先；为空时优先用预设 defaultParams，否则回落智能建议映射 */
  let list = [];
  if (Array.isArray(params.wfParams) && params.wfParams.length) {
    const n = h3wf.normalizeParams(params.wfParams, graph);
    if (n.errors.length) throw new Error("工作流参数表无效：" + n.errors[0]);
    list = n.params;
  } else if (rec && Array.isArray(rec.defaultParams) && rec.defaultParams.length) {
    const n = h3wf.normalizeParams(rec.defaultParams, graph);
    list = n.ok ? n.params : scan.suggested;
  } else {
    list = scan.suggested;
  }

  /* 运行时值：面板填写 / 端口注入的 wfParamValues（兼容算力共享传的 wfValues） */
  const values = Object.assign(
    {},
    h3wf.isPlainObject(params.wfParamValues)
      ? params.wfParamValues
      : h3wf.isPlainObject(params.wfValues)
        ? params.wfValues
        : {},
  );
  /* 提示词兜底：自建工作流里那颗文本 / 提示词参数没被映射（节点 wfParams 为空、或映射表里
     没有它）时，端口上接的提示词会被**静默丢掉** —— 现场：内置 FL2VA 模板跑出一条
     prompt="" 的片子，只有翻 /history 才看得出来（用户侧看起来「生成成功」）。
     只在「参数表里确实有文本参数、而它还没有值」时补调用方的提示词，不做别的注入。 */
  {
    const promptText = String(params.prompt == null ? "" : params.prompt).trim();
    if (promptText) {
      const textParam = list.find(
        (p) => p && (String(p.role || "") === "prompt" || String(p.type || "") === "text"),
      );
      const cur = textParam ? String(values[textParam.key] == null ? "" : values[textParam.key]).trim() : "";
      if (textParam && !cur) {
        values[textParam.key] = promptText;
        appendConsole(
          "[wf] 提示词兜底：参数「" + (textParam.label || textParam.key) + "」没有取值，用节点提示词填上",
        );
      }
    }
  }
  const seed =
    params.seed != null && Number.isFinite(Number(params.seed)) ? Number(params.seed) : null;

  /* 素材上传：本机绝对路径 → ComfyUI input 目录文件名 */
  const uploads = h3wf.collectUploads(values, list);
  const uploaded = {};
  for (const u of uploads) {
    if (!fs.existsSync(u.path)) {
      throw new Error("素材文件不存在：" + u.path + "（参数 " + u.key + "）");
    }
    /* 音频参数防呆：MP4 家族容器但没有 soun 轨 → 提交前拦下（ComfyUI 侧只会回
       "No audio stream found in the file." 且不带参数名）。非 MP4 / 无法判定不拦截。 */
    if (u.type === "audio") {
      const sniff = sniffMp4AudioTrack(u.path);
      if (sniff && sniff.isMp4 && !sniff.hasAudio) {
        const hit = list.find((p) => p && p.key === u.key);
        const label = (hit && hit.label) || u.key;
        throw new Error(
          "音频参数「" + label + "」（" + u.key + "）的素材没有音轨：" + u.path +
            "\n该文件是 MP4 家族容器但没有音频轨，后端读不到声音。改接到 视频N 端子，或换含音轨的文件。",
        );
      }
    }
    uploaded[u.key] = await uploadFileToComfy(port, u.path, u.type);
    appendConsole("[wf] uploaded " + u.key + " (" + u.type + ") → " + uploaded[u.key]);
  }

  /* 注入：克隆图不改库内原图；种子统一下发到全部被标 seed 字段（含未提升为参数的） */
  const applied = h3wf.applyMapping(graph, values, list, seed, {
    uploaded,
    seedFields: scan.seedFields,
  });
  if (applied.errors.length) {
    throw new Error(
      "工作流参数注入失败：" +
        applied.errors
          .map((e) => (e.key ? "[" + e.key + "]" : "[?]") + " " + e.error)
          .slice(0, 5)
          .join("；"),
    );
  }
  /* 舞蹈/MV 完整音乐母带分轨自裁剪：未接入 master_audio 时裁剪无用 PainterAudioCut 分支并回接原生音频链路 */
  {
    const g = applied.graph || {};
    if (g["1599"] && g["1599"].class_type === "PainterAudioCut") {
      const audNode = g["1586"];
      const audVal = audNode && h3wf.isPlainObject(audNode.inputs) ? String(audNode.inputs.audio || "").trim() : "";
      const hasMasterAudio = !!(audNode && audVal && !/^__optional_/i.test(audVal));
      if (!hasMasterAudio) {
        for (const node of Object.values(g)) {
          if (!node || !h3wf.isPlainObject(node.inputs)) continue;
          for (const [k, v] of Object.entries(node.inputs)) {
            if (h3wf.isLink(v) && String(v[0]) === "1614" && Number(v[1]) === 0) {
              node.inputs[k] = ["704", 0];
            }
          }
        }
        if (g["43"] && h3wf.isPlainObject(g["43"].inputs)) g["43"].inputs.audio = ["218", 0];
        if (g["1247"] && h3wf.isPlainObject(g["1247"].inputs)) g["1247"].inputs.on_false = ["43", 1];
        if (g["15"] && h3wf.isPlainObject(g["15"].inputs)) {
          g["15"].inputs.initial_value3 = ["1254", 0];
          delete g["15"].inputs.initial_value4;
        }
        if (g["14"] && h3wf.isPlainObject(g["14"].inputs)) {
          delete g["14"].inputs.initial_value4;
        }
        for (const rmId of [
          "1584",
          "1586",
          "1589",
          "1595",
          "1596",
          "1597",
          "1599",
          "1604",
          "1605",
          "1606",
          "1612",
          "1614",
          "1617",
          "1618",
        ]) {
          delete g[rmId];
        }
        appendConsole("[wf] 舞蹈/MV 未接入音乐母带，已自动裁剪节拍切片分支并保持原生音画生成");
      } else if (g["1584"] && h3wf.isPlainObject(g["1584"].inputs) && values.mv_audio_mode !== false) {
        g["1584"].inputs.value = true;
      }
    }
  }
  /* 自建/社区工作流跑 720p/1080p（≥0.65MP）时自动调节 24G 分块护栏，避免 LowVRAM / FFN 峰值显存溢出 */
  {
    const gMap = applied.graph || {};
    const resolvePx = (v) => {
      if (h3wf.isLink(v)) {
        const ref = gMap[String(v[0])];
        if (ref && h3wf.isPlainObject(ref.inputs)) return Number(ref.inputs.value) || 0;
        return 0;
      }
      return Number(v) || 0;
    };
    const hasHighResH3 = Object.values(gMap).some((n) => {
      if (!n || !h3wf.isPlainObject(n.inputs)) return false;
      if (!/MiniMaxH3(ImageToVideo|ReferenceToVideo)/i.test(String(n.class_type || ""))) return false;
      const w = resolvePx(n.inputs.width);
      const h = resolvePx(n.inputs.height);
      return w * h >= 0.65e6;
    });
    if (hasHighResH3) {
      for (const n of Object.values(gMap)) {
        if (!n || !h3wf.isPlainObject(n.inputs)) continue;
        if (n.class_type === "MiniMaxLowVRAMAttention") {
          n.inputs.head_chunks = Math.max(4, Number(n.inputs.head_chunks) || 2);
        } else if (n.class_type === "MiniMaxChunkFeedForward") {
          n.inputs.chunks = Math.max(2, Number(n.inputs.chunks) || 2);
        }
      }
    }
    /* 双采 Sol-Attn 同步：用户在面板调 sparse_attn_*（主落点 1403）时，二采 #1404 同步对齐 */
    if (
      gMap["1403"] &&
      gMap["1403"].class_type === "BlockSparseAttention" &&
      h3wf.isPlainObject(gMap["1403"].inputs) &&
      gMap["1404"] &&
      gMap["1404"].class_type === "BlockSparseAttention" &&
      h3wf.isPlainObject(gMap["1404"].inputs)
    ) {
      for (const sk of ["selection.tau", "start_percent", "extra_tokens", "min_tokens"]) {
        if (gMap["1403"].inputs[sk] !== undefined) gMap["1404"].inputs[sk] = gMap["1403"].inputs[sk];
      }
    }
  }
  const bypassSingleModelNode = (graphObj, targetId) => {
    const node = graphObj && graphObj[targetId];
    const upstream = node && h3wf.isPlainObject(node.inputs) ? node.inputs.model : null;
    if (!h3wf.isLink(upstream)) return false;
    for (const [nid, n] of Object.entries(graphObj)) {
      if (nid === targetId || !n || !h3wf.isPlainObject(n.inputs)) continue;
      for (const [k, v] of Object.entries(n.inputs)) {
        if (h3wf.isLink(v) && String(v[0]) === String(targetId) && Number(v[1]) === 0) {
          n.inputs[k] = upstream.slice();
        }
      }
    }
    delete graphObj[targetId];
    return true;
  };
  {
    const sparseIds = [];
    const lowVramIds = [];
    for (const [nid, n] of Object.entries(applied.graph || {})) {
      if (!n) continue;
      if (n.class_type === "BlockSparseAttention") sparseIds.push(nid);
      else if (n.class_type === "MiniMaxLowVRAMAttention") lowVramIds.push(nid);
    }
    if (sparseIds.length && lowVramIds.length) {
      let skipped = 0;
      for (const lid of lowVramIds) {
        if (bypassSingleModelNode(applied.graph, lid)) skipped++;
      }
      if (skipped > 0) {
        appendConsole("[wf] 检测到 BlockSparseAttention 与 MiniMaxLowVRAMAttention 共存，已自动跳过 LowVRAM 以避免 double_block 冲突");
      }
    }
  }
  {
    const zeroEasyIds = [];
    for (const [nid, n] of Object.entries(applied.graph || {})) {
      if (!n || n.class_type !== "EasyCache" || !h3wf.isPlainObject(n.inputs)) continue;
      if (Number(n.inputs.reuse_threshold) <= 0) zeroEasyIds.push(nid);
    }
    for (const eid of zeroEasyIds) {
      if (bypassSingleModelNode(applied.graph, eid)) {
        appendConsole("[wf] EasyCache 阈值为 0，已跳过步缓存节点");
      }
    }
  }
  if (params.forceOutputPrefix) {
    const safePrefix = String(params.forceOutputPrefix).replace(/[^A-Za-z0-9_\-\/]/g, "_");
    for (const [nid, node] of Object.entries(applied.graph)) {
      if (node && h3wf.isOutputClass && h3wf.isOutputClass(node.class_type) && node.inputs && typeof node.inputs === "object") {
        node.inputs.filename_prefix = `${safePrefix}_${nid}`;
      }
    }
  }

  /* 必填下拉空值自愈：旧库记录里残留的空串 combo 会被 ComfyUI 以「Value not in list」拒单，
     随包 JSON 的修不回滚已入列记录，只能在这里按真实 /object_info 补一次。
     后端未起时 fetchObjectInfo 返回 null → 跳过，保持原有报错路径。 */
  const objectInfo = await fetchObjectInfo(port);
  if (objectInfo) {
    /* 1. ModelPreviewOverrideKJ 可选轻量预览权重兜底：未装 taeh3.safetensors 时自动回退为 none */
    const previewInfo = objectInfo.ModelPreviewOverrideKJ && objectInfo.ModelPreviewOverrideKJ.input;
    const previewTinySpec =
      previewInfo &&
      ((previewInfo.required && previewInfo.required.tiny_vae) ||
        (previewInfo.optional && previewInfo.optional.tiny_vae));
    const previewTinyCombo = comboOptionsOf(previewTinySpec);
    if (previewTinyCombo && previewTinyCombo.options.length) {
      for (const n of Object.values(applied.graph || {})) {
        if (!n || n.class_type !== "ModelPreviewOverrideKJ" || !h3wf.isPlainObject(n.inputs)) continue;
        const tv = String(n.inputs.tiny_vae || "").trim();
        if (tv && tv.toLowerCase() !== "none" && !previewTinyCombo.options.includes(tv)) {
          n.inputs.tiny_vae = "none";
          appendConsole("[wf] 未安装轻量预览权重 " + tv + "，已自动回退为 none");
        }
      }
    }
    const getSpecCombo = (clsName, fieldName) => {
      const clsInfo = objectInfo && objectInfo[clsName];
      const inp = clsInfo && clsInfo.input;
      const spec = inp && ((inp.required && inp.required[fieldName]) || (inp.optional && inp.optional[fieldName]));
      return comboOptionsOf(spec);
    };
    const getSpecComboOptions = (clsName, fieldName) => {
      const combo = getSpecCombo(clsName, fieldName);
      return combo && Array.isArray(combo.options) ? combo.options : [];
    };
    const matchOptionByBase = (options, rawName) => {
      const clean = String(rawName || "").trim();
      if (!clean || !Array.isArray(options) || !options.length) return "";
      if (options.includes(clean)) return clean;
      const wantBase = path.basename(clean.replace(/\\/g, "/")).toLowerCase();
      if (!wantBase) return "";
      return options.find((o) => path.basename(String(o || "").replace(/\\/g, "/")).toLowerCase() === wantBase) || "";
    };

    /* 2. 严格校验核心模型权重（禁止跨模型/降级替代；仅本机非沙箱 builtin 标准官方底座可按量化档选 w6a8 / int8_vae） */
    {
      const isBuiltinLocal = String(wfId || "").startsWith("builtin:") && params.sandboxMode !== true;
      const cfgTier = normalizeModelTier(loadConfig().optModelTier);
      const freeGb = Number(ctx.freeVramGb);
      const resolved = resolveInstalledModels(comfy, { modelTier: cfgTier, freeVramGb: freeGb });
      const preferLowVram =
        isBuiltinLocal &&
        (cfgTier === "w6a8" || (cfgTier === "auto" && Number.isFinite(freeGb) && freeGb > 0 && freeGb < 20));
      const missingCoreWeights = [];
      const seenMissing = new Set();
      const pushMissingWeight = (subdir, rawVal) => {
        const fname = path.basename(String(rawVal || "").replace(/\\/g, "/")).trim() || String(rawVal || "").trim();
        if (!fname) return;
        const k = `${subdir}:${fname.toLowerCase()}`;
        if (seenMissing.has(k)) return;
        seenMissing.add(k);
        missingCoreWeights.push({ subdir, filename: fname });
      };

      const unetCombo = getSpecCombo("UNETLoader", "unet_name");
      if (unetCombo && Array.isArray(unetCombo.options)) {
        let warnedLowFree = false;
        for (const n of Object.values(applied.graph || {})) {
          if (!n || n.class_type !== "UNETLoader" || !h3wf.isPlainObject(n.inputs)) continue;
          const curUnet = String(n.inputs.unet_name || "").trim();
          if (!curUnet) continue;
          if (preferLowVram && (curUnet === MODELS.ref2va || curUnet === MODELS.fl2va)) {
            const w6Candidate = curUnet === MODELS.ref2va ? MODELS_LOW_VRAM.ref2va : MODELS_LOW_VRAM.fl2va;
            const w6Hit = w6Candidate ? matchOptionByBase(unetCombo.options, w6Candidate) : "";
            if (w6Hit) {
              if (curUnet !== w6Hit) {
                n.inputs.unet_name = w6Hit;
                appendConsole(
                  "[wf] 省显存档位/空闲显存不足 20G（" +
                    (Number.isFinite(freeGb) ? freeGb.toFixed(1) + "G" : cfgTier) +
                    "），已自动切换 16G 轻量量化同源权重：" +
                    w6Hit +
                    "（14.9G，防 PCIe 权重换页）",
                );
              }
              continue;
            }
          }
          const matchedUnet = matchOptionByBase(unetCombo.options, curUnet);
          if (!matchedUnet) {
            pushMissingWeight("diffusion_models", curUnet);
            continue;
          }
          n.inputs.unet_name = matchedUnet;
          if (
            Number.isFinite(freeGb) &&
            freeGb > 0 &&
            freeGb < 20 &&
            !/w6a8/i.test(matchedUnet) &&
            !warnedLowFree
          ) {
            warnedLowFree = true;
            appendConsole(
              "[wf] 提示：当前空闲显存 " +
                freeGb.toFixed(1) +
                "G < 20G，运行 20G DiT 可能触发每步 PCIe 权重换页变慢；建议关闭占卡程序或预留更多空闲显存",
            );
          }
        }
      }

      const vaeCombo = getSpecCombo("VAELoader", "vae_name");
      if (vaeCombo && Array.isArray(vaeCombo.options)) {
        for (const n of Object.values(applied.graph || {})) {
          if (!n || n.class_type !== "VAELoader" || !h3wf.isPlainObject(n.inputs)) continue;
          const curVae = String(n.inputs.vae_name || "").trim();
          if (!curVae) continue;
          if (isBuiltinLocal && resolved.vaeVideoTier === "int8" && curVae === MODELS.vaeVideo) {
            const int8VaeHit = matchOptionByBase(vaeCombo.options, MODELS_LOW_VRAM.vaeVideo);
            if (int8VaeHit) {
              n.inputs.vae_name = int8VaeHit;
              appendConsole("[wf] 已自动使用同源轻量高速视频 VAE：" + int8VaeHit);
              continue;
            }
          }
          const matchedVae = matchOptionByBase(vaeCombo.options, curVae);
          if (!matchedVae) {
            pushMissingWeight("vae", curVae);
            continue;
          }
          n.inputs.vae_name = matchedVae;
        }
      }

      const clipCombo = getSpecCombo("CLIPLoader", "clip_name");
      if (clipCombo && Array.isArray(clipCombo.options)) {
        for (const n of Object.values(applied.graph || {})) {
          if (!n || n.class_type !== "CLIPLoader" || !h3wf.isPlainObject(n.inputs)) continue;
          const curClip = String(n.inputs.clip_name || "").trim();
          if (!curClip) continue;
          const matchedClip = matchOptionByBase(clipCombo.options, curClip);
          if (!matchedClip) {
            pushMissingWeight("text_encoders", curClip);
            continue;
          }
          n.inputs.clip_name = matchedClip;
        }
      }

      if (missingCoreWeights.length) {
        const desc = missingCoreWeights
          .map((m) => `${m.filename} (ComfyUI/models/${m.subdir}/)`)
          .join("、");
        const msg =
          `工作流缺少必需模型权重，已中止执行（禁止降级替代，以免生成结果偏离预期）：${desc}。` +
          `请在工作流设置或算力分发面板点击「拉取依赖 / 补齐权重」自动下载，或手动将对应权重放入上述目录后重试。`;
        appendConsole("[wf] " + msg);
        throw new Error(msg);
      }
    }
    for (const [nid, n] of Object.entries(applied.graph || {})) {
      if (!n || n.class_type !== "BlockSparseAttention") continue;
      if (!objectInfo.BlockSparseAttention) {
        if (bypassSingleModelNode(applied.graph, nid)) {
          appendConsole("[wf] 当前后端不含 BlockSparseAttention，已自动回退稠密注意力");
        }
        continue;
      }
      const bsaSpec =
        objectInfo.BlockSparseAttention.input &&
        ((objectInfo.BlockSparseAttention.input.required && objectInfo.BlockSparseAttention.input.required.selection) ||
          (objectInfo.BlockSparseAttention.input.optional && objectInfo.BlockSparseAttention.input.optional.selection));
      if (
        Array.isArray(bsaSpec) &&
        h3wf.isPlainObject(bsaSpec[1]) &&
        Array.isArray(bsaSpec[1].options) &&
        h3wf.isPlainObject(n.inputs) &&
        typeof n.inputs.selection === "string"
      ) {
        const keys = bsaSpec[1].options
          .map((o) => (typeof o === "string" ? o : o && (o.key || o.name || o.value)))
          .map((s) => String(s || "").trim())
          .filter(Boolean);
        const cur = n.inputs.selection.trim();
        if (keys.length && !keys.includes(cur)) {
          const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
          const curNorm = norm(cur);
          const curHead = cur.toLowerCase().split(/\s|\(/)[0];
          const hit = keys.find((k) => {
            const kLow = k.toLowerCase();
            return norm(k) === curNorm || (curHead && kLow.startsWith(curHead)) || kLow.includes("sol");
          });
          if (hit) {
            n.inputs.selection = hit;
            appendConsole("[wf] BlockSparseAttention.selection 已按后端 schema 对齐为 " + hit);
          }
        }
      }
    }

    /* 可选 T8 语义桥接自愈：节点或权重未安装时自动旁路，不阻断社区预设与共享任务 */
    {
      const t8Models = getSpecComboOptions("MiniMaxH3SemanticBridgeConfigT8", "model_name");
      const hasT8Nodes = !!(objectInfo.MiniMaxH3SemanticBridgeConfigT8 && objectInfo.MiniMaxH3SemanticBridgeApplyT8);
      for (const nid of Object.keys(applied.graph || {})) {
        const n = applied.graph[nid];
        if (!n || n.class_type !== "MiniMaxH3SemanticBridgeApplyT8" || !h3wf.isPlainObject(n.inputs)) continue;
        const cfgId = h3wf.isLink(n.inputs.semantic_bridge) ? String(n.inputs.semantic_bridge[0]) : "";
        const cfgNode = cfgId ? applied.graph[cfgId] : null;
        const rawModel =
          cfgNode && h3wf.isPlainObject(cfgNode.inputs) ? String(cfgNode.inputs.model_name || "").trim() : "";
        const matchedModel = hasT8Nodes ? matchOptionByBase(t8Models, rawModel) : "";
        if (hasT8Nodes && matchedModel && cfgNode && h3wf.isPlainObject(cfgNode.inputs)) {
          cfgNode.inputs.model_name = matchedModel;
          continue;
        }
        const isOptionalT8 =
          !!(n._meta && n._meta.mtnode_optional_t8) ||
          !!(cfgNode && cfgNode._meta && cfgNode._meta.mtnode_optional_t8) ||
          String(wfId || "").startsWith("builtin:");
        if (isOptionalT8 && h3wf.isLink(n.inputs.conditioning)) {
          const upstreamCond = n.inputs.conditioning.slice();
          for (const [cid, cn] of Object.entries(applied.graph)) {
            if (cid === nid || !cn || !h3wf.isPlainObject(cn.inputs)) continue;
            for (const [k, v] of Object.entries(cn.inputs)) {
              if (h3wf.isLink(v) && String(v[0]) === String(nid) && Number(v[1]) === 0) {
                cn.inputs[k] = upstreamCond.slice();
              }
            }
          }
          delete applied.graph[nid];
          if (cfgId && applied.graph[cfgId]) {
            const stillUsed = Object.values(applied.graph).some(
              (cn) =>
                cn &&
                h3wf.isPlainObject(cn.inputs) &&
                Object.values(cn.inputs).some((v) => h3wf.isLink(v) && String(v[0]) === cfgId),
            );
            if (!stillUsed) delete applied.graph[cfgId];
          }
          appendConsole("[wf] 未安装可选 T8 语义桥接节点/权重，已自动跳过");
        }
      }
    }

    /* LoRA 路径自适应匹配（兼容子目录 / basename）+ 可选/回退 LoRA 无感降级 */
    {
      const stdLoraOpts = getSpecComboOptions("LoraLoaderModelOnly", "lora_name");
      const t8AdvLoraOpts = getSpecComboOptions("MiniMaxH3LoRACompatibilityLoaderT8Advanced", "lora_name");
      const hasT8Adv = !!objectInfo.MiniMaxH3LoRACompatibilityLoaderT8Advanced;
      for (const nid of Object.keys(applied.graph || {})) {
        const n = applied.graph[nid];
        if (!n || !h3wf.isPlainObject(n.inputs)) continue;
        if (n.class_type !== "LoraLoaderModelOnly" && n.class_type !== "MiniMaxH3LoRACompatibilityLoaderT8Advanced") {
          continue;
        }
        const curName = String(n.inputs.lora_name || "").trim();
        if (n.class_type === "MiniMaxH3LoRACompatibilityLoaderT8Advanced" && !hasT8Adv) {
          const stdHit = matchOptionByBase(stdLoraOpts, curName);
          if (stdHit) {
            n.class_type = "LoraLoaderModelOnly";
            n.inputs = {
              model: n.inputs.model,
              lora_name: stdHit,
              strength_model: n.inputs.strength_model,
            };
            appendConsole("[wf] T8 高级 LoRA 节点未加载，已自动切换为标准 LoraLoaderModelOnly：" + stdHit);
            continue;
          }
        } else {
          const optsForNode = n.class_type === "MiniMaxH3LoRACompatibilityLoaderT8Advanced" ? t8AdvLoraOpts : stdLoraOpts;
          const primaryHit = matchOptionByBase(optsForNode, curName);
          if (primaryHit) {
            n.inputs.lora_name = primaryHit;
            continue;
          }
        }
        const meta = n._meta && h3wf.isPlainObject(n._meta) ? n._meta : null;
        const fbName = meta && meta.mtnode_fallback_lora ? String(meta.mtnode_fallback_lora).trim() : "";
        const fbHit = fbName ? matchOptionByBase(stdLoraOpts, fbName) : "";
        if (fbHit) {
          n.class_type = "LoraLoaderModelOnly";
          n.inputs = {
            model: n.inputs.model,
            lora_name: fbHit,
            strength_model: n.inputs.strength_model,
          };
          appendConsole("[wf] 可选 LoRA " + curName + " 未安装，已自动回退到公开权重 " + fbHit);
          continue;
        }
        if (meta && meta.mtnode_optional_lora === true) {
          if (bypassSingleModelNode(applied.graph, nid)) {
            appendConsole("[wf] 可选局部 LoRA " + curName + " 未安装，已自动跳过");
          }
        }
      }
    }

    const healed = healEmptyComboInputs(applied.graph, objectInfo);
    if (healed.fixed.length) {
      appendConsole("[wf] 空值下拉已按后端 schema 自愈 " + healed.fixed.length + " 处");
    }
  } else {
    appendConsole("[wf] 后端未起，跳过硬填下拉空值自愈");
  }

  if (activeGenerate && activeGenerate.abort) throw new Error("cancelled");
  const clientId = crypto.randomUUID();
  const res = await submitAndWaitComfy(port, clientId, applied.graph, nodeId, "custom", {
    collect: true,
    preferredNodeId: outPick.nodeId || "",
    workflowTitle: wfTitle,
    forceFresh: params.forceFresh === true,
  });
  const meta = res && res.videoMeta;
  if (!meta) {
    const counts = {};
    for (const f of (res && res.collected) || []) counts[f.kind] = (counts[f.kind] || 0) + 1;
    throw new Error(
      "工作流跑了但没有拿到产物" +
        (Object.keys(counts).length
          ? "（收到 " +
            Object.keys(counts)
              .map((k) => k + "×" + counts[k])
              .join("，") +
            "，但都不是可保存的视频/动图；可直接在 ComfyUI 输出目录找回）"
          : "（图中没有 Save* 输出节点）"),
    );
  }

  /* 产物拷贝：真实扩展名（.mp4/.webp/.gif…），取不到回退 .mp4；重名自动序号 */
  let outPath = comfyOutputPath(comfy, meta.filename, meta.subfolder || "");
  const exportDir = String(params.outputDir || "").trim();
  if (exportDir) {
    const preferred = String(params.filename || "").trim() || meta.filename;
    outPath = await copyOutputToDir(comfy, meta.filename, meta.subfolder || "", exportDir, preferred);
  }
  if (!outPath || !fs.existsSync(outPath)) throw new Error("output_file_missing: " + (outPath || ""));
  let sz = 0;
  try {
    sz = fs.statSync(outPath).size || 0;
  } catch {}
  if (sz < 64) throw new Error("output_file_empty_or_too_small: " + outPath);

  const outputsMeta = [];
  for (const f of (res && res.collected) || []) {
    const fSrc = comfyOutputPath(comfy, f.filename, f.subfolder || "");
    if (fSrc && fs.existsSync(fSrc)) {
      const fDest = exportDir ? await copyOutputToDir(comfy, f.filename, f.subfolder || "", exportDir, f.filename) : fSrc;
      outputsMeta.push({
        key: "out_" + (f.nodeId || outputsMeta.length),
        label: f.nodeTitle || f.classType || "输出",
        kind: f.kind === "video" || /\.(mp4|webm|mov|gif)$/i.test(f.filename || "") ? "video" : f.kind === "audio" ? "audio" : "image",
        nodeId: String(f.nodeId || ""),
        path: fDest,
      });
    }
  }
  if (!outputsMeta.length) {
    outputsMeta.push({ key: "out_0", label: "输出", kind: "video", nodeId: String(outPick.nodeId || ""), path: outPath });
  }

  activeGenerate = null;
  clearLock();
  if (typeof ctx.onSuccess === "function") ctx.onSuccess();
  emitProgress({ phase: "generate", nodeId, message: "完成", pct: 100, done: true });
  appendConsole("[job] custom ok path=" + outPath + " bytes=" + sz);
  return { ok: true, path: outPath, outputs: outputsMeta, message: "Saved: " + outPath, bytes: sz };
}

/** 「内置图另存为自定义工作流」：用 buildH3Workflow 生成内置 fl2va / r2v 的 API 图，入库存为模板。 */
function builtinTemplateGraph(mode) {
  const m = mode === "r2v" ? "r2v" : "fl2va";
  const params = {
    mode: m,
    prompt: "",
    width: 1280,
    height: 704,
    length: calcLength(5),
    seed: 0,
    steps: 20,
    sampler: "res_multistep",
    scheduler: "simple",
    denoise: 1,
    optSageAttn: true,
    sageMode: "auto",
    lowVramHeadChunks: 2,
    chunkFfnChunks: 2,
    chunkFfnSeqThreshold: 16384,
  };
  return buildH3Workflow(params, {});
}

/** 「内置模板 → 我的工作流」：现算的只读模板另存一份可编辑副本（不再往库里写 template 记录） */
async function templateToWorkflow(mode) {
  const raw = String(mode || "").trim().toLowerCase();
  const m = raw === "r2v" ? "r2v" : "fl2va";
  return workflowLibrary().duplicateToMine("builtin:" + m);
}

async function forceKillBackend(reason) {
  const why = String(reason || "release_gpu");
  appendConsole("[force-kill] " + why + " — 结束后端进程以释放显存");
  if (activeGenerate) activeGenerate.abort = true;
  killActiveStreamJobs("force_kill:" + why);
  destroyActiveGenerateReq();
  clearLock();
  activeGenerate = null;
  try {
    await stopBackend();
  } catch (e) {
    appendConsole("[force-kill] stop warn: " + String((e && e.message) || e));
  }
  emitProgress({
    phase: "generate",
    nodeId: "",
    message: "已强制结束后端以释放显存（下次执行节点会重新启动）",
    error: true,
    forceKilled: true,
  });
  return { ok: true, killed: true, reason: why };
}

/**
 * 显存释放钩子（给主进程 local-model-vram.js 的统一编排用，见该文件头部口径）：
 *   · soft = **只卸模型、保留 ComfyUI 常驻** —— abort 在途生成 + 清中断 / 队列残留 +
 *     POST /free {unload_models, free_memory}，下一单直接复用服务（加载最快）；
 *   · hard = 停后端进程树（预留：软释放后显存仍被占着时由编排器升级）。
 * 这两步都绕开 wantRunning —— 释放不等于用户按了「停止」，下次任务 ensureBackendReadyForJob 自行拉起。
 * keepWarmMs：同一插件连续运行时收尾**不卸载**（复用已加载的 DiT / VAE，见 prepareModelSlot 头部）；
 * 窗口到期、别的后端要显存、或顶栏手动释放时才真放 —— 不会长期霸占显存。
 */
function vramHooks() {
  const curPort = () => Number(loadConfig().port) || DEFAULT_PORT;
  return {
    host: "h3",
    port: DEFAULT_PORT,
    keepWarmMs: H3_WARM_IDLE_MS,
    isRunning: () => backendRunning() || comfyHostAlive(),
    isLoaded: () => backendRunning() || comfyHostAlive(),
    isBusy: () => {
      if (activeGenerate) return true;
      const l = refreshStaleLock();
      return !!(l && l.host === "h3");
    },
    soft: async (reason) => {
      const port = curPort();
      appendConsole("[vram] 释放 ComfyUI 显存（" + String(reason || "release") + "）：中断残留 + 卸载全部模型，服务保留");
      if (activeGenerate) activeGenerate.abort = true;
      killActiveStreamJobs("vram_soft");
      destroyActiveGenerateReq();
      await interruptComfy(port, "");
      await comfyFreeModels(port);
      return { ok: true, mode: "comfy_free" };
    },
    hard: async (reason) => {
      appendConsole("[vram] 停 H3 后端进程（" + String(reason || "release") + "）后由下次任务自行拉起");
      await stopBackend();
      return { ok: true, mode: "stop_backend" };
    },
  };
}

/* ComfyUI 服务是否在应答（外置 / 复用进程也算在跑）：释放前用它兜住「pid 台账为空但服务在」的情况 */
async function comfyHostAlive() {
  try {
    return await probeComfy(curPortSafe());
  } catch {
    return false;
  }
}
function curPortSafe() {
  try {
    return Number(loadConfig().port) || DEFAULT_PORT;
  } catch {
    return DEFAULT_PORT;
  }
}

function cancelGenerate(nodeId) {
  const cfg = loadConfig();
  const port = Number(cfg.port) || DEFAULT_PORT;
  let promptId = "";
  let nid = String(nodeId || "");
  if (activeGenerate && (!nodeId || activeGenerate.nodeId === nodeId)) {
    activeGenerate.abort = true;
    promptId = activeGenerate.promptId || "";
    nid = nid || activeGenerate.nodeId || "";
    if (typeof activeGenerate.streamKill === "function") {
      try {
        activeGenerate.streamKill("user_cancel");
      } catch {}
    }
    interruptComfy(port, promptId).catch(() => {});
    destroyActiveGenerateReq();
  } else {
    interruptComfy(port, "").catch(() => {});
  }
  killActiveStreamJobs("user_cancel", nodeId || "");
  releaseLock(nodeId);
  setTimeout(() => {
    forceKillBackend("user_cancel").catch(() => {});
  }, 400);
  emitProgress({
    phase: "generate",
    nodeId: nid,
    message: "已取消（正在结束后端）",
    cancelled: true,
  });
  appendConsole("[cancel] generate cancelled node=" + (nid || "?") + " → stop backend");
  return { ok: true, forceKillScheduled: true };
}

/** Console 停靠面板开合时的窗口边界（纯函数，可单测）。
 *  delta > 0 = 往左撑开 delta 像素（右边缘不动 → 主列看着一点没挪）；delta < 0 = 收回。
 *  左边贴到屏幕边缘时改往右长（还是放不下才让主列变窄），总宽永不低于 minW。 */
function paneShiftBounds(b, wa, delta, minW) {
  const floor = Math.max(1, Number(minW) || 1);
  let x = b.x - delta;
  let width = b.width + delta;
  if (width < floor) {
    x -= floor - width;
    width = floor;
  }
  const minX = wa.x;
  const maxRight = wa.x + wa.width;
  if (x < minX) {
    /* 左边放不下：x 锁到工作区左缘，能往右长多少就往右长（主列才不会被吃掉） */
    x = minX;
    width = Math.min(Math.max(floor, b.width + delta), Math.max(floor, maxRight - minX));
  }
  if (x + width > maxRight) width = Math.max(floor, maxRight - x);
  return {
    x: Math.round(x),
    y: Math.round(b.y),
    width: Math.round(width),
    height: Math.round(b.height),
  };
}

/** h3:setConsolePane：页面左侧那块 Console 面板开 / 关时，宿主把窗口按同宽度往左挪，
 *  于是面板看着「钉」在窗口左边、与窗口等高，而右侧主列一格都没动。
 *  记两个数：want（面板要的宽度）与 applied（真撑开了多少，可能被屏幕边缘钳小）；
 *  收起时按 applied 还回去 → 往返恒等，且同状态重复下发零位移（界面会因 reload 重报）。 */
function setConsolePane(opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  const win = consoleWin && !consoleWin.isDestroyed() ? consoleWin : null;
  if (!win) return { ok: false, error: "no_window" };
  const width = Math.max(
    CONSOLE_PANE_W,
    Math.min(CONSOLE_PANE_MAX_W, Number(o.width) || CONSOLE_PANE_W),
  );
  const open = !!o.open;
  const want = open ? width : 0;
  if (want === consolePaneW) {
    return {
      ok: true,
      open,
      paneWidth: consolePaneW,
      applied: consolePaneApplied,
      width: win.getBounds().width,
    };
  }
  const b0 = win.getBounds();
  const delta = want > consolePaneW ? want - consolePaneW : -consolePaneApplied;
  let b = b0;
  try {
    if (win.isMaximized()) {
      win.unmaximize();
      b = win.getBounds();
    }
  } catch {}
  const wa = screen.getDisplayMatching(b).workArea;
  const next = paneShiftBounds(b, wa, delta, CONSOLE_WIN_MIN_W);
  try {
    win.setBounds(next);
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
  consolePaneW = want;
  consolePaneApplied = Math.max(0, next.width - b.width);
  return { ok: true, open, paneWidth: consolePaneW, applied: consolePaneApplied, bounds: next };
}

/** ComfyUI 编辑界面地址（后端只监听 127.0.0.1，同机浏览器直接打开即可）。 */
function comfyUiUrl(port) {
  return `http://127.0.0.1:${Number(port) || DEFAULT_PORT}/`;
}

/** 「ComfyUI 编辑界面」的后台启动作业（见 openComfyUiInBrowser）：
 *  running=true 表示正有一轮后端启动在跑；error 是上一轮失败原因（空串 = 没有错误）。 */
let comfyOpenJob = { running: false, url: "", startedAt: 0, error: "" };

/** 推一次启动作业状态给管理窗（窗口没开就只留状态，界面下次 refresh 从 statusForUi 读）。 */
function pushComfyOpen(patch) {
  comfyOpenJob = Object.assign({}, comfyOpenJob, patch || {});
  if (!(consoleWin && !consoleWin.isDestroyed())) return;
  try {
    consoleWin.webContents.send("h3:comfyOpenChanged", Object.assign({}, comfyOpenJob));
  } catch {}
}

/** 一键在浏览器打开 ComfyUI 编辑界面。
 *  默认只探活不启动（用户可能只是想看一眼图）；opts.start = true 才拉起后端再打开。
 *  注意：start 分支**不再同步等后端就绪** —— 后端冷启动要几分钟（加载模型），以前点击后
 *  按钮就干等在那儿、用户体感是「点了很久才进得去」。现在点击立刻返回 starting=true，
 *  后端在后台起，就绪后自己把浏览器打开，并把每一步推进管理窗（失败也推，能重试）。 */
async function openComfyUiInBrowser(opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  const cfg = loadConfig();
  const port = Number(cfg.port) || DEFAULT_PORT;
  let p = port;
  if (o.start) {
    const url0 = comfyUiUrl(port);
    /* 已经有一轮在跑：不重复起进程，也不重复打开（连点 / 两个入口同时点都走这里） */
    if (comfyOpenJob.running) {
      return { ok: true, starting: true, reuse: true, url: comfyOpenJob.url || url0 };
    }
    pushComfyOpen({ running: true, url: url0, startedAt: Date.now(), error: "" });
    appendConsole("[comfy-ui] 收到打开请求：后台启动后端，就绪后自动打开 " + url0);
    (async () => {
      try {
        const r = await startBackend();
        if (!r || !r.ok) {
          const err = String((r && (r.error || r.message)) || "backend_start_failed");
          appendConsole("[comfy-ui] 后台启动后端失败：" + err);
          pushComfyOpen({ running: false, error: err });
          return;
        }
        const realPort = Number(r.port) || port;
        const url = comfyUiUrl(realPort);
        try {
          await shell.openExternal(url);
          appendConsole("[comfy-ui] opened " + url + "（后台启动完成）");
          pushComfyOpen({ running: false, url, error: "" });
        } catch (e) {
          const err = String((e && e.message) || e);
          appendConsole("[comfy-ui] openExternal failed: " + err);
          pushComfyOpen({ running: false, url, error: err });
        }
      } catch (e) {
        const err = String((e && e.message) || e);
        appendConsole("[comfy-ui] 后台启动异常：" + err);
        pushComfyOpen({ running: false, error: err });
      }
    })();
    return { ok: true, starting: true, url: url0 };
  }
  if (!(await probeComfy(port))) {
    return { ok: false, error: "backend_not_running", url: comfyUiUrl(port) };
  }
  const url = comfyUiUrl(p);
  try {
    await shell.openExternal(url);
    appendConsole("[comfy-ui] opened " + url);
    return { ok: true, url, started: false };
  } catch (e) {
    const err = String((e && e.message) || e);
    appendConsole("[comfy-ui] openExternal failed: " + err);
    return { ok: false, error: err, url };
  }
}

/* ───────────── 「打开该模板进 ComfyUI 编辑」：管理窗内嵌编辑器视图（宿主侧） ───────────── */

/* 编辑器视图的最小可用尺寸：ComfyUI 画布比插件面板吃面积，420 宽的窗看着就是块砖。 */
const WF_EDITOR_MIN_W = 1120;
const WF_EDITOR_MIN_H = 760;

/* 进入编辑器视图前的窗口边界（null = 当前不在编辑器视图）；关闭时原样还回去。 */
let wfEditorSnapshot = null;
/* 编辑器视图状态：真源只在宿主。渲染层那块 persistent 浮层（内嵌 iframe）只是这份状态的容器，
   只能由用户点浮层上的「✕ / 关闭」显式关掉 —— 一律不做「点外部即关」。 */
let wfEditorView = { open: false, url: "", id: "", title: "", file: "", loading: false, loaded: false, error: "", hint: "" };

/** ComfyUI 的用户工作流目录（<ComfyUI>/user/default/workflows）；没装 / 没设目录返回 ""。
 *  先看后端 pid 记的 installDir（可能是复用的外部实例），再回落到配置里的安装目录。 */
function comfyUserWorkflowsDir() {
  const cfg = loadConfig();
  const meta = loadPidMeta();
  for (const raw of [meta && meta.installDir, cfg.installDir]) {
    const comfy = comfyDir(String(raw || "").trim());
    if (comfy && fs.existsSync(comfy)) return join(comfy, "user", "default", "workflows");
  }
  return "";
}

/** 编辑器视图展开后的窗口边界（纯函数，可单测）：已够大就一点不动，不够才长。
 *  右边缘当锚点往左长、顶边不动往下长，并钳进工作区 —— 绝不越屏，也不吃掉主列的位置。 */
function wfEditorGrowBounds(b, wa, minW, minH) {
  const wantW = Math.max(b.width, Math.min(Number(minW) || 0, Math.max(1, wa.width)));
  const wantH = Math.max(b.height, Math.min(Number(minH) || 0, Math.max(1, wa.height)));
  const maxRight = wa.x + wa.width;
  /* 以右边缘为锚点往左长（看着就是「往左吃掉主列」，主列一点没动）；
     左边贴着屏幕放不下时，就贴着左缘往右长 —— 原窗口那块可见区域一定保住。 */
  let x = b.x + b.width - wantW;
  if (x < wa.x) x = wa.x;
  let width = Math.min(b.x + b.width, maxRight) - x;
  if (width < wantW) width = Math.min(wantW, maxRight - x);
  width = Math.max(1, width);
  const height = Math.max(1, Math.min(wantH, wa.y + wa.height - b.y));
  return {
    x: Math.round(x),
    y: Math.round(b.y),
    width: Math.round(width),
    height: Math.round(height),
  };
}

function pushWfEditorView() {
  if (!(consoleWin && !consoleWin.isDestroyed())) return;
  try {
    consoleWin.webContents.send("h3:wfEditorViewChanged", Object.assign({}, wfEditorView));
  } catch {}
}

function setWfEditorView(patch) {
  wfEditorView = Object.assign({}, wfEditorView, patch || {});
  pushWfEditorView();
  return Object.assign({}, wfEditorView);
}

/** 管理窗切进「工作流编辑器」视图：先把窗口撑到能看画布的尺寸（快照旧边界），再把状态推给页面。 */
function enterWfEditorView(url, info) {
  if (!(consoleWin && !consoleWin.isDestroyed())) openConsoleWindow();
  if (!(consoleWin && !consoleWin.isDestroyed())) return { ok: false, error: "no_window" };
  const win = consoleWin;
  if (!wfEditorSnapshot) {
    try {
      wfEditorSnapshot = win.getBounds();
    } catch {
      wfEditorSnapshot = null;
    }
  }
  if (wfEditorSnapshot) {
    const b = win.getBounds();
    const wa = screen.getDisplayMatching(b).workArea;
    const next = wfEditorGrowBounds(b, wa, WF_EDITOR_MIN_W, WF_EDITOR_MIN_H);
    if (next.width !== b.width || next.height !== b.height) {
      try {
        if (win.isMaximized()) win.unmaximize();
      } catch {}
      try {
        win.setBounds(next);
      } catch (e) {
        return { ok: false, error: String((e && e.message) || e) };
      }
    }
  }
  setWfEditorView(
    Object.assign(
      { open: true, url: String(url || ""), loading: false, loaded: false, error: "", hint: "" },
      info || {},
    ),
  );
  return { ok: true, open: true };
}

/** 退出编辑器视图：状态先收（页面撤浮层），再把窗口边界还回进入前的样子。 */
function exitWfEditorView() {
  const snap = wfEditorSnapshot;
  wfEditorSnapshot = null;
  setWfEditorView({
    open: false,
    url: "",
    id: "",
    title: "",
    file: "",
    loading: false,
    loaded: false,
    error: "",
    hint: "",
  });
  if (snap && consoleWin && !consoleWin.isDestroyed()) {
    try {
      consoleWin.setBounds(snap);
    } catch {}
  }
  return { ok: true, open: false };
}

/** 在内嵌的 ComfyUI frame 里执行脚本。跨源 iframe 页面自己碰不到，只有主进程能按 frame 打；
 *  刚挂上的 iframe url 还是 about:blank，所以这里轮询到「命中 ComfyUI 源且脚本没抛异常」。 */
async function runInComfyFrame(port, script, opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  if (!(consoleWin && !consoleWin.isDestroyed())) return { ok: false, error: "no_window" };
  const origin = "http://127.0.0.1:" + (Number(port) || DEFAULT_PORT);
  const deadline = Date.now() + (Number(o.timeoutMs) || 20000);
  let lastErr = "frame_not_found";
  while (Date.now() < deadline) {
    let frame = null;
    try {
      const list = (consoleWin.webContents.mainFrame && consoleWin.webContents.mainFrame.framesInSubtree) || [];
      for (const f of list) {
        try {
          if (f && !f.isDestroyed() && String(f.url || "").indexOf(origin) === 0) {
            frame = f;
            break;
          }
        } catch {}
      }
    } catch {
      lastErr = "frame_scan_failed";
    }
    if (frame) {
      try {
        const r = await frame.executeJavaScript(script, true);
        return r && typeof r === "object" ? r : { ok: !!r };
      } catch (e) {
        lastErr = String((e && e.message) || e);
      }
    }
    await sleep(400);
  }
  return { ok: false, error: "frame_timeout", message: lastErr };
}

/** 生成「把一条 UI 工作流载入 ComfyUI 编辑器」的页面内脚本。
 *  两条路，优先第一条（真机取证：只走 loadGraphData 会得到一张「Unsaved Workflow」空标签页，
 *  用户看到的就是「标题 untitled、也不像自己选的那条」）：
 *   ① 按**工作流文件**打开：app.extensionManager.workflow 的 getWorkflowByPath + openWorkflow，
 *      标签标题就是文件名，ComfyUI 自己认得这份工作流（等同用户在 Workflow › Open 里点它）；
 *      前端本地存着上次的标签页状态时它可能只切页不重画，所以再核对画布上的图确实是这一份；
 *   ② 兜底：app.loadGraphData（图能进去，但只是临时工作流），仍给一个带名字的临时标签页。
 *  另外前端启动时会把上次开着的工作流自己重放一遍 —— 早灌进去的图会被它盖掉，
 *  所以先等它落定（activeWorkflow 就绪且不忙），打开后还要核对 activeWorkflow 真的是这条。
 *  只调前端自己的接口，不碰 ComfyUI 安装目录里的任何产物，也不写回 h3-workflows 库。
 *  JSON 文本以字符串字面量下发、页面内再 JSON.parse，避免把内容当代码执行。 */
function comfyLoadScript(uiText, waitMs, opts) {
  const lit = JSON.stringify(String(uiText || ""));
  const o = opts && typeof opts === "object" ? opts : {};
  const wfPath = JSON.stringify(String(o.path || ""));
  const wfTitle = JSON.stringify(String(o.title || ""));
  const budget = Math.max(5000, Number(waitMs) || 90000);
  return (
    "(async () => {" +
    "let doc = null;" +
    "try { doc = JSON.parse(" +
    lit +
    "); } catch (e) { return { ok:false, error:'bad_payload', message:String((e&&e.message)||e) }; }" +
    "const wfPath = " +
    wfPath +
    ";" +
    "const wfTitle = " +
    wfTitle +
    ";" +
    "const docNodes = (doc && doc.nodes) || [];" +
    "const docLinks = Array.isArray(doc && doc.links) ? doc.links : [];" +
    /* link 在文档里可能是 6 元数组（version 0.4）或对象（新版前端存盘），统一成 origin>oslot>target>tslot */
    "const linkKey = (l) => (Array.isArray(l) ? [l[1], l[2], l[3], l[4]] : [l && l.origin_id, l && l.origin_slot, l && l.target_id, l && l.target_slot]).join('>');" +
    "const docSig = docNodes.map((n) => n.id + ':' + n.type).join('|');" +
    "const docLinkSig = docLinks.map(linkKey).sort().join('|');" +
    "const until = Date.now() + " +
    budget +
    ";" +
    "const nap = (ms) => new Promise((r) => setTimeout(r, ms));" +
    "const msg = (e) => String((e&&e.message)||e);" +
    /* 画布上现在这张图是不是要打开的那一份：节点 id+类型 + 每条连线的两端（只对节点类型不看连线的话，
       前端复用同一张页面时「同一路径换了内容」会被当成已经打开，看到的是上一次的旧图） */
    "const canvasLinks = () => {" +
    "const g = window.app && window.app.graph;" +
    "const m = g && g.links;" +
    "if (!m) return [];" +
    "if (typeof m.forEach === 'function') { const out = []; m.forEach((l) => out.push(l)); return out; }" +
    "return Object.values(m);" +
    "};" +
    "const canvasMatches = () => {" +
    "const g = window.app && window.app.graph;" +
    "const ns = (g && g._nodes) || [];" +
    "if (ns.map((n) => n.id + ':' + n.type).join('|') !== docSig) return false;" +
    "return canvasLinks().map((l) => [l.origin_id, l.origin_slot, l.target_id, l.target_slot].join('>')).sort().join('|') === docLinkSig;" +
    "};" +
    /* 控件值（提示词 / 尺寸这类）也要对：库里的参数改过再打开，画布上还是旧的就得重灌。
       前端会按真实控件表重排 widgets_values，长度对不上就放过（不算不一致，交给结构判定）。 */
    "const widgetsDiffer = () => {" +
    "try {" +
    "const ns = (window.app.graph && window.app.graph._nodes) || [];" +
    "const byId = new Map(ns.map((n) => [String(n.id), n]));" +
    "for (const d of docNodes) {" +
    "const c = byId.get(String(d.id));" +
    "if (!c) return true;" +
    "const a = Array.isArray(d.widgets_values) ? d.widgets_values : [];" +
    "const b = Array.isArray(c.widgets_values) ? c.widgets_values : [];" +
    "if (a.length !== b.length) continue;" +
    "for (let i = 0; i < a.length; i++) {" +
    "const x = a[i], y = b[i];" +
    "if (x && typeof x === 'object') continue;" +
    "if (y && typeof y === 'object') continue;" +
    "if (String(x) !== String(y)) return true;" +
    "}" +
    "}" +
    "return false;" +
    "} catch (e) { return false; }" +
    "};" +
    /* 前端启动自带一张空的「Unsaved Workflow」临时页：打开真工作流后把它收掉，
       只有确认是空的、没被改过的临时页才动（用户改过的一律留着）。 */
    "const closeStaleBlank = (m) => {" +
    "try {" +
    "const list = (m.openWorkflows || []).slice();" +
    "for (const w of list) {" +
    "if (!w) continue;" +
    "const p = String(w.path || '');" +
    "if (p === wfPath) continue;" +
    "if (!/Unsaved Workflow/i.test(p) && !/Unsaved Workflow/i.test(String(w.key || ''))) continue;" +
    "if (w.isModified) continue;" +
    "Promise.resolve(m.closeWorkflow(w, { warnIfUnsaved: false })).catch(() => {});" +
    "}" +
    "} catch (e) {}" +
    "};" +
    "let app = null, mgr = null, note = '';" +
    "while (Date.now() < until) {" +
    "app = window.app;" +
    "mgr = app && app.extensionManager && app.extensionManager.workflow;" +
    "if (app && typeof app.loadGraphData === 'function' && (!wfPath || (mgr && typeof mgr.openWorkflow === 'function'))) break;" +
    "app = null;" +
    "await nap(250);" +
    "}" +
    "if (!app) return { ok:false, error:'frontend_not_ready' };" +
    /* 等前端自己的启动恢复落定：它会把上次开着的工作流重放一遍，早灌进去的图会被盖掉 */
    "const settleUntil = Math.min(until, Date.now() + 15000);" +
    "while (mgr && Date.now() < settleUntil) {" +
    "if (mgr.activeWorkflow && !mgr.isBusy && !mgr.isSyncLoading) break;" +
    "await nap(200);" +
    "}" +
    "if (mgr && wfPath && typeof mgr.openWorkflow === 'function' && typeof mgr.getWorkflowByPath === 'function') {" +
    "for (let attempt = 0; attempt < 3; attempt++) {" +
    "try {" +
    "let wf = mgr.getWorkflowByPath(wfPath);" +
    /* 文件可能刚写进 user/default/workflows：前端列表是缓存过的，同步一次才认得 */
    "if (!wf && typeof mgr.syncWorkflows === 'function') {" +
    "try { await mgr.syncWorkflows(); } catch (e) {}" +
    "wf = mgr.getWorkflowByPath(wfPath);" +
    "}" +
    "if (!wf) { note = 'workflow_file_not_listed'; }" +
    "else {" +
    "await mgr.openWorkflow(wf);" +
    "await nap(150);" +
    "if (!canvasMatches() || widgetsDiffer()) {" +
    "await app.loadGraphData(doc, true, true, wf, {});" +
    "await nap(150);" +
    "}" +
    /* 图就是从这份文件来的（调用方给的就是文件正文），别挂一个改过的星号 */
    "try { wf.isModified = false; } catch (e) {}" +
    "const act = mgr.activeWorkflow;" +
    "if (act && String(act.path || '') === wfPath && canvasMatches()) {" +
    "closeStaleBlank(mgr);" +
    "return { ok:true, mode:'workflow_file', path: wfPath, nodes: docNodes.length, title: document.title };" +
    "}" +
    "note = 'open_not_active';" +
    "}" +
    "} catch (e) { note = 'open_failed:' + msg(e); }" +
    "await nap(600);" +
    "}" +
    "}" +
    "try {" +
    "let temp = null;" +
    "if (mgr && wfTitle && typeof mgr.createTemporary === 'function') { try { temp = mgr.createTemporary(wfTitle); } catch (e) {} }" +
    "await app.loadGraphData(doc, true, true, temp, {});" +
    "try { if (temp) temp.isModified = false; } catch (e) {}" +
    "return { ok:true, mode:'graph', note, nodes: docNodes.length, title: document.title };" +
    "} catch (e) { return { ok:false, error:'load_failed', message: msg(e), note }; }" +
    "})()"
  );
}

/** 「打开」这条工作流进 ComfyUI 编辑：确保后端在跑 → 落成 UI 工作流文件 →
 *  管理窗切到内嵌编辑器视图 → 驱动前端载入这一条。
 *  全程单向（库 → ComfyUI 现场）：任何一步都不把 ComfyUI 里的编辑结果写回库，
 *  收回来的唯一入口仍是既有的「导入 JSON」。内置模板 / ComfyUI 只读条目同样走这里。 */
async function openWorkflowInComfyEditor(opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  const cfg = loadConfig();
  const port = Number(cfg.port) || DEFAULT_PORT;
  const lib = workflowLibrary();
  const rec = lib.get(String(o.id || ""));
  if (!rec) return { ok: false, error: "工作流不存在：" + String(o.id || ""), url: comfyUiUrl(port) };

  /* ComfyUI 目录里的条目本身就是一份工作流文件：UI 格式原样喂给前端，
     API 格式现场转成 UI 图；缺图（子图 / 解析失败）也允许打开，只是不自动载入。 */
  let ui = null;
  if (rec.group === h3wf.WF_GROUP_COMFY) {
    if (rec.format === "ui") {
      try {
        const raw = fs.readFileSync(String(rec.file || ""), "utf8");
        ui = { ok: true, text: raw };
      } catch (e) {
        ui = { ok: false, error: h3wf.readableError ? h3wf.readableError(e) : String((e && e.message) || e) };
      }
    } else if (rec.graph) {
      ui = h3wf.recordToUiWorkflowText(rec);
    } else {
      ui = { ok: false, error: rec.executableReason || "这条工作流暂时转不成可载入的图。" };
    }
  } else {
    ui = h3wf.recordToUiWorkflowText(rec);
  }
  if (!ui || !ui.ok) return { ok: false, error: (ui && ui.error) || "模板转换失败", url: comfyUiUrl(port) };

  let p = port;
  if (o.start) {
    const r = await startBackend();
    if (!r || !r.ok) {
      const err = String((r && (r.error || r.message)) || "backend_start_failed");
      appendConsole("[wf-editor] start failed: " + err);
      return { ok: false, error: "start_failed", message: err, url: comfyUiUrl(port) };
    }
    p = Number(r.port) || port;
  } else if (!(await probeComfy(port))) {
    return { ok: false, error: "backend_not_running", url: comfyUiUrl(port) };
  }
  const editorUrl = comfyUiUrl(p);

  /* 1) 内置 / 我的：先把这条写成 ComfyUI 用户工作流目录里的 UI 文件，前端「Workflow › Open」能列出来，
        注入失败时用户也能手动选它。ComfyUI 只读条目已经在那个目录里，不必再写一份。 */
  let file = "";
  const dir = comfyUserWorkflowsDir();
  if (rec.group === h3wf.WF_GROUP_COMFY) {
    file = String(rec.source && rec.source.name ? rec.source.name : rec.title || "");
  } else if (dir) {
    const ex = lib.store.exportComfyUiFile(rec.id, dir);
    if (ex && ex.ok) file = String(ex.filename || "");
    else appendConsole("[wf-editor] export warn: " + ((ex && ex.error) || "unknown"));
  } else {
    appendConsole("[wf-editor] export skip: 找不到 ComfyUI 用户工作流目录");
  }

  /* 前端能「按工作流文件打开」的前提：磁盘上那份文件本身就是 UI 图。
     ComfyUI 目录里 API 格式的条目（file 是 API JSON）不能按文件打开，
     否则前端拿到的是 API 图 —— 这类仍走「直接灌 UI 图」的兜底。 */
  const wfPath = file && (rec.group === h3wf.WF_GROUP_COMFY ? rec.format === "ui" : true)
    ? "workflows/" + file
    : "";

  /* 2) 管理窗切进编辑器视图（浮层 persistent：只有显式关闭才收，宿主任何路径都不替用户关它） */
  const enter = enterWfEditorView(editorUrl, { id: rec.id, title: rec.title || "", file: file });
  if (!enter.ok) return { ok: false, error: enter.error, url: editorUrl };

  /* 3) 模板注入改成后台进行：浮层已经显示出来了，载入结果就绪后再推状态。
        以前这里是 await runInComfyFrame(...)（最长阻塞 20s 才 resolve），用户体感就是
        「点了很久才进得去」，而且按钮一直处于等待态。 */
  setWfEditorView({ loading: true, loaded: false, hint: "", error: "" });
  const injectId = rec.id;
  runInComfyFrame(p, comfyLoadScript(ui.text, 90000, { path: wfPath, title: rec.title || "" }), { timeoutMs: 120000 })
    .then((inj) => {
      /* 期间用户可能已经换了另一条模板 / 关掉浮层：过期结果一律丢掉，别把旧状态盖回去 */
      if (!wfEditorView.open || String(wfEditorView.id || "") !== injectId) return;
      const loaded = !!(inj && inj.ok);
      const hint = loaded
        ? ""
        : "ComfyUI 编辑器已打开，但这条模板没能自动载入。请在 ComfyUI 里点 Workflow › Open" +
          (file ? "，选「" + file + "」" : "（工作流目录里对应的同名文件）") +
          "。编辑结果不会写回插件库，收回库里的唯一入口仍是「导入 JSON」。";
      setWfEditorView({
        loading: false,
        loaded,
        hint,
        error: loaded ? "" : String((inj && (inj.message || inj.error)) || ""),
      });
      appendConsole(
        "[wf-editor] " + rec.title + " → " + editorUrl + (loaded ? " loaded✓" : " load✗ " + hint)
      );
    })
    .catch((e) => {
      if (!wfEditorView.open || String(wfEditorView.id || "") !== injectId) return;
      const msg = String((e && e.message) || e);
      setWfEditorView({ loading: false, loaded: false, hint: "", error: msg });
      appendConsole("[wf-editor] 模板注入异常：" + msg);
    });
  return {
    ok: true,
    url: editorUrl,
    id: rec.id,
    title: rec.title || "",
    file,
    loading: true,
    loaded: false,
    hint: "",
    error: "",
  };
}

/* ───────────── 内嵌 ComfyUI 编辑器：为什么需要一条专用的 session ─────────────
 *
 * 症状（真机取证）：控制台窗是 file:// 页面，把 http://127.0.0.1:<port>/ 塞进 <iframe> 后是空白的，
 * iframe 里没有 window.app，注入超时报 frontend_not_ready。
 * 根因在 ComfyUI 自己的 server.py：它对任何带 `Sec-Fetch-Site: cross-site` 的请求直接 403
 * （create_origin_only_middleware，0.34 起的行为）。Chromium 对 file:// 页面里嵌的 http 子帧
 * 正好发这个头 —— 顶层打开（地址栏导航）发的是 `none`，所以「单独开个窗口」能载入，「内嵌」不行。
 * 修法：只给控制台窗单独一个 partition，只对回环地址的请求去掉这个头。
 * 不动 ComfyUI 的 Host/Origin 一致性检查（那才是它真正防跨站的东西），也不污染应用全局 session。
 * 用 persist: 前缀，ComfyUI 自己的 localStorage / IndexedDB 设置照旧留存。 */
const H3_CONSOLE_PARTITION = "persist:h3-console";
let comfyFrameSessionReady = false;

function isLoopbackHost(host) {
  const h = String(host || "").toLowerCase().replace(/^\[|\]$/g, "");
  return h === "127.0.0.1" || h === "localhost" || h === "::1";
}

/** 让内嵌的 ComfyUI 帧发出去的请求不带 cross-site 标记（只对回环地址生效，幂等） */
function ensureComfyFrameSession() {
  if (comfyFrameSessionReady) return true;
  let ses = null;
  try {
    ses = session.fromPartition(H3_CONSOLE_PARTITION);
  } catch (e) {
    appendConsole("[wf-editor] 取不到控制台 session：" + String((e && e.message) || e));
    return false;
  }
  try {
    ses.webRequest.onBeforeSendHeaders({ urls: ["http://*/*", "https://*/*"] }, (details, callback) => {
      const req = details.requestHeaders || {};
      let host = "";
      try {
        host = new URL(details.url).hostname;
      } catch {}
      if (isLoopbackHost(host)) {
        /* header 名大小写不固定，两种写法都清掉 */
        for (const k of Object.keys(req)) {
          if (k.toLowerCase() === "sec-fetch-site") delete req[k];
        }
      }
      callback({ requestHeaders: req });
    });
    comfyFrameSessionReady = true;
  } catch (e) {
    appendConsole("[wf-editor] 装 session 头改写失败：" + String((e && e.message) || e));
    return false;
  }
  return true;
}

let _comfyEditorCtrl = null;
function comfyEditorCtrl() {
  if (!_comfyEditorCtrl) {
    _comfyEditorCtrl = comfyRuntime.createComfyEditorController({
      pluginId: PLUGIN_ID,
      getLibrary: () => workflowLibrary(),
      getComfyDir: () => comfyDir(loadConfig().installDir),
      getPort: () => Number(loadConfig().port) || DEFAULT_PORT,
      ensureRunning: async () => {
        const cfg = loadConfig();
        const port = Number(cfg.port) || DEFAULT_PORT;
        if (await probeComfy(port)) return { ok: true, port };
        return await startBackend();
      },
      onWorkflowSynced: (info) => {
        if (_comfyReg) _comfyReg.notifyWorkflowSynced(info);
      },
      broadcast: (ch, payload) => {
        if (_comfyReg) _comfyReg.broadcastEvent(ch, payload);
      },
    });
  }
  return _comfyEditorCtrl;
}

let _comfyReg = null;
function openConsoleWindow() {
  if (_comfyReg) return _comfyReg.openConsoleWindow();
  const ui = ensureUiRuntime();
  const stamp = uiRuntimeStamp(join(h3Root(), "ui"));
  if (consoleWin && !consoleWin.isDestroyed()) {
    /* 窗口还开着，但磁盘上的界面已经更新过 → 必须 reload 页面。
       否则用户一直看着旧 HTML/CSS（旧版弹窗样式被删过一次，那个「确认卸载」框就常驻不走了），
       表现是「改了 UI 没生效」+「弹窗关不掉」。 */
    let reloaded = false;
    if (ui.changed || (stamp && loadedUiStamp && stamp !== loadedUiStamp)) {
      try {
        consoleWin.webContents.reload();
        reloaded = true;
      } catch {}
    }
    loadedUiStamp = stamp;
    consoleWin.show();
    consoleWin.focus();
    notifyConsoleChanged(true);
    return { ok: true, open: true, reloaded };
  }
  const entry = uiEntry();
  if (!fs.existsSync(entry)) return { ok: false, error: "ui_missing" };

  const wa = screen.getPrimaryDisplay().workArea;
  /* 内嵌 ComfyUI 编辑器要能真的载入：给这只窗单独一个 session（见 ensureComfyFrameSession 注释） */
  ensureComfyFrameSession();
  consoleWin = new BrowserWindow({
    width: 420,
    height: 640,
    x: Math.min(wa.x + wa.width - 440, wa.x + wa.width - 100),
    y: wa.y + 40,
    minWidth: CONSOLE_WIN_MIN_W,
    frame: true,
    show: true,
    backgroundColor: comfyTheme.windowBgForTheme(comfyTheme.currentTheme()),
    title: "Minimax H3 · 插件测试中",
    webPreferences: {
      partition: H3_CONSOLE_PARTITION,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      preload: join(__dirname, "preload-h3.js"),
      /* 本页是 file://，而「工作流编辑器」视图要内嵌本机 http://127.0.0.1:<port>（ComfyUI）。
         file 页面拉不安全子帧属于 mixed content，Chromium 默认会拦 —— 这里显式放行。
         只影响这个本机插件小窗，可加载来源固定是回环地址上的 ComfyUI，不外扩。 */
      allowRunningInsecureContent: true,
    },
  });
  loadedUiStamp = stamp;
  consolePaneW = 0; /* 新窗口 = 面板收起，位移记账必须跟着归零 */
  consolePaneApplied = 0;
  comfyTheme.registerThemeWindow(consoleWin);
  consoleWin.loadFile(entry);
  /* 页面（含界面更新导致的 reload）一装载完就把编辑器视图状态补推一次：
     浮层的真源在宿主，页面重建后必须能原地恢复成「编辑器还开着」。 */
  /* ComfyUI iframe 可能触发 beforeunload，必须放行 will-prevent-unload 才能点右上角 × 关闭窗口 */
  consoleWin.webContents.on("will-prevent-unload", (ev) => {
    try { ev.preventDefault(); } catch {}
  });
  consoleWin.webContents.on("did-finish-load", () => pushWfEditorView());
  consoleWin.on("closed", () => {
    consoleWin = null;
    loadedUiStamp = "";
    consolePaneW = 0;
    consolePaneApplied = 0;
    /* 窗口没了 = 编辑器视图随之消失；边界快照与状态一起清掉，下次开窗不会还挂着旧快照 */
    wfEditorSnapshot = null;
    wfEditorView = { open: false, url: "", id: "", title: "", file: "", loading: false, loaded: false, error: "", hint: "" };
    notifyConsoleChanged(false);
  });
  startGpuPolling();
  notifyConsoleChanged(true);
  return { ok: true, open: true, reloaded: false };
}

function closeConsoleWindow() {
  if (_comfyReg) {
    try { _comfyReg.closeConsoleWindow(); } catch {}
  }
  try {
    if (consoleWin && !consoleWin.isDestroyed()) consoleWin.close();
  } catch {}
  consoleWin = null;
  consolePaneW = 0;
  notifyConsoleChanged(false);
  return { ok: true, open: false };
}

function notifyConsoleChanged(open) {
  try {
    const w = getMainWin && getMainWin();
    if (w && !w.isDestroyed()) {
      w.webContents.send("h3:consoleChanged", { open: !!open });
    }
  } catch {}
}

function pickInstallDir() {
  const cfg = loadConfig();
  const r = dialog.showOpenDialogSync({
    title: "选择 Minimax H3 安装目录",
    properties: ["openDirectory", "createDirectory"],
    defaultPath: cfg.installDir || undefined,
  });
  if (!r || !r[0]) return { ok: false, cancelled: true };
  const safe = isSafeInstallDir(r[0]);
  if (!safe.ok) return { ok: false, error: safe.error };
  saveConfig({ installDir: safe.path });
  const sig = projectSignals(safe.path);
  if (sig.ready) {
    const man = readManifest();
    writeJson(installedMetaPath(), {
      ok: true,
      version: (man && man.version) || "1.0.0",
      installDir: safe.path,
      discovered: true,
      installedAt: new Date().toISOString(),
    });
  }
  return { ok: true, installDir: safe.path, project: sig };
}

function consoleTail(maxBytes) {
  try {
    const p = consoleLogPath();
    if (!fs.existsSync(p)) return { ok: true, text: "" };
    const st = fs.statSync(p);
    const n = Math.min(st.size, Number(maxBytes) || 64 * 1024);
    const fd = fs.openSync(p, "r");
    const buf = Buffer.alloc(n);
    fs.readSync(fd, buf, 0, n, Math.max(0, st.size - n));
    fs.closeSync(fd);
    return { ok: true, text: buf.toString("utf8") };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

/** 清空控制台日志：真删内容（truncate 到 0 字节）—— 保留文件与运行中后端持有的句柄；
    本宿主没有文件监控游标，直接广播 cleared，让打开着的日志窗就地清空。 */
function clearConsoleLog() {
  try {
    const p = consoleLogPath();
    mk(path.dirname(p));
    fs.writeFileSync(p, "", "utf8");
    broadcast("h3:consoleCleared", { at: Date.now() });
    return { ok: true, path: p };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
}

function removePluginMetaOnly() {
  if (_comfyReg) {
    try { _comfyReg.closeConsoleWindow(); } catch {}
  }
  try {
    if (consoleWin && !consoleWin.isDestroyed()) consoleWin.close();
  } catch {}
  const ui = join(h3Root(), "ui");
  try {
    if (fs.existsSync(ui)) fs.rmSync(ui, { recursive: true, force: true });
  } catch {}
  return { ok: true, keptInstallDir: loadConfig().installDir || "" };
}

function registerH3Ipc(opts) {
  getDataDir = opts.getDataDir;
  getMainWin = opts.getMainWin;
  appRoot = opts.appRoot || path.join(__dirname, "..");
  getDsh = opts.getDsh || null;
  /* 画布资产目录（托管兜底落点）：main.js 传入 assetDirFor(wfId) */
  assetDirFor = typeof opts.assetDirFor === "function" ? opts.assetDirFor : null;

  /* 报错总线：注册宿主（安装目录 / 日志尾部 / 自我修复 / 重启四个能力入口），
     之后各失败出口的 reportErr 才有归属与上下文。 */
  pluginErrors.registerPluginHost({
    id: PLUGIN_ID,
    name: "Minimax H3",
    skillName: "minimax-h3-install",
    getInstallDir: () => loadConfig().installDir || "",
    tailConsole: (n) => consoleTail(n),
    selfRepair: (o) => selfRepairFromConsole(o || {}),
    restart: async () => {
      await stopBackend();
      return startBackend();
    },
  });
  /* 安装窗登记：卡片「安装 / 重装」与控制台窗内的「安装」都开这只窗
     （步骤真源 = 该包 steps.json，脚本按协议逐步上报） */
  installHost.registerInstallTarget({
    id: PLUGIN_ID,
    key: "h3",
    name: "Minimax H3",
    skill: "minimax-h3-install",
    kindLabel: "本地后端",
    packRoots: [bundledPackRoot()],
    getInstallDir: () => loadConfig().installDir || "",
    cancel: async () => {
      installCancel = true;
      /* 光置标志没用：脚本在下载权重 / 装依赖期间不会自己退出，标志要等它结束后才被读到。
         这里立刻按进程树强杀（pip / 下载器这些子进程一并带走），close 回调据此判「已取消」。 */
      return await installKill.cancelInstall(PLUGIN_ID);
    },
  });


  ensureUiRuntime();
  refreshStaleLock();
  startGpuPolling();

  _comfyReg = comfyConsole.registerComfyPlugin({
    pluginId: PLUGIN_ID,
    title: "Minimax H3",
    subtitle: "本地 16G / 24G 视频方案（ComfyUI 后端 · 支持首尾帧 / 多参考 / 自建工作流）",
    defaultPort: DEFAULT_PORT,
    nodeKind: "video_gen",
    defaultOutputKind: "video",
    getPort: () => Number(loadConfig().port) || DEFAULT_PORT,
    getComfyDir: () => comfyDir(loadConfig().installDir),
    getLibrary: () => workflowLibrary(),
    enrichWorkflowItem: (item, rec) => enrichWorkflowModelStatus(item, rec && rec.graph),
    ensureWorkflowModels: (id) => ensureWorkflowModelsForIdOrGraph({ id }),
    getEditor: () => comfyEditorCtrl(),
    getStatus: async () => {
      const st = await statusForUi();
      const alertBanner = st.sageRequired
        ? {
            show: true,
            warn: !!(st.sageExempt && st.sageExempt.exempt),
            title: st.sageExempt && st.sageExempt.exempt ? "Sage 加速已豁免" : "Sage 加速未就绪（必须项）",
            message:
              (st.sage && (st.sage.detail || st.sage.reason)) ||
              "未检测到 SageAttention（triton-windows + sageattention），请点击一键补装。",
            actionId: "installSage",
            actionLabel: "立即补装 Sage",
          }
        : null;
      return {
        ...st,
        config: {
          optDisableDynamicVram: st.optDisableDynamicVram,
          optDisableComfyCompiler: st.optDisableComfyCompiler,
          optVramHeadroomGb: st.optVramHeadroomGb,
          optReserveVramGb: st.optReserveVramGb,
          optDisablePinnedMemory: st.optDisablePinnedMemory,
          optFp16Intermediates: st.optFp16Intermediates,
          optExpandableSegments: st.optExpandableSegments,
          optModelTier: st.optModelTier,
          optCacheRamGb: st.optCacheRamGb,
          optRebuildOnRamHigh: st.optRebuildOnRamHigh,
          optArenaThreads: st.optArenaThreads,
        },
        alertBanner,
      };
    },
    start: () => startBackend(),
    stop: () => stopBackend(),
    forceKill: () => forceKillBackend("manual"),
    gpuProbe: () => queryGpu(),
    consoleTail: (n) => consoleTail(n),
    consoleClear: () => clearConsoleLog(),
    openComfyUI: (o) => openComfyUiInBrowser(o || {}),
    setRuntimeConfig: async (patch) => {
      const p = patch || {};
      const next = { optVramProfileVer: OPT_VRAM_PROFILE_VER };
      if (p.optDisableDynamicVram != null) next.optDisableDynamicVram = !!p.optDisableDynamicVram;
      if (p.optDisableComfyCompiler != null) next.optDisableComfyCompiler = !!p.optDisableComfyCompiler;
      if (p.optDisablePinnedMemory != null) next.optDisablePinnedMemory = !!p.optDisablePinnedMemory;
      if (p.optFp16Intermediates != null) next.optFp16Intermediates = !!p.optFp16Intermediates;
      if (p.optExpandableSegments != null) next.optExpandableSegments = !!p.optExpandableSegments;
      if (p.optReserveVramGb != null) next.optReserveVramGb = normalizeReserveVramGb(p.optReserveVramGb);
      if (p.optVramHeadroomGb != null) next.optVramHeadroomGb = normalizeVramHeadroomGb(p.optVramHeadroomGb);
      if (p.optModelTier != null) next.optModelTier = normalizeModelTier(p.optModelTier);
      if (p.optCacheRamGb != null) next.optCacheRamGb = Math.max(0, Math.round(Number(p.optCacheRamGb) || 0));
      if (p.optRebuildOnRamHigh != null) next.optRebuildOnRamHigh = !!p.optRebuildOnRamHigh;
      if (p.optArenaThreads != null) next.optArenaThreads = Math.max(0, Math.min(64, Math.round(Number(p.optArenaThreads) || 0)));
      saveConfig(next);
      return { ok: true };
    },
    runSpecialAction: async (actionId) => {
      if (actionId === "installSage") return installSageAttention({});
      if (actionId === "downloadW6a8") {
        const cfg = loadConfig();
        const safe = isSafeInstallDir(cfg.installDir);
        if (!safe.ok) return { ok: false, error: "empty_dir", message: "尚未配置 H3 安装目录" };
        syncScaffoldToInstall(safe.path);
        const dlScript = join(safe.path, "scripts", "download_models.ps1");
        if (!fs.existsSync(dlScript)) return { ok: false, error: "no_script" };
        return runPs(dlScript, ["-ModelTier", "w6a8"], { cwd: safe.path });
      }
      return { ok: false, error: "unknown_action" };
    },
    runPlayground: async (pl) => {
      const cfg = loadConfig();
      const port = Number(cfg.port) || DEFAULT_PORT;
      const ready = (await probeComfy(port)) ? { ok: true, port } : await startBackend();
      if (!ready || !ready.ok) return ready || { ok: false, error: "backend_not_ready" };
      const outDir = join(h3TempOutDir(), "playground");
      return comfyRuntime.runCustomWorkflow({
        port: ready.port || port,
        library: workflowLibrary(),
        workflowId: pl.workflowId,
        wfParams: pl.wfParams,
        wfParamValues: pl.wfParamValues,
        wfOutputs: pl.wfOutputs,
        seed: Math.floor(Math.random() * 1e9),
        outDir,
        preferredOutputKind: "video",
        onProgress: (ev) => {
          if (_comfyReg) _comfyReg.broadcastEvent("comfy:progress", { pluginId: PLUGIN_ID, ...ev });
        },
      });
    },
    cancelGenerate: () => cancelGenerate(""),
    runtimeFields: [
      {
        key: "optModelTier",
        label: "权重档位",
        type: "select",
        options: [
          { value: "auto", label: "自动（<20G 优先 W6A8）" },
          { value: "w6a8", label: "16G 省显存（W6A8 14.9G）" },
          { value: "int8", label: "24G 标准（INT8 19.5G）" },
        ],
      },
      { key: "optVramHeadroomGb", label: "--vram-headroom (GB)", type: "number", min: 0, max: 16, step: 0.5 },
      { key: "optReserveVramGb", label: "--reserve-vram (GB)", type: "number", min: 0, max: 16, step: 0.5 },
      { key: "optCacheRamGb", label: "系统内存缓存下限 (GB)", type: "number", min: 0, max: 128, step: 1 },
      { key: "optArenaThreads", label: "BLAS/OpenMP 线程上限", type: "number", min: 0, max: 64, step: 1 },
      { key: "optDisableComfyCompiler", label: "关闭内存图编译 (--disable-comfy-compiler)", type: "boolean" },
      { key: "optDisableDynamicVram", label: "关闭动态显存 (--disable-dynamic-vram)", type: "boolean" },
      { key: "optDisablePinnedMemory", label: "禁用锁页内存 (--disable-pinned-memory)", type: "boolean" },
      { key: "optFp16Intermediates", label: "FP16 中间张量 (--fp16-intermediates)", type: "boolean" },
      { key: "optRebuildOnRamHigh", label: "任务间内存不回收时重启后端", type: "boolean" },
      { key: "_actSage", label: "注意力加速", type: "action", actionId: "installSage", buttonLabel: "检测 / 补装 Sage" },
      { key: "_actW6a8", label: "轻量化权重", type: "action", actionId: "downloadW6a8", buttonLabel: "下载 16G W6A8 权重" },
    ],
  });

  (async () => {
    const cfg = loadConfig();
    const port = Number(cfg.port) || DEFAULT_PORT;
    if (await probeComfy(port)) {
      appendConsole("discovered running ComfyUI on :" + port);
    }
  })();

  ipcMain.handle("h3:getStatus", async () => statusForUi());
  ipcMain.handle("h3:updateRuntime", async () => updatePluginRuntime());
  ipcMain.handle("h3:pickInstallDir", async () => pickInstallDir());
  ipcMain.handle("h3:setInstallDir", async (e, dir) => {
    const safe = isSafeInstallDir(dir);
    if (!safe.ok) return { ok: false, error: safe.error };
    saveConfig({ installDir: safe.path });
    const sig = projectSignals(safe.path);
    if (sig.ready) {
      const man = readManifest();
      writeJson(installedMetaPath(), {
        ok: true,
        version: (man && man.version) || "1.0.0",
        installDir: safe.path,
        discovered: true,
        installedAt: new Date().toISOString(),
      });
    }
    return { ok: true, installDir: safe.path, project: sig };
  });
  /* 安装窗入口（两处共用）：卡片与控制台窗都走它 */
  ipcMain.handle("h3:install", async (e, opts) => {
    installHost.beginPluginInstall({
      id: PLUGIN_ID,
      action: opts && opts.action === "update" ? "update" : "install",
      installDir: loadConfig().installDir || "",
    });
    return installProject(opts || {});
  });
  ipcMain.handle("h3:agentRecoverInstall", async (e, opts) => agentRecoverInstall(opts || {}));
  ipcMain.handle("h3:selfRepair", async (e, opts) => selfRepairFromConsole(opts || {}));
  /* 补装注意力加速（triton-windows + 匹配的 sageattention 预编译 wheel），装完按生成期同一口径自检 */
  ipcMain.handle("h3:installSage", async (e, opts) => installSageAttention(opts || {}));
  ipcMain.handle("h3:cancelInstall", async () => {
    installCancel = true;
    return await installKill.cancelInstall(PLUGIN_ID);
  });
  ipcMain.handle("h3:start", async () => startBackend());
  ipcMain.handle("h3:stop", async () => stopBackend());
  ipcMain.handle("h3:uninstallPreview", async () => uninstallPreview());
  ipcMain.handle("h3:uninstall", async (e, opts) => uninstallProject(opts || {}));
  ipcMain.handle("h3:generate", async (e, params) => generateVideo(params || {}));
  /* 独立后处理：超分 / 补帧各自一条，与生成解耦（video_upscale / video_interp 节点） */
  ipcMain.handle("h3:postProcess", async (e, params) => postProcessVideo(params || {}));
  ipcMain.handle("h3:cancelGenerate", async (e, nodeId) => cancelGenerate(nodeId));
  /* 自建工作流库（h3/ui 管理 + 主窗口 video_gen 面板共用）。
     三区一次给全：内置只读模板 / ComfyUI 目录只读镜像 / 我的工作流。
     `force:true`（打开库 / 点刷新）会重扫 ComfyUI 的 user/default/workflows。 */
  ipcMain.handle("h3:wfList", async (e, opts) => {
    try {
      const o = h3wf.isPlainObject(opts) ? opts : {};
      const lib = workflowLibrary();
      const r = lib.list({ force: !!o.force });
      const items = (r.items || []).map((it) => {
        const rec = lib.get(it.id);
        return enrichWorkflowModelStatus(it, rec && rec.graph);
      });
      return { ok: true, items, groups: r.groups, warnings: r.warnings, stats: r.stats };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  });
  ipcMain.handle("h3:wfImport", async (e, input) => {
    try {
      const lib = workflowLibrary();
      const res = lib.importWorkflow(input || {});
      if (res && res.ok && res.record && res.record.graph) {
        const cfg = loadConfig();
        const cDir = comfyDir(cfg.installDir);
        const port = Number(cfg.port) || DEFAULT_PORT;
        let targetRec = res.record;
        let repair = null;
        try {
          const env = await comfyRuntime.collectRepairEnv(targetRec.graph, {
            comfyDir: cDir,
            port,
            nodeHints: res.nodeHints || {},
          });
          repair = lib.repairWorkflow(targetRec.id, { ...env, allowCopy: true });
          if (repair && repair.ok && repair.record) targetRec = repair.record;
        } catch {}
        try {
          const deps = await comfyRuntime.inspectWorkflowDeps(targetRec.graph, {
            comfyDir: cDir,
            port,
            nodeHints: res.nodeHints || {},
          });
          lib.setValidation(targetRec.id, {
            status: deps.hasMissing ? (deps.missingNodes.length ? "missing_nodes" : "missing_weights") : "ok",
            checkedAt: new Date().toISOString(),
            missing: deps.missingNodes,
            missingWeights: deps.missingWeights,
            nodeCheckMode: deps.nodeCheckMode,
          });
          return {
            ...res,
            record: targetRec,
            scan: (repair && repair.scan) || res.scan,
            suggestedParams: (repair && repair.suggestedParams) || res.suggestedParams,
            repair: repair
              ? { changed: !!repair.changed, repairs: repair.repairs || [], mappedPorts: repair.mappedPorts || null }
              : null,
            deps,
          };
        } catch {}
        if (repair) {
          return {
            ...res,
            record: targetRec,
            scan: repair.scan || res.scan,
            suggestedParams: repair.suggestedParams || res.suggestedParams,
            repair: { changed: !!repair.changed, repairs: repair.repairs || [], mappedPorts: repair.mappedPorts || null },
          };
        }
      }
      return res;
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  });
  ipcMain.handle("h3:wfRepair", async (_e, opts) => {
    try {
      const o = typeof opts === "string" ? { id: opts } : (opts || {});
      const lib = workflowLibrary();
      const rec = lib.get(String(o.id || ""));
      if (!rec || !rec.graph) return { ok: false, error: "工作流不存在：" + String(o.id || "") };
      const cfg = loadConfig();
      const cDir = comfyDir(cfg.installDir);
      const port = Number(cfg.port) || DEFAULT_PORT;
      const env = await comfyRuntime.collectRepairEnv(rec.graph, { comfyDir: cDir, port });
      const repair = lib.repairWorkflow(rec.id, {
        ...env,
        allowCopy: true,
        ...(o.asNewTitle ? { asNewTitle: o.asNewTitle } : {}),
      });
      if (!repair || !repair.ok) return repair || { ok: false, error: "工作流修复失败" };
      const targetRec = repair.record || lib.get(repair.id) || rec;
      const deps = await comfyRuntime.inspectWorkflowDeps(targetRec.graph, { comfyDir: cDir, port }).catch(() => null);
      if (deps) {
        lib.setValidation(targetRec.id, {
          status: deps.hasMissing ? (deps.missingNodes.length ? "missing_nodes" : "missing_weights") : "ok",
          checkedAt: new Date().toISOString(),
          missing: deps.missingNodes,
          missingWeights: deps.missingWeights,
          nodeCheckMode: deps.nodeCheckMode,
        });
      }
      return {
        ok: true,
        id: repair.id || targetRec.id,
        title: repair.title || targetRec.title,
        changed: !!repair.changed,
        createdNew: !!repair.createdNew,
        repairs: repair.repairs || [],
        mappedPorts: repair.mappedPorts || null,
        scan: repair.scan || null,
        suggestedParams: repair.suggestedParams || [],
        deps,
      };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  });
  ipcMain.handle("h3:wfCheckDeps", async (e, id) => {
    try {
      const lib = workflowLibrary();
      const rec = lib.get(String(id || ""));
      if (!rec || !rec.graph) return { ok: false, error: "工作流不存在：" + String(id || "") };
      const cfg = loadConfig();
      const cDir = comfyDir(cfg.installDir);
      const port = Number(cfg.port) || DEFAULT_PORT;
      const deps = await comfyRuntime.inspectWorkflowDeps(rec.graph, { comfyDir: cDir, port });
      lib.setValidation(rec.id, {
        status: deps.hasMissing ? (deps.missingNodes.length ? "missing_nodes" : "missing_weights") : "ok",
        checkedAt: new Date().toISOString(),
        missing: deps.missingNodes,
        missingWeights: deps.missingWeights,
        nodeCheckMode: deps.nodeCheckMode,
      });
      return { ok: true, id: rec.id, title: rec.title, deps };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  });
  ipcMain.handle("h3:wfSupplyWeight", async (e, opts) => {
    try {
      const o = opts || {};
      const cfg = loadConfig();
      const cDir = comfyDir(cfg.installDir);
      if (!cDir || !fs.existsSync(cDir)) {
        return { ok: false, error: "plugin_not_installed", message: "尚未安装 H3 ComfyUI 目录" };
      }
      const allowed = new Set(Array.isArray(comfyRuntime.MODEL_SUBDIRS) ? comfyRuntime.MODEL_SUBDIRS : ["checkpoints"]);
      const rawSub = String(o.targetSubdir || "").trim();
      const safeSubdir = allowed.has(rawSub) ? rawSub : "checkpoints";
      const destDir = join(cDir, "models", safeSubdir);
      mk(destDir);
      const win = BrowserWindow.fromWebContents(e.sender);
      const picked = await dialog.showOpenDialog(win || undefined, {
        title: o.expectedName ? `选择并补充模型：${o.expectedName}` : `选择模型权重文件（放入 models/${safeSubdir}）`,
        filters: [{ name: "Model Weights", extensions: ["safetensors", "ckpt", "pt", "pth", "bin", "gguf", "onnx", "sft"] }],
        properties: ["openFile"],
      });
      if (picked.canceled || !picked.filePaths || !picked.filePaths.length) return { ok: false, canceled: true };
      const srcPath = picked.filePaths[0];
      const srcBase = path.basename(srcPath);
      const cleanExpected = o.expectedName ? path.basename(String(o.expectedName).trim()) : "";
      let destName = srcBase;
      if (
        cleanExpected &&
        !/[\\/:*?"<>|]/.test(cleanExpected) &&
        path.extname(cleanExpected).toLowerCase() === path.extname(srcBase).toLowerCase()
      ) {
        destName = cleanExpected;
      }
      const destPath = join(destDir, destName);
      if (path.resolve(srcPath).toLowerCase() !== path.resolve(destPath).toLowerCase()) {
        fs.copyFileSync(srcPath, destPath);
      }
      return { ok: true, destPath, fileName: destName, targetSubdir: safeSubdir };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  });
  ipcMain.handle("h3:wfAskAgentDeps", async (e, payload) => {
    try {
      const p = payload && typeof payload === "object" ? payload : {};
      const cfg = loadConfig();
      const cDir = comfyDir(cfg.installDir);
      const installDir = String(cfg.installDir || (cDir ? path.dirname(cDir) : "")).trim();
      const mw = getMainWin && getMainWin();
      if (!mw || mw.isDestroyed()) return { ok: false, error: "main_window_unavailable", message: "主窗口不可用" };
      try {
        if (mw.isMinimized()) mw.restore();
        mw.show();
        mw.focus();
      } catch {}
      mw.webContents.send("comfy:workflowDepsAgent", {
        pluginId: PLUGIN_ID,
        pluginName: "Minimax H3",
        installDir,
        comfyDir: cDir,
        workflowId: String(p.workflowId || ""),
        workflowTitle: String(p.workflowTitle || ""),
        missingNodes: Array.isArray(p.missingNodes) ? p.missingNodes : [],
        missingWeights: Array.isArray(p.missingWeights) ? p.missingWeights : [],
        at: Date.now(),
      });
      return { ok: true };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  });
  ipcMain.handle("h3:wfDelete", async (e, id) => {
    try {
      return workflowLibrary().remove(String(id || ""));
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  });
  ipcMain.handle("h3:wfRename", async (e, opts) => {
    try {
      const o = opts || {};
      return workflowLibrary().rename(String(o.id || ""), String(o.title || ""));
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  });
  ipcMain.handle("h3:wfExport", async (e, id) => {
    try {
      return workflowLibrary().exportText(String(id || ""));
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  });
  /* 另存为我的副本 / 导入副本：只读条目唯一往「我的」区搬的入口 */
  ipcMain.handle("h3:wfClone", async (e, opts) => {
    try {
      const o = h3wf.isPlainObject(opts) ? opts : {};
      return workflowLibrary().duplicateToMine(String(o.id || ""), String(o.title || ""));
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  });
  ipcMain.handle("h3:wfValidate", async (e, id) => {
    try {
      return await validateWorkflowRecord(String(id || ""));
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  });
  ipcMain.handle("h3:wfGet", async (e, id) => {
    try {
      const lib = workflowLibrary();
      const rec = lib.get(String(id || ""));
      if (!rec) return { ok: false, error: "工作流不存在：" + String(id || "") };
      const s = lib.scan(rec.id);
      const executable = !!(rec.executable !== false && rec.graph);
      const enriched = enrichWorkflowModelStatus(rec, rec.graph);
      return {
        ok: true,
        record: {
          id: rec.id,
          title: rec.title,
          format: rec.format,
          group: rec.group,
          readOnly: !!rec.readOnly,
          executable,
          executableReason: executable ? "" : rec.executableReason || "这条工作流转不成可执行的图。",
          validation: rec.validation || { status: "unchecked", checkedAt: "" },
          notes: rec.notes || "",
          source: rec.source || {},
          requiredModels: enriched.requiredModels || [],
          modelsReady: enriched.modelsReady !== false,
          presetMeta: enriched.presetMeta || null,
        },
        scan: executable && s ? s.scan : null,
        h3Kind: executable && s && s.scan ? s.scan.h3Kind || "" : "",
        h3NodeId: executable && s && s.scan ? s.scan.h3NodeId || "" : "",
        suggestedParams: executable && s ? s.suggestedParams : [],
      };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  });
  /* 画布 video_gen 节点面板用：把节点上已存的「提升为节点参数」表与该图最新扫描合并
     （保留用户改过的 key / label / type；图上已消失的落点标 stale 不直接删；
     新扫出的建议参数按落点去重追加）。合并逻辑真源只在 h3-workflows.js，渲染层不复制一份。
     只读条目（内置 / ComfyUI 目录）同样走这里 —— 它们在节点里可以直接选中执行。 */
  ipcMain.handle("h3:wfSyncParams", async (e, opts) => {
    try {
      const o = h3wf.isPlainObject(opts) ? opts : {};
      const lib = workflowLibrary();
      const rec = lib.get(String(o.id || ""));
      if (!rec) return { ok: false, error: "工作流不存在：" + String(o.id || "") };
      if (!rec.graph) {
        return {
          ok: false,
          executable: false,
          error:
            "这条工作流不能直接执行：" + (rec.executableReason || "转不成可执行图"),
        };
      }
      const graph = rec.graph || {};
      const scan = h3wf.scanGraph(graph);
      const existingParams = Array.isArray(o.params) ? o.params : [];
      const defaultNorm =
        Array.isArray(rec.defaultParams) && rec.defaultParams.length
          ? h3wf.normalizeParams(rec.defaultParams, graph).params
          : [];
      let baseParams = existingParams;
      if (existingParams.length && defaultNorm.length) {
        if (rec.readOnly) {
          const defBySrc = new Map();
          for (const dp of defaultNorm) {
            if (dp && dp.source && dp.source.nodeId && dp.source.field) {
              defBySrc.set(String(dp.source.nodeId) + "|" + String(dp.source.field), dp);
            }
          }
          const upgraded = [];
          const seenSrc = new Set();
          const seenKey = new Set();
          for (const ep of existingParams) {
            if (!ep || !ep.source || !ep.source.nodeId || !ep.source.field) continue;
            if (!h3wf.paramSourceExists(graph, ep)) continue;
            const sk = String(ep.source.nodeId) + "|" + String(ep.source.field);
            const dp = defBySrc.get(sk);
            const nextP = dp
              ? Object.assign({}, ep, {
                  key: dp.key,
                  label: dp.label,
                  role: dp.role,
                  type: dp.type,
                  options: Array.isArray(dp.options) ? dp.options.slice() : ep.options,
                  min: dp.min != null ? dp.min : ep.min,
                  max: dp.max != null ? dp.max : ep.max,
                  step: dp.step != null ? dp.step : ep.step,
                  defaultValue: dp.defaultValue,
                })
              : Object.assign({}, ep);
            seenSrc.add(sk);
            if (nextP.key) seenKey.add(String(nextP.key));
            upgraded.push(nextP);
          }
          for (const dp of defaultNorm) {
            if (!dp || !dp.source || !dp.source.nodeId || !dp.source.field) continue;
            const sk = String(dp.source.nodeId) + "|" + String(dp.source.field);
            if (seenSrc.has(sk) || seenKey.has(String(dp.key))) continue;
            seenSrc.add(sk);
            if (dp.key) seenKey.add(String(dp.key));
            upgraded.push(Object.assign({}, dp));
          }
          baseParams = upgraded;
        } else {
          const seenSrc = new Set(
            existingParams
              .filter((p) => p && p.source && p.source.nodeId && p.source.field)
              .map((p) => String(p.source.nodeId) + "|" + String(p.source.field)),
          );
          const seenKey = new Set(existingParams.filter((p) => p && p.key).map((p) => String(p.key)));
          const extras = defaultNorm.filter((dp) => {
            if (!dp || !dp.source || !dp.source.nodeId || !dp.source.field) return false;
            const sk = String(dp.source.nodeId) + "|" + String(dp.source.field);
            if (seenSrc.has(sk) || seenKey.has(String(dp.key))) return false;
            seenSrc.add(sk);
            seenKey.add(String(dp.key));
            return true;
          });
          if (extras.length) baseParams = existingParams.concat(extras);
        }
      } else if (!existingParams.length) {
        baseParams = defaultNorm;
      }
      const merged = h3wf.syncParamsWithScan(
        baseParams,
        graph,
        scan,
      );
      const enriched = enrichWorkflowModelStatus(rec, graph);
      return {
        ok: true,
        title: rec.title || String(o.id || ""),
        group: rec.group,
        readOnly: !!rec.readOnly,
        executable: true,
        notes: rec.notes || "",
        requiredModels: enriched.requiredModels || [],
        modelsReady: enriched.modelsReady !== false,
        requiredNodes: enriched.requiredNodes || [],
        nodesReady: enriched.nodesReady !== false,
        presetMeta: enriched.presetMeta || null,
        params: merged.params,
        added: merged.added,
        stale: merged.stale,
        outputs: scan.outputs,
        h3Kind: scan.h3Kind || "",
        h3NodeId: scan.h3NodeId || "",
        seedFields: scan.seedFields,
        candidates: scan.candidates,
        validation: rec.validation || { status: "unchecked", checkedAt: "" },
      };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  });
  ipcMain.handle("h3:wfEnsureModels", async (e, id) => {
    try {
      return await ensureWorkflowModelsForIdOrGraph({ id: String(id || "") });
    } catch (err) {
      return { ok: false, error: "model_download_failed", message: String((err && err.message) || err) };
    }
  });
  ipcMain.handle("h3:wfModelsState", async () => ({
    ok: true,
    tasks: comfyConsole.downloadMgr.listTasks(PLUGIN_ID),
  }));
  ipcMain.handle("h3:wfCancelModels", async (_e, taskKey) => comfyConsole.downloadMgr.cancelTask(String(taskKey || "")));
  ipcMain.handle("h3:wfTemplateExport", async (e, mode) => {
    try {
      return await templateToWorkflow(String(mode || "fl2va"));
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  });
  /* 「打开该模板进 ComfyUI 编辑」：管理窗内嵌编辑器视图 + 把这一条模板载入进去。
     只出不进 —— 编辑结果一律不写回库，收回库里唯一入口仍是「导入 JSON」。 */
  ipcMain.handle("h3:wfOpenInEditor", async (e, opts) => {
    try {
      return await openWorkflowInComfyEditor(opts || {});
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    }
  });
  /* 编辑器视图当前状态（页面 reload 后自己恢复浮层用；状态变化另有 h3:wfEditorViewChanged 推送） */
  ipcMain.handle("h3:wfEditorGetView", async () => ({ ok: true, view: Object.assign({}, wfEditorView) }));
  /* 显式关闭编辑器视图（浮层上的 ✕）：宿主不做「点外部即关」 */
  ipcMain.handle("h3:wfEditorClose", async () => exitWfEditorView());
  ipcMain.handle("h3:forceKillBackend", async () => forceKillBackend("manual"));
  ipcMain.handle("h3:getLock", async () => ({ ok: true, lock: refreshStaleLock() }));
  ipcMain.handle("h3:consoleTail", async (e, n) => consoleTail(n));
  ipcMain.handle("h3:consoleClear", async () => clearConsoleLog());
  /* 管理窗左侧 Console 停靠面板：页面报来开合与宽度，宿主把窗口往左撑 / 收 */
  ipcMain.handle("h3:setConsolePane", async (e, opts) => setConsolePane(opts || {}));
  /* 右上角「ComfyUI」：一键在浏览器打开工作流编辑界面（start=true 时先拉起后端） */
  ipcMain.handle("h3:openComfyUI", async (e, opts) => openComfyUiInBrowser(opts || {}));
  ipcMain.handle("h3:open", async () => openConsoleWindow());
  ipcMain.handle("h3:close", async () => closeConsoleWindow());
  ipcMain.handle("h3:removePluginMeta", async () => removePluginMetaOnly());
  ipcMain.handle("h3:setLaunchOpts", async (e, opts) => {
    opts = opts || {};
    const patch = { optVramProfileVer: OPT_VRAM_PROFILE_VER };
    if (opts.optDisableDynamicVram != null) {
      patch.optDisableDynamicVram = !!opts.optDisableDynamicVram;
    }
    if (opts.optDisableComfyCompiler != null) {
      patch.optDisableComfyCompiler = !!opts.optDisableComfyCompiler;
    }
    if (opts.optDisablePinnedMemory != null) {
      patch.optDisablePinnedMemory = !!opts.optDisablePinnedMemory;
    }
    if (opts.optFp16Intermediates != null) {
      patch.optFp16Intermediates = !!opts.optFp16Intermediates;
    }
    if (opts.optExpandableSegments != null) {
      patch.optExpandableSegments = !!opts.optExpandableSegments;
    }
    if (opts.optReserveVramGb != null) {
      const n = Number(opts.optReserveVramGb);
      if (Number.isFinite(n) && n >= 0) patch.optReserveVramGb = normalizeReserveVramGb(n);
    }
    if (opts.optVramHeadroomGb != null) {
      const n = Number(opts.optVramHeadroomGb);
      if (Number.isFinite(n) && n >= 0) patch.optVramHeadroomGb = normalizeVramHeadroomGb(n);
    }
    if (opts.optModelTier != null) {
      patch.optModelTier = normalizeModelTier(opts.optModelTier);
    }
    /* 系统内存缓存保留下限（GB）；0 = 不加 --cache-ram，退回 ComfyUI 默认 */
    if (opts.optCacheRamGb != null) {
      const n = Math.round(Number(opts.optCacheRamGb));
      if (Number.isFinite(n) && n >= 0) patch.optCacheRamGb = n;
    }
    /* 内存护栏：任务之间回收后端进程（治「跑几单之后内存持续攀升」） */
    if (opts.optRebuildOnRamHigh != null) {
      patch.optRebuildOnRamHigh = !!opts.optRebuildOnRamHigh;
    }
    /* 后端 BLAS / OpenMP 线程上限（也是 arena 碎片的一个杠杆）；0 = 不改环境变量 */
    if (opts.optArenaThreads != null) {
      const n = Math.round(Number(opts.optArenaThreads));
      if (Number.isFinite(n) && n >= 0 && n <= 64) patch.optArenaThreads = n;
    }
    saveConfig(patch);
    const cfg = loadConfig();
    return {
      ok: true,
      optDisableDynamicVram: cfg.optDisableDynamicVram === true,
      optDisableComfyCompiler: cfg.optDisableComfyCompiler !== false,
      optDisablePinnedMemory: cfg.optDisablePinnedMemory !== false,
      optFp16Intermediates: cfg.optFp16Intermediates !== false,
      optExpandableSegments: cfg.optExpandableSegments === true,
      optReserveVramGb: normalizeReserveVramGb(cfg.optReserveVramGb),
      optVramHeadroomGb: normalizeVramHeadroomGb(cfg.optVramHeadroomGb),
      optModelTier: normalizeModelTier(cfg.optModelTier),
      optCacheRamGb: Number(cfg.optCacheRamGb) > 0 ? Math.round(Number(cfg.optCacheRamGb)) : 0,
      optRebuildOnRamHigh: cfg.optRebuildOnRamHigh !== false,
      optArenaThreads: Number(cfg.optArenaThreads) > 0 ? Math.round(Number(cfg.optArenaThreads)) : 0,
      note: "下次启动后端时生效",
    };
  });
  ipcMain.handle("h3:downloadLowVramModels", async () => {
    if (installing) return { ok: false, error: "installing", message: "当前已有安装或下载任务在运行" };
    const cfg = loadConfig();
    const safe = isSafeInstallDir(cfg.installDir);
    if (!safe.ok) return { ok: false, error: safe.error || "empty_dir", message: "尚未配置 H3 安装目录" };
    const installDir = safe.path;
    const comfy = comfyDir(installDir);
    if (!comfy || !fs.existsSync(join(comfy, "venv", "Scripts", "python.exe"))) {
      return { ok: false, error: "no_venv", message: "请先完成 H3 基础环境安装后再下载 16G 省显存权重" };
    }
    syncScaffoldToInstall(installDir);
    const dlScript = join(installDir, "scripts", "download_models.ps1");
    if (!fs.existsSync(dlScript)) {
      return { ok: false, error: "no_script", message: "缺少下载脚本：" + dlScript };
    }
    installing = true;
    installCancel = false;
    appendConsole("[w6a8] 开始下载官方 16G 省显存权重（pruned_w6a8 14.9G + video_vae_int8_convrot 2.6G，无额外 LoRA）…");
    try {
      const r = await runPs(dlScript, ["-ModelTier", "w6a8"], { cwd: installDir });
      if (r.code !== 0) {
        const msg = "下载 16G 省显存权重失败（退出码 " + r.code + "）";
        appendConsole("[w6a8] " + msg);
        return { ok: false, error: "download_failed", message: msg };
      }
      appendConsole("[w6a8] 16G 省显存权重已就绪（下次生成自动按显存或权重档位选用）");
      return { ok: true, message: "16G 省显存权重已就绪" };
    } catch (e) {
      const msg = String((e && e.message) || e);
      appendConsole("[w6a8] 下载异常：" + msg);
      return { ok: false, error: "download_error", message: msg };
    } finally {
      installing = false;
    }
  });
  ipcMain.handle("h3:freeDisk", async () => {
    const cfg = loadConfig();
    const dir = cfg.installDir || app.getPath("home");
    const freeGb = await freeDiskGb(dir);
    return { ok: true, freeGb, needGb: DISK_HINT_GB };
  });
}

/** 退出时只关控制台窗；后端进程由主进程退出收尾统一结束（main.js 的 before-quit → vramShutdownAll）。 */
function shutdownH3UiOnly() {
  if (_comfyReg) {
    try { _comfyReg.closeConsoleWindow(); } catch {}
  }
  try {
    if (consoleWin && !consoleWin.isDestroyed()) consoleWin.close();
  } catch {}
  consoleWin = null;
  stopGpuPolling();
}

function getInstalledWeights() {
  try {
    const cfg = loadConfig();
    const cDir = comfyDir(cfg.installDir);
    return comfyRuntime.listInstalledWeights(cDir).flat || [];
  } catch {
    return [];
  }
}

module.exports = {
  registerH3Ipc,
  /* MCP 自用回环（mtnode_generate kind:video）：与画布节点同一条生成链、同一把全局音视频锁 */
  generateVideo,
  postProcessVideo,
  cancelGenerate,
  shutdownH3UiOnly,
  statusForUi,
  workflowLibrary,
  getInstalledWeights,
  /* 显存释放钩子：主进程 local-model-vram.js 收进统一编排表（画布节点运行前后 + 顶栏按钮） */
  vramHooks,
  PLUGIN_ID,
  DISK_HINT_GB,
};
