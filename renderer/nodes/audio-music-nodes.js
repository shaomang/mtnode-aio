/* renderer/nodes/audio-music-nodes.js — 自 renderer/app-nodes.js 拆分 */
/* ── MOSS-Music 音乐理解（moss_music）：本机常驻后端（8790） */
const MOSS_MUSIC_TASKS = [
  {
    id: "full",
    label: "完整分析",
    prompt:
      "请完整分析这段音乐：逐句转写歌词并标注开始时间（mm:ss），说明曲风、情绪、配器、曲式结构、调式 / 速度 / 和弦进行，并指出关键时间点。",
  },
  {
    id: "describe",
    label: "整曲描述",
    prompt:
      "请完整描述这段音乐：风格、情绪、乐器、人声特点、曲式结构与段落变化，并给出关键时间点。",
  },
  {
    id: "lyrics",
    label: "时间戳歌词",
    prompt: "请逐句转写歌词，并为每一句标注开始时间（mm:ss），只输出时间戳歌词。",
  },
  {
    id: "structure",
    label: "曲式与和弦",
    prompt:
      "请分析这段音乐的曲式结构（前奏 / 主歌 / 副歌 / 桥段 / 尾奏）、调性、速度与和弦进行。",
  },
  {
    id: "mood",
    label: "情绪标签",
    prompt:
      "请给出这段音乐适合的场景与情绪标签（3~5 个，可用于检索），并简要说明每个标签的理由。",
  },
];
function mossMusicTaskOf(node) {
  const id = String((node && node.preset) || "full");
  return MOSS_MUSIC_TASKS.find((t) => t.id === id) || MOSS_MUSIC_TASKS[0];
}
/** 端口 1「自由提问」接线上的文本（端子优先）。没接线、线在但上游给空 → 空串，
    由调用方回落到框内文字 / 任务预设（用户口径：空端子不报错）。 */
function mossMusicSlotQuestion(node) {
  if (!node || !node.id) return "";
  try {
    return String(musicGenSlotText(node, 1) || "").trim();
  } catch (_) {
    return "";
  }
}
/** 本次真正发给模型的提问 + 来源：
    port = 端口 1 文本 · typed = 节点框内文字 · preset = 任务预设。
    （旧实现只读 node.question，端口 1 接了文本也没人读 → 一律发预设，用户报的
    「自由提问被预设覆盖」就是这个断点。真源只留这一处，body / 运行 / 摘要共用。） */
function mossMusicQuestionPlan(node) {
  const wired = mossMusicSlotQuestion(node);
  if (wired) return { question: wired, source: "port" };
  const typed = String((node && node.question) || "").trim();
  if (typed) return { question: typed, source: "typed" };
  return { question: I18n.t(mossMusicTaskOf(node).prompt), source: "preset" };
}
function mossMusicQuestionOf(node) {
  return mossMusicQuestionPlan(node).question;
}
/** 错误码 → 中文指路（节点状态行 / toast / 插件卡片共用同一批码与同一句口径） */
function mossMusicErrorText(code, message) {
  const c = String(code || "");
  const map = {
    not_installed:
      "MOSS-Music 尚未安装：请在「插件 · MOSS-Music」里选安装目录并安装（建议 ≥60GB 磁盘）",
    no_venv:
      "MOSS-Music 缺少 Python 环境：请在插件卡片点「补装要件 / 安装」补齐 venv 与依赖",
    pack_missing: "随包脚手架缺失：请重新安装 MTNode（moss-music-pack 未找到）",
    pack_copy_failed: "脚手架复制失败：检查安装目录权限与磁盘空间后重试安装",
    script_missing: "安装脚本缺失：请重新安装 MTNode 后再装插件",
    ui_missing: "控制台页面缺失：请重新安装 MTNode 后再装插件",
    stale_python: "本机 Python 不可用：请在插件卡片重装（会重建独立 venv）",
    low_disk: "磁盘空间不足：MOSS-Music 建议预留 ≥60GB，请清理后重试",
    empty_dir: "没有选择安装目录：请在插件卡片点「选择目录」",
    refuse_root: "安装目录不能是盘符根目录：请选一个子目录（如 D:\\MOSS-Music）",
    refuse_system: "安装目录不能是系统目录：请换一个普通数据目录",
    refuse_app_dir: "安装目录不能是 MTNode 应用目录：请换到应用文件夹之外",
    bad_model: "模型档位不合法：只支持 instruct（thinking 档已移除），请在节点里重选",
    bad_quant: "量化档位不合法：只能是 int8 或 int4，请在节点里重选",
    vram_low: "显存不足：int8 需 ≥16GB、int4 需 ≥12GB —— 请在控制台或节点里切低量化档",
    backend_spawn_failed: "后端进程起不来：请打开「控制台」看日志尾部（端口 8790）",
    backend_exited: "后端进程已退出：请打开「控制台」看日志尾部，必要时点「启用」重启",
    backend_start_failed: "后端启动失败：请打开「控制台」看日志尾部，或点「启用」重启",
    backend_start_timeout: "等待后端就绪超时：请打开「控制台」看日志，或点「启用」重启",
    load_failed: "模型装载失败：请换低量化档（int8 / int4），或打开控制台看日志",
    load_timeout: "模型装载超时：请换低量化档（int8 / int4）后重试",
    busy: "后端正忙：等当前任务结束再试",
    busy_other_node:
      "本机正在跑另一个音视频任务（全局仅 1 个）：等它结束再试，或先在那边点停止",
    missing_node_id: "节点缺少 id：请复制一个新节点再运行",
    audio_missing: "没有音频 / 视频路径：请把音频或视频接到端子 0（音频 / 视频）",
    deliverable_missing: "产物缺失：后端没有写出 md / json / srt，请打开控制台看日志",
    generate_timeout:
      "分析超时：音频过长或显存不足 —— 请勾选「长音频」分块、切低量化档（int8 / int4），或缩短音频",
    same_dir: "安装目录与当前目录相同：如需重装请直接点「重装」",
    generate_failed: "分析失败：请打开「控制台」看日志尾部（端口 8790）",
  };
  if (map[c]) return "[" + c + "] " + I18n.t(map[c]);
  const detail = String(message || "").trim();
  if (detail) return "[" + (c || "generate_failed") + "] " + I18n.t("MOSS-Music 分析失败：") + detail;
  return (
    I18n.t("MOSS-Music 分析失败（") +
    (c || I18n.t("未知错误")) +
    I18n.t("）：请打开「控制台」看日志尾部")
  );
}
/** 端子 0 的媒体路径：结构化音频 / 视频值、裸路径、file:/// URL 都归一成本机路径 */
function mossMusicMediaPathOfValue(v) {
  if (v == null) return "";
  if (typeof v === "string") {
    const s = v.trim();
    if (!s) return "";
    if (s.toLowerCase().indexOf("file://") === 0) {
      try {
        return String((typeof pathFromMediaUrl === "function" && pathFromMediaUrl(s)) || "");
      } catch (_) {
        return "";
      }
    }
    return s;
  }
  const raw = String(v.path || "").trim();
  if (raw) {
    const p = mossMusicMediaPathOfValue(raw);
    if (p) return p;
  }
  for (const t of [v.url, v.text]) {
    const p = mossMusicMediaPathOfValue(t);
    if (p) return p;
  }
  return "";
}
function mossMusicMediaPathOf(node) {
  if (!node) return "";
  const w = wiresTo(node.id).find((x) => Number(x.toIndex) === 0);
  if (!w) return "";
  const src = nodeById(w.from);
  let v = null;
  try {
    v = valueFromWire(w, node, Number(w.fromIndex) || 0);
  } catch (_) {
    v = null;
  }
  if (!v && src) {
    try {
      v = displayValueOf(src, node);
    } catch (_) {
      v = null;
    }
  }
  return mossMusicMediaPathOfValue(v);
}
function mossMusicResultTextOf(node) {
  const o = node && node.output;
  return o && o.kind === "text" ? String(o.text || "") : "";
}
/** 节点 body：预设 / 自由提问 / 长音频开关 / 模型与量化 + 后端面板 + 结果预览 + 状态行 */
function mossMusicAppendNodeBody(node, body) {
  if (!node || !body) return;
  if (
    typeof appPluginMissing === "function"
      ? appPluginMissing("moss-music")
      : !appPluginInstalled("moss-music")
  ) {
    const warn = document.createElement("div");
    warn.className = "n-backend-hint n-plugin-warn";
    warn.textContent = I18n.t(
      "⚠ MOSS-Music 插件未安装：请在「插件 · MOSS-Music」中安装后使用本节点",
    );
    warn.title = I18n.t("插件 · MOSS-Music 本地音乐理解：设置安装目录 → 安装（建议 ≥60GB）");
    body.appendChild(warn);
  }
  /* 预设 / 量化档 / 长音频都在 ⚙ 设置窗里改（body 只留一行只读摘要；模型固定 Instruct，没有可选项） */
  if (typeof appendNodeSettingsSummary === "function") appendNodeSettingsSummary(node, body);
  const qField = document.createElement("label");
  qField.className = "n-field";
  /* 端口 1 有文本 → 框只读回显那一份（端子优先，且不改写 node.question：
     用户自己填的字要留着，拔线后还能用）。 */
  const wiredQuestion = mossMusicSlotQuestion(node);
  qField.textContent = wiredQuestion
    ? I18n.t("自由提问（端口 1 有输入：这里只读回显）")
    : I18n.t("自由提问（留空用 ⚙ 里的任务预设）");
  const ta = document.createElement("textarea");
  ta.className = "n-text";
  ta.style.minHeight = "48px";
  ta.placeholder = I18n.t("例如：副歌的和弦进行是什么？这段适合什么场景？");
  ta.value = wiredQuestion || String(node.question || "");
  ta.readOnly = !!wiredQuestion;
  if (wiredQuestion) {
    ta.title = I18n.t("本次提问取端口 1 的文本（预设与框内文字都不作数）；要改请改上游文本");
  }
  ta.addEventListener("input", () => {
    if (ta.readOnly) return;
    node.question = ta.value;
    scheduleSave();
  });
  qField.appendChild(ta);
  body.appendChild(qField);
  if (typeof appendMediaBackendPanel === "function") appendMediaBackendPanel(body, node);
  const out = mossMusicResultTextOf(node);
  if (out) {
    const prev = document.createElement("div");
    prev.className = "n-text";
    prev.style.maxHeight = "120px";
    prev.style.overflow = "auto";
    prev.style.whiteSpace = "pre-wrap";
    prev.style.cursor = "auto";
    prev.textContent = out.length > 600 ? out.slice(0, 600) + "…" : out;
    prev.title = I18n.t("完整结果见 JSON / 产物路径端子，或打开 md 文件");
    body.appendChild(prev);
    /* 节点里只放前 600 字（省重排）；不写这一行，用户会以为后端把结果截断了 */
    if (out.length > 600) {
      const more = document.createElement("div");
      more.className = "n-backend-hint";
      more.textContent = I18n.t(
        "节点内只显示前 600 字；完整结果走「结果文本 / JSON / md 路径」端口或 md 文件（未截断）",
      );
      body.appendChild(more);
    }
  }
  const st = document.createElement("div");
  st.className =
    "n-status" +
    (node.running ? " run" : node.error ? " err" : node.ranAt ? " done" : "");
  const idleHint =
    mossMusicQuestionPlan(node).source === "preset"
      ? I18n.t("接入音频 / 视频 → 选任务预设 → ▶ 分析（未就绪会自动拉起后端并装载模型）")
      : I18n.t("自由提问（预设已忽略） · 接入音频 / 视频 → ▶ 分析");
  st.textContent = node.error || node.mossStatus || idleHint;
  body.appendChild(st);
}

