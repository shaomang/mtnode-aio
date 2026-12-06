"use strict";
(function () {
  const api = window.comfyConsoleApi;
  if (!api) return;

  const qs = new URLSearchParams(window.location.search || "");
  const pluginId = qs.get("plugin") || api.initialPluginId || "minimax-h3";
  const initialTheme = qs.get("theme") || api.initialTheme || "industrial";

  function applyTheme(name) {
    const valid = new Set(["industrial", "dsh", "endfield", "light", "skeuo-dark", "skeuo-light"]);
    const t = valid.has(String(name || "")) ? String(name) : "industrial";
    const mode = t === "light" || t === "skeuo-light" ? "light" : "dark";
    const skin = t === "skeuo-dark" || t === "skeuo-light" ? "skeuo" : "ef";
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
  };

  /* ── 标签切换 ── */
  function switchTab(tab) {
    for (const key of ["overview", "workflows", "playground"]) {
      const btn = document.querySelector(`.cc-tab[data-tab="${key}"]`);
      const panel = $(key === "overview" ? "panelOverview" : key === "workflows" ? "panelWorkflows" : "panelPlayground");
      const active = key === tab;
      if (btn) {
        btn.classList.toggle("is-active", active);
        btn.setAttribute("aria-selected", active ? "true" : "false");
      }
      if (panel) panel.hidden = !active;
    }
    if (tab === "workflows") refreshWorkflows(true);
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
        if (reqModels.length && !(it.modelsReady !== false && reqModels.every((m) => m.installed)) && typeof api.wfEnsureModels === "function") {
          const pullBtn = mkOp("拉取依赖模型", "pk-btn-primary", async () => {
            pullBtn.disabled = true;
            pullBtn.textContent = "正在拉取模型…";
            const onP = api.onModelsProgress
              ? api.onModelsProgress((ev) => {
                  if (!ev || ev.workflowId !== it.id) return;
                  pullBtn.textContent = `拉取 ${ev.pct || 0}% (${ev.provider || ""})`;
                })
              : null;
            try {
              const dr = await api.wfEnsureModels(pluginId, it.id);
              if (!dr || !dr.ok) {
                alert((dr && (dr.message || dr.error)) || "额外模型拉取失败");
              }
            } finally {
              if (typeof onP === "function") onP();
              pullBtn.disabled = false;
              await refreshWorkflows(false);
            }
          });
        }
        if (it.executable !== false) {
          mkOp("在 ComfyUI 中编辑", "pk-btn-primary", () => openWorkflowInEditor(it.id));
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
    if (!$("pasteModal").hidden) closeModal("pasteModal");
    else if (!$("renameModal").hidden) closeModal("renameModal");
    else if (!$("editorOverlay").hidden) {
      api.wfEditorClose(pluginId);
      applyEditorView({ open: false });
    }
  });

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
      host.innerHTML = `<div class="pk-sub">生成失败：${(result && (result.message || result.error)) || "无产物"}</div>`;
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
      $("pgProgressBar").firstElementChild.style.width = r && r.ok ? "100%" : "0%";
      $("pgStatusTxt").textContent = r && r.ok ? "完成" : ((r && (r.message || r.error)) || "失败");
      renderPreview(r);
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
    if (d.pct != null) $("pgProgressBar").firstElementChild.style.width = Math.max(0, Math.min(100, Number(d.pct) || 0)) + "%";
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

  /* ── 初始化 ── */
  (async function boot() {
    const sp = await api.getSpec(pluginId);
    if (sp && sp.ok) {
      state.spec = sp.spec;
      if (sp.theme) applyTheme(sp.theme);
    }
    await refreshStatus();
    const g = await api.gpuProbe(pluginId).catch(() => null);
    renderGpu(g);
    const tail = await api.consoleTail(pluginId, 300).catch(() => null);
    if (tail && tail.text) {
      state.logLines = String(tail.text).split(/\r?\n/).filter((x) => x !== "");
    }
    await refreshWorkflows(false);
    setInterval(() => {
      api.gpuProbe(pluginId).then(renderGpu).catch(() => {});
    }, 5000);
  })();
})();
