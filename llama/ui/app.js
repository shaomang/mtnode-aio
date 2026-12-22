"use strict";

const api = window.llamaApi;
if (!api) {
  document.body.innerHTML = "<p style='color:#ff5f56;padding:16px'>llamaApi unavailable</p>";
}

const $ = (id) => document.getElementById(id);

const state = {
  nav: "explore",
  apiUp: false,
  apiKey: "",
  apiBase: "",
  installDir: "",
  running: false,
  installed: false,
  startBusy: false,
  hardware: null,
  engineDevices: [],
  gpuReady: true,
  activeBackend: "llama.cpp",
  backends: null,
  strataState: null,
  switchingBackend: false,
  lastDeployedSig: "",
  exploreItems: [],
  exploreSource: "auto",
  exploreTab: "staff",
  exploreSize: "",
  exploreFitOnly: false,
  exploreSelectedId: "",
  exploreOptionsMap: {},
  exploreLoading: false,
  exploreOptionsLoading: false,
  exploreError: "",
  localModels: [],
  localSelectedId: "",
  localFilter: "",
  deployBusyIds: new Set(),
  downloads: [],
  dlFilter: "all",
  completedNotified: new Set(),
  testResults: {},
  confirmResolve: null,
};

let toastTimer = null;
function showToast(msg, kind) {
  const el = $("hudToast");
  if (!el) return;
  el.textContent = String(msg || "");
  el.className = "hud-toast show" + (kind === "err" ? " err" : kind === "ok" ? " ok" : "");
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.remove("show");
  }, 3400);
}

function logLine(s) {
  if (api && api.log) api.log(s);
}

function fmtBytes(n) {
  const x = Number(n) || 0;
  if (x <= 0) return "—";
  if (x >= 1024 ** 3) return (x / 1024 ** 3).toFixed(2) + " GB";
  if (x >= 1024 ** 2) return (x / 1024 ** 2).toFixed(1) + " MB";
  if (x >= 1024) return Math.round(x / 1024) + " KB";
  return x + " B";
}

function fmtSpeed(bps) {
  const x = Number(bps) || 0;
  if (x <= 0) return "—";
  if (x >= 1024 ** 2) return (x / 1024 ** 2).toFixed(1) + " MB/s";
  if (x >= 1024) return Math.round(x / 1024) + " KB/s";
  return Math.round(x) + " B/s";
}

function fmtEta(sec) {
  const s = Number(sec);
  if (!Number.isFinite(s) || s <= 0) return "";
  if (s < 60) return Math.round(s) + "s";
  const m = Math.floor(s / 60);
  const rem = Math.round(s % 60);
  return m + "m" + (rem ? rem + "s" : "");
}

function fmtNum(n) {
  const x = Number(n);
  if (!Number.isFinite(x) || x <= 0) return "0";
  if (x >= 1000000) return (x / 1000000).toFixed(1) + "M";
  if (x >= 1000) return (x / 1000).toFixed(1) + "K";
  return String(x);
}

function copyText(text, label) {
  const val = String(text || "");
  if (!val) return;
  if (api && api.copyText) {
    api.copyText(val).then((r) => {
      if (r && r.ok) showToast((label || "内容") + "已复制", "ok");
      else showToast("复制失败", "err");
    });
    return;
  }
  try {
    navigator.clipboard.writeText(val);
    showToast((label || "内容") + "已复制", "ok");
  } catch {
    showToast("复制失败", "err");
  }
}

/* ── Persistent Confirm Modal (NO click-outside close) ── */
function askConfirm(title, body, okLabel, danger) {
  return new Promise((resolve) => {
    state.confirmResolve = resolve;
    $("confirmTitle").textContent = title || "确认操作";
    $("confirmBody").textContent = body || "";
    const okBtn = $("confirmOkBtn");
    okBtn.textContent = okLabel || "确认";
    okBtn.className = danger ? "pk-btn pk-btn-danger pk-btn-sm" : "pk-btn pk-btn-primary pk-btn-sm";
    $("confirmModal").classList.add("show");
  });
}

function closeConfirm(result) {
  $("confirmModal").classList.remove("show");
  const fn = state.confirmResolve;
  state.confirmResolve = null;
  if (typeof fn === "function") fn(!!result);
}

$("confirmCloseX").onclick = () => closeConfirm(false);
$("confirmCancelBtn").onclick = () => closeConfirm(false);
$("confirmOkBtn").onclick = () => closeConfirm(true);

function openApiModal() {
  $("apiBaseText").textContent = state.apiBase || "服务未启动（启动后为 http://127.0.0.1:8765/v1）";
  $("apiKeyText").textContent = state.apiKey || "—";
  $("installDirText").textContent = state.installDir || "未配置";
  $("apiModal").classList.add("show");
}
function closeApiModal() {
  $("apiModal").classList.remove("show");
}
$("btnApi").onclick = () => openApiModal();
$("apiModalClose").onclick = () => closeApiModal();
$("apiModalOk").onclick = () => closeApiModal();
$("btnCopyBase").onclick = () => copyText(state.apiBase, "API Base URL");
$("btnCopyKey").onclick = () => copyText(state.apiKey, "API Key");

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if ($("confirmModal").classList.contains("show")) closeConfirm(false);
    else if ($("apiModal").classList.contains("show")) closeApiModal();
  }
});

/* ── API Fetch Wrapper ── */
async function apiCall(path, method, body, needKey) {
  const r = await api.apiFetch({
    path,
    method: method || "GET",
    body,
    apiKey: needKey === false ? "" : state.apiKey,
  });
  if (!r || !r.ok) {
    const detail = (r && r.json && (r.json.detail || r.json.error)) || (r && r.error) || "request_failed";
    throw new Error(String(detail));
  }
  return r.json || {};
}

/* ── Theme & Telemetry ── */
function applyTheme(theme) {
  const valid = new Set([
    "industrial", "dsh", "endfield", "light", "skeuo-dark", "skeuo-light",
    "glass-dark", "glass-light", "ink-dark", "ink-light",
    "brutal-dark", "brutal-light", "prism",
  ]);
  const raw = String(theme || "").trim();
  const t = valid.has(raw) ? raw : "endfield";
  const mode = t === "light" || t.endsWith("-light") ? "light" : "dark";
  const skin = t.startsWith("skeuo-") ? "skeuo"
    : t.startsWith("glass-") ? "glass"
    : t.startsWith("ink-") ? "ink"
    : t.startsWith("brutal-") ? "brutal"
    : t === "prism" ? "prism"
    : "ef";
  document.documentElement.setAttribute("data-theme", t);
  document.documentElement.setAttribute("data-theme-mode", mode);
  document.documentElement.setAttribute("data-theme-skin", skin);
  document.documentElement.style.colorScheme = mode;
}

function applyHardware(hw, gpuOnly) {
  const gpu = (hw && hw.gpu) || gpuOnly || null;
  if (gpu && gpu.memTotalMb) {
    const usedGb = (gpu.memUsedMb / 1024).toFixed(1);
    const totGb = (gpu.memTotalMb / 1024).toFixed(1);
    const pct = Math.round(gpu.memPct || (gpu.memUsedMb / gpu.memTotalMb) * 100);
    $("gpuTxt").textContent = `${usedGb}/${totGb}G`;
    $("gpuBar").style.width = Math.max(0, Math.min(100, pct)) + "%";
  } else if (gpu && gpu.memTotal) {
    const usedGb = (gpu.memUsed / 1024).toFixed(1);
    const totGb = (gpu.memTotal / 1024).toFixed(1);
    const pct = Math.round(gpu.memPct || (gpu.memUsed / gpu.memTotal) * 100);
    $("gpuTxt").textContent = `${usedGb}/${totGb}G`;
    $("gpuBar").style.width = Math.max(0, Math.min(100, pct)) + "%";
  } else {
    $("gpuTxt").textContent = "无独显";
    $("gpuBar").style.width = "0%";
  }

  const ram = hw && hw.ram;
  if (ram && ram.totalGb) {
    $("ramTxt").textContent = `${ram.usedGb.toFixed(1)}/${ram.totalGb.toFixed(0)}G`;
    $("ramBar").style.width = Math.max(0, Math.min(100, ram.pct || 0)) + "%";
  }

  const disk = hw && hw.disk;
  if (disk && disk.freeGb != null) {
    $("diskTxt").textContent = `${disk.freeGb} GB 可用`;
  }
}

