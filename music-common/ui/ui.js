(function () {
  const api = window.musicConsoleApi;
  if (!api) return;
  const $ = (id) => document.getElementById(id);
  const qs = new URLSearchParams(location.search);
  const qTitle = qs.get("title") || "";
  const qSub = qs.get("subtitle") || "";
  if (qTitle) {
    document.title = qTitle + " · 控制台";
    $("titleEl").textContent = qTitle;
  }
  if (qSub) $("subEl").textContent = qSub;

  let curStatus = null;
  let selectedVariant = "";

  function showNotice(msg) {
    const el = $("notice");
    if (!msg) {
      el.classList.add("hidden");
      el.textContent = "";
      return;
    }
    el.textContent = msg;
    el.classList.remove("hidden");
  }

  function appendLog(line) {
    const el = $("logEl");
    el.textContent += (el.textContent ? "\n" : "") + String(line || "");
    el.scrollTop = el.scrollHeight;
  }

  function renderVariants(st) {
    const host = $("variantRow");
    const list = Array.isArray(st.variants) ? st.variants : [];
    if (!list.length) {
      host.classList.add("hidden");
      return;
    }
    host.classList.remove("hidden");
    host.innerHTML = "";
    const lbl = document.createElement("span");
    lbl.className = "faint";
    lbl.textContent = "模型档位：";
    host.appendChild(lbl);
    if (!selectedVariant) selectedVariant = (st.options && st.options.variant) || list[0].id;
    for (const v of list) {
      const b = document.createElement("button");
      b.className = "pk-btn pk-btn-sm chip" + (selectedVariant === v.id ? " is-active" : "");
      b.textContent = v.label || v.id;
      b.title = v.desc || v.id;
      b.onclick = async () => {
        selectedVariant = v.id;
        await api.setOption({ variant: v.id });
        renderVariants(st);
      };
      host.appendChild(b);
    }
  }

  function renderStatus(st) {
    if (!st) return;
    curStatus = st;
    if (st.title) $("titleEl").textContent = st.title;
    if (st.subtitle && !qSub) $("subEl").textContent = st.subtitle;
    $("portBadge").textContent = "端口 " + (st.port || "");
    $("dirText").textContent = "安装目录：" + (st.installDir || "未选择");
    $("installDirText").textContent = st.installDir || "未选择安装目录";
    $("diskHint").textContent = "建议预留 ≥" + (st.diskHintGb || 10) + "GB 磁盘";
    $("instBadge").textContent = st.installed ? "已安装" : st.exeFound ? "缺权重" : "未安装";
    $("svcBadge").textContent = st.ready ? "运行中" : st.running ? "启动中" : "未启动";
    $("deviceSel").value = st.device || "auto";
    $("btnCancelInstall").classList.toggle("hidden", !st.installing);
    $("btnInstall").disabled = !!st.installing;
    $("btnStart").disabled = !!st.installing || !st.installed;
    $("btnStop").disabled = !st.running;
    renderVariants(st);
    if (typeof st.consoleTail === "string" && !$("logEl").textContent) {
      $("logEl").textContent = st.consoleTail;
      $("logEl").scrollTop = $("logEl").scrollHeight;
    }
  }

  async function refresh() {
    try {
      const st = await api.getStatus();
      renderStatus(st);
    } catch (e) {
      showNotice("读取状态失败：" + String((e && e.message) || e));
    }
  }

  $("btnPickDir").onclick = async () => {
    const r = await api.pickInstallDir();
    if (r && !r.ok && !r.canceled) showNotice(r.message || r.error);
    else showNotice("");
    refresh();
  };
  $("btnInstall").onclick = async () => {
    showNotice("");
    const r = await api.install({ variant: selectedVariant || undefined });
    if (r && !r.ok && !r.cancelled) showNotice(r.message || r.error);
    refresh();
  };
  $("btnCancelInstall").onclick = async () => {
    await api.cancelInstall();
    refresh();
  };
  $("btnStart").onclick = async () => {
    showNotice("正在启动后端…");
    const r = await api.start();
    if (r && !r.ok) showNotice(r.message || r.error);
    else showNotice("");
    refresh();
  };
  $("btnStop").onclick = async () => {
    await api.stop();
    showNotice("");
    refresh();
  };
  $("deviceSel").onchange = async () => {
    await api.setOption({ device: $("deviceSel").value });
    showNotice("计算设备已切换，重启后端后生效。");
    refresh();
  };
  $("btnRefresh").onclick = refresh;
  $("btnClearLog").onclick = async () => {
    await api.consoleClear();
    $("logEl").textContent = "";
  };

  api.onConsole((line) => appendLog(line));
  api.onConsoleCleared(() => {
    $("logEl").textContent = "";
  });
  api.onGpu((g) => {
    if (!g) return;
    $("gpuRow").textContent = `显卡：${g.name} · 显存 ${g.usedMb}/${g.totalMb} MB · 利用率 ${g.util}%`;
  });
  api.onProgress((ev) => {
    if (ev && ev.message) $("logHint").textContent = ev.message;
  });
  api.onConsoleChanged(() => refresh());

  refresh();
})();
