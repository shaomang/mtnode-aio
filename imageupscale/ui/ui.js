"use strict";
const api = window.imageupscaleApi;
const $ = (id) => document.getElementById(id);
let pickedTestImage = "";

function log(line) {
  const el = $("log");
  const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 30;
  el.textContent += String(line || "") + "\n";
  if (el.textContent.length > 400000) el.textContent = el.textContent.slice(-200000);
  if (atBottom) el.scrollTop = el.scrollHeight;
}

function gb(mb) {
  return (Number(mb || 0) / 1024).toFixed(1) + " GB";
}

function render(st) {
  const installed = !!(st && st.installed);
  const running = !!(st && st.running);
  $("dot").className = "dot " + (running ? "ok" : installed ? "" : "bad");
  $("phase").textContent = st
    ? (st.installing
        ? "安装中"
        : running
          ? "后端运行中 · " + st.port
          : installed
            ? "已安装 · 后端未运行"
            : "未安装")
    : "读取状态失败";
  $("installDir").textContent = (st && st.installDir) || "（未设置）";
  $("port").textContent = st ? st.port : "—";
  $("modelVariant").textContent = st ? st.modelVariant || "3b_int8" : "—";
  $("vram").textContent = st ? (st.vramMode === "low" ? "低显存（lowvram）" : st.vramMode === "normal" ? "常规" : "自动") : "—";
  $("weights").textContent = st
    ? "3B INT8 " + (st.installed3b ? "✓" : "✗") + " · EMA VAE " + (st.installedVae ? "✓" : "✗") + " · 7B Sharp " + (st.installed7b ? "✓" : "未下")
    : "—";
  if (st && st.gpu && st.gpu.hasNvidia)
    $("gpu").textContent = st.gpu.name + " · " + gb(st.gpu.usedMb) + " / " + gb(st.gpu.totalMb) + " · " + st.gpu.util + "%";
  else $("gpu").textContent = st && st.gpu ? "未检测到 NVIDIA 显卡" : "—";
  $("busy").textContent = st && st.busy ? "超分中…" : "空闲";
  if (st) {
    $("selVariant").value = st.modelVariant || "3b_int8";
    $("selVram").value = st.vramMode || "auto";
  }
  $("btnStart").disabled = !installed || running;
  $("btnStop").disabled = !running;
  $("btnDl7b").disabled = !installed || !!(st && st.installed7b);
  if (st && st.installed7b) $("btnDl7b").textContent = "7B Sharp INT8 已就位 ✓";
}

async function refresh() {
  try {
    render(await api.status());
  } catch (e) {
    $("phase").textContent = "读取状态失败：" + String((e && e.message) || e);
  }
}

async function loadLog() {
  try {
    const r = await api.tail(400);
    if (r && r.ok) $("log").textContent = r.text || "";
  } catch {}
}

$("btnInstall").addEventListener("click", async () => {
  $("btnInstall").disabled = true;
  $("phase").textContent = "安装中…";
  try {
    const r = await api.install({});
    log("[install] " + JSON.stringify(r));
    if (!r || !r.ok) $("phase").textContent = "安装失败：" + ((r && (r.error || r.message)) || "未知错误");
  } catch (e) {
    log("[install] error " + String((e && e.message) || e));
  } finally {
    $("btnInstall").disabled = false;
    refresh();
  }
});

$("btnStart").addEventListener("click", async () => {
  $("btnStart").disabled = true;
  $("phase").textContent = "启动后端…";
  try {
    const r = await api.start();
    log("[start] " + JSON.stringify(r));
  } finally {
    refresh();
  }
});

$("btnStop").addEventListener("click", async () => {
  await api.stop();
  refresh();
});

$("btnOpenDir").addEventListener("click", async () => {
  const st = await api.status();
  if (st && st.installDir) api.openPath(st.installDir);
});

$("btnPickDir").addEventListener("click", async () => {
  const r = await api.pickInstallDir();
  if (r && r.ok) refresh();
});

$("btnDl7b").addEventListener("click", async () => {
  $("btnDl7b").disabled = true;
  $("btnDl7b").textContent = "下载中…";
  try {
    const r = await api.download7B();
    log("[download7B] " + JSON.stringify(r));
  } finally {
    refresh();
  }
});

$("selVariant").addEventListener("change", () => api.setConfig({ modelVariant: $("selVariant").value }).then(refresh));
$("selVram").addEventListener("change", () => api.setConfig({ vramMode: $("selVram").value }).then(refresh));

$("btnPickImg").addEventListener("click", async () => {
  const r = await api.pickTestImage();
  if (r && r.ok && r.path) {
    pickedTestImage = r.path;
    $("testImgPath").textContent = r.path;
  }
});

$("btnTest").addEventListener("click", async () => {
  if (!pickedTestImage) {
    $("testResult").textContent = "请先选择一张测试图像";
    return;
  }
  $("btnTest").disabled = true;
  $("testResult").textContent = "正在超分…";
  try {
    const r = await api.upscale({
      imagePath: pickedTestImage,
      scaleMode: $("testScaleMode").value,
      colorFix: $("testColorFix").value,
      modelVariant: $("selVariant").value,
    });
    if (r && r.ok) {
      $("testResult").textContent = `完成 (${r.seconds}s · ${r.width}×${r.height}) → ${r.path}`;
    } else {
      $("testResult").textContent = "失败：" + ((r && (r.message || r.error)) || "未知错误");
    }
  } finally {
    $("btnTest").disabled = false;
    refresh();
  }
});

$("btnCancel").addEventListener("click", () => api.cancelUpscale());
$("btnClear").addEventListener("click", async () => {
  await api.clear();
  $("log").textContent = "";
});

api.onConsole((ev) => {
  if (ev && ev.line) log(ev.line);
});
api.onProgress((ev) => {
  if (ev && ev.message) log("[progress] " + ev.message);
});
api.onGpu((ev) => {
  if (ev && ev.hasNvidia) $("gpu").textContent = ev.name + " · " + gb(ev.usedMb) + " / " + gb(ev.totalMb) + " · " + ev.util + "%";
});

refresh();
loadLog();