function fitTagHtml(fit) {
  const f = fit || {};
  const st = f.state || "unknown";
  if (st === "full_gpu") return '<span class="tag ok" title="' + escapeAttr(f.detail || "") + '">可完全载入 GPU</span>';
  if (st === "hybrid_gpu_ram") return '<span class="tag info" title="' + escapeAttr(f.detail || "") + '">' + escapeHtml(f.label || "GPU+内存分层运行") + "</span>";
  if (st === "ssd_spill") return '<span class="tag warn" title="' + escapeAttr(f.detail || "") + '">' + escapeHtml(f.label || "需 SSD 换页") + "</span>";
  if (st === "too_large") {
    return '<span class="tag bad" title="' + escapeAttr(f.detail || "") + '">' + escapeHtml(f.label || "显存不足") + "</span>";
  }
  return '<span class="tag">' + escapeHtml(f.label || "点击查看适配") + "</span>";
}

function backendLabel(b) {
  return b === "strata" ? "Strata" : "llama.cpp";
}

function isStrataInstalled() {
  return !!(state.backends && state.backends.strata && state.backends.strata.installed);
}

function renderBackendUi() {
  const isStrata = state.activeBackend === "strata";
  document.querySelectorAll("#backendSwitch .bs-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.backend === state.activeBackend);
    btn.disabled = !!state.switchingBackend;
  });

  if ($("brandSub")) {
    $("brandSub").textContent = isStrata
      ? "STRATA · GPU+RAM+SSD · MODELSCOPE / HF"
      : "LLAMA.CPP · MODELSCOPE / HF";
  }
  if ($("searchQ")) {
    $("searchQ").placeholder = isStrata
      ? "搜索 Strata 模型（如 Qwen4、Inkling、Qwen3.8-Flash、Hy4）…"
      : "搜索 ModelScope / HF 镜像模型（如 Qwen3、Gemma-4、DeepSeek-R1）…";
  }
  if ($("btnImportGguf")) {
    $("btnImportGguf").textContent = isStrata ? "导入本地 GGUF / .strata…" : "导入本地 GGUF…";
  }

  const banner = $("strataBanner");
  if (!banner) return;
  const sInfo = (state.backends && state.backends.strata) || null;
  const st = state.strataState || (sInfo && sInfo.installState) || null;
  const installed = !!(sInfo ? sInfo.installed : st && st.installed);
  const installing = !!(st && st.installing);

  if (!isStrata || !state.apiUp || (installed && !installing)) {
    banner.hidden = true;
    return;
  }

  banner.hidden = false;
  const progBox = $("strataBannerProg");
  const bar = $("strataBannerBar");
  const pctEl = $("strataBannerPct");
  const btnInst = $("btnStrataInstall");
  const btnCan = $("btnStrataInstallCancel");
  const txt = $("strataBannerText");

  if (installing) {
    const pct = Math.round(Number(st.pct) || 0);
    progBox.hidden = false;
    pctEl.hidden = false;
    bar.style.width = Math.max(0, Math.min(100, pct)) + "%";
    pctEl.textContent = pct + "%" + (st.speedBps ? " · " + fmtSpeed(st.speedBps) : "");
    txt.textContent = st.message || "正在安装 Strata 运行时…";
    btnInst.hidden = true;
    btnCan.hidden = false;
  } else {
    progBox.hidden = true;
    pctEl.hidden = true;
    btnInst.hidden = false;
    btnCan.hidden = true;
    if (st && st.error) {
      btnInst.textContent = "重试安装 Strata";
      txt.textContent = "Strata 安装失败：" + st.error + "（已保留断点，可重试）";
    } else {
      btnInst.textContent = "一键安装 Strata";
      txt.textContent = "Strata 运行时尚未安装（通过国内代理拉取），下载模型前后均可一键安装。";
    }
  }
}

async function switchBackend(target) {
  const b = target === "strata" ? "strata" : "llama.cpp";
  if (state.switchingBackend || state.activeBackend === b) return;
  if (!state.apiUp) {
    state.activeBackend = b;
    state.exploreSelectedId = "";
    state.exploreOptionsMap = {};
    renderBackendUi();
    await Promise.all([loadExplore(), loadLocal()]);
    showToast("已切换界面至 " + backendLabel(b) + "（启动服务后生效）", "ok");
    return;
  }

  const deployed = state.backends
    ? ((state.backends["llama.cpp"] && state.backends["llama.cpp"].runningCount) || 0) +
      ((state.backends.strata && state.backends.strata.runningCount) || 0)
    : 0;
  if (deployed > 0) {
    const ok = await askConfirm(
      "切换推理后端",
      `同一时间仅允许开启一个后端（llama.cpp 与 Strata 互斥）。\n\n切换到 ${backendLabel(b)} 将自动停止当前正在运行的 ${backendLabel(state.activeBackend)} 模型实例并释放显存。\n\n确定切换吗？`,
      "确认切换",
      false,
    );
    if (!ok) return;
  }

  state.switchingBackend = true;
  renderBackendUi();
  try {
    const r = await apiCall("/api/backend/select", "POST", { backend: b });
    state.activeBackend = (r && r.activeBackend) || b;
    state.exploreSelectedId = "";
    state.exploreOptionsMap = {};
    await refreshStatus();
    await Promise.all([loadExplore(), loadLocal(), pollDownloadsOnce()]);
    if (api.syncProvider) api.syncProvider().catch(() => {});
    showToast("已切换至 " + backendLabel(state.activeBackend) + " 后端", "ok");
  } catch (e) {
    showToast("切换后端失败：" + e.message, "err");
  } finally {
    state.switchingBackend = false;
    renderBackendUi();
  }
}

document.querySelectorAll("#backendSwitch .bs-btn").forEach((btn) => {
  btn.onclick = () => switchBackend(btn.dataset.backend);
});

if ($("btnStrataInstall")) {
  $("btnStrataInstall").onclick = async () => {
    if (!state.apiUp) {
      showToast("请先点击顶部「启动服务」", "err");
      return;
    }
    try {
      const r = await apiCall("/api/strata/install", "POST", {});
      if (r && r.state) state.strataState = r.state;
      renderBackendUi();
      showToast("已开始安装 Strata 运行时（走国内加速源）", "ok");
    } catch (e) {
      showToast("发起安装失败：" + e.message, "err");
    }
  };
}

if ($("btnStrataInstallCancel")) {
  $("btnStrataInstallCancel").onclick = async () => {
    try {
      await apiCall("/api/strata/install/cancel", "POST", {});
      await pollStrataInstallOnce();
    } catch (e) {
      showToast("取消失败：" + e.message, "err");
    }
  };
}

async function pollStrataInstallOnce() {
  if (!state.apiUp || !state.strataState || !state.strataState.installing) return;
  try {
    const r = await apiCall("/api/strata/status", "GET", null, false);
    if (r && r.installState) {
      const wasInstalling = !!(state.strataState && state.strataState.installing);
      state.strataState = r.installState;
      if (state.backends && state.backends.strata) {
        Object.assign(state.backends.strata, r);
      }
      renderBackendUi();
      if (wasInstalling && !r.installState.installing) {
        if (r.installed) showToast("Strata 运行时安装完成", "ok");
        await refreshStatus();
        await loadLocal();
      }
    }
  } catch {}
}

function escapeHtml(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function escapeAttr(s) {
  return escapeHtml(s);
}

/* ── Navigation ── */
function switchNav(tab) {
  state.nav = tab;
  document.querySelectorAll(".nav-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.nav === tab);
  });
  document.querySelectorAll(".tab-pane").forEach((p) => {
    p.classList.toggle("active", p.id === "pane-" + tab);
  });
  if (tab === "explore" && !state.exploreItems.length) {
    void loadExplore();
  } else if (tab === "local") {
    void loadLocal();
  } else if (tab === "downloads") {
    renderDownloads();
  } else if (tab === "chat") {
    if (!state.localModels.length && state.apiUp) void loadLocal();
    if (window.llamaChatBox && typeof window.llamaChatBox.onEnter === "function") {
      window.llamaChatBox.onEnter();
    }
  }
}

document.querySelectorAll(".nav-btn").forEach((b) => {
  b.onclick = () => switchNav(b.dataset.nav);
});
$("btnDockOpen").onclick = () => switchNav("downloads");

