/* renderer/nodes/music-studio-nodes.js — UMS 系列 4 个任务型音乐制作节点
 *   1. music_studio_gen — 本地音乐生成（切换 ace_flash / ace_step / yue2）
 *   2. audio_stem_sep   — 音频分轨分离（stem-sep-local：HT-Demucs 6轨 / DeFormer / BS-RoFormer SW）
 *   3. audio_restore    — 音质修复 · Apollo（audio-restore-local：44.1kHz MP3 失真修复）
 *   4. audio_to_midi    — 音频转 MIDI · MuScriptor（audio-midi-local：Small / Medium / Large）
 *
 * 与 renderer/nodes/audio-music-nodes.js 同口径：复用 musicGenSlotText / mossMusicMediaPathOf /
 * fetchMediaGenLock / beginNodeRun / fireControlOutgoing 等全局原语。
 */

const MUSIC_STUDIO_ENGINES = [
  { id: "ace_flash", label: "ACE Music V1 Flash（acemusic.cpp · 极速）", pluginId: "ace-flash-local", apiPrefix: "aceflash" },
  { id: "ace_step", label: "ACE-Step 1.5（acestep.cpp · 全能）", pluginId: "ace-step-local", apiPrefix: "acestep" },
  { id: "yue2", label: "YuE2（歌词→整曲 · ABC 谱面）", pluginId: "yue2-local", apiPrefix: "yue2" },
];

const MUSIC_STUDIO_ACESTEP_TASKS = [
  ["text2music", "文生音乐（text2music）"],
  ["cover", "翻唱（cover）"],
  ["remix", "混音（remix）"],
  ["repaint", "局部重绘（repaint）"],
  ["extract", "提轨（extract）"],
  ["complete", "续写（complete）"],
];

const STEM_SEP_MODELS = [
  ["htdemucs", "HT-Demucs 6 轨（55MB · 默认）"],
  ["deformer_s", "DeFormer S（184MB · 选装）"],
  ["deformer_m", "DeFormer M（610MB · 选装）"],
  ["bs_roformer_sw", "BS-RoFormer SW（350MB · 选装）"],
];

const MIDI_MODELS = [
  ["small", "Small（103M · 0.4GB · 最快）"],
  ["medium", "Medium（307M · 1.2GB · 均衡）"],
  ["large", "Large（1.4B · 5.5GB · 最佳）"],
];

function msEngineMetaOf(node) {
  const id = String((node && node.engine) || "ace_flash");
  return MUSIC_STUDIO_ENGINES.find((e) => e.id === id) || MUSIC_STUDIO_ENGINES[0];
}

function msSlotText(node, slot) {
  try {
    return typeof musicGenSlotText === "function" ? String(musicGenSlotText(node, slot) || "").trim() : "";
  } catch (_) {
    return "";
  }
}

function msSlotMediaPath(node, slot) {
  if (!node) return "";
  try {
    const w = wiresTo(node.id).find((x) => !x.rel && Number(x.toIndex) === Number(slot));
    if (!w) return "";
    const src = nodeById(w.from);
    let v = null;
    try {
      v = valueFromWire(w, node, Number(w.fromIndex) || 0);
    } catch (_) {}
    if (!v && src) {
      try {
        v = displayValueOf(src, node);
      } catch (_) {}
    }
    return typeof mossMusicMediaPathOfValue === "function" ? mossMusicMediaPathOfValue(v) : String((v && (v.path || v.text)) || v || "");
  } catch (_) {
    return "";
  }
}

function msSlotAbcOrMidi(node, slot) {
  if (!node) return "";
  try {
    const w = wiresTo(node.id).find((x) => !x.rel && Number(x.toIndex) === Number(slot));
    if (!w) return "";
    const v = valueFromWire(w, node, Number(w.fromIndex) || 0);
    if (v && (v.kind === "midi" || (typeof pathFromMediaValue === "function" && /\.(mid|midi)$/i.test(String(pathFromMediaValue(v) || ""))))) {
      const p = typeof pathFromMediaValue === "function" ? String(pathFromMediaValue(v) || "").trim() : String((v && (v.path || v.text)) || "").trim();
      if (p) return p;
    }
  } catch (_) {}
  return msSlotText(node, slot);
}

