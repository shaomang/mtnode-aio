(function (root, factory) {
  "use strict";
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.MTDirectorCore = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  /* ── 1. 标准字典（镜头语言 / 状态 / 模板 / 模式）─────────────────────────── */
  const SHOT_SIZES = [
    { id: "els", label: "大远景", short: "大远", en: "extreme wide shot" },
    { id: "ls", label: "远景", short: "远", en: "wide shot" },
    { id: "fs", label: "全景", short: "全", en: "full shot" },
    { id: "ms", label: "中景", short: "中", en: "medium shot" },
    { id: "mcu", label: "中近景", short: "中近", en: "medium close-up" },
    { id: "cu", label: "近景", short: "近", en: "close-up" },
    { id: "ecu", label: "特写", short: "特写", en: "extreme close-up" },
    { id: "ots", label: "过肩", short: "过肩", en: "over-the-shoulder shot" },
    { id: "pov", label: "主观", short: "主观", en: "POV shot" },
  ];

  const CAMERA_MOVES = [
    { id: "static", label: "静止", en: "locked-off static camera" },
    { id: "push_in", label: "缓推 Push-in", en: "slow smooth dolly push-in" },
    { id: "pull_out", label: "拉远 Pull-out", en: "slow dolly pull-out" },
    { id: "rapid_pull", label: "急速拉远", en: "dramatic fast zoom pull-out" },
    { id: "aerial_push", label: "航拍缓推", en: "aerial drone slow push-in" },
    { id: "pan", label: "摇镜 Pan", en: "smooth horizontal pan" },
    { id: "track", label: "跟拍 Tracking", en: "cinematic tracking follow shot" },
    { id: "orbit", label: "环绕 Orbit", en: "smooth 180-degree orbit camera movement" },
    { id: "whip", label: "甩镜 Whip Pan", en: "fast whip pan transition" },
    { id: "handheld", label: "手持 Handheld", en: "subtle organic handheld camera" },
    { id: "crane_up", label: "升镜 Crane Up", en: "rising crane shot" },
  ];

  const CAMERA_ANGLES = ["平视", "低机位仰拍", "高机位俯拍", "鸟瞰", "荷兰角斜拍"];
  const FOCAL_LENGTHS = ["16mm", "24mm", "35mm", "50mm", "85mm", "135mm"];
  const LIGHTING_PRESETS = [
    "自然柔和日光",
    "黄金时刻逆光",
    "霓虹侧光 · 冷暖对比",
    "低照度伦勃朗光",
    "阴雨天冷调漫射",
    "戏剧性顶光",
    "柔和影棚布光",
  ];

  const SHOT_STATUSES = [
    { id: "todo", label: "待生成", tone: "mu" },
    { id: "queued", label: "排队中", tone: "run" },
    { id: "running", label: "生成中", tone: "run" },
    { id: "review", label: "待审", tone: "wa" },
    { id: "approved", label: "已通过", tone: "ok" },
    { id: "redo", label: "需重做", tone: "er" },
    { id: "archived", label: "已归档", tone: "mu" },
  ];

  const GEN_MODES = [
    { id: "i2v_first", label: "首帧图生视频", kind: "video" },
    { id: "fl2v", label: "首尾帧衔接", kind: "video" },
    { id: "r2v", label: "多参考生视频", kind: "video" },
    { id: "t2v", label: "文生视频", kind: "video" },
    { id: "t2i", label: "文生首帧图", kind: "image" },
    { id: "i2i", label: "图生图精修", kind: "image" },
  ];

  const PROJECT_TEMPLATES = [
    { id: "blank", name: "空白项目", desc: "从零创建场次、角色资产与镜头", aspectRatio: "16:9", fps: 24, resolution: "720p" },
    { id: "short_drama", name: "短剧 / 漫剧", desc: "预置 3 场结构骨架与竖屏/横屏设置，无假数据", aspectRatio: "9:16", fps: 24, resolution: "720p" },
    { id: "tvc_ad", name: "广告 TVC", desc: "预置开场/卖点/落版 3 场骨架", aspectRatio: "16:9", fps: 24, resolution: "1080p" },
    { id: "mv", name: "音乐 MV", desc: "预置主歌/副歌/尾声结构骨架", aspectRatio: "16:9", fps: 24, resolution: "1080p" },
    { id: "talking_head", name: "产品展示 / 口播", desc: "预置口播与演示镜位骨架", aspectRatio: "9:16", fps: 30, resolution: "1080p" },
  ];

  /* ── 2. ID 与工具函数 ───────────────────────────────────────────────────── */
  let _seq = 1;
  function uid(prefix) {
    _seq = (_seq + 1) % 100000;
    return String(prefix || "id") + "_" + Date.now().toString(36) + "_" + _seq.toString(36);
  }

  function round2(n) {
    return Math.round((Number(n) || 0) * 100) / 100;
  }

  function sizeFromAspect(aspectRatio, resolution) {
    const res = String(resolution || "720p").toLowerCase();
    const base = res === "4k" ? 2160 : res === "1080p" ? 1080 : res === "480p" ? 480 : 720;
    if (aspectRatio === "9:16") {
      return { width: Math.round((base * 9) / 16 / 16) * 16, height: Math.round(base / 16) * 16 };
    }
    if (aspectRatio === "1:1") {
      const s = Math.round(base / 16) * 16;
      return { width: s, height: s };
    }
    return { width: Math.round((base * 16) / 9 / 16) * 16, height: Math.round(base / 16) * 16 };
  }

  function shotSizeInfo(idOrLabel) {
    const q = String(idOrLabel || "").trim();
    return SHOT_SIZES.find((s) => s.id === q || s.label === q || s.short === q) || SHOT_SIZES[3];
  }

  function cameraMoveInfo(idOrLabel) {
    const q = String(idOrLabel || "").trim();
    return CAMERA_MOVES.find((m) => m.id === q || m.label === q || m.label.startsWith(q)) || CAMERA_MOVES[0];
  }

  function statusInfo(status) {
    return SHOT_STATUSES.find((s) => s.id === status) || SHOT_STATUSES[0];
  }

  function allShotsInEpisode(ep) {
    const out = [];
    if (!ep || !Array.isArray(ep.scenes)) return out;
    for (const sc of ep.scenes) {
      for (const sh of (sc && sc.shots) || []) {
        out.push({ scene: sc, shot: sh });
      }
    }
    return out;
  }

  function findShot(project, shotId) {
    for (const ep of (project && project.episodes) || []) {
      for (const sc of (ep && ep.scenes) || []) {
        const idx = ((sc && sc.shots) || []).findIndex((s) => s && s.id === shotId);
        if (idx >= 0) return { episode: ep, scene: sc, shot: sc.shots[idx], index: idx };
      }
    }
    return null;
  }

  function selectedTakeOf(shot) {
    if (!shot || !Array.isArray(shot.takes) || !shot.takes.length) return null;
    if (shot.selectedTakeId) {
      const hit = shot.takes.find((t) => t && t.id === shot.selectedTakeId);
      if (hit) return hit;
    }
    return shot.takes.find((t) => t && t.status === "selected") || shot.takes[shot.takes.length - 1];
  }

  function createEmptyShot(over) {
    return Object.assign(
      {
        id: uid("shot"),
        code: "S01",
        order: 1,
        shotSize: "ms",
        cameraMove: "static",
        cameraAngle: "平视",
        focalLength: "50mm",
        lighting: "自然柔和日光",
        durationSec: 4.0,
        visualPrompt: "",
        negativePrompt: "",
        compiledPromptOverride: "",
        dialogue: {
          characterId: "",
          speakerName: "",
          text: "",
          emotion: "平静",
          voiceId: "",
          audioPath: "",
          durationSec: 0,
          transcript: "",
        },
        assetRefs: [],
        continuity: { mode: "none", fromShotId: "", startFramePath: "", endFramePath: "" },
        genConfig: {
          mode: "i2v_first",
          imageEngineId: "",
          videoEngineId: "",
          useCloudImage: false,
          useCloudVideo: false,
          variants: 1,
          seed: -1,
          resolution: "720p",
          autoRoute: true,
        },
        status: "todo",
        selectedTakeId: "",
        takes: [],
        comments: [],
        stale: false,
        costSpent: 0,
      },
      over || {},
    );
  }

  function createStarterProject(templateId, name, opts) {
    const tpl = PROJECT_TEMPLATES.find((t) => t.id === templateId) || PROJECT_TEMPLATES[0];
    const o = opts && typeof opts === "object" ? opts : {};
    const ratio = o.aspectRatio || tpl.aspectRatio || "16:9";
    const fps = Number(o.fps || tpl.fps) || 24;
    const resolution = o.resolution || tpl.resolution || "720p";

    let scenes = [];
    if (tpl.id === "short_drama") {
      scenes = [
        { id: uid("scn"), code: "1-1", title: "开场钩子", location: "", timeOfDay: "夜", intExt: "外", summary: "", shots: [createEmptyShot({ code: "S01", order: 1, shotSize: "els", cameraMove: "push_in" })] },
        { id: uid("scn"), code: "1-2", title: "冲突推进", location: "", timeOfDay: "夜", intExt: "内", summary: "", shots: [createEmptyShot({ code: "S01", order: 1, shotSize: "ms", cameraMove: "static" })] },
        { id: uid("scn"), code: "1-3", title: "反转悬念", location: "", timeOfDay: "夜", intExt: "内", summary: "", shots: [createEmptyShot({ code: "S01", order: 1, shotSize: "cu", cameraMove: "rapid_pull" })] },
      ];
    } else if (tpl.id === "tvc_ad") {
      scenes = [
        { id: uid("scn"), code: "1-1", title: "吸睛开场", location: "", timeOfDay: "日", intExt: "内", summary: "", shots: [createEmptyShot({ code: "S01", order: 1, shotSize: "cu", cameraMove: "push_in", durationSec: 3 })] },
        { id: uid("scn"), code: "1-2", title: "核心卖点", location: "", timeOfDay: "日", intExt: "内", summary: "", shots: [createEmptyShot({ code: "S01", order: 1, shotSize: "ecu", cameraMove: "orbit", durationSec: 4 })] },
        { id: uid("scn"), code: "1-3", title: "品牌落版", location: "", timeOfDay: "日", intExt: "内", summary: "", shots: [createEmptyShot({ code: "S01", order: 1, shotSize: "ms", cameraMove: "static", durationSec: 3 })] },
      ];
    } else if (tpl.id === "mv") {
      scenes = [
        { id: uid("scn"), code: "1-1", title: "主歌情绪", location: "", timeOfDay: "黄昏", intExt: "外", summary: "", shots: [createEmptyShot({ code: "S01", order: 1, shotSize: "ls", cameraMove: "track", durationSec: 5 })] },
        { id: uid("scn"), code: "1-2", title: "副歌爆发", location: "", timeOfDay: "夜", intExt: "外", summary: "", shots: [createEmptyShot({ code: "S01", order: 1, shotSize: "fs", cameraMove: "orbit", durationSec: 4 })] },
      ];
    } else if (tpl.id === "talking_head") {
      scenes = [
        { id: uid("scn"), code: "1-1", title: "口播开场", location: "", timeOfDay: "日", intExt: "内", summary: "", shots: [createEmptyShot({ code: "S01", order: 1, shotSize: "mcu", cameraMove: "static", durationSec: 5 })] },
        { id: uid("scn"), code: "1-2", title: "产品演示", location: "", timeOfDay: "日", intExt: "内", summary: "", shots: [createEmptyShot({ code: "S01", order: 1, shotSize: "ecu", cameraMove: "push_in", durationSec: 4 })] },
      ];
    } else {
      scenes = [
        { id: uid("scn"), code: "1-1", title: "第一场", location: "", timeOfDay: "日", intExt: "外", summary: "", shots: [] },
      ];
    }

    return {
      schema: 2,
      id: uid("proj"),
      name: String(name || "").trim() || "未命名影片",
      template: tpl.id,
      workspaceDir: String(o.workspaceDir || ""),
      look: {
        aspectRatio: ratio,
        resolution,
        fps,
        stylePrompt: "电影级质感，自然光影，画面干净无文字水印",
        negativePrompt: "低清晰度，模糊，水印，文字乱码，肢体畸形，多余手指",
        defaultImageEngineId: "",
        defaultVideoEngineId: "",
      },
      budget: {
        projectLimit: 0,
        episodeLimit: 0,
        singleConfirmThreshold: 0,
        agentSessionLimit: 0,
        onExceed: "confirm",
      },
      mcpPolicy: {
        confirmBatchAbove: 10,
        confirmOverwriteSelected: true,
        enforceConsent: true,
        forbidAssetDelete: true,
      },
      assets: [],
      episodes: [
        {
          id: uid("ep"),
          index: 1,
          title: "第 1 集",
          scriptText: String(o.scriptText || ""),
          scriptVersion: 1,
          scriptLocked: false,
          targetDurationSec: 60,
          beats: [
            { label: "开场", ratio: 1 },
            { label: "发展", ratio: 2 },
            { label: "高潮", ratio: 1 },
            { label: "收束", ratio: 1 },
          ],
          scenes,
          audioMix: {
            ducking: true,
            duckDepthDb: -10,
            targetLufs: -14,
            bgmVolume: 0.6,
            sfxVolume: 0.85,
            voiceVolume: 1.0,
          },
          compliance: {
            explicitBadge: true,
            badgeText: "AI 生成",
            introNotice: false,
            implicitMeta: true,
            c2paNote: true,
          },
          timelineExtra: {
            sfxClips: [],
            bgmClips: [],
          },
        },
      ],
      tasks: [],
      approvals: [],
      auditLog: [],
      cacheIndex: {},
    };
  }

  /* ── 3. @ 资产引用解析、授权检查与提示词编译 ───────────────────────────── */
  function parseAssetHandles(text, assets) {
    const list = Array.isArray(assets) ? assets : [];
    const src = String(text || "");
    const re = /@([^\s@，。！？；：、“”‘’（）()\[\],.;:!?"']+)/g;
    const found = [];
    const seen = new Set();
    let m;
    while ((m = re.exec(src))) {
      const raw = m[1].trim();
      if (!raw) continue;
      const asset = list.find(
        (a) => a && (a.name === raw || a.handle === raw || a.handle === "@" + raw || a.id === raw),
      );
      if (asset && !seen.has(asset.id)) {
        seen.add(asset.id);
        found.push(asset);
      }
    }
    return found;
  }

  function resolveShotAssets(shot, assets) {
    const list = Array.isArray(assets) ? assets : [];
    const map = new Map();
    for (const ref of (shot && shot.assetRefs) || []) {
      if (!ref || !ref.assetId) continue;
      const a = list.find((x) => x && x.id === ref.assetId);
      if (a) map.set(a.id, { asset: a, variant: ref.variant || "" });
    }
    const inline = parseAssetHandles(shot && shot.visualPrompt, list);
    for (const a of inline) {
      if (!map.has(a.id)) map.set(a.id, { asset: a, variant: "" });
    }
    return Array.from(map.values());
  }

  function checkConsentForShot(shot, assets) {
    const resolved = resolveShotAssets(shot, assets);
    const blocked = [];
    for (const item of resolved) {
      const a = item.asset;
      const c = a && a.consent;
      if (!c || !c.required) continue;
      const portraitMissing = !c.portraitOk;
      const voiceMissing =
        a.kind === "character" &&
        shot &&
        shot.dialogue &&
        shot.dialogue.characterId === a.id &&
        shot.dialogue.text &&
        !c.voiceOk;
      if (portraitMissing || voiceMissing) {
        blocked.push({
          assetId: a.id,
          name: a.name,
          reason: portraitMissing ? "缺少肖像授权" : "缺少音色授权",
        });
      }
    }
    if (blocked.length) {
      return {
        ok: false,
        code: "E_CONSENT_MISSING",
        blockedAssets: blocked,
        message: "资产授权缺失：" + blocked.map((b) => "@" + b.name + "(" + b.reason + ")").join("、"),
      };
    }
    return { ok: true, blockedAssets: [] };
  }

  function collectRefImages(shot, assets) {
    const out = [];
    const seen = new Set();
    const push = (p) => {
      const s = String(p || "").trim();
      if (s && !seen.has(s)) {
        seen.add(s);
        out.push(s);
      }
    };
    if (shot && shot.continuity && shot.continuity.startFramePath) {
      push(shot.continuity.startFramePath);
    }
    for (const { asset, variant } of resolveShotAssets(shot, assets)) {
      if (variant && Array.isArray(asset.variants)) {
        const v = asset.variants.find((x) => x && (x.name === variant || x.id === variant));
        if (v && v.image) push(v.image);
      }
      if (asset.turnaround && asset.turnaround.front) push(asset.turnaround.front);
      if (Array.isArray(asset.refImages)) asset.refImages.forEach(push);
    }
    return out;
  }

  function compileShotPrompt(shot, project, targetDialect) {
    const p = project || {};
    const look = p.look || {};
    const assets = Array.isArray(p.assets) ? p.assets : [];
    const sz = shotSizeInfo(shot && shot.shotSize);
    const mv = cameraMoveInfo(shot && shot.cameraMove);
    const resolved = resolveShotAssets(shot, assets);
    const dialect = String(targetDialect || "generic").toLowerCase();

    const override = String((shot && shot.compiledPromptOverride) || "").trim();
    const negParts = [];
    if (look.negativePrompt) negParts.push(look.negativePrompt);
    if (shot && shot.negativePrompt) negParts.push(shot.negativePrompt);

    let body = String((shot && shot.visualPrompt) || "").trim();
    const charDescs = [];
    for (const { asset, variant } of resolved) {
      const tag = "@" + asset.name;
      let desc = asset.appearancePrompt || "";
      if (variant && Array.isArray(asset.variants)) {
        const v = asset.variants.find((x) => x && (x.name === variant || x.id === variant));
        if (v && v.prompt) desc = [desc, "造型：" + v.prompt].filter(Boolean).join("，");
      }
      if (desc) {
        charDescs.push(asset.name + "（" + desc + "）");
        if (body.includes(tag)) {
          body = body.split(tag).join(asset.name + "（" + desc + "）");
        }
      }
      if (Array.isArray(asset.negativeTags)) {
        asset.negativeTags.forEach((nt) => {
          if (nt) negParts.push(nt);
        });
      }
    }

    let prompt = override;
    if (!prompt) {
      const parts = [];
      if (dialect === "h3" || dialect === "kling") {
        parts.push(`[${sz.label} / ${(shot && shot.cameraAngle) || "平视"} / ${(shot && shot.focalLength) || "50mm"} / 运镜：${mv.label}]`);
        if (body) parts.push(body);
        if (shot && shot.lighting) parts.push(`光线：${shot.lighting}`);
        if (look.stylePrompt) parts.push(`风格：${look.stylePrompt}`);
      } else if (dialect === "image") {
        parts.push(`${sz.label}, ${(shot && shot.cameraAngle) || "平视"}, ${(shot && shot.focalLength) || "50mm"}镜头`);
        if (body) parts.push(body);
        if (shot && shot.lighting) parts.push(shot.lighting);
        if (look.stylePrompt) parts.push(look.stylePrompt);
        parts.push("电影剧照构图，无字幕，无水印");
      } else {
        parts.push(`${sz.label}（${sz.en}），${(shot && shot.cameraAngle) || "平视"}，${(shot && shot.focalLength) || "50mm"}，${mv.label}（${mv.en}）`);
        if (body) parts.push(body);
        if (shot && shot.lighting) parts.push(`光线：${shot.lighting}`);
        if (look.stylePrompt) parts.push(`画风：${look.stylePrompt}`);
      }
      prompt = parts.filter(Boolean).join("。").replace(/。。+/g, "。");
    }

    const negative = Array.from(new Set(negParts.map((s) => String(s || "").trim()).filter(Boolean))).join("，");
    const refImages = collectRefImages(shot, assets);
    return {
      dialect,
      prompt,
      negative,
      refImages,
      resolvedAssets: resolved.map((r) => ({ id: r.asset.id, name: r.asset.name, kind: r.asset.kind, variant: r.variant })),
      charSummary: charDescs.join("；"),
    };
  }

  /* ── 4. 本地剧本解析与 Diff 引擎 ───────────────────────────────────────── */
  function parseScriptLocal(rawText, existingAssets) {
    const text = String(rawText || "").replace(/\r\n?/g, "\n");
    const lines = text.split("\n").map((s) => s.trim()).filter(Boolean);
    const knownAssets = Array.isArray(existingAssets) ? existingAssets : [];
    const scenes = [];
    let curScene = null;
    const entities = new Map();

    const addEntity = (kind, name) => {
      const n = String(name || "").trim();
      if (!n || n.length > 16) return;
      const key = kind + ":" + n;
      if (!entities.has(key)) {
        entities.set(key, { kind, name: n, exists: knownAssets.some((a) => a && a.name === n) });
      }
    };

    const ensureScene = () => {
      if (!curScene) {
        curScene = { id: uid("scn"), code: "1-1", title: "第一场", location: "", timeOfDay: "日", intExt: "外", summary: "", shots: [] };
        scenes.push(curScene);
      }
      return curScene;
    };

    const sceneRe = /^场\s*([0-9]+[-–][0-9]+|\d+)\s+(.+)$/;
    const shotRe = /^S(\d+[a-z]?)\s*[:：、.\s]\s*(.+)$/i;
    const dlgRe = /^([^\s：:（(]{1,8})(?:[（(]([^）)]+)[）)])?\s*[:：]\s*(.+)$/;

    let pendingSpeaker = null;
    for (const line of lines) {
      const sm = line.match(sceneRe);
      if (sm) {
        const parts = sm[2].trim().split(/\s+/);
        const loc = parts[0] || sm[2].trim();
        addEntity("scene", loc);
        curScene = {
          id: uid("scn"),
          code: sm[1].replace("–", "-"),
          title: parts.join(" · "),
          location: loc,
          timeOfDay: parts.find((p) => /日|夜|黄昏|晨/.test(p)) || "夜",
          intExt: parts.find((p) => /内|外/.test(p)) || "外",
          summary: "",
          shots: [],
        };
        scenes.push(curScene);
        pendingSpeaker = null;
        continue;
      }
      const shm = line.match(shotRe);
      if (shm) {
        const sc = ensureScene();
        const desc = shm[2].trim();
        const code = "S" + String(shm[1]).padStart(2, "0");
        let shotSize = "ms";
        if (/大远景/.test(desc)) shotSize = "els";
        else if (/远景/.test(desc)) shotSize = "ls";
        else if (/全景/.test(desc)) shotSize = "fs";
        else if (/特写/.test(desc)) shotSize = "ecu";
        else if (/近景/.test(desc)) shotSize = "cu";
        else if (/过肩/.test(desc)) shotSize = "ots";
        let cameraMove = "static";
        if (/航拍/.test(desc)) cameraMove = "aerial_push";
        else if (/缓推|推向|推进/.test(desc)) cameraMove = "push_in";
        else if (/急速拉远/.test(desc)) cameraMove = "rapid_pull";
        else if (/拉远/.test(desc)) cameraMove = "pull_out";
        else if (/环绕/.test(desc)) cameraMove = "orbit";
        else if (/跟拍|走上/.test(desc)) cameraMove = "track";
        else if (/甩镜|猛地转身/.test(desc)) cameraMove = "whip";
        const matchedRefs = knownAssets
          .filter((a) => a && a.name && desc.includes(a.name))
          .map((a) => ({ assetId: a.id, variant: "" }));
        sc.shots.push(
          createEmptyShot({
            code,
            order: sc.shots.length + 1,
            shotSize,
            cameraMove,
            focalLength: shotSize === "ecu" ? "85mm" : shotSize === "els" ? "24mm" : "50mm",
            lighting: sc.timeOfDay === "夜" ? "霓虹侧光 · 冷暖对比" : "自然柔和日光",
            visualPrompt: desc,
            assetRefs: matchedRefs,
            continuity: { mode: sc.shots.length ? "prev_tail" : "none", fromShotId: "", startFramePath: "", endFramePath: "" },
          }),
        );
        pendingSpeaker = null;
        continue;
      }
      const dm = line.match(dlgRe);
      if (dm) {
        const speaker = dm[1].trim();
        const emotion = (dm[2] || "平静").trim();
        const dlgText = dm[3].trim();
        addEntity("character", speaker);
        const sc = ensureScene();
        const last = sc.shots[sc.shots.length - 1];
        if (last) {
          const chr = knownAssets.find((a) => a && a.kind === "character" && a.name === speaker);
          last.dialogue = {
            characterId: chr ? chr.id : "",
            speakerName: speaker,
            text: dlgText,
            emotion,
            voiceId: (chr && chr.voiceBinding && chr.voiceBinding.presetId) || "",
            audioPath: "",
            durationSec: round2(Math.max(1.2, dlgText.length * 0.24)),
            transcript: dlgText,
          };
        }
        pendingSpeaker = null;
        continue;
      }
      const spOnly = line.match(/^([^\s（(]{1,6})[（(]([^）)]+)[）)]$/);
      if (spOnly) {
        pendingSpeaker = { speaker: spOnly[1].trim(), emotion: spOnly[2].trim() };
        addEntity("character", pendingSpeaker.speaker);
        continue;
      }
      if (pendingSpeaker) {
        const sc = ensureScene();
        const last = sc.shots[sc.shots.length - 1];
        if (last) {
          const chr = knownAssets.find((a) => a && a.kind === "character" && a.name === pendingSpeaker.speaker);
          last.dialogue = {
            characterId: chr ? chr.id : "",
            speakerName: pendingSpeaker.speaker,
            text: line,
            emotion: pendingSpeaker.emotion,
            voiceId: (chr && chr.voiceBinding && chr.voiceBinding.presetId) || "",
            audioPath: "",
            durationSec: round2(Math.max(1.2, line.length * 0.24)),
            transcript: line,
          };
        }
        pendingSpeaker = null;
      }
    }
    return { scenes, entities: Array.from(entities.values()) };
  }

  function computeShotDiff(currentShots, proposedShots) {
    const cur = Array.isArray(currentShots) ? currentShots : [];
    const prop = Array.isArray(proposedShots) ? proposedShots : [];
    const curByCode = new Map(cur.map((s) => [s.code, s]));
    const propByCode = new Map(prop.map((s) => [s.code, s]));
    const ops = [];
    for (const s of cur) {
      if (!propByCode.has(s.code)) {
        ops.push({ id: uid("diff"), type: "del", code: s.code, before: s, after: null, reason: "移除" });
      }
    }
    for (const p of prop) {
      const old = curByCode.get(p.code);
      if (!old) {
        ops.push({ id: uid("diff"), type: "add", code: p.code, before: null, after: p, reason: p._reason || "新增" });
      } else {
        const changed =
          old.visualPrompt !== p.visualPrompt ||
          old.shotSize !== p.shotSize ||
          old.cameraMove !== p.cameraMove ||
          Number(old.durationSec) !== Number(p.durationSec) ||
          ((old.dialogue && old.dialogue.text) || "") !== ((p.dialogue && p.dialogue.text) || "");
        if (changed) {
          ops.push({ id: uid("diff"), type: "modify", code: p.code, before: old, after: p, reason: p._reason || "调整" });
        }
      }
    }
    return ops;
  }

  function applyShotDiffOps(currentShots, ops) {
    let list = Array.isArray(currentShots) ? currentShots.map((s) => JSON.parse(JSON.stringify(s))) : [];
    for (const op of Array.isArray(ops) ? ops : []) {
      if (!op) continue;
      if (op.type === "del") {
        list = list.filter((s) => s.code !== op.code);
      } else if (op.type === "add" && op.after) {
        list.push(createEmptyShot(Object.assign({}, JSON.parse(JSON.stringify(op.after)), { id: op.after.id || uid("shot") })));
      } else if (op.type === "modify" && op.after) {
        const idx = list.findIndex((s) => s.code === op.code);
        if (idx >= 0) {
          const prev = list[idx];
          list[idx] = Object.assign({}, prev, JSON.parse(JSON.stringify(op.after)), {
            id: prev.id,
            takes: prev.takes || [],
            selectedTakeId: prev.selectedTakeId || "",
            comments: prev.comments || [],
          });
        }
      }
    }
    list.sort((a, b) => String(a.code || "").localeCompare(String(b.code || ""), "zh-CN", { numeric: true }));
    list.forEach((s, i) => { s.order = i + 1; });
    return list;
  }

  /* ── 5. 模型能力矩阵（无虚假定价，只展示真实状态）────────────────────────── */
  function buildModelMatrix(providers, imageBackends, localStatus) {
    const provs = Array.isArray(providers) ? providers : [];
    const imgs = Array.isArray(imageBackends) ? imageBackends : [];
    const loc = localStatus && typeof localStatus === "object" ? localStatus : {};
    const matrix = [];

    for (const p of provs) {
      if (!p || !p.id) continue;
      const t = String(p.type || "");
      const hasCred = !!String(p.apiKey || "").trim() || !!p.mcpAuthed || !!p.isRelay;
      const model = (Array.isArray(p.models) && p.models[0]) || p.defaultModel || p.name || t;
      if (/^video_/.test(t)) {
        matrix.push({
          id: "prov:" + p.id,
          providerId: p.id,
          model,
          label: `${p.name || p.id}（云端）`,
          type: t,
          category: "video",
          local: false,
          healthy: hasCred,
          statusText: hasCred ? "就绪" : "未配置凭据",
          modes: ["t2v", "i2v_first", "fl2v", "r2v"],
          maxDurationSec: t === "video_kling_mcp" || t === "video_happywan" ? 15 : 10,
        });
      } else if (t === "image_openai" || (t === "text_openai" && Array.isArray(p.models) && p.models.some((m) => /image|flux|dall|gpt-image/i.test(m)))) {
        const imgModel = t === "image_openai" ? model : p.models.find((m) => /image|flux|dall|gpt-image/i.test(m)) || model;
        matrix.push({
          id: "prov:" + p.id,
          providerId: p.id,
          model: imgModel,
          label: `${p.name || p.id}（云端）`,
          type: t,
          category: "image",
          local: false,
          healthy: hasCred,
          statusText: hasCred ? "就绪" : "未配置凭据",
          modes: ["t2i", "i2i"],
        });
      }
    }

    for (const b of imgs) {
      if (!b || !b.id) continue;
      if (matrix.some((m) => m.category === "image" && (m.providerId === b.id || m.id === "local:" + b.id))) continue;
      matrix.push({
        id: "img:" + b.id,
        providerId: b.id,
        model: b.id,
        label: b.label || b.providerName || b.id,
        type: b.local ? "local_image" : "cloud_image",
        category: "image",
        local: !!b.local,
        healthy: true,
        statusText: b.local ? "本地后端" : "云端",
        modes: b.refImages ? ["t2i", "i2i"] : ["t2i"],
      });
    }

    const addLocal = (id, label, category, modes, key, cloudModelId) => {
      const st = loc[key] || {};
      const installed = !!(st.installed || st.ready || st.running);
      matrix.push({
        id: "local:" + id,
        providerId: id,
        model: id,
        cloudModelId: cloudModelId || "",
        label,
        type: "local_plugin",
        category,
        local: true,
        healthy: !!(st.ready || st.running),
        installed,
        running: !!st.running,
        statusText: st.running ? "运行中" : st.ready ? "就绪" : installed ? "已装·未启动" : "未安装",
        modes,
      });
    };

    addLocal("h3", "MiniMax H3（本地视频）", "video", ["t2v", "i2v_first", "fl2v", "r2v"], "h3", "minimax-h3");
    addLocal("flux3klein", "FLUX 3 Klein（本地生图）", "image", ["t2i", "i2i"], "flux3klein", "flux3-klein-local");
    addLocal("qwenimage", "Qwen Image 2.1（本地生图）", "image", ["t2i", "i2i"], "qwenimage", "qwen-image-local");
    addLocal("krea2", "Krea 2（本地生图）", "image", ["t2i", "i2i"], "krea2", "krea2-local");
    addLocal("mossimage", "MOSS Image（本地生图）", "image", ["t2i", "i2i"], "mossimage", "moss-image-local");
    addLocal("breeze", "Breeze TTS 2（本地配音）", "tts", ["tts"], "breeze", "breeze-tts-local");
    addLocal("mosstts", "MOSS-TTS-Nano（内置语音）", "tts", ["tts"], "mosstts", "");
    addLocal("yue2", "YuE2（本地配乐生成）", "music", ["bgm"], "yue2", "yue2-local");
    addLocal("imageupscale", "图像超分（SeedVR2）", "upscale", ["upscale"], "imageupscale", "image-upscale-local");
    addLocal("infinitetalk", "InfiniteTalk（口型同步）", "lipsync", ["lipsync"], "infinitetalk", "infinitetalk-local");
    return matrix;
  }

  function routeModelForShot(shot, matrix, preferLocal) {
    const list = Array.isArray(matrix) ? matrix : [];
    const mode = (shot && shot.genConfig && shot.genConfig.mode) || "i2v_first";
    const wantCat = mode === "t2i" || mode === "i2i" ? "image" : "video";
    let cands = list.filter((m) => m.category === wantCat && m.modes && m.modes.includes(mode));
    if (!cands.length) cands = list.filter((m) => m.category === wantCat);
    const pool = cands.slice().sort((a, b) => {
      const ha = a.healthy ? 2 : a.installed ? 1 : 0;
      const hb = b.healthy ? 2 : b.installed ? 1 : 0;
      if (hb !== ha) return hb - ha;
      return preferLocal ? Number(b.local) - Number(a.local) : Number(a.local) - Number(b.local);
    });
    return { primary: pool[0] || null, fallback: pool[1] || null };
  }

  function checkBudgetGuardrails(project, req) {
    const pol = (project && project.mcpPolicy) || {};
    const shotCount = Math.max(1, Number((req && req.shotCount) || 1));
    const overwrite = !!(req && req.overwriteSelected);
    const reasons = [];
    const batchThresh = Number(pol.confirmBatchAbove || 10);
    if (batchThresh > 0 && shotCount > batchThresh) {
      reasons.push(`批量操作涉及 ${shotCount} 镜（超过阈值 ${batchThresh} 镜）`);
    }
    if (overwrite && pol.confirmOverwriteSelected !== false) {
      reasons.push("将覆盖已选定的主 Take");
    }
    return {
      ok: true,
      requireApproval: reasons.length > 0,
      code: reasons.length ? "E_APPROVAL_REQUIRED" : "",
      reasons,
    };
  }

  function computeIdempotencyKey(spec) {
    const s = JSON.stringify(spec || {});
    let h1 = 0xdeadbeef ^ s.length;
    let h2 = 0x41c6ce57 ^ s.length;
    for (let i = 0; i < s.length; i++) {
      const ch = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return "ik_" + (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
  }

  /* ── 6. NLE 导出文本生成器 ─────────────────────────────────────────────── */
  function fmtSrtTime(sec) {
    const msTotal = Math.max(0, Math.round((Number(sec) || 0) * 1000));
    const h = Math.floor(msTotal / 3600000);
    const m = Math.floor((msTotal % 3600000) / 60000);
    const s = Math.floor((msTotal % 60000) / 1000);
    const ms = msTotal % 1000;
    const p2 = (n) => String(n).padStart(2, "0");
    return `${p2(h)}:${p2(m)}:${p2(s)},${String(ms).padStart(3, "0")}`;
  }

  function fmtTc(sec, fps) {
    const f = Math.max(1, Number(fps) || 24);
    const totalFrames = Math.max(0, Math.round((Number(sec) || 0) * f));
    const hh = Math.floor(totalFrames / (f * 3600));
    const mm = Math.floor((totalFrames % (f * 3600)) / (f * 60));
    const ss = Math.floor((totalFrames % (f * 60)) / f);
    const ff = totalFrames % f;
    const p2 = (n) => String(n).padStart(2, "0");
    return `${p2(hh)}:${p2(mm)}:${p2(ss)}:${p2(ff)}`;
  }

  function buildTimelineEntries(episode) {
    const entries = [];
    let cursor = 0;
    for (const { scene, shot } of allShotsInEpisode(episode)) {
      const dur = Math.max(0.5, Number(shot.durationSec) || 3);
      const take = selectedTakeOf(shot);
      entries.push({
        sceneCode: scene.code,
        shotId: shot.id,
        code: shot.code,
        startSec: cursor,
        endSec: cursor + dur,
        durationSec: dur,
        path: (take && take.path) || "",
        dialogue: shot.dialogue || {},
        visualPrompt: shot.visualPrompt || "",
      });
      cursor += dur;
    }
    return { entries, totalSec: cursor };
  }

  function buildSrt(episode) {
    const { entries } = buildTimelineEntries(episode);
    const rows = [];
    let idx = 1;
    for (const e of entries) {
      const txt = String((e.dialogue && e.dialogue.text) || "").trim();
      if (!txt) continue;
      const dDur = Math.min(e.durationSec, Math.max(1.0, Number(e.dialogue.durationSec) || e.durationSec));
      rows.push(`${idx}\n${fmtSrtTime(e.startSec)} --> ${fmtSrtTime(e.startSec + dDur)}\n${txt}\n`);
      idx++;
    }
    return rows.join("\n");
  }

  function buildEdl(project, episode) {
    const fps = (project && project.look && Number(project.look.fps)) || 24;
    const { entries } = buildTimelineEntries(episode);
    const lines = [`TITLE: ${(project && project.name) || "MTNode"} - ${(episode && episode.title) || "EP"}`, "FCM: NON-DROP FRAME", ""];
    entries.forEach((e, i) => {
      const num = String(i + 1).padStart(3, "0");
      lines.push(`${num}  AX       V     C        00:00:00:00 ${fmtTc(e.durationSec, fps)} ${fmtTc(e.startSec, fps)} ${fmtTc(e.endSec, fps)}`);
      lines.push(`* FROM CLIP NAME: ${e.code}_${e.path ? e.path.split(/[\\/]/).pop() : "PLACEHOLDER"}`);
    });
    return lines.join("\n") + "\n";
  }

  function xmlEsc(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function buildFcpxml(project, episode) {
    const fps = (project && project.look && Number(project.look.fps)) || 24;
    const ar = (project && project.look && project.look.aspectRatio) || "16:9";
    const width = ar === "9:16" ? 1080 : ar === "1:1" ? 1080 : 1920;
    const height = ar === "9:16" ? 1920 : 1080;
    const { entries, totalSec } = buildTimelineEntries(episode);
    const resources = entries
      .map((e, i) => `<asset id="r${i + 2}" name="${xmlEsc(e.code)}" start="0s" duration="${e.durationSec.toFixed(3)}s" hasVideo="1" format="r1"><media-rep kind="original-media" src="${xmlEsc(e.path || ("placeholder://" + e.code))}"/></asset>`)
      .join("\n    ");
    const spine = entries
      .map((e, i) => `<asset-clip name="${xmlEsc(e.code)}" ref="r${i + 2}" offset="${e.startSec.toFixed(3)}s" duration="${e.durationSec.toFixed(3)}s"/>`)
      .join("\n            ");
    return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE fcpxml>\n<fcpxml version="1.10">\n  <resources>\n    <format id="r1" name="MTNodeFormat" frameDuration="1/${fps}s" width="${width}" height="${height}"/>\n    ${resources}\n  </resources>\n  <library>\n    <event name="${xmlEsc((project && project.name) || "MTNode")}">\n      <project name="${xmlEsc((episode && episode.title) || "EP")}">\n        <sequence format="r1" duration="${totalSec.toFixed(3)}s">\n          <spine>\n            ${spine}\n          </spine>\n        </sequence>\n      </project>\n    </event>\n  </library>\n</fcpxml>\n`;
  }

  function buildOtio(project, episode) {
    const fps = (project && project.look && Number(project.look.fps)) || 24;
    const { entries } = buildTimelineEntries(episode);
    const children = entries.map((e) => ({
      OTIO_SCHEMA: "Clip.1",
      name: e.code,
      media_reference: {
        OTIO_SCHEMA: "ExternalReference.1",
        target_url: e.path || "",
        available_range: {
          OTIO_SCHEMA: "TimeRange.1",
          start_time: { OTIO_SCHEMA: "RationalTime.1", value: 0, rate: fps },
          duration: { OTIO_SCHEMA: "RationalTime.1", value: Math.round(e.durationSec * fps), rate: fps },
        },
      },
      source_range: {
        OTIO_SCHEMA: "TimeRange.1",
        start_time: { OTIO_SCHEMA: "RationalTime.1", value: 0, rate: fps },
        duration: { OTIO_SCHEMA: "RationalTime.1", value: Math.round(e.durationSec * fps), rate: fps },
      },
    }));
    return JSON.stringify(
      {
        OTIO_SCHEMA: "Timeline.1",
        name: `${(project && project.name) || "MTNode"} - ${(episode && episode.title) || "EP"}`,
        tracks: { OTIO_SCHEMA: "Stack.1", children: [{ OTIO_SCHEMA: "Track.1", name: "V1", kind: "Video", children }] },
      },
      null,
      2,
    );
  }

  function buildJianyingDraft(project, episode) {
    const ar = (project && project.look && project.look.aspectRatio) || "16:9";
    const width = ar === "9:16" ? 1080 : ar === "1:1" ? 1080 : 1920;
    const height = ar === "9:16" ? 1920 : 1080;
    const { entries, totalSec } = buildTimelineEntries(episode);
    const us = (s) => Math.round((Number(s) || 0) * 1000000);
    const videos = [];
    const vSegs = [];
    const texts = [];
    const tSegs = [];
    entries.forEach((e, i) => {
      const matId = `mat_v_${i + 1}`;
      videos.push({ id: matId, type: "video", path: e.path || "", duration: us(e.durationSec), width, height, material_name: `${e.code}.mp4` });
      vSegs.push({ id: `seg_v_${i + 1}`, material_id: matId, source_timerange: { start: 0, duration: us(e.durationSec) }, target_timerange: { start: us(e.startSec), duration: us(e.durationSec) } });
      if (e.dialogue && e.dialogue.text) {
        const tmId = `mat_t_${i + 1}`;
        texts.push({ id: tmId, type: "subtitle", content: JSON.stringify({ text: e.dialogue.text }) });
        tSegs.push({ id: `seg_t_${i + 1}`, material_id: tmId, target_timerange: { start: us(e.startSec), duration: us(Math.min(e.durationSec, Number(e.dialogue.durationSec) || e.durationSec)) } });
      }
    });
    const content = {
      id: (episode && episode.id) || uid("jy"),
      name: `${(project && project.name) || "MTNode"}_${(episode && episode.title) || "EP"}`,
      duration: us(totalSec),
      canvas_config: { width, height, ratio: ar },
      materials: { videos, audios: [], texts },
      tracks: [
        { id: "track_v1", type: "video", segments: vSegs },
        { id: "track_t1", type: "text", segments: tSegs },
      ],
    };
    const meta = {
      draft_name: content.name,
      draft_timeline_materials_size_: videos.length,
      tm_duration: content.duration,
      source: "MTNode-Director",
    };
    return {
      draft_content: JSON.stringify(content, null, 2),
      draft_meta_info: JSON.stringify(meta, null, 2),
    };
  }

  return {
    SHOT_SIZES,
    CAMERA_MOVES,
    CAMERA_ANGLES,
    FOCAL_LENGTHS,
    LIGHTING_PRESETS,
    SHOT_STATUSES,
    GEN_MODES,
    PROJECT_TEMPLATES,
    uid,
    round2,
    sizeFromAspect,
    shotSizeInfo,
    cameraMoveInfo,
    statusInfo,
    allShotsInEpisode,
    findShot,
    selectedTakeOf,
    createEmptyShot,
    createStarterProject,
    parseAssetHandles,
    resolveShotAssets,
    checkConsentForShot,
    collectRefImages,
    compileShotPrompt,
    parseScriptLocal,
    computeShotDiff,
    applyShotDiffOps,
    buildModelMatrix,
    routeModelForShot,
    checkBudgetGuardrails,
    computeIdempotencyKey,
    buildTimelineEntries,
    buildSrt,
    buildEdl,
    buildFcpxml,
    buildOtio,
    buildJianyingDraft,
  };
});