/* ── Status & Service Controls ── */
async function refreshStatus() {
  try {
    const st = await api.getStatus();
    if (st.theme) applyTheme(st.theme);
    state.installed = !!(st.installed || (st.project && st.project.ready));
    state.running = !!st.running;
    state.apiUp = !!st.apiUp;
    state.installDir = st.installDir || "";
    if (st.apiStatus) {
      state.apiKey = st.apiStatus.apiKey || state.apiKey;
      state.apiBase = st.apiStatus.apiBase || "";
      if (st.apiStatus.hardware) {
        state.hardware = st.apiStatus.hardware;
      }
      if (Array.isArray(st.apiStatus.engineDevices)) {
        state.engineDevices = st.apiStatus.engineDevices;
      }
      if (typeof st.apiStatus.gpuReady === "boolean") {
        state.gpuReady = st.apiStatus.gpuReady;
      } else if (st.apiStatus.hardware && typeof st.apiStatus.hardware.gpuReady === "boolean") {
        state.gpuReady = st.apiStatus.hardware.gpuReady;
      }
      if (st.apiStatus.activeBackend) {
        state.activeBackend = st.apiStatus.activeBackend;
      }
      if (st.apiStatus.backends) {
        state.backends = st.apiStatus.backends;
        if (st.apiStatus.backends.strata && st.apiStatus.backends.strata.installState) {
          state.strataState = st.apiStatus.backends.strata.installState;
        }
      }
      if (Array.isArray(st.apiStatus.downloads)) {
        handleDownloadSnapshot(st.apiStatus.downloads);
      }
    }
    renderBackendUi();
    applyHardware(state.hardware, st.gpu);
    if (window.llamaChatBox && typeof window.llamaChatBox.onStatus === "function") {
      window.llamaChatBox.onStatus();
    }

    const badge = $("svcBadge");
    const txt = badge.querySelector("span");
    if (st.running && st.apiUp) {
      badge.className = "pk-pill is-ok";
      txt.textContent = "运行中";
    } else if (st.running || state.startBusy) {
      badge.className = "pk-pill is-run";
      txt.textContent = "启动中";
    } else {
      badge.className = "pk-pill";
      txt.textContent = "未运行";
    }
    $("btnStart").disabled = !state.installed || st.running || state.startBusy;
    $("btnStop").disabled = !st.running || state.startBusy;
    if ($("btnConsole")) $("btnConsole").classList.toggle("is-on", !!st.logPanelOpen);

    // Loaded instance top bar
    const deployed = (st.apiStatus && Array.isArray(st.apiStatus.deployed) ? st.apiStatus.deployed : [])
      .filter((x) => x && (x.status === "running" || x.status === "starting"));
    const depSig = deployed.map((x) => `${x.modelId}:${x.status}:${x.port}`).join("|");
    if (st.apiUp && depSig !== state.lastDeployedSig) {
      state.lastDeployedSig = depSig;
      void loadLocal();
    }
    const slot = $("loadedSlot");
    const nameEl = $("loadedName");
    const ejectBtn = $("btnEjectTop");
    if (deployed.length) {
      const first = deployed[0];
      slot.classList.add("is-live");
      nameEl.textContent =
        (first.servedName || first.modelId) +
        (first.status === "starting" ? "（加载中…）" : ` · :${first.port}`) +
        (deployed.length > 1 ? ` (+${deployed.length - 1})` : "");
      ejectBtn.style.display = "";
      ejectBtn.onclick = async () => {
        ejectBtn.disabled = true;
        try {
          await apiCall("/api/models/stop", "POST", { modelId: first.modelId });
          await api.syncProvider();
          showToast("已弹出模型 " + (first.servedName || first.modelId), "ok");
          await loadLocal();
          await refreshStatus();
        } catch (e) {
          showToast("弹出失败：" + e.message, "err");
        } finally {
          ejectBtn.disabled = false;
        }
      };
    } else {
      slot.classList.remove("is-live");
      nameEl.textContent = "未加载模型 · 从「我的模型」加载或会话自动拉起";
      ejectBtn.style.display = "none";
    }

    // Root mismatch banner
    const mm = $("rootMismatch");
    if (st.rootConflict) {
      mm.hidden = false;
      $("rootMismatchText").textContent =
        `端口 ${st.port} 正运行另一目录的服务（${st.rootConflict.liveRoot} ≠ ${st.rootConflict.configuredRoot}）`;
    } else {
      mm.hidden = true;
    }

  if (!st.apiUp && Array.isArray(st.localModels)) {
      const filteredLocal = st.localModels.filter((m) => (m.backend || "llama.cpp") === state.activeBackend);
      state.localModels = filteredLocal;
      $("cntLocal").textContent = String(state.localModels.length);
      if (state.nav === "local") renderLocal();
    }
    return st;
  } catch (e) {
    logLine("refreshStatus error: " + e.message);
    return null;
  }
}

$("btnUseOwnPort").onclick = async () => {
  if (!api.resolveRootChoice) return;
  const r = await api.resolveRootChoice("own");
  if (r && r.ok) showToast("已切换到空闲端口 " + r.port + "，请点击启动服务", "ok");
  await refreshStatus();
};
$("btnUseExternal").onclick = async () => {
  if (!api.resolveRootChoice) return;
  const r = await api.resolveRootChoice("external");
  if (r && r.ok) showToast("已改为沿用端口上的现有服务", "ok");
  await refreshStatus();
};

$("btnStart").onclick = async () => {
  if (state.startBusy) return;
  state.startBusy = true;
  $("btnStart").textContent = "启动中…";
  $("btnStart").disabled = true;
  try {
    const r = await api.start();
    if (!r || !r.ok) throw new Error((r && r.error) || "start_failed");
    for (let i = 0; i < 60; i++) {
      const st = await refreshStatus();
      if (st && st.apiUp) break;
      await new Promise((res) => setTimeout(res, 1000));
    }
    await api.syncProvider();
    showToast("本地大模型后端已启动", "ok");
    await Promise.all([loadExplore(), loadLocal(), pollDownloadsOnce()]);
  } catch (e) {
    showToast("启动失败：" + e.message, "err");
  } finally {
    state.startBusy = false;
    $("btnStart").textContent = "启动服务";
    await refreshStatus();
  }
};

$("btnStop").onclick = async () => {
  try {
    await api.stop();
    showToast("服务已停止", "ok");
    await refreshStatus();
  } catch (e) {
    showToast("停止失败：" + e.message, "err");
  }
};

$("btnConsole").onclick = async () => {
  if (!api.toggleLogPanel) return;
  const r = await api.toggleLogPanel();
  if ($("btnConsole")) $("btnConsole").classList.toggle("is-on", !!(r && r.open));
};

/* ── Explore (LM Studio Bionic Discover) ── */
async function loadExplore() {
  if (!state.apiUp) {
    $("exploreList").innerHTML =
      '<div class="notice-box bad"><span>后端管理服务尚未启动，请点击顶部「启动服务」以探索和下载模型。</span><button class="pk-btn pk-btn-primary pk-btn-sm" id="btnInlineStart">启动服务</button></div>';
    const b = $("btnInlineStart");
    if (b) b.onclick = () => $("btnStart").click();
    return;
  }
  state.exploreLoading = true;
  $("exploreList").innerHTML = '<div class="notice-box"><span><span class="spin"></span> 正在从 ModelScope / HF 镜像获取模型目录…</span></div>';

  const params = new URLSearchParams({
    q: ($("searchQ").value || "").trim(),
    source: state.exploreSource,
    tab: state.exploreTab,
    sizeBand: state.exploreSize,
    fitOnly: state.exploreFitOnly ? "true" : "false",
    limit: "40",
    backend: state.activeBackend,
  });
  try {
    const r = await apiCall("/api/explore?" + params.toString(), "GET", null, false);
    state.exploreItems = Array.isArray(r.items) ? r.items : [];
    state.exploreError = r.error || "";
    if (r.hardware) {
      state.hardware = r.hardware;
      applyHardware(r.hardware);
    }
    $("cntExplore").textContent = String(state.exploreItems.length);
    renderExploreList();
    if (state.exploreItems.length && !state.exploreItems.some((x) => x.id === state.exploreSelectedId)) {
      selectExploreModel(state.exploreItems[0]);
    }
  } catch (e) {
    state.exploreError = e.message;
    $("exploreList").innerHTML = `<div class="notice-box bad"><span>搜索失败：${escapeHtml(e.message)}</span><button class="pk-btn pk-btn-sm" id="btnRetryExp">重试</button></div>`;
    const rb = $("btnRetryExp");
    if (rb) rb.onclick = () => loadExplore();
  } finally {
    state.exploreLoading = false;
  }
}

