"use strict";
/* ============================================================================
 * renderer/app-director-engine.js — 导演台真实引擎桥接层（100% 对齐 MTNode 签名）
 * ========================================================================== */
(function () {
  const C = () => window.MTDirectorCore;
  const api = () => window.api || {};

  function PS_SAFE(id, fallback) {
    try {
      if (typeof PS === "function") return PS(id, fallback);
    } catch (_) {}
    return fallback;
  }

  function safeCall(fn) {
    try {
      if (typeof fn !== "function") return Promise.resolve(null);
      return Promise.resolve(fn()).catch(() => null);
    } catch (_) {
      return Promise.resolve(null);
    }
  }

  function hasTextKind(p) {
    if (!p) return false;
    try {
      if (typeof providerHasKind === "function" && typeof S !== "undefined" && S && S.config) {
        return !!providerHasKind(S.config, p, "text");
      }
    } catch (_) {}
    const t = String(p.type || "");
    return t === "text_openai" || t === "deepseek_official" || !!p.isRelay;
  }

  function provHasCred(p) {
    if (!p) return false;
    return !!String(p.apiKey || "").trim() || !!p.isRelay || !!p.mcpAuthed;
  }

  function findDefaultTextProvider() {
    const cfg = (typeof S !== "undefined" && S && S.config) || {};
    const provs = Array.isArray(cfg.providers) ? cfg.providers : [];
    const prefId = (cfg.dsh && cfg.dsh.providerId) || "";
    const prefModel = (cfg.dsh && cfg.dsh.model) || "";
    if (prefId) {
      const hit = provs.find((p) => p && p.id === prefId && hasTextKind(p) && provHasCred(p));
      if (hit) {
        return {
          provider: hit,
          model: prefModel || (Array.isArray(hit.models) && hit.models[0]) || hit.defaultModel || "deepseek-chat",
        };
      }
    }
    const p = provs.find((x) => hasTextKind(x) && provHasCred(x));
    if (!p) return null;
    return {
      provider: p,
      model: (Array.isArray(p.models) && p.models[0]) || p.defaultModel || "deepseek-chat",
    };
  }

  function findVisionProvider() {
    const cfg = (typeof S !== "undefined" && S && S.config) || {};
    const provs = Array.isArray(cfg.providers) ? cfg.providers : [];
    const vis = provs.find(
      (p) =>
        hasTextKind(p) &&
        provHasCred(p) &&
        Array.isArray(p.models) &&
        p.models.some((m) => /vision|4o|gemini|claude|vl|flash|qwen.*vl/i.test(String(m))),
    );
    if (vis) {
      const model =
        vis.models.find((m) => /vision|4o|gemini|claude|vl|flash|qwen.*vl/i.test(String(m))) ||
        vis.models[0];
      return { provider: vis, model };
    }
    return findDefaultTextProvider();
  }

  function resolveEngineById(matrix, engineId, category, fallbackMode) {
    const list = Array.isArray(matrix) ? matrix : [];
    if (engineId) {
      const hit = list.find((m) => m && m.id === engineId);
      if (hit) return hit;
    }
    const routed = C().routeModelForShot({ genConfig: { mode: fallbackMode || (category === "image" ? "t2i" : "i2v_first") } }, list, false);
    if (routed && routed.primary && routed.primary.category === category) return routed.primary;
    return list.find((m) => m.category === category && m.healthy) || list.find((m) => m.category === category) || null;
  }

  async function probeAllBackends() {
    const a = api();
    const [
      imgBackends,
      h3,
      flux3klein,
      qwenimage,
      krea2,
      mossimage,
      breeze,
      breezePresetsRes,
      mosstts,
      yue2,
      imageupscale,
      infinitetalk,
      ffmpeg,
    ] = await Promise.all([
      safeCall(() => a.imageBackends && a.imageBackends()),
      safeCall(() => a.h3Status && a.h3Status()),
      safeCall(() => a.flux3kleinStatus && a.flux3kleinStatus()),
      safeCall(() => a.qwenimageStatus && a.qwenimageStatus()),
      safeCall(() => a.krea2Status && a.krea2Status()),
      safeCall(() => a.mossimageStatus && a.mossimageStatus()),
      safeCall(() => a.breezeStatus && a.breezeStatus()),
      safeCall(() => a.breezePresets && a.breezePresets()),
      safeCall(() => a.mossTtsState && a.mossTtsState()),
      safeCall(() => a.yue2Status && a.yue2Status()),
      safeCall(() => a.imageupscaleStatus && a.imageupscaleStatus()),
      safeCall(() => a.infinitetalkStatus && a.infinitetalkStatus()),
      safeCall(() => a.directorFfmpegStatus && a.directorFfmpegStatus()),
    ]);

    const localStatus = {
      h3: h3 || {},
      flux3klein: flux3klein || {},
      qwenimage: qwenimage || {},
      krea2: krea2 || {},
      mossimage: mossimage || {},
      breeze: breeze || {},
      mosstts: mosstts || {},
      yue2: yue2 || {},
      imageupscale: imageupscale || {},
      infinitetalk: infinitetalk || {},
    };
    const providers = (typeof S !== "undefined" && S && S.config && S.config.providers) || [];
    const matrix = C().buildModelMatrix(providers, Array.isArray(imgBackends) ? imgBackends : [], localStatus);
    const breezePresets =
      breezePresetsRes && Array.isArray(breezePresetsRes.presets)
        ? breezePresetsRes.presets
        : Array.isArray(breezePresetsRes)
          ? breezePresetsRes
          : [];
    return {
      matrix,
      localStatus,
      breezePresets,
      ffmpeg: ffmpeg || { ok: true, available: false, hint: "未探测" },
    };
  }

  function extractJsonBlock(text) {
    const s = String(text || "").trim();
    if (!s) return null;
    try { return JSON.parse(s); } catch (_) {}
    const m = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (m) {
      try { return JSON.parse(m[1].trim()); } catch (_) {}
    }
    const i = s.indexOf("{");
    const j = s.lastIndexOf("}");
    if (i >= 0 && j > i) {
      try { return JSON.parse(s.slice(i, j + 1)); } catch (_) {}
    }
    return null;
  }

  const BREAKDOWN_PROMPT_DEFAULT =
    "你是资深影视分镜导演。请将下方剧本拆解为严格 JSON（不要输出多余解释）：\n" +
    '{"beats":[{"label":"开场","ratio":1}],"entities":[{"kind":"character|scene|prop","name":"名称","appearancePrompt":"简短外貌/特征"}],' +
    '"scenes":[{"code":"1-1","title":"场标题","location":"地点","timeOfDay":"日|夜","intExt":"内|外","shots":[{"code":"S01","shotSize":"els|ls|fs|ms|mcu|cu|ecu|ots|pov","cameraMove":"static|push_in|pull_out|rapid_pull|aerial_push|pan|track|orbit|whip|handheld|crane_up","durationSec":4,"visualPrompt":"画面描述","speakerName":"","dialogueText":"","emotion":"平静","assetNames":[]}]}]}';

  const VLM_QA_PROMPT_DEFAULT =
    "你是影视 AIGC 质检专家。请对比提供的镜头画面（或关键帧拼图）与参考图/镜头描述，输出严格 JSON：\n" +
    '{"overall":0.85,"identity":0.9,"hands":0.8,"promptMatch":0.88,"camera":0.85,"flicker":0.9,"textArtifact":false,"issues":["发现的问题简述"],"pass":true,"suggestion":"改进建议"}';

  const COPILOT_PROMPT_DEFAULT =
    "你是 MTNode 导演台协作助手。请根据当前项目上下文回答导演需求，提出清晰可执行建议或提示词优化。";

  async function callTextLlm(systemPrompt, userPrompt, images) {
    const pick = findDefaultTextProvider();
    if (!pick) {
      return { ok: false, error: "尚未配置可用的文本模型服务商（请在设置 · API/配置中添加）" };
    }
    const spec = {
      provider: pick.provider,
      kind: "text",
      model: pick.model,
      prompt: `${systemPrompt}\n\n${userPrompt}`,
      texts: [],
      images: Array.isArray(images) ? images : [],
      temperature: 0.3,
    };
    if (!spec.images.length && typeof apiCallTextStream === "function") {
      try {
        const r = await apiCallTextStream(spec);
        const text = (r && (r.text || r.content)) || "";
        if (text) return { ok: true, text, model: pick.model };
      } catch (_) {}
    }
    const r = await api().apiCall(spec);
    if (!r || !r.ok) {
      return { ok: false, error: (r && r.error) || "文本模型调用失败" };
    }
    return { ok: true, text: r.text || r.content || "", model: pick.model };
  }

  async function directorBreakdownScriptWithAi(scriptText, project, strategyText) {
    const sys = PS_SAFE("director.script.breakdown", BREAKDOWN_PROMPT_DEFAULT);
    const existing = ((project && project.assets) || []).map((a) => `${a.kind}:${a.name}`).join("、");
    const usr = `策略：${strategyText || "节奏紧凑 · 平均 3.5-5s/镜"}\n已有资产：${existing || "无"}\n\n剧本正文：\n${scriptText}`;
    const r = await callTextLlm(sys, usr);
    if (!r.ok) return { ok: false, fallback: true, error: r.error };
    const parsed = extractJsonBlock(r.text);
    if (!parsed || !Array.isArray(parsed.scenes)) {
      return { ok: false, fallback: true, error: "模型未返回有效分镜 JSON，已回落本地拆解" };
    }
    return { ok: true, data: parsed, model: r.model };
  }

  async function polishShotPromptWithAi(shot, project) {
    const compiled = C().compileShotPrompt(shot, project, "generic");
    const sys = PS_SAFE("director.agent.copilot", COPILOT_PROMPT_DEFAULT);
    const usr = `请把下面这句镜头描述润色成适合 AI 视频/图像生成的高质量中文画面提示词，保留全部 @资产 引用与镜头景别/运镜信息，只返回润色后的提示词正文：\n${compiled.prompt}`;
    return await callTextLlm(sys, usr);
  }

  async function directorRunVlmQa(take, shot, project) {
    const sys = PS_SAFE("director.vlm.qa", VLM_QA_PROMPT_DEFAULT);
    const imgPath = (take && (take.contactSheetPath || take.path)) || "";
    const images = [];
    if (imgPath && /\.(png|jpe?g|webp|bmp)$/i.test(imgPath)) {
      images.push(imgPath);
    }
    const refImgs = C().collectRefImages(shot, (project && project.assets) || []);
    for (const rp of refImgs.slice(0, 2)) {
      if (/\.(png|jpe?g|webp|bmp)$/i.test(rp)) images.push(rp);
    }
    const pick = findVisionProvider();
    if (!pick || !images.length) {
      return {
        ok: false,
        error: !pick ? "未配置视觉模型服务商" : "该 Take 暂无图片或关键帧拼图可供 VLM 检视",
      };
    }
    const userText = `镜头：${shot.code}（${C().shotSizeInfo(shot.shotSize).label} / ${C().cameraMoveInfo(shot.cameraMove).label} / ${shot.durationSec}s）\n画面描述：${shot.visualPrompt}\n请打分并给出 JSON。`;
    const r = await api().apiCall({
      provider: pick.provider,
      kind: "text",
      model: pick.model,
      prompt: `${sys}\n\n${userText}`,
      texts: [],
      images,
      temperature: 0.1,
    });
    if (!r || !r.ok) return { ok: false, error: (r && r.error) || "VLM 质检失败" };
    const json = extractJsonBlock(r.text || r.content || "");
    if (!json) return { ok: false, error: "VLM 返回无法解析为质检 JSON" };
    const clamp01 = (v) => Math.max(0, Math.min(1, Number(v) || 0));
    const report = {
      overall: clamp01(json.overall),
      identity: clamp01(json.identity),
      hands: clamp01(json.hands),
      promptMatch: clamp01(json.promptMatch),
      camera: clamp01(json.camera),
      flicker: clamp01(json.flicker),
      textArtifact: !!json.textArtifact,
      issues: Array.isArray(json.issues) ? json.issues.slice(0, 6) : [],
      suggestion: String(json.suggestion || ""),
      pass: json.pass !== undefined ? !!json.pass : clamp01(json.overall) >= 0.75,
      model: pick.model,
      at: new Date().toISOString(),
    };
    return { ok: true, report };
  }

  async function probeMediaFile(filePath) {
    const a = api();
    if (!a.qaProbe || !filePath) return { ok: false, error: "qaProbe 不可用" };
    return await a.qaProbe({ path: filePath });
  }

  /* ── 真实图像生成（云端 base64 落盘 + 本地 FLUX3/Qwen/Krea2/MOSS + 云算力）── */
  async function generateImage({ project, modelEntry, prompt, negative, refs, seed, useCloud, prefix, onProgress }) {
    const a = api();
    const m = modelEntry || {};
    const look = (project && project.look) || {};
    const dim = C().sizeFromAspect(look.aspectRatio || "16:9", look.resolution || "720p");
    const canvasId = (typeof S !== "undefined" && S && S.wf && S.wf.id) || "";
    const nodeId = "dir_img_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6);
    const prog = typeof onProgress === "function" ? onProgress : () => {};
    const useCloudReal = !!(useCloud && m.cloudModelId && window.MTNodeCompute && typeof window.MTNodeCompute.runNodeWithCloud === "function");

    if (m.local) {
      const refArr = Array.isArray(refs) ? refs.filter(Boolean) : [];
      const base = {
        nodeId,
        canvasWorkflowId: canvasId,
        forceFresh: true,
        prompt: String(prompt || ""),
        negative: String(negative || ""),
        width: dim.width,
        height: dim.height,
        seed: seed >= 0 ? seed : Math.floor(Math.random() * 1e9),
        refs: refArr,
        maskPath: "",
      };
      let params = base;
      let fn = null;
      if (m.providerId === "flux3klein") {
        params = Object.assign({}, base, { steps: 16, cfg: 0, precision: "int8" });
        fn = a.flux3kleinGenerate;
      } else if (m.providerId === "qwenimage") {
        params = Object.assign({}, base, { steps: 30, cfg: 0, precision: "int8" });
        fn = a.qwenimageGenerate;
      } else if (m.providerId === "krea2") {
        params = Object.assign({}, base, { steps: 8, cfg: 1.0, precision: "turbo_int8", workflowMode: "turbo" });
        fn = a.krea2Generate;
      } else if (m.providerId === "mossimage") {
        params = Object.assign({}, base, { steps: 25, cfg: 2.5, precision: "sft_int8", workflowMode: "sft" });
        fn = a.mossimageGenerate;
      } else {
        return { ok: false, error: "不支持的本地生图引擎：" + m.providerId };
      }

      prog(useCloudReal ? "正在连接云端算力生图…" : `正在调用 ${m.label}…`, 20);
      const r = useCloudReal
        ? await window.MTNodeCompute.runNodeWithCloud(m.cloudModelId, { id: nodeId, kind: m.providerId + "_gen" }, params, (ev) => {
            if (ev) prog(ev.message || ev.stage || "云端出图中…", Number(ev.pct) || 50);
          })
        : await fn(params);
      if (!r || !r.ok) return { ok: false, error: (r && (r.message || r.error)) || "本地生图失败" };
      const outPath = String(r.path || (Array.isArray(r.paths) && r.paths[0]) || "");
      if (!outPath) return { ok: false, error: "生图返回缺少文件路径" };
      return { ok: true, kind: "image", path: outPath, nodeId, model: m.label };
    }

    // 云端 OpenAI 兼容图像 API（返回 base64，必须经 directorSaveBase64 落盘）
    const provs = (typeof S !== "undefined" && S && S.config && S.config.providers) || [];
    const prov = provs.find((p) => p && p.id === m.providerId);
    if (!prov) return { ok: false, error: "找不到图像服务商：" + (m.providerId || "未选择") };
    const sizeStr = `${dim.width}x${dim.height}`;
    prog(`正在调用 ${m.label}…`, 30);
    const r = await a.apiCall({
      provider: prov,
      kind: "image",
      model: m.model,
      prompt: String(prompt || ""),
      texts: [],
      images: Array.isArray(refs) ? refs.filter(Boolean).slice(0, 4) : [],
      refImage: (Array.isArray(refs) && refs[0]) || "",
      size: sizeStr,
      nodeId,
    });
    if (!r || !r.ok) return { ok: false, error: (r && r.error) || "云端生图失败" };
    if (r.path) return { ok: true, kind: "image", path: r.path, nodeId, model: m.label };
    if (!r.base64) return { ok: false, error: "云端生图未返回图像数据（无 base64/path）" };
    if (!a.directorSaveBase64) return { ok: false, error: "缺少 directorSaveBase64 落盘通道" };
    const saved = await a.directorSaveBase64({
      projectId: project.id,
      base64: r.base64,
      ext: r.ext || "png",
      category: "images",
      prefix: prefix || "shot",
    });
    if (!saved || !saved.ok) return { ok: false, error: "图像落盘失败：" + ((saved && saved.error) || "") };
    return { ok: true, kind: "image", path: saved.path, nodeId, model: m.label };
  }

  /* ── 真实视频生成（本地 H3 + 云算力 + 云端视频 API）──────────────────────── */
  async function generateVideo({ project, shot, modelEntry, compiled, seed, mode, useCloud, onProgress }) {
    const a = api();
    const m = modelEntry || {};
    const look = (project && project.look) || {};
    const canvasId = (typeof S !== "undefined" && S && S.wf && S.wf.id) || "";
    const nodeId = "dir_vid_" + shot.id + "_" + Date.now().toString(36);
    const prog = typeof onProgress === "function" ? onProgress : () => {};
    const useCloudReal = !!(useCloud && m.cloudModelId && window.MTNodeCompute && typeof window.MTNodeCompute.runNodeWithCloud === "function");
    const firstImage = (shot.continuity && shot.continuity.startFramePath) || (compiled.refImages && compiled.refImages[0]) || "";
    const lastImage = (shot.continuity && shot.continuity.endFramePath) || "";
    const duration = Math.max(2, Number(shot.durationSec) || 4);
    const ratio = look.aspectRatio || "16:9";
    const res = String((shot.genConfig && shot.genConfig.resolution) || look.resolution || "720p").toLowerCase();

    if (m.local && m.providerId === "h3") {
      if (!useCloudReal && !a.h3Generate) return { ok: false, error: "本地 MiniMax H3 插件未就绪" };
      const h3Mode = mode === "fl2v" || (firstImage && lastImage) ? "fl2va" : mode === "r2v" ? "r2v" : firstImage ? "fl2va" : "r2v";
      const params = {
        nodeId,
        customWorkflowId: "",
        canvasWorkflowId: canvasId,
        mode: h3Mode,
        prompt: compiled.prompt,
        firstImage: h3Mode === "fl2va" ? firstImage : "",
        lastImage: h3Mode === "fl2va" ? lastImage : "",
        refImages: h3Mode === "r2v" ? (compiled.refImages || []).slice(0, 4) : [],
        refVideos: [],
        refAudios: [],
        duration: Math.min(15, duration),
        ratio,
        outputRes: res === "1080p" ? "1080p" : res === "480p" ? "480p" : "720p",
        seed: seed >= 0 ? seed : Math.floor(Math.random() * 1e9),
        steps: 20,
      };
      prog(useCloudReal ? "正在连接云端算力生成视频…" : "本地 H3 视频生成中…", 12);
      const r = useCloudReal
        ? await window.MTNodeCompute.runNodeWithCloud("minimax-h3", { id: nodeId, kind: "video_gen" }, params, (ev) => {
            if (ev) prog(ev.message || ev.stage || "云端视频生成中…", Number(ev.pct) || 40);
          })
        : await a.h3Generate(params);
      if (!r || !r.ok) return { ok: false, error: (r && (r.message || r.error)) || "H3 视频生成失败" };
      return { ok: true, kind: "video", path: r.path || "", durationSec: r.durationSec || duration, nodeId, model: m.label };
    }

    const provs = (typeof S !== "undefined" && S && S.config && S.config.providers) || [];
    const prov = provs.find((p) => p && p.id === m.providerId);
    if (!prov) return { ok: false, error: "找不到视频服务商：" + (m.providerId || "未选择") };
    const mediaMode = mode === "fl2v" || (firstImage && lastImage) ? "first_last" : mode === "r2v" ? "reference" : "auto";
    const images = mediaMode === "first_last" ? [firstImage, lastImage].filter(Boolean) : (compiled.refImages || []).slice(0, 4);
    prog(`正在提交至 ${m.label}…`, 18);
    const r = await a.apiCall({
      provider: prov,
      kind: "video",
      model: m.model,
      prompt: compiled.prompt,
      texts: [],
      images,
      refImage: firstImage || images[0] || "",
      wfId: canvasId || "default",
      nodeId,
      outName: `${shot.code}_${Date.now().toString(36)}`,
      videoOpts: {
        mediaMode,
        duration,
        resolution: res === "1080p" ? "1080P" : res === "480p" ? "480P" : "720P",
        ratio,
        audio: true,
        returnLastFrame: true,
        negativePrompt: compiled.negative,
        seed: seed >= 0 ? seed : -1,
        firstFrameUrl: mediaMode === "first_last" ? firstImage : "",
        lastFrameUrl: mediaMode === "first_last" ? lastImage : "",
      },
    });
    if (!r || !r.ok) return { ok: false, error: (r && r.error) || "云端视频生成失败" };
    return {
      ok: true,
      kind: "video",
      path: r.path || "",
      url: r.url || "",
      durationSec: r.duration || duration,
      lastFramePath: r.lastFramePath || "",
      nodeId,
      model: m.label,
    };
  }

  /* ── 配音（Breeze TTS 2 / MOSS-TTS-Nano）与配乐（YuE2）─────────────────── */
  async function generateDialogueAudio({ shot, asset, preferEngine }) {
    const a = api();
    const dlg = shot && shot.dialogue;
    if (!dlg || !String(dlg.text || "").trim()) return { ok: false, error: "请先填写对白文本" };
    const nodeId = "dir_tts_" + shot.id + "_" + Date.now().toString(36);
    const presetId = (asset && asset.voiceBinding && asset.voiceBinding.presetId) || dlg.voiceId || "";
    const instruction = dlg.emotion && dlg.emotion !== "平静" ? `语气：${dlg.emotion}` : "";
    if (preferEngine !== "mosstts" && a.breezeGenerate) {
      const r = await a.breezeGenerate({
        nodeId,
        workflowId: (typeof S !== "undefined" && S && S.wf && S.wf.id) || "",
        text: dlg.text,
        voice: presetId,
        presetId,
        instruction,
        mode: "auto",
        response_format: "wav",
      });
      if (r && r.ok && r.path) return { ok: true, path: r.path, engine: "Breeze TTS 2" };
      if (preferEngine === "breeze" && r && !r.ok) {
        return { ok: false, error: (r.message || r.error) || "Breeze TTS 合成失败" };
      }
    }
    if (a.mossTtsSpeak) {
      const r = await a.mossTtsSpeak({ text: dlg.text, voice: presetId });
      if (r && r.ok && (r.path || r.audioPath)) {
        return { ok: true, path: r.path || r.audioPath, engine: "MOSS-TTS-Nano" };
      }
      if (r && !r.ok) return { ok: false, error: r.error || "MOSS-TTS 合成失败" };
    }
    return { ok: false, error: "未检测到可用配音引擎（请先在插件中启动 Breeze TTS 2 或启用 MOSS-TTS-Nano）" };
  }

  async function generateBgmAudio({ prompt, durationSec, projectId }) {
    const a = api();
    if (!a.yue2Generate) {
      return { ok: false, error: "YuE2 音乐生成插件未就绪（请在插件中安装并启动 YuE2）" };
    }
    const nodeId = "dir_bgm_" + Date.now().toString(36);
    const r = await a.yue2Generate({
      nodeId,
      workflowId: (typeof S !== "undefined" && S && S.wf && S.wf.id) || "",
      prompt: String(prompt || "cinematic ambient background music, instrumental"),
      lyrics: "",
      cot: "off",
      audioDuration: Math.max(10, Math.min(180, Number(durationSec) || 25)),
      seed: Math.floor(Math.random() * 1e9),
      offload: true,
    });
    if (!r || !r.ok || !r.path) {
      return { ok: false, error: (r && (r.message || r.error)) || "YuE2 配乐生成失败（请确认后端已启动）" };
    }
    return { ok: true, path: r.path, engine: "YuE2" };
  }

  async function runUpscale({ path: srcPath, mode }) {
    const a = api();
    if (!a.imageupscaleGenerate) return { ok: false, error: "未检测到图像超分插件（image-upscale-local）" };
    return await a.imageupscaleGenerate({ path: srcPath, scaleMode: mode || "4k" });
  }

  async function runLipsync({ videoPath, audioPath }) {
    const a = api();
    if (!a.infinitetalkGenerate) return { ok: false, error: "未检测到口型同步插件（InfiniteTalk）" };
    return await a.infinitetalkGenerate({ videoPath, audioPath });
  }

  /* ── 素材库 & Manifest 互通 ─────────────────────────────────────────────── */
  async function syncAssetToMtLibrary(asset) {
    const a = api();
    if (!a.assetsCreate) return { ok: false, error: "素材库接口不可用" };
    const r = await a.assetsCreate({
      displayName: asset.name,
      desc: `${asset.kind} · ${asset.appearancePrompt || ""}`.trim(),
      catRel: "Director/" + (asset.kind || "misc"),
    });
    if (!r || !r.ok) return { ok: false, error: (r && r.error) || "同步失败" };
    const mtId = (r.asset && r.asset.id) || r.id || "";
    if (mtId && a.assetsItemAdd && asset.appearancePrompt) {
      await safeCall(() => a.assetsItemAdd({ id: mtId, title: "设定描述", type: "text", content: asset.appearancePrompt }));
    }
    if (mtId && a.assetsItemAdd && asset.turnaround && asset.turnaround.front) {
      await safeCall(() => a.assetsItemAdd({ id: mtId, title: "正面定妆图", type: "image", srcPath: asset.turnaround.front }));
    }
    return { ok: true, mtAssetId: mtId };
  }

  async function importFromMtLibrary() {
    const a = api();
    if (!a.assetsScan) return { ok: false, assets: [] };
    const r = await a.assetsScan();
    const list = r && Array.isArray(r.assets) ? r.assets : [];
    return { ok: true, assets: list };
  }

  async function syncToManifest(project) {
    const a = api();
    const root = (project && project.workspaceDir) || (typeof S !== "undefined" && S && S.wf && S.wf.workspace) || "";
    if (!root) return { ok: false, error: "请先为当前画布或项目设置工作目录" };
    if (!a.manifestOp) return { ok: false, error: "manifest 接口不可用" };
    await safeCall(() => a.manifestOp({ action: "init", root, project: project.name }));
    let assetOk = 0;
    for (const ast of project.assets || []) {
      const files = {};
      if (ast.turnaround && ast.turnaround.front && ast.turnaround.front.startsWith(root)) {
        files.front = ast.turnaround.front.slice(root.length).replace(/^[\\/]+/, "").replace(/\\/g, "/");
      }
      const r = await safeCall(() =>
        a.manifestOp({
          action: "asset_set",
          root,
          stage: "art",
          asset: { id: ast.id, kind: ast.kind === "media" ? "other" : ast.kind, label: ast.name, files },
        }),
      );
      if (r && r.ok) assetOk++;
    }
    return { ok: true, root, assetOk };
  }

  /* ── 画布双向桥接（整合零散画布的核心能力）──────────────────────────────── */
  function scanCurrentCanvasMedia() {
    const wf = typeof S !== "undefined" && S && S.wf;
    if (!wf || !Array.isArray(wf.nodes)) return [];
    const items = [];
    for (const n of wf.nodes) {
      if (!n) continue;
      const out = n.output || {};
      const pathVal =
        out.path ||
        n.imagePath ||
        n.videoPath ||
        n.audioPath ||
        (Array.isArray(n.genPaths) && n.genPaths[n.genPaths.length - 1]) ||
        "";
      const txtVal = String(out.text || n.text || n.prompt || "").trim();
      if (!pathVal && !(n.kind === "input_text" && txtVal)) continue;
      let mediaType = "text";
      if (/\.(mp4|mov|webm|mkv)$/i.test(pathVal) || out.kind === "video") mediaType = "video";
      else if (/\.(wav|mp3|m4a|ogg|flac)$/i.test(pathVal) || out.kind === "audio") mediaType = "audio";
      else if (/\.(png|jpe?g|webp|bmp|gif)$/i.test(pathVal) || out.kind === "image") mediaType = "image";
      items.push({
        nodeId: n.id,
        title: n.title || n.kind,
        kind: n.kind,
        mediaType,
        path: pathVal,
        prompt: txtVal.slice(0, 300),
      });
    }
    return items;
  }

  async function pushShotsToCanvas(project, shots, title) {
    if (typeof S === "undefined" || !S || !api().wfSave) {
      return { ok: false, error: "画布宿主未就绪" };
    }
    const wfId = "wf_dir_" + Date.now().toString(36);
    const nodes = [];
    const wires = [];
    const groups = [];
    const makeId = (p) => p + "_" + Math.random().toString(36).slice(2, 8);
    (shots || []).forEach((sh, idx) => {
      const y = 80 + idx * 280;
      const compiled = C().compileShotPrompt(sh, project, "generic");
      const groupNodes = [];
      const txtId = makeId("nt");
      const vidId = makeId("nv");
      nodes.push({ id: txtId, kind: "input_text", title: `${sh.code} 提示词`, x: 80, y, w: 260, h: 140, text: compiled.prompt });
      groupNodes.push(txtId);

      const startImg = (sh.continuity && sh.continuity.startFramePath) || compiled.refImages[0] || "";
      if (startImg) {
        const imgId = makeId("ni");
        nodes.push({ id: imgId, kind: "input_image", title: `${sh.code} 首帧`, x: 80, y: y + 150, w: 200, h: 100, imagePath: startImg });
        groupNodes.push(imgId);
        wires.push({ id: makeId("w"), from: imgId, fromIndex: 0, to: vidId, toIndex: 1 });
      }
      nodes.push({
        id: vidId,
        kind: "proc_video",
        title: `${sh.code} 视频生成`,
        x: 420,
        y,
        w: 280,
        h: 170,
        prompt: compiled.prompt,
        negativePrompt: compiled.negative,
        videoDuration: Number(sh.durationSec) || 4,
        videoRatio: (project.look && project.look.aspectRatio) || "16:9",
      });
      groupNodes.push(vidId);
      wires.push({ id: makeId("w"), from: txtId, fromIndex: 0, to: vidId, toIndex: 0 });
      groups.push({ id: makeId("g"), title: `${sh.code} · ${C().shotSizeInfo(sh.shotSize).label}`, nodes: groupNodes });
    });
    const wfData = { id: wfId, name: title || `导演台_${project.name}`, nodes, wires, marks: [], groups };
    const r = await api().wfSave(wfId, wfData);
    if (!r || r.ok === false) return { ok: false, error: (r && r.error) || "保存画布失败" };
    if (Array.isArray(S.workflows) && !S.workflows.some((w) => w && w.id === wfId)) {
      S.workflows.push({ id: wfId, name: wfData.name });
    }
    return { ok: true, wfId, name: wfData.name, nodeCount: nodes.length };
  }

  async function readMcpLiveState() {
    const a = api();
    const [status, audit, jobs] = await Promise.all([
      safeCall(() => a.mcpStatus && a.mcpStatus()),
      safeCall(() => a.mcpAudit && a.mcpAudit(30)),
      safeCall(() => a.mcpJobs && a.mcpJobs()),
    ]);
    return {
      status: status || { ok: false, enabled: false },
      audit: audit && Array.isArray(audit.entries) ? audit.entries : [],
      jobs: jobs && Array.isArray(jobs.jobs) ? jobs.jobs : [],
    };
  }

  function subscribeProgress(cb) {
    const offs = [];
    const a = api();
    if (typeof a.onVideoProgress === "function") {
      offs.push(a.onVideoProgress((d) => cb("video", d)));
    }
    if (typeof a.onH3Progress === "function") {
      offs.push(a.onH3Progress((d) => cb("h3", d)));
    }
    return () => offs.forEach((f) => { try { f && f(); } catch (_) {} });
  }

  window.MTDirectorEngine = {
    probeAllBackends,
    resolveEngineById,
    findDefaultTextProvider,
    directorBreakdownScriptWithAi,
    polishShotPromptWithAi,
    directorRunVlmQa,
    probeMediaFile,
    generateImage,
    generateVideo,
    generateDialogueAudio,
    generateBgmAudio,
    runUpscale,
    runLipsync,
    syncAssetToMtLibrary,
    importFromMtLibrary,
    syncToManifest,
    scanCurrentCanvasMedia,
    pushShotsToCanvas,
    readMcpLiveState,
    subscribeProgress,
  };
})();
