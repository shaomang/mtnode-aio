"use strict";

/**
 * video-prompt-skills-store.js
 * ─────────────────────────────────────────────────────────────────────────────
 * 视频提示词增强 Skill 持久化存储与内置/社区/用户三层汇总：
 *   1) 内置核心 + 社区精选 10 项视频提示词工程 Skill（细节补充 / 逻辑纠错 /
 *      电影运镜 / 分秒时间轴 / 音画同步 / 跨镜锚定 / MiniMax H3 / HappyWan /
 *      MAGI-2 & Seedance / 去 AI 味正向约束）；
 *   2) 自动扫描 MTNode 内置 mtnode-agent-skills/{video,film/prompt,film/storyboard}
 *      下的 SKILL.md（随版本自动更新，只读真源）；
 *   3) 用户自定义 Skill 与启停偏好永久落盘到 `%APPDATA%/pipeline-console/video-prompt-skills/`
 *      （user-skills.json + prefs.json，严禁写进应用安装目录，原子写盘）。
 */

const fs = require("fs");
const path = require("path");

const SKILLS_DIR = "video-prompt-skills";
const USER_SKILLS_FILE = "user-skills.json";
const PREFS_FILE = "prefs.json";
const USER_FORMAT = "mtnode-video-prompt-skills-v1";
const PREFS_FORMAT = "mtnode-video-prompt-prefs-v1";
const MAX_BUILTIN_BODY_CHARS = 2400;

const VALID_CATEGORIES = new Set([
  "detail",
  "logic",
  "camera",
  "structure",
  "audio",
  "consistency",
  "model",
  "qc",
  "prompt",
  "custom",
]);