function renderExploreList() {
  const box = $("exploreList");
  box.innerHTML = "";
  if (state.exploreError) {
    const warn = document.createElement("div");
    warn.className = "notice-box";
    warn.innerHTML = `<span>远程提示：${escapeHtml(state.exploreError)}（仍展示本地精选推荐）</span>`;
    box.appendChild(warn);
  }
  if (!state.exploreItems.length) {
    box.innerHTML += '<div class="detail-empty">没有符合当前条件的模型，请调整关键词或放宽显存筛选</div>';
    return;
  }

  const staff = state.exploreItems.filter((x) => x.staffPick);
  const remote = state.exploreItems.filter((x) => !x.staffPick);

  const renderGroup = (title, items) => {
    if (!items.length) return;
    const h = document.createElement("div");
    h.className = "sec-head";
    h.innerHTML = `<span>${escapeHtml(title)}</span><span>${items.length}</span>`;
    box.appendChild(h);
    for (const m of items) {
      const card = document.createElement("div");
      card.className = "m-card" + (state.exploreSelectedId === m.id ? " selected" : "");
      card.onclick = () => selectExploreModel(m);

      const capTags = (m.capabilities || [])
        .slice(0, 3)
        .map((c) => {
          const map = { thinking: "思考", code: "代码", vision: "多模态", tools: "工具" };
          return `<span class="tag">${map[c] || c}</span>`;
        })
        .join("");
      const srcLabel = m.source === "modelscope" ? "MS 魔搭" : m.source === "hf-mirror" ? "HF 镜像" : "HF";
      const dlBadge = m.downloaded ? '<span class="tag ok">已安装</span>' : "";
      const sizeStr = m.sizeGb ? `${m.sizeEstimated ? "~" : ""}${m.sizeGb}G` : "—";
      const relDate = m.releasedAt || m.updatedAt || "";

      card.innerHTML = `
        <div class="m-card-top">
          <div class="m-card-title" title="${escapeAttr(m.id)}">${escapeHtml(m.name || m.id)}</div>
          ${m.staffPick ? '<span class="tag staff">精选</span>' : `<span class="tag ms">${srcLabel}</span>`}
          ${dlBadge}
        </div>
        <div class="m-card-sub">
          <span>${escapeHtml(m.author || "")}</span>
          ${m.params ? `<span>· ${escapeHtml(m.params)}</span>` : ""}
          <span>· ${sizeStr}</span>
          ${relDate ? `<span class="mono" title="发布时间">· ${escapeHtml(relDate)}</span>` : ""}
          <span>· ↓${fmtNum(m.downloads)}</span>
          ${fitTagHtml(m.fit)}
          ${capTags}
        </div>
        ${m.summary ? `<div class="m-card-desc">${escapeHtml(m.summary)}</div>` : ""}
      `;
      box.appendChild(card);
    }
  };

  if (staff.length) renderGroup("精选模型 · STAFF PICKS", staff);
  if (remote.length) renderGroup(staff.length ? "在线搜索结果 · ONLINE" : "模型目录 · ONLINE", remote);
}

async function selectExploreModel(m) {
  state.exploreSelectedId = m.id;
  renderExploreList();
  renderExploreDetail(m, null, true);

  const cached = state.exploreOptionsMap[state.activeBackend + "|" + m.id + "|" + state.exploreSource];
  if (cached) {
    renderExploreDetail(m, cached, false);
    return;
  }

  try {
    const params = new URLSearchParams({
      modelId: m.id,
      msRepo: m.msRepo || m.id,
      hfRepo: m.hfRepo || m.id,
      source: state.exploreSource,
      backend: state.activeBackend,
    });
    const r = await apiCall("/api/explore/options?" + params.toString(), "GET", null, false);
    state.exploreOptionsMap[state.activeBackend + "|" + m.id + "|" + state.exploreSource] = r;
    if (state.exploreSelectedId === m.id) {
      renderExploreDetail(m, r, false);
    }
  } catch (e) {
    if (state.exploreSelectedId === m.id) {
      renderExploreDetail(m, { ok: false, error: e.message, options: [] }, false);
    }
  }
}

function findDownloadFor(repoId, primaryFile) {
  const fname = String(primaryFile || "").split("/").pop();
  return state.downloads.find(
    (d) =>
      d &&
      (d.repoId === repoId || d.modelId === repoId) &&
      (!fname || d.ggufFile === fname) &&
      ["queued", "downloading", "paused", "verifying"].includes(d.status),
  );
}

function renderExploreDetail(m, optResp, loading) {
  const pane = $("exploreDetail");
  const opts = (optResp && optResp.options) || [];
  const recOpt = opts.find((o) => o.recommended) || opts[0];
  const activeArch = (optResp && optResp.arch) || "";
  const archSt = (optResp && optResp.archStatus) || "";
  const srcName =
    (optResp && optResp.source) === "modelscope"
      ? "ModelScope 魔搭（国内直连）"
      : (optResp && optResp.source) === "hf-mirror"
        ? "HF-Mirror 国内镜像"
        : (optResp && optResp.source) || "—";

  let archHtml = "检测中…";
  if (!loading) {
    if (archSt === "confirmed") archHtml = `<span class="tag ok">${escapeHtml(activeArch)} · 引擎兼容</span>`;
    else if (archSt === "unsupported") archHtml = `<span class="tag bad">${escapeHtml(activeArch)} · 引擎不支持</span>`;
    else archHtml = '<span class="tag warn">架构未确认（可尝试下载）</span>';
  }

  const hw = (optResp && optResp.hardware) || state.hardware;
  const gpuInfo = hw && hw.gpu ? `${hw.gpu.name} (${(hw.gpu.memTotalMb / 1024).toFixed(1)} GB VRAM)` : "无 NVIDIA 独显";
  const ramInfo = hw && hw.ram ? `${hw.ram.totalGb.toFixed(0)} GB RAM` : "—";

  let optionsHtml = "";
  if (loading) {
    optionsHtml = '<div class="notice-box"><span><span class="spin"></span> 正在读取仓库 GGUF 量化列表与文件大小…</span></div>';
  } else if (!opts.length) {
    optionsHtml = `<div class="notice-box bad"><span>未找到可用的 GGUF 文件${optResp && optResp.error ? "：" + escapeHtml(optResp.error) : ""}</span></div>`;
  } else {
    optionsHtml = '<div class="quant-list" id="quantListBox"></div>';
  }

  pane.innerHTML = `
    <div class="detail-head">
      <div class="detail-title-row">
        <div class="detail-title">${escapeHtml(m.name || m.id)}</div>
        ${m.staffPick ? '<span class="tag staff">精选推荐</span>' : ""}
      </div>
      <div class="detail-repo">${escapeHtml(m.id)}</div>
      ${m.summary ? `<div class="pk-sub" style="color:var(--ink)">${escapeHtml(m.summary)}</div>` : ""}
      <div class="detail-meta-grid">
        <div class="kv-box"><span>参数量</span><b>${escapeHtml(m.params || "—")}</b></div>
        <div class="kv-box"><span>发布时间</span><b class="mono">${escapeHtml(m.releasedAt || m.updatedAt || "—")}</b></div>
        <div class="kv-box"><span>下载来源</span><b>${escapeHtml(srcName)}</b></div>
        <div class="kv-box"><span>架构兼容</span><b>${archHtml}</b></div>
        <div class="kv-box" style="grid-column:span 2"><span>本机硬件</span><b>${escapeHtml(gpuInfo)} · ${escapeHtml(ramInfo)}</b></div>
      </div>
    </div>

    <div class="sec-head">
      <span>下载选项 · DOWNLOAD OPTIONS (${opts.length} 个量化版本)</span>
      ${recOpt ? `<span>推荐：${escapeHtml(recOpt.quant)}</span>` : ""}
    </div>
    ${optionsHtml}
  `;

  if (!loading && opts.length) {
    const qBox = $("quantListBox");
    for (const o of opts) {
      const row = document.createElement("div");
      row.className = "q-row" + (o.recommended ? " is-rec" : "");

      const dlTask = findDownloadFor(m.id, o.primaryFile);
      const actionDiv = document.createElement("div");
      actionDiv.className = "q-act";

      if (dlTask) {
        const pct = Math.round(Number(dlTask.pct) || 0);
        const btn = document.createElement("button");
        btn.className = "pk-btn pk-btn-sm is-on";
        btn.textContent = dlTask.status === "paused" ? `已暂停 ${pct}%` : `下载中 ${pct}%`;
        btn.onclick = () => switchNav("downloads");
        actionDiv.appendChild(btn);
      } else if (o.downloaded) {
        const btn = document.createElement("button");
        btn.className = "pk-btn pk-btn-sm";
        btn.textContent = "已下载 · 前往加载";
        btn.onclick = () => {
          state.localSelectedId = m.id;
          switchNav("local");
        };
        actionDiv.appendChild(btn);
      } else if (archSt === "unsupported") {
        const btn = document.createElement("button");
        btn.className = "pk-btn pk-btn-sm pk-btn-danger";
        btn.disabled = true;
        btn.textContent = "架构不支持";
        actionDiv.appendChild(btn);
      } else {
        const btn = document.createElement("button");
        btn.className = "pk-btn pk-btn-sm " + (o.recommended ? "pk-btn-primary" : "");
        btn.textContent = o.fit && o.fit.state === "too_large" ? "仍要下载" : "下载";
        btn.onclick = () => startQuantDownload(m, o, optResp);
        actionDiv.appendChild(btn);
      }

      const shardsTag = o.shardCount > 1 ? `<span class="tag">${o.shardCount} 分片</span>` : "";
      row.innerHTML = `
        <div class="q-main">
          <div class="q-top">
            <span class="q-name">${escapeHtml(o.quant)}</span>
            ${o.recommended ? '<span class="tag staff">推荐</span>' : ""}
            ${fitTagHtml(o.fit)}
            ${shardsTag}
          </div>
          <div class="q-sub">${escapeHtml(o.desc || "")} · <span class="mono">${escapeHtml(o.fileName || "")}</span></div>
        </div>
        <div class="q-size">${escapeHtml(fmtBytes(o.sizeBytes))}</div>
      `;
      row.appendChild(actionDiv);
      qBox.appendChild(row);
    }
  }
}

