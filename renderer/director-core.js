(function (root, factory) {
  "use strict";
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.MTDirectorCore = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  /* ── 1. 标准字典 ───────────────────────────────────────────────────────── */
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

  const DEFAULT_DIRECTOR_PREFS = {
    cameraAngles: CAMERA_ANGLES.slice(),
    focalLengths: FOCAL_LENGTHS.slice(),
    lightingPresets: LIGHTING_PRESETS.slice(),
  };

  function normalizeStringList(arr, fallback) {
    if (!Array.isArray(arr)) return Array.isArray(fallback) ? fallback.slice() : [];
    const seen = new Set();
    const out = [];
    for (const v of arr) {
      const s = String(v == null ? "" : v).trim();
      if (!s || seen.has(s)) continue;
      seen.add(s);
      out.push(s);
    }
    return out;
  }

  function normalizeDirectorPrefs(raw) {
    if (!raw || typeof raw !== "object" || raw.reset) {
      return {
        cameraAngles: DEFAULT_DIRECTOR_PREFS.cameraAngles.slice(),
        focalLengths: DEFAULT_DIRECTOR_PREFS.focalLengths.slice(),
        lightingPresets: DEFAULT_DIRECTOR_PREFS.lightingPresets.slice(),
      };
    }
    return {
      cameraAngles: normalizeStringList(raw.cameraAngles, DEFAULT_DIRECTOR_PREFS.cameraAngles),
      focalLengths: normalizeStringList(raw.focalLengths, DEFAULT_DIRECTOR_PREFS.focalLengths),
      lightingPresets: normalizeStringList(raw.lightingPresets, DEFAULT_DIRECTOR_PREFS.lightingPresets),
    };
  }

  function parseFocalMm(focalStr, fallback) {
    const m = String(focalStr || "").match(/(\d+(?:\.\d+)?)/);
    const n = m ? Number(m[1]) : Number(fallback) || 50;
    if (!Number.isFinite(n) || n <= 0) return 50;
    return Math.max(12, Math.min(200, n));
  }

  function createDefaultPrevizStage(over) {
    const o = over && typeof over === "object" ? over : {};
    return {
      scultaCode: String(o.scultaCode || ""),
      unit: String(o.unit || "m"),
      glbPath: String(o.glbPath || ""),
      scultaPngPath: String(o.scultaPngPath || ""),
      parts: Array.isArray(o.parts) ? clone(o.parts) : [],
      shadeMode: String(o.shadeMode || "clay"),
      lightingPreset: String(o.lightingPreset || ""),
      lightAzimuth: Number.isFinite(Number(o.lightAzimuth)) ? Number(o.lightAzimuth) : 42,
      lightElevation: Number.isFinite(Number(o.lightElevation)) ? Number(o.lightElevation) : 55,
      lightIntensity: Number.isFinite(Number(o.lightIntensity)) ? Number(o.lightIntensity) : 1.35,
      bgColor: String(o.bgColor || "#1a1d24"),
      showGrid: o.showGrid !== false,
      cameraTrack: Array.isArray(o.cameraTrack) ? clone(o.cameraTrack) : [],
      actorTracks: o.actorTracks && typeof o.actorTracks === "object" ? clone(o.actorTracks) : {},
      renders: Array.isArray(o.renders) ? clone(o.renders) : [],
      lastImagePath: String(o.lastImagePath || ""),
      lastVideoPath: String(o.lastVideoPath || ""),
      updatedAt: String(o.updatedAt || ""),
    };
  }

  function computeSubShotTimeline(shot) {
    const sh = shot && typeof shot === "object" ? shot : {};
    const list = Array.isArray(sh.subShots) && sh.subShots.length
      ? sh.subShots
      : [createDefaultSubShot({ order: 1, title: sh.title || "分镜 1", durationSec: sh.durationSec || 2, shotSize: sh.shotSize, cameraMove: sh.cameraMove, cameraAngle: sh.cameraAngle, focalLength: sh.focalLength, lighting: sh.lighting, description: sh.storyDesc || "" }, 0)];
    let cursor = 0;
    const spans = list.map((ss, idx) => {
      const dur = Math.max(0.5, Number(ss && ss.durationSec) || 2);
      const startSec = round2(cursor);
      const endSec = round2(cursor + dur);
      cursor = endSec;
      return {
        subShot: ss,
        index: idx,
        order: Math.max(1, Number(ss && ss.order) || idx + 1),
        startSec,
        endSec,
        durationSec: round2(dur),
      };
    });
    return {
      totalDurationSec: round2(Math.max(0.5, cursor)),
      spans,
    };
  }

  function getSubShotAtTime(shot, tSec) {
    const tl = computeSubShotTimeline(shot);
    const t = Math.max(0, Math.min(tl.totalDurationSec, Number(tSec) || 0));
    let hit = tl.spans[tl.spans.length - 1];
    for (let i = 0; i < tl.spans.length; i++) {
      const sp = tl.spans[i];
      const isLast = i === tl.spans.length - 1;
      if (isLast || t < sp.endSec - 1e-6) {
        hit = sp;
        break;
      }
    }
    return {
      subShot: hit.subShot,
      index: hit.index,
      order: hit.order,
      startSec: hit.startSec,
      endSec: hit.endSec,
      durationSec: hit.durationSec,
      localTimeSec: round2(Math.max(0, Math.min(hit.durationSec, t - hit.startSec))),
      totalDurationSec: tl.totalDurationSec,
      spans: tl.spans,
    };
  }

  function resolveSegmentPreviz(shot) {
    if (!shot || typeof shot !== "object") return createDefaultPrevizStage({});
    const st = createDefaultPrevizStage(shot.previzStage);
    shot.previzStage = st;
    if (!st.glbPath && Array.isArray(shot.subShots)) {
      const legacy = shot.subShots.find((ss) => ss && ss.previz && (ss.previz.glbPath || ss.previz.scultaCode || (Array.isArray(ss.previz.cameraTrack) && ss.previz.cameraTrack.length) || (Array.isArray(ss.previz.renders) && ss.previz.renders.length)));
      if (legacy && legacy.previz) {
        const lv = legacy.previz;
        if (!st.scultaCode && lv.scultaCode) st.scultaCode = String(lv.scultaCode);
        if (!st.glbPath && lv.glbPath) st.glbPath = String(lv.glbPath);
        if (!st.scultaPngPath && lv.scultaPngPath) st.scultaPngPath = String(lv.scultaPngPath);
        if (!st.parts.length && Array.isArray(lv.parts) && lv.parts.length) st.parts = clone(lv.parts);
        if ((!st.cameraTrack || !st.cameraTrack.length) && Array.isArray(lv.cameraTrack) && lv.cameraTrack.length) st.cameraTrack = clone(lv.cameraTrack);
        if (!st.renders.length && Array.isArray(lv.renders) && lv.renders.length) st.renders = clone(lv.renders);
        if (!st.lastImagePath && lv.lastImagePath) st.lastImagePath = String(lv.lastImagePath);
        if (!st.lastVideoPath && lv.lastVideoPath) st.lastVideoPath = String(lv.lastVideoPath);
        if (!st.lightingPreset && lv.lightingPreset) st.lightingPreset = String(lv.lightingPreset);
        if (lv.shadeMode) st.shadeMode = String(lv.shadeMode);
        if (lv.unit) st.unit = String(lv.unit);
        if (lv.updatedAt && !st.updatedAt) st.updatedAt = String(lv.updatedAt);
      }
    }
    return st;
  }

  function createDefaultPreviz(over) {
    const o = over && typeof over === "object" ? over : {};
    return {
      useSegmentStage: o.useSegmentStage !== false,
      scultaCode: String(o.scultaCode || ""),
      unit: String(o.unit || "m"),
      glbPath: String(o.glbPath || ""),
      scultaPngPath: String(o.scultaPngPath || ""),
      parts: Array.isArray(o.parts) ? clone(o.parts) : [],
      shadeMode: String(o.shadeMode || "clay"),
      lightingPreset: String(o.lightingPreset || ""),
      lightAzimuth: Number.isFinite(Number(o.lightAzimuth)) ? Number(o.lightAzimuth) : 42,
      lightElevation: Number.isFinite(Number(o.lightElevation)) ? Number(o.lightElevation) : 55,
      lightIntensity: Number.isFinite(Number(o.lightIntensity)) ? Number(o.lightIntensity) : 1.35,
      bgColor: String(o.bgColor || "#1a1d24"),
      showGrid: o.showGrid !== false,
      cameraTrack: Array.isArray(o.cameraTrack) ? clone(o.cameraTrack) : [],
      actorTracks: o.actorTracks && typeof o.actorTracks === "object" ? clone(o.actorTracks) : {},
      renders: Array.isArray(o.renders) ? clone(o.renders) : [],
      lastImagePath: String(o.lastImagePath || ""),
      lastVideoPath: String(o.lastVideoPath || ""),
      updatedAt: String(o.updatedAt || ""),
    };
  }

  function createDefaultSubShot(over, idx) {
    const o = over && typeof over === "object" ? over : {};
    const order = Math.max(1, Number(o.order) || (Number(idx) || 0) + 1);
    return {
      id: o.id || uid("sub"),
      order,
      title: String(o.title !== undefined ? o.title : `分镜 ${order}`),
      durationSec: Math.max(0.5, Number(o.durationSec) || 2.0),
      shotSize: String(o.shotSize || "ms"),
      cameraMove: String(o.cameraMove || "static"),
      cameraAngle: String(o.cameraAngle || "平视"),
      focalLength: String(o.focalLength || "50mm"),
      lighting: String(o.lighting || "自然柔和日光"),
      description: String(o.description == null ? "" : o.description),
      dialogue: String(o.dialogue == null ? "" : o.dialogue),
      previz: o.previz && typeof o.previz === "object" ? createDefaultPreviz(o.previz) : createDefaultPreviz({}),
    };
  }

  function easeRatio(u, ease) {
    const t = Math.max(0, Math.min(1, u));
    if (ease === "step" || ease === "hold") return 0;
    if (ease === "smooth" || ease === "easeInOut") return t * t * (3 - 2 * t);
    if (ease === "easeIn") return t * t;
    if (ease === "easeOut") return t * (2 - t);
    return t;
  }

  function catmullRom1(p0, p1, p2, p3, t) {
    const t2 = t * t;
    const t3 = t2 * t;
    return 0.5 * (
      (2 * p1) +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3
    );
  }

  function normVec3(v, fb) {
    if (Array.isArray(v) && v.length >= 3) {
      return [Number(v[0]) || 0, Number(v[1]) || 0, Number(v[2]) || 0];
    }
    return fb ? fb.slice() : [0, 0, 0];
  }

  function evaluateCameraAtTime(cameraTrack, tSec, fallbackFocalMm) {
    const fbFoc = parseFocalMm(fallbackFocalMm, 50);
    const list = (Array.isArray(cameraTrack) ? cameraTrack : [])
      .filter((k) => k && typeof k === "object")
      .map((k) => ({
        t: Number(k.t) || 0,
        pos: normVec3(k.pos, [0, 2, 6]),
        target: normVec3(k.target, [0, 1, 0]),
        focalMm: parseFocalMm(k.focalMm, fbFoc),
        rollDeg: Number(k.rollDeg) || 0,
        ease: String(k.ease || "smooth"),
      }))
      .sort((a, b) => a.t - b.t);

    if (!list.length) {
      return { pos: [0, 2.2, 6.0], target: [0, 1.0, 0], focalMm: fbFoc, rollDeg: 0 };
    }
    const t = Number(tSec) || 0;
    if (list.length === 1 || t <= list[0].t) {
      const k = list[0];
      return { pos: k.pos.slice(), target: k.target.slice(), focalMm: k.focalMm, rollDeg: k.rollDeg };
    }
    if (t >= list[list.length - 1].t) {
      const k = list[list.length - 1];
      return { pos: k.pos.slice(), target: k.target.slice(), focalMm: k.focalMm, rollDeg: k.rollDeg };
    }

    let i = 0;
    while (i < list.length - 1 && list[i + 1].t <= t) i++;
    const k1 = list[i];
    const k2 = list[i + 1];
    if (!k2) {
      return { pos: k1.pos.slice(), target: k1.target.slice(), focalMm: k1.focalMm, rollDeg: k1.rollDeg };
    }
    const span = Math.max(1e-6, k2.t - k1.t);
    const u = easeRatio((t - k1.t) / span, k1.ease);

    const isCut = k1.ease === "step" || k1.ease === "hold";
    if (isCut) {
      return { pos: k1.pos.slice(), target: k1.target.slice(), focalMm: k1.focalMm, rollDeg: k1.rollDeg };
    }
    const useSpline = list.length >= 3 && (k1.ease === "catmull" || k1.ease === "spline");
    let pos;
    let target;
    if (useSpline) {
      const k0 = list[Math.max(0, i - 1)];
      const k3 = list[Math.min(list.length - 1, i + 2)];
      pos = [0, 1, 2].map((d) => catmullRom1(k0.pos[d], k1.pos[d], k2.pos[d], k3.pos[d], u));
      target = [0, 1, 2].map((d) => catmullRom1(k0.target[d], k1.target[d], k2.target[d], k3.target[d], u));
    } else {
      pos = [0, 1, 2].map((d) => k1.pos[d] + (k2.pos[d] - k1.pos[d]) * u);
      target = [0, 1, 2].map((d) => k1.target[d] + (k2.target[d] - k1.target[d]) * u);
    }
    return {
      pos,
      target,
      focalMm: k1.focalMm + (k2.focalMm - k1.focalMm) * u,
      rollDeg: k1.rollDeg + (k2.rollDeg - k1.rollDeg) * u,
    };
  }

  function normScaleVec(s) {
    if (typeof s === "number" && Number.isFinite(s)) return [s, s, s];
    if (Array.isArray(s) && s.length >= 3) {
      return [
        Number.isFinite(Number(s[0])) ? Number(s[0]) : 1,
        Number.isFinite(Number(s[1])) ? Number(s[1]) : 1,
        Number.isFinite(Number(s[2])) ? Number(s[2]) : 1,
      ];
    }
    if (Array.isArray(s) && s.length === 1 && Number.isFinite(Number(s[0]))) {
      const v = Number(s[0]);
      return [v, v, v];
    }
    return [1, 1, 1];
  }

  function evaluateActorTracksAtTime(actorTracks, tSec) {
    const out = {};
    if (!actorTracks || typeof actorTracks !== "object") return out;
    const t = Number(tSec) || 0;
    for (const [partName, rawList] of Object.entries(actorTracks)) {
      if (!partName || !Array.isArray(rawList) || !rawList.length) continue;
      const list = rawList
        .filter((k) => k && typeof k === "object")
        .map((k) => ({
          t: Number(k.t) || 0,
          visible: k.visible !== false,
          offset: normVec3(k.offset, [0, 0, 0]),
          pos: Array.isArray(k.pos) && k.pos.length >= 3 ? normVec3(k.pos, [0, 0, 0]) : null,
          rotDeg: normVec3(k.rotDeg, [0, 0, 0]),
          scale: normScaleVec(k.scale),
          ease: String(k.ease || "smooth"),
        }))
        .sort((a, b) => a.t - b.t);
      if (!list.length) continue;

      if (list.length === 1 || t <= list[0].t) {
        const k = list[0];
        out[partName] = { visible: k.visible, offset: k.offset.slice(), pos: k.pos ? k.pos.slice() : null, rotDeg: k.rotDeg.slice(), scale: k.scale.slice() };
        continue;
      }
      if (t >= list[list.length - 1].t) {
        const k = list[list.length - 1];
        out[partName] = { visible: k.visible, offset: k.offset.slice(), pos: k.pos ? k.pos.slice() : null, rotDeg: k.rotDeg.slice(), scale: k.scale.slice() };
        continue;
      }

      let i = 0;
      while (i < list.length - 1 && list[i + 1].t <= t) i++;
      const k1 = list[i];
      const k2 = list[i + 1];
      if (!k2 || k1.ease === "step" || k1.ease === "hold") {
        out[partName] = { visible: k1.visible, offset: k1.offset.slice(), pos: k1.pos ? k1.pos.slice() : null, rotDeg: k1.rotDeg.slice(), scale: k1.scale.slice() };
        continue;
      }
      const span = Math.max(1e-6, k2.t - k1.t);
      const u = easeRatio((t - k1.t) / span, k1.ease);
      const interp3 = (a, b) => [0, 1, 2].map((d) => a[d] + (b[d] - a[d]) * u);
      out[partName] = {
        visible: k1.visible,
        offset: interp3(k1.offset, k2.offset),
        pos: k1.pos && k2.pos ? interp3(k1.pos, k2.pos) : null,
        rotDeg: interp3(k1.rotDeg, k2.rotDeg),
        scale: interp3(k1.scale, k2.scale),
      };
    }
    return out;
  }

  const SHOT_STATUSES = [
    { id: "todo", label: "待生成", tone: "mu" },
    { id: "queued", label: "排队中", tone: "run" },
    { id: "running", label: "生成中", tone: "run" },
    { id: "review", label: "待审", tone: "wa" },
    { id: "approved", label: "已通过", tone: "ok" },
    { id: "redo", label: "需重做", tone: "er" },
    { id: "archived", label: "已归档", tone: "mu" },
  ];

  const GLOBAL_DOC_CATS = [
    { id: "master_plan", label: "总方案" },
    { id: "lore_bible", label: "设定集" },
    { id: "design_doc", label: "设计文档" },
    { id: "prompt_spec", label: "提示词规范" },
    { id: "iron_rules", label: "铁律文档" },
    { id: "custom", label: "自定义文档" },
  ];

  const CHAPTER_DOC_CATS = [
    { id: "chapter_plan", label: "章节方案" },
    { id: "script", label: "章节剧本" },
    { id: "notes", label: "导演笔记" },
    { id: "custom", label: "自定义文档" },
  ];

  const ASSET_KINDS = [
    { id: "character", label: "角色" },
    { id: "scene", label: "场景" },
    { id: "prop", label: "道具" },
    { id: "style", label: "风格" },
    { id: "image", label: "图片" },
    { id: "video", label: "视频" },
    { id: "audio", label: "音频" },
  ];

  const REF_ROLES = [
    { id: "ref_image", label: "参考图" },
    { id: "first_frame", label: "首帧" },
    { id: "last_frame", label: "尾帧" },
    { id: "ref_video", label: "参考视频" },
    { id: "ref_audio", label: "参考音频" },
    { id: "doc", label: "文档参考" },
  ];

  const ASSET_REF_ROLES = [
    { id: "concept", label: "概念图" },
    { id: "turnaround", label: "三视图" },
    { id: "logo", label: "Logo修正" },
    { id: "face", label: "人脸参考" },
    { id: "outfit", label: "服装变体" },
    { id: "style", label: "风格锚点" },
    { id: "ref", label: "参考图" },
  ];

  const ASSET_MEDIA_DOMAINS = [
    { id: "image", label: "图像素材库", short: "图像", icon: "🖼" },
    { id: "audio", label: "音频素材库", short: "音频", icon: "🎧" },
    { id: "video", label: "视频素材库", short: "视频", icon: "🎬" },
  ];

  const AUDIO_ROLES = [
    { id: "voice", label: "配音 / 音色", short: "配音", icon: "🎙" },
    { id: "bgm", label: "背景音乐 / 配乐", short: "配乐", icon: "🎵" },
    { id: "sfx", label: "音效 / 拟音", short: "音效", icon: "🔊" },
  ];

  const AUDIO_SFX_CATEGORIES = [
    { id: "ambience", label: "环境音" },
    { id: "foley", label: "动作拟音" },
    { id: "vfx", label: "特效音" },
    { id: "ui", label: "提示音" },
  ];

  const AUDIO_REF_ROLES = [
    { id: "master", label: "主音频" },
    { id: "voice_sample", label: "音色样本" },
    { id: "take", label: "候选 Take" },
    { id: "dry", label: "干声" },
    { id: "mix", label: "混音版" },
    { id: "stem", label: "分轨" },
    { id: "ref", label: "参考音频" },
  ];

  const VIDEO_ROLES = [
    { id: "ref_clip", label: "参考视频" },
    { id: "motion_ref", label: "动作/运镜参考" },
    { id: "vfx_plate", label: "特效素材" },
    { id: "generated", label: "生成产物" },
  ];

  const AUDIO_SPEC_TEMPLATES = {
    voice: [
      { key: "timbre", label: "音色质感" },
      { key: "age_gender", label: "年龄性别" },
      { key: "emotion", label: "情绪基调" },
      { key: "pace", label: "语速节奏" },
      { key: "accent", label: "口音语言" },
      { key: "character_fit", label: "角色契合" },
    ],
    bgm: [
      { key: "genre", label: "音乐风格" },
      { key: "mood", label: "情绪氛围" },
      { key: "instruments", label: "核心乐器" },
      { key: "tempo", label: "节拍律动" },
      { key: "structure", label: "段落结构" },
      { key: "usage", label: "使用场景" },
    ],
    sfx: [
      { key: "category", label: "音效类别" },
      { key: "source_material", label: "发声体材质" },
      { key: "space", label: "空间混响" },
      { key: "envelope", label: "动态包络" },
      { key: "trigger", label: "触发时机" },
    ],
  };

  const TAKE_STAGES = [
    { id: "raw", label: "原片", tone: "" },
    { id: "upscaled", label: "超分 2x", tone: "run" },
    { id: "interpolated", label: "补帧 2x", tone: "run" },
    { id: "upscaled_interp", label: "超分+补帧", tone: "ok" },
    { id: "alt", label: "备选", tone: "wa" },
    { id: "final", label: "终版", tone: "ok" },
  ];

  const PROMPT_FORMATS = [
    { id: "auto", label: "自动适配当前模型", desc: "根据所选视频服务商/模型自动匹配最佳结构化格式" },
    { id: "happywan", label: "HappyWan（Wan 3.0）", desc: "史诗多镜长段格式：[GLOBAL STYLE] + 分镜时间段 + 物理因果微动作与纯音效" },
    { id: "kling45", label: "可灵 Kling 4.5", desc: "多镜长叙事片场格式：<时长>/<环境>/<画面内容>/镜头X · 秒(帧)/【光影联动】/【本段终态】" },
    { id: "h3", label: "MiniMax H3", desc: "连续时间码分镜格式：[00:00-00:04] 景别 | 运镜 | 画面与声音" },
    { id: "seedance", label: "即梦 / Vidu / Wan", desc: "国内视频模型格式：[0s-3s] 【镜头1】景别与动作 + 声画联动" },
    { id: "veo", label: "Veo / Sora / Runway", desc: "英文时间码电影格式：[0.0s-3.0s] Shot 1: Camera, subject, lighting, audio" },
    { id: "generic", label: "通用结构化", desc: "兼容全部时间码/帧段/@资产/<标签>语法" },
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
    { id: "blank", name: "空白作品", desc: "从零构建全局文档、素材库、章节与分镜（无假数据）", aspectRatio: "16:9", fps: 24, resolution: "720p" },
    { id: "short_drama", name: "短剧 / 漫剧作品", desc: "预置全局文档骨架（总方案/铁律）与第 1 章", aspectRatio: "9:16", fps: 24, resolution: "720p" },
    { id: "tvc_ad", name: "广告 TVC 作品", desc: "预置品牌规范文档骨架与第 1 章 3 镜", aspectRatio: "16:9", fps: 24, resolution: "1080p" },
    { id: "mv", name: "音乐 MV 作品", desc: "预置视觉圣经骨架与第 1 章结构", aspectRatio: "16:9", fps: 24, resolution: "1080p" },
    { id: "doc_film", name: "纪录 / 长片作品", desc: "适合多章节、强一致性管理的完整作品", aspectRatio: "16:9", fps: 24, resolution: "1080p" },
  ];

  /* ── 2. 基础工具函数 ───────────────────────────────────────────────────── */
  let _seq = 1;
  function uid(prefix) {
    _seq = (_seq + 1) % 1000000;
    return String(prefix || "id") + "_" + Date.now().toString(36) + "_" + _seq.toString(36);
  }

  function nowIso() {
    return new Date().toISOString();
  }

  function round2(n) {
    return Math.round((Number(n) || 0) * 100) / 100;
  }

  function round3(n) {
    return Math.round((Number(n) || 0) * 1000) / 1000;
  }

  function clone(v) {
    return v == null ? v : JSON.parse(JSON.stringify(v));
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
    if (aspectRatio === "21:9") {
      return { width: Math.round((base * 21) / 9 / 16) * 16, height: Math.round(base / 16) * 16 };
    }
    if (aspectRatio === "4:3") {
      return { width: Math.round((base * 4) / 3 / 16) * 16, height: Math.round(base / 16) * 16 };
    }
    if (aspectRatio === "3:4") {
      return { width: Math.round((base * 3) / 4 / 16) * 16, height: Math.round(base / 16) * 16 };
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

  function defaultRefRoleForAsset(asset) {
    if (!asset) return "ref_image";
    if (asset.kind === "video") return "ref_video";
    if (asset.kind === "audio") return "ref_audio";
    if (asset.kind === "style") return "doc";
    return "ref_image";
  }

  /* ── 3. schema v3 数据工厂（Work → Chapter → Shot + Timeline）────────────── */
  const DASHBOARD_GRID_COLS = 12;
  const DASHBOARD_ROW_PX = 64;
  const DASHBOARD_GAP_PX = 10;

  function normalizeGridRect(rect, fallback, cols) {
    const c = Math.max(4, Number(cols) || DASHBOARD_GRID_COLS);
    const fb = fallback && typeof fallback === "object" ? fallback : { x: 0, y: 0, w: 6, h: 4 };
    const r = rect && typeof rect === "object" ? rect : fb;
    const wRaw = Number.isFinite(Number(r.w)) ? Math.round(Number(r.w)) : Number(fb.w) || 6;
    const hRaw = Number.isFinite(Number(r.h)) ? Math.round(Number(r.h)) : Number(fb.h) || 4;
    const w = Math.max(3, Math.min(c, wRaw));
    const h = Math.max(2, Math.min(12, hRaw));
    const xRaw = Number.isFinite(Number(r.x)) ? Math.round(Number(r.x)) : Number(fb.x) || 0;
    const yRaw = Number.isFinite(Number(r.y)) ? Math.round(Number(r.y)) : Number(fb.y) || 0;
    const x = Math.max(0, Math.min(c - w, xRaw));
    const y = Math.max(0, yRaw);
    return { x, y, w, h };
  }

  function gridRectsOverlap(a, b) {
    if (!a || !b) return false;
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  }

  function findFreeGridSlot(existingRects, w, h, cols) {
    const c = Math.max(4, Number(cols) || DASHBOARD_GRID_COLS);
    const nw = Math.max(3, Math.min(c, Math.round(Number(w) || 6)));
    const nh = Math.max(2, Math.min(12, Math.round(Number(h) || 4)));
    const list = Array.isArray(existingRects) ? existingRects.filter(Boolean) : [];
    for (let y = 0; y < 200; y++) {
      for (let x = 0; x <= c - nw; x++) {
        const cand = { x, y, w: nw, h: nh };
        if (!list.some((r) => gridRectsOverlap(cand, r))) return cand;
      }
    }
    const maxY = list.reduce((m, r) => Math.max(m, (Number(r.y) || 0) + (Number(r.h) || 2)), 0);
    return { x: 0, y: maxY, w: nw, h: nh };
  }

  function resolveGridCollisions(items, movedId, cols) {
    const c = Math.max(4, Number(cols) || DASHBOARD_GRID_COLS);
    const out = (Array.isArray(items) ? items : []).map((it) => ({
      id: it.id,
      grid: normalizeGridRect(it.grid, { x: 0, y: 0, w: 6, h: 4 }, c),
    }));
    const sortFn = (a, b) => {
      if (a.id === movedId && b.id !== movedId) return -1;
      if (b.id === movedId && a.id !== movedId) return 1;
      if (a.grid.y !== b.grid.y) return a.grid.y - b.grid.y;
      if (a.grid.x !== b.grid.x) return a.grid.x - b.grid.x;
      return String(a.id).localeCompare(String(b.id));
    };
    let guard = 0;
    let changed = true;
    while (changed && guard < 80) {
      changed = false;
      guard++;
      out.sort(sortFn);
      for (let i = 0; i < out.length; i++) {
        const a = out[i];
        for (let j = i + 1; j < out.length; j++) {
          const b = out[j];
          if (gridRectsOverlap(a.grid, b.grid)) {
            if (b.id === movedId) {
              a.grid.y = b.grid.y + b.grid.h;
            } else {
              b.grid.y = a.grid.y + a.grid.h;
            }
            changed = true;
          }
        }
      }
    }
    return out;
  }

  function compactGridVertical(items, pinnedId, cols) {
    const c = Math.max(4, Number(cols) || DASHBOARD_GRID_COLS);
    const list = (Array.isArray(items) ? items : []).map((it) => ({
      id: it.id,
      grid: normalizeGridRect(it.grid, { x: 0, y: 0, w: 6, h: 4 }, c),
    }));
    const placed = [];
    const pin = pinnedId ? list.find((it) => it.id === pinnedId) : null;
    if (pin) placed.push(pin);

    const rest = list
      .filter((it) => !pin || it.id !== pin.id)
      .sort((a, b) => {
        if (a.grid.y !== b.grid.y) return a.grid.y - b.grid.y;
        if (a.grid.x !== b.grid.x) return a.grid.x - b.grid.x;
        return String(a.id).localeCompare(String(b.id));
      });

    for (const it of rest) {
      let y = it.grid.y;
      while (y > 0) {
        const cand = { x: it.grid.x, y: y - 1, w: it.grid.w, h: it.grid.h };
        if (placed.some((p) => gridRectsOverlap(cand, p.grid))) break;
        y -= 1;
      }
      it.grid.y = y;
      placed.push(it);
    }
    return placed;
  }

  function moveGridCard(items, movedId, targetRect, cols) {
    const c = Math.max(4, Number(cols) || DASHBOARD_GRID_COLS);
    const list = (Array.isArray(items) ? items : []).map((it) => ({
      id: it.id,
      grid: it.id === movedId
        ? normalizeGridRect(targetRect, it.grid, c)
        : normalizeGridRect(it.grid, { x: 0, y: 0, w: 6, h: 4 }, c),
    }));
    const step1 = resolveGridCollisions(list, movedId, c);
    const step2 = compactGridVertical(step1, movedId, c);
    return resolveGridCollisions(step2, movedId, c);
  }

  function docCategoryLabelOf(doc) {
    if (!doc) return "文档";
    const custom = String(doc.categoryLabel || "").trim();
    if (custom) return custom;
    const hit = GLOBAL_DOC_CATS.find((c) => c.id === doc.category) || CHAPTER_DOC_CATS.find((c) => c.id === doc.category);
    return hit ? hit.label : String(doc.category || "文档");
  }

  function createDefaultDashboard(over) {
    const o = over && typeof over === "object" ? over : {};
    return {
      coverPath: String(o.coverPath || ""),
      showCover: o.showCover !== false,
      showSpecs: o.showSpecs !== false,
      showChapters: o.showChapters !== false,
      showAssets: o.showAssets !== false,
      chaptersGrid: normalizeGridRect(o.chaptersGrid, { x: 0, y: 0, w: 12, h: 3 }),
      assetsGrid: normalizeGridRect(o.assetsGrid, { x: 0, y: 7, w: 12, h: 3 }),
    };
  }

  function createDefaultDoc(over) {
    const o = over && typeof over === "object" ? over : {};
    const cat = String(o.category || "custom");
    const grid = o.grid && typeof o.grid === "object"
      ? normalizeGridRect(o.grid, { x: 0, y: 0, w: 6, h: 4 })
      : null;
    return {
      id: o.id || uid("doc"),
      category: cat,
      categoryLabel: String(o.categoryLabel || "").trim(),
      title: String(o.title || "未命名文档").trim() || "未命名文档",
      content: String(o.content || ""),
      summary: String(o.summary || ""),
      tags: Array.isArray(o.tags) ? o.tags.slice() : [],
      pinned: !!o.pinned,
      grid,
      showOnDashboard: o.showOnDashboard !== false,
      injectToPrompt: cat === "iron_rules" ? o.injectToPrompt !== false : !!o.injectToPrompt,
      rev: Math.max(1, Number(o.rev) || 1),
      updatedAt: o.updatedAt || nowIso(),
    };
  }

  function ensureDashboardGridLayout(work, opts) {
    if (!work || typeof work !== "object") return work;
    const o = opts && typeof opts === "object" ? opts : {};
    if (!work.global) work.global = { docs: [], assets: [] };
    if (!Array.isArray(work.global.docs)) work.global.docs = [];
    const dash = createDefaultDashboard(work.dashboard);
    const hasExplicitAssetsGrid = !!(work.dashboard && work.dashboard.assetsGrid && typeof work.dashboard.assetsGrid === "object");
    const placed = [];

    if (dash.showChapters !== false) {
      dash.chaptersGrid = normalizeGridRect(dash.chaptersGrid, { x: 0, y: 0, w: 12, h: 3 });
      placed.push({ id: "__chapters__", grid: dash.chaptersGrid });
    }

    const docs = work.global.docs;
    const fixedDocs = [];
    const unplacedDocs = [];
    for (const d of docs) {
      if (!d) continue;
      if (d.grid && typeof d.grid === "object" && !o.reset) {
        d.grid = normalizeGridRect(d.grid, { x: 0, y: 0, w: 6, h: 4 });
        fixedDocs.push(d);
      } else {
        unplacedDocs.push(d);
      }
    }

    if (dash.showAssets !== false && hasExplicitAssetsGrid && !o.reset) {
      dash.assetsGrid = normalizeGridRect(dash.assetsGrid, { x: 0, y: 7, w: 12, h: 3 });
      placed.push({ id: "__assets__", grid: dash.assetsGrid });
    }

    if (o.reset) {
      dash.chaptersGrid = { x: 0, y: 0, w: 12, h: 3 };
      placed.length = 0;
      if (dash.showChapters !== false) placed.push({ id: "__chapters__", grid: dash.chaptersGrid });
    }

    for (const d of fixedDocs) {
      if (d.showOnDashboard !== false) {
        placed.push({ id: d.id, grid: d.grid });
      }
    }

    const occupied = placed.map((it) => it.grid);
    for (const d of unplacedDocs) {
      const slot = findFreeGridSlot(occupied, 6, 4, DASHBOARD_GRID_COLS);
      d.grid = slot;
      if (d.showOnDashboard !== false) {
        placed.push({ id: d.id, grid: d.grid });
        occupied.push(slot);
      }
    }

    if (dash.showAssets !== false && (!hasExplicitAssetsGrid || o.reset)) {
      const maxY = placed.reduce((m, it) => Math.max(m, it.grid.y + it.grid.h), 0);
      dash.assetsGrid = { x: 0, y: maxY, w: 12, h: 3 };
      placed.push({ id: "__assets__", grid: dash.assetsGrid });
    }

    const resolved = resolveGridCollisions(placed, o.movedId || "", DASHBOARD_GRID_COLS);
    const compacted = compactGridVertical(resolved, o.movedId || "", DASHBOARD_GRID_COLS);
    const finalItems = resolveGridCollisions(compacted, o.movedId || "", DASHBOARD_GRID_COLS);
    const byId = new Map(finalItems.map((it) => [it.id, it.grid]));
    if (byId.has("__chapters__")) dash.chaptersGrid = byId.get("__chapters__");
    if (byId.has("__assets__")) dash.assetsGrid = byId.get("__assets__");
    for (const d of docs) {
      if (!d) continue;
      if (byId.has(d.id)) d.grid = byId.get(d.id);
      else if (!d.grid) d.grid = { x: 0, y: 0, w: 6, h: 4 };
    }
    work.dashboard = dash;
    return work;
  }

  function sortDocsByGrid(docs) {
    return (Array.isArray(docs) ? docs.slice() : []).sort((a, b) => {
      const ga = (a && a.grid) || { x: 0, y: 999 };
      const gb = (b && b.grid) || { x: 0, y: 999 };
      if ((Number(ga.y) || 0) !== (Number(gb.y) || 0)) return (Number(ga.y) || 0) - (Number(gb.y) || 0);
      if ((Number(ga.x) || 0) !== (Number(gb.x) || 0)) return (Number(ga.x) || 0) - (Number(gb.x) || 0);
      return String((a && a.title) || "").localeCompare(String((b && b.title) || ""), "zh-CN");
    });
  }

  const sortGlobalDocs = sortDocsByGrid;

  function safeFileSlug(name, fallback) {
    const cleaned = String(name || "")
      .trim()
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
      .replace(/\s+/g, "_")
      .replace(/_+/g, "_")
      .replace(/^[._]+|[._]+$/g, "")
      .slice(0, 40);
    return cleaned || String(fallback || "item").replace(/[^a-zA-Z0-9_-]/g, "_");
  }

  function globalDocRelPath(doc, rankIndex) {
    const idx = String(Math.max(0, Number(rankIndex) || 0)).padStart(2, "0");
    return `global/${idx}_${safeFileSlug(doc && doc.title, doc && doc.id)}.md`;
  }

  function chapterDirRelPath(ch, idx) {
    const num = String((ch && ch.index) || (Number(idx) || 0) + 1).padStart(2, "0");
    return `chapters/${num}_${safeFileSlug(ch && ch.title, ch && ch.id)}`;
  }

  function docSummaryOf(doc, maxLen) {
    const explicit = String((doc && doc.summary) || "").trim();
    if (explicit) return explicit.slice(0, maxLen || 160);
    const body = String((doc && doc.content) || "").replace(/\s+/g, " ").trim();
    if (!body) return "";
    return body.length > (maxLen || 160) ? body.slice(0, maxLen || 160) + "…" : body;
  }

  function buildWorkBrief(work, workDir, opts) {
    const w = normalizeWork(work);
    const o = opts && typeof opts === "object" ? opts : {};
    const root = String(workDir || "").replace(/[\\/]+$/, "");
    const joinAbs = (rel) => {
      if (!root) return rel;
      const sep = root.includes("\\") ? "\\" : "/";
      return root + sep + rel.replace(/\//g, sep);
    };
    const dash = createDefaultDashboard(w.dashboard);
    const includeContent = !!o.includeContent;
    const onlyDashboard = !!o.onlyDashboard;

    const sortedDocs = sortDocsByGrid((w.global && w.global.docs) || []);
    const docItems = sortedDocs
      .map((d, rankIdx) => {
        const relPath = globalDocRelPath(d, rankIdx);
        const item = {
          id: d.id,
          title: d.title,
          category: d.category,
          categoryLabel: docCategoryLabelOf(d),
          grid: normalizeGridRect(d.grid, { x: 0, y: 0, w: 6, h: 4 }),
          showOnDashboard: d.showOnDashboard !== false,
          injectToPrompt: !!d.injectToPrompt,
          rev: d.rev,
          summary: docSummaryOf(d, 180),
          len: String(d.content || "").length,
          relPath,
          absPath: joinAbs(relPath),
        };
        if (includeContent) item.content = String(d.content || "");
        return item;
      })
      .filter((d) => !onlyDashboard || d.showOnDashboard);

    const assets = ((w.global && w.global.assets) || []).map((a) => {
      const specObj = {};
      for (const s of Array.isArray(a.spec) ? a.spec : []) {
        if (s && s.value && String(s.value).trim()) specObj[s.label || s.key] = String(s.value).trim();
      }
      return {
        id: a.id,
        handle: a.handle || a.name,
        kind: a.kind,
        name: a.name,
        rev: a.rev || 1,
        mediaDomain: mediaDomainOfAsset(a),
        audioRole: a.kind === "audio" ? audioRoleOfAsset(a) : "",
        hasMedia: !!assetThumbPathOf(a),
        mediaPath: assetThumbPathOf(a) || "",
        refCount: Array.isArray(a.refGallery) ? a.refGallery.length : (Array.isArray(a.refImages) ? a.refImages.length : 0),
        refGallery: Array.isArray(a.refGallery) ? a.refGallery : [],
        description: String(a.appearancePrompt || a.description || "").slice(0, 120),
        spec: specObj,
        promptTargets: (Array.isArray(a.promptTargets) ? a.promptTargets : []).map((t) => ({
          targetId: t.targetId,
          label: t.label,
          category: t.category,
          len: String(t.prompt || "").length,
        })),
      };
    });

    let totalShots = 0;
    let approvedShots = 0;
    const chapters = (w.chapters || []).map((ch, idx) => {
      const dirRel = chapterDirRelPath(ch, idx);
      const mdRel = `${dirRel}/CHAPTER.md`;
      const shotsRel = `${dirRel}/shots.json`;
      const shs = Array.isArray(ch.shots) ? ch.shots : [];
      totalShots += shs.length;
      const appCnt = shs.filter((s) => s && s.status === "approved").length;
      approvedShots += appCnt;
      return {
        id: ch.id,
        index: ch.index || idx + 1,
        title: ch.title,
        summary: String(ch.summary || "").slice(0, 120),
        shotCount: shs.length,
        approvedCount: appCnt,
        activatedGlobalDocCount: (ch.activatedGlobalDocIds || []).length,
        activatedGlobalAssetCount: (ch.activatedGlobalAssetIds || []).length,
        dirRelPath: dirRel,
        chapterMdRelPath: mdRel,
        chapterMdAbsPath: joinAbs(mdRel),
        shotsJsonRelPath: shotsRel,
        shotsJsonAbsPath: joinAbs(shotsRel),
      };
    });

    const ironCount = sortedDocs.filter((d) => d.category === "iron_rules").length;
    const files = {
      workDir: root,
      workMd: joinAbs("WORK.md"),
      indexJson: joinAbs("work.index.json"),
      globalDir: joinAbs("global"),
      globalAssetsJson: joinAbs("global/assets.json"),
      chaptersDir: joinAbs("chapters"),
    };

    const index = {
      schema: 3,
      id: w.id,
      name: w.name,
      logline: w.logline || "",
      template: w.template,
      coverPath: dash.coverPath || "",
      look: w.look,
      dashboard: dash,
      stats: {
        chapterCount: chapters.length,
        shotCount: totalShots,
        approvedShotCount: approvedShots,
        globalDocCount: sortedDocs.length,
        ironRuleCount: ironCount,
        globalAssetCount: assets.length,
      },
      files,
      globalDocs: docItems,
      globalAssets: assets,
      chapters,
      updatedAt: w.updatedAt || nowIso(),
    };

    const lines = [];
    lines.push(`# ${w.name}`);
    if (w.logline) lines.push("", `> ${w.logline}`);
    lines.push(
      "",
      `- **作品 ID**: \`${w.id}\``,
      `- **规格**: ${w.look.aspectRatio} · ${w.look.fps}fps · ${w.look.resolution}`,
      `- **进度**: ${chapters.length} 章节 / ${totalShots} 分镜（已通过 ${approvedShots}） · ${sortedDocs.length} 全局文档（铁律 ${ironCount}） · ${assets.length} 全局素材`,
    );
    if (dash.coverPath) lines.push(`- **封面**: \`${dash.coverPath}\``);
    if (root) lines.push(`- **目录**: \`${root}\``);
    lines.push("", "## 全局关键信息（按首页网格布局顺序）", "");
    if (!docItems.length) {
      lines.push("_暂无全局文档_");
    } else {
      for (const d of docItems) {
        const flags = [];
        if (d.injectToPrompt) flags.push("自动注入分镜");
        if (!d.showOnDashboard) flags.push("首页已隐藏");
        lines.push(`### ${d.title}（${d.categoryLabel}${flags.length ? " · " + flags.join(" / ") : ""}）`);
        lines.push(`- 文件: \`${d.relPath}\` (v${d.rev}, ${d.len} 字)`);
        if (includeContent && d.content) {
          lines.push("", d.content, "");
        } else if (d.summary) {
          lines.push(`- 摘要: ${d.summary}`);
        }
        lines.push("");
      }
    }
    lines.push("## 章节目录", "");
    if (!chapters.length) {
      lines.push("_暂无章节_");
    } else {
      for (const c of chapters) {
        lines.push(`- **${String(c.index).padStart(2, "0")}. ${c.title}** — ${c.shotCount} 镜（已通过 ${c.approvedCount}） · \`${c.chapterMdRelPath}\` / \`${c.shotsJsonRelPath}\``);
      }
    }
    lines.push("", "## 全局素材索引", "");
    if (!assets.length) {
      lines.push("_暂无全局素材_");
    } else {
      lines.push(`详细清单见 \`global/assets.json\`（共 ${assets.length} 项）：`);
      for (const a of assets.slice(0, 30)) {
        lines.push(`- \`@${a.handle}\` (${a.kind}, v${a.rev})${a.description ? " — " + a.description : ""}`);
      }
    }

    return { index, markdown: lines.join("\n").trim() + "\n" };
  }

  /* ── 分层结构化描述（Layer 1）与目标平台/模型提示词（Layer 2）───────────── */
  const ASSET_SPEC_TEMPLATES = {
    character: [
      { key: "age_gender", label: "年龄性别" },
      { key: "appearance", label: "相貌特征" },
      { key: "hair", label: "发型发色" },
      { key: "body", label: "体型气质" },
      { key: "outfit", label: "服装装扮" },
      { key: "accessories", label: "标志配饰" },
      { key: "palette", label: "色彩基调" },
      { key: "personality", label: "神态气质" },
    ],
    scene: [
      { key: "layout", label: "空间格局" },
      { key: "time_weather", label: "时间天气" },
      { key: "lighting", label: "光影氛围" },
      { key: "props", label: "核心陈设" },
      { key: "palette", label: "材质色彩" },
      { key: "ambience", label: "环境氛围" },
    ],
    prop: [
      { key: "form", label: "外观形态" },
      { key: "material", label: "材质工艺" },
      { key: "scale", label: "尺寸比例" },
      { key: "state", label: "使用状态" },
      { key: "details", label: "细节标识" },
    ],
    style: [
      { key: "art_style", label: "美术风格" },
      { key: "palette", label: "色彩体系" },
      { key: "lighting", label: "光影语言" },
      { key: "lens", label: "镜头质感" },
      { key: "avoid", label: "禁止元素" },
    ],
    video: [
      { key: "content", label: "画面内容" },
      { key: "camera", label: "运镜景别" },
      { key: "pacing", label: "节奏时长" },
      { key: "usage", label: "参考用途" },
    ],
    default: [
      { key: "subject", label: "主体内容" },
      { key: "composition", label: "构图/节拍" },
      { key: "mood", label: "氛围情绪" },
      { key: "usage", label: "用途说明" },
    ],
  };

  const SHOT_SPEC_TEMPLATE = [
    { key: "scene", label: "场景地点" },
    { key: "plot", label: "剧情动作" },
    { key: "characters", label: "出场角色" },
    { key: "emotion", label: "情绪氛围" },
    { key: "composition", label: "画面构图" },
    { key: "lighting", label: "光影色调" },
    { key: "sound", label: "环境音/音效" },
  ];

  const PROMPT_BRAND_FAMILIES = {
    kling: { id: "kling", label: "可灵多镜片场", category: "video" },
    wan: { id: "wan", label: "万相/HappyWan 长段", category: "video" },
    minimax: { id: "minimax", label: "海螺/MiniMax 时间码", category: "video" },
    cn_timeline: { id: "cn_timeline", label: "中文分镜时间码", category: "video" },
    en_cinematic: { id: "en_cinematic", label: "英文电影时间码", category: "video" },
    generic: { id: "generic", label: "通用视频", category: "video" },
    mj_tag: { id: "mj_tag", label: "Midjourney 标签式", category: "image" },
    nl_image: { id: "nl_image", label: "自然语言生图", category: "image" },
    en_photoreal: { id: "en_photoreal", label: "英文写实生图", category: "image" },
    cn_image: { id: "cn_image", label: "中文精准生图", category: "image" },
    sd_tag: { id: "sd_tag", label: "Tag 权重式生图", category: "image" },
    suno_music: { id: "suno_music", label: "Suno 音乐提示词", category: "audio" },
    yue_music: { id: "yue_music", label: "YuE2 本地配乐", category: "audio" },
    tts_instruction: { id: "tts_instruction", label: "TTS 表演指令", category: "audio" },
    tts_script: { id: "tts_script", label: "TTS 朗读脚本", category: "audio" },
    sfx_en: { id: "sfx_en", label: "音效生成提示词", category: "audio" },
    custom: { id: "custom", label: "自定义品牌", category: "any" },
  };

  const AUDIO_PROMPT_TARGETS = [
    { id: "suno", label: "Suno（云端配乐）", category: "audio", audioRole: "bgm", family: "suno_music", lang: "en/zh", aliases: ["suno_mcp"], hint: "Style 标签 + [Verse]/[Chorus] 歌词结构 + 排除标签" },
    { id: "yue2", label: "YuE2（本地配乐）", category: "audio", audioRole: "bgm", family: "yue_music", lang: "en/zh", aliases: ["yue"], hint: "风格描述 + 情绪/乐器关键词 + 可选歌词" },
    { id: "udio", label: "Udio", category: "audio", audioRole: "bgm", family: "suno_music", lang: "en", aliases: [], hint: "英文流派/乐器/BPM/氛围标签" },
    { id: "breeze_tts", label: "Breeze TTS 2（本地配音）", category: "audio", audioRole: "voice", family: "tts_instruction", lang: "zh/en", aliases: ["breeze"], hint: "语气表演指令 + 停顿/重音标注 + 台词文本" },
    { id: "deepseek_tts", label: "DeepSeek 语音（云端）", category: "audio", audioRole: "voice", family: "tts_script", lang: "zh/en", aliases: ["ds_tts"], hint: "面向 DeepSeek stella/tide 的清晰朗读文本" },
    { id: "elevenlabs_voice", label: "ElevenLabs 配音", category: "audio", audioRole: "voice", family: "tts_script", lang: "en/zh", aliases: ["eleven_voice"], hint: "自然对白脚本与节奏标点" },
    { id: "elevenlabs_sfx", label: "ElevenLabs 音效", category: "audio", audioRole: "sfx", family: "sfx_en", lang: "en", aliases: ["eleven_sfx"], hint: "英文声源材质、动作过程与空间混响描述" },
    { id: "stable_audio", label: "Stable Audio（音效/氛围）", category: "audio", audioRole: "sfx", family: "sfx_en", lang: "en", aliases: [], hint: "英文音效/环境音/BPM 与时长描述" },
    { id: "custom_audio", label: "自定义音频品牌", category: "audio", audioRole: "all", family: "custom", lang: "any", aliases: [], hint: "自定义音频生成平台提示词" },
  ];

  const IMAGE_PROMPT_TARGETS = [
    { id: "midjourney", label: "Midjourney", category: "image", family: "mj_tag", lang: "en", aliases: ["mj"], hint: "英文标签 + 质感词 + --ar/--v 参数" },
    { id: "openai", label: "OpenAI（GPT Image）", category: "image", family: "nl_image", lang: "zh/en", aliases: ["gpt_image", "gpt", "dalle"], hint: "细致自然语言描述主体、服饰、光影与构图" },
    { id: "google", label: "Google（Gemini / Imagen）", category: "image", family: "nl_image", lang: "zh/en", aliases: ["nano_banana", "gemini", "imagen"], hint: "自然语言清晰交代主体一致性与参考约束" },
    { id: "flux", label: "FLUX", category: "image", family: "en_photoreal", lang: "en", aliases: ["flux3", "flux_dev"], hint: "英文写实自然句描述，避免堆砌权重词" },
    { id: "qwen", label: "通义千问（Qwen-Image）", category: "image", family: "cn_image", lang: "zh", aliases: ["qwen_image"], hint: "中文精确视觉描述，适合角色定妆与文字" },
    { id: "jimeng_img", label: "即梦生图", category: "image", family: "cn_image", lang: "zh", aliases: ["seedream"], hint: "中文视觉场景与光影描述" },
    { id: "sd", label: "Stable Diffusion / ComfyUI", category: "image", family: "sd_tag", lang: "en", aliases: ["sdxl", "comfyui"], hint: "逗号分隔 tag 词组 + 反向提示词" },
    { id: "custom", label: "自定义品牌", category: "image", family: "custom", lang: "any", aliases: [], hint: "用户自定义平台或模型品牌提示词" },
  ];

  const SHOT_PROMPT_TARGETS = [
    { id: "kling", label: "可灵（Kling）", category: "video", family: "kling", lang: "zh", aliases: ["kling45", "kling_o1"], hint: "多镜片场格式：<时长>/<环境>/镜头X · 秒(帧)/【本段终态】" },
    { id: "wan", label: "通义万相 / HappyWan", category: "video", family: "wan", lang: "zh", aliases: ["happywan", "wan3", "wan2"], hint: "史诗多镜长段格式：[GLOBAL STYLE] + 分镜时间段 + 物理因果微动作与纯音效" },
    { id: "minimax", label: "海螺 / MiniMax", category: "video", family: "minimax", lang: "zh", aliases: ["h3", "hailuo", "local_h3"], hint: "连续时间码：[00:00-00:04] 景别 | 运镜 | 画面与声音" },
    { id: "jimeng", label: "即梦 / Seedance", category: "video", family: "cn_timeline", lang: "zh", aliases: ["seedance", "doubao"], hint: "中文分镜时间码：[0s-3s] 【镜头1】景别动作与声画" },
    { id: "vidu", label: "Vidu", category: "video", family: "cn_timeline", lang: "zh", aliases: [], hint: "中文分镜时间码，可与即梦/Seedance 共用提示词" },
    { id: "veo", label: "Google Veo", category: "video", family: "en_cinematic", lang: "en", aliases: [], hint: "英文电影时间码：[0.0s-3.0s] Shot 1: Camera & action" },
    { id: "sora", label: "OpenAI Sora", category: "video", family: "en_cinematic", lang: "en", aliases: [], hint: "英文电影时间码，可与 Veo/Runway/Luma 共用" },
    { id: "runway", label: "Runway", category: "video", family: "en_cinematic", lang: "en", aliases: [], hint: "英文电影时间码，可与 Veo/Sora/Luma 共用" },
    { id: "luma", label: "Luma", category: "video", family: "en_cinematic", lang: "en", aliases: [], hint: "英文电影时间码，可与 Veo/Sora/Runway 共用" },
    { id: "midjourney", label: "Midjourney 首帧", category: "image", family: "mj_tag", lang: "en", aliases: ["mj"], hint: "首帧概念图 MJ 英文提示词 + --ar" },
    { id: "openai", label: "OpenAI 首帧", category: "image", family: "nl_image", lang: "zh/en", aliases: ["gpt_image", "gpt"], hint: "首帧自然语言详述提示词" },
    { id: "generic", label: "通用视频", category: "video", family: "generic", lang: "zh", aliases: [], hint: "通用时间段与 @资产引用格式" },
    { id: "custom", label: "自定义品牌", category: "video", family: "custom", lang: "any", aliases: [], hint: "用户自定义视频/图像品牌提示词" },
  ];

  function allBrandCatalog(category) {
    if (category === "image") return IMAGE_PROMPT_TARGETS;
    if (category === "video") return SHOT_PROMPT_TARGETS;
    if (category === "audio") return AUDIO_PROMPT_TARGETS;
    return SHOT_PROMPT_TARGETS.concat(IMAGE_PROMPT_TARGETS, AUDIO_PROMPT_TARGETS);
  }

  function canonicalBrandId(idOrAlias, category) {
    const raw = String(idOrAlias || "").trim().toLowerCase();
    if (!raw) return "";
    const pools = category === "image"
      ? [IMAGE_PROMPT_TARGETS, SHOT_PROMPT_TARGETS, AUDIO_PROMPT_TARGETS]
      : category === "audio"
        ? [AUDIO_PROMPT_TARGETS, SHOT_PROMPT_TARGETS, IMAGE_PROMPT_TARGETS]
        : category === "video"
          ? [SHOT_PROMPT_TARGETS, IMAGE_PROMPT_TARGETS, AUDIO_PROMPT_TARGETS]
          : [SHOT_PROMPT_TARGETS, IMAGE_PROMPT_TARGETS, AUDIO_PROMPT_TARGETS];
    for (const pool of pools) {
      const exact = pool.find((b) => b.id === raw || (Array.isArray(b.aliases) && b.aliases.includes(raw)));
      if (exact) return exact.id;
    }
    return raw;
  }

  function mediaDomainOfAsset(asset) {
    const k = String((asset && asset.kind) || "").toLowerCase();
    if (k === "audio") return "audio";
    if (k === "video") return "video";
    return "image";
  }

  function audioRoleInfo(roleId) {
    const q = String(roleId || "").trim().toLowerCase();
    return AUDIO_ROLES.find((r) => r.id === q) || AUDIO_ROLES[0];
  }

  function audioRoleOfAsset(asset) {
    if (!asset || asset.kind !== "audio") return "";
    const r = String((asset.audioProfile && asset.audioProfile.role) || "").trim().toLowerCase();
    if (r === "voice" || r === "bgm" || r === "sfx") return r;
    const hint = String((asset.name || "") + " " + (asset.description || "")).toLowerCase();
    if (/配乐|bgm|背景音乐|音乐|主题曲|插曲|music|score|ost|song|suno|yue/.test(hint)) return "bgm";
    if (/音效|拟音|环境音|sfx|foley|ambience|boom|whoosh|footstep|rain|thunder/.test(hint)) return "sfx";
    return "voice";
  }

  function audioPromptTargetsForRole(role) {
    const r = String(role || "").toLowerCase();
    if (!r || r === "all") return AUDIO_PROMPT_TARGETS.slice();
    return AUDIO_PROMPT_TARGETS.filter((t) => t.audioRole === r || t.audioRole === "all");
  }

  function createDefaultAudioProfile(over, legacyVoiceBinding) {
    const o = over && typeof over === "object" ? over : {};
    const vb = legacyVoiceBinding && typeof legacyVoiceBinding === "object" ? legacyVoiceBinding : {};
    const rawRole = String(o.role || "").trim().toLowerCase();
    const role = (rawRole === "voice" || rawRole === "bgm" || rawRole === "sfx") ? rawRole : "voice";
    const defaultProvider = role === "bgm" ? "auto" : role === "voice" ? String(vb.engine || "auto") : "manual";
    return {
      role,
      provider: String(o.provider || defaultProvider || "auto"),
      durationSec: Number.isFinite(Number(o.durationSec)) ? Math.max(0, Number(o.durationSec)) : (role === "bgm" ? 30 : role === "sfx" ? 3 : 0),
      loopable: !!o.loopable,
      useCloud: !!o.useCloud,
      // 配音 / 音色（voice）
      characterId: String(o.characterId || ""),
      voicePresetId: String(o.voicePresetId !== undefined ? o.voicePresetId : (vb.presetId || "")),
      voiceMode: String(o.voiceMode || "auto"), // auto | clone | design
      refAudioPath: String(o.refAudioPath !== undefined ? o.refAudioPath : (vb.refAudio || "")),
      refText: String(o.refText || ""),
      instruction: String(o.instruction || ""),
      sampleLine: String(o.sampleLine || ""),
      speed: Number.isFinite(Number(o.speed)) && Number(o.speed) > 0 ? Number(o.speed) : 1.0,
      deepseekVoice: o.deepseekVoice === "tide" ? "tide" : "stella",
      // 背景音乐 / 配乐（bgm）
      styleTags: String(o.styleTags || ""),
      negativeTags: String(o.negativeTags || ""),
      lyrics: String(o.lyrics || ""),
      title: String(o.title || ""),
      bpm: Number.isFinite(Number(o.bpm)) ? Math.max(0, Math.round(Number(o.bpm))) : 0,
      instrumental: o.instrumental !== undefined ? !!o.instrumental : true,
      vocalGender: o.vocalGender === "m" || o.vocalGender === "f" ? o.vocalGender : "",
      format: o.format === "wav" ? "wav" : "mp3",
      model: String(o.model || ""),
      sunoModel: String(o.sunoModel || ""),
      weirdness: Number.isFinite(Number(o.weirdness)) ? Math.max(0, Math.min(100, Math.round(Number(o.weirdness)))) : 50,
      styleWeight: Number.isFinite(Number(o.styleWeight)) ? Math.max(0, Math.min(100, Math.round(Number(o.styleWeight)))) : 50,
      previewFirst: o.previewFirst !== undefined ? !!o.previewFirst : true,
      // 本地音乐引擎参数（ACE-Flash / ACE-Step 1.5 / YuE2）
      taskType: String(o.taskType || "text2music"),
      sourceAudioPath: String(o.sourceAudioPath || ""),
      think: !!o.think,
      repaintStart: Number.isFinite(Number(o.repaintStart)) ? Math.max(0, Number(o.repaintStart)) : 0,
      repaintEnd: Number.isFinite(Number(o.repaintEnd)) ? Math.max(0, Number(o.repaintEnd)) : 0,
      abc: String(o.abc || ""),
      steps: Number.isFinite(Number(o.steps)) ? Math.max(0, Math.round(Number(o.steps))) : 0,
      cfgScale: Number.isFinite(Number(o.cfgScale)) ? Math.max(0, Number(o.cfgScale)) : 0,
      seed: Number.isFinite(Number(o.seed)) ? Math.round(Number(o.seed)) : -1,
      lowVram: o.lowVram === "on" ? "on" : "off",
      cot: ["full", "melody", "off"].includes(String(o.cot || "")) ? String(o.cot) : "full",
      odeSteps: Number.isFinite(Number(o.odeSteps)) ? Math.max(0, Math.round(Number(o.odeSteps))) : 0,
      temperature: Number.isFinite(Number(o.temperature)) ? Math.max(0, Number(o.temperature)) : 0,
      topP: Number.isFinite(Number(o.topP)) ? Math.max(0, Number(o.topP)) : 0,
      topK: Number.isFinite(Number(o.topK)) ? Math.max(0, Math.round(Number(o.topK))) : 0,
      repetitionPenalty: Number.isFinite(Number(o.repetitionPenalty)) ? Math.max(0, Number(o.repetitionPenalty)) : 0,
      offload: o.offload !== false,
      // 音效 / 拟音（sfx）
      sfxCategory: String(o.sfxCategory || "foley"),
    };
  }

  function brandMetaOf(idOrAlias, category) {
    const canon = canonicalBrandId(idOrAlias, category);
    const pool = allBrandCatalog(category);
    const hit = pool.find((b) => b.id === canon) || allBrandCatalog().find((b) => b.id === canon) || null;
    if (hit) {
      const fam = PROMPT_BRAND_FAMILIES[hit.family] || PROMPT_BRAND_FAMILIES.custom;
      return Object.assign({}, hit, { familyLabel: fam.label });
    }
    const fam = PROMPT_BRAND_FAMILIES.custom;
    return { id: canon || "custom", label: String(idOrAlias || "自定义品牌"), category: category || "video", family: "custom", familyLabel: fam.label, hint: "" };
  }

  function brandOfModel(model, providerId, category) {
    const s = (String(model || "") + " " + String(providerId || "")).toLowerCase();
    if (category === "image") {
      if (/midjourney|\bmj\b/.test(s)) return "midjourney";
      if (/gpt-?image|openai|dall-?e/.test(s)) return "openai";
      if (/gemini|imagen|nano.?banana|google/.test(s)) return "google";
      if (/flux/.test(s)) return "flux";
      if (/qwen|wanxiang/.test(s)) return "qwen";
      if (/jimeng|seedream|doubao/.test(s)) return "jimeng_img";
      if (/sdxl|sd\b|comfy|stable.?diff/.test(s)) return "sd";
      return "custom";
    }
    if (/kling/.test(s)) return "kling";
    if (/happywan|\bwan/.test(s)) return "wan";
    if (/minimax|hailuo|local_h3|\bh3\b/.test(s)) return "minimax";
    if (/seedance|jimeng|doubao/.test(s)) return "jimeng";
    if (/vidu/.test(s)) return "vidu";
    if (/\bveo/.test(s)) return "veo";
    if (/\bsora/.test(s)) return "sora";
    if (/runway|gen-?[34]/.test(s)) return "runway";
    if (/luma|ray/.test(s)) return "luma";
    if (/midjourney|\bmj\b/.test(s)) return "midjourney";
    if (/gpt-?image|openai/.test(s)) return "openai";
    return "generic";
  }

  function resolvePromptForBrand(entity, desiredBrandId, category) {
    const ent = entity || {};
    const cat = category || (ent.durationSec !== undefined ? "video" : "image");
    const desiredBrand = brandMetaOf(desiredBrandId, cat);
    const list = normalizePromptTargets(ent.promptTargets).filter((t) => !cat || t.category === cat);
    const exact = list.find((t) => canonicalBrandId(t.targetId, cat) === desiredBrand.id);
    if (exact) {
      return {
        status: "exact",
        target: exact,
        desiredBrand,
        sharedFromBrand: desiredBrand,
        family: desiredBrand.family,
        familyLabel: desiredBrand.familyLabel,
      };
    }
    if (desiredBrand.family && desiredBrand.family !== "custom") {
      const famPeers = allBrandCatalog(cat).filter((b) => b.family === desiredBrand.family && b.category === desiredBrand.category);
      if (famPeers.length >= 2) {
        const shared = list.find((t) => {
          const bm = brandMetaOf(t.targetId, cat);
          return bm.family === desiredBrand.family;
        });
        if (shared) {
          const fromMeta = brandMetaOf(shared.targetId, cat);
          return {
            status: "shared",
            target: shared,
            desiredBrand,
            sharedFromBrand: fromMeta,
            family: desiredBrand.family,
            familyLabel: desiredBrand.familyLabel,
          };
        }
      }
    }
    return {
      status: "needs_regen",
      target: null,
      desiredBrand,
      sharedFromBrand: null,
      family: desiredBrand.family,
      familyLabel: desiredBrand.familyLabel,
    };
  }

  function buildShotPseudoDescDraft(shot, work, chapter) {
    const s = shot || {};
    const dur = Math.max(0.5, Number(s.durationSec) || 4);
    const mid = round2(dur / 2);
    const sz = shotSizeInfo(s.shotSize);
    const mv = cameraMoveInfo(s.cameraMove);
    const specList = normalizeSpecList(s.spec).filter((x) => x.value && x.value.trim());
    const getVal = (k) => {
      const hit = specList.find((x) => x.key === k);
      return hit ? hit.value.trim() : "";
    };
    const effAssets = getChapterEffectiveAssets(work, chapter);
    const refHandles = effAssets
      .filter((a) => shotIsRefActive(s, a.id))
      .map((a) => "@" + (a.handle || a.name));
    const sceneVal = getVal("scene") || s.sceneTag || "场景";
    const plotVal = getVal("plot") || s.title || "镜头核心动作";
    const charVal = getVal("characters") || refHandles.join(" ");
    const sndVal = getVal("sound");
    const emoVal = getVal("emotion");
    const lines = [];
    lines.push(`// 仅写节拍与画面动作；全局风格、铁律与参考详述由生成提示词时自动注入`);
    lines.push(`@0.0s-${mid.toFixed(1)}s  [${sz.label} | ${mv.label}]  ${sceneVal}`);
    lines.push(`  主体: ${charVal ? charVal + " " : ""}${plotVal}`);
    if (emoVal) lines.push(`  情绪: ${emoVal}`);
    if (sndVal) lines.push(`  音效: ${sndVal}`);
    lines.push(`@${mid.toFixed(1)}s-${dur.toFixed(1)}s  [${sz.label} | 稳镜]  动作延续`);
    if (s.dialogue && s.dialogue.text) {
      lines.push(`  台词: "${String(s.dialogue.text).replace(/"/g, "'")}"`);
    }
    lines.push(`  终态: 主体姿态稳定，衔接下一镜`);
    return lines.join("\n");
  }

  function tokenizePseudoShotDesc(text, effAssets, shot) {
    const src = String(text || "");
    const lines = src.split("\n");
    const out = [];
    const activeIds = new Set(((shot && shot.refs) || []).map((r) => r && r.assetId));
    lines.forEach((ln, li) => {
      if (/^\s*\/\//.test(ln)) {
        out.push({ type: "comment", text: ln });
      } else {
        const kwM = /^(\s*)([\u4e00-\u9fa5A-Za-z_]+)(\s*[:：])([\s\S]*)$/.exec(ln);
        let rest = ln;
        if (kwM) {
          if (kwM[1]) out.push({ type: "text", text: kwM[1] });
          out.push({ type: "kw", text: kwM[2] + kwM[3] });
          rest = kwM[4];
        }
        const re = /(@\d+(?:\.\d+)?s\s*[-~–—]\s*\d+(?:\.\d+)?s|\[[^\]]+\]|"[^"]*"|“[^”]*”|@[^\s@,，。；;、\]）)()【】<>|]+)/g;
        let last = 0;
        let m;
        while ((m = re.exec(rest))) {
          if (m.index > last) out.push({ type: "text", text: rest.slice(last, m.index) });
          const tok = m[0];
          if (/^@\d/.test(tok)) out.push({ type: "time", text: tok });
          else if (tok.startsWith("[")) out.push({ type: "camera", text: tok });
          else if (tok.startsWith('"') || tok.startsWith("“")) out.push({ type: "str", text: tok });
          else if (tok.startsWith("@")) {
            const ast = findAssetByHandle(tok.slice(1), effAssets, shot);
            out.push({
              type: "ref",
              text: tok,
              assetId: ast ? ast.id : "",
              resolved: !!ast,
              referenced: ast ? activeIds.has(ast.id) : false,
            });
          } else out.push({ type: "text", text: tok });
          last = m.index + tok.length;
        }
        if (last < rest.length) out.push({ type: "text", text: rest.slice(last) });
      }
      if (li < lines.length - 1) out.push({ type: "nl", text: "\n" });
    });
    return out;
  }

  function normalizeSpecList(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const key = String(item.key || item.id || "").trim() || ("k_" + out.length);
      const label = String(item.label || key).trim() || key;
      out.push({
        id: String(item.id || ("sp_" + key.replace(/[^a-zA-Z0-9_-]/g, "_"))),
        key,
        label,
        value: String(item.value == null ? "" : item.value),
        standard: !!item.standard,
      });
    }
    return out;
  }

  function createDefaultSpecForAsset(kind, existingSpec, legacyText, audioRole) {
    if (Array.isArray(existingSpec)) {
      return normalizeSpecList(existingSpec);
    }
    const k = String(kind || "");
    const tpl = k === "audio"
      ? (AUDIO_SPEC_TEMPLATES[String(audioRole || "voice")] || AUDIO_SPEC_TEMPLATES.voice)
      : (ASSET_SPEC_TEMPLATES[k] || ASSET_SPEC_TEMPLATES.default);
    const legacy = String(legacyText || "").trim();
    return tpl.map((f, idx) => ({
      id: "sp_" + f.key,
      key: f.key,
      label: f.label,
      value: legacy && (f.key === "appearance" || f.key === "layout" || f.key === "form" || f.key === "art_style" || f.key === "timbre" || f.key === "genre" || f.key === "source_material" || f.key === "content" || (f.key === "subject" && idx === 0)) ? legacy : "",
      standard: true,
    }));
  }

  function createDefaultSpecForShot(shot, existingSpec) {
    if (Array.isArray(existingSpec)) {
      return normalizeSpecList(existingSpec);
    }
    const s = shot && typeof shot === "object" ? shot : {};
    return SHOT_SPEC_TEMPLATE.map((f) => {
      let val = "";
      if (f.key === "scene" && s.sceneTag) val = String(s.sceneTag);
      else if (f.key === "lighting" && s.lighting && s.lighting !== "自然柔和日光") val = String(s.lighting);
      return {
        id: "sp_" + f.key,
        key: f.key,
        label: f.label,
        value: val,
        standard: true,
      };
    });
  }

  function specToPlainText(spec) {
    const list = normalizeSpecList(spec);
    return list
      .filter((s) => s.value && s.value.trim())
      .map((s) => `${s.label}：${s.value.trim()}`)
      .join("；");
  }

  function normalizePromptTargets(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const targetId = String(item.targetId || item.id || "custom").trim() || "custom";
      const label = String(item.label || targetId).trim() || targetId;
      out.push({
        id: String(item.id || ("pt_" + targetId.replace(/[^a-zA-Z0-9_-]/g, "_"))),
        targetId,
        label,
        category: item.category === "image" ? "image" : item.category === "audio" ? "audio" : "video",
        prompt: String(item.prompt == null ? "" : item.prompt),
        negativePrompt: String(item.negativePrompt == null ? "" : item.negativePrompt),
        params: String(item.params == null ? "" : item.params),
        source: String(item.source || "manual"), // manual | draft | local_ai | agent
        updatedAt: item.updatedAt || nowIso(),
      });
    }
    return out;
  }

  function buildTargetPromptDraft(entityType, entity, targetId, work, chapter) {
    const isShot = entityType === "shot";
    const tId = canonicalBrandId(targetId || "generic", isShot ? undefined : "image").toLowerCase();
    const w = work || {};
    const look = w.look || {};
    const ratio = look.aspectRatio || "16:9";
    const fps = Number(look.fps) || 24;
    const ent = entity || {};
    const specList = normalizeSpecList(ent.spec);
    const filled = specList.filter((s) => s.value && s.value.trim());
    const kvLine = filled.map((s) => `${s.label}: ${s.value.trim()}`).join(", ");
    const kvZh = filled.map((s) => `${s.label}：${s.value.trim()}`).join("，");
    const getVal = (k) => {
      const hit = filled.find((s) => s.key === k);
      return hit ? hit.value.trim() : "";
    };

    if (!isShot) {
      const baseName = ent.name || "subject";
      const baseDesc = kvZh || ent.appearancePrompt || ent.description || baseName;
      const baseEn = kvLine || ent.appearancePrompt || ent.description || baseName;
      const stylePart = look.stylePrompt ? `, ${look.stylePrompt}` : "";
      if (tId === "midjourney" || tId === "mj") {
        return {
          prompt: `${baseName}, ${baseEn}${stylePart}, cinematic character/asset sheet, ultra detailed, clean studio lighting --ar ${ratio} --v 6.1`,
          negativePrompt: look.negativePrompt || "lowres, blurry, watermark, deformed",
          params: `--ar ${ratio} --v 6.1`,
        };
      }
      if (tId === "openai" || tId === "google" || tId === "gpt_image" || tId === "nano_banana") {
        return {
          prompt: `请绘制「${baseName}」的高一致性设定图：${baseDesc}。${look.stylePrompt ? "风格：" + look.stylePrompt + "。" : ""}画面干净，无文字水印，主体清晰居中。`,
          negativePrompt: look.negativePrompt || "",
          params: `ratio=${ratio}`,
        };
      }
      if (tId === "flux" || tId === "sd" || tId === "sdxl") {
        return {
          prompt: `${baseName}, ${baseEn}${stylePart}, sharp focus, coherent design, professional lighting, no text, no watermark`,
          negativePrompt: look.negativePrompt || "blurry, watermark, distorted, extra limbs",
          params: `ratio=${ratio}`,
        };
      }
      return {
        prompt: `${baseName}（${baseDesc}）${look.stylePrompt ? "，风格：" + look.stylePrompt : ""}，高清一致设定图，无文字水印。`,
        negativePrompt: look.negativePrompt || "",
        params: `ratio=${ratio}`,
      };
    }

    // Shot Layer-2 draft（优先读取伪代码分镜描述 storyDesc，自动注入全局风格/铁律）
    const dur = Math.max(0.5, Number(ent.durationSec) || 4);
    const sz = shotSizeInfo(ent.shotSize);
    const mv = cameraMoveInfo(ent.cameraMove);
    const frames = Math.round(dur * fps);
    const pseudo = String(ent.storyDesc || "")
      .split(/\r?\n/)
      .filter((ln) => ln.trim() && !/^\s*\/\//.test(ln))
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    const sceneVal = getVal("scene") || ent.sceneTag || "场景";
    const plotVal = pseudo || getVal("plot") || ent.title || kvZh || "画面推进";
    const charVal = pseudo ? "" : getVal("characters");
    const lightVal = getVal("lighting") || ent.lighting || "自然柔和日光";
    const sndVal = pseudo ? "" : (getVal("sound") || "");
    const emoVal = pseudo ? "" : (getVal("emotion") || "");
    const dlgTxt = ent.dialogue && ent.dialogue.text ? `${ent.dialogue.speakerName || "角色"}：「${ent.dialogue.text}」` : "";
    const midSec = round2(dur / 2);
    const midFrames = Math.round(midSec * fps);

    if (tId === "kling" || tId === "kling45") {
      return {
        prompt: [
          `<时长> ${dur.toFixed(2)}秒（${frames}帧 / ${fps}fps）`,
          `<环境> ${sceneVal}，${lightVal}${emoVal ? "，" + emoVal : ""}`,
          `<画面内容>`,
          `镜头1 · ${midSec.toFixed(2)}秒（${midFrames}帧） | ${sz.label} | ${mv.label} | ${charVal ? charVal + " " : ""}${plotVal}`,
          `镜头2 · ${(dur - midSec).toFixed(2)}秒（${frames - midFrames}帧） | ${sz.label} | 稳镜承接 | ${dlgTxt || "动作落定与情绪停留"}${sndVal ? "，音效：" + sndVal : ""}`,
          `【光影联动】${lightVal}，画面色彩与全局一致。`,
          `【本段终态】主体姿态稳定，便于衔接下一镜头。`,
        ].join("\n"),
        negativePrompt: look.negativePrompt || "",
        params: `duration=${dur}s, ratio=${ratio}`,
      };
    }
    if (tId === "minimax" || tId === "h3") {
      return {
        prompt: [
          `[00:00-00:${String(Math.floor(midSec)).padStart(2, "0")}] ${sz.label} | ${mv.label} | ${sceneVal}，${charVal ? charVal + " " : ""}${plotVal}`,
          `[00:${String(Math.floor(midSec)).padStart(2, "0")}-00:${String(Math.ceil(dur)).padStart(2, "0")}] ${sz.label} | 光影：${lightVal}${dlgTxt ? " | 对白：" + dlgTxt : ""}${sndVal ? " | 音效：" + sndVal : ""}`,
        ].join("\n"),
        negativePrompt: look.negativePrompt || "",
        params: `duration=${dur}s, fps=${fps}`,
      };
    }
    if (tId === "wan" || tId === "happywan") {
      return {
        prompt: [
          `[GLOBAL STYLE] ${look.stylePrompt || "电影级光追质感，高精细节，自然物理光照，无字幕水印"}`,
          `[00:00-00:${String(Math.floor(midSec)).padStart(2, "0")}] ${sz.label} | ${mv.label} | ${sceneVal}，${charVal ? charVal + " " : ""}${plotVal}`,
          `[00:${String(Math.floor(midSec)).padStart(2, "0")}-00:${String(Math.ceil(dur)).padStart(2, "0")}] ${sz.label} | 稳镜承接 | 光影：${lightVal}${sndVal ? " | 纯音效：" + sndVal : ""}`,
        ].join("\n"),
        negativePrompt: look.negativePrompt || "music, BGM, dialogue, voice, subtitles, watermark, UI text",
        params: `duration=${dur}s, ratio=${ratio}`,
      };
    }
    if (tId === "jimeng" || tId === "vidu" || tId === "seedance") {
      return {
        prompt: `[0s-${dur}s] 【镜头1】${sz.label}，${mv.label}，${sceneVal}，${charVal ? charVal + " " : ""}${plotVal}，${lightVal}${dlgTxt ? "，" + dlgTxt : ""}${sndVal ? "，环境音：" + sndVal : ""}`,
        negativePrompt: look.negativePrompt || "",
        params: `duration=${dur}s, ratio=${ratio}`,
      };
    }
    if (tId === "veo" || tId === "sora" || tId === "runway" || tId === "luma") {
      return {
        prompt: `[0.0s-${dur.toFixed(1)}s] Shot 1: ${sz.en}, ${mv.en}. ${pseudo || kvLine || plotVal}. Lighting: ${lightVal}.${dlgTxt ? " Dialogue: " + dlgTxt + "." : ""}${sndVal ? " Audio: " + sndVal + "." : ""} Cinematic film still look, ${ratio}.`,
        negativePrompt: look.negativePrompt || "",
        params: `duration=${dur}s, ratio=${ratio}`,
      };
    }
    if (tId === "midjourney" || tId === "mj") {
      return {
        prompt: `${sz.en}, ${sceneVal}, ${pseudo || kvLine || plotVal}, ${lightVal}${emoVal ? ", " + emoVal : ""}, cinematic still frame, film grain --ar ${ratio} --v 6.1`,
        negativePrompt: look.negativePrompt || "lowres, blurry, watermark, text",
        params: `--ar ${ratio} --v 6.1`,
      };
    }
    if (tId === "openai" || tId === "gpt_image") {
      return {
        prompt: `电影首帧分镜画面：${sz.label}，${ent.cameraAngle || "平视"}，${ent.focalLength || "50mm"}镜头。${pseudo || kvZh || plotVal}。光影：${lightVal}。${look.stylePrompt ? "风格：" + look.stylePrompt + "。" : ""}无字幕水印。`,
        negativePrompt: look.negativePrompt || "",
        params: `ratio=${ratio}`,
      };
    }
    return {
      prompt: `[0s-${dur}s] ${sz.label} | ${mv.label} | ${pseudo || kvZh || plotVal}${lightVal ? " | 光影：" + lightVal : ""}${dlgTxt ? " | " + dlgTxt : ""}`,
      negativePrompt: look.negativePrompt || "",
      params: `duration=${dur}s, ratio=${ratio}`,
    };
  }

  function inferRefRoleFromPath(p) {
    const s = String(p || "").toLowerCase();
    if (/view|turnaround|三视/.test(s)) return "turnaround";
    if (/logo|fixed/.test(s)) return "logo";
    if (/face|leader/.test(s)) return "face";
    if (/style/.test(s)) return "style";
    if (/concept|generated/.test(s)) return "concept";
    return "ref";
  }

  function normalizeRefGallery(gallery, refImages, turnaround, mediaPath, kind) {
    const out = [];
    const seen = new Set();
    const isAudAsset = kind === "audio";
    const isVidAsset = kind === "video";
    const mediaRe = isAudAsset
      ? /\.(mp3|wav|ogg|flac|aac|m4a)$/i
      : isVidAsset
        ? /\.(mp4|mov|webm|mkv|avi|m4v)$/i
        : /\.(png|jpe?g|webp|bmp|gif)$/i;
    const defaultRole = isAudAsset ? "master" : isVidAsset ? "ref_clip" : "";
    const push = (entry) => {
      const p = String((entry && entry.path) || "").trim();
      if (!p) return;
      const norm = p.replace(/\\/g, "/").toLowerCase();
      if (seen.has(norm)) return;
      seen.add(norm);
      const base = p.split(/[\\/]/).pop() || p;
      out.push({
        id: String((entry && entry.id) || ("rg_" + out.length + "_" + norm.slice(-8).replace(/[^a-z0-9]/g, ""))),
        label: String((entry && entry.label) || base.replace(/\.[^.]+$/, "")).trim() || base,
        role: String((entry && entry.role) || defaultRole || inferRefRoleFromPath(p)),
        path: p,
        isPrimary: !!(entry && entry.isPrimary),
      });
    };
    if (Array.isArray(gallery)) gallery.forEach(push);
    if (mediaPath && mediaRe.test(mediaPath)) {
      push({ path: mediaPath, role: defaultRole || inferRefRoleFromPath(mediaPath), isPrimary: out.length === 0 });
    }
    if (!isAudAsset && !isVidAsset) {
      if (turnaround && typeof turnaround === "object") {
        if (turnaround.front) push({ path: turnaround.front, role: "turnaround", label: "正面三视图" });
        if (turnaround.side) push({ path: turnaround.side, role: "turnaround", label: "侧面三视图" });
        if (turnaround.back) push({ path: turnaround.back, role: "turnaround", label: "背面三视图" });
      }
      if (Array.isArray(refImages)) {
        refImages.forEach((rp) => push({ path: rp, role: inferRefRoleFromPath(rp) }));
      }
    }
    if (out.length && !out.some((x) => x.isPrimary)) out[0].isPrimary = true;
    return out;
  }

  function syncAssetRefFields(asset) {
    if (!asset || typeof asset !== "object") return asset;
    const kind = String(asset.kind || "");
    const gal = normalizeRefGallery(asset.refGallery, asset.refImages, asset.turnaround, asset.mediaPath, kind);
    asset.refGallery = gal;
    if (kind === "audio" || kind === "video") {
      const prim = gal.find((x) => x.isPrimary) || gal[0] || null;
      if (prim) asset.mediaPath = prim.path;
      return asset;
    }
    asset.refImages = gal.map((x) => x.path);
    const prim = gal.find((x) => x.isPrimary) || gal[0] || null;
    if (prim && (!asset.mediaPath || /\.(png|jpe?g|webp|bmp|gif)$/i.test(asset.mediaPath))) {
      asset.mediaPath = prim.path;
    }
    const ta = gal.find((x) => x.role === "turnaround") || prim;
    if (!asset.turnaround || typeof asset.turnaround !== "object") {
      asset.turnaround = { front: "", side: "", back: "" };
    }
    if (ta && !asset.turnaround.front) asset.turnaround.front = ta.path;
    return asset;
  }

  function nextTakeSuffix(takes, baseTag) {
    const list = Array.isArray(takes) ? takes : [];
    const used = new Set(list.map((t) => String((t && t.suffix) || "").trim()).filter(Boolean));
    const base = String(baseTag || "").trim();
    if (!base) {
      let n = list.length + 1;
      while (used.has(n + "#")) n++;
      return n + "#";
    }
    if (!used.has(base)) return base;
    let n = 2;
    while (used.has(base + "_" + n + "#")) n++;
    return base + "_" + n + "#";
  }

  function normalizeTake(t, idx) {
    const o = t && typeof t === "object" ? t : {};
    const stage = String(o.stage || "raw");
    const suffix = String(o.suffix || "").trim() || ((Number(idx) || 0) + 1) + "#";
    return Object.assign(
      {
        id: o.id || uid("take"),
        kind: o.kind || "video",
        path: String(o.path || ""),
        url: String(o.url || ""),
        model: String(o.model || ""),
        durationSec: Number(o.durationSec) || 0,
        lastFramePath: String(o.lastFramePath || ""),
        status: String(o.status || "candidate"),
        stage,
        suffix,
        parentTakeId: String(o.parentTakeId || ""),
        postProcess: o.postProcess && typeof o.postProcess === "object" ? clone(o.postProcess) : null,
        useCloud: !!o.useCloud,
        qa: o.qa || null,
        createdAt: o.createdAt || nowIso(),
      },
      o,
      { stage, suffix },
    );
  }

  function createDefaultAsset(over) {
    const o = over && typeof over === "object" ? over : {};
    const name = String(o.name || "未命名素材").trim() || "未命名素材";
    const handle = String(o.handle || name).replace(/^@+/, "").trim() || name;
    const kind = String(o.kind || "character");
    const legacyDesc = String(o.appearancePrompt || o.description || "");
    const audioProfile = kind === "audio"
      ? createDefaultAudioProfile(o.audioProfile || (o.audioRole ? { role: o.audioRole } : null), o.voiceBinding)
      : null;
    const voiceBinding = kind === "audio" && audioProfile
      ? Object.assign(
          { engine: audioProfile.provider || "breeze", presetId: audioProfile.voicePresetId || "", refAudio: audioProfile.refAudioPath || "" },
          o.voiceBinding || {},
        )
      : Object.assign({ engine: "breeze", presetId: "", refAudio: "" }, o.voiceBinding || {});
    const spec = createDefaultSpecForAsset(kind, Array.isArray(o.spec) ? o.spec : null, legacyDesc, audioProfile ? audioProfile.role : "");
    const derivedDesc = legacyDesc || specToPlainText(spec);
    const promptTargets = normalizePromptTargets(o.promptTargets);
    const asset = {
      id: o.id || uid("ast"),
      handle,
      kind,
      name,
      description: derivedDesc,
      appearancePrompt: derivedDesc,
      spec,
      promptTargets,
      activePromptTargetId: String(o.activePromptTargetId || (promptTargets[0] && promptTargets[0].targetId) || ""),
      negativeTags: Array.isArray(o.negativeTags) ? o.negativeTags.slice() : [],
      mediaPath: String(o.mediaPath || ""),
      turnaround: Object.assign({ front: "", side: "", back: "" }, o.turnaround || {}),
      refImages: Array.isArray(o.refImages) ? o.refImages.slice() : [],
      libraryRef: o.libraryRef && typeof o.libraryRef === "object" && (o.libraryRef.id || o.libraryRef.rel)
        ? { id: String(o.libraryRef.id || ""), rel: String(o.libraryRef.rel || ""), syncedAt: String(o.libraryRef.syncedAt || "") }
        : null,
      placeholder: o.placeholder === true ? true : undefined,
      refGallery: Array.isArray(o.refGallery) ? clone(o.refGallery) : [],
      variants: Array.isArray(o.variants) ? clone(o.variants) : [],
      audioProfile,
      videoRole: kind === "video" ? String(o.videoRole || "ref_clip") : undefined,
      voiceBinding,
      consent: Object.assign({ required: false, portraitOk: true, voiceOk: true }, o.consent || {}),
      tags: Array.isArray(o.tags) ? o.tags.slice() : [],
      rev: Math.max(1, Number(o.rev) || 1),
      updatedAt: o.updatedAt || nowIso(),
    };
    return syncAssetRefFields(asset);
  }

  function createDefaultVideoNode(over, look) {
    const lk = look || {};
    const o = over && typeof over === "object" ? over : {};
    return Object.assign(
      {
        engineType: "cloud", // "cloud" | "local_h3" | "cloud_compute"
        providerId: "",
        model: "",
        mediaMode: "auto", // "auto" | "reference" | "first_last"
        duration: 5,
        fps: Number(lk.fps) || 24,
        resolution: String(lk.resolution || "720p").toUpperCase().replace(/^AUTO$/i, "720P"),
        ratio: lk.aspectRatio || "16:9",
        audio: true,
        negativePrompt: "",
        seed: -1,
        returnLastFrame: true,
        outputFormat: "mp4",
        watermark: false,
        taskType: "auto",
        shotType: "",
        enhancePrompt: false,
        klingToolMode: "auto",
        klingKeepOriginalSound: false,
        klingHdr: "",
        extraParams: "",
        lastVideoTaskId: "",
        h3Mode: "fl2va", // "fl2va" | "r2v"
        customWorkflowId: "",
        steps: 20,
        imageEngineId: "",
        useCloudCompute: false,
      },
      o,
    );
  }

  function createDefaultTimeline(look) {
    const lk = look || {};
    return {
      fps: Number(lk.fps) || 24,
      aspectRatio: lk.aspectRatio || "16:9",
      tracks: [
        { id: "v1", kind: "video", name: "V1 主画面", muted: false, locked: false, visible: true, volume: 1.0 },
        { id: "v2", kind: "video", name: "V2 叠加", muted: false, locked: false, visible: true, volume: 1.0 },
        { id: "a1", kind: "audio", name: "A1 对白", muted: false, locked: false, visible: true, volume: 1.0 },
        { id: "a2", kind: "audio", name: "A2 音效", muted: false, locked: false, visible: true, volume: 0.85 },
        { id: "a3", kind: "audio", name: "A3 配乐", muted: false, locked: false, visible: true, volume: 0.6 },
        { id: "t1", kind: "text", name: "T1 字幕", muted: false, locked: false, visible: true, volume: 1.0 },
      ],
      clips: [],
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
    };
  }

  function createEmptyShot(over, look) {
    const o = over && typeof over === "object" ? over : {};
    const visual = String(o.promptText !== undefined ? o.promptText : o.visualPrompt || "");
    const dur = Math.max(0.5, Number(o.durationSec) || Number(o.videoNode && o.videoNode.duration) || 4.0);
    const vn = createDefaultVideoNode(Object.assign({ duration: dur }, o.videoNode || {}), look);
    const refs = Array.isArray(o.refs)
      ? clone(o.refs)
      : Array.isArray(o.assetRefs)
        ? o.assetRefs.map((r) => ({
            assetId: r.assetId,
            source: r.source || "global",
            role: r.role || "ref_image",
            variant: r.variant || "",
          }))
        : [];
    return {
      id: o.id || uid("shot"),
      code: String(o.code || "S01"),
      order: Number(o.order) || 1,
      sceneTag: String(o.sceneTag || ""),
      title: String(o.title || ""),
      shotSize: String(o.shotSize || "ms"),
      cameraMove: String(o.cameraMove || "static"),
      cameraAngle: String(o.cameraAngle || "平视"),
      focalLength: String(o.focalLength || "50mm"),
      lighting: String(o.lighting || "自然柔和日光"),
      durationSec: dur,
      promptFormat: String(o.promptFormat || "auto"),
      promptText: visual,
      visualPrompt: visual, // 旧字段镜像，保持兼容
      storyDesc: String(o.storyDesc == null ? "" : o.storyDesc),
      previzStage: createDefaultPrevizStage(o.previzStage),
      subShots: Array.isArray(o.subShots) && o.subShots.length
        ? o.subShots.map((ss, idx) => createDefaultSubShot(ss, idx))
        : [
            createDefaultSubShot(
              {
                title: String(o.title || "分镜 1"),
                durationSec: dur,
                shotSize: String(o.shotSize || "ms"),
                cameraMove: String(o.cameraMove || "static"),
                cameraAngle: String(o.cameraAngle || "平视"),
                focalLength: String(o.focalLength || "50mm"),
                lighting: String(o.lighting || "自然柔和日光"),
                description: String(o.storyDesc == null ? "" : o.storyDesc),
                dialogue: o.dialogue && o.dialogue.text ? String(o.dialogue.text) : "",
              },
              0,
            ),
          ],
      spec: createDefaultSpecForShot(o, Array.isArray(o.spec) ? o.spec : null),
      promptTargets: normalizePromptTargets(o.promptTargets),
      activePromptTargetId: String(o.activePromptTargetId || ""),
      negativePrompt: String(o.negativePrompt || ""),
      compiledPromptOverride: String(o.compiledPromptOverride || ""),
      videoPromptReview: o.videoPromptReview && typeof o.videoPromptReview === "object" ? clone(o.videoPromptReview) : null,
      videoNode: vn,
      refs,
      dialogue: Object.assign(
        {
          characterId: "",
          speakerName: "",
          text: "",
          emotion: "平静",
          voiceId: "",
          audioPath: "",
          durationSec: 0,
          transcript: "",
        },
        o.dialogue || {},
      ),
      continuity: Object.assign(
        { mode: "none", fromShotId: "", startFramePath: "", endFramePath: "" },
        o.continuity || {},
      ),
      genConfig: Object.assign(
        {
          mode: "i2v_first",
          imageEngineId: vn.imageEngineId || "",
          videoEngineId: "",
          useCloudImage: false,
          useCloudVideo: !!vn.useCloudCompute,
          variants: 1,
          seed: vn.seed,
          resolution: String(vn.resolution || "720p").toLowerCase(),
          autoRoute: true,
        },
        o.genConfig || {},
      ),
      status: String(o.status || "todo"),
      selectedTakeId: String(o.selectedTakeId || ""),
      takes: Array.isArray(o.takes) ? o.takes.map((t, i) => normalizeTake(t, i)) : [],
      postProcess: Object.assign(
        { upscaleScale: 2, upscaleTargetLongSide: 1920, upscaleModel: "", interpMultiplier: 2, useCloudCompute: false },
        o.postProcess || {},
      ),
      comments: Array.isArray(o.comments) ? clone(o.comments) : [],
      stale: !!o.stale,
      costSpent: Number(o.costSpent) || 0,
    };
  }

  function createDefaultChapter(index, title, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const look = o.look || {};
    const idx = Math.max(1, Number(index) || 1);
    return {
      id: o.id || uid("ch"),
      index: idx,
      title: String(title || `第 ${idx} 章`).trim() || `第 ${idx} 章`,
      summary: String(o.summary || ""),
      scriptText: String(o.scriptText || ""),
      targetDurationSec: Number(o.targetDurationSec) || 60,
      docs: Array.isArray(o.docs)
        ? o.docs.map(createDefaultDoc)
        : [
            createDefaultDoc({
              category: "chapter_plan",
              title: `第 ${idx} 章 方案`,
              content: "",
            }),
          ],
      assets: Array.isArray(o.assets) ? o.assets.map(createDefaultAsset) : [],
      activatedGlobalDocIds: Array.isArray(o.activatedGlobalDocIds) ? o.activatedGlobalDocIds.slice() : [],
      activatedGlobalAssetIds: Array.isArray(o.activatedGlobalAssetIds) ? o.activatedGlobalAssetIds.slice() : [],
      shots: Array.isArray(o.shots) ? o.shots.map((s) => createEmptyShot(s, look)) : [],
      timeline: o.timeline && Array.isArray(o.timeline.tracks) ? clone(o.timeline) : createDefaultTimeline(look),
    };
  }

  function createStarterWork(templateId, name, opts) {
    const tpl = PROJECT_TEMPLATES.find((t) => t.id === templateId) || PROJECT_TEMPLATES[0];
    const o = opts && typeof opts === "object" ? opts : {};
    const ratio = o.aspectRatio || tpl.aspectRatio || "16:9";
    const fps = Number(o.fps || tpl.fps) || 24;
    const resolution = o.resolution || tpl.resolution || "720p";
    const look = {
      aspectRatio: ratio,
      resolution,
      fps,
      stylePrompt: String(o.stylePrompt || "电影级质感，自然光影，画面干净无文字水印"),
      negativePrompt: String(o.negativePrompt || "低清晰度，模糊，水印，文字乱码，肢体畸形，多余手指"),
      defaultVideoEngineType: "cloud",
      defaultVideoProviderId: "",
      defaultVideoModel: "",
      defaultImageEngineId: "",
    };

    const docs = [];
    if (tpl.id !== "blank") {
      docs.push(
        createDefaultDoc({
          category: "master_plan",
          title: "作品总方案",
          content: "",
          pinned: true,
        }),
        createDefaultDoc({
          category: "lore_bible",
          title: "世界观与设定集",
          content: "",
        }),
        createDefaultDoc({
          category: "iron_rules",
          title: "制作铁律与经验",
          content: "",
          pinned: true,
          injectToPrompt: true,
        }),
      );
    }

    let initialShots = [];
    if (tpl.id === "short_drama") {
      initialShots = [
        createEmptyShot({ code: "S01", order: 1, sceneTag: "开场", title: "开场钩子", shotSize: "els", cameraMove: "push_in", durationSec: 4 }, look),
        createEmptyShot({ code: "S02", order: 2, sceneTag: "推进", title: "冲突推进", shotSize: "ms", cameraMove: "static", durationSec: 5 }, look),
        createEmptyShot({ code: "S03", order: 3, sceneTag: "悬念", title: "反转悬念", shotSize: "cu", cameraMove: "rapid_pull", durationSec: 4 }, look),
      ];
    } else if (tpl.id === "tvc_ad") {
      initialShots = [
        createEmptyShot({ code: "S01", order: 1, sceneTag: "开场", title: "吸睛开场", shotSize: "cu", cameraMove: "push_in", durationSec: 3 }, look),
        createEmptyShot({ code: "S02", order: 2, sceneTag: "卖点", title: "核心卖点", shotSize: "ecu", cameraMove: "orbit", durationSec: 4 }, look),
        createEmptyShot({ code: "S03", order: 3, sceneTag: "落版", title: "品牌落版", shotSize: "ms", cameraMove: "static", durationSec: 3 }, look),
      ];
    } else if (tpl.id === "mv") {
      initialShots = [
        createEmptyShot({ code: "S01", order: 1, sceneTag: "主歌", title: "情绪铺陈", shotSize: "ls", cameraMove: "track", durationSec: 5 }, look),
        createEmptyShot({ code: "S02", order: 2, sceneTag: "副歌", title: "高潮爆发", shotSize: "fs", cameraMove: "orbit", durationSec: 5 }, look),
      ];
    } else if (tpl.id === "doc_film") {
      initialShots = [
        createEmptyShot({ code: "S01", order: 1, sceneTag: "序幕", title: "主题镜头", shotSize: "els", cameraMove: "aerial_push", durationSec: 5 }, look),
      ];
    }

    const ch1 = createDefaultChapter(1, "第 1 章", {
      look,
      scriptText: String(o.scriptText || ""),
      activatedGlobalDocIds: docs.map((d) => d.id),
      shots: initialShots,
    });

    const ts = nowIso();
    const work = {
      schema: 3,
      id: o.id || uid("work"),
      name: String(name || "").trim() || "未命名作品",
      logline: String(o.logline || ""),
      template: tpl.id,
      workspaceDir: String(o.workspaceDir || ""),
      dashboard: createDefaultDashboard(o.dashboard),
      look,
      global: {
        docs,
        assets: [],
      },
      chapters: [ch1],
      mcpPolicy: {
        confirmBatchAbove: 10,
        confirmOverwriteSelected: true,
        enforceConsent: false,
        forbidAssetDelete: false,
      },
      tasks: [],
      approvals: [],
      auditLog: [],
      cacheIndex: {},
      createdAt: o.createdAt || ts,
      updatedAt: ts,
    };
    return ensureDashboardGridLayout(work);
  }

  // 兼容旧名
  const createStarterProject = createStarterWork;

  /* ── 4. 向后兼容迁移（schema 1/2 → schema 3）────────────────────────────── */
  function normalizeWork(raw) {
    if (!raw || typeof raw !== "object") return createStarterWork("blank", "未命名作品");
    const look = Object.assign(
      {
        aspectRatio: "16:9",
        resolution: "720p",
        fps: 24,
        stylePrompt: "电影级质感，自然光影，画面干净无文字水印",
        negativePrompt: "低清晰度，模糊，水印，文字乱码，肢体畸形，多余手指",
        defaultVideoEngineType: "cloud",
        defaultVideoProviderId: "",
        defaultVideoModel: "",
        defaultImageEngineId: "",
      },
      raw.look || {},
    );

    if (Number(raw.schema) === 3 && raw.global && Array.isArray(raw.chapters)) {
      const w = clone(raw);
      w.look = look;
      w.dashboard = createDefaultDashboard(raw.dashboard);
      w.global.docs = Array.isArray(w.global.docs) ? w.global.docs.map(createDefaultDoc) : [];
      w.global.assets = Array.isArray(w.global.assets) ? w.global.assets.map(createDefaultAsset) : [];
      if (!w.chapters.length) w.chapters = [createDefaultChapter(1, "第 1 章", { look })];
      w.chapters = w.chapters.map((ch, i) => {
        const c = createDefaultChapter(ch.index || i + 1, ch.title || `第 ${i + 1} 章`, Object.assign({}, ch, { look }));
        c.shots.forEach((sh, si) => {
          sh.order = Number(sh.order) || si + 1;
          sh.visualPrompt = sh.promptText;
        });
        return c;
      });
      if (!w.mcpPolicy) w.mcpPolicy = { confirmBatchAbove: 10, confirmOverwriteSelected: true, enforceConsent: false, forbidAssetDelete: false };
      if (!Array.isArray(w.tasks)) w.tasks = [];
      if (!Array.isArray(w.auditLog)) w.auditLog = [];
      if (!w.cacheIndex || typeof w.cacheIndex !== "object") w.cacheIndex = {};
      return ensureDashboardGridLayout(w);
    }

    // Migrate schema v1 / v2 (assets + episodes[].scenes[].shots) → v3
    const globalAssets = Array.isArray(raw.assets) ? raw.assets.map(createDefaultAsset) : [];
    const globalDocs = [];
    const eps = Array.isArray(raw.episodes) ? raw.episodes : [];
    const chapters = eps.length
      ? eps.map((ep, idx) => {
          const flatShots = [];
          for (const sc of (ep && ep.scenes) || []) {
            for (const sh of (sc && sc.shots) || []) {
              const s = createEmptyShot(
                Object.assign({}, sh, {
                  sceneTag: sh.sceneTag || (sc && (sc.title || sc.code)) || "",
                  order: flatShots.length + 1,
                  promptText: sh.promptText !== undefined ? sh.promptText : sh.visualPrompt || "",
                  refs: Array.isArray(sh.assetRefs)
                    ? sh.assetRefs.map((r) => ({ assetId: r.assetId, source: "global", role: "ref_image", variant: r.variant || "" }))
                    : [],
                }),
                look,
              );
              flatShots.push(s);
            }
          }
          const tl = createDefaultTimeline(look);
          if (ep && ep.audioMix) tl.audioMix = Object.assign(tl.audioMix, ep.audioMix);
          if (ep && ep.compliance) tl.compliance = Object.assign(tl.compliance, ep.compliance);
          return createDefaultChapter(ep.index || idx + 1, ep.title || `第 ${idx + 1} 章`, {
            id: ep.id || uid("ch"),
            scriptText: String(ep.scriptText || ""),
            targetDurationSec: Number(ep.targetDurationSec) || 60,
            activatedGlobalDocIds: globalDocs.map((d) => d.id),
            activatedGlobalAssetIds: globalAssets.map((a) => a.id),
            shots: flatShots,
            timeline: tl,
            look,
          });
        })
      : [createDefaultChapter(1, "第 1 章", { look, activatedGlobalAssetIds: globalAssets.map((a) => a.id) })];

    const migrated = {
      schema: 3,
      id: raw.id || uid("work"),
      name: String(raw.name || "未命名作品"),
      logline: String(raw.logline || ""),
      template: String(raw.template || "blank"),
      workspaceDir: String(raw.workspaceDir || ""),
      dashboard: createDefaultDashboard(raw.dashboard),
      look,
      global: { docs: globalDocs, assets: globalAssets },
      chapters,
      mcpPolicy: Object.assign(
        { confirmBatchAbove: 10, confirmOverwriteSelected: true, enforceConsent: false, forbidAssetDelete: false },
        raw.mcpPolicy || {},
      ),
      tasks: Array.isArray(raw.tasks) ? clone(raw.tasks) : [],
      approvals: Array.isArray(raw.approvals) ? clone(raw.approvals) : [],
      auditLog: Array.isArray(raw.auditLog) ? clone(raw.auditLog) : [],
      cacheIndex: raw.cacheIndex && typeof raw.cacheIndex === "object" ? clone(raw.cacheIndex) : {},
      createdAt: raw.createdAt || nowIso(),
      updatedAt: raw.updatedAt || nowIso(),
    };
    return ensureDashboardGridLayout(migrated);
  }

  /* ── 5. 定位与有效资产/文档视图 ────────────────────────────────────────── */
  function findChapter(work, chapterId) {
    if (!work || !Array.isArray(work.chapters) || !work.chapters.length) return null;
    if (!chapterId) return work.chapters[0];
    return work.chapters.find((c) => c && c.id === chapterId) || null;
  }

  function findShot(work, shotId) {
    if (!work || !shotId) return null;
    if (Array.isArray(work.chapters)) {
      for (const ch of work.chapters) {
        const idx = ((ch && ch.shots) || []).findIndex((s) => s && s.id === shotId);
        if (idx >= 0) return { chapter: ch, shot: ch.shots[idx], index: idx };
      }
    }
    // 兼容旧结构
    if (Array.isArray(work.episodes)) {
      for (const ep of work.episodes) {
        for (const sc of (ep && ep.scenes) || []) {
          const idx = ((sc && sc.shots) || []).findIndex((s) => s && s.id === shotId);
          if (idx >= 0) return { episode: ep, scene: sc, shot: sc.shots[idx], index: idx };
        }
      }
    }
    return null;
  }

  function allShotsInEpisode(ep) {
    const out = [];
    if (!ep) return out;
    if (Array.isArray(ep.shots)) {
      for (const sh of ep.shots) out.push({ scene: { code: sh.sceneTag || "CH", title: sh.sceneTag || "" }, shot: sh });
      return out;
    }
    if (Array.isArray(ep.scenes)) {
      for (const sc of ep.scenes) {
        for (const sh of (sc && sc.shots) || []) out.push({ scene: sc, shot: sh });
      }
    }
    return out;
  }

  function selectedTakeOf(shot) {
    if (!shot || !Array.isArray(shot.takes) || !shot.takes.length) return null;
    if (shot.selectedTakeId) {
      const hit = shot.takes.find((t) => t && t.id === shot.selectedTakeId);
      if (hit) return hit;
    }
    return shot.takes.find((t) => t && t.status === "selected") || shot.takes[shot.takes.length - 1];
  }

  function getChapterEffectiveAssets(work, chapter) {
    const out = [];
    const ch = chapter || (work && work.chapters && work.chapters[0]);
    const gAssets = (work && work.global && Array.isArray(work.global.assets) && work.global.assets) || [];
    const activeIds = new Set((ch && Array.isArray(ch.activatedGlobalAssetIds) ? ch.activatedGlobalAssetIds : []));
    for (const a of (ch && ch.assets) || []) {
      if (a && a.id) out.push(Object.assign({}, a, { _source: "chapter" }));
    }
    for (const a of gAssets) {
      if (a && a.id && activeIds.has(a.id)) out.push(Object.assign({}, a, { _source: "global" }));
    }
    return out;
  }

  function getChapterEffectiveDocs(work, chapter) {
    const out = [];
    const ch = chapter || (work && work.chapters && work.chapters[0]);
    const gDocs = (work && work.global && Array.isArray(work.global.docs) && work.global.docs) || [];
    const activeIds = new Set((ch && Array.isArray(ch.activatedGlobalDocIds) ? ch.activatedGlobalDocIds : []));
    for (const d of (ch && ch.docs) || []) {
      if (d && d.id) out.push(Object.assign({}, d, { _source: "chapter" }));
    }
    for (const d of gDocs) {
      if (d && d.id && activeIds.has(d.id)) out.push(Object.assign({}, d, { _source: "global" }));
    }
    return out;
  }

  function shotIsRefActive(shot, assetId) {
    if (!shot || !assetId) return false;
    const refs = Array.isArray(shot.refs) ? shot.refs : [];
    return refs.some((r) => r && r.assetId === assetId);
  }

  function assetThumbPathOf(asset) {
    if (!asset) return "";
    if (Array.isArray(asset.refGallery) && asset.refGallery.length) {
      const prim = asset.refGallery.find((g) => g && g.isPrimary && g.path);
      if (prim) return prim.path;
      const first = asset.refGallery.find((g) => g && g.path);
      if (first) return first.path;
    }
    if (asset.mediaPath) return asset.mediaPath;
    if (asset.turnaround && asset.turnaround.front) return asset.turnaround.front;
    if (Array.isArray(asset.refImages) && asset.refImages[0]) return asset.refImages[0];
    return "";
  }

  /* ── 6. 模型适配的结构化提示词系统 ────────────────────────────────────── */
  function detectPromptFormat(model, providerType) {
    const m = String(model || "").toLowerCase();
    const p = String(providerType || "").toLowerCase();
    if (/kling/.test(m) || /kling/.test(p)) return "kling45";
    if (/happywan|wan/.test(m) || /happywan/.test(p)) return "happywan";
    if (/h3|minimax|hailuo/.test(m) || /local_h3|minimax/.test(p)) return "h3";
    if (/seedance|jimeng|vidu|libtv/.test(m) || /jimeng|vidu|libtv/.test(p)) return "seedance";
    if (/veo|sora|runway|luma|pika|magi/.test(m) || /magi/.test(p)) return "veo";
    return "generic";
  }

  function resolveEffectivePromptFormat(shot) {
    const fmt = String((shot && shot.promptFormat) || "auto");
    if (fmt && fmt !== "auto") return fmt;
    const vn = (shot && shot.videoNode) || {};
    if (vn.engineType === "local_h3") return "h3";
    return detectPromptFormat(vn.model, vn.providerId);
  }

  function buildPromptTemplate(format, shot, work, chapter) {
    const s = shot || createEmptyShot();
    const lk = (work && work.look) || {};
    const fps = Number(lk.fps) || 24;
    const dur = Math.max(1, Number(s.durationSec) || 4);
    const totalFrames = Math.round(dur * fps);
    const fmt = format && format !== "auto" ? format : resolveEffectivePromptFormat(s);
    const effAssets = getChapterEffectiveAssets(work, chapter);
    const refAssets = effAssets.filter((a) => shotIsRefActive(s, a.id));
    const refHandles = refAssets.map((a) => "@" + (a.handle || a.name)).join("、");
    const sz = shotSizeInfo(s.shotSize);
    const mv = cameraMoveInfo(s.cameraMove);

    const effDocs = getChapterEffectiveDocs(work, chapter);
    const ironRules = effDocs.filter((d) => d.category === "iron_rules" && d.content && d.injectToPrompt !== false);
    const ruleLine = ironRules.length ? "严禁违背铁律：" + ironRules.map((d) => d.title).join("、") : "严禁出现水印、文字乱码、多余手指与参考图分屏边框";

    if (fmt === "kling45") {
      const half = round2(dur / 2);
      const rest = round2(dur - half);
      const f1 = Math.round(half * fps);
      const f2 = totalFrames - f1;
      return [
        `<时长> ${dur.toFixed(2)}秒 | ${fps}fps | 总${totalFrames}帧 | 2镜`,
        `<画幅比例> ${lk.aspectRatio || "16:9"}，无黑边无分屏线`,
        `<主体参考与全局挂载> ${refHandles || "@角色名"}（${ruleLine}）`,
        `<环境> 明确空间方位（画左至画右）、地面材质与常驻大气介质`,
        `<画面内容>`,
        `镜头1 · ${half.toFixed(2)}秒（${f1}帧） | A机位 | ${sz.label}`,
        `${mv.label}，${refHandles || "@主体"} 执行核心动作，明确起手与表情触发。`,
        `【光影与特效/介质联动】${s.lighting || "自然柔和日光"}，光源打亮主体边缘与地面反光。`,
        `镜头2 · ${rest.toFixed(2)}秒（${f2}帧） | B机位 | 中近景`,
        `承接动作落点与视线方向，稳定收尾。`,
        `【本段终态】记录主体最终站位、朝向与环境状态，供下一镜接戏。`,
        `<声音> 环境底声 + 动作拟音 + ${s.dialogue && s.dialogue.text ? `对白：「${s.dialogue.text}」` : "无对白（呼吸/环境）"}`,
      ].join("\n");
    }

    if (fmt === "h3") {
      const half = Math.max(0.5, round2(dur / 2));
      const pad = (x) => `00:${String(Math.floor(x)).padStart(2, "0")}`;
      return [
        `[${pad(0)}-${pad(half)}] ${sz.label} | ${s.cameraAngle || "平视"} | ${mv.label}`,
        `${refHandles || "@主体"} 入画，${s.lighting || "自然柔和日光"}，动作清晰自然。`,
        `[${pad(half)}-${pad(dur)}] 动作推进与情绪细节，${s.dialogue && s.dialogue.text ? `对白：“${s.dialogue.text}”` : "环境音与拟音同步"}。`,
        `【禁止项】${ruleLine}`,
      ].join("\n");
    }

    if (fmt === "seedance") {
      const half = round2(dur / 2);
      return [
        `[0s-${half}s] 【镜头1 · ${sz.label}】${mv.label}，${refHandles || "@主体"} 动作起手，光线：${s.lighting || "自然柔和日光"}。`,
        `[${half}s-${dur}s] 【镜头2 · 中近景】情绪与动作延续，${s.dialogue && s.dialogue.text ? `音效/台词：「${s.dialogue.text}」` : "自然环境底声"}。`,
        `【反向约束】${ruleLine}`,
      ].join("\n");
    }

    if (fmt === "veo") {
      const half = round2(dur / 2);
      return [
        `[0.0s-${half.toFixed(1)}s] Shot 1 (${sz.en}, ${s.focalLength || "50mm"}, ${mv.en}): ${refHandles || "@Subject"} in cinematic frame, ${s.lighting || "soft natural lighting"}.`,
        `[${half.toFixed(1)}s-${dur.toFixed(1)}s] Shot 2 (continuation): Natural motion follow-through, crisp focus, ambient soundscape.`,
        `[Constraints] No watermark, no text overlay, no split screen.`,
      ].join("\n");
    }

    return [
      `[0s-${dur}s] 【${sz.label} / ${mv.label} / ${s.focalLength || "50mm"}】`,
      `${refHandles || "@主体"} 画面描述，光线：${s.lighting || "自然柔和日光"}。`,
      `<声音> ${s.dialogue && s.dialogue.text ? `对白：「${s.dialogue.text}」` : "环境音与动作拟音"}`,
      `【约束】${ruleLine}`,
    ].join("\n");
  }

  /* ── 7. 提示词时间/帧段落解析与覆盖率自查 ──────────────────────────────── */
  function parseClockToSec(str) {
    const parts = String(str || "").trim().split(":").map(Number);
    if (parts.length === 2 && parts.every(Number.isFinite)) return parts[0] * 60 + parts[1];
    if (parts.length === 3 && parts.every(Number.isFinite)) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    return NaN;
  }

  function parsePromptSegments(text, targetDurationSec, fps) {
    const src = String(text || "").replace(/\r\n?/g, "\n");
    const lines = src.split("\n");
    const targetDur = Math.max(0.5, Number(targetDurationSec) || 4);
    const rate = Math.max(1, Number(fps) || 24);
    const totalFrames = Math.round(targetDur * rate);
    const segments = [];
    const frameMismatches = [];

    let seqCursor = 0;
    let foundSequential = false;

    const reClockRange = /\[?\s*(\d{1,2}:\d{2}(?:\.\d+)?)\s*[-–~至到]\s*(\d{1,2}:\d{2}(?:\.\d+)?)\s*\]?/;
    const reSecRange = /\[?\s*(\d+(?:\.\d+)?)\s*(?:s|sec|秒)?\s*[-–~至到]\s*(\d+(?:\.\d+)?)\s*(s|sec|秒)\s*\]?/i;
    const reFrameRange = /\[?\s*(\d+)\s*(?:f|帧)?\s*[-–~至到]\s*(\d+)\s*(f|帧)\s*\]?/i;
    const reKlingShot = /(?:镜头|Shot)\s*(\d+)\s*[·•:\-：|]\s*(\d+(?:\.\d+)?)\s*(?:s|sec|秒)(?:\s*[（(]\s*(\d+)\s*(?:f|帧)\s*[）)])?/i;

    lines.forEach((line, lineIndex) => {
      const t = line.trim();
      if (!t) return;

      let m;
      if ((m = t.match(reKlingShot))) {
        foundSequential = true;
        const dur = Number(m[2]);
        const declaredFrames = m[3] !== undefined ? Number(m[3]) : null;
        const startSec = round3(seqCursor);
        const endSec = round3(seqCursor + dur);
        const startFrame = Math.round(startSec * rate);
        const endFrame = Math.round(endSec * rate);
        const expectedFrames = Math.round(dur * rate);
        let status = "ok";
        if (declaredFrames !== null && Math.abs(declaredFrames - expectedFrames) > 1) {
          frameMismatches.push({
            lineIndex,
            label: `镜头${m[1]}`,
            declaredFrames,
            expectedFrames,
            durationSec: dur,
          });
          status = "warn";
        }
        segments.push({
          id: `seg_${lineIndex}`,
          lineIndex,
          label: `镜头${m[1]}`,
          text: t.slice(0, 64),
          startSec,
          endSec,
          durationSec: round3(dur),
          startFrame,
          endFrame,
          declaredFrames,
          kind: "kling_shot",
          status,
        });
        seqCursor = endSec;
        return;
      }

      if ((m = t.match(reClockRange))) {
        const s = parseClockToSec(m[1]);
        const e = parseClockToSec(m[2]);
        if (Number.isFinite(s) && Number.isFinite(e) && e > s) {
          segments.push({
            id: `seg_${lineIndex}`,
            lineIndex,
            label: `${m[1]}-${m[2]}`,
            text: t.slice(0, 64),
            startSec: round3(s),
            endSec: round3(e),
            durationSec: round3(e - s),
            startFrame: Math.round(s * rate),
            endFrame: Math.round(e * rate),
            kind: "timecode",
            status: "ok",
          });
        }
        return;
      }

      if ((m = t.match(reSecRange))) {
        const s = Number(m[1]);
        const e = Number(m[2]);
        if (Number.isFinite(s) && Number.isFinite(e) && e > s) {
          segments.push({
            id: `seg_${lineIndex}`,
            lineIndex,
            label: `${s}s-${e}s`,
            text: t.slice(0, 64),
            startSec: round3(s),
            endSec: round3(e),
            durationSec: round3(e - s),
            startFrame: Math.round(s * rate),
            endFrame: Math.round(e * rate),
            kind: "seconds",
            status: "ok",
          });
        }
        return;
      }

      if ((m = t.match(reFrameRange))) {
        const f1 = Number(m[1]);
        const f2 = Number(m[2]);
        if (Number.isFinite(f1) && Number.isFinite(f2) && f2 > f1) {
          const s = round3(f1 / rate);
          const e = round3(f2 / rate);
          segments.push({
            id: `seg_${lineIndex}`,
            lineIndex,
            label: `${f1}f-${f2}f`,
            text: t.slice(0, 64),
            startSec: s,
            endSec: e,
            durationSec: round3(e - s),
            startFrame: f1,
            endFrame: f2,
            kind: "frames",
            status: "ok",
          });
        }
      }
    });

    if (!segments.length) {
      return {
        targetDurationSec: targetDur,
        fps: rate,
        totalFrames,
        segments: [],
        gaps: [{ startSec: 0, endSec: targetDur, durationSec: targetDur }],
        overlaps: [],
        overflowSec: 0,
        frameMismatches: [],
        totalParsedSec: 0,
        coveredSec: 0,
        coveragePct: 0,
        status: "none",
        sequential: foundSequential,
      };
    }

    const sorted = segments.slice().sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);
    const gaps = [];
    const overlaps = [];
    const EPS = 0.08;
    let cursor = 0;
    let covered = 0;
    let maxEnd = 0;

    for (let i = 0; i < sorted.length; i++) {
      const seg = sorted[i];
      if (seg.startSec > cursor + EPS) {
        const gEnd = Math.min(targetDur, seg.startSec);
        if (gEnd > cursor + EPS) {
          gaps.push({ startSec: round3(cursor), endSec: round3(gEnd), durationSec: round3(gEnd - cursor) });
        }
      } else if (seg.startSec < cursor - EPS && i > 0) {
        const oEnd = Math.min(cursor, seg.endSec);
        overlaps.push({ startSec: round3(seg.startSec), endSec: round3(oEnd), durationSec: round3(oEnd - seg.startSec), segId: seg.id });
        seg.status = "overlap";
      }
      if (seg.endSec > targetDur + EPS) {
        seg.status = "overflow";
      }
      const effStart = Math.max(0, Math.min(targetDur, Math.max(cursor, seg.startSec)));
      const effEnd = Math.max(0, Math.min(targetDur, seg.endSec));
      if (effEnd > effStart) covered += effEnd - effStart;
      if (seg.endSec > cursor) cursor = seg.endSec;
      if (seg.endSec > maxEnd) maxEnd = seg.endSec;
    }

    if (cursor < targetDur - EPS) {
      gaps.push({ startSec: round3(cursor), endSec: round3(targetDur), durationSec: round3(targetDur - cursor) });
    }

    const overflowSec = maxEnd > targetDur + EPS ? round3(maxEnd - targetDur) : 0;
    const coveragePct = Math.min(100, Math.round((covered / Math.max(0.001, targetDur)) * 100));
    let status = "complete";
    if (overflowSec > 0 || overlaps.length > 0) status = "overflow";
    else if (gaps.length > 0) status = "partial";
    else if (frameMismatches.length > 0) status = "warn";

    return {
      targetDurationSec: targetDur,
      fps: rate,
      totalFrames,
      segments,
      gaps,
      overlaps,
      overflowSec,
      frameMismatches,
      totalParsedSec: round3(maxEnd),
      coveredSec: round3(covered),
      coveragePct,
      status,
      sequential: foundSequential,
    };
  }

  /* ── 8. 结构化提示词分词器（用于代码高亮编辑器 & Hover）──────────────── */
  const CAMERA_KW_RE =
    /(?:大远景|极远景|远景|全景|中近景|中景|近景|特写|大特写|过肩|主观视角|平视|仰拍|俯拍|鸟瞰|荷兰角|缓推|拉远|急速拉远|航拍|摇镜|跟拍|环绕|甩镜|手持|升镜|滑轨|摇臂|飞猫|推镜头|拉镜头|镜头呼吸|焦点呼吸|\b(?:extreme close-up|close-up|medium shot|wide shot|dolly|push-in|pull-out|tracking|orbit|pan|whip pan|handheld|crane|POV)\b)/gi;
  const AUDIO_KW_RE =
    /(?:环境底声|硬质拟音|拟音|听觉真空|绝对静音|静音|抽真空|配乐|BGM|音效|呼吸|闷哼|衣袂|风声|雨声|脚步声|对白|台词|\b(?:ambient|foley|silence|SFX|BGM|dialogue|voiceover)\b)/gi;
  const RULE_KW_RE = /(?:严禁|禁止|绝不|不得|避免|铁律|\b(?:do not|no watermark|forbid|avoid|constraints?)\b)/gi;
  const SECTION_TAG_RE = /(<\/?[A-Za-z0-9_\u4e00-\u9fa5·\s-]{1,20}>|【[^】\n]{1,36}】)/g;
  const TIME_SEG_RE =
    /(?:(?:镜头|Shot)\s*\d+\s*[·•:\-：|]\s*\d+(?:\.\d+)?\s*(?:s|sec|秒)(?:\s*[（(]\s*\d+\s*(?:f|帧)\s*[）)])?|\[\s*\d{1,2}:\d{2}(?:\.\d+)?\s*[-–~至到]\s*\d{1,2}:\d{2}(?:\.\d+)?\s*\]|\[\s*\d+(?:\.\d+)?\s*(?:s|sec|秒)?\s*[-–~至到]\s*\d+(?:\.\d+)?\s*(?:s|sec|秒)\s*\]|\[\s*\d+\s*(?:f|帧)?\s*[-–~至到]\s*\d+\s*(?:f|帧)\s*\])/gi;
  const ASSET_REF_RE = /@([^\s@，。！？；：、“”‘’（）()\[\],.;:!?"'<>【】|]{1,32})/g;

  function findAssetByHandle(raw, assets, shot) {
    const q = String(raw || "").trim().replace(/^@+/, "");
    if (!q) return null;
    const ql = q.toLowerCase();
    const list = Array.isArray(assets) ? assets : [];
    const activeIds = new Set(
      (shot && (Array.isArray(shot.refs) ? shot.refs : Array.isArray(shot.assetRefs) ? shot.assetRefs : []) || [])
        .map((r) => r && r.assetId)
        .filter(Boolean),
    );
    // 1. 精确匹配（忽略大小写）
    const exact = list.find((a) => {
      if (!a) return false;
      const h = String(a.handle || "").trim().replace(/^@+/, "").toLowerCase();
      const n = String(a.name || "").trim().toLowerCase();
      const id = String(a.id || "").trim().toLowerCase();
      return (h && h === ql) || (n && n === ql) || (id && id === ql);
    });
    if (exact) return exact;
    // 2. 序号别名（图1 / 图片1 / Image1 / 参考1）
    const idxM = /^(?:图|图片|image|img|参考|参考图)\s*(\d+)$/i.exec(q);
    if (idxM) {
      const idx = Number(idxM[1]) - 1;
      if (idx >= 0) {
        const refList = shot && (Array.isArray(shot.refs) ? shot.refs : Array.isArray(shot.assetRefs) ? shot.assetRefs : []);
        if (refList && refList[idx] && refList[idx].assetId) {
          const hitRef = list.find((a) => a && a.id === refList[idx].assetId);
          if (hitRef) return hitRef;
        }
        if (list[idx]) return list[idx];
      }
    }
    // 3. 编号前缀匹配（如 @S01 → S01_border_forest_calm、@P04C → P04C_camera_seg01_ref）
    const prefixHits = list.filter((a) => {
      if (!a) return false;
      const h = String(a.handle || "").trim().replace(/^@+/, "").toLowerCase();
      const n = String(a.name || "").trim().toLowerCase();
      const matchPrefix = (s) =>
        s &&
        s.length > ql.length &&
        s.startsWith(ql) &&
        /^[_·\-\s]/.test(s.slice(ql.length));
      return matchPrefix(h) || matchPrefix(n);
    });
    if (prefixHits.length) {
      const refFirst = prefixHits.find((a) => activeIds.has(a.id));
      return refFirst || prefixHits[0];
    }
    return null;
  }

  function tokenizeStructuredPrompt(text, effectiveAssets, shot) {
    const src = String(text || "");
    const assets = Array.isArray(effectiveAssets) ? effectiveAssets : [];
    const tokens = [];
    if (!src) return tokens;

    const rules = [
      { type: "time_seg", re: TIME_SEG_RE },
      { type: "section_tag", re: SECTION_TAG_RE },
      { type: "asset_ref", re: ASSET_REF_RE },
      { type: "rule_kw", re: RULE_KW_RE },
      { type: "camera_kw", re: CAMERA_KW_RE },
      { type: "audio_kw", re: AUDIO_KW_RE },
    ];

    // 收集所有命中并按优先级/起始位置做非重叠覆盖
    const matches = [];
    rules.forEach((rule, prio) => {
      const re = new RegExp(rule.re.source, rule.re.flags);
      let m;
      while ((m = re.exec(src))) {
        if (!m[0]) break;
        matches.push({ start: m.index, end: m.index + m[0].length, prio, type: rule.type, text: m[0], cap: m[1] || "" });
      }
    });
    matches.sort((a, b) => a.start - b.start || a.prio - b.prio || b.end - a.end);

    let cursor = 0;
    for (const hit of matches) {
      if (hit.start < cursor) continue;
      if (hit.start > cursor) {
        tokens.push({ type: "plain", text: src.slice(cursor, hit.start), start: cursor, end: hit.start });
      }
      if (hit.type === "asset_ref") {
        const asset = findAssetByHandle(hit.cap, assets, shot);
        tokens.push({
          type: "asset_ref",
          text: hit.text,
          handle: hit.cap,
          start: hit.start,
          end: hit.end,
          resolved: !!asset,
          assetId: asset ? asset.id : "",
          assetKind: asset ? asset.kind : "",
          source: asset ? asset._source || "global" : "",
          referenced: asset ? shotIsRefActive(shot, asset.id) : false,
        });
      } else {
        tokens.push({ type: hit.type, text: hit.text, start: hit.start, end: hit.end });
      }
      cursor = hit.end;
    }
    if (cursor < src.length) {
      tokens.push({ type: "plain", text: src.slice(cursor), start: cursor, end: src.length });
    }
    return tokens;
  }

  /* ── 9. @ 引用解析、授权检查与编译 ────────────────────────────────────── */
  function parseAssetHandles(text, assets) {
    const list = Array.isArray(assets) ? assets : [];
    const src = String(text || "");
    const re = new RegExp(ASSET_REF_RE.source, "g");
    const found = [];
    const seen = new Set();
    let m;
    while ((m = re.exec(src))) {
      const asset = findAssetByHandle(m[1], list);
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
    const refs = Array.isArray(shot && shot.refs)
      ? shot.refs
      : Array.isArray(shot && shot.assetRefs)
        ? shot.assetRefs
        : [];
    for (const ref of refs) {
      if (!ref || !ref.assetId) continue;
      const a = list.find((x) => x && x.id === ref.assetId);
      if (a) {
        map.set(a.id, {
          asset: a,
          variant: ref.variant || "",
          role: ref.role || defaultRefRoleForAsset(a),
          source: ref.source || a._source || "global",
        });
      }
    }
    const inline = parseAssetHandles((shot && (shot.promptText || shot.visualPrompt)) || "", list);
    for (const a of inline) {
      if (!map.has(a.id)) {
        map.set(a.id, { asset: a, variant: "", role: defaultRefRoleForAsset(a), source: a._source || "global" });
      }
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
    if (shot && shot.continuity && shot.continuity.startFramePath) push(shot.continuity.startFramePath);
    for (const { asset, variant, role } of resolveShotAssets(shot, assets)) {
      if (role === "ref_video" || role === "ref_audio" || role === "doc") continue;
      if (variant && Array.isArray(asset.variants)) {
        const v = asset.variants.find((x) => x && (x.name === variant || x.id === variant));
        if (v && v.image) push(v.image);
      }
      const thumb = assetThumbPathOf(asset);
      if (thumb && /\.(png|jpe?g|webp|bmp|gif)$/i.test(thumb)) push(thumb);
      if (Array.isArray(asset.refImages)) asset.refImages.forEach(push);
    }
    return out;
  }

  // 支持旧签名 compileShotPrompt(shot, project, targetDialect) 及新签名 compileShotPrompt(shot, work, chapter, targetFormat)
  function compileShotPrompt(shot, workOrProject, chapterOrDialect, maybeFormat) {
    const p = workOrProject || {};
    const look = p.look || {};
    let chapter = null;
    let targetDialect = "generic";
    if (typeof chapterOrDialect === "string") {
      targetDialect = chapterOrDialect;
    } else if (chapterOrDialect && typeof chapterOrDialect === "object") {
      chapter = chapterOrDialect;
      targetDialect = maybeFormat || (shot && shot.promptFormat) || "auto";
    }
    if (targetDialect === "auto") targetDialect = resolveEffectivePromptFormat(shot);

    const assets = chapter
      ? getChapterEffectiveAssets(p, chapter)
      : p.global && Array.isArray(p.global.assets)
        ? p.global.assets
        : Array.isArray(p.assets)
          ? p.assets
          : [];
    const docs = chapter ? getChapterEffectiveDocs(p, chapter) : (p.global && p.global.docs) || [];
    const ironDocs = docs.filter((d) => d && d.category === "iron_rules" && d.injectToPrompt !== false && d.content);

    const sz = shotSizeInfo(shot && shot.shotSize);
    const mv = cameraMoveInfo(shot && shot.cameraMove);
    const resolved = resolveShotAssets(shot, assets);
    const dialect = String(targetDialect || "generic").toLowerCase();

    const targets = Array.isArray(shot && shot.promptTargets) ? shot.promptTargets : [];
    const activeTarget = targets.find((t) => t && t.targetId === targetDialect && String(t.prompt || "").trim())
      || (shot && shot.activePromptTargetId ? targets.find((t) => t && t.targetId === shot.activePromptTargetId && String(t.prompt || "").trim()) : null)
      || null;
    const rawFromShot = String((shot && (shot.promptText !== undefined ? shot.promptText : shot.visualPrompt)) || "").trim();
    const rawText = activeTarget
      ? String(activeTarget.prompt).trim()
      : rawFromShot || String((shot && shot.storyDesc) || "").trim();
    const override = String((shot && shot.compiledPromptOverride) || "").trim();
    const negParts = [];
    const seenNeg = new Set();
    const pushNeg = (v) => {
      const s = String(v || "").trim();
      if (s && !seenNeg.has(s)) { seenNeg.add(s); negParts.push(s); }
    };
    if (look.negativePrompt) pushNeg(look.negativePrompt);
    if (shot && shot.videoNode && shot.videoNode.negativePrompt) pushNeg(shot.videoNode.negativePrompt);
    if (shot && shot.negativePrompt) pushNeg(shot.negativePrompt);
    if (activeTarget && activeTarget.negativePrompt) pushNeg(activeTarget.negativePrompt);

    let body = rawText;
    const charDescs = [];
    const refImages = [];
    const refVideos = [];
    const refAudios = [];
    let firstFrame = String((shot && shot.continuity && shot.continuity.startFramePath) || "");
    let lastFrame = String((shot && shot.continuity && shot.continuity.endFramePath) || "");
    const seenImg = new Set();
    const pushImg = (fp) => {
      const s = String(fp || "").trim();
      if (s && !seenImg.has(s)) { seenImg.add(s); refImages.push(s); }
    };
    if (firstFrame) pushImg(firstFrame);

    for (const item of resolved) {
      const { asset, variant, role } = item;
      const tag = "@" + (asset.handle || asset.name);
      let desc = asset.appearancePrompt || asset.description || "";
      if (variant && Array.isArray(asset.variants)) {
        const v = asset.variants.find((x) => x && (x.name === variant || x.id === variant));
        if (v && v.prompt) desc = [desc, "造型：" + v.prompt].filter(Boolean).join("，");
      }
      if (desc) {
        charDescs.push(asset.name + "（" + desc + "）");
        if (body.includes(tag)) body = body.split(tag).join(asset.name + "（" + desc + "）");
        if (asset.name !== asset.handle && body.includes("@" + asset.name)) {
          body = body.split("@" + asset.name).join(asset.name + "（" + desc + "）");
        }
      }
      if (Array.isArray(asset.negativeTags)) asset.negativeTags.forEach((nt) => { if (nt) negParts.push(nt); });

      const thumb = assetThumbPathOf(asset);
      if (role === "first_frame" && thumb) {
        firstFrame = thumb;
        pushImg(thumb);
      } else if (role === "last_frame" && thumb) {
        lastFrame = thumb;
      } else if (role === "ref_video" && asset.mediaPath) {
        if (!refVideos.includes(asset.mediaPath)) refVideos.push(asset.mediaPath);
      } else if (role === "ref_audio" && (asset.mediaPath || (asset.voiceBinding && asset.voiceBinding.refAudio))) {
        const ap = asset.mediaPath || asset.voiceBinding.refAudio;
        if (!refAudios.includes(ap)) refAudios.push(ap);
      } else if (role !== "doc") {
        if (thumb && /\.(png|jpe?g|webp|bmp|gif)$/i.test(thumb)) pushImg(thumb);
        if (Array.isArray(asset.refImages)) asset.refImages.forEach(pushImg);
      }
    }

    const unresolvedHandles = [];
    const hRe = new RegExp(ASSET_REF_RE.source, "g");
    let hm;
    while ((hm = hRe.exec(rawText))) {
      if (!findAssetByHandle(hm[1], assets) && !unresolvedHandles.includes(hm[1])) unresolvedHandles.push(hm[1]);
    }

    let prompt = override;
    if (!prompt) {
      const hasStructuredHeader = /<时长>|<画面内容>|镜头\s*\d+\s*·|\[\s*\d+(?:\.\d+)?\s*(?:s|秒|:)/i.test(body);
      if (hasStructuredHeader) {
        prompt = body;
      } else {
        const parts = [];
        if (dialect === "h3" || dialect === "kling45" || dialect === "kling" || dialect === "seedance") {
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
      if (ironDocs.length && !/铁律约束/.test(prompt)) {
        const briefRules = ironDocs
          .map((d) => String(d.content).replace(/\s+/g, " ").trim().slice(0, 180))
          .filter(Boolean)
          .join("；");
        if (briefRules) prompt += `\n【铁律约束】${briefRules}`;
      }
    }

    return {
      dialect,
      prompt,
      negative: Array.from(new Set(negParts.map((s) => String(s || "").trim()).filter(Boolean))).join("，"),
      refImages,
      refVideos,
      refAudios,
      firstFrame,
      lastFrame,
      resolvedAssets: resolved.map((r) => ({ id: r.asset.id, name: r.asset.name, kind: r.asset.kind, role: r.role, source: r.source, variant: r.variant })),
      unresolvedHandles,
      activeIronRules: ironDocs.map((d) => ({ id: d.id, title: d.title })),
      charSummary: charDescs.join("；"),
    };
  }

  /* ── 10. 轻量级 NLE 时间轴纯内核（对齐 Bcut / OpenCut 模型）──────────────── */
  function normalizeTimeline(tl, look) {
    if (!tl || !Array.isArray(tl.tracks)) return createDefaultTimeline(look);
    const out = clone(tl);
    if (!Array.isArray(out.clips)) out.clips = [];
    if (!out.audioMix) out.audioMix = createDefaultTimeline(look).audioMix;
    if (!out.compliance) out.compliance = createDefaultTimeline(look).compliance;
    return out;
  }

  function syncTimelineFromShots(chapter, work, mode) {
    const ch = chapter || {};
    const look = (work && work.look) || {};
    const tl = normalizeTimeline(ch.timeline, look);
    const shots = Array.isArray(ch.shots) ? ch.shots : [];
    const preserveCustom = mode === "append_missing";

    if (!preserveCustom) {
      tl.clips = tl.clips.filter((c) => c && c.trackId !== "v1" && c.trackId !== "a1" && c.trackId !== "t1" && !c.fromShotId);
    }
    const existingShotIds = new Set(tl.clips.filter((c) => c && c.fromShotId && c.trackId === "v1").map((c) => c.fromShotId));
    let cursor = 0;
    if (preserveCustom) {
      for (const c of tl.clips) {
        if (c.trackId === "v1") cursor = Math.max(cursor, (Number(c.timelineStartSec) || 0) + (Number(c.durationSec) || 0));
      }
    }

    for (const sh of shots) {
      if (!sh || (preserveCustom && existingShotIds.has(sh.id))) continue;
      const take = selectedTakeOf(sh);
      const mediaPath = (take && take.path) || (sh.continuity && sh.continuity.startFramePath) || "";
      const dur = Math.max(0.5, Number(sh.durationSec) || 4);
      const isImg = /\.(png|jpe?g|webp|bmp|gif)$/i.test(mediaPath);
      tl.clips.push({
        id: uid("clip"),
        trackId: "v1",
        fromShotId: sh.id,
        kind: isImg ? "image" : "video",
        label: sh.title ? `${sh.code} · ${sh.title}` : sh.code,
        path: mediaPath,
        timelineStartSec: round3(cursor),
        sourceInSec: 0,
        sourceOutSec: round3(dur),
        durationSec: round3(dur),
        sourceDurationSec: round3((take && Number(take.durationSec)) || dur),
        speed: 1,
        volume: 1,
        muted: false,
      });

      const dlg = sh.dialogue || {};
      if (dlg.audioPath) {
        const aDur = Math.min(dur, Math.max(0.5, Number(dlg.durationSec) || dur));
        tl.clips.push({
          id: uid("clip"),
          trackId: "a1",
          fromShotId: sh.id,
          kind: "audio",
          label: `${sh.code} 对白`,
          path: dlg.audioPath,
          timelineStartSec: round3(cursor),
          sourceInSec: 0,
          sourceOutSec: round3(aDur),
          durationSec: round3(aDur),
          sourceDurationSec: round3(Number(dlg.durationSec) || aDur),
          speed: 1,
          volume: 1,
          muted: false,
        });
      }
      if (String(dlg.text || "").trim()) {
        const tDur = Math.min(dur, Math.max(0.8, Number(dlg.durationSec) || dur));
        tl.clips.push({
          id: uid("clip"),
          trackId: "t1",
          fromShotId: sh.id,
          kind: "text",
          label: String(dlg.text).slice(0, 24),
          text: String(dlg.text),
          path: "",
          timelineStartSec: round3(cursor),
          sourceInSec: 0,
          sourceOutSec: round3(tDur),
          durationSec: round3(tDur),
          speed: 1,
          volume: 1,
          muted: false,
        });
      }
      cursor = round3(cursor + dur);
    }

    tl.clips.sort((a, b) => a.timelineStartSec - b.timelineStartSec);
    return tl;
  }

  function timelineDurationSec(timeline) {
    const tl = timeline || {};
    let maxEnd = 0;
    for (const c of tl.clips || []) {
      const end = (Number(c.timelineStartSec) || 0) + Math.max(0.1, Number(c.durationSec) || 0);
      if (end > maxEnd) maxEnd = end;
    }
    return round3(maxEnd);
  }

  function computeSnapTime(timeline, rawSec, pxPerSec, excludeClipId, playheadSec, snapPx) {
    const raw = Math.max(0, Number(rawSec) || 0);
    const zoom = Math.max(0.2, Number(pxPerSec) || 60);
    const threshold = (Number(snapPx) > 0 ? Number(snapPx) : 8) / zoom;
    const candidates = [{ sec: 0, prio: 3 }];
    if (Number.isFinite(Number(playheadSec))) {
      candidates.push({ sec: Math.max(0, Number(playheadSec)), prio: 1 });
    }
    for (const c of (timeline && timeline.clips) || []) {
      if (!c || c.id === excludeClipId) continue;
      const st = Math.max(0, Number(c.timelineStartSec) || 0);
      const ed = st + Math.max(0.05, Number(c.durationSec) || 0);
      candidates.push({ sec: st, prio: 2 }, { sec: ed, prio: 2 });
    }

    let best = null;
    for (const cand of candidates) {
      const dist = Math.abs(cand.sec - raw);
      if (dist <= threshold) {
        if (!best || dist < best.dist - 0.0001 || (Math.abs(dist - best.dist) <= 0.0001 && cand.prio < best.prio)) {
          best = { sec: cand.sec, dist, prio: cand.prio };
        }
      }
    }
    if (best) return { timeSec: round3(best.sec), snapped: true, guideSec: round3(best.sec) };
    return { timeSec: round3(raw), snapped: false, guideSec: null };
  }

  function applyTimelineOp(timeline, op) {
    const tl = normalizeTimeline(timeline);
    const o = op && typeof op === "object" ? op : {};
    const type = String(o.type || o.op || "");
    const clips = tl.clips;

    if (type === "add_clip") {
      const dur = Math.max(0.1, Number(o.durationSec) || 3);
      const c = {
        id: o.id || uid("clip"),
        trackId: String(o.trackId || "v1"),
        fromShotId: String(o.fromShotId || ""),
        kind: String(o.kind || "video"),
        label: String(o.label || "片段"),
        text: String(o.text || ""),
        path: String(o.path || ""),
        timelineStartSec: round3(Math.max(0, Number(o.timelineStartSec) || 0)),
        sourceInSec: round3(Math.max(0, Number(o.sourceInSec) || 0)),
        sourceOutSec: round3(Math.max(0.1, Number(o.sourceOutSec) || dur)),
        durationSec: round3(dur),
        sourceDurationSec: round3(Math.max(dur, Number(o.sourceDurationSec) || dur)),
        speed: Math.max(0.25, Math.min(4, Number(o.speed) || 1)),
        volume: Number.isFinite(Number(o.volume)) ? Math.max(0, Math.min(2, Number(o.volume))) : 1,
        muted: !!o.muted,
      };
      clips.push(c);
      return { ok: true, timeline: tl, clip: c };
    }

    if (type === "update_clip") {
      const c = clips.find((x) => x && x.id === o.clipId);
      if (!c) return { ok: false, error: "片段不存在" };
      if (o.label !== undefined) c.label = String(o.label);
      if (o.text !== undefined) c.text = String(o.text);
      if (o.path !== undefined) c.path = String(o.path);
      if (o.volume !== undefined) c.volume = Math.max(0, Math.min(2, Number(o.volume) || 0));
      if (o.muted !== undefined) c.muted = !!o.muted;
      if (o.speed !== undefined) {
        const nextSpeed = Math.max(0.25, Math.min(4, Number(o.speed) || 1));
        const srcSpan = Math.max(0.1, (Number(c.sourceOutSec) || c.durationSec) - (Number(c.sourceInSec) || 0));
        c.speed = nextSpeed;
        c.durationSec = round3(srcSpan / nextSpeed);
      }
      return { ok: true, timeline: tl, clip: c };
    }

    if (type === "move_clip") {
      const c = clips.find((x) => x && x.id === o.clipId);
      if (!c) return { ok: false, error: "片段不存在" };
      if (o.timelineStartSec !== undefined) c.timelineStartSec = round3(Math.max(0, Number(o.timelineStartSec) || 0));
      if (o.trackId) {
        const targetTrack = tl.tracks.find((t) => t.id === o.trackId);
        if (targetTrack) c.trackId = targetTrack.id;
      }
      return { ok: true, timeline: tl, clip: c };
    }

    if (type === "trim_clip") {
      const c = clips.find((x) => x && x.id === o.clipId);
      if (!c) return { ok: false, error: "片段不存在" };
      const speed = Math.max(0.25, Number(c.speed) || 1);
      const minDur = 0.2;
      const side = o.side === "left" ? "left" : "right";
      const curStart = Number(c.timelineStartSec) || 0;
      const curDur = Math.max(minDur, Number(c.durationSec) || minDur);
      const curEnd = curStart + curDur;
      const srcIn = Number(c.sourceInSec) || 0;
      const srcOut = Number(c.sourceOutSec) || srcIn + curDur * speed;

      if (side === "left") {
        const targetStart = Math.max(0, Math.min(curEnd - minDur, Number(o.toSec)));
        const deltaTl = targetStart - curStart;
        const nextSrcIn = Math.max(0, srcIn + deltaTl * speed);
        const realDelta = (nextSrcIn - srcIn) / speed;
        c.timelineStartSec = round3(curStart + realDelta);
        c.sourceInSec = round3(nextSrcIn);
        c.durationSec = round3(Math.max(minDur, (srcOut - c.sourceInSec) / speed));
      } else {
        const targetEnd = Math.max(curStart + minDur, Number(o.toSec));
        const nextDur = targetEnd - curStart;
        c.durationSec = round3(nextDur);
        c.sourceOutSec = round3(srcIn + nextDur * speed);
      }
      return { ok: true, timeline: tl, clip: c };
    }

    if (type === "split_clip") {
      const idx = clips.findIndex((x) => x && x.id === o.clipId);
      if (idx < 0) return { ok: false, error: "片段不存在" };
      const c = clips[idx];
      const st = Number(c.timelineStartSec) || 0;
      const dur = Math.max(0.2, Number(c.durationSec) || 0.2);
      const ed = st + dur;
      const at = Number(o.atSec);
      if (!Number.isFinite(at) || at <= st + 0.1 || at >= ed - 0.1) {
        return { ok: false, error: "分割点必须位于片段内部（距两端至少 0.1s）" };
      }
      const speed = Math.max(0.25, Number(c.speed) || 1);
      const leftDur = round3(at - st);
      const rightDur = round3(ed - at);
      const cutSrc = round3((Number(c.sourceInSec) || 0) + leftDur * speed);
      const right = Object.assign(clone(c), {
        id: uid("clip"),
        timelineStartSec: round3(at),
        sourceInSec: cutSrc,
        sourceOutSec: round3(cutSrc + rightDur * speed),
        durationSec: rightDur,
      });
      c.durationSec = leftDur;
      c.sourceOutSec = cutSrc;
      clips.splice(idx + 1, 0, right);
      return { ok: true, timeline: tl, left: c, right };
    }

    if (type === "delete_clip" || type === "ripple_delete") {
      const idx = clips.findIndex((x) => x && x.id === o.clipId);
      if (idx < 0) return { ok: false, error: "片段不存在" };
      const removed = clips.splice(idx, 1)[0];
      if (type === "ripple_delete") {
        const gap = Math.max(0, Number(removed.durationSec) || 0);
        const rStart = Number(removed.timelineStartSec) || 0;
        for (const c of clips) {
          if (c.trackId === removed.trackId && (Number(c.timelineStartSec) || 0) >= rStart + gap - 0.01) {
            c.timelineStartSec = round3(Math.max(0, Number(c.timelineStartSec) - gap));
          }
        }
      }
      return { ok: true, timeline: tl, removed };
    }

    if (type === "add_track") {
      const kind = o.kind === "audio" ? "audio" : o.kind === "text" ? "text" : "video";
      const prefix = kind === "audio" ? "a" : kind === "text" ? "t" : "v";
      const num = tl.tracks.filter((t) => t.kind === kind).length + 1;
      const tr = {
        id: o.id || `${prefix}${num}_${Date.now().toString(36).slice(-3)}`,
        kind,
        name: String(o.name || `${prefix.toUpperCase()}${num}`),
        muted: false,
        locked: false,
        visible: true,
        volume: 1.0,
      };
      tl.tracks.push(tr);
      return { ok: true, timeline: tl, track: tr };
    }

    if (type === "update_track") {
      const tr = tl.tracks.find((t) => t.id === o.trackId);
      if (!tr) return { ok: false, error: "轨道不存在" };
      if (o.name !== undefined) tr.name = String(o.name);
      if (o.muted !== undefined) tr.muted = !!o.muted;
      if (o.locked !== undefined) tr.locked = !!o.locked;
      if (o.visible !== undefined) tr.visible = !!o.visible;
      if (o.volume !== undefined) tr.volume = Math.max(0, Math.min(2, Number(o.volume) || 0));
      return { ok: true, timeline: tl, track: tr };
    }

    if (type === "set_mix") {
      tl.audioMix = Object.assign({}, tl.audioMix, o.audioMix || {});
      return { ok: true, timeline: tl };
    }

    return { ok: false, error: "不支持的时间轴操作：" + type };
  }

  /* ── 11. 本地剧本解析与 Diff 引擎 ──────────────────────────────────────── */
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
      if (!entities.has(key)) entities.set(key, { kind, name: n, exists: knownAssets.some((a) => a && a.name === n) });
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
          .map((a) => ({ assetId: a.id, source: a._source || "global", role: defaultRefRoleForAsset(a), variant: "" }));
        sc.shots.push(
          createEmptyShot({
            code,
            order: sc.shots.length + 1,
            sceneTag: sc.title || sc.code,
            shotSize,
            cameraMove,
            focalLength: shotSize === "ecu" ? "85mm" : shotSize === "els" ? "24mm" : "50mm",
            lighting: sc.timeOfDay === "夜" ? "霓虹侧光 · 冷暖对比" : "自然柔和日光",
            promptText: desc,
            refs: matchedRefs,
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
      if (!propByCode.has(s.code)) ops.push({ id: uid("diff"), type: "del", code: s.code, before: s, after: null, reason: "移除" });
    }
    for (const p of prop) {
      const old = curByCode.get(p.code);
      if (!old) ops.push({ id: uid("diff"), type: "add", code: p.code, before: null, after: p, reason: p._reason || "新增" });
      else {
        const oldTxt = old.promptText !== undefined ? old.promptText : old.visualPrompt;
        const newTxt = p.promptText !== undefined ? p.promptText : p.visualPrompt;
        const changed =
          oldTxt !== newTxt ||
          old.shotSize !== p.shotSize ||
          old.cameraMove !== p.cameraMove ||
          Number(old.durationSec) !== Number(p.durationSec) ||
          ((old.dialogue && old.dialogue.text) || "") !== ((p.dialogue && p.dialogue.text) || "");
        if (changed) ops.push({ id: uid("diff"), type: "modify", code: p.code, before: old, after: p, reason: p._reason || "调整" });
      }
    }
    return ops;
  }

  function applyShotDiffOps(currentShots, ops) {
    let list = Array.isArray(currentShots) ? currentShots.map(clone) : [];
    for (const op of Array.isArray(ops) ? ops : []) {
      if (!op) continue;
      if (op.type === "del") list = list.filter((s) => s.code !== op.code);
      else if (op.type === "add" && op.after) list.push(createEmptyShot(Object.assign({}, clone(op.after), { id: op.after.id || uid("shot") })));
      else if (op.type === "modify" && op.after) {
        const idx = list.findIndex((s) => s.code === op.code);
        if (idx >= 0) {
          const prev = list[idx];
          list[idx] = Object.assign({}, prev, clone(op.after), {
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

  /* ── 12. 模型矩阵与护栏 ────────────────────────────────────────────────── */
  function buildModelMatrix(providers, imageBackends, localStatus) {
    const provs = Array.isArray(providers) ? providers : [];
    const imgs = Array.isArray(imageBackends) ? imageBackends : [];
    const loc = localStatus && typeof localStatus === "object" ? localStatus : {};
    const mcpAuth = loc.mcpAuth && typeof loc.mcpAuth === "object" ? loc.mcpAuth : {};
    const matrix = [];

    for (const p of provs) {
      if (!p || !p.id) continue;
      const t = String(p.type || "");
      const isMcp = /_mcp$/i.test(t);
      const liveMcp = mcpAuth[p.id];
      const cachedMcp = p.acctCache && typeof p.acctCache === "object" ? p.acctCache : null;
      const mcpLoggedIn = liveMcp
        ? !!liveMcp.loggedIn && !liveMcp.expired
        : !!p.mcpAuthed || !!(cachedMcp && cachedMcp.loggedIn && !cachedMcp.expired);
      const hasCred = !!String(p.apiKey || "").trim() || !!p.isRelay || mcpLoggedIn;
      const model = (Array.isArray(p.models) && p.models[0]) || p.defaultModel || p.name || t;
      if (/^video_/.test(t)) {
        matrix.push({
          id: "prov:" + p.id,
          providerId: p.id,
          model,
          models: Array.isArray(p.models) ? p.models.slice() : [model],
          label: `${p.name || p.id}（云端）`,
          type: t,
          category: "video",
          local: false,
          healthy: hasCred,
          statusText: hasCred ? "就绪" : isMcp ? "未登录" : "未配置凭据",
          modes: ["t2v", "i2v_first", "fl2v", "r2v"],
          maxDurationSec: t === "video_kling_mcp" || t === "video_happywan" ? 45 : 15,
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
          statusText: hasCred ? "就绪" : isMcp ? "未登录" : "未配置凭据",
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
    const dsProv = provs.find((p) => p && (String(p.id || "") === "deepseek" || /deepseek/i.test(String(p.baseUrl || ""))));
    const dsOk = !!(dsProv && String(dsProv.apiKey || "").trim());
    matrix.push({
      id: "cloud:deepseek_tts",
      providerId: dsProv ? dsProv.id : "deepseek",
      model: "deepseek-tts",
      voices: ["stella", "tide"],
      label: "DeepSeek 语音（云端）",
      type: "cloud_tts",
      category: "tts",
      local: false,
      healthy: dsOk,
      statusText: dsOk ? "就绪" : "未配置凭据",
      modes: ["tts"],
    });
    const sunoProv = provs.find((p) => p && String(p.type || "").toLowerCase() === "music_suno_mcp");
    const sunoLive = loc.sunoMcp && typeof loc.sunoMcp === "object" ? loc.sunoMcp : null;
    const sunoCached = sunoProv && sunoProv.acctCache && typeof sunoProv.acctCache === "object" ? sunoProv.acctCache : null;
    const sunoOk = sunoLive
      ? !!sunoLive.loggedIn && !sunoLive.expired
      : sunoProv
        ? !!sunoProv.mcpAuthed || !!(sunoCached && sunoCached.loggedIn && !sunoCached.expired)
        : false;
    matrix.push({
      id: "cloud:suno",
      providerId: sunoProv ? sunoProv.id : "suno_mcp",
      model: "suno",
      label: "Suno（云端 MCP 配乐）",
      type: "music_suno_mcp",
      category: "music",
      local: false,
      healthy: sunoOk,
      statusText: sunoOk ? "就绪" : "未登录",
      modes: ["bgm"],
    });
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
    return { ok: true, requireApproval: reasons.length > 0, code: reasons.length ? "E_APPROVAL_REQUIRED" : "", reasons };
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

  /* ── 13. 时间码 & NLE 导出生成器（支持新 timeline 与旧 episode）────────── */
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

  function buildTimelineEntries(episodeOrChapter) {
    if (episodeOrChapter && episodeOrChapter.timeline && Array.isArray(episodeOrChapter.timeline.clips) && episodeOrChapter.timeline.clips.length) {
      const vClips = episodeOrChapter.timeline.clips
        .filter((c) => c && c.trackId === "v1")
        .sort((a, b) => a.timelineStartSec - b.timelineStartSec);
      const entries = vClips.map((c) => ({
        sceneCode: "",
        shotId: c.fromShotId || c.id,
        code: c.label || "CLIP",
        startSec: Number(c.timelineStartSec) || 0,
        endSec: (Number(c.timelineStartSec) || 0) + (Number(c.durationSec) || 0),
        durationSec: Number(c.durationSec) || 0,
        path: c.path || "",
        dialogue: {},
        visualPrompt: "",
      }));
      return { entries, totalSec: timelineDurationSec(episodeOrChapter.timeline) };
    }
    const entries = [];
    let cursor = 0;
    for (const { scene, shot } of allShotsInEpisode(episodeOrChapter)) {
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
        visualPrompt: shot.promptText || shot.visualPrompt || "",
      });
      cursor += dur;
    }
    return { entries, totalSec: cursor };
  }

  function buildSrtFromTimeline(timeline) {
    const tl = timeline || {};
    const tClips = (tl.clips || [])
      .filter((c) => c && (c.kind === "text" || c.trackId === "t1") && String(c.text || c.label || "").trim())
      .sort((a, b) => a.timelineStartSec - b.timelineStartSec);
    return tClips
      .map((c, i) => {
        const st = Number(c.timelineStartSec) || 0;
        const ed = st + Math.max(0.3, Number(c.durationSec) || 1);
        return `${i + 1}\n${fmtSrtTime(st)} --> ${fmtSrtTime(ed)}\n${String(c.text || c.label).trim()}\n`;
      })
      .join("\n");
  }

  function buildEdlFromTimeline(timeline, title) {
    const tl = timeline || {};
    const fps = Number(tl.fps) || 24;
    const vClips = (tl.clips || []).filter((c) => c && c.trackId === "v1").sort((a, b) => a.timelineStartSec - b.timelineStartSec);
    const lines = [`TITLE: ${title || "MTNode Timeline"}`, "FCM: NON-DROP FRAME", ""];
    vClips.forEach((c, i) => {
      const num = String(i + 1).padStart(3, "0");
      const srcIn = Number(c.sourceInSec) || 0;
      const srcOut = Number(c.sourceOutSec) || srcIn + (Number(c.durationSec) || 0);
      const recIn = Number(c.timelineStartSec) || 0;
      const recOut = recIn + (Number(c.durationSec) || 0);
      lines.push(`${num}  AX       V     C        ${fmtTc(srcIn, fps)} ${fmtTc(srcOut, fps)} ${fmtTc(recIn, fps)} ${fmtTc(recOut, fps)}`);
      lines.push(`* FROM CLIP NAME: ${c.label || "CLIP"}_${c.path ? c.path.split(/[\\/]/).pop() : "PLACEHOLDER"}`);
    });
    return lines.join("\n") + "\n";
  }

  function xmlEsc(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function buildFcpxmlFromTimeline(timeline, title) {
    const tl = timeline || {};
    const fps = Number(tl.fps) || 24;
    const ar = tl.aspectRatio || "16:9";
    const width = ar === "9:16" ? 1080 : ar === "1:1" ? 1080 : 1920;
    const height = ar === "9:16" ? 1920 : 1080;
    const vClips = (tl.clips || []).filter((c) => c && c.trackId === "v1").sort((a, b) => a.timelineStartSec - b.timelineStartSec);
    const totalSec = timelineDurationSec(tl);
    const resources = vClips
      .map((c, i) => `<asset id="r${i + 2}" name="${xmlEsc(c.label)}" start="0s" duration="${(Number(c.sourceDurationSec) || Number(c.durationSec) || 1).toFixed(3)}s" hasVideo="1" format="r1"><media-rep kind="original-media" src="${xmlEsc(c.path || ("placeholder://" + c.label))}"/></asset>`)
      .join("\n    ");
    const spine = vClips
      .map((c, i) => `<asset-clip name="${xmlEsc(c.label)}" ref="r${i + 2}" offset="${(Number(c.timelineStartSec) || 0).toFixed(3)}s" start="${(Number(c.sourceInSec) || 0).toFixed(3)}s" duration="${(Number(c.durationSec) || 1).toFixed(3)}s"/>`)
      .join("\n            ");
    return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE fcpxml>\n<fcpxml version="1.10">\n  <resources>\n    <format id="r1" name="MTNodeFormat" frameDuration="1/${fps}s" width="${width}" height="${height}"/>\n    ${resources}\n  </resources>\n  <library>\n    <event name="${xmlEsc(title || "MTNode")}">\n      <project name="${xmlEsc(title || "Timeline")}">\n        <sequence format="r1" duration="${totalSec.toFixed(3)}s">\n          <spine>\n            ${spine}\n          </spine>\n        </sequence>\n      </project>\n    </event>\n  </library>\n</fcpxml>\n`;
  }

  function buildOtioFromTimeline(timeline, title) {
    const tl = timeline || {};
    const fps = Number(tl.fps) || 24;
    const tracks = (tl.tracks || []).map((tr) => ({
      OTIO_SCHEMA: "Track.1",
      name: tr.name || tr.id,
      kind: tr.kind === "audio" ? "Audio" : "Video",
      children: (tl.clips || [])
        .filter((c) => c && c.trackId === tr.id && tr.kind !== "text")
        .sort((a, b) => a.timelineStartSec - b.timelineStartSec)
        .map((c) => ({
          OTIO_SCHEMA: "Clip.1",
          name: c.label || c.id,
          media_reference: {
            OTIO_SCHEMA: "ExternalReference.1",
            target_url: c.path || "",
            available_range: {
              OTIO_SCHEMA: "TimeRange.1",
              start_time: { OTIO_SCHEMA: "RationalTime.1", value: 0, rate: fps },
              duration: { OTIO_SCHEMA: "RationalTime.1", value: Math.round((Number(c.sourceDurationSec) || Number(c.durationSec) || 1) * fps), rate: fps },
            },
          },
          source_range: {
            OTIO_SCHEMA: "TimeRange.1",
            start_time: { OTIO_SCHEMA: "RationalTime.1", value: Math.round((Number(c.sourceInSec) || 0) * fps), rate: fps },
            duration: { OTIO_SCHEMA: "RationalTime.1", value: Math.round((Number(c.durationSec) || 1) * fps), rate: fps },
          },
        })),
    }));
    return JSON.stringify({ OTIO_SCHEMA: "Timeline.1", name: title || "MTNode Timeline", tracks: { OTIO_SCHEMA: "Stack.1", children: tracks } }, null, 2);
  }

  function buildJianyingDraftFromTimeline(timeline, title) {
    const tl = timeline || {};
    const ar = tl.aspectRatio || "16:9";
    const width = ar === "9:16" ? 1080 : ar === "1:1" ? 1080 : 1920;
    const height = ar === "9:16" ? 1920 : 1080;
    const us = (s) => Math.round((Number(s) || 0) * 1000000);
    const videos = [];
    const audios = [];
    const texts = [];
    const tracksOut = [];

    for (const tr of tl.tracks || []) {
      const tClips = (tl.clips || []).filter((c) => c && c.trackId === tr.id).sort((a, b) => a.timelineStartSec - b.timelineStartSec);
      const segs = [];
      tClips.forEach((c) => {
        const matId = `mat_${c.id}`;
        if (tr.kind === "video") {
          videos.push({ id: matId, type: c.kind === "image" ? "photo" : "video", path: c.path || "", duration: us(c.sourceDurationSec || c.durationSec), width, height, material_name: c.label || c.id });
          segs.push({ id: `seg_${c.id}`, material_id: matId, source_timerange: { start: us(c.sourceInSec), duration: us(c.durationSec * (c.speed || 1)) }, target_timerange: { start: us(c.timelineStartSec), duration: us(c.durationSec) }, speed: c.speed || 1, volume: c.muted ? 0 : (c.volume ?? 1) });
        } else if (tr.kind === "audio") {
          audios.push({ id: matId, type: "audio", path: c.path || "", duration: us(c.sourceDurationSec || c.durationSec), name: c.label || c.id });
          segs.push({ id: `seg_${c.id}`, material_id: matId, source_timerange: { start: us(c.sourceInSec), duration: us(c.durationSec * (c.speed || 1)) }, target_timerange: { start: us(c.timelineStartSec), duration: us(c.durationSec) }, volume: c.muted ? 0 : (c.volume ?? 1) });
        } else if (tr.kind === "text") {
          texts.push({ id: matId, type: "subtitle", content: JSON.stringify({ text: c.text || c.label || "" }) });
          segs.push({ id: `seg_${c.id}`, material_id: matId, target_timerange: { start: us(c.timelineStartSec), duration: us(c.durationSec) } });
        }
      });
      tracksOut.push({ id: `track_${tr.id}`, type: tr.kind, segments: segs });
    }
    const content = {
      id: uid("jy"),
      name: title || "MTNode_Timeline",
      duration: us(timelineDurationSec(tl)),
      canvas_config: { width, height, ratio: ar },
      materials: { videos, audios, texts },
      tracks: tracksOut,
    };
    const meta = {
      draft_name: content.name,
      draft_timeline_materials_size_: videos.length + audios.length,
      tm_duration: content.duration,
      source: "MTNode-Director",
    };
    return {
      draft_content: JSON.stringify(content, null, 2),
      draft_meta_info: JSON.stringify(meta, null, 2),
    };
  }

  // 旧函数保留兼容
  function buildSrt(episode) {
    if (episode && episode.timeline && (episode.timeline.clips || []).some((c) => c.kind === "text")) {
      return buildSrtFromTimeline(episode.timeline);
    }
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
    if (episode && episode.timeline && (episode.timeline.clips || []).length) {
      return buildEdlFromTimeline(episode.timeline, `${(project && project.name) || "MTNode"} - ${(episode && episode.title) || "CH"}`);
    }
    const fps = (project && project.look && Number(project.look.fps)) || 24;
    const { entries } = buildTimelineEntries(episode);
    const lines = [`TITLE: ${(project && project.name) || "MTNode"} - ${(episode && episode.title) || "CH"}`, "FCM: NON-DROP FRAME", ""];
    entries.forEach((e, i) => {
      const num = String(i + 1).padStart(3, "0");
      lines.push(`${num}  AX       V     C        00:00:00:00 ${fmtTc(e.durationSec, fps)} ${fmtTc(e.startSec, fps)} ${fmtTc(e.endSec, fps)}`);
      lines.push(`* FROM CLIP NAME: ${e.code}_${e.path ? e.path.split(/[\\/]/).pop() : "PLACEHOLDER"}`);
    });
    return lines.join("\n") + "\n";
  }

  function buildFcpxml(project, episode) {
    if (episode && episode.timeline && (episode.timeline.clips || []).length) {
      return buildFcpxmlFromTimeline(episode.timeline, `${(project && project.name) || "MTNode"} - ${(episode && episode.title) || "CH"}`);
    }
    const tl = createDefaultTimeline(project && project.look);
    const { entries } = buildTimelineEntries(episode);
    tl.clips = entries.map((e, i) => ({
      id: `c${i}`,
      trackId: "v1",
      kind: "video",
      label: e.code,
      path: e.path || "",
      timelineStartSec: e.startSec,
      sourceInSec: 0,
      sourceOutSec: e.durationSec,
      durationSec: e.durationSec,
      sourceDurationSec: e.durationSec,
    }));
    return buildFcpxmlFromTimeline(tl, `${(project && project.name) || "MTNode"} - ${(episode && episode.title) || "CH"}`);
  }

  function buildOtio(project, episode) {
    if (episode && episode.timeline && (episode.timeline.clips || []).length) {
      return buildOtioFromTimeline(episode.timeline, `${(project && project.name) || "MTNode"} - ${(episode && episode.title) || "CH"}`);
    }
    const tl = createDefaultTimeline(project && project.look);
    const { entries } = buildTimelineEntries(episode);
    tl.clips = entries.map((e, i) => ({
      id: `c${i}`,
      trackId: "v1",
      kind: "video",
      label: e.code,
      path: e.path || "",
      timelineStartSec: e.startSec,
      sourceInSec: 0,
      sourceOutSec: e.durationSec,
      durationSec: e.durationSec,
      sourceDurationSec: e.durationSec,
    }));
    return buildOtioFromTimeline(tl, `${(project && project.name) || "MTNode"} - ${(episode && episode.title) || "CH"}`);
  }

  function buildJianyingDraft(project, episode) {
    if (episode && episode.timeline && (episode.timeline.clips || []).length) {
      return buildJianyingDraftFromTimeline(episode.timeline, `${(project && project.name) || "MTNode"}_${(episode && episode.title) || "CH"}`);
    }
    const tl = createDefaultTimeline(project && project.look);
    const { entries } = buildTimelineEntries(episode);
    tl.clips = entries.map((e, i) => ({
      id: `c${i}`,
      trackId: "v1",
      kind: "video",
      label: e.code,
      path: e.path || "",
      timelineStartSec: e.startSec,
      sourceInSec: 0,
      sourceOutSec: e.durationSec,
      durationSec: e.durationSec,
      sourceDurationSec: e.durationSec,
    }));
    return buildJianyingDraftFromTimeline(tl, `${(project && project.name) || "MTNode"}_${(episode && episode.title) || "CH"}`);
  }

  function buildPrevizMcpPrompt(ctx) {
    const o = ctx && typeof ctx === "object" ? ctx : {};
    const work = o.work || {};
    const chapter = o.chapter || null;
    const shot = o.shot || {};
    const look = work.look || {};
    const aspect = look.aspectRatio || "16:9";
    const fps = Number(look.fps) || 24;
    const timeline = computeSubShotTimeline(shot);
    const dur = timeline.totalDurationSec;
    const firstSub = (timeline.spans[0] && timeline.spans[0].subShot) || null;
    const focalStr = (firstSub && firstSub.focalLength) || shot.focalLength || "35mm";
    const focalMm = parseFocalMm(focalStr, 35);
    const lighting = (firstSub && firstSub.lighting) || shot.lighting || "自然柔和日光";
    const effAssets = Array.isArray(o.effAssets)
      ? o.effAssets
      : (chapter ? getChapterEffectiveAssets(work, chapter) : ((work.global && work.global.assets) || []));
    const assetById = new Map(effAssets.filter((a) => a && a.id).map((a) => [a.id, a]));
    const refLines = [];
    const seenRef = new Set();
    for (const r of Array.isArray(shot.refs) ? shot.refs : []) {
      if (!r || !r.assetId || seenRef.has(r.assetId)) continue;
      const a = assetById.get(r.assetId);
      if (!a) continue;
      seenRef.add(r.assetId);
      const kindLbl = (ASSET_KINDS.find((k) => k.id === a.kind) || {}).label || a.kind || "素材";
      const brief = String(a.appearancePrompt || a.description || "").replace(/\s+/g, " ").trim().slice(0, 120);
      refLines.push(`- \`@${a.handle || a.name}\` [${kindLbl}] ${a.name}${brief ? " — " + brief : ""}`);
    }

    const subShotLines = timeline.spans.map((sp) => {
      const ss = sp.subShot;
      const desc = String(ss.description || "").replace(/\s+/g, " ").trim().slice(0, 110);
      const dlg = ss.dialogue ? `（对白：${String(ss.dialogue).replace(/\s+/g, " ").trim().slice(0, 48)}）` : "";
      return `- 分镜 ${sp.order} [${sp.startSec.toFixed(2)}s – ${sp.endSec.toFixed(2)}s] (${sp.durationSec}s) | ${shotSizeInfo(ss.shotSize).label} / ${cameraMoveInfo(ss.cameraMove).label} / ${ss.cameraAngle || "平视"} / ${ss.focalLength || "50mm"} / ${ss.lighting || lighting} | ${ss.title || ""}${desc ? "：" + desc : ""}${dlg}`;
    });

    const buildPayload = {
      action: "previz_build",
      workId: work.id || "",
      chapterId: (chapter && chapter.id) || "",
      shotId: shot.id || "",
      data: {
        scope: "segment",
        scultaCode: "<此处填入覆盖整段全部镜头的 Sculta-Pipe 统一舞台代码>",
        unit: "m",
        strict: true,
        renderPreviewPng: true,
        previewSize: 512,
        previewView: "iso",
      },
    };
    const sampleTrack = timeline.spans.length >= 2
      ? [
        { t: 0, pos: [0, 2, 8], target: [0, 1.2, 0], focalMm, rollDeg: 0, ease: "smooth" },
        { t: timeline.spans[0].endSec, pos: [0, 1.9, 5.5], target: [0, 1.2, 0], focalMm, rollDeg: 0, ease: "step" },
        { t: timeline.spans[1].startSec, pos: [-2.2, 1.65, 3.2], target: [0, 1.4, -1], focalMm: parseFocalMm(timeline.spans[1].subShot.focalLength, 50), rollDeg: 0, ease: "smooth" },
        { t: round2(dur), pos: [-1.8, 1.65, 2.4], target: [0, 1.4, -1], focalMm: parseFocalMm(timeline.spans[1].subShot.focalLength, 50), rollDeg: 0, ease: "smooth" },
      ]
      : [
        { t: 0, pos: [0, 2, 6], target: [0, 1, 0], focalMm, rollDeg: 0, ease: "smooth" },
        { t: round2(dur), pos: [0, 1.8, 4.5], target: [0, 1, 0], focalMm, rollDeg: 0, ease: "smooth" },
      ];
    const updatePayload = {
      action: "previz_update",
      workId: work.id || "",
      shotId: shot.id || "",
      data: {
        shadeMode: "clay",
        lightingPreset: lighting,
        cameraTrack: sampleTrack,
      },
    };
    const renderPayload = {
      action: "previz_render",
      workId: work.id || "",
      shotId: shot.id || "",
      data: {
        mode: "image",
        style: "clay",
        timeSec: 0,
      },
    };
    const refreshPayload = {
      action: "refresh_ui",
      workId: work.id || "",
      chapterId: (chapter && chapter.id) || "",
      shotId: shot.id || "",
      data: { tab: "chapter" },
    };

    return [
      `# MTNode 3D 白模预演任务（MCP: \`mtnode_director\`）`,
      ``,
      `请通过 MTNode 提供的 MCP 工具 \`mtnode_director\`，为下方指定的**整个片段**创建统一的 **Sculta 3D 白模舞台**、配置覆盖全部镜头的 **Three.js 机位与运镜时间轴**，并渲染白模参考图。`,
      `**严禁直接手改 project.json 或其他磁盘 JSON 文件；所有操作必须通过 \`mtnode_director\` 完成。**`,
      ``,
      `## 1. 精确标识（原样透传）`,
      `- workId: \`${work.id || ""}\`（${work.name || "未命名作品"}）`,
      `- chapterId: \`${(chapter && chapter.id) || ""}\`（${(chapter && chapter.title) || ""}）`,
      `- shotId: \`${shot.id || ""}\`（片段 \`${shot.code || ""}\` · ${shot.title || ""}）`,
      `- scope: \`segment\`（**针对整个片段统一建舞台与机位轨**，共 ${timeline.spans.length} 个分镜，总时长 ${dur}s）`,
      ``,
      `## 2. 片段规格`,
      `- 画幅 / 帧率 / 总时长: ${aspect} · ${fps}fps · ${dur}s（${timeline.spans.length} 个分镜）`,
      `- 主光影基调: ${lighting}`,
      shot.title ? `- 片段标题: ${shot.title}` : ``,
      ``,
      `## 3. 本片段全部分镜与时间区间（播放时将按区间实时同步显示）`,
      subShotLines.join("\n"),
      ``,
      `## 4. 本片段引用的参考资产`,
      refLines.length ? refLines.join("\n") : `- （当前片段暂无显式绑定参考资产，请按分镜描述构建基础人物/道具/场景体块）`,
      ``,
      `## 5. 严格 4 步 MCP 执行协议`,
      ``,
      `### Step 1 — 查询 Sculta-Pipe 语法规范（必做，避免编造未支持函数）`,
      `调用：`,
      "```json",
      JSON.stringify({ action: "sculta_spec", data: { dialect: "pipe" } }, null, 2),
      "```",
      ``,
      `### Step 2 — 编写 Sculta-Pipe 统一舞台代码并编译 GLB 白模`,
      `- **坐标系与朝向**: Sculta-Pipe 为 **Z-up 米制**（地面 \`z0=0\`，成年人身高约 1.65–1.85m，建筑/载具按真实比例建模）。\`box\`/\`cyl\`/\`cone\` 的 \`at=(x,y,z)\` 为**几何中心**（贴地请用 \`z0=0\`），\`rot=(rx,ry,rz)\` 单位为**度（deg）**且绕**原点**旋转（请先旋转再平移，如 \`box(...) | rot(...) | move(...)\`，切勿先写 \`at=\` 再接 \`rot\`）；请令舞台正面朝向 **\`-Y\`**（即机位朝 \`+Y\` 观看，\`-X\` 为画面左侧，\`+Y\` 为背景纵深）。`,
      `- **统一舞台**: 请在一个场景内囊括本片段全部 ${timeline.spans.length} 个分镜所需的地形、地标、角色与道具占位，拆分为语义清晰的命名部件（如 \`ground\`, \`landmark_*\`, \`wall_*\`, \`char_*\`, \`prop_*\`）；\`previz_build\` 会**自动导出全部命名部件**（无需传 \`scene: true\` 或强行合并成单个布尔体）。植被/碎石等有机道具组合触发的 \`FLOATING_SHELL\` / \`PART_INTERSECTION\` lint 提示在白模预演中可忽略。`,
      `- **区分材质**: \`mat("name", color=(r,g,b), roughness=0.8)\`（0~1 浮点）是**管道算子**，必须直接接在网格后使用（\`expr | mat(...)\`），**不能**单独赋值给变量；请为主体、环境、道具设置明显区分的灰阶或低饱和色块。`,
      `- **语法约束**: 仅使用 Step 1 返回的 \`sculta_spec\` 中存在的原语与算子（如 \`box\`, \`cyl\`, \`cone\`, \`sphere\`, \`pipe\`, \`loft\`, \`extrude2d\`, \`bevel\`, \`cut\`, \`add\`, \`move\`, \`rot\`, \`scale\`, \`z0=\`, \`at=\`）；自定义辅助函数仅支持**单表达式语法** \`def f(x=1)=expr\`（禁止冒号 \`:\` 与 \`return\`）。如返回 \`ok: false\`，请根据错误信息修正后重试直至 \`ok: true\`。`,
      `- **记录返回**: 记下返回体中的 \`gltfCenterYUp: [cx, cy, cz]\` 与 \`gltfRadius\`，供 Step 3 计算相机。`,
      `调用：`,
      "```json",
      JSON.stringify(buildPayload, null, 2),
      "```",
      ``,
      `### Step 3 — 配置覆盖整段 0s → ${dur}s 的 Three.js 机位轨`,
      `- **坐标转换**: Sculta 建模为 **Z-up**，导出 GLB 与 Three.js 相机为 **Y-up**：Sculta 点 \`(sx, sy, sz)\` 对应 Three.js 点 \`(sx, sz, -sy)\`。`,
      `- **光学与灯光口径**: \`focalMm\` 按 **36×24mm 全画幅等效焦距**换算垂直 FOV（匹配当前画幅 \`${aspect}\`）；\`lightingPreset\` 支持自由中文光影描述（如当前「${lighting}」）。`,
      `- **硬切与运镜**:`,
      `  - 在**分镜切换点**（如上表 \`[start – end]\` 边界），将前一个关键帧的 \`ease\` 设为 **\`"step"\`** 即可实现干净硬切；连续运镜段内使用 \`"smooth"\` 或 \`"linear"\`；`,
      `  - 仰拍时令 \`pos.y < target.y\`；俯拍时令 \`pos.y > target.y\`；鸟瞰显著抬高 \`pos.y\`；`,
      `  - 请基于 Step 2 返回的 \`gltfCenterYUp\` 与 \`gltfRadius\`，为全部 ${timeline.spans.length} 个分镜区间依次编排贴合景别、焦段与运镜的关键帧，完整覆盖 \`t=0\` 至 \`t=${round2(dur)}\`。`,
      `- **物体显隐与动态（\`actorTracks\`，可选）**: 可按命名部件名驱动物体的入画/退场与刚体运动（绕自身包围盒中心旋转/缩放，Y-up 米制），支持 \`visible\`（离散 \`true/false\`）、\`offset: [dx,dy,dz]\`、\`pos: [x,y,z]\`、\`rotDeg: [rx,ry,rz]\`、\`scale\`（数字或三轴数组）与 \`ease: "step"|"smooth"|"linear"\`。例如让 \`landmark_drop_trails\` 在分镜 1~5 隐藏、分镜 6 出现俯冲：`,
      `  \`"actorTracks": { "landmark_drop_trails": [{ "t": 0, "visible": false, "ease": "step" }, { "t": 23.52, "visible": true, "offset": [-2, 3, 0], "ease": "linear" }, { "t": 28, "visible": true, "offset": [1, -1.5, 0] }] }\``,
      `调用：`,
      "```json",
      JSON.stringify(updatePayload, null, 2),
      "```",
      ``,
      `### Step 4 — 渲染参考图并刷新 MTNode 界面`,
      `1. 渲染白模 PNG（如需深度图可将 \`style\` 改为 \`"depth"\`；如需整段 ${dur}s 运镜预演视频可将 \`mode\` 改为 \`"video"\`）：`,
      "```json",
      JSON.stringify(renderPayload, null, 2),
      "```",
      `2. 刷新导演台界面：`,
      "```json",
      JSON.stringify(refreshPayload, null, 2),
      "```",
      ``,
      `完成后请简要汇报：创建的部件清单、GLB 路径、覆盖全部 ${timeline.spans.length} 个分镜的机位切换设计，以及渲染产物路径。`,
    ].filter((ln, i, arr) => !(ln === "" && arr[i - 1] === "")).join("\n");
  }

  function isAssetPlaceholder(asset) {
    if (!asset || typeof asset !== "object") return true;
    const tp = assetThumbPathOf(asset);
    if (tp && String(tp).trim()) return false;
    if (String(asset.mediaPath || "").trim()) return false;
    if (Array.isArray(asset.refGallery) && asset.refGallery.some((g) => g && String(g.path || "").trim())) return false;
    if (Array.isArray(asset.refImages) && asset.refImages.some((p) => !!String(p || "").trim())) return false;
    return true;
  }

  function collectAssetUsageMap(work) {
    const map = new Map();
    if (!work || !Array.isArray(work.chapters)) return map;
    for (const ch of work.chapters) {
      if (!ch || !Array.isArray(ch.shots)) continue;
      for (const sh of ch.shots) {
        if (!sh) continue;
        const label = String(sh.code || sh.id || "").trim();
        if (!label) continue;
        const seen = new Set();
        for (const r of Array.isArray(sh.refs) ? sh.refs : []) {
          if (!r || !r.assetId || seen.has(r.assetId)) continue;
          seen.add(r.assetId);
          if (!map.has(r.assetId)) map.set(r.assetId, []);
          const arr = map.get(r.assetId);
          if (!arr.includes(label)) arr.push(label);
        }
      }
    }
    return map;
  }

  function formatAssetUsageLine(codes, maxShow) {
    const list = Array.isArray(codes) ? codes.filter(Boolean) : [];
    const cap = Math.max(1, Number(maxShow) || 3);
    if (!list.length) return { text: "未引用", title: "未被任何分镜引用", count: 0 };
    const head = list.slice(0, cap).join("、");
    const extra = list.length > cap ? ` +${list.length - cap}` : "";
    return {
      text: `引用：${head}${extra}`,
      title: `引用片段 (${list.length})：${list.join("、")}`,
      count: list.length,
    };
  }

  function collectAllWorkAssets(work, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const includeGenerated = o.includeGenerated !== false;
    const out = [];
    if (!work || typeof work !== "object") return out;
    const usageMap = collectAssetUsageMap(work);
    const knownPaths = new Set();
    const normP = (p) => String(p || "").replace(/\\/g, "/").toLowerCase().trim();
    const rememberPaths = (ast) => {
      if (!ast) return;
      if (ast.mediaPath) knownPaths.add(normP(ast.mediaPath));
      if (Array.isArray(ast.refImages)) ast.refImages.forEach((p) => { if (p) knownPaths.add(normP(p)); });
      if (Array.isArray(ast.refGallery)) ast.refGallery.forEach((g) => { if (g && g.path) knownPaths.add(normP(g.path)); });
      if (ast.turnaround && typeof ast.turnaround === "object") {
        ["front", "side", "back"].forEach((k) => { if (ast.turnaround[k]) knownPaths.add(normP(ast.turnaround[k])); });
      }
    };

    const gAssets = (work.global && Array.isArray(work.global.assets)) ? work.global.assets : [];
    for (const a of gAssets) {
      if (!a) continue;
      rememberPaths(a);
      out.push({
        key: "global:" + a.id,
        scope: "global",
        mediaDomain: mediaDomainOfAsset(a),
        audioRole: a.kind === "audio" ? audioRoleOfAsset(a) : "",
        chapterId: "",
        chapterIndex: 0,
        chapterTitle: "全局通用",
        asset: a,
        refCodes: usageMap.get(a.id) || [],
        isPlaceholder: isAssetPlaceholder(a),
        readOnly: false,
      });
    }

    const chapters = Array.isArray(work.chapters) ? work.chapters : [];
    for (const ch of chapters) {
      if (!ch) continue;
      for (const a of Array.isArray(ch.assets) ? ch.assets : []) {
        if (!a) continue;
        rememberPaths(a);
        out.push({
          key: ch.id + ":" + a.id,
          scope: "chapter",
          mediaDomain: mediaDomainOfAsset(a),
          audioRole: a.kind === "audio" ? audioRoleOfAsset(a) : "",
          chapterId: ch.id,
          chapterIndex: Number(ch.index) || 1,
          chapterTitle: String(ch.title || `第 ${ch.index || 1} 章`),
          asset: a,
          refCodes: usageMap.get(a.id) || [],
          isPlaceholder: isAssetPlaceholder(a),
          readOnly: false,
        });
      }
    }

    if (includeGenerated) {
      for (const ch of chapters) {
        if (!ch || !Array.isArray(ch.shots)) continue;
        for (const sh of ch.shots) {
          if (!sh) continue;
          const pushMedia = (fp, kind, title, desc, extraAudioRole, metaExtra) => {
            const np = normP(fp);
            if (!np || knownPaths.has(np)) return;
            knownPaths.add(np);
            const mx = metaExtra && typeof metaExtra === "object" ? metaExtra : {};
            out.push({
              key: `gen:${sh.id}:${np}`,
              scope: "generated",
              mediaDomain: kind === "audio" ? "audio" : kind === "video" ? "video" : "image",
              audioRole: kind === "audio" ? String(extraAudioRole || "sfx") : "",
              chapterId: ch.id,
              chapterIndex: Number(ch.index) || 1,
              chapterTitle: String(ch.title || `第 ${ch.index || 1} 章`),
              shotId: sh.id,
              shotCode: sh.code || "",
              takeId: mx.takeId || "",
              takeSuffix: mx.takeSuffix || "",
              isSelectedTake: !!mx.isSelectedTake,
              genSubType: mx.genSubType || "other",
              asset: {
                id: `gen_${sh.id}_${out.length}`,
                handle: sh.code || "GEN",
                kind,
                name: title,
                description: desc || "",
                appearancePrompt: "",
                mediaPath: fp,
                refImages: kind === "image" ? [fp] : [],
                refGallery: [],
                audioProfile: kind === "audio" ? createDefaultAudioProfile({ role: extraAudioRole || "sfx" }) : null,
                videoRole: kind === "video" ? "generated" : undefined,
                rev: 1,
                spec: [],
                promptTargets: [],
              },
              refCodes: [sh.code || sh.id].filter(Boolean),
              isPlaceholder: false,
              readOnly: true,
            });
          };
          for (const tk of Array.isArray(sh.takes) ? sh.takes : []) {
            if (!tk || !tk.path) continue;
            const isVid = tk.kind === "video" || /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(tk.path);
            const isAud = tk.kind === "audio" || /\.(mp3|wav|ogg|flac|aac|m4a)$/i.test(tk.path);
            const kind = isVid ? "video" : isAud ? "audio" : "image";
            pushMedia(
              tk.path,
              kind,
              `${sh.code} · Take ${tk.suffix || "1#"}`,
              `${tk.stage || "raw"} 生成产物`,
              isAud ? "voice" : "",
              {
                takeId: String(tk.id || ""),
                takeSuffix: String(tk.suffix || "1#"),
                isSelectedTake: !!(tk.id && tk.id === sh.selectedTakeId),
                genSubType: "take",
              },
            );
          }
          if (sh.continuity && sh.continuity.startFramePath) {
            pushMedia(sh.continuity.startFramePath, "image", `${sh.code} · 首帧`, "片段首帧图", "", { genSubType: "start_frame" });
          }
          const st = sh.previzStage;
          if (st && typeof st === "object") {
            if (st.lastImagePath) pushMedia(st.lastImagePath, "image", `${sh.code} · 3D白模图`, "片段 3D 白模预演渲染图", "", { genSubType: "previz" });
            if (st.lastVideoPath) pushMedia(st.lastVideoPath, "video", `${sh.code} · 3D白模视频`, "片段 3D 白模预演视频", "", { genSubType: "previz" });
          }
          if (sh.dialogue && sh.dialogue.audioPath) {
            pushMedia(sh.dialogue.audioPath, "audio", `${sh.code} · 对白配音`, sh.dialogue.text || "", "voice", { genSubType: "dialogue" });
          }
        }
      }
    }
    return out;
  }

  function assetMergeStem(asset) {
    const raw = String((asset && (asset.name || asset.handle)) || "").trim();
    if (!raw) return "";
    let s = raw.replace(/\s+/g, " ");
    const suffixRe = /(?:\s*[-_·]\s*|\s+)*(?:\(\s*副本\s*\)|副本|copy|take\s*\d+|\d+#|[24]x(?:_interp)?|interp|v\d+|正视图|侧视图|背视图|三视图|正面图|侧面图|背面图|概念图|定妆图|主图|正面|侧面|背面|front|side|back|turnaround|ref\s*\d+)$/i;
    for (let i = 0; i < 3; i++) {
      const next = s.replace(suffixRe, "").replace(/[\s\-_·]+$/, "").trim();
      if (!next || next === s || next.length < 2) break;
      s = next;
    }
    return (s.length >= 2 ? s : raw).toLowerCase();
  }

  function entryMediaCountOf(ent) {
    if (!ent || !ent.asset) return 1;
    const a = ent.asset;
    const gal = Array.isArray(a.refGallery) ? a.refGallery.filter((g) => g && g.path).length : 0;
    const imgs = Array.isArray(a.refImages) ? a.refImages.filter(Boolean).length : 0;
    return Math.max(1, gal, imgs);
  }

  function groupAssetLibraryEntries(entries) {
    const list = Array.isArray(entries) ? entries.filter((e) => e && e.asset) : [];
    const buckets = new Map();
    const order = [];
    for (const ent of list) {
      const dm = ent.mediaDomain || mediaDomainOfAsset(ent.asset);
      let gKey;
      let isGenGroup = false;
      if (ent.scope === "generated") {
        gKey = `gen:${ent.shotId || ent.shotCode || ent.key}:${dm}`;
        isGenGroup = true;
      } else {
        const stem = assetMergeStem(ent.asset);
        const kind = String(ent.asset.kind || "image");
        gKey = stem ? `ast:${dm}:${kind}:${stem}` : `single:${ent.key}`;
      }
      if (!buckets.has(gKey)) {
        buckets.set(gKey, { groupKey: gKey, isGenGroup, mediaDomain: dm, members: [] });
        order.push(gKey);
      }
      buckets.get(gKey).members.push(ent);
    }

    const genRank = (e) => {
      if (e.isSelectedTake) return 0;
      if (e.genSubType === "take") return 1;
      if (e.genSubType === "start_frame") return 2;
      if (e.genSubType === "dialogue") return 2;
      if (e.genSubType === "previz") return 3;
      return 4;
    };

    return order.map((gKey) => {
      const b = buckets.get(gKey);
      const members = b.members.slice();
      if (b.isGenGroup) {
        members.sort((a, c) => genRank(a) - genRank(c));
      } else {
        members.sort((a, c) => {
          const sa = a.scope === "global" ? 0 : 1;
          const sc = c.scope === "global" ? 0 : 1;
          if (sa !== sc) return sa - sc;
          const pa = a.isPlaceholder ? 1 : 0;
          const pc = c.isPlaceholder ? 1 : 0;
          return pa - pc;
        });
      }
      const primary = members[0];
      const refSet = new Set();
      let stackCount = 0;
      for (const m of members) {
        stackCount += entryMediaCountOf(m);
        for (const rc of Array.isArray(m.refCodes) ? m.refCodes : []) {
          if (rc) refSet.add(rc);
        }
      }
      const stackDepth = stackCount >= 3 ? 2 : stackCount === 2 ? 1 : 0;
      let displayTitle = primary.asset.name || "";
      if (b.isGenGroup && members.length > 1) {
        const sub = primary.genSubType === "take"
          ? `Take ${primary.takeSuffix || "1#"}`
          : primary.genSubType === "start_frame"
            ? "首帧"
            : primary.genSubType === "previz"
              ? "3D白模"
              : primary.genSubType === "dialogue"
                ? "对白"
                : "";
        displayTitle = `${primary.shotCode || primary.asset.handle}${sub ? " · " + sub : ""}`;
      }
      return {
        groupKey: b.groupKey,
        isGenGroup: b.isGenGroup,
        mediaDomain: b.mediaDomain,
        primary,
        members,
        displayTitle,
        refCodes: Array.from(refSet),
        stackCount,
        stackDepth,
      };
    });
  }

  function buildTargetPromptMcpPrompt(ctx) {
    const o = ctx && typeof ctx === "object" ? ctx : {};
    const entityType = o.entityType || "shot";
    const work = o.work || {};
    const chapter = o.chapter || null;
    const shot = o.shot || null;
    const asset = o.asset || null;
    const target = o.target || {};
    const targetId = String(target.targetId || "");
    const targetLabel = String(target.label || targetId || "目标模型");
    const category = String(target.category || (entityType === "shot" ? "video" : (asset && asset.kind === "audio" ? "audio" : "image")));
    const look = work.look || {};
    const effAssets = Array.isArray(o.effAssets)
      ? o.effAssets
      : (chapter ? getChapterEffectiveAssets(work, chapter) : ((work.global && work.global.assets) || []));

    const ironRules = ((work.global && work.global.docs) || [])
      .filter((d) => d && (d.category === "iron_rules" || d.injectToPrompt || d.pinned))
      .slice(0, 6);

    const lines = [
      `# MTNode 模型提示词生成任务（MCP: \`mtnode_director\`）`,
      ``,
      `请通过 MTNode 提供的 MCP 工具 \`mtnode_director\`，为以下${entityType === "shot" ? "片段" : "资产"}编写针对 **「${targetLabel}」**（\`targetId=${targetId}\`）的高质量**${category === "video" ? "视频" : category === "audio" ? "音频" : "图像"}生成提示词**，并写回 MTNode。`,
      `**严禁直接手改 project.json；请务必通过 \`mtnode_director\` 的 \`prompt_target_upsert\` 写回并刷新界面。**`,
      ``,
      `## 1. 精确标识（原样透传）`,
      `- workId: \`${work.id || ""}\`（${work.name || "未命名作品"}）`,
      `- entityType: \`${entityType}\``,
    ];
    if (chapter && chapter.id) lines.push(`- chapterId: \`${chapter.id}\`（${chapter.title || ""}）`);
    if (entityType === "shot" && shot) {
      const tl = computeSubShotTimeline(shot);
      lines.push(`- shotId: \`${shot.id || ""}\`（片段 \`${shot.code || ""}\` · ${shot.title || ""} · ${tl.totalDurationSec}s / ${tl.spans.length} 镜）`);
      lines.push(`- targetId / category: \`${targetId}\` / \`${category}\`（画幅 ${look.aspectRatio || "16:9"} · ${look.fps || 24}fps）`);
      lines.push(``);
      lines.push(`## 2. 本片段分镜拆解（请严格覆盖全部时间段与镜头语言）`);
      tl.spans.forEach((sp) => {
        const ss = sp.subShot;
        lines.push(`- 分镜 ${sp.order} [${sp.startSec.toFixed(2)}s – ${sp.endSec.toFixed(2)}s] (${sp.durationSec}s) | ${shotSizeInfo(ss.shotSize).label} / ${cameraMoveInfo(ss.cameraMove).label} / ${ss.cameraAngle || "平视"} / ${ss.focalLength || "50mm"} / ${ss.lighting || "自然柔和日光"} | ${ss.title || ""}${ss.description ? "：" + ss.description : ""}`);
      });
      const assetById = new Map(effAssets.filter((a) => a && a.id).map((a) => [a.id, a]));
      const refs = (shot.refs || []).map((r) => assetById.get(r.assetId)).filter(Boolean);
      if (refs.length) {
        lines.push(``);
        lines.push(`## 3. 引用资产（请保留 @handle 标记）`);
        refs.forEach((a) => {
          const brief = String(a.appearancePrompt || a.description || "").replace(/\s+/g, " ").trim().slice(0, 100);
          lines.push(`- \`@${a.handle || a.name}\` [${a.kind}] ${a.name}${brief ? " — " + brief : ""}`);
        });
      }
    } else if (asset) {
      lines.push(`- assetId: \`${asset.id || ""}\`（\`@${asset.handle || asset.name}\` · ${asset.name || ""} · ${asset.kind || ""}）`);
      lines.push(`- targetId / category: \`${targetId}\` / \`${category}\``);
      lines.push(``);
      lines.push(`## 2. 资产结构化设定`);
      if (asset.kind === "audio") {
        const ap = createDefaultAudioProfile(asset.audioProfile, asset.voiceBinding);
        const rInfo = audioRoleInfo(ap.role);
        lines.push(`- 音频定位：${rInfo.label} (\`${ap.role}\`)`);
        if (ap.durationSec > 0) lines.push(`- 目标时长：${ap.durationSec}s${ap.loopable ? "（可循环）" : ""}`);
        if (ap.role === "bgm") {
          if (ap.title) lines.push(`- 曲名：${ap.title}`);
          if (ap.styleTags) lines.push(`- 风格标签：${ap.styleTags}`);
          if (ap.bpm > 0) lines.push(`- BPM：${ap.bpm}`);
          lines.push(`- 纯音乐：${ap.instrumental ? "是" : "否"}`);
          if (ap.negativeTags) lines.push(`- 排除标签：${ap.negativeTags}`);
          if (ap.lyrics) lines.push(`- 歌词/结构：\n${ap.lyrics}`);
        } else if (ap.role === "voice") {
          if (ap.instruction) lines.push(`- 语气指令：${ap.instruction}`);
          if (ap.sampleLine) lines.push(`- 试听台词：${ap.sampleLine}`);
        } else {
          lines.push(`- 音效分类：${ap.sfxCategory}`);
        }
      }
      if (asset.description) lines.push(`- 描述：${asset.description}`);
      if (asset.appearancePrompt) lines.push(`- 外观描述：${asset.appearancePrompt}`);
      if (Array.isArray(asset.spec) && asset.spec.length) {
        asset.spec.forEach((sp) => {
          if (sp && String(sp.value || "").trim()) lines.push(`- ${sp.label || sp.key}: ${String(sp.value).trim()}`);
        });
      }
    }

    if (ironRules.length) {
      lines.push(``);
      lines.push(`## ${entityType === "shot" ? "4" : "3"}. 全局铁律与设定参考`);
      ironRules.forEach((d) => {
        const snippet = String(d.content || "").replace(/\s+/g, " ").trim().slice(0, 200);
        lines.push(`- 《${d.title || d.category}》${snippet ? "：" + snippet : ""}`);
      });
    }

    const upsertPayload = {
      action: "prompt_target_upsert",
      workId: work.id || "",
      ...(chapter && chapter.id ? { chapterId: chapter.id } : {}),
      ...(entityType === "shot" && shot ? { shotId: shot.id } : {}),
      ...(entityType !== "shot" && asset ? { assetId: asset.id } : {}),
      data: {
        entityType,
        targetId,
        label: targetLabel,
        category,
        prompt: `<此处填入专为 ${targetLabel} 定制的完整提示词>`,
        negativePrompt: `<可选负向提示词>`,
        params: category === "video" && shot ? `duration=${shot.durationSec}s, ratio=${look.aspectRatio || "16:9"}` : category === "audio" ? `duration=${(asset && asset.audioProfile && asset.audioProfile.durationSec) || 30}s` : `--ar ${look.aspectRatio || "16:9"}`,
        source: "agent",
      },
    };
    const refreshPayload = {
      action: "refresh_ui",
      workId: work.id || "",
      ...(chapter && chapter.id ? { chapterId: chapter.id } : {}),
      ...(entityType === "shot" && shot ? { shotId: shot.id } : {}),
      data: { tab: entityType === "global_asset" ? "global" : "chapter" },
    };

    lines.push(``);
    lines.push(`## 执行步骤`);
    lines.push(`1. 如需完整设定集/铁律正文，先调用 \`mtnode_director\` 的 \`get_work_brief\`（workId=\`${work.id || ""}\`）。`);
    lines.push(`2. 按「${targetLabel}」最佳语法编写提示词并调用 \`prompt_target_upsert\` 写回：`);
    lines.push("```json");
    lines.push(JSON.stringify(upsertPayload, null, 2));
    lines.push("```");
    if (entityType === "shot" && shot) {
      lines.push(`3. 建议调用 \`shot_validate_prompt\` 校验时间段覆盖率与引用完整性。`);
    }
    lines.push(`${entityType === "shot" && shot ? "4" : "3"}. 刷新 MTNode 导演台界面：`);
    lines.push("```json");
    lines.push(JSON.stringify(refreshPayload, null, 2));
    lines.push("```");
    return lines.join("\n");
  }

  return {
    SHOT_SIZES,
    CAMERA_MOVES,
    CAMERA_ANGLES,
    FOCAL_LENGTHS,
    LIGHTING_PRESETS,
    DEFAULT_DIRECTOR_PREFS,
    normalizeDirectorPrefs,
    parseFocalMm,
    evaluateCameraAtTime,
    evaluateActorTracksAtTime,
    createDefaultPrevizStage,
    createDefaultPreviz,
    createDefaultSubShot,
    computeSubShotTimeline,
    getSubShotAtTime,
    resolveSegmentPreviz,
    buildPrevizMcpPrompt,
    buildTargetPromptMcpPrompt,
    SHOT_STATUSES,
    GLOBAL_DOC_CATS,
    CHAPTER_DOC_CATS,
    DASHBOARD_GRID_COLS,
    DASHBOARD_ROW_PX,
    DASHBOARD_GAP_PX,
    ASSET_KINDS,
    ASSET_MEDIA_DOMAINS,
    AUDIO_ROLES,
    AUDIO_SFX_CATEGORIES,
    AUDIO_REF_ROLES,
    VIDEO_ROLES,
    AUDIO_SPEC_TEMPLATES,
    AUDIO_PROMPT_TARGETS,
    ASSET_SPEC_TEMPLATES,
    SHOT_SPEC_TEMPLATE,
    PROMPT_BRAND_FAMILIES,
    IMAGE_PROMPT_TARGETS,
    SHOT_PROMPT_TARGETS,
    mediaDomainOfAsset,
    audioRoleInfo,
    audioRoleOfAsset,
    audioPromptTargetsForRole,
    createDefaultAudioProfile,
    canonicalBrandId,
    brandMetaOf,
    brandOfModel,
    resolvePromptForBrand,
    buildShotPseudoDescDraft,
    tokenizePseudoShotDesc,
    tokenizeShotDesc: tokenizePseudoShotDesc,
    ASSET_REF_ROLES,
    TAKE_STAGES,
    REF_ROLES,
    PROMPT_FORMATS,
    GEN_MODES,
    PROJECT_TEMPLATES,
    uid,
    nowIso,
    round2,
    round3,
    clone,
    sizeFromAspect,
    shotSizeInfo,
    cameraMoveInfo,
    statusInfo,
    defaultRefRoleForAsset,
    assetThumbPathOf,
    isAssetPlaceholder,
    collectAssetUsageMap,
    formatAssetUsageLine,
    collectAllWorkAssets,
    assetMergeStem,
    groupAssetLibraryEntries,
    normalizeGridRect,
    gridRectsOverlap,
    findFreeGridSlot,
    resolveGridCollisions,
    compactGridVertical,
    moveGridCard,
    ensureDashboardGridLayout,
    normalizeSpecList,
    createDefaultSpecForAsset,
    createDefaultSpecForShot,
    specToPlainText,
    normalizePromptTargets,
    buildTargetPromptDraft,
    normalizeRefGallery,
    syncAssetRefFields,
    nextTakeSuffix,
    normalizeTake,
    docCategoryLabelOf,
    createDefaultDashboard,
    createDefaultDoc,
    sortDocsByGrid,
    sortGlobalDocs,
    safeFileSlug,
    globalDocRelPath,
    chapterDirRelPath,
    docSummaryOf,
    buildWorkBrief,
    createDefaultAsset,
    createDefaultVideoNode,
    createDefaultTimeline,
    createEmptyShot,
    createDefaultChapter,
    createStarterWork,
    createStarterProject,
    normalizeWork,
    findChapter,
    findShot,
    allShotsInEpisode,
    selectedTakeOf,
    getChapterEffectiveAssets,
    getChapterEffectiveDocs,
    shotIsRefActive,
    detectPromptFormat,
    resolveEffectivePromptFormat,
    buildPromptTemplate,
    parsePromptSegments,
    tokenizeStructuredPrompt,
    findAssetByHandle,
    parseAssetHandles,
    resolveShotAssets,
    checkConsentForShot,
    collectRefImages,
    compileShotPrompt,
    normalizeTimeline,
    syncTimelineFromShots,
    timelineDurationSec,
    computeSnapTime,
    applyTimelineOp,
    parseScriptLocal,
    computeShotDiff,
    applyShotDiffOps,
    buildModelMatrix,
    routeModelForShot,
    checkBudgetGuardrails,
    computeIdempotencyKey,
    fmtSrtTime,
    fmtTc,
    buildTimelineEntries,
    buildSrtFromTimeline,
    buildEdlFromTimeline,
    buildFcpxmlFromTimeline,
    buildOtioFromTimeline,
    buildJianyingDraftFromTimeline,
    buildSrt,
    buildEdl,
    buildFcpxml,
    buildOtio,
    buildJianyingDraft,
  };
});
