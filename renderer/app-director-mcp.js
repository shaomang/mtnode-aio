"use strict";
/* ============================================================================
 * renderer/app-director-mcp.js — 导演台统一 MCP & DSH Agent 执行桥
 * ----------------------------------------------------------------------------
 * DSH Agent（mtnode_director）与外部 MCP Server 共用本模块。
 * 持久化 / CRUD / 校验 / 时间轴 / FFmpeg 渲染 / NLE 导出 → 主进程 director:agentOp
 * 模型枚举 / 生成 / 质检 / 画布同步 → 复用 MTDirectorEngine（真实视频/图像/音频节点内核）
 * 严格遵循 ms2308 管理员门禁。
 * ========================================================================== */
(function () {
  const C = () => window.MTDirectorCore;
  const E = () => window.MTDirectorEngine;
  const api = () => window.api || {};

  const GEN_ACTIONS = new Set([
    "list_engines",
    "audio_studio_get",
    "voice_list",
    "voice_bind",
    "voice_clone",
    "voice_design",
    "music_suno_action",
    "generate_target_prompt",
    "generate_asset_image",
    "generate_asset_audio",
    "generate_shot_image",
    "generate_shot_video",
    "postprocess_take",
    "generate_shot_tts",
    "generate_bgm",
    "qa_take",
    "canvas_sync",
    "previz_render",
    "refresh_ui",
  ]);

  const LOCAL_IMAGE_ENGINES = new Set(["flux3klein", "qwenimage", "krea2", "mossimage"]);

  function isLocalEngineId(id) {
    const s = String(id || "").toLowerCase();
    return s.startsWith("local:") || LOCAL_IMAGE_ENGINES.has(s) || s === "h3" || s === "local_h3";
  }

  function hasReadyCloudTtsProvider() {
    try {
      const cfg = (typeof S !== "undefined" && S && S.config) || {};
      const list = Array.isArray(cfg.providers) ? cfg.providers : [];
      return list.some((p) => {
        if (!p || !p.id) return false;
        const t = String(p.type || "").toLowerCase();
        const isShared = t.startsWith("tts_") || t === "video_bailian_mcp" || t === "video_minimax_mcp" || (t === "video_jimeng_mcp" && String(p.videoChannel || "").toLowerCase() === "ark_cli");
        if (!isShared) return false;
        return !!(String(p.apiKey || "").trim() || p.isRelay || p.mcpAuthed || (p.acctCache && p.acctCache.loggedIn && !p.acctCache.expired));
      });
    } catch (_) {
      return false;
    }
  }

  function hasSunoLoggedIn() {
    try {
      const cfg = (typeof S !== "undefined" && S && S.config) || {};
      const list = Array.isArray(cfg.providers) ? cfg.providers : [];
      return list.some((p) => p && String(p.type || "").toLowerCase() === "music_suno_mcp" && (p.mcpAuthed || (p.acctCache && p.acctCache.loggedIn && !p.acctCache.expired)));
    } catch (_) {
      return false;
    }
  }

  /**
   * 评估导演台 MCP 动作是否会产生云端 / 额度 / 共享算力开销。
   * 返回 { paid: false } 或 { paid: true, title, costSource, summary }。
   */
  function assessPaidDirectorOp(action, rawParams, work) {
    const act = String(action || "").trim();
    const p = rawParams && typeof rawParams === "object" ? rawParams : {};
    const d = p.data && typeof p.data === "object" ? p.data : {};

    const FREE_ACTIONS = new Set([
      "list_engines", "audio_studio_get", "voice_list", "voice_bind",
      "canvas_sync", "previz_render", "refresh_ui",
    ]);
    if (FREE_ACTIONS.has(act)) return { paid: false };

    if (act === "music_suno_action") {
      const subOp = String(d.op || "").toLowerCase();
      if (subOp === "adopt" || subOp === "download") {
        return {
          paid: true,
          title: "MCP 下载采纳 Suno 曲目确认",
          costSource: "Suno 官方 MCP 下载额度",
          summary: `将采纳并下载 Suno 曲目「${(d.track && d.track.title) || d.title || d.trackId || ""}」（${String(d.format || "mp3").toUpperCase()}），未解锁曲目将消耗下载额度。`,
        };
      }
      if (subOp === "extend") {
        return {
          paid: true,
          title: "MCP 续写 Suno 曲目确认",
          costSource: "Suno 官方 MCP 积分",
          summary: `将基于「${(d.track && d.track.title) || d.continueClipId || ""}」向后续写新曲目，将消耗 Suno 积分。`,
        };
      }
      return { paid: false };
    }
    if (act === "voice_clone") {
      return {
        paid: true,
        title: "MCP 云端声音复刻确认",
        costSource: String(d.providerId || d.provider || "阿里云百炼 CLI"),
        summary: `将调用云端声音复刻接口创建自定义音色（前缀：${d.prefix || "dirvoice"}，模型：${d.model || "cosyvoice-v3.5-flash"}）。`,
      };
    }
    if (act === "voice_design") {
      return {
        paid: true,
        title: "MCP 云端音色设计确认",
        costSource: String(d.providerId || d.provider || "阿里云百炼 CLI"),
        summary: `将调用云端音色设计接口生成新音色（前缀：${d.prefix || "dirdesign"}，模型：${d.model || "qwen-audio-3.1-tts-next"}）。`,
      };
    }
    if (act === "generate_target_prompt") {
      return {
        paid: true,
        title: "MCP 提示词 AI 改写确认",
        costSource: "云端文本模型 API",
        summary: `将调用配置的文本模型生成面向「${d.targetId || "目标品牌"}」的提示词。`,
      };
    }
    if (act === "qa_take") {
      return {
        paid: true,
        title: "MCP 视觉质检（VLM）确认",
        costSource: "云端视觉模型 API",
        summary: `将调用配置的视觉模型对片段 Take 进行质量打分与问题检视。`,
      };
    }
    if (act === "postprocess_take") {
      if (d.useCloud === true) {
        return {
          paid: true,
          title: "MCP 云端算力后处理确认",
          costSource: "共享云端算力",
          summary: `将提交视频后处理任务（${d.opKind || "upscale_and_interp"}）至共享云端算力执行。`,
        };
      }
      return { paid: false };
    }
    if (act === "generate_shot_image" || act === "generate_asset_image") {
      const engId = String(d.imageEngineId || (work && work.look && work.look.defaultImageEngineId) || "");
      const useCloud = !!d.useCloudCompute;
      if (!useCloud && isLocalEngineId(engId)) return { paid: false };
      return {
        paid: true,
        title: act === "generate_shot_image" ? "MCP 生成分镜首帧图确认" : "MCP 生成素材参考图确认",
        costSource: useCloud ? "共享云端算力" : (engId || "云端图像 API / 默认引擎"),
        summary: `将为 ${act === "generate_shot_image" ? `片段 ${p.shotId || ""}` : `素材 ${p.assetId || d.assetId || ""}`} 调用生图服务，可能产生云端费用或算力消耗。`,
      };
    }
    if (act === "generate_shot_video") {
      let vn = Object.assign({}, (d.videoNode && typeof d.videoNode === "object") ? d.videoNode : {});
      if (work && p.shotId && C() && typeof C().findShot === "function") {
        const found = C().findShot(work, p.shotId);
        if (found && found.shot && found.shot.videoNode) {
          vn = Object.assign({}, found.shot.videoNode, vn);
        }
      }
      const engType = String(vn.engineType || "").toLowerCase();
      const useCloud = !!(vn.useCloudCompute || d.useCloudCompute || engType === "cloud_compute");
      if (engType === "local_h3" && !useCloud) return { paid: false };
      return {
        paid: true,
        title: "MCP 生成视频确认",
        costSource: useCloud ? "共享云端算力" : (vn.model || vn.providerId || "云端视频 API / MCP 平台"),
        summary: `将为片段 ${p.shotId || ""} 提交视频生成任务（${Number(vn.duration || d.duration || 5)}s），将消耗平台点数或 API 余额。`,
      };
    }
    if (act === "generate_shot_tts") {
      const eng = String(d.engine || d.provider || "auto").toLowerCase();
      if ((eng === "breeze" && !d.useCloud) || eng === "mosstts") return { paid: false };
      if (eng === "auto" && !hasReadyCloudTtsProvider()) return { paid: false };
      return {
        paid: true,
        title: "MCP 云端配音合成确认",
        costSource: eng === "deepseek_tts" ? "DeepSeek 官方语音 API" : eng.startsWith("tts:") ? `云端/共享 TTS (${eng.slice(4)})` : eng === "breeze" ? "共享云端算力 (Breeze)" : "默认云端 TTS",
        summary: `将为片段 ${p.shotId || ""} 合成对白配音，可能消耗云端语音额度。`,
      };
    }
    if (act === "generate_asset_audio") {
      let role = String(d.role || "").toLowerCase();
      let prov = String(d.provider || "").toLowerCase();
      let useCloud = d.useCloud;
      if (work && (p.assetId || d.assetId)) {
        const aid = p.assetId || d.assetId;
        let hit = ((work.global && work.global.assets) || []).find((a) => a && a.id === aid);
        if (!hit) {
          for (const c of work.chapters || []) {
            hit = (c.assets || []).find((a) => a && a.id === aid);
            if (hit) break;
          }
        }
        if (hit && hit.audioProfile) {
          if (!role) role = String(hit.audioProfile.role || "voice").toLowerCase();
          if (!prov) prov = String(hit.audioProfile.provider || "auto").toLowerCase();
          if (useCloud === undefined) useCloud = !!hit.audioProfile.useCloud;
        }
      }
      if (!prov) prov = "auto";
      if (!role) role = "voice";
      if (role === "bgm") {
        if (prov === "ace_flash" || prov === "aceflash" || prov === "ace_step" || prov === "acestep") return { paid: false };
        if (prov === "yue2" && !useCloud) return { paid: false };
        if (prov === "auto" && !hasSunoLoggedIn() && !useCloud) return { paid: false };
        return {
          paid: true,
          title: "MCP 云端配乐生成确认",
          costSource: prov === "suno" ? "Suno 官方 MCP" : prov === "yue2" ? "共享云端算力 (YuE2)" : "默认配乐云端服务 (Suno)",
          summary: `将为音频素材 ${p.assetId || d.assetId || ""} 生成配乐（${Number(d.durationSec) || 30}s），将消耗平台点数或算力。`,
        };
      }
      if ((prov === "breeze" && !useCloud) || prov === "mosstts") return { paid: false };
      if (prov === "auto" && !hasReadyCloudTtsProvider() && !useCloud) return { paid: false };
      return {
        paid: true,
        title: "MCP 云端音频生成确认",
        costSource: prov === "deepseek_tts" ? "DeepSeek 官方语音 API" : prov.startsWith("tts:") ? `云端/共享 TTS (${prov.slice(4)})` : prov === "breeze" ? "共享云端算力 (Breeze)" : "默认云端 TTS",
        summary: `将为音频素材 ${p.assetId || d.assetId || ""} 合成语音，可能消耗云端语音额度。`,
      };
    }
    if (act === "generate_bgm") {
      const eng = String(d.preferEngine || d.provider || "auto").toLowerCase();
      if (eng === "ace_flash" || eng === "aceflash" || eng === "ace_step" || eng === "acestep") return { paid: false };
      if (eng === "yue2" && !d.useCloud) return { paid: false };
      if (eng === "auto" && !hasSunoLoggedIn() && !d.useCloud) return { paid: false };
      return {
        paid: true,
        title: "MCP 生成配乐确认",
        costSource: eng === "suno" ? "Suno 官方 MCP" : eng === "yue2" ? "共享云端算力 (YuE2)" : "默认云端配乐 (Suno)",
        summary: `将生成配乐「${d.title || "BGM"}」（${Number(d.durationSec) || 30}s），可能消耗 Suno 点数或云端算力。`,
      };
    }
    return { paid: false };
  }

  function confirmPaidDirectorMcpAction(info) {
    if (typeof document === "undefined" || !document.body) {
      return Promise.resolve(false);
    }
    return new Promise((resolve) => {
      let settled = false;
      const mask = document.createElement("div");
      mask.className = "dr-modal-mask dr-mcp-confirm-mask";
      mask.setAttribute("role", "dialog");
      mask.setAttribute("aria-modal", "true");
      mask.dataset.drPersistent = "1";

      const card = document.createElement("div");
      card.className = "dr-mcp-confirm-card";

      const hd = document.createElement("div");
      hd.className = "dr-mcp-confirm-hd";
      const hdTitle = document.createElement("span");
      hdTitle.textContent = `⚠ ${(info && info.title) || "MCP 付费操作确认"}`;
      const xBtn = document.createElement("button");
      xBtn.type = "button";
      xBtn.className = "dr-btn xs";
      xBtn.textContent = "✕";
      hd.append(hdTitle, xBtn);

      const bd = document.createElement("div");
      bd.className = "dr-mcp-confirm-bd";
      const warn = document.createElement("div");
      warn.textContent = "外部 Agent 或 MCP 正在请求执行可能产生费用、额度或共享算力消耗的操作，请确认是否放行：";
      const kv = document.createElement("div");
      kv.className = "dr-mcp-confirm-kv";
      const addRow = (k, v) => {
        const ke = document.createElement("span"); ke.className = "k"; ke.textContent = k;
        const ve = document.createElement("span"); ve.textContent = String(v || "");
        kv.append(ke, ve);
      };
      addRow("操作", (info && info.action) || "");
      addRow("计费来源", (info && info.costSource) || "云端 API / 平台点数");
      addRow("详情", (info && info.summary) || "");
      bd.append(warn, kv);

      const ft = document.createElement("div");
      ft.className = "dr-mcp-confirm-ft";
      const rejectBtn = document.createElement("button");
      rejectBtn.type = "button";
      rejectBtn.className = "dr-btn sm";
      rejectBtn.textContent = "拒绝";
      const allowBtn = document.createElement("button");
      allowBtn.type = "button";
      allowBtn.className = "dr-btn sm pri";
      allowBtn.textContent = "允许执行";
      ft.append(rejectBtn, allowBtn);

      card.append(hd, bd, ft);
      mask.appendChild(card);

      // 严格 persistent：禁止点击蒙层关闭，仅按钮 / ✕ / Esc 可关闭
      const finish = (ok) => {
        if (settled) return;
        settled = true;
        document.removeEventListener("keydown", onKey, true);
        if (mask.parentNode) mask.parentNode.removeChild(mask);
        resolve(!!ok);
      };
      const onKey = (ev) => {
        if (ev.key === "Escape") {
          ev.preventDefault();
          ev.stopPropagation();
          finish(false);
        }
      };
      xBtn.onclick = () => finish(false);
      rejectBtn.onclick = () => finish(false);
      allowBtn.onclick = () => finish(true);
      document.addEventListener("keydown", onKey, true);
      document.body.appendChild(mask);
      allowBtn.focus();
    });
  }

  async function op(action, params) {
    if (!api().directorAgentOp) {
      return { ok: false, error: "缺少 directorAgentOp IPC 通道" };
    }
    return await api().directorAgentOp({ action, params: params || {} });
  }

  async function loadFullWork(workId) {
    const r = await op("get_work", { workId, detail: "full" });
    if (!r || !r.ok || !r.work) return { error: (r && r.error) || "找不到作品" };
    return { work: C().normalizeWork(r.work), workDir: r.workDir || "" };
  }

  async function execute(action, rawParams, meta) {
    const act = String(action || "").trim();
    const p = rawParams && typeof rawParams === "object" ? rawParams : {};
    const data = p.data && typeof p.data === "object" ? p.data : {};
    const options = p.options && typeof p.options === "object" ? p.options : {};
    const fromUi = !!(meta && meta.fromUi === true);

    if (!GEN_ACTIONS.has(act)) {
      return await op(act, p);
    }

    const eng = E();
    if (!eng) return { ok: false, error: "MTDirectorEngine 未加载" };

    // 对非界面手动触发（MCP / Agent 调用）且可能产生开销的动作进行严格持久化弹窗确认
    if (!fromUi) {
      let workForAssess = null;
      if (p.workId && ["generate_shot_image", "generate_asset_image", "generate_shot_video", "generate_asset_audio"].includes(act)) {
        const lw0 = await loadFullWork(p.workId);
        if (!lw0.error) workForAssess = lw0.work;
      }
      const risk = assessPaidDirectorOp(act, p, workForAssess);
      if (risk && risk.paid) {
        const ok = (meta && meta.autoConfirmForTest === true)
          ? true
          : await confirmPaidDirectorMcpAction(Object.assign({ action: act }, risk));
        if (!ok) {
          return {
            ok: false,
            rejectedByUser: true,
            error: "用户拒绝了本次产生云端/算力开销的 MCP 操作",
          };
        }
      }
    }

    switch (act) {
      case "list_engines": {
        const probed = await eng.probeAllBackends();
        const videoProviders = typeof eng.listVideoProvidersAndModels === "function" ? eng.listVideoProvidersAndModels() : [];
        const imageProviders = typeof eng.listImageProvidersAndModels === "function" ? eng.listImageProvidersAndModels() : [];
        const audioProviders = typeof eng.listAudioProviders === "function" ? eng.listAudioProviders(probed) : null;
        return {
          ok: true,
          videoProviders,
          imageProviders,
          audioProviders,
          tts: probed.matrix.filter((m) => m.category === "tts").map((m) => ({ id: m.id, label: m.label, healthy: m.healthy, statusText: m.statusText })),
          music: probed.matrix.filter((m) => m.category === "music").map((m) => ({ id: m.id, label: m.label, healthy: m.healthy, statusText: m.statusText })),
          ffmpeg: probed.ffmpeg,
        };
      }

      case "audio_studio_get": {
        const lw = await loadFullWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error };
        const probed = await eng.probeAllBackends();
        const audioProviders = typeof eng.listAudioProviders === "function" ? eng.listAudioProviders(probed) : { voice: [], bgm: [], sfx: [] };
        const ch = p.chapterId ? C().findChapter(lw.work, p.chapterId) : ((lw.work.chapters && lw.work.chapters[0]) || null);
        const allAssets = [];
        ((lw.work.global && lw.work.global.assets) || []).forEach((a) => allAssets.push({ scope: "global", asset: a }));
        if (ch) (ch.assets || []).forEach((a) => allAssets.push({ scope: "chapter", chapterId: ch.id, asset: a }));
        const voiceAssets = allAssets.filter(({ asset }) => asset && (asset.kind === "character" || (asset.kind === "audio" && C().audioRoleOfAsset(asset) === "voice")));
        const bgmAssets = allAssets.filter(({ asset }) => asset && asset.kind === "audio" && ["bgm", "sfx"].includes(C().audioRoleOfAsset(asset)));
        const dialogueShots = ch
          ? (ch.shots || []).filter((s) => s && ((s.dialogue && s.dialogue.text) || (Array.isArray(s.subShots) && s.subShots.some((ss) => ss.dialogue)))).map((s) => ({
              shotId: s.id,
              code: s.code,
              title: s.title,
              durationSec: s.durationSec,
              dialogue: s.dialogue || {},
            }))
          : [];
        return {
          ok: true,
          workId: lw.work.id,
          chapterId: ch ? ch.id : "",
          audioProviders,
          voiceAssets: voiceAssets.map(({ scope, chapterId, asset }) => ({
            id: asset.id,
            name: asset.name,
            kind: asset.kind,
            scope,
            chapterId: chapterId || "",
            audioProfile: asset.audioProfile || {},
            mediaPath: asset.mediaPath || "",
          })),
          bgmAssets: bgmAssets.map(({ scope, chapterId, asset }) => ({
            id: asset.id,
            name: asset.name,
            scope,
            chapterId: chapterId || "",
            audioProfile: asset.audioProfile || {},
            mediaPath: asset.mediaPath || "",
          })),
          dialogueShots,
        };
      }

      case "voice_list": {
        if (typeof eng.listVoiceOptions !== "function") return { ok: false, error: "listVoiceOptions 不可用" };
        return await eng.listVoiceOptions(data.providerId || data.provider || "auto", data.model || "");
      }

      case "voice_bind": {
        const lw = await loadFullWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error };
        const wantId = p.assetId || data.assetId;
        if (!wantId) return { ok: false, error: "缺少 assetId" };
        let scope = data.scope === "chapter" && p.chapterId ? "chapter" : "global";
        let ch = scope === "chapter" ? C().findChapter(lw.work, p.chapterId) : null;
        let asset = scope === "chapter"
          ? ((ch && ch.assets) || []).find((a) => a && a.id === wantId)
          : (lw.work.global.assets || []).find((a) => a && a.id === wantId);
        if (!asset) {
          for (const c of lw.work.chapters || []) {
            const hit = (c.assets || []).find((a) => a && a.id === wantId);
            if (hit) { asset = hit; ch = c; scope = "chapter"; break; }
          }
        }
        if (!asset) return { ok: false, error: "找不到目标角色或音频素材" };
        const curAp = C().createDefaultAudioProfile(asset.audioProfile, asset.voiceBinding);
        const nextAp = Object.assign({}, curAp, {
          role: curAp.role || "voice",
          provider: data.provider !== undefined ? String(data.provider) : curAp.provider,
          model: data.model !== undefined ? String(data.model) : curAp.model,
          voicePresetId: data.voicePresetId !== undefined ? String(data.voicePresetId) : curAp.voicePresetId,
          deepseekVoice: data.deepseekVoice !== undefined ? String(data.deepseekVoice) : curAp.deepseekVoice,
          speed: data.speed !== undefined ? Number(data.speed) || 1.0 : curAp.speed,
          instruction: data.instruction !== undefined ? String(data.instruction) : curAp.instruction,
          refAudioPath: data.refAudioPath !== undefined ? String(data.refAudioPath) : curAp.refAudioPath,
          refText: data.refText !== undefined ? String(data.refText) : curAp.refText,
          voiceMode: data.voiceMode !== undefined ? String(data.voiceMode) : curAp.voiceMode,
          sampleLine: data.sampleLine !== undefined ? String(data.sampleLine) : curAp.sampleLine,
          useCloud: data.useCloud !== undefined ? !!data.useCloud : !!curAp.useCloud,
        });
        const nextVb = Object.assign({}, asset.voiceBinding || {}, {
          engine: nextAp.provider,
          presetId: nextAp.voicePresetId,
          refAudio: nextAp.refAudioPath,
        });
        const nextAsset = Object.assign({}, asset, { audioProfile: nextAp, voiceBinding: nextVb });
        const saveRes = await op(scope === "chapter" ? "chapter_asset_upsert" : "global_asset_upsert", {
          workId: p.workId,
          chapterId: ch ? ch.id : p.chapterId,
          assetId: asset.id,
          data: nextAsset,
        });
        return { ok: true, scope, assetId: asset.id, audioProfile: nextAp, asset: saveRes && saveRes.asset ? saveRes.asset : nextAsset };
      }

      case "voice_clone": {
        if (typeof eng.cloneVoiceViaCli !== "function") return { ok: false, error: "cloneVoiceViaCli 不可用" };
        const r = await eng.cloneVoiceViaCli({
          providerId: data.providerId || data.provider || "",
          model: data.model || "cosyvoice-v3.5-flash",
          audioPath: data.audioPath || "",
          prefix: data.prefix || "dirvoice",
          language: data.language || "zh",
        });
        if (!r || !r.ok) return r || { ok: false, error: "声音复刻失败" };
        const vid = r.voiceId || r.id || (r.voice && (r.voice.voice_id || r.voice.id)) || "";
        if (vid && p.workId && (p.assetId || data.assetId)) {
          await execute("voice_bind", {
            workId: p.workId,
            chapterId: p.chapterId,
            assetId: p.assetId || data.assetId,
            data: { provider: data.providerId || data.provider, model: data.model, voicePresetId: vid },
          }, { fromUi: true });
        }
        return Object.assign({ ok: true, voiceId: vid }, r);
      }

      case "voice_design": {
        if (typeof eng.designVoiceViaCli !== "function") return { ok: false, error: "designVoiceViaCli 不可用" };
        const r = await eng.designVoiceViaCli({
          providerId: data.providerId || data.provider || "",
          model: data.model || "qwen-audio-3.1-tts-next",
          prompt: data.prompt || "",
          previewText: data.previewText || "",
          prefix: data.prefix || "dirdesign",
          language: data.language || "zh",
        });
        if (!r || !r.ok) return r || { ok: false, error: "音色设计失败" };
        const vid = r.voiceId || r.id || (r.voice && (r.voice.voice_id || r.voice.id)) || "";
        if (vid && p.workId && (p.assetId || data.assetId)) {
          await execute("voice_bind", {
            workId: p.workId,
            chapterId: p.chapterId,
            assetId: p.assetId || data.assetId,
            data: { provider: data.providerId || data.provider, model: data.model, voicePresetId: vid },
          }, { fromUi: true });
        }
        return Object.assign({ ok: true, voiceId: vid }, r);
      }

      case "generate_target_prompt": {
        const lw = await loadFullWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error };
        const et = String(data.entityType || (p.shotId ? "shot" : p.chapterId ? "chapter_asset" : "global_asset"));
        let entity = null;
        let chapter = null;
        if (et === "shot") {
          const found = C().findShot(lw.work, p.shotId || data.shotId);
          if (!found) return { ok: false, error: "找不到目标分镜" };
          entity = found.shot;
          chapter = found.chapter;
        } else {
          chapter = et === "chapter_asset" ? C().findChapter(lw.work, p.chapterId) : null;
          const pool = et === "chapter_asset" ? (chapter && chapter.assets) || [] : lw.work.global.assets || [];
          entity = pool.find((a) => a && a.id === (p.assetId || data.assetId));
          if (!entity) return { ok: false, error: "找不到目标素材" };
        }
        const isAudioAsset = et !== "shot" && entity.kind === "audio";
        const targetId = String(data.targetId || entity.activePromptTargetId || (et === "shot" ? "kling45" : isAudioAsset ? "suno" : "mj"));
        const catalog = et === "shot" ? C().SHOT_PROMPT_TARGETS : isAudioAsset ? C().AUDIO_PROMPT_TARGETS : C().IMAGE_PROMPT_TARGETS;
        const preset = catalog.find((c) => c.id === targetId);
        const existing = (entity.promptTargets || []).find((t) => t.targetId === targetId);
        const target = {
          targetId,
          label: String(data.label || (existing && existing.label) || (preset && preset.label) || targetId),
          category: data.category || (existing && existing.category) || (preset && preset.category) || (et === "shot" ? "video" : isAudioAsset ? "audio" : "image"),
        };
        const r = await eng.generateTargetPromptWithAi({ entityType: et, entity, target, work: lw.work, chapter });
        if (!r || !r.ok) return r || { ok: false, error: "生成目标提示词失败" };
        const saved = await op("prompt_target_upsert", {
          workId: p.workId,
          chapterId: chapter ? chapter.id : p.chapterId,
          assetId: et !== "shot" ? entity.id : undefined,
          shotId: et === "shot" ? entity.id : undefined,
          data: {
            entityType: et,
            targetId: target.targetId,
            label: target.label,
            category: target.category,
            prompt: r.prompt,
            source: "local_ai",
            setActive: data.setActive !== false,
          },
        });
        return { ok: true, prompt: r.prompt, target: saved && saved.target, model: r.model };
      }

      case "generate_asset_image": {
        const lw = await loadFullWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error };
        const wantId = p.assetId || data.assetId;
        let scope = data.scope === "chapter" && p.chapterId ? "chapter" : "global";
        let ch = scope === "chapter" ? C().findChapter(lw.work, p.chapterId) : null;
        let asset = scope === "chapter"
          ? ((ch && ch.assets) || []).find((a) => a && a.id === wantId)
          : (lw.work.global.assets || []).find((a) => a && a.id === wantId);
        // 自动兜底查找章节素材（允许第三方 Agent 省略 scope/chapterId 直接补图）
        if (!asset && wantId) {
          for (const c of lw.work.chapters || []) {
            const hit = (c.assets || []).find((a) => a && a.id === wantId);
            if (hit) { asset = hit; ch = c; scope = "chapter"; break; }
          }
        }
        if (!asset) return { ok: false, error: "找不到目标素材" };
        const probed = await eng.probeAllBackends();
        const modelEntry = eng.resolveEngineById(probed.matrix, data.imageEngineId || lw.work.look.defaultImageEngineId, "image", "t2i");
        if (!modelEntry) return { ok: false, error: "无可用生图引擎" };
        const targets = Array.isArray(asset.promptTargets) ? asset.promptTargets : [];
        const tgt = (data.targetId ? targets.find((t) => t.targetId === data.targetId) : null)
          || (asset.activePromptTargetId ? targets.find((t) => t.targetId === asset.activePromptTargetId) : null)
          || null;
        const prompt = String(data.prompt || (tgt && tgt.prompt) || asset.appearancePrompt || C().specToPlainText(asset.spec) || asset.description || asset.name);
        const negative = String(data.negative || (tgt && tgt.negativePrompt) || lw.work.look.negativePrompt || "");
        const r = await eng.generateImage({
          project: lw.work,
          modelEntry,
          prompt,
          negative,
          refs: asset.refImages || [],
          seed: Number.isFinite(Number(data.seed)) ? Number(data.seed) : -1,
          useCloud: !!data.useCloudCompute,
          prefix: asset.name,
        });
        if (!r.ok) return r;
        const nextAsset = Object.assign({}, asset, {
          mediaPath: r.path,
          placeholder: false,
          turnaround: Object.assign({}, asset.turnaround || {}, { front: r.path }),
          addRefs: [{ path: r.path, role: "concept", label: "AI 生成图", isPrimary: true }],
        });
        const saveRes = await op(scope === "chapter" ? "chapter_asset_upsert" : "global_asset_upsert", {
          workId: p.workId,
          chapterId: ch ? ch.id : p.chapterId,
          assetId: asset.id,
          data: nextAsset,
        });
        return { ok: true, scope, path: r.path, model: r.model, asset: saveRes.asset || nextAsset, isPlaceholder: false };
      }

      case "generate_shot_image": {
        const lw = await loadFullWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error };
        const found = C().findShot(lw.work, p.shotId);
        if (!found || !found.chapter) return { ok: false, error: "找不到目标分镜" };
        const compiled = C().compileShotPrompt(found.shot, lw.work, found.chapter, "image");
        const probed = await eng.probeAllBackends();
        const engineId = data.imageEngineId || (found.shot.videoNode && found.shot.videoNode.imageEngineId) || lw.work.look.defaultImageEngineId;
        const modelEntry = eng.resolveEngineById(probed.matrix, engineId, "image", compiled.refImages.length ? "i2i" : "t2i");
        if (!modelEntry) return { ok: false, error: "无可用生图引擎" };
        const r = await eng.generateImage({
          project: lw.work,
          modelEntry,
          prompt: compiled.prompt,
          negative: compiled.negative,
          refs: compiled.refImages,
          seed: Number.isFinite(Number(data.seed)) ? Number(data.seed) : -1,
          useCloud: !!data.useCloudCompute,
          prefix: found.shot.code,
        });
        if (!r.ok) return r;
        await op("shot_upsert", {
          workId: p.workId,
          chapterId: found.chapter.id,
          shotId: found.shot.id,
          data: { continuity: Object.assign({}, found.shot.continuity, { startFramePath: r.path }) },
        });
        const tk = await op("shot_add_take", {
          workId: p.workId,
          chapterId: found.chapter.id,
          shotId: found.shot.id,
          data: { kind: "image", path: r.path, model: r.model, durationSec: found.shot.durationSec, select: data.select !== false },
        });
        return { ok: true, path: r.path, model: r.model, take: tk.take };
      }

      case "music_suno_action": {
        const subOp = String(data.op || "").toLowerCase();
        if (subOp === "quota" || subOp === "status") {
          return await eng.sunoGetQuota(!!data.force);
        }
        if (subOp === "library") {
          return await eng.sunoListLibrary({ query: data.query || "", mode: data.mode || "recent" });
        }
        if (subOp === "adopt" || subOp === "download") {
          const track = data.track || { id: data.trackId || "", audioUrl: data.audioUrl || "", streamUrl: data.streamUrl || "", title: data.title || "suno-track" };
          return await eng.sunoAdoptCandidate({ projectId: p.workId, track, format: data.format || "mp3" });
        }
        if (subOp === "extend") {
          const track = data.track || { id: data.continueClipId || "", title: data.title || "", tags: data.style || "" };
          return await eng.sunoExtendTrack({
            projectId: p.workId,
            track,
            continueAt: data.continueAt,
            prompt: data.prompt,
            style: data.style || data.styleTags,
            title: data.title,
            instrumental: data.instrumental,
            model: data.sunoModel || data.model,
            previewFirst: data.previewFirst,
            format: data.format || "mp3",
          });
        }
        return { ok: false, error: "未知 Suno 子操作：" + subOp };
      }

      case "generate_shot_video": {
        const lw = await loadFullWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error };
        const found = C().findShot(lw.work, p.shotId);
        if (!found || !found.chapter) return { ok: false, error: "找不到目标分镜" };
        const sh = found.shot;
        const vnOverrideKeys = [
          "engineType", "providerId", "model", "mediaMode", "duration", "fps", "resolution", "ratio",
          "negativePrompt", "seed", "steps", "h3Mode", "customWorkflowId", "useCloudCompute",
          "klingToolMode", "klingHdr", "klingKeepOriginalSound",
          "taskType", "shotType", "outputFormat", "returnLastFrame", "watermark", "enhancePrompt", "extraParams",
        ];
        sh.videoNode = Object.assign({}, C().createDefaultVideoNode({}, lw.work.look), sh.videoNode || {});
        let vnChanged = false;
        if (data.videoNode && typeof data.videoNode === "object") {
          Object.assign(sh.videoNode, data.videoNode);
          vnChanged = true;
        }
        for (const k of vnOverrideKeys) {
          if (data[k] !== undefined) {
            sh.videoNode[k] = data[k];
            vnChanged = true;
          }
        }
        if (data.negativePrompt !== undefined) {
          sh.negativePrompt = String(data.negativePrompt || "");
          sh.videoNode.negativePrompt = sh.negativePrompt;
          vnChanged = true;
        }
        if (vnChanged && data.saveConfig !== false) {
          await op("shot_upsert", {
            workId: p.workId,
            chapterId: found.chapter.id,
            shotId: sh.id,
            data: { videoNode: sh.videoNode, negativePrompt: sh.negativePrompt || sh.videoNode.negativePrompt || "" },
          });
        }
        if (typeof C().brandOfModel === "function" && typeof C().resolvePromptForBrand === "function") {
          const engBrand = C().brandOfModel(sh.videoNode && sh.videoNode.model, sh.videoNode && sh.videoNode.providerId, "video");
          const br = C().resolvePromptForBrand(sh, engBrand, "video");
          if ((br.status === "exact" || br.status === "shared") && br.target && br.target.prompt) {
            sh.promptText = br.target.prompt;
            sh.visualPrompt = br.target.prompt;
          }
        }
        const compiled = C().compileShotPrompt(sh, lw.work, found.chapter, sh.promptFormat);
        let r;
        if (typeof eng.generateShotVideoUnified === "function") {
          r = await eng.generateShotVideoUnified({ work: lw.work, chapter: found.chapter, shot: sh, compiled });
        } else {
          const probed = await eng.probeAllBackends();
          const m = eng.resolveEngineById(probed.matrix, data.videoEngineId, "video", "i2v_first");
          r = await eng.generateVideo({ project: lw.work, shot: sh, modelEntry: m, compiled, seed: sh.videoNode.seed, mode: sh.videoNode.h3Mode, useCloud: !!sh.videoNode.useCloudCompute });
        }
        if (!r || !r.ok) return r || { ok: false, error: "视频生成失败" };
        const tk = await op("shot_add_take", {
          workId: p.workId,
          chapterId: found.chapter.id,
          shotId: sh.id,
          data: {
            kind: "video",
            path: r.path,
            url: r.url || "",
            model: r.model || "",
            durationSec: r.durationSec || sh.durationSec,
            lastFramePath: r.lastFramePath || "",
            stage: data.stage || "raw",
            baseTag: data.baseTag || "",
            select: data.select !== false,
          },
        });
        return { ok: true, path: r.path, url: r.url || "", model: r.model || "", take: tk.take };
      }

      case "postprocess_take": {
        const lw = await loadFullWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error };
        const found = C().findShot(lw.work, p.shotId);
        if (!found || !found.chapter) return { ok: false, error: "找不到目标分镜" };
        const sh = found.shot;
        const take = p.takeId ? (sh.takes || []).find((t) => t && t.id === p.takeId) : C().selectedTakeOf(sh);
        if (!take) return { ok: false, error: "找不到源 Take" };
        if (typeof eng.runTakePostProcess !== "function") return { ok: false, error: "后处理执行器未就绪" };
        const r = await eng.runTakePostProcess({
          project: lw.work,
          shot: sh,
          take,
          opKind: data.opKind || "upscale_and_interp",
          options: data,
        });
        if (!r || !r.ok) return r || { ok: false, error: "视频后处理失败" };
        const tk = await op("shot_add_take", {
          workId: p.workId,
          chapterId: found.chapter.id,
          shotId: sh.id,
          data: {
            kind: "video",
            path: r.path,
            stage: r.stage,
            baseTag: r.baseTag,
            parentTakeId: take.id,
            postProcess: r.meta,
            useCloud: !!r.useCloud,
            durationSec: take.durationSec || sh.durationSec,
            select: data.select !== false,
          },
        });
        return { ok: true, path: r.path, stage: r.stage, useCloud: !!r.useCloud, take: tk && tk.take };
      }

      case "generate_shot_tts": {
        const lw = await loadFullWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error };
        const found = C().findShot(lw.work, p.shotId);
        if (!found || !found.chapter) return { ok: false, error: "找不到目标分镜" };
        const sh = found.shot;
        if (data.text) sh.dialogue.text = String(data.text);
        if (data.emotion) sh.dialogue.emotion = String(data.emotion);
        const effAssets = C().getChapterEffectiveAssets(lw.work, found.chapter);
        const chr = effAssets.find((a) => a.id === sh.dialogue.characterId || a.name === sh.dialogue.speakerName) || null;
        const r = await eng.generateDialogueAudio({ shot: sh, asset: chr, preferEngine: data.engine || "" });
        if (!r.ok) return r;
        await op("shot_upsert", {
          workId: p.workId,
          chapterId: found.chapter.id,
          shotId: sh.id,
          data: { dialogue: Object.assign({}, sh.dialogue, { audioPath: r.path }) },
        });
        return r;
      }

      case "generate_asset_audio": {
        const lw = await loadFullWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error };
        const wantId = p.assetId || data.assetId;
        let scope = data.scope === "chapter" && p.chapterId ? "chapter" : "global";
        let ch = scope === "chapter" ? C().findChapter(lw.work, p.chapterId) : null;
        let asset = scope === "chapter"
          ? ((ch && ch.assets) || []).find((a) => a && a.id === wantId)
          : (lw.work.global.assets || []).find((a) => a && a.id === wantId);
        if (!asset && wantId) {
          for (const c of lw.work.chapters || []) {
            const hit = (c.assets || []).find((a) => a && a.id === wantId);
            if (hit) { asset = hit; ch = c; scope = "chapter"; break; }
          }
        }
        if (!asset) return { ok: false, error: "找不到目标音频素材" };
        if (typeof eng.generateAssetAudio !== "function") return { ok: false, error: "音频生成执行器未就绪" };
        const r = await eng.generateAssetAudio({ work: lw.work, asset, options: data });
        if (!r || !r.ok) return r || { ok: false, error: "音频生成失败" };
        if (r.stage === "preview" && !r.path) {
          return { ok: true, stage: "preview", scope, engine: r.engine || "", tracks: r.tracks || [], asset };
        }
        if (!r.path) return { ok: false, error: "音频生成未返回文件路径" };
        let finalPath = r.path;
        if (api().directorImportMedia && lw.workDir) {
          const normFinal = String(finalPath).replace(/\\/g, "/").toLowerCase();
          const normDir = String(lw.workDir).replace(/\\/g, "/").toLowerCase();
          if (!normFinal.startsWith(normDir)) {
            const imp = await api().directorImportMedia({ projectId: p.workId, srcPath: finalPath, category: "audio" });
            if (imp && imp.ok && imp.path) finalPath = imp.path;
          }
        }
        const nextAsset = Object.assign({}, asset, {
          mediaPath: finalPath,
          placeholder: false,
          addRefs: [{ path: finalPath, role: "master", label: `${r.engine || "AI"} 生成`, isPrimary: true }],
        });
        const saveRes = await op(scope === "chapter" ? "chapter_asset_upsert" : "global_asset_upsert", {
          workId: p.workId,
          chapterId: ch ? ch.id : p.chapterId,
          assetId: asset.id,
          data: nextAsset,
        });
        return { ok: true, scope, path: finalPath, engine: r.engine || "", asset: saveRes.asset || nextAsset, isPlaceholder: false };
      }

      case "generate_bgm": {
        const r = await eng.generateBgmAudio({
          prompt: data.prompt,
          style: data.style !== undefined ? data.style : data.styleTags,
          lyrics: data.lyrics,
          negativeTags: data.negativeTags,
          title: data.title,
          instrumental: data.instrumental,
          vocalGender: data.vocalGender,
          format: data.format,
          preferEngine: data.preferEngine || data.provider || "auto",
          useCloud: !!data.useCloud,
          durationSec: data.durationSec !== undefined ? data.durationSec : 30,
          model: data.model,
          sunoModel: data.sunoModel,
          weirdness: data.weirdness,
          styleWeight: data.styleWeight,
          previewFirst: data.previewFirst,
          abc: data.abc,
          steps: data.steps,
          seed: data.seed,
          lowVram: data.lowVram,
          taskType: data.taskType,
          sourceAudioPath: data.sourceAudioPath,
          think: data.think,
          cfgScale: data.cfgScale,
          repaintStart: data.repaintStart,
          repaintEnd: data.repaintEnd,
          cot: data.cot,
          odeSteps: data.odeSteps,
          temperature: data.temperature,
          topP: data.topP,
          topK: data.topK,
          repetitionPenalty: data.repetitionPenalty,
          offload: data.offload,
          projectId: p.workId,
        });
        if (!r.ok) return r;
        if (r.stage === "preview" && !r.path) return r;
        if (p.workId && p.chapterId && data.addToTimeline !== false && r.path) {
          await op("timeline_edit", {
            workId: p.workId,
            chapterId: p.chapterId,
            ops: [{ type: "add_clip", trackId: "a3", kind: "audio", label: String(data.label || data.title || "配乐 BGM"), path: r.path, timelineStartSec: Number(data.startSec) || 0, durationSec: Number(data.durationSec) || 30 }],
          });
        }
        return r;
      }

      case "qa_take": {
        const lw = await loadFullWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error };
        const found = C().findShot(lw.work, p.shotId);
        if (!found) return { ok: false, error: "找不到目标分镜" };
        const take = p.takeId ? (found.shot.takes || []).find((t) => t.id === p.takeId) : C().selectedTakeOf(found.shot);
        if (!take) return { ok: false, error: "找不到目标 Take" };
        const r = await eng.directorRunVlmQa(take, found.shot, lw.work);
        if (r.ok && r.report) {
          take.qa = r.report;
          await op("shot_upsert", { workId: p.workId, chapterId: found.chapter.id, shotId: found.shot.id, data: { takes: found.shot.takes } });
        }
        return r;
      }

      case "canvas_sync": {
        const mode = options.mode || data.mode || "push";
        if (mode === "scan") {
          return { ok: true, items: eng.scanCurrentCanvasMedia() };
        }
        const lw = await loadFullWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error };
        const ch = C().findChapter(lw.work, p.chapterId);
        if (!ch) return { ok: false, error: "找不到目标章节" };
        if (typeof eng.pushChapterToCanvas === "function") {
          return await eng.pushChapterToCanvas(lw.work, ch, data.title || `${lw.work.name}_${ch.title}`);
        }
        return await eng.pushShotsToCanvas(lw.work, ch.shots, data.title || `${lw.work.name}_${ch.title}`);
      }

      case "previz_render": {
        if (!window.MTDirectorPreviz || typeof window.MTDirectorPreviz.renderHeadless !== "function") {
          return { ok: false, error: "3D 白模预演引擎未加载（app-director-previz.js）" };
        }
        const lw = await loadFullWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error };
        const found = C().findShot(lw.work, p.shotId);
        if (!found || !found.shot) return { ok: false, error: "找不到目标片段" };
        const sh = found.shot;
        const pv = C().resolveSegmentPreviz(sh);
        const mode = data.mode === "video" ? "video" : "image";
        const style = String(data.style || pv.shadeMode || "clay");
        const rendered = await window.MTDirectorPreviz.renderHeadless({
          work: lw.work,
          chapter: found.chapter,
          shot: sh,
          mode,
          style,
          timeSec: Number(data.timeSec) || 0,
          width: Number(data.width) || undefined,
          height: Number(data.height) || undefined,
          fps: Number(data.fps) || lw.work.look.fps || 24,
        });
        if (!rendered || !rendered.ok) return rendered || { ok: false, error: "预演渲染失败" };
        let saved;
        if (mode === "video") {
          saved = await api().directorSavePrevizVideo({
            projectId: lw.work.id,
            base64: rendered.base64,
            ext: rendered.ext || "webm",
            prefix: `${sh.code}_${style}`,
            fps: Number(data.fps) || lw.work.look.fps || 24,
            transcodeMp4: data.transcodeMp4 !== false,
          });
        } else {
          saved = await api().directorSaveBase64({
            projectId: lw.work.id,
            base64: rendered.base64,
            ext: "png",
            category: "previz",
            prefix: `${sh.code}_${style}`,
          });
        }
        if (!saved || !saved.ok) return saved || { ok: false, error: "保存预演产物失败" };
        await op("previz_update", {
          workId: lw.work.id,
          shotId: sh.id,
          data: {
            addRender: { kind: mode, style, path: saved.path, timeSec: Number(data.timeSec) || 0 },
            setAsFirstFrame: !!data.setAsFirstFrame,
            attachAsRef: !!data.attachAsRef,
          },
        });
        return {
          ok: true,
          scope: "segment",
          mode,
          style,
          path: saved.path,
          glbPath: rendered.glbPath || "",
          shotId: sh.id,
        };
      }

      case "refresh_ui": {
        if (!window.MTDirector || typeof window.MTDirector.refreshUi !== "function") {
          return { ok: false, error: "导演台前端未加载" };
        }
        return await window.MTDirector.refreshUi({
          workId: p.workId || data.workId,
          chapterId: p.chapterId || data.chapterId,
          shotId: p.shotId || data.shotId,
          tab: data.tab || options.tab,
          chapterSubTab: data.chapterSubTab || options.chapterSubTab,
          audioStudioTab: data.audioStudioTab || options.audioStudioTab,
          globalMode: data.globalMode || options.globalMode,
          switchView: !!(data.switchView || options.switchView),
          refreshBackends: !!(data.refreshBackends || options.refreshBackends),
        });
      }

      default:
        return { ok: false, error: "未知导演台动作：" + act };
    }
  }

  async function handleDirectorToolEvent(data, _node, _wf, replyOverride) {
    const id = data && data.id;
    const reply =
      typeof replyOverride === "function"
        ? replyOverride
        : (result, error) =>
            api().dshInteract && api().dshInteract({ kind: "director", id, result, error: error || undefined }).catch(() => {});
    if (!id) return;
    try {
      const p = Object.assign({}, (data && data.params) || {});
      const action = String((data && data.action) || p.action || "list_works");
      const out = await execute(action, p);
      if (out && out.ok === false) reply(out, String(out.error || "director 操作失败"));
      else reply(out == null ? { ok: true } : out);
    } catch (e) {
      const msg = String((e && e.message) || e);
      reply({ ok: false, error: msg }, msg);
    }
  }

  window.handleDirectorToolEvent = handleDirectorToolEvent;
  window.MTDirectorMcp = { execute, assessPaidDirectorOp };
})();