async function playMossMusicNode(node, quiet) {
  const useCloud = !!(
    window.MTNodeCompute && window.MTNodeCompute.resolveTargetFor(node, "moss-music")
  );
  if (!useCloud && (!window.api || !window.api.mossmusicGenerate)) {
    toast(I18n.t("MOSS-Music 插件未就绪"), "err");
    return;
  }
  /* 串行链出队后由 mediaRunPrestart 先点亮了运行态（显存预释放那段也算本次运行）：
     那一下是本运行体的交接，不是「已经在跑」，必须放行 */
  if (node.running && !node._prestart) return;
  if (mediaRunStopped(node)) {
    mediaGenMarkDropped(node, false);
    return;
  }
  /* 全局互斥：音视频生成全局仅允许 1 个（云端算力不占本机锁） */
  if (!useCloud) {
    try {
      const lock = await fetchMediaGenLock();
      if (lock && lock.nodeId && lock.nodeId !== node.id) {
        node.error = mediaGenLockBusyMsg(lock);
        node._busyErrAt = Date.now();
        node.mossStatus = node.error;
        if (!quiet) toast(node.error, "warn");
        renderCanvas();
        return;
      }
    } catch {}
  }
  const audioPath = mossMusicMediaPathOf(node);
  if (!audioPath) {
    node.error = mossMusicErrorText("audio_missing");
    node.mossStatus = node.error;
    if (!quiet) toast(node.error, "warn");
    renderCanvas();
    return;
  }
  /* 提问取值顺序：端口 1 文本 > 框内文字 > 任务预设（单一真源 mossMusicQuestionPlan） */
  const qPlan = mossMusicQuestionPlan(node);
  const question = qPlan.question;
  const qTag = qPlan.source === "preset" ? "" : I18n.t("自由提问（预设已忽略）") + " · ";
  const longAudio = node.longAudio === true;
  /* 模型只剩 Instruct：老画布节点里的 thinking 一律按 instruct 发，后端也会再归一化一次 */
  const model = "instruct";
  const quant = ["int8", "int4"].includes(node.quant) ? node.quant : "int8";

  let st = null;
  if (!useCloud) {
    try {
      st = await window.api.mossmusicStatus();
    } catch {}
    if (st && st.installed === false) {
      node.error = mossMusicErrorText("not_installed");
      node.mossStatus = node.error;
      if (!quiet) toast(node.error, "warn");
      renderCanvas();
      return;
    }
  }
  if (mediaRunStopped(node)) {
    mediaGenMarkDropped(node, false);
    return;
  }
  node.running = true;
  node.error = null;
  node.mossStatus = useCloud
    ? qTag + I18n.t("正在连接云端算力分析音乐…")
    : qTag +
      (st && st.ready
        ? I18n.t("分析中…（长音频分块会更久）")
        : I18n.t("正在拉起后端并装载模型（首次约 30~60 秒）…"));
  beginNodeRun(node);
  {
    const ui = ensureBackendUiState(node);
    ui.ok = st && st.ready ? true : null;
    ui.info = summarizeMediaBackendStatus(node, st);
    ui.genPct = 3;
    ui.genMsg = node.mossStatus;
    stopMediaBackendProbe(node.id);
  }
  if (!useCloud) startMediaBackendRunWatcher(node);
  renderCanvas();
  if (S._deferCanvasForFieldEdit && typeof refreshNodeEl === "function") {
    try {
      refreshNodeEl(node.id);
    } catch (_) {}
  }
  const t0 = Date.now();
  try {
    const mossParams = {
      nodeId: node.id,
      workflowId: (S.wf && S.wf.id) || "",
      audioPath,
      question,
      longAudio,
      model,
      quant,
      maxNewTokens: [2048, 4096, 8192].includes(node.maxNewTokens) ? node.maxNewTokens : 4096,
    };
    const r = useCloud
      ? await window.MTNodeCompute.runNodeWithCloud("moss-music", node, mossParams, (ev) => {
          const ui = ensureBackendUiState(node);
          if (ev && Number.isFinite(Number(ev.pct))) ui.genPct = Number(ev.pct);
          const msg = ((ev && (ev.message || ev.stage)) || I18n.t("云端分析中…")) + (ev && ev.pct ? ` (${ev.pct}%)` : "");
          ui.genMsg = msg;
          node.mossStatus = qTag + msg;
          refreshMediaNodeUi(node, { soft: true });
        })
      : await window.api.mossmusicGenerate(mossParams);
    if (node._aborted || (r && (r.error === "cancelled" || r.error === "stopped" || r.cancelled))) {
      const ui = ensureBackendUiState(node);
      ui.genMsg = node.mossStatus;
      ui.genPct = 0;
      return;
    }
    if (!r || !r.ok) {
      const code = String((r && r.error) || "generate_failed");
      node.error = mossMusicErrorText(code, r && r.message);
      node.mossStatus = node.error;
      node._busyErrAt = code === "busy_other_node" || code === "busy" ? Date.now() : 0;
      if (looksLikeBackendConnError(code) || code === "backend_exited") markMediaBackendDown(node);
      if (!quiet) toast(node.error, "err");
      const ui = ensureBackendUiState(node);
      ui.genMsg = node.error;
      ui.genPct = 0;
      return;
    }
    const text = String(r.text || "");
    const files = r.files && typeof r.files === "object" ? r.files : {};
    const json = JSON.stringify(
      {
        ok: true,
        text,
        files,
        cues: Array.isArray(r.cues) ? r.cues : [],
        chunks: r.chunks == null ? null : r.chunks,
        durationSeconds: r.durationSeconds == null ? null : r.durationSeconds,
        model: r.model || model,
        quant: r.quant || quant,
        audioPath,
        question,
        questionSource: qPlan.source,
        longAudio,
        at: new Date().toISOString(),
      },
      null,
      2,
    );
    node.output = {
      kind: "text",
      text,
      json,
      files,
      path: String(files.md || files.json || files.srt || ""),
      cues: Array.isArray(r.cues) ? r.cues : [],
    };
    node.ranAt = Date.now();
    const doneMsg = mediaGenDoneMsg(Date.now() - t0);
    node.mossStatus =
      qTag +
      doneMsg +
      (r.autoSplit ? I18n.t(" · 已自动分块补齐") : "") +
      (r.truncated ? I18n.t(" · ⚠ 输出可能不完整（已达上限）") : "") +
      (files.md ? I18n.t(" · 产物：") + String(files.md) : "");
    if (r.truncated && !quiet)
      toast(I18n.t("输出达到 token 上限，结果可能不完整；可把「单段输出上限」调到 8192 重跑"), "warn");
    {
      const ui = ensureBackendUiState(node);
      ui.genPct = 100;
      ui.genMsg = node.mossStatus;
      ui.ok = true;
    }
    if (!quiet) {
      const head = text ? text.split("\n").filter(Boolean)[0] || "" : "";
      toast(
        I18n.t("音乐理解完成：") + (head.length > 60 ? head.slice(0, 60) + "…" : head || I18n.t("已生成结果")),
        "ok",
      );
    }
  } catch (e) {
    if (node._aborted) {
      node.error = null;
      node.mossStatus = I18n.t("已终止（显存已释放）");
    } else {
      node.error = mossMusicErrorText("generate_failed", (e && e.message) || String(e));
      node.mossStatus = node.error;
      if (looksLikeBackendConnError(node.error)) markMediaBackendDown(node);
      if (!quiet) toast(node.error, "err");
    }
  } finally {
    /* 被用户终止（单独停止 / 全部终止）时不再驱动下游控制线，
       否则「已全部终止」之后队列里又会长出新的生成任务。 */
    const wasStopped = mediaRunStopped(node);
    node.running = false;
    node._aborted = false;
    node._prestart = false;
    if (typeof clearPendingRun === "function") clearPendingRun(node.id);
    stopMediaBackendRunWatcher(node.id);
    if (typeof refreshNodeEl === "function") refreshNodeEl(node.id);
    renderCanvas();
    if (typeof updateRunQueuePanel === "function") updateRunQueuePanel();
    scheduleSave();
    /* 分析成功：触发控制输出端子（端口 3 = 结果文本 / JSON / 产物路径之后那颗控制出）
       驱动下游控制目标。失败 / 被终止 / 本批已作废一律不点火（与 yue_gen 端口 1 同一口径）。 */
    const ctrlOut =
      typeof procNodeControlOutPort === "function" ? procNodeControlOutPort(node) : 3;
    if (!wasStopped && ctrlOut >= 0 && nodePlaySucceeded(node))
      await fireControlOutgoing(node, ctrlOut, new Set([node.id]));
  }
}