async function startQuantDownload(m, opt, optResp) {
  if (opt.fit && opt.fit.state === "too_large") {
    const ok = await askConfirm(
      "硬件显存警告",
      `模型：${m.id} (${opt.quant}, ${fmtBytes(opt.sizeBytes)})\n\n${opt.fit.detail || "此模型的预估内存需求超出了当前可用资源，运行时可能卡顿或失败。"}\n\n确定仍要下载吗？`,
      "仍要下载",
      false,
    );
    if (!ok) return;
  }

  try {
    const r = await apiCall("/api/downloads/start", "POST", {
      modelId: m.id,
      msRepo: (optResp && optResp.msRepo) || m.msRepo || m.id,
      hfRepo: (optResp && optResp.hfRepo) || m.hfRepo || m.id,
      files: opt.files || [opt.primaryFile],
      ggufFile: opt.fileName,
      quant: opt.quant,
      totalBytes: opt.sizeBytes || 0,
      preferredSource: state.exploreSource === "auto" ? "auto" : state.exploreSource,
      kind: "llm",
      backend: state.activeBackend,
      strataFamily: opt.strataFamily || m.strataFamily || "",
      strataModel: opt.strataModel || opt.quant || "",
    });
    showToast(`已加入下载队列：${m.name || m.id} (${opt.quant})`, "ok");
    if (r && r.task) {
      await pollDownloadsOnce();
      const curItem = state.exploreItems.find((x) => x.id === state.exploreSelectedId);
      if (curItem) renderExploreDetail(curItem, optResp, false);
    }
  } catch (e) {
    showToast("发起下载失败：" + e.message, "err");
  }
}

/* Explore Filters */
$("btnSearch").onclick = () => loadExplore();
$("searchQ").addEventListener("keydown", (e) => {
  if (e.key === "Enter") loadExplore();
});
$("sourceSelect").onchange = () => {
  state.exploreSource = $("sourceSelect").value;
  loadExplore();
};
$("fitOnlyChk").onchange = () => {
  state.exploreFitOnly = !!$("fitOnlyChk").checked;
  loadExplore();
};
document.querySelectorAll("#exploreTabs .chip").forEach((c) => {
  c.onclick = () => {
    document.querySelectorAll("#exploreTabs .chip").forEach((x) => x.classList.remove("active"));
    c.classList.add("active");
    state.exploreTab = c.dataset.etab;
    loadExplore();
  };
});
document.querySelectorAll("#sizeChips .chip").forEach((c) => {
  c.onclick = () => {
    document.querySelectorAll("#sizeChips .chip").forEach((x) => x.classList.remove("active"));
    c.classList.add("active");
    state.exploreSize = c.dataset.size || "";
    loadExplore();
  };
});

/* ── My Models (Local Manager + Per-Model Config) ── */
async function loadLocal() {
  try {
    if (state.apiUp && state.apiKey) {
      const r = await apiCall("/api/models?backend=" + encodeURIComponent(state.activeBackend), "GET");
      state.localModels = Array.isArray(r.items) ? r.items : [];
    } else {
      const st = await api.getStatus();
      const raw = Array.isArray(st.localModels) ? st.localModels : [];
      state.localModels = raw.filter((m) => (m.backend || "llama.cpp") === state.activeBackend);
    }
    $("cntLocal").textContent = String(state.localModels.length);
    const totGb = state.localModels.reduce((acc, m) => acc + (Number(m.sizeGb) || 0), 0);
    $("localSummary").textContent = `${state.localModels.length} 个模型 · 共占用 ${totGb.toFixed(1)} GB`;
    renderLocal();
    if (window.llamaChatBox && typeof window.llamaChatBox.onModelsUpdated === "function") {
      window.llamaChatBox.onModelsUpdated();
    }
  } catch (e) {
    showToast("加载本地模型失败：" + e.message, "err");
  }
}

function renderLocal() {
  const list = $("localList");
  list.innerHTML = "";
  const q = (state.localFilter || "").trim().toLowerCase();
  const filtered = state.localModels.filter(
    (m) => !q || String(m.id || "").toLowerCase().includes(q) || String(m.servedName || "").toLowerCase().includes(q),
  );
  if (!filtered.length) {
    list.innerHTML = '<div class="detail-empty">暂无已下载的本地模型，请前往「探索模型」下载或点击「导入本地 GGUF…」</div>';
    $("localDetail").innerHTML = '<div class="detail-empty">选择一个本地模型以配置和启动推理</div>';
    return;
  }
  if (!filtered.some((m) => m.id === state.localSelectedId)) {
    state.localSelectedId = filtered[0].id;
  }

  for (const m of filtered) {
    const card = document.createElement("div");
    card.className = "m-card" + (state.localSelectedId === m.id ? " selected" : "");
    card.onclick = () => {
      state.localSelectedId = m.id;
      renderLocal();
    };
    const isRunning = m.status === "running";
    const isStarting = m.status === "starting" || state.deployBusyIds.has(m.id);
    const isFailed = m.status === "failed" || m.status === "dead";
    let pill = '<span class="pk-pill"><i class="pk-dot"></i><span>未加载</span></span>';
    if (isRunning) pill = `<span class="pk-pill is-ok"><i class="pk-dot"></i><span>运行中 :${m.port || ""}</span></span>`;
    else if (isStarting) pill = '<span class="pk-pill is-run"><i class="pk-dot"></i><span>加载中</span></span>';
    else if (isFailed) pill = '<span class="pk-pill is-fail"><i class="pk-dot"></i><span>加载失败</span></span>';

    const quickBtn = document.createElement("button");
    const isStrata = m.backend === "strata";
    const blockedByGpu = isStrata
      ? (!isRunning && !isStrataInstalled())
      : (!isRunning && (!state.gpuReady || (m.fit && m.fit.state === "too_large")));
    quickBtn.className = "pk-btn pk-btn-sm " + (isRunning ? "pk-btn-danger" : "pk-btn-primary");
    quickBtn.textContent = isStarting ? "等待中" : isRunning ? "弹出" : "加载";
    quickBtn.disabled = isStarting || m.archStatus === "unsupported" || !state.apiUp || blockedByGpu;
    quickBtn.onclick = (ev) => {
      ev.stopPropagation();
      if (isRunning) ejectLocalModel(m);
      else deployLocalModel(m);
    };

    card.innerHTML = `
      <div class="m-card-top">
        <div class="m-card-title" title="${escapeAttr(m.id)}">${escapeHtml(m.id.split("/").pop())}</div>
        ${pill}
      </div>
      <div class="m-card-sub">
        ${m.quant ? `<span class="tag">${escapeHtml(m.quant)}</span>` : ""}
        <span>${m.sizeGb ? m.sizeGb + " GB" : fmtBytes(m.sizeBytes)}</span>
        ${m.downloadedDate ? `<span class="mono">· ${escapeHtml(m.downloadedDate)}</span>` : ""}
        ${m.arch ? `<span>· ${escapeHtml(m.arch)}</span>` : ""}
        ${m.hasMmproj ? '<span class="tag ms">视觉</span>' : ""}
        ${fitTagHtml(m.fit)}
      </div>
    `;
    const top = card.querySelector(".m-card-top");
    top.appendChild(quickBtn);
    list.appendChild(card);
  }

  const sel = filtered.find((m) => m.id === state.localSelectedId) || filtered[0];
  if (sel) renderLocalDetail(sel);
}