function msAppendPluginWarn(body, pluginId, label) {
  const missing =
    typeof appPluginMissing === "function"
      ? appPluginMissing(pluginId)
      : typeof appPluginInstalled === "function"
        ? !appPluginInstalled(pluginId)
        : false;
  if (!missing) return;
  const warn = document.createElement("div");
  warn.className = "n-backend-hint n-plugin-warn";
  warn.textContent = I18n.t("⚠ 插件未安装：请在「插件 · ") + I18n.t(label) + I18n.t("」中安装后使用");
  body.appendChild(warn);
}

/* ── 1) 本地音乐生成（music_studio_gen） ── */

function musicStudioGenAppendNodeBody(node, body) {
  if (!node || !body) return;
  const eng = msEngineMetaOf(node);
  msAppendPluginWarn(
    body,
    eng.pluginId,
    eng.id === "yue2" ? "YuE2 本地音乐" : eng.id === "ace_step" ? "ACE-Step 1.5" : "ACE Music V1 Flash",
  );
  if (typeof appendNodeSettingsSummary === "function") appendNodeSettingsSummary(node, body);
  const capHint = document.createElement("div");
  capHint.className = "n-backend-hint";
  capHint.textContent =
    eng.id === "ace_step"
      ? I18n.t("ACE-Step 1.5：支持 风格 / 歌词 / 源音频（翻唱/混音/重绘/续写）")
      : eng.id === "yue2"
        ? I18n.t("YuE2：支持 风格 / 歌词 / ABC 谱或 .mid 直连 · 思维链 CoT")
        : I18n.t("ACE Flash：支持 风格 / 歌词 / ABC 谱或 .mid 直连");
  body.appendChild(capHint);

  const pWired = msSlotText(node, 0);
  const pField = document.createElement("label");
  pField.className = "n-field";
  pField.textContent = pWired ? I18n.t("风格提示词（端口 0 回显）") : I18n.t("风格提示词");
  const pTa = document.createElement("textarea");
  pTa.className = "n-text";
  pTa.style.minHeight = "48px";
  pTa.placeholder = I18n.t("例如：Synth-pop, 108 BPM, warm bass, bright vocals");
  pTa.value = pWired || String(node.style || "");
  pTa.readOnly = !!pWired;
  pTa.addEventListener("input", () => {
    if (!pTa.readOnly) {
      node.style = pTa.value;
      scheduleSave();
    }
  });
  pField.appendChild(pTa);
  body.appendChild(pField);

  const lWired = msSlotText(node, 1);
  const lField = document.createElement("label");
  lField.className = "n-field";
  lField.textContent = lWired ? I18n.t("歌词（端口 1 回显）") : I18n.t("歌词（留空按纯器乐）");
  const lTa = document.createElement("textarea");
  lTa.className = "n-text";
  lTa.style.minHeight = "56px";
  lTa.placeholder = I18n.t("[Verse]\n...\n[Chorus]\n...");
  lTa.value = lWired || String(node.lyrics || "");
  lTa.readOnly = !!lWired;
  lTa.addEventListener("input", () => {
    if (!lTa.readOnly) {
      node.lyrics = lTa.value;
      scheduleSave();
    }
  });
  lField.appendChild(lTa);
  body.appendChild(lField);

  if (typeof appendMediaBackendPanel === "function") appendMediaBackendPanel(body, node);

  if (node.output && node.output.path) {
    const aud = document.createElement("audio");
    aud.controls = true;
    aud.preload = "none";
    aud.style.width = "100%";
    aud.style.marginTop = "4px";
    aud.src = typeof mediaFileUrlOf === "function" ? mediaFileUrlOf(node.output.path) : "file:///" + String(node.output.path).replace(/\\/g, "/");
    body.appendChild(aud);
  }

  const st = document.createElement("div");
  st.className = "n-status" + (node.running ? " run" : node.error ? " err" : node.ranAt ? " done" : "");
  st.textContent = node.error || node.musicStudioStatus || I18n.t("配置引擎与提示词 → ▶ 生成");
  body.appendChild(st);
}