/* ── YuE2 音乐生成（yue_gen）：接入本机 YuE2 插件（yue2-local） */
function yueGenSlotText(node, slot) {
  return musicGenSlotText(node, slot);
}
/* ABC 谱（可选）：端口 2 有连线取上游（支持 ABC 文本或 .mid 直连），否则用节点字段 */
function yueGenAbcText(node) {
  if (!node) return "";
  try {
    const w = wiresTo(node.id).find((x) => !x.rel && Number(x.toIndex) === 2);
    if (w) {
      const v = valueFromWire(w, node, Number(w.fromIndex) || 0);
      if (v && (v.kind === "midi" || (typeof pathFromMediaValue === "function" && /\.(mid|midi)$/i.test(String(pathFromMediaValue(v) || ""))))) {
        const p = typeof pathFromMediaValue === "function" ? String(pathFromMediaValue(v) || "").trim() : String((v && (v.path || v.text)) || "").trim();
        if (p) return p;
      }
    }
  } catch (_) {}
  const wired = yueGenSlotText(node, 2).trim();
  return wired || String(node.abc || "").trim();
}
/* yueGenCotOf 保留在 renderer/app-nodes.js（供 canvas-doc 快照真源共用） */
function yueGenCotLabel(v) {
  return v === "melody"
    ? I18n.t("melody（旋律引导）")
    : v === "off"
      ? I18n.t("off（关思维链）")
      : I18n.t("full（完整思维链）");
}
/* 引导强度（cfgScale）：0 = 不传、交给 yue2 默认；其余夹到 (0.1, 20] */
function yueGenCfgScaleOf(node) {
  const v = Number(node.cfgScale);
  return Number.isFinite(v) && v > 0 ? Math.min(20, Math.max(0.1, v)) : 0;
}
function yueGenDurationOf(node) {
  const v = Math.round(Number(node && node.audioDuration));
  return Number.isFinite(v) && v > 0 ? Math.max(10, Math.min(360, v)) : 0;
}
function yueGenOdeStepsOf(node) {
  const v = Math.round(Number(node && node.odeSteps));
  return Number.isFinite(v) && v > 0 ? Math.max(4, Math.min(64, v)) : 0;
}
function yueGenSamplingOf(node) {
  const t = Number(node && node.temperature);
  const tp = Number(node && node.topP);
  const tk = Math.round(Number(node && node.topK));
  const rp = Number(node && node.repetitionPenalty);
  return {
    temperature: Number.isFinite(t) && t > 0 ? Math.min(2, Math.max(0.1, t)) : 0,
    topP: Number.isFinite(tp) && tp > 0 ? Math.min(1, Math.max(0.1, tp)) : 0,
    topK: Number.isFinite(tk) && tk > 0 ? Math.min(500, Math.max(1, tk)) : 0,
    repetitionPenalty: Number.isFinite(rp) && rp >= 1 ? Math.min(2, Math.max(1, rp)) : 0,
  };
}

async function playYueGenNode(node, quiet) {
  const useCloud = !!(
    window.MTNodeCompute &&
    window.MTNodeCompute.resolveTargetFor(node, "yue2-local")
  );
  if (!useCloud && (!window.api || !window.api.yue2Generate)) {
    toast(I18n.t("YuE2 音乐插件未就绪"), "err");
    return;
  }
  /* 串行链出队后由 mediaRunPrestart 先点亮了运行态（显存预释放那段也算本次运行）：
     那一下是本运行体的交接，不是「已经在跑」，必须放行 */
  if (node.running && !node._prestart) return;
  /* 「全部终止 / 单独停止」之后不得再起跑（含串行队列里排到点的任务） */
  if (mediaRunStopped(node)) {
    mediaGenMarkDropped(node, false);
    return;
  }

  /* 全局互斥：本机音视频生成全局仅允许 1 个（走云端算力不占本机显存锁） */
  if (!useCloud) {
    try {
      const lock = await fetchMediaGenLock();
      if (lock && lock.nodeId && lock.nodeId !== node.id) {
        node.error = mediaGenLockBusyMsg(lock);
        node._busyErrAt = Date.now(); /* 见 app.js sweepStaleMediaBusyErrors：新报的别当场扫掉 */
        node.yueStatus = node.error;
        if (!quiet) toast(node.error, "warn");
        renderCanvas();
        return;
      }
    } catch {}
  }

  const prompt = (yueGenSlotText(node, 0).trim() || String(node.style || "").trim());
  /* 歌词可以不接、也可以不在节点上填：未给歌词时按纯器乐提交 —— YuE2 的器乐约定同 Music 3
     （`[instrumental]`），后端不再因空歌词拒单，与「歌词端子可选」的端子文案口径一致。
     （本轮 bug：用户报「YuE2 音乐节点必须要歌词，没歌词直接拦下运行」） */
  const lyrics = yueGenSlotText(node, 1).trim() || String(node.lyrics || "").trim() || MUSIC_GEN_INSTRUMENTAL;
  const abc = yueGenAbcText(node);
  if (!prompt) {
    toast(I18n.t("请连接风格提示词输入（端子 P），或直接在节点上填写风格提示词"), "warn");
    return;
  }

  const exp0 = requireMediaGenExport(node, quiet);
  if (!exp0) {
    renderCanvas();
    return;
  }
  const nRolls = attemptCount(node);

  let st = null;
  if (!useCloud) {
    try {
      if (window.api.yue2Status) st = await window.api.yue2Status();
    } catch {}
  }
  {
    const ui = ensureBackendUiState(node);
    ui.ok = null;
    ui.info = useCloud ? {} : summarizeMediaBackendStatus(node, st);
    ui.genPct = 2;
    ui.genMsg = useCloud ? I18n.t("正在匹配云端算力…") : I18n.t("启动后端并生成…");
    stopMediaBackendProbe(node.id);
  }

  /* 上面这些 await（取全局锁 / 查后端状态）期间可能已被终止 → 不占锁、不起跑 */
  if (mediaRunStopped(node)) {
    mediaGenMarkDropped(node, false);
    return;
  }
  node.running = true;
  node.error = null;
  beginNodeRun(node);
  node.genRollDone = 0;
  node.genPaths = [];
  node.yueStatus = useCloud ? I18n.t("正在匹配云端算力…") : I18n.t("启动后端并生成…");
  if (!useCloud) startMediaBackendRunWatcher(node);
  renderCanvas();
  if (S._deferCanvasForFieldEdit && typeof refreshNodeEl === "function") {
    try {
      refreshNodeEl(node.id);
    } catch (_) {}
  }

  const cot = yueGenCotOf(node);
  const t0 = Date.now();
  let okCount = 0;
  let lastPath = "";
  let managedRun = false;

  try {
    for (let roll = 1; roll <= nRolls; roll++) {
      if (mediaRunStopped(node)) break;
      const exp = await prepareMediaGenRollExport(node, roll, nRolls);
      if (!exp || !exp.ok) {
        requireMediaGenExport(node, quiet);
        node.error = savePathResolveError(exp && exp.code);
        node.yueStatus = node.error;
        if (!quiet) toast(node.error, "warn");
        return;
      }
      if (roll === 1 && nRolls === 1 && exp.renamed) {
        syncMediaGenPathFromExport(node, exp);
        if (!quiet) toast(I18n.t("目标文件已存在，改为保存为：") + exp.filename, "ok");
      }
      if (exp.managed) managedRun = true;
      const seed = nextMediaGenSeed(node);
      {
        const ui = ensureBackendUiState(node);
        ui.genPct = Math.max(2, ui.genPct || 2);
        ui.genMsg =
          mediaGenRollProgressTag(node) +
          (nRolls > 1 ? I18n.t("生成中…") : I18n.t("启动后端并生成…"));
        node.yueStatus = ui.genMsg;
      }
      node.genRollDone = roll - 1;
      refreshMediaNodeUi(node, { soft: true });

      const samp = yueGenSamplingOf(node);
      const yueParams = {
        nodeId: node.id,
        workflowId: (S.wf && S.wf.id) || "",
        prompt,
        lyrics,
        abc,
        cot,
        audioDuration: yueGenDurationOf(node),
        cfgScale: yueGenCfgScaleOf(node),
        odeSteps: yueGenOdeStepsOf(node),
        temperature: samp.temperature,
        topP: samp.topP,
        topK: samp.topK,
        repetitionPenalty: samp.repetitionPenalty,
        seed,
        /* 托管：不下发 outputDir / filename → 宿主写进托管目录并回传绝对路径 */
        ...(exp.managed ? {} : { outputDir: exp.outputDir, filename: exp.filename }),
        offload: node.offload !== false,
      };
      const r = useCloud
        ? await window.MTNodeCompute.runNodeWithCloud("yue2-local", node, yueParams, (ev) => {
            if (!ev) return;
            const ui = ensureBackendUiState(node);
            if (Number.isFinite(Number(ev.pct))) ui.genPct = Number(ev.pct);
            ui.genMsg = (ev.message || ev.stage || I18n.t("云端音乐生成中…")) + (ev.pct ? ` (${ev.pct}%)` : "");
            node.yueStatus = ui.genMsg;
            refreshMediaNodeUi(node, { soft: true });
          })
        : await window.api.yue2Generate(yueParams);
      if (node._aborted || (r && (r.error === "cancelled" || r.error === "stopped" || r.cancelled))) {
        node.error = null;
        node.yueStatus = I18n.t("已取消");
        const ui = ensureBackendUiState(node);
        ui.genMsg = I18n.t("已取消");
        ui.genPct = 0;
        return;
      }
      if (!r || !r.ok) {
        const err = (r && (r.message || r.error)) || I18n.t("生成失败");
        if (err === "busy_other_node" || (r && r.error === "busy_other_node")) {
          node.error = I18n.t("已有音视频生成任务进行中，已中断本节点（全局仅 1 个，禁止并行）");
          node._busyErrAt = Date.now();
        } else if (String(err) === "cancelled" || String(err) === "stopped") {
          node.error = null;
          node.yueStatus = I18n.t("已取消");
          return;
        } else {
          node.error = String(err);
        }
        node.yueStatus = node.error;
        if (looksLikeBackendConnError(err)) markMediaBackendDown(node);
        if (!quiet) toast(node.error, "err");
        return;
      }
      okCount++;
      lastPath = String(r.path || "");
      if (lastPath) node.genPaths.push(lastPath);
      node.output = { kind: "audio", path: lastPath, text: lastPath };
      node.ranAt = Date.now();
      /* 托管：宿主回传的绝对路径只进 node.output（下游保存节点取它落盘），
         绝不写回节点自己的 outputPath 配置 —— 一写就退回「已配路径」口径。 */
      if (lastPath && nRolls === 1 && !exp.managed) syncMediaGenPathFromExport(node, lastPath);
      node.genRollDone = roll;
    }
    if (node._aborted) {
      node.error = null;
      node.yueStatus = I18n.t("已取消");
      const ui = ensureBackendUiState(node);
      ui.genMsg = I18n.t("已取消");
      ui.genPct = 0;
      return;
    }
    if (!okCount) return;
    const doneMsg = mediaGenDoneMsg(Date.now() - t0) + mediaGenManagedTag(managedRun);
    node.yueStatus = doneMsg;
    {
      const ui = ensureBackendUiState(node);
      ui.genPct = 100;
      ui.genMsg = doneMsg;
      ui.ok = false;
    }
    if (!quiet) {
      toast(
        nRolls > 1
          ? I18n.t("音乐已生成：") + okCount + "/" + nRolls + I18n.t(" 次")
          : I18n.t("音乐已生成：") + lastPath,
        "ok",
      );
    }
  } catch (e) {
    if (node._aborted) {
      node.error = null;
      node.yueStatus = I18n.t("已取消");
    } else {
      node.error = (e && e.message) || String(e);
      node.yueStatus = node.error;
      if (looksLikeBackendConnError(node.error)) markMediaBackendDown(node);
      if (!quiet) toast(node.error, "err");
    }
  } finally {
    /* 被用户终止（单独停止 / 全部终止）时不再驱动下游控制线 */
    const wasStopped = mediaRunStopped(node);
    node.running = false;
    node._prestart = false;
    node._aborted = false;
    stopMediaBackendRunWatcher(node.id);
    clearPendingRun([node.id]);
    sweepOrphanPendingRuns();
    try {
      if (typeof refreshNodeEl === "function") refreshNodeEl(node.id);
    } catch (_) {}
    renderCanvas();
    try {
      updateRunQueuePanel();
    } catch (_) {}
    scheduleSave();
    /* 生成成功：触发控制输出端子（默认端口1，多输出自定义工作流取末位控制端） */
    const ctrlOut =
      isCustomVideoGen(node) && typeof comfyCustomOutputSpecs === "function"
        ? comfyCustomOutputSpecs(node).length
        : 1;
    if (!wasStopped && okCount > 0 && !node.error && nodeHasOutputContent(node))
      await fireControlOutgoing(node, ctrlOut, new Set([node.id]));
  }
}