function renderLocalDetail(m) {
  const pane = $("localDetail");
  const isStrata = m.backend === "strata";
  const cfg = m.config || (isStrata
    ? {
        ctxSize: 32768,
        kvCacheType: "int8",
        vision: "auto",
        parallel: 0,
        idleUnloadMinutes: 0,
        extraArgs: "",
      }
    : {
        ctxSize: 16384,
        gpuLayers: 99,
        flashAttn: "on",
        kvCacheType: "",
        reasoning: "auto",
        idleUnloadMinutes: 0,
        extraArgs: "",
      });
  const isRunning = m.status === "running";
  const isStarting = m.status === "starting" || state.deployBusyIds.has(m.id);
  const served = m.servedName || m.id.split("/").pop().replace(/[.:]/g, "-");
  const testRes = state.testResults[m.id];
  const strataReady = isStrataInstalled();

  const paramsHtml = isStrata
    ? `
      <div class="cfg-item">
        <label><span>上下文长度 (Context Length)</span></label>
        <select id="cfgCtx" class="pk-select">
          <option value="32768" ${Number(cfg.ctxSize) === 32768 ? "selected" : ""}>32,768（推荐）</option>
          <option value="65536" ${Number(cfg.ctxSize) === 65536 ? "selected" : ""}>65,536</option>
          <option value="131072" ${Number(cfg.ctxSize) === 131072 ? "selected" : ""}>131,072</option>
          <option value="262144" ${Number(cfg.ctxSize) === 262144 ? "selected" : ""}>262,144</option>
          <option value="0" ${Number(cfg.ctxSize) === 0 ? "selected" : ""}>默认（自动）</option>
        </select>
      </div>
      <div class="cfg-item">
        <label><span>Strata 硬件调度</span><b class="mono" style="color:var(--cyan2)">GPU + RAM + SSD</b></label>
        <div class="keybox" style="padding:5px 8px;font-size:11px;color:var(--ink)">自动分层调度（NVIDIA / AMD / Intel / Apple）</div>
      </div>
      <div class="cfg-item">
        <label><span>KV 缓存精度 (KV Format)</span></label>
        <select id="cfgKv" class="pk-select">
          <option value="int8" ${!cfg.kvCacheType || cfg.kvCacheType === "int8" ? "selected" : ""}>int8（默认推荐）</option>
          <option value="q4_0" ${cfg.kvCacheType === "q4_0" ? "selected" : ""}>q4_0（节省一半显存）</option>
          <option value="k8v4" ${cfg.kvCacheType === "k8v4" ? "selected" : ""}>k8v4（混合精度）</option>
          <option value="fp16" ${cfg.kvCacheType === "fp16" ? "selected" : ""}>fp16（最高精度）</option>
        </select>
      </div>
      <div class="cfg-item">
        <label><span>视觉读图 (Vision)</span></label>
        <select id="cfgVision" class="pk-select">
          <option value="auto" ${!cfg.vision || cfg.vision === "auto" ? "selected" : ""}>自动（随模型）</option>
          <option value="on" ${cfg.vision === "on" ? "selected" : ""}>开启（智能选设备）</option>
          <option value="gpu" ${cfg.vision === "gpu" ? "selected" : ""}>强制 GPU 编码器</option>
          <option value="cpu" ${cfg.vision === "cpu" ? "selected" : ""}>强制 CPU 编码器</option>
          <option value="off" ${cfg.vision === "off" ? "selected" : ""}>关闭（省显存）</option>
        </select>
      </div>
      <div class="cfg-item">
        <label><span>并发槽位 (Parallel)</span></label>
        <select id="cfgParallel" class="pk-select">
          <option value="0" ${!cfg.parallel || Number(cfg.parallel) === 0 ? "selected" : ""}>自动适配显卡</option>
          <option value="1" ${Number(cfg.parallel) === 1 ? "selected" : ""}>1（单路最高速）</option>
          <option value="2" ${Number(cfg.parallel) === 2 ? "selected" : ""}>2</option>
          <option value="4" ${Number(cfg.parallel) === 4 ? "selected" : ""}>4</option>
        </select>
      </div>
      <div class="cfg-item">
        <label><span>闲置自动卸载 (Idle TTL)</span></label>
        <select id="cfgIdle" class="pk-select">
          <option value="0" ${Number(cfg.idleUnloadMinutes) === 0 ? "selected" : ""}>不自动卸载</option>
          <option value="5" ${Number(cfg.idleUnloadMinutes) === 5 ? "selected" : ""}>闲置 5 分钟卸载</option>
          <option value="15" ${Number(cfg.idleUnloadMinutes) === 15 ? "selected" : ""}>闲置 15 分钟卸载</option>
          <option value="30" ${Number(cfg.idleUnloadMinutes) === 30 ? "selected" : ""}>闲置 30 分钟卸载</option>
        </select>
      </div>
      <div class="cfg-item full">
        <label><span>附加启动参数（可选，如 --tune quick）</span></label>
        <input id="cfgExtra" class="pk-input mono" value="${escapeAttr(cfg.extraArgs || "")}" placeholder="例：--set prefill=65536" />
      </div>
    `
    : `
      <div class="cfg-item">
        <label><span>上下文长度 (Context Length)</span></label>
        <select id="cfgCtx" class="pk-select">
          <option value="0" ${Number(cfg.ctxSize) === 0 ? "selected" : ""}>AutoFit（模型默认）</option>
          <option value="4096" ${Number(cfg.ctxSize) === 4096 ? "selected" : ""}>4,096</option>
          <option value="8192" ${Number(cfg.ctxSize) === 8192 ? "selected" : ""}>8,192</option>
          <option value="16384" ${Number(cfg.ctxSize) === 16384 ? "selected" : ""}>16,384</option>
          <option value="32768" ${Number(cfg.ctxSize) === 32768 ? "selected" : ""}>32,768（推荐 · 适配 MTNode 会话）</option>
          <option value="65536" ${Number(cfg.ctxSize) === 65536 ? "selected" : ""}>65,536</option>
          <option value="131072" ${Number(cfg.ctxSize) === 131072 ? "selected" : ""}>131,072</option>
        </select>
      </div>
      <div class="cfg-item">
        <label><span>GPU 卸载策略</span><b class="mono" style="color:var(--green)">ALL · 仅 GPU</b></label>
        <div class="keybox" style="padding:5px 8px;font-size:11px;color:var(--ink)">${state.engineDevices.length ? escapeHtml(state.engineDevices.map((d) => d.id + ": " + d.name).join(", ")) : "全量 GPU (-ngl all --fit off · 仅 GPU)"}</div>
      </div>
      <div class="cfg-item">
        <label><span>Flash Attention</span></label>
        <select id="cfgFa" class="pk-select">
          <option value="on" ${cfg.flashAttn === "on" ? "selected" : ""}>开启（推荐 · 省显存提速）</option>
          <option value="auto" ${cfg.flashAttn === "auto" ? "selected" : ""}>自动</option>
          <option value="off" ${cfg.flashAttn === "off" ? "selected" : ""}>关闭</option>
        </select>
      </div>
      <div class="cfg-item">
        <label><span>KV Cache 量化</span></label>
        <select id="cfgKv" class="pk-select">
          <option value="" ${!cfg.kvCacheType ? "selected" : ""}>默认 F16（最高精度）</option>
          <option value="q8_0" ${cfg.kvCacheType === "q8_0" ? "selected" : ""}>Q8_0（节省约 45% 上下文显存）</option>
          <option value="q4_0" ${cfg.kvCacheType === "q4_0" ? "selected" : ""}>Q4_0（极限省显存）</option>
        </select>
      </div>
      <div class="cfg-item">
        <label><span>思考模式 (Reasoning)</span></label>
        <select id="cfgReason" class="pk-select">
          <option value="auto" ${cfg.reasoning === "auto" ? "selected" : ""}>自动</option>
          <option value="on" ${cfg.reasoning === "on" ? "selected" : ""}>开启</option>
          <option value="off" ${cfg.reasoning === "off" ? "selected" : ""}>关闭</option>
        </select>
      </div>
      <div class="cfg-item">
        <label><span>闲置自动卸载 (Idle TTL)</span></label>
        <select id="cfgIdle" class="pk-select">
          <option value="0" ${Number(cfg.idleUnloadMinutes) === 0 ? "selected" : ""}>不自动卸载</option>
          <option value="5" ${Number(cfg.idleUnloadMinutes) === 5 ? "selected" : ""}>闲置 5 分钟卸载</option>
          <option value="15" ${Number(cfg.idleUnloadMinutes) === 15 ? "selected" : ""}>闲置 15 分钟卸载</option>
          <option value="30" ${Number(cfg.idleUnloadMinutes) === 30 ? "selected" : ""}>闲置 30 分钟卸载</option>
        </select>
      </div>
      <div class="cfg-item full">
        <label><span>附加启动参数（可选，如 --temp 0.7）</span></label>
        <input id="cfgExtra" class="pk-input mono" value="${escapeAttr(cfg.extraArgs || "")}" placeholder="例：--parallel 2 --temp 0.7" />
      </div>
    `;

  pane.innerHTML = `
    <div class="detail-head">
      <div class="detail-title-row">
        <div class="detail-title">${escapeHtml(m.id)}</div>
        <span class="tag ${isStrata ? "info" : ""}">${isStrata ? "Strata" : "llama.cpp"}</span>
        ${m.quant ? `<span class="tag staff">${escapeHtml(m.quant)}</span>` : ""}
      </div>
      <div class="detail-repo">${escapeHtml(m.path || "")}</div>
      <div class="detail-meta-grid">
        <div class="kv-box"><span>MTNode 会话模型 ID</span><b class="mono">${escapeHtml(served)}</b></div>
        <div class="kv-box"><span>磁盘占用</span><b>${m.sizeGb ? m.sizeGb + " GB" : fmtBytes(m.sizeBytes)}</b></div>
        <div class="kv-box"><span>入库日期</span><b class="mono">${escapeHtml(m.downloadedDate || "—")}</b></div>
        <div class="kv-box"><span>架构${m.hasMmproj ? " / 多模态" : ""}</span><b>${escapeHtml(m.arch || "未确认")}${m.hasMmproj ? " + mmproj" : ""}</b></div>
        <div class="kv-box" style="grid-column:span 2"><span>硬件适配</span><b>${fitTagHtml(m.fit)}</b></div>
      </div>
      ${isStrata && !strataReady ? '<div class="notice-box bad" style="margin-top:6px"><span>Strata 运行时尚未安装，请点击上方「一键安装 Strata」后再加载推理。</span></div>' : ""}
      ${!isStrata && !state.gpuReady ? '<div class="notice-box bad" style="margin-top:6px"><span>未检测到引擎可用的 GPU 设备（--list-devices 为空）。请先在插件卡片点击「重装」修复 CUDA 运行时。</span></div>' : ""}
      ${!isStrata && m.fit && m.fit.state === "too_large" ? `<div class="notice-box bad" style="margin-top:6px"><span>${escapeHtml(m.fit.detail || "显存不足")}</span></div>` : ""}
      ${m.error ? `<div class="notice-box bad" style="margin-top:6px"><span>上次错误：${escapeHtml(m.error)}</span></div>` : ""}
    </div>

    <div class="sec-head">
      <span>加载与推理配置 · LOAD PARAMETERS</span>
      <span>保存后加载生效</span>
    </div>
    <div class="cfg-grid">
      ${paramsHtml}
    </div>

    <div class="pk-row" style="flex-wrap:wrap">
      <button id="btnLocalDeploy" class="pk-btn pk-btn-primary">${isStarting ? "加载中…" : isRunning ? "应用配置并重载" : "加载模型"}</button>
      ${isRunning ? '<button id="btnLocalEject" class="pk-btn pk-btn-danger">弹出释放显存</button>' : ""}
      ${isRunning ? '<button id="btnLocalTest" class="pk-btn">测试推理速度</button>' : ""}
      <button id="btnLocalSaveCfg" class="pk-btn">仅保存配置</button>
      <button id="btnLocalCopyId" class="pk-btn">复制模型 ID</button>
      <button id="btnLocalReveal" class="pk-btn">打开所在位置</button>
      <button id="btnLocalDelete" class="pk-btn pk-btn-danger" style="margin-left:auto">删除模型</button>
    </div>

    ${testRes ? `<div class="notice-box"><span>测试结果：<b>${escapeHtml(testRes.tokPerSec || "—")} tok/s</b> · 延迟 ${testRes.latencyMs}ms · 回复：${escapeHtml(testRes.reply || "")}</span></div>` : ""}
  `;

  const collectCfg = () => isStrata
    ? {
        ctxSize: Number($("cfgCtx").value) || 0,
        kvCacheType: $("cfgKv").value,
        vision: $("cfgVision").value,
        parallel: Number($("cfgParallel").value) || 0,
        idleUnloadMinutes: Number($("cfgIdle").value) || 0,
        extraArgs: $("cfgExtra").value.trim(),
      }
    : {
        ctxSize: Number($("cfgCtx").value) || 0,
        gpuLayers: 999,
        flashAttn: $("cfgFa").value,
        kvCacheType: $("cfgKv").value,
        reasoning: $("cfgReason").value,
        idleUnloadMinutes: Number($("cfgIdle").value) || 0,
        extraArgs: $("cfgExtra").value.trim(),
      };

  $("btnLocalSaveCfg").onclick = async () => {
    try {
      const c = collectCfg();
      await apiCall("/api/models/" + m.id.split("/").map(encodeURIComponent).join("/") + "/config", "PUT", c);
      m.config = c;
      showToast("模型加载配置已保存", "ok");
    } catch (e) {
      showToast("保存失败：" + e.message, "err");
    }
  };
  $("btnLocalDeploy").disabled = isStrata
    ? (isStarting || !state.apiUp || !strataReady)
    : (
        isStarting ||
        m.archStatus === "unsupported" ||
        !state.apiUp ||
        !state.gpuReady ||
        (m.fit && m.fit.state === "too_large")
      );
  $("btnLocalDeploy").onclick = () => deployLocalModel(m, collectCfg());

  if ($("btnLocalEject")) $("btnLocalEject").onclick = () => ejectLocalModel(m);
  if ($("btnLocalTest")) $("btnLocalTest").onclick = () => testLocalModel(m);
  $("btnLocalCopyId").onclick = () => copyText(served, "模型 ID");
  $("btnLocalReveal").onclick = () => api.revealFile && api.revealFile(m.path);
  $("btnLocalDelete").onclick = () => deleteLocalModel(m);
}

