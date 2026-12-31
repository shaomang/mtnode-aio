"use strict";
/* ============================================================================
 * renderer/app-director-studio.js — 导演台 v3 作品首页 Dashboard & 画布中控
 *   · 作品首页（12 列可拖拽缩放吸附网格 Dashboard：本地封面/模块显隐/自由增删改查/文件同步/打开目录/安全删除）
 *   · 全局文档（全高编辑模式，支持自定义分类与自动注入提示词）
 *   · 素材库（汇总全作品全局/章节素材与生成产物 + 占位待补图 + AI 生图 + MTNode 素材库双向同步）
 *   · 作品设置（基础规格、工作目录、文件系统投影状态、打开目录、安全删除）
 *   · 画布与中控（画布双向同步 + 后端健康表 + MCP mtnode_director 状态与审计）
 * ========================================================================== */
(function () {
  const C = () => window.MTDirectorCore;
  const E = () => window.MTDirectorEngine;
  const api = () => window.api || {};

  function el(tag, cls, txt) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (txt != null) n.textContent = txt;
    return n;
  }

  function bindFileDrag(node, pathOrGetter, extra) {
    const eng = E();
    if (!node || !eng || typeof eng.bindNativeFileDrag !== "function") return node;
    return eng.bindNativeFileDrag(node, pathOrGetter, Object.assign({ source: "studio" }, extra || {}));
  }

  function bindDropZone(node, opts) {
    const eng = E();
    if (!node || !eng || typeof eng.bindExternalFileDropZone !== "function") return node;
    return eng.bindExternalFileDropZone(node, opts);
  }

  function autoFitTextarea(ta, maxH) {
    if (!ta) return;
    const cap = Number(maxH) > 0 ? Number(maxH) : 220;
    ta.style.height = "auto";
    const sh = ta.scrollHeight || 0;
    if (sh > 0) {
      const next = Math.min(cap, Math.max(40, sh));
      ta.style.height = `${next}px`;
      ta.style.overflowY = sh > cap ? "auto" : "hidden";
    }
  }

  function createAutoTextarea(cls, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const ta = document.createElement("textarea");
    ta.className = cls || "dr-textarea sm dr-auto-ta";
    ta.rows = Number(o.rows) > 0 ? Number(o.rows) : 2;
    if (o.placeholder) ta.placeholder = o.placeholder;
    if (o.value !== undefined) ta.value = String(o.value == null ? "" : o.value);
    const fit = () => autoFitTextarea(ta, o.maxHeight);
    ta.addEventListener("input", fit);
    requestAnimationFrame(fit);
    return ta;
  }

  function encodeThumbPathSegs(p) {
    return String(p || "")
      .replace(/\\/g, "/")
      .split("/")
      .filter((s) => s !== "")
      .map((s) => encodeURIComponent(s))
      .join("/");
  }

  function thumbUrlOf(p, edge) {
    if (!p) return "";
    const s = String(p).trim();
    if (!s) return "";
    if (/^(?:mtnode-thumb:|data:|blob:|https?:|file:)/i.test(s)) return s;
    const e = Number(edge) > 0 ? Math.round(Number(edge)) : 400;
    if (/\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(s)) {
      if (typeof mediaPosterUrl === "function") return mediaPosterUrl(s, "", e);
      return "mtnode-thumb://video/" + encodeThumbPathSegs(s) + "?e=" + e;
    }
    if (typeof thumbUrlWithBust === "function") return thumbUrlWithBust(s, null, e);
    return "mtnode-thumb://img/" + encodeThumbPathSegs(s) + "?e=" + e;
  }

  const imagePromptCache = new Map();
  const selectedRefByAsset = new Map();
  const editingRefPromptIds = new Set();
  const assetImageGenJobs = new Map();

  const DIR_IMG_SIZE_LABELS = {
    auto: "auto（模型自动）",
    "1280x1280": "1280×1280（1:1 方图）",
    "2048x2048": "2048×2048（1:1 高清）",
    "1280x720": "1280×720（16:9 横屏）",
    "720x1280": "720×1280（9:16 竖屏）",
    "1280x848": "1280×848（3:2 横图）",
    "848x1280": "848×1280（2:3 竖图）",
    "1280x960": "1280×960（4:3 横图）",
    "960x1280": "960×1280（3:4 人物竖构图）",
    "1280x1024": "1280×1024（5:4 横图）",
    "1024x1280": "1024×1280（4:5 竖图）",
    "1280x544": "1280×544（21:9 电影宽屏）",
    "2048x1360": "2048×1360（3:2 高清）",
    "1360x2048": "1360×2048（2:3 高清）",
    "2048x1536": "2048×1536（4:3 高清）",
    "1536x2048": "1536×2048（3:4 高清）",
    "2048x1632": "2048×1632（5:4 高清）",
    "1632x2048": "1632×2048（4:5 高清）",
  };

  function getAssetImageSizeOptions() {
    const raw = (window.MTCanvasDoc && Array.isArray(window.MTCanvasDoc.IMAGE_SIZES) && window.MTCanvasDoc.IMAGE_SIZES.length)
      ? window.MTCanvasDoc.IMAGE_SIZES
      : Object.keys(DIR_IMG_SIZE_LABELS);
    return raw.map((sz) => ({ value: sz, label: DIR_IMG_SIZE_LABELS[sz] || sz }));
  }

  function runAssetImageGenBatch({ ast, modelEntry, prompt, negative, refs, size, count, useCloud, imgQuality, imgBackground, steps, cfg, seed, targetRefId, ctx }) {
    const { project, saveProject, rerender, notify } = ctx;
    const total = Math.max(1, Math.min(6, Math.round(Number(count) || 1)));
    const job = {
      assetId: ast.id,
      total,
      done: 0,
      succeeded: 0,
      failed: 0,
      engineLabel: modelEntry.label || modelEntry.model || "AI 生图",
      canceled: false,
      errors: [],
      runKey: "",
    };
    assetImageGenJobs.set(ast.id, job);
    if (E() && typeof E().beginDirectorRun === "function") {
      job.runKey = E().beginDirectorRun({
        title: ast.name || "素材生图",
        kindLabel: "AI 生图",
        sub: "导演台素材",
        stateText: `准备生成 0/${total} 张…`,
        pct: 5,
        modelName: job.engineLabel,
        stop: () => {
          job.canceled = true;
          notify("已停止后续生图任务", "warn");
          rerender();
        },
      });
    }
    try {
      localStorage.setItem("mtnode_dir_img_engine", String(modelEntry.id || ""));
      localStorage.setItem("mtnode_dir_img_count", String(total));
      localStorage.setItem("mtnode_dir_img_size", String(size || "auto"));
    } catch (_) {}
    if (project && project.look) {
      project.look.defaultImageEngineId = String(modelEntry.id || "");
    }
    if (!Array.isArray(ast.imageCandidates)) ast.imageCandidates = [];
    rerender();

    const runOne = async (idx) => {
      if (job.canceled) return;
      const usedSeed = seed >= 0 ? seed + idx : -1;
      try {
        const r = await E().generateImage({
          project,
          modelEntry,
          prompt,
          negative,
          refs,
          seed: usedSeed,
          useCloud: !!useCloud,
          prefix: ast.handle || ast.name || "asset",
          size,
          imgQuality,
          imgBackground,
          steps,
          cfg,
          onProgress: (msg, pct) => {
            if (job.runKey && E() && typeof E().updateDirectorRun === "function") {
              E().updateDirectorRun(job.runKey, {
                stateText: `${msg || "生成中…"} (${job.done}/${total})`,
                pct: Math.min(95, Math.round(((job.done + (Number(pct) || 30) / 100) / total) * 100)),
              });
            }
          },
        });
        job.done += 1;
        if (r && r.ok && r.path) {
          job.succeeded += 1;
          ast.imageCandidates.push({
            id: C().uid("icand"),
            path: r.path,
            prompt: String(prompt || ""),
            negativePrompt: String(negative || ""),
            model: r.model || job.engineLabel,
            engineId: modelEntry.id || "",
            size: r.size || size || "auto",
            seed: Number.isFinite(Number(r.seed)) ? Number(r.seed) : usedSeed,
            createdAt: C().nowIso(),
            targetRefId: String(targetRefId || ""),
          });
          saveProject();
          rerender();
        } else {
          job.failed += 1;
          job.errors.push((r && r.error) || "生图失败");
          rerender();
        }
      } catch (e) {
        job.done += 1;
        job.failed += 1;
        job.errors.push((e && e.message) || String(e || "生图异常"));
        rerender();
      }
      if (job.runKey && E() && typeof E().updateDirectorRun === "function") {
        E().updateDirectorRun(job.runKey, {
          stateText: `已完成 ${job.done}/${total}（成功 ${job.succeeded}）`,
          pct: Math.min(99, Math.round((job.done / total) * 100)),
        });
      }
    };

    (async () => {
      const concurrency = modelEntry.local ? 1 : Math.min(3, total);
      let nextIdx = 0;
      const workers = [];
      for (let w = 0; w < concurrency; w++) {
        workers.push((async () => {
          while (!job.canceled) {
            const cur = nextIdx++;
            if (cur >= total) break;
            await runOne(cur);
          }
        })());
      }
      await Promise.all(workers);
      if (job.runKey && E() && typeof E().endDirectorRun === "function") {
        E().endDirectorRun(job.runKey, { aborted: job.canceled });
      }
      assetImageGenJobs.delete(ast.id);
      if (job.succeeded > 0 && job.failed === 0) {
        notify(`已生成 ${job.succeeded} 张候选图，请在下方选择登记或删除`, "ok");
      } else if (job.succeeded > 0 && job.failed > 0) {
        notify(`生成完成：成功 ${job.succeeded} 张，失败 ${job.failed} 张（${job.errors[0] || ""}）`, "warn");
      } else if (!job.canceled) {
        notify(`生图失败：${job.errors[0] || "请检查模型/服务商配置"}`, "err");
      }
      rerender();
    })();
  }

  function openAssetImageGenModal({ ast, selRef, ctx }) {
    const { project, notify, openModal, closeModal } = ctx;
    if (!E() || typeof E().listAllImageEngines !== "function") {
      notify("导演台生图引擎未就绪", "err");
      return;
    }
    const targets = Array.isArray(ast.promptTargets) ? ast.promptTargets : [];
    const activeTarget = targets.find((t) => t.targetId === ast.activePromptTargetId) || targets[0] || null;
    const refPromptInfo = resolveAssetPromptInfo(ast, selRef, { includeBaseSpec: false });
    const defaultPrompt = String(
      (refPromptInfo && refPromptInfo.prompt)
      || (activeTarget && activeTarget.prompt)
      || ast.appearancePrompt
      || (C() && C().specToPlainText(ast.spec))
      || ast.name
      || "",
    ).trim();
    const defaultNeg = String(
      (refPromptInfo && refPromptInfo.negativePrompt)
      || (activeTarget && activeTarget.negativePrompt)
      || (project && project.look && project.look.negativePrompt)
      || "",
    ).trim();

    let savedEngine = "";
    let savedCount = 2;
    let savedSize = "auto";
    try {
      savedEngine = localStorage.getItem("mtnode_dir_img_engine") || (project && project.look && project.look.defaultImageEngineId) || "";
      const sc = Number(localStorage.getItem("mtnode_dir_img_count"));
      if (Number.isFinite(sc) && sc >= 1 && sc <= 6) savedCount = Math.round(sc);
      const ss = localStorage.getItem("mtnode_dir_img_size");
      if (ss) savedSize = ss;
    } catch (_) {}

    let engines = [];
    let selectedEngine = null;
    let chosenCount = savedCount;
    const chosenRefPaths = new Set();

    const bd = el("div", "dr-col");
    bd.style.gap = "10px";

    if (selRef && !selRef.path) {
      const phTip = el("div", "dr-img-gen-ph-tip", `当前选中占位子图「${selRef.label || "未命名"}」：生成后在候选图上点击「登记」可直接填入该槽位。`);
      bd.appendChild(phTip);
    }

    const kv = el("div", "dr-kv");
    kv.style.gridTemplateColumns = "92px minmax(0,1fr)";

    kv.appendChild(el("span", "dr-mu", "引擎 / 模型"));
    const engWrap = el("div", "dr-col");
    engWrap.style.gap = "4px";
    const engSel = el("select", "dr-select sm");
    engSel.appendChild(el("option", "", "正在检测可用图像引擎…"));
    engSel.disabled = true;
    const cloudChkRow = el("label", "dr-row dr-mu");
    cloudChkRow.style.cssText = "gap:6px;font-size:11.5px;display:none;cursor:pointer;";
    const cloudChk = document.createElement("input");
    cloudChk.type = "checkbox";
    cloudChkRow.append(cloudChk, el("span", "", "本地引擎未就绪时走云端算力"));
    engWrap.append(engSel, cloudChkRow);
    kv.appendChild(engWrap);

    kv.appendChild(el("span", "dr-mu", "生成张数"));
    const cntRow = el("div", "dr-row");
    cntRow.style.cssText = "gap:6px;align-items:center;flex-wrap:wrap;";
    const cntPills = [];
    const cntInp = el("input", "dr-input sm");
    cntInp.type = "number";
    cntInp.min = "1";
    cntInp.max = "6";
    cntInp.step = "1";
    cntInp.value = String(chosenCount);
    cntInp.style.width = "64px";
    const syncCountUi = (val) => {
      chosenCount = Math.max(1, Math.min(6, Math.round(Number(val) || 1)));
      cntInp.value = String(chosenCount);
      cntPills.forEach((b) => b.classList.toggle("on", Number(b.dataset.cnt) === chosenCount));
      updateSummary();
    };
    [1, 2, 3, 4, 6].forEach((n) => {
      const b = el("button", "dr-btn xs" + (n === chosenCount ? " on" : ""), `${n} 张`);
      b.type = "button";
      b.dataset.cnt = String(n);
      b.onclick = () => syncCountUi(n);
      cntPills.push(b);
      cntRow.appendChild(b);
    });
    cntInp.oninput = () => syncCountUi(cntInp.value);
    cntInp.onchange = () => syncCountUi(cntInp.value);
    cntRow.appendChild(cntInp);
    kv.appendChild(cntRow);

    kv.appendChild(el("span", "dr-mu", "画幅 / 尺寸"));
    const sizeSel = el("select", "dr-select sm");
    getAssetImageSizeOptions().forEach((opt) => {
      const o = el("option", "", opt.label);
      o.value = opt.value;
      if (opt.value === savedSize) o.selected = true;
      sizeSel.appendChild(o);
    });
    kv.appendChild(sizeSel);
    bd.appendChild(kv);

    // 云端扩展参数行
    const cloudExt = el("div", "dr-kv");
    cloudExt.style.gridTemplateColumns = "92px minmax(0,1fr) 72px minmax(0,1fr)";
    cloudExt.appendChild(el("span", "dr-mu", "图像质量"));
    const qualSel = el("select", "dr-select sm");
    [["", "默认"], ["auto", "auto"], ["low", "low"], ["medium", "medium"], ["high", "high"]].forEach(([v, l]) => {
      const o = el("option", "", l); o.value = v; qualSel.appendChild(o);
    });
    cloudExt.appendChild(qualSel);
    cloudExt.appendChild(el("span", "dr-mu", "背景"));
    const bgSel = el("select", "dr-select sm");
    [["", "默认"], ["auto", "auto"], ["opaque", "opaque"], ["transparent", "transparent"]].forEach(([v, l]) => {
      const o = el("option", "", l); o.value = v; bgSel.appendChild(o);
    });
    cloudExt.appendChild(bgSel);
    bd.appendChild(cloudExt);

    // 本地扩展参数行
    const localExt = el("div", "dr-kv");
    localExt.style.cssText = "grid-template-columns:92px minmax(0,1fr) 56px minmax(0,1fr) 72px minmax(0,1fr);display:none;";
    localExt.appendChild(el("span", "dr-mu", "步数 Steps"));
    const stepsInp = el("input", "dr-input sm");
    stepsInp.type = "number"; stepsInp.min = "1"; stepsInp.max = "60"; stepsInp.placeholder = "默认";
    localExt.appendChild(stepsInp);
    localExt.appendChild(el("span", "dr-mu", "CFG"));
    const cfgInp = el("input", "dr-input sm");
    cfgInp.type = "number"; cfgInp.min = "0"; cfgInp.max = "20"; cfgInp.step = "0.5"; cfgInp.placeholder = "默认";
    localExt.appendChild(cfgInp);
    localExt.appendChild(el("span", "dr-mu", "种子 Seed"));
    const seedInp = el("input", "dr-input sm");
    seedInp.type = "number"; seedInp.value = "-1"; seedInp.title = "-1 为随机种子；多张时会依次 +1";
    localExt.appendChild(seedInp);
    bd.appendChild(localExt);

    // 可选参考图勾选（图生图）
    const existingRefs = (Array.isArray(ast.refGallery) ? ast.refGallery : []).filter((g) => g && g.path);
    if (existingRefs.length > 0) {
      const refSec = el("div", "dr-col");
      refSec.style.gap = "4px";
      refSec.appendChild(el("span", "dr-mu", `参考图（可选图生图，最多 4 张；默认不勾选，避免干扰新构图）`));
      const refStrip = el("div", "dr-img-gen-refs");
      existingRefs.forEach((rf) => {
        const card = el("label", "dr-img-gen-ref-item");
        const chk = document.createElement("input");
        chk.type = "checkbox";
        chk.onchange = () => {
          if (chk.checked) {
            if (chosenRefPaths.size >= 4) {
              chk.checked = false;
              notify("最多勾选 4 张参考图", "warn");
              return;
            }
            chosenRefPaths.add(rf.path);
          } else {
            chosenRefPaths.delete(rf.path);
          }
          card.classList.toggle("on", chk.checked);
          updateSummary();
        };
        const thumb = createThumbImg(rf.path, { edge: 120, fallbackText: "图" });
        const nm = el("span", "dr-ellip", rf.label || imageBaseNameOf(rf.path));
        card.append(chk, thumb, nm);
        refStrip.appendChild(card);
      });
      refSec.appendChild(refStrip);
      bd.appendChild(refSec);
    }

    // 提示词 & 反向提示词
    const pSec = el("div", "dr-col");
    pSec.style.gap = "4px";
    pSec.appendChild(el("span", "dr-lbl", "提示词（生成前可预览/微调）"));
    const pTa = createAutoTextarea("dr-textarea sm dr-auto-ta", { rows: 4, maxHeight: 220, value: defaultPrompt, placeholder: "输入画面描述提示词…" });
    pSec.appendChild(pTa);
    pSec.appendChild(el("span", "dr-mu", "反向提示词（可选）"));
    const nTa = createAutoTextarea("dr-textarea sm dr-auto-ta", { rows: 2, maxHeight: 120, value: defaultNeg, placeholder: "不想出现的元素，如：水印、模糊、多余手指…" });
    pSec.appendChild(nTa);
    bd.appendChild(pSec);

    const summaryEl = el("div", "dr-img-gen-summary", "正在加载图像引擎…");
    bd.appendChild(summaryEl);

    let confirmBtnRef = null;
    const getConfirmBtn = () => {
      if (confirmBtnRef && confirmBtnRef.isConnected) return confirmBtnRef;
      const modalBox = bd.closest(".dr-modal");
      confirmBtnRef = (modalBox && modalBox.querySelector(".dr-img-gen-confirm-btn")) || null;
      return confirmBtnRef;
    };
    const syncEngineExt = () => {
      const m = selectedEngine;
      const isLocal = !!(m && m.local);
      cloudExt.style.display = isLocal ? "none" : "grid";
      localExt.style.display = isLocal ? "grid" : "none";
      const showCloudToggle = isLocal && !!(m && m.cloudModelId);
      cloudChkRow.style.display = showCloudToggle ? "flex" : "none";
      if (showCloudToggle && !m.healthy) cloudChk.checked = true;
    };

    const updateSummary = () => {
      const m = selectedEngine;
      const engLabel = m ? m.label : "无可用引擎";
      const refCnt = chosenRefPaths.size;
      const hasPrompt = !!pTa.value.trim();
      const readyNote = m && !m.healthy && !(m.local && cloudChk.checked && m.cloudModelId)
        ? " · ⚠ 当前引擎未就绪"
        : "";
      summaryEl.textContent = `即将调用：${engLabel} · 尺寸 ${sizeSel.value || "auto"} · 生成 ${chosenCount} 张 · 参考图 ${refCnt} 张${readyNote}（点击确认后开始运行/计费）`;
      summaryEl.classList.toggle("is-warn", !!(m && !m.healthy && !(m.local && cloudChk.checked && m.cloudModelId)));
      const cb = getConfirmBtn();
      if (cb) {
        cb.textContent = `确认生成 ${chosenCount} 张`;
        cb.disabled = !m || !hasPrompt;
      }
    };

    sizeSel.onchange = updateSummary;
    cloudChk.onchange = updateSummary;
    pTa.addEventListener("input", updateSummary);
    engSel.onchange = () => {
      selectedEngine = engines.find((x) => x.id === engSel.value) || null;
      syncEngineExt();
      updateSummary();
    };

    openModal("图像生成 · 参数预览", bd, [
      { label: "取消", onClick: closeModal },
      {
        label: `确认生成 ${chosenCount} 张`,
        primary: true,
        className: "dr-img-gen-confirm-btn",
        onClick: () => {
          if (!selectedEngine) { notify("请先选择可用的生图引擎", "err"); return; }
          const finalPrompt = pTa.value.trim();
          if (!finalPrompt) { notify("提示词不能为空", "err"); return; }
          const chosenEntry = selectedEngine;
          const useCloud = !!(chosenEntry.local && chosenEntry.cloudModelId && cloudChk.checked);
          const stepsVal = stepsInp.value.trim() ? Number(stepsInp.value) : undefined;
          const cfgVal = cfgInp.value.trim() ? Number(cfgInp.value) : undefined;
          const seedVal = Number.isFinite(Number(seedInp.value)) ? Math.floor(Number(seedInp.value)) : -1;
          closeModal();
          runAssetImageGenBatch({
            ast,
            modelEntry: chosenEntry,
            prompt: finalPrompt,
            negative: nTa.value.trim(),
            refs: Array.from(chosenRefPaths),
            size: sizeSel.value || "auto",
            count: chosenCount,
            useCloud,
            imgQuality: qualSel.value || "",
            imgBackground: bgSel.value || "",
            steps: stepsVal,
            cfg: cfgVal,
            seed: seedVal,
            targetRefId: selRef && !selRef.path ? selRef.id : "",
            ctx,
          });
        },
      },
    ], { wide: true });

    // 同步绑定本弹窗的主确认按钮以动态更新文案与禁用态
    updateSummary();

    E().listAllImageEngines().then((list) => {
      engines = Array.isArray(list) ? list : [];
      engSel.innerHTML = "";
      if (!engines.length) {
        engSel.appendChild(el("option", "", "无可用图像引擎（请在设置中添加图像服务商）"));
        engSel.disabled = true;
        selectedEngine = null;
        syncEngineExt();
        updateSummary();
        return;
      }
      const cloudGroup = document.createElement("optgroup");
      cloudGroup.label = "云端 / MCP 图像模型";
      const localGroup = document.createElement("optgroup");
      localGroup.label = "本地图像模型（ComfyUI / 云算力）";
      engines.forEach((m) => {
        const o = el("option", "", `${m.label}（${m.stateText || (m.healthy ? "就绪" : "未就绪")}）`);
        o.value = m.id;
        if (m.local) localGroup.appendChild(o);
        else cloudGroup.appendChild(o);
      });
      if (cloudGroup.children.length) engSel.appendChild(cloudGroup);
      if (localGroup.children.length) engSel.appendChild(localGroup);
      engSel.disabled = false;
      selectedEngine = engines.find((m) => m.id === savedEngine)
        || engines.find((m) => m.healthy)
        || engines[0];
      engSel.value = selectedEngine.id;
      syncEngineExt();
      updateSummary();
    }).catch((e) => {
      engSel.innerHTML = "";
      engSel.appendChild(el("option", "", "引擎检测失败：" + ((e && e.message) || "")));
      engSel.disabled = true;
      updateSummary();
    });
  }

  function renderAssetImageCandidateStrip({ ast, project, saveProject, rerender, notify }) {
    const cands = Array.isArray(ast.imageCandidates) ? ast.imageCandidates : [];
    const job = assetImageGenJobs.get(ast.id) || null;
    if (!cands.length && !job) return null;
    const strip = el("div", "dr-img-cand-strip");
    const hd = el("div", "dr-img-cand-hd");
    const lt = el("div", "dr-row-nw");
    lt.style.gap = "6px";
    lt.appendChild(el("span", "dr-lbl", `AI 候选预览 (${cands.length})`));
    if (job) {
      lt.appendChild(el("span", "dr-chip run", `生成中 ${job.done}/${job.total}…`));
    }
    hd.appendChild(lt);
    const rt = el("div", "dr-row-nw");
    rt.style.gap = "4px";
    if (job) {
      const stopB = el("button", "dr-btn xs bad", "停止");
      stopB.type = "button";
      stopB.onclick = () => { job.canceled = true; notify("已请求停止后续生图", "warn"); rerender(); };
      rt.appendChild(stopB);
    } else if (cands.length) {
      const clrB = el("button", "dr-btn xs bad", "清空候选");
      clrB.type = "button";
      clrB.onclick = () => {
        ast.imageCandidates = [];
        saveProject();
        rerender();
      };
      rt.appendChild(clrB);
    }
    hd.appendChild(rt);
    strip.appendChild(hd);

    const grid = el("div", "dr-img-cand-grid");
    const astKey = ast.id || ast.handle || ast.name || "";
    const registerCandidate = (cand, forcePrimary) => {
      if (!Array.isArray(ast.refGallery)) ast.refGallery = [];
      const curSelRefId = selectedRefByAsset.get(astKey) || "";
      const targetSlot = (!forcePrimary && curSelRefId
        ? ast.refGallery.find((g) => g && g.id === curSelRefId && !g.path)
        : null)
        || (!forcePrimary && cand.targetRefId
          ? ast.refGallery.find((g) => g && g.id === cand.targetRefId && !g.path)
          : null);
      if (targetSlot) {
        targetSlot.path = cand.path;
        targetSlot.placeholder = false;
        if (cand.prompt) targetSlot.prompt = cand.prompt;
        if (cand.negativePrompt) targetSlot.negativePrompt = cand.negativePrompt;
        if (cand.model) targetSlot.model = cand.model;
        if (forcePrimary) {
          ast.refGallery.forEach((g) => { g.isPrimary = false; });
          targetSlot.isPrimary = true;
        }
        selectedRefByAsset.set(astKey, targetSlot.id);
      } else {
        const makePrimary = !!forcePrimary || !C().assetThumbPathOf(ast);
        if (makePrimary) ast.refGallery.forEach((g) => { g.isPrimary = false; });
        const newRef = {
          id: C().uid("rg"),
          label: "AI 生成图",
          role: "concept",
          path: cand.path,
          isPrimary: makePrimary,
          prompt: cand.prompt || "",
          negativePrompt: cand.negativePrompt || "",
          model: cand.model || "",
        };
        ast.refGallery.push(newRef);
        selectedRefByAsset.set(astKey, newRef.id);
      }
      ast.placeholder = false;
      C().syncAssetRefFields(ast);
      ast.imageCandidates = (ast.imageCandidates || []).filter((x) => x && x.id !== cand.id);
      saveProject();
      rerender();
      notify(targetSlot ? `已填入占位槽位「${targetSlot.label}」` : (forcePrimary ? "已登记并设为主图" : "已登记到参考图画廊"), "ok");
    };

    cands.forEach((cand) => {
      const card = el("div", "dr-img-cand-card");
      if (cand.path) bindFileDrag(card, cand.path, { workId: project && project.id, source: "img-cand" });
      const th = el("div", "dr-img-cand-thumb");
      th.dataset.drPeekTrigger = "1";
      attachImageHoverName(th, `${cand.model || "AI"} · ${imageBaseNameOf(cand.path)}`);
      th.appendChild(createThumbImg(cand.path, { edge: 240, container: th, fallbackText: "AI" }));
      th.onclick = () => {
        const validCands = (ast.imageCandidates || []).filter((x) => x && x.path);
        const startIdx = Math.max(0, validCands.findIndex((x) => x.id === cand.id));
        openDirectorPreview({
          project,
          notify,
          index: startIdx,
          items: validCands.map((cd) => ({
            id: cd.id,
            path: cd.path,
            name: `${cd.model || "AI"} · ${imageBaseNameOf(cd.path)}`,
            mediaType: "image",
            isPrimary: false,
            primaryLabel: "登记并设为主图",
            promptInfo: {
              prompt: cd.prompt || "",
              negativePrompt: cd.negativePrompt || "",
              model: cd.model || "",
              brand: resolveImageBrandLabel(cd.model || ""),
              source: "AI 候选生成图",
            },
            onSetPrimary: () => {
              registerCandidate(cd, true);
              return true;
            },
            extraActions: [{
              label: "登记到画廊",
              onClick: () => { registerCandidate(cd, false); },
            }],
            onDelete: () => {
              const live = findLiveAssetById(ast.id, ast);
              live.imageCandidates = (live.imageCandidates || []).filter((x) => x && x.id !== cd.id);
              if (ast !== live) ast.imageCandidates = live.imageCandidates;
              saveProject();
              rerender();
              notify("已删除候选图", "ok");
              return true;
            },
            deleteLabel: "删除候选",
          })),
        });
      };
      const acts = el("div", "dr-img-cand-acts");
      const regB = el("button", "dr-btn xs pri", "登记");
      regB.type = "button";
      regB.title = "登记到参考图画廊（若当前选中空占位子图则直接填入）";
      regB.onclick = () => registerCandidate(cand, false);
      const priB = el("button", "dr-btn xs", "主图");
      priB.type = "button";
      priB.title = "登记并设为主图";
      priB.onclick = () => registerCandidate(cand, true);
      const rmB = el("button", "dr-btn xs bad", "✕");
      rmB.type = "button";
      rmB.title = "删除该候选图";
      rmB.onclick = () => {
        ast.imageCandidates = (ast.imageCandidates || []).filter((x) => x && x.id !== cand.id);
        saveProject();
        rerender();
      };
      acts.append(regB, priB, rmB);
      card.append(th, acts);
      grid.appendChild(card);
    });

    if (job) {
      const pendingSlots = Math.max(0, job.total - job.done);
      for (let i = 0; i < pendingSlots; i++) {
        const ph = el("div", "dr-img-cand-card is-loading");
        ph.appendChild(el("div", "dr-img-cand-loading", "生成中…"));
        grid.appendChild(ph);
      }
    }

    strip.appendChild(grid);
    return strip;
  }

  function imageBaseNameOf(p) {
    const s = String(p || "").trim();
    if (!s) return "";
    const parts = s.replace(/\\/g, "/").split("/");
    const base = parts[parts.length - 1] || s;
    return base.replace(/[?#].*$/, "");
  }

  function attachImageHoverName(containerEl, name) {
    if (!containerEl) return;
    const clean = String(name || "").trim();
    if (!clean) return;
    containerEl.dataset.imgName = clean;
    if (!containerEl.title) containerEl.title = clean;
  }

  function resolveImageBrandLabel(rawModel) {
    const raw = String(rawModel || "").trim();
    if (!raw) return "";
    const catalog = (C() && Array.isArray(C().IMAGE_PROMPT_TARGETS)) ? C().IMAGE_PROMPT_TARGETS : [];
    const cid = (C() && typeof C().canonicalBrandId === "function") ? C().canonicalBrandId(raw, "image") : "";
    if (cid) {
      const hit = catalog.find((b) => b.id === cid);
      if (hit && hit.label) return String(hit.label);
    }
    const low = raw.toLowerCase();
    if (/midjourney|\bmj\b/.test(low)) return "Midjourney";
    if (/gpt|openai|dalle/.test(low)) return "OpenAI（GPT Image）";
    if (/gemini|imagen|google|nano.?banana/.test(low)) return "Google（Gemini / Imagen）";
    if (/flux|klein/.test(low)) return "FLUX";
    if (/qwen|通义/.test(low)) return "通义千问（Qwen-Image）";
    if (/jimeng|seedream|即梦/.test(low)) return "即梦生图";
    if (/sdxl|\bsd\b|comfyui|stable.?diffusion|pony|illustrious|checkpoint/.test(low)) return "Stable Diffusion / ComfyUI";
    return raw;
  }

  function resolveAssetPromptInfo(asset, refItem, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const includeBaseSpec = o.includeBaseSpec !== false;
    if (refItem && String(refItem.prompt || "").trim()) {
      const model = String(refItem.model || "").trim();
      return {
        prompt: String(refItem.prompt).trim(),
        negativePrompt: String(refItem.negativePrompt || "").trim(),
        model,
        brand: resolveImageBrandLabel(model),
        params: C().formatBrandParamsText(refItem.params, model),
        source: "参考图提示词",
      };
    }
    if (asset && Array.isArray(asset.promptTargets) && asset.promptTargets.length) {
      const act = asset.promptTargets.find((t) => t && t.targetId === asset.activePromptTargetId && String(t.prompt || "").trim())
        || asset.promptTargets.find((t) => t && String(t.prompt || "").trim());
      if (act) {
        const model = String(act.label || act.targetId || "").trim();
        return {
          prompt: String(act.prompt).trim(),
          negativePrompt: String(act.negativePrompt || "").trim(),
          model,
          brand: resolveImageBrandLabel(model),
          params: C().formatBrandParamsText(act.params, act.targetId || model),
          source: "资产模型提示词",
        };
      }
    }
    if (includeBaseSpec) {
      const baseTxt = String((asset && (asset.appearancePrompt || (C() && C().specToPlainText(asset.spec)))) || "").trim();
      if (baseTxt) {
        return { prompt: baseTxt, negativePrompt: "", model: "", brand: "", params: "", source: "基础设定" };
      }
    }
    return null;
  }

  async function probeImagePrompt(filePath) {
    const key = String(filePath || "").trim();
    if (!key) return null;
    if (imagePromptCache.has(key)) return imagePromptCache.get(key);
    if (typeof api().fileReadImagePrompt !== "function") return null;
    try {
      const r = await api().fileReadImagePrompt(key);
      if (r && r.ok) {
        imagePromptCache.set(key, r);
        return r;
      }
    } catch (_) {}
    return null;
  }

  function createThumbImg(p, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const img = document.createElement("img");
    img.draggable = false;
    const cleanName = String(o.hoverName || imageBaseNameOf(p) || "").trim();
    if (cleanName) {
      img.alt = cleanName;
      if (!img.title) img.title = cleanName;
    }
    if (o.container && o.hoverName) attachImageHoverName(o.container, o.hoverName);
    const isVid = /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(String(p || ""));
    const url = thumbUrlOf(p, o.edge || 400);
    const loadedSet = window.__drLoadedThumbUrls || (window.__drLoadedThumbUrls = new Set());
    const markLoaded = (u) => {
      if (!u) return;
      if (loadedSet.size > 2000) {
        const it = loadedSet.values();
        for (let i = 0; i < 400; i++) {
          const v = it.next();
          if (v.done) break;
          loadedSet.delete(v.value);
        }
      }
      loadedSet.add(u);
    };
    if (url && loadedSet.has(url)) {
      img.decoding = "sync";
    } else {
      img.loading = "lazy";
      img.decoding = "async";
    }
    img.addEventListener("load", () => {
      markLoaded(url);
      if (img.currentSrc) markLoaded(img.currentSrc);
      else if (img.src) markLoaded(img.src);
    });
    img.src = url;
    img.onerror = () => {
      if (!isVid && !img.dataset.fb) {
        img.dataset.fb = "1";
        const fbUrl = mediaUrlOf(p);
        if (fbUrl && fbUrl !== img.src) {
          img.src = fbUrl;
          return;
        }
      }
      if (o.container && o.fallbackText !== undefined) {
        img.replaceWith(el("span", "dr-mu dr-thumb-fb", String(o.fallbackText || "")));
      } else {
        img.style.display = "none";
      }
    };
    return img;
  }

  function mediaUrlOf(p) {
    if (!p) return "";
    try { if (api().toFileUrl) return api().toFileUrl(p); } catch (_) {}
    return p;
  }

  /* ── 导演台专属居中弹窗媒体预览器（全屏 / 切换 / 主素材 / 删除 / 等高提示词） ── */
  const MPV_IMG_RE = /\.(png|jpe?g|webp|bmp|gif|avif|svg)$/i;
  const MPV_VID_RE = /\.(mp4|mov|webm|mkv|avi|m4v)$/i;
  const MPV_AUD_RE = /\.(mp3|wav|ogg|flac|aac|m4a)$/i;

  function detectMediaTypeOf(filePath, explicit) {
    if (explicit === "image" || explicit === "video" || explicit === "audio") return explicit;
    const s = String(filePath || "").trim();
    if (MPV_VID_RE.test(s)) return "video";
    if (MPV_AUD_RE.test(s)) return "audio";
    if (MPV_IMG_RE.test(s)) return "image";
    return "";
  }

  let mpvState = null;

  function closeDirectorPreview() {
    if (!mpvState) return;
    const st = mpvState;
    mpvState = null;
    try { if (st.ro) st.ro.disconnect(); } catch (_) {}
    try {
      window.removeEventListener("keydown", st.onKeyDown, true);
      window.removeEventListener("resize", st.onResize);
      if (st.onRefineEv) window.removeEventListener("mtnode:director-image-refine", st.onRefineEv);
    } catch (_) {}
    if (st.mediaEl && (st.mediaEl.tagName === "VIDEO" || st.mediaEl.tagName === "AUDIO")) {
      try { st.mediaEl.pause(); } catch (_) {}
    }
    try {
      if (st.mask && st.mask.parentNode) st.mask.parentNode.removeChild(st.mask);
    } catch (_) {}
  }

  function getActiveVoiceGenJob(workId, assetId) {
    const jobs = window.__drVoiceGenJobs;
    if (!jobs || typeof jobs.values !== "function" || !jobs.size) return null;
    for (const j of jobs.values()) {
      if (!j) continue;
      if (workId && j.workId && j.workId !== workId) continue;
      if (!assetId) return j;
      if (j.assetId && j.assetId === assetId) return j;
    }
    return null;
  }

  function hasActiveVoiceGenJob(workId, assetId) {
    return !!getActiveVoiceGenJob(workId, assetId);
  }

  function hasActiveImageRefineJob(workId, assetId, imagePath) {
    const jobs = window.__drImageRefineJobs;
    if (!jobs || typeof jobs.values !== "function" || !jobs.size) return false;
    const normP = String(imagePath || "").replace(/\\/g, "/").toLowerCase();
    for (const j of jobs.values()) {
      if (!j) continue;
      if (workId && j.workId && j.workId !== workId) continue;
      if (assetId && j.assetId && j.assetId === assetId) return true;
      if (normP && j.sourceImagePath && String(j.sourceImagePath).replace(/\\/g, "/").toLowerCase() === normP) return true;
    }
    return false;
  }

  function openImageRefineModal(opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const hostCtx = (window.MTDirector && typeof window.MTDirector.getHostCtx === "function")
      ? window.MTDirector.getHostCtx()
      : null;
    const liveProj = o.project || (hostCtx && hostCtx.project) || null;
    const notify = o.notify || (hostCtx && hostCtx.notify) || (() => {});
    const openModal = o.openModal || (hostCtx && hostCtx.openModal);
    const closeModal = o.closeModal || (hostCtx && hostCtx.closeModal);
    const saveProject = (hostCtx && hostCtx.saveProject) || (() => {});
    const reloadCurrentWork = (hostCtx && hostCtx.reloadCurrentWork) || (async () => {});
    if (!liveProj || typeof openModal !== "function" || typeof closeModal !== "function") {
      notify("导演台弹窗上下文未就绪", "err");
      return;
    }
    if (!E() || typeof E().listImageRefineEngines !== "function") {
      notify("图像精修引擎未就绪", "err");
      return;
    }
    const imagePath = String(o.imagePath || "").trim();
    if (!imagePath) {
      notify("缺少待精修的源图像", "warn");
      return;
    }
    const target = (C() && typeof C().resolveImageRefineTarget === "function")
      ? C().resolveImageRefineTarget(liveProj, {
          imagePath,
          assetId: o.assetId || "",
          scope: o.scope || "",
          chapterId: o.chapterId || "",
          refId: o.refId || "",
        })
      : {
          key: `imgref:standalone:${imagePath.slice(-48)}`,
          scope: o.chapterId ? "chapter" : "global",
          chapterId: o.chapterId || "",
          assetId: o.assetId || "",
          assetName: imageBaseNameOf(imagePath) || "图像",
          assetKind: "image",
          sourceImagePath: imagePath,
          standalone: !o.assetId,
        };
    if (!liveProj.imageRefineConfigs || typeof liveProj.imageRefineConfigs !== "object") {
      liveProj.imageRefineConfigs = {};
    }
    const prevCfg = (C() && typeof C().normalizeImageRefineConfig === "function")
      ? C().normalizeImageRefineConfig(liveProj.imageRefineConfigs[target.key] || {})
      : Object.assign({ size: "auto", count: 1, consistentEdit: true, seed: -1 }, liveProj.imageRefineConfigs[target.key] || {});

    let engines = [];
    let selectedEngine = null;
    let chosenCount = Math.max(1, Math.min(4, Number(prevCfg.count) || 1));

    const bd = el("div", "dr-col");
    bd.style.gap = "10px";

    const head = el("div", "dr-refine-preview-head");
    const srcThumb = el("div", "dr-refine-src-thumb");
    srcThumb.appendChild(createThumbImg(imagePath, { edge: 200, container: srcThumb, fallbackText: "源图" }));
    const headMeta = el("div", "dr-col");
    headMeta.style.cssText = "gap:3px;min-width:0;flex:1;";
    const headTop = el("div", "dr-row-nw");
    headTop.append(
      el("span", "dr-lbl", `精修目标：${target.assetName || "图像"}`),
      el("span", "dr-chip", target.standalone ? "将新建为图像资产" : "生成后追加为新备选图"),
    );
    const srcLine = el("div", "dr-mu dr-mono dr-ellip", imageBaseNameOf(imagePath));
    srcLine.title = imagePath;
    headMeta.append(headTop, srcLine, el("div", "dr-mu", "仅列出支持图生图（I2I）的本地 / 云端 / 中转 / MCP 图像模型。"));
    head.append(srcThumb, headMeta);
    bd.appendChild(head);

    const kv = el("div", "dr-kv");
    kv.style.gridTemplateColumns = "92px minmax(0,1fr)";

    kv.appendChild(el("span", "dr-mu", "图生图模型"));
    const engWrap = el("div", "dr-col");
    engWrap.style.gap = "4px";
    const engSel = el("select", "dr-select sm");
    engSel.appendChild(el("option", "", "正在加载支持图生图的图像模型…"));
    engSel.disabled = true;
    const cloudChkRow = el("label", "dr-row dr-mu");
    cloudChkRow.style.cssText = "gap:6px;font-size:11.5px;display:none;cursor:pointer;";
    const cloudChk = document.createElement("input");
    cloudChk.type = "checkbox";
    cloudChk.checked = !!prevCfg.useCloudCompute;
    cloudChkRow.append(cloudChk, el("span", "", "本地引擎未就绪时走云端算力"));
    const priceHint = el("div", "dr-mu dr-mono", "");
    priceHint.style.display = "none";
    engWrap.append(engSel, cloudChkRow, priceHint);
    kv.appendChild(engWrap);

    kv.appendChild(el("span", "dr-mu", "输出张数"));
    const cntRow = el("div", "dr-row-nw");
    cntRow.style.gap = "6px";
    const cntPills = [];
    const syncCnt = (val) => {
      chosenCount = Math.max(1, Math.min(4, Math.round(Number(val) || 1)));
      cntPills.forEach((b) => b.classList.toggle("on", Number(b.dataset.cnt) === chosenCount));
      updateSummary();
    };
    [1, 2, 3, 4].forEach((n) => {
      const b = el("button", "dr-btn xs" + (n === chosenCount ? " on" : ""), `${n} 张`);
      b.type = "button";
      b.dataset.cnt = String(n);
      b.onclick = () => syncCnt(n);
      cntPills.push(b);
      cntRow.appendChild(b);
    });
    kv.appendChild(cntRow);

    kv.appendChild(el("span", "dr-mu", "输出尺寸"));
    const sizeSel = el("select", "dr-select sm");
    const sizeOpts = getAssetImageSizeOptions();
    sizeOpts.forEach((opt) => {
      const opEl = el("option", "", opt.label);
      opEl.value = opt.value;
      if (opt.value === (prevCfg.size || "auto")) opEl.selected = true;
      sizeSel.appendChild(opEl);
    });
    kv.appendChild(sizeSel);
    bd.appendChild(kv);

    const cloudExt = el("div", "dr-kv");
    cloudExt.style.gridTemplateColumns = "92px minmax(0,1fr) 72px minmax(0,1fr)";
    cloudExt.appendChild(el("span", "dr-mu", "图像质量"));
    const qualSel = el("select", "dr-select sm");
    [["", "默认"], ["auto", "auto"], ["low", "low"], ["medium", "medium"], ["high", "high"]].forEach(([v, l]) => {
      const opEl = el("option", "", l); opEl.value = v; if (v === (prevCfg.imgQuality || "")) opEl.selected = true; qualSel.appendChild(opEl);
    });
    cloudExt.appendChild(qualSel);
    cloudExt.appendChild(el("span", "dr-mu", "背景"));
    const bgSel = el("select", "dr-select sm");
    [["", "默认"], ["auto", "auto"], ["opaque", "opaque"], ["transparent", "transparent"]].forEach(([v, l]) => {
      const opEl = el("option", "", l); opEl.value = v; if (v === (prevCfg.imgBackground || "")) opEl.selected = true; bgSel.appendChild(opEl);
    });
    cloudExt.appendChild(bgSel);
    bd.appendChild(cloudExt);

    const ceRow = el("label", "dr-row dr-mu");
    ceRow.style.cssText = "gap:6px;font-size:12px;cursor:pointer;";
    const ceChk = document.createElement("input");
    ceChk.type = "checkbox";
    ceChk.checked = prevCfg.consistentEdit !== false;
    ceRow.append(ceChk, el("span", "", "启用一致性连续编辑（consistent_edit，未修改区域尽量保持像素一致；透明背景时自动关闭）"));
    bd.appendChild(ceRow);

    const localExt = el("div", "dr-kv");
    localExt.style.cssText = "grid-template-columns:92px minmax(0,1fr) 56px minmax(0,1fr) 72px minmax(0,1fr);display:none;";
    localExt.appendChild(el("span", "dr-mu", "步数 Steps"));
    const stepsInp = el("input", "dr-input sm");
    stepsInp.type = "number"; stepsInp.min = "1"; stepsInp.max = "60"; stepsInp.placeholder = "默认";
    if (prevCfg.steps !== "" && prevCfg.steps != null) stepsInp.value = String(prevCfg.steps);
    localExt.appendChild(stepsInp);
    localExt.appendChild(el("span", "dr-mu", "CFG"));
    const cfgInp = el("input", "dr-input sm");
    cfgInp.type = "number"; cfgInp.min = "0"; cfgInp.max = "20"; cfgInp.step = "0.5"; cfgInp.placeholder = "默认";
    if (prevCfg.cfg !== "" && prevCfg.cfg != null) cfgInp.value = String(prevCfg.cfg);
    localExt.appendChild(cfgInp);
    localExt.appendChild(el("span", "dr-mu", "种子 Seed"));
    const seedInp = el("input", "dr-input sm");
    seedInp.type = "number"; seedInp.value = String(prevCfg.seed != null ? prevCfg.seed : -1);
    localExt.appendChild(seedInp);
    bd.appendChild(localExt);

    const pSec = el("div", "dr-col");
    pSec.style.gap = "5px";
    pSec.appendChild(el("span", "dr-lbl", "精修提示词（描述需要优化/修正的细节）"));
    const tplBar = el("div", "dr-refine-tpl-bar");
    const tpls = [
      ["提升画质", "保持构图与人物/物体外貌完全不变，显著提升画面清晰度、纹理细节与光影层次，去除噪点与模糊。"],
      ["修手修脸", "保持构图与背景完全不变，精细修复人物面部五官对称性与手部指节结构，使其自然真实。"],
      ["去文字水印", "保持主体与背景完全不变，干净去除画面中多余文字、畸变标签与水印。"],
      ["统一光影", "保持主体外貌与姿势不变，增强电影感体积光与环境反射，使人物与背景光影自然融合。"],
    ];
    const pTa = createAutoTextarea("dr-textarea sm dr-auto-ta", {
      rows: 3,
      maxHeight: 180,
      value: prevCfg.prompt || "",
      placeholder: "例如：保持角色五官与服装不变，精细修复右手手指结构，增强发丝高光与衣料质感…",
    });
    tpls.forEach(([lbl, txt]) => {
      const tb = el("button", "dr-btn xs", `+ ${lbl}`);
      tb.type = "button";
      tb.onclick = () => {
        pTa.value = pTa.value.trim() ? `${pTa.value.trim()}\n${txt}` : txt;
        pTa.dispatchEvent(new Event("input"));
      };
      tplBar.appendChild(tb);
    });
    pSec.append(tplBar, pTa);

    const negWrap = el("div", "dr-col");
    negWrap.style.gap = "3px";
    const negLbl = el("span", "dr-mu", "反向提示词（可选）");
    const nTa = createAutoTextarea("dr-textarea sm dr-auto-ta", {
      rows: 2,
      maxHeight: 110,
      value: prevCfg.negative || "",
      placeholder: "不想出现的元素，如：模糊、多余手指、畸变…",
    });
    negWrap.append(negLbl, nTa);
    pSec.appendChild(negWrap);
    bd.appendChild(pSec);

    const summaryEl = el("div", "dr-img-gen-summary", "正在加载可用图生图模型…");
    bd.appendChild(summaryEl);

    let confirmBtnRef = null;
    const getConfirmBtn = () => {
      if (confirmBtnRef && confirmBtnRef.isConnected) return confirmBtnRef;
      const box = bd.closest(".dr-modal");
      confirmBtnRef = (box && box.querySelector(".dr-img-refine-confirm-btn")) || null;
      return confirmBtnRef;
    };

    const isQwen35Selected = () => !!(selectedEngine && /qwen-image-3\.5/i.test(String(selectedEngine.model || "")));
    const is2kPicked = () => {
      const s = String(sizeSel.value || "").toLowerCase();
      const m = /^(\d+)x(\d+)$/.exec(s);
      if (m) return (Number(m[1]) * Number(m[2]) > 1800000) || Math.max(Number(m[1]), Number(m[2])) >= 1920;
      return s.includes("2k");
    };

    const syncEngineUi = () => {
      const m = selectedEngine;
      const isLocal = !!(m && m.local);
      const q35 = isQwen35Selected();
      cloudExt.style.display = isLocal ? "none" : "grid";
      localExt.style.display = isLocal ? "grid" : "none";
      const showCloudToggle = isLocal && !!(m && m.cloudModelId);
      cloudChkRow.style.display = showCloudToggle ? "flex" : "none";
      if (showCloudToggle && !m.healthy) cloudChk.checked = true;
      ceRow.style.display = (!isLocal && /qwen-image/i.test(String((m && m.model) || ""))) ? "flex" : "none";
      negWrap.style.display = q35 ? "none" : "flex";
      if (m && m.isRelay && m.relayPrice) {
        const rp = m.relayPrice;
        const is2k = Number(rp.perImage2kYuan) > 0 && is2kPicked();
        const outU = is2k ? Number(rp.perImage2kYuan) : Number(rp.perImageYuan || 0);
        const inU = Number(rp.perInputImageYuan || 0);
        const oneYuan = outU + inU;
        priceHint.style.display = "block";
        priceHint.textContent = inU > 0
          ? `中转估算（与官方一致）：图生图 ${is2k ? "2K" : "1K"} ¥${oneYuan.toFixed(2)}/张（输入 ¥${inU.toFixed(2)} + 生成 ¥${outU.toFixed(2)}）`
          : `中转估算：¥${oneYuan.toFixed(2)}/张`;
      } else {
        priceHint.style.display = "none";
      }
    };

    const updateSummary = () => {
      const m = selectedEngine;
      const engLabel = m ? m.label : "无可用 I2I 模型";
      const hasPrompt = !!pTa.value.trim();
      const warnNotReady = !!(m && !m.healthy && !(m.local && cloudChk.checked && m.cloudModelId));
      summaryEl.textContent = `即将精修：${engLabel} · ${sizeSel.value || "auto"} · 生成 ${chosenCount} 张备选图${warnNotReady ? " · ⚠ 模型未就绪" : ""}（确认后后台运行，支持呼吸灯提示）`;
      summaryEl.classList.toggle("is-warn", warnNotReady);
      const cb = getConfirmBtn();
      if (cb) {
        cb.textContent = `✨ 确认开始精修（${chosenCount} 张）`;
        cb.disabled = !m || !hasPrompt;
      }
    };

    engSel.onchange = () => {
      selectedEngine = engines.find((x) => x.id === engSel.value) || null;
      syncEngineUi();
      updateSummary();
    };
    sizeSel.onchange = () => { syncEngineUi(); updateSummary(); };
    cloudChk.onchange = updateSummary;
    pTa.addEventListener("input", updateSummary);

    openModal(`✨ 图像精修 · ${target.assetName || "图像"}`, bd, [
      { label: "取消", onClick: closeModal },
      {
        label: `✨ 确认开始精修（${chosenCount} 张）`,
        primary: true,
        className: "dr-img-refine-confirm-btn",
        onClick: () => {
          if (!selectedEngine) { notify("请先选择支持图生图的图像模型", "err"); return; }
          const finalPrompt = pTa.value.trim();
          if (!finalPrompt) { notify("请填写精修提示词", "err"); return; }
          const chosen = selectedEngine;
          const useCloud = !!(chosen.local && chosen.cloudModelId && cloudChk.checked);
          const stepsVal = stepsInp.value.trim() ? Number(stepsInp.value) : "";
          const cfgVal = cfgInp.value.trim() ? Number(cfgInp.value) : "";
          const seedVal = Number.isFinite(Number(seedInp.value)) ? Math.floor(Number(seedInp.value)) : -1;
          liveProj.imageRefineConfigs[target.key] = {
            engineId: chosen.id || "",
            providerId: chosen.providerId || "",
            model: chosen.model || "",
            prompt: finalPrompt,
            negative: isQwen35Selected() ? "" : nTa.value.trim(),
            size: sizeSel.value || "auto",
            count: chosenCount,
            imgQuality: qualSel.value || "",
            imgBackground: bgSel.value || "",
            consistentEdit: ceChk.checked,
            steps: stepsVal,
            cfg: cfgVal,
            seed: seedVal,
            useCloudCompute: useCloud,
            updatedAt: C().nowIso(),
          };
          saveProject();
          closeModal();
          notify(`已启动「${target.assetName || "图像"}」精修（${chosen.label}），完成后将自动加入备选图`, "ok");
          void (async () => {
            try {
              const r = await window.MTDirectorMcp.execute("refine_asset_image", {
                workId: liveProj.id,
                chapterId: target.chapterId || "",
                assetId: target.assetId || "",
                data: {
                  scope: target.scope,
                  imagePath: target.sourceImagePath,
                  refId: target.sourceRefId || "",
                  imageEngineId: chosen.id,
                  providerId: chosen.providerId,
                  model: chosen.model,
                  prompt: finalPrompt,
                  negative: isQwen35Selected() ? "" : nTa.value.trim(),
                  size: sizeSel.value || "auto",
                  count: chosenCount,
                  imgQuality: qualSel.value || "",
                  imgBackground: bgSel.value || "",
                  consistentEdit: ceChk.checked,
                  steps: stepsVal === "" ? undefined : stepsVal,
                  cfg: cfgVal === "" ? undefined : cfgVal,
                  seed: seedVal,
                  useCloudCompute: useCloud,
                },
              }, { fromUi: true });
              if (!r || !r.ok) {
                notify((r && r.error) || "图像精修失败", "err");
                return;
              }
              notify(`「${target.assetName || "图像"}」精修完成，已新增 ${(r.paths || []).length || 1} 张备选图`, "ok");
              if (typeof o.onRefined === "function") o.onRefined(r);
              await reloadCurrentWork();
            } catch (err) {
              notify(`图像精修异常：${(err && err.message) || err}`, "err");
            }
          })();
        },
      },
    ], { wide: true, width: "min(680px, 94vw)" });

    void E().listImageRefineEngines().then((list) => {
      engines = Array.isArray(list) ? list : [];
      engSel.innerHTML = "";
      if (!engines.length) {
        engSel.appendChild(el("option", "", "暂无可用的图生图（I2I）图像模型"));
        engSel.disabled = true;
        selectedEngine = null;
        syncEngineUi();
        updateSummary();
        return;
      }
      const prefId = prevCfg.engineId || (liveProj.look && liveProj.look.defaultImageEngineId) || "";
      let pickIdx = engines.findIndex((x) => x && x.id === prefId);
      if (pickIdx < 0) pickIdx = engines.findIndex((x) => x && /qwen-image-3\.5/i.test(String(x.model || "")) && x.healthy);
      if (pickIdx < 0) pickIdx = engines.findIndex((x) => x && x.healthy);
      if (pickIdx < 0) pickIdx = 0;
      engines.forEach((m, i) => {
        const tag = m.healthy ? "就绪" : (m.local && m.cloudModelId ? "待启动/可云算力" : m.stateText || "未就绪");
        const opt = el("option", "", `${m.label}（${tag}）`);
        opt.value = m.id;
        if (i === pickIdx) opt.selected = true;
        engSel.appendChild(opt);
      });
      engSel.disabled = false;
      selectedEngine = engines[pickIdx] || null;
      syncEngineUi();
      updateSummary();
    }).catch((err) => {
      notify(`加载图生图模型失败：${(err && err.message) || err}`, "err");
    });
  }

  async function resolveLocalMediaPath(filePath, project) {
    const raw = String(filePath || "").trim();
    if (!raw) return "";
    if (project && project.id && typeof api().directorResolveFile === "function") {
      const isAbs = /^[a-zA-Z]:[\\/]/.test(raw) || raw.startsWith("/") || raw.startsWith("\\\\");
      if (!isAbs) {
        try {
          const res = await api().directorResolveFile({ projectId: project.id, path: raw });
          if (res && res.ok && res.path) return res.path;
        } catch (_) {}
      }
    }
    return raw;
  }

  function normAssetPathKey(p) {
    return String(p || "").trim().replace(/^file:\/\/\/+/i, "").replace(/\\/g, "/").toLowerCase();
  }

  function findLiveAssetById(assetId, fallbackAsset) {
    const id = String(assetId || "").trim();
    const hostCtx = (window.MTDirector && typeof window.MTDirector.getHostCtx === "function")
      ? window.MTDirector.getHostCtx()
      : null;
    const proj = (hostCtx && hostCtx.project) || null;
    if (id && proj) {
      const gList = (proj.global && Array.isArray(proj.global.assets)) ? proj.global.assets : [];
      const gHit = gList.find((x) => x && x.id === id);
      if (gHit) return gHit;
      const chs = Array.isArray(proj.chapters) ? proj.chapters : [];
      for (const c of chs) {
        const hit = (c && Array.isArray(c.assets)) ? c.assets.find((x) => x && x.id === id) : null;
        if (hit) return hit;
      }
    }
    return fallbackAsset || null;
  }

  async function removeRefImageFromAsset(assetOrId, opts, ctxLike) {
    const o = opts && typeof opts === "object" ? opts : {};
    const aid = (assetOrId && typeof assetOrId === "object") ? assetOrId.id : assetOrId;
    const fallback = (assetOrId && typeof assetOrId === "object") ? assetOrId : null;
    const live = findLiveAssetById(aid, fallback);
    if (!live) return false;
    const targets = [live];
    if (fallback && fallback !== live) targets.push(fallback);

    const wantId = String(o.refId || "").trim();
    let rmNorm = normAssetPathKey(o.path);
    for (const t of targets) {
      if (wantId && !rmNorm && Array.isArray(t.refGallery)) {
        const hit = t.refGallery.find((g) => g && g.id === wantId);
        if (hit && hit.path) rmNorm = normAssetPathKey(hit.path);
      }
    }
    const imgExtRe = /\.(png|jpe?g|webp|bmp|gif|avif|svg)$/i;
    for (const t of targets) {
      const gal = Array.isArray(t.refGallery) ? t.refGallery : [];
      t.refGallery = gal.filter((g) => {
        if (!g) return false;
        if (wantId && g.id === wantId) return false;
        if (rmNorm && normAssetPathKey(g.path) === rmNorm) return false;
        return true;
      });
      if (Array.isArray(t.refImages) && rmNorm) {
        t.refImages = t.refImages.filter((p) => normAssetPathKey(p) !== rmNorm);
      }
      t.refImages = t.refGallery.map((g) => g.path).filter(Boolean);
      if (rmNorm) {
        if (normAssetPathKey(t.mediaPath) === rmNorm) t.mediaPath = "";
        if (t.turnaround && typeof t.turnaround === "object") {
          if (normAssetPathKey(t.turnaround.front) === rmNorm) t.turnaround.front = "";
          if (normAssetPathKey(t.turnaround.side) === rmNorm) t.turnaround.side = "";
          if (normAssetPathKey(t.turnaround.back) === rmNorm) t.turnaround.back = "";
        }
      }
      if (wantId && typeof editingRefPromptIds !== "undefined") {
        editingRefPromptIds.delete(wantId);
      }
      C().syncAssetRefFields(t);
      if (!t.refGallery.some((g) => g && String(g.path || "").trim())) {
        if (t.mediaPath && imgExtRe.test(t.mediaPath)) t.mediaPath = "";
        t.turnaround = { front: "", side: "", back: "" };
      }
    }

    const hostCtx = (window.MTDirector && typeof window.MTDirector.getHostCtx === "function")
      ? window.MTDirector.getHostCtx()
      : null;
    const saver = (hostCtx && typeof hostCtx.saveProjectNow === "function")
      ? hostCtx.saveProjectNow
      : (ctxLike && typeof ctxLike.saveProjectNow === "function")
        ? ctxLike.saveProjectNow
        : (ctxLike && typeof ctxLike.saveProject === "function")
          ? ctxLike.saveProject
          : null;
    if (saver) {
      const sr = saver();
      if (sr && typeof sr.then === "function") await sr;
    }
    const rerenderFn = (hostCtx && typeof hostCtx.rerender === "function")
      ? hostCtx.rerender
      : (ctxLike && typeof ctxLike.rerender === "function")
        ? ctxLike.rerender
        : null;
    if (rerenderFn) rerenderFn();
    return true;
  }

  function openDirectorPreview(opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const project = o.project || null;
    const notify = typeof o.notify === "function" ? o.notify : () => {};
    let items = Array.isArray(o.items) ? o.items.filter((x) => x && String(x.path || "").trim()).slice() : [];
    if (!items.length && o.path) {
      items = [{
        id: "single",
        path: String(o.path).trim(),
        name: o.name || imageBaseNameOf(o.path) || "媒体预览",
        subtitle: o.subtitle || "",
        mediaType: detectMediaTypeOf(o.path, o.mediaType),
        isPrimary: !!o.isPrimary,
        primaryLabel: o.primaryLabel || "",
        promptInfo: o.promptInfo || null,
        versions: Array.isArray(o.versions) ? o.versions : null,
        onSetPrimary: o.onSetPrimary || null,
        onDelete: o.onDelete || null,
        deleteLabel: o.deleteLabel || "",
        confirmDelete: !!o.confirmDelete,
        onPublish: o.onPublish || null,
        extraActions: Array.isArray(o.extraActions) ? o.extraActions : null,
      }];
    }
    if (!items.length) {
      notify("暂无可预览的本地文件", "warn");
      return false;
    }

    closeDirectorPreview();

    let curIdx = Math.max(0, Math.min(items.length - 1, Number(o.index) || 0));
    let activeVerPath = "";
    let curDragPath = "";
    let isFullscreen = false;
    let renderToken = 0;

    const mask = el("div", "dr-mpv-mask");
    mask.id = "drMediaPreviewMask";
    mask.setAttribute("role", "dialog");
    mask.setAttribute("aria-modal", "true");
    mask.setAttribute("aria-label", "导演台媒体预览");

    const dialog = el("div", "dr-mpv-dialog");
    mask.appendChild(dialog);

    // 顶栏
    const hd = el("div", "dr-mpv-hd");
    const hdLt = el("div", "dr-mpv-hd-lt");
    const titleEl = el("span", "dr-mpv-title", "");
    bindFileDrag(titleEl, () => curDragPath, { workId: project && project.id, source: "preview-title" });
    const countEl = el("span", "dr-mpv-count dr-mono", "");
    const priBadge = el("span", "dr-chip ok dr-mpv-pri-badge", "✓ 主素材");
    priBadge.style.display = "none";
    const verBar = el("div", "dr-mpv-ver-bar");
    hdLt.append(titleEl, countEl, priBadge, verBar);

    const hdRt = el("div", "dr-mpv-hd-rt");
    const fsBtn = el("button", "dr-btn sm", "⛶ 全屏");
    fsBtn.type = "button";
    fsBtn.dataset.mpvFs = "1";
    fsBtn.title = "切换全屏预览（或直接点击图像）";
    const closeBtn = el("button", "dr-btn sm dr-mpv-close", "✕");
    closeBtn.type = "button";
    closeBtn.dataset.mpvClose = "1";
    closeBtn.title = "关闭预览 (Esc)";
    closeBtn.onclick = () => closeDirectorPreview();
    hdRt.append(fsBtn, closeBtn);
    hd.append(hdLt, hdRt);

    // 主体
    const main = el("div", "dr-mpv-main");
    const prevBtn = el("button", "dr-mpv-nav is-prev", "‹");
    prevBtn.type = "button";
    prevBtn.dataset.mpvPrev = "1";
    prevBtn.title = "上一个 (←)";

    const stageRow = el("div", "dr-mpv-stage-row");
    const mediaBox = el("div", "dr-mpv-media-box");
    const promptPanel = el("aside", "dr-mpv-prompt-panel");
    promptPanel.dataset.mpvPrompt = "1";
    const pHd = el("div", "dr-mpv-prompt-hd");
    const pHdLt = el("div", "dr-row-nw");
    pHdLt.style.cssText = "gap:6px;min-width:0;";
    pHdLt.appendChild(el("span", "dr-mpv-prompt-title", "提示词"));
    const pBrand = el("span", "dr-chip", "");
    pBrand.style.display = "none";
    pHdLt.appendChild(pBrand);
    const pCopy = el("button", "dr-btn xs", "复制");
    pCopy.type = "button";
    pCopy.title = "复制提示词";
    pHd.append(pHdLt, pCopy);
    const pScroll = el("div", "dr-mpv-prompt-scroll");
    promptPanel.append(pHd, pScroll);

    stageRow.append(mediaBox, promptPanel);

    const nextBtn = el("button", "dr-mpv-nav is-next", "›");
    nextBtn.type = "button";
    nextBtn.dataset.mpvNext = "1";
    nextBtn.title = "下一个 (→)";
    main.append(prevBtn, stageRow, nextBtn);

    // 底栏操作
    const ft = el("div", "dr-mpv-ft");
    const ftActs = el("div", "dr-mpv-ft-acts");
    const ftHint = el("span", "dr-mpv-ft-hint dr-mu", "← / → 切换 · 点击画面全屏 · Del 删除 · Esc 关闭");
    ft.append(ftActs, ftHint);

    dialog.append(hd, main, ft);
    document.body.appendChild(mask);

    const syncPromptHeight = () => {
      if (!mpvState || isFullscreen) {
        promptPanel.style.height = "";
        return;
      }
      const curItem = items[curIdx];
      const mType = detectMediaTypeOf(activeVerPath || (curItem && curItem.path), curItem && curItem.mediaType);
      if (mType === "audio") {
        promptPanel.style.height = "auto";
        promptPanel.style.maxHeight = "360px";
        return;
      }
      const maxH = Math.max(200, Math.round(window.innerHeight * 0.76));
      const rect = mediaBox.getBoundingClientRect();
      if (rect.height > 40) {
        const clamped = Math.max(180, Math.min(maxH, Math.round(rect.height)));
        promptPanel.style.height = `${clamped}px`;
        promptPanel.style.maxHeight = `${maxH}px`;
      } else {
        promptPanel.style.height = "";
        promptPanel.style.maxHeight = `${maxH}px`;
      }
    };

    const setFullscreen = (flag) => {
      isFullscreen = !!flag;
      mask.classList.toggle("is-fullscreen", isFullscreen);
      fsBtn.textContent = isFullscreen ? "✕ 退出全屏" : "⛶ 全屏";
      fsBtn.title = isFullscreen ? "退出全屏 (Esc / 再次点击画面)" : "切换全屏预览（或直接点击图像）";
      requestAnimationFrame(syncPromptHeight);
    };
    fsBtn.onclick = () => setFullscreen(!isFullscreen);

    const renderPromptPanel = (info, mType) => {
      pScroll.innerHTML = "";
      const pTxt = String((info && info.prompt) || "").trim();
      const negTxt = String((info && info.negativePrompt) || "").trim();
      const paramsTxt = C().formatBrandParamsText(info && info.params, info && (info.brand || info.model));
      const brandTxt = String((info && (info.brand || info.model)) || "").trim();
      const resolvedBrand = brandTxt ? resolveImageBrandLabel(brandTxt) || brandTxt : "";
      const srcTxt = String((info && info.source) || "").trim();

      if (resolvedBrand) {
        pBrand.textContent = resolvedBrand;
        pBrand.style.display = "inline-flex";
      } else {
        pBrand.style.display = "none";
      }
      pCopy.disabled = !pTxt;
      pCopy.onclick = () => copyText(pTxt, "已复制提示词", notify, pCopy);

      if (pTxt) {
        const blk = el("div", "dr-mpv-p-blk");
        if (srcTxt) blk.appendChild(el("div", "dr-mpv-p-src dr-mu", srcTxt));
        blk.appendChild(el("div", "dr-mpv-p-text dr-mono", pTxt));
        pScroll.appendChild(blk);
      } else {
        pScroll.appendChild(el("div", "dr-mpv-p-empty dr-mu", mType === "image" ? "暂无该图像的提示词记录" : "暂无提示词记录"));
      }
      if (negTxt) {
        const nBlk = el("div", "dr-mpv-p-blk");
        nBlk.appendChild(el("div", "dr-mpv-p-lbl dr-mu", "反向提示词"));
        nBlk.appendChild(el("div", "dr-mpv-p-text is-neg dr-mono", negTxt));
        pScroll.appendChild(nBlk);
      }
      if (paramsTxt) {
        const prBlk = el("div", "dr-mpv-p-blk");
        prBlk.appendChild(el("div", "dr-mpv-p-lbl dr-mu", "生成参数"));
        prBlk.appendChild(el("div", "dr-mpv-p-text is-param dr-mono", paramsTxt));
        pScroll.appendChild(prBlk);
      }
      requestAnimationFrame(syncPromptHeight);
    };

    const doDeleteCurrent = async () => {
      const it = items[curIdx];
      if (!it || typeof it.onDelete !== "function") return;
      const runRm = async () => {
        let res;
        try {
          res = await it.onDelete(it, curIdx);
        } catch (err) {
          notify("删除失败：" + ((err && err.message) || err), "err");
          return;
        }
        if (res === false) return;
        items.splice(curIdx, 1);
        if (!items.length) {
          closeDirectorPreview();
          return;
        }
        if (curIdx >= items.length) curIdx = items.length - 1;
        activeVerPath = "";
        renderCurrent();
      };
      if (it.confirmDelete && typeof openConfirmModal === "function") {
        openConfirmModal({
          openModal: o.openModal,
          closeModal: o.closeModal,
          title: "删除素材",
          message: `确定删除「${it.name || "当前素材"}」吗？`,
          confirmLabel: "删除",
          danger: true,
          onConfirm: runRm,
        });
      } else {
        await runRm();
      }
    };

    const goStep = (delta) => {
      if (items.length <= 1) return;
      curIdx = (curIdx + delta + items.length) % items.length;
      activeVerPath = "";
      renderCurrent();
    };
    prevBtn.onclick = () => goStep(-1);
    nextBtn.onclick = () => goStep(1);

    const renderCurrent = () => {
      const myTok = ++renderToken;
      const it = items[curIdx];
      if (!it) { closeDirectorPreview(); return; }
      const showPath = activeVerPath || String(it.path || "").trim();
      curDragPath = showPath;
      const mType = detectMediaTypeOf(showPath, activeVerPath ? "" : it.mediaType) || "image";
      const displayName = String(it.name || imageBaseNameOf(showPath) || "媒体预览");

      titleEl.textContent = displayName;
      titleEl.title = showPath ? `${showPath}（可拖出到 Windows 文件夹或必剪/剪映）` : "";
      countEl.textContent = `${curIdx + 1} / ${items.length}`;
      priBadge.style.display = it.isPrimary ? "inline-flex" : "none";
      prevBtn.disabled = items.length <= 1;
      nextBtn.disabled = items.length <= 1;
      prevBtn.style.visibility = items.length > 1 ? "visible" : "hidden";
      nextBtn.style.visibility = items.length > 1 ? "visible" : "hidden";

      verBar.innerHTML = "";
      const vers = Array.isArray(it.versions) ? it.versions.filter((v) => v && v.path) : [];
      if (vers.length > 1) {
        const curN = showPath.replace(/\\/g, "/").toLowerCase();
        vers.forEach((v) => {
          const isOn = String(v.path).replace(/\\/g, "/").toLowerCase() === curN;
          const prefix = v.isHd ? "✨ " : v.isFix ? "🔧 " : "";
          const cls = "dr-vid-ver-chip" + (v.isHd ? " is-hd" : v.isFix ? " is-fix" : "") + (isOn ? " on" : "");
          const vb = el("button", cls, prefix + (v.label || "版本"));
          vb.type = "button";
          vb.onclick = () => { activeVerPath = v.path; renderCurrent(); };
          verBar.appendChild(vb);
        });
      }

      if (mpvState && mpvState.mediaEl && (mpvState.mediaEl.tagName === "VIDEO" || mpvState.mediaEl.tagName === "AUDIO")) {
        try { mpvState.mediaEl.pause(); } catch (_) {}
      }
      mediaBox.innerHTML = "";
      mediaBox.dataset.mediaType = mType;
      const mountMedia = (resolvedPath) => {
        if (myTok !== renderToken || !mpvState) return;
        const url = mediaUrlOf(resolvedPath);
        let node;
        if (mType === "video") {
          node = document.createElement("video");
          node.src = url;
          node.controls = true;
          node.playsInline = true;
          node.autoplay = true;
          node.preload = "auto";
          node.title = "双击切换全屏";
          node.ondblclick = (ev) => { ev.stopPropagation(); setFullscreen(!isFullscreen); };
          node.onloadedmetadata = () => requestAnimationFrame(syncPromptHeight);
          node.onerror = async () => {
            if (myTok !== renderToken) return;
            const healed = await resolveLocalMediaPath(resolvedPath, project);
            if (healed && healed !== resolvedPath && myTok === renderToken) node.src = mediaUrlOf(healed);
          };
        } else if (mType === "audio") {
          node = document.createElement("div");
          node.className = "dr-mpv-audio-card";
          bindFileDrag(node, () => curDragPath, { workId: project && project.id, source: "preview-audio" });
          node.appendChild(el("div", "dr-mpv-audio-ico", "♪"));
          node.appendChild(el("div", "dr-mpv-audio-name", displayName));
          const aud = document.createElement("audio");
          aud.src = url;
          aud.controls = true;
          aud.autoplay = !!o.autoPlay;
          node.appendChild(aud);
          if (mpvState) mpvState.mediaEl = aud;
          mediaBox.appendChild(node);
          requestAnimationFrame(syncPromptHeight);
          return;
        } else {
          node = document.createElement("img");
          node.src = url;
          node.alt = displayName;
          bindFileDrag(node, () => curDragPath, { workId: project && project.id, allowMediaTarget: true, source: "preview-image" });
          node.title = isFullscreen ? "点击退出全屏" : "点击全屏查看";
          node.onclick = (ev) => { ev.stopPropagation(); setFullscreen(!isFullscreen); };
          node.onload = () => requestAnimationFrame(syncPromptHeight);
          node.onerror = async () => {
            if (myTok !== renderToken) return;
            const healed = await resolveLocalMediaPath(resolvedPath, project);
            if (healed && healed !== resolvedPath && myTok === renderToken) node.src = mediaUrlOf(healed);
          };
        }
        if (mpvState) mpvState.mediaEl = node;
        mediaBox.appendChild(node);
        requestAnimationFrame(syncPromptHeight);
      };
      mountMedia(showPath);

      const rawInfo = typeof it.promptInfo === "function" ? it.promptInfo(it) : it.promptInfo;
      renderPromptPanel(rawInfo, mType);
      if ((!rawInfo || !String(rawInfo.prompt || "").trim()) && mType === "image" && showPath) {
        probeImagePrompt(showPath).then((metaRes) => {
          if (myTok !== renderToken || !mpvState) return;
          if (metaRes && metaRes.hasPrompt) renderPromptPanel(metaRes, mType);
        }).catch(() => {});
      }

      ftActs.innerHTML = "";
      if (typeof it.onSetPrimary === "function") {
        const priLabel = it.primaryLabel || (mType === "image" ? "设为主图" : "设为主素材");
        const priB = el("button", "dr-btn sm" + (it.isPrimary ? " on" : " pri"), it.isPrimary ? `✓ 已设为${priLabel.replace(/^设为?/, "")}` : `★ ${priLabel}`);
        priB.type = "button";
        priB.dataset.mpvPrimary = "1";
        priB.disabled = !!it.isPrimary;
        priB.onclick = async () => {
          const r = await it.onSetPrimary(it, curIdx);
          if (r === false) return;
          items.forEach((x, idx) => { x.isPrimary = idx === curIdx; });
          renderCurrent();
        };
        ftActs.appendChild(priB);
      }
      if (Array.isArray(it.extraActions)) {
        it.extraActions.filter(Boolean).forEach((act) => {
          const b = el("button", "dr-btn sm" + (act.primary ? " pri" : act.danger ? " bad" : ""), act.label || "操作");
          b.type = "button";
          if (act.title) b.title = act.title;
          b.disabled = !!act.disabled;
          b.onclick = async () => {
            if (typeof act.onClick === "function") {
              const res = await act.onClick(it, curIdx, { close: closeDirectorPreview, refresh: renderCurrent });
              if (res === "close") closeDirectorPreview();
            }
          };
          ftActs.appendChild(b);
        });
      }
      if (mType === "image" && showPath && project) {
        const hostNow = (window.MTDirector && typeof window.MTDirector.getHostCtx === "function") ? window.MTDirector.getHostCtx() : null;
        const liveProj = (hostNow && hostNow.project) || project;
        const refB = el("button", "dr-btn sm cyan", "✨ 图像精修");
        refB.type = "button";
        refB.dataset.mpvImageRefine = "1";
        refB.title = "使用支持图生图（I2I）的本地/云端模型精修当前图像，产物作为新备选图加入该素材";
        const syncRefBtn = () => {
          const running = hasActiveImageRefineJob(liveProj && liveProj.id, it.assetId || "", showPath);
          refB.classList.toggle("is-generating", running);
          refB.textContent = running ? "✨ 精修中…" : "✨ 图像精修";
        };
        syncRefBtn();
        refB.onclick = () => {
          openImageRefineModal({
            imagePath: showPath,
            project: liveProj,
            assetId: it.assetId || "",
            chapterId: it.chapterId || "",
            scope: it.scope || "",
            refId: it.refId || "",
            notify,
            onRefined: (res) => {
              const added = res && Array.isArray(res.paths) ? res.paths : [];
              added.forEach((np, ni) => {
                const already = items.some((x) => x && normVidVerKey(x.path) === normVidVerKey(np));
                if (!already) {
                  items.push({
                    id: `refine_${Date.now()}_${ni}`,
                    path: np,
                    name: `${it.name || "图像"} · 精修`,
                    mediaType: "image",
                    assetId: (res && res.assetId) || it.assetId || "",
                    chapterId: (res && res.chapterId) || it.chapterId || "",
                    scope: (res && res.scope) || it.scope || "",
                    isPrimary: false,
                    promptInfo: {
                      prompt: (res && res.addedRefs && res.addedRefs[ni] && res.addedRefs[ni].prompt) || "",
                      model: (res && res.model) || "",
                      source: "图像精修备选",
                    },
                  });
                }
              });
              if (mpvState) renderCurrent();
            },
          });
        };
        ftActs.appendChild(refB);
      }
      if (mType === "video" && showPath && project && C() && typeof C().resolveVideoFixTarget === "function") {
        const hostNow = (window.MTDirector && typeof window.MTDirector.getHostCtx === "function") ? window.MTDirector.getHostCtx() : null;
        const liveProj = (hostNow && hostNow.project) || project;
        const fixTarget = C().resolveVideoFixTarget(liveProj, {
          videoPath: showPath,
          shotId: it.shotId || "",
          takeId: it.takeId || "",
          assetId: it.assetId || "",
          chapterId: it.chapterId || "",
        });
        if (fixTarget) {
          const savedFix = liveProj.videoFixConfigs && liveProj.videoFixConfigs[fixTarget.key];
          const hasSavedFix = !!(savedFix && (String(savedFix.prompt || "").trim() || (Array.isArray(savedFix.refs) && savedFix.refs.length > 0)));
          const fixB = el("button", "dr-btn sm cyan", hasSavedFix ? "✎ 视频修复 · 已配" : "✎ 视频修复");
          fixB.type = "button";
          fixB.dataset.mpvVideoFix = "1";
          fixB.title = "编辑持久化视频修复参数（提示词/参考图/音频/模型），生成产物作为 fix 备选保存";
          fixB.onclick = () => {
            const mediaNode = mpvState && mpvState.mediaEl;
            const liveMeta = (mediaNode && mediaNode.tagName === "VIDEO")
              ? {
                  width: Number(mediaNode.videoWidth) || 0,
                  height: Number(mediaNode.videoHeight) || 0,
                  durationSec: Number.isFinite(mediaNode.duration) && mediaNode.duration > 0 ? mediaNode.duration : 0,
                }
              : null;
            openVideoFixModal({
              videoPath: showPath,
              target: fixTarget,
              videoMeta: liveMeta,
              onCommitted: (res) => {
                if (res && Array.isArray(res.versions) && res.versions.length) {
                  it.versions = res.versions;
                }
                if (res && res.path) activeVerPath = res.path;
                if (mpvState) renderCurrent();
              },
              onSaved: () => {
                if (mpvState) renderCurrent();
              },
            });
          };
          ftActs.appendChild(fixB);

          // Quick adopt button when viewing a non-selected / non-primary version (e.g. a fix candidate)
          const curNorm = normVidVerKey(showPath);
          const curVerObj = vers.find((v) => v && normVidVerKey(v.path) === curNorm) || null;
          if (fixTarget.kind === "take" && fixTarget.shot && curVerObj && curVerObj.takeId && fixTarget.shot.selectedTakeId !== curVerObj.takeId) {
            const adoptB = el("button", "dr-btn sm pri", "✓ 采用此版本");
            adoptB.type = "button";
            adoptB.title = "将当前预览版本设为该镜头采用的 Take";
            adoptB.onclick = () => {
              const h = (window.MTDirector && typeof window.MTDirector.getHostCtx === "function") ? window.MTDirector.getHostCtx() : null;
              if (!h) return;
              const sh = fixTarget.shot;
              sh.selectedTakeId = curVerObj.takeId;
              (sh.takes || []).forEach((t) => { if (t) t.status = t.id === curVerObj.takeId ? "selected" : "candidate"; });
              if (curVerObj.path && fixTarget.chapter && typeof C().upsertShotVideoClipOnTimeline === "function") {
                const tk = (sh.takes || []).find((t) => t && t.id === curVerObj.takeId);
                if (tk) C().upsertShotVideoClipOnTimeline(fixTarget.chapter, sh, h.project, { take: tk });
              }
              h.saveProject();
              h.rerender();
              if (mpvState) renderCurrent();
              notify(`已采用版本「${curVerObj.label || "所选版本"}」`, "ok");
            };
            ftActs.appendChild(adoptB);
          } else if (fixTarget.kind === "asset" && fixTarget.asset && curNorm && normVidVerKey(fixTarget.asset.mediaPath) !== curNorm) {
            const adoptB = el("button", "dr-btn sm pri", "✓ 设为默认");
            adoptB.type = "button";
            adoptB.title = "将当前预览版本设为该视频素材的默认显示文件";
            adoptB.onclick = () => {
              const h = (window.MTDirector && typeof window.MTDirector.getHostCtx === "function") ? window.MTDirector.getHostCtx() : null;
              if (!h) return;
              const ast = fixTarget.asset;
              if (!Array.isArray(ast.refGallery)) ast.refGallery = [];
              if (ast.mediaPath && !ast.refGallery.some((g) => g && normVidVerKey(g.path) === normVidVerKey(ast.mediaPath))) {
                ast.refGallery.push({ id: C().uid("ref"), path: ast.mediaPath, role: "original", label: "原版", isPrimary: false });
              }
              ast.refGallery.forEach((g) => { if (g) g.isPrimary = false; });
              const hit = ast.refGallery.find((g) => g && normVidVerKey(g.path) === curNorm);
              if (hit) hit.isPrimary = true;
              else ast.refGallery.push({ id: C().uid("rg_fix"), path: showPath, role: (curVerObj && curVerObj.isFix) ? "fix" : "original", label: (curVerObj && curVerObj.label) || "所选版本", isPrimary: true });
              ast.mediaPath = showPath;
              ast.rev = (Number(ast.rev) || 1) + 1;
              C().syncAssetRefFields(ast);
              h.saveProject();
              h.rerender();
              if (mpvState) renderCurrent();
              notify(`已设为默认「${(curVerObj && curVerObj.label) || "所选版本"}」`, "ok");
            };
            ftActs.appendChild(adoptB);
          }
        }
      }
      if (typeof it.onPublish === "function") {
        const pubB = el("button", "dr-btn sm", "↑ 上传展示区");
        pubB.type = "button";
        pubB.onclick = () => it.onPublish(it, curIdx);
        ftActs.appendChild(pubB);
      }
      if (showPath) {
        const revB = el("button", "dr-btn sm", "📂 打开位置");
        revB.type = "button";
        revB.onclick = () => revealFileInExplorer(showPath, notify);
        ftActs.appendChild(revB);
      }
      if (typeof it.onDelete === "function") {
        const delB = el("button", "dr-btn sm bad", `🗑 ${it.deleteLabel || "删除"}`);
        delB.type = "button";
        delB.dataset.mpvDelete = "1";
        delB.title = `${it.deleteLabel || "删除"} (Delete)`;
        delB.onclick = () => { void doDeleteCurrent(); };
        ftActs.appendChild(delB);
      }
    };

    const onKeyDown = (ev) => {
      if (!mpvState) return;
      const t = ev.target;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      const topModals = document.querySelectorAll(".dr-modal-mask");
      for (const m of topModals) {
        const z = Number(window.getComputedStyle(m).zIndex) || 0;
        if (z > 10025) return;
      }
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        if (isFullscreen) setFullscreen(false);
        else closeDirectorPreview();
      } else if (ev.key === "ArrowLeft") {
        ev.preventDefault();
        ev.stopPropagation();
        goStep(-1);
      } else if (ev.key === "ArrowRight") {
        ev.preventDefault();
        ev.stopPropagation();
        goStep(1);
      } else if (ev.key === "Delete") {
        const it = items[curIdx];
        if (it && typeof it.onDelete === "function") {
          ev.preventDefault();
          ev.stopPropagation();
          void doDeleteCurrent();
        }
      }
    };

    const onResize = () => requestAnimationFrame(syncPromptHeight);
    let ro = null;
    if (typeof ResizeObserver === "function") {
      ro = new ResizeObserver(() => requestAnimationFrame(syncPromptHeight));
      ro.observe(mediaBox);
    }

    const onRefineEv = () => {
      if (!mpvState) return;
      const btn = ftActs.querySelector("[data-mpv-image-refine]");
      if (!btn) return;
      const curItem = items[curIdx];
      if (!curItem) return;
      const showP = activeVerPath || String(curItem.path || "").trim();
      const running = hasActiveImageRefineJob(project && project.id, curItem.assetId || "", showP);
      btn.classList.toggle("is-generating", running);
      btn.textContent = running ? "✨ 精修中…" : "✨ 图像精修";
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("resize", onResize);
    window.addEventListener("mtnode:director-image-refine", onRefineEv);

    mpvState = { mask, mediaEl: null, onKeyDown, onResize, onRefineEv, ro };
    renderCurrent();
    return true;
  }

  async function peekMediaFile(filePath, project, notify, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    if (Array.isArray(o.items) && o.items.length > 0) {
      return openDirectorPreview(Object.assign({}, o, { project, notify }));
    }
    const raw = String(filePath || "").trim();
    if (!raw) {
      notify && notify("暂无可预览的本地文件", "warn");
      return false;
    }
    const mType = detectMediaTypeOf(raw, o.mediaType);
    if (mType) {
      return openDirectorPreview(Object.assign({}, o, {
        path: raw,
        mediaType: mType,
        project,
        notify,
      }));
    }
    if (typeof openFilePeek !== "function") {
      notify && notify("文件预览面板未就绪", "warn");
      return false;
    }
    const baseDir = (project && project.workDir) || "";
    const peekOpts = Object.assign({}, baseDir ? { base: baseDir } : {}, o);
    try {
      if (openFilePeek(raw, Object.keys(peekOpts).length ? peekOpts : undefined)) return true;
    } catch (_) {}
    if (project && project.id && typeof api().directorResolveFile === "function") {
      try {
        const res = await api().directorResolveFile({ projectId: project.id, path: raw });
        if (res && res.ok && res.path && openFilePeek(res.path, Object.keys(peekOpts).length ? peekOpts : undefined)) {
          return true;
        }
      } catch (_) {}
    }
    notify && notify("无法打开预览：未找到本地文件", "warn");
    return false;
  }

  function drawMiniWaveCanvas(canvasEl, peaks) {
    if (!canvasEl || !peaks || !peaks.length) return;
    const w = Math.max(40, Math.round(canvasEl.clientWidth || 100));
    const h = Math.max(24, Math.round(canvasEl.clientHeight || 68));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvasEl.width = Math.round(w * dpr);
    canvasEl.height = Math.round(h * dpr);
    const g = canvasEl.getContext("2d");
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    const cs = getComputedStyle(document.documentElement);
    const color = (cs.getPropertyValue("--green") || cs.getPropertyValue("--cyan") || "#5fd68a").trim();
    const bars = Math.max(16, Math.min(48, Math.floor(w / 3)));
    const bw = w / bars;
    const barW = Math.max(1.2, bw * 0.58);
    const step = peaks.length / bars;
    const mid = h / 2;
    const maxAmp = Math.max(4, mid - 8);
    g.fillStyle = color;
    for (let i = 0; i < bars; i++) {
      const idx = Math.min(peaks.length - 1, Math.floor(i * step));
      const amp = Math.max(2, (Number(peaks[idx]) || 0) * maxAmp);
      g.fillRect(i * bw + (bw - barW) / 2, mid - amp, barW, amp * 2);
    }
  }

  function escHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function safeMdEscape(text) {
    return String(text == null ? "" : text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/"/g, "&quot;")
      .split(/\r?\n/)
      .map((line) => {
        const m = /^([ \t]*(?:>[ \t]?)+)([\s\S]*)$/.exec(line);
        if (m) return m[1] + m[2].replace(/>/g, "&gt;");
        return line.replace(/>/g, "&gt;");
      })
      .join("\n");
  }

  function decodeHtmlEntities(s) {
    return String(s == null ? "" : s)
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&#x27;/gi, "'")
      .replace(/&amp;/g, "&");
  }

  const FILE_EXT_RE_STR = "md|markdown|txt|png|jpe?g|webp|gif|bmp|svg|avif|mp4|mov|webm|mkv|avi|m4v|wav|mp3|flac|aac|ogg|json|bjson|ya?ml|py|js|mjs|cjs|ts|tsx|jsx|ps1|sh|cmd|bat|pdf|srt|edl|fcpxml|otio|csv";
  const INLINE_FILE_EXACT_RE = new RegExp(`^(?:[A-Za-z]:[\\\\/]|\\.{0,2}[\\\\/])?[\\w\\u4e00-\\u9fa5. \\/-]+\\.(?:${FILE_EXT_RE_STR})$`, "i");
  const BARE_FILE_TOKEN_RE = new RegExp(`(^|[^\\w/\\\\:@.-])((?:[A-Za-z]:[\\\\/]|\\.{1,2}[\\\\/])?(?:[\\w\\u4e00-\\u9fa5.-]+[\\\\/])*[\\w\\u4e00-\\u9fa5-]+\\.(?:${FILE_EXT_RE_STR}))(?=$|[^\\w.-])`, "gi");

  function preserveFileLinksInMd(raw) {
    const items = [];
    const lines = String(raw == null ? "" : raw).split(/\r?\n/);
    let inFence = false;
    const out = lines.map((line) => {
      if (/^\s*```/.test(line)) { inFence = !inFence; return line; }
      if (inFence) return line;
      return line.replace(/(!?)\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (full, bang, label, target) => {
        if (bang === "!") return full;
        const tgt = String(target || "").trim();
        if (/^(?:https?:|mailto:|#)/i.test(tgt)) return full;
        const isFile = /^file:\/\//i.test(tgt) || INLINE_FILE_EXACT_RE.test(tgt.split("#")[0].split("?")[0]);
        if (!isFile) return full;
        const idx = items.length;
        items.push({ label, target: tgt });
        return `\uE030DRFL${idx}\uE031`;
      });
    });
    return { md: out.join("\n"), items };
  }

  function restoreFileLinksInHtml(html, items) {
    if (!items || !items.length) return html;
    return String(html || "").replace(/\uE030DRFL(\d+)\uE031/g, (_m, idx) => {
      const it = items[Number(idx)];
      if (!it) return "";
      const refEsc = escHtml(it.target);
      return `<a href="#" class="dr-file-link" data-file-ref="${refEsc}" data-md-href="${refEsc}" title="点击在右侧预览：${refEsc}">${escHtml(it.label)}</a>`;
    });
  }

  function renderPeleDiagrams(html, editable) {
    if (!window.MTPele || typeof window.MTPele.render !== "function") return html;
    const ceAttr = editable ? ' contenteditable="false"' : "";
    let out = String(html || "").replace(
      /<pre><code class="language-(mermaid|pele|flowchart)">([\s\S]*?)<\/code><\/pre>/gi,
      (all, lang, code) => {
        const src = decodeHtmlEntities(code).trim();
        try {
          const r = window.MTPele.render(src);
          if (r && r.svg) {
            return `<div class="dr-pele" data-dr-pele-lang="${escHtml(lang.toLowerCase())}" data-dr-pele-src="${escHtml(src)}"${ceAttr} title="点击放大查看图示">${r.svg}</div>`;
          }
        } catch (_) {}
        return all;
      },
    );
    out = out.replace(
      /<pre><code>([\s\S]*?)<\/code><\/pre>/gi,
      (all, code) => {
        const src = decodeHtmlEntities(code).trim();
        const firstLine = src.split(/\r?\n/).map((l) => l.trim()).find(Boolean) || "";
        if (!/^(?:flowchart|graph|sequenceDiagram|mindmap)\b/i.test(firstLine)) return all;
        try {
          const r = window.MTPele.render(src);
          if (r && r.svg) {
            return `<div class="dr-pele" data-dr-pele-lang="mermaid" data-dr-pele-src="${escHtml(src)}"${ceAttr} title="点击放大查看图示">${r.svg}</div>`;
          }
        } catch (_) {}
        return all;
      },
    );
    return out;
  }

  function linkifyDirectorFiles(html) {
    let out = String(html || "");
    // 1. 行内 <code>文件名</code>（不在 <pre> 或 <a> 内）
    const chunks = [];
    let skipDepth = 0;
    const parts = out.split(/(<pre\b[^>]*>|<\/pre>|<a\b[^>]*>|<\/a>|<svg\b[^>]*>|<\/svg>)/gi);
    for (let i = 0; i < parts.length; i++) {
      const seg = parts[i];
      if (/^<(?:pre|a|svg)\b/i.test(seg)) { skipDepth++; chunks.push(seg); continue; }
      if (/^<\/(?:pre|a|svg)>/i.test(seg)) { skipDepth = Math.max(0, skipDepth - 1); chunks.push(seg); continue; }
      if (skipDepth > 0) { chunks.push(seg); continue; }
      let s = seg.replace(/<code>([^<]+)<\/code>/gi, (all, inner) => {
        const txt = decodeHtmlEntities(inner).trim();
        if (!txt || /\s{2,}/.test(txt) || /^https?:/i.test(txt)) return all;
        if (!INLINE_FILE_EXACT_RE.test(txt)) return all;
        if (/^v?\d+\.\d+\.\d+$/i.test(txt)) return all;
        const refEsc = escHtml(txt);
        return `<a href="#" class="dr-file-link is-code" data-file-ref="${refEsc}" data-was-code="1" title="点击在右侧预览：${refEsc}"><code>${inner}</code></a>`;
      });
      // 2. 正文纯文本中的裸文件名 / 路径（跳过标签与 <code> 内容）
      let inCode = false;
      const subParts = s.split(/(<[^>]+>)/g);
      for (let j = 0; j < subParts.length; j++) {
        const sp = subParts[j];
        if (!sp) continue;
        if (sp.charAt(0) === "<") {
          if (/^<code\b/i.test(sp)) inCode = true;
          else if (/^<\/code>/i.test(sp)) inCode = false;
          continue;
        }
        if (inCode) continue;
        subParts[j] = sp.replace(BARE_FILE_TOKEN_RE, (m, lead, fn) => {
          if (/^v?\d+\.\d+\.\d+$/i.test(fn)) return m;
          if (/^\d+\.\d+\.(?:md|txt)$/i.test(fn)) return m;
          if (/\.\.\./.test(fn) || /\.\./.test(fn)) return m;
          const refDec = decodeHtmlEntities(fn);
          const refEsc = escHtml(refDec);
          return `${lead}<a href="#" class="dr-file-link" data-file-ref="${refEsc}" title="点击在右侧预览：${refEsc}">${fn}</a>`;
        });
      }
      chunks.push(subParts.join(""));
    }
    return chunks.join("");
  }

  function renderMdHtml(raw, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const s = String(raw == null ? "" : raw);
    if (!s.trim()) return "";
    const picked = preserveFileLinksInMd(s);
    let html = "";
    if (window.MTRender && typeof window.MTRender.toHtml === "function") {
      try {
        html = window.MTRender.toHtml(picked.md, {
          fileUrl: mediaUrlOf,
          escapeHtml: safeMdEscape,
        });
      } catch (_) {}
    }
    if (!html && typeof renderMarkdown === "function") {
      try { html = renderMarkdown(picked.md); } catch (_) {}
    }
    if (!html && typeof mdToRichHtml === "function") {
      try { html = mdToRichHtml(picked.md); } catch (_) {}
    }
    if (!html) html = "<pre>" + escHtml(s) + "</pre>";
    html = restoreFileLinksInHtml(html, picked.items);
    html = renderPeleDiagrams(html, !!o.editable);
    html = linkifyDirectorFiles(html);
    return html;
  }

  async function openDirectorFileRef(ref, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const workId = (o.project && o.project.id) || o.workId || "";
    const notifyFn = typeof o.notify === "function" ? o.notify : () => {};
    if (!ref) return;
    let abs = "";
    if (api().directorResolveFile) {
      try {
        const r = await api().directorResolveFile({ workId, ref });
        if (r && r.ok && r.path) abs = r.path;
        else {
          notifyFn((r && r.error) || `未找到文件：${ref}`, "warn");
          return;
        }
      } catch (e) {
        notifyFn(`解析文件失败：${(e && e.message) || e}`, "err");
        return;
      }
    } else if (/^[A-Za-z]:[\\/]|^file:/i.test(ref)) {
      abs = ref.replace(/^file:\/\/\/?/i, "");
    }
    if (!abs) {
      notifyFn(`未找到文件：${ref}`, "warn");
      return;
    }
    if (typeof window.openFilePeek === "function") {
      window.openFilePeek(abs, { mode: "read" });
    } else {
      notifyFn(`右侧预览组件不可用：${abs}`, "warn");
    }
  }

  function wirePreviewMediaAndLinks(root, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    if (!root) return;
    root.querySelectorAll("img").forEach((im) => {
      im.loading = "lazy";
      im.decoding = "async";
      im.onerror = () => {
        if (im.dataset.fb) { im.style.display = "none"; return; }
        im.dataset.fb = "1";
        im.style.display = "none";
      };
    });
    root.querySelectorAll(".dr-pele").forEach((box) => {
      box.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        const svgEl = box.querySelector("svg");
        if (!svgEl || typeof o.openModal !== "function") return;
        const rawSrc = box.getAttribute("data-dr-pele-src") || "";
        const firstLine = rawSrc.split(/\r?\n/).map((l) => l.trim()).find(Boolean) || "";
        const isFlow = /^(?:flowchart|graph)\b/i.test(firstLine);
        const srcOrientM = /^(?:flowchart|graph)\s+(TD|TB|LR|RL|BT)\b/i.exec(firstLine);
        const origOrient = srcOrientM ? srcOrientM[1].toUpperCase() : "TD";
        let orient = isFlow && (origOrient === "LR" || origOrient === "RL") ? "TD" : origOrient;
        let scale = 1.0;
        let baseW = 640;

        const wrap = el("div", "dr-pele-zoom");
        const bar = el("div", "dr-pele-zoom-bar");
        const leftG = el("div", "dr-row-nw");
        const rightG = el("div", "dr-row-nw");
        const stage = el("div", "dr-pele-zoom-stage");
        const pctLbl = el("span", "dr-mono dr-mu", "100%");
        pctLbl.style.minWidth = "44px";
        pctLbl.style.textAlign = "center";

        const applyScale = () => {
          const cur = stage.querySelector("svg");
          if (cur && baseW > 0) {
            cur.style.width = `${Math.round(baseW * scale)}px`;
            cur.style.height = "auto";
          }
          pctLbl.textContent = `${Math.round(scale * 100)}%`;
        };

        const renderZoomSvg = () => {
          if (rawSrc && window.MTPele && typeof window.MTPele.render === "function") {
            let srcNow = rawSrc;
            if (isFlow) {
              if (/^(?:flowchart|graph)\s+(?:TD|TB|LR|RL|BT)\b/im.test(srcNow)) {
                srcNow = srcNow.replace(/^(flowchart|graph)\s+(?:TD|TB|LR|RL|BT)\b/im, `$1 ${orient}`);
              } else {
                srcNow = srcNow.replace(/^(flowchart|graph)\b/im, `$1 ${orient}`);
              }
            }
            const r = window.MTPele.render(srcNow);
            if (r && r.svg) {
              stage.innerHTML = r.svg;
              baseW = Math.max(240, Number(r.width) || 640);
              applyScale();
              return;
            }
          }
          stage.innerHTML = svgEl.outerHTML;
          baseW = Math.max(240, Number(svgEl.getAttribute("width")) || 640);
          applyScale();
        };

        if (isFlow) {
          const seg = el("div", "dr-seg");
          const bTd = el("button", orient === "TD" ? "on" : "", "竖式 (TD)");
          const bLr = el("button", orient === "LR" ? "on" : "", "横式 (LR)");
          bTd.type = "button";
          bLr.type = "button";
          bTd.onclick = () => { orient = "TD"; bTd.classList.add("on"); bLr.classList.remove("on"); renderZoomSvg(); };
          bLr.onclick = () => { orient = "LR"; bLr.classList.add("on"); bTd.classList.remove("on"); renderZoomSvg(); };
          seg.append(bTd, bLr);
          leftG.appendChild(seg);
        }

        const zOut = el("button", "dr-btn xs", "−");
        const zIn = el("button", "dr-btn xs", "+");
        const zFit = el("button", "dr-btn xs", "适应");
        zOut.type = zIn.type = zFit.type = "button";
        zOut.onclick = () => { scale = Math.max(0.4, Math.round((scale - 0.2) * 10) / 10); applyScale(); };
        zIn.onclick = () => { scale = Math.min(2.8, Math.round((scale + 0.2) * 10) / 10); applyScale(); };
        zFit.onclick = () => {
          const availW = Math.max(300, (stage.clientWidth || 720) - 36);
          scale = Math.max(0.4, Math.min(1.6, Math.round((availW / baseW) * 100) / 100));
          applyScale();
        };
        rightG.append(zOut, pctLbl, zIn, zFit);
        bar.append(leftG, rightG);
        wrap.append(bar, stage);
        renderZoomSvg();

        o.openModal("流程图大图预览", wrap, [{ label: "关闭", primary: true, onClick: o.closeModal }], {
          wide: true,
          width: "min(1080px, 94vw)",
          height: "min(84vh, 780px)",
        });
      });
    });
    root.querySelectorAll("a").forEach((a) => {
      a.addEventListener("click", (ev) => {
        const fileRef = a.getAttribute("data-file-ref");
        if (fileRef) {
          ev.preventDefault();
          ev.stopPropagation();
          openDirectorFileRef(fileRef, o);
          return;
        }
        const href = String(a.getAttribute("href") || "").trim();
        if (!href || href === "#" || href.charAt(0) === "#") {
          ev.preventDefault();
          return;
        }
        ev.preventDefault();
        if (/^https?:/i.test(href) && typeof api().openExternal === "function") {
          api().openExternal(href);
        }
      });
    });
  }

  function renderMarkdownPreview(raw, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const div = el("div", "dr-md-view md" + (o.compact ? " dr-md-compact" : ""));
    const s = String(raw == null ? "" : raw);
    if (!s.trim()) {
      div.appendChild(el("div", "dr-mu", o.placeholder || "（尚未填写内容）"));
      return div;
    }
    div.innerHTML = renderMdHtml(s, { editable: false });
    wirePreviewMediaAndLinks(div, o);
    return div;
  }

  function createMarkdownEditor(opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    let mode = o.defaultMode === "source" ? "source" : "rich";
    let raw = String(o.value == null ? "" : o.value);
    let dirty = false;
    let syncTimer = 0;
    let richEl = null;
    let srcEl = null;

    const wrap = el("div", "dr-md-editor" + (o.flex ? " is-flex" : ""));
    const bar = el("div", "dr-md-bar");
    const tools = el("div", "dr-md-tools");
    const right = el("div", "dr-row-nw");
    if (o.extraRightEl) right.appendChild(o.extraRightEl);

    const seg = el("div", "dr-seg");
    const bRich = el("button", "", "Markdown");
    const bSrc = el("button", "", "源码");
    bRich.type = "button";
    bSrc.type = "button";
    bRich.title = "所见即所得 Markdown 编辑（默认）";
    bSrc.title = "切换到原始 Markdown 源码修改";
    seg.append(bRich, bSrc);
    right.appendChild(seg);
    bar.append(tools, right);

    const body = el("div", "dr-md-body");
    wrap.append(bar, body);

    const clearSyncTimer = () => {
      if (syncTimer) { clearTimeout(syncTimer); syncTimer = 0; }
    };

    const emitChange = (val) => {
      if (typeof o.onChange === "function") o.onChange(val);
    };

    const readRichMarkdown = () => {
      if (!richEl || !dirty) return raw;
      const htmlNow = String(richEl.innerHTML || "").trim();
      const textNow = String(richEl.textContent || "").trim();
      if (!textNow && !/<(?:img|hr|table|pre|svg)\b/i.test(htmlNow)) return "";
      if (typeof richToMarkdown === "function") {
        try {
          const clone = richEl.cloneNode(true);
          clone.querySelectorAll("[data-dr-pele-src]").forEach((node) => {
            const lang = node.getAttribute("data-dr-pele-lang") || "mermaid";
            const src = node.getAttribute("data-dr-pele-src") || "";
            const pre = document.createElement("pre");
            const code = document.createElement("code");
            code.className = "language-" + lang;
            code.textContent = src;
            pre.appendChild(code);
            node.replaceWith(pre);
          });
          clone.querySelectorAll("a.dr-file-link").forEach((a) => {
            const mdHref = a.getAttribute("data-md-href");
            if (mdHref) {
              a.setAttribute("href", mdHref);
              a.removeAttribute("data-file-ref");
              a.removeAttribute("data-md-href");
            } else if (a.getAttribute("data-was-code") === "1") {
              const code = a.querySelector("code");
              if (code) a.replaceWith(code);
              else a.replaceWith(document.createTextNode(a.textContent || ""));
            } else {
              a.replaceWith(document.createTextNode(a.textContent || ""));
            }
          });
          const md = richToMarkdown(clone);
          if (md != null) return String(md);
        } catch (_) {}
      }
      return String(richEl.innerText || "");
    };

    const flushRich = () => {
      clearSyncTimer();
      if (mode === "rich" && richEl && dirty) {
        raw = readRichMarkdown();
        emitChange(raw);
      }
    };

    const markRichDirty = () => {
      dirty = true;
      clearSyncTimer();
      syncTimer = setTimeout(() => {
        syncTimer = 0;
        if (mode === "rich" && richEl) {
          raw = readRichMarkdown();
          emitChange(raw);
        }
      }, 160);
    };

    const wrapSelectionTag = (tag) => {
      if (!richEl) return;
      const sel = window.getSelection();
      if (!sel || !sel.rangeCount || !richEl.contains(sel.anchorNode)) return;
      const r = sel.getRangeAt(0);
      const node = document.createElement(tag);
      node.appendChild(r.extractContents());
      if (!node.textContent) node.textContent = "code";
      r.insertNode(node);
      r.setStartAfter(node);
      r.collapse(true);
      sel.removeAllRanges();
      sel.addRange(r);
      markRichDirty();
    };

    const insertCodeBlock = () => {
      if (!richEl) return;
      const sel = window.getSelection();
      const txt = sel && sel.rangeCount && richEl.contains(sel.anchorNode) ? sel.toString() : "";
      const html = `<pre><code>${escHtml(txt || "代码")}</code></pre><p><br></p>`;
      const frag = document.createRange().createContextualFragment(html);
      const last = frag.lastChild;
      if (sel && sel.rangeCount && richEl.contains(sel.anchorNode)) {
        const r = sel.getRangeAt(0);
        r.deleteContents();
        r.insertNode(frag);
        if (last) {
          const nr = document.createRange();
          nr.setStart(last, 0);
          nr.collapse(true);
          sel.removeAllRanges();
          sel.addRange(nr);
        }
      } else {
        richEl.appendChild(frag);
      }
      markRichDirty();
    };

    const execRich = (action) => {
      if (!richEl) return;
      try { richEl.focus(); } catch (_) {}
      const cmd = (c, v) => {
        try { document.execCommand(c, false, v); } catch (_) {}
        markRichDirty();
      };
      switch (action) {
        case "h1":
        case "h2":
        case "h3": return cmd("formatBlock", action);
        case "p": return cmd("formatBlock", "p");
        case "bold": return cmd("bold");
        case "italic": return cmd("italic");
        case "strike": return cmd("strikeThrough");
        case "quote": return cmd("formatBlock", "blockquote");
        case "ul": return cmd("insertUnorderedList");
        case "ol": return cmd("insertOrderedList");
        case "inlineCode": return wrapSelectionTag("code");
        case "code": return insertCodeBlock();
        case "undo": return cmd("undo");
        case "redo": return cmd("redo");
      }
    };

    const mkTool = (act, label, title, html) => {
      const b = el("button", "rv-tool");
      b.type = "button";
      b.title = title || label;
      if (html) b.innerHTML = html;
      else b.textContent = label;
      b.addEventListener("mousedown", (ev) => ev.preventDefault());
      b.onclick = (ev) => { ev.preventDefault(); ev.stopPropagation(); execRich(act); };
      tools.appendChild(b);
    };
    const mkSep = () => tools.appendChild(el("i", "rv-tool-sep"));

    mkTool("h1", "H1", "一级标题");
    mkTool("h2", "H2", "二级标题");
    mkTool("h3", "H3", "三级标题");
    mkTool("p", "¶", "正文段落");
    mkSep();
    mkTool("bold", "B", "加粗", "<b>B</b>");
    mkTool("italic", "I", "斜体", "<i>I</i>");
    mkTool("strike", "S", "删除线", "<s>S</s>");
    mkTool("quote", "❝", "引用");
    mkSep();
    mkTool("ul", "•≡", "无序列表");
    mkTool("ol", "1.", "有序列表");
    mkSep();
    mkTool("inlineCode", "⟨⟩", "行内代码");
    mkTool("code", "{;}", "代码块");
    mkSep();
    mkTool("undo", "↶", "撤销");
    mkTool("redo", "↷", "重做");

    const renderSurface = (autoFocus) => {
      clearSyncTimer();
      body.innerHTML = "";
      richEl = null;
      srcEl = null;
      bRich.classList.toggle("on", mode === "rich");
      bSrc.classList.toggle("on", mode === "source");
      tools.style.display = mode === "rich" ? "flex" : "none";

      if (mode === "source") {
        const ta = el("textarea", "dr-textarea dr-mono dr-md-src");
        ta.spellcheck = false;
        ta.placeholder = o.placeholder || "在此输入 Markdown 源码…";
        if (!o.flex && o.minHeight) ta.style.minHeight = `${o.minHeight}px`;
        ta.value = raw;
        if (window.MTMdEdit && typeof window.MTMdEdit.bindSource === "function") {
          try { window.MTMdEdit.bindSource(ta); } catch (_) {}
        }
        ta.addEventListener("input", () => {
          raw = ta.value;
          dirty = true;
          emitChange(raw);
        });
        body.appendChild(ta);
        srcEl = ta;
        if (autoFocus) { try { ta.focus(); } catch (_) {} }
      } else {
        const ed = el("div", "dr-md-rich dr-md-view md");
        ed.contentEditable = "true";
        ed.spellcheck = false;
        ed.setAttribute("role", "textbox");
        ed.setAttribute("aria-multiline", "true");
        ed.setAttribute("data-placeholder", o.placeholder || "在此直接编辑 Markdown 内容…");
        if (!o.flex && o.minHeight) ed.style.minHeight = `${o.minHeight}px`;
        ed.innerHTML = renderMdHtml(raw, { editable: true }) || "<p><br></p>";
        wirePreviewMediaAndLinks(ed, o);
        if (window.MTMdEdit && typeof window.MTMdEdit.bindRich === "function") {
          try { window.MTMdEdit.bindRich(ed); } catch (_) {}
        }
        ed.addEventListener("paste", (ev) => {
          if (ev.__mtMdPaste) return;
          const dt = ev.clipboardData;
          const t = dt ? dt.getData("text/plain") : "";
          if (!t) return;
          ev.preventDefault();
          try { document.execCommand("insertText", false, t); } catch (_) {}
          markRichDirty();
        });
        ed.addEventListener("input", markRichDirty);
        ed.addEventListener("blur", flushRich);
        body.appendChild(ed);
        richEl = ed;
        if (autoFocus) { try { ed.focus(); } catch (_) {} }
      }
    };

    const getValue = () => {
      if (mode === "source" && srcEl) {
        raw = srcEl.value;
        return raw;
      }
      if (mode === "rich" && richEl && dirty) {
        raw = readRichMarkdown();
      }
      return raw;
    };

    const setValue = (nextMd) => {
      clearSyncTimer();
      raw = String(nextMd == null ? "" : nextMd);
      dirty = false;
      renderSurface(false);
    };

    const setMode = (nextMode) => {
      const target = nextMode === "source" ? "source" : "rich";
      if (target === mode) return;
      raw = getValue();
      mode = target;
      dirty = false;
      renderSurface(true);
      if (typeof o.onModeChange === "function") o.onModeChange(mode);
    };

    bRich.onclick = () => setMode("rich");
    bSrc.onclick = () => setMode("source");
    renderSurface(false);

    return {
      el: wrap,
      getValue,
      setValue,
      getMode: () => mode,
      setMode,
    };
  }

  async function publishToShowcase(opts, notify) {
    const o = opts && typeof opts === "object" ? opts : {};
    const say = typeof notify === "function" ? notify : () => {};
    if (!window.MTShowcase || typeof window.MTShowcase.openPublishFromMedia !== "function") {
      say("展示区模块未就绪", "err");
      return { ok: false };
    }
    const mediaType = String(o.mediaType || "image").toLowerCase();
    const asset = o.asset || null;
    const refItem = o.refItem || null;
    const shot = o.shot || null;
    const take = o.take || null;
    const entry = o.entry || null;
    const project = o.project || null;

    let filePath = String(o.filePath || "").trim();
    if (!filePath && take && take.path) filePath = String(take.path).trim();
    if (!filePath && refItem && refItem.path) filePath = String(refItem.path).trim();
    if (!filePath && asset && asset.mediaPath) filePath = String(asset.mediaPath).trim();
    if (!filePath && asset) filePath = String(C().assetThumbPathOf(asset) || "").trim();
    if (!filePath) {
      say("当前条目没有可上传的媒体文件", "warn");
      return { ok: false };
    }

    let title = String(o.title || "").trim();
    let prompt = String(o.prompt || "").trim();
    let negativePrompt = String(o.negativePrompt || "").trim();
    let model = String(o.model || "").trim();
    let audioRole = "";
    const params = Object.assign({}, o.params || {});
    const refPaths = Array.isArray(o.refPaths) ? o.refPaths.slice() : [];

    if (mediaType === "image") {
      if (!title) title = String((refItem && refItem.label) || (asset && asset.name) || "").trim();
      const info = resolveAssetPromptInfo(asset, refItem, { includeBaseSpec: true });
      if (!prompt && info && info.prompt) prompt = info.prompt;
      if (!negativePrompt && info && info.negativePrompt) negativePrompt = info.negativePrompt;
      if (!model && info && (info.model || info.brand)) model = String(info.model || info.brand || "");
      if (!prompt) {
        try {
          const probed = await probeImagePrompt(filePath);
          if (probed && probed.hasPrompt) {
            prompt = String(probed.prompt || "").trim();
            if (!negativePrompt && probed.negativePrompt) negativePrompt = String(probed.negativePrompt).trim();
            if (!model && probed.model) model = String(probed.model).trim();
          }
        } catch (_) {}
      }
    } else if (mediaType === "audio") {
      const ap = (asset && asset.audioProfile) || {};
      audioRole = String(o.audioRole || ap.role || (asset ? C().audioRoleOfAsset(asset) : "voice") || "voice").toLowerCase();
      if (!title) title = String((refItem && refItem.label) || (asset && asset.name) || "").trim();
      if (!model) {
        model = String(ap.provider || "");
        if (asset && Array.isArray(asset.promptTargets) && asset.promptTargets.length) {
          const act = asset.promptTargets.find((t) => t && t.targetId === asset.activePromptTargetId && String(t.prompt || "").trim())
            || asset.promptTargets.find((t) => t && String(t.prompt || "").trim());
          if (act) {
            if (!prompt) prompt = String(act.prompt || "").trim();
            if (!model || model === "auto") model = String(act.label || act.targetId || "");
            if (!negativePrompt && act.negativePrompt) negativePrompt = String(act.negativePrompt).trim();
          }
        }
      }
      if (!prompt) {
        if (audioRole === "bgm" || audioRole === "music") {
          const parts = [];
          if (ap.styleTags) parts.push(`风格：${String(ap.styleTags).trim()}`);
          if (ap.lyrics) parts.push(String(ap.lyrics).trim());
          prompt = parts.join("\n").trim();
        } else {
          const parts = [];
          if (ap.instruction) parts.push(String(ap.instruction).trim());
          if (ap.sampleLine) parts.push(String(ap.sampleLine).trim());
          prompt = parts.join("\n").trim();
        }
      }
      if (!negativePrompt && ap.negativeTags) negativePrompt = String(ap.negativeTags).trim();
      if (ap.voicePresetId) params.voice = String(ap.voicePresetId);
      if (ap.durationSec) params.duration = Number(ap.durationSec);
      if (ap.bpm) params.bpm = Number(ap.bpm);
    } else if (mediaType === "video") {
      if (!title) {
        const sc = shot && shot.code ? shot.code : "";
        const st = shot && shot.title ? shot.title : "";
        title = [sc, st].filter(Boolean).join(" · ") || String((asset && asset.name) || "").trim();
      }
      if (!prompt && take && take.prompt) prompt = String(take.prompt).trim();
      if (!prompt && shot) {
        if (Array.isArray(shot.promptTargets) && shot.promptTargets.length) {
          const act = shot.promptTargets.find((t) => t && t.targetId === shot.activePromptTargetId && String(t.prompt || "").trim())
            || shot.promptTargets.find((t) => t && String(t.prompt || "").trim());
          if (act) {
            prompt = String(act.prompt || "").trim();
            if (!negativePrompt && act.negativePrompt) negativePrompt = String(act.negativePrompt).trim();
            if (!model) model = String(act.label || act.targetId || "");
          }
        }
        if (!prompt && shot.promptText) prompt = String(shot.promptText).trim();
        if (!negativePrompt && shot.negativePrompt) negativePrompt = String(shot.negativePrompt).trim();
      }
      if (!prompt && asset) {
        const info = resolveAssetPromptInfo(asset, refItem, { includeBaseSpec: true });
        if (info && info.prompt) prompt = info.prompt;
        if (!negativePrompt && info && info.negativePrompt) negativePrompt = info.negativePrompt;
        if (!model && info && (info.model || info.brand)) model = String(info.model || info.brand || "");
      }
      if (!model && take && take.model) model = String(take.model).trim();
      if (shot && shot.durationSec) params.duration = Number(shot.durationSec);
      if (shot && shot.videoNode && shot.videoNode.ratio) params.ratio = String(shot.videoNode.ratio);
      if (project && shot && Array.isArray(shot.refs) && !refPaths.length) {
        const allAssets = []
          .concat((project.global && Array.isArray(project.global.assets)) ? project.global.assets : [])
          .concat(entry && entry.chapterId ? (((project.chapters || []).find((c) => c.id === entry.chapterId) || {}).assets || []) : []);
        for (const rf of shot.refs) {
          if (!rf || !rf.assetId) continue;
          const hitA = allAssets.find((x) => x && x.id === rf.assetId);
          if (!hitA) continue;
          const rp = C().assetThumbPathOf(hitA);
          if (rp && /\.(png|jpe?g|webp|bmp)$/i.test(rp)) refPaths.push(rp);
          if (refPaths.length >= 4) break;
        }
      }
    }

    return await window.MTShowcase.openPublishFromMedia({
      mediaType,
      audioRole,
      filePath,
      title,
      prompt,
      negativePrompt,
      model,
      params,
      refPaths,
    });
  }

  let _copyTipEl = null;
  let _copyTipTimer = 0;

  function showCopyTooltip(anchorEl, msg) {
    if (typeof document === "undefined" || !document.body) return;
    if (_copyTipTimer) {
      clearTimeout(_copyTipTimer);
      _copyTipTimer = 0;
    }
    if (_copyTipEl && _copyTipEl.parentNode) {
      _copyTipEl.parentNode.removeChild(_copyTipEl);
    }
    const tip = document.createElement("div");
    tip.className = "dr-copy-tip";
    tip.setAttribute("role", "status");
    tip.textContent = String(msg || "✓ 已复制");
    document.body.appendChild(tip);
    _copyTipEl = tip;

    const r = anchorEl && typeof anchorEl.getBoundingClientRect === "function"
      ? anchorEl.getBoundingClientRect()
      : null;
    if (r && (r.width > 0 || r.height > 0)) {
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 720;
      const tr = tip.getBoundingClientRect();
      let left = r.left + r.width / 2 - tr.width / 2;
      left = Math.max(8, Math.min(vw - tr.width - 8, left));
      let top = r.top - tr.height - 8;
      if (top < 8) {
        top = Math.min(vh - tr.height - 8, r.bottom + 8);
        tip.classList.add("is-below");
      }
      tip.style.left = `${Math.round(left)}px`;
      tip.style.top = `${Math.round(top)}px`;
    } else {
      tip.classList.add("is-floating");
    }
    requestAnimationFrame(() => {
      if (_copyTipEl === tip) tip.classList.add("is-on");
    });
    _copyTipTimer = setTimeout(() => {
      tip.classList.remove("is-on");
      setTimeout(() => {
        if (tip.parentNode) tip.parentNode.removeChild(tip);
        if (_copyTipEl === tip) _copyTipEl = null;
      }, 180);
    }, 1300);
  }

  function copyText(txt, okMsg, notify, anchorEl) {
    if (!txt) return;
    if (typeof appClipboardWrite === "function") {
      appClipboardWrite(String(txt));
      showCopyTooltip(anchorEl, okMsg ? `✓ ${okMsg}` : "✓ 已复制");
      if (typeof notify === "function") notify(okMsg || "已复制", "copy");
    }
  }

  let _mcpPopEl = null;
  let _mcpPopCleanup = null;

  function closeMcpPromptPopover() {
    if (_mcpPopCleanup) {
      try { _mcpPopCleanup(); } catch (_) {}
      _mcpPopCleanup = null;
    }
    if (_mcpPopEl && _mcpPopEl.parentNode) {
      _mcpPopEl.parentNode.removeChild(_mcpPopEl);
    }
    _mcpPopEl = null;
  }

  function showMcpPromptPopover({ title, text, anchorEl, badge, notify } = {}) {
    const content = String(text == null ? "" : text);
    if (!content) return null;
    let copied = false;
    try {
      if (typeof appClipboardWrite === "function") {
        appClipboardWrite(content);
        copied = true;
      }
    } catch (_) {}
    if (typeof document === "undefined" || !document.body) {
      if (notify && copied) notify(`已复制：${title || "MCP 指令"}`, "ok");
      return null;
    }
    closeMcpPromptPopover();

    const pop = el("div", "dr-mcp-pop");
    pop.setAttribute("role", "status");
    pop.setAttribute("aria-live", "polite");

    const hd = el("div", "dr-mcp-pop-hd");
    const ttl = el("strong", "dr-mcp-pop-title", title || "MCP 指令已生成");
    const bdg = el("span", "dr-mcp-pop-badge", badge || (copied ? "✓ 已自动复制到剪贴板" : "请手动复制"));
    const hdActs = el("div", "dr-row-nw");
    const copyBtn = el("button", "dr-btn xs pri", "复制");
    copyBtn.type = "button";
    copyBtn.onclick = (ev) => {
      ev.stopPropagation();
      try {
        if (typeof appClipboardWrite === "function") appClipboardWrite(content);
        bdg.textContent = "✓ 已复制到剪贴板";
        notify && notify("已重新复制到剪贴板", "ok");
      } catch (_) {}
    };
    const closeBtn = el("button", "dr-btn xs", "✕");
    closeBtn.type = "button";
    closeBtn.onclick = (ev) => {
      ev.stopPropagation();
      closeMcpPromptPopover();
    };
    hdActs.append(copyBtn, closeBtn);
    hd.append(ttl, bdg, hdActs);

    // 严格使用只读 <pre>（无任何 input/textarea/select），属于瞬时提示小窗
    const pre = el("pre", "dr-mcp-pop-pre", content);
    const ft = el("div", "dr-mcp-pop-ft", "可直接粘贴给第三方 Agent 调用 · 点击窗口外任意处或按 Esc 关闭");
    pop.append(hd, pre, ft);
    document.body.appendChild(pop);

    // 智能定位到锚点附近并钳制在视口内
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    const pw = Math.min(540, vw - 24);
    pop.style.width = `${pw}px`;
    const pr = pop.getBoundingClientRect();
    let left = Math.round((vw - pr.width) / 2);
    let top = Math.round((vh - pr.height) / 2);
    if (anchorEl && typeof anchorEl.getBoundingClientRect === "function") {
      const ar = anchorEl.getBoundingClientRect();
      if (ar.width || ar.height) {
        left = Math.round(Math.min(vw - pr.width - 12, Math.max(12, ar.left)));
        const below = ar.bottom + 8;
        const above = ar.top - pr.height - 8;
        top = below + pr.height <= vh - 12 ? below : (above >= 12 ? above : Math.max(12, vh - pr.height - 12));
      }
    }
    pop.style.left = `${Math.max(12, left)}px`;
    pop.style.top = `${Math.max(12, top)}px`;

    const onOutside = (ev) => {
      if (!_mcpPopEl) return;
      if (_mcpPopEl.contains(ev.target)) return;
      if (anchorEl && anchorEl.contains && anchorEl.contains(ev.target)) return;
      closeMcpPromptPopover();
    };
    const onKey = (ev) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        closeMcpPromptPopover();
      }
    };
    const timer = setTimeout(() => {
      document.addEventListener("pointerdown", onOutside, true);
      document.addEventListener("keydown", onKey, true);
    }, 0);
    _mcpPopEl = pop;
    _mcpPopCleanup = () => {
      clearTimeout(timer);
      document.removeEventListener("pointerdown", onOutside, true);
      document.removeEventListener("keydown", onKey, true);
    };
    return pop;
  }

  /* ── 单实例卡片音频试听器（避免多个音频叠播或切页后继续发声）──────────── */
  let _cardAudioEl = null;
  let _cardAudioPath = "";
  let _cardAudioBtn = null;

  const VOICE_ICON_SPEAKER_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path><path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path></svg>';
  const VOICE_ICON_STOP_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"></rect></svg>';

  function stopCardAudio(opts) {
    const fromEnded = !!(opts && opts.fromEnded);
    if (_cardAudioBtn) {
      if (_cardAudioBtn._drAudioIdleHtml) {
        _cardAudioBtn.innerHTML = _cardAudioBtn._drAudioIdleHtml;
      } else {
        _cardAudioBtn.textContent = "▶";
      }
      if (_cardAudioBtn._drAudioIdleTitle) {
        _cardAudioBtn.title = _cardAudioBtn._drAudioIdleTitle;
      }
      _cardAudioBtn.classList.remove("is-playing");
      _cardAudioBtn = null;
    }
    if (_cardAudioEl) {
      if (!fromEnded) {
        try {
          _cardAudioEl.pause();
          _cardAudioEl.removeAttribute("src");
          _cardAudioEl.load();
        } catch (_) {}
      }
      _cardAudioEl = null;
    }
    _cardAudioPath = "";
  }

  function toggleCardAudio(filePath, btnEl, notify) {
    const p = String(filePath || "").trim();
    if (!p) { notify && notify("暂无可试听的音频文件", "warn"); return; }
    if (_cardAudioEl && _cardAudioPath === p && !_cardAudioEl.paused) {
      stopCardAudio();
      return;
    }
    stopCardAudio();
    const audio = new Audio();
    audio.src = mediaUrlOf(p);
    _cardAudioEl = audio;
    _cardAudioPath = p;
    if (btnEl) {
      _cardAudioBtn = btnEl;
      if (btnEl._drAudioPlayingHtml) {
        btnEl.innerHTML = btnEl._drAudioPlayingHtml;
      } else {
        btnEl.textContent = "⏸";
      }
      if (btnEl._drAudioPlayingTitle) {
        btnEl.title = btnEl._drAudioPlayingTitle;
      }
      btnEl.classList.add("is-playing");
    }
    audio.addEventListener("ended", () => { if (_cardAudioEl === audio) stopCardAudio({ fromEnded: true }); });
    audio.addEventListener("error", () => {
      if (_cardAudioEl === audio) stopCardAudio();
      notify && notify("音频无法播放，请检查文件路径", "warn");
    });
    const pr = audio.play();
    if (pr && typeof pr.catch === "function") {
      pr.catch(() => {
        if (_cardAudioEl === audio) stopCardAudio();
        notify && notify("音频播放失败", "warn");
      });
    }
  }

  function syncCardAudioBtnState(filePath, btnEl) {
    const p = String(filePath || "").trim();
    if (!p || !btnEl) return false;
    if (_cardAudioEl && _cardAudioPath === p && !_cardAudioEl.paused) {
      _cardAudioBtn = btnEl;
      if (btnEl._drAudioPlayingHtml) {
        btnEl.innerHTML = btnEl._drAudioPlayingHtml;
      } else {
        btnEl.textContent = "⏸";
      }
      if (btnEl._drAudioPlayingTitle) {
        btnEl.title = btnEl._drAudioPlayingTitle;
      }
      btnEl.classList.add("is-playing");
      return true;
    }
    return false;
  }

  function createVoiceAudioIconBtn(stdAudioPath, stdReady, notify) {
    const p = String(stdAudioPath || "").trim();
    const btn = el("button", "dr-entity-voice-play" + (p ? " is-ready" : " is-disabled"));
    btn.type = "button";
    btn._drAudioIdleHtml = VOICE_ICON_SPEAKER_SVG;
    btn._drAudioPlayingHtml = VOICE_ICON_STOP_SVG;
    btn._drAudioIdleTitle = "点击试听标准参考音频";
    btn._drAudioPlayingTitle = "点击停止播放";
    btn.innerHTML = VOICE_ICON_SPEAKER_SVG;
    if (p) {
      btn.title = btn._drAudioIdleTitle;
      btn.setAttribute("aria-label", "试听标准参考音频");
      btn.onclick = (ev) => {
        ev.stopPropagation();
        toggleCardAudio(stdAudioPath, btn, notify);
      };
      syncCardAudioBtnState(p, btn);
    } else {
      btn.disabled = true;
      btn.setAttribute("aria-disabled", "true");
      btn.title = stdReady ? "已绑定预设音色（无本地参考音频可试听）" : "无参考配音";
      btn.setAttribute("aria-label", "无参考配音");
    }
    return btn;
  }

  function parseSunoPromptIntoProfile(promptText, negText, ap) {
    const raw = String(promptText || "").trim();
    if (!raw || !ap) return false;
    const styleM = raw.match(/(?:^|\n)\s*(?:style|styles|风格)\s*[:：]\s*([^\n]+)/i);
    const titleM = raw.match(/(?:^|\n)\s*(?:title|标题|曲名)\s*[:：]\s*([^\n]+)/i);
    const lyricsM = raw.match(/(?:^|\n)\s*(?:lyrics|歌词)\s*[:：]\s*([\s\S]+)$/i);
    if (styleM) ap.styleTags = styleM[1].trim();
    if (titleM) ap.title = titleM[1].trim();
    if (lyricsM) {
      ap.lyrics = lyricsM[1].trim();
      ap.instrumental = false;
    } else if (/\[(verse|chorus|bridge|intro|outro)/i.test(raw)) {
      const idx = raw.search(/\[(verse|chorus|bridge|intro|outro)/i);
      if (idx > 0 && !styleM) ap.styleTags = raw.slice(0, idx).replace(/[\s,，]+$/, "").trim();
      ap.lyrics = raw.slice(idx).trim();
      ap.instrumental = false;
    } else if (!styleM) {
      ap.styleTags = raw.replace(/\s+/g, " ").trim();
    }
    if (negText && String(negText).trim()) ap.negativeTags = String(negText).trim();
    return true;
  }

  /* ── 通用瞬时右键菜单 & 持久化重命名/确认弹窗 ──────────────────────────── */
  let activeCtxState = null;

  function closeContextMenu() {
    if (!activeCtxState) return;
    const st = activeCtxState;
    activeCtxState = null;
    if (st.anchorEl && st.anchorEl.classList) st.anchorEl.classList.remove("dr-ctx-active");
    if (st.menu && st.menu.parentNode) st.menu.parentNode.removeChild(st.menu);
    document.removeEventListener("mousedown", st.onOutside, true);
    document.removeEventListener("keydown", st.onKey, true);
    document.removeEventListener("scroll", st.onScroll, true);
    window.removeEventListener("resize", st.onWinClose);
    window.removeEventListener("blur", st.onWinClose);
  }

  function openContextMenu(ev, items, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    if (o.ignoreInputs !== false && ev && ev.target && typeof ev.target.closest === "function") {
      if (ev.target.closest("input, textarea, select, [contenteditable='true']")) return;
    }
    if (ev && typeof ev.preventDefault === "function") ev.preventDefault();
    if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
    closeContextMenu();

    const raw = (Array.isArray(items) ? items : []).filter(Boolean);
    const cleaned = [];
    for (const it of raw) {
      if (it.sep) {
        if (cleaned.length && !cleaned[cleaned.length - 1].sep && !cleaned[cleaned.length - 1].header) {
          cleaned.push(it);
        }
      } else {
        cleaned.push(it);
      }
    }
    while (cleaned.length && cleaned[cleaned.length - 1].sep) cleaned.pop();
    if (!cleaned.length || !cleaned.some((x) => !x.sep && !x.header)) return;

    const menu = el("div", "dr-ctx-menu");
    menu.setAttribute("role", "menu");
    cleaned.forEach((it) => {
      if (it.sep) {
        menu.appendChild(el("div", "dr-ctx-sep"));
        return;
      }
      if (it.header) {
        const hd = el("div", "dr-ctx-header", it.header);
        hd.title = it.header;
        menu.appendChild(hd);
        return;
      }
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "dr-ctx-item" + (it.danger ? " is-danger" : "");
      btn.setAttribute("role", "menuitem");
      btn.disabled = !!it.disabled;
      if (it.title) btn.title = it.title;
      const ico = el("span", "dr-ctx-ico", it.icon || "");
      const lbl = el("span", "dr-ctx-lbl", it.label || "");
      btn.append(ico, lbl);
      if (it.shortcut) btn.appendChild(el("span", "dr-ctx-k", it.shortcut));
      btn.onclick = (e) => {
        e.stopPropagation();
        if (btn.disabled) return;
        closeContextMenu();
        if (typeof it.onClick === "function") it.onClick();
      };
      menu.appendChild(btn);
    });

    menu.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    document.body.appendChild(menu);

    const x = ev && Number.isFinite(Number(ev.clientX)) ? Number(ev.clientX) : 120;
    const y = ev && Number.isFinite(Number(ev.clientY)) ? Number(ev.clientY) : 120;
    const rect = menu.getBoundingClientRect();
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    const left = Math.max(8, Math.min(x, vw - Math.max(rect.width, 168) - 8));
    const top = Math.max(8, Math.min(y, vh - Math.max(rect.height, 40) - 8));
    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(top)}px`;

    const anchorEl = o.anchorEl || (ev && ev.currentTarget) || null;
    if (anchorEl && anchorEl.classList) anchorEl.classList.add("dr-ctx-active");

    const onOutside = (e) => {
      if (e && e.target && menu.contains(e.target)) return;
      closeContextMenu();
    };
    const onKey = (e) => {
      if (!e || e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      closeContextMenu();
    };
    const onScroll = (e) => {
      if (e && e.target && menu.contains(e.target)) return;
      closeContextMenu();
    };
    const onWinClose = () => closeContextMenu();

    activeCtxState = { menu, anchorEl, onOutside, onKey, onScroll, onWinClose };
    setTimeout(() => {
      if (!activeCtxState || activeCtxState.menu !== menu) return;
      document.addEventListener("mousedown", onOutside, true);
      document.addEventListener("keydown", onKey, true);
      document.addEventListener("scroll", onScroll, true);
      window.addEventListener("resize", onWinClose);
      window.addEventListener("blur", onWinClose);
    }, 0);
  }

  function openRenameModal({ openModal, closeModal, title, label, value, placeholder, allowEmpty, onConfirm }) {
    if (typeof openModal !== "function") return;
    const bd = el("div", "dr-col");
    bd.style.gap = "8px";
    if (label) bd.appendChild(el("div", "dr-mu", label));
    const inp = el("input", "dr-input");
    inp.style.width = "100%";
    inp.value = String(value == null ? "" : value);
    if (placeholder) inp.placeholder = placeholder;
    bd.appendChild(inp);

    const submit = () => {
      const next = inp.value.trim();
      if (!allowEmpty && !next) return;
      closeModal && closeModal();
      if (typeof onConfirm === "function") onConfirm(next);
    };
    inp.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        submit();
      }
    });
    openModal(title || "重命名", bd, [
      { label: "取消", onClick: closeModal },
      { label: "确定", primary: true, onClick: submit },
    ]);
    requestAnimationFrame(() => {
      try { inp.focus(); inp.select(); } catch (_) {}
    });
  }

  function openConfirmModal({ openModal, closeModal, title, message, confirmLabel, danger, onConfirm }) {
    if (typeof openModal !== "function") return;
    const bd = el("div", "dr-col");
    const msg = el("div", "", message || "确定执行该操作吗？");
    msg.style.lineHeight = "1.55";
    bd.appendChild(msg);
    openModal(title || "确认操作", bd, [
      { label: "取消", onClick: closeModal },
      {
        label: confirmLabel || "确定",
        primary: !danger,
        danger: !!danger,
        onClick: () => {
          closeModal && closeModal();
          if (typeof onConfirm === "function") onConfirm();
        },
      },
    ]);
  }

  function revealFileInExplorer(filePath, notify) {
    const p = String(filePath || "").trim();
    if (!p) { notify && notify("暂无可定位的本地文件", "warn"); return; }
    if (typeof api().shellShowItem === "function") {
      try {
        api().shellShowItem(p);
        notify && notify("已在资源管理器中定位文件", "ok");
      } catch (e) {
        notify && notify("打开资源管理器失败：" + ((e && e.message) || e), "err");
      }
    } else {
      notify && notify("当前环境不支持定位本地文件", "warn");
    }
  }

  function reindexChapters(project) {
    (project.chapters || []).forEach((c, i) => { if (c) c.index = i + 1; });
  }

  function duplicateChapter(project, ch) {
    const cp = C().clone(ch);
    cp.id = C().uid("ch");
    cp.title = `${ch.title || "章节"} 副本`;
    if (Array.isArray(cp.docs)) cp.docs.forEach((d) => { if (d) d.id = C().uid("doc"); });
    if (Array.isArray(cp.assets)) cp.assets.forEach((a) => { if (a) a.id = C().uid("ast"); });
    const shotIdMap = new Map();
    if (Array.isArray(cp.shots)) {
      cp.shots.forEach((s) => {
        if (!s) return;
        const oldId = s.id;
        s.id = C().uid("shot");
        shotIdMap.set(oldId, s.id);
        if (Array.isArray(s.subShots)) s.subShots.forEach((ss) => { if (ss) ss.id = C().uid("sub"); });
        if (Array.isArray(s.takes)) s.takes.forEach((tk) => { if (tk) tk.id = C().uid("take"); });
        if (s.selectedTakeId && !s.takes.some((t) => t && t.id === s.selectedTakeId)) {
          s.selectedTakeId = (s.takes[0] && s.takes[0].id) || "";
        }
      });
    }
    if (cp.timeline && Array.isArray(cp.timeline.clips)) {
      cp.timeline.clips.forEach((cl) => {
        if (!cl) return;
        cl.id = C().uid("clip");
        if (cl.fromShotId && shotIdMap.has(cl.fromShotId)) cl.fromShotId = shotIdMap.get(cl.fromShotId);
      });
    }
    const idx = project.chapters.findIndex((c) => c && c.id === ch.id);
    project.chapters.splice(idx >= 0 ? idx + 1 : project.chapters.length, 0, cp);
    reindexChapters(project);
    return cp;
  }

  function duplicateGlobalDoc(project, doc) {
    const cp = C().clone(doc);
    cp.id = C().uid("doc");
    cp.title = `${doc.title || "未命名文档"} 副本`;
    cp.rev = 1;
    cp.updatedAt = C().nowIso();
    const idx = project.global.docs.findIndex((d) => d && d.id === doc.id);
    project.global.docs.splice(idx >= 0 ? idx + 1 : project.global.docs.length, 0, cp);
    for (const ch of project.chapters || []) {
      if (Array.isArray(ch.activatedGlobalDocIds) && ch.activatedGlobalDocIds.includes(doc.id) && !ch.activatedGlobalDocIds.includes(cp.id)) {
        ch.activatedGlobalDocIds.push(cp.id);
      }
    }
    return cp;
  }

  function ensureDash(project) {
    C().ensureDashboardGridLayout(project);
    return project.dashboard;
  }

  /* ── 安全删除作品弹窗（persistent，默认不勾选移至回收站）────────────────── */
  function openDeleteWorkModal(ctx) {
    const { project, notify, openModal, closeModal } = ctx;
    const bd = el("div", "dr-col");
    bd.appendChild(el("div", "", `确定删除作品「${project.name || "未命名作品"}」？`));
    const hint = el("div", "dr-mu", "默认仅从作品列表中移除记录，本地源文件完整保留在磁盘上。");
    hint.style.lineHeight = "1.5";
    bd.appendChild(hint);

    const chkRow = el("label", "dr-row-nw dr-card");
    chkRow.style.cssText = "padding:8px 10px;margin-top:6px;cursor:pointer;";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = false;
    const txt = el("span", "", "同时删除关联源文件（移至系统回收站）");
    chkRow.append(cb, txt);
    bd.appendChild(chkRow);

    const extraWarn = el("div", "dr-mu", "勾选后将把作品目录（及已同步的 .mtnode-director 镜像）移至系统回收站，可在回收站中恢复。");
    extraWarn.style.fontSize = "11px";
    bd.appendChild(extraWarn);

    openModal("删除作品", bd, [
      { label: "取消", onClick: closeModal },
      {
        label: "确认删除",
        danger: true,
        onClick: async () => {
          const deleteFiles = !!cb.checked;
          const r = await api().directorDeleteProject({ id: project.id, deleteFiles });
          if (!r || !r.ok) {
            notify((r && r.error) || "删除作品失败", "err");
            return;
          }
          closeModal();
          notify(deleteFiles ? "已删除作品并将关联源文件移至回收站" : "已从列表移除作品（本地源文件已保留）", "ok");
          await ctx.refreshProjects();
        },
      },
    ]);
  }

  async function openProjectFolderAction(project, notify) {
    if (!api().directorOpenFolder) {
      notify("缺少打开项目文件夹接口", "err");
      return;
    }
    const r = await api().directorOpenFolder({ workId: project.id });
    if (!r || !r.ok) {
      notify((r && r.error) || "打开项目文件夹失败", "err");
    }
  }

  /* ── 全局文档编辑弹窗（persistent，支持自由增删改查 + 自定义分类 + 网格尺寸）── */
  function openDocEditorModal(ctx, docObj, isNew) {
    const { project, saveProject, rerender, notify, openModal, closeModal } = ctx;
    ensureDash(project);
    const d = docObj
      ? docObj
      : C().createDefaultDoc({ category: "custom", title: "新全局内容", showOnDashboard: true });

    const bd = el("div", "dr-col");
    const grid = el("div", "dr-kv");

    grid.appendChild(el("span", "dr-mu", "标题"));
    const nm = el("input", "dr-input sm");
    nm.value = d.title || "";
    nm.placeholder = "例如：总方案 / 分镜铁律 / 商单植入规范";
    grid.appendChild(nm);

    grid.appendChild(el("span", "dr-mu", "预设分类"));
    const catSel = el("select", "dr-select sm");
    C().GLOBAL_DOC_CATS.forEach((c) => {
      const o = el("option", "", c.label);
      o.value = c.id;
      if (d.category === c.id) o.selected = true;
      catSel.appendChild(o);
    });
    grid.appendChild(catSel);

    grid.appendChild(el("span", "dr-mu", "自定义分类名"));
    const clInp = el("input", "dr-input sm");
    clInp.value = d.categoryLabel || "";
    clInp.placeholder = "可选，留空使用预设分类名（迎合任意作品类型）";
    grid.appendChild(clInp);

    grid.appendChild(el("span", "dr-mu", "首页显示"));
    const layRow = el("div", "dr-row");
    const showL = el("label", "dr-row-nw");
    const showC = document.createElement("input"); showC.type = "checkbox"; showC.checked = d.showOnDashboard !== false;
    showL.append(showC, el("span", "dr-mu", "陈列在首页网格"));
    const injL = el("label", "dr-row-nw");
    const injC = document.createElement("input"); injC.type = "checkbox"; injC.checked = !!d.injectToPrompt;
    injL.append(injC, el("span", "dr-mu", "引导 Agent 写词"));
    layRow.append(showL, injL);
    grid.appendChild(layRow);
    bd.appendChild(grid);

    const bar = el("div", "dr-row dr-between");
    bar.style.marginTop = "6px";
    bar.appendChild(el("span", "dr-lbl", "正文内容（默认 Markdown 编辑，右上角可切换源码 · 自动同步至 global/*.md）"));
    const impBtn = el("button", "dr-btn xs", "导入本地 .md/.txt");
    const mdEd = createMarkdownEditor({
      value: d.content || "",
      placeholder: "在此编写内容（支持 Markdown，可右上角切换源码）…",
      minHeight: 280,
      defaultMode: "rich",
      project,
      notify,
      openModal,
      closeModal,
    });
    impBtn.onclick = async () => {
      const pick = await api().directorPickFile({ title: "导入文本内容", filters: [{ name: "Docs", extensions: ["md", "txt"] }] });
      if (!pick || pick.canceled || !pick.path) return;
      if (!api().fileReadText) { notify("缺少 fileReadText 接口", "err"); return; }
      const txt = await api().fileReadText(pick.path);
      const content = typeof txt === "string" ? txt : (txt && txt.text) || "";
      mdEd.setValue(content);
      if (!nm.value.trim()) nm.value = pick.path.split(/[\\/]/).pop().replace(/\.[^.]+$/, "");
      notify("已导入文本", "ok");
    };
    bar.appendChild(impBtn);
    bd.append(bar, mdEd.el);

    const btns = [];
    if (!isNew) {
      btns.push({
        label: "删除该项",
        danger: true,
        onClick: () => {
          project.global.docs = project.global.docs.filter((x) => x.id !== d.id);
          for (const ch of project.chapters || []) {
            ch.activatedGlobalDocIds = (ch.activatedGlobalDocIds || []).filter((x) => x !== d.id);
          }
          saveProject();
          closeModal();
          rerender();
          notify("已删除全局内容", "ok");
        },
      });
    }
    btns.push({ label: "取消", onClick: closeModal });
    btns.push({
      label: isNew ? "添加到作品" : "保存并同步",
      primary: true,
      onClick: () => {
        d.title = nm.value.trim() || "未命名文档";
        d.category = catSel.value;
        d.categoryLabel = clInp.value.trim();
        d.showOnDashboard = showC.checked;
        d.injectToPrompt = injC.checked;
        d.content = mdEd.getValue();
        d.updatedAt = C().nowIso();
        if (isNew) {
          d.grid = null;
          project.global.docs.push(d);
        } else {
          d.rev = Math.max(1, Number(d.rev) || 1) + 1;
        }
        C().ensureDashboardGridLayout(project);
        saveProject();
        closeModal();
        rerender();
        notify(isNew ? "已新增全局内容" : "已保存并同步文件", "ok");
      },
    });
    openModal(isNew ? "新增全局内容" : `编辑全局内容 · ${d.title}`, bd, btns, { wide: true });
  }

  /* ── Persistent「首页设置」弹窗（显隐 + 网格宽高 + 一键重排）─────────── */
  function openCustomizeDashboardModal(ctx) {
    const { project, saveProject, rerender, notify, openModal, closeModal } = ctx;
    const dash = ensureDash(project);
    const localDash = C().clone(dash);
    const docsDraft = C().sortDocsByGrid(project.global.docs).map((d) => ({
      docId: d.id,
      title: d.title,
      cat: C().docCategoryLabelOf(d),
      showOnDashboard: d.showOnDashboard !== false,
      w: (d.grid && d.grid.w) || 6,
      h: (d.grid && d.grid.h) || 4,
    }));

    const bd = el("div", "dr-col");
    bd.appendChild(el("div", "dr-lbl", "内置看板模块（12 列吸附网格，也可直接在首页拖拽标题与边角缩放）"));
    const modWrap = el("div", "dr-col");
    const addModRow = (label, checked, onChk, gridKey) => {
      const r = el("div", "dr-row dr-between dr-card");
      r.style.padding = "6px 10px";
      const lb = el("label", "dr-row-nw");
      const cb = document.createElement("input"); cb.type = "checkbox"; cb.checked = checked;
      cb.onchange = () => onChk(cb.checked);
      lb.append(cb, el("span", "", label));
      r.appendChild(lb);
      if (gridKey) {
        const g = localDash[gridKey] || { w: 12, h: 3 };
        const right = el("div", "dr-row-nw");
        const wI = el("input", "dr-input sm dr-mono"); wI.type = "number"; wI.min = "3"; wI.max = "12"; wI.style.width = "54px"; wI.value = String(g.w);
        wI.onchange = () => { g.w = Math.max(3, Math.min(12, Math.round(Number(wI.value) || 12))); localDash[gridKey] = g; };
        const hI = el("input", "dr-input sm dr-mono"); hI.type = "number"; hI.min = "2"; hI.max = "12"; hI.style.width = "54px"; hI.value = String(g.h);
        hI.onchange = () => { g.h = Math.max(2, Math.min(12, Math.round(Number(hI.value) || 3))); localDash[gridKey] = g; };
        right.append(el("span", "dr-mu", "宽"), wI, el("span", "dr-mu", "高"), hI);
        r.appendChild(right);
      }
      modWrap.appendChild(r);
    };
    addModRow("作品封面横幅", localDash.showCover !== false, (v) => { localDash.showCover = v; });
    addModRow("作品规格与进度 KPI", localDash.showSpecs !== false, (v) => { localDash.showSpecs = v; });
    addModRow("章节一览（第 X 章 / 集）", localDash.showChapters !== false, (v) => { localDash.showChapters = v; }, "chaptersGrid");
    addModRow("素材精选画廊", localDash.showAssets !== false, (v) => { localDash.showAssets = v; }, "assetsGrid");
    bd.appendChild(modWrap);

    bd.appendChild(el("div", "dr-lbl", "全局文档卡片显隐与网格尺寸（W: 3-12 列 · H: 2-12 行）"));
    if (!docsDraft.length) {
      bd.appendChild(el("div", "dr-mu", "暂无全局文档，可点击左下角新增。"));
    } else {
      const listEl = el("div", "dr-col");
      docsDraft.forEach((it) => {
        const r = el("div", "dr-row dr-between dr-card");
        r.style.padding = "6px 10px";
        const lb = el("label", "dr-row-nw");
        const cb = document.createElement("input"); cb.type = "checkbox"; cb.checked = it.showOnDashboard;
        cb.onchange = () => { it.showOnDashboard = cb.checked; };
        lb.append(cb, el("span", "", it.title), el("span", "dr-chip", it.cat));
        const ctrl = el("div", "dr-row-nw");
        const wI = el("input", "dr-input sm dr-mono"); wI.type = "number"; wI.min = "3"; wI.max = "12"; wI.style.width = "54px"; wI.value = String(it.w);
        wI.onchange = () => { it.w = Math.max(3, Math.min(12, Math.round(Number(wI.value) || 6))); };
        const hI = el("input", "dr-input sm dr-mono"); hI.type = "number"; hI.min = "2"; hI.max = "12"; hI.style.width = "54px"; hI.value = String(it.h);
        hI.onchange = () => { it.h = Math.max(2, Math.min(12, Math.round(Number(hI.value) || 4))); };
        ctrl.append(el("span", "dr-mu", "宽"), wI, el("span", "dr-mu", "高"), hI);
        r.append(lb, ctrl);
        listEl.appendChild(r);
      });
      bd.appendChild(listEl);
    }

    openModal("首页设置", bd, [
      {
        label: "删除作品",
        danger: true,
        onClick: () => { closeModal(); openDeleteWorkModal(ctx); },
      },
      {
        label: "+ 新增全局内容",
        onClick: () => { closeModal(); openDocEditorModal(ctx, null, true); },
      },
      {
        label: "重置网格排布",
        onClick: () => {
          C().ensureDashboardGridLayout(project, { reset: true });
          saveProject();
          closeModal();
          rerender();
          notify("已重置首页网格排布", "ok");
        },
      },
      { label: "取消", onClick: closeModal },
      {
        label: "保存首页布局",
        primary: true,
        onClick: () => {
          project.dashboard = C().createDefaultDashboard(localDash);
          for (const lay of docsDraft) {
            const target = project.global.docs.find((d) => d.id === lay.docId);
            if (!target) continue;
            target.showOnDashboard = !!lay.showOnDashboard;
            target.grid = C().normalizeGridRect(Object.assign({}, target.grid || { x: 0, y: 0 }, { w: lay.w, h: lay.h }));
          }
          C().ensureDashboardGridLayout(project);
          saveProject();
          closeModal();
          rerender();
          notify("首页布局已更新", "ok");
        },
      },
    ], { wide: true });
  }

  function globalModeForAsset(asset) {
    if (!asset) return "characters";
    if (asset.kind === "character") return "characters";
    if (asset.kind === "prop") return "props";
    if (asset.kind === "scene") return "scenes";
    const dm = C().mediaDomainOfAsset(asset);
    if (dm === "audio") return "audio";
    if (dm === "video") return "video";
    return "characters";
  }

  /* ── 1. 作品首页总入口（首页看板 / 全局文档 / 角色库 / 物品库 / 场景库 / 音频素材库 / 视频素材库 / 作品设置）── */
  function renderGlobalView(host, ctx) {
    const { state, project, rerender } = ctx;
    ensureDash(project);
    let mode = state.globalMode || "dashboard";
    if (mode === "assets") {
      mode = state.globalAssetDomain === "audio" ? "audio" : state.globalAssetDomain === "video" ? "video" : "characters";
      state.globalMode = mode;
    }

    host.style.gridTemplateColumns = "minmax(0, 1fr)";
    host.style.gridTemplateRows = "40px minmax(0, 1fr)";

    const sub = el("div", "dr-dash-subbar");
    const seg = el("div", "dr-seg");
    const nonGenAssets = C().collectAllWorkAssets(project, { includeGenerated: false });
    const entityGroups = C().groupAssetLibraryEntries(nonGenAssets);
    const charCnt = entityGroups.filter((g) => g.primary && g.primary.asset && g.primary.asset.kind === "character").length;
    const propCnt = entityGroups.filter((g) => g.primary && g.primary.asset && g.primary.asset.kind === "prop").length;
    const sceneCnt = entityGroups.filter((g) => g.primary && g.primary.asset && g.primary.asset.kind === "scene").length;
    const vfCnt = entityGroups.filter((g) => g.primary && g.primary.asset && g.primary.asset.kind === "video_frame").length;
    const allWorkEntries = C().collectAllWorkAssets(project, { includeGenerated: true });
    const allWorkGroups = C().groupAssetLibraryEntries(allWorkEntries);
    const audioCnt = allWorkGroups.filter((g) => g.mediaDomain === "audio").length;
    const videoCnt = allWorkGroups.filter((g) => g.mediaDomain === "video").length;
    [
      ["dashboard", "首页看板"],
      ["docs", `全局文档 (${project.global.docs.length})`],
      ["characters", `角色库 (${charCnt})`],
      ["props", `物品库 (${propCnt})`],
      ["scenes", `场景库 (${sceneCnt})`],
      ["video_frames", `视频首帧 (${vfCnt})`],
      ["audio", `音频素材库 (${audioCnt})`],
      ["video", `视频素材库 (${videoCnt})`],
      ["settings", "作品设置"],
    ].forEach(([id, lbl]) => {
      const b = el("button", mode === id ? "on" : "", lbl);
      b.onclick = () => {
        stopCardAudio();
        state.globalMode = id;
        if (id === "audio" || id === "video") {
          state.globalAssetDomain = id;
          state.globalAssetKind = "all";
        }
        if (id === "characters" && !(state.audioProviders && Array.isArray(state.audioProviders.voice) && state.audioProviders.voice.length) && typeof ctx.refreshBackends === "function") {
          ctx.refreshBackends();
        }
        rerender();
      };
      seg.appendChild(b);
    });
    sub.appendChild(seg);
    sub.appendChild(el("div", "dr-spacer", ""));
    const addGlobalB = el("button", "dr-btn pri sm dr-icon-btn", "+");
    addGlobalB.id = "btnDashAdd";
    addGlobalB.type = "button";
    addGlobalB.title = "新增全局内容";
    addGlobalB.onclick = () => openDocEditorModal(ctx, null, true);
    if (mode === "dashboard") {
      const editB = el("button", "dr-btn sm dr-icon-btn" + (state.dashboardEditMode ? " is-breathe" : ""), "✎");
      editB.id = "btnDashEdit";
      editB.type = "button";
      editB.title = state.dashboardEditMode ? "退出编辑布局" : "编辑布局（可拖拽调整与隐藏）";
      editB.onclick = () => {
        state.dashboardEditMode = !state.dashboardEditMode;
        rerender();
      };
      sub.appendChild(editB);
    }
    const cfgDashB = el("button", "dr-btn sm dr-icon-btn", "⚙");
    cfgDashB.id = "btnDashSettings";
    cfgDashB.type = "button";
    cfgDashB.title = "设置";
    cfgDashB.onclick = () => openCustomizeDashboardModal(ctx);
    sub.append(addGlobalB, cfgDashB);
    host.appendChild(sub);

    const content = el("div");
    content.style.cssText = "min-height:0;overflow:hidden;display:flex;flex-direction:column;background:var(--bg);";
    host.appendChild(content);

    if (mode === "dashboard") renderDashboardHome(content, ctx);
    else if (mode === "docs") renderGlobalDocsMain(content, ctx);
    else if (mode === "characters") renderEntityLibraryMain(content, ctx, "character");
    else if (mode === "props") renderEntityLibraryMain(content, ctx, "prop");
    else if (mode === "scenes") renderEntityLibraryMain(content, ctx, "scene");
    else if (mode === "video_frames") renderEntityLibraryMain(content, ctx, "video_frame");
    else if (mode === "audio") renderGlobalAssetsMain(content, ctx, "audio");
    else if (mode === "video") renderGlobalAssetsMain(content, ctx, "video");
    else renderWorkSettingsMain(content, ctx);
  }

  /* ── 1A. Dashboard 首页看板（iOS 式拖拽 & 精确像素吸附 12 列网格）────────── */
  function gridMetrics(gridEl) {
    const gap = C().DASHBOARD_GAP_PX || 10;
    const cols = C().DASHBOARD_GRID_COLS || 12;
    const rowH = C().DASHBOARD_ROW_PX || 64;
    const width = Math.max(320, gridEl.clientWidth || gridEl.getBoundingClientRect().width || 800);
    const colW = (width - gap * (cols - 1)) / cols;
    return { gap, cols, rowH, colW, colPitch: colW + gap, rowPitch: rowH + gap, width };
  }

  function applyPxRect(elNode, rect, m) {
    elNode.style.left = `${rect.x * m.colPitch}px`;
    elNode.style.top = `${rect.y * m.rowPitch}px`;
    elNode.style.width = `${rect.w * m.colW + Math.max(0, rect.w - 1) * m.gap}px`;
    elNode.style.height = `${rect.h * m.rowH + Math.max(0, rect.h - 1) * m.gap}px`;
  }

  function updateGridContainerHeight(gridEl, items, m) {
    const maxRow = (items || []).reduce((mx, it) => Math.max(mx, ((it.grid || it.rect).y || 0) + ((it.grid || it.rect).h || 2)), 3);
    gridEl.style.height = `${Math.max(240, maxRow * m.rowPitch + 16)}px`;
  }

  function bindGridCardInteraction(gridEl, cardEl, cardId, mode, handleEl, metaMap, project, saveProject, rerender) {
    handleEl.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0) return;
      if (mode === "move" && ev.target.closest("button,input,select,textarea,.dr-rz-e,.dr-rz-s,.dr-rz-se")) return;
      ev.stopPropagation();

      const startX = ev.clientX;
      const startY = ev.clientY;
      const orig = Object.assign({}, metaMap.get(cardId).rect);
      let started = false;
      let m = null;
      let origPx = null;
      let ghost = null;
      let badge = null;
      let latestResolved = null;

      const beginDrag = () => {
        started = true;
        m = gridMetrics(gridEl);
        origPx = {
          left: orig.x * m.colPitch,
          top: orig.y * m.rowPitch,
          width: orig.w * m.colW + Math.max(0, orig.w - 1) * m.gap,
          height: orig.h * m.rowH + Math.max(0, orig.h - 1) * m.gap,
        };
        gridEl.style.setProperty("--g-col-pitch", `${m.colPitch}px`);
        gridEl.style.setProperty("--g-row-pitch", `${m.rowPitch}px`);
        gridEl.classList.add("is-interacting");
        cardEl.classList.add(mode === "move" ? "is-dragging" : "is-resizing");
        ghost = el("div", "dr-grid-ghost");
        applyPxRect(ghost, orig, m);
        gridEl.appendChild(ghost);
        badge = el("div", "dr-grid-size-badge", mode === "move" ? `(${orig.x},${orig.y}) ${orig.w}×${orig.h}` : `${orig.w}×${orig.h}`);
        cardEl.appendChild(badge);
      };

      const onMove = (mv) => {
        const dx = mv.clientX - startX;
        const dy = mv.clientY - startY;
        if (!started) {
          if (Math.hypot(dx, dy) < 4) return;
          mv.preventDefault();
          beginDrag();
        }
        let next = Object.assign({}, orig);
        if (mode === "move") {
          const curLeft = Math.max(0, Math.min(m.width - origPx.width, origPx.left + dx));
          const curTop = Math.max(0, origPx.top + dy);
          cardEl.style.left = `${curLeft}px`;
          cardEl.style.top = `${curTop}px`;
          next.x = Math.round(curLeft / m.colPitch);
          next.y = Math.round(curTop / m.rowPitch);
        } else {
          let curW = origPx.width;
          let curH = origPx.height;
          if (mode === "e" || mode === "se") curW = Math.max(3 * m.colW, Math.min(m.width - origPx.left, origPx.width + dx));
          if (mode === "s" || mode === "se") curH = Math.max(2 * m.rowH, origPx.height + dy);
          cardEl.style.width = `${curW}px`;
          cardEl.style.height = `${curH}px`;
          if (mode === "e" || mode === "se") next.w = Math.round((curW + m.gap) / m.colPitch);
          if (mode === "s" || mode === "se") next.h = Math.round((curH + m.gap) / m.rowPitch);
        }
        next = C().normalizeGridRect(next, orig, m.cols);
        applyPxRect(ghost, next, m);
        badge.textContent = mode === "move" ? `(${next.x},${next.y}) ${next.w}×${next.h}` : `${next.w}×${next.h}`;

        const items = [];
        metaMap.forEach((meta, id) => {
          items.push({ id, grid: id === cardId ? next : meta.rect });
        });
        latestResolved = C().moveGridCard(items, cardId, next, m.cols);
        for (const it of latestResolved) {
          if (it.id === cardId) continue;
          const meta = metaMap.get(it.id);
          if (meta && meta.el) applyPxRect(meta.el, it.grid, m);
        }
        updateGridContainerHeight(gridEl, latestResolved, m);
      };

      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        if (!started) return;

        gridEl.classList.remove("is-interacting");
        cardEl.classList.remove("is-dragging", "is-resizing");
        if (ghost) ghost.remove();
        if (badge) badge.remove();

        if (!latestResolved) {
          applyPxRect(cardEl, orig, m);
          return;
        }
        for (const it of latestResolved) {
          const meta = metaMap.get(it.id);
          if (!meta) continue;
          meta.rect = it.grid;
          if (meta.el) applyPxRect(meta.el, it.grid, m);
          if (it.id === "__chapters__") project.dashboard.chaptersGrid = it.grid;
          else if (it.id === "__assets__") project.dashboard.assetsGrid = it.grid;
          else if (meta.doc) meta.doc.grid = it.grid;
        }
        updateGridContainerHeight(gridEl, latestResolved, m);
        C().ensureDashboardGridLayout(project);
        const finalArr = [];
        metaMap.forEach((meta, id) => {
          let r = meta.rect;
          if (id === "__chapters__") r = project.dashboard.chaptersGrid;
          else if (id === "__assets__") r = project.dashboard.assetsGrid;
          else if (meta.doc && meta.doc.grid) r = meta.doc.grid;
          meta.rect = r;
          if (meta.el) applyPxRect(meta.el, r, m);
          finalArr.push({ grid: r });
        });
        updateGridContainerHeight(gridEl, finalArr, m);
        saveProject();
        if (started) {
          const suppressClick = (ce) => {
            ce.preventDefault();
            ce.stopPropagation();
            ce.stopImmediatePropagation();
          };
          window.addEventListener("click", suppressClick, true);
          setTimeout(() => { window.removeEventListener("click", suppressClick, true); }, 60);
        }
      };

      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    });
  }

  function renderDashboardHome(container, ctx) {
    const { state, project, saveProject, rerender, notify } = ctx;
    const dash = ensureDash(project);
    const sc = el("div", "dr-scroll");
    sc.dataset.drScroll = "dashboard";
    const wrap = el("div", "dr-dash-wrap");
    sc.appendChild(wrap);
    container.appendChild(sc);

    const chapters = project.chapters || [];
    const totalShots = chapters.reduce((s, c) => s + ((c.shots && c.shots.length) || 0), 0);
    const approvedShots = chapters.reduce((s, c) => s + ((c.shots || []).filter((sh) => sh && sh.status === "approved").length), 0);
    const ironCount = project.global.docs.filter((d) => d.category === "iron_rules").length;

    // Hero 横幅卡
    const hero = el("div", "dr-dash-hero" + (dash.showCover === false ? " no-cover" : ""));
    if (dash.showCover !== false) {
      const cov = el("div", "dr-dash-cover" + (!dash.coverPath ? " is-empty" : ""));
      if (dash.coverPath) {
        attachImageHoverName(cov, project.name || imageBaseNameOf(dash.coverPath));
        cov.appendChild(createThumbImg(dash.coverPath, { edge: 640 }));
      } else {
        cov.appendChild(el("div", "", "作品封面"));
        cov.appendChild(el("div", "dr-mu", "上传本地图片以快速标识作品"));
      }
      const acts = el("div", "dr-dash-cover-acts");
      const upB = el("button", "dr-btn xs", dash.coverPath ? "换封面" : "上传封面");
      upB.onclick = async () => {
        const pick = await api().directorPickFile({ title: "选择作品封面图", filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp"] }] });
        if (!pick || pick.canceled || !pick.path) return;
        const imp = await api().directorImportMedia({ projectId: project.id, srcPath: pick.path, category: "cover", readableName: "cover" });
        if (!imp || !imp.ok) { notify((imp && imp.error) || "导入封面失败", "err"); return; }
        dash.coverPath = imp.path;
        dash.showCover = true;
        saveProject();
        rerender();
        notify("封面已更新", "ok");
      };
      acts.append(upB);
      if (dash.coverPath) {
        const rmB = el("button", "dr-btn xs bad", "移除");
        rmB.onclick = () => { dash.coverPath = ""; saveProject(); rerender(); };
        acts.appendChild(rmB);
      }
      cov.appendChild(acts);
      hero.appendChild(cov);
    }

    const hMain = el("div", "dr-dash-hero-main");
    const hTop = el("div", "dr-col");
    const titleRow = el("div", "dr-row dr-between");
    const leftT = el("div", "dr-row");
    const curTargetBrand = C().resolveWorkTargetVideoBrand(project);
    leftT.append(
      el("span", "dr-dash-title", project.name || "未命名作品"),
      el("span", "dr-chip", `${project.look.aspectRatio} · ${project.look.fps}fps · ${project.look.resolution}`),
    );
    if (curTargetBrand) {
      const bm = C().brandMetaOf(curTargetBrand, "video");
      const bChip = el("span", "dr-chip ok", `目标模型：${bm.label}`);
      bChip.title = "片段默认联动该品牌提示词，同一段剧情仍支持绑定多个品牌";
      leftT.appendChild(bChip);
    }
    titleRow.appendChild(leftT);
    const editMeta = el("button", "dr-btn xs", "编辑作品信息");
    editMeta.onclick = () => { state.globalMode = "settings"; rerender(); };
    titleRow.appendChild(editMeta);
    hTop.appendChild(titleRow);
    hTop.appendChild(el("div", "dr-mu", project.logline || "暂无梗概，可在「作品设置」中补充作品简介与视觉风格。"));
    hMain.appendChild(hTop);

    if (dash.showSpecs !== false) {
      const kpis = el("div", "dr-dash-kpis");
      const addKpi = (val, lbl) => {
        const k = el("div", "dr-kpi");
        k.append(el("span", "dr-kpi-val", String(val)), el("span", "dr-kpi-lbl", lbl));
        kpis.appendChild(k);
      };
      addKpi(chapters.length, "章节数");
      addKpi(`${approvedShots}/${totalShots}`, "片段已通过");
      addKpi(project.global.docs.length, "全局文档");
      addKpi(ironCount, "铁律文档");
      addKpi(C().collectAllWorkAssets(project).length, "作品素材");
      hMain.appendChild(kpis);
    }

    const hActs = el("div", "dr-row");
    const newChB = el("button", "dr-btn pri sm", "+ 新建章节");
    newChB.onclick = () => {
      const idx = chapters.length + 1;
      const nc = C().createDefaultChapter(idx, `第 ${idx} 章`, {
        look: project.look,
        activatedGlobalDocIds: project.global.docs.map((d) => d.id),
        activatedGlobalAssetIds: project.global.assets.map((a) => a.id),
      });
      project.chapters.push(nc);
      saveProject();
      rerender();
      notify(`已新建「${nc.title}」并激活全部全局内容`, "ok");
    };
    const openDirB = el("button", "dr-btn sm", "打开项目文件夹");
    openDirB.onclick = () => openProjectFolderAction(project, notify);
    const brandWrap = el("label", "dr-dash-target-brand");
    brandWrap.title = "选择本作品的目标视频模型品牌（同一片段剧情仍支持绑定多个品牌）";
    brandWrap.appendChild(el("span", "dr-mu", "目标视频模型"));
    const brandSel = el("select", "dr-select sm");
    const emptyBO = el("option", "", "未指定（按片段自选）");
    emptyBO.value = "";
    brandSel.appendChild(emptyBO);
    (C().SHOT_PROMPT_TARGETS || [])
      .filter((t) => t && t.category === "video" && t.id !== "custom")
      .forEach((t) => {
        const o = el("option", "", t.label);
        o.value = t.id;
        if (curTargetBrand === t.id) o.selected = true;
        brandSel.appendChild(o);
      });
    brandSel.onchange = () => {
      project.look.defaultVideoBrand = brandSel.value;
      saveProject();
      rerender();
      if (brandSel.value) {
        const bm = C().brandMetaOf(brandSel.value, "video");
        notify(`已设定作品目标模型为「${bm.label}」（单片段仍支持绑定多个品牌）`, "ok");
      } else {
        notify("已清除作品默认目标模型", "ok");
      }
    };
    brandWrap.appendChild(brandSel);
    hActs.append(newChB, openDirB, brandWrap);
    hMain.appendChild(hActs);
    hero.appendChild(hMain);
    wrap.appendChild(hero);

    // 12 列可拖拽缩放吸附网格
    const cards = [];
    if (dash.showChapters !== false) {
      cards.push({ id: "__chapters__", kind: "chapters", rect: C().normalizeGridRect(dash.chaptersGrid, { x: 0, y: 0, w: 12, h: 3 }) });
    }
    if (dash.showAssets !== false) {
      cards.push({ id: "__assets__", kind: "assets", rect: C().normalizeGridRect(dash.assetsGrid, { x: 0, y: 7, w: 12, h: 3 }) });
    }
    const isEdit = !!state.dashboardEditMode;
    const sortedDocs = C().sortDocsByGrid(project.global.docs);
    sortedDocs.forEach((doc, rankIdx) => {
      if (doc.showOnDashboard === false) return;
      cards.push({ id: doc.id, kind: "doc", doc, rankIdx, rect: C().normalizeGridRect(doc.grid, { x: 0, y: 0, w: 6, h: 4 }) });
    });
    cards.sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);

    const grid = el("div", "dr-bento-grid" + (isEdit ? " is-edit-mode" : ""));
    const metaMap = new Map();

    const mountHandles = (cardEl, _hdEl, cardId, _ftEl) => {
      if (!isEdit) return;
      const rzE = el("div", "dr-rz-e");
      const rzS = el("div", "dr-rz-s");
      const rzSE = el("div", "dr-rz-se");
      rzE.title = "拖拽调整宽度（吸附网格）";
      rzS.title = "拖拽调整高度（吸附网格）";
      rzSE.title = "拖拽调整宽高（吸附网格）";
      cardEl.append(rzE, rzS, rzSE);
      bindGridCardInteraction(grid, cardEl, cardId, "move", cardEl, metaMap, project, saveProject, rerender);
      bindGridCardInteraction(grid, cardEl, cardId, "e", rzE, metaMap, project, saveProject, rerender);
      bindGridCardInteraction(grid, cardEl, cardId, "s", rzS, metaMap, project, saveProject, rerender);
      bindGridCardInteraction(grid, cardEl, cardId, "se", rzSE, metaMap, project, saveProject, rerender);
    };

    cards.forEach((entry) => {
      if (entry.kind === "chapters") {
        const card = el("div", "dr-grid-card");
        const hd = el("div", "dr-grid-hd");
        const lt = el("div", "dr-row-nw");
        if (isEdit) lt.appendChild(el("span", "dr-grid-grip", "⋮⋮"));
        lt.appendChild(el("span", "dr-pt", `章节一览 (${chapters.length})`));
        lt.appendChild(el("span", "dr-mu", "每章 = 1 条完整成片 / 单集"));
        const rt = el("div", "dr-row-nw");
        const addC = el("button", "dr-btn xs pri", "+ 新建章节");
        addC.onclick = () => newChB.onclick();
        rt.appendChild(addC);
        if (isEdit) {
          const hideC = el("button", "dr-btn xs", "隐藏");
          hideC.onclick = () => { dash.showChapters = false; saveProject(); rerender(); };
          rt.appendChild(hideC);
        }
        hd.append(lt, rt);

        const body = el("div", "dr-grid-body");
        const chGrid = el("div", "dr-ch-grid");
        const mkSvgIco = (pathMarkup, cls) => {
          const span = el("span", "dr-ch-ico" + (cls ? " " + cls : ""));
          span.innerHTML = `<svg viewBox="0 0 16 16" aria-hidden="true">${pathMarkup}</svg>`;
          return span;
        };
        const ICO_CHECK = '<circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5.2 8.2l1.9 1.9 3.7-3.9" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"/>';
        const ICO_DOC = '<path d="M3.6 2.4h6l2.8 2.8v8.4H3.6z" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/><path d="M9.4 2.4v3h3M5.8 8.4h4.4M5.8 11h3.2" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>';
        const ICO_ASSET = '<path d="M8 2.2l5.4 2.9L8 8 2.6 5.1z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M2.6 8.3L8 11.2l5.4-2.9M2.6 11.2L8 14.1l5.4-2.9" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"/>';

        chapters.forEach((ch) => {
          const tile = el("div", "dr-ch-tile");
          const sCnt = (ch.shots || []).length;
          const aCnt = (ch.shots || []).filter((sh) => sh && sh.status === "approved").length;
          const docCnt = (ch.activatedGlobalDocIds || []).length;
          const astCnt = (ch.activatedGlobalAssetIds || []).length;
          const pct = sCnt ? Math.round((aCnt / sCnt) * 100) : 0;

          const top = el("div", "dr-ch-top");
          const tEl = el("div", "dr-ch-title", ch.title);
          tEl.title = ch.title;
          top.append(tEl, el("span", "dr-chip dr-mono dr-ch-cnt", `${sCnt} 段`));

          const foot = el("div", "dr-ch-foot");
          const stats = el("div", "dr-ch-stats");
          const stPass = el("span", "dr-ch-stat" + (sCnt > 0 && aCnt === sCnt ? " is-ok" : ""));
          stPass.title = `已通过片段 ${aCnt} / ${sCnt}`;
          stPass.append(mkSvgIco(ICO_CHECK), el("span", "dr-mono", `${aCnt}/${sCnt}`));

          const stDoc = el("span", "dr-ch-stat");
          stDoc.title = `已激活全局文档 ${docCnt}`;
          stDoc.append(mkSvgIco(ICO_DOC), el("span", "dr-mono", String(docCnt)));

          const stAst = el("span", "dr-ch-stat");
          stAst.title = `已激活全局素材 ${astCnt}`;
          stAst.append(mkSvgIco(ICO_ASSET), el("span", "dr-mono", String(astCnt)));

          stats.append(stPass, stDoc, stAst);
          const prog = el("div", "dr-prog");
          const bar = document.createElement("i"); bar.style.width = pct + "%";
          prog.appendChild(bar);
          foot.append(stats, prog);

          tile.append(top, foot);
          tile.onclick = () => {
            state.chapterId = ch.id;
            state.selectedShotId = (ch.shots && ch.shots[0] && ch.shots[0].id) || "";
            state.tab = "chapter";
            rerender();
          };
          tile.addEventListener("contextmenu", (ev) => {
            openContextMenu(ev, [
              { header: ch.title || "章节" },
              {
                label: "进入章节",
                onClick: () => {
                  state.chapterId = ch.id;
                  state.selectedShotId = (ch.shots && ch.shots[0] && ch.shots[0].id) || "";
                  state.tab = "chapter";
                  rerender();
                },
              },
              {
                label: "重命名章节",
                onClick: () => openRenameModal({
                  openModal: ctx.openModal,
                  closeModal: ctx.closeModal,
                  title: "重命名章节",
                  label: "输入新的章节标题：",
                  value: ch.title || "",
                  onConfirm: (next) => { ch.title = next; saveProject(); rerender(); notify("已重命名章节", "ok"); },
                }),
              },
              {
                label: "在剪辑台打开",
                onClick: () => {
                  state.chapterId = ch.id;
                  state.tab = "chapter";
              state.chapterSubTab = "nle";
                  rerender();
                },
              },
              {
                label: "复制章节",
                onClick: () => {
                  const cp = duplicateChapter(project, ch);
                  saveProject();
                  rerender();
                  notify(`已复制为「${cp.title}」`, "ok");
                },
              },
              { sep: true },
              {
                label: "删除章节",
                danger: true,
                onClick: () => openConfirmModal({
                  openModal: ctx.openModal,
                  closeModal: ctx.closeModal,
                  title: "删除章节",
                  message: `确定删除章节「${ch.title}」及其中的 ${sCnt} 个片段吗？可通过撤销恢复。`,
                  confirmLabel: "删除章节",
                  danger: true,
                  onConfirm: () => {
                    project.chapters = (project.chapters || []).filter((x) => x && x.id !== ch.id);
                    reindexChapters(project);
                    if (state.chapterId === ch.id) {
                      state.chapterId = (project.chapters[0] && project.chapters[0].id) || "";
                      state.selectedShotId = "";
                    }
                    saveProject();
                    rerender();
                    notify(`已删除章节「${ch.title}」`, "ok");
                  },
                }),
              },
            ], { anchorEl: tile });
          });
          chGrid.appendChild(tile);
        });
        body.appendChild(chGrid);
        card.append(hd, body);
        card.addEventListener("contextmenu", (ev) => {
          if (ev.target && ev.target.closest && ev.target.closest(".dr-ch-tile")) return;
          openContextMenu(ev, [
            { header: "章节一览" },
            { label: "新建章节", onClick: () => newChB.onclick() },
            {
              label: isEdit ? "完成布局编辑" : "编辑首页布局",
              onClick: () => { state.dashboardEditMode = !state.dashboardEditMode; rerender(); },
            },
            { sep: true },
            {
              label: "在首页隐藏",
              onClick: () => { dash.showChapters = false; saveProject(); rerender(); notify("已从首页隐藏「章节一览」", "ok"); },
            },
          ], { anchorEl: card });
        });
        grid.appendChild(card);
        metaMap.set(entry.id, { el: card, rect: entry.rect, doc: null });
        mountHandles(card, hd, entry.id, null);
        return;
      }

      if (entry.kind === "assets") {
        const allEntries = C().collectAllWorkAssets(project);
        const card = el("div", "dr-grid-card");
        const hd = el("div", "dr-grid-hd");
        const lt = el("div", "dr-row-nw");
        if (isEdit) lt.appendChild(el("span", "dr-grid-grip", "⋮⋮"));
        lt.appendChild(el("span", "dr-pt", `素材精选 (${allEntries.length})`));
        const rt = el("div", "dr-row-nw");
        const mg = el("button", "dr-btn xs", "管理全部");
        mg.onclick = () => { state.globalMode = "characters"; rerender(); };
        rt.appendChild(mg);
        if (isEdit) {
          const hideA = el("button", "dr-btn xs", "隐藏");
          hideA.onclick = () => { dash.showAssets = false; saveProject(); rerender(); };
          rt.appendChild(hideA);
        }
        hd.append(lt, rt);

        const body = el("div", "dr-grid-body");
        if (!allEntries.length) {
          body.appendChild(el("div", "dr-mu", "暂无素材，点击「管理全部」新增角色、场景、道具或参考图。"));
        } else {
          const strip = el("div", "dr-dash-ast-strip");
          allEntries.slice(0, 12).forEach((ent) => {
            const a = ent.asset;
            const mini = el("div", "dr-dash-ast-mini");
            const cov = el("div", "cov");
            const tp = C().assetThumbPathOf(a);
            const entDomain = ent.mediaDomain || C().mediaDomainOfAsset(a);
            const isAud = entDomain === "audio" || (!!tp && /\.(mp3|wav|ogg|flac|aac|m4a)$/i.test(tp));
            const isVid = entDomain === "video" || (!!tp && /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(tp));
            const isImg = !isAud && !isVid && !!tp && /\.(png|jpe?g|webp|bmp|gif|avif|svg)$/i.test(tp);
            const kindLabel = (C().ASSET_KINDS.find((k) => k.id === a.kind) || {}).label || a.kind;
            if (isAud) {
              cov.classList.add("is-audio");
              const aRole = ent.audioRole || C().audioRoleOfAsset(a);
              const rInfo = C().audioRoleInfo(aRole);
              cov.appendChild(el("span", "dr-dash-role-badge", rInfo.icon || "♪"));
              if (tp) {
                const wCv = document.createElement("canvas");
                wCv.className = "dr-dash-audio-wave";
                cov.appendChild(wCv);
                const fallbackBars = el("div", "dr-audio-wave-bars");
                [24, 52, 38, 76, 44, 62, 30, 84, 48, 66, 28, 56].forEach((bh) => {
                  const bi = document.createElement("i");
                  bi.style.height = `${bh}%`;
                  fallbackBars.appendChild(bi);
                });
                cov.appendChild(fallbackBars);
                cov.appendChild(el("span", "dr-dash-play-badge", "▶"));
                if (window.MTWavePreview && typeof window.MTWavePreview.decodePeaks === "function") {
                  window.MTWavePreview.decodePeaks(tp).then((res) => {
                    if (!wCv.isConnected || !res || !res.peaks) return;
                    fallbackBars.style.display = "none";
                    drawMiniWaveCanvas(wCv, res.peaks);
                    if (res.duration > 0) {
                      const mm = Math.floor(res.duration / 60);
                      const ss = Math.floor(res.duration % 60);
                      cov.appendChild(el("span", "dr-dash-dur-badge", `${mm}:${String(ss).padStart(2, "0")}`));
                    }
                  }).catch(() => {});
                }
              } else {
                const phBars = el("div", "dr-audio-wave-bars");
                [20, 35, 25, 42, 28, 36, 22, 40].forEach((bh) => {
                  const bi = document.createElement("i");
                  bi.style.height = `${bh}%`;
                  phBars.appendChild(bi);
                });
                cov.appendChild(phBars);
              }
            } else if (isVid && tp) {
              attachImageHoverName(cov, a.name || a.handle || imageBaseNameOf(tp));
              cov.appendChild(createThumbImg(tp, { edge: 320, container: cov, fallbackText: kindLabel }));
              cov.appendChild(el("span", "dr-dash-play-badge", "▶"));
            } else if (isImg) {
              attachImageHoverName(cov, a.name || a.handle || imageBaseNameOf(tp));
              cov.appendChild(createThumbImg(tp, { edge: 320, container: cov, fallbackText: kindLabel }));
            } else {
              cov.textContent = ent.isPlaceholder ? `${kindLabel}·占位` : kindLabel;
            }
            if (tp) {
              mini.dataset.drPeekTrigger = "1";
              mini.title = isAud ? `${a.name || a.handle} · 点击打开波形播放器试听` : `${a.name || a.handle} · 点击直接预览`;
            }
            mini.append(cov, el("div", "nm", `@${a.handle || a.name}`));
            mini.onclick = () => {
              if (tp) {
                void peekMediaFile(tp, project, notify, { autoPlay: isAud, promptInfo: isImg ? resolveAssetPromptInfo(a) : null });
                return;
              }
              state.globalMode = globalModeForAsset(a);
              state.globalAssetDomain = C().mediaDomainOfAsset(a);
              state.selectedGlobalAssetKey = ent.key;
              state.selectedGlobalAssetId = a.id;
              rerender();
            };
            mini.addEventListener("contextmenu", (ev) => {
              openContextMenu(ev, [
                { header: a.name || "素材" },
                {
                  label: "查看 / 编辑详情",
                  onClick: () => {
                    state.globalMode = globalModeForAsset(a);
                    state.globalAssetDomain = C().mediaDomainOfAsset(a);
                    state.selectedGlobalAssetKey = ent.key;
                    state.selectedGlobalAssetId = a.id;
                    rerender();
                  },
                },
                tp ? { label: "大图预览", onClick: () => peekMediaFile(tp, project, notify, { name: a.name, promptInfo: resolveAssetPromptInfo(a) }) } : null,
                ent.scope !== "generated" ? {
                  label: "重命名",
                  onClick: () => openRenameModal({
                    openModal: ctx.openModal,
                    closeModal: ctx.closeModal,
                    title: "重命名素材",
                    label: "输入新的素材名称：",
                    value: a.name || "",
                    onConfirm: (next) => {
                      const prev = a.name;
                      a.name = next;
                      if (!a.handle || a.handle === prev) a.handle = next;
                      saveProject();
                      rerender();
                      notify("已重命名素材", "ok");
                    },
                  }),
                } : null,
                {
                  label: "复制 @引用名",
                  onClick: () => copyText(`@${a.handle || a.name}`, `已复制 @${a.handle || a.name}`, notify),
                },
                tp ? { label: "在资源管理器中显示", onClick: () => revealFileInExplorer(tp, notify) } : null,
              ], { anchorEl: mini });
            });
            strip.appendChild(mini);
          });
          body.appendChild(strip);
        }
        card.append(hd, body);
        card.addEventListener("contextmenu", (ev) => {
          if (ev.target && ev.target.closest && ev.target.closest(".dr-dash-ast-mini")) return;
          openContextMenu(ev, [
            { header: "素材精选" },
            { label: "管理全部素材", onClick: () => { state.globalMode = "characters"; rerender(); } },
            {
              label: isEdit ? "完成布局编辑" : "编辑首页布局",
              onClick: () => { state.dashboardEditMode = !state.dashboardEditMode; rerender(); },
            },
            { sep: true },
            {
              label: "在首页隐藏",
              onClick: () => { dash.showAssets = false; saveProject(); rerender(); notify("已从首页隐藏「素材精选」", "ok"); },
            },
          ], { anchorEl: card });
        });
        grid.appendChild(card);
        metaMap.set(entry.id, { el: card, rect: entry.rect, doc: null });
        mountHandles(card, hd, entry.id, null);
        return;
      }

      // 全局文档卡
      const doc = entry.doc;
      const card = el("div", "dr-grid-card");
      const hd = el("div", "dr-grid-hd");
      const lt = el("div", "dr-row-nw");
      lt.style.minWidth = "0";
      if (isEdit) lt.appendChild(el("span", "dr-grid-grip", "⋮⋮"));
      lt.append(
        el("span", doc.category === "iron_rules" ? "dr-chip er" : "dr-chip", C().docCategoryLabelOf(doc)),
        el("span", "dr-pt", doc.title),
      );
      if (doc.injectToPrompt) lt.appendChild(el("span", "dr-chip ok", "引导 Agent"));

      const rt = el("div", "dr-row-nw");
      const edB = el("button", "dr-btn xs", "编辑");
      edB.onclick = () => openDocEditorModal(ctx, doc, false);
      rt.appendChild(edB);
      if (isEdit) {
        const hdB = el("button", "dr-btn xs", "隐藏");
        hdB.onclick = () => { doc.showOnDashboard = false; saveProject(); rerender(); };
        rt.appendChild(hdB);
      }
      hd.append(lt, rt);

      const body = el("div", "dr-grid-body");
      body.appendChild(renderMarkdownPreview(doc.content, {
        compact: true,
        project,
        notify,
        openModal: ctx.openModal,
        closeModal: ctx.closeModal,
        placeholder: "（尚未填写内容，点击「编辑」补充或导入本地 Markdown）",
      }));

      const ft = el("div", "dr-grid-ft");
      if (isEdit) ft.style.cursor = "grab";
      const rel = C().globalDocRelPath(doc, entry.rankIdx);
      ft.append(el("span", "dr-mu dr-mono", `${rel} · v${doc.rev || 1}`), el("span", "dr-mu", `${String(doc.content || "").length} 字`));
      card.append(hd, body, ft);
      card.addEventListener("contextmenu", (ev) => {
        openContextMenu(ev, [
          { header: doc.title || "全局文档" },
          { label: "编辑内容", onClick: () => openDocEditorModal(ctx, doc, false) },
          {
            label: "重命名",
            onClick: () => openRenameModal({
              openModal: ctx.openModal,
              closeModal: ctx.closeModal,
              title: "重命名全局文档",
              label: "输入新的文档标题：",
              value: doc.title || "",
              onConfirm: (next) => { doc.title = next; doc.updatedAt = C().nowIso(); saveProject(); rerender(); notify("已重命名文档", "ok"); },
            }),
          },
          {
            label: doc.injectToPrompt ? "取消引导 Agent" : "开启引导 Agent",
            onClick: () => { doc.injectToPrompt = !doc.injectToPrompt; saveProject(); rerender(); },
          },
          {
            label: "在全局文档视图打开",
            onClick: () => { state.globalMode = "docs"; state.selectedGlobalDocId = doc.id; rerender(); },
          },
          {
            label: "复制文档",
            onClick: () => {
              const cp = duplicateGlobalDoc(project, doc);
              saveProject();
              rerender();
              notify(`已复制为「${cp.title}」`, "ok");
            },
          },
          {
            label: "在首页隐藏",
            onClick: () => { doc.showOnDashboard = false; saveProject(); rerender(); },
          },
          { sep: true },
          {
            label: "删除文档",
            danger: true,
            onClick: () => openConfirmModal({
              openModal: ctx.openModal,
              closeModal: ctx.closeModal,
              title: "删除全局文档",
              message: `确定删除全局文档「${doc.title}」吗？可通过撤销恢复。`,
              confirmLabel: "删除",
              danger: true,
              onConfirm: () => {
                project.global.docs = project.global.docs.filter((x) => x.id !== doc.id);
                for (const ch of project.chapters || []) {
                  ch.activatedGlobalDocIds = (ch.activatedGlobalDocIds || []).filter((x) => x !== doc.id);
                }
                if (state.selectedGlobalDocId === doc.id) state.selectedGlobalDocId = "";
                saveProject();
                rerender();
                notify("已删除全局文档", "ok");
              },
            }),
          },
        ], { anchorEl: card });
      });
      grid.appendChild(card);
      metaMap.set(entry.id, { el: card, rect: entry.rect, doc });
      mountHandles(card, hd, entry.id, ft);
    });
    wrap.appendChild(grid);

    const layoutNow = () => {
      const m = gridMetrics(grid);
      grid.style.setProperty("--g-col-pitch", `${m.colPitch}px`);
      grid.style.setProperty("--g-row-pitch", `${m.rowPitch}px`);
      const arr = [];
      metaMap.forEach((meta) => {
        applyPxRect(meta.el, meta.rect, m);
        arr.push({ grid: meta.rect });
      });
      updateGridContainerHeight(grid, arr, m);
    };
    layoutNow();
    requestAnimationFrame(layoutNow);
    if (window._drGridRO) { try { window._drGridRO.disconnect(); } catch (_) {} window._drGridRO = null; }
    if (typeof ResizeObserver === "function") {
      const ro = new ResizeObserver(() => {
        if (!document.body.contains(grid)) { ro.disconnect(); return; }
        layoutNow();
      });
      ro.observe(grid);
      window._drGridRO = ro;
    }
  }

  /* ── 1B. 全局文档（全高编辑模式）────────────────────────────────────────── */
  function renderGlobalDocsMain(container, ctx) {
    const { state, project, saveProject, rerender, notify } = ctx;
    const cat = state.globalDocCat || "all";
    const sorted = C().sortDocsByGrid(project.global.docs);
    const list = cat === "all" ? sorted : sorted.filter((d) => d.category === cat);
    const wrap = el("div");
    wrap.style.cssText = "display:grid;grid-template-columns:280px minmax(0,1fr);height:100%;min-height:0;overflow:hidden;";
    container.appendChild(wrap);

    const col = el("div", "dr-pn dr-bdr");
    const cPh = el("div", "dr-ph dr-between");
    const catSel = el("select", "dr-select sm");
    [["all", "全部类别"], ...C().GLOBAL_DOC_CATS.map((c) => [c.id, c.label])].forEach(([id, lbl]) => {
      const o = el("option", "", lbl); o.value = id; if (cat === id) o.selected = true; catSel.appendChild(o);
    });
    catSel.onchange = () => { state.globalDocCat = catSel.value; rerender(); };
    const addB = el("button", "dr-btn xs pri", "+ 新建");
    addB.onclick = () => openDocEditorModal(ctx, null, true);
    cPh.append(catSel, addB);
    col.appendChild(cPh);

    const cSc = el("div", "dr-scroll");
    cSc.dataset.drScroll = "gdocs-list";
    if (!list.length) cSc.appendChild(el("div", "dr-mu", "暂无文档，点击「+ 新建」。"));
    list.forEach((d) => {
      const card = el("div", "dr-card" + (d.id === state.selectedGlobalDocId ? " on" : ""));
      card.style.cssText = "margin-bottom:6px;cursor:pointer;";
      const r1 = el("div", "dr-row dr-between");
      const lt = el("div", "dr-row-nw");
      lt.append(el("span", "", d.title || "未命名"));
      r1.append(lt, el("span", "dr-chip", C().docCategoryLabelOf(d)));
      card.append(r1, el("div", "dr-mu", `v${d.rev || 1} · ${(d.content || "").length} 字${d.showOnDashboard === false ? " · 首页隐藏" : ""}`));
      card.onclick = () => { state.selectedGlobalDocId = d.id; rerender(); };
      card.addEventListener("contextmenu", (ev) => {
        openContextMenu(ev, [
          { header: d.title || "全局文档" },
          { label: "弹窗编辑", onClick: () => openDocEditorModal(ctx, d, false) },
          {
            label: "重命名",
            onClick: () => openRenameModal({
              openModal: ctx.openModal,
              closeModal: ctx.closeModal,
              title: "重命名全局文档",
              label: "输入新的文档标题：",
              value: d.title || "",
              onConfirm: (next) => { d.title = next; d.updatedAt = C().nowIso(); saveProject(); rerender(); notify("已重命名文档", "ok"); },
            }),
          },
          {
            label: d.injectToPrompt ? "取消引导 Agent" : "开启引导 Agent",
            onClick: () => { d.injectToPrompt = !d.injectToPrompt; saveProject(); rerender(); },
          },
          {
            label: d.showOnDashboard === false ? "在首页陈列" : "在首页隐藏",
            onClick: () => { d.showOnDashboard = d.showOnDashboard === false; saveProject(); rerender(); },
          },
          {
            label: "复制文档",
            onClick: () => {
              const cp = duplicateGlobalDoc(project, d);
              state.selectedGlobalDocId = cp.id;
              saveProject();
              rerender();
              notify(`已复制为「${cp.title}」`, "ok");
            },
          },
          { sep: true },
          {
            label: "删除文档",
            danger: true,
            onClick: () => openConfirmModal({
              openModal: ctx.openModal,
              closeModal: ctx.closeModal,
              title: "删除全局文档",
              message: `确定删除全局文档「${d.title}」吗？可通过撤销恢复。`,
              confirmLabel: "删除",
              danger: true,
              onConfirm: () => {
                project.global.docs = project.global.docs.filter((x) => x.id !== d.id);
                for (const ch of project.chapters || []) {
                  ch.activatedGlobalDocIds = (ch.activatedGlobalDocIds || []).filter((x) => x !== d.id);
                }
                if (state.selectedGlobalDocId === d.id) state.selectedGlobalDocId = "";
                saveProject();
                rerender();
                notify("已删除全局文档", "ok");
              },
            }),
          },
        ], { anchorEl: card });
      });
      cSc.appendChild(card);
    });
    col.appendChild(cSc);
    wrap.appendChild(col);

    const ed = el("div", "dr-pn");
    const doc = sorted.find((d) => d.id === state.selectedGlobalDocId) || list[0] || null;
    if (doc) state.selectedGlobalDocId = doc.id;
    if (!doc) {
      const empty = el("div", "dr-scroll");
      empty.dataset.drScroll = "gdocs-empty";
      empty.appendChild(el("div", "dr-mu", "选择或新建一篇全局文档。"));
      ed.appendChild(empty);
      wrap.appendChild(ed);
      return;
    }
    const ePh = el("div", "dr-ph");
    const titleInp = el("input", "dr-input sm");
    titleInp.value = doc.title || "";
    titleInp.style.cssText = "width:180px;font-weight:700;";
    titleInp.onchange = () => { doc.title = titleInp.value.trim() || "未命名文档"; doc.updatedAt = C().nowIso(); saveProject(); rerender(); };
    const injL = el("label", "dr-row-nw");
    const injC = document.createElement("input"); injC.type = "checkbox"; injC.checked = !!doc.injectToPrompt;
    injC.onchange = () => { doc.injectToPrompt = injC.checked; saveProject(); };
    injL.append(injC, el("span", "dr-mu", "引导 Agent"));
    const dashL = el("label", "dr-row-nw");
    const dashC = document.createElement("input"); dashC.type = "checkbox"; dashC.checked = doc.showOnDashboard !== false;
    dashC.onchange = () => { doc.showOnDashboard = dashC.checked; saveProject(); };
    dashL.append(dashC, el("span", "dr-mu", "首页陈列"));
    const impB = el("button", "dr-btn xs", "导入文本");
    const mdEd = createMarkdownEditor({
      value: doc.content || "",
      flex: true,
      defaultMode: state.docEditMode || "rich",
      placeholder: "在此直接编辑 Markdown 文档（右上角可切换源码）…",
      project,
      notify,
      openModal: ctx.openModal,
      closeModal: ctx.closeModal,
      onModeChange: (m) => { state.docEditMode = m; },
      onChange: (val) => { doc.content = val; doc.updatedAt = C().nowIso(); saveProject(true); },
    });
    impB.onclick = async () => {
      const pick = await api().directorPickFile({ title: "导入全局文档", filters: [{ name: "Docs", extensions: ["md", "txt"] }] });
      if (!pick || pick.canceled || !pick.path) return;
      const txt = await api().fileReadText(pick.path);
      doc.content = typeof txt === "string" ? txt : (txt && txt.text) || "";
      mdEd.setValue(doc.content);
      saveProject();
      notify("已导入文本", "ok");
    };
    const delB = el("button", "dr-btn sm bad", "删除");
    delB.onclick = () => {
      project.global.docs = project.global.docs.filter((x) => x.id !== doc.id);
      for (const ch of project.chapters || []) ch.activatedGlobalDocIds = (ch.activatedGlobalDocIds || []).filter((x) => x !== doc.id);
      state.selectedGlobalDocId = "";
      saveProject();
      rerender();
    };
    ePh.append(titleInp, injL, dashL, el("div", "dr-spacer", ""), impB, delB);
    ed.appendChild(ePh);

    const eBd = el("div");
    eBd.style.cssText = "flex:1;min-height:0;padding:10px;display:flex;flex-direction:column;";
    eBd.appendChild(mdEd.el);
    ed.appendChild(eBd);
    wrap.appendChild(ed);
  }

  /* ── 共用编辑组件：基础设定表单 + 按品牌模型提示词 ─────────────────────────────── */
  function renderSpecForm({ spec, onChange, addPlaceholder }) {
    const wrap = el("div", "dr-spec-list");
    const list = Array.isArray(spec) ? spec : [];

    list.forEach((item, idx) => {
      const row = el("div", "dr-spec-row");
      const keyEl = el("span", "dr-spec-key", item.label || item.key);
      keyEl.title = `${item.label || item.key} (${item.key})`;
      const inp = createAutoTextarea("dr-textarea sm dr-auto-ta", {
        rows: 2,
        value: item.value || "",
        placeholder: `填写${item.label || item.key}…`,
      });
      inp.oninput = () => {
        item.value = inp.value;
        onChange && onChange(list, false);
      };
      inp.onchange = () => {
        onChange && onChange(list, true);
      };
      const rm = el("button", "dr-btn xs bad", "✕");
      rm.title = "删除该字段";
      rm.style.padding = "0 4px";
      rm.onclick = () => {
        list.splice(idx, 1);
        onChange && onChange(list, true, true);
      };
      row.append(keyEl, inp, rm);
      wrap.appendChild(row);
    });

    const addRow = el("div", "dr-spec-add");
    const kInp = el("input", "dr-input sm");
    kInp.placeholder = "自定义字段名";
    const vInp = createAutoTextarea("dr-textarea sm dr-auto-ta", {
      rows: 2,
      placeholder: addPlaceholder || "字段内容（如：左眼疤痕 / 道具材质）",
    });
    const addB = el("button", "dr-btn xs pri", "+ 添加");
    const doAdd = () => {
      const lbl = kInp.value.trim();
      if (!lbl) return;
      list.push({
        id: "sp_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 5),
        key: lbl,
        label: lbl,
        value: vInp.value.trim(),
        standard: false,
      });
      kInp.value = "";
      vInp.value = "";
      autoFitTextarea(vInp);
      onChange && onChange(list, true, true);
    };
    addB.onclick = doAdd;
    vInp.onkeydown = (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); doAdd(); } };
    addRow.append(kInp, vInp, addB);
    wrap.appendChild(addRow);
    return wrap;
  }

  function openAddPromptTargetModal({ catalog, existingTargets, entityLabel, openModal, closeModal, onAdd }) {
    const labelName = String(entityLabel || "生成模型");
    const bd = el("div", "dr-col");
    bd.appendChild(el("div", "dr-mu", `选择预设平台 / 模型，或直接输入自定义${labelName}名称：`));
    const pills = el("div", "dr-target-pills");
    const used = new Set((existingTargets || []).map((t) => t.targetId));
    catalog.forEach((c) => {
      const btn = el("button", "dr-target-pill", c.label + (used.has(c.id) ? " ✓" : ""));
      btn.type = "button";
      btn.title = c.hint || "";
      btn.onclick = () => {
        if (c.id === "custom") return;
        closeModal();
        onAdd({ targetId: c.id, label: c.label, category: c.category });
      };
      pills.appendChild(btn);
    });
    bd.appendChild(pills);

    const kv = el("div", "dr-kv");
    kv.style.marginTop = "8px";
    kv.appendChild(el("span", "dr-mu", "自定义模型名"));
    const nameInp = el("input", "dr-input sm");
    nameInp.placeholder = "例如：Flux Dev Lora / Runway Gen-4 / 内部模型";
    kv.appendChild(nameInp);
    kv.appendChild(el("span", "dr-mu", "类别"));
    const catSel = el("select", "dr-select sm");
    const defaultCat = (catalog[0] && catalog[0].category) || "image";
    [["image", "生图模型"], ["video", "视频生成模型"], ["audio", "音频生成模型"]].forEach(([v, l]) => {
      const o = el("option", "", l); o.value = v; if (v === defaultCat) o.selected = true; catSel.appendChild(o);
    });
    kv.appendChild(catSel);
    bd.appendChild(kv);

    openModal(`添加${labelName}提示词`, bd, [
      { label: "取消", onClick: closeModal },
      {
        label: "添加自定义模型",
        primary: true,
        onClick: () => {
          const lbl = nameInp.value.trim();
          if (!lbl) return;
          const tid = lbl.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5_-]+/g, "_").slice(0, 32) || ("custom_" + Date.now().toString(36));
          closeModal();
          onAdd({ targetId: tid, label: lbl, category: catSel.value });
        },
      },
    ]);
  }

  function renderPromptTargetsBar({
    targets, catalog, activeTargetId, entityLabel,
    onSelect, onAdd, onRename, onDelete, onLocalAgent, onMcpGenerate, onDispatchAgent, onLocalAi, notify, openModal, closeModal,
  }) {
    const labelName = String(entityLabel || "生成模型");
    const wrap = el("div", "dr-col");
    wrap.style.gap = "6px";
    const pills = el("div", "dr-target-pills");
    const list = Array.isArray(targets) ? targets : [];
    const active = list.find((t) => t.targetId === activeTargetId) || list[0] || null;

    list.forEach((t) => {
      const p = el("button", "dr-target-pill" + (active && active.targetId === t.targetId ? " on" : ""), t.label);
      p.type = "button";
      p.title = `模型 ID：${t.targetId} · 来源：${t.source || "manual"}`;
      p.onclick = () => onSelect && onSelect(t.targetId);
      p.addEventListener("contextmenu", (ev) => {
        openContextMenu(ev, [
          { header: t.label || t.targetId },
          { label: "切换到此模型", onClick: () => onSelect && onSelect(t.targetId) },
          typeof onRename === "function" ? {
            label: "重命名标签",
            onClick: () => openRenameModal({
              openModal,
              closeModal,
              title: "重命名模型标签",
              label: "输入新的模型标签：",
              value: t.label || "",
              onConfirm: (next) => onRename(t, next),
            }),
          } : null,
          {
            label: "本地 Agent 生成",
            onClick: () => {
              if (typeof onLocalAgent === "function") onLocalAgent(t);
              else if (typeof onDispatchAgent === "function") onDispatchAgent(t);
              else if (typeof onLocalAi === "function") onLocalAi(t);
            },
          },
          {
            label: "MCP 生成并复制",
            onClick: () => {
              if (typeof onMcpGenerate === "function") onMcpGenerate(t);
              else if (typeof onDispatchAgent === "function") onDispatchAgent(t);
            },
          },
          { sep: true },
          {
            label: "删除模型",
            danger: true,
            onClick: () => onDelete && onDelete(t),
          },
        ], { anchorEl: p });
      });
      pills.appendChild(p);
    });

    const addB = el("button", "dr-btn xs", `+ 添加${labelName}`);
    addB.type = "button";
    addB.onclick = () => openAddPromptTargetModal({ catalog, existingTargets: list, entityLabel: labelName, openModal, closeModal, onAdd });
    pills.appendChild(addB);
    wrap.appendChild(pills);

    if (active) {
      const bar = el("div", "dr-row");
      const localB = el("button", "dr-btn xs cyan", "本地 Agent");
      localB.type = "button";
      localB.title = "派发给 MTNode 本地 Agent 生成并写回";
      localB.onclick = () => {
        if (typeof onLocalAgent === "function") onLocalAgent(active);
        else if (typeof onDispatchAgent === "function") onDispatchAgent(active);
        else if (typeof onLocalAi === "function") onLocalAi(active);
      };
      const mcpB = el("button", "dr-btn xs pri", "MCP 生成");
      mcpB.type = "button";
      mcpB.title = "生成面向第三方 Agent 的 MCP 提示词并复制到剪贴板";
      mcpB.onclick = () => {
        if (typeof onMcpGenerate === "function") onMcpGenerate(active);
        else if (typeof onDispatchAgent === "function") onDispatchAgent(active);
      };
      const rmB = el("button", "dr-btn xs bad", "删除模型");
      rmB.type = "button";
      rmB.onclick = () => onDelete && onDelete(active);
      const copyPB = el("button", "dr-btn xs", "复制提示词");
      copyPB.type = "button";
      copyPB.disabled = !String(active.prompt || "").trim();
      copyPB.title = "复制当前品牌模型的提示词";
      copyPB.onclick = () => copyText(String(active.prompt || ""), "已复制提示词", notify, copyPB);
      const srcChip = el("span", "dr-chip", active.source === "local_ai" ? "本地AI" : active.source === "agent" ? "Agent" : "手动");
      bar.append(srcChip, copyPB, localB, mcpB, rmB);
      wrap.appendChild(bar);
    }
    return wrap;
  }

  function formatAuditTs(ts) {
    if (!ts) return "--";
    const d = new Date(ts);
    if (Number.isNaN(d.getTime())) return String(ts).slice(5, 19);
    const p2 = (n) => String(n).padStart(2, "0");
    return `${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
  }

  /* ── 1C. 作品素材库（全作品汇总 + 引用分镜单行 + 占位补图 + MTNode 素材库双向同步）── */
  function openImportFromAssetLibModal(ctx) {
    const { project, openModal, closeModal, notify, reloadCurrentWork } = ctx;
    const body = el("div", "dr-col");
    body.style.minHeight = "340px";
    const bar = el("div", "dr-row");
    const qInp = el("input", "dr-input sm");
    qInp.placeholder = "搜索 MTNode 素材库（名称 / 分类 / 描述）…";
    qInp.style.flex = "1";
    const scopeSel = el("select", "dr-select sm");
    const og = el("option", "", "导入至：全局素材"); og.value = "global"; scopeSel.appendChild(og);
    (project.chapters || []).forEach((ch) => {
      const o = el("option", "", `导入至：第 ${ch.index} 章 · ${ch.title}`);
      o.value = ch.id;
      scopeSel.appendChild(o);
    });
    const searchB = el("button", "dr-btn sm", "查询");
    bar.append(qInp, scopeSel, searchB);
    body.appendChild(bar);

    const listWrap = el("div", "dr-lib-pick-list");
    listWrap.appendChild(el("div", "dr-mu", "正在读取 MTNode 素材库…"));
    body.appendChild(listWrap);

    const picked = new Set();
    let libItems = [];

    const drawList = () => {
      listWrap.innerHTML = "";
      if (!libItems.length) {
        listWrap.appendChild(el("div", "dr-mu", "未找到匹配的 MTNode 素材库条目。"));
        return;
      }
      libItems.forEach((it) => {
        const row = el("label", "dr-lib-pick-row");
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = picked.has(it.id);
        cb.onchange = () => { if (cb.checked) picked.add(it.id); else picked.delete(it.id); };
        const info = el("div", "dr-col");
        info.style.gap = "2px";
        info.style.flex = "1";
        info.style.minWidth = "0";
        info.append(
          el("div", "", it.displayName || it.rel),
          el("div", "dr-mu dr-mono", `${it.category || "根目录"} · ${it.itemCount || 0} 项`),
        );
        row.append(cb, info);
        listWrap.appendChild(row);
      });
    };

    const loadLib = async () => {
      listWrap.innerHTML = "";
      listWrap.appendChild(el("div", "dr-mu", "正在读取 MTNode 素材库…"));
      const r = await api().directorAgentOp({
        action: "asset_library_list",
        params: { data: { filter: qInp.value.trim(), limit: 120 } },
      });
      if (!r || !r.ok) {
        listWrap.innerHTML = "";
        listWrap.appendChild(el("div", "dr-mu", (r && r.error) || "读取 MTNode 素材库失败"));
        return;
      }
      libItems = Array.isArray(r.assets) ? r.assets : [];
      drawList();
    };
    searchB.onclick = loadLib;
    qInp.addEventListener("keydown", (e) => { if (e.key === "Enter") loadLib(); });
    loadLib();

    openModal("从 MTNode 素材库复制到本作品", body, [
      { label: "取消", onClick: closeModal },
      {
        label: "复制到本作品",
        primary: true,
        onClick: async () => {
          if (!picked.size) { notify("请先勾选要复制的素材", "warn"); return; }
          const sc = scopeSel.value;
          const r = await api().directorAgentOp({
            action: "import_from_asset_library",
            params: {
              workId: project.id,
              chapterId: sc !== "global" ? sc : undefined,
              data: {
                scope: sc !== "global" ? "chapter" : "global",
                libraryAssetIds: Array.from(picked),
                activateInAllChapters: sc === "global",
              },
            },
          });
          if (!r || !r.ok) { notify((r && r.error) || "复制失败", "err"); return; }
          closeModal();
          notify(`已从素材库复制 ${r.count || picked.size} 个素材到本作品`, "ok");
          if (typeof reloadCurrentWork === "function") await reloadCurrentWork();
        },
      },
    ], { wide: true });
  }

  function renderAudioRefGallery({ asset, project, saveProject, rerender, notify, openModal, closeModal, isChapterAsset }) {
    C().syncAssetRefFields(asset);
    const card = el("div", "dr-layer-card");
    bindDropZone(card, {
      allowedKinds: ["audio"],
      notify,
      onDropFiles: async (accepted, rejected) => {
        if (!api().directorImportMedia) { notify("导入接口未就绪", "err"); return; }
        let added = 0;
        for (const f of accepted) {
          const imp = await api().directorImportMedia({ projectId: project.id, srcPath: f.path, category: "audio" });
          if (!imp || !imp.ok || !imp.path) continue;
          const norm = String(imp.path).replace(/\\/g, "/").toLowerCase();
          if (asset.refGallery.some((x) => x && x.path && x.path.replace(/\\/g, "/").toLowerCase() === norm)) continue;
          asset.refGallery.push({
            id: C().uid("rg"),
            label: f.name.replace(/\.[^.]+$/, ""),
            role: asset.refGallery.length === 0 ? "master" : "take",
            path: imp.path,
            isPrimary: asset.refGallery.length === 0,
          });
          added++;
        }
        if (!added) { notify("未新增音频版本（可能重复或导入失败）", "warn"); return; }
        asset.placeholder = false;
        C().syncAssetRefFields(asset);
        saveProject();
        rerender();
        notify(`已拖入并添加 ${added} 个音频版本${rejected.length ? `（已忽略 ${rejected.length} 个不支持的文件）` : ""}`, rejected.length ? "warn" : "ok");
      },
    });
    const hd = el("div", "dr-layer-hd");
    const lt = el("div", "dr-row-nw");
    lt.append(el("span", "dr-lbl", `音频版本画廊 (${asset.refGallery.length})`), el("span", "dr-mu", "支持干声/混音/多版本"));
    const addB = el("button", "dr-btn xs pri", "+ 添加音频");
    addB.onclick = async () => {
      const pick = await api().directorPickFile({
        title: "选择音频文件（可多选）",
        multi: true,
        filters: [{ name: "Audio", extensions: ["mp3", "wav", "ogg", "flac", "aac", "m4a"] }],
      });
      if (!pick || pick.canceled) return;
      const paths = Array.isArray(pick.paths) && pick.paths.length ? pick.paths : pick.path ? [pick.path] : [];
      if (!paths.length) return;
      let added = 0;
      for (const fp of paths) {
        const imp = await api().directorImportMedia({ projectId: project.id, srcPath: fp, category: "audio" });
        if (!imp || !imp.ok || !imp.path) {
          notify((imp && imp.error) || "导入音频失败", "err");
          continue;
        }
        const savedPath = imp.path;
        const norm = String(savedPath).replace(/\\/g, "/").toLowerCase();
        if (asset.refGallery.some((x) => x.path.replace(/\\/g, "/").toLowerCase() === norm)) continue;
        asset.refGallery.push({
          id: C().uid("rg"),
          label: fp.split(/[\\/]/).pop().replace(/\.[^.]+$/, ""),
          role: asset.refGallery.length === 0 ? "master" : "take",
          path: savedPath,
          isPrimary: asset.refGallery.length === 0,
        });
        added++;
      }
      if (!added) return;
      asset.placeholder = false;
      C().syncAssetRefFields(asset);
      saveProject();
      rerender();
      notify(`已复制并添加 ${added} 个音频版本`, "ok");
    };
    hd.append(lt, addB);
    card.appendChild(hd);

    if (!asset.refGallery.length) {
      card.appendChild(el("div", "dr-mu", "暂无音频文件，可点击「+ 添加音频」或在上方直接生成。"));
      return card;
    }

    const listEl = el("div", "dr-audio-ver-list");
    asset.refGallery.forEach((item) => {
      const row = el("div", "dr-audio-ver-row" + (item.isPrimary ? " is-primary" : ""));
      if (item.path) bindFileDrag(row, item.path, { workId: project && project.id, source: "audio-ver" });
      const playB = el("button", "dr-btn xs dr-audio-play-btn", "▶");
      playB.type = "button";
      playB.title = "试听该版本";
      playB.onclick = (ev) => { ev.stopPropagation(); toggleCardAudio(item.path, playB, notify); };

      const nm = el("span", "dr-ellip dr-audio-ver-name", item.label || item.path.split(/[\\/]/).pop());
      nm.title = item.path;
      nm.onclick = () => peekMediaFile(item.path, project, notify, { name: item.label || "" });

      const rSel = el("select", "dr-select sm");
      rSel.style.cssText = "height:20px;font-size:10px;padding:0 3px;width:82px;flex:none;";
      (C().AUDIO_REF_ROLES || []).forEach((rl) => {
        const o = el("option", "", rl.label);
        o.value = rl.id;
        if (item.role === rl.id) o.selected = true;
        rSel.appendChild(o);
      });
      rSel.onchange = () => { item.role = rSel.value; C().syncAssetRefFields(asset); saveProject(); };

      const pBtn = el("button", "dr-btn xs" + (item.isPrimary ? " pri" : ""), item.isPrimary ? "主" : "设主");
      pBtn.type = "button";
      pBtn.onclick = () => {
        asset.refGallery.forEach((g) => { g.isPrimary = g.id === item.id; });
        C().syncAssetRefFields(asset);
        saveProject();
        rerender();
      };
      const rmBtn = el("button", "dr-btn xs bad", "✕");
      rmBtn.type = "button";
      const rmItem = () => {
        const rmNorm = normAssetPathKey(item.path);
        asset.refGallery = asset.refGallery.filter((g) => g.id !== item.id);
        if (asset.mediaPath && normAssetPathKey(asset.mediaPath) === rmNorm) asset.mediaPath = "";
        if (asset.audioProfile && normAssetPathKey(asset.audioProfile.refAudioPath) === rmNorm) {
          asset.audioProfile.refAudioPath = "";
          asset.audioProfile.refText = "";
          asset.audioProfile.standardVoiceId = "";
        }
        if (asset.voiceBinding && normAssetPathKey(asset.voiceBinding.refAudio) === rmNorm) {
          asset.voiceBinding.refAudio = "";
        }
        stopCardAudio();
        C().syncAssetRefFields(asset);
        saveProject();
        rerender();
      };
      rmBtn.onclick = rmItem;

      row.addEventListener("contextmenu", (ev) => {
        openContextMenu(ev, [
          { header: item.label || "音频版本" },
          { label: "试听 / 停止", onClick: () => toggleCardAudio(item.path, playB, notify) },
          { label: "预览波形", onClick: () => peekMediaFile(item.path, project, notify, { name: item.label || "" }) },
          typeof openModal === "function" ? {
            label: "重命名标签",
            onClick: () => openRenameModal({
              openModal, closeModal,
              title: "重命名音频版本",
              label: "输入新的版本名：",
              value: item.label || "",
              onConfirm: (next) => { item.label = next; C().syncAssetRefFields(asset); saveProject(); rerender(); notify("已重命名音频版本", "ok"); },
            }),
          } : null,
          !item.isPrimary ? {
            label: "设为主音频",
            onClick: () => {
              asset.refGallery.forEach((g) => { g.isPrimary = g.id === item.id; });
              C().syncAssetRefFields(asset);
              saveProject();
              rerender();
            },
          } : null,
          item.path ? {
            label: "↑ 上传到展示区…",
            onClick: () => publishToShowcase({ mediaType: "audio", asset, refItem: item, filePath: item.path, project }, notify),
          } : null,
          { label: "在资源管理器中显示", onClick: () => revealFileInExplorer(item.path, notify) },
          { sep: true },
          { label: "移除版本", danger: true, onClick: rmItem },
        ], { anchorEl: row });
      });

      row.append(playB, nm, rSel, pBtn, rmBtn);
      listEl.appendChild(row);
    });
    card.appendChild(listEl);
    return card;
  }

  function renderAudioAssetInspector({ ast, selEntry, ownerCh, isChapterAsset, ctx, iSc }) {
    const { state, project, saveProject, rerender, notify } = ctx;
    if (!ast.audioProfile || typeof ast.audioProfile !== "object") {
      ast.audioProfile = C().createDefaultAudioProfile({ role: C().audioRoleOfAsset(ast) }, ast.voiceBinding);
    }
    const ap = ast.audioProfile;
    const role = ap.role || "voice";
    const audioProvs = state.audioProviders || { voice: [], bgm: [], sfx: [], breezePresets: [] };
    const breezePresets = Array.isArray(audioProvs.breezePresets) ? audioProvs.breezePresets : [];

    // 音频定位切换条：配音 / 背景音乐 / 音效
    const roleSeg = el("div", "dr-seg dr-audio-role-seg");
    roleSeg.style.marginBottom = "10px";
    C().AUDIO_ROLES.forEach((r) => {
      const b = el("button", role === r.id ? "on" : "", `${r.icon} ${r.short}`);
      b.type = "button";
      b.title = r.label;
      b.onclick = () => {
        if (ap.role === r.id) return;
        const hadValues = Array.isArray(ast.spec) && ast.spec.some((x) => x && String(x.value || "").trim());
        ap.role = r.id;
        ap.provider = r.id === "sfx" ? "manual" : "auto";
        if (!hadValues) ast.spec = C().createDefaultSpecForAsset("audio", null, ast.description || "", r.id);
        saveProject();
        rerender();
      };
      roleSeg.appendChild(b);
    });
    iSc.appendChild(roleSeg);

    // 主音频播放器（三频彩色交互波形 + 节拍器试听 + AB 循环 + 段落/标针/歌词点击跳转）
    const primaryAudioPath = C().assetThumbPathOf(ast) || ast.mediaPath || "";
    if (primaryAudioPath && /\.(mp3|wav|ogg|flac|aac|m4a)$/i.test(primaryAudioPath)) {
      if (typeof window.__drStudioAudioCleanup === "function") {
        try { window.__drStudioAudioCleanup(); } catch (_) {}
        window.__drStudioAudioCleanup = null;
      }
      const playerCard = el("div", "dr-audio-player-card");
      const audioEl = document.createElement("audio");
      audioEl.controls = true;
      audioEl.preload = "metadata";
      audioEl.className = "dr-audio-player";
      audioEl.src = mediaUrlOf(primaryAudioPath);

      const waveWrap = el("div", "dr-audio-wave-wrap");
      const waveCanvas = document.createElement("canvas");
      waveCanvas.className = "dr-audio-wave-canvas";
      waveWrap.appendChild(waveCanvas);

      const sectionsList = C().normalizeAudioSections ? C().normalizeAudioSections(ap.sections) : [];
      const markersList = C().normalizeAudioMarkers ? C().normalizeAudioMarkers(ap.markers) : [];
      const lyricsList = C().normalizeLyricsCues ? C().normalizeLyricsCues(ap.lyricsCues) : [];
      const beatCfgLocal = (Number(ap.bpm) > 0 || (Array.isArray(ap.beatGrid) && ap.beatGrid.length >= 2))
        ? {
            bpm: Number(ap.bpm) || 0,
            beatOffsetSec: Number(ap.beatOffsetSec) || 0,
            timeSignature: ap.timeSignature || { num: 4, den: 4 },
            beatGrid: Array.isArray(ap.beatGrid) ? ap.beatGrid : [],
          }
        : null;

      let waveEnv = null;
      let bandFocus = "all";
      let showEnergyLine = true;
      let loopA = null;
      let loopB = null;
      let abLoopOn = false;
      let metroOn = false;
      let metroCtx = null;
      let lastMetroBeatKey = "";
      let rafId = 0;

      const drawWave = () => {
        if (!waveCanvas.isConnected) return;
        const dpr = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
        const cssW = Math.max(120, waveWrap.clientWidth || 300);
        const cssH = 68;
        const W = Math.round(cssW * dpr);
        const H = Math.round(cssH * dpr);
        if (waveCanvas.width !== W) waveCanvas.width = W;
        if (waveCanvas.height !== H) waveCanvas.height = H;
        const g = waveCanvas.getContext("2d");
        if (!g) return;
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.clearRect(0, 0, W, H);
        const dur = Math.max(0.1, (waveEnv && waveEnv.duration) || Number(audioEl.duration) || Number(ap.durationSec) || 30);

        // 段落顶带
        const secBarH = sectionsList.length ? Math.round(10 * dpr) : 0;
        if (sectionsList.length) {
          sectionsList.forEach((s) => {
            const x0 = Math.round((s.startSec / dur) * W);
            const x1 = Math.round((s.endSec / dur) * W);
            g.fillStyle = s.color || "#38bdf8";
            g.globalAlpha = 0.55;
            g.fillRect(x0, 0, Math.max(1, x1 - x0), secBarH);
          });
          g.globalAlpha = 1;
        }

        // AB 循环遮罩
        if (loopA !== null && loopB !== null && loopB > loopA) {
          const ax = Math.round((loopA / dur) * W);
          const bx = Math.round((loopB / dur) * W);
          g.fillStyle = "rgba(34, 211, 238, 0.16)";
          g.fillRect(ax, secBarH, Math.max(1, bx - ax), H - secBarH);
          g.fillStyle = "#22d3ee";
          g.fillRect(ax, 0, Math.max(1, Math.round(dpr)), H);
          g.fillRect(bx, 0, Math.max(1, Math.round(dpr)), H);
        }

        // 分层三频段纯色堆叠波形 + 平滑 RMS 能量线（复用 NLE 渲染器）
        const waveTop = secBarH + Math.round(2 * dpr);
        const waveH = Math.max(12, H - waveTop - Math.round(2 * dpr));
        const baseY = waveTop + waveH;
        if (waveEnv && waveEnv.peaks && waveEnv.count > 0) {
          const hasRgb = !!(waveEnv.low && waveEnv.mid && waveEnv.high);
          const peakYs = new Float32Array(W);
          const rmsYs = new Float32Array(W);
          const lowVals = new Float32Array(W);
          const midVals = new Float32Array(W);
          const highVals = new Float32Array(W);
          const fluxVals = waveEnv.flux ? new Float32Array(W) : null;
          for (let x = 0; x < W; x++) {
            const i0 = Math.floor((x / W) * waveEnv.count);
            const i1 = Math.min(waveEnv.count - 1, Math.max(i0, Math.floor(((x + 1) / W) * waveEnv.count)));
            let pk = 0; let rm = 0; let lv = 0; let mv = 0; let hv = 0; let fl = 0; let n = 0;
            for (let k = i0; k <= i1; k++) {
              if (waveEnv.peaks[k] > pk) pk = waveEnv.peaks[k];
              if (waveEnv.rms[k] > rm) rm = waveEnv.rms[k];
              if (hasRgb) { lv += waveEnv.low[k]; mv += waveEnv.mid[k]; hv += waveEnv.high[k]; }
              if (fluxVals && waveEnv.flux[k] > fl) fl = waveEnv.flux[k];
              n++;
            }
            peakYs[x] = baseY - Math.round((pk / 255) * waveH);
            rmsYs[x] = baseY - Math.round((rm / 255) * waveH);
            if (hasRgb && n > 0) {
              lowVals[x] = lv / (n * 255);
              midVals[x] = mv / (n * 255);
              highVals[x] = hv / (n * 255);
            }
            if (fluxVals) fluxVals[x] = fl / 255;
          }
          const nlePainter = window.MTDirectorNLE && window.MTDirectorNLE.paintThreeBandColumns;
          if (hasRgb && typeof nlePainter === "function") {
            nlePainter(g, {
              W,
              baseY,
              usableH: waveH,
              dpr,
              peakYs,
              rmsYs,
              lowVals,
              midVals,
              highVals,
              fluxVals,
              bandFocus,
              showEnergyLine,
            });
          } else {
            g.fillStyle = "#34d399";
            g.globalAlpha = 0.72;
            for (let x = 0; x < W; x++) {
              if (rmsYs[x] < baseY) g.fillRect(x, rmsYs[x], 1, baseY - rmsYs[x]);
            }
            g.globalAlpha = 1;
          }
        } else {
          g.fillStyle = "rgba(148,163,184,0.28)";
          g.fillRect(0, Math.round(waveTop + waveH / 2), W, Math.max(1, Math.round(dpr)));
        }

        // 瞬态标针
        if (markersList.length) {
          const kindColor = new Map((C().AUDIO_MARKER_KINDS || []).map((k) => [k.id, k.color]));
          markersList.forEach((m) => {
            const mx = Math.round((m.timeSec / dur) * W);
            g.fillStyle = kindColor.get(m.kind) || "#f87171";
            g.globalAlpha = 0.85;
            g.fillRect(mx, 0, Math.max(1, Math.round(dpr)), H);
          });
          g.globalAlpha = 1;
        }

        // 播放头
        const curT = Number(audioEl.currentTime) || 0;
        const px = Math.round(Math.max(0, Math.min(1, curT / dur)) * W);
        g.fillStyle = "#ffffff";
        g.fillRect(px, 0, Math.max(1, Math.round(1.5 * dpr)), H);
      };

      const playClick = (isDownbeat) => {
        try {
          if (!metroCtx) {
            const AC = window.AudioContext || window.webkitAudioContext;
            if (!AC) return;
            metroCtx = new AC();
          }
          if (metroCtx.state === "suspended") void metroCtx.resume();
          const now = metroCtx.currentTime;
          const osc = metroCtx.createOscillator();
          const gain = metroCtx.createGain();
          osc.type = "triangle";
          osc.frequency.setValueAtTime(isDownbeat ? 1200 : 800, now);
          gain.gain.setValueAtTime(isDownbeat ? 0.24 : 0.14, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
          osc.connect(gain);
          gain.connect(metroCtx.destination);
          osc.start(now);
          osc.stop(now + 0.05);
        } catch (_) {}
      };

      const tcReadout = el("span", "dr-mu dr-mono", "0.000s");
      const updateLoop = () => {
        if (!waveCanvas.isConnected) return;
        const cur = Number(audioEl.currentTime) || 0;
        if (abLoopOn && loopA !== null && loopB !== null && loopB > loopA && cur >= loopB) {
          audioEl.currentTime = loopA;
        }
        const bb = beatCfgLocal && C().formatBarBeat ? C().formatBarBeat(cur, beatCfgLocal) : "";
        tcReadout.textContent = `${cur.toFixed(3)}s${bb ? " · " + bb : ""}`;
        if (metroOn && !audioEl.paused && beatCfgLocal && C().computeBeatTimesInRange) {
          const near = C().computeBeatTimesInRange(beatCfgLocal, Math.max(0, cur - 0.04), cur + 0.015, 1);
          if (near.length) {
            const b = near[near.length - 1];
            const key = `${b.bar}:${b.beat}:${b.timeSec}`;
            if (key !== lastMetroBeatKey && Math.abs(cur - b.timeSec) <= 0.045) {
              lastMetroBeatKey = key;
              playClick(!!b.isDownbeat);
            }
          }
        }
        drawWave();
        if (!audioEl.paused) rafId = requestAnimationFrame(updateLoop);
        else rafId = 0;
      };

      const seekTo = (t, autoPlay) => {
        const clamped = Math.max(0, Number(t) || 0);
        try { audioEl.currentTime = clamped; } catch (_) {}
        lastMetroBeatKey = "";
        drawWave();
        const bb = beatCfgLocal && C().formatBarBeat ? C().formatBarBeat(clamped, beatCfgLocal) : "";
        tcReadout.textContent = `${clamped.toFixed(3)}s${bb ? " · " + bb : ""}`;
        if (autoPlay && audioEl.paused) void audioEl.play().catch(() => {});
      };

      waveWrap.addEventListener("pointerdown", (ev) => {
        const doScrub = (e2) => {
          const rect = waveWrap.getBoundingClientRect();
          const frac = Math.max(0, Math.min(1, (e2.clientX - rect.left) / Math.max(1, rect.width)));
          const dur = Math.max(0.1, (waveEnv && waveEnv.duration) || Number(audioEl.duration) || Number(ap.durationSec) || 30);
          seekTo(frac * dur, false);
        };
        doScrub(ev);
        const onMove = (e2) => doScrub(e2);
        const onUp = () => { window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", onUp); };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
      });

      audioEl.addEventListener("play", () => {
        if (!rafId) rafId = requestAnimationFrame(updateLoop);
      });
      audioEl.addEventListener("pause", () => {
        if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
        drawWave();
      });
      audioEl.addEventListener("seeked", drawWave);
      audioEl.addEventListener("loadedmetadata", drawWave);

      window.__drStudioAudioCleanup = () => {
        if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
        try { audioEl.pause(); } catch (_) {}
        if (metroCtx) { try { metroCtx.close(); } catch (_) {} metroCtx = null; }
      };

      const abRow = el("div", "dr-audio-ab-row");
      const metroBtn = el("button", "dr-btn xs", "🥁 节拍器");
      metroBtn.type = "button";
      metroBtn.disabled = !beatCfgLocal;
      metroBtn.title = beatCfgLocal ? `按 ${beatCfgLocal.bpm} BPM / t0=${beatCfgLocal.beatOffsetSec}s 叠加滴答声校验对齐` : "请先设置浮点 BPM 或由外部 MCP 写入";
      metroBtn.onclick = () => {
        metroOn = !metroOn;
        lastMetroBeatKey = "";
        metroBtn.classList.toggle("on", metroOn);
        if (metroOn) playClick(true);
      };
      const setABtn = el("button", "dr-btn xs", "设A");
      setABtn.type = "button";
      setABtn.onclick = () => { loopA = Number(audioEl.currentTime) || 0; if (loopB !== null && loopB <= loopA) loopB = null; drawWave(); };
      const setBBtn = el("button", "dr-btn xs", "设B");
      setBBtn.type = "button";
      setBBtn.onclick = () => {
        const cur = Number(audioEl.currentTime) || 0;
        if (loopA === null) loopA = 0;
        if (cur > loopA + 0.05) { loopB = cur; abLoopOn = true; loopBtn.classList.add("on"); }
        drawWave();
      };
      const loopBtn = el("button", "dr-btn xs", "🔁 AB");
      loopBtn.type = "button";
      loopBtn.onclick = () => {
        abLoopOn = !abLoopOn;
        loopBtn.classList.toggle("on", abLoopOn);
      };
      const clrAbBtn = el("button", "dr-btn xs", "清AB");
      clrAbBtn.type = "button";
      clrAbBtn.onclick = () => { loopA = null; loopB = null; abLoopOn = false; loopBtn.classList.remove("on"); drawWave(); };
      abRow.append(tcReadout, el("div", "dr-spacer", ""), metroBtn, setABtn, setBBtn, loopBtn, clrAbBtn);

      const pMeta = el("div", "dr-row dr-between");
      const pvBtn = el("button", "dr-btn xs", "波形预览");
      pvBtn.type = "button";
      pvBtn.dataset.drPeekTrigger = "1";
      pvBtn.onclick = () => peekMediaFile(primaryAudioPath, project, notify);
      const scAudBtn = el("button", "dr-btn xs", "↑ 展示区");
      scAudBtn.type = "button";
      scAudBtn.title = "一键上传该音频到展示区（携带关键提示词）";
      scAudBtn.onclick = () => publishToShowcase({ mediaType: "audio", asset: ast, filePath: primaryAudioPath, project }, notify);
      const audActs = el("div", "dr-row");
      audActs.style.gap = "4px";
      audActs.append(pvBtn, scAudBtn);
      pMeta.append(
        el("span", "dr-mu dr-mono dr-ellip", primaryAudioPath.split(/[\\/]/).pop()),
        audActs,
      );
      const specLeg = el("div", "dr-audio-wave-legend");
      const specChips = el("div", "dr-row-nw");
      specChips.style.gap = "3px";
      const specReadout = el("span", "dr-wave-readout dr-mono", "悬停查看频段占比");
      const mkChip = (id, lbl, color) => {
        const b = el("button", "dr-wave-chip" + (bandFocus === id ? " on" : ""));
        b.type = "button";
        b.dataset.band = id;
        if (color) {
          const d = el("span", "dr-wave-dot");
          d.style.background = color;
          b.appendChild(d);
        }
        b.appendChild(el("span", "", lbl));
        b.onclick = () => {
          bandFocus = (id !== "all" && bandFocus === id) ? "all" : id;
          specChips.querySelectorAll(".dr-wave-chip[data-band]").forEach((x) => x.classList.toggle("on", x.dataset.band === bandFocus));
          drawWave();
        };
        return b;
      };
      specChips.append(
        mkChip("all", "全", ""),
        mkChip("low", "低 鼓", "#f85149"),
        mkChip("mid", "中 琴/人", "#f5b82e"),
        mkChip("high", "高 镲/弦", "#22d3ee"),
      );
      const eChip = el("button", "dr-wave-chip on", "能量");
      eChip.type = "button";
      eChip.onclick = () => {
        showEnergyLine = !showEnergyLine;
        eChip.classList.toggle("on", showEnergyLine);
        drawWave();
      };
      specChips.appendChild(eChip);
      specLeg.append(specChips, specReadout);

      waveWrap.addEventListener("pointermove", (ev) => {
        if (!waveEnv || !window.MTDirectorNLE || typeof window.MTDirectorNLE.sampleWaveAtTime !== "function") return;
        const rect = waveWrap.getBoundingClientRect();
        const frac = Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(1, rect.width)));
        const dur = Math.max(0.1, waveEnv.duration || Number(audioEl.duration) || Number(ap.durationSec) || 30);
        const t = frac * dur;
        const s = window.MTDirectorNLE.sampleWaveAtTime(waveEnv, t);
        if (!s) return;
        const tag = window.MTDirectorNLE.describeSpectralMoment(s);
        specReadout.textContent = `${t.toFixed(2)}s · 低${s.lowPct}% 中${s.midPct}% 高${s.highPct}% · ${tag}`;
      });
      waveWrap.addEventListener("pointerleave", () => {
        specReadout.textContent = "悬停查看频段占比";
      });

      playerCard.append(waveWrap, specLeg, audioEl, abRow, pMeta);

      // 段落 / 标针 / 歌词点击跳转栏
      if (sectionsList.length || markersList.length || lyricsList.length) {
        let jTab = sectionsList.length ? "sections" : markersList.length ? "markers" : "lyrics";
        const jTabs = el("div", "dr-audio-jump-tabs");
        const jList = el("div", "dr-audio-jump-list");
        const tabBtns = [];
        const renderJumpList = () => {
          jList.innerHTML = "";
          tabBtns.forEach((tb) => tb.classList.toggle("on", tb.dataset.jtab === jTab));
          if (jTab === "sections") {
            sectionsList.forEach((s) => {
              const row = el("button", "dr-audio-jump-item", "");
              row.type = "button";
              row.append(el("span", "dr-mu dr-mono", `${s.startSec.toFixed(2)}s`), el("span", "dr-ellip", s.label));
              row.onclick = () => seekTo(s.startSec, true);
              jList.appendChild(row);
            });
          } else if (jTab === "markers") {
            const kMap = new Map((C().AUDIO_MARKER_KINDS || []).map((k) => [k.id, k]));
            markersList.forEach((m) => {
              const km = kMap.get(m.kind) || { label: m.kind, color: "#f87171" };
              const row = el("button", "dr-audio-jump-item", "");
              row.type = "button";
              const dot = el("span", "dr-audio-mrk-dot", "");
              dot.style.background = km.color;
              row.append(dot, el("span", "dr-mu dr-mono", `${m.timeSec.toFixed(3)}s`), el("span", "dr-ellip", `${m.label}${m.instrument ? " · " + m.instrument : ""}`));
              row.onclick = () => seekTo(m.timeSec, true);
              jList.appendChild(row);
            });
          } else {
            lyricsList.forEach((q) => {
              const row = el("button", "dr-audio-jump-item", "");
              row.type = "button";
              row.append(el("span", "dr-mu dr-mono", `${q.startSec.toFixed(2)}s`), el("span", "dr-ellip", q.text));
              row.onclick = () => seekTo(q.startSec, true);
              jList.appendChild(row);
            });
          }
        };
        if (sectionsList.length) {
          const b = el("button", "dr-btn xs", `段落 (${sectionsList.length})`); b.type = "button"; b.dataset.jtab = "sections";
          b.onclick = () => { jTab = "sections"; renderJumpList(); };
          tabBtns.push(b); jTabs.appendChild(b);
        }
        if (markersList.length) {
          const b = el("button", "dr-btn xs", `标针 (${markersList.length})`); b.type = "button"; b.dataset.jtab = "markers";
          b.onclick = () => { jTab = "markers"; renderJumpList(); };
          tabBtns.push(b); jTabs.appendChild(b);
        }
        if (lyricsList.length) {
          const b = el("button", "dr-btn xs", `歌词 (${lyricsList.length})`); b.type = "button"; b.dataset.jtab = "lyrics";
          b.onclick = () => { jTab = "lyrics"; renderJumpList(); };
          tabBtns.push(b); jTabs.appendChild(b);
        }
        renderJumpList();
        playerCard.append(jTabs, jList);
      }

      iSc.appendChild(playerCard);

      // 异步复用 NLE 三频波形解码缓存绘制
      const nleApi = window.MTDirectorNLE;
      if (nleApi && typeof nleApi.loadAudioWaveData === "function") {
        requestAnimationFrame(drawWave);
        nleApi.loadAudioWaveData(primaryAudioPath).then((env) => {
          if (env && waveCanvas.isConnected) {
            waveEnv = env;
            drawWave();
          }
        }).catch(() => {});
      } else {
        requestAnimationFrame(drawWave);
      }
    }

    // 多音频版本画廊
    iSc.appendChild(renderAudioRefGallery({
      asset: ast,
      project,
      saveProject,
      rerender,
      notify,
      openModal: ctx.openModal,
      closeModal: ctx.closeModal,
      isChapterAsset,
    }));

    // 定位专属生成面板
    const genCard = el("div", "dr-layer-card");
    const gHd = el("div", "dr-layer-hd");
    const rInfo = C().audioRoleInfo(role);
    gHd.append(
      el("span", "dr-layer-badge", `${rInfo.icon} ${rInfo.label}`),
      el("span", "dr-mu", role === "bgm" ? "Suno / YuE2" : role === "voice" ? "Breeze / DeepSeek / MOSS" : "导入 / Agent"),
    );
    genCard.appendChild(gHd);

    const runAudioGen = async (extraOpts) => {
      if (!window.MTDirectorMcp || typeof window.MTDirectorMcp.execute !== "function") { notify("导演台执行桥未就绪", "err"); return; }
      if (ctx.saveProjectNow) await ctx.saveProjectNow();
      notify(`正在生成${rInfo.short}…`, "ok");
      const r = await window.MTDirectorMcp.execute("generate_asset_audio", {
        workId: project.id,
        chapterId: isChapterAsset ? ownerCh.id : undefined,
        assetId: ast.id,
        data: Object.assign({ scope: isChapterAsset ? "chapter" : "global", role }, extraOpts || {}),
      }, { fromUi: true });
      if (!r || !r.ok) { notify((r && r.error) || "音频生成失败", "err"); return; }
      notify(`${rInfo.short}生成成功（${r.engine || "AI"}）`, "ok");
      if (ctx.reloadCurrentWork) await ctx.reloadCurrentWork();
    };

    if (role === "voice") {
      const kv = el("div", "dr-kv");
      // 绑定角色
      kv.appendChild(el("span", "dr-mu", "绑定角色"));
      const chSel = el("select", "dr-select sm");
      const emptyO = el("option", "", "（不绑定特定角色）"); emptyO.value = ""; chSel.appendChild(emptyO);
      (project.global.assets || []).filter((x) => x && x.kind === "character").forEach((c) => {
        const o = el("option", "", `${c.name} (@${c.handle || c.name})`);
        o.value = c.id;
        if (ap.characterId === c.id) o.selected = true;
        chSel.appendChild(o);
      });
      chSel.onchange = () => { ap.characterId = chSel.value; saveProject(); };
      kv.appendChild(chSel);

      // 提供商
      kv.appendChild(el("span", "dr-mu", "配音提供商"));
      const provSel = el("select", "dr-select sm");
      const vProvs = (audioProvs.voice && audioProvs.voice.length) ? audioProvs.voice : [
        { id: "auto", label: "自动选择就绪引擎", statusText: "" },
        { id: "breeze", label: "Breeze TTS 2（本地）", statusText: "" },
        { id: "deepseek_tts", label: "DeepSeek 语音（云端）", statusText: "" },
        { id: "mosstts", label: "MOSS-TTS-Nano（内置）", statusText: "" },
      ];
      vProvs.forEach((p) => {
        const o = el("option", "", `${p.label}${p.statusText ? " · " + p.statusText : ""}`);
        o.value = p.id;
        if ((ap.provider || "auto") === p.id) o.selected = true;
        provSel.appendChild(o);
      });
      provSel.onchange = () => {
        ap.provider = provSel.value;
        if (!ast.voiceBinding) ast.voiceBinding = {};
        ast.voiceBinding.engine = ap.provider;
        saveProject();
        rerender();
      };
      kv.appendChild(provSel);

      if (ap.provider === "deepseek_tts") {
        kv.appendChild(el("span", "dr-mu", "DeepSeek 音色"));
        const dsSel = el("select", "dr-select sm");
        [["stella", "stella（女声）"], ["tide", "tide（男声）"]].forEach(([v, l]) => {
          const o = el("option", "", l); o.value = v; if (ap.deepseekVoice === v) o.selected = true; dsSel.appendChild(o);
        });
        dsSel.onchange = () => { ap.deepseekVoice = dsSel.value; saveProject(); };
        kv.appendChild(dsSel);
      } else {
        kv.appendChild(el("span", "dr-mu", "预设音色"));
        if (breezePresets.length) {
          const prSel = el("select", "dr-select sm");
          const noneO = el("option", "", "（自动 / 使用参考音频）"); noneO.value = ""; prSel.appendChild(noneO);
          breezePresets.forEach((bp) => {
            const id = String(bp.id || bp.presetId || "");
            const o = el("option", "", String(bp.name || bp.label || id));
            o.value = id;
            if (ap.voicePresetId === id) o.selected = true;
            prSel.appendChild(o);
          });
          prSel.onchange = () => {
            ap.voicePresetId = prSel.value;
            if (!ast.voiceBinding) ast.voiceBinding = {};
            ast.voiceBinding.presetId = ap.voicePresetId;
            saveProject();
          };
          kv.appendChild(prSel);
        } else {
          const prInp = el("input", "dr-input sm");
          prInp.value = ap.voicePresetId || "";
          prInp.placeholder = "Breeze 预设音色 ID（可选）";
          prInp.onchange = () => {
            ap.voicePresetId = prInp.value.trim();
            if (!ast.voiceBinding) ast.voiceBinding = {};
            ast.voiceBinding.presetId = ap.voicePresetId;
            saveProject();
          };
          kv.appendChild(prInp);
        }

        kv.appendChild(el("span", "dr-mu", "克隆参考音"));
        const refRow = el("div", "dr-row-nw");
        const refInp = el("input", "dr-input sm dr-mono");
        refInp.style.flex = "1";
        refInp.value = ap.refAudioPath || "";
        refInp.placeholder = "可选：音色克隆样本路径";
        refInp.onchange = () => {
          ap.refAudioPath = refInp.value.trim();
          if (!ast.voiceBinding) ast.voiceBinding = {};
          ast.voiceBinding.refAudio = ap.refAudioPath;
          saveProject();
        };
        const refPick = el("button", "dr-btn xs", "选");
        refPick.type = "button";
        refPick.onclick = async () => {
          const pick = await api().directorPickFile({ title: "选择音色参考音频", filters: [{ name: "Audio", extensions: ["wav", "mp3", "m4a", "flac", "ogg"] }] });
          if (!pick || pick.canceled || !pick.path) return;
          const imp = await api().directorImportMedia({ projectId: project.id, srcPath: pick.path, category: "audio" });
          if (!imp || !imp.ok || !imp.path) { notify((imp && imp.error) || "导入参考音频失败", "err"); return; }
          ap.refAudioPath = imp.path;
          refInp.value = ap.refAudioPath;
          if (!ast.voiceBinding) ast.voiceBinding = {};
          ast.voiceBinding.refAudio = ap.refAudioPath;
          saveProject();
        };
        refRow.append(refInp, refPick);
        kv.appendChild(refRow);

        kv.appendChild(el("span", "dr-mu", "模式 / 语速"));
        const msRow = el("div", "dr-row-nw");
        const modeSel = el("select", "dr-select sm");
        [["auto", "自动"], ["clone", "克隆"], ["design", "设计"]].forEach(([v, l]) => {
          const o = el("option", "", l); o.value = v; if ((ap.voiceMode || "auto") === v) o.selected = true; modeSel.appendChild(o);
        });
        modeSel.onchange = () => { ap.voiceMode = modeSel.value; saveProject(); };
        const spdInp = el("input", "dr-input sm dr-mono");
        spdInp.type = "number"; spdInp.step = "0.05"; spdInp.min = "0.5"; spdInp.max = "2";
        spdInp.style.width = "64px";
        spdInp.value = String(ap.speed || 1);
        spdInp.onchange = () => { ap.speed = Math.max(0.5, Math.min(2, Number(spdInp.value) || 1)); saveProject(); };
        const clLbl = el("label", "dr-row-nw");
        const clCb = document.createElement("input"); clCb.type = "checkbox"; clCb.checked = !!ap.useCloud;
        clCb.onchange = () => { ap.useCloud = clCb.checked; saveProject(); };
        clLbl.append(clCb, el("span", "dr-mu", "☁云"));
        msRow.append(modeSel, spdInp, el("span", "dr-mu", "x"), clLbl);
        kv.appendChild(msRow);
      }

      genCard.appendChild(kv);
      const instTa = createAutoTextarea("dr-textarea sm dr-auto-ta", { rows: 2, value: ap.instruction || "", placeholder: "语气 / 情绪表演指令（如：低沉冷静、语速克制、略带疲惫）" });
      instTa.oninput = () => { ap.instruction = instTa.value; saveProject(true); };
      const lineTa = createAutoTextarea("dr-textarea sm dr-auto-ta", { rows: 3, value: ap.sampleLine || "", placeholder: "试听台词 / 配音正文（生成后自动加入音频版本并设为主音频）" });
      lineTa.oninput = () => { ap.sampleLine = lineTa.value; saveProject(true); };
      const genB = el("button", "dr-btn pri sm", "🎙 生成配音");
      genB.type = "button";
      genB.onclick = () => runAudioGen({ text: lineTa.value, instruction: instTa.value });
      genCard.append(instTa, lineTa, genB);
    } else if (role === "bgm") {
      const kv = el("div", "dr-kv");
      kv.appendChild(el("span", "dr-mu", "配乐提供商"));
      const provSel = el("select", "dr-select sm");
      const bProvs = (audioProvs.bgm && audioProvs.bgm.length) ? audioProvs.bgm : [
        { id: "auto", label: "自动选择就绪引擎", statusText: "" },
        { id: "suno", label: "Suno（云端 MCP 配乐）", statusText: "" },
        { id: "yue2", label: "YuE2（本地配乐生成）", statusText: "" },
      ];
      bProvs.forEach((p) => {
        const o = el("option", "", `${p.label}${p.statusText ? " · " + p.statusText : ""}`);
        o.value = p.id;
        if ((ap.provider || "auto") === p.id) o.selected = true;
        provSel.appendChild(o);
      });
      provSel.onchange = () => { ap.provider = provSel.value; saveProject(); rerender(); };
      kv.appendChild(provSel);

      kv.appendChild(el("span", "dr-mu", "时长 / BPM"));
      const dbRow = el("div", "dr-row-nw");
      const durInp = el("input", "dr-input sm dr-mono");
      durInp.type = "number"; durInp.min = "5"; durInp.max = "300"; durInp.style.width = "62px";
      durInp.value = String(ap.durationSec || 30);
      durInp.onchange = () => { ap.durationSec = Math.max(5, Math.min(300, Number(durInp.value) || 30)); saveProject(); };
      const bpmInp = el("input", "dr-input sm dr-mono");
      bpmInp.type = "number"; bpmInp.min = "0"; bpmInp.max = "400"; bpmInp.step = "0.01"; bpmInp.style.width = "72px";
      bpmInp.value = String(ap.bpm || 0); bpmInp.placeholder = "BPM";
      bpmInp.title = "支持 0.01 浮点精度（如 187.5），避免长曲目脱拍漂移";
      bpmInp.onchange = () => { ap.bpm = C().normalizeBpm ? C().normalizeBpm(bpmInp.value) : Math.max(0, Math.round((Number(bpmInp.value) || 0) * 100) / 100); saveProject(); };
      const lpLbl = el("label", "dr-row-nw");
      const lpCb = document.createElement("input"); lpCb.type = "checkbox"; lpCb.checked = !!ap.loopable;
      lpCb.onchange = () => { ap.loopable = lpCb.checked; saveProject(); };
      lpLbl.append(lpCb, el("span", "dr-mu", "循环"));
      dbRow.append(durInp, el("span", "dr-mu", "s"), bpmInp, lpLbl);
      kv.appendChild(dbRow);

      kv.appendChild(el("span", "dr-mu", "首拍 t0 / 拍号"));
      const phaseRow = el("div", "dr-row-nw");
      const t0Inp = el("input", "dr-input sm dr-mono");
      t0Inp.type = "number"; t0Inp.min = "0"; t0Inp.step = "0.001"; t0Inp.style.width = "78px";
      t0Inp.value = String(ap.beatOffsetSec || 0); t0Inp.title = "首拍相位偏移（秒，精度 1ms）";
      t0Inp.onchange = () => { ap.beatOffsetSec = C().round3(Math.max(0, Number(t0Inp.value) || 0)); saveProject(); };
      const tsSel = el("select", "dr-select sm");
      const curTs = C().normalizeTimeSignature ? C().normalizeTimeSignature(ap.timeSignature) : { num: 4, den: 4 };
      const curTsStr = `${curTs.num}/${curTs.den}`;
      ["4/4", "3/4", "6/8", "2/4", "5/4", "7/8"].forEach((s) => {
        const o = el("option", "", s); o.value = s; if (s === curTsStr) o.selected = true; tsSel.appendChild(o);
      });
      tsSel.onchange = () => { ap.timeSignature = C().normalizeTimeSignature(tsSel.value); saveProject(); };
      phaseRow.append(t0Inp, el("span", "dr-mu", "s"), tsSel);
      kv.appendChild(phaseRow);

      kv.appendChild(el("span", "dr-mu", "曲名 / 格式"));
      const tfRow = el("div", "dr-row-nw");
      const ttlInp = el("input", "dr-input sm");
      ttlInp.style.flex = "1";
      ttlInp.value = ap.title || "";
      ttlInp.placeholder = "曲目标题（Suno 可选）";
      ttlInp.onchange = () => { ap.title = ttlInp.value; saveProject(); };
      const fmtSel = el("select", "dr-select sm");
      [["mp3", "MP3"], ["wav", "WAV"]].forEach(([v, l]) => {
        const o = el("option", "", l); o.value = v; if ((ap.format || "mp3") === v) o.selected = true; fmtSel.appendChild(o);
      });
      fmtSel.onchange = () => { ap.format = fmtSel.value; saveProject(); };
      tfRow.append(ttlInp, fmtSel);
      kv.appendChild(tfRow);

      kv.appendChild(el("span", "dr-mu", "人声 / 选项"));
      const optRow = el("div", "dr-row-nw");
      const instLbl = el("label", "dr-row-nw");
      const instCb = document.createElement("input"); instCb.type = "checkbox"; instCb.checked = !!ap.instrumental;
      instCb.onchange = () => { ap.instrumental = instCb.checked; saveProject(); };
      instLbl.append(instCb, el("span", "dr-mu", "纯音乐"));
      const vgSel = el("select", "dr-select sm");
      [["", "人声默认"], ["m", "男声"], ["f", "女声"]].forEach(([v, l]) => {
        const o = el("option", "", l); o.value = v; if ((ap.vocalGender || "") === v) o.selected = true; vgSel.appendChild(o);
      });
      vgSel.onchange = () => { ap.vocalGender = vgSel.value; saveProject(); };
      const clLbl = el("label", "dr-row-nw");
      const clCb = document.createElement("input"); clCb.type = "checkbox"; clCb.checked = !!ap.useCloud;
      clCb.onchange = () => { ap.useCloud = clCb.checked; saveProject(); };
      clLbl.append(clCb, el("span", "dr-mu", "☁云"));
      optRow.append(instLbl, vgSel, clLbl);
      kv.appendChild(optRow);
      genCard.appendChild(kv);

      const styleTa = createAutoTextarea("dr-textarea sm dr-auto-ta", { rows: 2, value: ap.styleTags || "", placeholder: "Suno / YuE2 风格标签（如：cinematic orchestral, dark synth bass, war drums, 120 BPM）" });
      styleTa.oninput = () => { ap.styleTags = styleTa.value; saveProject(true); };
      const negTa = createAutoTextarea("dr-textarea sm dr-auto-ta", { rows: 1, value: ap.negativeTags || "", placeholder: "排除标签（可选，如：vocals, pop, lo-fi）" });
      negTa.oninput = () => { ap.negativeTags = negTa.value; saveProject(true); };
      const lyrTa = createAutoTextarea("dr-textarea sm dr-mono dr-auto-ta", { rows: 4, value: ap.lyrics || "", placeholder: "歌词 / 曲式段落（可选，如 [Intro] / [Verse] / [Chorus]）" });
      lyrTa.oninput = () => { ap.lyrics = lyrTa.value; saveProject(true); };
      const genB = el("button", "dr-btn pri sm", "🎵 生成背景音乐");
      genB.type = "button";
      genB.onclick = () => runAudioGen({
        style: styleTa.value,
        negativeTags: negTa.value,
        lyrics: lyrTa.value,
        title: ap.title || ast.name,
        instrumental: !!ap.instrumental,
        vocalGender: ap.vocalGender,
        durationSec: Number(ap.durationSec) || 30,
        format: ap.format || "mp3",
      });
      genCard.append(styleTa, negTa, lyrTa, genB);
    } else {
      const kv = el("div", "dr-kv");
      kv.appendChild(el("span", "dr-mu", "音效分类"));
      const sSel = el("select", "dr-select sm");
      (C().AUDIO_SFX_CATEGORIES || []).forEach((c) => {
        const o = el("option", "", c.label); o.value = c.id; if ((ap.sfxCategory || "foley") === c.id) o.selected = true; sSel.appendChild(o);
      });
      sSel.onchange = () => { ap.sfxCategory = sSel.value; saveProject(); };
      kv.appendChild(sSel);

      kv.appendChild(el("span", "dr-mu", "时长 / 循环"));
      const dlRow = el("div", "dr-row-nw");
      const durInp = el("input", "dr-input sm dr-mono");
      durInp.type = "number"; durInp.step = "0.5"; durInp.min = "0.5"; durInp.max = "120"; durInp.style.width = "64px";
      durInp.value = String(ap.durationSec || 3);
      durInp.onchange = () => { ap.durationSec = Math.max(0.5, Number(durInp.value) || 3); saveProject(); };
      const lpLbl = el("label", "dr-row-nw");
      const lpCb = document.createElement("input"); lpCb.type = "checkbox"; lpCb.checked = !!ap.loopable;
      lpCb.onchange = () => { ap.loopable = lpCb.checked; saveProject(); };
      lpLbl.append(lpCb, el("span", "dr-mu", "可循环铺底"));
      dlRow.append(durInp, el("span", "dr-mu", "s"), lpLbl);
      kv.appendChild(dlRow);
      genCard.appendChild(kv);
      genCard.appendChild(el("div", "dr-mu", "音效支持导入本地 WAV/MP3 或在下方编写 ElevenLabs SFX / Stable Audio 提示词交由第三方 Agent 生成导入。"));
    }
    iSc.appendChild(genCard);

    // 基础设定表单（按音频定位切换模板）
    const l1 = el("div", "dr-layer-card");
    const l1Hd = el("div", "dr-layer-hd");
    l1Hd.append(el("span", "dr-layer-badge", "基础设定"), el("span", "dr-mu", `${rInfo.short}专属字段 · 可自由增删`));
    l1.appendChild(l1Hd);
    l1.appendChild(renderSpecForm({
      spec: ast.spec,
      addPlaceholder: role === "bgm" ? "如：史诗弦乐 + 重低音" : role === "voice" ? "如：清冷克制女声" : "如：湿石板急促脚步",
      onChange: (nextSpec, flush, needRender) => {
        ast.spec = nextSpec;
        const plain = C().specToPlainText(nextSpec);
        if (plain) { ast.appearancePrompt = plain; ast.description = plain; }
        saveProject(!flush);
        if (needRender) rerender();
      },
    }));
    iSc.appendChild(l1);

    // 音频模型提示词（按平台）
    const l2 = el("div", "dr-layer-card");
    const l2Hd = el("div", "dr-layer-hd");
    l2Hd.append(el("span", "dr-layer-badge l2", "音频模型提示词"), el("span", "dr-mu", role === "bgm" ? "Suno / YuE2 / Udio" : role === "voice" ? "Breeze / DeepSeek" : "ElevenLabs SFX / Stable Audio"));
    l2.appendChild(l2Hd);
    const catalog = C().audioPromptTargetsForRole(role);
    const activeTarget = ast.promptTargets.find((t) => t.targetId === ast.activePromptTargetId) || ast.promptTargets[0] || null;
    if (activeTarget) ast.activePromptTargetId = activeTarget.targetId;
    l2.appendChild(renderPromptTargetsBar({
      targets: ast.promptTargets,
      catalog,
      activeTargetId: ast.activePromptTargetId,
      entityLabel: "音频生成模型",
      notify,
      openModal: ctx.openModal,
      closeModal: ctx.closeModal,
      onSelect: (tid) => { ast.activePromptTargetId = tid; saveProject(true); rerender(); },
      onRename: (t, nextLabel) => { t.label = nextLabel; t.updatedAt = C().nowIso(); saveProject(); rerender(); notify("已重命名模型", "ok"); },
      onAdd: ({ targetId, label, category }) => {
        let hit = ast.promptTargets.find((t) => t.targetId === targetId);
        if (!hit) {
          hit = { id: "pt_" + targetId + "_" + Date.now().toString(36).slice(-3), targetId, label, category: category || "audio", prompt: "", negativePrompt: "", params: "", source: "manual", updatedAt: C().nowIso() };
          ast.promptTargets.push(hit);
        }
        ast.activePromptTargetId = hit.targetId;
        saveProject();
        rerender();
      },
      onDelete: (t) => {
        ast.promptTargets = ast.promptTargets.filter((x) => x.targetId !== t.targetId);
        ast.activePromptTargetId = (ast.promptTargets[0] && ast.promptTargets[0].targetId) || "";
        saveProject();
        rerender();
      },
      onLocalAgent: (t) => {
        const msg = C().buildTargetPromptMcpPrompt({ entityType: isChapterAsset ? "chapter_asset" : "global_asset", work: project, chapter: ownerCh || null, asset: ast, target: t });
        if (typeof agentSessionSend === "function") { agentSessionSend(msg); notify(`已派发给本地 Agent 生成 ${t.label} 提示词`, "ok"); }
        else showMcpPromptPopover({ title: `${t.label} MCP 指令`, text: msg, badge: "未检测到活跃本地会话 · 已自动复制", notify });
      },
      onMcpGenerate: (t) => {
        const msg = C().buildTargetPromptMcpPrompt({ entityType: isChapterAsset ? "chapter_asset" : "global_asset", work: project, chapter: ownerCh || null, asset: ast, target: t });
        showMcpPromptPopover({ title: `${t.label} · MCP 提示词`, text: msg, notify });
      },
    }));
    if (!activeTarget) {
      l2.appendChild(el("div", "dr-mu", `点击「+ 添加音频生成模型」创建 ${role === "bgm" ? "Suno / YuE2 / Udio" : role === "voice" ? "Breeze TTS / DeepSeek" : "ElevenLabs SFX / Stable Audio"} 提示词。`));
    } else {
      const pta = el("textarea", "dr-textarea dr-mono");
      pta.rows = 5;
      pta.value = activeTarget.prompt || "";
      pta.placeholder = `输入针对 ${activeTarget.label} 的提示词…`;
      pta.oninput = () => { activeTarget.prompt = pta.value; activeTarget.source = "manual"; activeTarget.updatedAt = C().nowIso(); saveProject(true); };
      const nta = createAutoTextarea("dr-textarea sm dr-auto-ta", { rows: 2, value: activeTarget.negativePrompt || "", placeholder: "排除标签 / 负向描述（可选）" });
      nta.oninput = () => { activeTarget.negativePrompt = nta.value; saveProject(true); };
      l2.append(pta, nta);
      if (role === "bgm" && /suno|udio|yue/i.test(activeTarget.targetId)) {
        const applyB = el("button", "dr-btn xs cyan", "应用到上方配乐参数");
        applyB.type = "button";
        applyB.onclick = () => {
          if (parseSunoPromptIntoProfile(pta.value, nta.value, ap)) {
            saveProject();
            rerender();
            notify("已解析并回填风格/歌词/排除标签", "ok");
          }
        };
        l2.appendChild(applyB);
      }
    }
    iSc.appendChild(l2);
  }

  function normVidVerKey(p) {
    return String(p || "").replace(/\\/g, "/").toLowerCase().trim();
  }

  function renderVideoVersionBar({ versions, activePath, onSelect, extraActions }) {
    const bar = el("div", "dr-vid-ver-bar");
    bar.appendChild(el("span", "dr-vid-ver-lbl", "版本"));
    const actN = normVidVerKey(activePath);
    const chipEls = [];
    (Array.isArray(versions) ? versions : []).forEach((ver) => {
      if (!ver || !ver.path) return;
      const isOn = normVidVerKey(ver.path) === actN;
      const btn = el(
        "button",
        "dr-vid-ver-chip" + (ver.isHd ? " is-hd" : ver.isFix ? " is-fix" : "") + (isOn ? " on" : ""),
        (ver.isHd ? "✨ " : ver.isFix ? "🔧 " : "") + String(ver.label || "版本") + (ver.isLatestHd ? " · 最新高清" : ""),
      );
      btn.type = "button";
      btn.dataset.verPath = ver.path;
      btn.title = ver.path;
      btn.onclick = () => {
        if (normVidVerKey(ver.path) === normVidVerKey(bar.dataset.activePath || activePath)) return;
        bar.dataset.activePath = ver.path;
        chipEls.forEach((c) => c.classList.toggle("on", normVidVerKey(c.dataset.verPath) === normVidVerKey(ver.path)));
        if (typeof onSelect === "function") onSelect(ver);
      };
      chipEls.push(btn);
      bar.appendChild(btn);
    });
    bar.dataset.activePath = activePath || "";
    if (extraActions) bar.appendChild(extraActions);
    return bar;
  }

  function attachInlineVideoVersionSwitcher({ vCard, vid, fileNameEl, versions, initialPath, extraActionsForVer, onActiveChange }) {
    if (!Array.isArray(versions) || versions.length < 2) return null;
    let curVer = versions.find((x) => normVidVerKey(x.path) === normVidVerKey(initialPath)) || versions[0];
    const extraWrap = el("div", "dr-vid-ver-extra");
    const syncExtra = () => {
      extraWrap.innerHTML = "";
      if (typeof extraActionsForVer === "function") {
        const node = extraActionsForVer(curVer);
        if (node) extraWrap.appendChild(node);
      }
    };
    const bar = renderVideoVersionBar({
      versions,
      activePath: curVer.path,
      extraActions: extraWrap,
      onSelect: (ver) => {
        curVer = ver;
        const curT = Number(vid.currentTime) || 0;
        const wasPlaying = !vid.paused && !vid.ended;
        const onMeta = () => {
          vid.removeEventListener("loadedmetadata", onMeta);
          const maxT = Number.isFinite(vid.duration) && vid.duration > 0 ? Math.max(0, vid.duration - 0.05) : curT;
          try { vid.currentTime = Math.max(0, Math.min(maxT, curT)); } catch (_) {}
          if (wasPlaying) vid.play().catch(() => {});
        };
        vid.addEventListener("loadedmetadata", onMeta);
        vid.poster = thumbUrlOf(ver.path, 480);
        vid.src = mediaUrlOf(ver.path);
        if (fileNameEl) fileNameEl.textContent = ver.path.split(/[\\/]/).pop();
        syncExtra();
        if (typeof onActiveChange === "function") onActiveChange(ver);
      },
    });
    syncExtra();
    vCard.insertBefore(bar, vCard.firstChild);
    return bar;
  }

  function openVideoFixModal(opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const hostCtx = (window.MTDirector && typeof window.MTDirector.getHostCtx === "function")
      ? window.MTDirector.getHostCtx()
      : null;
    if (!hostCtx || !hostCtx.project) {
      if (hostCtx && hostCtx.notify) hostCtx.notify("当前没有打开的导演台作品", "err");
      return;
    }
    const { project, saveProject, saveProjectNow, reloadCurrentWork, rerender, notify, openModal, closeModal } = hostCtx;
    const videoPath = String(o.videoPath || (o.target && o.target.videoPath) || "").trim();
    if (!videoPath) {
      notify("缺少源视频路径", "err");
      return;
    }
    const target = o.target || C().resolveVideoFixTarget(project, { videoPath });
    if (!target) {
      notify("无法识别目标视频", "err");
      return;
    }

    if (!project.videoFixConfigs || typeof project.videoFixConfigs !== "object") project.videoFixConfigs = {};
    const savedRaw = project.videoFixConfigs[target.key] || null;
    const cfg = C().normalizeVideoFixConfig(savedRaw || {}, project.look);
    project.videoFixConfigs[target.key] = cfg;

    // If providerId is empty, default to work's default video provider (if valid)
    const provs = typeof hostCtx.freshVideoProviders === "function" ? hostCtx.freshVideoProviders() : [];
    const cfgProvs = (typeof S !== "undefined" && S && S.config && Array.isArray(S.config.providers)) ? S.config.providers : [];
    const h3Wfs = Array.isArray(hostCtx.h3Workflows) ? hostCtx.h3Workflows : [];

    // Probe source dimensions / duration
    const meta = {
      width: Number(o.videoMeta && o.videoMeta.width) || 0,
      height: Number(o.videoMeta && o.videoMeta.height) || 0,
      durationSec: Number(o.videoMeta && o.videoMeta.durationSec) || 0,
    };
    let detectedRes = C().inferVideoResolutionTier(meta.width, meta.height);

    // Collect all work assets for picker
    const assetMap = new Map();
    const allAssetEntries = [];
    const pushAst = (a, scope, ch) => {
      if (!a || !a.id || assetMap.has(a.id)) return;
      const dom = C().mediaDomainOfAsset(a);
      const entry = {
        asset: a,
        scope,
        chapterId: ch ? ch.id : "",
        chapterTitle: ch ? (ch.title || `第${ch.index || 1}章`) : "",
        domain: dom,
      };
      assetMap.set(a.id, entry);
      allAssetEntries.push(entry);
    };
    ((project.global && Array.isArray(project.global.assets)) ? project.global.assets : []).forEach((a) => pushAst(a, "global", null));
    (Array.isArray(project.chapters) ? project.chapters : []).forEach((ch) => {
      ((ch && Array.isArray(ch.assets)) ? ch.assets : []).forEach((a) => pushAst(a, "chapter", ch));
    });

    const persistCfg = (immediate) => {
      cfg.updatedAt = C().nowIso();
      project.videoFixConfigs[target.key] = C().normalizeVideoFixConfig(cfg, project.look);
      saveProject(!immediate);
      if (typeof o.onSaved === "function") {
        try { o.onSaved(project.videoFixConfigs[target.key]); } catch (_) {}
      }
    };

    const wrap = el("div", "dr-vfix-wrap");

    // 1. Source info bar
    const srcBar = el("div", "dr-vfix-src-bar");
    const srcInfo = el("div", "dr-vfix-src-info");
    const fileName = videoPath.split(/[\\/]/).pop() || videoPath;
    srcInfo.appendChild(el("span", "dr-chip cyan", "@视频1 源视频"));
    const fnEl = el("span", "dr-mono dr-ellip", fileName);
    fnEl.title = videoPath;
    fnEl.style.maxWidth = "280px";
    const metaChip = el("span", "dr-chip dr-mono", "");
    const resetBtn = el("button", "dr-btn xs", "重置参数");
    resetBtn.type = "button";
    srcInfo.append(fnEl, metaChip);
    srcBar.append(srcInfo, resetBtn);
    wrap.appendChild(srcBar);

    const durWarnEl = el("div", "dr-mu");
    durWarnEl.style.cssText = "font-size:12px;display:none;";
    wrap.appendChild(durWarnEl);

    const updateSrcMetaUi = () => {
      const dimTxt = meta.width > 0 && meta.height > 0 ? `${meta.width}×${meta.height} → 默认 ${detectedRes}` : `默认 ${detectedRes}`;
      const durTxt = meta.durationSec > 0 ? ` · ${meta.durationSec.toFixed(1)}s` : "";
      metaChip.textContent = dimTxt + durTxt;
      if (meta.durationSec > 45) {
        durWarnEl.style.display = "block";
        durWarnEl.style.color = "var(--dr-wa, #f59e0b)";
        durWarnEl.textContent = `⚠ 源视频时长 ${meta.durationSec.toFixed(1)}s，超过 HappyWan 上限（45s）与 Wan 3.0 上限（30s）。建议先在剪辑台裁剪区间后再修复。`;
      } else if (meta.durationSec > 30) {
        durWarnEl.style.display = "block";
        durWarnEl.style.color = "var(--dr-wa, #f59e0b)";
        durWarnEl.textContent = `提示：源视频时长 ${meta.durationSec.toFixed(1)}s，可用于 HappyWan（上限 45s）；超过 Wan 3.0 上限（30s）。`;
      } else {
        durWarnEl.style.display = "none";
      }
      if (resSel && resSel.options && resSel.options[0]) {
        resSel.options[0].textContent = `跟随原视频（自动 · ${detectedRes}）`;
      }
    };

    // 2. Prompt & quick token insert
    const pSec = el("div", "dr-vfix-sec");
    const pHd = el("div", "dr-row dr-between");
    pHd.appendChild(el("span", "dr-lbl", "修复提示词"));
    pHd.appendChild(el("span", "dr-mu", "持久化保存 · 支持 Agent MCP 读写"));
    const tokBar = el("div", "dr-vfix-tok-bar");
    const promptTa = document.createElement("textarea");
    promptTa.className = "dr-textarea";
    promptTa.rows = 4;
    promptTa.placeholder = "例如：参考 @视频1 修复画面右上角字幕的错别字，保持 @图1 的人物外观与原视频镜头运动、光影完全一致…";
    promptTa.value = cfg.prompt || "";
    const negInp = document.createElement("input");
    negInp.type = "text";
    negInp.className = "dr-input sm";
    negInp.placeholder = "反向提示词（可选），例如：文字变形，闪烁，模糊，色差";
    negInp.value = cfg.negativePrompt || "";
    const negRow = el("div", "dr-kv");
    negRow.style.marginTop = "6px";
    negRow.append(el("span", "dr-mu", "负向词"), negInp);
    pSec.append(pHd, tokBar, promptTa, negRow);
    wrap.appendChild(pSec);

    const insertToken = (tok) => {
      const start = Number.isFinite(promptTa.selectionStart) ? promptTa.selectionStart : promptTa.value.length;
      const end = Number.isFinite(promptTa.selectionEnd) ? promptTa.selectionEnd : start;
      const before = promptTa.value.slice(0, start);
      const after = promptTa.value.slice(end);
      const padL = before && !/\s$/.test(before) ? " " : "";
      const padR = after && !/^\s/.test(after) ? " " : "";
      promptTa.value = before + padL + tok + padR + after;
      cfg.prompt = promptTa.value;
      promptTa.focus();
      const pos = (before + padL + tok + padR).length;
      try { promptTa.setSelectionRange(pos, pos); } catch (_) {}
      persistCfg(false);
    };

    promptTa.oninput = () => { cfg.prompt = promptTa.value; persistCfg(false); };
    negInp.oninput = () => { cfg.negativePrompt = negInp.value; persistCfg(false); };

    // 3. Reference selector (from asset library)
    const refSec = el("div", "dr-vfix-sec");
    refSec.appendChild(el("div", "dr-lbl", "参考素材（从素材库选择）"));
    const boundStrip = el("div", "dr-vfix-bound-strip");
    const pickerBar = el("div", "dr-row dr-between");
    pickerBar.style.cssText = "gap:6px;flex-wrap:wrap;margin-top:6px;";
    const catTabs = el("div", "dr-row");
    catTabs.style.gap = "4px";
    let pickerCat = "all";
    let pickerKw = "";
    const kwInp = document.createElement("input");
    kwInp.type = "search";
    kwInp.className = "dr-input sm";
    kwInp.style.cssText = "width:180px;";
    kwInp.placeholder = "搜索素材名称 / @引用名…";
    const pickerGrid = el("div", "dr-vfix-picker-grid");
    pickerBar.append(catTabs, kwInp);
    refSec.append(boundStrip, pickerBar, pickerGrid);
    wrap.appendChild(refSec);

    const roleForDomain = (dom) => dom === "audio" ? "ref_audio" : dom === "video" ? "ref_video" : "ref_image";
    const isRefBound = (assetId, refId) => (cfg.refs || []).some((r) => r && r.assetId === assetId && String(r.refId || "") === String(refId || ""));
    const toggleAssetRef = (ent, refItem) => {
      const a = ent.asset;
      const rid = refItem ? String(refItem.id || "") : "";
      const role = roleForDomain(ent.domain);
      const idx = (cfg.refs || []).findIndex((r) => r && r.assetId === a.id && String(r.refId || "") === rid);
      if (idx >= 0) {
        cfg.refs.splice(idx, 1);
      } else {
        cfg.refs.push({
          assetId: a.id,
          refId: rid,
          variant: refItem ? String(refItem.label || "") : "",
          role,
          source: ent.scope === "chapter" ? "chapter" : "global",
          path: refItem ? String(refItem.path || "") : "",
        });
      }
      persistCfg(false);
      paintRefs();
    };

    const paintTokBar = () => {
      tokBar.innerHTML = "";
      const mkChip = (txt, title) => {
        const b = el("button", "dr-btn xs", txt);
        b.type = "button";
        b.title = title || `点击插入 ${txt}`;
        b.onclick = () => insertToken(txt);
        tokBar.appendChild(b);
      };
      mkChip("@视频1", "源修复视频");
      let imgI = 0, audI = 0, vidI = 1;
      (cfg.refs || []).forEach((r) => {
        const ent = assetMap.get(r.assetId);
        const nm = (ent && (ent.asset.handle || ent.asset.name)) || r.assetId;
        if (r.role === "ref_audio") { audI++; mkChip(`@${nm}`, `将编译为 @音频${audI}`); }
        else if (r.role === "ref_video") { vidI++; mkChip(`@${nm}`, `将编译为 @视频${vidI}`); }
        else { imgI++; mkChip(`@${nm}`, `将编译为 @图${imgI}`); }
      });
    };

    const paintRefs = () => {
      boundStrip.innerHTML = "";
      let imgI = 0, audI = 0, vidI = 1;
      const refs = cfg.refs || [];
      if (!refs.length && !(cfg.extraRefImages || []).length && !(cfg.extraRefAudios || []).length && !(cfg.extraRefVideos || []).length) {
        boundStrip.appendChild(el("span", "dr-mu", "尚未添加额外参考素材（@视频1 源视频会自动绑定）"));
      }
      refs.forEach((r, idx) => {
        const ent = assetMap.get(r.assetId);
        const a = ent ? ent.asset : null;
        let tag = "@图";
        if (r.role === "ref_audio") { audI++; tag = `@音频${audI}`; }
        else if (r.role === "ref_video") { vidI++; tag = `@视频${vidI}`; }
        else { imgI++; tag = `@图${imgI}`; }
        const chip = el("span", "dr-vfix-ref-chip");
        chip.appendChild(el("span", "dr-chip dr-mono", tag));
        chip.appendChild(el("span", "dr-ellip", `${(a && a.name) || r.assetId}${r.variant ? `/${r.variant}` : ""}`));
        const rm = el("button", "dr-btn xs", "✕");
        rm.type = "button";
        rm.onclick = () => {
          cfg.refs.splice(idx, 1);
          persistCfg(false);
          paintRefs();
        };
        chip.appendChild(rm);
        boundStrip.appendChild(chip);
      });
      const pushExtra = (arr, kindLbl, roleKey) => {
        (arr || []).forEach((fp, ei) => {
          let tag = "";
          if (roleKey === "audio") { audI++; tag = `@音频${audI}`; }
          else if (roleKey === "video") { vidI++; tag = `@视频${vidI}`; }
          else { imgI++; tag = `@图${imgI}`; }
          const chip = el("span", "dr-vfix-ref-chip");
          chip.appendChild(el("span", "dr-chip dr-mono", tag));
          chip.appendChild(el("span", "dr-ellip", `${kindLbl} ${fp.split(/[\\/]/).pop()}`));
          const rm = el("button", "dr-btn xs", "✕");
          rm.type = "button";
          rm.onclick = () => {
            arr.splice(ei, 1);
            persistCfg(false);
            paintRefs();
          };
          chip.appendChild(rm);
          boundStrip.appendChild(chip);
        });
      };
      pushExtra(cfg.extraRefImages, "外链图", "image");
      pushExtra(cfg.extraRefVideos, "外链视频", "video");
      pushExtra(cfg.extraRefAudios, "外链音频", "audio");

      // Picker grid
      pickerGrid.innerHTML = "";
      const kw = pickerKw.trim().toLowerCase();
      const filtered = allAssetEntries.filter((ent) => {
        if (pickerCat !== "all" && ent.domain !== pickerCat) return false;
        if (!kw) return true;
        return `${ent.asset.name || ""} ${ent.asset.handle || ""} ${ent.asset.description || ""}`.toLowerCase().includes(kw);
      });
      if (!filtered.length) {
        pickerGrid.appendChild(el("div", "dr-mu", "当前筛选下暂无素材"));
      } else {
        filtered.forEach((ent) => {
          const a = ent.asset;
          const tp = C().assetThumbPathOf(a) || a.mediaPath || "";
          const gal = Array.isArray(a.refGallery) ? a.refGallery.filter((g) => g && g.path) : [];
          if (ent.domain === "image" && gal.length > 1) {
            gal.forEach((g) => {
              const on = isRefBound(a.id, g.id);
              const tile = el("div", "dr-vfix-pick-tile" + (on ? " on" : ""));
              const thumb = el("div", "dr-vfix-pick-thumb");
              thumb.appendChild(createThumbImg(g.path, { edge: 120, container: thumb, fallbackText: "图" }));
              const nm = el("div", "dr-vfix-pick-lbl dr-ellip", `${a.name}/${g.label || "图"}`);
              tile.title = `${on ? "点击移除" : "点击添加"} @${a.handle || a.name}/${g.label || ""}`;
              tile.append(thumb, nm);
              tile.onclick = () => toggleAssetRef(ent, g);
              pickerGrid.appendChild(tile);
            });
          } else {
            const on = isRefBound(a.id, "");
            const tile = el("div", "dr-vfix-pick-tile" + (on ? " on" : ""));
            const thumb = el("div", "dr-vfix-pick-thumb");
            if (ent.domain === "audio") {
              thumb.textContent = "♪";
            } else if (tp) {
              thumb.appendChild(createThumbImg(tp, { edge: 120, container: thumb, fallbackText: ent.domain === "video" ? "视频" : "图" }));
            } else {
              thumb.textContent = ent.domain === "video" ? "🎬" : "图";
            }
            const nm = el("div", "dr-vfix-pick-lbl dr-ellip", a.name || a.handle);
            tile.title = `${on ? "点击移除" : "点击添加"} @${a.handle || a.name}（${ent.scope === "global" ? "全局" : ent.chapterTitle}）`;
            tile.append(thumb, nm);
            tile.onclick = () => toggleAssetRef(ent, null);
            pickerGrid.appendChild(tile);
          }
        });
      }
      paintTokBar();
    };

    [["all", "全部"], ["image", "图像"], ["audio", "音频"], ["video", "视频"]].forEach(([cid, lbl]) => {
      const b = el("button", "dr-btn xs" + (pickerCat === cid ? " pri" : ""), lbl);
      b.type = "button";
      b.onclick = () => {
        pickerCat = cid;
        Array.from(catTabs.children).forEach((ch, idx) => ch.classList.toggle("pri", ["all", "image", "audio", "video"][idx] === cid));
        paintRefs();
      };
      catTabs.appendChild(b);
    });
    kwInp.oninput = () => { pickerKw = kwInp.value; paintRefs(); };

    // 4. Model & Generation Parameters
    const mSec = el("div", "dr-vfix-sec");
    const mHd = el("div", "dr-row dr-between");
    mHd.appendChild(el("span", "dr-lbl", "模型与参数"));
    const relayInfoEl = el("span", "dr-mu dr-mono");
    relayInfoEl.style.fontSize = "11px";
    mHd.appendChild(relayInfoEl);
    mSec.appendChild(mHd);

    const mRow1 = el("div", "dr-vfix-grid");
    const engSel = el("select", "dr-select sm");
    [["cloud", "云端视频模型"], ["local_h3", "本地 MiniMax H3"], ["cloud_compute", "云算力 H3"]].forEach(([v, lbl]) => {
      const opt = el("option", "", lbl); opt.value = v; if (cfg.engineType === v) opt.selected = true; engSel.appendChild(opt);
    });
    const provSel = el("select", "dr-select sm");
    const modelSel = el("select", "dr-select sm");
    const wfSel = el("select", "dr-select sm");
    const h3ModeSel = el("select", "dr-select sm");
    [["r2v", "R2V 多参考"], ["fl2va", "FL2VA 首末帧"]].forEach(([v, lbl]) => {
      const opt = el("option", "", lbl); opt.value = v; if (cfg.h3Mode === v) opt.selected = true; h3ModeSel.appendChild(opt);
    });

    const mkField = (lbl, ctrl) => {
      const box = el("div", "dr-vfix-field");
      box.append(el("span", "dr-mu", lbl), ctrl);
      return box;
    };

    const provBox = mkField("服务商", provSel);
    const modelBox = mkField("视频模型", modelSel);
    const h3ModeBox = mkField("H3 模式", h3ModeSel);
    const wfBox = mkField("H3 工作流", wfSel);
    mRow1.append(mkField("执行引擎", engSel), provBox, modelBox, h3ModeBox, wfBox);
    mSec.appendChild(mRow1);

    const mRow2 = el("div", "dr-vfix-grid");
    const mmSel = el("select", "dr-select sm");
    [["reference", "多参考 (reference)"], ["auto", "自动 (auto)"], ["first_last", "首尾帧 (first_last)"]].forEach(([v, lbl]) => {
      const opt = el("option", "", lbl); opt.value = v; if (cfg.mediaMode === v) opt.selected = true; mmSel.appendChild(opt);
    });
    const ttSel = el("select", "dr-select sm");
    [["edit", "视频编辑修复 (edit)"], ["reference", "参考生成 (reference)"], ["extend", "视频续写 (extend)"], ["auto", "自动 (auto)"]].forEach(([v, lbl]) => {
      const opt = el("option", "", lbl); opt.value = v; if (cfg.taskType === v) opt.selected = true; ttSel.appendChild(opt);
    });
    const resSel = el("select", "dr-select sm");
    [["", `跟随原视频（自动 · ${detectedRes}）`], ["480P", "480P"], ["720P", "720P"], ["1080P", "1080P"]].forEach(([v, lbl]) => {
      const opt = el("option", "", lbl); opt.value = v; if (cfg.resolution === v) opt.selected = true; resSel.appendChild(opt);
    });
    const ratioSel = el("select", "dr-select sm");
    [["adaptive", "adaptive（自适应原视频）"], ["16:9", "16:9"], ["9:16", "9:16"], ["1:1", "1:1"], ["4:3", "4:3"], ["3:4", "3:4"], ["21:9", "21:9"]].forEach(([v, lbl]) => {
      const opt = el("option", "", lbl); opt.value = v; if (cfg.ratio === v) opt.selected = true; ratioSel.appendChild(opt);
    });
    const durInp = document.createElement("input");
    durInp.type = "number";
    durInp.min = "-1";
    durInp.max = "45";
    durInp.step = "1";
    durInp.className = "dr-input sm";
    durInp.title = "-1 表示跟随源视频或模型自动";
    durInp.value = String(cfg.duration != null ? cfg.duration : -1);

    const mmBox = mkField("输入模式", mmSel);
    const ttBox = mkField("参考任务类型", ttSel);
    mRow2.append(mmBox, ttBox, mkField("分辨率", resSel), mkField("画幅比例", ratioSel), mkField("时长 (s, -1=自动)", durInp));
    mSec.appendChild(mRow2);

    const chkRow = el("div", "dr-row");
    chkRow.style.cssText = "gap:14px;margin-top:6px;flex-wrap:wrap;";
    const mkChk = (lbl, checked, onChg) => {
      const l = el("label", "dr-row");
      l.style.cssText = "gap:5px;align-items:center;cursor:pointer;font-size:12px;";
      const c = document.createElement("input");
      c.type = "checkbox";
      c.checked = !!checked;
      c.onchange = () => onChg(!!c.checked);
      l.append(c, el("span", "", lbl));
      return l;
    };
    chkRow.append(
      mkChk("原生音频", cfg.audio !== false, (v) => { cfg.audio = v; persistCfg(false); }),
      klingKeepChk,
    );
    const advToggle = el("button", "dr-btn xs", "展开专属参数");
    advToggle.type = "button";
    advToggle.style.marginLeft = "auto";
    chkRow.appendChild(advToggle);
    mSec.appendChild(chkRow);

    const advDivider = el("div", "dr-cfg-divider");
    const advDividerLbl = el("span", "", "模型专属参数");
    advDivider.appendChild(advDividerLbl);
    advDivider.style.display = "none";

    const advWrap = el("div", "dr-vfix-grid");
    advWrap.style.cssText = "margin-top:6px;display:none;";
    const seedInp = document.createElement("input");
    seedInp.type = "number"; seedInp.className = "dr-input sm"; seedInp.value = String(cfg.seed != null ? cfg.seed : -1);
    const stepsInp = document.createElement("input");
    stepsInp.type = "number"; stepsInp.className = "dr-input sm"; stepsInp.value = String(cfg.steps || 20);
    const fpsInp = document.createElement("input");
    fpsInp.type = "number"; fpsInp.className = "dr-input sm"; fpsInp.value = String(cfg.fps || 24);
    const klingToolSel = el("select", "dr-select sm");
    ["auto", "omni_ref_video", "motion_control", "image_to_video", "text_to_video"].forEach((v) => {
      const opt = el("option", "", v); opt.value = v; if (cfg.klingToolMode === v) opt.selected = true; klingToolSel.appendChild(opt);
    });
    const extraInp = document.createElement("input");
    extraInp.type = "text"; extraInp.className = "dr-input sm"; extraInp.placeholder = "JSON 额外参数（可选）"; extraInp.value = C().formatExtraParamsJson(cfg.extraParams);
    const seedBox = mkField("Seed (-1 随机)", seedInp);
    const klingToolBox = mkField("Kling 工具路由", klingToolSel);
    const stepsBox = mkField("H3 Steps", stepsInp);
    const fpsBox = mkField("H3 FPS", fpsInp);
    const extraBox = mkField("Extra Params", extraInp);
    advWrap.append(seedBox, klingToolBox, stepsBox, fpsBox, extraBox);
    const klingKeepChk = mkChk("保留原视频声音 (Kling)", cfg.klingKeepOriginalSound !== false, (v) => { cfg.klingKeepOriginalSound = v; persistCfg(false); });
    let advOpen = false;
    advToggle.onclick = () => {
      advOpen = !advOpen;
      advDivider.style.display = advOpen ? "flex" : "none";
      advWrap.style.display = advOpen ? "grid" : "none";
      advToggle.textContent = advOpen ? "收起专属参数" : "展开专属参数";
    };
    mSec.append(advDivider, advWrap);
    wrap.appendChild(mSec);

    const statusMsg = el("div", "dr-mu dr-mono");
    statusMsg.style.cssText = "font-size:12px;min-height:18px;white-space:pre-line;";
    wrap.appendChild(statusMsg);

    const fillWfSelect = () => {
      wfSel.innerHTML = "";
      const o0 = el("option", "", "内置工作流"); o0.value = ""; wfSel.appendChild(o0);
      h3Wfs.forEach((wf) => {
        if (!wf || !wf.id) return;
        const opt = el("option", "", wf.title || wf.name || wf.id);
        opt.value = wf.id;
        if (cfg.customWorkflowId === wf.id) opt.selected = true;
        wfSel.appendChild(opt);
      });
    };

    const fillProvSelect = () => {
      provSel.innerHTML = "";
      const o0 = el("option", "", "（自动选择服务商）"); o0.value = ""; provSel.appendChild(o0);
      provs.forEach((p) => {
        const isZeroRelay = !!(p.isRelay && p.zeroBalance);
        const opt = el("option", "", isZeroRelay ? `${p.name} · 余额为 0（请充值）` : `${p.name}${p.healthy ? "" : ` · ${p.stateText || "未就绪"}`}`);
        opt.value = p.id;
        if (isZeroRelay) opt.disabled = true;
        if (cfg.providerId === p.id) opt.selected = true;
        provSel.appendChild(opt);
      });
    };

    const fillModelSelect = () => {
      modelSel.innerHTML = "";
      const hit = provs.find((p) => p && p.id === cfg.providerId) || null;
      const models = hit && Array.isArray(hit.models) && hit.models.length ? hit.models : [];
      if (!models.length) {
        const opt = el("option", "", cfg.model || "（默认模型）");
        opt.value = cfg.model || "";
        modelSel.appendChild(opt);
        return;
      }
      models.forEach((m) => {
        const opt = el("option", "", m);
        opt.value = m;
        if (cfg.model === m) opt.selected = true;
        modelSel.appendChild(opt);
      });
      if (!cfg.model || !models.includes(cfg.model)) {
        cfg.model = models[0];
        modelSel.value = cfg.model;
      }
    };

    const updateRelayQuote = () => {
      relayInfoEl.textContent = "";
      relayInfoEl.style.color = "";
      if (cfg.engineType !== "cloud") return;
      const pHit = provs.find((p) => p && p.id === cfg.providerId) || null;
      const rawP = pHit
        ? (cfgProvs.find((x) => x && x.id === pHit.id) || pHit._virtualProv || null)
        : null;
      if (rawP && String(rawP.source || "") === "mtnode-relay" && typeof window.costRelayVideoQuote === "function") {
        const effRes = cfg.resolution || detectedRes;
        const rq = window.costRelayVideoQuote(rawP, cfg.model, effRes, Number(cfg.duration) > 0 ? cfg.duration : (meta.durationSec || 5));
        if (rq) {
          relayInfoEl.textContent = `${rq.estimateLine} · 余额 ${rq.balCoins} 鲸圆币 (¥${rq.totalYuan.toFixed(2)})`;
          if (rq.insufficient) relayInfoEl.style.color = "var(--bad, #ef4444)";
        }
      }
    };

    const syncEngineVisibility = () => {
      const isCloud = cfg.engineType === "cloud";
      const cfgProvs = (typeof S !== "undefined" && S && S.config && Array.isArray(S.config.providers)) ? S.config.providers : [];
      const curP = isCloud ? (cfgProvs.find((x) => x && x.id === cfg.providerId) || null) : null;
      const pTypeLow = String((curP && curP.type) || "").toLowerCase();
      const isKling = isCloud && pTypeLow === "video_kling_mcp";
      const isStdMcp = isCloud && (pTypeLow === "video_magi2" || pTypeLow === "video_jimeng_mcp" || pTypeLow === "video_updream_mcp" || pTypeLow === "video_generic_mcp");
      const isHw = isCloud && (
        pTypeLow === "video_happywan" ||
        pTypeLow === "video_bailian_mcp" ||
        (typeof isHappywanLikeProvider === "function" && isHappywanLikeProvider(typeof S !== "undefined" && S ? S.config : null, curP, cfg.model))
      );
      provBox.style.display = isCloud ? "" : "none";
      modelBox.style.display = isCloud ? "" : "none";
      mmBox.style.display = isCloud ? "" : "none";
      ttBox.style.display = isHw ? "" : "none";
      h3ModeBox.style.display = isCloud ? "none" : "";
      wfBox.style.display = isCloud ? "none" : "";
      stepsBox.style.display = isCloud ? "none" : "";
      fpsBox.style.display = isCloud ? "none" : "";
      klingToolBox.style.display = isKling ? "" : "none";
      klingKeepChk.style.display = isKling ? "" : "none";
      seedBox.style.display = isHw ? "none" : "";
      extraBox.style.display = isCloud && !isHw && !isKling && !isStdMcp ? "" : "none";
      advDividerLbl.textContent = !isCloud
        ? "MiniMax H3 专属参数"
        : isKling
          ? "可灵 MCP 专属参数"
          : isHw
            ? "HappyWan / Wan 3.0 专属参数"
            : "云端模型专属参数";
      updateRelayQuote();
    };

    engSel.onchange = () => { cfg.engineType = engSel.value; persistCfg(false); syncEngineVisibility(); };
    provSel.onchange = () => { cfg.providerId = provSel.value; cfg.model = ""; fillModelSelect(); persistCfg(false); syncEngineVisibility(); };
    modelSel.onchange = () => { cfg.model = modelSel.value; persistCfg(false); syncEngineVisibility(); };
    h3ModeSel.onchange = () => { cfg.h3Mode = h3ModeSel.value; persistCfg(false); };
    wfSel.onchange = () => { cfg.customWorkflowId = wfSel.value; persistCfg(false); };
    mmSel.onchange = () => { cfg.mediaMode = mmSel.value; persistCfg(false); };
    ttSel.onchange = () => { cfg.taskType = ttSel.value; persistCfg(false); };
    resSel.onchange = () => { cfg.resolution = resSel.value; persistCfg(false); updateRelayQuote(); };
    ratioSel.onchange = () => { cfg.ratio = ratioSel.value; persistCfg(false); };
    durInp.onchange = () => { const n = Number(durInp.value); cfg.duration = Number.isFinite(n) ? (n < 0 ? -1 : Math.max(2, Math.min(45, Math.round(n)))) : -1; durInp.value = String(cfg.duration); persistCfg(false); updateRelayQuote(); };
    seedInp.onchange = () => { const n = Number(seedInp.value); cfg.seed = Number.isFinite(n) ? (n < 0 ? -1 : Math.floor(n)) : -1; persistCfg(false); };
    stepsInp.onchange = () => { cfg.steps = Math.max(1, Number(stepsInp.value) || 20); persistCfg(false); };
    fpsInp.onchange = () => { cfg.fps = Math.max(1, Number(fpsInp.value) || 24); persistCfg(false); };
    klingToolSel.onchange = () => { cfg.klingToolMode = klingToolSel.value; persistCfg(false); };
    extraInp.onchange = () => { cfg.extraParams = C().formatExtraParamsJson(extraInp.value); extraInp.value = cfg.extraParams; persistCfg(false); };

    resetBtn.onclick = () => {
      const fresh = C().createDefaultVideoFixConfig({}, project.look);
      Object.assign(cfg, fresh);
      promptTa.value = "";
      negInp.value = "";
      engSel.value = cfg.engineType;
      provSel.value = cfg.providerId;
      fillModelSelect();
      mmSel.value = cfg.mediaMode;
      ttSel.value = cfg.taskType;
      resSel.value = cfg.resolution;
      ratioSel.value = cfg.ratio;
      durInp.value = String(cfg.duration);
      seedInp.value = String(cfg.seed);
      stepsInp.value = String(cfg.steps);
      fpsInp.value = String(cfg.fps);
      klingToolSel.value = cfg.klingToolMode;
      extraInp.value = C().formatExtraParamsJson(cfg.extraParams);
      persistCfg(false);
      paintRefs();
      syncEngineVisibility();
      notify("已重置当前视频修复参数", "ok");
    };

    fillWfSelect();
    fillProvSelect();
    fillModelSelect();
    paintRefs();
    updateSrcMetaUi();
    syncEngineVisibility();

    // Async dimension probe if liveMeta wasn't populated
    if (!(meta.width > 0 && meta.height > 0) && typeof probeVideoSourceMeta === "function") {
      probeVideoSourceMeta(videoPath).then((pm) => {
        if (!pm) return;
        if (Number(pm.width) > 0) meta.width = Number(pm.width);
        if (Number(pm.height) > 0) meta.height = Number(pm.height);
        if (Number(pm.durationSec || pm.duration) > 0) meta.durationSec = Number(pm.durationSec || pm.duration);
        detectedRes = C().inferVideoResolutionTier(meta.width, meta.height);
        updateSrcMetaUi();
        updateRelayQuote();
      }).catch(() => {});
    }

    let running = false;
    const isRelayZero = () => {
      if (cfg.engineType !== "cloud") return false;
      const hit = provs.find((p) => p && p.id === cfg.providerId);
      return !!(hit && hit.isRelay && hit.zeroBalance);
    };

    openModal(
      `✎ 视频修复 · ${target.label || fileName}`,
      wrap,
      [
        {
          label: "保存并关闭",
          onClick: async () => {
            persistCfg(true);
            if (typeof saveProjectNow === "function") await saveProjectNow();
            closeModal();
          },
        },
        {
          label: "开始修复生成",
          primary: true,
          disabled: isRelayZero(),
          onClick: async () => {
            if (running) return;
            if (!String(cfg.prompt || "").trim()) {
              notify("请先填写视频修复提示词", "warn");
              promptTa.focus();
              return;
            }
            running = true;
            statusMsg.textContent = "正在保存配置并提交视频修复任务…";
            try {
              persistCfg(true);
              if (typeof saveProjectNow === "function") await saveProjectNow();
              const res = await window.MTDirectorMcp.execute(
                "video_fix_generate",
                {
                  workId: project.id,
                  chapterId: target.chapterId || "",
                  shotId: target.shotId || "",
                  takeId: target.takeId || "",
                  assetId: target.assetId || "",
                  data: { videoPath, clipId: target.clipId || "" },
                },
                {
                  fromUi: true,
                  onProgress: (msg, pct) => {
                    statusMsg.textContent = `${msg || "正在生成中…"}${Number.isFinite(Number(pct)) ? ` (${Math.round(Number(pct))}%)` : ""}`;
                  },
                },
              );
              if (!res || !res.ok) {
                const err = (res && res.error) || "视频修复失败";
                statusMsg.textContent = "失败：" + err;
                notify(err, "err");
                return;
              }
              if (typeof reloadCurrentWork === "function") await reloadCurrentWork();
              if (typeof rerender === "function") rerender();
              if (typeof o.onCommitted === "function") {
                try { o.onCommitted(res); } catch (_) {}
              }
              notify(`视频修复完成，已保存为备选「${res.label || "修复 (fix)"}」`, "ok");
              closeModal();
            } catch (err) {
              const errMsg = (err && err.message) || String(err);
              statusMsg.textContent = "异常：" + errMsg;
              notify(errMsg, "err");
            } finally {
              running = false;
            }
          },
        },
      ],
      {
        wide: true,
        width: "860px",
        zIndex: 10040,
        onClose: () => {
          persistCfg(false);
        },
      },
    );
  }

  function renderVideoAssetInspector({ ast, selEntry, ownerCh, isChapterAsset, ctx, iSc }) {
    const { project, saveProject, rerender, notify } = ctx;
    const rawVidPath = C().assetThumbPathOf(ast) || ast.mediaPath || "";
    const versions = C().collectVideoVersionsForEntry
      ? C().collectVideoVersionsForEntry(project, selEntry || { scope: isChapterAsset ? "chapter" : "global", asset: ast })
      : (rawVidPath ? [{ path: rawVidPath, label: "原版", isHd: false, isOriginal: true }] : []);
    let curPath = (versions[0] && versions[0].path) || rawVidPath;
    if (curPath && /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(curPath)) {
      const vCard = el("div", "dr-audio-player-card");
      bindFileDrag(vCard, () => curPath, { workId: project && project.id, source: "video-inspector" });
      const vid = document.createElement("video");
      vid.controls = true;
      vid.preload = "metadata";
      vid.playsInline = true;
      vid.poster = thumbUrlOf(curPath, 480);
      vid.style.cssText = "width:100%;max-height:200px;border-radius:6px;background:#000;";
      vid.src = mediaUrlOf(curPath);
      const vMeta = el("div", "dr-row dr-between");
      const fNameEl = el("span", "dr-mu dr-mono dr-ellip", curPath.split(/[\\/]/).pop());
      const vActs = el("div", "dr-row");
      vActs.style.gap = "4px";
      const vPeekB = el("button", "dr-btn xs pri", "右侧大图预览");
      vPeekB.type = "button";
      vPeekB.dataset.drPeekTrigger = "1";
      vPeekB.onclick = () => peekMediaFile(curPath, project, notify, versions.length > 1 ? { versions } : undefined);
      const vDirB = el("button", "dr-btn xs", "📂 打开位置");
      vDirB.type = "button";
      vDirB.title = "在资源管理器中显示当前所选版本视频";
      vDirB.onclick = () => revealFileInExplorer(curPath, notify);
      vActs.append(vPeekB, vDirB);
      vMeta.append(fNameEl, vActs);
      vCard.append(vid, vMeta);
      attachInlineVideoVersionSwitcher({
        vCard,
        vid,
        fileNameEl: fNameEl,
        versions,
        initialPath: curPath,
        extraActionsForVer: (ver) => {
          if (!ver || normVidVerKey(ver.path) === normVidVerKey(ast.mediaPath)) return null;
          const setDefB = el("button", "dr-btn xs", "设为默认");
          setDefB.type = "button";
          setDefB.title = "将该版本设为素材默认显示文件";
          setDefB.onclick = () => {
            if (!Array.isArray(ast.refGallery)) ast.refGallery = [];
            if (ast.mediaPath && !ast.refGallery.some((g) => g && normVidVerKey(g.path) === normVidVerKey(ast.mediaPath))) {
              ast.refGallery.push({ id: C().uid("ref"), path: ast.mediaPath, role: "original", label: "原片", isPrimary: false });
            }
            ast.refGallery.forEach((g) => { if (g) g.isPrimary = false; });
            const hit = ast.refGallery.find((g) => g && normVidVerKey(g.path) === normVidVerKey(ver.path));
            if (hit) hit.isPrimary = true;
            else {
              ast.refGallery.push({
                id: C().uid("ref"),
                path: ver.path,
                role: ver.isHd ? (ver.interpCount > 0 && ver.upscaleCount > 0 ? "upscaled_interp" : ver.interpCount > 0 ? "interpolated" : "upscaled") : "original",
                label: ver.label || (ver.isHd ? "高清" : "原版"),
                isPrimary: true,
              });
            }
            ast.mediaPath = ver.path;
            ast.rev = (Number(ast.rev) || 1) + 1;
            C().syncAssetRefFields(ast);
            saveProject();
            rerender();
            notify(`已将默认版本切换为「${ver.label || "所选版本"}」`, "ok");
          };
          return setDefB;
        },
        onActiveChange: (ver) => { curPath = ver.path; },
      });
      const pm = C().videoPostMetaOfEntry(selEntry || { asset: ast });
      const hdVer = versions.find((v) => v && v.isLatestHd) || null;
      const upCnt = Math.max(pm.upscaleCount || 0, (hdVer && hdVer.upscaleCount) || 0);
      const upFac = Math.max(pm.upscaleFactor || 1, (hdVer && hdVer.upscaleFactor) || 1);
      const upDone = upCnt > 0 || upFac > 1;
      const ipCnt = Math.max(pm.interpCount || 0, (hdVer && hdVer.interpCount) || 0);
      const ipMult = Math.max(pm.interpMultiplier || 1, (hdVer && hdVer.interpMultiplier) || 1);
      const ipDone = ipCnt > 0 || ipMult > 1;
      const fpsVal = Math.max(pm.fps || 0, (hdVer && hdVer.fps) || 0);
      const ppRow = el("div", "dr-row dr-between");
      ppRow.style.cssText = "gap:6px;margin-top:6px;flex-wrap:wrap;";
      const ppBtns = el("div", "dr-row");
      ppBtns.style.gap = "5px";
      const targetEntry = selEntry || { scope: isChapterAsset ? "chapter" : "global", chapterId: ownerCh ? ownerCh.id : "", mediaDomain: "video", asset: ast };
      const upB = el("button", "dr-btn xs dr-pp-btn " + (upDone ? "is-done" : "is-idle"), upDone ? `x${upFac > 1 ? upFac : 2}` : "超分");
      upB.type = "button";
      upB.title = upDone ? `已超分 x${upFac > 1 ? upFac : 2}（点击配置并继续叠加超分）` : "点击配置并执行视频超分";
      upB.onclick = () => openVideoLibBatchPostModal(ctx, "upscale", [targetEntry], { singleMode: true, titlePrefix: ast.name || "视频素材" });
      const ipB = el("button", "dr-btn xs dr-pp-btn " + (ipDone ? "is-done" : "is-idle"), ipDone ? (fpsVal > 0 ? `${fpsVal}fps` : `x${ipMult > 1 ? ipMult : 2}`) : "补帧");
      ipB.type = "button";
      ipB.title = ipDone ? `已补帧（点击配置并继续补帧）` : "点击配置并执行视频补帧";
      ipB.onclick = () => openVideoLibBatchPostModal(ctx, "interp", [targetEntry], { singleMode: true, titlePrefix: ast.name || "视频素材" });
      const scVidB = el("button", "dr-btn xs", "↑ 展示区");
      scVidB.type = "button";
      scVidB.title = "一键上传当前所选版本视频到展示区（携带关键提示词）";
      scVidB.onclick = () => {
        const chHit = targetEntry.chapterId ? (project.chapters || []).find((c) => c.id === targetEntry.chapterId) : null;
        const shHit = chHit && targetEntry.shotId ? (chHit.shots || []).find((s) => s.id === targetEntry.shotId) : null;
        publishToShowcase({ mediaType: "video", asset: ast, entry: targetEntry, shot: shHit, filePath: curPath, project }, notify);
      };
      ppBtns.append(upB, ipB, scVidB);
      ppRow.appendChild(ppBtns);
      vCard.appendChild(ppRow);
      iSc.appendChild(vCard);
    }
    const kv = el("div", "dr-kv");
    kv.style.marginBottom = "10px";
    kv.appendChild(el("span", "dr-mu", "视频定位"));
    const vrSel = el("select", "dr-select sm");
    (C().VIDEO_ROLES || []).forEach((vr) => {
      const o = el("option", "", vr.label);
      o.value = vr.id;
      if ((ast.videoRole || "ref_clip") === vr.id) o.selected = true;
      vrSel.appendChild(o);
    });
    vrSel.onchange = () => { ast.videoRole = vrSel.value; saveProject(); rerender(); };
    kv.appendChild(vrSel);
    iSc.appendChild(kv);

    const l1 = el("div", "dr-layer-card");
    const l1Hd = el("div", "dr-layer-hd");
    l1Hd.append(el("span", "dr-layer-badge", "基础设定"), el("span", "dr-mu", "可自由增删键值"));
    l1.appendChild(l1Hd);
    l1.appendChild(renderSpecForm({
      spec: ast.spec,
      addPlaceholder: "如：推轨长镜头 / 雨夜氛围",
      onChange: (nextSpec, flush, needRender) => {
        ast.spec = nextSpec;
        const plain = C().specToPlainText(nextSpec);
        if (plain) { ast.appearancePrompt = plain; ast.description = plain; }
        saveProject(!flush);
        if (needRender) rerender();
      },
    }));
    iSc.appendChild(l1);
    const l2 = el("div", "dr-layer-card");
    l2.appendChild(el("div", "dr-layer-hd")).append(el("span", "dr-layer-badge l2", "视频模型提示词"), el("span", "dr-mu", "可灵 / Wan / H3 / Veo"));
    const activeTarget = ast.promptTargets.find((t) => t.targetId === ast.activePromptTargetId) || ast.promptTargets[0] || null;
    if (activeTarget) ast.activePromptTargetId = activeTarget.targetId;
    l2.appendChild(renderPromptTargetsBar({
      targets: ast.promptTargets,
      catalog: C().SHOT_PROMPT_TARGETS,
      activeTargetId: ast.activePromptTargetId,
      entityLabel: "视频生成模型",
      notify,
      openModal: ctx.openModal,
      closeModal: ctx.closeModal,
      onSelect: (tid) => { ast.activePromptTargetId = tid; saveProject(true); rerender(); },
      onRename: (t, nextLabel) => { t.label = nextLabel; t.updatedAt = C().nowIso(); saveProject(); rerender(); notify("已重命名模型", "ok"); },
      onAdd: ({ targetId, label, category }) => {
        let hit = ast.promptTargets.find((t) => t.targetId === targetId);
        if (!hit) {
          hit = { id: "pt_" + targetId + "_" + Date.now().toString(36).slice(-3), targetId, label, category: category || "video", prompt: "", negativePrompt: "", params: "", source: "manual", updatedAt: C().nowIso() };
          ast.promptTargets.push(hit);
        }
        ast.activePromptTargetId = hit.targetId;
        saveProject();
        rerender();
      },
      onDelete: (t) => {
        ast.promptTargets = ast.promptTargets.filter((x) => x.targetId !== t.targetId);
        ast.activePromptTargetId = (ast.promptTargets[0] && ast.promptTargets[0].targetId) || "";
        saveProject();
        rerender();
      },
      onLocalAgent: (t) => {
        const msg = C().buildTargetPromptMcpPrompt({ entityType: isChapterAsset ? "chapter_asset" : "global_asset", work: project, chapter: ownerCh || null, asset: ast, target: t });
        if (typeof agentSessionSend === "function") { agentSessionSend(msg); notify(`已派发给本地 Agent 生成 ${t.label} 提示词`, "ok"); }
        else showMcpPromptPopover({ title: `${t.label} MCP 指令`, text: msg, badge: "未检测到活跃本地会话 · 已自动复制", notify });
      },
      onMcpGenerate: (t) => {
        const msg = C().buildTargetPromptMcpPrompt({ entityType: isChapterAsset ? "chapter_asset" : "global_asset", work: project, chapter: ownerCh || null, asset: ast, target: t });
        showMcpPromptPopover({ title: `${t.label} · MCP 提示词`, text: msg, notify });
      },
    }));
    if (activeTarget) {
      const pta = el("textarea", "dr-textarea dr-mono");
      pta.rows = 4;
      pta.value = activeTarget.prompt || "";
      pta.oninput = () => { activeTarget.prompt = pta.value; activeTarget.source = "manual"; saveProject(true); };
      l2.appendChild(pta);
    }
    iSc.appendChild(l2);
  }

  const ENTITY_LIB_META = {
    character: {
      title: "角色库",
      singular: "角色",
      addLabel: "+ 新建角色",
      emptyTip: "当前还没有角色设定，点击「+ 新建角色」或「从素材库引入」开始搭建角色库。",
      detailTitle: "角色详情",
      specOrder: ["age_gender", "appearance", "hair", "body", "outfit", "accessories", "personality", "palette"],
    },
    prop: {
      title: "物品库",
      singular: "物品",
      addLabel: "+ 新建物品",
      emptyTip: "当前还没有物品 / 道具设定，点击「+ 新建物品」或「从素材库引入」。",
      detailTitle: "物品详情",
      specOrder: ["form", "material", "scale", "state", "details"],
    },
    scene: {
      title: "场景库",
      singular: "场景",
      addLabel: "+ 新建场景",
      emptyTip: "当前还没有场景设定，点击「+ 新建场景」或「从素材库引入」。",
      detailTitle: "场景详情",
      specOrder: ["layout", "time_weather", "lighting", "props", "palette", "ambience"],
    },
    video_frame: {
      title: "视频首帧",
      singular: "视频首帧",
      addLabel: "+ 导入视频首帧",
      emptyTip: "视频生成返回的尾帧图会自动留存在此（与角色/场景/物品隔开），默认不自动接下一镜，供后续片段按需通过 @上一镜尾帧 或 MCP 引用为首帧。",
      detailTitle: "视频首帧详情",
      specOrder: [],
    },
  };

  const isVideoFilePath = (p) => /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(String(p || ""));

  function collectTimelineUsedVideoSet(work) {
    const paths = new Set();
    const shotIds = new Set();
    const normP = (p) => String(p || "").replace(/\\/g, "/").toLowerCase().trim();
    for (const ch of (work && Array.isArray(work.chapters)) ? work.chapters : []) {
      const clips = (ch && ch.timeline && Array.isArray(ch.timeline.clips)) ? ch.timeline.clips : [];
      for (const c of clips) {
        if (!c || c.kind !== "video") continue;
        if (c.path) paths.add(normP(c.path));
        if (c.fromShotId) shotIds.add(c.fromShotId);
      }
    }
    return { paths, shotIds, normP };
  }

  /* ── 一键为所有角色批量添加 Breeze 2 配音（弹窗批量配置 + 仅未生成 + 情绪衍生） ── */
  function openCharacterBatchBreezeModal(ctx, rawEntries) {
    const { project, notify, openModal, closeModal, saveProjectNow, reloadCurrentWork, rerender } = ctx;
    if (!project) return;
    const allChars = (Array.isArray(rawEntries) && rawEntries.length
      ? rawEntries
      : C().collectAllWorkAssets(project, { includeGenerated: false })
    ).filter((e) => e && e.asset && e.asset.kind === "character");

    if (!allChars.length) {
      notify("当前作品暂无角色，请先在角色库创建角色", "warn");
      return;
    }

    const buildDefaultPrompt = (ast) => {
      const ap = C().createDefaultAudioProfile(ast.audioProfile, ast.voiceBinding);
      if (String(ap.voiceDesignPrompt || "").trim()) return String(ap.voiceDesignPrompt).trim();
      if (String(ap.voiceSetting || "").trim()) return String(ap.voiceSetting).trim();
      const specTxt = C().specToPlainText ? String(C().specToPlainText(ast.spec) || "").trim() : "";
      const base = String(ast.appearancePrompt || ast.description || specTxt.slice(0, 180) || "").trim();
      if (base) return `${ast.name || "角色"}，${base.slice(0, 140)}。音色自然清晰，富有角色表现力。`;
      return `${ast.name || "角色"}，自然清晰的角色配音，吐字准确，富有情感层次。`;
    };
    const buildDefaultLine = (ast) => {
      const ap = C().createDefaultAudioProfile(ast.audioProfile, ast.voiceBinding);
      return String(ap.voiceDesignLine || ap.sampleLine || `你好，我是${ast.name || "角色"}，这是我的标准参考音色试听。`).trim();
    };

    const items = allChars.map((ent) => {
      const ast = ent.asset;
      const ap = C().createDefaultAudioProfile(ast.audioProfile, ast.voiceBinding);
      const hasStd = !!(String(ap.refAudioPath || "").trim() || String(ap.voicePresetId || "").trim());
      const candAudioCnt = Array.isArray(ap.voiceDesignCandidates)
        ? ap.voiceDesignCandidates.filter((c) => c && String(c.path || "").trim()).length
        : 0;
      return {
        ent,
        ast,
        key: ent.key,
        hasStd,
        candAudioCnt,
        prompt: String(ap.voiceDesignPrompt || ap.voiceSetting || "").trim() || buildDefaultPrompt(ast),
        line: buildDefaultLine(ast),
        status: "idle",
        statusMsg: "",
      };
    });

    const selectedKeys = new Set();
    items.forEach((it) => { if (!it.hasStd) selectedKeys.add(it.key); });

    const hasCloud = !!(window.MTNodeCompute && typeof window.MTNodeCompute.runNodeWithCloud === "function");
    const cfg = {
      useCloud: false,
      count: 1,
      speed: 1.0,
      tier: "brief",
      deriveEnabled: false,
      skipExistingEmotions: true,
      selectedEmotions: new Set(["happy", "angry", "sad"]),
    };
    const emoPresets = Array.isArray(C().VOICE_EMOTION_PRESETS) ? C().VOICE_EMOTION_PRESETS : [
      { id: "happy", label: "开心" },
      { id: "angry", label: "愤怒" },
      { id: "sad", label: "悲伤" },
      { id: "whisper", label: "低语" },
      { id: "excited", label: "激动" },
    ];

    let running = false;
    let aborted = false;

    const body = el("div", "dr-col");
    body.style.gap = "10px";

    const form = el("div", "dr-kv");
    form.style.alignItems = "center";

    form.appendChild(el("span", "dr-mu", "运行方式"));
    const engSel = el("select", "dr-select sm");
    const oLoc = el("option", "", "本地 Breeze TTS 2");
    oLoc.value = "local";
    const oCld = el("option", "", hasCloud ? "☁ 云端共享算力（Breeze 2）" : "☁ 云端共享算力（当前不可用）");
    oCld.value = "cloud";
    if (!hasCloud) oCld.disabled = true;
    engSel.append(oLoc, oCld);
    engSel.onchange = () => { cfg.useCloud = engSel.value === "cloud"; };
    form.appendChild(engSel);

    form.appendChild(el("span", "dr-mu", "每人候选数"));
    const cntSel = el("select", "dr-select sm");
    [1, 2, 3, 4, 5].forEach((n) => {
      const o = el("option", "", `${n} 条候选（生成后手动选定标准参考）`);
      o.value = String(n);
      if (n === cfg.count) o.selected = true;
      cntSel.appendChild(o);
    });
    cntSel.onchange = () => { cfg.count = Math.max(1, Math.min(5, Number(cntSel.value) || 1)); };
    form.appendChild(cntSel);

    form.appendChild(el("span", "dr-mu", "语速 / 档位"));
    const spRow = el("div", "dr-row-nw");
    spRow.style.gap = "8px";
    const spInp = document.createElement("input");
    spInp.type = "number";
    spInp.className = "dr-input sm dr-mono";
    spInp.min = "0.5";
    spInp.max = "2.0";
    spInp.step = "0.05";
    spInp.value = String(cfg.speed);
    spInp.style.width = "74px";
    spInp.onchange = () => {
      const v = Number(spInp.value);
      cfg.speed = Number.isFinite(v) && v >= 0.5 && v <= 2.0 ? v : 1.0;
      spInp.value = String(cfg.speed);
    };
    const tierSel = el("select", "dr-select sm");
    [["brief", "简洁音色描述"], ["detail", "详细声学描述"]].forEach(([v, l]) => {
      const o = el("option", "", l); o.value = v; if (cfg.tier === v) o.selected = true; tierSel.appendChild(o);
    });
    tierSel.onchange = () => { cfg.tier = tierSel.value === "detail" ? "detail" : "brief"; };
    spRow.append(spInp, el("span", "dr-mu", "x"), tierSel);
    form.appendChild(spRow);
    body.appendChild(form);

    // 可选情绪衍生配置
    const emoWrap = el("div", "dr-col");
    emoWrap.style.cssText = "gap:6px;padding:8px 10px;border:1px solid var(--bd);border-radius:7px;background:var(--bg2);";
    const emoToggleLbl = el("label", "dr-row-nw");
    emoToggleLbl.style.cssText = "gap:6px;cursor:pointer;font-size:12px;";
    const emoCb = document.createElement("input");
    emoCb.type = "checkbox";
    emoCb.checked = cfg.deriveEnabled;
    emoToggleLbl.append(emoCb, el("span", "", "标准参考完成后自动衍生多种情绪参考语音"));
    const emoChips = el("div", "dr-cbv-emo-chips");
    emoChips.style.display = "none";
    emoPresets.forEach((pr) => {
      const chip = el("button", "dr-btn xs" + (cfg.selectedEmotions.has(pr.id) ? " on" : ""), pr.label || pr.id);
      chip.type = "button";
      chip.onclick = () => {
        if (running) return;
        if (cfg.selectedEmotions.has(pr.id)) cfg.selectedEmotions.delete(pr.id);
        else cfg.selectedEmotions.add(pr.id);
        chip.classList.toggle("on", cfg.selectedEmotions.has(pr.id));
      };
      emoChips.appendChild(chip);
    });
    const skipEmoLbl = el("label", "dr-row-nw");
    skipEmoLbl.style.cssText = "gap:5px;cursor:pointer;font-size:11.5px;display:none;";
    const skipEmoCb = document.createElement("input");
    skipEmoCb.type = "checkbox";
    skipEmoCb.checked = cfg.skipExistingEmotions;
    skipEmoCb.onchange = () => { cfg.skipExistingEmotions = skipEmoCb.checked; };
    skipEmoLbl.append(skipEmoCb, el("span", "dr-mu", "跳过已存在的情绪参考"));
    const emoNote = el("div", "dr-mu", "仅对已手动选定标准参考的角色生效；新生成的候选需先选定标准参考后再衍生情绪");
    emoNote.style.cssText = "font-size:11px;display:none;";
    emoCb.onchange = () => {
      cfg.deriveEnabled = emoCb.checked;
      emoChips.style.display = cfg.deriveEnabled ? "flex" : "none";
      skipEmoLbl.style.display = cfg.deriveEnabled ? "flex" : "none";
      emoNote.style.display = cfg.deriveEnabled ? "block" : "none";
    };
    emoWrap.append(emoToggleLbl, emoChips, skipEmoLbl, emoNote);
    body.appendChild(emoWrap);

    // 快捷选择条
    const toolBar = el("div", "dr-row dr-between");
    toolBar.style.cssText = "flex-wrap:wrap;gap:6px;";
    const selBtns = el("div", "dr-row-nw");
    selBtns.style.gap = "6px";
    const cntInfo = el("span", "dr-chip", "");
    const listHost = el("div", "dr-cbv-list");
    const progWrap = el("div", "dr-col");
    progWrap.style.cssText = "gap:4px;display:none;";
    const progTxt = el("div", "dr-mu dr-mono", "");
    const progTrack = el("div", "dr-prog");
    const progFill = el("div", "dr-prog-fill");
    progTrack.appendChild(progFill);
    progWrap.append(progTxt, progTrack);

    const refreshCount = () => {
      const uncfgCnt = items.filter((it) => !it.hasStd).length;
      cntInfo.textContent = `已选 ${selectedKeys.size} / 共 ${items.length} 位（未配音 ${uncfgCnt}）`;
      const goBtn = body.closest(".dr-modal") && body.closest(".dr-modal").querySelector(".dr-cbv-go-btn");
      if (goBtn) {
        goBtn.disabled = running || selectedKeys.size === 0;
        goBtn.textContent = running ? "批量生成中…" : `🎙 开始批量生成（${selectedKeys.size} 位 · 后台运行）`;
      }
    };

    const drawList = () => {
      listHost.innerHTML = "";
      items.forEach((it) => {
        const row = el("div", "dr-cbv-row" + (selectedKeys.has(it.key) ? " on" : ""));
        const top = el("div", "dr-row-nw dr-between");
        top.style.gap = "8px";
        const lt = el("label", "dr-row-nw");
        lt.style.cssText = "gap:8px;cursor:pointer;min-width:0;flex:1;";
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = selectedKeys.has(it.key);
        cb.disabled = running;
        cb.onchange = () => {
          if (cb.checked) selectedKeys.add(it.key);
          else selectedKeys.delete(it.key);
          row.classList.toggle("on", cb.checked);
          refreshCount();
        };
        const th = el("div", "dr-cbv-thumb");
        const tp = C().assetThumbPathOf(it.ast);
        if (tp && /\.(png|jpe?g|webp|bmp|gif|avif)$/i.test(tp)) {
          th.appendChild(createThumbImg(tp, { edge: 96, container: th, fallbackText: it.ast.name || "角" }));
        } else {
          th.textContent = (it.ast.name || "角").slice(0, 1);
        }
        const meta = el("div", "dr-col");
        meta.style.cssText = "gap:2px;min-width:0;";
        meta.append(
          el("span", "dr-lbl dr-ellip", it.ast.name || it.ast.handle || "未命名角色"),
          el("span", "dr-mu dr-mono", `${it.ent.scope === "global" ? "全局" : `第${it.ent.chapterIndex}章`} · @${it.ast.handle || it.ast.name}`),
        );
        lt.append(cb, th, meta);

        const rt = el("div", "dr-row-nw");
        rt.style.gap = "5px";
        rt.appendChild(el(
          "span",
          it.hasStd ? "dr-chip ok" : (it.candAudioCnt > 0 ? "dr-chip" : "dr-chip wa"),
          it.hasStd ? "✓ 已有标准声线" : (it.candAudioCnt > 0 ? `候选 ${it.candAudioCnt} 条` : "未生成"),
        ));
        if (it.status === "running") rt.appendChild(el("span", "dr-chip run", it.statusMsg || "生成中…"));
        else if (it.status === "done") rt.appendChild(el("span", "dr-chip ok", it.statusMsg || "已完成"));
        else if (it.status === "failed") rt.appendChild(el("span", "dr-chip er", it.statusMsg || "失败"));
        else if (it.status === "skipped") rt.appendChild(el("span", "dr-chip", it.statusMsg || "已跳过"));
        top.append(lt, rt);

        const inputs = el("div", "dr-cbv-inputs");
        const pInp = document.createElement("input");
        pInp.type = "text";
        pInp.className = "dr-input sm";
        pInp.placeholder = "音色设计提示词（描述性别、年龄、声线与情绪特征）";
        pInp.value = it.prompt;
        pInp.disabled = running;
        pInp.oninput = () => { it.prompt = pInp.value; };
        const lInp = document.createElement("input");
        lInp.type = "text";
        lInp.className = "dr-input sm";
        lInp.placeholder = "标准参考试听台词";
        lInp.value = it.line;
        lInp.disabled = running;
        lInp.oninput = () => { it.line = lInp.value; };
        inputs.append(pInp, lInp);

        row.append(top, inputs);
        listHost.appendChild(row);
      });
      refreshCount();
    };

    const btnOnlyUncfg = el("button", "dr-btn xs cyan", "仅未生成");
    btnOnlyUncfg.type = "button";
    btnOnlyUncfg.onclick = () => {
      if (running) return;
      selectedKeys.clear();
      items.forEach((it) => { if (!it.hasStd) selectedKeys.add(it.key); });
      drawList();
    };
    const btnAll = el("button", "dr-btn xs", "全选");
    btnAll.type = "button";
    btnAll.onclick = () => {
      if (running) return;
      items.forEach((it) => selectedKeys.add(it.key));
      drawList();
    };
    const btnNone = el("button", "dr-btn xs", "全不选");
    btnNone.type = "button";
    btnNone.onclick = () => {
      if (running) return;
      selectedKeys.clear();
      drawList();
    };
    const btnAutoFill = el("button", "dr-btn xs", "✨ 自动补齐空提示词与台词");
    btnAutoFill.type = "button";
    btnAutoFill.onclick = () => {
      if (running) return;
      let filled = 0;
      items.forEach((it) => {
        if (!it.prompt.trim()) { it.prompt = buildDefaultPrompt(it.ast); filled++; }
        if (!it.line.trim()) { it.line = buildDefaultLine(it.ast); filled++; }
      });
      drawList();
      notify(filled ? `已补齐 ${filled} 处空白音色描述/台词` : "所有角色均已填写提示词与台词", "ok");
    };
    selBtns.append(btnOnlyUncfg, btnAll, btnNone, btnAutoFill);
    toolBar.append(selBtns, cntInfo);
    body.append(toolBar, progWrap, listHost);

    drawList();

    openModal("🎙 一键给所有角色添加 Breeze 2 配音", body, [
      {
        label: "中止",
        onClick: () => {
          if (running) {
            aborted = true;
            notify("将在当前角色完成后中止", "warn");
          } else {
            closeModal();
          }
        },
      },
      {
        label: "关闭",
        onClick: () => {
          if (running) { aborted = true; }
          closeModal();
        },
      },
      {
        label: `🎙 开始批量生成（${selectedKeys.size} 位 · 后台运行）`,
        primary: true,
        className: "dr-cbv-go-btn",
        onClick: async () => {
          if (running) return;
          const queue = items.filter((it) => selectedKeys.has(it.key));
          if (!queue.length) { notify("请至少勾选 1 位角色", "warn"); return; }
          if (!window.MTDirectorMcp || typeof window.MTDirectorMcp.execute !== "function") {
            notify("导演台执行桥未就绪", "err");
            return;
          }
          if (saveProjectNow) await saveProjectNow();
          const characterIds = queue.map((it) => it.ast.id);
          const overrides = {};
          queue.forEach((it) => {
            overrides[it.ast.id] = {
              prompt: it.prompt.trim() || buildDefaultPrompt(it.ast),
              line: it.line.trim() || buildDefaultLine(it.ast),
              count: cfg.count,
            };
          });
          const emoIds = cfg.deriveEnabled ? Array.from(cfg.selectedEmotions) : [];
          closeModal();
          notify(`已启动批量 Breeze 2 配音（${queue.length} 位 · 后台运行），可在左下角运行队列查看进度或停止`, "ok");
          void (async () => {
            try {
              const r = await window.MTDirectorMcp.execute("voice_batch_breeze", {
                workId: project.id,
                data: {
                  onlyUnconfigured: false,
                  characterIds,
                  count: cfg.count,
                  speed: cfg.speed,
                  tier: cfg.tier,
                  useCloud: cfg.useCloud,
                  deriveEmotions: emoIds,
                  skipExistingEmotions: cfg.skipExistingEmotions,
                  overrides,
                },
              }, { fromUi: true });
              if (!r || !r.ok) {
                notify((r && r.error) || "批量 Breeze 2 配音失败", "err");
                return;
              }
              if (reloadCurrentWork) await reloadCurrentWork();
              if (rerender) rerender();
              notify(`批量 Breeze 2 配音${r.aborted ? "已中止" : "结束"}：成功 ${r.succeeded || 0} · 失败 ${r.failed || 0}`, r.failed ? "warn" : "ok");
            } catch (err) {
              notify(`批量 Breeze 2 配音异常：${(err && err.message) || err}`, "err");
            }
          })();
        },
      },
    ], { wide: true, width: "min(780px, 94vw)" });
  }

  function openVideoLibBatchPostModal(ctx, opKind, rawEntries, modalOpts) {
    const { project, notify, openModal, closeModal, saveProject, saveProjectNow, rerender } = ctx;
    const mo = modalOpts && typeof modalOpts === "object" ? modalOpts : {};
    const isInterp = opKind === "interp";
    const srcList = Array.isArray(rawEntries) && rawEntries.length
      ? rawEntries
      : C().collectAllWorkAssets(project, { includeGenerated: true }).filter((e) => e && e.mediaDomain === "video");
    const isSingleMode = !!mo.singleMode || (!mo.batchMode && srcList.length === 1);

    // 批量模式下先按同类组聚合（同一镜头的原片与超分 Take 合并为 1 项，防止出现未超分重复行）
    const candidateEntries = (!isSingleMode && typeof C().groupAssetLibraryEntries === "function")
      ? C().groupAssetLibraryEntries(srcList).map((g) => g.primary).filter(Boolean)
      : srcList;

    const seenKeys = new Set();
    const items = [];
    for (const ent of candidateEntries) {
      if (!ent || !ent.asset) continue;
      if (seenKeys.has(ent.key)) continue;
      const pth = C().assetThumbPathOf(ent.asset) || ent.asset.mediaPath || "";
      const aggMeta = C().aggregateVideoPostMetaForEntry
        ? C().aggregateVideoPostMetaForEntry(project, ent)
        : C().videoPostMetaOfEntry(ent);
      const bestPth = (aggMeta && aggMeta.bestPath) || pth;
      if (!bestPth || !isVideoFilePath(bestPth)) continue;
      seenKeys.add(ent.key);
      items.push({
        ent,
        key: ent.key,
        path: bestPth,
        meta: aggMeta,
      });
    }
    if (!items.length) {
      notify("视频素材库暂无可处理的真实视频文件", "warn");
      return;
    }

    const usedInfo = collectTimelineUsedVideoSet(project);
    const isOnTimeline = (it) =>
      usedInfo.paths.has(usedInfo.normP(it.path)) ||
      (it.meta && it.meta.originalPath && usedInfo.paths.has(usedInfo.normP(it.meta.originalPath))) ||
      (it.ent.shotId && usedInfo.shotIds.has(it.ent.shotId));

    // 默认防误重复：批量时只勾选尚未执行过该操作（计数为 0）的视频；单条触发时直接勾选并展示提示
    const selectedKeys = new Set();
    if (items.length === 1) {
      selectedKeys.add(items[0].key);
    } else {
      items.forEach((it) => {
        const done = isInterp ? it.meta.interpCount > 0 : it.meta.upscaleCount > 0;
        if (!done) selectedKeys.add(it.key);
      });
    }

    const hasCloud = !!(window.MTNodeCompute && typeof window.MTNodeCompute.runNodeWithCloud === "function");
    const cfg = {
      useCloud: false,
      scale: 2,
      targetLongSide: 1920,
      customLongSide: 1920,
      useCustomRes: false,
      upscaleModel: "RealESRGAN_x2plus.pth",
      multiplier: 2,
      lowVram: isInterp,
      replaceInTimeline: true,
    };

    const body = el("div", "dr-col");
    body.style.gap = "10px";

    if (!isSingleMode) {
      const modeBar = el("div", "dr-row dr-between");
      const modeSeg = el("div", "dr-seg");
      [
        ["upscale", "✨ 批量超分"],
        ["interp", "🎞 批量补帧"],
      ].forEach(([mKey, mLbl]) => {
        const mb = el("button", opKind === mKey ? "on" : "", mLbl);
        mb.type = "button";
        mb.onclick = () => {
          if (running || opKind === mKey) return;
          closeModal();
          openVideoLibBatchPostModal(ctx, mKey, rawEntries, modalOpts);
        };
        modeSeg.appendChild(mb);
      });
      modeBar.append(modeSeg, el("span", "dr-mu", "建议顺序：先超分，再补帧"));
      body.appendChild(modeBar);
    }

    const warnHost = el("div", "dr-col");
    warnHost.style.gap = "6px";

    const form = el("div", "dr-kv");
    form.style.alignItems = "center";
    form.appendChild(el("span", "dr-mu", "运行方式"));
    const engSel = el("select", "dr-select sm");
    const oLoc = el("option", "", "本地显卡（H3 视频后处理）");
    oLoc.value = "local";
    const oCld = el("option", "", hasCloud ? "☁ 云端共享算力（MTNode Cloud）" : "☁ 云端共享算力（当前不可用）");
    oCld.value = "cloud";
    if (!hasCloud) oCld.disabled = true;
    engSel.append(oLoc, oCld);
    engSel.onchange = () => { cfg.useCloud = engSel.value === "cloud"; };
    form.appendChild(engSel);

    let scSel = null;
    let resSel = null;
    let customResInp = null;
    let modelSel = null;
    let multSel = null;

    if (!isInterp) {
      form.appendChild(el("span", "dr-mu", "超分倍率"));
      scSel = el("select", "dr-select sm");
      [[2, "2x（推荐，速度更快）"], [4, "4x（高倍率放大）"]].forEach(([v, l]) => {
        const o = el("option", "", l); o.value = String(v); if (cfg.scale === v) o.selected = true; scSel.appendChild(o);
      });
      form.appendChild(scSel);

      form.appendChild(el("span", "dr-mu", "目标分辨率"));
      const resWrap = el("div", "dr-row");
      resWrap.style.gap = "6px";
      resSel = el("select", "dr-select sm");
      [
        ["1920", "1080p（长边 1920）"],
        ["2560", "2K（长边 2560）"],
        ["3840", "4K（长边 3840）"],
        ["7680", "8K（长边 7680）"],
        ["custom", "自定义长边…"],
      ].forEach(([v, l]) => {
        const o = el("option", "", l); o.value = v; if (v === String(cfg.targetLongSide)) o.selected = true; resSel.appendChild(o);
      });
      customResInp = document.createElement("input");
      customResInp.type = "number";
      customResInp.className = "dr-input sm dr-mono";
      customResInp.min = "256";
      customResInp.max = "7680";
      customResInp.step = "2";
      customResInp.value = String(cfg.customLongSide);
      customResInp.style.cssText = "width:88px;display:none;";
      resWrap.append(resSel, customResInp);
      form.appendChild(resWrap);

      form.appendChild(el("span", "dr-mu", "超分模型"));
      modelSel = el("select", "dr-select sm");
      [
        ["RealESRGAN_x2plus.pth", "Real-ESRGAN x2plus（原生 x2 推荐）"],
        ["RealESRGAN_x4plus.pth", "Real-ESRGAN x4plus（通用 x4）"],
      ].forEach(([v, l]) => {
        const o = el("option", "", l); o.value = v; if (cfg.upscaleModel === v) o.selected = true; modelSel.appendChild(o);
      });
      form.appendChild(modelSel);
    } else {
      form.appendChild(el("span", "dr-mu", "补帧倍率"));
      multSel = el("select", "dr-select sm");
      [
        [2, "2x（24→48fps / 30→60fps）"],
        [3, "3x（24→72fps）"],
        [4, "4x（24→96fps）"],
      ].forEach(([v, l]) => {
        const o = el("option", "", l); o.value = String(v); if (cfg.multiplier === v) o.selected = true; multSel.appendChild(o);
      });
      form.appendChild(multSel);
    }

    form.appendChild(el("span", "dr-mu", "选项"));
    const optCol = el("div", "dr-col");
    optCol.style.gap = "5px";
    const lvLbl = el("label", "dr-row");
    const lvCb = document.createElement("input");
    lvCb.type = "checkbox";
    lvCb.checked = !!cfg.lowVram;
    lvCb.onchange = () => { cfg.lowVram = lvCb.checked; };
    lvLbl.append(lvCb, el("span", "", "启用低显存安全模式"));
    const repLbl = el("label", "dr-row");
    const repCb = document.createElement("input");
    repCb.type = "checkbox";
    repCb.checked = true;
    repCb.onchange = () => { cfg.replaceInTimeline = repCb.checked; };
    repLbl.append(repCb, el("span", "", "完成后自动替换剪辑台内对应视频片段（保留原片）"));
    optCol.append(lvLbl, repLbl);
    form.appendChild(optCol);

    const selBar = el("div", "dr-row dr-between");
    selBar.style.flexWrap = "wrap";
    const selBtns = el("div", "dr-row");
    selBtns.style.cssText = "gap:4px;flex-wrap:wrap;";
    const cntChip = el("span", "dr-chip ok dr-mono", "");
    const listEl = el("div", "dr-vlpp-list");

    const refreshWarningsAndList = () => {
      const checked = items.filter((it) => selectedKeys.has(it.key));
      cntChip.textContent = `已选 ${checked.length} / ${items.length}`;
      warnHost.innerHTML = "";
      if (isInterp) {
        const unUp = checked.filter((it) => it.meta.upscaleCount === 0);
        if (unUp.length > 0) {
          const wBox = el("div", "dr-vlpp-warn is-order");
          wBox.appendChild(el(
            "span",
            "",
            `⚠ 顺序提醒：补帧一般应在「超分」之后执行。当前已勾选的 ${unUp.length} 个视频尚未超分，如果先补帧再超分，帧数翻倍会导致后续超分非常慢！`,
          ));
          const goUp = el("button", "dr-btn xs cyan", "先去批量超分");
          goUp.type = "button";
          goUp.onclick = () => {
            closeModal();
            openVideoLibBatchPostModal(ctx, "upscale", rawEntries, modalOpts);
          };
          wBox.appendChild(goUp);
          warnHost.appendChild(wBox);
        }
      } else {
        const doneIp = checked.filter((it) => it.meta.interpCount > 0);
        if (doneIp.length > 0) {
          warnHost.appendChild(el(
            "div",
            "dr-vlpp-warn is-order",
            `⚠ 提示：当前勾选的 ${doneIp.length} 个视频已执行过补帧（高帧率），再进行超分耗时将明显增加。`,
          ));
        }
      }
      const repeats = checked.filter((it) => (isInterp ? it.meta.interpCount > 0 : it.meta.upscaleCount > 0));
      if (repeats.length > 0) {
        const maxFac = Math.max(2, ...repeats.map((it) => Number(it.meta.upscaleFactor) || 1));
        warnHost.appendChild(el(
          "div",
          "dr-vlpp-warn is-repeat",
          isInterp
            ? `⚠ 重复提醒：已勾选 ${repeats.length} 个曾执行过补帧的视频，继续执行将再次叠加帧率（耗时与体积将增加）。`
            : `⚠ 重复提醒：已勾选 ${repeats.length} 个存在超分版本的视频（如当前 x${maxFac}），继续执行将在现有高清版本基础上叠加倍率（耗时与体积将增加）。`,
        ));
      }

      listEl.innerHTML = "";
      items.forEach((it) => {
        const isOn = selectedKeys.has(it.key);
        const already = isInterp ? it.meta.interpCount > 0 : it.meta.upscaleCount > 0;
        const row = el("label", "dr-vlpp-row" + (already ? " is-done" : ""));
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = isOn;
        if (items.length === 1) cb.style.display = "none";
        cb.onchange = () => {
          if (cb.checked) selectedKeys.add(it.key);
          else selectedKeys.delete(it.key);
          refreshWarningsAndList();
        };
        const name = el("span", "dr-vlpp-name", (it.ent.asset && it.ent.asset.name) || it.path.split(/[\\/]/).pop());
        const tags = el("span", "dr-vlpp-card-tags");
        if (isOnTimeline(it)) tags.appendChild(el("span", "dr-chip ok", "已入剪辑台"));
        if (it.meta.upscaleCount > 0) {
          tags.appendChild(el("span", "dr-nle-clip-tag is-upscale", `x${it.meta.upscaleFactor > 1 ? it.meta.upscaleFactor : 2}`));
        } else {
          tags.appendChild(el("span", "dr-nle-clip-tag", "未超分"));
        }
        if (it.meta.interpCount > 0) {
          tags.appendChild(el("span", "dr-nle-clip-tag is-fps is-interp", it.meta.fps > 0 ? `${it.meta.fps}fps` : `x${it.meta.interpMultiplier > 1 ? it.meta.interpMultiplier : 2}`));
        } else {
          tags.appendChild(el("span", "dr-nle-clip-tag", "未补帧"));
        }
        row.append(cb, name, tags);
        listEl.appendChild(row);
      });
    };

    const mkSelBtn = (lbl, fn) => {
      const b = el("button", "dr-btn xs", lbl);
      b.type = "button";
      b.onclick = () => { fn(); refreshWarningsAndList(); };
      return b;
    };
    selBtns.append(
      mkSelBtn("全选", () => items.forEach((it) => selectedKeys.add(it.key))),
      mkSelBtn(isInterp ? "仅未补帧" : "仅未超分", () => {
        selectedKeys.clear();
        items.forEach((it) => { if (!(isInterp ? it.meta.interpCount > 0 : it.meta.upscaleCount > 0)) selectedKeys.add(it.key); });
      }),
      mkSelBtn("仅剪辑台在用", () => {
        selectedKeys.clear();
        items.forEach((it) => { if (isOnTimeline(it)) selectedKeys.add(it.key); });
      }),
      mkSelBtn("反选", () => {
        items.forEach((it) => {
          if (selectedKeys.has(it.key)) selectedKeys.delete(it.key);
          else selectedKeys.add(it.key);
        });
      }),
      mkSelBtn("全不选", () => selectedKeys.clear()),
    );
    selBar.append(selBtns, cntChip);
    if (isSingleMode && items.length === 1) selBar.style.display = "none";

    if (scSel) {
      scSel.onchange = () => {
        cfg.scale = Number(scSel.value) === 4 ? 4 : 2;
        if (cfg.scale === 2 && modelSel && modelSel.value === "RealESRGAN_x4plus.pth") {
          modelSel.value = "RealESRGAN_x2plus.pth";
          cfg.upscaleModel = modelSel.value;
        } else if (cfg.scale === 4 && modelSel && modelSel.value === "RealESRGAN_x2plus.pth") {
          modelSel.value = "RealESRGAN_x4plus.pth";
          cfg.upscaleModel = modelSel.value;
        }
      };
    }
    if (resSel) {
      resSel.onchange = () => {
        if (resSel.value === "custom") {
          cfg.useCustomRes = true;
          customResInp.style.display = "inline-block";
          cfg.targetLongSide = Math.max(256, Math.min(7680, Number(customResInp.value) || 1920));
        } else {
          cfg.useCustomRes = false;
          customResInp.style.display = "none";
          cfg.targetLongSide = Number(resSel.value) || 1920;
        }
      };
    }
    if (customResInp) {
      customResInp.oninput = () => {
        cfg.customLongSide = Math.max(256, Math.min(7680, Number(customResInp.value) || 1920));
        if (cfg.useCustomRes) cfg.targetLongSide = cfg.customLongSide;
      };
    }
    if (modelSel) modelSel.onchange = () => { cfg.upscaleModel = modelSel.value; };
    if (multSel) multSel.onchange = () => { cfg.multiplier = Math.max(2, Math.min(4, Number(multSel.value) || 2)); };

    const progWrap = el("div", "dr-nle-pp-prog");
    progWrap.style.display = "none";
    const progTxt = el("div", "dr-mu", "");
    const progBar = el("div", "dr-nle-pp-bar");
    const progFill = el("div", "dr-nle-pp-fill");
    progBar.appendChild(progFill);
    progWrap.append(progTxt, progBar);

    body.append(warnHost, form, selBar, listEl, progWrap);
    refreshWarningsAndList();

    let running = false;
    let canceled = false;
    let modalDetached = false;
    let activeHandle = null;
    let runKey = "";

    const safeRerender = () => {
      if (typeof window !== "undefined" && window.MTDirectorNLE && typeof window.MTDirectorNLE.isDragging === "function" && window.MTDirectorNLE.isDragging()) return;
      if (typeof window !== "undefined" && window.MTDirectorNLE && typeof window.MTDirectorNLE.isFullscreen === "function" && window.MTDirectorNLE.isFullscreen()) {
        const prev = window.__drFlushAfterNleFullscreen;
        window.__drFlushAfterNleFullscreen = () => {
          window.__drFlushAfterNleFullscreen = null;
          if (typeof prev === "function") {
            try { prev(); } catch (_) {}
          }
          try { rerender(); } catch (_) {}
        };
        return;
      }
      rerender();
    };

    const getFooterBtns = () => {
      if (modalDetached) return { cancelBtn: null, startBtn: null };
      const mask = document.querySelector(".dr-modal-mask");
      const btns = mask ? mask.querySelectorAll(".dr-modal-ft button") : [];
      return {
        cancelBtn: btns[0] || null,
        startBtn: btns.length > 1 ? btns[btns.length - 1] : null,
      };
    };

    const stopJob = () => {
      if (!running) return;
      canceled = true;
      if (activeHandle && typeof activeHandle.cancel === "function") {
        try { activeHandle.cancel(); } catch (_) {}
      }
      if (!modalDetached) {
        progTxt.textContent = "正在停止当前任务…";
      }
    };

    const runBatch = async () => {
      if (running) {
        // 运行中点击主按钮 = 转入后台运行
        closeModal();
        return;
      }
      const targets = items.filter((it) => selectedKeys.has(it.key));
      if (!targets.length) { notify("请先勾选至少一个视频", "warn"); return; }
      const eng = window.MTDirectorEngine;
      if (!eng || typeof eng.runSingleVideoPost !== "function") {
        notify("视频后处理引擎未就绪", "err");
        return;
      }
      running = true;
      canceled = false;
      activeHandle = null;
      const curModelName = isInterp
        ? `RIFE ${Math.max(2, Math.min(4, Number(cfg.multiplier) || 2))}x`
        : String(cfg.upscaleModel || "RealESRGAN_x2plus.pth").replace(/\.pth$/i, "");
      if (typeof eng.beginDirectorRun === "function") {
        runKey = eng.beginDirectorRun({
          title: `${isInterp ? "批量补帧" : "批量超分"} (1/${targets.length})`,
          kindLabel: (cfg.useCloud ? "☁ " : "") + (isInterp ? "视频补帧" : "视频超分"),
          sub: "导演台 · 视频素材库",
          stateText: `${curModelName} · 准备中…`,
          pct: 2,
          modelName: curModelName,
          useCloud: cfg.useCloud,
          stop: stopJob,
          onJump: () => {
            if (ctx.state) {
              ctx.state.tab = "global";
              ctx.state.globalMode = "video";
              ctx.state.globalAssetDomain = "video";
              ctx.state.globalAssetKind = "all";
            }
            if (typeof window.renderDirector === "function") window.renderDirector();
          },
        });
      }

      [engSel, scSel, resSel, customResInp, modelSel, multSel, lvCb, repCb].forEach((x) => { if (x) x.disabled = true; });
      const { cancelBtn, startBtn } = getFooterBtns();
      if (startBtn) {
        startBtn.disabled = false;
        startBtn.textContent = "后台运行";
        startBtn.title = "关闭此窗口并在后台继续执行，进度显示在左下角运行队列";
      }
      if (cancelBtn) {
        cancelBtn.textContent = "停止任务";
        cancelBtn.classList.add("bad");
      }
      progWrap.style.display = "flex";
      if (typeof saveProjectNow === "function") await saveProjectNow();

      let okCnt = 0;
      let tlReplacedTotal = 0;
      let errMsg = "";
      let lastOutPath = "";
      const workId = project.id;
      const resolveLiveWork = async () => {
        if (ctx.state && ctx.state.project && ctx.state.project.id === workId) {
          return { proj: ctx.state.project, isLive: true };
        }
        if (api().directorGetProject) {
          try {
            const got = await api().directorGetProject(workId);
            if (got && got.ok && got.project) {
              return { proj: C().normalizeWork(got.project), isLive: false };
            }
          } catch (_) {}
        }
        return { proj: project, isLive: false };
      };
      try {
        for (let i = 0; i < targets.length; i++) {
          if (canceled) break;
          const item = targets[i];
          const basePct = (i / targets.length) * 100;
          const spanPct = 100 / targets.length;
          const dispName = (item.ent.asset && item.ent.asset.name) || item.path.split(/[\\/]/).pop();
          const itemTitle = `${isInterp ? "批量补帧" : "批量超分"} (${i + 1}/${targets.length})`;
          if (runKey && typeof eng.updateDirectorRun === "function") {
            eng.updateDirectorRun(runKey, {
              title: itemTitle,
              stateText: `${curModelName} · ${isInterp ? "补帧" : "超分"}「${dispName}」`,
              pct: Math.round(basePct + spanPct * 0.05),
            });
          }
          if (!modalDetached) {
            progTxt.textContent = `[${i + 1}/${targets.length}] 正在${isInterp ? "补帧" : "超分"}「${dispName}」…`;
            progFill.style.width = `${Math.round(basePct + spanPct * 0.1)}%`;
          }

          const r = await eng.runSingleVideoPost({
            kind: opKind,
            sourcePath: item.path,
            options: {
              useCloud: cfg.useCloud,
              scale: cfg.scale,
              targetLongSide: cfg.targetLongSide,
              upscaleModel: cfg.upscaleModel,
              multiplier: cfg.multiplier,
              lowVram: cfg.lowVram,
              fps: item.meta.fps || (project.look && project.look.fps) || 24,
              registerRunQueue: false,
            },
            onActiveChange: (h) => { activeHandle = h; },
            onProgress: (msg, pct) => {
              const totalPct = Math.min(99, Math.round(basePct + (spanPct * (Number(pct) || 50)) / 100));
              if (runKey && typeof eng.updateDirectorRun === "function") {
                eng.updateDirectorRun(runKey, {
                  title: itemTitle,
                  stateText: `${curModelName} · ${msg || (isInterp ? "补帧中…" : "超分中…")} (${totalPct}%)`,
                  pct: totalPct,
                });
              }
              if (!modalDetached) {
                progTxt.textContent = `[${i + 1}/${targets.length}] ${msg || (isInterp ? "补帧中…" : "超分中…")}`;
                progFill.style.width = `${totalPct}%`;
              }
            },
          });
          if (canceled || (r && r.cancelled)) {
            canceled = true;
            break;
          }
          if (!r || !r.ok) {
            errMsg = (r && r.error) || `视频「${dispName}」${isInterp ? "补帧" : "超分"}失败`;
            notify(errMsg, "err");
            break;
          }
          let finalPath = r.path;
          if (api().directorImportMedia) {
            try {
              const nextFac = isInterp ? 0 : Math.round((Number(item.meta && item.meta.upscaleFactor) > 1 ? Number(item.meta.upscaleFactor) : 1) * (Number(cfg.scale) === 4 ? 4 : 2));
              const nextFps = isInterp ? Math.round((Number(item.meta && item.meta.fps) || (project.look && project.look.fps) || 24) * (Number(cfg.multiplier) || 2)) : 0;
              const tagPart = isInterp ? `interp${nextFps}fps` : `up${nextFac}x`;
              const isShotEnt = !!(item.ent && item.ent.scope === "generated" && item.ent.shotCode);
              const astLabel = (item.ent && item.ent.asset && (item.ent.asset.handle || item.ent.asset.name)) || "video";
              const imp = await api().directorImportMedia({
                projectId: workId,
                srcPath: r.path,
                category: "takes",
                chapterIndex: Number(item.ent && item.ent.chapterIndex) || 1,
                segCode: isShotEnt ? String(item.ent.shotCode) : "",
                assetKind: isShotEnt ? "" : "video",
                assetName: isShotEnt ? "" : String(astLabel),
                readableName: isShotEnt ? `${item.ent.shotCode}_${tagPart}` : `${astLabel}_${tagPart}`,
              });
              if (imp && imp.ok && imp.path) finalPath = imp.path;
            } catch (_) {}
          }
          lastOutPath = finalPath;
          let outMeta = { width: 0, height: 0, fps: 0, duration: 0 };
          if (typeof probeVideoSourceMeta === "function") {
            try { outMeta = Object.assign(outMeta, await probeVideoSourceMeta(finalPath)); } catch (_) {}
          }
          const live = await resolveLiveWork();
          const liveProj = live.proj;
          const nextMeta = C().computeVideoPostMeta(item.meta, opKind, {
            fromPath: item.path,
            outPath: finalPath,
            scale: cfg.scale,
            targetLongSide: cfg.targetLongSide,
            upscaleModel: cfg.upscaleModel,
            multiplier: cfg.multiplier,
            useCloud: !!r.useCloud,
            srcFps: Number(r.sourceMeta && r.sourceMeta.fps) || 0,
            outFps: Number(outMeta.fps) || 0,
            width: Number(outMeta.width) || 0,
            height: Number(outMeta.height) || 0,
            defaultFps: (liveProj.look && liveProj.look.fps) || 24,
          });

          if (item.ent.scope === "generated" && item.ent.shotId) {
            const found = C().findShot(liveProj, item.ent.shotId);
            if (found && found.shot) {
              const sh = found.shot;
              if (!Array.isArray(sh.takes)) sh.takes = [];
              const tkObj = C().normalizeTake({
                kind: "video",
                path: finalPath,
                stage: isInterp ? "interpolated" : "upscaled",
                suffix: C().nextTakeSuffix(sh.takes, isInterp ? `${nextMeta.fps}fps` : `${nextMeta.upscaleFactor}x`),
                parentTakeId: item.ent.takeId || sh.selectedTakeId || "",
                postProcess: nextMeta,
                useCloud: !!r.useCloud,
                durationSec: Number(outMeta.duration) || Number(sh.durationSec) || 0,
                status: "selected",
              }, sh.takes.length);
              sh.takes.push(tkObj);
              sh.selectedTakeId = tkObj.id;
              sh.takes.forEach((t) => { t.status = t.id === tkObj.id ? "selected" : "candidate"; });
            }
          } else {
            const list = item.ent.scope === "chapter"
              ? ((C().findChapter(liveProj, item.ent.chapterId) || {}).assets || [])
              : ((liveProj.global && liveProj.global.assets) || []);
            const targetAst = list.find((a) => a && item.ent.asset && a.id === item.ent.asset.id);
            if (targetAst) {
              const prevPath = targetAst.mediaPath || item.path;
              if (!Array.isArray(targetAst.refGallery)) targetAst.refGallery = [];
              if (prevPath && !targetAst.refGallery.some((g) => g && g.path === prevPath)) {
                targetAst.refGallery.push({ id: C().uid("ref"), path: prevPath, role: "original", label: "原片", isPrimary: false });
              }
              targetAst.refGallery.forEach((g) => { if (g) g.isPrimary = false; });
              targetAst.refGallery.push({
                id: C().uid("ref"),
                path: finalPath,
                role: isInterp ? "interpolated" : "upscaled",
                label: isInterp ? `补帧 ${nextMeta.fps}fps` : `超分 ${nextMeta.upscaleFactor}x`,
                isPrimary: true,
              });
              targetAst.mediaPath = finalPath;
              targetAst.videoPostMeta = nextMeta;
              targetAst.rev = (Number(targetAst.rev) || 1) + 1;
              C().syncAssetRefFields(targetAst);
            }
          }
          if (cfg.replaceInTimeline) {
            let tr = C().replaceVideoInWorkTimelines(liveProj, {
              oldPath: item.path,
              newPath: finalPath,
              shotId: item.ent.shotId || "",
              opKind,
              postMeta: nextMeta,
              durationSec: Number(outMeta.duration) || 0,
            });
            if (tr.replacedClipCount === 0 && item.meta && item.meta.originalPath && item.meta.originalPath !== item.path) {
              tr = C().replaceVideoInWorkTimelines(liveProj, {
                oldPath: item.meta.originalPath,
                newPath: finalPath,
                shotId: item.ent.shotId || "",
                opKind,
                postMeta: nextMeta,
                durationSec: Number(outMeta.duration) || 0,
              });
            }
            tlReplacedTotal += tr.replacedClipCount;
          }
          if (typeof mo.onItemDone === "function") {
            try { mo.onItemDone({ item, finalPath, nextMeta }); } catch (_) {}
          }
          okCnt++;
          if (live.isLive) {
            if (typeof saveProjectNow === "function") await saveProjectNow();
            else saveProject();
          } else if (api().directorSaveProject) {
            try { await api().directorSaveProject(liveProj); } catch (_) {}
          }
          safeRerender();
          if (!modalDetached) {
            progFill.style.width = `${Math.round(basePct + spanPct)}%`;
          }
        }
      } finally {
        activeHandle = null;
        running = false;
        if (runKey && typeof eng.endDirectorRun === "function") {
          eng.endDirectorRun(runKey, { aborted: canceled });
          runKey = "";
        }
        saveProject();
        safeRerender();
      }

      if (okCnt > 0) {
        const outBase = lastOutPath ? String(lastOutPath).split(/[\\/]/).pop() : "";
        notify(
          `已完成 ${okCnt} 个视频的批量${isInterp ? "补帧" : "超分"}${outBase ? `（${outBase}）` : ""}${tlReplacedTotal > 0 ? `，已自动替换剪辑台 ${tlReplacedTotal} 处片段` : ""}${canceled ? "（已停止）" : ""}`,
          errMsg || canceled ? "warn" : "ok",
        );
      } else if (canceled) {
        notify(`已停止批量${isInterp ? "补帧" : "超分"}任务`, "warn");
      }

      if (modalDetached) return;
      const curBtns = getFooterBtns();
      if (!errMsg || canceled) {
        closeModal();
      } else {
        progTxt.textContent = `处理中止：${errMsg}`;
        [engSel, scSel, resSel, customResInp, modelSel, multSel, lvCb, repCb].forEach((x) => { if (x) x.disabled = false; });
        if (curBtns.startBtn) {
          curBtns.startBtn.disabled = false;
          curBtns.startBtn.textContent = isInterp ? "重试补帧" : "重试超分";
          curBtns.startBtn.title = "";
        }
        if (curBtns.cancelBtn) {
          curBtns.cancelBtn.textContent = "关闭";
          curBtns.cancelBtn.classList.remove("bad");
        }
      }
    };

    openModal(
      isSingleMode
        ? (mo.titlePrefix
            ? (isInterp ? `🎞 视频补帧 · ${mo.titlePrefix}` : `✨ 视频超分 · ${mo.titlePrefix}`)
            : (isInterp ? "🎞 视频补帧配置" : "✨ 视频超分配置"))
        : (mo.scopeLabel
            ? `${isInterp ? "🎞" : "✨"} ${mo.scopeLabel} · ${isInterp ? "批量补帧" : "批量超分"}`
            : (isInterp ? "🎞 视频素材库 · 批量补帧" : "✨ 视频素材库 · 批量超分")),
      body,
      [
        {
          label: "取消",
          onClick: () => {
            if (running) {
              stopJob();
            } else {
              closeModal();
            }
          },
        },
        {
          label: isSingleMode
            ? (isInterp ? "开始补帧" : "开始超分")
            : (isInterp ? "开始批量补帧" : "开始批量超分"),
          primary: true,
          onClick: runBatch,
        },
      ],
      {
        wide: !isSingleMode,
        width: isSingleMode ? "560px" : "680px",
        onClose: () => {
          if (running) {
            modalDetached = true;
            notify(`批量${isInterp ? "补帧" : "超分"}已转入后台运行，可在左下角运行队列查看进度或停止`, "ok");
          }
        },
      },
    );
  }

  function bindAssetContextMenu(card, ent, ctx, opts) {
    const { state, project, saveProject, rerender, notify } = ctx;
    const a = ent.asset;
    const entDomain = (opts && opts.entDomain) || ent.mediaDomain || C().mediaDomainOfAsset(a);
    const tp = opts && opts.tp !== undefined ? opts.tp : C().assetThumbPathOf(a);
    card.addEventListener("contextmenu", (ev) => {
      if (ent.scope === "generated") {
        openContextMenu(ev, [
          { header: a.name || "生成产物" },
          a.mediaPath ? {
            label: "右侧预览",
            onClick: () => {
              if (entDomain === "video" && C().collectVideoVersionsForEntry) {
                const vers = C().collectVideoVersionsForEntry(project, ent);
                const defP = (vers[0] && vers[0].path) || a.mediaPath;
                peekMediaFile(defP, project, notify, vers.length > 1 ? { versions: vers } : undefined);
                return;
              }
              if (typeof openFilePeek === "function") openFilePeek(a.mediaPath);
            },
          } : null,
          (entDomain === "audio" && a.mediaPath) ? { label: "试听 / 停止", onClick: () => toggleCardAudio(a.mediaPath, null, notify) } : null,
          (entDomain === "video" && a.mediaPath && isVideoFilePath(a.mediaPath)) ? { label: "✨ 超分此视频…", onClick: () => openVideoLibBatchPostModal(ctx, "upscale", [ent]) } : null,
          (entDomain === "video" && a.mediaPath && isVideoFilePath(a.mediaPath)) ? { label: "🎞 补帧此视频…", onClick: () => openVideoLibBatchPostModal(ctx, "interp", [ent]) } : null,
          ent.chapterId ? {
            label: "跳转到所属片段",
            onClick: () => {
              state.chapterId = ent.chapterId;
              if (ent.shotId) state.selectedShotId = ent.shotId;
              state.tab = "chapter";
              rerender();
            },
          } : null,
          a.mediaPath ? {
            label: "↑ 上传到展示区…",
            onClick: () => {
              const chHit = ent.chapterId ? (project.chapters || []).find((c) => c.id === ent.chapterId) : null;
              const shHit = chHit && ent.shotId ? (chHit.shots || []).find((s) => s.id === ent.shotId) : null;
              const tkHit = shHit && ent.takeId ? (shHit.takes || []).find((t) => t.id === ent.takeId) : null;
              publishToShowcase({ mediaType: entDomain === "video" ? "video" : entDomain === "audio" ? "audio" : "image", asset: a, entry: ent, shot: shHit, take: tkHit, filePath: a.mediaPath, project }, notify);
            },
          } : null,
          a.mediaPath ? { label: "在资源管理器中显示", onClick: () => revealFileInExplorer(a.mediaPath, notify) } : null,
          a.mediaPath ? { label: "复制文件路径", onClick: () => copyText(a.mediaPath, "已复制文件路径", notify) } : null,
        ], { anchorEl: card });
        return;
      }
      const entOwnerCh = ent.chapterId ? (project.chapters || []).find((c) => c.id === ent.chapterId) : null;
      const entIsCh = !!(ent.scope === "chapter" && entOwnerCh);
      openContextMenu(ev, [
        { header: a.name || "素材" },
        {
          label: "查看详情",
          onClick: () => {
            if (typeof ctx.onSelectEntry === "function") {
              ctx.onSelectEntry(ent);
              return;
            }
            state.selectedGlobalAssetKey = ent.key;
            state.selectedGlobalAssetId = a.id;
            rerender();
          },
        },
        (entDomain === "audio" && tp) ? { label: "试听 / 停止", onClick: () => toggleCardAudio(tp, null, notify) } : null,
        (entDomain === "video" && tp && isVideoFilePath(tp)) ? { label: "✨ 超分此视频…", onClick: () => openVideoLibBatchPostModal(ctx, "upscale", [ent]) } : null,
        (entDomain === "video" && tp && isVideoFilePath(tp)) ? { label: "🎞 补帧此视频…", onClick: () => openVideoLibBatchPostModal(ctx, "interp", [ent]) } : null,
        tp ? {
          label: entDomain === "audio" ? "波形预览" : "预览文件",
          onClick: () => {
            if (entDomain === "video" && C().collectVideoVersionsForEntry) {
              const vers = C().collectVideoVersionsForEntry(project, ent);
              const defP = (vers[0] && vers[0].path) || tp;
              peekMediaFile(defP, project, notify, vers.length > 1 ? { versions: vers } : undefined);
              return;
            }
            peekMediaFile(tp, project, notify, { name: a.name, promptInfo: entDomain === "audio" ? null : resolveAssetPromptInfo(a) });
          },
        } : null,
        {
          label: "重命名",
          onClick: () => openRenameModal({
            openModal: ctx.openModal,
            closeModal: ctx.closeModal,
            title: "重命名素材",
            label: "输入新的素材名称：",
            value: a.name || "",
            onConfirm: (next) => {
              const prev = a.name;
              a.name = next;
              if (!a.handle || a.handle === prev) a.handle = next;
              saveProject();
              rerender();
              notify("已重命名素材", "ok");
            },
          }),
        },
        {
          label: "复制 @引用名",
          onClick: () => copyText(`@${a.handle || a.name}`, `已复制 @${a.handle || a.name}`, notify),
        },
        tp ? {
          label: "↑ 上传到展示区…",
          onClick: () => publishToShowcase({ mediaType: entDomain === "video" ? "video" : entDomain === "audio" ? "audio" : "image", asset: a, entry: ent, filePath: tp, project }, notify),
        } : null,
        {
          label: "复制素材",
          onClick: () => {
            const cp = C().clone(a);
            cp.id = C().uid("ast");
            cp.name = `${a.name || "素材"} 副本`;
            cp.handle = `${(a.handle || a.name || "asset").replace(/\s+/g, "_")}_copy`;
            delete cp.libraryRef;
            if (entIsCh) {
              entOwnerCh.assets.push(cp);
              state.selectedGlobalAssetKey = entOwnerCh.id + ":" + cp.id;
            } else {
              project.global.assets.push(cp);
              state.selectedGlobalAssetKey = "global:" + cp.id;
            }
            state.selectedGlobalAssetId = cp.id;
            saveProject();
            rerender();
            notify(`已复制为「${cp.name}」`, "ok");
          },
        },
        { sep: true },
        entDomain === "audio" ? {
          label: "导入本地音频…",
          onClick: async () => {
            const pick = await api().directorPickFile({ title: "导入音频文件", filters: [{ name: "Audio", extensions: ["mp3", "wav", "ogg", "flac", "aac", "m4a"] }] });
            if (!pick || pick.canceled || !pick.path) return;
            const imp = await api().directorImportMedia({
              projectId: project.id,
              srcPath: pick.path,
              category: "audio",
              assetKind: a.kind || entDomain,
              assetName: a.handle || a.name || "",
              chapterIndex: entIsCh && entOwnerCh ? (Number(entOwnerCh.index) || 1) : 0,
              isChapter: entIsCh,
            });
            if (!imp || !imp.ok) { notify((imp && imp.error) || "导入失败", "err"); return; }
            a.mediaPath = imp.path;
            a.placeholder = false;
            if (!Array.isArray(a.refGallery)) a.refGallery = [];
            a.refGallery.forEach((g) => { g.isPrimary = false; });
            a.refGallery.unshift({
              id: C().uid("rg"),
              label: "主音频",
              role: "master",
              path: imp.path,
              isPrimary: true,
            });
            C().syncAssetRefFields(a);
            saveProject();
            rerender();
            notify("音频文件已导入", "ok");
          },
        } : entDomain === "video" ? {
          label: "导入本地视频…",
          onClick: async () => {
            const pick = await api().directorPickFile({ title: "导入视频文件", filters: [{ name: "Video", extensions: ["mp4", "mov", "webm", "mkv", "avi", "m4v"] }] });
            if (!pick || pick.canceled || !pick.path) return;
            const imp = await api().directorImportMedia({
              projectId: project.id,
              srcPath: pick.path,
              category: entIsCh ? "chapter_assets" : "global_assets",
              assetKind: a.kind || entDomain,
              assetName: a.handle || a.name || "",
              chapterIndex: entIsCh && entOwnerCh ? (Number(entOwnerCh.index) || 1) : 0,
              isChapter: entIsCh,
            });
            if (!imp || !imp.ok) { notify((imp && imp.error) || "导入失败", "err"); return; }
            a.mediaPath = imp.path;
            a.placeholder = false;
            if (!Array.isArray(a.refGallery)) a.refGallery = [];
            a.refGallery.forEach((g) => { g.isPrimary = false; });
            a.refGallery.unshift({
              id: C().uid("rg"),
              label: "主视频",
              role: "ref_clip",
              path: imp.path,
              isPrimary: true,
            });
            C().syncAssetRefFields(a);
            saveProject();
            rerender();
            notify("视频文件已导入", "ok");
          },
        } : null,
        entDomain === "audio" ? {
          label: "AI 生成音频",
          onClick: async () => {
            if (!window.MTDirectorMcp || typeof window.MTDirectorMcp.execute !== "function") { notify("导演台执行桥未就绪", "err"); return; }
            if (ctx.saveProjectNow) await ctx.saveProjectNow();
            notify("正在生成音频…", "ok");
            const r = await window.MTDirectorMcp.execute("generate_asset_audio", {
              workId: project.id,
              chapterId: entIsCh ? entOwnerCh.id : undefined,
              assetId: a.id,
              data: { scope: entIsCh ? "chapter" : "global" },
            }, { fromUi: true });
            if (!r || !r.ok) { notify((r && r.error) || "音频生成失败", "err"); return; }
            notify(`音频生成成功（${r.engine || "AI"}）`, "ok");
            if (ctx.reloadCurrentWork) await ctx.reloadCurrentWork();
          },
        } : entDomain === "image" ? {
          label: "图像生成",
          onClick: () => {
            const astKey = a.id || a.handle || a.name || "";
            const selRefId = selectedRefByAsset.get(astKey) || "";
            const selRef = (Array.isArray(a.refGallery) ? a.refGallery : []).find((x) => x.id === selRefId)
              || (Array.isArray(a.refGallery) ? a.refGallery : []).find((x) => x.isPrimary)
              || null;
            openAssetImageGenModal({ ast: a, selRef, ctx });
          },
        } : null,
        entIsCh ? {
          label: "提升为全局素材",
          onClick: () => {
            entOwnerCh.assets = (entOwnerCh.assets || []).filter((x) => x.id !== a.id);
            project.global.assets.push(a);
            (project.chapters || []).forEach((c) => {
              if (!c.activatedGlobalAssetIds.includes(a.id)) c.activatedGlobalAssetIds.push(a.id);
            });
            state.selectedGlobalAssetKey = "global:" + a.id;
            saveProject();
            rerender();
            notify("已提升为全局素材", "ok");
          },
        } : null,
        tp ? { label: "在资源管理器中显示", onClick: () => revealFileInExplorer(tp, notify) } : null,
        { sep: true },
        {
          label: "删除素材",
          danger: true,
          onClick: () => openConfirmModal({
            openModal: ctx.openModal,
            closeModal: ctx.closeModal,
            title: "删除素材",
            message: `确定删除素材「${a.name}」吗？相关章节激活与片段引用将同步移除。`,
            confirmLabel: "删除",
            danger: true,
            onConfirm: () => {
              if (entIsCh) {
                entOwnerCh.assets = (entOwnerCh.assets || []).filter((x) => x.id !== a.id);
              } else {
                project.global.assets = project.global.assets.filter((x) => x.id !== a.id);
              }
              for (const ch of project.chapters || []) {
                ch.activatedGlobalAssetIds = (ch.activatedGlobalAssetIds || []).filter((x) => x !== a.id);
                for (const sh of ch.shots || []) sh.refs = (sh.refs || []).filter((r) => r.assetId !== a.id);
              }
              if (state.selectedGlobalAssetKey === ent.key) state.selectedGlobalAssetKey = "";
              if (state.selectedGlobalAssetId === a.id) state.selectedGlobalAssetId = "";
              saveProject();
              rerender();
              notify("已删除素材", "ok");
            },
          }),
        },
      ], { anchorEl: card });
    });
  }

  function renderAssetInspectorBody(iSc, ctx, activeGroup, selEntry) {
    const { state, project, saveProject, rerender, notify } = ctx;
    if (selEntry) {
      state.selectedGlobalAssetKey = selEntry.key;
      state.selectedGlobalAssetId = selEntry.asset.id;
    }
    if (activeGroup && activeGroup.members.length > 1) {
      const sBar = el("div", "dr-stack-bar");
      const sHd = el("div", "dr-row dr-between");
      sHd.append(
        el("span", "dr-lbl", `${activeGroup.isGenGroup ? "同片段版本" : "同类合并"} (${activeGroup.members.length})`),
        el("span", "dr-mu", "点击切换"),
      );
      const chips = el("div", "dr-stack-chips");
      activeGroup.members.forEach((m) => {
        const isCur = selEntry && m.key === selEntry.key;
        const shortLbl = activeGroup.isGenGroup
          ? (m.genSubType === "take"
            ? `${m.takeSuffix || "1#"}${m.isSelectedTake ? " ✓" : ""}`
            : m.genSubType === "start_frame"
              ? "首帧"
              : m.genSubType === "previz"
                ? "3D白模"
                : m.genSubType === "dialogue"
                  ? "对白"
                  : m.asset.name)
          : (m.scope === "global" ? `${m.asset.name}·全` : `${m.asset.name}·第${m.chapterIndex}章`);
        const cb = el("button", "dr-stack-chip" + (isCur ? " on" : "") + (m.isSelectedTake ? " is-adopted" : ""), shortLbl);
        cb.type = "button";
        cb.title = m.asset.name + (m.isSelectedTake ? "（当前已采用）" : "");
        cb.onclick = () => {
          if (isCur) return;
          if (typeof ctx.onSelectEntry === "function") {
            ctx.onSelectEntry(m, activeGroup);
            return;
          }
          state.selectedGlobalAssetKey = m.key;
          state.selectedGlobalAssetId = m.asset.id;
          rerender();
        };
        if (m.scope === "generated" && m.asset.mediaPath) {
          cb.addEventListener("contextmenu", (ev) => {
            openContextMenu(ev, [
              { header: m.asset.name },
              { label: "预览", onClick: () => peekMediaFile(m.asset.mediaPath, project, notify, { name: m.asset.name, promptInfo: resolveAssetPromptInfo(m.asset) }) },
              (m.takeId && m.shotId && !m.isSelectedTake) ? {
                label: "设为该片段采用 Take",
                onClick: () => {
                  const chHit = (project.chapters || []).find((c) => c.id === m.chapterId);
                  const shHit = chHit && (chHit.shots || []).find((s) => s.id === m.shotId);
                  if (!shHit) return;
                  shHit.selectedTakeId = m.takeId;
                  (shHit.takes || []).forEach((t) => { if (t) t.status = t.id === m.takeId ? "selected" : "candidate"; });
                  saveProject();
                  rerender();
                  notify(`已采用 ${shHit.code} · Take ${m.takeSuffix || "1#"}`, "ok");
                },
              } : null,
              { label: "在资源管理器中显示", onClick: () => revealFileInExplorer(m.asset.mediaPath, notify) },
            ], { anchorEl: cb });
          });
        }
        chips.appendChild(cb);
      });
      sBar.append(sHd, chips);
      iSc.appendChild(sBar);
    }
    const ast = selEntry ? selEntry.asset : null;
    const ownerCh = selEntry && selEntry.chapterId ? (project.chapters || []).find((c) => c.id === selEntry.chapterId) : null;
    const isChapterAsset = !!(selEntry && selEntry.scope === "chapter" && ownerCh);
    const isGenerated = !!(selEntry && selEntry.scope === "generated");
    if (!ast) {
      iSc.appendChild(el("div", "dr-mu", "选择左侧素材或产物以查看详情。"));
      return;
    }
    if (isGenerated) {
      const usage = C().formatAssetUsageLine(selEntry.refCodes, 6);
      const genDom = selEntry.mediaDomain || C().mediaDomainOfAsset(ast);
      iSc.append(
        el("div", "dr-row", "").appendChild(el("span", "dr-chip run", `生成产物 · 第${selEntry.chapterIndex}章`)).parentNode,
        el("div", "dr-lbl", ast.name),
        el("div", "dr-mu", ast.description || "片段生成结果或 3D 白模产物"),
        el("div", "dr-mu dr-mono", usage.title),
      );
      if (ast.mediaPath) {
        if (genDom === "audio") {
          const aud = document.createElement("audio");
          aud.controls = true; aud.className = "dr-audio-player"; aud.style.marginTop = "10px";
          aud.src = mediaUrlOf(ast.mediaPath);
          iSc.appendChild(aud);
        } else if (genDom === "video") {
          const versions = C().collectVideoVersionsForEntry
            ? C().collectVideoVersionsForEntry(project, selEntry)
            : [{ path: ast.mediaPath, label: "原版", isHd: false, isOriginal: true }];
          let curPath = (versions[0] && versions[0].path) || ast.mediaPath;
          const vCard = el("div", "dr-audio-player-card");
          vCard.style.marginTop = "10px";
          const vid = document.createElement("video");
          vid.controls = true;
          vid.preload = "metadata";
          vid.playsInline = true;
          vid.poster = thumbUrlOf(curPath, 480);
          vid.style.cssText = "width:100%;max-height:220px;border-radius:6px;background:#000;";
          vid.src = mediaUrlOf(curPath);
          const fNameEl = el("div", "dr-mu dr-mono dr-ellip", curPath.split(/[\\/]/).pop());
          fNameEl.style.marginTop = "4px";
          vCard.append(vid, fNameEl);
          attachInlineVideoVersionSwitcher({
            vCard,
            vid,
            fileNameEl: fNameEl,
            versions,
            initialPath: curPath,
            extraActionsForVer: (ver) => {
              if (!ver || !ver.takeId || !selEntry.shotId) return null;
              const chHit = (project.chapters || []).find((c) => c.id === selEntry.chapterId);
              const shHit = chHit && (chHit.shots || []).find((s) => s.id === selEntry.shotId);
              if (!shHit || shHit.selectedTakeId === ver.takeId) return null;
              const adoptB = el("button", "dr-btn xs", "设为采用 Take");
              adoptB.type = "button";
              adoptB.onclick = () => {
                shHit.selectedTakeId = ver.takeId;
                (shHit.takes || []).forEach((t) => { if (t) t.status = t.id === ver.takeId ? "selected" : "candidate"; });
                saveProject();
                rerender();
                notify(`已采用 ${shHit.code} · ${ver.label || "所选版本"}`, "ok");
              };
              return adoptB;
            },
            onActiveChange: (ver) => { curPath = ver.path; },
          });
          iSc.appendChild(vCard);
          const actRow = el("div", "dr-row");
          actRow.style.cssText = "gap:6px;margin-top:8px;";
          const openB = el("button", "dr-btn sm pri", "大图预览");
          openB.type = "button";
          openB.dataset.drPeekTrigger = "1";
          openB.onclick = () => peekMediaFile(curPath, project, notify, versions.length > 1 ? { versions } : undefined);
          const dirB = el("button", "dr-btn sm", "📂 打开位置");
          dirB.type = "button";
          dirB.title = "在资源管理器中显示当前所选版本视频";
          dirB.onclick = () => revealFileInExplorer(curPath, notify);
          actRow.append(openB, dirB);
          iSc.appendChild(actRow);
        } else {
          const pv = el("div", "dr-asset-cover");
          pv.dataset.drPeekTrigger = "1";
          pv.style.marginTop = "10px";
          pv.style.height = "190px";
          pv.style.cursor = "pointer";
          attachImageHoverName(pv, ast.name || imageBaseNameOf(ast.mediaPath));
          pv.appendChild(createThumbImg(ast.mediaPath, { edge: 480, container: pv, fallbackText: ast.kind }));
          pv.onclick = () => peekMediaFile(ast.mediaPath, project, notify, { name: ast.name, promptInfo: resolveAssetPromptInfo(ast) });
          iSc.appendChild(pv);
        }
        if (genDom !== "video") {
          const openB = el("button", "dr-btn sm pri", genDom === "audio" ? "波形预览" : "大图预览");
          openB.type = "button";
          openB.dataset.drPeekTrigger = "1";
          openB.style.marginTop = "8px";
          openB.onclick = () => peekMediaFile(ast.mediaPath, project, notify, { name: ast.name, promptInfo: genDom === "audio" ? null : resolveAssetPromptInfo(ast) });
          iSc.appendChild(openB);
        }
      }
      return;
    }

    const astDomain = C().mediaDomainOfAsset(ast);
    if (!Array.isArray(ast.spec)) {
      ast.spec = C().createDefaultSpecForAsset(ast.kind, null, ast.appearancePrompt || ast.description, ast.kind === "audio" ? C().audioRoleOfAsset(ast) : "");
    } else if (typeof C().pruneEmptyStandardSpecs === "function") {
      ast.spec = C().pruneEmptyStandardSpecs(ast.spec);
    }
    if (!Array.isArray(ast.promptTargets)) ast.promptTargets = [];

    const scopeRow = el("div", "dr-row dr-between");
    scopeRow.style.marginBottom = "8px";
    const sChips = el("div", "dr-row");
    sChips.appendChild(el("span", isChapterAsset ? "dr-chip run" : "dr-chip ok", isChapterAsset ? `第${selEntry.chapterIndex}章 · ${selEntry.chapterTitle}` : "全局通用"));
    if (selEntry.isPlaceholder) sChips.appendChild(el("span", "dr-chip wa", astDomain === "audio" ? "待生成/导入" : astDomain === "video" ? "占位待补视频" : "占位待补图"));
    if (ast.libraryRef && ast.libraryRef.rel) {
      const lc = el("span", "dr-chip", "已同步库");
      lc.title = ast.libraryRef.rel;
      sChips.appendChild(lc);
    }
    scopeRow.appendChild(sChips);
    if (isChapterAsset) {
      const promoteB = el("button", "dr-btn xs cyan", "提升为全局");
      promoteB.onclick = () => {
        ownerCh.assets = (ownerCh.assets || []).filter((x) => x.id !== ast.id);
        project.global.assets.push(ast);
        (project.chapters || []).forEach((c) => {
          if (!c.activatedGlobalAssetIds.includes(ast.id)) c.activatedGlobalAssetIds.push(ast.id);
        });
        state.selectedGlobalAssetKey = "global:" + ast.id;
        saveProject();
        rerender();
        notify("已提升为全局素材", "ok");
      };
      scopeRow.appendChild(promoteB);
    }
    iSc.appendChild(scopeRow);

    const kv = el("div", "dr-kv");
    kv.style.marginBottom = "10px";
    kv.appendChild(el("span", "dr-mu", "名称"));
    const nm = el("input", "dr-input sm"); nm.value = ast.name || "";
    nm.onchange = () => { ast.name = nm.value.trim() || ast.name; if (!ast.handle) ast.handle = ast.name; saveProject(); rerender(); };
    kv.appendChild(nm);

    kv.appendChild(el("span", "dr-mu", "@引用名"));
    const hd = el("input", "dr-input sm dr-mono"); hd.value = ast.handle || ast.name || "";
    hd.onchange = () => { ast.handle = hd.value.replace(/^@+/, "").trim() || ast.name; saveProject(); rerender(); };
    kv.appendChild(hd);

    kv.appendChild(el("span", "dr-mu", "类型"));
    const kd = el("select", "dr-select sm");
    C().ASSET_KINDS.forEach((k) => { const o = el("option", "", k.label); o.value = k.id; if (ast.kind === k.id) o.selected = true; kd.appendChild(o); });
    kd.onchange = () => {
      ast.kind = kd.value;
      if (ast.kind === "audio" && !ast.audioProfile) ast.audioProfile = C().createDefaultAudioProfile({ role: "voice" }, ast.voiceBinding);
      state.globalMode = globalModeForAsset(ast);
      state.globalAssetDomain = C().mediaDomainOfAsset(ast);
      saveProject();
      rerender();
    };
    kv.appendChild(kd);

    const usage = C().formatAssetUsageLine(selEntry.refCodes, 8);
    kv.appendChild(el("span", "dr-mu", "引用片段"));
    const uVal = el("span", "dr-mu dr-mono dr-ellip", usage.text);
    uVal.title = usage.title;
    kv.appendChild(uVal);
    iSc.appendChild(kv);

    if (astDomain === "audio") {
      renderAudioAssetInspector({ ast, selEntry, ownerCh, isChapterAsset, ctx, iSc });
    } else if (astDomain === "video") {
      renderVideoAssetInspector({ ast, selEntry, ownerCh, isChapterAsset, ctx, iSc });
    } else {
      const rgCard = renderAssetRefGallery({
        asset: ast,
        project,
        saveProject,
        rerender,
        notify,
        openModal: ctx.openModal,
        closeModal: ctx.closeModal,
      });
      iSc.appendChild(rgCard);
      iSc.__syncRefGallerySel = (refId) => {
        if (rgCard && typeof rgCard.__syncRefGallerySel === "function") rgCard.__syncRefGallerySel(refId);
      };

      const l1 = el("div", "dr-layer-card");
      const l1Hd = el("div", "dr-layer-hd");
      const l1Lt = el("div", "dr-row-nw");
      l1Lt.style.gap = "6px";
      l1Lt.append(el("span", "dr-layer-badge", "基础设定"), el("span", "dr-mu", "可自由增删键值"));
      l1Hd.appendChild(l1Lt);
      const hasFilledSpec = ast.spec.some((x) => x && String(x.value || "").trim() !== "");
      const hasEmptySpec = ast.spec.some((x) => x && String(x.value || "").trim() === "");
      if (hasFilledSpec && hasEmptySpec) {
        const pruneB = el("button", "dr-btn xs", "清理空项");
        pruneB.type = "button";
        pruneB.title = "删除所有未填写内容的空白字段，保留已填写内容";
        pruneB.onclick = () => {
          ast.spec = ast.spec.filter((x) => x && String(x.value || "").trim() !== "");
          saveProject();
          rerender();
        };
        l1Hd.appendChild(pruneB);
      }
      l1.appendChild(l1Hd);
      l1.appendChild(renderSpecForm({
        spec: ast.spec,
        addPlaceholder: "字段值（如：银色短发 / 左肩徽章）",
        onChange: (nextSpec, flush, needRender) => {
          ast.spec = nextSpec;
          const plain = C().specToPlainText(nextSpec);
          if (plain) { ast.appearancePrompt = plain; ast.description = plain; }
          saveProject(!flush);
          if (needRender) rerender();
        },
      }));
      iSc.appendChild(l1);

      if (ast.kind === "character" && window.MTDirectorAudio && typeof window.MTDirectorAudio.renderCharacterVoiceDesignPanel === "function") {
        const vCard = el("div", "dr-layer-card");
        const vHd = el("div", "dr-layer-hd");
        const vLt = el("div", "dr-row-nw");
        vLt.style.gap = "6px";
        vLt.append(el("span", "dr-layer-badge", "角色声线与音色设计"), el("span", "dr-mu", "批量抽卡定标准参考 → 衍生多种情绪"));
        vHd.appendChild(vLt);
        vCard.appendChild(vHd);
        window.MTDirectorAudio.renderCharacterVoiceDesignPanel(vCard, ast, ctx, {
          scope: isChapterAsset ? "chapter" : "global",
          chapter: ownerCh || null,
          defaultOpenDesign: true,
        });
        iSc.appendChild(vCard);
      }
    }

    const actRow = el("div", "dr-row");
    actRow.style.marginTop = "6px";
    if (astDomain === "video") {
      const impV = el("button", "dr-btn sm", "导入本地视频");
      impV.onclick = async () => {
        const pick = await api().directorPickFile({
          title: "导入视频文件",
          filters: [{ name: "Video", extensions: ["mp4", "mov", "webm", "mkv", "avi", "m4v"] }],
        });
        if (!pick || pick.canceled || !pick.path) return;
        const imp = await api().directorImportMedia({
          projectId: project.id,
          srcPath: pick.path,
          category: isChapterAsset ? "chapter_assets" : "global_assets",
          assetKind: ast.kind || astDomain,
          assetName: ast.handle || ast.name || "",
          chapterIndex: isChapterAsset && ownerCh ? (Number(ownerCh.index) || 1) : 0,
          isChapter: isChapterAsset,
        });
        if (!imp.ok) { notify(imp.error, "err"); return; }
        ast.mediaPath = imp.path;
        ast.placeholder = false;
        if (!Array.isArray(ast.refGallery)) ast.refGallery = [];
        ast.refGallery.forEach((g) => { g.isPrimary = false; });
        ast.refGallery.unshift({
          id: C().uid("rg"),
          label: "主视频",
          role: "ref_clip",
          path: imp.path,
          isPrimary: true,
        });
        C().syncAssetRefFields(ast);
        saveProject();
        notify("视频文件已导入", "ok");
        rerender();
      };
      actRow.appendChild(impV);
    }
    if (astDomain === "image") {
      const aiGen = el("button", "dr-btn cyan sm", "图像生成");
      aiGen.onclick = () => {
        const astKey = ast.id || ast.handle || ast.name || "";
        const selRefId = selectedRefByAsset.get(astKey) || "";
        const selRef = (Array.isArray(ast.refGallery) ? ast.refGallery : []).find((x) => x.id === selRefId)
          || (Array.isArray(ast.refGallery) ? ast.refGallery : []).find((x) => x.isPrimary)
          || null;
        openAssetImageGenModal({ ast, selRef, ctx });
      };
      actRow.appendChild(aiGen);
    }
    const delB = el("button", "dr-btn sm bad", "删除");
    delB.onclick = () => {
      if (isChapterAsset && ownerCh) {
        ownerCh.assets = (ownerCh.assets || []).filter((x) => x.id !== ast.id);
      } else {
        project.global.assets = project.global.assets.filter((x) => x.id !== ast.id);
      }
      for (const ch of project.chapters || []) {
        ch.activatedGlobalAssetIds = (ch.activatedGlobalAssetIds || []).filter((x) => x !== ast.id);
        for (const sh of ch.shots || []) sh.refs = (sh.refs || []).filter((r) => r.assetId !== ast.id);
      }
      state.selectedGlobalAssetKey = "";
      state.selectedGlobalAssetId = "";
      saveProject();
      rerender();
    };
    actRow.appendChild(delB);
    iSc.appendChild(actRow);
    if (astDomain === "image") {
      const candStrip = renderAssetImageCandidateStrip({ ast, project, saveProject, rerender, notify });
      if (candStrip) iSc.appendChild(candStrip);
    }
  }

  const LIB_DETAIL_W_KEY = "mtnode.director.libDetailW";
  const LIB_DETAIL_DEFAULT_W = 440;

  function readLibDetailWidth() {
    try {
      const n = Number(localStorage.getItem(LIB_DETAIL_W_KEY));
      if (Number.isFinite(n) && n >= 300 && n <= 960) return Math.round(n);
    } catch (_) {}
    return LIB_DETAIL_DEFAULT_W;
  }

  function saveLibDetailWidth(w) {
    try { localStorage.setItem(LIB_DETAIL_W_KEY, String(Math.round(w))); } catch (_) {}
  }

  function attachLibraryDetailSplit(wrap, leftEl, inspEl) {
    const curW = readLibDetailWidth();
    wrap.style.cssText = `display:grid;grid-template-columns:minmax(240px,1fr) 5px ${curW}px;height:100%;min-height:0;overflow:hidden;`;
    const split = el("div", "dr-nle-vsplit");
    split.title = "左右拖动调整详情栏宽度（双击恢复默认）";
    split.addEventListener("dblclick", () => {
      wrap.style.gridTemplateColumns = `minmax(240px,1fr) 5px ${LIB_DETAIL_DEFAULT_W}px`;
      saveLibDetailWidth(LIB_DETAIL_DEFAULT_W);
    });
    split.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0) return;
      ev.preventDefault();
      split.classList.add("is-dragging");
      const startX = ev.clientX;
      const startW = Math.round(inspEl.getBoundingClientRect().width || readLibDetailWidth());
      const wrapW = Math.round(wrap.getBoundingClientRect().width || 1200);
      const maxW = Math.min(920, Math.max(360, wrapW - 240));
      let nextW = startW;
      const onMove = (e2) => {
        nextW = Math.round(Math.max(300, Math.min(maxW, startW - (e2.clientX - startX))));
        wrap.style.gridTemplateColumns = `minmax(240px,1fr) 5px ${nextW}px`;
      };
      const onUp = () => {
        split.classList.remove("is-dragging");
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        saveLibDetailWidth(nextW);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    });
    wrap.append(leftEl, split, inspEl);
  }

  function renderEntityLibraryMain(container, ctx, entityKind) {
    const { state, project, saveProject, rerender, notify } = ctx;
    const meta = ENTITY_LIB_META[entityKind] || ENTITY_LIB_META.character;
    const validScopes = new Set(["all", "global", ...(project.chapters || []).map((c) => c.id)]);
    let scopeFilter = state.globalAssetScope || "all";
    if (!validScopes.has(scopeFilter)) {
      scopeFilter = "all";
      state.globalAssetScope = "all";
    }
    const onlyPh = !!state.globalAssetPlaceholderOnly;
    const q = String(state.entityLibQuery || "").trim().toLowerCase();

    const allEntries = C().collectAllWorkAssets(project, { includeGenerated: false });
    const filtered = allEntries
      .filter((e) => e && e.asset && e.asset.kind === entityKind)
      .filter((e) => {
        if (scopeFilter === "all") return true;
        if (scopeFilter === "global") return e.scope === "global";
        return e.chapterId === scopeFilter && e.scope === "chapter";
      })
      .filter((e) => !onlyPh || e.isPlaceholder)
      .filter((e) => {
        if (!q) return true;
        const a = e.asset;
        const specTxt = C().specToPlainText(a.spec || "");
        const hay = `${a.name || ""} ${a.handle || ""} ${a.appearancePrompt || ""} ${a.description || ""} ${specTxt}`.toLowerCase();
        return hay.includes(q);
      });
    const groups = C().groupAssetLibraryEntries(filtered);

    const wrap = el("div");
    wrap.style.cssText = `display:grid;grid-template-columns:minmax(240px,1fr) 5px ${readLibDetailWidth()}px;height:100%;min-height:0;overflow:hidden;`;
    container.appendChild(wrap);

    const left = el("div", "dr-pn bg");
    const bar = el("div", "dr-domain-bar dr-bdb");
    const sSel = el("select", "dr-select sm");
    [["all", "全部来源"], ["global", "全局通用"], ...(project.chapters || []).map((c) => [c.id, `第${c.index}章 · ${c.title}`])].forEach(([id, lbl]) => {
      const o = el("option", "", lbl); o.value = id; if (scopeFilter === id) o.selected = true; sSel.appendChild(o);
    });
    sSel.onchange = () => { state.globalAssetScope = sSel.value; rerender(); };

    const qInp = el("input", "dr-input sm");
    qInp.placeholder = `搜索${meta.singular}名称 / @引用 / 设定…`;
    qInp.style.cssText = "min-width:160px;max-width:260px;";
    qInp.value = state.entityLibQuery || "";
    qInp.oninput = () => {
      state.entityLibQuery = qInp.value;
      rerender();
    };

    const phLbl = el("label", "dr-row-nw");
    const phCb = document.createElement("input"); phCb.type = "checkbox"; phCb.checked = onlyPh;
    phCb.onchange = () => { state.globalAssetPlaceholderOnly = phCb.checked; rerender(); };
    phLbl.append(phCb, el("span", "dr-mu", "仅占位"));

    const addB = el("button", "dr-btn pri sm", meta.addLabel);
    addB.type = "button";
    addB.onclick = () => {
      const ast = C().createDefaultAsset({ kind: entityKind, name: `新${meta.singular}` });
      const targetCh = (scopeFilter !== "all" && scopeFilter !== "global")
        ? (project.chapters || []).find((c) => c.id === scopeFilter)
        : null;
      if (targetCh) {
        targetCh.assets.push(ast);
        state.selectedGlobalAssetKey = targetCh.id + ":" + ast.id;
      } else {
        project.global.assets.push(ast);
        state.selectedGlobalAssetKey = "global:" + ast.id;
      }
      state.selectedGlobalAssetId = ast.id;
      saveProject();
      rerender();
    };

    const impLibB = el("button", "dr-btn sm", "从素材库引入");
    impLibB.type = "button";
    impLibB.onclick = () => openImportFromAssetLibModal(ctx);
    bar.append(sSel, qInp, phLbl, el("div", "dr-spacer", ""), addB, impLibB);
    if (entityKind === "character") {
      const voiceBatchRunning = hasActiveVoiceGenJob(project && project.id);
      const batchBreezeB = el("button", "dr-btn sm cyan" + (voiceBatchRunning ? " is-generating" : ""), voiceBatchRunning ? "🎙 批量配音中…" : "🎙 一键 Breeze 2 配音");
      batchBreezeB.id = "btnCharBatchBreeze";
      batchBreezeB.type = "button";
      batchBreezeB.title = "一键批量为角色配置并生成 Breeze 2 标准参考音色（支持仅未生成、批量提示词与情绪衍生）";
      batchBreezeB.onclick = () => openCharacterBatchBreezeModal(ctx, allEntries);
      bar.appendChild(batchBreezeB);
    }
    left.appendChild(bar);

    const insp = el("div", "dr-pn");
    const iPh = el("div", "dr-ph");
    iPh.appendChild(el("span", "dr-pt", meta.detailTitle));
    insp.appendChild(iPh);
    const iSc = el("div", "dr-scroll");
    iSc.dataset.drScroll = `entity-detail-${entityKind}`;
    const cardRefs = [];
    let scopedCtx = ctx;
    const selectAssetInPlace = (targetEnt, targetGrp, opts) => {
      if (!targetEnt || !targetEnt.asset) return;
      const nextGrp = targetGrp || groups.find((g) => g.members.some((m) => m.key === targetEnt.key)) || null;
      const prevKey = state.selectedGlobalAssetKey || "";
      if (targetEnt.key === prevKey) {
        if (opts && opts.syncGalleryRefId && typeof iSc.__syncRefGallerySel === "function") {
          iSc.__syncRefGallerySel(opts.syncGalleryRefId);
        }
        return;
      }
      state.selectedGlobalAssetKey = targetEnt.key;
      state.selectedGlobalAssetId = targetEnt.asset.id;
      for (const ref of cardRefs) {
        const matched = ref.grp === nextGrp || ref.grp.members.some((m) => m.key === targetEnt.key);
        ref.slot.classList.toggle("on", matched);
        ref.card.classList.toggle("on", matched);
      }
      iSc.innerHTML = "";
      iSc.scrollTop = 0;
      iSc.__syncRefGallerySel = null;
      renderAssetInspectorBody(iSc, scopedCtx, nextGrp, targetEnt);
    };
    scopedCtx = Object.assign({}, ctx, {
      onSelectEntry: (ent, grp, opts) => selectAssetInPlace(ent, grp, opts),
    });

    const sc = el("div", "dr-scroll");
    sc.dataset.drScroll = `entity-lib-${entityKind}`;
    bindDropZone(sc, {
      allowedKinds: ["image"],
      notify,
      onDropFiles: async (accepted, rejected) => {
        if (!api().directorImportMedia) { notify("导入接口未就绪", "err"); return; }
        const targetCh = (scopeFilter !== "all" && scopeFilter !== "global")
          ? (project.chapters || []).find((c) => c.id === scopeFilter)
          : null;
        let added = 0;
        let lastAst = null;
        let lastKey = "";
        for (const f of accepted) {
          const stem = f.name.replace(/\.[^.]+$/, "") || `新${meta.singular}`;
          const imp = await api().directorImportMedia({
            projectId: project.id,
            srcPath: f.path,
            category: targetCh ? "chapter_assets" : "global_assets",
            assetKind: entityKind,
            assetName: stem,
            chapterIndex: targetCh ? (Number(targetCh.index) || 1) : 0,
            isChapter: !!targetCh,
          });
          if (!imp || !imp.ok || !imp.path) continue;
          const ast = C().createDefaultAsset({
            kind: entityKind,
            name: stem,
            mediaPath: imp.path,
            placeholder: false,
            refGallery: [{
              id: C().uid("rg"),
              label: stem,
              role: "ref",
              path: imp.path,
              isPrimary: true,
            }],
          });
          C().syncAssetRefFields(ast);
          if (targetCh) {
            targetCh.assets.push(ast);
            lastKey = targetCh.id + ":" + ast.id;
          } else {
            project.global.assets.push(ast);
            lastKey = "global:" + ast.id;
          }
          lastAst = ast;
          added++;
        }
        if (!added) { notify("图片导入失败", "err"); return; }
        if (lastAst) {
          state.selectedGlobalAssetKey = lastKey;
          state.selectedGlobalAssetId = lastAst.id;
        }
        saveProject();
        rerender();
        notify(`已拖入并创建 ${added} 个${meta.singular}资产${rejected.length ? `（已忽略 ${rejected.length} 个不支持的文件）` : ""}`, rejected.length ? "warn" : "ok");
      },
    });
    if (!groups.length) {
      sc.appendChild(el("div", "dr-mu", meta.emptyTip));
    } else {
      const grid = el("div", "dr-entity-grid");
      groups.forEach((grp) => {
        const selMember = grp.members.find((m) => (state.selectedGlobalAssetKey && state.selectedGlobalAssetKey === m.key)
          || (!state.selectedGlobalAssetKey && state.selectedGlobalAssetId === m.asset.id)) || null;
        const isSel = !!selMember;
        const ent = selMember || grp.primary;
        const a = ent.asset;
        const tp = C().assetThumbPathOf(a);

        const slotCls = "dr-asset-slot"
          + (grp.stackDepth === 2 ? " is-stack-2" : grp.stackDepth === 1 ? " is-stack-1" : "")
          + (isSel ? " on" : "");
        const slot = el("div", slotCls);
        const refiningNow = hasActiveImageRefineJob(project && project.id, a.id, tp);
        const voicingNow = entityKind === "character" && hasActiveVoiceGenJob(project && project.id, a.id);
        const card = el(
          "div",
          "dr-entity-card" + (isSel ? " on" : "") + (refiningNow || voicingNow ? " is-generating" : "") + (voicingNow ? " is-voice-generating" : ""),
        );
        if (tp) bindFileDrag(card, tp, { workId: project && project.id, source: "entity-card" });
        card.dataset.drRefineAssetId = a.id || "";
        if (entityKind === "character") card.dataset.drVoiceAssetId = a.id || "";
        cardRefs.push({ grp, ent, slot, card });

        // 1. Hero 图
        const hero = el("div", "dr-entity-hero");
        if (tp && /\.(png|jpe?g|webp|bmp|gif|avif|svg)$/i.test(tp)) {
          attachImageHoverName(hero, a.name || a.handle || imageBaseNameOf(tp));
          hero.appendChild(createThumbImg(tp, { edge: 480, container: hero, fallbackText: meta.singular }));
          hero.dataset.drPeekTrigger = "1";
          hero.style.cursor = "pointer";
          hero.title = `${a.name || meta.singular} · 点击居中放大预览`;
          hero.onclick = (ev) => {
            ev.stopPropagation();
            selectAssetInPlace(ent, grp);
            const heroItems = groups
              .map((g2) => {
                const e2 = g2.primary;
                const a2 = e2 && e2.asset;
                const p2 = a2 ? C().assetThumbPathOf(a2) : "";
                if (!p2 || !MPV_IMG_RE.test(p2)) return null;
                return {
                  id: a2.id,
                  assetId: a2.id,
                  path: p2,
                  name: a2.name || a2.handle || imageBaseNameOf(p2),
                  mediaType: "image",
                  promptInfo: () => resolveAssetPromptInfo(a2),
                  deleteLabel: "移除图片",
                  onDelete: async () => {
                    const ok = await removeRefImageFromAsset(a2, { path: p2 }, ctx);
                    if (ok) notify("已移除图片", "ok");
                    return ok;
                  },
                };
              })
              .filter(Boolean);
            const hIdx = Math.max(0, heroItems.findIndex((x) => x.path === tp));
            openDirectorPreview({ items: heroItems.length ? heroItems : undefined, index: hIdx, path: tp, name: a.name, project, notify, promptInfo: resolveAssetPromptInfo(a) });
          };
        } else if (ent.isPlaceholder) {
          const ph = el("div", "dr-asset-placeholder");
          ph.append(el("span", "", meta.singular), el("span", "dr-chip wa", "占位待补图"));
          hero.appendChild(ph);
        } else {
          hero.appendChild(el("span", "dr-mu", `暂无${meta.singular}图`));
        }
        const scopeTxt = ent.scope === "global" ? "全局" : `第${ent.chapterIndex}章`;
        hero.appendChild(el("span", "dr-asset-scope-badge", scopeTxt));
        const trBadges = el("div", "dr-entity-tr-badges");
        if (grp.stackCount > 1) trBadges.appendChild(el("span", "dr-stack-count is-inline", `⧉ ${grp.stackCount}`));
        trBadges.appendChild(el("span", "dr-entity-ver-badge", `v${a.rev || 1}`));
        hero.appendChild(trBadges);
        card.appendChild(hero);

        // 2. 多参考图缩略带
        const refSlots = [];
        const seenRef = new Set();
        const pushRefPath = (p, matched) => {
          const s = String(p || "").trim();
          if (s && !seenRef.has(s) && /\.(png|jpe?g|webp|bmp|gif|avif|svg)$/i.test(s)) {
            seenRef.add(s);
            refSlots.push({ path: s, ref: matched || null, isPh: false });
          }
        };
        let phCount = 0;
        if (Array.isArray(a.refGallery)) {
          a.refGallery.forEach((g) => {
            if (!g) return;
            if (g.path) pushRefPath(g.path, g);
            else if (g.placeholder === true || g.label || g.prompt) {
              phCount++;
              refSlots.push({ path: "", ref: g, isPh: true });
            }
          });
        }
        if (Array.isArray(a.refImages)) a.refImages.forEach((p) => pushRefPath(p, null));
        const realRefCount = refSlots.filter((x) => !x.isPh).length;
        if (refSlots.length > 1 || phCount > 0) {
          const thumbs = el("div", "dr-entity-thumbs");
          refSlots.slice(0, 4).forEach((slotItem) => {
            const matchedRef = slotItem.ref;
            if (slotItem.isPh) {
              const phLbl = (matchedRef && matchedRef.label) || "待补图";
              const th = el("div", "dr-entity-thumb is-empty");
              attachImageHoverName(th, `${phLbl}（待补图）`);
              th.title = `${phLbl} · 占位子图（点击到右侧填写提示词或补图）`;
              th.textContent = "空";
              th.onclick = (ev) => {
                ev.stopPropagation();
                if (matchedRef && a.id) selectedRefByAsset.set(a.id, matchedRef.id);
                selectAssetInPlace(ent, grp, { syncGalleryRefId: matchedRef && matchedRef.id });
              };
              thumbs.appendChild(th);
              return;
            }
            const rp = slotItem.path;
            const refLabel = (matchedRef && matchedRef.label) || imageBaseNameOf(rp).replace(/\.[^.]+$/, "") || a.name || "参考图";
            const th = el("div", "dr-entity-thumb");
            th.dataset.drPeekTrigger = "1";
            attachImageHoverName(th, refLabel);
            th.title = `${refLabel} · 点击预览与查看提示词`;
            th.appendChild(createThumbImg(rp, { edge: 160, container: th, fallbackText: "" }));
            th.onclick = (ev) => {
              ev.stopPropagation();
              if (matchedRef && a.id) selectedRefByAsset.set(a.id, matchedRef.id);
              selectAssetInPlace(ent, grp, { syncGalleryRefId: matchedRef && matchedRef.id });
              const realGallery = refSlots.filter((x) => !x.isPh && x.path);
              const rIdx = Math.max(0, realGallery.findIndex((x) => x.path === rp));
              openDirectorPreview({
                project,
                notify,
                index: rIdx,
                items: realGallery.map((x) => {
                  const mr = x.ref;
                  const lbl = (mr && mr.label) || imageBaseNameOf(x.path).replace(/\.[^.]+$/, "") || a.name || "参考图";
                  return {
                    id: (mr && mr.id) || x.path,
                    assetId: a.id,
                    path: x.path,
                    name: `${a.name || ""} · ${lbl}`.replace(/^ · /, ""),
                    mediaType: "image",
                    isPrimary: !!(mr && mr.isPrimary),
                    primaryLabel: "设为主图",
                    promptInfo: () => resolveAssetPromptInfo(a, mr),
                    onSetPrimary: mr ? () => {
                      const live = findLiveAssetById(a.id, a);
                      (live.refGallery || []).forEach((g) => { g.isPrimary = g.id === mr.id; });
                      C().syncAssetRefFields(live);
                      saveProject();
                      rerender();
                      return true;
                    } : null,
                    onDelete: async () => {
                      const ok = await removeRefImageFromAsset(a, { refId: mr && mr.id, path: x.path }, ctx);
                      if (ok) notify("已移除参考图", "ok");
                      return ok;
                    },
                    deleteLabel: "移除参考图",
                  };
                }),
              });
            };
            thumbs.appendChild(th);
          });
          if (refSlots.length > 4) thumbs.appendChild(el("div", "dr-entity-thumb-more", `+${refSlots.length - 4}`));
          card.appendChild(thumbs);
        }

        // 3. 标题 + @handle + 角色绑定音色
        const body = el("div", "dr-entity-body");
        let charVoiceState = null;
        if (entityKind === "character") {
          const ap = a.audioProfile || {};
          const vb = a.voiceBinding || {};
          const stdAudioPath = String(ap.refAudioPath || vb.refAudio || "").trim();
          const vProv = String(ap.provider || vb.engine || "").trim();
          const vLabel = String(ap.voicePresetId || vb.presetId || (vProv === "deepseek_tts" ? ap.deepseekVoice : "") || "").trim();
          const stdReady = !!(stdAudioPath || vLabel);
          const emoCnt = Array.isArray(ap.voiceEmotions) ? ap.voiceEmotions.length : 0;
          const refAudioSet = new Set();
          if (stdAudioPath) refAudioSet.add(normAssetPathKey(stdAudioPath));
          if (Array.isArray(ap.voiceDesignCandidates)) {
            ap.voiceDesignCandidates.forEach((c) => {
              const cp = c && String(c.path || "").trim();
              if (cp) refAudioSet.add(normAssetPathKey(cp));
            });
          }
          if (Array.isArray(ap.voiceEmotions)) {
            ap.voiceEmotions.forEach((em) => {
              const ep = em && String(em.audioPath || em.path || "").trim();
              if (ep) refAudioSet.add(normAssetPathKey(ep));
            });
          }
          const refAudioCount = refAudioSet.size;
          const testClipsCnt = Array.isArray(ap.voiceTestClips) ? ap.voiceTestClips.length : 0;
          charVoiceState = { stdAudioPath, vProv, vLabel, stdReady, emoCnt, refAudioCount, testClipsCnt };
        }
        const head = el("div", "dr-entity-head");
        const titleWrap = el("div", "dr-entity-title-wrap");
        if (charVoiceState) {
          titleWrap.appendChild(createVoiceAudioIconBtn(charVoiceState.stdAudioPath, charVoiceState.stdReady, notify));
        }
        titleWrap.appendChild(el("strong", "dr-entity-name dr-ellip", grp.members.length > 1 ? grp.displayTitle : (a.name || "未命名")));
        head.appendChild(titleWrap);
        const hChip = el("button", "dr-entity-handle dr-mono", `@${a.handle || a.name}`);
        hChip.type = "button";
        hChip.title = "点击复制 @引用名";
        hChip.onclick = (ev) => { ev.stopPropagation(); copyText(`@${a.handle || a.name}`, `已复制 @${a.handle || a.name}`, notify, hChip); };
        head.appendChild(hChip);
        body.appendChild(head);

        if (charVoiceState) {
          const { stdAudioPath, vProv, vLabel, stdReady, emoCnt, testClipsCnt } = charVoiceState;
          const activeVoiceJob = getActiveVoiceGenJob(project && project.id, a.id);
          const vBar = el("div", "dr-entity-voice-bar");
          vBar.dataset.drVoiceBarAssetId = a.id || "";
          if (voicingNow) {
            const engLbl = (activeVoiceJob && activeVoiceJob.engineLabel) || "Breeze TTS 2";
            const msgTxt = (activeVoiceJob && activeVoiceJob.stageMsg) || "配音中…";
            vBar.appendChild(el("div", "dr-entity-voice-chip is-running", `◉ ${engLbl} · ${msgTxt}`));
          } else {
            if (stdReady) {
              const parts = ["★ 标准声线"];
              if (vProv && vProv !== "auto") parts.push(vProv);
              if (vLabel && !stdAudioPath) parts.push(vLabel);
              if (emoCnt > 0) parts.push(`+${emoCnt} 情绪`);
              vBar.appendChild(el("div", "dr-entity-voice-chip is-ready", `🎙 ${parts.join(" · ")}`));
            } else {
              vBar.appendChild(el("div", "dr-entity-voice-chip is-empty", "无参考配音"));
            }
            const testBtn = el(
              "button",
              "dr-btn xs dr-entity-voice-test" + (stdReady ? " cyan" : ""),
              testClipsCnt ? `台词测试 (${testClipsCnt})` : "台词测试",
            );
            testBtn.type = "button";
            testBtn.disabled = !stdReady;
            testBtn.title = stdReady
              ? "打开台词测试弹窗（试听并持久保存测试音频，不计入参考音频数量）"
              : "请先设置标准参考音色后使用台词测试";
            testBtn.onclick = (ev) => {
              ev.stopPropagation();
              if (!stdReady) return;
              selectAssetInPlace(ent, grp);
              if (window.MTDirectorAudio && typeof window.MTDirectorAudio.openVoiceLineTestModal === "function") {
                window.MTDirectorAudio.openVoiceLineTestModal(a, ctx, {
                  scope: ent.scope === "chapter" ? "chapter" : "global",
                  chapter: ent.chapterId ? (project.chapters || []).find((c) => c && c.id === ent.chapterId) : null,
                });
              }
            };
            vBar.appendChild(testBtn);
          }
          body.appendChild(vBar);
        }

        // 4. 详细结构化设定键值
        const specsWrap = el("div", "dr-entity-specs");
        const specArr = Array.isArray(a.spec) ? a.spec : [];
        const byKey = new Map(specArr.filter((s) => s && String(s.value || "").trim()).map((s) => [s.key, s]));
        const shownKeys = new Set();
        const rows = [];
        meta.specOrder.forEach((k) => {
          const it = byKey.get(k);
          if (it) { rows.push([it.label || k, String(it.value).trim()]); shownKeys.add(k); }
        });
        specArr.forEach((it) => {
          if (rows.length >= 5) return;
          if (it && String(it.value || "").trim() && !shownKeys.has(it.key)) {
            rows.push([it.label || it.key, String(it.value).trim()]);
          }
        });
        if (rows.length) {
          rows.slice(0, 5).forEach(([k, v]) => {
            const rr = el("div", "dr-entity-spec-row");
            rr.append(el("span", "dr-entity-spec-k", k), el("span", "dr-entity-spec-v", v));
            specsWrap.appendChild(rr);
          });
        } else {
          const fallbackTxt = String(a.appearancePrompt || a.description || "").trim();
          specsWrap.appendChild(el("div", "dr-entity-spec-empty", fallbackTxt || "尚未填写详细设定，点击卡片在右侧编辑基础设定。"));
        }
        body.appendChild(specsWrap);

        // 5. 底部：提示词品牌 chips + 参考图数 + 单行引用片段
        const foot = el("div", "dr-entity-foot");
        const chips = el("div", "dr-entity-chips");
        (Array.isArray(a.promptTargets) ? a.promptTargets : []).slice(0, 3).forEach((t) => {
          if (t && t.prompt) chips.appendChild(el("span", "dr-chip", t.label || t.targetId));
        });
        if (realRefCount) {
          const imgChip = el("span", "dr-chip run", `🖼 ${realRefCount}`);
          imgChip.title = `参考图 ${realRefCount} 张`;
          chips.appendChild(imgChip);
        }
        if (entityKind === "character" && charVoiceState && charVoiceState.refAudioCount > 0) {
          const audChip = el("span", "dr-chip ok dr-entity-audio-cnt-chip", `🎙 ${charVoiceState.refAudioCount}`);
          audChip.title = `参考音频 ${charVoiceState.refAudioCount} 条`;
          chips.appendChild(audChip);
        }
        if (phCount) {
          const phChip = el("span", "dr-chip warn", `待补图 ${phCount}`);
          phChip.title = `待补占位图 ${phCount} 张`;
          chips.appendChild(phChip);
        }
        foot.appendChild(chips);
        const usage = C().formatAssetUsageLine(grp.refCodes.length ? grp.refCodes : ent.refCodes, 2);
        const refLine = el("div", "dr-asset-refs", usage.text);
        refLine.title = usage.title;
        foot.appendChild(refLine);
        body.appendChild(foot);

        card.appendChild(body);
        card.onclick = () => {
          selectAssetInPlace(ent, grp);
        };
        bindAssetContextMenu(card, ent, scopedCtx, { entDomain: "image", tp });
        slot.appendChild(card);
        grid.appendChild(slot);
      });
      sc.appendChild(grid);
    }
    left.appendChild(sc);

    const activeGroup = groups.find((g) => g.members.some((m) => state.selectedGlobalAssetKey && m.key === state.selectedGlobalAssetKey))
      || groups.find((g) => g.members.some((m) => state.selectedGlobalAssetId && m.asset.id === state.selectedGlobalAssetId))
      || groups[0]
      || null;
    const selEntry = activeGroup
      ? (activeGroup.members.find((m) => state.selectedGlobalAssetKey && m.key === state.selectedGlobalAssetKey)
        || activeGroup.members.find((m) => state.selectedGlobalAssetId && m.asset.id === state.selectedGlobalAssetId)
        || activeGroup.primary)
      : null;
    renderAssetInspectorBody(iSc, scopedCtx, activeGroup, selEntry);
    insp.appendChild(iSc);
    attachLibraryDetailSplit(wrap, left, insp);
  }

  function renderGlobalAssetsMain(container, ctx, fixedDomain) {
    const { state, project, saveProject, rerender, notify } = ctx;
    const domain = fixedDomain || state.globalAssetDomain || "audio"; // audio | video | image | all
    const validScopes = new Set(["all", "global", "generated", ...(project.chapters || []).map((c) => c.id)]);
    let scopeFilter = state.globalAssetScope || "all";
    if (!validScopes.has(scopeFilter)) {
      scopeFilter = "all";
      state.globalAssetScope = "all";
    }
    const kindFilter = state.globalAssetKind || "all";
    const audioRoleFilter = state.globalAudioRole || "all";
    const videoRoleFilter = state.globalVideoRole || "all";
    const onlyPh = !!state.globalAssetPlaceholderOnly;
    const allEntries = C().collectAllWorkAssets(project, { includeGenerated: true });
    const allGroups = C().groupAssetLibraryEntries(allEntries);
    const imgCount = allGroups.filter((g) => g.mediaDomain === "image").length;
    const audCount = allGroups.filter((g) => g.mediaDomain === "audio").length;
    const vidCount = allGroups.filter((g) => g.mediaDomain === "video").length;

    const domainEntries = allEntries.filter((e) => {
      const dm = e.mediaDomain || C().mediaDomainOfAsset(e.asset);
      return domain === "all" || dm === domain;
    });
    const list = domainEntries
      .filter((e) => {
        if (scopeFilter === "all") return true;
        if (scopeFilter === "global") return e.scope === "global";
        if (scopeFilter === "generated") return e.scope === "generated";
        return e.chapterId === scopeFilter && (e.scope === "chapter" || e.scope === "generated");
      })
      .filter((e) => {
        if (domain === "audio") {
          return audioRoleFilter === "all" || (e.audioRole || C().audioRoleOfAsset(e.asset)) === audioRoleFilter;
        }
        if (domain === "video") {
          return videoRoleFilter === "all" || (e.asset.videoRole || "ref_clip") === videoRoleFilter;
        }
        return kindFilter === "all" || e.asset.kind === kindFilter;
      })
      .filter((e) => !onlyPh || e.isPlaceholder);
    const groups = C().groupAssetLibraryEntries(list);

    const wrap = el("div");
    wrap.style.cssText = `display:grid;grid-template-columns:minmax(240px,1fr) 5px ${readLibDetailWidth()}px;height:100%;min-height:0;overflow:hidden;`;
    container.appendChild(wrap);

    const left = el("div", "dr-pn bg");
    // 顶部操作栏（固定音频/视频库时显示精简标题，保留跨作品素材库引入/同步按钮）
    const domBar = el("div", "dr-domain-bar dr-bdb");
    if (fixedDomain === "audio" || fixedDomain === "video") {
      const titleEl = el("span", "dr-pt", fixedDomain === "audio" ? `🎧 音频素材库 (${audCount})` : `🎬 视频素材库 (${vidCount})`);
      domBar.appendChild(titleEl);
    } else {
      const domSeg = el("div", "dr-seg");
      [
        ["image", `🖼 图像素材库 (${imgCount})`],
        ["audio", `🎧 音频素材库 (${audCount})`],
        ["video", `🎬 视频素材库 (${vidCount})`],
        ["all", `全部 (${allGroups.length})`],
      ].forEach(([id, lbl]) => {
        const b = el("button", domain === id ? "on" : "", lbl);
        b.type = "button";
        b.onclick = () => {
          stopCardAudio();
          state.globalAssetDomain = id;
          state.globalAssetKind = "all";
          rerender();
        };
        domSeg.appendChild(b);
      });
      domBar.appendChild(domSeg);
    }
    const impLibB = el("button", "dr-btn sm", "从素材库引入");
    impLibB.id = "btnDirectorImportLib";
    impLibB.type = "button";
    impLibB.title = "从 MTNode 跨作品素材库复制素材到本作品";
    impLibB.onclick = () => openImportFromAssetLibModal(ctx);
    domBar.append(el("div", "dr-spacer", ""), impLibB);
    left.appendChild(domBar);

    const lPh = el("div", "dr-ph");
    const sSel = el("select", "dr-select sm");
    const countScopeGroups = (pred) => C().groupAssetLibraryEntries(domainEntries.filter(pred)).length;
    const scopeOptions = [
      ["all", `全部来源 (${countScopeGroups(() => true)})`],
      ["global", `全局通用 (${countScopeGroups((e) => e.scope === "global")})`],
      ...(project.chapters || []).map((c) => [
        c.id,
        `第${c.index}章 · ${c.title} (${countScopeGroups((e) => e.chapterId === c.id && (e.scope === "chapter" || e.scope === "generated"))})`,
      ]),
      ["generated", `生成产物 / 预演 (${countScopeGroups((e) => e.scope === "generated")})`],
    ];
    scopeOptions.forEach(([id, lbl]) => {
      const o = el("option", "", lbl); o.value = id; if (scopeFilter === id) o.selected = true; sSel.appendChild(o);
    });
    sSel.onchange = () => { state.globalAssetScope = sSel.value; rerender(); };
    lPh.appendChild(sSel);

    const createAssetInScope = (over) => {
      const ast = C().createDefaultAsset(over);
      const targetCh = (scopeFilter !== "all" && scopeFilter !== "global" && scopeFilter !== "generated")
        ? (project.chapters || []).find((c) => c.id === scopeFilter)
        : null;
      if (targetCh) {
        targetCh.assets.push(ast);
        state.selectedGlobalAssetKey = targetCh.id + ":" + ast.id;
      } else {
        project.global.assets.push(ast);
        state.selectedGlobalAssetKey = "global:" + ast.id;
      }
      state.selectedGlobalAssetId = ast.id;
      saveProject();
      rerender();
    };

    if (domain === "audio") {
      const rSel = el("select", "dr-select sm");
      [["all", "全部定位"], ...C().AUDIO_ROLES.map((r) => [r.id, `${r.icon} ${r.label}`])].forEach(([id, lbl]) => {
        const o = el("option", "", lbl); o.value = id; if (audioRoleFilter === id) o.selected = true; rSel.appendChild(o);
      });
      rSel.onchange = () => { state.globalAudioRole = rSel.value; rerender(); };
      lPh.appendChild(rSel);
      const addVoice = el("button", "dr-btn sm pri", "+ 配音");
      addVoice.onclick = () => createAssetInScope({ kind: "audio", audioProfile: { role: "voice" }, name: "新配音音色" });
      const addBgm = el("button", "dr-btn sm pri", "+ 配乐");
      addBgm.onclick = () => createAssetInScope({ kind: "audio", audioProfile: { role: "bgm" }, name: "新背景音乐" });
      const addSfx = el("button", "dr-btn sm", "+ 音效");
      addSfx.onclick = () => createAssetInScope({ kind: "audio", audioProfile: { role: "sfx" }, name: "新音效" });
      lPh.append(addVoice, addBgm, addSfx);
    } else if (domain === "video") {
      const vSel = el("select", "dr-select sm");
      [["all", "全部视频定位"], ...(C().VIDEO_ROLES || []).map((r) => [r.id, r.label])].forEach(([id, lbl]) => {
        const o = el("option", "", lbl); o.value = id; if (videoRoleFilter === id) o.selected = true; vSel.appendChild(o);
      });
      vSel.onchange = () => { state.globalVideoRole = vSel.value; rerender(); };
      const addV = el("button", "dr-btn pri sm", "+ 新建视频素材");
      addV.onclick = () => createAssetInScope({ kind: "video", videoRole: videoRoleFilter !== "all" ? videoRoleFilter : "ref_clip", name: "新视频素材" });
      const bBatchUp = el("button", "dr-btn sm cyan", "✨ 批量超分");
      bBatchUp.id = "btnVideoLibBatchUpscale";
      bBatchUp.type = "button";
      bBatchUp.title = "对视频素材库中的视频批量执行超分（自动累计计数防误重复，并自动替换剪辑台对应片段）";
      bBatchUp.onclick = () => openVideoLibBatchPostModal(ctx, "upscale", list);
      const bBatchIp = el("button", "dr-btn sm cyan", "🎞 批量补帧");
      bBatchIp.id = "btnVideoLibBatchInterp";
      bBatchIp.type = "button";
      bBatchIp.title = "对视频素材库中的视频批量执行补帧（若尚未超分将提示先超分避免后续变慢，并自动替换剪辑台对应片段）";
      bBatchIp.onclick = () => openVideoLibBatchPostModal(ctx, "interp", list);
      lPh.append(vSel, addV, bBatchUp, bBatchIp);
    } else {
      const kSel = el("select", "dr-select sm");
      const kindOpts = domain === "image"
        ? C().ASSET_KINDS.filter((k) => k.id !== "audio" && k.id !== "video")
        : C().ASSET_KINDS;
      [["all", domain === "image" ? "全部图像类型" : "全部类型"], ...kindOpts.map((k) => [k.id, k.label])].forEach(([id, lbl]) => {
        const o = el("option", "", lbl); o.value = id; if (kindFilter === id) o.selected = true; kSel.appendChild(o);
      });
      kSel.onchange = () => { state.globalAssetKind = kSel.value; rerender(); };
      const addA = el("button", "dr-btn pri sm", domain === "image" ? "+ 新建图像素材" : "+ 新建素材");
      addA.onclick = () => {
        const kind = kindFilter !== "all" ? kindFilter : "character";
        createAssetInScope({ kind, name: `新${(C().ASSET_KINDS.find((k) => k.id === kind) || {}).label || "素材"}` });
      };
      lPh.append(kSel, addA);
    }

    const phLbl = el("label", "dr-row-nw");
    const phCb = document.createElement("input"); phCb.type = "checkbox"; phCb.checked = onlyPh;
    phCb.onchange = () => { state.globalAssetPlaceholderOnly = phCb.checked; rerender(); };
    phLbl.append(phCb, el("span", "dr-mu", "仅占位"));
    lPh.appendChild(phLbl);
    left.appendChild(lPh);

    const sc = el("div", "dr-scroll");
    sc.dataset.drScroll = "gassets-list";
    const libAllowedKinds = domain === "video" ? ["video"] : domain === "audio" ? ["audio"] : domain === "image" ? ["image"] : ["image", "video", "audio"];
    bindDropZone(sc, {
      allowedKinds: libAllowedKinds,
      notify,
      onDropFiles: async (accepted, rejected) => {
        if (!api().directorImportMedia) { notify("导入接口未就绪", "err"); return; }
        const targetCh = (scopeFilter !== "all" && scopeFilter !== "global" && scopeFilter !== "generated")
          ? (project.chapters || []).find((c) => c.id === scopeFilter)
          : null;
        let added = 0;
        let lastAst = null;
        let lastKey = "";
        for (const f of accepted) {
          const stem = f.name.replace(/\.[^.]+$/, "") || "导入素材";
          const astKind = f.kind === "audio"
            ? "audio"
            : f.kind === "video"
              ? "video"
              : (kindFilter !== "all" && kindFilter !== "audio" && kindFilter !== "video" ? kindFilter : "prop");
          const impCat = f.kind === "audio" ? "audio" : (targetCh ? "chapter_assets" : "global_assets");
          const imp = await api().directorImportMedia({
            projectId: project.id,
            srcPath: f.path,
            category: impCat,
            assetKind: astKind,
            assetName: stem,
            chapterIndex: targetCh ? (Number(targetCh.index) || 1) : 0,
            isChapter: !!targetCh,
          });
          if (!imp || !imp.ok || !imp.path) continue;
          const ast = C().createDefaultAsset({
            kind: astKind,
            name: stem,
            mediaPath: imp.path,
            placeholder: false,
            audioProfile: astKind === "audio" ? { role: audioRoleFilter !== "all" ? audioRoleFilter : "bgm" } : undefined,
            videoRole: astKind === "video" ? (videoRoleFilter !== "all" ? videoRoleFilter : "ref_clip") : undefined,
            refGallery: [{
              id: C().uid("rg"),
              label: stem,
              role: astKind === "audio" ? "master" : astKind === "video" ? "ref_clip" : "ref",
              path: imp.path,
              isPrimary: true,
            }],
          });
          C().syncAssetRefFields(ast);
          if (targetCh) {
            targetCh.assets.push(ast);
            lastKey = targetCh.id + ":" + ast.id;
          } else {
            project.global.assets.push(ast);
            lastKey = "global:" + ast.id;
          }
          lastAst = ast;
          added++;
        }
        if (!added) { notify("素材导入失败", "err"); return; }
        if (lastAst) {
          state.selectedGlobalAssetKey = lastKey;
          state.selectedGlobalAssetId = lastAst.id;
        }
        saveProject();
        rerender();
        notify(`已拖入并导入 ${added} 个素材${rejected.length ? `（已忽略 ${rejected.length} 个不支持的文件）` : ""}`, rejected.length ? "warn" : "ok");
      },
    });
    if (!list.length) {
      const emptyTip = domain === "audio"
        ? "音频素材库暂无内容，点击「+ 配音 / + 配乐 / + 音效」或「从素材库引入」。"
        : domain === "video"
          ? "视频素材库暂无内容，点击「+ 新建视频素材」或在片段中生成视频。"
          : "当前筛选下暂无内容，可点击「+ 新建素材」或「从素材库引入」。";
      sc.appendChild(el("div", "dr-mu", emptyTip));
    }
    const insp = el("div", "dr-pn");
    const iPh = el("div", "dr-ph");
    iPh.appendChild(el("span", "dr-pt", domain === "audio" ? "音频素材详情" : domain === "video" ? "视频素材详情" : "素材详情"));
    insp.appendChild(iPh);
    const iSc = el("div", "dr-scroll");
    iSc.dataset.drScroll = "gassets-detail";
    const cardRefs = [];
    let scopedCtx = ctx;
    const selectAssetInPlace = (targetEnt, targetGrp) => {
      if (!targetEnt || !targetEnt.asset) return;
      const nextGrp = targetGrp || groups.find((g) => g.members.some((m) => m.key === targetEnt.key)) || null;
      if (targetEnt.key === (state.selectedGlobalAssetKey || "")) return;
      state.selectedGlobalAssetKey = targetEnt.key;
      state.selectedGlobalAssetId = targetEnt.asset.id;
      for (const ref of cardRefs) {
        const matched = ref.grp === nextGrp || ref.grp.members.some((m) => m.key === targetEnt.key);
        ref.slot.classList.toggle("on", matched);
        ref.card.classList.toggle("on", matched);
      }
      iSc.innerHTML = "";
      iSc.scrollTop = 0;
      iSc.__syncRefGallerySel = null;
      renderAssetInspectorBody(iSc, scopedCtx, nextGrp, targetEnt);
    };
    scopedCtx = Object.assign({}, ctx, {
      onSelectEntry: (ent, grp) => selectAssetInPlace(ent, grp),
    });

    const grid = el("div", "dr-asset-grid");
    groups.forEach((grp) => {
      const selMember = grp.members.find((m) => (state.selectedGlobalAssetKey && state.selectedGlobalAssetKey === m.key)
        || (!state.selectedGlobalAssetKey && state.selectedGlobalAssetId === m.asset.id)) || null;
      const isSel = !!selMember;
      const ent = selMember || grp.primary;
      const a = ent.asset;
      const entDomain = ent.mediaDomain || C().mediaDomainOfAsset(a);
      const slotCls = "dr-asset-slot"
        + (grp.stackDepth === 2 ? " is-stack-2" : grp.stackDepth === 1 ? " is-stack-1" : "")
        + (isSel ? " on" : "");
      const slot = el("div", slotCls);
      if (grp.stackCount > 1) {
        slot.title = `包含 ${grp.stackCount} 项同类内容` + (grp.members.length > 1 ? `：${grp.members.map((m) => m.asset.name).slice(0, 5).join(" / ")}` : "");
      }
      const refiningAsset = entDomain === "image" && hasActiveImageRefineJob(project && project.id, a.id, C().assetThumbPathOf(a));
      const card = el("div", "dr-asset-card" + (isSel ? " on" : "") + (entDomain === "audio" ? " is-audio" : entDomain === "video" ? " is-video" : "") + (refiningAsset ? " is-generating" : ""));
      if (entDomain === "image") card.dataset.drRefineAssetId = a.id || "";
      cardRefs.push({ grp, ent, slot, card });
      const cov = el("div", "dr-asset-cover" + (entDomain === "audio" ? " dr-audio-cover" : ""));
      const tp = C().assetThumbPathOf(a);
      const vidVersions = (entDomain === "video" && C().collectVideoVersionsForEntry)
        ? C().collectVideoVersionsForEntry(project, ent)
        : [];
      const defaultVidPath = entDomain === "video" ? ((vidVersions[0] && vidVersions[0].path) || tp) : tp;
      if (defaultVidPath) bindFileDrag(card, defaultVidPath, { workId: project && project.id, source: "asset-card" });
      const vidPeekOpts = vidVersions.length > 1 ? { versions: vidVersions } : undefined;
      const kindLabel = (C().ASSET_KINDS.find((k) => k.id === a.kind) || {}).label || a.kind;

      if (entDomain === "audio") {
        const aRole = ent.audioRole || C().audioRoleOfAsset(a);
        const rInfo = C().audioRoleInfo(aRole);
        const wave = el("div", "dr-audio-wave-bars");
        [24, 52, 38, 76, 44, 62, 30, 84, 48, 66, 28, 56].forEach((h) => {
          const b = document.createElement("i");
          b.style.height = `${h}%`;
          wave.appendChild(b);
        });
        cov.appendChild(wave);
        cov.appendChild(el("span", "dr-audio-role-chip", `${rInfo.icon} ${rInfo.short}`));
        if (tp && /\.(mp3|wav|ogg|flac|aac|m4a)$/i.test(tp)) {
          const pBtn = el("button", "dr-audio-play-btn is-overlay", "▶");
          pBtn.type = "button";
          pBtn.title = "试听 / 停止";
          pBtn.onclick = (ev) => { ev.stopPropagation(); toggleCardAudio(tp, pBtn, notify); };
          cov.appendChild(pBtn);
        } else if (ent.isPlaceholder) {
          cov.appendChild(el("span", "dr-chip wa dr-audio-ph-chip", "待生成/导入"));
        }
      } else if (defaultVidPath && /\.(png|jpe?g|webp|bmp|gif|avif|svg|mp4|mov|webm|mkv|avi|m4v)$/i.test(defaultVidPath)) {
        attachImageHoverName(cov, a.name || a.handle || imageBaseNameOf(defaultVidPath));
        cov.appendChild(createThumbImg(defaultVidPath, { edge: 400, container: cov, fallbackText: kindLabel }));
        if (entDomain === "video") {
          cov.dataset.drPeekTrigger = "1";
          cov.style.cursor = "pointer";
          cov.title = vidVersions.length > 1 ? "点击预览（默认打开最新高清，可切换原版）" : "点击预览视频";
          const vPlayBtn = el("button", "dr-video-play-btn", "▶");
          vPlayBtn.type = "button";
          vPlayBtn.dataset.drPeekTrigger = "1";
          vPlayBtn.title = cov.title;
          vPlayBtn.onclick = (ev) => {
            ev.stopPropagation();
            selectAssetInPlace(ent, grp);
            peekMediaFile(defaultVidPath, project, notify, vidPeekOpts);
          };
          cov.appendChild(vPlayBtn);
          cov.onclick = (ev) => {
            ev.stopPropagation();
            selectAssetInPlace(ent, grp);
            peekMediaFile(defaultVidPath, project, notify, vidPeekOpts);
          };
        }
      } else if (ent.isPlaceholder) {
        const ph = el("div", "dr-asset-placeholder");
        ph.append(el("span", "", kindLabel), el("span", "dr-chip wa", entDomain === "video" ? "占位待补视频" : "占位待补图"));
        cov.appendChild(ph);
      } else {
        cov.textContent = kindLabel;
      }
      const badgeTxt = ent.scope === "global" ? "全局" : ent.scope === "generated" ? `产物·${ent.shotCode || ""}` : `第${ent.chapterIndex}章`;
      cov.appendChild(el("span", "dr-asset-scope-badge", badgeTxt));
      if (grp.stackCount > 1) {
        const scBadge = el("span", "dr-stack-count", `⧉ ${grp.stackCount}`);
        scBadge.title = `同类合并 ${grp.stackCount} 项（选中后可在右侧切换）`;
        cov.appendChild(scBadge);
      }
      const meta = el("div");
      meta.style.padding = "7px 8px";
      const usage = C().formatAssetUsageLine(grp.refCodes.length ? grp.refCodes : ent.refCodes, 2);
      const refLine = el("div", "dr-asset-refs", usage.text);
      refLine.title = usage.title;
      const subTxt = entDomain === "audio"
        ? `@${a.handle || a.name} · ${C().audioRoleInfo(ent.audioRole || C().audioRoleOfAsset(a)).short}${(a.audioProfile && a.audioProfile.durationSec) ? ` ${a.audioProfile.durationSec}s` : ""}`
        : grp.isGenGroup && grp.members.length > 1
          ? `${grp.members.length} 个版本 · ${ent.isSelectedTake ? "已采用" : "候选"}`
          : `@${a.handle || a.name} · v${a.rev || 1}`;
      meta.append(
        el("div", "dr-ellip", grp.members.length > 1 ? grp.displayTitle : a.name),
        el("div", "dr-mu dr-mono dr-ellip", subTxt),
        refLine,
      );
      if (entDomain === "video") {
        const pm = C().videoPostMetaOfEntry(ent);
        const hdVer = vidVersions.find((v) => v && v.isLatestHd) || null;
        const upCnt = Math.max(pm.upscaleCount || 0, (hdVer && hdVer.upscaleCount) || 0);
        const upFac = Math.max(pm.upscaleFactor || 1, (hdVer && hdVer.upscaleFactor) || 1);
        const ipCnt = Math.max(pm.interpCount || 0, (hdVer && hdVer.interpCount) || 0);
        const fpsVal = Math.max(pm.fps || 0, (hdVer && hdVer.fps) || 0);
        if (upCnt > 0 || upFac > 1 || ipCnt > 0) {
          const pTags = el("div", "dr-vlpp-card-tags");
          if (upCnt > 0 || upFac > 1) {
            pTags.appendChild(el("span", "dr-nle-clip-tag is-upscale", `超分×${Math.max(1, upCnt)} (${upFac}x)`));
          }
          if (ipCnt > 0) {
            pTags.appendChild(el("span", "dr-nle-clip-tag is-fps is-interp", `补帧×${ipCnt}${fpsVal > 0 ? ` (${fpsVal}fps)` : ""}`));
          }
          meta.appendChild(pTags);
        }
      }
      card.append(cov, meta);
      card.onclick = () => {
        selectAssetInPlace(ent, grp);
      };
      if (entDomain === "video" && defaultVidPath) {
        card.addEventListener("dblclick", () => peekMediaFile(defaultVidPath, project, notify, vidPeekOpts));
      }
      bindAssetContextMenu(card, ent, scopedCtx, { entDomain, tp });
      slot.appendChild(card);
      grid.appendChild(slot);
    });
    sc.appendChild(grid);
    left.appendChild(sc);

    const activeGroup = groups.find((g) => g.members.some((m) => state.selectedGlobalAssetKey && m.key === state.selectedGlobalAssetKey))
      || groups.find((g) => g.members.some((m) => state.selectedGlobalAssetId && m.asset.id === state.selectedGlobalAssetId))
      || groups[0]
      || null;
    const selEntry = activeGroup
      ? (activeGroup.members.find((m) => state.selectedGlobalAssetKey && m.key === state.selectedGlobalAssetKey)
        || activeGroup.members.find((m) => state.selectedGlobalAssetId && m.asset.id === state.selectedGlobalAssetId)
        || activeGroup.primary)
      : null;
    renderAssetInspectorBody(iSc, scopedCtx, activeGroup, selEntry);
    insp.appendChild(iSc);
    attachLibraryDetailSplit(wrap, left, insp);
  }

  /* ── 1D. 作品基础设置与文件投影 ─────────────────────────────────────────── */
  function renderWorkSettingsMain(container, ctx) {
    const { project, saveProject, rerender, notify } = ctx;
    const sc = el("div", "dr-scroll");
    sc.dataset.drScroll = "work-settings";
    const card = el("div", "dr-card");
    card.style.maxWidth = "680px";
    card.appendChild(el("div", "dr-lbl", "作品基础参数与全局风格"));
    const kv = el("div", "dr-kv");

    kv.appendChild(el("span", "dr-mu", "作品名称"));
    const nm = el("input", "dr-input"); nm.value = project.name || "";
    nm.onchange = () => { project.name = nm.value.trim() || project.name; saveProject(); rerender(); };
    kv.appendChild(nm);

    kv.appendChild(el("span", "dr-mu", "一句话梗概"));
    const lg = createAutoTextarea("dr-textarea sm dr-auto-ta", {
      rows: 2,
      value: project.logline || "",
      placeholder: "概括核心故事、卖点或视觉方向…",
    });
    lg.onchange = () => { project.logline = lg.value; saveProject(); };
    kv.appendChild(lg);

    kv.appendChild(el("span", "dr-mu", "默认画幅"));
    const ar = el("select", "dr-select");
    ["16:9", "9:16", "1:1", "21:9", "4:3", "3:4"].forEach((r) => { const o = el("option", "", r); o.value = r; if (project.look.aspectRatio === r) o.selected = true; ar.appendChild(o); });
    ar.onchange = () => { project.look.aspectRatio = ar.value; saveProject(); };
    kv.appendChild(ar);

    kv.appendChild(el("span", "dr-mu", "帧率 (FPS)"));
    const fps = el("select", "dr-select");
    ["24", "25", "30", "60"].forEach((f) => { const o = el("option", "", f + " fps"); o.value = f; if (String(project.look.fps || 24) === f) o.selected = true; fps.appendChild(o); });
    fps.onchange = () => { project.look.fps = Number(fps.value); saveProject(); };
    kv.appendChild(fps);

    kv.appendChild(el("span", "dr-mu", "默认分辨率"));
    const res = el("select", "dr-select");
    ["480p", "720p", "1080p"].forEach((r) => { const o = el("option", "", r); o.value = r; if ((project.look.resolution || "720p").toLowerCase() === r) o.selected = true; res.appendChild(o); });
    res.onchange = () => { project.look.resolution = res.value; saveProject(); };
    kv.appendChild(res);

    kv.appendChild(el("span", "dr-mu", "默认目标视频模型"));
    const tbWrap = el("div", "dr-row");
    const tbSel = el("select", "dr-select");
    const curTb = C().resolveWorkTargetVideoBrand(project);
    const tbEmpty = el("option", "", "未指定（按片段自选）");
    tbEmpty.value = "";
    tbSel.appendChild(tbEmpty);
    (C().SHOT_PROMPT_TARGETS || [])
      .filter((t) => t && t.category === "video" && t.id !== "custom")
      .forEach((t) => {
        const o = el("option", "", t.label);
        o.value = t.id;
        if (curTb === t.id) o.selected = true;
        tbSel.appendChild(o);
      });
    tbSel.onchange = () => { project.look.defaultVideoBrand = tbSel.value; saveProject(); };
    tbWrap.append(tbSel, el("span", "dr-mu", "片段默认按该品牌匹配提示词，同一片段仍可绑定多个品牌"));
    kv.appendChild(tbWrap);

    kv.appendChild(el("span", "dr-mu", "工作目录镜像"));
    const wsRow = el("div", "dr-row-nw");
    const wsInp = el("input", "dr-input"); wsInp.style.flex = "1"; wsInp.value = project.workspaceDir || "";
    wsInp.placeholder = "可选：设置后可同步镜像到 <工作目录>/.mtnode-director/";
    wsInp.onchange = () => { project.workspaceDir = wsInp.value.trim(); saveProject(); };
    const wsPick = el("button", "dr-btn sm", "选择");
    wsPick.onclick = async () => {
      const p = await api().directorPickDir({ title: "选择作品工作目录" });
      if (p && !p.canceled && p.path) { project.workspaceDir = p.path; saveProject(); rerender(); }
    };
    const syncNow = el("button", "dr-btn sm cyan", "立即同步");
    syncNow.onclick = async () => {
      const r = await api().directorAgentOp({ action: "sync_work_files", params: { workId: project.id, options: { mirrorWorkspace: true } } });
      notify(r && r.ok ? "文件与索引已同步" + (r.mirror && r.mirror.ok ? "（含工作目录镜像）" : "") : (r && r.error) || "同步失败", r && r.ok ? "ok" : "err");
    };
    wsRow.append(wsInp, wsPick, syncNow);
    kv.appendChild(wsRow);
    card.appendChild(kv);

    card.appendChild(el("div", "dr-lbl", "全局画风提示词"));
    const st = el("textarea", "dr-textarea"); st.rows = 3; st.value = project.look.stylePrompt || "";
    st.oninput = () => { project.look.stylePrompt = st.value; saveProject(true); };
    card.appendChild(st);

    card.appendChild(el("div", "dr-lbl", "全局反向提示词"));
    const neg = el("textarea", "dr-textarea"); neg.rows = 2; neg.value = project.look.negativePrompt || "";
    neg.oninput = () => { project.look.negativePrompt = neg.value; saveProject(true); };
    card.appendChild(neg);

    const footRow = el("div", "dr-row");
    footRow.style.marginTop = "14px";
    const openDirS = el("button", "dr-btn sm", "打开项目文件夹");
    openDirS.onclick = () => openProjectFolderAction(project, notify);
    const delWork = el("button", "dr-btn bad sm", "删除当前作品");
    delWork.onclick = () => openDeleteWorkModal(ctx);
    footRow.append(openDirS, delWork);
    card.appendChild(footRow);
    sc.appendChild(card);
    container.appendChild(sc);
  }

  /* ── 2. 画布与中控工作区 ─────────────────────────────────────────────────── */
  function renderHubView(host, ctx) {
    const { state, project, chapter, rerender, notify } = ctx;
    host.style.gridTemplateColumns = "minmax(0, 1fr) minmax(0, 1fr)";
    host.style.gridTemplateRows = "minmax(0, 1fr)";

    const left = el("div", "dr-pn dr-bdr");
    const lPh = el("div", "dr-ph");
    lPh.appendChild(el("span", "dr-pt", "画布协同与本地后端"));
    left.appendChild(lPh);
    const ls = el("div", "dr-scroll");
    ls.dataset.drScroll = "hub-left";

    const fmtZipBytes = (n) => {
      const v = Number(n) || 0;
      if (v >= 1024 * 1024 * 1024) return `${(v / (1024 * 1024 * 1024)).toFixed(2)} GB`;
      if (v >= 1024 * 1024) return `${(v / (1024 * 1024)).toFixed(1)} MB`;
      if (v >= 1024) return `${(v / 1024).toFixed(1)} KB`;
      return `${v} B`;
    };
    const zipCard = el("div", "dr-card");
    zipCard.id = "drHubZipCard";
    zipCard.style.marginBottom = "12px";
    zipCard.appendChild(el("div", "dr-lbl", "作品打包与迁移（ZIP）"));
    zipCard.appendChild(el("div", "dr-mu", "将当前作品的全部设定、文档、参考图、音视频素材、预演与时间轴打包为独立 .zip；或从 .zip 作品包一键导入为全新作品（独立目录，不影响现有作品）。"));
    const zipOptRow = el("label", "dr-row-nw");
    zipOptRow.style.cssText = "margin:8px 0 6px;gap:6px;cursor:pointer;font-size:12px;";
    const incExpCb = document.createElement("input");
    incExpCb.type = "checkbox";
    incExpCb.checked = !!state.hubZipIncludeExports;
    incExpCb.onchange = () => { state.hubZipIncludeExports = incExpCb.checked; };
    zipOptRow.append(incExpCb, el("span", "dr-mu", "包含 exports/ 与 davinci/ 历史导出产物"));
    zipCard.appendChild(zipOptRow);

    const zRow = el("div", "dr-row");
    zRow.style.flexWrap = "wrap";
    const expZipBtn = el("button", "dr-btn pri sm", "📦 导出当前作品为 ZIP…");
    expZipBtn.id = "btnDirectorExportZip";
    expZipBtn.type = "button";
    expZipBtn.disabled = !project;
    expZipBtn.onclick = async () => {
      if (!project) return;
      if (ctx.saveProjectNow) await ctx.saveProjectNow();
      expZipBtn.disabled = true;
      expZipBtn.textContent = "打包导出中…";
      try {
        const r = await api().directorExportWorkZip({
          workId: project.id,
          includeExports: !!state.hubZipIncludeExports,
        });
        if (!r) { notify("导出失败：无响应", "err"); return; }
        if (r.canceled) return;
        if (!r.ok) { notify(r.error || "导出 ZIP 失败", "err"); return; }
        state.lastExportZipInfo = {
          zipPath: r.zipPath,
          fileCount: r.fileCount || 0,
          sizeBytes: r.sizeBytes || 0,
          bundledExternalFiles: r.bundledExternalFiles || 0,
        };
        notify(`已导出作品包（${r.fileCount} 个文件，${fmtZipBytes(r.sizeBytes)}）`, "ok");
        rerender();
      } catch (e) {
        notify("导出 ZIP 异常：" + ((e && e.message) || e), "err");
      } finally {
        expZipBtn.disabled = !project;
        expZipBtn.textContent = "📦 导出当前作品为 ZIP…";
      }
    };
    const impZipBtn = el("button", "dr-btn sm cyan", "📥 从 ZIP 导入新建作品…");
    impZipBtn.id = "btnDirectorImportZip";
    impZipBtn.type = "button";
    impZipBtn.onclick = async () => {
      impZipBtn.disabled = true;
      impZipBtn.textContent = "正在导入解压…";
      try {
        const r = await api().directorImportWorkZip({});
        if (!r) { notify("导入失败：无响应", "err"); return; }
        if (r.canceled) return;
        if (!r.ok) { notify(r.error || "从 ZIP 导入失败", "err"); return; }
        if (typeof ctx.refreshProjects === "function") await ctx.refreshProjects();
        if (typeof ctx.loadProject === "function" && r.workId) await ctx.loadProject(r.workId);
        state.tab = "global";
        state.globalMode = "dashboard";
        notify(`已导入新建作品「${(r.project && r.project.name) || r.workId}」（${r.importedFiles || 0} 个文件）`, "ok");
        rerender();
      } catch (e) {
        notify("从 ZIP 导入异常：" + ((e && e.message) || e), "err");
      } finally {
        impZipBtn.disabled = false;
        impZipBtn.textContent = "📥 从 ZIP 导入新建作品…";
      }
    };
    zRow.append(expZipBtn, impZipBtn);
    zipCard.appendChild(zRow);

    if (state.lastExportZipInfo && state.lastExportZipInfo.zipPath) {
      const zi = state.lastExportZipInfo;
      const resBar = el("div", "dr-hub-zip-res");
      const infoTxt = el("div", "dr-mono dr-ellip", `上次导出：${zi.fileCount} 个文件 · ${fmtZipBytes(zi.sizeBytes)} · ${zi.zipPath}`);
      infoTxt.title = zi.zipPath;
      infoTxt.style.flex = "1";
      infoTxt.style.minWidth = "0";
      const revBtn = el("button", "dr-btn xs", "打开所在目录");
      revBtn.type = "button";
      revBtn.onclick = () => revealFileInExplorer(zi.zipPath, notify);
      resBar.append(infoTxt, revBtn);
      zipCard.appendChild(resBar);
    }
    ls.appendChild(zipCard);

    // 作品级同步到 MTNode 素材库（支持差异预检 + 增删确认 / 仅增量不删）
    const libSyncCard = el("div", "dr-card");
    libSyncCard.id = "drHubAssetLibCard";
    libSyncCard.style.marginBottom = "12px";
    libSyncCard.appendChild(el("div", "dr-lbl", "同步作品到 MTNode 素材库"));
    libSyncCard.appendChild(el("div", "dr-mu", "以当前作品为单位将角色（含声线）、场景、物品、音视频与设定提示词同步至 MTNode 素材库。若目标目录已有旧项，会先弹窗确认删除或选择「仅增量不删」。"));
    const syncOptRow = el("label", "dr-row-nw");
    syncOptRow.style.cssText = "margin:8px 0 6px;gap:6px;cursor:pointer;font-size:12px;";
    const incGenCb = document.createElement("input");
    incGenCb.type = "checkbox";
    incGenCb.checked = state.hubSyncIncludeGenerated !== false;
    incGenCb.onchange = () => { state.hubSyncIncludeGenerated = incGenCb.checked; };
    syncOptRow.append(incGenCb, el("span", "dr-mu", "包含章节生成产物 / 预演素材"));
    libSyncCard.appendChild(syncOptRow);

    const runWorkSync = async (pruneMissing, btnEl) => {
      if (btnEl) { btnEl.disabled = true; btnEl.textContent = "同步中…"; }
      try {
        const r = await api().directorAgentOp({
          action: "sync_to_asset_library",
          params: {
            workId: project.id,
            data: {
              includeGenerated: state.hubSyncIncludeGenerated !== false,
              includePlaceholders: true,
              pruneMissing: !!pruneMissing,
            },
          },
        });
        if (!r || !r.ok) { notify((r && r.error) || "同步素材库失败", "err"); return; }
        state.lastLibSyncInfo = {
          baseCategory: r.baseCategory || "",
          created: Number(r.created) || 0,
          updated: Number(r.updated) || 0,
          deletedAssets: Number(r.deletedAssets) || 0,
          deletedItems: Number(r.deletedItems) || 0,
          total: Number(r.total) || 0,
          pruneMissing: !!pruneMissing,
        };
        const delMsg = (r.deletedAssets || r.deletedItems)
          ? ` · 清理资产 ${r.deletedAssets || 0} / 文件 ${r.deletedItems || 0}`
          : "";
        notify(`已同步作品至素材库：新增 ${r.created} · 更新 ${r.updated}${delMsg}（共 ${r.total} 项）`, "ok");
        if (ctx.reloadCurrentWork) await ctx.reloadCurrentWork();
        rerender();
      } finally {
        if (btnEl) { btnEl.disabled = !project; btnEl.textContent = "同步到素材库"; }
      }
    };

    const syncLibB = el("button", "dr-btn sm cyan", "同步到素材库");
    syncLibB.id = "btnDirectorSyncLib";
    syncLibB.type = "button";
    syncLibB.disabled = !project;
    syncLibB.title = "以当前作品为单位同步至 MTNode 素材库（支持增删差异确认或仅增量同步）";
    syncLibB.onclick = async () => {
      if (!project) return;
      if (ctx.saveProjectNow) await ctx.saveProjectNow();
      syncLibB.disabled = true;
      syncLibB.textContent = "检查差异中…";
      try {
        const diff = await api().directorAgentOp({
          action: "sync_to_asset_library",
          params: {
            workId: project.id,
            data: {
              includeGenerated: state.hubSyncIncludeGenerated !== false,
              includePlaceholders: true,
              dryRun: true,
            },
          },
        });
        if (!diff || !diff.ok) {
          notify((diff && diff.error) || "检查素材库差异失败", "err");
          return;
        }
        if (!diff.hasDeletions) {
          await runWorkSync(false, syncLibB);
          return;
        }
        // 发现待删除旧项：严格 persistent 弹窗确认，支持「仅增量同步（不删除）」或「确认增删同步」
        const dBody = el("div", "dr-col");
        dBody.style.gap = "8px";
        dBody.appendChild(el(
          "div",
          "",
          `检测到素材库「${diff.baseCategory || project.name}」中存在本作品已移除的旧内容（将新增 ${diff.toCreate.length} · 更新 ${diff.toUpdate.length} · 待删资产 ${diff.toDeleteAssets.length} · 待删文件 ${diff.toDeleteItems.length}）。`,
        ));
        dBody.appendChild(el("div", "dr-mu", "删除项将安全移入素材库回收站（.trash）；也可以选择「仅增量同步（不删除）」保留旧文件。"));
        const dList = el("div", "dr-sync-diff-list");
        diff.toDeleteAssets.forEach((a) => {
          const row = el("div", "dr-sync-diff-row");
          row.append(el("span", "dr-chip er", "待删资产"), el("span", "dr-lbl", a.name), el("span", "dr-mu dr-mono dr-ellip", a.rel));
          dList.appendChild(row);
        });
        diff.toDeleteItems.forEach((it) => {
          const row = el("div", "dr-sync-diff-row");
          row.append(el("span", "dr-chip wa", "待删文件"), el("span", "dr-lbl", `${it.assetName} · ${it.title}`), el("span", "dr-mu dr-mono", it.type));
          dList.appendChild(row);
        });
        dBody.appendChild(dList);
        ctx.openModal("确认同步素材库变更（含删除项）", dBody, [
          { label: "取消", onClick: ctx.closeModal },
          {
            label: "仅增量同步（不删除）",
            onClick: () => {
              ctx.closeModal();
              void runWorkSync(false, syncLibB);
            },
          },
          {
            label: "确认增删同步",
            danger: true,
            onClick: () => {
              ctx.closeModal();
              void runWorkSync(true, syncLibB);
            },
          },
        ], { wide: true, width: "min(620px, 92vw)" });
      } finally {
        syncLibB.disabled = !project;
        syncLibB.textContent = "同步到素材库";
      }
    };
    const syncRow = el("div", "dr-row");
    syncRow.appendChild(syncLibB);
    libSyncCard.appendChild(syncRow);
    if (state.lastLibSyncInfo) {
      const si = state.lastLibSyncInfo;
      const sumBar = el("div", "dr-hub-zip-res");
      const delTxt = (si.deletedAssets || si.deletedItems) ? ` · 已清理资产 ${si.deletedAssets} / 文件 ${si.deletedItems}` : (si.pruneMissing ? " · 无待删项" : " · 仅增量");
      sumBar.textContent = `上次同步：新增 ${si.created} · 更新 ${si.updated}${delTxt} · 共 ${si.total} 项（${si.baseCategory}）`;
      libSyncCard.appendChild(sumBar);
    }
    ls.appendChild(libSyncCard);

    const br = el("div", "dr-card");
    br.style.marginBottom = "12px";
    br.appendChild(el("div", "dr-lbl", "画布双向桥接"));
    const bRow = el("div", "dr-row");
    const pushBtn = el("button", "dr-btn pri sm", "将当前章节推送至新画布");
    pushBtn.disabled = !project || !chapter;
    pushBtn.onclick = async () => {
      if (!project || !chapter) return;
      const r = await E().pushChapterToCanvas(project, chapter, `导演台_${project.name}_${chapter.title}`);
      notify(r.ok ? `已创建画布「${r.name}」(${r.nodeCount} 节点)` : r.error, r.ok ? "ok" : "err");
    };
    const scanBtn = el("button", "dr-btn sm", "采集当前画布素材入全局");
    scanBtn.disabled = !project;
    scanBtn.onclick = async () => {
      if (!project) return;
      const items = E().scanCurrentCanvasMedia();
      if (!items.length) { notify("当前画布暂无可采集媒体节点", "warn"); return; }
      let add = 0;
      for (const it of items) {
        if (!it.path) continue;
        const cat = it.mediaType === "audio" ? "audio" : it.mediaType === "video" ? "video" : "global_assets";
        const imp = await api().directorImportMedia({
          projectId: project.id,
          srcPath: it.path,
          category: cat,
          assetKind: it.mediaType || "other",
          assetName: it.title || "canvas_asset",
        });
        if (!imp || !imp.ok || !imp.path) continue;
        if (project.global.assets.some((a) => a.mediaPath === imp.path)) continue;
        project.global.assets.push(C().createDefaultAsset({
          kind: it.mediaType === "video" ? "video" : it.mediaType === "audio" ? "audio" : "image",
          name: it.title || "画布素材",
          mediaPath: imp.path,
          description: it.prompt || "",
          turnaround: it.mediaType === "image" ? { front: imp.path, side: "", back: "" } : { front: "", side: "", back: "" },
        }));
        add++;
      }
      ctx.saveProject();
      notify(`已独立复制并采集 ${add} 项素材到作品全局库`, "ok");
      rerender();
    };
    const mfBtn = el("button", "dr-btn sm", "同步 Manifest");
    mfBtn.disabled = !project;
    mfBtn.onclick = async () => {
      if (!project) return;
      const r = await E().syncToManifest(project);
      notify(r.ok ? `已同步 ${r.assetOk} 条资产至 ${r.root}` : r.error, r.ok ? "ok" : "err");
    };
    bRow.append(pushBtn, scanBtn, mfBtn);
    br.appendChild(bRow);
    ls.appendChild(br);

    const engCard = el("div", "dr-card");
    const eHdr = el("div", "dr-row dr-between");
    eHdr.appendChild(el("span", "dr-lbl", "引擎健康状态"));
    const refBtn = el("button", "dr-btn xs", "刷新探测");
    refBtn.onclick = () => ctx.refreshBackends();
    eHdr.appendChild(refBtn);
    engCard.appendChild(eHdr);

    const tbl = el("table", "dr-tbl");
    const thead = el("thead"); thead.innerHTML = "<tr><th>引擎</th><th>分类</th><th>状态</th></tr>"; tbl.appendChild(thead);
    const tbody = el("tbody");
    (state.modelMatrix || []).forEach((m) => {
      const tr = el("tr");
      tr.append(el("td", "", m.label), el("td", "dr-mu", m.category));
      const tdS = el("td"); tdS.appendChild(el("span", m.healthy ? "dr-chip ok" : m.installed ? "dr-chip wa" : "dr-chip", m.statusText));
      tr.appendChild(tdS);
      tbody.appendChild(tr);
    });
    const ffTr = el("tr");
    ffTr.append(el("td", "", "FFmpeg（渲染成片 / 抽帧）"), el("td", "dr-mu", "media"));
    const ffTd = el("td"); ffTd.appendChild(el("span", state.ffmpegStatus.available ? "dr-chip ok" : "dr-chip er", state.ffmpegStatus.available ? "就绪" : "未找到"));
    ffTr.appendChild(ffTd);
    tbody.appendChild(ffTr);
    tbl.appendChild(tbody);
    engCard.appendChild(tbl);
    ls.appendChild(engCard);
    left.appendChild(ls);
    host.appendChild(left);

    const right = el("div", "dr-pn");
    const rPh = el("div", "dr-ph dr-between");
    rPh.appendChild(el("span", "dr-pt", "MCP 服务端 (mtnode_director)"));
    const rRef = el("button", "dr-btn xs", "刷新"); rRef.onclick = () => ctx.refreshMcp();
    rPh.appendChild(rRef);
    right.appendChild(rPh);
    const rs = el("div", "dr-scroll");
    rs.dataset.drScroll = "hub-right";

    const st = (state.mcpLive && state.mcpLive.status) || {};
    const infoCard = el("div", "dr-card");
    infoCard.style.marginBottom = "12px";
    infoCard.appendChild(el("div", "dr-lbl", "MCP 工具与低 Token 只读资源"));
    infoCard.appendChild(el("div", "", `运行状态：${st.running ? "运行中 · " + (st.url || "") : "未启动"}`));
    infoCard.appendChild(el("div", "dr-mu", "工具：mtnode_director（全生命周期托管，含 create_work / get_work_brief / export_work_zip / import_work_zip / work_dashboard_update / sync_work_files / open_work_folder / delete_work）"));
    infoCard.appendChild(el("div", "dr-mu dr-mono", "资源：mtnode://director/works · mtnode://director/work/{workId}/brief"));
    rs.appendChild(infoCard);

    const audCard = el("div", "dr-card");
    audCard.appendChild(el("div", "dr-lbl", "最近 MCP 调用审计（保留 7 天）"));
    const cutoffMs = Date.now() - 7 * 86400000;
    const audits = ((state.mcpLive && state.mcpLive.audit) || [])
      .filter((a) => {
        if (!a) return false;
        const t = Date.parse(a.ts || a.at || "");
        return !Number.isFinite(t) || t >= cutoffMs;
      })
      .sort((a, b) => String(b.ts || b.at || "").localeCompare(String(a.ts || a.at || "")));
    if (!audits.length) audCard.appendChild(el("div", "dr-mu", "近 7 天暂无调用记录。"));
    else {
      audits.slice(0, 30).forEach((a) => {
        const row = el("div", "dr-audit-row");
        const tsRaw = a.ts || a.at || "";
        const tsEl = el("span", "dr-audit-ts", formatAuditTs(tsRaw));
        tsEl.title = tsRaw || "";
        let label = a.tool || a.method || "-";
        if (a.args && typeof a.args === "string") {
          const m = a.args.match(/"action"\s*:\s*"([^"]+)"/);
          if (m) label += " · " + m[1];
        }
        const toolEl = el("span", "dr-mono", label);
        toolEl.style.cssText = "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;";
        toolEl.title = a.error ? `${label}\n${a.error}` : label;
        const msEl = el("span", "dr-mu dr-mono", Number.isFinite(Number(a.ms)) ? `${a.ms}ms` : "");
        row.append(tsEl, toolEl, msEl, el("span", a.ok === false ? "dr-chip er" : "dr-chip ok", a.ok === false ? "失败" : "成功"));
        audCard.appendChild(row);
      });
    }
    rs.appendChild(audCard);
    right.appendChild(rs);
    host.appendChild(right);
  }

  function renderAssetRefGallery({ asset, project, saveProject, rerender, notify, openModal, closeModal }) {
    C().syncAssetRefFields(asset);
    const card = el("div", "dr-layer-card");
    const hd = el("div", "dr-layer-hd");
    const lt = el("div", "dr-row-nw");
    const phTotal = asset.refGallery.filter((g) => !g.path).length;
    lt.append(
      el("span", "dr-lbl", `多参考图画廊 (${asset.refGallery.length}${phTotal ? ` · 待补图 ${phTotal}` : ""})`),
      el("span", "dr-mu", "点击图片可预览，空槽位点击可补图"),
    );
    const isChAsset = !!(project && Array.isArray(project.chapters) && project.chapters.some((c) => Array.isArray(c.assets) && c.assets.some((a) => a && a.id === asset.id)));
    const impCat = isChAsset ? "chapter_assets" : "global_assets";
    const ownerChRef = isChAsset && project && Array.isArray(project.chapters)
      ? project.chapters.find((c) => Array.isArray(c.assets) && c.assets.some((a) => a && a.id === asset.id))
      : null;
    const assetKey = asset.id || asset.handle || asset.name || "";

    const fillPlaceholderSlot = async (slotItem) => {
      if (!slotItem) return;
      const pick = await api().directorPickFile({
        title: `为「${slotItem.label || "占位子图"}」选择图片`,
        multi: false,
        filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "bmp"] }],
      });
      if (!pick || pick.canceled) return;
      const fp = pick.path || (Array.isArray(pick.paths) && pick.paths[0]) || "";
      if (!fp) return;
      const imp = await api().directorImportMedia({
        projectId: project.id,
        srcPath: fp,
        category: impCat,
        assetKind: asset.kind || "other",
        assetName: asset.handle || asset.name || "",
        chapterIndex: ownerChRef ? (Number(ownerChRef.index) || 1) : 0,
        isChapter: isChAsset,
      });
      if (!imp || !imp.ok || !imp.path) {
        notify((imp && imp.error) || "导入图片失败", "err");
        return;
      }
      slotItem.path = imp.path;
      delete slotItem.placeholder;
      asset.placeholder = false;
      C().syncAssetRefFields(asset);
      saveProject();
      if (assetKey) selectedRefByAsset.set(assetKey, slotItem.id);
      rerender();
      notify(`已为「${slotItem.label || "占位子图"}」补图（提示词已保留）`, "ok");
    };

    const rtBtns = el("div", "dr-row-nw");
    const addPhB = el("button", "dr-btn xs", "+ 占位子图");
    addPhB.type = "button";
    addPhB.title = "在当前卡片内新增一张留空的子图槽位（可先写独立提示词，后续一键补图）";
    addPhB.onclick = () => {
      const nextNum = asset.refGallery.filter((g) => !g.path).length + 1;
      const newSlot = {
        id: "rg_ph_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 5),
        label: `待补图 ${nextNum}`,
        role: "variant",
        path: "",
        placeholder: true,
        prompt: "",
        negativePrompt: "",
        model: "",
        params: "",
        isPrimary: false,
      };
      asset.refGallery.push(newSlot);
      if (assetKey) selectedRefByAsset.set(assetKey, newSlot.id);
      editingRefPromptIds.add(newSlot.id);
      C().syncAssetRefFields(asset);
      saveProject();
      rerender();
      notify("已新增占位子图槽位，可直接填写独立提示词或稍后补图", "ok");
    };
    const addB = el("button", "dr-btn xs pri", "+ 添加参考图");
    addB.type = "button";
    addB.onclick = async () => {
      const pick = await api().directorPickFile({
        title: "选择多张参考图",
        multi: true,
        filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "bmp"] }],
      });
      if (!pick || pick.canceled) return;
      const paths = Array.isArray(pick.paths) && pick.paths.length ? pick.paths : pick.path ? [pick.path] : [];
      if (!paths.length) return;
      let added = 0;
      for (const fp of paths) {
        const imp = await api().directorImportMedia({
          projectId: project.id,
          srcPath: fp,
          category: impCat,
          assetKind: asset.kind || "other",
          assetName: asset.handle || asset.name || "",
          chapterIndex: ownerChRef ? (Number(ownerChRef.index) || 1) : 0,
          isChapter: isChAsset,
        });
        if (!imp || !imp.ok || !imp.path) {
          notify((imp && imp.error) || "导入参考图失败", "err");
          continue;
        }
        const savedPath = imp.path;
        const norm = String(savedPath).replace(/\\/g, "/").toLowerCase();
        if (asset.refGallery.some((x) => x.path && x.path.replace(/\\/g, "/").toLowerCase() === norm)) continue;
        asset.refGallery.push({
          id: "rg_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 5),
          label: fp.split(/[\\/]/).pop().replace(/\.[^.]+$/, ""),
          role: "ref",
          path: savedPath,
          isPrimary: !asset.refGallery.some((x) => !!x.path),
        });
        added++;
      }
      if (!added) return;
      asset.placeholder = false;
      C().syncAssetRefFields(asset);
      saveProject();
      rerender();
      notify(`已复制并添加 ${added} 张参考图`, "ok");
    };
    rtBtns.append(addPhB, addB);
    hd.append(lt, rtBtns);
    card.appendChild(hd);
    bindDropZone(card, {
      allowedKinds: ["image"],
      notify,
      onDropFiles: async (accepted, rejected) => {
        if (!api().directorImportMedia) { notify("导入接口未就绪", "err"); return; }
        let added = 0;
        for (const f of accepted) {
          const imp = await api().directorImportMedia({
            projectId: project.id,
            srcPath: f.path,
            category: impCat,
            assetKind: asset.kind || "other",
            assetName: asset.handle || asset.name || "",
            chapterIndex: ownerChRef ? (Number(ownerChRef.index) || 1) : 0,
            isChapter: isChAsset,
          });
          if (!imp || !imp.ok || !imp.path) continue;
          const norm = String(imp.path).replace(/\\/g, "/").toLowerCase();
          if (asset.refGallery.some((x) => x.path && x.path.replace(/\\/g, "/").toLowerCase() === norm)) continue;
          asset.refGallery.push({
            id: "rg_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 5),
            label: f.name.replace(/\.[^.]+$/, ""),
            role: "ref",
            path: imp.path,
            isPrimary: !asset.refGallery.some((x) => !!x.path),
          });
          added++;
        }
        if (!added) { notify("未新增参考图（可能重复或导入失败）", "warn"); return; }
        asset.placeholder = false;
        C().syncAssetRefFields(asset);
        saveProject();
        rerender();
        notify(`已拖入并添加 ${added} 张参考图${rejected.length ? `（已忽略 ${rejected.length} 个不支持的文件）` : ""}`, rejected.length ? "warn" : "ok");
      },
    });

    if (!asset.refGallery.length) {
      card.appendChild(el("div", "dr-mu", "暂无参考图，可添加概念图、三视图、Logo 修正图或人脸参考图。"));
      const fallbackInfo = resolveAssetPromptInfo(asset, null, { includeBaseSpec: false });
      if (fallbackInfo && fallbackInfo.prompt) {
        const fbBox = el("div", "dr-rg-prompt-box");
        const fbHd = el("div", "dr-rg-prompt-hd");
        const fbLt = el("div", "dr-rg-prompt-lt");
        const fbTitle = el("span", "dr-rg-prompt-title", "提示词");
        fbLt.append(fbTitle);
        const fbBrand = resolveImageBrandLabel(fallbackInfo.brand || fallbackInfo.model || "");
        const fbChip = el("span", fbBrand ? "dr-chip dr-rg-brand" : "dr-chip", fbBrand || "未标注品牌");
        fbChip.title = fallbackInfo.model ? `来源：${fallbackInfo.source} · ${fallbackInfo.model}` : `来源：${fallbackInfo.source}`;
        fbLt.appendChild(fbChip);
        const fbRt = el("div", "dr-rg-prompt-rt");
        const fbCopy = el("button", "dr-btn xs", "复制提示词");
        fbCopy.type = "button";
        fbCopy.onclick = () => copyText(fallbackInfo.prompt, "已复制提示词", notify, fbCopy);
        fbRt.appendChild(fbCopy);
        fbHd.append(fbLt, fbRt);
        fbBox.appendChild(fbHd);
        fbBox.appendChild(el("div", "dr-rg-prompt-text dr-mono", fallbackInfo.prompt));
        if (fallbackInfo.negativePrompt) fbBox.appendChild(el("div", "dr-mu dr-mono", `反向：${fallbackInfo.negativePrompt}`));
        if (fallbackInfo.params) fbBox.appendChild(el("div", "dr-mu dr-mono", `参数：${fallbackInfo.params}`));
        card.appendChild(fbBox);
      }
      return card;
    }

    const curSelId = selectedRefByAsset.get(assetKey) || "";
    const initialSelRef = asset.refGallery.find((x) => x.id === curSelId)
      || asset.refGallery.find((x) => x.isPrimary)
      || asset.refGallery[0];
    let activeRefId = initialSelRef ? initialSelRef.id : "";
    if (initialSelRef && assetKey) selectedRefByAsset.set(assetKey, initialSelRef.id);

    const openRefGalleryPreview = (targetItem) => {
      const realItems = (asset.refGallery || []).filter((g) => g && String(g.path || "").trim());
      if (!realItems.length) return;
      const startIdx = Math.max(0, realItems.findIndex((g) => g.id === targetItem.id));
      openDirectorPreview({
        project,
        notify,
        index: startIdx,
        items: realItems.map((g) => {
          const gName = String(g.label || "").trim() || imageBaseNameOf(g.path).replace(/\.[^.]+$/, "") || "参考图";
          return {
            id: g.id,
            path: g.path,
            name: `${asset.name || ""} · ${gName}`.replace(/^ · /, ""),
            mediaType: "image",
            isPrimary: !!g.isPrimary,
            primaryLabel: "设为主图",
            promptInfo: () => resolveAssetPromptInfo(asset, g),
            onSetPrimary: () => {
              asset.refGallery.forEach((x) => { x.isPrimary = x.id === g.id; });
              C().syncAssetRefFields(asset);
              saveProject();
              rerender();
              return true;
            },
            onPublish: () => publishToShowcase({ mediaType: "image", asset, refItem: g, filePath: g.path, project }, notify),
            onDelete: async () => {
              const ok = await removeRefImageFromAsset(asset, { refId: g.id, path: g.path }, { saveProject, rerender });
              if (ok) notify("已移除参考图", "ok");
              return ok;
            },
            deleteLabel: "移除参考图",
          };
        }),
      });
    };

    const grid = el("div", "dr-ref-gallery");
    const itemEls = new Map();
    const promptHost = el("div", "dr-col-xs");
    let renderPromptHost = () => {};
    const selectRefInPlace = (targetItem) => {
      if (!targetItem) return;
      if (targetItem.id === activeRefId) return;
      activeRefId = targetItem.id;
      if (assetKey) selectedRefByAsset.set(assetKey, targetItem.id);
      for (const [id, node] of itemEls.entries()) {
        node.classList.toggle("is-selected", id === targetItem.id);
      }
      renderPromptHost(targetItem);
    };

    asset.refGallery.forEach((item) => {
      const isPh = !String(item.path || "").trim();
      const refName = String(item.label || "").trim() || (isPh ? "待补图" : (imageBaseNameOf(item.path).replace(/\.[^.]+$/, "") || "参考图"));
      const isSelected = !!(initialSelRef && initialSelRef.id === item.id);
      const it = el("div", "dr-rg-item" + (item.isPrimary ? " is-primary" : "") + (isPh ? " is-placeholder" : "") + (isSelected ? " is-selected" : ""));
      if (!isPh && item.path) bindFileDrag(it, item.path, { workId: project && project.id, source: "ref-gallery" });
      itemEls.set(item.id, it);
      it.onclick = () => {
        selectRefInPlace(item);
      };
      const th = el("div", "dr-rg-thumb" + (isPh ? " is-empty" : ""));
      if (isPh) {
        th.title = `${refName} · 点击选择图片填入此占位槽位`;
        th.append(el("span", "dr-rg-ph-icon", "+"), el("span", "dr-rg-ph-txt", "待补图"));
        th.onclick = (ev) => {
          ev.stopPropagation();
          selectRefInPlace(item);
          fillPlaceholderSlot(item);
        };
      } else {
        attachImageHoverName(th, refName);
        th.title = `${refName} · 点击放大预览与查看提示词`;
        th.appendChild(createThumbImg(item.path, { edge: 320, container: th, fallbackText: item.label || "图" }));
        th.onclick = (ev) => {
          ev.stopPropagation();
          selectRefInPlace(item);
          openRefGalleryPreview(item);
        };
      }

      const meta = el("div", "dr-rg-meta");
      const rSel = el("select", "dr-select sm");
      rSel.style.cssText = "height:20px;font-size:10px;padding:0 3px;";
      (C().ASSET_REF_ROLES || []).forEach((rl) => {
        const o = el("option", "", rl.label);
        o.value = rl.id;
        if (item.role === rl.id) o.selected = true;
        rSel.appendChild(o);
      });
      rSel.onclick = (ev) => ev.stopPropagation();
      rSel.onchange = () => { item.role = rSel.value; C().syncAssetRefFields(asset); saveProject(); };

      const btnR = el("div", "dr-row dr-between");
      const pBtn = isPh
        ? el("button", "dr-btn xs cyan", "补图")
        : el("button", "dr-btn xs" + (item.isPrimary ? " pri" : ""), item.isPrimary ? "主图" : "设主图");
      pBtn.type = "button";
      pBtn.style.cssText = "height:18px;font-size:9.5px;padding:0 5px;";
      pBtn.onclick = (ev) => {
        ev.stopPropagation();
        if (isPh) {
          fillPlaceholderSlot(item);
          return;
        }
        asset.refGallery.forEach((g) => { g.isPrimary = g.id === item.id; });
        C().syncAssetRefFields(asset);
        saveProject();
        rerender();
      };
      const rmBtn = el("button", "dr-btn xs bad", "✕");
      rmBtn.type = "button";
      rmBtn.style.cssText = "height:18px;font-size:9.5px;padding:0 4px;";
      const rmItem = () => {
        void removeRefImageFromAsset(asset, { refId: item.id, path: item.path }, { saveProject, rerender });
      };
      rmBtn.onclick = (ev) => { ev.stopPropagation(); rmItem(); };
      const refTok = (typeof C().formatAssetRefToken === "function")
        ? C().formatAssetRefToken(asset, item)
        : `@${asset.handle || asset.name}`;
      it.addEventListener("contextmenu", (ev) => {
        openContextMenu(ev, [
          { header: isPh ? `${refName}（占位子图）` : refName },
          isPh ? { label: "补图（导入图片填入此槽位）", onClick: () => fillPlaceholderSlot(item) } : null,
          !isPh ? { label: "预览图片与提示词", onClick: () => openRefGalleryPreview(item) } : null,
          { label: `复制 @引用（${refTok}）`, onClick: () => copyText(refTok, `已复制 ${refTok}`, notify) },
          typeof openModal === "function" ? {
            label: "设置 @子引用别名（handle）",
            onClick: () => openRenameModal({
              openModal,
              closeModal,
              title: "设置子参考图 @引用别名",
              label: `用于唯一标识该图（如 he → @${asset.handle || asset.name}/he）：`,
              value: String(item.handle || ""),
              onConfirm: (next) => {
                item.handle = String(next || "").trim().replace(/^@+/, "");
                C().syncAssetRefFields(asset);
                saveProject();
                rerender();
                notify("已更新子参考图 @别名", "ok");
              },
            }),
          } : null,
          typeof openModal === "function" ? {
            label: "重命名标签",
            onClick: () => openRenameModal({
              openModal,
              closeModal,
              title: "重命名参考图标签",
              label: "输入新的标签名：",
              value: refName,
              onConfirm: (next) => { item.label = next; C().syncAssetRefFields(asset); saveProject(); rerender(); notify("已重命名参考图", "ok"); },
            }),
          } : null,
          (!isPh && !item.isPrimary) ? {
            label: "设为主图",
            onClick: () => {
              asset.refGallery.forEach((g) => { g.isPrimary = g.id === item.id; });
              C().syncAssetRefFields(asset);
              saveProject();
              rerender();
            },
          } : null,
          !isPh ? {
            label: "↑ 上传到展示区…",
            onClick: () => publishToShowcase({ mediaType: "image", asset, refItem: item, filePath: item.path, project }, notify),
          } : null,
          !isPh ? { label: "在资源管理器中显示", onClick: () => revealFileInExplorer(item.path, notify) } : null,
          { sep: true },
          { label: isPh ? "移除占位子图" : "移除参考图", danger: true, onClick: rmItem },
        ], { anchorEl: it });
      });
      const nmEl = el("div", "dr-rg-name", refName);
      nmEl.title = `${refName}（双击重命名）`;
      if (typeof openModal === "function") {
        nmEl.ondblclick = (ev) => {
          ev.stopPropagation();
          openRenameModal({
            openModal,
            closeModal,
            title: "重命名参考图标签",
            label: "输入新的标签名：",
            value: refName,
            onConfirm: (next) => { item.label = next; C().syncAssetRefFields(asset); saveProject(); rerender(); notify("已重命名参考图", "ok"); },
          });
        };
      }
      const handleEl = el("div", "dr-rg-handle", refTok);
      handleEl.title = `唯一 @引用字段：${refTok}\n点击复制，右键可设置简短别名`;
      handleEl.onclick = (ev) => {
        ev.stopPropagation();
        copyText(refTok, `已复制 ${refTok}`, notify, handleEl);
      };
      btnR.append(pBtn, rmBtn);
      meta.append(nmEl, handleEl, rSel, btnR);
      it.append(th, meta);
      grid.appendChild(it);
    });
    card.appendChild(grid);

    // 选中参考图的提示词调取栏（优先参考图记录 → 内嵌 PNG/侧车元数据 → 资产模型提示词），直接标注品牌
    renderPromptHost = (selRef) => {
      promptHost.innerHTML = "";
      if (!selRef) return;
      const isPhSel = !String(selRef.path || "").trim();
      const selName = String(selRef.label || "").trim() || (isPhSel ? "待补图" : (imageBaseNameOf(selRef.path).replace(/\.[^.]+$/, "") || "参考图"));
      const pBox = el("div", "dr-rg-prompt-box");
      const pHd = el("div", "dr-rg-prompt-hd");
      const pLt = el("div", "dr-rg-prompt-lt");
      const pTitle = el("span", "dr-rg-prompt-title", isPhSel ? `占位子图：${selName}` : `选中：${selName}`);
      pTitle.title = selName;
      pLt.append(pTitle);
      const brandChip = el("span", "dr-chip", "检测中…");
      pLt.appendChild(brandChip);
      const pRt = el("div", "dr-rg-prompt-rt");
      const isEditing = editingRefPromptIds.has(selRef.id);
      const editBtn = el("button", "dr-btn xs", isEditing ? "完成" : "编辑");
      editBtn.type = "button";
      editBtn.onclick = () => {
        if (isEditing) {
          editingRefPromptIds.delete(selRef.id);
          C().syncAssetRefFields(asset);
          saveProject();
        } else {
          editingRefPromptIds.add(selRef.id);
        }
        renderPromptHost(selRef);
      };
      pRt.appendChild(editBtn);
      pHd.append(pLt, pRt);
      pBox.appendChild(pHd);

      const contentSlot = el("div", "dr-col-xs");
      pBox.appendChild(contentSlot);

      const renderPromptContent = (info) => {
        contentSlot.innerHTML = "";
        while (pRt.children.length > 1) pRt.removeChild(pRt.firstChild);
        const brandLabel = resolveImageBrandLabel((info && (info.brand || info.model)) || selRef.model || "");
        const srcText = (info && info.source) || "";
        const rawModel = (info && info.model) || selRef.model || "";
        if (isEditing) {
          const catalog = (C() && Array.isArray(C().IMAGE_PROMPT_TARGETS)) ? C().IMAGE_PROMPT_TARGETS : [];
          const presetIds = new Set(catalog.map((b) => b.id));
          const curRaw = String(selRef.model || (info && info.model) || "").trim();
          const curCid = (C() && typeof C().canonicalBrandId === "function" && curRaw) ? C().canonicalBrandId(curRaw, "image") : "";
          const isPresetMatch = !!(curCid && presetIds.has(curCid) && curCid !== "custom");

          const copyEditBtn = el("button", "dr-btn xs", "复制提示词");
          copyEditBtn.type = "button";
          const syncCopyEditState = () => {
            copyEditBtn.disabled = !String(selRef.prompt || "").trim();
          };
          copyEditBtn.onclick = () => copyText(String(selRef.prompt || ""), "已复制提示词", notify, copyEditBtn);
          pRt.insertBefore(copyEditBtn, editBtn);

          const brandRow = el("div", "dr-rg-edit-row");
          brandRow.appendChild(el("span", "dr-mu", "品牌"));
          const bSel = el("select", "dr-select sm");
          const emptyOpt = el("option", "", "未标注品牌");
          emptyOpt.value = "";
          bSel.appendChild(emptyOpt);
          catalog.forEach((b) => {
            const opt = el("option", "", b.label);
            opt.value = b.id;
            if ((isPresetMatch && curCid === b.id) || (!isPresetMatch && curRaw && b.id === "custom")) {
              opt.selected = true;
            }
            bSel.appendChild(opt);
          });
          const customInp = el("input", "dr-input sm");
          customInp.placeholder = "输入自定义品牌/模型名…";
          customInp.value = (!isPresetMatch && curRaw) ? curRaw : "";
          customInp.style.display = bSel.value === "custom" ? "" : "none";
          const syncBrandChip = () => {
            const nextLbl = resolveImageBrandLabel(selRef.model || "");
            brandChip.textContent = nextLbl || "未标注品牌";
            brandChip.className = nextLbl ? "dr-chip dr-rg-brand" : "dr-chip";
            brandChip.title = selRef.model ? `品牌：${nextLbl}（${selRef.model}）` : "未标注品牌";
          };
          bSel.onchange = () => {
            if (bSel.value === "custom") {
              customInp.style.display = "";
              selRef.model = customInp.value.trim();
              try { customInp.focus(); } catch (_) {}
            } else {
              customInp.style.display = "none";
              selRef.model = bSel.value;
            }
            syncBrandChip();
            C().syncAssetRefFields(asset);
            saveProject(true);
          };
          customInp.oninput = () => {
            selRef.model = customInp.value.trim();
            syncBrandChip();
            saveProject(true);
          };
          brandRow.append(bSel, customInp);
          contentSlot.appendChild(brandRow);

          const ta = document.createElement("textarea");
          ta.className = "dr-textarea sm dr-mono";
          ta.rows = 4;
          ta.value = String(selRef.prompt || (isPhSel ? "" : (info && info.prompt)) || "");
          ta.placeholder = isPhSel ? "填写该占位子图的独立生成提示词…" : "记录该参考图的生成提示词…";
          ta.oninput = () => { selRef.prompt = ta.value; syncCopyEditState(); saveProject(true); };
          ta.onchange = () => { selRef.prompt = ta.value; syncCopyEditState(); C().syncAssetRefFields(asset); saveProject(); };
          contentSlot.appendChild(ta);

          const negInp = el("input", "dr-input sm dr-mono");
          negInp.value = String(selRef.negativePrompt || (isPhSel ? "" : (info && info.negativePrompt)) || "");
          negInp.placeholder = "反向提示词（可选）";
          negInp.oninput = () => { selRef.negativePrompt = negInp.value; saveProject(true); };
          negInp.onchange = () => { selRef.negativePrompt = negInp.value; C().syncAssetRefFields(asset); saveProject(); };
          contentSlot.appendChild(negInp);

          const curRefParams = C().formatBrandParamsText(selRef.params || (isPhSel ? "" : (info && info.params)), selRef.model || (info && info.brand));
          if (curRefParams !== selRef.params && selRef.params) selRef.params = curRefParams;
          if (C().brandSupportsInlineParams(selRef.model || (info && info.brand) || "", "image") || curRefParams) {
            const parInp = el("input", "dr-input sm dr-mono");
            parInp.value = curRefParams;
            parInp.placeholder = "参数（可选，如 --ar 16:9 --v 6.1）";
            parInp.oninput = () => { selRef.params = parInp.value; saveProject(true); };
            parInp.onchange = () => { selRef.params = C().formatBrandParamsText(parInp.value, selRef.model); C().syncAssetRefFields(asset); saveProject(); };
            contentSlot.appendChild(parInp);
          }

          syncBrandChip();
          syncCopyEditState();
          return;
        }
        if (info && info.prompt) {
          brandChip.textContent = brandLabel || "未标注品牌";
          brandChip.className = brandLabel ? "dr-chip dr-rg-brand" : "dr-chip";
          brandChip.title = [srcText ? `来源：${srcText}` : "", rawModel ? `原始模型：${rawModel}` : ""].filter(Boolean).join(" · ") || "参考图提示词";
          const txt = el("div", "dr-rg-prompt-text dr-mono", info.prompt);
          contentSlot.appendChild(txt);
          if (info.negativePrompt) {
            contentSlot.appendChild(el("div", "dr-mu dr-mono", `反向：${info.negativePrompt}`));
          }
          if (info.params) {
            contentSlot.appendChild(el("div", "dr-mu dr-mono", `参数：${info.params}`));
          }
          const copyB = el("button", "dr-btn xs", "复制提示词");
          copyB.type = "button";
          copyB.onclick = () => copyText(info.prompt, "已复制提示词", notify, copyB);
          pRt.insertBefore(copyB, editBtn);
        } else {
          brandChip.textContent = brandLabel || "未标注品牌";
          brandChip.className = brandLabel ? "dr-chip dr-rg-brand" : "dr-chip";
          brandChip.title = rawModel ? `原始模型：${rawModel}` : "暂无提示词";
          contentSlot.appendChild(el("div", "dr-mu", isPhSel ? "占位子图尚无独立提示词，点击「编辑」填写或点击「补图」导入图片。" : "暂无提示词，点击「编辑」可填写提示词与品牌。"));
        }
        if (!isPhSel && selRef.path) {
          const scImgB = el("button", "dr-btn xs", "↑ 展示区");
          scImgB.type = "button";
          scImgB.title = "一键上传此参考图到展示区（携带关键提示词）";
          scImgB.onclick = () => publishToShowcase({ mediaType: "image", asset, refItem: selRef, filePath: selRef.path, project }, notify);
          pRt.insertBefore(scImgB, editBtn);
        }
      };

      if (isPhSel) {
        const phInfo = String(selRef.prompt || "").trim()
          ? {
              prompt: String(selRef.prompt).trim(),
              negativePrompt: String(selRef.negativePrompt || "").trim(),
              model: String(selRef.model || "").trim(),
              brand: resolveImageBrandLabel(selRef.model || ""),
              params: C().formatBrandParamsText(selRef.params, selRef.model),
              source: "占位子图独立提示词",
            }
          : null;
        renderPromptContent(phInfo);
      } else {
        const directRefInfo = selRef.prompt ? resolveAssetPromptInfo(asset, selRef, { includeBaseSpec: false }) : null;
        if (directRefInfo) {
          renderPromptContent(directRefInfo);
        } else {
          const cachedMeta = imagePromptCache.get(selRef.path);
          if (cachedMeta) {
            renderPromptContent(cachedMeta.hasPrompt ? cachedMeta : resolveAssetPromptInfo(asset, null, { includeBaseSpec: false }));
          } else {
            renderPromptContent(resolveAssetPromptInfo(asset, null, { includeBaseSpec: false }));
            probeImagePrompt(selRef.path).then((metaRes) => {
              if (!pBox.isConnected) return;
              if (metaRes && metaRes.hasPrompt) renderPromptContent(metaRes);
            });
          }
        }
      }
      promptHost.appendChild(pBox);
    };
    renderPromptHost(initialSelRef);
    card.appendChild(promptHost);
    card.__syncRefGallerySel = (refId) => {
      const target = asset.refGallery.find((x) => x.id === refId);
      if (target) selectRefInPlace(target);
    };
    return card;
  }

  window.MTDirectorStudio = {
    resolveAssetPromptInfo,
    probeImagePrompt,
    attachImageHoverName,
    globalModeForAsset,
    renderGlobalView,
    renderHubView,
    renderSpecForm,
    renderPromptTargetsBar,
    renderAssetRefGallery,
    renderAudioRefGallery,
    stopCardAudio,
    toggleCardAudio,
    syncCardAudioBtnState,
    createVoiceAudioIconBtn,
    renderMarkdownPreview,
    createMarkdownEditor,
    renderMdHtml,
    formatAuditTs,
    createAutoTextarea,
    createThumbImg,
    thumbUrlOf,
    peekMediaFile,
    openDirectorPreview,
    closeDirectorPreview,
    openContextMenu,
    closeContextMenu,
    openRenameModal,
    openConfirmModal,
    openVideoFixModal,
    openImageRefineModal,
    hasActiveImageRefineJob,
    getActiveVoiceGenJob,
    hasActiveVoiceGenJob,
    openCharacterBatchBreezeModal,
    openVideoLibBatchPostModal,
    revealFileInExplorer,
    publishToShowcase,
    showCopyTooltip,
    showMcpPromptPopover,
    closeMcpPromptPopover,
  };
})();
