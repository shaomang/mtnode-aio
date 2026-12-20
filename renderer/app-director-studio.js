"use strict";
/* ============================================================================
 * renderer/app-director-studio.js — 导演台后半程两阶段（原生 MTNode 风格）
 *   stage 4: 配音与成片（真实连播预览 / 混音字幕 / FFmpeg 成片 / NLE 工程导出）
 *   stage 5: 画布与中控（双向画布采集与推送 / 后端健康 / 任务队列 / 护栏 / 审计 / MCP）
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

  function mediaUrlOf(p) {
    if (!p) return "";
    try {
      if (api().toFileUrl) return api().toFileUrl(p);
    } catch (_) {}
    return p;
  }

  /* ── 阶段 4：配音与成片 ─────────────────────────────────────────────────── */
  function renderDeliveryView(host, ctx) {
    const { state, project, episode, saveProject, rerender, notify } = ctx;
    host.style.gridTemplateColumns = "minmax(0, 1fr)";
    host.style.gridTemplateRows = "minmax(0, 1fr) 268px";

    const upper = el("div");
    upper.style.cssText = "display:grid;grid-template-columns:minmax(0,1fr) 360px;min-height:0;overflow:hidden;";
    host.appendChild(upper);

    const { entries, totalSec } = C().buildTimelineEntries(episode);
    const activeIdx = Math.max(0, Math.min(Math.max(0, entries.length - 1), state.tlIndex || 0));
    const curEntry = entries[activeIdx] || null;
    const curFound = curEntry ? C().findShot(project, curEntry.shotId) : null;
    const curTake = curFound ? C().selectedTakeOf(curFound.shot) : null;

    // 左上：真实监视器
    const pv = el("div", "dr-pn bg");
    pv.style.cssText = "padding:12px 16px;align-items:center;justify-content:center;gap:10px;";
    const ar = state.tlAspect || (project.look && project.look.aspectRatio) || "16:9";
    const box = el("div", "dr-media-box" + (curTake && curTake.path ? " has-media" : ""));
    box.style.cssText =
      ar === "9:16"
        ? "height:min(350px,calc(100% - 46px));aspect-ratio:9/16;max-width:100%;"
        : ar === "1:1"
          ? "height:min(330px,calc(100% - 46px));aspect-ratio:1/1;max-width:100%;"
          : "width:min(680px,95%);max-height:calc(100% - 46px);aspect-ratio:16/9;";

    if (curTake && curTake.path && /\.(mp4|mov|webm|mkv)$/i.test(curTake.path)) {
      const v = document.createElement("video");
      v.src = mediaUrlOf(curTake.path);
      v.controls = true;
      box.appendChild(v);
    } else if (curTake && curTake.path && /\.(png|jpe?g|webp|bmp)$/i.test(curTake.path)) {
      const img = document.createElement("img");
      img.src = mediaUrlOf(curTake.path);
      box.appendChild(img);
    } else if (curEntry) {
      box.appendChild(el("div", "dr-mono", `${curEntry.code} · ${curEntry.durationSec.toFixed(1)}s`));
      box.appendChild(el("div", "dr-mu", "该镜头尚未生成媒体（渲染成片时自动使用纯色占位卡）"));
    } else {
      box.appendChild(el("div", "dr-mu", "暂无镜头，请先在「剧本与分镜」添加镜头。"));
    }

    const comp = (episode && episode.compliance) || {};
    if (curEntry && comp.explicitBadge !== false) {
      box.appendChild(el("span", "dr-ov tr", comp.badgeText || "AI 生成"));
    }
    if (curEntry && curEntry.dialogue && curEntry.dialogue.text) {
      const sub = el("div", "", curEntry.dialogue.text);
      sub.style.cssText =
        "position:absolute;bottom:14px;left:14px;right:14px;text-align:center;font-size:14px;font-weight:600;color:#fff;text-shadow:0 1px 4px rgba(0,0,0,0.9);pointer-events:none;";
      box.appendChild(sub);
    }
    pv.appendChild(box);

    const ctrl = el("div", "dr-row");
    const prevB = el("button", "dr-btn sm", "⏮");
    prevB.disabled = activeIdx <= 0;
    prevB.onclick = () => { state.tlIndex = Math.max(0, activeIdx - 1); rerender(); };
    const playB = el("button", "dr-btn pri sm", state.tlPlaying ? "⏸ 暂停" : "▶ 连播预览");
    playB.onclick = () => ctx.toggleAnimatic();
    const nextB = el("button", "dr-btn sm", "⏭");
    nextB.disabled = activeIdx >= entries.length - 1;
    nextB.onclick = () => { state.tlIndex = Math.min(Math.max(0, entries.length - 1), activeIdx + 1); rerender(); };
    const tc = el("span", "dr-mono dr-mu", `${(curEntry ? curEntry.startSec : 0).toFixed(1)}s / ${totalSec.toFixed(1)}s`);
    const arSeg = el("div", "dr-seg");
    ["16:9", "9:16", "1:1"].forEach((ratio) => {
      const b = el("button", ar === ratio ? "on" : "", ratio);
      b.onclick = () => { state.tlAspect = ratio; rerender(); };
      arSeg.appendChild(b);
    });
    ctrl.append(prevB, playB, nextB, tc, arSeg);
    pv.appendChild(ctrl);
    if (curEntry && curEntry.dialogue && curEntry.dialogue.audioPath) {
      const aud = document.createElement("audio");
      aud.src = mediaUrlOf(curEntry.dialogue.audioPath);
      aud.controls = true;
      aud.style.cssText = "height:28px;width:min(420px,90%);";
      pv.appendChild(aud);
    }
    upper.appendChild(pv);

    // 右上：混音与字幕 / 渲染成片 / 工程导出
    const right = el("div", "dr-pn dr-bdl");
    const tab = state.tlTab || "render";
    const rPh = el("div", "dr-ph");
    const seg = el("div", "dr-seg");
    [["mix", "混音与字幕"], ["render", "渲染成片"], ["nle", "工程导出"]].forEach(([id, lbl]) => {
      const b = el("button", tab === id ? "on" : "", lbl);
      b.onclick = () => { state.tlTab = id; rerender(); };
      seg.appendChild(b);
    });
    rPh.appendChild(seg);
    right.appendChild(rPh);

    const rb = el("div", "dr-scroll");
    if (tab === "mix") {
      if (!episode.audioMix) episode.audioMix = { ducking: true, targetLufs: -14, bgmVolume: 0.6, sfxVolume: 0.85, voiceVolume: 1.0 };
      const am = episode.audioMix;
      const s1 = el("div", "dr-sec");
      s1.appendChild(el("div", "dr-lbl", "混音与响度"));
      const kv = el("div", "dr-kv");
      kv.appendChild(el("span", "", "目标响度"));
      const lufsSel = el("select", "dr-select");
      [["-14", "-14 LUFS（短视频 / 流媒体）"], ["-23", "-23 LUFS（广播规范）"]].forEach(([v, lbl]) => {
        const op = el("option", "", lbl);
        op.value = v;
        if (String(am.targetLufs || -14) === v) op.selected = true;
        lufsSel.appendChild(op);
      });
      lufsSel.onchange = () => { am.targetLufs = Number(lufsSel.value); saveProject(); };
      kv.appendChild(lufsSel);
      kv.appendChild(el("span", "", "自动闪避"));
      const dkL = el("label", "dr-row");
      const dkC = document.createElement("input");
      dkC.type = "checkbox";
      dkC.checked = am.ducking !== false;
      dkC.onchange = () => { am.ducking = dkC.checked; saveProject(); };
      dkL.append(dkC, el("span", "", "对白出现时压低 BGM/SFX"));
      kv.appendChild(dkL);
      s1.appendChild(kv);
      [["voiceVolume", "对白音量"], ["sfxVolume", "音效音量"], ["bgmVolume", "配乐音量"]].forEach(([k, lbl]) => {
        const row = el("div", "dr-row dr-between");
        row.style.marginTop = "6px";
        const inp = document.createElement("input");
        inp.type = "range";
        inp.min = "0";
        inp.max = "1.5";
        inp.step = "0.05";
        inp.value = String(am[k] != null ? am[k] : 0.8);
        const val = el("span", "dr-mono dr-mu", Math.round((am[k] != null ? am[k] : 0.8) * 100) + "%");
        inp.oninput = () => { am[k] = Number(inp.value); val.textContent = Math.round(am[k] * 100) + "%"; };
        inp.onchange = () => saveProject();
        row.append(el("span", "", lbl), inp, val);
        s1.appendChild(row);
      });
      rb.appendChild(s1);

      const s2 = el("div", "dr-sec");
      s2.appendChild(el("div", "dr-lbl", "SRT 字幕预览"));
      const ta = el("textarea", "dr-textarea dr-mono");
      ta.rows = 8;
      ta.readOnly = true;
      ta.value = C().buildSrt(episode) || "暂无对白字幕（在镜头检查器填写对白后自动生成）。";
      s2.appendChild(ta);
      const cp = el("button", "dr-btn sm", "复制 SRT");
      cp.style.marginTop = "6px";
      cp.onclick = async () => {
        if (typeof appClipboardWrite === "function") {
          const r = await appClipboardWrite(ta.value);
          if (r && r.ok) notify("已复制 SRT 字幕", "ok");
          else notify("复制失败：" + ((r && r.error) || ""), "err");
        }
      };
      s2.appendChild(cp);
      rb.appendChild(s2);
    } else if (tab === "render") {
      const s1 = el("div", "dr-sec");
      s1.appendChild(el("div", "dr-lbl", "FFmpeg 成片设置"));
      const kv = el("div", "dr-kv");
      kv.appendChild(el("span", "", "FFmpeg"));
      const ff = state.ffmpegStatus || {};
      kv.appendChild(el("span", "dr-bd " + (ff.available ? "ok" : "er"), ff.available ? `就绪（${ff.source || "系统"}）` : "未找到 ffmpeg"));
      kv.appendChild(el("span", "", "分辨率"));
      const resSel = el("select", "dr-select");
      ["480p", "720p", "1080p", "4k"].forEach((rv) => {
        const op = el("option", "", rv.toUpperCase());
        op.value = rv;
        if ((state.exportRes || (project.look && project.look.resolution) || "720p") === rv) op.selected = true;
        resSel.appendChild(op);
      });
      resSel.onchange = () => { state.exportRes = resSel.value; };
      kv.appendChild(resSel);
      s1.appendChild(kv);
      rb.appendChild(s1);

      const s2 = el("div", "dr-sec");
      s2.appendChild(el("div", "dr-lbl", "AIGC 合规标识"));
      if (!episode.compliance) episode.compliance = { explicitBadge: true, badgeText: "AI 生成", implicitMeta: true, c2paNote: true };
      const cp = episode.compliance;
      [["explicitBadge", "预览叠加「AI 生成」角标"], ["implicitMeta", "写入元数据 AIGC-Generated"], ["c2paNote", "附加 C2PA 兼容说明"]].forEach(([k, lbl]) => {
        const l = el("label", "dr-row");
        l.style.marginBottom = "5px";
        const chk = document.createElement("input");
        chk.type = "checkbox";
        chk.checked = cp[k] !== false;
        chk.onchange = () => { cp[k] = chk.checked; saveProject(); rerender(); };
        l.append(chk, el("span", "", lbl));
        s2.appendChild(l);
      });
      rb.appendChild(s2);

      if (state.lastRenderedPath) {
        const s3 = el("div", "dr-sec");
        s3.appendChild(el("div", "dr-lbl", "最近渲染成片"));
        s3.appendChild(el("div", "dr-mono dr-mu", state.lastRenderedPath));
        const rRow = el("div", "dr-row");
        rRow.style.marginTop = "6px";
        const openB = el("button", "dr-btn sm", "播放成片");
        openB.onclick = () => api().shellOpenPath && api().shellOpenPath(state.lastRenderedPath);
        const dirB = el("button", "dr-btn sm", "打开目录");
        dirB.onclick = () => api().shellShowItem && api().shellShowItem(state.lastRenderedPath);
        rRow.append(openB, dirB);
        s3.appendChild(rRow);
        rb.appendChild(s3);
      }
    } else {
      const s = el("div", "dr-sec");
      s.appendChild(el("div", "dr-lbl", "导出专业剪辑工程（剪映 / Premiere / Resolve）"));
      const fmts = state.exportFormats || (state.exportFormats = { jianying: true, fcpxml: true, otio: true, edl: true, srt: true, stems: false });
      const wrap = el("div", "dr-row dr-wrap");
      [["jianying", "剪映草稿"], ["fcpxml", "FCPXML v1.10"], ["otio", "OTIO JSON"], ["edl", "EDL CMX3600"], ["srt", "SRT 字幕"], ["stems", "复制分轨素材 stems/"]].forEach(([k, lbl]) => {
        const c = el("button", "dr-chip" + (fmts[k] ? " on" : ""), (fmts[k] ? "✓ " : "") + lbl);
        c.onclick = () => { fmts[k] = !fmts[k]; rerender(); };
        wrap.appendChild(c);
      });
      s.appendChild(wrap);
      rb.appendChild(s);
    }
    right.appendChild(rb);

    const rf = el("div", "dr-sec dr-row dr-between dr-bdt");
    rf.style.borderBottom = "0";
    const expNle = el("button", "dr-btn", "导出工程包");
    expNle.onclick = () => ctx.exportNleBundleNow();
    const expMp4 = el("button", "dr-btn pri", "渲染导出 MP4");
    expMp4.onclick = () => ctx.exportMp4Now();
    rf.append(expNle, expMp4);
    right.appendChild(rf);
    upper.appendChild(right);

    // 底部多轨时间线
    const tl = el("div", "dr-pn dr-bdt");
    const tlPh = el("div", "dr-ph");
    tlPh.append(
      el("span", "", `时间线 · ${episode.title}（${entries.length} 镜 · ${totalSec.toFixed(1)}s）`),
      el("div", "dr-row"),
    );
    const sfxBtn = el("button", "dr-btn sm", "＋ 导入音效/配乐");
    sfxBtn.onclick = () => ctx.importAudioClip("sfx");
    const bgmBtn = el("button", "dr-btn cyan sm", "YuE2 生成配乐");
    bgmBtn.onclick = () => ctx.generateEpisodeBgm();
    tlPh.lastChild.append(sfxBtn, bgmBtn);
    tl.appendChild(tlPh);

    const wrap = el("div", "dr-tl-wrap");
    const denom = Math.max(10, totalSec);
    const pct = (s) => ((s / denom) * 100).toFixed(2) + "%";

    // V1
    const vTrk = el("div", "dr-trk");
    vTrk.appendChild(el("div", "dr-trk-hd", "V1 镜头"));
    const vLn = el("div", "dr-trk-ln");
    entries.forEach((e, i) => {
      const cl = el("div", "dr-clip" + (i === activeIdx ? " on" : ""), `${e.code} (${e.durationSec}s)`);
      cl.style.cssText = `left:${pct(e.startSec)};width:calc(${pct(e.durationSec)} - 2px);`;
      cl.onclick = () => { state.tlIndex = i; state.selectedShotId = e.shotId; rerender(); };
      vLn.appendChild(cl);
    });
    vTrk.appendChild(vLn);
    wrap.appendChild(vTrk);

    // T1
    const tTrk = el("div", "dr-trk");
    tTrk.style.minHeight = "34px";
    tTrk.appendChild(el("div", "dr-trk-hd", "T1 字幕"));
    const tLn = el("div", "dr-trk-ln");
    entries.forEach((e) => {
      if (!e.dialogue || !e.dialogue.text) return;
      const cl = el("div", "dr-clip", e.dialogue.text);
      cl.style.cssText = `left:${pct(e.startSec)};width:${pct(Math.min(e.durationSec, Number(e.dialogue.durationSec) || e.durationSec))};`;
      tLn.appendChild(cl);
    });
    tTrk.appendChild(tLn);
    wrap.appendChild(tTrk);

    // A1 对白
    const a1 = el("div", "dr-trk");
    a1.appendChild(el("div", "dr-trk-hd", "A1 对白"));
    const a1Ln = el("div", "dr-trk-ln");
    entries.forEach((e) => {
      if (!e.dialogue || !e.dialogue.audioPath) return;
      const cl = el("div", "dr-clip dlg", `♪ ${e.code} 对白`);
      cl.style.cssText = `left:${pct(e.startSec)};width:${pct(Math.min(e.durationSec, Number(e.dialogue.durationSec) || e.durationSec))};`;
      a1Ln.appendChild(cl);
    });
    a1.appendChild(a1Ln);
    wrap.appendChild(a1);

    // A2 音效 / A3 配乐
    const extra = episode.timelineExtra || { sfxClips: [], bgmClips: [] };
    [
      ["A2 音效", "sfxClips", "sfx"],
      ["A3 配乐", "bgmClips", "bgm"],
    ].forEach(([lbl, key, cls]) => {
      const trk = el("div", "dr-trk");
      trk.appendChild(el("div", "dr-trk-hd", lbl));
      const ln = el("div", "dr-trk-ln");
      (extra[key] || []).forEach((clip, ci) => {
        const cl = el("div", "dr-clip " + cls, (clip.label || lbl) + " ×");
        cl.title = "点击移除";
        cl.style.cssText = `left:${pct(clip.startSec || 0)};width:${pct(Math.min(denom, clip.durationSec || 10))};`;
        cl.onclick = () => {
          extra[key].splice(ci, 1);
          saveProject();
          rerender();
        };
        ln.appendChild(cl);
      });
      trk.appendChild(ln);
      wrap.appendChild(trk);
    });
    tl.appendChild(wrap);
    host.appendChild(tl);
  }

  /* ── 阶段 5：画布与中控 ─────────────────────────────────────────────────── */
  function renderHubView(host, ctx) {
    const { state, project, episode, saveProject, rerender, notify } = ctx;
    host.style.gridTemplateColumns = "minmax(0, 1fr)";
    host.style.gridTemplateRows = "minmax(0, 1fr)";

    const page = el("div", "dr-pn bg dr-scroll");
    page.style.cssText = "padding:14px;display:flex;flex-direction:column;gap:14px;";

    // 1. KPI 总览
    const allShots = C().allShotsInEpisode(episode).map((x) => x.shot);
    const readyCount = allShots.filter((s) => !!C().selectedTakeOf(s)).length;
    const approvedCount = allShots.filter((s) => s.status === "approved").length;
    const tasks = Array.isArray(project.tasks) ? project.tasks : [];
    const running = tasks.filter((t) => t.status === "running").length;
    const mat = state.modelMatrix || [];
    const healthyBackends = mat.filter((m) => m.healthy).length;

    const kpis = el("div", "dr-kpi-row");
    const addKpi = (lbl, val, sub) => {
      const c = el("div", "dr-card");
      c.style.padding = "10px 12px";
      c.appendChild(el("div", "dr-mu", lbl));
      const v = el("div", "", val);
      v.style.cssText = "font-size:18px;font-weight:700;margin:2px 0;";
      c.append(v, el("div", "dr-mu", sub));
      kpis.appendChild(c);
    };
    addKpi("镜头进度", `${approvedCount} / ${allShots.length}`, `已有产出 ${readyCount} 镜`);
    addKpi("资产档案", String((project.assets || []).length), "支持 @ 引用与 rev 追踪");
    addKpi("可用引擎", `${healthyBackends} / ${mat.length}`, "含云端与本地后端");
    addKpi("运行中任务", String(running), `总记录 ${tasks.length}`);
    addKpi("FFmpeg", state.ffmpegStatus && state.ffmpegStatus.available ? "就绪" : "未找到", (state.ffmpegStatus && state.ffmpegStatus.source) || "导出 MP4 需要 FFmpeg");
    page.appendChild(kpis);

    // 2. 画布双向桥接（核心整合能力）
    const bridge = el("div", "dr-card");
    const bPh = el("div", "dr-ph");
    const wfName = (typeof S !== "undefined" && S && S.wf && S.wf.name) || "（未打开画布）";
    bPh.append(el("span", "", `画布双向桥接 · 当前画布：${wfName}`));
    const bBtns = el("div", "dr-row");
    const harvestBtn = el("button", "dr-btn cyan sm", "↙ 从当前画布采集素材/Take");
    harvestBtn.onclick = () => ctx.openCanvasHarvestModal();
    const pushBtn = el("button", "dr-btn pri sm", "↗ 同步本集镜头到新画布");
    pushBtn.onclick = async () => {
      if (!allShots.length) { notify("当前集暂无镜头", "warn"); return; }
      const r = await E().pushShotsToCanvas(project, allShots, `导演台_${project.name}_${episode.title}`);
      if (r.ok) notify(`已生成画布「${r.name}」（${r.nodeCount} 节点）`, "ok");
      else notify("推送失败：" + r.error, "err");
    };
    const manBtn = el("button", "dr-btn sm", "写入 manifest.json");
    manBtn.onclick = async () => {
      const r = await E().syncToManifest(project);
      if (r.ok) notify(`已同步 ${r.assetOk} 个资产到 ${r.root}\\manifest.json`, "ok");
      else notify(r.error, "warn");
    };
    bBtns.append(harvestBtn, pushBtn, manBtn);
    bPh.appendChild(bBtns);
    bridge.appendChild(bPh);

    const wfGrid = el("div", "dr-sec dr-row dr-wrap");
    wfGrid.style.borderBottom = "0";
    const wfs = (typeof S !== "undefined" && S && Array.isArray(S.workflows)) ? S.workflows : [];
    if (!wfs.length) {
      wfGrid.appendChild(el("span", "dr-mu", "暂无已保存的 MTNode 画布"));
    } else {
      wfs.slice(0, 16).forEach((wf) => {
        const ch = el("button", "dr-chip", `打开画布：${wf.name || wf.id}`);
        ch.onclick = () => {
          if (typeof setView === "function") setView("workflow");
          if (typeof loadWorkflow === "function") loadWorkflow(wf.id);
        };
        wfGrid.appendChild(ch);
      });
    }
    bridge.appendChild(wfGrid);
    page.appendChild(bridge);

    // 3. 双栏：引擎健康 + 任务队列/MCP/护栏
    const grid = el("div");
    grid.style.cssText = "display:grid;grid-template-columns:1fr 1fr;gap:12px;";

    // 左：引擎健康与快捷入口
    const engCard = el("div", "dr-card");
    const ePh = el("div", "dr-ph");
    ePh.append(el("span", "", "生成引擎与插件状态"));
    const eR = el("div", "dr-row");
    const refB = el("button", "dr-btn sm", "↻ 刷新");
    refB.onclick = () => ctx.refreshBackends();
    const setB = el("button", "dr-btn sm", "打开设置");
    setB.onclick = () => typeof openSettings === "function" && openSettings();
    const plgB = el("button", "dr-btn sm", "打开插件");
    plgB.onclick = () => typeof openPlugins === "function" && openPlugins();
    eR.append(refB, setB, plgB);
    ePh.appendChild(eR);
    engCard.appendChild(ePh);

    const eTbl = el("table", "dr-tbl");
    const eHead = document.createElement("thead");
    const eHr = document.createElement("tr");
    ["引擎", "类别", "来源", "状态"].forEach((h) => eHr.appendChild(el("th", "", h)));
    eHead.appendChild(eHr);
    eTbl.appendChild(eHead);
    const eBody = document.createElement("tbody");
    mat.forEach((m) => {
      const tr = document.createElement("tr");
      tr.append(
        el("td", "", m.label),
        el("td", "dr-mono dr-mu", m.category),
        el("td", "", m.local ? "本地/算力" : "云端 API"),
      );
      const stTd = document.createElement("td");
      stTd.appendChild(el("span", "dr-bd " + (m.healthy ? "ok" : m.installed ? "wa" : "mu"), m.statusText));
      tr.appendChild(stTd);
      eBody.appendChild(tr);
    });
    eTbl.appendChild(eBody);
    const eScroll = el("div", "dr-scroll");
    eScroll.style.maxHeight = "300px";
    eScroll.appendChild(eTbl);
    engCard.appendChild(eScroll);
    grid.appendChild(engCard);

    // 右：安全护栏 + MCP 状态 + 任务日志
    const rightCol = el("div");
    rightCol.style.cssText = "display:flex;flex-direction:column;gap:12px;";

    const polCard = el("div", "dr-card");
    polCard.appendChild(el("div", "dr-ph", "防误触护栏"));
    const polBody = el("div", "dr-sec");
    polBody.style.borderBottom = "0";
    if (!project.mcpPolicy) project.mcpPolicy = { confirmBatchAbove: 10, confirmOverwriteSelected: true, enforceConsent: true };
    const pol = project.mcpPolicy;
    [["confirmOverwriteSelected", "覆盖已选主 Take 前二次确认"], ["enforceConsent", "使用缺授权角色时阻断生成"]].forEach(([k, lbl]) => {
      const l = el("label", "dr-row");
      l.style.marginBottom = "6px";
      const c = document.createElement("input");
      c.type = "checkbox";
      c.checked = pol[k] !== false;
      c.onchange = () => { pol[k] = c.checked; saveProject(); };
      l.append(c, el("span", "", lbl));
      polBody.appendChild(l);
    });
    const bRow = el("div", "dr-row");
    const bInp = el("input", "dr-input");
    bInp.type = "number";
    bInp.min = "1";
    bInp.style.width = "64px";
    bInp.value = String(pol.confirmBatchAbove || 10);
    bInp.onchange = () => { pol.confirmBatchAbove = Math.max(1, Number(bInp.value) || 10); saveProject(); };
    bRow.append(el("span", "", "批量超过"), bInp, el("span", "", "镜时弹出确认"));
    polBody.appendChild(bRow);
    polCard.appendChild(polBody);
    rightCol.appendChild(polCard);

    const mcpCard = el("div", "dr-card");
    const live = state.mcpLive || { status: {}, audit: [] };
    const mPh = el("div", "dr-ph");
    mPh.append(el("span", "", "MTNode MCP 服务端"), el("span", "dr-bd " + (live.status.running ? "ok" : "mu"), live.status.running ? "运行中" : "未启动"));
    mcpCard.appendChild(mPh);
    const mBody = el("div", "dr-sec");
    mBody.style.borderBottom = "0";
    mBody.appendChild(el("div", "dr-mono dr-mu", live.status.url || (live.status.port ? `http://127.0.0.1:${live.status.port}/mcp` : "可在「设置 → 扩展能力管理」启动")));
    const rMcp = el("button", "dr-btn sm", "↻ 刷新 MCP 状态");
    rMcp.style.marginTop = "6px";
    rMcp.onclick = () => ctx.refreshMcp();
    mBody.appendChild(rMcp);
    mcpCard.appendChild(mBody);
    rightCol.appendChild(mcpCard);

    const taskCard = el("div", "dr-card");
    taskCard.appendChild(el("div", "dr-ph", "最近任务记录"));
    const tScroll = el("div", "dr-scroll");
    tScroll.style.maxHeight = "180px";
    if (!tasks.length) {
      tScroll.appendChild(el("div", "dr-mu", "暂无运行记录"));
      tScroll.lastChild.style.padding = "12px";
    } else {
      const tbl = el("table", "dr-tbl");
      const tb = document.createElement("tbody");
      tasks.slice(0, 20).forEach((tk) => {
        const tr = document.createElement("tr");
        tr.append(el("td", "dr-mono", tk.shotCode || "—"), el("td", "", tk.kind || ""), el("td", "", tk.model || ""));
        const stTd = document.createElement("td");
        stTd.appendChild(el("span", "dr-bd " + (tk.status === "completed" ? "ok" : tk.status === "failed" ? "er" : "run"), tk.statusText || tk.status));
        tr.appendChild(stTd);
        tb.appendChild(tr);
      });
      tbl.appendChild(tb);
      tScroll.appendChild(tbl);
    }
    taskCard.appendChild(tScroll);
    rightCol.appendChild(taskCard);

    grid.appendChild(rightCol);
    page.appendChild(grid);
    host.appendChild(page);
  }

  window.MTDirectorStudio = {
    renderDeliveryView,
    renderHubView,
  };
})();
