"use strict";
(function () {
  const api = window.comfyConsoleApi;
  if (!api) return;

  const qs = new URLSearchParams(window.location.search || "");
  const pluginId = qs.get("plugin") || api.initialPluginId || "minimax-h3";
  const initialTheme = qs.get("theme") || api.initialTheme || "industrial";

  function applyTheme(name) {
    const valid = new Set([
      "industrial", "dsh", "endfield", "light", "skeuo-dark", "skeuo-light",
      "glass-dark", "glass-light", "ink-dark", "ink-light",
      "brutal-dark", "brutal-light", "prism",
    ]);
    const t = valid.has(String(name || "")) ? String(name) : "industrial";
    const mode = t === "light" || t.endsWith("-light") ? "light" : "dark";
    const skin = t.startsWith("skeuo-") ? "skeuo"
      : t.startsWith("glass-") ? "glass"
      : t.startsWith("ink-") ? "ink"
      : t.startsWith("brutal-") ? "brutal"
      : t === "prism" ? "prism"
      : "ef";
    document.documentElement.dataset.theme = t;
    document.documentElement.dataset.themeMode = mode;
    document.documentElement.dataset.themeSkin = skin;
    document.documentElement.style.colorScheme = mode;
  }
  applyTheme(initialTheme);
  if (api.onThemeChanged) {
    api.onThemeChanged((d) => {
      if (d && d.theme) applyTheme(d.theme);
    });
  }

  const $ = (id) => document.getElementById(id);
  const state = {
    spec: null,
    status: null,
    weights: null,
    wfData: { items: [], groups: [], warnings: [], stats: null },
    logLines: [],
    unreadLogs: 0,
    consoleOpen: false,
    pgValues: {},
    pgWorkflowId: "",
    pgSchema: null,
    pgRunning: false,
    lastOutPath: "",
    renameTargetId: "",
    editorWfId: "",
    loraData: { items: [], presets: [], lorasDir: "" },
    loraCat: "all",
    loraMetaTarget: "",
    activeDownloads: new Map(),
  };

  /* ── 标签切换 ── */
  function switchTab(tab) {
    for (const key of ["overview", "workflows", "loras", "playground"]) {
      const btn = document.querySelector(`.cc-tab[data-tab="${key}"]`);
      const panel = $(
        key === "overview"
          ? "panelOverview"
          : key === "workflows"
            ? "panelWorkflows"
            : key === "loras"
              ? "panelLoras"
              : "panelPlayground",
      );
      const active = key === tab;
      if (btn) {
        btn.classList.toggle("is-active", active);
        btn.setAttribute("aria-selected", active ? "true" : "false");
      }
      if (panel) panel.hidden = !active;
    }
    if (tab === "workflows") refreshWorkflows(true);
    if (tab === "loras") refreshLoras();
    if (tab === "playground") refreshPlaygroundWorkflowList();
  }
  document.querySelectorAll(".cc-tab").forEach((b) => {
    b.addEventListener("click", () => switchTab(b.dataset.tab));
  });

  /* ── GPU 安全渲染（杜绝 NaN） ── */
  function formatGpu(g) {
    if (!g) return { memTxt: "未检测到 NVIDIA GPU", memPct: 0, utilTxt: "—", utilPct: 0 };
    const used = Number.isFinite(Number(g.memUsed != null ? g.memUsed : g.usedMb)) ? Number(g.memUsed != null ? g.memUsed : g.usedMb) : null;
    const total = Number.isFinite(Number(g.memTotal != null ? g.memTotal : g.totalMb)) && Number(g.memTotal != null ? g.memTotal : g.totalMb) > 0
      ? Number(g.memTotal != null ? g.memTotal : g.totalMb)
      : null;
    const util = Number.isFinite(Number(g.util != null ? g.util : g.utilPct)) ? Math.max(0, Math.min(100, Number(g.util != null ? g.util : g.utilPct))) : null;
    const pct = used != null && total != null ? Math.max(0, Math.min(100, Math.round((used / total) * 1000) / 10)) : 0;
    const namePart = g.name ? " · " + String(g.name).trim() : "";
    const memTxt = used != null
      ? `${Math.round(used)}/${total != null ? Math.round(total) : "—"} MiB${total != null ? ` (${pct}%)` : ""}${namePart}`
      : `—${namePart}`;
    const utilTxt = util != null ? `${Math.round(util)}%` : "—";
    return { memTxt, memPct: pct, utilTxt, utilPct: util != null ? util : 0 };
  }

  function renderGpu(g) {
    const info = formatGpu(g);
    $("gpuMemTxt").textContent = info.memTxt;
    $("gpuMemBar").firstElementChild.style.width = info.memPct + "%";
    $("gpuUtilTxt").textContent = info.utilTxt;
    $("gpuUtilBar").firstElementChild.style.width = info.utilPct + "%";
  }

  /* ── 日志抽屉 ── */
  function setConsoleOpen(open) {
    state.consoleOpen = !!open;
    $("consoleDrawer").hidden = !state.consoleOpen;
    if (state.consoleOpen) {
      state.unreadLogs = 0;
      $("consoleUnread").hidden = true;
      renderLogs();
    }
  }
  $("btnConsoleToggle").addEventListener("click", () => setConsoleOpen(!state.consoleOpen));
  $("btnCloseConsole").addEventListener("click", () => setConsoleOpen(false));

  function classifyLogLine(line) {
    const s = String(line || "");
    if (/\b(error|err|fail|exception|traceback)\b|失败|报错/i.test(s)) return "is-fail";
    if (/\b(warn|warning)\b|警告|跳过/i.test(s)) return "is-warn";
    if (/\b(ready|done|ok|success)\b|完成|就绪/i.test(s)) return "is-ok";
    if (/\[(start|install|comfy|generate)\]/i.test(s)) return "is-info";
    return "";
  }

  function renderLogs() {
    const host = $("consoleLog");
    const q = String($("logFilter").value || "").trim().toLowerCase();
    const lines = q ? state.logLines.filter((l) => l.toLowerCase().includes(q)) : state.logLines;
    host.innerHTML = "";
    const frag = document.createDocumentFragment();
    for (const l of lines.slice(-600)) {
      const span = document.createElement("span");
      span.className = "pk-log-line " + classifyLogLine(l);
      span.textContent = l;
      frag.appendChild(span);
    }
    host.appendChild(frag);
    if ($("chkAutoScroll").checked) host.scrollTop = host.scrollHeight;
  }

  function pushLogLines(text) {
    const arr = String(text || "").split(/\r?\n/).filter((x) => x !== "");
    if (!arr.length) return;
    state.logLines.push(...arr);
    if (state.logLines.length > 2000) state.logLines = state.logLines.slice(-1500);
    if (!state.consoleOpen) {
      state.unreadLogs += arr.length;
      const badge = $("consoleUnread");
      badge.textContent = state.unreadLogs > 99 ? "99+" : String(state.unreadLogs);
      badge.hidden = false;
    } else {
      renderLogs();
    }
  }

  $("logFilter").addEventListener("input", renderLogs);
  $("btnCopyLog").addEventListener("click", () => {
    try { navigator.clipboard.writeText(state.logLines.join("\n")); } catch {}
  });
  $("btnClearLog").addEventListener("click", async () => {
    await api.consoleClear(pluginId);
    state.logLines = [];
    renderLogs();
  });

  /* ── 运行概览渲染 ── */
  function renderStatus() {
    const st = state.status || {};
    const spec = state.spec || {};
    const running = !!(st.running || st.comfyUp || st.backendUp);
    const installed = !!(st.installed || st.ready || (st.project && st.project.ready));

    $("pluginTitle").textContent = spec.title || pluginId;
    document.title = (spec.title || pluginId) + " · ComfyUI 控制台";
    $("pluginSubtitle").textContent = spec.subtitle || "";
    $("portPill").textContent = ":" + (st.port || spec.defaultPort || 8188);
    $("kvPort").textContent = "127.0.0.1:" + (st.port || spec.defaultPort || 8188);
    $("kvInstalled").textContent = installed ? "已安装就绪" : "未安装";
    $("kvBusy").textContent = st.busy || st.activeJob ? "运行中" : "空闲";

    const dir = st.installDir || "";
    $("installDirHint").textContent = dir || "未选定安装目录";
    $("installDirHint").title = dir || "";
    $("btnOpenDir").disabled = !dir;

    const pill = $("svcPill");
    pill.className = "pk-pill " + (running ? "is-ok" : installed ? "is-muted" : "is-warn");
    $("svcText").textContent = running ? "运行中" : installed ? "已停止" : "未安装";

    $("btnToggleSvc").textContent = running ? "停止后端" : "启动后端";
    $("btnToggleSvc").disabled = !installed;
    $("btnStart").disabled = !installed || running;
    $("btnStop").disabled = !running;
    $("btnUninstall").disabled = !installed;

    /* 特殊告警横幅（例如 H3 缺少 SageAttention） */
    const banner = $("alertBanner");
    if (st.alertBanner && st.alertBanner.show) {
      banner.hidden = false;
      banner.className = "pk-danger-box cc-alert" + (st.alertBanner.warn ? " is-warn" : "");
      $("alertTitle").textContent = st.alertBanner.title || "注意";
      $("alertText").textContent = st.alertBanner.message || "";
      const actBtn = $("btnAlertAction");
      if (st.alertBanner.actionId && st.alertBanner.actionLabel) {
        actBtn.hidden = false;
        actBtn.textContent = st.alertBanner.actionLabel;
        actBtn.onclick = () => api.specialAction(pluginId, st.alertBanner.actionId, {});
      } else {
        actBtn.hidden = true;
      }
    } else {
      banner.hidden = true;
    }

    renderRuntimeFields();
  }

  function renderWeights() {
    const w = state.weights || {};
    const host = $("weightsList");
    host.innerHTML = "";
    const cats = w.categories || {};
    const keys = Object.keys(cats);
    $("weightsSummary").textContent = w.totalCount ? `${w.totalCount} 个文件` : "未检测到权重";
    if (!keys.length) {
      const empty = document.createElement("div");
      empty.className = "pk-sub";
      empty.textContent = "尚未检测到已下载的模型权重。若未安装，请点击右上角「安装 / 管理」。";
      host.appendChild(empty);
      return;
    }
    for (const cat of keys) {
      const box = document.createElement("div");
      box.className = "cc-weight-cat";
      const t = document.createElement("div");
      t.className = "cc-weight-cat-title";
      t.textContent = `${cat} (${cats[cat].length})`;
      box.appendChild(t);
      for (const f of cats[cat]) {
        const line = document.createElement("div");
        line.className = "cc-weight-file";
        const gb = f.size ? ` · ${(f.size / (1024 * 1024 * 1024)).toFixed(2)} GB` : "";
        line.textContent = f.name + gb;
        box.appendChild(line);
      }
      host.appendChild(box);
    }
  }

  function renderRuntimeFields() {
    const spec = state.spec || {};
    const st = state.status || {};
    const cfg = (st && st.config) || {};
    const host = $("runtimeFieldsHost");
    host.innerHTML = "";
    const fields = Array.isArray(spec.runtimeFields) ? spec.runtimeFields : [];
    if (!fields.length) {
      $("runtimeConfigCard").hidden = true;
      return;
    }
    $("runtimeConfigCard").hidden = false;

    for (const f of fields) {
      const val = cfg[f.key] !== undefined ? cfg[f.key] : f.defaultValue;
      if (f.type === "boolean") {
        const wrap = document.createElement("label");
        wrap.className = "pk-check cc-rt-check";
        wrap.title = f.hint || "";
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = !!val;
        cb.addEventListener("change", async () => {
          await api.setRuntimeConfig(pluginId, { [f.key]: cb.checked });
          await refreshStatus();
        });
        wrap.appendChild(cb);
        wrap.appendChild(document.createTextNode(" " + f.label));
        host.appendChild(wrap);
      } else if (f.type === "select") {
        const wrap = document.createElement("div");
        wrap.className = "cc-rt-field";
        const lbl = document.createElement("label");
        lbl.className = "pk-label";
        lbl.textContent = f.label;
        const sel = document.createElement("select");
        sel.className = "pk-select";
        sel.title = f.hint || "";
        for (const opt of f.options || []) {
          const o = document.createElement("option");
          o.value = opt.value;
          o.textContent = opt.label;
          if (String(val) === String(opt.value)) o.selected = true;
          sel.appendChild(o);
        }
        sel.addEventListener("change", async () => {
          await api.setRuntimeConfig(pluginId, { [f.key]: sel.value });
          await refreshStatus();
        });
        wrap.appendChild(lbl);
        wrap.appendChild(sel);
        host.appendChild(wrap);
      } else if (f.type === "number") {
        const wrap = document.createElement("div");
        wrap.className = "cc-rt-field";
        const lbl = document.createElement("label");
        lbl.className = "pk-label";
        lbl.textContent = f.label;
        const inp = document.createElement("input");
        inp.type = "number";
        inp.className = "pk-input";
        if (f.min != null) inp.min = f.min;
        if (f.max != null) inp.max = f.max;
        if (f.step != null) inp.step = f.step;
        inp.value = val != null ? String(val) : "";
        inp.title = f.hint || "";
        inp.addEventListener("change", async () => {
          await api.setRuntimeConfig(pluginId, { [f.key]: Number(inp.value) });
          await refreshStatus();
        });
        wrap.appendChild(lbl);
        wrap.appendChild(inp);
        host.appendChild(wrap);
      } else if (f.type === "action") {
        const wrap = document.createElement("div");
        wrap.className = "cc-rt-field";
        const lbl = document.createElement("span");
        lbl.className = "pk-label";
        lbl.textContent = f.label || "快捷操作";
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "pk-btn pk-btn-sm";
        btn.textContent = f.buttonLabel || f.label;
        btn.title = f.hint || "";
        btn.onclick = async () => {
          btn.disabled = true;
          try { await api.specialAction(pluginId, f.actionId, {}); } finally { btn.disabled = false; refreshStatus(); }
        };
        wrap.appendChild(lbl);
        wrap.appendChild(btn);
        host.appendChild(wrap);
      }
    }
  }

  /* ── 服务控制按钮 ── */
  async function refreshStatus() {
    const r = await api.getStatus(pluginId);
    if (r && r.ok) {
      state.status = r.status || {};
      state.weights = r.weights || {};
      renderStatus();
      renderWeights();
    }
  }

  $("btnToggleSvc").addEventListener("click", async () => {
    const running = !!(state.status && (state.status.running || state.status.comfyUp || state.status.backendUp));
    $("btnToggleSvc").disabled = true;
    try {
      if (running) await api.stop(pluginId);
      else await api.start(pluginId);
    } finally {
      await refreshStatus();
    }
  });
  $("btnStart").addEventListener("click", async () => { await api.start(pluginId); await refreshStatus(); });
  $("btnStop").addEventListener("click", async () => { await api.stop(pluginId); await refreshStatus(); });
  $("btnForceKill").addEventListener("click", async () => { await api.forceKill(pluginId); await refreshStatus(); });
  $("btnInstallMgr").addEventListener("click", () => api.openInstallWindow(pluginId, "install"));
  $("btnUninstall").addEventListener("click", () => api.openInstallWindow(pluginId, "uninstall"));
  $("btnRefreshStatus").addEventListener("click", refreshStatus);
  $("btnOpenDir").addEventListener("click", () => {
    if (state.status && state.status.installDir) api.openPath(state.status.installDir);
  });
  $("btnOpenComfy").addEventListener("click", async () => {
    await openWorkflowInEditor("");
  });
  $("btnOpenComfyExternal").addEventListener("click", async () => {
    const r = await api.openComfyUI(pluginId, true);
    if (r && r.error) alert("打开 ComfyUI 失败：" + r.error);
  });

  /* ── 工作流库 ── */
  async function refreshWorkflows(force) {
    const r = await api.wfList(pluginId, !!force);
    if (r && r.ok) {
      state.wfData = {
        items: Array.isArray(r.items) ? r.items : [],
        groups: Array.isArray(r.groups) ? r.groups : [],
        warnings: Array.isArray(r.warnings) ? r.warnings : [],
        stats: r.stats || null,
      };
      renderWorkflowList();
      refreshPlaygroundWorkflowList();
    }
  }

  function renderWorkflowList() {
    const host = $("wfListHost");
    host.innerHTML = "";
    const q = String($("wfSearch").value || "").trim().toLowerCase();
    const items = state.wfData.items.filter((it) => !q || String(it.title || "").toLowerCase().includes(q) || String(it.id || "").toLowerCase().includes(q));
    const st = state.wfData.stats;
    $("wfStatsTxt").textContent = st ? `共 ${st.count} 条（可执行 ${st.executable}）` : "";

    const keys = ["builtin", "comfy", "mine"];
    for (const g of keys) {
      const inGroup = items.filter((it) => String(it.group || "mine") === g);
      const sec = document.createElement("div");
      sec.className = "cc-wf-section";
      const gMeta = (state.wfData.groups || []).find((x) => x.key === g) || { title: g, hint: "" };
      const head = document.createElement("div");
      head.className = "cc-wf-sec-head";
      head.innerHTML = `<span class="pk-h2">${gMeta.title} (${inGroup.length})</span><span class="pk-sub">${gMeta.hint || ""}</span>`;
      sec.appendChild(head);

      if (!inGroup.length) {
        const emp = document.createElement("div");
        emp.className = "pk-sub";
        emp.textContent = "暂无条目。";
        sec.appendChild(emp);
      }
      for (const it of inGroup) {
        const card = document.createElement("div");
        card.className = "cc-wf-card";

        const top = document.createElement("div");
        top.className = "cc-wf-card-top";
        const title = document.createElement("span");
        title.className = "cc-wf-card-title";
        title.textContent = it.title || it.id;
        top.appendChild(title);

        const nPill = document.createElement("span");
        nPill.className = "pk-pill";
        nPill.textContent = `${it.nodeCount || 0} 节点`;
        top.appendChild(nPill);

        if (it.readOnly) {
          const ro = document.createElement("span");
          ro.className = "pk-pill is-info";
          ro.textContent = "只读";
          top.appendChild(ro);
        }

        if (it.executable === false) {
          const bad = document.createElement("span");
          bad.className = "pk-pill is-fail";
          bad.textContent = "不可直接执行";
          bad.title = it.executableReason || "";
          top.appendChild(bad);
        }
        const valInfo = it.validation && typeof it.validation === "object" ? it.validation : null;
        const valMissNodes = valInfo && Array.isArray(valInfo.missing) ? valInfo.missing : [];
        const valMissWeights = valInfo && Array.isArray(valInfo.missingWeights) ? valInfo.missingWeights : [];
        if (valInfo && (valMissNodes.length || valMissWeights.length || valInfo.status === "missing_nodes" || valInfo.status === "missing_weights")) {
          const dp = document.createElement("span");
          dp.className = "pk-pill is-warn";
          const parts = [];
          if (valMissNodes.length) parts.push(`缺 ${valMissNodes.length} 节点`);
          if (valMissWeights.length) parts.push(`缺 ${valMissWeights.length} 权重`);
          dp.textContent = parts.length ? parts.join(" · ") : "存在缺失依赖";
          dp.title = [
            ...valMissNodes.map((n) => `节点: ${n.classType || n.class_type || ""}`),
            ...valMissWeights.map((w) => `权重: ${w.file} → models/${w.targetSubdir}`),
          ].join("\n");
          top.appendChild(dp);
        }
        const reqModels = Array.isArray(it.requiredModels) ? it.requiredModels : [];
        if (reqModels.length) {
          const mp = document.createElement("span");
          const ready = it.modelsReady !== false && reqModels.every((m) => m.installed);
          mp.className = "pk-pill " + (ready ? "is-ok" : "is-warn");
          const sizeSum = reqModels.map((m) => m.sizeLabel || m.filename).join(" / ");
          mp.textContent = ready ? `额外模型已就绪 (${sizeSum})` : `需拉取额外模型 (${sizeSum})`;
          mp.title = reqModels.map((m) => `${m.filename} [${m.repo || ""}] → models/${m.subdir || "loras"}/`).join("\n");
          top.appendChild(mp);
        }
        card.appendChild(top);

        if (it.notes) {
          const notesEl = document.createElement("div");
          notesEl.className = "pk-sub";
          notesEl.textContent = it.notes;
          card.appendChild(notesEl);
        }

        if (it.executable === false && it.executableReason) {
          const reason = document.createElement("div");
          reason.className = "pk-sub";
          reason.textContent = it.executableReason;
          card.appendChild(reason);
        }

        const ops = document.createElement("div");
        ops.className = "cc-wf-card-ops";
        const mkOp = (text, cls, fn) => {
          const b = document.createElement("button");
          b.type = "button";
          b.className = "pk-btn pk-btn-sm " + (cls || "");
          b.textContent = text;
          b.onclick = fn;
          ops.appendChild(b);
          return b;
        };
        const reqNodes = Array.isArray(it.requiredNodes) ? it.requiredNodes : [];
        const nodesMissing = it.nodesReady === false || reqNodes.some((n) => n && !n.installed);
        const modelsMissing = reqModels.length > 0 && !(it.modelsReady !== false && reqModels.every((m) => m.installed));
        const wfTaskKey = `${pluginId}::wf::${it.id}`;
        const curTask = state.activeDownloads.get(wfTaskKey);
        if ((modelsMissing || nodesMissing || (curTask && curTask.status !== "done")) && typeof api.wfEnsureModels === "function") {
          const isRunning = !!(curTask && curTask.status === "running");
          const isPaused = !!(curTask && (curTask.status === "paused" || curTask.status === "error"));
          const labelBase = isRunning
            ? `后台拉取 ${curTask.pct || 0}%`
            : isPaused
              ? "继续断点续传"
              : (modelsMissing && nodesMissing) || nodesMissing
                ? "拉取节点与模型"
                : "拉取依赖模型";
          const pullBtn = mkOp(labelBase, "pk-btn-primary", async () => {
            pullBtn.disabled = true;
            pullBtn.textContent = "后台拉取中…";
            const dr = await api.wfEnsureModels(pluginId, it.id);
            if (dr && !dr.ok && !dr.paused && dr.error !== "cancelled") {
              alert((dr && (dr.message || dr.error)) || "依赖拉取失败（断点已保留）");
            }
            await refreshWorkflows(false);
          });
          pullBtn.disabled = isRunning;
          pullBtn.dataset.wfTaskBtn = wfTaskKey;
          if (isRunning && typeof api.modelsCancel === "function") {
            const pBtn = mkOp("暂停", "", () => api.modelsCancel(wfTaskKey));
            pBtn.dataset.wfPauseBtn = wfTaskKey;
          }
          if (curTask && curTask.status !== "done") {
            const progInfo = document.createElement("div");
            progInfo.className = "pk-sub pk-mono";
            progInfo.dataset.wfTaskSub = wfTaskKey;
            const mbDone = ((Number(curTask.receivedBytes) || 0) / 1024 / 1024).toFixed(1);
            const mbAll = curTask.totalBytes > 0 ? (curTask.totalBytes / 1024 / 1024).toFixed(1) : "?";
            const sp = curTask.speedBps >= 1024 * 1024 ? ` · ${(curTask.speedBps / 1024 / 1024).toFixed(1)} MB/s` : "";
            progInfo.textContent = curTask.status === "running"
              ? `${curTask.filename || ""} (${curTask.pct || 0}% · ${mbDone}/${mbAll} MB${sp}${curTask.provider ? " · " + curTask.provider : ""})`
              : (curTask.message || "已暂停（保留断点）");
            card.appendChild(progInfo);
          }
        }
        if (it.executable !== false) {
          if (valInfo && (valMissNodes.length || valMissWeights.length || valInfo.status === "missing_nodes" || valInfo.status === "missing_weights")) {
            mkOp("补齐依赖", "pk-btn-primary", async () => {
              const r = await api.wfCheckDeps(pluginId, it.id);
              if (!r || !r.ok || !r.deps) return alert((r && r.error) || "依赖检查失败");
              openDepsModal({ id: it.id, title: r.title || it.title, deps: r.deps });
            });
          }
          mkOp("在 ComfyUI 中编辑", "pk-btn-primary", () => openWorkflowInEditor(it.id));
          if (typeof api.wfRepair === "function") {
            mkOp("修复适配", "", async () => {
              const rr = await api.wfRepair(pluginId, { id: it.id });
              if (!rr || !rr.ok) return alert("修复失败：" + ((rr && rr.error) || "未知错误"));
              await refreshWorkflows(true);
              openDepsModal({
                id: rr.id || it.id,
                title: rr.title || it.title,
                deps: rr.deps || { hasMissing: false, missingNodes: [], missingWeights: [], summaryText: "依赖检查完成" },
                repair: { changed: !!rr.changed, repairs: rr.repairs || [], mappedPorts: rr.mappedPorts || null },
              });
            });
          }
          mkOp("在试跑中打开", "", () => {
            state.pgWorkflowId = it.id;
            switchTab("playground");
            loadPlaygroundSchema(it.id);
          });
        }
        if (!it.readOnly) {
          mkOp("重命名", "", () => openRenameModal(it));
          mkOp("删除", "pk-btn-danger", async () => {
            if (!confirm(`确定删除工作流「${it.title}」？`)) return;
            const dr = await api.wfDelete(pluginId, it.id);
            if (!dr || !dr.ok) alert("删除失败：" + ((dr && dr.error) || "未知错误"));
            await refreshWorkflows(false);
          });
        }
        card.appendChild(ops);
        sec.appendChild(card);
      }
      host.appendChild(sec);
    }
  }

  $("wfSearch").addEventListener("input", renderWorkflowList);
  $("btnWfRefresh").addEventListener("click", () => refreshWorkflows(true));
  $("btnWfImport").addEventListener("click", async () => {
    const picked = await api.wfPickJson();
    if (!picked || !picked.ok || !picked.filePath) return;
    const r = await api.wfImport(pluginId, { filePath: picked.filePath });
    if (!r || !r.ok) alert("导入失败：" + ((r && r.error) || "未知错误"));
    else if (r.notice) alert(r.notice);
    await refreshWorkflows(true);
    if (r && r.ok && r.record && ((r.deps && r.deps.hasMissing) || (r.repair && r.repair.changed))) {
      openDepsModal({ id: r.record.id, title: r.record.title, deps: r.deps, repair: r.repair });
    }
  });

  /* ── Persistent Modals（只能通过按钮 / ✕ / Esc 关闭） ── */
  function openModal(id) {
    const el = $(id);
    if (!el) return;
    el.hidden = false;
    el.style.display = "flex";
  }
  function closeModal(id) {
    const el = $(id);
    if (!el) return;
    el.hidden = true;
    el.style.display = "none";
  }

  let depsModalState = { id: "", title: "", deps: null, repair: null };
  function renderDepsModal() {
    const d = depsModalState.deps;
    const rep = depsModalState.repair;
    if (!d && !rep) return;
    const missNodes = d && Array.isArray(d.missingNodes) ? d.missingNodes : [];
    const missWeights = d && Array.isArray(d.missingWeights) ? d.missingWeights : [];
    const repairs = rep && Array.isArray(rep.repairs) ? rep.repairs : [];
    const mapped = rep && rep.mappedPorts ? rep.mappedPorts : null;
    $("depsModalTitle").textContent = depsModalState.title
      ? `适配与依赖检查 · ${depsModalState.title}`
      : "工作流适配与依赖检查";
    const badge = $("depsSummaryBadge");
    if (d && d.hasMissing) {
      badge.className = "pk-pill is-warn";
      badge.textContent = d.summaryText || "存在缺失依赖";
    } else if (rep && rep.changed) {
      badge.className = "pk-pill is-ok";
      badge.textContent = `已自动修复 ${repairs.length} 项`;
    } else {
      badge.className = "pk-pill is-ok";
      badge.textContent = "全部就绪";
    }
    const modeLabel = !d
      ? "已完成结构兼容适配"
      : d.nodeCheckMode === "live"
        ? "节点校验：实时 ComfyUI (/object_info)"
        : d.nodeCheckMode === "offline_disk"
          ? "节点校验：离线目录扫描（custom_nodes + 内核）"
          : "插件 ComfyUI 目录尚未就绪，仅完成权重清单提取";
    $("depsModalMeta").textContent = modeLabel;

    const repSec = $("depsRepairsSection");
    const repList = $("depsRepairsList");
    if (repSec && repList) {
      repList.innerHTML = "";
      repSec.hidden = repairs.length === 0;
      for (const item of repairs) {
        const row = document.createElement("div");
        row.className = "cc-deps-row";
        const tx = document.createElement("div");
        tx.className = "cc-deps-row-meta";
        tx.textContent = "• " + String((item && item.text) || item || "");
        row.appendChild(tx);
        repList.appendChild(row);
      }
    }

    const portsSec = $("depsPortsSection");
    const portsList = $("depsPortsList");
    if (portsSec && portsList) {
      portsList.innerHTML = "";
      const media = mapped && Array.isArray(mapped.mediaInputs) ? mapped.mediaInputs : [];
      const vars = mapped && Array.isArray(mapped.params) ? mapped.params : [];
      const outs = mapped && Array.isArray(mapped.outputs) ? mapped.outputs : [];
      const chips = [];
      for (const m of media) chips.push(`输入端子：${m.label || m.key}${m.optional ? "（可选）" : ""}`);
      for (const p of vars) {
        const vStr = p.defaultValue !== "" && p.defaultValue != null ? `=${p.defaultValue}` : "";
        chips.push(`变量：${p.label || p.key}${vStr}`);
      }
      for (const o of outs) chips.push(`输出：${o.classType || o.outputKind}`);
      portsSec.hidden = chips.length === 0;
      for (const c of chips) {
        const el = document.createElement("span");
        el.className = "cc-port-chip";
        el.textContent = c;
        portsList.appendChild(el);
      }
    }

    const nodesSec = $("depsNodesSection");
    const nodesList = $("depsNodesList");
    const pullAllNodesBtn = $("btnDepsPullAllNodes");
    nodesList.innerHTML = "";
    nodesSec.hidden = missNodes.length === 0;
    const knownMissingPacks = Array.from(new Set(missNodes.map((n) => n && n.packHint).filter(Boolean)));
    if (pullAllNodesBtn) {
      pullAllNodesBtn.hidden = knownMissingPacks.length === 0 || typeof api.wfEnsureNodes !== "function";
      pullAllNodesBtn.onclick = async () => {
        pullAllNodesBtn.disabled = true;
        pullAllNodesBtn.textContent = "后台拉取中…";
        try {
          const r = await api.wfEnsureNodes(pluginId, { workflowId: depsModalState.id, packs: knownMissingPacks });
          if (r && !r.ok && !r.paused && r.error !== "cancelled") {
            alert((r && (r.message || r.error)) || "节点拉取失败（断点已保留）");
          }
          await recheckDepsModal();
        } finally {
          pullAllNodesBtn.disabled = false;
          pullAllNodesBtn.textContent = "一键拉取全部已知节点";
        }
      };
    }
    for (const n of missNodes) {
      const row = document.createElement("div");
      row.className = "cc-deps-row";
      const main = document.createElement("div");
      main.className = "cc-deps-row-main";
      const nm = document.createElement("div");
      nm.className = "cc-deps-row-name pk-mono";
      nm.textContent = n.classType || String(n);
      const mt = document.createElement("div");
      mt.className = "cc-deps-row-meta";
      const metaParts = [];
      if (Array.isArray(n.nodeIds) && n.nodeIds.length) metaParts.push("工作流节点 #" + n.nodeIds.join(", #"));
      if (n.packHint) metaParts.push("推荐节点包：" + n.packHint);
      mt.textContent = metaParts.join(" · ") || "第三方自定义节点";
      main.appendChild(nm);
      main.appendChild(mt);
      row.appendChild(main);
      if (n.packHint && typeof api.wfEnsureNodes === "function") {
        const pullOneBtn = document.createElement("button");
        pullOneBtn.type = "button";
        pullOneBtn.className = "pk-btn pk-btn-primary pk-btn-sm";
        pullOneBtn.textContent = "一键拉取节点";
        pullOneBtn.onclick = async () => {
          pullOneBtn.disabled = true;
          pullOneBtn.textContent = "拉取中…";
          try {
            const r = await api.wfEnsureNodes(pluginId, { workflowId: depsModalState.id, packs: [n.packHint] });
            if (r && !r.ok && !r.paused && r.error !== "cancelled") {
              alert((r && (r.message || r.error)) || "节点拉取失败");
            }
            await recheckDepsModal();
          } finally {
            pullOneBtn.disabled = false;
            pullOneBtn.textContent = "一键拉取节点";
          }
        };
        row.appendChild(pullOneBtn);
      }
      nodesList.appendChild(row);
    }

    const weightsSec = $("depsWeightsSection");
    const weightsList = $("depsWeightsList");
    weightsList.innerHTML = "";
    weightsSec.hidden = missWeights.length === 0;
    for (const w of missWeights) {
      const row = document.createElement("div");
      row.className = "cc-deps-row";
      const main = document.createElement("div");
      main.className = "cc-deps-row-main";
      const nm = document.createElement("div");
      nm.className = "cc-deps-row-name pk-mono";
      nm.textContent = w.file || "";
      const mt = document.createElement("div");
      mt.className = "cc-deps-row-meta";
      mt.textContent = `${w.classType}.${w.field} → models/${w.targetSubdir || "checkpoints"}/`;
      main.appendChild(nm);
      main.appendChild(mt);
      row.appendChild(main);
      const supBtn = document.createElement("button");
      supBtn.type = "button";
      supBtn.className = "pk-btn pk-btn-sm";
      supBtn.textContent = "选择本地文件补充";
      supBtn.onclick = async () => {
        supBtn.disabled = true;
        try {
          const sr = await api.wfSupplyWeight(pluginId, {
            targetSubdir: w.targetSubdir || "checkpoints",
            expectedName: w.file || "",
          });
          if (sr && sr.ok) await recheckDepsModal();
          else if (sr && !sr.canceled && sr.error) alert(sr.message || sr.error);
        } finally {
          supBtn.disabled = false;
        }
      };
      row.appendChild(supBtn);
      weightsList.appendChild(row);
    }

    $("depsReadyBox").hidden = !!(d && d.hasMissing);
    $("btnDepsAskAgent").hidden = !(d && d.hasMissing);
  }

  function openDepsModal({ id, title, deps, repair }) {
    depsModalState = { id: String(id || ""), title: String(title || ""), deps: deps || null, repair: repair || null };
    $("depsAgentStatus").hidden = true;
    $("depsAgentStatus").textContent = "";
    renderDepsModal();
    openModal("depsModal");
  }

  async function recheckDepsModal() {
    if (!depsModalState.id) return;
    $("btnDepsRecheck").disabled = true;
    try {
      const r = await api.wfCheckDeps(pluginId, depsModalState.id);
      if (r && r.ok && r.deps) {
        depsModalState.deps = r.deps;
        renderDepsModal();
        await refreshWorkflows(false);
      }
    } finally {
      $("btnDepsRecheck").disabled = false;
    }
  }

  $("btnDepsCloseX").addEventListener("click", () => closeModal("depsModal"));
  $("btnDepsClose").addEventListener("click", () => closeModal("depsModal"));
  $("btnDepsRecheck").addEventListener("click", () => recheckDepsModal());
  $("btnDepsOpenNodesDir").addEventListener("click", () => {
    const p = depsModalState.deps && (depsModalState.deps.customNodesDir || depsModalState.deps.comfyDir);
    if (p) api.openPath(p);
  });
  $("btnDepsOpenModelsDir").addEventListener("click", () => {
    const p = depsModalState.deps && (depsModalState.deps.modelsDir || depsModalState.deps.comfyDir);
    if (p) api.openPath(p);
  });
  $("btnDepsAskAgent").addEventListener("click", async () => {
    const d = depsModalState.deps;
    if (!d) return;
    $("btnDepsAskAgent").disabled = true;
    try {
      const r = await api.wfAskAgentDeps(pluginId, {
        workflowId: depsModalState.id,
        workflowTitle: depsModalState.title,
        missingNodes: d.missingNodes || [],
        missingWeights: d.missingWeights || [],
      });
      const stEl = $("depsAgentStatus");
      if (r && r.ok) {
        stEl.hidden = false;
        stEl.textContent = "已将缺失节点与权重清单交给主窗口 Agent 会话寻找并下载，完成后可点「重新检查」验证。";
      } else {
        alert("交办 Agent 失败：" + ((r && (r.message || r.error)) || "主窗口未就绪"));
      }
    } finally {
      $("btnDepsAskAgent").disabled = false;
    }
  });

  $("btnWfPaste").addEventListener("click", () => {
    $("pasteTitleInput").value = "";
    $("pasteJsonInput").value = "";
    openModal("pasteModal");
    $("pasteJsonInput").focus();
  });
  $("btnPasteCloseX").addEventListener("click", () => closeModal("pasteModal"));
  $("btnPasteCancel").addEventListener("click", () => closeModal("pasteModal"));
  $("btnPasteOk").addEventListener("click", async () => {
    const text = $("pasteJsonInput").value;
    const title = $("pasteTitleInput").value;
    const r = await api.wfImport(pluginId, { text, title });
    if (!r || !r.ok) return alert("导入失败：" + ((r && r.error) || "未知错误"));
    if (r.notice) alert(r.notice);
    closeModal("pasteModal");
    await refreshWorkflows(true);
    if (r.record && ((r.deps && r.deps.hasMissing) || (r.repair && r.repair.changed))) {
      openDepsModal({ id: r.record.id, title: r.record.title, deps: r.deps, repair: r.repair });
    }
  });

  function openRenameModal(it) {
    state.renameTargetId = it.id;
    $("renameInput").value = it.title || "";
    openModal("renameModal");
    $("renameInput").focus();
  }
  $("btnRenameCloseX").addEventListener("click", () => closeModal("renameModal"));
  $("btnRenameCancel").addEventListener("click", () => closeModal("renameModal"));
  $("btnRenameOk").addEventListener("click", async () => {
    const r = await api.wfRename(pluginId, state.renameTargetId, $("renameInput").value);
    if (!r || !r.ok) return alert("重命名失败：" + ((r && r.error) || "未知错误"));
    closeModal("renameModal");
    await refreshWorkflows(false);
  });

  /* ── 内嵌 ComfyUI 编辑器浮层 (persistent) ── */
  function applyEditorView(v) {
    const overlay = $("editorOverlay");
    const frame = $("editorFrame");
    if (!v || !v.open) {
      overlay.hidden = true;
      overlay.style.display = "none";
      if (frame && frame.src !== "about:blank") frame.src = "about:blank";
      return;
    }
    state.editorWfId = v.workflowId || "";
    $("editorTitle").textContent = v.title ? `编辑：${v.title}` : "ComfyUI 工作流编辑器";
    if (v.relPath) {
      $("editorFileBadge").hidden = false;
      $("editorFileBadge").textContent = v.relPath;
    } else {
      $("editorFileBadge").hidden = true;
    }
    $("editorNote").textContent = v.note || "";
    overlay.hidden = false;
    overlay.style.display = "flex";
    if (v.url) {
      const nextUrl = String(v.url).replace(/\/+$/, "") + "/";
      const curUrl = String((frame && frame.src) || "");
      if (curUrl !== nextUrl && curUrl !== String(v.url)) {
        frame.src = v.url;
      }
    }
  }

  async function openWorkflowInEditor(wfId) {
    applyEditorView({ open: true, workflowId: wfId, title: "准备中…", note: "正在启动或连接 ComfyUI…", url: "" });
    const r = await api.wfOpenInEditor(pluginId, wfId);
    if (!r || !r.ok) {
      applyEditorView({ open: false });
      setConsoleOpen(true);
      alert("无法打开 ComfyUI 编辑器：" + ((r && r.error) || "未知错误"));
      return;
    }
    applyEditorView(r.view);
  }

  $("btnEditorSaveSync").addEventListener("click", async () => {
    $("btnEditorSaveSync").disabled = true;
    try {
      const r = await api.wfEditorSaveSync(pluginId, { id: state.editorWfId });
      if (!r || !r.ok) alert("同步失败：" + ((r && r.error) || "未知错误"));
      else {
        state.editorWfId = r.id;
        $("editorNote").textContent = `已同步「${r.title}」回工作流库与画布`;
        await refreshWorkflows(false);
      }
    } finally {
      $("btnEditorSaveSync").disabled = false;
    }
  });
  $("btnEditorOpenExternal").addEventListener("click", () => api.openComfyUI(pluginId, true));
  $("btnEditorClose").addEventListener("click", async () => {
    await api.wfEditorClose(pluginId);
    applyEditorView({ open: false });
  });

  window.addEventListener("keydown", (ev) => {
    if (ev.key !== "Escape") return;
    if (!$("depsModal").hidden) closeModal("depsModal");
    else if (!$("loraUrlModal").hidden) closeModal("loraUrlModal");
    else if (!$("loraMetaModal").hidden) closeModal("loraMetaModal");
    else if (!$("pasteModal").hidden) closeModal("pasteModal");
    else if (!$("renameModal").hidden) closeModal("renameModal");
    else if (!$("editorOverlay").hidden) {
      api.wfEditorClose(pluginId);
      applyEditorView({ open: false });
    }
  });

  /* ── LoRA 库（仅 hasLoraManager === true 的插件启用） ── */
  async function refreshLoras() {
    if (!state.spec || !state.spec.hasLoraManager || !api.loraList) return;
    const r = await api.loraList(pluginId).catch(() => null);
    if (r && r.ok) {
      state.loraData = {
        items: Array.isArray(r.items) ? r.items : [],
        presets: Array.isArray(r.presets) ? r.presets : [],
        lorasDir: String(r.lorasDir || ""),
      };
      renderLoras();
    }
  }

  function renderLoras() {
    const host = $("loraListHost");
    if (!host) return;
    const q = String(($("loraSearch") && $("loraSearch").value) || "").trim().toLowerCase();
    const cat = state.loraCat || "all";
    const items = (state.loraData.items || []).filter((it) => {
      if (cat === "installed" && !it.installed) return false;
      if (cat === "anime" && it.category !== "anime") return false;
      if (cat === "realism" && it.category !== "realism") return false;
      if (cat === "official" && it.category !== "official") return false;
      if (cat === "functional" && it.category !== "functional" && it.category !== "edit") return false;
      if (!q) return true;
      const hay = [it.name, it.filename, it.triggerWords, it.description, ...(it.tags || [])].join(" ").toLowerCase();
      return hay.includes(q);
    });
    host.innerHTML = "";
    if (!items.length) {
      const empty = document.createElement("div");
      empty.className = "pk-sub";
      empty.textContent = "没有匹配的 LoRA。可切换分类或点击右上角「导入本地 .safetensors / 从链接下载」。";
      host.appendChild(empty);
      return;
    }
    for (const it of items) {
      const card = document.createElement("div");
      card.className = "cc-lora-card";

      const head = document.createElement("div");
      head.className = "cc-lora-card-head";
      const titleCol = document.createElement("div");
      titleCol.className = "cc-stack";
      titleCol.style.gap = "2px";
      titleCol.style.flex = "1";
      const t = document.createElement("div");
      t.className = "cc-lora-title";
      t.textContent = it.name || it.filename;
      const f = document.createElement("div");
      f.className = "cc-lora-file pk-mono";
      f.textContent = `${it.filename}${it.sizeMb ? ` · ${it.sizeMb} MB` : ""}`;
      titleCol.appendChild(t);
      titleCol.appendChild(f);
      const badge = document.createElement("span");
      badge.className = "pk-pill " + (it.installed ? "is-ok" : it.downloading ? "is-info" : "is-muted");
      badge.textContent = it.installed ? "已安装" : it.downloading ? `下载 ${it.downloadPct || 0}%` : "未下载";
      head.appendChild(titleCol);
      head.appendChild(badge);
      card.appendChild(head);

      if (it.description) {
        const desc = document.createElement("div");
        desc.className = "cc-lora-desc";
        desc.textContent = it.description;
        card.appendChild(desc);
      }

      const tagsRow = document.createElement("div");
      tagsRow.className = "cc-lora-tags";
      const strTag = document.createElement("span");
      strTag.className = "cc-lora-tag pk-mono";
      strTag.textContent = `推荐权重 ${Number(it.defaultStrength != null ? it.defaultStrength : 0.85).toFixed(2)}`;
      tagsRow.appendChild(strTag);
      if (it.triggerWords) {
        const tw = document.createElement("span");
        tw.className = "cc-lora-tag pk-mono";
        tw.textContent = `触发词: ${it.triggerWords}`;
        tagsRow.appendChild(tw);
      }
      card.appendChild(tagsRow);

      if (it.downloading) {
        const prog = document.createElement("div");
        prog.className = "pk-progress";
        const bar = document.createElement("i");
        bar.style.width = `${Math.max(4, Math.min(100, Number(it.downloadPct) || 0))}%`;
        prog.appendChild(bar);
        card.appendChild(prog);
      }

      const acts = document.createElement("div");
      acts.className = "cc-lora-actions";
      if (!it.installed) {
        const dlBtn = document.createElement("button");
        dlBtn.type = "button";
        dlBtn.className = "pk-btn pk-btn-primary pk-btn-sm";
        dlBtn.disabled = !!it.downloading;
        const spTxt = Number(it.speedBps) >= 1024 * 1024 ? ` ${(it.speedBps / 1024 / 1024).toFixed(1)} MB/s` : "";
        dlBtn.textContent = it.downloading ? `下载中 ${it.downloadPct || 0}%${spTxt}` : "一键下载";
        dlBtn.onclick = async () => {
          dlBtn.disabled = true;
          dlBtn.textContent = "下载中…";
          const res = await api.loraDownload(pluginId, { id: it.id, filename: it.filename });
          if (res && !res.ok && !res.paused && res.error !== "cancelled") {
            alert("下载失败（断点已保留）：" + ((res && (res.message || res.error)) || "未知错误"));
          }
          await refreshLoras();
        };
        acts.appendChild(dlBtn);
        if (it.downloading && typeof api.modelsCancel === "function") {
          const pauseBtn = document.createElement("button");
          pauseBtn.type = "button";
          pauseBtn.className = "pk-btn pk-btn-sm";
          pauseBtn.textContent = "暂停";
          pauseBtn.onclick = () => api.modelsCancel(it.downloadTaskKey || `${pluginId}::lora::${it.filename}`);
          acts.appendChild(pauseBtn);
        }
      }
      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "pk-btn pk-btn-sm";
      editBtn.textContent = "编辑触发词";
      editBtn.onclick = () => {
        state.loraMetaTarget = it.filename;
        $("loraMetaFilename").textContent = it.filename;
        $("loraMetaName").value = it.name || "";
        $("loraMetaTriggers").value = it.triggerWords || "";
        $("loraMetaStrength").value = String(it.defaultStrength != null ? it.defaultStrength : 0.85);
        openModal("loraMetaModal");
      };
      acts.appendChild(editBtn);

      if (it.installed) {
        const delBtn = document.createElement("button");
        delBtn.type = "button";
        delBtn.className = "pk-btn pk-btn-danger pk-btn-sm";
        delBtn.textContent = "删除";
        delBtn.onclick = async () => {
          if (!confirm(`确定删除本地 LoRA 文件 ${it.filename}？`)) return;
          const res = await api.loraDelete(pluginId, it.filename);
          if (!res || !res.ok) alert("删除失败：" + ((res && res.message) || "未知错误"));
          await refreshLoras();
        };
        acts.appendChild(delBtn);
      }
      card.appendChild(acts);
      host.appendChild(card);
    }
  }

  if ($("loraSearch")) $("loraSearch").addEventListener("input", renderLoras);
  if ($("loraCatTabs")) {
    $("loraCatTabs").addEventListener("click", (ev) => {
      const btn = ev.target && ev.target.closest("button[data-cat]");
      if (!btn) return;
      state.loraCat = btn.dataset.cat || "all";
      $("loraCatTabs").querySelectorAll("button[data-cat]").forEach((b) => b.classList.toggle("is-active", b === btn));
      renderLoras();
    });
  }
  if ($("btnLoraRefresh")) $("btnLoraRefresh").addEventListener("click", refreshLoras);
  if ($("btnLoraOpenDir")) {
    $("btnLoraOpenDir").addEventListener("click", () => {
      if (state.loraData.lorasDir) api.openPath(state.loraData.lorasDir);
    });
  }
  if ($("btnLoraPickFile")) {
    $("btnLoraPickFile").addEventListener("click", async () => {
      const r = await api.loraPickFile(pluginId);
      if (r && !r.canceled && !r.ok) alert("导入失败：" + (r.message || r.error || "未知错误"));
      await refreshLoras();
    });
  }
  if ($("btnLoraAddUrl")) {
    $("btnLoraAddUrl").addEventListener("click", () => {
      $("loraUrlInput").value = "";
      $("loraUrlFilename").value = "";
      $("loraUrlName").value = "";
      $("loraUrlTriggers").value = "";
      openModal("loraUrlModal");
      $("loraUrlInput").focus();
    });
  }
  if ($("btnLoraUrlCloseX")) $("btnLoraUrlCloseX").addEventListener("click", () => closeModal("loraUrlModal"));
  if ($("btnLoraUrlCancel")) $("btnLoraUrlCancel").addEventListener("click", () => closeModal("loraUrlModal"));
  if ($("btnLoraUrlOk")) {
    $("btnLoraUrlOk").addEventListener("click", async () => {
      const url = String($("loraUrlInput").value || "").trim();
      if (!url) return alert("请输入下载链接");
      closeModal("loraUrlModal");
      const res = await api.loraDownload(pluginId, {
        url,
        filename: String($("loraUrlFilename").value || "").trim(),
        name: String($("loraUrlName").value || "").trim(),
        triggerWords: String($("loraUrlTriggers").value || "").trim(),
      });
      if (!res || !res.ok) alert("下载失败：" + ((res && (res.message || res.error)) || "未知错误"));
      await refreshLoras();
    });
  }
  if ($("btnLoraMetaCloseX")) $("btnLoraMetaCloseX").addEventListener("click", () => closeModal("loraMetaModal"));
  if ($("btnLoraMetaCancel")) $("btnLoraMetaCancel").addEventListener("click", () => closeModal("loraMetaModal"));
  if ($("btnLoraMetaOk")) {
    $("btnLoraMetaOk").addEventListener("click", async () => {
      const fn = state.loraMetaTarget;
      if (!fn) return closeModal("loraMetaModal");
      const res = await api.loraUpdateMeta(pluginId, fn, {
        name: $("loraMetaName").value,
        triggerWords: $("loraMetaTriggers").value,
        defaultStrength: Number($("loraMetaStrength").value),
      });
      if (!res || !res.ok) return alert("保存失败：" + ((res && (res.message || res.error)) || "未知错误"));
      closeModal("loraMetaModal");
      await refreshLoras();
    });
  }

  /* ── 快速试跑（基于工作流 Schema 自动生成表单） ── */
  async function refreshPlaygroundWorkflowList() {
    if (!state.wfData.items.length) await refreshWorkflows(false);
    const sel = $("pgWfSelect");
    const cur = state.pgWorkflowId || sel.value;
    sel.innerHTML = "";
    const usable = state.wfData.items.filter((it) => it && it.executable !== false);
    for (const it of usable) {
      const o = document.createElement("option");
      o.value = it.id;
      o.textContent = `${it.title || it.id} (${it.group === "builtin" ? "内置" : it.group === "comfy" ? "ComfyUI" : "我的"})`;
      if (it.id === cur) o.selected = true;
      sel.appendChild(o);
    }
    if (!sel.value && usable.length) sel.value = usable[0].id;
    state.pgWorkflowId = sel.value;
    if (state.pgWorkflowId) await loadPlaygroundSchema(state.pgWorkflowId);
  }

  async function loadPlaygroundSchema(wfId) {
    if (!wfId) return;
    const r = await api.wfGet(pluginId, wfId);
    if (!r || !r.ok) return;
    state.pgSchema = r;
    const params = Array.isArray(r.suggestedParams) ? r.suggestedParams : [];
    const host = $("pgFormHost");
    host.innerHTML = "";
    for (const p of params) {
      if (state.pgValues[p.key] === undefined) state.pgValues[p.key] = p.defaultValue;
      const val = state.pgValues[p.key];
      const field = document.createElement("div");
      field.className = "cc-stack";
      const lbl = document.createElement("label");
      lbl.className = "pk-label";
      lbl.textContent = `${p.label || p.key} (${p.type})`;
      field.appendChild(lbl);

      if (p.type === "text") {
        const ta = document.createElement("textarea");
        ta.className = "pk-textarea";
        ta.value = String(val == null ? "" : val);
        ta.addEventListener("input", () => { state.pgValues[p.key] = ta.value; });
        field.appendChild(ta);
      } else if (p.type === "enum" && Array.isArray(p.options) && p.options.length) {
        const sel = document.createElement("select");
        sel.className = "pk-select";
        for (const opt of p.options) {
          const o = document.createElement("option");
          o.value = opt;
          o.textContent = opt;
          if (String(val) === String(opt)) o.selected = true;
          sel.appendChild(o);
        }
        sel.addEventListener("change", () => { state.pgValues[p.key] = sel.value; });
        field.appendChild(sel);
      } else if (p.type === "boolean") {
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = !!val;
        cb.addEventListener("change", () => { state.pgValues[p.key] = cb.checked; });
        field.appendChild(cb);
      } else if (p.type === "number" || p.type === "seed") {
        const inp = document.createElement("input");
        inp.type = "number";
        inp.className = "pk-input";
        if (p.min != null) inp.min = p.min;
        if (p.max != null) inp.max = p.max;
        if (p.step != null) inp.step = p.step;
        inp.value = val != null ? String(val) : "0";
        inp.addEventListener("input", () => { state.pgValues[p.key] = Number(inp.value); });
        field.appendChild(inp);
      } else if (p.type === "image" || p.type === "mask" || p.type === "video" || p.type === "audio" || p.type === "image_list") {
        const dz = document.createElement("div");
        dz.className = "cc-dropzone";
        const pTxt = document.createElement("span");
        pTxt.className = "cc-dropzone-path";
        pTxt.textContent = Array.isArray(val) ? val.join(", ") || "拖入或选择文件…" : String(val || "拖入或选择文件…");
        const pickBtn = document.createElement("button");
        pickBtn.type = "button";
        pickBtn.className = "pk-btn pk-btn-sm";
        pickBtn.textContent = "选择文件";
        pickBtn.onclick = async () => {
          const pr = await api.pickFile(p.type === "video" ? "video" : p.type === "audio" ? "audio" : "image");
          if (pr && pr.ok && pr.filePath) {
            state.pgValues[p.key] = p.type === "image_list" ? [pr.filePath] : pr.filePath;
            pTxt.textContent = pr.filePath;
          }
        };
        dz.addEventListener("dragover", (e) => { e.preventDefault(); dz.classList.add("is-hover"); });
        dz.addEventListener("dragleave", () => dz.classList.remove("is-hover"));
        dz.addEventListener("drop", (e) => {
          e.preventDefault();
          dz.classList.remove("is-hover");
          const files = e.dataTransfer && e.dataTransfer.files;
          if (!files || !files.length) return;
          const paths = Array.from(files).map((f) => api.getPathForFile(f)).filter(Boolean);
          if (!paths.length) return;
          state.pgValues[p.key] = p.type === "image_list" ? paths : paths[0];
          pTxt.textContent = Array.isArray(state.pgValues[p.key]) ? paths.join(", ") : paths[0];
        });
        dz.appendChild(pTxt);
        dz.appendChild(pickBtn);
        field.appendChild(dz);
      }
      host.appendChild(field);
    }
  }

  $("pgWfSelect").addEventListener("change", () => {
    state.pgWorkflowId = $("pgWfSelect").value;
    state.pgValues = {};
    loadPlaygroundSchema(state.pgWorkflowId);
  });
  $("btnPgReloadSchema").addEventListener("click", () => loadPlaygroundSchema(state.pgWorkflowId));

  function renderPreview(result) {
    const host = $("pgPreviewHost");
    host.innerHTML = "";
    const outs = Array.isArray(result && result.outputs) && result.outputs.length
      ? result.outputs
      : result && result.path
        ? [{ path: result.path, kind: (state.spec && state.spec.defaultOutputKind) || "image", label: "输出" }]
        : [];
    if (!outs.length) {
      const errBox = document.createElement("div");
      errBox.className = "cc-preview-error";
      const errMsg = (result && (result.message || result.error)) || "无产物";
      errBox.textContent = result && result.error === "cancelled" ? "任务已取消" : ("生成失败：" + errMsg);
      host.appendChild(errBox);
      $("btnPgOpenOutDir").hidden = true;
      return;
    }
    state.lastOutPath = outs[0].path;
    $("btnPgOpenOutDir").hidden = false;
    for (const item of outs) {
      const fileUrl = "file:///" + String(item.path).replace(/\\/g, "/");
      if (item.kind === "video" || /\.(mp4|webm|mov)$/i.test(item.path)) {
        const v = document.createElement("video");
        v.className = "cc-preview-media";
        v.controls = true;
        v.src = fileUrl;
        host.appendChild(v);
      } else if (item.kind === "audio" || /\.(wav|mp3|flac)$/i.test(item.path)) {
        const a = document.createElement("audio");
        a.controls = true;
        a.src = fileUrl;
        host.appendChild(a);
      } else {
        const img = document.createElement("img");
        img.className = "cc-preview-media";
        img.src = fileUrl;
        host.appendChild(img);
      }
      const cap = document.createElement("div");
      cap.className = "pk-sub pk-mono";
      cap.textContent = `${item.label || "输出"}: ${item.path}`;
      host.appendChild(cap);
    }
  }

  $("btnPgRun").addEventListener("click", async () => {
    if (!state.pgWorkflowId || state.pgRunning) return;
    state.pgRunning = true;
    $("btnPgRun").disabled = true;
    $("btnPgCancel").disabled = false;
    $("pgProgressBar").classList.remove("is-fail");
    $("pgStatusTxt").classList.remove("cc-status-fail");
    $("pgStatusTxt").textContent = "正在提交任务…";
    $("pgProgressBar").firstElementChild.style.width = "6%";
    try {
      const schema = state.pgSchema || {};
      const r = await api.wfRunTest(pluginId, {
        workflowId: state.pgWorkflowId,
        wfParams: Array.isArray(schema.suggestedParams) ? schema.suggestedParams : [],
        wfParamValues: state.pgValues,
        wfOutputs: Array.isArray(schema.defaultOutputs) ? schema.defaultOutputs : [],
      });
      if (r && r.ok) {
        $("pgProgressBar").classList.remove("is-fail");
        $("pgProgressBar").firstElementChild.style.width = "100%";
        $("pgStatusTxt").classList.remove("cc-status-fail");
        $("pgStatusTxt").textContent = "完成";
      } else {
        const isCancel = r && r.error === "cancelled";
        const msg = (r && (r.message || r.error)) || "执行失败";
        $("pgProgressBar").classList.toggle("is-fail", !isCancel);
        $("pgProgressBar").firstElementChild.style.width = "0%";
        $("pgStatusTxt").classList.toggle("cc-status-fail", !isCancel);
        $("pgStatusTxt").textContent = isCancel ? "已取消" : ("执行失败：" + msg);
      }
      renderPreview(r);
    } catch (e) {
      const msg = String((e && e.message) || e || "请求异常");
      $("pgProgressBar").classList.add("is-fail");
      $("pgProgressBar").firstElementChild.style.width = "0%";
      $("pgStatusTxt").classList.add("cc-status-fail");
      $("pgStatusTxt").textContent = "执行出错：" + msg;
      renderPreview({ ok: false, message: msg });
    } finally {
      state.pgRunning = false;
      $("btnPgRun").disabled = false;
      $("btnPgCancel").disabled = true;
    }
  });
  $("btnPgCancel").addEventListener("click", () => api.cancelGenerate(pluginId));
  $("btnPgOpenOutDir").addEventListener("click", () => {
    if (state.lastOutPath) api.openPath(state.lastOutPath);
  });

  /* ── 实时事件订阅 ── */
  api.onConsole((d) => {
    if (!d || (d.pluginId && d.pluginId !== pluginId)) return;
    pushLogLines(d.line || d.text || "");
  });
  api.onConsoleCleared((d) => {
    if (d && d.pluginId && d.pluginId !== pluginId) return;
    state.logLines = [];
    renderLogs();
  });
  api.onGpu((d) => {
    if (!d || (d.pluginId && d.pluginId !== pluginId)) return;
    renderGpu(d.gpu || d);
  });
  api.onProgress((d) => {
    if (!d || (d.pluginId && d.pluginId !== pluginId)) return;
    const isErr = !!(d.error || d.stage === "failed");
    const isCancel = d.stage === "cancelled";
    if (isErr || isCancel) {
      $("pgProgressBar").classList.toggle("is-fail", isErr);
      $("pgProgressBar").firstElementChild.style.width = "0%";
      $("pgStatusTxt").classList.toggle("cc-status-fail", isErr);
    } else {
      $("pgProgressBar").classList.remove("is-fail");
      $("pgStatusTxt").classList.remove("cc-status-fail");
      if (d.pct != null) $("pgProgressBar").firstElementChild.style.width = Math.max(0, Math.min(100, Number(d.pct) || 0)) + "%";
    }
    if (d.message) $("pgStatusTxt").textContent = d.message;
  });
  api.onStatusChanged((d) => {
    if (!d || (d.pluginId && d.pluginId !== pluginId)) return;
    refreshStatus();
  });
  api.onEditorViewChanged((d) => {
    if (!d || (d.pluginId && d.pluginId !== pluginId)) return;
    applyEditorView(d.view);
  });
  if (api.onModelsProgress) {
    api.onModelsProgress((ev) => {
      if (!ev || (ev.pluginId && ev.pluginId !== pluginId) || !ev.taskKey) return;
      state.activeDownloads.set(ev.taskKey, ev);
      const btn = document.querySelector(`[data-wf-task-btn="${CSS.escape(ev.taskKey)}"]`);
      const sub = document.querySelector(`[data-wf-task-sub="${CSS.escape(ev.taskKey)}"]`);
      if (ev.status === "running") {
        if (btn) {
          btn.disabled = true;
          btn.textContent = `后台拉取 ${ev.pct || 0}%`;
        }
        if (sub) {
          const mbDone = ((Number(ev.receivedBytes) || 0) / 1024 / 1024).toFixed(1);
          const mbAll = ev.totalBytes > 0 ? (ev.totalBytes / 1024 / 1024).toFixed(1) : "?";
          const sp = ev.speedBps >= 1024 * 1024 ? ` · ${(ev.speedBps / 1024 / 1024).toFixed(1)} MB/s` : "";
          sub.textContent = `${ev.filename || ""} (${ev.pct || 0}% · ${mbDone}/${mbAll} MB${sp}${ev.provider ? " · " + ev.provider : ""})`;
        } else {
          renderWorkflows();
        }
      } else {
        if (ev.status === "done") state.activeDownloads.delete(ev.taskKey);
        refreshWorkflows(false);
      }
    });
  }
  if (api.onLoraProgress) {
    api.onLoraProgress((d) => {
      if (!d || (d.pluginId && d.pluginId !== pluginId)) return;
      const hit = (state.loraData.items || []).find((x) => x.filename === d.filename);
      if (hit) {
        hit.downloading = !!d.active;
        hit.downloadPct = Number(d.pct) || 0;
        hit.speedBps = Number(d.speedBps) || 0;
        if (d.taskKey) hit.downloadTaskKey = d.taskKey;
        if (d.done) hit.installed = true;
        renderLoras();
      }
    });
  }
  if (api.onLorasChanged) {
    api.onLorasChanged((d) => {
      if (!d || (d.pluginId && d.pluginId !== pluginId)) return;
      refreshLoras();
    });
  }
  if (api.onSwitchTab) {
    api.onSwitchTab((d) => {
      if (!d || (d.pluginId && d.pluginId !== pluginId)) return;
      if (d.tab) switchTab(d.tab);
    });
  }

  /* ── 初始化 ── */
  (async function boot() {
    const sp = await api.getSpec(pluginId);
    if (sp && sp.ok) {
      state.spec = sp.spec;
      if (sp.theme) applyTheme(sp.theme);
      if ($("tabLoras")) $("tabLoras").hidden = !(sp.spec && sp.spec.hasLoraManager);
    }
    if (typeof api.modelsDownloadState === "function") {
      const ds = await api.modelsDownloadState(pluginId).catch(() => null);
      if (ds && ds.ok && Array.isArray(ds.tasks)) {
        for (const t of ds.tasks) {
          if (t && t.taskKey && t.status !== "done") state.activeDownloads.set(t.taskKey, t);
        }
      }
    }
    await refreshStatus();
    const g = await api.gpuProbe(pluginId).catch(() => null);
    renderGpu(g);
    const tail = await api.consoleTail(pluginId, 300).catch(() => null);
    if (tail && tail.text) {
      state.logLines = String(tail.text).split(/\r?\n/).filter((x) => x !== "");
    }
    await refreshWorkflows(false);
    if (state.spec && state.spec.hasLoraManager) await refreshLoras();
    const initTab = qs.get("tab");
    if (initTab && (initTab !== "loras" || (state.spec && state.spec.hasLoraManager))) {
      switchTab(initTab);
    }
    setInterval(() => {
      api.gpuProbe(pluginId).then(renderGpu).catch(() => {});
    }, 5000);
  })();
})();
