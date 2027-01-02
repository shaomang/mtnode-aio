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
    "voice_design_batch",
    "voice_batch_breeze",
    "voice_emotion_derive",
    "voice_generate_asset",
    "voice_test_line",
    "music_suno_action",
    "generate_target_prompt",
    "generate_asset_image",
    "refine_asset_image",
    "generate_asset_audio",
    "generate_shot_image",
    "generate_shot_video",
    "video_fix_generate",
    "list_video_tasks",
    "postprocess_take",
    "batch_postprocess_videos",
    "postprocess_clip",
    "generate_shot_tts",
    "generate_bgm",
    "qa_take",
    "canvas_sync",
    "previz_render",
    "previz_sketch_generate",
    "previz_sketch_batch_generate",
    "refresh_ui",
  ]);

  const LOCAL_IMAGE_ENGINES = new Set(["flux3klein", "qwenimage", "krea2", "mossimage"]);

  function isLocalEngineId(id) {
    const s = String(id || "").toLowerCase();
    return s.startsWith("local:") || LOCAL_IMAGE_ENGINES.has(s) || s === "h3" || s === "local_h3";
  }

  function formatDirectorShotLabel(code, title) {
    const c = String(code || "").trim();
    const t = String(title || "").trim();
    if (c && t && t !== c) return `${c} · ${t}`;
    return c || t || "视频";
  }

  function playDirectorVideoDoneSound() {
    try {
      const now = Date.now();
      const lastAt = (typeof S !== "undefined" && S && Number(S._doneSoundAt)) || 0;
      if (lastAt && now - lastAt < 450) return;
      if (typeof playTaskDoneSound === "function") playTaskDoneSound();
    } catch (_) {}
  }

  /* 仅在明确确认上游终态失败或本地不可恢复业务错误时返回 true，
     与 main/cloud-task-resume.js 的 TERMINAL_FAILURE_RE 保持一致；
     未知/网络/限流/5xx/下载失败一律返回 false，确保已计费 taskId 不被误删。 */
  const TERMINAL_CLOUD_VIDEO_ERR_RE =
    /请求已中止|(?:任务失败|生成失败)[^）)]*?(?:FAILED|ERROR|CANCELED|CANCELLED)|\b(?:TASK_FAILED|TASK_CANCELED|TASK_CANCELLED)\b|task[_\s-]*not[_\s-]*found|任务不存在|任务已过期|HTTP\s*404\b|InvalidParameter|ContentViolation|内容安全|审核未通过|违规|敏感词|余额不足|HTTP\s*(?:400|402|403|422)\b|找不到目标分镜|找不到修复目标|作品不存在|E_NOT_FOUND/i;
  const AUTO_RESUME_BACKOFFS_MS = [4000, 8000, 15000];

  function isTerminalCloudVideoErr(msg, opts) {
    const s = String(msg || "").trim();
    if (!s) return false;
    if (opts && opts.autoResumed && /请先登录 MTNode 账号|未找到可用视频服务商|不可用或未就绪/i.test(s)) return false;
    return TERMINAL_CLOUD_VIDEO_ERR_RE.test(s);
  }

  function canAutoResumeCloudTask(eng, provObj, provId, provType, model, hasResumeId) {
    if (hasResumeId) return true;
    const pid = String(provId || "").trim();
    if (pid === "mtnode-relay") return true;
    if (eng && typeof eng.isResumeSupportedProvider === "function") {
      if (eng.isResumeSupportedProvider(provObj, model)) return true;
    } else if (eng && typeof eng.isResumeSupportedProviderType === "function") {
      if (eng.isResumeSupportedProviderType(String(provType || "").trim().toLowerCase())) return true;
    }
    return false;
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

  /* 批量片段：允许 MCP 通过 data.shotIds / shotIds 一次性请求生成多个视频 */
  function collectBatchShotIds(p) {
    const d0 = p && p.data && typeof p.data === "object" ? p.data : {};
    const raw = Array.isArray(d0.shotIds) ? d0.shotIds : (Array.isArray(p && p.shotIds) ? p.shotIds : []);
    const out = [];
    for (const x of raw) {
      const s = String(x || "").trim();
      if (s && !out.includes(s)) out.push(s);
    }
    return out;
  }

  /* 用户可读的片段 / 素材名称（确认弹窗不再只显示无信息量的内部 ID） */
  function describeShot(work, shotId) {
    const id = String(shotId || "").trim();
    if (!id) return "（未指定片段）";
    try {
      const f = work && C() && typeof C().findShot === "function" ? C().findShot(work, id) : null;
      if (f && f.shot) {
        const s = f.shot;
        const code = String(s.code || "").trim();
        const t = String(s.title || "").trim();
        const head = code && t && t !== code ? `${code} · ${t}` : (code || t || id);
        const chT = f.chapter && f.chapter.title ? `（${f.chapter.title}）` : "";
        return head + chT;
      }
    } catch (_) {}
    return id;
  }

  function describeAsset(work, assetId) {
    const id = String(assetId || "").trim();
    if (!id) return "（未指定素材）";
    try {
      const pools = [];
      if (work && work.global && Array.isArray(work.global.assets)) pools.push(work.global.assets);
      if (work && Array.isArray(work.chapters)) work.chapters.forEach((c) => { if (c && Array.isArray(c.assets)) pools.push(c.assets); });
      for (const pool of pools) {
        const a = pool.find((x) => x && (x.id === id || x.handle === id));
        if (a) return `${a.name || a.handle || id}${a.handle ? `（@${a.handle}）` : ""}`;
      }
    } catch (_) {}
    return id;
  }

  /* 生成视频确认项：片段名称、服务商、模型、时长、分辨率、比例、预估费用、提示词摘要 */
  function buildVideoConfirmItem(work, shotId, d) {
    let vn = Object.assign({}, (d && d.videoNode && typeof d.videoNode === "object") ? d.videoNode : {});
    let shot = null;
    if (work && shotId && C() && typeof C().findShot === "function") {
      const found = C().findShot(work, shotId);
      if (found && found.shot) {
        shot = found.shot;
        if (found.shot.videoNode) vn = Object.assign({}, found.shot.videoNode, vn);
      }
    }
    const engType = String(vn.engineType || "").toLowerCase();
    const useCloud = !!(vn.useCloudCompute || (d && d.useCloudCompute) || engType === "cloud_compute");
    const cfgProvs = (typeof S !== "undefined" && S && S.config && Array.isArray(S.config.providers)) ? S.config.providers : [];
    const pid = String(vn.providerId || (work && work.look && work.look.defaultVideoProviderId) || "").trim();
    const prov = pid ? (cfgProvs.find((x) => x && x.id === pid) || null) : null;
    const durationSec = Number(vn.duration || (d && d.duration) || (shot && shot.durationSec) || 5);
    const resolution = String(vn.resolution || "720P").toUpperCase();
    const ratio = String(vn.ratio || (work && work.look && work.look.aspectRatio) || "16:9");
    let cost = "";
    try {
      if (prov && typeof window.costRelayVideoQuote === "function" && String(prov.source || "") === "mtnode-relay") {
        const q = window.costRelayVideoQuote(prov, vn.model, resolution, durationSec);
        if (q) cost = `${q.estCoins}币 / ¥${Number(q.estYuan).toFixed(2)}`;
      }
    } catch (_) {}
    const promptRaw = String((shot && (shot.promptText || shot.visualPrompt)) || "").replace(/\s+/g, " ").trim();
    return {
      id: String(shotId || ""),
      shotLabel: describeShot(work, shotId),
      provider: useCloud ? "共享云端算力" : (prov ? (prov.name || prov.id) : (pid || "默认视频服务商")),
      model: String(vn.model || "默认模型"),
      durationSec,
      resolution,
      ratio,
      mediaMode: String(vn.mediaMode || "auto"),
      cost,
      promptHead: promptRaw.length > 72 ? promptRaw.slice(0, 72) + "…" : promptRaw,
      checked: true,
    };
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
    if (act === "voice_design_batch" || act === "voice_emotion_derive" || act === "voice_generate_asset" || (act === "voice_test_line" && String(d.mode || "generate").toLowerCase() === "generate")) {
      let prov = String(d.provider || d.providerId || "").toLowerCase();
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
          if (!prov) prov = String(hit.audioProfile.provider || "auto").toLowerCase();
          if (useCloud === undefined) useCloud = !!hit.audioProfile.useCloud;
        }
      }
      if (!prov) prov = "auto";
      if ((prov === "breeze" && !useCloud) || prov === "mosstts") return { paid: false };
      if (prov === "auto" && !hasReadyCloudTtsProvider() && !useCloud) return { paid: false };
      const titleMap = {
        voice_design_batch: "MCP 批量音色设计确认",
        voice_emotion_derive: "MCP 多情绪音色衍生确认",
        voice_generate_asset: "MCP 生成语音音频素材确认",
        voice_test_line: "MCP 角色台词测试确认",
      };
      return {
        paid: true,
        title: titleMap[act] || "MCP 语音生成确认",
        costSource: prov === "deepseek_tts" ? "DeepSeek 官方语音 API" : prov.startsWith("tts:") ? `云端/共享 TTS (${prov.slice(4)})` : prov === "breeze" ? "共享云端算力 (Breeze)" : "默认语音引擎 / 云端 TTS",
        summary: act === "voice_design_batch"
          ? `将为角色 ${p.assetId || d.assetId || ""} 批量生成 ${Math.max(1, Math.min(5, Number(d.count) || 3))} 条音色设计候选语音。`
          : act === "voice_emotion_derive"
            ? `将基于标准参考音色为角色 ${p.assetId || d.assetId || ""} 衍生多情绪参考语音。`
            : act === "voice_test_line"
              ? `将使用角色 ${p.assetId || d.assetId || ""} 的标准参考音色生成台词测试试听音频（不计入参考音频数量）。`
              : `将基于角色 ${p.assetId || d.assetId || ""} 的选定音色/情绪生成语音音频素材。`,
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
    if (act === "postprocess_take" || act === "postprocess_clip" || act === "batch_postprocess_videos") {
      if (d.useCloud === true) {
        return {
          paid: true,
          title: "MCP 云端算力后处理确认",
          costSource: "共享云端算力",
          summary: act === "postprocess_clip"
            ? `将提交剪辑台成片${d.opKind === "interp" ? "补帧" : "超分"}任务至共享云端算力执行。`
            : act === "batch_postprocess_videos"
              ? `将提交视频素材库批量${d.opKind === "interp" ? "补帧" : "超分"}任务至共享云端算力执行。`
              : `将提交视频后处理任务（${d.opKind || "upscale_and_interp"}）至共享云端算力执行。`,
        };
      }
      return { paid: false };
    }
    if (act === "previz_sketch_generate" || act === "previz_sketch_batch_generate") {
      const engId = String(d.imageEngineId || (work && work.look && work.look.defaultImageEngineId) || "");
      const useCloud = !!d.useCloudCompute;
      if (!useCloud && isLocalEngineId(engId)) return { paid: false };
      const cnt = act === "previz_sketch_batch_generate"
        ? (Array.isArray(d.items) && d.items.length ? d.items.length : (Array.isArray(d.subShotIds) && d.subShotIds.length ? d.subShotIds.length : "多个"))
        : 1;
      return {
        paid: true,
        title: act === "previz_sketch_batch_generate" ? "MCP 批量漫画分镜预演确认" : "MCP 漫画分镜预演生图确认",
        costSource: useCloud ? "共享云端算力" : (engId || "云端图像 API / 默认引擎"),
        summary: `将生成 ${cnt} 张手绘分镜图示，可能产生云端费用或算力消耗。`,
      };
    }
    if (act === "voice_batch_breeze") {
      if (!d.useCloud) return { paid: false };
      return {
        paid: true,
        title: "MCP 批量 Breeze 2 配音确认",
        costSource: "共享云端算力 (Breeze TTS 2)",
        summary: `将批量为角色生成 Breeze 2 参考音色（每人 ${Math.max(1, Math.min(5, Math.round(Number(d.count) || 1)))} 条），可能消耗共享云端算力。`,
      };
    }
    if (act === "refine_asset_image") {
      if (String(d.resumeTaskId || "").trim() || d.autoResumed === true) return { paid: false };
      const tgt = (work && C() && typeof C().resolveImageRefineTarget === "function")
        ? C().resolveImageRefineTarget(work, {
            imagePath: d.imagePath || d.sourceImagePath || "",
            assetId: p.assetId || d.assetId || "",
            scope: d.scope || "",
            chapterId: p.chapterId || d.chapterId || "",
          })
        : null;
      const engId = String(d.imageEngineId || d.model || (work && work.look && work.look.defaultImageEngineId) || "默认图生图模型");
      const cnt = Math.max(1, Math.min(4, Math.round(Number(d.count) || 1)));
      const srcImg = String(d.imagePath || d.sourceImagePath || (tgt && tgt.sourceImagePath) || "").trim();
      const astLbl = (tgt && tgt.assetName) || p.assetId || d.assetId || "目标图像";
      return {
        paid: true,
        title: "MCP 图像精修人工确认",
        costSource: d.useCloudCompute ? "共享云端算力" : engId,
        previewImagePath: srcImg,
        summary: `将对「${astLbl}」执行图生图精修（生成 ${cnt} 张备选图），提示词：${String(d.prompt || "").slice(0, 120) || "（未填）"}。为避免浪费额度，需人工确认后执行。`,
      };
    }
    if (act === "generate_shot_image" || act === "generate_asset_image") {
      const engId = String(d.imageEngineId || (work && work.look && work.look.defaultImageEngineId) || "");
      const useCloud = !!d.useCloudCompute;
      if (!useCloud && isLocalEngineId(engId)) return { paid: false };
      return {
        paid: true,
        title: act === "generate_shot_image" ? "MCP 生成分镜首帧图确认" : "MCP 生成素材参考图确认",
        costSource: useCloud ? "共享云端算力" : (engId || "云端图像 API / 默认引擎"),
        summary: `将为 ${act === "generate_shot_image" ? `片段「${describeShot(work, p.shotId)}」` : `素材「${describeAsset(work, p.assetId || d.assetId)}」`} 调用生图服务，可能产生云端费用或算力消耗。`,
      };
    }
    if (act === "generate_shot_video") {
      if (String(d.resumeTaskId || "").trim()) return { paid: false };
      const batchIds = collectBatchShotIds(p);
      const ids = batchIds.length ? batchIds : [String(p.shotId || "")];
      const items = [];
      for (const sid of ids) {
        let vn0 = Object.assign({}, (d.videoNode && typeof d.videoNode === "object") ? d.videoNode : {});
        if (work && sid && C() && typeof C().findShot === "function") {
          const f0 = C().findShot(work, sid);
          if (f0 && f0.shot && f0.shot.videoNode) vn0 = Object.assign({}, f0.shot.videoNode, vn0);
        }
        const eng0 = String(vn0.engineType || "").toLowerCase();
        const cloud0 = !!(vn0.useCloudCompute || d.useCloudCompute || eng0 === "cloud_compute");
        if (eng0 === "local_h3" && !cloud0) continue;
        items.push(buildVideoConfirmItem(work, sid, d));
      }
      if (!items.length) return { paid: false };
      const totalSec = items.reduce((a, it) => a + (Number(it.durationSec) || 0), 0);
      const provSet = Array.from(new Set(items.map((it) => it.provider)));
      return {
        paid: true,
        title: items.length > 1 ? `MCP 批量生成视频确认（${items.length} 个片段）` : "MCP 生成视频确认",
        costSource: provSet.join("、") || "云端视频 API / MCP 平台",
        summary: items.length > 1
          ? `将提交 ${items.length} 个视频生成任务（合计约 ${Math.round(totalSec * 10) / 10}s），将消耗平台点数或 API 余额。`
          : `将为片段「${items[0].shotLabel}」提交视频生成任务（${items[0].provider} · ${items[0].model} · ${items[0].durationSec}s · ${items[0].resolution}），将消耗平台点数或 API 余额。`,
        items,
      };
    }
    if (act === "video_fix_generate") {
      if (String(d.resumeTaskId || "").trim()) return { paid: false };
      let engType = String(d.engineType || "").toLowerCase();
      let useCloud = !!(d.useCloudCompute || engType === "cloud_compute");
      let modelLabel = String(d.model || d.providerId || "");
      if (work && work.videoFixConfigs && C() && typeof C().resolveVideoFixTarget === "function") {
        const tgt = C().resolveVideoFixTarget(work, {
          shotId: p.shotId || d.shotId,
          takeId: p.takeId || d.takeId,
          assetId: p.assetId || d.assetId,
          chapterId: p.chapterId || d.chapterId,
          videoPath: d.videoPath,
        });
        const saved = tgt && work.videoFixConfigs[tgt.key];
        if (saved) {
          if (!engType) engType = String(saved.engineType || "").toLowerCase();
          if (!useCloud && engType === "cloud_compute") useCloud = true;
          if (!modelLabel) modelLabel = String(saved.model || saved.providerId || "");
        }
      }
      if (engType === "local_h3" && !useCloud) return { paid: false };
      return {
        paid: true,
        title: "MCP 视频修复生成确认",
        costSource: useCloud ? "共享云端算力" : (modelLabel || "云端视频 API / MCP 平台"),
        summary: `将基于源视频提交修复生成任务（产物保存为 fix 备选），将消耗平台点数或 API 余额。`,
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
        summary: `将为片段「${describeShot(work, p.shotId)}」合成对白配音，可能消耗云端语音额度。`,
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

  /* 生成视频确认窗（列表形态）：每个视频都能看到片段名 / 服务商 / 模型 / 时长 / 分辨率 / 预估费用，
     并可逐个取消勾选；弹窗打开期间新到达的 generate_shot_video 请求会自动合并追加到同一个列表。 */
  let videoConfirmSession = null;

  function confirmVideoGenBatch(info) {
    return new Promise((resolve) => {
      const entry = {
        info,
        resolve,
        items: (Array.isArray(info.items) ? info.items : []).map((it) => Object.assign({}, it, { checked: true })),
      };
      if (videoConfirmSession && !videoConfirmSession.closed) {
        videoConfirmSession.add(entry);
        return;
      }
      videoConfirmSession = openVideoConfirmSession(entry);
    });
  }

  function openVideoConfirmSession(first) {
    const entries = [first];
    const session = { closed: false, add: (e) => { entries.push(e); render(); } };

    const mask = document.createElement("div");
    mask.className = "dr-modal-mask dr-mcp-confirm-mask";
    mask.setAttribute("role", "dialog");
    mask.setAttribute("aria-modal", "true");
    mask.dataset.drPersistent = "1";
    const card = document.createElement("div");
    card.className = "dr-mcp-confirm-card is-wide";

    const hd = document.createElement("div");
    hd.className = "dr-mcp-confirm-hd";
    const hdTitle = document.createElement("span");
    const xBtn = document.createElement("button");
    xBtn.type = "button";
    xBtn.className = "dr-btn xs";
    xBtn.textContent = "✕";
    hd.append(hdTitle, xBtn);

    const bd = document.createElement("div");
    bd.className = "dr-mcp-confirm-bd";
    const warn = document.createElement("div");
    warn.textContent = "外部 Agent 或 MCP 正在请求提交以下视频生成任务，将消耗平台点数或 API 余额。可逐个取消勾选，确认后放行勾选项：";
    const sumEl = document.createElement("div");
    sumEl.className = "dr-mcp-confirm-sum";
    const listEl = document.createElement("div");
    listEl.className = "dr-mcp-confirm-list";
    bd.append(warn, sumEl, listEl);

    const ft = document.createElement("div");
    ft.className = "dr-mcp-confirm-ft";
    const toggleBtn = document.createElement("button");
    toggleBtn.type = "button";
    toggleBtn.className = "dr-btn sm";
    toggleBtn.textContent = "全选 / 全不选";
    const spacer = document.createElement("span");
    spacer.style.flex = "1";
    const rejectBtn = document.createElement("button");
    rejectBtn.type = "button";
    rejectBtn.className = "dr-btn sm";
    rejectBtn.textContent = "全部拒绝";
    const allowBtn = document.createElement("button");
    allowBtn.type = "button";
    allowBtn.className = "dr-btn sm pri";
    ft.append(toggleBtn, spacer, rejectBtn, allowBtn);
    card.append(hd, bd, ft);
    mask.appendChild(card);

    const allItems = () => entries.reduce((acc, e) => acc.concat(e.items), []);

    function render() {
      const items = allItems();
      const chosen = items.filter((it) => it.checked);
      const totalSec = chosen.reduce((a, it) => a + (Number(it.durationSec) || 0), 0);
      hdTitle.textContent = `⚠ MCP 生成视频确认（${items.length} 个片段）`;
      const provs = Array.from(new Set(chosen.map((it) => it.provider))).join("、") || "—";
      sumEl.textContent = `已选 ${chosen.length} / ${items.length} 个 · 合计约 ${Math.round(totalSec * 10) / 10}s · 服务商：${provs}`;
      allowBtn.textContent = `允许执行选中 (${chosen.length})`;
      allowBtn.disabled = chosen.length === 0;
      const prevScroll = listEl.scrollTop;
      listEl.innerHTML = "";
      items.forEach((it, idx) => {
        const row = document.createElement("label");
        row.className = "dr-mcp-confirm-item" + (it.checked ? "" : " is-off");
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = !!it.checked;
        cb.onchange = () => { it.checked = cb.checked; render(); };
        const body = document.createElement("div");
        body.className = "dr-mcp-confirm-item-body";
        const t = document.createElement("div");
        t.className = "dr-mcp-confirm-item-title";
        t.textContent = `${idx + 1}. ${it.shotLabel}`;
        const chips = document.createElement("div");
        chips.className = "dr-mcp-confirm-chips";
        [
          it.provider,
          it.model,
          `${it.durationSec}s`,
          it.resolution,
          it.ratio,
          it.cost ? `预估 ${it.cost}` : "",
        ].filter(Boolean).forEach((txt) => {
          const c = document.createElement("span");
          c.className = "dr-mcp-confirm-chip";
          c.textContent = txt;
          chips.appendChild(c);
        });
        body.append(t, chips);
        if (it.promptHead) {
          const pr = document.createElement("div");
          pr.className = "dr-mcp-confirm-item-prompt";
          pr.textContent = it.promptHead;
          body.appendChild(pr);
        }
        row.append(cb, body);
        listEl.appendChild(row);
      });
      listEl.scrollTop = prevScroll;
    }

    const finish = (ok) => {
      if (session.closed) return;
      session.closed = true;
      document.removeEventListener("keydown", onKey, true);
      if (mask.parentNode) mask.parentNode.removeChild(mask);
      if (videoConfirmSession === session) videoConfirmSession = null;
      for (const e of entries) {
        if (!ok) { e.resolve(false); continue; }
        const allowed = e.items.filter((it) => it.checked).map((it) => it.id);
        e.info.allowedIds = allowed;
        e.resolve(allowed.length > 0);
      }
    };
    const onKey = (ev) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        finish(false);
      }
    };
    toggleBtn.onclick = () => {
      const items = allItems();
      const anyOn = items.some((it) => it.checked);
      items.forEach((it) => { it.checked = !anyOn; });
      render();
    };
    xBtn.onclick = () => finish(false);
    rejectBtn.onclick = () => finish(false);
    allowBtn.onclick = () => finish(true);
    document.addEventListener("keydown", onKey, true);
    render();
    document.body.appendChild(mask);
    allowBtn.focus();
    return session;
  }

  function confirmPaidDirectorMcpAction(info) {
    if (typeof document === "undefined" || !document.body) {
      return Promise.resolve(false);
    }
    if (info && info.action === "generate_shot_video" && Array.isArray(info.items) && info.items.length) {
      return confirmVideoGenBatch(info);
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
      warn.textContent = "外部 Agent 或 MCP 正在请求执行可能产生费用、额度或算力消耗的操作，请人工确认是否放行：";
      if (info && info.previewImagePath) {
        const pvRow = document.createElement("div");
        pvRow.style.cssText = "display:flex;align-items:center;gap:10px;padding:6px 8px;border:1px solid var(--bd);border-radius:6px;background:var(--bg2);";
        const pvImg = document.createElement("img");
        const normP = String(info.previewImagePath).replace(/\\/g, "/");
        pvImg.src = /^file:\/\//i.test(normP) ? normP : `file:///${normP.replace(/^\/+/, "")}`;
        pvImg.style.cssText = "width:64px;height:64px;object-fit:cover;border-radius:4px;flex-shrink:0;border:1px solid var(--bd);";
        pvImg.onerror = () => { pvImg.style.display = "none"; };
        const pvCap = document.createElement("span");
        pvCap.style.cssText = "font-size:11.5px;color:var(--mu);word-break:break-all;";
        pvCap.textContent = `源图：${String(info.previewImagePath).split(/[\\/]/).pop() || info.previewImagePath}`;
        pvRow.append(pvImg, pvCap);
        bd.appendChild(pvRow);
      }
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

  async function runBatchShotVideos(p, data, ids, allowed) {
    const lw = await loadFullWork(p.workId);
    const work = lw.error ? null : lw.work;
    const allowSet = Array.isArray(allowed) ? new Set(allowed) : null;
    const restData = Object.assign({}, data);
    delete restData.shotIds;
    delete restData.concurrency;
    let anyDep = false;
    if (work && C() && typeof C().detectShotPrevTailDependency === "function") {
      for (const sid of ids) {
        const f = C().findShot(work, sid);
        if (f && f.shot) {
          const dep = C().detectShotPrevTailDependency(f.shot, f.chapter);
          if (dep && dep.enabled) { anyDep = true; break; }
        }
      }
    }
    // 含「上一镜尾帧」依赖时必须串行（并发会导致首帧无法提取）
    const conc = anyDep ? 1 : Math.max(1, Math.min(6, Math.round(Number(data.concurrency) || 3)));
    const results = new Array(ids.length);
    let next = 0;
    const worker = async () => {
      while (true) {
        const i = next++;
        if (i >= ids.length) break;
        const sid = ids[i];
        const lbl = describeShot(work, sid);
        if (allowSet && !allowSet.has(sid)) {
          results[i] = { shotId: sid, shotLabel: lbl, ok: false, rejectedByUser: true, error: "用户在确认窗中取消了该片段" };
          continue;
        }
        if (conc > 1 && i > 0 && i < conc) await new Promise((res) => setTimeout(res, 350 * i));
        try {
          const r = await execute("generate_shot_video", { workId: p.workId, chapterId: p.chapterId, shotId: sid, data: restData }, { fromUi: true });
          results[i] = {
            shotId: sid,
            shotLabel: lbl,
            ok: !!(r && r.ok),
            error: (r && r.error) || "",
            taskId: (r && r.taskId) || "",
            canResume: !!(r && r.canResume),
            path: (r && r.path) || "",
            takeSuffix: (r && r.take && r.take.suffix) || "",
          };
        } catch (e) {
          results[i] = { shotId: sid, shotLabel: lbl, ok: false, error: String((e && e.message) || e), taskId: (e && e.taskId) || "" };
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(conc, ids.length) }, worker));
    const okCount = results.filter((r) => r && r.ok).length;
    return { ok: okCount === ids.length, total: ids.length, okCount, failCount: ids.length - okCount, concurrency: conc, results };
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
    let allowedVideoIds = null;
    if (!fromUi) {
      let workForAssess = null;
      if (p.workId && ["generate_shot_image", "generate_asset_image", "refine_asset_image", "generate_shot_video", "video_fix_generate", "generate_asset_audio", "generate_shot_tts", "previz_sketch_generate", "previz_sketch_batch_generate"].includes(act)) {
        const lw0 = await loadFullWork(p.workId);
        if (!lw0.error) workForAssess = lw0.work;
      }
      const risk = assessPaidDirectorOp(act, p, workForAssess);
      if (risk && risk.paid) {
        const riskInfo = Object.assign({ action: act }, risk);
        const ok = (meta && meta.autoConfirmForTest === true)
          ? true
          : await confirmPaidDirectorMcpAction(riskInfo);
        if (!ok) {
          return {
            ok: false,
            rejectedByUser: true,
            error: "用户拒绝了本次产生云端/算力开销的 MCP 操作",
          };
        }
        if (Array.isArray(riskInfo.allowedIds)) allowedVideoIds = riskInfo.allowedIds;
      }
    }

    // MCP 批量生成视频：data.shotIds（已经过上方合并确认窗）
    if (act === "generate_shot_video" && !String(data.resumeTaskId || "").trim()) {
      const batchIds = collectBatchShotIds(p);
      if (batchIds.length) return await runBatchShotVideos(p, data, batchIds, allowedVideoIds);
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
          voiceAssets: voiceAssets.map(({ scope, chapterId, asset }) => {
            const ap = C().createDefaultAudioProfile(asset.audioProfile, asset.voiceBinding);
            return {
              id: asset.id,
              name: asset.name,
              kind: asset.kind,
              scope,
              chapterId: chapterId || "",
              audioProfile: ap,
              standardReady: !!(ap.refAudioPath || ap.voicePresetId),
              voiceSetting: ap.voiceSetting || "",
              voiceDesignPrompt: ap.voiceDesignPrompt || "",
              voiceDesignPromptTier: ap.voiceDesignPromptTier || "brief",
              voiceDesignCount: ap.voiceDesignCount || 3,
              voiceDesignCandidates: ap.voiceDesignCandidates || [],
              voiceEmotions: ap.voiceEmotions || [],
              mediaPath: asset.mediaPath || "",
            };
          }),
          emotionPresets: C().VOICE_EMOTION_PRESETS || [],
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
          voiceSetting: data.voiceSetting !== undefined ? String(data.voiceSetting) : curAp.voiceSetting,
          voiceDesignPrompt: data.voiceDesignPrompt !== undefined ? String(data.voiceDesignPrompt) : curAp.voiceDesignPrompt,
          voiceDesignPromptTier: data.voiceDesignPromptTier === "detail" ? "detail" : data.voiceDesignPromptTier === "brief" ? "brief" : curAp.voiceDesignPromptTier,
          voiceDesignLine: data.voiceDesignLine !== undefined ? String(data.voiceDesignLine) : curAp.voiceDesignLine,
          voiceDesignCount: data.voiceDesignCount !== undefined ? Math.max(1, Math.min(5, Math.round(Number(data.voiceDesignCount) || 3))) : curAp.voiceDesignCount,
          standardVoiceLabel: data.standardVoiceLabel !== undefined ? String(data.standardVoiceLabel) : curAp.standardVoiceLabel,
          standardVoiceId: data.standardVoiceId !== undefined ? String(data.standardVoiceId) : curAp.standardVoiceId,
        });
        if (data.adoptCandidateId) {
          const hitCand = (Array.isArray(nextAp.voiceDesignCandidates) ? nextAp.voiceDesignCandidates : []).find((c) => c && c.id === String(data.adoptCandidateId));
          if (!hitCand) return { ok: false, error: "找不到指定的候选参考语音：" + data.adoptCandidateId };
          if (hitCand.path) nextAp.refAudioPath = hitCand.path;
          if (hitCand.line) nextAp.refText = hitCand.line;
          if (hitCand.voiceId) nextAp.voicePresetId = hitCand.voiceId;
          nextAp.standardVoiceId = hitCand.id;
          if (hitCand.prompt && !nextAp.voiceDesignPrompt) nextAp.voiceDesignPrompt = hitCand.prompt;
        }
        if (data.clearStandardRef === true) {
          nextAp.refAudioPath = "";
          nextAp.refText = "";
          nextAp.voicePresetId = "";
          nextAp.standardVoiceId = "";
        }
        if (data.clearCandidates === true) {
          nextAp.voiceDesignCandidates = [];
          if (!nextAp.refAudioPath) nextAp.standardVoiceId = "";
        }
        if (data.deleteCandidateId) {
          const delId = String(data.deleteCandidateId);
          nextAp.voiceDesignCandidates = (nextAp.voiceDesignCandidates || []).filter((c) => c && c.id !== delId);
          if (nextAp.standardVoiceId === delId) nextAp.standardVoiceId = "";
        }
        if (data.deleteEmotionId) {
          const delEid = String(data.deleteEmotionId);
          nextAp.voiceEmotions = (nextAp.voiceEmotions || []).filter((e) => e && e.id !== delEid && e.emotion !== delEid);
        }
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

      case "voice_design_batch": {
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
        if (!asset) return { ok: false, error: "找不到目标角色或配音素材" };
        if (typeof eng.generateVoiceDesignCandidate !== "function") {
          return { ok: false, error: "generateVoiceDesignCandidate 执行器未就绪" };
        }
        const curAp = C().createDefaultAudioProfile(asset.audioProfile, asset.voiceBinding);
        const count = Math.max(1, Math.min(5, Math.round(Number(data.count ?? curAp.voiceDesignCount) || 3)));
        const setting = String(data.setting !== undefined ? data.setting : curAp.voiceSetting || "").trim();
        const tier = data.tier === "detail" ? "detail" : (data.tier === "brief" ? "brief" : (curAp.voiceDesignPromptTier || "brief"));
        let prompt = String(data.prompt !== undefined ? data.prompt : curAp.voiceDesignPrompt || "").trim();
        if (!prompt && setting && data.autoOptimizePrompt !== false && typeof eng.optimizeVoiceDesignPrompt === "function") {
          const opt = await eng.optimizeVoiceDesignPrompt({ name: asset.name, setting, tier });
          if (opt && opt.ok && opt.instruction) prompt = String(opt.instruction).trim();
        }
        if (!prompt) prompt = setting || asset.description || asset.name || "";
        if (!prompt) return { ok: false, error: "请提供音色设计描述（prompt 或 setting）" };

        let lines = Array.isArray(data.lines) ? data.lines.map((x) => String(x || "").trim()).filter(Boolean) : [];
        const baseLine = String(data.line !== undefined ? data.line : (curAp.voiceDesignLine || curAp.sampleLine || `你好，我是${asset.name || "角色"}，这是我的标准参考音色试听。`)).trim();
        if (!lines.length && data.autoGenerateLines && typeof eng.generateVoiceDesignLines === "function") {
          const lr = await eng.generateVoiceDesignLines({
            name: asset.name,
            setting: setting || prompt,
            instruction: prompt,
            count,
          });
          if (lr && lr.ok && Array.isArray(lr.lines) && lr.lines.length) {
            lines = lr.lines.map((x) => String(x || "").trim()).filter(Boolean);
          }
        }
        const prov = data.provider || data.providerId || curAp.provider || "auto";
        const model = data.model !== undefined ? data.model : curAp.model;
        const useCloud = data.useCloud !== undefined ? !!data.useCloud : !!curAp.useCloud;
        const speed = data.speed !== undefined ? Number(data.speed) || 1.0 : (Number(curAp.speed) || 1.0);
        const extVoiceCtx = meta && meta._voiceCtx ? meta._voiceCtx : null;
        const voiceRun = (!extVoiceCtx && typeof eng.beginVoiceRun === "function")
          ? eng.beginVoiceRun({
              workId: p.workId,
              assetId: asset.id,
              assetName: asset.name,
              preferEngine: prov,
              useCloud,
              stageMsg: `准备生成 ${count} 条参考音色…`,
              total: count,
              sub: "导演台 · 音色设计",
            })
          : null;

        const created = [];
        const errors = [];
        let designAborted = false;
        const importLocalAudio = async (srcPath, roleName) => {
          if (!srcPath) return "";
          if (api().directorImportMedia && lw.workDir) {
            const normS = String(srcPath).replace(/\\/g, "/").toLowerCase();
            const normD = String(lw.workDir).replace(/\\/g, "/").toLowerCase();
            if (!normS.startsWith(normD)) {
              const imp = await api().directorImportMedia({
                projectId: p.workId,
                srcPath,
                category: "audio",
                assetKind: "audio",
                assetName: `${asset.handle || asset.name || "voice"}_${roleName}`,
              });
              if (imp && imp.ok && imp.path) return imp.path;
            }
          }
          return srcPath;
        };

        try {
          for (let i = 0; i < count; i++) {
            if ((extVoiceCtx && extVoiceCtx.isAborted()) || (voiceRun && voiceRun.isAborted())) {
              designAborted = true;
              break;
            }
            const lineTxt = lines[i] || baseLine;
            const nid = `dir_vd_${asset.id}_${Date.now().toString(36)}_${i}`;
            const stageTxt = `正在生成候选 ${i + 1}/${count}…`;
            if (extVoiceCtx) {
              extVoiceCtx.setNodeId(nid);
              extVoiceCtx.updateStage(stageTxt);
            } else if (voiceRun) {
              voiceRun.setNodeId(nid);
              voiceRun.update({
                current: i + 1,
                stageMsg: stageTxt,
                pct: Math.max(8, Math.min(95, Math.round((i / count) * 100))),
              });
            }
            const r = await eng.generateVoiceDesignCandidate({
              asset,
              prompt,
              line: lineTxt,
              preferEngine: prov,
              model,
              useCloud,
              speed,
              prefix: data.prefix || "dirdesign",
              language: data.language || "zh",
              nodeId: nid,
            });
            if ((extVoiceCtx && extVoiceCtx.isAborted()) || (voiceRun && voiceRun.isAborted())) {
              designAborted = true;
              break;
            }
            if (!r || !r.ok || (!r.path && !r.voiceId)) {
              errors.push({ index: i + 1, error: (r && r.error) || "音色候选生成失败" });
              continue;
            }
            const finalPath = r.path ? await importLocalAudio(r.path, `cand${i + 1}`) : "";
            created.push({
              id: C().uid("vcand"),
              path: finalPath,
              prompt,
              line: lineTxt,
              engine: r.engine || "",
              model: r.model || "",
              voiceId: r.voiceId || "",
              seed: Number(r.seed) || 0,
              cfgScale: Number(r.cfgScale) || 0,
              durationSec: Number(r.durationSec) || 0,
              createdAt: C().nowIso(),
            });
          }
        } finally {
          if (voiceRun) voiceRun.end({ aborted: designAborted });
        }
        if (designAborted && !created.length) {
          return { ok: false, aborted: true, error: "已中断音色设计生成", errors };
        }
        if (!created.length) {
          return { ok: false, error: (errors[0] && errors[0].error) || "未能生成任何候选参考语音", errors };
        }
        const prevCands = data.replaceExisting ? [] : (Array.isArray(curAp.voiceDesignCandidates) ? curAp.voiceDesignCandidates : []);
        const nextCands = prevCands.concat(created);
        const nextAp = Object.assign({}, curAp, {
          provider: (data.provider || data.providerId) ? prov : curAp.provider,
          voiceSetting: setting,
          voiceDesignPrompt: prompt,
          voiceDesignPromptTier: tier,
          voiceDesignLine: baseLine,
          voiceDesignCount: count,
          voiceDesignCandidates: nextCands,
        });
        let adopted = null;
        if (Number.isInteger(Number(data.selectIndex)) && data.selectIndex !== undefined && data.selectIndex !== null) {
          const si = Number(data.selectIndex);
          if (si >= 0 && si < created.length) adopted = created[si];
        } else if (data.autoAdoptFirst === true && !nextAp.refAudioPath && !nextAp.voicePresetId) {
          adopted = created[0];
        }
        if (adopted) {
          if (adopted.path) nextAp.refAudioPath = adopted.path;
          if (adopted.line) nextAp.refText = adopted.line;
          if (adopted.voiceId) nextAp.voicePresetId = adopted.voiceId;
          nextAp.standardVoiceId = adopted.id;
        }
        const nextVb = Object.assign({}, asset.voiceBinding || {}, {
          engine: nextAp.provider,
          presetId: nextAp.voicePresetId,
          refAudio: nextAp.refAudioPath,
        });
        const nextAsset = Object.assign({}, asset, { audioProfile: nextAp, voiceBinding: nextVb });
        await op(scope === "chapter" ? "chapter_asset_upsert" : "global_asset_upsert", {
          workId: p.workId,
          chapterId: ch ? ch.id : p.chapterId,
          assetId: asset.id,
          data: nextAsset,
        });
        return {
          ok: true,
          scope,
          assetId: asset.id,
          candidates: created,
          allCandidates: nextCands,
          generatedCount: created.length,
          standardRef: adopted ? { id: adopted.id, path: adopted.path, voiceId: adopted.voiceId, refText: adopted.line } : null,
          errors,
        };
      }

      case "voice_batch_breeze": {
        const lw = await loadFullWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error };
        const onlyUnconfigured = data.onlyUnconfigured !== false;
        const count = Math.max(1, Math.min(5, Math.round(Number(data.count) || 1)));
        const speed = Number.isFinite(Number(data.speed)) && Number(data.speed) > 0 ? Number(data.speed) : 1.0;
        const tier = data.tier === "detail" ? "detail" : "brief";
        const useCloud = !!data.useCloud;
        const deriveEmotions = Array.isArray(data.deriveEmotions) ? data.deriveEmotions.filter(Boolean) : [];
        const skipExistingEmotions = data.skipExistingEmotions !== false;
        const overrides = (data.overrides && typeof data.overrides === "object") ? data.overrides : {};
        const filterIds = Array.isArray(data.characterIds) && data.characterIds.length
          ? new Set(data.characterIds.map((x) => String(x || "").trim()).filter(Boolean))
          : null;

        const allChars = [];
        for (const a of (lw.work.global && lw.work.global.assets) || []) {
          if (a && a.kind === "character") allChars.push({ scope: "global", chapterId: "", asset: a });
        }
        for (const c of lw.work.chapters || []) {
          for (const a of (c && c.assets) || []) {
            if (a && a.kind === "character") allChars.push({ scope: "chapter", chapterId: c.id, asset: a });
          }
        }
        const targets = filterIds ? allChars.filter((it) => filterIds.has(it.asset.id)) : allChars;
        if (!targets.length) {
          return { ok: true, total: 0, succeeded: 0, skipped: 0, failed: 0, results: [] };
        }

        const jobId = "vgen_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6);
        const jobs = window.__drVoiceGenJobs || (window.__drVoiceGenJobs = new Map());
        const engineLabel = useCloud ? "Breeze TTS 2（云算力）" : "Breeze TTS 2";
        let aborted = false;
        let runKey = "";
        const job = {
          jobId,
          workId: p.workId,
          assetId: "",
          assetName: "",
          engineLabel,
          stageMsg: "准备批量配音…",
          current: 0,
          total: targets.length,
          useCloud,
          activeNodeId: "",
          aborted: false,
          startedAt: Date.now(),
          cancel: null,
        };
        const emitVoiceGenState = (phase, extra) => {
          try {
            window.dispatchEvent(new CustomEvent("mtnode:director-voice-gen", {
              detail: Object.assign({
                phase,
                jobId,
                workId: p.workId,
                assetId: job.assetId,
                assetName: job.assetName,
                engineLabel: job.engineLabel,
                stageMsg: job.stageMsg,
                current: job.current,
                total: job.total,
                aborted: job.aborted,
                count: jobs.size,
              }, extra || {}),
            }));
          } catch (_) {}
        };
        const stopBatch = () => {
          if (aborted) {
            if (typeof eng.cancelActiveVoiceNode === "function") {
              eng.cancelActiveVoiceNode(job.activeNodeId, useCloud);
            }
            return;
          }
          aborted = true;
          job.aborted = true;
          job.stageMsg = `正在中断 ${engineLabel}…`;
          if (typeof eng.cancelActiveVoiceNode === "function") {
            eng.cancelActiveVoiceNode(job.activeNodeId, useCloud);
          }
          if (runKey && typeof eng.updateDirectorRun === "function") {
            eng.updateDirectorRun(runKey, { stateText: job.stageMsg });
          }
          emitVoiceGenState("aborting");
          try {
            if (typeof window.toast === "function") {
              window.toast(`已请求中断 ${engineLabel} 批量配音`, "warn");
            }
          } catch (_) {}
        };
        job.cancel = stopBatch;
        jobs.set(jobId, job);
        if (typeof eng.beginDirectorRun === "function") {
          runKey = eng.beginDirectorRun({
            key: jobId,
            title: `Breeze 2 批量配音（共 ${targets.length} 位）`,
            kindLabel: "Breeze 2 配音",
            sub: "导演台 · 角色库",
            modelName: engineLabel,
            useCloud,
            stateText: "准备批量配音…",
            pct: 2,
            expandQueue: true,
            stop: stopBatch,
            onJump: () => {
              try {
                if (window.MTDirector && typeof window.MTDirector.refreshUi === "function") {
                  void window.MTDirector.refreshUi({
                    workId: p.workId,
                    data: { switchView: true, tab: "global", globalMode: "characters" },
                  });
                }
              } catch (_) {}
            },
          });
        }
        job.runKey = runKey;
        emitVoiceGenState("start");
        const voiceCtx = {
          isAborted: () => aborted,
          setNodeId: (nid) => {
            job.activeNodeId = String(nid || "");
            if (runKey && typeof eng.updateDirectorRun === "function") {
              eng.updateDirectorRun(runKey, { activeNodeId: job.activeNodeId });
            }
          },
          updateStage: (msg) => {
            if (aborted) return;
            job.stageMsg = String(msg || "");
            if (runKey && typeof eng.updateDirectorRun === "function") {
              eng.updateDirectorRun(runKey, { stateText: job.stageMsg });
            }
            emitVoiceGenState("progress");
          },
        };

        const results = [];
        let succeeded = 0;
        let skipped = 0;
        let failed = 0;
        try {
          for (let idx = 0; idx < targets.length; idx++) {
            if (aborted) break;
            const it = targets[idx];
            const ast = it.asset;
            const ov = overrides[ast.id] && typeof overrides[ast.id] === "object" ? overrides[ast.id] : {};
            const curAp = C().createDefaultAudioProfile(ast.audioProfile, ast.voiceBinding);
            const hasStd = !!(String(curAp.refAudioPath || "").trim() || String(curAp.voicePresetId || "").trim());
            const existingEmos = new Set(
              (Array.isArray(curAp.voiceEmotions) ? curAp.voiceEmotions : [])
                .filter((e) => e && e.path)
                .map((e) => String(e.emotion || e.id || "").toLowerCase()),
            );
            const pendingEmos = deriveEmotions.filter((em) => {
              const key = String((typeof em === "string" ? em : (em && (em.emotion || em.id || em.label))) || "").toLowerCase();
              return key && (!skipExistingEmotions || !existingEmos.has(key));
            });
            if (onlyUnconfigured && hasStd && !pendingEmos.length) {
              skipped++;
              results.push({ assetId: ast.id, name: ast.name, status: "skipped", reason: "已有标准参考音色" });
              continue;
            }

            job.assetId = ast.id;
            job.assetName = ast.name || ast.handle || "角色";
            job.current = idx + 1;
            job.stageMsg = "正在生成参考音色…";
            const basePct = Math.max(5, Math.min(95, Math.round((idx / targets.length) * 100)));
            if (runKey && typeof eng.updateDirectorRun === "function") {
              eng.updateDirectorRun(runKey, {
                title: `Breeze 2 批量配音 · ${job.assetName} (${idx + 1}/${targets.length})`,
                stateText: job.stageMsg,
                pct: basePct,
              });
            }
            emitVoiceGenState("item_start");

            let itemOk = true;
            let itemErr = "";
            if (!hasStd || !onlyUnconfigured) {
              const specTxt = C().specToPlainText ? String(C().specToPlainText(ast.spec) || "").trim() : "";
              const defaultPrompt = String(
                ov.prompt !== undefined ? ov.prompt : (
                  curAp.voiceDesignPrompt ||
                  curAp.voiceSetting ||
                  ast.appearancePrompt ||
                  ast.description ||
                  specTxt.slice(0, 180) ||
                  `${ast.name || "角色"}，自然清晰的角色配音，吐字准确，富有表现力。`
                ),
              ).trim();
              const defaultLine = String(
                ov.line !== undefined ? ov.line : (
                  curAp.voiceDesignLine ||
                  curAp.sampleLine ||
                  `你好，我是${ast.name || "角色"}，这是我的标准参考音色试听。`
                ),
              ).trim();
            const autoAdoptFirst = data.autoAdoptFirst === true;
            const designData = {
              scope: it.scope,
              provider: "breeze",
              count: Math.max(1, Math.min(5, Math.round(Number(ov.count || count)))),
              speed,
              tier,
              useCloud,
              prompt: defaultPrompt,
              line: defaultLine,
              autoAdoptFirst,
            };
            if (data.selectIndex !== undefined && data.selectIndex !== null && Number.isInteger(Number(data.selectIndex))) {
              designData.selectIndex = Number(data.selectIndex);
            }
            const r1 = await execute("voice_design_batch", {
              workId: p.workId,
              chapterId: it.chapterId,
              assetId: ast.id,
              data: designData,
            }, { fromUi: true, _voiceCtx: voiceCtx });
              if (aborted) break;
              if (!r1 || !r1.ok) {
                itemOk = false;
                itemErr = (r1 && r1.error) || "Breeze 2 配音生成失败";
              }
            }

            if (itemOk && pendingEmos.length && !aborted && (hasStd || data.autoAdoptFirst === true)) {
              job.stageMsg = "正在衍生情绪…";
              if (runKey && typeof eng.updateDirectorRun === "function") {
                eng.updateDirectorRun(runKey, {
                  stateText: job.stageMsg,
                  pct: Math.min(98, Math.round(((idx + 0.6) / targets.length) * 100)),
                });
              }
              emitVoiceGenState("item_progress");
              const r2 = await execute("voice_emotion_derive", {
                workId: p.workId,
                chapterId: it.chapterId,
                assetId: ast.id,
                data: {
                  scope: it.scope,
                  emotions: pendingEmos,
                },
              }, { fromUi: true, _voiceCtx: voiceCtx });
              if (aborted) break;
              if (!r2 || !r2.ok) {
                itemOk = false;
                itemErr = (r2 && r2.error) || "情绪衍生失败";
              }
            }

            if (itemOk) {
              succeeded++;
              results.push({ assetId: ast.id, name: ast.name, status: "done" });
            } else {
              failed++;
              results.push({ assetId: ast.id, name: ast.name, status: "failed", error: itemErr });
            }
            emitVoiceGenState("item_done", { assetId: ast.id, ok: itemOk, error: itemErr || undefined });
          }
          return {
            ok: failed < targets.length || succeeded > 0 || skipped > 0,
            aborted,
            total: targets.length,
            succeeded,
            skipped,
            failed,
            results,
          };
        } finally {
          jobs.delete(jobId);
          if (runKey && typeof eng.endDirectorRun === "function") {
            eng.endDirectorRun(runKey, { aborted });
          }
          emitVoiceGenState("end", { succeeded, skipped, failed, aborted });
        }
      }

      case "voice_emotion_derive": {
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
        if (!asset) return { ok: false, error: "找不到目标角色或配音素材" };
        if (typeof eng.deriveVoiceEmotionRef !== "function") {
          return { ok: false, error: "deriveVoiceEmotionRef 执行器未就绪" };
        }
        const rawEmos = Array.isArray(data.emotions) ? data.emotions : (data.emotion ? [data] : []);
        if (!rawEmos.length) return { ok: false, error: "请指定要衍生的情绪列表（emotions）" };

        const curAp = C().createDefaultAudioProfile(asset.audioProfile, asset.voiceBinding);
        const hasStandardRef = !!(String(curAp.refAudioPath || "").trim() || String(curAp.voicePresetId || "").trim());
        if (!hasStandardRef) {
          return { ok: false, error: "该角色尚未设定标准参考音色，必须先通过 voice_design_batch 或 voice_bind 确立标准参考音色后再批量衍生情绪" };
        }
        const presets = C().VOICE_EMOTION_PRESETS || [];
        const existingEmos = Array.isArray(curAp.voiceEmotions) ? curAp.voiceEmotions.slice() : [];
        const errors = [];
        const derived = [];
        const extVoiceCtx = meta && meta._voiceCtx ? meta._voiceCtx : null;
        const emoProv = data.provider || data.providerId || curAp.provider || "auto";
        const emoCloud = data.useCloud !== undefined ? !!data.useCloud : !!curAp.useCloud;
        const voiceRun = (!extVoiceCtx && typeof eng.beginVoiceRun === "function")
          ? eng.beginVoiceRun({
              workId: p.workId,
              assetId: asset.id,
              assetName: asset.name,
              preferEngine: emoProv,
              useCloud: emoCloud,
              stageMsg: `准备衍生 ${rawEmos.length} 种情绪…`,
              total: rawEmos.length,
              sub: "导演台 · 情绪衍生",
            })
          : null;
        let emoAborted = false;

        const importLocalAudio = async (srcPath, roleName) => {
          if (!srcPath) return "";
          if (api().directorImportMedia && lw.workDir) {
            const normS = String(srcPath).replace(/\\/g, "/").toLowerCase();
            const normD = String(lw.workDir).replace(/\\/g, "/").toLowerCase();
            if (!normS.startsWith(normD)) {
              const imp = await api().directorImportMedia({
                projectId: p.workId,
                srcPath,
                category: "audio",
                assetKind: "audio",
                assetName: `${asset.handle || asset.name || "voice"}_emo_${roleName}`,
              });
              if (imp && imp.ok && imp.path) return imp.path;
            }
          }
          return srcPath;
        };

        try {
          for (let ei = 0; ei < rawEmos.length; ei++) {
            if ((extVoiceCtx && extVoiceCtx.isAborted()) || (voiceRun && voiceRun.isAborted())) {
              emoAborted = true;
              break;
            }
            const item = rawEmos[ei];
            const obj = typeof item === "string" ? { emotion: item } : (item && typeof item === "object" ? item : null);
            if (!obj) continue;
            const key = String(obj.emotion || obj.id || obj.label || "").trim();
            if (!key) continue;
            const preset = presets.find((pr) => pr.id.toLowerCase() === key.toLowerCase() || pr.label.toLowerCase() === key.toLowerCase()) || null;
            const emoId = preset ? preset.id : key;
            const emoLabel = String(obj.label || (preset && preset.label) || key).trim();
            const emoInst = String(obj.instruction || (preset && preset.instruction) || `情绪语气：${emoLabel}`).trim();
            const emoLine = String(obj.sampleLine || obj.line || (preset && preset.sampleLine) || curAp.sampleLine || curAp.voiceDesignLine || `这是${emoLabel}情绪下的参考语音。`).trim();
            const nid = `dir_vemo_${asset.id}_${Date.now().toString(36)}_${ei}`;
            const stageTxt = `正在衍生情绪「${emoLabel}」(${ei + 1}/${rawEmos.length})…`;
            if (extVoiceCtx) {
              extVoiceCtx.setNodeId(nid);
              extVoiceCtx.updateStage(stageTxt);
            } else if (voiceRun) {
              voiceRun.setNodeId(nid);
              voiceRun.update({
                current: ei + 1,
                stageMsg: stageTxt,
                pct: Math.max(8, Math.min(95, Math.round((ei / rawEmos.length) * 100))),
              });
            }
            const r = await eng.deriveVoiceEmotionRef({
              asset,
              emotion: emoId,
              label: emoLabel,
              instruction: emoInst,
              sampleLine: emoLine,
              preferEngine: emoProv,
              model: data.model !== undefined ? data.model : curAp.model,
              useCloud: emoCloud,
              speed: data.speed !== undefined ? Number(data.speed) || 1.0 : (Number(curAp.speed) || 1.0),
              nodeId: nid,
            });
            if ((extVoiceCtx && extVoiceCtx.isAborted()) || (voiceRun && voiceRun.isAborted())) {
              emoAborted = true;
              break;
            }
            if (!r || !r.ok || !r.path) {
              errors.push({ emotion: emoId, label: emoLabel, error: (r && r.error) || "衍生情绪失败" });
              continue;
            }
            const finalPath = await importLocalAudio(r.path, emoId);
            const idx = existingEmos.findIndex((e) => e && (e.emotion.toLowerCase() === emoId.toLowerCase() || (obj.id && e.id === obj.id)));
            const rec = {
              id: idx >= 0 ? existingEmos[idx].id : C().uid("vemo"),
              emotion: emoId,
              label: emoLabel,
              instruction: emoInst,
              sampleLine: emoLine,
              audioPath: finalPath,
              refText: emoLine,
              engine: r.engine || "",
              model: r.model || "",
              seed: Number(r.seed) || 0,
              cfgScale: Number(r.cfgScale) || 0,
              durationSec: Number(r.durationSec) || 0,
              createdAt: C().nowIso(),
            };
            if (idx >= 0) existingEmos[idx] = rec;
            else existingEmos.push(rec);
            derived.push(rec);
          }
        } finally {
          if (voiceRun) voiceRun.end({ aborted: emoAborted });
        }
        if (emoAborted && !derived.length) {
          return { ok: false, aborted: true, error: "已中断情绪衍生", errors };
        }
        if (!derived.length) {
          return { ok: false, error: (errors[0] && errors[0].error) || "未能衍生任何情绪参考语音", errors };
        }
        const nextAp = Object.assign({}, curAp, { voiceEmotions: existingEmos });
        const nextAsset = Object.assign({}, asset, { audioProfile: nextAp });
        await op(scope === "chapter" ? "chapter_asset_upsert" : "global_asset_upsert", {
          workId: p.workId,
          chapterId: ch ? ch.id : p.chapterId,
          assetId: asset.id,
          data: nextAsset,
        });
        return { ok: true, scope, assetId: asset.id, derived, voiceEmotions: existingEmos, derivedCount: derived.length, errors };
      }

      case "voice_generate_asset": {
        const lw = await loadFullWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error };
        const wantId = p.assetId || data.assetId;
        if (!wantId) return { ok: false, error: "缺少 assetId" };
        let srcScope = "global";
        let srcCh = null;
        let charAsset = (lw.work.global.assets || []).find((a) => a && a.id === wantId) || null;
        if (!charAsset) {
          for (const c of lw.work.chapters || []) {
            const hit = (c.assets || []).find((a) => a && a.id === wantId);
            if (hit) { charAsset = hit; srcCh = c; srcScope = "chapter"; break; }
          }
        }
        if (!charAsset) return { ok: false, error: "找不到目标角色或配音素材" };
        if (typeof eng.synthesizeVoiceAudioFromVariant !== "function") {
          return { ok: false, error: "synthesizeVoiceAudioFromVariant 执行器未就绪" };
        }
        const text = String(data.text || "").trim();
        if (!text) return { ok: false, error: "请提供要合成的台词文本（data.text）" };
        const variantIds = Array.isArray(data.variantIds) && data.variantIds.length
          ? data.variantIds.map((x) => String(x || "standard").trim() || "standard")
          : [String(data.variantId || "standard").trim() || "standard"];
        const targetScope = data.scope === "chapter" && (p.chapterId || srcCh) ? "chapter" : "global";
        const targetChId = targetScope === "chapter" ? (p.chapterId || (srcCh && srcCh.id) || "") : "";
        const lineSnip = text.replace(/\s+/g, " ").slice(0, 12);
        const createdAssets = [];
        const errors = [];
        const synProv = data.provider || data.providerId || (charAsset.audioProfile && charAsset.audioProfile.provider) || "auto";
        const synCloud = data.useCloud !== undefined ? !!data.useCloud : !!(charAsset.audioProfile && charAsset.audioProfile.useCloud);
        const voiceRun = typeof eng.beginVoiceRun === "function"
          ? eng.beginVoiceRun({
              workId: p.workId,
              assetId: charAsset.id,
              assetName: charAsset.name,
              preferEngine: synProv,
              useCloud: synCloud,
              stageMsg: `正在合成语音素材 (${variantIds.length} 条)…`,
              total: variantIds.length,
              sub: "导演台 · 台词配音",
            })
          : null;
        let synAborted = false;

        try {
          for (let vi = 0; vi < variantIds.length; vi++) {
            if (voiceRun && voiceRun.isAborted()) { synAborted = true; break; }
            const vid = variantIds[vi];
            const nid = `dir_vsyn_${charAsset.id}_${Date.now().toString(36)}_${vi}`;
            if (voiceRun) {
              voiceRun.setNodeId(nid);
              voiceRun.update({
                current: vi + 1,
                stageMsg: `正在合成语音素材 (${vi + 1}/${variantIds.length})…`,
                pct: Math.max(8, Math.min(95, Math.round((vi / variantIds.length) * 100))),
              });
            }
            const r = await eng.synthesizeVoiceAudioFromVariant({
              asset: charAsset,
              variantId: vid,
              text,
              extraInstruction: data.extraInstruction || "",
              preferEngine: data.provider || data.providerId || undefined,
              model: data.model,
              useCloud: data.useCloud,
              speed: data.speed,
              nodeId: nid,
            });
            if (voiceRun && voiceRun.isAborted()) { synAborted = true; break; }
            if (!r || !r.ok || !r.path) {
              errors.push({ variantId: vid, error: (r && r.error) || "语音合成失败" });
              continue;
            }
            let finalPath = r.path;
            if (api().directorImportMedia && lw.workDir) {
              const normS = String(finalPath).replace(/\\/g, "/").toLowerCase();
              const normD = String(lw.workDir).replace(/\\/g, "/").toLowerCase();
              if (!normS.startsWith(normD)) {
                const imp = await api().directorImportMedia({
                  projectId: p.workId,
                  srcPath: finalPath,
                  category: "audio",
                  assetKind: "audio",
                  assetName: `${charAsset.handle || charAsset.name || "voice"}_${r.emotion || vid}`,
                });
                if (imp && imp.ok && imp.path) finalPath = imp.path;
              }
            }
            const baseName = String(data.name || "").trim();
            const finalName = baseName
              ? (variantIds.length > 1 ? `${baseName} · ${r.variantLabel}` : baseName)
              : `${charAsset.name || "角色"} · ${r.variantLabel} · ${lineSnip}`;
            const newAudioAsset = C().createDefaultAsset({
              kind: "audio",
              name: finalName,
              description: `${charAsset.name || "角色"}（${r.variantLabel}）：${text}`,
              mediaPath: finalPath,
              placeholder: false,
              audioProfile: {
                role: "voice",
                characterId: charAsset.id,
                provider: data.provider || (charAsset.audioProfile && charAsset.audioProfile.provider) || "auto",
                model: r.model || (charAsset.audioProfile && charAsset.audioProfile.model) || "",
                voicePresetId: (charAsset.audioProfile && charAsset.audioProfile.voicePresetId) || "",
                deepseekVoice: (charAsset.audioProfile && charAsset.audioProfile.deepseekVoice) || "stella",
                refAudioPath: finalPath,
                refText: text,
                sampleLine: text,
                instruction: String(data.extraInstruction || "").trim(),
                durationSec: Number(r.durationSec) || 0,
              },
              refGallery: [{
                id: C().uid("rg"),
                label: `${r.variantLabel} · ${r.engine || "TTS"}`,
                role: "master",
                path: finalPath,
                isPrimary: true,
                prompt: text,
              }],
            });
            const saved = await op(targetScope === "chapter" ? "chapter_asset_upsert" : "global_asset_upsert", {
              workId: p.workId,
              chapterId: targetChId || undefined,
              data: newAudioAsset,
            });
            if (saved && saved.ok && saved.asset) {
              createdAssets.push({
                asset: saved.asset,
                path: finalPath,
                variantId: r.variantId,
                variantLabel: r.variantLabel,
                emotion: r.emotion,
                engine: r.engine || "",
                durationSec: Number(r.durationSec) || 0,
              });
              if (data.addToTimeline && (p.chapterId || targetChId)) {
                await op("timeline_edit", {
                  workId: p.workId,
                  chapterId: p.chapterId || targetChId,
                  ops: [{
                    type: "add_clip",
                    trackId: data.trackId || "a1",
                    kind: "audio",
                    label: saved.asset.name,
                    path: finalPath,
                    timelineStartSec: Number(data.startSec) || 0,
                    durationSec: Math.max(1, Number(r.durationSec) || 4),
                    sourceDurationSec: Number(r.durationSec) > 0 ? Number(r.durationSec) : undefined,
                  }],
                });
              }
            } else {
              errors.push({ variantId: vid, error: (saved && saved.error) || "写入音频素材失败" });
            }
          }
        } finally {
          if (voiceRun) voiceRun.end({ aborted: synAborted });
        }
        if (synAborted && !createdAssets.length) {
          return { ok: false, aborted: true, error: "已中断语音合成", errors };
        }
        if (!createdAssets.length) {
          return { ok: false, error: (errors[0] && errors[0].error) || "未能生成任何语音音频素材", errors };
        }
        return { ok: true, scope: targetScope, assets: createdAssets, count: createdAssets.length, srcScope, errors };
      }

      case "voice_test_line": {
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
        if (!asset) return { ok: false, error: "找不到目标角色或配音素材" };
        const curAp = C().createDefaultAudioProfile(asset.audioProfile, asset.voiceBinding);
        const curClips = Array.isArray(curAp.voiceTestClips) ? curAp.voiceTestClips.slice() : [];
        const mode = String(data.mode || "generate").toLowerCase();
        if (mode === "list") {
          return { ok: true, scope, assetId: asset.id, clips: curClips };
        }
        if (mode === "delete") {
          const cid = String(data.clipId || data.id || "").trim();
          const nextClips = curClips.filter((x) => x && x.id !== cid);
          const nextAp = Object.assign({}, curAp, { voiceTestClips: nextClips });
          await op(scope === "chapter" ? "chapter_asset_upsert" : "global_asset_upsert", {
            workId: p.workId,
            chapterId: ch ? ch.id : p.chapterId,
            assetId: asset.id,
            data: Object.assign({}, asset, { audioProfile: nextAp }),
          });
          return { ok: true, scope, assetId: asset.id, clips: nextClips };
        }
        if (mode === "clear") {
          const nextAp = Object.assign({}, curAp, { voiceTestClips: [] });
          await op(scope === "chapter" ? "chapter_asset_upsert" : "global_asset_upsert", {
            workId: p.workId,
            chapterId: ch ? ch.id : p.chapterId,
            assetId: asset.id,
            data: Object.assign({}, asset, { audioProfile: nextAp }),
          });
          return { ok: true, scope, assetId: asset.id, clips: [] };
        }
        const hasStd = !!(String(curAp.refAudioPath || "").trim() || String(curAp.voicePresetId || "").trim() || (curAp.provider === "deepseek_tts" && curAp.deepseekVoice));
        if (!hasStd) {
          return { ok: false, error: "请先设置标准参考音色后使用台词测试" };
        }
        if (typeof eng.synthesizeVoiceAudioFromVariant !== "function") {
          return { ok: false, error: "synthesizeVoiceAudioFromVariant 执行器未就绪" };
        }
        const text = String(data.text || "").trim();
        if (!text) return { ok: false, error: "请提供要测试的台词文本（data.text）" };
        const variantId = String(data.variantId || "standard").trim() || "standard";
        const extraInstruction = String(data.extraInstruction || data.instruction || "").trim();
        const prov = data.provider || data.providerId || curAp.provider || "auto";
        const useCloud = data.useCloud !== undefined ? !!data.useCloud : !!curAp.useCloud;
        const speed = Number.isFinite(Number(data.speed)) && Number(data.speed) > 0 ? Number(data.speed) : (Number(curAp.speed) || 1.0);
        const nid = `dir_vtest_${asset.id}_${Date.now().toString(36)}`;
        const voiceRun = typeof eng.beginVoiceRun === "function"
          ? eng.beginVoiceRun({
              workId: p.workId,
              assetId: asset.id,
              assetName: asset.name,
              preferEngine: prov,
              useCloud,
              nodeId: nid,
              stageMsg: "正在合成台词测试音频…",
              sub: "导演台 · 台词测试",
            })
          : null;
        let r;
        let aborted = false;
        try {
          r = await eng.synthesizeVoiceAudioFromVariant({
            asset,
            variantId,
            text,
            extraInstruction,
            preferEngine: prov,
            model: data.model !== undefined ? data.model : curAp.model,
            useCloud,
            speed,
            nodeId: nid,
          });
          if (voiceRun && voiceRun.isAborted()) {
            aborted = true;
            return { ok: false, aborted: true, error: "已中断台词测试合成" };
          }
        } finally {
          if (voiceRun) voiceRun.end({ aborted });
        }
        if (!r || !r.ok || !r.path) return r || { ok: false, error: "台词测试合成失败" };
        let finalPath = r.path;
        if (api().directorImportMedia && lw.workDir) {
          const normS = String(finalPath).replace(/\\/g, "/").toLowerCase();
          const normD = String(lw.workDir).replace(/\\/g, "/").toLowerCase();
          if (!normS.startsWith(normD)) {
            const imp = await api().directorImportMedia({
              projectId: p.workId,
              srcPath: finalPath,
              category: "audio",
              assetKind: "audio",
              assetName: `${asset.handle || asset.name || "voice"}_test`,
            });
            if (imp && imp.ok && imp.path) finalPath = imp.path;
          }
        }
        const clip = {
          id: C().uid("vtest"),
          path: finalPath,
          text,
          instruction: extraInstruction,
          variantId: r.variantId || variantId,
          variantLabel: r.variantLabel || "标准参考音色",
          engine: r.engine || "",
          model: r.model || "",
          speed,
          durationSec: Number(r.durationSec) || 0,
          createdAt: C().nowIso(),
        };
        const nextClips = [clip].concat(curClips);
        const nextAp = Object.assign({}, curAp, { voiceTestClips: nextClips });
        await op(scope === "chapter" ? "chapter_asset_upsert" : "global_asset_upsert", {
          workId: p.workId,
          chapterId: ch ? ch.id : p.chapterId,
          assetId: asset.id,
          data: Object.assign({}, asset, { audioProfile: nextAp }),
        });
        return { ok: true, scope, assetId: asset.id, clip, clips: nextClips };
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
        let modelEntry = null;
        if (typeof eng.listAllImageEngines === "function") {
          const allImg = await eng.listAllImageEngines();
          if (data.imageEngineId) {
            modelEntry = allImg.find((m) => m && m.id === data.imageEngineId) || null;
          }
          if (!modelEntry && data.providerId) {
            modelEntry = allImg.find((m) => m && m.providerId === data.providerId && (!data.model || m.model === data.model)) || null;
          }
          if (!modelEntry && lw.work.look && lw.work.look.defaultImageEngineId) {
            modelEntry = allImg.find((m) => m && m.id === lw.work.look.defaultImageEngineId) || null;
          }
          if (!modelEntry) {
            modelEntry = allImg.find((m) => m && m.healthy) || allImg[0] || null;
          }
        }
        if (!modelEntry) {
          const probed = await eng.probeAllBackends();
          modelEntry = eng.resolveEngineById(probed.matrix, data.imageEngineId || lw.work.look.defaultImageEngineId, "image", "t2i");
        }
        if (!modelEntry) return { ok: false, error: "无可用生图引擎" };
        const targets = Array.isArray(asset.promptTargets) ? asset.promptTargets : [];
        const tgt = (data.targetId ? targets.find((t) => t.targetId === data.targetId) : null)
          || (asset.activePromptTargetId ? targets.find((t) => t.targetId === asset.activePromptTargetId) : null)
          || null;
        const prompt = String(data.prompt || (tgt && tgt.prompt) || asset.appearancePrompt || C().specToPlainText(asset.spec) || asset.description || asset.name);
        const negative = String(data.negative || data.negativePrompt || (tgt && tgt.negativePrompt) || lw.work.look.negativePrompt || "");
        const count = Math.max(1, Math.min(6, Math.round(Number(data.count) || 1)));
        const size = String(data.size || "").trim() || "auto";
        const useRefs = data.useRefs === true || (Array.isArray(data.refs) && data.refs.length > 0);
        const refs = Array.isArray(data.refs)
          ? data.refs.filter(Boolean)
          : useRefs
            ? (Array.isArray(asset.refImages) ? asset.refImages.filter(Boolean) : [])
            : [];
        const baseSeed = Number.isFinite(Number(data.seed)) ? Number(data.seed) : -1;
        const targetRefId = String(data.targetRefId || "").trim();
        const asCandidates = data.asCandidates === true || (count > 1 && data.registerMode !== "all");
        const generated = [];
        const errors = [];
        for (let i = 0; i < count; i++) {
          const r = await eng.generateImage({
            project: lw.work,
            modelEntry,
            prompt,
            negative,
            refs,
            seed: baseSeed >= 0 ? baseSeed + i : -1,
            useCloud: !!data.useCloudCompute,
            size,
            imgQuality: data.imgQuality || "",
            imgBackground: data.imgBackground || "",
            steps: data.steps,
            cfg: data.cfg,
            prefix: asset.name,
          });
          if (r && r.ok && r.path) generated.push(r);
          else errors.push((r && r.error) || "生图失败");
        }
        if (!generated.length) return { ok: false, error: errors[0] || "生图失败" };
        const newCands = generated.map((g) => ({
          id: C().uid("icand"),
          path: g.path,
          prompt,
          negativePrompt: negative,
          model: g.model || modelEntry.label || "",
          engineId: modelEntry.id || "",
          size: g.size || size,
          seed: Number.isFinite(Number(g.seed)) ? Number(g.seed) : -1,
          createdAt: C().nowIso(),
          targetRefId,
        }));
        const nextAsset = Object.assign({}, asset);
        if (asCandidates) {
          nextAsset.imageCandidates = (Array.isArray(asset.imageCandidates) ? asset.imageCandidates.slice() : []).concat(newCands);
        } else {
          const first = generated[0];
          nextAsset.mediaPath = first.path;
          nextAsset.placeholder = false;
          nextAsset.turnaround = Object.assign({}, asset.turnaround || {}, { front: first.path });
          nextAsset.addRefs = generated.map((g, gi) => ({
            id: gi === 0 && targetRefId ? targetRefId : undefined,
            path: g.path,
            role: "concept",
            label: count > 1 ? `AI 生成图 ${gi + 1}` : "AI 生成图",
            isPrimary: gi === 0 && !targetRefId,
            prompt,
            negativePrompt: negative,
            model: g.model || modelEntry.label || "",
          }));
        }
        const saveRes = await op(scope === "chapter" ? "chapter_asset_upsert" : "global_asset_upsert", {
          workId: p.workId,
          chapterId: ch ? ch.id : p.chapterId,
          assetId: asset.id,
          data: nextAsset,
        });
        return {
          ok: true,
          scope,
          path: generated[0].path,
          paths: generated.map((g) => g.path),
          model: generated[0].model || modelEntry.label,
          asCandidates,
          candidates: newCands,
          warnings: errors.length ? errors : undefined,
          asset: saveRes.asset || nextAsset,
          isPlaceholder: saveRes.isPlaceholder != null ? saveRes.isPlaceholder : !!asCandidates && C().isAssetPlaceholder(asset),
        };
      }

      case "refine_asset_image": {
        const lw = await loadFullWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error };
        const srcImgPath = String(data.imagePath || data.sourceImagePath || "").trim();
        const target = (C() && typeof C().resolveImageRefineTarget === "function")
          ? C().resolveImageRefineTarget(lw.work, {
              imagePath: srcImgPath,
              assetId: p.assetId || data.assetId || "",
              scope: data.scope || "",
              chapterId: p.chapterId || data.chapterId || "",
              refId: data.refId || "",
            })
          : null;
        if (!target || !target.sourceImagePath) {
          return { ok: false, error: "缺少待精修的源图像路径或找不到目标素材" };
        }
        const prompt = String(data.prompt || "").trim();
        if (!prompt) return { ok: false, error: "请填写图像精修提示词" };

        let modelEntry = null;
        const allEngines = typeof eng.listAllImageEngines === "function" ? await eng.listAllImageEngines() : [];
        const i2iEngines = typeof eng.listImageRefineEngines === "function"
          ? await eng.listImageRefineEngines()
          : allEngines.filter((m) => m && (!eng.imageEngineSupportsI2I || eng.imageEngineSupportsI2I(m)));
        const wantEngId = String(data.imageEngineId || data.engineId || "").trim();
        if (wantEngId) {
          const anyHit = allEngines.find((m) => m && m.id === wantEngId) || null;
          if (anyHit && typeof eng.imageEngineSupportsI2I === "function" && !eng.imageEngineSupportsI2I(anyHit)) {
            return { ok: false, error: `所选模型「${anyHit.label}」不支持图生图（I2I），请选择支持图生图的图像模型` };
          }
          modelEntry = anyHit;
        }
        if (!modelEntry && data.providerId) {
          const anyHit = allEngines.find((m) => m && m.providerId === data.providerId && (!data.model || m.model === data.model)) || null;
          if (anyHit && typeof eng.imageEngineSupportsI2I === "function" && !eng.imageEngineSupportsI2I(anyHit)) {
            return { ok: false, error: `所选模型「${anyHit.label}」不支持图生图（I2I），请选择支持图生图的图像模型` };
          }
          modelEntry = anyHit;
        }
        if (!modelEntry && data.model) {
          modelEntry = i2iEngines.find((m) => m && m.model === data.model) || null;
        }
        if (!modelEntry) {
          const defId = lw.work.look && lw.work.look.defaultImageEngineId;
          if (defId) modelEntry = i2iEngines.find((m) => m && m.id === defId && m.healthy) || null;
        }
        if (!modelEntry) {
          modelEntry = i2iEngines.find((m) => m && m.healthy) || i2iEngines[0] || null;
        }
        if (!modelEntry) return { ok: false, error: "无可用支持图生图（I2I）的图像模型" };
        if (typeof eng.imageEngineSupportsI2I === "function" && !eng.imageEngineSupportsI2I(modelEntry)) {
          return { ok: false, error: `模型「${modelEntry.label}」不支持图生图（I2I）` };
        }

        const count = Math.max(1, Math.min(4, Math.round(Number(data.count) || 1)));
        const size = String(data.size || "auto").trim() || "auto";
        const negative = String(data.negative || data.negativePrompt || "").trim();
        const useCloud = !!data.useCloudCompute;
        const consistentEdit = data.consistentEdit !== false;
        const baseSeed = Number.isFinite(Number(data.seed)) ? Math.floor(Number(data.seed)) : -1;
        const resumeTaskId = String(data.resumeTaskId || "").trim();
        const jobId = "iref_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6);
        const jobs = window.__drImageRefineJobs || (window.__drImageRefineJobs = new Map());
        const emitRefineState = (phase, extra) => {
          try {
            window.dispatchEvent(new CustomEvent("mtnode:director-image-refine", {
              detail: Object.assign({
                phase,
                jobId,
                workId: p.workId,
                assetId: target.assetId || "",
                scope: target.scope,
                chapterId: target.chapterId || "",
                sourceImagePath: target.sourceImagePath,
                modelLabel: modelEntry.label || modelEntry.model || "",
                count: jobs.size,
              }, extra || {}),
            }));
          } catch (_) {}
        };
        const job = {
          jobId,
          workId: p.workId,
          assetId: target.assetId || "",
          scope: target.scope,
          chapterId: target.chapterId || "",
          sourceImagePath: target.sourceImagePath,
          assetName: target.assetName || "图像",
          modelLabel: modelEntry.label || modelEntry.model || "",
          startedAt: Number(data.startedAt) || Date.now(),
          stageMsg: "精修中…",
          taskId: resumeTaskId,
        };
        jobs.set(jobId, job);
        emitRefineState("start");

        const resumeKey = String(data.resumeRecordId || resumeTaskId || jobId);
        const resumeMode = resumeTaskId
          ? "poll_remote"
          : (modelEntry.local && !useCloud ? "local_restart" : "sync_confirm");
        const upsertResumeRec = (tid, mode) => {
          if (typeof api().cloudTasksUpsert !== "function") return;
          Promise.resolve(api().cloudTasksUpsert({
            id: data.resumeRecordId || undefined,
            scope: "director",
            kind: "image_refine",
            taskId: String(tid || resumeKey),
            providerId: modelEntry.providerId || "",
            providerType: modelEntry.providerType || "",
            model: modelEntry.model || "",
            workId: p.workId,
            chapterId: target.chapterId || "",
            assetId: target.assetId || "",
            assetScope: target.scope,
            assetName: target.assetName || "图像",
            sourceImagePath: target.sourceImagePath,
            engineId: modelEntry.id || "",
            prompt,
            negative,
            size,
            count,
            imgQuality: data.imgQuality || "",
            imgBackground: data.imgBackground || "",
            consistentEdit,
            useCloudCompute: useCloud,
            steps: data.steps,
            cfg: data.cfg,
            seed: baseSeed,
            resumeMode: mode || resumeMode,
            startedAt: job.startedAt,
          })).catch(() => {});
        };
        upsertResumeRec(resumeTaskId || resumeKey, resumeMode);

        let settledOk = false;
        let settledErr = "";
        try {
          const generated = [];
          const errors = [];
          for (let i = 0; i < count; i++) {
            job.stageMsg = count > 1 ? `精修中 ${i + 1}/${count}…` : "精修中…";
            emitRefineState("progress", { index: i + 1, total: count });
            const r = await eng.generateImage({
              project: lw.work,
              modelEntry,
              prompt,
              negative,
              refs: [target.sourceImagePath],
              seed: baseSeed >= 0 ? baseSeed + i : -1,
              useCloud,
              size,
              imgQuality: data.imgQuality || "",
              imgBackground: data.imgBackground || "",
              consistentEdit,
              steps: data.steps,
              cfg: data.cfg,
              prefix: `${target.assetName || "img"}_refine`,
              resumeTaskId: i === 0 && resumeTaskId ? resumeTaskId : undefined,
              onTaskId: (tid) => {
                if (tid) {
                  job.taskId = tid;
                  upsertResumeRec(tid, "poll_remote");
                }
              },
            });
            if (r && r.ok && r.path) generated.push(r);
            else errors.push((r && r.error) || "图像精修失败");
          }
          if (!generated.length) {
            settledErr = errors[0] || "图像精修失败";
            return { ok: false, error: settledErr };
          }

          // 将生成结果作为新备选图（isPrimary: false）追加到对应人物/物品/场景/素材
          const addRefItems = generated.map((g, gi) => ({
            path: g.path,
            role: "refine",
            label: count > 1 ? `精修 · ${modelEntry.model || modelEntry.label} #${gi + 1}` : `精修 · ${modelEntry.model || modelEntry.label}`,
            isPrimary: false,
            prompt,
            negativePrompt: negative,
            model: g.model || modelEntry.label || "",
            sourceImagePath: target.sourceImagePath,
          }));
          const isChapter = target.scope === "chapter" && !!target.chapterId;
          let saveRes = null;
          if (!target.standalone && target.asset) {
            const payload = Object.assign({}, target.asset, { addRefs: addRefItems });
            saveRes = await op(isChapter ? "chapter_asset_upsert" : "global_asset_upsert", {
              workId: p.workId,
              chapterId: isChapter ? target.chapterId : undefined,
              assetId: target.asset.id,
              data: payload,
            });
          } else {
            const first = generated[0];
            saveRes = await op(isChapter ? "chapter_asset_upsert" : "global_asset_upsert", {
              workId: p.workId,
              chapterId: isChapter ? target.chapterId : undefined,
              data: {
                kind: "image",
                name: `${target.assetName || "图像"} · 精修`,
                mediaPath: first.path,
                addRefs: addRefItems.map((it, idx) => Object.assign({}, it, { isPrimary: idx === 0 })),
              },
            });
          }
          settledOk = true;
          return {
            ok: true,
            jobId,
            scope: target.scope,
            chapterId: target.chapterId || "",
            assetId: (saveRes && saveRes.asset && saveRes.asset.id) || target.assetId || "",
            assetName: target.assetName,
            sourceImagePath: target.sourceImagePath,
            paths: generated.map((g) => g.path),
            path: generated[0].path,
            addedRefs: addRefItems,
            model: generated[0].model || modelEntry.label,
            warnings: errors.length ? errors : undefined,
            asset: saveRes && saveRes.asset,
          };
        } catch (err) {
          settledErr = String((err && err.message) || err || "图像精修异常");
          throw err;
        } finally {
          jobs.delete(jobId);
          emitRefineState("end", { ok: settledOk, error: settledErr || undefined });
          const isTransient = /fetch failed|econnreset|etimedout|enotfound|eai_again|socket hang up|network|timeout|502|503|504/i.test(settledErr);
          if (typeof api().cloudTasksRemove === "function" && (settledOk || !isTransient)) {
            if (data.resumeRecordId) {
              Promise.resolve(api().cloudTasksRemove({ id: data.resumeRecordId })).catch(() => {});
            }
            Promise.resolve(api().cloudTasksRemove({ scope: "director", taskId: job.taskId || resumeKey })).catch(() => {});
          }
        }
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
          const q = data.query || "";
          return await eng.sunoListLibrary({
            query: q,
            mode: data.mode || (q ? "search" : "incremental"),
            limit: data.limit,
            cursor: data.cursor,
          });
        }
        if (subOp === "adopt" || subOp === "download") {
          const track = data.track || { id: data.trackId || "", audioUrl: data.audioUrl || "", streamUrl: data.streamUrl || "", title: data.title || "suno-track" };
          return await eng.sunoAdoptCandidate({
            projectId: p.workId,
            track,
            format: data.format || "mp3",
            confirm: data.confirm,
          });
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

      case "list_video_tasks": {
        let lw = null;
        let sh = null;
        if (p.workId) {
          lw = await loadFullWork(p.workId);
          if (lw.error) return { ok: false, error: lw.error };
          if (p.shotId) {
            const found = C().findShot(lw.work, p.shotId);
            if (found && found.shot) sh = found.shot;
          }
        }
        const cfgProvs = (typeof S !== "undefined" && S && S.config && Array.isArray(S.config.providers)) ? S.config.providers : [];
        const targetProvId = String(
          data.providerId ||
          (sh && sh.videoNode && sh.videoNode.providerId) ||
          (lw && lw.work && lw.work.look && lw.work.look.defaultVideoProviderId) ||
          "",
        ).trim();
        const prov = targetProvId
          ? cfgProvs.find((x) => x && x.id === targetProvId)
          : cfgProvs.find((x) => x && (typeof eng.isResumeSupportedProvider === "function"
              ? eng.isResumeSupportedProvider(x)
              : ((typeof eng.isResumeSupportedProviderType === "function" && eng.isResumeSupportedProviderType(x.type)) || String(x.source || "") === "mtnode-relay")));
        if (!prov) return { ok: false, error: "未找到支持断点续联的视频服务商" };
        if (typeof eng.listCloudVideoTasks !== "function") {
          return { ok: false, error: "引擎缺少 listCloudVideoTasks" };
        }
        const res = await eng.listCloudVideoTasks(prov, { pageNo: data.pageNo || 1, pageSize: data.pageSize || 20 });
        if (!res || !res.ok) return res || { ok: false, error: "读取云端任务列表失败" };
        let inflightTasks = [];
        if (typeof api().cloudTasksList === "function") {
          try {
            const inf = await api().cloudTasksList({ scope: "director", workId: p.workId || undefined });
            if (inf && inf.ok && Array.isArray(inf.tasks)) inflightTasks = inf.tasks;
          } catch (_) {}
        }
        return {
          ok: true,
          providerId: prov.id,
          providerName: prov.name || prov.id,
          providerType: prov.type || "",
          lastVideoTaskId: (sh && sh.videoNode && sh.videoNode.lastVideoTaskId) || "",
          tasks: Array.isArray(res.tasks) ? res.tasks : [],
          inflightTasks,
        };
      }

      case "generate_shot_video": {
        const lw = await loadFullWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error };
        const found = C().findShot(lw.work, p.shotId);
        if (!found || !found.chapter) return { ok: false, error: "找不到目标分镜" };
        const sh = found.shot;
        const resumeTaskId = String(data.resumeTaskId || "").trim();
        const vnOverrideKeys = [
          "engineType", "providerId", "model", "mediaMode", "duration", "fps", "resolution", "ratio",
          "negativePrompt", "seed", "steps", "h3Mode", "customWorkflowId", "useCloudCompute",
          "klingToolMode", "klingHdr", "klingKeepOriginalSound",
          "taskType", "shotType", "outputFormat", "returnLastFrame", "watermark", "enhancePrompt", "extraParams",
          "useAlignedAudioRef", "alignedAudioTrackIds",
        ];
        sh.videoNode = Object.assign({}, C().createDefaultVideoNode({}, lw.work.look), sh.videoNode || {});
        let vnChanged = false;
        if (data.videoNode && typeof data.videoNode === "object") {
          Object.assign(sh.videoNode, data.videoNode);
          vnChanged = true;
        }
        for (const k of vnOverrideKeys) {
          if (data[k] !== undefined) {
            sh.videoNode[k] = k === "extraParams" && typeof C().formatExtraParamsJson === "function"
              ? C().formatExtraParamsJson(data[k])
              : data[k];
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
        // 动态解析「上一镜尾帧作为本镜首帧」依赖（仅在 MCP 或提示词明确要求时触发，默认不接）
        let resolvedPrevTailPath = "";
        const prevDep = (data.ignorePrevTail !== true && typeof C().detectShotPrevTailDependency === "function")
          ? C().detectShotPrevTailDependency(sh, found.chapter)
          : null;
        if (prevDep && prevDep.enabled) {
          if (!prevDep.sourceShotId) {
            return { ok: false, error: "当前片段无前序视频片段，无法提取上一镜尾帧作为首帧（请取消首帧参考或指定前序片段）" };
          }
          if (prevDep.needsSourceVideo) {
            return { ok: false, error: `上一镜（${prevDep.sourceShotCode}）尚未生成视频，无法提取尾帧作为首帧；请先生成上一镜或取消首帧参考` };
          }
          resolvedPrevTailPath = prevDep.existingLastFramePath || "";
          if (!resolvedPrevTailPath && prevDep.sourceVideoPath) {
            const ex = await op("extract_last_frame", {
              workId: p.workId,
              shotId: prevDep.sourceShotId,
              data: { videoPath: prevDep.sourceVideoPath },
            });
            if (!ex || !ex.ok || !ex.path) {
              return { ok: false, error: `提取上一镜（${prevDep.sourceShotCode}）尾帧失败：${(ex && ex.error) || "未知错误"}` };
            }
            resolvedPrevTailPath = ex.path;
          }
          if (resolvedPrevTailPath) {
            sh.continuity = Object.assign({}, sh.continuity, { startFramePath: resolvedPrevTailPath });
          }
        }
        const compiled = C().compileShotPrompt(
          sh,
          lw.work,
          found.chapter,
          sh.promptFormat,
          resolvedPrevTailPath ? { overrideFirstFrame: resolvedPrevTailPath } : undefined,
        );

        const shotTitle = String(sh.title || "").trim();
        const shotLabel = formatDirectorShotLabel(sh.code || "", shotTitle);
        const jobs = window.__drVideoGenJobs || (window.__drVideoGenJobs = new Map());
        const jobId = "vjob_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6);
        let activeSameShotCnt = 0;
        for (const j of jobs.values()) {
          if (j && j.shotId === sh.id && (!p.workId || j.workId === p.workId)) activeSameShotCnt++;
        }
        const plannedTakeIndex = (Array.isArray(sh.takes) ? sh.takes.length : 0) + activeSameShotCnt + 1;
        const plannedSuffix = `${plannedTakeIndex}#`;
        const emitVideoGenState = (type, extra) => {
          try {
            window.dispatchEvent(new CustomEvent("mtnode:director-video-gen", {
              detail: Object.assign({
                type,
                jobId,
                shotId: sh.id,
                shotCode: sh.code || "",
                shotTitle,
                shotLabel,
                workId: p.workId,
                isResume: !!resumeTaskId,
                plannedTakeIndex,
                plannedSuffix,
              }, extra || {}),
            }));
          } catch (_) {}
        };
        const job = {
          jobId,
          shotId: sh.id,
          shotCode: sh.code || "",
          shotTitle,
          shotLabel,
          workId: p.workId,
          chapterId: found.chapter.id,
          startedAt: Number(data.startedAt) > 0 ? Number(data.startedAt) : Date.now(),
          stageMsg: resumeTaskId ? `断点续联 · ${resumeTaskId}` : "正在生成中",
          pct: 0,
          taskId: resumeTaskId,
          isResume: !!resumeTaskId,
          plannedTakeIndex,
          plannedSuffix,
        };
        jobs.set(jobId, job);
        emitVideoGenState("start");

        const cfgProvsForResume = (typeof S !== "undefined" && S && S.config && Array.isArray(S.config.providers)) ? S.config.providers : [];
        const targetProvIdForResume = String(
          (sh.videoNode && sh.videoNode.providerId) ||
          (lw.work.look && lw.work.look.defaultVideoProviderId) ||
          "",
        ).trim();
        const provObjForResume = targetProvIdForResume
          ? cfgProvsForResume.find((x) => x && x.id === targetProvIdForResume)
          : null;
        const provTypeForResume = String((provObjForResume && provObjForResume.type) || "").trim().toLowerCase();
        const isTerminalErr = (msg) => isTerminalCloudVideoErr(msg, { autoResumed: !!data.autoResumed });

        let persistedTaskId = String((sh.videoNode && sh.videoNode.lastVideoTaskId) || "").trim();
        let persistedProvId = String((sh.videoNode && sh.videoNode.lastVideoProviderId) || "").trim();
        let lastProvIdForResume = targetProvIdForResume;
        let lastProvTypeForResume = provTypeForResume;
        const persistTaskId = (tid, provMeta, extraRec) => {
          const clean = String(tid || "").trim();
          if (!clean) return;
          job.taskId = clean;
          if (sh.videoNode) sh.videoNode.lastVideoTaskId = clean;
          const actualProvId = String((provMeta && provMeta.providerId) || lastProvIdForResume || targetProvIdForResume || "").trim();
          if (actualProvId) lastProvIdForResume = actualProvId;
          if (sh.videoNode && actualProvId) sh.videoNode.lastVideoProviderId = actualProvId;
          const actualProvObj = actualProvId
            ? (cfgProvsForResume.find((x) => x && x.id === actualProvId) || provObjForResume)
            : provObjForResume;
          const actualProvType = String((provMeta && provMeta.providerType) || (actualProvObj && actualProvObj.type) || lastProvTypeForResume || provTypeForResume || "").trim().toLowerCase();
          if (actualProvType) lastProvTypeForResume = actualProvType;
          const resumeOk = canAutoResumeCloudTask(eng, actualProvObj, actualProvId, actualProvType, sh.videoNode && sh.videoNode.model, !!resumeTaskId);
          if (typeof api().cloudTasksUpsert === "function" && resumeOk) {
            Promise.resolve(
              api().cloudTasksUpsert(Object.assign({
                scope: "director",
                kind: "video",
                taskId: clean,
                workId: p.workId,
                chapterId: found.chapter.id,
                shotId: sh.id,
                shotCode: sh.code || "",
                providerId: actualProvId,
                providerType: actualProvType,
                model: (sh.videoNode && sh.videoNode.model) || "",
                startedAt: job.startedAt,
              }, extraRec || {})),
            ).catch(() => {});
          }
          if (clean === persistedTaskId && (!actualProvId || actualProvId === persistedProvId)) return;
          persistedTaskId = clean;
          if (actualProvId) persistedProvId = actualProvId;
          Promise.resolve(
            op("shot_upsert", {
              workId: p.workId,
              chapterId: found.chapter.id,
              shotId: sh.id,
              data: {
                videoNode: Object.assign(
                  {},
                  sh.videoNode,
                  { lastVideoTaskId: clean },
                  actualProvId ? { lastVideoProviderId: actualProvId } : {},
                ),
              },
            }),
          ).catch(() => {});
        };
        if (resumeTaskId) persistTaskId(resumeTaskId);

        let r;
        let settledOk = false;
        let settledError = "";
        let finalTakeSuffix = "";
        const runOneShotAttempt = async (activeResumeId) => {
          if (typeof eng.generateShotVideoUnified === "function") {
            return await eng.generateShotVideoUnified({
              work: lw.work,
              chapter: found.chapter,
              shot: sh,
              compiled,
              resumeTaskId: activeResumeId || undefined,
              takeHint: plannedTakeIndex,
              onTaskId: persistTaskId,
              onProgress: (msg, pct) => {
                if (msg) job.stageMsg = String(msg);
                if (Number.isFinite(Number(pct))) job.pct = Number(pct);
                emitVideoGenState("progress");
              },
            });
          }
          const probed = await eng.probeAllBackends();
          const m = eng.resolveEngineById(probed.matrix, data.videoEngineId, "video", "i2v_first");
          return await eng.generateVideo({ project: lw.work, shot: sh, modelEntry: m, compiled, seed: sh.videoNode.seed, mode: sh.videoNode.h3Mode, useCloud: !!sh.videoNode.useCloudCompute });
        };
        const currentCanAutoResume = () => {
          const curProvObj = lastProvIdForResume
            ? (cfgProvsForResume.find((x) => x && x.id === lastProvIdForResume) || provObjForResume)
            : provObjForResume;
          return canAutoResumeCloudTask(eng, curProvObj, lastProvIdForResume, lastProvTypeForResume, sh.videoNode && sh.videoNode.model, !!resumeTaskId);
        };
        try {
          let lastThrown = null;
          try {
            r = await runOneShotAttempt(resumeTaskId);
          } catch (firstErr) {
            lastThrown = firstErr;
            if (firstErr && firstErr.taskId) persistTaskId(firstErr.taskId);
            r = { ok: false, error: String((firstErr && firstErr.message) || firstErr || "视频生成异常"), taskId: String((firstErr && firstErr.taskId) || job.taskId || "").trim() };
          }
          if (r && r.taskId) persistTaskId(r.taskId, { providerId: r.providerId, providerType: r.providerType });

          // 已拿到 taskId 且非终态错误时，当前会话内自动退避续连（仅续轮询/下载，绝不重复提交）
          for (let autoTry = 1; autoTry <= AUTO_RESUME_BACKOFFS_MS.length; autoTry++) {
            if (r && r.ok) break;
            const curTid = String((r && r.taskId) || job.taskId || "").trim();
            const curErr = String((r && r.error) || "视频生成失败");
            if (!curTid || !currentCanAutoResume() || isTerminalErr(curErr) || /请求已中止/.test(curErr)) break;
            if (typeof eng.generateShotVideoUnified !== "function") break;
            const waitMs = AUTO_RESUME_BACKOFFS_MS[autoTry - 1];
            job.isResume = true;
            job.stageMsg = `连接中断，${Math.round(waitMs / 1000)}s 后自动断点续连（${autoTry}/${AUTO_RESUME_BACKOFFS_MS.length}）· ${curTid}`;
            persistTaskId(curTid, { providerId: lastProvIdForResume, providerType: lastProvTypeForResume }, { lastError: curErr });
            emitVideoGenState("progress");
            await new Promise((res) => setTimeout(res, waitMs));
            lastThrown = null;
            try {
              r = await runOneShotAttempt(curTid);
            } catch (retryErr) {
              lastThrown = retryErr;
              if (retryErr && retryErr.taskId) persistTaskId(retryErr.taskId);
              r = { ok: false, error: String((retryErr && retryErr.message) || retryErr || "视频生成异常"), taskId: String((retryErr && retryErr.taskId) || curTid).trim() };
            }
            if (r && r.taskId) persistTaskId(r.taskId, { providerId: r.providerId, providerType: r.providerType });
          }

          if (!r || !r.ok) {
            settledError = String((r && r.error) || "视频生成失败");
            const finalTid = String((r && r.taskId) || job.taskId || "").trim();
            if (lastThrown && !finalTid) throw lastThrown;
            return {
              ok: false,
              error: settledError,
              taskId: finalTid,
              canResume: !!(finalTid && currentCanAutoResume() && !isTerminalErr(settledError)),
              submitUncertain: !!(r && r.submitUncertain),
              hint: (r && r.hint) || "",
            };
          }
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
              addToTimeline: data.addToTimeline,
            },
          });
          if (!tk || tk.ok === false) {
            settledError = String((tk && tk.error) || "保存生成视频 Take 失败");
            return { ok: false, error: settledError, taskId: String((r && r.taskId) || job.taskId || "").trim() };
          }
          settledOk = true;
          finalTakeSuffix = String((tk && tk.take && tk.take.suffix) || "");
          return {
            ok: true,
            jobId,
            path: r.path,
            url: r.url || "",
            model: r.model || "",
            taskId: (r && r.taskId) || job.taskId || "",
            resumed: !!(resumeTaskId || job.isResume),
            alignedAudioPath: r.alignedAudioPath || "",
            take: tk.take,
            savedLastFrameAsset: (tk && tk.savedLastFrameAsset) || null,
            resolvedPrevTailPath: resolvedPrevTailPath || "",
            timelineAction: (tk && tk.timelineAction) || "",
            timelineClip: (tk && tk.timelineClip) || null,
          };
        } catch (err) {
          settledError = String((err && err.message) || err || "视频生成异常");
          if (err && typeof err === "object" && job.taskId && !err.taskId) err.taskId = job.taskId;
          throw err;
        } finally {
          jobs.delete(jobId);
          emitVideoGenState("end", {
            ok: settledOk,
            error: settledError,
            takeSuffix: finalTakeSuffix,
            remainingCount: jobs.size,
          });
          if (settledOk) playDirectorVideoDoneSound();
          if (job.taskId && typeof api().cloudTasksRemove === "function") {
            if (settledOk || isTerminalErr(settledError)) {
              Promise.resolve(api().cloudTasksRemove({ scope: "director", taskId: job.taskId })).catch(() => {});
            } else if (typeof api().cloudTasksUpsert === "function" && currentCanAutoResume()) {
              Promise.resolve(api().cloudTasksUpsert({
                scope: "director",
                kind: "video",
                taskId: job.taskId,
                workId: p.workId,
                chapterId: found.chapter.id,
                shotId: sh.id,
                shotCode: sh.code || "",
                providerId: lastProvIdForResume,
                providerType: lastProvTypeForResume,
                model: (sh.videoNode && sh.videoNode.model) || "",
                startedAt: job.startedAt,
                lastError: settledError,
              })).catch(() => {});
            }
          }
        }
      }

      case "video_fix_generate": {
        const lw = await loadFullWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error };
        const info = await op("video_fix_get", {
          workId: p.workId,
          chapterId: p.chapterId || data.chapterId || "",
          shotId: p.shotId || data.shotId || "",
          takeId: p.takeId || data.takeId || "",
          assetId: p.assetId || data.assetId || "",
          data: { videoPath: data.videoPath || options.videoPath || "" },
        });
        if (!info || !info.ok || !info.target) return { ok: false, error: (info && info.error) || "找不到修复目标视频" };
        const target = info.target;
        const resumeTaskId = String(data.resumeTaskId || "").trim();
        const ctrlKeys = new Set(["saveConfig", "resumeTaskId", "startedAt", "videoPath", "shotId", "takeId", "assetId", "chapterId", "clipId", "config", "clear", "replace"]);
        const overrideSrc = (data.config && typeof data.config === "object") ? data.config : data;
        const patch = {};
        for (const k of Object.keys(overrideSrc)) {
          if (!ctrlKeys.has(k) && overrideSrc[k] !== undefined) patch[k] = overrideSrc[k];
        }
        let fixCfg = C().normalizeVideoFixConfig(Object.assign({}, info.config || {}, patch), lw.work.look);
        if (Object.keys(patch).length > 0 && data.saveConfig !== false) {
          const savedRes = await op("video_fix_set", {
            workId: p.workId,
            chapterId: target.chapterId,
            shotId: target.shotId,
            takeId: target.takeId,
            assetId: target.assetId,
            data: Object.assign({ videoPath: target.videoPath, clipId: target.clipId }, patch),
          });
          if (savedRes && savedRes.ok && savedRes.config) fixCfg = savedRes.config;
        }

        // Resolve output resolution: explicit > ffprobe/renderer meta > 720P
        let resolvedResolution = "";
        if (fixCfg.resolution && fixCfg.resolution !== "AUTO") {
          resolvedResolution = String(fixCfg.resolution).toUpperCase();
        } else {
          let wPx = Number(info.videoMeta && info.videoMeta.width) || 0;
          let hPx = Number(info.videoMeta && info.videoMeta.height) || 0;
          if (!(wPx > 0 || hPx > 0) && typeof probeVideoSourceMeta === "function") {
            try {
              const pm = await probeVideoSourceMeta(target.videoPath);
              wPx = Number(pm && pm.width) || 0;
              hPx = Number(pm && pm.height) || 0;
            } catch (_) {}
          }
          resolvedResolution = C().inferVideoResolutionTier(wPx, hPx);
        }

        const targetCh = target.chapterId
          ? ((lw.work.chapters || []).find((c) => c && c.id === target.chapterId) || null)
          : null;
        const compiled = C().compileVideoFixPrompt(fixCfg, target.videoPath, lw.work, targetCh);
        if (!resumeTaskId && !compiled.prompt) {
          return { ok: false, error: "请先填写视频修复提示词" };
        }

        const fixLabelBase = String(target.label || "").trim() || "视频";
        const shotLabel = `${fixLabelBase}（修复）`;
        const jobs = window.__drVideoGenJobs || (window.__drVideoGenJobs = new Map());
        const jobId = "vfix_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6);
        const emitFixState = (type, extra) => {
          try {
            window.dispatchEvent(new CustomEvent("mtnode:director-video-gen", {
              detail: Object.assign({
                type,
                jobId,
                shotId: target.shotId || "",
                shotCode: target.label || "",
                shotLabel,
                workId: p.workId,
                isFix: true,
                isResume: !!resumeTaskId,
              }, extra || {}),
            }));
          } catch (_) {}
        };
        const job = {
          jobId,
          shotId: target.shotId || "",
          shotCode: target.label || "",
          shotLabel,
          workId: p.workId,
          chapterId: target.chapterId || "",
          startedAt: Number(data.startedAt) > 0 ? Number(data.startedAt) : Date.now(),
          stageMsg: resumeTaskId ? `视频修复续联 · ${resumeTaskId}` : "正在准备视频修复…",
          pct: 0,
          taskId: resumeTaskId,
          isFix: true,
          isResume: !!resumeTaskId,
        };
        jobs.set(jobId, job);
        emitFixState("start");

        const cfgProvs = (typeof S !== "undefined" && S && S.config && Array.isArray(S.config.providers)) ? S.config.providers : [];
        const targetProvId = String(fixCfg.providerId || (lw.work.look && lw.work.look.defaultVideoProviderId) || "").trim();
        const provObj = targetProvId ? cfgProvs.find((x) => x && x.id === targetProvId) : null;
        const provType = String((provObj && provObj.type) || "").trim().toLowerCase();
        const isTerminalErr = (msg) => isTerminalCloudVideoErr(msg, { autoResumed: !!data.autoResumed });

        let persistedTid = String(fixCfg.lastVideoTaskId || "").trim();
        let lastProvIdForResume = targetProvId;
        let lastProvTypeForResume = provType;
        const persistTid = (tid, provMeta, extraRec) => {
          const clean = String(tid || "").trim();
          if (!clean) return;
          job.taskId = clean;
          fixCfg.lastVideoTaskId = clean;
          const actualProvId = String((provMeta && provMeta.providerId) || lastProvIdForResume || targetProvId || "").trim();
          if (actualProvId) lastProvIdForResume = actualProvId;
          const actualProvObj = actualProvId
            ? (cfgProvs.find((x) => x && x.id === actualProvId) || provObj)
            : provObj;
          const actualProvType = String((provMeta && provMeta.providerType) || (actualProvObj && actualProvObj.type) || lastProvTypeForResume || provType || "").trim().toLowerCase();
          if (actualProvType) lastProvTypeForResume = actualProvType;
          const resumeOk = canAutoResumeCloudTask(eng, actualProvObj, actualProvId, actualProvType, fixCfg.model, !!resumeTaskId);
          if (typeof api().cloudTasksUpsert === "function" && resumeOk) {
            Promise.resolve(
              api().cloudTasksUpsert(Object.assign({
                scope: "director",
                kind: "video_fix",
                taskId: clean,
                workId: p.workId,
                chapterId: target.chapterId || "",
                shotId: target.shotId || "",
                shotCode: `${target.label || "fix"} (修复)`,
                takeId: target.takeId || "",
                assetId: target.assetId || "",
                videoPath: target.videoPath || "",
                clipId: target.clipId || "",
                providerId: actualProvId,
                providerType: actualProvType,
                model: fixCfg.model || "",
                startedAt: job.startedAt,
              }, extraRec || {})),
            ).catch(() => {});
          }
          if (clean === persistedTid) return;
          persistedTid = clean;
          Promise.resolve(
            op("video_fix_set", {
              workId: p.workId,
              chapterId: target.chapterId,
              shotId: target.shotId,
              takeId: target.takeId,
              assetId: target.assetId,
              data: { videoPath: target.videoPath, clipId: target.clipId, lastVideoTaskId: clean },
            }),
          ).catch(() => {});
        };
        if (resumeTaskId) persistTid(resumeTaskId);

        let r;
        let settledOk = false;
        let settledError = "";
        let finalFixLabel = "";
        const runOneFixAttempt = async (activeResumeId) => {
          return await eng.generateVideoFixUnified({
            work: lw.work,
            chapter: targetCh,
            target,
            fixConfig: fixCfg,
            compiled,
            resolvedResolution,
            resumeTaskId: activeResumeId || undefined,
            onTaskId: persistTid,
            onProgress: (msg, pct) => {
              if (msg) job.stageMsg = String(msg);
              if (Number.isFinite(Number(pct))) job.pct = Number(pct);
              emitFixState("progress");
              if (typeof meta === "object" && meta && typeof meta.onProgress === "function") {
                try { meta.onProgress(msg, pct); } catch (_) {}
              }
            },
          });
        };
        const currentCanAutoResume = () => {
          const curProvObj = lastProvIdForResume
            ? (cfgProvs.find((x) => x && x.id === lastProvIdForResume) || provObj)
            : provObj;
          return canAutoResumeCloudTask(eng, curProvObj, lastProvIdForResume, lastProvTypeForResume, fixCfg.model, !!resumeTaskId);
        };
        try {
          if (typeof eng.generateVideoFixUnified !== "function") {
            return { ok: false, error: "视频修复执行器未就绪" };
          }
          let lastThrown = null;
          try {
            r = await runOneFixAttempt(resumeTaskId);
          } catch (firstErr) {
            lastThrown = firstErr;
            if (firstErr && firstErr.taskId) persistTid(firstErr.taskId);
            r = { ok: false, error: String((firstErr && firstErr.message) || firstErr || "视频修复异常"), taskId: String((firstErr && firstErr.taskId) || job.taskId || "").trim() };
          }
          if (r && r.taskId) persistTid(r.taskId, { providerId: r.providerId, providerType: r.providerType });

          for (let autoTry = 1; autoTry <= AUTO_RESUME_BACKOFFS_MS.length; autoTry++) {
            if (r && r.ok) break;
            const curTid = String((r && r.taskId) || job.taskId || "").trim();
            const curErr = String((r && r.error) || "视频修复生成失败");
            if (!curTid || !currentCanAutoResume() || isTerminalErr(curErr) || /请求已中止/.test(curErr)) break;
            const waitMs = AUTO_RESUME_BACKOFFS_MS[autoTry - 1];
            job.isResume = true;
            job.stageMsg = `连接中断，${Math.round(waitMs / 1000)}s 后自动断点续连（${autoTry}/${AUTO_RESUME_BACKOFFS_MS.length}）· ${curTid}`;
            persistTid(curTid, { providerId: lastProvIdForResume, providerType: lastProvTypeForResume }, { lastError: curErr });
            emitFixState("progress");
            await new Promise((res) => setTimeout(res, waitMs));
            lastThrown = null;
            try {
              r = await runOneFixAttempt(curTid);
            } catch (retryErr) {
              lastThrown = retryErr;
              if (retryErr && retryErr.taskId) persistTid(retryErr.taskId);
              r = { ok: false, error: String((retryErr && retryErr.message) || retryErr || "视频修复异常"), taskId: String((retryErr && retryErr.taskId) || curTid).trim() };
            }
            if (r && r.taskId) persistTid(r.taskId, { providerId: r.providerId, providerType: r.providerType });
          }

          if (!r || !r.ok) {
            settledError = String((r && r.error) || "视频修复生成失败");
            const finalTid = String((r && r.taskId) || job.taskId || "").trim();
            if (lastThrown && !finalTid) throw lastThrown;
            return {
              ok: false,
              error: settledError,
              taskId: finalTid,
              canResume: !!(finalTid && currentCanAutoResume() && !isTerminalErr(settledError)),
              submitUncertain: !!(r && r.submitUncertain),
              hint: (r && r.hint) || "",
            };
          }
          const committed = await op("video_fix_commit", {
            workId: p.workId,
            chapterId: target.chapterId,
            shotId: target.shotId,
            takeId: target.takeId,
            assetId: target.assetId,
            data: {
              videoPath: target.videoPath,
              clipId: target.clipId,
              path: r.path,
              url: r.url || "",
              model: r.model || "",
              durationSec: r.durationSec || 0,
              prompt: compiled.prompt,
              negativePrompt: compiled.negative,
            },
          });
          if (!committed || !committed.ok) {
            settledError = String((committed && committed.error) || "保存修复备选失败");
            return { ok: false, error: settledError, taskId: String((r && r.taskId) || job.taskId || "").trim() };
          }
          settledOk = true;
          finalFixLabel = String((committed && committed.label) || "");
          return {
            ok: true,
            jobId,
            target: committed.target || target,
            path: committed.path,
            url: r.url || "",
            model: r.model || "",
            taskId: (r && r.taskId) || job.taskId || "",
            resumed: !!(resumeTaskId || job.isResume),
            resolution: resolvedResolution,
            label: committed.label,
            suffix: committed.suffix,
            take: committed.take || null,
            refItem: committed.refItem || null,
            versions: committed.versions || [],
          };
        } catch (err) {
          settledError = String((err && err.message) || err || "视频修复异常");
          if (err && typeof err === "object" && job.taskId && !err.taskId) err.taskId = job.taskId;
          throw err;
        } finally {
          jobs.delete(jobId);
          emitFixState("end", {
            ok: settledOk,
            error: settledError,
            fixLabel: finalFixLabel,
            remainingCount: jobs.size,
          });
          if (settledOk) playDirectorVideoDoneSound();
          if (job.taskId && typeof api().cloudTasksRemove === "function") {
            if (settledOk || isTerminalErr(settledError)) {
              Promise.resolve(api().cloudTasksRemove({ scope: "director", taskId: job.taskId })).catch(() => {});
            } else if (typeof api().cloudTasksUpsert === "function" && currentCanAutoResume()) {
              Promise.resolve(api().cloudTasksUpsert({
                scope: "director",
                kind: "video_fix",
                taskId: job.taskId,
                workId: p.workId,
                chapterId: target.chapterId || "",
                shotId: target.shotId || "",
                shotCode: `${target.label || "fix"} (修复)`,
                takeId: target.takeId || "",
                assetId: target.assetId || "",
                videoPath: target.videoPath || "",
                clipId: target.clipId || "",
                providerId: lastProvIdForResume,
                providerType: lastProvTypeForResume,
                model: fixCfg.model || "",
                startedAt: job.startedAt,
                lastError: settledError,
              })).catch(() => {});
            }
          }
        }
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
        const opKind = String(data.opKind || "upscale_and_interp");
        const r = await eng.runTakePostProcess({
          project: lw.work,
          shot: sh,
          take,
          opKind,
          options: data,
        });
        if (!r || !r.ok) return r || { ok: false, error: "视频后处理失败" };
        let finalPath = r.path;
        if (api().directorImportMedia) {
          try {
            const sc = Number(data.scale) === 4 ? 4 : 2;
            const prevF = (take.postProcess && Number(take.postProcess.upscaleFactor) > 1) ? Number(take.postProcess.upscaleFactor) : 1;
            const tag = opKind === "interp"
              ? `interp${Math.round((Number(lw.work.look && lw.work.look.fps) || 24) * (Number(data.multiplier) || 2))}fps`
              : opKind === "upscale_and_interp"
                ? `up${Math.round(prevF * sc)}x_interp`
                : `up${Math.round(prevF * sc)}x`;
            const imp = await api().directorImportMedia({
              projectId: p.workId,
              srcPath: r.path,
              category: "takes",
              chapterIndex: Number(found.chapter.index) || 1,
              segCode: String(sh.code || sh.id),
              readableName: `${sh.code}_${tag}`,
            });
            if (imp && imp.ok && imp.path) finalPath = imp.path;
          } catch (_) {}
        }
        let outMeta = { width: 0, height: 0, fps: 0, duration: 0 };
        if (typeof probeVideoSourceMeta === "function") {
          try { outMeta = Object.assign(outMeta, await probeVideoSourceMeta(finalPath)); } catch (_) {}
        }
        const prevMeta = C().normalizeVideoPostMeta(take.postProcess);
        if (!prevMeta.originalPath && take.path) prevMeta.originalPath = take.path;
        const scaleVal = Number(data.scale) === 4 ? 4 : 2;
        const multVal = Math.max(2, Math.min(4, Math.round(Number(data.multiplier) || 2)));
        const defaultFps = (lw.work.look && lw.work.look.fps) || 24;
        let fullMeta = prevMeta;
        if (opKind === "upscale_and_interp") {
          const midMeta = C().computeVideoPostMeta(prevMeta, "upscale", {
            fromPath: take.path,
            outPath: r.intermediatePath || finalPath,
            scale: scaleVal,
            targetLongSide: Number(data.targetLongSide) || 1920,
            upscaleModel: String(data.upscaleModel || ""),
            useCloud: !!r.useCloud,
            defaultFps,
          });
          fullMeta = C().computeVideoPostMeta(midMeta, "interp", {
            fromPath: r.intermediatePath || take.path,
            outPath: finalPath,
            multiplier: multVal,
            useCloud: !!r.useCloud,
            outFps: Number(outMeta.fps) || 0,
            width: Number(outMeta.width) || 0,
            height: Number(outMeta.height) || 0,
            defaultFps,
          });
        } else {
          fullMeta = C().computeVideoPostMeta(prevMeta, opKind === "interp" ? "interp" : "upscale", {
            fromPath: take.path,
            outPath: finalPath,
            scale: scaleVal,
            targetLongSide: Number(data.targetLongSide) || 1920,
            upscaleModel: String(data.upscaleModel || ""),
            multiplier: multVal,
            useCloud: !!r.useCloud,
            outFps: Number(outMeta.fps) || 0,
            width: Number(outMeta.width) || 0,
            height: Number(outMeta.height) || 0,
            defaultFps,
          });
        }
        const computedBaseTag = opKind === "upscale_and_interp"
          ? `${fullMeta.upscaleFactor}x_${fullMeta.fps || (defaultFps * multVal)}fps`
          : opKind === "interp"
            ? `${fullMeta.fps || (defaultFps * multVal)}fps`
            : `${fullMeta.upscaleFactor}x`;
        const tk = await op("shot_add_take", {
          workId: p.workId,
          chapterId: found.chapter.id,
          shotId: sh.id,
          data: {
            kind: "video",
            path: finalPath,
            stage: r.stage,
            baseTag: computedBaseTag,
            parentTakeId: take.id,
            postProcess: fullMeta,
            useCloud: !!r.useCloud,
            durationSec: Number(outMeta.duration) || take.durationSec || sh.durationSec,
            select: data.select !== false,
            addToTimeline: data.addToTimeline,
          },
        });
        // 同步替换时间轴同源片段与全局/章节视频素材（防止超分后在素材库或剪辑台仍显示旧片）
        try {
          const latest = await loadFullWork(p.workId);
          if (latest && latest.work && !latest.error) {
            const rep = C().replaceVideoInWorkTimelines(latest.work, {
              oldPath: take.path,
              newPath: finalPath,
              shotId: sh.id,
              opKind: opKind === "interp" ? "interp" : "upscale",
              postMeta: fullMeta,
              durationSec: Number(outMeta.duration) || 0,
            });
            const normCmp = (fp) => String(fp || "").replace(/\\/g, "/").toLowerCase().trim();
            const matchOrig = normCmp(fullMeta.originalPath || take.path);
            const matchPrev = normCmp(take.path);
            let astChanged = false;
            const lists = [
              (latest.work.global && Array.isArray(latest.work.global.assets)) ? latest.work.global.assets : [],
              ...(Array.isArray(latest.work.chapters) ? latest.work.chapters.map((c) => (c && Array.isArray(c.assets)) ? c.assets : []) : []),
            ];
            for (const lst of lists) {
              for (const ast of lst) {
                if (!ast || ast.kind !== "video") continue;
                const am = normCmp(ast.mediaPath);
                const hit = (am && (am === matchOrig || am === matchPrev))
                  || (Array.isArray(ast.refGallery) && ast.refGallery.some((g) => g && (normCmp(g.path) === matchOrig || normCmp(g.path) === matchPrev)));
                if (!hit) continue;
                if (!Array.isArray(ast.refGallery)) ast.refGallery = [];
                if (ast.mediaPath && !ast.refGallery.some((g) => g && normCmp(g.path) === normCmp(ast.mediaPath))) {
                  ast.refGallery.push({ id: C().uid("ref"), path: ast.mediaPath, role: "original", label: "原片", isPrimary: false });
                }
                ast.refGallery.forEach((g) => { if (g) g.isPrimary = false; });
                ast.refGallery.push({
                  id: C().uid("ref"),
                  path: finalPath,
                  role: opKind === "interp" ? "interpolated" : "upscaled",
                  label: opKind === "upscale_and_interp"
                    ? `超分 ${fullMeta.upscaleFactor}x · 补帧 ${fullMeta.fps}fps`
                    : opKind === "interp"
                      ? `补帧 ${fullMeta.fps}fps`
                      : `超分 ${fullMeta.upscaleFactor}x`,
                  isPrimary: true,
                });
                ast.mediaPath = finalPath;
                ast.videoPostMeta = fullMeta;
                ast.rev = (Number(ast.rev) || 1) + 1;
                if (typeof C().syncAssetRefFields === "function") C().syncAssetRefFields(ast);
                astChanged = true;
              }
            }
            if ((rep && rep.replacedClipCount > 0) || astChanged) {
              await api().directorSaveProject(latest.work);
            }
          }
        } catch (_) {}
        return {
          ok: true,
          path: finalPath,
          stage: r.stage,
          postProcess: fullMeta,
          useCloud: !!r.useCloud,
          take: tk && tk.take,
          timelineAction: (tk && tk.timelineAction) || "",
          timelineClip: (tk && tk.timelineClip) || null,
        };
      }

      case "batch_postprocess_videos": {
        const lw = await loadFullWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error };
        if (typeof eng.runSingleVideoPost !== "function") return { ok: false, error: "后处理执行器未就绪" };
        const opKind = data.opKind === "interp" ? "interp" : data.opKind === "upscale" ? "upscale" : "";
        if (!opKind) return { ok: false, error: "请指定独立的 opKind（upscale 或 interp）" };
        const isVidFile = (fp) => /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(String(fp || ""));
        const rawVideoEntries = C().collectAllWorkAssets(lw.work, { includeGenerated: true })
          .filter((e) => e && e.mediaDomain === "video");
        const wantKeys = Array.isArray(data.entryKeys) && data.entryKeys.length ? new Set(data.entryKeys.map(String)) : null;
        const baseEntries = (!wantKeys && typeof C().groupAssetLibraryEntries === "function")
          ? C().groupAssetLibraryEntries(rawVideoEntries).map((g) => g.primary).filter(Boolean)
          : rawVideoEntries;
        const allEntries = baseEntries
          .map((e) => {
            const agg = C().aggregateVideoPostMetaForEntry
              ? C().aggregateVideoPostMetaForEntry(lw.work, e)
              : C().videoPostMetaOfEntry(e);
            const pth = (agg && agg.bestPath) || (e.asset && (C().assetThumbPathOf(e.asset) || e.asset.mediaPath)) || "";
            return { ent: e, path: pth, meta: agg };
          })
          .filter((x) => x.path && isVidFile(x.path));

        const wantAssets = Array.isArray(data.assetIds) && data.assetIds.length ? new Set(data.assetIds.map(String)) : null;
        const wantShots = Array.isArray(data.shotIds) && data.shotIds.length ? new Set(data.shotIds.map(String)) : null;
        let candidates = allEntries;
        if (wantKeys || wantAssets || wantShots) {
          candidates = allEntries.filter(({ ent }) =>
            (wantKeys && wantKeys.has(ent.key)) ||
            (wantAssets && ent.asset && wantAssets.has(ent.asset.id)) ||
            (wantShots && ent.shotId && wantShots.has(ent.shotId)),
          );
        }
        if (!candidates.length) return { ok: false, error: "未找到可处理的视频素材" };

        const skipDone = data.skipAlreadyProcessed !== false && data.force !== true;
        const targets = [];
        const skipped = [];
        for (const item of candidates) {
          const already = opKind === "upscale" ? item.meta.upscaleCount > 0 : item.meta.interpCount > 0;
          if (skipDone && already) {
            skipped.push({ key: item.ent.key, name: (item.ent.asset && item.ent.asset.name) || item.path, reason: opKind === "upscale" ? `已超分 ×${item.meta.upscaleCount}` : `已补帧 ×${item.meta.interpCount}` });
          } else {
            targets.push(item);
          }
        }
        const warnings = [];
        if (opKind === "interp") {
          const unUpscaledCnt = targets.filter((t) => t.meta.upscaleCount === 0).length;
          if (unUpscaledCnt > 0) {
            warnings.push(`顺序提醒：补帧一般应在超分之后执行，当前 ${unUpscaledCnt} 个视频尚未超分，先补帧会导致后续超分非常慢`);
          }
        }
        const replaceTl = data.replaceInTimeline !== false;
        const results = [];
        let replacedTimelineClipCount = 0;

        for (const item of targets) {
          const r = await eng.runSingleVideoPost({
            kind: opKind,
            sourcePath: item.path,
            options: Object.assign({}, data, {
              fps: item.meta.fps || (lw.work.look && lw.work.look.fps) || 24,
            }),
          });
          if (!r || !r.ok) {
            return {
              ok: false,
              opKind,
              error: (r && r.error) || `视频「${(item.ent.asset && item.ent.asset.name) || item.path}」${opKind === "interp" ? "补帧" : "超分"}失败`,
              processedCount: results.length,
              skippedCount: skipped.length,
              warnings,
              results,
              skipped,
            };
          }
          let finalPath = r.path;
          if (api().directorImportMedia) {
            try {
              const sc = Number(data.scale) === 4 ? 4 : 2;
              const prevF = Number(item.meta && item.meta.upscaleFactor) > 1 ? Number(item.meta.upscaleFactor) : 1;
              const tag = opKind === "interp"
                ? `interp${Math.round((Number(item.meta && item.meta.fps) || (lw.work.look && lw.work.look.fps) || 24) * (Number(data.multiplier) || 2))}fps`
                : `up${Math.round(prevF * sc)}x`;
              const isShotEnt = !!(item.ent && item.ent.scope === "generated" && item.ent.shotCode);
              const astLabel = (item.ent && item.ent.asset && (item.ent.asset.handle || item.ent.asset.name)) || "video";
              const imp = await api().directorImportMedia({
                projectId: p.workId,
                srcPath: r.path,
                category: "takes",
                chapterIndex: Number(item.ent && item.ent.chapterIndex) || 1,
                segCode: isShotEnt ? String(item.ent.shotCode) : "",
                assetKind: isShotEnt ? "" : "video",
                assetName: isShotEnt ? "" : String(astLabel),
                readableName: isShotEnt ? `${item.ent.shotCode}_${tag}` : `${astLabel}_${tag}`,
              });
              if (imp && imp.ok && imp.path) finalPath = imp.path;
            } catch (_) {}
          }
          let outMeta = { width: 0, height: 0, fps: 0, duration: 0 };
          if (typeof probeVideoSourceMeta === "function") {
            try { outMeta = Object.assign(outMeta, await probeVideoSourceMeta(finalPath)); } catch (_) {}
          }
          const nextMeta = C().computeVideoPostMeta(item.meta, opKind, {
            fromPath: item.path,
            outPath: finalPath,
            scale: Number(data.scale) === 4 ? 4 : 2,
            targetLongSide: Number(data.targetLongSide) || 1920,
            upscaleModel: String(data.upscaleModel || ""),
            multiplier: Math.max(2, Math.min(4, Math.round(Number(data.multiplier) || 2))),
            useCloud: !!r.useCloud,
            srcFps: Number(r.sourceMeta && r.sourceMeta.fps) || 0,
            outFps: Number(outMeta.fps) || 0,
            width: Number(outMeta.width) || 0,
            height: Number(outMeta.height) || 0,
            defaultFps: (lw.work.look && lw.work.look.fps) || 24,
          });
          if (item.ent.scope === "generated" && item.ent.shotId) {
            const found = C().findShot(lw.work, item.ent.shotId);
            if (found && found.shot) {
              const sh = found.shot;
              if (!Array.isArray(sh.takes)) sh.takes = [];
              const tkObj = C().normalizeTake({
                kind: "video",
                path: finalPath,
                stage: opKind === "upscale" ? "upscaled" : "interpolated",
                suffix: C().nextTakeSuffix(sh.takes, opKind === "upscale" ? `${nextMeta.upscaleFactor}x` : `${nextMeta.fps}fps`),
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
              ? ((C().findChapter(lw.work, item.ent.chapterId) || {}).assets || [])
              : ((lw.work.global && lw.work.global.assets) || []);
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
                role: opKind === "upscale" ? "upscaled" : "interpolated",
                label: opKind === "upscale" ? `超分 ${nextMeta.upscaleFactor}x` : `补帧 ${nextMeta.fps}fps`,
                isPrimary: true,
              });
              targetAst.mediaPath = finalPath;
              targetAst.videoPostMeta = nextMeta;
              targetAst.rev = (Number(targetAst.rev) || 1) + 1;
              C().syncAssetRefFields(targetAst);
            }
          }
          let tlReplaced = 0;
          if (replaceTl) {
            const tr = C().replaceVideoInWorkTimelines(lw.work, {
              oldPath: item.path,
              newPath: finalPath,
              shotId: item.ent.shotId || "",
              opKind,
              postMeta: nextMeta,
              durationSec: Number(outMeta.duration) || 0,
            });
            tlReplaced = tr.replacedClipCount;
            replacedTimelineClipCount += tlReplaced;
          }
          results.push({
            key: item.ent.key,
            name: (item.ent.asset && item.ent.asset.name) || item.path,
            path: finalPath,
            originalPath: nextMeta.originalPath,
            upscaleCount: nextMeta.upscaleCount,
            upscaleFactor: nextMeta.upscaleFactor,
            interpCount: nextMeta.interpCount,
            fps: nextMeta.fps,
            replacedTimelineClips: tlReplaced,
          });
        }

        if (results.length && api().directorSaveProject) {
          await api().directorSaveProject(lw.work);
        }
        return {
          ok: true,
          opKind,
          processedCount: results.length,
          skippedCount: skipped.length,
          replacedTimelineClipCount,
          warnings,
          results,
          skipped,
        };
      }

      case "postprocess_clip": {
        const lw = await loadFullWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error };
        const ch = p.chapterId ? C().findChapter(lw.work, p.chapterId) : (lw.work.chapters && lw.work.chapters[0]);
        if (!ch) return { ok: false, error: "找不到目标章节" };
        if (typeof eng.runSingleVideoPost !== "function") return { ok: false, error: "后处理执行器未就绪" };
        const opKind = data.opKind === "interp" ? "interp" : data.opKind === "upscale" ? "upscale" : "";
        if (!opKind) return { ok: false, error: "请指定独立的 opKind（upscale 或 interp）" };
        const tl = C().normalizeTimeline(ch.timeline, lw.work.look);
        const videoTrackIds = new Set((tl.tracks || []).filter((t) => t && t.kind === "video").map((t) => t.id));
        const isVidFile = (fp) => /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(String(fp || ""));
        const allVidClips = (tl.clips || []).filter((c) => c && videoTrackIds.has(c.trackId) && c.kind === "video" && c.path && isVidFile(c.path));
        let targets = [];
        if (Array.isArray(data.clipIds) && data.clipIds.length) {
          const want = new Set(data.clipIds.map((x) => String(x || "")));
          targets = allVidClips.filter((c) => want.has(c.id));
        } else if (data.clipId) {
          targets = allVidClips.filter((c) => c.id === String(data.clipId));
        } else {
          targets = allVidClips;
        }
        if (!targets.length) return { ok: false, error: "未找到可后处理的视频片段" };

        const results = [];
        const ops = [];
        for (const clip of targets) {
          const r = await eng.runSingleVideoPost({
            kind: opKind,
            sourcePath: clip.path,
            options: Object.assign({}, data, {
              fps: Number(clip.fps) || (lw.work.look && lw.work.look.fps) || 24,
              durationSec: Number(clip.durationSec) || 0,
            }),
          });
          if (!r || !r.ok) {
            return { ok: false, opKind, error: (r && r.error) || `片段「${clip.label || clip.id}」${opKind === "interp" ? "补帧" : "超分"}失败`, processedCount: results.length, results };
          }
          let finalPath = r.path;
          if (api().directorImportMedia) {
            try {
              const linkedSh = clip.fromShotId ? (ch.shots || []).find((s) => s && s.id === clip.fromShotId) : null;
              const sc = Number(data.scale) === 4 ? 4 : 2;
              const prevF = Number(clip.upscaleFactor) > 1 ? Number(clip.upscaleFactor) : 1;
              const tag = opKind === "interp"
                ? `interp${Math.round((Number(clip.fps) || (lw.work.look && lw.work.look.fps) || 24) * (Number(data.multiplier) || 2))}fps`
                : `up${Math.round(prevF * sc)}x`;
              const imp = await api().directorImportMedia({
                projectId: p.workId,
                srcPath: r.path,
                category: "takes",
                chapterIndex: Number(ch.index) || 1,
                segCode: linkedSh ? String(linkedSh.code || linkedSh.id) : "",
                readableName: linkedSh ? `${linkedSh.code}_${tag}` : `${String(clip.label || "clip")}_${tag}`,
              });
              if (imp && imp.ok && imp.path) finalPath = imp.path;
            } catch (_) {}
          }
          let outMeta = { width: 0, height: 0, fps: 0, duration: 0 };
          if (typeof probeVideoSourceMeta === "function") {
            try { outMeta = Object.assign(outMeta, await probeVideoSourceMeta(finalPath)); } catch (_) {}
          }
          const patch = C().computeClipPostProcessMeta(clip, opKind, {
            outPath: finalPath,
            scale: Number(data.scale) === 4 ? 4 : 2,
            targetLongSide: Number(data.targetLongSide) || 1920,
            upscaleModel: String(data.upscaleModel || ""),
            multiplier: Math.max(2, Math.min(4, Math.round(Number(data.multiplier) || 2))),
            useCloud: !!r.useCloud,
            srcFps: Number(r.sourceMeta && r.sourceMeta.fps) || 0,
            outFps: Number(outMeta.fps) || 0,
            width: Number(outMeta.width) || 0,
            height: Number(outMeta.height) || 0,
            defaultFps: (lw.work.look && lw.work.look.fps) || 24,
          });
          if (clip.fromShotId) {
            const shot = (ch.shots || []).find((s) => s && s.id === clip.fromShotId);
            if (shot) {
              const cumMeta = C().computeVideoPostMeta({
                originalPath: patch.originalPath || clip.path,
                upscaleCount: clip.upscaleCount || 0,
                upscaleFactor: clip.upscaleFactor || 1,
                interpCount: clip.interpCount || 0,
                interpMultiplier: clip.interpMultiplier || 1,
                fps: clip.fps || 0,
                width: clip.width || 0,
                height: clip.height || 0,
                history: Array.isArray(clip.postProcessHistory) ? clip.postProcessHistory : [],
              }, opKind, {
                fromPath: clip.path,
                outPath: finalPath,
                scale: Number(data.scale) === 4 ? 4 : 2,
                targetLongSide: Number(data.targetLongSide) || 1920,
                upscaleModel: String(data.upscaleModel || ""),
                multiplier: Math.max(2, Math.min(4, Math.round(Number(data.multiplier) || 2))),
                useCloud: !!r.useCloud,
                srcFps: Number(r.sourceMeta && r.sourceMeta.fps) || 0,
                outFps: Number(outMeta.fps) || 0,
                width: Number(outMeta.width) || 0,
                height: Number(outMeta.height) || 0,
                defaultFps: (lw.work.look && lw.work.look.fps) || 24,
              });
              await op("shot_add_take", {
                workId: p.workId,
                chapterId: ch.id,
                shotId: shot.id,
                data: {
                  kind: "video",
                  path: finalPath,
                  stage: opKind === "upscale" ? "upscaled" : "interpolated",
                  baseTag: opKind === "upscale" ? `${patch.upscaleFactor}x` : `${patch.fps}fps`,
                  parentTakeId: shot.selectedTakeId || "",
                  postProcess: cumMeta,
                  useCloud: !!r.useCloud,
                  durationSec: Number(outMeta.duration) || Number(clip.sourceDurationSec) || Number(clip.durationSec) || 0,
                  select: true,
                  addToTimeline: false,
                },
              });
            }
          }
          ops.push(Object.assign({ type: "update_clip", clipId: clip.id }, patch));
          results.push({
            clipId: clip.id,
            label: clip.label || clip.id,
            originalPath: patch.originalPath,
            path: patch.path,
            upscaleFactor: patch.upscaleFactor || 0,
            fps: patch.fps || 0,
            width: patch.width || 0,
            height: patch.height || 0,
            useCloud: !!r.useCloud,
          });
        }
        await op("timeline_edit", { workId: p.workId, chapterId: ch.id, ops });
        return { ok: true, opKind, processedCount: results.length, results };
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
        const wantAstId = String(data.assetId || sh.dialogue.characterId || "");
        const chr = effAssets.find((a) => (wantAstId && a.id === wantAstId) || a.name === sh.dialogue.speakerName) || null;
        const variantId = String(data.variantId || "").trim();
        const ttsProv = data.engine || (chr && chr.audioProfile && chr.audioProfile.provider) || "auto";
        const ttsCloud = data.useCloud !== undefined ? !!data.useCloud : !!(chr && chr.audioProfile && chr.audioProfile.useCloud);
        const ttsNid = `dir_tts_${sh.id}_${Date.now().toString(36)}`;
        const voiceRun = typeof eng.beginVoiceRun === "function"
          ? eng.beginVoiceRun({
              workId: p.workId,
              assetId: chr ? chr.id : "",
              assetName: (chr && chr.name) || sh.code || "片段对白",
              preferEngine: ttsProv,
              useCloud: ttsCloud,
              nodeId: ttsNid,
              stageMsg: `正在生成 ${sh.code || "片段"} 对白配音…`,
              sub: "导演台 · 片段配音",
              jumpTab: "chapters",
            })
          : null;
        let r;
        try {
          r = (chr && variantId && typeof eng.synthesizeVoiceAudioFromVariant === "function")
            ? await eng.synthesizeVoiceAudioFromVariant({
                asset: chr,
                variantId,
                text: String(sh.dialogue.text || ""),
                preferEngine: data.engine || undefined,
                useCloud: data.useCloud,
                nodeId: ttsNid,
              })
            : await eng.generateDialogueAudio({ shot: sh, asset: chr, preferEngine: data.engine || "", nodeId: ttsNid });
          if (voiceRun && voiceRun.isAborted()) {
            return { ok: false, aborted: true, error: "已中断片段配音" };
          }
        } finally {
          if (voiceRun) voiceRun.end();
        }
        if (!r.ok) return r;
        let finalPath = r.path;
        if (finalPath && api().directorImportMedia && lw.workDir) {
          const normS = String(finalPath).replace(/\\/g, "/").toLowerCase();
          const normD = String(lw.workDir).replace(/\\/g, "/").toLowerCase();
          if (!normS.startsWith(normD)) {
            const imp = await api().directorImportMedia({ projectId: p.workId, srcPath: finalPath, category: "audio", segCode: sh.code || "" });
            if (imp && imp.ok && imp.path) finalPath = imp.path;
          }
        }
        await op("shot_upsert", {
          workId: p.workId,
          chapterId: found.chapter.id,
          shotId: sh.id,
          data: { dialogue: Object.assign({}, sh.dialogue, { audioPath: finalPath }) },
        });
        return Object.assign({}, r, { path: finalPath });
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
        const gaRole = String(data.role || (asset.audioProfile && asset.audioProfile.role) || "").toLowerCase();
        const gaProv = data.provider || data.preferEngine || (asset.audioProfile && asset.audioProfile.provider) || "auto";
        const gaCloud = data.useCloud !== undefined ? !!data.useCloud : !!(asset.audioProfile && asset.audioProfile.useCloud);
        const voiceRun = (gaRole === "voice" && typeof eng.beginVoiceRun === "function")
          ? eng.beginVoiceRun({
              workId: p.workId,
              assetId: asset.id,
              assetName: asset.name,
              preferEngine: gaProv,
              useCloud: gaCloud,
              stageMsg: `正在生成配音「${asset.name || ""}」…`,
              sub: "导演台 · 配音",
              jumpGlobalMode: asset.kind === "character" ? "characters" : "audio",
            })
          : null;
        let r;
        try {
          r = await eng.generateAssetAudio({ work: lw.work, asset, options: data });
          if (voiceRun && voiceRun.isAborted()) {
            return { ok: false, aborted: true, error: "已中断配音生成" };
          }
        } finally {
          if (voiceRun) voiceRun.end();
        }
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
          let realDur = Number(r.durationSec) || 0;
          if (!(realDur > 0) && api().mediaMeta) {
            try {
              const metas = await api().mediaMeta([r.path]);
              const m = Array.isArray(metas) ? metas[0] : null;
              if (m && m.ok && Number(m.durationSec) > 0) realDur = Number(m.durationSec);
            } catch (_) {}
          }
          const finalDur = realDur > 0 ? realDur : (Number(data.durationSec) || 30);
          await op("timeline_edit", {
            workId: p.workId,
            chapterId: p.chapterId,
            ops: [{
              type: "add_clip",
              trackId: data.trackId || "a1",
              kind: "audio",
              label: String(data.label || data.title || "配乐 BGM"),
              path: r.path,
              timelineStartSec: Number(data.startSec) || 0,
              durationSec: finalDur,
              sourceDurationSec: finalDur,
            }],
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

      case "previz_sketch_generate": {
        const lw = await loadFullWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error };
        const found = C().findShot(lw.work, p.shotId);
        if (!found || !found.chapter || !found.shot) return { ok: false, error: "找不到目标片段" };
        const sh = found.shot;
        const ch = found.chapter;
        if (!Array.isArray(sh.subShots) || !sh.subShots.length) {
          sh.subShots = [C().createDefaultSubShot({ title: "分镜 1", durationSec: sh.durationSec, shotSize: sh.shotSize, cameraMove: sh.cameraMove, cameraAngle: sh.cameraAngle, focalLength: sh.focalLength, lighting: sh.lighting, description: sh.storyDesc || "" }, 0)];
        }
        const wantSubId = p.subShotId || data.subShotId;
        let ss = wantSubId ? sh.subShots.find((x) => x && x.id === wantSubId) : null;
        if (!ss && data.subShotOrder) ss = sh.subShots.find((x, i) => x && (Number(x.order) === Number(data.subShotOrder) || i + 1 === Number(data.subShotOrder)));
        if (!ss) ss = sh.subShots[0];
        const subIdx = sh.subShots.indexOf(ss);
        const effAssets = C().getChapterEffectiveAssets(lw.work, ch);
        const styleId = String(data.style || (ss.sketch && ss.sketch.style) || "storyboard_bw");
        const prompt = C().buildSubShotSketchPrompt({
          work: lw.work,
          chapter: ch,
          shot: sh,
          subShot: ss,
          effAssets,
          style: styleId,
          customPrompt: data.prompt,
        });

        let refs = [];
        if (data.useRefs !== false) {
          const seen = new Set();
          const hRe = /@([^\s@，。！？；：、“”‘’（）()\[\],.;:!?"'<>【】|]{1,32})/g;
          let hm;
          const descStr = String(ss.description || sh.storyDesc || "");
          while ((hm = hRe.exec(descStr))) {
            const ast = C().findAssetByHandle(hm[1], effAssets, sh);
            const tp = ast ? C().assetThumbPathOf(ast) : "";
            if (tp && /\.(png|jpe?g|webp|bmp|gif)$/i.test(tp) && !seen.has(tp)) { seen.add(tp); refs.push(tp); }
          }
          if (refs.length < 4) {
            const comp = C().compileShotPrompt(sh, lw.work, ch, "image");
            (comp.refImages || []).forEach((fp) => {
              if (fp && !seen.has(fp) && refs.length < 4) { seen.add(fp); refs.push(fp); }
            });
          }
        }

        const probed = await eng.probeAllBackends();
        const engineId = data.imageEngineId || (sh.videoNode && sh.videoNode.imageEngineId) || lw.work.look.defaultImageEngineId;
        const modelEntry = eng.resolveEngineById(probed.matrix, engineId, "image", refs.length ? "i2i" : "t2i")
          || eng.resolveEngineById(probed.matrix, "", "image", "t2i");
        if (!modelEntry) return { ok: false, error: "无可用生图引擎，请先在设置中配置图像 API 或安装本地生图插件" };

        const gen = await eng.generateImage({
          project: lw.work,
          modelEntry,
          prompt,
          negative: "speech bubble, text caption, watermark, blurry photo, 3d render",
          refs: refs.slice(0, 4),
          seed: Number.isFinite(Number(data.seed)) ? Number(data.seed) : -1,
          useCloud: !!data.useCloudCompute,
          prefix: `${sh.code}_sub${subIdx + 1}_sketch`,
        });
        if (!gen || !gen.ok || !gen.path) return gen || { ok: false, error: "漫画分镜生图失败" };

        const saved = await op("previz_sketch_upsert", {
          workId: p.workId,
          chapterId: ch.id,
          shotId: sh.id,
          data: {
            subShotId: ss.id,
            importSrcPath: gen.path,
            style: styleId,
            prompt,
            model: gen.model || modelEntry.label || "",
            setAsFirstFrame: !!data.setAsFirstFrame,
            attachAsRef: !!data.attachAsRef,
          },
        });
        if (!saved || !saved.ok) return saved || { ok: false, error: "写入漫画分镜失败" };
        return {
          ok: true,
          shotId: sh.id,
          subShotId: ss.id,
          path: saved.items && saved.items[0] ? saved.items[0].path : gen.path,
          style: styleId,
          prompt,
          model: gen.model || modelEntry.label || "",
          sketch: saved.sketch,
        };
      }

      case "previz_sketch_batch_generate": {
        const lw = await loadFullWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error };
        const ch = p.chapterId ? C().findChapter(lw.work, p.chapterId) : ((lw.work.chapters && lw.work.chapters[0]) || null);
        if (!ch) return { ok: false, error: "找不到目标章节" };
        const onProg = meta && typeof meta.onProgress === "function" ? meta.onProgress : () => {};
        const signal = meta && meta.signal ? meta.signal : null;
        const skipExisting = data.skipExisting !== false;
        const styleId = String(data.style || "storyboard_bw");

        const tasks = [];
        if (Array.isArray(data.items) && data.items.length) {
          for (const it of data.items) {
            if (!it) continue;
            const found = C().findShot(lw.work, it.shotId || p.shotId);
            if (!found || !found.shot) continue;
            const ss = (found.shot.subShots || []).find((x) => x && x.id === it.subShotId) || (found.shot.subShots || [])[0];
            if (ss) tasks.push({ chapter: found.chapter || ch, shot: found.shot, subShot: ss, customPrompt: it.prompt });
          }
        } else {
          const wantSubSet = Array.isArray(data.subShotIds) && data.subShotIds.length ? new Set(data.subShotIds) : null;
          const wantShotSet = Array.isArray(data.shotIds) && data.shotIds.length
            ? new Set(data.shotIds)
            : (p.shotId ? new Set([p.shotId]) : null);
          for (const sh of ch.shots || []) {
            if (!sh) continue;
            if (wantShotSet && !wantShotSet.has(sh.id)) continue;
            const subs = Array.isArray(sh.subShots) && sh.subShots.length ? sh.subShots : [];
            for (const ss of subs) {
              if (!ss) continue;
              if (wantSubSet && !wantSubSet.has(ss.id)) continue;
              tasks.push({ chapter: ch, shot: sh, subShot: ss });
            }
          }
        }

        const total = tasks.length;
        if (!total) return { ok: true, total: 0, generated: 0, skipped: 0, failed: 0, aborted: false, results: [] };

        const probed = await eng.probeAllBackends();
        const engineId = data.imageEngineId || lw.work.look.defaultImageEngineId;
        const baseModel = eng.resolveEngineById(probed.matrix, engineId, "image", "t2i");
        if (!baseModel) return { ok: false, error: "无可用生图引擎，请先在设置中配置图像 API 或安装本地生图插件" };

        const isLocalImg = !data.useCloudCompute && isLocalEngineId(engineId);
        const concurrency = isLocalImg ? 1 : Math.max(1, Math.min(8, Number(data.concurrency) || 4));
        let generated = 0;
        let skipped = 0;
        let failed = 0;
        let completedCount = 0;
        let aborted = false;
        let cursor = 0;
        const results = new Array(tasks.length);

        const runTaskAt = async (i) => {
          const t = tasks[i];
          const subIdx = (t.shot.subShots || []).indexOf(t.subShot);
          const label = `${t.shot.code || "S"} #${subIdx + 1}`;
          if (skipExisting && t.subShot.sketch && t.subShot.sketch.path) {
            skipped += 1;
            completedCount += 1;
            results[i] = { ok: true, skipped: true, shotId: t.shot.id, subShotId: t.subShot.id, path: t.subShot.sketch.path };
            onProg({ current: completedCount, total, label, status: "skipped", generated, skipped, failed });
            return;
          }
          onProg({ current: completedCount + 1, total, label, status: "running", generated, skipped, failed });
          const effAssets = C().getChapterEffectiveAssets(lw.work, t.chapter);
          const prompt = C().buildSubShotSketchPrompt({
            work: lw.work,
            chapter: t.chapter,
            shot: t.shot,
            subShot: t.subShot,
            effAssets,
            style: styleId,
            customPrompt: t.customPrompt,
          });
          let refs = [];
          if (data.useRefs !== false) {
            const seen = new Set();
            const hRe = /@([^\s@，。！？；：、“”‘’（）()\[\],.;:!?"'<>【】|]{1,32})/g;
            let hm;
            while ((hm = hRe.exec(String(t.subShot.description || t.shot.storyDesc || "")))) {
              const ast = C().findAssetByHandle(hm[1], effAssets, t.shot);
              const tp = ast ? C().assetThumbPathOf(ast) : "";
              if (tp && /\.(png|jpe?g|webp|bmp|gif)$/i.test(tp) && !seen.has(tp)) { seen.add(tp); refs.push(tp); }
            }
            if (refs.length < 4) {
              const comp = C().compileShotPrompt(t.shot, lw.work, t.chapter, "image");
              (comp.refImages || []).forEach((fp) => {
                if (fp && !seen.has(fp) && refs.length < 4) { seen.add(fp); refs.push(fp); }
              });
            }
          }
          const modelEntry = eng.resolveEngineById(probed.matrix, engineId, "image", refs.length ? "i2i" : "t2i") || baseModel;
          const gen = await eng.generateImage({
            project: lw.work,
            modelEntry,
            prompt,
            negative: "speech bubble, text caption, watermark, blurry photo, 3d render",
            refs: refs.slice(0, 4),
            seed: -1,
            useCloud: !!data.useCloudCompute,
            prefix: `${t.shot.code}_sub${subIdx + 1}_sketch`,
          });
          if (!gen || !gen.ok || !gen.path) {
            failed += 1;
            completedCount += 1;
            results[i] = { ok: false, shotId: t.shot.id, subShotId: t.subShot.id, error: (gen && gen.error) || "生图失败" };
            onProg({ current: completedCount, total, label, status: "failed", generated, skipped, failed, error: (gen && gen.error) || "" });
            return;
          }
          const saved = await op("previz_sketch_upsert", {
            workId: p.workId,
            chapterId: t.chapter.id,
            shotId: t.shot.id,
            data: {
              subShotId: t.subShot.id,
              importSrcPath: gen.path,
              style: styleId,
              prompt,
              model: gen.model || modelEntry.label || "",
            },
          });
          completedCount += 1;
          if (!saved || !saved.ok) {
            failed += 1;
            results[i] = { ok: false, shotId: t.shot.id, subShotId: t.subShot.id, error: (saved && saved.error) || "保存失败" };
            return;
          }
          generated += 1;
          const outPath = saved.items && saved.items[0] ? saved.items[0].path : gen.path;
          results[i] = { ok: true, shotId: t.shot.id, subShotId: t.subShot.id, path: outPath, sketch: saved.sketch };
          onProg({ current: completedCount, total, label, status: "done", generated, skipped, failed, path: outPath });
        };

        const workers = Array.from({ length: Math.min(concurrency, tasks.length) }, async () => {
          while (true) {
            if (signal && signal.aborted) { aborted = true; break; }
            const i = cursor++;
            if (i >= tasks.length) break;
            await runTaskAt(i);
          }
        });
        await Promise.all(workers);

        return { ok: true, total, generated, skipped, failed, aborted, concurrency, results: results.filter(Boolean) };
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