async function playMusicStudioGenNode(node, quiet) {
  if (!node || (node.running && !node._prestart)) return;
  if (typeof mediaRunStopped === "function" && mediaRunStopped(node)) {
    mediaGenMarkDropped(node, false);
    return;
  }
  const eng = msEngineMetaOf(node);
  const isYue2 = eng.id === "yue2";
  const useCloud = !!(
    isYue2 &&
    window.MTNodeCompute &&
    typeof window.MTNodeCompute.resolveTargetFor === "function" &&
    window.MTNodeCompute.resolveTargetFor(node, "yue2-local")
  );
  const runFn = isYue2
    ? window.api && window.api.yue2Generate
    : window.api && window.api[eng.apiPrefix + "Run"];
  if (!useCloud && typeof runFn !== "function") {
    toast(I18n.t("音乐引擎插件未就绪：") + eng.pluginId, "err");
    return;
  }
  const prompt = msSlotText(node, 0) || String(node.style || "").trim();
  if (!prompt) {
    toast(I18n.t("请填写或连接风格提示词（端口 0）"), "warn");
    return;
  }
  const lyrics = msSlotText(node, 1) || String(node.lyrics || "").trim() || "[instrumental]";
  const srcAudioPath = msSlotMediaPath(node, 2);
  const abc = msSlotAbcOrMidi(node, 3) || String(node.abc || "").trim();
  if (eng.id === "ace_step" && abc && !quiet) {
    toast(I18n.t("ACE-Step 1.5 不支持 ABC/MIDI 乐谱引导（请切换 ACE Flash / YuE2，或将音频接入端口 2 源音频）"), "warn");
  }

  if (!useCloud) {
    try {
      const lock = await fetchMediaGenLock();
      if (lock && lock.nodeId && lock.nodeId !== node.id) {
        node.error = mediaGenLockBusyMsg(lock);
        node.musicStudioStatus = node.error;
        if (!quiet) toast(node.error, "warn");
        renderCanvas();
        return;
      }
    } catch {}
  }

  const exp0 = typeof requireMediaGenExport === "function" ? requireMediaGenExport(node, quiet) : { managed: true };
  if (!exp0) {
    renderCanvas();
    return;
  }

  node.running = true;
  node.error = null;
  node.musicStudioStatus = useCloud ? I18n.t("正在匹配云端算力…") : I18n.t("正在调用 ") + eng.label + "…";
  if (typeof beginNodeRun === "function") beginNodeRun(node);
  renderCanvas();

  const t0 = Date.now();
  let ok = false;
  try {
    const nRolls = typeof attemptCount === "function" ? attemptCount(node) : 1;
    let lastPath = "";
    let okCount = 0;
    for (let roll = 1; roll <= nRolls; roll++) {
      if (typeof mediaRunStopped === "function" && mediaRunStopped(node)) break;
      const exp = typeof prepareMediaGenRollExport === "function" ? await prepareMediaGenRollExport(node, roll, nRolls) : { ok: true, managed: true };
      if (!exp || !exp.ok) break;
      const seed = typeof nextMediaGenSeed === "function" ? nextMediaGenSeed(node) : Number(node.seed) || 0;
      const params = isYue2
        ? {
            nodeId: node.id,
            workflowId: (S.wf && S.wf.id) || "",
            prompt,
            lyrics,
            abc,
            cot: node.cot || "full",
            audioDuration: Number(node.audioDuration) || 0,
            cfgScale: Number(node.cfgScale) || 0,
            odeSteps: Number(node.odeSteps) || 0,
            temperature: Number(node.temperature) || 0,
            topP: Number(node.topP) || 0,
            topK: Number(node.topK) || 0,
            repetitionPenalty: Number(node.repetitionPenalty) || 0,
            offload: node.offload !== false,
            seed,
            ...(exp.managed ? {} : { outputDir: exp.outputDir, filename: exp.filename }),
          }
        : eng.id === "ace_step"
          ? {
              nodeId: node.id,
              workflowId: (S.wf && S.wf.id) || "",
              prompt,
              lyrics,
              taskType: node.taskType || "text2music",
              sourceAudioPath: srcAudioPath,
              think: (node.taskType || "text2music") === "text2music" && !!node.think,
              audioDuration: Number(node.audioDuration) || 0,
              steps: Number(node.steps) || 0,
              cfgScale: Number(node.cfgScale) || 0,
              seed,
              ...((node.taskType || "text2music") === "repaint"
                ? {
                    repaintStart: Number(node.repaintStart) || 0,
                    repaintEnd: Number(node.repaintEnd) || 0,
                  }
                : {}),
              ...(exp.managed ? {} : { outputDir: exp.outputDir, filename: exp.filename }),
            }
          : {
              nodeId: node.id,
              workflowId: (S.wf && S.wf.id) || "",
              prompt,
              lyrics,
              abc,
              lowVram: node.lowVram === "on" ? "on" : "off",
              audioDuration: Number(node.audioDuration) || 0,
              steps: Number(node.steps) || 0,
              seed,
              ...(exp.managed ? {} : { outputDir: exp.outputDir, filename: exp.filename }),
            };
      const r = useCloud
        ? await window.MTNodeCompute.runNodeWithCloud("yue2-local", node, params, (ev) => {
            if (!ev) return;
            const ui = typeof ensureBackendUiState === "function" ? ensureBackendUiState(node) : null;
            if (ui && Number.isFinite(Number(ev.pct))) ui.genPct = Number(ev.pct);
            node.musicStudioStatus = (ev.message || ev.stage || I18n.t("云端音乐生成中…")) + (ev.pct ? ` (${ev.pct}%)` : "");
            if (typeof refreshMediaNodeUi === "function") refreshMediaNodeUi(node, { soft: true });
          })
        : await runFn(params);
      if (node._aborted || (r && r.cancelled)) {
        node.error = null;
        node.musicStudioStatus = I18n.t("已取消");
        return;
      }
      if (!r || !r.ok) {
        node.error = String((r && (r.message || r.error)) || I18n.t("生成失败"));
        node.musicStudioStatus = node.error;
        if (!quiet) toast(node.error, "err");
        return;
      }
      okCount++;
      lastPath = String(r.path || "");
      node.output = {
        kind: "audio",
        path: lastPath,
        url: typeof mediaFileUrlOf === "function" ? mediaFileUrlOf(lastPath) : lastPath,
        text: lastPath,
        engine: eng.id,
        seed: r.seed || seed,
      };
      node.ranAt = Date.now();
    }
    if (okCount > 0) {
      ok = true;
      node.musicStudioStatus = (typeof mediaGenDoneMsg === "function" ? mediaGenDoneMsg(Date.now() - t0) : I18n.t("完成")) + " · " + eng.id;
      if (!quiet) toast(I18n.t("本地音乐已生成：") + lastPath, "ok");
    }
  } catch (e) {
    node.error = String((e && e.message) || e);
    node.musicStudioStatus = node.error;
    if (!quiet) toast(node.error, "err");
  } finally {
    const wasStopped = typeof mediaRunStopped === "function" && mediaRunStopped(node);
    node.running = false;
    node._prestart = false;
    node._aborted = false;
    if (typeof clearPendingRun === "function") clearPendingRun([node.id]);
    renderCanvas();
    scheduleSave();
    if (!wasStopped && ok && typeof fireControlOutgoing === "function") {
      await fireControlOutgoing(node, 1, new Set([node.id]));
    }
  }
}

