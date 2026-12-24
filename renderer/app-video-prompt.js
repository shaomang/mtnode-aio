"use strict";
/* ===== 视频生成节点提示词编辑器（renderer/app-video-prompt.js）=====
 * 适用节点：proc_video（云端视频：HappyWan / MAGI-2 / 自定义）、video_gen（MiniMax H3）、infinitetalk_gen（InfiniteTalk 数字人）
 * 核心能力：
 *   1) 三栏布局（左：提示词编辑/Diff + 单行可折叠 @引用栏；中右：批注卡栏 + 虚线选区框/连线；右：可折叠两段式增强 + Skill 库）；
 *   2) 仅 Agent 运行并修改后新增版本，支持弹窗确认删除历史版本，支持完整撤销/重做（含 @引用插入与快捷键 Ctrl+Z/Y）；
 *   3) 默认采用 MTNode 默认模型（优先 S.config.dsh / deepseek-official / DeepSeek，也可在顶部切模型）；
 *   4) 提示词增强 Skill 库（内置核心+社区 10 项 + mtnode 内置 + 用户自定义永久落盘）+ 画布目录/父目录全局设定集搜寻；
 *   5) 统一两段式增强工作流（单一「⚡ 按勾选Skill分析」按钮，通用分组全选/全取消，特定模型分割线下方单选）。
 * ============================================================================ */

const VPE_STAGE1_DEFAULT =
  "你是资深 AI 视频导演与提示词自检顾问。请基于下方信息对视频提示词做【第一段自检诊断与建议清单】。\n" +
  "核心原则：下方勾选的 Skill 仅是值得留意的「关注点提醒」，并非僵化模板；请充分尊重原作者的创意风格与当代前沿视频模型的理解能力。**不要强行套模板或硬凑修改项**；如果某方面已经表达清楚，请跳过不提。\n\n" +
  "节点参数与上下文：\n{{nodeInfo}}\n\n" +
  "本次勾选启用的自检关注点（在 usedSkills 列出实际参考的 id）：\n{{skillsSection}}\n\n" +
  "用户当前批注（可能含 @引用 节点）：\n{{notesSection}}\n\n" +
  "用户额外聚焦要求：\n{{focusSection}}\n\n" +
  "当前待自检视频提示词（保留 @引用 标记，勿擅自删改有效的 @名称）：\n\"\"\"\n{{prompt}}\n\"\"\"\n" +
  "{{negativeSection}}\n\n" +
  "输出硬规则：\n" +
  "1. 严格只输出一个合法 JSON 对象，不要夹带前后解释文字。\n" +
  "2. 字段格式：\n" +
  "{\n" +
  "  \"usedSkills\": [\"skill-id-1\"],\n" +
  "  \"summary\": \"一句话总评当前提示词清晰度与最值得留意的问题（若无明显问题可直说已很完整）\",\n" +
  "  \"items\": [\n" +
  "    {\n" +
  "      \"id\": \"p1\",\n" +
  "      \"priority\": \"P0\",\n" +
  "      \"severity\": \"critical\",\n" +
  "      \"category\": \"logic\",\n" +
  "      \"skillId\": \"对应的skillId\",\n" +
  "      \"skillTitle\": \"对应的关注点名\",\n" +
  "      \"title\": \"简短提醒标题（12-24字）\",\n" +
  "      \"targetQuote\": \"需要修改或定位的原句片段（无则空串）\",\n" +
  "      \"reason\": \"为什么值得留意（逻辑冲突/指代不清/动作过满/声音约束缺失/模型关注点等）\",\n" +
  "      \"proposedChange\": \"轻量具体的调整建议\"\n" +
  "    }\n" +
  "  ]\n" +
  "}\n" +
  "3. 优先级：P0=逻辑冲突/指代错乱/必然影响出片的硬伤，P1=节奏时长/声音制约/模型特性提醒，P2=轻量清晰度优化。\n" +
  "4. 若当前提示词质量已很好、没有值得提醒的问题，items 允许返回空数组 []。";

const VPE_STAGE2_DEFAULT =
  "你是资深 AI 视频提示词修订助手。用户已在第一段自检清单里审阅并确认（或补充了意见）以下修改项，请执行【第二段真实改写】。\n" +
  "节点参数与上下文：\n{{nodeInfo}}\n\n" +
  "参考关注点：\n{{skillsSection}}\n\n" +
  "用户批注：\n{{notesSection}}\n\n" +
  "【用户已确认执行的修改项（含每条用户补充文本；未勾选的不要采纳）】：\n{{acceptedSection}}\n\n" +
  "原始初始提示词（参考保留核心创意与 @引用）：\n\"\"\"\n{{originalPrompt}}\n\"\"\"\n\n" +
  "当前编辑版提示词：\n\"\"\"\n{{currentPrompt}}\n\"\"\"\n" +
  "{{negativeSection}}\n\n" +
  "输出硬规则：\n" +
  "1. 只落实已勾选的修改项和用户批注，保留原作者文风、主体与有效的 @引用（如 `@标题`），不要引入被用户关闭的修改，也不要强行套用僵化模板。\n" +
  "2. 如有用户在条目中补充了额外说明，必须完整贯彻该补充意图。\n" +
  "3. 严格输出一个合法 JSON 对象：\n" +
  "{\n" +
  "  \"revisedPrompt\": \"改写后的完整可直接生成视频的提示词正文\",\n" +
  "  \"negativePrompt\": \"若需更新反向提示词则填写，否则保留原值或空串\",\n" +
  "  \"summary\": \"一句话概括本版主要改动\",\n" +
  "  \"changes\": [\n" +
  "    {\n" +
  "      \"itemId\": \"对应已确认修改项的 id（如来自用户批注可填 note）\",\n" +
  "      \"before\": \"被改写或替换的原文片段（新增内容可空串）\",\n" +
  "      \"after\": \"改写或新增后的文本片段\",\n" +
  "      \"reason\": \"该处具体修改原因与执行的审批要求\"\n" +
  "    }\n" +
  "  ]\n" +
  "}";

function vpeInterpolate(tpl, vars) {
  let out = String(tpl || "");
  if (vars && typeof vars === "object") {
    for (const k of Object.keys(vars)) {
      out = out.split("{{" + k + "}}").join(String(vars[k] == null ? "" : vars[k]));
    }
  }
  return out;
}

const VPE_FALLBACK_SKILLS = [
  {
    id: "vp-logic-consistency-check",
    name: "vp-logic-consistency-check",
    title: "时空物理与逻辑自洽",
    category: "logic",
    targetModels: [],
    priorityHint: "P0",
    description: "留意是否存在时段/光源矛盾、相互打架的运镜意图，或违背物理常识的动作跳跃。",
    content: "检查光照与时段是否自洽、运镜是否互斥、与参考图或首尾帧是否冲突。",
    source: "builtin",
    enabled: true,
  },
  {
    id: "vp-consistency-anchor",
    name: "vp-consistency-anchor",
    title: "主体与参考素材对齐",
    category: "consistency",
    targetModels: [],
    priorityHint: "P0",
    description: "留意多参考图/视频/音频的指代是否清晰，避免角色或场景要素归属混淆。",
    content: "确认 @引用 职责清晰、多主体归属明确，保留有效 @引用 标记。",
    source: "builtin",
    enabled: true,
  },
  {
    id: "vp-timeline-pacing",
    name: "vp-timeline-pacing",
    title: "时长容量与节奏留白",
    category: "structure",
    targetModels: [],
    priorityHint: "P1",
    description: "对照目标时长，留意动作密度是否过满导致赶拍或截断。",
    content: "留意目标时长能否容纳描述动作，关键动作起止清楚。",
    source: "builtin",
    enabled: true,
  },
  {
    id: "vp-audio-foley-sync",
    name: "vp-audio-foley-sync",
    title: "声音意图与负面制约",
    category: "audio",
    targetModels: [],
    priorityHint: "P1",
    description: "原生有声默认开启；留意无需旁白/配乐时的制约。",
    content: "原生声音默认开启，无需人声/配乐时留意是否已做明确制约。",
    source: "builtin",
    enabled: true,
  },
  {
    id: "vp-visual-clarity",
    name: "vp-visual-clarity",
    title: "视觉可感知性与焦点",
    category: "detail",
    targetModels: [],
    priorityHint: "P2",
    description: "留意过于抽象或堆砌分散焦点的表述。",
    content: "核心情绪宜有可观测视觉线索承载，保持焦点清晰。",
    source: "builtin",
    enabled: true,
  },
  {
    id: "vp-model-kling",
    name: "vp-model-kling",
    title: "可灵 Kling 关注点",
    category: "model",
    targetModels: ["kling", "kling-video", "proc_video"],
    priorityHint: "P0",
    description: "留意主运镜清晰度、首尾帧过渡与原声保留冲突。",
    content: "主运镜清晰、首尾帧聚焦帧间变化、留意原声保留意图。",
    source: "builtin",
    enabled: true,
  },
  {
    id: "vp-model-happywan",
    name: "vp-model-happywan",
    title: "千问 HappyWan / Wan 关注点",
    category: "model",
    targetModels: ["happywan", "wan", "proc_video"],
    priorityHint: "P0",
    description: "留意任务模式对齐、轻微环境动态与 negativePrompt 归位。",
    content: "对齐任务模式，静图留意微动，排除项放 negativePrompt。",
    source: "builtin",
    enabled: true,
  },
  {
    id: "vp-model-seedance",
    name: "vp-model-seedance",
    title: "即梦 Seedance / MAGI-2 关注点",
    category: "model",
    targetModels: ["seedance", "magi-2", "jimeng", "proc_video"],
    priorityHint: "P0",
    description: "留意单镜/多镜意图声明与长时长叙事推进。",
    content: "长时长明确一镜到底或多镜切换，音画意图配合清晰。",
    source: "builtin",
    enabled: true,
  },
  {
    id: "vp-model-minimax-h3",
    name: "vp-model-minimax-h3",
    title: "MiniMax H3 / Hailuo 关注点",
    category: "model",
    targetModels: ["video_gen", "minimax-h3"],
    priorityHint: "P0",
    description: "留意 FL2VA 首尾帧衔接、R2V 参考边界与动作自然闭合。",
    content: "FL2VA 聚焦两帧间变化，循环微动保持恒定曝光与闭合。",
    source: "builtin",
    enabled: true,
  },
];

const VPE_GENERAL_GROUP_ORDER = [
  { id: "logic", label: "逻辑自洽", cats: ["logic", "qc"] },
  { id: "consistency", label: "参考对齐", cats: ["consistency"] },
  { id: "structure", label: "节奏时长", cats: ["structure"] },
  { id: "audio", label: "声音制约", cats: ["audio"] },
  { id: "detail", label: "视觉焦点", cats: ["detail", "camera"] },
  { id: "custom", label: "自定义关注点", cats: ["prompt", "custom"] },
];

let _vpe = {
  open: false,
  nodeId: null,
  verIdx: 0,
  editing: true,
  showDiff: false,
  diffHoverIdx: -1,
  diffPinIdx: -1,
  tab: "enhance", // "enhance" | "skills"
  enhanceCollapsed: false,
  refBarExpanded: false,
  reviewOpen: false,
  reviewFilter: "all", // "all" | "P0" | "P1" | "P2" | "selected"
  reviewHighlightQuote: "",
  saveState: "idle", // "idle" | "pending" | "ok" | "err"
  saveErr: "",
  saveTimer: 0,
  selSnippet: "",
  selStart: 0,
  selEnd: 0,
  activeNoteId: "",
  undoStack: [],
  redoStack: [],
  lastRecordedText: "",
  lastUndoAt: 0,
  overrideRoute: "",
  overrideModel: "",
  skills: [],
  skillsLoaded: false,
  selectedSkillIds: new Set(),
  selectedModelSkillId: "",
  skillSelectionInitedForNode: "",
  globalDocs: [],
  globalDocsWorkspace: "",
  disabledGlobalDocIds: new Set(),
  focusText: "",
  skillSearch: "",
  editingSkill: null,
};

const _vpeRuns = new Map();
let _vpeRunSeq = 0;

function vpeRunOf(node) {
  const nid = typeof node === "string" ? node : node && node.id;
  if (!nid) return null;
  return _vpeRuns.get(nid) || null;
}

function vpeIsBusy(node) {
  return !!vpeRunOf(node);
}

function vpeNotifyQueueAndCanvas(nodeId) {
  if (typeof updateRunQueuePanel === "function") {
    try {
      updateRunQueuePanel();
    } catch (_) {}
  }
  if (typeof renderCanvas === "function") {
    try {
      renderCanvas();
    } catch (_) {}
  }
  if (nodeId && typeof refreshNodeEl === "function") {
    try {
      refreshNodeEl(nodeId);
    } catch (_) {}
  }
}

function vpePendingStage1Of(node) {
  if (!node || !node.promptReview || typeof node.promptReview !== "object") return null;
  const s1 = node.promptReview.pendingStage1;
  return s1 && Array.isArray(s1.items) ? s1 : null;
}

function vpeSetPendingStage1(node, s1) {
  if (!node) return;
  const doc = vpeEnsureReviewDoc(node);
  if (!doc) return;
  doc.pendingStage1 = s1 || null;
  if (typeof scheduleSave === "function") scheduleSave();
  if (typeof renderCanvas === "function") renderCanvas();
  if (node.id && typeof refreshNodeEl === "function") {
    try {
      refreshNodeEl(node.id);
    } catch (_) {}
  }
}

function vpeStage1Counts(s1) {
  const items = s1 && Array.isArray(s1.items) ? s1.items : [];
  let selected = 0;
  let extra = 0;
  let p0 = 0;
  let p1 = 0;
  let p2 = 0;
  for (const it of items) {
    if (!it) continue;
    if (it.priority === "P0") p0++;
    else if (it.priority === "P1") p1++;
    else p2++;
    if (it.selected) {
      selected++;
      if (String(it.extraNote || "").trim()) extra++;
    }
  }
  return { total: items.length, selected, extra, p0, p1, p2 };
}

function vpeFormatStage1CountText(s1) {
  const c = vpeStage1Counts(s1);
  return (
    vpeT("已选 ") +
    c.selected +
    " / " +
    c.total +
    vpeT(" 项") +
    (c.extra ? vpeT("（含 ") + c.extra + vpeT(" 项补充）") : "")
  );
}

function vpeStartRun(node, phase) {
  if (!node || !node.id) return null;
  const abKey = "vpe:" + node.id + ":" + ++_vpeRunSeq;
  const wf = typeof S === "object" && S && S.wf ? S.wf : null;
  const row = {
    key: node.id,
    nodeId: node.id,
    title: node.title || node.kind || vpeT("视频节点"),
    wfId: (wf && wf.id) || "",
    wfName: (wf && (wf.name || wf.id)) || "",
    phase: phase || "stage1",
    stateText:
      phase === "stage2" ? vpeT("提示词生成新版") : vpeT("提示词 Skill 分析"),
    startedAt: Date.now(),
    abKey,
    aborted: false,
    stop: () => {
      row.aborted = true;
      if (_vpeRuns.get(node.id) === row) _vpeRuns.delete(node.id);
      vpeNotifyQueueAndCanvas(node.id);
      if (_vpe.open && _vpe.nodeId === node.id) vpeRender();
      if (_vpe.reviewOpen && _vpe.nodeId === node.id) vpeRenderReviewModal();
    },
  };
  _vpeRuns.set(node.id, row);
  vpeNotifyQueueAndCanvas(node.id);
  return row;
}

function vpeFinishRun(nodeId, row) {
  if (nodeId && _vpeRuns.get(nodeId) === row) {
    _vpeRuns.delete(nodeId);
  }
  vpeNotifyQueueAndCanvas(nodeId);
  if (_vpe.open && _vpe.nodeId === nodeId) vpeRender();
  if (_vpe.reviewOpen && _vpe.nodeId === nodeId) vpeRenderReviewModal();
}

function vpeCancelRun(nodeOrId) {
  const row = vpeRunOf(nodeOrId);
  if (!row) return false;
  row.stop();
  try {
    if (
      row.abKey &&
      typeof window !== "undefined" &&
      window.api &&
      typeof window.api.apiAbort === "function"
    ) {
      window.api.apiAbort(String(row.abKey));
    }
  } catch (_) {}
  vpeToast(vpeT("已停止当前提示词 Agent 运行"), "warn");
  return true;
}

function vpeT(s) {
  return typeof I18n === "object" && I18n && typeof I18n.t === "function" ? I18n.t(s) : s;
}

function vpeToast(msg, lvl) {
  if (typeof toast === "function") toast(msg, lvl);
}

const _vpeVirtualHosts = new Map();

function vpeHostOf(nodeOrId) {
  const id = typeof nodeOrId === "string" ? nodeOrId : (nodeOrId && nodeOrId.id);
  return id ? (_vpeVirtualHosts.get(id) || null) : null;
}

function vpeNode(idOpt) {
  const id = idOpt || _vpe.nodeId;
  if (!id) return null;
  const vh = _vpeVirtualHosts.get(id);
  if (vh && vh.node) return vh.node;
  return typeof nodeById === "function" ? nodeById(id) : null;
}

function vpeIsVideoNode(node) {
  return !!(
    node &&
    (node.kind === "proc_video" ||
      node.kind === "video_gen" ||
      node.kind === "infinitetalk_gen")
  );
}

function vpeSupportsNegativePrompt(node) {
  return !!(node && (node.kind === "proc_video" || node.kind === "infinitetalk_gen"));
}

function vpeGetNegativePrompt(node) {
  if (!node) return "";
  if (node.kind === "proc_video") return String(node.negativePrompt || "");
  if (node.kind === "infinitetalk_gen") return String(node.negative || "");
  return "";
}

function vpeSetNegativePrompt(node, val) {
  if (!node) return;
  const s = String(val == null ? "" : val);
  if (node.kind === "proc_video") node.negativePrompt = s;
  else if (node.kind === "infinitetalk_gen") node.negative = s;
}