async function deployLocalModel(m, cfgOverride) {
  if (!state.apiUp) {
    showToast("请先启动本地大模型服务", "err");
    return;
  }
  state.deployBusyIds.add(m.id);
  renderLocal();
  try {
    await apiCall("/api/models/deploy", "POST", { modelId: m.id, backend: m.backend || state.activeBackend, config: cfgOverride || null });
    for (let i = 0; i < 180; i++) {
      await new Promise((r) => setTimeout(r, 1200));
      const r = await apiCall("/api/models?backend=" + encodeURIComponent(state.activeBackend), "GET");
      state.localModels = Array.isArray(r.items) ? r.items : [];
      const cur = state.localModels.find((x) => x.id === m.id);
      if (cur && cur.status === "running") {
        showToast("模型已就绪：" + (cur.servedName || m.id), "ok");
        break;
      }
      if (cur && (cur.status === "failed" || cur.status === "dead")) {
        showToast("模型加载失败：" + (cur.error || "查看日志"), "err");
        break;
      }
    }
    await api.syncProvider();
    await refreshStatus();
  } catch (e) {
    showToast("加载失败：" + e.message, "err");
  } finally {
    state.deployBusyIds.delete(m.id);
    await loadLocal();
  }
}

async function ejectLocalModel(m) {
  try {
    await apiCall("/api/models/stop", "POST", { modelId: m.id });
    await api.syncProvider();
    showToast("已弹出模型 " + m.id, "ok");
    await loadLocal();
    await refreshStatus();
  } catch (e) {
    showToast("弹出失败：" + e.message, "err");
  }
}

async function testLocalModel(m) {
  const btn = $("btnLocalTest");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "测试中…";
  }
  try {
    const r = await apiCall("/api/models/test", "POST", { modelId: m.id, prompt: "请用一句话打招呼，证明推理正常。" });
    state.testResults[m.id] = r;
    showToast(`连通正常 · ${r.tokPerSec || "—"} tok/s (${r.latencyMs}ms)`, "ok");
    renderLocal();
  } catch (e) {
    showToast("测试失败：" + e.message, "err");
  }
}

async function deleteLocalModel(m) {
  const ok = await askConfirm(
    "删除本地模型",
    `确定删除模型 ${m.id} 吗？\n\n文件路径：${m.path || "未知"}\n${m.deployed ? "该模型正在运行，删除会先停止实例并释放显存。" : "将彻底删除磁盘文件以释放空间，不可恢复。"}`,
    "确认删除",
    true,
  );
  if (!ok) return;
  try {
    await apiCall("/api/models/" + m.id.split("/").map(encodeURIComponent).join("/"), "DELETE", null);
    await api.syncProvider();
    showToast("已删除 " + m.id, "ok");
    await loadLocal();
    await refreshStatus();
  } catch (e) {
    showToast("删除失败：" + e.message, "err");
  }
}