/* ── 内置 + 社区精选视频提示词工程 Skill ───────────────────────────────────── */
const BUILTIN_VIDEO_PROMPT_SKILLS = [
  {
    id: "vp-detail-enrichment",
    name: "vp-detail-enrichment",
    title: "画面细节与物理质感补充",
    category: "detail",
    targetModels: [],
    priorityHint: "P1",
    description:
      "把空洞形容词（电影感/大片感/8K）替换为可渲染的主体动作、材质肌理、环境微动与前景/中景/背景纵深分层。",
    content: [
      "目标：将抽象概念转成摄影机可直接捕捉的物理视觉细节。",
      "1. 剔除空洞热词：禁用或替换「电影感、8K、超高清、大片感、大师级、氛围拉满、epic、cinematic masterpiece」。",
      "2. 主体微细节与物理接触：补充人物年龄/肤质毛孔/眼神光、衣料材质与风动褶皱、金属拉丝/水渍反光、手物接触的真实形变与重量反馈。",
      "3. 空间纵深三层分工：明确前景遮挡物/虚化元素、中景核心主体与动作、远景空间结构及背景微动（浮尘、树叶微摇、车流散景、霓虹水影），避免静止背景导致模型漂移。",
      "4. 数值化与可观测表现：用具体表现代替情绪词（不用「很紧张」，改写「下颌微绷、呼吸短促、指尖轻敲杯沿」）。",
    ].join("\n"),
    source: "builtin",
  },
  {
    id: "vp-logic-consistency-check",
    name: "vp-logic-consistency-check",
    title: "物理与时空逻辑纠错",
    category: "logic",
    targetModels: [],
    priorityHint: "P0",
    description:
      "排查光照时间冲突、多运镜打架、动作塞爆时长、动作未闭合截断、穿模与图生视频参考冲突等硬伤。",
    content: [
      "目标：消除物理、时空与叙事逻辑矛盾（高严重度问题优先标 P0）。",
      "1. 时段与光源自洽：检查是否存在「正午烈日却写柔和月光」「全黑室内却出现无来源太阳光斑」等矛盾。",
      "2. 运镜互斥检查：禁止同一镜头叠加冲突运镜（如同时 handheld 剧烈晃动 + 慢速 Dolly In + Whip Pan + Zoom In）；一镜只保留一个主运动，或拆成带明确秒段的顺序阶段。",
      "3. 动作密度 vs 时长预算：对照节点时长（如 5s 仅适合 1–2 个干净动作拍；多镜约 2.5s/镜）。若塞入过多连环剧情，建议精简或拆分时间轴。",
      "4. 动作完成态：避免动作写到一半戛然而止，明确结果态（如「推门走入屋内并回身关门停稳」）。",
      "5. 图生视频/首尾帧矛盾：若已接参考图或首尾帧，提醒删除提示词中凭空要求首帧不存在的物体或与底图冲突的风格更改。",
      "6. 高崩坏风险预警：多人近身缠斗、手部特写快速穿插、长距离连续正面行走（易滑行）需给出降风险改写。",
    ].join("\n"),
    source: "builtin",
  },
  {
    id: "vp-cinematography-camera",
    name: "vp-cinematography-camera",
    title: "电影运镜与布光词表",
    category: "camera",
    targetModels: [],
    priorityHint: "P1",
    description:
      "用专业摄影语言规范景别（ECU/CU/MS/Wide）、机位高度、单主运镜轨迹、焦段景深、真实光源与 Kelvin 色温。",
    content: [
      "目标：用精准摄影语法取代模糊机位描写。",
      "1. 景别与机位：明确起始景别（ECU / CU / MCU / MS / Wide）与高度（low angle / eye-level / high angle / overhead），区分 screen-left 与 screen-right（禁止写「人物左手边」）。",
      "2. 机位移动 vs 光学变焦严格区分：Pan/Tilt/Zoom 机位固定仅转动或变焦；Dolly/Truck/Tracking/Crane 是摄影机物理位移，写明起止构图、方向与速度。",
      "3. 焦段与景深：按意图配焦段与光圈（24mm 广角环境张力、35mm 纪实、50mm 自然人眼、85mm 人像浅景深 f/1.8 虚化）。",
      "4. 真实布光与色温：写明场景内可见主光源 + 照射方向 + 光质（硬光/柔光/逆光轮廓 rim light/体积光）+ 色温 K 值（3200K 暖灯 / 5600K 日光 / 8500K 冷夜）。",
    ].join("\n"),
    source: "builtin",
  },
  {
    id: "vp-timeline-pacing",
    name: "vp-timeline-pacing",
    title: "分秒时间轴与节奏编排",
    category: "structure",
    targetModels: [],
    priorityHint: "P1",
    description:
      "按目标视频时长规划清晰的时间轴节拍（0–2s / 2–5s / Hard cut），保证起承转合完整收束。",
    content: [
      "目标：让时间推进可预测，避免前松后赶或中途突变。",
      "1. 时长适配节拍：读取节点当前时长（duration / videoDuration）；4–6 秒推荐单镜一气呵成或两段微推进；8–15 秒用 `0–3s: … 3–6s: …` 编排清晰节拍；多镜头每镜约 2.5 秒。",
      "2. 每拍写全四要素：景别/位置 + 主体动作 + 物理反馈/特效 + 镜头运动或切点（Hard cut / Match cut）。",
      "3. 起止状态闭合：开场初始姿态明确，收尾留 0.5–1 秒稳定落幅，不把关键动作卡在最后一帧。",
    ].join("\n"),
    source: "builtin",
  },
  {
    id: "vp-audio-foley-sync",
    name: "vp-audio-foley-sync",
    title: "原生音画同步与拟音设计",
    category: "audio",
    targetModels: [],
    priorityHint: "P2",
    description:
      "为支持原生有声的模型补充环境声底、动作拟音与简短带引号台词，无声需求时显式关闭杂音。",
    content: [
      "目标：依据节点 audio 开关与题材配置清晰的声景指令。",
      "1. 声画分层：1 条环境底噪（如雨声/风洞/咖啡馆低语）+ 1–2 条关键动作拟音（靴底踩碎积雪、玻璃轻碰、金属机械咔哒锁死）。",
      "2. 对白与口型：仅在需要说话时写台词，必须用引号标明说话人与短句（约 2.5s 说完 1 句，≤6–10 字），前后留白；不需要对话时明确写 `no dialogue, no background music` 防幻觉。",
      "3. 若节点关闭了音频生成（audio=false），不要堆砌纯音效词占用视觉权重。",
    ].join("\n"),
    source: "builtin",
  },
  {
    id: "vp-consistency-anchor",
    name: "vp-consistency-anchor",
    title: "跨镜角色与参考图锚定",
    category: "consistency",
    targetModels: [],
    priorityHint: "P0",
    description:
      "规范多图/视频/音频参考映射（@Image1 / Picture 1）与「锁什么、不继承什么」边界，固定角色五官服饰与空间拓扑。",
    content: [
      "目标：防止换脸、服装变形、走廊方向翻转与参考图元素污染。",
      "1. 身份锁（Identity Lock）：核心角色的脸型、发型、年龄感、关键服装饰品须固定表述，避免飘忽同义词。",
      "2. 显式参考分工：有参考图或首尾帧时，明确标注各自职责（例如「图片1仅锁定人物面部与外套；图片2仅锁定室内布局；视频1仅参考步伐节奏，不继承其人物与光线」）。",
      "3. 空间拓扑锁：写清门、窗、桌椅、光源相对画面的左右与前后位置，防止镜头微转后空间穿帮。",
      "4. 排除不在场元素：参考图中出现但本镜不应入画的物体，显式写出避免出现。",
    ].join("\n"),
    source: "builtin",
  },
  {
    id: "vp-model-minimax-h3",
    name: "vp-model-minimax-h3",
    title: "MiniMax H3 / Hailuo 专属适配",
    category: "model",
    targetModels: ["video_gen", "minimax-h3"],
    priorityHint: "P0",
    description:
      "适配 MiniMax H3 / Hailuo 的高动态动词、括号运镜指令（[Dolly in] / [Pan left]）、FL2VA 首尾帧与动态静图闭合规则。",
    content: [
      "目标：针对 MiniMax H3（video_gen，支持 fl2va / r2v）最大化出片稳定性与运动表现。",
      "1. 动能与括号指令：Hailuo / H3 对强动词及括号镜头标记响应极佳（如 `[Slow dolly in]`、`[Pan left]`、`[Tracking shot]`），主体动作宜紧凑有力，避免拖沓静态描写。",
      "2. FL2VA（首尾帧）模式：两端已由图像锚定外观与构图时，正文重点写「两帧之间的运动路径与变化过程」，禁止重复改写与首尾帧矛盾的服装或景别。",
      "3. 动态静图/无缝循环场景：若意图让静图微动循环，只让风、发丝、水流、光斑、衣角等介质小幅运动并强调「曝光恒定、主体五官手指锁死、结尾顺滑回到起始位置」。",
      "4. R2V 多参考模式：严格只描述已连入参考槽位的主体/动作，语言凝练直给，减少多余抽象修饰。",
    ].join("\n"),
    source: "builtin",
  },
  {
    id: "vp-model-happywan",
    name: "vp-model-happywan",
    title: "千问 HappyWan / Wan 专属适配",
    category: "model",
    targetModels: ["happywan", "wan", "proc_video"],
    priorityHint: "P0",
    description:
      "按 Wan / HappyWan 口径前置摄影标签（≤4个）、强化连续空间几何运镜与背景微动，适配 reference / edit / extend 模式。",
    content: [
      "目标：适配阿里千问 HappyWan（Wan 系 MoE 架构）与云端 proc_video 节点。",
      "1. 前置摄影标签：开头优先放 2–4 个核心技术标签（如「低角度、中近景、50mm 浅景深、3200K 暖侧逆光」），随后按时间顺序展开单一清晰主动作。",
      "2. 连续物理与环境微动：Wan 对物理光影与空间连续性敏感，必须补一处轻微环境动态（雨丝、尘埃、树影或反射光波），抑制纯静态背景的纹理漂移。",
      "3. 模式匹配：",
      "   - `reference` 多参考：明确多路图/音/视频各自控制维度；",
      "   - `edit` 编辑模式：聚焦需要修改的局部，并声明「保持原视频其余构图、光影与节奏不变」；",
      "   - `extend` 续写模式：从上一镜末尾动态自然延续动作与镜头；",
      "   - `shot_type=multi` 多镜分镜：按镜号或 `0–3s / 3–6s` 给出硬切点与每镜画面。",
      "4. Avoid 反向词移入 node.negativePrompt（若适用），不在正文中堆砌模糊形容词。",
    ].join("\n"),
    source: "builtin",
  },
  {
    id: "vp-model-kling",
    name: "vp-model-kling",
    title: "可灵 AI（Kling 4.5 / 4.0）专属适配",
    category: "model",
    targetModels: ["kling", "kling-video", "proc_video"],
    priorityHint: "P0",
    description:
      "按可灵 Kling 4.5 / 4.0 口径强化主运镜控制、首尾帧平滑衔接、多模态参考一致性与原生音画提示词。",
    content: [
      "目标：适配可灵 AI（Kling 4.5 Preview / Kling 4.0 / Kling 4.0 Flash）与云端 proc_video 节点。",
      "1. 单一清晰主运镜与时序：5 秒短镜聚焦一个主要镜头运动（推/拉/摇/移/环绕），10–30 秒长镜按 `0–3s / 3–8s / …` 分拍组织，保证动作完整落幅。",
      "2. 图生视频与首尾帧：已接首帧/尾帧图时，不要重复描写首帧已有静态外观，重点描写从首帧到尾帧之间的物理运动轨迹、微表情、衣料/光影动态。",
      "3. 多模态全能参考（omni_ref_video）：清晰指代主体与参考角色，保持各参考图/视频间色调、透视与运动节奏一致。",
      "4. 音画协同：需要原生声效或对白时，直接在提示词中用精确声音/语气描写驱动（避免同时要求相互矛盾的保留原声与全新配音）。",
    ].join("\n"),
    source: "builtin",
  },
  {
    id: "vp-model-magi2-seedance",
    name: "vp-model-magi2-seedance",
    title: "MAGI-2 / Seedance 电影分镜适配",
    category: "model",
    targetModels: ["magi-2", "seedance", "proc_video"],
    priorityHint: "P0",
    description:
      "用结构化开场形态声明 + 模块化 SCELA 分块 + 正向硬锁（POSITIVE LOCKS）发挥 MAGI-2（最高30s/原生音画）的电影叙事力。",
    content: [
      "目标：适配 MAGI-2（Native V2 / Ark 首尾帧，4–30s，固定 1080p）与 Seedance 风格叙事。",
      "1. 首句形态声明：开头第一句必须明确镜头形态，例如「连续一镜到底（Single continuous shot），不切镜」或「多镜头电影蒙太奇（Multi-shot cinematic sequence），快节奏硬切」，防止模型误判剪碎或死板不切。",
      "2. SCELA 结构化分块：按「[主体与动作] + [镜头语言] + [光影色彩] + [物理反馈/氛围] + [原生声音]」分段组织，30 秒内按约 2.5–4 秒一个动作 beat 写时间轴。",
      "3. 正向约束替代否定：少写「不要出现」，改用正面锁定语句（例如「画面中仅此两人，无路人入画」「写实皮肤纹理与真实胶片颗粒，绝非 3D CG 质感」）。",
      "4. 充分利用原生音频（videoAudio）：在音轨意图句中明确环境音、拟音与短对白。",
    ].join("\n"),
    source: "builtin",
  },
  {
    id: "vp-negative-guardrails",
    name: "vp-negative-guardrails",
    title: "去 AI 味与正向防崩约束",
    category: "qc",
    targetModels: [],
    priorityHint: "P1",
    description:
      "清理空洞 AI 套话、多指/五官融化/频闪风险句式，把无效否定词转写为可控的正向物理约束。",
    content: [
      "目标：消除「塑料感 CG 味」与常见生成崩坏诱因。",
      "1. 清洗空泛词汇：删改「完美双手 perfect hands」「绝美惊艳」「极致细腻」等无效安慰词。",
      "2. 风险动作收敛：如涉及快速手部细活或远景群像，建议调整景别或让手部有明确握持支点（插兜、握杯、扶栏杆）以防六指畸变。",
      "3. 抑制亮度泵动与塑料皮肤：需要写实人像时建议补写真实光源衰减、轻微皮肤纹理与自然暗部噪点；防闪烁用「恒定光照与稳定影调」。",
      "4. 过载瘦身：若单镜塞入超过 6 个互相抢注意力的背景物体，建议删繁就简保留视觉焦点。",
    ].join("\n"),
    source: "builtin",
  },
];