function vpeEscapeHtml(s) {
  if (typeof escapePromptHl === "function") return escapePromptHl(s);
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function vpeUpstreamPromptSource(node) {
  if (!node || typeof wiresTo !== "function") return null;
  let pPort = -1;
  if (node.kind === "video_gen") {
    pPort = typeof videoGenPortOfSlot === "function" ? videoGenPortOfSlot(1) : 1;
  } else if (node.kind === "infinitetalk_gen") {
    pPort = 3;
  } else {
    return null;
  }
  const w = (wiresTo(node.id) || []).find((x) => x && Number(x.toIndex) === pPort);
  if (!w) return null;
  const src = typeof nodeById === "function" ? nodeById(w.from) : null;
  return src || null;
}

function vpeInitialPromptOf(node) {
  if (!node) return "";
  const direct = String(node.prompt || "");
  if (direct.trim()) return direct;
  if (node.kind === "video_gen") {
    try {
      if (typeof videoGenSlotValue === "function") {
        const pv = videoGenSlotValue(node, 1);
        if (pv && pv.text) return String(pv.text);
      }
    } catch (_) {}
    const up = vpeUpstreamPromptSource(node);
    if (up && typeof up.text === "string" && up.text.trim()) return up.text;
  } else if (node.kind === "infinitetalk_gen") {
    try {
      if (typeof infinitetalkPortValue === "function") {
        const pv = infinitetalkPortValue(node, 3);
        if (typeof pv === "string" && pv.trim()) return pv;
        if (pv && typeof pv === "object" && pv.text && String(pv.text).trim()) {
          return String(pv.text);
        }
      }
    } catch (_) {}
    const up = vpeUpstreamPromptSource(node);
    if (up && typeof up.text === "string" && up.text.trim()) return up.text;
  }
  return direct;
}

function vpeExpandTitleInline(text, title, repl) {
  if (!title) return { text, hit: false };
  const esc = String(title).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const bar = "[\\s，。、；：！？,.;:!?()（）\\[\\]【】]";
  const re = new RegExp("(^|" + bar + ")" + esc + "(?=$|" + bar + ")", "g");
  let hit = false;
  const out = String(text || "").replace(re, (m, p1) => {
    hit = true;
    return p1 + repl;
  });
  return { text: out, hit };
}

/* 本地视频模型（MiniMax H3 / InfiniteTalk）提示词 @ 引用就地展开（不套 【背景信息】 框架） */
function vpeExpandLocalPromptRefs(rawPrompt, node, portIdx) {
  const base = String(rawPrompt || "").trim();
  if (!base || base.indexOf("@") < 0 || typeof resolveRefs !== "function" || !node) {
    return base;
  }
  let refs = null;
  try {
    refs = resolveRefs(base, node, Number(portIdx) || 0, { skipConnected: true });
  } catch (_) {
    refs = null;
  }
  if (!refs) return base;
  const norm = (s) => String(s || "").replace(/\s+/g, " ").trim().toLowerCase();
  let core = String(refs.prompt || base).trim();
  const seen = new Set([norm(core)]);
  const blocks = [];
  const sources = Array.isArray(refs.textSources) ? refs.textSources : [];
  for (const s of sources) {
    const t = String((s && s.text) || "").trim();
    if (!t) continue;
    const r = vpeExpandTitleInline(core, String((s && s.title) || "").trim(), t);
    if (r.hit) {
      core = r.text.trim();
      seen.add(norm(core));
      continue;
    }
    if (seen.has(norm(t))) continue;
    seen.add(norm(t));
    blocks.push(t);
  }
  return blocks.length ? core + "\n\n" + blocks.join("\n\n") : core;
}

/* 仅确保 promptReview 结构与 v1 原文存在，禁止在保存/修订链中反向覆写 latest.text */
function vpeEnsureReviewDoc(node) {
  if (!node) return null;
  if (!node.promptReview || typeof node.promptReview !== "object") {
    node.promptReview = {
      createdAt: Date.now(),
      versions: [],
      notesLog: [],
    };
  }
  if (!Array.isArray(node.promptReview.versions)) node.promptReview.versions = [];
  if (!Array.isArray(node.promptReview.notesLog)) node.promptReview.notesLog = [];
  if (!node.promptReview.versions.length) {
    node.promptReview.versions.push({
      text: vpeInitialPromptOf(node),
      negativePrompt: vpeGetNegativePrompt(node),
      notes: [],
      ts: Date.now(),
      src: vpeT("原文"),
      usedSkills: [],
      appliedItems: [],
    });
  }
  return node.promptReview;
}

/* 仅在打开编辑器时：若用户在画布卡片直接改过 node.prompt（且非后台运行中），同步到最新编辑版 */
function vpeSyncFromNodeOnOpen(node) {
  const doc = vpeEnsureReviewDoc(node);
  if (!doc || !doc.versions.length || vpeIsBusy(node)) return doc;
  const latest = doc.versions[doc.versions.length - 1];
  const nodePrompt = String(node.prompt || "");
  if (nodePrompt.trim() && nodePrompt !== String(latest.text || "")) {
    latest.text = nodePrompt;
  } else if (
    !nodePrompt.trim() &&
    (node.kind === "video_gen" || node.kind === "infinitetalk_gen") &&
    !String(latest.text || "").trim()
  ) {
    const fallback = vpeInitialPromptOf(node);
    if (fallback.trim()) latest.text = fallback;
  }
  if (vpeSupportsNegativePrompt(node)) {
    const neg = vpeGetNegativePrompt(node);
    if (neg !== String(latest.negativePrompt || "")) {
      latest.negativePrompt = neg;
    }
  }
  return doc;
}

function vpeVersions(node) {
  const doc = vpeEnsureReviewDoc(node || vpeNode());
  return doc ? doc.versions : [];
}

function vpeVisibleVersion() {
  const vs = vpeVersions();
  if (!vs.length) return null;
  const idx = Math.max(0, Math.min(vs.length - 1, _vpe.verIdx));
  _vpe.verIdx = idx;
  _vpe.editing = idx === vs.length - 1;
  return vs[idx];
}

function vpeCurrentVersion() {
  const vs = vpeVersions();
  return vs.length ? vs[vs.length - 1] : null;
}

/* ── 撤销 / 重做栈（打字、@ 插入、恢复历史版均进同一套栈） ── */
function vpeResetUndoForVersion(text) {
  _vpe.undoStack = [];
  _vpe.redoStack = [];
  _vpe.lastRecordedText = String(text == null ? "" : text);
  _vpe.lastUndoAt = 0;
}

function vpeSyncUndoToolbar() {
  if (typeof document === "undefined") return;
  const uBtn = document.getElementById("vpeUndoBtn");
  const rBtn = document.getElementById("vpeRedoBtn");
  const busy = vpeIsBusy(vpeNode());
  if (uBtn) uBtn.disabled = !_vpe.editing || busy || !_vpe.undoStack.length;
  if (rBtn) rBtn.disabled = !_vpe.editing || busy || !_vpe.redoStack.length;
}

function vpePushUndoSnapshot(prevText, selStart, selEnd, force) {
  const prev = String(prevText == null ? "" : prevText);
  const now = Date.now();
  if (
    !force &&
    _vpe.undoStack.length &&
    now - _vpe.lastUndoAt < 450
  ) {
    const top = _vpe.undoStack[_vpe.undoStack.length - 1];
    if (Math.abs(prev.length - String(top.text || "").length) <= 1) {
      _vpe.lastUndoAt = now;
      return;
    }
  }
  const top = _vpe.undoStack[_vpe.undoStack.length - 1];
  if (top && top.text === prev) return;
  _vpe.undoStack.push({
    text: prev,
    selStart: Number(selStart) || prev.length,
    selEnd: Number(selEnd) || prev.length,
  });
  if (_vpe.undoStack.length > 100) _vpe.undoStack.shift();
  _vpe.redoStack = [];
  _vpe.lastUndoAt = now;
  vpeSyncUndoToolbar();
}

function vpeApplyPromptSnapshot(snap) {
  const cur = vpeCurrentVersion();
  const node = vpeNode();
  if (!cur || !node || !snap) return false;
  cur.text = String(snap.text || "");
  _vpe.lastRecordedText = cur.text;
  const ta =
    typeof document !== "undefined" ? document.getElementById("vpePromptTextarea") : null;
  if (ta) {
    ta.value = cur.text;
    const s = Math.max(0, Math.min(cur.text.length, Number(snap.selStart) || 0));
    const e = Math.max(s, Math.min(cur.text.length, Number(snap.selEnd) || s));
    if (typeof ta.setSelectionRange === "function") {
      try {
        ta.setSelectionRange(s, e);
      } catch (_) {}
    }
    if (typeof syncPromptRefBackdrop === "function") {
      try {
        syncPromptRefBackdrop(ta, node);
      } catch (_) {}
    }
  }
  if (typeof document !== "undefined") {
    const p = document.getElementById("vpeCharCountPill");
    if (p) p.textContent = String(cur.text.length) + vpeT(" 字");
  }
  vpeScheduleSave();
  vpeSyncUndoToolbar();
  vpeScheduleAnnoPaint();
  return true;
}

function vpeUndo() {
  if (!_vpe.editing || vpeIsBusy(vpeNode()) || !_vpe.undoStack.length) return false;
  const cur = vpeCurrentVersion();
  if (!cur) return false;
  const ta =
    typeof document !== "undefined" ? document.getElementById("vpePromptTextarea") : null;
  _vpe.redoStack.push({
    text: String(cur.text || ""),
    selStart: ta ? Number(ta.selectionStart) || 0 : String(cur.text || "").length,
    selEnd: ta ? Number(ta.selectionEnd) || 0 : String(cur.text || "").length,
  });
  const snap = _vpe.undoStack.pop();
  return vpeApplyPromptSnapshot(snap);
}

function vpeRedo() {
  if (!_vpe.editing || vpeIsBusy(vpeNode()) || !_vpe.redoStack.length) return false;
  const cur = vpeCurrentVersion();
  if (!cur) return false;
  const ta =
    typeof document !== "undefined" ? document.getElementById("vpePromptTextarea") : null;
  _vpe.undoStack.push({
    text: String(cur.text || ""),
    selStart: ta ? Number(ta.selectionStart) || 0 : String(cur.text || "").length,
    selEnd: ta ? Number(ta.selectionEnd) || 0 : String(cur.text || "").length,
  });
  const snap = _vpe.redoStack.pop();
  return vpeApplyPromptSnapshot(snap);
}

async function vpeDeleteVersion(idx) {
  const doc = vpeEnsureReviewDoc(vpeNode());
  if (!doc || !Array.isArray(doc.versions) || doc.versions.length <= 1) return false;
  if (idx < 0 || idx >= doc.versions.length) return false;
  const target = doc.versions[idx];
  const msg =
    vpeT("确定要删除版本「v") +
    (idx + 1) +
    " · " +
    String((target && target.src) || vpeT("版本")) +
    vpeT("」吗？此操作不可撤销。");
  let yes = false;
  if (typeof confirmDialog === "function") {
    yes = await confirmDialog(msg, {
      title: vpeT("删除版本"),
      okText: vpeT("确认删除"),
      cancelText: vpeT("取消"),
      danger: true,
      defaultCancel: true,
    });
  } else if (typeof window !== "undefined" && typeof window.confirm === "function") {
    yes = window.confirm(msg);
  } else {
    yes = true;
  }
  if (!yes) return false;
  if (typeof pushHistory === "function") pushHistory(vpeT("删除视频提示词版本"));
  doc.versions.splice(idx, 1);
  if (_vpe.verIdx >= doc.versions.length) _vpe.verIdx = doc.versions.length - 1;
  else if (_vpe.verIdx > idx) _vpe.verIdx -= 1;
  const vis = vpeVisibleVersion();
  vpeResetUndoForVersion(vis ? vis.text : "");
  vpeFlushSave({ clearDown: true });
  vpeRender();
  vpeToast(vpeT("已删除该版本"), "ok");
  return true;
}

function vpeNodeSummaryMeta(node) {
  if (!node) return "";
  if (node.kind === "video_gen") {
    return [
      "MiniMax H3",
      String(node.videoMode || "fl2va").toUpperCase(),
      node.ratio || "16:9",
      (node.duration || 5) + "s",
      node.outputRes && node.outputRes !== "auto" ? node.outputRes : "auto",
    ].join(" · ");
  }
  if (node.kind === "infinitetalk_gen") {
    return [
      "InfiniteTalk",
      node.resolution || "480p",
      (Number(node.steps) || 4) + vpeT(" 步"),
    ].join(" · ");
  }
  return [
    node.model || vpeT("默认视频模型"),
    node.videoResolution || "720P",
    node.videoRatio || "16:9",
    (node.videoDuration != null ? node.videoDuration : 5) + "s",
    node.videoAudio !== false ? vpeT("有声") : vpeT("静音"),
    "mode=" + (node.videoMediaMode || "auto"),
  ].join(" · ");
}

function vpeNodePromptContext(node) {
  if (!node) return "";
  if (node.kind === "video_gen") {
    return [
      "- 节点类型: video_gen (MiniMax H3 本地后端)",
      "- 模式 videoMode: " + (node.videoMode || "fl2va"),
      "- 目标时长 duration: " + (node.duration || 5) + " 秒",
      "- 画幅比例 ratio: " + (node.ratio || "16:9"),
      "- 分辨率 outputRes: " + (node.outputRes || "auto"),
    ].join("\n");
  }
  if (node.kind === "infinitetalk_gen") {
    return [
      "- 节点类型: infinitetalk_gen (InfiniteTalk 数字人本地后端)",
      "- 分辨率 resolution: " + (node.resolution || "480p"),
      "- 采样步数 steps: " + (Number(node.steps) || 4),
      "- 说明: 人物图(端口0) + 语音(端口1) + 可选源视频V2V(端口2) 口型同步生成，提示词主要控制人物神态、动作、视角与场景氛围",
    ].join("\n");
  }
  return [
    "- 节点类型: proc_video (云端视频 API)",
    "- 模型 model: " + (node.model || "未指定"),
    "- 素材作用模式 videoMediaMode: " + (node.videoMediaMode || "auto"),
    "- 参考任务类型 videoTaskType: " + (node.videoTaskType || "auto"),
    "- 镜头类型 videoShotType: " + (node.videoShotType || "默认"),
    "- 目标时长 videoDuration: " + (node.videoDuration != null ? node.videoDuration : 5) + " 秒",
    "- 分辨率 videoResolution: " + (node.videoResolution || "720P"),
    "- 画幅比例 videoRatio: " + (node.videoRatio || "16:9"),
    "- 原生音频 videoAudio: " + (node.videoAudio !== false ? "开启" : "关闭"),
  ].join("\n");
}

/* ── Skill 分类判定与单选/全选控制 ── */
function vpeIsModelSkill(sk) {
  if (!sk) return false;
  if (sk.category === "model") return true;
  return Array.isArray(sk.targetModels) && sk.targetModels.length > 0;
}

function vpeDefaultModelSkillId(node, skillsList) {
  const pool = (Array.isArray(skillsList) ? skillsList : _vpe.skills).filter(
    (s) => s && s.enabled !== false && vpeIsModelSkill(s),
  );
  if (!pool.length || !node) return "";
  if (node.kind === "video_gen") {
    const h3 = pool.find((s) => s.id === "vp-model-minimax-h3" || s.name === "h3-dynamic-still-prompt");
    return h3 ? h3.id : pool[0].id;
  }
  if (node.kind === "infinitetalk_gen") return "";
  const m = String(node.model || "").toLowerCase();
  if (m.includes("happywan") || m.includes("wan")) {
    const hw = pool.find((s) => s.id === "vp-model-happywan");
    if (hw) return hw.id;
  }
  if (m.includes("kling")) {
    const kl = pool.find((s) => s.id === "vp-model-kling");
    if (kl) return kl.id;
  }
  if (m.includes("magi") || m.includes("seedance") || m.includes("jimeng")) {
    const m2 = pool.find((s) => s.id === "vp-model-seedance" || s.id === "vp-model-magi2-seedance");
    if (m2) return m2.id;
  }
  return "";
}

function vpeGroupGeneralSkills(skillsList) {
  const enabledGeneral = (Array.isArray(skillsList) ? skillsList : _vpe.skills).filter(
    (s) => s && s.enabled !== false && !vpeIsModelSkill(s),
  );
  const buckets = new Map();
  for (const g of VPE_GENERAL_GROUP_ORDER) buckets.set(g.id, { id: g.id, label: g.label, items: [] });
  for (const sk of enabledGeneral) {
    const cat = String(sk.category || "custom").toLowerCase();
    let targetGroup = "custom";
    for (const g of VPE_GENERAL_GROUP_ORDER) {
      if (g.cats.includes(cat)) {
        targetGroup = g.id;
        break;
      }
    }
    buckets.get(targetGroup).items.push(sk);
  }
  return [...buckets.values()].filter((b) => b.items.length > 0);
}

function vpeSelectAllGeneralSkills(skillsList) {
  const pool = (Array.isArray(skillsList) ? skillsList : _vpe.skills).filter(
    (s) => s && s.enabled !== false && !vpeIsModelSkill(s),
  );
  _vpe.selectedSkillIds = new Set(pool.map((s) => s.id));
  return _vpe.selectedSkillIds;
}

function vpeClearGeneralSkills() {
  _vpe.selectedSkillIds = new Set();
  return _vpe.selectedSkillIds;
}

function vpeToggleModelSkill(skillId) {
  const id = String(skillId || "");
  _vpe.selectedModelSkillId = _vpe.selectedModelSkillId === id ? "" : id;
  return _vpe.selectedModelSkillId;
}

function vpeSelectedSkillsForRun(skillsList, generalIds, modelSkillId) {
  const all = Array.isArray(skillsList) ? skillsList : _vpe.skills;
  const gSet = generalIds instanceof Set ? generalIds : _vpe.selectedSkillIds;
  const mId = modelSkillId !== undefined ? String(modelSkillId || "") : _vpe.selectedModelSkillId;
  const out = [];
  const seen = new Set();
  for (const s of all) {
    if (!s || s.enabled === false || seen.has(s.id)) continue;
    if (vpeIsModelSkill(s)) {
      if (mId && s.id === mId) {
        seen.add(s.id);
        out.push(s);
      }
    } else if (gSet.has(s.id)) {
      seen.add(s.id);
      out.push(s);
    }
  }
  return out;
}

/* ── @ 引用着色、自动补全与悬停预览（不注入/展示全局标签）── */
function vpeGetRefCandidates(node) {
  if (!node) return [];
  const vh = vpeHostOf(node);
  if (vh && vh.adapter && typeof vh.adapter.getRefCandidates === "function") {
    try { return vh.adapter.getRefCandidates() || []; } catch (_) { return []; }
  }
  if (typeof refCandidates !== "function") return [];
  try {
    return refCandidates(node) || [];
  } catch (_) {
    return [];
  }
}

function vpeRenderAtHtml(text, node) {
  const raw = String(text == null ? "" : text);
  if (!raw) return "";
  const escaped = vpeEscapeHtml(raw);
  if (raw.indexOf("@") < 0 || !node) return escaped;
  const cands = vpeGetRefCandidates(node);
  if (!cands.length) return escaped;
  const tokens = [];
  for (const c of cands) {
    if (c && c.title) tokens.push(vpeEscapeHtml(c.title));
  }
  if (!tokens.length) return escaped;
  tokens.sort((a, b) => b.length - a.length);
  const escRe = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp("@(" + tokens.map(escRe).join("|") + ")(?=[^\\w\\u4e00-\\u9fa5]|$)", "g");
  return escaped.replace(re, (full) => '<span class="at-ref-node">' + full + "</span>");
}

function vpeResolveMediaUrl(p) {
  const raw = String(p || "").trim();
  if (!raw) return "";
  if (typeof mediaFileUrlOf === "function") {
    try {
      return mediaFileUrlOf(raw) || raw;
    } catch (_) {}
  }
  if (/^(https?:|file:|data:|blob:)/i.test(raw)) return raw;
  return "file:///" + raw.replace(/\\/g, "/").replace(/^\/+/, "");
}

function vpeResolveAtPreview(node, tokenText) {
  if (!node || !tokenText) return null;
  const vh = vpeHostOf(node);
  if (vh && vh.adapter && typeof vh.adapter.resolveAtPreview === "function") {
    try { return vh.adapter.resolveAtPreview(tokenText) || null; } catch (_) { return null; }
  }
  const rawKey = String(tokenText || "").trim().replace(/^@+/, "");
  if (!rawKey) return null;
  const cands = vpeGetRefCandidates(node);
  let cand = null;
  if (typeof findCandidateByTitle === "function") {
    try {
      cand = findCandidateByTitle(cands, rawKey);
    } catch (_) {}
  }
  if (!cand) {
    cand = cands.find((c) => c && String(c.title || "") === rawKey) || null;
  }
  if (!cand) return null;

  let val = null;
  const owner =
    cand.__assetItem && cand.parent
      ? typeof cand.parent === "string"
        ? typeof nodeById === "function"
          ? nodeById(cand.parent) || cand
          : cand
        : cand.parent
      : cand;
  const portIdx = cand.__assetItem ? Number(cand.itemIdx || 0) : 0;
  if (typeof valueForInput === "function") {
    try {
      val = valueForInput(owner, portIdx, node);
    } catch (_) {}
  }
  if (!val && cand.__assetItem && typeof assetDisplayValueOfPort === "function") {
    try {
      val = assetDisplayValueOfPort(owner, portIdx);
    } catch (_) {}
  }
  const kindHint = cand.__assetItem ? String(cand.type || "") : String(cand.kind || "");
  const mediaPath =
    (val && (val.image || val.video || val.audio || val.path)) ||
    (cand.output && (cand.output.path || (cand.output.paths && cand.output.paths[0]))) ||
    cand.imagePath ||
    cand.videoPath ||
    cand.audioPath ||
    cand.path ||
    "";
  if (
    (val && val.image) ||
    kindHint === "image" ||
    kindHint === "input_image" ||
    kindHint === "proc_image"
  ) {
    return {
      kind: "image",
      kindLabel: vpeT("图像引用"),
      title: cand.title || rawKey,
      path: String(mediaPath || ""),
      url: mediaPath ? vpeResolveMediaUrl(mediaPath) : "",
      excerpt: "",
    };
  }
  if (
    (val && val.video) ||
    kindHint === "video" ||
    kindHint === "input_video" ||
    kindHint === "video_gen" ||
    kindHint === "infinitetalk_gen" ||
    kindHint === "soulxflashhead_gen" ||
    kindHint === "proc_video"
  ) {
    return {
      kind: "video",
      kindLabel: vpeT("视频引用"),
      title: cand.title || rawKey,
      path: String(mediaPath || ""),
      url: mediaPath ? vpeResolveMediaUrl(mediaPath) : "",
      excerpt: "",
    };
  }
  if ((val && val.audio) || kindHint === "audio" || kindHint === "input_audio") {
    return {
      kind: "audio",
      kindLabel: vpeT("音频引用"),
      title: cand.title || rawKey,
      path: String(mediaPath || ""),
      url: mediaPath ? vpeResolveMediaUrl(mediaPath) : "",
      excerpt: "",
    };
  }
  const textBody =
    (val && val.text != null ? String(val.text) : "") ||
    (typeof cand.text === "string" ? cand.text : "") ||
    (cand.output && cand.output.text ? String(cand.output.text) : "") ||
    (mediaPath ? String(mediaPath) : "");
  return {
    kind: "text",
    kindLabel: vpeT("文本/内容引用"),
    title: cand.title || rawKey,
    path: String(mediaPath || ""),
    url: "",
    excerpt:
      textBody.length > 360
        ? textBody.slice(0, 360) + "…"
        : textBody || vpeT("（暂无输出内容，运行上游节点后可预览）"),
  };
}

function vpeEnsureHoverCardDom() {
  if (typeof document === "undefined") return null;
  let card = document.getElementById("vpeAtHoverCard");
  if (card) return card;
  card = document.createElement("div");
  card.id = "vpeAtHoverCard";
  card.className = "vpe-at-hover";
  card.hidden = true;
  document.body.appendChild(card);
  return card;
}

function vpeHideAtHoverCard() {
  if (typeof document === "undefined") return;
  const card = document.getElementById("vpeAtHoverCard");
  if (card) card.hidden = true;
}

function vpeShowAtHoverCard(info, clientX, clientY) {
  const card = vpeEnsureHoverCardDom();
  if (!card || !info) return;
  card.innerHTML = "";
  const head = vpeEl("div", "vpe-hover-head");
  head.appendChild(vpeEl("span", "", "@" + String(info.title || "").replace(/^@+/, "")));
  head.appendChild(vpeEl("span", "vpe-hover-kind", info.kindLabel || info.kind));
  card.appendChild(head);

  if (info.kind === "image" && info.url) {
    const img = document.createElement("img");
    img.className = "vpe-hover-img";
    img.src = info.url;
    img.alt = info.title || "";
    card.appendChild(img);
  } else if (info.kind === "video" && info.url) {
    const vid = document.createElement("video");
    vid.className = "vpe-hover-video";
    vid.src = info.url;
    vid.muted = true;
    vid.playsInline = true;
    vid.preload = "metadata";
    card.appendChild(vid);
  } else if (info.excerpt) {
    card.appendChild(vpeEl("div", "vpe-hover-text", info.excerpt));
  }
  if (info.path) {
    card.appendChild(vpeEl("div", "vpe-hover-path", info.path));
  }

  const vw = typeof window !== "undefined" ? window.innerWidth || 1280 : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight || 800 : 800;
  const left = Math.max(8, Math.min((clientX || 0) + 14, vw - 296));
  const top = Math.max(8, Math.min((clientY || 0) + 14, vh - 240));
  card.style.left = left + "px";
  card.style.top = top + "px";
  card.hidden = false;
}

function vpeHitAtSpan(hl, ta, clientX, clientY) {
  if (!hl) return null;
  if (ta && typeof ta.scrollTop === "number" && hl.scrollTop !== ta.scrollTop) {
    hl.scrollTop = ta.scrollTop;
  }
  if (ta && typeof ta.scrollLeft === "number" && hl.scrollLeft !== ta.scrollLeft) {
    hl.scrollLeft = ta.scrollLeft;
  }
  const spans = hl.querySelectorAll ? hl.querySelectorAll(".at-ref-node") : [];
  let bestFuzzy = null;
  let bestDist = Infinity;
  for (const sp of spans) {
    if (!sp) continue;
    let rects = [];
    if (typeof sp.getClientRects === "function") {
      rects = Array.from(sp.getClientRects());
    } else if (typeof sp.getBoundingClientRect === "function") {
      rects = [sp.getBoundingClientRect()];
    }
    for (const r of rects) {
      if (!r) continue;
      const w = r.width != null ? r.width : r.right - r.left;
      const h = r.height != null ? r.height : r.bottom - r.top;
      if (w <= 0 || h <= 0) continue;
      if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
        return sp;
      }
      if (
        clientX >= r.left - 2 &&
        clientX <= r.right + 2 &&
        clientY >= r.top - 2 &&
        clientY <= r.bottom + 2
      ) {
        const dx = clientX < r.left ? r.left - clientX : clientX > r.right ? clientX - r.right : 0;
        const dy = clientY < r.top ? r.top - clientY : clientY > r.bottom ? clientY - r.bottom : 0;
        const dist = dx * dx + dy * dy;
        if (dist < bestDist) {
          bestDist = dist;
          bestFuzzy = sp;
        }
      }
    }
  }
  return bestFuzzy;
}

