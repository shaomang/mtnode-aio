"use strict";

/* Standalone Raw ChatBox — independent of MTNode sessions/dsh.
 * Talks directly to the local llama.cpp OpenAI-compatible endpoint (/v1/chat/completions)
 * so users can test models cleanly with full native capabilities (thinking, vision, raw params). */
(() => {
  const STORAGE_KEY = "mtnode_llama_chatbox_v1";
  const $ = (id) => document.getElementById(id);

  const defaultParams = () => ({
    systemPrompt: "",
    temperature: 0.7,
    topP: 0.9,
    maxTokens: 0,
    presencePenalty: 0,
    frequencyPenalty: 0,
    thinkingMode: "auto", // auto | on | off
    jsonMode: false,
    extraJson: "",
  });

  function loadStore() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.threads) && parsed.threads.length) {
          return {
            activeId: parsed.activeId || parsed.threads[0].id,
            threads: parsed.threads,
            params: Object.assign(defaultParams(), parsed.params || {}),
            selectedModelId: parsed.selectedModelId || "",
            paramsOpen: parsed.paramsOpen !== false,
          };
        }
      }
    } catch {}
    const id = "cb_" + Date.now().toString(36);
    return {
      activeId: id,
      threads: [{ id, title: "新自由对话", messages: [], createdAt: Date.now() }],
      params: defaultParams(),
      selectedModelId: "",
      paramsOpen: true,
    };
  }

  const store = loadStore();
  let streaming = false;
  let abortCtrl = null;
  let pendingFiles = []; // { name, type, isImage, dataUrl?, text? }
  let renderRaf = 0;

  function scheduleStreamRender() {
    if (renderRaf) return;
    renderRaf = requestAnimationFrame(() => {
      renderRaf = 0;
      renderMessages();
    });
  }

  function saveStore() {
    try {
      // Strip huge base64 images before saving to localStorage if total exceeds ~2MB
      const compactThreads = store.threads.slice(0, 30).map((t) => ({
        id: t.id,
        title: t.title,
        createdAt: t.createdAt,
        messages: (t.messages || []).slice(-60).map((m) => ({
          role: m.role,
          content: m.content,
          thinking: m.thinking || "",
          stats: m.stats || null,
          error: m.error || "",
          attachments: (m.attachments || []).map((a) => ({
            name: a.name,
            isImage: !!a.isImage,
            previewUrl: a.isImage && a.dataUrl && a.dataUrl.length < 180000 ? a.dataUrl : "",
          })),
        })),
      }));
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          activeId: store.activeId,
          threads: compactThreads,
          params: store.params,
          selectedModelId: store.selectedModelId,
          paramsOpen: store.paramsOpen,
        }),
      );
    } catch {}
  }

  function appCtx() {
    return window.__llamaApp || null;
  }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function activeThread() {
    let t = store.threads.find((x) => x.id === store.activeId);
    if (!t) {
      t = store.threads[0];
      if (!t) {
        t = { id: "cb_" + Date.now().toString(36), title: "新自由对话", messages: [], createdAt: Date.now() };
        store.threads.unshift(t);
      }
      store.activeId = t.id;
    }
    return t;
  }

  function getModelsList() {
    const ctx = appCtx();
    return (ctx && ctx.state && Array.isArray(ctx.state.localModels)) ? ctx.state.localModels : [];
  }

  function currentModelEntry() {
    const list = getModelsList();
    if (!list.length) return null;
    if (store.selectedModelId) {
      const hit = list.find((m) => m.id === store.selectedModelId || m.servedName === store.selectedModelId);
      if (hit) return hit;
    }
    const running = list.find((m) => m.status === "running");
    const chosen = running || list[0];
    if (chosen) store.selectedModelId = chosen.id;
    return chosen;
  }

  function renderMarkdownSafe(src) {
    const text = String(src || "");
    if (!text) return "";
    // Extract fenced code blocks cleanly before escaping
    const parts = [];
    const fenceRe = /```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g;
    let lastIdx = 0;
    let match;
    while ((match = fenceRe.exec(text)) !== null) {
      if (match.index > lastIdx) parts.push({ type: "text", body: text.slice(lastIdx, match.index) });
      parts.push({ type: "code", lang: match[1] || "code", body: match[2] });
      lastIdx = match.index + match[0].length;
    }
    if (lastIdx < text.length) parts.push({ type: "text", body: text.slice(lastIdx) });

    return parts
      .map((p) => {
        if (p.type === "code") {
          const encoded = btoa(unescape(encodeURIComponent(p.body)));
          return (
            '<div class="cb-code-wrap">' +
            `<div class="cb-code-head"><span>${esc(p.lang)}</span><button class="pk-btn pk-btn-sm cb-copy-code" data-b64="${encoded}">复制代码</button></div>` +
            `<pre class="cb-pre"><code>${esc(p.body)}</code></pre>` +
            "</div>"
          );
        }
        let html = esc(p.body);
        html = html.replace(/`([^`\n]+)`/g, '<code class="cb-icode">$1</code>');
        html = html.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
        html = html.replace(/^### (.+)$/gm, '<div class="cb-h3">$1</div>');
        html = html.replace(/^## (.+)$/gm, '<div class="cb-h2">$1</div>');
        html = html.replace(/\n/g, "<br/>");
        return `<div class="cb-p">${html}</div>`;
      })
      .join("");
  }

  function splitInlineThink(rawText, extraReasoning) {
    let text = String(rawText || "");
    const thinks = [];
    if (extraReasoning) thinks.push(String(extraReasoning));
    text = text.replace(/<think>([\s\S]*?)<\/think>/g, (_m, inner) => {
      if (inner && inner.trim()) thinks.push(inner.trim());
      return "";
    });
    // Handle still-open <think> while streaming
    const openIdx = text.indexOf("<think>");
    if (openIdx >= 0) {
      const partial = text.slice(openIdx + 7);
      if (partial.trim()) thinks.push(partial.trim());
      text = text.slice(0, openIdx);
    }
    return { answer: text.trimStart(), thinking: thinks.join("\n\n").trim() };
  }

  function renderThreads() {
    const box = $("cbThreadList");
    if (!box) return;
    box.innerHTML = "";
    for (const t of store.threads) {
      const row = document.createElement("div");
      row.className = "cb-thread" + (t.id === store.activeId ? " active" : "");
      row.onclick = () => {
        if (streaming) return;
        store.activeId = t.id;
        saveStore();
        renderAll();
      };
      const title = document.createElement("span");
      title.className = "cb-thread-title";
      title.textContent = t.title || "新自由对话";
      const del = document.createElement("button");
      del.className = "cb-thread-del";
      del.title = "删除对话";
      del.textContent = "×";
      del.onclick = (ev) => {
        ev.stopPropagation();
        if (streaming) return;
        store.threads = store.threads.filter((x) => x.id !== t.id);
        if (!store.threads.length) {
          const nid = "cb_" + Date.now().toString(36);
          store.threads.push({ id: nid, title: "新自由对话", messages: [], createdAt: Date.now() });
        }
        if (store.activeId === t.id) store.activeId = store.threads[0].id;
        saveStore();
        renderAll();
      };
      row.appendChild(title);
      row.appendChild(del);
      box.appendChild(row);
    }
  }

  function renderModelBar() {
    const sel = $("cbModelSelect");
    const statusEl = $("cbModelState");
    const loadBtn = $("cbLoadModelBtn");
    const gpuTag = $("cbGpuTag");
    if (!sel || !statusEl || !loadBtn) return;

    const ctx = appCtx();
    const st = (ctx && ctx.state) || {};
    const list = getModelsList();
    const cur = currentModelEntry();

    sel.innerHTML = "";
    if (!list.length) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "暂无已下载模型（请先前往探索下载）";
      sel.appendChild(opt);
      sel.disabled = true;
      loadBtn.hidden = true;
      statusEl.innerHTML = '<span class="pk-pill"><i class="pk-dot"></i><span>无模型</span></span>';
    } else {
      sel.disabled = streaming;
      for (const m of list) {
        const opt = document.createElement("option");
        opt.value = m.id;
        const mark = m.status === "running" ? "● [运行中] " : "";
        const mm = m.hasMmproj ? " [多模态]" : "";
        opt.textContent = mark + (m.id.split("/").pop() || m.id) + (m.quant ? ` (${m.quant})` : "") + mm;
        if (cur && m.id === cur.id) opt.selected = true;
        sel.appendChild(opt);
      }
      if (cur && cur.status === "running") {
        statusEl.innerHTML = `<span class="pk-pill is-ok"><i class="pk-dot"></i><span>GPU 就绪 :${cur.port || ""}</span></span>`;
        loadBtn.hidden = true;
      } else if (cur && cur.status === "starting") {
        statusEl.innerHTML = '<span class="pk-pill is-run"><i class="pk-dot"></i><span>加载中…</span></span>';
        loadBtn.hidden = true;
      } else {
        statusEl.innerHTML = '<span class="pk-pill"><i class="pk-dot"></i><span>未加载（发送将自动加载）</span></span>';
        loadBtn.hidden = false;
        const isStrata = st.activeBackend === "strata";
        const strataReady = !!(st.backends && st.backends.strata && st.backends.strata.installed);
        loadBtn.disabled = isStrata
          ? (!st.apiUp || !strataReady)
          : (!st.apiUp || !st.gpuReady || (cur && cur.fit && cur.fit.state === "too_large"));
      }
    }

    if (gpuTag) {
      const isStrata = st.activeBackend === "strata";
      const strataReady = !!(st.backends && st.backends.strata && st.backends.strata.installed);
      if (!st.apiUp) {
        gpuTag.className = "tag warn";
        gpuTag.textContent = "管理服务未启动";
      } else if (isStrata) {
        if (!strataReady) {
          gpuTag.className = "tag warn";
          gpuTag.textContent = "Strata 未安装";
        } else {
          gpuTag.className = "tag info";
          gpuTag.textContent = "Strata · GPU+RAM";
        }
      } else if (!st.gpuReady) {
        gpuTag.className = "tag bad";
        gpuTag.textContent = "无可用 GPU";
      } else {
        const firstDev = (st.engineDevices && st.engineDevices[0]) || null;
        gpuTag.className = "tag ok";
        gpuTag.textContent = firstDev ? `${firstDev.id} · 仅 GPU` : "GPU ONLY";
      }
    }
  }

  function renderAttachments() {
    const bar = $("cbAttachBar");
    if (!bar) return;
    if (!pendingFiles.length) {
      bar.hidden = true;
      bar.innerHTML = "";
      return;
    }
    bar.hidden = false;
    bar.innerHTML = "";
    pendingFiles.forEach((f, idx) => {
      const chip = document.createElement("div");
      chip.className = "cb-attach-chip";
      chip.innerHTML = f.isImage
        ? `<img src="${esc(f.dataUrl)}" alt="" /><span>${esc(f.name)}</span>`
        : `<span class="mono">TXT</span><span>${esc(f.name)}</span>`;
      const x = document.createElement("button");
      x.textContent = "×";
      x.onclick = () => {
        pendingFiles.splice(idx, 1);
        renderAttachments();
      };
      chip.appendChild(x);
      bar.appendChild(chip);
    });
  }

  function renderMessages() {
    const feed = $("cbMessages");
    if (!feed) return;
    const t = activeThread();
    const msgs = t.messages || [];
    if (!msgs.length) {
      feed.innerHTML =
        '<div class="cb-welcome">' +
        '<div class="cb-welcome-title">独立自由对话 · RAW CHATBOX</div>' +
        '<div class="cb-welcome-sub">与 MTNode 智能会话完全解耦，直接连接本地 llama.cpp / Strata OpenAI 端点（<code>/v1/chat/completions</code>）。<br/>' +
        '无系统提示词注入，完整开放模型原生能力：<b>思考链 (&lt;think&gt; / reasoning_content)</b>、<b>多模态图像（粘贴或上传，支持 mmproj）</b>、<b>采样与结构化 JSON 参数</b>。</div>' +
        "</div>";
      return;
    }

    feed.innerHTML = "";
    msgs.forEach((m, idx) => {
      const row = document.createElement("div");
      row.className = "cb-msg " + (m.role === "user" ? "is-user" : "is-assistant");

      const head = document.createElement("div");
      head.className = "cb-msg-head";
      head.innerHTML =
        `<span class="cb-role">${m.role === "user" ? "USER" : "MODEL"}</span>` +
        (m.model ? `<span class="mono cb-msg-model">${esc(m.model)}</span>` : "");

      const acts = document.createElement("div");
      acts.className = "cb-msg-acts";
      if (m.role === "assistant" && m.content && !streaming) {
        const copyBtn = document.createElement("button");
        copyBtn.className = "pk-btn pk-btn-sm";
        copyBtn.textContent = "复制";
        copyBtn.onclick = () => {
          const ctx = appCtx();
          if (window.llamaApi && window.llamaApi.copyText) window.llamaApi.copyText(m.content);
          if (ctx && ctx.showToast) ctx.showToast("已复制回复内容", "ok");
        };
        acts.appendChild(copyBtn);
        if (idx === msgs.length - 1) {
          const regenBtn = document.createElement("button");
          regenBtn.className = "pk-btn pk-btn-sm";
          regenBtn.textContent = "重新生成";
          regenBtn.onclick = () => regenerateLast();
          acts.appendChild(regenBtn);
        }
      }
      head.appendChild(acts);
      row.appendChild(head);

      if (m.attachments && m.attachments.length) {
        const atts = document.createElement("div");
        atts.className = "cb-msg-atts";
        for (const a of m.attachments) {
          if (a.isImage && (a.dataUrl || a.previewUrl)) {
            const img = document.createElement("img");
            img.src = a.dataUrl || a.previewUrl;
            img.className = "cb-msg-img";
            atts.appendChild(img);
          } else {
            const tag = document.createElement("span");
            tag.className = "tag";
            tag.textContent = "附件: " + a.name;
            atts.appendChild(tag);
          }
        }
        row.appendChild(atts);
      }

      if (m.role === "assistant") {
        const parsed = splitInlineThink(m.content, m.thinking);
        if (parsed.thinking) {
          const det = document.createElement("details");
          det.className = "cb-think";
          if (streaming && idx === msgs.length - 1 && !parsed.answer) det.open = true;
          det.innerHTML = `<summary>思考过程 (${parsed.thinking.length} 字)</summary><div class="cb-think-body">${esc(parsed.thinking)}</div>`;
          row.appendChild(det);
        }
        const body = document.createElement("div");
        body.className = "cb-msg-body";
        if (m.error) {
          body.innerHTML = `<div class="notice-box bad"><span>${esc(m.error)}</span></div>`;
        } else if (parsed.answer) {
          body.innerHTML = renderMarkdownSafe(parsed.answer);
        } else if (streaming && idx === msgs.length - 1) {
          body.innerHTML = '<span class="spin"></span> <span class="pk-sub">正在 GPU 推理生成…</span>';
        }
        row.appendChild(body);

        if (m.stats) {
          const st = document.createElement("div");
          st.className = "cb-msg-stats mono";
          const parts = [];
          if (m.stats.ttftMs != null) parts.push(`TTFT ${m.stats.ttftMs}ms`);
          if (m.stats.tps != null) parts.push(`${m.stats.tps} tok/s`);
          if (m.stats.completionTokens != null) parts.push(`生成 ${m.stats.completionTokens} tok`);
          if (m.stats.promptTokens != null) parts.push(`提示 ${m.stats.promptTokens} tok`);
          if (m.stats.elapsedMs != null) parts.push(`耗时 ${(m.stats.elapsedMs / 1000).toFixed(2)}s`);
          st.textContent = parts.join(" · ");
          row.appendChild(st);
        }
      } else {
        const body = document.createElement("div");
        body.className = "cb-msg-body cb-user-txt";
        body.textContent = m.content || "";
        row.appendChild(body);
      }

      feed.appendChild(row);
    });

    feed.querySelectorAll(".cb-copy-code").forEach((btn) => {
      btn.onclick = () => {
        try {
          const code = decodeURIComponent(escape(atob(btn.dataset.b64 || "")));
          if (window.llamaApi && window.llamaApi.copyText) window.llamaApi.copyText(code);
          const ctx = appCtx();
          if (ctx && ctx.showToast) ctx.showToast("已复制代码块", "ok");
        } catch {}
      };
    });

    feed.scrollTop = feed.scrollHeight;
  }

  function syncParamsToDom() {
    const p = store.params;
    if ($("cbSysPrompt")) $("cbSysPrompt").value = p.systemPrompt || "";
    if ($("cbTemp")) {
      $("cbTemp").value = String(p.temperature);
      if ($("cbTempVal")) $("cbTempVal").textContent = Number(p.temperature).toFixed(2);
    }
    if ($("cbTopP")) {
      $("cbTopP").value = String(p.topP);
      if ($("cbTopPVal")) $("cbTopPVal").textContent = Number(p.topP).toFixed(2);
    }
    if ($("cbMaxTokens")) $("cbMaxTokens").value = String(p.maxTokens || 0);
    if ($("cbPresPen")) $("cbPresPen").value = String(p.presencePenalty || 0);
    if ($("cbFreqPen")) $("cbFreqPen").value = String(p.frequencyPenalty || 0);
    if ($("cbThinkMode")) $("cbThinkMode").value = p.thinkingMode || "auto";
    if ($("cbJsonMode")) $("cbJsonMode").checked = !!p.jsonMode;
    if ($("cbExtraJson")) $("cbExtraJson").value = p.extraJson || "";
    const drawer = $("cbParamsDrawer");
    if (drawer) drawer.classList.toggle("collapsed", !store.paramsOpen);
  }

  function updateComposerButtons() {
    const sendBtn = $("cbSendBtn");
    const stopBtn = $("cbStopBtn");
    if (sendBtn) sendBtn.hidden = streaming;
    if (stopBtn) stopBtn.hidden = !streaming;
  }

  function renderAll() {
    renderThreads();
    renderModelBar();
    renderAttachments();
    renderMessages();
    syncParamsToDom();
    updateComposerButtons();
  }

  async function ensureModelLoadedOnGpu(m) {
    const ctx = appCtx();
    if (!ctx || !ctx.state.apiUp) {
      throw new Error("请先点击顶部「启动服务」启动本地大模型管理后端。");
    }
    const isStrata = (m.backend || ctx.state.activeBackend) === "strata";
    if (isStrata) {
      const strataReady = !!(ctx.state.backends && ctx.state.backends.strata && ctx.state.backends.strata.installed);
      if (!strataReady) {
        throw new Error("Strata 运行时尚未安装，请点击顶部「一键安装 Strata」。");
      }
    } else if (!ctx.state.gpuReady) {
      throw new Error("未检测到引擎可用 GPU 设备，请在插件卡片点击「重装」修复 CUDA 运行时。");
    }
    if (m.status === "running") return m;
    if (ctx.showToast) ctx.showToast("正在加载模型 " + (m.servedName || m.id) + "…", "ok");
    await ctx.apiCall("/api/models/deploy", "POST", { modelId: m.id, backend: m.backend || ctx.state.activeBackend });
    for (let i = 0; i < 90; i++) {
      await new Promise((r) => setTimeout(r, 1200));
      await ctx.loadLocal();
      const updated = getModelsList().find((x) => x.id === m.id);
      if (updated && updated.status === "running") {
        await ctx.refreshStatus();
        renderModelBar();
        return updated;
      }
      if (updated && updated.status === "failed") {
        throw new Error(updated.error || "模型 GPU 加载失败");
      }
    }
    throw new Error("等待模型加载超时");
  }

  function buildOpenAiMessages(threadMessages) {
    const out = [];
    const sys = String(store.params.systemPrompt || "").trim();
    if (sys) out.push({ role: "system", content: sys });

    for (const m of threadMessages) {
      if (m.role !== "user" && m.role !== "assistant") continue;
      if (m.role === "assistant") {
        if (!m.error && m.content) out.push({ role: "assistant", content: m.content });
        continue;
      }
      const imgs = (m.attachments || []).filter((a) => a.isImage && (a.dataUrl || a.previewUrl));
      const txts = (m.attachments || []).filter((a) => !a.isImage && a.text);
      let textPart = m.content || "";
      if (txts.length) {
        const joined = txts.map((f) => `\n\n[文件: ${f.name}]\n\`\`\`\n${f.text}\n\`\`\``).join("");
        textPart = (textPart + joined).trim();
      }
      if (imgs.length) {
        const contentArr = [];
        if (textPart) contentArr.push({ type: "text", text: textPart });
        for (const im of imgs) {
          contentArr.push({ type: "image_url", image_url: { url: im.dataUrl || im.previewUrl } });
        }
        out.push({ role: "user", content: contentArr });
      } else {
        out.push({ role: "user", content: textPart });
      }
    }
    return out;
  }

  async function sendPrompt(overridePrompt) {
    if (streaming) return;
    const ctx = appCtx();
    const m = currentModelEntry();
    if (!m) {
      if (ctx && ctx.showToast) ctx.showToast("请先下载至少一个本地大模型", "err");
      return;
    }

    const inputEl = $("cbInput");
    const rawInput = overridePrompt != null ? overridePrompt : (inputEl ? inputEl.value.trim() : "");
    if (!rawInput && !pendingFiles.length) return;

    const thread = activeThread();
    if (overridePrompt == null) {
      const userMsg = {
        role: "user",
        content: rawInput,
        attachments: pendingFiles.slice(),
      };
      thread.messages.push(userMsg);
      if (thread.title === "新自由对话" && rawInput) {
        thread.title = rawInput.slice(0, 24) + (rawInput.length > 24 ? "…" : "");
      }
      if (inputEl) inputEl.value = "";
      pendingFiles = [];
      renderAttachments();
    }

    const assistantMsg = {
      role: "assistant",
      model: m.servedName || m.id.split("/").pop(),
      content: "",
      thinking: "",
      stats: null,
      error: "",
    };
    thread.messages.push(assistantMsg);
    streaming = true;
    renderThreads();
    renderMessages();
    updateComposerButtons();
    saveStore();

    try {
      const liveModel = await ensureModelLoadedOnGpu(m);
      const served = liveModel.servedName || liveModel.id.split("/").pop().replace(/[.:]/g, "-");
      const base = (ctx.state.apiBase || "http://127.0.0.1:8765/v1").replace(/\/+$/, "");

      const p = store.params;
      const body = {
        model: served,
        messages: buildOpenAiMessages(thread.messages.slice(0, -1)),
        stream: true,
        stream_options: { include_usage: true },
        temperature: Number(p.temperature),
        top_p: Number(p.topP),
      };
      if (Number(p.maxTokens) > 0) body.max_tokens = Number(p.maxTokens);
      if (Number(p.presencePenalty)) body.presence_penalty = Number(p.presencePenalty);
      if (Number(p.frequencyPenalty)) body.frequency_penalty = Number(p.frequencyPenalty);
      if (p.thinkingMode === "on") body.chat_template_kwargs = { enable_thinking: true };
      else if (p.thinkingMode === "off") body.chat_template_kwargs = { enable_thinking: false };
      if (p.jsonMode) body.response_format = { type: "json_object" };

      if (p.extraJson && p.extraJson.trim()) {
        let extraObj = null;
        try {
          extraObj = JSON.parse(p.extraJson);
        } catch (err) {
          throw new Error("原生扩展 JSON 格式无效：" + err.message);
        }
        if (extraObj && typeof extraObj === "object" && !Array.isArray(extraObj)) {
          Object.assign(body, extraObj);
        }
      }

      abortCtrl = new AbortController();
      const t0 = performance.now();
      let firstTokenAt = null;
      let chunkTokens = 0;

      const resp = await fetch(`${base}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${ctx.state.apiKey || ""}`,
        },
        body: JSON.stringify(body),
        signal: abortCtrl.signal,
      });

      if (!resp.ok) {
        const errText = await resp.text();
        throw new Error(`HTTP ${resp.status}: ${errText.slice(0, 300)}`);
      }
      if (!resp.body) throw new Error("服务器未返回流式响应体");

      const reader = resp.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buf = "";
      let usage = null;
      let timings = null;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let nlIdx;
        while ((nlIdx = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nlIdx).trim();
          buf = buf.slice(nlIdx + 1);
          if (!line.startsWith("data:")) continue;
          const dataStr = line.slice(5).trim();
          if (!dataStr || dataStr === "[DONE]") continue;
          try {
            const j = JSON.parse(dataStr);
            if (j.usage) usage = j.usage;
            if (j.timings) timings = j.timings;
            const choice = j.choices && j.choices[0];
            const delta = choice && choice.delta;
            if (delta) {
              const rDelta = delta.reasoning_content || delta.reasoning || "";
              const cDelta = delta.content || "";
              if ((rDelta || cDelta) && firstTokenAt == null) firstTokenAt = performance.now();
              if (rDelta) {
                assistantMsg.thinking += rDelta;
                chunkTokens++;
              }
              if (cDelta) {
                assistantMsg.content += cDelta;
                chunkTokens++;
              }
              scheduleStreamRender();
            }
          } catch {}
        }
      }

      const elapsedMs = Math.round(performance.now() - t0);
      const ttftMs = firstTokenAt != null ? Math.round(firstTokenAt - t0) : elapsedMs;
      const compTok = (usage && usage.completion_tokens) || (timings && timings.predicted_n) || chunkTokens;
      const promptTok = (usage && usage.prompt_tokens) || (timings && timings.prompt_n) || null;
      let tps = timings && timings.predicted_per_second ? Number(timings.predicted_per_second).toFixed(1) : null;
      if (!tps && compTok > 0 && firstTokenAt != null) {
        const genSec = Math.max(0.05, (performance.now() - firstTokenAt) / 1000);
        tps = (compTok / genSec).toFixed(1);
      }
      assistantMsg.stats = {
        ttftMs,
        elapsedMs,
        completionTokens: compTok,
        promptTokens: promptTok,
        tps,
      };
    } catch (e) {
      if (e && e.name === "AbortError") {
        if (!assistantMsg.content && !assistantMsg.thinking) assistantMsg.content = "（已手动停止生成）";
      } else {
        assistantMsg.error = (e && e.message) || String(e);
      }
    } finally {
      streaming = false;
      abortCtrl = null;
      saveStore();
      renderAll();
    }
  }

  function regenerateLast() {
    if (streaming) return;
    const t = activeThread();
    if (!t.messages.length) return;
    if (t.messages[t.messages.length - 1].role === "assistant") {
      t.messages.pop();
    }
    const lastUser = [...t.messages].reverse().find((m) => m.role === "user");
    if (!lastUser) return;
    void sendPrompt(lastUser.content || "");
  }

  function handlePickedFiles(fileList) {
    if (!fileList || !fileList.length) return;
    for (const f of fileList) {
      if (f.type && f.type.startsWith("image/")) {
        const r = new FileReader();
        r.onload = () => {
          pendingFiles.push({ name: f.name || "image.png", isImage: true, dataUrl: String(r.result || "") });
          renderAttachments();
        };
        r.readAsDataURL(f);
      } else {
        const r = new FileReader();
        r.onload = () => {
          pendingFiles.push({ name: f.name || "file.txt", isImage: false, text: String(r.result || "").slice(0, 64000) });
          renderAttachments();
        };
        r.readAsText(f);
      }
    }
  }

  function bindEvents() {
    if ($("cbNewThread")) {
      $("cbNewThread").onclick = () => {
        if (streaming) return;
        const id = "cb_" + Date.now().toString(36);
        store.threads.unshift({ id, title: "新自由对话", messages: [], createdAt: Date.now() });
        store.activeId = id;
        saveStore();
        renderAll();
      };
    }
    if ($("cbClearThread")) {
      $("cbClearThread").onclick = () => {
        if (streaming) return;
        const t = activeThread();
        t.messages = [];
        t.title = "新自由对话";
        saveStore();
        renderMessages();
        renderThreads();
      };
    }
    if ($("cbModelSelect")) {
      $("cbModelSelect").onchange = () => {
        store.selectedModelId = $("cbModelSelect").value;
        saveStore();
        renderModelBar();
      };
    }
    if ($("cbLoadModelBtn")) {
      $("cbLoadModelBtn").onclick = async () => {
        const m = currentModelEntry();
        if (!m) return;
        try {
          await ensureModelLoadedOnGpu(m);
        } catch (e) {
          const ctx = appCtx();
          if (ctx && ctx.showToast) ctx.showToast("加载失败：" + e.message, "err");
        }
      };
    }
    if ($("cbToggleParams")) {
      $("cbToggleParams").onclick = () => {
        store.paramsOpen = !store.paramsOpen;
        saveStore();
        syncParamsToDom();
      };
    }
    if ($("cbSendBtn")) $("cbSendBtn").onclick = () => void sendPrompt();
    if ($("cbStopBtn")) {
      $("cbStopBtn").onclick = () => {
        if (abortCtrl) abortCtrl.abort();
      };
    }
    if ($("cbInput")) {
      $("cbInput").addEventListener("keydown", (e) => {
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          void sendPrompt();
        }
      });
      $("cbInput").addEventListener("paste", (e) => {
        const items = e.clipboardData && e.clipboardData.items;
        if (!items) return;
        const files = [];
        for (const it of items) {
          if (it.kind === "file" && it.type.startsWith("image/")) {
            const f = it.getAsFile();
            if (f) files.push(f);
          }
        }
        if (files.length) handlePickedFiles(files);
      });
    }
    if ($("cbAttachBtn") && $("cbFileInput")) {
      $("cbAttachBtn").onclick = () => $("cbFileInput").click();
      $("cbFileInput").onchange = () => {
        handlePickedFiles($("cbFileInput").files);
        $("cbFileInput").value = "";
      };
    }

    const bindParam = (id, key, parseFn) => {
      const el = $(id);
      if (!el) return;
      el.addEventListener("input", () => {
        store.params[key] = parseFn ? parseFn(el) : el.value;
        if (key === "temperature" && $("cbTempVal")) $("cbTempVal").textContent = Number(store.params.temperature).toFixed(2);
        if (key === "topP" && $("cbTopPVal")) $("cbTopPVal").textContent = Number(store.params.topP).toFixed(2);
        saveStore();
      });
    };
    bindParam("cbSysPrompt", "systemPrompt", (e) => e.value);
    bindParam("cbTemp", "temperature", (e) => Number(e.value));
    bindParam("cbTopP", "topP", (e) => Number(e.value));
    bindParam("cbMaxTokens", "maxTokens", (e) => Math.max(0, Number(e.value) || 0));
    bindParam("cbPresPen", "presencePenalty", (e) => Number(e.value) || 0);
    bindParam("cbFreqPen", "frequencyPenalty", (e) => Number(e.value) || 0);
    bindParam("cbThinkMode", "thinkingMode", (e) => e.value);
    if ($("cbJsonMode")) {
      $("cbJsonMode").onchange = () => {
        store.params.jsonMode = $("cbJsonMode").checked;
        saveStore();
      };
    }
    bindParam("cbExtraJson", "extraJson", (e) => e.value);

    if ($("cbResetParams")) {
      $("cbResetParams").onclick = () => {
        store.params = defaultParams();
        saveStore();
        syncParamsToDom();
      };
    }
  }

  bindEvents();
  renderAll();

  window.llamaChatBox = {
    onEnter() {
      renderAll();
    },
    onStatus() {
      renderModelBar();
    },
    onModelsUpdated() {
      renderModelBar();
    },
  };
})();
