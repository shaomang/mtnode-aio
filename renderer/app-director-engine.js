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

  const _mcpAuthMap = new Map();

  function isSharedTtsProvider(p) {
    if (!p) return false;
    const t = String(p.type || "").toLowerCase();
    if (t.startsWith("tts_")) return true;
    if (t === "video_bailian_mcp" || t === "video_minimax_mcp") return true;
    if (t === "video_jimeng_mcp" && String(p.videoChannel || "").toLowerCase() === "ark_cli") return true;
    return false;
  }

  function provHasCred(p) {
    if (!p) return false;
    if (String(p.source || "") === "mtnode-relay") {
      if (p.relay && p.relay.blocked === true) return false;
      if (p.relay && p.relay.authKey === true) return true;
      const k = String(p.apiKey || "").trim();
      return !!k && k !== "mtnode-account-token";
    }
    const t = String(p.type || "").toLowerCase();
    if (t === "tts_tencent") return !!(String(p.ttsSecretId || p.secretId || "").trim() && String(p.apiKey || "").trim());
    if (t === "tts_iflytek") return !!(String(p.ttsAppId || p.appId || "").trim() && String(p.apiKey || "").trim() && String(p.ttsApiSecret || p.apiSecret || "").trim());
    if (t === "tts_volc") return !!(String(p.ttsAppId || p.appId || "").trim() && String(p.apiKey || "").trim());
    if (t === "tts_minimax_mcp") return !!(String(p.apiKey || "").trim() || String(p.mcpUrl || "").trim());
    if (!!String(p.apiKey || "").trim() || !!p.isRelay || !!p.mcpAuthed) return true;
    const live = _mcpAuthMap.get(p.id);
    if (live) return !!live.loggedIn && !live.expired;
    return !!(p.acctCache && p.acctCache.loggedIn && !p.acctCache.expired);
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
      aceflash,
      acestep,
      yue2,
      sunoMcp,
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
      safeCall(() => a.aceflashStatus && a.aceflashStatus()),
      safeCall(() => a.acestepStatus && a.acestepStatus()),
      safeCall(() => a.yue2Status && a.yue2Status()),
      safeCall(() => a.sunoMcpStatus && a.sunoMcpStatus()),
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
      aceflash: aceflash || {},
      acestep: acestep || {},
      yue2: yue2 || {},
      sunoMcp: sunoMcp || null,
      imageupscale: imageupscale || {},
      infinitetalk: infinitetalk || {},
    };
    const providers = (typeof S !== "undefined" && S && S.config && S.config.providers) || [];
    const mcpProvs = providers.filter((p) => p && p.id && /_mcp$/i.test(String(p.type || "")));
    const mcpAuthObj = {};
    if (mcpProvs.length) {
      await Promise.all(
        mcpProvs.map(async (p) => {
          const t = String(p.type || "").toLowerCase();
          let st = null;
          if (t === "video_kling_mcp" && a.klingMcpStatus) {
            st = await safeCall(() =>
              a.klingMcpStatus({ providerId: p.id, baseUrl: p.baseUrl, videoChannel: p.videoChannel, refresh: false }),
            );
          } else if (t.startsWith("video_") && a.videoMcpStatus) {
            st = await safeCall(() =>
              a.videoMcpStatus({
                type: p.type,
                providerId: p.id,
                baseUrl: p.baseUrl,
                videoChannel: p.videoChannel,
                apiKey: p.apiKey || "",
                refresh: false,
              }),
            );
          } else if (t === "music_suno_mcp" && a.sunoMcpStatus) {
            st = await safeCall(() => a.sunoMcpStatus());
          }
          if (st && (typeof st.loggedIn === "boolean" || st.ok !== false)) {
            const entry = { loggedIn: !!st.loggedIn, expired: !!st.expired };
            _mcpAuthMap.set(p.id, entry);
            mcpAuthObj[p.id] = entry;
          } else if (p.acctCache && typeof p.acctCache === "object") {
            const entry = { loggedIn: !!p.acctCache.loggedIn, expired: !!p.acctCache.expired };
            _mcpAuthMap.set(p.id, entry);
            mcpAuthObj[p.id] = entry;
          }
        }),
      );
    }
    localStatus.mcpAuth = mcpAuthObj;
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
    "你是 MTNode 导演台协作助手。请根据当前项目上下文回答导演需求，提出清晰可执行建议或提示词优化。重要层级规则：1 个章节（Chapter）= 1 条完整独立的成片视频（如短剧 1 集，或单片正片/MV），独占 1 条 6 轨剪辑时间轴；切勿把单条视频内部的幕次/场景（如第一幕/第二幕、Act 1/2、开场/高潮）拆成多个章节，应放在同一章节的 shots 中并用 shot.sceneTag 标注幕次。";

  const TARGET_ADAPT_PROMPT_DEFAULT =
    "你是资深 AIGC 影视与音频提示词总监。请把给定的【结构化设定/片段与分镜拆解】精确改写为面向指定目标平台或模型的定制化提示词。\n" +
    "要求：\n" +
    "1. 严格忠实于给定键值、角色相貌/装扮/体型、场景光影、时长、每个分镜的视角/焦段/描述、音频定位与 @引用；不得凭空篡改设定。\n" +
    "2. 严格适配目标格式：Midjourney 用英文高质量标签 + --ar/--v 参数；GPT Image / Nano Banana 用清晰详实的自然语言；FLUX / SDXL 用英文写实描述；可灵 Kling 用 <时长>/<环境>/<画面内容>/镜头X · 秒(帧)/【光影联动】/【本段终态】；MiniMax H3 用 [00:00-00:04] 时间码；即梦/Vidu/Wan 用 [0s-3s] 【镜头1】；Veo/Sora 用英文电影时间码；Suno/Udio 用 Style 标签 + [Verse]/[Chorus] 歌词结构与排除标签；YuE2 用风格/乐器/情绪关键词；Breeze TTS 2 用语气表演指令 + 停顿重音 + 台词；DeepSeek 语音用清晰朗读文本；ElevenLabs SFX / Stable Audio 用英文声源材质、动作过程与空间混响描述。\n" +
    "3. 只返回最终可直接粘贴/提交的提示词正文，不要多余解释。";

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

  async function generateTargetPromptWithAi({ entityType, entity, target, work, chapter }) {
    const sys = PS_SAFE("director.prompt.adapt", TARGET_ADAPT_PROMPT_DEFAULT);
    const ent = entity || {};
    const tgt = target || {};
    const lk = (work && work.look) || {};
    const specLines = C().normalizeSpecList(ent.spec)
      .filter((s) => s.value && s.value.trim())
      .map((s) => `- ${s.label}: ${s.value.trim()}`)
      .join("\n");
    const isShot = entityType === "shot";
    const docs = chapter ? C().getChapterEffectiveDocs(work, chapter) : ((work && work.global && work.global.docs) || []);
    const ironRules = docs
      .filter((d) => d && d.category === "iron_rules" && d.injectToPrompt !== false && d.content)
      .map((d) => String(d.content).replace(/\s+/g, " ").trim().slice(0, 220))
      .filter(Boolean)
      .join("；");
    const head = [
      `目标平台/模型：${tgt.label || tgt.targetId} (id=${tgt.targetId || "custom"}, category=${tgt.category || (isShot ? "video" : "image")})`,
      `作品规格：画幅 ${lk.aspectRatio || "16:9"} · ${lk.fps || 24}fps · ${lk.resolution || "720p"}`,
      lk.stylePrompt ? `全局画风：${lk.stylePrompt}` : "",
      ironRules ? `制作铁律：${ironRules}` : "",
    ].filter(Boolean);
    const subShotLines = isShot && Array.isArray(ent.subShots) && ent.subShots.length
      ? ent.subShots.map((ss, idx) =>
          `- 分镜${idx + 1} (${ss.durationSec}s | ${C().shotSizeInfo(ss.shotSize).label} | ${C().cameraMoveInfo(ss.cameraMove).label} | 视角:${ss.cameraAngle || "平视"} | 焦段:${ss.focalLength || "50mm"} | 光影:${ss.lighting || ""}): ${ss.description || ss.title || ""}${ss.dialogue ? ` [台词: ${ss.dialogue}]` : ""}`
        ).join("\n")
      : "";
    const body = isShot
      ? [
          `实体类型：片段 ${ent.code || ""} ${ent.title || ""}`,
          `片段参数：总时长 ${ent.durationSec || 4}s / 分镜数 ${Array.isArray(ent.subShots) ? ent.subShots.length : 1}`,
          ent.dialogue && ent.dialogue.text ? `对白：${ent.dialogue.speakerName || "角色"}「${ent.dialogue.text}」` : "",
          `参考引用数量：${(ent.refs || []).length}`,
        ].filter(Boolean)
      : [
          `实体类型：${(C().ASSET_KINDS.find((k) => k.id === ent.kind) || {}).label || ent.kind || "素材"} @${ent.handle || ent.name}`,
          `名称：${ent.name || ""}`,
        ];
    const usr = `${head.join("\n")}\n\n${body.join("\n")}\n\n${subShotLines ? `【分镜拆解】\n${subShotLines}\n\n` : isShot && ent.storyDesc ? `【片段描述】\n${ent.storyDesc}\n\n` : ""}【结构化补充】\n${specLines || ent.appearancePrompt || ent.promptText || "（暂未填写细项）"}\n\n引用规范：视频参考素材按 @handle 或 @图N/@视频N/@音频N 明确说明参考对象与边界，严禁输出本地文件路径、推荐落盘路径或冗余资产设定说明。\n\n请按品牌「${tgt.label || tgt.targetId}」的语法风格输出可直接用于生成的提示词正文：`;
    const r = await callTextLlm(sys, usr);
    if (!r || !r.ok) return { ok: false, error: (r && r.error) || "本地 AI 生成提示词失败" };
    return { ok: true, prompt: String(r.text || "").trim(), targetId: tgt.targetId, label: tgt.label, model: r.model };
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

  /* ── 判断图像引擎是否支持图生图（I2I，用于图像精修能力过滤）── */
  const PURE_T2I_MODEL_RE = /\b(dall-e-3|dalle-3|imagen-[1-4](?!.*edit)|cogview-3|sd-turbo|wanx-v1)\b/i;

  function imageEngineSupportsI2I(entry) {
    if (!entry || typeof entry !== "object") return false;
    if (entry.local) {
      return ["flux3klein", "qwenimage", "krea2", "mossimage"].includes(String(entry.providerId || "").toLowerCase());
    }
    const pType = String(entry.providerType || "").toLowerCase();
    const model = String(entry.model || "").trim();
    if (pType === "image_mj") return false;
    if (model && PURE_T2I_MODEL_RE.test(model)) return false;
    if (Array.isArray(entry.capabilities) && entry.capabilities.length) {
      return entry.capabilities.includes("i2i");
    }
    return true;
  }

  /* ── 汇总全部可用生图引擎（云端/MCP + 本地 FLUX3/Qwen/Krea2/MOSS + 云算力）── */
  async function listAllImageEngines() {
    const out = [];
    const cfgAll = (typeof S !== "undefined" && S && S.config) || {};
    const cfgProvs = Array.isArray(cfgAll.providers) ? cfgAll.providers : [];
    const cloudProvs = listImageProvidersAndModels();
    for (const p of cloudProvs) {
      const rawProv = cfgProvs.find((x) => x && x.id === p.id) || null;
      const isRelay = !!(rawProv && (String(rawProv.source || "") === "mtnode-relay" || rawProv.id === "mtnode-relay"));
      const models = Array.isArray(p.models) && p.models.length ? p.models : [p.defaultModel || p.name || p.type || "default"];
      for (const model of models) {
        const mdl = String(model || "").trim();
        if (!mdl) continue;
        const baseEntry = {
          id: `img_cloud:${p.id}:${mdl}`,
          category: "image",
          providerId: p.id,
          providerName: p.name || p.id,
          providerType: p.type || "",
          isRelay,
          model: mdl,
          label: `${p.name || p.id} · ${mdl}`,
          local: false,
          healthy: !!p.healthy,
          isMcpPlatform: /_mcp$/i.test(String(p.type || "")),
          stateText: p.healthy ? "就绪" : /_mcp$/i.test(String(p.type || "")) ? "未登录" : "未配置凭据",
        };
        if (isRelay && typeof relayPriceOf === "function") {
          const rp = relayPriceOf(rawProv, mdl);
          if (rp && rp.kind === "image") baseEntry.relayPrice = rp;
        }
        const canI2I = imageEngineSupportsI2I(baseEntry);
        baseEntry.supportsI2I = canI2I;
        baseEntry.capabilities = canI2I ? ["t2i", "i2i"] : ["t2i"];
        out.push(baseEntry);
      }
    }
    let probed = null;
    try { probed = await probeAllBackends(); } catch (_) {}
    const matrix = probed && Array.isArray(probed.matrix) ? probed.matrix : [];
    const localSeen = new Set();
    for (const m of matrix) {
      if (!m || m.category !== "image" || !m.local) continue;
      if (localSeen.has(m.providerId)) continue;
      localSeen.add(m.providerId);
      const canI2I = imageEngineSupportsI2I(m);
      out.push(Object.assign({}, m, {
        supportsI2I: canI2I,
        capabilities: canI2I ? ["t2i", "i2i"] : ["t2i"],
        stateText: m.healthy ? "本地就绪" : (m.cloudModelId ? "未启动（可选云算力）" : "未启动"),
      }));
    }
    const fallbacks = [
      { id: "local:flux3klein", providerId: "flux3klein", label: "FLUX 3 Klein（本地生图）", cloudModelId: "flux3-klein-local" },
      { id: "local:qwenimage", providerId: "qwenimage", label: "Qwen Image 2.1（本地生图）", cloudModelId: "qwen-image-local" },
      { id: "local:krea2", providerId: "krea2", label: "Krea 2（本地生图）", cloudModelId: "krea2-local" },
      { id: "local:mossimage", providerId: "mossimage", label: "MOSS Image（本地生图）", cloudModelId: "moss-image-local" },
    ];
    for (const fb of fallbacks) {
      if (localSeen.has(fb.providerId)) continue;
      out.push({
        id: fb.id,
        category: "image",
        providerId: fb.providerId,
        providerName: fb.label,
        model: fb.providerId,
        label: fb.label,
        local: true,
        healthy: false,
        cloudModelId: fb.cloudModelId,
        supportsI2I: true,
        capabilities: ["t2i", "i2i"],
        stateText: "未启动（可选云算力）",
      });
    }
    return out;
  }

  async function listImageRefineEngines() {
    const all = await listAllImageEngines();
    return all.filter((e) => e && e.supportsI2I === true);
  }

  /* ── 真实图像生成（云端/MCP base64/path 落盘 + 本地 FLUX3/Qwen/Krea2/MOSS + 云算力）── */
  async function generateImage({
    project,
    modelEntry,
    prompt,
    negative,
    refs,
    seed,
    useCloud,
    prefix,
    size,
    width,
    height,
    imgQuality,
    imgBackground,
    steps,
    cfg,
    precision,
    workflowMode,
    consistentEdit,
    onTaskId,
    resumeTaskId,
    onProgress,
  }) {
    const a = api();
    const m = modelEntry || {};
    const look = (project && project.look) || {};
    const dim = C().sizeFromAspect(look.aspectRatio || "16:9", look.resolution || "720p");
    const canvasId = (typeof S !== "undefined" && S && S.wf && S.wf.id) || "";
    const nodeId = "dir_img_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6);
    const prog = typeof onProgress === "function" ? onProgress : () => {};
    const useCloudReal = !!(useCloud && m.cloudModelId && window.MTNodeCompute && typeof window.MTNodeCompute.runNodeWithCloud === "function");
    const refArr = Array.isArray(refs) ? refs.filter(Boolean) : [];
    const usedSeed = Number.isFinite(Number(seed)) && Number(seed) >= 0 ? Math.floor(Number(seed)) : Math.floor(Math.random() * 1e9);

    const localizeOut = async (rawPath) => {
      const pStr = String(rawPath || "").trim();
      if (!pStr || !project || !project.id || typeof a.directorImportMedia !== "function") return pStr;
      try {
        const imp = await a.directorImportMedia({
          projectId: project.id,
          srcPath: pStr,
          category: "images",
          assetName: prefix || "ai_img",
        });
        if (imp && imp.ok && imp.path) return String(imp.path);
      } catch (_) {}
      return pStr;
    };

    if (m.local) {
      let targetW = Number(width) > 0 ? Math.round(Number(width)) : 0;
      let targetH = Number(height) > 0 ? Math.round(Number(height)) : 0;
      if ((!targetW || !targetH) && size && /^\d+x\d+$/i.test(String(size).trim())) {
        const parts = String(size).trim().toLowerCase().split("x");
        targetW = Number(parts[0]) || 0;
        targetH = Number(parts[1]) || 0;
      }
      if (!targetW || !targetH) {
        targetW = dim.width;
        targetH = dim.height;
      }
      const base = {
        nodeId,
        canvasWorkflowId: canvasId,
        forceFresh: true,
        prompt: String(prompt || ""),
        negative: String(negative || ""),
        width: targetW,
        height: targetH,
        seed: usedSeed,
        refs: refArr,
        maskPath: "",
      };
      let params = base;
      let fn = null;
      if (m.providerId === "flux3klein") {
        params = Object.assign({}, base, {
          steps: Number(steps) > 0 ? Math.round(Number(steps)) : 16,
          cfg: Number.isFinite(Number(cfg)) ? Number(cfg) : 0,
          precision: precision || "int8",
        });
        fn = a.flux3kleinGenerate;
      } else if (m.providerId === "qwenimage") {
        params = Object.assign({}, base, {
          steps: Number(steps) > 0 ? Math.round(Number(steps)) : 30,
          cfg: Number.isFinite(Number(cfg)) ? Number(cfg) : 0,
          precision: precision || "int8",
        });
        fn = a.qwenimageGenerate;
      } else if (m.providerId === "krea2") {
        params = Object.assign({}, base, {
          steps: Number(steps) > 0 ? Math.round(Number(steps)) : 8,
          cfg: Number.isFinite(Number(cfg)) ? Number(cfg) : 1.0,
          precision: precision || "turbo_int8",
          workflowMode: workflowMode || "turbo",
        });
        fn = a.krea2Generate;
      } else if (m.providerId === "mossimage") {
        params = Object.assign({}, base, {
          steps: Number(steps) > 0 ? Math.round(Number(steps)) : 25,
          cfg: Number.isFinite(Number(cfg)) ? Number(cfg) : 2.5,
          precision: precision || "sft_int8",
          workflowMode: workflowMode || "sft",
        });
        fn = a.mossimageGenerate;
      } else {
        return { ok: false, error: "不支持的本地生图引擎：" + m.providerId };
      }

      if (!useCloudReal && typeof fn !== "function") {
        return { ok: false, error: `本地生图插件 ${m.providerId} 未就绪` };
      }
      prog(useCloudReal ? "正在连接云端算力生图…" : `正在调用 ${m.label}…`, 20);
      const r = useCloudReal
        ? await window.MTNodeCompute.runNodeWithCloud(m.cloudModelId, { id: nodeId, kind: m.providerId + "_gen" }, params, (ev) => {
            if (ev) prog(ev.message || ev.stage || "云端出图中…", Number(ev.pct) || 50);
          })
        : await fn(params);
      if (!r || !r.ok) return { ok: false, error: (r && (r.message || r.error)) || "本地生图失败" };
      const outPathRaw = String(r.path || (Array.isArray(r.paths) && r.paths[0]) || "");
      if (!outPathRaw) return { ok: false, error: "生图返回缺少文件路径" };
      const outPath = await localizeOut(outPathRaw);
      return { ok: true, kind: "image", path: outPath, nodeId, model: m.label, seed: usedSeed, size: `${targetW}x${targetH}` };
    }

    // 云端 / 中转 / MCP 图像 API（返回 base64 或本地 path，统一落盘到作品 media/images/）
    const provs = (typeof S !== "undefined" && S && S.config && S.config.providers) || [];
    const prov = provs.find((p) => p && p.id === m.providerId);
    if (!prov) return { ok: false, error: "找不到图像服务商：" + (m.providerId || "未选择") };
    const sizeStr = size && String(size).trim() ? String(size).trim() : "auto";
    prog(`正在调用 ${m.label}…`, 30);
    const maxImgs = /qwen-image/i.test(String(m.model || "")) ? 10 : 4;
    const reqSpec = {
      provider: prov,
      kind: "image",
      model: m.model,
      prompt: String(prompt || ""),
      negativePrompt: String(negative || ""),
      texts: [],
      images: refArr.slice(0, maxImgs),
      refImage: refArr[0] || "",
      size: sizeStr,
      nodeId,
      seed: usedSeed >= 0 ? usedSeed : undefined,
      resumeTaskId: resumeTaskId || undefined,
    };
    if (typeof consistentEdit === "boolean") reqSpec.consistentEdit = consistentEdit;
    if (imgQuality) reqSpec.imgQuality = String(imgQuality).trim().toLowerCase();
    if (imgBackground) reqSpec.imgBackground = String(imgBackground).trim().toLowerCase();
    const r = await a.apiCall(reqSpec);
    if (r && r.taskId && typeof onTaskId === "function") {
      try { onTaskId(r.taskId, { providerId: prov.id, providerType: prov.type || "" }); } catch (_) {}
    }
    if (r && r.relayAuth && typeof mtRelayAuthNotice === "function") mtRelayAuthNotice();
    if (!r || !r.ok) return { ok: false, error: (r && r.error) || "云端生图失败", taskId: (r && r.taskId) || undefined };
    if (r.path) {
      const savedPath = await localizeOut(r.path);
      return { ok: true, kind: "image", path: savedPath, nodeId, model: m.label, seed: usedSeed, size: sizeStr, taskId: r.taskId || undefined };
    }
    if (!r.base64) return { ok: false, error: "云端生图未返回图像数据（无 base64/path）" };
    if (!a.directorSaveBase64) return { ok: false, error: "缺少 directorSaveBase64 落盘通道" };
    const saved = await a.directorSaveBase64({
      projectId: project.id,
      base64: r.base64,
      ext: r.ext || "png",
      category: "images",
      prefix: prefix || "ai_img",
    });
    if (!saved || !saved.ok) return { ok: false, error: "图像落盘失败：" + ((saved && saved.error) || "") };
    return { ok: true, kind: "image", path: saved.path, nodeId, model: m.label, seed: usedSeed, size: sizeStr, taskId: r.taskId || undefined };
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

  /* ── 音频提供商汇总 + 配音（Breeze/DeepSeek/MOSS/云端与多模态共享 TTS）+ 配乐（Suno/ACE-Flash/ACE-Step/YuE2）──── */
  function isLocalEngineHealthy(st) {
    if (!st || typeof st !== "object") return false;
    return !!(st.healthy || st.running || st.ready || st.state === "running" || st.state === "ready" || st.ok === true && (st.running || st.installed));
  }

  function formatLocalEngineStatus(st) {
    if (!st || typeof st !== "object") return "未探测";
    if (st.running || st.ready || st.healthy || st.state === "running" || st.state === "ready") return "运行中";
    if (st.installed) return "已安装（待启动）";
    return st.error || "未安装";
  }

  function listAudioProviders(probed) {
    const matrix = (probed && Array.isArray(probed.matrix)) ? probed.matrix : [];
    const localSt = (probed && probed.localStatus) || {};
    const byId = (id) => matrix.find((m) => m && m.id === id) || null;
    const breeze = byId("local:breeze") || { id: "local:breeze", label: "Breeze TTS 2（本地）", healthy: false, statusText: "未探测" };
    const dsTts = byId("cloud:deepseek_tts") || { id: "cloud:deepseek_tts", label: "DeepSeek 语音（云端）", healthy: false, statusText: "未配置凭据" };
    const moss = byId("local:mosstts") || { id: "local:mosstts", label: "MOSS-TTS-Nano（内置）", healthy: false, statusText: "未探测" };
    const suno = byId("cloud:suno") || { id: "cloud:suno", label: "Suno（云端 MCP）", healthy: false, statusText: "未登录" };
    const yue2 = byId("local:yue2") || { id: "local:yue2", label: "YuE2（本地）", healthy: false, statusText: "未探测" };
    const aceFlashHealthy = isLocalEngineHealthy(localSt.aceflash);
    const aceStepHealthy = isLocalEngineHealthy(localSt.acestep);
    const cfg = (typeof S !== "undefined" && S && S.config) || {};
    const cloudTts = (Array.isArray(cfg.providers) ? cfg.providers : [])
      .filter((p) => p && isSharedTtsProvider(p) && !(typeof providerDisabled === "function" && providerDisabled(p)))
      .map((p) => {
        const pt = String(p.type || "").toLowerCase();
        const isShared = !pt.startsWith("tts_");
        let models = [];
        try {
          if (typeof modelsOfKind === "function") models = modelsOfKind(cfg, p, "tts");
        } catch (_) {}
        if (!models.length && Array.isArray(p.models)) {
          models = isShared
            ? p.models.filter((m) => /tts|speech|cosyvoice|seed-audio|qwen-audio|sambert/i.test(String(m)))
            : p.models.slice();
        }
        const isBailian = pt === "tts_bailian" || pt === "video_bailian_mcp";
        const isVolc = pt === "tts_volc" || pt === "video_jimeng_mcp";
        const isMm = pt === "tts_minimax" || pt === "tts_minimax_mcp" || pt === "video_minimax_mcp";
        const healthy = provHasCred(p);
        return {
          id: "tts:" + p.id,
          providerId: p.id,
          providerType: pt,
          label: `${p.name || p.type}${isShared ? "（全模态共享）" : "（云端 TTS）"}`,
          local: false,
          shared: isShared,
          healthy,
          statusText: healthy ? "就绪" : isShared ? "未登录" : "未配置凭据",
          models,
          supportsVoiceClone: isBailian || isMm,
          supportsVoiceDesign: isBailian,
          supportsSeedAudio: isVolc && models.some((m) => /seed-audio/i.test(String(m))),
        };
      });
    const anyCloudTtsReady = cloudTts.some((x) => x.healthy);
    const anyMusicReady = !!(suno.healthy || aceFlashHealthy || aceStepHealthy || yue2.healthy);
    return {
      voice: [
        { id: "auto", label: "自动选择就绪引擎", local: false, healthy: !!(breeze.healthy || dsTts.healthy || moss.healthy || anyCloudTtsReady), statusText: anyCloudTtsReady ? "优先云端/共享 TTS" : breeze.healthy ? "将优先 Breeze" : dsTts.healthy ? "将优先 DeepSeek" : moss.healthy ? "将优先 MOSS" : "待启动" },
        ...cloudTts,
        { id: "breeze", label: breeze.label, local: true, healthy: !!breeze.healthy, statusText: breeze.statusText, supportsCloud: true, supportsRefAudio: true },
        { id: "deepseek_tts", label: dsTts.label, local: false, healthy: !!dsTts.healthy, statusText: dsTts.statusText, voices: ["stella", "tide"] },
        { id: "mosstts", label: moss.label, local: true, healthy: !!moss.healthy, statusText: moss.statusText },
      ],
      bgm: [
        { id: "auto", label: "自动选择就绪引擎", local: false, healthy: anyMusicReady, statusText: suno.healthy ? "将优先 Suno" : aceFlashHealthy ? "将优先 ACE-Flash" : aceStepHealthy ? "将优先 ACE-Step 1.5" : yue2.healthy ? "将优先 YuE2" : "待就绪" },
        { id: "suno", label: suno.label, local: false, healthy: !!suno.healthy, statusText: suno.statusText, supportsCloud: false, paid: true },
        { id: "ace_flash", label: "ACE Music V1 Flash（本地极速）", local: true, healthy: aceFlashHealthy, statusText: formatLocalEngineStatus(localSt.aceflash), supportsAbc: true, supportsCloud: false },
        { id: "ace_step", label: "ACE-Step 1.5（本地全能）", local: true, healthy: aceStepHealthy, statusText: formatLocalEngineStatus(localSt.acestep), supportsTasks: true, supportsCloud: false },
        { id: "yue2", label: yue2.label, local: true, healthy: !!yue2.healthy, statusText: yue2.statusText, supportsCloud: true, supportsAbc: true },
      ],
      sfx: [
        { id: "manual", label: "本地导入 / 第三方 Agent 生成", local: true, healthy: true, statusText: "就绪" },
      ],
      breezePresets: (probed && Array.isArray(probed.breezePresets)) ? probed.breezePresets : [],
    };
  }

  async function listVoiceOptions(providerId, model) {
    const a = api();
    const pid = String(providerId || "").trim();
    if (!pid || pid === "auto" || pid === "mosstts") {
      return { ok: true, voices: [] };
    }
    if (pid === "deepseek_tts" || pid === "deepseek") {
      return {
        ok: true,
        voices: [
          { id: "stella", name: "Stella（女声）", category: "预设" },
          { id: "tide", name: "Tide（男声）", category: "预设" },
        ],
      };
    }
    if (pid === "breeze") {
      const r = await safeCall(() => a.breezePresets && a.breezePresets());
      const arr = r && Array.isArray(r.presets) ? r.presets : Array.isArray(r) ? r : [];
      return {
        ok: true,
        voices: arr.map((p) => ({
          id: p.id || p.presetId || p.name || "",
          name: p.name || p.label || p.id || "",
          category: p.category || "Breeze 预设",
        })).filter((x) => x.id),
      };
    }
    const cleanPid = pid.startsWith("tts:") ? pid.slice(4) : pid;
    const cfg = (typeof S !== "undefined" && S && S.config) || {};
    const prov = (Array.isArray(cfg.providers) ? cfg.providers : []).find((x) => x && x.id === cleanPid);
    if (!prov || !a.ttsVoices) return { ok: false, error: "未找到指定的语音服务商或 ttsVoices 接口不可用", voices: [] };
    const r = await safeCall(() => a.ttsVoices({ provider: prov, model: String(model || "").trim() }));
    if (!r || r.ok === false) return { ok: false, error: (r && r.error) || "获取音色列表失败", voices: [] };
    const list = Array.isArray(r.voices) ? r.voices : Array.isArray(r.items) ? r.items : [];
    return {
      ok: true,
      voices: list.map((v) => ({
        id: String(v.id || v.voiceId || v.voice || v.name || ""),
        name: String(v.name || v.label || v.voiceName || v.id || ""),
        category: String(v.category || v.source || (v.isCustom ? "自定义" : "系统音色")),
        isCustom: !!(v.isCustom || /custom|clone|design/i.test(String(v.source || v.category || ""))),
        model: String(v.model || ""),
      })).filter((x) => x.id),
    };
  }

  function resolveSharedTtsProvById(providerId) {
    const cleanPid = String(providerId || "").startsWith("tts:") ? String(providerId).slice(4) : String(providerId || "");
    const cfg = (typeof S !== "undefined" && S && S.config) || {};
    const list = Array.isArray(cfg.providers) ? cfg.providers : [];
    if (cleanPid) {
      const hit = list.find((x) => x && x.id === cleanPid && isSharedTtsProvider(x));
      if (hit) return hit;
    }
    return list.find((x) => x && (x.type === "tts_bailian" || x.type === "video_bailian_mcp") && provHasCred(x)) || null;
  }

  async function cloneVoiceViaCli({ providerId, model, audioPath, prefix, language }) {
    const a = api();
    if (!a.ttsCliVoiceClone) return { ok: false, error: "ttsCliVoiceClone 接口未就绪" };
    const prov = resolveSharedTtsProvById(providerId);
    if (!prov) return { ok: false, error: "未找到支持音色复刻的已登录服务商（如阿里云百炼）" };
    return await a.ttsCliVoiceClone({
      provider: prov,
      providerId: prov.id,
      type: prov.type,
      model: String(model || "cosyvoice-v3.5-flash"),
      audioPath: String(audioPath || "").trim(),
      prefix: String(prefix || "dirvoice").trim(),
      language: String(language || "zh"),
    });
  }

  async function designVoiceViaCli({ providerId, model, prompt, previewText, prefix, language }) {
    const a = api();
    if (!a.ttsCliVoiceDesign) return { ok: false, error: "ttsCliVoiceDesign 接口未就绪" };
    const prov = resolveSharedTtsProvById(providerId);
    if (!prov) return { ok: false, error: "未找到支持音色设计的已登录服务商（如阿里云百炼）" };
    return await a.ttsCliVoiceDesign({
      provider: prov,
      providerId: prov.id,
      type: prov.type,
      model: String(model || "qwen-audio-3.1-tts-next"),
      prompt: String(prompt || "").trim(),
      previewText: String(previewText || "").trim(),
      prefix: String(prefix || "dirdesign").trim(),
      language: String(language || "zh"),
    });
  }

  async function generateDialogueAudio({ shot, asset, preferEngine, model, ttsOpts, text, voiceId, refAudio, refText, instruction, mode, speed, useCloud, cfgScale, seed, nodeId: nodeIdIn }) {
    const a = api();
    const ap = asset && asset.audioProfile ? asset.audioProfile : {};
    const vb = asset && asset.voiceBinding ? asset.voiceBinding : {};
    const dlg = (shot && shot.dialogue) || {};
    const finalText = String(text !== undefined ? text : (dlg.text || ap.sampleLine || "")).trim();
    if (!finalText) return { ok: false, error: "请先填写对白或试听台词文本" };
    const engChoice = String(preferEngine || ap.provider || vb.engine || "auto").toLowerCase();
    const reqModel = String(model !== undefined ? model : (ap.model || "")).trim();
    const extraOpts = (ttsOpts && typeof ttsOpts === "object") ? ttsOpts : {};
    const nodeId = String(nodeIdIn || ("dir_tts_" + ((shot && shot.id) || (asset && asset.id) || "ast") + "_" + Date.now().toString(36)));
    const presetId = String(voiceId !== undefined ? voiceId : (ap.voicePresetId || vb.presetId || dlg.voiceId || ""));
    const finalRefAudio = String(refAudio !== undefined ? refAudio : (ap.refAudioPath || vb.refAudio || ""));
    const finalRefText = String(refText !== undefined ? refText : (ap.refText || ""));
    const finalInst = String(instruction !== undefined ? instruction : (ap.instruction || (dlg.emotion && dlg.emotion !== "平静" ? `语气：${dlg.emotion}` : "")));
    const finalMode = String(mode || ap.voiceMode || "auto");
    const finalSpeed = Number.isFinite(Number(speed !== undefined ? speed : ap.speed)) && Number(speed !== undefined ? speed : ap.speed) > 0
      ? Number(speed !== undefined ? speed : ap.speed)
      : undefined;
    const finalCloud = useCloud !== undefined ? !!useCloud : !!ap.useCloud;
    const finalCfg = Number.isFinite(Number(cfgScale)) && Number(cfgScale) > 0 ? Math.max(1, Math.min(10, Number(cfgScale))) : undefined;
    const finalSeed = Number.isFinite(Number(seed)) && Number(seed) >= 0 ? Math.round(Number(seed)) : undefined;
    const dsVoice = (ap.deepseekVoice === "tide" || voiceId === "tide") ? "tide" : "stella";

    const tryBreeze = async () => {
      if (!a.breezeGenerate) return null;
      const params = {
        nodeId,
        workflowId: (typeof S !== "undefined" && S && S.wf && S.wf.id) || "",
        text: finalText,
        voice: presetId,
        presetId,
        refAudio: finalRefAudio,
        refText: finalRefText,
        instruction: finalInst,
        mode: finalMode,
        speed: finalSpeed,
        cfgScale: finalCfg,
        seed: finalSeed,
        response_format: "wav",
      };
      const r = (finalCloud && window.MTNodeCompute && typeof window.MTNodeCompute.runNodeWithCloud === "function")
        ? await window.MTNodeCompute.runNodeWithCloud("breeze-tts-local", { id: nodeId, title: "导演台配音" }, params)
        : await a.breezeGenerate(params);
      if (r && r.ok && r.path) {
        return {
          ok: true,
          path: r.path,
          engine: finalCloud ? "Breeze TTS 2（云算力）" : "Breeze TTS 2",
          durationSec: Number(r.durationSec) || 0,
        };
      }
      return { ok: false, error: (r && (r.message || r.error)) || "Breeze TTS 合成失败" };
    };

    const tryDeepSeek = async () => {
      if (!a.dsSpeechTtsFile || typeof window.dsSpeechOfficialProvider !== "function") return null;
      const prov = window.dsSpeechOfficialProvider();
      if (!prov || !prov.apiKey) {
        return { ok: false, error: "官方 DeepSeek 提供商未配置 API Key（请在设置 · 模型服务中填写）" };
      }
      const r = await a.dsSpeechTtsFile({
        provider: prov,
        text: finalText,
        voiceId: dsVoice,
        format: "wav",
        filterMarkdown: true,
        stream: false,
      });
      if (r && r.ok && r.path) return { ok: true, path: r.path, engine: `DeepSeek 语音（${dsVoice}）`, durationSec: r.durationSec || 0 };
      return { ok: false, error: (r && (r.message || r.error)) || "DeepSeek 云端语音合成失败" };
    };

    const tryMoss = async () => {
      if (!a.mossTtsSpeak) return null;
      const r = await a.mossTtsSpeak({ text: finalText, voice: presetId });
      if (r && r.ok && (r.path || r.audioPath)) {
        return { ok: true, path: r.path || r.audioPath, engine: "MOSS-TTS-Nano" };
      }
      return { ok: false, error: (r && r.error) || "MOSS-TTS 合成失败" };
    };

    const tryCloudTts = async (prov) => {
      if (!prov || !a.apiCall) return null;
      const cfg = (typeof S !== "undefined" && S && S.config) || {};
      let ttsModels = [];
      try { if (typeof modelsOfKind === "function") ttsModels = modelsOfKind(cfg, prov, "tts"); } catch (_) {}
      if (!ttsModels.length && Array.isArray(prov.models)) ttsModels = prov.models;
      const chosenModel = reqModel || (ttsModels && ttsModels[0]) || "";
      const r = await a.apiCall({
        provider: prov,
        kind: "tts",
        model: chosenModel,
        prompt: finalText,
        wfId: (typeof S !== "undefined" && S && S.wf && S.wf.id) || "director",
        nodeId,
        outName: "dir_tts_" + Date.now().toString(36),
        ttsOpts: Object.assign(
          {
            voice: presetId,
            speed: finalSpeed || 1.0,
            volume: 1.0,
            pitch: 0,
            emotion: finalInst,
            format: "mp3",
          },
          extraOpts,
        ),
      });
      if (r && r.ok && r.path) return { ok: true, path: r.path, engine: r.provider || prov.name || prov.type, model: chosenModel };
      return { ok: false, error: (r && r.error) || "云端 TTS 合成失败" };
    };

    if (engChoice.startsWith("tts:")) {
      const pid = engChoice.slice(4);
      const provs = (typeof S !== "undefined" && S && S.config && Array.isArray(S.config.providers)) ? S.config.providers : [];
      const hit = provs.find((x) => x && x.id === pid && isSharedTtsProvider(x));
      if (!hit) return { ok: false, error: "未找到指定的云端/共享 TTS 服务商：" + pid };
      return (await tryCloudTts(hit)) || { ok: false, error: "云端 TTS 调用接口未就绪" };
    }
    if (engChoice === "breeze") return (await tryBreeze()) || { ok: false, error: "Breeze TTS 2 插件未就绪" };
    if (engChoice === "deepseek_tts" || engChoice === "deepseek") return (await tryDeepSeek()) || { ok: false, error: "DeepSeek 云端语音接口未就绪" };
    if (engChoice === "mosstts") return (await tryMoss()) || { ok: false, error: "MOSS-TTS-Nano 未就绪" };

    const errs = [];
    const cfgProvs = (typeof S !== "undefined" && S && S.config && Array.isArray(S.config.providers)) ? S.config.providers : [];
    const readyCloudTts = cfgProvs.find((x) => x && isSharedTtsProvider(x) && provHasCred(x) && !(typeof providerDisabled === "function" && providerDisabled(x)));
    if (readyCloudTts) {
      const cr = await tryCloudTts(readyCloudTts);
      if (cr && cr.ok) return cr;
      if (cr && cr.error) errs.push(cr.error);
    }
    for (const fn of [tryBreeze, tryDeepSeek, tryMoss]) {
      const r = await fn();
      if (r && r.ok) return r;
      if (r && r.error) errs.push(r.error);
    }
    return { ok: false, error: errs.length ? errs.join("；") : "未检测到可用配音引擎（请在「设置 → 语音模型」配置云端 TTS，或启动 Breeze / MOSS-TTS-Nano）" };
  }

  function randomVoiceDesignSeed() {
    return Math.floor(Math.random() * 2147483640) + 1;
  }

  function randomVoiceDesignCfg() {
    return Math.round((3 + Math.random() * 2) * 10) / 10;
  }

  async function optimizeVoiceDesignPrompt({ name, setting, scene, tier }) {
    const a = api();
    if (typeof a.breezePresetOptimize !== "function") {
      return { ok: false, error: "Breeze 提示词优化接口未就绪" };
    }
    if (!String(setting || "").trim()) {
      return { ok: false, error: "请先填写一句声线设定" };
    }
    return await a.breezePresetOptimize({
      name: String(name || "角色").trim(),
      setting: String(setting || "").trim(),
      scene: String(scene || "").trim(),
      tier: tier === "detail" ? "detail" : "brief",
    });
  }

  async function generateVoiceDesignLines({ name, setting, instruction, scene, count, avoid, sample }) {
    const a = api();
    if (typeof a.breezePresetLines !== "function") {
      return { ok: false, error: "Breeze 候选台词生成接口未就绪" };
    }
    return await a.breezePresetLines({
      name: String(name || "角色").trim(),
      setting: String(setting || "").trim(),
      instruction: String(instruction || "").trim(),
      scene: String(scene || "").trim(),
      count: Math.max(1, Math.min(5, Math.round(Number(count) || 3))),
      avoid: Array.isArray(avoid) ? avoid.filter(Boolean) : [],
      sample: String(sample || "").trim(),
    });
  }

  async function generateVoiceDesignCandidate({ asset, prompt, line, preferEngine, model, useCloud, speed, seed, cfgScale, prefix, language, nodeId: nodeIdIn }) {
    const a = api();
    const finalPrompt = String(prompt || "").trim();
    const finalLine = String(line || "").trim();
    if (!finalPrompt) return { ok: false, error: "请先填写音色设计提示词" };
    if (!finalLine) return { ok: false, error: "请先填写参考试听台词" };

    const engChoice = String(preferEngine || "auto").toLowerCase();
    const finalSeed = Number.isFinite(Number(seed)) && Number(seed) > 0 ? Math.round(Number(seed)) : randomVoiceDesignSeed();
    const finalCfg = Number.isFinite(Number(cfgScale)) && Number(cfgScale) > 0
      ? Math.max(1, Math.min(10, Math.round(Number(cfgScale) * 10) / 10))
      : randomVoiceDesignCfg();
    const nodeId = String(nodeIdIn || `dir_vdesign_${(asset && asset.id) || "ast"}_${Date.now().toString(36)}`);
    const finalSpeed = Number.isFinite(Number(speed)) && Number(speed) > 0 ? Number(speed) : undefined;
    const isCloudProv = engChoice.startsWith("tts:");
    const cfg = (typeof S !== "undefined" && S && S.config) || {};
    const provObj = isCloudProv
      ? (Array.isArray(cfg.providers) ? cfg.providers : []).find((x) => x && x.id === engChoice.slice(4))
      : null;
    const isBailianProv = !!(provObj && (provObj.type === "tts_bailian" || provObj.type === "video_bailian_mcp"));

    const tryBailianDesign = async (provId) => {
      if (typeof a.ttsCliVoiceDesign !== "function") return null;
      const r = await designVoiceViaCli({
        providerId: provId || "",
        model: model || "qwen-audio-3.1-tts-next",
        prompt: finalPrompt,
        previewText: finalLine,
        prefix: String(prefix || "dirdesign").replace(/[^a-zA-Z0-9]/g, "").slice(0, 16) || "dirdesign",
        language: String(language || "zh"),
      });
      if (!r || !r.ok) return { ok: false, error: (r && r.error) || "百炼音色设计失败" };
      const vid = r.voiceId || r.id || (r.voice && (r.voice.voice_id || r.voice.id)) || "";
      let outPath = String(r.previewAudioPath || "").trim();
      let dur = Number(r.durationSec) || 0;
      if (!outPath && vid) {
        const syn = await generateDialogueAudio({
          asset,
          preferEngine: provId ? ("tts:" + provId) : engChoice,
          model,
          voiceId: vid,
          text: finalLine,
          speed: finalSpeed,
          nodeId,
        });
        if (syn && syn.ok && syn.path) {
          outPath = syn.path;
          dur = Number(syn.durationSec) || dur;
        }
      }
      if (!outPath && !vid) return { ok: false, error: "百炼音色设计未返回预览音频或音色 ID" };
      return {
        ok: true,
        path: outPath,
        voiceId: vid,
        engine: "阿里云百炼音色设计",
        model: model || "qwen-audio-3.1-tts-next",
        seed: finalSeed,
        cfgScale: finalCfg,
        durationSec: dur,
      };
    };

    const tryBreezeDesign = async () => {
      if (typeof a.breezeGenerate !== "function") return null;
      const params = {
        nodeId,
        workflowId: (typeof S !== "undefined" && S && S.wf && S.wf.id) || "",
        text: finalLine,
        instruction: finalPrompt,
        mode: "design",
        cfgScale: finalCfg,
        seed: finalSeed,
        speed: finalSpeed,
        response_format: "wav",
        purpose: "voice_design",
      };
      const r = (useCloud && window.MTNodeCompute && typeof window.MTNodeCompute.runNodeWithCloud === "function")
        ? await window.MTNodeCompute.runNodeWithCloud("breeze-tts-local", { id: nodeId, kind: "breeze_gen", useCloudCompute: true, title: "导演台音色设计" }, params)
        : await a.breezeGenerate(params);
      if (r && r.ok && r.path) {
        return {
          ok: true,
          path: r.path,
          voiceId: "",
          engine: useCloud ? "Breeze TTS 2（云算力 · 音色设计）" : "Breeze TTS 2（音色设计）",
          model: "breeze-tts-2",
          seed: finalSeed,
          cfgScale: finalCfg,
          durationSec: Number(r.durationSec) || 0,
        };
      }
      return { ok: false, error: (r && (r.message || r.error)) || "Breeze 音色设计失败" };
    };

    if (isBailianProv) {
      const br = await tryBailianDesign(provObj.id);
      if (br) return br;
    }
    if (engChoice === "breeze" || engChoice === "auto" || !engChoice) {
      const bz = await tryBreezeDesign();
      if (bz && bz.ok) return bz;
      if (engChoice === "breeze") return bz || { ok: false, error: "Breeze TTS 2 插件未就绪" };
      const errs = [];
      if (bz && bz.error) errs.push(bz.error);
      const bl = resolveSharedTtsProvById("");
      if (bl) {
        const blRes = await tryBailianDesign(bl.id);
        if (blRes && blRes.ok) return blRes;
        if (blRes && blRes.error) errs.push(blRes.error);
      }
      const fb = await generateDialogueAudio({
        asset,
        preferEngine: "auto",
        model,
        text: finalLine,
        instruction: finalPrompt,
        mode: "design",
        speed: finalSpeed,
        useCloud,
        cfgScale: finalCfg,
        seed: finalSeed,
        nodeId,
      });
      if (fb && fb.ok) {
        return Object.assign({}, fb, { voiceId: "", seed: finalSeed, cfgScale: finalCfg });
      }
      return { ok: false, error: errs.concat(fb && fb.error ? [fb.error] : []).join("；") || "音色设计失败" };
    }
    const other = await generateDialogueAudio({
      asset,
      preferEngine: engChoice,
      model,
      text: finalLine,
      instruction: finalPrompt,
      mode: "design",
      speed: finalSpeed,
      useCloud,
      cfgScale: finalCfg,
      seed: finalSeed,
      nodeId,
    });
    if (!other || !other.ok) return other || { ok: false, error: "音色设计失败" };
    return Object.assign({}, other, { voiceId: "", seed: finalSeed, cfgScale: finalCfg });
  }

  async function deriveVoiceEmotionRef({ asset, emotion, label, instruction, sampleLine, preferEngine, model, useCloud, speed, seed, cfgScale, nodeId: nodeIdIn }) {
    if (!asset || typeof asset !== "object") return { ok: false, error: "角色资产不存在" };
    const ap = C().createDefaultAudioProfile(asset.audioProfile, asset.voiceBinding);
    const hasStd = !!(ap.refAudioPath || ap.voicePresetId || ap.provider === "deepseek_tts");
    if (!hasStd) {
      return { ok: false, error: "请先为该角色设定标准参考音色（批量生成候选并采纳，或选择本地参考音频 / 绑定云端音色）" };
    }
    const finalEmotion = String(emotion || label || "custom").trim();
    const finalLabel = String(label || finalEmotion).trim();
    const finalInst = String(instruction || "").trim() || `情绪语气：${finalLabel}`;
    const finalLine = String(sampleLine || ap.sampleLine || ap.voiceDesignLine || `这是${finalLabel}情绪下的参考语音。`).trim();
    const finalSeed = Number.isFinite(Number(seed)) && Number(seed) > 0 ? Math.round(Number(seed)) : randomVoiceDesignSeed();
    const finalCfg = Number.isFinite(Number(cfgScale)) && Number(cfgScale) > 0
      ? Math.max(1, Math.min(10, Math.round(Number(cfgScale) * 10) / 10))
      : randomVoiceDesignCfg();
    const prov = String(preferEngine || ap.provider || "auto");
    const r = await generateDialogueAudio({
      asset,
      preferEngine: prov,
      model: model !== undefined ? model : ap.model,
      text: finalLine,
      voiceId: prov === "deepseek_tts" ? ap.deepseekVoice : ap.voicePresetId,
      refAudio: ap.refAudioPath || "",
      refText: ap.refText || "",
      instruction: finalInst,
      mode: ap.refAudioPath ? "direction" : (ap.voiceMode || "auto"),
      speed: speed !== undefined ? speed : ap.speed,
      useCloud: useCloud !== undefined ? useCloud : ap.useCloud,
      seed: finalSeed,
      cfgScale: finalCfg,
      nodeId: nodeIdIn || `dir_vemo_${asset.id}_${Date.now().toString(36)}`,
    });
    if (!r || !r.ok || !r.path) return r || { ok: false, error: `衍生情绪「${finalLabel}」失败` };
    return {
      ok: true,
      path: r.path,
      engine: r.engine || "",
      model: r.model || "",
      emotion: finalEmotion,
      label: finalLabel,
      instruction: finalInst,
      sampleLine: finalLine,
      seed: finalSeed,
      cfgScale: finalCfg,
      durationSec: Number(r.durationSec) || 0,
    };
  }

  async function synthesizeVoiceAudioFromVariant({ asset, variantId, text, extraInstruction, preferEngine, model, useCloud, speed, seed, cfgScale, nodeId: nodeIdIn }) {
    if (!asset || typeof asset !== "object") return { ok: false, error: "角色资产不存在" };
    const ap = C().createDefaultAudioProfile(asset.audioProfile, asset.voiceBinding);
    const finalText = String(text !== undefined ? text : (ap.sampleLine || "")).trim();
    if (!finalText) return { ok: false, error: "请先输入待合成的台词文本" };
    const src = C().resolveVoiceVariantSource(asset, variantId || "standard");
    const extra = String(extraInstruction || "").trim();
    const combinedInst = (src.mode === "emotion" && src.hasOwnAudio)
      ? extra
      : [src.instruction, extra].filter(Boolean).join("；");
    const breezeMode = src.refAudioPath
      ? (combinedInst ? "direction" : "clone")
      : (ap.voiceMode || "auto");
    const prov = String(preferEngine || ap.provider || "auto");
    const r = await generateDialogueAudio({
      asset,
      preferEngine: prov,
      model: model !== undefined ? model : ap.model,
      text: finalText,
      voiceId: prov === "deepseek_tts" ? src.deepseekVoice : src.voicePresetId,
      refAudio: src.refAudioPath || "",
      refText: src.refText || "",
      instruction: combinedInst,
      mode: breezeMode,
      speed: speed !== undefined ? speed : ap.speed,
      useCloud: useCloud !== undefined ? useCloud : ap.useCloud,
      seed,
      cfgScale,
      nodeId: nodeIdIn || `dir_vsyn_${asset.id}_${Date.now().toString(36)}`,
    });
    if (!r || !r.ok || !r.path) return r || { ok: false, error: "语音合成失败" };
    return {
      ok: true,
      path: r.path,
      engine: r.engine || "",
      model: r.model || "",
      variantId: src.variantId,
      variantLabel: src.label,
      emotion: src.emotion,
      durationSec: Number(r.durationSec) || 0,
    };
  }

  async function generateBgmAudio({ prompt, style, lyrics, negativeTags, title, instrumental, vocalGender, durationSec, format, preferEngine, useCloud, projectId, model, sunoModel, weirdness, styleWeight, previewFirst, abc, steps, seed, lowVram, taskType, sourceAudioPath, think, cfgScale, repaintStart, repaintEnd, cot, odeSteps, temperature, topP, topK, repetitionPenalty, offload }) {
    const a = api();
    const engChoice = String(preferEngine || "auto").toLowerCase();
    const nodeId = "dir_bgm_" + Date.now().toString(36);
    const wfId = (typeof S !== "undefined" && S && S.wf && S.wf.id) || String(projectId || "director");
    const finalStyle = String(style || prompt || "cinematic ambient background music, instrumental").trim();
    const finalLyrics = String(lyrics || (instrumental ? "" : prompt) || "").trim();
    const finalFormat = format === "wav" ? "wav" : "mp3";
    const dur = Math.max(0, Math.min(360, Number(durationSec) || 0)) || 30;
    const finalSeed = Number.isFinite(Number(seed)) && Number(seed) >= 0 ? Number(seed) : Math.floor(Math.random() * 1e9);
    const wantPreview = previewFirst !== false;
    const chosenSunoModel = String(sunoModel || model || "").trim();

    const trySuno = async () => {
      if (!a.sunoMcpGenerate) return null;
      const res = await a.sunoMcpGenerate({
        wfId,
        nodeId,
        prompt: finalLyrics || finalStyle,
        lyrics: finalLyrics,
        style: finalStyle,
        negativeTags: String(negativeTags || ""),
        vocalGender: !instrumental && (vocalGender === "m" || vocalGender === "f") ? vocalGender : "",
        weirdness: Number.isFinite(Number(weirdness)) ? Math.max(0, Math.min(100, Number(weirdness))) / 100 : 0.5,
        styleWeight: Number.isFinite(Number(styleWeight)) ? Math.max(0, Math.min(100, Number(styleWeight))) / 100 : 0.5,
        title: String(title || "导演台配乐"),
        mode: "custom",
        instrumental: !!instrumental,
        model: chosenSunoModel,
        previewFirst: wantPreview,
        format: finalFormat,
      });
      if (!res || res.ok === false) {
        return { ok: false, error: (res && (res.error || res.message)) || "Suno 生成失败（请确认 Suno MCP 已登录）" };
      }
      if (wantPreview && res.stage === "preview" && !res.path) {
        return {
          ok: true,
          stage: "preview",
          path: "",
          engine: "Suno (MCP)",
          tracks: Array.isArray(res.tracks) ? res.tracks : [],
        };
      }
      if (res.path) {
        return { ok: true, stage: "downloaded", path: res.path, engine: "Suno (MCP)", tracks: res.tracks || [], selectedTrack: res.selectedTrack || null };
      }
      const firstTrack = (Array.isArray(res.tracks) && res.tracks[0]) || res.selectedTrack || null;
      if (firstTrack && a.sunoMcpDownload) {
        const dl = await a.sunoMcpDownload({
          wfId,
          nodeId,
          trackId: firstTrack.id || "",
          audioUrl: firstTrack.audioUrl || firstTrack.streamUrl || "",
          title: firstTrack.title || title || "suno-track",
          format: finalFormat,
          confirm: true,
        });
        if (dl && dl.ok !== false && dl.path) {
          return { ok: true, stage: "downloaded", path: dl.path, engine: "Suno (MCP)", tracks: res.tracks || [], selectedTrack: firstTrack };
        }
        return { ok: false, error: (dl && dl.error) || "下载 Suno 音频失败" };
      }
      return { ok: false, error: "Suno 未返回可下载的音频文件" };
    };

    const tryAceFlash = async () => {
      if (!a.aceflashRun) return null;
      const r = await a.aceflashRun({
        nodeId,
        workflowId: wfId,
        prompt: finalStyle,
        lyrics: instrumental ? "[instrumental]" : finalLyrics || "[instrumental]",
        abc: String(abc || ""),
        lowVram: lowVram === "on" || lowVram === true ? "on" : "off",
        audioDuration: dur,
        steps: Number(steps) > 0 ? Number(steps) : 0,
        seed: finalSeed,
      });
      if (!r || !r.ok || !r.path) {
        return { ok: false, error: (r && (r.message || r.error)) || "ACE-Flash 配乐生成失败（请确认后端已启动）" };
      }
      return { ok: true, path: r.path, engine: "ACE Music V1 Flash", durationSec: dur };
    };

    const tryAceStep = async () => {
      if (!a.acestepRun) return null;
      const task = ["text2music", "cover", "remix", "repaint", "extract", "complete"].includes(String(taskType || ""))
        ? String(taskType)
        : "text2music";
      const params = {
        nodeId,
        workflowId: wfId,
        prompt: finalStyle,
        lyrics: instrumental ? "[instrumental]" : finalLyrics || "[instrumental]",
        taskType: task,
        sourceAudioPath: String(sourceAudioPath || ""),
        think: task === "text2music" && !!think,
        audioDuration: dur,
        steps: Number(steps) > 0 ? Number(steps) : 0,
        cfgScale: Number(cfgScale) > 0 ? Number(cfgScale) : 0,
        seed: finalSeed,
      };
      if (task === "repaint") {
        params.repaintStart = Number(repaintStart) || 0;
        params.repaintEnd = Number(repaintEnd) || 0;
      }
      const r = await a.acestepRun(params);
      if (!r || !r.ok || !r.path) {
        return { ok: false, error: (r && (r.message || r.error)) || "ACE-Step 1.5 配乐生成失败（请确认后端已启动）" };
      }
      return { ok: true, path: r.path, engine: "ACE-Step 1.5", durationSec: dur };
    };

    const tryYue2 = async () => {
      if (!a.yue2Generate) return null;
      const params = {
        nodeId,
        workflowId: wfId,
        prompt: finalStyle,
        lyrics: instrumental ? "[instrumental]" : finalLyrics || "[instrumental]",
        abc: String(abc || ""),
        cot: ["full", "melody", "off"].includes(String(cot || "")) ? String(cot) : "full",
        audioDuration: Number(durationSec) > 0 ? Math.max(10, Math.min(360, Number(durationSec))) : 0,
        cfgScale: Number(cfgScale) > 0 ? Number(cfgScale) : 0,
        odeSteps: Number(odeSteps) > 0 ? Math.round(Number(odeSteps)) : 0,
        temperature: Number(temperature) > 0 ? Number(temperature) : 0,
        topP: Number(topP) > 0 ? Number(topP) : 0,
        topK: Number(topK) > 0 ? Math.round(Number(topK)) : 0,
        repetitionPenalty: Number(repetitionPenalty) > 0 ? Number(repetitionPenalty) : 0,
        seed: finalSeed,
        offload: offload !== false,
      };
      const r = (useCloud && window.MTNodeCompute && typeof window.MTNodeCompute.runNodeWithCloud === "function")
        ? await window.MTNodeCompute.runNodeWithCloud("yue2-local", { id: nodeId, title: "导演台配乐" }, params)
        : await a.yue2Generate(params);
      if (!r || !r.ok || !r.path) {
        return { ok: false, error: (r && (r.message || r.error)) || "YuE2 配乐生成失败（请确认后端已启动）" };
      }
      return { ok: true, path: r.path, engine: useCloud ? "YuE2（云算力）" : "YuE2", durationSec: params.audioDuration || dur };
    };

    if (engChoice === "suno") return (await trySuno()) || { ok: false, error: "Suno MCP 接口未就绪" };
    if (engChoice === "ace_flash" || engChoice === "aceflash") return (await tryAceFlash()) || { ok: false, error: "ACE-Flash 插件未就绪" };
    if (engChoice === "ace_step" || engChoice === "acestep") return (await tryAceStep()) || { ok: false, error: "ACE-Step 1.5 插件未就绪" };
    if (engChoice === "yue2") return (await tryYue2()) || { ok: false, error: "YuE2 音乐生成插件未就绪" };

    // Auto 顺序：Suno（已登录） -> ACE-Flash（运行中） -> ACE-Step（运行中） -> YuE2
    const errs = [];
    if (a.sunoMcpStatus) {
      const st = await safeCall(() => a.sunoMcpStatus());
      if (st && st.loggedIn && !st.expired) {
        const sr = await trySuno();
        if (sr && sr.ok) return sr;
        if (sr && sr.error) errs.push(sr.error);
      }
    }
    if (a.aceflashStatus) {
      const st = await safeCall(() => a.aceflashStatus());
      if (isLocalEngineHealthy(st)) {
        const r = await tryAceFlash();
        if (r && r.ok) return r;
        if (r && r.error) errs.push(r.error);
      }
    }
    if (a.acestepStatus) {
      const st = await safeCall(() => a.acestepStatus());
      if (isLocalEngineHealthy(st)) {
        const r = await tryAceStep();
        if (r && r.ok) return r;
        if (r && r.error) errs.push(r.error);
      }
    }
    const yr = await tryYue2();
    if (yr && yr.ok) return yr;
    if (yr && yr.error) errs.push(yr.error);
    return { ok: false, error: errs.length ? errs.join("；") : "未检测到可用配乐引擎（请登录 Suno MCP 或安装启动 ACE-Flash / ACE-Step 1.5 / YuE2）" };
  }

  async function generateAssetAudio({ work, asset, options }) {
    if (!asset || typeof asset !== "object") return { ok: false, error: "音频素材不存在" };
    const o = options && typeof options === "object" ? options : {};
    const ap = C().createDefaultAudioProfile(asset.audioProfile, asset.voiceBinding);
    const role = String(o.role || ap.role || C().audioRoleOfAsset(asset) || "voice");
    if (role === "voice") {
      return await generateDialogueAudio({
        asset: Object.assign({}, asset, { audioProfile: ap }),
        preferEngine: o.provider || ap.provider || "auto",
        model: o.model !== undefined ? o.model : ap.model,
        ttsOpts: o.ttsOpts,
        text: o.text !== undefined ? o.text : ap.sampleLine,
        voiceId: o.voicePresetId !== undefined ? o.voicePresetId : (ap.provider === "deepseek_tts" ? ap.deepseekVoice : ap.voicePresetId),
        refAudio: o.refAudioPath !== undefined ? o.refAudioPath : ap.refAudioPath,
        refText: o.refText !== undefined ? o.refText : ap.refText,
        instruction: o.instruction !== undefined ? o.instruction : ap.instruction,
        mode: o.voiceMode || ap.voiceMode,
        speed: o.speed !== undefined ? o.speed : ap.speed,
        useCloud: o.useCloud !== undefined ? o.useCloud : ap.useCloud,
      });
    }
    if (role === "bgm") {
      const targets = Array.isArray(asset.promptTargets) ? asset.promptTargets : [];
      const activeT = targets.find((t) => t.targetId === asset.activePromptTargetId) || targets[0] || null;
      let style = String(o.style !== undefined ? o.style : (o.styleTags !== undefined ? o.styleTags : (ap.styleTags || ""))).trim();
      let lyrics = String(o.lyrics !== undefined ? o.lyrics : ap.lyrics || "").trim();
      let negativeTags = String(o.negativeTags !== undefined ? o.negativeTags : ap.negativeTags || "").trim();
      if (!style && activeT && activeT.prompt) style = activeT.prompt.trim();
      if (!negativeTags && activeT && activeT.negativePrompt) negativeTags = activeT.negativePrompt.trim();
      if (!style) style = C().specToPlainText(asset.spec) || asset.description || asset.name || "cinematic ambient score";
      return await generateBgmAudio({
        prompt: style,
        style,
        lyrics,
        negativeTags,
        title: String(o.title || ap.title || asset.name || "导演台配乐"),
        instrumental: o.instrumental !== undefined ? !!o.instrumental : !!ap.instrumental,
        vocalGender: o.vocalGender !== undefined ? o.vocalGender : ap.vocalGender,
        durationSec: Number(o.durationSec || ap.durationSec || 30),
        format: o.format || ap.format || "mp3",
        preferEngine: o.provider || ap.provider || "auto",
        useCloud: o.useCloud !== undefined ? !!o.useCloud : !!ap.useCloud,
        model: o.model !== undefined ? o.model : ap.model,
        sunoModel: o.sunoModel !== undefined ? o.sunoModel : ap.sunoModel,
        weirdness: o.weirdness !== undefined ? o.weirdness : ap.weirdness,
        styleWeight: o.styleWeight !== undefined ? o.styleWeight : ap.styleWeight,
        previewFirst: o.previewFirst !== undefined ? o.previewFirst : ap.previewFirst,
        abc: o.abc !== undefined ? o.abc : ap.abc,
        steps: o.steps !== undefined ? o.steps : ap.steps,
        seed: o.seed !== undefined ? o.seed : ap.seed,
        lowVram: o.lowVram !== undefined ? o.lowVram : ap.lowVram,
        taskType: o.taskType !== undefined ? o.taskType : ap.taskType,
        sourceAudioPath: o.sourceAudioPath !== undefined ? o.sourceAudioPath : ap.sourceAudioPath,
        think: o.think !== undefined ? o.think : ap.think,
        cfgScale: o.cfgScale !== undefined ? o.cfgScale : ap.cfgScale,
        repaintStart: o.repaintStart !== undefined ? o.repaintStart : ap.repaintStart,
        repaintEnd: o.repaintEnd !== undefined ? o.repaintEnd : ap.repaintEnd,
        cot: o.cot !== undefined ? o.cot : ap.cot,
        odeSteps: o.odeSteps !== undefined ? o.odeSteps : ap.odeSteps,
        temperature: o.temperature !== undefined ? o.temperature : ap.temperature,
        topP: o.topP !== undefined ? o.topP : ap.topP,
        topK: o.topK !== undefined ? o.topK : ap.topK,
        repetitionPenalty: o.repetitionPenalty !== undefined ? o.repetitionPenalty : ap.repetitionPenalty,
        offload: o.offload !== undefined ? o.offload : ap.offload,
        projectId: (work && work.id) || "",
      });
    }
    return { ok: false, error: "当前本机暂未内置音效（SFX）直出引擎：请点击「导入本地音频」，或使用「MCP 生成」交由第三方 Agent 编写音效提示词并导入音频。" };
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

  /* ── 原生文件拖出（Windows 资源管理器 / 必剪 / 剪映等外部软件） ──────────── */
  const _dragEndListeners = new Set();
  let _dragEndListenerWired = false;

  function normalizeDragFilePaths(input) {
    const arr = Array.isArray(input) ? input : [input];
    const out = [];
    const seen = new Set();
    for (const raw of arr) {
      const s = String(raw || "").trim();
      if (!s) continue;
      if (/^(?:https?:|data:|blob:|mtnode-thumb:|aligned:)/i.test(s)) continue;
      const key = s.replace(/\\/g, "/").toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(s);
    }
    return out;
  }

  function ensureDragEndListener() {
    if (_dragEndListenerWired) return;
    const a = api();
    if (!a || typeof a.onDirectorDragEnd !== "function") return;
    _dragEndListenerWired = true;
    try {
      a.onDirectorDragEnd((info) => {
        if (typeof window !== "undefined") window.__drInternalFileDrag = null;
        for (const fn of Array.from(_dragEndListeners)) {
          try { fn(info || {}); } catch (_) {}
        }
      });
    } catch (_) {}
  }

  function onNativeFileDragEnd(cb) {
    if (typeof cb !== "function") return () => {};
    ensureDragEndListener();
    _dragEndListeners.add(cb);
    return () => { _dragEndListeners.delete(cb); };
  }

  function isInternalFileDragActive() {
    return typeof window !== "undefined" && !!window.__drInternalFileDrag;
  }

  /* ── 外部文件拖入格式校验与统一绑定 ──────────────────────────────────────── */
  const MEDIA_EXT_GROUPS = {
    image: [".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif", ".avif", ".svg"],
    video: [".mp4", ".mov", ".webm", ".mkv", ".avi", ".m4v"],
    audio: [".mp3", ".wav", ".ogg", ".flac", ".aac", ".m4a"],
  };
  const MEDIA_KIND_LABELS = {
    image: "图片（PNG/JPG/JPEG/WEBP/BMP/GIF/AVIF/SVG）",
    video: "视频（MP4/MOV/WEBM/MKV/AVI/M4V）",
    audio: "音频（MP3/WAV/OGG/FLAC/AAC/M4A）",
  };

  function classifyMediaFilePath(fp) {
    const clean = String(fp || "").split("#")[0].split("?")[0].trim().toLowerCase();
    const dot = clean.lastIndexOf(".");
    if (dot < 0) return "";
    const ext = clean.slice(dot);
    if (MEDIA_EXT_GROUPS.image.includes(ext)) return "image";
    if (MEDIA_EXT_GROUPS.video.includes(ext)) return "video";
    if (MEDIA_EXT_GROUPS.audio.includes(ext)) return "audio";
    return "";
  }

  function formatAllowedKindsHint(allowedKinds) {
    const list = Array.isArray(allowedKinds) && allowedKinds.length ? allowedKinds : ["image", "video", "audio"];
    return list.map((k) => MEDIA_KIND_LABELS[k] || k).join("、");
  }

  function extractDroppedFilePaths(ev) {
    const files = ev && ev.dataTransfer && ev.dataTransfer.files ? Array.from(ev.dataTransfer.files) : [];
    const out = [];
    const seen = new Set();
    const a = api();
    for (const f of files) {
      let fp = "";
      try {
        if (a && typeof a.getPathForFile === "function") fp = String(a.getPathForFile(f) || "").trim();
      } catch (_) {}
      if (!fp && f && f.path) fp = String(f.path).trim();
      if (!fp) continue;
      const key = fp.replace(/\\/g, "/").toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(fp);
    }
    return out;
  }

  function partitionDroppedFiles(paths, allowedKinds) {
    const allow = new Set(Array.isArray(allowedKinds) && allowedKinds.length ? allowedKinds : ["image", "video", "audio"]);
    const accepted = [];
    const rejected = [];
    for (const raw of Array.isArray(paths) ? paths : []) {
      const fp = String(raw || "").trim();
      if (!fp) continue;
      const kind = classifyMediaFilePath(fp);
      const name = fp.split(/[\\/]/).pop() || fp;
      if (kind && allow.has(kind)) accepted.push({ path: fp, kind, name });
      else rejected.push({ path: fp, kind, name });
    }
    return { accepted, rejected };
  }

  function hasExternalFileDrag(ev) {
    if (isInternalFileDragActive()) return false;
    const dt = ev && ev.dataTransfer;
    if (!dt) return false;
    const types = dt.types ? Array.from(dt.types) : [];
    if (types.includes("application/x-mtnode-dr-clip")) return false;
    try {
      if (typeof window !== "undefined" && window.MTDirectorNle && typeof window.MTDirectorNle.isDragging === "function" && window.MTDirectorNle.isDragging()) {
        return false;
      }
    } catch (_) {}
    return types.includes("Files");
  }

  function bindExternalFileDropZone(node, opts) {
    if (!node) return node;
    const o = opts && typeof opts === "object" ? opts : {};
    const allowedKinds = Array.isArray(o.allowedKinds) && o.allowedKinds.length ? o.allowedKinds : ["image", "video", "audio"];
    const notifyFn = typeof o.notify === "function"
      ? o.notify
      : (typeof window !== "undefined" && typeof window.toast === "function" ? window.toast : () => {});
    const hintText = String(o.acceptHint || formatAllowedKindsHint(allowedKinds));
    if (node.classList) node.classList.add("dr-drop-zone");

    node.addEventListener("dragover", (ev) => {
      if (!hasExternalFileDrag(ev)) return;
      if (typeof o.canAccept === "function" && !o.canAccept(ev)) return;
      ev.preventDefault();
      if (ev.dataTransfer) ev.dataTransfer.dropEffect = "copy";
      if (node.classList) node.classList.add("dr-drop-active");
    });
    node.addEventListener("dragleave", (ev) => {
      if (!ev.relatedTarget || !node.contains(ev.relatedTarget)) {
        if (node.classList) node.classList.remove("dr-drop-active");
      }
    });
    node.addEventListener("drop", async (ev) => {
      if (node.classList) node.classList.remove("dr-drop-active");
      if (!hasExternalFileDrag(ev)) return;
      if (typeof o.canAccept === "function" && !o.canAccept(ev)) return;
      const paths = extractDroppedFilePaths(ev);
      if (!paths.length) return;
      ev.preventDefault();
      ev.stopPropagation();
      const { accepted, rejected } = partitionDroppedFiles(paths, allowedKinds);
      if (!accepted.length) {
        const sample = rejected.slice(0, 3).map((x) => x.name).join("、");
        const hasImgOnly = rejected.length > 0 && rejected.every((x) => x.kind === "image") && !allowedKinds.includes("image");
        if (hasImgOnly) {
          notifyFn(`静态图片不可拖入此处（${sample}）：仅支持 ${hintText}`, "warn");
        } else {
          notifyFn(`不支持的文件格式（${sample}${rejected.length > 3 ? " 等" : ""}）：仅支持 ${hintText}`, "warn");
        }
        return;
      }
      if (typeof o.onDropFiles === "function") {
        await o.onDropFiles(accepted, rejected, ev);
      }
    });
    return node;
  }

  function startNativeFileDrag(pathOrPaths, opts) {
    const files = normalizeDragFilePaths(pathOrPaths);
    if (!files.length) return false;
    const a = api();
    if (!a || typeof a.directorStartDrag !== "function") return false;
    const o = opts && typeof opts === "object" ? opts : {};
    ensureDragEndListener();
    if (typeof window !== "undefined") {
      window.__drInternalFileDrag = {
        files,
        source: String(o.source || "director"),
        startedAt: Date.now(),
      };
    }
    try {
      a.directorStartDrag({
        files,
        file: files[0],
        workId: String(o.workId || ""),
      });
      return true;
    } catch (_) {
      if (typeof window !== "undefined") window.__drInternalFileDrag = null;
      return false;
    }
  }

  function bindNativeFileDrag(el, pathOrGetter, opts) {
    if (!el) return el;
    const o = opts && typeof opts === "object" ? opts : {};
    const isGetter = typeof pathOrGetter === "function";
    const initialFiles = isGetter ? [] : normalizeDragFilePaths(pathOrGetter);
    if (!isGetter && !initialFiles.length) return el;
    el.draggable = true;
    if (el.classList) el.classList.add("dr-file-draggable");
    if (typeof el.querySelectorAll === "function") {
      try {
        el.querySelectorAll("img").forEach((img) => { img.draggable = false; });
      } catch (_) {}
    }
    el.addEventListener("dragstart", (ev) => {
      const tgt = ev && ev.target;
      if (tgt && tgt !== el && typeof tgt.closest === "function") {
        const blockSel = o.allowMediaTarget
          ? "input, textarea, select, button, a, [contenteditable='true']"
          : "input, textarea, select, button, a, audio, video, [contenteditable='true']";
        if (tgt.closest(blockSel)) return;
      }
      const raw = isGetter ? pathOrGetter() : pathOrGetter;
      const files = normalizeDragFilePaths(raw);
      if (!files.length) {
        ev.preventDefault();
        return;
      }
      ev.preventDefault();
      ev.stopPropagation();
      startNativeFileDrag(files, o);
    });
    return el;
  }

  /* ── 复用画布视频节点（proc_video / video_gen）的真实服务商、模型与参数契约 ── */
  function listVideoProvidersAndModels() {
    const cfg = (typeof S !== "undefined" && S && S.config) || {};
    const allProvs = Array.isArray(cfg.providers) ? cfg.providers : [];
    const out = [];
    for (const p of allProvs) {
      if (!p || !p.id) continue;
      if (String(p.source || "") === "mtnode-relay") continue;
      if (typeof providerDisabled === "function" && providerDisabled(p)) continue;
      const pType = String(p.type || "").toLowerCase();
      const supportsVid =
        typeof providerSupportsVideo === "function"
          ? providerSupportsVideo(cfg, p)
          : pType.startsWith("video_");
      if (!supportsVid) continue;
      const models =
        typeof modelsOfKind === "function"
          ? modelsOfKind(cfg, p, "video")
          : Array.isArray(p.models)
            ? p.models.slice()
            : p.defaultModel
              ? [p.defaultModel]
              : [];
      const hasCred = provHasCred(p);
      out.push({
        id: p.id,
        name: p.name || p.id,
        type: pType,
        source: String(p.source || ""),
        isRelay: false,
        zeroBalance: false,
        channel: String(p.videoChannel || p.channel || p.jimengChannel || "").toLowerCase(),
        models: models.length ? models : [p.defaultModel || p.name || pType],
        stateText: hasCred ? "就绪" : typeof providerStateText === "function" ? providerStateText(p) : /_mcp$/.test(pType) ? "未登录" : "未配置凭据",
        healthy: hasCred,
        isMcpPlatform: typeof isMcpVideoType === "function" ? isMcpVideoType(pType) : /_mcp$/.test(pType),
      });
    }
    const relayVid =
      typeof relayVideoPickerState === "function" ? relayVideoPickerState(cfg) : null;
    if (relayVid && relayVid.prov && relayVid.models.length) {
      const rp = relayVid.prov;
      const hasCred = provHasCred(rp);
      const zero = !!relayVid.zeroBalance;
      out.push({
        id: rp.id,
        name: (!rp.name || rp.name === "MTNode 中转服务" || rp.name === "MTNode 中转") ? "MTNode" : rp.name,
        type: String(rp.type || "text_openai").toLowerCase(),
        source: "mtnode-relay",
        isRelay: true,
        zeroBalance: zero,
        balanceYuan: Number(relayVid.balanceYuan) || 0,
        channel: "",
        models: relayVid.models.slice(),
        stateText: zero ? "余额为 0" : hasCred ? "就绪" : "未就绪",
        healthy: !zero && hasCred,
        isMcpPlatform: false,
        _virtualProv: rp,
      });
    }
    return out;
  }

  function listImageProvidersAndModels() {
    const cfg = (typeof S !== "undefined" && S && S.config) || {};
    const allProvs = Array.isArray(cfg.providers) ? cfg.providers : [];
    const out = [];
    for (const p of allProvs) {
      if (!p || !p.id) continue;
      if (typeof providerDisabled === "function" && providerDisabled(p)) continue;
      let hasImg = false;
      try {
        hasImg = typeof providerHasKind === "function" ? providerHasKind(cfg, p, "image") : p.type === "image_openai";
      } catch (_) {
        hasImg = p.type === "image_openai";
      }
      if (!hasImg) continue;
      const models =
        typeof modelsOfKind === "function"
          ? modelsOfKind(cfg, p, "image")
          : Array.isArray(p.models)
            ? p.models.slice()
            : [];
      out.push({
        id: p.id,
        name: p.name || p.id,
        type: String(p.type || ""),
        models,
        healthy: provHasCred(p),
      });
    }
    return out;
  }

  async function listH3Workflows() {
    const a = api();
    if (!a.h3WorkflowList) return [];
    const r = await safeCall(() => a.h3WorkflowList());
    if (Array.isArray(r)) return r;
    if (r && Array.isArray(r.workflows)) return r.workflows;
    return [];
  }

  function buildShotVideoRequest(shot, work, chapter, compiled) {
    const vn = Object.assign({}, C().createDefaultVideoNode({}, work && work.look), (shot && shot.videoNode) || {});
    const dur = Math.max(1, Number(vn.duration || (shot && shot.durationSec)) || 5);
    const activeTarget = shot && Array.isArray(shot.promptTargets)
      ? shot.promptTargets.find((t) => t && t.targetId === shot.activePromptTargetId && t.category === "video") || null
      : null;
    const rawKlingTool = String(vn.klingToolMode || "auto").trim();
    const klingToolMode = ["auto", "text_to_video", "image_to_video", "omni_ref_video", "motion_control"].includes(rawKlingTool)
      ? rawKlingTool
      : "auto";
    const negPrompt = String(vn.negativePrompt || (compiled && compiled.negative) || (activeTarget && activeTarget.negativePrompt) || (shot && shot.negativePrompt) || "").trim();
    const virtualNode = {
      id: "dir_vid_" + (shot && shot.id ? shot.id : "s") + "_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6),
      kind: "proc_video",
      providerId: vn.providerId || "",
      model: vn.model || "",
      videoMediaMode: vn.mediaMode || "auto",
      videoDuration: dur,
      videoResolution: String(vn.resolution || "720P").toUpperCase(),
      videoRatio: vn.ratio || (work && work.look && work.look.aspectRatio) || "16:9",
      videoAudio: true,
      videoOutputFormat: vn.outputFormat || "mp4",
      videoWatermark: !!vn.watermark,
      videoReturnLastFrame: vn.returnLastFrame !== false,
      videoTaskType: vn.taskType || "auto",
      videoShotType: vn.shotType || "",
      negativePrompt: negPrompt,
      videoEnhancePrompt: !!vn.enhancePrompt,
      videoSeed: Number.isFinite(Number(vn.seed)) ? Number(vn.seed) : -1,
      videoExtraParams: vn.extraParams || "",
      videoKlingTool: klingToolMode,
      videoKeepOriginalSound: !!vn.klingKeepOriginalSound,
      videoHdr: vn.klingHdr || "",
    };
    const videoOpts =
      typeof videoSpecOptsOf === "function"
        ? videoSpecOptsOf(virtualNode)
        : {
            mediaMode: virtualNode.videoMediaMode,
            duration: virtualNode.videoDuration,
            resolution: virtualNode.videoResolution,
            ratio: virtualNode.videoRatio,
            audio: virtualNode.videoAudio,
            outputFormat: virtualNode.videoOutputFormat,
            watermark: virtualNode.videoWatermark,
            returnLastFrame: virtualNode.videoReturnLastFrame,
            taskType: virtualNode.videoTaskType,
            shotType: virtualNode.videoShotType,
            negativePrompt: virtualNode.negativePrompt,
            enhancePrompt: virtualNode.videoEnhancePrompt,
            seed: virtualNode.videoSeed,
            extraParams: virtualNode.videoExtraParams,
            klingToolMode: virtualNode.videoKlingTool,
            klingKeepOriginalSound: virtualNode.videoKeepOriginalSound,
            klingHdr: virtualNode.videoHdr,
          };
    const firstFrame = (compiled && compiled.firstFrame) || (shot && shot.continuity && shot.continuity.startFramePath) || "";
    const lastFrame = (compiled && compiled.lastFrame) || (shot && shot.continuity && shot.continuity.endFramePath) || "";
    const isVirtualMediaUri = (p) => /^aligned:\/\//i.test(String(p || "").trim());
    const refImgs = (compiled && compiled.refImages) || [];
    const refVids = (compiled && compiled.refVideos) || [];
    const refAuds = ((compiled && compiled.refAudios) || []).filter((p) => p && !isVirtualMediaUri(p));
    if (videoOpts.mediaMode === "first_last") {
      videoOpts.firstFrameUrl = firstFrame || refImgs[0] || "";
      videoOpts.lastFrameUrl = lastFrame || "";
    }
    return { virtualNode, videoOpts, firstFrame, lastFrame, refImgs, refVids, refAuds, vn };
  }

  async function prepareAlignedAudioRef(work, chapter, shot) {
    const a = api();
    const core = C();
    if (!core || typeof core.resolveShotAlignedAudio !== "function") {
      return { ok: false, error: "导演台核心缺少 resolveShotAlignedAudio" };
    }
    const vn = (shot && shot.videoNode) || {};
    const resolved = core.resolveShotAlignedAudio(chapter, shot, {
      trackIds: Array.isArray(vn.alignedAudioTrackIds) ? vn.alignedAudioTrackIds : [],
    });
    if (!resolved || !Array.isArray(resolved.items) || !resolved.items.length) {
      return { ok: true, hasAudio: false, path: "", durationSec: resolved ? resolved.shotDurationSec : 0, resolved };
    }
    if (!a.directorExtractAlignedAudio) {
      return { ok: false, error: "主进程对轨音频截取接口未就绪", resolved };
    }
    const r = await safeCall(() =>
      a.directorExtractAlignedAudio({
        workId: (work && work.id) || "",
        shotId: (shot && shot.id) || "",
        shotCode: (shot && shot.code) || "",
        shotDurationSec: resolved.shotDurationSec,
        items: resolved.items,
        signature: resolved.signature,
      }),
    );
    if (!r || !r.ok || !r.path) {
      return {
        ok: false,
        error: (r && r.error) || "对轨音频截取失败",
        code: r && r.code,
        resolved,
      };
    }
    return {
      ok: true,
      hasAudio: true,
      path: r.path,
      durationSec: r.durationSec || resolved.shotDurationSec,
      cached: !!r.cached,
      resolved,
    };
  }

  const RESUME_SUPPORTED_VIDEO_TYPES = new Set([
    "video_happywan",
    "video_bailian_mcp",
    "video_kling_mcp",
    "video_libtv_mcp",
    "video_runninghub_mcp",
    "video_vidu_mcp",
    "video_jimeng_mcp",
    "video_tapnow_mcp",
    "video_updream_mcp",
  ]);

  function isResumeSupportedProviderType(pType) {
    return RESUME_SUPPORTED_VIDEO_TYPES.has(String(pType || "").trim().toLowerCase());
  }

  function isResumeSupportedProvider(provider, model) {
    if (!provider || typeof provider !== "object") return false;
    if (isResumeSupportedProviderType(provider.type)) return true;
    const isRelay = String(provider.source || "") === "mtnode-relay" || String(provider.id || "") === "mtnode-relay";
    if (!isRelay) return false;
    const m = String(model || "").trim();
    if (!m) return true;
    if (/happywan|wan3\.0/i.test(m)) return true;
    const cfg = (typeof S !== "undefined" && S && S.config) || {};
    if (typeof isHappywanLikeProvider === "function" && isHappywanLikeProvider(cfg, provider, m)) return true;
    if (typeof providerSupportsVideo === "function" && providerSupportsVideo(cfg, provider)) return true;
    return false;
  }

  async function listCloudVideoTasks(provider, opts) {
    const a = api();
    if (!a || typeof a.videoListTasks !== "function") {
      return { ok: false, error: "主进程视频任务列表接口未就绪" };
    }
    if (!isResumeSupportedProvider(provider)) {
      return { ok: false, error: "当前服务商暂不支持断点续联（支持 HappyWan / MTNode / 百炼 MCP / 可灵 / LibTV / RunningHub / Vidu / 即梦 / TapNow / Updream）" };
    }
    const o = opts && typeof opts === "object" ? opts : {};
    const r = await safeCall(() =>
      a.videoListTasks({
        provider,
        pageNo: Number(o.pageNo) || 1,
        pageSize: Number(o.pageSize) || 20,
      }),
    );
    return r || { ok: false, error: "读取云端任务列表失败" };
  }

  async function generateShotVideoUnified({ work, chapter, shot, compiled, onProgress, onTaskId, resumeTaskId, takeHint }) {
    const a = api();
    const prog = typeof onProgress === "function" ? onProgress : () => {};
    const notifyTaskId = typeof onTaskId === "function" ? onTaskId : () => {};
    const resumeId = String(resumeTaskId || "").trim();
    const { virtualNode, videoOpts, firstFrame, lastFrame, refImgs, refVids, refAuds, vn } = buildShotVideoRequest(shot, work, chapter, compiled);
    const canvasId = (typeof S !== "undefined" && S && S.wf && S.wf.id) || "";
    const useCloudReal = !resumeId && !!(
      (vn.engineType === "cloud_compute" || vn.useCloudCompute) &&
      window.MTNodeCompute &&
      typeof window.MTNodeCompute.runNodeWithCloud === "function"
    );

    const isVirtualMediaUri = (p) => /^aligned:\/\//i.test(String(p || "").trim());
    let activeCompiled = compiled;
    let mergedRefAudios = (Array.isArray(refAuds) ? refAuds : []).filter((p) => p && !isVirtualMediaUri(p));
    let alignedAudioPath = "";
    if (!resumeId && vn.useAlignedAudioRef) {
      prog("正在截取并混音对轨音频参考…", 8);
      const prep = await prepareAlignedAudioRef(work, chapter, shot);
      if (!prep || !prep.ok) {
        return { ok: false, error: (prep && prep.error) || "对轨音频参考准备失败" };
      }
      if (prep.hasAudio && prep.path) {
        alignedAudioPath = prep.path;
        // 重编一次以确保 @音频1 严格对应对轨音频，其他参考音频顺延编号，并剔除任何虚拟 aligned:// 占位
        activeCompiled = C().compileShotPrompt(shot, work, chapter, shot.promptFormat, { alignedAudioPath });
        mergedRefAudios = [
          prep.path,
          ...((activeCompiled && Array.isArray(activeCompiled.refAudios) ? activeCompiled.refAudios : mergedRefAudios))
            .filter((p) => p && p !== prep.path && !isVirtualMediaUri(p)),
        ];
      } else {
        activeCompiled = C().compileShotPrompt(shot, work, chapter, shot.promptFormat, { alignedAudioPath: "", includeAlignedAudio: false });
        mergedRefAudios = (activeCompiled && Array.isArray(activeCompiled.refAudios) ? activeCompiled.refAudios : mergedRefAudios)
          .filter((p) => p && !isVirtualMediaUri(p));
      }
    }

    if (!resumeId && (vn.engineType === "local_h3" || useCloudReal)) {
      if (!useCloudReal && !a.h3Generate) return { ok: false, error: "本地 MiniMax H3 插件未就绪" };
      const h3Mode = vn.h3Mode === "r2v" ? "r2v" : firstFrame || lastFrame ? "fl2va" : "r2v";
      const params = {
        nodeId: virtualNode.id,
        customWorkflowId: String(vn.customWorkflowId || ""),
        canvasWorkflowId: canvasId,
        mode: h3Mode,
        prompt: activeCompiled.prompt,
        firstImage: h3Mode === "fl2va" ? firstFrame || refImgs[0] || "" : "",
        lastImage: h3Mode === "fl2va" ? lastFrame || "" : "",
        refImages: h3Mode === "r2v" ? refImgs.slice(0, 9) : [],
        refVideos: h3Mode === "r2v" ? refVids.slice(0, 3) : [],
        refAudios: h3Mode === "r2v" ? mergedRefAudios.slice(0, 3) : [],
        duration: Math.min(45, Math.max(2, Number(vn.duration || shot.durationSec) || 5)),
        fps: Number(vn.fps) || (work && work.look && work.look.fps) || 24,
        ratio: vn.ratio || (work.look && work.look.aspectRatio) || "16:9",
        outputRes: String(vn.resolution || "720p").toLowerCase().replace(/^auto$/, "720p"),
        negative: videoOpts.negativePrompt || "",
        negativePrompt: videoOpts.negativePrompt || "",
        seed: Number(vn.seed) >= 0 ? Number(vn.seed) : Math.floor(Math.random() * 1e9),
        steps: Math.max(1, Number(vn.steps) || 20),
      };
      prog(useCloudReal ? "正在连接云算力生成视频…" : "本地 H3 视频生成中…", 15);
      const r = useCloudReal
        ? await window.MTNodeCompute.runNodeWithCloud("minimax-h3", { id: virtualNode.id, kind: "video_gen" }, params, (ev) => {
            if (ev) prog(ev.message || ev.stage || "云算力视频生成中…", Number(ev.pct) || 45);
          })
        : await a.h3Generate(params);
      if (!r || !r.ok) return { ok: false, error: (r && (r.message || r.error)) || "H3 视频生成失败" };
      return { ok: true, kind: "video", path: r.path || "", durationSec: r.durationSec || params.duration, nodeId: virtualNode.id, alignedAudioPath, model: useCloudReal ? "云算力 · MiniMax H3" : "本地 · MiniMax H3" };
    }

    const cfg = (typeof S !== "undefined" && S && S.config) || {};
    const provs = Array.isArray(cfg.providers) ? cfg.providers : [];
    const targetProvId = vn.providerId || (work.look && work.look.defaultVideoProviderId) || "";
    const supportsVid = (p) =>
      typeof providerSupportsVideo === "function"
        ? providerSupportsVideo(cfg, p)
        : String((p && p.type) || "").toLowerCase().startsWith("video_");
    const prov = targetProvId
      ? (provs.find((p) => p && p.id === targetProvId && (supportsVid(p) || (resumeId && String(p.source || "") === "mtnode-relay"))) || null)
      : (provs.find((p) => p && supportsVid(p) && provHasCred(p) && !(typeof providerDisabled === "function" && providerDisabled(p))) || null);
    if (targetProvId && !prov) {
      return { ok: false, error: `指定的视频服务商（${targetProvId}）不可用或未就绪，已阻止自动切换至其他服务商` };
    }
    if (targetProvId === "mtnode-relay" || (prov && String(prov.source || "") === "mtnode-relay")) {
      const hasLocalRelayKey = !!(prov && String(prov.apiKey || "").trim() && String(prov.apiKey || "").trim() !== "mtnode-account-token");
      const signedIn =
        typeof window !== "undefined" && window.MTNodeAuth && typeof window.MTNodeAuth.state === "function"
          ? !!(window.MTNodeAuth.state() || {}).signedIn
          : true;
      if (!resumeId) {
        if (!signedIn) return { ok: false, error: "请先登录 MTNode 账号再使用中转视频模型" };
        const rv = typeof relayVideoPickerState === "function" ? relayVideoPickerState(cfg) : null;
        if (rv && rv.zeroBalance) return { ok: false, error: "MTNode 余额为 0，请先充值后再生成视频" };
        if (prov && prov.relay && (prov.relay.blocked || !(Number(prov.relay.totalYuan != null ? prov.relay.totalYuan : prov.relay.balanceYuan) > 0))) {
          return { ok: false, error: "MTNode 余额为 0，请先充值后再生成视频" };
        }
      } else if (!signedIn && !hasLocalRelayKey) {
        return { ok: false, error: "请先登录 MTNode 账号再续联中转视频任务" };
      }
    }
    if (!prov) return { ok: false, error: "未找到可用视频服务商（请先在分镜配置或设置中添加视频 API）" };
    const provMeta = { providerId: prov.id, providerType: prov.type || "", providerSource: prov.source || "" };
    const vidModels = typeof modelsOfKind === "function" ? modelsOfKind(cfg, prov, "video") : (Array.isArray(prov.models) ? prov.models : []);
    const model = vn.model || vidModels[0] || (Array.isArray(prov.models) && prov.models[0]) || prov.defaultModel || "";
    const pTypeLow = String(prov.type || "").toLowerCase();
    const isHappyWanProv =
      pTypeLow === "video_happywan" ||
      pTypeLow === "video_bailian_mcp" ||
      (typeof isHappywanLikeProvider === "function" && isHappywanLikeProvider(cfg, prov, model));
    const isMagi2Prov = pTypeLow === "video_magi2";
    const maxImgs = isHappyWanProv ? 50 : isMagi2Prov ? 20 : 12;
    const maxVids = isHappyWanProv ? 10 : isMagi2Prov ? 5 : 3;
    const maxAuds = isHappyWanProv ? 10 : isMagi2Prov ? 5 : 3;
    const images = resumeId
      ? []
      : (videoOpts.mediaMode === "first_last" ? [videoOpts.firstFrameUrl, videoOpts.lastFrameUrl].filter(Boolean) : refImgs.slice(0, maxImgs));

    let capturedTaskId = resumeId;
    if (resumeId) {
      notifyTaskId(resumeId, provMeta);
      prog(`断点续联 · 接着轮询 ${resumeId}`, 15, { taskId: resumeId, stage: "poll" });
    } else {
      prog(`正在提交至视频节点 ${prov.name} / ${model}…`, 18);
    }

    let offProgress = null;
    if (typeof a.onVideoProgress === "function") {
      offProgress = a.onVideoProgress((d) => {
        if (!d || String(d.nodeId || "") !== String(virtualNode.id)) return;
        if (d.taskId) {
          const tid = String(d.taskId).trim();
          if (tid && tid !== capturedTaskId) {
            capturedTaskId = tid;
          }
          if (tid) notifyTaskId(tid, provMeta);
        }
        const msg = d.message || (d.stage === "done" ? "视频下载完成" : d.stage === "download" ? "正在下载视频产物…" : d.stage === "upload" ? "上传参考素材…" : "正在生成中…");
        const pct = d.stage === "done" ? 100 : d.stage === "download" ? 90 : d.stage === "upload" ? 15 : 50;
        prog(msg, pct, d);
      });
    }

    let r = null;
    try {
      r = await a.apiCall({
        provider: prov,
        kind: "video",
        model,
        prompt: resumeId ? "" : activeCompiled.prompt,
        texts: [],
        images,
        videos: resumeId || videoOpts.mediaMode === "first_last" ? [] : refVids.slice(0, maxVids),
        audios: resumeId || (videoOpts.mediaMode === "first_last" && !vn.useAlignedAudioRef) ? [] : mergedRefAudios.slice(0, maxAuds),
        refImage: images[0] || "",
        wfId: canvasId || "default",
        nodeId: virtualNode.id,
        outName: `${shot.code}${takeHint ? `_t${String(takeHint).replace(/[^a-z0-9_-]/gi, "")}` : ""}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
        videoOpts,
        resumeTaskId: resumeId || undefined,
      });
    } catch (err) {
      const errTid = (err && err.taskId) ? String(err.taskId).trim() : capturedTaskId;
      if (errTid) notifyTaskId(errTid, provMeta);
      return { ok: false, error: (err && err.message) || String(err), taskId: errTid || "", providerId: prov.id, providerType: prov.type || "" };
    } finally {
      if (typeof offProgress === "function") {
        try { offProgress(); } catch (_) {}
      }
      if (
        prov &&
        String(prov.source || "") === "mtnode-relay" &&
        typeof MtRelay !== "undefined" &&
        typeof MtRelay.sync === "function"
      ) {
        Promise.resolve(MtRelay.sync({ force: true })).catch(() => {});
      }
    }

    const finalTaskId = String((r && r.taskId) || capturedTaskId || resumeId || "").trim();
    if (finalTaskId) notifyTaskId(finalTaskId, provMeta);
    if (!r || !r.ok) {
      return {
        ok: false,
        error: (r && r.error) || "云端视频节点生成失败",
        taskId: finalTaskId,
        providerId: prov.id,
        providerType: prov.type || "",
        submitUncertain: !!(r && r.submitUncertain),
        hint: (r && r.hint) || "",
      };
    }
    return {
      ok: true,
      kind: "video",
      path: r.path || "",
      url: r.url || "",
      durationSec: r.duration || videoOpts.duration,
      lastFramePath: r.lastFramePath || "",
      nodeId: virtualNode.id,
      alignedAudioPath,
      taskId: finalTaskId,
      resumed: !!resumeId,
      providerId: prov.id,
      providerType: prov.type || "",
      model: `${prov.name} · ${model}`,
    };
  }

  async function generateVideoFixUnified({ work, chapter, target, fixConfig, compiled, resolvedResolution, onProgress, onTaskId, resumeTaskId }) {
    const a = api();
    const prog = typeof onProgress === "function" ? onProgress : () => {};
    const notifyTaskId = typeof onTaskId === "function" ? onTaskId : () => {};
    const resumeId = String(resumeTaskId || "").trim();
    const fc = C().normalizeVideoFixConfig(fixConfig, work && work.look);
    const resTier = String(resolvedResolution || fc.resolution || "720P").toUpperCase().replace(/^AUTO$/i, "720P");
    const canvasId = (typeof S !== "undefined" && S && S.wf && S.wf.id) || "";
    const labelBase = String((target && (target.shotId || target.assetId || target.clipId || target.label)) || "fix").replace(/[^a-z0-9_-]/gi, "").slice(0, 16) || "fix";
    const virtualNode = {
      id: "dir_vfix_" + labelBase + "_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6),
      kind: "proc_video",
      providerId: fc.providerId || "",
      model: fc.model || "",
      videoMediaMode: fc.mediaMode || "reference",
      videoDuration: fc.duration != null ? Number(fc.duration) : -1,
      videoResolution: resTier,
      videoRatio: fc.ratio || "adaptive",
      videoAudio: fc.audio !== false,
      videoOutputFormat: fc.outputFormat || "mp4",
      videoWatermark: !!fc.watermark,
      videoReturnLastFrame: !!fc.returnLastFrame,
      videoTaskType: fc.taskType || "edit",
      videoShotType: fc.shotType || "",
      negativePrompt: String((compiled && compiled.negative) || fc.negativePrompt || "").trim(),
      videoEnhancePrompt: !!fc.enhancePrompt,
      videoSeed: Number.isFinite(Number(fc.seed)) ? Number(fc.seed) : -1,
      videoExtraParams: fc.extraParams || "",
      videoKlingTool: ["auto", "text_to_video", "image_to_video", "omni_ref_video", "motion_control"].includes(String(fc.klingToolMode || "auto"))
        ? String(fc.klingToolMode || "auto")
        : "auto",
      videoKeepOriginalSound: fc.klingKeepOriginalSound !== false,
      videoHdr: fc.klingHdr || "",
    };
    const videoOpts = typeof videoSpecOptsOf === "function"
      ? videoSpecOptsOf(virtualNode)
      : {
          mediaMode: virtualNode.videoMediaMode,
          duration: virtualNode.videoDuration,
          resolution: virtualNode.videoResolution,
          ratio: virtualNode.videoRatio,
          audio: virtualNode.videoAudio,
          outputFormat: virtualNode.videoOutputFormat,
          watermark: virtualNode.videoWatermark,
          returnLastFrame: virtualNode.videoReturnLastFrame,
          taskType: virtualNode.videoTaskType,
          shotType: virtualNode.videoShotType,
          negativePrompt: virtualNode.negativePrompt,
          enhancePrompt: virtualNode.videoEnhancePrompt,
          seed: virtualNode.videoSeed,
          extraParams: virtualNode.videoExtraParams,
          klingToolMode: virtualNode.videoKlingTool,
          klingKeepOriginalSound: virtualNode.videoKeepOriginalSound,
          klingHdr: virtualNode.videoHdr,
        };
    const refImgs = (compiled && Array.isArray(compiled.refImages)) ? compiled.refImages : [];
    const refVids = (compiled && Array.isArray(compiled.refVideos)) ? compiled.refVideos : [];
    const refAuds = (compiled && Array.isArray(compiled.refAudios)) ? compiled.refAudios : [];
    const firstFrame = (compiled && compiled.firstFrame) || "";
    const lastFrame = (compiled && compiled.lastFrame) || "";
    if (videoOpts.mediaMode === "first_last") {
      videoOpts.firstFrameUrl = firstFrame || refImgs[0] || "";
      videoOpts.lastFrameUrl = lastFrame || "";
    }

    const useCloudReal = !resumeId && !!(
      fc.engineType === "cloud_compute" &&
      window.MTNodeCompute &&
      typeof window.MTNodeCompute.runNodeWithCloud === "function"
    );
    if (!resumeId && (fc.engineType === "local_h3" || useCloudReal)) {
      if (!useCloudReal && !a.h3Generate) return { ok: false, error: "本地 MiniMax H3 插件未就绪" };
      const h3Mode = fc.h3Mode === "fl2va" ? "fl2va" : "r2v";
      const params = {
        nodeId: virtualNode.id,
        customWorkflowId: String(fc.customWorkflowId || ""),
        canvasWorkflowId: canvasId,
        mode: h3Mode,
        prompt: (compiled && compiled.prompt) || fc.prompt || "",
        firstImage: h3Mode === "fl2va" ? firstFrame || refImgs[0] || "" : "",
        lastImage: h3Mode === "fl2va" ? lastFrame || "" : "",
        refImages: h3Mode === "r2v" ? refImgs.slice(0, 9) : [],
        refVideos: h3Mode === "r2v" ? refVids.slice(0, 3) : [],
        refAudios: h3Mode === "r2v" ? refAuds.slice(0, 3) : [],
        duration: Number(fc.duration) > 0 ? Math.min(45, Math.max(2, Number(fc.duration))) : 5,
        fps: Number(fc.fps) || (work && work.look && work.look.fps) || 24,
        ratio: fc.ratio && fc.ratio !== "adaptive" ? fc.ratio : ((work && work.look && work.look.aspectRatio) || "16:9"),
        outputRes: resTier.toLowerCase(),
        negative: videoOpts.negativePrompt || "",
        negativePrompt: videoOpts.negativePrompt || "",
        seed: Number(fc.seed) >= 0 ? Number(fc.seed) : Math.floor(Math.random() * 1e9),
        steps: Math.max(1, Number(fc.steps) || 20),
      };
      prog(useCloudReal ? "正在连接云算力执行视频修复…" : "本地 H3 视频修复中…", 15);
      const r = useCloudReal
        ? await window.MTNodeCompute.runNodeWithCloud("minimax-h3", { id: virtualNode.id, kind: "video_gen" }, params, (ev) => {
            if (ev) prog(ev.message || ev.stage || "云算力视频修复中…", Number(ev.pct) || 45);
          })
        : await a.h3Generate(params);
      if (!r || !r.ok) return { ok: false, error: (r && (r.message || r.error)) || "H3 视频修复失败" };
      return {
        ok: true,
        kind: "video",
        path: r.path || "",
        durationSec: r.durationSec || params.duration,
        nodeId: virtualNode.id,
        model: useCloudReal ? "云算力 · MiniMax H3" : "本地 · MiniMax H3",
      };
    }

    const cfg = (typeof S !== "undefined" && S && S.config) || {};
    const provs = Array.isArray(cfg.providers) ? cfg.providers : [];
    const targetProvId = fc.providerId || (work && work.look && work.look.defaultVideoProviderId) || "";
    const supportsVid = (p) =>
      typeof providerSupportsVideo === "function"
        ? providerSupportsVideo(cfg, p)
        : String((p && p.type) || "").toLowerCase().startsWith("video_");
    const prov = targetProvId
      ? (provs.find((p) => p && p.id === targetProvId && (supportsVid(p) || (resumeId && String(p.source || "") === "mtnode-relay"))) || null)
      : (provs.find((p) => p && supportsVid(p) && provHasCred(p) && !(typeof providerDisabled === "function" && providerDisabled(p))) || null);
    if (targetProvId && !prov) {
      return { ok: false, error: `指定的视频服务商（${targetProvId}）不可用或未就绪，已阻止自动切换至其他服务商` };
    }
    if (targetProvId === "mtnode-relay" || (prov && String(prov.source || "") === "mtnode-relay")) {
      const hasLocalRelayKey = !!(prov && String(prov.apiKey || "").trim() && String(prov.apiKey || "").trim() !== "mtnode-account-token");
      const signedIn =
        typeof window !== "undefined" && window.MTNodeAuth && typeof window.MTNodeAuth.state === "function"
          ? !!(window.MTNodeAuth.state() || {}).signedIn
          : true;
      if (!resumeId) {
        if (!signedIn) return { ok: false, error: "请先登录 MTNode 账号再使用中转视频模型" };
        const rv = typeof relayVideoPickerState === "function" ? relayVideoPickerState(cfg) : null;
        if (rv && rv.zeroBalance) return { ok: false, error: "MTNode 余额为 0，请先充值后再进行视频修复" };
        if (prov && prov.relay && (prov.relay.blocked || !(Number(prov.relay.totalYuan != null ? prov.relay.totalYuan : prov.relay.balanceYuan) > 0))) {
          return { ok: false, error: "MTNode 余额为 0，请先充值后再进行视频修复" };
        }
      } else if (!signedIn && !hasLocalRelayKey) {
        return { ok: false, error: "请先登录 MTNode 账号再续联中转视频修复任务" };
      }
    }
    if (!prov) return { ok: false, error: "未找到可用视频服务商（请先选择支持视频生成的服务商或添加 API）" };
    const provMeta = { providerId: prov.id, providerType: prov.type || "", providerSource: prov.source || "" };
    const vidModels = typeof modelsOfKind === "function" ? modelsOfKind(cfg, prov, "video") : (Array.isArray(prov.models) ? prov.models : []);
    const model = fc.model || vidModels[0] || (Array.isArray(prov.models) && prov.models[0]) || prov.defaultModel || "";
    const pTypeLow = String(prov.type || "").toLowerCase();
    const isHappyWanProv =
      pTypeLow === "video_happywan" ||
      pTypeLow === "video_bailian_mcp" ||
      (typeof isHappywanLikeProvider === "function" && isHappywanLikeProvider(cfg, prov, model));
    const isMagi2Prov = pTypeLow === "video_magi2";
    const maxImgs = isHappyWanProv ? 50 : isMagi2Prov ? 20 : 12;
    const maxVids = isHappyWanProv ? 10 : isMagi2Prov ? 5 : 3;
    const maxAuds = isHappyWanProv ? 10 : isMagi2Prov ? 5 : 3;
    const images = resumeId
      ? []
      : (videoOpts.mediaMode === "first_last" ? [videoOpts.firstFrameUrl, videoOpts.lastFrameUrl].filter(Boolean) : refImgs.slice(0, maxImgs));

    let capturedTaskId = resumeId;
    if (resumeId) {
      notifyTaskId(resumeId, provMeta);
      prog(`断点续联 · 接着轮询 ${resumeId}`, 15, { taskId: resumeId, stage: "poll" });
    } else {
      prog(`正在提交视频修复任务至 ${prov.name} / ${model}（${resTier}）…`, 18);
    }

    let offProgress = null;
    if (typeof a.onVideoProgress === "function") {
      offProgress = a.onVideoProgress((d) => {
        if (!d || String(d.nodeId || "") !== String(virtualNode.id)) return;
        if (d.taskId) {
          const tid = String(d.taskId).trim();
          if (tid && tid !== capturedTaskId) capturedTaskId = tid;
          if (tid) notifyTaskId(tid, provMeta);
        }
        const msg = d.message || (d.stage === "done" ? "视频下载完成" : d.stage === "download" ? "正在下载修复视频…" : d.stage === "upload" ? "上传源视频与参考素材…" : "正在修复生成中…");
        const pct = d.stage === "done" ? 100 : d.stage === "download" ? 90 : d.stage === "upload" ? 15 : 50;
        prog(msg, pct, d);
      });
    }

    let r = null;
    try {
      r = await a.apiCall({
        provider: prov,
        kind: "video",
        model,
        prompt: resumeId ? "" : ((compiled && compiled.prompt) || fc.prompt || ""),
        texts: [],
        images,
        videos: resumeId ? [] : refVids.slice(0, maxVids),
        audios: resumeId ? [] : refAuds.slice(0, maxAuds),
        refImage: images[0] || "",
        wfId: canvasId || "default",
        nodeId: virtualNode.id,
        outName: `vfix_${labelBase}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
        videoOpts,
        resumeTaskId: resumeId || undefined,
      });
    } catch (err) {
      const errTid = (err && err.taskId) ? String(err.taskId).trim() : capturedTaskId;
      if (errTid) notifyTaskId(errTid, provMeta);
      return { ok: false, error: (err && err.message) || String(err), taskId: errTid || "", providerId: prov.id, providerType: prov.type || "" };
    } finally {
      if (typeof offProgress === "function") {
        try { offProgress(); } catch (_) {}
      }
      if (
        prov &&
        String(prov.source || "") === "mtnode-relay" &&
        typeof MtRelay !== "undefined" &&
        typeof MtRelay.sync === "function"
      ) {
        Promise.resolve(MtRelay.sync({ force: true })).catch(() => {});
      }
    }

    const finalTaskId = String((r && r.taskId) || capturedTaskId || resumeId || "").trim();
    if (finalTaskId) notifyTaskId(finalTaskId, provMeta);
    if (!r || !r.ok) {
      return {
        ok: false,
        error: (r && r.error) || "云端视频修复失败",
        taskId: finalTaskId,
        providerId: prov.id,
        providerType: prov.type || "",
        submitUncertain: !!(r && r.submitUncertain),
        hint: (r && r.hint) || "",
      };
    }
    return {
      ok: true,
      kind: "video",
      path: r.path || "",
      url: r.url || "",
      durationSec: r.duration || (Number(videoOpts.duration) > 0 ? Number(videoOpts.duration) : 0),
      lastFramePath: r.lastFramePath || "",
      nodeId: virtualNode.id,
      taskId: finalTaskId,
      resumed: !!resumeId,
      providerId: prov.id,
      providerType: prov.type || "",
      model: `${prov.name} · ${model}`,
    };
  }

  async function pushChapterToCanvas(work, chapter, title) {
    if (typeof S === "undefined" || !S || !api().wfSave) return { ok: false, error: "画布宿主未就绪" };
    const wfId = "wf_dir_" + Date.now().toString(36);
    const nodes = [];
    const wires = [];
    const groups = [];
    const makeId = (p) => p + "_" + Math.random().toString(36).slice(2, 8);
    const shots = (chapter && chapter.shots) || [];
    shots.forEach((sh, idx) => {
      const y = 80 + idx * 320;
      const compiled = C().compileShotPrompt(sh, work, chapter, sh.promptFormat);
      const vn = (sh && sh.videoNode) || {};
      const gNodes = [];
      const txtId = makeId("nt");
      const vidId = makeId("nv");
      nodes.push({ id: txtId, kind: "input_text", title: `${sh.code} 提示词`, x: 80, y, w: 280, h: 150, text: compiled.prompt });
      gNodes.push(txtId);
      const imgList = compiled.refImages.slice(0, 4);
      imgList.forEach((fp, iIdx) => {
        const imgId = makeId("ni");
        nodes.push({ id: imgId, kind: "input_image", title: `${sh.code} 参考${iIdx + 1}`, x: 80, y: y + 165 + iIdx * 95, w: 210, h: 86, imagePath: fp });
        gNodes.push(imgId);
        wires.push({ id: makeId("w"), from: imgId, fromIndex: 0, to: vidId, toIndex: iIdx + 1 });
      });
      if (vn.engineType === "local_h3") {
        nodes.push({
          id: vidId,
          kind: "video_gen",
          title: `${sh.code} H3 视频`,
          x: 440,
          y,
          w: 290,
          h: 190,
          prompt: compiled.prompt,
          videoMode: vn.h3Mode || "fl2va",
          workflowId: vn.customWorkflowId || "",
          ratio: vn.ratio || (work.look && work.look.aspectRatio) || "16:9",
          outputRes: String(vn.resolution || "720p").toLowerCase(),
          duration: Number(vn.duration || sh.durationSec) || 5,
          steps: Number(vn.steps) || 20,
        });
      } else {
        nodes.push({
          id: vidId,
          kind: "proc_video",
          title: `${sh.code} 云端视频`,
          x: 440,
          y,
          w: 290,
          h: 190,
          providerId: vn.providerId || "",
          model: vn.model || "",
          prompt: compiled.prompt,
          negativePrompt: compiled.negative,
          videoMediaMode: vn.mediaMode || "auto",
          videoDuration: Number(vn.duration || sh.durationSec) || 5,
          videoResolution: String(vn.resolution || "720P").toUpperCase(),
          videoRatio: vn.ratio || (work.look && work.look.aspectRatio) || "16:9",
          videoAudio: true,
          videoReturnLastFrame: vn.returnLastFrame !== false,
          videoTaskType: vn.taskType || "auto",
          videoShotType: vn.shotType || "",
          videoKlingTool: ["auto", "text_to_video", "image_to_video", "omni_ref_video", "motion_control"].includes(String(vn.klingToolMode || "auto"))
            ? vn.klingToolMode || "auto"
            : "auto",
          videoKeepOriginalSound: !!vn.klingKeepOriginalSound,
          videoHdr: vn.klingHdr || "",
          videoExtraParams: vn.extraParams || "",
        });
      }
      gNodes.push(vidId);
      wires.push({ id: makeId("w"), from: txtId, fromIndex: 0, to: vidId, toIndex: 0 });
      groups.push({ id: makeId("g"), title: `${sh.code} · ${sh.title || C().shotSizeInfo(sh.shotSize).label}`, nodes: gNodes });
    });
    const wfData = { id: wfId, name: title || `导演台_${work.name}_${chapter.title}`, nodes, wires, marks: [], groups };
    const r = await api().wfSave(wfId, wfData);
    if (!r || r.ok === false) return { ok: false, error: (r && r.error) || "保存画布失败" };
    if (Array.isArray(S.workflows) && !S.workflows.some((w) => w && w.id === wfId)) {
      S.workflows.push({ id: wfId, name: wfData.name });
    }
    return { ok: true, wfId, name: wfData.name, nodeCount: nodes.length };
  }

  /* ── 导演台后台任务登记表（挂载至左下角运行队列 window.MTNodeDirectorRuns）── */
  const DIR_RUNS = typeof window !== "undefined"
    ? (window.MTNodeDirectorRuns = window.MTNodeDirectorRuns || { rows: new Map() })
    : { rows: new Map() };
  let _lastRunQueuePokeAt = 0;
  let _runQueuePokeTimer = null;

  function pokeRunQueue(immediate) {
    if (typeof window === "undefined" || typeof window.updateRunQueuePanel !== "function") return;
    if (immediate) {
      if (_runQueuePokeTimer) {
        clearTimeout(_runQueuePokeTimer);
        _runQueuePokeTimer = null;
      }
      _lastRunQueuePokeAt = Date.now();
      try { window.updateRunQueuePanel(); } catch (_) {}
      return;
    }
    const now = Date.now();
    const wait = 250 - (now - _lastRunQueuePokeAt);
    if (wait <= 0) {
      _lastRunQueuePokeAt = now;
      try { window.updateRunQueuePanel(); } catch (_) {}
      return;
    }
    if (_runQueuePokeTimer) return;
    _runQueuePokeTimer = setTimeout(() => {
      _runQueuePokeTimer = null;
      _lastRunQueuePokeAt = Date.now();
      try { window.updateRunQueuePanel(); } catch (_) {}
    }, wait);
  }

  function beginDirectorRun(opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    if (o.expandQueue !== false) {
      try {
        if (typeof S !== "undefined" && S && S._rqCollapsed) S._rqCollapsed = false;
      } catch (_) {}
    }
    const key = String(o.key || ("dr" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)));
    const row = {
      key,
      title: String(o.title || "视频后处理"),
      kindLabel: String(o.kindLabel || "视频超分"),
      sub: String(o.sub || "导演台"),
      stateText: String(o.stateText || "准备中…"),
      pct: Number.isFinite(Number(o.pct)) ? Number(o.pct) : 0,
      modelName: String(o.modelName || ""),
      useCloud: !!o.useCloud,
      startedAt: Date.now(),
      _aborted: false,
      activeNodeId: String(o.activeNodeId || ""),
      activeVirtualNode: o.activeVirtualNode || null,
      stop: typeof o.stop === "function" ? o.stop : null,
      onJump: typeof o.onJump === "function" ? o.onJump : null,
    };
    DIR_RUNS.rows.set(key, row);
    pokeRunQueue(true);
    return key;
  }

  function updateDirectorRun(key, patch) {
    const row = DIR_RUNS.rows.get(String(key || ""));
    if (!row || !patch || typeof patch !== "object") return false;
    if (patch.title !== undefined) row.title = String(patch.title);
    if (patch.kindLabel !== undefined) row.kindLabel = String(patch.kindLabel);
    if (patch.sub !== undefined) row.sub = String(patch.sub);
    if (patch.stateText !== undefined) row.stateText = String(patch.stateText);
    if (patch.pct !== undefined && Number.isFinite(Number(patch.pct))) row.pct = Number(patch.pct);
    if (patch.activeNodeId !== undefined) row.activeNodeId = String(patch.activeNodeId || "");
    if (patch.activeVirtualNode !== undefined) row.activeVirtualNode = patch.activeVirtualNode || null;
    if (patch.stop !== undefined) row.stop = typeof patch.stop === "function" ? patch.stop : null;
    pokeRunQueue(false);
    return true;
  }

  function endDirectorRun(key, opts) {
    const k = String(key || "");
    const row = DIR_RUNS.rows.get(k);
    if (!row) return false;
    if (opts && opts.aborted) row._aborted = true;
    DIR_RUNS.rows.delete(k);
    pokeRunQueue(true);
    return true;
  }

  function cancelActivePostNode(nodeId, virtualNode, useCloud) {
    if (virtualNode && typeof virtualNode === "object") virtualNode._aborted = true;
    if (useCloud && typeof window !== "undefined" && window.MTNodeCompute && typeof window.MTNodeCompute.cancelCloudNodeJob === "function") {
      try { window.MTNodeCompute.cancelCloudNodeJob(virtualNode || nodeId); } catch (_) {}
      return;
    }
    const a = api();
    if (nodeId && a && typeof a.h3CancelGenerate === "function") {
      try { a.h3CancelGenerate(String(nodeId)); } catch (_) {}
    }
  }

  /* ── 统一配音 / Breeze TTS 2 后台运行状态、进度桥接与即时中断 ─────────────── */
  let _breezeProgressBridgeWired = false;

  function resolveVoiceEngineLabel(preferEngine, useCloud) {
    const raw = String(preferEngine || "").trim().toLowerCase();
    if (!raw || raw === "auto" || raw === "breeze") {
      return useCloud ? "Breeze TTS 2（云算力）" : "Breeze TTS 2";
    }
    if (raw === "deepseek_tts") return "DeepSeek 语音";
    if (raw === "mosstts") return "MOSS-TTS";
    if (raw.startsWith("tts:")) return useCloud ? "云端 TTS（云算力）" : "云端 TTS";
    return String(preferEngine || "Breeze TTS 2");
  }

  function cancelActiveVoiceNode(nodeId, useCloud) {
    const nid = String(nodeId || "").trim();
    if (useCloud && typeof window !== "undefined" && window.MTNodeCompute && typeof window.MTNodeCompute.cancelCloudNodeJob === "function") {
      try { window.MTNodeCompute.cancelCloudNodeJob(nid || "director_voice"); } catch (_) {}
    }
    const a = api();
    if (a && typeof a.breezeCancelGenerate === "function") {
      try { a.breezeCancelGenerate(nid || "director_voice"); } catch (_) {}
    }
  }

  function emitVoiceGenEvent(phase, job, extra) {
    if (typeof window === "undefined") return;
    const jobs = window.__drVoiceGenJobs;
    try {
      window.dispatchEvent(new CustomEvent("mtnode:director-voice-gen", {
        detail: Object.assign({
          phase,
          jobId: job ? job.jobId : "",
          workId: job ? job.workId : "",
          assetId: job ? job.assetId : "",
          assetName: job ? job.assetName : "",
          engineLabel: job ? job.engineLabel : "Breeze TTS 2",
          stageMsg: job ? job.stageMsg : "",
          current: job ? job.current : 0,
          total: job ? job.total : 0,
          aborted: !!(job && job.aborted),
          count: jobs && typeof jobs.size === "number" ? jobs.size : 0,
        }, extra || {}),
      }));
    } catch (_) {}
  }

  function ensureBreezeProgressBridge() {
    if (_breezeProgressBridgeWired) return;
    const a = api();
    if (!a || typeof a.onBreezeProgress !== "function") return;
    _breezeProgressBridgeWired = true;
    try {
      a.onBreezeProgress((ev) => {
        if (!ev || ev.phase === "install" || !ev.message) return;
        const jobs = typeof window !== "undefined" ? window.__drVoiceGenJobs : null;
        if (!jobs || typeof jobs.values !== "function" || !jobs.size) return;
        const evNodeId = ev.nodeId ? String(ev.nodeId) : "";
        const msg = String(ev.message || "").trim();
        if (!msg) return;
        const pctNum = Number(ev.pct);
        for (const job of jobs.values()) {
          if (!job || job.aborted || job.useCloud) continue;
          if (evNodeId && job.activeNodeId && evNodeId !== job.activeNodeId) continue;
          job.stageMsg = msg;
          if (job.runKey) {
            const patch = { stateText: msg };
            if (Number.isFinite(pctNum) && pctNum >= 0 && pctNum <= 100) patch.pct = pctNum;
            updateDirectorRun(job.runKey, patch);
          }
          emitVoiceGenEvent("progress", job);
        }
      });
    } catch (_) {}
  }

  function abortVoiceRun(jobId) {
    const jobs = typeof window !== "undefined" ? window.__drVoiceGenJobs : null;
    if (!jobs || typeof jobs.get !== "function") return false;
    const job = jobs.get(String(jobId || ""));
    if (!job) return false;
    if (job.aborted) {
      cancelActiveVoiceNode(job.activeNodeId, job.useCloud);
      return true;
    }
    job.aborted = true;
    const engName = job.engineLabel || "Breeze TTS 2";
    job.stageMsg = `正在中断 ${engName}…`;
    if (job.runKey) updateDirectorRun(job.runKey, { stateText: job.stageMsg });
    cancelActiveVoiceNode(job.activeNodeId, job.useCloud);
    if (typeof job.onAbort === "function") {
      try { job.onAbort(); } catch (_) {}
    }
    emitVoiceGenEvent("aborting", job);
    try {
      if (typeof window.toast === "function") {
        window.toast(`已请求中断 ${engName}${job.assetName ? `（${job.assetName}）` : ""}`, "warn");
      }
    } catch (_) {}
    return true;
  }

  function abortVoiceRunsForWork(workId, assetId) {
    const jobs = typeof window !== "undefined" ? window.__drVoiceGenJobs : null;
    if (!jobs || typeof jobs.values !== "function") return 0;
    const wid = String(workId || "");
    const aid = String(assetId || "");
    let cnt = 0;
    for (const job of Array.from(jobs.values())) {
      if (!job) continue;
      if (wid && job.workId && job.workId !== wid) continue;
      if (aid && job.assetId !== aid) continue;
      if (abortVoiceRun(job.jobId)) cnt++;
    }
    return cnt;
  }

  function beginVoiceRun(opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const jobId = String(o.key || ("vgen_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6)));
    const jobs = typeof window !== "undefined"
      ? (window.__drVoiceGenJobs || (window.__drVoiceGenJobs = new Map()))
      : new Map();
    const engineLabel = String(o.engineLabel || resolveVoiceEngineLabel(o.preferEngine, !!o.useCloud));
    const assetName = String(o.assetName || "").trim();
    const workId = String(o.workId || "").trim();
    const job = {
      jobId,
      workId,
      assetId: String(o.assetId || "").trim(),
      assetName,
      engineLabel,
      stageMsg: String(o.stageMsg || `正在运行 ${engineLabel}…`),
      current: Number(o.current) || 0,
      total: Number(o.total) || 1,
      useCloud: !!o.useCloud,
      activeNodeId: String(o.nodeId || "").trim(),
      aborted: false,
      runKey: "",
      startedAt: Date.now(),
      onAbort: typeof o.onAbort === "function" ? o.onAbort : null,
      cancel: () => abortVoiceRun(jobId),
    };
    jobs.set(jobId, job);
    ensureBreezeProgressBridge();
    job.runKey = beginDirectorRun({
      key: jobId,
      title: String(o.title || `${engineLabel}${assetName ? ` · ${assetName}` : ""}`),
      kindLabel: String(o.kindLabel || engineLabel),
      sub: String(o.sub || "导演台 · 配音"),
      modelName: engineLabel,
      useCloud: !!o.useCloud,
      stateText: job.stageMsg,
      pct: Number.isFinite(Number(o.pct)) ? Number(o.pct) : 5,
      expandQueue: true,
      activeNodeId: job.activeNodeId,
      stop: () => abortVoiceRun(jobId),
      onJump: typeof o.onJump === "function" ? o.onJump : () => {
        try {
          if (window.MTDirector && typeof window.MTDirector.refreshUi === "function") {
            void window.MTDirector.refreshUi({
              workId,
              data: {
                switchView: true,
                tab: o.jumpTab || "global",
                globalMode: o.jumpGlobalMode || "characters",
                selectedGlobalAssetId: job.assetId || undefined,
              },
            });
          }
        } catch (_) {}
      },
    });
    emitVoiceGenEvent("start", job);
    if (!o.silentToast) {
      const notifyFn = typeof o.notify === "function"
        ? o.notify
        : (typeof window !== "undefined" && typeof window.toast === "function" ? window.toast : null);
      if (notifyFn) {
        try {
          notifyFn(`正在运行 ${engineLabel}${assetName ? `（${assetName}）` : ""}：${job.stageMsg}（可在左下角运行队列中断）`, "ok");
        } catch (_) {}
      }
    }
    return {
      jobId,
      job,
      isAborted: () => !!job.aborted,
      setNodeId: (nid) => {
        job.activeNodeId = String(nid || "").trim();
        if (job.runKey) updateDirectorRun(job.runKey, { activeNodeId: job.activeNodeId });
      },
      update: (patch, phase) => {
        if (!patch || typeof patch !== "object") return;
        if (patch.assetId !== undefined) job.assetId = String(patch.assetId || "");
        if (patch.assetName !== undefined) job.assetName = String(patch.assetName || "");
        if (patch.engineLabel !== undefined) job.engineLabel = String(patch.engineLabel || engineLabel);
        if (patch.stageMsg !== undefined) job.stageMsg = String(patch.stageMsg || "");
        if (patch.current !== undefined) job.current = Number(patch.current) || 0;
        if (patch.total !== undefined) job.total = Number(patch.total) || 0;
        if (job.runKey) {
          const rPatch = {};
          if (patch.title !== undefined) rPatch.title = String(patch.title);
          if (patch.stageMsg !== undefined) rPatch.stateText = String(patch.stageMsg);
          if (patch.pct !== undefined && Number.isFinite(Number(patch.pct))) rPatch.pct = Number(patch.pct);
          if (patch.kindLabel !== undefined) rPatch.kindLabel = String(patch.kindLabel);
          updateDirectorRun(job.runKey, rPatch);
        }
        emitVoiceGenEvent(phase || "progress", job);
      },
      abort: () => abortVoiceRun(jobId),
      end: (endOpts) => {
        jobs.delete(jobId);
        if (job.runKey) endDirectorRun(job.runKey, endOpts || { aborted: job.aborted });
        emitVoiceGenEvent("end", job, endOpts || { aborted: job.aborted });
      },
    };
  }

  async function runSingleVideoPost({ kind, sourcePath, options, onProgress, signal, onActiveChange }) {
    const o = options && typeof options === "object" ? options : {};
    const a = api();
    const isInterp = kind === "interp";
    const postModelId = isInterp ? "video-interp-local" : "video-upscale-local";
    const virtualNode = {
      id: "dir_post_" + (isInterp ? "interp" : "upscale") + "_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 5),
      kind: isInterp ? "video_interp" : "video_upscale",
      computeTarget: o.useCloud ? "cloud" : "local",
      _aborted: false,
    };
    const hasCloud = !!(window.MTNodeCompute && typeof window.MTNodeCompute.runNodeWithCloud === "function");
    const useCloud = o.useCloud !== undefined
      ? !!(o.useCloud && hasCloud)
      : !!(hasCloud && typeof window.MTNodeCompute.resolveTargetFor === "function" && window.MTNodeCompute.resolveTargetFor(virtualNode, postModelId));
    if (!useCloud && !a.h3PostProcess) {
      return { ok: false, error: "本地 H3 视频后处理插件未就绪（可勾选「后处理走云算力」调用共享算力）" };
    }
    if (signal && signal.aborted) {
      return { ok: false, cancelled: true, error: "已取消" };
    }
    let meta = { width: 0, height: 0, fps: 24, duration: 0 };
    if (typeof probeVideoSourceMeta === "function") {
      try { meta = Object.assign(meta, await probeVideoSourceMeta(sourcePath)); } catch (_) {}
    }
    const upscaleModel = String(
      o.upscaleModel || (typeof videoUpscaleModelValue === "function" ? videoUpscaleModelValue("") : "RealESRGAN_x2plus.pth"),
    );
    const shortModelName = isInterp
      ? `RIFE ${Math.max(2, Math.min(4, Number(o.multiplier) || 2))}x`
      : upscaleModel.replace(/\.pth$/i, "");
    const fileBase = String(sourcePath || "").split(/[\\/]/).pop() || "";
    const params = {
      nodeId: virtualNode.id,
      kind: isInterp ? "interp" : "upscale",
      canvasWorkflowId: (typeof S !== "undefined" && S && S.wf && S.wf.id) || "",
      sourcePath: String(sourcePath || ""),
      fps: Number(meta.fps) || Number(o.fps) || 24,
      bitDepth: 8,
      videoFormat: "auto",
      videoCodec: "auto",
      sourceWidth: Number(meta.width) || 0,
      sourceHeight: Number(meta.height) || 0,
      durationSec: Number(meta.duration) || Number(o.durationSec) || 0,
      upscale: {
        model: upscaleModel,
        scale: Number(o.scale) === 4 ? 4 : 2,
        targetLongSide: Number(o.targetLongSide) || 1920,
        perBatch: 1,
        tile: 0,
        engine: "stream",
        precision: "",
        lowVram: !!o.lowVram,
      },
      interp: {
        multiplier: Math.max(2, Math.min(4, Number(o.multiplier) || 2)),
        clearCacheEvery: 2,
        batchSize: 1,
        scaleFactor: 1.0,
        engine: "stream",
        precision: "",
        lowVram: o.lowVram !== false,
      },
    };

    let cancelled = false;
    const cancelThis = () => {
      if (cancelled) return;
      cancelled = true;
      cancelActivePostNode(virtualNode.id, virtualNode, useCloud);
    };
    let signalOff = null;
    if (signal) {
      if (typeof signal.onAbort === "function") {
        signalOff = signal.onAbort(cancelThis);
      } else if (typeof signal.addEventListener === "function") {
        signal.addEventListener("abort", cancelThis, { once: true });
        signalOff = () => {
          try { signal.removeEventListener("abort", cancelThis); } catch (_) {}
        };
      }
    }

    const shouldRegister = o.registerRunQueue !== false;
    let runKey = "";
    const emitProg = (msg, pct) => {
      const m = String(msg || (isInterp ? "补帧中…" : "超分中…"));
      const pVal = Number.isFinite(Number(pct)) ? Math.max(0, Math.min(100, Math.round(Number(pct)))) : null;
      if (runKey) {
        updateDirectorRun(runKey, {
          stateText: `${shortModelName} · ${m}${pVal !== null ? ` (${pVal}%)` : ""}`,
          pct: pVal !== null ? pVal : undefined,
        });
      }
      if (typeof onProgress === "function") {
        try { onProgress(m, pVal !== null ? pVal : 50); } catch (_) {}
      }
    };

    if (shouldRegister) {
      runKey = beginDirectorRun({
        title: String(o.runTitle || ((isInterp ? "视频补帧" : "视频超分") + (fileBase ? ` · ${fileBase}` : ""))),
        kindLabel: (useCloud ? "☁ " : "") + (isInterp ? "视频补帧" : "视频超分"),
        sub: String(o.runSub || "导演台"),
        stateText: `${shortModelName} · ${useCloud ? "正在提交云端…" : "正在启动后端…"}`,
        pct: 5,
        modelName: shortModelName,
        useCloud,
        activeNodeId: virtualNode.id,
        activeVirtualNode: virtualNode,
        stop: cancelThis,
      });
    }

    if (typeof onActiveChange === "function") {
      try {
        onActiveChange({ nodeId: virtualNode.id, virtualNode, useCloud, modelName: shortModelName, cancel: cancelThis });
      } catch (_) {}
    }

    let unsubH3 = null;
    if (!useCloud && typeof a.onH3Progress === "function") {
      try {
        unsubH3 = a.onH3Progress((data) => {
          if (!data || data.phase !== "post" || data.nodeId !== virtualNode.id) return;
          if (data.cancelled) {
            cancelled = true;
            emitProg("已取消", 0);
            return;
          }
          emitProg(data.message || (isInterp ? "补帧中…" : "超分中…"), data.pct);
        });
      } catch (_) {}
    }

    try {
      emitProg(useCloud ? `正在提交云端${isInterp ? "补帧" : "超分"}…` : `正在本地${isInterp ? "补帧" : "超分"}…`, 5);
      const r = useCloud
        ? await window.MTNodeCompute.runNodeWithCloud(postModelId, virtualNode, params, (ev) => {
            if (ev) emitProg(ev.message || ev.stage || (isInterp ? "云端补帧中…" : "云端超分中…"), Number(ev.pct) || 50);
          })
        : await a.h3PostProcess(params);
      if (cancelled || virtualNode._aborted || (r && (r.cancelled || r.error === "cancelled" || r.error === "stopped"))) {
        cancelled = true;
        return { ok: false, cancelled: true, error: "已取消" };
      }
      if (!r || !r.ok) {
        return { ok: false, error: (r && (r.message || r.error)) || `${isInterp ? "补帧" : "超分"}失败` };
      }
      const outPath = String(r.path || (Array.isArray(r.paths) && r.paths[0]) || "");
      if (!outPath) return { ok: false, error: "后处理完成但未返回输出文件路径" };
      return { ok: true, path: outPath, useCloud, kind: params.kind, params, sourceMeta: meta, modelName: shortModelName };
    } finally {
      if (typeof unsubH3 === "function") {
        try { unsubH3(); } catch (_) {}
      }
      if (typeof signalOff === "function") {
        try { signalOff(); } catch (_) {}
      }
      if (typeof onActiveChange === "function") {
        try { onActiveChange(null); } catch (_) {}
      }
      if (runKey) {
        endDirectorRun(runKey, { aborted: cancelled });
      }
    }
  }

  async function runTakePostProcess({ project, shot, take, opKind, options, onProgress }) {
    const src = String((take && take.path) || "").trim();
    if (!src) return { ok: false, error: "源 Take 缺少视频文件路径" };
    const shotLabel = (shot && (shot.code || shot.title)) || "";
    const o = Object.assign(
      {
        scale: (shot && shot.postProcess && shot.postProcess.upscaleScale) || 2,
        targetLongSide: (shot && shot.postProcess && shot.postProcess.upscaleTargetLongSide) || 1920,
        upscaleModel: (shot && shot.postProcess && shot.postProcess.upscaleModel) || "",
        multiplier: (shot && shot.postProcess && shot.postProcess.interpMultiplier) || 2,
        useCloud: !!(shot && shot.postProcess && shot.postProcess.useCloudCompute),
        fps: (project && project.look && project.look.fps) || 24,
        durationSec: (take && take.durationSec) || (shot && shot.durationSec) || 0,
        runSub: "导演台 · 候选 Takes",
      },
      options || {},
    );
    const mode = String(opKind || "upscale_and_interp");
    if (mode === "upscale_and_interp") {
      const r1 = await runSingleVideoPost({
        kind: "upscale",
        sourcePath: src,
        options: Object.assign({}, o, { runTitle: `视频超分${shotLabel ? ` · ${shotLabel}` : ""} (1/2)` }),
        onProgress,
      });
      if (!r1.ok) return r1;
      const r2 = await runSingleVideoPost({
        kind: "interp",
        sourcePath: r1.path,
        options: Object.assign({}, o, { runTitle: `视频补帧${shotLabel ? ` · ${shotLabel}` : ""} (2/2)` }),
        onProgress,
      });
      if (!r2.ok) return r2;
      return {
        ok: true,
        path: r2.path,
        intermediatePath: r1.path,
        stage: "upscaled_interp",
        baseTag: (Number(o.scale) === 4 ? "4x" : "2x") + "_interp",
        useCloud: r1.useCloud || r2.useCloud,
        meta: { opKind: mode, scale: Number(o.scale) === 4 ? 4 : 2, targetLongSide: o.targetLongSide, multiplier: o.multiplier, intermediatePath: r1.path },
      };
    }
    if (mode === "interp") {
      const r = await runSingleVideoPost({
        kind: "interp",
        sourcePath: src,
        options: Object.assign({}, o, { runTitle: `视频补帧${shotLabel ? ` · ${shotLabel}` : ""}` }),
        onProgress,
      });
      if (!r.ok) return r;
      return {
        ok: true,
        path: r.path,
        stage: "interpolated",
        baseTag: "interp",
        useCloud: r.useCloud,
        meta: { opKind: mode, multiplier: o.multiplier },
      };
    }
    const r = await runSingleVideoPost({
      kind: "upscale",
      sourcePath: src,
      options: Object.assign({}, o, { runTitle: `视频超分${shotLabel ? ` · ${shotLabel}` : ""}` }),
      onProgress,
    });
    if (!r.ok) return r;
    return {
      ok: true,
      path: r.path,
      stage: "upscaled",
      baseTag: Number(o.scale) === 4 ? "4x" : "2x",
      useCloud: r.useCloud,
      meta: { opKind: "upscale", scale: Number(o.scale) === 4 ? 4 : 2, targetLongSide: o.targetLongSide },
    };
  }

  /* ── Suno 官方 MCP 扩展操作（额度 / 曲库 / 采纳下载 / 续写）────────────── */
  async function sunoGetQuota(force) {
    const a = api();
    const [status, quota] = await Promise.all([
      safeCall(() => a.sunoMcpStatus && a.sunoMcpStatus()),
      safeCall(() => a.sunoMcpQuota && a.sunoMcpQuota({ force: !!force })),
    ]);
    return {
      ok: true,
      status: status || { ok: false, loggedIn: false },
      quota: quota || null,
    };
  }

  async function sunoListLibrary({ query, mode, limit, cursor } = {}) {
    const a = api();
    if (!a.sunoMcpLibrary) return { ok: false, error: "Suno 曲库接口不可用", tracks: [] };
    const q = String(query || "");
    const payload = {
      query: q,
      mode: String(mode || (q ? "search" : "incremental")),
    };
    const lim = Number(limit);
    if (Number.isFinite(lim) && lim > 0) payload.limit = lim;
    if (cursor) payload.cursor = String(cursor);
    return await a.sunoMcpLibrary(payload);
  }

  async function sunoAdoptCandidate({ projectId, track, format, confirm } = {}) {
    const a = api();
    if (!a.sunoMcpDownload || !track) return { ok: false, error: "Suno 下载接口不可用或缺少曲目信息" };
    const wfId = (typeof S !== "undefined" && S && S.wf && S.wf.id) || String(projectId || "director");
    const nodeId = "dir_bgm_dl_" + Date.now().toString(36);
    const fmt = format === "wav" ? "wav" : "mp3";
    return await a.sunoMcpDownload({
      wfId,
      nodeId,
      trackId: track.id || "",
      audioUrl: track.audioUrl || track.streamUrl || "",
      title: track.title || "suno-track",
      format: fmt,
      confirm: confirm === undefined ? true : !!confirm,
    });
  }

  async function sunoExtendTrack({ projectId, track, continueAt, prompt, style, title, instrumental, model, previewFirst, format } = {}) {
    const a = api();
    if (!a.sunoMcpExtend || !track || !track.id) return { ok: false, error: "Suno 续写接口不可用或缺少源曲目" };
    const wfId = (typeof S !== "undefined" && S && S.wf && S.wf.id) || String(projectId || "director");
    const nodeId = "dir_bgm_ext_" + Date.now().toString(36);
    return await a.sunoMcpExtend({
      wfId,
      nodeId,
      continueClipId: track.id,
      continueAt: Math.max(0, Number(continueAt) || 0),
      prompt: String(prompt || "").trim(),
      style: String(style || track.tags || "").trim(),
      title: String(title || track.title || "").trim(),
      mode: "custom",
      instrumental: !!instrumental,
      model: String(model || "").trim(),
      previewFirst: previewFirst !== false,
      format: format === "wav" ? "wav" : "mp3",
    });
  }

  window.MTDirectorEngine = {
    probeAllBackends,
    resolveEngineById,
    findDefaultTextProvider,
    listVideoProvidersAndModels,
    listImageProvidersAndModels,
    listAllImageEngines,
    imageEngineSupportsI2I,
    listImageRefineEngines,
    listAudioProviders,
    listVoiceOptions,
    cloneVoiceViaCli,
    designVoiceViaCli,
    sunoGetQuota,
    sunoListLibrary,
    sunoAdoptCandidate,
    sunoExtendTrack,
    listH3Workflows,
    buildShotVideoRequest,
    prepareAlignedAudioRef,
    isResumeSupportedProviderType,
    isResumeSupportedProvider,
    listCloudVideoTasks,
    generateShotVideoUnified,
    generateVideoFixUnified,
    directorBreakdownScriptWithAi,
    polishShotPromptWithAi,
    generateTargetPromptWithAi,
    directorRunVlmQa,
    probeMediaFile,
    generateImage,
    generateVideo,
    generateDialogueAudio,
    optimizeVoiceDesignPrompt,
    generateVoiceDesignLines,
    generateVoiceDesignCandidate,
    deriveVoiceEmotionRef,
    synthesizeVoiceAudioFromVariant,
    generateBgmAudio,
    generateAssetAudio,
    runUpscale,
    runSingleVideoPost,
    runTakePostProcess,
    beginDirectorRun,
    updateDirectorRun,
    endDirectorRun,
    cancelActivePostNode,
    resolveVoiceEngineLabel,
    cancelActiveVoiceNode,
    beginVoiceRun,
    abortVoiceRun,
    abortVoiceRunsForWork,
    runLipsync,
    syncAssetToMtLibrary,
    importFromMtLibrary,
    syncToManifest,
    scanCurrentCanvasMedia,
    pushShotsToCanvas,
    pushChapterToCanvas,
    readMcpLiveState,
    subscribeProgress,
    startNativeFileDrag,
    bindNativeFileDrag,
    onNativeFileDragEnd,
    isInternalFileDragActive,
    MEDIA_EXT_GROUPS,
    classifyMediaFilePath,
    formatAllowedKindsHint,
    extractDroppedFilePaths,
    partitionDroppedFiles,
    hasExternalFileDrag,
    bindExternalFileDropZone,
  };
})();