function skillsDir(dataDir) {
  return path.join(String(dataDir || ""), SKILLS_DIR);
}

function userSkillsPath(dataDir) {
  return path.join(skillsDir(dataDir), USER_SKILLS_FILE);
}

function prefsPath(dataDir) {
  return path.join(skillsDir(dataDir), PREFS_FILE);
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : fallback;
  } catch (_) {
    return fallback;
  }
}

function writeJsonAtomic(filePath, obj) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = filePath + ".tmp-" + process.pid + "-" + Date.now();
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), "utf8");
  try {
    fs.renameSync(tmp, filePath);
  } catch (err) {
    try {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
      fs.renameSync(tmp, filePath);
    } catch (err2) {
      try {
        if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
      } catch (_) {}
      throw err2;
    }
  }
}

function cleanString(v, maxLen) {
  const s = String(v == null ? "" : v).trim();
  return maxLen && s.length > maxLen ? s.slice(0, maxLen) : s;
}

function normTargetModels(v) {
  if (Array.isArray(v)) {
    return v
      .map((x) => String(x == null ? "" : x).trim())
      .filter(Boolean)
      .slice(0, 16);
  }
  if (typeof v === "string" && v.trim()) {
    return v
      .split(/[,，\s]+/)
      .map((x) => x.trim())
      .filter(Boolean)
      .slice(0, 16);
  }
  return [];
}