/* ── 2) 音频分轨分离（audio_stem_sep） ── */

function audioStemSepAppendNodeBody(node, body) {
  if (!node || !body) return;
  msAppendPluginWarn(body, "stem-sep-local", "音频分轨分离");
  if (typeof appendNodeSettingsSummary === "function") appendNodeSettingsSummary(node, body);
  if (typeof appendMediaBackendPanel === "function") appendMediaBackendPanel(body, node);

  const stems = (node.output && node.output.stems) || null;
  if (stems && typeof stems === "object") {
    const keys = Object.keys(stems);
    if (keys.length) {
      const box = document.createElement("div");
      box.className = "n-backend-hint";
      box.style.display = "flex";
      box.style.alignItems = "center";
      box.style.justifyContent = "space-between";
      box.style.gap = "6px";
      const lbl = document.createElement("span");
      lbl.textContent = I18n.t("已输出分轨：") + keys.join(" / ");
      box.appendChild(lbl);
      if (node.output && node.output.outputDir && window.api && window.api.shellOpenPath) {
        const dirBtn = document.createElement("button");
        dirBtn.className = "mini";
        dirBtn.textContent = I18n.t("打开目录");
        dirBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          window.api.shellOpenPath(String(node.output.outputDir));
        });
        box.appendChild(dirBtn);
      }
      body.appendChild(box);
      const previewPath = stems.vocals || stems.accompaniment || stems[keys[0]];
      if (previewPath) {
        const aud = document.createElement("audio");
        aud.controls = true;
        aud.preload = "none";
        aud.style.width = "100%";
        aud.style.marginTop = "4px";
        aud.src = typeof mediaFileUrlOf === "function" ? mediaFileUrlOf(previewPath) : "file:///" + String(previewPath).replace(/\\/g, "/");
        body.appendChild(aud);
      }
    }
  }
  const st = document.createElement("div");
  st.className = "n-status" + (node.running ? " run" : node.error ? " err" : node.ranAt ? " done" : "");
  st.textContent = node.error || node.stemSepStatus || I18n.t("接入音频 / 视频 → ▶ 分轨");
  body.appendChild(st);
}

