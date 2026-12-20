"use strict";
/* ============================================================================
 * renderer/app-director.js — MTNode 导演台（原生融合版 · 5 阶段工作台）
 * ----------------------------------------------------------------------------
 * 硬门禁：仅测试管理员账号 ms2308 可见、可进入（主进程 + 渲染层双重校验）。
 * 视觉与能力：100% 遵循 MTNode 主题令牌与既有内核，无假数据、无假定价。
 * 阶段：剧本与分镜 | 角色与素材 | 选片与质检 | 配音与成片 | 画布与中控
 * ========================================================================== */
(function () {
  const OWNER = "ms2308";
  const C = () => window.MTDirectorCore;
  const E = () => window.MTDirectorEngine;
  const ST = () => window.MTDirectorStudio;
  const api = () => window.api || {};

  const TABS = [
    ["script_board", "剧本与分镜"],
    ["assets", "角色与素材"],
    ["review", "选片与质检"],
    ["delivery", "配音与成片"],
    ["hub", "画布与中控"],
  ];

  const ASSET_CATS = [
    ["character", "角色"],
    ["scene", "场景"],
    ["prop", "道具"],
    ["style", "风格圣经"],
    ["media", "音频/素材"],
  ];

  const state = {
    entered: false,
    loading: false,
    tab: "script_board",
    leftMode: "tree", // tree | script
    boardMode: "grid", // grid | table
    projects: [],
    project: null,
    episodeId: "",
    sceneId: "",
    selectedShotId: "",
    statusFilter: "",
    assetCat: "character",
    assetSearch: "",
    selectedAssetId: "",
    reviewMode: "single", // single | compare | chain
    safeFrame: false,
    copilotOpen: false,
    copilotDraft: "",
    pendingDiff: null,
    modelMatrix: [],
    breezePresets: [],
    ffmpegStatus: { available: false },
    mcpLive: { status: {}, audit: [], jobs: [] },
    activeRunText: "",
    activeRunPct: 0,
    unsubProgress: null,
    tlIndex: 0,
    tlPlaying: false,
    tlTimer: 0,
    tlTab: "render",
    tlAspect: "",
    exportRes: "720p",
    exportFormats: { jianying: true, fcpxml: true, otio: true, edl: true, srt: true, stems: false },
    lastRenderedPath: "",
    saveTimer: 0,
    modalEl: null,
  };

  function qid(id) { return document.getElementById(id); }

  function el(tag, cls, txt) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (txt != null) n.textContent = txt;
    return n;
  }

  function notify(msg, kind) {
    try {
      if (typeof toast === "function") toast(msg, kind || "ok");
    } catch (_) {}
  }

  function mediaUrlOf(p) {
    if (!p) return "";
    try {
      if (api().toFileUrl) return api().toFileUrl(p);
    } catch (_) {}
    return p;
  }

  function thumbUrlOf(p) {
    if (!p) return "";
    if (/^mtnode-thumb:|^data:|^https?:/i.test(p)) return p;
    if (/\.(mp4|mov|webm|mkv)$/i.test(p)) return "mtnode-thumb://video/" + encodeURIComponent(p) + "?e=400";
    return "mtnode-thumb://img/" + encodeURIComponent(p) + "?e=400";
  }

  function directorOwnerOk() {
    try {
      const A = window.MTNodeAuth;
      if (!A) return false;
      const snap = typeof A.state === "function" ? A.state() : A.state;
      const u = snap && snap.user;
      if (!u) return false;
      return String(u.username || "").trim().toLowerCase() === OWNER;
    } catch (_) {
      return false;
    }
  }

  function directorSyncEntry() {
    const ok = directorOwnerOk();
    const btn = qid("btnDirector");
    if (btn) {
      btn.hidden = !ok;
      btn.setAttribute("aria-hidden", ok ? "false" : "true");
    }
    if (!ok) {
      stopAnimatic();
      closeModal();
      if (state.unsubProgress) { try { state.unsubProgress(); } catch (_) {} state.unsubProgress = null; }
      state.project = null;
      state.projects = [];
      state.entered = false;
      try {
        if (typeof S !== "undefined" && S && S.view === "director" && typeof setView === "function") {
          setView("workflow");
        }
      } catch (_) {}
    }
    return ok;
  }

  /* ── 数据存取 ───────────────────────────────────────────────────────────── */
  function curEpisode() {
    const p = state.project;
    if (!p || !Array.isArray(p.episodes) || !p.episodes.length) return null;
    return p.episodes.find((e) => e.id === state.episodeId) || p.episodes[0];
  }

  function curScene() {
    const ep = curEpisode();
    if (!ep || !Array.isArray(ep.scenes) || !ep.scenes.length) return null;
    return ep.scenes.find((s) => s.id === state.sceneId) || ep.scenes[0];
  }

  function ensureSelection() {
    const ep = curEpisode();
    if (!ep) return;
    state.episodeId = ep.id;
    const sc = curScene();
    if (sc) {
      state.sceneId = sc.id;
      const found = C().findShot(state.project, state.selectedShotId);
      if (!found && sc.shots && sc.shots.length) state.selectedShotId = sc.shots[0].id;
    }
    if (state.project && Array.isArray(state.project.assets) && state.project.assets.length) {
      if (!state.project.assets.some((a) => a.id === state.selectedAssetId)) {
        state.selectedAssetId = state.project.assets[0].id;
      }
    }
  }

  function scheduleSaveProject(immediate) {
    if (!state.project || !directorOwnerOk()) return;
    clearTimeout(state.saveTimer);
    const run = async () => {
      try {
        const r = await api().directorSaveProject(state.project);
        if (r && r.ok && r.staleShotIds && r.staleShotIds.length) {
          notify(`资产设定已更新，${r.staleShotIds.length} 个引用镜头已标为待更新`, "warn");
        }
      } catch (_) {}
    };
    if (immediate) run();
    else state.saveTimer = setTimeout(run, 360);
  }

  async function loadProjects(preferId) {
    if (!directorOwnerOk()) return;
    state.loading = true;
    rerender();
    try {
      const access = await api().directorAccess();
      if (!access || !access.allowed) {
        state.loading = false;
        directorSyncEntry();
        return;
      }
      const lr = await api().directorListProjects();
      state.projects = lr && lr.ok && Array.isArray(lr.projects) ? lr.projects : [];
      if (state.projects.length) {
        const target = preferId && state.projects.some((p) => p.id === preferId) ? preferId : state.projects[0].id;
        const gr = await api().directorGetProject(target);
        if (gr && gr.ok && gr.project) state.project = gr.project;
      } else {
        state.project = null;
      }
      state.episodeId = "";
      state.sceneId = "";
      state.selectedShotId = "";
      ensureSelection();
    } finally {
      state.loading = false;
      rerender();
    }
    refreshBackends();
    refreshMcp();
  }

  async function refreshBackends() {
    if (!directorOwnerOk()) return;
    try {
      const info = await E().probeAllBackends();
      state.modelMatrix = info.matrix || [];
      state.breezePresets = info.breezePresets || [];
      state.ffmpegStatus = info.ffmpeg || { available: false };
      rerender();
    } catch (_) {}
  }

  async function refreshMcp() {
    if (!directorOwnerOk()) return;
    try {
      state.mcpLive = await E().readMcpLiveState();
      if (state.tab === "hub") rerender();
    } catch (_) {}
  }

  function startProgressSub() {
    if (state.unsubProgress) return;
    state.unsubProgress = E().subscribeProgress((kind, d) => {
      if (!d) return;
      const pct = Number(d.pct || d.progress || 0);
      const msg = String(d.message || d.stage || d.status || (kind === "h3" ? "H3 视频生成中…" : "云端视频生成中…"));
      state.activeRunText = msg;
      state.activeRunPct = pct;
      const badge = qid("drRunPill");
      if (badge) {
        badge.textContent = pct ? `${msg} (${Math.round(pct)}%)` : msg;
        badge.hidden = false;
      }
    });
  }

  /* ── 持久弹窗（严格禁止点外部关闭）─────────────────────────────────────── */
  function closeModal() {
    if (state.modalEl && state.modalEl.parentNode) state.modalEl.parentNode.removeChild(state.modalEl);
    state.modalEl = null;
  }

  function openModal(title, buildBody, buildFooter) {
    closeModal();
    const mask = el("div", "dr-modal-mask");
    const box = el("div", "dr-modal");
    const hd = el("div", "dr-modal-hd");
    hd.appendChild(el("span", "", title));
    const closeB = el("button", "dr-btn sm ghost", "✕");
    closeB.onclick = closeModal;
    hd.appendChild(closeB);
    const bd = el("div", "dr-modal-bd");
    buildBody(bd);
    const ft = el("div", "dr-modal-ft");
    if (typeof buildFooter === "function") buildFooter(ft);
    else {
      const b = el("button", "dr-btn", "关闭");
      b.onclick = closeModal;
      ft.appendChild(b);
    }
    box.append(hd, bd, ft);
    mask.appendChild(box);
    document.body.appendChild(mask);
    state.modalEl = mask;
  }

  function openNewProjectModal(initialTpl) {
    let nameVal = "新影片项目";
    let tplId = initialTpl || "short_drama";
    let arVal = "16:9";
    let resVal = "720p";
    let fpsVal = 24;
    openModal(
      "新建导演台项目",
      (bd) => {
        bd.appendChild(el("div", "dr-lbl", "项目名称"));
        const nameInp = el("input", "dr-input");
        nameInp.style.cssText = "width:100%;margin-bottom:12px;";
        nameInp.value = nameVal;
        nameInp.oninput = () => { nameVal = nameInp.value; };
        bd.appendChild(nameInp);

        bd.appendChild(el("div", "dr-lbl", "结构骨架（不含任何虚假素材或数据）"));
        const grid = el("div");
        grid.style.cssText = "display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:12px;";
        C().PROJECT_TEMPLATES.forEach((tpl) => {
          const card = el("div", "dr-card");
          card.style.cssText = `padding:9px;cursor:pointer;${tpl.id === tplId ? "border-color:var(--orange);" : ""}`;
          card.appendChild(el("b", "", tpl.name));
          card.appendChild(el("div", "dr-mu", tpl.desc));
          card.onclick = () => {
            tplId = tpl.id;
            arVal = tpl.aspectRatio;
            resVal = tpl.resolution;
            fpsVal = tpl.fps;
            arSel.value = arVal;
            resSel.value = resVal;
            Array.from(grid.children).forEach((ch) => { ch.style.borderColor = ""; });
            card.style.borderColor = "var(--orange)";
          };
          grid.appendChild(card);
        });
        bd.appendChild(grid);

        const row = el("div", "dr-row");
        const arSel = el("select", "dr-select");
        ["16:9", "9:16", "1:1"].forEach((r) => { const o = el("option", "", r); o.value = r; arSel.appendChild(o); });
        arSel.value = arVal;
        arSel.onchange = () => { arVal = arSel.value; };
        const resSel = el("select", "dr-select");
        ["480p", "720p", "1080p"].forEach((r) => { const o = el("option", "", r.toUpperCase()); o.value = r; resSel.appendChild(o); });
        resSel.value = resVal;
        resSel.onchange = () => { resVal = resSel.value; };
        row.append(el("span", "dr-mu", "画幅"), arSel, el("span", "dr-mu", "默认分辨率"), resSel);
        bd.appendChild(row);
      },
      (ft) => {
        const cancel = el("button", "dr-btn", "取消");
        cancel.onclick = closeModal;
        const ok = el("button", "dr-btn pri", "创建并进入");
        ok.onclick = async () => {
          const ws = (typeof S !== "undefined" && S && S.wf && S.wf.workspace) || "";
          const proj = C().createStarterProject(tplId, nameVal, { aspectRatio: arVal, resolution: resVal, fps: fpsVal, workspaceDir: ws });
          const r = await api().directorCreateProject(proj);
          if (r && r.ok && r.project) {
            closeModal();
            await loadProjects(r.project.id);
            state.tab = "script_board";
            rerender();
            notify("已创建项目：" + r.project.name, "ok");
          } else {
            notify("创建失败：" + ((r && r.error) || "未知错误"), "err");
          }
        };
        ft.append(cancel, ok);
      },
    );
  }

  function openProjectSettingsModal() {
    if (!state.project) return;
    const look = state.project.look || (state.project.look = {});
    openModal(
      "项目规格与默认引擎",
      (bd) => {
        const kv = el("div", "dr-kv");
        kv.style.gridTemplateColumns = "96px 1fr";
        kv.appendChild(el("span", "", "项目名称"));
        const nm = el("input", "dr-input");
        nm.value = state.project.name || "";
        nm.onchange = () => { state.project.name = nm.value.trim() || state.project.name; };
        kv.appendChild(nm);

        kv.appendChild(el("span", "", "画幅"));
        const ar = el("select", "dr-select");
        ["16:9", "9:16", "1:1"].forEach((v) => { const o = el("option", "", v); o.value = v; ar.appendChild(o); });
        ar.value = look.aspectRatio || "16:9";
        ar.onchange = () => { look.aspectRatio = ar.value; };
        kv.appendChild(ar);

        kv.appendChild(el("span", "", "分辨率"));
        const res = el("select", "dr-select");
        ["480p", "720p", "1080p"].forEach((v) => { const o = el("option", "", v.toUpperCase()); o.value = v; res.appendChild(o); });
        res.value = look.resolution || "720p";
        res.onchange = () => { look.resolution = res.value; };
        kv.appendChild(res);

        kv.appendChild(el("span", "", "默认生图引擎"));
        const imgSel = buildEngineSelect("image", look.defaultImageEngineId || "");
        imgSel.onchange = () => { look.defaultImageEngineId = imgSel.value; };
        kv.appendChild(imgSel);

        kv.appendChild(el("span", "", "默认视频引擎"));
        const vidSel = buildEngineSelect("video", look.defaultVideoEngineId || "");
        vidSel.onchange = () => { look.defaultVideoEngineId = vidSel.value; };
        kv.appendChild(vidSel);

        kv.appendChild(el("span", "", "全局风格词"));
        const stTa = el("textarea", "dr-textarea");
        stTa.rows = 2;
        stTa.value = look.stylePrompt || "";
        stTa.onchange = () => { look.stylePrompt = stTa.value; };
        kv.appendChild(stTa);

        kv.appendChild(el("span", "", "全局负面词"));
        const ngTa = el("textarea", "dr-textarea");
        ngTa.rows = 2;
        ngTa.value = look.negativePrompt || "";
        ngTa.onchange = () => { look.negativePrompt = ngTa.value; };
        kv.appendChild(ngTa);

        bd.appendChild(kv);
      },
      (ft) => {
        const del = el("button", "dr-btn er", "删除项目");
        del.style.marginRight = "auto";
        del.onclick = async () => {
          const r = await api().directorDeleteProject(state.project.id);
          if (r && r.ok) {
            closeModal();
            await loadProjects();
            notify("已删除项目", "ok");
          }
        };
        const ok = el("button", "dr-btn pri", "保存并关闭");
        ok.onclick = () => {
          scheduleSaveProject(true);
          closeModal();
          rerender();
        };
        ft.append(del, ok);
      },
    );
  }

  function openCanvasHarvestModal() {
    const items = E().scanCurrentCanvasMedia();
    if (!items.length) {
      notify("当前画布未检测到包含媒体或文本产出的节点", "warn");
      return;
    }
    const picked = new Set(items.map((x) => x.nodeId));
    openModal(
      `从当前画布采集素材（发现 ${items.length} 项）`,
      (bd) => {
        bd.appendChild(el("div", "dr-mu", "勾选要导入导演台的项目：图片/音频/视频将加入「角色与素材」，文本或视频也可一键生成为分镜。"));
        const list = el("div");
        list.style.cssText = "display:flex;flex-direction:column;gap:6px;margin-top:10px;";
        items.forEach((it) => {
          const l = el("label", "dr-card dr-row");
          l.style.cssText = "padding:8px 10px;cursor:pointer;";
          const c = document.createElement("input");
          c.type = "checkbox";
          c.checked = true;
          c.onchange = () => {
            if (c.checked) picked.add(it.nodeId);
            else picked.delete(it.nodeId);
          };
          l.append(c, el("span", "dr-bd ok", it.mediaType), el("b", "", it.title), el("span", "dr-mu dr-mono", (it.path || it.prompt || "").slice(0, 44)));
          list.appendChild(l);
        });
        bd.appendChild(list);
      },
      (ft) => {
        const cancel = el("button", "dr-btn", "取消");
        cancel.onclick = closeModal;
        const toShots = el("button", "dr-btn cyan", "导入为分镜镜头");
        toShots.onclick = async () => {
          await ensureProjectExists();
          const sc = curScene();
          if (!sc) return;
          let added = 0;
          items.filter((x) => picked.has(x.nodeId)).forEach((it) => {
            const code = "S" + String((sc.shots || []).length + 1).padStart(2, "0");
            const sh = C().createEmptyShot({ code, order: (sc.shots || []).length + 1, visualPrompt: it.prompt || it.title });
            if (it.mediaType === "image" || it.mediaType === "video") {
              const tk = {
                id: C().uid("take"), index: 1, kind: it.mediaType, path: it.path,
                thumbPath: it.path, durationSec: sh.durationSec, model: "画布采集",
                status: "selected", createdAt: new Date().toISOString(),
              };
              sh.takes.push(tk);
              sh.selectedTakeId = tk.id;
              sh.status = "review";
              if (it.mediaType === "image") sh.continuity.startFramePath = it.path;
            }
            sc.shots.push(sh);
            added++;
          });
          scheduleSaveProject(true);
          closeModal();
          state.tab = "script_board";
          rerender();
          notify(`已采集 ${added} 个镜头到当前场次`, "ok");
        };
        const toAssets = el("button", "dr-btn pri", "导入为资产");
        toAssets.onclick = async () => {
          await ensureProjectExists();
          let added = 0;
          items.filter((x) => picked.has(x.nodeId)).forEach((it) => {
            const kind = it.mediaType === "image" ? "character" : "media";
            state.project.assets.push({
              id: C().uid("ast"),
              handle: it.title,
              kind,
              name: it.title,
              appearancePrompt: it.prompt || "",
              negativeTags: [],
              turnaround: { front: it.mediaType === "image" ? it.path : "", side: "", back: "" },
              refImages: it.path ? [it.path] : [],
              consent: { required: false, portraitOk: true, voiceOk: true },
              rev: 1,
            });
            added++;
          });
          scheduleSaveProject(true);
          closeModal();
          state.tab = "assets";
          rerender();
          notify(`已采集 ${added} 个资产`, "ok");
        };
        ft.append(cancel, toShots, toAssets);
      },
    );
  }

  async function ensureProjectExists() {
    if (state.project) return state.project;
    const wfName = (typeof S !== "undefined" && S && S.wf && S.wf.name) || "新影片项目";
    const ws = (typeof S !== "undefined" && S && S.wf && S.wf.workspace) || "";
    const proj = C().createStarterProject("blank", wfName, { workspaceDir: ws });
    const r = await api().directorCreateProject(proj);
    if (r && r.ok && r.project) {
      state.project = r.project;
      state.projects = [r.summary];
      ensureSelection();
    }
    return state.project;
  }

  function buildEngineSelect(category, selectedId) {
    const sel = el("select", "dr-select");
    const autoOp = el("option", "", "自动选择可用引擎");
    autoOp.value = "";
    sel.appendChild(autoOp);
    (state.modelMatrix || [])
      .filter((m) => m.category === category)
      .forEach((m) => {
        const op = el("option", "", `${m.label} · ${m.statusText}`);
        op.value = m.id;
        if (m.id === selectedId) op.selected = true;
        sel.appendChild(op);
      });
    return sel;
  }

  /* ── 真实执行动作（生图 / 生视频 / 配音 / 配乐 / 质检 / 导出）────────────── */
  async function runShotImage(shot) {
    if (!state.project || !shot) return;
    const consent = C().checkConsentForShot(shot, state.project.assets || []);
    if (state.project.mcpPolicy && state.project.mcpPolicy.enforceConsent !== false && !consent.ok) {
      notify(consent.message, "err");
      return;
    }
    const engId = (shot.genConfig && shot.genConfig.imageEngineId) || (state.project.look && state.project.look.defaultImageEngineId) || "";
    const modelEntry = E().resolveEngineById(state.modelMatrix, engId, "image", "t2i");
    if (!modelEntry) {
      notify("未检测到可用生图引擎，请先在设置中配置图像 API 或安装 FLUX 3 / Qwen 2.1", "warn");
      return;
    }
    const compiled = C().compileShotPrompt(shot, state.project, "image");
    const task = { id: C().uid("tsk"), shotId: shot.id, shotCode: shot.code, kind: "生首帧图", model: modelEntry.label, status: "running", statusText: "生成中…" };
    state.project.tasks.unshift(task);
    shot.status = "running";
    state.activeRunText = `${shot.code} 生图中…`;
    rerender();
    try {
      const r = await E().generateImage({
        project: state.project,
        modelEntry,
        prompt: compiled.prompt,
        negative: compiled.negative,
        refs: compiled.refImages,
        seed: Number(shot.genConfig && shot.genConfig.seed),
        useCloud: !!(shot.genConfig && shot.genConfig.useCloudImage),
        prefix: shot.code,
        onProgress: (msg, pct) => { state.activeRunText = `${shot.code} ${msg}`; state.activeRunPct = pct; },
      });
      if (!r.ok) throw new Error(r.error);
      const take = {
        id: C().uid("take"), index: (shot.takes || []).length + 1, kind: "image",
        path: r.path, thumbPath: r.path, durationSec: shot.durationSec,
        model: r.model, promptUsed: compiled.prompt, seed: shot.genConfig.seed,
        status: "active", qa: null, createdAt: new Date().toISOString(),
      };
      shot.takes.push(take);
      shot.selectedTakeId = take.id;
      shot.continuity.startFramePath = r.path;
      shot.status = "review";
      shot.stale = false;
      task.status = "completed";
      task.statusText = "完成";
      notify(`${shot.code} 首帧图生成完成，已自动设为首帧`, "ok");
    } catch (e) {
      task.status = "failed";
      task.statusText = String((e && e.message) || e).slice(0, 60);
      shot.status = "redo";
      notify(`${shot.code} 生图失败：${task.statusText}`, "err");
    } finally {
      state.activeRunText = "";
      state.activeRunPct = 0;
      scheduleSaveProject(true);
      rerender();
    }
  }

  async function runShotVideo(shot) {
    if (!state.project || !shot) return;
    const consent = C().checkConsentForShot(shot, state.project.assets || []);
    if (state.project.mcpPolicy && state.project.mcpPolicy.enforceConsent !== false && !consent.ok) {
      notify(consent.message, "err");
      return;
    }
    const engId = (shot.genConfig && shot.genConfig.videoEngineId) || (state.project.look && state.project.look.defaultVideoEngineId) || "";
    const modelEntry = E().resolveEngineById(state.modelMatrix, engId, "video", (shot.genConfig && shot.genConfig.mode) || "i2v_first");
    if (!modelEntry) {
      notify("未检测到可用视频引擎，请先在设置中配置视频 API 或启动 MiniMax H3", "warn");
      return;
    }
    const compiled = C().compileShotPrompt(shot, state.project, modelEntry.local ? "h3" : "kling");
    const task = { id: C().uid("tsk"), shotId: shot.id, shotCode: shot.code, kind: "生成视频", model: modelEntry.label, status: "running", statusText: "生成中…" };
    state.project.tasks.unshift(task);
    shot.status = "running";
    state.activeRunText = `${shot.code} 视频生成中…`;
    rerender();
    try {
      const r = await E().generateVideo({
        project: state.project,
        shot,
        modelEntry,
        compiled,
        seed: Number(shot.genConfig && shot.genConfig.seed),
        mode: (shot.genConfig && shot.genConfig.mode) || "i2v_first",
        useCloud: !!(shot.genConfig && shot.genConfig.useCloudVideo),
        onProgress: (msg, pct) => { state.activeRunText = `${shot.code} ${msg}`; state.activeRunPct = pct; },
      });
      if (!r.ok) throw new Error(r.error);
      let contactSheetPath = "";
      let tailPath = r.lastFramePath || "";
      if (r.path) {
        const shR = await api().directorContactSheet({ projectId: state.project.id, videoPath: r.path });
        if (shR && shR.ok) contactSheetPath = shR.path;
        if (!tailPath) {
          const tlR = await api().directorExtractLastFrame({ projectId: state.project.id, videoPath: r.path });
          if (tlR && tlR.ok) tailPath = tlR.path;
        }
      }
      const take = {
        id: C().uid("take"), index: (shot.takes || []).length + 1, kind: "video",
        path: r.path, thumbPath: tailPath || "", contactSheetPath, tailFramePath: tailPath,
        durationSec: r.durationSec || shot.durationSec, model: r.model, promptUsed: compiled.prompt,
        seed: shot.genConfig.seed, status: "active", qa: null, createdAt: new Date().toISOString(),
      };
      shot.takes.push(take);
      shot.selectedTakeId = take.id;
      shot.status = "review";
      shot.stale = false;
      task.status = "completed";
      task.statusText = "完成";
      notify(`${shot.code} 视频生成完成（T${take.index}）`, "ok");
    } catch (e) {
      task.status = "failed";
      task.statusText = String((e && e.message) || e).slice(0, 60);
      shot.status = "redo";
      notify(`${shot.code} 视频失败：${task.statusText}`, "err");
    } finally {
      state.activeRunText = "";
      state.activeRunPct = 0;
      scheduleSaveProject(true);
      rerender();
    }
  }

  async function batchRun(kind) {
    const sc = curScene();
    if (!sc || !sc.shots || !sc.shots.length) return;
    const targets = sc.shots.filter((s) => s.status === "todo" || s.status === "redo");
    if (!targets.length) { notify("本场没有待生成或需重做的镜头", "warn"); return; }
    const thresh = Number((state.project.mcpPolicy && state.project.mcpPolicy.confirmBatchAbove) || 10);
    if (targets.length > thresh) {
      openModal("批量生成确认", (bd) => {
        bd.appendChild(el("div", "", `即将依次生成 ${targets.length} 个镜头（超过护栏阈值 ${thresh} 镜），是否继续？`));
      }, (ft) => {
        const c = el("button", "dr-btn", "取消"); c.onclick = closeModal;
        const ok = el("button", "dr-btn pri", "继续执行");
        ok.onclick = async () => { closeModal(); for (const s of targets) await (kind === "image" ? runShotImage(s) : runShotVideo(s)); };
        ft.append(c, ok);
      });
      return;
    }
    for (const s of targets) {
      await (kind === "image" ? runShotImage(s) : runShotVideo(s));
    }
  }

  /* ── 阶段 1：剧本与分镜 ─────────────────────────────────────────────────── */
  function renderScriptBoard(host) {
    const ep = curEpisode();
    const sc = curScene();
    host.style.gridTemplateColumns = "252px minmax(0, 1fr) 360px";
    host.style.gridTemplateRows = "minmax(0, 1fr)";

    // 左栏：场次树 / 剧本原文
    const left = el("div", "dr-pn dr-bdr");
    const lPh = el("div", "dr-ph");
    const lSeg = el("div", "dr-seg");
    [["tree", "场次树"], ["script", "剧本原文"]].forEach(([id, lbl]) => {
      const b = el("button", state.leftMode === id ? "on" : "", lbl);
      b.onclick = () => { state.leftMode = id; rerender(); };
      lSeg.appendChild(b);
    });
    lPh.appendChild(lSeg);
    left.appendChild(lPh);

    if (state.leftMode === "script") {
      const sTools = el("div", "dr-sec dr-row dr-wrap");
      const impB = el("button", "dr-btn sm", "导入文件");
      impB.onclick = async () => {
        const pick = await api().directorPickFile({ title: "导入剧本", filters: [{ name: "Script", extensions: ["txt", "md", "fountain", "json"] }] });
        if (!pick || pick.canceled || !pick.path) return;
        const txt = api().fileReadText ? await api().fileReadText(pick.path) : "";
        if (!txt && txt !== "") { notify("读取文件失败", "err"); return; }
        ep.scriptText = typeof txt === "object" ? String(txt.content || txt.text || "") : String(txt || "");
        ep.scriptVersion = (ep.scriptVersion || 1) + 1;
        scheduleSaveProject(true);
        rerender();
        notify("剧本已导入", "ok");
      };
      const locB = el("button", "dr-btn sm", "本地拆镜");
      locB.onclick = () => runBreakdown(false);
      const aiB = el("button", "dr-btn cyan sm", "AI 拆镜");
      aiB.onclick = () => runBreakdown(true);
      sTools.append(impB, locB, aiB);
      left.appendChild(sTools);

      const ta = el("textarea", "dr-textarea dr-scroll");
      ta.style.cssText = "flex:1;border:0;border-radius:0;padding:10px;line-height:1.7;";
      ta.value = ep.scriptText || "";
      ta.placeholder = "示例格式：\n场 1-1 天台 夜 外\nS01: 城市夜景缓推\nS02: 主角走上天台\n林夏（低声）：终于到了。";
      ta.oninput = () => { ep.scriptText = ta.value; scheduleSaveProject(); };
      left.appendChild(ta);
    } else {
      const ts = el("div", "dr-scroll dr-sec");
      ts.style.border = "0";
      (ep.scenes || []).forEach((sItem) => {
        const tot = (sItem.shots || []).length;
        const okCnt = (sItem.shots || []).filter((x) => x.status === "approved").length;
        const r = el("div", "dr-tree-row" + (sItem.id === state.sceneId ? " on" : ""));
        r.append(el("span", "", `${sItem.id === state.sceneId ? "▾" : "▸"} ${sItem.code} ${sItem.title}`), el("span", "dr-bd mu", `${okCnt}/${tot}`));
        r.onclick = () => { state.sceneId = sItem.id; if (sItem.shots && sItem.shots[0]) state.selectedShotId = sItem.shots[0].id; rerender(); };
        ts.appendChild(r);
        if (sItem.id === state.sceneId) {
          (sItem.shots || []).forEach((sh) => {
            const st = C().statusInfo(sh.status);
            const li = el("div", "dr-shot-row" + (sh.id === state.selectedShotId ? " on" : ""));
            li.append(el("i", "dr-dot " + st.tone), el("span", "", `${sh.code} · ${(sh.visualPrompt || C().shotSizeInfo(sh.shotSize).label).slice(0, 12)}`));
            li.onclick = () => { state.selectedShotId = sh.id; rerender(); };
            ts.appendChild(li);
          });
        }
      });
      const addSc = el("button", "dr-btn ghost sm", "＋ 新建场次");
      addSc.style.cssText = "width:100%;margin-top:8px;";
      addSc.onclick = () => {
        const n = (ep.scenes || []).length + 1;
        const ns = { id: C().uid("scn"), code: `${ep.index}-${n}`, title: "新场次", location: "", timeOfDay: "日", intExt: "外", summary: "", shots: [] };
        ep.scenes.push(ns);
        state.sceneId = ns.id;
        scheduleSaveProject(true);
        rerender();
      };
      ts.appendChild(addSc);
      left.appendChild(ts);
    }
    host.appendChild(left);

    // 中栏：分镜网格/表格 + Diff 确认 + 连播条
    const mid = el("div", "dr-pn bg");
    const mPh = el("div", "dr-ph");
    const mL = el("div", "dr-row");
    const modeSeg = el("div", "dr-seg");
    [["grid", "卡片"], ["table", "表格"]].forEach(([id, lbl]) => {
      const b = el("button", state.boardMode === id ? "on" : "", lbl);
      b.onclick = () => { state.boardMode = id; rerender(); };
      modeSeg.appendChild(b);
    });
    const addShB = el("button", "dr-btn sm", "＋ 镜头");
    addShB.onclick = () => {
      if (!sc) return;
      const n = (sc.shots || []).length + 1;
      const ns = C().createEmptyShot({ code: "S" + String(n).padStart(2, "0"), order: n });
      sc.shots.push(ns);
      state.selectedShotId = ns.id;
      scheduleSaveProject(true);
      rerender();
    };
    mL.append(modeSeg, addShB);

    const mR = el("div", "dr-row");
    const bImg = el("button", "dr-btn sm", "批量生首帧");
    bImg.onclick = () => batchRun("image");
    const bVid = el("button", "dr-btn pri sm", "批量生视频");
    bVid.onclick = () => batchRun("video");
    mR.append(bImg, bVid);
    mPh.append(mL, mR);
    mid.appendChild(mPh);

    const mScroll = el("div", "dr-scroll");
    if (state.pendingDiff && state.pendingDiff.ops.length) {
      const df = el("div", "dr-card");
      df.style.cssText = "margin:10px 12px 0;border-color:var(--cyan);overflow:hidden;";
      const dh = el("div", "dr-ph");
      dh.append(el("span", "", `待确认拆镜 Diff（${state.pendingDiff.ops.length} 处）· ${state.pendingDiff.reason}`));
      const db = el("div", "dr-row");
      const acc = el("button", "dr-btn ok sm", "全部采纳");
      acc.onclick = () => {
        const tgt = (ep.scenes || []).find((s) => s.id === state.pendingDiff.sceneId) || sc;
        if (tgt) tgt.shots = C().applyShotDiffOps(tgt.shots, state.pendingDiff.ops);
        state.pendingDiff = null;
        scheduleSaveProject(true);
        rerender();
        notify("已应用分镜修改", "ok");
      };
      const rej = el("button", "dr-btn ghost sm", "放弃");
      rej.onclick = () => { state.pendingDiff = null; rerender(); };
      db.append(acc, rej);
      dh.appendChild(db);
      df.appendChild(dh);
      const dt = el("table", "dr-tbl");
      const dtb = el("tbody");
      state.pendingDiff.ops.forEach((op) => {
        const tr = el("tr", op.type === "add" ? "add" : op.type === "del" ? "del" : "mod");
        tr.append(
          el("td", "dr-mono", op.code),
          el("td", "", op.type === "add" ? "新增" : op.type === "del" ? "删除" : "修改"),
          el("td", "", (op.after && op.after.visualPrompt) || (op.before && op.before.visualPrompt) || ""),
        );
        dtb.appendChild(tr);
      });
      dt.appendChild(dtb);
      df.appendChild(dt);
      mScroll.appendChild(df);
    }

    const shots = sc ? (sc.shots || []) : [];
    if (!shots.length) {
      const emp = el("div", "dr-empty");
      emp.appendChild(el("div", "", "本场次还没有镜头"));
      const r = el("div", "dr-row");
      const a1 = el("button", "dr-btn pri sm", "＋ 新建第一个镜头");
      a1.onclick = addShB.onclick;
      const a2 = el("button", "dr-btn sm", "从剧本原文拆解");
      a2.onclick = () => { state.leftMode = "script"; rerender(); };
      const a3 = el("button", "dr-btn sm", "从当前画布采集");
      a3.onclick = openCanvasHarvestModal;
      r.append(a1, a2, a3);
      emp.appendChild(r);
      mScroll.appendChild(emp);
    } else if (state.boardMode === "grid") {
      const grid = el("div", "dr-grid");
      shots.forEach((sh) => {
        const tk = C().selectedTakeOf(sh);
        const pv = (tk && (tk.thumbPath || tk.path)) || (sh.continuity && sh.continuity.startFramePath) || "";
        const st = C().statusInfo(sh.status);
        const card = el("div", "dr-shot-card" + (sh.id === state.selectedShotId ? " sel" : "") + (sh.stale ? " stale" : ""));
        const box = el("div", "dr-media-box" + (pv ? " has-media" : ""));
        if (pv) {
          const img = document.createElement("img");
          img.src = thumbUrlOf(pv);
          box.appendChild(img);
        } else {
          box.appendChild(el("span", "dr-mu", "暂无画面"));
          const qRow = el("div", "dr-row");
          const qi = el("button", "dr-btn sm", "生图");
          qi.onclick = (ev) => { ev.stopPropagation(); runShotImage(sh); };
          const qv = el("button", "dr-btn sm", "生视频");
          qv.onclick = (ev) => { ev.stopPropagation(); runShotVideo(sh); };
          qRow.append(qi, qv);
          box.appendChild(qRow);
        }
        box.appendChild(el("span", "dr-ov tl dr-mono", sh.code));
        box.appendChild(el("span", "dr-ov br dr-mono", `${Number(sh.durationSec || 4).toFixed(1)}s`));
        if (tk) box.appendChild(el("span", "dr-ov tr", `T${tk.index}/${sh.takes.length}`));
        card.appendChild(box);

        const r1 = el("div", "dr-row dr-between");
        r1.append(el("b", "", `${C().shotSizeInfo(sh.shotSize).label} · ${C().cameraMoveInfo(sh.cameraMove).label.split(" ")[0]}`), el("span", "dr-bd " + st.tone, st.label));
        card.appendChild(r1);
        card.appendChild(el("div", "dr-mu dr-clamp", sh.visualPrompt || "在右侧检查器填写画面描述"));
        if (sh.stale) card.appendChild(el("span", "dr-bd wa", "上游资产已变更"));
        card.onclick = () => { state.selectedShotId = sh.id; rerender(); };
        grid.appendChild(card);
      });
      mScroll.appendChild(grid);
    } else {
      const tbl = el("table", "dr-tbl");
      const thead = document.createElement("thead");
      const hr = document.createElement("tr");
      ["镜头", "景别", "运镜", "时长", "画面描述", "对白", "状态"].forEach((h) => hr.appendChild(el("th", "", h)));
      thead.appendChild(hr);
      tbl.appendChild(thead);
      const tbody = document.createElement("tbody");
      shots.forEach((sh) => {
        const tr = el("tr");
        if (sh.id === state.selectedShotId) tr.style.background = "color-mix(in srgb, var(--orange) 10%, transparent)";
        const st = C().statusInfo(sh.status);
        tr.append(
          el("td", "dr-mono", sh.code),
          el("td", "", C().shotSizeInfo(sh.shotSize).label),
          el("td", "", C().cameraMoveInfo(sh.cameraMove).label),
          el("td", "dr-mono", sh.durationSec + "s"),
          el("td", "", sh.visualPrompt || "—"),
          el("td", "dr-mu", (sh.dialogue && sh.dialogue.text) || "—"),
        );
        const sTd = el("td");
        sTd.appendChild(el("span", "dr-bd " + st.tone, st.label));
        tr.appendChild(sTd);
        tr.style.cursor = "pointer";
        tr.onclick = () => { state.selectedShotId = sh.id; rerender(); };
        tbody.appendChild(tr);
      });
      tbl.appendChild(tbody);
      mScroll.appendChild(tbl);
    }
    mid.appendChild(mScroll);

    // 底部连播条
    const strip = el("div", "dr-strip");
    const entries = C().buildTimelineEntries(ep).entries;
    const totSec = entries.reduce((s, e) => s + e.durationSec, 0);
    const sTop = el("div", "dr-row dr-between");
    sTop.append(el("span", "dr-mu", `本集 ${entries.length} 镜 · 总长 ${totSec.toFixed(1)}s`), el("button", "dr-btn sm", "进入配音与成片 →"));
    sTop.lastChild.onclick = () => { state.tab = "delivery"; rerender(); };
    strip.appendChild(sTop);
    if (entries.length) {
      const bar = el("div", "dr-strip-bar");
      entries.forEach((e, i) => {
        const f = C().findShot(state.project, e.shotId);
        const sh = f && f.shot;
        const seg = el("div", "dr-strip-seg" + (sh && sh.status === "approved" ? " ok" : e.path ? " has" : "") + (e.shotId === state.selectedShotId ? " on" : ""), e.code);
        seg.style.flex = String(Math.max(1, e.durationSec));
        seg.onclick = () => { state.selectedShotId = e.shotId; state.tlIndex = i; rerender(); };
        bar.appendChild(seg);
      });
      strip.appendChild(bar);
    }
    mid.appendChild(strip);
    host.appendChild(mid);

    // 右栏：镜头检查器
    host.appendChild(renderShotInspector());
  }

  function renderShotInspector() {
    const pn = el("div", "dr-pn dr-bdl");
    const found = C().findShot(state.project, state.selectedShotId);
    if (!found) {
      pn.appendChild(el("div", "dr-ph", "镜头检查器"));
      pn.appendChild(el("div", "dr-empty", "请选择一个镜头"));
      return pn;
    }
    const { scene, shot, index } = found;
    if (!shot.genConfig) shot.genConfig = { mode: "i2v_first", seed: -1 };
    const gc = shot.genConfig;
    const ph = el("div", "dr-ph");
    ph.append(el("span", "dr-mono", `${shot.code} · ${C().shotSizeInfo(shot.shotSize).label}`));
    const delB = el("button", "dr-btn ghost sm", "删除");
    delB.onclick = () => {
      scene.shots.splice(index, 1);
      state.selectedShotId = (scene.shots[Math.max(0, index - 1)] || {}).id || "";
      scheduleSaveProject(true);
      rerender();
    };
    ph.appendChild(delB);
    pn.appendChild(ph);

    const sc = el("div", "dr-scroll");

    // 1. 镜头语言
    const s1 = el("div", "dr-sec");
    const kv = el("div", "dr-kv");
    kv.appendChild(el("span", "", "景别"));
    const szSel = el("select", "dr-select");
    C().SHOT_SIZES.forEach((s) => { const o = el("option", "", s.label); o.value = s.id; if (shot.shotSize === s.id) o.selected = true; szSel.appendChild(o); });
    szSel.onchange = () => { shot.shotSize = szSel.value; scheduleSaveProject(); rerender(); };
    kv.appendChild(szSel);

    kv.appendChild(el("span", "", "运镜"));
    const mvSel = el("select", "dr-select");
    C().CAMERA_MOVES.forEach((m) => { const o = el("option", "", m.label); o.value = m.id; if (shot.cameraMove === m.id) o.selected = true; mvSel.appendChild(o); });
    mvSel.onchange = () => { shot.cameraMove = mvSel.value; scheduleSaveProject(); rerender(); };
    kv.appendChild(mvSel);

    kv.appendChild(el("span", "", "焦段/时长"));
    const fr = el("div", "dr-row");
    const flSel = el("select", "dr-select");
    C().FOCAL_LENGTHS.forEach((f) => { const o = el("option", "", f); o.value = f; if (shot.focalLength === f) o.selected = true; flSel.appendChild(o); });
    flSel.onchange = () => { shot.focalLength = flSel.value; scheduleSaveProject(); };
    const durInp = el("input", "dr-input dr-mono");
    durInp.type = "number"; durInp.min = "1"; durInp.max = "30"; durInp.step = "0.5"; durInp.style.width = "64px";
    durInp.value = String(shot.durationSec || 4);
    durInp.onchange = () => { shot.durationSec = Math.max(0.5, Number(durInp.value) || 4); scheduleSaveProject(); rerender(); };
    fr.append(flSel, durInp, el("span", "dr-mu", "s"));
    kv.appendChild(fr);
    s1.appendChild(kv);
    sc.appendChild(s1);

    // 2. 画面描述 + @资产 + AI 润色
    const s2 = el("div", "dr-sec");
    const l2 = el("div", "dr-lbl");
    l2.appendChild(el("span", "", "画面描述（支持 @资产名）"));
    const polB = el("button", "dr-btn cyan sm", "AI 润色");
    polB.onclick = async () => {
      const r = await E().polishShotPromptWithAi(shot, state.project);
      if (r.ok && r.text) {
        shot.visualPrompt = r.text.trim();
        scheduleSaveProject(true);
        rerender();
        notify("已润色提示词", "ok");
      } else notify(r.error || "润色失败", "warn");
    };
    l2.appendChild(polB);
    s2.appendChild(l2);
    const ta = el("textarea", "dr-textarea");
    ta.rows = 3;
    ta.value = shot.visualPrompt || "";
    ta.placeholder = "描述画面主体、动作、构图与氛围…";
    ta.oninput = () => { shot.visualPrompt = ta.value; scheduleSaveProject(); };
    s2.appendChild(ta);

    const chips = el("div", "dr-row dr-wrap");
    chips.style.marginTop = "6px";
    (state.project.assets || []).forEach((a) => {
      const bound = (shot.assetRefs || []).some((r) => r.assetId === a.id);
      if (!bound) return;
      const c = el("span", "dr-chip " + (a.kind === "character" ? "char" : a.kind === "scene" ? "scene" : "prop"), `@${a.name} ×`);
      c.onclick = () => { shot.assetRefs = shot.assetRefs.filter((r) => r.assetId !== a.id); scheduleSaveProject(); rerender(); };
      chips.appendChild(c);
    });
    const addRef = el("button", "dr-chip", "＋ 绑定资产");
    addRef.onclick = () => {
      if (!(state.project.assets || []).length) { notify("请先在「角色与素材」创建或导入资产", "warn"); return; }
      openModal("绑定资产到 " + shot.code, (bd) => {
        const w = el("div", "dr-row dr-wrap");
        state.project.assets.forEach((a) => {
          const b = el("button", "dr-btn sm", `@${a.name}`);
          b.onclick = () => {
            if (!shot.assetRefs.some((r) => r.assetId === a.id)) shot.assetRefs.push({ assetId: a.id, variant: "" });
            scheduleSaveProject(); closeModal(); rerender();
          };
          w.appendChild(b);
        });
        bd.appendChild(w);
      });
    };
    chips.appendChild(addRef);
    s2.appendChild(chips);
    sc.appendChild(s2);

    // 3. 首尾帧衔接
    const s3 = el("div", "dr-sec");
    s3.appendChild(el("div", "dr-lbl", "首帧衔接"));
    const cfRow = el("div", "dr-row");
    const th = el("div", "dr-media-box" + (shot.continuity && shot.continuity.startFramePath ? " has-media" : ""));
    th.style.cssText = "width:96px;flex:none;aspect-ratio:16/9;";
    if (shot.continuity && shot.continuity.startFramePath) {
      const img = document.createElement("img");
      img.src = thumbUrlOf(shot.continuity.startFramePath);
      th.appendChild(img);
    } else th.appendChild(el("span", "dr-mu", "空"));
    const cBtns = el("div");
    cBtns.style.cssText = "display:flex;flex-direction:column;gap:4px;flex:1;";
    const pickF = el("button", "dr-btn sm", "选本机首帧图");
    pickF.onclick = async () => {
      const p = await api().directorPickFile({ title: "选择首帧图片", filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp"] }] });
      if (!p || p.canceled || !p.path) return;
      const imp = await api().directorImportMedia({ projectId: state.project.id, srcPath: p.path, category: "frames" });
      if (imp && imp.ok) { shot.continuity.startFramePath = imp.path; scheduleSaveProject(true); rerender(); }
    };
    const tailB = el("button", "dr-btn sm", "取上一镜尾帧");
    tailB.onclick = async () => {
      if (index <= 0) { notify("本镜已是本场第一镜", "warn"); return; }
      const prev = scene.shots[index - 1];
      const pt = C().selectedTakeOf(prev);
      if (!pt || !pt.path) { notify(`上一镜 ${prev.code} 暂无产物`, "warn"); return; }
      if (pt.tailFramePath) shot.continuity.startFramePath = pt.tailFramePath;
      else if (pt.kind === "image") shot.continuity.startFramePath = pt.path;
      else {
        const r = await api().directorExtractLastFrame({ projectId: state.project.id, videoPath: pt.path });
        if (!r || !r.ok) { notify("提取尾帧失败：" + ((r && r.error) || ""), "err"); return; }
        pt.tailFramePath = r.path;
        shot.continuity.startFramePath = r.path;
      }
      scheduleSaveProject(true); rerender(); notify(`已承接 ${prev.code} 尾帧`, "ok");
    };
    cBtns.append(pickF, tailB);
    cfRow.append(th, cBtns);
    s3.appendChild(cfRow);
    sc.appendChild(s3);

    // 4. 真实引擎与生成
    const s4 = el("div", "dr-sec");
    s4.appendChild(el("div", "dr-lbl", "生成引擎（真实调用）"));
    const ekv = el("div", "dr-kv");
    ekv.appendChild(el("span", "", "生图引擎"));
    const iSel = buildEngineSelect("image", gc.imageEngineId || (state.project.look && state.project.look.defaultImageEngineId) || "");
    iSel.onchange = () => { gc.imageEngineId = iSel.value; scheduleSaveProject(); };
    ekv.appendChild(iSel);
    ekv.appendChild(el("span", "", "视频引擎"));
    const vSel = buildEngineSelect("video", gc.videoEngineId || (state.project.look && state.project.look.defaultVideoEngineId) || "");
    vSel.onchange = () => { gc.videoEngineId = vSel.value; scheduleSaveProject(); };
    ekv.appendChild(vSel);
    s4.appendChild(ekv);
    if (window.MTNodeCompute) {
      const cRow = el("div", "dr-row");
      cRow.style.marginTop = "6px";
      const l1 = el("label", "dr-row");
      const c1 = document.createElement("input"); c1.type = "checkbox"; c1.checked = !!gc.useCloudImage;
      c1.onchange = () => { gc.useCloudImage = c1.checked; scheduleSaveProject(); };
      l1.append(c1, el("span", "dr-mu", "生图走云端算力"));
      const l2 = el("label", "dr-row");
      const c2 = document.createElement("input"); c2.type = "checkbox"; c2.checked = !!gc.useCloudVideo;
      c2.onchange = () => { gc.useCloudVideo = c2.checked; scheduleSaveProject(); };
      l2.append(c2, el("span", "dr-mu", "视频走云端算力"));
      cRow.append(l1, l2);
      s4.appendChild(cRow);
    }
    const gBtns = el("div", "dr-row");
    gBtns.style.marginTop = "8px";
    const imgBtn = el("button", "dr-btn", "生成首帧图");
    imgBtn.style.flex = "1";
    imgBtn.onclick = () => runShotImage(shot);
    const vidBtn = el("button", "dr-btn pri", "生成视频");
    vidBtn.style.flex = "1";
    vidBtn.onclick = () => runShotVideo(shot);
    gBtns.append(imgBtn, vidBtn);
    s4.appendChild(gBtns);
    sc.appendChild(s4);

    // 5. 对白与配音
    const s5 = el("div", "dr-sec");
    s5.style.borderBottom = "0";
    s5.appendChild(el("div", "dr-lbl", "对白与配音"));
    if (!shot.dialogue) shot.dialogue = { text: "", emotion: "平静", audioPath: "" };
    const dInp = el("input", "dr-input");
    dInp.style.width = "100%";
    dInp.placeholder = "输入对白台词…";
    dInp.value = shot.dialogue.text || "";
    dInp.onchange = () => { shot.dialogue.text = dInp.value; scheduleSaveProject(); };
    s5.appendChild(dInp);
    const dRow = el("div", "dr-row dr-between");
    dRow.style.marginTop = "6px";
    const ttsB = el("button", "dr-btn sm", "生成配音");
    ttsB.onclick = async () => {
      const chr = (state.project.assets || []).find((a) => a.id === shot.dialogue.characterId || a.name === shot.dialogue.speakerName);
      const r = await E().generateDialogueAudio({ shot, asset: chr });
      if (r.ok) { shot.dialogue.audioPath = r.path; scheduleSaveProject(true); rerender(); notify(`已配音（${r.engine}）`, "ok"); }
      else notify(r.error, "warn");
    };
    dRow.append(ttsB, el("span", "dr-mu", shot.dialogue.audioPath ? "已生成" : "未生成"));
    s5.appendChild(dRow);
    if (shot.dialogue.audioPath) {
      const aud = document.createElement("audio");
      aud.src = mediaUrlOf(shot.dialogue.audioPath);
      aud.controls = true;
      aud.style.cssText = "width:100%;height:28px;margin-top:6px;";
      s5.appendChild(aud);
    }
    sc.appendChild(s5);
    pn.appendChild(sc);
    return pn;
  }

  async function runBreakdown(useAi) {
    const ep = curEpisode();
    if (!ep || !String(ep.scriptText || "").trim()) { notify("请先填写或导入剧本", "warn"); return; }
    const sc = curScene() || ep.scenes[0];
    if (useAi) {
      notify("正在调用 AI 拆解剧本…", "ok");
      const r = await E().directorBreakdownScriptWithAi(ep.scriptText, state.project);
      if (r.ok && r.data && Array.isArray(r.data.scenes) && r.data.scenes.length) {
        const first = r.data.scenes[0];
        const proposed = (first.shots || []).map((s, i) => ({
          code: s.code || "S" + String(i + 1).padStart(2, "0"),
          shotSize: s.shotSize || "ms",
          cameraMove: s.cameraMove || "static",
          durationSec: Number(s.durationSec) || 4,
          visualPrompt: s.visualPrompt || "",
          dialogue: { text: s.dialogueText || "", speakerName: s.speakerName || "", emotion: s.emotion || "平静", audioPath: "", durationSec: 2.5 },
        }));
        state.pendingDiff = { sceneId: sc.id, ops: C().computeShotDiff(sc.shots || [], proposed), reason: `AI（${r.model}）` };
        rerender();
        notify("AI 拆镜完成，请在右侧确认 Diff", "ok");
        return;
      }
      notify(r.error || "AI 拆镜失败，回落本地解析", "warn");
    }
    const local = C().parseScriptLocal(ep.scriptText, state.project.assets || []);
    if (!local.scenes.length) { notify("未识别出有效场次或镜头", "warn"); return; }
    state.pendingDiff = { sceneId: sc.id, ops: C().computeShotDiff(sc.shots || [], local.scenes[0].shots || []), reason: "本地拆解" };
    rerender();
    notify("本地拆镜完成，请在右侧确认 Diff", "ok");
  }

  /* ── 阶段 2：角色与素材 ─────────────────────────────────────────────────── */
  function renderAssetsView(host) {
    host.style.gridTemplateColumns = "190px minmax(0, 1fr) 380px";
    host.style.gridTemplateRows = "minmax(0, 1fr)";

    const left = el("div", "dr-pn dr-bdr");
    left.appendChild(el("div", "dr-ph", "资产分类"));
    const ls = el("div", "dr-scroll dr-sec");
    ls.style.border = "0";
    ASSET_CATS.forEach(([k, lbl]) => {
      const cnt = (state.project.assets || []).filter((a) => a.kind === k).length;
      const r = el("div", "dr-tree-row" + (state.assetCat === k ? " on" : ""));
      r.append(el("span", "", lbl), el("span", "dr-bd mu", String(cnt)));
      r.onclick = () => { state.assetCat = k; rerender(); };
      ls.appendChild(r);
    });
    const impBtn = el("button", "dr-btn sm", "从 MTNode 素材库导入");
    impBtn.style.cssText = "width:100%;margin-top:10px;";
    impBtn.onclick = async () => {
      const r = await E().importFromMtLibrary();
      if (!r.ok || !r.assets.length) { notify("MTNode 素材库为空", "warn"); return; }
      openModal("从 MTNode 素材库导入", (bd) => {
        const list = el("div");
        list.style.cssText = "display:flex;flex-direction:column;gap:6px;";
        r.assets.slice(0, 40).forEach((ma) => {
          const b = el("button", "dr-btn ghost");
          b.style.justifyContent = "flex-start";
          b.textContent = `${ma.displayName || ma.id}（${(ma.items || []).length} 项）`;
          b.onclick = () => {
            const imgItem = (ma.items || []).find((x) => x.type === "image" && x.absPath);
            state.project.assets.push({
              id: C().uid("ast"), handle: ma.displayName || ma.id, kind: state.assetCat,
              name: ma.displayName || ma.id, appearancePrompt: ma.desc || "", negativeTags: [],
              turnaround: { front: (imgItem && imgItem.absPath) || "", side: "", back: "" },
              refImages: imgItem && imgItem.absPath ? [imgItem.absPath] : [],
              consent: { required: false, portraitOk: true, voiceOk: true }, mtAssetId: ma.id, rev: 1,
            });
            scheduleSaveProject(true); closeModal(); rerender(); notify("已导入资产", "ok");
          };
          list.appendChild(b);
        });
        bd.appendChild(list);
      });
    };
    ls.appendChild(impBtn);
    left.appendChild(ls);
    host.appendChild(left);

    const mid = el("div", "dr-pn bg");
    const mPh = el("div", "dr-ph");
    const qInp = el("input", "dr-input");
    qInp.placeholder = "筛选资产…";
    qInp.value = state.assetSearch || "";
    qInp.oninput = () => { state.assetSearch = qInp.value; rerender(); };
    const addA = el("button", "dr-btn pri sm", "＋ 新建资产");
    addA.onclick = () => {
      const na = {
        id: C().uid("ast"), handle: "新资产", kind: state.assetCat, name: "新资产",
        appearancePrompt: "", negativeTags: [], turnaround: { front: "", side: "", back: "" },
        refImages: [], voiceBinding: { presetId: "" }, consent: { required: state.assetCat === "character", portraitOk: true, voiceOk: true }, rev: 1,
      };
      state.project.assets.push(na);
      state.selectedAssetId = na.id;
      scheduleSaveProject(true);
      rerender();
    };
    mPh.append(qInp, addA);
    mid.appendChild(mPh);

    const grid = el("div", "dr-scroll dr-grid");
    grid.style.gridTemplateColumns = "repeat(auto-fill, minmax(170px, 1fr))";
    const q = (state.assetSearch || "").trim().toLowerCase();
    const list = (state.project.assets || []).filter((a) => a.kind === state.assetCat && (!q || (a.name || "").toLowerCase().includes(q)));
    if (!list.length) {
      grid.appendChild(el("div", "dr-empty", "暂无资产，点击「＋ 新建资产」或从素材库导入。"));
    } else {
      list.forEach((a) => {
        const card = el("div", "dr-shot-card" + (a.id === state.selectedAssetId ? " sel" : ""));
        const box = el("div", "dr-media-box" + (a.turnaround && a.turnaround.front ? " has-media" : ""));
        if (a.turnaround && a.turnaround.front) {
          const img = document.createElement("img"); img.src = thumbUrlOf(a.turnaround.front); box.appendChild(img);
        } else box.appendChild(el("span", "dr-mu", "未定妆"));
        if (a.consent && a.consent.required && (!a.consent.portraitOk || !a.consent.voiceOk)) {
          box.appendChild(el("span", "dr-ov tr", "缺授权"));
        }
        card.appendChild(box);
        const r = el("div", "dr-row dr-between");
        r.append(el("b", "", a.name), el("span", "dr-mono dr-mu", "v" + (a.rev || 1)));
        card.appendChild(r);
        card.onclick = () => { state.selectedAssetId = a.id; rerender(); };
        grid.appendChild(card);
      });
    }
    mid.appendChild(grid);
    host.appendChild(mid);

    // 右栏：资产档案（支持真实 AI 一键生成定妆图 & Breeze 预设音色绑定）
    const det = el("div", "dr-pn dr-bdl");
    const asset = (state.project.assets || []).find((a) => a.id === state.selectedAssetId);
    if (!asset) {
      det.appendChild(el("div", "dr-ph", "资产档案"));
      det.appendChild(el("div", "dr-empty", "请选择一个资产"));
      host.appendChild(det);
      return;
    }
    const dPh = el("div", "dr-ph");
    dPh.append(el("span", "", `${asset.name} · v${asset.rev || 1}`));
    const cpB = el("button", "dr-btn sm", "复制 @引用");
    cpB.onclick = async () => {
      if (typeof appClipboardWrite === "function") {
        const r = await appClipboardWrite("@" + asset.name);
        if (r && r.ok) notify("已复制 @" + asset.name, "ok");
        else notify("复制失败：" + ((r && r.error) || ""), "err");
      }
    };
    dPh.appendChild(cpB);
    det.appendChild(dPh);

    const ds = el("div", "dr-scroll");
    const s1 = el("div", "dr-sec");
    s1.appendChild(el("div", "dr-lbl", "三视图参考图（点击选本机图，或 AI 一键出图）"));
    const tri = el("div");
    tri.style.cssText = "display:grid;grid-template-columns:repeat(3,1fr);gap:6px;";
    if (!asset.turnaround) asset.turnaround = { front: "", side: "", back: "" };
    [["front", "正面"], ["side", "侧面"], ["back", "背面"]].forEach(([slot, lbl]) => {
      const col = el("div");
      const box = el("div", "dr-media-box" + (asset.turnaround[slot] ? " has-media" : ""));
      box.style.cssText = "aspect-ratio:3/4;cursor:pointer;";
      if (asset.turnaround[slot]) {
        const img = document.createElement("img"); img.src = thumbUrlOf(asset.turnaround[slot]); box.appendChild(img);
      } else box.appendChild(el("span", "dr-mu", lbl));
      box.onclick = async () => {
        const p = await api().directorPickFile({ title: `选择${lbl}图`, filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp"] }] });
        if (!p || p.canceled || !p.path) return;
        const imp = await api().directorImportMedia({ projectId: state.project.id, srcPath: p.path, category: "assets" });
        if (imp && imp.ok) { asset.turnaround[slot] = imp.path; scheduleSaveProject(true); rerender(); }
      };
      const genSlot = el("button", "dr-btn sm", "AI 生成");
      genSlot.style.cssText = "width:100%;margin-top:4px;";
      genSlot.onclick = async () => {
        const eng = E().resolveEngineById(state.modelMatrix, state.project.look && state.project.look.defaultImageEngineId, "image", "t2i");
        if (!eng) { notify("请先配置可用生图引擎", "warn"); return; }
        const pmt = `${asset.name}，${asset.appearancePrompt || ""}，${lbl}视角定妆照，干净纯色背景，高细节`;
        const r = await E().generateImage({ project: state.project, modelEntry: eng, prompt: pmt, refs: asset.turnaround.front ? [asset.turnaround.front] : [], prefix: asset.name + "_" + slot });
        if (r.ok) { asset.turnaround[slot] = r.path; scheduleSaveProject(true); rerender(); notify(`已生成${lbl}图`, "ok"); }
        else notify(r.error, "err");
      };
      col.append(box, genSlot);
      tri.appendChild(col);
    });
    s1.appendChild(tri);
    ds.appendChild(s1);

    const s2 = el("div", "dr-sec");
    s2.appendChild(el("div", "dr-lbl", "设定（改动后自动递增 rev 并标脏下游镜头）"));
    const nm = el("input", "dr-input"); nm.style.cssText = "width:100%;margin-bottom:6px;"; nm.value = asset.name || "";
    nm.onchange = () => { asset.name = nm.value; asset.handle = nm.value; scheduleSaveProject(); rerender(); };
    const ap = el("textarea", "dr-textarea"); ap.rows = 3; ap.placeholder = "外貌 / 材质 / 场景描述"; ap.value = asset.appearancePrompt || "";
    ap.onchange = () => { asset.appearancePrompt = ap.value; scheduleSaveProject(true); };
    s2.append(el("div", "dr-mu", "名称"), nm, el("div", "dr-mu", "视觉描述"), ap);
    ds.appendChild(s2);

    if (asset.kind === "character") {
      const sV = el("div", "dr-sec");
      sV.appendChild(el("div", "dr-lbl", "绑定音色（Breeze 预设）"));
      if (!asset.voiceBinding) asset.voiceBinding = { presetId: "" };
      const vSel = el("select", "dr-select"); vSel.style.width = "100%";
      vSel.appendChild(el("option", "", "（未绑定）")); vSel.firstChild.value = "";
      (state.breezePresets || []).forEach((pr) => {
        const o = el("option", "", pr.name || pr.label || pr.id); o.value = pr.id;
        if (asset.voiceBinding.presetId === pr.id) o.selected = true;
        vSel.appendChild(o);
      });
      vSel.onchange = () => { asset.voiceBinding.presetId = vSel.value; scheduleSaveProject(); };
      sV.appendChild(vSel);
      ds.appendChild(sV);
    }

    const s3 = el("div", "dr-sec");
    s3.style.borderBottom = "0";
    s3.appendChild(el("div", "dr-lbl", "授权与同步"));
    if (!asset.consent) asset.consent = { required: false, portraitOk: true, voiceOk: true };
    [["required", "启用肖像/音色授权校验"], ["portraitOk", "肖像已授权"], ["voiceOk", "音色已授权"]].forEach(([k, lbl]) => {
      const l = el("label", "dr-row"); l.style.marginBottom = "4px";
      const c = document.createElement("input"); c.type = "checkbox"; c.checked = !!asset.consent[k];
      c.onchange = () => { asset.consent[k] = c.checked; scheduleSaveProject(true); rerender(); };
      l.append(c, el("span", "", lbl));
      s3.appendChild(l);
    });
    const syncB = el("button", "dr-btn sm", "同步到 MTNode 素材库");
    syncB.style.marginTop = "8px";
    syncB.onclick = async () => {
      const r = await E().syncAssetToMtLibrary(asset);
      if (r.ok) { asset.mtAssetId = r.mtAssetId; scheduleSaveProject(true); notify("已同步到素材库", "ok"); }
      else notify("同步失败：" + r.error, "err");
    };
    s3.appendChild(syncB);
    ds.appendChild(s3);
    det.appendChild(ds);
    host.appendChild(det);
  }

  /* ── 阶段 3：选片与质检 ─────────────────────────────────────────────────── */
  function renderReviewView(host) {
    const found = C().findShot(state.project, state.selectedShotId);
    host.style.gridTemplateColumns = "minmax(0, 1fr) 340px";
    host.style.gridTemplateRows = "minmax(0, 1fr)";

    const left = el("div", "dr-pn bg");
    if (!found) {
      left.appendChild(el("div", "dr-empty", "请先在「剧本与分镜」选择一个镜头。"));
      host.appendChild(left); host.appendChild(el("div", "dr-pn dr-bdl"));
      return;
    }
    const { scene, shot, index } = found;
    const takes = Array.isArray(shot.takes) ? shot.takes : [];
    const selTake = C().selectedTakeOf(shot);

    const ph = el("div", "dr-ph");
    const nav = el("div", "dr-row");
    const pB = el("button", "dr-btn sm ghost", "◀ 上一镜"); pB.disabled = index <= 0;
    pB.onclick = () => { state.selectedShotId = scene.shots[index - 1].id; rerender(); };
    const nB = el("button", "dr-btn sm ghost", "下一镜 ▶"); nB.disabled = index >= scene.shots.length - 1;
    nB.onclick = () => { state.selectedShotId = scene.shots[index + 1].id; rerender(); };
    nav.append(pB, el("b", "", `${shot.code} · ${C().shotSizeInfo(shot.shotSize).label} · ${shot.durationSec}s`), nB);
    const mSeg = el("div", "dr-seg");
    [["single", "单看"], ["compare", "并排对比"], ["chain", "衔接检查"]].forEach(([id, lbl]) => {
      const b = el("button", state.reviewMode === id ? "on" : "", lbl);
      b.onclick = () => { state.reviewMode = id; rerender(); };
      mSeg.appendChild(b);
    });
    ph.append(nav, mSeg);
    left.appendChild(ph);

    const body = el("div", "dr-scroll");
    body.style.cssText = "padding:14px;display:flex;flex-direction:column;gap:12px;";
    const renderMediaBox = (tk, label) => {
      const b = el("div", "dr-media-box" + (tk && tk.path ? " has-media" : ""));
      if (tk && tk.path && /\.(mp4|mov|webm|mkv)$/i.test(tk.path)) {
        const v = document.createElement("video"); v.src = mediaUrlOf(tk.path); v.controls = true; b.appendChild(v);
      } else if (tk && tk.path && /\.(png|jpe?g|webp|bmp)$/i.test(tk.path)) {
        const i = document.createElement("img"); i.src = mediaUrlOf(tk.path); b.appendChild(i);
      } else b.appendChild(el("span", "dr-mu", "暂无媒体"));
      if (label) b.appendChild(el("span", "dr-ov tl", label));
      return b;
    };

    if (state.reviewMode === "compare") {
      const g = el("div"); g.style.cssText = "display:grid;grid-template-columns:1fr 1fr;gap:10px;";
      (takes.length ? takes.slice(0, 4) : [null, null]).forEach((tk, i) => g.appendChild(renderMediaBox(tk, tk ? `T${tk.index} · ${tk.model || ""}` : `空位 ${i + 1}`)));
      body.appendChild(g);
    } else if (state.reviewMode === "chain") {
      const g = el("div"); g.style.cssText = "display:grid;grid-template-columns:repeat(3,1fr);gap:10px;";
      [scene.shots[index - 1], shot, scene.shots[index + 1]].forEach((sh) => g.appendChild(renderMediaBox(sh ? C().selectedTakeOf(sh) : null, sh ? sh.code : "无")));
      body.appendChild(g);
    } else {
      const stage = renderMediaBox(selTake, selTake ? `T${selTake.index} · ${selTake.model || ""}` : "");
      stage.style.cssText = "width:min(720px,96%);max-height:380px;margin:0 auto;";
      body.appendChild(stage);
    }

    body.appendChild(el("div", "dr-lbl", `Take 胶片条（${takes.length}）`));
    const tGrid = el("div");
    tGrid.style.cssText = "display:grid;grid-template-columns:repeat(auto-fill,minmax(128px,1fr));gap:8px;";
    takes.forEach((tk) => {
      const c = el("div", "dr-shot-card" + (tk.id === shot.selectedTakeId ? " sel" : ""));
      const th = el("div", "dr-media-box" + (tk.thumbPath || tk.path ? " has-media" : ""));
      if (tk.thumbPath || tk.path) { const img = document.createElement("img"); img.src = thumbUrlOf(tk.thumbPath || tk.path); th.appendChild(img); }
      th.appendChild(el("span", "dr-ov tl dr-mono", "T" + tk.index));
      if (tk.id === shot.selectedTakeId) th.appendChild(el("span", "dr-ov tr", "主选"));
      c.appendChild(th);
      c.appendChild(el("div", "dr-mu", tk.model || tk.kind));
      c.onclick = () => { shot.selectedTakeId = tk.id; scheduleSaveProject(); rerender(); };
      tGrid.appendChild(c);
    });
    body.appendChild(tGrid);
    left.appendChild(body);

    const foot = el("div", "dr-sec dr-row dr-between dr-bdt");
    foot.style.borderBottom = "0";
    const fl = el("div", "dr-row dr-wrap");
    const vlmB = el("button", "dr-btn cyan sm", "VLM 自动质检");
    vlmB.onclick = async () => {
      if (!selTake) { notify("暂无 Take", "warn"); return; }
      const r = await E().directorRunVlmQa(selTake, shot, state.project);
      if (r.ok) { selTake.qa = r.report; scheduleSaveProject(true); rerender(); notify(`质检完成：${r.report.overall.toFixed(2)}`, "ok"); }
      else notify(r.error, "warn");
    };
    const prbB = el("button", "dr-btn sm", "FFprobe 体检");
    prbB.onclick = async () => {
      if (!selTake || !selTake.path) { notify("需要本地文件", "warn"); return; }
      const r = await E().probeMediaFile(selTake.path);
      if (r && r.ok !== false) { selTake.probe = r; scheduleSaveProject(true); rerender(); notify("FFprobe 体检完成", "ok"); }
      else notify((r && r.error) || "体检失败", "warn");
    };
    const upB = el("button", "dr-btn sm", "4K 超分");
    upB.onclick = async () => {
      if (!selTake || !selTake.path) { notify("需要本地文件", "warn"); return; }
      const r = await E().runUpscale({ path: selTake.path, mode: "4k" });
      if (r && r.ok) notify("超分完成", "ok"); else notify((r && r.error) || "超分插件不可用", "warn");
    };
    const openF = el("button", "dr-btn sm", "打开文件");
    openF.onclick = () => selTake && selTake.path && api().shellOpenPath && api().shellOpenPath(selTake.path);
    fl.append(vlmB, prbB, upB, openF);
    const passB = el("button", "dr-btn pri sm", "选定并通过");
    passB.onclick = () => { shot.status = "approved"; scheduleSaveProject(true); rerender(); notify(`${shot.code} 已通过`, "ok"); };
    foot.append(fl, passB);
    left.appendChild(foot);
    host.appendChild(left);

    // 右栏
    const right = el("div", "dr-pn dr-bdl");
    right.appendChild(el("div", "dr-ph", "质检与批注"));
    const rs = el("div", "dr-scroll");
    const s1 = el("div", "dr-sec");
    s1.appendChild(el("div", "dr-lbl", "VLM 评分"));
    const qa = selTake && selTake.qa;
    if (qa) {
      [["总分", qa.overall], ["角色一致", qa.identity], ["肢体手部", qa.hands], ["描述符合", qa.promptMatch], ["运镜", qa.camera], ["闪烁", qa.flicker]].forEach(([lbl, v]) => {
        const r = el("div");
        r.style.cssText = "display:grid;grid-template-columns:68px 1fr 34px;gap:6px;align-items:center;margin-bottom:4px;";
        const pg = el("div", "dr-prog"); const bar = document.createElement("i");
        bar.style.width = Math.round((v || 0) * 100) + "%";
        pg.appendChild(bar);
        r.append(el("span", "dr-mu", lbl), pg, el("span", "dr-mono", (v || 0).toFixed(2)));
        s1.appendChild(r);
      });
    } else s1.appendChild(el("div", "dr-mu", "尚未执行 VLM 质检"));
    rs.appendChild(s1);

    if (selTake && selTake.probe) {
      const sp = el("div", "dr-sec");
      sp.appendChild(el("div", "dr-lbl", "FFprobe 硬指标"));
      const pr = el("pre", "dr-mono dr-mu");
      pr.style.cssText = "margin:0;white-space:pre-wrap;font-size:11px;";
      pr.textContent = JSON.stringify(selTake.probe, null, 2).slice(0, 420);
      sp.appendChild(pr);
      rs.appendChild(sp);
    }

    const s2 = el("div", "dr-sec");
    s2.style.borderBottom = "0";
    s2.appendChild(el("div", "dr-lbl", "批注"));
    (shot.comments || []).forEach((cm) => {
      const c = el("div", "dr-card"); c.style.cssText = "padding:6px 8px;margin-bottom:6px;";
      c.append(el("b", "", cm.author), el("div", "dr-mu", cm.text));
      rs.appendChild(c);
    });
    const ci = el("input", "dr-input"); ci.style.width = "100%"; ci.placeholder = "输入批注并按回车…";
    ci.onkeydown = (e) => {
      if (e.key === "Enter" && ci.value.trim()) {
        if (!Array.isArray(shot.comments)) shot.comments = [];
        shot.comments.push({ id: C().uid("cm"), author: OWNER, text: ci.value.trim(), createdAt: new Date().toISOString() });
        ci.value = ""; scheduleSaveProject(true); rerender();
      }
    };
    s2.appendChild(ci);
    rs.appendChild(s2);
    right.appendChild(rs);
    host.appendChild(right);
  }

  /* ── 真实 DSH 会话助手侧栏 ─────────────────────────────────────────────── */
  function renderCopilotPanel() {
    const pn = el("aside", "dr-copilot");
    const ph = el("div", "dr-ph");
    ph.append(el("span", "", "AI 导演助手（DSH 会话）"), el("button", "dr-btn ghost sm", "✕"));
    ph.lastChild.onclick = () => { state.copilotOpen = false; rerender(); };
    pn.appendChild(ph);

    const st = typeof agentSessionState === "function" ? agentSessionState() : null;
    const info = el("div", "dr-sec dr-mu");
    info.textContent = st ? `绑定会话：${st.title || st.id}` : "发送消息即绑定/新建 MTNode 会话";
    pn.appendChild(info);

    const list = el("div", "dr-scroll dr-sec");
    list.style.border = "0";
    const msgs = (st && Array.isArray(st.messages) ? st.messages : []).slice(-10);
    if (!msgs.length) {
      list.appendChild(el("div", "dr-mu", "直接给 MTNode Agent 下达任务（如拆解分镜、检查一致性、操作当前画布）。"));
    } else {
      msgs.forEach((m) => {
        const txt = typeof m.content === "string" ? m.content : Array.isArray(m.content) ? m.content.map((x) => (x && x.text) || "").join("") : "";
        if (!txt.trim()) return;
        list.appendChild(el("div", "dr-msg" + (m.role === "user" ? " u" : ""), txt.slice(0, 600)));
      });
    }
    pn.appendChild(list);

    const foot = el("div", "dr-sec dr-bdt");
    foot.style.borderBottom = "0";
    const ta = el("textarea", "dr-textarea");
    ta.rows = 3;
    ta.placeholder = "向 MTNode DSH 会话发送导演指令…";
    ta.value = state.copilotDraft || "";
    ta.oninput = () => { state.copilotDraft = ta.value; };
    const send = el("button", "dr-btn pri sm", "发送到会话");
    send.style.cssText = "width:100%;margin-top:6px;";
    send.onclick = () => {
      const raw = String(ta.value || "").trim();
      if (!raw) return;
      if (typeof agentSessionSend !== "function") { notify("会话入口不可用", "err"); return; }
      const sc = curScene();
      const sh = (C().findShot(state.project, state.selectedShotId) || {}).shot;
      const ctxText = `[导演台上下文] 项目：${state.project ? state.project.name : "无"} · 场次：${sc ? sc.code : "无"} · 当前镜头：${sh ? sh.code : "无"}`;
      agentSessionSend(`${ctxText}\n\n${raw}`);
      state.copilotDraft = "";
      ta.value = "";
      notify("已发送到 MTNode 会话", "ok");
      rerender();
    };
    foot.append(ta, send);
    pn.appendChild(foot);
    return pn;
  }

  /* ── 动画连播 & 导出动作 ────────────────────────────────────────────────── */
  function stopAnimatic() {
    state.tlPlaying = false;
    if (state.tlTimer) { clearInterval(state.tlTimer); state.tlTimer = 0; }
  }

  function toggleAnimatic() {
    if (state.tlPlaying) { stopAnimatic(); rerender(); return; }
    const ep = curEpisode();
    const entries = C().buildTimelineEntries(ep).entries;
    if (!entries.length) return;
    state.tlPlaying = true;
    rerender();
    state.tlTimer = setInterval(() => {
      if (!state.tlPlaying) return;
      state.tlIndex = (state.tlIndex + 1) % entries.length;
      state.selectedShotId = entries[state.tlIndex].shotId;
      rerender();
    }, 2400);
  }

  async function exportMp4Now() {
    const ep = curEpisode();
    if (!ep) return;
    const pick = await api().directorPickDir({ title: "选择成片导出目录" });
    if (!pick || pick.canceled || !pick.path) return;
    const { entries } = C().buildTimelineEntries(ep);
    const outPath = pick.path.replace(/[\\/]+$/, "") + `/${state.project.name}_${ep.title}.mp4`.replace(/[\\/:*?"<>|]/g, "_");
    notify("正在使用 FFmpeg 渲染 MP4…", "ok");
    const extra = ep.timelineExtra || {};
    const r = await api().directorRenderTimeline({
      outputPath: outPath,
      clips: entries.map((e) => ({ code: e.code, path: e.path, durationSec: e.durationSec })),
      dialogueClips: entries.filter((e) => e.dialogue && e.dialogue.audioPath).map((e) => ({ path: e.dialogue.audioPath, startSec: e.startSec })),
      sfxClips: extra.sfxClips || [],
      bgmClips: extra.bgmClips || [],
      srtText: C().buildSrt(ep),
      options: Object.assign({ aspectRatio: state.tlAspect || state.project.look.aspectRatio, resolution: state.exportRes || "720p", fps: state.project.look.fps || 24 }, ep.audioMix || {}, ep.compliance || {}),
    });
    if (r && r.ok) { state.lastRenderedPath = r.path; rerender(); notify("成片已导出：" + r.path, "ok"); }
    else notify("导出失败：" + ((r && r.error) || "请确认本机已安装 ffmpeg"), "err");
  }

  async function exportNleBundleNow() {
    const ep = curEpisode();
    if (!ep) return;
    const pick = await api().directorPickDir({ title: "选择工程导出目录" });
    if (!pick || pick.canceled || !pick.path) return;
    const fmts = state.exportFormats || {};
    const files = {};
    if (fmts.fcpxml) files["timeline.fcpxml"] = C().buildFcpxml(state.project, ep);
    if (fmts.otio) files["timeline.otio"] = C().buildOtio(state.project, ep);
    if (fmts.edl) files["timeline.edl"] = C().buildEdl(state.project, ep);
    if (fmts.srt) files["subtitles.srt"] = C().buildSrt(ep);
    if (fmts.jianying) {
      const jy = C().buildJianyingDraft(state.project, ep);
      files["jianying_draft/draft_content.json"] = jy.draft_content;
      files["jianying_draft/draft_meta_info.json"] = jy.draft_meta_info;
    }
    const stems = [];
    if (fmts.stems) {
      C().buildTimelineEntries(ep).entries.forEach((e) => {
        if (e.path) stems.push({ path: e.path, name: `${e.code}_${e.path.split(/[\\/]/).pop()}` });
      });
    }
    const r = await api().directorExportNle({ exportDir: pick.path, files, stemPaths: stems, copyStems: !!fmts.stems });
    if (r && r.ok) notify(`已导出 ${r.written.length} 个工程文件`, "ok");
    else notify("导出失败：" + ((r && r.error) || ""), "err");
  }

  async function generateEpisodeBgm() {
    const ep = curEpisode();
    if (!ep) return;
    notify("正在调用 YuE2 生成背景配乐…", "ok");
    const r = await E().generateBgmAudio({ prompt: `${state.project.name} cinematic instrumental background music`, durationSec: 25, projectId: state.project.id });
    if (!r.ok) { notify(r.error, "warn"); return; }
    if (!ep.timelineExtra) ep.timelineExtra = { sfxClips: [], bgmClips: [] };
    ep.timelineExtra.bgmClips.push({ id: C().uid("bgm"), label: "YuE2 配乐", startSec: 0, durationSec: 25, path: r.path });
    scheduleSaveProject(true); rerender(); notify("配乐已加入 A3 轨", "ok");
  }

  async function importAudioClip(kind) {
    const ep = curEpisode();
    if (!ep) return;
    const pick = await api().directorPickFile({ title: "导入音频素材", filters: [{ name: "Audio", extensions: ["wav", "mp3", "m4a", "ogg", "flac"] }] });
    if (!pick || pick.canceled || !pick.path) return;
    const imp = await api().directorImportMedia({ projectId: state.project.id, srcPath: pick.path, category: kind });
    if (!imp || !imp.ok) { notify("导入失败", "err"); return; }
    if (!ep.timelineExtra) ep.timelineExtra = { sfxClips: [], bgmClips: [] };
    ep.timelineExtra[kind === "bgm" ? "bgmClips" : "sfxClips"].push({ id: C().uid(kind), label: imp.name, startSec: 0, durationSec: 6, path: imp.path });
    scheduleSaveProject(true); rerender(); notify("音频已加入时间线", "ok");
  }

  /* ── 主渲染 ─────────────────────────────────────────────────────────────── */
  function rerender() {
    const root = qid("directorPane");
    if (!root) return;
    if (!directorOwnerOk()) { root.innerHTML = ""; return; }
    root.innerHTML = "";

    // 顶栏（始终渲染）
    const top = el("div", "dr-top");
    const tL = el("div", "dr-top-left");
    tL.appendChild(el("span", "dr-admin-tag", "测试管理员"));
    if (state.projects.length || state.project) {
      const sel = el("select", "dr-select");
      state.projects.forEach((p) => {
        const o = el("option", "", p.name); o.value = p.id;
        if (state.project && p.id === state.project.id) o.selected = true;
        sel.appendChild(o);
      });
      sel.onchange = () => loadProjects(sel.value);
      tL.appendChild(sel);
    }
    const newB = el("button", "dr-btn sm", "＋ 新建");
    newB.onclick = () => openNewProjectModal();
    tL.appendChild(newB);
    if (state.project) {
      const look = state.project.look || {};
      const specB = el("button", "dr-btn ghost sm dr-mono", `${look.aspectRatio || "16:9"} · ${(look.resolution || "720p").toUpperCase()}`);
      specB.onclick = openProjectSettingsModal;
      tL.appendChild(specB);
    }
    top.appendChild(tL);

    const tabs = el("div", "dr-top-tabs");
    TABS.forEach(([id, lbl]) => {
      const b = el("button", "dr-tab" + (state.tab === id ? " on" : ""), lbl);
      b.onclick = () => {
        state.tab = id;
        if (id === "hub") { refreshBackends(); refreshMcp(); }
        rerender();
      };
      tabs.appendChild(b);
    });
    top.appendChild(tabs);

    const tR = el("div", "dr-top-right");
    const runPill = el("span", "dr-bd run", state.activeRunText || "");
    runPill.id = "drRunPill";
    runPill.hidden = !state.activeRunText;
    tR.appendChild(runPill);
    const harvB = el("button", "dr-btn sm", "从画布采集");
    harvB.onclick = openCanvasHarvestModal;
    const copB = el("button", "dr-btn sm" + (state.copilotOpen ? " on" : ""), "AI 助手");
    copB.onclick = () => { state.copilotOpen = !state.copilotOpen; rerender(); };
    tR.append(harvB, copB);
    top.appendChild(tR);
    root.appendChild(top);

    // 干净引导页（无假数据）
    if (state.loading) {
      root.appendChild(el("div", "dr-empty", "正在加载导演台项目…"));
      return;
    }
    if (!state.project) {
      const ob = el("div", "dr-onboard");
      const h = el("h2", "", "MTNode 导演台");
      h.style.cssText = "font-size:20px;font-weight:700;";
      const sub = el("div", "dr-mu", "统一整合剧本、资产、生图、生视频、配音、选片与画布工作流。请选择开始方式：");
      const grid = el("div", "dr-onboard-grid");
      const addCard = (title, desc, onClick) => {
        const c = el("button", "dr-ob-card");
        c.append(el("b", "", title), el("span", "dr-mu", desc));
        c.onclick = onClick;
        grid.appendChild(c);
      };
      addCard("＋ 新建空白 / 模板项目", "选择短剧、广告、MV 或空白骨架，不写入任何假数据。", () => openNewProjectModal("short_drama"));
      addCard("↙ 从当前画布创建", "直接扫描当前 MTNode 画布里已有的图像/视频/音频节点。", openCanvasHarvestModal);
      addCard("▤ 查看后端与画布中控", "先检查本地/云端生图、视频、配音、YuE2 与 FFmpeg 状态。", async () => {
        await ensureProjectExists();
        state.tab = "hub";
        rerender();
      });
      ob.append(h, sub, grid);
      root.appendChild(ob);
      return;
    }

    ensureSelection();
    const shell = el("div", "dr-shell");
    const stage = el("div", "dr-stage");
    const ctx = {
      state,
      project: state.project,
      episode: curEpisode(),
      scene: curScene(),
      saveProject: () => scheduleSaveProject(),
      rerender,
      notify,
      toggleAnimatic,
      exportMp4Now,
      exportNleBundleNow,
      generateEpisodeBgm,
      importAudioClip,
      openCanvasHarvestModal,
      refreshBackends,
      refreshMcp,
    };

    if (state.tab === "script_board") renderScriptBoard(stage);
    else if (state.tab === "assets") renderAssetsView(stage);
    else if (state.tab === "review") renderReviewView(stage);
    else if (state.tab === "delivery") ST().renderDeliveryView(stage, ctx);
    else if (state.tab === "hub") ST().renderHubView(stage, ctx);

    shell.appendChild(stage);
    if (state.copilotOpen) shell.appendChild(renderCopilotPanel());
    root.appendChild(shell);
  }

  function enter() {
    if (!directorSyncEntry()) return;
    startProgressSub();
    if (!state.entered) {
      state.entered = true;
      loadProjects();
    } else {
      rerender();
    }
  }

  window.addEventListener("keydown", (e) => {
    if (!directorOwnerOk()) return;
    if (e.key === "Escape" && state.modalEl) closeModal();
  });

  function bindAuth() {
    directorSyncEntry();
    try {
      if (window.MTNodeAuth && typeof window.MTNodeAuth.onChange === "function") {
        window.MTNodeAuth.onChange(() => directorSyncEntry());
      }
    } catch (_) {}
    setTimeout(directorSyncEntry, 800);
    setTimeout(directorSyncEntry, 2500);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bindAuth);
  else bindAuth();

  window.MTDirector = {
    OWNER,
    isAllowed: directorOwnerOk,
    syncEntry: directorSyncEntry,
    enter,
    rerender,
  };
  window.directorSyncEntry = directorSyncEntry;
})();