function normUserSkill(raw, existingId) {
  const r = raw && typeof raw === "object" ? raw : {};
  const title = cleanString(r.title || r.name, 80);
  const content = cleanString(r.content || r.prompt || r.rules, 16000);
  if (!title) return { error: "Skill 名称不能为空" };
  if (!content) return { error: "Skill 提示词规则正文不能为空" };
  let id = cleanString(r.id || existingId, 64).replace(/[^a-zA-Z0-9_-]/g, "");
  if (!id || id.startsWith("vp-") || id.startsWith("mtnode:")) {
    id = "user_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6);
  }
  const catRaw = cleanString(r.category || "custom", 24).toLowerCase();
  const category = VALID_CATEGORIES.has(catRaw) ? catRaw : "custom";
  const prioRaw = cleanString(r.priorityHint || "P1", 8).toUpperCase();
  const priorityHint = /^(P0|P1|P2|P3)$/.test(prioRaw) ? prioRaw : "P1";
  const now = Date.now();
  return {
    skill: {
      id,
      name: cleanString(r.name || id, 64),
      title,
      category,
      targetModels: normTargetModels(r.targetModels),
      priorityHint,
      description: cleanString(r.description, 240) || content.split(/\r?\n/)[0].slice(0, 120),
      content,
      source: "user",
      createdAt: Number(r.createdAt) || now,
      updatedAt: now,
    },
  };
}