function vpeBindTextareaAtHover(ta, node) {
  if (!ta || !node) return;
  ta.addEventListener("mousemove", (ev) => {
    const wrap = ta.closest && ta.closest(".n-prompt-wrap");
    const hl = wrap && wrap.querySelector(".n-prompt-hl");
    if (!hl) return;
    const hitSpan = vpeHitAtSpan(hl, ta, ev.clientX, ev.clientY);
    if (!hitSpan) {
      vpeHideAtHoverCard();
      return;
    }
    const info = vpeResolveAtPreview(node, hitSpan.textContent || "");
    if (info) vpeShowAtHoverCard(info, ev.clientX, ev.clientY);
    else vpeHideAtHoverCard();
  });
  ta.addEventListener("mouseleave", vpeHideAtHoverCard);
  ta.addEventListener("scroll", vpeHideAtHoverCard);
}

function vpeMountAtTextarea(wrapHost, ta, node, onChange) {
  ta.classList.add("n-text");
  ta.addEventListener("keydown", (ev) => {
    if (typeof refKey === "function" && refKey(ta, ev, node)) return;
  });
  ta.addEventListener("click", () => {
    if (typeof S === "object" && S && S.refMenu && typeof refTick === "function") {
      refTick(ta, node);
    }
  });
  ta.addEventListener("blur", () => {
    vpeHideAtHoverCard();
    if (typeof setTimeout === "function") {
      setTimeout(() => {
        if (typeof closeRefMenu === "function") closeRefMenu();
      }, 150);
    }
  });

  if (typeof mountPromptTextarea === "function") {
    mountPromptTextarea(wrapHost, ta, node, (val) => onChange(val));
  } else {
    wrapHost.appendChild(ta);
    ta.oninput = () => onChange(ta.value);
  }
  vpeBindTextareaAtHover(ta, node);
}

function vpeInsertRefAtCursor(tokenText) {
  if (typeof document === "undefined") return;
  const ta = document.getElementById("vpePromptTextarea");
  if (!ta) return;
  const cur = vpeCurrentVersion();
  const s = Number(ta.selectionStart) || 0;
  const e = Number(ta.selectionEnd) || s;
  const v = String(ta.value || "");
  vpePushUndoSnapshot(v, s, e, true);
  const insert = "@" + String(tokenText || "").replace(/^@+/, "") + " ";
  ta.value = v.slice(0, s) + insert + v.slice(e);
  const nextPos = s + insert.length;
  if (typeof ta.setSelectionRange === "function") ta.setSelectionRange(nextPos, nextPos);
  ta.focus();
  if (cur) cur.text = ta.value;
  _vpe.lastRecordedText = ta.value;
  const p = document.getElementById("vpeCharCountPill");
  if (p) p.textContent = String(ta.value.length) + vpeT(" 字");
  if (typeof syncPromptRefBackdrop === "function") {
    try {
      syncPromptRefBackdrop(ta, vpeNode());
    } catch (_) {}
  }
  vpeScheduleSave();
  vpeSyncUndoToolbar();
  vpeScheduleAnnoPaint();
}

/* ── 批注虚线选区框 + SVG 虚线连线（参考会话批注实现）── */
let _vpePaintRaf = 0;

function vpeScheduleAnnoPaint() {
  if (typeof requestAnimationFrame === "function") {
    if (_vpePaintRaf) return;
    _vpePaintRaf = requestAnimationFrame(() => {
      _vpePaintRaf = 0;
      vpePaintAnnoOverlay();
    });
  } else {
    vpePaintAnnoOverlay();
  }
}

function vpeLocateNoteSpan(text, nt) {
  const s = String(text || "");
  if (!s || !nt || nt.kind !== "local") return null;
  const snip = String(nt.snippet || "");
  const st = Number(nt.start);
  const en = Number(nt.end);
  if (
    Number.isFinite(st) &&
    Number.isFinite(en) &&
    en > st &&
    st >= 0 &&
    en <= s.length &&
    (!snip || s.slice(st, en).trim() === snip)
  ) {
    return { start: st, end: en };
  }
  if (!snip) return null;
  const hit = s.indexOf(snip);
  if (hit >= 0) {
    nt.start = hit;
    nt.end = hit + snip.length;
    return { start: hit, end: hit + snip.length };
  }
  return null;
}

function vpeMeasureTextRangeRects(mirrorEl, taEl, fullText, start, end, clipRect) {
  if (!mirrorEl || typeof document === "undefined" || !document.createRange) return [];
  /* 先写入文本再设置 scrollTop，避免空内容时 scrollTop 被浏览器夹回 0 */
  mirrorEl.textContent = fullText + "\n ";
  if (taEl) {
    mirrorEl.scrollTop = Number(taEl.scrollTop) || 0;
    mirrorEl.scrollLeft = Number(taEl.scrollLeft) || 0;
  }
  const tn = mirrorEl.firstChild;
  if (!tn) return [];
  const s = Math.max(0, Math.min(fullText.length, start));
  const e = Math.max(s, Math.min(fullText.length, end));
  if (e <= s) return [];
  try {
    const rng = document.createRange();
    rng.setStart(tn, s);
    rng.setEnd(tn, e);
    const list = rng.getClientRects ? rng.getClientRects() : [];
    const out = [];
    for (const r of list) {
      if (!r || r.width < 1 || r.height < 1) continue;
      if (clipRect) {
        if (r.bottom <= clipRect.top + 2 || r.top >= clipRect.bottom - 2) continue;
        const left = Math.max(clipRect.left + 2, r.left);
        const right = Math.min(clipRect.right - 2, r.right);
        const top = Math.max(clipRect.top + 2, r.top);
        const bottom = Math.min(clipRect.bottom - 2, r.bottom);
        if (right <= left || bottom <= top) continue;
        out.push({ left, top, right, bottom, width: right - left, height: bottom - top });
      } else {
        out.push(r);
      }
    }
    return out;
  } catch (_) {
    return [];
  }
}

function vpePaintAnnoOverlay() {
  if (typeof document === "undefined" || !_vpe.open) return;
  const bodyEl = document.getElementById("vpeBodyPane");
  const marksBox = document.getElementById("vpeAnnoMarks");
  const wiresSvg = document.getElementById("vpeAnnoWires");
  const ta = document.getElementById("vpePromptTextarea");
  const mirror = document.getElementById("vpeAnnoMirror");
  if (!bodyEl || !marksBox || !wiresSvg) return;

  marksBox.innerHTML = "";
  while (wiresSvg.firstChild) wiresSvg.removeChild(wiresSvg.firstChild);

  const visible = vpeVisibleVersion();
  const notes = (visible && visible.notes) || [];
  if (!notes.length || !ta || _vpe.showDiff) return;

  const bodyRect = bodyEl.getBoundingClientRect ? bodyEl.getBoundingClientRect() : null;
  const taRect = ta.getBoundingClientRect ? ta.getBoundingClientRect() : null;
  if (!bodyRect || !taRect || !taRect.width) return;

  const NS = "http://www.w3.org/2000/svg";
  const text = String(ta.value || "");

  for (const nt of notes) {
    if (!nt || !nt.id) continue;
    const isActive = _vpe.activeNoteId === nt.id;
    const cardEl = document.querySelector('.vpe-note-card[data-note-id="' + nt.id + '"]');
    const cardRect = cardEl && cardEl.getBoundingClientRect ? cardEl.getBoundingClientRect() : null;

    let rects = [];
    if (nt.kind === "local" && mirror) {
      const span = vpeLocateNoteSpan(text, nt);
      if (span) {
        rects = vpeMeasureTextRangeRects(mirror, ta, text, span.start, span.end, taRect);
      }
    }

    for (const r of rects) {
      const box = document.createElement("div");
      box.className = "vpe-anno-mark" + (isActive ? " on" : "");
      box.style.left = Math.round(r.left - bodyRect.left - 2) + "px";
      box.style.top = Math.round(r.top - bodyRect.top - 1) + "px";
      box.style.width = Math.max(4, Math.round(r.width + 4)) + "px";
      box.style.height = Math.max(4, Math.round(r.height + 2)) + "px";
      marksBox.appendChild(box);
    }

    if (cardRect && cardRect.width && cardRect.bottom > bodyRect.top && cardRect.top < bodyRect.bottom) {
      const anchorRect = rects.length ? rects[0] : null;
      const x1 = anchorRect
        ? anchorRect.right - bodyRect.left + 3
        : taRect.right - bodyRect.left - 6;
      const y1 = anchorRect
        ? Math.max(taRect.top, Math.min(taRect.bottom, anchorRect.top + anchorRect.height / 2)) - bodyRect.top
        : Math.max(taRect.top + 14, Math.min(taRect.bottom - 14, cardRect.top + 18)) - bodyRect.top;
      const x2 = cardRect.left - bodyRect.left - 2;
      const y2 = cardRect.top - bodyRect.top + Math.min(18, Math.max(8, cardRect.height / 2));
      if (x2 > x1 + 6) {
        const mid = Math.max(12, (x2 - x1) * 0.45);
        const path = document.createElementNS(NS, "path");
        path.setAttribute(
          "d",
          "M" + x1 + " " + y1 + " C" + (x1 + mid) + " " + y1 + "," + (x2 - mid) + " " + y2 + "," + x2 + " " + y2,
        );
        path.setAttribute("class", "vpe-anno-wire" + (isActive ? " on" : ""));
        wiresSvg.appendChild(path);
      }
    }
  }
}

/* ── 默认 Agent 模型解析：优先 MTNode 默认模型（S.config.dsh / DeepSeek）── */
function vpeFindFirstTextOpenAi() {
  const list = (typeof S === "object" && S && S.config && Array.isArray(S.config.providers))
    ? S.config.providers
    : [];
  const off = typeof providerDisabled === "function" ? providerDisabled : null;
  for (const p of list) {
    if (!p || p.type !== "text_openai") continue;
    if (off && off(p)) continue;
    if (!String(p.apiKey || "").trim()) continue;
    const models =
      typeof providerSelectableModels === "function"
        ? providerSelectableModels(p)
        : Array.isArray(p.models)
          ? p.models
          : [];
    if (models.length) return { prov: p, model: String(models[0]) };
  }
  return null;
}

function vpeAgentModelChoices() {
  const choices = [];
  const seen = new Set();
  const pushChoice = (route, prov, model, labelPrefix) => {
    if (!prov || !model) return;
    if (!String(prov.apiKey || "").trim()) return;
    const key = route + "::" + model;
    if (seen.has(key)) return;
    seen.add(key);
    choices.push({
      key,
      route,
      model: String(model),
      prov,
      label: (labelPrefix ? labelPrefix + " · " : "") + (prov.name || route) + " / " + model,
    });
  };
  const dshCfg = (typeof S === "object" && S && S.config && S.config.dsh) || {};
  const dshProv = typeof dshProvider === "function" ? dshProvider() : null;
  if (dshProv) {
    const dModels =
      Array.isArray(dshProv.models) && dshProv.models.length
        ? dshProv.models
        : [dshCfg.model || "deepseek-chat"];
    for (const m of dModels) pushChoice("deepseek-official", dshProv, m, "DeepSeek");
  }
  const list = (typeof S === "object" && S && S.config && Array.isArray(S.config.providers))
    ? S.config.providers
    : [];
  const off = typeof providerDisabled === "function" ? providerDisabled : null;
  for (const p of list) {
    if (!p || p.type !== "text_openai" || (off && off(p))) continue;
    if (!String(p.apiKey || "").trim()) continue;
    const models =
      typeof providerSelectableModels === "function"
        ? providerSelectableModels(p)
        : Array.isArray(p.models)
          ? p.models
          : [];
    for (const m of models) {
      pushChoice("mtnode_" + p.id, p, m, "");
    }
  }
  return choices;
}

function vpeResolveAgentSpec(override) {
  const ov = override && typeof override === "object" ? override : _vpe;
  const wantRoute = String(ov.overrideRoute || "").trim();
  const wantModel = String(ov.overrideModel || "").trim();
  const dshCfg = (typeof S === "object" && S && S.config && S.config.dsh) || {};
  const defaultModel = String(dshCfg.model || "").trim();
  const defaultRoute = String(dshCfg.provider || "").trim();

  const tryRoute = (route, preferredModel) => {
    if (!route) return null;
    let prov =
      typeof providerForAgentRoute === "function" ? providerForAgentRoute(route) : null;
    if (!prov && route === "deepseek-official" && typeof dshProvider === "function") {
      prov = dshProvider();
    }
    if (!prov || !String(prov.apiKey || "").trim()) return null;
    const models =
      typeof providerSelectableModels === "function"
        ? providerSelectableModels(prov)
        : Array.isArray(prov.models)
          ? prov.models
          : [];
    let model = "";
    if (
      preferredModel &&
      (!models.length || models.includes(preferredModel) || route === "deepseek-official")
    ) {
      model = preferredModel;
    } else if (models.length) {
      model = String(models[0]);
    } else if (route === "deepseek-official") {
      model = "deepseek-chat";
    }
    if (!model) return null;
    return { route, prov, model };
  };

  if (wantRoute) {
    const hit = tryRoute(wantRoute, wantModel);
    if (hit) return hit;
  }

  if (defaultRoute) {
    const hit = tryRoute(defaultRoute, defaultModel);
    if (hit) return hit;
  }

  {
    const hit = tryRoute("deepseek-official", defaultModel);
    if (hit) return hit;
  }

  for (const fnName of ["preferredAgentProviderRoute", "defaultAgentProviderRoute"]) {
    try {
      const fn = typeof globalThis !== "undefined" ? globalThis[fnName] : null;
      if (typeof fn === "function") {
        const r = fn();
        const hit = tryRoute(r, defaultModel);
        if (hit) return hit;
      }
    } catch (_) {}
  }

  const any = vpeFindFirstTextOpenAi();
  if (any) return { route: "mtnode_" + any.prov.id, prov: any.prov, model: any.model };
  return null;
}

/* ── Skill 库读写与全局设定文档发现 ── */
async function vpeLoadSkills(force, node) {
  if (!_vpe.skillsLoaded || force || !_vpe.skills.length) {
    let loaded = null;
    try {
      if (
        typeof window !== "undefined" &&
        window.api &&
        typeof window.api.videoPromptSkillsList === "function"
      ) {
        const r = await window.api.videoPromptSkillsList();
        if (r && r.ok && Array.isArray(r.skills)) loaded = r.skills;
      }
    } catch (_) {}
    _vpe.skills = loaded && loaded.length ? loaded : VPE_FALLBACK_SKILLS.map((x) => Object.assign({}, x));
    _vpe.skillsLoaded = true;
  }
  const target = node || vpeNode();
  const nid = (target && target.id) || "";
  if (!_vpe.selectedSkillIds.size || (nid && _vpe.skillSelectionInitedForNode !== nid)) {
    vpeSelectAllGeneralSkills(_vpe.skills);
    _vpe.selectedModelSkillId = vpeDefaultModelSkillId(target, _vpe.skills);
    if (nid) _vpe.skillSelectionInitedForNode = nid;
  }
  return _vpe.skills;
}

async function vpeLoadGlobalDocs(force) {
  const vh = vpeHostOf(_vpe.nodeId);
  const hostDocs = vh && vh.adapter && typeof vh.adapter.getGlobalDocs === "function"
    ? (vh.adapter.getGlobalDocs() || [])
    : [];
  const ws =
    vh && vh.adapter && vh.adapter.workspaceDir
      ? String(vh.adapter.workspaceDir).trim()
      : typeof wfWorkspace === "function"
        ? String(wfWorkspace() || "").trim()
        : (typeof S === "object" && S && S.wf && S.wf.workspace ? String(S.wf.workspace).trim() : "");
  if (!ws && !hostDocs.length) {
    _vpe.globalDocs = [];
    _vpe.globalDocsWorkspace = "";
    return [];
  }
  const cacheKey = (ws || "__host__") + (hostDocs.length ? ":" + hostDocs.map((d) => d.relPath || d.title).join(",") : "");
  if (!force && _vpe.globalDocsWorkspace === cacheKey && _vpe.globalDocs.length) {
    return _vpe.globalDocs;
  }
  let docs = hostDocs.slice();
  if (ws) {
    try {
      if (
        typeof window !== "undefined" &&
        window.api &&
        typeof window.api.videoPromptDiscoverGlobalDocs === "function"
      ) {
        const r = await window.api.videoPromptDiscoverGlobalDocs({ workspaceDir: ws });
        if (r && r.ok && Array.isArray(r.docs)) {
          const seen = new Set(docs.map((d) => String(d.relPath || d.title || "").toLowerCase()));
          r.docs.forEach((d) => {
            const k = String(d.relPath || d.title || "").toLowerCase();
            if (!seen.has(k)) { seen.add(k); docs.push(d); }
          });
        }
      }
    } catch (_) {}
  }
  _vpe.globalDocsWorkspace = cacheKey;
  _vpe.globalDocs = docs;
  return docs;
}

function vpeFormatGlobalDocsBlock(docs, disabledSet) {
  const list = Array.isArray(docs) ? docs : _vpe.globalDocs;
  const off = disabledSet instanceof Set ? disabledSet : _vpe.disabledGlobalDocIds;
  const active = (list || []).filter((d) => d && d.id && !off.has(d.id));
  if (!active.length) {
    return "（当前画布目录及父目录未发现已启用的总设定集/全局规则文档）";
  }
  return active
    .map(
      (d, idx) =>
        "### [设定文档 " +
        (idx + 1) +
        "] [" +
        String(d.scopeLabel || d.scope || "目录") +
        "] " +
        String(d.relPath || d.name || "") +
        "\n" +
        String(d.excerpt || ""),
    )
    .join("\n\n");
}

function vpeFormatSkillsBlock(skills, concise) {
  if (!skills || !skills.length) return "（无启用 Skill）";
  return skills
    .map((s, idx) => {
      const tag =
        s.source === "user"
          ? "自定义"
          : s.source === "mtnode-builtin"
            ? "MTNode内置"
            : "内置精选";
      const models =
        Array.isArray(s.targetModels) && s.targetModels.length
          ? " | 适用:" + s.targetModels.join(",")
          : "";
      const body = concise
        ? String(s.description || s.content || "").slice(0, 240)
        : String(s.content || s.description || "");
      return (
        "### [" +
        (idx + 1) +
        "] id=" +
        s.id +
        " | " +
        s.title +
        " (" +
        tag +
        " · " +
        (s.category || "general") +
        models +
        ")\n说明：" +
        String(s.description || "") +
        "\n规则：\n" +
        body
      );
    })
    .join("\n\n");
}

function vpeFormatNotesBlock(notes) {
  if (!notes || !notes.length) return "（无额外批注）";
  return notes
    .map((nt, i) => {
      const kind = nt.kind === "local" && nt.snippet ? "局部批注[" + nt.snippet + "]" : "全文批注";
      return i + 1 + ". " + kind + "：" + String(nt.body || "").trim();
    })
    .join("\n");
}

/* ── 两段式 Prompt 构造（登记进 PS · agent-prompts/index.json） ── */
function vpeBuildStage1Prompt(opts) {
  const o = opts || {};
  const node = o.node || vpeNode();
  const skills = Array.isArray(o.explicitSkills)
    ? o.explicitSkills
    : vpeSelectedSkillsForRun(
        o.skills || _vpe.skills,
        o.selectedIds || _vpe.selectedSkillIds,
        o.modelSkillId !== undefined ? o.modelSkillId : _vpe.selectedModelSkillId,
      );
  const vars = {
    nodeInfo: vpeNodePromptContext(node),
    skillsSection: vpeFormatSkillsBlock(skills, false),
    notesSection: vpeFormatNotesBlock(o.notes),
    focusSection: String(o.focusText || "").trim() || "（无特定聚焦，请按已勾选关注点做轻量提示词自检）",
    prompt: String(o.prompt || ""),
    negativeSection: vpeSupportsNegativePrompt(node)
      ? "当前反向提示词 negativePrompt：\n\"\"\"\n" + String(o.negativePrompt || "") + "\n\"\"\""
      : "",
  };
  return typeof PS === "function"
    ? PS("video_prompt.stage1_analyze", VPE_STAGE1_DEFAULT, vars)
    : vpeInterpolate(VPE_STAGE1_DEFAULT, vars);
}

function vpeBuildStage2Prompt(opts) {
  const o = opts || {};
  const node = o.node || vpeNode();
  const notesOnly = o.notesOnly === true;
  const accepted = notesOnly
    ? []
    : (Array.isArray(o.items) ? o.items : []).filter((it) => it && it.selected);
  const usedIds = new Set(accepted.map((x) => x.skillId).filter(Boolean));
  const skillPool = notesOnly
    ? []
    : (Array.isArray(o.skills) ? o.skills : _vpe.skills).filter(
        (s) => s && (usedIds.has(s.id) || (o.usedSkills || []).includes(s.id)),
      );
  const acceptedSection = notesOnly
    ? "（纯批注修订模式：严格仅按上方「用户批注」逐条落实修改，未批注部分尽量保持原表达与结构，不要执行右侧 Skill 自检规范扩展或重构）"
    : accepted.length
      ? accepted
          .map((it, idx) => {
            const extra = String(it.extraNote || "").trim();
            return (
              "[" +
              (idx + 1) +
              "] [" +
              (it.priority || "P1") +
              "] " +
              String(it.title || "") +
              (it.targetQuote ? "\n原句锚点：" + it.targetQuote : "") +
              "\n诊断理由：" +
              String(it.reason || "") +
              "\n建议修改：" +
              String(it.proposedChange || "") +
              (extra ? "\n[用户补充要求（追加指令，务必落实）]：" + extra : "")
            );
          })
          .join("\n\n")
      : "（用户未勾选条目，请仅根据批注微调并保持原意）";

  const vars = {
    nodeInfo: vpeNodePromptContext(node),
    skillsSection: notesOnly
      ? "（纯批注修订：不执行任何提示词检查 Skill）"
      : vpeFormatSkillsBlock(skillPool, true),
    notesSection: vpeFormatNotesBlock(o.notes),
    acceptedSection,
    originalPrompt: String(o.originalPrompt || ""),
    currentPrompt: String(o.currentPrompt || ""),
    negativeSection: vpeSupportsNegativePrompt(node)
      ? "当前反向提示词 negativePrompt：\n\"\"\"\n" + String(o.negativePrompt || "") + "\n\"\"\""
      : "",
  };
  return typeof PS === "function"
    ? PS("video_prompt.stage2_apply", VPE_STAGE2_DEFAULT, vars)
    : vpeInterpolate(VPE_STAGE2_DEFAULT, vars);
}

/* ── JSON 解析容错（剥离 <think> 与 Markdown 围栏）── */
function vpeExtractJsonObjectText(rawText) {
  let s = String(rawText || "").trim();
  s = s.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence && fence[1]) s = fence[1].trim();
  const first = s.indexOf("{");
  const last = s.lastIndexOf("}");
  if (first >= 0 && last > first) {
    return s.slice(first, last + 1);
  }
  return s;
}