/* ── Breeze 语音生成（breeze_gen）：接入本机 Breeze TTS 2 插件 */
const BREEZE_API_POLL_MS = 2000;
const BREEZE_API_WAIT_MS = 180000;

/* 能力档（与后端 prepare_request 的 mode 口径一致） */
/* breezeModeOf 保留在 renderer/app-nodes.js（供 canvas-doc 快照真源共用） */
/* breezeFormatOf 保留在 renderer/app-nodes.js（供 canvas-doc 快照真源共用） */
/* breezeCfgScaleOf 保留在 renderer/app-nodes.js（供 canvas-doc 快照真源共用） */
/* 引擎模板的能力差异（这条是踩过的坑）：有参考音频且没有导演指令时走 ref_clone_tata， */
function breezeModeResolvedOf(node, opts) {
  const m = breezeModeOf(node);
  if (m !== "auto") return m;
  const o = opts || {};
  if (!o.hasRef) return "design";
  return String(o.instruction || "").trim() ? "direction" : "clone";
}
function breezeCfgLockedOf(node, opts) {
  return breezeModeResolvedOf(node, opts) === "clone";
}
/* 真正下发给引擎的 cfg：克隆模式强制 1.0，其余照字段值 */
function breezeCfgScaleForRun(node, opts) {
  return breezeCfgLockedOf(node, opts) ? 1 : breezeCfgScaleOf(node);
}
/* 摘要口径的「有没有参考音频 / 有没有指令」（端子优先，与运行期 breezeResolveRef 同源；
   取不到环境就当没有 —— 摘要只用来提示，绝不影响下发值）。 */
function breezeRefHintOf(node) {
  let hasRef = !!String((node && node.voice) || "").trim();
  let instruction = String((node && node.instruction) || "").trim();
  try {
    if (!hasRef) hasRef = !!(breezeAudioSlotPath(node, 1) || breezeAudioSlotPath(node, 2));
  } catch (_) {}
  try {
    const slotInstr = breezeTextSlot(node, 3);
    if (slotInstr) instruction = slotInstr;
  } catch (_) {}
  return { hasRef, instruction };
}
/* 摘要行上的 cfg：克隆模式显示「1（克隆固定）」，让用户看得见自己填的值没被下发 */
function breezeCfgSummaryOf(node) {
  const locked =
    breezeCfgLockedOf(node, breezeRefHintOf(node)) || !!(node && node.cfgClamped);
  return (locked ? "1" : String(breezeCfgScaleOf(node))) + (locked ? I18n.t("（克隆固定）") : "");
}
/* breezeSeedOf 保留在 renderer/app-nodes.js（供 canvas-doc 快照真源共用） */
/* 摘要里的种子片段：与其它媒体节点同口径（开着摇数时标出 +1，免得看到种子在变以为没生效） */
function breezeSeedSlotText(node) {
  return String(breezeSeedOf(node)) + (node.rerollSeed !== false ? " +1" : "");
}

/* ── 音频 / 视频输入节点的端子判据（本文件与 app.js 的 valueForInput 同口径） ── */
function isBreezeMediaSource(node) {
  return !!(
    node &&
    (node.kind === "input_audio" || node.kind === "input_video")
  );
}
/* 音频扩展名与 file:// 前缀：**不用正则字面量**（本文件这几只函数会被冒烟按字符级抠进
   沙箱，正则里的 // 会被当成行注释，把函数体切坏 —— test/smoke-breeze.js 的 skipJsLiteral）。 */
const BREEZE_AUDIO_EXTS = [".wav", ".flac", ".mp3", ".m4a", ".aac", ".ogg", ".opus"];
/* 视频扩展名：只给 breezeIsMediaFilePath 判「这段字符串是媒体路径、不是文字」用
   （与 app.js 判视频后缀那一处同口径），不参与参考音频的识别。 */
const BREEZE_VIDEO_EXTS = [".mp4", ".webm", ".mov"];
function breezeHasExt(path, exts) {
  const s = String(path || "").toLowerCase();
  return exts.some((e) => s.endsWith(e));
}
function breezeHasAudioExt(path) {
  return breezeHasExt(path, BREEZE_AUDIO_EXTS);
}
function breezeHasVideoExt(path) {
  return breezeHasExt(path, BREEZE_VIDEO_EXTS);
}
function breezeIsFileUrl(v) {
  return String(v || "").toLowerCase().indexOf("file://") === 0;
}
/* 本机音频路径归一：端子值 / 显示值给的可能就是本机路径，也可能是**百分号编码的 */
function breezeAudioPathOfValue(v) {
  if (!v) return "";
  if (typeof v === "string") {
    const s = v.trim();
    if (!s) return "";
    if (!breezeIsFileUrl(s)) return breezeHasAudioExt(s) ? s : "";
    let p = "";
    try {
      p = typeof pathFromMediaUrl === "function" ? String(pathFromMediaUrl(s) || "") : "";
    } catch (_) {
      p = "";
    }
    return breezeHasAudioExt(p) ? p : "";
  }
  const raw = String(v.path || "").trim();
  if (raw && (breezeHasAudioExt(raw) || breezeIsFileUrl(raw))) {
    const p = breezeAudioPathOfValue(raw);
    if (p) return p;
  }
  /* url / text 都可能是那条 file:/// URL */
  const tails = [v.url, v.text];
  for (const t of tails) {
    const s = String(t || "").trim();
    if (!s) continue;
    const p = breezeAudioPathOfValue(s);
    if (p) return p;
  }
  return "";
}
/* 一段字符串像不像「媒体文件路径」（本机路径或 file:/// URL，扩展名认音频 / 视频）：
   参考文本那两个框只认**文字**，这类字符串一律不当文字显示（见 breezeTextSlot）。 */
function breezeIsMediaFilePath(v) {
  const s = String(v || "").trim();
  if (!s) return false;
  if (breezeIsFileUrl(s)) return true;
  return breezeHasAudioExt(s) || breezeHasVideoExt(s);
}
/* 端子值是不是「媒体值」（音频 / 视频本身），而不是文字： */
function breezeIsMediaValue(v) {
  if (v == null) return false;
  if (typeof v === "string") return breezeIsMediaFilePath(v);
  const kind = String(v.kind || "").toLowerCase();
  if (kind === "audio" || kind === "video") return true;
  for (const f of [v.path, v.url, v.text]) {
    const s = String(f || "").trim();
    if (s && breezeIsMediaFilePath(s)) return true;
  }
  return false;
}
/* 端子取文本：槽 0 文本 / 2 参考文稿 / 3 指令（复用 musicGenSlotText 的取数口径）。 */
function breezeTextSlot(node, slot) {
  const w = wiresTo(node.id).find((x) => Number(x.toIndex) === Number(slot));
  if (w) {
    const src = nodeById(w.from);
    /* 音频 / 视频输入节点：端口 0 = 该文件的 file:/// URL（不是文字）；
       端口 1 = 转写输出（该文件的转写文字，本节点只读用它，绝不自己转录）→ 落到下面取值 */
    if (isBreezeMediaSource(src) && Number(w.fromIndex || 0) <= 0) return "";
  }
  const text = musicGenSlotText(node, slot).trim();
  if (!text) return "";
  return breezeIsMediaValue(text) ? "" : text;
}
/* 端子取音频路径：端口 1（参考音频）之外，**端口 2（参考文稿）接的是音频 / 视频输入节点 */
function breezeAudioSlotPath(node, slot) {
  const idx = Number(slot) || 0;
  let vals = [];
  try {
    vals = inputValuesFor(node, idx) || [];
  } catch (_) {
    vals = [];
  }
  const w = wiresTo(node.id).find((x) => Number(x.toIndex) === idx);
  const src = w ? nodeById(w.from) : null;
  if (isBreezeMediaSource(src)) {
    /* 音频 / 视频输入节点：内容可能是它自己身上的文件（mediaAsset），也可能是接进来的入线
       （继承输入，见 app.js 的 mediaInputValueOf / inheritedMediaValueOf）。一律走同一个取数
       口径 —— 直接读 mediaAsset 会把「层外音频经壳的输入端子接进来」的那份悄悄换回旧文件。 */
    const ownValue =
      typeof mediaInputValueOf === "function" ? mediaInputValueOf(src) : null;
    const own = String((ownValue && ownValue.path) || "").trim();
    if (own && breezeHasAudioExt(own)) return own;
  }
  /* 这条线自己声明的媒体类型就是音频（保存节点 / 生成器 / 音频输入节点都算）时，
     值里的路径**不再要求扩展名**：源头已把「这是音频」说明了，扩展名兜底只用于形状不明的来源
     （否则「保存节点 → 参考文稿口」这种接法会把音频丢掉，运行时白跑一趟引擎）。 */
  let wireIsAudio = false;
  try {
    wireIsAudio = !!(
      w && wireSourceMediaType(src, Number(w.fromIndex || 0), node) === "audio"
    );
  } catch (_) {
    wireIsAudio = false;
  }
  for (const it of vals) {
    if (wireIsAudio) {
      const v = it && it.value;
      const p = String((v && (v.path || v.text || v.url)) || v || "").trim();
      const norm = p ? breezeAudioPathOfValue(p) : "";
      if (norm) return norm;
      continue;
    }
    const p = breezeAudioPathOfValue(it && it.value);
    if (p) return p;
  }
  /* 上游没给结构化值时退回「显示值」，最后再退回槽文本 */
  const shown = src && typeof displayValueOf === "function" ? displayValueOf(src, node) : null;
  const viaDisplay = breezeAudioPathOfValue(shown && shown.text);
  if (viaDisplay) return viaDisplay;
  const fallback = musicGenSlotText(node, idx).trim();
  return breezeAudioPathOfValue(fallback);
}