/** 解析 SKILL.md 头部 YAML front matter，返回 { meta, body } */
function parseFrontmatter(mdText) {
  const src = String(mdText || "").replace(/\r\n/g, "\n");
  const m = src.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) return { meta: {}, body: src.trim() };
  const meta = {};
  for (const line of m[1].split("\n")) {
    const kv = line.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.*)$/);
    if (!kv) continue;
    let val = kv[2].trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    meta[kv[1].trim()] = val;
  }
  return { meta, body: m[2].trim() };
}

function collectSkillFiles(dir, out, depth) {
  if (depth > 4) return;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (_) {
    return;
  }
  for (const ent of entries) {
    if (!ent) continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      collectSkillFiles(full, out, depth + 1);
    } else if (ent.isFile() && ent.name === "SKILL.md") {
      out.push(full);
    }
  }
}

/** 扫描仓库/安装包自带 mtnode-agent-skills/{video,film/prompt,film/storyboard} 下的 SKILL.md */
function scanMtnodeBuiltinSkills(appRoot) {
  const root = String(appRoot || "");
  if (!root) return [];
  const subdirs = [
    { rel: path.join("mtnode-agent-skills", "video"), category: "model", models: ["video_gen", "minimax-h3"] },
    { rel: path.join("mtnode-agent-skills", "film", "prompt"), category: "prompt", models: [] },
    { rel: path.join("mtnode-agent-skills", "film", "storyboard"), category: "structure", models: [] },
  ];
  const out = [];
  const seen = new Set();
  for (const sub of subdirs) {
    const base = path.join(root, sub.rel);
    const files = [];
    collectSkillFiles(base, files, 0);
    files.sort();
    for (const f of files) {
      try {
        const raw = fs.readFileSync(f, "utf8");
        const { meta, body } = parseFrontmatter(raw);
        const name = cleanString(meta.name || path.basename(path.dirname(f)), 80);
        if (!name || seen.has(name)) continue;
        seen.add(name);
        const title = cleanString(meta.title || name, 80);
        const desc = cleanString(meta.description, 260);
        const clippedBody =
          body.length > MAX_BUILTIN_BODY_CHARS
            ? body.slice(0, MAX_BUILTIN_BODY_CHARS) + "\n…（更多细节见内置技能文档）"
            : body;
        out.push({
          id: "mtnode:" + name,
          name,
          title,
          category: sub.category,
          targetModels: sub.models.slice(),
          priorityHint: "P1",
          description: desc || clippedBody.split(/\n/)[0].slice(0, 120),
          content: clippedBody,
          source: "mtnode-builtin",
          skillPath: f,
        });
      } catch (_) {}
    }
  }
  return out;
}

