"use strict";
/* ============================================================================
 * renderer/app-director-audio.js — 导演台统一音频处理台（配音制作台 / 音乐制作台）
 * ----------------------------------------------------------------------------
 * 挂载于「章节与片段 → 音频处理台」子页签：
 *   1. 🎙 配音制作台（Voice Studio）：
 *      - 统一聚合 Breeze TTS 2 / MOSS-TTS-Nano / DeepSeek 语音 / 云端 TTS / 全模态共享通道。
 *      - 右键菜单支持重命名、复制、删除配音资产；含「📋 MCP 生成」瞬时浮窗自动复制。
 *      - 内联持久化「百炼声音复刻 / 音色设计」与 Breeze 参考音频工坊。
 *   2. 🎼 音乐制作台（Music Studio · 100% 对齐画布 Suno / ACE-Flash / ACE-Step / YuE2 节点）：
 *      - Suno：状态与额度条、曲库浏览器、模型选择、快捷风格标签、纯器乐开关、
 *        创意度 Weirdness / 风格权重 Style Influence 滑杆、先试听再采纳、
 *        候选列表（封面/试听/网页/采纳 MP3/WAV/续写 Extend）。
 *      - ACE-Flash：低显存、时长(0=auto)、步数、种子、ABC 乐谱。
 *      - ACE-Step 1.5：6 任务模式、think(5Hz LM)、源音频、repaint 起止秒、步数、CFG、种子。
 *      - YuE2：思维链 cot、CFG、ODE 步数、temperature、topP、topK、repetitionPenalty、offload、ABC、云算力。
 *      - 右键菜单支持重命名、复制、删除配乐资产与多 Take 版本。
 * 所有界面手动点击调用 MTDirectorMcp.execute 时统一传入 { fromUi: true }。
 * ========================================================================== */