function vpeNormPriority(p, sev) {
  const up = String(p || "").trim().toUpperCase();
  if (/^P[0-3]$/.test(up)) return up;
  const s = String(sev || "").trim().toLowerCase();
  if (s === "critical" || s === "blocker") return "P0";
  if (s === "low" || s === "polish" || s === "minor") return "P2";
  return "P1";
}

function vpeParseStage1Response(rawText) {
  const jsonText = vpeExtractJsonObjectText(rawText);
  let parsed = null;
  try {
    parsed = JSON.parse(jsonText);
  } catch (e) {
    throw new Error(vpeT("模型未返回可解析的建议清单 JSON：") + ((e && e.message) || e));
  }
  if (!parsed || typeof parsed !== "object") {
    throw new Error(vpeT("建议清单 JSON 格式无效"));
  }
  const rawItems = Array.isArray(parsed.items)
    ? parsed.items
    : Array.isArray(parsed.suggestions)
      ? parsed.suggestions
      : [];
  const rank = { P0: 0, P1: 1, P2: 2, P3: 3 };
  const items = rawItems
    .filter((it) => it && typeof it === "object")
    .map((it, idx) => {
      const prio = vpeNormPriority(it.priority, it.severity);
      return {
        id: String(it.id || "item_" + (idx + 1)),
        priority: prio,
        severity: String(
          it.severity || (prio === "P0" ? "critical" : prio === "P2" ? "low" : "high"),
        ).toLowerCase(),
        category: String(it.category || "general"),
        skillId: String(it.skillId || ""),
        skillTitle: String(it.skillTitle || it.skillId || ""),
        title: String(it.title || vpeT("优化建议 ") + (idx + 1)),
        targetQuote: String(it.targetQuote || it.quote || ""),
        reason: String(it.reason || ""),
        proposedChange: String(it.proposedChange || it.suggestion || it.change || ""),
        selected: it.selected !== false,
        extraNote: String(it.extraNote || ""),
      };
    });
  items.sort((a, b) => (rank[a.priority] ?? 9) - (rank[b.priority] ?? 9));
  return {
    summary: String(parsed.summary || ""),
    usedSkills: Array.isArray(parsed.usedSkills) ? parsed.usedSkills.map(String) : [],
    items,
  };
}

function vpeParseStage2Response(rawText) {
  const trimmed = String(rawText || "").replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const jsonText = vpeExtractJsonObjectText(trimmed);
  try {
    const parsed = JSON.parse(jsonText);
    if (parsed && typeof parsed === "object") {
      const rp =
        typeof parsed.revisedPrompt === "string"
          ? parsed.revisedPrompt
          : typeof parsed.revised_prompt === "string"
            ? parsed.revised_prompt
            : typeof parsed.prompt === "string"
              ? parsed.prompt
              : null;
      if (rp != null) {
        const np =
          parsed.negativePrompt != null
            ? String(parsed.negativePrompt).trim()
            : parsed.negative_prompt != null
              ? String(parsed.negative_prompt).trim()
              : null;
        const changes = Array.isArray(parsed.changes)
          ? parsed.changes
              .filter((c) => c && typeof c === "object")
              .map((c) => ({
                itemId: String(c.itemId || c.id || ""),
                before: String(c.before || ""),
                after: String(c.after || ""),
                reason: String(c.reason || ""),
              }))
              .filter((c) => c.after || c.before || c.reason)
          : [];
        return {
          revisedPrompt: rp.trim(),
          negativePrompt: np,
          summary: String(parsed.summary || ""),
          changes,
        };
      }
    }
  } catch (_) {}
  const stripped = trimmed.replace(/^```[\w-]*\s*\n?/, "").replace(/\n?```\s*$/, "").trim();
  return {
    revisedPrompt: stripped,
    negativePrompt: null,
    summary: "",
    changes: [],
  };
}

/* ── 行/句级 Diff 分块 + 修改原因匹配 ── */
function vpeComputeDiff(baseText, newText) {
  const a = String(baseText || "").replace(/\r\n/g, "\n").split("\n");
  const b = String(newText || "").replace(/\r\n/g, "\n").split("\n");
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] =
        a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const out = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push({ type: "eq", text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ type: "del", text: a[i++] });
    } else {
      out.push({ type: "add", text: b[j++] });
    }
  }
  while (i < m) out.push({ type: "del", text: a[i++] });
  while (j < n) out.push({ type: "add", text: b[j++] });
  return out;
}

function vpeSplitDiffUnits(text) {
  const lines = String(text || "").replace(/\r\n/g, "\n").split("\n");
  const units = [];
  for (let li = 0; li < lines.length; li++) {
    const ln = lines[li];
    if (!ln.trim()) {
      if (li < lines.length - 1) units.push("");
      continue;
    }
    const parts = ln.split(/(?<=[。！？；.!?;])\s*/);
    for (const p of parts) {
      const s = String(p || "").trim();
      if (s) units.push(s);
    }
  }
  return units;
}

function vpeBuildDiffBlocks(baseText, newText) {
  const a = vpeSplitDiffUnits(baseText);
  const b = vpeSplitDiffUnits(newText);
  const m = a.length;
  const n = b.length;
  const dp = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] =
        a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      ops.push({ type: "eq", text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      ops.push({ type: "del", text: a[i++] });
    } else {
      ops.push({ type: "add", text: b[j++] });
    }
  }
  while (i < m) ops.push({ type: "del", text: a[i++] });
  while (j < n) ops.push({ type: "add", text: b[j++] });

  const blocks = [];
  let k = 0;
  while (k < ops.length) {
    if (ops[k].type === "eq") {
      const eqParts = [];
      while (k < ops.length && ops[k].type === "eq") {
        eqParts.push(ops[k].text);
        k++;
      }
      blocks.push({
        idx: blocks.length,
        type: "eq",
        text: eqParts.join("\n"),
        delText: "",
        addText: "",
      });
    } else {
      const delParts = [];
      const addParts = [];
      while (k < ops.length && ops[k].type !== "eq") {
        if (ops[k].type === "del" && ops[k].text) delParts.push(ops[k].text);
        else if (ops[k].type === "add" && ops[k].text) addParts.push(ops[k].text);
        k++;
      }
      blocks.push({
        idx: blocks.length,
        type: "mod",
        text: addParts.join("\n") || delParts.join("\n"),
        delText: delParts.join("\n"),
        addText: addParts.join("\n"),
      });
    }
  }
  return blocks;
}

function vpeExtractMatchTokens(str) {
  const s = String(str || "").toLowerCase().trim();
  if (!s) return [];
  const tokens = new Set();
  const words = s.match(/[a-z0-9_@.-]{2,}/g) || [];
  for (const w of words) tokens.add(w);
  const cjkRuns = s.match(/[\u4e00-\u9fff]+/g) || [];
  for (const run of cjkRuns) {
    if (run.length === 1) {
      tokens.add(run);
    } else {
      for (let i = 0; i < run.length - 1; i++) {
        tokens.add(run.slice(i, i + 2));
      }
    }
  }
  return Array.from(tokens);
}

function vpeMatchScoreText(a, b) {
  const s1 = String(a || "").trim().toLowerCase();
  const s2 = String(b || "").trim().toLowerCase();
  if (!s1 || !s2) return 0;
  let score = 0;
  if (s1.length >= 4 && s2.includes(s1)) score += 10 + Math.min(8, s1.length * 0.25);
  else if (s2.length >= 4 && s1.includes(s2)) score += 10 + Math.min(8, s2.length * 0.25);
  const t1 = vpeExtractMatchTokens(s1);
  if (!t1.length) return score;
  const t2Set = new Set(vpeExtractMatchTokens(s2));
  let hits = 0;
  for (const tk of t1) {
    if (t2Set.has(tk)) hits++;
  }
  if (hits >= 2 || (t1.length <= 2 && hits >= 1)) {
    score += hits * 1.4 + (hits / t1.length) * 4;
  }
  return score;
}

function vpeCollectVersionApprovals(doc, verIdx) {
  const vs = doc && Array.isArray(doc.versions) ? doc.versions : [];
  const end = Math.max(0, Math.min(vs.length - 1, Number(verIdx) || 0));
  const items = [];
  const notes = [];
  const changes = [];
  const summaries = [];
  for (let i = 1; i <= end; i++) {
    const v = vs[i];
    if (!v) continue;
    const vTag = "v" + (i + 1);
    if (v.summary) summaries.push({ ver: vTag, src: v.src || "", text: String(v.summary) });
    for (const it of v.appliedItems || []) {
      if (!it) continue;
      items.push(Object.assign({ versionTag: vTag, verIdx: i }, it));
    }
    for (const nt of v.appliedNotes || []) {
      if (!nt) continue;
      notes.push(Object.assign({ versionTag: vTag, verIdx: i }, nt));
    }
    for (const ch of v.diffChanges || []) {
      if (!ch) continue;
      changes.push(Object.assign({ versionTag: vTag, verIdx: i }, ch));
    }
  }
  return { items, notes, changes, summaries };
}

function vpeMatchDiffBlockReasons(block, ctx) {
  const c = ctx || { items: [], notes: [], changes: [], summaries: [] };
  if (!block || block.type !== "mod") {
    return { matchedItems: [], matchedNotes: [], extraChanges: [], summaries: c.summaries || [], fallback: false };
  }
  const delT = String(block.delText || "");
  const addT = String(block.addText || "");
  const bothT = (delT + "\n" + addT).trim();

  const changeByItemId = new Map();
  const extraChanges = [];
  for (const ch of c.changes || []) {
    const sAfter = ch.after ? vpeMatchScoreText(ch.after, addT) : 0;
    const sBefore = ch.before ? vpeMatchScoreText(ch.before, delT) : 0;
    const total = sAfter + sBefore;
    if (total < 3) continue;
    if (ch.itemId && ch.itemId !== "note") {
      const prev = changeByItemId.get(ch.itemId);
      if (!prev || total > prev.score) {
        changeByItemId.set(ch.itemId, { score: total, reason: ch.reason || "" });
      }
    } else if (ch.reason) {
      extraChanges.push({ score: total, ch });
    }
  }
  extraChanges.sort((a, b) => b.score - a.score);

  const scoredItems = [];
  for (const it of c.items || []) {
    let score = 0;
    const chHit = it.id ? changeByItemId.get(it.id) : null;
    if (chHit) score += chHit.score + 6;
    if (it.targetQuote && delT) score += vpeMatchScoreText(it.targetQuote, delT) * 1.3;
    if (it.proposedChange && bothT) score += vpeMatchScoreText(it.proposedChange, bothT);
    if (it.extraNote && bothT) score += vpeMatchScoreText(it.extraNote, bothT) * 1.15;
    if (it.title && bothT) score += vpeMatchScoreText(it.title, bothT) * 0.7;
    if (it.reason && bothT) score += vpeMatchScoreText(it.reason, bothT) * 0.5;
    if (score >= 2.2) {
      scoredItems.push({
        score,
        item: Object.assign({}, it, {
          changeReason: chHit && chHit.reason ? chHit.reason : "",
        }),
      });
    }
  }
  scoredItems.sort((a, b) => b.score - a.score);

  const scoredNotes = [];
  for (const nt of c.notes || []) {
    let score = 0;
    if (nt.snippet && delT) score += vpeMatchScoreText(nt.snippet, delT) * 1.2;
    if (nt.body && bothT) score += vpeMatchScoreText(nt.body, bothT);
    if (score >= 2.0) scoredNotes.push({ score, note: nt });
  }
  scoredNotes.sort((a, b) => b.score - a.score);

  const matchedItems = scoredItems.map((x) => x.item);
  const matchedNotes = scoredNotes.map((x) => x.note);
  const hasExplicit = matchedItems.length > 0 || matchedNotes.length > 0 || extraChanges.length > 0;
  return {
    matchedItems: hasExplicit ? matchedItems : (c.items || []).slice(),
    matchedNotes: hasExplicit ? matchedNotes : (c.notes || []).slice(),
    extraChanges: extraChanges.map((x) => x.ch),
    summaries: c.summaries || [],
    fallback: !hasExplicit && ((c.items && c.items.length > 0) || (c.notes && c.notes.length > 0)),
  };
}

/* ── 自动保存 & 回写节点 ── */
function vpeFlushSave(opts) {
  const o = opts || {};
  const node = o.node || vpeNode();
  const doc = node ? vpeEnsureReviewDoc(node) : null;
  const cur = doc && doc.versions && doc.versions.length ? doc.versions[doc.versions.length - 1] : null;
  if (!node || !cur) return;
  try {
    clearTimeout(_vpe.saveTimer);
  } catch (_) {}
  _vpe.saveTimer = 0;
  const vh = vpeHostOf(node);
  node.prompt = String(cur.text || "");
  if (vpeSupportsNegativePrompt(node) && cur.negativePrompt != null) {
    vpeSetNegativePrompt(node, cur.negativePrompt);
  }
  _vpe.saveState = "ok";
  _vpe.saveErr = "";
  if (vh && vh.adapter && typeof vh.adapter.onSave === "function") {
    try { vh.adapter.onSave(node); } catch (e) { _vpe.saveState = "err"; _vpe.saveErr = String((e && e.message) || e); }
    vpeRenderFoot();
    return;
  }
  if (typeof pushHistory === "function" && o.history) {
    pushHistory(o.history);
  }
  if (typeof clearDownstream === "function" && o.clearDown) {
    clearDownstream(node.id);
  }
  if (typeof scheduleSave === "function") scheduleSave();
  if (typeof renderCanvas === "function") renderCanvas();
  if (typeof refreshNodeEl === "function") {
    try {
      refreshNodeEl(node.id);
    } catch (_) {}
  }
  vpeRenderFoot();
}

function vpeScheduleSave() {
  _vpe.saveState = "pending";
  vpeRenderFoot();
  try {
    clearTimeout(_vpe.saveTimer);
  } catch (_) {}
  if (typeof setTimeout !== "function") return;
  const saveNode = vpeNode();
  _vpe.saveTimer = setTimeout(() => {
    vpeFlushSave({ clearDown: true, node: saveNode });
  }, 600);
}

/* ── LLM 调用（统一两段式 · 支持 abKey 中止与后台隔离）── */
async function vpeCallAgent(promptText, node, abKey, specOverride) {
  const resolved = specOverride || vpeResolveAgentSpec();
  if (!resolved) {
    throw new Error(vpeT("未找到可用默认文本模型（请在设置中配置 DeepSeek 或文本模型 API Key）"));
  }
  if (typeof apiCallTextStream !== "function") {
    throw new Error(vpeT("模型调用入口 apiCallTextStream 未就绪"));
  }
  const spec = {
    provider: resolved.prov,
    kind: "text",
    model: resolved.model,
    temperature: 0.4,
    effort: typeof normalizeTextEffort === "function" ? normalizeTextEffort(node && node.effort) : undefined,
    size: "",
    prompt: promptText,
    texts: [],
    images: [],
    refImage: "",
    abKey: abKey || (node && node._abKey) || "",
  };
  const r = await apiCallTextStream(spec, null, null);
  const text = String((r && r.text) || "").trim();
  if (!text) throw new Error(vpeT("模型未返回有效文本"));
  return text;
}

async function vpeRunStage1(targetNode, opts) {
  const o = opts || {};
  const skillsOnly = o.skillsOnly === true;
  const node = targetNode || vpeNode();
  if (!node || vpeIsBusy(node)) return;
  const doc = vpeEnsureReviewDoc(node);
  const isViewingTarget = _vpe.nodeId === node.id;
  const ver = isViewingTarget
    ? vpeVisibleVersion()
    : doc && doc.versions.length
      ? doc.versions[doc.versions.length - 1]
      : null;
  if (!ver) return;
  const promptText = String(ver.text || "").trim();
  if (!promptText) {
    vpeToast(vpeT("请先输入视频提示词正文，再运行分析"), "warn");
    return;
  }
  await vpeLoadSkills(false, node);
  const selectedSkills = vpeSelectedSkillsForRun(
    _vpe.skills,
    _vpe.selectedSkillIds,
    _vpe.selectedModelSkillId,
  );
  if (skillsOnly ? !selectedSkills.length : !selectedSkills.length && !(ver.notes || []).length) {
    vpeToast(
      vpeT(skillsOnly ? "请至少勾选一项 Skill 再开始分析" : "请至少勾选一项 Skill 或添加一条批注再开始分析"),
      "warn",
    );
    return;
  }
  if (isViewingTarget) {
    _vpe.enhanceCollapsed = false;
    _vpe.tab = "enhance";
  }
  const specSnap = vpeResolveAgentSpec();
  const skillsSnap = _vpe.skills.slice();
  const notesSnap = skillsOnly ? [] : (ver.notes || []).map((x) => Object.assign({}, x));
  const focusSnap = _vpe.focusText;
  const negSnap =
    ver.negativePrompt != null ? String(ver.negativePrompt) : vpeGetNegativePrompt(node);

  const runRow = vpeStartRun(node, "stage1");
  if (!runRow) return;
  if (_vpe.open && _vpe.nodeId === node.id) vpeRender();
  try {
    const prompt = vpeBuildStage1Prompt({
      node,
      skills: skillsSnap,
      explicitSkills: selectedSkills,
      notes: notesSnap,
      focusText: focusSnap,
      prompt: promptText,
      negativePrompt: negSnap,
    });
    const raw = await vpeCallAgent(prompt, node, runRow.abKey, specSnap);
    if (runRow.aborted) return;
    const parsed = vpeParseStage1Response(raw);
    parsed.createdAt = Date.now();
    parsed.basePrompt = promptText;
    if (!parsed.items.length) {
      vpeSetPendingStage1(node, null);
      vpeToast(
        "「" + (node.title || node.kind) + "」" + vpeT("分析完成，当前未发现需修改条目"),
        "warn",
      );
    } else {
      vpeSetPendingStage1(node, parsed);
      vpeToast(
        "「" +
          (node.title || node.kind) +
          "」" +
          vpeT("Skill 分析完成（") +
          parsed.items.length +
          vpeT(" 项建议）：请点击绿色呼吸灯「开始修订」检阅"),
        "ok",
      );
    }
  } catch (e) {
    if (runRow.aborted) return;
    vpeToast(vpeT("第一段分析失败：") + ((e && e.message) || e), "err");
  } finally {
    vpeFinishRun(node.id, runRow);
  }
}

function vpeCommitRevisedPrompt(node, doc, cur, out, meta) {
  const m = meta || {};
  const notesSnap = Array.isArray(m.notesSnap) ? m.notesSnap : [];
  const accepted = Array.isArray(m.accepted) ? m.accepted : [];
  if (typeof pushHistory === "function") pushHistory(m.historyLabel || vpeT("视频提示词 AI 增强"));
  for (const nt of cur.notes || []) {
    doc.notesLog.push({
      round: doc.notesLog.length + 1,
      kind: nt.kind,
      snippet: nt.snippet || "",
      body: nt.body,
    });
  }
  const nextIdx = doc.versions.length;
  const nextNeg =
    out.negativePrompt != null && out.negativePrompt !== ""
      ? out.negativePrompt
      : String(cur.negativePrompt || "");
  /* 只有 Agent 运行并修改后才新增一个版本 */
  doc.versions.push({
    text: out.revisedPrompt,
    negativePrompt: nextNeg,
    notes: [],
    ts: Date.now(),
    src: (m.srcPrefix || vpeT("Agent 增强 #")) + nextIdx,
    summary: String(out.summary || ""),
    usedSkills: Array.isArray(m.usedSkills) ? m.usedSkills : [],
    diffChanges: Array.isArray(out.changes) ? out.changes : [],
    appliedNotes: notesSnap.map((nt) => ({
      id: nt.id || "",
      kind: nt.kind || "global",
      snippet: nt.snippet || "",
      body: nt.body || "",
    })),
    appliedItems: accepted.map((it) => ({
      id: it.id,
      priority: it.priority || "P1",
      severity: it.severity || "",
      category: it.category || "",
      skillId: it.skillId || "",
      skillTitle: it.skillTitle || it.skillId || "",
      title: it.title || "",
      targetQuote: it.targetQuote || "",
      reason: it.reason || "",
      proposedChange: it.proposedChange || "",
      extraNote: it.extraNote || "",
    })),
  });
  if (m.clearPendingStage1) doc.pendingStage1 = null;
  node.prompt = out.revisedPrompt;
  if (vpeSupportsNegativePrompt(node)) vpeSetNegativePrompt(node, nextNeg);
  if (_vpe.nodeId === node.id) {
    _vpe.verIdx = doc.versions.length - 1;
    vpeResetUndoForVersion(out.revisedPrompt);
  }
  vpeFlushSave({ clearDown: true, node });
  vpeToast(
    "「" +
      (node.title || node.kind) +
      "」" +
      (out.summary ? out.summary : vpeT("已生成新版提示词")) +
      vpeT("（v1 原文已保留）"),
    "ok",
  );
}

async function vpeRunStage2(targetNode) {
  const node = targetNode || vpeNode();
  if (!node || vpeIsBusy(node)) return;
  const doc = vpeEnsureReviewDoc(node);
  const cur = doc && doc.versions.length ? doc.versions[doc.versions.length - 1] : null;
  const s1 = vpePendingStage1Of(node);
  if (!doc || !cur || !s1) return;
  const accepted = (s1.items || []).filter((it) => it && it.selected);
  if (!accepted.length && !(cur.notes || []).length) {
    vpeToast(vpeT("请至少保留一项高亮建议或添加一条批注"), "warn");
    return;
  }
  const specSnap = vpeResolveAgentSpec();
  const skillsSnap = _vpe.skills.slice();
  const originalPrompt = String((doc.versions[0] && doc.versions[0].text) || cur.text || "");
  const curPromptSnap = String(cur.text || "");
  const negSnap =
    cur.negativePrompt != null ? String(cur.negativePrompt) : vpeGetNegativePrompt(node);
  const notesSnap = (cur.notes || []).map((x) => Object.assign({}, x));

  const runRow = vpeStartRun(node, "stage2");
  if (!runRow) return;
  if (_vpe.open && _vpe.nodeId === node.id) vpeRender();
  try {
    const prompt = vpeBuildStage2Prompt({
      node,
      skills: skillsSnap,
      usedSkills: s1.usedSkills || [],
      notes: notesSnap,
      items: accepted,
      originalPrompt,
      currentPrompt: curPromptSnap,
      negativePrompt: negSnap,
    });
    const raw = await vpeCallAgent(prompt, node, runRow.abKey, specSnap);
    if (runRow.aborted) return;
    const out = vpeParseStage2Response(raw);
    if (!out.revisedPrompt) throw new Error(vpeT("模型未返回改写后的提示词正文"));
    vpeCommitRevisedPrompt(node, doc, cur, out, {
      historyLabel: vpeT("视频提示词 AI 增强"),
      srcPrefix: vpeT("Agent 增强 #"),
      usedSkills: s1.usedSkills || [],
      notesSnap,
      accepted,
      clearPendingStage1: true,
    });
  } catch (e) {
    if (runRow.aborted) return;
    vpeToast(vpeT("第二段改写失败：") + ((e && e.message) || e), "err");
  } finally {
    vpeFinishRun(node.id, runRow);
  }
}