/* ═══════════ Breeze 文本槽：输入文本 / 参考文本 两个文本框 */
const BREEZE_TEXT_BOXES = [
  {
    slot: 0,
    field: "srcText",
    placeholder: "（端口 0 有文本时这里只读回显；没有就写要念的文字）",
    title: "端子为空时，这个框里的文字就是本次要合成的内容",
    tip: "端子优先：端口 0 有输入时这里只读",
  },
  {
    slot: 2,
    field: "refText",
    placeholder: "（端口 2 有文本时这里只读回显；没有就写参考音频对应的文字）",
    title: "本次要用的参考文本：留空时若选了音色库音色，就用音色库自带的那份",
    tip: "端子优先：端口 2 有输入时这里只读",
  },
];
/** 节点字段上的正文（文本框的真源） */
function breezeTextOf(node, field) {
  return String((node && node[field]) || "");
}
/** 这个框显示什么、能不能改：端子有值 → 端子那份（只读）；端子空 → 节点上那份（可编辑） */
function breezeTextBoxState(node, spec) {
  const slotText = breezeTextSlot(node, spec.slot);
  if (slotText) return { text: slotText, locked: true };
  /* 写「参考音频对应的文字」的那个框：端口上接的是音频 / 视频输入节点 → 一样归端子
     （只读），哪怕它还没转写过（那时显示空，绝不把节点的旧文字或那条音频 URL 顶上来）。 */
  if (spec && spec.field === "refText" && breezeSlotHasMediaSource(node, spec.slot))
    return { text: "", locked: true };
  /* 端口上接的是**媒体来源**（音频 / 视频输入节点之外：生成器、保存节点、把媒体路径当纯文本
     给出的函数 / 工具节点）→ 同样算「端子有输入」：框只读、里面空着。绝不回退成可编辑，
     否则框里会显示节点上那串旧路径，用户以为端子给了参考文本。 */
  if (breezeSlotHasAnySource(node, spec.slot)) return { text: "", locked: true };
  return { text: breezeTextOf(node, spec.field), locked: false };
}
/** 这个槽上接的是不是「音频 / 视频输入节点」（参考源那一路）：接上就叫只读，
    哪怕它的转写还没跑出来（框里空着）—— 免得用户以为能自己填。 */
function breezeSlotHasMediaSource(node, slot) {
  const w = wiresTo(node.id).find((x) => Number(x.toIndex) === Number(slot));
  return !!(w && isBreezeMediaSource(nodeById(w.from)));
}
/** 这个槽上有没有接上来源（数据线，控制线不算）：接上就算「端子有输入」——
    breezeTextBoxState 用它给媒体值（不是文字）的那一路把框钉成只读。 */
function breezeSlotHasAnySource(node, slot) {
  return wiresTo(node.id).some(
    (x) =>
      Number(x.toIndex) === Number(slot) &&
      !x.rel &&
      !(typeof wireFromIsControl === "function" ? wireFromIsControl(x) : false),
  );
}
/** 待合成文本：端口 0 优先，端子为空才用「输入文本」框里那份（playBreezeGenNode 的唯一取数口） */
function breezeSrcTextOf(node) {
  return breezeTextSlot(node, 0) || breezeTextOf(node, "srcText").trim();
}
/** 用户在框里改字：写回节点字段并落库（**不重画**：正在打字时重画会吞掉焦点与光标） */
function breezeTextBoxCommit(node, spec, text) {
  if (!node || !spec) return;
  node[spec.field] = String(text == null ? "" : text);
  try {
    if (typeof scheduleSave === "function") scheduleSave();
  } catch (_) {}
}
/** 清空一个框（只对可编辑的那份有效：端子有输入时本来就不归用户改） */
function breezeTextBoxClear(node, spec) {
  if (!node || !spec) return;
  node[spec.field] = "";
  try {
    if (typeof scheduleSave === "function") scheduleSave();
  } catch (_) {}
  try {
    if (typeof renderCanvas === "function") renderCanvas();
  } catch (_) {}
}
/** 单个文本框（卡片 body 与设置跳窗共用；opts.compact = 卡片 body 的紧凑形态）
 *  界面上只留输入框本身（标题 / 端口状态胶囊 / 各种提示行都去掉了，说明走 hover title） */
function breezeTextBoxFor(node, spec, opts) {
  const o = opts || {};
  const st = breezeTextBoxState(node, spec);
  const box = document.createElement("div");
  box.className = "n-reftext" + (o.compact ? " n-reftext-card" : "");
  const ta = document.createElement("textarea");
  ta.className = "n-text n-reftext-text";
  ta.spellcheck = false;
  ta.rows = o.compact ? 3 : 4;
  ta.id = "breezetext-" + node.id + "-" + spec.field + (o.compact ? "-card" : "-set");
  ta.value = st.text;
  ta.readOnly = !!st.locked;
  ta.placeholder = I18n.t(spec.placeholder);
  ta.title = st.locked ? I18n.t(spec.tip) : I18n.t(spec.title);
  ta.addEventListener("click", (ev) => ev.stopPropagation());
  ta.addEventListener("input", () => {
    if (!st.locked) breezeTextBoxCommit(node, spec, ta.value);
  });
  box.appendChild(ta);
  /* 可编辑且已有内容 → 给一颗「清空」（端子有输入时没什么可清） */
  if (!st.locked && breezeTextOf(node, spec.field).trim()) {
    const ops = document.createElement("div");
    ops.className = "bentry-ops n-reftext-ops";
    const clr = document.createElement("button");
    clr.type = "button";
    clr.className = "mini";
    clr.textContent = I18n.t("清空");
    clr.title = I18n.t("清掉这个框里的文字（端子有输入时这一格本来就不归你改）");
    clr.onclick = (ev) => {
      ev.stopPropagation();
      breezeTextBoxClear(node, spec);
    };
    ops.appendChild(clr);
    box.appendChild(ops);
  }
  return box;
}
/** 两个文本框（顺序 = 输入文本、参考文本；卡片 body 与设置窗共用这一份）。
 *  选了角色预设时只留「输入文本」：参考音频 / 样本文字都来自那一组，端口 1/2 不参与。 */
function breezeTextBoxesFor(node, opts) {
  const o = opts || {};
  const host = document.createElement("div");
  host.className =
    "n-reftext-host n-textslots" + (o.compact ? " n-reftext-host-card" : " n-reftext-host-set");
  const hasPreset = !!breezePresetIdOf(node);
  for (const spec of BREEZE_TEXT_BOXES) {
    if (hasPreset && spec.slot === 2) continue;
    host.appendChild(breezeTextBoxFor(node, spec, o));
  }
  return host;
}
/** 卡片 body 上的两个文本框（app-canvas.js 在摘要之后按 typeof 取；缺模块时不挂） */
function appendBreezeTextBoxesBody(node, body) {
  if (!node || !body || node.kind !== "breeze_gen") return;
  try {
    body.appendChild(breezeTextBoxesFor(node, { compact: true }));
  } catch (_) {}
}
/* ── 角色预设（角色名 + 若干组「音频样本 + 样本文字 + 指令」） */
const BREEZE_PRESET_CACHE_MS = 3000;
let breezePresetCache = { at: 0, presets: [], loading: null };
/** 读预设清单（带 3 秒缓存；画布上多节点同时刷摘要不会把磁盘读穿）。
 *  宿主没装插件 / 桥不可用时返回空数组，绝不抛。 */
function breezePresetsLoad(force) {
  const now = Date.now();
  if (!force && now - breezePresetCache.at < BREEZE_PRESET_CACHE_MS) {
    return Promise.resolve(breezePresetCache.presets);
  }
  if (breezePresetCache.loading) return breezePresetCache.loading;
  const api = typeof window !== "undefined" ? window.api : null;
  if (!api || typeof api.breezePresets !== "function") return Promise.resolve([]);
  const p = Promise.resolve()
    .then(() => api.breezePresets())
    .then((r) => {
      const list = r && r.ok && Array.isArray(r.presets) ? r.presets : [];
      breezePresetCache = { at: Date.now(), presets: list, loading: null };
      return list;
    })
    .catch(() => {
      breezePresetCache = { at: Date.now(), presets: breezePresetCache.presets || [], loading: null };
      return breezePresetCache.presets || [];
    });
  breezePresetCache.loading = p;
  return p;
}
/** 节点上选的角色 / 组（字段名 node.presetId · node.presetGroupId，随节点持久化） */
/* breezePresetIdOf 保留在 renderer/app-nodes.js */
function breezePresetGroupIdOf(node) {
  return String((node && node.presetGroupId) || "").trim();
}
function breezePresetFind(presets, id) {
  const key = String(id || "");
  return (presets || []).find((p) => p && p.id === key) || null;
}
/** 组的显示名：组名优先，无名字的旧组回退「第 N 组」。
 *  角色窗的组卡 / 节点上的两个下拉 / 参数匹配都走这一份 —— 三个地方不许各拼各的。 */