function readPrefs(dataDir) {
  const raw = readJsonSafe(prefsPath(dataDir), {});
  const disabled =
    raw && raw.disabled && typeof raw.disabled === "object" && !Array.isArray(raw.disabled)
      ? raw.disabled
      : {};
  return { format: PREFS_FORMAT, disabled };
}

function readUserSkills(dataDir) {
  if (!dataDir) return [];
  const raw = readJsonSafe(userSkillsPath(dataDir), {});
  const list = Array.isArray(raw && raw.skills) ? raw.skills : [];
  const out = [];
  const seen = new Set();
  for (const item of list) {
    const res = normUserSkill(item, item && item.id);
    if (!res.skill || seen.has(res.skill.id)) continue;
    seen.add(res.skill.id);
    out.push(res.skill);
  }
  return out;
}

function writeUserSkills(dataDir, list) {
  writeJsonAtomic(userSkillsPath(dataDir), {
    format: USER_FORMAT,
    updatedAt: Date.now(),
    skills: list,
  });
}

function writePrefs(dataDir, prefs) {
  writeJsonAtomic(prefsPath(dataDir), {
    format: PREFS_FORMAT,
    updatedAt: Date.now(),
    disabled: prefs && prefs.disabled ? prefs.disabled : {},
  });
}

function listSkills(opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  const dataDir = String(o.dataDir || "");
  const appRoot = String(o.appRoot || __dirname);
  const prefs = dataDir ? readPrefs(dataDir) : { disabled: {} };
  const disabledMap = prefs.disabled || {};

  const builtins = BUILTIN_VIDEO_PROMPT_SKILLS.map((s) => Object.assign({}, s));
  const mtnodeBuiltins = scanMtnodeBuiltinSkills(appRoot);
  const users = readUserSkills(dataDir);

  const combined = [...builtins, ...mtnodeBuiltins, ...users].map((s) =>
    Object.assign({}, s, {
      enabled: !disabledMap[s.id],
    }),
  );

  return {
    ok: true,
    skills: combined,
    dataDir,
    userFile: dataDir ? userSkillsPath(dataDir) : "",
    prefsFile: dataDir ? prefsPath(dataDir) : "",
  };
}

function saveUserSkill(dataDir, skillInput) {
  if (!dataDir) return { ok: false, error: "缺少用户数据目录 dataDir" };
  const list = readUserSkills(dataDir);
  const wantId = skillInput && skillInput.id ? cleanString(skillInput.id, 64) : "";
  const idx = wantId ? list.findIndex((x) => x.id === wantId) : -1;
  if (wantId && (wantId.startsWith("vp-") || wantId.startsWith("mtnode:"))) {
    return { ok: false, error: "内置 Skill 为只读，请使用「复制为自定义」创建个人版本" };
  }
  const existing = idx >= 0 ? list[idx] : null;
  const res = normUserSkill(
    existing ? Object.assign({}, existing, skillInput) : skillInput,
    existing ? existing.id : undefined,
  );
  if (res.error) return { ok: false, error: res.error };
  if (idx >= 0) list[idx] = res.skill;
  else list.push(res.skill);
  writeUserSkills(dataDir, list);
  const prefs = readPrefs(dataDir);
  const saved = Object.assign({}, res.skill, { enabled: !prefs.disabled[res.skill.id] });
  return { ok: true, skill: saved };
}