async function playAudioStemSepNode(node, quiet) {
  if (!node || (node.running && !node._prestart)) return;
  if (typeof mediaRunStopped === "function" && mediaRunStopped(node)) return;
  const runFn = window.api && window.api.stemsepRun;
  if (typeof runFn !== "function") {
    toast(I18n.t("音频分轨分离插件未就绪"), "err");
    return;
  }
  const audioPath = msSlotMediaPath(node, 0);
  if (!audioPath) {
    node.error = I18n.t("请把音频或视频接到端口 0");
    node.stemSepStatus = node.error;
    if (!quiet) toast(node.error, "warn");
    renderCanvas();
    return;
  }
  node.running = true;
  node.error = null;
  node.stemSepStatus = I18n.t("正在分轨分离…");
  if (typeof beginNodeRun === "function") beginNodeRun(node);
  renderCanvas();

  let ok = false;
  const t0 = Date.now();
  try {
    const r = await runFn({
      nodeId: node.id,
      workflowId: (S.wf && S.wf.id) || "",
      audioPath,
      sepModel: node.sepModel || "htdemucs",
      overlapSeconds: Number(node.overlapSeconds) || 2.0,
      numOverlap: Number(node.numOverlap) || 2,
      outputDir: String(node.outputDir || "").trim() || undefined,
    });
    if (node._aborted || (r && r.cancelled)) {
      node.error = null;
      node.stemSepStatus = I18n.t("已取消");
      return;
    }
    if (!r || !r.ok) {
      node.error = String((r && (r.message || r.error)) || I18n.t("分轨失败"));
      node.stemSepStatus = node.error;
      if (!quiet) toast(node.error, "err");
      return;
    }
    node.output = {
      kind: "audio",
      path: String(r.path || ""),
      url: typeof mediaFileUrlOf === "function" ? mediaFileUrlOf(r.path) : String(r.path || ""),
      text: String(r.path || ""),
      outputDir: String(r.outputDir || ""),
      stems: r.stems || {},
    };
    node.ranAt = Date.now();
    ok = true;
    node.stemSepStatus = (typeof mediaGenDoneMsg === "function" ? mediaGenDoneMsg(Date.now() - t0) : I18n.t("完成")) + " · " + Object.keys(r.stems || {}).length + I18n.t(" 轨");
    if (!quiet) toast(I18n.t("分轨分离完成"), "ok");
  } catch (e) {
    node.error = String((e && e.message) || e);
    node.stemSepStatus = node.error;
    if (!quiet) toast(node.error, "err");
  } finally {
    const wasStopped = typeof mediaRunStopped === "function" && mediaRunStopped(node);
    node.running = false;
    node._prestart = false;
    node._aborted = false;
    if (typeof clearPendingRun === "function") clearPendingRun([node.id]);
    renderCanvas();
    scheduleSave();
    if (!wasStopped && ok && typeof fireControlOutgoing === "function") {
      await fireControlOutgoing(node, 7, new Set([node.id]));
    }
  }
}

/* ── 3) 音质修复 · Apollo（audio_restore） ── */

function audioRestoreAppendNodeBody(node, body) {
  if (!node || !body) return;
  msAppendPluginWarn(body, "audio-restore-local", "Apollo 音质修复");
  if (typeof appendNodeSettingsSummary === "function") appendNodeSettingsSummary(node, body);
  if (typeof appendMediaBackendPanel === "function") appendMediaBackendPanel(body, node);
  if (node.output && node.output.path) {
    const aud = document.createElement("audio");
    aud.controls = true;
    aud.preload = "none";
    aud.style.width = "100%";
    aud.style.marginTop = "4px";
    aud.src = typeof mediaFileUrlOf === "function" ? mediaFileUrlOf(node.output.path) : "file:///" + String(node.output.path).replace(/\\/g, "/");
    body.appendChild(aud);
  }
  const st = document.createElement("div");
  st.className = "n-status" + (node.running ? " run" : node.error ? " err" : node.ranAt ? " done" : "");
  st.textContent = node.error || node.restoreStatus || I18n.t("接入音频 / 视频 → ▶ 修复音质");
  body.appendChild(st);
}