function breezePresetGroupLabel(group, index) {
  const name = String((group && group.name) || "").trim();
  if (name) return name;
  const n = Number(index);
  return I18n.t("第 {n} 组", { n: (isFinite(n) && n >= 0 ? n : 0) + 1 });
}
/** 「第 N 组」这种按序号的写法 → N（1 起）；认不出返回 0。
 *  参数里的组名允许这么写（无名字的旧组没有别的名字可写），空格可有可无。 */
function breezeGroupOrdinalOf(text) {
  const m = String(text == null ? "" : text).trim().match(/^第\s*(\d{1,4})\s*组$/);
  if (!m) return 0;
  const n = Number(m[1]);
  return isFinite(n) && n >= 1 ? n : 0;
}
/** 名称比较口径：忽略首尾空格与大小写（参数是人手写的，不让空格 / 大小写决定成败） */
function breezeNameKey(s) {
  return String(s == null ? "" : s).trim().toLowerCase();
}
/** 参数里的「角色名称」→ 一个角色：名称优先，再退 id；找不到 / 同名多个都算错（不许猜）。 */
function breezeMatchPreset(presets, text) {
  const raw = String(text == null ? "" : text).trim();
  const list = (presets || []).filter((p) => p && !p.draft);
  if (!raw) return { preset: null };
  const key = breezeNameKey(raw);
  let hit = list.filter((p) => breezeNameKey(p.name) === key);
  if (!hit.length) hit = list.filter((p) => String(p.id || "") === raw);
  if (hit.length === 1) return { preset: hit[0] };
  if (hit.length > 1)
    return {
      error:
        I18n.t("参数里的角色「") +
        raw +
        I18n.t("」对上了多个同名角色：") +
        hit.map((p) => String(p.name || p.id) + "(" + p.id + ")").join("、") +
        I18n.t("；请改用角色 id 指定"),
    };
  return {
    error:
      I18n.t("参数里的角色「") +
      raw +
      I18n.t("」没匹配上") +
      (list.length
        ? I18n.t("（现有：") + list.map((p) => String(p.name || p.id)).join("、") + I18n.t("）")
        : I18n.t("（现在还没有角色预设）")),
  };
}
/** 参数里的「组名」→ 角色里的某一组：组名优先，再认「第 N 组」，最后退 id。 */
function breezeMatchGroup(groups, text) {
  const raw = String(text == null ? "" : text).trim();
  const list = (Array.isArray(groups) ? groups : []).filter(Boolean);
  if (!raw) return { group: list[0] || null, index: 0 };
  const all = list.map((g, i) => ({ g, i }));
  const key = breezeNameKey(raw);
  let hit = all.filter((x) => String(x.g.name || "").trim() && breezeNameKey(x.g.name) === key);
  if (!hit.length) {
    const ord = breezeGroupOrdinalOf(raw);
    if (ord) hit = all.filter((x) => x.i + 1 === ord);
  }
  if (!hit.length) hit = all.filter((x) => String(x.g.id || "") === raw);
  if (hit.length === 1) return { group: hit[0].g, index: hit[0].i };
  if (hit.length > 1)
    return {
      error:
        I18n.t("对上了多个同名组：") +
        hit.map((x) => breezePresetGroupLabel(x.g, x.i) + "(" + x.g.id + ")").join("、") +
        I18n.t("；请改用组 id 指定"),
    };
  return {
    error:
      I18n.t("没匹配上") +
      (list.length
        ? I18n.t("（现有：") +
          list.map((g, i) => breezePresetGroupLabel(g, i)).join("、") +
          I18n.t("）")
        : I18n.t("（这个角色还没有样本组）")),
  };
}
/** 参数端子里的「角色名称 + 组名」→ 这次运行该用的 presetId / presetGroupId（纯函数，冒烟直接跑）。
 *  口径（与用户共识一致）：名称没给就用节点已选角色；组名没给就用该角色第一组；
 *  只给组名而节点也没角色 = 报错（组名必须挂在角色下面）；对不上 = 报错，绝不默默换声。 */
function breezeParamPickPlan(node, presets, presetText, groupText) {
  const pText = String(presetText == null ? "" : presetText).trim();
  const gText = String(groupText == null ? "" : groupText).trim();
  if (!pText && !gText) return { presetId: "", presetGroupId: "" };
  let preset = null;
  if (pText) {
    const m = breezeMatchPreset(presets, pText);
    if (m.error) return { error: m.error };
    preset = m.preset;
  } else {
    preset = breezePresetFind(presets, breezePresetIdOf(node));
    if (!preset)
      return {
        error:
          I18n.t("参数给了组名「") +
          gText +
          I18n.t("」，但节点没有选角色：组名必须挂在角色下面（请同时给 breezePreset，或在节点上先选角色）"),
      };
  }
  if (!preset)
    return { error: I18n.t("参数里的角色没匹配上（现在还没有角色预设）") };
  const groups = Array.isArray(preset.groups) ? preset.groups : [];
  if (!gText) {
    const first = groups[0] || null;
    return { presetId: preset.id, presetGroupId: first ? String(first.id || "") : "" };
  }
  const m = breezeMatchGroup(groups, gText);
  if (m.error)
    return {
      error:
        I18n.t("参数里的组名「") +
        gText +
        I18n.t("」在角色「") +
        String(preset.name || preset.id) +
        I18n.t("」里") +
        m.error,
    };
  return { presetId: preset.id, presetGroupId: m.group ? String(m.group.id || "") : "" };
}
/** 上面的 plan + 读一次宿主清单（带缓存）。运行期由 app-node-params.js 调用。 */
async function breezeParamPicks(node, presetText, groupText) {
  const pText = String(presetText == null ? "" : presetText).trim();
  const gText = String(groupText == null ? "" : groupText).trim();
  if (!pText && !gText) return { presetId: "", presetGroupId: "" };
  const presets = await breezePresetsLoad(true);
  return breezeParamPickPlan(node, presets, pText, gText);
}
/** 选了的那一组：指定组优先，组没了退回该角色第一组；返回 { preset, group, index } 或 null */
function breezePresetPick(node, presets) {
  const pid = breezePresetIdOf(node);
  if (!pid) return null;
  const preset = breezePresetFind(presets, pid);
  if (!preset) return null;
  const groups = Array.isArray(preset.groups) ? preset.groups : [];
  const gid = breezePresetGroupIdOf(node);
  let idx = gid ? groups.findIndex((g) => g && g.id === gid) : -1;
  if (idx < 0) idx = 0;
  if (!groups.length) return { preset, group: null, index: 0 };
  return { preset, group: groups[idx], index: idx };
}
/** 摘要 / 状态行上的一行字：角色：旁白 · 第2组；没选 = 空串 */
/* breezePresetLabelOf 保留在 renderer/app-nodes.js */
/** 选了角色但已经不可用（删了 / 组没了 / 缺音频）：返回一句红字提示，正常返回空串 */
function breezePresetProblemOf(node, presets) {
  const pid = breezePresetIdOf(node);
  if (!pid) return "";
  const list = presets || breezePresetCache.presets;
  const preset = breezePresetFind(list, pid);
  if (!preset) return I18n.t("角色预设已删除或不可用，请重选角色");
  const hit = breezePresetPick(node, list);
  if (!hit || !hit.group) return I18n.t("这个角色还没有样本组：请到管理台给它加一组（音频 + 样本文字）");
  if (!hit.group.hasAudio) return I18n.t("角色这一组缺少音频：请到管理台补上参考音频");
  if (!String(hit.group.refText || "").trim())
    return I18n.t("角色这一组缺少样本文字：请到管理台补上（音频与文字必须成对）");
  return "";
}
/* 参考源解析：选了角色 → 用那一组；否则端子优先，端子空了才用音色库（老工作流兼容）。
   返回 {audioPath, refText, voiceId, source, instruction?, presetId?} */
function breezeResolveRef(node, voices, presets) {
  const hit = breezePresetPick(node, presets || breezePresetCache.presets);
  if (hit) {
    /* 选了角色：端口 1 / 2 一律不参与（界面上已隐藏），免得两套参考源打架 */
    return {
      audioPath: String((hit.group && hit.group.audioPath) || ""),
      refText: String((hit.group && hit.group.refText) || ""),
      voiceId: "",
      instruction: String((hit.group && hit.group.instruction) || ""),
      presetId: hit.preset.id,
      presetGroupId: hit.group ? hit.group.id : "",
      source: breezePresetLabelOf(node, presets || breezePresetCache.presets),
    };
  }
  const slot1Audio = breezeAudioSlotPath(node, 1);
  const slot2Audio = breezeAudioSlotPath(node, 2);
  const audioPath = slot1Audio || slot2Audio;
  const slotText = breezeTextSlot(node, 2);
  const ownText = breezeTextOf(node, "refText").trim();
  const voiceId = String((node && node.voice) || "").trim();
  if (audioPath) {
    return {
      audioPath,
      /* 端子文稿 > 节点「参考文本」框里的那份（端子优先，与文本框只读口径同源） */
      refText: slotText || ownText,
      voiceId: "",
      source: slot1Audio ? I18n.t("参考音频端子") : I18n.t("参考音频端子（端口 2 的音频）"),
    };
  }
  if (voiceId) {
    const v = (voices || []).find((x) => x && x.id === voiceId);
    return {
      audioPath: "",
      refText: slotText || ownText || String((v && v.text) || "").trim(),
      voiceId,
      source: I18n.t("音色库：") + voiceId,
    };
  }
  return {
    audioPath: "",
    refText: slotText || ownText,
    voiceId: "",
    source: I18n.t("无参考音频（音色设计）"),
  };
}

