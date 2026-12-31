"use strict";
/* ============ MTNode 算力中心（分发 / 租用 / 市场 + 节点「云」按钮调度器）============
 *
 * 纪律（AGENTS.md）：
 *   · 算力中心主窗、手动挑选节点弹窗、防误触确认窗一律严格 persistent：
 *     严禁点外部 / 点蒙层关闭，只通过 ✕ / 取消 / 关闭按钮 / Esc 关闭；
 *   · 全链路端到端加密（云端零明文截获、不做内容审核），并在界面与委托前明确告知用户：
 *     算力提供方在本地阅后即焚沙盒推理时必须解密输入，请勿提交涉密或敏感隐私内容；
 *   · 鲸圆币显示一律使用 window.MtCoin（1 币 = ¥0.02），界面不出现人民币符号。
 */
(function () {
  const PRIVACY_ACK_VERSION = 1;
  const CLOUD_NODE_KINDS = new Set([
    "video_gen",
    "video_upscale",
    "video_interp",
    "qwenimage_gen",
    "krea2_gen",
    "mossimage_gen",
    "image_upscale",
    "flux3klein_gen",
    "breeze_gen",
    "yue_gen",
    "infinitetalk_gen",
    "soulxflashhead_gen",
    "moss_music",
  ]);
  const MODEL_META = {
    "minimax-h3": { icon: "🎬", tone: "video", nodeKind: "video_gen", shortName: "MiniMax-H3" },
    "video-upscale-local": { icon: "🔍", tone: "video", nodeKind: "video_upscale", shortName: "视频超分" },
    "video-interp-local": { icon: "🎞️", tone: "video", nodeKind: "video_interp", shortName: "视频补帧" },
    "qwen-image-local": { icon: "🖼️", tone: "image", nodeKind: "qwenimage_gen", shortName: "Qwen 2.1" },
    "flux3-klein-local": { icon: "✨", tone: "image", nodeKind: "flux3klein_gen", shortName: "FLUX 3 Klein" },
    "krea2-local": { icon: "🎨", tone: "image", nodeKind: "krea2_gen", shortName: "Krea 2" },
    "moss-image-local": { icon: "🖼️", tone: "image", nodeKind: "mossimage_gen", shortName: "MOSS Image" },
    "image-upscale-local": { icon: "🔎", tone: "image", nodeKind: "image_upscale", shortName: "图像超分" },
    "breeze-tts-local": { icon: "🎙️", tone: "voice", nodeKind: "breeze_gen", shortName: "Breeze TTS 2" },
    "yue2-local": { icon: "🎵", tone: "music", nodeKind: "yue_gen", shortName: "YuE2" },
    "infinitetalk-local": { icon: "🗣️", tone: "video", nodeKind: "infinitetalk_gen", shortName: "InfiniteTalk" },
    "soulxflashhead-local": { icon: "⚡", tone: "video", nodeKind: "soulxflashhead_gen", shortName: "SoulX 数字人" },
    "moss-music": { icon: "🎼", tone: "music", nodeKind: "moss_music", shortName: "MOSS 音乐理解" },
  };
  const DEFAULT_CATALOG = [
    {
      modelId: "minimax-h3",
      nodeKind: "video_gen",
      label: "MiniMax-H3 视频生成",
      shortLabel: "H3 视频",
      unitLabel: "秒",
      minFreeVramGb: 18,
      defaultBaseCoins: 1.15,
      addons: [
        { key: "res720p", label: "720p 标准档（限 ≤10s / 无参考视频）", mode: "pct_base", unitText: "%", defaultCoins: 145 },
        { key: "res1080p", label: "1080p 原生高清（需提供方授权 · 限 ≤8s / 无参考视频）", mode: "pct_base", unitText: "%", defaultCoins: 650 },
        { key: "refImage", label: "含参考图 / 首尾帧", mode: "per_job", unitText: "币/次", defaultCoins: 0.18 },
        { key: "refVideo", label: "含参考视频 / 衔接视频（限 480p）", mode: "per_job", unitText: "币/次", defaultCoins: 6.1 },
        { key: "refAudio", label: "含参考音频", mode: "per_job", unitText: "币/次", defaultCoins: 0.05 },
        { key: "highSteps", label: "高步数（>20步，限 480p）", mode: "per_job", unitText: "币/次", defaultCoins: 0.98 },
      ],
    },
    {
      modelId: "qwen-image-local",
      nodeKind: "qwenimage_gen",
      label: "Qwen Image 2.1 出图",
      shortLabel: "Qwen 2.1",
      unitLabel: "张",
      minFreeVramGb: 12,
      defaultBaseCoins: 1.76,
      addons: [
        { key: "tier2k", label: "2K 原生高清档", mode: "per_unit", unitText: "币/张", defaultCoins: 1.75 },
        { key: "int8", label: "INT8 40步（相对 Turbo 8步）", mode: "per_unit", unitText: "币/张", defaultCoins: 2.16 },
        { key: "refImages", label: "多参考图编辑", mode: "per_job", unitText: "币/次", defaultCoins: 0.7 },
        { key: "maskInpaint", label: "蒙版局部重绘", mode: "per_job", unitText: "币/次", defaultCoins: 0.07 },
      ],
    },
    {
      modelId: "flux3-klein-local",
      nodeKind: "flux3klein_gen",
      label: "FLUX 3 Image Klein 出图",
      shortLabel: "FLUX 3 Klein",
      unitLabel: "张",
      minFreeVramGb: 14,
      defaultBaseCoins: 1.72,
      addons: [
        { key: "tier2k", label: "高清画幅（>1.5MP，最高 2.1MP）", mode: "per_unit", unitText: "币/张", defaultCoins: 1.75 },
        { key: "bf16", label: "BF16 全精度档（≤1.35MP）", mode: "per_unit", unitText: "币/张", defaultCoins: 0.15 },
        { key: "refImages", label: "多参考图编辑", mode: "per_job", unitText: "币/次", defaultCoins: 1.68 },
        { key: "maskInpaint", label: "蒙版局部重绘", mode: "per_job", unitText: "币/次", defaultCoins: 0.05 },
      ],
    },
    {
      modelId: "breeze-tts-local",
      nodeKind: "breeze_gen",
      label: "Breeze TTS 2 语音合成",
      shortLabel: "Breeze 语音",
      unitLabel: "千字",
      minFreeVramGb: 12,
      defaultBaseCoins: 33.33,
      addons: [{ key: "voiceClone", label: "自定义参考音色克隆", mode: "per_job", unitText: "币/次", defaultCoins: 0.25 }],
    },
    {
      modelId: "yue2-local",
      nodeKind: "yue_gen",
      label: "YuE2 音乐生成",
      shortLabel: "YuE2 音乐",
      unitLabel: "分钟",
      minFreeVramGb: 12,
      defaultBaseCoins: 2.0,
      addons: [
        { key: "cotFull", label: "完整思维链（full CoT）", mode: "per_job", unitText: "币/次", defaultCoins: 0.1 },
        { key: "abcMelody", label: "ABC 乐谱旋律引导", mode: "per_job", unitText: "币/次", defaultCoins: 0.18 },
      ],
    },
    {
      modelId: "infinitetalk-local",
      nodeKind: "infinitetalk_gen",
      label: "InfiniteTalk 数字人",
      shortLabel: "InfiniteTalk",
      unitLabel: "秒",
      minFreeVramGb: 18,
      defaultBaseCoins: 1.78,
      addons: [
        { key: "v2vMode", label: "视频口型替换（V2V）", mode: "per_unit", unitText: "币/秒", defaultCoins: 0.03 },
      ],
    },
    {
      modelId: "soulxflashhead-local",
      nodeKind: "soulxflashhead_gen",
      label: "SoulX-FlashHead 实时数字人",
      shortLabel: "SoulX 数字人",
      unitLabel: "秒",
      minFreeVramGb: 10,
      defaultBaseCoins: 0.05,
      addons: [{ key: "highSteps", label: "高步数精绘（>4步）", mode: "per_job", unitText: "币/次", defaultCoins: 0.05 }],
    },
    {
      modelId: "moss-music",
      nodeKind: "moss_music",
      label: "MOSS-Music 8B 音乐理解",
      shortLabel: "MOSS 理解",
      unitLabel: "次",
      minFreeVramGb: 12,
      defaultBaseCoins: 0.7,
      addons: [
      { key: "int8", label: "INT8 高精度档", mode: "per_job", unitText: "币/次", defaultCoins: 0.85 },
      { key: "longAudio", label: "长音频分块精析", mode: "per_job", unitText: "币/次", defaultCoins: 1.1 },
    ],
  },
  {
    modelId: "video-upscale-local",
    nodeKind: "video_upscale",
    label: "视频超分（Real-ESRGAN）",
    shortLabel: "视频超分",
    unitLabel: "秒",
    minFreeVramGb: 12,
    defaultBaseCoins: 0.25,
    addons: [
      { key: "scale4x", label: "4× 超分 / 4K 高清输出", mode: "pct_base", unitText: "%", defaultCoins: 120 },
      { key: "highResInput", label: "高清源视频（>720p）", mode: "pct_base", unitText: "%", defaultCoins: 80 },
    ],
  },
  {
    modelId: "video-interp-local",
    nodeKind: "video_interp",
    label: "视频补帧（RIFE）",
    shortLabel: "视频补帧",
    unitLabel: "秒",
    minFreeVramGb: 12,
    defaultBaseCoins: 0.12,
    addons: [
      { key: "mult4x", label: "4× 高倍补帧（>2×）", mode: "pct_base", unitText: "%", defaultCoins: 150 },
      { key: "highResInput", label: "高清源视频（>720p）", mode: "pct_base", unitText: "%", defaultCoins: 80 },
    ],
  },
    {
      modelId: "krea2-local",
      nodeKind: "krea2_gen",
      label: "Krea 2 图像生成",
      shortLabel: "Krea 2",
      unitLabel: "张",
      minFreeVramGb: 14,
      defaultBaseCoins: 1.65,
      addons: [
        { key: "hires", label: "二阶段 Hires 高清精修", mode: "per_unit", unitText: "币/张", defaultCoins: 1.45 },
        { key: "raw", label: "RAW 40步无蒸馏精绘", mode: "per_unit", unitText: "币/张", defaultCoins: 2.35 },
        { key: "styleRef", label: "风格 / 角色参考引导", mode: "per_job", unitText: "币/次", defaultCoins: 0.65 },
        { key: "loras", label: "多 LoRA 组合堆叠", mode: "per_job", unitText: "币/次", defaultCoins: 0.35 },
        { key: "maskInpaint", label: "蒙版局部重绘", mode: "per_job", unitText: "币/次", defaultCoins: 0.06 },
      ],
    },
    {
      modelId: "moss-image-local",
      nodeKind: "mossimage_gen",
      label: "MOSS Image 图像生成",
      shortLabel: "MOSS Image",
      unitLabel: "张",
      minFreeVramGb: 12,
      defaultBaseCoins: 1.55,
      addons: [
        { key: "hires", label: "二阶段 Hires+TSR 高清精修", mode: "per_unit", unitText: "币/张", defaultCoins: 1.35 },
        { key: "proTsr", label: "Pro-TSR 电影光影排版", mode: "per_unit", unitText: "币/张", defaultCoins: 0.95 },
        { key: "edit", label: "多图指令编辑（Edit r64）", mode: "per_job", unitText: "币/次", defaultCoins: 0.55 },
        { key: "loras", label: "多 LoRA 组合堆叠", mode: "per_job", unitText: "币/次", defaultCoins: 0.35 },
        { key: "maskInpaint", label: "蒙版局部重绘", mode: "per_job", unitText: "币/次", defaultCoins: 0.06 },
      ],
    },
    {
      modelId: "image-upscale-local",
      nodeKind: "image_upscale",
      label: "图像超分辨率（SeedVR2 4K）",
      shortLabel: "图像超分",
      unitLabel: "张",
      minFreeVramGb: 10,
      defaultBaseCoins: 0.85,
      addons: [
        { key: "tier4k", label: "4K 超高分辨率输出（>2048px）", mode: "per_unit", unitText: "币/张", defaultCoins: 0.95 },
        { key: "model7b", label: "SeedVR2 7B Sharp 高精模型", mode: "per_unit", unitText: "币/张", defaultCoins: 1.25 },
      ],
    },
];

  const state = {
    activeTab: "distribute", // 'distribute' | 'rent' | 'market'
    distributeView: "rules", // 'rules' | 'history'
    rentView: "policy", // 'policy' | 'history'
    selectedRuleId: "default",
    expandedAddons: new Set(),
    config: null,
    provider: null,
    localServices: [],
    localGpu: null,
    h3Workflows: [],
    h3WorkflowFilterId: "__all__",
    gpuProcs: {
      open: false,
      loading: false,
      error: "",
      source: "",
      processes: [],
      totalUsedMb: 0,
    },
    catalog: DEFAULT_CATALOG,
    history: {
      hasUsedCompute: false,
      provide: [],
      rent: [],
      filterModel: "",
      search: "",
    },
    ledger: {
      open: false,
      direction: "all", // 'all' | 'provide' | 'rent'
      model: "",
      status: "all", // 'all' | 'completed' | 'failed' | 'cancelled'
      search: "",
      page: 1,
      pageSize: 80,
      pruneBeforeIso: "",
    },
    market: {
      loading: false,
      loaded: false,
      error: "",
      self: null,
      feeBps: 0,
      providers: [],
      minPrices: {},
      favorites: [],
      filterModel: "",
      search: "",
      onlyFav: false,
      onlyFree: false,
      onlyIdle: false,
      sort: "best",
    },
    userSearch: {
      query: "",
      results: [],
      open: false,
    },
    savingText: "",
    accountBalanceYuan: null,
  };

  let modalEl = null;
  let hostHudEl = null;
  let hostHudTimer = null;
  const HOST_HUD_MIN_LS_KEY = "mtnode.compute.hostHudMinimized";
  let hostHudMinimized = (() => {
    try {
      return typeof localStorage !== "undefined" && localStorage.getItem(HOST_HUD_MIN_LS_KEY) === "1";
    } catch {
      return false;
    }
  })();
  function setHostHudMinimized(val) {
    hostHudMinimized = !!val;
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.setItem(HOST_HUD_MIN_LS_KEY, hostHudMinimized ? "1" : "0");
      }
    } catch {}
  }
  let pickerEl = null;
  let pickerResolve = null;
  let pickerQueue = Promise.resolve();
  let batchAutoApproveUntil = 0;
  let batchAutoApproveMaxCoins = 0;
  function enqueuePicker(task) {
    const run = pickerQueue.then(task, task);
    pickerQueue = run.catch(() => {});
    return run;
  }
  let unsubStatus = null;
  let unsubProgress = null;
  let saveTimer = null;
  let searchTimer = null;
  const progressListeners = new Map(); // nodeId -> fn
  const activeCloudJobs = new Map();   // nodeId -> { jobId, modelId, totalCoins, stage, startedAt, acceptedAt, timeoutLosslessMs, peerNickname, peerUserId }
  const DEFAULT_TIMEOUT_LOSSLESS_MS = 15 * 60 * 1000;

  function T(s) {
    return window.I18n && typeof window.I18n.t === "function" ? window.I18n.t(s) : s;
  }

  function escHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function humanizeComputeError(raw) {
    const s = String(raw == null ? "" : raw).trim();
    if (!s) return "";
    if (/\bECONNRESET\b|socket hang up|\bEPIPE\b/i.test(s)) {
      return T("网络连接被重置（连接意外中断，请重试）");
    }
    if (/\bETIMEDOUT\b|http_timeout|relay_put_timeout|relay_get_timeout|ws_connect_timeout/i.test(s)) {
      return T("网络连接超时（网络波动或对端响应过慢，请重试）");
    }
    if (/\bECONNREFUSED\b|EHOSTUNREACH/i.test(s)) {
      return T("服务拒绝连接（本地模型后端或远端服务未就绪）");
    }
    if (/\bENOTFOUND\b|\bEAI_AGAIN\b/i.test(s)) {
      return T("域名解析失败（请检查网络连接或 DNS）");
    }
    if (/502 Bad Gateway|503 Service Unavailable|504 Gateway Timeout|relay_.*_http_5\d\d/i.test(s)) {
      return T("云端中转服务暂时不可用（服务器重启或网关波动，请稍后重试）");
    }
    if (/JOB_ALREADY_TERMINAL/i.test(s)) {
      return T("任务已结束或已被结算/取消");
    }
    if (/timeout_waiting_OUTPUT_COMMIT/i.test(s)) {
      return T("等待算力节点回传结果超时（网络中断或执行超时）");
    }
    if (/timeout_waiting_JOB_MATCHED/i.test(s)) {
      return T("等待算力节点接单超时");
    }
    if (/receive_input_failed/i.test(s)) {
      return T("接收加密输入数据失败（P2P 与中转通道均中断）");
    }
    if (/^gradio_error$/i.test(s)) {
      return T("本地模型推理接口异常（Gradio 错误）");
    }
    if (/^cancelled$/i.test(s)) {
      return T("任务已取消");
    }
    return s;
  }

  function numVal(v, fb) {
    const n = Number(v);
    return Number.isFinite(n) ? n : fb;
  }

  function formatNumTrim(v) {
    const n = numVal(v, 0);
    return (Math.round(n * 100) / 100).toFixed(2).replace(/\.?0+$/, "");
  }

  function formatCoins(coins) {
    const n = numVal(coins, 0);
    if (!Number.isFinite(n) || n <= 0) return "0";
    if (n > 0 && n < 0.01) return "<0.01";
    return (Math.round(n * 100) / 100).toFixed(2);
  }

  function coinBadgeHtml(coins, opts) {
    const o = opts || {};
    const txt = formatCoins(coins);
    if (window.MtCoin && typeof window.MtCoin.coinEl === "function") {
      const el = window.MtCoin.coinEl(coins, { text: txt, size: o.size || "sm", unit: o.unit });
      return el.outerHTML;
    }
    return `<span>${escHtml(txt)} 🪙</span>`;
  }

  function formatAddonSubText(spec, a, val, baseCoins) {
    if (a.mode === "pct_base") {
      if (val === 0) return T("默认 +0%（与 480p 基础档同价）");
      const mult = Math.round((1 + val / 100) * 100) / 100;
      const eff = Math.round(numVal(baseCoins, 0) * (1 + val / 100) * 100) / 100;
      return `+${formatNumTrim(val)}%（×${mult} · ${formatCoins(eff)}/${spec.unitLabel}）`;
    }
    const uTxt = a.mode === "per_unit" ? `/${spec.unitLabel}` : "/次";
    return val === 0 ? T("当前免费 (0.00)") : `+${formatCoins(val)} ${uTxt}`;
  }

  function balanceBadgeHtml(yuan) {
    if (yuan == null || !Number.isFinite(Number(yuan))) return `<span class="cmp-muted">--</span>`;
    if (window.MtCoin && typeof window.MtCoin.balanceEl === "function") {
      return window.MtCoin.balanceEl(Number(yuan)).outerHTML;
    }
    return `<span>${escHtml(Math.round(Number(yuan) * 50))} 🪙</span>`;
  }

  function coinIconHtml(size) {
    if (window.MtCoin && typeof window.MtCoin.coinIcon === "function") {
      return window.MtCoin.coinIcon(size || "sm").outerHTML;
    }
    return "🪙";
  }

  function catalogList() {
    return Array.isArray(state.catalog) && state.catalog.length ? state.catalog : DEFAULT_CATALOG;
  }

  function specOf(modelId) {
    return catalogList().find((s) => s.modelId === modelId) || DEFAULT_CATALOG[0];
  }

  function ensurePricingConfig() {
    if (!state.config) state.config = {};
    if (!state.config.pricingConfig || typeof state.config.pricingConfig !== "object") {
      state.config.pricingConfig = { defaultPublic: false, rules: [] };
    }
    const pc = state.config.pricingConfig;
    if (!Array.isArray(pc.rules) || !pc.rules.length) {
      const services = {};
      for (const s of catalogList()) {
        const addons = {};
        for (const a of s.addons || []) addons[a.key] = a.defaultCoins != null ? a.defaultCoins : 0;
        services[s.modelId] = { enabled: true, baseCoins: s.defaultBaseCoins, addons };
      }
      pc.rules = [{ id: "default", name: T("默认规则"), isDefault: true, whitelistUids: [], services }];
    }
    if (!pc.rules.some((r) => r.id === state.selectedRuleId)) {
      state.selectedRuleId = pc.rules[0].id;
    }
    return pc;
  }

  function ensureRentConfig() {
    if (!state.config) state.config = {};
    if (!state.config.rentConfig || typeof state.config.rentConfig !== "object") {
      state.config.rentConfig = {
        mode: "auto",
        preferFavorites: true,
        sortBy: "best",
        confirmThresholdCoins: 20,
        maxUnitCoins: {},
      };
    }
    if (!state.config.rentConfig.maxUnitCoins || typeof state.config.rentConfig.maxUnitCoins !== "object") {
      state.config.rentConfig.maxUnitCoins = {};
    }
    return state.config.rentConfig;
  }

  function ensureH3Capabilities() {
    if (!state.config) state.config = {};
    if (!state.config.h3Capabilities || typeof state.config.h3Capabilities !== "object") {
      state.config.h3Capabilities = { allow1080p: false, allowedWorkflows: {}, allow1080pWorkflows: {} };
    }
    const h = state.config.h3Capabilities;
    h.allow1080p = h.allow1080p === true;
    if (!h.allowedWorkflows || typeof h.allowedWorkflows !== "object") h.allowedWorkflows = {};
    if (!h.allow1080pWorkflows || typeof h.allow1080pWorkflows !== "object") h.allow1080pWorkflows = {};
    return h;
  }

  async function refreshGpuProcesses(opts) {
    const gp = state.gpuProcs;
    if (!window.api || typeof window.api.computeGetGpuProcesses !== "function") {
      gp.error = T("当前环境不支持进程级显存查询");
      if (opts && opts.render !== false) renderBody();
      return;
    }
    gp.loading = true;
    gp.error = "";
    if (opts && opts.render !== false) renderBody();
    try {
      const r = await window.api.computeGetGpuProcesses();
      if (r && r.ok) {
        gp.processes = Array.isArray(r.processes) ? r.processes : [];
        gp.totalUsedMb = Number(r.totalUsedMb) || 0;
        gp.source = String(r.source || "");
      } else {
        gp.processes = [];
        gp.error = (r && (r.message || r.error)) || T("读取显卡占用进程失败");
      }
    } catch (e) {
      gp.error = String((e && e.message) || e);
    } finally {
      gp.loading = false;
      if (modalEl && !modalEl.hidden && state.activeTab === "distribute") renderBody();
    }
  }

  function currentRule() {
    const pc = ensurePricingConfig();
    return pc.rules.find((r) => r.id === state.selectedRuleId) || pc.rules[0];
  }

  function scheduleSaveConfig(patch) {
    if (!window.api || !window.api.computeSetConfig) return;
    state.savingText = T("正在保存…");
    paintFooterStatus();
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      saveTimer = null;
      try {
        const payload = patch || {
          deviceName: state.config && state.config.deviceName,
          pricingConfig: ensurePricingConfig(),
          rentConfig: ensureRentConfig(),
          h3Capabilities: ensureH3Capabilities(),
        };
        const r = await window.api.computeSetConfig(payload);
        if (r && r.ok) {
          if (r.config) state.config = r.config;
          if (r.provider) state.provider = r.provider;
          state.savingText = T("已自动保存");
          paintHeader();
          paintFooterStatus();
        } else {
          state.savingText = T("保存失败");
          paintFooterStatus();
        }
      } catch {
        state.savingText = T("保存失败");
        paintFooterStatus();
      }
    }, 320);
  }

  async function saveConfigNow(patch) {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    if (!window.api || !window.api.computeSetConfig) return null;
    const r = await window.api.computeSetConfig(patch);
    if (r && r.ok) {
      if (r.config) state.config = r.config;
      if (r.provider) state.provider = r.provider;
      state.savingText = T("已保存");
      paintHeader();
      paintFooterStatus();
    }
    return r;
  }

  async function refreshConfig() {
    if (!window.api || !window.api.computeGetConfig) return;
    try {
      const r = await window.api.computeGetConfig();
      if (r && r.ok) {
        state.config = r.config;
        state.provider = r.provider;
        if (Array.isArray(r.localServices)) state.localServices = r.localServices;
        if (r.localGpu) state.localGpu = r.localGpu;
        if (Array.isArray(r.h3Workflows)) state.h3Workflows = r.h3Workflows;
        if (Array.isArray(r.catalog) && r.catalog.length) state.catalog = r.catalog;
      }
    } catch {}
    try {
      if (window.api.authMe) {
        const me = await window.api.authMe();
        if (me && me.ok && me.user && Number.isFinite(Number(me.user.balanceYuan))) {
          state.accountBalanceYuan = Number(me.user.balanceYuan);
        }
      }
    } catch {}
    paintTopbarBadge();
  }

  async function refreshMarket(opts) {
    if (!window.api || !window.api.computeGetMarket) return;
    const m = state.market;
    m.loading = true;
    m.error = "";
    if (modalEl && !modalEl.hidden && state.activeTab === "market") renderBody();
    try {
      const q = {
        modelId: opts && opts.all ? "" : m.filterModel,
        q: opts && opts.all ? "" : m.search,
        onlyFav: opts && opts.all ? false : m.onlyFav,
        onlyFree: opts && opts.all ? false : m.onlyFree,
        onlyIdle: opts && opts.all ? false : m.onlyIdle,
        sort: m.sort,
      };
      const r = await window.api.computeGetMarket(q);
      if (r && r.ok) {
        m.loaded = true;
        m.self = r.self || null;
        m.feeBps = Number(r.feeBps) || 0;
        m.providers = Array.isArray(r.providers) ? r.providers : [];
        m.minPrices = r.minPrices || {};
        m.favorites = Array.isArray(r.favorites) ? r.favorites : [];
        if (r.self && Number.isFinite(Number(r.self.balanceYuan))) {
          state.accountBalanceYuan = Number(r.self.balanceYuan);
        }
      } else {
        m.error = (r && (r.message || r.error)) || T("加载算力市场失败");
      }
    } catch (e) {
      m.error = String((e && e.message) || e);
    } finally {
      m.loading = false;
      paintHeader();
      if (modalEl && !modalEl.hidden) renderBody();
      if (ledgerModalEl && !ledgerModalEl.hidden) renderLedgerModal();
    }
  }

  async function refreshHistory() {
    if (!window.api || !window.api.computeGetHistory) return;
    try {
      const r = await window.api.computeGetHistory();
      if (r && r.ok) {
        state.history.provide = Array.isArray(r.provide) ? r.provide : [];
        state.history.rent = Array.isArray(r.rent) ? r.rent : [];
        state.history.hasUsedCompute = !!(
          r.hasUsedCompute ||
          state.history.provide.length > 0 ||
          state.history.rent.length > 0
        );
      }
    } catch {}
    paintFooterLedger();
    if (ledgerModalEl && !ledgerModalEl.hidden) renderLedgerModal();
  }

  async function refreshAll() {
    await refreshConfig();
    await refreshHistory();
    await refreshMarket({ all: state.activeTab !== "market" });
    if (modalEl && !modalEl.hidden) {
      paintHeader();
      renderBody();
    }
  }

  function paintTopbarBadge() {
    const btn = document.getElementById("btnCompute");
    const on = !!(state.provider && state.provider.running && state.provider.connected);
    if (btn) btn.classList.toggle("on", on);
    paintHostHud();
  }

  function hostStageLabel(stage) {
    const s = String(stage || "");
    if (s === "handshake") return T("建立端到端加密通道…");
    if (s === "receiving") return T("接收加密任务包…");
    if (s === "sampling" || s === "queued") return T("本机模型推理中…");
    if (s === "delivering") return T("加密回传产物…");
    if (s === "done") return T("交付完成，正在清理沙盒…");
    return T("云端算力推理中…");
  }

  function paintComputeCloudBtn(isProviding, job, qLen) {
    const btn = document.getElementById("btnComputeCloud");
    if (!btn) return;
    const rentCount = activeCloudJobs.size;
    const isRenting = rentCount > 0;
    const showProvideTray = !!(isProviding && hostHudMinimized);

    if (!showProvideTray && !isRenting) {
      btn.hidden = true;
      btn.classList.remove("is-provide", "is-rent");
      btn.onclick = null;
      return;
    }

    btn.hidden = false;
    if (showProvideTray) {
      btn.classList.add("is-provide");
      btn.classList.remove("is-rent");
      let tip = "";
      const isDrainingStop = !!(state.provider && state.provider.running && state.provider.draining && state.provider.stopAfterCurrent);
      if (job) {
        const meta = MODEL_META[job.modelId] || { shortName: job.modelId };
        const pct = Math.max(0, Math.min(100, Number(job.pct) || 0));
        tip = `${T("正在为远端提供算力")} · ${meta.shortName} (${pct}%)`;
        if (qLen > 0) tip += ` · ${T("排队")} ${qLen}`;
      } else {
        tip = `${T("算力分发队列待命")} · ${T("排队")} ${qLen}`;
      }
      if (isDrainingStop) {
        tip += `\n⏳ ${T("优雅停止中（本单结束后自动关闭）")}`;
      }
      if (isRenting) {
        tip += `\n${T("同时正在借用远端算力")} (${rentCount})`;
      }
      tip += `\n${T("点击展开提供算力提示框")}`;
      btn.title = tip;
      btn.setAttribute("aria-label", T("展开提供算力提示框"));
      btn.onclick = () => {
        setHostHudMinimized(false);
        paintHostHud();
      };
    } else {
      btn.classList.add("is-rent");
      btn.classList.remove("is-provide");
      const first = activeCloudJobs.values().next().value;
      const meta = (first && MODEL_META[first.modelId]) || { shortName: (first && first.modelId) || "" };
      let tip = T("正在借用远端算力");
      if (meta.shortName) tip += ` · ${meta.shortName}`;
      if (first && Number.isFinite(Number(first.pct))) {
        tip += ` (${Math.max(0, Math.min(100, Math.round(Number(first.pct))))}%)`;
      }
      if (rentCount > 1) tip += ` · ${rentCount} ${T("个任务")}`;
      tip += `\n${T("点击打开算力中心")}`;
      btn.title = tip;
      btn.setAttribute("aria-label", T("打开算力中心查看借用算力任务"));
      btn.onclick = () => openModal("rent");
    }
  }

  function paintHostHud() {
    const prov = state.provider || {};
    const job = prov.activeJob || null;
    const qInfo = prov.queueInfo || { queueLength: 0, maxQueue: 0, queuedItems: [] };
    const qLen = Number(qInfo.queueLength) || 0;
    const isDrainingStop = !!(prov.draining && prov.stopAfterCurrent);
    const shouldShow = !!(prov.running && (job || qLen > 0 || isDrainingStop));

    if (!shouldShow) {
      if (hostHudEl) {
        hostHudEl.hidden = true;
        hostHudEl.innerHTML = "";
      }
      if (hostHudTimer) {
        clearInterval(hostHudTimer);
        hostHudTimer = null;
      }
      paintComputeCloudBtn(false, null, 0);
      return;
    }

    if (hostHudMinimized) {
      if (hostHudEl) {
        hostHudEl.hidden = true;
      }
      if (hostHudTimer) {
        clearInterval(hostHudTimer);
        hostHudTimer = null;
      }
      paintComputeCloudBtn(true, job, qLen);
      return;
    }

    if (!hostHudEl) {
      hostHudEl = document.createElement("div");
      hostHudEl.id = "computeHostHud";
      hostHudEl.className = "compute-host-hud";
      hostHudEl.setAttribute("role", "status");
      hostHudEl.setAttribute("aria-live", "polite");
      hostHudEl.title = T("点击打开算力中心（分发）");
      hostHudEl.onclick = (ev) => {
        if (ev.target && ev.target.closest("button")) return;
        openModal("distribute");
      };
      document.body.appendChild(hostHudEl);
    }

    hostHudEl.hidden = false;
    if (!hostHudTimer) {
      hostHudTimer = setInterval(() => paintHostHud(), 1000);
    }

    const minBtnHtml =
      `<button type="button" class="compute-hud-min-btn" id="computeHudMinBtn" title="${escHtml(T("最小化至左下角状态栏"))}" aria-label="${escHtml(T("最小化"))}">` +
      `<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><path fill="currentColor" d="M5 11h14v2H5z"/></svg>` +
      `</button>`;
    const activeHtml = job
      ? (() => {
          const meta = MODEL_META[job.modelId] || { icon: "⚡", shortName: job.modelId };
          const pct = Math.max(4, Math.min(100, Number(job.pct) || 5));
          const elapsedSec = job.startedAt ? Math.max(0, Math.floor((Date.now() - job.startedAt) / 1000)) : 0;
          const caller = job.reqNickname || job.reqUserId || T("远端用户");
          const coins = job.pricing && Number(job.pricing.totalCoins) > 0 ? job.pricing.totalCoins : 0;
          return (
            `<div class="compute-hud-hd">` +
            `  <span class="compute-hud-title"><span class="compute-hud-pulse"></span>${escHtml(isDrainingStop ? T("优雅停止中 · 本单结束后自动关闭") : T("正在为远端提供算力"))}</span>` +
            `  <span class="compute-hud-hd-right"><span class="cmp-pill cyan">${meta.icon} ${escHtml(meta.shortName)}</span>${minBtnHtml}</span>` +
            `</div>` +
            `<div class="compute-hud-meta">` +
            `  <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escHtml(T("调用方"))}: <strong>${escHtml(caller)}</strong>${job.reqUserId ? ` (${escHtml(job.reqUserId)})` : ""}</span>` +
            `  <span>${coins > 0 ? coinBadgeHtml(coins) : `<span style="color:var(--green)">${escHtml(T("免费"))}</span>`}</span>` +
            `</div>` +
            `<div class="compute-hud-bar"><div class="compute-hud-fill" style="width:${pct}%"></div></div>` +
            `<div class="compute-hud-meta">` +
            `  <span>${escHtml(hostStageLabel(job.stage))} (${pct}%)</span>` +
            `  <span style="font-family:var(--mono)">${elapsedSec}s</span>` +
            `</div>` +
            `<div class="compute-hud-actions">` +
            (isDrainingStop
              ? `  <button type="button" class="compute-hud-act-btn" id="computeHudResumeProvider">${escHtml(T("恢复接单"))}</button>` +
                `  <button type="button" class="compute-hud-act-btn danger" id="computeHudStopProvider">${escHtml(T("立即强制停止"))}</button>`
              : `  <button type="button" class="compute-hud-act-btn warn" id="computeHudGracefulStop" title="${escHtml(T("拒接新单，等当前分发任务结束后自动关闭（不计失败）"))}">${escHtml(T("优雅停止"))}</button>` +
                `  <button type="button" class="compute-hud-act-btn danger" id="computeHudCancelJob">${escHtml(T("取消任务"))}</button>` +
                `  <button type="button" class="compute-hud-act-btn" id="computeHudStopProvider">${escHtml(T("停止分发"))}</button>`) +
            `</div>`
          );
        })()
      : isDrainingStop
        ? `<div class="compute-hud-hd">` +
          `  <span class="compute-hud-title"><span class="compute-hud-pulse"></span>${escHtml(T("优雅停止收尾中 · 即将自动关闭…"))}</span>` +
          `  <span class="compute-hud-hd-right">${minBtnHtml}</span>` +
          `</div>`
        : `<div class="compute-hud-hd">` +
          `  <span class="compute-hud-title"><span class="compute-hud-pulse"></span>${escHtml(T("算力分发队列待命"))}</span>` +
          `  <span class="compute-hud-hd-right">${minBtnHtml}</span>` +
          `</div>`;

    const qItems = Array.isArray(qInfo.queuedItems) ? qInfo.queuedItems : [];
    const queueHtml =
      qLen > 0
        ? `<div class="compute-hud-queue">` +
          `  <div class="compute-hud-queue-hd">` +
          `    <span>⏳ ${escHtml(T("排队等待中"))}</span>` +
          `    <span>${qLen} / ${Number(qInfo.maxQueue) || qLen} ${escHtml(T("单"))}</span>` +
          `  </div>` +
          qItems
            .slice(0, 3)
            .map((it) => {
              const meta = MODEL_META[it.modelId] || { icon: "⚡", shortName: it.modelId };
              const who = it.reqNickname || it.reqUserId || T("远端用户");
              return (
                `<div class="compute-hud-queue-row">` +
                `  <span>#${it.position} ${meta.icon} ${escHtml(meta.shortName)}</span>` +
                `  <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:140px">${escHtml(who)}</span>` +
                `</div>`
              );
            })
            .join("") +
          `</div>`
        : "";

    hostHudEl.innerHTML = activeHtml + queueHtml;
    paintComputeCloudBtn(true, job, qLen);
    const hudMinBtn = hostHudEl.querySelector("#computeHudMinBtn");
    if (hudMinBtn) {
      hudMinBtn.onclick = (ev) => {
        ev.stopPropagation();
        setHostHudMinimized(true);
        paintHostHud();
      };
    }
    const hudGracefulBtn = hostHudEl.querySelector("#computeHudGracefulStop");
    if (hudGracefulBtn) {
      hudGracefulBtn.onclick = async (ev) => {
        ev.stopPropagation();
        await gracefulStopProvider();
      };
    }
    const hudCancelBtn = hostHudEl.querySelector("#computeHudCancelJob");
    if (hudCancelBtn && job) {
      hudCancelBtn.onclick = async (ev) => {
        ev.stopPropagation();
        await confirmAndProviderCancelJob(job);
      };
    }
    const hudStopBtn = hostHudEl.querySelector("#computeHudStopProvider");
    if (hudStopBtn) {
      hudStopBtn.onclick = async (ev) => {
        ev.stopPropagation();
        await confirmAndProviderStop();
      };
    }
    const hudResumeBtn = hostHudEl.querySelector("#computeHudResumeProvider");
    if (hudResumeBtn) {
      hudResumeBtn.onclick = async (ev) => {
        ev.stopPropagation();
        await window.api.computeProviderStart();
        await refreshConfig();
        paintHeader();
        if (modalEl && !modalEl.hidden) renderBody();
      };
    }
  }

  function closeModal() {
    if (!modalEl) return;
    modalEl.hidden = true;
    modalEl.setAttribute("aria-hidden", "true");
  }

  function ensureModal() {
    if (modalEl) return modalEl;
    const wrap = document.createElement("div");
    wrap.id = "computeModalBackdrop";
    wrap.className = "compute-modal-backdrop";
    wrap.hidden = true;
    wrap.setAttribute("aria-hidden", "true");
    /* 严格 persistent：绝不挂背景点击关闭，仅走 ✕ / 关闭 / Esc */
    wrap.innerHTML =
      '<div class="compute-modal" role="dialog" aria-modal="true" aria-label="MTNode 算力中心">' +
      '  <div class="compute-modal-hd" id="computeModalHd"></div>' +
      '  <div class="compute-modal-body" id="computeModalBody"></div>' +
      '  <div class="compute-modal-ft" id="computeModalFt"></div>' +
      "</div>";
    document.body.appendChild(wrap);
    document.addEventListener("keydown", (ev) => {
      if (ev.key !== "Escape") return;
      if (pickerEl) {
        closePicker(null);
        return;
      }
      if (modalEl && !modalEl.hidden) closeModal();
    });
    modalEl = wrap;
    return wrap;
  }

  function paintHeader() {
    if (!modalEl) return;
    const hd = modalEl.querySelector("#computeModalHd");
    if (!hd) return;
    const prov = state.provider || {};
    const online = !!(prov.running && prov.connected);
    const drainingStop = !!(prov.running && prov.draining && prov.stopAfterCurrent);
    const busy = online && (prov.state === "busy" || !!prov.activeJob);
    const pillCls = drainingStop ? "draining" : busy ? "busy" : online ? "online" : "";
    const pillText = drainingStop
      ? T("优雅停止中 · 本单后关闭")
      : busy
        ? T("推理执行中")
        : online
          ? T("在线接单 · 空闲")
          : prov.running
            ? T("连接信令中…")
            : T("未开启分发");
    const installedCount = (state.localServices || []).filter((s) => s.installed).length;
    const marketCount = (state.market.providers || []).length;

    hd.innerHTML =
      `<div class="compute-hd-left">` +
      `  <span class="compute-brand-icon" aria-hidden="true">` +
      `    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/></svg>` +
      `  </span>` +
      `  <span class="compute-hd-title">${escHtml(T("算力中心"))}</span>` +
      `  <span class="compute-live-pill ${pillCls}"><span class="dot"></span>${escHtml(pillText)}</span>` +
      `</div>` +
      `<div class="compute-tabs" role="tablist">` +
      `  <button type="button" class="compute-tab-btn${state.activeTab === "distribute" ? " active" : ""}" data-tab="distribute" role="tab">` +
      `    ${escHtml(T("分发"))} <span class="compute-tab-badge">${installedCount}</span>` +
      `  </button>` +
      `  <button type="button" class="compute-tab-btn${state.activeTab === "rent" ? " active" : ""}" data-tab="rent" role="tab">` +
      `    ${escHtml(T("租用"))}` +
      `  </button>` +
      `  <button type="button" class="compute-tab-btn${state.activeTab === "market" ? " active" : ""}" data-tab="market" role="tab">` +
      `    ${escHtml(T("市场"))} <span class="compute-tab-badge">${marketCount}</span>` +
      `  </button>` +
      `</div>` +
      `<div class="compute-hd-right">` +
      `  <div class="compute-wallet-chip" title="${escHtml(T("当前账号鲸圆币余额（1 币 = ¥0.02）"))}">` +
      `    <span class="lbl">${escHtml(T("余额"))}</span>` +
      `    ${balanceBadgeHtml(state.accountBalanceYuan)}` +
      `  </div>` +
      `  <button type="button" class="compute-icon-btn" id="computeBtnRefresh" title="${escHtml(T("刷新状态与市场"))}">↻</button>` +
      `  <button type="button" class="compute-icon-btn" id="computeModalX" aria-label="${escHtml(T("关闭"))}">✕</button>` +
      `</div>`;

    hd.querySelectorAll("[data-tab]").forEach((btn) => {
      btn.onclick = () => {
        const next = btn.getAttribute("data-tab");
        if (!next || next === state.activeTab) return;
        state.activeTab = next;
        paintHeader();
        renderBody({ resetScroll: true });
        if (next === "market") refreshMarket();
      };
    });
    const btnRef = hd.querySelector("#computeBtnRefresh");
    if (btnRef) btnRef.onclick = () => refreshAll();
    const btnX = hd.querySelector("#computeModalX");
    if (btnX) btnX.onclick = closeModal;
  }

  function paintFooterStatus() {
    if (!modalEl) return;
    const ft = modalEl.querySelector("#computeModalFt");
    if (!ft) return;
    const feePct = state.market.feeBps ? (state.market.feeBps / 100).toFixed(1) + "%" : "0%";
    ft.innerHTML =
      `<span>🔒 ${escHtml(T("全链路端到端加密（云端零明文截获） · 提供方本地阅后即焚沙盒 · 试运行平台手续费"))} ${escHtml(feePct)}</span>` +
      `<div style="display:flex;align-items:center;gap:12px">` +
      `  <span id="computeSaveIndicator" style="color:var(--cyan)">${escHtml(state.savingText)}</span>` +
      `  <button type="button" class="cmp-btn sm" id="computeBtnClose">${escHtml(T("关闭"))}</button>` +
      `</div>`;
    const btnClose = ft.querySelector("#computeBtnClose");
    if (btnClose) btnClose.onclick = closeModal;
  }

  const SCROLL_SELECTORS = [
    ".cmp-dist-main",
    ".cmp-dist-sidebar",
    ".cmp-scroll-pane",
    ".cmp-hist-table-wrap",
    ".cmp-vram-procs-list",
    ".cmp-h3-wf-list",
  ];

  function captureScrollAndFocus(body) {
    const scrolls = [{ sel: "__body__", top: body.scrollTop, left: body.scrollLeft }];
    for (const sel of SCROLL_SELECTORS) {
      const el = body.querySelector(sel);
      if (el) scrolls.push({ sel, top: el.scrollTop, left: el.scrollLeft });
    }
    let focusInfo = null;
    const ae = document.activeElement;
    if (ae && body.contains(ae)) {
      let targetSel = "";
      if (ae.id) targetSel = "#" + CSS.escape(ae.id);
      else if (ae.hasAttribute("data-base-model")) targetSel = `[data-base-model="${CSS.escape(ae.getAttribute("data-base-model"))}"]`;
      else if (ae.hasAttribute("data-addon-model") && ae.hasAttribute("data-addon-id")) {
        targetSel = `[data-addon-model="${CSS.escape(ae.getAttribute("data-addon-model"))}"][data-addon-id="${CSS.escape(ae.getAttribute("data-addon-id"))}"]`;
      } else if (ae.hasAttribute("data-cap-model")) {
        targetSel = `[data-cap-model="${CSS.escape(ae.getAttribute("data-cap-model"))}"]`;
      } else if (ae.hasAttribute("data-enable-model")) {
        targetSel = `[data-enable-model="${CSS.escape(ae.getAttribute("data-enable-model"))}"]`;
      }
      if (targetSel) {
        focusInfo = {
          sel: targetSel,
          ss: typeof ae.selectionStart === "number" ? ae.selectionStart : null,
          se: typeof ae.selectionEnd === "number" ? ae.selectionEnd : null,
        };
      }
    }
    return { scrolls, focusInfo };
  }

  function restoreScrollAndFocus(body, snap) {
    if (!snap) return;
    const applyScrolls = () => {
      for (const s of snap.scrolls) {
        const el = s.sel === "__body__" ? body : body.querySelector(s.sel);
        if (el) {
          el.scrollTop = s.top;
          el.scrollLeft = s.left;
        }
      }
    };
    applyScrolls();
    if (snap.focusInfo) {
      const next = body.querySelector(snap.focusInfo.sel);
      if (next && document.activeElement !== next) {
        try { next.focus({ preventScroll: true }); } catch { try { next.focus(); } catch {} }
        if (snap.focusInfo.ss != null && /^(INPUT|TEXTAREA)$/i.test(next.tagName)) {
          try { next.setSelectionRange(snap.focusInfo.ss, snap.focusInfo.se); } catch {}
        }
      }
    }
    if (typeof window.requestAnimationFrame === "function") {
      window.requestAnimationFrame(applyScrolls);
    }
  }

  function patchDistributeLiveStatus() {
    if (!modalEl || modalEl.hidden || state.activeTab !== "distribute") return false;
    const body = modalEl.querySelector("#computeModalBody");
    if (!body) return false;
    const vramBox = body.querySelector(".cmp-vram-box");
    if (!vramBox) return false;
    const prov = state.provider || {};
    const gpu = state.localGpu || prov.gpu || null;
    const totalGb = gpu && Number(gpu.totalGb) > 0 ? Number(gpu.totalGb) : 0;
    const freeGb = gpu && Number(gpu.freeGb) >= 0 ? Number(gpu.freeGb) : 0;
    const freePct = totalGb > 0 ? Math.max(0, Math.min(100, Math.round((freeGb / totalGb) * 100))) : 0;
    const fill = vramBox.querySelector(".cmp-vram-fill");
    if (fill) fill.style.width = freePct + "%";
    const meta = vramBox.querySelector(".cmp-vram-meta");
    if (meta) {
      meta.innerHTML = `<span>${escHtml(T("可用显存"))} ${freeGb.toFixed(1)} GB</span><span>${escHtml(T("总计"))} ${totalGb.toFixed(1)} GB</span>`;
    }
    const pill = vramBox.querySelector(".cmp-pill");
    if (pill) {
      const drainingStop = !!(prov.running && prov.draining && prov.stopAfterCurrent);
      pill.className = `cmp-pill ${drainingStop ? "warn" : prov.running ? "ok" : ""}`;
      pill.textContent = drainingStop ? T("优雅停止中") : prov.running ? T("分发中") : T("已停止");
    }
    return true;
  }

  function renderBody(opts) {
    if (!modalEl) return;
    const body = modalEl.querySelector("#computeModalBody");
    if (!body) return;
    const resetScroll = !!(opts && opts.resetScroll);
    const snap = resetScroll ? null : captureScrollAndFocus(body);
    paintFooterStatus();
    if (state.activeTab === "distribute") {
      renderDistributeTab(body);
    } else if (state.activeTab === "rent") {
      renderRentTab(body);
    } else {
      renderMarketTab(body);
    }
    if (resetScroll) {
      body.scrollTop = 0;
      for (const sel of SCROLL_SELECTORS) {
        const el = body.querySelector(sel);
        if (el) el.scrollTop = 0;
      }
    } else {
      restoreScrollAndFocus(body, snap);
    }
  }

  function fmtHistTime(ts) {
    const n = Number(ts);
    if (!Number.isFinite(n) || n <= 0) return "—";
    const d = new Date(n);
    const pad = (v) => String(v).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }

  function fmtHistDuration(ms) {
    const s = Math.max(0, Number(ms) || 0) / 1000;
    if (s < 60) return `${s.toFixed(1)}s`;
    const m = Math.floor(s / 60);
    const r = Math.round(s % 60);
    return `${m}m ${r}s`;
  }

  function buildHistoryMainHtml(role, rawList) {
    const isProvide = role === "provide";
    const list = Array.isArray(rawList) ? rawList : [];
    const fModel = state.history.filterModel || "";
    const fSearch = String(state.history.search || "").trim().toLowerCase();
    const filtered = list.filter((it) => {
      if (!it) return false;
      if (fModel && it.modelId !== fModel) return false;
      if (fSearch) {
        const hay = `${it.peerNickname || ""} ${it.peerUserId || ""} ${it.modelId || ""} ${it.ruleName || ""} ${it.error || ""}`.toLowerCase();
        if (!hay.includes(fSearch)) return false;
      }
      return true;
    });

    const completedItems = list.filter((x) => x && x.status === "completed");
    const failedCount = list.filter((x) => x && x.status !== "completed").length;
    const totalCoins = list.reduce(
      (s, x) => s + (x && (x.status === "completed" || x.forfeited) ? Number(x.totalCoins) || 0 : 0),
      0,
    );

    const modelPills = [{ modelId: "", label: T("全部模型") }]
      .concat(
        catalogList().map((s) => ({
          modelId: s.modelId,
          label: (MODEL_META[s.modelId] && MODEL_META[s.modelId].shortName) || s.shortLabel || s.label,
        })),
      )
      .map(
        (p) =>
          `<button type="button" class="cmp-fpill${fModel === p.modelId ? " active" : ""}" data-hist-model="${escHtml(p.modelId)}">${escHtml(p.label)}</button>`,
      )
      .join("");

    const rowsHtml = filtered.length
      ? filtered
          .map((it) => {
            const meta = MODEL_META[it.modelId] || { icon: "⚡", shortName: it.modelId };
            const peerName = it.peerNickname || it.peerUserId || (isProvide ? T("远端用户") : T("云端节点"));
            const peerSub = it.peerUserId ? `UID: ${it.peerUserId}` : "";
            const coins = Number(it.totalCoins) || 0;
            const unitTxt =
              Number(it.units) > 0 && it.unitLabel
                ? `${formatNumTrim(it.units)} ${it.unitLabel}`
                : it.skuId || "—";
            const stCls =
              it.status === "completed" ? "ok" : it.status === "cancelled" ? "warn" : "bad";
            const stLabel =
              it.status === "completed"
                ? T("已完成")
                : it.providerCancelled
                  ? T("主动取消(失败)")
                  : it.status === "cancelled"
                    ? T("已取消")
                    : T("失败");
            const relayBytes = Number(it.relayBytes) || 0;
            const relayCoins = Number(it.relayCoins) || 0;
            const relayMbTxt = relayBytes > 0 ? (relayBytes / (1024 * 1024)).toFixed(2) + " MB" : "";
            const relaySub =
              !isProvide && relayBytes > 0
                ? `<div class="cmp-hist-sub" style="color:#f59e0b">${escHtml(T("云中转"))} ${escHtml(relayMbTxt)}${relayCoins > 0 ? ` · -${formatCoins(relayCoins)} ${escHtml(T("币"))}` : ""}</div>`
                : "";
            const coinCell =
              it.status === "cancelled" && it.forfeited && coins > 0
                ? `${isProvide ? "+" : "-"}${coinBadgeHtml(coins)}<div class="cmp-hist-sub" style="color:${isProvide ? "var(--green)" : "#f59e0b"}">${escHtml(isProvide ? T("对方取消补偿") : T("主动取消不退"))}</div>`
                : it.status !== "completed"
                  ? `<span class="cmp-muted">${coins > 0 ? T("已退回") : T("免费")}</span>`
                  : (coins > 0
                      ? `${isProvide ? "+" : "-"}${coinBadgeHtml(coins)}`
                      : `<span style="color:var(--green);font-weight:600">${escHtml(T("免费"))}</span>`) + relaySub;
            const errRaw = String(it.error || "").trim();
            const errDisp = humanizeComputeError(errRaw);
            const errCopy = errDisp && errDisp !== errRaw ? `${errDisp}\n原始错误: ${errRaw}` : errRaw;
            return (
              `<tr>` +
              `  <td class="cmp-hist-mono">${escHtml(fmtHistTime(it.finishedAt || it.startedAt))}</td>` +
              `  <td>` +
              `    <div class="cmp-hist-model"><span>${meta.icon}</span><strong>${escHtml(meta.shortName)}</strong><span class="cmp-muted">· ${escHtml(unitTxt)}</span></div>` +
              (it.ruleName ? `<div class="cmp-hist-sub">${escHtml(it.ruleName)}</div>` : "") +
              `  </td>` +
              `  <td>` +
              `    <div style="font-weight:500">${escHtml(peerName)}</div>` +
              (peerSub ? `<div class="cmp-hist-sub cmp-hist-mono">${escHtml(peerSub)}</div>` : "") +
              `  </td>` +
              `  <td style="white-space:nowrap">${coinCell}</td>` +
              `  <td class="cmp-hist-mono">${escHtml(fmtHistDuration(it.durationMs))}</td>` +
              `  <td>` +
              `    <span class="cmp-pill ${stCls}${errRaw ? " cmp-hist-copy" : ""}"${errRaw ? ` data-err="${escHtml(errCopy)}" title="${escHtml(T("点击复制完整报错") + "：" + errCopy)}"` : ""}>${escHtml(stLabel)}</span>` +
              (errRaw ? `<div class="cmp-hist-err cmp-hist-copy" data-err="${escHtml(errCopy)}" title="${escHtml(T("点击复制完整报错") + "：" + errCopy)}">${escHtml(errDisp)}</div>` : "") +
              `  </td>` +
              `</tr>`
            );
          })
          .join("")
      : `<tr><td colspan="6" class="cmp-hist-empty">${escHtml(list.length ? T("没有匹配的记录") : isProvide ? T("暂无对外提供算力的历史记录") : T("暂无租用云端算力的历史记录"))}</td></tr>`;

    return (
      `<div class="cmp-hist-kpis">` +
      `  <div class="cmp-card-soft cmp-hist-kpi">` +
      `    <span class="cmp-muted">${escHtml(isProvide ? T("累计提供完成") : T("累计租用完成"))}</span>` +
      `    <strong class="cmp-hist-kpi-val">${completedItems.length} <span class="cmp-muted" style="font-size:12px">${escHtml(T("次"))}</span></strong>` +
      `  </div>` +
      `  <div class="cmp-card-soft cmp-hist-kpi">` +
      `    <span class="cmp-muted">${escHtml(isProvide ? T("累计算力收益") : T("累计算力支出"))}</span>` +
      `    <strong class="cmp-hist-kpi-val">${totalCoins > 0 ? coinBadgeHtml(totalCoins) : `<span style="color:var(--green)">0</span>`}</strong>` +
      `  </div>` +
      `  <div class="cmp-card-soft cmp-hist-kpi">` +
      `    <span class="cmp-muted">${escHtml(T("失败 / 取消"))}</span>` +
      `    <strong class="cmp-hist-kpi-val">${failedCount} <span class="cmp-muted" style="font-size:12px">${escHtml(T("次"))}</span></strong>` +
      `  </div>` +
      `</div>` +
      `<div class="cmp-card">` +
      `  <div class="cmp-section-hd" style="flex-wrap:wrap;gap:8px">` +
      `    <span class="cmp-section-title">🕘 ${escHtml(isProvide ? T("对外提供算力历史") : T("云端算力租用历史"))}</span>` +
      `    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">` +
      `      <input type="text" class="cmp-input" id="cmpHistSearch" style="width:190px;padding:5px 9px;font-size:12px" value="${escHtml(state.history.search)}" placeholder="${escHtml(isProvide ? T("搜调用方昵称 / UID…") : T("搜分发者昵称 / UID…"))}" />` +
      `      <button type="button" class="cmp-btn sm ghost" id="cmpHistRefresh">↻ ${escHtml(T("刷新"))}</button>` +
      `      <button type="button" class="cmp-btn sm ghost" id="cmpHistClear" data-hist-clear="${escHtml(role)}" ${list.length ? "" : "disabled"}>${escHtml(T("清空记录"))}</button>` +
      `    </div>` +
      `  </div>` +
      `  <div class="cmp-filter-pills" style="margin:6px 0 10px">${modelPills}</div>` +
      `  <div class="cmp-hist-table-wrap">` +
      `    <table class="cmp-hist-table">` +
      `      <thead><tr>` +
      `        <th>${escHtml(T("时间"))}</th>` +
      `        <th>${escHtml(T("模型与用量"))}</th>` +
      `        <th>${escHtml(isProvide ? T("调用方") : T("分发者"))}</th>` +
      `        <th>${escHtml(isProvide ? T("收益") : T("费用"))}</th>` +
      `        <th>${escHtml(T("耗时"))}</th>` +
      `        <th>${escHtml(T("状态"))}</th>` +
      `      </tr></thead>` +
      `      <tbody>${rowsHtml}</tbody>` +
      `    </table>` +
      `  </div>` +
      `</div>`
    );
  }

  function bindHistoryEvents(body, role) {
    body.querySelectorAll("[data-hist-model]").forEach((btn) => {
      btn.onclick = () => {
        state.history.filterModel = btn.getAttribute("data-hist-model") || "";
        renderBody();
      };
    });
    const searchEl = body.querySelector("#cmpHistSearch");
    if (searchEl) {
      searchEl.oninput = () => {
        state.history.search = searchEl.value;
        const pos = searchEl.selectionStart;
        renderBody();
        const next = modalEl && modalEl.querySelector("#cmpHistSearch");
        if (next) {
          next.focus();
          try { next.setSelectionRange(pos, pos); } catch {}
        }
      };
    }
    const refBtn = body.querySelector("#cmpHistRefresh");
    if (refBtn) {
      refBtn.onclick = async () => {
        await refreshHistory();
        renderBody();
      };
    }
    for (const copyEl of body.querySelectorAll(".cmp-hist-copy[data-err]")) {
      copyEl.onclick = async () => {
        const text = copyEl.getAttribute("data-err") || "";
        if (!text) return;
        const okMsg = T("已复制完整报错日志");
        if (typeof appClipboardCopy === "function") {
          await appClipboardCopy(text, okMsg);
        } else if (typeof appClipboardWrite === "function") {
          const r = await appClipboardWrite(text);
          if (r && r.ok && typeof toast === "function") toast(okMsg, "ok");
        }
      };
    }
    const clrBtn = body.querySelector("#cmpHistClear");
    if (clrBtn) {
      clrBtn.onclick = async () => {
        if (!window.api || !window.api.computeClearHistory) return;
        const ok = window.confirm(
          role === "provide"
            ? T("确定要清空本机记录的所有「提供算力历史」吗？（不影响云端余额流水）")
            : T("确定要清空本机记录的所有「租用算力历史」吗？（不影响云端余额流水）"),
        );
        if (!ok) return;
        const r = await window.api.computeClearHistory(role);
        if (r && r.ok) {
          state.history.provide = Array.isArray(r.provide) ? r.provide : [];
          state.history.rent = Array.isArray(r.rent) ? r.rent : [];
        }
        renderBody();
      };
    }
  }

  /* ═══════════════════════════════════════════════════════════════════════════
   * TAB 1：分发（Provider 双栏工作站）
   * ═══════════════════════════════════════════════════════════════════════════ */
  function renderDistributeTab(body) {
    const cfg = state.config || {};
    const prov = state.provider || {};
    const pc = ensurePricingConfig();
    const rule = currentRule();
    const gpu = state.localGpu || prov.gpu || null;
    const totalGb = gpu && Number(gpu.totalGb) > 0 ? Number(gpu.totalGb) : 0;
    const freeGb = gpu && Number(gpu.freeGb) >= 0 ? Number(gpu.freeGb) : 0;
    const freePct = totalGb > 0 ? Math.max(0, Math.min(100, Math.round((freeGb / totalGb) * 100))) : 0;
    const running = !!prov.running;

    /* 按已安装优先排序 4 个模型 */
    const localMap = new Map((state.localServices || []).map((s) => [s.modelId, s]));
    const orderedSpecs = catalogList().slice().sort((a, b) => {
      const ia = (localMap.get(a.modelId) || {}).installed ? 1 : 0;
      const ib = (localMap.get(b.modelId) || {}).installed ? 1 : 0;
      return ib - ia;
    });

    const rulesHtml = pc.rules
      .map((r) => {
        const isDef = !!r.isDefault || r.id === "default";
        const active = state.distributeView !== "history" && r.id === rule.id;
        const sub = isDef
          ? pc.defaultPublic
            ? T("公开向算力市场接单")
            : T("仅白名单与本账号设备")
          : `${T("白名单")} ${(r.whitelistUids || []).length} ${T("人")}`;
        return (
          `<div class="cmp-rule-item${active ? " active" : ""}" data-rule-id="${escHtml(r.id)}">` +
          `  <div style="min-width:0;flex:1">` +
          `    <div class="cmp-rule-name">${isDef ? "🌐 " : "🏷️ "}${escHtml(r.name)}</div>` +
          `    <div class="cmp-rule-sub">${escHtml(sub)}</div>` +
          `  </div>` +
          (isDef
            ? `<span class="cmp-pill ${pc.defaultPublic ? "ok" : ""}">${escHtml(pc.defaultPublic ? T("公开") : T("私密"))}</span>`
            : `<button type="button" class="cmp-rule-del" data-del-rule="${escHtml(r.id)}" title="${escHtml(T("删除规则"))}">✕</button>`) +
          `</div>`
        );
      })
      .join("");

    const isDefaultRule = !!rule.isDefault || rule.id === "default";
    const showWhitelist = !isDefaultRule;
    const wlUids = Array.isArray(rule.whitelistUids) ? rule.whitelistUids : [];
    const maxQueueVal = Number.isFinite(Number(pc.maxQueue)) ? Math.max(0, Math.min(5, Math.round(Number(pc.maxQueue)))) : 3;
    const wlChipsHtml = wlUids.length
      ? wlUids
          .map(
            (uid) =>
              `<span class="cmp-wl-chip">` +
              `  <span class="uid">${escHtml(uid)}</span>` +
              `  <button type="button" data-rm-wl="${escHtml(uid)}" title="${escHtml(T("移出白名单"))}">✕</button>` +
              `</span>`,
          )
          .join("")
      : `<span class="cmp-muted">${escHtml(T("暂未添加白名单用户（同账号自有设备始终免费，无需添加）"))}</span>`;

    const servicesHtml = orderedSpecs
      .map((spec) => {
        const meta = MODEL_META[spec.modelId] || { icon: "⚡", tone: "image" };
        const loc = localMap.get(spec.modelId) || {};
        const installed = !!loc.installed;
        const needVram = numVal(spec.minFreeVramGb, 8);
        const vramOk = !totalGb || freeGb >= needVram;
        const ruleSvc = (rule.services && rule.services[spec.modelId]) || {
          enabled: true,
          baseCoins: spec.defaultBaseCoins,
          addons: {},
        };
        const addonsMap = ruleSvc.addons || {};
        const nonZeroAddons = (spec.addons || []).filter((a) => numVal(addonsMap[a.key], 0) > 0).length;
        const expanded = state.expandedAddons.has(spec.modelId);

        const statusPill = !installed
          ? `<span class="cmp-pill">${escHtml(T("未安装"))}</span>`
          : !vramOk
            ? `<span class="cmp-pill warn">${escHtml(T("空闲显存不足"))} ${needVram}G</span>`
            : `<span class="cmp-pill ok">${escHtml(T("已安装可用"))}</span>`;

        const curBaseCoins = numVal(ruleSvc.baseCoins, spec.defaultBaseCoins);
        const addonsRowsHtml = (spec.addons || [])
          .map((a) => {
            const val = numVal(addonsMap[a.key], 0);
            const isPct = a.mode === "pct_base";
            const uTxt = isPct ? "%" : a.mode === "per_unit" ? `/${spec.unitLabel}` : "/次";
            const subText = formatAddonSubText(spec, a, val, curBaseCoins);
            return (
              `<div class="cmp-addon-row">` +
              `  <div>` +
              `    <div class="cmp-addon-label">${escHtml(a.label)}</div>` +
              `    <div class="cmp-addon-sub" data-addon-sub="${escHtml(spec.modelId)}:${escHtml(a.key)}">${escHtml(subText)}</div>` +
              `  </div>` +
              `  <div class="cmp-price-field">` +
              (isPct
                ? `<span class="cmp-price-unit">+</span>` +
                  `<input type="number" min="0" max="1000" step="5" value="${escHtml(val)}" ` +
                  `  data-addon-model="${escHtml(spec.modelId)}" data-addon-id="${escHtml(a.key)}" data-addon-mode="pct_base" />`
                : `${coinIconHtml("sm")}` +
                  `<input type="number" min="0" max="10000" step="0.01" value="${escHtml(val.toFixed(2))}" ` +
                  `  data-addon-model="${escHtml(spec.modelId)}" data-addon-id="${escHtml(a.key)}" data-addon-mode="${escHtml(a.mode || "per_job")}" />`) +
              `    <span class="cmp-price-unit">${escHtml(uTxt)}</span>` +
              `  </div>` +
              `</div>`
            );
          })
          .join("");

        const h3Caps = ensureH3Capabilities();
        const h3WfCatalog = Array.isArray(state.h3Workflows) ? state.h3Workflows : [];
        const wfFilterId = String(state.h3WorkflowFilterId || "__all__");
        const isWfEnabled = (id) => h3Caps.allowedWorkflows[id] !== false;
        const isWf1080Enabled = (it) => {
          if (Object.prototype.hasOwnProperty.call(h3Caps.allow1080pWorkflows, it.id)) {
            return !!h3Caps.allow1080pWorkflows[it.id];
          }
          return it.defaultAllow1080p !== false;
        };
        const h3WfSectionHtml =
          spec.modelId === "minimax-h3"
            ? `<div class="cmp-h3-caps-box">` +
              `  <div class="cmp-h3-caps-row">` +
              `    <label style="display:inline-flex;align-items:center;gap:7px;font-size:12px;font-weight:600;cursor:pointer">` +
              `      <input type="checkbox" id="cmpH3Allow1080p" ${h3Caps.allow1080p ? "checked" : ""} />` +
              `      <span>${escHtml(T("允许承接 H3 1080p 原生高清任务（建议空闲显存 ≥ 20 GB，仅开放下方勾选支持的工作流）"))}</span>` +
              `    </label>` +
              `    <select class="cmp-select" id="cmpH3WfFilter" style="padding:3px 8px;font-size:11.5px;max-width:260px">` +
              `      <option value="__all__"${wfFilterId === "__all__" ? " selected" : ""}>${escHtml(T("全部 H3 工作流"))} (${h3WfCatalog.length})</option>` +
              h3WfCatalog
                .map(
                  (w) =>
                    `<option value="${escHtml(w.id)}"${wfFilterId === w.id ? " selected" : ""}>${escHtml(w.title || w.id)}</option>`,
                )
                .join("") +
              `    </select>` +
              `  </div>` +
              `  <div class="cmp-h3-wf-list">` +
              h3WfCatalog
                .filter((w) => wfFilterId === "__all__" || w.id === wfFilterId)
                .map((w) => {
                  const wfOn = isWfEnabled(w.id);
                  const w1080 = isWf1080Enabled(w);
                  const missTip =
                    Array.isArray(w.missingModels) && w.missingModels.length
                      ? `${T("缺少权重")}：${w.missingModels.join("、")}`
                      : T("缺权重");
                  const canPull = !!(window.api && typeof window.api.h3WorkflowEnsureModels === "function");
                  const readyTag =
                    w.weightsReady === false
                      ? `<span class="cmp-pill warn" title="${escHtml(missTip)}">${escHtml(T("缺权重"))}</span>` +
                        (canPull
                          ? `<button type="button" class="cmp-btn-ghost" data-h3-wf-pull="${escHtml(w.id)}" title="${escHtml(missTip)}" style="padding:1px 7px;font-size:11px;margin-left:4px">${escHtml(T("补齐权重"))}</button>`
                          : "")
                      : `<span class="cmp-pill ok">${escHtml(T("可用"))}</span>`;
                  return (
                    `<div class="cmp-h3-wf-item${wfOn ? "" : " is-disabled"}">` +
                    `  <div class="cmp-h3-wf-top">` +
                    `    <label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;min-width:0;flex:1">` +
                    `      <input type="checkbox" data-h3-wf-allow="${escHtml(w.id)}" ${wfOn ? "checked" : ""} />` +
                    `      <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500" title="${escHtml(w.title || w.id)}">${escHtml(w.title || w.id)}</span>` +
                    `    </label>` +
                    `    ${readyTag}` +
                    `  </div>` +
                    `  <div class="cmp-h3-wf-sub">` +
                    `    <span>${escHtml(w.group === "builtin" ? T("内置/社区模板") : T("自建工作流"))}</span>` +
                    `    <label style="display:inline-flex;align-items:center;gap:4px;cursor:${h3Caps.allow1080p && wfOn ? "pointer" : "not-allowed"}">` +
                    `      <input type="checkbox" data-h3-wf-1080="${escHtml(w.id)}" ${w1080 ? "checked" : ""} ${h3Caps.allow1080p && wfOn ? "" : "disabled"} />` +
                    `      <span>${escHtml(T("支持 1080p"))}</span>` +
                    `    </label>` +
                    `  </div>` +
                    `</div>`
                  );
                })
                .join("") +
              `  </div>` +
              `</div>`
            : "";

        const svcMetaDesc =
          spec.modelId === "minimax-h3"
            ? `${escHtml(T("建议空闲显存"))} ≥ ${needVram} GB（${escHtml(T("1080p 需勾选授权且建议 ≥ 20 GB"))}） · ${escHtml(T("基础价对应 480p · 720p / 1080p 按百分比加价"))}`
            : `${escHtml(T("建议空闲显存"))} ≥ ${needVram} GB · ${escHtml(T("按"))} ${escHtml(spec.unitLabel)} ${escHtml(T("计费"))}`;

        return (
          `<div class="cmp-svc-card ${installed ? "installed" : "uninstalled"}">` +
          `  <div class="cmp-svc-top">` +
          `    <div class="cmp-svc-id">` +
          `      <span class="cmp-svc-badge ${meta.tone}">${meta.icon}</span>` +
          `      <div>` +
          `        <div class="cmp-svc-name">${escHtml(spec.label || spec.shortLabel || spec.modelId)} ${statusPill}</div>` +
          `        <div class="cmp-svc-meta">${svcMetaDesc}</div>` +
          `      </div>` +
          `    </div>` +
          `    <div class="cmp-svc-controls">` +
          `      <div class="cmp-price-field" title="${escHtml(T("设为 0 表示免费（支持 2 位小数）"))}">` +
          `        ${coinIconHtml("sm")}` +
          `        <input type="number" min="0" max="10000" step="0.01" value="${escHtml(numVal(ruleSvc.baseCoins, spec.defaultBaseCoins).toFixed(2))}" ` +
          `          data-base-model="${escHtml(spec.modelId)}" />` +
          `        <span class="cmp-price-unit">/ ${escHtml(spec.unitLabel)}</span>` +
          `      </div>` +
          `      <label class="cmp-switch" title="${escHtml(T("是否在本规则中启用该模型"))}">` +
          `        <input type="checkbox" data-enable-model="${escHtml(spec.modelId)}" ${ruleSvc.enabled !== false ? "checked" : ""} />` +
          `        <span class="cmp-switch-track"></span>` +
          `      </label>` +
          `    </div>` +
          `  </div>` +
          h3WfSectionHtml +
          (spec.addons && spec.addons.length
            ? `<div class="cmp-addons-wrap">` +
              `  <button type="button" class="cmp-addons-toggle" data-toggle-addons="${escHtml(spec.modelId)}">` +
              `    <span>${expanded ? "▾" : "▸"}</span>` +
              `    <span>${escHtml(T("参数附加费（标准参考定价，支持自定义调整）"))}</span>` +
              (nonZeroAddons > 0
                ? `<span class="cmp-pill cyan">${nonZeroAddons} ${escHtml(T("项已加价"))}</span>`
                : `<span class="cmp-pill">${escHtml(T("全部免费"))}</span>`) +
              `  </button>` +
              (expanded ? `<div class="cmp-addons-grid">${addonsRowsHtml}</div>` : "") +
              `</div>`
            : "") +
          `</div>`
        );
      })
      .join("");

    /* 收藏列表快速导入白名单 */
    const favImportHtml = (state.market.favorites || [])
      .filter((uid) => !wlUids.includes(uid))
      .slice(0, 6)
      .map(
        (uid) =>
          `<button type="button" class="cmp-qpill" data-quick-wl="${escHtml(uid)}">+ ★ ${escHtml(uid.slice(0, 12))}</button>`,
      )
      .join("");

    const policy = Object.assign(
      { allowL1SafeOp: true, allowL2Signed: true, allowL3Private: false },
      cfg.customWorkflowPolicy || {},
    );
    const showDistHistory = state.distributeView === "history";
    const provideCount = (state.history.provide || []).length;

    const distMainHtml = showDistHistory
      ? buildHistoryMainHtml("provide", state.history.provide)
      : `<div class="cmp-card">` +
        `  <div class="cmp-section-hd">` +
        `    <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">` +
        (isDefaultRule
          ? `<span class="cmp-section-title" style="font-size:14.5px">🌐 ${escHtml(T("默认定价规则"))}</span>`
          : `<span style="font-size:14px">🏷️</span><input type="text" class="cmp-input" id="cmpRuleNameInput" value="${escHtml(rule.name)}" style="font-weight:600;width:220px" />`) +
        (isDefaultRule
          ? `<label class="cmp-switch" style="margin-left:6px">` +
            `  <input type="checkbox" id="cmpDefaultPublic" ${pc.defaultPublic ? "checked" : ""} />` +
            `  <span class="cmp-switch-track"></span>` +
            `  <span>${escHtml(T("向算力市场公开接单"))}</span>` +
            `</label>`
          : `<span class="cmp-pill cyan">${escHtml(T("白名单专属规则"))}</span>`) +
        `    </div>` +
        `    <div style="display:flex;gap:6px">` +
        `      <button type="button" class="cmp-btn sm ghost" id="cmpPresetFree">${escHtml(T("一键全部免费 (0)"))}</button>` +
        `      <button type="button" class="cmp-btn sm ghost" id="cmpPresetDefault">${escHtml(T("恢复参考价"))}</button>` +
        `    </div>` +
        `  </div>` +
        (showWhitelist
          ? `<div style="margin-top:8px;padding-top:10px;border-top:1px solid var(--bd)">` +
            `  <div style="font-size:12px;font-weight:600;margin-bottom:4px">${escHtml(isDefaultRule ? T("白名单用户（当前为私密模式，仅以下用户可见）") : T("适用白名单用户（这些用户在市场中自动享受本规则价格）"))}</div>` +
            `  <div class="cmp-wl-chips">${wlChipsHtml}</div>` +
            `  <div class="cmp-user-search-wrap">` +
            `    <input type="text" class="cmp-input" id="cmpWlSearchInput" style="flex:1" value="${escHtml(state.userSearch.query)}" placeholder="${escHtml(T("输入对方昵称或 UID 搜索并添加…"))}" />` +
            `    <button type="button" class="cmp-btn sm" id="cmpWlDirectAdd">${escHtml(T("按 UID 添加"))}</button>` +
            `    <div class="cmp-user-dropdown" id="cmpWlDropdown" ${state.userSearch.open && state.userSearch.results.length ? "" : "hidden"}></div>` +
            `  </div>` +
            (favImportHtml
              ? `<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-top:8px"><span class="cmp-muted" style="font-size:11px">${escHtml(T("从收藏快捷添加："))}</span>${favImportHtml}</div>`
              : "") +
            `</div>`
          : `<div class="cmp-muted" style="font-size:12px">${escHtml(
              pc.defaultPublic
                ? T("公开接单模式下，所有登录用户都可按此规则查看与租用（对外仅展示您的昵称与 UID，不暴露本机设备名）；若需给特定好友免费或折扣，请点击左侧「+ 新建规则」。")
                : T("当前为私密模式：仅您本账号的其他设备，以及左侧「自定义规则」白名单中的好友可见并租用本机算力。点击左侧「+ 新建规则」即可添加好友白名单。"),
            )}</div>`) +
        `</div>` +
        `<div>` +
        `  <div class="cmp-section-hd">` +
        `    <span class="cmp-section-title">🧩 ${escHtml(T("本机模型插件与服务定价"))}</span>` +
        `    <span class="cmp-muted" style="font-size:11.5px">${escHtml(T("自动识别已安装本地模型；按 1 小时 = 250 鲸圆币标准参考预设（精确至 2 位小数）"))}</span>` +
        `  </div>` +
        `  <div class="cmp-svc-list">${servicesHtml}</div>` +
        `</div>` +
        `<div class="cmp-card">` +
        `  <div class="cmp-section-hd" style="margin-bottom:8px">` +
        `    <span class="cmp-section-title">🔐 ${escHtml(T("自定义 ComfyUI 工作流安全策略"))}</span>` +
        `    <span class="cmp-pill cyan">L0–L3</span>` +
        `  </div>` +
        `  <div style="display:flex;flex-direction:column;gap:8px;font-size:12px">` +
        `    <label style="display:flex;align-items:center;gap:8px;cursor:pointer">` +
        `      <input type="checkbox" id="cmpPolicyL1" ${policy.allowL1SafeOp !== false ? "checked" : ""} />` +
        `      <span>${escHtml(T("允许 L1 安全算子图（免审核静态白名单校验，默认开）"))}</span>` +
        `    </label>` +
        `    <label style="display:flex;align-items:center;gap:8px;cursor:pointer">` +
        `      <input type="checkbox" id="cmpPolicyL2" ${policy.allowL2Signed !== false ? "checked" : ""} />` +
        `      <span>${escHtml(T("允许 L2 官方签名工作流（Ed25519 验签，默认开）"))}</span>` +
        `    </label>` +
        `    <label style="display:flex;align-items:center;gap:8px;cursor:pointer">` +
        `      <input type="checkbox" id="cmpPolicyL3" ${policy.allowL3Private === true ? "checked" : ""} />` +
        `      <span>${escHtml(T("仅私密算力桥允许 L3 任意自定义节点（默认关）"))}</span>` +
        `    </label>` +
        `  </div>` +
        `</div>` +
        `<div class="cmp-privacy-banner">` +
        `  <span class="ico">🛡️</span>` +
        `  <div>` +
        `    <strong>${escHtml(T("四级安全校验与沙箱隔离"))}：</strong>` +
        `    ${escHtml(T("接单任务全部运行在独立阅后即焚沙盒中，强制 L1 安全算子检验 / L2 官方签名验证 / L3 私密桥授信，自动拦截越权路径、危险节点与超预算图，任务完成后自动粉碎临时输入与输出文件。"))}` +
        `  </div>` +
        `</div>`;

    body.innerHTML =
      `<div class="cmp-distribute-layout">` +
      `  <aside class="cmp-dist-sidebar">` +
      `    <div class="cmp-card-soft cmp-vram-box">` +
      `      <div class="cmp-section-hd" style="margin-bottom:2px">` +
      `        <span class="cmp-section-title">⚡ ${escHtml(T("本机显卡与状态"))}</span>` +
      `        <span class="cmp-pill ${running && prov.draining && prov.stopAfterCurrent ? "warn" : running ? "ok" : ""}">${escHtml(running && prov.draining && prov.stopAfterCurrent ? T("优雅停止中") : running ? T("分发中") : T("已停止"))}</span>` +
      `      </div>` +
      `      <div class="cmp-vram-gpu" title="${escHtml(gpu ? gpu.name : T("未检测到 NVIDIA GPU"))}">${escHtml(gpu ? gpu.name : T("未检测到 NVIDIA GPU"))}</div>` +
      `      <div class="cmp-vram-bar"><div class="cmp-vram-fill" style="width:${freePct}%"></div></div>` +
      `      <div class="cmp-vram-meta"><span>${escHtml(T("可用显存"))} ${freeGb.toFixed(1)} GB</span><span>${escHtml(T("总计"))} ${totalGb.toFixed(1)} GB</span></div>` +
      (() => {
        const gp = state.gpuProcs;
        const rows = gp.processes || [];
        const totalShowMb = totalGb > 0 ? totalGb * 1024 : Math.max(1, gp.totalUsedMb || 1);
        const listHtml = gp.loading
          ? `<div class="cmp-muted" style="font-size:11px;padding:6px 2px">${escHtml(T("正在查询显存占用进程…"))}</div>`
          : gp.error
            ? `<div style="font-size:11px;color:var(--red);padding:4px 2px">${escHtml(gp.error)}</div>`
            : !rows.length
              ? `<div class="cmp-muted" style="font-size:11px;padding:4px 2px">${escHtml(T("未检测到显著显存占用进程（<1 MiB）"))}</div>`
              : rows
                  .map((p) => {
                    const pct = Math.max(1, Math.min(100, Math.round((Number(p.usedMb) / totalShowMb) * 100)));
                    return (
                      `<div class="cmp-vram-proc-row">` +
                      `  <div class="cmp-vram-proc-name" title="${escHtml(p.name)} (PID ${escHtml(p.pid)})">${escHtml(p.name)}<span class="cmp-vram-proc-pid">#${escHtml(p.pid)}</span></div>` +
                      `  <div class="cmp-vram-proc-mem">${Number(p.usedMb).toFixed(0)} MiB (${Number(p.usedGb).toFixed(2)}G)</div>` +
                      `  <div class="cmp-vram-proc-mini"><i style="width:${pct}%"></i></div>` +
                      `</div>`
                    );
                  })
                  .join("");
        return (
          `<div class="cmp-vram-proc-bar">` +
          `  <button type="button" class="cmp-btn sm ghost" id="cmpToggleGpuProcs" style="flex:1;justify-content:space-between">` +
          `    <span>${gp.open ? "▾" : "▸"} ${escHtml(T("显存占用进程（只读）"))}</span>` +
          (rows.length ? `<span class="cmp-pill">${rows.length}</span>` : "") +
          `  </button>` +
          (gp.open
            ? `<button type="button" class="cmp-btn sm ghost" id="cmpRefreshGpuProcs" title="${escHtml(T("刷新显存占用进程"))}">↻</button>`
            : "") +
          `</div>` +
          (gp.open
            ? `<div class="cmp-vram-procs-panel">` +
              `  <div class="cmp-vram-procs-head">` +
              `    <span>${escHtml(T("进程 / PID"))}</span>` +
              `    <span>${escHtml(T("专用显存"))} (${(gp.totalUsedMb / 1024).toFixed(2)} GB)</span>` +
              `  </div>` +
              `  <div class="cmp-vram-procs-list">${listHtml}</div>` +
              `</div>`
            : "")
        );
      })() +
      `      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:6px">` +
      `        <label style="font-size:11.5px;color:var(--muted)" title="${escHtml(T("推理忙碌时允许云端轻排队上限；仅保留极小信令占位，不提前传文件、不占本机资源"))}">${escHtml(T("繁忙时排队上限"))}</label>` +
      `        <select class="cmp-select" id="cmpMaxQueue" style="padding:4px 8px;font-size:11.5px">` +
      `          <option value="0"${maxQueueVal === 0 ? " selected" : ""}>${escHtml(T("不接受排队 (0)"))}</option>` +
      `          <option value="1"${maxQueueVal === 1 ? " selected" : ""}>${escHtml(T("最多 1 单"))}</option>` +
      `          <option value="3"${maxQueueVal === 3 ? " selected" : ""}>${escHtml(T("最多 3 单 (推荐)"))}</option>` +
      `          <option value="5"${maxQueueVal === 5 ? " selected" : ""}>${escHtml(T("最多 5 单"))}</option>` +
      `        </select>` +
      `      </div>` +
      `      <div style="margin-top:6px">` +
      (running && prov.draining && prov.stopAfterCurrent
        ? `        <div style="display:flex;flex-direction:column;gap:6px">` +
          `          <div class="cmp-pill warn" style="justify-content:center">⏳ ${escHtml(T("优雅停止中 · 已拒接新单，当前任务结束后自动关闭"))}</div>` +
          `          <button type="button" class="cmp-btn primary" id="cmpResumeProvider" style="width:100%">${escHtml(T("恢复继续接单"))}</button>` +
          `          <button type="button" class="cmp-btn danger sm" id="cmpToggleProvider" style="width:100%">${escHtml(T("立即强制停止（计入 1 次失败）"))}</button>` +
          `        </div>`
        : running && (prov.activeJob || prov.cleaningUp)
          ? `        <div style="display:flex;flex-direction:column;gap:6px">` +
            `          <button type="button" class="cmp-btn warn" id="cmpGracefulStopProvider" style="width:100%" title="${escHtml(T("拒接新单，等当前分发任务结束后自动关闭（不计失败）"))}">⏳ ${escHtml(T("优雅停止（当前任务结束后关闭）"))}</button>` +
            `          <button type="button" class="cmp-btn danger sm" id="cmpToggleProvider" style="width:100%">${escHtml(T("停止对外分发"))}</button>` +
            `        </div>`
          : `        <button type="button" class="cmp-btn ${running ? "danger" : "primary"}" id="cmpToggleProvider" style="width:100%">` +
            `          ${escHtml(running ? T("停止对外分发") : T("开启算力分发"))}` +
            `        </button>`) +
      `      </div>` +
      (running && prov.activeJob
        ? `<div class="cmp-card-soft" style="margin-top:8px;padding:8px 10px;border-color:color-mix(in srgb,var(--cyan) 42%,var(--bd));display:flex;flex-direction:column;gap:6px">` +
          `  <div style="display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:11.5px">` +
          `    <strong style="color:var(--cyan)">⚡ ${escHtml((MODEL_META[prov.activeJob.modelId] && MODEL_META[prov.activeJob.modelId].shortName) || prov.activeJob.modelId)}</strong>` +
          `    <span class="cmp-muted">${Math.max(4, Math.min(100, Number(prov.activeJob.pct) || 5))}%</span>` +
          `  </div>` +
          `  <div class="cmp-muted" style="font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escHtml(T("调用方"))}: ${escHtml(prov.activeJob.reqNickname || prov.activeJob.reqUserId || T("远端用户"))}</div>` +
          `  <button type="button" class="cmp-btn danger sm" id="cmpCancelActiveJob" style="width:100%">${escHtml(T("主动取消当前任务"))}</button>` +
          `</div>`
        : "") +
      `    </div>` +
      `    <div style="display:flex;flex-direction:column;gap:8px;flex:1">` +
      `      <div class="cmp-section-hd" style="margin-bottom:0">` +
      `        <span class="cmp-section-title">📋 ${escHtml(T("费用规则"))}</span>` +
      `        <button type="button" class="cmp-btn sm" id="cmpAddRule">+ ${escHtml(T("新建规则"))}</button>` +
      `      </div>` +
      `      <div class="cmp-muted" style="font-size:11px">${escHtml(T("可为好友、团队创建专属定价规则；同一用户命中多条规则时自动取最低价。"))}</div>` +
      `      <div class="cmp-rule-list">${rulesHtml}</div>` +
      `    </div>` +
      `    <div class="cmp-sidebar-sep"></div>` +
      `    <div class="cmp-rule-item${showDistHistory ? " active" : ""}" id="cmpDistHistoryNav">` +
      `      <div style="min-width:0;flex:1">` +
      `        <div class="cmp-rule-name">🕘 ${escHtml(T("提供历史"))}</div>` +
      `        <div class="cmp-rule-sub">${escHtml(T("查看向他人提供算力的记录"))}</div>` +
      `      </div>` +
      `      <span class="cmp-pill ${provideCount > 0 ? "cyan" : ""}">${provideCount}</span>` +
      `    </div>` +
      `  </aside>` +
      `  <section class="cmp-dist-main">${distMainHtml}</section>` +
      `</div>`;

    /* 事件绑定 */
    const maxQSel = body.querySelector("#cmpMaxQueue");
    if (maxQSel) {
      maxQSel.onchange = () => {
        pc.maxQueue = Math.max(0, Math.min(5, Math.round(numVal(maxQSel.value, 3))));
        scheduleSaveConfig();
      };
    }

    const gpuProcsBtn = body.querySelector("#cmpToggleGpuProcs");
    if (gpuProcsBtn) {
      gpuProcsBtn.onclick = () => {
        state.gpuProcs.open = !state.gpuProcs.open;
        if (state.gpuProcs.open) {
          refreshGpuProcesses({ render: true });
        } else {
          renderBody();
        }
      };
    }
    const gpuProcsRefBtn = body.querySelector("#cmpRefreshGpuProcs");
    if (gpuProcsRefBtn) {
      gpuProcsRefBtn.onclick = () => refreshGpuProcesses({ render: true });
    }

    const toggleProvBtn = body.querySelector("#cmpToggleProvider");
    if (toggleProvBtn) {
      toggleProvBtn.onclick = async () => {
        toggleProvBtn.disabled = true;
        try {
          if (running) {
            await confirmAndProviderStop();
          } else {
            await saveConfigNow({
              pricingConfig: ensurePricingConfig(),
              rentConfig: ensureRentConfig(),
            });
            const r = await window.api.computeProviderStart();
            if (r && !r.ok && typeof toast === "function") {
              toast(r.message || r.error || T("启动算力分发失败"), "err");
            }
          }
          await refreshConfig();
          paintHeader();
          renderBody();
        } finally {
          toggleProvBtn.disabled = false;
        }
      };
    }

    const gracefulStopBtn = body.querySelector("#cmpGracefulStopProvider");
    if (gracefulStopBtn) {
      gracefulStopBtn.onclick = async () => {
        gracefulStopBtn.disabled = true;
        try {
          await gracefulStopProvider();
        } finally {
          gracefulStopBtn.disabled = false;
        }
      };
    }

    const resumeProvBtn = body.querySelector("#cmpResumeProvider");
    if (resumeProvBtn) {
      resumeProvBtn.onclick = async () => {
        resumeProvBtn.disabled = true;
        try {
          await window.api.computeProviderStart();
          await refreshConfig();
          paintHeader();
          renderBody();
        } finally {
          resumeProvBtn.disabled = false;
        }
      };
    }

    const cancelActiveBtn = body.querySelector("#cmpCancelActiveJob");
    if (cancelActiveBtn && prov.activeJob) {
      cancelActiveBtn.onclick = async () => {
        cancelActiveBtn.disabled = true;
        try {
          await confirmAndProviderCancelJob(prov.activeJob);
        } finally {
          cancelActiveBtn.disabled = false;
        }
      };
    }

    const addRuleBtn = body.querySelector("#cmpAddRule");
    if (addRuleBtn) {
      addRuleBtn.onclick = () => {
        const services = {};
        for (const s of catalogList()) {
          const addons = {};
          for (const a of s.addons || []) addons[a.key] = 0;
          services[s.modelId] = { enabled: true, baseCoins: 0, addons };
        }
        const id = "rule_" + Date.now().toString(36);
        const idx = pc.rules.length;
        pc.rules.push({
          id,
          name: idx === 1 ? T("好友免费规则") : `${T("专属规则")} ${idx}`,
          isDefault: false,
          whitelistUids: [],
          services,
        });
        state.selectedRuleId = id;
        state.distributeView = "rules";
        scheduleSaveConfig();
        renderBody();
      };
    }

    const distHistNav = body.querySelector("#cmpDistHistoryNav");
    if (distHistNav) {
      distHistNav.onclick = async () => {
        state.distributeView = "history";
        await refreshHistory();
        renderBody({ resetScroll: true });
      };
    }

    body.querySelectorAll("[data-rule-id]").forEach((el) => {
      el.onclick = (ev) => {
        if (ev.target && ev.target.closest("[data-del-rule]")) return;
        state.distributeView = "rules";
        state.selectedRuleId = el.getAttribute("data-rule-id");
        state.userSearch = { query: "", results: [], open: false };
        renderBody();
      };
    });

    if (showDistHistory) {
      bindHistoryEvents(body, "provide");
    }

    body.querySelectorAll("[data-del-rule]").forEach((btn) => {
      btn.onclick = (ev) => {
        ev.stopPropagation();
        const id = btn.getAttribute("data-del-rule");
        pc.rules = pc.rules.filter((r) => r.id !== id || r.isDefault);
        if (state.selectedRuleId === id) state.selectedRuleId = pc.rules[0].id;
        scheduleSaveConfig();
        renderBody();
      };
    });

    const ruleNameInput = body.querySelector("#cmpRuleNameInput");
    if (ruleNameInput) {
      ruleNameInput.oninput = () => {
        rule.name = ruleNameInput.value;
        scheduleSaveConfig();
        const sideItem = body.querySelector(`.cmp-rule-item[data-rule-id="${CSS.escape(rule.id)}"] .cmp-rule-name`);
        if (sideItem) sideItem.textContent = "🏷️ " + (rule.name || T("未命名规则"));
      };
    }

    const defPubEl = body.querySelector("#cmpDefaultPublic");
    if (defPubEl) {
      defPubEl.onchange = () => {
        pc.defaultPublic = !!defPubEl.checked;
        scheduleSaveConfig();
        renderBody();
      };
    }

    const bindPolicyChk = (id, key) => {
      const el = body.querySelector("#" + id);
      if (!el) return;
      el.onchange = () => {
        if (!state.config) state.config = {};
        const nextPolicy = Object.assign(
          { allowL1SafeOp: true, allowL2Signed: true, allowL3Private: false },
          state.config.customWorkflowPolicy || {},
          { [key]: !!el.checked },
        );
        state.config.customWorkflowPolicy = nextPolicy;
        saveConfigNow({ customWorkflowPolicy: nextPolicy });
      };
    };
    bindPolicyChk("cmpPolicyL1", "allowL1SafeOp");
    bindPolicyChk("cmpPolicyL2", "allowL2Signed");
    bindPolicyChk("cmpPolicyL3", "allowL3Private");

    const presetFreeBtn = body.querySelector("#cmpPresetFree");
    if (presetFreeBtn) {
      presetFreeBtn.onclick = () => {
        for (const s of catalogList()) {
          if (!rule.services[s.modelId]) rule.services[s.modelId] = { enabled: true, baseCoins: 0, addons: {} };
          rule.services[s.modelId].baseCoins = 0;
          for (const a of s.addons || []) rule.services[s.modelId].addons[a.key] = 0;
        }
        scheduleSaveConfig();
        renderBody();
      };
    }

    const presetDefBtn = body.querySelector("#cmpPresetDefault");
    if (presetDefBtn) {
      presetDefBtn.onclick = () => {
        for (const s of catalogList()) {
          if (!rule.services[s.modelId]) rule.services[s.modelId] = { enabled: true, baseCoins: s.defaultBaseCoins, addons: {} };
          rule.services[s.modelId].baseCoins = s.defaultBaseCoins;
          for (const a of s.addons || []) {
            rule.services[s.modelId].addons[a.key] = a.defaultCoins != null ? a.defaultCoins : 0;
          }
        }
        scheduleSaveConfig();
        renderBody();
      };
    }

    const addUidToRule = (uid) => {
      const clean = String(uid || "").trim();
      if (!clean) return;
      if (!Array.isArray(rule.whitelistUids)) rule.whitelistUids = [];
      if (!rule.whitelistUids.includes(clean)) {
        rule.whitelistUids.push(clean);
        scheduleSaveConfig();
      }
      state.userSearch = { query: "", results: [], open: false };
      renderBody();
    };

    body.querySelectorAll("[data-rm-wl]").forEach((btn) => {
      btn.onclick = () => {
        const uid = btn.getAttribute("data-rm-wl");
        rule.whitelistUids = (rule.whitelistUids || []).filter((x) => x !== uid);
        scheduleSaveConfig();
        renderBody();
      };
    });

    body.querySelectorAll("[data-quick-wl]").forEach((btn) => {
      btn.onclick = () => addUidToRule(btn.getAttribute("data-quick-wl"));
    });

    const wlInput = body.querySelector("#cmpWlSearchInput");
    const wlDrop = body.querySelector("#cmpWlDropdown");
    const paintDropdown = () => {
      if (!wlDrop) return;
      const list = state.userSearch.results || [];
      if (!state.userSearch.open || !list.length) {
        wlDrop.hidden = true;
        return;
      }
      wlDrop.hidden = false;
      wlDrop.innerHTML = list
        .map(
          (u) =>
            `<div class="cmp-user-opt" data-pick-uid="${escHtml(u.id)}">` +
            `  <span><strong>${escHtml(u.nickname || u.username || u.id)}</strong></span>` +
            `  <span class="cmp-uid-chip">${escHtml(u.id)}</span>` +
            `</div>`,
        )
        .join("");
      wlDrop.querySelectorAll("[data-pick-uid]").forEach((opt) => {
        opt.onclick = () => addUidToRule(opt.getAttribute("data-pick-uid"));
      });
    };
    if (wlInput) {
      wlInput.oninput = () => {
        const q = wlInput.value.trim();
        state.userSearch.query = wlInput.value;
        if (searchTimer) clearTimeout(searchTimer);
        if (!q || !window.api || !window.api.computeSearchUsers) {
          state.userSearch.results = [];
          state.userSearch.open = false;
          paintDropdown();
          return;
        }
        searchTimer = setTimeout(async () => {
          try {
            const r = await window.api.computeSearchUsers(q);
            state.userSearch.results = r && r.ok && Array.isArray(r.users) ? r.users : [];
            state.userSearch.open = state.userSearch.results.length > 0;
            paintDropdown();
          } catch {}
        }, 260);
      };
      wlInput.onkeydown = (ev) => {
        if (ev.key === "Enter" && wlInput.value.trim()) {
          ev.preventDefault();
          const first = state.userSearch.results[0];
          addUidToRule(first ? first.id : wlInput.value.trim());
        }
      };
    }
    const directAddBtn = body.querySelector("#cmpWlDirectAdd");
    if (directAddBtn && wlInput) {
      directAddBtn.onclick = () => {
        if (wlInput.value.trim()) addUidToRule(wlInput.value.trim());
      };
    }

    const refreshAddonSubLive = (mid) => {
      const spec = specOf(mid);
      const rSvc = (rule.services && rule.services[mid]) || {};
      const baseCoins = numVal(rSvc.baseCoins, spec.defaultBaseCoins);
      const addonsMap = rSvc.addons || {};
      for (const a of spec.addons || []) {
        const subEl = body.querySelector(`[data-addon-sub="${mid}:${a.key}"]`);
        if (subEl) subEl.textContent = formatAddonSubText(spec, a, numVal(addonsMap[a.key], 0), baseCoins);
      }
    };

    body.querySelectorAll("[data-base-model]").forEach((inp) => {
      inp.oninput = () => {
        const mid = inp.getAttribute("data-base-model");
        if (!rule.services[mid]) rule.services[mid] = { enabled: true, baseCoins: 0, addons: {} };
        rule.services[mid].baseCoins = Math.round(Math.max(0, Math.min(10000, numVal(inp.value, 0))) * 100) / 100;
        refreshAddonSubLive(mid);
        scheduleSaveConfig();
      };
    });

    body.querySelectorAll("[data-enable-model]").forEach((chk) => {
      chk.onchange = () => {
        const mid = chk.getAttribute("data-enable-model");
        if (!rule.services[mid]) rule.services[mid] = { enabled: true, baseCoins: 0, addons: {} };
        rule.services[mid].enabled = !!chk.checked;
        scheduleSaveConfig();
      };
    });

    body.querySelectorAll("[data-toggle-addons]").forEach((btn) => {
      btn.onclick = () => {
        const mid = btn.getAttribute("data-toggle-addons");
        if (state.expandedAddons.has(mid)) state.expandedAddons.delete(mid);
        else state.expandedAddons.add(mid);
        renderBody();
      };
    });

    body.querySelectorAll("[data-addon-model]").forEach((inp) => {
      inp.oninput = () => {
        const mid = inp.getAttribute("data-addon-model");
        const aid = inp.getAttribute("data-addon-id");
        const mode = inp.getAttribute("data-addon-mode") || "per_job";
        const maxVal = mode === "pct_base" ? 1000 : 10000;
        if (!rule.services[mid]) rule.services[mid] = { enabled: true, baseCoins: 0, addons: {} };
        if (!rule.services[mid].addons) rule.services[mid].addons = {};
        rule.services[mid].addons[aid] = Math.round(Math.max(0, Math.min(maxVal, numVal(inp.value, 0))) * 100) / 100;
        refreshAddonSubLive(mid);
        scheduleSaveConfig();
      };
    });

    const h3Allow1080El = body.querySelector("#cmpH3Allow1080p");
    if (h3Allow1080El) {
      h3Allow1080El.onchange = () => {
        const hc = ensureH3Capabilities();
        hc.allow1080p = !!h3Allow1080El.checked;
        scheduleSaveConfig({ h3Capabilities: hc });
        renderBody();
      };
    }
    const h3WfFilterEl = body.querySelector("#cmpH3WfFilter");
    if (h3WfFilterEl) {
      h3WfFilterEl.onchange = () => {
        state.h3WorkflowFilterId = String(h3WfFilterEl.value || "__all__");
        renderBody();
      };
    }
    body.querySelectorAll("[data-h3-wf-allow]").forEach((chk) => {
      chk.onchange = () => {
        const wfid = chk.getAttribute("data-h3-wf-allow");
        if (!wfid) return;
        const hc = ensureH3Capabilities();
        hc.allowedWorkflows[wfid] = !!chk.checked;
        scheduleSaveConfig({ h3Capabilities: hc });
        renderBody();
      };
    });
    body.querySelectorAll("[data-h3-wf-1080]").forEach((chk) => {
      chk.onchange = () => {
        const wfid = chk.getAttribute("data-h3-wf-1080");
        if (!wfid) return;
        const hc = ensureH3Capabilities();
        hc.allow1080pWorkflows[wfid] = !!chk.checked;
        scheduleSaveConfig({ h3Capabilities: hc });
      };
    });
    body.querySelectorAll("[data-h3-wf-pull]").forEach((btn) => {
      btn.onclick = async () => {
        const wfid = btn.getAttribute("data-h3-wf-pull");
        if (!wfid || !window.api || typeof window.api.h3WorkflowEnsureModels !== "function") return;
        btn.disabled = true;
        const origText = btn.textContent;
        btn.textContent = T("拉取中…");
        if (typeof toast === "function") {
          toast(T("已在后台开启断点续传拉取…"), "info");
        }
        try {
          const dr = await window.api.h3WorkflowEnsureModels(wfid);
          if (dr && dr.ok) {
            if (typeof toast === "function") toast(T("工作流权重已补齐"), "ok");
            await refreshConfig();
          } else {
            const msg =
              dr && (dr.paused || dr.error === "cancelled")
                ? T("已暂停拉取，断点进度已保留")
                : T("补齐权重失败：") + String((dr && (dr.message || dr.error)) || "");
            if (typeof toast === "function") toast(msg, dr && dr.paused ? "info" : "err");
          }
        } catch (e) {
          if (typeof toast === "function") {
            toast(T("补齐权重失败：") + String((e && e.message) || e), "err");
          }
        } finally {
          btn.disabled = false;
          btn.textContent = origText;
        }
      };
    });
  }

  /* ═══════════════════════════════════════════════════════════════════════════
   * TAB 2：租用（预算上限 + 自动/手动模式 + 防误触阈值 + 画布一键云开关）
   * ═══════════════════════════════════════════════════════════════════════════ */
  function countCanvasCloudNodes() {
    const nodes = (window.S && window.S.wf && Array.isArray(window.S.wf.nodes) ? window.S.wf.nodes : []).filter(
      (n) => n && CLOUD_NODE_KINDS.has(n.kind),
    );
    const onCount = nodes.filter((n) => !!n.useCloudCompute).length;
    return { total: nodes.length, onCount, nodes };
  }

  function renderRentTab(body) {
    const rc = ensureRentConfig();
    const isManual = rc.mode === "manual";
    const thresh = numVal(rc.confirmThresholdCoins, 20);
    const canvasStat = countCanvasCloudNodes();
    const minPrices = state.market.minPrices || {};

    const budgetCardsHtml = catalogList()
      .map((spec) => {
        const meta = MODEL_META[spec.modelId] || { icon: "⚡", tone: "image" };
        const rawCap = rc.maxUnitCoins[spec.modelId];
        const valStr = rawCap == null || rawCap === "" ? "" : String(rawCap);
        const mp = minPrices[spec.modelId] || {};
        const floorText =
          mp.minCoins != null
            ? `${T("当前市场最低")}: ${coinBadgeHtml(mp.minCoins)} / ${escHtml(spec.unitLabel)} (${mp.idleCount || 0} ${T("空闲")})`
            : mp.onlineCount > 0
              ? `${mp.onlineCount} ${T("个在线节点（含自有设备）")}`
              : T("当前暂无公开在线节点");
        return (
          `<div class="cmp-budget-card">` +
          `  <div style="display:flex;align-items:center;justify-content:space-between;gap:10px">` +
          `    <div style="display:flex;align-items:center;gap:10px">` +
          `      <span class="cmp-svc-badge ${meta.tone}">${meta.icon}</span>` +
          `      <div>` +
          `        <div style="font-weight:600;font-size:13.5px">${escHtml(spec.label || spec.shortLabel || spec.modelId)}</div>` +
          `        <div class="cmp-muted" style="font-size:11px">${floorText}</div>` +
          `      </div>` +
          `    </div>` +
          `    <div class="cmp-price-field" title="${escHtml(T("留空 = 不限上限，填 0 = 仅限免费节点"))}">` +
          `      ${coinIconHtml("sm")}` +
          `      <input type="number" min="0" max="10000" step="0.01" placeholder="${escHtml(T("不限"))}" value="${escHtml(valStr)}" data-cap-model="${escHtml(spec.modelId)}" />` +
          `      <span class="cmp-price-unit">/ ${escHtml(spec.unitLabel)}</span>` +
          `    </div>` +
          `  </div>` +
          `</div>`
        );
      })
      .join("");

    const showRentHistory = state.rentView === "history";
    const rentCount = (state.history.rent || []).length;

    const rentPolicyMainHtml =
      `<div>` +
      `  <div class="cmp-section-hd"><span class="cmp-section-title">🧭 ${escHtml(T("调度模式（节点点亮「云」按钮后的执行方式）"))}</span></div>` +
      `  <div class="cmp-mode-grid">` +
      `    <div class="cmp-mode-card${!isManual ? " active" : ""}" data-select-mode="auto">` +
      `      <div class="cmp-mode-title">` +
      `        <span>⚡ ${escHtml(T("自动筛选最优节点"))} <span class="cmp-pill cyan">${escHtml(T("推荐"))}</span></span>` +
      `        <span class="cmp-mode-radio"></span>` +
      `      </div>` +
      `      <div class="cmp-muted">${escHtml(T("自动从市场筛选符合您单价上限的在线节点，按「本账号设备 → 收藏分发者 → 综合最优/最低价」秒级派单，适合工作流批量无人值守运行。"))}</div>` +
      `    </div>` +
      `    <div class="cmp-mode-card${isManual ? " active" : ""}" data-select-mode="manual">` +
      `      <div class="cmp-mode-title">` +
      `        <span>🎛️ ${escHtml(T("每次执行手动挑选节点"))}</span>` +
      `        <span class="cmp-mode-radio"></span>` +
      `      </div>` +
      `      <div class="cmp-muted">${escHtml(T("节点每次执行前弹出可用节点清单与本次实算总价（含附加参数明细），由您亲自选定分发者后再发包，掌控感最强。"))}</div>` +
      `    </div>` +
      `  </div>` +
      `</div>` +
      `<div class="cmp-card">` +
      `  <div class="cmp-section-hd"><span class="cmp-section-title">🎯 ${escHtml(T("匹配偏好与安全阈值"))}</span></div>` +
      `  <div class="cmp-policy-row">` +
      `    <div>` +
      `      <div style="font-size:13px;font-weight:500">${escHtml(T("优先已收藏的分发者"))}</div>` +
      `      <div class="cmp-muted" style="font-size:11.5px">${escHtml(T("在符合预算上限的前提下，优先匹配您「★ 收藏」过的稳定节点"))}</div>` +
      `    </div>` +
      `    <label class="cmp-switch">` +
      `      <input type="checkbox" id="cmpPreferFav" ${rc.preferFavorites !== false ? "checked" : ""} />` +
      `      <span class="cmp-switch-track"></span>` +
      `    </label>` +
      `  </div>` +
      `  <div class="cmp-policy-row">` +
      `    <div>` +
      `      <div style="font-size:13px;font-weight:500">${escHtml(T("自动筛选排序偏好"))}</div>` +
      `      <div class="cmp-muted" style="font-size:11.5px">${escHtml(T("在同优先级候选节点中决定优先选哪一个"))}</div>` +
      `    </div>` +
      `    <select class="cmp-select" id="cmpSortBy">` +
      `      <option value="best"${rc.sortBy !== "cheapest" ? " selected" : ""}>${escHtml(T("综合最优（空闲 + 成功率 + 价格）"))}</option>` +
      `      <option value="cheapest"${rc.sortBy === "cheapest" ? " selected" : ""}>${escHtml(T("价格最低优先"))}</option>` +
      `    </select>` +
      `  </div>` +
      `  <div class="cmp-policy-row">` +
      `    <div>` +
      `      <div style="font-size:13px;font-weight:500">${escHtml(T("自动模式防误触确认门槛"))}</div>` +
      `      <div class="cmp-muted" style="font-size:11.5px">${escHtml(T("单笔任务预估总价达到该阈值时弹窗让您确认（0 = 付费单每次确认，-1 = 关闭确认；免费单永不打扰）"))}</div>` +
      `    </div>` +
      `    <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;justify-content:flex-end">` +
      `      <div class="cmp-quick-pills">` +
      `        <button type="button" class="cmp-qpill${thresh === 0 ? " active" : ""}" data-thresh="0">${escHtml(T("每次确认"))}</button>` +
      `        <button type="button" class="cmp-qpill${thresh === 20 ? " active" : ""}" data-thresh="20">20</button>` +
      `        <button type="button" class="cmp-qpill${thresh === 50 ? " active" : ""}" data-thresh="50">50</button>` +
      `        <button type="button" class="cmp-qpill${thresh < 0 ? " active" : ""}" data-thresh="-1">${escHtml(T("不确认"))}</button>` +
      `      </div>` +
      `      <div class="cmp-price-field">` +
      `        ${coinIconHtml("sm")}` +
      `        <input type="number" min="-1" max="100000" step="1" id="cmpThreshInput" value="${escHtml(thresh)}" />` +
      `      </div>` +
      `    </div>` +
      `  </div>` +
      `  <div class="cmp-policy-row">` +
      `    <div>` +
      `      <div style="font-size:13px;font-weight:500">${escHtml(T("NAT 打洞失败（严苛网络）云端中转策略"))}</div>` +
      `      <div class="cmp-muted" style="font-size:11.5px">${escHtml(T("优先 WebRTC P2P 直连（完全免费）；如校园网 / 对称 NAT 拦截打洞导致必须经云服务器中转密文，按往来总流量 0.5 鲸圆币 / 10 MB 向上取整计费"))}</div>` +
      `    </div>` +
      `    <select class="cmp-select" id="cmpRelayPolicy">` +
      `      <option value="confirm"${(rc.relayPolicy || "confirm") === "confirm" ? " selected" : ""}>${escHtml(T("打洞失败时弹窗提示并确认（推荐）"))}</option>` +
      `      <option value="auto"${rc.relayPolicy === "auto" ? " selected" : ""}>${escHtml(T("自动降级云端中转并计费"))}</option>` +
      `      <option value="deny"${rc.relayPolicy === "deny" ? " selected" : ""}>${escHtml(T("仅允许 P2P 直连（拒绝中转）"))}</option>` +
      `    </select>` +
      `  </div>` +
      `</div>` +
      `<div>` +
      `  <div class="cmp-section-hd">` +
      `    <span class="cmp-section-title">💰 ${escHtml(T("可接受的最高单价上限"))}</span>` +
      `    <span class="cmp-muted" style="font-size:11.5px">${escHtml(T("留空 = 不限上限 · 填 0 = 仅接受免费/好友免费节点"))}</span>` +
      `  </div>` +
      `  <div class="cmp-budget-grid">${budgetCardsHtml}</div>` +
      `</div>` +
      `<div class="cmp-card" style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">` +
      `  <div>` +
      `    <div class="cmp-section-title">☁️ ${escHtml(T("当前画布节点「云」开关快捷操作"))}</div>` +
      `    <div class="cmp-muted" style="margin-top:3px">` +
      `      ${escHtml(T("当前画布共"))} <strong>${canvasStat.total}</strong> ${escHtml(T("个支持云端算力的节点，其中"))} <strong>${canvasStat.onCount}</strong> ${escHtml(T("个已点亮「云」按钮（状态随画布保存）"))}` +
      `    </div>` +
      `  </div>` +
      `  <div style="display:flex;gap:8px">` +
      `    <button type="button" class="cmp-btn primary sm" id="cmpCanvasCloudOn" ${canvasStat.total ? "" : "disabled"}>☁️ ${escHtml(T("全部点亮「云」"))}</button>` +
      `    <button type="button" class="cmp-btn sm" id="cmpCanvasCloudOff" ${canvasStat.onCount ? "" : "disabled"}>${escHtml(T("全部关闭「云」"))}</button>` +
      `  </div>` +
      `</div>`;

    body.innerHTML =
      `<div class="cmp-distribute-layout">` +
      `  <aside class="cmp-dist-sidebar">` +
      `    <div class="cmp-card-soft" style="display:flex;flex-direction:column;gap:6px">` +
      `      <div class="cmp-section-hd" style="margin-bottom:0">` +
      `        <span class="cmp-section-title">☁️ ${escHtml(T("算力租用概览"))}</span>` +
      `        <span class="cmp-pill cyan">${escHtml(isManual ? T("手动") : T("自动"))}</span>` +
      `      </div>` +
      `      <div class="cmp-muted" style="font-size:11.5px">${escHtml(T("当前画布云节点"))}: <strong>${canvasStat.onCount} / ${canvasStat.total}</strong></div>` +
      `    </div>` +
      `    <div class="cmp-rule-list">` +
      `      <div class="cmp-rule-item${!showRentHistory ? " active" : ""}" id="cmpRentPolicyNav">` +
      `        <div style="min-width:0;flex:1">` +
      `          <div class="cmp-rule-name">⚙️ ${escHtml(T("租用策略与预算"))}</div>` +
      `          <div class="cmp-rule-sub">${escHtml(T("调度模式、单价上限与偏好"))}</div>` +
      `        </div>` +
      `      </div>` +
      `      <div class="cmp-rule-item${showRentHistory ? " active" : ""}" id="cmpRentHistoryNav">` +
      `        <div style="min-width:0;flex:1">` +
      `          <div class="cmp-rule-name">🕘 ${escHtml(T("租用历史"))}</div>` +
      `          <div class="cmp-rule-sub">${escHtml(T("查看向他人租用算力的记录"))}</div>` +
      `        </div>` +
      `        <span class="cmp-pill ${rentCount > 0 ? "cyan" : ""}">${rentCount}</span>` +
      `      </div>` +
      `    </div>` +
      `  </aside>` +
      `  <section class="cmp-dist-main">${showRentHistory ? buildHistoryMainHtml("rent", state.history.rent) : rentPolicyMainHtml}</section>` +
      `</div>`;

    const rentPolicyNav = body.querySelector("#cmpRentPolicyNav");
    if (rentPolicyNav) {
      rentPolicyNav.onclick = () => {
        state.rentView = "policy";
        renderBody({ resetScroll: true });
      };
    }
    const rentHistNav = body.querySelector("#cmpRentHistoryNav");
    if (rentHistNav) {
      rentHistNav.onclick = async () => {
        state.rentView = "history";
        await refreshHistory();
        renderBody({ resetScroll: true });
      };
    }
    if (showRentHistory) {
      bindHistoryEvents(body, "rent");
      return;
    }

    body.querySelectorAll("[data-select-mode]").forEach((card) => {
      card.onclick = () => {
        rc.mode = card.getAttribute("data-select-mode") === "manual" ? "manual" : "auto";
        scheduleSaveConfig();
        renderBody();
      };
    });

    const favEl = body.querySelector("#cmpPreferFav");
    if (favEl) {
      favEl.onchange = () => {
        rc.preferFavorites = !!favEl.checked;
        scheduleSaveConfig();
      };
    }

    const sortEl = body.querySelector("#cmpSortBy");
    if (sortEl) {
      sortEl.onchange = () => {
        rc.sortBy = sortEl.value === "cheapest" ? "cheapest" : "best";
        scheduleSaveConfig();
      };
    }

    const relayPolEl = body.querySelector("#cmpRelayPolicy");
    if (relayPolEl) {
      relayPolEl.onchange = () => {
        const v = String(relayPolEl.value || "confirm");
        rc.relayPolicy = v === "auto" || v === "deny" ? v : "confirm";
        scheduleSaveConfig();
      };
    }

    const threshInput = body.querySelector("#cmpThreshInput");
    if (threshInput) {
      threshInput.oninput = () => {
        rc.confirmThresholdCoins = Math.max(-1, Math.round(numVal(threshInput.value, 20)));
        scheduleSaveConfig();
      };
    }

    body.querySelectorAll("[data-thresh]").forEach((btn) => {
      btn.onclick = () => {
        rc.confirmThresholdCoins = Number(btn.getAttribute("data-thresh"));
        scheduleSaveConfig();
        renderBody();
      };
    });

    body.querySelectorAll("[data-cap-model]").forEach((inp) => {
      inp.oninput = () => {
        const mid = inp.getAttribute("data-cap-model");
        const raw = inp.value.trim();
        rc.maxUnitCoins[mid] = raw === "" ? null : Math.round(Math.max(0, Math.min(10000, numVal(raw, 0))) * 100) / 100;
        scheduleSaveConfig();
      };
    });

    const setAllCanvasCloud = (flag) => {
      const stat = countCanvasCloudNodes();
      for (const n of stat.nodes) n.useCloudCompute = !!flag;
      if (typeof window.pushHistory === "function") window.pushHistory();
      if (typeof window.scheduleSave === "function") window.scheduleSave();
      if (typeof window.renderCanvas === "function") window.renderCanvas();
      if (typeof toast === "function") {
        toast(
          flag
            ? `${T("已点亮画布中全部")} ${stat.total} ${T("个节点的「云」按钮")}`
            : `${T("已关闭画布中全部")} ${stat.total} ${T("个节点的「云」按钮")}`,
          "ok",
        );
      }
      renderBody();
    };
    const btnOn = body.querySelector("#cmpCanvasCloudOn");
    if (btnOn) btnOn.onclick = () => setAllCanvasCloud(true);
    const btnOff = body.querySelector("#cmpCanvasCloudOff");
    if (btnOff) btnOff.onclick = () => setAllCanvasCloud(false);
  }

  /* ═══════════════════════════════════════════════════════════════════════════
   * TAB 3：市场（在线分发者大厅，按当前账号算专属最低价 + 昵称/UID + 收藏）
   * ═══════════════════════════════════════════════════════════════════════════ */
  function renderMarketTab(body) {
    const m = state.market;
    const modelPills = [{ modelId: "", label: T("全部模型") }]
      .concat(
        catalogList().map((s) => ({
          modelId: s.modelId,
          label: (MODEL_META[s.modelId] ? MODEL_META[s.modelId].shortName : s.shortLabel || s.label),
        })),
      )
      .map(
        (p) =>
          `<button type="button" class="cmp-fpill${m.filterModel === p.modelId ? " active" : ""}" data-mfilter="${escHtml(p.modelId)}">${escHtml(p.label)}</button>`,
      )
      .join("");

    let cardsHtml = "";
    if (m.loading && !m.loaded) {
      cardsHtml = `<div class="cmp-empty"><div class="cmp-empty-title">${escHtml(T("正在连接算力市场…"))}</div></div>`;
    } else if (m.error) {
      cardsHtml =
        `<div class="cmp-empty">` +
        `  <div class="cmp-empty-title">${escHtml(T("无法加载算力市场"))}</div>` +
        `  <div class="cmp-muted">${escHtml(m.error)}</div>` +
        `  <button type="button" class="cmp-btn sm" id="cmpMarketRetry">${escHtml(T("重试"))}</button>` +
        `</div>`;
    } else if (!m.providers.length) {
      cardsHtml =
        `<div class="cmp-empty">` +
        `  <div class="cmp-empty-title">${escHtml(T("暂无符合条件的在线算力节点"))}</div>` +
        `  <div class="cmp-muted">${escHtml(T("你可以放宽筛选条件，或前往「分发」标签将自己的高显存设备上线共享。"))}</div>` +
        `</div>`;
    } else {
      cardsHtml =
        `<div class="cmp-market-grid">` +
        m.providers
          .map((p) => {
            const nick = p.ownerNickname || p.ownerUsername || p.ownerId;
            const initial = String(nick || "?").slice(0, 1).toUpperCase();
            const gpu = p.gpu || {};
            const st = p.stats || {};
            const statePill = p.isOwnDevice
              ? `<span class="cmp-pill cyan">${escHtml(T("我的设备"))}</span>`
              : p.state === "idle"
                ? `<span class="cmp-pill ok">${escHtml(T("空闲"))}</span>`
                : p.canQueue
                  ? `<span class="cmp-pill warn">${escHtml(T("推理中 · 可排队"))} ${Number(p.queueLength) || 0}/${Number(p.maxQueue) || 0}</span>`
                  : `<span class="cmp-pill err">${escHtml(p.maxQueue > 0 ? `${T("队列已满")} ${Number(p.queueLength) || 0}/${Number(p.maxQueue)}` : T("忙碌"))}</span>`;

            const svcsHtml = (p.services || [])
              .map((sv) => {
                const meta = MODEL_META[sv.modelId] || { icon: "⚡", shortName: sv.shortLabel || sv.label };
                const spec = specOf(sv.modelId);
                const addonCount = Object.values(sv.addons || {}).filter((v) => Number(v) > 0).length;
                const isSpec = !!(sv.isExclusive || sv.isSpecialRule);
                const ruleTag = sv.isOwnDevice
                  ? `<span class="cmp-pill cyan">${escHtml(T("本账号免费"))}</span>`
                  : sv.baseCoins === 0 && isSpec
                    ? `<span class="cmp-pill ok">🎁 ${escHtml(sv.ruleName || T("好友免费"))}</span>`
                    : isSpec
                      ? `<span class="cmp-pill ok">🏷️ ${escHtml(sv.ruleName || T("专属价"))}</span>`
                      : sv.baseCoins === 0
                        ? `<span class="cmp-pill ok">${escHtml(T("公益免费"))}</span>`
                        : "";
                const priceHtml =
                  sv.baseCoins === 0
                    ? `<span class="cmp-price-free">${escHtml(T("免费"))}</span>`
                    : `<span class="cmp-price-strong">${coinBadgeHtml(sv.baseCoins)}<span class="cmp-price-unit">/ ${escHtml(sv.unitLabel || spec.unitLabel)}</span></span>`;
                return (
                  `<div class="cmp-prov-svc-row">` +
                  `  <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">` +
                  `    <span>${meta.icon}</span>` +
                  `    <strong>${escHtml(meta.shortName || sv.shortLabel || sv.label)}</strong>` +
                  `    ${ruleTag}` +
                  (addonCount > 0 ? `<span class="cmp-pill" title="${escHtml(T("启用高级参数时可能有附加费"))}">+${addonCount}${escHtml(T("项附加"))}</span>` : "") +
                  `  </div>` +
                  `  <div>${priceHtml}</div>` +
                  `</div>`
                );
              })
              .join("");

            return (
              `<div class="cmp-provider-card${p.isOwnDevice ? " mine" : ""}">` +
              `  <div class="cmp-prov-hd">` +
              `    <div class="cmp-prov-user">` +
              `      <span class="cmp-avatar">${escHtml(initial)}</span>` +
              `      <div style="min-width:0">` +
              `        <div class="cmp-prov-nick">` +
              `          <span>${escHtml(nick)}</span>` +
              `          <span class="cmp-uid-chip" data-copy-uid="${escHtml(p.ownerId)}" title="${escHtml(T("点击复制 UID"))}">UID: ${escHtml(p.ownerId)}</span>` +
              `        </div>` +
              `      </div>` +
              `    </div>` +
              `    <div style="display:flex;align-items:center;gap:6px">` +
              `      ${statePill}` +
              (!p.isOwnDevice
                ? `<button type="button" class="cmp-star-btn${p.isFavorite ? " on" : ""}" data-fav-uid="${escHtml(p.ownerId)}" title="${escHtml(p.isFavorite ? T("取消收藏") : T("收藏该分发者"))}">${p.isFavorite ? "★" : "☆"} ${escHtml(p.isFavorite ? T("已收藏") : T("收藏"))}</button>`
                : "") +
              `    </div>` +
              `  </div>` +
              `  <div class="cmp-prov-hw">` +
              `    <span>🖥️ ${escHtml(gpu.name || T("GPU 未知"))}</span>` +
              (gpu.totalGb
                ? `<span>· ${escHtml(T("空闲显存"))} <strong>${Number(gpu.freeGb || 0).toFixed(1)}</strong> / ${Number(gpu.totalGb).toFixed(0)} GB</span>`
                : "") +
              `    <span>· ${escHtml(T("成功率"))} ${st.successRate != null ? st.successRate : 100}%</span>` +
              `    <span>· ${escHtml(T("已完成"))} ${st.completedJobs != null ? st.completedJobs : st.completed || 0}</span>` +
              ((Number(st.failed) || 0) > 0
                ? `    <span style="color:#f59e0b" title="${escHtml(T("提供方历史失败与主动取消记录，供参考"))}">· ${escHtml(T("失败"))} ${Number(st.failed)}${(Number(st.providerCancelled) || 0) > 0 ? `（${escHtml(T("含主动取消"))} ${Number(st.providerCancelled)}）` : ""}</span>`
                : "") +
              `  </div>` +
              `  <div class="cmp-prov-svcs">${svcsHtml}</div>` +
              `</div>`
            );
          })
          .join("") +
        `</div>`;
    }

    body.innerHTML =
      `<div class="cmp-market-toolbar">` +
      `  <div class="cmp-filter-pills">${modelPills}</div>` +
      `  <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">` +
      `    <input type="text" class="cmp-input" id="cmpMarketSearch" style="width:190px" value="${escHtml(m.search)}" placeholder="${escHtml(T("搜索昵称 / UID…"))}" />` +
      `    <button type="button" class="cmp-fpill${m.onlyFav ? " active" : ""}" id="cmpOnlyFav">★ ${escHtml(T("仅看收藏"))}</button>` +
      `    <button type="button" class="cmp-fpill${m.onlyFree ? " active" : ""}" id="cmpOnlyFree">🎁 ${escHtml(T("仅看免费"))}</button>` +
      `    <button type="button" class="cmp-fpill${m.onlyIdle ? " active" : ""}" id="cmpOnlyIdle">● ${escHtml(T("仅看空闲"))}</button>` +
      `    <select class="cmp-select" id="cmpMarketSort">` +
      `      <option value="best"${m.sort !== "cheapest" ? " selected" : ""}>${escHtml(T("收藏与综合优先"))}</option>` +
      `      <option value="cheapest"${m.sort === "cheapest" ? " selected" : ""}>${escHtml(T("价格最低优先"))}</option>` +
      `    </select>` +
      `  </div>` +
      `</div>` +
      `<div class="cmp-scroll-pane">` +
      `  <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">` +
      `    <span class="cmp-muted">${escHtml(T("列表中展示的价格已按您的账号实时匹配（命中多条白名单规则时自动取最低价）"))}</span>` +
      `    <span class="cmp-muted">${escHtml(T("在线节点"))}: <strong>${m.providers.length}</strong></span>` +
      `  </div>` +
      `  ${cardsHtml}` +
      `</div>`;

    body.querySelectorAll("[data-mfilter]").forEach((btn) => {
      btn.onclick = () => {
        m.filterModel = btn.getAttribute("data-mfilter") || "";
        refreshMarket();
      };
    });

    const searchInput = body.querySelector("#cmpMarketSearch");
    if (searchInput) {
      searchInput.oninput = () => {
        m.search = searchInput.value;
        if (searchTimer) clearTimeout(searchTimer);
        searchTimer = setTimeout(() => refreshMarket(), 280);
      };
    }

    const bindToggle = (id, key) => {
      const el = body.querySelector(id);
      if (el) {
        el.onclick = () => {
          m[key] = !m[key];
          refreshMarket();
        };
      }
    };
    bindToggle("#cmpOnlyFav", "onlyFav");
    bindToggle("#cmpOnlyFree", "onlyFree");
    bindToggle("#cmpOnlyIdle", "onlyIdle");

    const sortSel = body.querySelector("#cmpMarketSort");
    if (sortSel) {
      sortSel.onchange = () => {
        m.sort = sortSel.value;
        refreshMarket();
      };
    }

    const retryBtn = body.querySelector("#cmpMarketRetry");
    if (retryBtn) retryBtn.onclick = () => refreshMarket();

    body.querySelectorAll("[data-fav-uid]").forEach((btn) => {
      btn.onclick = async () => {
        const uid = btn.getAttribute("data-fav-uid");
        if (!uid || !window.api || !window.api.computeToggleFavorite) return;
        btn.disabled = true;
        try {
          const r = await window.api.computeToggleFavorite(uid);
          if (r && r.ok) {
            m.favorites = Array.isArray(r.favorites) ? r.favorites : m.favorites;
            await refreshMarket();
          }
        } finally {
          btn.disabled = false;
        }
      };
    });

    body.querySelectorAll("[data-copy-uid]").forEach((chip) => {
      chip.onclick = async () => {
        const uid = chip.getAttribute("data-copy-uid") || "";
        if (typeof appClipboardCopy === "function") {
          await appClipboardCopy(uid, `${T("已复制 UID")}: ${uid}`);
        } else if (typeof appClipboardWrite === "function") {
          const r = await appClipboardWrite(uid);
          if (r && r.ok && typeof toast === "function") toast(`${T("已复制 UID")}: ${uid}`, "ok");
        }
      };
    });
  }

  /* ═══════════════════════════════════════════════════════════════════════════
   * 二级持久化弹窗：手动挑选节点 / 自动模式防误触确认 / 超预算兜底
   * ═══════════════════════════════════════════════════════════════════════════ */
  function closePicker(result) {
    if (pickerEl) {
      pickerEl.remove();
      pickerEl = null;
    }
    const fn = pickerResolve;
    pickerResolve = null;
    if (fn) fn(result);
  }

  function formatBreakdownHtml(pricing, billingDetail, spec) {
    const p = pricing || {};
    const units = numVal(p.units != null ? p.units : billingDetail && billingDetail.units, 1);
    const addonItems = Array.isArray(p.addonsBreakdown) ? p.addonsBreakdown : [];
    const baseSub = p.baseSubtotal != null ? p.baseSubtotal : p.totalCoins;
    const rows = [
      `<div class="cmp-breakdown-row">` +
        `  <span class="cmp-muted">${escHtml(T("基础费用"))}（${escHtml(formatNumTrim(units))} ${escHtml(spec.unitLabel)} × ${coinBadgeHtml(p.baseCoins)}）</span>` +
        `  <span>${coinBadgeHtml(baseSub)}</span>` +
        `</div>`,
    ];
    for (const a of addonItems) {
      const pctTag = (a.mode === "pct_base" || Number(a.percent) > 0) ? `（+${escHtml(a.percent)}%）` : "";
      rows.push(
        `<div class="cmp-breakdown-row">` +
          `  <span class="cmp-muted">${escHtml(a.label || a.key)}${pctTag}</span>` +
          `  <span>+${coinBadgeHtml(a.subtotalCoins != null ? a.subtotalCoins : a.unitCoins)}</span>` +
          `</div>`,
      );
    }
    rows.push(
      `<div class="cmp-breakdown-row" style="border-top:1px dashed var(--bd);padding-top:6px;margin-top:3px;font-weight:600">` +
        `  <span>${escHtml(T("本次预计冻结总计"))}</span>` +
        `  <span style="color:${p.totalCoins === 0 ? "var(--green)" : "var(--ink)"}">${p.totalCoins === 0 ? escHtml(T("免费 (0)")) : coinBadgeHtml(p.totalCoins)}</span>` +
        `</div>`,
    );
    return `<div class="cmp-breakdown-box">${rows.join("")}</div>`;
  }

  function openManualPickerModal({ modelId, quote, title, subtitle }) {
    return enqueuePicker(
      () =>
        new Promise((resolve) => {
          if (pickerEl) closePicker(null);
          pickerResolve = resolve;
          const spec = specOf(modelId);
          const candidates = Array.isArray(quote && quote.candidates) ? quote.candidates : [];
          const firstAvail =
            candidates.find((c) => c.state === "idle") ||
            candidates.find((c) => c.canQueue) ||
            candidates[0] ||
            null;
          let selectedKey = firstAvail ? firstAvail.providerKey || firstAvail.deviceId : "";

      const wrap = document.createElement("div");
      wrap.className = "compute-picker-backdrop";
      /* 严格 persistent：不挂背景点击关闭 */
      const render = () => {
        const chosen = candidates.find((c) => (c.providerKey || c.deviceId) === selectedKey) || null;
        const chosenUsable = !!(chosen && (chosen.state === "idle" || chosen.canQueue));
        const chosenWillQueue = !!(chosen && chosen.state !== "idle" && chosen.canQueue);
        const listHtml = candidates.length
          ? candidates
              .map((c) => {
                const k = c.providerKey || c.deviceId;
                const sel = k === selectedKey;
                const usable = c.state === "idle" || !!c.canQueue;
                const nick = c.ownerNickname || c.ownerUsername || c.ownerId;
                const p = c.pricing || { totalCoins: 0 };
                const badges = [];
                if (c.isOwnDevice) badges.push(`<span class="cmp-pill cyan">${escHtml(T("我的设备"))}</span>`);
                if (c.isFavorite) badges.push(`<span class="cmp-pill gold">★ ${escHtml(T("已收藏"))}</span>`);
                if ((p.isExclusive || p.isSpecialRule) && !c.isOwnDevice) {
                  badges.push(`<span class="cmp-pill ok">🎁 ${escHtml(p.ruleName || T("专属价"))}</span>`);
                }
                if (c.state === "idle") {
                  badges.push(`<span class="cmp-pill ok">${escHtml(T("空闲"))}</span>`);
                } else if (c.canQueue) {
                  badges.push(
                    `<span class="cmp-pill warn">${escHtml(T("可排队"))} ${Number(c.queueLength) || 0}/${Number(c.maxQueue) || 0}</span>`,
                  );
                } else {
                  badges.push(`<span class="cmp-pill err">${escHtml(c.maxQueue > 0 ? T("队列已满") : T("忙碌"))}</span>`);
                }
                if (!c.withinCap && !c.isOwnDevice) badges.push(`<span class="cmp-pill err">${escHtml(T("超单价上限"))}</span>`);

                return (
                  `<div class="cmp-pick-item${sel ? " selected" : ""}${!usable ? " disabled" : ""}" data-pick-key="${escHtml(k)}">` +
                  `  <div style="min-width:0;flex:1">` +
                  `    <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">` +
                  `      <strong>${escHtml(nick)}</strong>` +
                  `      <span class="cmp-uid-chip">UID: ${escHtml(c.ownerId)}</span>` +
                  `      ${badges.join("")}` +
                  `    </div>` +
                  `    <div class="cmp-muted" style="font-size:11.5px;margin-top:3px">` +
                  `      🖥️ ${escHtml((c.gpu && c.gpu.name) || "GPU")}` +
                  (c.gpu && c.gpu.totalGb ? ` (${Number(c.gpu.freeGb || 0).toFixed(1)}/${Number(c.gpu.totalGb).toFixed(0)}G)` : "") +
                  `      · ${escHtml(T("成功率"))} ${(c.stats && c.stats.successRate != null ? c.stats.successRate : 100)}%` +
                  (c.stats && Number(c.stats.failed) > 0
                    ? ` · <span style="color:#f59e0b">${escHtml(T("失败"))} ${Number(c.stats.failed)}${Number(c.stats.providerCancelled) > 0 ? `（${escHtml(T("主动取消"))} ${Number(c.stats.providerCancelled)}）` : ""}</span>`
                    : "") +
                  `    </div>` +
                  `  </div>` +
                  `  <div class="cmp-pick-price">` +
                  `    <div class="cmp-pick-total" style="color:${p.totalCoins === 0 ? "var(--green)" : "var(--ink)"}">` +
                  `      ${p.totalCoins === 0 ? escHtml(T("免费")) : coinBadgeHtml(p.totalCoins)}` +
                  `    </div>` +
                  `    <div class="cmp-muted" style="font-size:10.5px">${escHtml(T("单价"))} ${formatCoins(p.effectiveUnitCoins != null ? p.effectiveUnitCoins : p.baseCoins)}/${escHtml(spec.unitLabel)}</div>` +
                  `  </div>` +
                  `</div>`
                );
              })
              .join("")
          : `<div class="cmp-empty"><div class="cmp-empty-title">${escHtml(T("暂无可用的在线算力节点"))}</div></div>`;

        wrap.innerHTML =
          `<div class="compute-picker-modal" role="dialog" aria-modal="true" aria-label="${escHtml(title || T("选择云端算力节点"))}">` +
          `  <div class="compute-picker-hd">` +
          `    <div>` +
          `      <h4>☁️ ${escHtml(title || `${T("选择算力节点")} · ${spec.label || spec.shortLabel}`)}</h4>` +
          (subtitle ? `<div class="cmp-muted" style="font-size:11.5px;margin-top:2px">${escHtml(subtitle)}</div>` : "") +
          `    </div>` +
          `    <button type="button" class="compute-icon-btn" id="cmpPickX">✕</button>` +
          `  </div>` +
          `  <div class="compute-picker-body">` +
          `    <div style="display:flex;flex-direction:column;gap:8px">${listHtml}</div>` +
          (chosen ? formatBreakdownHtml(chosen.pricing, quote.billingDetail, spec) : "") +
          `    <div class="cmp-privacy-banner" style="padding:9px 12px;font-size:11.5px">` +
          `      <span class="ico">🔒</span>` +
          `      <span>${escHtml(T("端到端加密传输（云端零明文截获）；算力提供方需在本地阅后即焚沙盒中解密以完成推理，请勿提交涉密或敏感隐私内容。任务失败自动全额退回。"))}</span>` +
          `    </div>` +
          `  </div>` +
          `  <div class="compute-picker-ft">` +
          `    <span class="cmp-muted" style="font-size:11.5px">${escHtml(T("可用候选"))}: ${candidates.length}</span>` +
          `    <div style="display:flex;gap:8px">` +
          `      <button type="button" class="cmp-btn ghost" id="cmpPickCancel">${escHtml(T("取消"))}</button>` +
          `      <button type="button" class="cmp-btn primary" id="cmpPickConfirm" ${chosenUsable ? "" : "disabled"}>` +
          `        ${escHtml(chosenWillQueue ? T("加入排队并委托") : T("确认委托"))}` +
          `      </button>` +
          `    </div>` +
          `  </div>` +
          `</div>`;

        wrap.querySelector("#cmpPickX").onclick = () => closePicker(null);
        wrap.querySelector("#cmpPickCancel").onclick = () => closePicker(null);
        const btnOk = wrap.querySelector("#cmpPickConfirm");
        if (btnOk) btnOk.onclick = () => closePicker(chosen);
        wrap.querySelectorAll("[data-pick-key]").forEach((el) => {
          el.onclick = () => {
            if (el.classList.contains("disabled")) return;
            selectedKey = el.getAttribute("data-pick-key");
            render();
          };
        });
      };

      render();
          document.body.appendChild(wrap);
          pickerEl = wrap;
        }),
    );
  }

  function getPrivacyAckVer() {
    if (!state.config) return 0;
    return Math.max(Number(state.config.privacyAckVersion) || 0, Number(state.config.privacyAckVer) || 0);
  }

  function markPrivacyAckLocal() {
    if (!state.config) state.config = {};
    state.config.privacyAckVer = PRIVACY_ACK_VERSION;
    state.config.privacyAckVersion = PRIVACY_ACK_VERSION;
  }

  function openAutoConfirmModal({ modelId, candidate, billingDetail, overCap, marketMinCoins, candidatesCount, onlyPrivacyAck }) {
    return enqueuePicker(
      () =>
        new Promise((resolve) => {
          if (!overCap && onlyPrivacyAck && getPrivacyAckVer() >= PRIVACY_ACK_VERSION) {
            resolve({ action: "confirm" });
            return;
          }
          if (!overCap && Date.now() < batchAutoApproveUntil) {
            const cTotal = candidate && candidate.pricing ? Number(candidate.pricing.totalCoins) || 0 : 0;
            if (cTotal <= batchAutoApproveMaxCoins) {
              resolve({ action: "confirm" });
              return;
            }
          }
          if (pickerEl) closePicker(null);
          pickerResolve = resolve;
          const spec = specOf(modelId);
          const wrap = document.createElement("div");
          wrap.className = "compute-picker-backdrop";
          /* 严格 persistent */

      if (overCap) {
        wrap.innerHTML =
          `<div class="compute-picker-modal" role="dialog" aria-modal="true" style="width:min(540px,92vw)">` +
          `  <div class="compute-picker-hd">` +
          `    <h4>⚠️ ${escHtml(T("当前市场节点均高于您设定的单价上限"))}</h4>` +
          `    <button type="button" class="compute-icon-btn" id="cmpConfX">✕</button>` +
          `  </div>` +
          `  <div class="compute-picker-body">` +
          `    <div class="cmp-muted" style="font-size:13px;line-height:1.6">` +
          `      ${escHtml(spec.label || spec.shortLabel)} ${escHtml(T("当前有"))} <strong>${candidatesCount}</strong> ${escHtml(T("个在线节点，但均超出您在「租用」中设置的最高单价。"))}<br/>` +
          (marketMinCoins != null
            ? `${escHtml(T("当前市场最低实算总价"))}：<strong>${coinBadgeHtml(marketMinCoins)}</strong>`
            : "") +
          `    </div>` +
          `  </div>` +
          `  <div class="compute-picker-ft">` +
          `    <button type="button" class="cmp-btn ghost" id="cmpConfCancel">${escHtml(T("取消"))}</button>` +
          `    <div style="display:flex;gap:8px">` +
          `      <button type="button" class="cmp-btn" id="cmpConfManual">${escHtml(T("手动挑选节点"))}</button>` +
          `      <button type="button" class="cmp-btn primary" id="cmpConfLowest">${escHtml(T("临时按最低价委托"))}</button>` +
          `    </div>` +
          `  </div>` +
          `</div>`;
        wrap.querySelector("#cmpConfX").onclick = () => closePicker({ action: "cancel" });
        wrap.querySelector("#cmpConfCancel").onclick = () => closePicker({ action: "cancel" });
        wrap.querySelector("#cmpConfManual").onclick = () => closePicker({ action: "manual" });
        wrap.querySelector("#cmpConfLowest").onclick = () => closePicker({ action: "lowest" });
      } else {
        const nick = candidate.ownerNickname || candidate.ownerUsername || candidate.ownerId;
        const p = candidate.pricing || { totalCoins: 0 };
        const willQueue = candidate.state !== "idle" && candidate.canQueue;
        wrap.innerHTML =
          `<div class="compute-picker-modal" role="dialog" aria-modal="true" style="width:min(560px,92vw)">` +
          `  <div class="compute-picker-hd">` +
          `    <h4>☁️ ${escHtml(T("云端算力委托确认"))} · ${escHtml(spec.label || spec.shortLabel)}</h4>` +
          `    <button type="button" class="compute-icon-btn" id="cmpConfX">✕</button>` +
          `  </div>` +
          `  <div class="compute-picker-body">` +
          `    <div class="cmp-card-soft" style="display:flex;align-items:center;justify-content:space-between;gap:10px">` +
          `      <div>` +
          `        <div style="font-weight:600;font-size:13.5px">${escHtml(nick)} <span class="cmp-uid-chip">UID: ${escHtml(candidate.ownerId)}</span></div>` +
          `        <div class="cmp-muted" style="font-size:11.5px;margin-top:3px">🖥️ ${escHtml((candidate.gpu && candidate.gpu.name) || "GPU")}` +
          (willQueue ? ` · <span style="color:var(--yellow)">${escHtml(T("当前忙碌，将进入轻排队（第"))} ${(Number(candidate.queueLength) || 0) + 1} ${escHtml(T("位）"))}</span>` : "") +
          `</div>` +
          `      </div>` +
          ((p.isExclusive || p.isSpecialRule) ? `<span class="cmp-pill ok">🎁 ${escHtml(p.ruleName || T("专属价"))}</span>` : "") +
          `    </div>` +
          `    ${formatBreakdownHtml(p, billingDetail, spec)}` +
          `    <div class="cmp-privacy-banner" style="padding:9px 12px;font-size:11.5px">` +
          `      <span class="ico">🔒</span>` +
          `      <span>${escHtml(T("全链路端到端加密传输（云端零明文截获）；提供方需在本地阅后即焚沙盒中解密执行，请勿提交涉密或隐私内容。排队期间不提前上传素材，取消或超时自动全额退还。"))}</span>` +
          `    </div>` +
          `  </div>` +
          `  <div class="compute-picker-ft">` +
          `    <button type="button" class="cmp-btn ghost" id="cmpConfManual">${escHtml(T("改为手动挑选"))}</button>` +
          `    <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end">` +
          `      <button type="button" class="cmp-btn ghost" id="cmpConfCancel">${escHtml(T("取消"))}</button>` +
          `      <button type="button" class="cmp-btn" id="cmpConfBatch" title="${escHtml(T("适合一次并行触发多段视频/出图：接下来 30 秒内同预算自动委托不再逐个弹窗"))}">${escHtml(T("确认并30秒免重复弹"))}</button>` +
          `      <button type="button" class="cmp-btn primary" id="cmpConfOk">${escHtml(willQueue ? T("加入排队并委托") : T("确认委托"))}</button>` +
          `    </div>` +
          `  </div>` +
          `</div>`;
        wrap.querySelector("#cmpConfX").onclick = () => closePicker({ action: "cancel" });
        wrap.querySelector("#cmpConfCancel").onclick = () => closePicker({ action: "cancel" });
        wrap.querySelector("#cmpConfManual").onclick = () => closePicker({ action: "manual" });
        wrap.querySelector("#cmpConfOk").onclick = () => {
          if (!overCap && candidate && !candidate.isOwnDevice) markPrivacyAckLocal();
          closePicker({ action: "confirm" });
        };
        wrap.querySelector("#cmpConfBatch").onclick = () => {
          const totalC = Number(p.totalCoins) || 0;
          batchAutoApproveUntil = Date.now() + 30000;
          batchAutoApproveMaxCoins = Math.max(totalC * 1.5, totalC + 10);
          if (!overCap && candidate && !candidate.isOwnDevice) markPrivacyAckLocal();
          closePicker({ action: "confirm" });
        };
      }

      document.body.appendChild(wrap);
      pickerEl = wrap;
        }),
    );
  }

  /* ═══════════════════════════════════════════════════════════════════════════
   * 节点执行总调度入口（被 H3 / Qwen 2.1 / Breeze TTS 2 / YuE2 统一调用）
   * ═══════════════════════════════════════════════════════════════════════════ */
  function resolveTargetFor(node, _modelId) {
    return !!(node && node.useCloudCompute === true);
  }

  function getRentModeLabel() {
    const rc = state.config && state.config.rentConfig;
    return rc && rc.mode === "manual" ? T("手动挑选节点") : T("自动匹配最优节点");
  }

  async function runNodeWithCloud(modelId, node, params, onProgress) {
    if (!window.api || !window.api.computeRunJob) {
      return { ok: false, error: "compute_unavailable", message: T("算力共享模块未就绪") };
    }
    if (!state.config) await refreshConfig();
    const rc = ensureRentConfig();
    const maxCap = rc.maxUnitCoins ? rc.maxUnitCoins[modelId] : null;
    const preferFavorites = rc.preferFavorites !== false;
    const sortBy = rc.sortBy === "cheapest" ? "cheapest" : "best";
    const isManual = rc.mode === "manual";

    if (typeof onProgress === "function") {
      onProgress({ stage: "quoting", pct: 4, message: T("正在询价并匹配云端算力节点…") });
    }

    /* 1. 向云端实时询价，获取所有可见节点 + 精确总价（含参数附加费 + 最低价规则胜出） */
    let quote = null;
    try {
      if (window.api.computeQuoteJob) {
        quote = await window.api.computeQuoteJob({
          modelId,
          params,
          maxUnitCoins: maxCap,
          preferFavorites,
          sortBy,
        });
      }
    } catch (e) {
      return { ok: false, error: "quote_failed", message: String((e && e.message) || e) };
    }

    if (!quote || !quote.ok) {
      return {
        ok: false,
        error: (quote && quote.error) || "quote_failed",
        message: (quote && (quote.message || quote.error)) || T("云端算力询价失败，请确认已登录 MTNode 账号"),
      };
    }

    const candidates = Array.isArray(quote.candidates) ? quote.candidates : [];
    const availCandidates = candidates.filter((c) => c.state === "idle" || c.canQueue);
    if (!candidates.length) {
      return {
        ok: false,
        error: "no_online_provider",
        message: T("当前算力市场暂无可用的在线节点（请确认分发端已上线且显存满足要求）"),
      };
    }

    let chosen = null;
    let explicitlyPinned = isManual;
    let effectiveMaxCap = maxCap;
    if (isManual) {
      chosen = await openManualPickerModal({
        modelId,
        quote,
        subtitle: T("当前为手动挑选模式：请为本次运行选择算力提供节点（忙碌且未满的节点支持轻排队）"),
      });
      if (!chosen) return { ok: false, error: "cancelled", cancelled: true, message: T("已取消云端委托") };
    } else {
      /* 自动模式（优先空闲，全忙时自动回退至队最短的可排队节点） */
      chosen = quote.recommended || null;
      if (!chosen) {
        if (!availCandidates.length) {
          return { ok: false, error: "all_providers_busy", message: T("在线算力节点当前均忙碌且排队已满，请稍后重试") };
        }
        const lowest = availCandidates
          .slice()
          .sort((a, b) => ((a.pricing && a.pricing.totalCoins) || 0) - ((b.pricing && b.pricing.totalCoins) || 0))[0];
        const act = await openAutoConfirmModal({
          modelId,
          overCap: true,
          marketMinCoins: lowest && lowest.pricing ? lowest.pricing.totalCoins : quote.marketMinCoins,
          candidatesCount: availCandidates.length,
        });
        if (!act || act.action === "cancel") {
          return { ok: false, error: "cancelled", cancelled: true, message: T("已取消云端委托") };
        }
        if (act.action === "manual") {
          chosen = await openManualPickerModal({ modelId, quote });
          if (!chosen) return { ok: false, error: "cancelled", cancelled: true, message: T("已取消云端委托") };
          explicitlyPinned = true;
        } else {
          chosen = lowest;
          effectiveMaxCap =
            chosen && chosen.pricing && Number.isFinite(Number(chosen.pricing.effectiveUnitCoins))
              ? Number(chosen.pricing.effectiveUnitCoins)
              : null;
        }
      } else {
        /* 命中自动推荐节点：检查是否触发首次隐私声明或防误触二次确认门槛 */
        const totalCoins = chosen.pricing ? Number(chosen.pricing.totalCoins) || 0 : 0;
        const thresh = numVal(rc.confirmThresholdCoins, 20);
        const needPrivacyAck = !chosen.isOwnDevice && getPrivacyAckVer() < PRIVACY_ACK_VERSION;
        const needPriceConfirm =
          totalCoins > 0 && (thresh === 0 || (thresh > 0 && totalCoins >= thresh));

        if (needPrivacyAck || needPriceConfirm) {
          const act = await openAutoConfirmModal({
            modelId,
            candidate: chosen,
            billingDetail: quote.billingDetail,
            overCap: false,
            onlyPrivacyAck: needPrivacyAck && !needPriceConfirm,
          });
          if (!act || act.action === "cancel") {
            return { ok: false, error: "cancelled", cancelled: true, message: T("已取消云端委托") };
          }
          if (act.action === "manual") {
            chosen = await openManualPickerModal({ modelId, quote });
            if (!chosen) return { ok: false, error: "cancelled", cancelled: true, message: T("已取消云端委托") };
            explicitlyPinned = true;
          }
        }
      }
    }

    if (!chosen) {
      return { ok: false, error: "cancelled", cancelled: true, message: T("未选择算力节点") };
    }

    /* 记录已阅隐私提示（同时落盘 privacyAckVer 与 privacyAckVersion） */
    if (!chosen.isOwnDevice) {
      const persistedAck = Number((state.config && state.config.privacyAckVer) || 0);
      if (persistedAck < PRIVACY_ACK_VERSION || getPrivacyAckVer() < PRIVACY_ACK_VERSION) {
        markPrivacyAckLocal();
        await saveConfigNow({ privacyAckVer: PRIVACY_ACK_VERSION, privacyAckVersion: PRIVACY_ACK_VERSION }).catch(() => {});
      }
    }

    const nodeId = String((node && node.id) || (params && params.nodeId) || "");
    if (nodeId && typeof onProgress === "function") {
      progressListeners.set(nodeId, onProgress);
    }

    const chosenNick = chosen.ownerNickname || chosen.ownerUsername || chosen.ownerId;
    const chosenCoins = chosen.pricing ? Number(chosen.pricing.totalCoins) || 0 : 0;
    const trackKey = nodeId || ("rent_" + Date.now() + "_" + Math.random().toString(36).slice(2, 6));
    activeCloudJobs.set(trackKey, {
      jobId: "",
      modelId,
      totalCoins: chosenCoins,
      stage: chosen.state !== "idle" ? "queued" : "dispatching",
      pct: chosen.state !== "idle" ? 2 : 8,
      startedAt: Date.now(),
      acceptedAt: 0,
      timeoutLosslessMs: DEFAULT_TIMEOUT_LOSSLESS_MS,
      peerNickname: chosenNick,
      peerUserId: chosen.ownerId || "",
    });
    paintHostHud();
    if (typeof onProgress === "function") {
      onProgress({
        stage: chosen.state !== "idle" ? "queued" : "dispatching",
        pct: chosen.state !== "idle" ? 2 : 8,
        message:
          chosen.state !== "idle"
            ? `${T("正在加入")} ${chosenNick} (UID: ${chosen.ownerId}) ${T("的等待队列…")}`
            : `${T("已派发至")} ${chosenNick} (UID: ${chosen.ownerId})…`,
      });
    }

    try {
      const res = await window.api.computeRunJob({
        modelId,
        params,
        target: {
          mode: chosen.isOwnDevice ? "own_device" : "market",
          /* 自动模式不锁死单台设备（只传 preferredDeviceId 作为软偏好），使 16 路并发能由服务端同步分散到多台空闲 Host；
             手动挑选时才强绑定具体 targetDeviceId */
          deviceId: explicitlyPinned ? chosen.deviceId : "",
          preferredDeviceId: chosen.deviceId,
          maxUnitCoins: explicitlyPinned ? null : effectiveMaxCap,
          preferFavorites,
          sortBy,
          providerHint: {
            nickname: chosenNick,
            userId: chosen.ownerId || "",
            ruleName: (chosen.pricing && chosen.pricing.ruleName) || "",
          },
        },
      });
      refreshConfig().catch(() => {});
      refreshHistory().catch(() => {});
      if (res && !res.ok && !res.cancelled && res.error !== "cancelled" && res.error !== "stopped") {
        let failMsg = String(res.message || res.error || T("云端算力执行失败")).trim();
        const isProvErr = !!(
          res.providerFailed ||
          res.providerCancelled ||
          ["remote_failed", "match_failed", "remote_job_failed", "output_verify_failed"].includes(res.error)
        );
        if (res.providerCancelled) {
          failMsg = failMsg || T("算力供应方已主动取消或关闭任务，托管鲸圆币已全额退回");
        } else if (isProvErr && !/供应方|提供方/.test(failMsg)) {
          failMsg = `${T("算力供应方出现问题")}：${failMsg}${res.refunded ? `（${T("托管鲸圆币已全额退回")}）` : ""}`;
        }
        if (typeof onProgress === "function") {
          onProgress({ stage: "failed", pct: 0, message: failMsg });
        }
        if (typeof toast === "function") {
          toast(failMsg, "err");
        }
      }
      if (res && res.ok && res.relayBilling && res.relayBilling.usedRelay && Number(res.relayBilling.coins) > 0) {
        if (typeof toast === "function") {
          toast(
            `${T("本次因 P2P 打洞受限使用了云端加密中转")}（${res.relayBilling.totalMb} MB），${T("已扣中转流量费")} ${formatCoins(res.relayBilling.coins)} ${T("鲸圆币")}`,
            "warn",
          );
        }
      }
      return res;
    } finally {
      if (nodeId) {
        progressListeners.delete(nodeId);
      }
      activeCloudJobs.delete(trackKey);
      paintHostHud();
    }
  }

  /** 提供方主动取消任务 / 停止算力分发的强确认浮层（严格 persistent） */
  function openProviderCancelConfirmModal({ isStop, alreadyDraining, job, queueLength }) {
    return new Promise((resolve) => {
      const wrap = document.createElement("div");
      wrap.className = "compute-picker-backdrop";
      wrap.setAttribute("role", "dialog");
      wrap.setAttribute("aria-modal", "true");
      wrap.setAttribute("data-persistent", "1");

      const meta = (job && MODEL_META[job.modelId]) || { icon: "⚡", shortName: (job && job.modelId) || "" };
      const caller = (job && (job.reqNickname || job.reqUserId)) || T("远端用户");
      const qLen = Number(queueLength) || 0;
      const titleText =
        isStop && !alreadyDraining
          ? T("停止算力分发：选择收尾方式")
          : isStop
            ? T("确认立即强制停止并终止当前任务？")
            : T("确认主动取消当前接单任务？");
      const bodyText =
        isStop && !alreadyDraining
          ? T("当前本机正在为远端执行任务。建议选择「跑完当前任务后停止」：不打断对方任务，完成后自动下线且不计入失败（排队等待的订单将自动退还）；若选择「立即强制停止」，会立刻中断当前任务并全额退币，同时计入 1 次「失败」记录。") +
            (qLen > 0 ? ` ${T("当前还有")} ${qLen} ${T("笔排队任务。")} ` : "")
          : isStop
            ? T("立即强制停止会立刻中断当前推理并全额退还对方费用，同时本机计入 1 次「失败」记录在案，作为市场可靠性参考。")
            : T("主动取消正在执行的任务会立即通知需求方并全额退还其冻结的代币，同时本机将计入 1 次「失败」并记录在案（对外展示在算力市场中供参考）。");

      wrap.innerHTML =
        `<div class="compute-picker-modal" style="width:min(520px,92vw)">` +
        `  <div class="compute-picker-hd">` +
        `    <h4>⚠️ ${escHtml(titleText)}</h4>` +
        `    <button type="button" class="compute-icon-btn" id="cmpProvCancelX" title="${escHtml(T("取消"))}">✕</button>` +
        `  </div>` +
        `  <div class="compute-picker-body">` +
        (job
          ? `<div class="cmp-card-soft" style="font-size:12.5px;display:flex;align-items:center;justify-content:space-between;gap:10px">` +
            `  <span><strong>${meta.icon} ${escHtml(meta.shortName)}</strong> · ${escHtml(T("调用方"))}: ${escHtml(caller)}</span>` +
            `  <span class="cmp-pill cyan">${Math.max(4, Math.min(100, Number(job.pct) || 5))}%</span>` +
            `</div>`
          : "") +
        `    <div style="font-size:12.5px;line-height:1.65;color:var(--ink)">${escHtml(bodyText)}</div>` +
        `  </div>` +
        `  <div class="compute-picker-ft" style="flex-wrap:wrap;gap:8px">` +
        `    <button type="button" class="cmp-btn ghost" id="cmpProvCancelKeep">${escHtml(T("继续执行"))}</button>` +
        (isStop && !alreadyDraining
          ? `    <button type="button" class="cmp-btn primary" id="cmpProvDrainStop">${escHtml(T("优雅停止（跑完当前后自动关闭，不计失败）"))}</button>` +
            `    <button type="button" class="cmp-btn danger" id="cmpProvCancelConfirm">${escHtml(T("立即强制停止（计 1 次失败）"))}</button>`
          : `    <button type="button" class="cmp-btn danger" id="cmpProvCancelConfirm">${escHtml(isStop ? T("确认立即停止（计 1 次失败）") : T("确认取消（计 1 次失败）"))}</button>`) +
        `  </div>` +
        `</div>`;

      document.body.appendChild(wrap);
      const cleanup = (choice) => {
        document.removeEventListener("keydown", onKey, true);
        try { wrap.remove(); } catch {}
        resolve(choice);
      };
      const onKey = (ev) => {
        if (ev.key === "Escape") {
          ev.stopPropagation();
          cleanup("keep");
        }
      };
      document.addEventListener("keydown", onKey, true);
      wrap.querySelector("#cmpProvCancelX").onclick = () => cleanup("keep");
      wrap.querySelector("#cmpProvCancelKeep").onclick = () => cleanup("keep");
      const drainBtn = wrap.querySelector("#cmpProvDrainStop");
      if (drainBtn) drainBtn.onclick = () => cleanup("drain");
      wrap.querySelector("#cmpProvCancelConfirm").onclick = () => cleanup("immediate");
    });
  }

  async function confirmAndProviderCancelJob(job) {
    if (!job || !window.api || !window.api.computeProviderCancelJob) return false;
    const choice = await openProviderCancelConfirmModal({ isStop: false, alreadyDraining: false, job, queueLength: 0 });
    if (choice !== "immediate") return false;
    const r = await window.api.computeProviderCancelJob("provider_cancelled");
    if (typeof toast === "function") {
      toast(
        r && r.ok
          ? T("已主动取消当前任务（已通知对方全额退还，本机计入 1 次失败记录）")
          : (r && r.error) || T("取消任务失败"),
        r && r.ok ? "warn" : "err",
      );
    }
    await refreshConfig();
    await refreshHistory();
    paintHeader();
    if (modalEl && !modalEl.hidden) renderBody();
    return !!(r && r.ok);
  }

  async function gracefulStopProvider() {
    if (!window.api || !window.api.computeProviderStop) return false;
    const r = await window.api.computeProviderStop({ immediate: false });
    const nextProv = (r && r.provider) || null;
    if (nextProv) state.provider = nextProv;
    const isDraining = !!(nextProv && nextProv.running && nextProv.stopAfterCurrent);
    if (typeof toast === "function") {
      toast(
        isDraining
          ? T("已开启优雅停止：不再接新单，当前分发任务结束后将自动关闭")
          : T("算力分发已关闭"),
        "ok",
      );
    }
    await refreshConfig();
    paintHeader();
    if (modalEl && !modalEl.hidden) renderBody();
    return true;
  }

  async function confirmAndProviderStop() {
    if (!window.api || !window.api.computeProviderStop) return false;
    const prov = state.provider || {};
    const job = prov.activeJob || null;
    const alreadyDraining = !!(prov.draining && prov.stopAfterCurrent);
    const qLen = Number((prov.queueInfo && prov.queueInfo.queueLength) || 0);
    let immediate = false;
    if (job) {
      const choice = await openProviderCancelConfirmModal({
        isStop: true,
        alreadyDraining,
        job,
        queueLength: qLen,
      });
      if (choice === "keep") return false;
      immediate = choice === "immediate";
    }
    await window.api.computeProviderStop({ immediate });
    if (job && typeof toast === "function") {
      toast(
        immediate
          ? T("已立即强制停止并终止当前任务（已通知对方全额退还，本机计入 1 次失败记录）")
          : T("已停止接新单，当前任务跑完后将自动关闭分发（不计失败）"),
        immediate ? "warn" : "ok",
      );
    }
    await refreshConfig();
    await refreshHistory();
    paintHeader();
    if (modalEl && !modalEl.hidden) renderBody();
    return true;
  }

  /** 需求方主动取消正在执行中的付费云端任务警告弹窗（严格 persistent） */
  function openRequesterCancelConfirmModal(job, elapsedMs, timeoutMs) {
    return new Promise((resolve) => {
      const wrap = document.createElement("div");
      wrap.className = "compute-picker-backdrop";
      wrap.setAttribute("role", "dialog");
      wrap.setAttribute("aria-modal", "true");
      wrap.setAttribute("data-persistent", "1");

      const meta = MODEL_META[job.modelId] || { icon: "⚡", shortName: job.modelId };
      const elapsedSec = Math.max(0, Math.floor(elapsedMs / 1000));
      const m = Math.floor(elapsedSec / 60);
      const s = elapsedSec % 60;
      const elapsedTxt = m > 0 ? `${m} ${T("分")} ${s} ${T("秒")}` : `${s} ${T("秒")}`;
      const limitMin = Math.max(1, Math.round(timeoutMs / 60000));
      const coins = Number(job.totalCoins) || 0;

      wrap.innerHTML =
        `<div class="compute-picker-modal" style="width:min(490px,92vw)">` +
        `  <div class="compute-picker-hd">` +
        `    <h4>⚠️ ${escHtml(T("主动取消正在执行的云端任务 · 消费无法退回"))}</h4>` +
        `    <button type="button" class="compute-icon-btn" id="cmpReqCancelX" title="${escHtml(T("继续等待"))}">✕</button>` +
        `  </div>` +
        `  <div class="compute-picker-body">` +
        `    <div class="cmp-card-soft" style="font-size:12.5px;display:flex;flex-direction:column;gap:6px">` +
        `      <div style="display:flex;justify-content:space-between;gap:8px"><span class="cmp-muted">${escHtml(T("任务模型"))}</span><strong>${meta.icon} ${escHtml(meta.shortName)}</strong></div>` +
        (job.peerNickname || job.peerUserId
          ? `<div style="display:flex;justify-content:space-between;gap:8px"><span class="cmp-muted">${escHtml(T("算力提供方"))}</span><span>${escHtml(job.peerNickname || job.peerUserId)}</span></div>`
          : "") +
        `      <div style="display:flex;justify-content:space-between;gap:8px"><span class="cmp-muted">${escHtml(T("已执行时长"))}</span><span style="font-family:var(--mono)">${escHtml(elapsedTxt)} / ${limitMin} ${escHtml(T("分钟超时阈值"))}</span></div>` +
        `      <div style="display:flex;justify-content:space-between;gap:8px"><span class="cmp-muted">${escHtml(T("本次已冻结消费"))}</span><strong style="color:#f59e0b">${coinBadgeHtml(coins)}</strong></div>` +
        `    </div>` +
        `    <div class="cmp-privacy-banner" style="padding:10px 12px;font-size:12px;border-color:rgba(245,158,11,.45);background:rgba(245,158,11,.08)">` +
        `      <span class="ico">💸</span>` +
        `      <div>${escHtml(T("远端 GPU 已开始为您推理。此时主动取消任务，本次消费将无法退回（用于补偿算力提供方已消耗的 GPU 算力）。若任务执行超过 15 分钟发生超时，您可以直接关闭且无任何损失。"))}</div>` +
        `    </div>` +
        `  </div>` +
        `  <div class="compute-picker-ft">` +
        `    <button type="button" class="cmp-btn primary" id="cmpReqCancelKeep">${escHtml(T("继续等待"))}</button>` +
        `    <button type="button" class="cmp-btn danger" id="cmpReqCancelConfirm">${escHtml(T("确认取消（消费不退）"))}</button>` +
        `  </div>` +
        `</div>`;

      document.body.appendChild(wrap);
      const cleanup = (ok) => {
        document.removeEventListener("keydown", onKey, true);
        try { wrap.remove(); } catch {}
        resolve(!!ok);
      };
      const onKey = (ev) => {
        if (ev.key === "Escape") {
          ev.stopPropagation();
          cleanup(false);
        }
      };
      document.addEventListener("keydown", onKey, true);
      wrap.querySelector("#cmpReqCancelX").onclick = () => cleanup(false);
      wrap.querySelector("#cmpReqCancelKeep").onclick = () => cleanup(false);
      wrap.querySelector("#cmpReqCancelConfirm").onclick = () => cleanup(true);
    });
  }

  function getActiveCloudJob(nodeId) {
    return activeCloudJobs.get(String(nodeId || "")) || null;
  }

  /**
   * 需求方点击节点停止按钮（■）时统一调用：
   *   · 排队中 / 尚未接单 / 免费单 / 已超时（>15 分钟）：直接无损取消并全额退回；
   *   · 正在远端执行且未超时（≤15 分钟）的付费单：弹窗提醒「消费无法返回」，确认后才取消。
   */
  async function cancelCloudNodeJob(node) {
    const nodeId = String((node && node.id) || "");
    const job = activeCloudJobs.get(nodeId);
    if (!job) return { handled: false, proceed: true };

    const timeoutMs = Number(job.timeoutLosslessMs) || DEFAULT_TIMEOUT_LOSSLESS_MS;
    const isNotYetRunning =
      !job.jobId || ["quoting", "queued", "matching", "dispatching"].includes(String(job.stage || ""));
    const elapsedMs = job.acceptedAt ? Math.max(0, Date.now() - job.acceptedAt) : 0;
    const isTimedOut = !!job.acceptedAt && elapsedMs > timeoutMs;
    const totalCoins = Number(job.totalCoins) || 0;

    if (!isNotYetRunning && !isTimedOut && totalCoins > 0) {
      const confirmed = await openRequesterCancelConfirmModal(job, elapsedMs, timeoutMs);
      if (!confirmed) {
        return { handled: true, proceed: false };
      }
    }

    let cancelRes = null;
    if (job.jobId && window.api && window.api.computeCancelJob) {
      const reason = isTimedOut ? "timeout_cancel" : isNotYetRunning ? "queue_cancel" : "user_cancel";
      try {
        cancelRes = await window.api.computeCancelJob(job.jobId, { byUser: true, reason });
      } catch {}
    }

    if (typeof toast === "function") {
      if (cancelRes && cancelRes.forfeited) {
        toast(T("已主动取消云端任务（本次消费未退回，已结算给算力提供方）"), "warn");
      } else if (isTimedOut || (cancelRes && cancelRes.timedOut)) {
        toast(T("任务运行已超时（>15 分钟），已直接无损关闭并全额退回鲸圆币"), "ok");
      } else if (isNotYetRunning) {
        toast(T("已取消排队/等待中的云端任务（全额无损退回）"), "warn");
      } else {
        toast(T("已取消云端算力任务（无费用损失）"), "warn");
      }
    }
    return { handled: true, proceed: true, result: cancelRes };
  }

  /** P2P 打洞失败降级云端加密中转前的强确认浮层（严格 persistent，严禁点蒙层关闭） */
  function openRelayConfirmModal(info) {
    return new Promise((resolve) => {
      const wrap = document.createElement("div");
      wrap.className = "cmp-overlay cmp-sub-overlay";
      wrap.setAttribute("role", "dialog");
      wrap.setAttribute("aria-modal", "true");
      wrap.setAttribute("data-persistent", "1");

      const inMb = ((Number(info && info.inputBytes) || 0) / (1024 * 1024)).toFixed(2);
      const unitMb = Number(info && info.unitMb) || 10;
      const coinsPer10 = Number(info && info.coinsPer10Mb) || 0.5;
      const meta = MODEL_META[info && info.modelId] || { icon: "⚡", shortName: (info && info.modelId) || "" };

      wrap.innerHTML =
        `<div class="cmp-sub-dialog" style="max-width:480px">` +
        `  <div class="cmp-sub-hd">` +
        `    <div style="font-weight:600;font-size:15px">⚠️ ${escHtml(T("P2P 直连打洞失败 · 是否启用云端加密中转？"))}</div>` +
        `    <button type="button" class="cmp-icon-btn" id="cmpRelayClose" title="${escHtml(T("取消"))}">✕</button>` +
        `  </div>` +
        `  <div class="cmp-sub-bd" style="display:flex;flex-direction:column;gap:12px">` +
        `    <div class="cmp-card-soft" style="font-size:12.5px;line-height:1.65">` +
        `      <div><strong>${meta.icon} ${escHtml(meta.shortName)}</strong></div>` +
        `      <div class="cmp-muted" style="margin-top:4px">${escHtml(T("当前网络环境（如校园网 / 企业防火墙 / 对称型 NAT）拦截了 P2P 点对点直连，需改走 MTNode 云端临时密文中转槽完成数据收发（全链路仍为端到端 AES-256-GCM 加密，云端不可见明文，拉完即物理删除）。"))}</div>` +
        `    </div>` +
        `    <div class="cmp-card-soft" style="display:flex;flex-direction:column;gap:6px;font-size:12.5px">` +
        `      <div style="display:flex;justify-content:space-between"><span class="cmp-muted">${escHtml(T("本次输入密文体积"))}</span><strong>${escHtml(inMb)} MB</strong></div>` +
        `      <div style="display:flex;justify-content:space-between"><span class="cmp-muted">${escHtml(T("云端中转流量单价"))}</span><strong>${coinBadgeHtml(coinsPer10)} / ${unitMb} MB</strong></div>` +
        `      <div class="cmp-muted" style="font-size:11.5px;margin-top:2px">${escHtml(T("计费口径：按本次任务实际经云端中转的「输入 + 输出」往来总字节数，每 10 MB 向上取整计费（例如往来共 12 MB 按 20 MB = 1 鲸圆币计）。若 P2P 直连成功则完全免费。"))}</div>` +
        `    </div>` +
        `  </div>` +
        `  <div class="cmp-sub-ft" style="justify-content:space-between;flex-wrap:wrap;gap:8px">` +
        `    <button type="button" class="cmp-btn sm" id="cmpRelayCancel">${escHtml(T("取消任务"))}</button>` +
        `    <div style="display:flex;gap:8px">` +
        `      <button type="button" class="cmp-btn sm" id="cmpRelayAlways">${escHtml(T("以后自动中转"))}</button>` +
        `      <button type="button" class="cmp-btn primary sm" id="cmpRelayAllow">${escHtml(T("同意本次云端中转"))}</button>` +
        `    </div>` +
        `  </div>` +
        `</div>`;

      document.body.appendChild(wrap);
      const cleanup = (ans) => {
        document.removeEventListener("keydown", onKey, true);
        try { wrap.remove(); } catch {}
        resolve(ans);
      };
      const onKey = (ev) => {
        if (ev.key === "Escape") {
          ev.stopPropagation();
          cleanup({ allow: false });
        }
      };
      document.addEventListener("keydown", onKey, true);
      wrap.querySelector("#cmpRelayClose").onclick = () => cleanup({ allow: false });
      wrap.querySelector("#cmpRelayCancel").onclick = () => cleanup({ allow: false });
      wrap.querySelector("#cmpRelayAllow").onclick = () => cleanup({ allow: true, rememberAuto: false });
      wrap.querySelector("#cmpRelayAlways").onclick = () => cleanup({ allow: true, rememberAuto: true });
    });
  }

  let ledgerModalEl = null;
  let ledgerHoverEl = null;
  let ledgerHoverHideTimer = null;
  let ledgerLastBoundaryMs = 0;

  /** 获取本地时间每日 05:00 作为「本日」起始时间戳（早于 05:00 则归属前一日 05:00 起）。 */
  function getDailyResetBoundaryMs(nowMs) {
    const d = new Date(Number(nowMs) || Date.now());
    const b = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 5, 0, 0, 0);
    if (d.getHours() < 5) b.setDate(b.getDate() - 1);
    return b.getTime();
  }

  function formatDateTimeLocalValue(ts) {
    const d = new Date(Number(ts) || Date.now());
    const pad = (v) => String(v).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function fmtHoverTimeShort(ts) {
    const n = Number(ts);
    if (!Number.isFinite(n) || n <= 0) return "--:--";
    const d = new Date(n);
    const pad = (v) => String(v).padStart(2, "0");
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function calcLedgerRecordDelta(rec) {
    if (!rec) return 0;
    const settled = rec.status === "completed" || (rec.status === "cancelled" && rec.forfeited);
    if (rec.role === "provide") {
      return settled ? Math.round((Number(rec.totalCoins) || 0) * 10000) / 10000 : 0;
    }
    const base = settled ? Number(rec.totalCoins) || 0 : 0;
    const relay = Number(rec.relayCoins) || 0;
    return Math.round((base + relay) * 10000) / 10000;
  }

  function getMergedLedgerRecords() {
    const out = [];
    for (const r of state.history.provide || []) {
      if (r) out.push(Object.assign({}, r, { role: "provide" }));
    }
    for (const r of state.history.rent || []) {
      if (r) out.push(Object.assign({}, r, { role: "rent" }));
    }
    out.sort((a, b) => {
      const tb = Number(b.finishedAt || b.startedAt) || 0;
      const ta = Number(a.finishedAt || a.startedAt) || 0;
      return tb - ta;
    });
    return out;
  }

  function computeLedgerSummary(nowMs) {
    const boundaryMs = getDailyResetBoundaryMs(nowMs);
    const all = getMergedLedgerRecords();
    let todayIncome = 0;
    let todayExpense = 0;
    let todayCount = 0;
    let totalIncome = 0;
    let totalExpense = 0;
    let incomeCount = 0;
    let expenseCount = 0;
    let successCount = 0;
    let totalRelayCoins = 0;
    let totalRelayBytes = 0;
    const byModel = new Map();

    for (const rec of all) {
      const ts = Number(rec.finishedAt || rec.startedAt) || 0;
      const amt = calcLedgerRecordDelta(rec);
      const isProv = rec.role === "provide";
      if (rec.status === "completed") successCount += 1;
      if (!isProv) {
        totalRelayCoins += Number(rec.relayCoins) || 0;
        totalRelayBytes += Number(rec.relayBytes) || 0;
      }
      if (isProv) {
        incomeCount += 1;
        totalIncome += amt;
        if (ts >= boundaryMs) {
          todayIncome += amt;
          todayCount += 1;
        }
      } else {
        expenseCount += 1;
        totalExpense += amt;
        if (ts >= boundaryMs) {
          todayExpense += amt;
          todayCount += 1;
        }
      }
      const mid = String(rec.modelId || "unknown");
      if (!byModel.has(mid)) {
        byModel.set(mid, { modelId: mid, count: 0, income: 0, expense: 0 });
      }
      const mb = byModel.get(mid);
      mb.count += 1;
      if (isProv) mb.income += amt;
      else mb.expense += amt;
    }

    const r2 = (n) => Math.round(n * 100) / 100;
    return {
      boundaryMs,
      all,
      todayIncome: r2(todayIncome),
      todayExpense: r2(todayExpense),
      todayNet: r2(todayIncome - todayExpense),
      todayCount,
      totalIncome: r2(totalIncome),
      totalExpense: r2(totalExpense),
      totalNet: r2(totalIncome - totalExpense),
      totalCount: all.length,
      incomeCount,
      expenseCount,
      successCount,
      successRate: all.length ? Math.round((successCount / all.length) * 100) : 0,
      totalRelayCoins: r2(totalRelayCoins),
      totalRelayBytes,
      byModel: Array.from(byModel.values()).sort((a, b) => b.count - a.count),
    };
  }

  function hasUsedComputeSharing() {
    return !!(
      state.history.hasUsedCompute ||
      (state.history.provide && state.history.provide.length > 0) ||
      (state.history.rent && state.history.rent.length > 0)
    );
  }

  function isPeerFavorite(uid) {
    const id = String(uid || "").trim();
    if (!id) return false;
    return Array.isArray(state.market.favorites) && state.market.favorites.includes(id);
  }

  async function toggleLedgerFavorite(uid) {
    const id = String(uid || "").trim();
    if (!id || !window.api || !window.api.computeToggleFavorite) return;
    try {
      const r = await window.api.computeToggleFavorite(id);
      if (r && r.ok) {
        if (Array.isArray(r.favorites)) state.market.favorites = r.favorites;
        else {
          const cur = Array.isArray(state.market.favorites) ? state.market.favorites.slice() : [];
          const idx = cur.indexOf(id);
          if (r.favorited && idx < 0) cur.push(id);
          else if (!r.favorited && idx >= 0) cur.splice(idx, 1);
          state.market.favorites = cur;
        }
        if (typeof toast === "function") {
          toast(isPeerFavorite(id) ? T("已收藏该算力用户") : T("已取消收藏该用户"), "ok");
        }
        if (ledgerModalEl && !ledgerModalEl.hidden) renderLedgerModal();
        if (modalEl && !modalEl.hidden && state.activeTab === "market") renderBody();
      } else if (typeof toast === "function") {
        toast((r && (r.message || r.error)) || T("收藏操作失败，请确认已登录账号"), "err");
      }
    } catch (e) {
      if (typeof toast === "function") toast(String((e && e.message) || e), "err");
    }
  }

  function addonLabelsForRecord(rec) {
    const detail = rec && rec.billingDetail && typeof rec.billingDetail === "object" ? rec.billingDetail : null;
    if (!detail) return [];
    const spec = specOf(rec.modelId);
    const catalogAddons = (spec && Array.isArray(spec.addons) ? spec.addons : []);
    const active = Array.isArray(detail.activeAddons) ? detail.activeAddons : [];
    const bd = Array.isArray(detail.addonBreakdown) ? detail.addonBreakdown : [];
    const out = [];
    for (const k of active) {
      const def = catalogAddons.find((a) => a && a.key === k);
      const bdItem = bd.find((b) => b && b.key === k);
      const label = (def && def.label) || String(k);
      const coinsTxt = bdItem && Number(bdItem.coins) > 0 ? ` (+${formatCoins(bdItem.coins)})` : "";
      out.push(label + coinsTxt);
    }
    return out;
  }

  function formatParamChipsHtml(rec) {
    const ps = rec && rec.paramsSummary && typeof rec.paramsSummary === "object" ? rec.paramsSummary : null;
    if (!ps) return "";
    const mid = String((rec && rec.modelId) || "");
    const chips = [];
    if (mid === "breeze-tts-local") {
      const modeMap = { design: T("音色设计"), clone: T("音色克隆"), direction: T("音色导演"), auto: T("自动") };
      if (ps.mode) chips.push(modeMap[ps.mode] || ps.mode);
      if (ps.purpose === "voice_design") chips.push(T("音色构建试听"));
      if (ps.chars) chips.push(`${ps.chars} ${T("字")}`);
      if (ps.hasRefAudio) chips.push(T("含参考音频"));
      if (ps.cfgScale) chips.push(`CFG ${ps.cfgScale}`);
      if (ps.seed) chips.push(`Seed ${ps.seed}`);
      if (ps.speed && Number(ps.speed) !== 1) chips.push(`${ps.speed}×`);
      if (ps.format) chips.push(String(ps.format).toUpperCase());
    } else if (mid === "minimax-h3") {
      if (ps.resolution) chips.push(ps.resolution);
      if (ps.duration) chips.push(`${ps.duration}s`);
      if (ps.steps) chips.push(`${ps.steps} ${T("步")}`);
      if (ps.workflowId) chips.push(`${T("工作流")}: ${ps.workflowId}`);
      if (ps.hasRefImage) chips.push(T("参考图"));
      if (ps.hasRefVideo) chips.push(T("参考视频"));
      if (ps.hasRefAudio) chips.push(T("参考音频"));
    } else if (mid === "qwen-image-local" || mid === "flux3-klein-local") {
      if (ps.width && ps.height) chips.push(`${ps.width}×${ps.height}`);
      if (ps.steps) chips.push(`${ps.steps} ${T("步")}`);
      if (ps.precision) chips.push(String(ps.precision).toUpperCase());
      if (ps.refImageCount > 0) chips.push(`${T("参考图")} ×${ps.refImageCount}`);
      if (ps.hasMask) chips.push(T("蒙版重绘"));
    } else if (mid === "krea2-local") {
      if (ps.width && ps.height) chips.push(`${ps.width}×${ps.height}`);
      if (ps.workflowMode) chips.push(String(ps.workflowMode).toUpperCase());
      if (ps.steps) chips.push(`${ps.steps} ${T("步")}`);
      if (ps.loraCount > 0) chips.push(`LoRA ×${ps.loraCount}`);
      if (ps.refImageCount > 0) chips.push(`${T("参考图")} ×${ps.refImageCount}`);
      if (ps.hasMask) chips.push(T("蒙版重绘"));
    } else if (mid === "moss-image-local") {
      if (ps.width && ps.height) chips.push(`${ps.width}×${ps.height}`);
      if (ps.workflowMode) chips.push(String(ps.workflowMode).toUpperCase());
      if (ps.steps) chips.push(`${ps.steps} ${T("步")}`);
      if (ps.loraCount > 0) chips.push(`LoRA ×${ps.loraCount}`);
      if (ps.refImageCount > 0) chips.push(`${T("参考图")} ×${ps.refImageCount}`);
      if (ps.hasMask) chips.push(T("蒙版重绘"));
    } else if (mid === "image-upscale-local") {
      if (ps.scaleMode) chips.push(String(ps.scaleMode).toUpperCase());
      if (ps.modelVariant) chips.push(String(ps.modelVariant).replace(/_/g, " "));
      if (ps.maxLongSide) chips.push(`≤${ps.maxLongSide}px`);
    } else if (mid === "yue2-local") {
      if (ps.durationSec) chips.push(`${ps.durationSec}s`);
      if (ps.cot) chips.push(`CoT: ${ps.cot}`);
      if (ps.hasAbc) chips.push("ABC");
    } else if (mid === "infinitetalk-local") {
      if (ps.mode) chips.push(ps.mode.toUpperCase());
      if (ps.resolution) chips.push(ps.resolution);
      if (ps.durationSec) chips.push(`${ps.durationSec}s`);
    } else if (mid === "soulxflashhead-local") {
      if (ps.durationSec) chips.push(`${ps.durationSec}s`);
      if (ps.steps) chips.push(`${ps.steps} ${T("步")}`);
    } else if (mid === "moss-music") {
      if (ps.model) chips.push(ps.model);
      if (ps.quant) chips.push(String(ps.quant).toUpperCase());
      if (ps.longAudio) chips.push(T("长音频分块"));
    } else if (mid === "video-upscale-local") {
      if (ps.scale) chips.push(`${ps.scale}× ${T("超分")}`);
      if (ps.durationSec) chips.push(`${ps.durationSec}s`);
    } else if (mid === "video-interp-local") {
      if (ps.multiplier) chips.push(`${ps.multiplier}× ${T("补帧")}`);
      if (ps.durationSec) chips.push(`${ps.durationSec}s`);
    } else if (ps.skuId) {
      chips.push(ps.skuId);
    }
    return chips.map((c) => `<span class="cmp-ledger-chip">${escHtml(c)}</span>`).join("");
  }

  function closeLedgerHoverPop() {
    if (ledgerHoverHideTimer) {
      clearTimeout(ledgerHoverHideTimer);
      ledgerHoverHideTimer = null;
    }
    if (ledgerHoverEl) {
      try { ledgerHoverEl.remove(); } catch {}
      ledgerHoverEl = null;
    }
  }

  function scheduleCloseLedgerHoverPop() {
    if (ledgerHoverHideTimer) clearTimeout(ledgerHoverHideTimer);
    ledgerHoverHideTimer = setTimeout(() => {
      closeLedgerHoverPop();
    }, 180);
  }

  function openLedgerHoverPop() {
    const anchor = document.getElementById("sbComputeLedger");
    if (!anchor || anchor.hidden || !hasUsedComputeSharing()) return;
    if (ledgerHoverHideTimer) {
      clearTimeout(ledgerHoverHideTimer);
      ledgerHoverHideTimer = null;
    }
    const summary = computeLedgerSummary(Date.now());
    const recent20 = summary.all.slice(0, 20);
    if (!ledgerHoverEl) {
      ledgerHoverEl = document.createElement("div");
      ledgerHoverEl.id = "cmpLedgerHoverPop";
      ledgerHoverEl.className = "cmp-ledger-hover";
      ledgerHoverEl.addEventListener("mouseenter", () => {
        if (ledgerHoverHideTimer) {
          clearTimeout(ledgerHoverHideTimer);
          ledgerHoverHideTimer = null;
        }
      });
      ledgerHoverEl.addEventListener("mouseleave", () => {
        scheduleCloseLedgerHoverPop();
      });
      document.body.appendChild(ledgerHoverEl);
    }

    const rowsHtml = recent20.length
      ? recent20
          .map((it) => {
            const isProv = it.role === "provide";
            const meta = MODEL_META[it.modelId] || { icon: "⚡", shortName: it.modelId };
            const peerName = it.peerNickname || it.peerUserId || (isProv ? T("远端用户") : T("云端节点"));
            const amt = calcLedgerRecordDelta(it);
            const settled = it.status === "completed" || (it.status === "cancelled" && it.forfeited);
            const amtHtml = settled
              ? amt > 0
                ? `<span style="color:${isProv ? "var(--ef-ok, var(--green))" : "var(--orange, #f59e0b)"}">${isProv ? "+" : "-"}${formatCoins(amt)}</span>`
                : `<span style="color:var(--green)">0</span>`
              : `<span class="cmp-muted">${escHtml(it.status === "cancelled" ? T("已退") : T("失败"))}</span>`;
            const unitTxt = Number(it.units) > 0 && it.unitLabel ? `${formatNumTrim(it.units)}${it.unitLabel}` : "";
            return (
              `<div class="cmp-ledger-hover-row" data-hover-open="1">` +
              `  <span class="cmp-ledger-dir-tag ${isProv ? "in" : "out"}">${isProv ? T("收") : T("支")}</span>` +
              `  <div class="cmp-ledger-hover-main">` +
              `    <div class="cmp-ledger-hover-m1"><span>${meta.icon}</span><span>${escHtml(meta.shortName)}</span>${unitTxt ? `<span class="cmp-muted" style="font-weight:400">· ${escHtml(unitTxt)}</span>` : ""}</div>` +
              `    <div class="cmp-ledger-hover-m2">${escHtml(peerName)} · ${escHtml(fmtHoverTimeShort(it.finishedAt || it.startedAt))}</div>` +
              `  </div>` +
              `  <div class="cmp-ledger-hover-amt">${amtHtml}</div>` +
              `</div>`
            );
          })
          .join("")
      : `<div style="padding:18px;text-align:center;color:var(--muted);font-size:11.5px">${escHtml(T("已有算力调用记录将在此显示"))}</div>`;

    ledgerHoverEl.innerHTML =
      `<div class="cmp-ledger-hover-hd">` +
      `  <div class="cmp-ledger-hover-title"><span class="sb-cmp-ledger-led"></span><span>${escHtml(T("算力收支遥测 · 最近 20 条"))}</span></div>` +
      `  <span class="cmp-ledger-hover-sub">${escHtml(T("05:00日清零"))}</span>` +
      `</div>` +
      `<div class="cmp-ledger-hover-list">${rowsHtml}</div>` +
      `<div class="cmp-ledger-hover-ft">` +
      `  <span>${escHtml(T("累计"))}: <strong style="color:var(--green)">+${formatCoins(summary.totalIncome)}</strong> / <strong style="color:var(--orange)">-${formatCoins(summary.totalExpense)}</strong></span>` +
      `  <span style="color:var(--ef-signal, var(--cyan));cursor:pointer" data-hover-open="1">${escHtml(T("点击打开完整统计 ↗"))}</span>` +
      `</div>`;

    ledgerHoverEl.querySelectorAll("[data-hover-open]").forEach((n) => {
      n.onclick = (ev) => {
        ev.stopPropagation();
        closeLedgerHoverPop();
        openLedgerModal();
      };
    });

    const rect = anchor.getBoundingClientRect();
    const popW = Math.min(440, window.innerWidth - 24);
    const left = Math.max(12, Math.min(rect.right - popW, window.innerWidth - popW - 12));
    const bottom = Math.max(36, window.innerHeight - rect.top + 8);
    ledgerHoverEl.style.left = left + "px";
    ledgerHoverEl.style.bottom = bottom + "px";
  }

  function paintFooterLedger() {
    const el = document.getElementById("sbComputeLedger");
    if (!el) return;
    if (!hasUsedComputeSharing()) {
      el.hidden = true;
      el.textContent = "";
      closeLedgerHoverPop();
      return;
    }
    el.hidden = false;
    const nowMs = Date.now();
    ledgerLastBoundaryMs = getDailyResetBoundaryMs(nowMs);
    const s = computeLedgerSummary(nowMs);
    el.innerHTML =
      `<span class="sb-cmp-ledger-led" aria-hidden="true"></span>` +
      `<span class="sb-cmp-ledger-tag">${escHtml(T("算力"))}</span>` +
      `<span class="sb-cmp-ledger-pair">` +
      `  <span class="sb-cmp-ledger-in">+${escHtml(formatCoins(s.todayIncome))}</span>` +
      `  <span class="sb-cmp-ledger-sep">/</span>` +
      `  <span class="sb-cmp-ledger-out">-${escHtml(formatCoins(s.todayExpense))}</span>` +
      `</span>` +
      coinIconHtml("sm");

    if (!el.dataset.boundLedger) {
      el.dataset.boundLedger = "1";
      el.addEventListener("mouseenter", () => openLedgerHoverPop());
      el.addEventListener("mouseleave", () => scheduleCloseLedgerHoverPop());
      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        closeLedgerHoverPop();
        openLedgerModal();
      });
      el.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          closeLedgerHoverPop();
          openLedgerModal();
        }
      });
    }
  }

  function openConfirmPruneLedgerModal(beforeTs, matchCount) {
    return new Promise((resolve) => {
      const wrap = document.createElement("div");
      wrap.className = "compute-picker-backdrop";
      wrap.setAttribute("role", "dialog");
      wrap.setAttribute("aria-modal", "true");
      wrap.setAttribute("data-persistent", "1");

      wrap.innerHTML =
        `<div class="compute-picker-modal" style="width:min(460px,92vw)">` +
        `  <div class="compute-picker-hd">` +
        `    <h4>🗑️ ${escHtml(T("确认清空指定时间之前的算力记录"))}</h4>` +
        `    <button type="button" class="compute-icon-btn" id="cmpPruneX">✕</button>` +
        `  </div>` +
        `  <div class="compute-picker-body">` +
        `    <div style="font-size:12.5px;line-height:1.65;color:var(--ink)">` +
        `      ${escHtml(T("将永久删除早于以下时间的所有算力收入/支出记录（该时间之后的记录将完整保留）："))}` +
        `    </div>` +
        `    <div class="cmp-card-soft" style="font-family:var(--mono);font-size:12px">` +
        `      <div>${escHtml(T("截止时间"))}: <strong>${escHtml(fmtHistTime(beforeTs))}</strong></div>` +
        `      <div style="margin-top:4px;color:var(--orange)">${escHtml(T("预计清除条数"))}: <strong>${matchCount}</strong> ${escHtml(T("条"))}</div>` +
        `    </div>` +
        `  </div>` +
        `  <div class="compute-picker-ft">` +
        `    <button type="button" class="cmp-btn ghost" id="cmpPruneCancel">${escHtml(T("取消"))}</button>` +
        `    <button type="button" class="cmp-btn danger" id="cmpPruneConfirm">${escHtml(T("确认清空"))}</button>` +
        `  </div>` +
        `</div>`;

      document.body.appendChild(wrap);
      const cleanup = (ans) => {
        document.removeEventListener("keydown", onKey, true);
        try { wrap.remove(); } catch {}
        resolve(ans);
      };
      const onKey = (ev) => {
        if (ev.key === "Escape") {
          ev.stopPropagation();
          cleanup(false);
        }
      };
      document.addEventListener("keydown", onKey, true);
      wrap.querySelector("#cmpPruneX").onclick = () => cleanup(false);
      wrap.querySelector("#cmpPruneCancel").onclick = () => cleanup(false);
      wrap.querySelector("#cmpPruneConfirm").onclick = () => cleanup(true);
    });
  }

  function ensureLedgerModal() {
    if (ledgerModalEl) return ledgerModalEl;
    const wrap = document.createElement("div");
    wrap.id = "computeLedgerBackdrop";
    wrap.className = "compute-ledger-backdrop";
    wrap.hidden = true;
    wrap.setAttribute("role", "dialog");
    wrap.setAttribute("aria-modal", "true");
    wrap.setAttribute("data-persistent", "1");
    wrap.innerHTML =
      `<div class="compute-ledger-modal" id="computeLedgerModal">` +
      `  <div class="compute-ledger-hd">` +
      `    <div class="compute-ledger-title-wrap">` +
      `      <div class="compute-ledger-badge">◈</div>` +
      `      <div>` +
      `        <h3 class="compute-ledger-title"><span class="sb-cmp-ledger-led"></span><span>${escHtml(T("算力收支遥测统计"))}</span></h3>` +
      `        <div class="compute-ledger-sub">COMPUTE TELEMETRY LEDGER // DAILY RESET 05:00 LOCAL // E2EE VERIFIED</div>` +
      `      </div>` +
      `    </div>` +
      `    <div class="compute-ledger-hd-ops">` +
      `      <button type="button" class="cmp-btn sm" id="cmpLedgerOpenCenter">⚡ ${escHtml(T("算力中心"))}</button>` +
      `      <button type="button" class="cmp-btn sm" id="cmpLedgerRefresh">↻ ${escHtml(T("刷新"))}</button>` +
      `      <button type="button" class="compute-icon-btn" id="cmpLedgerCloseX" title="${escHtml(T("关闭"))}">✕</button>` +
      `    </div>` +
      `  </div>` +
      `  <div class="compute-ledger-body" id="cmpLedgerBody"></div>` +
      `  <div class="compute-picker-ft" style="justify-content:space-between">` +
      `    <span style="font-family:var(--mono);font-size:11px;color:var(--muted)" id="cmpLedgerFtMeta"></span>` +
      `    <button type="button" class="cmp-btn sm" id="cmpLedgerCloseBtn">${escHtml(T("关闭"))}</button>` +
      `  </div>` +
      `</div>`;

    document.body.appendChild(wrap);
    wrap.querySelector("#cmpLedgerCloseX").onclick = closeLedgerModal;
    wrap.querySelector("#cmpLedgerCloseBtn").onclick = closeLedgerModal;
    wrap.querySelector("#cmpLedgerOpenCenter").onclick = () => {
      closeLedgerModal();
      openModal("market");
    };
    wrap.querySelector("#cmpLedgerRefresh").onclick = async () => {
      await refreshHistory();
      await refreshMarket({ all: true });
      renderLedgerModal();
    };
    ledgerModalEl = wrap;
    return wrap;
  }

  function closeLedgerModal() {
    state.ledger.open = false;
    if (ledgerModalEl) {
      ledgerModalEl.hidden = true;
      ledgerModalEl.setAttribute("aria-hidden", "true");
    }
    document.removeEventListener("keydown", onLedgerEscKey, true);
  }

  function onLedgerEscKey(ev) {
    if (ev.key === "Escape" && ledgerModalEl && !ledgerModalEl.hidden) {
      if (document.querySelector(".compute-picker-backdrop")) return;
      ev.stopPropagation();
      closeLedgerModal();
    }
  }

  function openLedgerModal() {
    const wrap = ensureLedgerModal();
    state.ledger.open = true;
    state.ledger.page = 1;
    if (!state.ledger.pruneBeforeIso) {
      state.ledger.pruneBeforeIso = formatDateTimeLocalValue(Date.now() - 30 * 86400 * 1000);
    }
    wrap.hidden = false;
    wrap.setAttribute("aria-hidden", "false");
    document.addEventListener("keydown", onLedgerEscKey, true);
    renderLedgerModal();
    refreshHistory();
    if (!state.market.loaded && !state.market.loading) {
      refreshMarket({ all: true }).catch(() => {});
    }
  }

  function renderLedgerModal() {
    if (!ledgerModalEl || ledgerModalEl.hidden) return;
    const body = ledgerModalEl.querySelector("#cmpLedgerBody");
    const ftMeta = ledgerModalEl.querySelector("#cmpLedgerFtMeta");
    if (!body) return;

    let focusId = "";
    let focusPos = null;
    const ae = document.activeElement;
    if (ae && body.contains(ae) && ae.id) {
      focusId = ae.id;
      if (typeof ae.selectionStart === "number") {
        focusPos = [ae.selectionStart, ae.selectionEnd];
      }
    }
    const prevScrollTop = body.scrollTop;

    const L = state.ledger;
    const sum = computeLedgerSummary(Date.now());
    const q = String(L.search || "").trim().toLowerCase();

    const filtered = sum.all.filter((it) => {
      if (!it) return false;
      if (L.direction === "provide" && it.role !== "provide") return false;
      if (L.direction === "rent" && it.role !== "rent") return false;
      if (L.model && it.modelId !== L.model) return false;
      if (L.status !== "all" && it.status !== L.status) return false;
      if (q) {
        const meta = MODEL_META[it.modelId] || {};
        const paramsStr = it.paramsSummary ? JSON.stringify(it.paramsSummary) : "";
        const addonsStr = addonLabelsForRecord(it).join(" ");
        const hay = `${it.id || ""} ${it.modelId || ""} ${meta.shortName || ""} ${it.skuId || ""} ${it.peerNickname || ""} ${it.peerUserId || ""} ${it.deviceName || ""} ${it.ruleName || ""} ${it.error || ""} ${paramsStr} ${addonsStr}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const totalPages = Math.max(1, Math.ceil(filtered.length / L.pageSize));
    if (L.page > totalPages) L.page = totalPages;
    if (L.page < 1) L.page = 1;
    const startIdx = (L.page - 1) * L.pageSize;
    const pageRows = filtered.slice(startIdx, startIdx + L.pageSize);

    const modelChipsHtml = sum.byModel
      .map((mb) => {
        const meta = MODEL_META[mb.modelId] || { icon: "⚡", shortName: mb.modelId };
        const act = L.model === mb.modelId ? " active" : "";
        return (
          `<button type="button" class="cmp-ledger-model-chip${act}" data-ledger-model="${escHtml(mb.modelId)}">` +
          `  <span>${meta.icon}</span>` +
          `  <strong>${escHtml(meta.shortName)}</strong>` +
          `  <span class="cmp-muted">(${mb.count})</span>` +
          (mb.income > 0 ? `<span style="color:var(--ef-ok,var(--green));font-family:var(--mono)">+${formatCoins(mb.income)}</span>` : "") +
          (mb.expense > 0 ? `<span style="color:var(--orange,#f59e0b);font-family:var(--mono)">-${formatCoins(mb.expense)}</span>` : "") +
          `</button>`
        );
      })
      .join("");

    const modelOptionsHtml = [`<option value="">${escHtml(T("全部模型"))}</option>`]
      .concat(
        catalogList().map((s) => {
          const meta = MODEL_META[s.modelId] || { icon: "⚡", shortName: s.shortLabel || s.label };
          return `<option value="${escHtml(s.modelId)}"${L.model === s.modelId ? " selected" : ""}>${escHtml(meta.icon + " " + meta.shortName)}</option>`;
        }),
      )
      .join("");

    const rowsHtml = pageRows.length
      ? pageRows
          .map((it) => {
            const isProv = it.role === "provide";
            const meta = MODEL_META[it.modelId] || { icon: "⚡", shortName: it.modelId };
            const spec = specOf(it.modelId);
            const peerUid = String(it.peerUserId || "").trim();
            const peerName = it.peerNickname || peerUid || (isProv ? T("远端用户") : T("云端节点"));
            const fav = isPeerFavorite(peerUid);
            const ts = Number(it.finishedAt || it.startedAt) || 0;
            const amt = calcLedgerRecordDelta(it);
            const settled = it.status === "completed" || (it.status === "cancelled" && it.forfeited);
            const bd = it.billingDetail || {};
            const baseCoins = Number(bd.baseCoins) || 0;
            const addons = addonLabelsForRecord(it);
            const relayBytes = Number(it.relayBytes) || 0;
            const relayCoins = Number(it.relayCoins) || 0;
            const relayMbTxt = relayBytes > 0 ? (relayBytes / (1024 * 1024)).toFixed(2) + " MB" : "";
            const unitTxt = Number(it.units) > 0 && it.unitLabel ? `${formatNumTrim(it.units)} ${it.unitLabel}` : it.skuId || "—";

            const stCls = it.status === "completed" ? "ok" : it.status === "cancelled" ? "warn" : "bad";
            const stLabel =
              it.status === "completed"
                ? T("已完成")
                : it.providerCancelled
                  ? T("主动取消(失败)")
                  : it.status === "cancelled"
                    ? it.forfeited
                      ? isProv
                        ? T("对方取消(已赔付)")
                        : T("中途取消(扣费)")
                      : T("已取消(退回)")
                    : T("失败");

            const coinDisplayHtml = settled
              ? amt > 0
                ? `<div style="font-size:13.5px;font-weight:700;color:${isProv ? "var(--ef-ok,var(--green))" : "var(--orange,#f59e0b)"}">${isProv ? "+" : "-"}${coinBadgeHtml(amt)}</div>`
                : `<div style="color:var(--ef-ok,var(--green));font-weight:700">${escHtml(T("免费 (0)"))}</div>`
              : `<div class="cmp-muted">${it.totalCoins > 0 ? T("已全额退回") : T("未扣费")}</div>`;

            return (
              `<tr>` +
              `  <td class="cmp-hist-mono">` +
              `    <div style="color:var(--ink);font-weight:600">${escHtml(fmtHistTime(ts))}</div>` +
              `    <div class="cmp-hist-sub">${escHtml(T("耗时"))} ${escHtml(fmtHistDuration(it.durationMs))} · ${it.transport === "webrtc" ? "P2P直连" : it.transport === "relay" ? T("加密中转") : "—"}</div>` +
              `    <div class="cmp-hist-sub" title="${escHtml(it.id)}">ID: ${escHtml(String(it.id || "").slice(0, 14))}</div>` +
              `  </td>` +
              `  <td>` +
              `    <div class="cmp-hist-model">` +
              `      <span class="cmp-ledger-dir-tag ${isProv ? "in" : "out"}">${isProv ? T("▲ 收入") : T("▼ 支出")}</span>` +
              `      <span>${meta.icon}</span>` +
              `      <strong>${escHtml((spec && spec.label) || meta.shortName)}</strong>` +
              `    </div>` +
              `    <div class="cmp-hist-sub">${escHtml(T("用量"))}: ${escHtml(unitTxt)}${it.deviceName ? ` · ${escHtml(it.deviceName)}` : ""}</div>` +
              `  </td>` +
              `  <td>` +
              `    <div style="font-weight:600">${escHtml(peerName)}</div>` +
              (peerUid
                ? `<div class="cmp-hist-sub cmp-hist-mono" style="display:flex;align-items:center;gap:5px">` +
                  `  <span>UID: ${escHtml(peerUid)}</span>` +
                  `  <button type="button" class="cmp-btn sm ghost" style="padding:0 5px;font-size:10px;height:18px" data-ledger-copy="${escHtml(peerUid)}">${escHtml(T("复制"))}</button>` +
                  `</div>` +
                  `<button type="button" class="cmp-ledger-fav-btn${fav ? " is-fav" : ""}" data-ledger-fav="${escHtml(peerUid)}" title="${escHtml(fav ? T("取消收藏该用户") : T("收藏该算力用户"))}">` +
                  `  ${fav ? "★ " + escHtml(T("已收藏")) : "☆ " + escHtml(T("收藏用户"))}` +
                  `</button>`
                : "") +
              `  </td>` +
              `  <td>` +
              `    <div style="font-size:11.5px;color:var(--ink)">` +
              (it.ruleName ? `<span class="cmp-ledger-chip">${escHtml(T("规则"))}: ${escHtml(it.ruleName)}</span> ` : "") +
              (baseCoins > 0 ? `<span class="cmp-ledger-chip">${escHtml(T("基准"))}: ${formatCoins(baseCoins)}/${escHtml(it.unitLabel || T("次"))}</span>` : "") +
              `    </div>` +
              `    <div class="cmp-ledger-chips">` +
              formatParamChipsHtml(it) +
              addons.map((a) => `<span class="cmp-ledger-chip addon">+ ${escHtml(a)}</span>`).join("") +
              (relayBytes > 0
                ? `<span class="cmp-ledger-chip relay">${escHtml(T("中转"))} ${escHtml(relayMbTxt)}${relayCoins > 0 ? ` (-${formatCoins(relayCoins)})` : ""}</span>`
                : "") +
              `    </div>` +
              `  </td>` +
              `  <td style="white-space:nowrap">` +
              `    ${coinDisplayHtml}` +
              `    <div style="margin-top:4px"><span class="cmp-pill ${stCls}">${escHtml(stLabel)}</span></div>` +
              (() => {
                const errRaw = String(it.error || "").trim();
                if (!errRaw) return "";
                const errDisp = humanizeComputeError(errRaw);
                const errCopy = errDisp && errDisp !== errRaw ? `${errDisp}\n原始错误: ${errRaw}` : errRaw;
                return `<div class="cmp-hist-err cmp-hist-copy" data-err="${escHtml(errCopy)}" title="${escHtml(T("点击复制完整报错") + "：" + errCopy)}">${escHtml(errDisp)}</div>`;
              })() +
              `  </td>` +
              `</tr>`
            );
          })
          .join("")
      : `<tr><td colspan="5" class="cmp-hist-empty">${escHtml(T("暂无符合条件的算力调用记录"))}</td></tr>`;

    body.innerHTML =
      `<div class="cmp-ledger-kpis">` +
      `  <div class="cmp-ledger-kpi income">` +
      `    <span class="cmp-ledger-kpi-lbl">${escHtml(T("今日算力收入 (05:00起)"))}</span>` +
      `    <div class="cmp-ledger-kpi-val" style="color:var(--ef-ok,var(--green))">+${coinBadgeHtml(sum.todayIncome)}</div>` +
      `    <span class="cmp-ledger-kpi-sub">${escHtml(T("自"))} ${escHtml(fmtHistTime(sum.boundaryMs))}</span>` +
      `  </div>` +
      `  <div class="cmp-ledger-kpi expense">` +
      `    <span class="cmp-ledger-kpi-lbl">${escHtml(T("今日算力支出 (05:00起)"))}</span>` +
      `    <div class="cmp-ledger-kpi-val" style="color:var(--orange,#f59e0b)">-${coinBadgeHtml(sum.todayExpense)}</div>` +
      `    <span class="cmp-ledger-kpi-sub">${escHtml(T("今日总调用"))} ${sum.todayCount} ${escHtml(T("次"))}</span>` +
      `  </div>` +
      `  <div class="cmp-ledger-kpi accent">` +
      `    <span class="cmp-ledger-kpi-lbl">${escHtml(T("今日净收益"))}</span>` +
      `    <div class="cmp-ledger-kpi-val" style="color:${sum.todayNet >= 0 ? "var(--ef-ok,var(--green))" : "var(--orange,#f59e0b)"}">${sum.todayNet >= 0 ? "+" : "-"}${coinBadgeHtml(Math.abs(sum.todayNet))}</div>` +
      `    <span class="cmp-ledger-kpi-sub">${escHtml(T("每日 05:00 自动归零"))}</span>` +
      `  </div>` +
      `  <div class="cmp-ledger-kpi income">` +
      `    <span class="cmp-ledger-kpi-lbl">${escHtml(T("历史累计总收入"))}</span>` +
      `    <div class="cmp-ledger-kpi-val" style="color:var(--ef-ok,var(--green))">+${coinBadgeHtml(sum.totalIncome)}</div>` +
      `    <span class="cmp-ledger-kpi-sub">${escHtml(T("提供服务"))} ${sum.incomeCount} ${escHtml(T("次"))}</span>` +
      `  </div>` +
      `  <div class="cmp-ledger-kpi expense">` +
      `    <span class="cmp-ledger-kpi-lbl">${escHtml(T("历史累计总支出"))}</span>` +
      `    <div class="cmp-ledger-kpi-val" style="color:var(--orange,#f59e0b)">-${coinBadgeHtml(sum.totalExpense)}</div>` +
      `    <span class="cmp-ledger-kpi-sub">${escHtml(T("租用算力"))} ${sum.expenseCount} ${escHtml(T("次"))}${sum.totalRelayCoins > 0 ? ` · ${escHtml(T("含中转"))} ${formatCoins(sum.totalRelayCoins)}` : ""}</span>` +
      `  </div>` +
      `  <div class="cmp-ledger-kpi accent">` +
      `    <span class="cmp-ledger-kpi-lbl">${escHtml(T("累计净收支 & 成功率"))}</span>` +
      `    <div class="cmp-ledger-kpi-val" style="color:var(--ef-signal,var(--cyan))">${sum.totalNet >= 0 ? "+" : "-"}${formatCoins(Math.abs(sum.totalNet))} <span style="font-size:12px;color:var(--muted)">/ ${sum.successRate}%</span></div>` +
      `    <span class="cmp-ledger-kpi-sub">${escHtml(T("永久保留全部"))} ${sum.totalCount} ${escHtml(T("条记录"))}</span>` +
      `  </div>` +
      `</div>` +
      (sum.byModel.length ? `<div class="cmp-ledger-models">${modelChipsHtml}</div>` : "") +
      `<div class="cmp-ledger-toolbar">` +
      `  <div class="cmp-ledger-filters">` +
      `    <button type="button" class="cmp-btn sm${L.direction === "all" ? " primary" : ""}" data-ledger-dir="all">${escHtml(T("全部"))}</button>` +
      `    <button type="button" class="cmp-btn sm${L.direction === "provide" ? " primary" : ""}" data-ledger-dir="provide">${escHtml(T("▲ 收入(提供)"))}</button>` +
      `    <button type="button" class="cmp-btn sm${L.direction === "rent" ? " primary" : ""}" data-ledger-dir="rent">${escHtml(T("▼ 支出(租用)"))}</button>` +
      `    <select id="cmpLedgerModelSel">${modelOptionsHtml}</select>` +
      `    <select id="cmpLedgerStatusSel">` +
      `      <option value="all"${L.status === "all" ? " selected" : ""}>${escHtml(T("全部状态"))}</option>` +
      `      <option value="completed"${L.status === "completed" ? " selected" : ""}>${escHtml(T("已完成"))}</option>` +
      `      <option value="failed"${L.status === "failed" ? " selected" : ""}>${escHtml(T("失败"))}</option>` +
      `      <option value="cancelled"${L.status === "cancelled" ? " selected" : ""}>${escHtml(T("已取消"))}</option>` +
      `    </select>` +
      `    <input type="text" id="cmpLedgerSearch" style="width:220px" value="${escHtml(L.search)}" placeholder="${escHtml(T("搜模型 / 用户 / UID / 参数 / 规则…"))}" />` +
      `  </div>` +
      `  <div class="cmp-ledger-prune">` +
      `    <span style="font-size:11px;color:var(--muted)">${escHtml(T("清理早于:"))}</span>` +
      `    <button type="button" class="cmp-btn sm ghost" data-prune-days="7">7${escHtml(T("天前"))}</button>` +
      `    <button type="button" class="cmp-btn sm ghost" data-prune-days="30">30${escHtml(T("天前"))}</button>` +
      `    <button type="button" class="cmp-btn sm ghost" data-prune-days="90">90${escHtml(T("天前"))}</button>` +
      `    <input type="datetime-local" id="cmpLedgerPruneInput" value="${escHtml(L.pruneBeforeIso)}" />` +
      `    <button type="button" class="cmp-btn sm danger" id="cmpLedgerPruneBtn">${escHtml(T("清空此时间之前"))}</button>` +
      `  </div>` +
      `</div>` +
      `<div class="cmp-ledger-table-wrap">` +
      `  <table class="cmp-ledger-table">` +
      `    <thead><tr>` +
      `      <th>${escHtml(T("时间 / 耗时 / 通道"))}</th>` +
      `      <th>${escHtml(T("方向 & 模型"))}</th>` +
      `      <th>${escHtml(T("对端用户 & 收藏"))}</th>` +
      `      <th>${escHtml(T("详细参数 & 计费明细"))}</th>` +
      `      <th>${escHtml(T("鲸圆币 & 状态"))}</th>` +
      `    </tr></thead>` +
      `    <tbody>${rowsHtml}</tbody>` +
      `  </table>` +
      `</div>` +
      (filtered.length > L.pageSize
        ? `<div class="cmp-ledger-pager">` +
          `  <span>${escHtml(T("共"))} ${filtered.length} ${escHtml(T("条 · 第"))} ${L.page}/${totalPages} ${escHtml(T("页"))}</span>` +
          `  <div style="display:flex;gap:6px">` +
          `    <button type="button" class="cmp-btn sm" id="cmpLedgerPrev" ${L.page <= 1 ? "disabled" : ""}>← ${escHtml(T("上一页"))}</button>` +
          `    <button type="button" class="cmp-btn sm" id="cmpLedgerNext" ${L.page >= totalPages ? "disabled" : ""}>${escHtml(T("下一页"))} →</button>` +
          `  </div>` +
          `</div>`
        : "");

    if (ftMeta) {
      ftMeta.textContent = `${T("已匹配")} ${filtered.length} / ${sum.totalCount} ${T("条算力调用记录 · 全量持久化存储")}`;
    }

    body.querySelectorAll("[data-ledger-dir]").forEach((btn) => {
      btn.onclick = () => {
        L.direction = btn.getAttribute("data-ledger-dir") || "all";
        L.page = 1;
        renderLedgerModal();
      };
    });
    body.querySelectorAll("[data-ledger-model]").forEach((btn) => {
      btn.onclick = () => {
        const mid = btn.getAttribute("data-ledger-model") || "";
        L.model = L.model === mid ? "" : mid;
        L.page = 1;
        renderLedgerModal();
      };
    });
    const mSel = body.querySelector("#cmpLedgerModelSel");
    if (mSel) {
      mSel.onchange = () => {
        L.model = mSel.value || "";
        L.page = 1;
        renderLedgerModal();
      };
    }
    const sSel = body.querySelector("#cmpLedgerStatusSel");
    if (sSel) {
      sSel.onchange = () => {
        L.status = sSel.value || "all";
        L.page = 1;
        renderLedgerModal();
      };
    }
    const sInp = body.querySelector("#cmpLedgerSearch");
    if (sInp) {
      sInp.oninput = () => {
        L.search = sInp.value;
        L.page = 1;
        renderLedgerModal();
      };
    }
    body.querySelectorAll("[data-ledger-copy]").forEach((btn) => {
      btn.onclick = () => {
        const uid = btn.getAttribute("data-ledger-copy") || "";
        if (typeof appClipboardCopy === "function") {
          appClipboardCopy(uid, T("已复制 UID") + ": " + uid);
        }
      };
    });
    body.querySelectorAll(".cmp-hist-copy[data-err]").forEach((copyEl) => {
      copyEl.onclick = async () => {
        const text = copyEl.getAttribute("data-err") || "";
        if (!text) return;
        const okMsg = T("已复制完整报错日志");
        if (typeof appClipboardCopy === "function") {
          appClipboardCopy(text, okMsg);
        } else if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
          try { await navigator.clipboard.writeText(text); } catch {}
          if (typeof toast === "function") toast(okMsg, "ok");
        }
      };
    });
    body.querySelectorAll("[data-ledger-fav]").forEach((btn) => {
      btn.onclick = () => toggleLedgerFavorite(btn.getAttribute("data-ledger-fav"));
    });

    const pruneInp = body.querySelector("#cmpLedgerPruneInput");
    if (pruneInp) {
      pruneInp.onchange = () => {
        L.pruneBeforeIso = pruneInp.value;
      };
    }
    body.querySelectorAll("[data-prune-days]").forEach((btn) => {
      btn.onclick = () => {
        const days = Number(btn.getAttribute("data-prune-days")) || 30;
        L.pruneBeforeIso = formatDateTimeLocalValue(Date.now() - days * 86400 * 1000);
        if (pruneInp) pruneInp.value = L.pruneBeforeIso;
      };
    });
    const pruneBtn = body.querySelector("#cmpLedgerPruneBtn");
    if (pruneBtn) {
      pruneBtn.onclick = async () => {
        const val = (pruneInp && pruneInp.value) || L.pruneBeforeIso;
        const ts = val ? new Date(val).getTime() : NaN;
        if (!Number.isFinite(ts) || ts <= 0) {
          if (typeof toast === "function") toast(T("请先选择有效的截止日期时间"), "warn");
          return;
        }
        L.pruneBeforeIso = val;
        const toDel = sum.all.filter((x) => (Number(x && (x.finishedAt || x.startedAt)) || 0) < ts).length;
        if (toDel === 0) {
          if (typeof toast === "function") toast(T("该时间之前没有需要清空的记录"), "ok");
          return;
        }
        const confirmed = await openConfirmPruneLedgerModal(ts, toDel);
        if (!confirmed) return;
        if (window.api && typeof window.api.computePruneHistoryBefore === "function") {
          const res = await window.api.computePruneHistoryBefore({ beforeTs: ts, role: "all" });
          if (res && res.ok) {
            state.history.provide = Array.isArray(res.provide) ? res.provide : [];
            state.history.rent = Array.isArray(res.rent) ? res.rent : [];
            if (res.hasUsedCompute !== undefined) state.history.hasUsedCompute = !!res.hasUsedCompute;
            paintFooterLedger();
            renderLedgerModal();
            if (typeof toast === "function") toast(`${T("已清空")} ${res.removedCount} ${T("条历史记录")}`, "ok");
          }
        }
      };
    }

    const prevBtn = body.querySelector("#cmpLedgerPrev");
    if (prevBtn) prevBtn.onclick = () => { L.page = Math.max(1, L.page - 1); renderLedgerModal(); };
    const nextBtn = body.querySelector("#cmpLedgerNext");
    if (nextBtn) nextBtn.onclick = () => { L.page = Math.min(totalPages, L.page + 1); renderLedgerModal(); };

    body.scrollTop = prevScrollTop;
    if (focusId) {
      const nextEl = body.querySelector("#" + focusId);
      if (nextEl && document.activeElement !== nextEl) {
        try { nextEl.focus({ preventScroll: true }); } catch {}
        if (focusPos && typeof nextEl.setSelectionRange === "function") {
          try { nextEl.setSelectionRange(focusPos[0], focusPos[1]); } catch {}
        }
      }
    }
  }

  function openModal(tab) {
    if (tab === "distribute" || tab === "rent" || tab === "market") {
      state.activeTab = tab;
    }
    const wrap = ensureModal();
    wrap.hidden = false;
    wrap.setAttribute("aria-hidden", "false");
    paintHeader();
    renderBody();
    refreshAll();
  }

  function init() {
    const btn = document.getElementById("btnCompute");
    if (btn) btn.addEventListener("click", () => openModal());
    const onProvStatus = window.api && (window.api.computeOnProviderStatus || window.api.onComputeStatus);
    if (typeof onProvStatus === "function") {
      unsubStatus = onProvStatus((st) => {
        const prevRunning = !!(state.provider && state.provider.running);
        const prevActiveId = (state.provider && state.provider.activeJob && state.provider.activeJob.jobId) || "";
        const prevDrainingStop = !!(state.provider && state.provider.running && state.provider.draining && state.provider.stopAfterCurrent);
        const prevCleaningUp = !!(state.provider && state.provider.cleaningUp);
        state.provider = st;
        const nextRunning = !!(st && st.running);
        const nextActiveId = (st && st.activeJob && st.activeJob.jobId) || "";
        const nextDrainingStop = !!(st && st.running && st.draining && st.stopAfterCurrent);
        const nextCleaningUp = !!(st && st.cleaningUp);
        if (prevDrainingStop && !nextRunning) {
          if (typeof toast === "function") {
            toast(T("当前分发任务已完成，算力分发已自动关闭"), "ok");
          }
          refreshHistory();
        }
        paintTopbarBadge();
        if (modalEl && !modalEl.hidden) {
          paintHeader();
          /* 用户正在模态框输入框打字时，避免 15s 心跳重绘打断焦点；同结构态仅就地更新显存读数与胶囊，不重置滚动 */
          const ae = document.activeElement;
          const typingInModal = !!(ae && modalEl.contains(ae) && /^(INPUT|TEXTAREA|SELECT)$/i.test(ae.tagName));
          if (state.activeTab === "distribute" && !typingInModal) {
            if (
              prevRunning === nextRunning &&
              prevActiveId === nextActiveId &&
              prevDrainingStop === nextDrainingStop &&
              prevCleaningUp === nextCleaningUp &&
              patchDistributeLiveStatus()
            ) {
              return;
            }
            renderBody();
          }
        }
      });
    }
    const onJobProg = window.api && (window.api.computeOnJobProgress || window.api.onComputeProgress);
    if (typeof onJobProg === "function") {
      unsubProgress = onJobProg((ev) => {
        if (!ev || !ev.nodeId) return;
        const cur = activeCloudJobs.get(ev.nodeId);
        if (cur) {
          if (ev.jobId) cur.jobId = String(ev.jobId);
          if (ev.stage) cur.stage = String(ev.stage);
          if (ev.pct != null && Number.isFinite(Number(ev.pct))) cur.pct = Number(ev.pct);
          if (ev.acceptedAt) cur.acceptedAt = Number(ev.acceptedAt);
          if (ev.timeoutLosslessMs) cur.timeoutLosslessMs = Number(ev.timeoutLosslessMs);
          if (ev.pricing && Number.isFinite(Number(ev.pricing.totalCoins))) {
            cur.totalCoins = Number(ev.pricing.totalCoins);
          }
          paintHostHud();
        }
        const fn = progressListeners.get(ev.nodeId);
        if (fn) {
          try {
            fn(ev);
          } catch {}
        }
      });
    }
    if (window.api && typeof window.api.computeOnHistoryUpdated === "function") {
      window.api.computeOnHistoryUpdated((h) => {
        if (!h || typeof h !== "object") return;
        if (Array.isArray(h.provide)) state.history.provide = h.provide;
        if (Array.isArray(h.rent)) state.history.rent = h.rent;
        state.history.hasUsedCompute = !!(
          h.hasUsedCompute ||
          state.history.provide.length > 0 ||
          state.history.rent.length > 0
        );
        paintFooterLedger();
        if (ledgerModalEl && !ledgerModalEl.hidden) renderLedgerModal();
        if (
          modalEl &&
          !modalEl.hidden &&
          ((state.activeTab === "distribute" && state.distributeView === "history") ||
            (state.activeTab === "rent" && state.rentView === "history"))
        ) {
          renderBody();
        }
      });
    }
    if (window.api && typeof window.api.computeOnRelayConfirmPrompt === "function") {
      window.api.computeOnRelayConfirmPrompt(async (info) => {
        if (!info || !info.reqId) return;
        const ans = await enqueuePicker(async () => {
          const curPol = state.config && state.config.rentConfig && state.config.rentConfig.relayPolicy;
          if (curPol === "auto") return { allow: true, rememberAuto: false };
          if (curPol === "deny") return { allow: false, rememberAuto: false };
          return await openRelayConfirmModal(info);
        });
        if (ans && ans.rememberAuto && state.config && state.config.rentConfig) {
          state.config.rentConfig.relayPolicy = "auto";
        }
        try {
          await window.api.computeReplyRelayConfirm({
            reqId: info.reqId,
            allow: !!(ans && ans.allow),
            rememberAuto: !!(ans && ans.rememberAuto),
          });
        } catch {}
      });
    }
    refreshConfig();
    refreshHistory();
    paintFooterLedger();
    setInterval(() => {
      const curB = getDailyResetBoundaryMs(Date.now());
      if (ledgerLastBoundaryMs && curB !== ledgerLastBoundaryMs) {
        paintFooterLedger();
        if (ledgerModalEl && !ledgerModalEl.hidden) renderLedgerModal();
      }
    }, 60000);
  }

  window.MTNodeCompute = {
    openModal,
    closeModal,
    openLedgerModal,
    closeLedgerModal,
    paintFooterLedger,
    getDailyResetBoundaryMs,
    refreshAll,
    resolveTargetFor,
    getRentModeLabel,
    runNodeWithCloud,
    runRemote: runNodeWithCloud,
    getActiveCloudJob,
    cancelCloudNodeJob,
    confirmAndProviderCancelJob,
    gracefulStopProvider,
    confirmAndProviderStop,
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