/** 仅按用户批注修订提示词，完全独立于右侧 Skill 自检分析 */
async function vpeRunNotesOnly(targetNode) {
  const node = targetNode || vpeNode();
  if (!node || vpeIsBusy(node)) return;
  const doc = vpeEnsureReviewDoc(node);
  const isViewingTarget = _vpe.nodeId === node.id;
  const cur = isViewingTarget
    ? vpeVisibleVersion()
    : doc && doc.versions.length
      ? doc.versions[doc.versions.length - 1]
      : null;
  if (!doc || !cur) return;
  const curPromptSnap = String(cur.text || "");
  if (!curPromptSnap.trim()) {
    vpeToast(vpeT("请先输入视频提示词正文，再按批注修订"), "warn");
    return;
  }
  const notesSnap = (cur.notes || []).map((x) => Object.assign({}, x));
  if (!notesSnap.length) {
    vpeToast(vpeT("请先添加至少一条批注再按批注修订"), "warn");
    return;
  }
  const specSnap = vpeResolveAgentSpec();
  const originalPrompt = String((doc.versions[0] && doc.versions[0].text) || curPromptSnap);
  const negSnap =
    cur.negativePrompt != null ? String(cur.negativePrompt) : vpeGetNegativePrompt(node);

  const runRow = vpeStartRun(node, "stage2");
  if (!runRow) return;
  if (_vpe.open && _vpe.nodeId === node.id) vpeRender();
  try {
    const prompt = vpeBuildStage2Prompt({
      node,
      notesOnly: true,
      skills: [],
      usedSkills: [],
      globalDocs: [],
      disabledGlobalDocIds: new Set(),
      notes: notesSnap,
      items: [],
      originalPrompt,
      currentPrompt: curPromptSnap,
      negativePrompt: negSnap,
    });
    const raw = await vpeCallAgent(prompt, node, runRow.abKey, specSnap);
    if (runRow.aborted) return;
    const out = vpeParseStage2Response(raw);
    if (!out.revisedPrompt) throw new Error(vpeT("模型未返回改写后的提示词正文"));
    vpeCommitRevisedPrompt(node, doc, cur, out, {
      historyLabel: vpeT("视频提示词按批注修订"),
      srcPrefix: vpeT("批注修订 #"),
      usedSkills: [],
      notesSnap,
      accepted: [],
      clearPendingStage1: false,
    });
  } catch (e) {
    if (runRow.aborted) return;
    vpeToast(vpeT("按批注修订失败：") + ((e && e.message) || e), "err");
  } finally {
    vpeFinishRun(node.id, runRow);
  }
}

async function vpeCancelPendingRevision(targetNode) {
  const node = targetNode || vpeNode();
  if (!node || !vpePendingStage1Of(node)) return false;
  if (vpeIsBusy(node)) {
    vpeToast(vpeT("当前节点正在生成修订，请先停止运行后再取消"), "warn");
    return false;
  }
  const msg = vpeT("确定要取消并删除本次提示词修订建议吗？此操作将清空所有已勾选条目与补充说明。");
  let yes = false;
  if (typeof confirmDialog === "function") {
    yes = await confirmDialog(msg, {
      title: vpeT("取消此次修订"),
      okText: vpeT("确认删除"),
      cancelText: vpeT("保留修订"),
      danger: true,
      defaultCancel: true,
    });
  } else if (typeof window !== "undefined" && typeof window.confirm === "function") {
    yes = window.confirm(msg);
  } else {
    yes = true;
  }
  if (!yes) return false;
  if (typeof pushHistory === "function") pushHistory(vpeT("取消视频提示词修订建议"));
  vpeSetPendingStage1(node, null);
  closeVpeReviewModal();
  if (_vpe.open && _vpe.nodeId === node.id) vpeRender();
  vpeToast(vpeT("已删除本次提示词修订建议"), "ok");
  return true;
}

/* ── 对话框 DOM 构建（strictly persistent：不点背景关窗）── */
function vpeBindAtHover(host) {
  if (!host || host.__vpeAtHoverBound) return;
  host.__vpeAtHoverBound = true;
  host.addEventListener("mouseover", (ev) => {
    const t = ev && ev.target;
    if (!t || typeof t.closest !== "function") return;
    const sp = t.closest(".at-ref-node, .vpe-ref-pill");
    if (!sp) return;
    const node = vpeNode();
    const tok = (sp.dataset && sp.dataset.ref) || sp.textContent || "";
    const info = vpeResolveAtPreview(node, tok);
    if (info) vpeShowAtHoverCard(info, ev.clientX, ev.clientY);
  });
  host.addEventListener("mouseout", (ev) => {
    const t = ev && ev.target;
    if (!t || typeof t.closest !== "function") return;
    if (t.closest(".at-ref-node, .vpe-ref-pill")) {
      vpeHideAtHoverCard();
    }
  });
}

function vpeEnsureDialogDom() {
  if (typeof document === "undefined") return null;
  let host = document.getElementById("videoPromptEditDlg");
  if (host) return host;
  host = document.createElement("div");
  host.id = "videoPromptEditDlg";
  host.className = "vpe-dlg";
  host.hidden = true;
  const box = document.createElement("div");
  box.className = "vpe-box";
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-modal", "true");
  box.setAttribute("aria-label", vpeT("视频提示词编辑器"));
  host.appendChild(box);
  vpeBindAtHover(host);
  document.body.appendChild(host);
  return host;
}

function vpeOverlayVisible() {
  if (typeof document === "undefined") return false;
  const ov = document.getElementById("overlay");
  if (!ov) return false;
  if (ov.style && ov.style.display && ov.style.display !== "none") return true;
  if (typeof getComputedStyle === "function") {
    try {
      return getComputedStyle(ov).display !== "none";
    } catch (_) {}
  }
  return false;
}

function vpeBindKeysAndResize() {
  if (typeof window === "undefined" || window.__vpeKeyBound) return;
  window.__vpeKeyBound = true;
  window.addEventListener(
    "keydown",
    (ev) => {
      if (!_vpe.open && !_vpe.reviewOpen) return;
      if (ev.key === "Escape") {
        if (vpeOverlayVisible()) return;
        if (typeof S === "object" && S && S.refMenu && typeof closeRefMenu === "function") {
          closeRefMenu();
          ev.preventDefault();
          ev.stopPropagation();
          return;
        }
        ev.preventDefault();
        ev.stopPropagation();
        if (_vpe.reviewOpen) closeVpeReviewModal();
        else closeVideoPromptEditor();
      } else if ((ev.ctrlKey || ev.metaKey) && String(ev.key || "").toLowerCase() === "s") {
        ev.preventDefault();
        vpeFlushSave({ clearDown: true });
        vpeToast(vpeT("已保存视频提示词"), "ok");
      }
    },
    true,
  );
  window.addEventListener("resize", () => {
    if (_vpe.open) vpeScheduleAnnoPaint();
  });
}

function vpeRenderFoot() {
  if (typeof document === "undefined") return;
  const el = document.getElementById("vpeFootStatus");
  if (!el) return;
  const run = vpeRunOf(vpeNode());
  if (run) {
    el.textContent =
      (run.phase === "stage2"
        ? vpeT("后台修订中（可关闭窗口，左下角运行队列查看进度）…")
        : vpeT("后台 Skill 分析中（可关闭窗口，左下角运行队列查看进度）…"));
    return;
  }
  if (_vpe.saveState === "pending") el.textContent = vpeT("正在自动保存…");
  else if (_vpe.saveState === "err") el.textContent = vpeT("保存失败：") + _vpe.saveErr;
  else if (_vpe.saveState === "ok") el.textContent = vpeT("已同步保存到节点");
  else el.textContent = vpeT("就绪 · Ctrl+Z 撤销 · 支持 @ 引用与批注虚线锚定 · 原文 v1 保留");
}

function vpeEl(tag, cls, text) {
  const d = document.createElement(tag);
  if (cls) d.className = cls;
  if (text != null) d.textContent = text;
  return d;
}

function vpeSyncTextareaSelection(ta) {
  if (!ta) return;
  const s = Number(ta.selectionStart) || 0;
  const e = Number(ta.selectionEnd) || 0;
  if (e > s) {
    _vpe.selStart = s;
    _vpe.selEnd = e;
    _vpe.selSnippet = String(ta.value || "").slice(s, e);
  } else {
    _vpe.selStart = 0;
    _vpe.selEnd = 0;
    _vpe.selSnippet = "";
  }
  const btn = document.getElementById("vpeLocalNoteBtn");
  if (btn) btn.disabled = !_vpe.editing || vpeIsBusy(vpeNode()) || !_vpe.selSnippet.trim();
}

function vpeCaptureScrolls(box) {
  const q = (sel) => {
    const el = box && typeof box.querySelector === "function" ? box.querySelector(sel) : null;
    return el ? Number(el.scrollTop) || 0 : null;
  };
  return {
    rightScroll: q(".vpe-right-scroll"),
    notesScroll: q(".vpe-notes-scroll"),
    promptTa: q("#vpePromptTextarea"),
    diffBox: q(".vpe-diff-box"),
  };
}

function vpeRestoreScrolls(box, saved, node) {
  if (!box || !saved || typeof box.querySelector !== "function") return;
  const applyNow = () => {
    const set = (sel, val) => {
      if (val == null) return;
      const el = box.querySelector(sel);
      if (el) el.scrollTop = val;
    };
    set(".vpe-right-scroll", saved.rightScroll);
    set(".vpe-notes-scroll", saved.notesScroll);
    set("#vpePromptTextarea", saved.promptTa);
    set(".vpe-diff-box", saved.diffBox);
    const ta = box.querySelector("#vpePromptTextarea");
    if (ta) {
      const wrap = ta.closest && ta.closest(".n-prompt-wrap");
      const hl = wrap && wrap.querySelector(".n-prompt-hl");
      if (hl) {
        hl.scrollTop = ta.scrollTop;
        hl.scrollLeft = ta.scrollLeft;
      }
      if (typeof syncPromptRefBackdrop === "function" && node) {
        try {
          syncPromptRefBackdrop(ta, node);
        } catch (_) {}
      }
    }
  };
  applyNow();
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(() => {
      applyNow();
      vpePaintAnnoOverlay();
    });
  }
}