/* 后端 / HTTP 错误 → 一句能照着做的中文提示；认不出的原样回显便于排查。
   主进程把 HTTP 错误体整段塞进 error（后端形如 {"detail":{"code":…,"message":…}}）。 */
function breezeErrorText(raw) {
  let s = String(raw || "").trim();
  if (s.startsWith("{")) {
    try {
      const j = JSON.parse(s);
      const d = j && (j.detail || j.error || j.message);
      if (d && typeof d === "object") s = String(d.code || d.message || "").trim() || s;
      else if (typeof d === "string" && d.trim()) s = d.trim();
    } catch (_) {
      /* 非 JSON：按原文处理 */
    }
  }
  const T = I18n.t;
  const exact = {
    text_required: T("待合成文本为空"),
    no_output_path: T("未设置输出路径"),
    no_api_key: T("Breeze TTS 2 服务密钥缺失（请先在「插件 · Breeze TTS 2 本地 TTS」启动一次后端）"),
    empty_audio: T("Breeze TTS 2 后端返回空音频（可换一个参考片段或调整 cfg_scale 后重试）"),
    ref_text_required: T(
      "参考音频必须与参考文本成对提供（请在节点的「参考文本」框里填写，或把音频节点的「转写输出」接到端口 2）",
    ),
    ref_audio_required: T("「音色克隆」需要参考音频（接端子或选一个音色）"),
    mode_conflict: T(
      "「音色设计」不使用参考音频：音色来自 instruction，请改用「音色导演」或清掉参考音频",
    ),
    instruction_required: T("「音色导演」需要 instruction（描述语气、情绪、节奏）"),
    bad_cfg_scale: T("cfg_scale 必须大于 0（官方建议 instruction 场景用 4）"),
    bad_speed: T("speed 需在 0.25 ~ 4.0 之间"),
    unsupported_format: T("后端不支持该输出格式（可选 wav / flac / mp3）"),
    missing_ffmpeg: T("本机缺少 ffmpeg，无法转 mp3（请改用 wav / flac，或重装 Breeze TTS 2 后端）"),
    transcode_failed: T("音频转码失败（请改用 wav / flac，或重装 Breeze TTS 2 后端）"),
    busy_engine: T("引擎正忙（同一时刻只跑一个合成请求），请稍后重试"),
    engine_loading: T("推理引擎还在加载权重（首次需数十秒到数分钟），请稍后重试"),
    engine_down: T("无法连接 Breeze TTS 2 推理引擎（请先点「加载模型」，或重新执行本节点）"),
    engine_stream_broken: T(
      "Breeze 引擎在合成途中中断（这段文本超出引擎一次能装下的长度，已自动改为分段重试）：若反复出现请打开插件控制台查看日志",
    ),
    internal_error: T("Breeze 后端内部出错（详情见插件控制台日志）"),
    engine_rejected: T("Breeze TTS 2 引擎拒绝了这次请求（详情见插件控制台日志）"),
    engine_exited: T("Breeze TTS 2 引擎启动后退出（详情见插件控制台日志）"),
    engine_start_timeout: T("Breeze TTS 2 引擎未能在规定时间内就绪（可打开插件控制台查看启动日志）"),
    not_installed: T("Breeze TTS 2 后端尚未安装或要件不全（请在「插件 · Breeze TTS 2 本地 TTS」中安装）"),
    no_weights: T("未找到 Breeze TTS 2 权重（请重新安装，或指定已有权重目录）"),
    bad_python: T("Breeze TTS 2 需要 Python 3.10+（请检查安装环境）"),
    torch_missing: T("Breeze TTS 2 虚拟环境缺少 torch（请重新安装）"),
    cuda_unavailable: T("torch 看不到 CUDA（Breeze TTS 2 需要 NVIDIA GPU，eager 约 7.7GB 显存）"),
    voice_not_found: T("Breeze TTS 2 音色不存在（请在控制台音色库里重新选择）"),
    voice_audio_required: T("该音色缺少参考音频（请在控制台音色库里补上）"),
    preset_missing: T("角色预设已删除或不可用（请在节点上方「角色」里重新选一个）"),
    preset_group_missing: T("这个角色没有可用的样本组（请到管理台加一组：音频 + 样本文字）"),
    preset_audio_missing: T("角色这一组缺少音频（请到管理台补上参考音频）"),
    backend_down: T("Breeze TTS 2 后端未能在规定时间内就绪（可打开插件控制台查看启动日志）"),
    write_failed: T("音频写盘失败（请检查输出路径是否可写）"),
  };
  const key = s.split(/[:\s]+/)[0].toLowerCase();
  if (exact[s.toLowerCase()]) return exact[s.toLowerCase()];
  if (exact[key])
    return exact[key] + (s.length > key.length ? "：" + s.slice(key.length + 1) : "");
  const httpM = s.match(/^HTTP Error (\d{3})/i);
  if (httpM)
    return T("后端返回 HTTP 错误：") + httpM[1] + T("（请打开插件控制台查看日志）");
  if (/econnrefused|enotfound|fetch failed|socket hang up|timed?\s*out|network/i.test(s))
    return T("无法连接 Breeze TTS 2 后端（后端可能已退出，请重新执行本节点）");
  return s || T("合成失败");
}

/* 确保 Breeze 管理服务在线：已在线直接返回；未运行则拉起并轮询 apiUp。
   { ok:true, st } / { ok:false, cancelled?, error? }（error 已是中文展示文案） */
async function ensureBreezeBackendReady(node) {
  let st = null;
  try {
    st = await fetchMediaBackendStatus(node);
  } catch (_) {
    st = null;
  }
  if (st && st.apiUp) return { ok: true, st };
  if (!window.api || !window.api.breezeStart)
    return { ok: false, error: I18n.t("Breeze 语音插件未就绪") };
  if (!st || !st.installed)
    return { ok: false, st, error: breezeErrorText("not_installed") };
  let r = null;
  try {
    r = await window.api.breezeStart();
  } catch (e) {
    r = { ok: false, error: String((e && e.message) || e) };
  }
  if (r && r.ok) {
    try {
      st = await fetchMediaBackendStatus(node);
    } catch (_) {
      st = null;
    }
    /* startBackend 自身已等到端口就绪 → 这里 apiUp 未确认也放行一次，由合成兜底 */
    if (!st || st.apiUp) return { ok: true, st };
  }
  /* 慢启动 / 后端在别处被拉起：再兜一轮，期间允许被「停止」作废 */
  const deadline = Date.now() + BREEZE_API_WAIT_MS;
  for (;;) {
    if (node && mediaRunStopped(node)) return { ok: false, cancelled: true, st };
    try {
      st = await fetchMediaBackendStatus(node);
    } catch (_) {
      st = null;
    }
    if (st && st.apiUp) return { ok: true, st };
    if (Date.now() >= deadline) break;
    await new Promise((res) => setTimeout(res, BREEZE_API_POLL_MS));
  }
  return { ok: false, st, error: breezeErrorText((r && r.error) || "backend_down") };
}

