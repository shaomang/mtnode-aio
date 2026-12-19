"use strict";
/* 桌宠独立进程：必须带 --mtnode-pet（勿用环境变量判角色，避免污染主程序启动） */
if (process.argv.includes("--mtnode-pet")) {
  require("./pet/standalone-main.js");
  return;
}
/* 应用独立进程（Standalone）：彻底脱离 MTNode 主进程运行，必须带 --mtnode-app-standalone */
if (process.argv.includes("--mtnode-app-standalone")) {
  require("./app-standalone-main.js");
  return;
}
/* llama.cpp 托盘独立进程：MTNode 退出时由宿主收尾一并结束（见本文件 before-quit） */
if (process.argv.includes("--mtnode-llama-tray")) {
  require("./llama/tray-main.js");
  return;
}
/* Breeze TTS 2 托盘独立进程：避免拉起完整主窗口实例并在启动时清扫算力沙箱 */
if (process.argv.includes("--mtnode-breeze-tray")) {
  require("./breeze/tray-main.js");
  return;
}

const {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  shell,
  clipboard,
  Menu,
  Tray,
  Notification,
  nativeImage,
  screen,
  safeStorage,
  session,
  globalShortcut,
} = require("electron");
const path = require("path");
const fs = require("fs");
/* UTF-8 增量解码器：网络分片会从多字节字符中间切断（一个汉字 3 字节），逐块
   Buffer.toString("utf8") 会在断点吐出 U+FFFD（界面上就是「附???」），
   而且这串替换字符会随流式正文一路写进笔记 / 文档。见 streamTextChat。 */
const { StringDecoder } = require("string_decoder");
const { launchDetached } = require("./main-exec-launch.js");
const videoApi = require("./video-api.js");
const klingMcpMod = require("./kling-mcp.js");
/* 常驻托盘 + 关闭收托盘 + 任务完成系统通知（本次需求）：主进程侧状态都在这个小模块里，
   见 main-tray-notify.js 文件头。这里只做接线：close / window-all-closed / before-quit
   与托盘、通知 IPC 的挂点；渲染层只负责判定「什么时候该提醒」。 */
const { createTrayNotify } = require("./main-tray-notify.js");
/* 快捷会话小窗（独立窗口 · 全局唯一 · 左下角入口 + 全局 F1）：
   窗口唯一性 / 位置记忆 / 全局热键 / 与主窗渲染层的中继都在这只模块里，见文件头。
   agent 逻辑不在这里 —— 会话列表 / 发指令 / 最后回复 / 停止全部中继给主窗渲染层
   （renderer/app-mini-chat-host.js），主进程只做一个转接头。 */
const { createMiniChat } = require("./mini-chat-window.js");
let miniChat = null;
const trayNotify = createTrayNotify({
  app,
  Tray,
  Menu,
  Notification,
  nativeImage,
  ipcMain,
  /* 托盘 / 通知图标用 renderer/img/tray.png（= build/icon.png 的副本，256×256）：
     build/ 是 electron-builder 的 buildResources 目录，**不进 asar**，打包后
     join(__dirname,"build","icon.png") 取不到文件（窗口图标一直是静默回落）。
     renderer/** 在 build.json 的 files 白名单里，托盘与通知图标必须走这条可靠的路径。 */
  iconPath: path.join(__dirname, "renderer", "img", "tray.png"),
  getMainWin: () => mainWin,
  log: (msg) => {
    try {
      errLog(msg);
    } catch (_) {}
  },
});
trayNotify.register();
/* 隐藏进程宿主：运行期拉起的外部进程统一隐藏启动 + 按 runId 记账 + 随运行/退出回收 */
const procHost = require("./main-proc-host.js");
/* 函数节点运行时：一次运行 = 一个 worker 线程 + 一个 runId
   （用户 JS 不再在渲染进程主线程同步执行 —— 修复「跑函数节点把 MTNode 锁死」） */
const { createFnRuntime } = require("./fn-runtime.js");
/* 桌面 / 窗口截图（函数节点的 mtnode.screenShot 走它；拍完落盘在数据目录下 captures/） */
const { createDesktopCapture } = require("./desktop-capture.js");
/* 截图标注工具（Ctrl+Alt+A）：拍屏 → 全屏浮层里框选 + 标注 → 成品落 captures/、
   带编号备注的 Markdown 写进剪贴板。与 desktop-capture.js 是「上层工具 / 底层抓屏」的关系，
   口径见 screenshot-overlay.js 文件头。 */
const { createScreenshotTool } = require("./screenshot-overlay.js");
let screenshotTool = null;
const zlib = require("zlib");
const http = require("http");
const https = require("https");
const { pathToFileURL, fileURLToPath } = require("url");
/* gifenc 延迟加载：模块缺失时仅影响 GIF 生成，不会导致启动崩溃 */
let _gifenc = null;
function gifenc() {
  if (!_gifenc) _gifenc = require("gifenc");
  return _gifenc;
}

/* dsh agent 适配器（网关侧车）：全部 dsh 能力经此模块，契约见 dsh/DESIGN.md。
   本文件与渲染层不 import 任何 dsh 代码，dsh 升级只触及 dsh/gateway/。 */
const { createDshAdapter, gatewayPath: dshGatewayPath, dshKernelVersion } = require("./dsh/main-dsh.js");
/* 微信 / QQ 通道（footer 那颗「IM 播报」）：官方长连接（QQ 开放平台 WS + 腾讯 iLink 长轮询），
   零依赖、不走中转。本文件只做通道与转发；手机发来的话交给渲染层的**固定 IM 会话**派活
   （renderer/app-im-agent.js），主进程不自己起一轮无状态运行 —— 那样既没有上下文，也会把
   全局模型值原样发给网关（`deepseek-v4.1-flash` 那类 400 就是这么来的）。
   契约见 im-bridge.js 文件头。 */
const { createImBridge } = require("./im-bridge.js");
/* 「一站式获取凭据」的校验 / 脱敏 / 真校验内核（im-guide.js）：面板上引 Agent 建机器人、
   扫码、粘贴都只是「把值递过来」，校验与落盘在这里，主进程不读任何 DOM。 */
const { createImGuide } = require("./im-guide.js");
/* 手机 IM 头像图（im-avatar.js）：把应用图标做成圆形裁切安全的 512×512 PNG，
   面板要「换成这个头像」时直接用产物路径，自己不做图。 */
const { createImAvatar } = require("./im-avatar.js");
const { createMcpHost } = require("./mcp-server.js");
/* 子代理策略（嵌套深度 / 后台并行委派 / fork / 总开关）→ 只改写 cordis.yml 里
   subagent* 这 8 行的配置值与 disabled 取值；dsh 三层契约一字未动。
   口径与网关的 applyCordisPreset 同源：新运行时（新会话）首个回合即用所选值。 */
const { applySubagentPolicy, policyFromConfig } = require("./dsh-agent-policy.js");
/* 上下文压缩策略（开关 / 早中晚三档）→ 只改写 cordis.yml 里 compaction-basic 那一行的
 * config（thresholdRatio / retainRatio / modelPolicies / auto）；dsh 三层契约一字未动。
 * 与子代理策略同一口径：启动时与每次保存配置后写入，下一个新会话生效。 */
const { applyCompactPolicy, compactPolicyFromConfig } = require("./dsh-compact-policy.js");
const I18n = require("./renderer/i18n.js");
/* 画布文档服务（读侧 + 写档）：Agent 读写画布这件事从渲染层搬到主进程 —— 开关
 * canvases.docService = off|read|write，缺省 off（off 时一行都不走这里，IPC 也直接回 off，
 * 行为与今天完全一致）。服务本体跑在 utilityProcess 里（任务 7/8），主进程只转发 + 落盘 +
 * 管生命周期；起不来 / 崩了就回落 read。单处 require：渲染层只经 preload 白名单拿结果。 */
const { createCanvasDocService } = require("./canvas-doc/canvas-doc-service.js");
/* 服务进程客户端（任务 7/8）：服务本体跑在 utilityProcess 里，主进程只转发 + 落盘 + 管生命周期 */
const { createCanvasDocClient } = require("./canvas-doc/canvas-doc-client.js");
const {
  registerUpdateIpc,
  startBackgroundCheck,
  /* 退出钩子唯一的交换入口（见下面 before-quit 那一段）：**要用户点过「重启并更新」**（updater.js
     里的进程内批准闸 swapApproved）且有 pending-swap.json 才拉交换器，其余情况一个进程都不起 ——
     退出应用本身不算批准。判据与拉起都在 updater.js 里，main.js 只负责「什么时候」。 */
  swapOnQuit,
} = require("./updater.js");
const { registerPetIpc, shutdownPet } = require("./pet/main-pet.js");
/* MOSS-TTS-Nano 内置语音后端（随包、首次启用自动下载，状态栏那枚 TTS 开关）：
   退出时 shutdownMossTts 收掉常驻工作进程，不留后台 python。 */
const { registerMossTtsIpc, shutdownMossTts } = require("./moss-tts/main-moss-tts.js");
/* DeepSeek 云端语音（官方 TTS / ASR）：无后端进程，只有两条 HTTPS 与一条 WSS 通道，
   提供商 Key 由渲染层从官方那条提供商带下来（节点与按钮都不允许换别家）。 */
const { registerDsSpeechIpc } = require("./ds-speech/main-ds-speech.js");
/* 音频分析后端（内置 · 只依赖 numpy · 无插件卡）：画布节点 audio_spectrum 的拍点 / 段落 / 频谱。
   首次按需建 venv 并起本机服务（8774 起顺延），退出时 shutdownAudio 调 /shutdown 再 kill。 */
const { registerAudioIpc, shutdownAudio } = require("./audio/main-audio.js");
const { registerAppPluginsIpc, shutdownAppPlugins, openWindowPlugin, pluginBackendSnapshot } = require("./plugins/main-app-plugins.js");
/* 用户自建插件（声明式 · <数据目录>/user-plugins + mtnode-plugin.json）：扫目录即出画布节点 /
   MCP / 技能，不碰源码、升级不失效；一键修复与诊断导出也在这里（见 plugins/user-plugins.js） */
const { registerUserPluginsIpc, runStartupHealth: runUserPluginsHealth, backendSnapshot: userPluginBackendSnapshot } = require("./plugins/user-plugins.js");
/* 重后端注册中心（与插件体系并存）：Agent 在任务里现场装出来的工具装完登记 → 之后任何会话 /
   画布都能查到并复用；生命周期（进程 / 端口 / 健康）在这里管，**不做互斥**（注册表里的重后端
   一般不吃显存，可多个同时常驻；吃显存的插件后端另走 media-gen-global-lock），
   数据层在 backend-registry-store.js。退出时由 before-quit 统一停掉它拉起的进程。 */
const { registerBackendRegistryIpc, shutdownBackendRegistry } = require("./main-backend-registry.js");
/* 项目 manifest（<工程根>/manifest.json）：资产登记 / 版本 / 依赖图 / 增量重建。
   root 由渲染层定好传进来（显式 root > 画布工作目录），主进程不猜路径。 */
const { registerManifestIpc } = require("./main-manifest.js");
/* 质检节点（qa_text / qa_image / qa_video / qa_audio / qa_file）：ffprobe 硬指标 / 抽帧交给 VLM / 评分模板扫描 / 报告落盘 qa/reports/（见 main-qa-media.js） */
const { registerQaMediaIpc } = require("./main-qa-media.js");
/* MOSS-Music 本地音乐理解（kind mossmusic）：主进程宿主 + 控制台窗；后端单例有意不随 MTNode 退出
   （见 moss-music/main-moss-music.js 文件头）—— before-quit 只关控制台窗，不停它的 8790 服务。 */
const { registerMossMusicIpc, shutdownMossMusicUiOnly } = require("./moss-music/main-moss-music.js");
/* 本地音乐生成后端（YuE2）：退出时由 before-quit 收尾一并结束 */
const { registerYueIpc, shutdownYueUiOnly } = require("./yue/main-yue.js");
const { registerH3Ipc, shutdownH3UiOnly } = require("./h3/main-h3.js");
const {
  refreshStaleLock: refreshMediaGenLock,
  loadLock: loadMediaGenLock,
  clearLock: clearMediaGenLock,
} = require("./media-gen-global-lock.js");
/* 插件报错总线：各本地后端宿主的失败统一上报；init 推弹窗 + 会话修复，resetDebounce 供修复回执清窗（见 plugin-error-repair.js） */
const { initPluginErrorBus, resetDebounce } = require("./plugin-error-repair.js");
/* 插件**安装窗**编排：8 个后端宿主 + 窗口插件 + 桌宠的安装链统一在这只窗里逐步骤显示；
   各宿主把安装脚本的步骤行上报到这里，失败停在失败步并给「交给 mtnode 会话修复」（见 plugins/main-install.js） */
const installHost = require("./plugins/main-install.js");
/* ComfyUI 统一控制台主题总线（4 档主题实时同步到已开的控制台窗口） */
const comfyTheme = require("./comfy/comfy-theme.js");
const comfyConsoleHost = require("./comfy/main-comfy-console.js");
/* 安装进程树的统一登记/强杀（powershell → pip / python / curl）：取消安装与**应用退出**都走它 */
const installKillCore = require("./plugins/install-cancel.js");
/* 插件**安装后自检**的内核（本轮需求）：各生成类宿主在 require 期登记自己的自检，
   结果落 <数据目录>/plugin-selfcheck/，主窗口插件界面据此在卡片封面左上角打勾（只给自检通过的） */
const pluginSelfcheck = require("./plugins/plugin-selfcheck.js");
const { registerLlamaIpc, shutdownLlamaUiOnly, isLlamaProvider, ensureModel: ensureLlamaModel } = require("./llama/main-llama.js");
/* 本地 TTS 后端（Breeze TTS 2）：管理服务与引擎都由退出收尾一并结束 */
const { registerBreezeIpc, shutdownBreezeUiOnly } = require("./breeze/main-breeze.js");
const { registerRemotionIpc, shutdownRemotionUiOnly } = require("./remotion/main-remotion.js");
/* Paseo 手机接管（应用插件 kind paseo，id paseo-remote）：检测 / 复用或安装 Paseo 后端、
   配对二维码、把 MTNode 会话注册成 Paseo 的 ACP provider，并管住「远程连接」总开关。
   sessionGate 会被 mcp() 取用（会话族闸门），故这个 require 必须早于任何 mcp() 调用。 */
const paseoRemote = require("./paseo/main-paseo.js");
/* Blender 本地插件（应用插件 kind blender，id blender-local）：官方下载 + sha256 校验的便携包安装、
   mcp-for-blender addon、把 MCP 行写进 dsh-home/cordis-user.yml、装完的端到端冒烟。
   它不托管常驻后端：只有插件自己拉起的 Blender（冒烟 / 控制台点「启动」）算它的，退出时收掉。 */
const blenderPlugin = require("./blender/main-blender.js");
/* 本地语音转写（官方本地 SenseVoice，跑在 dsh 运行时里）：主进程只留「转写缓存 +
   音频读盘」这条小内核，识别本身走 dsh:speech 通道（见 speech-store.js 头部口径） */
const { registerSpeechIpc } = require("./speech-store.js");
/* 音频 / 视频 → 字幕（每条字幕的起止秒 + SRT/VTT 文本）：画布内置工具「音频转字幕」
   经 fn-runtime 的 mtnode.subtitle 桥调到这里；识别仍走 dsh 语音通道（同一份 SenseVoice
   权重），切句用 ffmpeg，字幕排版与 Agent 工具 audio_subtitle 共用
   dsh/gateway/subtitle-cues.mjs。 */
const { subtitleFromMedia } = require("./media-subtitle.js");
/* InfiniteTalk 数字人（Wan2.1 I2V 14B）：独立 ComfyUI 后端 + 分块续写宿主，
   见 infinitetalk/main-infinitetalk.js。与 H3 同口径：退出收尾一并结束。 */
const {
  registerInfinitetalkIpc,
  shutdownInfinitetalkUiOnly,
} = require("./infinitetalk/main-infinitetalk.js");
/* SoulX-FlashHead Lite（1.3B 实时流式数字人）：官方推理仓库 + 自带 stdlib HTTP 服务，
   见 soulxflashhead/main-soulxflashhead.js。与 H3 / InfiniteTalk 同口径：退出收尾一并结束。 */
const {
  registerSoulxflashheadIpc,
  shutdownSoulxflashheadUiOnly,
} = require("./soulxflashhead/main-soulxflashhead.js");
/* FLUX 3 Image Klein（5.6B 蒸馏 · INT8 / BF16）：独立 ComfyUI 后端（8197），
   见 flux3klein/main-flux3klein.js。与 H3 同口径：控制台窗在 before-quit 先关，
   后台 ComfyUI 进程由 vramShutdownAll 走宿主 hard() 一并结束（不把显存留给系统）。 */
const {
  registerFlux3KleinIpc,
  shutdownFlux3KleinUiOnly,
} = require("./flux3klein/main-flux3klein.js");
/* Qwen Image 2.1（7B DiT · INT8 / Turbo INT8）：独立 ComfyUI 后端（8196），
   见 qwenimage/main-qwenimage.js。与 FLUX 3 Klein 同口径：控制台窗在 before-quit 先关，
   后台 ComfyUI 进程由 vramShutdownAll 走宿主 hard() 一并结束。 */
const {
  registerQwenImageIpc,
  shutdownQwenImageUiOnly,
} = require("./qwenimage/main-qwenimage.js");
/* Krea 2（12.9B DiT · Turbo INT8 / Hires / RAW / Style Reference / 多 LoRA）：独立 ComfyUI 后端（8195）。 */
const {
  registerKrea2Ipc,
  shutdownKrea2UiOnly,
} = require("./krea2/main-krea2.js");
/* MOSS Image（5B DiT + Qwen3.5-9B · SFT / Hires+TSR / Pro-TSR / Edit r64 / 多 LoRA）：独立 ComfyUI 后端（8194）。 */
const {
  registerMossImageIpc,
  shutdownMossImageUiOnly,
} = require("./mossimage/main-mossimage.js");
/* SeedVR2 图像超分辨率（单图 4K 超分 · 3B INT8 默认 / 7B Sharp INT8 可选）：独立 ComfyUI 后端（8193）。 */
const {
  registerImageUpscaleIpc,
  shutdownImageUpscaleUiOnly,
} = require("./imageupscale/main-imageupscale.js");
const { patchProviders } = require("./config-providers.js");
/* 文本 → PDF 落盘内核（隐藏窗口 + printToPDF，公式排版与画布预览同源，见 pdf-write.js） */
const pdfWrite = require("./pdf-write.js");
/* 演讲者第二屏窗口（主窗禁止 window.open），见 slides-export.js
   （渲染层的 research:slidesPresenter 走它） */
const slidesExport = require("./slides-export.js");
const { registerToolsIpc } = require("./tools-store.js");
/* 工作流库（跨画布复用「一颗节点层」= 封装好的工作流，见 workflow-store.js） */
const { registerWorkflowsIpc } = require("./workflow-store.js");
const { registerAssetsIpc, registerThumbProtocol } = require("./assets-store.js");
/* 存储占用与清理（设置 · 存储占用与清理）：统计各类冗余占用 + 按类清理，判据是
   「文件还被不被 MTNode 用着」（见 storage-clean.js） */
const { registerStorageIpc, setScanLocale } = require("./storage-clean.js");
/* 工作目录临时文件（.mtnode / .mtnode-input / recordings）的占用统计与清理：
   顶栏「工作目录占用与清理」与设置里的同名入口共用这一个面板（见 workspace-temp.js）。 */
const { registerWorkspaceTempIpc } = require("./workspace-temp.js");
/* 应用宿主（用户自建应用）：根目录 / 云端目录 / 安装·更新·卸载 / 导出 zip / 变更探测 /
   独立窗口（preload-app.js 的 window.appHost），见 apps-store.js */
const {
  registerAppsIpc,
  shutdownApps,
  setQuitHandler,
  notifyWindowChanged: notifyAppWindowChanged,
  /* 画布镜像的脏标记 + 空闲/退出刷（任务 7/8）：画布落盘链只记脏，不再每次同步镜像一份
     （真正的写镜像在 apps-store.js 的 mirrorAppCanvas 里，这里不再需要它） */
  markAppCanvasMirror,
  flushAppCanvasMirror,
  /* 函数节点的 mtnode.image(...) 复用应用通道的同一份图像内核（见 fnImageCall）；
     图像后端清单给主窗口渲染层（函数节点头部「图像后端」按钮列候选）。 */
  hostImageGenerate,
  imageBackendsForUi,
} = require("./apps-store.js");
/* Standalone 独立应用入口生成（.exe）与本机宿主桥接服务（独立应用按需回调 MTNode） */
const { writeRuntimeManifest } = require("./app-standalone-launcher.js");
const { createHostBridgeServer } = require("./app-standalone-bridge.js");
let standaloneHostBridge = null;
/* 应用节点（画布上的 kind appnode）：可绑清单 / 应用解析 / 数据根（落在画布工作目录的
   apps-data 里）/ 工作目录内文件读写。见 apps-node-store.js。 */
const { registerAppsNodeIpc } = require("./apps-node-store.js");
/* 应用 / 插件窗口的重能力桥（画布 / agent / 文件 / 工具 / 联网）：中继到主窗口渲染层执行，
   见 app-host-bridge.js 的文件头（画布真源只在渲染层，主进程只做认证 / 授权 / 中继）。 */
const { createAppHostBridge } = require("./app-host-bridge.js");
/* 全局音视频互斥锁（本地大模型一张卡只跑一个）：应用通道列图像后端 / 出图前先看它 */
const mediaGenLock = require("./media-gen-global-lock.js");
/* 本地模型显存释放编排器（h3 / yue / llama 共用一套口径）：
   运行前先释放别人的、收尾再释放自己的，治好「显存没还回去 → 下一个后端卡死」（见 local-model-vram.js） */
const vramRelease = require("./local-model-vram.js");
/* 系统资源探针（顶栏「性能」面板的数据真源：CPU / 内存 / GPU / 磁盘 / 网速 / 连接数 /
   后端端口监听）。采样要 spawn nvidia-smi / PowerShell / netstat，且重查询必须缓存，
   所以统一收在主进程一处，渲染层只拉读数（见 perf-probe.js 顶部口径）。 */
const perfProbe = require("./perf-probe.js");
/* AI 事实库（每张画布一份的极简条例库）：固定文件 <画布文件夹>/团队事实库/AI/ai-facts.json
   的主进程读写 + 落盘守卫（见 ai-facts-store.js） */
const { registerAiFactsIpc } = require("./ai-facts-store.js");
/* 「活动流」留痕库（浏览器动作 + shell 命令 + 文件读写摘要；只落个人数据目录，
   不进模型上下文）。见 activity-store.js 顶部口径。 */
const activityStore = require("./activity-store.js");
/* 助手侧三股流（会话流 / 活动流 / 文件树）的**独立渲染进程**宿主（任务 8/8）：
   assist.isolation = off|on|window；off = 今天的内嵌路径，本模块一次都不起进程。
   见 assist-isolation.js 顶部口径与 docs/assist-isolation.md。 */
const assistIso = require("./assist-isolation.js");
/* 本机微信 PC 版检测 / 启动：纯主进程、零新依赖，不做注入与本地数据读取 */
const wechatPc = require("./wechat-pc.js");
/* 剪贴板里「被复制的图片文件」列表解析（CF_HDROP / FileNameW 的纯函数口径，见该文件顶部） */
const clipImages = require("./clipboard-images.js");
/* 系统剪贴板 ↔ 文件列表（Windows CF_HDROP）读写：文件页与资源管理器双向复制/剪切/粘贴。
   Electron 自带的 clipboard API 拿不到完整文件列表（只给第一项）、也写不出真正的
   CF_HDROP，所以读写都走 PowerShell + System.Windows.Forms，见该文件顶部口径。 */
const fsClipboard = require("./fs-clipboard.js");
/* 主进程侧只剩「完成音心跳」（sound:watch / sound:tick，见下面 setSoundWatch）：
   声音仍由渲染层 WebAudio 发出；主进程提醒音通道（sound-alert.js / sound:alert）早已移除，
   长任务音效与随包 all-done.wav 也一并下线（见 renderer/app-db.js）。 */
let dshAdapter = null;
function dshConfig() {
  /* 只为取 cfg.dsh 下 6 个标量，原本却把整份 config.json（当时本机 75.8 MB，其中
     agentSessions 转写 56.1 MB）读进来 parse 一遍。改走与 config:load 同一份缓存：
     启动链上 dsh:config / config:load / localeFromDisk 三次全量读合并成一次；
     会话拆到 agent-sessions/ 之后这份文件常态只有几百 KB。 */
  const c = loadConfigText(join(DATA(), "config.json"));
  const cfg = (c && c.obj) || {};
  const d = cfg.dsh || {};
  return {
    enabled: d.enabled !== false,
    nodePath: typeof d.nodePath === "string" ? d.nodePath : "",
    model: typeof d.model === "string" && d.model ? d.model : "deepseek-flash",
    maxTokens: (() => {
      const n = Number(d.maxTokens);
      return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
    })(),
    defaultWorkspace: typeof d.defaultWorkspace === "string" ? d.defaultWorkspace : "",
    workspaceFallback: join(DATA(), "dsh-workspace"),
  };
}
function dshLog(p) {
  try {
    fs.appendFileSync(join(DATA(), "dsh.log"), "[" + new Date().toISOString() + "] " + p + "\n");
  } catch {}
}
/* 把用户设置的子代理策略写进 dsh 组合（cordis.yml）。
   写入点：应用启动时（起网关之前）+ 每次 config:save 之后。
   字节真的变了才落盘（同 config.json 的「相同就不碰磁盘」口径），落盘走 tmp+rename 原子替换，
   免得与网关自己的改写（权限预设 / win32 sandbox 补丁）撞成半截文件。
   失败只记日志：组合改不动不该把应用启动或配置保存带崩。 */
function subagentPolicyPath() {
  try {
    /* 网关目录在打包态是「随包归档解到数据目录」的结果（见 dsh-node.js 的
       ensureGatewayRoot），所以这里必须走函数调用而不是一个常量路径。 */
    return path.join(path.dirname(dshGatewayPath(DATA())), "cordis.yml");
  } catch {
    return "";
  }
}
function syncSubagentPolicy(cfg) {
  const fp = subagentPolicyPath();
  if (!fp) return { ok: false, reason: "网关路径不可用" };
  try {
    if (!fs.existsSync(fp)) return { ok: false, reason: "cordis.yml 不存在" };
    const text = fs.readFileSync(fp, "utf8");
    const r = applySubagentPolicy(text, policyFromConfig(cfg));
    if (!r.changed) return { ok: true, changed: false };
    const tmp = fp + ".tmp" + process.pid;
    fs.writeFileSync(tmp, r.text, "utf8");
    fs.renameSync(tmp, fp);
    dshLog("subagent policy applied: " + JSON.stringify(policyFromConfig(cfg)));
    return { ok: true, changed: true };
  } catch (e) {
    dshLog("subagent policy failed: " + ((e && e.message) || String(e)));
    return { ok: false, reason: (e && e.message) || String(e) };
  }
}
/* 上下文压缩策略：与 syncSubagentPolicy 完全同构（同一份文件、同一套原子改写、
 * 同一个调用时机）。默认「开 · 中档」—— config.json 里没写过这一节时，
 * compactPolicyFromConfig 回落默认，而默认档的落地值与出货 cordis.yml 里那一行一致，
 * 所以首次启动不会产生任何字节变化（幂等）。 */
function syncCompactPolicy(cfg) {
  const fp = subagentPolicyPath();
  if (!fp) return { ok: false, reason: "网关路径不可用" };
  try {
    if (!fs.existsSync(fp)) return { ok: false, reason: "cordis.yml 不存在" };
    const text = fs.readFileSync(fp, "utf8");
    const r = applyCompactPolicy(text, compactPolicyFromConfig(cfg));
    if (!r.changed) return { ok: true, changed: false };
    const tmp = fp + ".tmp" + process.pid;
    fs.writeFileSync(tmp, r.text, "utf8");
    fs.renameSync(tmp, fp);
    dshLog("compact policy applied: " + JSON.stringify(compactPolicyFromConfig(cfg)));
    return { ok: true, changed: true };
  } catch (e) {
    dshLog("compact policy failed: " + ((e && e.message) || String(e)));
    return { ok: false, reason: (e && e.message) || String(e) };
  }
}
/* ── 「简报模型」：会话简报那次一次性调用用哪只模型（真源 config.dsh.brief）────────
 * 与 compact 同一个位置、同一个时机同步一份到主进程（配置落盘时 + 启动时），因为**手选**
 * 那一档的解析在主进程做：渲染层只下发 { brief:true }，提供商与模型由这里按快照补
 * （见 applyBriefSpec）。缺省（provider 空）= 跟随该会话当前的 provider / model —— 那是
 * 渲染层的会话状态，主进程不碰它，所以快照为空时原样放行，由渲染层显式带上会话那只。
 * 字段口径：provider 是 route（"deepseek-official" / "mtnode_<卡 id>"），model 是模型 id。 */
let briefModelSel = { provider: "", model: "" };
function syncBriefModel(cfg) {
  const b = (cfg && cfg.dsh && cfg.dsh.brief) || {};
  const provider = String(b.provider || "").trim();
  briefModelSel = {
    provider: provider,
    /* 跟随会话模型时 model 一并清空：留着上一个模型只会让人误会 */
    model: provider ? String(b.model || "").trim() : "",
  };
  return briefModelSel;
}
/* 一次性调用的 spec 补全：spec.brief = true 时把 provider / model 换成快照里那一份。
 * 服务商卡被删 / 停用认不出来时**不回落到别家**（与 filesProviderOf 同一纪律），
 * 直接回一句可操作的错，由渲染层原样冒给用户。 */
function applyBriefSpec(spec) {
  if (!spec || typeof spec !== "object" || !spec.brief) return { spec: spec };
  const out = Object.assign({}, spec);
  delete out.brief;
  if (!briefModelSel.provider) return { spec: out };
  const provider = filesProviderOf(briefModelSel.provider);
  if (!provider)
    return {
      error: I18n.t("「简报模型」所选的服务商已不可用，请在会话「模型」菜单里重选"),
    };
  out.provider = provider;
  out.model = briefModelSel.model || "";
  return { spec: out };
}

/* ── dsh 事件合批（16ms 一拍）───────────────────────────────────────────────
   网关把一次长回答拆成增量块下发（text / reasoning 各自逐块一帧，20k token ≈ 数千帧）。
   逐帧 webContents.send 的代价是每帧一次结构化克隆 + 渲染层一次 IPC 派发，
   几千帧下来这条单进程成本很可观（第 13 步要把会话流搬进独立进程，先把它削掉）。
   合批口径（严格保序、不改帧内结构）：
     · 只合 text / reasoning 且带非空 data.text 的增量帧；
     · 只与**紧邻的队尾帧**合并，且必须同 reqId + 同 turn/step/index —— 换块 / 换轮 /
       换流一律另起一帧，渲染层按这些字段归位的逻辑不受影响；
     · 其余任何帧（tool / tool-run / usage / question / approval / ix-drop / browser /
       session-event / error / done …）先把攒着的增量按序发出，再直发自己 ——
       渲染层看到的事件顺序与逐帧直发完全一致（done 一定排在它前面所有增量之后）；
     · data.text 直接拼接：渲染层本来就是往同一块里追加 data.text，语义不变。 */
const DSH_EVENT_BATCH_MS = 16;
let dshBatchFrames = [];   // 攒着待发的增量帧（已就地合并）
let dshBatchTimer = null;
let dshBatchKey = "";      // 队尾那帧的合并键：只与它同键的新帧才继续拼
function dshDeltaKey(ev) {
  const d = ev.data;
  return (ev.reqId == null ? "" : String(ev.reqId)) + "\u0001" + ev.type +
    "\u0001" + (d.turn == null ? "" : d.turn) +
    "\u0001" + (d.step == null ? "" : d.step) +
    "\u0001" + (d.index == null ? "" : d.index);
}
function dshFlushEvents() {
  if (dshBatchTimer) { clearTimeout(dshBatchTimer); dshBatchTimer = null; }
  if (!dshBatchFrames.length) return;
  const frames = dshBatchFrames;
  dshBatchFrames = [];
  dshBatchKey = "";
  if (!mainWin || mainWin.isDestroyed()) return;
  for (let i = 0; i < frames.length; i++) {
    mainWin.webContents.send("dsh:event", frames[i]);
    assistIsoFeed(frames[i]);
  }
}
/* 隔离渲染进程（assist.isolation = on|window）收**同一帧**：会话流 / 活动流要在那只进程里
   自己画，所以这条链必须从主进程转发，不能靠画布进程再转一道（那样等于没搬走）。
   没起宿主时这里只是一次 isHosting() 调用，逐帧零成本。 */
function assistIsoFeed(ev) {
  try {
    if (assistIso.isHosting()) assistIso.sendEvent(ev);
  } catch {}
}
function dshSendEvent(ev) {
  const isDelta = !!ev && (ev.type === "text" || ev.type === "reasoning") &&
    !!ev.data && typeof ev.data.text === "string" && ev.data.text !== "";
  if (!isDelta) {
    dshFlushEvents();
    if (mainWin && !mainWin.isDestroyed()) {
      /* 全部事件原样转发（含 reqId 为空的帧）：网关撤销「无在途归属」的提问 /
         审批卡时发的 ix-drop 就是 reqId:'' 的全局撤卡帧，它不属于任何一次 run
         的事件流，渲染层由 preload.dshOnIxDrop 在全局通道上按 id 兜底撤卡。 */
      mainWin.webContents.send("dsh:event", ev);
    }
    assistIsoFeed(ev);
    return;
  }
  const key = dshDeltaKey(ev);
  const tailIdx = dshBatchFrames.length - 1;
  if (tailIdx >= 0 && dshBatchKey === key) {
    const tail = dshBatchFrames[tailIdx];
    /* 顶层字段以新帧为准（reqId / type 同键必然相同），text 拼在旧文之后 */
    tail.data = Object.assign({}, tail.data, ev.data, { text: tail.data.text + ev.data.text });
  } else {
    dshBatchFrames.push(Object.assign({}, ev));
    dshBatchKey = key;
  }
  if (!dshBatchTimer) dshBatchTimer = setTimeout(dshFlushEvents, DSH_EVENT_BATCH_MS);
}
function dsh() {
  if (!dshAdapter) {    dshAdapter = createDshAdapter({
      dataDir: DATA(),
      appRoot: __dirname,
      errLog,
      log: dshLog,
      onEvent: (ev) => {
        dshSendEvent(ev);
        try {
          const { onYueDshEvent } = require("./yue/main-yue.js");
          if (typeof onYueDshEvent === "function") onYueDshEvent(ev);
        } catch {}
        try {
          const { onLlamaDshEvent } = require("./llama/main-llama.js");
          if (typeof onLlamaDshEvent === "function") onLlamaDshEvent(ev);
        } catch {}
        try {
          const { onBreezeDshEvent } = require("./breeze/main-breeze.js");
          if (typeof onBreezeDshEvent === "function") onBreezeDshEvent(ev);
        } catch {}
      },
    });
  }
  return dshAdapter;
}

/* ── MCP 服务端（第三方客户端接进来操作 MTNode，见 mcp-server.js / docs/mcp-server.md）──
   随应用启动即开监听（127.0.0.1 随机端口 + Bearer token，共识口径），面板里可关。
   执行不在这里：本进程只做协议与服务端，工具调用推给渲染层同一条执行路径
   （mcp:event → renderer/mcp-bridge.js → 既有宿主处理函数 → mcp:interact 回执）。 */
/* 自用回环：把自家 MCP 服务端挂进引擎的 MCP 客户端清单（只挂 generate / run / tools / session
   四项），让应用内 Agent 走**与第三方客户端完全相同**的入口 —— 同一套鉴权、审计、作业语义，
   不另开一条只有 agent 能走的后门。开关与端口由 mcp-server.js 决定（它调下面这个函数）。 */
const SELF_LOOP_NAME = "mtnode-self";
/* dsh-mcp-client 的传输名是**枚举**，不是自由字符串：
   node_modules/@deepseek-ai/dsh-mcp-client 的 Config = z.union([z.const('stdio'), z.const('streamable-http')])。
   早期这里写 'http' —— schema 直接判非法，那一行 MCP 服务器整条不加载，于是应用内 Agent
   拿不到任何 MCP 工具（2026-11-01 真机踩到：会话工具表里 0 个 MCP 工具）。 */
const MCP_TRANSPORT_HTTP = "streamable-http";
async function applySelfLoop(cfg) {
  const want = !!(cfg && cfg.enabled && cfg.url);
  const url = want ? String(cfg.url) : "";
  let rows = [];
  try {
    const list = await dsh().mcpList();
    /* 网关回的是 { servers: [...] }（gateway.mjs 的 case 'mcpList'，渲染层也按 r.servers 读）。
       早期这里错读成 list / list.list → 永远算成「列表里没有 mtnode-self」→ 每次启动都走
       mcpAdd → 撞「同名 MCP 服务器已存在」→ 静默失败，于是那行 url 一直停在旧端口：
       引擎连不上，应用内 Agent 就拿不到 mtnode_run / mtnode_generate。 */
    rows = Array.isArray(list)
      ? list
      : (list && Array.isArray(list.servers) && list.servers) || (list && list.list) || [];
  } catch (e) {
    /* 引擎没起来 / 数据目录不可用：不该影响 MCP 服务端本身，记一行就够 */
    return { ok: false, error: (e && e.message) || String(e) };
  }
  const cur = rows.find((r) => r && r.serverName === SELF_LOOP_NAME) || null;
  try {
    if (!want) {
      /* 关了就把那条撤掉：留着只会让 agent 每次调用都连不上（端口已变 / 服务端已停） */
      if (cur) await dsh().mcpRemove(SELF_LOOP_NAME);
      return { ok: true, enabled: false };
    }
    if (cur) {
      /* 端口每次启动都变：url 不一致就重写那一行（remove + add，引擎自己会重连）。
         也要比 transport：dsh-mcp-client 的枚举只认 stdio | streamable-http，早期这里
         写过 'http'（不在枚举里 → 整行非法 → 一个工具都不注册），只比 url 会让那行
         永远修不好。 */
      if (
        String(cur.url || "") === url &&
        String(cur.transport || "") === MCP_TRANSPORT_HTTP &&
        cur.disabled !== true
      ) {
        return { ok: true, enabled: true };
      }
      await dsh().mcpRemove(SELF_LOOP_NAME);
    }
    await dsh().mcpAdd({
      serverName: SELF_LOOP_NAME,
      transport: MCP_TRANSPORT_HTTP,
      url,
      args: "",
    });
    return { ok: true, enabled: true };
  } catch (e) {
    return { ok: false, error: (e && e.message) || String(e) };
  }
}

let mcpHost = null;
/* 媒体生成执行体（MCP 的 mtnode_generate 用）：单例，三路后端按需 require ——
   没装/没启用的后端不该在启动时就把它那套依赖拉起来。 */
let mediaAgentInst = null;
function mediaAgent() {
  if (!mediaAgentInst) {
    mediaAgentInst = require("./mcp-media-agent.js").createMediaAgent({
      image: (p) => fnImageCall(p),
      speech: (p) => require("./breeze/main-breeze.js").generateBreezeFile(p),
      video: (p) => require("./h3/main-h3.js").generateVideo(p),
      cancelVideo: (id) => require("./h3/main-h3.js").cancelGenerate(id),
      archive: (a) => require("./assets-store.js").importPathsIntoLibrary(a),
      log: (line) => {
        try {
          dshLog(line);
        } catch {}
      },
    });
  }
  return mediaAgentInst;
}
function mcp() {
  if (!mcpHost) {
    mcpHost = createMcpHost({
      dataDir: DATA(),
      appRoot: __dirname,
      /* 打包态：stdio 桥脚本在 resources/mcp-stdio.js（extraResources，asar 外）——
         外部 MCP 客户端用系统 Node 读不了 asar 内路径，故不进 asar。 */
      resourcesDir: process.resourcesPath || __dirname,
      /* 打包态 = 给第三方客户端的 stdio 口径要连 ELECTRON_RUN_AS_NODE=1 一起给
         （process.execPath 是 MTNodeAIO.exe，不带这条会被当主程序启动，见 mcp-server.js）。 */
      packaged: !!app.isPackaged,
      log: (line) => {
        try {
          dshLog(line);
        } catch {}
      },
      sendToRenderer: (ev) => {
        if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("mcp:event", ev);
        else if (mcpHost) mcpHost.settle({ id: ev.id, error: "MTNode 主窗口不可用，无法执行这次调用" });
      },
      /* 会话桥：会话族（mtnode_session_*）的读路径 + SSE 事件分发 */
      sessionBridge: sessionBridge(),
      /* 会话族闸门：「Paseo 手机接管」插件的「远程连接」总开关（默认关）。
         卡在协议面这一层 —— 关着时任何会话请求与 SSE 都进不来，见 paseo/main-paseo.js 的 sessionGate。 */
      sessionGate: () => paseoRemote.sessionGate(),
      /* GUI 族（mtnode_gui）不走渲染层：只有主进程拿得到 BrowserWindow 与 webContents，
         能往任意窗口注入脚本、能 capturePage 拍照（见 mcp-gui-agent.js）。 */
      gui: (action, params) => require("./mcp-gui-agent.js").run(action, params),
      /* 开发调试族（mtnode_dev）：与 GUI 族同一处「第一类在主进程执行」的工具。
         它另起一只隔离的调试实例并用 CDP 驱动它（见根目录 dev-agent.js），
         现场（数据目录 / 仓库根 / 是否打包态）与 dsh:dev 完全一致。 */
      dev: (action, params) => require("./dev-agent.js").run(action, params, devAgentOpts()),
      /* 媒体生成执行体（mtnode_generate）：四个后端都在主进程，且共用同一把音视频互斥锁
         （media-gen-global-lock.js）—— 自用回环与画布节点排的是同一队。 */
      media: mediaAgent(),
      /* 只读媒体通道（mtnode_media）：ffprobe / ffmpeg / 语音运行时都在主进程，
         执行体就是上面那只 mcpMediaRead（与画布读取的媒体清册共用同一份探测缓存）。 */
      mediaRead: (action, params) => mcpMediaRead(action, params),
      /* 自用回环（见 applySelfLoop）：自己调自己走的是同一套 MCP 契约 */
      selfLoop: (cfg) => applySelfLoop(cfg),
    });
  }
  return mcpHost;
}

/* ── appHost 重能力桥（画布 / agent / 文件 / 工具 / 联网）────────────────────────
 * 应用中心窗口（preload-app.js）与插件窗口（plugins/preload-window.js）共用这一份实例：
 *   ① 认发送方窗口（应用 id / 插件 id 由各自主进程模块的窗口表给出，页面自报的一律不认）；
 *   ② 认能力位声明（勾上即永久允许，没有首次授权弹窗；清单缺这一位就回 not_declared）；
 *   ③ 画布与会话的活儿一律推给主窗口渲染层（renderer/app-apphost-bridge.js）——
 *      画布真源与 agent 运行态只在渲染层，主进程不另写一套执行器。
 * 主窗口不在线时回结构化 not_ready（不装成功、不悬挂）。 */
let appHostBridgeInst = null;
function appHostBridge() {
  if (!appHostBridgeInst) {
    appHostBridgeInst = createAppHostBridge({
      getMainWin: () => mainWin,
      getDataDir: DATA,
      /* 能力位声明：只认本机真实存在的那份 app.json（apps-store 按磁盘判根） */
      getApp: (id) => require("./apps-store.js").appHostSummaryOf(id),
      t: (s) => I18n.t(s),
      log: (line) => {
        try {
          dshLog(line);
        } catch {}
      },
    });
  }
  return appHostBridgeInst;
}

const mk = (p) => {
  fs.mkdirSync(p, { recursive: true });
  return p;
};

/** 取某本地后端宿主登记的显存释放钩子（h3 / yue / llama / breeze / infinitetalk）。
 *  宿主只 export 一个 vramHooks()，模块加载失败或没接这一钩子时返回 {} ——
 *  那个后端就不参与释放，绝不影响其余的（也不影响启动）。 */
function vramHooksOf(host) {
  try {
    const mod = require("./" + host + "/main-" + host + ".js");
    if (mod && typeof mod.vramHooks === "function") return mod.vramHooks() || {};
  } catch (e) {
    try {
      console.log("[vram] hooks unavailable for " + host + ": " + ((e && e.message) || e));
    } catch {}
  }
  return {};
}
const join = (...a) => path.join(...a);

/* 默认 userData 固定在 appData/pipeline-console；可配置的「配置数据目录」
   （config.json / API Key / 工作流等）经指针文件指向，指针本身不可随数据目录迁移。 */
const APP_DATA_ROOT = path.join(app.getPath("appData"), "pipeline-console");
const DATA_ROOT_POINTER = path.join(APP_DATA_ROOT, "data-root.json");

function readDataRootOverride() {
  try {
    const j = JSON.parse(fs.readFileSync(DATA_ROOT_POINTER, "utf8"));
    const p = j && typeof j.path === "string" ? String(j.path).trim() : "";
    if (p && path.isAbsolute(p)) return path.resolve(p);
  } catch {}
  return null;
}

app.setPath(
  "userData",
  process.env.MTNODE_DATA_DIR || APP_DATA_ROOT,
);

function defaultDataDir() {
  return path.join(app.getPath("userData"), "pipeline-console");
}

/* 启动时解析一次：改目录后需重启才生效 */
const RESOLVED_DATA_DIR = (() => {
  if (process.env.MTNODE_DATA_DIR) return defaultDataDir();
  return readDataRootOverride() || defaultDataDir();
})();
const DATA = () => RESOLVED_DATA_DIR;

function applyMainLocale(l) {
  I18n.setLocale(l === "en" ? "en" : "zh");
  if (mainWin && !mainWin.isDestroyed()) {
    mainWin.setTitle(I18n.t("MTNode AI工作站 · MTNode AI Orchestrator"));
  }
}
function localeFromDisk() {
  try {
    /* 同 dshConfig：小文件走缓存，避免启动链上为一个小字段整份读 + parse 几十 MB */
    const c = loadConfigText(join(DATA(), "config.json"));
    const cfg = (c && c.obj) || {};
    return cfg && cfg.locale === "en" ? "en" : "zh";
  } catch {
    return "zh";
  }
}

let mainWin = null;
function win() {
  return mainWin;
}

/* ── 内嵌 webview 的总开关（who：主窗里的 guest 页；哪一只：只有 DeepSeek 官网会话页）───
   默认开：渲染层要内嵌 chat.deepseek.com 时不必先握手。关掉 = 之后任何一次挂载都被
   will-attach-webview 拒掉（已经在跑的 guest 不主动杀，渲染层自己销毁节点即可）。
   开关本身只是一颗布尔，没有窗口级 API —— 见 preload.js 的 webviewSetEnabled 两条桥。 */
let webviewAttachAllowed = true;
ipcMain.handle("webview:getEnabled", () => ({ ok: true, enabled: webviewAttachAllowed }));
ipcMain.handle("webview:setEnabled", (_e, on) => {
  webviewAttachAllowed = on !== false;
  return { ok: true, enabled: webviewAttachAllowed };
});

const crashReport = require("./crash-report");
crashReport.init({
  getDataDir: DATA,
  getVersion: () => {
    try {
      return appVersion();
    } catch {
      return app.getVersion();
    }
  },
  t: (s) => I18n.t(s),
});
/* 尽早挂上，避免启动阶段异常漏记 */
crashReport.installProcessHandlers();

function errLog(p) {
  crashReport.errLog(p);
}

/* ---------------- 磁盘工具 ---------------- */

function readJson(p, fb = null) {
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

/* ── config.json 的读取缓存 + 「内容没变就不落盘」（性能，不改语义）────────────
   历史：config.json 曾是「一切设置 + agentSessions 全量转写」的单一文件，本机实测
   75.8 MB（其中 agentSessions 56.1 MB / 74%）。一次 config:save 就要走「copyFileSync
   整份备份 + 读整份 + JSON.parse 整份 + JSON.stringify 整份 + 写整份」≈ 5 趟全量 I/O，
   全在主进程（它同时还在服务别的 IPC 与 dsh stdio）：探针实测单次同步 775 ms、
   窗口侧被拖住 p95 821 ms；启动链上 localeFromDisk / dsh:config / config:load 又把同一份
   文件整读 + parse 多次。

   现在 agentSessions 已拆到 agent-sessions/（见 agent-sessions-store.js），这份文件
   常态只有几百 KB —— 下面两档里的「小文件」那一档成为常驻路径（命中缓存 = 保存时
   不读盘、不 parse），超大档保留着给「用户从旧版本升上来、还没来得及迁移」的中间态兜底。

   两档处理，都不改变任何返回值：
   · 小文件（≤ CFG_CACHE_MAX_BYTES）：按 (mtimeMs, size) 记住「我们上一次写进去的那一份」
     的对象与文本 → 后续读全盘命中，合并时不再读盘 + parse，写前还能直接比对新旧文本。
   · 超大文件：不常驻（一份 55 MB 的 config 常驻 = 文本 ~101 MB + 对象图 ~83 MB 堆，
     拿内存换 CPU 不划算），但仍在这一次调用里读到文本并比对：**无变化的保存**
     不再 copyFileSync 一份几十 MB 的备份、也不再重写（同仓 config-providers.js
     的 `if (changed) { backup; write }` 早就是这个口径）。

   失效口径与渲染层 app-search.js 的 GS.wfCache 同一套（stat 变了就重读）：任何别的
   写入方（config-providers 的 patchProviders / 启动迁移 / 用户手工恢复备份）都会动
   mtime 或 size 而命中重读，坏档 / 读不到一律返回 null 交给调用方按旧路径兜底。 */
const CFG_CACHE_MAX_BYTES = 8 * 1024 * 1024;
let cfgCache = null; /* { mtimeMs, size, obj, text } | null */
function statOf(p) {
  try {
    return fs.statSync(p);
  } catch {
    return null;
  }
}
function parseConfigText(p) {
  let text = "";
  try {
    text = fs.readFileSync(p, "utf8");
  } catch {
    return null;
  }
  let obj = null;
  try {
    obj = JSON.parse(text);
  } catch {
    return null; /* 坏档：交给调用方按 readJson 的兜底口径处理，且绝不入缓存 */
  }
  if (obj === null || typeof obj !== "object") return null;
  return { obj, text };
}
function readConfigCached(p) {
  const st = statOf(p);
  if (!st) return null;
  if (st.size > CFG_CACHE_MAX_BYTES) {
    cfgCache = null; /* 超大档不值得常驻：顺手丢掉旧缓存，别让它占着内存 */
    return null;
  }
  if (cfgCache && cfgCache.mtimeMs === st.mtimeMs && cfgCache.size === st.size) {
    return cfgCache;
  }
  const got = parseConfigText(p);
  if (!got) return null;
  cfgCache = { mtimeMs: st.mtimeMs, size: st.size, obj: got.obj, text: got.text };
  return cfgCache;
}
/* 「这一次要用的对象 + 对应文本」：小文件走常驻缓存，大文件只在这一趟里读，不留存。 */
function loadConfigText(p) {
  const c = readConfigCached(p);
  if (c) return c;
  const got = parseConfigText(p);
  return got ? { obj: got.obj, text: got.text } : null;
}
/* 异步读盘版（config:load 专用）：命中缓存（小文件）直接交对象；未命中就异步读 + parse。
   会话拆出后 config.json 常态只有几百 KB（命中缓存即零 I/O）；这一路仍然保留异步读 ——
   它兜的是「用户从旧版本升上来、会话还没迁移」的那一次大文件读（本机曾 75 MB，
   一次 readFileSync 约占 150ms，是主进程事件循环上的硬阻塞）。JSON.parse 仍在主线程，
   这是 JS 的边界。返回值与同步路径同口径：读不到 / 坏档 / 非对象一律 null，交调用方
   按原路径（readJson 兜底）处理。 */
async function loadConfigTextAsync(p) {
  const st = statOf(p);
  if (!st) return null;
  if (st.size <= CFG_CACHE_MAX_BYTES) {
    if (cfgCache && cfgCache.mtimeMs === st.mtimeMs && cfgCache.size === st.size) return cfgCache;
  } else {
    cfgCache = null; /* 超大档不常驻（与同步路径同口径） */
  }
  let text = "";
  try {
    text = await fs.promises.readFile(p, "utf8");
  } catch {
    return null;
  }
  let obj = null;
  try {
    obj = JSON.parse(text);
  } catch {
    return null;
  }
  if (obj === null || typeof obj !== "object") return null;
  if (st.size <= CFG_CACHE_MAX_BYTES)
    cfgCache = { mtimeMs: st.mtimeMs, size: st.size, obj: obj, text: text };
  return { obj: obj, text: text };
}
function rememberConfigWritten(p, obj, text) {
  const st = statOf(p);
  cfgCache =
    st && st.size <= CFG_CACHE_MAX_BYTES
      ? { mtimeMs: st.mtimeMs, size: st.size, obj, text }
      : null;
}

/* ── config.json 的主进程写盘串行闸门 ────────────────────────────────────────
   同一份 config.json 有三个主进程写入方：config:save（渲染层全量）、
   config:patchProviders（插件同步）、写中转真票的 writeRelayKeyToConfig；
   启动链上还有一次性迁移。它们原本各写各的：A 读到旧内容 → B 写盘 → A 拿旧内容
   写回，B 那次改动就静默没了（现在靠「深合并 + 内容比对」尽量避，但没有真正串行）。
   这里给所有写入点一条 promise 链：任一时刻只有一次「读 → 合并 → 写」在跑，
   排队顺序即调用顺序。所有写盘本身都是同步的，链上不会有真正的等待。 */
let cfgWriteChain = Promise.resolve();
function queueCfgWrite(fn) {
  const run = cfgWriteChain.then(
    () => {
      try {
        return Promise.resolve(fn());
      } catch (e) {
        errLog("[config] 写盘失败：" + String((e && e.message) || e));
        return null;
      }
    },
    () => {
      try {
        return Promise.resolve(fn());
      } catch (e) {
        errLog("[config] 写盘失败：" + String((e && e.message) || e));
        return null;
      }
    },
  );
  cfgWriteChain = run.then(
    () => {},
    () => {},
  );
  return run;
}
/* 「读 → 改 → 内容变了才备份 + 原子写回」的最小写入口：
   config:patchProviders / 迁移后清旧键 / 中转 Key 都用它，免得每个调用点各写一遍。 */
function mutateConfigFile(fp, fn) {
  const c = loadConfigText(fp);
  const existing = (c && c.obj) || {};
  const next = Object.assign({}, existing);
  fn(next);
  const text = JSON.stringify(next);
  if (c && c.text === text) return true; /* 逐字没变：一次磁盘都不碰（同 config:save 口径） */
  backupConfigFile(fp);
  mk(path.dirname(fp));
  const tmp = fp + ".tmp" + process.pid;
  fs.writeFileSync(tmp, text, "utf8");
  fs.renameSync(tmp, fp);
  rememberConfigWritten(fp, next, text);
  return true;
}

/* ── 关闭主窗的行为（config.json 的 window.closeAction）────────────────────
   "ask" = 还没选过（点 ✕ 问一次，选完记住）；"minimize" = 缩回任务栏；
   "quit" = 直接退出。设置 · 窗口里可随时改（渲染层经 config:save 整份写回，
   window 已进 CONFIG_DEEP_MERGE_KEYS，不会被别处的旧副本抹掉）。 */
const CLOSE_ACTIONS = new Set(["ask", "minimize", "quit"]);
function closeActionFromDisk() {
  try {
    const c = loadConfigText(join(DATA(), "config.json"));
    const w = c && c.obj && c.obj.window;
    const v = String((w && w.closeAction) || "").trim();
    return CLOSE_ACTIONS.has(v) ? v : "ask";
  } catch {
    return "ask";
  }
}
function setCloseActionOnDisk(v) {
  const want = CLOSE_ACTIONS.has(String(v || "").trim()) ? String(v).trim() : "ask";
  return queueCfgWrite(() => {
    const fp = join(DATA(), "config.json");
    mutateConfigFile(fp, (next) => {
      const prev = cfgPlainObj(next.window) ? next.window : {};
      next.window = Object.assign({}, prev, { closeAction: want });
    });
    return { ok: true, closeAction: want };
  });
}

/* ── 会话转写（agentSessions）：从 config.json 拆到独立的 agent-sessions/ ──────
   背景与三条硬口径（懒加载 / 不写未加载的会话 / 写序先会话体后索引）写在
   agent-sessions-store.js 文件头。这里只负责把它接到 IPC 与启动链上。 */
const { createAgentSessionsStore } = require("./agent-sessions-store.js");
const { createSessionBridge } = require("./session-bridge.js");
/* 「Paseo 桥」的落点与配置片段真源（与 paseo/acp-bridge.mjs 共用同一份纯函数） */
const paseoInfo = require("./paseo/bridge-info.js");
let _sessionsStore = null;
function sessionStore() {
  if (!_sessionsStore) {
    _sessionsStore = createAgentSessionsStore({
      dataDir: () => DATA(),
      cfgFile: () => join(DATA(), "config.json"),
      log: (m) => errLog(String(m)),
      backup: (fp) => backupConfigFile(fp),
      /* 迁移收尾清理旧键：与其它写入点共用串行闸门 + 同一份「变了才写」实现 */
      mutateConfig: (fp, fn) => queueCfgWrite(() => mutateConfigFile(fp, fn)),
    });
  }
  return _sessionsStore;
}

function backupConfigFile(configPath) {
  try {
    if (!fs.existsSync(configPath)) return;
    const bakDir = join(path.dirname(configPath), "config-backups");
    mk(bakDir);
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const dest = join(bakDir, "config-" + stamp + ".json");
    fs.copyFileSync(configPath, dest);
    const files = fs
      .readdirSync(bakDir)
      .filter((f) => f.startsWith("config-") && f.endsWith(".json"))
      .map((f) => ({ f, t: fs.statSync(join(bakDir, f)).mtimeMs }))
      .sort((a, b) => b.t - a.t);
    for (const old of files.slice(30)) {
      try {
        fs.unlinkSync(join(bakDir, old.f));
      } catch {}
    }
  } catch {}
}
const wfIdOk = (id) => /^[A-Za-z0-9_-]{4,120}$/.test(String(id || ""));
const wfPath = (id) => join(DATA(), "save", String(id) + ".json");
/* 当前画布的工作目录（前台画布口径）：
   真源 = config.json 的 activeWorkflowId（切画布时渲染层写回）+ save/<id>.json 的 workspace。
   文件对话框没显式给 defaultPath 时用它当默认落点（Breeze 选参考音频、选本机素材等都走这里）；
   没设工作目录 / 目录已被删 → 返回空串，让系统对话框保持原来的默认行为。 */
function foregroundCanvasWorkspace() {
  try {
    const cfgFile = join(DATA(), "config.json");
    /* 走 config 常驻缓存（命中即零 I/O）；cache 不可用 / 坏档时退回 readJson 旧口径 */
    let cfg = null;
    try {
      const cached = readConfigCached(cfgFile);
      cfg = (cached && cached.obj) || null;
    } catch {}
    if (!cfg) cfg = readJson(cfgFile, null);
    const id = String((cfg && cfg.activeWorkflowId) || "");
    if (!wfIdOk(id)) return "";
    const wf = readJson(wfPath(id), null);
    const ws = String((wf && wf.workspace) || "").trim();
    if (!ws) return "";
    try {
      if (!fs.statSync(ws).isDirectory()) return "";
    } catch {
      return "";
    }
    return ws;
  } catch {
    return "";
  }
}
/* 只算路径不建目录：删除 / 校验一类的只读路径必须无副作用（assetDir 会 mkdir） */
const assetDirPath = (wfId) => join(DATA(), "assets", String(wfId));
const assetDir = (wfId) => mk(assetDirPath(wfId));
/* 误删画布的回收站：save/<id>.json + assets/<id> 整体搬进 trash/<时间戳>__<id>/ */
const TRASH_DIR = () => join(DATA(), "trash");

/* ── 桌面 / 窗口截图：函数节点 mtnode.screenShot 的落盘位置 ──────────
   与画布资产同根（数据目录下），用户升级 / 卸载不会带走；
   截图目录单独一份 captures/，便于「找那批截图」而不用在画布资产里翻。 */
const CAPTURE_DIR = () => join(DATA(), "captures");
function desktopCaptureOf() {
  return createDesktopCapture({
    outDir: mk(CAPTURE_DIR()),
    platform: process.platform,
  });
}
let _desktopCapture = null;
function desktopCapture() {
  if (!_desktopCapture) _desktopCapture = desktopCaptureOf();
  return _desktopCapture;
}
/* 截图标注工具的抓屏实例：它拍的是「冻结画面」这种中间产物（浮层关掉即删），
   单独一个 captures/raw/ 子目录，不与用户要的成品混在一起。 */
let _shotCapture = null;
function shotCapture() {
  if (!_shotCapture) {
    _shotCapture = createDesktopCapture({
      outDir: mk(join(CAPTURE_DIR(), "raw")),
      platform: process.platform,
    });
  }
  return _shotCapture;
}

/* ── 画布备份：每 5 分钟把 save/ 里各工作流 JSON 快照到独立的 save-backups/ 文件夹 ──
   与自动保存链路完全解耦：只做只读复制，绝不写 save/。copyFileSync 保留源文件
   mtime，因此「源 mtime ≤ 最新备份 mtime」即表示上次备份后无改动，直接跳过；
   每条工作流保留最近 72 份（≈6 小时），误删/改坏可从备份文件夹手工找回。 */
const WF_BACKUP_DIR = () => join(DATA(), "save-backups");
const WF_BACKUP_MS = 5 * 60 * 1000;
const WF_BACKUP_KEEP = 72;

function workflowBackupTick() {
  try {
    const srcDir = mk(join(DATA(), "save"));
    const bakRoot = mk(WF_BACKUP_DIR());
    for (const f of fs.readdirSync(srcDir)) {
      if (!f.endsWith(".json")) continue;
      const id = f.slice(0, -5);
      if (!wfIdOk(id)) continue;
      const src = join(srcDir, f);
      let st;
      try {
        st = fs.statSync(src);
      } catch {
        continue;
      }
      const dir = mk(join(bakRoot, id));
      let files = [];
      try {
        files = fs
          .readdirSync(dir)
          .filter((b) => b.startsWith(id + "-") && b.endsWith(".json"))
          .map((b) => ({ b, t: fs.statSync(join(dir, b)).mtimeMs }))
          .sort((a, b) => b.t - a.t);
      } catch {}
      if (files.length && st.mtimeMs <= files[0].t) continue;
      const name = id + "-" + new Date().toISOString().replace(/[:.]/g, "-") + ".json";
      try {
        fs.copyFileSync(src, join(dir, name));
      } catch {
        continue;
      }
      files = [{ b: name, t: st.mtimeMs }].concat(files);
      for (const old of files.slice(WF_BACKUP_KEEP)) {
        try {
          fs.unlinkSync(join(dir, old.b));
        } catch {}
      }
    }
  } catch {
    /* 备份失败绝不影响应用 */
  }
}

function workflowBackupStatus() {
  try {
    const dir = mk(WF_BACKUP_DIR());
    let count = 0;
    let latest = 0;
    for (const id of fs.readdirSync(dir)) {
      try {
        const d = join(dir, id);
        if (!fs.statSync(d).isDirectory()) continue;
        for (const b of fs.readdirSync(d)) {
          if (!b.endsWith(".json")) continue;
          count++;
          const s = fs.statSync(join(d, b));
          const born = s.birthtimeMs || s.mtimeMs;
          if (born > latest) latest = born;
        }
      } catch {}
    }
    return { ok: true, dir, count, latest };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
}

/* 一次性迁移：旧版本工作流在 workflows/ 下，新版本统一存到 save/ */
function migrateLegacyWorkflows() {
  const oldDir = join(DATA(), "workflows");
  const newDir = join(DATA(), "save");
  try {
    if (!fs.existsSync(newDir)) return;
    if (fs.readdirSync(newDir).some((f) => f.endsWith(".json"))) return;
    if (fs.existsSync(oldDir)) {
      for (const f of fs.readdirSync(oldDir)) {
        if (f.endsWith(".json"))
          fs.renameSync(join(oldDir, f), join(newDir, f));
      }
    }
  } catch {
    /* 迁移失败不影响启动 */
  }
}

/* ---------------- IPC：配置 / 工作流 ---------------- */

/* 从源码目录读取 version 文件（打包后随 asar 携带，与构建时引用同一份） */
function appVersion() {
  try {
    const v = fs.readFileSync(join(__dirname, "version"), "utf8").trim();
    return /^[0-9]+\.[0-9]+\.[0-9]+$/.test(v) ? v : "0.0.0";
  } catch {
    return "0.0.0";
  }
}
/* dsh 内核版本随应用版本一起回给渲染层：会话左栏「DeepSeek Harness」后面那枚版本号
   （版本号真源与读法见 dsh/main-dsh.js 的 dshKernelVersion）。读不到就是空串，界面不显示。 */
ipcMain.handle("app:version", () => ({ ok: true, version: appVersion(), dsh: dshKernelVersion(DATA()) }));
/* ── 完成音的心跳（主进程驱动，不是"主进程发声"）─────────────────────────────
   声音本身仍然只由渲染层 WebAudio 发出（见 renderer/app-db.js 的 playTaskDoneSound）；
   这里补的是**判定时机**：完成音由「运行队列面板刷新 → dshRunQueueDoneCheck」判定，
   而那一拍原先只靠渲染层的 setInterval。Chromium 的后台节流（定时器降频 / 页面挂起）
   会把这一拍推迟到用户切回窗口 —— 用户报的「后台跑完了没声音，切回来才响」。
   现在渲染层一有活在跑就打开这只心跳（ipc 的 sound:watch），主进程每 2 秒发一次
   sound:tick 让渲染层当场跑一次判定：IPC 走消息循环，不受定时器节流影响。
   实测（开发态 + 独立数据目录、本机）：最小化 150 秒 / 全屏遮挡 90 秒时面板心跳仍 2 秒
   一跳、AudioContext 时钟 1:1 前进、队列清空后 21ms~2s 内响；对照组（去掉
   backgroundThrottling:false 与那四个命令行开关）同样场景下定时器与音频时钟都会被挂起。
   所以这条心跳与下面窗口那几个开关是同一件事的两道保险，别只留一道。 */
const SOUND_TICK_MS = 2000;
let soundWatchTimer = null;
function setSoundWatch(on) {
  const want = !!on;
  if (want && !soundWatchTimer) {
    soundWatchTimer = setInterval(() => {
      try {
        if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("sound:tick");
      } catch {}
    }, SOUND_TICK_MS);
  } else if (!want && soundWatchTimer) {
    clearInterval(soundWatchTimer);
    soundWatchTimer = null;
  }
}
ipcMain.handle("sound:watch", (e, on) => {
  setSoundWatch(!!on);
  return { ok: true, watching: !!soundWatchTimer, intervalMs: SOUND_TICK_MS };
});
ipcMain.handle("mediaGen:getLock", () => ({ ok: true, lock: refreshMediaGenLock() }));
ipcMain.handle("crash:status", () => crashReport.status());
ipcMain.handle("crash:export", async () => crashReport.exportDiagnosticBundle({}));
ipcMain.handle("crash:openLogs", () => crashReport.openLogsFolder());
ipcMain.handle("crash:logRenderer", (e, payload) =>
  crashReport.logRendererError(payload || {}),
);
function loadMarkdownPack(root, id, locale) {
  const safe = String(id || "").replace(/[^a-z0-9_-]/gi, "");
  if (!safe) return { ok: false, error: "bad id" };
  const loc = String(locale || "").toLowerCase().startsWith("en") ? "en" : "zh";
  const candidates = [];
  if (loc === "en") candidates.push(join(root, "en", safe + ".md"));
  candidates.push(join(root, safe + ".md"));
  let mdPath = "";
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      mdPath = p;
      break;
    }
  }
  if (!mdPath) return { ok: false, error: "missing", id: safe };
  let markdown = "";
  try {
    markdown = fs.readFileSync(mdPath, "utf8");
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
  /* 节点指南的约定是每篇配一张 img/<id>.svg（见 guides/nodes/README.md）。少数几篇正文
     历史上没写图片行，指南面板就成了纯文字 —— 这里按约定补一行；正文里已有图的不动。
     图不存在时不插（guides/manual 的图按主题命名，不走这条）。 */
  if (markdown.indexOf("![") < 0) {
    const thumb = join(root, "img", safe + ".svg");
    if (fs.existsSync(thumb)) {
      const line = "![diagram](img/" + safe + ".svg)";
      const lines = markdown.split(/\r?\n/);
      let at = 0;
      while (at < lines.length && !lines[at].trim()) at++;
      if (at < lines.length && /^#{1,6}\s/.test(lines[at])) {
        const add = ["", line];
        if (at + 1 < lines.length && lines[at + 1].trim()) add.push("");
        lines.splice(at + 1, 0, ...add);
      } else lines.unshift(line, "");
      markdown = lines.join("\n");
    }
  }
  const assets = {};
  const re = /!\[[^\]]*\]\(([^)]+)\)/g;
  let m;
  while ((m = re.exec(markdown))) {
    const rel = String(m[1] || "").trim().replace(/\\/g, "/");
    if (!rel || rel.indexOf("..") >= 0 || /^[a-z]+:/i.test(rel)) continue;
    const abs = join(root, rel);
    const normRoot = root.replace(/\\/g, "/").toLowerCase();
    const normAbs = abs.replace(/\\/g, "/").toLowerCase();
    if (normAbs !== normRoot && !normAbs.startsWith(normRoot + "/")) continue;
    if (!fs.existsSync(abs)) continue;
    try {
      const buf = fs.readFileSync(abs);
      const ext = path.extname(abs).toLowerCase();
      const mime =
        ext === ".svg"
          ? "image/svg+xml"
          : ext === ".png"
            ? "image/png"
            : ext === ".webp"
              ? "image/webp"
              : ext === ".gif"
                ? "image/gif"
                : ext === ".jpg" || ext === ".jpeg"
                  ? "image/jpeg"
                  : "application/octet-stream";
      assets[rel] = "data:" + mime + ";base64," + buf.toString("base64");
    } catch (_) {}
  }
  return { ok: true, id: safe, markdown, assets };
}

function docsManualRoot() {
  return join(__dirname, "guides", "manual");
}

function loadDocsCatalog() {
  const p = join(docsManualRoot(), "index.json");
  try {
    const raw = JSON.parse(fs.readFileSync(p, "utf8"));
    if (!raw || !Array.isArray(raw.sections))
      return { ok: false, error: "bad catalog" };
    return { ok: true, catalog: raw };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
}

const MANUAL_PAGE_ALIASES = {
  "marks-groups": "nodes-wires",
  rollback: "nodes-wires",
  "quick-build": "workflows",
  approvals: "dsh",
  "md-editing": "ai-review",
  "moss-music": "media-gen",
  "blender-local": "mcp-server",
  "windows-run": "faq",
  glossary: "faq",
  manifest: "dev-nodes",
};

function resolveManualPageId(id) {
  const safe = String(id || "").replace(/[^a-z0-9_-]/gi, "");
  return MANUAL_PAGE_ALIASES[safe] || safe;
}

ipcMain.handle("guide:load", (e, opts) => {
  opts = opts || {};
  return loadMarkdownPack(
    join(__dirname, "guides", "nodes"),
    opts.id,
    opts.locale,
  );
});
ipcMain.handle("docs:catalog", () => loadDocsCatalog());
ipcMain.handle("docs:load", (e, opts) => {
  opts = opts || {};
  return loadMarkdownPack(
    docsManualRoot(),
    resolveManualPageId(opts.id),
    opts.locale,
  );
});
ipcMain.handle("docs:search", (e, opts) => {
  opts = opts || {};
  const q = String(opts.query || "").trim().toLowerCase();
  if (!q) return { ok: true, hits: [] };
  const cat = loadDocsCatalog();
  if (!cat.ok) return cat;
  const locale = String(opts.locale || "").toLowerCase().startsWith("en")
    ? "en"
    : "zh";
  const locKey = locale === "en" ? "en" : "zh";
  const terms = q.split(/\s+/).filter(Boolean);
  const hits = [];
  for (const sec of (cat.catalog && cat.catalog.sections) || []) {
    const secTitle =
      (sec.title && (sec.title[locKey] || sec.title.zh || sec.title.en)) ||
      sec.id ||
      "";
    for (const page of sec.pages || []) {
      const pid = page && page.id;
      if (!pid) continue;
      const pageTitle =
        (page.title && (page.title[locKey] || page.title.zh || page.title.en)) ||
        pid;
      const titleLow = (pageTitle + " " + secTitle + " " + pid).toLowerCase();
      const titleMatch = terms.every((t) => titleLow.indexOf(t) >= 0);
      const pack = loadMarkdownPack(docsManualRoot(), pid, locale);
      const plain = pack && pack.ok
        ? String(pack.markdown || "")
            .replace(/!\[[^\]]*\]\([^)]+\)/g, " ")
            .replace(/```[\s\S]*?```/g, " ")
            .replace(/[#>*`|_\[\]]/g, " ")
            .replace(/\s+/g, " ")
            .trim()
        : "";
      const plainLow = plain.toLowerCase();
      const bodyMatch = plainLow && terms.every((t) => plainLow.indexOf(t) >= 0);
      if (!titleMatch && !bodyMatch) continue;
      let snippet = "";
      if (bodyMatch) {
        const idx = plainLow.indexOf(terms[0]);
        if (idx >= 0) {
          const s = Math.max(0, idx - 26);
          const end = Math.min(plain.length, idx + 76);
          snippet = (s > 0 ? "…" : "") + plain.slice(s, end).trim() + (end < plain.length ? "…" : "");
        }
      }
      hits.push({
        id: pid,
        title: pageTitle,
        section: secTitle,
        snippet,
        score: titleMatch ? (bodyMatch ? 3 : 2) : 1,
      });
    }
  }
  hits.sort((a, b) => b.score - a.score);
  return { ok: true, hits };
});
ipcMain.handle("docs:bundle", (e, opts) => {
  opts = opts || {};
  const cat = loadDocsCatalog();
  if (!cat.ok) return cat;
  const locale = String(opts.locale || "").toLowerCase().startsWith("en")
    ? "en"
    : "zh";
  const locKey = locale === "en" ? "en" : "zh";
  const parts = [];
  let total = 0;
  const MAX = 120000;
  const PAGE_MAX = 6000;
  const sections = (cat.catalog && cat.catalog.sections) || [];
  for (const sec of sections) {
    const secTitle =
      (sec.title && (sec.title[locKey] || sec.title.zh || sec.title.en)) ||
      sec.id ||
      "";
    for (const page of sec.pages || []) {
      if (total >= MAX) break;
      const pid = page && page.id;
      const pack = loadMarkdownPack(docsManualRoot(), pid, locale);
      if (!pack.ok) continue;
      const pageTitle =
        (page.title && (page.title[locKey] || page.title.zh || page.title.en)) ||
        pid;
      let body = String(pack.markdown || "")
        .replace(/!\[[^\]]*\]\([^)]+\)/g, "")
        .trim();
      if (body.length > PAGE_MAX) body = body.slice(0, PAGE_MAX) + "\n…";
      const chunk =
        "\n\n## " + secTitle + " / " + pageTitle + "\n\n" + body;
      if (total + chunk.length > MAX) {
        parts.push(chunk.slice(0, Math.max(0, MAX - total)));
        total = MAX;
        break;
      }
      parts.push(chunk);
      total += chunk.length;
    }
  }
  return { ok: true, text: parts.join(""), bytes: total };
});
ipcMain.handle("i18n:setLocale", (e, locale) => {
  applyMainLocale(locale);
  return { ok: true, locale: I18n.getLocale() };
});

ipcMain.handle("config:load", () =>
  (async () => {
    const fp = join(DATA(), "config.json");
    /* 命中缓存 = 直接交出与磁盘上那一份同源的对象（IPC 会克隆给渲染层，不共享引用）；
       未命中（首次 / 文件被别处改过 / 坏档）行为与原来的 readJson 逐字一致。
       读盘走异步（loadConfigTextAsync）：一份 36MB 的 config 用 readFileSync 会占住主进程
       ~80ms —— 「点设置」这条路径上读盘不再阻塞事件循环。 */
    const c = await loadConfigTextAsync(fp);
    if (c) return c.obj;
    return readJson(fp, {
      version: 1,
      snap: 24,
      activeWorkflowId: "default",
      providers: [
        {
          id: "deepseek",
          name: "DeepSeek",
          type: "text_openai",
          baseUrl: "https://api.deepseek.com",
          apiKey: "",
          /* 新安装默认只带两个模型（flash / pro）；deepseek-flash = V4.1-Flash
             原生多模态（能识图），旧的 vision-exp 已下线、不进默认清单。 */
          models: ["deepseek-flash", "deepseek-v4-pro"],
          vision: true,
        },
        {
          id: "gpt_image_2",
          name: "GPT Image 2",
          type: "image_openai",
          baseUrl: "",
          apiKey: "",
          models: ["gpt-image-2-vip"],
        },
      ],
    });
  })(),
);
/* 是不是一个「可以逐键合并」的配置对象（纯对象；数组 / null / 类实例都不算） */
function cfgPlainObj(v) {
  return !!v && typeof v === "object" && !Array.isArray(v);
}
/* 渲染层整份写回 config 时的合并口径：顶层浅合并（老行为）+ **主进程也会写的那几段做深合并**。
 *
 * 为什么必须有这一段（真事故）：应用根目录（config.json 的 apps.installDir / apps.projectDir）
 * 只由主进程写（apps-store.js 的 setRoot），而渲染层手里那份 S.config 是**启动时读的旧副本**
 * —— 用户改完根目录后，任何一次 configSave(S.config)（点开发页左栏的应用条目、拖三栏宽度、
 * 存会话……几十处调用点）都会用旧副本里那个 apps 对象把主进程刚写进去的键盖掉。
 * 本机现场：config-backups 里 23:34 那份快照还有 "projectDir": "<项目根>"，下一份起就没了，
 * 于是 rootPathOf("dev") 回退到下载根（空目录），应用开发页预览报「该应用不在本机」。
 * 深合并只针对 apps 与 window（window.closeAction 由主进程在关窗时写，渲染层设置页也写；
 * providers 数组另有专门保护，见下面那段），其它顶层键维持原语义。 */
const CONFIG_DEEP_MERGE_KEYS = ["apps", "window"];
/* 已废弃、只该从盘上消失的顶层键：顶层浅合并是「incoming 没有 = 沿用盘上那份」，
 * 于是渲染层启动时 delete 掉的这些键永远删不掉。旧版助手栏的正文/台账/两枚开关正好
 * 全是这种键（真源早已挪进会话），残留会让启动把旧正文当成「老历史」再迁一条助手会话
 * （用户现场：清空助手后重启，旧对话又回来）。它们已无任何写入方，incoming 缺席即删除。 */
const CONFIG_DROP_KEYS = ["assistMessages", "assistTokenReport", "assistGrill", "assistPure"];
function mergeConfigForSave(existing, incoming) {
  const next = Object.assign({}, existing, incoming);
  for (const key of CONFIG_DROP_KEYS) {
    if (incoming[key] === undefined) delete next[key];
  }
  for (const key of CONFIG_DEEP_MERGE_KEYS) {
    const a = existing ? existing[key] : null;
    const b = incoming ? incoming[key] : null;
    if (cfgPlainObj(a) && cfgPlainObj(b)) next[key] = Object.assign({}, a, b);
  }
  /* agentSessions 现在是 agent-sessions/ 里的独立文件，config.json 只留一个空壳。
     老渲染层（还没升级的那一份）手里是「启动时读到的会话数组」，它整份写回时会拿旧
     会话把盘上那份空壳又填回来 —— 那份会话没经过 session:save，等于凭空多出一堆
     「只有配置里有、目录里没有」的会话。这里只认「盘上本来就是空壳」时的空数组覆盖，
     其它情况（迁移前的真实会话）一律沿用盘上那份，与 providers 的保护同一口径。 */
  if (Array.isArray(incoming.agentSessions)) {
    const diskHas =
      Array.isArray(existing && existing.agentSessions) && existing.agentSessions.length > 0;
    if (diskHas && !incoming.agentSessions.length) next.agentSessions = existing.agentSessions;
  }
  return next;
}
ipcMain.handle("config:save", (e, cfg) =>
  queueCfgWrite(() => {
  const fp = join(DATA(), "config.json");
  const incoming = cfg || {};
  const c = loadConfigText(fp);
  const existing = (c && c.obj) || {};
  const next = mergeConfigForSave(existing, incoming);
  if (Array.isArray(incoming.providers)) {
    /* 受保护条目 = 由**主进程**自己往配置里写的服务商（渲染层手上那份可能还没有 / 还是空值，
       拿它覆盖会把盘上那条真配置抹掉）。llama 的 GGUF 服务由 llama/main-llama.js 注入；
       原先并列的 tts-plugin（GPT-SoVITS）随该插件一并移除，条目不再由谁注入、也不再保护。 */
    const managed = (existing.providers || []).filter(
      (p) => p && (p.source === "llama-plugin" || p.id === "llama-local"),
    );
    const saved = incoming.providers.slice();
    const savedIds = new Set(saved.map((p) => String(p.id || "")));
    for (const p of managed) {
      if (!savedIds.has(String(p.id || ""))) saved.push(p);
    }
    /* 中转卡的真票是主进程写盘的那一串（见 writeRelayKeyToConfig）：渲染层手上那份
       可能还没同步到（登录后那一小段时间 / 老渲染层），拿空值或占位串覆盖会把票从盘上抹掉。
       那种情况下**保留盘上那份真票**，下一次同步再由渲染层认回来。 */
    const prevRelay = (existing.providers || []).find(
      (p) => p && String(p.source || "") === RELAY_PROVIDER_SOURCE,
    );
    const prevRelayKey = String((prevRelay && prevRelay.apiKey) || "").trim();
    if (prevRelayKey && prevRelayKey !== RELAY_KEY_PLACEHOLDER) {
      const ri = saved.findIndex(
        (p) => p && String(p.source || "") === RELAY_PROVIDER_SOURCE,
      );
      if (ri >= 0) {
        const curKey = String((saved[ri] && saved[ri].apiKey) || "").trim();
        if (!curKey || curKey === RELAY_KEY_PLACEHOLDER) {
          saved[ri] = Object.assign({}, saved[ri], { apiKey: prevRelayKey });
        }
      }
    }
    /* 官方 DeepSeek 供应商不允许删除（需求）：渲染层整表写回时若把它整条弄丢了
       （老配置 / 手工改档 / 别处写盘），按盘上那一份补回来 —— 只补「整条消失」，
       同一条里的模型增删 / 排序 / Key 改动一律照 incoming 走（手动加模型是允许的）。
       盘上也没有时（全新安装里插件卡先落盘、config 里从来没播过种子）用默认那条补，
       否则「默认提供商 = 官方 DeepSeek」在整表写回后永远补不回来；用户点过删除的
       （removedProviders 里有 deepseek）不补。 */
    const diskDs = (existing.providers || []).find((p) => isOfficialDeepseekProvider(p));
    const removedIds = new Set(
      (Array.isArray(incoming.removedProviders) ? incoming.removedProviders : []).map(String),
    );
    const dsSeed =
      diskDs || (removedIds.has("deepseek") ? null : defaultOfficialDeepseekProvider());
    if (dsSeed && !saved.some((p) => isOfficialDeepseekProvider(p))) saved.unshift(dsSeed);
    next.providers = saved;
  }
  /* 紧凑 JSON（原为 stringify(next, null, 2)）：这份文件是本机设置（几百 KB 级），
     缩进只是给人看的，而它每次保存都要整份重新序列化 + 写盘 —— 实测缩进比紧凑多花
     约 70 ms、多写约三成字节（见 test/_perf-probe/cfg-save-cost.cjs）。会话正文另有
     独立文件，这里不再需要「肉眼可读」这个性质；要看得舒服用编辑器格式化即可。 */
  const text = JSON.stringify(next);
  /* 与同仓 config-providers.js 的 `if (changed) { backup; write }` 同一口径：
     落盘字节逐字没变（这类「事件顺手存一下 config」的调用不少）就一次磁盘都不碰 ——
     再复制一份与现网完全相同的快照没有任何恢复价值，只把 config-backups
     撑成 GB（本机实测 30 份 = 1.65 GB）。文件读不到 / 坏档时 c 为空，被别处改过时
     读到的就是那一份新内容、比对必然不等：两种情况都照旧备份 + 落盘。 */
  if (!(c && c.text === text)) {
    backupConfigFile(fp);
    mk(path.dirname(fp));
    const tmp = fp + ".tmp" + process.pid;
    fs.writeFileSync(tmp, text, "utf8");
    fs.renameSync(tmp, fp);
    rememberConfigWritten(fp, next, text);
  }
  if (next && (next.locale === "en" || next.locale === "zh")) applyMainLocale(next.locale);
  /* 主题同步到全部已打开的 ComfyUI 控制台窗 */
  try {
    comfyTheme.broadcastTheme(next && next.theme);
  } catch {}
  /* 子代理策略随配置一起落进 cordis.yml（不返回给渲染层，失败只进 dsh.log） */
  syncSubagentPolicy(next);
  /* 上下文压缩策略同源：写 compaction-basic 那一行的 config（开关 / 档位） */
  syncCompactPolicy(next);
  /* 「简报模型」同源：同步一份到主进程（手选那一档的提供商 / 模型由主进程补） */
  syncBriefModel(next);
  /* 输入补全总开关变了（面板里勾 / 主窗按 Ctrl+Tab）：广播给所有窗口，应用窗口与
     主窗那颗 #btnFim 一起跟上（见 broadcastFimOn 那段）。 */
  broadcastFimOn(next);
  return { ok: true, bytes: Buffer.byteLength(text) };
  }),
);

/* ── 输入补全总开关的跨窗同步（用户 2026-11 需求）────────────────────────────
 * 现场：在应用窗口（mt-tex 等）里按 Ctrl+Tab，补全其实翻了，但**主窗左下角那颗 #btnFim
 * 的勾选态与呼吸灯一动不动** —— 应用窗口只有 apps:* 白名单（没有配置写口），
 * 而主窗内存里那份补全配置也只能由主窗自己写。两条路都收口到这里：
 *   · fim:setEnabled(on)：应用窗口的 Ctrl+Tab 走过来，改 config.json 的 fim.on
 *     （与「输入补全」面板同一份、同一套字段），落盘后广播；
 *   · config:save（面板里勾 / 主窗按 Ctrl+Tab）：写盘那一段末尾同一条广播。
 * 广播 = 通道 "fim:changed" { on }：主窗 preload 的 onFimChanged 重画按钮（is-on 呼吸灯 +
 * 勾选态），应用窗 preload 更新 __mtnodeFimOn()（页面里的补全内核按它判开关）
 * 与 window.__mtnodeFimSettings 的活读值，于是两边永远同一个状态。 */
let lastFimOnSent = null;
function broadcastFimOn(cfgObj) {
  let on = null;
  try {
    const f = cfgObj && cfgObj.fim;
    if (f && typeof f.on === "boolean") on = f.on;
  } catch (_) {
    on = null;
  }
  if (on === null || on === lastFimOnSent) return;
  lastFimOnSent = on;
  const payload = { on: on };
  for (const w of BrowserWindow.getAllWindows()) {
    try {
      if (!w.isDestroyed()) w.webContents.send("fim:changed", payload);
    } catch (_) {}
  }
}
/* 写盘 + 广播：一处实现，两个入口共用 ——
 *   · "fim:setEnabled"(on)：老应用窗口（preload-app 的 __mtnodeFimSetEnabled）直接给目标值；
 *   · "hostkey:run"("fim")：新注入的 renderer/app-hotkeys.js 只说要「翻」，这里读当前值取反。 */
function setFimEnabled(on) {
  return queueCfgWrite(() => {
    const fp = join(DATA(), "config.json");
    const want = on !== false;
    const c = loadConfigText(fp);
    const cur = (c && c.obj) || {};
    const fim = cur.fim && typeof cur.fim === "object" ? cur.fim : {};
    if (fim.on === want) {
      broadcastFimOn(cur); /* 没变也广播一次：刚开的应用窗口要一眼读到当前值 */
      return { ok: true, on: want, unchanged: true };
    }
    const next = Object.assign({}, cur, { fim: Object.assign({}, fim, { on: want }) });
    const text = JSON.stringify(next);
    backupConfigFile(fp);
    mk(path.dirname(fp));
    const tmp = fp + ".tmp" + process.pid;
    fs.writeFileSync(tmp, text, "utf8");
    fs.renameSync(tmp, fp);
    rememberConfigWritten(fp, next, text);
    broadcastFimOn(next);
    return { ok: true, on: want };
  });
}
ipcMain.handle("fim:setEnabled", (e, on) => setFimEnabled(on));

/* ── 输入补全（FIM）用量台账 —— 面板「费用报告」的真源 ────────────────────────
 * 为什么账记在主进程、不记在渲染层：mt-tex 这类应用窗口里的补全在**它自己的页面世界**
 * 发请求（preload-app 的 appHost.textGenStream → appsAiCallStream），主窗那份面板读不到
 * 那份账；主窗自己的补全走 api:call → apiCall。两条路在这里汇合，所以记账点恰好两处：
 *   · apiCall 的文本分支：j.usage 在就用真值（prompt_tokens / completion_tokens，缓存命中取
 *     prompt_tokens_details.cached_tokens 或 prompt_cache_hit_tokens，缺就当全未命中）；
 *   · appsAiCallStream 的流式成功分支：SSE 一般不带 usage 帧（streamTextChat 的返回值里
 *     只有 text / reasoning / finishReason），按字符估算（1 token ≈ 2 字符，与
 *     renderer/app-brief-model.js 的 BRIEF_CHARS_PER_TOKEN 同口径），该行标 est:true。
 * 只认 spec.purpose === "fim"（补全自己在 spec / appHost arg 上打这一位，见
 * renderer/app-fim.js 的 request()）。键 = route + NUL + model：route 口径同
 * renderer/app-agent.js 的 providerForAgentRoute（"deepseek-official" / "mtnode_<卡 id>"），
 * 面板拿它反查服务商后交给 renderer/app-cost.js 的 costOfBucket 折价。
 * token 三项与 costOfBucket 对齐：hit = cacheReadTokens，miss = inputTokens + cacheWriteTokens
 * （所以 inputTokens 存**未命中**那部分，两者相加 = 上游的 prompt_tokens）。
 * 落盘 userData/fim-usage.json：防抖 2s 写、上限 64 条按 lastAt 淘汰；有新账时节流 ≤1s
 * 广播 "fim:usage:changed"（面板开着就重读）。savedAt = 最近一次落盘时间。 */
const FIM_USAGE_MAX_ROWS = 64;
const FIM_USAGE_SAVE_MS = 2000;
const FIM_USAGE_BC_MS = 1000;
/* 1 token ≈ 2 字符（与 renderer/app-brief-model.js 的 BRIEF_CHARS_PER_TOKEN 同口径） */
const FIM_CHARS_PER_TOKEN = 2;
let fimUsageRows = null; /* Map<key, row>；null = 还没读回磁盘那一份 */
let fimUsageSavedAt = 0;
let fimUsageSaveTimer = null;
let fimUsageBcTimer = null;

function fimUsagePath() {
  return join(DATA(), "fim-usage.json");
}
function fimNum(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}
/* 读回磁盘那一份（懒加载：第一次用到时读一次；文件坏了当空台账，不让面板打不开） */
function fimUsageState() {
  if (fimUsageRows) return fimUsageRows;
  fimUsageRows = new Map();
  const j = readJson(fimUsagePath(), null);
  const rows = j && Array.isArray(j.rows) ? j.rows : [];
  for (const r of rows) {
    if (!r || typeof r !== "object") continue;
    const route = String(r.route || "");
    const model = String(r.model || "");
    const key = route + "\u0000" + model;
    if (fimUsageRows.has(key)) continue;
    fimUsageRows.set(key, {
      route: route,
      model: model,
      calls: fimNum(r.calls),
      inTokens: fimNum(r.inTokens),
      outTokens: fimNum(r.outTokens),
      cacheReadTokens: fimNum(r.cacheReadTokens),
      cacheWriteTokens: fimNum(r.cacheWriteTokens),
      lastAt: fimNum(r.lastAt),
      est: r.est === true,
    });
  }
  fimUsageSavedAt = fimNum(j && j.savedAt);
  return fimUsageRows;
}
/* 服务商对象 → route（与渲染层 providerForAgentRoute 的两种形态一一对应）：
 * 服务商卡自带 route 就用它；官方 DeepSeek 那条是 "deepseek-official"；其余是 "mtnode_<卡 id>"。 */
function fimRouteOf(provider) {
  const p = provider && typeof provider === "object" ? provider : {};
  const explicit = String(p.route || "").trim();
  if (explicit) return explicit;
  try {
    if (isOfficialDeepseekProvider(p)) return "deepseek-official";
  } catch (_) {}
  const id = String(p.id || "").trim();
  if (id) return "mtnode_" + id;
  return String(p.source || "").trim();
}
/* 估算用的入参字符数（messages 的正文 + prompt）：只数字符，不算结构 */
function fimCharsOf(chatMessages, prompt) {
  let n = 0;
  const take = (m) => {
    if (m == null) return;
    if (typeof m === "string") {
      n += m.length;
      return;
    }
    if (typeof m !== "object") return;
    const c = m.content;
    if (typeof c === "string") {
      n += c.length;
      return;
    }
    if (Array.isArray(c))
      for (const part of c) if (part && typeof part.text === "string") n += part.text.length;
  };
  if (Array.isArray(chatMessages)) chatMessages.forEach(take);
  if (typeof prompt === "string") n += prompt.length;
  return n;
}
/* 上游 usage JSON → 台账四项（缺失的按 0：缓存细则缺 = 全未命中，与「不许猜」同一纪律） */
function fimUsageOf(j) {
  const u = j && j.usage && typeof j.usage === "object" ? j.usage : null;
  if (!u) return null;
  const det =
    u.prompt_tokens_details && typeof u.prompt_tokens_details === "object"
      ? u.prompt_tokens_details
      : {};
  const cacheReadTokens =
    fimNum(det.cached_tokens) || fimNum(u.prompt_cache_hit_tokens) || fimNum(u.cached_tokens);
  const promptTokens = fimNum(u.prompt_tokens);
  /* 未命中那部分：DeepSeek 直接给 prompt_cache_miss_tokens 就用它；
     只给 prompt_tokens + 命中量时相减（两者相加 = prompt_tokens，不多算也不少算） */
  const miss =
    fimNum(u.prompt_cache_miss_tokens) ||
    (promptTokens > cacheReadTokens ? promptTokens - cacheReadTokens : 0);
  return {
    inTokens: miss,
    outTokens: fimNum(u.completion_tokens) || fimNum(u.output_tokens),
    cacheReadTokens: cacheReadTokens,
    cacheWriteTokens: fimNum(u.prompt_cache_write_tokens) || fimNum(det.cache_write_tokens),
  };
}
/* 每次入账后把行数压回上限：按 lastAt 淘汰最旧的那些（64 条对「按服务商 / 模型」足够了） */
function fimUsageTrim() {
  const rows = fimUsageRows;
  if (!rows || rows.size <= FIM_USAGE_MAX_ROWS) return;
  const sorted = [...rows.entries()].sort((a, b) => (a[1].lastAt || 0) - (b[1].lastAt || 0));
  let over = rows.size - FIM_USAGE_MAX_ROWS;
  for (const [k] of sorted) {
    if (over <= 0) break;
    rows.delete(k);
    over -= 1;
  }
}
function fimUsageSaveNow() {
  if (fimUsageSaveTimer) {
    clearTimeout(fimUsageSaveTimer);
    fimUsageSaveTimer = null;
  }
  const rows = fimUsageState();
  fimUsageSavedAt = Date.now();
  try {
    writeJson(fimUsagePath(), { savedAt: fimUsageSavedAt, rows: [...rows.values()] });
  } catch (err) {
    errLog("fim usage save failed: " + ((err && err.message) || String(err)));
  }
}
function fimUsageScheduleSave() {
  if (fimUsageSaveTimer) return;
  fimUsageSaveTimer = setTimeout(() => {
    fimUsageSaveTimer = null;
    fimUsageSaveNow();
  }, FIM_USAGE_SAVE_MS);
  /* 定时器不掐住进程退出（退出前那份最多丢 2s 内的账） */
  if (fimUsageSaveTimer && typeof fimUsageSaveTimer.unref === "function")
    fimUsageSaveTimer.unref();
}
function fimUsageBroadcast() {
  if (fimUsageBcTimer) return;
  fimUsageBcTimer = setTimeout(() => {
    fimUsageBcTimer = null;
    const payload = { savedAt: fimUsageSavedAt };
    for (const w of BrowserWindow.getAllWindows()) {
      try {
        if (!w.isDestroyed()) w.webContents.send("fim:usage:changed", payload);
      } catch (_) {}
    }
  }, FIM_USAGE_BC_MS);
  if (fimUsageBcTimer && typeof fimUsageBcTimer.unref === "function")
    fimUsageBcTimer.unref();
}
/* 记一笔：usage 给了就用真值，没给（流式 / 上游不回 usage）就按字符估算并标 est。
 * o = { provider, model, usage, chatMessages, prompt, outputText } */
function fimUsageTrack(o) {
  const opt = o && typeof o === "object" ? o : {};
  const route = fimRouteOf(opt.provider);
  const model = String(opt.model || "").trim();
  if (!route && !model) return;
  const rows = fimUsageState();
  const key = route + "\u0000" + model;
  let row = rows.get(key);
  if (!row) {
    row = {
      route: route,
      model: model,
      calls: 0,
      inTokens: 0,
      outTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      lastAt: 0,
      est: false,
    };
    rows.set(key, row);
  }
  const u = opt.usage && typeof opt.usage === "object" ? opt.usage : null;
  row.calls += 1;
  if (u) {
    row.inTokens += fimNum(u.inTokens);
    row.outTokens += fimNum(u.outTokens);
    row.cacheReadTokens += fimNum(u.cacheReadTokens);
    row.cacheWriteTokens += fimNum(u.cacheWriteTokens);
  } else {
    row.inTokens += Math.round(fimCharsOf(opt.chatMessages, opt.prompt) / FIM_CHARS_PER_TOKEN);
    row.outTokens += Math.round(String(opt.outputText || "").length / FIM_CHARS_PER_TOKEN);
    /* est = 这一行的 token 里**含估算**（粘住：一旦含过估算就一直标着，不谎报成真账） */
    row.est = true;
  }
  row.lastAt = Date.now();
  fimUsageTrim();
  fimUsageScheduleSave();
  fimUsageBroadcast();
}
/* 面板读数：rows 按 lastAt 新→旧，totals 是全部行的合计 */
function fimUsageReport() {
  const rows = [...fimUsageState().values()]
    .sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0))
    .map((r) => ({
      route: r.route,
      model: r.model,
      calls: r.calls,
      inTokens: r.inTokens,
      outTokens: r.outTokens,
      cacheReadTokens: r.cacheReadTokens,
      cacheWriteTokens: r.cacheWriteTokens,
      lastAt: r.lastAt,
      est: r.est === true,
    }));
  const totals = {
    calls: 0,
    inTokens: 0,
    outTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  };
  for (const r of rows) {
    totals.calls += r.calls;
    totals.inTokens += r.inTokens;
    totals.outTokens += r.outTokens;
    totals.cacheReadTokens += r.cacheReadTokens;
    totals.cacheWriteTokens += r.cacheWriteTokens;
  }
  return { ok: true, rows: rows, totals: totals, savedAt: fimUsageSavedAt };
}
ipcMain.handle("fim:report", () => {
  try {
    return fimUsageReport();
  } catch (err) {
    const m = (err && err.message) || String(err);
    errLog("fim report failed: " + m);
    return {
      ok: false,
      error: m,
      rows: [],
      totals: { calls: 0, inTokens: 0, outTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
      savedAt: 0,
    };
  }
});
ipcMain.handle("fim:clear", () => {
  try {
    fimUsageRows = new Map();
    fimUsageSaveNow(); /* 立刻落盘空台账（顺手掐掉还没写的防抖定时器） */
    fimUsageBroadcast();
    return { ok: true, savedAt: fimUsageSavedAt };
  } catch (err) {
    const m = (err && err.message) || String(err);
    errLog("fim clear failed: " + m);
    return { ok: false, error: m };
  }
});

ipcMain.handle("config:patchProviders", (e, opts) =>
  queueCfgWrite(() => patchProviders(join(DATA(), "config.json"), opts || {})),
);

/* ── 会话通道（agentSessions 从 config.json 拆出后的读写口）──────────────────
   session:load = 索引（左栏字段，绝不含正文）；session:save = 只写脏会话 + 刷索引；
   session:body = 按需读正文（懒加载）；session:patch = 按 id 改白名单字段（workspace 与
   标题三键 title / titleAuto / titleLocked，不读正文）—— 工作目录体检修正旧路径、改名后把
   标题同步进会话文件本体用它：这类会话既没读回正文、也没被标脏，session:save 会整条跳过，
   改动就落不了盘（弹窗每次启动重现 / 改名重启后回退的根因）。四条都由
   agent-sessions-store.js 实现。 */
/* ── 会话桥（session-bridge.js）：Paseo 远程接管 MTNode 会话的主进程回路 ────────
   读路径走文件层（列会话 / 读历史，窗口不在也能读），写路径仍推帧给渲染层执行
   （与用户在界面上点发送同一套执行器）。渲染层把在跑那一轮的事件复制一份经
   mcp:stream 送上来，这里转给观察者（SSE，见 mcp-server.js 的 /session/stream）。
   这一族工具不进 tools/list，只给 Paseo 桥用（共识）。 */
let _sessionBridge = null;
function sessionBridge() {
  if (!_sessionBridge) {
    _sessionBridge = createSessionBridge({
      store: sessionStore(),
      log: (m) => errLog(String(m)),
    });
  }
  return _sessionBridge;
}

ipcMain.handle("session:load", () => sessionStore().readIndex());
ipcMain.handle("session:save", (e, payload) => sessionStore().saveSessions(payload || {}));
ipcMain.handle("session:body", (e, ids) => sessionStore().loadSessions(ids));
ipcMain.handle("session:patch", (e, payload) =>
  sessionStore().patchSessionMeta(
    (payload && payload.id) || "",
    (payload && payload.patch) || {},
  ),
);

/* ── 会话局部批注（session-annos-store.js）：按会话 id 单独存一份小 JSON ──────────
   为什么不塞进会话正文：会话正文走「基线 + 追加段」，appendDelta 只追加 messages，
   基线顶层字段一个字节都不动 —— 只改顶层字段的编辑（批注就是这一类）走 session:save
   落不了盘（见 agent-sessions-store.js 的追加段说明）。批注按会话一份小文件更稳：
      sessionAnnos:load = 读该会话全部批注（文件不在 = 空表）；
      sessionAnnos:save = 整表覆盖（空表 = 删文件）；remove = 会话删掉时回收。 */
const { createSessionAnnosStore } = require("./session-annos-store.js");
let _annosStore = null;
function annosStore() {
  if (!_annosStore) {
    _annosStore = createSessionAnnosStore({
      dataDir: () => DATA(),
      log: (m) => errLog(String(m)),
    });
  }
  return _annosStore;
}
ipcMain.handle("sessionAnnos:load", (e, id) => annosStore().load(id || ""));
ipcMain.handle("sessionAnnos:save", (e, payload) =>
  annosStore().save((payload && payload.id) || "", (payload && payload.annos) || []),
);
ipcMain.handle("sessionAnnos:remove", (e, id) => annosStore().remove(id || ""));

/* ── 官方 Files API 上传通道（files:plan / files:upload / files:sessionFiles）─────
   规则、字段顺序、超时与降级码全部在 files-upload.js 的文件头里（单一真源），
   这里只做三件事：
     ① **服务商解析**：渲染层只传 route（不传 Key）→ 按 config.json 里那张卡现取
        baseUrl，中转服务走 providerAuthKey 的同一份真票（含缺票自愈）；
     ② 复用聊天那条 preflight（checkProvider）：没 Key / 中转余额耗尽与发消息同一句错；
     ③ 把 file_id 交回去，并写进主进程侧的会话附件账本。
   密钥只在本进程里过一手：渲染层拿到的回执里没有任何 Key 字段，日志里也没有。 */
const { createFilesUpload } = require("./files-upload.js");
let _filesUpload = null;
function filesUpload() {
  if (!_filesUpload) {
    _filesUpload = createFilesUpload({
      dataDir: () => DATA(),
      log: (m) => errLog(String(m)),
    });
  }
  return _filesUpload;
}
/* 服务商解析：会话里存的是 route（renderer/app-agent.js 的 providerForAgentRoute 口径）——
   "deepseek-official" = 官方 DeepSeek 那条，"mtnode_<id>" = 设置里某张卡。
   认不出来**不回落到别家**：把用户的文件悄悄传到另一条通道比报错糟得多，
   所以只有 route 为空（老版本 / 没选服务商）时才按官方 DeepSeek 兜底。 */
function filesProviderOf(ref) {
  const raw = String(ref || "").trim();
  const want = raw === "deepseek-official" ? "" : raw.replace(/^mtnode_/, "");
  const cfg = readJson(join(DATA(), "config.json"), {}) || {};
  const list = (Array.isArray(cfg.providers) ? cfg.providers : []).filter(
    (p) => p && typeof p === "object",
  );
  const official = () => list.find((p) => isOfficialDeepseekProvider(p)) || null;
  if (raw === "deepseek-official") return official();
  if (!want) return official();
  return (
    list.find(
      (p) =>
        String(p.id || "") === want ||
        String(p.route || "") === want ||
        String(p.name || "") === want ||
        String(p.source || "") === want,
    ) || null
  );
}
/* 卡片用：类型 → 可选 purpose（规则只在 files-upload.js 里一份，渲染层不再抄） */
ipcMain.handle("files:plan", (e, payload) => {
  try {
    return filesUpload().plan(payload || {});
  } catch (err) {
    return { ok: false, code: "files_bad_request", error: String((err && err.message) || err) };
  }
});
ipcMain.handle("files:upload", async (e, payload) => {
  const p = payload || {};
  const provider = filesProviderOf(p.providerRoute || p.provider);
  if (!provider) return { ok: false, code: "files_no_provider", error: I18n.t("未配置服务商") };
  try {
    /* 中转服务：本机有登录态却没票时先补一张（与 apiCall 的请求前自愈同一口径） */
    await ensureRelayCredential({ provider });
    checkProvider(provider);
  } catch (err) {
    return { ok: false, code: "files_no_key", error: String((err && err.message) || err) };
  }
  return filesUpload().upload({
    path: p.path,
    name: p.name,
    purpose: p.purpose,
    sessionId: p.sessionId,
    baseUrl: provider.baseUrl,
    /* 中转卡上是占位串：providerAuthKey 取真票（含本机凭据档 / 盘上卡片兜底） */
    apiKey: providerAuthKey(provider),
    timeoutMs: p.timeoutMs,
  });
});
/* 会话附件账本（主进程侧留痕）：刷新 / 切会话 / 重启后读回这条会话传过哪些文件 */
ipcMain.handle("files:sessionFiles", (e, sessionId) => ({
  ok: true,
  files: filesUpload().readSessionFiles(sessionId),
}));


/* save/<id>.json 的「列表元数据」缓存：workflow:list 只需要 id / name / 节点数三个字段，
   原本每次调用都把每张画布整读 + JSON.parse 一遍（本机实测 32 张 / 6.3 MB，最大一张
   2.3 MB → 一次 29 ms）。渲染层切画布、左栏刷新、全局搜索、团队视图、跨画布定位都要调
   它（18 处），是点一下就卡一次的主进程热路径。
   失效口径同渲染层 app-search.js 的 GS.wfCache：按 (size, mtimeMs) 判定，stat 变了就重读
   那一个文件；stat 拿不到（文件正被删）时行为与旧的 readJson 兜底完全一致。
   返回结构、排序、mtime 取值都逐字不变（已用真实数据比对过输出字节）。 */
/* 研究画布标记：工作目录下已有 research/research.json（研究初始化落地那一刻起算）。
   目录可能被中途创建 / 整个删掉，而画布 json 一字未改 —— 所以这条**不进**上面那份
   缓存，每次 list 现查一次目录（一次 existsSync，可忽略）。 */
function wfResearchFlag(ws) {
  if (!ws) return false;
  try {
    return fs.existsSync(join(ws, "research", "research.json"));
  } catch {
    return false;
  }
}
const wfListMeta = new Map(); /* 绝对路径 -> { size, mtimeMs, id, name, nodes, ws } */
function wfListEntry(p, fname) {
  let st = null;
  try {
    st = fs.statSync(p);
  } catch {}
  const hit = wfListMeta.get(p);
  if (st && hit && hit.size === st.size && hit.mtimeMs === st.mtimeMs) {
    return { id: hit.id, name: hit.name, mtime: st.mtimeMs, nodes: hit.nodes, workspace: hit.ws || "", research: wfResearchFlag(hit.ws) };
  }
  const j = st ? readJson(p, {}) : {};
  const id = j.id || fname.slice(0, -5);
  const ws = typeof j.workspace === "string" ? j.workspace : "";
  const out = { id, name: j.name || id, mtime: st ? st.mtimeMs : 0, nodes: (j.nodes || []).length, workspace: ws, research: wfResearchFlag(ws) };
  if (st) wfListMeta.set(p, { size: st.size, mtimeMs: st.mtimeMs, id: out.id, name: out.name, nodes: out.nodes, ws });
  else wfListMeta.delete(p);
  return out;
}
ipcMain.handle("workflow:list", async () => {
  /* 读盘前先把排队中的落盘写完：列表（mtime / 名字 / 节点数）读到的必须是最后一次保存
     之后的磁盘状态，与异步化之前一致。队列空时这一步立即返回，不占时间。 */
  await drainWorkflowWrites(2000);
  const d = mk(join(DATA(), "save"));
  const alive = new Set();
  const rows = fs
    .readdirSync(d)
    .filter((f) => f.endsWith(".json"))
    .map((f) => {
      const p = join(d, f);
      alive.add(p);
      return wfListEntry(p, f);
    })
    .sort((a, b) => b.mtime - a.mtime);
  /* 画布被删 / 改名后不留废条目：顺手摘掉已经不在这目录里的键 */
  for (const p of wfListMeta.keys()) if (!alive.has(p)) wfListMeta.delete(p);
  return rows;
});
ipcMain.handle("workflow:load", async (e, id) => {
  if (!wfIdOk(id)) return { ok: false, error: I18n.t("非法工作流 id") };
  /* 同上：先存后读要读到刚存的那一版，不能读到队列里还没落盘的前一版 */
  await drainWorkflowWrites(2000);
  const j = readJson(wfPath(id));
  return j ? { ok: true, data: j } : { ok: false, error: I18n.t("工作流不存在") };
});

/* ── 画布文档服务（开关 canvases.docService = off|read|write） ─────────────────────
   Agent 读写画布的计算跑在 **utilityProcess** 里（canvas-doc/canvas-doc-worker.js）：文档
   按 id 惰性装载后常驻（rev / 脏节点集合一起留着），读的全档位由共享内核算、写由共享编辑
   引擎执行，渲染层那条老路整体保留。主进程这里只剩三件事 —— **转发**请求、**替它落盘**
   （唯一出口是下面那条画布落盘异步串行队列）、**管生命周期**（惰性拉起 / 收尾 / 故障回落）。
   默认 off：off 时下面这几个 IPC 一律直接回 { ok:false, error:"off" }，一个进程都不起。
   read 只开读；write = read + 写（编辑帧由服务执行，渲染层降级为视图，随时可退回 read / off）。
   服务进程起不来 / 崩了 → 记日志 + onFault，写档自动降级为 read（写回渲染层老路；读改用
   进程内那台兜底，见 canvasDocFallbackService），本会话不再反复拉起。 */
let canvasDocCli = null;
let canvasDocFault = "";
function canvasDocClient() {
  if (!canvasDocCli)
    canvasDocCli = createCanvasDocClient({
      workerPath: path.join(__dirname, "canvas-doc", "canvas-doc-worker.js"),
      saveDir: join(DATA(), "save"),
      /* 服务侧的落盘：与渲染层同一个出口（异步队列 + 应用镜像脏标记 + putDoc），一处都不绕 */
      writeDoc: (p, obj) => writeWorkflowJson(p, obj),
      log: (m) => errLog(m),
      onFault: (why) => {
        canvasDocFault = String(why || "unknown");
        errLog("[canvas-doc] 文档服务进程不可用，canvases.docService 已回落 read：" + canvasDocFault);
      },
    });
  return canvasDocCli;
}
function canvasDocDown() {
  return !!canvasDocFault;
}
/* 故障回落用：进程内那台（**只在服务进程起不来 / 崩了之后才建**，只服务读）。
   正常路径上主进程一次都不会装这套渲染层 —— 那是搬去独立进程要解决的事。 */
let canvasDocSvc = null;
function canvasDocFallbackService() {
  if (!canvasDocSvc)
    canvasDocSvc = createCanvasDocService({
      saveDir: join(DATA(), "save"),
      readJson,
      i18n: I18n,
      log: (m) => errLog(m),
      writeDoc: (p, obj) => writeWorkflowJson(p, obj),
    });
  return canvasDocSvc;
}
/* 开关只认 "read" / "write"（其余：没写 / 写了别的 / 读不到 / 坏档 → off）。配置走异步读盘那一路
   （mtime 命中缓存即零 I/O），不在主进程事件循环上做同步大文件读。 */
async function canvasDocMode() {
  let v = "off";
  try {
    const cfg = await loadConfigTextAsync(join(DATA(), "config.json"));
    const raw = String((cfg && cfg.obj && cfg.obj.canvases && cfg.obj.canvases.docService) || "");
    v = raw === "write" ? "write" : raw === "read" ? "read" : "off";
  } catch {
    v = "off";
  }
  /* 服务进程不可用：写档降级为 read —— 编辑帧原路回渲染层执行（onFault 已记过日志） */
  if (v === "write" && canvasDocDown()) return "read";
  return v;
}
/* 读侧两个 IPC：read 与 write 档都要（write 档下渲染层的读也走服务，两路才看同一份文档） */
ipcMain.handle("canvasdoc:get", async (e, { id, opts } = {}) => {
  const mode = await canvasDocMode();
  if (mode === "off") return { ok: false, error: "off", mode: "off" };
  if (!wfIdOk(id)) return { ok: false, error: I18n.t("非法工作流 id") };
  const o = opts && typeof opts === "object" ? opts : {};
  /* 回落档：服务进程没了，读改用进程内那台（结果与它在服务进程里算出来的是同一份内核） */
  if (canvasDocDown()) return canvasDocFallbackService().get(id, o);
  return canvasDocClient().call("get", { id, opts: o });
});
ipcMain.handle("canvasdoc:status", async () => {
  const mode = await canvasDocMode();
  const base = { mode, worker: canvasDocClient().describe() };
  if (canvasDocDown()) return Object.assign(base, canvasDocFallbackService().status());
  const r = await canvasDocClient().call("status", {}, 8000);
  if (r && r.ok) return Object.assign(base, r);
  return Object.assign(base, { ok: false, error: (r && r.error) || "" });
});
ipcMain.handle("canvasdoc:list", async () => {
  if ((await canvasDocMode()) === "off") return { ok: false, error: "off", mode: "off" };
  if (canvasDocDown()) return { ok: true, rows: canvasDocFallbackService().list() };
  return canvasDocClient().call("list", {}, 15000);
});
/* 写侧唯一入口（write 档）：服务改文档 → 请主进程落盘 → 回 receipt + diff。
   params 与 canvas_edit 工具的入参完全一致；snap = 渲染层的排版网格（服务侧的 S 是中性现场），
   runKey 只用于回执文案里的许可作用域，不改任何判断。这一笔**不设超时**：一次编辑跟一次
   同步调用一样，等它自己给答案 —— 半路改判成失败会让渲染层把同一笔改两遍。 */
ipcMain.handle("canvasdoc:edit", async (e, { id, params, runKey, snap } = {}) => {
  if ((await canvasDocMode()) !== "write") return { ok: false, error: "off", mode: "off" };
  if (!wfIdOk(id)) return { ok: false, error: I18n.t("非法工作流 id") };
  /* 画布已被删（文件已进回收站）：服务的惰性装载会如实回「画布不存在」，不会把文件写回来 ——
     删除与编辑撞车时以磁盘为准，绝不复活一张已删的画布。 */
  return takeNoteServiceEdit(id, canvasDocClient().call("edit", {
    id,
    params: params && typeof params === "object" ? params : {},
    runKey: String(runKey || ""),
    snap: Number(snap) || 0,
  }));
});
ipcMain.handle("canvasdoc:invalidate", (e, { id } = {}) => {
  /* 没起过就不必叫醒它（叫醒一次 = 一个进程 + 装一遍渲染层） */
  if (canvasDocDown()) return { ok: canvasDocSvc ? canvasDocSvc.invalidate(id) : false };
  if (!canvasDocCli) return { ok: false };
  return canvasDocCli.call("invalidate", { id }, 8000);
});

/* ── 画布落盘：异步串行队列（手法照 agent-sessions-store.js 的 enqueueWrite）──────────
   为什么：一次画布落盘 = parse（渲染层送来的是字符串）+ 两空格 stringify + writeFileSync +
   renameSync，全是**同步**在主进程上做的 —— 大画布一次就是几十 ms 的整段心跳型长帧，
   而主进程同时还服务着全部 IPC 与 dsh stdio。这是「agent 再忙也不卡 UI」必须拔掉的一颗钉子。
   现在：
     · 所有画布落盘（用户保存 / 服务进程改完要落 / 新建·重命名）统一进这条队列，**串行**执行：
       同一张画布连续两次保存，落盘顺序就是调用顺序，后到的不会先落；
     · parse 与 stringify 都在队列里做（不占 IPC 那一段事件循环），写盘走 fs.promises
       （writeFile + rename，仍是「临时文件 + rename」的原子口径，字节格式一字不变：
       2 空格缩进）；
     · 返回结构与老路一致：成功 { ok:true, mtime }；写盘失败照老路**抛**（渲染层 persist 的
       catch 接住并弹「保存失败」）。 */
let wfWriteChain = Promise.resolve();
let wfWritePending = 0;
function enqueueWfWrite(fn) {
  wfWritePending++;
  const run = wfWriteChain.then(fn, fn);
  wfWriteChain = run.then(
    () => undefined,
    () => undefined,
  );
  const done = () => {
    wfWritePending = Math.max(0, wfWritePending - 1);
  };
  run.then(done, done);
  return run;
}
/* 队列里的一笔：stringify（2 空格）→ 异步原子写 → 落盘后的内存同步与镜像脏标记 */
async function persistWorkflowDoc(p, obj) {
  const text = JSON.stringify(obj, null, 2); /* 字节格式不变：仍是 2 空格缩进 */
  const dir = path.dirname(p);
  await fs.promises.mkdir(dir, { recursive: true });
  const tmp = p + ".tmp" + process.pid;
  await fs.promises.writeFile(tmp, text, "utf8");
  await fs.promises.rename(tmp, p);
  /* 画布文档服务（回落档那台进程内实例）：只有它已经存在才同步内存文档。服务进程正常时
     它是 null —— 那边按 (mtime,size) 自己感知磁盘变了，不必把整份文档再推一遍。 */
  if (canvasDocSvc) {
    try {
      canvasDocSvc.putDoc(path.basename(p, ".json"), obj);
    } catch (err) {
      errLog("[canvas-doc] putDoc 失败：" + String((err && err.message) || err));
    }
  }
  /* 应用画布（wf.appId 由「新建应用」流程写入）：只打脏标记，由空闲 / 退出时统一刷镜像
     （整目录搬走时不丢画布；导出 zip 不含它）。best-effort：失败只记日志，绝不影响保存。 */
  try {
    const app = obj && typeof obj === "object" ? String(obj.appId || "") : "";
    if (app) markAppCanvasMirror(app, obj);
  } catch (err) {
    errLog("[apps] 画布镜像标记异常：" + String((err && err.message) || err));
  }
  return { ok: true, mtime: Date.now() };
}
/* 渲染层送来的是已经 stringify 过的字符串（省掉 UI 线程上那一趟 parse 与对象图克隆）。
   parse 挪进队列；解析失败带上 wfParse 标记 —— workflow:save 仍按老路把它折成回执里的
   { ok:false, error }，写盘失败则照老路抛给渲染层。 */
async function persistWorkflowDocText(p, text) {
  let obj = null;
  try {
    obj = JSON.parse(text);
  } catch (err) {
    const e = new Error(String((err && err.message) || err));
    e.wfParse = true;
    throw e;
  }
  return persistWorkflowDoc(p, obj);
}
/* 画布落盘唯一出口（对象或字符串都收）：入队后返回 Promise<{ ok, mtime }> */
function writeWorkflowJson(p, objOrText) {
  return enqueueWfWrite(() =>
    typeof objOrText === "string" ? persistWorkflowDocText(p, objOrText) : persistWorkflowDoc(p, objOrText),
  );
}
/* 退出前把队列里还没写完的那几笔等完（有上限：退出不能被一次坏盘卡死）。
   只等**调用这一刻**已经入队的那串；退出流程里不再有新写入排进来。 */
function drainWorkflowWrites(timeoutMs) {
  if (wfWritePending === 0) return Promise.resolve(0);
  const tail = wfWriteChain;
  const cap = new Promise((resolve) => {
    const t = setTimeout(resolve, Number(timeoutMs) > 0 ? Number(timeoutMs) : 4000);
    if (t && t.unref) t.unref();
  });
  return Promise.race([tail, cap]).then(() => wfWritePending);
}
/* 退出前收尾：服务进程手上那几笔跑完（含着它们的落盘 ack）→ 画布落盘队列写完 →
   应用画布镜像刷干净。顺序不能反：服务进程可能在飞一笔编辑，它的落盘请求要先落进队列。
   每一步都有上限，退出不会被一次坏盘 / 一个卡死的进程拦住。 */
async function flushCanvasPersistenceForQuit(totalMs) {
  const t0 = Date.now();
  const cap = Number(totalMs) > 0 ? Number(totalMs) : 8000;
  const left = (min) => Math.max(min, cap - (Date.now() - t0));
  if (canvasDocCli) {
    try {
      await canvasDocCli.shutdown(Math.min(left(600), 4000));
    } catch (err) {
      errLog("[canvas-doc] 服务进程收尾异常：" + String((err && err.message) || err));
    }
  }
  try {
    await drainWorkflowWrites(Math.min(left(600), 4000));
  } catch (_) {
    /* 队列里那笔自己抛了：它已经把错误交给调用方，退出不该被它拦住 */
  }
  try {
    flushAppCanvasMirror("quit");
  } catch (err) {
    errLog("[apps] 画布镜像退出前刷新失败：" + String((err && err.message) || err));
  }
}
ipcMain.handle("workflow:save", (e, { id, data }) => {
  if (!wfIdOk(id)) return { ok: false, error: I18n.t("非法工作流 id") };
  /* data 允许是「渲染层已经 JSON.stringify 过的字符串」：persist / persistWf /
     flushCurrentWf 原本为了剥掉 Promise / 函数这类不可克隆字段，先做一遍
     JSON.parse(JSON.stringify(wf)) —— 那是在 **UI 线程**上对整张画布（大画布实测
     几 MB）多跑一趟 parse，之后 IPC 还要再把整棵对象树克隆一次。现在只 stringify
     一次并以字符串过桥：落盘字节完全不变（仍是 2 空格缩进格式），省掉的是渲染线程上的
     parse + 对象图克隆；主进程这一侧的 parse 也在落盘队列里做（见上面那条队列）。
     旧式直接传对象的调用（smoke.js、新建 / 重命名画布等）行为一字不变。 */
  /* 自动保存 250ms 就一次：只在「新建画布、存档文件第一次出现」时广播一次 ——
     覆写既有存档不改文件名 / 目录结构，逐次刷边栏只会让文件树空转。 */
  const file = wfPath(id);
  const isNew = !fs.existsSync(file);
  return writeWorkflowJson(file, data)
    .then((r) => {
      if (isNew) broadcastFilesChanged(file);
      return r;
    })
    .catch((err) => {
      if (err && err.wfParse) return { ok: false, error: String(err.message || err) };
      throw err;
    });
});

/* ── 画布 take（录制账本）──────────────────────────────────────────────────────────
   一次画布操作 = 一条可重放的 take（文档时间轴 + 相机轨道 + UI 现场 + 光标）。契约与全部纯函数
   在 canvas-doc/canvas-take.js，这里只做三件事：收渲染层的攒批、按「一条 take 一条串行队列」落盘、
   把 Agent 侧编辑的回执记进**同一份账**。一份 take 两个写者（渲染层记 UI 那半、服务侧记 agent 那半），
   但**只有主进程碰文件**：渲染层一个字节都不自己写。
   落盘位置：<数据目录>\takes\<wfId>\<takeId>.json（DATA() 之下，进不了应用目录；默认数据目录是
   %APPDATA%\pipeline-console\pipeline-console，用户改过数据文件夹时 take 跟着走）。
   默认不录（渲染层 window.CanvasTake.start() 才开），没在录时这两个入口都不做事。
   帧号只在这里换算（MTCanvasTake.frameOf）：两路时钟各自报 ms，落帧只有一个口径。 */
const MTCanvasTake = require("./canvas-doc/canvas-take.js");
/* 回放页（take:append 收尾时生成、take:openHtml 用系统浏览器打开）：页 + 复用库，纯生成器，不碰状态 */
const TakeHtml = require("./canvas-doc/take-html.js");
const TAKE_MAX_ENTRIES = 400; /* 一批条目上限（渲染层一批最多 400，这里是防护栏） */
const takeBuckets = new Map(); /* "<wfId>::<takeId>" → { take, prevDoc, chain, at, … } */
const activeTakeByWf = new Map(); /* wfId → bucket key（Agent 侧回执记进「正在录的那条」） */

const takesRoot = () => join(DATA(), "takes");
function takeFilePathOf(wfId, takeId) {
  return join(takesRoot(), MTCanvasTake.safeId(wfId), MTCanvasTake.safeId(takeId) + ".json");
}
/* 惰性装载：同一 take 接着写（应用 / 主进程重启后账不能断），盘上那条接不上就重开一条 */
function takeBucketOf(wfId, takeId, start) {
  const T = MTCanvasTake;
  const key = T.safeId(wfId) + "::" + T.safeId(takeId);
  const hit = takeBuckets.get(key);
  if (hit) return hit;
  let take = null;
  try {
    const r = T.parse(fs.readFileSync(takeFilePathOf(wfId, takeId), "utf8"));
    /* 半截 / 被改坏的账不接着写：宁可重开一条，也不拿坏轨道去重放 */
    if (r && r.ok) take = r.take;
    else if (r && r.error) errLog("[canvas-take] 盘上那条接不上，重开：" + r.error);
  } catch (_) {
    /* 没有就是新的 */
  }
  if (!take) take = T.newTake(Object.assign({ id: takeId, wfId }, start || {}));
  const b = {
    wfId: String(wfId),
    takeId: String(takeId),
    take,
    /* prevDoc = 最后一份**结果态**：差量全靠它，缺了就只能存整份 keyframe */
    prevDoc: T.docAt(take, Number.MAX_SAFE_INTEGER),
    chain: Promise.resolve(),
    at: Date.now(),
  };
  takeBuckets.set(key, b);
  activeTakeByWf.set(String(wfId), key);
  return b;
}
/* 一批条目 → 轨道（渲染层上送的就是「记什么」：doc / cam / ui / pointer / shell 五种） */
function takeApplyEntries(b, entries) {
  const T = MTCanvasTake;
  let n = 0;
  const list = Array.isArray(entries) ? entries.slice(0, TAKE_MAX_ENTRIES) : [];
  for (const e of list) {
    if (!e || typeof e !== "object") continue;
    const f = T.frameOf(b.take, e.ms);
    if (e.t === "doc") {
      const pushed = T.pushDoc(b.take, f, e.doc, { prev: b.prevDoc, src: e.src || "ui" });
      if (pushed) {
        b.prevDoc = T.normalizeDoc(e.doc);
        n++;
      }
    } else if (e.t === "cam") {
      if (T.pushCam(b.take, f, { x: e.x, y: e.y, z: e.z }, { cut: !!e.cut })) n++;
    } else if (e.t === "ui") {
      if (T.pushUi(b.take, f, e.ui)) n++;
    } else if (e.t === "pointer") {
      if (T.pushPointer(b.take, f, e.pt)) n++;
    } else if (e.t === "shell") {
      /* 整窗壳快照：e.html 是采样侧裁好的 outerHTML（只记结果态，没有 op 可记） */
      if (T.pushShell(b.take, f, e.html, { src: e.src || "ui" })) n++;
    }
  }
  return n;
}
/* 落盘：紧凑 JSON + 临时文件 + rename（原子口径与画布落盘一致，但没有 2 空格缩进 ——
   take 是机器读的数据产物，一条 keyframe 就是整份画布，缩进会让文件接近翻倍） */
async function takeWrite(b) {
  const p = takeFilePathOf(b.wfId, b.takeId);
  const text = MTCanvasTake.serialize(b.take);
  await fs.promises.mkdir(path.dirname(p), { recursive: true });
  const tmp = p + ".tmp" + process.pid;
  await fs.promises.writeFile(tmp, text, "utf8");
  await fs.promises.rename(tmp, p);
  b.at = Date.now();
  return { ok: true, path: p, bytes: text.length };
}
/* 同一条 take 的写不许交叉：串成一条链（后到的那次写的是「那时」的累计状态，不会回退） */
function takeQueueWrite(b) {
  b.chain = b.chain.then(
    () => takeWrite(b),
    () => takeWrite(b),
  );
  return b.chain;
}
ipcMain.handle("take:append", async (e, arg) => {
  const a = arg && typeof arg === "object" ? arg : {};
  const wfId = String(a.wfId || "");
  const takeId = String(a.takeId || "");
  if (!wfIdOk(wfId)) return { ok: false, error: I18n.t("非法工作流 id") };
  if (!MTCanvasTake.safeId(takeId)) return { ok: false, error: I18n.t("缺 take id") };
  let b = null;
  try {
    b = takeBucketOf(wfId, takeId, a.start);
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
  const stopped = a.stop && typeof a.stop === "object" ? a.stop : null;
  /* 已经收尾的 take 只读：再往里追加会破坏 finalHash 与末条结果态的对账（新录一条就是新 takeId）。
     这道闸必须在记账**之前**：先把条目写进轨道再拒绝，轨道已经脏了。 */
  if (b.take.final && !stopped) {
    return { ok: false, error: I18n.t("take 已收尾，不能再追加"), final: true, path: takeFilePathOf(wfId, takeId) };
  }
  const added = takeApplyEntries(b, a.entries);
  /* 收尾：定长 + 定 finalHash（末条结果态哈希，逐帧自检拿它跟 contentHash(S.wf) 对账） */
  if (stopped) MTCanvasTake.finalize(b.take, { endedAtMs: stopped.endedAtMs });
  if (!added && !stopped) {
    return { ok: true, added: 0, path: "", durationFrames: b.take.durationFrames };
  }
  try {
    const w = await takeQueueWrite(b);
    /* 收尾那一笔顺手生成回放页（人可以直接看的那一份；播放器与样式走 _take-lib 复用库）：
       失败**不回滚 take**，只把错误放进回执 —— 账已经落盘，缺的只是那只播放页。不设体积 /
       时长上限，回执里只报生成后的字节数（页面只带自己那份数据，库只放一份）。 */
    let htmlPath = "";
    let htmlBytes = 0;
    let htmlError = "";
    if (stopped) {
      try {
        const h = await TakeHtml.write(b.take, {
          root: takesRoot(),
          /* 与那份 .json 同一口径（takeWrite 用的就是 safeId）：两只文件并排同名 */
          wfId: MTCanvasTake.safeId(wfId),
          takeId: MTCanvasTake.safeId(takeId),
        });
        if (h && h.ok) {
          htmlPath = h.path;
          htmlBytes = h.bytes || 0;
        } else htmlError = (h && h.error) || "take_html_failed";
      } catch (err) {
        htmlError = String((err && err.message) || err);
      }
      if (htmlError) errLog("[canvas-take] html 生成失败（take 已落盘）：" + htmlError);
    }
    return {
      ok: true,
      added,
      path: w.path,
      bytes: w.bytes,
      htmlPath,
      htmlBytes,
      htmlError,
      durationFrames: b.take.durationFrames,
      finalHash: b.take.finalHash,
      final: !!b.take.final,
    };
  } catch (err) {
    errLog("[canvas-take] 落盘失败：" + String((err && err.message) || err));
    return { ok: false, error: String((err && err.message) || err) };
  }
});
/* 用系统默认浏览器打开一条 take 的播放页（页面 + 同根 _take-lib 复用库）。
   只认 <数据目录>\takes\ 之下的 .html：渲染层能传上来的就只有这一条路径，
   别的路径一律拒（shell.openExternal 对 file: 不做协议白名单，这道闸得在这里）。 */
ipcMain.handle("take:openHtml", async (e, p) => {
  const target = String(p || "").trim();
  if (!target) return { ok: false, error: I18n.t("缺 take html 路径") };
  try {
    const abs = path.resolve(target);
    const root = path.resolve(takesRoot());
    /* Windows 路径不分大小写：比较前先拉平，免得同一只文件换了大小写就被当成越界 */
    const lowAbs = abs.toLowerCase();
    const lowRoot = root.toLowerCase();
    if (!/\.html$/i.test(abs) || !lowAbs.startsWith(lowRoot + path.sep))
      return { ok: false, error: I18n.t("只能打开 takes 目录下的 take html") };
    const st = await fs.promises.stat(abs).catch(() => null);
    if (!st || !st.isFile()) return { ok: false, error: I18n.t("文件不存在") };
    /* 打开前顺手升级一次：旧生成器出的页面皮肤类只挂在壳那层 div 上，整窗会退回旧样式。
       take 的 .json 才是真源 —— 同目录同名 json 在就按当前生成器重写这一只；失败只记日志，
       旧页面照开（宁可样式旧，不能打不开）。 */
    const up = await TakeHtml.upgradeAt(abs, { root: takesRoot() });
    if (!up.ok && up.error) errLog("[canvas-take] 回放页升级失败（照原样打开）：" + up.error);
    await shell.openExternal(pathToFileURL(abs).href);
    return { ok: true, path: abs, upgraded: !!up.upgraded };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});
/* Agent 那一半的账：服务侧编辑回执里就带着「这一刻改了什么」（diff），贴到上一份结果态上即为
   新的结果态 —— 与渲染层那条旁路写的是同一条 take（一份账两个写者）。失败 / 没改动的回执不记。 */
function takeRecordAgentDiff(wfId, r) {
  if (!wfId || !r || !r.ok) return;
  /* 空笔不记：回执说没改动（changed=false / effects.noChange）时，difference 也是空的，
     贴上去只会多一条与上一条一模一样的条目 */
  if (r.changed === false || (r.effects && r.effects.noChange)) return;
  const key = activeTakeByWf.get(wfId);
  if (!key) return; /* 没在录：一条都不记 */
  const b = takeBuckets.get(key);
  if (!b || b.take.final) return;
  const T = MTCanvasTake;
  const next = T.patchDoc(b.prevDoc, r.diff);
  if (!next) return; /* 没有基础态（前端还没报过一份结果态）：这半笔记不上，不编造 */
  const pushed = T.pushDoc(b.take, T.frameOf(b.take, Date.now()), next, { prev: b.prevDoc, src: "agent" });
  if (!pushed) return;
  b.prevDoc = T.normalizeDoc(next);
  takeQueueWrite(b).catch((err) => errLog("[canvas-take] agent 编辑落盘失败：" + String((err && err.message) || err)));
}
/* canvasdoc:edit 的回执从这里过一手（写成一行包一层，不改那条 IPC 的字段与顺序） */
function takeNoteServiceEdit(id, pending) {
  return Promise.resolve(pending).then((r) => {
    try {
      takeRecordAgentDiff(String(id || ""), r);
    } catch (err) {
      errLog("[canvas-take] 记 agent 编辑失败：" + String((err && err.message) || err));
    }
    return r;
  });
}

/* target 是否严格位于 parentDir 之下（parentDir 本身算越界）。
   一律用 path.resolve 后的绝对路径比较，防 .. / 大小写别名绕过。 */
function pathStrictlyUnder(parentDir, target) {
  const p = path.resolve(parentDir);
  const t = path.resolve(target);
  return t.length > p.length && t.startsWith(p + path.sep);
}

/* 磁盘占用指纹（文件数 + 总字节），用于回收站复制后的完整性校验 */
function diskFootprint(p) {
  const st = fs.statSync(p);
  if (st.isFile()) return { files: 1, bytes: st.size };
  let files = 0;
  let bytes = 0;
  for (const name of fs.readdirSync(p)) {
    const sub = diskFootprint(join(p, name));
    files += sub.files;
    bytes += sub.bytes;
  }
  return { files, bytes };
}

/* 把 src 搬进回收站 dest：首选同盘 rename（原子、零拷贝）；
   rename 失败（被占用 EPERM/EBUSY、跨卷 EXDEV）退化为同盘 copy + 指纹校验，
   校验通过才尽力移除源文件。任何一步不如预期都如实返回 { ok:false, code }，
   绝不静默物理删。 */
function trashMove(src, dest) {
  const errors = [];
  let renamedTo = null;
  try {
    fs.renameSync(src, dest);
    renamedTo = dest;
  } catch (err) {
    errors.push(String((err && err.code) || err));
    const alt =
      dest + ".trash" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    try {
      fs.renameSync(src, alt);
      renamedTo = alt;
    } catch (err2) {
      errors.push(String((err2 && err2.code) || err2));
    }
  }
  if (renamedTo) return { ok: true, dest: renamedTo };

  /* rename 走不通：复制进同盘回收站，校验一致后再移除源 */
  const cdest =
    dest + ".copy" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  try {
    fs.cpSync(src, cdest, { recursive: true, dereference: true });
    const before = diskFootprint(src);
    const after = diskFootprint(cdest);
    if (before.files !== after.files || before.bytes !== after.bytes)
      return {
        ok: false,
        code: "wf_copy_unverified",
        error: I18n.t("回收站复制校验不一致，画布未删除"),
        dest: cdest,
      };
    try {
      fs.rmSync(src, { recursive: true, force: true });
    } catch (err) {
      return {
        ok: false,
        code: "wf_source_locked",
        error:
          I18n.t("画布已复制到回收站，但源文件被占用无法移除；请关闭占用后重试：") +
          cdest,
        copied: true,
        dest: cdest,
      };
    }
    return { ok: true, dest: cdest, copied: true };
  } catch (err) {
    errors.push(String((err && err.message) || err));
    return {
      ok: false,
      code: "wf_move_failed",
      error: I18n.t("移入回收站失败，画布未删除：") + errors.join(" / "),
    };
  }
}

/* ── 删画布时「连项目文件夹一起删」的只读判断 ────────────────────────────
   项目文件夹 = 画布 json 里的 workspace（用户自选的任意目录），所以逐条守：
   必须是已存在的绝对路径目录，不许是盘符根，不许是受保护位置本身、它的上级或它的内部
   （数据目录 / 应用目录 / 用户目录 / 系统目录 —— 删了会连带带走它们）。
   比较一律 path.resolve 后按平台口径（Windows 大小写不敏感）。拿不准就拒绝。 */
function wsPathEq(a, b) {
  const pa = path.resolve(String(a || ""));
  const pb = path.resolve(String(b || ""));
  return process.platform === "win32"
    ? pa.toLowerCase() === pb.toLowerCase()
    : pa === pb;
}
function wsPathUnder(parent, target) {
  const p = String(parent || "");
  const t = String(target || "");
  if (!p || !t) return false;
  const norm = (s) => (process.platform === "win32" ? s.toLowerCase() : s);
  const P = norm(path.resolve(p) + path.sep);
  const T = norm(path.resolve(t));
  return T.length > P.length && T.startsWith(P);
}
function projectFolderDeleteGuard(wsRaw) {
  const ws = String(wsRaw == null ? "" : wsRaw).trim();
  if (!ws)
    return { ok: false, code: "ws_empty", error: I18n.t("这个画布没有设置项目文件夹，没有可一起删除的目录") };
  if (!path.isAbsolute(ws))
    return {
      ok: false,
      code: "ws_not_absolute",
      error: I18n.t("项目文件夹不是绝对路径，已拒绝删除：") + ws,
    };
  const abs = path.resolve(ws);
  let st = null;
  try {
    st = fs.statSync(abs);
  } catch {}
  if (!st || !st.isDirectory())
    return {
      ok: false,
      code: "ws_missing",
      error: I18n.t("项目文件夹不存在或已不是文件夹，已拒绝删除：") + abs,
    };
  /* 盘符 / 文件系统根：abs 的根就是它自己 */
  if (wsPathEq(abs, path.parse(abs).root))
    return {
      ok: false,
      code: "ws_protected",
      error: I18n.t("项目文件夹指向磁盘根目录，已拒绝删除：") + abs,
    };
  const prot = [];
  const addProt = (p) => {
    try {
      if (p) prot.push(path.resolve(String(p)));
    } catch {}
  };
  addProt(DATA());
  addProt(app.getAppPath());
  for (const k of ["home", "appData", "userData", "temp", "desktop", "documents"]) {
    try {
      addProt(app.getPath(k));
    } catch {}
  }
  for (const k of [
    "SystemRoot",
    "windir",
    "ProgramFiles",
    "ProgramFiles(x86)",
    "ProgramData",
    "USERPROFILE",
    "APPDATA",
    "LOCALAPPDATA",
  ])
    addProt(process.env[k]);
  for (const p of prot) {
    /* ① 就是它 ② 它的上级（删了会连带带走它） ③ 它的内部（数据目录 / 应用目录里面） */
    if (wsPathEq(abs, p) || wsPathUnder(abs, p) || wsPathUnder(p, abs))
      return {
        ok: false,
        code: "ws_protected",
        error:
          I18n.t(
            "项目文件夹是受保护的位置（应用目录 / 数据目录 / 用户目录 / 系统目录）或它们的上级/内部，已拒绝删除：",
          ) + abs,
      };
  }
  return { ok: true, dir: abs };
}

ipcMain.handle("workflow:delete", async (e, arg) => {
  /* ── 删除画布：双重校验 + 回收站软删 ─────────────────────────────
     兼容旧调用：arg 可以是 id 字符串；新调用传 { id, expectId, expectName }。
     1) wfIdOk 校验 id；
     2) path.resolve 断言目标严格位于 save/ 与 assets/ 之下，越界一律拒绝；
     3) 读磁盘 json 比对 expectId / expectName，不一致直接拒绝（fail closed，
        返回 code 供 UI 提示），不猜、不只按文件名删；
     4) 不再 rmSync：把 <id>.json 与 assets/<id> 整体 move 进
        trash/<时间戳>__<id>/；rename 失败退化为同盘 copy + 校验，任何失败都
        如实返回，绝不静默物理删；
     5) 成功返回被删画布名与节点数 + 回收站路径，供 UI 显示「可在回收站恢复」；
      6) deleteWorkspace:true = 连画布的**项目文件夹（workspace）一起删**（可选项，默认不删）：
         先过 projectFolderDeleteGuard 的只读守卫，再走 shell.trashItem（系统回收站，可在
         资源管理器还原）；守卫不过或搬不动就**整笔拒绝**，画布保持完好 —— 绝不「文件夹没
         删成却把画布删了」，也不静默物理删目录。 */
  const opts = arg && typeof arg === "object" ? arg : { id: arg };
  const id = String(opts.id == null ? "" : opts.id);
  const expectId = opts.expectId == null ? "" : String(opts.expectId);
  const expectName = opts.expectName == null ? "" : String(opts.expectName);
  /* 可选项：连项目文件夹（workspace）一起删。默认不删，只有界面勾了 / 模型显式传了才生效。 */
  const wantWs = opts.deleteWorkspace === true || opts.deleteProjectFiles === true;
  const expectWs =
    opts.expectWorkspace == null ? "" : String(opts.expectWorkspace).trim();
  if (!wfIdOk(id))
    return { ok: false, code: "wf_bad_id", error: I18n.t("非法工作流 id") };

  /* 落盘是异步队列（见上面的 writeWorkflowJson）：先把「已经排进队列的那几笔」写完再删 ——
     否则「刚存一笔就删」会变成「先删掉，随后那笔又把它写回来」的幽灵画布（老路同步写没有
     这个缝）。删除本身照旧全同步，队列此刻是空的，不会再插进来。 */
  await drainWorkflowWrites(5000);

  const saveRoot = path.resolve(join(DATA(), "save"));
  const assetsRoot = path.resolve(join(DATA(), "assets"));
  const srcFile = path.resolve(wfPath(id));
  const srcAssets = path.resolve(assetDirPath(id));
  if (!pathStrictlyUnder(saveRoot, srcFile) || !pathStrictlyUnder(assetsRoot, srcAssets))
    return {
      ok: false,
      code: "wf_path_escape",
      error: I18n.t("删除目标不在画布数据目录内，已拒绝"),
    };

  let exists = false;
  try {
    exists = fs.statSync(srcFile).isFile();
  } catch {}
  if (!exists)
    /* 磁盘上本就没有这份画布：与旧行为一致视为删除完成（无事可删） */
    return { ok: true, id, name: expectName || id, nodes: 0, noop: true };

  let diskJson = null;
  try {
    diskJson = JSON.parse(fs.readFileSync(srcFile, "utf8"));
  } catch {
    return {
      ok: false,
      code: "wf_unreadable",
      error: I18n.t("画布文件无法读取，已拒绝删除（请手动检查 save 目录）"),
    };
  }
  if (!diskJson || typeof diskJson !== "object")
    return {
      ok: false,
      code: "wf_unreadable",
      error: I18n.t("画布文件内容异常，已拒绝删除（请手动检查 save 目录）"),
    };

  const diskId = String(diskJson.id || id);
  const shownName = String(diskJson.name || id);
  if ((expectId && diskId !== expectId) || (expectName && shownName !== expectName))
    return {
      ok: false,
      code: "wf_mismatch",
      error:
        I18n.t("画布校验不一致，已拒绝删除：磁盘上是") +
        " " +
        shownName +
        " (id: " +
        diskId +
        ")" +
        I18n.t("，请求要删的是") +
        " " +
        (expectName || shownName) +
        " (id: " +
        (expectId || diskId) +
        ")",
      id,
      name: shownName,
      diskId,
      diskName: shownName,
    };

  /* 勾了「同时删除项目文件夹内容」：先做只读守卫 —— 此刻还什么都没动，守卫不过就整笔拒绝
     （磁盘上那份 json 的 workspace 才是真源；界面传 expectWorkspace 防弹窗期间被换掉）。 */
  let wsTarget = "";
  if (wantWs) {
    const wsRaw = String((diskJson && diskJson.workspace) || "").trim();
    if (expectWs && !wsPathEq(expectWs, wsRaw))
      return {
        ok: false,
        code: "ws_mismatch",
        error:
          I18n.t("项目文件夹在确认期间已变化，已拒绝删除：磁盘上是") +
          " " +
          (wsRaw || I18n.t("（空）")) +
          I18n.t("，请求删的是") +
          " " +
          expectWs,
        id,
        name: shownName,
      };
    const g = projectFolderDeleteGuard(wsRaw);
    if (!g.ok)
      return {
        ok: false,
        code: g.code,
        error: g.error + I18n.t("（可以取消勾选「同时删除项目文件夹内容」，只删画布）"),
        id,
        name: shownName,
      };
    wsTarget = g.dir;
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const trashRoot = path.resolve(TRASH_DIR());
  const entry = path.resolve(join(trashRoot, stamp + "__" + id));
  if (!pathStrictlyUnder(trashRoot, entry))
    return {
      ok: false,
      code: "wf_path_escape",
      error: I18n.t("回收站目标路径越界，已拒绝"),
    };
  try {
    fs.mkdirSync(entry, { recursive: true });
  } catch (err) {
    return {
      ok: false,
      code: "wf_trash_failed",
      error: I18n.t("无法创建回收站目录，画布未删除：") + ((err && err.message) || String(err)),
    };
  }

  /* 项目文件夹先删（与「删除应用 / 删素材 / 删分类」同一口径：shell.trashItem → 系统回收站，
     可在资源管理器还原；回收站不可用就如实拒绝，绝不用 rmSync 顶上）。
     放在前面是为了「失败即整笔不发生」：搬不动（被占用 / 网络盘）就返回错误、画布保持完好；
     反过来先删画布再删文件夹，就会留下「画布没了、目录还在」的半截现场。 */
  let wsTrashed = false;
  let wsTrashError = "";
  if (wsTarget) {
    try {
      await shell.trashItem(wsTarget);
      wsTrashed = true;
    } catch (err) {
      wsTrashError = String((err && err.message) || err || "");
    }
    if (!wsTrashed)
      return {
        ok: false,
        code: "ws_trash_failed",
        error:
          I18n.t("项目文件夹没能移入系统回收站，画布未删除（请关闭占用它的程序后重试）：") +
          (wsTrashError || wsTarget),
        id,
        name: shownName,
        workspace: wsTarget,
        workspaceTrashed: false,
      };
  }

  /* 先搬资产目录，再搬画布 json：任一步失败画布都保持完整（或已回滚） */
  let hadAssets = false;
  try {
    hadAssets = fs.statSync(srcAssets).isDirectory();
  } catch {}
  let assetsDest = null;
  if (hadAssets) {
    const r = trashMove(srcAssets, join(entry, "assets"));
    if (!r.ok)
      return {
        ok: false,
        code: r.code || "wf_move_failed",
        error: wsTrashed
          ? r.error + I18n.t("（注意：项目文件夹已先移入系统回收站，可在资源管理器还原）")
          : r.error,
        id,
        name: shownName,
        trashPath: entry,
        workspace: wsTarget || "",
        workspaceTrashed: wsTrashed,
      };
    assetsDest = r.dest;
  }
  const rJson = trashMove(srcFile, join(entry, id + ".json"));
  if (!rJson.ok) {
    if (assetsDest) {
      /* 回滚：把已搬走的资产放回原位，宁可删不掉也不能留下半份画布 */
      try {
        fs.mkdirSync(path.dirname(srcAssets), { recursive: true });
        fs.renameSync(assetsDest, srcAssets);
      } catch {}
    }
    return {
      ok: false,
      code: rJson.code || "wf_move_failed",
      error: wsTrashed
        ? rJson.error + I18n.t("（注意：项目文件夹已先移入系统回收站，可在资源管理器还原）")
        : rJson.error,
      id,
      name: shownName,
      trashPath: entry,
      workspace: wsTarget || "",
      workspaceTrashed: wsTrashed,
    };
  }

  /* 画布文档服务：文件已进回收站，那份内存文档也摘掉（下次 get 如实回「画布不存在」）。
     服务进程正常时它在自己的进程里摘（转发过去即可）；没起过就不必为一次删除叫醒它。 */
  if (canvasDocSvc) canvasDocSvc.forget(id);
  else if (canvasDocCli) void canvasDocCli.call("forget", { id }, 8000);

  return {
    ok: true,
    id,
    name: shownName,
    nodes: Array.isArray(diskJson.nodes) ? diskJson.nodes.length : 0,
    trashPath: entry,
    assets: !!hadAssets,
    /* 项目文件夹的去向（没勾就是空串）：界面据此告诉用户「文件夹也在回收站里」 */
    workspace: wsTrashed ? wsTarget : "",
    workspaceTrashed: wsTrashed,
  };
});
/* 画布备份：状态查询与打开备份文件夹（备份文件本身只在定时任务里只读复制） */
ipcMain.handle("workflow:backupStatus", () => workflowBackupStatus());
ipcMain.handle("workflow:backupOpen", () => {
  try {
    const dir = mk(WF_BACKUP_DIR());
    shell.openPath(dir);
    return { ok: true, path: dir };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

/* ---------------- IPC：数据库节点层（SQLite/FTS5 事实库） ---------------- */
const dbStore = require("./db-store");

function dbStoreOpenFor(dir) {
  const s = String(dir || "");
  if (!s || !fs.existsSync(s) || !fs.statSync(s).isDirectory())
    throw new Error(I18n.t("数据库子文件夹不存在：") + s);
  return dbStore.openDb(dbStore.dbFilePath(s));
}
ipcMain.handle("db:compile", (e, { dir, records }) => {
  let db = null;
  try {
    db = dbStoreOpenFor(dir);
    const changes = dbStore.compileRecords(db, records || []);
    return { ok: true, ...changes };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  } finally {
    if (db) db.close();
  }
});
ipcMain.handle("db:list", (e, { dir }) => {
  let db = null;
  try {
    db = dbStoreOpenFor(dir);
    const r = dbStore.dbList(db);
    return {
      ok: true,
      count: dbStore.dbCount(db),
      records: r.rows,
      sql: r.sql,
    };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  } finally {
    if (db) db.close();
  }
});
ipcMain.handle("db:query", (e, { dir, q, limit }) => {
  let db = null;
  try {
    db = dbStoreOpenFor(dir);
    const h = dbStore.dbQuery(db, q, limit);
    return {
      ok: true,
      query: String(q || ""),
      found: h.rows.length,
      results: h.rows,
      sql: h.sql,
      ...(h.rows.length === 0
        ? { none: I18n.t("数据库中没有匹配该查询的记录") }
        : {}),
    };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  } finally {
    if (db) db.close();
  }
});
ipcMain.handle("db:get", (e, { dir, id }) => {
  let db = null;
  try {
    db = dbStoreOpenFor(dir);
    const r = dbStore.dbGet(db, id);
    return r.record
      ? { ok: true, record: r.record, sql: r.sql }
      : { ok: false, error: I18n.t("数据库中没有该记录：") + String(id || "") };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  } finally {
    if (db) db.close();
  }
});
ipcMain.handle("db:write", (e, { dir, records }) => {
  let db = null;
  try {
    db = dbStoreOpenFor(dir);
    const r = dbStore.dbWrite(db, records || []);
    return { ok: true, ...r };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  } finally {
    if (db) db.close();
  }
});
ipcMain.handle("db:delete", (e, { dir, ids }) => {
  let db = null;
  try {
    db = dbStoreOpenFor(dir);
    const r = dbStore.dbDelete(db, ids || []);
    return { ok: true, ...r };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  } finally {
    if (db) db.close();
  }
});
ipcMain.handle("db:calc", (e, { expr }) => {
  const v = dbStore.dbCalcExpr(expr);
  return v === null
    ? { ok: false, error: I18n.t("calc 仅支持数字与 + - * / % 括号，表达式非法") }
    : { ok: true, expr: String(expr || ""), value: v };
});
ipcMain.handle("db:log", (e, { dir, entry }) => {
  let db = null;
  try {
    db = dbStoreOpenFor(dir);
    return { ok: true, log: dbStore.dbLogAppend(db, entry || {}) };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  } finally {
    if (db) db.close();
  }
});

/* ---------------- 网络节点：节点级独立端口 + 通道(16bit) 分流 ---------------- */
/* 接收节点在各自端口上监听（同端口同协议的多个接收节点共享监听 socket，按通道号分流）；
   发送节点向 host:port 发起（默认本机，可填远程 IP）。监听端口与发送目标端口相互独立，
   默认 接收 40999 / 发送 41000。TCP/UDP 各自独立、异步互不干涉。 */
const NET_DEFAULT_PORT = 40999;

const netListeners = new Map(); // key "tcp:40999" -> {proto,port,ref,tcp,udp,err}

function netBroadcast(obj) {
  for (const w of BrowserWindow.getAllWindows()) {
    if (w && !w.isDestroyed()) {
      try {
        w.webContents.send("net:message", obj);
      } catch {}
    }
  }
}

/* 帧结构：2字节通道(BE) + 4字节负载长度(BE) + UTF-8 负载 */
function netEncodeFrame(channel, payload) {
  const body = Buffer.from(String(payload == null ? "" : payload), "utf8");
  const buf = Buffer.alloc(6 + body.length);
  buf.writeUInt16BE((Number(channel) || 0) & 0xffff, 0);
  buf.writeUInt32BE(body.length, 2);
  body.copy(buf, 6);
  return buf;
}

function netOpen(L) {
  try {
    if (L.proto === "tcp" && !L.tcp) {
      const net = require("net");
      L.tcp = net.createServer((sock) => {
        let acc = Buffer.alloc(0);
        sock.on("data", (d) => {
          acc = Buffer.concat([acc, d]);
          let idx = 0;
          while (idx + 6 <= acc.length) {
            const ch = acc.readUInt16BE(idx);
            const len = acc.readUInt32BE(idx + 2);
            const total = 6 + len;
            if (idx + total > acc.length) break;
            const body = acc.slice(idx + 6, idx + total).toString("utf8");
            idx += total;
            netBroadcast({ channel: ch, proto: "tcp", data: body, at: Date.now() });
          }
          acc = acc.slice(idx);
        });
      });
      L.tcp.on("error", (e) => (L.err = (e && e.message) || String(e)));
      L.tcp.listen(L.port, "0.0.0.0");
    } else if (L.proto === "udp" && !L.udp) {
      const dgram = require("dgram");
      L.udp = dgram.createSocket({ type: "udp4", reuseAddr: true });
      L.udp.on("message", (msg) => {
        if (msg.length < 6) return;
        const ch = msg.readUInt16BE(0);
        const len = msg.readUInt32BE(2);
        const body = msg.slice(6, Math.min(6 + len, msg.length)).toString("utf8");
        netBroadcast({ channel: ch, proto: "udp", data: body, at: Date.now() });
      });
      L.udp.on("error", (e) => (L.err = (e && e.message) || String(e)));
      L.udp.bind(L.port, "0.0.0.0");
    }
  } catch (e) {
    L.err = (e && e.message) || String(e);
  }
}

function netClose(L) {
  try {
    if (L.tcp) {
      L.tcp.close();
      L.tcp = null;
    }
    if (L.udp) {
      L.udp.close();
      L.udp = null;
    }
  } catch {}
}

let netUdpSender = null;
ipcMain.handle("net:listen", (e, { port, channel, proto }) => {
  const p = Math.max(1, Math.min(65535, Number(port) || NET_DEFAULT_PORT));
  const key = (proto === "udp" ? "udp" : "tcp") + ":" + p;
  let L = netListeners.get(key);
  if (!L) {
    L = { proto: proto === "udp" ? "udp" : "tcp", port: p, ref: 0, tcp: null, udp: null, err: null };
    netListeners.set(key, L);
  }
  L.ref++;
  netOpen(L);
  return { ok: true, listenErr: L.err, port: p };
});
ipcMain.handle("net:unlisten", (e, { port, channel, proto }) => {
  const p = Math.max(1, Math.min(65535, Number(port) || NET_DEFAULT_PORT));
  const key = (proto === "udp" ? "udp" : "tcp") + ":" + p;
  const L = netListeners.get(key);
  if (!L) return { ok: true };
  L.ref = Math.max(0, L.ref - 1);
  if (L.ref <= 0) {
    netClose(L);
    netListeners.delete(key);
  }
  return { ok: true };
});
ipcMain.handle("net:send", (e, { host, port, channel, proto, data }) => {
  const h = String(host || "127.0.0.1");
  const p = Math.max(1, Math.min(65535, Number(port) || NET_DEFAULT_PORT));
  const ch = (Number(channel) || 0) & 0xffff;
  const frame = netEncodeFrame(ch, data);
  try {
    if (proto === "udp") {
      const dgram = require("dgram");
      if (!netUdpSender) netUdpSender = dgram.createSocket("udp4");
      netUdpSender.send(frame, 0, frame.length, p, h, (err) => {
        if (err) return;
      });
      return { ok: true };
    }
    const net = require("net");
    return new Promise((resolve) => {
      let done = false;
      const finish = (r) => {
        if (!done) {
          done = true;
          resolve(r);
        }
      };
      const sock = net.createConnection({ host: h, port: p }, () => {
        try {
          sock.write(frame);
        } catch (err) {
          finish({ ok: false, error: (err && err.message) || String(err) });
        }
      });
      sock.setTimeout(4000, () => {
        sock.destroy();
        finish({ ok: false, error: I18n.t("发送超时") });
      });
      sock.on("error", (err) => finish({ ok: false, error: (err && err.message) || String(err) }));
      sock.on("close", () => finish({ ok: true }));
      sock.on("data", () => {}); /* 忽略响应，保持单向 */
    });
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

/* 打开 netdebug 调试工具（独立 Electron 工具，位于 ../netdebug），
   按网络节点参数（协议/目标/端口/通道）预填，实现画布 ↔ netdebug 打通。 */
ipcMain.handle("net:open-debug", (e, o = {}) => {
  try {
    const { spawn } = require("child_process");
    const cands = [
      process.env.NETDEBUG_DIR,
      path.join(__dirname, "..", "netdebug"),
      "E:\\dev\\tools\\netdebug",
    ].filter(Boolean);
    let dir = null;
    for (const c of cands) {
      try {
        if (c && fs.existsSync(path.join(c, "src", "main.js"))) {
          dir = c;
          break;
        }
      } catch (_) {}
    }
    if (!dir)
      return { ok: false, error: "未找到 netdebug 工具目录（可设环境变量 NETDEBUG_DIR）" };
    const args = [path.join(dir, "start.js")];
    const push = (k, v) => {
      if (v !== undefined && v !== null && v !== "") args.push("--" + k, String(v));
    };
    push("proto", o.proto);
    push("host", o.host);
    push("port", o.port);
    push("target-host", o.targetHost);
    push("target-port", o.targetPort);
    push("channel", o.channel);
    push("role", o.role);
    push("framed", o.framed === false ? "0" : "1");
    const child = spawn("node", args, {
      cwd: dir,
      detached: true,
      stdio: "ignore",
      windowsHide: true,
      env: { ...process.env },
    });
    child.unref();
    return { ok: true, dir, args };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

/* ---------------- IPC：资产 / 文件 ---------------- */

/* 资产落盘口径（asset:copy、asset:writeBase64、画布包导入同源）：
   长边上限 1280px —— 长宽任一超过即等比缩小；**幂等**：已达标（长边 ≤1280px）时字节原样落盘，
   不重编码、不改尺寸，且目标文件已存在且字节一致时直接跳过写盘（重复落盘同一张图零副作用）。
   单张上限 4MB —— 超限一律拒绝并回明确错误，绝不悄悄写下一张撑爆磁盘 / 撑爆下游接口的图。
   asset:copy 带 native=true 时**原样复制**（不改尺寸、不重编码）—— 泛用「文件节点」载入图像
   走的就是这一档：把用户给的文件按原样收下，节点上看到的就是原图的真实像素尺寸（单张 4MB 上限同样生效）。 */
const ASSET_IMAGE_MAX_DIM = 1280;
const ASSET_IMAGE_MAX_BYTES = 4 * 1024 * 1024;
/* native 档（原样保存，不缩小不重编码）的硬上限：剪贴板截图 / 复制的图片文件按用户口径
   原样收下，不再受 4MB 资产口径约束，但仍要一条防呆线 —— 一张 100MB+ 的图不该把内存与
   画布资产目录撑爆（渲染层另有一条 32MB 的「先提醒再确认」口径，见 app.js 的
   CLIP_IMAGE_ASK_BYTES：提醒过线，硬上限才拒绝）。 */
const ASSET_IMAGE_NATIVE_MAX_BYTES = 64 * 1024 * 1024;
/* 画布包导入沿用同一长边口径（原名保留，调用点不散落） */
const REF_IMAGE_MAX_DIM = ASSET_IMAGE_MAX_DIM;
/* 发往 API 的参考图（vision / 图生图 edits）同样上限 1080p */
const API_REF_IMAGE_MAX_DIM = 1080;
/* 透明图差分抠图的锚定参考图（第 1 通道基准）：**不缩放**原尺寸下发。
   压到 1080 再要求模型按 2048 输出，等于让它把整张图放大重绘 —— 主体尺度必漂，
   两通道差分就在不一致处给出中间 Alpha，画面上是一整片虚影。
   只有体积大到可能撑爆接口时才兜底压一档，且像素上限仍远高于普通参考图。 */
const API_MATTE_REF_MAX_DIM = 2048;
const API_MATTE_REF_NATIVE_MAX_BYTES = 20 * 1024 * 1024;

/* 等比缩小图像缓冲；无法解码或已达标时原样返回。
   重编码：jpg/jpeg → JPEG(85)，其余超限时 → PNG。 */
function shrinkImageBuffer(raw, ext, maxDim) {
  const e0 = String(ext || "png")
    .toLowerCase()
    .replace(/^\./, "");
  let img;
  try {
    img = nativeImage.createFromBuffer(raw);
  } catch {
    return { buf: raw, ext: e0 || "png" };
  }
  if (!img || img.isEmpty()) return { buf: raw, ext: e0 || "png" };
  const { width: w, height: h } = img.getSize();
  if (!(w > maxDim || h > maxDim)) return { buf: raw, ext: e0 || "png" };
  const scale = Math.min(maxDim / w, maxDim / h);
  const resized = img.resize({
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
  });
  const isJpeg = e0 === "jpg" || e0 === "jpeg";
  return {
    buf: isJpeg ? resized.toJPEG(85) : resized.toPNG(),
    ext: isJpeg ? (e0 === "jpg" ? "jpg" : "jpeg") : "png",
  };
}

/* 单张资产超限的错误正文：带实际大小与口径，渲染层可直接提示用户（不吞成「写入失败」）。
   capBytes 缺省 = 4MB 资产口径；native 档传 ASSET_IMAGE_NATIVE_MAX_BYTES（正文里的上限跟着走）。 */
function assetTooLargeError(bytes, shrunk, capBytes) {
  const mb = (bytes / (1024 * 1024)).toFixed(1);
  const cap = Number(capBytes) > 0 ? Number(capBytes) : ASSET_IMAGE_MAX_BYTES;
  const capMb = Math.max(1, Math.round(cap / (1024 * 1024)));
  return (
    I18n.t("图片过大") +
    "：" +
    mb +
    "MB（" +
    bytes +
    " 字节），超过单张 " +
    capMb +
    "MB 上限" +
    (shrunk ? "（按长边 " + ASSET_IMAGE_MAX_DIM + "px 压缩后仍超限）" : "（原样保存档同样受该上限约束）") +
    "，已拒绝落盘"
  );
}

/* 幂等落盘：目标文件已存在且与待写字节完全一致 → 跳过写盘（不刷 mtime、不重复落盘）。
   返回是否真的写了盘。 */
function writeAssetBytes(dest, buf) {
  try {
    if (fs.existsSync(dest) && fs.statSync(dest).size === buf.length) {
      const old = fs.readFileSync(dest);
      if (old.equals(buf)) return false;
    }
  } catch {}
  fs.writeFileSync(dest, buf);
  return true;
}

function assetOutExt(srcExt, outExt) {
  const s = String(srcExt || "")
    .toLowerCase()
    .replace(/^\./, "");
  const o = String(outExt || "png")
    .toLowerCase()
    .replace(/^\./, "");
  if (o === "jpg" || o === "jpeg") {
    if (s === "jpg") return ".jpg";
    if (s === "jpeg") return ".jpeg";
    return ".jpg";
  }
  return "." + o;
}

ipcMain.handle("asset:copy", (e, { srcPath, wfId, name, native }) => {
  const src = String(srcPath || "");
  if (!src || !fs.existsSync(src)) {
    throw new Error("文件不存在: " + src);
  }
  const srcExt = path.extname(src).toLowerCase().replace(/^\./, "") || "png";
  const raw = fs.readFileSync(src);
  /* native=true：整份字节原样落盘（尺寸 / 像素 / 编码都不动）；缺省按资产落盘口径缩到长边
     1280px（已达标时字节原样，不重编码、不改写）。两条路都过单张上限：缺省 4MB 资产口径，
     native 档放宽到 ASSET_IMAGE_NATIVE_MAX_BYTES（剪贴板图像原样保存用，见该常量处说明）。 */
  const shrunk = !native;
  const { buf, ext } = native
    ? { buf: raw, ext: srcExt }
    : shrinkImageBuffer(raw, srcExt, ASSET_IMAGE_MAX_DIM);
  const cap = native ? ASSET_IMAGE_NATIVE_MAX_BYTES : ASSET_IMAGE_MAX_BYTES;
  if (buf.length > cap) {
    throw new Error(assetTooLargeError(buf.length, shrunk, cap));
  }
  const dest = join(
    assetDir(wfId),
    String(name).replace(/[^\w.-]/g, "_") + assetOutExt(srcExt, ext),
  );
  const written = writeAssetBytes(dest, buf);
  return { ok: true, path: dest, bytes: buf.length, written };
});
ipcMain.handle("asset:writeBase64", (e, { wfId, name, base64, ext, native }) => {
  const srcExt = String(ext || "png").toLowerCase().replace(/^\./, "");
  /* 容错：渲染层可能送来整条 data URL（FileReader 的形态）。Buffer.from(x,"base64") 对
     data URL 不报错、只静默写出坏字节 —— 先剥前缀，坏图也能在源头堵住。 */
  const raw = Buffer.from(factStripDataUrl(base64), "base64");
  /* 缺省与 asset:copy 同口径：长边 >1280px 等比缩小（已达标字节原样），单张 >4MB 拒绝并回明确错误。
     native=true（剪贴板截图原样保存）：字节原样落盘，上限放宽到 ASSET_IMAGE_NATIVE_MAX_BYTES。 */
  const { buf, ext: outExt } = native
    ? { buf: raw, ext: srcExt }
    : shrinkImageBuffer(raw, srcExt, ASSET_IMAGE_MAX_DIM);
  const cap = native ? ASSET_IMAGE_NATIVE_MAX_BYTES : ASSET_IMAGE_MAX_BYTES;
  if (buf.length > cap) {
    return { ok: false, error: assetTooLargeError(buf.length, !native, cap) };
  }
  const dest = join(
    assetDir(wfId),
    String(name).replace(/[^\w.-]/g, "_") + assetOutExt(srcExt, outExt),
  );
  const written = writeAssetBytes(dest, buf);
  return { ok: true, path: dest, bytes: buf.length, written };
});
/* 图片 / 视频扩展名 → MIME。研究演示的「导出单文件 HTML」要把叠加媒体内联成 data: URL，
   视频也必须带对 MIME，否则 <video src="data:image/png;..."> 根本播不出来。 */
const ASSET_DATA_URL_MIME = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  bmp: "image/bmp",
  svg: "image/svg+xml",
  avif: "image/avif",
  mp4: "video/mp4",
  m4v: "video/mp4",
  webm: "video/webm",
  ogg: "video/ogg",
  ogv: "video/ogg",
  mov: "video/quicktime",
};
ipcMain.handle("asset:readDataUrl", (e, p) => {
  const buf = fs.readFileSync(p);
  const ext = path.extname(p).slice(1).toLowerCase();
  const mime = ASSET_DATA_URL_MIME[ext] || "image/png";
  return {
    ok: true,
    dataUrl: "data:" + mime + ";base64," + buf.toString("base64"),
  };
});
/* 图像文件大小 + 像素尺寸（输入节点展示，便于估算视觉 token） */
ipcMain.handle("asset:meta", (e, p) => {
  try {
    const file = String(p || "");
    if (!file || !fs.existsSync(file)) return { ok: false };
    const st = fs.statSync(file);
    let width = 0,
      height = 0;
    try {
      const img = nativeImage.createFromPath(file);
      if (img && !img.isEmpty()) {
        const sz = img.getSize();
        width = sz.width || 0;
        height = sz.height || 0;
      }
    } catch (_) {}
    return { ok: true, bytes: st.size || 0, width, height };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

/* ---------------- 资产图像删除（目录白名单校验） ----------------
   只删**工作流资产目录** <数据目录>/assets/<wfId>/ 下的直属图像文件；白名单按数据目录现算
   （不持久化、不认渲染层传来的任意路径），应用目录内一律拒绝 —— 守卫写法与 fact:deleteImages 同源：
   不在白名单 = skipped，删失败 = failed，逐条处理绝不整体中断，回执自足（removed / skipped / failed）。 */
const ASSET_IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"]);
/* 返回可删的规范化绝对路径；不合格一律返回 ""（调用方记 skipped）。 */
function assetImageGuard(file) {
  const src = String(file || "").trim();
  if (!src || !path.isAbsolute(src)) return "";
  const f = path.resolve(src);
  if (f === path.parse(f).root) return "";
  if (!ASSET_IMAGE_EXTS.has(path.extname(f).toLowerCase())) return "";
  if (isInsideAppDir(f)) return "";
  /* 白名单：父目录必须正好是 <数据目录>/assets/<wfId>（单层工作流资产目录） */
  if (path.dirname(path.dirname(f)) !== path.resolve(join(DATA(), "assets"))) return "";
  return f;
}
ipcMain.handle("asset:deleteImages", (e, opts) => {
  const list = Array.isArray(opts && opts.paths) ? opts.paths : [];
  const removed = [];
  const skipped = [];
  const failed = [];
  for (const raw of list) {
    const s = String(raw || "").trim();
    if (!s) continue;
    try {
      const abs = assetImageGuard(s);
      if (!abs) {
        skipped.push(s);
        continue;
      }
      if (fs.existsSync(abs)) {
        if (!fs.statSync(abs).isFile()) {
          skipped.push(abs);
          continue;
        }
        fs.unlinkSync(abs);
      }
      removed.push(abs);
    } catch {
      failed.push(s);
    }
  }
  return { ok: true, removed, skipped, failed };
});

/* ---------------- 输入框 / 草稿框内嵌图删除（目录 + 命名双白名单） ----------------
   这两类图是「本功能自己落的临时图」：renderer/app-assist.js 的 chatImgWriteBase64 与
   renderer/app-devnode.js 的 devEmbedWriteBase64 把剪贴板截图 / 内存 Blob 落成
   <工作区>/.mtnode-input/、<数据目录>/chat-input|devnode-input/ 下的
   paste-<时间戳36进制>.<ext>，正文（消息 / 草稿）按绝对路径引用它。
   渲染层只在「这一行已从框里删掉 / 框被清空 / 会话被删除」且别处一处引用都没有时才来删。
   两道判据同时满足才可删（与 renderer/app-inline-img.js 的 isChatInputImage 同源）：
     ① 父目录名 ∈ {.mtnode-input, chat-input, devnode-input}；
     ② 文件名 = paste-<36进制时间戳>.<图像扩展名>。
   用户手动放进这些目录的图（名字不合规）、从资源管理器拖入被正文引用的本机图片
   （目录不合规）一律 skipped —— 用户自己的文件绝不被本功能删。
   回执与 asset:deleteImages 同形：逐条处理绝不整体中断，{ ok, removed, skipped, failed }。 */
const CHAT_IMG_DIR_NAMES = new Set([".mtnode-input", "chat-input", "devnode-input"]);
const CHAT_IMG_NAME_RE = /^paste-[0-9a-z]+\.(png|jpe?g|webp|gif|bmp)$/i;
function chatInputImageGuard(file) {
  const src = String(file || "").trim();
  if (!src || !path.isAbsolute(src)) return "";
  const f = path.resolve(src);
  if (f === path.parse(f).root) return "";
  if (!ASSET_IMAGE_EXTS.has(path.extname(f).toLowerCase())) return "";
  if (isInsideAppDir(f)) return "";
  if (!CHAT_IMG_DIR_NAMES.has(path.basename(path.dirname(f)))) return "";
  if (!CHAT_IMG_NAME_RE.test(path.basename(f))) return "";
  return f;
}
ipcMain.handle("chat-input:deleteImages", (e, opts) => {
  const list = Array.isArray(opts && opts.paths) ? opts.paths : [];
  const removed = [];
  const skipped = [];
  const failed = [];
  for (const raw of list) {
    const s = String(raw || "").trim();
    if (!s) continue;
    try {
      const abs = chatInputImageGuard(s);
      if (!abs) {
        skipped.push(s);
        continue;
      }
      if (fs.existsSync(abs)) {
        if (!fs.statSync(abs).isFile()) {
          skipped.push(abs);
          continue;
        }
        fs.unlinkSync(abs);
      }
      removed.push(abs);
    } catch {
      failed.push(s);
    }
  }
  return { ok: true, removed, skipped, failed };
});

/* 任何一次保存（文件落盘 / 新建画布存档）之后广播一次「文件变了」：
   文件边栏据此自动刷新（renderer/app-sidebar-files.js 的 sfOnFilesChanged，
   渲染层按 350ms 合并），用户不用再手点刷新。只发事件，不搬内容、不碰读侧。 */
function broadcastFilesChanged(paths) {
  let list = [];
  try {
    list = (Array.isArray(paths) ? paths : [paths]).map((p) => String(p || "")).filter(Boolean);
  } catch {
    list = [];
  }
  if (!list.length) return;
  let wins = [];
  try {
    wins = BrowserWindow.getAllWindows();
  } catch {
    return;
  }
  for (const w of wins) {
    try {
      if (!w || w.isDestroyed() || !w.webContents || w.webContents.isDestroyed()) continue;
      w.webContents.send("files:changed", { paths: list, at: Date.now() });
    } catch {
      /* 单窗失效不影响其它窗口 */
    }
  }
}

ipcMain.handle("file:readText", (e, p) => {
  try {
    return { ok: true, exists: true, content: fs.readFileSync(p, "utf8") };
  } catch {
    return { ok: true, exists: false, content: "" };
  }
});
ipcMain.handle("file:writeText", (e, { path: p, content }) => {
  mk(path.dirname(p));
  fs.writeFileSync(p, content, "utf8");
  broadcastFilesChanged(p);
  return { ok: true };
});
ipcMain.handle("file:writeBytes", (e, { path: p, data }) => {
  const dest = String(p || "");
  if (!dest) return { ok: false, error: I18n.t("未选择") };
  mk(path.dirname(dest));
  let buf;
  if (Buffer.isBuffer(data)) buf = data;
  else if (data instanceof ArrayBuffer) buf = Buffer.from(data);
  else if (ArrayBuffer.isView(data)) {
    buf = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  } else if (data && Array.isArray(data.data)) {
    buf = Buffer.from(data.data);
  } else {
    buf = Buffer.from(data || []);
  }
  fs.writeFileSync(dest, buf);
  broadcastFilesChanged(dest);
  return { ok: true };
});
ipcMain.handle("view:captureRect", async (e, rect) => {
  const w = win();
  if (!w || w.isDestroyed()) return { ok: false, error: I18n.t("未知错误") };
  const x = Math.round(Number(rect && rect.x) || 0);
  const y = Math.round(Number(rect && rect.y) || 0);
  const width = Math.max(1, Math.round(Number(rect && rect.width) || 0));
  const height = Math.max(1, Math.round(Number(rect && rect.height) || 0));
  try {
    const image = await w.webContents.capturePage({ x, y, width, height });
    const size = image.getSize();
    if (!size || !size.width || !size.height) {
      return { ok: false, error: I18n.t("生成总览图失败：") + "empty" };
    }
    return { ok: true, dataUrl: image.toDataURL() };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});
/* ── 桌面 / 窗口截图（renderer/app-desktop-capture.js 的宿主；函数节点桥见 fnScreenCapture）──
   :list 列屏幕 / 列窗口（只读，给用户挑「拍哪个」），:shot 拍一张 PNG 落盘并回路径。 */
ipcMain.handle("desktop:list", async (e, arg) => {
  const what = String((arg && arg.what) || "screens");
  const cap = desktopCapture();
  try {
    if (what === "windows") return await cap.listWindows();
    return await cap.listScreens();
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});
ipcMain.handle("desktop:shot", async (e, params) => fnScreenCapture("capture", params || {}));
ipcMain.handle("file:copyAssetTo", (e, { assetPath, destPath }) => {
  mk(path.dirname(destPath));
  fs.copyFileSync(assetPath, destPath);
  return { ok: true };
});
ipcMain.handle("file:exists", (e, p) => {
  try {
    return fs.existsSync(p);
  } catch {
    return false;
  }
});
ipcMain.handle("file:isDir", (e, p) => {
  try {
    const s = String(p || "");
    if (!s) return false;
    return fs.existsSync(s) && fs.statSync(s).isDirectory();
  } catch {
    return false;
  }
});
/* 建文件夹（画布工作目录填了不存在的路径时，用户确认后由渲染层调）。
   语义：已存在且是目录 = 成功（幂等）；命中同名文件 = 失败（绝不覆盖）。
   recursive 一次补齐整条路径，父目录不存在也能建（用户填 D:\proj\mtnode\out 是常态）。 */
ipcMain.handle("file:mkdir", (e, p) => {
  const s = String(p || "").trim();
  if (!s) return { ok: false, error: I18n.t("未选择") };
  try {
    if (fs.existsSync(s)) {
      return fs.statSync(s).isDirectory()
        ? { ok: true, path: s, existed: true }
        : { ok: false, error: I18n.t("该路径已存在同名文件，不能当文件夹用") };
    }
    fs.mkdirSync(s, { recursive: true });
    return { ok: true, path: s, existed: false };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});
/* 单文件信息（数据库「文件节点」导入后取 size/mtime） */
ipcMain.handle("file:stat", (e, p) => {
  try {
    const st = fs.statSync(String(p || ""));
    return { ok: true, size: st.size, mtime: Math.floor(st.mtimeMs) };
  } catch {
    return { ok: false, error: I18n.t("路径不存在") };
  }
});
/* 音频字节（音频波形预览器读波形用：renderer/app-audioview.js 解码取峰值）。
   只读用户本地音频文件，上限 maxBytes（默认 64MB，超过只回体积不读字节，
   避免把几百 MB 的音频灌进渲染层）；不写任何文件。 */
ipcMain.handle("file:readAudio", (e, p, maxBytes) => {
  const src = String(p || "");
  if (!src) return { ok: false, error: I18n.t("未选择") };
  let st;
  try {
    st = fs.statSync(src);
  } catch {
    return { ok: false, error: I18n.t("路径不存在") };
  }
  if (!st.isFile()) return { ok: false, error: I18n.t("路径不存在") };
  const cap = Math.max(1024 * 1024, Math.min(1024 * 1024 * 1024, Number(maxBytes) || 67108864));
  const sizeHuman =
    st.size >= 1024 * 1024
      ? (st.size / (1024 * 1024)).toFixed(1) + " MB"
      : Math.max(1, Math.round(st.size / 1024)) + " KB";
  if (st.size > cap) return { ok: true, tooBig: true, bytes: null, size: st.size, sizeHuman };
  try {
    return {
      ok: true,
      bytes: fs.readFileSync(src),
      size: st.size,
      sizeHuman,
      mtime: Math.floor(st.mtimeMs),
    };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});
/* ═══════════ PDF 解析（pdf:probe / pdf:parse / pdf:render）═══════════════
   内核只有一份：pdf-read.js（pdf.js，Mozilla 同一个引擎）。以前这里是自写的
   零依赖解析器（正则扫对象 + 只认 ToUnicode），遇到数学论文这类「字体编码走
   /Differences、没有 ToUnicode」的 PDF 会整篇乱码却仍回 ok:true —— 现在文本层
   与页面位图都交给 pdf.js，字体编码 / 对象流 / CMap / 空口令加密由它处理。
   三个通道都**只读用户本机文件或传入字节、只回传结果，绝不落盘**。 */
const pdfRead = require("./pdf-read.js");

/* pdf:probe：是否是可解析的 PDF（页数 / 加密 / 能否解析） */
ipcMain.handle("pdf:probe", async (e, arg) => {
  try {
    return await pdfRead.probeInfo(arg);
  } catch (err) {
    const message = String((err && err.message) || err);
    return {
      ok: false,
      isPdf: true,
      parseable: false,
      pages: 0,
      encrypted: false,
      warning: message,
      error: { code: "corrupt", message },
    };
  }
});
/* pdf:parse：路径 / 字节 → { ok, markdown, pages, formulas, figures, figurePages, quality, warning }
   （pageImages:true 是旧渲染层的探路口径，这里忽略即可 —— 页面图走 pdf:render）
   arg 同时当 opts 传：figures / maxFigures 这类选项跟着入参一起进来，
   parsePdf 自己只挑认得的键，多传的（path / base64 / 字节）不影响解析。 */
ipcMain.handle("pdf:parse", async (e, arg) => {
  try {
    return await pdfRead.parsePdf(arg, arg);
  } catch (err) {
    return { ok: false, error: { code: "parse_failed", message: String((err && err.message) || err) } };
  }
});
/* pdf:render：页面 → PNG（dataUrl）。逐页识图、扫描件与公式页兜底都靠它；
   渲染在隐藏窗里做（pdf-read.js → renderer/pdf-render.html），同样不落盘。 */
ipcMain.handle("pdf:render", async (e, arg) => {
  try {
    return await pdfRead.renderPages(arg || {});
  } catch (err) {
    return { ok: false, error: { code: "render_failed", message: String((err && err.message) || err) } };
  }
});
/* pdf:writeText：文本 / Markdown → PDF 落盘（隐藏窗口 + printToPDF，含公式与分页排版，
   内核见 pdf-write.js；渲染层由「PDF生成」节点经 preload.fileWritePdf 调用） */
ipcMain.handle("pdf:writeText", async (e, arg) => {
  try {
    const r = await pdfWrite.writeTextPdf(arg || {});
    if (r && r.ok && r.path) broadcastFilesChanged(r.path);
    return r;
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});
/* research:slidesPresenter / Push / Close：演讲者第二屏（主窗 window.open 是被拒的）。
   开窗给 id，之后每翻一页把状态推进去（executeJavaScript → window.__rrApply）。 */
ipcMain.handle("research:slidesPresenter", (e, arg) => {
  try {
    return slidesExport.openPresenter(arg && arg.html);
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});
ipcMain.handle("research:slidesPresenterPush", async (e, arg) => {
  try {
    return await slidesExport.pushPresenter(arg && arg.id, arg && arg.state);
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});
ipcMain.handle("research:slidesPresenterClose", (e, arg) => {
  try {
    return slidesExport.closePresenter(arg && arg.id);
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});
/* 目录列举（数据库节点编译索引）：递归返回文件 {name, rel, isDir, size, mtime}，跳过隐藏与重型目录 */
ipcMain.handle("file:listDir", (e, p) => {
  try {
    const s = String(p || "");
    if (!s) return { ok: true, list: [] };
    const out = [];
    const walk = (dir, base) => {
      let ents;
      try {
        ents = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const ent of ents) {
        if (ent.name.startsWith(".")) continue;
        const full = join(dir, ent.name);
        const rel = base ? base + "/" + ent.name : ent.name;
        if (ent.isDirectory()) {
          if (ent.name === "node_modules" || ent.name === ".git") continue;
          if (out.length > 4000) return;
          walk(full, rel);
        } else {
          let size = 0,
            mtime = 0;
          try {
            const st = fs.statSync(full);
            size = st.size;
            mtime = st.mtimeMs;
          } catch {}
          out.push({ name: ent.name, rel, isDir: false, size, mtime });
          if (out.length > 4000) return;
        }
      }
    };
    if (fs.existsSync(s) && fs.statSync(s).isDirectory()) walk(s, "");
    return { ok: true, list: out };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});
/* ── 左侧边栏「文件」页（renderer/app-sidebar-files.js）的文件系统能力 ──
   与 file:listDir（数据库编译用的递归索引）刻意分开：这里只读**一层**，且不跳过隐藏项
   —— 隐藏文件的显示与折叠交给渲染层。写操作只服务用户在文件页里的显式动作，
   删除一律走系统回收站（shell.trashItem），不做物理删除。 */
const APP_ROOT_DIR = path.resolve(__dirname);
/* 目标就是应用根目录、或是它的上级目录时拒绝（误删 / 误改名安装目录不可恢复）；
   应用目录**里面**的普通文件不在此列 —— 用户完全可以把工作目录设成项目根。 */
function sfAppRootGuard(p) {
  const abs = path.resolve(String(p || ""));
  if (!abs) return false;
  if (abs === APP_ROOT_DIR) return true;
  const rel = path.relative(abs, APP_ROOT_DIR);
  return !!rel && !rel.startsWith("..") && !path.isAbsolute(rel);
}
function sfNeedPath(p) {
  const s = String(p || "").trim();
  if (!s) return "";
  return path.resolve(s);
}
/* 目录一层列举：{name, isDir, size, mtime, hidden}（不排序，排序在渲染层）。
   两处共用同一份实现：file:readDir（渲染层文件页）与 assist:iso:readDir（隔离进程里的
   文件树）—— 口径必须逐字一致，否则「同一层目录两个界面看着不一样」。 */
function sfReadDirOne(p) {
  try {
    const dir = sfNeedPath(p);
    if (!dir) return { ok: true, exists: false, entries: [] };
    let ents;
    try {
      ents = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return { ok: true, exists: false, entries: [] };
    }
    const entries = [];
    for (const ent of ents) {
      let isDir = false;
      let size = 0;
      let mtime = 0;
      try {
        const st = fs.statSync(join(dir, ent.name));
        isDir = st.isDirectory();
        size = isDir ? 0 : st.size;
        mtime = Math.floor(st.mtimeMs);
      } catch {
        isDir = ent.isDirectory();
      }
      entries.push({
        name: ent.name,
        isDir,
        size,
        mtime,
        hidden: ent.name.startsWith("."),
      });
    }
    return { ok: true, exists: true, entries };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
}
ipcMain.handle("file:readDir", (e, p) => sfReadDirOne(p));
/* 重命名：path = 原绝对路径，name = 新文件名（同目录内改名，不含路径分隔符） */
ipcMain.handle("file:rename", async (e, { path: p, name }) => {
  try {
    const src = sfNeedPath(p);
    const to = String(name || "").trim();
    if (!src) return { ok: false, error: I18n.t("未选择") };
    if (!to) return { ok: false, error: I18n.t("文件名不能为空") };
    if (/[\\/]/.test(to) || to === "." || to === "..")
      return { ok: false, error: I18n.t("文件名不能包含路径分隔符") };
    const dest = join(path.dirname(src), to);
    if (path.resolve(dest) === src) return { ok: true, path: dest, unchanged: true };
    if (sfAppRootGuard(src) || sfAppRootGuard(dest))
      return { ok: false, error: I18n.t("不能改动应用目录本身") };
    if (fs.existsSync(dest)) return { ok: false, error: I18n.t("同名文件已存在") };
    await fs.promises.rename(src, dest);
    return { ok: true, path: dest };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});
/* 复制：文件 copyFile，目录递归 cp（dest 是完整目标路径） */
ipcMain.handle("file:copy", async (e, { src, dest }) => {
  try {
    const from = sfNeedPath(src);
    const to = sfNeedPath(dest);
    if (!from || !to) return { ok: false, error: I18n.t("未选择") };
    if (sfAppRootGuard(to)) return { ok: false, error: I18n.t("不能改动应用目录本身") };
    if (fs.existsSync(to)) return { ok: false, error: I18n.t("同名文件已存在") };
    mk(path.dirname(to));
    const st = fs.statSync(from);
    if (st.isDirectory()) await fs.promises.cp(from, to, { recursive: true });
    else await fs.promises.copyFile(from, to);
    return { ok: true, path: to };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});
/* 移动 / 剪切粘贴：先 rename，跨卷（EXDEV / EPERM）退化为 copy + 校验 + 删源 */
ipcMain.handle("file:move", async (e, { src, dest }) => {
  try {
    const from = sfNeedPath(src);
    const to = sfNeedPath(dest);
    if (!from || !to) return { ok: false, error: I18n.t("未选择") };
    if (from === to) return { ok: true, path: to, unchanged: true };
    if (sfAppRootGuard(from) || sfAppRootGuard(to))
      return { ok: false, error: I18n.t("不能改动应用目录本身") };
    if (fs.existsSync(to)) return { ok: false, error: I18n.t("同名文件已存在") };
    mk(path.dirname(to));
    try {
      await fs.promises.rename(from, to);
      return { ok: true, path: to };
    } catch (_) {
      const st = fs.statSync(from);
      if (st.isDirectory()) {
        await fs.promises.cp(from, to, { recursive: true });
        await fs.promises.rm(from, { recursive: true, force: true });
      } else {
        await fs.promises.copyFile(from, to);
        await fs.promises.rm(from, { force: true });
      }
      return { ok: true, path: to };
    }
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});
/* 删除：一律进系统回收站；不支持回收站的位置（网络盘 / 特殊卷）直接报错，
   由渲染层提示并中止 —— 绝不静默物理删除。 */
ipcMain.handle("file:trash", async (e, p) => {
  try {
    const abs = sfNeedPath(p);
    if (!abs) return { ok: false, error: I18n.t("未选择") };
    if (sfAppRootGuard(abs)) return { ok: false, error: I18n.t("不能改动应用目录本身") };
    if (!fs.existsSync(abs)) return { ok: false, error: I18n.t("路径不存在") };
    await shell.trashItem(abs);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});
/* ── 系统剪贴板 ↔ 文件列表：左侧「文件」页与 Windows 资源管理器互通 ──
   读：PowerShell 枚举 FileDrop 的全部条目 + Preferred DropEffect（2 = 剪切 → 粘贴按移动）；
       失败时退回 Electron 的 FileNameW（只拿得到第一项，兜住单文件场景）。
   写：PowerShell 构造 DataObject(FileDropList + Preferred DropEffect)。
   与 clipboard:readImages（画布粘贴图片）刻意分开：那条只认图片、只服务画布。 */
ipcMain.handle("fsclip:readFiles", async () => {
  const out = { ok: true, effect: "copy", paths: [], error: "" };
  let r = null;
  try {
    r = await fsClipboard.fsClipRead();
  } catch (err) {
    r = { ok: false, error: String((err && err.message) || err) };
  }
  out.error = (r && r.error) || "";
  let list = r && r.ok && Array.isArray(r.paths) ? r.paths : [];
  if (r && r.ok) out.effect = r.effect === "cut" ? "cut" : "copy";
  if (!list.length) {
    /* 退回 Electron：CF_HDROP 在 Chromium 里只映射成 FileNameW 的第一项 */
    try {
      const buf = clipboard.readBuffer("FileNameW");
      if (buf && buf.length) list = fsClipboard.fsClipParseList(buf.toString("ucs2"));
    } catch (_) {}
    if (!list.length) {
      try {
        list = fsClipboard.fsClipParseList(String(clipboard.read("text/uri-list") || ""));
      } catch (_) {}
    }
    out.effect = "copy";
  }
  for (const p of list) {
    try {
      const st = fs.statSync(p);
      out.paths.push({
        path: p,
        name: path.basename(p),
        isDir: st.isDirectory(),
        size: st.size,
      });
    } catch (_) {
      /* 已被移走 / 已删除的条目直接跳过：宁可少粘一项，也不把过期路径交出去 */
    }
  }
  if (!out.paths.length) out.effect = "copy";
  return out;
});
ipcMain.handle("fsclip:writeFiles", async (e, opts) => {
  try {
    const o = opts && typeof opts === "object" ? opts : {};
    const raw = Array.isArray(o.paths) ? o.paths : [];
    const list = [];
    let skipped = 0;
    for (const p of raw) {
      const abs = sfNeedPath(p);
      if (!abs) continue;
      try {
        fs.statSync(abs);
        list.push(abs);
      } catch (_) {
        /* 已经不存在的路径不往剪贴板里放：粘过去也只会立刻失败 */
        skipped++;
      }
    }
    if (!list.length) return { ok: false, count: 0, skipped, error: I18n.t("未选择") };
    const mode = o.mode === "cut" ? "cut" : "copy";
    const r = await fsClipboard.fsClipWrite(list, mode);
    if (!r || r.ok === false) {
      return { ok: false, count: 0, skipped, error: (r && r.error) || "" };
    }
    return { ok: true, count: r.count, mode: r.mode, skipped };
  } catch (err) {
    return { ok: false, count: 0, error: String((err && err.message) || err) };
  }
});
ipcMain.handle(
  "file:saveDialog",
  async (e, { title, defaultName, filters }) => {
    const r = await dialog.showSaveDialog(win(), {
      title: title || I18n.t("选择保存位置"),
      defaultPath: defaultName || "output.yaml",
      filters: filters || [{ name: I18n.t("全部文件"), extensions: ["*"] }],
    });
    return r.canceled ? { path: null } : { path: r.filePath };
  },
);
/* 导出文本:保存对话框 + 直接写盘(智能会话 /export 命令) */
ipcMain.handle("file:saveText", async (e, { name, content }) => {
  const r = await dialog.showSaveDialog(win(), {
    title: I18n.t("导出会话"),
    defaultPath: name || "session.txt",
    filters: [{ name: I18n.t("文本文件"), extensions: ["txt", "md"] }],
  });
  if (r.canceled || !r.filePath) return { ok: false, error: I18n.t("已取消") };
  try {
    fs.writeFileSync(r.filePath, String(content || ""), "utf8");
    broadcastFilesChanged(r.filePath);
    return { ok: true, path: r.filePath };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});
ipcMain.handle("file:openDialog", async (e, { title, filters, multi, directory, defaultPath }) => {
  /* 文件夹选择器允许用户当场新建文件夹（Windows / Linux 的系统对话框本来就有「新建文件夹」，
     createDirectory 是 macOS 上等价的那个开关 —— 显式传上，三平台口径一致）。 */
  const props = directory
    ? multi
      ? ["openDirectory", "multiSelections", "createDirectory"]
      : ["openDirectory", "createDirectory"]
    : multi
      ? ["openFile", "multiSelections"]
      : ["openFile"];
  /* 默认落点：调用方显式给的 defaultPath 优先，否则用当前画布的工作目录
     （选参考音频 / 素材这类「跟画布一起走」的文件，默认就该从项目目录开始翻）。 */
  const start = String(defaultPath || "").trim() || foregroundCanvasWorkspace();
  const r = await dialog.showOpenDialog(win(), {
    title: title || (directory ? I18n.t("选择文件夹") : I18n.t("选择文件")),
    properties: props,
    filters: filters || [{ name: I18n.t("全部文件"), extensions: ["*"] }],
    ...(start ? { defaultPath: start } : {}),
  });
  return r.canceled
    ? { path: null, paths: [] }
    : { path: r.filePaths[0] || null, paths: r.filePaths };
});
/* 「位置 / 在文件夹中显示」的唯一出口：Markdown 阅读器、YAML 阅读器、文件预览、
   开发节点核心文件列表、素材库、左栏文件树全都打到这里。
   原来是 shell.showItemInFolder(p) 一行裸转发：路径带引号 / 空白 / 正斜杠，或目标已被
   删除时，Windows 不报错、直接把资源管理器开在「此电脑」—— 用户看到的就是「没跳到目标
   文件夹，只打开了文件管理器」。这里先规范化再校验：目标在就照旧选中；目标没了就退一步
   打开它所在的父目录（静默，不弹提示），实在连父目录都没有才回 ok:false。 */
function normalizeRevealPath(p) {
  let s = String(p == null ? "" : p).trim();
  if (!s) return "";
  /* 从命令行 / 属性框 / 聊天里复制来的路径常带成对引号 */
  while (s.length >= 2) {
    const a = s[0];
    const b = s[s.length - 1];
    if ((a === '"' && b === '"') || (a === "'" && b === "'")) s = s.slice(1, -1).trim();
    else break;
  }
  if (!s) return "";
  /* 媒体节点 / 音频视频输入给的是 file:/// 这条 URL（不是路径）：
     shell 接口认不得，会直接把资源管理器开在默认目录 —— 先解回本机路径 */
  if (/^file:\/\//i.test(s)) {
    try {
      s = fileURLToPath(s);
    } catch (_) {
      try {
        s = decodeURIComponent(s.replace(/^file:\/*/i, "/")).replace(/^\/([A-Za-z]:)/, "$1");
      } catch (_) {}
    }
  }
  /* ~ / ~/xxx 是用户主目录简写 */
  if (s === "~" || /^~[\\/]/.test(s)) {
    try {
      s = path.join(app.getPath("home"), s.replace(/^~[\\/]?/, ""));
    } catch (_) {}
  }
  /* Windows 的 shell 接口只认反斜杠；正斜杠会让它静默落到默认目录 */
  if (process.platform === "win32") s = s.replace(/\//g, "\\");
  return s;
}
ipcMain.handle("shell:showItem", (e, p) => revealInFolder(p));
/* 上面那条 IPC 的实体：截图浮层的「打开文件夹」也走同一份（新增一条出口 = 多一处行为分叉，
   路径规范化 / 目标没了退父目录这两件事只写一遍）。 */
async function revealInFolder(p) {
  const target = normalizeRevealPath(p);
  if (!target) return { ok: false, error: "empty path" };
  let st = null;
  try {
    st = fs.statSync(target);
  } catch (_) {
    st = null;
  }
  if (st) {
    /* 文件 → 在资源管理器里选中它；目录 → 在父目录里选中该文件夹（沿用既有语义） */
    shell.showItemInFolder(target);
    return { ok: true, path: target, opened: "select" };
  }
  /* 目标不在（改名 / 删除 / 盘符不在）：退到父目录，总好过落到「此电脑」 */
  const parent = path.dirname(target);
  if (parent && parent !== target) {
    try {
      if (fs.statSync(parent).isDirectory()) {
        const err = await shell.openPath(parent);
        if (err) return { ok: false, error: err, path: parent };
        return { ok: true, path: parent, opened: "parent" };
      }
    } catch (_) {}
  }
  return { ok: false, error: "not found", path: target };
}
ipcMain.handle("shell:openPath", async (e, p) => {
  try {
    const dir = String(p || "").trim();
    if (!dir) return { ok: false, error: "empty path" };
    const err = await shell.openPath(dir);
    if (err) return { ok: false, error: err };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});
/* 执行节点专用：独立进程启动绑定文件（win32: cmd /c start → 新控制台 + 新进程组，
   不随 MTNode 主程序退出而关闭；编译脚本的 console 不再被主程序退出带走）。
   仅执行节点使用；其它 shell:openPath 调用保持不变。 */
ipcMain.handle("shell:openPathDetached", async (e, p) => {
  try {
    const r = launchDetached(p);
    if (r && r.fallback === "shell-open") {
      const err = await shell.openPath(String(p || "").trim());
      return err ? { ok: false, error: err } : { ok: true };
    }
    return r;
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});
/* 用系统默认浏览器打开外部链接（shell.openExternal → 系统默认浏览器），
   这里只做协议白名单（http/https/mailto），不加域名白名单、不做额外拦截；
   微信登录地址的域名口径（https + open.weixin.qq.com）在微信登录入口单独校验。 */
ipcMain.handle("shell:openExternal", (e, url) => {
  if (typeof url === "string" && /^(https?:\/\/|mailto:)/i.test(url))
    shell.openExternal(url);
});

/* ── 隐藏进程宿主（函数节点等运行期使用；执行节点不走这里，仍按自己的语义开新控制台）──
   与 shell:openPath / shell:openPathDetached 的区别：
   1) 一律 windowsHide + 非 detached + 管道 stdio —— 不弹控制台窗口、不共享 MTNode 的 console；
   2) 进程按 runId 记账，runId 与「函数节点的一次运行」一一对应 —— 运行结束/被停止即整棵进程树回收；
   3) 主窗销毁与应用退出两条兜底路径同样 killAll()，不留脱离运行的残留进程。 */
ipcMain.handle("proc:run", async (e, o = {}) => {
  try {
    return await procHost.startHidden(
      {
        cmd: o.cmd,
        args: o.args,
        cwd: o.cwd,
        env: o.env,
        runId: o.runId,
        shell: o.shell,
        label: o.label,
        wait: true,
      },
      { outputLimit: o.outputLimit },
    );
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});
/* 不等退出：只起进程 + 登记，进程随该 runId 统一回收（运行结束时由 proc:killRun 收走） */
ipcMain.handle("proc:spawn", async (e, o = {}) => {
  try {
    return await procHost.startHidden(
      {
        cmd: o.cmd,
        args: o.args,
        cwd: o.cwd,
        env: o.env,
        runId: o.runId,
        shell: o.shell,
        label: o.label,
        wait: false,
      },
      { outputLimit: o.outputLimit },
    );
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});
/* 回收一次运行的全部外部进程（含孙进程）；返回 { killed, pids } */
ipcMain.handle("proc:killRun", async (e, runId) => {
  try {
    return await procHost.killRun(runId);
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});
ipcMain.handle("proc:killAll", async () => {
  try {
    return await procHost.killAll();
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

/* ── 函数节点运行时（函数节点 JS 的真正执行处）────────────────────────────
   一次函数节点运行 = 一个 worker 线程 + 一个 runId：
   1) 用户 JS 在主进程的独立线程里跑 —— 渲染进程主线程不再被同步代码占住，
      界面照常重绘可点、「运行中」刷得出来，也随时能硬终止；
   2) 代码里的 mtnode.exec / mtnode.spawn 一律走上面的隐藏进程宿主：隐藏启动、
      不弹控制台窗口，并绑到本次 runId；
   3) 运行结束 / 被停止 / 超时：立刻 worker.terminate() + 按 runId 回收整棵进程树，
      返回结果的 killedProcs 就是本次回收掉的外部进程数
      —— 节点不在运行态 ⇒ 它绑定的线程与进程不存在。
   事件帧（log / progress / end）经 fn:event 推回发起的渲染进程。 */
let fnRuntime = null;
function fnRuntimeOf() {
  if (!fnRuntime)
    fnRuntime = createFnRuntime({
      appRoot: __dirname,
      procHost,
      /* 函数节点的「AI 调用」后端：mtnode.ai(...) 走这里真正发一次文本请求。
         spec = { provider, model, prompt, system, temperature, effort, images, … }
         （provider 是渲染层按节点「AI 调用」选定路由解析出的服务商配置，
          含 baseUrl / apiKey / type；调用级显式传的 provider / model 只覆盖这一次）。 */
      aiCall: (spec) => fnAiCall(spec),
      /* 函数节点的「图像后端」：mtnode.image(...) 走这里真正出一张图（文生图 / 图生图）。
         spec = { prompt, images?, strength?, size?, ratio?, width?, height?, model?, img?, nodeId, wfId }
         —— 与应用通道 appHost.imageGen 共用 apps-store 的同一份内核，产物落画布资产目录。 */
      imageCall: (params) => fnImageCall(params),
      /* 函数节点的桌面截图后端：mtnode.screenShot(...) / screenList() / windowList()
         走这里（worker 线程没有任何 Electron 能力）。拍完 PNG 已落盘，回路径即可当图像值。 */
      screenCapture: (action, params) => fnScreenCapture(action, params),
      /* 函数节点的 PDF 解析后端：mtnode.readPdf(...) / pdfInfo(...) 走这里。
         直接复用 pdf:parse / pdf:probe 的同一份内核（pdf-read.js 的 loadBuffer /
         probeInfo / parsePdf），只读用户本机文件、只回传结果，绝不落盘。 */
      pdfConvert: (action, params) => fnPdfRead(action, params),
      /* 函数节点的 PDF 写出后端：mtnode.writePdf(...) 走这里（worker 线程没有
         Electron 能力，建不了隐藏打印窗）。直接复用 pdf-write.js 的 writeTextPdf ——
         也就是「PDF生成」节点经 pdf:writeText 用的同一份内核，排版 / 公式完全同源。
         只写用户显式给出的本机路径，落在应用目录内一律拒绝（数据不落应用文件夹）。 */
      pdfWrite: (params) => fnPdfWrite(params),
      /* 函数节点的「音频 / 视频 → 字幕」后端：mtnode.subtitle(...) 走这里。
         与 Agent 工具 audio_subtitle 同一套切句 / 排版口径，见 media-subtitle.js。 */
      subtitle: (params) => fnSubtitle(params),
    });
  return fnRuntime;
}
/* 函数节点 jscode 里 mtnode.ai(...) 的执行体：只走文本 chat 通路，不落盘、不级联。
   成功 → { ok:true, text, reasoning, provider, model }；失败 → { ok:false, error, … }（不抛）。 */
async function fnAiCall(spec) {
  const p = spec && typeof spec === "object" ? spec : {};
  const prov = p.provider && typeof p.provider === "object" ? p.provider : null;
  const model = String(p.model || "").trim();
  const providerRoute = String(p.providerRoute || p.route || "").trim();
  const out = { provider: prov ? prov.name || prov.id || "" : providerRoute, model };
  if (!prov) {
    out.ok = false;
    out.error =
      "mtnode.ai：本次运行的「AI 调用」没有可用的服务商配置 —— 请在节点「AI 调用」里重新选一次模型（或在 设置 · 模型服务 里确认该服务商已填 API Key）";
    return out;
  }
  if (!model) {
    out.ok = false;
    out.error = "mtnode.ai：缺少模型（在节点「AI 调用」里选一个）";
    return out;
  }
  const prompt = String(p.prompt == null ? "" : p.prompt);
  const system = String(p.system == null ? "" : p.system).trim();
  const chatMessages = [];
  if (system) chatMessages.push({ role: "system", content: system });
  chatMessages.push({ role: "user", content: prompt });
  /* 「AI 调用」的思考档是 dsh 档位词汇（low/medium/high/xhigh/max），
     文本 chat 通路只认 off/low/medium/high（见 app-canvas.js normalizeTextEffort）：
     在这里收一次口，保证「选强 / 最强」时按高档下发而不是被丢弃。 */
  const effortOf = (v) => {
    const s = String(v || "").trim().toLowerCase();
    if (s === "xhigh" || s === "max") return "high";
    if (s === "low" || s === "medium" || s === "high" || s === "off") return s;
    return "";
  };
  try {
    const r = await apiCall({
      provider: prov,
      kind: "text",
      model,
      prompt,
      chatMessages,
      temperature:
        p.temperature == null ? undefined : Number(p.temperature),
      /* 思考强度：与文本节点同一套词汇（off / low / medium / high） */
      effort: effortOf(p.effort) || undefined,
      images: Array.isArray(p.images) ? p.images : undefined,
    });
    out.ok = r && r.ok !== false;
    out.text = (r && r.text) || "";
    if (!out.ok) out.error = (r && r.error) || "调用失败";
    return out;
  } catch (err) {
    out.ok = false;
    out.error = (err && err.message) || String(err);
    return out;
  }
}
/* 函数节点 jscode 里 mtnode.image(...) 的执行体（出图 / 图生图）。
   与应用通道 appHost.imageGen 共用 apps-store 的同一份图像内核（hostImageGenerate）：
   同一份后端清单与选择解析、同一份参考图读盘 / 缩放、同一把全局音视频互斥锁、同一套错误码。
   两处只属于函数节点的差别：
     ① 产物统一落**画布资产目录**（<数据目录>/assets/<wfId>，与画布出图同一处）——
        函数节点的图像输出端子 / save_image / mtnode_vision 直接吃这个绝对路径；
      ② 云端回的是 base64，这里替它落盘（同一目录、同名规则）。
   失败一律 { ok:false, error, code }（不抛），与 mtnode.ai 同一口径 —— 用户代码自己决定要不要 throw。 */
async function fnImageCall(params) {
  const p = params && typeof params === "object" ? params : {};
  const prompt = String(p.prompt == null ? "" : p.prompt);
  if (!prompt.trim()) return { ok: false, error: "mtnode.image：缺少 prompt" };
  const img = p.img && typeof p.img === "object" ? p.img : null;
  const model = String(p.model || (img && img.model) || "").trim();
  const nodeId = String(p.nodeId || "node");
  const wfId = String(p.wfId || "").trim();
  let outDir = "";
  try {
    outDir = wfId ? assetDir(wfId) : mk(join(DATA(), "fn-images"));
  } catch (err) {
    return { ok: false, error: "mtnode.image：资产目录不可用：" + ((err && err.message) || err) };
  }
  let r = null;
  try {
    r = await hostImageGenerate({
      appId: "fn-" + nodeId,
      opts: Object.assign({}, p, { prompt: prompt, model: model, outputDir: outDir }),
    });
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
  if (!r || r.ok !== true) {
    return {
      ok: false,
      error: String((r && (r.error || r.message)) || "mtnode.image：出图失败"),
      code: String((r && r.code) || ""),
      warnings: Array.isArray(r && r.warnings) ? r.warnings.slice(0, 8) : [],
      model: model,
    };
  }
  let file = String(r.path || r.file || "");
  const warnings = Array.isArray(r.warnings) ? r.warnings.slice(0, 8) : [];
  if (!file && r.base64) {
    try {
      const ext = String(r.mime || "").indexOf("jpeg") >= 0 ? "jpg" : "png";
      file = join(outDir, "fn-" + nodeId + "-" + Date.now() + "." + ext);
      writeAssetBytes(file, Buffer.from(String(r.base64), "base64"));
    } catch (err) {
      return { ok: false, error: "mtnode.image：产物落盘失败：" + ((err && err.message) || err) };
    }
  }
  if (!file)
    return { ok: false, error: "mtnode.image：出图回执里没有产物路径", warnings: warnings };
  return {
    ok: true,
    path: file,
    bytes: Number(r.bytes) || 0,
    model: String(r.model || model || ""),
    via: String(r.via || ""),
    warnings: warnings,
  };
}
/* 函数节点 jscode 里 mtnode.screenShot / screenList / windowList 的执行体（桌面截图）。
   action：capture 拍一张（落盘返回路径）· screens 列屏幕 · windows 列窗口。
   失败一律 { ok:false, error }（不抛），与 mtnode.ai 同一口径 —— 用户代码自己决定要不要 throw。 */
async function fnScreenCapture(action, params) {
  const act = String(action || "").trim();
  try {
    const cap = desktopCapture();
    if (act === "screens") return await cap.listScreens();
    if (act === "windows") return await cap.listWindows();
    if (act === "capture") return await cap.capture(params || {});
    return { ok: false, error: I18n.t("未知的桌面截图动作：") + (act || "(空)") };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
}
/* 函数节点 jscode 里 mtnode.readPdf(...) / pdfInfo(...) 的执行体（PDF 解析）。
   action：read 抽文本层（回 markdown，与 pdf:parse 同形）· info 轻量探测（与 pdf:probe 同形）。
   入参直接交给 pdf-read.js 的 loadBuffer（认路径 / Buffer / ArrayBuffer / TypedArray /
   {path} / {bytes} / {base64} / {data:[…]} / data:application/pdf;base64,…）；
   **只读本机文件，绝不落盘**，且与 pdf:parse 走**同一个 pdf.js 内核**。
   失败一律 { ok:false, error:{ code, message } }（不抛），与 mtnode.ai / screenShot 同一口径。 */
async function fnPdfRead(action, params) {
  const act = String(action || "").trim() || "read";
  const arg = params && typeof params === "object" ? params : {};
  if (act !== "read" && act !== "info") {
    return { ok: false, error: { code: "bad_action", message: I18n.t("未知的 PDF 解析动作：") + act } };
  }
  const loaded = pdfRead.loadBuffer(arg);
  if (loaded.error) {
    if (act === "info") {
      return {
        ok: false,
        isPdf: false,
        parseable: false,
        pages: 0,
        encrypted: false,
        warning: loaded.error.message,
        error: loaded.error,
      };
    }
    return { ok: false, error: loaded.error };
  }
  try {
    if (act === "info") return await pdfRead.probeInfo(loaded.buf);
    return await pdfRead.parsePdf(loaded.buf);
  } catch (err) {
    const message = String((err && err.message) || err);
    const code = act === "info" ? "corrupt" : "parse_failed";
    if (act === "info") {
      return { ok: false, isPdf: true, parseable: false, pages: 0, encrypted: false, warning: message, error: { code, message } };
    }
    return { ok: false, error: { code, message } };
  }
}
/* 函数节点 jscode 里 mtnode.writePdf(...) 的执行体（文本 / Markdown → PDF 落盘）。
   与 fnPdfRead 互为反向：那边借主进程读 PDF，这边借主进程**写** PDF —— 走的正是
   pdf:writeText 的同一份内核（pdf-write.js 的 writeTextPdf：隐藏打印窗 + printToPDF，
   公式复用 renderer/math-render.js，数据不落应用目录）。**不另写第二套排版器**。
   参数（与 writeTextPdf 同口径）：{ text, outPath, title, docTitle, baseDir, pageSize,
   landscape, margin, fontScale, pageNumbers } —— text / outPath 由桥侧先校验过。
   失败一律 { ok:false, error }（不抛），与 mtnode.ai / screenShot / readPdf 同一口径。 */
async function fnPdfWrite(params) {
  const arg = params && typeof params === "object" ? params : {};
  try {
    return await pdfWrite.writeTextPdf(arg);
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}
/* 函数节点 jscode 里 mtnode.subtitle(...) 的执行体（音频 / 视频 → 字幕时间轴）。
   真源是 media-subtitle.js 的 subtitleFromMedia：ffmpeg 静音切句 + dsh 语音通道逐句
   识别（同一份 SenseVoice 权重）+ 与 Agent 工具 audio_subtitle 共用的字幕排版模块。
   workspace 用数据目录兜底（与渲染层 spWorkspaceAsync 的最后一档一致）：语音运行时
   按它记账，同一台机器上不会另拉一份模型。
   失败一律 { ok:false, error }（不抛），与 mtnode.ai / readPdf / writePdf 同一口径。 */
async function fnSubtitle(params) {
  const arg = params && typeof params === "object" ? params : {};
  try {
    return await subtitleFromMedia(arg, {
      dataDir: DATA(),
      workspace: DATA(),
      gatewayPath: dshGatewayPath(DATA()),
      speech: (p) => dsh().speech(p),
    });
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}
/* ═════ 媒体元信息 / 只读媒体通道 ═════════════════════════════════════════════
   为什么需要（实测缺口）：画布上的媒体节点（图像 / 音频 / 视频输入、素材条目、生成与
   保存节点的落盘目标）对外只露「名字」，外部 Agent 连文件在哪都不知道；知道了也读不到
   内容（渲染层没有任何可读内容，音频 / 视频更得靠本机 ffmpeg 与语音运行时）。
   这里只补两件，都不写任何文件：
     ① mediaMetaOf(path) —— 存在性 / 字节数 / 像素尺寸 / 时长，按 mtime+size 缓存；
        renderer 的画布读取（媒体清册）与 MCP 的 mtnode_media probe 共用这一份。
     ② mcpMediaRead(action, params) —— MCP 的 mtnode_media：probe / audio（转写）/
        frames（抽帧出 PNG 路径）。三个动作全复用既有内核（main-qa-media.js 的探针与
        抽帧、media-subtitle.js 的 SenseVoice 转写），不另写一套解码 / 识别。
   图像不在这里读像素：客户端拿路径调 mtnode_vision 即可（同机、同一台识图路由）。 */

let mediaMetaCache = new Map(); /* path|mtime|bytes -> {width,height,durationSec,…} */
async function mediaMetaOf(rawPath) {
  const file = String(rawPath || "").trim();
  if (!file) return { ok: false, path: "", exists: false, error: "缺少媒体路径" };
  let st = null;
  try {
    st = fs.statSync(file);
  } catch (_) {
    st = null;
  }
  const base = {
    ok: true,
    path: file,
    exists: !!st,
    bytes: st ? st.size : 0,
    mtime: st ? Math.floor(st.mtimeMs) : 0,
  };
  if (!st || !st.isFile()) return base;
  const key = file + "|" + base.mtime + "|" + base.bytes;
  const hit = mediaMetaCache.get(key);
  if (hit) return Object.assign(base, hit, { cached: true });
  let extra = {};
  /* 图像先试 nativeImage（读文件头，不解码整张）；不是图像再交 ffprobe。 */
  let isImage = false;
  try {
    const img = nativeImage.createFromPath(file);
    if (img && !img.isEmpty()) {
      const sz = img.getSize();
      extra = { type: "image", width: sz.width || 0, height: sz.height || 0 };
      isImage = true;
    }
  } catch (_) {}
  if (!isImage) {
    let r = null;
    try {
      r = await require("./main-qa-media.js").probeMedia(file, { light: true });
    } catch (err) {
      r = { ok: false, error: String((err && err.message) || err) };
    }
    if (r && r.ok) {
      extra = {
        type: r.hasVideo ? "video" : r.hasAudio ? "audio" : "other",
        durationSec: r.durationSec || 0,
        width: r.width || 0,
        height: r.height || 0,
        fps: r.fps || 0,
        hasAudio: !!r.hasAudio,
        hasVideo: !!r.hasVideo,
        ffmpegSource: r.ffmpegSource || "",
      };
    } else {
      extra = { type: "other", probeError: String((r && r.error) || "探测失败") };
    }
  }
  if (mediaMetaCache.size > 500) mediaMetaCache = new Map();
  mediaMetaCache.set(key, extra);
  return Object.assign(base, extra);
}
/* 画布读取的媒体清册（renderer 一次问一批；只读、只回元信息） */
ipcMain.handle("media:meta", async (_e, payload) => {
  const list = Array.isArray(payload) ? payload : (payload && payload.paths) || [];
  const out = [];
  for (const p of list.slice(0, 64)) out.push(await mediaMetaOf(p));
  return out;
});
/* MCP 的 mtnode_media（参数表真源：dsh/gateway/media-read-plugin.mjs）。
   probe = 元信息；audio = SenseVoice 本地转写（带 cues / srt / vtt）；
   frames = 按时间点抽 PNG，回绝对路径（要看画面就把路径交给 mtnode_vision）。
   失败一律 { ok:false, error }（不抛），与 fnSubtitle / mtnode_generate 同一口径。 */
async function mcpMediaRead(action, params) {
  const p = params && typeof params === "object" ? params : {};
  const pathIn = String(p.path || "").trim();
  const act = String(action || "probe").trim();
  try {
    if (!pathIn) return { ok: false, error: "缺少 path（本机媒体文件绝对路径；画布上的路径见 canvas_get 的 media.files）" };
    if (act === "probe") return await mediaMetaOf(pathIn);
    if (act === "audio") {
      const r = await fnSubtitle({
        file: pathIn,
        language: p.language,
        maxChars: p.maxChars,
        maxDurationSec: p.maxDurationSec,
        allowLarge: p.allowLarge === true,
      });
      if (!r || r.ok === false) return { ok: false, error: String((r && r.error) || "转写失败"), file: pathIn };
      const cues = Array.isArray(r.cues) ? r.cues : [];
      return Object.assign({}, r, { text: cues.map((c) => String(c.text || "")).join("\n") });
    }
    if (act === "frames") {
      const qa = require("./main-qa-media.js");
      const meta = await mediaMetaOf(pathIn);
      if (!meta.exists) return { ok: false, error: "文件不存在：" + pathIn };
      const times = Array.isArray(p.times) && p.times.length
        ? p.times.map((x) => Number(x)).filter((t) => t >= 0)
        : qa.timePoints(Number(meta.durationSec) || 0, p.count).times;
      const r = await qa.extractFrames({ path: pathIn, times: times, shotId: "mcp-media" });
      if (!r || r.ok === false) return { ok: false, error: String((r && r.error) || "抽帧失败"), file: pathIn };
      return {
        ok: true,
        file: pathIn,
        durationSec: meta.durationSec || 0,
        dir: r.dir,
        frames: r.frames,
        hint: "每帧都是一个本机 PNG 绝对路径：要看画面内容就把路径交给 mtnode_vision（question 写你要看什么）。",
      };
    }
    return { ok: false, error: "未知 action：" + act + "（probe / audio / frames）" };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}

/* 图像后端清单（主窗口渲染层用）：函数节点头部「图像后端」按钮列候选 / 把参考图能力写清楚。
    与应用窗口的 apps:hostImageModels 同一份清单，只是没有「该应用选的是哪只」这一层。 */
ipcMain.handle("image:backends", () => {
  try {
    return imageBackendsForUi();
  } catch (err) {
    return { ok: false, models: [], error: (err && err.message) || String(err) };
  }
});
ipcMain.handle("fn:run", async (e, o = {}) => {
  const runId = String((o && o.runId) || "");
  const emit =
    e && e.sender
      ? (frame) => {
          try {
            if (!e.sender.isDestroyed()) e.sender.send("fn:event", frame);
          } catch {}
        }
      : null;
  try {
    return await fnRuntimeOf().run(o, emit);
  } catch (err) {
    return {
      ok: false,
      value: undefined,
      error: (err && err.message) || String(err),
      runId,
      killedProcs: 0,
      killedPids: [],
    };
  }
});
/* 停止一次运行：终止线程 + 回收其全部外部进程（返回同一形状的收尾结果） */
ipcMain.handle("fn:cancel", async (e, o) => {
  try {
    return await fnRuntimeOf().cancel(o);
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});
/* 观测：当前还有几个函数运行活着（排查「进程是否已回收」用） */
ipcMain.handle("fn:active", async () => {
  try {
    const r = fnRuntimeOf();
    return { ok: true, count: r.activeCount(), runs: r.listActive() };
  } catch (err) {
    return {
      ok: false,
      error: (err && err.message) || String(err),
      count: 0,
      runs: [],
    };
  }
});

/* 应用内嵌套对话框打开链接/文件（modal + parent），关闭后回到主窗，避免主窗被导航走 */
let contentViewWin = null;
const CONTENT_VIEW_EXTERNAL_EXT = new Set([
  ".exe",
  ".msi",
  ".bat",
  ".cmd",
  ".ps1",
  ".lnk",
  ".com",
  ".app",
  ".dmg",
]);

function closeContentViewWin() {
  if (contentViewWin && !contentViewWin.isDestroyed()) {
    try {
      contentViewWin.close();
    } catch {}
  }
  contentViewWin = null;
}

function openContentViewDialog(opts) {
  const parent = opts && opts.parent;
  const targetUrl = String((opts && opts.url) || "").trim();
  if (!parent || parent.isDestroyed())
    return { ok: false, error: "no parent window" };
  if (!targetUrl) return { ok: false, error: "empty url" };

  closeContentViewWin();

  let width = 960;
  let height = 720;
  try {
    const wa = screen.getPrimaryDisplay().workAreaSize;
    width = Math.min(1100, Math.max(640, Math.round(wa.width * 0.82)));
    height = Math.min(820, Math.max(480, Math.round(wa.height * 0.82)));
  } catch {}

  contentViewWin = new BrowserWindow({
    width,
    height,
    parent,
    modal: true,
    show: false,
    title: String((opts && opts.title) || I18n.t("预览") || "预览"),
    autoHideMenuBar: true,
    backgroundColor: "#0d1016",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });
  contentViewWin.setMenu(null);
  contentViewWin.webContents.setWindowOpenHandler(({ url }) => {
    const u = String(url || "");
    if (/^https?:\/\//i.test(u) && contentViewWin && !contentViewWin.isDestroyed()) {
      contentViewWin.loadURL(u).catch(() => {});
    }
    return { action: "deny" };
  });
  contentViewWin.on("closed", () => {
    contentViewWin = null;
  });
  contentViewWin.once("ready-to-show", () => {
    if (contentViewWin && !contentViewWin.isDestroyed()) contentViewWin.show();
  });
  contentViewWin.loadURL(targetUrl).catch(() => {});
  return { ok: true, dialog: true };
}

ipcMain.handle("shell:openInAppDialog", async (e, opts) => {
  opts = opts || {};
  const parent = BrowserWindow.fromWebContents(e.sender) || mainWin;
  const kind = String(opts.kind || "").trim();
  let target = String(opts.target || "").trim();
  if (!target) return { ok: false, error: "empty" };

  if (kind === "url" || /^https?:\/\//i.test(target)) {
    if (!/^https?:\/\//i.test(target))
      return { ok: false, error: "unsupported url" };
    return openContentViewDialog({
      parent,
      url: target,
      title: target,
    });
  }

  if (kind === "mailto" || /^mailto:/i.test(target)) {
    if (/^mailto:/i.test(target)) shell.openExternal(target);
    return { ok: true, external: true };
  }

  if (/^file:/i.test(target)) {
    try {
      let s = target.replace(/^file:\/\//i, "");
      if (/^\/[A-Za-z]:/.test(s)) s = s.slice(1);
      target = decodeURIComponent(s);
    } catch {
      return { ok: false, error: "bad file url" };
    }
  }

  let st;
  try {
    st = fs.statSync(target);
  } catch (err) {
    return { ok: false, error: (err && err.message) || "not found" };
  }

  if (st.isDirectory()) {
    const err = await shell.openPath(target);
    return err ? { ok: false, error: err } : { ok: true, external: true };
  }

  const ext = path.extname(target).toLowerCase();
  if (CONTENT_VIEW_EXTERNAL_EXT.has(ext)) {
    const err = await shell.openPath(target);
    return err ? { ok: false, error: err } : { ok: true, external: true };
  }

  /* YAML：交给渲染进程内嵌阅读器（MTNode 主题大窗），不走 file:// 裸开 */
  if (ext === ".yaml" || ext === ".yml") {
    try {
      if (parent && !parent.isDestroyed()) {
        parent.webContents.send("yaml-viewer:open", {
          path: path.resolve(target),
        });
        return { ok: true, yamlViewer: true };
      }
    } catch {}
  }

  /* Markdown：交给渲染进程内嵌阅读器（查看 / 编辑 / 保存），不走 file:// 裸开；
     没有后缀的文件同样走这里（与渲染层 isMdFilePath 同口径：这类文件没有别的阅读器可去） */
  if (ext === ".md" || ext === ".markdown" || ext === ".mdown" || ext === "") {
    try {
      if (parent && !parent.isDestroyed()) {
        parent.webContents.send("md-viewer:open", {
          path: path.resolve(target),
        });
        return { ok: true, mdViewer: true };
      }
    } catch {}
  }

  return openContentViewDialog({
    parent,
    url: pathToFileURL(path.resolve(target)).href,
    title: path.basename(target),
  });
});
ipcMain.handle("clipboard:readText", () => clipboard.readText());

/* ---------------- 画布导出/导入（.mtnodes 二进制包） ----------------
   .mtnodes 容器 = 7 字节魔数 "MTNODES" + 1 字节版本 + 4 字节清单长度 +
   gzip(清单 JSON) + 4 字节资产数 + 逐资产 [4 字节名长 + 名 + 4 字节数据长 + 数据]。
   清单 JSON = { format, version, app, exportedAt, workflowName, workflow, assets }；
   workflow 内所有指向应用数据目录的资产绝对路径被替换为 "@asset/<i>" 占位，
   导入时按 assets 顺序写回并重映射为新工作流下的绝对路径。 */

const MTNODES_MAGIC = "MTNODES";
const MTNODES_VERSION = 1;

/* 深拷贝遍历所有字符串值：fn 返回替换后的字符串（未变化原样返回） */
function mapStrings(v, fn) {
  if (typeof v === "string") return fn(v);
  if (Array.isArray(v)) return v.map((x) => mapStrings(x, fn));
  if (v && typeof v === "object") {
    const out = {};
    for (const k of Object.keys(v)) out[k] = mapStrings(v[k], fn);
    return out;
  }
  return v;
}

/* 只读遍历所有字符串值 */
function walkStrings(v, fn) {
  if (typeof v === "string") {
    fn(v);
    return;
  }
  if (Array.isArray(v)) {
    for (const x of v) walkStrings(x, fn);
    return;
  }
  if (v && typeof v === "object") {
    for (const k of Object.keys(v)) walkStrings(v[k], fn);
  }
}

/* 是否可打包的资产：应用数据目录下真实存在的文件（不打包用户自选的外部输出路径） */
function isBundlablePath(p) {
  if (typeof p !== "string" || !p || !path.isAbsolute(p)) return false;
  try {
    const st = fs.statSync(p);
    if (!st.isFile()) return false;
  } catch {
    return false;
  }
  const rel = path.relative(DATA(), p);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

/* 收集工作流中引用的全部资产绝对路径（去重、保序） */
function collectAssetPaths(wf) {
  const seen = new Set();
  const paths = [];
  walkStrings(wf, (s) => {
    if (seen.has(s) || !isBundlablePath(s)) return;
    seen.add(s);
    paths.push(s);
  });
  return paths;
}

function sanitizeBase(name) {
  const s = String(name || "asset").replace(/[^\w.-]/g, "_");
  return s || "asset";
}

/* 用户可见的默认文件名（导出画布）：与画布名保持一致，中文 / emoji / 西里尔等一律原样保留
   —— 不能用 sanitizeBase（它按 ASCII 白名单洗，中文会被逐个换成 "_"，画布名「我的画布」
   就变成了「____」）。这里只按 Windows / macOS / Linux 共同的文件名禁区处理：
   路径分隔符与 *?"<>| 换成 "_"、去掉控制字符、去掉结尾的点与空格、避开 Windows 设备名，
   超长按字符截断（不是字节，避免切坏中文）。 */
function fileNameBase(name, fallback) {
  const fb = fallback || "workflow";
  let s = String(name == null ? "" : name).normalize("NFC");
  s = s.replace(/\.mtnodes$/i, ""); /* 画布名本身带扩展名时不重复追加 */
  s = s
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/g, "");
  if (!s) s = fb;
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(s)) s += "_";
  if (s.length > 120) s = s.slice(0, 120).replace(/[. ]+$/g, "");
  return s || fb;
}

function packMtNodes(wf) {
  const clone = JSON.parse(JSON.stringify(wf || {}));
  const paths = collectAssetPaths(clone);
  const map = new Map();
  const files = [];
  paths.forEach((p, i) => {
    const key = "@asset/" + i;
    map.set(p, key);
    files.push({ name: path.basename(p), rel: path.relative(DATA(), p), bytes: fs.readFileSync(p) });
  });
  const workflow = mapStrings(clone, (s) => map.get(s) || s);
  const manifest = {
    format: "mtnodes",
    version: MTNODES_VERSION,
    app: "MTNode",
    exportedAt: new Date().toISOString(),
    workflowName: workflow.name || "",
    workflow,
    assets: files.map((f, i) => ({ key: "@asset/" + i, name: f.name, rel: f.rel })),
  };
  const manifestBuf = zlib.gzipSync(Buffer.from(JSON.stringify(manifest), "utf8"));
  const head = Buffer.alloc(4);
  head.writeUInt32LE(manifestBuf.length, 0);
  const count = Buffer.alloc(4);
  count.writeUInt32LE(files.length, 0);
  const chunks = [Buffer.from(MTNODES_MAGIC, "ascii"), Buffer.from([MTNODES_VERSION]), head, manifestBuf, count];
  for (const f of files) {
    const nameBuf = Buffer.from(f.name, "utf8");
    const nl = Buffer.alloc(4);
    nl.writeUInt32LE(nameBuf.length, 0);
    const dl = Buffer.alloc(4);
    dl.writeUInt32LE(f.bytes.length, 0);
    chunks.push(nl, nameBuf, dl, f.bytes);
  }
  return { buf: Buffer.concat(chunks), assetCount: files.length };
}

/* 导入落盘：把容器里的资产写回新工作流目录，并把 "@asset/<i>" 占位重映射为新绝对路径。
   idPrefix 缺省 "imp_"（用户导入的画布）；需要与新建画布同形（wf_<ts>）时可在 opts.id
   里直接给 id —— id 与资产目录必须**同一次**定下来：资产路径是按 id 算出来的，
   写盘后再改 id 会让路径指向一个不存在的目录。 */
function materializeImport(manifest, files, idPrefix, opts) {
  const wf = manifest.workflow || {};
  const wantId = String((opts && opts.id) || "").trim();
  const newId = wantId || (idPrefix || "imp_") + Date.now().toString(36);
  const dir = assetDir(newId);
  const used = new Set();
  const map = new Map();
  for (let i = 0; i < files.length; i++) {
    const asset = manifest.assets && manifest.assets[i];
    const key = asset && asset.key ? asset.key : "@asset/" + i;
    let name = sanitizeBase(files[i].name || ("asset" + i));
    let dest = path.join(dir, name);
    let k = 1;
    while (used.has(dest.toLowerCase())) {
      const dot = name.lastIndexOf(".");
      const base = dot > 0 ? name.slice(0, dot) : name;
      const ext = dot > 0 ? name.slice(dot) : "";
      dest = path.join(dir, base + "_" + k + ext);
      k++;
    }
    used.add(dest.toLowerCase());
    const srcExt = path.extname(dest).toLowerCase().replace(/^\./, "") || "png";
    const shrunk = shrinkImageBuffer(files[i].data, srcExt, REF_IMAGE_MAX_DIM);
    let outDest = dest;
    const wantExt = assetOutExt(srcExt, shrunk.ext);
    if (path.extname(dest).toLowerCase() !== wantExt) {
      outDest = dest.slice(0, dest.length - path.extname(dest).length) + wantExt;
      used.delete(dest.toLowerCase());
      used.add(outDest.toLowerCase());
    }
    fs.writeFileSync(outDest, shrunk.buf);
    map.set(key, outDest);
  }
  const workflow = mapStrings(wf, (s) => map.get(s) || s);
  workflow.id = newId;
  return workflow;
}

function unpackMtNodes(buf) {
  if (buf.length < 8) throw new Error(I18n.t("文件太小，不是有效的画布包"));
  const magic = buf.slice(0, 7).toString("ascii");
  if (magic !== MTNODES_MAGIC) throw new Error(I18n.t("不是有效的 .mtnodes 画布文件"));
  const version = buf[7];
  if (version !== MTNODES_VERSION) throw new Error(I18n.t("不支持的画布包版本：") + version);
  let off = 8;
  const ml = buf.readUInt32LE(off);
  off += 4;
  if (off + ml > buf.length) throw new Error(I18n.t("画布包已损坏（清单越界）"));
  const manifest = JSON.parse(zlib.gunzipSync(buf.slice(off, off + ml)).toString("utf8"));
  off += ml;
  const fc = buf.readUInt32LE(off);
  off += 4;
  const files = [];
  for (let i = 0; i < fc; i++) {
    const nl = buf.readUInt32LE(off);
    off += 4;
    const name = buf.slice(off, off + nl).toString("utf8");
    off += nl;
    const dl = buf.readUInt32LE(off);
    off += 4;
    const data = buf.slice(off, off + dl);
    off += dl;
    files.push({ name, data });
  }
  if (manifest.format !== "mtnodes") throw new Error(I18n.t("不是有效的 .mtnodes 画布文件"));
  return { manifest, files };
}

/* ── 应用版本「完全替换」的画布层（本轮需求）─────────────────────────────
   主进程侧实现，口径见 app-branch-replace.js 的文件头（用户共识）：
     · canvasInfo  = 备份前先看清「旧画布长什么样」（画布 json 与它的资产目录在哪）；
     · wipeCanvas  = 旧画布与它的资产**进本机回收站**（与 workflow:delete 同一口径，
                     不物理删）+ 清掉画布列表缓存；
     · prepareCanvas = 把对方包里的 .mtnodes 物化成 assets/<appId>/ 下的资产 + 重映射后
                     的绝对路径 + 画布元信息改写（id / appId / workspace）—— **必须在删本机
                     应用目录之前做**（资产目录此刻还在，失败也还没动本机）；
     · writeCanvas = 新画布落盘（数据目录那份是真源）+ 顺手写 <AppName>.mtnodes 镜像。
   缺 .mtnodes（或坏档）都由调用方退回 emptyCanvas，绝不因此让整次替换失败。 */

/* 画布层要用的画布 id 白名单（与 workflow:* 同一口径，见 wfIdOk） */
function replaceCanvasIdOk(id) {
  const s = String(id || "");
  return !!s && s.length <= 120 && !/[\\/:*?"<>|\u0000-\u001f]/.test(s) && s !== "." && s !== "..";
}
/* 画布列表缓存摘人（画布被换掉后，左栏列表不能还挂着旧的那一条；下次 workflow:list 重扫） */
function forgetWfListEntry(id) {
  try {
    const p = path.resolve(wfPath(String(id || "")));
    wfListMeta.delete(p);
  } catch {}
}

function replaceCanvasInfo(id) {
  const sid = String(id || "");
  if (!sid) return null;
  const file = wfPath(sid);
  let json = null;
  let nodes = 0;
  try {
    if (fs.existsSync(file)) {
      json = JSON.parse(fs.readFileSync(file, "utf8"));
      nodes = Array.isArray(json && json.nodes) ? json.nodes.length : 0;
    }
  } catch {
    json = null;
  }
  const assetsDir = assetDirPath(sid);
  return {
    id: sid,
    canvasFile: fs.existsSync(file) ? file : "",
    exists: fs.existsSync(file),
    assetsDir: fs.existsSync(assetsDir) ? assetsDir : "",
    nodes: nodes,
    name: String((json && json.name) || ""),
    appId: String((json && json.appId) || ""),
  };
}

/* 旧画布 + 它的资产 → 本机回收站（trash/<时间戳>__<id>/，与 workflow:delete 同一落点与命名）。
   画布本来就不存在 → 视为「无事可做」（noop），不是失败。 */
function replaceWipeCanvas(id) {
  const sid = String(id || "");
  if (!replaceCanvasIdOk(sid)) return { ok: false, error: I18n.t("非法工作流 id"), code: "wf_bad_id" };
  const saveRoot = path.resolve(join(DATA(), "save"));
  const assetsRoot = path.resolve(join(DATA(), "assets"));
  const srcFile = path.resolve(wfPath(sid));
  const srcAssets = path.resolve(assetDirPath(sid));
  if (!pathStrictlyUnder(saveRoot, srcFile) || !pathStrictlyUnder(assetsRoot, srcAssets)) {
    return { ok: false, error: I18n.t("删除目标不在画布数据目录内，已拒绝"), code: "wf_path_escape" };
  }
  const hadFile = fs.existsSync(srcFile);
  if (!hadFile) {
    forgetWfListEntry(sid);
    return { ok: true, id: sid, noop: true, canvasFile: "", assetsDir: "", trashPath: "" };
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const trashRoot = path.resolve(TRASH_DIR());
  const entry = path.resolve(join(trashRoot, stamp + "__" + sid));
  if (!pathStrictlyUnder(trashRoot, entry)) {
    return { ok: false, error: I18n.t("回收站目标路径越界，已拒绝"), code: "wf_path_escape" };
  }
  try {
    fs.mkdirSync(entry, { recursive: true });
  } catch (err) {
    return {
      ok: false,
      error: I18n.t("无法创建回收站目录，画布未删除：") + ((err && err.message) || String(err)),
      code: "wf_trash_failed",
    };
  }
  /* 先搬资产、再搬画布 json：任一步失败都把资产放回去，绝不留下半份画布 */
  let hadAssets = false;
  let assetsDest = null;
  try {
    hadAssets = fs.statSync(srcAssets).isDirectory();
  } catch {}
  if (hadAssets) {
    const r = trashMove(srcAssets, join(entry, "assets"));
    if (!r.ok) return { ok: false, error: r.error, code: r.code || "wf_move_failed", trashPath: entry };
    assetsDest = r.dest;
  }
  const rJson = trashMove(srcFile, join(entry, sid + ".json"));
  if (!rJson.ok) {
    if (assetsDest) {
      try {
        fs.mkdirSync(path.dirname(srcAssets), { recursive: true });
        fs.renameSync(assetsDest, srcAssets);
      } catch {}
    }
    return { ok: false, error: rJson.error, code: rJson.code || "wf_move_failed", trashPath: entry };
  }
  forgetWfListEntry(sid);
  return {
    ok: true,
    id: sid,
    noop: false,
    canvasFile: srcFile,
    assetsDir: srcAssets,
    assets: hadAssets,
    trashPath: entry,
  };
}

/* 把对方包里的 .mtnodes 物化成这台机器上「这个应用的画布」：
     · 资产写进 assets/<appId>/、画布里的 "@asset/<i>" 占位重映射成绝对路径
       （与用户手动导入一次同一口径）；
     · 画布 id / appId = 应用 id，workspace = 应用目录（顶栏「工作目录」口径）；
     · name 只在这一版没名字时兜底（有名字就用他自己的）。
   包里有多个 .mtnodes（含应用目录里那份镜像）时**只认根目录里唯一那个**：多于一个就
   只认与包内清单 name 同名的那份，仍认不出就按「没有画布」处理（宁可让调用方建空画布，
   也不猜哪一份是他的开发画布）。 */
function replacePrepareCanvas(id, srcDir, appName) {
  const sid = String(id || "");
  if (!replaceCanvasIdOk(sid)) return { ok: false, error: I18n.t("非法工作流 id"), code: "wf_bad_id" };
  const dir = String(srcDir || "");
  if (!dir || !fs.existsSync(dir)) return { ok: false, error: I18n.t("对方那一版不在暂存目录里了"), code: "no_source" };
  let cands = [];
  try {
    cands = fs.readdirSync(dir).filter((f) => /\.mtnodes$/i.test(f));
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e), code: "read_failed" };
  }
  if (!cands.length) return { ok: false, error: "no_canvas", code: "no_canvas" };
  let pick = "";
  if (cands.length === 1) pick = cands[0];
  else {
    const want = (String(appName || "") + CANVAS_EXT).toLowerCase();
    const hit = cands.find((f) => String(f).toLowerCase() === want);
    if (!hit) {
      return { ok: false, error: I18n.t("对方包里有多份画布（认不出哪一份是他的）"), code: "canvas_ambiguous" };
    }
    pick = hit;
  }
  const abs = path.join(dir, pick);
  let unpacked = null;
  try {
    unpacked = unpackMtNodes(fs.readFileSync(abs));
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e), code: "canvas_bad" };
  }
  const manifest = unpacked.manifest || {};
  const files = unpacked.files || [];
  const before = assetDirPath(sid);
  let workflow = null;
  try {
    workflow = materializeImport(manifest, files, "", { id: sid });
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e), code: "materialize_failed" };
  }
  workflow.id = sid;
  workflow.appId = sid;
  workflow.workspace = replaceAppDirOf(sid) || "";
  if (!String(workflow.name || "").trim()) workflow.name = String(appName || sid);
  return {
    ok: true,
    workflow: workflow,
    assets: files.length,
    from: pick,
    sha256: "",
    warnings: [],
    /* 物化失败时那半个资产目录由调用方按这个路径清掉（成功时它就是要用的目录，别动） */
    assetsDir: before,
  };
}

/* 新画布的兜底形态：与「新建应用 / 二次开发」同一口径（appCanvasWf 的字段），
   只是**不复用渲染层那个构造函数**（它在渲染层）—— 字段一字不差地在这儿再写一遍，
   改字段时两处要一起改（app-app-flow.js 的 appCanvasWf）。 */
function replaceEmptyCanvas(id, appName) {
  const sid = String(id || "");
  const ws = replaceAppDirOf(sid) || "";
  return {
    id: sid,
    name: String(appName || sid),
    appId: sid,
    workspace: ws,
    nodes: [],
    wires: [],
    groups: [],
    marks: [],
  };
}
/* 应用目录（项目根下那一个）：画布 workspace 就取它 */
function replaceAppDirOf(id) {
  try {
    const root = String((rootPath("dev") || {}).root || "");
    return String(appDirOf(root, String(id || "")) || "");
  } catch {
    return "";
  }
}
/* 新画布落盘 + <AppName>.mtnodes 镜像（镜像走「脏标记 + 空闲/退出刷」，best-effort）。
   落盘本身已改异步（进队列），所以这里也返回 Promise —— 调用方（分支替换）是 async 的，
   await 之后拿到的仍是 { ok, path, error } 那份回执。 */
async function replaceWriteCanvas(id, wf) {
  const sid = String(id || "");
  if (!replaceCanvasIdOk(sid)) return { ok: false, error: I18n.t("非法工作流 id"), code: "wf_bad_id" };
  if (!wf || typeof wf !== "object") return { ok: false, error: I18n.t("画布内容为空"), code: "bad_canvas" };
  const obj = JSON.parse(JSON.stringify(wf));
  obj.id = sid;
  obj.appId = sid;
  try {
    const r = await writeWorkflowJson(wfPath(sid), obj);
    forgetWfListEntry(sid);
    return { ok: !(r && r.ok === false), path: wfPath(sid), error: (r && r.error) || "" };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e), code: "canvas_save_failed" };
  }
}
const CANVAS_EXT = ".mtnodes";

/* 模板上传：去掉本机工作目录，避免把路径泄漏给下载方 */
/* 模板上传：去掉本机工作目录，避免把路径泄漏给下载方 */
function stripWorkspacesFromWf(wf) {
  if (!wf || typeof wf !== "object") return wf;
  if (typeof wf.workspace === "string") wf.workspace = "";
  for (const n of wf.nodes || []) {
    if (!n || typeof n !== "object") continue;
    if (typeof n.workspace === "string") n.workspace = "";
    if (typeof n.agentWorkspace === "string") n.agentWorkspace = "";
  }
  return wf;
}

function stripWorkspaceFromMtNodesBuf(buf) {
  const { manifest, files } = unpackMtNodes(buf);
  stripWorkspacesFromWf(manifest.workflow);
  const workflow = manifest.workflow || {};
  const assets = [];
  for (let i = 0; i < files.length; i++) {
    const a = (manifest.assets && manifest.assets[i]) || {};
    assets.push({
      key: a.key || "@asset/" + i,
      name: a.name || files[i].name || "asset" + i,
      rel: a.rel || "",
    });
  }
  const outManifest = {
    format: "mtnodes",
    version: MTNODES_VERSION,
    app: "MTNode",
    exportedAt: new Date().toISOString(),
    workflowName: workflow.name || "",
    workflow,
    assets,
  };
  const manifestBuf = zlib.gzipSync(
    Buffer.from(JSON.stringify(outManifest), "utf8"),
  );
  const head = Buffer.alloc(4);
  head.writeUInt32LE(manifestBuf.length, 0);
  const count = Buffer.alloc(4);
  count.writeUInt32LE(files.length, 0);
  const chunks = [
    Buffer.from(MTNODES_MAGIC, "ascii"),
    Buffer.from([MTNODES_VERSION]),
    head,
    manifestBuf,
    count,
  ];
  for (const f of files) {
    const nameBuf = Buffer.from(f.name || "asset", "utf8");
    const nl = Buffer.alloc(4);
    nl.writeUInt32LE(nameBuf.length, 0);
    const dl = Buffer.alloc(4);
    dl.writeUInt32LE(f.data.length, 0);
    chunks.push(nl, nameBuf, dl, f.data);
  }
  return { buf: Buffer.concat(chunks), assetCount: files.length };
}

ipcMain.handle("mtnodes:stripWorkspaceBase64", (e, base64) => {
  try {
    const raw = Buffer.from(String(base64 || ""), "base64");
    const { buf, assetCount } = stripWorkspaceFromMtNodesBuf(raw);
    return {
      ok: true,
      base64: buf.toString("base64"),
      bytes: buf.length,
      assetCount,
    };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

ipcMain.handle("mtnodes:export", async (e, wf) => {
  try {
    const { buf } = packMtNodes(wf);
    /* 默认文件名 = 画布名（中文原样）；放绝对路径（用户「文档」目录），
       只给裸文件名时对话框会落到应用目录，违背「数据不落应用文件夹」。 */
    const fileName = fileNameBase(wf && wf.name, "workflow") + ".mtnodes";
    let defaultPath = fileName;
    try {
      const docs = app.getPath("documents");
      if (docs && fs.existsSync(docs)) defaultPath = path.join(docs, fileName);
    } catch (_) {}
    const r = await dialog.showSaveDialog(win(), {
      title: I18n.t("导出画布"),
      defaultPath,
      filters: [{ name: I18n.t("MTNode 画布"), extensions: ["mtnodes"] }],
    });
    if (r.canceled || !r.filePath) return { ok: false, error: I18n.t("已取消") };
    fs.writeFileSync(r.filePath, buf);
    return { ok: true, path: r.filePath, bytes: buf.length };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

ipcMain.handle("mtnodes:import", async () => {
  try {
    const r = await dialog.showOpenDialog(win(), {
      title: I18n.t("导入画布"),
      properties: ["openFile"],
      filters: [{ name: I18n.t("MTNode 画布"), extensions: ["mtnodes"] }],
    });
    if (r.canceled || !r.filePaths[0]) return { ok: false, error: I18n.t("已取消") };
    const { manifest, files } = unpackMtNodes(fs.readFileSync(r.filePaths[0]));
    return { ok: true, workflow: materializeImport(manifest, files) };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

ipcMain.handle("mtnodes:exportBase64", (e, wf) => {
  try {
    const { buf, assetCount } = packMtNodes(wf);
    return { ok: true, base64: buf.toString("base64"), bytes: buf.length, assets: assetCount };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

ipcMain.handle("mtnodes:importBase64", (e, base64) => {
  try {
    if (typeof base64 !== "string" || !base64.trim()) return { ok: false, error: I18n.t("Base64 内容为空") };
    const buf = Buffer.from(base64.trim(), "base64");
    if (!buf.length) return { ok: false, error: I18n.t("Base64 解码失败") };
    const { manifest, files } = unpackMtNodes(buf);
    return { ok: true, workflow: materializeImport(manifest, files) };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

/* 首启不放任何示例画布：数据目录里一张画布都没有时，渲染层 ensureWorkflow 会
   按原有兜底新建一张空白「默认画布」—— 这就是新用户进来看到的起点。
   （此前的「快速开始」示例画布已下线：templates/starter-canvas.mtnodes 与首启注入
   一并移除，已有画布的用户不受影响。） */

/* 只解析清单中的工作流结构（不落盘资产），供模板商店节点预览 */
ipcMain.handle("mtnodes:peekBase64", (e, base64) => {
  try {
    if (typeof base64 !== "string" || !base64.trim()) return { ok: false, error: I18n.t("Base64 内容为空") };
    const buf = Buffer.from(base64.trim(), "base64");
    if (!buf.length) return { ok: false, error: I18n.t("Base64 解码失败") };
    const { manifest } = unpackMtNodes(buf);
    const wf = manifest && manifest.workflow;
    if (!wf || typeof wf !== "object") return { ok: false, error: I18n.t("不是有效的 .mtnodes 画布文件") };
    return {
      ok: true,
      workflow: JSON.parse(JSON.stringify(wf)),
      name: (manifest && manifest.workflowName) || (wf && wf.name) || "",
      assets: ((manifest && manifest.assets) || []).length,
    };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

ipcMain.handle("clipboard:writeText", (e, text) => {
  try {
    clipboard.writeText(String(text || ""));
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

/* ---------------- 团队事实库：插图与无引用图片回收 ----------------
   事实库正文是磁盘上的 Markdown，插图复制进它的 assets 目录、正文用相对路径引用。
   fact:saveImage 支持「本机文件路径」或「base64（剪贴板 / 截图）」，文件名做安全化 + 唯一化；
   被写过的目录登记进白名单（持久化到 userData），fact:deleteImages 只删白名单目录内的文件，
   渲染层即使传入任意路径也删不掉目录外的东西（防越权）。 */
/* 应用目录（asar 根 + 安装目录）：事实库**绝不允许**落在这里 —— 升级 / 卸载会带走或覆盖。
   app.getAppPath() = 打包态的 resources/app.asar（开发态 = 项目根）；
   path.dirname(app.getPath("exe")) = 安装目录（NSIS 卸载会清空）。两者都交给渲染层做同口径守卫。 */
const APP_DIRS = (() => {
  const out = [];
  const push = (p) => {
    try {
      const a = path.resolve(String(p || ""));
      if (a && !out.includes(a)) out.push(a);
    } catch {}
  };
  try { push(app.getAppPath()); } catch {}
  try { push(path.dirname(app.getPath("exe"))); } catch {}
  return out;
})();
/* 目标路径是否位于应用目录内（本目录或它的子路径）；Windows 大小写不敏感。 */
function isInsideAppDir(p) {
  const target = path.resolve(String(p || ""));
  if (!target) return false;
  const cmp = process.platform === "win32" ? (s) => s.toLowerCase() : (s) => s;
  const t = cmp(target);
  return APP_DIRS.some((d) => {
    const base = cmp(d);
    return !!base && (t === base || t.startsWith(base + path.sep));
  });
}

/* ---------------- 应用目录零数据：启动体检（只读） ----------------
   「任何数据都不允许保存在应用文件夹」。启动时体检一次：数据目录、事实库、
   save / save-backups、日志、素材库等解析结果若**等于或位于** app.getAppPath()
   （打包后 = resources/app.asar，开发态 = 项目根）或 exe 同目录之下，就记日志并
   弹窗报警 —— 绝不静默写入，也绝不自动搬迁（数据搬家必须由用户显式执行）。 */
function appDirDataCandidates() {
  const out = [];
  const add = (label, p) => {
    const s = String(p || "").trim();
    if (s && path.isAbsolute(s)) out.push({ label: label, path: path.resolve(s) });
  };
  let dataRoot = "";
  try { dataRoot = DATA(); } catch {}
  if (dataRoot) {
    add("数据目录", dataRoot);
    const subs = [
      ["工作流存档 save", "save"],
      ["画布备份 save-backups", "save-backups"],
      ["画布图像/媒体资产 assets", "assets"],
      ["日志 logs", "logs"],
      ["崩溃报告 logs/crash-reports", path.join("logs", "crash-reports")],
      ["回收站 trash", "trash"],
      ["讨论区缓存 forum", "forum"],
      ["工坊缓存 store-cache", "store-cache"],
      ["工作流 workflows", "workflows"],
      ["dsh 工作区 dsh-workspace", "dsh-workspace"],
      ["运行日志 dsh.log", "dsh.log"],
      ["错误日志 error.log", "error.log"],
    ];
    for (const [label, sub] of subs) add(label, path.join(dataRoot, sub));
  }
  let cfg = {};
  try { cfg = readJson(path.join(dataRoot || "", "config.json"), {}) || {}; } catch {}
  /* 素材库：config.assetRoot，未配置时回落数据目录下 asset-lib */
  try {
    const ar = typeof cfg.assetRoot === "string" ? cfg.assetRoot.trim() : "";
    add("素材库", ar || (dataRoot ? path.join(dataRoot, "asset-lib") : ""));
  } catch {}
  /* 团队事实库：每画布的 fact.dir / fact.assetsDir */
  try {
    const cans = cfg.team && Array.isArray(cfg.team.canvases) ? cfg.team.canvases : [];
    for (const c of cans) {
      const f = (c && c.fact) || {};
      const id = (c && c.id) || "?";
      add("团队事实库(" + id + ")", f.dir);
      add("团队事实库插图(" + id + ")", f.assetsDir);
    }
  } catch {}
  return out;
}

function auditAppDirData() {
  const hits = appDirDataCandidates().filter((x) => isInsideAppDir(x.path));
  if (!app.isPackaged) {
    console.log(
      "[appdir-audit] 开发态体检：数据目录 " + DATA() + "，" +
        (hits.length
          ? "发现 " + hits.length + " 处数据落在应用目录内（见下方告警）"
          : "未发现数据落在应用目录内"),
    );
  }
  if (!hits.length) return;
  console.warn("[appdir-audit] 检测到 " + hits.length + " 处数据位于应用目录内：");
  for (const h of hits) console.warn("[appdir-audit]   " + h.label + " → " + h.path);
  /* 记日志：仅当数据目录本身不在应用目录内才写，避免体检自己又往应用目录写数据 */
  try {
    if (!isInsideAppDir(DATA())) {
      const d = path.join(DATA(), "logs");
      fs.mkdirSync(d, { recursive: true });
      fs.appendFileSync(
        path.join(d, "error.log"),
        "[" + new Date().toISOString() + "] [appdir-audit] " +
          hits.map((h) => h.label + "=" + h.path).join(" | ") + "\n",
      );
    }
  } catch {}
  /* 启动**不再弹窗**（用户口径：数据落在应用目录内这件事不要再拦在开机路径上）。
     结论没丢：① 上面已 console.warn 逐条打印；② 数据目录不在应用目录内时写进 logs/error.log；
     ③ 渲染层顶栏那条红色警示按需调 ipc "app:dataAudit"（每次调用都重新体检）拿同一份清单。
     别把 showMessageBox 加回来 —— 它会让每次启动都卡一个模态框。 */
}

/* 只读查询：当前有哪些用户数据落在应用文件夹内（给顶栏那条红色警示用）。
   与 auditAppDirData **同一份候选清单与同一个 isInsideAppDir 判据**，但**不弹窗、不写日志** ——
   启动那次体检已经负责报警与 error.log，这里只是把同一结论按需回给渲染层，可反复调用。 */
ipcMain.handle("app:dataAudit", () => {
  try {
    const all = appDirDataCandidates();
    const hits = all
      .filter((x) => isInsideAppDir(x.path))
      .map((x) => ({ label: x.label, path: x.path }));
    return { ok: true, hits: hits, checked: all.length };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

const FACT_DIRS_FILE = path.join(APP_DATA_ROOT, "fact-asset-dirs.json");
function factLoadAssetDirs() {
  try {
    const j = JSON.parse(fs.readFileSync(FACT_DIRS_FILE, "utf8"));
    return new Set(
      (Array.isArray(j) ? j : [])
        .map((x) => String(x || "").trim())
        .filter((x) => x && path.isAbsolute(x))
        .map((x) => path.resolve(x)),
    );
  } catch {
    return new Set();
  }
}
const FACT_ASSET_DIRS = factLoadAssetDirs();
function factRememberDir(dir) {
  const d = path.resolve(dir);
  if (FACT_ASSET_DIRS.has(d)) return;
  FACT_ASSET_DIRS.add(d);
  try {
    writeJson(FACT_DIRS_FILE, Array.from(FACT_ASSET_DIRS));
  } catch {}
}
/* base64 可能带 data URL 前缀（data:image/png;base64,...），统一剥掉。 */
function factStripDataUrl(s) {
  const t = String(s || "");
  const i = t.indexOf("base64,");
  return i >= 0 ? t.slice(i + 7) : t;
}
function factExtOf(o, srcPath) {
  let ext = String((o && o.ext) || "").trim().toLowerCase();
  if (ext && ext[0] !== ".") ext = "." + ext;
  if (!/^\.[a-z0-9]{1,5}$/.test(ext)) ext = "";
  if (!ext) {
    const m = /^data:image\/([a-z0-9.+-]+)/i.exec(String((o && o.base64) || ""));
    if (m) ext = "." + m[1].toLowerCase().replace(/^jpeg$/, "jpg");
  }
  if (!ext && srcPath) ext = path.extname(String(srcPath)).toLowerCase();
  if (!/^\.[a-z0-9]{1,5}$/.test(ext)) ext = ".png";
  return ext;
}
function factSafeBase(name) {
  const s = path
    .basename(String(name || ""))
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
    .replace(/[.\s]+$/, "")
    .trim();
  return s || "image";
}
function factUniquePath(dir, base, ext) {
  let p = path.join(dir, base + ext);
  let i = 1;
  while (fs.existsSync(p) && i <= 9999) {
    p = path.join(dir, base + "-" + i + ext);
    i += 1;
  }
  if (fs.existsSync(p))
    p = path.join(dir, base + "-" + Date.now().toString(36) + ext);
  return p;
}

/* 剪贴板 / 截图取图 → PNG base64（渲染层再决定落盘位置）。 */
ipcMain.handle("clipboard:readImage", () => {
  try {
    const img = clipboard.readImage();
    if (!img || img.isEmpty()) return { ok: false, empty: true };
    const size = img.getSize();
    return {
      ok: true,
      base64: img.toPNG().toString("base64"),
      width: (size && size.width) || 0,
      height: (size && size.height) || 0,
    };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

/* 剪贴板里的「图像」两态一次读完（画布 Ctrl+V 询问窗取材口）：
     · files  = 被复制的图片文件（资源管理器 Ctrl+C 一个 / 多个 png）—— 有本机路径，
                走 asset:copy(native) 原样收进画布资产，节点标题可用原文件名；
     · bitmap = 位图截图（Win+Shift+S / 截屏工具）—— 只有内存 PNG base64，**本 IPC 绝不落盘**，
                渲染层只拿它做询问窗里的预览，用户点「创建」后才由 asset:writeBase64(native) 落盘。
   两态可以并存（剪贴板工具各写各的格式时），渲染层一次问清「用哪种」。 */
ipcMain.handle("clipboard:readImages", () => {
  const out = { ok: true, files: [], bitmap: null };
  /* ① 被复制的图片文件：CF_HDROP 在 Electron 里以 FileNameW / FileName 暴露，
        个别来源（PowerShell Set-Clipboard 等）只给 text/uri-list —— 都读一遍，
        切分 / 过滤 / 去重交给纯函数模块（读不到的格式返回空串，不抛错）。 */
  let rawList = "";
  try {
    const read = (fmt) => {
      try {
        return String(clipboard.read(fmt) || "");
      } catch (_) {
        return "";
      }
    };
    rawList += "\u0000" + read("FileNameW");
    rawList += "\u0000" + read("FileName");
    rawList += "\u0000" + read("text/uri-list");
    /* FileNameW 的 read() 形态是「原始 UTF-16 字节逐字节当字符」（探针实测：'C\0:\0\\0U\0…'，
       直接当路径用会得到一串单字符段），**可用的 Unicode 路径只能从 readBuffer 按 ucs2 解**。
       这里无条件补上：中文 / 空格路径下 ANSI 那份会变成乱码，全靠这一条兜住；
       乱码与重份由扩展名过滤 + 去重 + 下面的存在性校验一起把关，不会误收。 */
    try {
      const buf = clipboard.readBuffer("FileNameW");
      if (buf && buf.length) rawList += "\u0000" + buf.toString("ucs2");
    } catch (_) {}
  } catch (_) {}
  for (const p of clipImages.clipParseFileList(rawList)) {
    try {
      const st = fs.statSync(p);
      if (!st.isFile()) continue;
      out.files.push({ path: p, name: path.basename(p), size: st.size });
    } catch (_) {}
  }
  /* ② 位图截图：只有 base64 + 像素尺寸（bytes 给渲染层判 32MB 提醒线，不必自己换算） */
  try {
    const img = clipboard.readImage();
    if (img && !img.isEmpty()) {
      const size = img.getSize() || {};
      const buf = img.toPNG();
      out.bitmap = {
        base64: buf.toString("base64"),
        bytes: buf.length,
        width: size.width || 0,
        height: size.height || 0,
      };
    }
  } catch (_) {}
  return out;
});

ipcMain.handle("fact:saveImage", (e, opts) => {
  try {
    const o = opts && typeof opts === "object" ? opts : {};
    const dirRaw = String(o.dir || "").trim();
    if (!dirRaw || !path.isAbsolute(dirRaw))
      return { ok: false, error: I18n.t("未选择") };
    const dir = path.resolve(dirRaw);
    if (dir === path.parse(dir).root) return { ok: false, error: I18n.t("非法路径") };
    const srcPath = String(o.srcPath || "").trim();
    if (!srcPath && !String(o.base64 || "").trim())
      return { ok: false, error: I18n.t("未选择") };
    mk(dir);
    const dest = factUniquePath(dir, factSafeBase(o.name || "image"), factExtOf(o, srcPath));
    if (srcPath) fs.copyFileSync(srcPath, dest);
    else fs.writeFileSync(dest, Buffer.from(factStripDataUrl(o.base64), "base64"));
    factRememberDir(dir);
    return { ok: true, path: dest, name: path.basename(dest), dir };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

/* 只删白名单（事实库 assets）目录内的文件；目录外的路径一律 skipped，不落手。 */
ipcMain.handle("fact:deleteImages", (e, opts) => {
  const list = Array.isArray(opts && opts.paths) ? opts.paths : [];
  const removed = [];
  const skipped = [];
  const failed = [];
  for (const raw of list) {
    try {
      const s = String(raw || "").trim();
      if (!s) continue;
      const abs = path.resolve(s);
      if (!FACT_ASSET_DIRS.has(path.dirname(abs))) {
        skipped.push(abs);
        continue;
      }
      if (fs.existsSync(abs) && fs.statSync(abs).isFile()) fs.unlinkSync(abs);
      removed.push(abs);
    } catch {
      failed.push(String(raw || ""));
    }
  }
  return { ok: true, removed, skipped, failed };
});

/* 事实库重命名 / 删除：**按单篇文档**作用（<doc>.md 正文 + <doc>.review.json sidecar），
   同一库目录内的其它文档与共享 assets/ 不受影响。路径守卫与 fact:deleteImages 同源：
   只认绝对路径、非磁盘根，且目录必须长得像事实库（名为「团队事实库」或已登记进
   FACT_ASSET_DIRS），**且不在应用目录内**，防越权动任意文件、也防库落在会被升级覆盖的地方。
   注：旧口径里的 `facts/<id>/`（应用数据目录回退）已取消，不再算合法库目录。 */
function factLibDirGuard(dirRaw) {
  const dir = path.resolve(String(dirRaw || "").trim());
  if (!dir || dir === path.parse(dir).root) return "";
  if (!path.isAbsolute(dir)) return "";
  if (isInsideAppDir(dir)) return "";
  const base = path.basename(dir);
  if (
    base === "团队事实库" ||
    FACT_ASSET_DIRS.has(dir) ||
    FACT_ASSET_DIRS.has(path.join(dir, "assets"))
  )
    return dir;
  return "";
}
function factLibDirOf(file) {
  const f = path.resolve(String(file || "").trim());
  if (!f || f === path.parse(f).root) return "";
  if (path.extname(f).toLowerCase() !== ".md") return "";
  return factLibDirGuard(path.dirname(f));
}

/* 重命名单篇文档：只改这一篇的 <doc>.md 与 <doc>.review.json，库内其它文档与 assets/ 不动。 */
ipcMain.handle("fact:renameLibrary", (e, opts) => {
  try {
    const o = opts && typeof opts === "object" ? opts : {};
    const dir = factLibDirOf(o.file);
    if (!dir) return { ok: false, error: I18n.t("非法路径") };
    const name = factSafeBase(o.name || "");
    if (!name) return { ok: false, error: I18n.t("未选择") };
    const oldFile = path.resolve(String(o.file));
    const newFile = path.join(dir, name + ".md");
    const oldBase = path.basename(oldFile, path.extname(oldFile));
    const oldRv = path.join(dir, oldBase + ".review.json");
    const newRv = path.join(dir, name + ".review.json");
    const key = (p) => (process.platform === "win32" ? p.toLowerCase() : p);
    /* 目标名与源文件不同时，先确认没被库内其它文档占用（md 或 sidecar 都算），
       绝不覆盖别的文档；仅改大小写视为同一文件，照常执行。 */
    if (key(newFile) !== key(oldFile)) {
      if (fs.existsSync(newFile) || fs.existsSync(newRv))
        return { ok: false, error: I18n.t("同名文件已存在") };
    }
    if (newFile !== oldFile) fs.renameSync(oldFile, newFile);
    if (key(oldRv) !== key(newRv) && fs.existsSync(oldRv)) fs.renameSync(oldRv, newRv);
    return { ok: true, file: newFile, name };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

/* 删单篇文档 / 整库：**一律进系统回收站（shell.trashItem），不做物理删除**
   （用户可在资源管理器里还原；不支持回收站的位置直接报错，绝不静默硬删）。
   两种入参形态：
     · { file }  —— 删这一篇的 md + sidecar；库内还有别的文档时只搬这两件，
        删完就空了则把整个库目录（含共享 assets/）一起搬进回收站；
     · { dir }   —— 删整库：整个「团队事实库」目录搬进回收站。
   路径守卫见 factLibDirGuard / factLibDirOf（防越权动应用目录以外的任意文件）。 */
ipcMain.handle("fact:removeLibrary", async (e, opts) => {
  try {
    const o = opts && typeof opts === "object" ? opts : {};
    /* —— 整库删除 —— */
    if (o.dir) {
      const dir = factLibDirGuard(o.dir);
      if (!dir) return { ok: false, error: I18n.t("非法路径") };
      if (!fs.existsSync(dir)) return { ok: true, removed: [] };
      await shell.trashItem(dir);
      return { ok: true, removed: [dir] };
    }
    const dir = factLibDirOf(o.file);
    if (!dir) return { ok: false, error: I18n.t("非法路径") };
    const file = path.resolve(String(o.file));
    const rv = path.join(dir, path.basename(file, path.extname(file)) + ".review.json");
    /* 库内还有别的文档（.md / .review.json）→ 只搬这一篇，共享 assets/ 与其它文档原样保留。 */
    let others = [];
    try {
      others = fs.readdirSync(dir).filter((n) => {
        const low = String(n).toLowerCase();
        if (!(low.endsWith(".md") || low.endsWith(".review.json"))) return false;
        const abs = path.join(dir, n);
        return abs !== file && abs !== rv;
      });
    } catch {
      others = [];
    }
    const targets = [];
    if (!others.length) {
      /* 最后一篇：整库（正文 / 批注 / assets）一起进回收站。 */
      if (fs.existsSync(dir)) targets.push(dir);
    } else {
      if (fs.existsSync(file)) targets.push(file);
      if (fs.existsSync(rv)) targets.push(rv);
    }
    const removed = [];
    for (const t of targets) {
      await shell.trashItem(t);
      removed.push(t);
    }
    return { ok: true, removed };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

/* 整库搬迁（历史错位修复）：把整个「团队事实库」目录从 from 搬到 to —— 用于把旧版跟着
   开发画布项目根、误建在应用文件夹里的库迁回画布文件夹（渲染层 relocateLibrary 发起，用户已确认）。
   守卫与建库同口径但**方向相反**：from 只认「目录名 = 团队事实库」的绝对路径（它可能正位于
   应用目录内 —— 那正是要搬出去的原因，所以这里不做应用目录拒绝）；to 必须同名、绝对、
   **不在应用目录内**、且**不存在**（不合并、不覆盖，避免误伤别的库）。
   优先 rename（原子零拷贝）；跨卷 EXDEV 退化 copy + 指纹校验通过后再删源。 */
ipcMain.handle("fact:relocateLibrary", (e, opts) => {
  try {
    const o = opts && typeof opts === "object" ? opts : {};
    const fromRaw = String(o.from || "").trim();
    const toRaw = String(o.to || "").trim();
    if (!fromRaw || !toRaw) return { ok: false, error: I18n.t("未选择") };
    if (!path.isAbsolute(fromRaw) || !path.isAbsolute(toRaw))
      return { ok: false, error: I18n.t("请选择绝对路径") };
    const from = path.resolve(fromRaw);
    const to = path.resolve(toRaw);
    if (from === path.parse(from).root || to === path.parse(to).root)
      return { ok: false, error: I18n.t("非法路径") };
    if (path.basename(from) !== "团队事实库" || path.basename(to) !== "团队事实库")
      return { ok: false, error: I18n.t("非法路径") };
    if (!fs.existsSync(from) || !fs.statSync(from).isDirectory())
      return { ok: false, error: I18n.t("路径不存在") };
    if (isInsideAppDir(to))
      return { ok: false, error: I18n.t("事实库目录不能落在应用目录内") };
    if (from === to) return { ok: true, moved: false };
    if (fs.existsSync(to)) return { ok: false, error: I18n.t("同名文件已存在") };
    mk(path.dirname(to));
    try {
      fs.renameSync(from, to);
    } catch (err) {
      if (!err || err.code !== "EXDEV")
        return { ok: false, error: String((err && err.message) || err) };
      const before = diskFootprint(from);
      fs.cpSync(from, to, { recursive: true, dereference: true });
      const after = diskFootprint(to);
      if (before.files !== after.files || before.bytes !== after.bytes)
        return { ok: false, copied: true, error: I18n.t("复制校验不一致，事实库未迁移") };
      try {
        fs.rmSync(from, { recursive: true, force: true });
      } catch (err2) {
        return {
          ok: true,
          moved: true,
          sourceKept: true,
          error: String((err2 && err2.message) || err2),
        };
      }
    }
    /* 新库的 assets 目录进白名单：迁完即可继续插图 / 跑孤立图片回收。 */
    try {
      factRememberDir(path.join(to, "assets"));
    } catch {}
    return { ok: true, moved: true, from, to };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

/* 在线浏览:主进程代取远程内容(无 CORS/CSP 限制;渲染层 connect-src 保持 'self') */
ipcMain.handle("net:fetch", async (e, url) => {
  if (typeof url !== "string" || !/^https?:\/\//.test(url)) {
    return { ok: false, error: I18n.t("非法 URL") };
  }
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": "MTNodeAIO/1.1" },
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) return { ok: false, error: "HTTP " + res.status };
    return { ok: true, text: await res.text() };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

/* 模板商店 SaaS（经本机 nginx /mtnode/store-api 反代到 127.0.0.1:8787） */
const STORE_BASE =
  process.env.MTNODE_STORE_URL || "https://www.mt-agent.com/mtnode/store-api";

/* 账户凭据本机存储：safeStorage 加密后原子写入 %APPDATA%\pipeline-console，
   不可用时降级明文并告警；token 只留主进程，绝不回传渲染层。 */
const { createAuthStore } = require("./auth-store.js");
const authStore = createAuthStore({
  dataDir: APP_DATA_ROOT,
  safeStorage,
  onWarn: (msg) => errLog("[auth] " + msg),
});

/* 可灵 AI 官方远程 MCP 客户端（OAuth 2.1 + AES-256-GCM 凭据加密存于 APP_DATA_ROOT） */
const klingMcp = klingMcpMod.createKlingMcpClient({
  dataDir: () => APP_DATA_ROOT,
  openExternal: (u) => shell.openExternal(u),
  onWarn: (msg) => errLog("[kling-mcp] " + msg),
});

function notifyAuthChanged() {
  const st = authStore.state();
  for (const w of BrowserWindow.getAllWindows()) {
    try {
      if (!w.isDestroyed()) w.webContents.send("auth:changed", st);
    } catch {}
  }
}

/* 一次性迁移：旧版把商店 / 论坛会话存在 config.json 的 storeAuth 里（含明文 token），
   现在统一由 auth-store 保管。首次读到旧值即迁入并清空旧字段，避免两份 token 打架。 */
function migrateLegacyStoreAuth() {
  try {
    const fp = join(DATA(), "config.json");
    const cfg = readJson(fp, {}) || {};
    const old = cfg.storeAuth;
    if (!old || !old.token) return;
    if (!authStore.load()) {
      authStore.save({
        token: String(old.token),
        user: {
          id: old.userId || (old.user && old.user.id) || "",
          username: old.username || "",
          nickname: old.nickname || old.username || "",
          likesReceived: Number(old.likesReceived || 0) || 0,
          downloadsReceived: Number(old.downloadsReceived || 0) || 0,
          isAdmin: !!old.isAdmin,
        },
      });
    }
    delete cfg.storeAuth;
    writeJson(fp, cfg);
    notifyAuthChanged();
  } catch (err) {
    errLog("[auth] storeAuth 迁移失败：" + String((err && err.message) || err));
  }
}

/* 本机设备标识（随机串，只落本机数据目录）：中转发放口用它判断「这台机器换了账号」，
   从而只在换账号时轮换中转票（见 store-saas/server.mjs 的 ensureRelayKey）。 */
let relayDeviceCache = "";
function relayDeviceId() {
  if (relayDeviceCache) return relayDeviceCache;
  try {
    const fp = join(DATA(), "relay-device.json");
    const cur = readJson(fp, {}) || {};
    let id = String(cur.id || "").trim();
    if (!id) {
      id = require("crypto").randomBytes(16).toString("hex");
      writeJson(fp, { id: id, at: Date.now() });
    }
    relayDeviceCache = id;
  } catch {
    /* 数据目录不可写也不该挡住中转请求：退化成本次进程内的临时标识 */
    if (!relayDeviceCache) relayDeviceCache = require("crypto").randomBytes(16).toString("hex");
  }
  return relayDeviceCache;
}

async function storeRequest(opts) {
  try {
    const o = opts || {};
    const p = String(o.path || "");
    if (!p.startsWith("/")) return { ok: false, error: I18n.t("非法 URL") };
    const method = String(o.method || "GET").toUpperCase();
    const headers = {
      Accept: "*/*",
      "User-Agent": "MTNodeAIO/1.1",
    };
    /* 渲染层不再接触 token：未显式传 token 时用主进程保存的会话。
       anon / noAuth：显式匿名请求，跳过本机会话 token（如微信登录 start，
       带 token 会被服务端当成「绑定」意图）。 */
    const anon = !!(o.anon || o.noAuth);
    let token = o.token ? String(o.token) : "";
    if (!token && !anon) {
      const cur = authStore.load();
      if (cur) token = cur.token;
    }
    if (token) headers.Authorization = "Bearer " + token;
    /* 本机设备标识（只发给中转发放口 /api/relay/me，不外发给别的接口）：
       服务端靠它判断「换账号」—— 一台机器换了账号才轮换中转票，
       同一账号多开客户端 / 多台设备彼此不顶掉（见 store-saas/server.mjs 的 ensureRelayKey）。
       随机串只落本机数据目录，不含任何账号信息。 */
    if (p === "/api/relay/me") headers["X-MTNode-Device"] = relayDeviceId();
    let body;
    if (o.json != null) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify(o.json);
    }
    /* 手动跟随重定向（redirect:"manual"）：API 客户端语义要求原样保留
       method / headers / body，而 undici 默认跟随会把 301/302/303 的 POST
       降级成 GET —— nginx 上线 SSL 后 http→https 301，服务端就只剩 GET
       路由缺失，返回 404 not found（短信/密码登录、auth:bind/unbind、
       论坛发帖等所有 POST 全部受影响）。 */
    let url = STORE_BASE + p;
    /* 超时默认 120s；上架应用（约 32MB base64 的 POST）这类大请求由调用方给更长的 timeoutMs
       （renderer/app-publish.js 传 600000）—— clamp 到 10s–600s，别让渲染层写个 0 就变成永不超时。
       空闲口径（本轮需求，用户报「上传中卡住」）：超时按**数据流动**重置 ——
       只要响应体还在往外吐字节就不算超时；连续 timeoutMs 没有任何新字节才自断。
       为什么改成这样：原来的 `AbortSignal.timeout(timeoutMs)` 是**整个请求**的硬上限，
       慢网下传一个几十 MB 的包很容易顶到它，客户端表现为「上传中」然后莫名失败，
       而真正的病根（服务端没回 / nginx 提前断了）被这个笼统的错误盖掉。
       现在断开一定回一条说清「等了多少毫秒没等到数据」的错误文本，界面据此复位并给重试。 */
    const timeoutMs = Math.min(600000, Math.max(10000, Number(o.timeoutMs) || 120000));
    let res;
    for (let hop = 0; hop <= 3; hop++) {
      const ctl = new AbortController();
      let idleTimer = null;
      const armIdle = () => {
        if (idleTimer) clearTimeout(idleTimer);
        idleTimer = setTimeout(() => {
          idleTimer = null;
          try {
            ctl.abort(new Error("__idle_timeout__"));
          } catch (_) {
            try { ctl.abort(); } catch (_) {}
          }
        }, timeoutMs);
      };
      armIdle();
      try {
        res = await fetch(url, {
          method,
          headers,
          body,
          redirect: "manual",
          signal: ctl.signal,
        });
      } catch (err) {
        if (idleTimer) clearTimeout(idleTimer);
        const aborted = !!(err && (err.name === "AbortError" || String(err.message || "").includes("abort")));
        if (aborted) {
          return {
            ok: false,
            code: "TIMEOUT",
            error: I18n.t("等 " ) + Math.round(timeoutMs / 1000) + I18n.t(" 秒没有任何响应（连接可能被中断）：请重试一次；仍失败请检查网络或云端服务"),
          };
        }
        return { ok: false, code: "NETWORK", error: String((err && err.message) || err) };
      }
      /* 读体期间每来一块就重置空闲计时（见上面的口径）；读完再清掉。 */
      const st = res.status;
      if (st !== 301 && st !== 302 && st !== 303 && st !== 307 && st !== 308) {
        const ctNow = String(res.headers.get("content-type") || "");
        if (ctNow.includes("application/json")) {
          let text = "";
          try {
            if (res.body && typeof res.body.getReader === "function") {
              const reader = res.body.getReader();
              const dec = new TextDecoder();
              for (;;) {
                const step = await reader.read();
                if (step.done) break;
                armIdle();
                text += dec.decode(step.value, { stream: true });
              }
              text += dec.decode();
            } else {
              text = await res.text();
            }
          } catch (err) {
            if (idleTimer) clearTimeout(idleTimer);
            const aborted = !!(err && (err.name === "AbortError" || String(err.message || "").includes("abort")));
            return {
              ok: false,
              code: aborted ? "TIMEOUT" : "NETWORK",
              error: aborted
                ? I18n.t("读回执超时（") + Math.round(timeoutMs / 1000) + I18n.t(" 秒没有数据）：请重试一次")
                : String((err && err.message) || err),
            };
          }
          if (idleTimer) clearTimeout(idleTimer);
          let data = null;
          try {
            data = text ? JSON.parse(text) : null;
          } catch (_) {
            return { ok: false, status: res.status, code: "BAD_JSON", error: I18n.t("服务端回了不是 JSON 的内容（可能是网关错误页）") + "：" + text.slice(0, 200) };
          }
          return { ok: !!res.ok && data && data.ok !== false, status: res.status, data };
        }
        const buf = Buffer.from(await res.arrayBuffer());
        if (idleTimer) clearTimeout(idleTimer);
        return {
          ok: res.ok,
          status: res.status,
          base64: buf.toString("base64"),
          contentType: ctNow,
          bytes: buf.length,
        };
      }
      if (idleTimer) clearTimeout(idleTimer);
      if (hop === 3) return { ok: false, error: I18n.t("重定向次数过多") };
      const loc = String(res.headers.get("location") || "");
      if (!loc) return { ok: false, error: "HTTP " + st };
      try {
        if (res.body) await res.body.cancel();
      } catch {}
      let next = "";
      try {
        next = new URL(loc, url).href;
      } catch {
        return { ok: false, error: I18n.t("非法 URL") };
      }
      if (!/^https?:\/\//i.test(next)) return { ok: false, error: I18n.t("非法 URL") };
      url = next;
    }
    return { ok: false, error: I18n.t("重定向次数过多") };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}

ipcMain.handle("store:request", (e, opts) => storeRequest(opts));

/* ---------------- MTNode 中转服务（账号托管 · 契约见 docs/relay-admin.md） ----------------
   客户端「设置 · 提供商」里那张「MTNode 中转服务」卡靠这里同步：
     · 拉取：主进程带着账号登录 token 打 GET /api/relay/me —— 渲染层拿不到登录 token，
       也不硬编码中转站地址（地址由服务端下发）；
     · 凭据：真票（3650 天独立票）**就落在这张卡的 apiKey 上并写进磁盘 config.json** ——
       设置卡显示完整 Key、可一键复制给 Codex 等 OpenAI 兼容客户端（Base URL = 卡上那行），
       桌宠 / 插件宿主这些独立进程读同一份配置即可用，不必各领一张票；
       RELAY_KEY_PLACEHOLDER 只作「这张卡还没拿到真票」的识别标记，**绝不下发给上游**；
     · 换票：卡上的「更换 Key」按钮走 POST /api/relay/me { rotate: true }
       （服务端按账号自然日限 5 次，见 relay:rotateKey）。
   渲染层负责把快照合进 config.providers 并持久化（renderer/app-relay.js）。 */
const RELAY_PROVIDER_SOURCE = "mtnode-relay";
const RELAY_KEY_PLACEHOLDER = "mtnode-account-token";
/* 中转 Key 续期提前量：**真源在 auth-store.js**（RELAY_KEY_MS / 6，有效期 3650 天时约 608 天，
   与 store-saas/server.mjs 的 relayKeyView.renewBeforeMs 同口径）—— 剩余不足这个窗口就重领一张。
   这里这份只作兜底：老版本 auth-store 没有 relayRenewBeforeMs() 时用它（30 天）。 */
const RELAY_RENEW_BEFORE_MS = 30 * 24 * 3600 * 1000;
/* 中转站 401 的识别标记（store-saas/relay.mjs 写在错误文案最前面）：
   客户端据此区分「中转凭据失效」与「别的服务商 Key 填错」，只对前者丢那张票。 */
const RELAY_AUTH_MARK = "MTNODE_RELAY_AUTH";

/* 快照里的模型形态（text / image）→ 服务商形态判定的覆盖表：
   渲染层 app-model-kind.js 的 modelKinds 表按「服务商 id → 模型 id → 形态」读，
   与用户在卡上手工纠正形态用的是同一张表。 */
function relayModelKindsOf(doc) {
  const out = {};
  for (const m of (doc && doc.models) || []) {
    const id = String((m && m.id) || "").trim();
    if (!id) continue;
    out[id] = m.kind === "image" ? "image" : "text";
  }
  return out;
}

/* 本机磁盘配置里那张中转卡（source=mtnode-relay）：**真票就存在它的 apiKey 上**。
   读的是当前落盘的那一份（config.json 可能几十 MB，所以只在需要时读一次，不做常驻缓存）。
   为什么凭据要落在配置卡上（本轮口径，见 docs/relay-admin.md）：
     · 「设置 · 提供商」要显示完整 Key 并给出复制按钮，用户直接拿去给 Codex 等
       OpenAI 兼容客户端用（Base URL 就是卡上那行）；
     · 桌宠 / 插件宿主是**独立进程**，各自的 auth-store 解密上下文未必可用，
       它们读同一份 config.json 就能拿到票（不再各领一张、也不再互相顶掉）；
     · 本机 safeStorage 反复解不开（现场 error.log 里成片的 decryptString 失败）时，
       配置文件里这一份是唯一能读回来的凭据。 */
function relayCardOfDisk() {
  try {
    const file = join(DATA(), "config.json");
    const st = statOf(file);
    /* (mtimeMs, size) 没变就复用上一次读到的那张卡：这条路径会在「本机凭据档解不开」
       的机器上被每个中转请求走到，而 config.json 本机 60+ MB，不能每次都整份 parse。 */
    if (
      relayCardCache &&
      st &&
      relayCardCache.mtimeMs === st.mtimeMs &&
      relayCardCache.size === st.size
    ) {
      return relayCardCache.card;
    }
    const cfg = loadConfigText(file);
    const list = (cfg && cfg.obj && cfg.obj.providers) || [];
    const card =
      list.find((p) => p && String(p.source || "") === RELAY_PROVIDER_SOURCE) || null;
    relayCardCache = { mtimeMs: st ? st.mtimeMs : 0, size: st ? st.size : 0, card };
    return card;
  } catch {
    return null;
  }
}
let relayCardCache = null; /* { mtimeMs, size, card } —— 见 relayCardOfDisk 的注释 */
/* 把中转真票写进磁盘 config.json 那张卡：只改 source=mtnode-relay 那一条的
   apiKey 与 relay（{ at, expiresAt, rotate }），别的服务商一行不碰。
   写法与 config:save 同口径：内容逐字没变就不碰磁盘；要写就先备份再原子替换。 */
function writeRelayKeyToConfig(key, expiresAt, rotate, opts) {
  const k = String(key || "").trim();
  const allowPlaceholder = !!(opts && opts.allowPlaceholder);
  /* 占位串只作「这张卡还没拿到真票」的识别标记，正常路径一律拒绝写它
     （只有 relayAuthFailed 丢废票时才显式放行，见 clearRelayCredentialEverywhere）。 */
  if (!k || (k === RELAY_KEY_PLACEHOLDER && !allowPlaceholder)) return false;
  const file = join(DATA(), "config.json");
  const got = loadConfigText(file);
  if (!got || !got.obj || !Array.isArray(got.obj.providers)) return false;
  const list = got.obj.providers;
  const i = list.findIndex((p) => p && String(p.source || "") === RELAY_PROVIDER_SOURCE);
  if (i < 0) return false;
  const card = list[i] || {};
  const prev = card.relay && typeof card.relay === "object" ? card.relay : {};
  const nextRelay = Object.assign({}, prev, {
    at: Date.now(),
    expiresAt: Number(expiresAt || 0) || 0,
  });
  if (rotate && typeof rotate === "object") {
    nextRelay.rotate = {
      day: String(rotate.day || ""),
      left: Math.max(0, Number(rotate.left) || 0),
      limit: Math.max(0, Number(rotate.limit) || 0),
      at: Date.now(),
    };
  }
  list[i] = Object.assign({}, card, { apiKey: k, relay: nextRelay });
  /* 紧凑 JSON（原为 stringify(got.obj, null, 2)）+ 与 config:save 共用同一份
     「变了才备份、原子替换」实现：中转请求路径上每次换票都会走到这里，
     缩进与重复实现都没必要（口径见 config:save 那段注释）。 */
  const text = JSON.stringify(got.obj);
  if (got.text === text) return true;
  try {
    backupConfigFile(file);
    mk(path.dirname(file));
    const tmp = file + ".tmp" + process.pid;
    fs.writeFileSync(tmp, text, "utf8");
    fs.renameSync(tmp, file);
  } catch (err) {
    errLog("[relay] 中转 Key 写进 config.json 失败：" + String((err && err.message) || err));
    return false;
  }
  rememberConfigWritten(file, got.obj, text);
  /* 顺手把「盘上那张卡」的缓存指到刚写进去的这份：紧接着的 relay:keyInfo / providerAuthKey
     就能立刻读到新票（只靠 mtime+size 判失效时，短时间连写两张同长度的票会读回旧值）。 */
  const st2 = statOf(file);
  relayCardCache = {
    mtimeMs: st2 ? st2.mtimeMs : 0,
    size: st2 ? st2.size : 0,
    card: Object.assign({}, list[i]),
  };
  return true;
}
/* 凭据落两处（权威在本机凭据档，配置文件那份是给用户看 + 给独立进程读的）：
   任何一处失败都不抛错，由调用方按返回值决定要不要提示。 */
function saveRelayKeyEverywhere(key, expiresAt, rotate) {
  let storeOk = false;
  try {
    const r = authStore.setRelayKey(key, expiresAt);
    storeOk = !!(r && r.ok);
  } catch (err) {
    errLog("[relay] 中转 Key 落本机凭据失败：" + String((err && err.message) || err));
  }
  const configOk = writeRelayKeyToConfig(key, expiresAt, rotate);
  if (!configOk) errLog("[relay] 中转 Key 没能写进 config.json（卡上会一直显示旧值）");
  return { storeOk, configOk };
}

/* 本机中转票的现状（**含明文** —— 「卡上要显示完整 Key、可复制」是本轮的口径）：
   盘上那张卡的 apiKey 优先（它就是 Codex / 桌宠读的那一份），没有才退回本机凭据档里的票。
   口径：has/fromRelayKey = 本机有没有那张独立票；due = 剩余不足续期窗口
   （窗口见 authStore.relayRenewBeforeMs，与 setRelayKey 同一份常量）。 */
function relayKeyStateNow() {
  const card = relayCardOfDisk();
  const cardKey = String((card && card.apiKey) || "").trim();
  const fromConfig = !!cardKey && cardKey !== RELAY_KEY_PLACEHOLDER;
  let cur = null;
  let writeIssue = "";
  try {
    cur = authStore.load();
    writeIssue = authStore.writeIssue ? String(authStore.writeIssue() || "") : "";
  } catch {
    cur = null;
  }
  const storeKey = String((cur && cur.relayKey) || "");
  const key = fromConfig ? cardKey : storeKey;
  const expiresAt = fromConfig
    ? Number((card.relay && card.relay.expiresAt) || 0) || 0
    : cur
      ? Number(cur.relayKeyExpiresAt || 0) || 0
      : 0;
  const renewBeforeMs =
    authStore && typeof authStore.relayRenewBeforeMs === "function"
      ? Number(authStore.relayRenewBeforeMs()) || RELAY_RENEW_BEFORE_MS
      : RELAY_RENEW_BEFORE_MS;
  const rot = (card && card.relay && card.relay.rotate) || null;
  return {
    has: !!key,
    fromRelayKey: !!storeKey,
    fromConfig: fromConfig,
    key: key,
    signedIn: !!(cur && cur.token),
    expiresAt,
    renewBeforeMs,
    due: !!(key && expiresAt > 0 && expiresAt - Date.now() <= renewBeforeMs),
    persisted: !!key && !writeIssue,
    writeIssue,
    rotate: rot
      ? {
          day: String(rot.day || ""),
          left: Math.max(0, Number(rot.left) || 0),
          limit: Math.max(0, Number(rot.limit) || 0),
        }
      : null,
  };
}

ipcMain.handle("relay:me", async () => {
  const r = await storeRequest({ path: "/api/relay/me" });
  if (!r || !r.ok) {
    return {
      ok: false,
      status: Number((r && r.status) || 0) || 0,
      code: String((r && r.code) || ""),
      error: String(
        (r && r.error) || I18n.t("中转服务暂时不可用，请稍后重试"),
      ),
    };
  }
  const doc = (r && r.data) || {};
  /* 服务端在这个入口**发/回**独立的中转 Key（3650 天票）：拿到就存进本机凭据档，
     **同时写进 config.json 那张中转卡**（卡上显示完整 Key、桌宠与外部客户端读同一份）。
     服务端幂发（已有现役票就原样返回同一张，见 store-saas/server.mjs 的 ensureRelayKey），
     所以「沿用上一张」的分支只用于老服务端（回包里没有 relayKey 字段时把新有效期记上）。 */
  let keyState = {
    has: false,
    fromConfig: false,
    key: "",
    expiresAt: 0,
    due: false,
    fromRelayKey: false,
    persisted: false,
    writeIssue: "",
    rotate: null,
  };
  const rotateNow = {
    day: String(doc.relayKeyRotateDay || ""),
    left: Math.max(0, Number(doc.relayKeyRotateLeft) || 0),
    limit: Math.max(0, Number(doc.relayKeyRotateLimit) || 0),
  };
  try {
    const before = authStore.load();
    const issued = String(doc.relayKey || "").trim();
    const exp = Number(doc.relayKeyExpiresAt || 0) || 0;
    if (issued) {
      saveRelayKeyEverywhere(issued, exp, rotateNow);
    } else {
      const held = String((before && before.relayKey) || "").trim();
      if (held) {
        /* 服务端这次没发票（幂发）或老服务端：把手上这张补写进配置卡 ——
           卡上从来只显示真票，占位串不下发、也不显示（见 relay:keyInfo）。 */
        saveRelayKeyEverywhere(held, exp || Number((before && before.relayKeyExpiresAt) || 0) || 0, rotateNow);
      }
    }
    /* persisted = 这次领到的票**真的落到本机并能读回来**。写下去读不回来时
       （系统加密上下文出问题，见 auth-store.js 的写后回读校验）必须让界面说清，
       否则用户看到的就是「按提示重登了、凭据还是没有」的死循环。 */
    const writeIssue = authStore.writeIssue ? String(authStore.writeIssue() || "") : "";
    keyState = relayKeyStateNow();
    if (issued && !keyState.has) {
      errLog(
        "[relay] 领到中转 Key 但没能存住（writeIssue=" +
          (writeIssue || keyState.writeIssue || "-") +
          "）：客户端会自己再领一次，界面只在确实救不回来时才提示重新登录",
      );
    }
  } catch (err) {
    errLog("[relay] 中转 Key 落库失败：" + String((err && err.message) || err));
  }
  return {
    ok: true,
    at: Date.now(),
    /* 凭据状态一并回给渲染层（**含明文**：卡上要显示完整 Key，见 relay:keyInfo 的口径） */
    keyState,
    /* 明文真票与有效期：渲染层把它写进内存里的中转卡（下次 config:save 落盘同一串）。
       它已经落在 config.json 上，所以回渲染层不新增暴露面。 */
    key: keyState.key,
    keyExpiresAt: keyState.expiresAt,
    /* 手动轮换的当日余量（卡上「更换 Key」按钮据此显示 n/5）。 */
    rotate: keyState.rotate || rotateNow,
    /* 服务端这次到底发没发独立票（老服务端回包里没有 relayKey 字段 = false）。
       客户端据此把「服务端没发」与「发了没存住」分开说，别再让用户瞎重登。 */
    issuedRelayKey: !!String(doc.relayKey || "").trim(),
    doc: {
      baseUrl: String(doc.baseUrl || ""),
      providerName: String(doc.providerName || "") || "MTNode 中转服务",
      enabled: !!doc.enabled,
      everRecharged: !!doc.everRecharged,
      /* 余额一律按「元」（4 位小数）中转：服务端只下发 Yuan 字段，渲染层不接触「分」。 */
      balanceYuan: Number(doc.balanceYuan) || 0,
      totalYuan: Number(doc.totalYuan) || 0,
      reason: String(doc.reason || ""),
      updatedAt: Number(doc.updatedAt) || Date.now(),
      models: ((doc.models || []).map((m) => ({
        id: String((m && m.id) || ""),
        kind: m && m.kind === "image" ? "image" : "text",
      }))).filter((m) => m.id),
      modelKinds: relayModelKindsOf(doc),
    },
  };
});

/* 手动更换中转 Key（「设置 · 提供商」中转卡上的那个按钮）：
   POST /api/relay/me { rotate: true } —— 幂发口径下 GET 只会拿回同一张票，
   想换一张必须走这个显式入口；服务端按账号自然日限 5 次，超限回 429。
   换到的票照旧落两处（本机凭据档 + config.json 那张卡），旧票由服务端立即作废。 */
ipcMain.handle("relay:rotateKey", async () => {
  const r = await storeRequest({
    path: "/api/relay/me",
    method: "POST",
    json: { rotate: true },
  });
  const doc = (r && r.data) || {};
  const status = Number((r && r.status) || 0) || 0;
  if (!r || !r.ok) {
    const rotateLimit = {
      day: String(doc.relayKeyRotateDay || ""),
      left: Math.max(0, Number(doc.relayKeyRotateLeft) || 0),
      limit: Math.max(0, Number(doc.relayKeyRotateLimit) || 0),
    };
    return {
      ok: false,
      status,
      code: String(doc.code || (r && r.code) || ""),
      error: String(
        doc.error ||
          (status === 429
            ? I18n.t("今日更换次数已用完（5/5）")
            : status === 401
              ? I18n.t("请先登录 MTNode 账号")
              : I18n.t("更换中转 Key 失败，请稍后重试")),
      ),
      rotate: rotateLimit,
    };
  }
  const key = String(doc.relayKey || "").trim();
  const exp = Number(doc.relayKeyExpiresAt || 0) || 0;
  if (!key) {
    return { ok: false, status, error: I18n.t("服务端没有下发新的中转 Key，请稍后重试") };
  }
  const rotate = {
    day: String(doc.relayKeyRotateDay || ""),
    left: Math.max(0, Number(doc.relayKeyRotateLeft) || 0),
    limit: Math.max(0, Number(doc.relayKeyRotateLimit) || 0),
  };
  const saved = saveRelayKeyEverywhere(key, exp, rotate);
  /* 刚换过票：清掉补领冷却，让紧接着的补领不受窗口影响。 */
  lastRelayMintAt = 0;
  errLog(
    "[relay] 已手动更换中转 Key（当日第 " +
      String(Math.max(0, rotate.limit - rotate.left)) +
      "/" +
      String(rotate.limit) +
      " 次，有效期至 " +
      (exp ? new Date(exp).toISOString() : "-") +
      "，config.json " +
      (saved.configOk ? "已更新" : "未更新") +
      "）",
  );
  try {
    notifyAuthChanged();
  } catch {}
  return {
    ok: true,
    key,
    keyExpiresAt: exp,
    rotate,
    storeOk: saved.storeOk,
    configOk: saved.configOk,
  };
});

/* 设置 · 提供商的「MTNode 中转服务」卡要**显示完整 Key**（用户要把它复制给
   Codex 等 OpenAI 兼容客户端，Base URL 就是卡上那行），所以这里回明文 ——
   它同时已经落在本机 config.json 的那张卡上，回渲染层不新增暴露面。
   未登录 / 没票时 key 为空串，卡片据此提示「点刷新中转清单 / 先登录」，
   绝不把占位串当 Key 显示或下发（见 providerAuthKey）。 */
ipcMain.handle("relay:keyInfo", () => {
  let readIssue = null;
  try {
    readIssue = authStore.readIssue ? authStore.readIssue() : null;
  } catch {}
  const st = relayKeyStateNow();
  const writeIssue = st.writeIssue === "write_unverified" ? st.writeIssue : "";
  return {
    ok: true,
    signedIn: st.signedIn,
    /* 明文真票 + 它来自哪里：fromConfig = 配置卡上那份（Codex / 桌宠读的就是它）；
       fromRelayKey = 本机凭据档里也有同一张。 */
    key: st.key,
    keyLength: st.key.length,
    fromConfig: st.fromConfig,
    fromRelayKey: st.fromRelayKey,
    expiresAt: st.expiresAt,
    renewBeforeMs: st.renewBeforeMs,
    renewDue: st.due,
    /* 手动轮换的当日余量（最后一次同步时的值，卡上显示 n/5）。 */
    rotate: st.rotate,
    /* from = "store"（本机有账号凭据） / "none"（没凭据，卡上不该有 Key）。
       老口径的 "placeholder" 已随明文卡口径一并去掉。 */
    from: st.signedIn ? "store" : "none",
    /* 没有凭据时的原因："" = 本来就没登录；"decrypt_failed" / "encryption_unavailable"
       = 凭据文件在、但这台机器解不开（换 Windows 账号 / 换机器 / 密钥变了）⇒ 重新登录一次。
       卡片据此把「没登录」和「凭据读不出来」分开说（见 auth-store.js 的 readIssue）。 */
    readIssue: String(readIssue || ""),
    /* 写侧的坏消息（"write_unverified" = 写下去读不回来 / "save_fallback" = 退回本机密钥
       加密存下了）。与 readIssue 分开：写失败时文件已被隔离，readIssue 看不出问题。 */
    writeIssue,
  };
});

/* 丢掉那张已作废的中转票 —— **两处一起丢**，否则下一次请求还会从配置卡里把废票读出来
   （那正是「按提示重登了、还是恒 401」的机器上会发生的事）：
     · 本机凭据档：authStore.clearRelayKey()（只清票，登录态一律不动）；
     · 配置卡：apiKey 退回占位标记 RELAY_KEY_PLACEHOLDER（=「这张卡还没拿到真票」，
       它绝不下发给上游，见 providerAuthKey）。
   紧接着由 ensureRelayCredential 补一张新票，补到就两处一起写回（saveRelayKeyEverywhere）。 */
function clearRelayCredentialEverywhere() {
  try {
    authStore.clearRelayKey();
  } catch (err) {
    errLog("[relay] 清本机中转票失败：" + String((err && err.message) || err));
  }
  try {
    writeRelayKeyToConfig(RELAY_KEY_PLACEHOLDER, 0, null, { allowPlaceholder: true });
  } catch (err) {
    errLog("[relay] 配置卡退回占位标记失败：" + String((err && err.message) || err));
  }
}

/* 中转站 401 的**唯一处理点**（只认中转链路，别的服务商 401 一律不动登录态）：
   识别靠错误文案最前面的 MTNODE_RELAY_AUTH 标记（store-saas/relay.mjs 写在最前面），
   或「请求确实打到了那张中转卡」+ 401/403 这一组合。命中即：
     · **只丢掉那张作废的中转票**（凭据档 + 配置卡两处，见 clearRelayCredentialEverywhere）——
       留着只会一直撞 401，但**账号登录态必须保住**：老写法整份 clear() 等于逼用户重新登录，
       而登录后再领票失败就是死循环（上报症状 =「登录了还是恒 401」）；
     · 调用方接着用 ensureRelayCredential 补一张新票并重试这一次请求；
     · 渲染层只在「补领也失败」时才提示重新登录（见 renderer/app-relay-auth.js）。
   返回 true = 这次确实是「中转凭据失效」（调用方可以补票后重试一次）。

   **只有真正的认证失败才算**（status 401/403，或标记 + 4xx）：带标记的响应在
   5xx / 网络错误下也会出现，那种情况是服务端抖了一下，把本机凭据清掉等于让用户白重登一次。 */
function relayAuthFailed(info) {
  const i = info || {};
  const body = String(i.body || "");
  const status = Number(i.status || 0);
  const marked = body.indexOf(RELAY_AUTH_MARK) >= 0;
  const authStatus = status === 401 || status === 403;
  /* 先看标记（绝大多数情形都命中，不必碰配置）；没标记再看「是不是打到了那张中转卡」。
     looksLikeRelayProvider 不传已知地址时纯读对象字段，不会去解析 config.json。 */
  const hit = marked || looksLikeRelayProvider(i.provider || {}, "");
  if (!hit) return false;
  /* 非认证类状态（5xx / 网络错误）：只报错，**不清凭据** —— 服务端抖一下不等于票失效，
     清掉只会让用户白重登一次（重登本身在这个 bug 里就是用户最痛的动作）。 */
  if (!authStatus) {
    errLog("[relay] 中转服务异常（HTTP " + status + "），保留本机凭据不清理");
    /* 非认证类但确实带标记（服务端 5xx 也用它报中转链路异常）：凭据不动，
       返回 "marked" 让调用方至少别再把这串内部标记甩到用户脸上。 */
    return "marked";
  }
  try {
    clearRelayCredentialEverywhere();
  } catch {}
  /* 刚清掉票：把「最近补领时刻」也清掉，让紧接着的补领不受冷却窗口影响
     （冷却只为挡住 401 风暴，不该挡住这一次真正的补票）。 */
  lastRelayMintAt = 0;
  errLog("[relay] 中转票失效（HTTP " + status + "）：已丢掉该票（登录态保留），准备自动补领");
  return true;
}

/* 下发凭据：中转服务用**配置卡上的真票**（config.json 里那张卡的 apiKey），
   别的服务商用各自配置里的 API Key。
   为什么读卡而不是读本机凭据档（本轮口径）：卡上那份就是用户看见、复制、给 Codex 用
   以及桌宠 / 插件宿主读的那一份 —— 三处同源才不会出现「界面显示一张、请求发另一张」。
   只有两种情形才回退到本机凭据档里的票：
     · 老配置迁移态：卡上还是空 / 还是占位串（RELAY_KEY_PLACEHOLDER）；
     · 本机刚因 401 把票清掉（relayAuthFailed → clearRelayKey）。
   绝不回退到登录 token —— 中转数据面只认 kind=relay 的独立票，拿登录 token 打过去必然 401。 */
function providerAuthKey(provider) {
  const p = provider || {};
  if (String(p.source || "") === RELAY_PROVIDER_SOURCE) {
    const own = String(p.apiKey == null ? "" : p.apiKey).trim();
    if (own && own !== RELAY_KEY_PLACEHOLDER) return own;
    try {
      const cur = authStore.load();
      const k = String((cur && cur.relayKey) || "").trim();
      if (k) return k;
    } catch {
      /* 凭据档解不开：接着看盘上那张卡（下面那条兜底） */
    }
    /* 最后一道兜底：盘上 config.json 那张卡里的真票。
       走渲染层传下来的 provider 对象时，它可能还带着占位串（老配置 / 刚换过票的旧对象），
       而本机凭据档在这台机器上又可能写不进 / 读不回（safeStorage 反复 decrypt_failed）——
       配置卡是三者里唯一「写下去一定读得回来」的那一份。 */
    const card = relayCardOfDisk();
    const ck = String((card && card.apiKey) || "").trim();
    return ck && ck !== RELAY_KEY_PLACEHOLDER ? ck : "";
  }
  return String(p.apiKey == null ? "" : p.apiKey).trim();
}

/* ── 中转票的自动补领（本 bug 的正解）────────────────────────────────────────
   上报症状：登录成功、界面显示已登录，用中转模型仍然恒 401「中转 Key 已失效，请重新登录」。
   根因：领票只有「登录那一刻 / 打开设置」两个时机（renderer/app-relay.js 的 syncIfStale），
   而它判「要不要领」看的是**本机快照**在不在 —— 本机有卡（快照）但票丢了 / 被顶掉时，
   这条链一个请求都不发；而中转数据面只认 kind=relay 的独立票 ⇒ 恒 401，
   提示却让用户重登（用户照做多少遍都没用）。这里补上主进程侧的兜底：
   缺票就补、撞 401 也补，补完调用方重试一次，用户零操作。

   口径：
     · 认登录会话（authStore.load().token）；没登录 / 凭据解不开一律不发请求（不白撞服务端，
       也符合「未登录不允许使用」）；
     · 领票与 relay:me 同一条路（storeRequest /api/relay/me + setRelayKey），明文只在本进程内过一手；
     · 并发去重（同一个 in-flight 复用）+ 冷却（RELAY_MINT_GAP_MS），避免 401 风暴打成洪峰；
     · 服务端一票制：补领会顶掉该账号旧票（多设备互顶是既定口径，本轮未改）。 */
const RELAY_MINT_GAP_MS = 30 * 1000;
let relayMintInflight = null;
let lastRelayMintAt = 0;
/* 启动后是否已经白试过一次「本机缺票就补领」——只在内存里，重启即重来一次。
   没有它，一个未登录 / 解不开凭据的进程会对每个请求都去打一次发放口。 */
let relayBootMintTried = false;

function ensureRelayCredential(opts) {
  const o = opts || {};
  const src = o.provider || {};
  /* 只对中转卡动手：别的服务商 401 = Key 填错，与账号登录态无关（老口径的边界不变） */
  if (String(src.source || "") !== RELAY_PROVIDER_SOURCE) return Promise.resolve(false);
  let cur = null;
  try {
    cur = authStore.load();
  } catch {
    cur = null;
  }
  /* 未登录 / 凭据解不开：没有可用的登录会话去换票，**不发请求**。
     界面照旧按 relay:keyInfo 的 readIssue 提示「重新登录一次」。 */
  if (!cur || !String(cur.token || "")) return Promise.resolve(false);
  const hasKey = !!String(cur.relayKey || "");
  if (!o.force && hasKey) return Promise.resolve(false);
  /* 非强制（请求前的自愈）时一个进程只白试一次：登录 / 打开设置都会经 relay:me 领票，
     这里只是兜底，不该对每个请求都打一次发放口。撞 401 的补领走 force，不受这条限制。 */
  if (!o.force && relayBootMintTried) return Promise.resolve(false);
  if (!o.force) relayBootMintTried = true;
  if (relayMintInflight) return relayMintInflight;
  const now = Date.now();
  if (now - lastRelayMintAt < RELAY_MINT_GAP_MS) return Promise.resolve(false);
  lastRelayMintAt = now;
  const p = (async () => {
    try {
      const r = await storeRequest({ path: "/api/relay/me" });
      const doc = (r && r.ok && r.data) || null;
      const key = String((doc && doc.relayKey) || "").trim();
      const exp = Number((doc && doc.relayKeyExpiresAt) || 0) || 0;
      if (!key) {
        errLog(
          "[relay] 自动补领没拿到新票（服务端 status=" +
            String((r && r.status) || 0) +
            "）：交给渲染层提示",
        );
        return false;
      }
      const saved = saveRelayKeyEverywhere(key, exp);
      const okSaved = saved.storeOk || saved.configOk;
      if (!okSaved) {
        errLog("[relay] 自动补领到的票没能存住（凭据档与 config.json 都写失败）：交给渲染层提示");
        return false;
      }
      errLog("[relay] 已自动补领一张中转票（有效期至 " + new Date(exp).toISOString() + "）");
      try {
        notifyAuthChanged();
      } catch {}
      return true;
    } catch (err) {
      errLog("[relay] 自动补领中转票失败：" + String((err && err.message) || err));
      return false;
    } finally {
      relayMintInflight = null;
    }
  })();
  relayMintInflight = p;
  return p;
}

/* 主进程插件宿主（H3 等）解析 dsh.run 凭据时也读同一份 config.json：
   把解析器注入 dsh/mtnode-llm-creds.js，它就不必自己去解 auth-store 的加密凭据；
   注入不到时那边会跳过中转服务商（宁可说「没有可用服务商」，也不拿占位串去撞 401）。 */
try {
  require("./dsh/mtnode-llm-creds.js").setRelayKeyResolver(providerAuthKey);
} catch (err) {
  errLog("[relay] 凭据解析器注入失败：" + String((err && err.message) || err));
}

/* ---------------- 账户与登录（契约见 docs/auth-design.md，接口全部走 storeRequest） ---------------- */

function authFail(r, fallback) {
  const d = (r && r.data) || {};
  const out = {
    ok: false,
    status: Number((r && r.status) || 0) || 0,
    code: String(d.code || (r && r.code) || ""),
    error: String(d.error || (r && r.error) || fallback || I18n.t("网络请求失败")),
  };
  /* 冲突透传：身份已被其它账号占用（409 WECHAT_OWNED_BY_OTHER 等）时，服务端随
     data.owner 给出占用账号摘要，渲染层据此给出可操作选择，不能被只取 code/error 吞掉。 */
  if (d.owner != null) out.owner = d.owner;
  return out;
}

/* 登录成功后只回账号摘要；token 落 auth-store，不经过渲染层。 */
function authOkWithToken(d) {
  const saved = authStore.save({ token: d.token, user: d.user });
  notifyAuthChanged();
  return {
    ok: true,
    user: authStore.sanitizeUser(d.user),
    created: !!d.created,
    encryption: saved.encryption || "plain",
    warning: saved.warning || "",
  };
}

ipcMain.handle("auth:state", () => authStore.state());

/* 旧账号密码登录 / 改密：接口沿用 /api/login 与 /api/change-password，
   但换发的 token 由主进程落 auth-store，渲染层（商店 / 论坛）只拿账号摘要。 */
ipcMain.handle("auth:loginPassword", async (e, payload) => {
  const b = payload || {};
  const r = await storeRequest({
    method: "POST",
    path: "/api/login",
    json: {
      username: String(b.username || "").trim(),
      password: String(b.password || ""),
    },
  });
  if (!r || !r.ok) return authFail(r, I18n.t("登录失败"));
  const d = r.data || {};
  if (!d.token) return { ok: false, code: "", error: I18n.t("登录响应缺少凭据") };
  return authOkWithToken(d);
});

ipcMain.handle("auth:changePassword", async (e, payload) => {
  const b = payload || {};
  const r = await storeRequest({
    method: "POST",
    path: "/api/change-password",
    json: {
      username: String(b.username || "").trim(),
      oldPassword: String(b.oldPassword || ""),
      newPassword: String(b.newPassword || ""),
    },
  });
  if (!r || !r.ok) return authFail(r, I18n.t("修改密码失败"));
  const d = r.data || {};
  if (!d.token) return { ok: false, code: "", error: I18n.t("登录响应缺少凭据") };
  return authOkWithToken(d);
});

ipcMain.handle("auth:smsSend", async (e, payload) => {
  const b = payload || {};
  const r = await storeRequest({
    method: "POST",
    path: "/api/auth/sms/send",
    json: {
      phone: String(b.phone || "").trim(),
      scene: b.scene === "bind" ? "bind" : "login",
    },
  });
  if (!r || !r.ok) return authFail(r, I18n.t("验证码发送失败"));
  const d = r.data || {};
  return {
    ok: true,
    expiresIn: Number(d.expiresIn || 300) || 300,
    cooldown: Number(d.cooldown || 60) || 60,
  };
});

ipcMain.handle("auth:smsLogin", async (e, payload) => {
  const b = payload || {};
  const r = await storeRequest({
    method: "POST",
    path: "/api/auth/sms/login",
    json: { phone: String(b.phone || "").trim(), code: String(b.code || "").trim() },
  });
  if (!r || !r.ok) return authFail(r, I18n.t("登录失败"));
  const d = r.data || {};
  if (!d.token) return { ok: false, code: "", error: I18n.t("登录响应缺少凭据") };
  return authOkWithToken(d);
});

ipcMain.handle("auth:wechatStart", async (e, payload) => {
  /* scene=bind（当前账号绑定微信）：必须带上本机会话 token，服务端据此把
     bindUserId 写进 device，扫码后 poll 才会「绑定到当前账号」并回 user。
     登录场景必须匿名：带 token 会被服务端当成「绑定」意图（绑定走 auth:bind + ticket）。
     且 STORE_BASE 必须直达 https，避免 http→https 301 被客户端降级成 GET。 */
  const b = payload || {};
  const bind = String(b.scene || "") === "bind";
  const r = await storeRequest({ method: "POST", path: "/api/auth/wechat/start", anon: !bind });
  if (!r || !r.ok) return authFail(r, I18n.t("微信登录不可用"));
  const d = r.data || {};
  return {
    ok: true,
    deviceCode: String(d.deviceCode || d.device_code || ""),
    authUrl: String(d.authUrl || ""),
    expiresIn: Number(d.expiresIn || 300) || 300,
    interval: Number(d.interval || 2) || 2,
  };
});

ipcMain.handle("auth:wechatPoll", async (e, payload) => {
  const b = payload || {};
  const r = await storeRequest({
    method: "POST",
    path: "/api/auth/wechat/poll",
    json: { deviceCode: String(b.deviceCode || b.device_code || "").trim() },
  });
  if (!r || !r.ok) return authFail(r, I18n.t("微信登录失败"));
  const d = r.data || {};
  const status = String(d.status || "");
  if (status !== "done") return { ok: true, status: status || "pending" };
  /* ① 新版形状：服务端在 poll 内直接签发 token → 落本机会话，token 只留主进程，
     渲染层只拿账号摘要（不再回传 token）。 */
  if (d.token) {
    const okd = authOkWithToken(d);
    return {
      ok: true,
      status: "done",
      user: okd.user,
      bound: !!d.bound,
      created: okd.created,
      encryption: okd.encryption,
      warning: okd.warning,
      /* 服务端在合并账号时回传 merged / mergedFrom（合并了哪些身份），渲染层据此提示用户。 */
      merged: !!d.merged,
      mergedFrom: d.mergedFrom != null ? d.mergedFrom : null,
    };
  }
  /* ② 旧版形状：done 但无 token，只给了 ticket / bind 标记 → 用本机会话 token 走
     /api/auth/bind 完成绑定（会话 token 不变，仅更新账号摘要）。 */
  if (d.ticket || d.bind) {
    const rb = await storeRequest({
      method: "POST",
      path: "/api/auth/bind",
      json: { kind: "wechat", ticket: d.ticket ? String(d.ticket) : "" },
    });
    if (!rb || !rb.ok) return authFail(rb, I18n.t("微信登录失败"));
    const bd = rb.data || {};
    authStore.updateUser(bd.user);
    notifyAuthChanged();
    return {
      ok: true,
      status: "done",
      user: authStore.sanitizeUser(bd.user),
      bound: true,
      created: !!bd.created,
    };
  }
  /* ③ 两者皆无：既没签发凭据也没给 ticket —— 显式报错，避免渲染层静默当成成功。 */
  return {
    ok: false,
    code: "WECHAT_NO_CREDENTIAL",
    error: I18n.t("微信登录未返回凭据"),
  };
});

/* 本机微信 PC 版：检测安装 / 启动或置前（不做注入、不读本地数据、不联网） */
ipcMain.handle("auth:wechatLocal", async () => {
  try {
    return await wechatPc.detect();
  } catch (e) {
    return {
      installed: false,
      exe: "",
      kind: "",
      version: "",
      running: false,
      error: String((e && e.message) || e || ""),
    };
  }
});

ipcMain.handle("auth:wechatLaunch", async () => {
  try {
    return await wechatPc.launch();
  } catch (e) {
    return {
      ok: false,
      launched: false,
      foreground: false,
      exe: "",
      error: String((e && e.message) || e || ""),
    };
  }
});

ipcMain.handle("auth:me", async () => {
  const cur = authStore.load();
  if (!cur) return { ok: false, code: "UNAUTHORIZED", error: I18n.t("未登录") };
  const r = await storeRequest({ method: "GET", path: "/api/me" });
  if (!r || !r.ok) {
    if (Number((r && r.status) || 0) === 401) {
      authStore.clear();
      notifyAuthChanged();
    }
    return authFail(r, I18n.t("获取账号信息失败"));
  }
  const d = r.data || {};
  authStore.updateUser(d.user);
  return { ok: true, user: authStore.sanitizeUser(d.user) };
});

ipcMain.handle("auth:setNickname", async (e, payload) => {
  const b = payload || {};
  const cur = authStore.load();
  if (!cur) return { ok: false, code: "UNAUTHORIZED", error: I18n.t("未登录") };
  const r = await storeRequest({
    method: "PATCH",
    path: "/api/me",
    json: { nickname: String(b.nickname != null ? b.nickname : "") },
  });
  if (!r || !r.ok) {
    if (Number((r && r.status) || 0) === 401) {
      authStore.clear();
      notifyAuthChanged();
    }
    return authFail(r, I18n.t("修改昵称失败"));
  }
  const d = r.data || {};
  authStore.updateUser(d.user);
  notifyAuthChanged();
  return { ok: true, user: authStore.sanitizeUser(d.user) };
});

ipcMain.handle("auth:bind", async (e, payload) => {
  const b = payload || {};
  const kind = String(b.kind || "").trim().toLowerCase();
  if (!["phone", "wechat", "password"].includes(kind)) {
    return { ok: false, code: "UNKNOWN_KIND", error: I18n.t("不支持的绑定类型") };
  }
  const json = { kind };
  if (b.phone != null) json.phone = String(b.phone).trim();
  if (b.code != null) json.code = String(b.code).trim();
  if (b.password != null) json.password = String(b.password);
  if (b.newPassword != null) json.newPassword = String(b.newPassword);
  if (b.ticket != null) json.ticket = String(b.ticket).trim();
  const r = await storeRequest({ method: "POST", path: "/api/auth/bind", json });
  if (!r || !r.ok) return authFail(r, I18n.t("绑定失败"));
  const d = r.data || {};
  authStore.updateUser(d.user);
  notifyAuthChanged();
  return { ok: true, user: authStore.sanitizeUser(d.user) };
});

ipcMain.handle("auth:unbind", async (e, payload) => {
  const b = payload || {};
  const kind = String(b.kind || "").trim().toLowerCase();
  if (!["phone", "wechat", "password"].includes(kind)) {
    return { ok: false, code: "UNKNOWN_KIND", error: I18n.t("不支持的解绑类型") };
  }
  const json = { kind };
  if (b.password != null) json.password = String(b.password);
  if (b.code != null) json.code = String(b.code).trim();
  const r = await storeRequest({ method: "POST", path: "/api/auth/unbind", json });
  if (!r || !r.ok) return authFail(r, I18n.t("解绑失败"));
  const d = r.data || {};
  authStore.updateUser(d.user);
  notifyAuthChanged();
  return { ok: true, user: authStore.sanitizeUser(d.user) };
});

ipcMain.handle("auth:logout", async () => {
  /* 无 token 也幂等成功；无论服务端结果如何都清掉本机凭据。 */
  try {
    await storeRequest({ method: "POST", path: "/api/logout" });
  } catch {}
  authStore.clear();
  notifyAuthChanged();
  return { ok: true };
});

ipcMain.handle("store:pickMtNodes", async () => {
  try {
    const r = await dialog.showOpenDialog(win(), {
      title: I18n.t("选择 .mtnodes 模板文件"),
      properties: ["openFile"],
      filters: [{ name: I18n.t("MTNode 画布"), extensions: ["mtnodes"] }],
    });
    if (r.canceled || !r.filePaths[0]) return { ok: false, error: I18n.t("已取消") };
    const buf = fs.readFileSync(r.filePaths[0]);
    if (buf.length < 8 || buf.slice(0, 7).toString("ascii") !== "MTNODES") {
      return { ok: false, error: I18n.t("不是有效的 .mtnodes 画布文件") };
    }
    return {
      ok: true,
      base64: buf.toString("base64"),
      bytes: buf.length,
      name: path.basename(r.filePaths[0]),
    };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

function isSkillMdBasename(name) {
  return /^skill\.md$/i.test(String(name || "").trim());
}

ipcMain.handle("store:pickSkillMd", async () => {
  try {
    const r = await dialog.showOpenDialog(win(), {
      title: I18n.t("选择 SKILL.md 与附加文件"),
      properties: ["openFile", "multiSelections"],
      filters: [
        {
          name: "Skill",
          extensions: ["md", "markdown", "txt", "json", "yaml", "yml", "csv"],
        },
        { name: I18n.t("全部文件"), extensions: ["*"] },
      ],
    });
    if (r.canceled || !r.filePaths.length) return { ok: false, error: I18n.t("已取消") };
    let skill = null;
    const files = [];
    for (const fp of r.filePaths) {
      const name = path.basename(fp);
      const buf = fs.readFileSync(fp);
      if (!buf.length) {
        return { ok: false, error: I18n.t("文件为空") + "：" + name };
      }
      if (buf.length > 200 * 1024) {
        return { ok: false, error: I18n.t("每个文件不能超过 200KB") + "：" + name };
      }
      if (isSkillMdBasename(name)) {
        if (skill) {
          return { ok: false, error: I18n.t("只能包含一个 SKILL.md") };
        }
        const text = buf.toString("utf8");
        if (!text.trim()) return { ok: false, error: I18n.t("文件为空") };
        skill = {
          base64: buf.toString("base64"),
          text,
          bytes: buf.length,
          name,
        };
        continue;
      }
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(name)) {
        return { ok: false, error: I18n.t("文件名不合法：") + name };
      }
      files.push({
        path: name,
        base64: buf.toString("base64"),
        bytes: buf.length,
        name,
      });
    }
    if (!skill) {
      return { ok: false, error: I18n.t("请包含 SKILL.md") };
    }
    if (files.length > 32) {
      return { ok: false, error: I18n.t("附加文件不能超过 32 个") };
    }
    return {
      ok: true,
      base64: skill.base64,
      text: skill.text,
      bytes: skill.bytes,
      name: skill.name,
      files,
    };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

ipcMain.handle("store:pickSkillFiles", async () => {
  try {
    const r = await dialog.showOpenDialog(win(), {
      title: I18n.t("选择技能附加文件"),
      properties: ["openFile", "multiSelections"],
      filters: [
        { name: I18n.t("技能附件"), extensions: ["md", "markdown", "txt", "json", "yaml", "yml", "csv"] },
        { name: I18n.t("全部文件"), extensions: ["*"] },
      ],
    });
    if (r.canceled || !r.filePaths.length) return { ok: false, error: I18n.t("已取消") };
    const files = [];
    for (const fp of r.filePaths) {
      const buf = fs.readFileSync(fp);
      const name = path.basename(fp);
      if (name.toLowerCase() === "skill.md") {
        return { ok: false, error: I18n.t("附加文件不要使用 SKILL.md") };
      }
      if (buf.length > 200 * 1024) {
        return { ok: false, error: I18n.t("每个文件不能超过 200KB") + "：" + name };
      }
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(name)) {
        return { ok: false, error: I18n.t("文件名不合法：") + name };
      }
      files.push({
        path: name,
        base64: buf.toString("base64"),
        bytes: buf.length,
        name,
      });
    }
    return { ok: true, files };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

ipcMain.handle("store:pickPreview", async () => {
  try {
    const r = await dialog.showOpenDialog(win(), {
      title: I18n.t("选择预览图像"),
      properties: ["openFile"],
      filters: [{ name: I18n.t("图像"), extensions: ["png", "jpg", "jpeg", "webp"] }],
    });
    if (r.canceled || !r.filePaths[0]) return { ok: false, error: I18n.t("已取消") };
    const raw = fs.readFileSync(r.filePaths[0]);
    const ext = path.extname(r.filePaths[0]);
    const fullShrunk = shrinkImageBuffer(raw, ext, 640);
    let fullImg = nativeImage.createFromBuffer(fullShrunk.buf);
    if (!fullImg || fullImg.isEmpty()) return { ok: false, error: I18n.t("无法读取该文件路径") };
    const jpg = fullImg.toJPEG(82);
    const thumbShrunk = shrinkImageBuffer(jpg, ".jpg", 240);
    let thumbImg = nativeImage.createFromBuffer(thumbShrunk.buf);
    const thumbJpg =
      thumbImg && !thumbImg.isEmpty() ? thumbImg.toJPEG(72) : jpg;
    const sz = fullImg.getSize();
    return {
      ok: true,
      base64: jpg.toString("base64"),
      thumbBase64: thumbJpg.toString("base64"),
      mime: "image/jpeg",
      bytes: jpg.length,
      thumbBytes: thumbJpg.length,
      width: sz.width,
      height: sz.height,
    };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

const storeCacheDir = () => mk(join(DATA(), "store-cache"));
function storeCachePath(id) {
  return join(storeCacheDir(), String(id).replace(/[^\w.-]/g, "_") + ".mtnodes");
}
function storeCacheMetaPath(id) {
  return join(storeCacheDir(), String(id).replace(/[^\w.-]/g, "_") + ".json");
}

ipcMain.handle("store:cacheGet", (e, id) => {
  try {
    const tid = String(id || "");
    if (!tid) return { ok: false };
    const fp = storeCachePath(tid);
    if (!fs.existsSync(fp)) return { ok: false };
    const buf = fs.readFileSync(fp);
    let meta = {};
    try {
      meta = JSON.parse(fs.readFileSync(storeCacheMetaPath(tid), "utf8"));
    } catch {}
    return {
      ok: true,
      base64: buf.toString("base64"),
      bytes: buf.length,
      title: meta.title || "",
      cachedAt: meta.cachedAt || 0,
      updatedAt: meta.updatedAt || 0,
    };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

ipcMain.handle("store:cachePut", (e, opts) => {
  try {
    const o = opts || {};
    const tid = String(o.id || "");
    if (!tid || !o.base64) return { ok: false, error: "missing" };
    const buf = Buffer.from(String(o.base64).replace(/\s+/g, ""), "base64");
    if (buf.length < 8 || buf.slice(0, 7).toString("ascii") !== "MTNODES") {
      return { ok: false, error: I18n.t("不是有效的 .mtnodes 画布文件") };
    }
    fs.writeFileSync(storeCachePath(tid), buf);
    writeJson(storeCacheMetaPath(tid), {
      id: tid,
      title: String(o.title || ""),
      cachedAt: Date.now(),
      bytes: buf.length,
      updatedAt: o.updatedAt != null ? Number(o.updatedAt) || 0 : 0,
    });
    return { ok: true, bytes: buf.length };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

ipcMain.handle("store:cacheDelete", (e, id) => {
  try {
    const tid = String(id || "");
    if (!tid) return { ok: false };
    try {
      fs.unlinkSync(storeCachePath(tid));
    } catch {}
    try {
      fs.unlinkSync(storeCacheMetaPath(tid));
    } catch {}
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

ipcMain.handle("store:cacheHas", (e, id) => {
  try {
    return { ok: true, has: fs.existsSync(storeCachePath(String(id || ""))) };
  } catch {
    return { ok: true, has: false };
  }
});

/* ---------------- 云端图片内容指纹（上架省流量）----------------
   客户端上架窗在提交截图前要知道「这张图云端有没有」：命中就只发 { sha256 } 引用、不推字节。
   服务端会下发每个应用条目的 shotsSha，但那只覆盖「我的应用」，所以本机再留一份**自己见过的**
   指纹索引 —— 跨会话复用（重开上传窗也知道），下次上架同一张图不必再问一遍服务端。
   位置：<数据目录>/store-imgfp.json，**按云端主机分桶**（换自建站 / 测试站不互相污染）。
   只影响「省不省流量」：指纹判断错了有服务端的 OBJ_NOT_FOUND 兜住（那一轮会自动改成发字节）。 */
const STORE_IMGFP_FILE = () => join(DATA(), "store-imgfp.json");
const STORE_IMGFP_PER_HOST = 500;
const STORE_IMGFP_HOSTS_MAX = 20;
let storeImgFpCache = null;

function storeImgFpHostKey(host) {
  const raw = String(host == null ? "" : host).trim().toLowerCase();
  const key = raw.replace(/[^a-z0-9._-]/g, "_").slice(0, 120);
  return key || "default";
}

function storeImgFpRead() {
  if (storeImgFpCache) return storeImgFpCache;
  const cur = readJson(STORE_IMGFP_FILE(), {}) || {};
  const hosts = cur && typeof cur.hosts === "object" && cur.hosts ? cur.hosts : {};
  storeImgFpCache = { ver: 1, hosts: hosts };
  return storeImgFpCache;
}

function storeImgFpWrite() {
  const db = storeImgFpRead();
  /* 条数封顶：每个主机最多 STORE_IMGFP_PER_HOST 条（最近见过的在前），主机数也封顶 —— 这本索引
     只是「省流量」的加速表，让它无限长大换不来任何功能。 */
  for (const k of Object.keys(db.hosts)) {
    const e = db.hosts[k];
    if (!e || !Array.isArray(e.shas)) {
      delete db.hosts[k];
      continue;
    }
    if (e.shas.length > STORE_IMGFP_PER_HOST) e.shas = e.shas.slice(0, STORE_IMGFP_PER_HOST);
  }
  const keys = Object.keys(db.hosts);
  if (keys.length > STORE_IMGFP_HOSTS_MAX) {
    keys
      .sort((a, b) => Number(db.hosts[b].at || 0) - Number(db.hosts[a].at || 0))
      .slice(STORE_IMGFP_HOSTS_MAX)
      .forEach((k) => {
        delete db.hosts[k];
      });
  }
  writeJson(STORE_IMGFP_FILE(), db);
}

const IMGFP_RE = /^[0-9a-f]{64}$/;

ipcMain.handle("store:host", () => {
  try {
    return { ok: true, host: STORE_BASE };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

ipcMain.handle("store:imgFpLoad", (e, opts) => {
  try {
    const host = storeImgFpHostKey(opts && opts.host);
    const db = storeImgFpRead();
    const e0 = db.hosts[host];
    const shas = e0 && Array.isArray(e0.shas) ? e0.shas.filter((x) => IMGFP_RE.test(String(x || ""))) : [];
    return { ok: true, shas: shas };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

ipcMain.handle("store:imgFpPut", (e, opts) => {
  try {
    const o = opts || {};
    const host = storeImgFpHostKey(o.host);
    const db = storeImgFpRead();
    const prev = db.hosts[host] && Array.isArray(db.hosts[host].shas) ? db.hosts[host].shas : [];
    const out = [];
    const seen = new Set();
    for (const x of [].concat(o.shas || [], prev)) {
      const k = String(x == null ? "" : x).trim().toLowerCase();
      if (!IMGFP_RE.test(k) || seen.has(k)) continue;
      seen.add(k);
      out.push(k);
      if (out.length >= STORE_IMGFP_PER_HOST) break;
    }
    db.hosts[host] = { shas: out, at: Date.now() };
    storeImgFpWrite();
    return { ok: true, host: host, total: out.length };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

/* ---------------- 上架截图的**本机缓存**（本轮需求：截图本地保存，下次更新自动带上）-------
   背景：上架窗原来只在本机留「云端已有这张图」的指纹索引（store-imgfp.json，只有 sha、
   没有字节）。于是云端对象一旦被别人清掉（服务端回 OBJ_NOT_FOUND），本机根本重传不了 ——
   只能报错；而作者每次更新都得重新拍 / 重新选图。
   口径（与用户确认过）：
     · 存**压缩后那一份**（长边 2560 / 单张 ≤5MB，即真正传上云的那批字节），
       与服务端落盘字节完全一致 → 重传时 sha 一致、直接命中云端对象库，不重复占空间；
     · **按内容寻址**：文件名就是 sha256（<数据目录>/shots-cache/<sha>.<ext>），
       同一张图在多个应用之间只存一份；
     · 只有作者的图片会进来（上传成功后由渲染层把这一批交上来），不主动抓任何东西。
   索引（<数据目录>/store-shots.json）记「哪些 sha 有本地字节 + 归属哪些应用」：
   删除应用时按应用引用回收（被别的应用共用的那些留着 —— 与云端对象库同一口径）。
   本机数据一律落 <数据目录>（%APPDATA%），绝不落应用文件夹（AGENTS.md 的硬约定）。 */
/* 截图缓存的内核抽在根目录 shots-cache.js（内容寻址 + 引用回收 + 淘汰）：那套行为是本需求的
   核心，独立成模块才能在 test/smoke-app-shots-cache.js 里**真跑**（两个应用共用一张图、
   删一个留一个、清空、淘汰），不必为它起 Electron。这里只把三个动作挂到 IPC 上。 */
const shotsCache = require("./shots-cache").createShotsCache({ dataDir: DATA() });

ipcMain.handle("store:shotsPut", (e, opts) => {
  try {
    const o = opts || {};
    return shotsCache.put(String(o.appId || ""), o.items);
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

ipcMain.handle("store:shotsList", (e, opts) => {
  try {
    return shotsCache.list(!!(opts && opts.withData));
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

ipcMain.handle("store:shotsClear", (e, opts) => {
  try {
    return shotsCache.clear(String((opts && opts.appId) || ""));
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

/* 打开存档目录（工作流 save 文件夹） */
ipcMain.handle("storage:open", () => {
  try {
    const dir = mk(join(DATA(), "save"));
    shell.openPath(dir);
    return { ok: true, path: dir };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
});

function copyDirRecursive(src, dest) {
  mk(dest);
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    const s = join(src, ent.name);
    const d = join(dest, ent.name);
    if (ent.isDirectory()) copyDirRecursive(s, d);
    else fs.copyFileSync(s, d);
  }
}

function writeDataRootPointer(dataPath) {
  mk(APP_DATA_ROOT);
  if (!dataPath) {
    try {
      fs.unlinkSync(DATA_ROOT_POINTER);
    } catch {}
    return;
  }
  writeJson(DATA_ROOT_POINTER, { path: dataPath });
}

/* 应用目录（渲染层事实库守卫用）：app.getAppPath() 与 exe 所在目录。
   渲染层解析事实库路径后用它与主进程 factLibDirOf 做**同口径**拒绝判定。 */
ipcMain.handle("app:dirs", () => {
  try {
    return {
      ok: true,
      appPath: APP_DIRS[0] || "",
      exeDir: APP_DIRS[1] || "",
      dirs: APP_DIRS.slice(),
    };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

/* 配置数据目录（config.json / API Key / 工作流等）；更改后需重启 */
ipcMain.handle("data:getRoot", () => {
  try {
    const def = defaultDataDir();
    const cur = DATA();
    const override = process.env.MTNODE_DATA_DIR ? null : readDataRootOverride();
    return {
      ok: true,
      path: cur,
      defaultPath: def,
      isCustom: !!(override && path.resolve(override) !== path.resolve(def)),
      envLocked: !!process.env.MTNODE_DATA_DIR,
    };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

ipcMain.handle("data:setRoot", async (e, opts) => {
  try {
    if (process.env.MTNODE_DATA_DIR) {
      return {
        ok: false,
        error: I18n.t("当前由环境变量 MTNODE_DATA_DIR 指定数据目录，无法在设置中更改"),
      };
    }
    const o = opts || {};
    const migrate = o.migrate !== false;
    let next = o.path == null ? "" : String(o.path).trim();
    if (!next) {
      writeDataRootPointer(null);
      return { ok: true, path: defaultDataDir(), needsRestart: true, reset: true };
    }
    if (!path.isAbsolute(next)) {
      return { ok: false, error: I18n.t("请选择绝对路径") };
    }
    next = path.resolve(next);
    const cur = path.resolve(DATA());
    if (next === cur) {
      return { ok: true, path: cur, needsRestart: false, unchanged: true };
    }
    mk(next);
    try {
      fs.accessSync(next, fs.constants.W_OK);
    } catch {
      return { ok: false, error: I18n.t("目录不可写") };
    }
    const destCfg = join(next, "config.json");
    if (migrate && !fs.existsSync(destCfg) && fs.existsSync(join(cur, "config.json"))) {
      try {
        copyDirRecursive(cur, next);
      } catch (err) {
        return {
          ok: false,
          error:
            I18n.t("复制现有配置失败：") + ((err && err.message) || String(err)),
        };
      }
    }
    writeDataRootPointer(next);
    return { ok: true, path: next, needsRestart: true };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

ipcMain.handle("data:openRoot", () => {
  try {
    const dir = mk(DATA());
    shell.openPath(dir);
    return { ok: true, path: dir };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

/* 这一轮退出是「重启应用」引起的：app.relaunch() 会在本进程退出前就把新实例拉起来，
   而退出瞬间交换要 rename 的正是新实例刚打开的那个安装目录 —— 两条撞一起只会两边都失败，
   所以 before-quit 里那一轮不交换（更新只留给用户点「立即重启」；本项这一轮退出从来不算批准）。 */
let quitForRelaunch = false;
ipcMain.handle("app:relaunch", () => {
  quitForRelaunch = true;
  app.relaunch();
  app.quit();
  return { ok: true };
});

/* ── 「重新编译并重启」自更新按钮（状态栏右下角，仅打包版 + 账号 ms2308）────────────
   为什么不能在本进程里编译：electron-builder 打包前会清空并重写 dist\win-unpacked，
   而应用此刻正跑在那份产物里 —— 必须先把应用关掉，编译才能进行。
   所以整条链交给一只**脱离本进程**的控制台窗里的 scripts\agent-rebuild.cmd：
   它先等本进程（--wait-pid）真的退出，再杀残留 / 编译 / 拉起新 exe。
   进程脱离用 `cmd /c start ...`：Node 的 detached 只给 DETACHED_PROCESS（没有控制台、
   也就没有窗口），而用户要求能看见编译输出，`start` 才会新开一只可见控制台窗；
   窗口的父进程是那只一次性 cmd，不是本进程，所以 app.quit() 不会把它带走。
   编译失败时脚本自己 pause 留窗（日志在 <数据目录>\logs\rebuild-*.log），
   旧 exe 还在就把旧版拉起来，人不会剩下一片黑屏。 */
function selfRebuildDirs() {
  const out = [];
  const push = (p) => {
    try {
      if (!p) return;
      const abs = path.resolve(String(p));
      if (out.indexOf(abs) < 0) out.push(abs);
    } catch (_) {}
  };
  /* 显式覆盖（开发机把源码放别处时用） */
  push(process.env.MTNODE_DEV_ROOT);
  /* 开发态：__dirname 就是仓库根 */
  push(__dirname);
  /* 打包态：<仓库根>\dist\win-unpacked\resources\app.asar → 上四级回仓库根 */
  push(path.resolve(__dirname, "..", "..", "..", ".."));
  /* 同一条链的第二算法：从 exe 反推（<仓库根>\dist\win-unpacked\MTNodeAIO.exe） */
  try {
    push(path.resolve(process.execPath, "..", "..", ".."));
  } catch (_) {}
  return out;
}
function selfRebuildScript() {
  for (const root of selfRebuildDirs()) {
    const script = path.join(root, "scripts", "agent-rebuild.cmd");
    try {
      if (fs.existsSync(script)) return { root, script };
    } catch (_) {}
  }
  return null;
}
ipcMain.handle("app:selfRebuildInfo", () => {
  const hit = selfRebuildScript();
  return {
    ok: !!hit,
    packaged: !!app.isPackaged,
    available: !!hit && !!app.isPackaged,
    root: hit ? hit.root : "",
    script: hit ? hit.script : "",
    logDir: path.join(DATA(), "logs"),
  };
});
ipcMain.handle("app:selfRebuild", () => {
  /* 开发态一律拒绝：npm start 下杀 electron.exe 会把整棵 dev 树（含当前会话）一起带走 */
  if (!app.isPackaged)
    return { ok: false, error: I18n.t("开发态不提供重新编译（会连当前调试进程一起杀掉）") };
  const hit = selfRebuildScript();
  if (!hit)
    return { ok: false, error: I18n.t("找不到 scripts\\agent-rebuild.cmd（源码目录不在预期位置）") };
  const logDir = path.join(DATA(), "logs");
  /* 启动握手：脚本一跑起来就 touch 这个文件。spawn 成功只说明 cmd.exe 起来了，
     控制台窗若没开成，应用一退就什么都不会发生 —— 那正是「点了按钮、应用关了、
     再也没回来」的一半来源。所以只有拿到握手才允许退出。 */
  const ackFile = path.join(logDir, "rebuild-ack-" + process.pid + ".txt");
  try {
    fs.mkdirSync(logDir, { recursive: true });
    fs.rmSync(ackFile, { force: true });
  } catch (_) {}
  const { spawn } = require("child_process");
  /* 内层引号成对套住：cmd /c ""<script>" --wait-pid <pid> --ack "<file>""（cmd 只剥最外一层） */
  const inner =
    '"' + hit.script + '" --wait-pid ' + process.pid + ' --ack "' + ackFile + '"';
  const cmdline = 'start "MTNode Rebuild" cmd.exe /c "' + inner + '"';
  return new Promise((resolve) => {
    let done = false;
    const fail = (msg) => {
      if (done) return;
      done = true;
      resolve({ ok: false, error: msg });
    };
    let child = null;
    try {
      child = spawn("cmd.exe", ["/c", cmdline], {
        cwd: hit.root,
        detached: true,
        stdio: "ignore",
        windowsHide: false,
        windowsVerbatimArguments: true,
      });
    } catch (err) {
      fail((err && err.message) || String(err));
      return;
    }
    child.on("error", (err) => fail((err && err.message) || String(err)));
    /* 只有**真的起来了**才让应用退出：拉起失败时应用留在原地，错误照常回给渲染层 */
    child.on("spawn", () => {
      if (done) return;
      const startedAt = Date.now();
      const timer = setInterval(() => {
        if (done) {
          clearInterval(timer);
          return;
        }
        let ready = false;
        try {
          ready = fs.existsSync(ackFile);
        } catch (_) {}
        if (ready) {
          clearInterval(timer);
          done = true;
          try {
            child.unref();
          } catch (_) {}
          setTimeout(() => {
            try {
              app.quit();
            } catch (_) {}
          }, 500);
          resolve({ ok: true, script: hit.script, pid: process.pid, logDir });
          return;
        }
        if (Date.now() - startedAt > 10000) {
          clearInterval(timer);
          fail(I18n.t("编译窗没有起来（10 秒内没收到脚本启动信号），已取消退出"));
        }
      }, 150);
    });
    /* 兜底：4 秒内连 cmd 都没 spawn 时不要永久挂住渲染层 */
    setTimeout(() => fail(I18n.t("拉起编译窗超时：系统没有响应 start 命令")), 4000);
  });
});

/* GIF 帧动画编码：frames = [{data: ArrayBuffer(RGBA), w, h}]；alpha=0 像素透明 */
ipcMain.handle("gif:make", (e, { wfId, name, frames, delay }) => {
  try {
    const { GIFEncoder, quantize, applyPalette } = gifenc();
    const encoder = GIFEncoder();
    for (const f of frames || []) {
      const data = new Uint8ClampedArray(f.data);
      const palette = quantize(data, 255, {
        format: "rgba4444",
        oneBitAlpha: true,
      });
      const index = applyPalette(data, palette, "rgba4444");
      let transp = -1;
      for (let i = 0; i < palette.length; i++) {
        if (palette[i][3] === 0) {
          transp = i;
          break;
        }
      }
      if (transp >= 0) {
        for (let p = 0; p < index.length; p++) {
          if (data[p * 4 + 3] === 0) index[p] = transp;
        }
        encoder.writeFrame(index, f.w, f.h, {
          palette,
          delay: delay || 160,
          transparent: true,
          transparentIndex: transp,
        });
      } else {
        encoder.writeFrame(index, f.w, f.h, { palette, delay: delay || 160 });
      }
    }
    encoder.finish();
    const gif = encoder.bytes();
    const dest = join(
      assetDir(wfId),
      String(name).replace(/[^\w.-]/g, "_") + ".gif",
    );
    fs.writeFileSync(dest, Buffer.from(gif));
    return { ok: true, path: dest, frames: (frames || []).length };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
});

/* ---------------- IPC：AI 接口调用（主进程发起，无 CORS 限制） ---------------- */

/* 中转 401 的标记前缀在文案最前面（store-saas/relay.mjs 写入）：命中即认定为
   「中转凭据失效」，清凭据 + 播 authChanged，并把标记从给用户看的文案里去掉。 */
function relayAuthFailure(provider, status, j, text) {
  const raw =
    (j && j.error && (j.error.message || String(j.error))) ||
    String(text || "");
  if (String(raw).indexOf(RELAY_AUTH_MARK) < 0) return false;
  return relayAuthFailed({ provider, status, body: String(raw) });
}
/* 给用户看的错误文案（**所有抛错路径的唯一出口**）：
   中转凭据失效的那一支收敛成一句「无效的 API Key」——用户口径：中转 Key 由客户端自己领、
   撞 401 自己换票重发（见 ensureRelayCredential），真救不回来只该看到这一句人话，
   而不是上游那一大段 `401: {"message":"MTNODE_RELAY_AUTH 中转 Key 已失效…","code":"invalid_api_key"}`。
   relayAuth 可以是 relayAuthFailure 的返回值：true = 凭据失效（已清票、调用方会补票重试）、
   "marked" = 服务端 5xx 也带了这个内部标记（凭据没动，但标记不该给用户看）。
   别的错误（上游限流、模型不存在、断网…）照旧原样透出，不掩盖真实原因。 */
function apiErrUser(status, j, text, relayAuth) {
  const raw = String(
    (j && j.error && (j.error.message || String(j.error))) || text || "",
  );
  if (relayAuth || raw.indexOf(RELAY_AUTH_MARK) >= 0) return I18n.t("无效的 API Key");
  return apiErr(status, j, text);
}
function apiErr(status, j, text) {
  const msg = j && j.error && (j.error.message || String(j.error));
  if (msg) return `HTTP ${status}：${String(msg).slice(0, 300)}`;
  const t = String(text || "").slice(0, 300);
  return `HTTP ${status}${t ? "：" + t : ""}`;
}

/* 运行中请求的中止：key -> Set<request> */
const activeRequests = new Map();
function registerRequest(key, req) {
  if (!key) return;
  let s = activeRequests.get(key);
  if (!s) {
    s = new Set();
    activeRequests.set(key, s);
  }
  s.add(req);
  req.on("close", () => {
    s.delete(req);
    if (!s.size) activeRequests.delete(key);
  });
}
ipcMain.handle("api:abort", (e, key) => {
  if (key) {
    const s = activeRequests.get(key);
    if (s) for (const req of [...s]) req.destroy(new Error(I18n.t("请求已中止")));
    try {
      videoApi.abortVideoTask(key);
    } catch {}
  }
  return { ok: true };
});

/* 使用 http/https 直接发请求：每次新建连接（Connection: close），
   避免 keep-alive 池中半开连接导致的下一次请求长时间挂起；
   超时覆盖整个请求（含响应体读取）。
   timeoutMs 传 0 = 不设时限：生图这类耗时不定的长任务用它，
   要停可点节点上的 ■ 停止（走 activeRequests 中止），不靠超时兜底。 */
function effectiveTimeout(timeoutMs) {
  const t = Number(timeoutMs);
  return Number.isFinite(t) && t > 0 ? t : 0;
}

/* ═══════════════ 请求三档超时（连接 / 首字节 / 分块空闲） ═══════════════
   对标 OpenCode 的 provider 配置：服务商记录可带 timeoutConnect / timeoutHeader /
   timeoutChunk（毫秒），分别管「建立连接」「首个响应字节」「响应数据分块之间的空闲」。
   数值来源优先级：渲染层随 spec 显式下发的字段 > 服务商对象上的字段 > 缺省 300000。
   缺省值与老行为对齐（文本请求过去是整档 180000，现在三档各自 300000）；
   timeoutMs 传 0 的调用（生图 / 取回生成结果）仍是不设时限，一个定时器都不挂。 */
const TIMEOUT_DEFAULT_MS = 300000;
/* 三档的名字（报错用；与渲染层 app-model-kind.js 的同名常量各自独立） */
const TIMEOUT_TIER_LABEL = {
  connect: "连接超时",
  header: "首字节超时",
  chunk: "分块超时",
};
function timeoutTierMs(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : TIMEOUT_DEFAULT_MS;
}
/* 从若干来源对象（spec / provider）里取三档数值：先命中先赢，取不到用缺省 */
function timeoutTiersOf() {
  const srcs = Array.prototype.slice.call(arguments).filter(Boolean);
  const pick = (k) => {
    for (const s of srcs) {
      const n = Number(s[k]);
      if (Number.isFinite(n) && n > 0) return Math.round(n);
    }
    return TIMEOUT_DEFAULT_MS;
  };
  return {
    connect: pick("timeoutConnect"),
    header: pick("timeoutHeader"),
    chunk: pick("timeoutChunk"),
  };
}
/* 三档看门狗：挂在 http/https 的 ClientRequest 上，任一档到点就回调 onTimeout(档位名)。
   阶段推进：建连 → 收到 socket connect ⇒ 首字节档；收到响应体第一块 ⇒ 分块空闲档
   （此后每来一块都重置，块与块之间超时才算超时）。
   返回 { noteData, stop } —— 调用方在 resolve / reject / 出错 / 中止的**每一条出口**都要
   stop()，否则定时器会泄漏（也可能是进程退出前的最后一次请求被挂着）。 */
function attachRequestWatchdog(req, tiers, onTimeout) {
  let timer = null;
  let phase = "connect";
  let stopped = false;
  const clearTimer = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };
  const stop = () => {
    stopped = true;
    clearTimer();
  };
  const arm = (name, ms) => {
    if (stopped) return;
    clearTimer();
    phase = name;
    timer = setTimeout(() => {
      timer = null;
      if (stopped) return;
      stopped = true;
      onTimeout(TIMEOUT_TIER_LABEL[name] || I18n.t("请求超时"));
    }, ms);
    /* Electron 主进程常驻，不需要 unref；但别让定时器成为进程退出的阻碍 */
    if (timer && typeof timer.unref === "function") timer.unref();
  };
  arm("connect", tiers.connect);
  try {
    req.on("socket", (s) => {
      if (!s || stopped) return;
      const toHeader = () => {
        if (!stopped && phase === "connect") arm("header", tiers.header);
      };
      /* 连接中的 socket：TCP 建好（connect）就进首字节档；已连接的复用 socket 直接进 */
      if (s.connecting) s.once("connect", toHeader);
      else toHeader();
    });
  } catch {}
  return {
    /* 响应体来了一块：首字节档 → 分块空闲档，块与块之间重置 */
    noteData: () => {
      if (!stopped) arm("chunk", tiers.chunk);
    },
    stop,
  };
}
/* 三档超时的统一报错：既有「请求超时」前缀 + 是哪一档，触发后 destroy 掉这次请求 */
function timeoutErrorOf(tierLabel) {
  return new Error(
    I18n.t("请求超时（{tier}）").replace("{tier}", String(tierLabel || "")),
  );
}

/* tiers = 三档超时（连接 / 首字节 / 分块空闲，见 timeoutTiersOf）；缺省即 300000。
   timeoutMs 传 0 = 不设时限（生图那条路），此时 tiers 不生效、也不挂任何定时器。 */
async function fetchJson(url, opts, timeoutMs = 180000, reqKey, tiers) {
  const u = new URL(url);
  const lib = u.protocol === "https:" ? https : http;
  const headers = Object.assign({ Connection: "close" }, opts.headers || {});
  let payload = null;
  if (opts.body instanceof FormData) {
    const boundary =
      "----MTNode" +
      Date.now().toString(36) +
      Math.random().toString(36).slice(2, 8);
    const parts = [];
    for (const [k, v] of opts.body.entries()) {
      if (typeof v === "string") {
        parts.push(
          Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`,
          ),
        );
      } else if (v && typeof v.arrayBuffer === "function") {
        const buf = Buffer.from(await v.arrayBuffer());
        parts.push(
          Buffer.from(
            `--${boundary}\r\nContent-Disposition: form-data; name="${k}"; filename="${v.name || "file"}"\r\nContent-Type: ${v.type || "application/octet-stream"}\r\n\r\n`,
          ),
        );
        parts.push(buf);
        parts.push(Buffer.from("\r\n"));
      }
    }
    parts.push(Buffer.from(`--${boundary}--\r\n`));
    payload = Buffer.concat(parts);
    headers["Content-Type"] = "multipart/form-data; boundary=" + boundary;
    headers["Content-Length"] = payload.length;
  } else if (opts.body !== undefined && opts.body !== null) {
    payload = Buffer.from(
      typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body),
      "utf8",
    );
    headers["Content-Length"] = payload.length;
  }
  return new Promise((resolve, reject) => {
    const req = lib.request(
      u,
      { method: opts.method || "GET", headers },
      (res) => {
        const chunks = [];
        res.on("data", (c) => {
          if (wd) wd.noteData();
          chunks.push(c);
        });
        res.on("end", () => {
          if (wd) wd.stop();
          const text = Buffer.concat(chunks).toString("utf8");
          let j = null;
          try {
            j = JSON.parse(text);
          } catch {}
          resolve({ status: res.statusCode, j, text });
        });
        res.on("error", (e) => {
          if (wd) wd.stop();
          reject(e);
        });
      },
    );
    /* timeoutMs 传 0 = 不设时限（生图 / 取回生成结果那条路），一个定时器都不挂。
       没显式给 tiers 的调用（校验 Key / 读模型列表 / 查余额这类元信息请求）沿用自己那一档
       时限当三档的兜底 —— 人家的本意就是「这个请求最多等这么久」。 */
    const tmoJson = effectiveTimeout(timeoutMs);
    const wd = tmoJson
      ? attachRequestWatchdog(
          req,
          tiers ||
            timeoutTiersOf({
              timeoutConnect: tmoJson,
              timeoutHeader: tmoJson,
              timeoutChunk: tmoJson,
            }),
          (tierLabel) => req.destroy(timeoutErrorOf(tierLabel)),
        )
      : null;
    req.on("error", (e) => {
      if (wd) wd.stop();
      reject(e);
    });
    req.on("close", () => {
      if (wd) wd.stop();
    });
    if (reqKey) registerRequest(reqKey, req);
    if (payload) req.write(payload);
    req.end();
  });
}

async function fetchRaw(url, timeoutMs = 60000, reqKey) {
  const u = new URL(url);
  const lib = u.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    const req = lib.request(
      u,
      { method: "GET", headers: { Connection: "close" } },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () =>
          resolve({ status: res.statusCode, buf: Buffer.concat(chunks) }),
        );
        res.on("error", (e) => reject(e));
      },
    );
    const tmoRaw = effectiveTimeout(timeoutMs);
    if (tmoRaw)
      req.setTimeout(tmoRaw, () =>
        req.destroy(new Error(I18n.t("下载图像超时"))),
      );
    req.on("error", (e) => reject(e));
    if (reqKey) registerRequest(reqKey, req);
    req.end();
  });
}

/* gpt-image-2-vip 支持的全部 size 档位（含 auto） */
const GPT_IMAGE_SIZES = [
  "auto",
  "1280x1280",
  "848x1280",
  "1280x848",
  "960x1280",
  "1280x960",
  "1024x1280",
  "1280x1024",
  "720x1280",
  "1280x720",
  "1280x544",
  "2048x2048",
  "1360x2048",
  "2048x1360",
  "1536x2048",
  "2048x1536",
  "1632x2048",
  "2048x1632",
  "1152x2048",
  "2048x1152",
  "2048x864",
  "2880x2880",
  "2336x3520",
  "3520x2336",
  "2480x3312",
  "3312x2480",
  "2560x3216",
  "3216x2560",
  "2160x3840",
  "3840x2160",
  "3840x1632",
];

/* 兼容 base64 带/不带 data: 前缀 */
function normB64(v) {
  if (typeof v !== "string") return null;
  if (v.startsWith("data:")) {
    const i = v.indexOf(",");
    return i >= 0 ? v.slice(i + 1) : v;
  }
  return v;
}

/* 读取参考图并缩放到不超过 API_REF_IMAGE_MAX_DIM（等比）后再发 API。无法解码或已达标时原样返回。
   native=true：透明图差分抠图的锚定参考图（第 1 通道基准），按原尺寸下发，
   仅在体积超过上限时兜底压到 API_MATTE_REF_MAX_DIM。 */
function shrinkImageForApi(p, native) {
  const raw = fs.readFileSync(p);
  const ext = String(path.extname(p)).slice(1).toLowerCase() || "png";
  if (native && raw.length <= API_MATTE_REF_NATIVE_MAX_BYTES)
    return { buf: raw, ext };
  return shrinkImageBuffer(
    raw,
    ext,
    native ? API_MATTE_REF_MAX_DIM : API_REF_IMAGE_MAX_DIM,
  );
}

/* 本地图像文件的实际像素尺寸（读不出 / 解不开返回 null，不抛错） */
function imagePixelDims(p) {
  try {
    if (!p || !fs.existsSync(p)) return null;
    const img = nativeImage.createFromPath(String(p));
    if (!img || img.isEmpty()) return null;
    const { width, height } = img.getSize();
    return width > 0 && height > 0 ? { w: width, h: height } : null;
  } catch {
    return null;
  }
}

/* 把「第 1 通道实际返回的像素尺寸」钉成 size 档位：两通道同宽同高是差分的前提。
   auto（以及接口偷偷换了分辨率的情况）会让两通道各自挑尺寸，
   下游对齐只能把图非等比铺满 → 又糊又错位。先要精确命中档位，否则取
   「长宽比最接近、其次面积最接近」的档位（长宽比权重高于面积权重）。 */
function gptImageSizeForDims(w, h) {
  if (!(w > 0 && h > 0)) return "";
  const tiers = GPT_IMAGE_SIZES.filter((s) => s !== "auto");
  const exact = w + "x" + h;
  if (tiers.includes(exact)) return exact;
  let best = "";
  let bestScore = Infinity;
  for (const s of tiers) {
    const m = /^(\d+)x(\d+)$/.exec(s);
    if (!m) continue;
    const tw = Number(m[1]);
    const th = Number(m[2]);
    const score =
      Math.abs(Math.log(tw / th / (w / h))) * 10 +
      Math.abs(Math.log((tw * th) / (w * h)));
    if (score < bestScore) {
      bestScore = score;
      best = s;
    }
  }
  return best;
}

/* 思考预留（token）：显式开思考时，「思考 + 正文」共用池子里留给思考的那一份。
   与下面的 applyTextThinkingEffort 认同一套档位；off / 不传（= 不下发 thinking）/ 「无」恒为 0，
   调用方没给 maxTokens 时也用不到（不下发 max_tokens 就不存在被截断的正文）。 */
function textThinkingHeadroom(effort) {
  const e = String(effort == null ? "" : effort)
    .trim()
    .toLowerCase();
  if (!e || e === "off" || e === "无") return 0;
  if (e === "max" || e === "xhigh") return 16384;
  if (e === "low" || e === "minimal" || e === "none") return 4096;
  /* high / medium / 其它非 off 值（applyTextThinkingEffort 同样按 high 落） */
  return 8192;
}

/* 文本模型思考强度 → Chat Completions 字段（映射方式参考 dsh-llm-deepseek）：
   - off / 无 → thinking.type = disabled，且不发送 reasoning_effort（关闭思考）
   - low / high / max → thinking.type = enabled + reasoning_effort
   - medium / xhigh → high；legacy none / minimal → low（旧数据兼容） */
function applyTextThinkingEffort(body, effort) {
  const raw = String(effort == null ? "" : effort)
    .trim()
    .toLowerCase();
  if (!raw) return;
  let e = raw;
  if (e === "medium" || e === "xhigh") e = "high";
  if (e === "none" || e === "minimal") e = "low";
  if (e === "无") e = "off";
  if (e === "off") {
    body.thinking = { type: "disabled" };
    delete body.reasoning_effort;
    return;
  }
  body.thinking = { type: "enabled" };
  if (e === "low" || e === "high" || e === "max") body.reasoning_effort = e;
  else body.reasoning_effort = "high";
}

/* ── gpt-image-2 图像参数：quality / background / mask（蒙版局部重绘）────────
   quality    只接受官方六个枚举值。旧版 DALL·E 的 standard / hd 不要传：不同渠道下
              有时 400（invalid_value）、有时被静默忽略按 auto 计费（费用不可控）。
   background transparent / opaque / auto；传 transparent 时 output_format 必须是
              png（配 jpeg 会 400）。编辑接口的透明是「重绘去背」，不是精确抠像。
   mask       仅对第 1 张 image 生效，须与原图同尺寸、带 alpha 通道的 PNG（<4MB）。
              语义：**透明区域 = 允许模型编辑**，不透明区域 = 尽量保留原图。
   参考：OpenAI 兼容图像服务的 gpt-image 系列文档（编辑 / 蒙版局部重绘两节）        */
const GPT_IMAGE_QUALITIES = ["low", "medium", "high", "xhigh", "max", "auto"];
const GPT_IMAGE_BACKGROUNDS = ["transparent", "opaque", "auto"];
function apiQualityOf(v) {
  const s = String(v == null ? "" : v)
    .trim()
    .toLowerCase();
  return GPT_IMAGE_QUALITIES.includes(s) ? s : "";
}
function apiBackgroundOf(v) {
  const s = String(v == null ? "" : v)
    .trim()
    .toLowerCase();
  return GPT_IMAGE_BACKGROUNDS.includes(s) ? s : "";
}
/* 蒙版路径校验（只认存在的文件）。蒙版与原图的尺寸归一不在这一步做：
   下发前由 multipartParts 按 image[0] 的归一尺寸重采样 + 重编码 RGBA PNG（见 normalizeMaskRgba）。 */
function apiMaskPathOf(v) {
  const s = String(v == null ? "" : v).trim();
  return s && fs.existsSync(s) ? s : "";
}
/* gpt-image-2 自定义尺寸约束：宽高都是 16 的倍数、最长边 ≤ 3840、长宽比 ≤ 3:1、
   总像素 655,360–8,294,400（见上文参考文档「尺寸参数」）。 */
function gptImageSizeOk(w, h) {
  if (!(w > 0 && h > 0)) return false;
  if (w % 16 || h % 16) return false;
  if (Math.max(w, h) > 3840) return false;
  if (Math.max(w, h) / Math.min(w, h) > 3) return false;
  const px = w * h;
  return px >= 655360 && px <= 8294400;
}
/* 参考图「实际下发」的像素尺寸：native 通路原尺寸下发，只有超过体积上限才按上限等比缩小
   （与 shrinkImageForApi 同一口径）；读不出尺寸返回 null。 */
function apiSentImageDims(p, native) {
  const d = imagePixelDims(p);
  if (!d) return null;
  if (native) {
    /* 与 shrinkImageForApi 同口径：体积没超上限就是原尺寸原样下发（不缩放）。
       量不出体积（stat 失败）也按原尺寸算 —— 读不出文件时真正的读盘那步会直接报错。 */
    let bytes = 0;
    try {
      bytes = fs.statSync(p).size;
    } catch {
      return d;
    }
    if (bytes <= API_MATTE_REF_NATIVE_MAX_BYTES) return d;
  }
  const maxDim = native ? API_MATTE_REF_MAX_DIM : API_REF_IMAGE_MAX_DIM;
  if (!(d.w > maxDim || d.h > maxDim)) return d;
  const s = Math.min(maxDim / d.w, maxDim / d.h);
  return { w: Math.max(1, Math.round(d.w * s)), h: Math.max(1, Math.round(d.h * s)) };
}
/* ── 蒙版通路：下发前把 image[0] 与 mask 归一（像素 + RGBA PNG 口径）────────
   接口侧两条硬口径：① 原图与蒙版必须同尺寸 —— 差 1 像素即报错或错位；
   ② gpt-image-2 的 size / 输入图受「16 倍数、最长边 ≤3840、长宽比 ≤3:1、
   总像素 655,360–8,294,400」约束，原图不达标时服务端会自己重排输入图，
   蒙版按原图像素描出来的空间对应关系随之失效（表现为整张被重绘、蒙版形同没开）。
   所以带蒙版时：先把 image[0] 归一成合法尺寸，再把蒙版按最近邻重采样到同尺寸，
   两者一起重编码成 RGBA PNG 下发，size 再钉成归一后的像素（见 apiMaskSizeFor）。
   ⚠ nativeImage 的 toBitmap / createFromBitmap 在同一平台上互为逆运算（Windows 两端
   通道顺序一致）；蒙版语义只看 alpha 通道，通道序即便有差异也不影响「透明区=可编辑」。 */

/* gpt-image-2 自定义尺寸约束内最接近 w×h 的档位：16 倍数 / 最长边 ≤3840 / 长宽比 ≤3:1 /
   总像素 655,360–8,294,400。原图不达标时服务端会自己重排输入图，蒙版随之错位，
   所以带蒙版时必须由我们把 image[0] 与 mask 一起改到某个合法尺寸。
   做法是遍历所有合法的 16 倍数尺寸（每档长边 240 个候选），按「长宽比偏差权重远高于面积偏差」
   挑最近的 —— 比先缩放再取整稳：取整会把已经贴边的长宽比顶出 3:1
   （5000×1000 → 3024×1008 就是这种），直接被 gptImageSizeOk 判死。
   找不到合法候选返回 null（调用方退回原尺寸 / auto，不硬改）。 */
const gptMaskDimCache = new Map();
function gptImageLegalDims(w, h) {
  if (!(w > 0 && h > 0)) return null;
  if (gptImageSizeOk(w, h)) return { w, h };
  const key = w + "x" + h;
  if (gptMaskDimCache.has(key)) return gptMaskDimCache.get(key);
  const areaMin = 655360;
  const areaMax = 8294400;
  const maxSide = 3840;
  const r16 = (v) => {
    const n = Math.round(v / 16) * 16;
    return n >= 16 ? n : 0;
  };
  const best = { cost: Infinity, dims: null };
  const consider = (cw, ch) => {
    if (!gptImageSizeOk(cw, ch)) return;
    /* 长宽比偏差优先（×100），面积偏差只作同比例下的次级判据 */
    const dw = Math.abs(Math.log(cw / ch / (w / h)));
    const da = Math.abs(Math.log((cw * ch) / (w * h)));
    const cost = dw * 100 + da;
    if (cost < best.cost) {
      best.cost = cost;
      best.dims = { w: cw, h: ch };
    }
  };
  for (let cw = 16; cw <= maxSide; cw += 16) {
    /* 保持原图长宽比的候选；w*1.1892≈w*2^0.25 是「往上对齐一档」的补偿 */
    for (const target of [w, w * 1.1892]) {
      const ch = r16((cw * h) / target);
      if (ch && ch <= maxSide) consider(cw, ch);
    }
    /* 贴着 3:1 与总像素上下限的候选：极端宽高比时唯一能命中的就是这几档 */
    const hRatio = r16(cw / 3);
    if (hRatio) consider(cw, hRatio);
    const hAreaMin = r16(areaMin / cw);
    if (hAreaMin) consider(cw, hAreaMin);
    const hAreaMax = r16(areaMax / cw);
    if (hAreaMax) consider(cw, hAreaMax);
  }
  const dims = best.dims || null;
  gptMaskDimCache.set(key, dims);
  return dims;
}

/* 带蒙版时 image[0] 的**下发尺寸**：始终先算归一尺寸（读不出尺寸退回 null）。 */
function apiSentImageDimsMask(p) {
  const d = imagePixelDims(p);
  if (!d) return null;
  return gptImageLegalDims(d.w, d.h) || d;
}

/* 蒙版最近邻重采样到 tw×th。官方要求原图与蒙版同尺寸（差 1 像素即报错 / 错位）：
   蒙版是「透明 / 不透明」二值语义，这里一律最近邻（不做插值，避免边界被糊成半透明）。 */
function nearestResizeRgba(src, sw, sh, tw, th) {
  const out = Buffer.alloc(tw * th * 4);
  const st = sw * 4;
  const dt = tw * 4;
  for (let y = 0; y < th; y++) {
    const sy = Math.min(sh - 1, Math.floor((y * sh) / th));
    for (let x = 0; x < tw; x++) {
      const sx = Math.min(sw - 1, Math.floor((x * sw) / tw));
      out[dt * y + x * 4] = src[st * sy + sx * 4];
      out[dt * y + x * 4 + 1] = src[st * sy + sx * 4 + 1];
      out[dt * y + x * 4 + 2] = src[st * sy + sx * 4 + 2];
      out[dt * y + x * 4 + 3] = src[st * sy + sx * 4 + 3];
    }
  }
  return out;
}

/* 归一后的 image[0] 字节：解码 →（必要时最近邻缩到 w×h）→ 重编码 RGBA PNG。
   源图本来就是同尺寸 PNG 时返回 null（无需重编码，直接原样下发）。 */
function normalizeImageRgba(srcPath, w, h) {
  const d = imagePixelDims(srcPath);
  if (!d) return null;
  if (d.w === w && d.h === h && /\.png$/i.test(String(srcPath))) return null;
  let raw;
  try {
    raw = fs.readFileSync(srcPath);
  } catch {
    return null;
  }
  let img;
  try {
    img = nativeImage.createFromBuffer(raw);
  } catch {
    return null;
  }
  if (!img || img.isEmpty()) return null;
  let bmp;
  try {
    bmp = img.toBitmap();
  } catch {
    return null;
  }
  if (!bmp || bmp.length !== d.w * d.h * 4) return null;
  if (d.w !== w || d.h !== h) bmp = nearestResizeRgba(bmp, d.w, d.h, w, h);
  try {
    const out = nativeImage.createFromBitmap(bmp, { width: w, height: h }).toPNG();
    return out && out.length ? out : null;
  } catch {
    return null;
  }
}

/* 归一后的蒙版字节：与 image[0] 的归一尺寸 w×h 同一份口径（尺寸不等按最近邻重采样），
   重编码 RGBA PNG。解不开 / 尺寸对不上返回 null（调用方回退，不静默产错图）。 */
function normalizeMaskRgba(srcPath, w, h) {
  let raw;
  try {
    raw = fs.readFileSync(srcPath);
  } catch {
    return null;
  }
  let img;
  try {
    img = nativeImage.createFromBuffer(raw);
  } catch {
    return null;
  }
  if (!img || img.isEmpty()) return null;
  const sz = img.getSize();
  const sw = sz.width || 0;
  const sh = sz.height || 0;
  if (!(sw > 0 && sh > 0)) return null;
  let bmp;
  try {
    bmp = img.toBitmap();
  } catch {
    return null;
  }
  if (!bmp || bmp.length !== sw * sh * 4) return null;
  if (sw !== w || sh !== h) bmp = nearestResizeRgba(bmp, sw, sh, w, h);
  try {
    const out = nativeImage.createFromBitmap(bmp, { width: w, height: h }).toPNG();
    return out && out.length ? out : null;
  } catch {
    return null;
  }
}

/* 带蒙版时的 size：**必须等于归一后 image[0] 的像素尺寸**。
   服务端是按 size 出图的：size 一旦与原图像素不同，它会先把输入图重排缩放再编辑，
   蒙版按原图像素画出来的空间对应关系就失效了 —— 实测表现为整张主体被重绘、蒙版形同没开
   （原图 1280×848 + 蒙版 1280×848 + size=1280x544：蒙版内/外主体的改动量一样大）。
   归一尺寸本身就是合法尺寸（见 gptImageLegalDims），所以这里不再退回 auto：
   宁可不要「非等比铺满」，也不要蒙版错位。读不出尺寸（null）才退回 auto。 */
function apiMaskSizeFor(p) {
  let path = "";
  try {
    path = p && typeof p === "object" ? String(p.path || "") : String(p == null ? "" : p);
  } catch {
    path = "";
  }
  if (!path) return "auto";
  const d = apiSentImageDimsMask(path);
  if (!d) return "auto";
  return gptImageSizeOk(d.w, d.h) ? d.w + "x" + d.h : "auto";
}

/* ── 请求形态 vs 服务商类型 ──
   spec.kind 才是「这次要干什么」（节点 / 应用宿主自己声明），provider.type 是**服务商级**的
   配置字段：同一个 OpenAI 兼容端点常常同时挂文本与图像模型，最常见的配置就是 text_openai
   （MTNode 中转服务卡也恒为 text_openai，模型形态由渲染层逐模型给出，见 app-model-kind.js）。
   所以图像请求只认「接口族」：显式 image_stability / image_mj 走各自专用端点，其余一律按
   OpenAI 兼容图像端点（/images/generations · /images/edits）发。
   以前这里直接按 provider.type 分派，配成 text_openai 的图像请求会抛
   「未知服务商类型：text_openai」—— 图像处理节点明明选好了图像模型，却因为这个服务商级
   字段名而失败。渲染层已按所选模型纠偏（providerForRequest），这里是最后一道兜底。 */
function effectiveProviderType(provider, kind) {
  const t = String((provider && provider.type) || "");
  if (kind === "video") {
    if (t.startsWith("video_")) return t;
    return "video_custom";
  }
  if (kind !== "image") return t;
  if (t === "image_stability" || t === "image_mj") return t;
  return "image_openai";
}

/* 是不是 OpenCode（含 Go 套餐）的推理端点：只有这家要求客户端带 x-opencode-session，
   缺了上游直接 400 MissingSessionID（实测：无头 400、带头 401，头是准入条件）。 */
function isOpencodeEndpoint(provider) {
  const base = String((provider && provider.baseUrl) || "").trim();
  if (!base) return false;
  let host = "";
  try {
    host = new URL(base).hostname.toLowerCase();
  } catch {
    return false;
  }
  return host === "opencode.ai" || host.endsWith(".opencode.ai");
}

/* 构建完整请求描述（预览与真实调用共用，保证一致）
   matteAnchor：透明图差分抠图的**第 2 通道**（images[0] / refImage 就是第 1 通道基准图）。
   该通路两条口径：① 参考图不缩放、原尺寸下发；② size 钉成基准图实际像素对应的档位，
   保证两通道同宽同高（差分不接受「非等比铺满」）。 */
function buildRequestSpec(
  provider,
  kind,
  model,
  prompt,
  texts,
  images,
  refImage,
  temperature,
  size,
  chatMessages,
  effort,
  matteAnchor,
  imgOpts,
  maxTokens,
) {
  const base = String(provider.baseUrl).trim().replace(/\/+$/, "");
  const reqType = effectiveProviderType(provider, kind);
  const auth = {
    /* 凭据统一走 providerAuthKey：中转卡读的就是卡上那串真票（见该函数的取值顺序） */
    Authorization: "Bearer " + providerAuthKey(provider),
    "Content-Type": "application/json",
  };
  /* OpenCode 端点缺 x-opencode-session 就 400。直连调用（节点 / 识图 / 应用宿主）手上
     没有会话对象，按服务商给一个恒定 id：稳定不变，才不会打乱上游的路由与提示缓存。 */
  if (isOpencodeEndpoint(provider)) {
    auth["x-opencode-session"] = "mtnode-" + String(provider.id || "default");
  }
  if (kind === "text") {
    const parts = [];
    /* 带图请求有两条路：节点侧给 images（下面自动拼多模态 parts，由 provider.vision 把关），
       或调用方已经拼好多模态 messages（应用宿主，见 apps-store.js 的 normContent）——
       后者在下面的 `chatMessages && chatMessages.length` 分支原样下发，这里不二次改写。 */
    if (provider.vision && images && images.length) {
      parts.push({ type: "text", text: prompt });
      for (const p of images) {
        const { buf, ext } = shrinkImageForApi(p);
        const mime =
          ext === "jpeg"
            ? "image/jpeg"
            : ext === "webp"
              ? "image/webp"
              : "image/png";
        parts.push({
          type: "image_url",
          image_url: {
            url: "data:" + mime + ";base64," + buf.toString("base64"),
          },
        });
      }
    } else {
      parts.push({ type: "text", text: prompt });
    }
    const messages =
      chatMessages && chatMessages.length
        ? chatMessages
        : [{ role: "user", content: parts }];
    const body = {
      model,
      messages,
      temperature: temperature == null ? 0.7 : temperature,
    };
    /* 可选输出上限（翻译等长文改写请求 / 应用宿主显式给的上限）：只在调用方显式给值时下发，
       且夹在合理区间，避免小值把译文截半句、大值把费用顶飞。
       **显式开思考时先给思考留预算**：max_tokens 是「思考 + 正文」共用的一个池子，
       调用方按「正文要多少」给的值（应用常给 1200 这种）会被思考吃光，正文只剩半截 JSON
       （应用侧就报「模型回复被输出上限截断，JSON 不完整」）。所以开思考时在调用方给的
       正文预算上再加一份思考预留，总上限仍夹 32768。 */
    const cap = Number(maxTokens);
    if (Number.isFinite(cap) && cap > 0) {
      const budget = Math.round(cap) + textThinkingHeadroom(effort);
      body.max_tokens = Math.max(256, Math.min(32768, budget));
    }
    /* DeepSeek V4：thinking 默认开启，附带 reasoning_effort */
    applyTextThinkingEffort(body, effort);
    return {
      method: "POST",
      url: base + "/chat/completions",
      headers: auth,
      body,
    };
  }
  if (reqType === "image_openai") {
    let sz = GPT_IMAGE_SIZES.includes(size) ? size : "2048x1360";
    /* 差分抠图第 2 通道：size 以第 1 通道基准图的**实际像素**为准。
       auto 是合法档位且会被原样复制进第 2 请求 —— 两通道各自挑分辨率，
       下游只能非等比铺满对齐；接口偷改分辨率时同理。 */
    const anchored = !!matteAnchor && !!(images && images.length);
    if (anchored) {
      const d = imagePixelDims(images[0]);
      const pin = d ? gptImageSizeForDims(d.w, d.h) : "";
      if (pin) sz = pin;
    }
    /* 质量 / 背景：只在节点显式选过时才下发（空 = 不传，交给服务商默认 auto） */
    const quality = apiQualityOf(imgOpts && imgOpts.quality);
    const background = apiBackgroundOf(imgOpts && imgOpts.background);
    /* 蒙版局部重绘：必须先有原图（mask 只对第一张 image 生效） */
    const maskPath =
      images && images.length ? apiMaskPathOf(imgOpts && imgOpts.maskPath) : "";
    /* 带蒙版：先把 image[0] 与 mask 归一（合法尺寸 + RGBA PNG），size 钉成归一后的像素，
       否则服务端会重排输入图，蒙版错位（见 gptImageLegalDims / apiMaskSizeFor） */
    let mask = "";
    if (maskPath) {
      sz = apiMaskSizeFor(maskPath);
      /* mask 在 multipart 里以对象下发（path = 蒙版文件，base = 第 1 张图）：
         multipartParts 据此把两者一起归一，保证「预览 = 真正下发」 */
      mask = { path: maskPath, base: images[0] };
    }
    if (images && images.length) {
      /* 带参考图：/images/edits multipart，多图按顺序 = prompt 中的图1/图2/… */
      const form = {
        model: model || "gpt-image-2-vip",
        prompt,
        size: sz,
        image: images.slice(),
      };
      if (quality) form.quality = quality;
      if (background) form.background = background;
      /* background=transparent 必须配 png（服务端收到 jpeg 会 400） */
      if (background === "transparent") form.output_format = "png";
      if (mask) form.mask = mask;
      return {
        method: "POST",
        url: base + "/images/edits",
        headers: { Authorization: auth.Authorization },
        body: { __multipart: form },
        /* multipart 里的参考图不缩放（见 sendMultipart）。
           带蒙版时**必须**原尺寸：蒙版按原图像素画，原图被缩过就与原图对不上。 */
        nativeRefImage: anchored || !!mask,
      };
    }
    /* 文生图：/images/generations */
    const gen = {
      model: model || "gpt-image-2-vip",
      prompt,
      size: sz,
      response_format: "b64_json",
    };
    if (quality) gen.quality = quality;
    if (background) gen.background = background;
    if (background === "transparent") gen.output_format = "png";
    return {
      method: "POST",
      url: base + "/images/generations",
      headers: auth,
      body: gen,
    };
  }
  if (reqType === "image_stability") {
    const form = { prompt, output_format: "png", aspect_ratio: "1:1" };
    if (model && model !== "core") form.model = model;
    if (refImage) form.image = refImage;
    return {
      method: "POST",
      url: base + "/v2beta/stable-image/generate/core",
      headers: {
        Authorization: auth.Authorization,
        Accept: "application/json",
      },
      body: { __multipart: form },
      /* 抠图第 2 通道：core 的 image 字段就是第 1 通道基准图，原尺寸下发。
         两通道走同一份 aspect_ratio（固定 1:1）→ 出图必然同宽同高，无需另钉档位。 */
      nativeRefImage: !!matteAnchor && !!refImage,
    };
  }
  if (reqType === "image_mj") {
    return {
      method: "POST",
      url: base,
      headers: auth,
      body: { prompt, api_key: provider.apiKey, model: model || "imagine" },
    };
  }
  throw new Error(I18n.t("未知服务商类型：") + provider.type);
}

/* 已下发字节的真实像素尺寸（预览里用它显示「真正发出去的那份有多大」，读不出返回 null） */
function bufferPixelDims(buf) {
  try {
    const img = nativeImage.createFromBuffer(buf);
    if (!img || img.isEmpty()) return null;
    const { width, height } = img.getSize();
    return width > 0 && height > 0 ? { w: width, h: height } : null;
  } catch {
    return null;
  }
}

/* multipart 表单 → 逐字段的分片列表。**sendMultipart（真正发请求）与 api:preview（请求预览）
   共用同一份实现**：预览里看到的就是真正下发的输入 —— 同一字段顺序、同一文件名、同一份字节。
   每片：{ name, buf, filename, path }（文件字段）或 { name, value }（普通字段）。
   soft=true（预览用）：文件读不出时不抛错，退化成 { name, path, error }，别让整个预览报错。
   带蒙版（form.mask 是对象 { path, base }）时走蒙版分支：image[0] 与 mask 一起归一
   （同尺寸 + RGBA PNG），保证接口要求的「原图与蒙版同尺寸」不靠运气。 */
function multipartParts(form, nativeRefImage, soft) {
  const parts = [];
  const maskOpt =
    form && form.mask && typeof form.mask === "object" ? form.mask : null;
  const maskPaths = new Set();
  if (maskOpt && maskOpt.path) maskPaths.add(String(maskOpt.path));
  if (maskOpt && maskOpt.base) maskPaths.add(String(maskOpt.base));
  const readFile = (p) => {
    try {
      return shrinkImageForApi(p, nativeRefImage);
    } catch (e) {
      if (!soft) throw e;
      return { error: e && e.message ? e.message : String(e) };
    }
  };
  /* 蒙版通路下「第 1 张图」的归一字节：尺寸 = 与 size 同一份口径（apiSentImageDimsMask），
     字节 = RGBA PNG。归一失败（解不开 / 尺寸读不出）返回 null，调用方退回原有缩放口径，
     绝不静默产错图。 */
  const imageNormOf = (p) => {
    const d = apiSentImageDimsMask(p);
    if (!d || !(d.w > 0 && d.h > 0)) return null;
    const buf = normalizeImageRgba(p, d.w, d.h);
    return buf ? { buf, w: d.w, h: d.h } : null;
  };
  for (const [k, v] of Object.entries(form || {})) {
    if (Array.isArray(v)) {
      let i = 1;
      let baseImage = null;
      let baseNormErr = "";
      for (const p of v) {
        if (!p) continue;
        /* 第 1 张图在蒙版通路下归一：尺寸与 size 同源，且与下面的 mask 同尺寸 */
        if (i === 1 && maskPaths.has(String(p))) {
          const n = imageNormOf(p);
          if (n) {
            parts.push({
              name: k,
              buf: n.buf,
              filename: "ref" + i + ".png",
              path: String(p),
            });
            baseImage = { w: n.w, h: n.h };
            i++;
            continue;
          }
          baseNormErr = I18n.t("蒙版归一失败：无法解码第 1 张参考图");
        }
        const r = readFile(p);
        if (r.error) parts.push({ name: k, path: String(p), error: r.error });
        else
          parts.push({
            name: k,
            buf: r.buf,
            filename: "ref" + i + "." + r.ext,
            path: String(p),
          });
        i++;
      }
      if (baseImage) form.__maskBaseDims = baseImage;
      if (baseNormErr) {
        if (!soft) throw new Error(baseNormErr);
        parts.push({
          name: k,
          path: String((form.image && form.image[0]) || ""),
          error: baseNormErr,
        });
      }
      continue;
    }
    if (k === "mask" && maskOpt) {
      /* 蒙版：按 base 的归一尺寸最近邻重采样 + 重编码 RGBA PNG，与 image[0] 严格同尺寸 */
      const bd = form.__maskBaseDims || null;
      let buf = null;
      let err = "";
      if (!bd) {
        err = I18n.t("蒙版归一失败：读不出第 1 张图的尺寸");
      } else {
        try {
          buf = normalizeMaskRgba(maskOpt.path, bd.w, bd.h);
        } catch {
          buf = null;
        }
        if (!buf) err = I18n.t("蒙版归一失败：无法解码蒙版或尺寸不匹配");
      }
      if (err) {
        if (!soft) throw new Error(err);
        parts.push({ name: k, path: String(maskOpt.path), error: err });
      }
      else
        parts.push({
          name: k,
          buf,
          filename: "mask.png",
          path: String(maskOpt.path),
        });
      continue;
    }
    if ((k === "image" || k === "mask") && typeof v === "string" && v) {
      /* 蒙版与参考图走同一缩放口径（同 maxDim、同源尺寸 ⇒ 同缩放比），保证与原图同尺寸 */
      const r = readFile(v);
      if (r.error) parts.push({ name: k, path: v, error: r.error });
      else
        parts.push({
          name: k,
          buf: r.buf,
          filename: (k === "mask" ? "mask." : "ref.") + r.ext,
          path: v,
        });
      continue;
    }
    parts.push({ name: k, value: String(v) });
  }
  return parts;
}

/* multipart 表单请求：image 字段支持字符串（单张）或数组（多张参考图，顺序=图1/图2/…）
   timeoutMs 传 0 = 不设时限（生图走这条）
   nativeRefImage：参考图不缩放原尺寸下发（透明图差分抠图的锚定通路，见 buildRequestSpec） */
async function sendMultipart(
  url,
  headers,
  form,
  timeoutMs = 180000,
  reqKey,
  nativeRefImage,
) {
  const fd = new FormData();
  for (const part of multipartParts(form, nativeRefImage)) {
    if (part.buf) fd.append(part.name, new Blob([part.buf]), part.filename);
    else fd.append(part.name, part.value);
  }
  return fetchJson(
    url,
    { method: "POST", headers, body: fd },
    timeoutMs,
    reqKey,
  );
}

/* 官方 DeepSeek 服务商的判据：默认播种的 id 是 "deepseek"，用户改过 id 时按官方域名认。
   两处用它：① checkProvider 拦「没 Key」时广播引导窗；② config:save 保住这条不可删的条目。 */
function isOfficialDeepseekProvider(p) {
  if (!p || typeof p !== "object") return false;
  if (String(p.id || "") === "deepseek") return true;
  try {
    return new URL(String(p.baseUrl || "")).hostname.toLowerCase().includes("deepseek");
  } catch {
    return false;
  }
}

/* 默认的官方 DeepSeek 服务商条目：与 config:load 的首装默认值、渲染层
   renderer/app-boot.js 的播种同源（flash 原生多模态 + pro 两只模型）。 */
function defaultOfficialDeepseekProvider() {
  return {
    id: "deepseek",
    name: "DeepSeek",
    type: "text_openai",
    baseUrl: "https://api.deepseek.com",
    apiKey: "",
    models: ["deepseek-flash", "deepseek-v4-pro"],
    vision: true,
  };
}

/* 中转此刻能不能顶上（与渲染层 renderer/app-deepseek-onboard.js 的 relayUsableNow 同口径）：
   盘上有那张中转卡 + 已登录且票在手（relayKeyStateNow）+ 余额 > 0 + 云端没置 blocked。
   checkProvider 的「去配 DeepSeek Key」广播据此让路：有可用中转的用户不该被引导窗挡住。 */
function relayUsableNow() {
  const card = relayCardOfDisk();
  if (!card) return false;
  const snap = card.relay && typeof card.relay === "object" ? card.relay : {};
  if (snap.blocked === true) return false;
  if (!(Number(snap.balanceYuan) > 0)) return false;
  try {
    const st = relayKeyStateNow();
    return !!(st && st.signedIn && st.has);
  } catch {
    return false;
  }
}

/* 「还没配 DeepSeek API Key」：渲染层据此弹图文引导窗（renderer/app-deepseek-onboard.js）。
   只广播一个 reason，绝不带任何 Key 内容；窗口不在 / 已销毁时静默返回。 */
function notifyDsKeyNeeded(reason) {
  try {
    if (mainWin && !mainWin.isDestroyed())
      mainWin.webContents.send("ds:needKey", { reason: String(reason || "") });
  } catch {}
}

function checkProvider(provider) {
  if (!provider) throw new Error(I18n.t("未配置服务商"));
  /* HappyWan 的接口地址有内置通道兜底（按量付费 / Token Plan / 百炼公网，见 video-api.js
     的 HAPPYWAN_CHANNELS）：用户不需要手填，所以这里不再拿「没填 Base URL」挡人；
     真连不上时由上游给出 401/404 这类可读的错，比一句「未配置接口地址」有用得多。 */
  const isHappywan = String(provider.type || "") === "video_happywan";
  const isKlingMcp = String(provider.type || "") === "video_kling_mcp";
  if (!isHappywan && !isKlingMcp && !String(provider.baseUrl || "").trim())
    throw new Error(I18n.t("未配置接口地址（设置 · API/配置）"));
  if (isKlingMcp) return;
  /* 中转服务（账号托管）：配置里只有占位串，真凭据是账号登录 token。
     余额耗尽（relay.blocked）在这里就给出可执行的错，别等上游回 402。 */
  if (String(provider.source || "") === RELAY_PROVIDER_SOURCE) {
    const relay = provider.relay || {};
    if (relay.blocked === true)
      throw new Error(
        I18n.t("MTNode 中转服务余额不足：请充值，到账后会自动恢复"),
      );
    /* 余额 > 0 但不够一张图：图像模型已被收起来（app-model-kind.js 的 relayImageShort），
       但 card 上绑着旧配置时仍可能走到这里 —— 由 checkRelayImageQuota 在**图像调用**前拦住
       （文本调用不受影响，见那里的注释）。这里只留通用的余额耗尽判据。 */
    if (!providerAuthKey(provider))
      throw new Error(
        I18n.t("MTNode 中转服务需要登录账号：请先登录"),
      );
    return;
  }
  if (!String(provider.apiKey || "").trim()) {
    /* 官方 DeepSeek 没 Key 是最常见的第一次：除了照旧报错，还广播一次「去配 Key」，
       渲染层会弹那张图文引导窗（注册 / 充值 / 拿 Key / 验证后写入供应商）。
       余额中转可用时**不播**：这类用户已经有能跑的中转通道，别拿官方引导窗误弹。 */
    if (isOfficialDeepseekProvider(provider) && !relayUsableNow())
      notifyDsKeyNeeded("no-api-key");
    throw new Error(I18n.t("未配置 API Key（请在「设置 · API/配置」中填写）"));
  }
}

/** 中转服务的**图像**余额闸：余额 > 0 但不够最便宜的一张图时给可执行的错。
 *
 *  为什么单独一个函数、且只在图像调用点调：
 *    · 余额为 0 由 checkProvider 统一拦（那种状态下文本也调不了）；
 *    · 「余额 > 0 但不够一张图」**只影响图像**（云端按「张数 × 元/张」的应付额 402，
 *      文本按 token 事后计费、照旧可用），所以不能放在 checkProvider 里 ——
 *      那会把还有几毛钱的账号的文本会话一起挡死。
 *  判据与云端 / 渲染层同源：一张图的门槛 = 快照的 relay.imageShortYuan
 *  （云端 minImageYuan，见 store-saas/relay.mjs）；0 / 缺省 = 不拦。
 *  kind 只认图像（proc_image / image_*），其余一律放行。 */
function checkRelayImageQuota(provider, kind) {
  if (!provider || String(provider.source || "") !== RELAY_PROVIDER_SOURCE) return;
  if (String(kind || "") !== "image") return;
  const relay = provider.relay || {};
  const min = Number(relay.imageShortYuan) || 0;
  if (!(min > 0)) return;
  if ((Number(relay.balanceYuan) || 0) >= min) return;
  const amount = min.toFixed(4).replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
  throw new Error(
    I18n.t("MTNode 中转服务余额不足以出图（一张需 {amount} 元）：请充值，到账后会自动恢复", {
      amount: amount,
    }),
  );
}

async function apiCall({
  provider,
  kind,
  model,
  prompt,
  texts,
  images,
  refImage,
  videos,
  audios,
  videoOpts,
  wfId,
  outName,
  nodeId,
  temperature,
  size,
  chatMessages,
  effort,
  abKey,
  matteAnchor,
  quality,
  background,
  maskPath,
  timeoutConnect,
  timeoutHeader,
  timeoutChunk,
  /* 断点续联：已存在的云端视频任务号（目前只有 HappyWan），带上即跳过提交、只接着轮询 */
  resumeTaskId,
  /* purpose：调用方给这次请求打的用途标记（只认 "fim" = 输入补全 —— 主进程据此
     给「费用报告」记账，见 fimUsageTrack 的文件头；其余值一概不记账）。 */
  purpose,
}) {
  /* 请求前的中转票自愈：本机有账号登录态却没有独立票时先补一张（一个进程一次），
     免得第一次请求白撞一次服务端 401。没有中转卡 / 没登录时它立刻返回 false。 */
  await ensureRelayCredential({ provider });
  /* 一次真正的请求：请求体构造 + 发送 + 响应解析，整段包成 attempt()。
     **它必须是 apiCall 里唯一的一层显式块**：回归（test/smoke-relay-client.js）
     按花括号配平取 apiCall 的函数体，多包一层就会把重试那段切到窗外。 */
  const attempt = async () => {
  checkProvider(provider);
  /* 图像请求多一道余额闸（余额 > 0 但不够一张图）：只拦图像，文本照旧 */
  checkRelayImageQuota(provider, kind);
  if (kind === "video") {
    return await videoApi.callVideoApi(
      {
        provider,
        kind,
        model,
        prompt,
        images,
        videos,
        audios,
        videoOpts,
        wfId,
        outName,
        nodeId,
        abKey,
        resumeTaskId,
      },
      {
        assetsDirForWf: (id) => assetDir(id || "default"),
        apiKeyOf: providerAuthKey,
        klingMcp,
        emitProgress: (d) => {
          try {
            if (mainWin && !mainWin.isDestroyed())
              mainWin.webContents.send("video:progress", d);
          } catch {}
        },
      },
    );
  }
  /* 本次请求要走的接口族（与 buildRequestSpec 同一判据，见 effectiveProviderType）：
     图像请求不被服务商级 type 拦住 —— text_openai 的混合端点照旧按 OpenAI 兼容图像端点发。 */
  const reqType = effectiveProviderType(provider, kind);
  /* 三档超时（连接 / 首字节 / 分块空闲）：spec 显式下发 > 服务商对象 > 缺省 300000 */
  const tiers = timeoutTiersOf(
    { timeoutConnect, timeoutHeader, timeoutChunk },
    provider,
  );
  const req = buildRequestSpec(
    provider,
    kind,
    model,
    prompt,
    texts,
    images,
    refImage,
    temperature,
    size,
    chatMessages,
    effort,
    /* 抠图第 2 通道口径（参考图原尺寸下发 + size 钉死）由 spec 上的标记带入 */
    matteAnchor,
    /* gpt-image-2 图像参数：quality / background / mask 蒙版局部重绘 */
    { quality, background, maskPath },
  );

  if (kind === "text" || reqType === "image_mj") {
    const { status, j, text } = await fetchJson(
      req.url,
      {
        method: req.method,
        headers: req.headers,
        body: JSON.stringify(req.body),
      },
      /* 文本走三档超时（连接 / 首字节 / 分块空闲，见 tiers）；
         MJ 自定义接口是生图，不设上限（0 = 一个定时器都不挂） */
      kind === "text" ? undefined : 0,
      abKey,
      tiers,
    );
    if (status >= 400) {
      const relayAuth = relayAuthFailure(provider, status, j, text);
      const err = new Error(apiErrUser(status, j, text, relayAuth));
      err.httpStatus = status;
      if (relayAuth) { err.code = "RELAY_AUTH_FAILED"; err.relayAuth = true; }
      throw err;
    }
    if (kind === "text") {
      const content =
        j &&
        j.choices &&
        j.choices[0] &&
        j.choices[0].message &&
        j.choices[0].message.content;
      if (content == null) throw new Error(I18n.t("响应无文本内容"));
      /* 输入补全的用量在**主进程**这一层留账（见 fimUsageTrack 的文件头）：mt-tex 这类
         应用窗口的补全走 appHost → appsAiCallStream → 同一个 apiCall，主窗那份面板只有
         在这里才看得见它的账。j.usage 在就用真值，没有就按字符估算（该行标 est:true）。 */
      if (purpose === "fim") {
        fimUsageTrack({
          provider: provider,
          model: model || (req.body && req.body.model) || "",
          usage: fimUsageOf(j),
          chatMessages: chatMessages,
          prompt: prompt,
          outputText: String(content),
        });
      }
      /* finish_reason 一并回：应用宿主据此把「正文被输出上限截断」与「模型没给 JSON」分开 */
      return {
        ok: true,
        text: String(content),
        finishReason: String((j.choices[0].finish_reason != null && j.choices[0].finish_reason) || ""),
      };
    }
    let b64 = null,
      url = null;
    const take = (v) => {
      if (!v) return;
      if (typeof v === "string") {
        if (v.startsWith("data:")) b64 = v.split(",")[1] || null;
        else if (/^https?:\/\//.test(v)) url = v;
        else if (!b64) b64 = v;
      }
    };
    if (j) {
      take(j.image);
      if (j.images && j.images.length) j.images.forEach(take);
      if (j.data && j.data[0]) {
        take(j.data[0].url);
        take(j.data[0].b64_json);
        take(j.data[0].image);
      }
      take(j.url);
    }
    if (!b64 && !url)
      throw new Error(
        I18n.t("响应无图像数据（请检查自定义接口返回格式：{image: url|base64}）"),
      );
    if (url) {
      /* 取回生成结果的那张图：不设下载时限（0），慢网络也等得到 */
      const r = await fetchRaw(url, 0, abKey);
      if (r.status >= 400) throw new Error(I18n.t("下载图像失败 HTTP ") + r.status);
      b64 = r.buf.toString("base64");
    }
    return { ok: true, base64: b64, ext: "png" };
  }

  if (reqType === "image_openai") {
    let status, j, text;
    if (req.body && req.body.__multipart) {
      /* 图生图 /images/edits：不设超时上限（0），高分辨率/多参考图都可能很久 */
      ({ status, j, text } = await sendMultipart(
        req.url,
        req.headers,
        req.body.__multipart,
        0,
        abKey,
        req.nativeRefImage,
      ));
    } else {
      /* 文生图 /images/generations：同样不设超时上限 */
      ({ status, j, text } = await fetchJson(
        req.url,
        {
          method: "POST",
          headers: req.headers,
          body: JSON.stringify(req.body),
        },
        0,
        abKey,
      ));
    }
    if (status >= 400) {
      const relayAuth = relayAuthFailure(provider, status, j, text);
      const err = new Error(apiErrUser(status, j, text, relayAuth));
      err.httpStatus = status;
      if (relayAuth) { err.code = "RELAY_AUTH_FAILED"; err.relayAuth = true; }
      throw err;
    }
    const b64 = normB64(j && j.data && j.data[0] && j.data[0].b64_json);
    if (!b64) throw new Error(I18n.t("响应无图像数据"));
    return { ok: true, base64: b64, ext: "png" };
  }

  if (reqType === "image_stability") {
    /* Stability 生图：不设超时上限（0） */
    const { status, j, text } = await sendMultipart(
      req.url,
      req.headers,
      req.body.__multipart,
      0,
      abKey,
      req.nativeRefImage,
    );
    if (status >= 400) {
      const relayAuth = relayAuthFailure(provider, status, j, text);
      const err = new Error(apiErrUser(status, j, text, relayAuth));
      err.httpStatus = status;
      if (relayAuth) { err.code = "RELAY_AUTH_FAILED"; err.relayAuth = true; }
      throw err;
    }
    const b64 = normB64(
      (j && j.image) ||
        (j && j.artifacts && j.artifacts[0] && j.artifacts[0].base64),
    );
    if (!b64) throw new Error(I18n.t("响应无图像数据"));
    return { ok: true, base64: b64, ext: "png" };
  }

  throw new Error(I18n.t("未知服务商类型：") + provider.type);
  };

  /* 中转票失效（401）的自动兜底：补一张新票 —— ensureRelayCredential 走 /api/relay/me 现领，
     并用 setRelayKey 落本机 —— 补到了就**原样重发这一次请求**。
     补不到（未登录 / 凭据解不开 / 服务端发的还是空票 / 在冷却窗口内）就把原错误抛出去，
     渲染层才提示「重新登录一次」：用户不会再因为「本机有卡但票没了」白重登。
     重试只一次，再失败就是真失败（余额、模型、上游等），交给调用方报错。 */
  let first = null;
  try {
    return await attempt();
  } catch (err) {
    first = err;
  }
  if (!(first && first.relayAuth)) throw first;
  if (!(await ensureRelayCredential({ provider, force: true }))) throw first;
  return await attempt();
}

/* 无 Token 消耗的 API Key 校验：OpenAI 兼容走 GET /models；
   Stability 走账户信息；均不触发计费推理/生图。 */
async function validateApiKey(provider) {
  checkProvider(provider);
  if (videoApi.VIDEO_PROVIDER_TYPES.has(String(provider.type || ""))) {
    return await videoApi.validateVideoProviderKey(provider, providerAuthKey(provider), { klingMcp });
  }
  const base = String(provider.baseUrl).trim().replace(/\/+$/, "");
  const headers = {
    /* 走 providerAuthKey：中转卡的凭据在卡上（老配置里还是占位串时由它兜底），
       直取 provider.apiKey 会让老配置的「验证 Key」对中转卡恒失败。 */
    Authorization: "Bearer " + providerAuthKey(provider),
    Accept: "application/json",
  };
  let url = base + "/models";
  if (provider.type === "image_stability") {
    url = base + "/v1/user/account";
  } else if (provider.type === "image_mj") {
    /* 自定义 MJ 网关多为单点 POST；用 GET 探测鉴权，不发起生图 */
    url = base;
  }
  const { status, j, text } = await fetchJson(
    url,
    { method: "GET", headers },
    30000,
  );
  if (status === 401 || status === 403) {
    return { ok: false, error: I18n.t("API Key 验证失败") };
  }
  if (status >= 400) {
    return {
      ok: false,
      error: I18n.t("API Key 验证失败") + "：" + apiErr(status, j, text),
    };
  }
  return { ok: true };
}

/* 只取文档口径的模型 id：字符串直用；对象取 id / model / name（部分网关会
   回 {id, name} 甚至 {model}）。去重、去空、保持服务端顺序。 */
function modelIdList(pool) {
  const out = [];
  const seen = new Set();
  for (const m of Array.isArray(pool) ? pool : []) {
    const id = String(
      m == null ? "" : typeof m === "object" ? m.id || m.model || m.name || "" : m,
    ).trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/* 归一化 baseUrl → OpenAI 兼容的 GET <base>/models：
   · 已带 /models、/chat/completions、/images/generations 等端点后缀 → 回到其上一级的 /v1；
   · 只到主机名 / 只有 /v1 → 补 /v1/models 与 /models 两档，由调用方依次尝试。 */
function modelsEndpointsOf(baseUrl) {
  const clean = String(baseUrl || "").trim().replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(clean)) return [];
  const strip = clean
    .replace(/\/(chat\/completions|completions|images\/(generations|edits)|embeddings|models)$/i, "")
    .replace(/\/+$/, "");
  const out = [];
  if (/\/v\d+$/i.test(strip)) out.push(strip + "/models");
  else out.push(strip + "/v1/models", strip + "/models");
  return out.filter((u, i) => out.indexOf(u) === i);
}

/* 供应商元信息（<base>/models）：部分网关会带 name / input / modality /
   capabilities / type / context_length 等字段，能顺手识别「能吃图（视觉输入）」
   与「图像生成模型」。**这不是 AI 调用**：一次 GET，不产生任何 Token。 */
function modelMetaRows(pool) {
  return (Array.isArray(pool) ? pool : [])
    .filter((m) => m && typeof m === "object")
    .map((m) => {
      const id = String(m.id || m.model || m.name || "").trim();
      if (!id) return null;
      const caps = [
        ...(Array.isArray(m.input) ? m.input : []),
        ...(Array.isArray(m.modalities) ? m.modalities : []),
        ...(Array.isArray(m.capabilities) ? m.capabilities : []),
        ...(Array.isArray(m.type) ? m.type : []),
        ...(m.type && !Array.isArray(m.type) ? [m.type] : []),
      ]
        .map((v) => String(v || "").toLowerCase())
        .join(" ");
      return {
        id,
        name: String(m.name || "").trim(),
        contextWindow: Number(m.context_window || m.context_length || m.contextWindow) || 0,
        /* 能吃图 = 输入侧有多模态能力（≠ 画图） */
        input: /image|vision|multimodal|看图|视觉/.test(caps),
        /* 画图 = 声明了图像生成类能力（OpenAI 兼容网关里 gpt-image / dall-e 家族） */
        image:
          /image[_ -]?generation|generation image|text-to-image|txt2img|images\/generations/.test(caps) ||
          /gpt-image|dall-e|dalle|stable-diffusion|flux|seedream|qwen-image/i.test(id),
        /* 视频生成 = 声明了视频能力或属于已知视频模型家族 */
        video:
          /video[_ -]?generation|text-to-video|video-synthesis/.test(caps) ||
          /happywan|magi-?2|sora|veo|kling|seedance|vidu|hailuo/i.test(id),
      };
    })
    .filter(Boolean);
}

/* 实时获取服务商模型列表（设置 · 服务商卡片「获取模型」按钮）：
   OpenAI 兼容走 GET /models；Stability 先试 /models、失败回退账户信息里的
   engines（两档都拿不到时再退回本地已配模型）。全程只读、不发起推理。 */
async function listProviderModels(provider) {
  const p = provider || {};
  if (p.type === "video_happywan" || p.type === "video_magi2" || p.type === "video_kling_mcp") {
    const k = String(providerAuthKey(p) || "").trim();
    const res = await videoApi.listVideoProviderModels(p, k, { klingMcp });
    if (res) return res;
  }
  const base = String(p.baseUrl || "").trim().replace(/\/+$/, "");
  /* 凭据一律经 providerAuthKey：中转卡的 Key 是账号登录态（配置里只有占位串）。 */
  const apiKey = String(providerAuthKey(p) || "").trim();
  if (!base) return { ok: false, error: I18n.t("未配置接口地址（设置 · API/配置）") };
  if (!apiKey) {
    return {
      ok: false,
      error:
        String(p.source || "") === RELAY_PROVIDER_SOURCE
          ? I18n.t("MTNode 中转服务需要登录账号：请先登录")
          : I18n.t("未配置 API Key（请在「设置 · API/配置」中填写）"),
    };
  }
  if (!/^https?:\/\//i.test(base)) {
    return { ok: false, error: I18n.t("接口地址需以 http(s):// 开头") };
  }
  let endpoints = modelsEndpointsOf(base);
  if (p.type === "image_stability")
    endpoints = [base + "/v1/user/account"].concat(endpoints);
  if (!endpoints.length) return { ok: false, error: I18n.t("未配置接口地址（设置 · API/配置）") };
  const headers = {
    Authorization: "Bearer " + apiKey,
    Accept: "application/json",
  };
  let last = { status: 0, j: null, text: "" };
  for (const url of endpoints) {
    let got = null;
    try {
      got = await fetchJson(url, { method: "GET", headers }, 20000);
    } catch (err) {
      last = { status: 0, j: null, text: String((err && err.message) || err) };
      continue;
    }
    last = got;
    /* 账户端点：授权失败要如实报错，别把 401 当「这个端点没有」继续试 */
    if (got.status === 401 || got.status === 403) {
      return { ok: false, error: I18n.t("API Key 验证失败") };
    }
    if (got.status >= 400) continue;
    const j = got.j;
    const pool =
      (j && (j.data || j.models)) ||
      (j && j.engines) ||
      (Array.isArray(j) ? j : null);
    const models = modelIdList(pool);
    if (!models.length) continue;
    return {
      ok: true,
      models,
      meta: modelMetaRows(
        (j && (j.data || j.models)) || (j && j.engines) || (Array.isArray(j) ? j : []),
      ),
      endpoint: url,
    };
  }
  return {
    ok: false,
    error:
      I18n.t("获取模型列表失败") +
      "：" +
      (last.status >= 400 ? apiErr(last.status, last.j, last.text) : last.text || I18n.t("无响应")),
  };
}

ipcMain.handle("api:listModels", async (e, provider) => {
  try {
    return await listProviderModels(provider || {});
  } catch (err) {
    return {
      ok: false,
      error: I18n.t("获取模型列表失败") + "：" + ((err && err.message) || String(err)),
    };
  }
});

ipcMain.handle("api:validateKey", async (e, provider) => {
  try {
    return await validateApiKey(provider || {});
  } catch (err) {
    return {
      ok: false,
      error:
        I18n.t("API Key 验证失败") +
        "：" +
        ((err && err.message) || String(err)),
    };
  }
});

/* DeepSeek 余额查询：只读账户信息，不产生 Token 消耗 */
async function fetchDeepseekBalance(provider) {
  const p = provider || {};
  const base = String(p.baseUrl || "https://api.deepseek.com").trim().replace(/\/+$/, "");
  const apiKey = String(p.apiKey || "").trim();
  if (!apiKey) return { ok: false, error: I18n.t("未配置 API Key（请在「设置 · API/配置」中填写）") };
  if (!base) return { ok: false, error: I18n.t("未配置接口地址（设置 · API/配置）") };
  const headers = {
    Authorization: "Bearer " + apiKey,
    Accept: "application/json",
  };
  const { status, j, text } = await fetchJson(
    base + "/user/balance",
    { method: "GET", headers },
    15000,
  );
  if (status === 401 || status === 403) {
    return { ok: false, error: I18n.t("API Key 验证失败") };
  }
  if (status >= 400) {
    return { ok: false, error: apiErr(status, j, text) };
  }
  /* 原样透传官方字段（snake_case）。渲染层 app-cost.js 的 balanceNorm 认的就是这份
     契约；此前这里自造 camelCase（isAvailable / balances / totalBalance），渲染层
     解析不到 balance_infos，于是每次都显示「查询失败」。 */
  const infos = (j && Array.isArray(j.balance_infos)) ? j.balance_infos : [];
  return {
    ok: true,
    is_available: !!(j && j.is_available),
    balance_infos: infos,
  };
}

ipcMain.handle("api:deepseekBalance", async (e, provider) => {
  try {
    return await fetchDeepseekBalance(provider || {});
  } catch (err) {
    return {
      ok: false,
      error: (err && err.message) || String(err),
    };
  }
});

ipcMain.handle("api:call", async (e, spec) => {
  try {
    /* 「简报模型」的一次性调用（spec.brief = true）：渲染层不传 provider / model，
       这里按 syncBriefModel 同步过来的同一份快照补，认不出服务商就回一句可操作的错 */
    const brief = applyBriefSpec(spec);
    if (brief.error) return { ok: false, error: brief.error };
    const s = brief.spec;
    const gate = await llamaPreflightFor(s && s.provider, s && s.model);
    if (gate && gate.ok === false) return { ok: false, error: gate.message };
    return await apiCall(s);
  } catch (err) {
    /* 出片失败也要把 task_id 交回渲染层：上游已经计费，这个 id 就是「按 id 把成片拉回来」
       的唯一钥匙（video_url 有效 24 小时）。提交阶段断线的 submitUncertain 也一样带回去，
       提示用户先认领再决定要不要重跑。 */
    return {
      ok: false,
      error: err.message || String(err),
      relayAuth: !!err.relayAuth,
      taskId: (err && err.taskId) || "",
      taskUrl: (err && err.taskUrl) || "",
      hint: (err && err.hint) || "",
      submitUncertain: !!(err && err.submitUncertain),
    };
  }
});

/* ---------------- 云端视频任务列表（断点续联） ----------------
   应用意外退出后本地轮询状态没了，但云端任务还在跑（task_id 24 小时内可查）。
   这里按账号列出最近的任务，渲染层弹窗让用户挑一条，再带着 task_id 走同一个 api:call
   接着轮询（见 video-api.js 的 resumeTaskId 分支）。目前只支持 HappyWan。 */
ipcMain.handle("video:tasks", async (e, p) => {
  try {
    const prov = (p && p.provider) || {};
    const pType = String(prov.type || "");
    if (pType === "video_kling_mcp") {
      return await klingMcp.listKlingTasks(prov, p || {});
    }
    if (pType !== "video_happywan") {
      return { ok: false, error: "断点续联目前只支持 HappyWan 与可灵 AI（MCP）服务商" };
    }
    checkProvider(prov);
    return await videoApi.listHappywanTasks(prov, providerAuthKey(prov), p || {});
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

ipcMain.handle("klingMcp:status", async (_e, p) => {
  try {
    return await klingMcp.getStatus(p || {});
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

ipcMain.handle("klingMcp:login", async (_e, p) => {
  try {
    return await klingMcp.login(p || {});
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

ipcMain.handle("klingMcp:cancelLogin", async (_e, p) => {
  try {
    return klingMcp.cancelLogin(p || {});
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

ipcMain.handle("klingMcp:logout", async (_e, p) => {
  try {
    return await klingMcp.logout(p || {});
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});

/* ---------------- 文本流式调用（SSE，支持思考内容 reasoning_content） ---------------- */

/* 普通 JSON 响应中提取内容（非流式回退 / 服务端忽略 stream 参数时用） */
function extractChatContent(j) {
  const c = j && j.choices && j.choices[0];
  if (!c) return { text: "", reasoning: "" };
  const m = c.message || {};
  return {
    text: m.content == null ? "" : String(m.content),
    reasoning: m.reasoning_content == null ? "" : String(m.reasoning_content),
  };
}

/* 发起流式 chat/completions 请求：
   - body 自动加 stream:true；
   - 服务端按 SSE（data: 行）返回 → 逐行解析 delta：
       delta.reasoning_content / delta.reasoning → 思考内容（emit('reasoning')）
       delta.content → 正文（emit('delta')）
     [DONE] 或流结束 → resolve({text, reasoning})；
   - 服务端忽略 stream 参数返回普通 JSON → 单次解析 message.content / reasoning_content；
   - HTTP ≥400 → reject（带 httpStatus，由调用方回退非流式）；
   - 超时是三档看门狗（连接 / 首字节 / 分块之间的空闲，见 attachRequestWatchdog）：
     数值取 req.timeouts（渲染层随 spec 下发）> req.provider.timeout* > 缺省 300000，
     任一档到点 destroy 该请求并抛「请求超时（连接超时 / 首字节超时 / 分块超时）」；
     结束 / 出错 / 被中止的每一条出口都 stop() 看门狗（定时器不泄漏）。 */
function streamTextChat(req, emit) {
  const u = new URL(req.url);
  const lib = u.protocol === "https:" ? https : http;
  const body = Object.assign({}, req.body, { stream: true });
  const payload = Buffer.from(JSON.stringify(body), "utf8");
  const headers = Object.assign({}, req.headers, {
    "Content-Length": payload.length,
    Connection: "close",
  });
  /* 三档超时：渲染层随 spec 显式下发 > 服务商对象上的字段 > 缺省 300000 */
  const tiers = timeoutTiersOf(req.timeouts, req.provider);
  return new Promise((resolve, reject) => {
    let wd = null;
    const rq = lib.request(
      u,
      { method: req.method || "POST", headers },
      (res) => {
        let buf = "";
        /* 流式正文必须走 StringDecoder 增量解码：一片 Buffer 的结尾可能只截到某个
           汉字的 1~2 个字节，直接 toString("utf8") 会把它变成 U+FFFD（替换字符，
           存进笔记就是「作为附???好处」这种差字乱码）；StringDecoder 会把
           没凑满的字节留到下一片再拼，只有真正非法的字节才给替换字符。 */
        const dec = new StringDecoder("utf8");
        let sse = false;
        let text = "";
        let reasoning = "";
        /* 结束原因（stop / length …）：应用宿主靠它把「被 max_tokens 截断的正文」与
           「模型就是不肯给 JSON」分开 —— length 时正文是半截的，解不出来是必然的。 */
        let finishReason = "";
        let finished = false;
        const finish = (t, r) => {
          if (!finished) {
            finished = true;
            if (wd) wd.stop();
            resolve({ text: t, reasoning: r, finishReason: finishReason });
          }
        };
        if (res.statusCode >= 400) {
          res.on("data", (c) => {
            if (wd) wd.noteData();
            buf += dec.write(c);
          });
          res.on("end", () => {
            if (wd) wd.stop();
            buf += dec.end();
            let j = null;
            try {
              j = JSON.parse(buf);
            } catch {}
            const relayAuth = relayAuthFailure(req.provider, res.statusCode, j, buf);
            const e = new Error(apiErrUser(res.statusCode, j, buf, relayAuth));
            e.httpStatus = res.statusCode;
            if (relayAuth) { e.code = "RELAY_AUTH_FAILED"; e.relayAuth = true; }
            reject(e);
          });
          return;
        }
        res.on("data", (c) => {
          if (wd) wd.noteData();
          buf += dec.write(c);
          let i;
          while ((i = buf.indexOf("\n")) >= 0) {
            const line = buf.slice(0, i).trim();
            buf = buf.slice(i + 1);
            if (!line.startsWith("data:")) continue;
            sse = true;
            const data = line.slice(5).trim();
            if (data === "[DONE]") {
              finish(text, reasoning);
              return;
            }
            let j = null;
            try {
              j = JSON.parse(data);
            } catch {}
            if (!j || !j.choices || !j.choices[0]) continue;
            if (j.choices[0].finish_reason) finishReason = String(j.choices[0].finish_reason);
            const d = j.choices[0].delta || {};
            if (d.reasoning_content != null && d.reasoning_content !== "") {
              reasoning += d.reasoning_content;
              emit("reasoning", { text: d.reasoning_content });
            }
            if (d.reasoning != null && d.reasoning !== "") {
              reasoning += d.reasoning;
              emit("reasoning", { text: d.reasoning });
            }
            if (d.content != null && d.content !== "") {
              text += d.content;
              emit("delta", { text: d.content });
            }
          }
        });
        res.on("end", () => {
          if (wd) wd.stop();
          buf += dec.end();
          if (sse) {
            finish(text, reasoning);
            return;
          }
          let j = null;
          try {
            j = JSON.parse(buf);
          } catch {}
          const c = extractChatContent(j);
          if (j && j.choices && j.choices[0] && j.choices[0].finish_reason)
            finishReason = String(j.choices[0].finish_reason);
          if (c.reasoning) emit("reasoning", { text: c.reasoning });
          finish(c.text || text, c.reasoning || reasoning);
        });
        res.on("error", (e) => {
          if (wd) wd.stop();
          reject(e);
        });
      },
    );
    wd = attachRequestWatchdog(rq, tiers, (tierLabel) =>
      rq.destroy(timeoutErrorOf(tierLabel)),
    );
    rq.on("error", (e) => {
      if (wd) wd.stop();
      reject(e);
    });
    rq.on("close", () => {
      if (wd) wd.stop();
    });
    if (req.abKey) registerRequest(req.abKey, rq);
    rq.write(payload);
    rq.end();
  });
}

/* 应用宿主（apps-store.js 的 appHost.textGenStream）模型调用：与下面 api:callStream 同一份内核
   （buildRequestSpec + streamTextChat），差别只在「服务商 / Key / 模型由 apps-store 从本机配置解析、
   应用窗口只能给 prompt / messages / 温度等白名单字段」，事件也推给发起调用那个应用窗口自己。
   接口不支持 stream（HTTP 4xx）时回退非流式单次请求，口径与节点调用一致。
   返回里多带 finishReason / truncated：应用要能把「正文被输出上限截断」与「模型就是没给 JSON」
   分开（实测 deepseek-v4 开思考 + max_tokens 1200 时 6 次里 4 次被截断成半截 JSON）。 */

async function appsAiCallStream(spec, emit) {
  checkProvider(spec.provider);
  checkRelayImageQuota(spec.provider, spec.kind);
  const req = buildRequestSpec(
    spec.provider,
    spec.kind,
    spec.model,
    spec.prompt,
    spec.texts,
    spec.images,
    spec.refImage,
    spec.temperature,
    spec.size,
    spec.chatMessages,
    spec.effort,
    undefined,
    { quality: spec.quality, background: spec.background },
    spec.maxTokens,
  );
  /* 三档超时随 spec 下发（渲染层从该服务商配置带过来），缺省 300000 */
  req.timeouts = timeoutTiersOf(spec, spec.provider);
  try {
    const { text, reasoning, finishReason } = await streamTextChat(req, emit);
    const truncated = finishReason === "length";
    /* 输入补全走流式时的用量：SSE 通常不吐 usage 帧（streamTextChat 只回 text / reasoning /
       finishReason），按字符估算入账并标 est:true（见 fimUsageTrack 的文件头）。
       下面 catch 里那条非流式回退不用在这里记 —— 它整份 spec 递给 apiCall，那边记真值。 */
    if (spec.purpose === "fim") {
      fimUsageTrack({
        provider: spec.provider,
        model: spec.model || (req.body && req.body.model) || "",
        usage: null,
        chatMessages: spec.chatMessages,
        prompt: spec.prompt,
        outputText: text,
      });
    }
    emit("done", { text, reasoning, finishReason, truncated: truncated });
    return { ok: true, text, reasoning, finishReason, truncated };
  } catch (err) {
    if (err && err.httpStatus >= 400 && spec.kind === "text") {
      const r = await apiCall(spec);
      const finishReason = String((r && r.finishReason) || "");
      emit("done", { text: r.text || "", finishReason: finishReason, truncated: finishReason === "length" });
      return {
        ok: true,
        text: r.text || "",
        reasoning: "",
        finishReason: finishReason,
        truncated: finishReason === "length",
      };
    }
    throw err;
  }
}

/* 流式调用 IPC：事件经 webContents.send('api:streamEvent', {reqId, type, ...}) 推送。
   类型：reasoning（思考增量）| delta（正文增量）| done（{text}）| error（{error}）。
   兼容性：接口不支持 stream 时（HTTP 4xx）自动回退为非流式单次请求（无思考内容）。 */
ipcMain.handle("api:callStream", async (e, spec) => {
  const wc = e.sender;
  const reqId = spec && spec.reqId;
  const emit = (type, data) => {
    try {
      if (!wc.isDestroyed())
        wc.send("api:streamEvent", Object.assign({ reqId, type }, data || {}));
    } catch {}
  };
  try {
    checkProvider(spec.provider);
    /* 图像请求多一道余额闸（余额 > 0 但不够一张图）；文本调用不受影响 */
    checkRelayImageQuota(spec.provider, spec.kind);
    /* llama 本地模型：先把模型加载起来再发请求（未部署 / 上次加载失败都会重试一次） */
    const gate = await llamaPreflightFor(spec.provider, spec.model);
    if (gate && gate.ok === false) {
      emit("error", { error: gate.message });
      return { ok: false, error: gate.message };
    }
    if (spec.kind !== "text") {
      const r = await apiCall(spec);
      emit("done", { text: r.text || "" });
      return { ok: true };
    }
    const req = buildRequestSpec(
      spec.provider,
      spec.kind,
      spec.model,
      spec.prompt,
      spec.texts,
      spec.images,
      spec.refImage,
      spec.temperature,
      spec.size,
      spec.chatMessages,
      spec.effort,
      undefined,
      undefined,
      spec.maxTokens,
    );
    if (spec.abKey) req.abKey = spec.abKey;
    /* relayAuthFailure 认「这次是不是打到了中转卡」要用 provider：补上（缺省即 undefined，
       只影响 401 兜底的精确度，不影响请求本身）。 */
    req.provider = req.provider || spec.provider;
    /* 三档超时随 spec 下发（渲染层从该服务商配置带过来），缺省 300000 */
    req.timeouts = timeoutTiersOf(spec, spec.provider);
    const { text, reasoning } = await streamTextChat(req, emit);
    emit("done", { text, reasoning });
    return { ok: true };
  } catch (err) {
    if (err && err.httpStatus >= 400 && spec.kind === "text") {
      try {
        /* 流式先被拒（httpStatus >= 400，流还没吐出任何字节）时的兜底重发。
           中转票失效（err.relayAuth）要先补一张新票，否则这一次重发照样 401 ——
           与 apiCall 里那套「补票 + 重试一次」同一口径。 */
        if (err.relayAuth) {
          const got = await ensureRelayCredential({ provider: spec.provider, force: true });
          if (!got) throw err;
        }
        const r = await apiCall(spec);
        emit("done", { text: r.text || "" });
        return { ok: true };
      } catch (err2) {
        const m = err2.message || String(err2);
        emit("error", { error: m, relayAuth: !!err2.relayAuth });
        return { ok: false, error: m, relayAuth: !!err2.relayAuth };
      }
    }
    const m = err.message || String(err);
    emit("error", { error: m, relayAuth: !!err.relayAuth });
    return { ok: false, error: m, relayAuth: !!err.relayAuth };
  }
});
ipcMain.handle("api:preview", async (e, spec) => {
  try {
    checkProvider(spec.provider);
    if (spec && spec.kind === "video") {
      return videoApi.buildVideoPreview(spec, { apiKeyOf: providerAuthKey });
    }
    /* 图像预览同样受「余额够不够一张图」约束（文本预览照旧） */
    checkRelayImageQuota(spec.provider, spec.kind);
    const req = buildRequestSpec(
      spec.provider,
      spec.kind,
      spec.model,
      spec.prompt,
      spec.texts,
      spec.images,
      spec.refImage,
      spec.temperature,
      spec.size,
      spec.chatMessages,
      spec.effort,
      spec.matteAnchor,
      {
        quality: spec.quality,
        background: spec.background,
        maskPath: spec.maskPath,
      },
    );
    /* 预览 = **真正下发的输入**：
       - JSON 请求（文本 / 文生图 / MJ）照实回显 body。
       - multipart 请求（/images/edits、Stability）不回显内部的 { __multipart: {…} }：
         那份伪 JSON 里的 image / mask 只是本地路径数组，与线上的字段名、文件名、字节都对不上，
         用户会据此误判「路径不对 / 蒙版没传」。改为把 sendMultipart 真正会拼出的分片逐条列出 ——
         同一份 multipartParts 实现、同一字段顺序、同一文件名、同一份字节（含实际像素尺寸）。
       路径仍是纯路径：不再给 image / mask 套「参考图 / 蒙版」这类可读标签前缀。 */
    const mp = req.body && req.body.__multipart ? req.body.__multipart : null;
    const multipart = mp
      ? multipartParts(mp, !!req.nativeRefImage, true).map((p) =>
          p.buf
            ? {
                name: p.name,
                filename: p.filename,
                bytes: p.buf.length,
                dims: bufferPixelDims(p.buf),
                path: p.path,
              }
            : p.error
              ? { name: p.name, path: p.path, error: p.error }
              : { name: p.name, value: p.value },
        )
      : null;
    return {
      ok: true,
      request: {
        method: req.method,
        url: req.url,
        /* 预览里的 Authorization 一律**照原样回显**（本轮口径）：
           中转卡上的 Key 就是用户在「设置 · 提供商」里看得见、复制得走的那一串
           （见 providerAuthKey / relay:keyInfo），预览没必要再打码 ——
           而打码串反而让人核对不出「这次到底带的是哪张票」（旧口径的坑之一）。 */
        headers: Object.assign({}, req.headers || {}),
        multipart,
        body: mp ? null : JSON.parse(JSON.stringify(req.body)),
      },
    };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
});

/* ---------------- dsh agent 网关 IPC ----------------
   事件推送走 dsh:event（main → renderer），见 dsh/DESIGN.md 本地协议一节。 */

ipcMain.handle("dsh:config", () => dshConfig());

/* node 是 dsh 0.2 的硬前提（内核拒绝 Electron 自带的 Node，见 dsh/DESIGN.md「Node 运行时」）：
   状态里一并回本进程用的哪个 node、托管 Node 装没装，自检 / 诊断才有据可查。 */
ipcMain.handle("dsh:status", () =>
  dsh()
    .status()
    .then((st) => {
      let node = null;
      try { node = dsh().nodeInfo(); } catch { /* 取不到就只报网关状态 */ }
      return Object.assign({}, st, node ? { node } : {});
    })
    .catch((e) => ({ ok: false, error: e.message || String(e) }))
);

/* 自愈入口：显式安装托管 Node（供设置 / 自检的「修复」按钮调用） */
ipcMain.handle("dsh:installNode", () =>
  dsh()
    .installNode()
    .catch((e) => ({ ok: false, error: e.message || String(e) }))
);

/* 中转服务的凭据对智体会话同样适用：配置卡上那串真票（老配置里可能还是占位串）
   在交给网关前统一解析一次（网关把它写进运行时的 MTNODE_KEY_i）。

   **为什么不能只看 source**：渲染层各处拼这张服务商表时（renderer/app-agent.js 的
   mtnodePiProviders → app-db.js 的 runParams.mtnodeProviders）历来只带
   route / name / baseUrl / apiKey / api / models，**不带 source**。于是会话选「MTNode
   中转服务」那条路由时，网关拿到的是占位串 mtnode-account-token，写进 settings.yaml 的
   apiKeyEnv，请求打到中转站就是 401「缺少或已失效的中转 Key」—— 充值用户反复撞的正是这条。
   现在渲染层已补回 source（两道），这里同时按「占位串 / 卡 id / 地址」三个可核对的证据兜底，
   老渲染层或将来再漏一处的入口也能被收住。判据只用**非机密**信息。 */
function relayProviderCardBase() {
  /* 只读一次 config.json 里那张中转卡的地址（服务端下发的那一份）。
     config.json 可能很大（内嵌工作流），所以走 readJson 直接解析、不用 8MB 上限的缓存。 */
  const cfg = readJson(join(DATA(), "config.json"), {}) || {};
  const list = Array.isArray(cfg.providers) ? cfg.providers : [];
  const hit = list.find((p) => p && String(p.source || "") === RELAY_PROVIDER_SOURCE);
  return String((hit && hit.baseUrl) || "").trim();
}
function looksLikeRelayProvider(x, knownBaseUrl) {
  if (!x || typeof x !== "object") return false;
  if (String(x.source || "") === RELAY_PROVIDER_SOURCE) return true;
  if (String(x.apiKey || "").trim() === RELAY_KEY_PLACEHOLDER) return true;
  if (String(x.route || "") === RELAY_PROVIDER_SOURCE) return true;
  const url = String(x.baseUrl || "");
  /* 中转站地址一律由服务端下发、渲染层不硬编码（见 renderer/app-relay.js）：
     这里认的是**服务端下发的那一份**与中转站路径标记，不是抄来的写死地址。 */
  if (knownBaseUrl && url && url === knownBaseUrl) return true;
  return /\/store-api\/relay(\/|$)/.test(url);
}
function dshParamsWithRelayKey(params) {
  if (!params || typeof params !== "object") return params;
  /* 中转卡地址（服务端下发的那一份）只为「条目既没 source 又没卡 id」的兜底准备：
     config.json 可能几十 MB，能不问就不问 —— 先看这几条条目里有没有自带判据。 */
  let knownBase = "";
  const needBase = (x) =>
    x &&
    typeof x === "object" &&
    !String(x.source || "").trim() &&
    String(x.route || "") !== RELAY_PROVIDER_SOURCE;
  const probe = Array.isArray(params.mtnodeProviders) ? params.mtnodeProviders : [];
  if (probe.some(needBase)) knownBase = relayProviderCardBase();
  const isRelay = (x) => looksLikeRelayProvider(x, knownBase);
  const out = Object.assign({}, params);
  const realKey = () => providerAuthKey({ source: RELAY_PROVIDER_SOURCE });
  if (Array.isArray(out.mtnodeProviders)) {
    out.mtnodeProviders = out.mtnodeProviders.map((x) =>
      isRelay(x) ? Object.assign({}, x, { apiKey: realKey() }) : x,
    );
  }
  /* 顶层 apiKey：会话选的是中转路由时一定带着占位串（见 renderer/app-db.js 的
     apiKey / mtnodeProviders 取值）。空凭据时如实传空串 —— 网关侧会给出认证失败，
     不要拿占位串去撞 401（那样报错完全看不出原因）。 */
  if (isRelay({ apiKey: out.apiKey })) out.apiKey = realKey();
  if (
    String(out.provider || "").indexOf("mtnode_" + RELAY_PROVIDER_SOURCE) === 0 &&
    !String(out.apiKey || "").trim()
  ) {
    out.apiKey = realKey();
  }
  return out;
}

/* ── llama.cpp 本地模型的「运行前闸门」（本轮共识 q8 / q9 / q10）──────────────
   本地大模型是有意的人工加载动作：模型可能没部署、也可能上次加载失败。运行前先问一句
   llama 宿主（它按 /api/status 与安装目录的注册表判状态、必要时自动部署），失败就把原因
   原样返回给调用方 —— **不自动换模型、不静默回退**，用户看到的是一次明确的失败。
   返回值：null = 不需要处理（不是 llama 的模型 / 已经就绪）；否则 { ok:false, message }。 */
async function llamaPreflightFor(provider, model) {
  try {
    if (typeof isLlamaProvider !== "function" || !isLlamaProvider(provider)) return null;
    if (!String(model || "").trim()) return null;
    if (typeof ensureLlamaModel !== "function") return null;
    const r = await ensureLlamaModel(model, {});
    if (r && r.ok) return null;
    return {
      ok: false,
      error: (r && r.error) || "llama_ensure_failed",
      message: (r && r.message) || "本地模型未能就绪",
    };
  } catch (e) {
    return { ok: false, error: "llama_ensure_failed", message: String((e && e.message) || e) };
  }
}

/* dsh（会话 / 助手 / 智能节点）那条路：provider = "mtnode_<route>"，服务商表在
   mtnodeProviders 里。命中 llama 托管那家时同样先过闸门。 */
async function llamaPreflightForDsh(params) {
  const p = params || {};
  const provider = String(p.provider || "");
  if (!provider) return null;
  const list = Array.isArray(p.mtnodeProviders) ? p.mtnodeProviders : [];
  const route = provider.indexOf("mtnode_") === 0 ? provider.slice(7) : provider;
  const hit = list.find(
    (x) => x && (String(x.route) === route || String(x.route) === provider),
  );
  if (!hit) return null;
  return llamaPreflightFor(hit, p.model);
}

ipcMain.handle("dsh:run", async (event, params) => {
  const gate = await llamaPreflightForDsh(params);
  if (gate && gate.ok === false) return { ok: false, error: gate.message };
  return dsh()
    .run(dshParamsWithRelayKey(params))
    .catch((e) => ({ ok: false, error: e.message || String(e) }));
});

ipcMain.handle("dsh:pluginList", () =>
  dsh()
    .pluginList()
    .catch((e) => ({ ok: false, error: e.message || String(e) }))
);

ipcMain.handle("dsh:pluginAdd", (event, pkg) => dsh().pluginAdd(pkg));

ipcMain.handle("dsh:pluginRemove", (event, pkg) => dsh().pluginRemove(pkg));

ipcMain.handle("dsh:pluginSetEnabled", (event, { pkg, enabled, id }) =>
  dsh().pluginSetEnabled(pkg, enabled, id)
);

ipcMain.handle("dsh:mcpList", () => dsh().mcpList());

ipcMain.handle("dsh:mcpAdd", (event, cfg) => dsh().mcpAdd(cfg));

ipcMain.handle("dsh:mcpRemove", (event, serverName) => dsh().mcpRemove(serverName));

ipcMain.handle("dsh:mcpSetEnabled", (event, { serverName, enabled }) =>
  dsh().mcpSetEnabled(serverName, enabled)
);

/* ── MCP 资源（只读）────────────────────────────────────────────────────────
   「扩展能力管理」里点开一台 MCP 服务器时列它的资源 / 读一条内容。服务器配置由渲染层
   回传（同一份 dshMcpList 的结果），网关只做连接与只读请求。兜底成 {ok:false,error}。 */
ipcMain.handle("dsh:mcpResources", (event, params) =>
  dsh()
    .mcpResources(params)
    .catch((e) => ({ ok: false, error: (e && e.message) || String(e) })),
);

ipcMain.handle("dsh:cancel", (event, params) => dsh().cancel(params));

ipcMain.handle("dsh:interact", (event, params) => dsh().interact(params));

/* ── 微信 / QQ 通道（footer 那颗「IM 播报」）─────────────────────────────────────
   通道本体在 im-bridge.js（官方长连接、零依赖）；这里只做三件事：
   ① IPC 面板读写 / 扫码 / 审计；② 播报出口（渲染层的任务完成收口调 im:push）；
   ③ 远控入口（手机发来的文字 → 渲染层**固定的 IM 会话**派活 → 结论回手机）。
   主进程不自己跑无状态运行：那条路没有上下文、也没校验模型是否属于当前路由
   （`deepseek-v4.1-flash` 那类上游 400 就是它），所以只留三个秒回命令与确认卡，
   其余一律 imBroadcast("im:incoming") 交给渲染层，等 im:answer 交回正文。 */
let imBridgeInst = null;
const imGuardWaiters = new Map(); /* id → resolve({verdict, reason}) */
const imPendingConfirm = new Map(); /* sender → {channel, text, at} */

function imBroadcast(channel, payload) {
  for (const w of BrowserWindow.getAllWindows()) {
    try {
      w.webContents.send(channel, payload);
    } catch (_) {}
  }
}

function im() {
  if (!imBridgeInst) {
    imBridgeInst = createImBridge({
      dataDir: DATA(),
      log: (m) => dshLog("[im] " + m),
      errLog: (m) => errLog("[im] " + m),
      onStatus: (st) => imBroadcast("im:status", st),
      onAudit: (row) => imBroadcast("im:audit", row),
      onCommand: (cmd) => imHandleCommand(cmd),
    });
  }
  return imBridgeInst;
}

/* 模型自检：把指令丢给渲染层，等它回一个结论（拿不到渲染层就当「没自检」，直接跑）。 */
function imGuard(text) {
  return new Promise((resolve) => {
    const wins = BrowserWindow.getAllWindows();
    if (!wins.length) {
      resolve({ verdict: "ok", reason: "" });
      return;
    }
    const id = "g" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const t = setTimeout(() => {
      imGuardWaiters.delete(id);
      resolve({ verdict: "ok", reason: "" });
    }, 15000);
    imGuardWaiters.set(id, (v) => {
      clearTimeout(t);
      imGuardWaiters.delete(id);
      resolve(v || { verdict: "ok", reason: "" });
    });
    imBroadcast("im:guard", { id, text });
  });
}

/* 把一条手机指令交给渲染层的固定 IM 会话去派活，等它经 im:answer 把结论交回来。
   为什么不在主进程跑：那条路没有会话上下文、也不校验模型是否属于当前路由
   （`deepseek-v4.1-flash` 那类上游 400 就是它发的），更没有自动压缩，长命 IM 会话会撑爆。
   超时只回一句人话（绝不静默当成功）：15 分钟都没有结论就收手，别让手机那头无限等。 */
const imAnswerWaiters = new Map(); /* id → {resolve, sender, timer} */

function imAskRenderer(cmd, text) {
  return new Promise((resolve) => {
    const sender = String((cmd && cmd.sender) || "");
    if (!BrowserWindow.getAllWindows().length) {
      resolve({ text: "没跑成：MTNode 界面没有开着，手机指令没人接。" });
      return;
    }
    const id = "a" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const timer = setTimeout(() => {
      imAnswerWaiters.delete(id);
      const msg = "没跑成：MTNode 界面 15 分钟没有回应（这条指令可能卡住了，可在面板里清空 IM 会话）。";
      imLastResult.set(sender, msg);
      resolve({ text: msg });
    }, 15 * 60 * 1000);
    const reply = cmd && typeof cmd.reply === "function" ? cmd.reply : null;
    imAnswerWaiters.set(id, { resolve, sender, timer, reply });
    imBroadcast("im:incoming", {
      id,
      channel: String((cmd && cmd.channel) || ""),
      sender,
      text: String(text || ""),
    });
  });
}

async function imHandleCommand(cmd) {
  const raw = String((cmd && cmd.text) || "").trim();
  if (!raw) return { text: "" };
  const prefix = (im().status().prefix || "/").trim() || "/";
  const low = raw.toLowerCase();
  const hasWin = BrowserWindow.getAllWindows().length > 0;
  /* /last 秒回（直接读主进程缓存）；/help 与 /status 在界面开着时交渲染层直出完整信息，
     界面没开时由这里兜底，避免两处指令表分裂，也绝不对斜杠命令触发多余模型自检。 */
  if (low === prefix + "last" || low === "/last") {
    const last = imLastResult.get(String(cmd.sender || "")) || "";
    return { text: last ? clipImText(last) : "还没有最近一条运行结果。" };
  }
  if (!hasWin && (low === prefix + "help" || low === "/help")) {
    return {
      text:
        "MTNode 微信 / QQ 指令（当前桌面界面未打开）：\n" +
        prefix + "status 查看运行状态\n" +
        prefix + "last 查看最近一条结果\n" +
        "打开 MTNode 桌面端后即可轻聊，或用 /do 任务 调用桌面工具。",
    };
  }
  if (!hasWin && (low === prefix + "status" || low === "/status")) {
    try {
      const st = await dsh().status();
      const runs = Number((st && st.running) || 0);
      return { text: `MTNode 后台在线（界面未开）· 运行中 ${runs} 项 · 通道 ${cmd.channel === "qq" ? "QQ" : "微信"}` };
    } catch (e) {
      return { text: "查状态失败：" + ((e && e.message) || String(e)) };
    }
  }

  /* 确认卡与安全自检统一收敛在渲染层 app-im-agent.js（先解斜杠命令、轻聊免检、
     高危工具指令单次模型精检），此处不再重复调 imGuard，避免每条消息跑两遍模型。 */
  return imAskRenderer(cmd, raw);
}

function clipImText(s) {
  const t = String(s || "").replace(/\s+/g, " ").trim();
  return t.length > 300 ? t.slice(0, 300) + "…" : t;
}

/* 每个发送者最近一条结论（/last 用）：由 im:answer 与超时分支写入，都是已截断的可读文本。 */
const imLastResult = new Map();

ipcMain.handle("im:status", () => im().status());
ipcMain.handle("im:config", (event, patch) => im().setConfig(patch));
ipcMain.handle("im:whitelistAdd", (event, { channel, id } = {}) => im().addToWhitelist(channel, id));
ipcMain.handle("im:audit", () => im().auditList());
ipcMain.handle("im:auditClear", () => im().clearAudit());
ipcMain.handle("im:qrStart", () => im().qrStart().catch((e) => ({ error: (e && e.message) || String(e) })));
ipcMain.handle("im:qrPoll", (event, id) =>
  im().qrPoll(id).catch((e) => ({ error: (e && e.message) || String(e) })),
);
ipcMain.handle("im:push", (event, payload) => im().push(payload));
ipcMain.handle("im:guardResult", (event, payload) => {
  const id = String((payload && payload.id) || "");
  const w = imGuardWaiters.get(id);
  if (w) w({ verdict: (payload && payload.verdict) || "ok", reason: (payload && payload.reason) || "" });
  return { ok: !!w };
});
/* 渲染层固定 IM 会话跑完一轮后，把结论交回这里（imAskRenderer 在等它）。
   迟到的回执（已超时 / 已被下一次覆盖）只回一行说明，不抛错、不假装成功。 */
ipcMain.handle("im:progress", (event, payload) => {
  const id = String((payload && payload.id) || "");
  const text = String((payload && payload.text) || "").trim();
  const w = imAnswerWaiters.get(id);
  if (!w || !text || typeof w.reply !== "function") return { ok: false };
  try {
    const p = w.reply(text);
    if (p && typeof p.catch === "function") p.catch(() => {});
    return { ok: true };
  } catch (_) {
    return { ok: false };
  }
});
ipcMain.handle("im:answer", (event, payload) => {
  const id = String((payload && payload.id) || "");
  const w = imAnswerWaiters.get(id);
  if (!w) return { ok: false, error: "这一轮已经结束或超时了" };
  clearTimeout(w.timer);
  imAnswerWaiters.delete(id);
  const body = String((payload && payload.text) || "").trim() || "（这一轮没有文字输出）";
  imLastResult.set(String(w.sender || ""), clipImText(body));
  w.resolve({ text: body });
  return { ok: true };
});

/* ── 一站式凭据引导（面板「一键获取」背后的 IPC）─────────────────────────────
   分工：校验 / 脱敏 / 真校验全在 im-guide.js（它不读 DOM、不落中间明文文件）；
   这里只做转运 —— 值从渲染层递进来、结论回渲染层，一句判断都不做。
   begin / cancel 只是「这一轮引导起在哪条会话上」的一行内存记录：渲染层要等那条会话
   跑完才去取末条正文里的凭据块，所以它得知道「现在是哪一轮」。不落盘，进程退出即消失。
   全部兜底成 {ok:false,error}、绝不 reject（与 dsh:browser 同口径，面板只判 ok）。 */
let imGuideInst = null;
let imGuideRun = null; /* { sessionId, channel, at } */

function imGuide() {
  if (!imGuideInst) {
    imGuideInst = createImGuide({
      im: () => im(),
      log: (m) => dshLog("[im-guide] " + m),
      errLog: (m) => errLog("[im-guide] " + m),
      onAudit: (row) => imBroadcast("im:guideAudit", row),
    });
  }
  return imGuideInst;
}

function imGuideGuard(fn) {
  return Promise.resolve()
    .then(fn)
    .then((r) => (r && typeof r === "object" ? r : { ok: true, value: r === undefined ? null : r }))
    .catch((e) => ({ ok: false, error: (e && e.message) || String(e) }));
}

ipcMain.handle("im:guideState", () =>
  imGuideGuard(() => Object.assign({ ok: true }, imGuide().state(), { run: imGuideRun })),
);
ipcMain.handle("im:guideBegin", (event, payload) => {
  const p = payload || {};
  imGuideRun = {
    sessionId: String(p.sessionId || ""),
    channel: String(p.channel || "") === "wechat" ? "wechat" : "qq",
    at: new Date().toISOString(),
  };
  return imGuideGuard(() => ({ ok: true, run: imGuideRun }));
});
ipcMain.handle("im:guideAdopt", (event, payload) => imGuideGuard(() => imGuide().adopt(payload || {})));
ipcMain.handle("im:guideProbe", (event, payload) => {
  const ch = String((payload && payload.channel) || payload || "").trim();
  return imGuideGuard(() => imGuide().probe(ch));
});
ipcMain.handle("im:guideCancel", () => {
  imGuideRun = null;
  return imGuideGuard(() => ({ ok: true, run: null }));
});

/* IM 头像图（im-avatar.js）：把应用图标做成圆形裁切安全的 512×512 PNG，产物落
   数据目录（im-avatar/mtnode-avatar.png），按源文件 mtime+size 幂等复用。
   判断全在 im-avatar.js；这里只给路径与数据目录，兜底 {ok:false,error}、绝不 reject
   （与上面 im:guide* 同口径，面板只判 ok）。 */
let imAvatarInst = null;

function imAvatar() {
  if (!imAvatarInst) {
    imAvatarInst = createImAvatar({
      appDir: APP_DIRS[0] || "",
      dataDir: DATA(),
      nativeImage: nativeImage,
      log: (m) => dshLog("[im-avatar] " + m),
      errLog: (m) => errLog("[im-avatar] " + m),
    });
  }
  return imAvatarInst;
}

ipcMain.handle("im:avatar", () =>
  Promise.resolve()
    .then(() => imAvatar().get())
    .catch((e) => ({ ok: false, error: (e && e.message) || String(e) })),
);

/* ── MCP 服务端：面板读写 / 自检 / 审计 / 抓包 + 渲染层执行回执 ───────────────── */
ipcMain.handle("mcp:status", () => {
  try {
    return mcp().status();
  } catch (e) {
    return { ok: false, error: (e && e.message) || String(e) };
  }
});

ipcMain.handle("mcp:setEnabled", (event, { enabled } = {}) =>
  mcp()
    .setEnabled(!!enabled)
    .then(() => mcp().status())
    .catch((e) => ({ ok: false, error: (e && e.message) || String(e) })),
);

ipcMain.handle("mcp:resetToken", () => ({ ok: true, token: mcp().resetToken() }));
/* 工具面（slim = 交接优先 / full = 老口径平铺）：写盘即生效，工具表每次 tools/list 现算 */
ipcMain.handle("mcp:setToolSurface", (event, { surface } = {}) => mcp().setToolSurface(surface));

ipcMain.handle("mcp:setClientId", (event, { clientId } = {}) => ({
  ok: true,
  clientId: mcp().setClientId(clientId),
}));

ipcMain.handle("mcp:setCapture", (event, { on } = {}) => ({ ok: true, capture: mcp().setCapture(on) }));

ipcMain.handle("mcp:audit", (event, { limit } = {}) => ({ ok: true, entries: mcp().readAudit(limit || 50) }));

ipcMain.handle("mcp:capture", (event, { limit } = {}) => ({ ok: true, entries: mcp().readCapture(limit || 100) }));

ipcMain.handle("mcp:selfTest", () =>
  mcp()
    .selfTest()
    .catch((e) => ({ ok: false, error: (e && e.message) || String(e) })),
);

/* 渲染层执行回执（mcp-bridge.js 跑完一帧后回传） */
ipcMain.handle("mcp:interact", (event, params) => mcp().settle(params || {}));

/* ── appHost 宿主桥的回执与流式旁路（应用窗口 / 插件窗口那一侧，见 app-host-bridge.js）──
 *   appHost:reply   主窗口渲染层跑完一帧后交回结果
 *   appHost:stream  agent 一轮的中间事件：渲染层 → 主进程 → 发起调用的那只应用 / 插件窗口
 * 两者都不认任何「客户端自报」的身份：回执只认 id，转发只认 callerKey（发起调用时登记的推送口）。 */
ipcMain.handle("appHost:reply", (event, frame) => appHostBridge().settle(frame || {}));
ipcMain.on("appHost:stream", (event, ev) => {
  try {
    appHostBridge().pushStream(ev || {});
  } catch {}
});

/* 自用回环开关（设置 → 扩展能力 → 服务端）。写盘 + 立刻重注册那条客户端，不用重启引擎。 */
ipcMain.handle("mcp:setSelfLoop", (event, { on } = {}) => {
  try {
    return mcp().setSelfLoop(on);
  } catch (e) {
    return { ok: false, error: (e && e.message) || String(e) };
  }
});

/* 作业列表（面板上那份只读的「正在跑 / 刚跑完」）：内存表，重启即清零。 */
ipcMain.handle("mcp:jobs", () => ({ ok: true, jobs: mcp().listJobs() }));

/* 会话实时流：渲染层把在跑那一轮的 dsh 事件复制一份（带 sessionId 归属）推上来，
   转给观察者（SSE）。**单向 send、不 handle** —— 每次事件同步回执等于给热路径加一次往返。
   没有任何观察者时这一条秒回，不做多余的活（见 session-bridge.js 的 emitEvent）。 */
ipcMain.on("mcp:stream", (event, ev) => {
  try {
    if (mcpHost) mcpHost.onSessionEvent(ev);
  } catch (e) {
    errLog("[mcp] 会话事件分发失败：" + ((e && e.message) || e));
  }
});

/* ── 「Paseo 桥」面板（扩展能力管理 → 服务端 页里那一块）────────────────────────
   面板要的是「桥脚本在哪、用哪个 Node 拉起、数据目录是哪个、provider 片段长什么样」，
   这些都是**纯路径计算**（paseo/bridge-info.js，与桥自己的 --config / --check 同一份），
   不需要拉起桥进程。真探活由面板上的「自检」按钮跑 --check（主进程 spawn，超时兜底）。 */
ipcMain.handle("paseo:status", () => {
  try {
    const st = paseoInfo.bridgeStatus({
      appRoot: __dirname,
      resourcesDir: process.resourcesPath || "",
      dataDir: DATA(),
      nodeBin: process.execPath,
    });
    return Object.assign(st, {
      /* 桥进程是否正在被 Paseo 拉起：桥那边没有常驻登记，这里只报「本机有没有装 Paseo」
         与「会话桥有没有观察者」—— 后者才是「手机正在接」的真实信号。 */
      watchers: (() => {
        try {
          const b = _sessionBridge ? _sessionBridge.stats() : null;
          return b ? b.watchers : 0;
        } catch {
          return 0;
        }
      })(),
      sessionTools: (() => {
        try {
          return require("./session-tools.js").SESSION_TOOLS.length;
        } catch {
          return 0;
        }
      })(),
      mcpRunning: (() => {
        try {
          return !!mcp().status().running;
        } catch {
          return false;
        }
      })(),
    });
  } catch (e) {
    return { ok: false, error: (e && e.message) || String(e) };
  }
});

/* 桥自检：真跑一次 `node acp-bridge.mjs --check`（读数据目录 → 找服务端端口与令牌 →
   探活），把输出原样回面板。超时 15 秒（探活本身 3 秒兜底）。 */
ipcMain.handle("paseo:check", async () => {
  const { spawn } = require("child_process");
  const paths = paseoInfo.bridgePaths({
    appRoot: __dirname,
    resourcesDir: process.resourcesPath || "",
    dataDir: DATA(),
    nodeBin: process.execPath,
  });
  if (!paths.script) return { ok: false, error: "找不到桥脚本（paseo/acp-bridge.mjs）" };
  return new Promise((resolve) => {
    let out = "";
    let err = "";
    let done = false;
    const child = spawn(paths.node, [paths.script, "--check"], {
      env: Object.assign({}, process.env, { MTNODE_DATA_DIR: DATA() }),
      windowsHide: true,
    });
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      try {
        child.kill();
      } catch {}
      resolve({ ok: false, error: "自检超时（15 秒）", stdout: out, stderr: err });
    }, 15000);
    child.stdout.on("data", (c) => {
      out += String(c);
    });
    child.stderr.on("data", (c) => {
      err += String(c);
    });
    child.on("error", (e) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ ok: false, error: (e && e.message) || String(e) });
    });
    child.on("close", (code) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ ok: code === 0, code, stdout: out, stderr: err });
    });
  });
});

/* ── 会话自己的浏览器（browser_* 工具面的宿主侧控制）────────────────────────
   进程与 CDP 都在网关进程里（dsh/gateway/browser-host.mjs）；主进程只透传并
   兜底成 {ok:false,error}。助手求助卡的「用真窗口打开 / 接管」与右栏实况
   （view start/stop/input/mode）全走这一条。事件侧走既有的 dsh:event
   （type:'browser-act' / 'browser' / 'browser-frame'）。
   （本轮需求：右栏那排「打开浏览器 / 停止 / 名单」按钮与 'policy' 通道已下架。） */
ipcMain.handle("dsh:browser", (event, params) =>
  dsh()
    .browser(params)
    .catch((e) => ({ ok: false, error: (e && e.message) || String(e) })),
);

/* ── 真机调试（应用开发会话的 mtnode_gui）────────────────────────────────
   工具面在运行时里（dsh/gateway/gui-plugin.mjs，只对「应用开发会话」这一档注册），
   但 GUI 动作只有主进程能执行：BrowserWindow / webContents 注入脚本 / capturePage 截图
   都在这里（见 mcp-gui-agent.js）。帧的路线与画布 / 数据库工具同一条桥：
   运行时插件 → 网关 → 渲染层（renderer/app-nodes.js 的 handleGuiToolEvent）→ 这条 IPC
   → 主进程执行 → kind:'gui' 原路回网关。与 dsh:browser 同一口径：兜底成 {ok:false,error}，
   不 reject（模型拿到的是「这次 GUI 动作失败」而不是会话中断）。 */
ipcMain.handle("dsh:gui", (event, params) => {
  const p = params && typeof params === "object" ? params : {};
  return Promise.resolve()
    .then(() => require("./mcp-gui-agent.js").run(p.action, p.params || {}))
    .catch((e) => ({ ok: false, error: (e && e.message) || String(e) }));
});

/* ── 开发调试（mtnode_dev · 「扩展能力管理 → 开发调试」总开关打开的那一轮）──────────
   工具面在运行时里（dsh/gateway/dev-plugin.mjs，env MTNODE_DEV_DEBUG=1 才注册），
   动作全在主进程执行（根目录 dev-agent.js）：起 `electron .` 要用 electron 二进制与
   app.getAppPath()，CDP 截图 / 控制台也只有主进程能连。帧的路线与 mtnode_gui 同一条：
   运行时插件 → 网关 → 渲染层（renderer/app-nodes.js 的 handleDevToolEvent）→ 这条 IPC
   → 主进程执行 → kind:'dev' 原路回网关。兜底成 {ok:false,error}，不 reject。
   现场（数据目录 / 仓库根 / 是否打包态 / electron 路径）由这里注入，dev-agent 不自己猜。 */
function devAgentOpts() {
  return {
    dataDir: DATA(),
    appRoot: __dirname,
    packaged: !!app.isPackaged,
    /* 开发态的 process.execPath 就是 electron 二进制（npm start = electron .）；
       打包态没有「electron .」这回事，dev-agent 会直接拒绝（只支持开发态）。 */
    electron: app.isPackaged ? "" : process.execPath,
  };
}
ipcMain.handle("dsh:dev", (event, params) => {
  const p = params && typeof params === "object" ? params : {};
  return Promise.resolve()
    .then(() => require("./dev-agent.js").run(p.action, p.params || {}, devAgentOpts()))
    .catch((e) => ({ ok: false, error: (e && e.message) || String(e) }));
});

/* ── 语音输入（对话输入框的录音按钮）────────────────────────────────────────   透传到网关的 `speech` 方法：识别在网关拉起的运行时里用官方本地 SenseVoice 跑
   （CPU、离线），主进程只搬运 WAV 字节与结果，不落盘、不进任何模型上下文。
   与 dsh:browser 同一口径：兜底成 {ok:false,error}，不 reject。
   注：语音权重（约 239MB）的**国内镜像默认源**在 dsh/main-dsh.js 的 speech() 收口处注入
   （那才是主窗口与应用窗口 appHost 的公共入口），这里不重复一份。 */
ipcMain.handle("dsh:speech", (event, params) =>
  dsh()
    .speech(params)
    .catch((e) => ({ ok: false, error: (e && e.message) || String(e) })),
);
/* 语音准备状态的**主动读**（一次性快照）：{ providers:[{id,name,preparation:{phase,completedBytes,totalBytes,download}}], selection }。
   与 onSpeechState（事件推送）同源，供「点一下就查现况」的界面用（footer 话筒 / 节点转写区块 /
   应用窗口的 appHost.asrStatus）：事件只推变化，界面刚挂上时需要现读一次才知道该画哪一态。 */
ipcMain.handle("dsh:speechState", (event, params) =>
  dsh()
    .speech(Object.assign({}, params || {}, { action: "state" }))
    .catch((e) => ({ ok: false, error: (e && e.message) || String(e) })),
);

/* ── 活动流留痕（浏览器动作 / shell 命令 / 文件读写摘要）────────────────────
   只写本机数据目录，只供界面回看与核对；**不进模型上下文**（用户已确认）。
   push 由渲染层在收到 dsh 事件时调用（批量），query/clear 供面板使用。

   ── 落盘与转发合批（本次需求 · 残余热点 ④）───────────────────────────────────
   现场：渲染层已经把同一拍的活动攒成一批（renderer/app-browser.js 的 400ms 缓冲），
   但主进程这侧仍是「一次 IPC = 一次开库 + 一次插入 + 一次清理」；而清理在长任务里
   （库长到几千行）实测一条 push 要 26 ms @3000 行 / 126 ms @8000 行，长回答期间
   每 400ms 就砸主线程一次（清理本身已按索引重写，见 activity-store.js 的 prune）。
   这里再把**入口**合批：一个短窗口内的多批并成一次写盘、一次转发给隔离页。
   对外口径不变（只改了「什么时候落」）：
     · activity:query / activity:clear 先冲一次 → 读的人绝不会看到「刚推的还没落」；
     · 退出（will-quit）再冲一次 → 不留尾巴；
     · 窗口内没有新行就是空操作，不空转。 */
const ACTIVITY_PUSH_BATCH_MS = 150;
let activityPushBuf = [];
let activityPushTimer = 0;
function activityFlushPush() {
  if (activityPushTimer) {
    clearTimeout(activityPushTimer);
    activityPushTimer = 0;
  }
  const rows = activityPushBuf;
  if (!rows.length) return { ok: true, written: 0 };
  activityPushBuf = [];
  const out = activityStore.push(rows, DATA());
  /* 隔离进程里的活动流也吃这一批（assist.isolation 开着时才有宿主；没起 = 空调用） */
  try {
    /* kind 与渲染层那个状态仓（renderer/app-assist-state.js）的 applyPatch 同一份口径：
       activity + append:true 才是「追加一批」，写错成 activity-append 会被它整条丢掉。 */
    if (assistIso.isHosting()) assistIso.sendPatch({ kind: "activity", data: { append: true, rows: rows } });
  } catch {}
  return out;
}
function activityQueuePush(rows) {
  const list = Array.isArray(rows) ? rows : rows ? [rows] : [];
  for (const r of list) if (r) activityPushBuf.push(r);
  if (!activityPushBuf.length) return { ok: true, written: 0 };
  if (!activityPushTimer) {
    activityPushTimer = setTimeout(() => {
      activityPushTimer = 0;
      try {
        activityFlushPush();
      } catch {}
    }, ACTIVITY_PUSH_BATCH_MS);
    /* 合批窗只是「这一拍还没落」，别把主进程的生命周期吊在这只定时器上 */
    try {
      if (activityPushTimer && activityPushTimer.unref) activityPushTimer.unref();
    } catch {}
  }
  return { ok: true, queued: activityPushBuf.length };
}
ipcMain.handle("activity:push", (event, rows) => activityQueuePush(rows));
ipcMain.handle("activity:query", (event, params) => {
  try {
    activityFlushPush();
  } catch {}
  return activityStore.query(params, DATA());
});
ipcMain.handle("activity:clear", (event, params) => {
  try {
    activityFlushPush();
  } catch {}
  return activityStore.clear(params, DATA());
});

/* ── 助手侧三股流（会话流 / 活动流 / 文件树）的进程隔离 ───────────────────────
   任务 8/8：这三股流由一只**独立渲染进程**承载（assist-isolation.js 是宿主）。
   主窗这一侧只做四件事，且全部是「转发 + 生命周期」：
     ① 发布状态 patch（assist:iso:state）—— 真源仍是 S / BA / SF，旧的内嵌渲染路径一字未改；
     ② 报矩形（assist:iso:bounds）—— WebContentsView 贴在会话区那一块上；
     ③ 切档（assist:iso:set）—— 写 config.json 的 assist.isolation = off|on|window；
     ④ 执行隔离页转回来的用户动作（assist:iso:act → 主窗 assist-iso:action）。
   默认 off：一次 assistIso.open 都不会发生，界面与今天完全一样。
   开关档位与回退口径写进 docs/assist-isolation.md §2、AGENTS.md 的目录约定。 */
const ASSIST_ISO_PAGE = join(__dirname, "renderer", "assist-isolated.html");
const ASSIST_ISO_PRELOAD = join(__dirname, "preload-assist.js");
/* 隔离页允许读的目录根：只认主窗公布过的那几个工作区（画布工作目录 / 会话工作区），
   以及它自己报的当前根。除此之外一律拒 —— 那只进程没有任意读盘的能力。 */
const assistIsoRoots = new Set();
/* 隔离页刚起来时的对齐快照（主窗发布的那一份；只留最近一份，不落盘）。 */
let assistIsoSnapshot = null;
/* 档位真源 = config.json 的 assist.isolation（缺省 off）。读盘只在这几处：
   启动、问状态、切档、起宿主；逐帧链上一个都不读。 */
function assistIsolationModeFromDisk() {
  try {
    const cfg = readJson(join(DATA(), "config.json"), {}) || {};
    const a = cfgPlainObj(cfg.assist) ? cfg.assist : {};
    return assistIso.normalizeMode(a.isolation);
  } catch {
    return "off";
  }
}
function assistIsoAllowedDir(p) {
  const dir = sfNeedPath(p);
  if (!dir) return "";
  for (const root of assistIsoRoots) {
    const r = String(root || "");
    if (!r) continue;
    if (dir === r) return dir;
    const rel = path.relative(r, dir);
    if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) return dir;
  }
  return "";
}
function assistIsoNotifyMain(msg) {
  try {
    if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("assist-iso:action", msg || {});
  } catch {}
}
assistIso.init({
  getWindow: () => mainWin,
  page: ASSIST_ISO_PAGE,
  preload: ASSIST_ISO_PRELOAD,
  mode: assistIsolationModeFromDisk(),
  themeBus: comfyTheme,
  log: (m) => {
    try {
      errLog("[assist-iso] " + m);
    } catch {}
  },
  /* 崩了只记账、不自动反复拉起：主窗那套内嵌路径一直都在，界面不会空 */
  onFault: (info) => {
    try {
      errLog("[assist-iso] 故障：" + JSON.stringify(info || {}));
    } catch {}
    assistIsoNotifyMain({ type: "fault", payload: info || {} });
  },
});
ipcMain.handle("assist:iso:status", () => {
  const st = assistIso.status();
  return Object.assign({}, st, { ok: true, config: assistIsolationModeFromDisk(), hosts: assistIsoRoots.size });
});
/* 切档：写盘（config.json 的 assist.isolation）→ 起 / 关宿主 → 通知主窗按新档位重排。 */
ipcMain.handle("assist:iso:set", (e, mode) =>
  queueCfgWrite(() => {
    const want = assistIso.normalizeMode(mode);
    const fp = join(DATA(), "config.json");
    const cfg = readJson(fp, {}) || {};
    const prev = cfgPlainObj(cfg.assist) ? cfg.assist : {};
    cfg.assist = Object.assign({}, prev, { isolation: want });
    writeJson(fp, cfg);
    const st = want === "off" ? (assistIso.close("mode-off"), assistIso.status()) : assistIso.open(want);
    assistIsoNotifyMain({ type: "mode", payload: Object.assign({}, st, { config: want }) });
    return Object.assign({}, st, { ok: true, config: want });
  }),
);
/* 主窗发布：{type:'patch', patch} 或 {type:'snapshot', state}（对齐用）。 */
ipcMain.handle("assist:iso:state", (e, msg) => {
  const m = msg && typeof msg === "object" ? msg : {};
  if (m.type === "snapshot") {
    assistIsoSnapshot = m.state && typeof m.state === "object" ? m.state : null;
    assistIso.sendSnapshot(assistIsoSnapshot, assistIso.status().mode);
    return { ok: true };
  }
  return { ok: assistIso.sendPatch(m.patch) };
});
/* 主窗公布工作区根（隔离页的文件树只能在这些根下面读）。 */
ipcMain.handle("assist:iso:roots", (e, roots) => {
  const list = Array.isArray(roots) ? roots : [];
  for (const r of list) {
    const dir = sfNeedPath(r);
    if (dir) assistIsoRoots.add(dir);
  }
  return { ok: true, count: assistIsoRoots.size };
});
/* 主窗报矩形：on 档时宿主还没起就顺手起（渲染层只在 flag 开着时才报）。 */
ipcMain.handle("assist:iso:bounds", (e, rect) => {
  const b = assistIso.setBounds(rect);
  if (!assistIso.isHosting()) {
    const mode = assistIsolationModeFromDisk();
    if (mode !== "off") assistIso.open(mode);
  }
  return { ok: true, bounds: b };
});
/* 隔离页起来后要一次对齐快照：主窗发布的那一份（会话流 / 会话列表 / 文件树根）
   + 库里最近的活动条目（活动流的唯一来路就是主进程，隔离页从不问画布进程要）。 */
ipcMain.handle("assist:iso:ready", () => {
  const st = assistIso.status();
  const snap = Object.assign({}, assistIsoSnapshot || {});
  try {
    const q = activityStore.query({ limit: 300 }, DATA());
    if (q && q.ok && Array.isArray(q.rows)) {
      snap.activity = Object.assign({}, snap.activity || {}, { rows: q.rows });
    }
  } catch {}
  assistIso.sendSnapshot(snap, st.mode);
  return { ok: true, mode: st.mode, snapshot: snap };
});
/* 隔离页的用户动作 → 原样转回主窗执行（白名单，参数只透传不解释）。 */
const ASSIST_ISO_ACTIONS = new Set([
  "session-select",
  "activity-clear",
  "refresh-tree",
  "open-file",
  "close",
  "refresh",
]);
ipcMain.handle("assist:iso:act", (e, msg) => {
  const m = msg && typeof msg === "object" ? msg : {};
  const type = String(m.type || "");
  if (!ASSIST_ISO_ACTIONS.has(type)) return { ok: false, error: "unknown action" };
  if (type === "close") {
    assistIso.close("user-close");
    assistIsoNotifyMain({ type: "closed", payload: { by: "user" } });
    return { ok: true, closed: true };
  }
  assistIsoNotifyMain({ type: type, payload: m.payload && typeof m.payload === "object" ? m.payload : {} });
  return { ok: true };
});
/* 隔离页读一层目录：必须落在已公布的工作区根下面（越界一律拒，不回任何路径信息）。 */
ipcMain.handle("assist:iso:readDir", (e, p) => {
  const dir = assistIsoAllowedDir(p);
  if (!dir) return { ok: false, exists: false, entries: [], error: "目录不在已公布的工作区里" };
  return sfReadDirOne(dir);
});

/* 运行中插话 / 暂停（dshSteer / dshPause → 网关 steer / pause）。
   params = { reqId | cancelTag, sessionId?, text?|contentBlocks?(仅插话) }。
   两条都是「趁本轮还在跑」的实时操作：任何异常一律 resolve 成 {ok:false,error}，
   不 reject —— 渲染层拿到失败就当普通错误，不该在控制台里炸出 unhandled rejection。 */
ipcMain.handle("dsh:steer", (event, params) =>
  dsh()
    .steer(params)
    .catch((e) => ({ ok: false, error: e.message || String(e) }))
);

ipcMain.handle("dsh:pause", (event, params) =>
  dsh()
    .pause(params)
    .catch((e) => ({ ok: false, error: e.message || String(e) }))
);

/* 中断一只子代理（运行队列那一行的 ■）。params = { parentSessionId?, childSessionId }：
   子代理是引擎里**异步**跑的后台子任务，父那一轮常常已经收尾，所以不能走 dsh:cancel
   （那会关掉整台 runtime、连带打断别的活）。失败同样 resolve 成 {ok:false, reason}。 */
ipcMain.handle("dsh:interruptSubagent", (event, params) =>
  dsh()
    .interruptSubagent(params)
    .catch((e) => ({ ok: false, reason: "error", error: e.message || String(e) }))
);

ipcMain.handle("dsh:providerCatalog", () => dsh().providerCatalog());

ipcMain.handle("skill:list", () => dsh().skillList({ account: currentAccount() }));

ipcMain.handle("skill:get", (event, name) => dsh().skillGet(name));
/* 内置技能索引：把登录账号一并交给内核 —— 它和「可写源码根」一起决定 dev-only
   （仓库内部开发纪律）技能进不进模型索引，见 mtnode-agent-skills-lib.js 的 devSkillMode。 */
ipcMain.handle("mtnodeAgentSkill:index", () => dsh().mtnodeAgentSkillIndex({ account: currentAccount() }));
ipcMain.handle("mtnodeAgentSkill:get", (event, name) =>
  dsh().mtnodeAgentSkillGet(name, { account: currentAccount() }),
);

ipcMain.handle("skill:add", (event, skill) => dsh().skillAdd(skill));

ipcMain.handle("skill:remove", (event, name) => dsh().skillRemove(name));

/* --------- 内置能力（Agent 指示 · 内置技能）：统一管理与「覆盖到源码」 ---------
   真源内核在 agent-prompts-lib.js（三层取值：覆盖层 > agent-prompts/<id>.md > 代码内联默认）。
   这里只做三件事：把运行环境（appRoot / exe 路径 / 数据目录 / 打包态 / 登录账号）交给内核、
   暴露 IPC、把作者的写回限制在「ms2308 + 找得到可写源码根」。
   · 源码根不能只看 app.getAppPath()：打包态它在 app.asar 里（不可写），而本机开发账号
     ms2308 跑的就是 dist\win-unpacked 里的 exe —— 所以 exe 路径一起给内核，
     由它按「含 main.js + mtnode-agent-skills/ 且可写」判定（见 agent-prompts-lib 的 candidateRoots）。
   · 账号取自 authStore.state().user.username，和状态栏那套身份同源。 */
const agentPromptsLib = require("./agent-prompts-lib.js");

/* 当前登录账号（与状态栏 / 内置能力同一份 authStore，不新起来源）。
   两处在用：作者态的「覆盖到源码」判据，以及内置技能索引的开发态判据
   （内核对账号名，仓库里只认 agent-prompts-lib 的 AUTHOR_ACCOUNT 一处）。 */
function currentAccount() {
  try {
    const st = authStore.state();
    const u = (st && st.user) || null;
    return String((u && (u.username || u.nickname)) || "");
  } catch {
    return "";
  }
}

function builtinCapsOpts() {
  return {
    appRoot: app.getAppPath(),
    /* 打包态的 app.getAppPath() 在 app.asar 里（不可写），exe 上三级才是仓库根；
       两条链一起交给内核推（与「重新编译并重启」的 selfRebuildDirs 同一口径） */
    execPath: process.execPath,
    dataDir: DATA(),
    packaged: !!app.isPackaged,
    account: currentAccount(),
  };
}

function builtinCapsCatalog() {
  const o = builtinCapsOpts();
  const c = agentPromptsLib.catalog(o);
  const t = agentPromptsLib.texts(o);
  const skills = agentPromptsLib.skillListOverrides(o.dataDir);
  return Object.assign(c, {
    author: agentPromptsLib.authorInfo(o),
    texts: t.texts || {},
    skillOverrides: skills.names || [],
  });
}

ipcMain.handle("agentPrompts:list", () => builtinCapsCatalog());
ipcMain.handle("agentPrompts:texts", () => agentPromptsLib.texts(builtinCapsOpts()));
ipcMain.handle("agentPrompts:save", (event, p) =>
  agentPromptsLib.setOverride(builtinCapsOpts(), p && p.id, p && p.text),
);
ipcMain.handle("agentPrompts:reset", (event, p) =>
  agentPromptsLib.clearOverride(builtinCapsOpts(), p && p.id),
);
ipcMain.handle("agentPrompts:resetAll", () => agentPromptsLib.clearAllOverrides(builtinCapsOpts()));
ipcMain.handle("agentPrompts:writeSource", (event, p) => {
  const body = p || {};
  const o = builtinCapsOpts();
  if (body.all && body.texts) return agentPromptsLib.writeSourceAll(o, body.texts);
  return agentPromptsLib.writeSource(o, body.id, body.text);
});

ipcMain.handle("builtinSkill:overrides", () => agentPromptsLib.skillListOverrides(DATA()));
ipcMain.handle("builtinSkill:save", (event, p) =>
  agentPromptsLib.skillSetOverride(DATA(), p && p.name, p && p.text),
);
ipcMain.handle("builtinSkill:reset", (event, p) =>
  agentPromptsLib.skillClearOverride(DATA(), p && p.name),
);
/* 技能的「源码默认」正文：设置页拿它比差异、判「是否已与源码一致」 */
ipcMain.handle("builtinSkill:source", (event, p) =>
  agentPromptsLib.skillSourceBody(builtinCapsOpts(), p && p.name),
);
ipcMain.handle("builtinSkill:writeSource", (event, p) =>
  agentPromptsLib.skillWriteSource(builtinCapsOpts(), p && p.name, p && p.text),
);

/* ── 视频生成提示词增强 Skill 库（持久化在 %APPDATA%/pipeline-console/video-prompt-skills/）── */
const videoPromptSkillsStore = require("./video-prompt-skills-store.js");

ipcMain.handle("videoPromptSkills:list", () =>
  videoPromptSkillsStore.listSkills({ appRoot: app.getAppPath(), dataDir: DATA() }),
);
ipcMain.handle("videoPromptSkills:save", (event, p) =>
  videoPromptSkillsStore.saveUserSkill(DATA(), p || {}),
);
ipcMain.handle("videoPromptSkills:delete", (event, p) =>
  videoPromptSkillsStore.deleteUserSkill(DATA(), p && p.id),
);
ipcMain.handle("videoPromptSkills:toggle", (event, p) =>
  videoPromptSkillsStore.toggleSkill(DATA(), p && p.id, p && p.enabled),
);
ipcMain.handle("videoPromptSkills:import", (event, p) =>
  videoPromptSkillsStore.importUserSkills(DATA(), p && p.skills),
);
ipcMain.handle("videoPromptSkills:resetPrefs", () =>
  videoPromptSkillsStore.resetPrefs(DATA()),
);
ipcMain.handle("videoPrompt:discoverGlobalDocs", (event, p) =>
  videoPromptSkillsStore.discoverGlobalDocs({ workspaceDir: p && p.workspaceDir }),
);

/* ---------------- MTNode 讨论区（UI 为可下载窗口插件，宿主 IPC 仍在此） ---------------- */
const FORUM_IMG_MAX = 1080;
const FORUM_IMG_BYTES = 3 * 1024 * 1024;

function forumDir() {
  return mk(join(DATA(), "forum"));
}
function forumLocalPath() {
  return join(forumDir(), "messages.json");
}
function forumCachePath(id) {
  const sid = String(id || "").replace(/[^\w.-]/g, "_");
  return join(mk(join(forumDir(), "img")), sid + ".jpg");
}
function compressForumJpeg(raw) {
  if (!raw || !raw.length) return { ok: false, error: I18n.t("无法读取该文件路径") };
  if (raw.length > 20 * 1024 * 1024) return { ok: false, error: I18n.t("图片过大") };
  let img;
  try {
    img = nativeImage.createFromBuffer(raw);
  } catch {
    return { ok: false, error: I18n.t("无法读取该文件路径") };
  }
  if (!img || img.isEmpty()) return { ok: false, error: I18n.t("无法读取该文件路径") };
  const sz = img.getSize();
  const maxSide = Math.max(sz.width || 0, sz.height || 0);
  if (maxSide > FORUM_IMG_MAX) {
    const scale = FORUM_IMG_MAX / maxSide;
    img = img.resize({
      width: Math.max(1, Math.round((sz.width || 1) * scale)),
      height: Math.max(1, Math.round((sz.height || 1) * scale)),
    });
  }
  let jpg = img.toJPEG(82);
  if (jpg.length > FORUM_IMG_BYTES) jpg = img.toJPEG(70);
  if (jpg.length > FORUM_IMG_BYTES) jpg = img.toJPEG(55);
  if (jpg.length > FORUM_IMG_BYTES) return { ok: false, error: I18n.t("图片过大") };
  const out = nativeImage.createFromBuffer(jpg);
  const osz = out && !out.isEmpty() ? out.getSize() : sz;
  return {
    ok: true,
    base64: jpg.toString("base64"),
    mime: "image/jpeg",
    bytes: jpg.length,
    width: osz.width,
    height: osz.height,
  };
}
ipcMain.handle("forum:open", () => openWindowPlugin("forum"));
ipcMain.handle("forum:close", (e) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  if (w && !w.isDestroyed()) {
    try { w.close(); } catch {}
  }
  return { ok: true };
});
ipcMain.handle("forum:mainFocus", () => {
  /* 插件窗（内置讨论区）请求把主窗口亮出来：讨论区已不再自带登录入口（全 MTNode 唯一
     登录入口是顶栏右上角 #btnAccount 的账户对话框），所以登录态失效时它关掉自己之后，
     得由主进程把主窗口还原 / 前置 / 聚焦，用户才看得到那个唯一的登录按钮。
     只做窗口层级的事：不打开任何对话框、不碰登录态，也不回传窗口内部信息。 */
  try {
    const mw = mainWin;
    if (!mw || mw.isDestroyed()) return { ok: false, error: "no_main_window" };
    if (mw.isMinimized()) mw.restore();
    if (!mw.isVisible()) mw.show();
    mw.focus();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});
ipcMain.handle("forum:getAuth", () => {
  /* 登录态统一来自 auth-store（与顶栏 / 商店同源）；config.storeAuth 已废弃。 */
  /* 只为拿一个 locale 字段，没必要再整份读 + parse 几十 MB：走 config 缓存 */
  const c = loadConfigText(join(DATA(), "config.json"));
  const cfg = (c && c.obj) || {};
  const st = authStore.state();
  return {
    ok: true,
    signedIn: !!st.loggedIn,
    user: st.user || null,
    locale: cfg.locale === "en" ? "en" : "zh",
  };
});
ipcMain.handle("forum:setAuth", () => {
  /* 兼容旧调用：会话不再写 config.json（避免两份 token 打架），登录态走 auth:* 通道。 */
  return { ok: true, deprecated: true };
});
/* 论坛本地缓存结构：{ topics:[仅元数据], details:{[topicId]:{...}}, ui:{status,sort,q,lastReadAt} }。
   旧版三房间（rooms{general,bug,improve}）文件视为过期缓存，读到即忽略并覆盖为新结构。 */
const FORUM_TOPICS_MAX = 500;
const FORUM_DETAILS_MAX = 200;
const FORUM_TEXT_MAX = 20000;
const FORUM_IMG_CACHE_MAX = 200;
const FORUM_META_TEXT_MAX = 300;
const FORUM_BODY_KEYS = ["text", "body", "content", "html", "messages", "posts", "replies"];

function forumLocalDefault() {
  return { topics: [], details: {}, ui: { status: "", sort: "", q: "", lastReadAt: 0 } };
}
function forumTopicMeta(t) {
  if (!t || typeof t !== "object") return null;
  const id = String(t.id || t.topicId || "");
  if (!id) return null;
  const meta = { id };
  for (const k of Object.keys(t)) {
    if (k === "id" || FORUM_BODY_KEYS.includes(k)) continue;
    const v = t[k];
    if (v === undefined || typeof v === "function") continue;
    meta[k] = typeof v === "string" ? v.slice(0, FORUM_META_TEXT_MAX) : v;
  }
  return meta;
}
function forumDetailObj(d) {
  if (!d || typeof d !== "object" || Array.isArray(d)) return null;
  try {
    const out = JSON.parse(JSON.stringify(d, (k, v) =>
      typeof v === "string" && v.length > FORUM_TEXT_MAX ? v.slice(0, FORUM_TEXT_MAX) : v));
    return out && typeof out === "object" && !Array.isArray(out) ? out : null;
  } catch {
    return null;
  }
}
function forumNormalizeLocal(data) {
  const out = forumLocalDefault();
  const src = data && typeof data === "object" ? data : {};
  const topics = Array.isArray(src.topics) ? src.topics : [];
  out.topics = topics.map(forumTopicMeta).filter(Boolean).slice(0, FORUM_TOPICS_MAX);
  const details = src.details && typeof src.details === "object" ? src.details : {};
  for (const key of Object.keys(details)) {
    const d = forumDetailObj(details[key]);
    if (d) out.details[String(key)] = d;
  }
  const ui = src.ui && typeof src.ui === "object" ? src.ui : {};
  out.ui = {
    status: String(ui.status || "").slice(0, 32),
    sort: String(ui.sort || "").slice(0, 32),
    q: String(ui.q || "").slice(0, 200),
    lastReadAt: Number(ui.lastReadAt || 0) || 0,
  };
  return out;
}
function forumPruneImageCache() {
  /* 图片缓存按 imageId 存 forum/img/*.jpg；只保留最近 FORUM_IMG_CACHE_MAX 张（按 mtime） */
  try {
    const dir = join(forumDir(), "img");
    if (!fs.existsSync(dir)) return;
    const files = [];
    for (const name of fs.readdirSync(dir)) {
      if (!/\.jpg$/i.test(name)) continue;
      const fp = join(dir, name);
      let mtime = 0;
      try { mtime = fs.statSync(fp).mtimeMs || 0; } catch {}
      files.push({ fp, mtime });
    }
    if (files.length <= FORUM_IMG_CACHE_MAX) return;
    files.sort((a, b) => b.mtime - a.mtime);
    for (const f of files.slice(FORUM_IMG_CACHE_MAX)) {
      try { fs.unlinkSync(f.fp); } catch {}
    }
  } catch {}
}
ipcMain.handle("forum:localLoad", () => {
  try {
    const p = forumLocalPath();
    const data = readJson(p, null);
    /* 旧结构（带 rooms）或损坏文件：忽略内容并覆盖为新结构 */
    const isCurrent = data && typeof data === "object" && Array.isArray(data.topics) && !data.rooms;
    if (!isCurrent) {
      const empty = forumLocalDefault();
      try { writeJson(p, empty); } catch {}
      return { ok: true, data: empty };
    }
    return { ok: true, data: forumNormalizeLocal(data) };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});
ipcMain.handle("forum:localSave", (e, data) => {
  try {
    const clean = forumNormalizeLocal(data);
    const ids = Object.keys(clean.details);
    if (ids.length > FORUM_DETAILS_MAX) {
      const keep = new Set(ids.slice(-FORUM_DETAILS_MAX));
      for (const k of ids) if (!keep.has(k)) delete clean.details[k];
    }
    writeJson(forumLocalPath(), clean);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});
ipcMain.handle("forum:cacheImage", (e, opts) => {
  try {
    const id = String((opts && opts.id) || "");
    const b64 = String((opts && opts.base64) || "");
    if (!id || !b64) return { ok: false };
    fs.writeFileSync(forumCachePath(id), Buffer.from(b64, "base64"));
    forumPruneImageCache();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});
ipcMain.handle("forum:readCachedImage", (e, id) => {
  try {
    const fp = forumCachePath(id);
    if (!fs.existsSync(fp)) return { ok: false };
    const buf = fs.readFileSync(fp);
    return { ok: true, dataUrl: "data:image/jpeg;base64," + buf.toString("base64") };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});
ipcMain.handle("forum:compressImage", (e, opts) => {
  try {
    const raw = Buffer.from(String((opts && opts.base64) || ""), "base64");
    return compressForumJpeg(raw);
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});
ipcMain.handle("forum:pickImage", async (e) => {
  try {
    const parent = BrowserWindow.fromWebContents(e.sender) || win();
    const r = await dialog.showOpenDialog(parent, {
      title: I18n.t("选择图像"),
      properties: ["openFile"],
      filters: [{ name: I18n.t("图像"), extensions: ["png", "jpg", "jpeg", "webp", "gif"] }],
    });
    if (r.canceled || !r.filePaths[0]) return { ok: false, error: "cancelled" };
    const raw = fs.readFileSync(r.filePaths[0]);
    return compressForumJpeg(raw);
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

/* ---------------- 插件报错 → 弹窗确认 → 可见会话自动修复：渲染层回执（消费方 renderer/app-repair.js） ---------------- */
/* 报错总线只负责把错误推成弹窗（pluginRepair:error），「修没修好」只有渲染层那条新建的会话知道，
   于是收尾两条回执都落在这里：
   · `pluginRepair:report` —— 用户在那只窗里点了什么（shown / accepted / ignored / console / fail），
     一律落主日志（error.log），事后能按插件复盘「报错 → 弹窗 → 修没修」整条链；
   · `pluginRepair:result` —— 那轮修复会话的结论：判成真修好了才清掉该插件该错误码的去抖窗口
     （同类错误再犯要能重新弹报告，而不是被 60s 窗口吞掉），并把「修完了」广播给所有还开着的窗
     （主窗的插件卡片由 app-repair.js 自己刷，`pluginRepair:done` 是给各插件控制台窗预留的通知，
     谁订阅谁刷、没人订阅也无副作用）。
   两条都只回 { ok }，异常一律不外抛 —— 渲染层本来就吞异常，主进程更不该成为新的报错源。 */
ipcMain.handle("pluginRepair:report", async (e, payload) => {
  try {
    const p = payload && typeof payload === "object" ? payload : {};
    errLog(
      "[plugin-repair] " +
        String(p.event || "?") +
        " plugin=" + String(p.pluginId || p.pluginName || "") +
        " code=" + String(p.code || "") +
        (p.sessionId ? " session=" + String(p.sessionId) : "") +
        (p.note ? " note=" + String(p.note).replace(/\r?\n/g, " ").slice(0, 300) : ""),
    );
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

ipcMain.handle("pluginRepair:result", async (e, payload) => {
  try {
    const p = payload && typeof payload === "object" ? payload : {};
    const pluginId = String(p.pluginId || "");
    const code = String(p.code || "");
    const repairOk = !!p.repairOk;
    errLog(
      "[plugin-repair] result plugin=" + (pluginId || String(p.pluginName || "")) +
        " code=" + code +
        " ok=" + (p.ok !== false ? 1 : 0) +
        " repairOk=" + (repairOk ? 1 : 0) +
        " outcome=" + String(p.outcome || "") +
        (p.restarted ? " restarted=1" : "") +
        (p.reason ? " reason=" + String(p.reason).replace(/\r?\n/g, " ").slice(0, 300) : ""),
    );
    if (repairOk) {
      try { resetDebounce(pluginId, code); } catch {}
      const notice = { pluginId, code, repairOk: true, sessionId: String(p.sessionId || ""), at: Date.now() };
      for (const w of BrowserWindow.getAllWindows()) {
        try {
          if (!w.isDestroyed()) w.webContents.send("pluginRepair:done", notice);
        } catch {}
      }
    }
    return { ok: true, repairOk };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});

/* ---------------- 窗口 ---------------- */

/* 后台不降频（常驻编排器：用户切走是常态，定时器降频 / 渲染停摆都会让界面「看着不动」，
   完成音 / 提问音那一拍也会被推迟到用户切回窗口 —— 用户报的「后台跑完没声音、切回来才响」）。
   实测口径（2026-10，本机开发态 + 独立数据目录、单独探针复核）：
     · 有这几项：最小化 150 秒 / 全屏遮挡 90 秒时，页面 document.hidden 恒为 false，
       渲染层 2 秒心跳照跳（150 秒里 75 次）、AudioContext 时钟 1:1 前进（54.6s → 204.6s）、
       队列清空后 21ms~2s 内就响；
     · 去掉 backgroundThrottling:false 与这四条（对照组）：同样的最小化场景里定时器被降到
       一分钟一跳、AudioContext 时钟停走 —— 那一拍就只能等切回窗口。
   四个开关各管一段：renderer-backgrounding（后台进程降级）、background-timer-throttling
   （定时器降频）、backgrounding-occluded-windows（被别的窗口盖住也当后台）、
   CalculateNativeWinOcclusion（Windows 原生遮挡判定，会把"被整片盖住"当不可见并挂起页面）。
   除此之外还有一道保险：主进程的完成音心跳（sound:watch → sound:tick，见 setSoundWatch），
   让判定不 depend 渲染层定时器。改动前先看这两处的实测结论，别凭猜测删。 */
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.commandLine.appendSwitch("disable-background-timer-throttling");
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");
app.commandLine.appendSwitch("disable-features", "CalculateNativeWinOcclusion");

app.whenReady().then(() => {
  /* Windows 系统通知（任务完成提醒）要求有 AppUserModelID，否则 new Notification 静默
     不显示 / 显示成 electron.app.Electron。值必须与 build.json 的 appId 一致（NSIS 生成的
     开始菜单快捷方式用的就是它）。开发态没有快捷方式，通知可能不弹 —— 渲染层还有
     应用内完成卡片兜底（见 renderer/app-notify.js）。 */
  try {
    app.setAppUserModelId("com.mtnode.pipeline-console");
  } catch (e) {
    errLog("[notify] setAppUserModelId 失败：" + ((e && e.message) || e));
  }
  /* 隐藏原生窗口菜单栏（File/Edit/View/Window/Help），按键快捷方式由渲染层自行处理 */
  Menu.setApplicationMenu(null);
  /* 全局音视频锁：上一个进程留下的残留锁文件，会让节点白白报「已有任务进行中」。
     启动时清一次，但只清「写下这把锁的进程已经不在了」的那种（另一个还没退干净的实例
     可能真的在跑任务，那种锁交给取锁时的活性判定，不在这里硬清）。
     判定口径见 media-gen-global-lock.js 头部。 */
  try {
    const staleLock = loadMediaGenLock();
    let ownerAlive = false;
    if (staleLock && staleLock.pid) {
      try {
        process.kill(Number(staleLock.pid), 0);
        ownerAlive = true;
      } catch (e) {
        ownerAlive = !!(e && e.code === "EPERM"); /* EPERM = 进程在，只是没权限发信号 */
      }
    }
    if (!staleLock || !staleLock.pid || !ownerAlive) clearMediaGenLock();
  } catch (e) {
    errLog("[media-lock] 启动清理残留锁失败：" + String((e && e.message) || e));
  }
  migrateLegacyWorkflows();
  migrateLegacyStoreAuth();
  /* 微信 / QQ 通道：应用一起来就把通道拉起来（上次是开着的就自动重连）。
     只在应用运行期间存在 —— 退出即停，不装守护进程（本轮共识）。失败不影响启动。 */
  try {
    im();
  } catch (e) {
    errLog("[im] 通道初始化失败：" + ((e && e.message) || e));
  }
  /* 会话转写（agentSessions）从 config.json 拆到 agent-sessions/：首次进入时迁移
     （config.json 那种几十 MB 的会话已确认拆出后，dshConfig / localeFromDisk /
     config:load 读的都只剩设置），迁移失败什么都保留原样（见 store 文件头）。
     对账也在这一步：一次把索引与磁盘对齐，之后靠 .reconciled.json 跳过重扫。
     全同步 —— 迁移要读那份旧 config.json（本机 75 MB），放这里才能保证渲染层第一次
     config:load 拿到的就已经是拆完的形态（与 migrateLegacyStoreAuth 同口径）。 */
  try {
    const sr = sessionStore().ensureReady(true);
    if (sr && sr.migrated) errLog("[sessions] 启动迁移完成");
  } catch (e) {
    errLog("[sessions] 确保会话存储失败：" + String((e && e.message) || e));
  }
  /* 首启不再注入「快速开始」示例画布：数据目录里没有画布时，渲染层按原有兜底
     新建一张空白「默认画布」。已有画布的用户（含升级）什么都不做。 */
  /* 画布备份：启动片刻后先做一次基线（无改动的后续 tick 自动跳过），之后每 5 分钟一次 */
  setTimeout(workflowBackupTick, 5000);
  setInterval(workflowBackupTick, WF_BACKUP_MS);
  applyMainLocale(localeFromDisk());
  crashReport.installAppHandlers();
  /* dsh 网关随应用启动(幂等,失败不阻塞应用;引擎自愈见 main-dsh.js) */
  /* 起网关之前先把子代理策略写进 cordis.yml：否则首次启动（以及升级后第一次启动）
     还是按 dsh 自带的 maxDepth 3 在跑。配置读不到时按默认策略（深度 1）收口。 */
  try {
    syncSubagentPolicy(readJson(path.join(DATA(), "config.json"), {}));
  } catch {}
  /* 上下文压缩策略同一时机：否则首次启动仍是 dsh 自带触发线（声明窗口 1M × 0.8
     = 800k token 才压，本机永远到不了）。默认「开 · 中档」，与出货组合行一致。 */
  try {
    syncCompactPolicy(readJson(path.join(DATA(), "config.json"), {}));
  } catch {}
  /* 「简报模型」同一时机（配置读不到 = 快照为空 = 跟随会话模型，照常可用） */
  try {
    syncBriefModel(readJson(path.join(DATA(), "config.json"), {}));
  } catch {}
  /* 输入补全的费用台账同一时机读回（userData/fim-usage.json，见 fimUsageTrack 的文件头）：
     放到第一批 IPC 之前读掉，面板一打开就是上次的账，不必等第一次补全。 */
  try {
    fimUsageState();
  } catch (e) {
    errLog("[fim-usage] 启动读回失败：" + String((e && e.message) || e));
  }
  dsh().ensureStarted().catch(() => {});
  /* MCP 服务端随应用启动（幂等；失败只记日志，不阻塞应用）——
     第三方客户端接进来时才有服务端可连，stdio 桥也是靠这个端口发现主进程的。 */
  mcp()
    .start()
    .catch(() => {});
  /* 首绘主题：把 config.json 里的 theme 提前交给渲染层（additionalArguments → preload 暴露成
     window.__MTNODE_BOOT_THEME__ → renderer/theme-boot.js 在 <body> 第一个子元素处就挂上
     皮肤类），窗口底色也按它取 —— 否则亮色档开机先是主窗 backgroundColor 那屏深石墨，
     一秒后才翻成浅灰（「旧样式残留」的另一半）。读盘走与 config:load 同一份缓存，零额外 I/O。 */
  const bootThemeName = (() => {
    try {
      const c = loadConfigText(join(DATA(), "config.json"));
      return comfyTheme.normalizeTheme(c && c.obj && c.obj.theme);
    } catch (_) {
      return "skeuo-dark";
    }
  })();
  comfyTheme.initThemeBus({
    getTheme: () => {
      try {
        const c = loadConfigText(join(DATA(), "config.json"));
        return c && c.obj && c.obj.theme;
      } catch {
        return bootThemeName;
      }
    },
  });
  mainWin = new BrowserWindow({
    width: 1500,
    height: 940,
    minWidth: 1000,
    minHeight: 640,
    title: I18n.t("MTNode AI工作站 · MTNode AI Orchestrator"),
    icon: join(__dirname, "build", "icon.png"),
    /* 底色 = 主题底（对齐 renderer/theme-boot.js 的 THEME_WINDOW_BG） */
    backgroundColor: comfyTheme.windowBgForTheme(bootThemeName),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webviewTag: true,
      preload: join(__dirname, "preload.js"),
      /* 首绘主题（见上面 bootThemeName；preload.js 与 renderer/theme-boot.js 认这个前缀） */
      additionalArguments: ["--mtnode-theme=" + bootThemeName],
      /* 主窗永不按「后台」对待：后台节流会把「任务跑完该响的那一拍」推迟到用户切回来。
         （实测见上面四个命令行开关那段注释：有这一条时最小化 / 被盖住都照响）。
         完成音与提问音只走渲染层 WebAudio，故「判定时机」另有一条主进程心跳兜底
         （setSoundWatch）；命令行那四个开关是同一目的的全局兜底。 */
      backgroundThrottling: false,
    },
  });
  mainWin.loadFile(join(__dirname, "renderer", "index.html"));
  /* 放行三类权限，都只认本机页面（file: / 自定义协议）：
       ① **媒体权限**（media / audioCapture / videoCapture）：Electron 默认拒绝一切权限请求，
          语音输入（对话输入框的录音按钮，走 dsh 官方本地 SenseVoice）会直接拿不到 getUserMedia；
       ② **剪贴板写入**（clipboard-sanitized-write）：渲染层自己的复制按钮走异步剪贴板 API 时
          Chromium 要复查这条权限，此前它不是「被拒就是成功」，而是**一律拒** —— 用户看到的就是
          「点复制按钮报错 / 复制失败」（设置页 API Key、画布节点 OUTPUT 面板都撞过）。
          只放「写」，**不放 clipboard-read**（读剪贴板是另一件事，别顺手放开）。
       ③ **全屏**（fullscreen）：Electron 39 里点击 `<video controls>` 原生全屏键或调
          `requestFullscreen()` 会先向 session 申请 `fullscreen` 权限，未放行时点按钮静默无反应
          （外部 `http(s):` 页面仍由 `isLocalPage(url)` 拒绝）。
     其余权限（通知 / 定位 / 摄像头以外的…）仍走 Electron 默认拒绝 —— 要新增就显式加进下面三个
     集合之一，不要整放开。两个 handler 都装：request 管「请求时批准」，check 管「已授权状态下
     复查」。装在 loadFile 之后、用户点录音或全屏之前，时序上稳（handler 生效与页面加载无关）。
     注：剪贴板这条路渲染层仍保留 preload 桥兜底（renderer/app-clipboard.js 的三级链路），
     放行只是让最标准的 ① 也能直接用。 */
  {
    const MEDIA_PERMISSIONS = new Set(["media", "audioCapture", "videoCapture"]);
    const CLIPBOARD_PERMISSIONS = new Set(["clipboard-sanitized-write"]);
    const FULLSCREEN_PERMISSIONS = new Set(["fullscreen"]);
    const isLocalPage = (url) => !/^https?:/i.test(String(url || ""));
    const permissionAllowed = (permission) =>
      MEDIA_PERMISSIONS.has(permission) ||
      CLIPBOARD_PERMISSIONS.has(permission) ||
      FULLSCREEN_PERMISSIONS.has(permission);
    const ses = mainWin.webContents.session;
    ses.setPermissionRequestHandler((wc, permission, callback, details) => {
      const url = (details && details.requestingUrl) || (wc && wc.getURL && wc.getURL()) || "";
      callback(permissionAllowed(permission) && isLocalPage(url));
    });
    ses.setPermissionCheckHandler((wc, permission, requestingOrigin, details) => {
      const url = (details && details.requestingUrl) || requestingOrigin || "";
      return permissionAllowed(permission) && isLocalPage(url);
    });
  }
  /* 应用目录零数据：启动只读体检（违规即记日志 + 弹窗报警，不静默写入） */
  try { auditAppDirData(); } catch (err) { console.warn("[appdir-audit] 体检失败：" + ((err && err.message) || err)); }
  /* 禁止主窗被链接导航走；改为嵌套 modal 对话框打开 */
  mainWin.webContents.on("will-navigate", (ev, url) => {
    const cur = mainWin.webContents.getURL();
    if (url && url !== cur) {
      /* 开发页预览（renderer/app-apps-dev.js 的 iframe）走 mtnode-preview:// 自定义协议
         （apps-store.js 注册）：那是本机应用目录自己的静态页，放行不拦。 */
      if (/^mtnode-preview:/i.test(url)) return;
      ev.preventDefault();
      if (/^https?:\/\//i.test(url) || /^file:/i.test(url)) {
        openContentViewDialog({
          parent: mainWin,
          url,
          title: url,
        });
      }
    }
  });
  mainWin.webContents.setWindowOpenHandler(({ url }) => {
    const u = String(url || "");
    if (/^https?:\/\//i.test(u) || /^file:/i.test(u)) {
      openContentViewDialog({ parent: mainWin, url: u, title: u });
    } else if (/^mailto:/i.test(u)) {
      try {
        shell.openExternal(u);
      } catch {}
    }
    return { action: "deny" };
  });
  /* ── 内嵌 webview 白名单（主窗只认一只 guest：DeepSeek 官网会话页）───────────────
     页面侧用 <webview src="https://chat.deepseek.com/…" partition="persist:deepseek">
     内嵌官网；主进程这一侧是唯一收口处，条件不满足就整笔拒挂（ev.preventDefault）：
       · 总开关 webviewAttachAllowed（默认开，渲染层可经 api.webviewSetEnabled 关）；
       · partition 必须正好是 persist:deepseek（guest 只能用这只专用会话，不碰主窗 session）；
       · src 必须是 https 且 host 是 chat.deepseek.com（含子域），别的站一律不进。
     放行后还把 webPreferences 改写成死值：guest 无 Node、开 contextIsolation 与沙箱、
     同源策略不许关、不许再挂 webview，并且**剥掉渲染层传进来的 preload**（任何人写
     preload= 都不生效）—— 内嵌官网不需要宿主桥，给了就等于把桥开到外网站上。 */
  const DEEPSEEK_WEBVIEW_PARTITION = "persist:deepseek";
  /* 已挂上来的 guest 登记簿：只用于主窗关闭时一次性销毁（见下面的 closed 处理）。
     窗口最小化、切画布、切视图都**不**碰它 —— guest 的存活期就是主窗的存活期。 */
  const deepseekGuests = new Set();
  const isDeepseekHost = (u) => {
    try {
      const url = new URL(String(u || ""));
      if (url.protocol !== "https:") return false;
      const h = url.hostname.toLowerCase();
      return h === "chat.deepseek.com" || h.endsWith(".chat.deepseek.com");
    } catch {
      return false;
    }
  };
  mainWin.webContents.on("will-attach-webview", (ev, webPreferences, params) => {
    const src = String((params && params.src) || "");
    const part = String((webPreferences && webPreferences.partition) || "");
    if (!webviewAttachAllowed || part !== DEEPSEEK_WEBVIEW_PARTITION || !isDeepseekHost(src)) {
      ev.preventDefault();
      errLog(
        "[webview] 拒绝挂载 guest：" + (src || "(空 src)") + " partition=" + (part || "(空)") + " enabled=" + webviewAttachAllowed
      );
      return;
    }
    webPreferences.nodeIntegration = false;
    webPreferences.nodeIntegrationInSubFrames = false;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
    webPreferences.webSecurity = true;
    webPreferences.allowRunningInsecureContent = false;
    webPreferences.webviewTag = false;
    /* 后台节流：主窗是 backgroundThrottling:false，但 guest 是另一只 webContents，
       这一项不继承 —— 不显式关掉，主窗最小化 / 被盖住 / 切到别的视图后页面定时器被降到
       1Hz（答案流、心跳、"还在生成"的动画一起停），切回来就是一只卡住的页面。 */
    webPreferences.backgroundThrottling = false;
    delete webPreferences.preload;
    delete webPreferences.preloadURL;
  });
  /* guest 里点出去的链接：DeepSeek 自己的页面在 guest 内就地打开（不新开窗口），
     外链（OAuth / 文档 / 帮助 …）一律交系统浏览器 —— 应用里不长第二张外网站。
     顺带登记这只 guest（主窗关掉时统一销毁），退出时自己摘掉自己。 */
  mainWin.webContents.on("did-attach-webview", (_e, guest) => {
    deepseekGuests.add(guest);
    guest.once("destroyed", () => deepseekGuests.delete(guest));
    /* guest 里按 F2 = 收回抽屉（用户口径：呼出后再按一次要收掉）。
       F1–F4 的判键在主窗渲染层（renderer/app-status-keys.js），但焦点一旦落进这只
       内嵌的 chat.deepseek.com，按键就只在 guest 里走，冒不到主窗 —— 于是「再按一次
       收不回」的现场就是这么来的。这里在 guest 的 before-input-event 上把 F2 截下来
       （不再传给网页），转给主窗渲染层走同一份 toggle。修饰键组合一律放行（Alt+F2 等
       是系统 / DevTools 的键，不抢）。 */
    guest.on("before-input-event", (ev, input) => {
      const inp = input || {};
      if (inp.type !== "keyDown" || inp.key !== "F2") return;
      if (inp.control || inp.alt || inp.meta || inp.shift) return;
      if (inp.isAutoRepeat) return;
      try {
        ev.preventDefault();
      } catch {}
      try {
        if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("deepseek:hotkey", "F2");
      } catch {}
    });
    guest.setWindowOpenHandler(({ url }) => {
      const u = String(url || "");
      if (isDeepseekHost(u)) {
        try {
          guest.loadURL(u);
        } catch {}
      } else if (/^https?:\/\//i.test(u) || /^mailto:/i.test(u)) {
        try {
          shell.openExternal(u);
        } catch {}
      }
      return { action: "deny" };
    });
  });
  /* 关闭主窗 = 按用户选过的口径处理：最小化到任务栏，还是退出程序。
     口径存 config.json 的 window.closeAction（"ask" = 还没选过）：
       · 第一次点 ✕ → 问一次，并把这次的选择记下来，以后直接按它执行；
       · 设置里（设置 · 窗口）可随时改成 每次询问 / 最小化 / 直接退出。
     最小化：不退出、不销毁渲染层，任务继续在后台跑（完成时仍由渲染层弹系统通知 + 应用内卡片）；
     退出：markQuitting 后 app.quit，走 before-quit 那套收尾。
     另外托盘菜单「退出」仍是直接退出（不弹这个询问）。 */
  let closeAsking = false;
  const minimizeMainWin = () => {
    try {
      /* 托盘按需建（最好有：后台任务数、「全部终止运行」、直接退出都在托盘菜单里）；
         建不出来也不影响最小化，任务栏图标点回来即可。 */
      trayNotify.ensureTray();
      if (mainWin && !mainWin.isDestroyed()) mainWin.minimize();
    } catch (e) {
      errLog("[close] 最小化失败：" + ((e && e.message) || e));
    }
  };
  mainWin.on("close", (ev) => {
    if (trayNotify.isQuitting()) return;
    const pref = closeActionFromDisk();
    /* 选过「直接退出」：这次就是真关，不拦 */
    if (pref === "quit") {
      trayNotify.markQuitting();
      app.quit();
      return;
    }
    ev.preventDefault();
    /* 选过「最小化」：不再问，直接缩回任务栏 */
    if (pref === "minimize") {
      minimizeMainWin();
      return;
    }
    if (closeAsking) return; /* 询问框还开着：重复点 ✕ 不再叠一层 */
    closeAsking = true;
    let choice = 0;
    try {
      choice = dialog.showMessageBoxSync(mainWin, {
        type: "question",
        title: "关闭 MTNode",
        message: "关闭主窗口时：最小化到任务栏，还是退出程序？",
        detail:
          "这个选择会被记住，以后点 ✕ 直接按它执行（随时可在「设置 · 窗口」里改）。\n" +
          "最小化后程序继续在后台运行，正在跑的任务不受影响；退出会结束所有运行。",
        buttons: ["最小化到任务栏", "退出程序"],
        defaultId: 0,
        cancelId: 0, /* 关掉询问框（Esc / ✕）= 最小化，不误杀后台任务 */
        noLink: true,
      });
    } catch (e) {
      errLog("[close] 询问失败，按最小化处理：" + ((e && e.message) || e));
      choice = 0;
    } finally {
      closeAsking = false;
    }
    const want = choice === 1 ? "quit" : "minimize";
    /* 记住这次的选择（写不进去也不影响本次行为） */
    try {
      setCloseActionOnDisk(want);
    } catch (e) {
      errLog("[close] 记住关闭方式失败：" + ((e && e.message) || e));
    }
    if (want === "quit") {
      trayNotify.markQuitting();
      app.quit();
      return;
    }
    minimizeMainWin();
  });
  mainWin.on("closed", () => {
    closeContentViewWin();
    /* 内嵌 DeepSeek guest 随主窗一起销毁：Electron 默认会带走，这里显式做一遍 ——
       退出路径上主窗先销毁、guest 后收尾的那段窗口期里，别留一只还在跑
       chat.deepseek.com 的孤立渲染进程（最小化 / 切画布走的不是这条路，guest 原样活着）。 */
    for (const g of deepseekGuests) {
      try {
        if (g && !g.isDestroyed()) g.destroy();
      } catch (_) {}
    }
    deepseekGuests.clear();
    /* 快捷会话小窗跟着主窗一起关（共识 q7）：它是主窗渲染层的「遥控器」，
       主窗没了就没有会话可发指令，留着只会是一只只会报「主窗口不可用」的空窗。 */
    try {
      if (miniChat) miniChat.destroy();
    } catch (_) {}
    setSoundWatch(false); /* 窗口没了：完成音心跳跟着停（否则往后每 2 秒空转一次） */
    mainWin = null;
    try { shutdownAppPlugins(); } catch {}
  });
  /* 主窗渲染层没了 → 它发起的运行也不存在了，回收全部宿主外部进程（函数节点绑定进程随之消失） */
  mainWin.webContents.once("destroyed", () => {
    /* 渲染层没了 → 活跃函数运行再没人收结果：终止线程 + 回收其进程 */
    try { if (fnRuntime) fnRuntime.shutdown().catch(() => {}); } catch {}
    procHost.killAll().catch(() => {});
  });
  registerUpdateIpc(() => mainWin);
  /* 快捷会话小窗（本次需求）：唯一实例 + 窗内 F1（原来是全局热键，本轮改口径）+ 位置记忆。
     窗口本体不跑 agent：请求经 minichat:req 中继给上面这只 mainWin 的渲染层执行
     （renderer/app-mini-chat-host.js），所以我们只需要把「主窗在哪」告诉它。 */
  try {
    miniChat = createMiniChat({
      app,
      BrowserWindow,
      ipcMain,
      screen,
      globalShortcut,
      /* 正文里的 Markdown 链接交系统浏览器打开（只放行 http(s)/mailto，见 mini-chat-window.js） */
      shell,
      /* 粘贴截图（本轮需求）：位图只在主进程拿得到，小窗那个 sandbox 页面拿不到 */
      clipboard,
      getMainWin: () => mainWin,
      iconPath: join(__dirname, "renderer", "img", "tray.png"),
      htmlPath: join(__dirname, "renderer", "mini-chat.html"),
      preloadPath: join(__dirname, "preload-mini-chat.js"),
      /* 尺寸 / 位置记忆只写用户数据目录（不落应用文件夹，见 AGENTS.md） */
      storePath: join(DATA(), "mini-chat.json"),
      themeBus: comfyTheme,
      t: (s) => I18n.t(s),
      i18nDict: () => ({
        title: I18n.t("快捷会话"),
        list: I18n.t("会话列表"),
        newSession: I18n.t("新建会话"),
        /* 「＋」的 tooltip 带上快捷键（Ctrl + N，见 renderer/app-mini-chat.js 的 keydown） */
        newSessionHotkey: I18n.t("新建会话（Ctrl + N）"),
        close: I18n.t("关闭"),
        goto: I18n.t("在主窗口打开该会话"),
        stop: I18n.t("停止"),
        /* 删除这条会话（本轮需求）：按钮 tooltip + 两段式确认的两态键面 + 完成提示 */
        delSession: I18n.t("删除这条会话"),
        delConfirmShort: I18n.t("删掉？"),
        delConfirm: I18n.t("再点一下删除这条会话（连会话记录一起删掉，不可恢复）"),
        delDone: I18n.t("会话已删除"),
        send: I18n.t("发送"),
        placeholder: I18n.t("输入指令…（Enter 发送，Shift+Enter 换行）"),
        sessions: I18n.t("会话"),
        running: I18n.t("运行中"),
        queued: I18n.t("排队中"),
        paused: I18n.t("已暂停"),
        emptyNoSession: I18n.t("还没有会话，点右上角 ＋ 新建一条"),
        emptyNoReply: I18n.t("这条会话还没有回复"),
        waiting: I18n.t("正在跑，跑完这里会出现它的回复…"),
        sent: I18n.t("已下发"),
        /* 自己那句落在消息结尾，前面一行小字（常显，见 renderer/mini-chat.html） */
        yourMsg: I18n.t("你的指令"),
        emptyText: I18n.t("先写一句指令"),
        failed: I18n.t("操作失败"),
        mainNotReady: I18n.t("主窗口不可用，先在主窗口打开一次"),
        timeout: I18n.t("主窗口没有响应，稍后再试"),
        sessionMissing: I18n.t("这条会话已不存在"),
        hotkeyFail: I18n.t("F1 被其它程序占用，用左下角入口按钮打开"),
        /* 项目文件夹那一行小字 + 输入框上方那两枚模式开关（本轮需求） */
        wsLabel: I18n.t("项目文件夹"),
        wsFrom: I18n.t("来源："),
        noWs: I18n.t("未设置目录"),
        noWsHint: I18n.t("这条会话还没解析出项目文件夹（主窗口里给它设一个工作目录即可）"),
        grill: I18n.t("拷问需求"),
        hotfix: I18n.t("热修"),
        grillTip: I18n.t("拷问需求：开启后每轮先问清再动手（与「热修」互斥）"),
        hotfixTip: I18n.t(
          "热修：最快路径 —— 只在真有歧义时问一句，不写文档、不跑 smoke test（与「拷问需求」互斥）",
        ),
        /* 粘贴截图（本轮需求）：提示条文案 + 胶囊条 / 缩略图的 tooltip */
        shotAdded: I18n.t("已添加截图"),
        needSession: I18n.t("先新建或选一条会话，再贴截图"),
        shotFail: I18n.t("截图没能存下来，再贴一次"),
        imgDel: I18n.t("删掉这张图"),
        imgOpen: I18n.t("点开看大图（系统看图程序）"),
        /* 左栏分组折叠 + 组内「＋」（本轮需求） */
        foldGroup: I18n.t("折叠这一组"),
        unfoldGroup: I18n.t("展开这一组"),
        groupNew: I18n.t("在这个文件夹里新建会话"),
        /* 上方条的模型选择（本轮需求）：tooltip + 清单为空时的占位项 */
        model: I18n.t("模型"),
        modelTip: I18n.t("模型：这条会话用哪只模型（只改这一条会话）"),
        noModel: I18n.t("（无可用模型）"),
      }),
      log: (msg) => {
        try {
          errLog(msg);
        } catch (_) {}
      },
    });
    miniChat.register();
  } catch (e) {
    errLog("[minichat] 初始化失败：" + ((e && e.message) || e));
    miniChat = null;
  }
  /* ── 应用窗口里的宿主快捷键（F1–F4 / Ctrl+Tab）────────────────────────────
     现场（用户报的 bug）：应用窗口（mt-tex 等）里按这几颗键毫无反应 —— 判键那两份脚本
     （renderer/app-status-keys.js、renderer/app-fim.js）只加载在主窗 index.html，
     而应用窗口是另一只 BrowserWindow，页面还是应用自己的 index.html。
     preload-app.js 现在给每个应用窗口无条件注入 renderer/app-hotkeys.js（只判键、只转发），
     键经 "__mtnodeHostKey" 走到这里，按**主窗同一套语义**执行：
       · "fim"     → 翻输入补全总开关（与 fim:setEnabled 同一条写盘 + 广播，主窗那颗
                     #btnFim 与别的应用窗口一起跟上）
       · "F1"      → 快捷会话小窗开 / 关（mini-chat-window.js 的 toggle，主进程是唯一实现）
       · "F2/3/4"  → 主窗亮出来 + 聚焦，再经 "status:hotkey" 交给主窗渲染层走
                     renderer/app-status-keys.js 的同一个 press（动作不另抄一份） */
  ipcMain.handle("hostkey:run", async (e, key) => {
    const k = String(key || "");
    if (k === "fim") {
      let on = false;
      try {
        const c = loadConfigText(join(DATA(), "config.json"));
        const f = c && c.obj && c.obj.fim;
        on = !!(f && f.on === true); /* 没写过 = 默认关，与 renderer/app-fim.js 同口径 */
      } catch (_) {}
      const r = await setFimEnabled(!on);
      return Object.assign({ ok: true, key: k }, r || {});
    }
    if (k === "F1") {
      if (miniChat) {
        try {
          return Object.assign({ ok: true, key: k }, miniChat.toggle() || {});
        } catch (err) {
          errLog("[hostkey] F1 失败：" + ((err && err.message) || err));
        }
      }
      return { ok: false, key: k, error: "no_minichat" };
    }
    if (k === "F2" || k === "F3" || k === "F4") {
      try {
        if (mainWin && !mainWin.isDestroyed()) {
          if (mainWin.isMinimized()) mainWin.restore();
          mainWin.show();
          mainWin.focus();
          mainWin.webContents.send("status:hotkey", k);
          return { ok: true, key: k };
        }
      } catch (err) {
        errLog("[hostkey] 转发主窗失败：" + ((err && err.message) || err));
      }
      return { ok: false, key: k, error: "no_main" }; /* 主窗还没建：如实回失败，不假装成功 */
    }
    return { ok: false, key: k, error: "unknown" };
  });
  /* ── 截图标注工具（Ctrl + Alt + A）────────────────────────────────────────
     拍屏 → 全屏置顶浮层里「像微信那样」框选关键区域 → 裁剪图上标注 + 写备注 →
     成品 PNG 落 captures/、带编号清单的 Markdown 写进剪贴板（粘进 Agent 输入框即可）。
     这几件事只有主进程能做：全局热键、置顶全屏窗、跨窗口抓屏、系统剪贴板。
     注册失败（被别的程序占了）如实说明一次，绝不静默失效 —— 用户按了没反应最难查。 */
  try {
    screenshotTool = createScreenshotTool({
      BrowserWindow,
      screen,
      ipcMain,
      globalShortcut,
      clipboard,
      htmlPath: join(__dirname, "renderer", "screenshot.html"),
      preloadPath: join(__dirname, "preload-screenshot.js"),
      outDir: mk(CAPTURE_DIR()),
      capture: (params) => shotCapture().capture(params || {}),
      listWindows: () => shotCapture().listWindows(),
      /* 「保存」= 系统另存为对话框；「打开文件夹」= 与文件树 / Markdown 阅读器同一条兜底出口 */
      dialog: dialog,
      reveal: (p) => revealInFolder(p),
      /* Agent 要截屏时的询问窗（**兜底层**）：渲染层那只对话框（renderer/app-shot.js 的
         askWhat：写一句话 + 可选本机图片路径）先问过用户，它点头点「开始截图…」才走到这里，
         那时 payload 带 confirmed:true，这只原生窗就不再弹（见 shot:agent）。
         只有老渲染层 / 没有对话框能力时才会落到这里 —— 抢屏之前仍然必须由用户点头。 */
      confirm: async (reason) => {
        const why = String(reason || "").trim();
        try {
          const r = await dialog.showMessageBox(
            mainWin && !mainWin.isDestroyed() ? mainWin : undefined,
            {
              type: "question",
              title: I18n.t("截图标注"),
              message: I18n.t("Agent 想请你截一张图并标注"),
              detail:
                (why ? why + "\n\n" : "") +
                I18n.t(
                  "同意后会冻结鼠标所在那块屏幕：框选 → 标注 → 完成，图和你写的备注直接交回这次会话。",
                ),
              buttons: [I18n.t("开始标注"), I18n.t("暂不")],
              defaultId: 0,
              cancelId: 1,
              noLink: true,
            },
          );
          return !!(r && r.response === 0);
        } catch (_) {
          return false;
        }
      },
      log: (msg) => {
        try {
          errLog(msg);
        } catch (_) {}
      },
    });
    screenshotTool.registerIpc();
    /* Agent 侧的入口（renderer/app-shot.js → 这里）：一次性把「询问 → 冻结 → 标注 → 成品」
       走成一次请求，回来的就是那张 PNG 的绝对路径 + 编号清单。 */
    try {
      ipcMain.removeHandler("shot:agent");
    } catch (_) {}
    ipcMain.handle("shot:agent", async (_e, payload) => {
      if (!screenshotTool) return { ok: false, error: I18n.t("截图失败") };
      /* confirmed = 渲染层那只对话框（写一句话 + 可选本机图片路径）已经问过用户，
         主进程不再弹原生询问窗。老渲染层不带这个字段 → 照旧先问一句再抢屏。 */
      return screenshotTool.request({ reason: String((payload && payload.reason) || "").slice(0, 300), confirmed: !!(payload && payload.confirmed) });
    });
    const hk = screenshotTool.registerHotkey();
    if (!hk || hk.ok !== true) {
      /* 注册不上（多半被别的软件占了）只记日志，**不再弹「快捷键冲突」警告窗**：
         用户口径是开机路径上不要这种拦截；状态仍可从 screenshotTool.hotkey() 读到。 */
      errLog("[shot] " + ((hk && hk.error) || I18n.t("全局快捷键不可用")));
    } else {
      /* 热进程预热：这台机上「裸起一只 PowerShell」就要 158ms，加载截图那段 C# 再加 246ms ——
         用户按快捷键的第一下会白等这四百来毫秒（实测串起来 1.1~1.3s 才见画面）。
         启动后先把常驻解释器拉起来并编译一次（约 380ms，一次性），之后每次抓屏就只剩
         130~180ms。放后台跑，不挡启动；失败也不影响一次性路径（runScript 自己会退回）。 */
      setTimeout(() => {
        try {
          if (_shotCapture && typeof _shotCapture.warm === "function")
            _shotCapture
              .warm()
              .then((r) => {
                if (r && r.ok === true) errLog("[shot] 常驻抓屏进程已就绪（" + (r.ms || 0) + "ms）");
                else errLog("[shot] 常驻抓屏预热未成功（退回一次性进程）：" + ((r && r.error) || "?"));
              })
              .catch((e) => errLog("[shot] 常驻抓屏预热异常：" + ((e && e.message) || e)));
        } catch (_) {}
      }, 1500);
    }
    /* 快捷键状态的只读出口：注册失败只在日志里说（开机路径不弹拦截），但界面得能如实
       告诉用户「这颗键没生效」—— 截图对话框（renderer/app-shot.js）进来就读一次，
       没注册上就在提示行里写明「用这只窗里的按钮照样能截」。 */
    try {
      ipcMain.removeHandler("shot:status");
    } catch (_) {}
    ipcMain.handle("shot:status", () => {
      try {
        const s = screenshotTool && typeof screenshotTool.hotkey === "function" ? screenshotTool.hotkey() : null;
        return s || { ok: false, accel: "", error: I18n.t("截图工具没起来") };
      } catch (e) {
        return { ok: false, accel: "", error: String((e && e.message) || e) };
      }
    });
  } catch (e) {
    errLog("[shot] 初始化失败：" + ((e && e.message) || e));
    screenshotTool = null;
  }
  /* 快捷会话小窗：应用重新拿到前台就把它抬回最上层（本次修复 —— 用户报「微信 Alt+A 截图
     回来小窗整只不见了」）。为什么挂在「应用获得焦点」上：截图浮层在前台时去抢 Z 序会把
     小窗糊到浮层上面（截出来的图里带着小窗），等用户回到 MTNode 任一窗口才说明这一趟结束了。
     只抬 Z 序 / 静默显示，不抢焦点（revealTop 内部判断 wantOpen，关掉时什么都不做）。 */
  app.on("browser-window-focus", () => {
    try {
      if (miniChat) miniChat.revealTop();
    } catch (_) {}
  });
  registerPetIpc({
    getDataDir: DATA,
    getMainWin: () => mainWin,
    appRoot: __dirname,
    /* 桌宠独立进程的数据目录是 <数据目录>/pet，看不到主程序装在数据根 <数据目录>/node-runtime
       的那份托管 Node —— 客户端没装 Node ≥22.19 时它只能退到 Electron 自带的 Node，被 dsh 0.2
       拒绝（界面表现 =「dsh 运行时需要本机 Node ≥22.19」，只在 BongoChat 出现）。
       把本进程已解析出的 dsh node 现状交给桌宠宿主，由 startPet 只挑「真 Node」下发。 */
    getDshNode: () => {
      try { return dsh().nodeInfo(); } catch { return null; }
    },
  });
  registerAppPluginsIpc({
    getDataDir: DATA,
    getMainWin: () => mainWin,
    appRoot: __dirname,
    getAppVersion: () => app.getVersion(),
    /* 画布 / agent / 文件 / 工具 / 联网：与 appHost 同一份中继（插件窗口用「当前画布」） */
    hostBridge: appHostBridge(),
    /* 当前登录账号（插件目录用它决定哪些插件可见：Blender 暂时只给作者账号） */
    getAuthUser: () => {
      const st = authStore.state();
      return st && st.loggedIn ? st.user : null;
    },
  });
  registerUserPluginsIpc({
    getDataDir: DATA,
    getMainWin: () => mainWin,
    appRoot: __dirname,
    getAppVersion: () => app.getVersion(),
  });
  /* 重后端注册中心：与上面两块同一段注册（数据目录同样原样传 DATA，别包箭头）。
     不预置任何后端声明 —— 列表由 Agent 登记或人手动新增；插件里的本机后端
     （视频 / 音乐 / 语音 / 渲染 / 数字人 / 出图 + 用户自建插件声明的后端）经
     listPluginBackends 一起进「可查询」范围，Agent 查一处即可（见 br_admin list）。 */
  registerBackendRegistryIpc({
    getDataDir: DATA,
    getMainWin: () => mainWin,
    appRoot: __dirname,
    listPluginBackends: () => {
      let out = [];
      try {
        out = pluginBackendSnapshot() || [];
      } catch {
        out = [];
      }
      try {
        out = out.concat(userPluginBackendSnapshot() || []);
      } catch {}
      return out;
    },
  });
  /* 项目 manifest 的 IPC（manifest:op）：纯磁盘层，无进程、无窗口依赖 */
  registerManifestIpc();
  /* 质检节点的 IPC：qa:probe / qa:frames / qa:frametimes / qa:report / qa:templates（ffmpeg 只在本机跑，不联网） */
  registerQaMediaIpc();
  /* 用户自建插件的启动体检（只读扫目录）：哪些插件没被加载、为什么，写进日志；
     有问题的插件同时上报插件报错总线（弹窗 + 会话修复）—— 见 plugins/user-plugins.js */
  try { runUserPluginsHealth(); } catch (e) { console.log("[user-plugins] health failed:", (e && e.message) || e); }
  /* H3 等本地后端：此处只注册 IPC / 控制台窗；后端进程由退出收尾统一结束（见 before-quit） */
  /* 报错总线先 init：宿主模块在各自 register 里 registerPluginHost，之后失败即上报主窗 */
  initPluginErrorBus({ getMainWin: () => mainWin });
  /* 安装窗编排先 init：各宿主在自己 register 里 registerInstallTarget + 把步骤行上报到这里；
     主窗口渲染层收到 mtnodeInstall:session / mtnodeInstall:openConsole 后新建修复会话 / 开控制台 */
  installHost.initInstallHost({
    getMainWin: () => mainWin,
    /* DATA **本身就是**取数据目录的函数（const DATA = () => RESOLVED_DATA_DIR），这里必须原样传它。
       真事故：写成 `getDataDir: () => DATA` 时，主进程拿到的「数据目录」是那个函数的**源码字符串**
       （"() => RESOLVED_DATA_DIR"），于是 plugins/plugin-root.js 去读一个不存在的相对路径
       config.json → 插件根目录一律读成「没设」→ 安装时宿主报一句 empty_dir。别再加那一层箭头。 */
    getDataDir: DATA,
    appRoot: __dirname,
    log: (line) => console.log(line),
  });
  /* 自检内核的数据目录接线（同上：DATA 原样传，别包箭头）——各宿主登记自检时只给 check 函数；
     安装目录走 installHost 的同一条口径（plugins/main-install.js 的 installDirOf）：
     自检要判「这个插件都装好了没」，各宿主别自己再推一遍目录。 */
  pluginSelfcheck.initPluginSelfcheck({
    getDataDir: DATA,
    getInstallDirOf: (id) => installHost.installDirOf(id),
    log: (line) => console.log(line),
    /* 自检结论变了 → 广播给主窗口：插件界面据此重画卡片封面左上角那个勾 */
    notifyMain: (payload) => {
      try {
        if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send("plugin-selfcheck:changed", payload);
      } catch {}
    },
  });
  ipcMain.handle("plugin-selfcheck:summary", async () => pluginSelfcheck.selfcheckSummary());
  registerMossMusicIpc({
    getDataDir: DATA,
    getMainWin: () => mainWin,
    appRoot: __dirname,
    assetDirFor: (wfId) => assetDir(wfId),
  });
  /* 内置 TTS（MOSS-TTS-Nano）：没有插件卡、没有安装窗，状态栏按钮点一下才走安装链 */
  registerMossTtsIpc({
    getDataDir: DATA,
    getMainWin: () => mainWin,
    appRoot: __dirname,
  });
  registerYueIpc({
    getDataDir: DATA,
    getMainWin: () => mainWin,
    appRoot: __dirname,
    getDsh: () => dsh(),
    /* 同上：YuE2 音乐节点的托管兜底落点 */
    assetDirFor: (wfId) => assetDir(wfId),
  });
  /* 统一 ComfyUI 控制台底座（4 款 ComfyUI 插件共用；须在 registerH3Ipc 之前初始化） */
  comfyConsoleHost.initComfyConsole({
    getDataDir: DATA,
    getMainWin: () => mainWin,
    appRoot: __dirname,
    installHost,
  });
  registerH3Ipc({
    getDataDir: DATA,
    getMainWin: () => mainWin,
    appRoot: __dirname,
    getDsh: () => dsh(),
    /* 同上：视频生成 / 超分补帧节点的托管兜底落点 */
    assetDirFor: (wfId) => assetDir(wfId),
  });
  registerLlamaIpc({
    getDataDir: DATA,
    getMainWin: () => mainWin,
    appRoot: __dirname,
    getDsh: () => dsh(),
  });
  registerBreezeIpc({
    getDataDir: DATA,
    getMainWin: () => mainWin,
    appRoot: __dirname,
    getDsh: () => dsh(),
    /* 同上：Breeze 语音节点的托管兜底落点 */
    assetDirFor: (wfId) => assetDir(wfId),
    /* 选参考音频等文件对话框默认落到当前画布的工作目录 */
    getCanvasWorkspace: foregroundCanvasWorkspace,
  });
  registerRemotionIpc({
    getDataDir: DATA,
    getMainWin: () => mainWin,
    appRoot: __dirname,
    getDsh: () => dsh(),
  });
  /* Paseo 手机接管（应用插件 kind paseo）：后端检测 / 自建安装 / 配对二维码 / provider 注册 /
     远程连接总开关。宿主持有的那份 daemon 跟 MTNode 一起停（见 before-quit）；复用 Paseo Desktop 的不动。
     getMcp 注入给它三件事：读服务端状态、一键开启、以及「断开所有远程设备」时收掉会话 SSE。 */
  paseoRemote.registerPaseoRemoteIpc({
    getDataDir: DATA,
    getMainWin: () => mainWin,
    appRoot: __dirname,
    getMcp: () => mcp(),
  });
  /* Blender 本地插件（应用插件 kind blender）：官方便携包安装 / addon / MCP 行 / 端到端冒烟。
     Blender 只在「插件自己拉起的那个实例」活着时由插件管（冒烟完就关）；用户手开的实例不碰。 */
  blenderPlugin.registerBlenderIpc({
    getDataDir: DATA,
    getMainWin: () => mainWin,
    appRoot: __dirname,
    /* MCP 行必须走 dsh 自己的注册口：直接改 cordis-user.yml 会被网关持久化的用户段冲掉。 */
    getDsh: () => dsh(),
  });
  /* 本地语音转写（官方本地 SenseVoice）：识别在 dsh 运行时里跑，主进程这一层只有
     「转写缓存 + 音频读盘」（见 speech-store.js）；不再有需要起停的 ASR 后端进程 */
  registerSpeechIpc({ getDataDir: DATA });
  /* DeepSeek 云端语音：TTS 整段 / 流式（WSS）+ ASR 整段上传。没有常驻进程，注册即用；
     官方那条提供商被删掉时渲染层会给出「去设置里补 Key」的提示，这里不做兜底换家。 */
  registerDsSpeechIpc({ getDataDir: DATA, getMainWin: () => mainWin });
  /* 音频分析后端（内置 · 无插件卡）：同步脚手架 / venv + numpy / 起本机服务 / POST /analyze。
     没有重后端，也不进媒体生成锁 —— 它是 CPU 上的 numpy FFT，与出图 / 出片互不抢显存。 */
  registerAudioIpc({ getDataDir: DATA, getMainWin: () => mainWin, appRoot: __dirname });
  /* InfiniteTalk 数字人（Wan2.1 I2V 14B）：独立 ComfyUI（默认 8199）/ 安装 / 出片。
     产物落画布资产目录（与 proc_image / H3 同一去处）；音频按 81 帧分块由宿主续写。 */
  registerInfinitetalkIpc({
    getDataDir: DATA,
    getMainWin: () => mainWin,
    appRoot: __dirname,
    getDsh: () => dsh(),
    assetDirFor: (wfId) => assetDir(wfId),
    getCanvasWorkspace: foregroundCanvasWorkspace,
  });
  /* SoulX-FlashHead Lite（1.3B 实时流式数字人）：自装的后端服务（默认 8198）/ 安装 / 出片。
     产物落画布资产目录；实时基准（FPS / RTF）随控制台与安装收尾回写。 */
  registerSoulxflashheadIpc({
    getDataDir: DATA,
    getMainWin: () => mainWin,
    appRoot: __dirname,
    assetDirFor: (wfId) => assetDir(wfId),
  });
  /* FLUX 3 Image Klein（5.6B 蒸馏 · INT8 / BF16）：独立 ComfyUI（默认 8197）/ 安装 / 出图。
     产物落画布资产目录（与 proc_image 同一去处），抽卡与蒙版都在宿主里跑。 */
  registerFlux3KleinIpc({
    getDataDir: DATA,
    getMainWin: () => mainWin,
    appRoot: __dirname,
    assetDirFor: (wfId) => assetDir(wfId),
  });
  /* Qwen Image 2.1（7B DiT · INT8 / Turbo INT8）：独立 ComfyUI（默认 8196）/ 安装 / 出图。
     产物落画布资产目录（与 proc_image 同一去处），抽卡与蒙版都在宿主里跑。 */
  registerQwenImageIpc({
    getDataDir: DATA,
    getMainWin: () => mainWin,
    appRoot: __dirname,
    assetDirFor: (wfId) => assetDir(wfId),
  });
  /* Krea 2（12.9B DiT · Turbo INT8 / Hires / RAW / 多 LoRA）：独立 ComfyUI（默认 8195）/ 安装 / 出图。 */
  registerKrea2Ipc({
    getDataDir: DATA,
    getMainWin: () => mainWin,
    appRoot: __dirname,
    assetDirFor: (wfId) => assetDir(wfId),
  });
  /* MOSS Image（5B DiT + Qwen3.5-9B · SFT / Hires+TSR / Pro-TSR / Edit r64）：独立 ComfyUI（默认 8194）/ 安装 / 出图。 */
  registerMossImageIpc({
    getDataDir: DATA,
    getMainWin: () => mainWin,
    appRoot: __dirname,
    assetDirFor: (wfId) => assetDir(wfId),
  });
  /* SeedVR2 图像超分辨率（单图 4K 超分 · 3B INT8 默认 / 7B Sharp INT8 可选）：独立 ComfyUI（默认 8193）。 */
  registerImageUpscaleIpc({
    getDataDir: DATA,
    getMainWin: () => mainWin,
    appRoot: __dirname,
    assetDirFor: (wfId) => assetDir(wfId),
  });
  /* 本地模型算力共享（Phase 0 私密算力桥：复用 authStore、全局媒体锁、显存编排器与 gpu-poll） */
  require("./compute/main-compute.js").registerComputeIpc({
    getDataDir: DATA,
    getMainWin: () => mainWin,
    appRoot: __dirname,
    getAuth: () => {
      try {
        const cur = authStore.load();
        return { serverUrl: STORE_BASE, token: (cur && cur.token) || "" };
      } catch {
        return { serverUrl: STORE_BASE, token: "" };
      }
    },
    getAssetDir: (wfId) => assetDir(wfId),
    mediaLock: require("./media-gen-global-lock.js"),
    vramOrchestrator: require("./local-model-vram.js"),
    gpuExecFile: require("./gpu-poll.js").gpuExecFile,
    log: (line) => errLog(String(line || "")),
  });
  /* 社区作品与参数展示区（全屏持久化 + 混合分级 P2P 静默分享）：复用 authStore、storeRequest 与共享 WebRTC 桥 */
  require("./showcase/main-showcase.js").registerShowcaseIpc({
    getDataDir: DATA,
    getMainWin: () => mainWin,
    getAuth: () => {
      try {
        const cur = authStore.load();
        return { serverUrl: STORE_BASE, token: (cur && cur.token) || "" };
      } catch {
        return { serverUrl: STORE_BASE, token: "" };
      }
    },
    storeRequest,
    getP2pManager: () => require("./compute/main-compute.js").getP2pManager(),
    log: (line) => errLog(String(line || "")),
  });
  /* ── 本地模型显存释放（local-model-vram.js）─────────────────────────────
     把各后端宿主登记的释放回调收进**一张表**：画布本地模型节点 / 应用出图入口走
     「运行前先释放别人的、收尾再释放自己的」，顶栏那枚按钮也走同一张表。
     宿主只 export vramHooks（自己认识自己的 stopBackend / POST /free），编排与
     日志口径只在本模块一处 —— 宿主之间不互相 require（避免循环依赖）。 */
  vramRelease.setVramContext({
    getDataDir: DATA,
    log: (line) => console.log(line),
  });
  /* 登记 = 展示名 + 子目录（控制台日志）+ 宿主给的能力回调（isRunning / isBusy / soft / hard） */
  for (const def of [
    Object.assign({ id: "h3", label: "H3（ComfyUI 视频）", host: "h3", subdir: "h3" }, vramHooksOf("h3")),
    Object.assign({ id: "yue", label: "YuE2（音乐）", host: "yue", subdir: "yue" }, vramHooksOf("yue")),
    Object.assign({ id: "llama", label: "本地大模型", host: "llama", subdir: "llama" }, vramHooksOf("llama")),
    Object.assign({ id: "breeze", label: "Breeze TTS 2（语音）", host: "breeze", subdir: "breeze-tts" }, vramHooksOf("breeze")),
    Object.assign({ id: "infinitetalk", label: "InfiniteTalk 数字人（ComfyUI）", host: "infinitetalk", subdir: "infinitetalk-local" }, vramHooksOf("infinitetalk")),
    Object.assign({ id: "soulxflashhead", label: "SoulX-FlashHead Lite（实时数字人）", host: "soulxflashhead", subdir: "soulxflashhead-local" }, vramHooksOf("soulxflashhead")),
    Object.assign({ id: "flux3klein", label: "FLUX 3 Image Klein（本机出图）", host: "flux3klein", subdir: "flux3-klein-local" }, vramHooksOf("flux3klein")),
    Object.assign({ id: "qwenimage", label: "Qwen Image 2.1（本机出图）", host: "qwenimage", subdir: "qwen-image-local" }, vramHooksOf("qwenimage")),
    Object.assign({ id: "krea2", label: "Krea 2（本机出图）", host: "krea2", subdir: "krea2-local" }, vramHooksOf("krea2")),
    Object.assign({ id: "mossimage", label: "MOSS Image（本机出图）", host: "mossimage", subdir: "moss-image-local" }, vramHooksOf("mossimage")),
    Object.assign({ id: "imageupscale", label: "SeedVR2 图像超分辨率（4K）", host: "imageupscale", subdir: "image-upscale-local" }, vramHooksOf("imageupscale")),
    Object.assign({ id: "mossmusic", label: "MOSS-Music 8B（音乐理解）", host: "mossmusic", subdir: "moss-music" }, vramHooksOf("moss-music")),
  ]) {
    if (typeof def.isRunning !== "function") continue; /* 宿主没接这一钩子 = 不参与释放，不影响其余后端 */
    vramRelease.vramRegister(def);
  }
  /* 只接线一次：vram:snapshot / vram:listBackends / vram:release */
  vramRelease.registerVramIpc({
    getDataDir: DATA,
    log: (line) => console.log(line),
    readJobLock: () => mediaGenLock.refreshStaleLock(),
    onReleased: (receipt) => {
      /* 释放回执推给主窗口（顶栏面板 / 画布节点提示用）；窗口没起来时静默丢弃 */
      try {
        if (mainWin && !mainWin.isDestroyed())
          mainWin.webContents.send("vram:released", receipt);
      } catch {}
    },
  });
  /* ── 系统资源探针（perf-probe.js）：顶栏「性能」面板的读数口 ────────────────
     perf:statics（静态事实）/ perf:sample（轻量：CPU + 内存 + GPU）/ perf:system
     （慢项：磁盘剩余 + 网卡与实时网速 + TCP 连接数 + 后端端口监听）/ perf:ports。
     端口表取各本地后端登记时填的 port（拿不到就不探，不编造端口号）。 */
  perfProbe.registerPerfIpc({
    getDataDir: DATA,
    getAppDir: () => APP_DIRS[0] || "",
    getBackendPorts: () => vramRelease.vramPorts(),
  });
  registerToolsIpc({ getDataDir: DATA, t: (s) => I18n.t(s) });
  /* 工作流库：一条 = 一颗节点层的完整快照（内部节点 / 连线 / 外侧端子 / 封面） */
  registerWorkflowsIpc({ getDataDir: DATA, t: (s) => I18n.t(s) });
  /* 存储占用与清理（设置里的「存储占用与清理」小节）：分类统计 + 按类清理 */
  registerStorageIpc({ getDataDir: DATA, t: (s) => I18n.t(s) });
  /* 工作目录临时文件：.mtnode / .mtnode-input / recordings 的占用统计与回收站清理 */
  registerWorkspaceTempIpc({ getDataDir: DATA, t: (s) => I18n.t(s) });
  /* 分类统计跑在 storage-scan-worker.js 线程里，统计标签要跟着界面语言走 */
  setScanLocale(() => I18n.getLocale());
  /* 素材库：独立于画布的文本/图像/音频/视频内容仓库（用户指定根目录，见 assets-store.js） */
  registerAssetsIpc({ getDataDir: DATA, t: (s) => I18n.t(s) });
  /* 预览缩略图协议（mtnode-thumb://）：画布图片预览按「显示尺寸」取图，别按原图建
     GPU 纹理 —— 那些纹理只有渲染进程销毁才归还（见 assets-store.js 该函数头部口径）。
     协议权限声明在 apps-store.js 的 registerSchemesAsPrivileged（那个 API 只能调一次）。 */
  try {
    registerThumbProtocol();
  } catch (e) {
    errLog("[thumb] 缩略图协议注册失败：" + String((e && e.message) || e));
  }
  /* AI 事实库：固定文件读写 / 落盘守卫（见 ai-facts-store.js） */
  registerAiFactsIpc({ t: (s) => I18n.t(s) });
  /* 应用节点（画布上的 kind appnode）：清单 / 解析 / 数据根 / 工作目录内文件。
     数据根落在**画布工作目录**的 apps-data/<appId> 里（与应用中心窗口那份互不相干）。 */
  registerAppsNodeIpc({ getMainWin: () => mainWin, t: (s) => I18n.t(s) });
  /* 应用宿主（用户自建应用）：根目录（config.json 的 apps.installDir，默认 <数据目录>/apps）/
     云端目录拉取与缓存 / 安装·更新（同名冲突三态）· 卸载 / 导出 zip / 变更探测 / 独立窗口。
     模型与图像生成只借这里的 apiCall / streamTextChat 内核，服务商与 Key 由 apps-store 自己
     从本机配置解析 —— 应用窗口（window.appHost）见不到 Key、画布与文件系统。 */
  registerAppsIpc({
    getDataDir: DATA,
    getMainWin: () => mainWin,
    /* 画布 / agent / 文件 / 工具 / 联网（应用中心窗口的重能力）：见 app-host-bridge.js */
    hostBridge: appHostBridge(),
    getAppVersion: () => app.getVersion(),
    t: (s) => I18n.t(s),
    authState: () => authStore.state(),
    aiCall: (spec) => apiCall(spec),
    aiCallStream: (spec, emit) => appsAiCallStream(spec, emit),
    /* 应用侧多模态消息里的图像与画布节点共用同一份缩放内核（长边 ≤ 1080 等比缩） */
    shrinkImage: (buf, ext) => shrinkImageBuffer(buf, ext, API_REF_IMAGE_MAX_DIM),
    /* 模型目录（与渲染层 S.providerCatalog 同源）：应用侧模型清单据此标「支持识图」 */
    getProviderCatalog: () => {
      try {
        return dsh().providerCatalog();
      } catch {
        return null;
      }
    },
    /* 语音转写（appHost.asr*）：识别在 dsh 运行时里跑（与状态栏那枚话筒同一条通道），
       事务侧只借 dsh 适配器，不认识它的内部结构。 */
    getDsh: () => dsh(),
    /* 全局音视频互斥锁快照（应用侧据此提示「已有图像 / 视频任务在跑」） */
    readMediaLock: () => mediaGenLock.refreshStaleLock(),
    /* 应用侧展示语言（卡片能力小标 / 能力对话框文案） */
    /* 完全替换的画布层（本轮需求）：画布信息 / 旧画布进回收站 / .mtnodes 物化 / 兜底空画布 /
       新画布落盘。实现都在本文件上方那一段，口径见 app-branch-replace.js 的文件头。 */
    canvasOps: {
      canvasInfo: (id) => replaceCanvasInfo(id),
      wipeCanvas: (id) => replaceWipeCanvas(id),
      prepareCanvas: (id, srcDir, name) => replacePrepareCanvas(id, srcDir, name),
      emptyCanvas: (id, name) => replaceEmptyCanvas(id, name),
      writeCanvas: (id, wf) => replaceWriteCanvas(id, wf),
    },
    /* Standalone 彻底独立模式：MTNode 内点击启动统一以独立进程拉起（脱离 MTNode 生命周期，支持多开） */
    standalone: {
      enabled: true,
      runtimeInfo: () => ({
        execPath: process.execPath,
        appPath: app.getAppPath(),
        isPackaged: !!app.isPackaged,
        dataDir: DATA(),
        version: app.getVersion(),
      }),
    },
    locale: () => I18n.getLocale(),
  });
  /* 写入当前 MTNode 运行时清单（standalone-runtime.json），让本机所有已生成的应用 .exe 自动定位最新运行时 */
  try {
    writeRuntimeManifest(DATA(), {
      execPath: process.execPath,
      appPath: app.getAppPath(),
      isPackaged: !!app.isPackaged,
      version: app.getVersion(),
    });
  } catch (err) {
    try { errLog("[standalone] 写入运行时清单失败：" + ((err && err.message) || err)); } catch {}
  }
  /* 启动本机 loopback 桥接服务：供独立运行的 standalone 应用按需调用 Agent / 画布 / Breeze / SenseVoice */
  try {
    standaloneHostBridge = createHostBridgeServer({
      getDataDir: DATA,
      getMainWin: () => mainWin,
      getHostBridge: () => appHostBridge(),
      getAsrHandlers: () => ({
        speech: async (req) => {
          const payload = (req && req.opts) || {};
          return await dsh().speech(payload);
        },
      }),
      onAppWindowChanged: (appId, open) => {
        try { notifyAppWindowChanged(appId, open); } catch {}
      },
      runtimeInfo: () => ({
        execPath: process.execPath,
        appPath: app.getAppPath(),
        isPackaged: !!app.isPackaged,
        version: app.getVersion(),
      }),
      log: (line) => {
        try { errLog(line); } catch {}
      },
    });
    standaloneHostBridge.start().catch(() => {});
  } catch (err) {
    try { errLog("[standalone] 启动桥接服务失败：" + ((err && err.message) || err)); } catch {}
  }
  /* 应用窗口里的 appHost.quit()：先把该应用收尾关掉，再请主进程走正常退出流程
     （before-quit → shutdownApps 再收一遍，幂等；见 apps-store.js 的 quitFromAppWindow） */
  setQuitHandler(() => app.quit());
  mainWin.webContents.once("did-finish-load", () => {
    startBackgroundCheck(() => mainWin);
  });
});

app.on("window-all-closed", () => {
  if (process.platform === "darwin") return;
  /* 常驻托盘（本次需求）：主窗只是 hide，这里正常不会触发。真触发（窗口被销毁）时
     只要还有托盘可回就留在后台；没有托盘 / 正在退出则照老路退出。 */
  if (!trayNotify.isQuitting() && trayNotify.hasTray()) return;
  app.quit();
});

  /* 退出时关闭 dsh 网关与全部运行时子进程，避免遗留孤儿进程。
   插件后端（python / ComfyUI / Gradio / 管理服务……）也跟着一起收：MTNode 完全关闭之后，
   它们没有理由继续占显存与端口（插件卡死 / 生成不响应时尤其明显）。
     ① 下面这段同步收尾照旧（窗口、会话、dsh、MCP……）；
     ② 再给「停插件后台进程」一个有上限的异步窗口（每个后端 / 整体都有上限），做完才真的退出。
   两阶段靠 quitCleanupState 拦住重入：第一趟 preventDefault，收完自己再 app.quit()。 */
let quitCleanupState = "idle"; /* idle → running → done */
app.on("before-quit", (ev) => {
  /* 从这里开始「真的要退出」：主窗的 close 拦截必须放行，否则退出会被自己藏进托盘。
     托盘菜单「退出」也先 markQuitting 再 app.quit，两处口径一致。 */
  trayNotify.markQuitting();
  if (quitCleanupState === "done") return;
  if (quitCleanupState === "running") {
    ev.preventDefault();
    return;
  }
  quitCleanupState = "running";
  ev.preventDefault();
  /* 快捷会话小窗：退出时收掉那只窗口（F1 已改窗内快捷键，没有全局热键需要注销了）。 */
  try {
    if (miniChat) miniChat.shutdown();
  } catch (_) {}
  /* 函数节点运行线程：先终止 worker 再扫进程树 —— 节点不在运行态就不该有线程/进程。
     两步都要真的收干净（不是只点火），所以把 promise 拿在手上，和后面的插件收尾一起等。 */
  const fnShutdown = (() => {
    try {
      return fnRuntime ? Promise.resolve(fnRuntime.shutdown()) : Promise.resolve();
    } catch {
      return Promise.resolve();
    }
  })().catch(() => ({}));
  const procKilled = fnShutdown
    .then(() => {
      try {
        return procHost.killAll();
      } catch {
        return {};
      }
    })
    .catch(() => ({}));
  try { shutdownPet(); } catch {}
  try { shutdownAppPlugins(); } catch {}
  try { shutdownApps(); } catch {}
  /* 仅关闭宿主桥接服务端，绝不关闭已独立运行的 standalone 应用进程 */
  try { if (standaloneHostBridge) standaloneHostBridge.stop(); } catch {}
  /* MOSS-Music：只关控制台窗，**不停 8790 后端** —— 它是有意的常驻单例（不登记 vramShutdownAll），
     用户下次开 MTNode 时 status / start 会探测 /health 直接复用。要停请走控制台「停止服务」。 */
  try { shutdownMossMusicUiOnly(); } catch {}
  /* 内置 TTS：渲染层关窗 / 应用退出就把 worker（含已加载的模型）收掉，下次启用再拉起 */
  try { shutdownMossTts(); } catch {}
  /* 音频分析服务：先调 /shutdown 让它自己退，2 s 不退就 kill（绝不残留 python 进程） */
  try { shutdownAudio(); } catch {}
  try { shutdownYueUiOnly(); } catch {}
  try { shutdownH3UiOnly(); } catch {}
  try { shutdownLlamaUiOnly(); } catch {}
  /* 各插件的控制台窗这一趟先关掉（后端进程在下面的异步阶段统一停）；Breeze 的管理服务 / 引擎同口径。 */
  try { shutdownBreezeUiOnly(); } catch {}
  try { shutdownRemotionUiOnly(); } catch {}
  /* Blender 本地插件：它不托管常驻后端，但**插件自己拉起的 Blender**（控制台「启动」/ 冒烟中途）
     必须跟着收掉，否则会留一只没人管的窗口；用户自己开的 Blender 不在它的 pid 记录里，动不到。 */
  try { blenderPlugin.shutdownBlenderUiOnly(); } catch {}
  /* 各本地后端（InfiniteTalk / SoulX / H3 / YuE2 / llama / Breeze）的控制台窗
     这一趟先关；它们**后台跑的 python 进程**由下面的异步阶段统一结束，不再留在机器上占显存。 */
  try { shutdownInfinitetalkUiOnly(); } catch {}
  try { shutdownSoulxflashheadUiOnly(); } catch {}
  /* FLUX 3 Image Klein：控制台窗先关；后台 ComfyUI 进程由下面的 vramShutdownAll 走宿主 hard() 结束。 */
  try { shutdownFlux3KleinUiOnly(); } catch {}
  /* Qwen Image 2.1：控制台窗先关；后台 ComfyUI 进程由下面的 vramShutdownAll 走宿主 hard() 结束。 */
  try { shutdownQwenImageUiOnly(); } catch {}
  try { shutdownKrea2UiOnly(); } catch {}
  try { shutdownMossImageUiOnly(); } catch {}
  try { shutdownImageUpscaleUiOnly(); } catch {}
  try { comfyConsoleHost.shutdownAllConsoles(); } catch {}
  try { require("./compute/main-compute.js").shutdownCompute(); } catch {}
  try { require("./showcase/main-showcase.js").shutdownShowcase(); } catch {}
  /* 会话追加段（delta）：退出前整份压回基线（<id>.jsonl → <id>.json 并删追加段）。
     幂等：没有追加段的会话一个字节都不动；压缩本身是「先原子写基线、再删追加段」，
     崩在中间也不会重复贴（基线的 _deltaVer 兜底）。 */
  try { sessionStore().compactAllPending("quit"); } catch {}
  /* 助手侧三股流的隔离渲染进程（任务 8/8）：它没有需要落盘的状态（活动流本来就落库、
     会话流在会话库里），所以这里只把那只进程关干净 —— 不 await、不拖延退出。 */
  try { assistIso.shutdown(); } catch {}
  if (dshAdapter) {
    try { dshAdapter.shutdown(); } catch {}
  }
  /* MCP 服务端：关监听、撤在途调用（第三方客户端下一次调用会拿到明确错误） */
  if (mcpHost) {
    try { mcpHost.dispose(); } catch {}
  }
  /* 截图抓屏的常驻 PowerShell（热进程）：退出时连它的子进程一起收干净，别留 300MB 的
     powershell.exe 挂在那儿等空闲超时。失败不拦退出。 */
  try { if (_shotCapture && typeof _shotCapture.dispose === "function") _shotCapture.dispose(); } catch {}
  /* 退出瞬间交换（唯一的钩子）：托盘「退出 MTNode」/ 主窗 ✕ 选「退出程序」/ window-all-closed /
     app:relaunch / 应用窗口的 appHost.quit() / 更新里的「立即重启」，最后都是 app.quit()，
     所以只会走到这里一次。**但它不是无条件交换**：updater.js 里有一道进程内批准闸（swapApproved），
     只有用户点过「重启并更新」（update:restartToApply → 交换器）才置位 —— 没置位时这里一个进程
     都不起，回 not_approved，退出就只是退出（pending-swap.json 与旁路目录原样留给下次启动 /
     用户点击）。批准之后才按磁盘判据拉交换器（有 pending-swap.json 且旁路目录还在）。
     为什么**尽早**拉：helper 自己会等本进程真的退出才做那两次 rename，所以它跟下面的后端收尾
     可以并行、不抢退出预算；而下面那批进程收干净 = 本进程退出时它们都不在了 = rename 的时候
     没人占着安装目录里的文件（Windows 上只要有一个进程还开着那里面的 exe / dll，rename 就会被
     顶回去）。三档结论（拉起来了 / 这台机器做不了 / 没起来）在 quitCleanup 末尾如实写日志。
     唯一的例外是「重启应用」（app:relaunch）：新实例会在本进程退出前就起来，这一轮不交换。 */
  const swapLaunch = swapOnQuit({ skip: quitForRelaunch ? "relaunch" : "" }).catch(() => null);
  /* ② 插件后台进程：本地后端进程树（vramShutdownAll 逐个走宿主的 hard()）+ 还在跑的安装进程树
     + 宿主持有的 Paseo daemon。都有上限，任何一项失败 / 超时都不拦退出，做完自己再 app.quit()。 */
  const quitCleanup = (async () => {
    const jobs = [];
    /* 画布落盘（任务 7/8）：服务进程手上那几笔跑完（含着它们的落盘 ack）→ 落盘队列写完 →
       应用画布镜像刷干净。放在最前面，让它跟其它收尾并行，别把退出拖长。 */
    try {
      jobs.push(flushCanvasPersistenceForQuit(8000));
    } catch {}
    /* 函数节点拉起的外部进程 / 运行线程（python 等）：上面已经点火，这里等它真的收干净 */
    jobs.push(fnShutdown, procKilled);
    jobs.push(
      vramRelease
        .vramShutdownAll({ reason: "app_quit", totalMs: 15000 })
        .catch(() => []),
    );
    /* 安装到一半的插件（powershell → pip / python / curl）：跟着 MTNode 一起结束，不留孤儿继续占盘占网 */
    try {
      jobs.push(
        installKillCore.killAll({ graceMs: 1500 }).catch(() => []),
      );
    } catch {}
    /* Paseo 手机接管：**宿主持有的那份自建 daemon 要一起停**（它是 MTNode 的子进程，而且它没有窗口可关）；
       复用模式（Paseo Desktop）与外部实例一律不动。这里给 6 秒上限，超时也照常退出。 */
    try {
      jobs.push(Promise.resolve(paseoRemote.shutdownPaseoRemoteUiOnly({ timeoutMs: 6000 })).catch(() => ({ ok: false })));
    } catch {}
    /* 重后端注册中心拉起的常驻进程（Agent 在任务里装的工具）：跟着 MTNode 一起结束，
       不给机器留占端口 / 占显存的孤儿进程。幂等，已停的条目是空操作。 */
    try {
      jobs.push(Promise.resolve(shutdownBackendRegistry()).catch(() => ({ stopped: 0 })));
    } catch {}
    await Promise.all(jobs);
    /* 后端子进程 / 安装进程树 / 插件后端都收干净了，才轮到「让 helper 有机会换」：它此刻正在等
       本进程退出，这里要确认的就是「本进程退出时机器上已经不剩占着安装目录的进程」。
       托盘图标也在这里收掉（destroy 幂等，will-quit 还会再收一次）。 */
    try { trayNotify.destroy(); } catch {}
    const sw = (await swapLaunch) || {};
    try {
      if (sw.ok && sw.launched) {
        errLog("[quit] 已拉起交换器（runId=" + (sw.runId || "-") + "）：退出后由它完成两次 rename，结论写 " + (sw.resultFile || "-"));
      } else if (sw.skipped) {
        /* 「没有待交换的旁路」与「用户没批准过交换」（not_approved）都是常态 —— 绝大多数退出
           都属于这两档，不写日志免得刷屏 */
        if (sw.reason && sw.reason !== "no_pending_swap" && sw.reason !== "not_approved" && sw.reason !== "swap_removed") errLog("[quit] 这次退出不交换：" + sw.reason);
      } else if (sw.unsupported) {
        errLog("[quit] 这台机器做不了退出瞬间交换（" + (sw.reason || "unsupported") + "）：安装目录未动，下次启动仍是「已预装，重启生效」，点「立即重启」走就地安装");
      } else {
        errLog("[quit] 交换器没起来（" + (sw.error || "unknown") + "）：退出照旧，下次启动仍是「已预装，重启生效」，点「立即重启」重试");
      }
    } catch (_) {}
  })().catch(() => {});
  const hardStop = new Promise((resolve) => {
    const t = setTimeout(resolve, 16000);
    if (t && t.unref) t.unref();
  });
  Promise.race([quitCleanup, hardStop]).finally(() => {
    quitCleanupState = "done";
    app.quit();
  });
});
/* will-quit 兜底：before-quit 阶段若有运行仍在起进程，这里再收一次 */
app.on("will-quit", () => {
  /* 托盘图标随进程一起销毁（否则重启后会出现两只图标 / 一只死图标） */
  try { trayNotify.destroy(); } catch {}
  /* 函数节点运行线程：先终止 worker 再扫进程树 —— 节点不在运行态就不该有线程/进程 */
  try { if (fnRuntime) fnRuntime.shutdown().catch(() => {}); } catch {}
  try { procHost.killAll().catch(() => {}); } catch {}
  /* 画布镜像兜底：before-quit 那趟异步刷万一被硬超时截断，这里同步再刷一次（幂等，
     脏集合空了就是空操作）—— 镜像丢一份不致命，但能保住就别丢。 */
  try { flushAppCanvasMirror("quit"); } catch {}
  /* 活动流合批窗里还剩的行：退出前同步落一次（见 activityQueuePush） */
  try { activityFlushPush(); } catch {}
});
app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    app.emit("ready");
  }
});