function deleteUserSkill(dataDir, skillId) {
  if (!dataDir) return { ok: false, error: "缺少用户数据目录 dataDir" };
  const id = cleanString(skillId, 80);
  if (!id) return { ok: false, error: "缺少 Skill id" };
  if (id.startsWith("vp-") || id.startsWith("mtnode:")) {
    return { ok: false, error: "内置 Skill 不可删除，可在列表里关闭启用开关" };
  }
  const list = readUserSkills(dataDir);
  const next = list.filter((x) => x.id !== id);
  if (next.length === list.length) {
    return { ok: false, error: "未找到指定的自定义 Skill" };
  }
  writeUserSkills(dataDir, next);
  const prefs = readPrefs(dataDir);
  if (prefs.disabled && Object.prototype.hasOwnProperty.call(prefs.disabled, id)) {
    delete prefs.disabled[id];
    writePrefs(dataDir, prefs);
  }
  return { ok: true, id };
}

function toggleSkill(dataDir, skillId, enabled) {
  if (!dataDir) return { ok: false, error: "缺少用户数据目录 dataDir" };
  const id = cleanString(skillId, 120);
  if (!id) return { ok: false, error: "缺少 Skill id" };
  const prefs = readPrefs(dataDir);
  const on = !!enabled;
  if (on) delete prefs.disabled[id];
  else prefs.disabled[id] = true;
  writePrefs(dataDir, prefs);
  return { ok: true, id, enabled: on };
}

function importUserSkills(dataDir, skillsArray) {
  if (!dataDir) return { ok: false, error: "缺少用户数据目录 dataDir" };
  const incoming = Array.isArray(skillsArray) ? skillsArray : [];
  if (!incoming.length) return { ok: false, error: "导入列表为空" };
  const list = readUserSkills(dataDir);
  let added = 0;
  let updated = 0;
  let skipped = 0;
  for (const item of incoming) {
    const res = normUserSkill(item, item && item.id);
    if (res.error || !res.skill) {
      skipped++;
      continue;
    }
    const idx = list.findIndex((x) => x.id === res.skill.id);
    if (idx >= 0) {
      list[idx] = Object.assign({}, list[idx], res.skill, {
        createdAt: list[idx].createdAt || res.skill.createdAt,
      });
      updated++;
    } else {
      list.push(res.skill);
      added++;
    }
  }
  writeUserSkills(dataDir, list);
  return { ok: true, added, updated, skipped };
}

function resetPrefs(dataDir) {
  if (!dataDir) return { ok: false, error: "缺少用户数据目录 dataDir" };
  writePrefs(dataDir, { format: PREFS_FORMAT, disabled: {} });
  return { ok: true };
}

/* ── 发现画布目录与父目录中的「总设定集 / 全局规则类文档」────────────────────
   目的：往往一个画布仅对应一个分镜/场景，但项目根目录（父目录）或当前工作目录下
   常放有总设定集、世界观、角色圣经、全局风格规范等文档；增强提示词前自动扫描
   并交给 Agent 参考，避免与整篇作品设定脱节。 */
const GDOC_EXTS = new Set([".md", ".txt", ".json", ".yaml", ".yml"]);
const GDOC_SUBDIRS = new Set([
  "docs",
  "doc",
  "bible",
  "design",
  "rules",
  "notes",
  "设定",
  "设定集",
  "世界观",
  "剧本",
  "文档",
  "总设定",
  "美术",
]);
const GDOC_SKIP_DIRS = new Set(["node_modules", ".git", "dist", "dist_check", "assets", ".cache", "out"]);
const GDOC_SKIP_FILES = new Set([
  "package.json",
  "package-lock.json",
  "pnpm-lock.yaml",
  "tsconfig.json",
  "build.json",
  "user-skills.json",
  "prefs.json",
]);
const GDOC_HIGH_KEYS = [
  "总设定",
  "设定集",
  "世界观",
  "风格圣经",
  "全局规则",
  "总纲",
  "美术设定",
  "角色设定",
  "series-bible",
  "style-bible",
  "world-bible",
  "global-rules",
  "bible",
  "canon",
  "lore",
  "manifest.json",
];
const GDOC_MED_KEYS = [
  "设定",
  "角色",
  "人物",
  "场景",
  "风格",
  "规范",
  "规则",
  "大纲",
  "剧本",
  "character",
  "setting",
  "style",
  "rules",
  "guide",
  "spec",
  "outline",
  "script",
  "readme",
];