async function playBreezeGenNode(node, quiet) {
  const useCloud = !!(
    window.MTNodeCompute &&
    window.MTNodeCompute.resolveTargetFor(node, "breeze-tts-local")
  );
  if (!useCloud && (!window.api || !window.api.breezeGenerate)) {
    toast(I18n.t("Breeze 语音插件未就绪"), "err");
    return;
  }
  /* 串行链出队后由 mediaRunPrestart 先点亮了运行态（显存预释放那段也算本次运行）：
     那一下是本运行体的交接，不是「已经在跑」，必须放行 */
  if (node.running && !node._prestart) return;
  /* 「全部终止 / 单独停止」之后不得再起跑（含串行队列里排到点的任务） */
  if (mediaRunStopped(node)) {
    mediaGenMarkDropped(node, false);
    return;
  }
  /* 参数端子里的角色 / 组名没对上（见 app-node-params.js 的 breezeParamPicks）：
     状态行红字写清「哪个名字没匹配上」，这次合成直接停 —— 绝不默默换个声音出声。 */
  const pickError = String(node._npPresetError || "");
  if (pickError) {
    node.error = pickError;
    node.breezeStatus = pickError;
    if (!quiet) toast(pickError, "err");
    renderCanvas();
    return;
  }

  /* 待合成文本：端口 0 优先，端子为空时用节点上「输入文本」框里那份（见 breezeSrcTextOf） */
  const text = breezeSrcTextOf(node);
  if (!text) {
    const msg = I18n.t("待合成文本为空：请在「输入文本」框里填写，或从端口 0 接上文本来源");
    node.error = msg;
    node.breezeStatus = msg;
    if (!quiet) toast(msg, "warn");
    renderCanvas();
    return;
  }
  /* 全局互斥：本地大模型（音乐 / 视频 / 图像 / 语音）全局仅允许 1 个任务（走云端算力不占本机显存锁） */
  if (!useCloud) {
    try {
      const lock = await fetchMediaGenLock();
      if (lock && lock.nodeId && lock.nodeId !== node.id) {
        node.error = mediaGenLockBusyMsg(lock);
        node._busyErrAt = Date.now(); /* 见 app.js sweepStaleMediaBusyErrors：新报的别当场扫掉 */
        node.breezeStatus = node.error;
        if (!quiet) toast(node.error, "warn");
        renderCanvas();
        return;
      }
    } catch {}
  }
  const exp0 = requireMediaGenExport(node, quiet);
  if (!exp0) {
    renderCanvas();
    return;
  }
  const nRolls = attemptCount(node);
  /* 能力档：选了角色 = 音色导演（参考音频 + 指令同时给）；没选角色才用节点上的能力档 */
  const modeCfg = breezeModeOf(node);
  const fmt = breezeFormatOf(node);
  const instructionSlot = breezeTextSlot(node, 3);

  {
    const ui = ensureBackendUiState(node);
    ui.ok = null;
    ui.genPct = 5;
    ui.genMsg = I18n.t("启动后端并合成…");
    stopMediaBackendProbe(node.id);
  }
  /* 取数与解析路径都是 await 之后的事：期间可能已被终止 → 不起跑 */
  if (mediaRunStopped(node)) {
    mediaGenMarkDropped(node, false);
    return;
  }
  node.running = true;
  node.error = null;
  beginNodeRun(node);
  node.genRollDone = 0;
  node.genPaths = [];
  node.breezeStatus = I18n.t("启动后端并合成…");
  renderCanvas();

  const t0 = Date.now();
  let okCount = 0;
  let lastPath = "";
  let managedRun = false;
  try {
    let voices = [];
    if (!useCloud) {
      const ready = await ensureBreezeBackendReady(node);
      if (!ready.ok) {
        if (ready.cancelled || node._aborted) {
          node.error = null;
          node.breezeStatus = I18n.t("已取消");
          const ui0 = ensureBackendUiState(node);
          ui0.genMsg = I18n.t("已取消");
          ui0.genPct = 0;
          return;
        }
        node.error = ready.error;
        node.breezeStatus = ready.error;
        markMediaBackendDown(node, ready.st);
        if (!quiet) toast(node.error, "err");
        return;
      }
      {
        const ui = ensureBackendUiState(node);
        ui.ok = true;
        ui.info = summarizeMediaBackendStatus(node, ready.st);
        stopMediaBackendProbe(node.id);
        ui.genPct = 20;
      }
      startMediaBackendRunWatcher(node);
      voices = (ready.st && ready.st.apiStatus && ready.st.apiStatus.voices) || [];
    } else {
      const ui = ensureBackendUiState(node);
      ui.info = {};
      ui.genPct = 5;
      ui.genMsg = I18n.t("正在匹配云端算力…");
      node.breezeStatus = ui.genMsg;
    }

    /* 取数期间可能已被终止 → 不再往下走（不白跑一趟引擎） */
    if (node._aborted || mediaRunStopped(node)) {
      node.breezeStatus = I18n.t("已取消");
      return;
    }

    /* 角色预设：清单读失败也照常跑（退回端子模式），但选了角色却读不到就得拦住 —— 不能默默换声 */
    const presets = await breezePresetsLoad(true).catch(() => []);
    const presetProblem = breezePresetProblemOf(node, presets);
    if (presetProblem) {
      node.error = presetProblem;
      node.breezeStatus = presetProblem;
      if (!quiet) toast(presetProblem, "err");
      return;
    }
    const ref = breezeResolveRef(node, voices, presets);
    /* 指令：端口 3 > 节点设置里的 instruction > 角色那一组的指令（空 = 忽略，用组里的） */
    const instruction =
      instructionSlot || String(node.instruction || "").trim() || String(ref.instruction || "").trim();
    /* 选了角色：有 instruction 走「音色导演」，留空则走纯「音色克隆」 */
    const mode = ref.presetId ? (instruction ? "direction" : "clone") : modeCfg;
    /* 克隆（有参考音频、无导演指令）的引擎模板 ref_clone_tata 没有负向提示词，引擎对
       cfg_scale≠1.0 会直接 500 —— 这一路只下发 1.0，界面填的值不下发（后端还会再钳一层）。 */
    const cfgLocked =
      mode === "clone" || breezeCfgLockedOf(node, { hasRef: !!ref.audioPath, instruction });
    const cfgScale = cfgLocked ? 1 : breezeCfgScaleOf(node);
    node.cfgClamped = cfgLocked && cfgScale !== breezeCfgScaleOf(node);
    /* 参考音频与参考文本必须成对（官方接口要求）。本节点**不做转录**：端口 2 没给文字、
       节点「参考文本」框里也没填，就在这里拦下，并指路（框里填，或去音频节点点「转录」、
       把它的转写输出接到端口 2）—— 不再自动转写。 */
    if (ref.audioPath && !ref.refText) {
      node.error = breezeErrorText("ref_text_required");
      node.breezeStatus = node.error;
      if (!quiet) toast(node.error, "err");
      return;
    }
    if (ref.audioPath && !instruction && mode === "design") {
      node.error = breezeErrorText("mode_conflict");
      node.breezeStatus = node.error;
      if (!quiet) toast(node.error, "err");
      return;
    }
    node.refSource = ref.source;

    for (let roll = 1; roll <= nRolls; roll++) {
      if (mediaRunStopped(node)) break;
      const exp = await prepareMediaGenRollExport(node, roll, nRolls);
      if (!exp || !exp.ok) {
        requireMediaGenExport(node, quiet);
        node.error = savePathResolveError(exp && exp.code);
        node.breezeStatus = node.error;
        if (!quiet) toast(node.error, "warn");
        return;
      }
      if (roll === 1 && nRolls === 1 && exp.renamed) {
        syncMediaGenPathFromExport(node, exp);
        if (!quiet) toast(I18n.t("目标文件已存在，改为保存为：") + exp.filename, "ok");
      }
      if (exp.managed) managedRun = true;
      /* 种子：与其它媒体节点同一口径 —— 摇数开启时每次合成（含抽卡）种子 +1，
         否则固定种子可复现。缺省值仍是 1（见 breezeSeedOf）。 */
      if (!isFinite(Math.floor(Number(node.seed)))) node.seed = breezeSeedOf(node);
      const seed = nextMediaGenSeed(node);
      {
        const ui = ensureBackendUiState(node);
        ui.genPct = Math.max(ui.genPct || 20, 40);
        ui.genMsg = mediaGenRollProgressTag(node) + I18n.t("Breeze 语音生成中…");
        node.breezeStatus = ui.genMsg;
      }
      node.genRollDone = roll - 1;
      refreshMediaNodeUi(node, { soft: true });

      const breezeParams = {
        nodeId: node.id,
        workflowId: (S.wf && S.wf.id) || "",
        text,
        voice: ref.voiceId,
        refAudio: ref.audioPath,
        refText: ref.refText,
        instruction,
        mode,
        /* 宿主也会据此再解析一次（管理台刚改过预设时以宿主那份为准） */
        presetId: ref.presetId || "",
        presetGroupId: ref.presetGroupId || "",
        cfgScale,
        speed: isFinite(Number(node && node.speed)) ? Number(node.speed) : undefined,
        seed,
        response_format: fmt,
        purpose: "node_synth",
        /* 托管：不下发 outputPath（只走 workflowId + nodeId）→ 宿主落托管目录并回传绝对路径 */
        ...(exp.managed ? {} : { outputPath: exp.path }),
      };
      const r = useCloud
        ? await window.MTNodeCompute.runNodeWithCloud("breeze-tts-local", node, breezeParams, (ev) => {
            if (!ev) return;
            const ui = ensureBackendUiState(node);
            if (Number.isFinite(Number(ev.pct))) ui.genPct = Number(ev.pct);
            ui.genMsg = (ev.message || ev.stage || I18n.t("云端语音合成中…")) + (ev.pct ? ` (${ev.pct}%)` : "");
            node.breezeStatus = ui.genMsg;
            refreshMediaNodeUi(node, { soft: true });
          })
        : await window.api.breezeGenerate(breezeParams);
      if (node._aborted || (r && (r.error === "cancelled" || r.error === "stopped" || r.cancelled))) {
        node.error = null;
        node.breezeStatus = I18n.t("已取消");
        const ui = ensureBackendUiState(node);
        ui.genMsg = I18n.t("已取消");
        ui.genPct = 0;
        return;
      }
      if (!r || !r.ok) {
        if (r && (r.providerFailed || r.providerCancelled) && r.message) {
          node.error = String(r.message);
          node.breezeStatus = node.error;
        } else {
          const err = (r && (r.error || r.message)) || "breeze_failed";
          node.error = breezeErrorText(err);
          node.breezeStatus = node.error;
          if (!useCloud && (!r || looksLikeBackendConnError(err))) markMediaBackendDown(node);
        }
        if (!quiet && !(useCloud && r && (r.providerFailed || r.providerCancelled))) toast(node.error, "err");
        return;
      }
      okCount++;
      lastPath = String(r.path || "");
      if (lastPath) node.genPaths.push(lastPath);
      node.output = { kind: "audio", path: lastPath, text: lastPath };
      node.ranAt = Date.now();
      /* 托管：宿主回传的绝对路径只进 node.output（下游保存节点取它落盘），
         绝不写回节点自己的 outputPath 配置 —— 一写就退回「已配路径」口径。 */
      if (lastPath && nRolls === 1 && !exp.managed) syncMediaGenPathFromExport(node, lastPath);
      node.genRollDone = roll;
    }
    if (node._aborted) {
      node.error = null;
      node.breezeStatus = I18n.t("已取消");
      const ui = ensureBackendUiState(node);
      ui.genMsg = I18n.t("已取消");
      ui.genPct = 0;
      return;
    }
    if (!okCount) return;
    const doneMsg =
      mediaGenDoneMsg(Date.now() - t0) +
      mediaGenManagedTag(managedRun) +
      " · " +
      I18n.t("参考源：") +
      String(node.refSource || "");
    node.breezeStatus = doneMsg;
    {
      const ui = ensureBackendUiState(node);
      ui.genPct = 100;
      ui.genMsg = doneMsg;
    }
    if (!quiet) {
      toast(
        nRolls > 1
          ? I18n.t("Breeze 语音已生成：") + okCount + "/" + nRolls + I18n.t(" 次")
          : I18n.t("Breeze 语音已生成：") + lastPath,
        "ok",
      );
    }
  } catch (e) {
    if (node._aborted) {
      node.error = null;
      node.breezeStatus = I18n.t("已取消");
    } else {
      node.error = breezeErrorText((e && e.message) || String(e));
      node.breezeStatus = node.error;
      if (looksLikeBackendConnError((e && e.message) || String(e)))
        markMediaBackendDown(node);
      if (!quiet) toast(node.error, "err");
    }
  } finally {
    /* 被用户终止时不再驱动下游控制线（否则「已全部终止」后队列又长出新任务） */
    const wasStopped = mediaRunStopped(node);
    node.running = false;
    node._prestart = false;
    node._aborted = false;
    stopMediaBackendRunWatcher(node.id);
    clearPendingRun([node.id]);
    sweepOrphanPendingRuns();
    try {
      if (typeof refreshNodeEl === "function") refreshNodeEl(node.id);
    } catch (_) {}
    renderCanvas();
    try {
      updateRunQueuePanel();
    } catch (_) {}
    scheduleSave();
    if (!wasStopped && okCount > 0 && !node.error && nodeHasOutputContent(node))
      await fireControlOutgoing(node, 1, new Set([node.id]));
  }
}

