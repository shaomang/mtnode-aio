"use strict";

/**
 * video-prompt-skills-store.js
 * ─────────────────────────────────────────────────────────────────────────────
 * 视频提示词自检 Skill 持久化存储与精选/用户两层汇总：
 *   1) 内置精简 9 项高信号「关注点提醒」Skill（5 通用 + 4 特定模型），
 *      不教条、不设模板、不限制前沿模型发挥，只提醒容易忽略的盲点；
 *   2) 用户自定义 Skill 与启停偏好永久落盘到 `%APPDATA%/pipeline-console/video-prompt-skills/`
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

/* ── 内置高信号「关注点提醒」自检 Skill（5 通用 + 4 特定模型）────────────────── */
const BUILTIN_VIDEO_PROMPT_SKILLS = [
  {
    id: "vp-logic-consistency-check",
    name: "vp-logic-consistency-check",
    title: "时空物理与逻辑自洽",
    category: "logic",
    targetModels: [],
    priorityHint: "P0",
    description: "留意是否存在时段/光源矛盾、相互打架的运镜意图，或违背物理常识的动作跳跃。",
    content: [
      "关注点（仅在发现真实冲突时提醒，勿强行改写正常创意）：",
      "- 光照与时段、室内外环境是否前后自洽（例如夜景无来由出现正午日光斑）。",
      "- 同一镜内是否存在明显互斥的运动要求（如同时要求绝对静止与剧烈甩镜）。",
      "- 若已提供首帧/尾帧或参考图，文字是否提出了与其构图或外观明显冲突的要求。",
    ].join("\n"),
    source: "builtin",
  },
  {
    id: "vp-consistency-anchor",
    name: "vp-consistency-anchor",
    title: "主体与参考素材对齐",
    category: "consistency",
    targetModels: [],
    priorityHint: "P0",
    description: "留意多参考图/视频/音频的指代是否清晰，避免角色或场景要素归属混淆。",
    content: [
      "关注点：",
      "- 文中 `@引用` 与实际连入的参考素材职责是否清晰、没有张冠李戴。",
      "- 多主体同框时，动作、表情与服饰描述能否让模型明确区分各自分属谁。",
      "- 保留所有有效的 `@引用` 标记，不要无故删改。",
    ].join("\n"),
    source: "builtin",
  },
  {
    id: "vp-timeline-pacing",
    name: "vp-timeline-pacing",
    title: "时长容量与节奏留白",
    category: "structure",
    targetModels: [],
    priorityHint: "P1",
    description: "对照目标时长，留意动作密度是否过满导致赶拍或截断，以及结尾是否有落幅空间。",
    content: [
      "关注点：",
      "- 对照节点/片段目标时长：是否塞入了过多连环动作或转场，容易导致动作匆忙或中途截断。",
      "- 关键动作的起止状态是否交代清楚，避免悬空戛然而止。",
      "- 若用户偏好自然叙述而非时间戳，尊重其写法，不必强行套用分秒格式。",
    ].join("\n"),
    source: "builtin",
  },
  {
    id: "vp-audio-foley-sync",
    name: "vp-audio-foley-sync",
    title: "声音意图与负面制约",
    category: "audio",
    targetModels: [],
    priorityHint: "P1",
    description: "原生有声默认开启；留意是否表达清楚了所需的声音氛围，以及无需旁白/配乐时的制约。",
    content: [
      "关注点：",
      "- 当前视频生成默认开启原生声音。",
      "- 如果本镜需要静谧感或不能出现解说/背景配乐，留意提示词或反向提示词中是否已明确制约（如无旁白、无BGM）。",
      "- 如果有台词或标志性拟音，留意是否简短清晰、与当前时长匹配。",
    ].join("\n"),
    source: "builtin",
  },
  {
    id: "vp-visual-clarity",
    name: "vp-visual-clarity",
    title: "视觉可感知性与焦点",
    category: "detail",
    targetModels: [],
    priorityHint: "P2",
    description: "留意是否存在过于抽象、难以被镜头观察到的表述，帮助聚焦最关键的画面变化。",
    content: [
      "关注点：",
      "- 核心情绪或氛围是否至少有一处可感知的视觉/动作/光影线索承载，而非纯抽象概念。",
      "- 是否有堆叠过多无关元素分散画面焦点的情况。",
      "- 不要用生硬词表替换用户的自然文风，只在确实歧义或空洞时做轻量提醒。",
    ].join("\n"),
    source: "builtin",
  },
  {
    id: "vp-model-kling",
    name: "vp-model-kling",
    title: "可灵 Kling 关注点",
    category: "model",
    targetModels: ["kling", "kling-video", "proc_video"],
    priorityHint: "P0",
    description: "针对可灵系列，留意主运镜是否清晰、首尾帧过渡是否合理、原声保留意图是否冲突。",
    content: [
      "关注点（可灵 Kling）：",
      "- 主运动意图清晰度：一镜内尽量有清晰主轴，避免互搏的复合运镜描述。",
      "- 图生/首尾帧模式：重点聚焦帧间运动变化与物理衔接，避免重复改写首帧已有的静态外观。",
      "- 声音策略：留意「保留参考视频原声」与正文新配音/音效要求之间是否存在冲突。",
    ].join("\n"),
    source: "builtin",
  },
  {
    id: "vp-model-happywan",
    name: "vp-model-happywan",
    title: "千问 HappyWan / Wan 关注点",
    category: "model",
    targetModels: ["happywan", "wan", "proc_video"],
    priorityHint: "P0",
    description: "针对 HappyWan / Wan，留意任务模式对齐、空间连续性微动与反向词归位。",
    content: [
      "关注点（HappyWan / Wan）：",
      "- 若处于 edit / extend / reference 等不同任务模式，提示词是否与该模式语义一致。",
      "- 纯静态画面易产生纹理微漂，留意是否需要一处自然的轻微环境动态。",
      "- 明确不想出现的元素（含声音制约）更适合放进 negativePrompt，减少正文负向堆叠。",
    ].join("\n"),
    source: "builtin",
  },
  {
    id: "vp-model-seedance",
    name: "vp-model-seedance",
    title: "即梦 Seedance / MAGI-2 关注点",
    category: "model",
    targetModels: ["seedance", "magi-2", "jimeng", "proc_video"],
    priorityHint: "P0",
    description: "针对 Seedance / MAGI-2，留意单镜/多镜意图声明与长时长内的叙事节奏推进。",
    content: [
      "关注点（Seedance / MAGI-2）：",
      "- 涉及长时长（10–30s）时，留意是希望「一镜到底」还是「多镜切换」，避免歧义导致误切或死板。",
      "- 留意画面、动作与原生声音意图是否相互配合。",
      "- 少用冗长禁止清单，关键约束尽量正面表达清晰。",
    ].join("\n"),
    source: "builtin",
  },
  {
    id: "vp-model-minimax-h3",
    name: "vp-model-minimax-h3",
    title: "MiniMax H3 / Hailuo 关注点",
    category: "model",
    targetModels: ["video_gen", "minimax-h3"],
    priorityHint: "P0",
    description: "针对 MiniMax H3 / Hailuo，留意 FL2VA 首尾帧衔接、R2V 参考边界与动作自然闭合。",
    content: [
      "关注点（MiniMax H3 / Hailuo）：",
      "- FL2VA（首尾帧）模式下，重点描述两帧间的变化路径，避免与两端图像外观冲突。",
      "- 若目标为微动循环/动态静图，留意是否保持曝光稳定并在结尾自然回归起始状态。",
      "- R2V 模式下，确认正文只依赖实际接入的参考槽位，避免悬空指代。",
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
  const prefs = dataDir ? readPrefs(dataDir) : { disabled: {} };
  const disabledMap = prefs.disabled || {};

  // 右侧自检 Skill 列表仅保留精选高信号关注点 + 用户自定义，不再注入冗余通用教程
  const builtins = BUILTIN_VIDEO_PROMPT_SKILLS.map((s) => Object.assign({}, s));
  const users = readUserSkills(dataDir);

  const combined = [...builtins, ...users].map((s) =>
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