function scoreGlobalDocPath(relOrName) {
  const low = String(relOrName || "").toLowerCase();
  const base = path.basename(low);
  if (GDOC_SKIP_FILES.has(base) || /^wf[_-].*\.json$/i.test(base)) return 0;
  let sc = 0;
  for (const k of GDOC_HIGH_KEYS) {
    if (low.includes(k.toLowerCase())) sc += 10;
  }
  if (!sc) {
    for (const k of GDOC_MED_KEYS) {
      if (low.includes(k.toLowerCase())) sc += 5;
    }
  }
  return sc;
}

function collectGlobalDocCandidatesFromRoot(rootDir, scope, scopeLabel, out, seenAbs) {
  if (!rootDir) return;
  let stRoot;
  try {
    stRoot = fs.statSync(rootDir);
  } catch (_) {
    return;
  }
  if (!stRoot.isDirectory()) return;

  const visitDir = (dir, depth, relPrefix) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (_) {
      return;
    }
    for (const ent of entries) {
      if (!ent || !ent.name || ent.name.startsWith(".")) continue;
      const full = path.join(dir, ent.name);
      const rel = relPrefix ? relPrefix + "/" + ent.name : ent.name;
      if (ent.isDirectory()) {
        if (depth === 0 && !GDOC_SKIP_DIRS.has(ent.name.toLowerCase()) && GDOC_SUBDIRS.has(ent.name.toLowerCase())) {
          visitDir(full, 1, rel);
        }
        continue;
      }
      if (!ent.isFile()) continue;
      const ext = path.extname(ent.name).toLowerCase();
      if (!GDOC_EXTS.has(ext)) continue;
      let abs;
      try {
        abs = path.resolve(full);
      } catch (_) {
        abs = full;
      }
      if (seenAbs.has(abs)) continue;
      const sc = scoreGlobalDocPath(rel);
      if (sc <= 0) continue;
      try {
        const fst = fs.statSync(abs);
        if (!fst.isFile() || fst.size <= 0 || fst.size > 512 * 1024) continue;
        const raw = fs.readFileSync(abs, "utf8");
        const clean = String(raw || "").replace(/\r\n/g, "\n").trim();
        if (!clean) continue;
        seenAbs.add(abs);
        const excerpt =
          clean.length > 1800 ? clean.slice(0, 1800) + "\n…（已截断，全文共 " + clean.length + " 字）" : clean;
        out.push({
          id: scope + ":" + rel,
          name: ent.name,
          relPath: rel,
          absPath: abs,
          scope,
          scopeLabel,
          score: sc,
          chars: clean.length,
          excerpt,
          enabled: true,
        });
      } catch (_) {}
    }
  };

  visitDir(rootDir, 0, "");
}

function discoverGlobalDocs(opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  const ws = String(o.workspaceDir || "").trim();
  if (!ws) return { ok: true, docs: [], scannedDirs: [] };
  let curDir;
  try {
    curDir = path.resolve(ws);
    if (!fs.existsSync(curDir) || !fs.statSync(curDir).isDirectory()) {
      return { ok: true, docs: [], scannedDirs: [] };
    }
  } catch (_) {
    return { ok: true, docs: [], scannedDirs: [] };
  }
  const parentDir = path.dirname(curDir);
  const scannedDirs = [curDir];
  const seenAbs = new Set();
  const found = [];

  collectGlobalDocCandidatesFromRoot(curDir, "current", "画布目录", found, seenAbs);
  if (parentDir && parentDir !== curDir) {
    scannedDirs.push(parentDir);
    collectGlobalDocCandidatesFromRoot(parentDir, "parent", "父目录", found, seenAbs);
  }

  found.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.scope !== b.scope) return a.scope === "parent" ? -1 : 1;
    return a.relPath.localeCompare(b.relPath);
  });

  const docs = [];
  let totalChars = 0;
  for (const d of found) {
    if (docs.length >= 6 || totalChars >= 7500) break;
    docs.push(d);
    totalChars += d.excerpt.length;
  }
  return { ok: true, docs, scannedDirs };
}

module.exports = {
  BUILTIN_VIDEO_PROMPT_SKILLS,
  SKILLS_DIR,
  USER_SKILLS_FILE,
  PREFS_FILE,
  userSkillsPath,
  prefsPath,
  parseFrontmatter,
  scanMtnodeBuiltinSkills,
  listSkills,
  saveUserSkill,
  deleteUserSkill,
  toggleSkill,
  importUserSkills,
  resetPrefs,
  discoverGlobalDocs,
};