(function () {
  const C = () => window.MTDirectorCore;
  const E = () => window.MTDirectorEngine;
  const ST = () => window.MTDirectorStudio;
  const api = () => window.api || {};

  const SUNO_QUICK_STYLES = [
    "Pop",
    "Lo-Fi",
    "国风 / Chinese Folk",
    "Cinematic",
    "Rock",
    "Jazz",
    "Synthwave",
    "Acoustic",
    "R&B",
    "EDM",
  ];

  const SUNO_DEFAULT_MODELS = ["chirp-crow", "chirp-bluejay", "chirp-auk", "chirp-v4", "chirp-v3-5"];

  const localState = {
    selectedVoiceAssetId: "",
    selectedMusicAssetId: "",
    voiceCache: new Map(),
    busyKey: "",
    workshopMode: "", // "" | "clone" | "design"
    workshopClone: { audioPath: "", prefix: "dirvoice", language: "zh", model: "cosyvoice-v3.5-flash" },
    workshopDesign: { prompt: "", previewText: "你好，我是这部作品的主角，很高兴认识你。", prefix: "dirdesign", language: "zh", model: "qwen-audio-3.1-tts-next" },
    previewAudioMap: new Map(),
    sunoQuotaState: null, // { status, quota, loading, fetchedAt }
    sunoQuotaAutoProbed: false,
    sunoCandidates: [],
    sunoPreviewUrlMap: new Map(), // trackId -> url
    sunoPlayingTrackId: "",
    sunoLibPreview: { audio: null, btn: null, slot: null, trackId: "" },
    musicTextareaHeights: { style: 0, lyrics: 0, neg: 0 },
    musicDraft: {
      title: "",
      provider: "auto",
      sunoModel: "",
      durationSec: 30,
      instrumental: true,
      vocalGender: "",
      bpm: 0,
      format: "mp3",
      weirdness: 50,
      styleWeight: 50,
      previewFirst: true,
      taskType: "text2music",
      sourceAudioPath: "",
      think: false,
      repaintStart: 0,
      repaintEnd: 0,
      abc: "",
      steps: 0,
      cfgScale: 0,
      seed: -1,
      lowVram: "off",
      cot: "full",
      odeSteps: 0,
      temperature: 0,
      topP: 0,
      topK: 0,
      repetitionPenalty: 0,
      offload: true,
      styleTags: "",
      lyrics: "",
      negativeTags: "",
      useCloud: false,
    },
    musicTakes: [],
    lastMusicAssetId: "",
  };

  function el(tag, cls, txt) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (txt != null) n.textContent = txt;
    return n;
  }

  function mediaUrlOf(p) {
    if (!p) return "";
    try { if (api().toFileUrl) return api().toFileUrl(p); } catch (_) {}
    return "file:///" + String(p).replace(/\\/g, "/");
  }

  function createAudioEl(pathVal) {
    const aud = document.createElement("audio");
    aud.controls = true;
    aud.preload = "metadata";
    aud.className = "dr-audio-player";
    aud.src = /^https?:\/\//i.test(String(pathVal || "")) ? String(pathVal) : mediaUrlOf(pathVal);
    return aud;
  }

  function showMcpPop(title, text, anchorEl, notify) {
    if (ST() && typeof ST().showMcpPromptPopover === "function") {
      ST().showMcpPromptPopover({ title, text, anchorEl, notify });
      return;
    }
    try {
      if (typeof appClipboardWrite === "function") appClipboardWrite(text);
    } catch (_) {}
    notify && notify(`已复制：${title}`, "ok");
  }

  function getSunoModelOptions() {
    const cfg = (typeof S !== "undefined" && S && S.config) || {};
    const provs = Array.isArray(cfg.providers) ? cfg.providers : [];
    const sunoProv = provs.find((p) => p && String(p.type || "").toLowerCase() === "music_suno_mcp");
    if (sunoProv && Array.isArray(sunoProv.models) && sunoProv.models.length) {
      return sunoProv.models.slice();
    }
    return SUNO_DEFAULT_MODELS.slice();
  }

  function ownerPoolOf(work, chapter, scope) {
    if (scope === "chapter" && chapter) {
      if (!Array.isArray(chapter.assets)) chapter.assets = [];
      return chapter.assets;
    }
    if (!work.global) work.global = { docs: [], assets: [] };
    if (!Array.isArray(work.global.assets)) work.global.assets = [];
    return work.global.assets;
  }

  function collectVoiceAssets(work, chapter) {
    const out = [];
    const seen = new Set();
    const push = (a, scope) => {
      if (!a || !a.id || seen.has(a.id)) return;
      const isChar = a.kind === "character";
      const isVoiceAudio = a.kind === "audio" && C().audioRoleOfAsset(a) === "voice";
      if (!isChar && !isVoiceAudio) return;
      seen.add(a.id);
      out.push({ asset: a, scope });
    };
    if (chapter) (chapter.assets || []).forEach((a) => push(a, "chapter"));
    ((work && work.global && work.global.assets) || []).forEach((a) => push(a, "global"));
    return out;
  }

  function collectMusicAssets(work, chapter) {
    const out = [];
    const seen = new Set();
    const push = (a, scope) => {
      if (!a || !a.id || seen.has(a.id)) return;
      if (a.kind !== "audio") return;
      const role = C().audioRoleOfAsset(a);
      if (role !== "bgm" && role !== "sfx") return;
      seen.add(a.id);
      out.push({ asset: a, scope });
    };
    if (chapter) (chapter.assets || []).forEach((a) => push(a, "chapter"));
    ((work && work.global && work.global.assets) || []).forEach((a) => push(a, "global"));
    return out;
  }

  function ensureVoiceProfile(asset) {
    if (!asset.audioProfile || typeof asset.audioProfile !== "object") {
      asset.audioProfile = C().createDefaultAudioProfile({ role: "voice" }, asset.voiceBinding);
    }
    if (!asset.audioProfile.role) asset.audioProfile.role = "voice";
    return asset.audioProfile;
  }

  function ensureMusicProfile(asset) {
    if (!asset.audioProfile || typeof asset.audioProfile !== "object") {
      asset.audioProfile = C().createDefaultAudioProfile({ role: "bgm" });
    }
    return asset.audioProfile;
  }

  function syncDraftFromMusicAsset(asset) {
    if (!asset) return;
    const ap = ensureMusicProfile(asset);
    localState.musicDraft = {
      title: ap.title || asset.name || "未命名配乐",
      provider: ap.provider || "auto",
      sunoModel: ap.sunoModel || ap.model || "",
      durationSec: Number.isFinite(Number(ap.durationSec)) ? Number(ap.durationSec) : 30,
      instrumental: ap.instrumental !== false,
      vocalGender: ap.vocalGender || "",
      bpm: Number(ap.bpm) || 0,
      format: ap.format === "wav" ? "wav" : "mp3",
      weirdness: Number.isFinite(Number(ap.weirdness)) ? Math.round(Number(ap.weirdness)) : 50,
      styleWeight: Number.isFinite(Number(ap.styleWeight)) ? Math.round(Number(ap.styleWeight)) : 50,
      previewFirst: ap.previewFirst !== false,
      taskType: ap.taskType || "text2music",
      sourceAudioPath: ap.sourceAudioPath || "",
      think: !!ap.think,
      repaintStart: Number(ap.repaintStart) || 0,
      repaintEnd: Number(ap.repaintEnd) || 0,
      abc: ap.abc || "",
      steps: Number(ap.steps) || 0,
      cfgScale: Number(ap.cfgScale) || 0,
      seed: Number.isFinite(Number(ap.seed)) ? Number(ap.seed) : -1,
      lowVram: ap.lowVram === "on" ? "on" : "off",
      cot: ["full", "melody", "off"].includes(String(ap.cot || "")) ? String(ap.cot) : "full",
      odeSteps: Number(ap.odeSteps) || 0,
      temperature: Number(ap.temperature) || 0,
      topP: Number(ap.topP) || 0,
      topK: Number(ap.topK) || 0,
      repetitionPenalty: Number(ap.repetitionPenalty) || 0,
      offload: ap.offload !== false,
      styleTags: ap.styleTags || "",
      lyrics: ap.lyrics || "",
      negativeTags: ap.negativeTags || "",
      useCloud: !!ap.useCloud,
    };
    localState.musicTakes = Array.isArray(asset.refGallery)
      ? asset.refGallery.filter((r) => r && r.path && /\.(wav|mp3|m4a|ogg|flac)$/i.test(r.path)).map((r) => ({
          path: r.path,
          label: r.label || r.role || "音频版本",
          role: r.role || "take",
          isPrimary: !!r.isPrimary || r.path === asset.mediaPath,
        }))
      : [];
    if (asset.mediaPath && !localState.musicTakes.some((t) => t.path === asset.mediaPath)) {
      localState.musicTakes.unshift({ path: asset.mediaPath, label: "当前主版本", role: "master", isPrimary: true });
    }
    localState.lastMusicAssetId = asset.id;
  }

  function pushDraftToMusicAsset(asset) {
    if (!asset) return;
    const ap = ensureMusicProfile(asset);
    const d = localState.musicDraft;
    Object.assign(ap, {
      title: d.title,
      provider: d.provider,
      sunoModel: d.sunoModel || "",
      model: d.sunoModel || "",
      durationSec: Number.isFinite(Number(d.durationSec)) ? Math.max(0, Number(d.durationSec)) : 30,
      instrumental: !!d.instrumental,
      vocalGender: d.vocalGender || "",
      bpm: Number(d.bpm) || 0,
      format: d.format === "wav" ? "wav" : "mp3",
      weirdness: Math.max(0, Math.min(100, Math.round(Number(d.weirdness) || 0))),
      styleWeight: Math.max(0, Math.min(100, Math.round(Number(d.styleWeight) || 0))),
      previewFirst: d.previewFirst !== false,
      taskType: d.taskType || "text2music",
      sourceAudioPath: d.sourceAudioPath || "",
      think: !!d.think,
      repaintStart: Math.max(0, Number(d.repaintStart) || 0),
      repaintEnd: Math.max(0, Number(d.repaintEnd) || 0),
      abc: d.abc || "",
      steps: Math.max(0, Math.round(Number(d.steps) || 0)),
      cfgScale: Math.max(0, Number(d.cfgScale) || 0),
      seed: Number.isFinite(Number(d.seed)) ? Math.round(Number(d.seed)) : -1,
      lowVram: d.lowVram === "on" ? "on" : "off",
      cot: ["full", "melody", "off"].includes(String(d.cot || "")) ? String(d.cot) : "full",
      odeSteps: Math.max(0, Math.round(Number(d.odeSteps) || 0)),
      temperature: Math.max(0, Number(d.temperature) || 0),
      topP: Math.max(0, Number(d.topP) || 0),
      topK: Math.max(0, Math.round(Number(d.topK) || 0)),
      repetitionPenalty: Math.max(0, Number(d.repetitionPenalty) || 0),
      offload: d.offload !== false,
      styleTags: d.styleTags || "",
      lyrics: d.lyrics || "",
      negativeTags: d.negativeTags || "",
      useCloud: !!d.useCloud,
    });
  }

  async function refreshVoicesFor(providerId, model, ctx) {
    const eng = E();
    if (!eng || typeof eng.listVoiceOptions !== "function") return;
    const key = `${providerId || "auto"}|${model || ""}`;
    localState.voiceCache.set(key, { ok: true, voices: [], loading: true });
    ctx.rerender();
    const r = await eng.listVoiceOptions(providerId, model);
    localState.voiceCache.set(key, {
      ok: !!(r && r.ok),
      voices: (r && Array.isArray(r.voices)) ? r.voices : [],
      error: (r && r.error) || "",
      loading: false,
    });
    ctx.rerender();
  }

  async function refreshSunoQuota(ctx, force) {
    const eng = E();
    if (!eng || typeof eng.sunoGetQuota !== "function") return;
    localState.sunoQuotaState = Object.assign({}, localState.sunoQuotaState || {}, { loading: true });
    ctx.rerender();
    const r = await eng.sunoGetQuota(force);
    const qData = (r && r.quota) || null;
    localState.sunoQuotaState = {
      loading: false,
      status: (r && r.status) || { loggedIn: !!(qData && qData.loggedIn) },
      quota: qData,
      fetchedAt: Date.now(),
    };
    if (typeof S === "object" && S && qData) {
      S._sunoQuota = { data: qData, loading: false, fetchedAt: Date.now() };
    }
    try {
      if (typeof paintSunoQuotaEl === "function") {
        document.querySelectorAll(".suno-quota-text").forEach(paintSunoQuotaEl);
      }
    } catch (_) {}
    if (force && ctx && typeof ctx.notify === "function") {
      if (qData && qData.ok === false) {
        ctx.notify("Suno 额度查询失败：" + (qData.error || "未知错误"), "warn");
      } else if (qData && qData.loggedIn) {
        ctx.notify("Suno 额度已刷新", "ok");
      }
    }
    ctx.rerender();
  }

  function formatSunoQuotaSummary(stObj) {
    if (!stObj) return "未查询 Suno 额度";
    if (stObj.loading) return "正在查询 Suno 状态与额度…";
    const st = stObj.status || {};
    const q = stObj.quota || {};
    const qd = (q && q.data && typeof q.data === "object") ? q.data : q;
    const loggedIn = !!(st.loggedIn || qd.loggedIn);
    const parts = [];
    if (!loggedIn) {
      parts.push("○ 未登录 Suno");
      if (st.proxyConfigured) parts.push(`代理 ${st.proxyMaskedUrl || "已启用"}`);
      return parts.join(" · ");
    }
    parts.push("● Suno 已登录");
    if (qd.planName) parts.push(String(qd.planName));
    if (q && q.ok === false) {
      parts.push(`额度暂不可用${q.error ? "（" + String(q.error).slice(0, 48) + "）" : ""}`);
    } else {
      const rem = qd.creditsRemaining ?? qd.creditsLeft ?? qd.remaining ?? qd.credits;
      if (rem !== undefined && rem !== null && rem !== "") parts.push(`积分 ${rem}`);
      const dlLeft = qd.downloadCreditsRemaining ?? qd.downloadsLeft ?? qd.downloadRemaining;
      if (dlLeft !== undefined && dlLeft !== null && dlLeft !== "") parts.push(`下载额度 ${dlLeft}`);
      if ((rem === undefined || rem === null || rem === "") && qd.monthlyLimit !== undefined && qd.monthlyLimit !== null) {
        parts.push(`本月 ${qd.monthlyUsage ?? 0}/${qd.monthlyLimit}`);
      }
    }
    if (st.proxyConfigured) parts.push(`代理 ${st.proxyMaskedUrl || "已启用"}`);
    return parts.join(" · ");
  }

  function createResizableMusicTextarea(key, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const ta = document.createElement("textarea");
    ta.className = o.cls || "dr-textarea sm dr-music-ta";
    ta.rows = Number(o.rows) > 0 ? Number(o.rows) : 3;
    if (o.placeholder) ta.placeholder = o.placeholder;
    ta.value = String(o.value == null ? "" : o.value);
    const minH = Number(o.minHeight) > 0 ? Number(o.minHeight) : 64;
    ta.style.minHeight = `${minH}px`;
    const savedH = Number(localState.musicTextareaHeights && localState.musicTextareaHeights[key]) || 0;
    if (savedH > 0) {
      ta.style.height = `${Math.max(minH, savedH)}px`;
    } else if (key === "lyrics" && ta.value) {
      requestAnimationFrame(() => {
        if (!ta.isConnected) return;
        const curSaved = Number(localState.musicTextareaHeights && localState.musicTextareaHeights[key]) || 0;
        if (curSaved > 0) return;
        const sh = ta.scrollHeight || 0;
        if (sh > minH) {
          ta.style.height = `${Math.min(420, Math.max(minH, sh + 10))}px`;
        }
      });
    }
    const persistH = () => {
      if (!ta.style.height) return;
      const h = Math.round(ta.getBoundingClientRect().height || ta.offsetHeight || 0);
      if (h >= minH) {
        if (!localState.musicTextareaHeights) localState.musicTextareaHeights = { style: 0, lyrics: 0, neg: 0 };
        localState.musicTextareaHeights[key] = h;
      }
    };
    ta.addEventListener("mouseup", persistH);
    ta.addEventListener("touchend", persistH);
    if (typeof o.onInput === "function") ta.addEventListener("input", o.onInput);
    return ta;
  }

  async function pushAudioToNle(ctx, { trackId, label, path, durationSec, startSec }) {
    const w = ctx.project;
    const ch = ctx.chapter;
    if (!w || !ch || !path) {
      ctx.notify("请先选择章节并确保音频已生成", "warn");
      return;
    }
    if (!window.MTDirectorMcp || typeof window.MTDirectorMcp.execute !== "function") {
      ctx.notify("导演台执行桥未就绪", "err");
      return;
    }
    const r = await window.MTDirectorMcp.execute(
      "timeline_edit",
      {
        workId: w.id,
        chapterId: ch.id,
        ops: [
          {
            type: "add_clip",
            trackId: trackId || "a3",
            kind: "audio",
            label: String(label || "音频片段"),
            path,
            timelineStartSec: Number(startSec) || 0,
            durationSec: Math.max(1, Number(durationSec) || 10),
          },
        ],
      },
      { fromUi: true },
    );
    if (!r || r.ok === false) {
      ctx.notify((r && r.error) || "推入剪辑台失败", "err");
      return;
    }
    await ctx.reloadCurrentWork();
    ctx.notify(`已推入剪辑台轨道 ${(trackId || "a3").toUpperCase()}：${label || "音频"}`, "ok");
  }

  function buildVoiceMcpPrompt(ctx, asset) {
    const w = ctx.project || {};
    const ch = ctx.chapter || {};
    const prof = asset ? ensureVoiceProfile(asset) : {};
    return [
      `# MTNode 导演台配音任务（MCP: \`mtnode_director\`）`,
      ``,
      `请调用 \`mtnode_director\` 为以下角色/配音资产配置音色并合成试听音频：`,
      `- workId: \`${w.id || ""}\`（${w.name || ""}）`,
      ch.id ? `- chapterId: \`${ch.id}\`（${ch.title || ""}）` : "",
      asset ? `- assetId: \`${asset.id}\`（${asset.name || ""}）` : "",
      `- 引擎 / 模型: \`${prof.provider || "auto"}\` / \`${prof.model || "默认"}\``,
      prof.voicePresetId ? `- 音色 ID: \`${prof.voicePresetId}\`` : "",
      prof.instruction ? `- 表演指令: ${prof.instruction}` : "",
      prof.sampleLine ? `- 试听台词: ${prof.sampleLine}` : "",
      ``,
      `调用示例：`,
      "```json",
      JSON.stringify(
        {
          action: "generate_asset_audio",
          workId: w.id || "",
          chapterId: ch.id || undefined,
          assetId: asset ? asset.id : undefined,
          data: {
            role: "voice",
            provider: prof.provider || "auto",
            model: prof.model || "",
            voicePresetId: prof.voicePresetId || "",
            instruction: prof.instruction || "",
            text: prof.sampleLine || "你好，我是这个角色。",
            speed: Number(prof.speed) || 1.0,
          },
        },
        null,
        2,
      ),
      "```",
    ]
      .filter(Boolean)
      .join("\n");
  }

  function buildMusicMcpPrompt(ctx, asset) {
    const w = ctx.project || {};
    const ch = ctx.chapter || {};
    const d = localState.musicDraft;
    return [
      `# MTNode 导演台配乐生成任务（MCP: \`mtnode_director\`）`,
      ``,
      `请调用 \`mtnode_director\` 工具，为以下作品生成配乐音频并回写素材/剪辑台。`,
      `- workId: \`${w.id || ""}\`（${w.name || ""}）`,
      ch.id ? `- chapterId: \`${ch.id}\`（${ch.title || ""}）` : "",
      asset ? `- assetId: \`${asset.id}\`（${asset.name || ""}）` : "",
      `- 标题: ${d.title || "配乐"}`,
      `- 推荐引擎: ${d.provider || "auto"}${d.sunoModel ? `（模型 ${d.sunoModel}）` : ""}`,
      `- 时长: ${d.durationSec || 0}s（0=自动） · ${d.instrumental ? "纯器乐" : "含人声"}${!d.instrumental && d.vocalGender ? ` · ${d.vocalGender === "m" ? "男声" : "女声"}` : ""}`,
      `- 风格描述: ${d.styleTags || "（请结合作品氛围设计）"}`,
      d.negativeTags ? `- 排除风格: ${d.negativeTags}` : "",
      d.provider === "suno" || d.provider === "auto" ? `- 创意度 Weirdness: ${d.weirdness}% · 风格权重 Style Influence: ${d.styleWeight}% · 先试听再采纳: ${d.previewFirst ? "是" : "否"}` : "",
      d.lyrics ? `- 歌词/结构提示:\n${d.lyrics}` : "",
      ``,
      `调用示例：`,
      "```json",
      JSON.stringify(
        asset
          ? {
              action: "generate_asset_audio",
              workId: w.id || "",
              chapterId: ch.id || undefined,
              assetId: asset.id,
              data: Object.assign({ role: "bgm" }, d),
            }
          : {
              action: "generate_bgm",
              workId: w.id || "",
              chapterId: ch.id || "",
              data: Object.assign({ preferEngine: d.provider || "auto", addToTimeline: false }, d),
            },
        null,
        2,
      ),
      "```",
    ]
      .filter(Boolean)
      .join("\n");
  }

  function attachAssetContextMenu(itemEl, { asset, scope, ctx, isMusic }) {
    itemEl.addEventListener("contextmenu", (ev) => {
      if (!ST() || typeof ST().openContextMenu !== "function") return;
      const w = ctx.project;
      const ch = ctx.chapter;
      const pool = ownerPoolOf(w, ch, scope);
      ST().openContextMenu(
        ev,
        [
          { header: asset.name || (isMusic ? "配乐资产" : "配音资产") },
          {
            label: "重命名",
            onClick: () =>
              ST().openRenameModal({
                openModal: ctx.openModal,
                closeModal: ctx.closeModal,
                title: isMusic ? "重命名配乐资产" : "重命名配音资产",
                label: "输入新名称：",
                value: asset.name || "",
                onConfirm: (next) => {
                  asset.name = next;
                  if (isMusic && asset.audioProfile) asset.audioProfile.title = next;
                  if (isMusic && localState.selectedMusicAssetId === asset.id) localState.musicDraft.title = next;
                  ctx.saveProject();
                  ctx.rerender();
                  ctx.notify(`已重命名为「${next}」`, "ok");
                },
              }),
          },
          {
            label: "复制一份",
            onClick: () => {
              const cp = C().clone(asset);
              cp.id = C().uid("ast");
              cp.name = `${asset.name || (isMusic ? "配乐" : "配音")} 副本`;
              if (cp.handle) cp.handle = `${cp.handle}_${Date.now().toString(36).slice(-3)}`;
              if (cp.audioProfile && isMusic) cp.audioProfile.title = cp.name;
              const idx = pool.indexOf(asset);
              pool.splice(idx >= 0 ? idx + 1 : pool.length, 0, cp);
              if (isMusic) {
                localState.selectedMusicAssetId = cp.id;
                localState.lastMusicAssetId = "";
              } else {
                localState.selectedVoiceAssetId = cp.id;
              }
              ctx.saveProject();
              ctx.rerender();
              ctx.notify(`已复制「${cp.name}」`, "ok");
            },
          },
          { sep: true },
          {
            label: "删除",
            danger: true,
            onClick: () => {
              const doDel = () => {
                const idx = pool.indexOf(asset);
                if (idx >= 0) pool.splice(idx, 1);
                if (isMusic && localState.selectedMusicAssetId === asset.id) {
                  localState.selectedMusicAssetId = "";
                  localState.lastMusicAssetId = "";
                  localState.musicTakes = [];
                } else if (!isMusic && localState.selectedVoiceAssetId === asset.id) {
                  localState.selectedVoiceAssetId = "";
                }
                ctx.saveProject();
                ctx.rerender();
                ctx.notify(`已删除「${asset.name || ""}」`, "ok");
              };
              if (ST().openConfirmModal) {
                ST().openConfirmModal({
                  openModal: ctx.openModal,
                  closeModal: ctx.closeModal,
                  title: isMusic ? "删除配乐资产" : "删除配音资产",
                  message: `确定从当前${scope === "chapter" ? "章节" : "作品"}移除「${asset.name || "未命名"}」？`,
                  confirmLabel: "删除",
                  danger: true,
                  onConfirm: doDel,
                });
              } else {
                doDel();
              }
            },
          },
        ],
        { anchorEl: itemEl },
      );
    });
  }

  function stopDirectorSunoPreview() {
    const pv = localState.sunoLibPreview;
    if (!pv) return;
    if (pv.audio) {
      try { pv.audio.pause(); pv.audio.removeAttribute("src"); pv.audio.load(); } catch (_) {}
    }
    if (pv.slot) {
      try { pv.slot.innerHTML = ""; } catch (_) {}
    }
    if (pv.btn) {
      try { pv.btn.textContent = "▶ 试听"; } catch (_) {}
    }
    localState.sunoLibPreview = { audio: null, btn: null, slot: null, trackId: "" };
  }

  async function mountDirectorSunoInlinePlayer(slotEl, track, btnEl, ctx) {
    if (!slotEl || !track) return;
    const tid = String(track.id || track.streamUrl || track.audioUrl || "");
    const cur = localState.sunoLibPreview || {};
    if (cur.trackId && cur.trackId === tid && cur.slot === slotEl && cur.audio) {
      stopDirectorSunoPreview();
      return;
    }
    stopDirectorSunoPreview();
    const raw = track.streamUrl || track.audioUrl || "";
    let url = raw;
    if (raw && api().sunoMcpPreviewUrl) {
      const pr = await api().sunoMcpPreviewUrl({ url: raw }).catch(() => null);
      if (pr && pr.url) url = pr.url;
    }
    if (!url) {
      if (ctx && typeof ctx.notify === "function") ctx.notify("暂无在线试听链接", "warn");
      return;
    }
    const audioEl = document.createElement("audio");
    audioEl.controls = true;
    audioEl.autoplay = true;
    audioEl.className = "dr-audio-player";
    audioEl.src = url;
    slotEl.innerHTML = "";
    slotEl.appendChild(audioEl);
    if (btnEl) btnEl.textContent = "⏹ 停止";
    localState.sunoLibPreview = { audio: audioEl, btn: btnEl || null, slot: slotEl, trackId: tid };
    const restore = () => {
      if (localState.sunoLibPreview && localState.sunoLibPreview.audio === audioEl) {
        if (btnEl) btnEl.textContent = "▶ 试听";
      }
    };
    audioEl.addEventListener("ended", restore);
    audioEl.addEventListener("error", restore);
    audioEl.play().catch(() => {});
  }

  function confirmDirectorSunoDownloadCredit(ctx, track, format) {
    return new Promise((resolve) => {
      const fmt = String(format || "mp3").toUpperCase();
      const qLocal = localState.sunoQuotaState && localState.sunoQuotaState.quota;
      const qGlobal = typeof S === "object" && S && S._sunoQuota && S._sunoQuota.data;
      const qData = qLocal || qGlobal || null;
      const qd = qData && qData.data && typeof qData.data === "object" ? qData.data : qData;
      const dlLeft = qd && qd.downloadCreditsRemaining != null ? String(qd.downloadCreditsRemaining) : "未知";
      let settled = false;
      const finish = (okVal) => {
        if (settled) return;
        settled = true;
        ctx.closeModal();
        resolve(!!okVal);
      };
      const bd = el("div", "dr-col");
      bd.appendChild(el("div", "", "该曲目尚未解锁下载，继续下载将消耗 1 个 Suno 下载额度。"));
      bd.appendChild(el("div", "dr-mu", `曲目：${String((track && track.title) || (track && track.id) || "Suno 曲目")} · ${fmt}`));
      bd.appendChild(el("div", "dr-mu", `当前剩余下载额度：${dlLeft}（解锁后该曲目可免费重复下载）`));
      ctx.openModal(
        "确认消耗下载额度",
        bd,
        [
          { label: "取消", onClick: () => finish(false) },
          { label: "确认消耗 1 额度并下载", primary: true, onClick: () => finish(true) },
        ],
        {
          onClose: () => {
            if (!settled) {
              settled = true;
              resolve(false);
            }
          },
        },
      );
    });
  }

  async function adoptSunoTrack(ctx, selAsset, track, format, opts) {
    if (!track || !E() || typeof E().sunoAdoptCandidate !== "function") {
      ctx.notify("Suno 下载接口不可用", "err");
      return;
    }
    const o = opts && typeof opts === "object" ? opts : {};
    const fmt = format === "wav" ? "wav" : "mp3";
    let confirmSpend = false;
    if (!track.downloaded) {
      const ok = await confirmDirectorSunoDownloadCredit(ctx, track, fmt);
      if (!ok) {
        if (typeof o.onCancel === "function") o.onCancel();
        return;
      }
      confirmSpend = true;
    }
    const key = `adopt:${track.id}:${fmt}`;
    localState.busyKey = key;
    ctx.rerender();
    try {
      let r = await window.MTDirectorMcp.execute(
        "music_suno_action",
        {
          workId: ctx.project.id,
          assetId: selAsset ? selAsset.id : undefined,
          data: { op: "adopt", track, format: fmt, confirm: confirmSpend },
        },
        { fromUi: true },
      );
      if (r && r.requiresCredit && !confirmSpend) {
        localState.busyKey = "";
        ctx.rerender();
        const okRetry = await confirmDirectorSunoDownloadCredit(ctx, track, fmt);
        if (!okRetry) {
          if (typeof o.onCancel === "function") o.onCancel();
          return;
        }
        localState.busyKey = key;
        ctx.rerender();
        r = await window.MTDirectorMcp.execute(
          "music_suno_action",
          {
            workId: ctx.project.id,
            assetId: selAsset ? selAsset.id : undefined,
            data: { op: "adopt", track, format: fmt, confirm: true },
          },
          { fromUi: true },
        );
      }
      if (!r || r.ok === false || !r.path) {
        ctx.notify((r && r.error) || "采纳下载失败", "err");
        return;
      }
      track.downloaded = true;
      localState.sunoCandidates.forEach((c) => {
        if (c && track.id && c.id === track.id) c.downloaded = true;
      });
      let savedAudioPath = r.path;
      if (api().directorImportMedia && ctx && ctx.project && ctx.project.id) {
        const imp = await api().directorImportMedia({ projectId: ctx.project.id, srcPath: r.path, category: "audio" });
        if (imp && imp.ok && imp.path) savedAudioPath = imp.path;
      }
      localState.musicTakes.unshift({
        path: savedAudioPath,
        label: `${track.title || "Suno"} (${fmt.toUpperCase()})`,
        role: "take",
        isPrimary: true,
      });
      if (selAsset) {
        selAsset.mediaPath = savedAudioPath;
        if (!Array.isArray(selAsset.refGallery)) selAsset.refGallery = [];
        selAsset.refGallery.unshift({ path: savedAudioPath, role: "master", label: `${track.title || "Suno"} (${fmt.toUpperCase()})`, isPrimary: true });
        await ctx.saveProjectNow();
      }
      ctx.notify(`已采纳并落盘：${track.title || "Suno"} (${fmt.toUpperCase()})`, "ok");
      void refreshSunoQuota(ctx, true);
    } finally {
      localState.busyKey = "";
      ctx.rerender();
    }
  }

  function openSunoTrackDetailModal(ctx, selAsset, track, opts) {
    if (!track) return;
    const o = opts && typeof opts === "object" ? opts : {};
    const hasBack = typeof o.onBack === "function";
    stopDirectorSunoPreview();

    const bd = el("div", "dr-col");
    const head = el("div", "dr-suno-detail-head");
    const coverSrc = track.coverProxyUrl || track.imageUrl || "";
    if (coverSrc) {
      const img = document.createElement("img");
      img.className = "dr-suno-detail-cover";
      img.src = coverSrc;
      img.loading = "lazy";
      img.alt = track.title || "";
      img.onerror = () => { img.style.display = "none"; };
      head.appendChild(img);
    }
    const meta = el("div", "dr-col-xs");
    meta.style.flex = "1";
    const tRow = el("div", "dr-row");
    const tEl = el("strong", "", track.title || "Suno 曲目");
    tEl.style.fontSize = "14px";
    tRow.appendChild(tEl);
    if (track.downloaded) tRow.appendChild(el("span", "dr-suno-unlocked", "✓ 已解锁"));
    meta.appendChild(tRow);
    if (track.tags) meta.appendChild(el("div", "dr-mu", track.tags));
    const bp = [];
    if (track.model) bp.push(track.model);
    if (track.duration) bp.push(`${Math.round(Number(track.duration))}s`);
    if (track.id) bp.push(`ID: ${track.id}`);
    if (bp.length) meta.appendChild(el("div", "dr-mu", bp.join(" · ")));
    head.appendChild(meta);
    bd.appendChild(head);

    const playerSlot = el("div", "");
    if (track.streamUrl || track.audioUrl || track.id) {
      const pvBtn = el("button", "dr-btn sm", "▶ 试听");
      pvBtn.type = "button";
      pvBtn.title = "在线试听（不消耗下载额度）";
      pvBtn.onclick = () => { void mountDirectorSunoInlinePlayer(playerSlot, track, pvBtn, ctx); };
      const pvWrap = el("div", "dr-col-xs");
      const pvRow = el("div", "dr-row");
      pvRow.appendChild(pvBtn);
      pvWrap.append(pvRow, playerSlot);
      bd.appendChild(pvWrap);
    }

    if (track.lyrics) {
      bd.appendChild(el("div", "dr-lbl", "歌词 / 提示词"));
      const lyrBox = document.createElement("textarea");
      lyrBox.className = "dr-textarea sm dr-suno-detail-lyrics";
      lyrBox.readOnly = true;
      lyrBox.value = track.lyrics;
      bd.appendChild(lyrBox);
    }

    const extSec = el("div", "dr-suno-detail-ext");
    extSec.appendChild(el("strong", "", "续写（Extend）"));
    const extRow = el("div", "dr-row-nw");
    extRow.appendChild(el("span", "dr-mu", "起始时间（秒）"));
    const atInp = document.createElement("input");
    atInp.className = "dr-input sm";
    atInp.type = "number";
    atInp.min = "0";
    atInp.step = "1";
    atInp.style.width = "90px";
    atInp.value = String(Math.max(0, Math.floor((Number(track.duration) || 60) - 5)));
    extRow.appendChild(atInp);
    extSec.appendChild(extRow);

    const extPromptInp = document.createElement("textarea");
    extPromptInp.className = "dr-textarea sm";
    extPromptInp.rows = 3;
    extPromptInp.placeholder = "输入续写歌词或段落描述（可选）";
    extSec.appendChild(extPromptInp);

    const extBtn = el("button", "dr-btn sm pri", "续写生成");
    extBtn.type = "button";
    extBtn.style.alignSelf = "flex-start";
    extBtn.onclick = async () => {
      const d = localState.musicDraft;
      stopDirectorSunoPreview();
      ctx.closeModal();
      localState.busyKey = "extend:" + track.id;
      ctx.rerender();
      try {
        const r = await window.MTDirectorMcp.execute(
          "music_suno_action",
          {
            workId: ctx.project.id,
            assetId: selAsset ? selAsset.id : undefined,
            data: {
              op: "extend",
              track,
              continueAt: Math.max(0, Number(atInp.value) || 0),
              prompt: extPromptInp.value,
              style: d.styleTags || track.tags || "",
              title: d.title || track.title || "",
              instrumental: !!d.instrumental,
              model: d.sunoModel || "",
              previewFirst: d.previewFirst !== false,
              format: d.format || "mp3",
            },
          },
          { fromUi: true },
        );
        if (!r || r.ok === false) {
          ctx.notify((r && r.error) || "续写失败", "err");
          return;
        }
        if (Array.isArray(r.tracks) && r.tracks.length) {
          localState.sunoCandidates = r.tracks.concat(localState.sunoCandidates);
        }
        if (r.path) {
          localState.musicTakes.unshift({ path: r.path, label: `${track.title || "Suno"} (续写)`, role: "take", isPrimary: true });
        }
        ctx.notify("Suno 续写已就绪", "ok");
      } finally {
        localState.busyKey = "";
        ctx.rerender();
      }
    };
    extSec.appendChild(extBtn);
    bd.appendChild(extSec);

    const buttons = [
      {
        label: "复用提示词与风格",
        onClick: () => {
          const d = localState.musicDraft;
          if (track.lyrics) d.lyrics = track.lyrics;
          if (track.tags) d.styleTags = track.tags;
          if (track.title) d.title = track.title;
          if (selAsset) {
            pushDraftToMusicAsset(selAsset);
            ctx.saveProject();
          }
          ctx.rerender();
          ctx.notify("已填充到当前音乐制作台", "ok");
        },
      },
    ];
    if (track.songUrl) {
      buttons.push({
        label: "网页打开",
        onClick: () => { if (api().openExternal) api().openExternal(track.songUrl); },
      });
    }
    buttons.push({
      label: "采纳 MP3",
      primary: !track.downloaded,
      className: track.downloaded ? "is-unlocked" : "",
      title: track.downloaded ? "已解锁 · 免费重新下载" : "未解锁 · 下载将消耗 1 个下载额度",
      onClick: () => {
        stopDirectorSunoPreview();
        ctx.closeModal();
        void adoptSunoTrack(ctx, selAsset, track, "mp3", {
          onCancel: () => openSunoTrackDetailModal(ctx, selAsset, track, o),
        });
      },
    });
    buttons.push({
      label: "采纳 WAV",
      primary: true,
      title: track.downloaded ? "已解锁 · 免费重新下载" : "未解锁 · 下载将消耗 1 个下载额度",
      onClick: () => {
        stopDirectorSunoPreview();
        ctx.closeModal();
        void adoptSunoTrack(ctx, selAsset, track, "wav", {
          onCancel: () => openSunoTrackDetailModal(ctx, selAsset, track, o),
        });
      },
    });
    buttons.push({
      label: hasBack ? "返回曲库" : "关闭",
      onClick: () => {
        stopDirectorSunoPreview();
        if (hasBack) o.onBack();
        else ctx.closeModal();
      },
    });

    ctx.openModal(
      (track.title || "Suno 曲目详情") + (track.duration ? ` · ${Math.round(Number(track.duration))}s` : ""),
      bd,
      buttons,
      { wide: true, onClose: stopDirectorSunoPreview },
    );
  }

  function openSunoExtendModal(ctx, selAsset, track) {
    const bd = el("div", "dr-col");
    bd.appendChild(el("div", "dr-mu", `基于曲目「${track.title || track.id}」向后续写（Suno Extend）。`));
    bd.appendChild(el("div", "dr-lbl", "续写起点（秒）"));
    const atInp = el("input", "dr-input sm");
    atInp.type = "number";
    atInp.min = "0";
    atInp.step = "1";
    atInp.value = String(Math.max(0, Math.round(Number(track.duration) || 30)));
    bd.appendChild(atInp);
    bd.appendChild(el("div", "dr-lbl", "续写歌词 / 编曲提示"));
    const pTa = el("textarea", "dr-textarea sm");
    pTa.rows = 3;
    pTa.placeholder = "[Outro]\nFading strings and soft piano...";
    pTa.value = localState.musicDraft.lyrics || "";
    bd.appendChild(pTa);

    ctx.openModal(`续写 Suno 曲目 · ${track.title || ""}`, bd, [
      { label: "取消", onClick: ctx.closeModal },
      {
        label: "提交续写",
        primary: true,
        onClick: async () => {
          const d = localState.musicDraft;
          ctx.closeModal();
          localState.busyKey = "extend:" + track.id;
          ctx.rerender();
          try {
            const r = await window.MTDirectorMcp.execute(
              "music_suno_action",
              {
                workId: ctx.project.id,
                assetId: selAsset ? selAsset.id : undefined,
                data: {
                  op: "extend",
                  track,
                  continueAt: Math.max(0, Number(atInp.value) || 0),
                  prompt: pTa.value,
                  style: d.styleTags || track.tags || "",
                  title: d.title || track.title || "",
                  instrumental: !!d.instrumental,
                  model: d.sunoModel || "",
                  previewFirst: d.previewFirst !== false,
                  format: d.format || "mp3",
                },
              },
              { fromUi: true },
            );
            if (!r || r.ok === false) {
              ctx.notify((r && r.error) || "续写失败", "err");
              return;
            }
            if (Array.isArray(r.tracks) && r.tracks.length) {
              localState.sunoCandidates = r.tracks.concat(localState.sunoCandidates);
            }
            if (r.path) {
              localState.musicTakes.unshift({ path: r.path, label: `${track.title || "Suno"} (续写)`, role: "take", isPrimary: true });
            }
            ctx.notify("Suno 续写已就绪", "ok");
          } finally {
            localState.busyKey = "";
            ctx.rerender();
          }
        },
      },
    ]);
  }

  function openSunoLibraryModal(ctx, selAsset, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    stopDirectorSunoPreview();

    const bd = el("div", "dr-suno-lib-wrap");
    const bar = el("div", "dr-row-nw");
    const qInp = document.createElement("input");
    qInp.type = "text";
    qInp.className = "dr-input sm";
    qInp.style.flex = "1";
    qInp.value = String(o.query || "");
    qInp.placeholder = "搜索歌名、风格或任务 ID…";
    const searchBtn = el("button", "dr-btn sm pri", "同步刷新");
    searchBtn.type = "button";
    bar.append(qInp, searchBtn);
    bd.appendChild(bar);

    const hintEl = el("div", "dr-mu", "正在读取曲库…");
    bd.appendChild(hintEl);

    const listEl = el("div", "dr-suno-lib-list");
    bd.appendChild(listEl);

    const moreBtn = el("button", "dr-btn sm", "加载更多");
    moreBtn.type = "button";
    moreBtn.style.cssText = "align-self:center;display:none;margin-top:2px";
    bd.appendChild(moreBtn);

    let nextCursor = "";
    let loading = false;

    const renderTracks = (tracks) => {
      stopDirectorSunoPreview();
      listEl.innerHTML = "";
      if (!tracks.length) {
        const em = el("div", "dr-mu", "暂无匹配曲目");
        em.style.padding = "12px 0";
        listEl.appendChild(em);
        return;
      }
      tracks.forEach((tr) => {
        const card = el("div", "dr-suno-lib-card");
        const row = el("div", "dr-suno-lib-row");
        const coverSrc = tr.coverProxyUrl || tr.imageUrl || "";
        if (coverSrc) {
          const img = document.createElement("img");
          img.className = "dr-suno-cover";
          img.src = coverSrc;
          img.loading = "lazy";
          img.alt = tr.title || "";
          img.onerror = () => { img.style.display = "none"; };
          row.appendChild(img);
        }
        const info = el("div", "dr-suno-lib-info");
        const nmRow = el("div", "dr-row-nw");
        nmRow.style.minWidth = "0";
        const nm = el("div", "dr-suno-lib-title", tr.title || tr.id || "Suno 曲目");
        nm.style.flex = "1";
        nm.style.minWidth = "0";
        nmRow.appendChild(nm);
        if (tr.downloaded) nmRow.appendChild(el("span", "dr-suno-unlocked", "✓ 已解锁"));
        const sub = el("div", "dr-suno-lib-sub", [tr.tags, tr.duration ? `${Math.round(Number(tr.duration))}s` : "", tr.model].filter(Boolean).join(" · "));
        info.append(nmRow, sub);
        row.appendChild(info);

        const previewSlot = el("div", "");
        const acts = el("div", "dr-suno-lib-acts");
        if (tr.streamUrl || tr.audioUrl || tr.id) {
          const bPlay = el("button", "dr-btn xs", "▶ 试听");
          bPlay.type = "button";
          bPlay.title = "在线试听（不消耗下载额度）";
          bPlay.onclick = () => { void mountDirectorSunoInlinePlayer(previewSlot, tr, bPlay, ctx); };
          acts.appendChild(bPlay);
        }
        const bDet = el("button", "dr-btn xs", "详情");
        bDet.type = "button";
        bDet.onclick = () => openSunoTrackDetailModal(ctx, selAsset, tr, {
          onBack: () => openSunoLibraryModal(ctx, selAsset, { query: qInp.value }),
        });
        acts.appendChild(bDet);

        const addCand = el("button", "dr-btn xs", "加入候选");
        addCand.type = "button";
        addCand.onclick = () => {
          if (!localState.sunoCandidates.some((x) => x.id === tr.id)) localState.sunoCandidates.unshift(tr);
          ctx.notify(`已加入右侧候选：${tr.title || tr.id}`, "ok");
          ctx.rerender();
        };
        acts.appendChild(addCand);

        const bMp3 = el("button", "dr-btn xs" + (tr.downloaded ? " is-unlocked" : " pri"), "MP3");
        bMp3.type = "button";
        bMp3.title = tr.downloaded ? "已解锁 · 免费重新下载 MP3" : "未解锁 · 下载将消耗 1 个下载额度";
        bMp3.onclick = () => {
          stopDirectorSunoPreview();
          ctx.closeModal();
          void adoptSunoTrack(ctx, selAsset, tr, "mp3", {
            onCancel: () => openSunoLibraryModal(ctx, selAsset, { query: qInp.value }),
          });
        };
        const bWav = el("button", "dr-btn xs", "WAV");
        bWav.type = "button";
        bWav.title = tr.downloaded ? "已解锁 · 免费重新下载 WAV" : "未解锁 · 下载将消耗 1 个下载额度";
        bWav.onclick = () => {
          stopDirectorSunoPreview();
          ctx.closeModal();
          void adoptSunoTrack(ctx, selAsset, tr, "wav", {
            onCancel: () => openSunoLibraryModal(ctx, selAsset, { query: qInp.value }),
          });
        };
        acts.append(bMp3, bWav);
        row.appendChild(acts);
        card.append(row, previewSlot);
        listEl.appendChild(card);
      });
    };

    const callLib = async (mode, extra) => {
      const q = qInp.value.trim();
      const r = await window.MTDirectorMcp.execute(
        "music_suno_action",
        { data: Object.assign({ op: "library", query: q, mode }, extra || {}) },
        { fromUi: true },
      );
      if (!r || r.ok === false) {
        hintEl.textContent = `⚠ ${(r && r.error) || "读取曲库失败"}`;
        return null;
      }
      nextCursor = r.nextCursor || "";
      moreBtn.style.display = r.hasMore && !q ? "" : "none";
      return r;
    };

    const syncIncremental = async (silentCacheFirst) => {
      if (loading) return;
      loading = true;
      searchBtn.disabled = true;
      moreBtn.disabled = true;
      try {
        const q = qInp.value.trim();
        if (silentCacheFirst && !q) {
          const cr = await callLib("cache", { limit: 40 });
          if (cr && Array.isArray(cr.tracks) && cr.tracks.length) {
            renderTracks(cr.tracks);
            hintEl.textContent = `已加载本地缓存 ${cr.tracks.length} 首 · 正在增量同步…`;
          } else {
            hintEl.textContent = "正在读取曲库…";
          }
        } else {
          hintEl.textContent = q ? "正在检索曲库…" : "正在增量同步曲库…";
        }
        const r = await callLib(q ? "search" : "incremental", { limit: q ? 25 : 20 });
        if (!r) return;
        const tracks = Array.isArray(r.tracks) ? r.tracks : (Array.isArray(r.items) ? r.items : []);
        if (r.source === "remote") {
          if (q) hintEl.textContent = `搜索结果：共 ${tracks.length} 首`;
          else if (Number(r.addedCount) > 0) hintEl.textContent = `已增量同步 · 新增 ${r.addedCount} 首 · 共 ${tracks.length} 首`;
          else hintEl.textContent = `已是最新 · 共 ${tracks.length} 首`;
        } else if (r.source === "cache") {
          hintEl.textContent = `本地缓存（共 ${tracks.length} 首）`;
        } else {
          hintEl.textContent = `来源：本机任务记录（共 ${tracks.length} 条）`;
        }
        if (!silentCacheFirst || Number(r.addedCount) > 0 || !listEl.children.length) {
          renderTracks(tracks);
        }
      } finally {
        loading = false;
        searchBtn.disabled = false;
        moreBtn.disabled = false;
      }
    };

    moreBtn.onclick = async () => {
      if (loading || !nextCursor) return;
      loading = true;
      moreBtn.disabled = true;
      hintEl.textContent = "正在加载更多曲目…";
      try {
        const r = await callLib("more", { cursor: nextCursor, limit: 20 });
        if (!r) return;
        const tracks = Array.isArray(r.tracks) ? r.tracks : [];
        renderTracks(tracks);
        hintEl.textContent = `已加载 ${tracks.length} 首`;
      } finally {
        loading = false;
        moreBtn.disabled = false;
      }
    };

    searchBtn.onclick = () => { void syncIncremental(false); };
    qInp.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); void syncIncremental(false); }
    });

    ctx.openModal(
      "📚 Suno 云端曲库",
      bd,
      [
        {
          label: "关闭",
          primary: true,
          onClick: () => {
            stopDirectorSunoPreview();
            ctx.closeModal();
          },
        },
      ],
      { wide: true, onClose: stopDirectorSunoPreview },
    );

    void syncIncremental(true);
  }

  function renderVoiceStudio(host, ctx) {
    const w = ctx.project;
    const ch = ctx.chapter;
    const voiceAssets = collectVoiceAssets(w, ch);
    if (!localState.selectedVoiceAssetId || !voiceAssets.some((x) => x.asset.id === localState.selectedVoiceAssetId)) {
      localState.selectedVoiceAssetId = voiceAssets.length ? voiceAssets[0].asset.id : "";
    }
    const selEntry = voiceAssets.find((x) => x.asset.id === localState.selectedVoiceAssetId) || null;
    const selAsset = selEntry ? selEntry.asset : null;
    const ap = ctx.state.audioProviders || { voice: [], bgm: [], breezePresets: [] };
    const voiceProviders = Array.isArray(ap.voice) ? ap.voice : [];

    const grid = el("div", "dr-audio-grid");

    // ── 左栏：角色与音色资产 ──
    const left = el("div", "dr-pn dr-bdr");
    const lPh = el("div", "dr-ph");
    lPh.appendChild(el("span", "", `角色与配音资产 (${voiceAssets.length})`));
    const addVB = el("button", "dr-btn xs pri", "+ 新建");
    addVB.type = "button";
    addVB.onclick = () => {
      const a = C().createDefaultAsset({
        kind: "audio",
        name: `配音角色 ${(w.global.assets || []).length + 1}`,
        audioProfile: { role: "voice", provider: "auto", sampleLine: "你好，我是这个角色，这是我的试听台词。" },
      });
      w.global.assets.push(a);
      localState.selectedVoiceAssetId = a.id;
      ctx.saveProject();
      ctx.rerender();
      ctx.notify("已创建配音资产（右键可重命名/删除）", "ok");
    };
    lPh.appendChild(addVB);
    left.appendChild(lPh);

    const lSc = el("div", "dr-scroll");
    lSc.dataset.drScroll = "audio-voice-left";
    if (!voiceAssets.length) {
      lSc.appendChild(el("div", "dr-mu", "暂无角色或配音资产，可点击右上角「+ 新建」添加。"));
    } else {
      voiceAssets.forEach(({ asset, scope }) => {
        const prof = ensureVoiceProfile(asset);
        const item = el("div", "dr-audio-item" + (asset.id === localState.selectedVoiceAssetId ? " on" : ""));
        const top = el("div", "dr-row-nw");
        top.style.justifyContent = "space-between";
        top.appendChild(el("strong", "", asset.name || "未命名"));
        top.appendChild(el("span", "dr-chip", scope === "chapter" ? "本章节" : asset.kind === "character" ? "角色" : "全局"));
        item.appendChild(top);
        const engLabel = (voiceProviders.find((p) => p.id === prof.provider) || {}).label || prof.provider || "自动";
        const sub = el("div", "dr-mu", `${engLabel}${prof.voicePresetId ? ` · ${prof.voicePresetId}` : " · 未绑音色"}`);
        sub.style.fontSize = "11px";
        item.appendChild(sub);
        item.onclick = () => { localState.selectedVoiceAssetId = asset.id; ctx.rerender(); };
        attachAssetContextMenu(item, { asset, scope, ctx, isMusic: false });
        lSc.appendChild(item);
      });
    }
    left.appendChild(lSc);

    // ── 中栏：音色绑定、复刻/设计工坊与试听 ──
    const mid = el("div", "dr-pn dr-bdr");
    const mPh = el("div", "dr-ph");
    mPh.appendChild(el("span", "", selAsset ? `音色工坊 · ${selAsset.name}` : "音色工坊"));
    if (selAsset) {
      const mActs = el("div", "dr-row-nw");
      const mcpB = el("button", "dr-btn xs", "📋 MCP 生成");
      mcpB.type = "button";
      mcpB.onclick = () => showMcpPop("配音 MCP 指令", buildVoiceMcpPrompt(ctx, selAsset), mcpB, ctx.notify);
      const bindBtn = el("button", "dr-btn xs pri", "💾 保存音色绑定");
      bindBtn.type = "button";
      bindBtn.onclick = async () => {
        const prof = ensureVoiceProfile(selAsset);
        if (window.MTDirectorMcp && typeof window.MTDirectorMcp.execute === "function") {
          const r = await window.MTDirectorMcp.execute(
            "voice_bind",
            {
              workId: w.id,
              chapterId: selEntry.scope === "chapter" && ch ? ch.id : undefined,
              assetId: selAsset.id,
              data: {
                scope: selEntry.scope,
                provider: prof.provider,
                model: prof.model || "",
                voicePresetId: prof.voicePresetId || "",
                deepseekVoice: prof.deepseekVoice || "stella",
                speed: Number(prof.speed) || 1.0,
                instruction: prof.instruction || "",
                refAudioPath: prof.refAudioPath || "",
                refText: prof.refText || "",
                voiceMode: prof.voiceMode || "auto",
                sampleLine: prof.sampleLine || "",
                useCloud: !!prof.useCloud,
              },
            },
            { fromUi: true },
          );
          if (r && r.ok !== false) {
            await ctx.reloadCurrentWork();
            ctx.notify(`已保存「${selAsset.name}」音色绑定`, "ok");
            return;
          }
        }
        ctx.saveProject();
        ctx.notify(`已保存「${selAsset.name}」音色绑定`, "ok");
      };
      mActs.append(mcpB, bindBtn);
      mPh.appendChild(mActs);
    }
    mid.appendChild(mPh);

    const mSc = el("div", "dr-scroll dr-col");
    mSc.dataset.drScroll = "audio-voice-mid";
    if (!selAsset) {
      mSc.appendChild(el("div", "dr-mu", "请在左侧选择一个角色或配音资产。"));
    } else {
      const prof = ensureVoiceProfile(selAsset);
      const curProvObj = voiceProviders.find((p) => p.id === prof.provider) || voiceProviders[0] || { id: "auto", models: [] };

      const fRow = el("div", "dr-audio-form-grid");
      const eWrap = el("div", "dr-col-xs");
      eWrap.appendChild(el("div", "dr-lbl", "配音引擎"));
      const eSel = el("select", "dr-select sm");
      (voiceProviders.length ? voiceProviders : [{ id: "auto", label: "自动选择", healthy: true, statusText: "就绪" }]).forEach((p) => {
        const o = el("option", "", `${p.healthy ? "● " : "○ "}${p.label}（${p.statusText || ""}）`);
        o.value = p.id;
        if (prof.provider === p.id) o.selected = true;
        eSel.appendChild(o);
      });
      eSel.onchange = () => {
        prof.provider = eSel.value;
        const pObj = voiceProviders.find((x) => x.id === prof.provider);
        if (pObj && Array.isArray(pObj.models) && pObj.models.length && !pObj.models.includes(prof.model)) prof.model = pObj.models[0];
        else if (!pObj || !Array.isArray(pObj.models) || !pObj.models.length) prof.model = "";
        ctx.saveProject();
        ctx.rerender();
      };
      eWrap.appendChild(eSel);

      const mWrap = el("div", "dr-col-xs");
      mWrap.appendChild(el("div", "dr-lbl", "模型"));
      const mSel = el("select", "dr-select sm");
      const availModels = Array.isArray(curProvObj.models) ? curProvObj.models : [];
      if (!availModels.length) {
        const o = el("option", "", "（引擎默认）"); o.value = ""; mSel.appendChild(o); mSel.disabled = true;
      } else {
        availModels.forEach((mm) => {
          const o = el("option", "", mm); o.value = mm;
          if ((prof.model || availModels[0]) === mm) o.selected = true;
          mSel.appendChild(o);
        });
        if (!prof.model) prof.model = availModels[0];
        mSel.onchange = () => { prof.model = mSel.value; ctx.saveProject(); ctx.rerender(); };
      }
      mWrap.appendChild(mSel);
      fRow.append(eWrap, mWrap);
      mSc.appendChild(fRow);

      const cacheKey = `${prof.provider || "auto"}|${prof.model || ""}`;
      const cached = localState.voiceCache.get(cacheKey);
      const vHeader = el("div", "dr-row-nw");
      vHeader.style.justifyContent = "space-between";
      vHeader.appendChild(el("div", "dr-lbl", "绑定音色 ID / 预设"));
      const refVoiceBtn = el("button", "dr-btn xs", cached && cached.loading ? "加载中…" : "↻ 刷新音色");
      refVoiceBtn.type = "button";
      refVoiceBtn.disabled = !!(cached && cached.loading);
      refVoiceBtn.onclick = () => refreshVoicesFor(prof.provider, prof.model, ctx);
      vHeader.appendChild(refVoiceBtn);
      mSc.appendChild(vHeader);

      const vRow = el("div", "dr-row-nw");
      const vInp = el("input", "dr-input sm");
      vInp.style.flex = "1";
      vInp.placeholder = prof.provider === "deepseek_tts" ? "stella / tide" : "输入或从下拉选择音色 ID…";
      vInp.value = prof.provider === "deepseek_tts" ? (prof.deepseekVoice || "stella") : (prof.voicePresetId || "");
      vInp.oninput = () => {
        if (prof.provider === "deepseek_tts") prof.deepseekVoice = vInp.value.trim() || "stella";
        else prof.voicePresetId = vInp.value.trim();
        ctx.saveProject();
      };
      vRow.appendChild(vInp);

      const voiceList =
        (cached && cached.voices && cached.voices.length)
          ? cached.voices
          : prof.provider === "breeze" && Array.isArray(ap.breezePresets)
            ? ap.breezePresets.map((p) => ({ id: p.id || p.presetId || p.name, name: p.name || p.label || p.id }))
            : prof.provider === "deepseek_tts"
              ? [{ id: "stella", name: "Stella（女声）" }, { id: "tide", name: "Tide（男声）" }]
              : [];
      if (voiceList.length) {
        const vSel = el("select", "dr-select sm");
        vSel.style.maxWidth = "220px";
        const ph = el("option", "", `选择音色 (${voiceList.length})…`); ph.value = ""; vSel.appendChild(ph);
        voiceList.forEach((vv) => {
          const o = el("option", "", `${vv.name || vv.id}${vv.isCustom ? " ★自定义" : ""}`); o.value = vv.id;
          if ((prof.provider === "deepseek_tts" ? prof.deepseekVoice : prof.voicePresetId) === vv.id) o.selected = true;
          vSel.appendChild(o);
        });
        vSel.onchange = () => {
          if (!vSel.value) return;
          if (prof.provider === "deepseek_tts") prof.deepseekVoice = vSel.value;
          else prof.voicePresetId = vSel.value;
          vInp.value = vSel.value;
          ctx.saveProject();
        };
        vRow.appendChild(vSel);
      }
      mSc.appendChild(vRow);
      if (cached && cached.error) mSc.appendChild(el("div", "dr-mu", `⚠ 音色加载提示：${cached.error}`));

      const pRow = el("div", "dr-audio-form-grid");
      const spWrap = el("div", "dr-col-xs");
      spWrap.appendChild(el("div", "dr-lbl", `语速 (${Number(prof.speed || 1).toFixed(2)}×)`));
      const spInp = document.createElement("input");
      spInp.type = "range"; spInp.min = "0.5"; spInp.max = "2"; spInp.step = "0.05";
      spInp.value = String(Number(prof.speed) || 1.0);
      spInp.oninput = () => { prof.speed = Number(spInp.value) || 1.0; ctx.saveProject(); };
      spWrap.appendChild(spInp);
      const clWrap = el("label", "dr-row-nw");
      clWrap.style.cssText = "align-items:center;gap:6px;padding-top:18px;font-size:12px;";
      const clCb = document.createElement("input"); clCb.type = "checkbox"; clCb.checked = !!prof.useCloud;
      clCb.onchange = () => { prof.useCloud = !!clCb.checked; ctx.saveProject(); };
      clWrap.append(clCb, el("span", "", "Breeze 优先云算力"));
      pRow.append(spWrap, clWrap);
      mSc.appendChild(pRow);

      mSc.appendChild(el("div", "dr-lbl", "情感 / 表演语气指令"));
      const instTa = ST() && ST().createAutoTextarea
        ? ST().createAutoTextarea("dr-textarea sm dr-auto-ta", { rows: 2, value: prof.instruction || "", placeholder: "例如：压低声音、语速略缓、带着疲惫与克制的愤怒" })
        : el("textarea", "dr-textarea sm dr-auto-ta");
      instTa.value = prof.instruction || "";
      instTa.oninput = () => { prof.instruction = instTa.value; ctx.saveProject(); };
      mSc.appendChild(instTa);

      mSc.appendChild(el("div", "dr-lbl", "参考音频（Breeze 零样本克隆）"));
      const refRow = el("div", "dr-row-nw");
      const refInp = el("input", "dr-input sm");
      refInp.style.flex = "1";
      refInp.placeholder = "可选：选择 3–10s 干净人声 WAV/MP3…";
      refInp.value = prof.refAudioPath || "";
      refInp.oninput = () => { prof.refAudioPath = refInp.value.trim(); ctx.saveProject(); };
      const pickRefB = el("button", "dr-btn xs", "选择文件");
      pickRefB.type = "button";
      pickRefB.onclick = async () => {
        const pick = await api().directorPickFile({ title: "选择参考音频", filters: [{ name: "Audio", extensions: ["wav", "mp3", "m4a", "flac", "ogg"] }] });
        if (!pick || pick.canceled || !pick.path) return;
        let finalPath = pick.path;
        if (api().directorImportMedia && ctx && ctx.project && ctx.project.id) {
          const imp = await api().directorImportMedia({ projectId: ctx.project.id, srcPath: pick.path, category: "audio" });
          if (!imp || !imp.ok || !imp.path) { ctx.notify((imp && imp.error) || "导入参考音频失败", "err"); return; }
          finalPath = imp.path;
        }
        prof.refAudioPath = finalPath;
        refInp.value = finalPath;
        ctx.saveProject();
      };
      refRow.append(refInp, pickRefB);
      mSc.appendChild(refRow);

      const wsBar = el("div", "dr-row-nw");
      wsBar.style.marginTop = "4px";
      const wsLabel = el("span", "dr-mu", "云端定制音色（百炼 CLI）：");
      const cloneToggleB = el("button", "dr-btn xs" + (localState.workshopMode === "clone" ? " on" : ""), "🧬 声音复刻");
      cloneToggleB.type = "button";
      cloneToggleB.onclick = () => { localState.workshopMode = localState.workshopMode === "clone" ? "" : "clone"; ctx.rerender(); };
      const designToggleB = el("button", "dr-btn xs" + (localState.workshopMode === "design" ? " on" : ""), "✨ 音色设计");
      designToggleB.type = "button";
      designToggleB.onclick = () => { localState.workshopMode = localState.workshopMode === "design" ? "" : "design"; ctx.rerender(); };
      wsBar.append(wsLabel, cloneToggleB, designToggleB);
      mSc.appendChild(wsBar);

      if (localState.workshopMode === "clone") {
        const box = el("div", "dr-audio-workshop");
        const hd = el("div", "dr-row-nw");
        hd.style.justifyContent = "space-between";
        hd.appendChild(el("strong", "", "🧬 百炼声音复刻（持久化表单）"));
        const closeB = el("button", "dr-btn xs", "收起");
        closeB.type = "button";
        closeB.onclick = () => { localState.workshopMode = ""; ctx.rerender(); };
        hd.appendChild(closeB);
        box.appendChild(hd);
        const cfRow = el("div", "dr-row-nw");
        const aInp = el("input", "dr-input sm"); aInp.style.flex = "1";
        aInp.placeholder = "样本音频路径（wav/mp3，10–20s 最佳）…";
        aInp.value = localState.workshopClone.audioPath;
        aInp.oninput = () => { localState.workshopClone.audioPath = aInp.value.trim(); };
        const aPick = el("button", "dr-btn xs", "选文件"); aPick.type = "button";
        aPick.onclick = async () => {
          const pick = await api().directorPickFile({ title: "选择复刻音频样本", filters: [{ name: "Audio", extensions: ["wav", "mp3", "m4a"] }] });
          if (pick && !pick.canceled && pick.path) { localState.workshopClone.audioPath = pick.path; aInp.value = pick.path; }
        };
        cfRow.append(aInp, aPick);
        box.appendChild(cfRow);
        const cpRow = el("div", "dr-row-nw");
        const pInp = el("input", "dr-input sm"); pInp.style.width = "140px"; pInp.placeholder = "前缀（英文字母）";
        pInp.value = localState.workshopClone.prefix;
        pInp.oninput = () => { localState.workshopClone.prefix = pInp.value.trim(); };
        const runClone = el("button", "dr-btn xs pri", localState.busyKey === "clone" ? "复刻中…" : "开始复刻并绑定");
        runClone.type = "button"; runClone.disabled = localState.busyKey === "clone";
        runClone.onclick = async () => {
          if (!localState.workshopClone.audioPath) { ctx.notify("请先选择音频样本", "warn"); return; }
          localState.busyKey = "clone"; ctx.rerender();
          try {
            const r = await E().cloneVoiceViaCli({
              providerId: prof.provider,
              model: localState.workshopClone.model,
              audioPath: localState.workshopClone.audioPath,
              prefix: localState.workshopClone.prefix || "dirvoice",
              language: localState.workshopClone.language,
            });
            if (!r || !r.ok) { ctx.notify((r && r.error) || "声音复刻失败", "err"); return; }
            const vid = r.voiceId || r.id || (r.voice && (r.voice.voice_id || r.voice.id)) || "";
            if (vid) { prof.voicePresetId = vid; ctx.saveProject(); ctx.notify(`复刻成功并已绑定音色：${vid}`, "ok"); }
            else ctx.notify("复刻请求已提交，请刷新音色列表查看", "ok");
            localState.voiceCache.delete(cacheKey);
          } finally { localState.busyKey = ""; ctx.rerender(); }
        };
        cpRow.append(pInp, runClone);
        box.appendChild(cpRow);
        mSc.appendChild(box);
      }

      if (localState.workshopMode === "design") {
        const box = el("div", "dr-audio-workshop");
        const hd = el("div", "dr-row-nw"); hd.style.justifyContent = "space-between";
        hd.appendChild(el("strong", "", "✨ 百炼音色设计（持久化表单）"));
        const closeB = el("button", "dr-btn xs", "收起"); closeB.type = "button";
        closeB.onclick = () => { localState.workshopMode = ""; ctx.rerender(); };
        hd.appendChild(closeB); box.appendChild(hd);
        const dTa = ST() && ST().createAutoTextarea
          ? ST().createAutoTextarea("dr-textarea sm dr-auto-ta", { rows: 2, value: localState.workshopDesign.prompt, placeholder: "描述目标音色：例如 30岁沉稳男中音，略带磁性沙哑" })
          : el("textarea", "dr-textarea sm dr-auto-ta");
        dTa.value = localState.workshopDesign.prompt;
        dTa.oninput = () => { localState.workshopDesign.prompt = dTa.value; };
        box.appendChild(dTa);
        const pvInp = el("input", "dr-input sm"); pvInp.placeholder = "试听文本…";
        pvInp.value = localState.workshopDesign.previewText;
        pvInp.oninput = () => { localState.workshopDesign.previewText = pvInp.value; };
        box.appendChild(pvInp);
        const dpRow = el("div", "dr-row-nw");
        const pInp = el("input", "dr-input sm"); pInp.style.width = "140px"; pInp.placeholder = "前缀（英文字母）";
        pInp.value = localState.workshopDesign.prefix;
        pInp.oninput = () => { localState.workshopDesign.prefix = pInp.value.trim(); };
        const runDesign = el("button", "dr-btn xs pri", localState.busyKey === "design" ? "设计中…" : "生成设计音色并绑定");
        runDesign.type = "button"; runDesign.disabled = localState.busyKey === "design";
        runDesign.onclick = async () => {
          if (!localState.workshopDesign.prompt.trim()) { ctx.notify("请先填写音色描述", "warn"); return; }
          localState.busyKey = "design"; ctx.rerender();
          try {
            const r = await E().designVoiceViaCli({
              providerId: prof.provider,
              model: localState.workshopDesign.model,
              prompt: localState.workshopDesign.prompt,
              previewText: localState.workshopDesign.previewText,
              prefix: localState.workshopDesign.prefix || "dirdesign",
              language: localState.workshopDesign.language,
            });
            if (!r || !r.ok) { ctx.notify((r && r.error) || "音色设计失败", "err"); return; }
            const vid = r.voiceId || r.id || (r.voice && (r.voice.voice_id || r.voice.id)) || "";
            if (vid) { prof.voicePresetId = vid; ctx.saveProject(); ctx.notify(`音色设计成功并已绑定：${vid}`, "ok"); }
            else ctx.notify("音色设计已提交，请刷新音色列表查看", "ok");
            if (r.previewAudioPath) localState.previewAudioMap.set(selAsset.id, r.previewAudioPath);
            localState.voiceCache.delete(cacheKey);
          } finally { localState.busyKey = ""; ctx.rerender(); }
        };
        dpRow.append(pInp, runDesign);
        box.appendChild(dpRow);
        mSc.appendChild(box);
      }

      mSc.appendChild(el("div", "dr-lbl", "试听台词"));
      const sTa = ST() && ST().createAutoTextarea
        ? ST().createAutoTextarea("dr-textarea sm dr-auto-ta", { rows: 3, value: prof.sampleLine || "", placeholder: "输入用于试听的台词文本…" })
        : el("textarea", "dr-textarea sm dr-auto-ta");
      sTa.value = prof.sampleLine || "";
      sTa.oninput = () => { prof.sampleLine = sTa.value; ctx.saveProject(); };
      mSc.appendChild(sTa);

      const actRow = el("div", "dr-row-nw");
      const synthB = el("button", "dr-btn sm pri", localState.busyKey === "preview:" + selAsset.id ? "合成中…" : "🎙 合成试听");
      synthB.type = "button";
      synthB.disabled = localState.busyKey === "preview:" + selAsset.id;
      synthB.onclick = async () => {
        if (!String(prof.sampleLine || "").trim()) { ctx.notify("请先输入试听台词", "warn"); return; }
        localState.busyKey = "preview:" + selAsset.id;
        ctx.rerender();
        try {
          const r = await E().generateDialogueAudio({
            asset: selAsset,
            preferEngine: prof.provider || "auto",
            model: prof.model || "",
            text: prof.sampleLine,
            voiceId: prof.provider === "deepseek_tts" ? prof.deepseekVoice : prof.voicePresetId,
            refAudio: prof.refAudioPath,
            refText: prof.refText,
            instruction: prof.instruction,
            mode: prof.voiceMode,
            speed: prof.speed,
            useCloud: prof.useCloud,
          });
          if (!r || !r.ok || !r.path) { ctx.notify((r && r.error) || "合成试听失败", "err"); return; }
          localState.previewAudioMap.set(selAsset.id, r.path);
          ctx.notify(`试听已就绪（${r.engine || "TTS"}）`, "ok");
        } finally {
          localState.busyKey = "";
          ctx.rerender();
        }
      };
      actRow.appendChild(synthB);
      mSc.appendChild(actRow);

      const pvPath = localState.previewAudioMap.get(selAsset.id) || selAsset.mediaPath || "";
      if (pvPath) mSc.appendChild(createAudioEl(pvPath));
    }
    mid.appendChild(mSc);

    // ── 右栏：章节片段对白批量配音 ──
    const right = el("div", "dr-pn");
    const rPh = el("div", "dr-ph");
    const shotsWithDlg = ((ch && ch.shots) || []).filter((s) => s && ((s.dialogue && s.dialogue.text) || (Array.isArray(s.subShots) && s.subShots.some((ss) => ss.dialogue))));
    rPh.appendChild(el("span", "", `本章节对白片段 (${shotsWithDlg.length})`));
    right.appendChild(rPh);

    const rSc = el("div", "dr-scroll dr-col");
    rSc.dataset.drScroll = "audio-voice-right";
    if (!ch || !(ch.shots || []).length) {
      rSc.appendChild(el("div", "dr-mu", "当前章节暂无片段。"));
    } else if (!shotsWithDlg.length) {
      rSc.appendChild(el("div", "dr-mu", "当前章节片段尚未填写对白文本，可在「分镜与视频生成」中补充台词。"));
    } else {
      shotsWithDlg.forEach((sh) => {
        const card = el("div", "dr-audio-shot-card");
        const hd = el("div", "dr-row-nw");
        hd.style.justifyContent = "space-between";
        hd.appendChild(el("strong", "", `${sh.code} · ${sh.title || ""}`));
        hd.appendChild(el("span", "dr-chip", `${sh.durationSec || 0}s`));
        card.appendChild(hd);
        const dlgText = (sh.dialogue && sh.dialogue.text) || (sh.subShots || []).map((ss) => ss.dialogue).filter(Boolean).join(" / ");
        const speaker = (sh.dialogue && sh.dialogue.speakerName) || "";
        card.appendChild(el("div", "dr-mu", `${speaker ? speaker + "：" : ""}${dlgText}`));
        const audPath = (sh.dialogue && sh.dialogue.audioPath) || "";
        if (audPath) card.appendChild(createAudioEl(audPath));
        const btnRow = el("div", "dr-row-nw");
        const genB = el("button", "dr-btn xs pri", localState.busyKey === "shot:" + sh.id ? "配音中…" : "生成配音");
        genB.type = "button";
        genB.disabled = localState.busyKey === "shot:" + sh.id;
        genB.onclick = async () => {
          localState.busyKey = "shot:" + sh.id;
          ctx.rerender();
          try {
            const r = await window.MTDirectorMcp.execute(
              "generate_shot_tts",
              {
                workId: w.id,
                chapterId: ch.id,
                shotId: sh.id,
                data: { text: dlgText, engine: (selAsset && selAsset.audioProfile && selAsset.audioProfile.provider) || "auto" },
              },
              { fromUi: true },
            );
            if (!r || !r.ok) { ctx.notify((r && r.error) || "片段配音失败", "err"); return; }
            await ctx.reloadCurrentWork();
            ctx.notify(`已生成 ${sh.code} 配音`, "ok");
          } finally { localState.busyKey = ""; ctx.rerender(); }
        };
        btnRow.appendChild(genB);
        if (audPath) {
          const pushB = el("button", "dr-btn xs", "推入 A1");
          pushB.type = "button";
          pushB.onclick = () => pushAudioToNle(ctx, { trackId: "a1", label: `${sh.code} 对白`, path: audPath, durationSec: sh.durationSec || 5 });
          btnRow.appendChild(pushB);
        }
        card.appendChild(btnRow);
        rSc.appendChild(card);
      });
    }
    right.appendChild(rSc);

    grid.append(left, mid, right);
    host.appendChild(grid);
  }

  function renderMusicStudio(host, ctx) {
    const w = ctx.project;
    const ch = ctx.chapter;
    const musicAssets = collectMusicAssets(w, ch);
    if (!localState.selectedMusicAssetId || !musicAssets.some((x) => x.asset.id === localState.selectedMusicAssetId)) {
      localState.selectedMusicAssetId = musicAssets.length ? musicAssets[0].asset.id : "";
    }
    const selEntry = musicAssets.find((x) => x.asset.id === localState.selectedMusicAssetId) || null;
    const selAsset = selEntry ? selEntry.asset : null;
    if (selAsset && localState.lastMusicAssetId !== selAsset.id) {
      syncDraftFromMusicAsset(selAsset);
    }
    const ap = ctx.state.audioProviders || { bgm: [] };
    const bgmProviders = Array.isArray(ap.bgm) ? ap.bgm : [];
    const d = localState.musicDraft;
    const isSunoMode = d.provider === "suno" || d.provider === "auto";
    const saveDraft = () => { if (selAsset) { pushDraftToMusicAsset(selAsset); ctx.saveProject(); } };

    const grid = el("div", "dr-audio-grid");

    // ── 左栏：配乐 / 音效清单 ──
    const left = el("div", "dr-pn dr-bdr");
    const lPh = el("div", "dr-ph");
    lPh.appendChild(el("span", "", `配乐与音效 (${musicAssets.length})`));
    const addMB = el("button", "dr-btn xs pri", "+ 新建");
    addMB.type = "button";
    addMB.onclick = () => {
      const a = C().createDefaultAsset({
        kind: "audio",
        name: `背景配乐 ${(w.global.assets || []).length + 1}`,
        audioProfile: { role: "bgm", provider: "auto", durationSec: 30, instrumental: true, styleTags: "cinematic orchestral tension, warm strings, deep bass" },
      });
      w.global.assets.push(a);
      localState.selectedMusicAssetId = a.id;
      localState.lastMusicAssetId = "";
      ctx.saveProject();
      ctx.rerender();
      ctx.notify("已新建配乐资产（右键可重命名/删除）", "ok");
    };
    lPh.appendChild(addMB);
    left.appendChild(lPh);

    const lSc = el("div", "dr-scroll");
    lSc.dataset.drScroll = "audio-music-left";
    if (!musicAssets.length) {
      lSc.appendChild(el("div", "dr-mu", "暂无配乐/音效资产，可直接点击「+ 新建」或在中间区自由生成。"));
    } else {
      musicAssets.forEach(({ asset, scope }) => {
        const prof = ensureMusicProfile(asset);
        const item = el("div", "dr-audio-item" + (asset.id === localState.selectedMusicAssetId ? " on" : ""));
        const top = el("div", "dr-row-nw");
        top.style.justifyContent = "space-between";
        top.appendChild(el("strong", "", asset.name || "未命名"));
        top.appendChild(el("span", "dr-chip", prof.role === "sfx" ? "SFX" : "BGM"));
        item.appendChild(top);
        const sub = el("div", "dr-mu", `${scope === "chapter" ? "本章节" : "全局"} · ${prof.durationSec || 0}s · ${asset.mediaPath ? "已有成品" : "待生成"}`);
        sub.style.fontSize = "11px";
        item.appendChild(sub);
        item.onclick = () => {
          localState.selectedMusicAssetId = asset.id;
          syncDraftFromMusicAsset(asset);
          ctx.rerender();
        };
        attachAssetContextMenu(item, { asset, scope, ctx, isMusic: true });
        lSc.appendChild(item);
      });
    }
    left.appendChild(lSc);

    // ── 中栏：统一音乐创作台（对齐画布 Suno / ACE-Flash / ACE-Step / YuE2） ──
    const mid = el("div", "dr-pn dr-bdr");
    const mPh = el("div", "dr-ph");
    mPh.appendChild(el("span", "", selAsset ? `音乐制作台 · ${selAsset.name}` : "音乐制作台（自由创作）"));
    const mcpCopyB = el("button", "dr-btn xs", "📋 MCP 生成");
    mcpCopyB.type = "button";
    mcpCopyB.onclick = () => showMcpPop("配乐 MCP 生成指令", buildMusicMcpPrompt(ctx, selAsset), mcpCopyB, ctx.notify);
    const genB = el("button", "dr-btn xs pri", localState.busyKey === "music" ? "生成中…" : "🎼 生成配乐");
    genB.type = "button";
    genB.disabled = localState.busyKey === "music";
    genB.onclick = async () => {
      if (!String(d.styleTags || d.lyrics || "").trim() && !d.instrumental) {
        ctx.notify("请先填写风格标签或歌词", "warn");
        return;
      }
      if (selAsset) {
        pushDraftToMusicAsset(selAsset);
        await ctx.saveProjectNow();
      }
      localState.busyKey = "music";
      ctx.rerender();
      try {
        let r;
        if (selAsset) {
          r = await window.MTDirectorMcp.execute(
            "generate_asset_audio",
            {
              workId: w.id,
              chapterId: selEntry && selEntry.scope === "chapter" && ch ? ch.id : undefined,
              assetId: selAsset.id,
              data: Object.assign({ role: "bgm" }, d),
            },
            { fromUi: true },
          );
        } else {
          r = await window.MTDirectorMcp.execute(
            "generate_bgm",
            {
              workId: w.id,
              chapterId: ch ? ch.id : "",
              data: Object.assign({ preferEngine: d.provider, addToTimeline: false }, d),
            },
            { fromUi: true },
          );
        }
        if (!r || !r.ok) {
          ctx.notify((r && r.error) || "配乐生成失败", "err");
          return;
        }
        if (r.stage === "preview" && Array.isArray(r.tracks) && r.tracks.length) {
          localState.sunoCandidates = r.tracks.concat(localState.sunoCandidates);
          ctx.notify(`已生成 ${r.tracks.length} 首 Suno 候选曲目，请在右侧试听并采纳（免下载积分）`, "ok");
          void refreshSunoQuota(ctx, true);
          return;
        }
        if (Array.isArray(r.tracks) && r.tracks.length) {
          localState.sunoCandidates = r.tracks.concat(localState.sunoCandidates.filter((x) => !r.tracks.some((y) => y.id === x.id)));
        }
        if (r.path) {
          localState.musicTakes.unshift({
            path: r.path,
            label: `${r.engine || d.provider} · ${d.title || "Take"}`,
            role: "take",
            isPrimary: true,
          });
        }
        if (selAsset && r.path) await ctx.reloadCurrentWork();
        ctx.notify(`配乐生成成功（${r.engine || d.provider}）`, "ok");
      } finally {
        localState.busyKey = "";
        ctx.rerender();
      }
    };
    const mActs = el("div", "dr-row-nw");
    mActs.append(mcpCopyB, genB);
    mPh.appendChild(mActs);
    mid.appendChild(mPh);

    const mSc = el("div", "dr-scroll dr-col dr-audio-music-mid");
    mSc.dataset.drScroll = "audio-music-mid";

    // Suno 状态 / 额度 / 曲库条
    if (isSunoMode) {
      if (!localState.sunoQuotaState && !localState.sunoQuotaAutoProbed) {
        const gq = typeof S === "object" && S && S._sunoQuota;
        if (gq && gq.data && Date.now() - (gq.fetchedAt || 0) < 60000) {
          localState.sunoQuotaState = {
            loading: false,
            status: { loggedIn: !!gq.data.loggedIn },
            quota: gq.data,
            fetchedAt: gq.fetchedAt || Date.now(),
          };
        } else {
          localState.sunoQuotaAutoProbed = true;
          setTimeout(() => { void refreshSunoQuota(ctx, false); }, 0);
        }
      }
      const sBar = el("div", "dr-suno-bar");
      sBar.appendChild(el("span", "", formatSunoQuotaSummary(localState.sunoQuotaState)));
      sBar.appendChild(el("div", "dr-spacer", ""));
      const qBtn = el("button", "dr-btn xs", localState.sunoQuotaState && localState.sunoQuotaState.loading ? "查询中…" : "↻ 刷新额度");
      qBtn.type = "button";
      qBtn.onclick = () => void refreshSunoQuota(ctx, true);
      const libBtn = el("button", "dr-btn xs", "📚 Suno 曲库");
      libBtn.type = "button";
      libBtn.onclick = () => void openSunoLibraryModal(ctx, selAsset);
      sBar.append(qBtn, libBtn);
      mSc.appendChild(sBar);
    }

    // 引擎 + 曲目标题
    const row1 = el("div", "dr-audio-form-grid");
    const engW = el("div", "dr-col-xs");
    engW.appendChild(el("div", "dr-lbl", "音乐生成引擎"));
    const engSel = el("select", "dr-select sm");
    (bgmProviders.length ? bgmProviders : [{ id: "auto", label: "自动选择", healthy: false, statusText: "待探测" }]).forEach((p) => {
      const o = el("option", "", `${p.healthy ? "● " : "○ "}${p.label}（${p.statusText || ""}）`);
      o.value = p.id;
      if (d.provider === p.id) o.selected = true;
      engSel.appendChild(o);
    });
    engSel.onchange = () => { d.provider = engSel.value; saveDraft(); ctx.rerender(); };
    engW.appendChild(engSel);

    const titleW = el("div", "dr-col-xs");
    titleW.appendChild(el("div", "dr-lbl", "曲目标题（Title）"));
    const titleInp = el("input", "dr-input sm");
    titleInp.placeholder = "可选，留空自动命名";
    titleInp.value = d.title;
    titleInp.oninput = () => { d.title = titleInp.value; saveDraft(); };
    titleW.appendChild(titleInp);
    row1.append(engW, titleW);
    mSc.appendChild(row1);

    // 基础参数行
    const row2 = el("div", "dr-audio-form-grid-4");
    const durW = el("div", "dr-col-xs");
    durW.appendChild(el("div", "dr-lbl", "时长 (秒·0=自动)"));
    const durInp = el("input", "dr-input sm"); durInp.type = "number"; durInp.min = "0"; durInp.max = "360";
    durInp.value = String(d.durationSec);
    durInp.oninput = () => { d.durationSec = Math.max(0, Math.min(360, Number(durInp.value) || 0)); saveDraft(); };
    durW.appendChild(durInp);

    const fmtW = el("div", "dr-col-xs");
    fmtW.appendChild(el("div", "dr-lbl", "下载/输出格式"));
    const fmtSel = el("select", "dr-select sm");
    ["mp3", "wav"].forEach((f) => { const o = el("option", "", f.toUpperCase()); o.value = f; if (d.format === f) o.selected = true; fmtSel.appendChild(o); });
    fmtSel.onchange = () => { d.format = fmtSel.value; saveDraft(); };
    fmtW.appendChild(fmtSel);

    const genW = el("div", "dr-col-xs");
    genW.appendChild(el("div", "dr-lbl", "人声性别"));
    const genSel = el("select", "dr-select sm");
    [["", "自动"], ["m", "男声"], ["f", "女声"]].forEach(([v, lbl]) => { const o = el("option", "", lbl); o.value = v; if (d.vocalGender === v) o.selected = true; genSel.appendChild(o); });
    genSel.disabled = !!d.instrumental;
    genSel.onchange = () => { d.vocalGender = genSel.value; saveDraft(); };
    genW.appendChild(genSel);

    const instW = el("label", "dr-row-nw");
    instW.style.cssText = "align-items:center;gap:6px;padding-top:18px;font-size:12px;";
    const instCb = document.createElement("input"); instCb.type = "checkbox"; instCb.checked = !!d.instrumental;
    instCb.onchange = () => { d.instrumental = !!instCb.checked; saveDraft(); ctx.rerender(); };
    instW.append(instCb, el("span", "", "纯器乐"));
    row2.append(durW, fmtW, genW, instW);
    mSc.appendChild(row2);

    // 风格描述 + 快捷风格标签（对齐画布 Suno 节点）
    mSc.appendChild(el("div", "dr-lbl", "风格标签 / 编曲描述（Styles）"));
    const styleTa = createResizableMusicTextarea("style", {
      cls: "dr-textarea sm dr-music-ta",
      rows: 3,
      minHeight: 68,
      value: d.styleTags,
      placeholder: "例如：cinematic orchestral, tense pulsing strings, deep taiko drums, 110 BPM, dark sci-fi atmosphere",
      onInput: () => { d.styleTags = styleTa.value; saveDraft(); },
    });
    mSc.appendChild(styleTa);

    const chipBar = el("div", "dr-style-chips");
    SUNO_QUICK_STYLES.forEach((st) => {
      const chBtn = el("button", "dr-style-chip", `+ ${st}`);
      chBtn.type = "button";
      chBtn.onclick = () => {
        const cur = String(d.styleTags || "").trim();
        if (!cur.toLowerCase().includes(st.toLowerCase())) {
          d.styleTags = cur ? `${cur}, ${st}` : st;
          styleTa.value = d.styleTags;
          saveDraft();
        }
      };
      chipBar.appendChild(chBtn);
    });
    mSc.appendChild(chipBar);

    // 歌词 / 结构提示（独立可下拉增高，不与上方风格框挤压共用空间）
    mSc.appendChild(el("div", "dr-lbl", d.instrumental ? "编曲 / 段落结构提示（Lyrics · 纯音乐模式可选）" : "歌词（Lyrics · 支持 [Verse] / [Chorus]）"));
    const lyrTa = createResizableMusicTextarea("lyrics", {
      cls: "dr-textarea sm dr-music-ta dr-lyrics-ta",
      rows: 7,
      minHeight: 150,
      value: d.lyrics,
      placeholder: d.instrumental ? "例如：[Intro] low drone -> [Build] taiko -> [Drop] full brass" : "[Verse]\n...\n[Chorus]\n...",
      onInput: () => { d.lyrics = lyrTa.value; saveDraft(); },
    });
    mSc.appendChild(lyrTa);

    // 排除风格（Exclude Styles / Negative Tags，始终可见）
    mSc.appendChild(el("div", "dr-lbl", "排除风格（Exclude Styles / Negative Tags）"));
    const negTa = createResizableMusicTextarea("neg", {
      cls: "dr-textarea sm dr-music-ta",
      rows: 2,
      minHeight: 48,
      value: d.negativeTags,
      placeholder: "例如：heavy metal, screaming, vocals, distortion",
      onInput: () => { d.negativeTags = negTa.value; saveDraft(); },
    });
    mSc.appendChild(negTa);

    // Suno 高级创作参数
    if (isSunoMode) {
      const sunoBox = el("div", "dr-audio-workshop");
      sunoBox.appendChild(el("strong", "", "Suno 高级创作参数"));
      const smRow = el("div", "dr-audio-form-grid");
      const smW = el("div", "dr-col-xs");
      smW.appendChild(el("div", "dr-lbl", "Suno 模型"));
      const smSel = el("select", "dr-select sm");
      const defO = el("option", "", "默认最新模型"); defO.value = ""; smSel.appendChild(defO);
      getSunoModelOptions().forEach((mm) => {
        const o = el("option", "", mm); o.value = mm; if (d.sunoModel === mm) o.selected = true; smSel.appendChild(o);
      });
      smSel.onchange = () => { d.sunoModel = smSel.value; saveDraft(); };
      smW.appendChild(smSel);
      const pvW = el("label", "dr-row-nw");
      pvW.style.cssText = "align-items:center;gap:6px;padding-top:18px;font-size:12px;";
      const pvCb = document.createElement("input"); pvCb.type = "checkbox"; pvCb.checked = d.previewFirst !== false;
      pvCb.onchange = () => { d.previewFirst = !!pvCb.checked; saveDraft(); };
      pvW.append(pvCb, el("span", "", "先试听再采纳（免下载积分）"));
      smRow.append(smW, pvW);
      sunoBox.appendChild(smRow);

      const slRow = el("div", "dr-audio-form-grid");
      const mkSlider = (labelText, key) => {
        const wrap = el("div", "dr-suno-slider-wrap");
        const hd = el("div", "dr-suno-slider-hd");
        hd.appendChild(el("span", "", labelText));
        const valSpan = el("span", "", `${Math.round(Number(d[key]) || 50)}%`);
        hd.appendChild(valSpan);
        const sl = document.createElement("input");
        sl.type = "range"; sl.min = "0"; sl.max = "100"; sl.step = "5";
        sl.value = String(Math.round(Number(d[key]) || 50));
        sl.oninput = () => { d[key] = Number(sl.value); valSpan.textContent = `${sl.value}%`; saveDraft(); };
        wrap.append(hd, sl);
        return wrap;
      };
      slRow.append(mkSlider("创意怪诞度（Weirdness）", "weirdness"), mkSlider("风格权重（Style Influence）", "styleWeight"));
      sunoBox.appendChild(slRow);
      mSc.appendChild(sunoBox);
    }

    // ACE-Flash 专属参数
    if (d.provider === "ace_flash") {
      const afBox = el("div", "dr-audio-workshop");
      afBox.appendChild(el("strong", "", "ACE Music V1 Flash 参数"));
      const afRow = el("div", "dr-audio-form-grid");
      const lvW = el("div", "dr-col-xs");
      lvW.appendChild(el("div", "dr-lbl", "低显存模式"));
      const lvSel = el("select", "dr-select sm");
      [["off", "关闭（~11GB 常驻）"], ["on", "开启（~7.5GB 卸载）"]].forEach(([v, lbl]) => {
        const o = el("option", "", lbl); o.value = v; if (d.lowVram === v) o.selected = true; lvSel.appendChild(o);
      });
      lvSel.onchange = () => { d.lowVram = lvSel.value; saveDraft(); };
      lvW.appendChild(lvSel);
      const stW = el("div", "dr-col-xs");
      stW.appendChild(el("div", "dr-lbl", "采样步数 (0=默认) / 种子 (-1随机)"));
      const ssRow = el("div", "dr-row-nw");
      const stI = el("input", "dr-input sm"); stI.type = "number"; stI.min = "0"; stI.max = "200"; stI.value = String(d.steps || 0); stI.oninput = () => { d.steps = Number(stI.value) || 0; saveDraft(); };
      const sdI = el("input", "dr-input sm"); sdI.type = "number"; sdI.min = "-1"; sdI.value = String(d.seed ?? -1); sdI.oninput = () => { d.seed = Number(sdI.value); saveDraft(); };
      ssRow.append(stI, sdI);
      stW.appendChild(ssRow);
      afRow.append(lvW, stW);
      afBox.appendChild(afRow);
      afBox.appendChild(el("div", "dr-lbl", "ABC 乐谱引导（可选）"));
      const abcTa = el("textarea", "dr-textarea sm"); abcTa.rows = 2; abcTa.placeholder = "X:1 / T:... / K:C ..."; abcTa.value = d.abc || "";
      abcTa.oninput = () => { d.abc = abcTa.value; saveDraft(); };
      afBox.appendChild(abcTa);
      mSc.appendChild(afBox);
    }

    // ACE-Step 1.5 专属参数
    if (d.provider === "ace_step") {
      const asBox = el("div", "dr-audio-workshop");
      asBox.appendChild(el("strong", "", "ACE-Step 1.5 参数"));
      const taskRow = el("div", "dr-audio-form-grid");
      const tW = el("div", "dr-col-xs");
      tW.appendChild(el("div", "dr-lbl", "任务模式"));
      const tSel = el("select", "dr-select sm");
      [["text2music", "文生音乐"], ["cover", "翻唱"], ["remix", "混音"], ["repaint", "局部重绘"], ["extract", "提轨"], ["complete", "续写"]].forEach(([v, lbl]) => {
        const o = el("option", "", lbl); o.value = v; if (d.taskType === v) o.selected = true; tSel.appendChild(o);
      });
      tSel.onchange = () => { d.taskType = tSel.value; saveDraft(); ctx.rerender(); };
      tW.appendChild(tSel);
      const srcW = el("div", "dr-col-xs");
      srcW.appendChild(el("div", "dr-lbl", "源音频（翻唱/混音/重绘）"));
      const srcRow = el("div", "dr-row-nw");
      const srcInp = el("input", "dr-input sm"); srcInp.style.flex = "1"; srcInp.value = d.sourceAudioPath || "";
      srcInp.oninput = () => { d.sourceAudioPath = srcInp.value.trim(); saveDraft(); };
      const pickS = el("button", "dr-btn xs", "选择"); pickS.type = "button";
      pickS.onclick = async () => {
        const pick = await api().directorPickFile({ title: "选择源音频", filters: [{ name: "Audio", extensions: ["wav", "mp3", "m4a", "flac"] }] });
        if (!pick || pick.canceled || !pick.path) return;
        let finalPath = pick.path;
        if (api().directorImportMedia && ctx && ctx.project && ctx.project.id) {
          const imp = await api().directorImportMedia({ projectId: ctx.project.id, srcPath: pick.path, category: "audio" });
          if (!imp || !imp.ok || !imp.path) { ctx.notify((imp && imp.error) || "导入源音频失败", "err"); return; }
          finalPath = imp.path;
        }
        d.sourceAudioPath = finalPath;
        srcInp.value = finalPath;
        saveDraft();
      };
      srcRow.append(srcInp, pickS); srcW.appendChild(srcRow);
      taskRow.append(tW, srcW);
      asBox.appendChild(taskRow);
      if (d.taskType === "text2music") {
        const thRow = el("label", "dr-row-nw");
        thRow.style.cssText = "align-items:center;gap:6px;font-size:12px;";
        const thCb = document.createElement("input"); thCb.type = "checkbox"; thCb.checked = !!d.think;
        thCb.onchange = () => { d.think = !!thCb.checked; saveDraft(); };
        thRow.append(thCb, el("span", "", "启用 5Hz LM 规划（think）"));
        asBox.appendChild(thRow);
      }
      if (d.taskType === "repaint") {
        const rpRow = el("div", "dr-audio-form-grid");
        const rsI = el("input", "dr-input sm"); rsI.type = "number"; rsI.step = "0.5"; rsI.min = "0"; rsI.value = String(d.repaintStart || 0); rsI.oninput = () => { d.repaintStart = Number(rsI.value) || 0; saveDraft(); };
        const reI = el("input", "dr-input sm"); reI.type = "number"; reI.step = "0.5"; reI.min = "0"; reI.value = String(d.repaintEnd || 0); reI.oninput = () => { d.repaintEnd = Number(reI.value) || 0; saveDraft(); };
        const rsW = el("div", "dr-col-xs"); rsW.append(el("div", "dr-lbl", "重绘起始（秒）"), rsI);
        const reW = el("div", "dr-col-xs"); reW.append(el("div", "dr-lbl", "重绘结束（秒）"), reI);
        rpRow.append(rsW, reW);
        asBox.appendChild(rpRow);
      }
      const pRow = el("div", "dr-audio-form-grid-4");
      const mkNum = (lbl, key, step = "1", min = "0") => {
        const w0 = el("div", "dr-col-xs"); w0.appendChild(el("div", "dr-lbl", lbl));
        const i = el("input", "dr-input sm"); i.type = "number"; i.step = step; i.min = min; i.value = String(d[key] ?? 0);
        i.oninput = () => { d[key] = Number(i.value); saveDraft(); };
        w0.appendChild(i); return w0;
      };
      pRow.append(mkNum("步数 (0=默认)", "steps"), mkNum("CFG (0=默认)", "cfgScale", "0.1"), mkNum("种子 (-1随机)", "seed", "1", "-1"));
      asBox.appendChild(pRow);
      mSc.appendChild(asBox);
    }

    // YuE2 专属参数
    if (d.provider === "yue2") {
      const yBox = el("div", "dr-audio-workshop");
      yBox.appendChild(el("strong", "", "YuE2 高级参数"));
      const yRow1 = el("div", "dr-audio-form-grid");
      const cotW = el("div", "dr-col-xs"); cotW.appendChild(el("div", "dr-lbl", "思维链档位（CoT）"));
      const cotSel = el("select", "dr-select sm");
      [["full", "full（完整思维链）"], ["melody", "melody（旋律引导）"], ["off", "off（关思维链）"]].forEach(([v, lbl]) => {
        const o = el("option", "", lbl); o.value = v; if (d.cot === v) o.selected = true; cotSel.appendChild(o);
      });
      cotSel.onchange = () => { d.cot = cotSel.value; saveDraft(); };
      cotW.appendChild(cotSel);
      const flags = el("div", "dr-row-nw");
      flags.style.cssText = "align-items:center;gap:12px;padding-top:18px;font-size:12px;";
      const offL = el("label", "dr-row-nw"); const offCb = document.createElement("input"); offCb.type = "checkbox"; offCb.checked = d.offload !== false;
      offCb.onchange = () => { d.offload = !!offCb.checked; saveDraft(); }; offL.append(offCb, el("span", "", "CPU offload"));
      const clL = el("label", "dr-row-nw"); const clCb = document.createElement("input"); clCb.type = "checkbox"; clCb.checked = !!d.useCloud;
      clCb.onchange = () => { d.useCloud = !!clCb.checked; saveDraft(); }; clL.append(clCb, el("span", "", "云算力"));
      flags.append(offL, clL);
      yRow1.append(cotW, flags);
      yBox.appendChild(yRow1);
      const yRow2 = el("div", "dr-audio-form-grid-4");
      const mkNum = (lbl, key, step = "0.1", min = "0") => {
        const w0 = el("div", "dr-col-xs"); w0.appendChild(el("div", "dr-lbl", lbl));
        const i = el("input", "dr-input sm"); i.type = "number"; i.step = step; i.min = min; i.value = String(d[key] ?? 0);
        i.oninput = () => { d[key] = Number(i.value); saveDraft(); };
        w0.appendChild(i); return w0;
      };
      yRow2.append(mkNum("CFG", "cfgScale"), mkNum("ODE 步数", "odeSteps", "1"), mkNum("温度", "temperature"), mkNum("topP", "topP", "0.05"));
      yBox.appendChild(yRow2);
      const yRow3 = el("div", "dr-audio-form-grid-4");
      yRow3.append(mkNum("topK", "topK", "1"), mkNum("重复惩罚", "repetitionPenalty", "0.05"), mkNum("种子 (-1随机)", "seed", "1", "-1"));
      yBox.appendChild(yRow3);
      yBox.appendChild(el("div", "dr-lbl", "ABC 乐谱引导（可选，需思维链 ≠ off）"));
      const abcTa = el("textarea", "dr-textarea sm"); abcTa.rows = 2; abcTa.placeholder = "X:1 / T:... / K:C ..."; abcTa.value = d.abc || "";
      abcTa.oninput = () => { d.abc = abcTa.value; saveDraft(); };
      yBox.appendChild(abcTa);
      mSc.appendChild(yBox);
    }

    mid.appendChild(mSc);

    // ── 右栏：Suno 候选曲目 + 本地配乐多 Take 版本 ──
    const right = el("div", "dr-pn");
    const rPh = el("div", "dr-ph");
    const totalCnt = localState.sunoCandidates.length + localState.musicTakes.length;
    rPh.appendChild(el("span", "", `候选曲目与版本 (${totalCnt})`));
    right.appendChild(rPh);

    const rSc = el("div", "dr-scroll dr-col");
    rSc.dataset.drScroll = "audio-music-right";

    if (localState.sunoCandidates.length) {
      rSc.appendChild(el("div", "dr-lbl", `Suno 候选 (${localState.sunoCandidates.length})`));
      localState.sunoCandidates.forEach((tr) => {
        const card = el("div", "dr-audio-shot-card");
        const top = el("div", "dr-suno-cand-top");
        const coverSrc = tr.coverProxyUrl || tr.imageUrl || "";
        if (coverSrc) {
          const img = document.createElement("img");
          img.className = "dr-suno-cover";
          img.src = coverSrc;
          img.loading = "lazy";
          img.onerror = () => { img.style.display = "none"; };
          top.appendChild(img);
        }
        const meta = el("div", "dr-col-xs");
        meta.style.flex = "1";
        const nmRow = el("div", "dr-row-nw");
        nmRow.style.justifyContent = "space-between";
        nmRow.appendChild(el("strong", "", tr.title || "Suno 曲目"));
        if (tr.downloaded) nmRow.appendChild(el("span", "dr-suno-unlocked", "已解锁"));
        meta.appendChild(nmRow);
        meta.appendChild(el("span", "dr-mu", [tr.duration ? `${Math.round(Number(tr.duration))}s` : "", tr.model || "", tr.tags || ""].filter(Boolean).join(" · ")));
        top.appendChild(meta);
        card.appendChild(top);

        const pvUrl = localState.sunoPreviewUrlMap.get(tr.id);
        if (pvUrl && localState.sunoPlayingTrackId === tr.id) {
          card.appendChild(createAudioEl(pvUrl));
        }

        const acts = el("div", "dr-row");
        const pvBtn = el("button", "dr-btn xs", "▶ 试听");
        pvBtn.type = "button";
        pvBtn.onclick = async () => {
          const raw = tr.streamUrl || tr.audioUrl || "";
          let url = raw;
          if (raw && api().sunoMcpPreviewUrl) {
            const pr = await api().sunoMcpPreviewUrl({ url: raw }).catch(() => null);
            if (pr && pr.url) url = pr.url;
          }
          if (!url) { ctx.notify("暂无在线试听链接", "warn"); return; }
          localState.sunoPreviewUrlMap.set(tr.id, url);
          localState.sunoPlayingTrackId = tr.id;
          ctx.rerender();
        };
        acts.appendChild(pvBtn);
        const detB = el("button", "dr-btn xs", "详情");
        detB.type = "button";
        detB.onclick = () => openSunoTrackDetailModal(ctx, selAsset, tr);
        acts.appendChild(detB);
        if (tr.songUrl) {
          const webB = el("button", "dr-btn xs", "网页");
          webB.type = "button";
          webB.onclick = () => { if (api().openExternal) api().openExternal(tr.songUrl); };
          acts.appendChild(webB);
        }
        const mp3B = el("button", "dr-btn xs" + (tr.downloaded ? " is-unlocked" : " pri"), localState.busyKey === `adopt:${tr.id}:mp3` ? "下载中…" : "采纳 MP3");
        mp3B.type = "button";
        mp3B.title = tr.downloaded ? "已解锁 · 免费重新下载 MP3" : "未解锁 · 下载将消耗 1 个下载额度";
        mp3B.onclick = () => void adoptSunoTrack(ctx, selAsset, tr, "mp3");
        const wavB = el("button", "dr-btn xs", localState.busyKey === `adopt:${tr.id}:wav` ? "下载中…" : "采纳 WAV");
        wavB.type = "button";
        wavB.title = tr.downloaded ? "已解锁 · 免费重新下载 WAV" : "未解锁 · 下载将消耗 1 个下载额度";
        wavB.onclick = () => void adoptSunoTrack(ctx, selAsset, tr, "wav");
        const extB = el("button", "dr-btn xs", "↪ 续写");
        extB.type = "button";
        extB.onclick = () => openSunoExtendModal(ctx, selAsset, tr);
        acts.append(mp3B, wavB, extB);
        card.appendChild(acts);
        rSc.appendChild(card);
      });
    }

    if (localState.musicTakes.length) {
      rSc.appendChild(el("div", "dr-lbl", `本地已落盘版本 (${localState.musicTakes.length})`));
      localState.musicTakes.forEach((tk, idx) => {
        const card = el("div", "dr-audio-shot-card");
        const hd = el("div", "dr-row-nw");
        hd.style.justifyContent = "space-between";
        hd.appendChild(el("strong", "", tk.label || `Take ${idx + 1}`));
        if (tk.isPrimary) hd.appendChild(el("span", "dr-chip ok", "主版本"));
        card.appendChild(hd);
        card.appendChild(createAudioEl(tk.path));
        const btnRow = el("div", "dr-row-nw");
        const pushB = el("button", "dr-btn xs pri", "推入 A3");
        pushB.type = "button";
        pushB.onclick = () => pushAudioToNle(ctx, { trackId: "a3", label: tk.label || d.title || "配乐 BGM", path: tk.path, durationSec: d.durationSec || 30 });
        btnRow.appendChild(pushB);
        if (selAsset && !tk.isPrimary) {
          const priB = el("button", "dr-btn xs", "设为主版本");
          priB.type = "button";
          priB.onclick = () => {
            selAsset.mediaPath = tk.path;
            localState.musicTakes.forEach((x) => { x.isPrimary = x.path === tk.path; });
            ctx.saveProject();
            ctx.rerender();
            ctx.notify("已设为主配乐版本", "ok");
          };
          btnRow.appendChild(priB);
        }
        card.appendChild(btnRow);
        card.addEventListener("contextmenu", (ev) => {
          if (!ST() || typeof ST().openContextMenu !== "function") return;
          ST().openContextMenu(
            ev,
            [
              { header: tk.label || `Take ${idx + 1}` },
              { label: "推入剪辑台 A3", onClick: () => pushAudioToNle(ctx, { trackId: "a3", label: tk.label || d.title || "配乐 BGM", path: tk.path, durationSec: d.durationSec || 30 }) },
              selAsset && !tk.isPrimary ? {
                label: "设为主版本",
                onClick: () => {
                  selAsset.mediaPath = tk.path;
                  localState.musicTakes.forEach((x) => { x.isPrimary = x.path === tk.path; });
                  ctx.saveProject();
                  ctx.rerender();
                },
              } : null,
              {
                label: "复制路径",
                onClick: () => {
                  if (typeof appClipboardWrite === "function") appClipboardWrite(tk.path);
                  ctx.notify("已复制音频路径", "ok");
                },
              },
              { sep: true },
              {
                label: "删除此版本",
                danger: true,
                onClick: () => {
                  localState.musicTakes.splice(idx, 1);
                  if (selAsset && Array.isArray(selAsset.refGallery)) {
                    selAsset.refGallery = selAsset.refGallery.filter((r) => r && r.path !== tk.path);
                    if (selAsset.mediaPath === tk.path) selAsset.mediaPath = (localState.musicTakes[0] && localState.musicTakes[0].path) || "";
                  }
                  ctx.saveProject();
                  ctx.rerender();
                  ctx.notify("已移除该音频版本", "ok");
                },
              },
            ],
            { anchorEl: card },
          );
        });
        rSc.appendChild(card);
      });
    }

    if (!totalCnt) {
      rSc.appendChild(el("div", "dr-mu", "暂无候选曲目或已生成版本。在中间点击「🎼 生成配乐」即可试听并推入剪辑台 A3 轨。"));
    }
    right.appendChild(rSc);

    grid.append(left, mid, right);
    host.appendChild(grid);
  }

  function renderAudioStudioView(body, ctx) {
    body.style.gridTemplateColumns = "minmax(0, 1fr)";
    const wrap = el("div", "dr-audio-studio");
    const mode = ctx.state.audioStudioTab === "music" ? "music" : "voice";

    const bar = el("div", "dr-audio-bar");
    const seg = el("div", "dr-seg");
    [
      ["voice", "🎙 配音制作台"],
      ["music", "🎼 音乐制作台"],
    ].forEach(([id, lbl]) => {
      const b = el("button", mode === id ? "on" : "", lbl);
      b.type = "button";
      b.onclick = () => {
        ctx.state.audioStudioTab = id;
        ctx.rerender();
      };
      seg.appendChild(b);
    });
    bar.appendChild(seg);
    const refBtn = el("button", "dr-btn xs", "↻ 探测音频引擎");
    refBtn.type = "button";
    refBtn.onclick = async () => {
      await ctx.refreshBackends();
      if (mode === "music") void refreshSunoQuota(ctx, true);
      ctx.notify("已刷新音频引擎状态", "ok");
    };
    bar.appendChild(el("div", "dr-spacer", ""));
    bar.appendChild(refBtn);
    wrap.appendChild(bar);

    const content = el("div", "dr-audio-body");
    if (mode === "music") renderMusicStudio(content, ctx);
    else renderVoiceStudio(content, ctx);
    wrap.appendChild(content);

    body.appendChild(wrap);
  }

  window.MTDirectorAudio = {
    renderAudioStudioView,
    refreshVoicesFor,
    refreshSunoQuota,
    SUNO_QUICK_STYLES,
  };
})();