async function playAudioRestoreNode(node, quiet) {
  if (!node || (node.running && !node._prestart)) return;
  if (typeof mediaRunStopped === "function" && mediaRunStopped(node)) return;
  const runFn = window.api && window.api.audiorestoreRun;
  if (typeof runFn !== "function") {
    toast(I18n.t("Apollo 音质修复插件未就绪"), "err");
    return;
  }
  const audioPath = msSlotMediaPath(node, 0);
  if (!audioPath) {
    node.error = I18n.t("请把音频或视频接到端口 0");
    node.restoreStatus = node.error;
    if (!quiet) toast(node.error, "warn");
    renderCanvas();
    return;
  }
  node.running = true;
  node.error = null;
  node.restoreStatus = I18n.t("正在使用 Apollo 修复音质…");
  if (typeof beginNodeRun === "function") beginNodeRun(node);
  renderCanvas();

  let ok = false;
  const t0 = Date.now();
  try {
    const r = await runFn({
      nodeId: node.id,
      workflowId: (S.wf && S.wf.id) || "",
      audioPath,
      chunkSec: Number(node.chunkSec) || 6,
      overlapSec: Number(node.overlapSec) || 1,
    });
    if (node._aborted || (r && r.cancelled)) {
      node.error = null;
      node.restoreStatus = I18n.t("已取消");
      return;
    }
    if (!r || !r.ok) {
      node.error = String((r && (r.message || r.error)) || I18n.t("修复失败"));
      node.restoreStatus = node.error;
      if (!quiet) toast(node.error, "err");
      return;
    }
    node.output = {
      kind: "audio",
      path: String(r.path || ""),
      url: typeof mediaFileUrlOf === "function" ? mediaFileUrlOf(r.path) : String(r.path || ""),
      text: String(r.path || ""),
    };
    node.ranAt = Date.now();
    ok = true;
    node.restoreStatus = typeof mediaGenDoneMsg === "function" ? mediaGenDoneMsg(Date.now() - t0) : I18n.t("修复完成");
    if (!quiet) toast(I18n.t("音质修复完成：") + r.path, "ok");
  } catch (e) {
    node.error = String((e && e.message) || e);
    node.restoreStatus = node.error;
    if (!quiet) toast(node.error, "err");
  } finally {
    const wasStopped = typeof mediaRunStopped === "function" && mediaRunStopped(node);
    node.running = false;
    node._prestart = false;
    node._aborted = false;
    if (typeof clearPendingRun === "function") clearPendingRun([node.id]);
    renderCanvas();
    scheduleSave();
    if (!wasStopped && ok && typeof fireControlOutgoing === "function") {
      await fireControlOutgoing(node, 1, new Set([node.id]));
    }
  }
}

/* ── 4) 音频转 MIDI · MuScriptor（audio_to_midi） ── */