function vpeRender() {
  if (typeof document === "undefined" || !_vpe.open) return;
  const host = vpeEnsureDialogDom();
  if (!host) return;
  const box = host.querySelector(".vpe-box");
  if (!box) return;
  const node = vpeNode();
  if (!node) {
    closeVideoPromptEditor();
    return;
  }

  /* 保留各滚动容器位置（例如 Skill 库切换启用时绝不跳回顶部） */
  const savedScrolls = vpeCaptureScrolls(box);

  const doc = vpeEnsureReviewDoc(node);
  const vs = doc.versions;
  const visible = vpeVisibleVersion();
  const isLatest = _vpe.verIdx === vs.length - 1;
  const nodeRun = vpeRunOf(node);
  const nodeBusy = !!nodeRun;
  const pendingS1 = vpePendingStage1Of(node);

  vpeHideAtHoverCard();
  box.innerHTML = "";

  /* ── Top Header ── */
  const head = vpeEl("div", "vpe-head");
  const hLeft = vpeEl("div", "vpe-head-left");
  hLeft.appendChild(vpeEl("span", "vpe-title", vpeT("视频提示词编辑器")));
  hLeft.appendChild(vpeEl("span", "vpe-node-pill", node.title || node.kind));
  hLeft.appendChild(vpeEl("span", "vpe-meta-pill", vpeNodeSummaryMeta(node)));

  if (node.kind === "video_gen" || node.kind === "infinitetalk_gen") {
    const upSrc = vpeUpstreamPromptSource(node);
    if (upSrc && typeof upSrc.text === "string" && !upSrc.ro) {
      const syncUpBtn = vpeEl(
        "button",
        "vpe-btn sm",
        vpeT("同步写回上游「") + (upSrc.title || upSrc.id) + "」",
      );
      syncUpBtn.onclick = () => {
        if (typeof pushHistory === "function") pushHistory(vpeT("同步视频提示词回上游文本节点"));
        upSrc.text = String((vpeCurrentVersion() && vpeCurrentVersion().text) || "");
        if (typeof scheduleSave === "function") scheduleSave();
        if (typeof renderCanvas === "function") renderCanvas();
        if (typeof refreshNodeEl === "function") {
          try {
            refreshNodeEl(upSrc.id);
          } catch (_) {}
        }
        vpeToast(vpeT("已同步写回上游文本节点"), "ok");
      };
      hLeft.appendChild(syncUpBtn);
    }
  }

  const hRight = vpeEl("div", "vpe-head-right");
  const modelSel = vpeEl("select", "vpe-model-select");
  modelSel.title = vpeT("默认使用 MTNode 默认模型（DeepSeek），可切换其他已配密钥模型");
  const resolved = vpeResolveAgentSpec();
  const defOpt = vpeEl(
    "option",
    "",
    vpeT("默认模型") + (resolved ? " (" + resolved.model + ")" : " (" + vpeT("未配置") + ")"),
  );
  defOpt.value = "";
  modelSel.appendChild(defOpt);
  const choices = vpeAgentModelChoices();
  for (const ch of choices) {
    const op = vpeEl("option", "", ch.label);
    op.value = ch.key;
    if (_vpe.overrideRoute === ch.route && _vpe.overrideModel === ch.model) {
      op.selected = true;
    }
    modelSel.appendChild(op);
  }
  modelSel.onchange = () => {
    const val = modelSel.value;
    if (!val) {
      _vpe.overrideRoute = "";
      _vpe.overrideModel = "";
    } else {
      const hit = choices.find((x) => x.key === val);
      if (hit) {
        _vpe.overrideRoute = hit.route;
        _vpe.overrideModel = hit.model;
      }
    }
    vpeRender();
  };
  hRight.appendChild(modelSel);

  const closeBtn = vpeEl("button", "vpe-btn", "✕");
  closeBtn.title = vpeT("关闭（Esc）");
  closeBtn.onclick = () => closeVideoPromptEditor();
  hRight.appendChild(closeBtn);
  head.append(hLeft, hRight);
  box.appendChild(head);

  /* ── Main 3-Pane Body + Dashed Overlay ── */
  const body = vpeEl("div", "vpe-body");
  body.id = "vpeBodyPane";
  const left = vpeEl("div", "vpe-left");
  const notesCol = vpeEl("div", "vpe-notes-col");
  const right = vpeEl("div", "vpe-right" + (_vpe.enhanceCollapsed ? " is-collapsed" : ""));

  /* 1) Version tabs + 删除版本（弹窗确认）*/
  const verBar = vpeEl("div", "vpe-ver-bar");
  vs.forEach((v, i) => {
    const wrap = vpeEl("div", "vpe-ver-wrap" + (i === _vpe.verIdx ? " active" : ""));
    const chip = vpeEl(
      "button",
      "vpe-ver-chip",
      "v" + (i + 1) + " · " + (v.src || (i === 0 ? vpeT("原文") : "")),
    );
    chip.onclick = () => {
      _vpe.verIdx = i;
      _vpe.showDiff = false;
      _vpe.diffHoverIdx = -1;
      _vpe.diffPinIdx = -1;
      vpeResetUndoForVersion(v.text || "");
      vpeRender();
    };
    wrap.appendChild(chip);
    if (vs.length > 1) {
      const delVer = vpeEl("button", "vpe-ver-del", "×");
      delVer.title = vpeT("删除此版本");
      delVer.onclick = (ev) => {
        ev.stopPropagation();
        vpeDeleteVersion(i);
      };
      wrap.appendChild(delVer);
    }
    verBar.appendChild(wrap);
  });
  if (!isLatest) {
    /* 恢复到当前版本：就地写回最后一版并进撤销栈，不再额外新建版本 */
    const rbBtn = vpeEl("button", "vpe-btn sm primary", vpeT("恢复此版内容到当前编辑"));
    rbBtn.onclick = () => {
      const cur = vpeCurrentVersion();
      if (!cur) return;
      vpePushUndoSnapshot(cur.text || "", 0, 0, true);
      cur.text = String(visible.text || "");
      if (vpeSupportsNegativePrompt(node)) cur.negativePrompt = String(visible.negativePrompt || "");
      _vpe.verIdx = doc.versions.length - 1;
      _vpe.lastRecordedText = cur.text;
      vpeFlushSave({ clearDown: true });
      vpeRender();
      vpeToast(vpeT("已将选定版本内容覆盖回当前编辑版本"), "ok");
    };
    verBar.appendChild(rbBtn);
  }
  if (vs.length > 1 && _vpe.verIdx > 0) {
    const diffBtn = vpeEl(
      "button",
      "vpe-btn sm" + (_vpe.showDiff ? " primary" : ""),
      _vpe.showDiff ? vpeT("退出对比") : vpeT("对比 v1 原文"),
    );
    diffBtn.onclick = () => {
      _vpe.showDiff = !_vpe.showDiff;
      _vpe.diffHoverIdx = -1;
      _vpe.diffPinIdx = -1;
      vpeRender();
    };
    verBar.appendChild(diffBtn);
  }
  left.appendChild(verBar);

  /* 2) Toolbar（撤销 / 重做 / 全文批注 / 局部批注 / 按批注分析 / 复制）*/
  const tb = vpeEl("div", "vpe-toolbar");
  const btnUndo = vpeEl("button", "vpe-btn sm", "↶ " + vpeT("撤销"));
  btnUndo.id = "vpeUndoBtn";
  btnUndo.title = "Ctrl+Z";
  btnUndo.disabled = !isLatest || nodeBusy || !_vpe.undoStack.length;
  btnUndo.onclick = () => vpeUndo();

  const btnRedo = vpeEl("button", "vpe-btn sm", "↷ " + vpeT("重做"));
  btnRedo.id = "vpeRedoBtn";
  btnRedo.title = "Ctrl+Y / Ctrl+Shift+Z";
  btnRedo.disabled = !isLatest || nodeBusy || !_vpe.redoStack.length;
  btnRedo.onclick = () => vpeRedo();

  const btnGlobalNote = vpeEl("button", "vpe-btn sm", "💬 " + vpeT("全文批注"));
  btnGlobalNote.disabled = !isLatest || nodeBusy;
  btnGlobalNote.onclick = () => {
    const cur = vpeCurrentVersion();
    if (!cur) return;
    const id = "nt_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 5);
    cur.notes.push({
      id,
      kind: "global",
      snippet: "",
      start: 0,
      end: 0,
      body: "",
      ts: Date.now(),
    });
    _vpe.activeNoteId = id;
    vpeScheduleSave();
    vpeRender();
  };

  const btnLocalNote = vpeEl("button", "vpe-btn sm", "✎ " + vpeT("局部批注"));
  btnLocalNote.id = "vpeLocalNoteBtn";
  btnLocalNote.disabled = !isLatest || nodeBusy || !_vpe.selSnippet.trim();
  btnLocalNote.onmousedown = (ev) => {
    ev.preventDefault();
    const curTa = document.getElementById("vpePromptTextarea");
    if (curTa) vpeSyncTextareaSelection(curTa);
  };
  btnLocalNote.onclick = () => {
    const cur = vpeCurrentVersion();
    if (!cur || !_vpe.selSnippet.trim()) return;
    const curTa = document.getElementById("vpePromptTextarea");
    const full = curTa ? String(curTa.value || "") : String(cur.text || "");
    let st = Math.max(0, Math.min(full.length, Number(_vpe.selStart) || 0));
    let en = Math.max(st, Math.min(full.length, Number(_vpe.selEnd) || st));
    while (st < en && /\s/.test(full[st])) st++;
    while (en > st && /\s/.test(full[en - 1])) en--;
    const snip = en > st ? full.slice(st, en) : _vpe.selSnippet.trim();
    const id = "nt_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 5);
    cur.notes.push({
      id,
      kind: "local",
      snippet: snip.slice(0, 180),
      start: st,
      end: en,
      body: "",
      ts: Date.now(),
    });
    _vpe.activeNoteId = id;
    _vpe.selSnippet = "";
    vpeScheduleSave();
    vpeRender();
  };

  const notesCount = ((visible && visible.notes) || []).length;
  const btnRevNotes = vpeEl(
    "button",
    "vpe-btn sm primary",
    "✨ " + vpeT("按批注修订") + (notesCount ? " (" + notesCount + ")" : ""),
  );
  btnRevNotes.title = vpeT("仅按本版本上的用户批注直接修订提示词，不触发右侧提示词 Skill 检查");
  btnRevNotes.disabled = !isLatest || nodeBusy || !notesCount;
  btnRevNotes.onclick = () => vpeRunNotesOnly(node);

  const btnCopy = vpeEl("button", "vpe-btn sm", vpeT("复制正文"));
  btnCopy.onclick = async () => {
    const text = String(visible.text || "");
    if (typeof appClipboardWrite === "function") {
      const r = await appClipboardWrite(text);
      if (r && r.ok) vpeToast(vpeT("已复制提示词正文"), "ok");
      else if (typeof appClipboardFailureText === "function") vpeToast(appClipboardFailureText(r), "err");
      else vpeToast(vpeT("复制失败"), "err");
    }
  };
  const charMeta = vpeEl(
    "span",
    "vpe-meta-pill",
    String(visible.text || "").length + vpeT(" 字"),
  );
  charMeta.id = "vpeCharCountPill";
  charMeta.style.marginLeft = "auto";
  tb.append(btnUndo, btnRedo, btnGlobalNote, btnLocalNote, btnRevNotes, btnCopy, charMeta);
  left.appendChild(tb);

  /* 3) 单行可折叠 @ 引用栏（默认收纳成单行，不含全局标签） */
  const cands = vpeGetRefCandidates(node).filter((c) => c && c.title);
  if (cands.length) {
    const refBar = vpeEl(
      "div",
      "vpe-ref-bar " + (_vpe.refBarExpanded ? "is-open" : "is-collapsed"),
    );
    refBar.appendChild(
      vpeEl("span", "vpe-ref-bar-lbl", vpeT("@ 引用 (") + cands.length + ")"),
    );
    const refItems = vpeEl("div", "vpe-ref-bar-items");
    for (const c of cands) {
      const pill = vpeEl("button", "vpe-ref-pill", "@" + c.title);
      pill.type = "button";
      pill.dataset.ref = "@" + c.title;
      pill.onclick = () => vpeInsertRefAtCursor(c.title);
      refItems.appendChild(pill);
    }
    const toggleRefBtn = vpeEl(
      "button",
      "vpe-btn sm vpe-ref-toggle",
      _vpe.refBarExpanded ? "▾ " + vpeT("收起") : "▸ " + vpeT("展开"),
    );
    toggleRefBtn.onclick = () => {
      _vpe.refBarExpanded = !_vpe.refBarExpanded;
      vpeRender();
    };
    refBar.append(refItems, toggleRefBtn);
    left.appendChild(refBar);
  }

  /* 4) Textarea（原生 mountPromptTextarea @高亮+补全+悬停预览 + 撤销绑定）or Diff view */
  const edWrap = vpeEl("div", "vpe-editor-wrap");
  const isDiffMode = !!(_vpe.showDiff && _vpe.verIdx > 0);
  let diffBlocks = [];
  let diffCtx = null;
  if (isDiffMode) {
    diffBlocks = vpeBuildDiffBlocks(vs[0].text || "", visible.text || "");
    diffCtx = vpeCollectVersionApprovals(doc, _vpe.verIdx);
    const tipBar = vpeEl(
      "div",
      "vpe-diff-tipbar",
      vpeT("对比 v1 原文 → v") +
        (_vpe.verIdx + 1) +
        vpeT(" · 鼠标悬停任意修改文本块，右侧显示对应审批原因与理由（点击可钉选）"),
    );
    edWrap.appendChild(tipBar);

    const diffBox = vpeEl("div", "vpe-diff-box");
    diffBox.id = "vpeDiffBox";
    const activeIdx = _vpe.diffPinIdx >= 0 ? _vpe.diffPinIdx : _vpe.diffHoverIdx;
    for (const blk of diffBlocks) {
      if (blk.type === "eq") {
        const eqEl = vpeEl("div", "vpe-diff-block is-eq");
        eqEl.dataset.blockIdx = String(blk.idx);
        eqEl.innerHTML = vpeRenderAtHtml(blk.text, node);
        diffBox.appendChild(eqEl);
        continue;
      }
      const modEl = vpeEl(
        "div",
        "vpe-diff-block is-mod" +
          (activeIdx === blk.idx ? " is-active" : "") +
          (_vpe.diffPinIdx === blk.idx ? " is-pinned" : ""),
      );
      modEl.dataset.blockIdx = String(blk.idx);
      modEl.title = vpeT("悬停在右侧查看该段修改原因 · 点击钉选/取消钉选");
      if (blk.delText) {
        const delDiv = vpeEl("div", "vpe-diff-del");
        delDiv.innerHTML =
          '<span class="vpe-diff-sign">-</span>' + vpeRenderAtHtml(blk.delText, node);
        modEl.appendChild(delDiv);
      }
      if (blk.addText) {
        const addDiv = vpeEl("div", "vpe-diff-add");
        addDiv.innerHTML =
          '<span class="vpe-diff-sign">+</span>' + vpeRenderAtHtml(blk.addText, node);
        modEl.appendChild(addDiv);
      }
      modEl.addEventListener("mouseenter", () => {
        _vpe.diffHoverIdx = blk.idx;
        vpeSyncDiffHoverUi(node, diffBlocks, diffCtx);
      });
      modEl.addEventListener("mouseleave", () => {
        if (_vpe.diffHoverIdx === blk.idx) {
          _vpe.diffHoverIdx = -1;
          vpeSyncDiffHoverUi(node, diffBlocks, diffCtx);
        }
      });
      modEl.addEventListener("click", () => {
        _vpe.diffPinIdx = _vpe.diffPinIdx === blk.idx ? -1 : blk.idx;
        vpeSyncDiffHoverUi(node, diffBlocks, diffCtx);
      });
      diffBox.appendChild(modEl);
    }
    edWrap.appendChild(diffBox);
  } else {
    const promptHost = vpeEl("div", "vpe-prompt-wrap");
    const ta = vpeEl("textarea", "vpe-textarea");
    ta.id = "vpePromptTextarea";
    ta.spellcheck = false;
    ta.placeholder = vpeT("输入视频生成提示词… 输入 @ 可引用已连接节点，右侧可批注或展开「提示词增强」");
    ta.value = String(visible.text || "");
    ta.readOnly = !isLatest || nodeBusy;
    const onPromptInput = (val) => {
      if (_vpe.lastRecordedText !== val) {
        const force = Math.abs(val.length - _vpe.lastRecordedText.length) > 1;
        vpePushUndoSnapshot(
          _vpe.lastRecordedText,
          Number(ta.selectionStart) || val.length,
          Number(ta.selectionEnd) || val.length,
          force,
        );
        _vpe.lastRecordedText = val;
      }
      visible.text = val;
      const p = document.getElementById("vpeCharCountPill");
      if (p) p.textContent = String(val.length) + vpeT(" 字");
      vpeScheduleSave();
      vpeScheduleAnnoPaint();
    };
    ta.addEventListener("keydown", (ev) => {
      if ((ev.ctrlKey || ev.metaKey) && !ev.altKey) {
        const k = String(ev.key || "").toLowerCase();
        if (k === "z") {
          ev.preventDefault();
          ev.stopPropagation();
          if (ev.shiftKey) vpeRedo();
          else vpeUndo();
          return;
        }
        if (k === "y") {
          ev.preventDefault();
          ev.stopPropagation();
          vpeRedo();
          return;
        }
      }
    });
    ta.addEventListener("mouseup", () => vpeSyncTextareaSelection(ta));
    ta.addEventListener("keyup", () => vpeSyncTextareaSelection(ta));
    ta.addEventListener("select", () => vpeSyncTextareaSelection(ta));
    ta.addEventListener("scroll", () => vpeScheduleAnnoPaint());
    vpeMountAtTextarea(promptHost, ta, node, onPromptInput);
    /* 把测量镜像放到与 textarea 完全同父层的 .n-prompt-wrap 里（与 .n-prompt-hl 同级） */
    const mirror = vpeEl("div", "vpe-anno-mirror");
    mirror.id = "vpeAnnoMirror";
    mirror.setAttribute("aria-hidden", "true");
    (ta.parentElement || promptHost).appendChild(mirror);
    edWrap.appendChild(promptHost);
  }
  left.appendChild(edWrap);

  if (vpeSupportsNegativePrompt(node)) {
    const negBox = vpeEl("div", "vpe-neg-box");
    negBox.appendChild(vpeEl("div", "vpe-notes-head", vpeT("反向提示词 negativePrompt（可选）")));
    const negIn = vpeEl("input", "vpe-neg-input");
    negIn.value = String(visible.negativePrompt != null ? visible.negativePrompt : vpeGetNegativePrompt(node));
    negIn.readOnly = !isLatest || nodeBusy;
    negIn.placeholder = vpeT("不希望出现在画面中的元素（如 blurry, distorted hands）");
    negIn.oninput = () => {
      visible.negativePrompt = negIn.value;
      vpeScheduleSave();
    };
    negBox.appendChild(negIn);
    left.appendChild(negBox);
  }

  /* ── 中右栏：Diff 模式展示「修改原因与审批理由」，编辑模式展示独立批注列 ── */
  if (isDiffMode) {
    vpeMountDiffReasonColumn(notesCol, node, diffBlocks, diffCtx);
  } else {
  const nHead = vpeEl("div", "vpe-notes-col-head");
  nHead.appendChild(
    vpeEl("span", "", "💬 " + vpeT("批注（") + notesCount + "）"),
  );
  nHead.appendChild(vpeEl("span", "vpe-skill-group-title", vpeT("划选正文点「局部批注」")));
  notesCol.appendChild(nHead);

  const notesScroll = vpeEl("div", "vpe-notes-scroll");
  notesScroll.addEventListener("scroll", () => vpeScheduleAnnoPaint());
  if (!notesCount) {
    notesScroll.appendChild(
      vpeEl(
        "div",
        "vpe-empty-state",
        vpeT("暂无批注。在左侧正文划选片段后点击「✎ 局部批注」，即可画出虚线锚定框并连线到此。"),
      ),
    );
  } else {
    for (let i = 0; i < visible.notes.length; i++) {
      const nt = visible.notes[i];
      if (!nt.id) nt.id = "nt_" + i + "_" + Date.now().toString(36);
      const isAct = _vpe.activeNoteId === nt.id;
      const card = vpeEl("div", "vpe-note-card" + (isAct ? " is-active" : ""));
      card.dataset.noteId = nt.id;
      card.addEventListener("mouseenter", () => {
        if (_vpe.activeNoteId === nt.id) return;
        _vpe.activeNoteId = nt.id;
        for (const c of notesScroll.querySelectorAll(".vpe-note-card")) {
          c.classList.toggle("is-active", c.dataset.noteId === nt.id);
        }
        vpeScheduleAnnoPaint();
      });
      card.addEventListener("mouseleave", () => {
        if (_vpe.activeNoteId !== nt.id) return;
        _vpe.activeNoteId = "";
        card.classList.remove("is-active");
        vpeScheduleAnnoPaint();
      });

      const meta = vpeEl("div", "vpe-note-meta");
      meta.appendChild(
        vpeEl("span", "", "#" + (i + 1) + " · " + (nt.kind === "local" ? vpeT("局部批注") : vpeT("全文批注"))),
      );
      if (isLatest && !nodeBusy) {
        const del = vpeEl("button", "vpe-btn sm", "✕");
        del.onclick = () => {
          visible.notes.splice(i, 1);
          if (_vpe.activeNoteId === nt.id) _vpe.activeNoteId = "";
          vpeScheduleSave();
          vpeRender();
        };
        meta.appendChild(del);
      }
      card.appendChild(meta);
      if (nt.snippet) {
        const snEl = vpeEl("div", "vpe-note-snippet");
        snEl.innerHTML = vpeRenderAtHtml(nt.snippet, node);
        card.appendChild(snEl);
      }
      const noteWrap = vpeEl("div", "vpe-note-wrap");
      const nTa = vpeEl("textarea", "vpe-note-input");
      nTa.spellcheck = false;
      nTa.value = String(nt.body || "");
      nTa.readOnly = !isLatest || nodeBusy;
      nTa.placeholder = vpeT("写下修改要求（支持 @ 引用参考源）…");
      nTa.addEventListener("focus", () => {
        _vpe.activeNoteId = nt.id;
        for (const c of notesScroll.querySelectorAll(".vpe-note-card")) {
          c.classList.toggle("is-active", c.dataset.noteId === nt.id);
        }
        vpeScheduleAnnoPaint();
      });
      vpeMountAtTextarea(noteWrap, nTa, node, (val) => {
        nt.body = val;
        vpeScheduleSave();
      });
      card.appendChild(noteWrap);
      notesScroll.appendChild(card);
    }
  }
  notesCol.appendChild(notesScroll);
  }

  /* ── 右栏：可收纳的两段式提示词增强与 Skill 库 ── */
  if (_vpe.enhanceCollapsed) {
    const railBtn = vpeEl("button", "vpe-right-rail-btn");
    railBtn.title = vpeT("展开提示词增强与 Skill 工作台");
    railBtn.appendChild(vpeEl("span", "", "◂"));
    railBtn.appendChild(vpeEl("span", "vpe-right-rail-txt", vpeT("提示词增强")));
    railBtn.onclick = () => {
      _vpe.enhanceCollapsed = false;
      vpeRender();
    };
    right.appendChild(railBtn);
  } else {
    const tabsBar = vpeEl("div", "vpe-tabs");
    const tabList = vpeEl("div", "vpe-tab-list");
    const tEnh = vpeEl("button", "vpe-tab" + (_vpe.tab === "enhance" ? " active" : ""), "✨ " + vpeT("提示词增强"));
    tEnh.onclick = () => {
      _vpe.tab = "enhance";
      vpeRender();
    };
    const enabledCount = _vpe.skills.filter((s) => s.enabled !== false).length;
    const tLib = vpeEl(
      "button",
      "vpe-tab" + (_vpe.tab === "skills" ? " active" : ""),
      "📚 " + vpeT("Skill 库管理") + " (" + enabledCount + "/" + _vpe.skills.length + ")",
    );
    tLib.onclick = () => {
      _vpe.tab = "skills";
      vpeRender();
    };
    tabList.append(tEnh, tLib);
    const collapseBtn = vpeEl("button", "vpe-btn sm", vpeT("收起") + " ▸");
    collapseBtn.title = vpeT("收纳右侧增强面板，专注编辑与批注");
    collapseBtn.onclick = () => {
      _vpe.enhanceCollapsed = true;
      vpeRender();
    };
    tabsBar.append(tabList, collapseBtn);
    right.appendChild(tabsBar);

    const rScroll = vpeEl("div", "vpe-right-scroll");
    if (_vpe.tab === "enhance") {
      const ctrl = vpeEl("div", "vpe-enhance-controls");
      const ctaRow = vpeEl("div", "vpe-cta-row");
      const ctaPrimary = vpeEl("div", "vpe-cta-row");
      const analyzeBtn = vpeEl("button", "vpe-btn auto", "⚡ " + vpeT("按勾选Skill分析"));
      analyzeBtn.id = "vpeAnalyzeBtn";
      analyzeBtn.title = vpeT("在后台运行第一段分析：左下角队列可见，完成后右侧亮起绿色呼吸灯「开始修订」");
      analyzeBtn.disabled = nodeBusy || !isLatest;
      if (nodeRun) {
        analyzeBtn.textContent =
          "⏳ " + (nodeRun.phase === "stage2" ? vpeT("后台修订中…") : vpeT("后台分析中…"));
      }
      analyzeBtn.onclick = () => vpeRunStage1(node, { skillsOnly: true });
      ctaPrimary.appendChild(analyzeBtn);

      if (nodeRun) {
        const stopBtn = vpeEl("button", "vpe-btn sm warn", "■ " + vpeT("停止"));
        stopBtn.title = vpeT("立即停止当前后台提示词 Agent");
        stopBtn.onclick = () => vpeCancelRun(node.id);
        ctaPrimary.appendChild(stopBtn);
      } else if (pendingS1 && pendingS1.items && pendingS1.items.length) {
        const reviseBtn = vpeEl("button", "vpe-btn vpe-revise-btn");
        reviseBtn.id = "vpeStartReviseBtn";
        reviseBtn.title = vpeT("打开修订检阅大窗：检查 P0/P1/P2 建议、补充要求，并决定取消或执行修订");
        reviseBtn.append(
          vpeEl("span", "vpe-green-pulse"),
          vpeEl("span", "", vpeT("开始修订")),
          vpeEl("span", "vpe-revise-badge", String(pendingS1.items.length)),
        );
        reviseBtn.onclick = () => openVpeReviewModal();
        ctaPrimary.appendChild(reviseBtn);
      }

      const focusIn = vpeEl("input", "vpe-focus-input");
      focusIn.value = _vpe.focusText;
      focusIn.placeholder = vpeT("可选聚焦要求（例如：突出雨夜霓虹反光 / 严格控制在 5 秒单镜动作）");
      focusIn.oninput = () => {
        _vpe.focusText = focusIn.value;
      };

      const gBarOps = vpeEl("div", "vpe-cta-row");
      const bSelAll = vpeEl("button", "vpe-btn sm", vpeT("全选"));
      bSelAll.onclick = () => {
        vpeSelectAllGeneralSkills(_vpe.skills);
        vpeRender();
      };
      const bSelNone = vpeEl("button", "vpe-btn sm", vpeT("全取消"));
      bSelNone.onclick = () => {
        vpeClearGeneralSkills();
        vpeRender();
      };
      gBarOps.append(bSelAll, bSelNone);
      ctaRow.append(ctaPrimary, gBarOps);
      ctaRow.style.justifyContent = "space-between";
      ctrl.append(ctaRow);
      if (nodeRun) {
        ctrl.appendChild(
          vpeEl(
            "div",
            "vpe-bg-run-banner",
            "◉ " +
              vpeT("提示词 Agent 正在后台运行，现在可自由关闭窗口操作画布或会话；左下角运行队列可随时查看或点回。"),
          ),
        );
      }
      ctrl.append(focusIn);
      ctrl.appendChild(
        vpeEl(
          "div",
          "vpe-skill-group-title",
          vpeT("仅做提示词自检提醒（不注入作品设定，不限制模型发挥）"),
        ),
      );

      const groups = vpeGroupGeneralSkills(_vpe.skills);
      for (const g of groups) {
        const grpEl = vpeEl("div", "vpe-skill-group");
        grpEl.appendChild(vpeEl("div", "vpe-skill-group-title", vpeT(g.label)));
        const chips = vpeEl("div", "vpe-skill-chips");
        for (const sk of g.items) {
          const on = _vpe.selectedSkillIds.has(sk.id);
          const chip = vpeEl("button", "vpe-skill-chip" + (on ? " active" : ""), sk.title);
          chip.title = sk.description || sk.title;
          chip.onclick = () => {
            if (_vpe.selectedSkillIds.has(sk.id)) _vpe.selectedSkillIds.delete(sk.id);
            else _vpe.selectedSkillIds.add(sk.id);
            vpeRender();
          };
          chips.appendChild(chip);
        }
        grpEl.appendChild(chips);
        ctrl.appendChild(grpEl);
      }

      const modelSkills = _vpe.skills.filter((s) => s.enabled !== false && vpeIsModelSkill(s));
      if (modelSkills.length) {
        ctrl.appendChild(vpeEl("div", "vpe-skill-divider", vpeT("特定模型专属（单选 · 不参与全选）")));
        const mChips = vpeEl("div", "vpe-skill-chips");
        for (const sk of modelSkills) {
          const on = _vpe.selectedModelSkillId === sk.id;
          const chip = vpeEl("button", "vpe-skill-chip is-model" + (on ? " active" : ""), sk.title);
          chip.title = sk.description || sk.title;
          chip.onclick = () => {
            vpeToggleModelSkill(sk.id);
            vpeRender();
          };
          mChips.appendChild(chip);
        }
        ctrl.appendChild(mChips);
      }

      rScroll.appendChild(ctrl);

      if (pendingS1 && Array.isArray(pendingS1.items) && pendingS1.items.length) {
        const counts = vpeStage1Counts(pendingS1);
        const sumCard = vpeEl("div", "vpe-pending-summary-card");
        const sTop = vpeEl("div", "vpe-pending-summary-top");
        const sTitle = vpeEl("div", "vpe-pending-summary-title");
        sTitle.append(
          vpeEl("span", "vpe-green-pulse"),
          vpeEl(
            "span",
            "",
            vpeT("已有待检阅修订（") +
              counts.selected +
              "/" +
              counts.total +
              vpeT(" 项已选 · P0:") +
              counts.p0 +
              " / P1:" +
              counts.p1 +
              " / P2:" +
              counts.p2 +
              "）",
          ),
        );
        sTop.appendChild(sTitle);
        sumCard.appendChild(sTop);
        if (pendingS1.summary) {
          sumCard.appendChild(vpeEl("div", "vpe-prop-reason", pendingS1.summary));
        }
        if (Array.isArray(pendingS1.usedSkills) && pendingS1.usedSkills.length) {
          const usedWrap = vpeEl("div", "vpe-invoked-skills");
          usedWrap.appendChild(vpeEl("span", "vpe-skill-group-title", vpeT("已参考 Skill：")));
          for (const sid of pendingS1.usedSkills) {
            const hit = _vpe.skills.find((x) => x.id === sid);
            usedWrap.appendChild(vpeEl("span", "vpe-mini-badge", hit ? hit.title : sid));
          }
          sumCard.appendChild(usedWrap);
        }
        const sOps = vpeEl("div", "vpe-cta-row");
        const openRev = vpeEl("button", "vpe-btn sm vpe-revise-btn");
        openRev.disabled = nodeBusy;
        openRev.append(vpeEl("span", "vpe-green-pulse"), vpeEl("span", "", vpeT("打开检阅大窗 · 开始修订")));
        openRev.onclick = () => openVpeReviewModal();
        const dropRev = vpeEl("button", "vpe-btn sm warn", vpeT("取消此次修订"));
        dropRev.disabled = nodeBusy;
        dropRev.onclick = () => vpeCancelPendingRevision(node);
        sOps.append(openRev, dropRev);
        sumCard.appendChild(sOps);
        rScroll.appendChild(sumCard);
      } else {
        rScroll.appendChild(
          vpeEl(
            "div",
            "vpe-empty-state",
            vpeT(
              "上方勾选通用 Skill（支持全选/全取消）与分割线下方特定模型单选后，点击「⚡ 按勾选Skill分析」。分析将在后台运行（左下角队列可看进度，可随时关闭窗口），完成后按钮右侧会亮起绿色呼吸灯「开始修订」。",
            ),
          ),
        );
      }
    } else {
      const libBar = vpeEl("div", "vpe-lib-bar");
      const searchIn = vpeEl("input", "vpe-lib-search");
      searchIn.placeholder = vpeT("搜索 Skill 名称 / 描述 / 模型…");
      searchIn.value = _vpe.skillSearch;
      searchIn.oninput = () => {
        _vpe.skillSearch = searchIn.value;
        vpeRender();
      };
      const addSkillBtn = vpeEl("button", "vpe-btn sm primary", "+ " + vpeT("新建 Skill"));
      addSkillBtn.onclick = () => {
        _vpe.editingSkill = {
          id: "",
          title: "",
          category: "custom",
          targetModels: "",
          priorityHint: "P1",
          description: "",
          content: "",
        };
        vpeRender();
      };
      libBar.append(searchIn, addSkillBtn);
      rScroll.appendChild(libBar);

      if (_vpe.editingSkill) {
        const es = _vpe.editingSkill;
        const form = vpeEl("div", "vpe-skill-form");
        form.appendChild(vpeEl("div", "vpe-title", es.id ? vpeT("编辑自定义 Skill") : vpeT("新建永久自定义 Skill")));
        const grid = vpeEl("div", "vpe-skill-form-grid");
        const inTitle = vpeEl("input", "vpe-focus-input");
        inTitle.placeholder = vpeT("Skill 名称 *");
        inTitle.value = es.title || "";
        inTitle.oninput = () => { es.title = inTitle.value; };
        const inCat = vpeEl("select", "vpe-model-select");
        for (const c of ["custom", "detail", "logic", "camera", "structure", "audio", "consistency", "model", "qc"]) {
          const o = vpeEl("option", "", c);
          o.value = c;
          if ((es.category || "custom") === c) o.selected = true;
          inCat.appendChild(o);
        }
        inCat.onchange = () => { es.category = inCat.value; };
        const inModels = vpeEl("input", "vpe-focus-input");
        inModels.placeholder = vpeT("适用模型（逗号分隔，空=通用）");
        inModels.value = Array.isArray(es.targetModels) ? es.targetModels.join(", ") : String(es.targetModels || "");
        inModels.oninput = () => { es.targetModels = inModels.value; };
        grid.append(inTitle, inCat, inModels);

        const inDesc = vpeEl("input", "vpe-focus-input");
        inDesc.placeholder = vpeT("一句话触发说明");
        inDesc.value = es.description || "";
        inDesc.oninput = () => { es.description = inDesc.value; };

        const inBody = vpeEl("textarea", "vpe-textarea");
        inBody.style.minHeight = "120px";
        inBody.placeholder = vpeT("提示词增强规则正文（Markdown / 条目清单）*");
        inBody.value = es.content || "";
        inBody.oninput = () => { es.content = inBody.value; };

        const fOps = vpeEl("div", "vpe-cta-row");
        const saveSk = vpeEl("button", "vpe-btn sm primary", vpeT("保存并永久落盘"));
        saveSk.onclick = async () => {
          if (!window.api || typeof window.api.videoPromptSkillsSave !== "function") return;
          const r = await window.api.videoPromptSkillsSave(es);
          if (!r || !r.ok) {
            vpeToast((r && r.error) || vpeT("保存失败"), "err");
            return;
          }
          _vpe.editingSkill = null;
          await vpeLoadSkills(true, node);
          if (r.skill && !vpeIsModelSkill(r.skill)) _vpe.selectedSkillIds.add(r.skill.id);
          vpeToast(vpeT("已永久保存自定义 Skill"), "ok");
          vpeRender();
        };
        const cancelSk = vpeEl("button", "vpe-btn sm", vpeT("取消"));
        cancelSk.onclick = () => {
          _vpe.editingSkill = null;
          vpeRender();
        };
        fOps.append(saveSk, cancelSk);
        form.append(grid, inDesc, inBody, fOps);
        rScroll.appendChild(form);
      }

      const q = String(_vpe.skillSearch || "").trim().toLowerCase();
      for (const sk of _vpe.skills) {
        if (
          q &&
          !String(sk.title + " " + sk.description + " " + (sk.targetModels || []).join(" "))
            .toLowerCase()
            .includes(q)
        ) {
          continue;
        }
        const row = vpeEl("div", "vpe-skill-row" + (sk.enabled === false ? " disabled" : ""));
        const rTop = vpeEl("div", "vpe-skill-row-top");
        rTop.appendChild(vpeEl("strong", "", sk.title));
        rTop.appendChild(vpeEl("span", "vpe-cat-pill", sk.category || "custom"));
        rTop.appendChild(
          vpeEl(
            "span",
            "vpe-mini-badge",
            sk.source === "user"
              ? vpeT("我的自定义")
              : sk.source === "mtnode-builtin"
                ? vpeT("MTNode 内置")
                : vpeT("内置精选"),
          ),
        );
        const tglBtn = vpeEl(
          "button",
          "vpe-btn sm" + (sk.enabled !== false ? " primary" : ""),
          sk.enabled !== false ? vpeT("已启用") : vpeT("已停用"),
        );
        tglBtn.style.marginLeft = "auto";
        tglBtn.onclick = async () => {
          const next = sk.enabled === false;
          if (window.api && typeof window.api.videoPromptSkillsToggle === "function") {
            await window.api.videoPromptSkillsToggle({ id: sk.id, enabled: next });
          }
          sk.enabled = next;
          if (!next) {
            _vpe.selectedSkillIds.delete(sk.id);
            if (_vpe.selectedModelSkillId === sk.id) _vpe.selectedModelSkillId = "";
          } else if (!vpeIsModelSkill(sk)) {
            _vpe.selectedSkillIds.add(sk.id);
          }
          vpeRender();
        };
        rTop.appendChild(tglBtn);

        if (sk.source === "user") {
          const edBtn = vpeEl("button", "vpe-btn sm", vpeT("编辑"));
          edBtn.onclick = () => {
            _vpe.editingSkill = Object.assign({}, sk);
            vpeRender();
          };
          const delBtn = vpeEl("button", "vpe-btn sm warn", vpeT("删除"));
          delBtn.onclick = async () => {
            if (window.api && typeof window.api.videoPromptSkillsDelete === "function") {
              await window.api.videoPromptSkillsDelete({ id: sk.id });
              _vpe.selectedSkillIds.delete(sk.id);
              if (_vpe.selectedModelSkillId === sk.id) _vpe.selectedModelSkillId = "";
              await vpeLoadSkills(true, node);
              vpeRender();
            }
          };
          rTop.append(edBtn, delBtn);
        } else {
          const forkBtn = vpeEl("button", "vpe-btn sm", vpeT("复制为自定义"));
          forkBtn.onclick = () => {
            _vpe.editingSkill = {
              id: "",
              title: sk.title + " (自定义)",
              category: sk.category || "custom",
              targetModels: (sk.targetModels || []).join(", "),
              priorityHint: sk.priorityHint || "P1",
              description: sk.description || "",
              content: sk.content || "",
            };
            vpeRender();
          };
          rTop.appendChild(forkBtn);
        }
        row.append(rTop, vpeEl("div", "vpe-skill-row-body", sk.description || sk.content));
        rScroll.appendChild(row);
      }
    }
    right.appendChild(rScroll);
  }

  /* 叠层：批注虚线框 + 虚线贝塞尔连线 */
  const annoMarks = vpeEl("div", "vpe-anno-marks");
  annoMarks.id = "vpeAnnoMarks";
  let annoWires = null;
  if (typeof document.createElementNS === "function") {
    annoWires = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    annoWires.setAttribute("class", "vpe-anno-wires");
    annoWires.id = "vpeAnnoWires";
  }

  body.append(left, notesCol, right, annoMarks);
  if (annoWires) body.appendChild(annoWires);
  box.appendChild(body);

  const foot = vpeEl("div", "vpe-foot");
  const fStat = vpeEl("span", "", "");
  fStat.id = "vpeFootStatus";
  foot.appendChild(fStat);
  foot.appendChild(vpeEl("span", "", "Ctrl+Z/Y " + vpeT("撤销重做 · Ctrl+S 保存 · Esc 关闭")));
  box.appendChild(foot);

  vpeRestoreScrolls(box, savedScrolls, node);
  vpeRenderFoot();
  vpeScheduleAnnoPaint();
}