$("localFilterQ").oninput = () => {
  state.localFilter = $("localFilterQ").value || "";
  renderLocal();
};
$("btnRefreshLocal").onclick = () => loadLocal();
$("btnSyncMtnode").onclick = async () => {
  try {
    await api.syncProvider();
    showToast("已同步「本地大模型」提供商到 MTNode", "ok");
  } catch (e) {
    showToast("同步失败：" + e.message, "err");
  }
};
$("btnOpenModelsDir").onclick = () => api.openModelsDir && api.openModelsDir({ backend: state.activeBackend });
$("btnImportGguf").onclick = async () => {
  if (!api.pickGgufFile) return;
  const pick = await api.pickGgufFile({ backend: state.activeBackend });
  if (!pick || !pick.ok || !pick.path) return;
  if (!state.apiUp) {
    showToast("请先启动本地大模型服务后再导入", "err");
    return;
  }
  try {
    await apiCall("/api/models/import", "POST", { filePath: pick.path, copyFile: false, backend: state.activeBackend });
    await api.syncProvider();
    showToast(
      state.activeBackend === "strata"
        ? "已直接引用本地 Strata / GGUF 模型（零额外磁盘拷贝）"
        : "已直接引用本地 GGUF（零额外磁盘拷贝）",
      "ok",
    );
    await loadLocal();
    switchNav("local");
  } catch (e) {
    showToast("导入失败：" + e.message, "err");
  }
};

/* ── Downloads Queue & Persistent Dock ── */
function handleDownloadSnapshot(items) {
  const list = Array.isArray(items) ? items : [];
  let newlyCompleted = false;
  for (const t of list) {
    if (t && t.status === "completed" && !state.completedNotified.has(t.id)) {
      state.completedNotified.add(t.id);
      newlyCompleted = true;
      showToast(`下载完成：${t.displayName || t.modelId}（已同步至 MTNode）`, "ok");
    }
  }
  state.downloads = list;
  const activeCount = list.filter((t) => ["queued", "downloading", "paused", "verifying"].includes(t.status)).length;
  $("cntDownloads").textContent = String(activeCount || list.length);

  // Bottom dock
  const activeTask = list.find((t) => ["downloading", "verifying", "queued"].includes(t.status)) || list.find((t) => t.status === "paused");
  const dock = $("dlDock");
  if (activeTask) {
    dock.hidden = false;
    const pct = Math.round(Number(activeTask.pct) || 0);
    $("dlDockSpin").style.display = activeTask.status === "paused" ? "none" : "";
    $("dlDockName").textContent = `${activeTask.displayName || activeTask.modelId} (${activeTask.quant || "GGUF"}) · ${activeTask.sourceHost || activeTask.source || ""}`;
    $("dlDockBar").style.width = pct + "%";
    $("dlDockStat").textContent =
      activeTask.status === "paused"
        ? `已暂停 ${pct}%`
        : `${pct}% · ${fmtSpeed(activeTask.speedBps)}${activeTask.etaSec ? " · 剩 " + fmtEta(activeTask.etaSec) : ""}`;
  } else {
    dock.hidden = true;
  }

  if (newlyCompleted) {
    state.exploreOptionsMap = {};
    if (api.syncProvider) api.syncProvider().catch(() => {});
    loadLocal().catch(() => {});
    if (state.nav === "explore") renderExploreList();
  }
  if (state.nav === "downloads") renderDownloads();
}

async function pollDownloadsOnce() {
  if (!state.apiUp) return;
  try {
    const r = await apiCall("/api/downloads", "GET", null, false);
    if (r && Array.isArray(r.items)) handleDownloadSnapshot(r.items);
  } catch {}
}

function renderDownloads() {
  const box = $("downloadList");
  box.innerHTML = "";
  let list = state.downloads.slice();
  if (state.dlFilter === "active") {
    list = list.filter((t) => ["queued", "downloading", "verifying", "paused"].includes(t.status));
  } else if (state.dlFilter === "completed") {
    list = list.filter((t) => t.status === "completed");
  } else if (state.dlFilter === "failed") {
    list = list.filter((t) => ["paused", "failed", "cancelled"].includes(t.status));
  }

  if (!list.length) {
    box.innerHTML = '<div class="detail-empty">当前筛选下没有下载任务，可去「探索模型」挑选模型下载</div>';
    return;
  }

  for (const t of list) {
    const card = document.createElement("div");
    card.className = "dl-card";
    const pct = Number(t.pct) || 0;
    const stMap = {
      queued: ["排队中", "is-run"],
      downloading: ["下载中", "is-run"],
      verifying: ["校验中", "is-info"],
      paused: ["已暂停", "is-warn"],
      completed: ["已完成", "is-ok"],
      failed: ["失败", "is-fail"],
      cancelled: ["已取消", ""],
    };
    const [stLabel, stCls] = stMap[t.status] || [t.status, ""];
    const barCls = t.status === "completed" ? "is-done" : t.status === "failed" ? "is-fail" : "";

    card.innerHTML = `
      <div class="dl-card-head">
        <span class="dl-card-title">${escapeHtml(t.modelId)} ${t.quant ? `(${escapeHtml(t.quant)})` : ""}</span>
        <span class="tag ${t.backend === "strata" ? "info" : ""}">${t.backend === "strata" ? "Strata" : "llama.cpp"}</span>
        ${t.sourceHost || t.source ? `<span class="tag ms">${escapeHtml(t.sourceHost || t.source)}</span>` : ""}
        <span class="pk-pill ${stCls}"><i class="pk-dot"></i><span>${stLabel}</span></span>
      </div>
      <div class="pk-progress pk-progress-lg ${barCls}"><i style="width:${Math.max(0, Math.min(100, pct))}%"></i></div>
      <div class="dl-stats">
        <span>${escapeHtml(t.message || "")}</span>
        <span>${fmtBytes(t.received)} / ${fmtBytes(t.total)} · ${pct.toFixed(1)}% · ${fmtSpeed(t.speedBps)}${t.etaSec ? " · 剩 " + fmtEta(t.etaSec) : ""}</span>
      </div>
    `;

    const acts = document.createElement("div");
    acts.className = "pk-row";
    const addAct = (label, fn, cls) => {
      const b = document.createElement("button");
      b.className = "pk-btn pk-btn-sm" + (cls ? " " + cls : "");
      b.textContent = label;
      b.onclick = fn;
      acts.appendChild(b);
    };
    if (t.status === "downloading" || t.status === "queued") {
      addAct("暂停", async () => {
        await apiCall(`/api/downloads/${t.id}/pause`, "POST", {});
        await pollDownloadsOnce();
      });
      addAct("取消", async () => {
        await apiCall(`/api/downloads/${t.id}/cancel`, "POST", {});
        await pollDownloadsOnce();
      }, "pk-btn-danger");
    } else if (t.status === "paused" || t.status === "failed") {
      addAct("继续下载", async () => {
        await apiCall(`/api/downloads/${t.id}/resume`, "POST", {});
        await pollDownloadsOnce();
      }, "pk-btn-primary");
      addAct("取消并清理", async () => {
        await apiCall(`/api/downloads/${t.id}/cancel`, "POST", {});
        await pollDownloadsOnce();
      }, "pk-btn-danger");
    } else if (t.status === "completed") {
      addAct("前往加载", () => {
        state.localSelectedId = t.modelId;
        switchNav("local");
      }, "pk-btn-primary");
      addAct("移除记录", async () => {
        await apiCall(`/api/downloads/${t.id}`, "DELETE", null);
        await pollDownloadsOnce();
      });
    } else {
      addAct("移除记录", async () => {
        await apiCall(`/api/downloads/${t.id}`, "DELETE", null);
        await pollDownloadsOnce();
      });
    }
    card.appendChild(acts);
    box.appendChild(card);
  }
}

document.querySelectorAll("#dlFilterChips .chip").forEach((c) => {
  c.onclick = () => {
    document.querySelectorAll("#dlFilterChips .chip").forEach((x) => x.classList.remove("active"));
    c.classList.add("active");
    state.dlFilter = c.dataset.dlfilter || "all";
    renderDownloads();
  };
});
$("btnClearFinishedDl").onclick = async () => {
  const done = state.downloads.filter((t) => ["completed", "failed", "cancelled"].includes(t.status));
  for (const t of done) {
    try {
      await apiCall(`/api/downloads/${t.id}`, "DELETE", null);
    } catch {}
  }
  await pollDownloadsOnce();
};

/* ── Host Events & Boot ── */
if (api.onLogPanelChanged) {
  api.onLogPanelChanged((d) => {
    if ($("btnConsole")) $("btnConsole").classList.toggle("is-on", !!(d && d.open));
  });
}
if (api.onGpu) {
  api.onGpu((gpu) => applyHardware(state.hardware, gpu));
}

window.__llamaApp = {
  state,
  apiCall,
  loadLocal,
  deployLocalModel,
  refreshStatus,
  switchNav,
  showToast,
  escapeHtml,
};

(async () => {
  const st = await refreshStatus();
  await Promise.all([loadExplore(), loadLocal(), pollDownloadsOnce()]);
  if (st && !st.apiUp && st.localModels && st.localModels.length && !state.exploreItems.length) {
    // Keep explore tab visible with start prompt
  }
  setInterval(() => {
    void pollDownloadsOnce();
    void pollStrataInstallOnce();
  }, 900);
  setInterval(refreshStatus, 4500);
})();