function audioToMidiAppendNodeBody(node, body) {
  if (!node || !body) return;
  msAppendPluginWarn(body, "audio-midi-local", "MuScriptor 音频转 MIDI");
  if (typeof appendNodeSettingsSummary === "function") appendNodeSettingsSummary(node, body);
  if (typeof appendMediaBackendPanel === "function") appendMediaBackendPanel(body, node);
  if (node.output && node.output.path) {
    const outPath = String(node.output.path);
    const box = document.createElement("div");
    box.className = "n-backend-hint";
    box.style.display = "flex";
    box.style.alignItems = "center";
    box.style.justifyContent = "space-between";
    box.style.gap = "6px";
    const info = document.createElement("span");
    info.style.overflow = "hidden";
    info.style.textOverflow = "ellipsis";
    info.style.whiteSpace = "nowrap";
    const sum = node.output.summary || {};
    const name = typeof fileName === "function" ? fileName(outPath) : outPath.split(/[\\/]/).pop();
    info.textContent = I18n.t("MIDI：") + name + (sum.tracks != null ? ` (${sum.tracks} tracks / ${sum.noteEvents || 0} notes)` : "");
    info.title = outPath;
    box.appendChild(info);
    const acts = document.createElement("span");
    acts.style.display = "inline-flex";
    acts.style.gap = "4px";
    acts.style.flexShrink = "0";
    if (window.api && window.api.shellOpenPath) {
      const openBtn = document.createElement("button");
      openBtn.className = "mini";
      openBtn.textContent = I18n.t("打开");
      openBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        window.api.shellOpenPath(outPath);
      });
      acts.appendChild(openBtn);
    }
    if (window.api && window.api.shellShowItem) {
      const locBtn = document.createElement("button");
      locBtn.className = "mini";
      locBtn.textContent = I18n.t("位置");
      locBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        window.api.shellShowItem(outPath);
      });
      acts.appendChild(locBtn);
    }
    box.appendChild(acts);
    body.appendChild(box);
  }
  const st = document.createElement("div");
  st.className = "n-status" + (node.running ? " run" : node.error ? " err" : node.ranAt ? " done" : "");
  st.textContent = node.error || node.midiStatus || I18n.t("接入音频 / 视频 → ▶ 转 MIDI");
  body.appendChild(st);
}

async function playAudioToMidiNode(node, quiet) {
  if (!node || (node.running && !node._prestart)) return;
  if (typeof mediaRunStopped === "function" && mediaRunStopped(node)) return;
  const runFn = window.api && window.api.audiomidiRun;
  if (typeof runFn !== "function") {
    toast(I18n.t("MuScriptor 音频转 MIDI 插件未就绪"), "err");
    return;
  }
  const audioPath = msSlotMediaPath(node, 0);
  if (!audioPath) {
    node.error = I18n.t("请把音频或视频接到端口 0");
    node.midiStatus = node.error;
    if (!quiet) toast(node.error, "warn");
    renderCanvas();
    return;
  }
  node.running = true;
  node.error = null;
  node.midiStatus = I18n.t("正在转录 MIDI…");
  if (typeof beginNodeRun === "function") beginNodeRun(node);
  renderCanvas();

  let ok = false;
  const t0 = Date.now();
  try {
    const r = await runFn({
      nodeId: node.id,
      workflowId: (S.wf && S.wf.id) || "",
      audioPath,
      midiModel: node.midiModel || "medium",
      instruments: node.instruments || "",
      numBeams: Number(node.numBeams) || 1,
      temperature: Number(node.temperature) || 0,
    });
    if (node._aborted || (r && r.cancelled)) {
      node.error = null;
      node.midiStatus = I18n.t("已取消");
      return;
    }
    if (!r || !r.ok) {
      node.error = String((r && (r.message || r.error)) || I18n.t("转 MIDI 失败"));
      node.midiStatus = node.error;
      if (!quiet) toast(node.error, "err");
      return;
    }
    node.output = {
      kind: "midi",
      path: String(r.path || ""),
      url: typeof mediaFileUrlOf === "function" ? mediaFileUrlOf(r.path) : String(r.path || ""),
      text: String(r.path || ""),
      json: String(r.json || ""),
      summary: r.summary || {},
    };
    node.ranAt = Date.now();
    ok = true;
    node.midiStatus = typeof mediaGenDoneMsg === "function" ? mediaGenDoneMsg(Date.now() - t0) : I18n.t("转 MIDI 完成");
    if (!quiet) toast(I18n.t("MIDI 已生成：") + r.path, "ok");
  } catch (e) {
    node.error = String((e && e.message) || e);
    node.midiStatus = node.error;
    if (!quiet) toast(node.error, "err");
  } finally {
    const wasStopped = typeof mediaRunStopped === "function" && mediaRunStopped(node);
    node.running = false;
    node._prestart = false;
    node._aborted = false;
    if (typeof clearPendingRun === "function") clearPendingRun([node.id]);
    renderCanvas();
    scheduleSave();
    if (!wasStopped && ok && typeof fireControlOutgoing === "function") {
      await fireControlOutgoing(node, 2, new Set([node.id]));
    }
  }
}

/* 分轨输出端口下标 → 轨名 */
const STEM_SEP_PORT_KEYS = ["vocals", "accompaniment", "drums", "bass", "guitar", "piano", "other"];