/* ── 独立「开始修订」检阅大弹窗（strictly persistent：暂存保留，需按钮 / ✕ / Esc 关闭）── */
function vpeStripQuoteWrappers(q) {
  let s = String(q || "").trim();
  let prev = "";
  while (s && s !== prev) {
    prev = s;
    s = s
      .replace(/^["""''“”‘’「」『』`]+/, "")
      .replace(/["""''“”‘’「」『』`]+$/, "")
      .replace(/^(?:…+|\.{3,}|···+|\[…+\]|\[\.{3,}\])\s*/, "")
      .replace(/\s*(?:…+|\.{3,}|···+|\[…+\]|\[\.{3,}\])$/, "")
      .trim();
  }
  return s;
}

function vpeNormalizeWithMap(str) {
  const s = String(str || "");
  let norm = "";
  const map = [];
  const skipRe = /[\s.,!?;:'"“”‘’「」『』()（）【】\[\]<>《》\-—_~·…、，。！？；：@#\/\\|`]/;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (skipRe.test(ch)) continue;
    norm += ch.toLowerCase();
    map.push(i);
  }
  return { norm, map };
}

function vpeFindNormRange(normObj, subStr, minNormLen, normFrom) {
  const { norm, map } = normObj;
  const subNorm = vpeNormalizeWithMap(subStr).norm;
  if (subNorm.length < (minNormLen || 2)) return null;
  const pos = norm.indexOf(subNorm, Math.max(0, Number(normFrom) || 0));
  if (pos < 0) return null;
  const rawStart = map[pos];
  const rawEnd = map[pos + subNorm.length - 1] + 1;
  return {
    start: rawStart,
    end: rawEnd,
    normEnd: pos + subNorm.length,
    normLen: subNorm.length,
  };
}

function vpeMergeQuoteRanges(ranges, srcLen, maxGap) {
  const gapLim = Number(maxGap) >= 0 ? Number(maxGap) : 2;
  const sorted = (ranges || [])
    .filter((r) => r && r.end > r.start)
    .map((r) => ({
      start: Math.max(0, Math.min(srcLen, r.start)),
      end: Math.max(0, Math.min(srcLen, r.end)),
    }))
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const out = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r.start <= last.end + gapLim) {
      last.end = Math.max(last.end, r.end);
    } else {
      out.push({ start: r.start, end: r.end });
    }
  }
  return out;
}

function vpeSplitSentenceSpans(src) {
  const spans = [];
  const lines = String(src || "").split("\n");
  let offset = 0;
  for (let li = 0; li < lines.length; li++) {
    const ln = lines[li];
    const segRe = /[^。！？；.!?;]+[。！？；.!?;]?/g;
    let m = null;
    while ((m = segRe.exec(ln))) {
      const rawSeg = m[0];
      const leadWs = rawSeg.search(/\S/);
      if (leadWs >= 0) {
        const trimEnd = rawSeg.replace(/\s+$/, "").length;
        spans.push({
          start: offset + m.index + leadWs,
          end: offset + m.index + trimEnd,
          text: rawSeg.slice(leadWs, trimEnd),
        });
      }
    }
    offset += ln.length + 1;
  }
  return spans;
}

function vpeSnapQuoteAtBoundary(src, ranges) {
  return (ranges || []).map((r) => {
    let st = r.start;
    let en = r.end;
    if (st > 0 && src[st - 1] === "@") st -= 1;
    return { start: st, end: en };
  });
}

function vpeFindQuoteRanges(srcText, rawQuote) {
  const src = String(srcText || "");
  const qRaw = String(rawQuote || "").trim();
  if (!src || !qRaw) return [];

  /* Tier 1: 原文精确匹配（优先完整匹配，再去外层引号与首尾省略号） */
  const rawIdx = src.indexOf(qRaw);
  if (rawIdx >= 0) {
    return vpeSnapQuoteAtBoundary(src, [{ start: rawIdx, end: rawIdx + qRaw.length }]);
  }
  const cleanQ = vpeStripQuoteWrappers(qRaw);
  if (!cleanQ) return [];
  const exactIdx = src.indexOf(cleanQ);
  if (exactIdx >= 0) {
    return vpeSnapQuoteAtBoundary(src, [{ start: exactIdx, end: exactIdx + cleanQ.length }]);
  }

  const normSrc = vpeNormalizeWithMap(src);
  if (!normSrc.norm.length) return [];

  /* Tier 2: 中间省略号 / （略）跨段匹配（例如 "@女主 …… 瞬移进屋"） */
  const gapSplitRe = /(?:…+|\.{3,}|···+|\[…+\]|\[\.{3,}\]|（略）|\(略\)|\[略\])/;
  if (gapSplitRe.test(cleanQ)) {
    const segs = cleanQ
      .split(gapSplitRe)
      .map((s) => vpeStripQuoteWrappers(s))
      .filter((s) => vpeNormalizeWithMap(s).norm.length >= 2);
    if (segs.length >= 2) {
      const hits = [];
      let rawCursor = 0;
      let normCursor = 0;
      for (const seg of segs) {
        let hit = null;
        const ri = src.indexOf(seg, rawCursor);
        if (ri >= 0) {
          hit = { start: ri, end: ri + seg.length };
          rawCursor = hit.end;
          const afterSub = vpeFindNormRange(normSrc, seg, 2, normCursor);
          if (afterSub) normCursor = afterSub.normEnd;
        } else {
          const nh = vpeFindNormRange(normSrc, seg, 2, normCursor);
          if (nh) {
            hit = { start: nh.start, end: nh.end };
            normCursor = nh.normEnd;
            rawCursor = nh.end;
          }
        }
        if (hit) hits.push(hit);
      }
      if (hits.length >= 2) {
        const spanLen = hits[hits.length - 1].end - hits[0].start;
        if (spanLen > 0 && spanLen <= Math.max(500, cleanQ.length * 5)) {
          return vpeSnapQuoteAtBoundary(src, [{ start: hits[0].start, end: hits[hits.length - 1].end }]);
        }
        return vpeSnapQuoteAtBoundary(src, vpeMergeQuoteRanges(hits, src.length, 4));
      }
    }
  }

  /* Tier 3: 忽略空白、标点、@符号与大小写的归一化匹配 */
  const normHit = vpeFindNormRange(normSrc, cleanQ, 2, 0);
  if (normHit) {
    return vpeSnapQuoteAtBoundary(src, [{ start: normHit.start, end: normHit.end }]);
  }

  /* Tier 4: 子句 / 长句前后缀截断匹配 */
  const candidatePieces = new Set();
  for (const seg of cleanQ.split(/[，,。\.！!？\?；;：\n…]+/)) {
    const s = vpeStripQuoteWrappers(seg);
    if (vpeNormalizeWithMap(s).norm.length >= 3) candidatePieces.add(s);
  }
  const cleanChars = Array.from(cleanQ);
  if (cleanChars.length >= 8) {
    for (const frac of [0.75, 0.55, 0.4]) {
      const k = Math.max(4, Math.floor(cleanChars.length * frac));
      candidatePieces.add(cleanChars.slice(0, k).join(""));
      candidatePieces.add(cleanChars.slice(cleanChars.length - k).join(""));
    }
  }
  const sortedPieces = Array.from(candidatePieces).sort(
    (a, b) => vpeNormalizeWithMap(b).norm.length - vpeNormalizeWithMap(a).norm.length,
  );
  const clauseHits = [];
  for (const piece of sortedPieces) {
    const h = vpeFindNormRange(normSrc, piece, 3, 0);
    if (h) clauseHits.push(h);
  }
  if (clauseHits.length) {
    return vpeSnapQuoteAtBoundary(src, vpeMergeQuoteRanges(clauseHits, src.length, 40));
  }

  /* Tier 5: 句级模糊词元与汉字字符重合兜底（允许轻量改写/摘要引述） */
  const cjkCharsOf = (str) => {
    const stop = new Set(["的", "了", "是", "在", "和", "与", "及", "地", "得", "把", "被", "将", "这", "那"]);
    const out = new Set();
    for (const ch of String(str || "")) {
      if (/[\u4e00-\u9fff]/.test(ch) && !stop.has(ch)) out.add(ch);
    }
    return out;
  };
  const qTokens = new Set(vpeExtractMatchTokens(cleanQ));
  const qCjk = cjkCharsOf(cleanQ);
  const sentSpans = vpeSplitSentenceSpans(src);
  let bestScore = 0;
  let bestSent = null;
  for (const sp of sentSpans) {
    const sTokens = vpeExtractMatchTokens(sp.text);
    let shared = 0;
    for (const tk of sTokens) {
      if (qTokens.has(tk)) shared++;
    }
    const sCjk = cjkCharsOf(sp.text);
    let cjkHits = 0;
    for (const ch of qCjk) {
      if (sCjk.has(ch)) cjkHits++;
    }
    const cjkDenom = Math.max(1, Math.min(qCjk.size || 1, sCjk.size || 1));
    const cjkRatio = qCjk.size && sCjk.size ? cjkHits / cjkDenom : 0;
    const score = vpeMatchScoreText(cleanQ, sp.text) + cjkHits * 0.45 + cjkRatio * 2.5;
    if ((shared >= 2 || (cjkHits >= 3 && cjkRatio >= 0.25)) && score >= 2.8 && score > bestScore) {
      bestScore = score;
      bestSent = sp;
    }
  }
  if (bestSent) {
    return vpeSnapQuoteAtBoundary(src, [{ start: bestSent.start, end: bestSent.end }]);
  }
  return [];
}

function vpeRenderQuoteAndAtHtml(text, node, quote) {
  const src = String(text || "");
  const q = String(quote || "").trim();
  if (!q) return vpeRenderAtHtml(src, node);
  const ranges = vpeFindQuoteRanges(src, q);
  if (!ranges.length) return vpeRenderAtHtml(src, node);
  let html = "";
  let pos = 0;
  for (const r of ranges) {
    if (r.start > pos) html += vpeRenderAtHtml(src.slice(pos, r.start), node);
    html +=
      '<mark class="vpe-quote-hl">' +
      vpeRenderAtHtml(src.slice(r.start, r.end), node) +
      "</mark>";
    pos = r.end;
  }
  if (pos < src.length) html += vpeRenderAtHtml(src.slice(pos), node);
  return html;
}

function vpeHighlightReviewQuote(quote) {
  _vpe.reviewHighlightQuote = String(quote || "");
  if (typeof document === "undefined") return;
  const host = document.getElementById("vpeReviewDlg");
  const pre = host && typeof host.querySelector === "function" ? host.querySelector("#vpeReviewRefPre") : null;
  const node = vpeNode();
  if (!pre || !node) return;
  const ver = vpeVisibleVersion() || vpeCurrentVersion();
  const baseText = String((ver && ver.text) || node.prompt || "");
  pre.innerHTML = vpeRenderQuoteAndAtHtml(baseText, node, _vpe.reviewHighlightQuote);
  const mark = typeof pre.querySelector === "function" ? pre.querySelector("mark.vpe-quote-hl") : null;
  if (mark && typeof mark.scrollIntoView === "function") {
    try {
      mark.scrollIntoView({ block: "center", behavior: "smooth" });
    } catch (_) {}
  }
}

function vpeEnsureReviewModalDom() {
  if (typeof document === "undefined") return null;
  let host = document.getElementById("vpeReviewDlg");
  if (host) return host;
  host = document.createElement("div");
  host.id = "vpeReviewDlg";
  host.className = "vpe-review-dlg";
  host.hidden = true;
  const box = document.createElement("div");
  box.className = "vpe-review-box";
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-modal", "true");
  box.setAttribute("aria-label", vpeT("提示词修订建议检阅"));
  host.appendChild(box);
  vpeBindAtHover(host);
  document.body.appendChild(host);
  return host;
}

function vpeHideReviewModalDom() {
  if (typeof document === "undefined") return;
  const host = document.getElementById("vpeReviewDlg");
  if (host) host.hidden = true;
}

function vpeSyncReviewCountUi(s1) {
  if (typeof document === "undefined" || !s1) return;
  const pill = document.getElementById("vpeReviewCountPill");
  if (pill) pill.textContent = vpeFormatStage1CountText(s1);
  const execBtn = document.getElementById("vpeReviewExecBtn");
  if (execBtn) {
    const c = vpeStage1Counts(s1);
    execBtn.textContent = "✅ " + vpeT("执行修订（已选 ") + c.selected + vpeT(" 项）");
  }
}

function vpeRenderReviewModal() {
  if (typeof document === "undefined" || !_vpe.reviewOpen) return;
  const node = vpeNode();
  const s1 = vpePendingStage1Of(node);
  if (!node || !s1 || !Array.isArray(s1.items) || !s1.items.length) {
    closeVpeReviewModal();
    return;
  }
  const host = vpeEnsureReviewModalDom();
  if (!host) return;
  const box = host.querySelector(".vpe-review-box");
  if (!box) return;

  const listElOld = box.querySelector && box.querySelector(".vpe-review-list-scroll");
  const savedListScroll = listElOld ? Number(listElOld.scrollTop) || 0 : 0;
  const refOld = box.querySelector && box.querySelector(".vpe-review-ref-col");
  const savedRefScroll = refOld ? Number(refOld.scrollTop) || 0 : 0;

  const nodeBusy = vpeIsBusy(node);
  const counts = vpeStage1Counts(s1);
  const doc = vpeEnsureReviewDoc(node);
  const cur = doc && doc.versions.length ? doc.versions[doc.versions.length - 1] : null;
  const promptText = String((cur && cur.text) || node.prompt || "");

  box.innerHTML = "";

  /* 1) 顶栏 */
  const head = vpeEl("div", "vpe-head");
  const hLeft = vpeEl("div", "vpe-head-left");
  const titleWrap = vpeEl("span", "vpe-title");
  titleWrap.style.display = "inline-flex";
  titleWrap.style.alignItems = "center";
  titleWrap.style.gap = "7px";
  titleWrap.append(vpeEl("span", "vpe-green-pulse"), vpeEl("span", "", vpeT("修订建议检阅")));
  hLeft.appendChild(titleWrap);
  hLeft.appendChild(vpeEl("span", "vpe-node-pill", node.title || node.kind));
  hLeft.appendChild(
    vpeEl(
      "span",
      "vpe-meta-pill",
      "P0:" + counts.p0 + " · P1:" + counts.p1 + " · P2:" + counts.p2,
    ),
  );

  const hRight = vpeEl("div", "vpe-head-right");
  const filters = [
    ["all", vpeT("全部") + " (" + counts.total + ")"],
    ["P0", "P0 (" + counts.p0 + ")"],
    ["P1", "P1 (" + counts.p1 + ")"],
    ["P2", "P2 (" + counts.p2 + ")"],
    ["selected", vpeT("已选") + " (" + counts.selected + ")"],
  ];
  for (const [fKey, fLbl] of filters) {
    const fb = vpeEl(
      "button",
      "vpe-filter-chip" + (_vpe.reviewFilter === fKey ? " active" : ""),
      fLbl,
    );
    fb.onclick = () => {
      _vpe.reviewFilter = fKey;
      vpeRenderReviewModal();
    };
    hRight.appendChild(fb);
  }
  const closeX = vpeEl("button", "vpe-btn", "✕");
  closeX.title = vpeT("暂存并关闭检阅弹窗（Esc），已修改内容保留");
  closeX.onclick = () => closeVpeReviewModal();
  hRight.appendChild(closeX);
  head.append(hLeft, hRight);
  box.appendChild(head);

  /* 2) 双栏检阅体 */
  const rBody = vpeEl("div", "vpe-review-body");
  const refCol = vpeEl("div", "vpe-review-ref-col");
  refCol.appendChild(vpeEl("div", "vpe-notes-head", vpeT("当前提示词正文对照（悬停右侧条目高亮原句锚点）")));
  const refPre = vpeEl("div", "vpe-review-ref-pre");
  refPre.id = "vpeReviewRefPre";
  refPre.innerHTML = vpeRenderQuoteAndAtHtml(promptText, node, _vpe.reviewHighlightQuote);
  refCol.appendChild(refPre);

  if (s1.summary) {
    const sumBox = vpeEl("div", "vpe-review-meta-card");
    sumBox.appendChild(vpeEl("div", "vpe-notes-head", vpeT("Agent 分析总评")));
    sumBox.appendChild(vpeEl("div", "vpe-prop-reason", s1.summary));
    refCol.appendChild(sumBox);
  }
  if (Array.isArray(s1.usedSkills) && s1.usedSkills.length) {
    const skBox = vpeEl("div", "vpe-review-meta-card");
    skBox.appendChild(vpeEl("div", "vpe-notes-head", vpeT("本次参考 Skill")));
    const usedWrap = vpeEl("div", "vpe-invoked-skills");
    for (const sid of s1.usedSkills) {
      const hit = _vpe.skills.find((x) => x.id === sid);
      usedWrap.appendChild(vpeEl("span", "vpe-mini-badge", hit ? hit.title : sid));
    }
    skBox.appendChild(usedWrap);
    refCol.appendChild(skBox);
  }

  const listCol = vpeEl("div", "vpe-review-list-col");
  const bar = vpeEl("div", "vpe-stage1-bar");
  bar.appendChild(
    vpeEl(
      "span",
      "vpe-skill-group-title",
      vpeT("点击卡片边框可切换启用（高亮）/ 忽略（灰暗）；每条可单独填写补充要求"),
    ),
  );
  const ops = vpeEl("div", "vpe-cta-row");
  const bAll = vpeEl("button", "vpe-btn sm", vpeT("全亮"));
  bAll.disabled = nodeBusy;
  bAll.onclick = () => {
    for (const it of s1.items) it.selected = true;
    if (typeof scheduleSave === "function") scheduleSave();
    vpeRenderReviewModal();
    if (_vpe.open && _vpe.nodeId === node.id) vpeRender();
  };
  const bNone = vpeEl("button", "vpe-btn sm", vpeT("全灰"));
  bNone.disabled = nodeBusy;
  bNone.onclick = () => {
    for (const it of s1.items) it.selected = false;
    if (typeof scheduleSave === "function") scheduleSave();
    vpeRenderReviewModal();
    if (_vpe.open && _vpe.nodeId === node.id) vpeRender();
  };
  const bP01 = vpeEl("button", "vpe-btn sm", "P0+P1");
  bP01.disabled = nodeBusy;
  bP01.onclick = () => {
    for (const it of s1.items) it.selected = it.priority === "P0" || it.priority === "P1";
    if (typeof scheduleSave === "function") scheduleSave();
    vpeRenderReviewModal();
    if (_vpe.open && _vpe.nodeId === node.id) vpeRender();
  };
  ops.append(bAll, bNone, bP01);
  bar.appendChild(ops);
  listCol.appendChild(bar);

  const listScroll = vpeEl("div", "vpe-review-list-scroll");
  const filtered = s1.items.filter((it) => {
    if (!it) return false;
    if (_vpe.reviewFilter === "P0") return it.priority === "P0";
    if (_vpe.reviewFilter === "P1") return it.priority === "P1";
    if (_vpe.reviewFilter === "P2") return it.priority !== "P0" && it.priority !== "P1";
    if (_vpe.reviewFilter === "selected") return !!it.selected;
    return true;
  });

  if (!filtered.length) {
    listScroll.appendChild(vpeEl("div", "vpe-empty-state", vpeT("当前筛选条件下暂无建议条目")));
  } else {
    for (const it of filtered) {
      const pCls = "prio-" + String(it.priority || "P1").toLowerCase();
      const card = vpeEl(
        "div",
        "vpe-prop-card " + pCls + (it.selected ? " is-on" : " is-off"),
      );
      card.setAttribute("role", "switch");
      card.setAttribute("aria-checked", it.selected ? "true" : "false");
      card.addEventListener("mouseenter", () => {
        if (it.targetQuote) vpeHighlightReviewQuote(it.targetQuote);
      });
      card.onclick = () => {
        if (nodeBusy) return;
        it.selected = !it.selected;
        if (it.targetQuote) vpeHighlightReviewQuote(it.targetQuote);
        if (typeof scheduleSave === "function") scheduleSave();
        vpeRenderReviewModal();
        if (_vpe.open && _vpe.nodeId === node.id) vpeRender();
      };

      const top = vpeEl("div", "vpe-prop-top");
      top.appendChild(
        vpeEl(
          "span",
          "vpe-prio-pill " + String(it.priority || "P1").toLowerCase(),
          it.priority +
            (it.priority === "P0"
              ? " · " + vpeT("严重")
              : it.priority === "P1"
                ? " · " + vpeT("重要")
                : " · " + vpeT("建议")),
        ),
      );
      if (it.category) top.appendChild(vpeEl("span", "vpe-cat-pill", it.category));
      if (it.skillTitle || it.skillId) {
        top.appendChild(vpeEl("span", "vpe-skill-tag", it.skillTitle || it.skillId));
      }
      top.appendChild(
        vpeEl("span", "vpe-state-tag", it.selected ? "✓ " + vpeT("已启用") : vpeT("已关闭")),
      );
      card.appendChild(top);
      card.appendChild(vpeEl("div", "vpe-prop-title", it.title));
      if (it.reason) card.appendChild(vpeEl("div", "vpe-prop-reason", it.reason));
      if (it.targetQuote) {
        const qEl = vpeEl("div", "vpe-prop-quote");
        qEl.innerHTML = vpeRenderAtHtml(it.targetQuote, node);
        card.appendChild(qEl);
      }
      if (it.proposedChange) {
        const chEl = vpeEl("div", "vpe-prop-change");
        chEl.innerHTML = vpeRenderAtHtml(it.proposedChange, node);
        card.appendChild(chEl);
      }

      const extWrap = vpeEl("div", "vpe-prop-extra-wrap");
      const extLbl = vpeEl(
        "div",
        "vpe-prop-extra-lbl",
        vpeT("补充说明（将 append 追加到本条建议后一起送入第二段修改）"),
      );
      const extIn = vpeEl("input", "vpe-prop-extra");
      extIn.value = String(it.extraNote || "");
      extIn.disabled = nodeBusy;
      extIn.placeholder = vpeT("可选：输入补充要求或限定条件…");
      for (const evName of ["click", "mousedown", "mouseup", "keydown"]) {
        extIn.addEventListener(evName, (ev) => ev.stopPropagation());
      }
      extIn.oninput = () => {
        it.extraNote = extIn.value;
        if (typeof scheduleSave === "function") scheduleSave();
        vpeSyncReviewCountUi(s1);
      };
      extWrap.append(extLbl, extIn);
      card.appendChild(extWrap);
      listScroll.appendChild(card);
    }
  }
  listCol.appendChild(listScroll);
  rBody.append(refCol, listCol);
  box.appendChild(rBody);

  /* 3) 底栏：取消修订（二次确认）/ 暂存关闭 / 执行修订 */
  const foot = vpeEl("div", "vpe-review-foot");
  const fLeft = vpeEl("div", "vpe-cta-row");
  const countPill = vpeEl("span", "vpe-meta-pill", vpeFormatStage1CountText(s1));
  countPill.id = "vpeReviewCountPill";
  fLeft.append(
    countPill,
    vpeEl("span", "vpe-skill-group-title", vpeT("直接关闭弹窗会保留全部检阅与补充，可反复检查后再确定")),
  );

  const fRight = vpeEl("div", "vpe-cta-row");
  const cancelBtn = vpeEl("button", "vpe-btn warn", vpeT("取消此次修订"));
  cancelBtn.id = "vpeReviewCancelBtn";
  cancelBtn.disabled = nodeBusy;
  cancelBtn.onclick = () => vpeCancelPendingRevision(node);

  const holdBtn = vpeEl("button", "vpe-btn", vpeT("暂存关闭"));
  holdBtn.id = "vpeReviewHoldBtn";
  holdBtn.title = vpeT("保留当前勾选与补充内容并关闭弹窗");
  holdBtn.onclick = () => closeVpeReviewModal();

  const execBtn = vpeEl(
    "button",
    "vpe-btn primary",
    "✅ " + vpeT("执行修订（已选 ") + counts.selected + vpeT(" 项）"),
  );
  execBtn.id = "vpeReviewExecBtn";
  execBtn.disabled = nodeBusy;
  execBtn.onclick = () => {
    const chosen = (s1.items || []).filter((it) => it && it.selected);
    const hasNotes = !!(cur && Array.isArray(cur.notes) && cur.notes.length);
    if (!chosen.length && !hasNotes) {
      vpeToast(vpeT("请至少保留一项高亮建议或添加一条批注"), "warn");
      return;
    }
    closeVpeReviewModal();
    vpeRunStage2(node);
  };
  fRight.append(cancelBtn, holdBtn, execBtn);
  foot.append(fLeft, fRight);
  box.appendChild(foot);

  if (listScroll) listScroll.scrollTop = savedListScroll;
  if (refCol) refCol.scrollTop = savedRefScroll;
}

function openVpeReviewModal() {
  const node = vpeNode();
  const s1 = vpePendingStage1Of(node);
  if (!node || !s1 || !s1.items || !s1.items.length) {
    vpeToast(vpeT("暂无待检阅的修订建议"), "warn");
    return false;
  }
  vpeBindKeysAndResize();
  _vpe.reviewOpen = true;
  _vpe.reviewFilter = "all";
  _vpe.reviewHighlightQuote = "";
  const host = vpeEnsureReviewModalDom();
  if (host) host.hidden = false;
  vpeRenderReviewModal();
  return true;
}

function closeVpeReviewModal() {
  _vpe.reviewOpen = false;
  _vpe.reviewHighlightQuote = "";
  vpeHideAtHoverCard();
  if (typeof scheduleSave === "function") scheduleSave();
  vpeHideReviewModalDom();
  return true;
}

/* ── Diff 模式右侧「修改原因与审批理由」面板 ── */
function vpeMountDiffReasonColumn(notesCol, node, diffBlocks, diffCtx) {
  const nHead = vpeEl("div", "vpe-notes-col-head");
  nHead.appendChild(vpeEl("span", "", "🔍 " + vpeT("修改原因与审批理由")));
  const unpinBtn = vpeEl("button", "vpe-btn sm", vpeT("取消钉选"));
  unpinBtn.id = "vpeDiffUnpinBtn";
  unpinBtn.style.display = _vpe.diffPinIdx >= 0 ? "" : "none";
  unpinBtn.onclick = () => {
    _vpe.diffPinIdx = -1;
    vpeSyncDiffHoverUi(node, diffBlocks, diffCtx);
  };
  nHead.appendChild(unpinBtn);
  notesCol.appendChild(nHead);

  const pane = vpeEl("div", "vpe-notes-scroll vpe-diff-reason-pane");
  pane.id = "vpeDiffReasonPane";
  notesCol.appendChild(pane);
  vpePaintDiffReasonContent(pane, node, diffBlocks, diffCtx);
}

function vpeSyncDiffHoverUi(node, diffBlocks, diffCtx) {
  if (typeof document === "undefined") return;
  const activeIdx = _vpe.diffPinIdx >= 0 ? _vpe.diffPinIdx : _vpe.diffHoverIdx;
  const diffBox = document.getElementById("vpeDiffBox");
  if (diffBox && typeof diffBox.querySelectorAll === "function") {
    for (const el of diffBox.querySelectorAll(".vpe-diff-block.is-mod")) {
      const bi = Number(el.dataset.blockIdx);
      el.classList.toggle("is-active", bi === activeIdx);
      el.classList.toggle("is-pinned", bi === _vpe.diffPinIdx);
    }
  }
  const unpinBtn = document.getElementById("vpeDiffUnpinBtn");
  if (unpinBtn) unpinBtn.style.display = _vpe.diffPinIdx >= 0 ? "" : "none";
  const pane = document.getElementById("vpeDiffReasonPane");
  if (pane) vpePaintDiffReasonContent(pane, node, diffBlocks, diffCtx);
}

function vpeRenderDiffApprovalCard(it, node) {
  const prio = String((it && it.priority) || "P1");
  const card = vpeEl("div", "vpe-diff-reason-card prio-" + prio.toLowerCase());
  const top = vpeEl("div", "vpe-prop-top");
  top.appendChild(vpeEl("span", "vpe-prio-pill " + prio.toLowerCase(), prio));
  if (it.versionTag) top.appendChild(vpeEl("span", "vpe-cat-pill", it.versionTag));
  if (it.skillTitle || it.skillId) {
    top.appendChild(vpeEl("span", "vpe-skill-tag", it.skillTitle || it.skillId));
  }
  card.appendChild(top);
  if (it.title) card.appendChild(vpeEl("div", "vpe-prop-title", it.title));
  if (it.changeReason) {
    const cr = vpeEl("div", "vpe-diff-reason-box");
    cr.innerHTML =
      "<strong>" + vpeEscapeHtml(vpeT("本处改动说明：")) + "</strong>" + vpeRenderAtHtml(it.changeReason, node);
    card.appendChild(cr);
  }
  if (it.reason) {
    const rEl = vpeEl("div", "vpe-prop-reason");
    rEl.textContent = vpeT("诊断理由：") + it.reason;
    card.appendChild(rEl);
  }
  if (it.targetQuote) {
    const qEl = vpeEl("div", "vpe-prop-quote");
    qEl.innerHTML = vpeRenderAtHtml(it.targetQuote, node);
    card.appendChild(qEl);
  }
  if (it.proposedChange) {
    const chEl = vpeEl("div", "vpe-prop-change");
    chEl.innerHTML = vpeRenderAtHtml(it.proposedChange, node);
    card.appendChild(chEl);
  }
  if (it.extraNote && String(it.extraNote).trim()) {
    const exEl = vpeEl("div", "vpe-diff-extra-box");
    exEl.innerHTML =
      "<strong>" +
      vpeEscapeHtml(vpeT("审批补充要求：")) +
      "</strong>" +
      vpeRenderAtHtml(it.extraNote, node);
    card.appendChild(exEl);
  }
  return card;
}

function vpePaintDiffReasonContent(pane, node, diffBlocks, diffCtx) {
  if (!pane) return;
  pane.innerHTML = "";
  const ctx = diffCtx || { items: [], notes: [], changes: [], summaries: [] };
  const activeIdx = _vpe.diffPinIdx >= 0 ? _vpe.diffPinIdx : _vpe.diffHoverIdx;
  const blk =
    activeIdx >= 0 && Array.isArray(diffBlocks)
      ? diffBlocks.find((b) => b && b.idx === activeIdx && b.type === "mod")
      : null;

  if (blk) {
    const res = vpeMatchDiffBlockReasons(blk, ctx);
    const hd = vpeEl("div", "vpe-diff-block-hdr");
    hd.appendChild(
      vpeEl(
        "div",
        "vpe-diff-block-hdr-title",
        (_vpe.diffPinIdx === blk.idx ? "📌 " + vpeT("已钉选改动块") : "🔍 " + vpeT("当前悬停改动块")),
      ),
    );
    if (blk.delText) {
      const d = vpeEl("div", "vpe-diff-mini-del");
      d.textContent = "- " + blk.delText;
      hd.appendChild(d);
    }
    if (blk.addText) {
      const a = vpeEl("div", "vpe-diff-mini-add");
      a.textContent = "+ " + blk.addText;
      hd.appendChild(a);
    }
    pane.appendChild(hd);

    if (res.fallback) {
      pane.appendChild(
        vpeEl(
          "div",
          "vpe-skill-group-title",
          vpeT("未定位到唯一审批条目，以下为本版关联的全部已审批修改项："),
        ),
      );
    }
    for (const ch of res.extraChanges || []) {
      const chCard = vpeEl("div", "vpe-diff-reason-card");
      chCard.appendChild(vpeEl("div", "vpe-prop-title", vpeT("改写说明")));
      chCard.appendChild(vpeEl("div", "vpe-prop-reason", ch.reason));
      pane.appendChild(chCard);
    }
    for (const it of res.matchedItems || []) {
      pane.appendChild(vpeRenderDiffApprovalCard(it, node));
    }
    for (const nt of res.matchedNotes || []) {
      const nCard = vpeEl("div", "vpe-diff-reason-card");
      nCard.appendChild(
        vpeEl("div", "vpe-prop-title", "💬 " + vpeT("来自用户批注") + (nt.versionTag ? " · " + nt.versionTag : "")),
      );
      if (nt.snippet) {
        const sn = vpeEl("div", "vpe-prop-quote");
        sn.innerHTML = vpeRenderAtHtml(nt.snippet, node);
        nCard.appendChild(sn);
      }
      if (nt.body) {
        const bd = vpeEl("div", "vpe-prop-change");
        bd.innerHTML = vpeRenderAtHtml(nt.body, node);
        nCard.appendChild(bd);
      }
      pane.appendChild(nCard);
    }
    if (
      !(res.extraChanges && res.extraChanges.length) &&
      !(res.matchedItems && res.matchedItems.length) &&
      !(res.matchedNotes && res.matchedNotes.length)
    ) {
      pane.appendChild(
        vpeEl(
          "div",
          "vpe-empty-state",
          vpeT("该版本未记录结构化审批详情（可能为历史旧版本或手动编辑改动）。"),
        ),
      );
    }
    return;
  }

  /* 未悬停/钉选任何块：展示总览与可悬停提示 */
  pane.appendChild(
    vpeEl(
      "div",
      "vpe-skill-group-title",
      vpeT("将鼠标移到左侧红色/绿色修改文本块上，即可只看该块对应的审批理由；点击文本块可钉选。"),
    ),
  );
  for (const sm of ctx.summaries || []) {
    const smBox = vpeEl("div", "vpe-review-meta-card");
    smBox.appendChild(vpeEl("div", "vpe-notes-head", sm.ver + (sm.src ? " · " + sm.src : "")));
    smBox.appendChild(vpeEl("div", "vpe-prop-reason", sm.text));
    pane.appendChild(smBox);
  }
  if (!ctx.items.length && !ctx.notes.length) {
    pane.appendChild(
      vpeEl(
        "div",
        "vpe-empty-state",
        vpeT("当前版本暂无记录的逐条审批理由（可能为手动编辑或旧版本）。"),
      ),
    );
    return;
  }
  for (const it of ctx.items) {
    pane.appendChild(vpeRenderDiffApprovalCard(it, node));
  }
  for (const nt of ctx.notes) {
    const nCard = vpeEl("div", "vpe-diff-reason-card");
    nCard.appendChild(vpeEl("div", "vpe-prop-title", "💬 " + vpeT("用户批注")));
    if (nt.snippet) {
      const sn = vpeEl("div", "vpe-prop-quote");
      sn.innerHTML = vpeRenderAtHtml(nt.snippet, node);
      nCard.appendChild(sn);
    }
    if (nt.body) {
      const bd = vpeEl("div", "vpe-prop-change");
      bd.innerHTML = vpeRenderAtHtml(nt.body, node);
      nCard.appendChild(bd);
    }
    pane.appendChild(nCard);
  }
}

async function openVideoPromptEditor(node, opts) {
  if (!vpeIsVideoNode(node)) return;
  const o = opts && typeof opts === "object" ? opts : {};
  if (o.hostAdapter && node.id) {
    _vpeVirtualHosts.set(node.id, { node, adapter: o.hostAdapter });
    if (typeof o.hostAdapter.getRefCandidates === "function") {
      node.__mtGetRefCandidates = () => {
        try { return o.hostAdapter.getRefCandidates() || []; } catch (_) { return []; }
      };
    }
  }
  vpeBindKeysAndResize();
  _vpe.open = true;
  _vpe.nodeId = node.id;
  _vpe.showDiff = false;
  _vpe.diffHoverIdx = -1;
  _vpe.diffPinIdx = -1;
  _vpe.reviewOpen = false;
  vpeHideReviewModalDom();
  _vpe.editingSkill = null;
  _vpe.selSnippet = "";
  _vpe.activeNoteId = "";
  _vpe.refBarExpanded = false;
  const doc = vpeSyncFromNodeOnOpen(node);
  _vpe.verIdx = Math.max(0, doc.versions.length - 1);
  const vis = vpeVisibleVersion();
  vpeResetUndoForVersion(vis ? vis.text : "");
  if (typeof document !== "undefined" && document.body && document.body.classList) {
    document.body.classList.add("vpe-open");
  }
  const host = vpeEnsureDialogDom();
  if (host) host.hidden = false;
  await vpeLoadSkills(false, node);
  _vpe.globalDocs = [];
  _vpe.globalDocsWorkspace = "";
  vpeRender();
}

function closeVideoPromptEditor() {
  const curNode = vpeNode();
  const stillBusy = vpeIsBusy(curNode);
  if (_vpe.saveState === "pending" && curNode) {
    vpeFlushSave({ clearDown: true, node: curNode });
  } else if (curNode && typeof refreshNodeEl === "function") {
    try {
      refreshNodeEl(curNode.id);
    } catch (_) {}
  }
  closeVpeReviewModal();
  _vpe.open = false;
  _vpe.nodeId = null;
  vpeHideAtHoverCard();
  if (typeof closeRefMenu === "function") closeRefMenu();
  if (typeof document !== "undefined" && document.body && document.body.classList) {
    document.body.classList.remove("vpe-open");
  }
  const host = typeof document !== "undefined" ? document.getElementById("videoPromptEditDlg") : null;
  if (host) host.hidden = true;
  if (stillBusy) {
    vpeToast(vpeT("提示词 Agent 仍在后台运行，可在左下角运行队列查看进度或点击返回"), "ok");
  }
  return true;
}

const MTVideoPromptEditor = {
  open: openVideoPromptEditor,
  close: closeVideoPromptEditor,
  openReview: openVpeReviewModal,
  closeReview: closeVpeReviewModal,
  cancelRevision: vpeCancelPendingRevision,
  cancelRun: vpeCancelRun,
  pendingStage1Of: vpePendingStage1Of,
  undo: vpeUndo,
  redo: vpeRedo,
  deleteVersion: vpeDeleteVersion,
  resolveAgentSpec: vpeResolveAgentSpec,
  buildStage1Prompt: vpeBuildStage1Prompt,
  buildStage2Prompt: vpeBuildStage2Prompt,
  runStage1: vpeRunStage1,
  runStage2: vpeRunStage2,
  runNotesOnly: vpeRunNotesOnly,
  parseStage1Response: vpeParseStage1Response,
  parseStage2Response: vpeParseStage2Response,
  computeDiff: vpeComputeDiff,
  buildDiffBlocks: vpeBuildDiffBlocks,
  collectVersionApprovals: vpeCollectVersionApprovals,
  matchDiffBlockReasons: vpeMatchDiffBlockReasons,
  findQuoteRanges: vpeFindQuoteRanges,
  isModelSkill: vpeIsModelSkill,
  defaultModelSkillId: vpeDefaultModelSkillId,
  groupGeneralSkills: vpeGroupGeneralSkills,
  selectAllGeneralSkills: vpeSelectAllGeneralSkills,
  clearGeneralSkills: vpeClearGeneralSkills,
  toggleModelSkill: vpeToggleModelSkill,
  selectedSkillsForRun: vpeSelectedSkillsForRun,
  resolveAtPreview: vpeResolveAtPreview,
  hitAtSpan: vpeHitAtSpan,
  renderAtHtml: vpeRenderAtHtml,
  paintAnnoOverlay: vpePaintAnnoOverlay,
  state: () => _vpe,
};
try {
  window.MTNodeVpeRuns = { rows: _vpeRuns };
  window.MTVideoPromptEditor = MTVideoPromptEditor;
  window.openVideoPromptEditor = openVideoPromptEditor;
  window.closeVideoPromptEditor = closeVideoPromptEditor;
} catch (_) {}
