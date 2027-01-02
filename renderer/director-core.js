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

  /* ── 漫画分镜预演（导演手绘分镜图）画风与数据工厂 ─────────────────────── */
  const SKETCH_STYLES = [
    {
      id: "storyboard_bw",
      label: "黑白导演线稿",
      prompt: "black and white director storyboard sketch, clean expressive pencil and ink linework, loose hatching shadows, clear silhouette and framing, simple directional arrows optional, film production storyboard frame, rough paper texture, minimal background clutter, no text labels, no captions, no watermarks",
    },
    {
      id: "manga_ink",
      label: "漫画墨线网点",
      prompt: "Japanese manga storyboard panel, crisp black ink dip-pen linework, screentone halftone shading, dramatic speed lines and high-contrast shadow shapes, dynamic cinematic framing, comic key art illustration, monochrome black and white, no speech bubbles, no text, no watermarks",
    },
    {
      id: "marker_rough",
      label: "马克笔分镜速写",
      prompt: "film production storyboard illustration with black fine-liner ink and grey/warm-toned Copic marker wash shading, bold cinematic light-and-shadow blocking, clear character pose and depth planes, studio pre-visualization sketch on board paper, no text, no watermark",
    },
    {
      id: "watercolor_board",
      label: "淡彩氛围分镜",
      prompt: "cinematic watercolor and ink concept storyboard illustration, loose hand-drawn outlines with muted atmospheric color washes, clear lighting mood and depth composition, film director visual development frame, painterly sketch aesthetic, no text, no watermark",
    },
  ];

  function createDefaultSubShotSketch(over) {
    const o = over && typeof over === "object" ? over : {};
    const styleId = SKETCH_STYLES.some((s) => s.id === o.style) ? o.style : "storyboard_bw";
    return {
      path: String(o.path || ""),
      style: styleId,
      prompt: String(o.prompt || ""),
      model: String(o.model || ""),
      history: Array.isArray(o.history) ? clone(o.history) : [],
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
      sketch: o.sketch && typeof o.sketch === "object" ? createDefaultSubShotSketch(o.sketch) : createDefaultSubShotSketch({}),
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
    { id: "video_frame", label: "视频首帧" },
    { id: "video", label: "视频" },
    { id: "audio", label: "音频" },
  ];

  const PREV_TAIL_PROMPT_RE = /@(?:上一镜尾帧|上镜尾帧|上一视频尾帧|上一镜首帧|上一视频首帧|前镜尾帧|prev_tail|prev_last_frame|prev_video_tail|prev_first_frame)(?=[\s，。、；：！？,.;:!?)）】\]"'\n（(]|$)/gi;

  function extractPrevTailPromptTokens(text) {
    const src = String(text || "");
    if (!src) return [];
    const out = [];
    const re = new RegExp(PREV_TAIL_PROMPT_RE.source, "gi");
    let m;
    while ((m = re.exec(src))) {
      if (!m[0]) break;
      if (!out.includes(m[0])) out.push(m[0]);
    }
    return out;
  }

  function hasPrevTailPromptToken(text) {
    return extractPrevTailPromptTokens(text).length > 0;
  }

  function stripPrevTailPromptTokens(text) {
    const src = String(text || "");
    if (!src) return "";
    const re = new RegExp(PREV_TAIL_PROMPT_RE.source, "gi");
    return src
      .replace(re, "")
      .replace(/[ \t]{2,}/g, " ")
      .replace(/\s+([，。、；：！？,.;:!?])/g, "$1")
      .trim();
  }

  function resolvePrevTailFrameFromShot(sourceShot, chapter) {
    if (!sourceShot || typeof sourceShot !== "object") {
      return { existingLastFramePath: "", sourceVideoPath: "", sourceTakeId: "" };
    }
    const takes = Array.isArray(sourceShot.takes) ? sourceShot.takes : [];
    const selTake = selectedTakeOf(sourceShot);
    let existingLastFramePath = "";
    let sourceVideoPath = "";
    let sourceTakeId = "";
    if (selTake && selTake.kind === "video") {
      sourceTakeId = String(selTake.id || "");
      if (selTake.path) sourceVideoPath = String(selTake.path);
      if (selTake.lastFramePath) existingLastFramePath = String(selTake.lastFramePath);
    }
    if (!sourceVideoPath) {
      for (let i = takes.length - 1; i >= 0; i--) {
        const tk = takes[i];
        if (tk && tk.kind === "video" && tk.path) {
          sourceVideoPath = String(tk.path);
          if (!sourceTakeId) sourceTakeId = String(tk.id || "");
          if (!existingLastFramePath && tk.lastFramePath) existingLastFramePath = String(tk.lastFramePath);
          break;
        }
      }
    }
    if (!existingLastFramePath) {
      for (let i = takes.length - 1; i >= 0; i--) {
        const tk = takes[i];
        if (tk && tk.lastFramePath) {
          existingLastFramePath = String(tk.lastFramePath);
          break;
        }
      }
    }
    if (!existingLastFramePath && chapter && Array.isArray(chapter.assets)) {
      const codeHandle = `${sourceShot.code || ""}_尾帧`;
      const vfAsset = chapter.assets.find((a) =>
        a && a.kind === "video_frame" && (a.sourceShotId === sourceShot.id || (sourceShot.code && a.handle === codeHandle)),
      );
      if (vfAsset) {
        const p = assetThumbPathOf(vfAsset) || String(vfAsset.mediaPath || "");
        if (p) existingLastFramePath = p;
      }
    }
    return { existingLastFramePath, sourceVideoPath, sourceTakeId };
  }

  function detectShotPrevTailDependency(shot, chapter) {
    const empty = {
      enabled: false,
      byContinuity: false,
      byPrompt: false,
      matchedTokens: [],
      sourceShotId: "",
      sourceShotCode: "",
      existingLastFramePath: "",
      sourceVideoPath: "",
      sourceTakeId: "",
      needsSourceVideo: false,
      ready: false,
    };
    if (!shot || typeof shot !== "object") return empty;
    const cont = shot.continuity && typeof shot.continuity === "object" ? shot.continuity : {};
    const byContinuity = String(cont.mode || "") === "prev_tail";

    const tokens = [];
    const addTokens = (txt) => {
      for (const tk of extractPrevTailPromptTokens(txt)) {
        if (!tokens.includes(tk)) tokens.push(tk);
      }
    };
    addTokens(shot.promptText);
    addTokens(shot.visualPrompt);
    if (Array.isArray(shot.promptTargets)) {
      for (const pt of shot.promptTargets) {
        if (pt && (!pt.category || pt.category === "video")) addTokens(pt.prompt);
      }
    }
    const byPrompt = tokens.length > 0;
    const enabled = byContinuity || byPrompt;
    if (!enabled) return empty;

    const shots = chapter && Array.isArray(chapter.shots) ? chapter.shots : [];
    let sourceShot = null;
    const explicitFrom = String(cont.fromShotId || "").trim();
    if (explicitFrom) {
      sourceShot = shots.find((s) => s && (s.id === explicitFrom || s.code === explicitFrom)) || null;
    }
    if (!sourceShot && shots.length) {
      const idx = shots.findIndex((s) => s && s.id === shot.id);
      if (idx > 0) sourceShot = shots[idx - 1] || null;
    }
    const frameInfo = resolvePrevTailFrameFromShot(sourceShot, chapter);
    const hasSrcFrame = !!frameInfo.existingLastFramePath;
    const hasSrcVid = !!frameInfo.sourceVideoPath;
    const needsSourceVideo = !sourceShot || (!hasSrcFrame && !hasSrcVid);
    return {
      enabled: true,
      byContinuity,
      byPrompt,
      matchedTokens: tokens,
      sourceShotId: sourceShot ? String(sourceShot.id || "") : "",
      sourceShotCode: sourceShot ? String(sourceShot.code || sourceShot.id || "") : "",
      existingLastFramePath: frameInfo.existingLastFramePath,
      sourceVideoPath: frameInfo.sourceVideoPath,
      sourceTakeId: frameInfo.sourceTakeId,
      needsSourceVideo,
      ready: !!(sourceShot && (hasSrcFrame || hasSrcVid)),
    };
  }

  function clearShotPrevTailDependency(shot) {
    if (!shot || typeof shot !== "object") return { changed: false, removedTokens: [] };
    let changed = false;
    const removedTokens = [];
    const trackStrip = (val) => {
      const found = extractPrevTailPromptTokens(val);
      for (const tk of found) if (!removedTokens.includes(tk)) removedTokens.push(tk);
      if (!found.length) return val;
      changed = true;
      return stripPrevTailPromptTokens(val);
    };

    if (shot.continuity && typeof shot.continuity === "object" && String(shot.continuity.mode || "") === "prev_tail") {
      shot.continuity = Object.assign({}, shot.continuity, {
        mode: "none",
        fromShotId: "",
        startFramePath: "",
      });
      changed = true;
    }
    if (typeof shot.promptText === "string") shot.promptText = trackStrip(shot.promptText);
    if (typeof shot.visualPrompt === "string") shot.visualPrompt = trackStrip(shot.visualPrompt);
    if (Array.isArray(shot.promptTargets)) {
      shot.promptTargets = shot.promptTargets.map((pt) => {
        if (!pt || (pt.category && pt.category !== "video") || typeof pt.prompt !== "string") return pt;
        const nextP = trackStrip(pt.prompt);
        return nextP !== pt.prompt ? Object.assign({}, pt, { prompt: nextP }) : pt;
      });
    }
    return { changed, removedTokens };
  }

  function analyzeBatchPrevTailConflicts(shots, targetIds, chapter) {
    const idSet = targetIds instanceof Set ? targetIds : new Set(Array.isArray(targetIds) ? targetIds : []);
    const list = Array.isArray(shots) ? shots : [];
    const dependentShots = [];
    const conflictShots = [];
    const missingSourceShots = [];
    for (const s of list) {
      if (!s || !idSet.has(s.id)) continue;
      const dep = detectShotPrevTailDependency(s, chapter);
      if (!dep.enabled) continue;
      const sourceInBatch = !!(dep.sourceShotId && idSet.has(dep.sourceShotId));
      const row = {
        shotId: String(s.id || ""),
        shotCode: String(s.code || s.id || ""),
        sourceShotId: dep.sourceShotId,
        sourceShotCode: dep.sourceShotCode,
        byContinuity: dep.byContinuity,
        byPrompt: dep.byPrompt,
        matchedTokens: dep.matchedTokens,
        needsSourceVideo: dep.needsSourceVideo,
        sourceInBatch,
        ready: dep.ready,
      };
      dependentShots.push(row);
      if (sourceInBatch || dep.needsSourceVideo || !dep.sourceShotId) {
        conflictShots.push(row);
      }
      if (!sourceInBatch && (dep.needsSourceVideo || !dep.sourceShotId)) {
        missingSourceShots.push(row);
      }
    }
    return {
      hasDependency: dependentShots.length > 0,
      hasConcurrencyConflict: conflictShots.some((r) => r.sourceInBatch || r.needsSourceVideo || !r.sourceShotId),
      dependentShots,
      conflictShots,
      missingSourceShots,
    };
  }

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
    { id: "refine", label: "精修备选" },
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

  const VOICE_EMOTION_PRESETS = [
    { id: "happy", label: "开心 / 轻快", instruction: "语气明亮轻快、语调略微上扬，带着笑意与活力", sampleLine: "太好了！我就知道我们一定能做到！" },
    { id: "angry", label: "愤怒 / 激动", instruction: "压抑不住怒火，声音绷紧有力、节奏急促，带着质问感", sampleLine: "够了！我早就警告过你，不要再碰我的底线！" },
    { id: "sad", label: "悲伤 / 低落", instruction: "语速缓慢低沉、气息微弱克制，带着淡淡哽咽与失落感", sampleLine: "原来从一开始……你就没打算留下来。" },
    { id: "fear", label: "恐惧 / 紧张", instruction: "呼吸急促、声线轻颤发紧，压低音量带着警觉与不安", sampleLine: "嘘……别出声，门外好像有什么东西在靠近。" },
    { id: "gentle", label: "温柔 / 轻声", instruction: "语调柔软温暖、语速舒缓，带着包容与轻声安慰", sampleLine: "别怕，我就在这儿，一切都会过去的。" },
    { id: "cold", label: "冷漠 / 嘲讽", instruction: "声线清冷平直、尾音微凉，不带温度且略含淡淡嘲讽", sampleLine: "就这点本事，也敢来和我谈条件？" },
    { id: "surprise", label: "惊讶 / 震惊", instruction: "吸气停顿后音量骤提，语调急扬，充满难以置信的震撼", sampleLine: "什么？！你刚刚说的人……真的还活着？" },
  ];

  const VIDEO_ROLES = [
    { id: "ref_clip", label: "参考视频" },
    { id: "motion_ref", label: "动作/运镜参考" },
    { id: "vfx_plate", label: "特效素材" },
    { id: "generated", label: "生成产物" },
    { id: "edited_cut", label: "剪辑成片" },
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
    { id: "fix", label: "修复", tone: "ok" },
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
    { id: "blank", name: "空白作品", desc: "从零构建全局文档、素材库、章节（每章 = 1 条完整成片/单集）与分镜", aspectRatio: "16:9", fps: 24, resolution: "720p" },
    { id: "short_drama", name: "短剧 / 漫剧作品", desc: "预置全局文档骨架与「第 1 集」（每章 = 1 集完整成片）", aspectRatio: "9:16", fps: 24, resolution: "720p" },
    { id: "tvc_ad", name: "广告 TVC 作品", desc: "预置品牌规范文档骨架与单片「正片」章节（1 条完整成片）", aspectRatio: "16:9", fps: 24, resolution: "1080p" },
    { id: "mv", name: "音乐 MV 作品", desc: "预置视觉圣经骨架与单片「完整 MV」章节（1 条完整成片）", aspectRatio: "16:9", fps: 24, resolution: "1080p" },
    { id: "doc_film", name: "纪录 / 长片作品", desc: "每集/单部完整成片对应 1 章，适合强一致性管理", aspectRatio: "16:9", fps: 24, resolution: "1080p" },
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

  function summarizeRefGalleryEntry(g) {
    if (!g || typeof g !== "object") return null;
    const out = {
      id: g.id || "",
      handle: g.handle || "",
      label: g.label || "",
      role: g.role || "",
      path: g.path || "",
    };
    if (g.isPrimary) out.isPrimary = true;
    if (g.placeholder) out.placeholder = true;
    if (g.model) out.model = String(g.model);
    const pLen = String(g.prompt || "").trim().length;
    if (pLen > 0) out.promptLen = pLen;
    return out;
  }

  function summarizeVoiceOrAudioBrief(a) {
    if (!a || typeof a !== "object") return null;
    const ap = a.audioProfile && typeof a.audioProfile === "object" ? a.audioProfile : null;
    if (a.kind === "character") {
      if (!ap) return null;
      const stdPath = String(ap.refAudioPath || "").trim();
      const candCnt = Array.isArray(ap.voiceDesignCandidates) ? ap.voiceDesignCandidates.length : 0;
      const emoCnt = Array.isArray(ap.voiceEmotions) ? ap.voiceEmotions.length : 0;
      const prov = String(ap.provider || "").trim();
      const hasStd = !!(stdPath || String(ap.voicePresetId || "").trim() || (prov === "deepseek_tts" && ap.deepseekVoice));
      if (!hasStd && !candCnt && !emoCnt) return null;
      const out = {};
      if (hasStd) out.hasStdRef = true;
      if (stdPath) out.stdAudioPath = stdPath;
      if (prov) out.provider = prov;
      if (candCnt) out.candidateCount = candCnt;
      if (emoCnt) out.emotionCount = emoCnt;
      return out;
    }
    if (a.kind === "audio") {
      const out = {};
      const role = audioRoleOfAsset(a);
      if (role) out.audioRole = role;
      if (ap) {
        if (Number(ap.bpm) > 0) out.bpm = Number(ap.bpm);
        if (Number(ap.durationSec) > 0) out.durationSec = Number(ap.durationSec);
        if (ap.isVocal !== undefined) out.isVocal = !!ap.isVocal;
        if (Array.isArray(ap.lyricsCues) && ap.lyricsCues.length) out.lyricsCueCount = ap.lyricsCues.length;
        if (Array.isArray(ap.sections) && ap.sections.length) out.sectionCount = ap.sections.length;
        if (Array.isArray(ap.markers) && ap.markers.length) out.markerCount = ap.markers.length;
        if (Array.isArray(ap.instrumentCues) && ap.instrumentCues.length) out.instrumentCueCount = ap.instrumentCues.length;
      }
      return Object.keys(out).length ? out : null;
    }
    return null;
  }

  function summarizeAssetForIndex(a, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const mode = o.mode === "projection" ? "projection" : "index";
    const includeRefs = o.includeRefs !== undefined ? !!o.includeRefs : mode === "projection";
    const includeSpec = o.includeSpec !== undefined ? !!o.includeSpec : mode === "projection";
    const specList = Array.isArray(a.spec) ? a.spec : [];
    const specObj = {};
    const specKeys = [];
    for (const s of specList) {
      if (s && s.value && String(s.value).trim()) {
        const k = s.label || s.key;
        if (k) {
          specObj[k] = String(s.value).trim();
          specKeys.push(k);
        }
      }
    }
    const rawRefs = Array.isArray(a.refGallery) ? a.refGallery : [];
    const slimRefs = includeRefs ? rawRefs.map(summarizeRefGalleryEntry).filter(Boolean) : undefined;
    const refHandles = rawRefs.map((g) => (g && (g.handle || g.label || g.id)) || "").filter(Boolean);
    const refCount = rawRefs.length || (Array.isArray(a.refImages) ? a.refImages.length : 0);
    const voiceSummary = summarizeVoiceOrAudioBrief(a);
    const ptList = Array.isArray(a.promptTargets) ? a.promptTargets : [];
    const audioRole = a.kind === "audio" ? audioRoleOfAsset(a) : "";
    const aliasKeys = assetAliasKeys(a);
    const legacyIds = assetLegacyIdsOf(a);

    if (mode === "projection") {
      const out = {
        id: a.id,
        handle: a.handle || a.name,
        kind: a.kind,
        name: a.name,
        rev: a.rev || 1,
        mediaDomain: mediaDomainOfAsset(a),
        audioRole,
        hasMedia: !!assetThumbPathOf(a),
        mediaPath: assetThumbPathOf(a) || "",
        refCount,
        description: String(a.appearancePrompt || a.description || "").slice(0, 120),
        spec: specObj,
        promptTargets: ptList.map((t) => ({
          targetId: t.targetId,
          label: t.label,
          category: t.category,
          len: String(t.prompt || "").length,
        })),
      };
      if (aliasKeys.length) out.aliases = aliasKeys;
      if (legacyIds.length) out.legacyIds = legacyIds;
      if (includeRefs) out.refGallery = slimRefs;
      else out.refHandles = refHandles;
      if (voiceSummary) out.audioBrief = voiceSummary;
      return out;
    }

    const out = {
      id: a.id,
      handle: a.handle || a.name,
      kind: a.kind,
      name: a.name,
      rev: a.rev || 1,
      mediaDomain: mediaDomainOfAsset(a),
      hasMedia: !!assetThumbPathOf(a),
      mediaPath: assetThumbPathOf(a) || "",
      refCount,
      refHandles,
      description: String(a.appearancePrompt || a.description || "").slice(0, 100),
    };
    if (aliasKeys.length) out.aliases = aliasKeys;
    if (legacyIds.length) out.legacyIds = legacyIds;
    if (audioRole) out.audioRole = audioRole;
    if (specKeys.length) out.specKeys = specKeys;
    if (ptList.length) out.promptTargetIds = ptList.map((t) => t.targetId).filter(Boolean);
    if (includeRefs) out.refGallery = slimRefs;
    if (includeSpec) out.spec = specObj;
    if (voiceSummary) out.audioBrief = voiceSummary;
    return out;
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

    const rawAssets = (w.global && w.global.assets) || [];
    const assetsProjection = rawAssets.map((a) => summarizeAssetForIndex(a, { mode: "projection" }));
    const assets = o.includeAssetDetails
      ? assetsProjection
      : rawAssets.map((a) => summarizeAssetForIndex(a, { mode: "index" }));

    let totalShots = 0;
    let approvedShots = 0;
    let totalChapterAssets = 0;
    const chapters = (w.chapters || []).map((ch, idx) => {
      const dirRel = chapterDirRelPath(ch, idx);
      const mdRel = `${dirRel}/CHAPTER.md`;
      const shotsRel = `${dirRel}/shots.json`;
      const shs = Array.isArray(ch.shots) ? ch.shots : [];
      const chAsts = Array.isArray(ch.assets) ? ch.assets.filter((a) => a && typeof a === "object") : [];
      totalShots += shs.length;
      totalChapterAssets += chAsts.length;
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
        assetCount: chAsts.length,
        assets: chAsts.map((a) => summarizeAssetForIndex(a, { mode: "index" })),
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
        chapterAssetCount: totalChapterAssets,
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
    if (w.look && w.look.defaultVideoBrand) {
      const bm = brandMetaOf(w.look.defaultVideoBrand, "video");
      lines.push(`- **目标视频模型**: ${bm.label} (\`${bm.id}\`)（单片段支持绑定多品牌）`);
    }
    if (dash.coverPath) lines.push(`- **封面**: \`${dash.coverPath}\``);
    if (root) lines.push(`- **目录**: \`${root}\``);
    lines.push("", "## 全局关键信息（按首页网格布局顺序）", "");
    if (!docItems.length) {
      lines.push("_暂无全局文档_");
    } else {
      for (const d of docItems) {
        const flags = [];
        if (d.injectToPrompt) flags.push("引导 Agent");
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
    lines.push("## 章节目录（每章 = 1 条完整独立成片视频 / 单集）", "");
    if (!chapters.length) {
      lines.push("_暂无章节_");
    } else {
      for (const c of chapters) {
        const chAstSuffix = c.assetCount ? ` · ${c.assetCount} 章素材` : "";
        lines.push(`- **${String(c.index).padStart(2, "0")}. ${c.title}** — ${c.shotCount} 镜（已通过 ${c.approvedCount}）${chAstSuffix} · \`${c.chapterMdRelPath}\` / \`${c.shotsJsonRelPath}\``);
      }
    }
    lines.push("", "## 全局素材索引", "");
    if (!assets.length) {
      lines.push("_暂无全局素材_");
    } else {
      lines.push(`优先用 MCP \`mtnode_director\` 的 \`asset_list\`（按 kind/scope/query 筛选）与 \`asset_get\`（按 id/handle 精查单个素材完整设定与生图提示词），避免整份扫描 \`global/assets.json\`（共 ${assets.length} 项）：`);
      for (const a of assets.slice(0, 80)) {
        const desc = a.description ? String(a.description).slice(0, 60) : "";
        lines.push(`- \`@${a.handle}\` (${a.kind}, \`${a.id}\`, ${a.refCount} refs)${desc ? " — " + desc : ""}`);
      }
      if (assets.length > 80) lines.push(`- …其余 ${assets.length - 80} 项请用 \`asset_list\` 分页查询`);
    }
    const chapterAssetEntries = chapters.flatMap((c) => (c.assets || []).map((a) => ({ chapter: c, asset: a })));
    if (chapterAssetEntries.length) {
      lines.push("", "## 章节素材索引", "");
      for (const { chapter: c, asset: a } of chapterAssetEntries.slice(0, 120)) {
        const desc = a.description ? String(a.description).slice(0, 60) : "";
        lines.push(`- [${String(c.index).padStart(2, "0")}. ${c.title}] \`@${a.handle}\` (${a.kind}, \`${a.id}\`, ${a.refCount} refs)${desc ? " — " + desc : ""}`);
      }
      if (chapterAssetEntries.length > 120) lines.push(`- …其余 ${chapterAssetEntries.length - 120} 项请用 \`asset_list\`（传 chapterId 或 scope:"all"）分页查询`);
    }

    return { index, markdown: lines.join("\n").trim() + "\n", assetsProjection };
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
    { id: "custom_audio", label: "自定义音频品牌", category: "audio", audioRole: "all", family: "custom", lang: "any", aliases: [], supportsParams: true, hint: "自定义音频生成平台提示词" },
  ];

  const IMAGE_PROMPT_TARGETS = [
    { id: "midjourney", label: "Midjourney", category: "image", family: "mj_tag", lang: "en", aliases: ["mj"], supportsParams: true, hint: "英文标签 + 质感词 + --ar/--v 参数" },
    { id: "openai", label: "OpenAI（GPT Image）", category: "image", family: "nl_image", lang: "zh/en", aliases: ["gpt_image", "gpt", "dalle"], hint: "细致自然语言描述主体、服饰、光影与构图" },
    { id: "google", label: "Google（Gemini / Imagen）", category: "image", family: "nl_image", lang: "zh/en", aliases: ["nano_banana", "gemini", "imagen"], hint: "自然语言清晰交代主体一致性与参考约束" },
    { id: "flux", label: "FLUX", category: "image", family: "en_photoreal", lang: "en", aliases: ["flux3", "flux_dev"], hint: "英文写实自然句描述，避免堆砌权重词" },
    { id: "qwen", label: "通义千问（Qwen-Image）", category: "image", family: "cn_image", lang: "zh", aliases: ["qwen_image"], hint: "中文精确视觉描述，适合角色定妆与文字" },
    { id: "jimeng_img", label: "即梦生图", category: "image", family: "cn_image", lang: "zh", aliases: ["seedream"], hint: "中文视觉场景与光影描述" },
    { id: "sd", label: "Stable Diffusion / ComfyUI", category: "image", family: "sd_tag", lang: "en", aliases: ["sdxl", "comfyui"], supportsParams: true, hint: "逗号分隔 tag 词组 + 反向提示词" },
    { id: "custom", label: "自定义品牌", category: "image", family: "custom", lang: "any", aliases: [], supportsParams: true, hint: "用户自定义平台或模型品牌提示词" },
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
    { id: "midjourney", label: "Midjourney 首帧", category: "image", family: "mj_tag", lang: "en", aliases: ["mj"], supportsParams: true, hint: "首帧概念图 MJ 英文提示词 + --ar" },
    { id: "openai", label: "OpenAI 首帧", category: "image", family: "nl_image", lang: "zh/en", aliases: ["gpt_image", "gpt"], hint: "首帧自然语言详述提示词" },
    { id: "generic", label: "通用视频", category: "video", family: "generic", lang: "zh", aliases: [], hint: "通用时间段与 @资产引用格式" },
    { id: "custom", label: "自定义品牌", category: "video", family: "custom", lang: "any", aliases: [], supportsParams: true, hint: "用户自定义视频/图像品牌提示词" },
  ];

  const GARBAGE_OBJ_RE = /^(?:\[object\s+[^\]]+\]\s*,?\s*)+$/i;

  function brandSupportsInlineParams(targetIdOrBrand, category) {
    const raw = String(targetIdOrBrand || "").trim().toLowerCase();
    if (!raw) return false;
    const cat = category === "image" || category === "video" || category === "audio" ? category : undefined;
    const list = allBrandCatalog(cat);
    const canon = canonicalBrandId(raw, cat);
    const hit = list.find((b) => b.id === canon || b.id === raw || (b.aliases || []).includes(raw));
    if (hit) return !!hit.supportsParams;
    if (cat) {
      const all = allBrandCatalog();
      const anyCanon = canonicalBrandId(raw);
      const anyHit = all.find((b) => b.id === anyCanon || b.id === raw || (b.aliases || []).includes(raw));
      if (anyHit) return !!anyHit.supportsParams;
    }
    return /(?:midjourney|\bmj\b|\bsdxl?\b|comfyui|stable.?diff|^custom)/i.test(raw);
  }

  function formatBrandParamsText(val, targetId) {
    if (val === null || val === undefined) return "";
    if (typeof val === "string") {
      const s = val.trim();
      if (!s || GARBAGE_OBJ_RE.test(s)) return "";
      return s;
    }
    if (typeof val === "number" || typeof val === "boolean") {
      return String(val);
    }
    if (Array.isArray(val)) {
      return val.map((it) => formatBrandParamsText(it, targetId)).filter(Boolean).join(" ").trim();
    }
    if (typeof val === "object") {
      const keys = Object.keys(val);
      if (!keys.length) return "";
      const isMj = /midjourney|\bmj\b/i.test(String(targetId || ""));
      let hasNested = false;
      const parts = [];
      for (const k of keys) {
        const v = val[k];
        if (v === null || v === undefined || v === "") continue;
        if (typeof v === "object") {
          hasNested = true;
          break;
        }
        const cleanKey = String(k).trim();
        if (!cleanKey) continue;
        if (isMj) {
          const flag = cleanKey.startsWith("-") ? cleanKey : `--${cleanKey}`;
          if (typeof v === "boolean") {
            if (v) parts.push(flag);
          } else {
            parts.push(`${flag} ${v}`);
          }
        } else {
          if (typeof v === "boolean") parts.push(`${cleanKey}=${v ? "true" : "false"}`);
          else parts.push(`${cleanKey}=${v}`);
        }
      }
      if (!hasNested) return parts.join(" ").trim();
      try {
        const js = JSON.stringify(val);
        return js === "{}" || js === "[]" ? "" : js;
      } catch (_) {
        return "";
      }
    }
    return "";
  }

  function formatExtraParamsJson(val) {
    if (val === null || val === undefined) return "";
    if (typeof val === "string") {
      const s = val.trim();
      if (!s || GARBAGE_OBJ_RE.test(s)) return "";
      return s;
    }
    if (typeof val === "object") {
      if (Array.isArray(val)) {
        if (!val.length) return "";
        try { return JSON.stringify(val); } catch (_) { return ""; }
      }
      if (!Object.keys(val).length) return "";
      try {
        const js = JSON.stringify(val);
        return js === "{}" ? "" : js;
      } catch (_) {
        return "";
      }
    }
    const s = String(val).trim();
    return GARBAGE_OBJ_RE.test(s) ? "" : s;
  }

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

  const AUDIO_MARKER_KINDS = [
    { id: "hit", label: "瞬态/重击", color: "#f87171" },
    { id: "drop", label: "Drop/爆发", color: "#fb923c" },
    { id: "fill", label: "过门/加花", color: "#fbbf24" },
    { id: "silence", label: "静默/骤停", color: "#94a3b8" },
    { id: "cut", label: "切镜点", color: "#22d3ee" },
    { id: "flashcard", label: "闪卡/卡点", color: "#60a5fa" },
  ];

  const AUDIO_SECTION_COLORS = [
    "#38bdf8", "#34d399", "#fbbf24", "#fb923c", "#f87171", "#22d3ee", "#a3e635", "#94a3b8",
  ];

  function normalizeBpm(val) {
    const n = Number(val);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.round(Math.min(400, n) * 100) / 100;
  }

  function normalizeTimeSignature(raw) {
    let num = 4;
    let den = 4;
    if (typeof raw === "string") {
      const m = raw.trim().match(/^(\d{1,2})\s*\/\s*(\d{1,2})$/);
      if (m) { num = Number(m[1]); den = Number(m[2]); }
    } else if (Array.isArray(raw) && raw.length >= 2) {
      num = Number(raw[0]);
      den = Number(raw[1]);
    } else if (raw && typeof raw === "object") {
      num = Number(raw.num !== undefined ? raw.num : raw.numerator);
      den = Number(raw.den !== undefined ? raw.den : raw.denominator);
    }
    num = Number.isFinite(num) ? Math.max(1, Math.min(16, Math.round(num))) : 4;
    den = [2, 4, 8, 16].includes(Math.round(den)) ? Math.round(den) : 4;
    return { num, den };
  }

  function normalizeBeatGrid(list, maxDur) {
    if (!Array.isArray(list) || !list.length) return [];
    const cap = Number.isFinite(Number(maxDur)) && Number(maxDur) > 0 ? Number(maxDur) + 0.05 : Infinity;
    const nums = [];
    for (const v of list) {
      const n = Number(typeof v === "object" && v !== null ? (v.timeSec !== undefined ? v.timeSec : v.t) : v);
      if (!Number.isFinite(n) || n < 0 || n > cap) continue;
      nums.push(round3(n));
    }
    nums.sort((a, b) => a - b);
    const out = [];
    for (const n of nums) {
      if (!out.length || n - out[out.length - 1] >= 0.01) out.push(n);
    }
    return out;
  }

  function normalizeAudioSections(list, maxDur) {
    if (!Array.isArray(list) || !list.length) return [];
    const cap = Number.isFinite(Number(maxDur)) && Number(maxDur) > 0 ? Number(maxDur) : Infinity;
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (!s || typeof s !== "object") continue;
      const rawSt = s.startSec !== undefined ? s.startSec : s.start;
      const rawEd = s.endSec !== undefined ? s.endSec : s.end;
      const st = Number(rawSt);
      let ed = Number(rawEd);
      if (!Number.isFinite(st) || !Number.isFinite(ed) || st < 0) continue;
      if (st >= cap) continue;
      if (Number.isFinite(cap)) ed = Math.min(cap, ed);
      if (ed <= st + 0.02) continue;
      const color = String(s.color || "").trim() || AUDIO_SECTION_COLORS[i % AUDIO_SECTION_COLORS.length];
      const item = {
        id: String(s.id || uid("sec")),
        startSec: round3(st),
        endSec: round3(ed),
        label: String(s.label || s.name || `段落 ${i + 1}`).trim() || `段落 ${i + 1}`,
        color,
      };
      if (s.energy !== undefined && Number.isFinite(Number(s.energy))) {
        item.energy = round3(Math.max(0, Math.min(1, Number(s.energy))));
      }
      out.push(item);
    }
    out.sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);
    return out;
  }

  function normalizeAudioMarkers(list, maxDur) {
    if (!Array.isArray(list) || !list.length) return [];
    const cap = Number.isFinite(Number(maxDur)) && Number(maxDur) > 0 ? Number(maxDur) + 0.05 : Infinity;
    const validKinds = new Set(AUDIO_MARKER_KINDS.map((k) => k.id));
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      if (!m || typeof m !== "object") continue;
      const rawT = m.timeSec !== undefined ? m.timeSec : (m.t !== undefined ? m.t : m.time);
      const t = Number(rawT);
      if (!Number.isFinite(t) || t < 0 || t > cap) continue;
      const rawKind = String(m.kind || "hit").trim().toLowerCase();
      const kind = validKinds.has(rawKind) ? rawKind : "hit";
      const item = {
        id: String(m.id || uid("mrk")),
        timeSec: round3(t),
        kind,
        label: String(m.label || m.name || "").trim() || (AUDIO_MARKER_KINDS.find((k) => k.id === kind) || { label: "标针" }).label,
      };
      if (m.instrument !== undefined && String(m.instrument || "").trim()) {
        item.instrument = String(m.instrument).trim();
      }
      out.push(item);
    }
    out.sort((a, b) => a.timeSec - b.timeSec);
    return out;
  }

  const INSTRUMENT_PRESET_COLORS = [
    { key: "钢琴", color: "#f5b82e", aliases: ["piano", "keys", "keyboard", "琴"] },
    { key: "吉他", color: "#fb923c", aliases: ["guitar", "electric guitar", "acoustic"] },
    { key: "弦乐", color: "#38bdf8", aliases: ["string", "violin", "cello", "viola", "提琴"] },
    { key: "鼓", color: "#f85149", aliases: ["drum", "kick", "snare", "hihat", "percussion", "打击"] },
    { key: "贝斯", color: "#4ade80", aliases: ["bass"] },
    { key: "合成器", color: "#22d3ee", aliases: ["synth", "pad", "lead", "arp", "电音"] },
    { key: "管乐", color: "#facc15", aliases: ["brass", "sax", "flute", "horn", "trumpet", "萨克斯", "长笛"] },
    { key: "其他", color: "#94a3b8", aliases: [] },
  ];

  function defaultInstrumentColor(instrument) {
    const s = String(instrument || "").trim().toLowerCase();
    if (!s) return "#f5b82e";
    for (const p of INSTRUMENT_PRESET_COLORS) {
      if (p.key !== "其他" && s.includes(p.key)) return p.color;
      if (Array.isArray(p.aliases) && p.aliases.some((a) => s.includes(a))) return p.color;
    }
    return "#f5b82e";
  }

  function normalizeInstrumentCues(list, sourceDurationSec) {
    if (!Array.isArray(list) || !list.length) return [];
    const cap = Number.isFinite(Number(sourceDurationSec)) && Number(sourceDurationSec) > 0
      ? Number(sourceDurationSec)
      : Infinity;
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const x = list[i];
      if (!x || typeof x !== "object") continue;
      const rs = Number(x.startSec !== undefined ? x.startSec : x.start);
      const re = Number(x.endSec !== undefined ? x.endSec : x.end);
      if (!Number.isFinite(rs) || !Number.isFinite(re)) continue;
      const startSec = Math.max(0, Math.min(cap, rs));
      const endSec = Math.max(0, Math.min(cap, re));
      if (endSec <= startSec + 0.01) continue;
      const instrument = String(x.instrument || "").trim();
      const label = String(x.label || x.title || x.text || instrument || "乐器片段").trim();
      const detail = String(x.detail || x.description || x.note || "").trim();
      const item = {
        id: String(x.id || uid("inst")),
        startSec: round3(startSec),
        endSec: round3(endSec),
        instrument,
        label,
        color: String(x.color || defaultInstrumentColor(instrument || label)),
      };
      if (detail) item.detail = detail;
      out.push(item);
    }
    out.sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);
    return out;
  }

  function normalizeVoiceDesignCandidates(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    for (const raw of list) {
      if (!raw || typeof raw !== "object") continue;
      const p = String(raw.path || raw.audioPath || "").trim();
      const vid = String(raw.voiceId || "").trim();
      const line = String(raw.line || "").trim();
      if (!p && !vid && !line) continue;
      out.push({
        id: String(raw.id || uid("vcand")),
        path: p,
        prompt: String(raw.prompt || raw.instruction || "").trim(),
        line,
        engine: String(raw.engine || "").trim(),
        model: String(raw.model || "").trim(),
        voiceId: vid,
        seed: Number.isFinite(Number(raw.seed)) && Number(raw.seed) > 0 ? Math.round(Number(raw.seed)) : 0,
        cfgScale: Number.isFinite(Number(raw.cfgScale ?? raw.cfg)) && Number(raw.cfgScale ?? raw.cfg) > 0
          ? Math.round(Number(raw.cfgScale ?? raw.cfg) * 10) / 10
          : 0,
        durationSec: Number.isFinite(Number(raw.durationSec)) && Number(raw.durationSec) > 0 ? round3(Number(raw.durationSec)) : 0,
        createdAt: String(raw.createdAt || ""),
      });
    }
    return out;
  }

  function normalizeVoiceEmotions(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    for (const raw of list) {
      if (!raw || typeof raw !== "object") continue;
      const emotion = String(raw.emotion || raw.id || "").trim();
      const label = String(raw.label || emotion || "").trim();
      if (!emotion && !label) continue;
      const sampleLine = String(raw.sampleLine || raw.line || "").trim();
      out.push({
        id: String(raw.id || uid("vemo")),
        emotion: emotion || label,
        label: label || emotion,
        instruction: String(raw.instruction || "").trim(),
        sampleLine,
        audioPath: String(raw.audioPath || raw.path || "").trim(),
        refText: String(raw.refText || sampleLine || "").trim(),
        engine: String(raw.engine || "").trim(),
        model: String(raw.model || "").trim(),
        seed: Number.isFinite(Number(raw.seed)) && Number(raw.seed) > 0 ? Math.round(Number(raw.seed)) : 0,
        cfgScale: Number.isFinite(Number(raw.cfgScale ?? raw.cfg)) && Number(raw.cfgScale ?? raw.cfg) > 0
          ? Math.round(Number(raw.cfgScale ?? raw.cfg) * 10) / 10
          : 0,
        durationSec: Number.isFinite(Number(raw.durationSec)) && Number(raw.durationSec) > 0 ? round3(Number(raw.durationSec)) : 0,
        createdAt: String(raw.createdAt || ""),
      });
    }
    return out;
  }

  function normalizeVoiceTestClips(arr) {
    if (!Array.isArray(arr)) return [];
    const out = [];
    const seen = new Set();
    for (const raw of arr) {
      if (!raw || typeof raw !== "object") continue;
      const p = String(raw.path || raw.audioPath || "").trim();
      if (!p) continue;
      const id = String(raw.id || uid("vtest")).trim();
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({
        id,
        path: p,
        text: String(raw.text || "").trim(),
        instruction: String(raw.instruction || "").trim(),
        variantId: String(raw.variantId || "standard").trim() || "standard",
        variantLabel: String(raw.variantLabel || "标准参考音色").trim() || "标准参考音色",
        engine: String(raw.engine || "").trim(),
        model: String(raw.model || "").trim(),
        speed: Number.isFinite(Number(raw.speed)) && Number(raw.speed) > 0 ? Number(raw.speed) : 1.0,
        durationSec: Number.isFinite(Number(raw.durationSec)) && Number(raw.durationSec) > 0 ? round3(Number(raw.durationSec)) : 0,
        createdAt: String(raw.createdAt || ""),
      });
    }
    return out;
  }

  function resolveVoiceVariantSource(asset, variantIdOrKey) {
    const a = asset && typeof asset === "object" ? asset : {};
    const ap = createDefaultAudioProfile(a.audioProfile, a.voiceBinding);
    const keyRaw = String(variantIdOrKey || "").trim();
    const keyLow = keyRaw.toLowerCase();
    if (!keyRaw || keyLow === "standard" || keyLow === "default" || keyRaw === "标准" || keyRaw === "标准参考音色") {
      return {
        mode: "standard",
        variantId: "standard",
        emotion: "standard",
        label: ap.standardVoiceLabel || "标准参考音色",
        refAudioPath: ap.refAudioPath || "",
        refText: ap.refText || "",
        voicePresetId: ap.voicePresetId || "",
        deepseekVoice: ap.deepseekVoice || "stella",
        instruction: ap.instruction || "",
        hasOwnAudio: !!ap.refAudioPath,
      };
    }
    const emos = Array.isArray(ap.voiceEmotions) ? ap.voiceEmotions : [];
    const hit = emos.find((e) => {
      if (!e) return false;
      return String(e.id || "").toLowerCase() === keyLow
        || String(e.emotion || "").toLowerCase() === keyLow
        || String(e.label || "").toLowerCase() === keyLow;
    });
    if (hit) {
      return {
        mode: "emotion",
        variantId: hit.id,
        emotion: hit.emotion || hit.id,
        label: hit.label || hit.emotion,
        refAudioPath: hit.audioPath || ap.refAudioPath || "",
        refText: hit.audioPath ? (hit.refText || hit.sampleLine || ap.refText || "") : (ap.refText || ""),
        voicePresetId: ap.voicePresetId || "",
        deepseekVoice: ap.deepseekVoice || "stella",
        instruction: hit.instruction || "",
        hasOwnAudio: !!hit.audioPath,
      };
    }
    const preset = VOICE_EMOTION_PRESETS.find((p) => p.id.toLowerCase() === keyLow || p.label.toLowerCase() === keyLow);
    if (preset) {
      return {
        mode: "emotion",
        variantId: preset.id,
        emotion: preset.id,
        label: preset.label,
        refAudioPath: ap.refAudioPath || "",
        refText: ap.refText || "",
        voicePresetId: ap.voicePresetId || "",
        deepseekVoice: ap.deepseekVoice || "stella",
        instruction: preset.instruction || "",
        hasOwnAudio: false,
      };
    }
    return {
      mode: "standard",
      variantId: "standard",
      emotion: "standard",
      label: ap.standardVoiceLabel || "标准参考音色",
      refAudioPath: ap.refAudioPath || "",
      refText: ap.refText || "",
      voicePresetId: ap.voicePresetId || "",
      deepseekVoice: ap.deepseekVoice || "stella",
      instruction: ap.instruction || "",
      hasOwnAudio: !!ap.refAudioPath,
    };
  }

  function createDefaultAudioProfile(over, legacyVoiceBinding) {
    const o = over && typeof over === "object" ? over : {};
    const vb = legacyVoiceBinding && typeof legacyVoiceBinding === "object" ? legacyVoiceBinding : {};
    const rawRole = String(o.role || "").trim().toLowerCase();
    const role = (rawRole === "voice" || rawRole === "bgm" || rawRole === "sfx") ? rawRole : "voice";
    const defaultProvider = role === "bgm" ? "auto" : role === "voice" ? String(vb.engine || "auto") : "manual";
    const rawCnt = Number(o.voiceDesignCount);
    const voiceDesignCount = Number.isFinite(rawCnt) && rawCnt > 0 ? Math.max(1, Math.min(5, Math.round(rawCnt))) : 3;
    return {
      role,
      provider: String(o.provider || defaultProvider || "auto"),
      durationSec: Number.isFinite(Number(o.durationSec)) ? Math.max(0, Number(o.durationSec)) : (role === "bgm" ? 30 : role === "sfx" ? 3 : 0),
      loopable: !!o.loopable,
      useCloud: !!o.useCloud,
      // 配音 / 音色（voice）
      characterId: String(o.characterId || ""),
      voicePresetId: String(o.voicePresetId !== undefined ? o.voicePresetId : (vb.presetId || "")),
      voiceMode: String(o.voiceMode || "auto"), // auto | clone | design | direction
      refAudioPath: String(o.refAudioPath !== undefined ? o.refAudioPath : (vb.refAudio || "")),
      refText: String(o.refText || ""),
      instruction: String(o.instruction || ""),
      sampleLine: String(o.sampleLine || ""),
      speed: Number.isFinite(Number(o.speed)) && Number(o.speed) > 0 ? Number(o.speed) : 1.0,
      deepseekVoice: o.deepseekVoice === "tide" ? "tide" : "stella",
      // 音色设计批量候选与多情绪衍生（对标 Breeze）
      voiceSetting: String(o.voiceSetting || ""),
      voiceDesignPrompt: String(o.voiceDesignPrompt || ""),
      voiceDesignPromptTier: o.voiceDesignPromptTier === "detail" ? "detail" : "brief",
      voiceDesignLine: String(o.voiceDesignLine || ""),
      voiceDesignCount,
      voiceDesignCandidates: normalizeVoiceDesignCandidates(o.voiceDesignCandidates),
      standardVoiceLabel: String(o.standardVoiceLabel || "标准参考音色"),
      standardVoiceId: String(o.standardVoiceId || ""),
      voiceEmotions: normalizeVoiceEmotions(o.voiceEmotions),
      voiceTestClips: normalizeVoiceTestClips(o.voiceTestClips),
      // 背景音乐 / 配乐（bgm）
      styleTags: String(o.styleTags || ""),
      negativeTags: String(o.negativeTags || ""),
      lyrics: String(o.lyrics || ""),
      lyricsCues: Array.isArray(o.lyricsCues) ? normalizeLyricsCues(o.lyricsCues) : [],
      instrumentCues: Array.isArray(o.instrumentCues) ? normalizeInstrumentCues(o.instrumentCues) : [],
      title: String(o.title || ""),
      bpm: normalizeBpm(o.bpm),
      beatOffsetSec: Number.isFinite(Number(o.beatOffsetSec)) ? round3(Math.max(0, Number(o.beatOffsetSec))) : 0,
      timeSignature: normalizeTimeSignature(o.timeSignature),
      beatGrid: normalizeBeatGrid(o.beatGrid),
      sections: normalizeAudioSections(o.sections),
      markers: normalizeAudioMarkers(o.markers),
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

  function resolveWorkTargetVideoBrand(work) {
    const lk = (work && work.look) || {};
    const explicit = canonicalBrandId(lk.defaultVideoBrand, "video");
    if (explicit) return explicit;
    if (lk.defaultVideoModel || lk.defaultVideoProviderId) {
      const inferred = brandOfModel(lk.defaultVideoModel, lk.defaultVideoProviderId, "video");
      if (inferred && inferred !== "generic") return inferred;
    }
    return "";
  }

  function resolveShotDesiredBrand(shot, work) {
    const vn = (shot && shot.videoNode) || {};
    if (vn.model || vn.providerId) {
      const fromShot = brandOfModel(vn.model, vn.providerId, "video");
      if (fromShot && fromShot !== "generic") return fromShot;
    }
    const fromWork = resolveWorkTargetVideoBrand(work);
    if (fromWork) return fromWork;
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
      .filter((a) => shotIsRefActive(s, a.id, undefined, a))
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

  function tokenizePseudoShotDesc(text, effAssets, shot, chapter) {
    const src = String(text || "");
    const lines = src.split("\n");
    const out = [];
    const assets = Array.isArray(effAssets) ? effAssets : [];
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
        const hits = [];
        const named = findNamedAssetRefSpans(rest, assets);
        for (const sp of named) {
          hits.push({ start: sp.start, end: sp.end, prio: 1, type: "ref", text: sp.text, refHit: sp });
        }
        const re = /(@\d+(?:\.\d+)?s\s*[-~–—]\s*\d+(?:\.\d+)?s|\[[^\]]+\]|"[^"]*"|“[^”]*”|@[^\s@,，。；;、\]）)()【】<>|]{1,64})/g;
        let m;
        while ((m = re.exec(rest))) {
          if (!m[0]) break;
          const tok = m[0];
          if (/^@\d/.test(tok)) hits.push({ start: m.index, end: m.index + tok.length, prio: 2, type: "time", text: tok });
          else if (tok.startsWith("[")) hits.push({ start: m.index, end: m.index + tok.length, prio: 2, type: "camera", text: tok });
          else if (tok.startsWith('"') || tok.startsWith("“")) hits.push({ start: m.index, end: m.index + tok.length, prio: 2, type: "str", text: tok });
          else if (tok.startsWith("@")) hits.push({ start: m.index, end: m.index + tok.length, prio: 3, type: "ref", text: tok });
        }
        hits.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start) || a.prio - b.prio);
        let last = 0;
        for (const h of hits) {
          if (h.start < last) continue;
          if (h.start > last) out.push({ type: "text", text: rest.slice(last, h.start) });
          if (h.type === "ref") {
            const rh = h.refHit || findAssetRefByToken(h.text.slice(1), assets, shot, chapter);
            const ast = rh && rh.asset ? rh.asset : null;
            const refId = rh && rh.refId ? rh.refId : "";
            const variant = rh && rh.variant ? rh.variant : "";
            const isSubRef = !!(rh && rh.isSubRef);
            const isFirstFrame = !!(rh && rh.isFirstFrame);
            const isAlignedAudio = !!(rh && rh.isAlignedAudio);
            const isReferenced = (isFirstFrame || isAlignedAudio)
              ? true
              : ast
                ? (isSubRef ? shotIsRefActive(shot, ast.id, refId || variant, ast) : shotIsRefActive(shot, ast.id, undefined, ast))
                : false;
            out.push({
              type: "ref",
              text: h.text,
              handle: h.text.slice(1),
              assetId: ast ? ast.id : "",
              refId,
              variant,
              isSubRef,
              slotTag: (rh && rh.slotTag) || "",
              slotRole: (rh && rh.slotRole) || "",
              isFirstFrame,
              isPrevTail: !!(rh && rh.isPrevTail),
              isAlignedAudio,
              previewPath: (rh && rh.previewPath) || "",
              previewName: (rh && rh.previewName) || "",
              previewHandle: (rh && rh.previewHandle) || "",
              sourceShotCode: (rh && rh.sourceShotCode) || "",
              prevTailReady: !!(rh && rh.prevTailReady),
              prevTailHasVideo: !!(rh && rh.prevTailHasVideo),
              prevTailNeedsVideo: !!(rh && rh.prevTailNeedsVideo),
              resolved: !!(ast || isFirstFrame || isAlignedAudio),
              referenced: isReferenced,
            });
          } else {
            out.push({ type: h.type, text: h.text });
          }
          last = h.end;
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

  function pruneEmptyStandardSpecs(list) {
    const norm = normalizeSpecList(list);
    const hasFilled = norm.some((x) => String(x.value || "").trim() !== "");
    if (!hasFilled) return norm;
    return norm.filter((x) => !x.standard || String(x.value || "").trim() !== "");
  }

  function specObjectToList(obj) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return [];
    const out = [];
    for (const [k, v] of Object.entries(obj)) {
      const key = String(k || "").trim();
      const val = v == null ? "" : String(v).trim();
      if (!key || !val) continue;
      out.push({
        id: "sp_" + key.replace(/[^a-zA-Z0-9_-]/g, "_"),
        key,
        label: key,
        value: val,
        standard: false,
      });
    }
    return out;
  }

  function parseSpecFromLegacyText(legacyText, kind, audioRole) {
    const legacy = String(legacyText || "").trim();
    if (!legacy) return [];
    const k = String(kind || "");
    const tpl = k === "audio"
      ? (AUDIO_SPEC_TEMPLATES[String(audioRole || "voice")] || AUDIO_SPEC_TEMPLATES.voice)
      : (ASSET_SPEC_TEMPLATES[k] || ASSET_SPEC_TEMPLATES.default);
    const byLabel = new Map(tpl.map((f) => [f.label, f]));
    const parts = legacy.split(/[；;\n]+/).map((s) => s.trim()).filter(Boolean);
    const kvHits = [];
    for (const seg of parts) {
      const m = seg.match(/^([^：:]{1,16})[：:]\s*(.+)$/);
      if (m) {
        const lbl = m[1].trim();
        const val = m[2].trim();
        if (lbl && val) {
          const hit = byLabel.get(lbl);
          kvHits.push({
            id: hit ? ("sp_" + hit.key) : ("sp_" + lbl.replace(/[^a-zA-Z0-9_-]/g, "_") + "_" + kvHits.length),
            key: hit ? hit.key : lbl,
            label: lbl,
            value: val,
            standard: false,
          });
        }
      }
    }
    if (kvHits.length >= 2) return kvHits;
    const primary = tpl.find((f) => f.key === "appearance" || f.key === "layout" || f.key === "form" || f.key === "art_style" || f.key === "timbre" || f.key === "genre" || f.key === "source_material" || f.key === "content" || f.key === "subject") || tpl[0];
    if (!primary) return [{ id: "sp_appearance", key: "appearance", label: "特征描述", value: legacy, standard: false }];
    return [{
      id: "sp_" + primary.key,
      key: primary.key,
      label: primary.label,
      value: legacy,
      standard: true,
    }];
  }

  function createDefaultSpecForAsset(kind, existingSpec, legacyText, audioRole) {
    if (Array.isArray(existingSpec)) {
      return pruneEmptyStandardSpecs(existingSpec);
    }
    if (existingSpec && typeof existingSpec === "object") {
      const converted = specObjectToList(existingSpec);
      if (converted.length) return converted;
    }
    const legacy = String(legacyText || "").trim();
    if (legacy) {
      return parseSpecFromLegacyText(legacy, kind, audioRole);
    }
    const k = String(kind || "");
    const tpl = k === "audio"
      ? (AUDIO_SPEC_TEMPLATES[String(audioRole || "voice")] || AUDIO_SPEC_TEMPLATES.voice)
      : (ASSET_SPEC_TEMPLATES[k] || ASSET_SPEC_TEMPLATES.default);
    return tpl.map((f) => ({
      id: "sp_" + f.key,
      key: f.key,
      label: f.label,
      value: "",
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
        params: formatBrandParamsText(item.params, targetId),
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
    const seenPaths = new Set();
    const seenIds = new Set();
    const isAudAsset = kind === "audio";
    const isVidAsset = kind === "video";
    const allowPlaceholder = !isAudAsset && !isVidAsset;
    const mediaRe = isAudAsset
      ? /\.(mp3|wav|ogg|flac|aac|m4a)$/i
      : isVidAsset
        ? /\.(mp4|mov|webm|mkv|avi|m4v)$/i
        : /\.(png|jpe?g|webp|bmp|gif|avif|svg)$/i;
    const defaultRole = isAudAsset ? "master" : isVidAsset ? "ref_clip" : "";
    const push = (entry) => {
      if (!entry || typeof entry !== "object") return;
      const p = String(entry.path || "").trim();
      const rawId = String(entry.id || "").trim();
      const hasMeta = !!(
        entry.placeholder === true ||
        String(entry.label || "").trim() ||
        String(entry.prompt || "").trim() ||
        String(entry.handle || "").trim() ||
        rawId
      );
      if (!p) {
        if (!allowPlaceholder || !hasMeta) return;
        const pid = rawId || ("rg_ph_" + out.length + "_" + Math.random().toString(36).slice(2, 6));
        if (seenIds.has(pid)) return;
        seenIds.add(pid);
        const item = {
          id: pid,
          label: String(entry.label || `待补图 ${out.length + 1}`).trim() || `待补图 ${out.length + 1}`,
          role: String(entry.role || "variant"),
          path: "",
          placeholder: true,
          isPrimary: false,
        };
        if (entry.handle !== undefined && String(entry.handle).trim()) item.handle = String(entry.handle).trim().replace(/^@+/, "");
        if (entry.prompt !== undefined) item.prompt = String(entry.prompt);
        if (entry.negativePrompt !== undefined && String(entry.negativePrompt).trim()) item.negativePrompt = String(entry.negativePrompt);
        if (entry.model !== undefined && String(entry.model).trim()) item.model = String(entry.model);
        if (entry.params !== undefined) {
        const fp = formatBrandParamsText(entry.params, entry.model);
        if (fp) item.params = fp;
      }
        out.push(item);
        return;
      }
      const norm = p.replace(/\\/g, "/").toLowerCase();
      if (seenPaths.has(norm)) return;
      seenPaths.add(norm);
      const base = p.split(/[\\/]/).pop() || p;
      const itemId = rawId || ("rg_" + out.length + "_" + norm.slice(-8).replace(/[^a-z0-9]/g, ""));
      seenIds.add(itemId);
      const item = {
        id: itemId,
        label: String(entry.label || base.replace(/\.[^.]+$/, "")).trim() || base,
        role: String(entry.role || defaultRole || inferRefRoleFromPath(p)),
        path: p,
        isPrimary: !!entry.isPrimary,
      };
      if (entry.handle !== undefined && String(entry.handle).trim()) item.handle = String(entry.handle).trim().replace(/^@+/, "");
      if (entry.prompt !== undefined && String(entry.prompt).trim()) item.prompt = String(entry.prompt);
      if (entry.negativePrompt !== undefined && String(entry.negativePrompt).trim()) item.negativePrompt = String(entry.negativePrompt);
      if (entry.model !== undefined && String(entry.model).trim()) item.model = String(entry.model);
      if (entry.params !== undefined) {
        const fp = formatBrandParamsText(entry.params, entry.model);
        if (fp) item.params = fp;
      }
      out.push(item);
    };
    if (Array.isArray(gallery)) gallery.forEach(push);
    if (mediaPath && mediaRe.test(mediaPath)) {
      push({ path: mediaPath, role: defaultRole || inferRefRoleFromPath(mediaPath), isPrimary: !out.some((x) => x.path) });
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
    // Only non-empty images may be primary; clear accidental primary flag on placeholder slots
    out.forEach((x) => { if (!x.path) x.isPrimary = false; });
    const firstWithPath = out.find((x) => !!x.path);
    if (firstWithPath && !out.some((x) => x.isPrimary && x.path)) firstWithPath.isPrimary = true;
    return out;
  }

  function syncAssetRefFields(asset) {
    if (!asset || typeof asset !== "object") return asset;
    const kind = String(asset.kind || "");
    const gal = normalizeRefGallery(asset.refGallery, asset.refImages, asset.turnaround, asset.mediaPath, kind);
    asset.refGallery = gal;
    if (kind === "audio" || kind === "video") {
      const prim = gal.find((x) => x.isPrimary && x.path) || gal.find((x) => x.path) || null;
      if (prim) asset.mediaPath = prim.path;
      return asset;
    }
    asset.refImages = gal.map((x) => x.path).filter(Boolean);
    const prim = gal.find((x) => x.isPrimary && x.path) || gal.find((x) => x.path) || null;
    if (prim && (!asset.mediaPath || /\.(png|jpe?g|webp|bmp|gif|avif|svg)$/i.test(asset.mediaPath))) {
      asset.mediaPath = prim.path;
    }
    const ta = gal.find((x) => x.role === "turnaround" && x.path) || prim;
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
        source: String(o.source || ""),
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

  const ASSET_ALIAS_INPUT_KEYS = [
    "aliases",
    "alias",
    "legacyAliases",
    "legacyIds",
    "legacyHandles",
    "previousIds",
    "previousHandles",
    "oldIds",
    "oldHandles",
  ];

  function normalizeAssetAliasValues(v) {
    const out = [];
    const push = (x) => {
      if (x === undefined || x === null) return;
      if (Array.isArray(x)) {
        x.forEach(push);
        return;
      }
      const s = String(x).trim();
      if (!s) return;
      if (/[,，;；\n]/.test(s) && !/^https?:/i.test(s)) {
        s.split(/[,，;；\n]+/).forEach(push);
        return;
      }
      const clean = s.replace(/^@+/, "").trim();
      if (clean) out.push(clean);
    };
    push(v);
    return out;
  }

  function normalizeAssetAliasFields(o) {
    const src = o && typeof o === "object" ? o : {};
    const primary = new Set(
      [src.id, src.handle, src.name]
        .map((x) => String(x || "").trim().replace(/^@+/, "").toLowerCase())
        .filter(Boolean),
    );
    const aliases = [];
    const legacyIds = [];
    const seen = new Set();
    const legacyIdSeen = new Set();
    const push = (raw, fromLegacyIdField) => {
      const clean = String(raw || "").trim().replace(/^@+/, "").trim();
      if (!clean) return;
      const low = clean.toLowerCase();
      if (primary.has(low)) return;
      if (fromLegacyIdField || /^ast_/i.test(clean)) {
        if (!legacyIdSeen.has(low)) {
          legacyIdSeen.add(low);
          legacyIds.push(clean);
        }
      }
      if (seen.has(low)) return;
      seen.add(low);
      aliases.push(clean);
    };
    for (const key of ASSET_ALIAS_INPUT_KEYS) {
      const fromLegacyIdField = /(?:legacy|previous|old)ids$/i.test(key);
      for (const val of normalizeAssetAliasValues(src[key])) push(val, fromLegacyIdField);
    }
    return { aliases, legacyIds };
  }

  function assetAliasKeys(asset) {
    if (!asset || typeof asset !== "object") return [];
    const primary = new Set(
      [asset.id, asset.handle, asset.name]
        .map((x) => String(x || "").trim().replace(/^@+/, "").toLowerCase())
        .filter(Boolean),
    );
    const out = [];
    const seen = new Set();
    for (const key of ASSET_ALIAS_INPUT_KEYS) {
      for (const val of normalizeAssetAliasValues(asset[key])) {
        const low = val.toLowerCase();
        if (!low || primary.has(low) || seen.has(low)) continue;
        seen.add(low);
        out.push(val);
      }
    }
    return out;
  }

  function assetLegacyIdsOf(asset) {
    const out = [];
    const seen = new Set();
    const push = (raw) => {
      const clean = String(raw || "").trim().replace(/^@+/, "").trim();
      if (!clean) return;
      const low = clean.toLowerCase();
      if (seen.has(low)) return;
      seen.add(low);
      out.push(clean);
    };
    for (const key of ["legacyIds", "previousIds", "oldIds"]) {
      for (const val of normalizeAssetAliasValues(asset && asset[key])) push(val);
    }
    for (const key of assetAliasKeys(asset)) {
      if (/^ast_/i.test(key)) push(key);
    }
    return out;
  }

  function assetMatchesAlias(asset, rawKey) {
    const q = String(rawKey || "").trim().replace(/^@+/, "").toLowerCase();
    if (!q) return false;
    return assetAliasKeys(asset).some((k) => k.toLowerCase() === q);
  }

  function findAssetByIdOrAlias(list, rawKey) {
    const arr = Array.isArray(list) ? list : [];
    const q = String(rawKey || "").trim().replace(/^@+/, "");
    if (!q) return null;
    const byId = arr.find((a) => a && String(a.id || "").trim() === q);
    if (byId) return byId;
    const hits = arr.filter((a) => a && assetMatchesAlias(a, q));
    if (hits.length === 1) return hits[0];
    return null;
  }

  function migrateLegacyAssetRefs(work, opts) {
    const report = opts && opts.report && typeof opts.report === "object" ? opts.report : null;
    if (report) {
      report.remappedRefs = 0;
      report.normalizedAssets = 0;
      report.aliasCount = 0;
    }
    if (!work || typeof work !== "object") return work;
    const assets = [];
    const normalizeInPlace = (a) => {
      if (!a || typeof a !== "object") return;
      const info = normalizeAssetAliasFields(a);
      if (info.aliases.length) a.aliases = info.aliases;
      else if (a.aliases !== undefined) delete a.aliases;
      if (info.legacyIds.length) a.legacyIds = info.legacyIds;
      else if (a.legacyIds !== undefined) delete a.legacyIds;
      for (const k of ["alias", "legacyAliases", "legacyHandles", "previousIds", "previousHandles", "oldIds", "oldHandles"]) {
        if (a[k] !== undefined) delete a[k];
      }
      if (report && info.aliases.length) report.normalizedAssets++;
      assets.push(a);
    };
    if (work.global && Array.isArray(work.global.assets)) {
      for (const a of work.global.assets) normalizeInPlace(a);
    }
    for (const ch of (Array.isArray(work.chapters) ? work.chapters : [])) {
      for (const a of (ch && Array.isArray(ch.assets) ? ch.assets : [])) normalizeInPlace(a);
    }
    if (!assets.length) return work;

    const primaryKeys = new Set();
    for (const a of assets) {
      for (const v of [a.id, a.handle, a.name]) {
        const low = String(v || "").trim().replace(/^@+/, "").toLowerCase();
        if (low) primaryKeys.add(low);
      }
    }
    const aliasMap = new Map();
    for (const a of assets) {
      const ownPrimary = new Set(
        [a.id, a.handle, a.name]
          .map((v) => String(v || "").trim().replace(/^@+/, "").toLowerCase())
          .filter(Boolean),
      );
      for (const key of assetAliasKeys(a)) {
        const low = key.toLowerCase();
        if (!low || (primaryKeys.has(low) && !ownPrimary.has(low))) continue;
        if (!aliasMap.has(low)) aliasMap.set(low, []);
        const arr = aliasMap.get(low);
        if (!arr.includes(a)) arr.push(a);
      }
    }
    if (report) report.aliasCount = aliasMap.size;
    if (!aliasMap.size) return work;

    const resolveRef = (rawId) => {
      const key = String(rawId || "").trim();
      if (!key) return null;
      const byId = assets.find((a) => String(a.id || "").trim() === key);
      if (byId) return { asset: byId, remap: false };
      const hits = aliasMap.get(key.toLowerCase()) || [];
      if (hits.length === 1) return { asset: hits[0], remap: true };
      return null;
    };
    for (const ch of (Array.isArray(work.chapters) ? work.chapters : [])) {
      for (const sh of ((ch && Array.isArray(ch.shots)) ? ch.shots : [])) {
        const refs = Array.isArray(sh && sh.refs)
          ? sh.refs
          : Array.isArray(sh && sh.assetRefs)
            ? sh.assetRefs
            : null;
        if (!refs) continue;
        for (const r of refs) {
          if (!r || !r.assetId) continue;
          const hit = resolveRef(r.assetId);
          if (hit && hit.remap && hit.asset && hit.asset.id && r.assetId !== hit.asset.id) {
            r.assetId = hit.asset.id;
            if (report) report.remappedRefs++;
          }
        }
      }
    }
    return work;
  }

  function createDefaultAsset(over) {
    const o = over && typeof over === "object" ? over : {};
    const name = String(o.name || "未命名素材").trim() || "未命名素材";
    const handle = String(o.handle || name).replace(/^@+/, "").trim() || name;
    const kind = String(o.kind || "character");
    const legacyDesc = String(o.appearancePrompt || o.description || "");
    const audioProfile = (kind === "audio" || (o.audioProfile && typeof o.audioProfile === "object"))
      ? createDefaultAudioProfile(o.audioProfile || (o.audioRole ? { role: o.audioRole } : null), o.voiceBinding)
      : null;
    const voiceBinding = audioProfile
      ? Object.assign(
          { engine: audioProfile.provider || "breeze", presetId: audioProfile.voicePresetId || "", refAudio: audioProfile.refAudioPath || "" },
          o.voiceBinding || {},
        )
      : Object.assign({ engine: "breeze", presetId: "", refAudio: "" }, o.voiceBinding || {});
    const spec = createDefaultSpecForAsset(kind, o.spec != null ? o.spec : null, legacyDesc, audioProfile ? audioProfile.role : "");
    const derivedDesc = legacyDesc || specToPlainText(spec);
    const promptTargets = normalizePromptTargets(o.promptTargets);
    const aliasFields = normalizeAssetAliasFields(o);
    const asset = {
      id: o.id || uid("ast"),
      handle,
      kind,
      name,
      ...(o.sourceShotId ? { sourceShotId: String(o.sourceShotId) } : {}),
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
      imageCandidates: Array.isArray(o.imageCandidates) ? clone(o.imageCandidates) : [],
      variants: Array.isArray(o.variants) ? clone(o.variants) : [],
      audioProfile,
      ...(aliasFields.aliases.length ? { aliases: aliasFields.aliases } : {}),
      ...(aliasFields.legacyIds.length ? { legacyIds: aliasFields.legacyIds } : {}),
      videoRole: kind === "video" ? String(o.videoRole || "ref_clip") : undefined,
      videoPostMeta: kind === "video" && o.videoPostMeta && typeof o.videoPostMeta === "object"
        ? normalizeVideoPostMeta(o.videoPostMeta)
        : (kind === "video" ? null : undefined),
      voiceBinding,
      consent: Object.assign({ required: false, portraitOk: true, voiceOk: true }, o.consent || {}),
      tags: Array.isArray(o.tags) ? o.tags.slice() : [],
      rev: Math.max(1, Number(o.rev) || 1),
      updatedAt: o.updatedAt || nowIso(),
    };
    return syncAssetRefFields(asset);
  }

  function normalizeVoiceAssetHandleKey(raw) {
    return String(raw || "").trim().replace(/^@+/, "").toLowerCase();
  }

  function normalizeVoiceAssetPathKey(raw) {
    return String(raw || "").trim().replace(/\\/g, "/").toLowerCase();
  }

  function voiceAssetFileStem(filePath) {
    const seg = String(filePath || "").trim().replace(/\\/g, "/").split("/").filter(Boolean).pop() || "";
    return seg.replace(/\.[^.]+$/, "") || seg;
  }

  /**
   * 将角色素材的 audioBrief.stdAudioPath（audioProfile.refAudioPath）自动登记为
   * 可被 `@<角色>_标准音色参考` 解析的音频素材。幂等：已存在同 handle / 同角色 /
   * 同源文件的音频素材时保持原样，不覆盖既有 OP 与音色素材。
   * 纯内核实现；文件存在性由 opts.fileExists 注入（浏览器侧可省略则按非空路径处理）。
   */
  function syncCharacterVoiceAssets(work, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const fileExists = typeof o.fileExists === "function"
      ? o.fileExists
      : (p) => !!String(p || "").trim();
    const dryRun = !!o.dryRun;
    const activateInChapters = o.activateInChapters !== false;
    const result = {
      ok: true,
      dryRun,
      created: [],
      existing: [],
      skipped: [],
      activatedChapterIds: [],
      createdCount: 0,
      existingCount: 0,
      skippedCount: 0,
    };
    if (!work || typeof work !== "object") {
      return { ok: false, error: "无效作品数据" };
    }
    if (!work.global || typeof work.global !== "object") work.global = { docs: [], assets: [] };
    if (!Array.isArray(work.global.assets)) work.global.assets = [];
    const chapters = Array.isArray(work.chapters) ? work.chapters : [];

    const handleIndex = new Map();
    const audioByCharacterId = new Map();
    const audioSourcePaths = new Set();
    const noteExistingAsset = (asset) => {
      if (!asset || typeof asset !== "object") return;
      const hk = normalizeVoiceAssetHandleKey(asset.handle || asset.name);
      if (hk && !handleIndex.has(hk)) handleIndex.set(hk, asset);
      if (asset.kind !== "audio") return;
      const charId = String((asset.audioProfile && asset.audioProfile.characterId) || "").trim();
      if (charId && !audioByCharacterId.has(charId)) audioByCharacterId.set(charId, asset);
      const paths = [
        asset.mediaPath,
        asset.voiceBinding && asset.voiceBinding.refAudio,
        asset.audioProfile && asset.audioProfile.refAudioPath,
      ];
      for (const g of Array.isArray(asset.refGallery) ? asset.refGallery : []) {
        if (g && g.path) paths.push(g.path);
      }
      for (const p of paths) {
        const pk = normalizeVoiceAssetPathKey(p);
        if (pk) audioSourcePaths.add(pk);
      }
    };
    for (const a of work.global.assets) noteExistingAsset(a);
    for (const ch of chapters) {
      for (const a of (ch && Array.isArray(ch.assets) ? ch.assets : [])) noteExistingAsset(a);
    }

    const characters = [];
    for (const a of work.global.assets) {
      if (a && a.kind === "character") characters.push({ charAsset: a, chapter: null, scope: "global" });
    }
    for (const ch of chapters) {
      for (const a of (ch && Array.isArray(ch.assets) ? ch.assets : [])) {
        if (a && a.kind === "character") characters.push({ charAsset: a, chapter: ch, scope: "chapter" });
      }
    }

    for (const { charAsset, chapter, scope } of characters) {
      const ap = charAsset.audioProfile && typeof charAsset.audioProfile === "object" ? charAsset.audioProfile : null;
      const stdPath = String((ap && ap.refAudioPath) || "").trim();
      const charBase = String(charAsset.handle || charAsset.name || "").trim().replace(/^@+/, "");
      const charId = String(charAsset.id || "").trim();
      if (!charBase && !charId) continue;
      const desiredHandle = charBase
        ? (/_标准音色参考$/.test(charBase) ? charBase : `${charBase}_标准音色参考`)
        : "";
      const handleKey = normalizeVoiceAssetHandleKey(desiredHandle);
      const existingByHandle = handleKey ? handleIndex.get(handleKey) || null : null;
      const existingByChar = charId ? audioByCharacterId.get(charId) || null : null;
      const stdPathKey = normalizeVoiceAssetPathKey(stdPath);
      const existingByPath = !!(stdPathKey && audioSourcePaths.has(stdPathKey));

      if (existingByHandle && existingByHandle.kind === "audio") {
        result.existing.push({
          characterId: charId,
          characterHandle: charBase,
          handle: existingByHandle.handle || existingByHandle.name || desiredHandle,
          assetId: existingByHandle.id || "",
          reason: "handle",
        });
        continue;
      }
      if (existingByChar) {
        result.existing.push({
          characterId: charId,
          characterHandle: charBase,
          handle: existingByChar.handle || existingByChar.name || desiredHandle,
          assetId: existingByChar.id || "",
          reason: "characterId",
        });
        continue;
      }
      if (existingByPath) {
        result.existing.push({
          characterId: charId,
          characterHandle: charBase,
          handle: desiredHandle,
          assetId: "",
          reason: "mediaPath",
        });
        continue;
      }
      if (existingByHandle && existingByHandle.kind !== "audio") {
        result.skipped.push({
          characterId: charId,
          characterHandle: charBase,
          handle: desiredHandle,
          reason: "handle_conflict",
        });
        continue;
      }
      if (!ap || !stdPath) {
        result.skipped.push({
          characterId: charId,
          characterHandle: charBase,
          handle: desiredHandle,
          reason: "no_std_audio",
        });
        continue;
      }
      if (!/\.wav$/i.test(stdPath)) {
        result.skipped.push({
          characterId: charId,
          characterHandle: charBase,
          handle: desiredHandle,
          reason: "not_wav",
        });
        continue;
      }
      if (!fileExists(stdPath)) {
        result.skipped.push({
          characterId: charId,
          characterHandle: charBase,
          handle: desiredHandle,
          reason: "missing_file",
        });
        continue;
      }
      if (!desiredHandle) {
        result.skipped.push({
          characterId: charId,
          characterHandle: charBase,
          handle: desiredHandle,
          reason: "no_handle",
        });
        continue;
      }

      const charName = String(charAsset.name || charBase || "角色").trim() || "角色";
      const created = createDefaultAsset({
        kind: "audio",
        handle: desiredHandle,
        name: `${charName} · 标准参考音色`,
        description: `角色 ${charName} 的标准参考音色（由角色素材 ${charBase || charId} 的 audioBrief.stdAudioPath 自动同步）`,
        mediaPath: stdPath,
        tags: ["voice", "标准音色参考", "自动同步"],
        audioProfile: {
          role: "voice",
          characterId: charId,
          provider: String(ap.provider || "auto"),
          voicePresetId: String(ap.voicePresetId || ""),
          refAudioPath: stdPath,
          refText: String(ap.refText || ""),
          format: "wav",
        },
        voiceBinding: {
          engine: String(ap.provider || "auto"),
          presetId: String(ap.voicePresetId || ""),
          refAudio: stdPath,
        },
        refGallery: [{
          id: uid("rg"),
          label: voiceAssetFileStem(stdPath) || desiredHandle,
          role: "master",
          path: stdPath,
          isPrimary: true,
        }],
      });

      result.created.push(created);
      if (handleKey) handleIndex.set(handleKey, created);
      if (charId) audioByCharacterId.set(charId, created);
      if (stdPathKey) audioSourcePaths.add(stdPathKey);
      if (dryRun) continue;

      if (scope === "chapter" && chapter) {
        if (!Array.isArray(chapter.assets)) chapter.assets = [];
        chapter.assets.push(created);
      } else {
        work.global.assets.push(created);
        if (activateInChapters) {
          for (const ch of chapters) {
            if (!ch) continue;
            if (!Array.isArray(ch.activatedGlobalAssetIds)) ch.activatedGlobalAssetIds = [];
            if (!ch.activatedGlobalAssetIds.includes(created.id)) {
              ch.activatedGlobalAssetIds.push(created.id);
              if (ch.id && !result.activatedChapterIds.includes(ch.id)) result.activatedChapterIds.push(ch.id);
            }
          }
        }
      }
    }

    result.createdCount = result.created.length;
    result.existingCount = result.existing.length;
    result.skippedCount = result.skipped.length;
    return result;
  }

  function inferVideoResolutionTier(width, height) {
    const w = Math.max(0, Number(width) || 0);
    const h = Math.max(0, Number(height) || 0);
    const shortSide = w > 0 && h > 0 ? Math.min(w, h) : Math.max(w, h);
    if (shortSide <= 0) return "720P";
    if (shortSide <= 560) return "480P";
    if (shortSide <= 860) return "720P";
    return "1080P";
  }

  function createDefaultVideoFixConfig(over, look) {
    const lk = look || {};
    const o = over && typeof over === "object" ? over : {};
    const normRefList = (arr) => {
      if (!Array.isArray(arr)) return [];
      return arr
        .filter((r) => r && typeof r === "object" && (r.assetId || r.handle || r.name || r.path))
        .map((r) => ({
          assetId: String(r.assetId || "").trim(),
          refId: String(r.refId || "").trim(),
          variant: String(r.variant || "").trim(),
          role: String(r.role || "ref_image").trim() || "ref_image",
          source: String(r.source || "global").trim() || "global",
          path: r.path ? String(r.path).trim() : "",
        }));
    };
    const normStrList = (arr) => Array.isArray(arr)
      ? Array.from(new Set(arr.map((x) => String(x || "").trim()).filter(Boolean)))
      : [];
    const resRaw = String(o.resolution === undefined || o.resolution === null ? "" : o.resolution).trim().toUpperCase();
    const resolution = resRaw === "480P" || resRaw === "720P" || resRaw === "1080P" ? resRaw : "";
    const durNum = o.duration === undefined || o.duration === null || o.duration === "" ? -1 : Number(o.duration);
    const duration = Number.isFinite(durNum) ? (durNum < 0 ? -1 : Math.max(2, Math.min(45, Math.round(durNum)))) : -1;
    const engRaw = String(o.engineType || "cloud").trim();
    const engineType = engRaw === "local_h3" || engRaw === "cloud_compute" ? engRaw : "cloud";
    const mmRaw = String(o.mediaMode || "reference").trim();
    const mediaMode = mmRaw === "auto" || mmRaw === "first_last" ? mmRaw : "reference";
    const ttRaw = String(o.taskType || "edit").trim();
    const taskType = ["auto", "reference", "edit", "extend"].includes(ttRaw) ? ttRaw : "edit";
    const seedNum = o.seed === undefined || o.seed === null || o.seed === "" ? -1 : Number(o.seed);
    const seed = Number.isFinite(seedNum) ? (seedNum < 0 ? -1 : Math.floor(seedNum)) : -1;
    return {
      prompt: String(o.prompt || ""),
      negativePrompt: String(o.negativePrompt || ""),
      refs: normRefList(o.refs),
      extraRefImages: normStrList(o.extraRefImages),
      extraRefAudios: normStrList(o.extraRefAudios),
      extraRefVideos: normStrList(o.extraRefVideos),
      engineType,
      providerId: String(o.providerId || "").trim(),
      model: String(o.model || "").trim(),
      mediaMode,
      taskType,
      resolution,
      ratio: String(o.ratio || "adaptive").trim() || "adaptive",
      duration,
      audio: o.audio !== false,
      seed,
      shotType: String(o.shotType || "").trim(),
      outputFormat: String(o.outputFormat || "mp4").trim() || "mp4",
      watermark: !!o.watermark,
      returnLastFrame: !!o.returnLastFrame,
      enhancePrompt: !!o.enhancePrompt,
      klingToolMode: String(o.klingToolMode || "auto").trim() || "auto",
      klingKeepOriginalSound: o.klingKeepOriginalSound !== false,
      klingHdr: String(o.klingHdr || "").trim(),
      h3Mode: String(o.h3Mode || "r2v").trim() === "fl2va" ? "fl2va" : "r2v",
      customWorkflowId: String(o.customWorkflowId || "").trim(),
      steps: Math.max(1, Number(o.steps) || 20),
      fps: Math.max(1, Number(o.fps) || Number(lk.fps) || 24),
      extraParams: formatExtraParamsJson(o.extraParams),
      lastVideoTaskId: String(o.lastVideoTaskId || "").trim(),
      updatedAt: String(o.updatedAt || ""),
    };
  }

  function normalizeVideoFixConfig(raw, look) {
    return createDefaultVideoFixConfig(raw && typeof raw === "object" ? raw : {}, look);
  }

  /* ── 图像精修：目标资产解析 & 持久化参数规范化 ── */
  function normalizeImageRefineConfig(raw) {
    const o = raw && typeof raw === "object" ? raw : {};
    return {
      engineId: String(o.engineId || "").trim(),
      providerId: String(o.providerId || "").trim(),
      model: String(o.model || "").trim(),
      prompt: String(o.prompt || ""),
      negative: String(o.negative || ""),
      size: String(o.size || "auto").trim() || "auto",
      count: Math.max(1, Math.min(4, Math.round(Number(o.count) || 1))),
      imgQuality: String(o.imgQuality || "").trim(),
      imgBackground: String(o.imgBackground || "").trim(),
      consistentEdit: o.consistentEdit !== false,
      steps: o.steps != null && String(o.steps).trim() !== "" && Number(o.steps) > 0 ? Math.round(Number(o.steps)) : "",
      cfg: o.cfg != null && String(o.cfg).trim() !== "" && Number.isFinite(Number(o.cfg)) ? Number(o.cfg) : "",
      seed: Number.isFinite(Number(o.seed)) ? Math.floor(Number(o.seed)) : -1,
      useCloudCompute: !!o.useCloudCompute,
      updatedAt: String(o.updatedAt || nowIso()),
    };
  }

  function resolveImageRefineTarget(work, query) {
    const q = query && typeof query === "object" ? query : {};
    const w = work && typeof work === "object" ? work : {};
    const chapters = Array.isArray(w.chapters) ? w.chapters : [];
    const globalAssets = w.global && Array.isArray(w.global.assets) ? w.global.assets : [];
    const rawPath = String(q.imagePath || q.path || "").trim();
    const normQ = normVidVerPath(rawPath);
    const wantAssetId = String(q.assetId || "").trim();
    const wantScope = String(q.scope || "").trim();
    const wantChapterId = String(q.chapterId || "").trim();
    const wantRefId = String(q.refId || "").trim();

    const assetMatchesPath = (ast) => {
      if (!ast || !normQ) return null;
      if (Array.isArray(ast.refGallery)) {
        const hit = ast.refGallery.find((g) => g && g.path && normVidVerPath(g.path) === normQ);
        if (hit) return { refId: String(hit.id || ""), label: String(hit.label || "") };
      }
      if (ast.mediaPath && normVidVerPath(ast.mediaPath) === normQ) return { refId: "", label: "主图" };
      if (Array.isArray(ast.refImages) && ast.refImages.some((p) => p && normVidVerPath(p) === normQ)) return { refId: "", label: "参考图" };
      if (ast.turnaround && typeof ast.turnaround === "object") {
        for (const [k, v] of Object.entries(ast.turnaround)) {
          if (v && normVidVerPath(v) === normQ) return { refId: "", label: k };
        }
      }
      if (Array.isArray(ast.imageCandidates)) {
        const hit = ast.imageCandidates.find((c) => c && c.path && normVidVerPath(c.path) === normQ);
        if (hit) return { refId: "", label: "候选图" };
      }
      return null;
    };

    const buildHit = (ast, scope, chapterId, matchMeta) => {
      const m = matchMeta || {};
      const srcPath = rawPath || String(ast.mediaPath || "");
      const refId = wantRefId || m.refId || "";
      return {
        key: `imgref:${scope}:${chapterId || "global"}:${ast.id}:${refId || normVidVerPath(srcPath).split("/").pop() || "main"}`,
        scope,
        chapterId: chapterId || "",
        assetId: String(ast.id || ""),
        assetName: String(ast.name || ast.handle || ast.id || "素材"),
        assetKind: String(ast.kind || "image"),
        sourceImagePath: srcPath,
        sourceRefId: refId,
        sourceLabel: String(m.label || ""),
        asset: ast,
        standalone: false,
      };
    };

    if (wantAssetId) {
      if (wantScope === "chapter" && wantChapterId) {
        const ch = chapters.find((c) => c && c.id === wantChapterId);
        const hit = ch && Array.isArray(ch.assets) ? ch.assets.find((a) => a && a.id === wantAssetId) : null;
        if (hit) return buildHit(hit, "chapter", ch.id, assetMatchesPath(hit));
      }
      const gHit = globalAssets.find((a) => a && a.id === wantAssetId);
      if (gHit) return buildHit(gHit, "global", "", assetMatchesPath(gHit));
      for (const ch of chapters) {
        const cHit = ch && Array.isArray(ch.assets) ? ch.assets.find((a) => a && a.id === wantAssetId) : null;
        if (cHit) return buildHit(cHit, "chapter", ch.id, assetMatchesPath(cHit));
      }
    }

    if (normQ) {
      for (const ast of globalAssets) {
        const m = assetMatchesPath(ast);
        if (m) return buildHit(ast, "global", "", m);
      }
      for (const ch of chapters) {
        for (const ast of (ch && Array.isArray(ch.assets) ? ch.assets : [])) {
          const m = assetMatchesPath(ast);
          if (m) return buildHit(ast, "chapter", ch.id, m);
        }
      }
    }

    if (!rawPath) return null;
    const baseName = rawPath.split(/[\\/]/).pop() || "精修图像";
    return {
      key: `imgref:standalone:${wantChapterId || "global"}:${normQ.slice(-48)}`,
      scope: wantChapterId ? "chapter" : "global",
      chapterId: wantChapterId || "",
      assetId: "",
      assetName: baseName.replace(/\.[^.]+$/, "") || "精修图像",
      assetKind: "image",
      sourceImagePath: rawPath,
      sourceRefId: "",
      sourceLabel: "",
      asset: null,
      standalone: true,
    };
  }

  function resolveVideoFixTarget(work, query) {
    const q = query && typeof query === "object" ? query : {};
    const w = work && typeof work === "object" ? work : {};
    const chapters = Array.isArray(w.chapters) ? w.chapters : [];
    const globalAssets = w.global && Array.isArray(w.global.assets) ? w.global.assets : [];
    const rawPath = String(q.videoPath || "").trim();
    const normQ = normVidVerPath(rawPath);

    const findRootTakeId = (sh, tk) => {
      if (!sh || !tk) return "";
      const byId = new Map((sh.takes || []).filter(Boolean).map((x) => [x.id, x]));
      const seen = new Set();
      let cur = tk;
      while (cur && cur.parentTakeId && !seen.has(cur.id)) {
        seen.add(cur.id);
        const par = byId.get(cur.parentTakeId);
        if (!par) break;
        cur = par;
      }
      return (cur && cur.id) || tk.id || "";
    };

    const takeResult = (ch, sh, tk, overridePath) => {
      const vp = String(overridePath || (tk && tk.path) || rawPath || "").trim();
      const rootTakeId = findRootTakeId(sh, tk);
      return {
        kind: "take",
        key: `take:${sh.id}:${rootTakeId || (tk && tk.id) || "none"}`,
        chapterId: ch ? ch.id : "",
        chapterIndex: ch ? Number(ch.index) || 1 : 1,
        shotId: sh.id,
        takeId: tk ? tk.id : "",
        rootTakeId,
        chapter: ch,
        shot: sh,
        take: tk,
        videoPath: vp,
        label: `${sh.code || sh.title || "镜头"}${tk && tk.suffix ? ` · ${tk.suffix}` : ""}`,
      };
    };

    const assetResult = (scope, ch, ast, overridePath) => {
      const vp = String(overridePath || assetThumbPathOf(ast) || ast.mediaPath || rawPath || "").trim();
      return {
        kind: "asset",
        key: `asset:${ast.id}`,
        scope,
        chapterId: ch ? ch.id : "",
        chapterIndex: ch ? Number(ch.index) || 1 : 1,
        assetId: ast.id,
        chapter: ch || null,
        asset: ast,
        videoPath: vp,
        label: ast.name || ast.handle || "视频素材",
      };
    };

    // Priority 1: shotId
    if (q.shotId) {
      const found = findShot(w, q.shotId);
      if (found && found.shot) {
        const sh = found.shot;
        const takes = Array.isArray(sh.takes) ? sh.takes.filter(Boolean) : [];
        let tk = q.takeId ? takes.find((t) => t.id === q.takeId) || null : null;
        if (!tk && normQ) {
          tk = takes.find((t) => normVidVerPath(t.path) === normQ) || null;
        }
        if (!tk) tk = selectedTakeOf(sh) || takes.find((t) => t.kind === "video" || /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(String(t.path || ""))) || takes[0] || null;
        if (tk) return takeResult(found.chapter, sh, tk, rawPath || tk.path);
      }
    }

    // Priority 2: assetId
    if (q.assetId) {
      const ga = findAssetByIdOrAlias(globalAssets, q.assetId);
      if (ga) return assetResult("global", null, ga, rawPath);
      for (const ch of chapters) {
        const ca = findAssetByIdOrAlias(ch && Array.isArray(ch.assets) ? ch.assets : [], q.assetId);
        if (ca) return assetResult("chapter", ch, ca, rawPath);
      }
    }

    // Priority 3: videoPath match
    if (normQ) {
      // 3a) Shot takes (exact path, originalPath, or history outPath)
      for (const ch of chapters) {
        for (const sh of (ch && Array.isArray(ch.shots) ? ch.shots : [])) {
          if (!sh) continue;
          for (const tk of (Array.isArray(sh.takes) ? sh.takes : [])) {
            if (!tk) continue;
            if (normVidVerPath(tk.path) === normQ) return takeResult(ch, sh, tk, rawPath);
            const pp = tk.postProcess && typeof tk.postProcess === "object" ? tk.postProcess : null;
            if (pp) {
              if (normVidVerPath(pp.originalPath) === normQ) return takeResult(ch, sh, tk, rawPath);
              if (Array.isArray(pp.history) && pp.history.some((h) => h && (normVidVerPath(h.outPath) === normQ || normVidVerPath(h.toPath) === normQ))) {
                return takeResult(ch, sh, tk, rawPath);
              }
            }
          }
        }
      }

      // 3b) Global & chapter assets
      const matchAsset = (a) => {
        if (!a) return false;
        if (normVidVerPath(a.mediaPath) === normQ) return true;
        if (Array.isArray(a.refGallery) && a.refGallery.some((g) => g && normVidVerPath(g.path) === normQ)) return true;
        const pm = a.videoPostMeta && typeof a.videoPostMeta === "object" ? a.videoPostMeta : null;
        if (pm) {
          if (normVidVerPath(pm.originalPath) === normQ) return true;
          if (Array.isArray(pm.history) && pm.history.some((h) => h && (normVidVerPath(h.outPath) === normQ || normVidVerPath(h.toPath) === normQ))) return true;
        }
        return false;
      };
      for (const ga of globalAssets) {
        if (matchAsset(ga)) return assetResult("global", null, ga, rawPath);
      }
      for (const ch of chapters) {
        for (const ca of (ch && Array.isArray(ch.assets) ? ch.assets : [])) {
          if (matchAsset(ca)) return assetResult("chapter", ch, ca, rawPath);
        }
      }

      // 3c) Timeline clips
      for (const ch of chapters) {
        const clips = (ch && ch.timeline && Array.isArray(ch.timeline.clips)) ? ch.timeline.clips : [];
        for (const c of clips) {
          if (!c || c.kind !== "video") continue;
          const matchClip = normVidVerPath(c.path) === normQ
            || normVidVerPath(c.originalPath) === normQ
            || (Array.isArray(c.fixCandidates) && c.fixCandidates.some((fc) => fc && normVidVerPath(fc.path) === normQ));
          if (!matchClip) continue;
          if (c.fromShotId) {
            const f = findShot(w, c.fromShotId);
            if (f && f.shot) {
              const takes = Array.isArray(f.shot.takes) ? f.shot.takes.filter(Boolean) : [];
              const tk = takes.find((t) => normVidVerPath(t.path) === normQ) || selectedTakeOf(f.shot) || takes[0];
              if (tk) return takeResult(f.chapter, f.shot, tk, rawPath);
            }
          }
          return {
            kind: "clip",
            key: `clip:${ch.id}:${c.id}`,
            chapterId: ch.id,
            chapterIndex: Number(ch.index) || 1,
            clipId: c.id,
            chapter: ch,
            clip: c,
            videoPath: rawPath,
            label: c.label || "剪辑片段",
          };
        }
      }

      // 3d) Fallback path target
      const base = rawPath.split(/[\\/]/).pop() || rawPath;
      return {
        kind: "path",
        key: `path:${normQ}`,
        chapterId: String(q.chapterId || ""),
        videoPath: rawPath,
        label: base.replace(/\.[^.]+$/, "") || base,
      };
    }

    return null;
  }

  function compileVideoFixPrompt(fixCfg, sourceVideoPath, work, chapter) {
    const cfg = normalizeVideoFixConfig(fixCfg, work && work.look);
    const w = work && typeof work === "object" ? work : {};
    const ch = chapter && typeof chapter === "object" ? chapter : null;

    // Collect deduplicated assets (chapter effective first, then other chapters if referenced by id)
    const assetMap = new Map();
    const pushAsset = (a, src) => {
      if (!a || !a.id || assetMap.has(a.id)) return;
      assetMap.set(a.id, a._source ? a : Object.assign({}, a, { _source: src || "global" }));
    };
    if (ch) {
      getChapterEffectiveAssets(w, ch).forEach((a) => pushAsset(a, a && a._source));
    }
    ((w.global && Array.isArray(w.global.assets)) ? w.global.assets : []).forEach((a) => pushAsset(a, "global"));
    (Array.isArray(w.chapters) ? w.chapters : []).forEach((c) => {
      ((c && Array.isArray(c.assets)) ? c.assets : []).forEach((a) => pushAsset(a, "chapter"));
    });
    const assets = Array.from(assetMap.values());

    const isFirstLastMode = cfg.mediaMode === "first_last";
    const refImages = [];
    const refVideos = [];
    const refAudios = [];
    const refImageBindings = [];
    const refVideoBindings = [];
    const refAudioBindings = [];
    const seenImg = new Set();
    const seenVid = new Set();
    const seenAud = new Set();
    const assetTagMap = new Map();
    const variantTagMap = new Map();
    let firstFrame = "";
    let lastFrame = "";

    const normFp = (fp) => String(fp || "").replace(/\\/g, "/").toLowerCase().trim();
    const addImg = (fp, meta) => {
      const s = String(fp || "").trim();
      const k = normFp(s);
      if (!s) return null;
      if (seenImg.has(k)) return refImageBindings.find((b) => normFp(b.path) === k) || null;
      seenImg.add(k);
      const index = refImages.length + 1;
      const tag = `@图${index}`;
      refImages.push(s);
      const b = Object.assign({ index, tag, kind: "image", path: s, role: "ref_image" }, meta || {});
      refImageBindings.push(b);
      return b;
    };
    const addVid = (fp, meta) => {
      const s = String(fp || "").trim();
      const k = normFp(s);
      if (!s) return null;
      if (seenVid.has(k)) return refVideoBindings.find((b) => normFp(b.path) === k) || null;
      seenVid.add(k);
      const index = refVideos.length + 1;
      const tag = `@视频${index}`;
      refVideos.push(s);
      const b = Object.assign({ index, tag, kind: "video", path: s, role: "ref_video" }, meta || {});
      refVideoBindings.push(b);
      return b;
    };
    const addAud = (fp, meta) => {
      const s = String(fp || "").trim();
      const k = normFp(s);
      if (!s) return null;
      if (seenAud.has(k)) return refAudioBindings.find((b) => normFp(b.path) === k) || null;
      seenAud.add(k);
      const index = refAudios.length + 1;
      const tag = `@音频${index}`;
      refAudios.push(s);
      const b = Object.assign({ index, tag, kind: "audio", path: s, role: "ref_audio" }, meta || {});
      refAudioBindings.push(b);
      return b;
    };
    const registerKeys = (asset, picked, b) => {
      if (!b || !asset || !asset.id) return;
      if (!assetTagMap.has(asset.id)) assetTagMap.set(asset.id, b);
      if (picked) {
        if (picked.id) variantTagMap.set(`${asset.id}::id:${picked.id}`, b);
        if (picked.path) variantTagMap.set(`${asset.id}::p:${normFp(picked.path)}`, b);
        if (picked.subKey) variantTagMap.set(`${asset.id}::k:${String(picked.subKey).trim().toLowerCase()}`, b);
        if (picked.label) variantTagMap.set(`${asset.id}::l:${String(picked.label).trim().toLowerCase()}`, b);
        if (picked.item && picked.item.handle) variantTagMap.set(`${asset.id}::h:${String(picked.item.handle).trim().toLowerCase()}`, b);
      }
    };

    // Pin source video as @视频1 ALWAYS
    if (sourceVideoPath && String(sourceVideoPath).trim()) {
      addVid(sourceVideoPath, { name: "源视频", handle: "源视频", role: "source_video", isSource: true });
    }

    // Collect ordered refs from cfg.refs + inline @handle tokens in prompt
    const orderedRefs = [];
    const seenRefKey = new Set();
    const pushRefObj = (r) => {
      if (!r || !r.assetId) return;
      const ast = assetMap.get(r.assetId);
      if (!ast) return;
      const k = shotRefMatchKey(r, ast);
      if (seenRefKey.has(k)) return;
      seenRefKey.add(k);
      orderedRefs.push({
        asset: ast,
        refId: r.refId || "",
        variant: r.variant || "",
        role: r.role || defaultRefRoleForAsset(ast),
      });
    };
    (cfg.refs || []).forEach((r) => {
      let assetId = r.assetId;
      if (!assetId && (r.handle || r.name)) {
        const hit = findAssetRefByToken(r.handle || r.name, assets, null);
        if (hit && hit.asset) assetId = hit.asset.id;
      }
      if (assetId) pushRefObj(Object.assign({}, r, { assetId }));
    });

    const rawPrompt = String(cfg.prompt || "");
    const namedSpans = findNamedAssetRefSpans(rawPrompt, assets);
    for (const sp of namedSpans) {
      if (!sp.asset || !sp.asset.id) continue;
      if (!sp.isSubRef && orderedRefs.some((it) => it.asset.id === sp.asset.id)) continue;
      pushRefObj({ assetId: sp.asset.id, refId: sp.refId || "", variant: sp.variant || "", role: defaultRefRoleForAsset(sp.asset) });
    }
    const hRe = new RegExp(ASSET_REF_RE.source, "g");
    let hm;
    while ((hm = hRe.exec(rawPrompt))) {
      if (/^(?:图|图片|image|img|参考图|视频|video|音频|audio)\s*\d+$/i.test(hm[1])) continue;
      if (namedSpans.some((sp) => hm.index >= sp.start && hm.index < sp.end)) continue;
      const rh = findAssetRefByToken(hm[1], assets, null);
      if (!rh || !rh.asset || !rh.asset.id) continue;
      if (!rh.isSubRef && orderedRefs.some((it) => it.asset.id === rh.asset.id)) continue;
      pushRefObj({ assetId: rh.asset.id, refId: rh.refId || "", variant: rh.variant || "", role: defaultRefRoleForAsset(rh.asset) });
    }

    // Bind assets into media arrays
    for (const item of orderedRefs) {
      const { asset, refId, variant, role } = item;
      const picked = resolveAssetRefItem(asset, refId || variant);
      const isVidAsset = role === "ref_video" || asset.kind === "video" || (asset.mediaPath && /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(asset.mediaPath));
      const isAudAsset = role === "ref_audio" || asset.kind === "audio" || (asset.mediaPath && /\.(mp3|wav|m4a|ogg|flac|aac)$/i.test(asset.mediaPath));

      if (role === "first_frame" && picked.path) {
        firstFrame = picked.path;
        if (!isFirstLastMode) {
          const b = addImg(picked.path, { assetId: asset.id, refId: picked.id || refId, handle: asset.handle || asset.name, name: asset.name, role: "first_frame" });
          registerKeys(asset, picked, b);
        }
      } else if (role === "last_frame" && picked.path) {
        lastFrame = picked.path;
      } else if (isVidAsset && (picked.path || asset.mediaPath)) {
        const b = addVid(picked.path || asset.mediaPath, { assetId: asset.id, handle: asset.handle || asset.name, name: asset.name, role: "ref_video" });
        registerKeys(asset, picked, b);
      } else if (isAudAsset && (picked.path || asset.mediaPath || (asset.voiceBinding && asset.voiceBinding.refAudio))) {
        const ap = picked.path || asset.mediaPath || (asset.voiceBinding && asset.voiceBinding.refAudio);
        const b = addAud(ap, { assetId: asset.id, handle: asset.handle || asset.name, name: asset.name, role: "ref_audio" });
        registerKeys(asset, picked, b);
      } else if (picked.path && /\.(png|jpe?g|webp|bmp|gif|avif)$/i.test(picked.path)) {
        if (!isFirstLastMode) {
          const b = addImg(picked.path, { assetId: asset.id, refId: picked.id || refId, handle: asset.handle || asset.name, name: asset.name, variant: picked.label || variant, role: "ref_image" });
          registerKeys(asset, picked, b);
        }
      }
    }

    // Append extra raw media paths
    (cfg.extraRefImages || []).forEach((fp) => { if (!isFirstLastMode) addImg(fp, { role: "ref_image" }); });
    (cfg.extraRefVideos || []).forEach((fp) => addVid(fp, { role: "ref_video" }));
    (cfg.extraRefAudios || []).forEach((fp) => addAud(fp, { role: "ref_audio" }));

    // Rewrite @tokens in prompt
    const lookupTag = (r) => {
      const a = r.asset;
      if (!a || !a.id) return null;
      if (r.refId) {
        const byId = variantTagMap.get(`${a.id}::id:${r.refId}`);
        if (byId) return byId;
      }
      if (r.refItem && r.refItem.path) {
        const byP = variantTagMap.get(`${a.id}::p:${normFp(r.refItem.path)}`);
        if (byP) return byP;
      }
      if (r.variant) {
        const vl = String(r.variant).trim().toLowerCase();
        return variantTagMap.get(`${a.id}::k:${vl}`) || variantTagMap.get(`${a.id}::l:${vl}`) || variantTagMap.get(`${a.id}::h:${vl}`) || assetTagMap.get(a.id) || null;
      }
      return assetTagMap.get(a.id) || null;
    };

    const reps = [];
    for (const sp of namedSpans) {
      reps.push({ start: sp.start, end: sp.end, text: sp.text, cap: sp.cap, asset: sp.asset, refItem: sp.refItem || null, refId: sp.refId || "", variant: sp.variant || "" });
    }
    const reIn = new RegExp(ASSET_REF_RE.source, "g");
    let m;
    while ((m = reIn.exec(rawPrompt))) {
      if (!m[0]) break;
      const idxM = /^(?:图|图片|image|img|参考图)\s*(\d+)$/i.exec(m[1]);
      if (idxM) { reps.push({ start: m.index, end: m.index + m[0].length, text: m[0], normalizedTag: `@图${idxM[1]}` }); continue; }
      const vidM = /^(?:视频|video)\s*(\d+)$/i.exec(m[1]);
      if (vidM) { reps.push({ start: m.index, end: m.index + m[0].length, text: m[0], normalizedTag: `@视频${vidM[1]}` }); continue; }
      const audM = /^(?:音频|audio)\s*(\d+)$/i.exec(m[1]);
      if (audM) { reps.push({ start: m.index, end: m.index + m[0].length, text: m[0], normalizedTag: `@音频${audM[1]}` }); continue; }
      const rh = findAssetRefByToken(m[1], assets, null);
      reps.push({ start: m.index, end: m.index + m[0].length, text: m[0], cap: m[1], asset: rh ? rh.asset : null, refItem: rh ? rh.refItem : null, refId: rh ? rh.refId : "", variant: rh ? rh.variant : "" });
    }
    reps.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
    let compiledPrompt = "";
    let cur = 0;
    for (const r of reps) {
      if (r.start < cur) continue;
      if (r.start > cur) compiledPrompt += rawPrompt.slice(cur, r.start);
      if (r.normalizedTag) compiledPrompt += r.normalizedTag;
      else if (r.asset && r.asset.id) {
        const b = lookupTag(r);
        compiledPrompt += (b && b.tag) ? b.tag : (r.asset.name || r.asset.handle || r.cap);
      } else compiledPrompt += r.text;
      cur = r.end;
    }
    if (cur < rawPrompt.length) compiledPrompt += rawPrompt.slice(cur);

    return {
      prompt: compiledPrompt.trim(),
      negative: String(cfg.negativePrompt || "").trim(),
      refImages,
      refVideos,
      refAudios,
      firstFrame,
      lastFrame,
      refImageBindings,
      refVideoBindings,
      refAudioBindings,
    };
  }

  function createDefaultVideoNode(over, look) {
    const lk = look || {};
    const o = over && typeof over === "object" ? over : {};
    const merged = Object.assign(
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
        useAlignedAudioRef: false,
        alignedAudioTrackIds: [],
      },
      o,
    );
    merged.extraParams = formatExtraParamsJson(merged.extraParams);
    return merged;
  }

  const BATCH_VIDEO_CONFIG_FIELDS = [
    "engineType",
    "providerId",
    "model",
    "mediaMode",
    "resolution",
    "ratio",
    "duration",
    "useAlignedAudioRef",
    "h3Mode",
    "steps",
    "fps",
    "seed",
    "taskType",
    "shotType",
    "outputFormat",
    "returnLastFrame",
    "watermark",
    "enhancePrompt",
    "negativePrompt",
  ];

  function computeBatchVideoConfigConsensus(shots, look) {
    const list = Array.isArray(shots) ? shots.filter(Boolean) : [];
    const fields = {};
    if (!list.length) {
      for (const k of BATCH_VIDEO_CONFIG_FIELDS) {
        fields[k] = { uniform: false, value: null, selectValue: "" };
      }
      return { count: 0, hasMixed: false, fields };
    }
    const normNodes = list.map((s) => {
      const rawVn = s.videoNode && typeof s.videoNode === "object" ? s.videoNode : {};
      const vn = createDefaultVideoNode(rawVn, look);
      const rawDur = rawVn.duration;
      vn.duration = Number.isFinite(Number(rawDur)) && Number(rawDur) !== 0
        ? Math.round(Number(rawDur))
        : (Number.isFinite(Number(s.durationSec)) && Number(s.durationSec) > 0 ? Math.round(Number(s.durationSec)) : 5);
      vn.negativePrompt = String(rawVn.negativePrompt ?? s.negativePrompt ?? "").trim();
      return vn;
    });
    let hasMixed = false;
    for (const k of BATCH_VIDEO_CONFIG_FIELDS) {
      const firstRaw = normNodes[0][k];
      const normVal = (v) => {
        if (typeof firstRaw === "boolean") return !!v;
        if (typeof firstRaw === "number") return Number.isFinite(Number(v)) ? Number(v) : 0;
        return String(v ?? "");
      };
      const base = normVal(firstRaw);
      let same = true;
      for (let i = 1; i < normNodes.length; i++) {
        if (normVal(normNodes[i][k]) !== base) {
          same = false;
          break;
        }
      }
      if (same) {
        fields[k] = {
          uniform: true,
          value: base,
          selectValue: typeof base === "boolean" ? (base ? "true" : "false") : String(base),
        };
      } else {
        hasMixed = true;
        fields[k] = { uniform: false, value: null, selectValue: "" };
      }
    }
    return { count: list.length, hasMixed, fields };
  }

  const PREVIZ_3D_SHADE_MODES = ["shaded", "clay", "wire", "depth"];

  function normalizePrevizTracksState(raw) {
    const o = raw && typeof raw === "object" ? raw : {};
    const show3d = o.show3d !== false;
    const showSketch = o.showSketch !== false;
    let activeMode = (o.activeMode === "3d" || o.activeMode === "sketch") ? o.activeMode : "none";
    if (activeMode === "3d" && !show3d) activeMode = "none";
    if (activeMode === "sketch" && !showSketch) activeMode = "none";
    const shadeMode3d = PREVIZ_3D_SHADE_MODES.includes(o.shadeMode3d) ? o.shadeMode3d : "shaded";
    return { activeMode, show3d, showSketch, shadeMode3d };
  }

  function createDefaultTimeline(look) {
    const lk = look || {};
    return {
      fps: Number(lk.fps) || 24,
      aspectRatio: lk.aspectRatio || "16:9",
      tracks: [
        { id: "t1", kind: "text", name: "注释轨", slim: true, muted: false, locked: false, visible: true, volume: 1.0 },
        { id: "v1", kind: "video", name: "V1 视频", muted: false, locked: false, visible: true, volume: 1.0 },
        { id: "a1", kind: "audio", name: "A1 音频", muted: false, locked: false, visible: true, volume: 1.0 },
      ],
      clips: [],
      previzTracks: normalizePrevizTracksState({}),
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

  const SHOT_REVIEW_LEVELS = [
    { level: 0, label: "通过", short: "0·通过", tone: "ok", autoCheck: false },
    { level: 1, label: "微瑕可用", short: "1·微瑕", tone: "mu", autoCheck: false },
    { level: 2, label: "可选重做", short: "2·可选", tone: "wa", autoCheck: false },
    { level: 3, label: "建议重做", short: "3·建议", tone: "wa", autoCheck: true },
    { level: 4, label: "高度建议", short: "4·高度", tone: "er", autoCheck: true },
    { level: 5, label: "强烈建议", short: "5·强烈", tone: "er", autoCheck: true },
  ];

  function normalizeShotReview(raw) {
    if (!raw || typeof raw !== "object") return null;
    let lv;
    if (raw.redoLevel !== undefined && raw.redoLevel !== null && raw.redoLevel !== "") {
      const n = Math.round(Number(raw.redoLevel));
      lv = Number.isFinite(n) ? Math.max(0, Math.min(5, n)) : 0;
    } else if (raw.shouldRedo === true) {
      lv = 3;
    } else {
      lv = 0;
    }
    return {
      redoLevel: lv,
      shouldRedo: lv > 0,
      comment: String(raw.comment || "").trim(),
      reason: String(raw.reason || "").trim(),
      source: String(raw.source || "agent").trim() || "agent",
      promptChanged: !!raw.promptChanged,
      takeId: String(raw.takeId || "").trim(),
      updatedAt: String(raw.updatedAt || nowIso()),
    };
  }

  function shotReviewMetaOf(shot) {
    const rev = shot && shot.review && typeof shot.review === "object"
      ? normalizeShotReview(shot.review)
      : null;
    if (!rev) {
      return {
        reviewed: false,
        redoLevel: -1,
        shouldRedo: false,
        autoSelectForBatch: false,
        levelMeta: null,
        comment: "",
        reason: "",
        source: "",
        promptChanged: false,
        takeId: "",
        updatedAt: "",
      };
    }
    const levelMeta = SHOT_REVIEW_LEVELS[rev.redoLevel] || SHOT_REVIEW_LEVELS[0];
    return {
      reviewed: true,
      redoLevel: rev.redoLevel,
      shouldRedo: rev.shouldRedo,
      autoSelectForBatch: rev.redoLevel >= 3,
      levelMeta,
      comment: rev.comment,
      reason: rev.reason,
      source: rev.source,
      promptChanged: rev.promptChanged,
      takeId: rev.takeId,
      updatedAt: rev.updatedAt,
    };
  }

  function applyShotReview(shot, input) {
    if (!shot || typeof shot !== "object") return null;
    const inp = input && typeof input === "object" ? input : {};
    if (!Array.isArray(shot.reviewHistory)) shot.reviewHistory = [];
    if (inp.clear) {
      if (shot.review && typeof shot.review === "object") {
        shot.reviewHistory.push(clone(shot.review));
        if (shot.reviewHistory.length > 20) shot.reviewHistory = shot.reviewHistory.slice(-20);
      }
      shot.review = null;
      return null;
    }
    const prev = shot.review && typeof shot.review === "object" ? normalizeShotReview(shot.review) : null;
    const next = normalizeShotReview({
      redoLevel: inp.redoLevel !== undefined ? inp.redoLevel : (inp.shouldRedo === true ? 3 : (inp.shouldRedo === false ? 0 : (prev ? prev.redoLevel : 0))),
      shouldRedo: inp.shouldRedo,
      comment: inp.comment !== undefined ? inp.comment : (prev ? prev.comment : ""),
      reason: inp.reason !== undefined ? inp.reason : (prev ? prev.reason : ""),
      source: inp.source || "agent",
      promptChanged: inp.promptChanged !== undefined ? !!inp.promptChanged : !!(prev && prev.promptChanged),
      takeId: inp.takeId !== undefined ? inp.takeId : (shot.selectedTakeId || (prev ? prev.takeId : "")),
      updatedAt: inp.updatedAt || nowIso(),
    });
    shot.reviewHistory.push(clone(next));
    if (shot.reviewHistory.length > 20) shot.reviewHistory = shot.reviewHistory.slice(-20);
    shot.review = next;
    if (next.redoLevel === 0) {
      shot.status = "approved";
    } else if (next.redoLevel >= 3 && shot.status === "approved") {
      shot.status = "review";
    }
    return next;
  }

  function markShotPromptModifiedForRedo(shot, opts) {
    if (!shot || typeof shot !== "object") return { changed: false, review: null };
    const o = opts && typeof opts === "object" ? opts : {};
    const hasVideoTake = Array.isArray(shot.takes) && shot.takes.some((t) => t && t.kind === "video" && t.path);
    if (!o.force && !hasVideoTake) {
      return { changed: false, review: shot.review || null };
    }
    const prevRev = shot.review && typeof shot.review === "object" ? normalizeShotReview(shot.review) : null;
    const prevLevel = prevRev ? Number(prevRev.redoLevel) || 0 : 0;
    const nextLevel = Math.max(3, prevLevel);
    const prevComment = prevRev ? String(prevRev.comment || "").trim() : "";
    let comment = prevComment;
    if (!comment) {
      comment = "提示词已修改，建议重新生成视频";
    } else if (!comment.includes("提示词已修改")) {
      comment = `${comment}（提示词已修改，建议重新生成）`;
    }
    const next = applyShotReview(shot, {
      redoLevel: nextLevel,
      shouldRedo: true,
      comment,
      reason: "prompt_changed",
      source: o.source || "prompt_changed",
      promptChanged: true,
      takeId: shot.selectedTakeId || "",
    });
    return { changed: true, review: next };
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
    const storyDescVal = o.storyDesc !== undefined
      ? o.storyDesc
      : (o.generalPlot !== undefined ? o.generalPlot : (o.plot !== undefined ? o.plot : ""));
    const lookDefaultBrand = look && look.defaultVideoBrand ? canonicalBrandId(look.defaultVideoBrand, "video") : "";
    let promptTargets = normalizePromptTargets(o.promptTargets);
    let activePromptTargetId = String(o.activePromptTargetId || "");
    if (o.promptTargets === undefined && lookDefaultBrand) {
      const bm = brandMetaOf(lookDefaultBrand, "video");
      promptTargets = [{
        id: "pt_" + bm.id + "_" + uid("p").slice(-4),
        targetId: bm.id,
        label: bm.label,
        category: "video",
        prompt: visual,
        negativePrompt: String(o.negativePrompt || ""),
        params: "",
        source: "manual",
        updatedAt: nowIso(),
      }];
      if (!activePromptTargetId) activePromptTargetId = bm.id;
    } else if (!activePromptTargetId && promptTargets.length) {
      const preferred = lookDefaultBrand
        ? promptTargets.find((t) => canonicalBrandId(t.targetId, t.category) === lookDefaultBrand)
        : null;
      activePromptTargetId = (preferred && preferred.targetId) || promptTargets[0].targetId || "";
    }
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
      storyDesc: String(storyDescVal == null ? "" : storyDescVal),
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
                description: String(storyDescVal == null ? "" : storyDescVal),
                dialogue: o.dialogue && o.dialogue.text ? String(o.dialogue.text) : "",
              },
              0,
            ),
          ],
      spec: createDefaultSpecForShot(o, Array.isArray(o.spec) ? o.spec : null),
      promptTargets,
      activePromptTargetId,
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
      review: o.review && typeof o.review === "object" ? normalizeShotReview(o.review) : null,
      reviewHistory: Array.isArray(o.reviewHistory) ? clone(o.reviewHistory).slice(-20) : [],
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
    const rawDefaultBrand = String(o.defaultVideoBrand || o.targetVideoBrand || "").trim();
    const look = {
      aspectRatio: ratio,
      resolution,
      fps,
      stylePrompt: String(o.stylePrompt || "电影级质感，自然光影，画面干净无文字水印"),
      negativePrompt: String(o.negativePrompt || "低清晰度，模糊，水印，文字乱码，肢体畸形，多余手指"),
      defaultVideoBrand: rawDefaultBrand ? canonicalBrandId(rawDefaultBrand, "video") : "",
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

    const defaultChTitle = tpl.id === "tvc_ad"
      ? "正片"
      : tpl.id === "mv"
        ? "完整 MV"
        : "第 1 集";
    const ch1 = createDefaultChapter(1, defaultChTitle, {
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
        defaultVideoBrand: "",
        defaultVideoEngineType: "cloud",
        defaultVideoProviderId: "",
        defaultVideoModel: "",
        defaultImageEngineId: "",
      },
      raw.look || {},
    );
    look.defaultVideoBrand = look.defaultVideoBrand ? canonicalBrandId(look.defaultVideoBrand, "video") : "";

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
      const rawFix = raw.videoFixConfigs && typeof raw.videoFixConfigs === "object" ? raw.videoFixConfigs : {};
      w.videoFixConfigs = {};
      for (const fk of Object.keys(rawFix)) {
        if (rawFix[fk] && typeof rawFix[fk] === "object") {
          w.videoFixConfigs[fk] = normalizeVideoFixConfig(rawFix[fk], look);
        }
      }
      return ensureDashboardGridLayout(migrateLegacyAssetRefs(w));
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
    return ensureDashboardGridLayout(migrateLegacyAssetRefs(migrated));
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

  function shotIsRefActive(shot, assetId, variantOrRefId, assetObj) {
    if (!shot || !assetId) return false;
    const refs = Array.isArray(shot.refs) ? shot.refs : [];
    const refMatchesAsset = (r) => {
      if (!r || !r.assetId) return false;
      if (r.assetId === assetId) return true;
      return !!(assetObj && assetMatchesAlias(assetObj, r.assetId));
    };
    if (variantOrRefId === undefined) {
      return refs.some((r) => refMatchesAsset(r));
    }
    const wantRaw = String(variantOrRefId || "").trim();
    if (assetObj && Array.isArray(assetObj.refGallery) && assetObj.refGallery.length) {
      const wantResolved = resolveAssetRefItem(assetObj, wantRaw);
      return refs.some((r) => {
        if (!refMatchesAsset(r)) return false;
        const rResolved = resolveAssetRefItem(assetObj, r.refId || r.variant || "");
        if (wantResolved.id && rResolved.id) return wantResolved.id === rResolved.id;
        if (wantResolved.path && rResolved.path) {
          return wantResolved.path.replace(/\\/g, "/").toLowerCase() === rResolved.path.replace(/\\/g, "/").toLowerCase();
        }
        return String(r.variant || "").trim().toLowerCase() === wantRaw.toLowerCase();
      });
    }
    const wantLow = wantRaw.toLowerCase();
    return refs.some((r) => {
      if (!refMatchesAsset(r)) return false;
      if (!wantLow) return !r.refId && !String(r.variant || "").trim();
      return String(r.refId || "").trim().toLowerCase() === wantLow || String(r.variant || "").trim().toLowerCase() === wantLow;
    });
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
    const refAssets = effAssets.filter((a) => shotIsRefActive(s, a.id, undefined, a));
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
  const SECTION_TAG_RE = /(<\/?[A-Za-z0-9_\u4e00-\u9fa5·\s-]{1,20}>|【[^】\n]{1,36}】|(?<=^|\n)[ \t]*\[[^\]\n]{2,40}\](?=[ \t]*(?:\n|$)))/g;
  const TIME_SEG_RE =
    /(?:(?:镜头|Shot)\s*\d+\s*[·•:\-：|]\s*\d+(?:\.\d+)?\s*(?:s|sec|秒)(?:\s*[（(]\s*\d+\s*(?:f|帧)\s*[）)])?|\[\s*\d{1,2}:\d{2}(?:\.\d+)?\s*[-–~至到]\s*\d{1,2}:\d{2}(?:\.\d+)?\s*\]|\[\s*\d+(?:\.\d+)?\s*(?:s|sec|秒)?\s*[-–~至到]\s*\d+(?:\.\d+)?\s*(?:s|sec|秒)\s*\]|\[\s*\d+\s*(?:f|帧)?\s*[-–~至到]\s*\d+\s*(?:f|帧)\s*\])/gi;
  const ASSET_REF_RE = /@([^\s@，。！？；：、“”‘’（）()\[\],.;:!?"'<>【】|]{1,64})/g;

  function resolveShotMediaSlotBindings(shot, assets, chapter, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const list = Array.isArray(assets) ? assets : [];
    const imageSlots = [];
    const videoSlots = [];
    const audioSlots = [];
    const byTag = {};
    const isFirstLastMode = !!(shot && shot.videoNode && shot.videoNode.mediaMode === "first_last");
    const prevDep = detectShotPrevTailDependency(shot, chapter);
    const explicitFirstFrame = String(
      (o.overrideFirstFrame !== undefined ? o.overrideFirstFrame : "") ||
      (shot && shot.continuity && shot.continuity.startFramePath) ||
      "",
    ).trim();
    const effectiveFirstFramePath = explicitFirstFrame || (prevDep.enabled ? prevDep.existingLastFramePath : "");
    const hasFirstFrameSlot = !isFirstLastMode && (!!effectiveFirstFramePath || !!prevDep.enabled);

    const seenImgPaths = new Set();
    const seenImgEmptyAssets = new Set();
    const seenVidKeys = new Set();
    const seenAudKeys = new Set();
    const normPath = (fp) => String(fp || "").trim().replace(/\\/g, "/").toLowerCase();

    if (hasFirstFrameSlot) {
      const slot = {
        index: 1,
        tag: "@图1",
        kind: "image",
        role: "first_frame",
        isFirstFrame: true,
        isPrevTail: !!prevDep.enabled,
        path: effectiveFirstFramePath,
        sourceShotCode: prevDep.sourceShotCode || "",
        sourceShotId: prevDep.sourceShotId || "",
        ready: !!effectiveFirstFramePath,
        hasSourceVideo: !!prevDep.sourceVideoPath,
        needsSourceVideo: !effectiveFirstFramePath && !!prevDep.needsSourceVideo,
        handle: prevDep.enabled ? (prevDep.sourceShotCode ? `${prevDep.sourceShotCode}_尾帧` : "上一镜尾帧") : "首帧",
        name: prevDep.enabled ? (prevDep.sourceShotCode ? `← ${prevDep.sourceShotCode} 尾帧` : "上一片段尾帧") : "首帧参考",
        asset: null,
        assetId: "",
        refId: "",
        variant: "",
      };
      imageSlots.push(slot);
      byTag[slot.tag] = slot;
      if (effectiveFirstFramePath) seenImgPaths.add(normPath(effectiveFirstFramePath));
    }

    if (shot && shot.videoNode && shot.videoNode.useAlignedAudioRef && chapter && typeof resolveShotAlignedAudio === "function") {
      const al = resolveShotAlignedAudio(chapter, shot, {
        trackIds: Array.isArray(shot.videoNode.alignedAudioTrackIds) ? shot.videoNode.alignedAudioTrackIds : [],
      });
      if (al && Array.isArray(al.items) && al.items.length) {
        const slot = {
          index: 1,
          tag: "@音频1",
          kind: "audio",
          role: "aligned_audio",
          isAlignedAudio: true,
          path: `aligned://${(shot && shot.id) || "shot"}`,
          handle: "对轨音频",
          name: `剪辑台对轨音频（${al.shotStartSec.toFixed(1)}–${al.shotEndSec.toFixed(1)}s）`,
          asset: null,
          assetId: "",
          refId: "",
          variant: "",
        };
        audioSlots.push(slot);
        byTag[slot.tag] = slot;
        seenAudKeys.add(slot.path.toLowerCase());
      }
    }

    const shotRefs = shot
      ? (Array.isArray(shot.refs) ? shot.refs : Array.isArray(shot.assetRefs) ? shot.assetRefs : [])
      : [];
    for (const ref of shotRefs) {
      if (!ref || !ref.assetId) continue;
      const a = findAssetByIdOrAlias(list, ref.assetId);
      if (!a) continue;
      const role = ref.role || defaultRefRoleForAsset(a);
      if (role === "doc" || role === "last_frame") continue;
      const picked = resolveAssetRefItem(a, ref.refId || ref.variant || "");
      const isVidAsset = role === "ref_video" || a.kind === "video" || (a.mediaPath && /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(a.mediaPath));
      const isAudAsset = role === "ref_audio" || a.kind === "audio" || (a.mediaPath && /\.(mp3|wav|m4a|ogg|flac|aac)$/i.test(a.mediaPath));
      if (isVidAsset) {
        const vp = String(a.mediaPath || picked.path || "").trim();
        const vk = vp ? `p:${normPath(vp)}` : `a:${a.id}`;
        if (seenVidKeys.has(vk)) continue;
        seenVidKeys.add(vk);
        const index = videoSlots.length + 1;
        const slot = {
          index,
          tag: `@视频${index}`,
          kind: "video",
          role: "ref_video",
          asset: a,
          assetId: a.id,
          ref,
          refId: picked.id || ref.refId || "",
          variant: picked.label || ref.variant || "",
          subKey: picked.subKey || "",
          refToken: picked.refToken || formatAssetRefToken(a, picked.item),
          path: vp,
          name: a.name || "",
          handle: a.handle || a.name || "",
        };
        videoSlots.push(slot);
        byTag[slot.tag] = slot;
      } else if (isAudAsset) {
        const ap = String(a.mediaPath || (a.voiceBinding && a.voiceBinding.refAudio) || "").trim();
        const ak = ap ? `p:${normPath(ap)}` : `a:${a.id}`;
        if (seenAudKeys.has(ak)) continue;
        seenAudKeys.add(ak);
        const index = audioSlots.length + 1;
        const slot = {
          index,
          tag: `@音频${index}`,
          kind: "audio",
          role: "ref_audio",
          asset: a,
          assetId: a.id,
          ref,
          refId: picked.id || ref.refId || "",
          variant: picked.label || ref.variant || "",
          subKey: picked.subKey || "",
          refToken: picked.refToken || formatAssetRefToken(a, picked.item),
          path: ap,
          name: a.name || "",
          handle: a.handle || a.name || "",
        };
        audioSlots.push(slot);
        byTag[slot.tag] = slot;
      } else if (!isFirstLastMode && (!picked.path || /\.(png|jpe?g|webp|bmp|gif|avif)$/i.test(picked.path))) {
        if (picked.path) {
          const np = normPath(picked.path);
          if (seenImgPaths.has(np)) continue;
          seenImgPaths.add(np);
        } else {
          const ek = `${a.id}::${ref.refId || ref.variant || ""}`;
          if (seenImgEmptyAssets.has(ek)) continue;
          seenImgEmptyAssets.add(ek);
        }
        const index = imageSlots.length + 1;
        const slot = {
          index,
          tag: `@图${index}`,
          kind: "image",
          role,
          asset: a,
          assetId: a.id,
          ref,
          refId: picked.id || ref.refId || "",
          variant: picked.label || ref.variant || "",
          subKey: picked.subKey || "",
          refToken: picked.refToken || formatAssetRefToken(a, picked.item),
          path: picked.path || "",
          name: a.name || "",
          handle: a.handle || a.name || "",
        };
        imageSlots.push(slot);
        byTag[slot.tag] = slot;
      }
    }

    return {
      isFirstLastMode,
      prevTailDependency: prevDep,
      hasFirstFrameSlot,
      effectiveFirstFramePath,
      imageSlots,
      videoSlots,
      audioSlots,
      byTag,
    };
  }

  function findAssetByHandle(raw, assets, shot, chapter) {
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
    // 1b. 旧记录 / 别名精确匹配（仅在无当前 id/handle/name 命中时启用；多义则不猜）
    const aliasHits = list.filter((a) => a && assetMatchesAlias(a, q));
    if (aliasHits.length === 1) return aliasHits[0];
    if (aliasHits.length > 1) {
      const activeAliasHits = aliasHits.filter((a) => activeIds.has(a.id));
      if (activeAliasHits.length === 1) return activeAliasHits[0];
      return null;
    }
    // 2. 序号别名（图1 / 图片1 / Image1 / 参考1 / 视频1 / 音频1），与编译槽位严格对齐（含前置首帧/对轨音频）
    const imgIdxM = /^(?:图|图片|image|img|参考|参考图)\s*(\d+)$/i.exec(q);
    const vidIdxM = /^(?:视频|video)\s*(\d+)$/i.exec(q);
    const audIdxM = /^(?:音频|audio)\s*(\d+)$/i.exec(q);
    if (imgIdxM || vidIdxM || audIdxM) {
      const idx = Number((imgIdxM || vidIdxM || audIdxM)[1]) - 1;
      if (idx >= 0) {
        if (shot) {
          const slotsInfo = resolveShotMediaSlotBindings(shot, list, chapter);
          const slots = imgIdxM ? slotsInfo.imageSlots : vidIdxM ? slotsInfo.videoSlots : slotsInfo.audioSlots;
          if (slots[idx]) return slots[idx].asset || null;
          if (slots.length > 0) return null;
        }
        if (imgIdxM && list[idx]) return list[idx];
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

  /* ── 多参考图唯一子引用体系（@角色Handle/<subKey>）─────────────────────── */
  function computeRefGallerySubKeys(asset) {
    const map = new Map();
    const gallery = (asset && Array.isArray(asset.refGallery)) ? asset.refGallery : [];
    const used = new Map();
    gallery.forEach((g, idx) => {
      if (!g) return;
      const baseFromPath = g.path ? String(g.path).split(/[\\/]/).pop().replace(/\.[^.]+$/, "") : "";
      let raw = String(g.handle || "").trim().replace(/^@+/, "");
      if (!raw) raw = String(g.label || "").trim();
      if (!raw) raw = baseFromPath || `ref_${idx + 1}`;
      const low = raw.toLowerCase();
      const cnt = used.get(low) || 0;
      let key = raw;
      if (cnt > 0) {
        let n = cnt + 1;
        while (used.has(`${low}#${n}`)) n++;
        key = `${raw}#${n}`;
        used.set(`${low}#${n}`, 1);
      }
      used.set(low, cnt + 1);
      const idKey = String(g.id || `__idx_${idx}`);
      map.set(idKey, key);
    });
    return map;
  }

  function refGalleryItemSubKey(asset, item) {
    if (!item || typeof item !== "object") return "";
    const map = computeRefGallerySubKeys(asset);
    const gallery = (asset && Array.isArray(asset.refGallery)) ? asset.refGallery : [];
    if (item.id && map.has(String(item.id))) return map.get(String(item.id));
    const idx = gallery.indexOf(item);
    if (idx >= 0 && map.has(`__idx_${idx}`)) return map.get(`__idx_${idx}`);
    const baseFromPath = item.path ? String(item.path).split(/[\\/]/).pop().replace(/\.[^.]+$/, "") : "";
    return String(item.handle || item.label || baseFromPath || "ref").trim().replace(/^@+/, "");
  }

  function formatAssetRefToken(asset, refItemOrVariant, opts) {
    if (!asset || typeof asset !== "object") return "";
    const o = opts && typeof opts === "object" ? opts : {};
    const base = String(asset.handle || asset.name || "").trim().replace(/^@+/, "");
    if (!base) return "";
    const gallery = Array.isArray(asset.refGallery) ? asset.refGallery : [];
    let item = null;
    if (refItemOrVariant && typeof refItemOrVariant === "object") {
      item = refItemOrVariant;
    } else if (refItemOrVariant !== undefined && refItemOrVariant !== null && String(refItemOrVariant).trim()) {
      const r = resolveAssetRefItem(asset, String(refItemOrVariant));
      if (r && r.item && r.matchedVariant) item = r.item;
    }
    if (!item) return `@${base}`;
    const isPrim = !!item.isPrimary || (!gallery.some((g) => g && g.isPrimary) && gallery[0] === item);
    if (isPrim && !o.forceSubRef) return `@${base}`;
    const subKey = refGalleryItemSubKey(asset, item);
    return subKey ? `@${base}/${subKey}` : `@${base}`;
  }

  function listAssetRefTokens(asset) {
    if (!asset || typeof asset !== "object") return [];
    const base = String(asset.handle || asset.name || "").trim().replace(/^@+/, "");
    const gallery = Array.isArray(asset.refGallery) ? asset.refGallery.filter((g) => g && g.path) : [];
    if (!gallery.length) {
      const primary = assetThumbPathOf(asset);
      return primary ? [{
        item: null,
        refId: "",
        label: asset.name || base || "主图",
        handle: "",
        subKey: "主图",
        role: "ref",
        isPrimary: true,
        path: primary,
        token: base ? `@${base}` : "",
        subToken: base ? `@${base}/主图` : "",
      }] : [];
    }
    const keyMap = computeRefGallerySubKeys(asset);
    const hasExplicitPrimary = gallery.some((g) => g.isPrimary);
    return gallery.map((g, idx) => {
      const refId = String(g.id || "");
      const subKey = keyMap.get(refId || `__idx_${idx}`) || refGalleryItemSubKey(asset, g) || `ref_${idx + 1}`;
      const isPrimary = hasExplicitPrimary ? !!g.isPrimary : idx === 0;
      const subToken = base ? `@${base}/${subKey}` : "";
      const token = isPrimary ? (base ? `@${base}` : subToken) : subToken;
      return {
        item: g,
        refId,
        label: String(g.label || subKey),
        handle: String(g.handle || ""),
        subKey,
        role: String(g.role || "ref"),
        isPrimary,
        path: String(g.path || ""),
        token,
        subToken,
      };
    });
  }

  /* ── 精确解析引用图项（支持 refId / handle / subKey / label，未指定回退主图）── */
  function resolveAssetRefItem(asset, variantOrRefId) {
    if (!asset || typeof asset !== "object") {
      return { item: null, id: "", path: "", label: "", handle: "", subKey: "", role: "", isPrimary: false, matchedVariant: false, refToken: "" };
    }
    const want = String(variantOrRefId || "").trim().replace(/^@+/, "");
    const gallery = Array.isArray(asset.refGallery) ? asset.refGallery : [];
    const keyMap = gallery.length ? computeRefGallerySubKeys(asset) : new Map();
    const wrapItem = (g, matchedVariant) => {
      if (!g) {
        const primary = assetThumbPathOf(asset);
        return {
          item: null,
          id: "",
          path: primary ? String(primary).trim() : "",
          label: "",
          handle: "",
          subKey: "",
          role: "",
          isPrimary: true,
          matchedVariant: false,
          refToken: formatAssetRefToken(asset, null),
        };
      }
      const idx = gallery.indexOf(g);
      const refId = String(g.id || "");
      const subKey = keyMap.get(refId || `__idx_${idx}`) || refGalleryItemSubKey(asset, g);
      const isPrim = !!g.isPrimary || (!gallery.some((x) => x && x.isPrimary) && idx === 0);
      return {
        item: g,
        id: refId,
        path: String(g.path || "").trim(),
        label: String(g.label || ""),
        handle: String(g.handle || ""),
        subKey,
        role: String(g.role || ""),
        isPrimary: isPrim,
        matchedVariant: !!matchedVariant,
        refToken: formatAssetRefToken(asset, g),
      };
    };

    if (want && gallery.length) {
      const wantLow = want.toLowerCase();
      // 1. 精确匹配 id
      const byId = gallery.find((g) => g && g.path && String(g.id || "").trim() === want);
      if (byId) return wrapItem(byId, true);
      // 2. 精确匹配唯一 subKey
      const bySub = gallery.find((g, idx) => {
        if (!g || !g.path) return false;
        const sk = keyMap.get(String(g.id || `__idx_${idx}`)) || "";
        return sk && sk.toLowerCase() === wantLow;
      });
      if (bySub) return wrapItem(bySub, true);
      // 3. 精确匹配 handle
      const byHandle = gallery.find((g) => g && g.path && String(g.handle || "").trim().replace(/^@+/, "").toLowerCase() === wantLow);
      if (byHandle) return wrapItem(byHandle, true);
      // 4. 精确匹配 label
      const byLabel = gallery.find((g) => g && g.path && String(g.label || "").trim().toLowerCase() === wantLow);
      if (byLabel) return wrapItem(byLabel, true);
      // 5. 模糊匹配 label 包含
      const fuzzy = gallery.find((g) => g && g.path && String(g.label || "").trim().toLowerCase().includes(wantLow));
      if (fuzzy) return wrapItem(fuzzy, true);
    }
    const prim = gallery.find((g) => g && g.isPrimary && g.path) || gallery.find((g) => g && g.path) || null;
    return wrapItem(prim, false);
  }

  function resolveAssetImageForRef(asset, variant) {
    const r = resolveAssetRefItem(asset, variant);
    return {
      path: r.path,
      label: r.matchedVariant ? (r.label || r.subKey || String(variant || "")) : "",
      role: r.role,
      matchedVariant: r.matchedVariant,
      refId: r.id,
      subKey: r.subKey,
      refToken: r.refToken,
    };
  }

  function shotRefMatchKey(ref, asset) {
    if (!ref || !ref.assetId) return "";
    if (asset && Array.isArray(asset.refGallery) && asset.refGallery.length) {
      const picked = resolveAssetRefItem(asset, ref.refId || ref.variant || "");
      if (picked.id) return `${asset.id}::id:${picked.id}`;
      if (picked.path) return `${asset.id}::p:${picked.path.replace(/\\/g, "/").toLowerCase()}`;
    }
    const key = String(ref.refId || ref.variant || "").trim().toLowerCase();
    return `${ref.assetId}::v:${key}`;
  }

  function findAssetRefByToken(raw, assets, shot, chapter) {
    const q = String(raw || "").trim().replace(/^@+/, "");
    if (!q) return null;
    const list = Array.isArray(assets) ? assets : [];

    // 0a. 动态上一镜尾帧口令（@上一镜尾帧 / @prev_tail 等）
    if (hasPrevTailPromptToken("@" + q)) {
      const prevDep = detectShotPrevTailDependency(shot, chapter);
      const slotsInfo = shot ? resolveShotMediaSlotBindings(shot, list, chapter) : null;
      const firstSlot = slotsInfo && slotsInfo.imageSlots[0] && slotsInfo.imageSlots[0].isFirstFrame ? slotsInfo.imageSlots[0] : null;
      const srcCode = (firstSlot && firstSlot.sourceShotCode) || prevDep.sourceShotCode || "";
      const previewPath = (firstSlot && firstSlot.path) || prevDep.existingLastFramePath || "";
      return {
        asset: null,
        refItem: null,
        refId: "",
        variant: "",
        subKey: "",
        isSubRef: false,
        refToken: "@" + q,
        isFirstFrame: true,
        isPrevTail: true,
        slotTag: (firstSlot && firstSlot.tag) || "@图1",
        slotRole: "first_frame",
        previewPath,
        previewName: (firstSlot && firstSlot.name) || (srcCode ? `← ${srcCode} 尾帧` : "上一片段尾帧"),
        previewHandle: (firstSlot && firstSlot.handle) || (srcCode ? `${srcCode}_尾帧` : "上一镜尾帧"),
        sourceShotCode: srcCode,
        prevTailReady: !!previewPath,
        prevTailHasVideo: !!(prevDep.sourceVideoPath || (firstSlot && firstSlot.hasSourceVideo)),
        prevTailNeedsVideo: !previewPath && !!prevDep.needsSourceVideo,
        resolved: true,
        referenced: true,
      };
    }

    // 0b. 序号槽位引用（@图N / @视频N / @音频N）严格对齐编译槽位表（含前置首帧/对轨音频）
    const imgIdxM = /^(?:图|图片|image|img|参考图|参考)\s*(\d+)$/i.exec(q);
    const vidIdxM = /^(?:视频|video)\s*(\d+)$/i.exec(q);
    const audIdxM = /^(?:音频|audio)\s*(\d+)$/i.exec(q);
    if ((imgIdxM || vidIdxM || audIdxM) && shot) {
      const idx = Number((imgIdxM || vidIdxM || audIdxM)[1]) - 1;
      const slotsInfo = resolveShotMediaSlotBindings(shot, list, chapter);
      const slots = imgIdxM ? slotsInfo.imageSlots : vidIdxM ? slotsInfo.videoSlots : slotsInfo.audioSlots;
      if (idx >= 0 && slots[idx]) {
        const slot = slots[idx];
        if (slot.isFirstFrame) {
          return {
            asset: null,
            refItem: null,
            refId: "",
            variant: "",
            subKey: "",
            isSubRef: false,
            refToken: slot.tag,
            isFirstFrame: true,
            isPrevTail: !!slot.isPrevTail,
            slotTag: slot.tag,
            slotRole: "first_frame",
            previewPath: slot.path || "",
            previewName: slot.name || "",
            previewHandle: slot.handle || "",
            sourceShotCode: slot.sourceShotCode || "",
            prevTailReady: !!slot.ready,
            prevTailHasVideo: !!slot.hasSourceVideo,
            prevTailNeedsVideo: !!slot.needsSourceVideo,
            resolved: true,
            referenced: true,
          };
        }
        if (slot.isAlignedAudio) {
          return {
            asset: null,
            refItem: null,
            refId: "",
            variant: "",
            subKey: "",
            isSubRef: false,
            refToken: slot.tag,
            isAlignedAudio: true,
            slotTag: slot.tag,
            slotRole: "aligned_audio",
            previewPath: "",
            previewName: slot.name || "剪辑台对轨音频",
            previewHandle: slot.handle || "对轨音频",
            resolved: true,
            referenced: true,
          };
        }
        if (slot.asset) {
          const picked = resolveAssetRefItem(slot.asset, slot.refId || slot.variant || "");
          return {
            asset: slot.asset,
            refItem: picked.item,
            refId: slot.refId || picked.id || "",
            variant: slot.variant || picked.label || "",
            subKey: slot.subKey || picked.subKey || "",
            isSubRef: !!(slot.refId || slot.variant),
            refToken: slot.refToken || picked.refToken || formatAssetRefToken(slot.asset, picked.item),
            slotTag: slot.tag,
            slotRole: slot.role,
            previewPath: slot.path || picked.path || "",
            resolved: true,
            referenced: true,
          };
        }
      }
      if (slots.length > 0) return null;
    }

    // 1. 尝试按 / 或 # 拆分角色 Handle 与子参考图标识（优先最长左侧资产名）
    const sepPositions = [];
    for (let i = 1; i < q.length - 1; i++) {
      if (q[i] === "/" || q[i] === "#") sepPositions.push(i);
    }
    if (sepPositions.length) {
      // 从左到右先尝试精确/长匹配，再允许内部带 / 的标签（如 @Gemini/拘谨工作制服（SEG01/SEG02））
      const candidates = [];
      for (const pos of sepPositions) {
        const left = q.slice(0, pos).trim();
        const right = q.slice(pos + 1).trim();
        if (!left || !right) continue;
        const ast = findAssetByHandle(left, list, shot, chapter);
        if (!ast) continue;
        const res = resolveAssetRefItem(ast, right);
        if (res.matchedVariant || (res.subKey && res.subKey.toLowerCase() === right.toLowerCase()) || (res.id && res.id === right)) {
          candidates.push({
            score: left.length + (res.matchedVariant ? 100 : 0),
            asset: ast,
            refItem: res.item,
            refId: res.id,
            variant: res.label || res.subKey || right,
            subKey: res.subKey,
            isSubRef: true,
            refToken: res.refToken,
          });
        }
      }
      if (candidates.length) {
        candidates.sort((a, b) => b.score - a.score);
        return candidates[0];
      }
    }

    // 2. 检查是否唯一命中某张子参考图的自定义 handle
    const ql = q.toLowerCase();
    const handleHits = [];
    for (const a of list) {
      if (!a || !Array.isArray(a.refGallery)) continue;
      for (const g of a.refGallery) {
        if (!g || !g.handle || !g.path) continue;
        if (String(g.handle).trim().replace(/^@+/, "").toLowerCase() === ql) {
          handleHits.push({ asset: a, item: g });
        }
      }
    }
    if (handleHits.length === 1) {
      const h = handleHits[0];
      const res = resolveAssetRefItem(h.asset, h.item.id || h.item.handle);
      return {
        asset: h.asset,
        refItem: h.item,
        refId: res.id,
        variant: res.label || res.subKey,
        subKey: res.subKey,
        isSubRef: true,
        refToken: formatAssetRefToken(h.asset, h.item),
      };
    }

    // 3. 回退到资产级查找
    const ast = findAssetByHandle(q, list, shot, chapter);
    if (!ast) return null;
    const refsForAsset = (shot && Array.isArray(shot.refs) ? shot.refs : []).filter((r) => r && (r.assetId === ast.id || assetMatchesAlias(ast, r.assetId)));
    const singleRef = refsForAsset.length === 1 ? refsForAsset[0] : null;
    const res = resolveAssetRefItem(ast, singleRef ? (singleRef.refId || singleRef.variant || "") : "");
    return {
      asset: ast,
      refItem: res.item,
      refId: singleRef ? (singleRef.refId || res.id || "") : res.id,
      variant: singleRef ? (singleRef.variant || "") : "",
      subKey: res.subKey,
      isSubRef: false,
      refToken: formatAssetRefToken(ast, res.item),
    };
  }

  /* ── 最长匹配优先识别完整 @素材名 及 @角色/子图 引用区间 ─────────────────── */
  function findNamedAssetRefSpans(text, assets) {
    const src = String(text || "");
    const list = Array.isArray(assets) ? assets : [];
    if (!src || !list.length) return [];
    const entries = [];
    const seenKey = new Set();
    const primaryRefKeySet = new Set();
    for (const a of list) {
      if (!a) continue;
      const h = String(a.handle || "").trim().replace(/^@+/, "").toLowerCase();
      const n = String(a.name || "").trim().replace(/^@+/, "").toLowerCase();
      if (h) primaryRefKeySet.add(h);
      if (n) primaryRefKeySet.add(n);
    }
    const aliasKeyCount = new Map();
    for (const a of list) {
      if (!a) continue;
      for (const ak of assetAliasKeys(a)) {
        const low = ak.toLowerCase();
        if (low.length < 2 || primaryRefKeySet.has(low)) continue;
        aliasKeyCount.set(low, (aliasKeyCount.get(low) || 0) + 1);
      }
    }
    const pushEntry = (rawKey, asset, extra) => {
      const k = String(rawKey || "").trim().replace(/^@+/, "");
      if (!k || k.length < 2) return;
      const lk = k.toLowerCase();
      if (seenKey.has(lk)) return;
      seenKey.add(lk);
      entries.push(Object.assign({ key: k, low: lk, asset, refItem: null, refId: "", variant: "", isSubRef: false }, extra || {}));
    };

    // 统计全局唯一的子图 custom handle
    const subHandleCount = new Map();
    for (const a of list) {
      if (!a || !Array.isArray(a.refGallery)) continue;
      for (const g of a.refGallery) {
        if (!g || !g.handle || !g.path) continue;
        const hl = String(g.handle).trim().replace(/^@+/, "").toLowerCase();
        if (hl.length >= 2) subHandleCount.set(hl, (subHandleCount.get(hl) || 0) + 1);
      }
    }

    for (const a of list) {
      if (!a) continue;
      const baseHandle = String(a.handle || "").trim().replace(/^@+/, "");
      const baseName = String(a.name || "").trim().replace(/^@+/, "");
      const aliasKeys = assetAliasKeys(a).filter((k) => {
        const low = k.toLowerCase();
        return k.length >= 2 && !primaryRefKeySet.has(low) && aliasKeyCount.get(low) === 1;
      });
      const gallery = Array.isArray(a.refGallery) ? a.refGallery : [];
      if (gallery.length) {
        const keyMap = computeRefGallerySubKeys(a);
        gallery.forEach((g, idx) => {
          if (!g || !g.path) return;
          const refId = String(g.id || "");
          const subKey = keyMap.get(refId || `__idx_${idx}`) || refGalleryItemSubKey(a, g);
          const lbl = String(g.label || "").trim();
          const hdl = String(g.handle || "").trim().replace(/^@+/, "");
          const meta = { refItem: g, refId, variant: lbl || subKey, isSubRef: true };
          const bases = [];
          if (baseHandle) bases.push(baseHandle);
          if (baseName && baseName !== baseHandle) bases.push(baseName);
          for (const ak of aliasKeys) {
            if (!bases.some((b) => b.toLowerCase() === ak.toLowerCase())) bases.push(ak);
          }
          for (const b of bases) {
            if (subKey) {
              pushEntry(`${b}/${subKey}`, a, meta);
              pushEntry(`${b}#${subKey}`, a, meta);
            }
            if (lbl && lbl !== subKey) {
              pushEntry(`${b}/${lbl}`, a, meta);
              pushEntry(`${b}#${lbl}`, a, meta);
            }
            if (hdl && hdl !== subKey) {
              pushEntry(`${b}/${hdl}`, a, meta);
              pushEntry(`${b}#${hdl}`, a, meta);
            }
            if (refId) {
              pushEntry(`${b}/${refId}`, a, meta);
            }
          }
          if (hdl && subHandleCount.get(hdl.toLowerCase()) === 1) {
            pushEntry(hdl, a, meta);
          }
        });
      }
      if (baseHandle) pushEntry(baseHandle, a);
      if (baseName && baseName !== baseHandle) pushEntry(baseName, a);
      for (const ak of aliasKeys) pushEntry(ak, a);
    }
    if (!entries.length) return [];
    entries.sort((a, b) => b.key.length - a.key.length);

    const spans = [];
    let pos = 0;
    while (pos < src.length) {
      const atIdx = src.indexOf("@", pos);
      if (atIdx < 0) break;
      const after = src.slice(atIdx + 1);
      const afterLow = after.toLowerCase();
      let matched = null;
      for (const ent of entries) {
        if (afterLow.startsWith(ent.low)) {
          const nextCh = after.charAt(ent.key.length);
          // 防止 @Gemini 误截断 @Gemini_logo、@GeminiHero 或 @Gemini/xxx
          if (!ent.isSubRef && (nextCh === "/" || nextCh === "#")) continue;
          if (nextCh && /[A-Za-z0-9_]/.test(ent.key.charAt(ent.key.length - 1)) && /[A-Za-z0-9_]/.test(nextCh)) {
            continue;
          }
          matched = ent;
          break;
        }
      }
      if (matched) {
        const end = atIdx + 1 + matched.key.length;
        spans.push({
          start: atIdx,
          end,
          text: src.slice(atIdx, end),
          cap: matched.key,
          asset: matched.asset,
          refItem: matched.refItem,
          refId: matched.refId,
          variant: matched.variant,
          isSubRef: matched.isSubRef,
        });
        pos = end;
      } else {
        pos = atIdx + 1;
      }
    }
    return spans;
  }

  function tokenizeStructuredPrompt(text, effectiveAssets, shot, chapter) {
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

    // 收集所有命中：完整命名 @素材名/@角色/子图、@上一镜尾帧 与 @图N/@视频N/@音频N 优先参与最长非重叠匹配
    const matches = [];
    for (const sp of findNamedAssetRefSpans(src, assets)) {
      matches.push({
        start: sp.start,
        end: sp.end,
        prio: 1,
        type: "asset_ref",
        text: sp.text,
        cap: sp.cap,
        assetObj: sp.asset,
        refId: sp.refId || "",
        variant: sp.variant || "",
        isSubRef: !!sp.isSubRef,
      });
    }
    const prevTailRe = new RegExp(PREV_TAIL_PROMPT_RE.source, "gi");
    let ptm;
    while ((ptm = prevTailRe.exec(src))) {
      if (!ptm[0]) break;
      matches.push({ start: ptm.index, end: ptm.index + ptm[0].length, prio: 1, type: "asset_ref", text: ptm[0], cap: ptm[0].slice(1) });
    }
    const idxRefRe = /@((?:图|图片|image|img|参考图|参考|视频|video|音频|audio)\s*\d+)/gi;
    let im;
    while ((im = idxRefRe.exec(src))) {
      if (!im[0]) break;
      matches.push({ start: im.index, end: im.index + im[0].length, prio: 1, type: "asset_ref", text: im[0], cap: im[1] });
    }
    rules.forEach((rule, prio) => {
      const re = new RegExp(rule.re.source, rule.re.flags);
      let m;
      while ((m = re.exec(src))) {
        if (!m[0]) break;
        matches.push({ start: m.index, end: m.index + m[0].length, prio: prio + 2, type: rule.type, text: m[0], cap: m[1] || "" });
      }
    });
    matches.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start) || a.prio - b.prio);

    let cursor = 0;
    for (const hit of matches) {
      if (hit.start < cursor) continue;
      if (hit.start > cursor) {
        tokens.push({ type: "plain", text: src.slice(cursor, hit.start), start: cursor, end: hit.start });
      }
      if (hit.type === "asset_ref") {
        let asset = hit.assetObj || null;
        let refId = hit.refId || "";
        let variant = hit.variant || "";
        let isSubRef = !!hit.isSubRef;
        let rh = null;
        if (!asset) {
          rh = findAssetRefByToken(hit.cap, assets, shot, chapter);
          if (rh) {
            asset = rh.asset || null;
            refId = rh.refId || "";
            variant = rh.variant || "";
            isSubRef = !!rh.isSubRef;
          }
        }
        const isFirstFrame = !!(rh && rh.isFirstFrame);
        const isAlignedAudio = !!(rh && rh.isAlignedAudio);
        const tok = {
          type: "asset_ref",
          text: hit.text,
          handle: hit.cap,
          start: hit.start,
          end: hit.end,
          resolved: !!(asset || isFirstFrame || isAlignedAudio),
          assetId: asset ? asset.id : "",
          refId,
          variant,
          isSubRef,
          assetKind: asset ? asset.kind : (isFirstFrame ? "video_frame" : isAlignedAudio ? "audio" : ""),
          source: asset ? asset._source || "global" : "",
          referenced: (isFirstFrame || isAlignedAudio)
            ? true
            : asset
              ? (isSubRef ? shotIsRefActive(shot, asset.id, refId || variant, asset) : shotIsRefActive(shot, asset.id, undefined, asset))
              : false,
        };
        if (rh && rh.slotTag) tok.slotTag = rh.slotTag;
        if (rh && rh.slotRole) tok.slotRole = rh.slotRole;
        if (isFirstFrame) {
          tok.isFirstFrame = true;
          tok.isPrevTail = !!rh.isPrevTail;
          tok.previewPath = rh.previewPath || "";
          tok.previewName = rh.previewName || "";
          tok.previewHandle = rh.previewHandle || "";
          tok.sourceShotCode = rh.sourceShotCode || "";
          tok.prevTailReady = !!rh.prevTailReady;
          tok.prevTailHasVideo = !!rh.prevTailHasVideo;
          tok.prevTailNeedsVideo = !!rh.prevTailNeedsVideo;
        } else if (isAlignedAudio) {
          tok.isAlignedAudio = true;
          tok.previewName = rh.previewName || "";
          tok.previewHandle = rh.previewHandle || "";
        } else if (rh && rh.previewPath) {
          tok.previewPath = rh.previewPath;
        }
        tokens.push(tok);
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
    const found = [];
    const seen = new Set();
    for (const sp of findNamedAssetRefSpans(src, list)) {
      if (sp.asset && !seen.has(sp.asset.id)) {
        seen.add(sp.asset.id);
        found.push(sp.asset);
      }
    }
    const re = new RegExp(ASSET_REF_RE.source, "g");
    let m;
    while ((m = re.exec(src))) {
      const rh = findAssetRefByToken(m[1], list);
      const asset = rh ? rh.asset : findAssetByHandle(m[1], list);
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
      const a = findAssetByIdOrAlias(list, ref.assetId);
      if (a) {
        const key = shotRefMatchKey(ref, a);
        if (!map.has(key)) {
          map.set(key, {
            asset: a,
            refId: ref.refId || "",
            variant: ref.variant || "",
            role: ref.role || defaultRefRoleForAsset(a),
            source: ref.source || a._source || "global",
          });
        }
      }
    }
    const text = (shot && (shot.promptText || shot.visualPrompt)) || "";
    for (const sp of findNamedAssetRefSpans(text, list)) {
      const a = sp.asset;
      if (!a) continue;
      const refLike = { assetId: a.id, refId: sp.refId || "", variant: sp.variant || "" };
      const key = shotRefMatchKey(refLike, a);
      if (!map.has(key)) {
        map.set(key, {
          asset: a,
          refId: sp.refId || "",
          variant: sp.variant || "",
          role: defaultRefRoleForAsset(a),
          source: a._source || "global",
        });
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
    for (const { asset, refId, variant, role } of resolveShotAssets(shot, assets)) {
      if (role === "ref_video" || role === "ref_audio" || role === "doc") continue;
      const picked = resolveAssetImageForRef(asset, refId || variant);
      if (picked && picked.path && /\.(png|jpe?g|webp|bmp|gif|avif)$/i.test(picked.path)) {
        push(picked.path);
        continue;
      }
      if (variant && Array.isArray(asset.variants)) {
        const v = asset.variants.find((x) => x && (x.name === variant || x.id === variant));
        if (v && v.image) { push(v.image); continue; }
      }
      const thumb = assetThumbPathOf(asset);
      if (thumb && /\.(png|jpe?g|webp|bmp|gif|avif)$/i.test(thumb)) push(thumb);
    }
    return out;
  }

  // 支持旧签名 compileShotPrompt(shot, project, targetDialect) 及新签名 compileShotPrompt(shot, work, chapter, targetFormat, opts)
  // 严格遵循 HappyWan 视频生成 Prompt 指南：
  //   1) 严禁把素材 appearancePrompt/description 或本地路径（如「推荐本地落盘：...」）展开进提示词正文；
  //   2) 图片 / 视频 / 音频按实际传入 media 顺序各自独立从 1 计数，编译为 @图1/@图2、@视频1、@音频1；
  //   3) 每个 ref 只取对应 variant 变体图（未指定变体则仅取主图），绝不将同角色全部无关服装图全塞入参考图列表。
  function compileShotPrompt(shot, workOrProject, chapterOrDialect, maybeFormat, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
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
    const dialect = String(targetDialect || "generic").toLowerCase();
    const isFirstLastMode = !!(shot && shot.videoNode && shot.videoNode.mediaMode === "first_last");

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

    // 1. 收集有序参考项：先 shot.refs（按具体图项去重，允许同角色多张图共存！），再补全正文中显式出现的 @素材名 / @角色/子图
    const resolvedMap = new Map();
    const shotRefs = Array.isArray(shot && shot.refs)
      ? shot.refs
      : Array.isArray(shot && shot.assetRefs)
        ? shot.assetRefs
        : [];
    for (const ref of shotRefs) {
      if (!ref || !ref.assetId) continue;
      const a = findAssetByIdOrAlias(assets, ref.assetId);
      if (!a) continue;
      const mKey = shotRefMatchKey(ref, a);
      if (!resolvedMap.has(mKey)) {
        resolvedMap.set(mKey, {
          asset: a,
          refId: ref.refId || "",
          variant: ref.variant || "",
          role: ref.role || defaultRefRoleForAsset(a),
          source: ref.source || a._source || "global",
        });
      }
    }
    const namedSpansInRaw = findNamedAssetRefSpans(rawText, assets);
    for (const sp of namedSpansInRaw) {
      const a = sp.asset;
      if (!a || !a.id) continue;
      // 若是纯资产名（非子图）且该资产已有至少 1 条 shot.refs 绑定，不再重复塞入默认主图
      if (!sp.isSubRef && Array.from(resolvedMap.values()).some((it) => it.asset.id === a.id)) continue;
      const refLike = { assetId: a.id, refId: sp.refId || "", variant: sp.variant || "" };
      const mKey = shotRefMatchKey(refLike, a);
      if (!resolvedMap.has(mKey)) {
        resolvedMap.set(mKey, {
          asset: a,
          refId: sp.refId || "",
          variant: sp.variant || "",
          role: defaultRefRoleForAsset(a),
          source: a._source || "global",
        });
      }
    }
    const hInlineRe = new RegExp(ASSET_REF_RE.source, "g");
    let ihm;
    while ((ihm = hInlineRe.exec(rawText))) {
      if (/^(?:图|图片|image|img|参考图|视频|video|音频|audio)\s*\d+$/i.test(ihm[1])) continue;
      const hitStart = ihm.index;
      const hitEnd = ihm.index + ihm[0].length;
      if (namedSpansInRaw.some((sp) => hitStart >= sp.start && hitStart < sp.end)) continue;
      const rh = findAssetRefByToken(ihm[1], assets, shot);
      const a = rh ? rh.asset : null;
      if (!a || !a.id) continue;
      if (!(rh && rh.isSubRef) && Array.from(resolvedMap.values()).some((it) => it.asset.id === a.id)) continue;
      const refLike = { assetId: a.id, refId: (rh && rh.refId) || "", variant: (rh && rh.variant) || "" };
      const mKey = shotRefMatchKey(refLike, a);
      if (!resolvedMap.has(mKey)) {
        resolvedMap.set(mKey, {
          asset: a,
          refId: (rh && rh.refId) || "",
          variant: (rh && rh.variant) || "",
          role: defaultRefRoleForAsset(a),
          source: a._source || "global",
        });
      }
    }
    const resolved = Array.from(resolvedMap.values());

    // 2. 构建精确的多模态槽位绑定表（图片/视频/音频各自独立从 1 计数；支持同角色多张图各自占位）
    const refImages = [];
    const refVideos = [];
    const refAudios = [];
    const refImageBindings = [];
    const refVideoBindings = [];
    const refAudioBindings = [];
    const assetTagMap = new Map(); // asset.id -> primary/first binding
    const variantTagMap = new Map(); // `${asset.id}::...` -> exact binding
    const refTagMap = {}; // "@图1" / "@视频1" / "@音频1" -> binding

    const overrideFirstFrame = String(o.overrideFirstFrame || "").trim();
    const prevTailDependency = detectShotPrevTailDependency(shot, chapter);
    let firstFrame =
      overrideFirstFrame ||
      String((shot && shot.continuity && shot.continuity.startFramePath) || "") ||
      (prevTailDependency.enabled && prevTailDependency.existingLastFramePath ? prevTailDependency.existingLastFramePath : "");
    let lastFrame = String((shot && shot.continuity && shot.continuity.endFramePath) || "");
    const seenImg = new Set();
    const seenVid = new Set();
    const seenAud = new Set();

    const registerBindingKeys = (asset, picked, b) => {
      if (!asset || !asset.id || !b) return;
      if (!assetTagMap.has(asset.id) || (picked && picked.isPrimary)) {
        assetTagMap.set(asset.id, b);
      }
      if (picked && picked.id) variantTagMap.set(`${asset.id}::id:${picked.id}`, b);
      if (b.path) variantTagMap.set(`${asset.id}::p:${b.path.replace(/\\/g, "/").toLowerCase()}`, b);
      if (picked && picked.subKey) variantTagMap.set(`${asset.id}::k:${picked.subKey.toLowerCase()}`, b);
      if (picked && picked.label) variantTagMap.set(`${asset.id}::l:${picked.label.toLowerCase()}`, b);
      if (picked && picked.handle) variantTagMap.set(`${asset.id}::h:${picked.handle.toLowerCase()}`, b);
    };

    const addImgBinding = (fp, meta) => {
      const s = String(fp || "").trim();
      if (!s) return null;
      if (seenImg.has(s)) return refImageBindings.find((b) => b.path === s) || null;
      seenImg.add(s);
      const index = refImages.length + 1;
      const tag = `@图${index}`;
      refImages.push(s);
      const b = {
        index,
        tag,
        kind: "image",
        path: s,
        assetId: (meta && meta.assetId) || "",
        refId: (meta && meta.refId) || "",
        handle: (meta && meta.handle) || "",
        name: (meta && meta.name) || "",
        variant: (meta && meta.variant) || "",
        subKey: (meta && meta.subKey) || "",
        refToken: (meta && meta.refToken) || "",
        role: (meta && meta.role) || "ref_image",
        isPrevTail: !!(meta && meta.isPrevTail),
        sourceShotCode: (meta && meta.sourceShotCode) || "",
      };
      refImageBindings.push(b);
      refTagMap[tag] = b;
      return b;
    };

    const addVidBinding = (fp, meta) => {
      const s = String(fp || "").trim();
      if (!s) return null;
      if (seenVid.has(s)) return refVideoBindings.find((b) => b.path === s) || null;
      seenVid.add(s);
      const index = refVideos.length + 1;
      const tag = `@视频${index}`;
      refVideos.push(s);
      const b = {
        index,
        tag,
        kind: "video",
        path: s,
        assetId: (meta && meta.assetId) || "",
        handle: (meta && meta.handle) || "",
        name: (meta && meta.name) || "",
        role: (meta && meta.role) || "ref_video",
      };
      refVideoBindings.push(b);
      refTagMap[tag] = b;
      return b;
    };

    const addAudBinding = (fp, meta) => {
      const s = String(fp || "").trim();
      if (!s) return null;
      if (seenAud.has(s)) return refAudioBindings.find((b) => b.path === s) || null;
      seenAud.add(s);
      const index = refAudios.length + 1;
      const tag = `@音频${index}`;
      refAudios.push(s);
      const b = {
        index,
        tag,
        kind: "audio",
        path: s,
        assetId: (meta && meta.assetId) || "",
        handle: (meta && meta.handle) || "",
        name: (meta && meta.name) || "",
        role: (meta && meta.role) || "ref_audio",
        isAlignedAudio: !!(meta && meta.isAlignedAudio),
      };
      refAudioBindings.push(b);
      refTagMap[tag] = b;
      return b;
    };

    // 若启用了对轨音频参考，对轨音频始终排在首位作为 @音频1（与 generateShotVideoUnified 提交顺序严格一致）
    const explicitAlignedPath = String(o.alignedAudioPath || "").trim();
    if (explicitAlignedPath) {
      addAudBinding(explicitAlignedPath, { name: "剪辑台对轨音频", handle: "对轨音频", role: "aligned_audio", isAlignedAudio: true });
    } else if (o.includeAlignedAudio !== false && (o.includeAlignedAudio || (shot && shot.videoNode && shot.videoNode.useAlignedAudioRef))) {
      const al = chapter && typeof resolveShotAlignedAudio === "function"
        ? resolveShotAlignedAudio(chapter, shot, { trackIds: shot && shot.videoNode ? shot.videoNode.alignedAudioTrackIds : [] })
        : null;
      if (al && Array.isArray(al.items) && al.items.length) {
        addAudBinding(`aligned://${(shot && shot.id) || "shot"}`, {
          name: `剪辑台对轨音频（${al.shotStartSec.toFixed(1)}–${al.shotEndSec.toFixed(1)}s）`,
          handle: "对轨音频",
          role: "aligned_audio",
          isAlignedAudio: true,
        });
      }
    }

    if (firstFrame && !isFirstLastMode) {
      const srcCode = (prevTailDependency && prevTailDependency.sourceShotCode) || "";
      addImgBinding(
        firstFrame,
        prevTailDependency && prevTailDependency.enabled
          ? {
              name: srcCode ? `← ${srcCode} 尾帧` : "上一片段尾帧",
              handle: srcCode ? `${srcCode}_尾帧` : "上一镜尾帧",
              role: "first_frame",
              isPrevTail: true,
              sourceShotCode: srcCode,
            }
          : { name: "首帧参考", handle: "首帧", role: "first_frame" },
      );
    }

    const charDescs = [];
    const seenDescAsset = new Set();
    for (const item of resolved) {
      const { asset, refId, variant, role } = item;
      if (!seenDescAsset.has(asset.id)) {
        seenDescAsset.add(asset.id);
        const desc = String(asset.appearancePrompt || asset.description || "").trim();
        if (desc) charDescs.push(asset.name + "（" + desc.slice(0, 120) + "）");
        if (Array.isArray(asset.negativeTags)) asset.negativeTags.forEach((nt) => { if (nt) negParts.push(nt); });
      }

      const picked = resolveAssetRefItem(asset, refId || variant);
      const isVidAsset = role === "ref_video" || asset.kind === "video" || (asset.mediaPath && /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(asset.mediaPath));
      const isAudAsset = role === "ref_audio" || asset.kind === "audio" || (asset.mediaPath && /\.(mp3|wav|m4a|ogg|flac|aac)$/i.test(asset.mediaPath));

      if (role === "first_frame" && picked.path) {
        firstFrame = picked.path;
        if (!isFirstLastMode) {
          const b = addImgBinding(picked.path, {
            assetId: asset.id,
            refId: picked.id || refId || "",
            handle: asset.handle || asset.name,
            name: asset.name,
            variant: picked.label || variant,
            subKey: picked.subKey || "",
            refToken: picked.refToken || formatAssetRefToken(asset, picked.item),
            role: "first_frame",
          });
          registerBindingKeys(asset, picked, b);
        }
      } else if (role === "last_frame" && picked.path) {
        lastFrame = picked.path;
      } else if (isVidAsset && asset.mediaPath) {
        const b = addVidBinding(asset.mediaPath, { assetId: asset.id, handle: asset.handle || asset.name, name: asset.name, role: "ref_video" });
        registerBindingKeys(asset, picked, b);
      } else if (isAudAsset && (asset.mediaPath || (asset.voiceBinding && asset.voiceBinding.refAudio))) {
        const ap = asset.mediaPath || asset.voiceBinding.refAudio;
        const b = addAudBinding(ap, { assetId: asset.id, handle: asset.handle || asset.name, name: asset.name, role: "ref_audio" });
        registerBindingKeys(asset, picked, b);
      } else if (role !== "doc" && picked.path && /\.(png|jpe?g|webp|bmp|gif|avif)$/i.test(picked.path)) {
        if (!isFirstLastMode) {
          const b = addImgBinding(picked.path, {
            assetId: asset.id,
            refId: picked.id || refId || "",
            handle: asset.handle || asset.name,
            name: asset.name,
            variant: picked.label || variant,
            subKey: picked.subKey || "",
            refToken: picked.refToken || formatAssetRefToken(asset, picked.item),
            role: "ref_image",
          });
          registerBindingKeys(asset, picked, b);
        }
      }
    }

    // 3. 将正文中的 @素材名 / @角色/子图 / @handle / @前缀（最长匹配优先）编译为 HappyWan 官方引用 @图N / @视频N / @音频N
    const lookupExactTag = (r) => {
      const a = r.asset;
      if (!a || !a.id) return null;
      if (r.refId) {
        const byId = variantTagMap.get(`${a.id}::id:${r.refId}`);
        if (byId) return byId;
      }
      if (r.refItem && r.refItem.path) {
        const byP = variantTagMap.get(`${a.id}::p:${String(r.refItem.path).replace(/\\/g, "/").toLowerCase()}`);
        if (byP) return byP;
      }
      if (r.variant) {
        const vl = String(r.variant).trim().toLowerCase();
        const byK = variantTagMap.get(`${a.id}::k:${vl}`);
        if (byK) return byK;
        const byL = variantTagMap.get(`${a.id}::l:${vl}`);
        if (byL) return byL;
        const byH = variantTagMap.get(`${a.id}::h:${vl}`);
        if (byH) return byH;
      }
      return assetTagMap.get(a.id) || null;
    };

    const rewriteRefsToTags = (text) => {
      const src = String(text || "");
      if (!src) return { text: "", unresolved: [] };
      const reps = [];
      for (const sp of findNamedAssetRefSpans(src, assets)) {
        reps.push({
          start: sp.start,
          end: sp.end,
          text: sp.text,
          cap: sp.cap,
          asset: sp.asset,
          refItem: sp.refItem || null,
          refId: sp.refId || "",
          variant: sp.variant || "",
        });
      }
      const rePrevTail = new RegExp(PREV_TAIL_PROMPT_RE.source, "gi");
      let pm;
      while ((pm = rePrevTail.exec(src))) {
        if (!pm[0]) break;
        const firstTag = !isFirstLastMode && firstFrame && refImageBindings[0] ? refImageBindings[0].tag : "";
        reps.push({
          start: pm.index,
          end: pm.index + pm[0].length,
          text: pm[0],
          cap: pm[0].slice(1),
          normalizedTag: firstTag || (isFirstLastMode && firstFrame ? "首帧画面" : pm[0]),
        });
      }
      const reInline = new RegExp(ASSET_REF_RE.source, "g");
      let m;
      while ((m = reInline.exec(src))) {
        if (!m[0]) break;
        if (new RegExp("^" + PREV_TAIL_PROMPT_RE.source.slice(0) + "$", "i").test(m[0])) continue;
        const idxM = /^(?:图|图片|image|img|参考图)\s*(\d+)$/i.exec(m[1]);
        if (idxM) {
          reps.push({ start: m.index, end: m.index + m[0].length, text: m[0], cap: m[1], normalizedTag: `@图${idxM[1]}` });
          continue;
        }
        const vidM = /^(?:视频|video)\s*(\d+)$/i.exec(m[1]);
        if (vidM) {
          reps.push({ start: m.index, end: m.index + m[0].length, text: m[0], cap: m[1], normalizedTag: `@视频${vidM[1]}` });
          continue;
        }
        const audM = /^(?:音频|audio)\s*(\d+)$/i.exec(m[1]);
        if (audM) {
          reps.push({ start: m.index, end: m.index + m[0].length, text: m[0], cap: m[1], normalizedTag: `@音频${audM[1]}` });
          continue;
        }
        const rh = findAssetRefByToken(m[1], assets, shot);
        reps.push({
          start: m.index,
          end: m.index + m[0].length,
          text: m[0],
          cap: m[1],
          asset: rh ? rh.asset : null,
          refItem: rh ? rh.refItem : null,
          refId: rh ? rh.refId : "",
          variant: rh ? rh.variant : "",
        });
      }
      reps.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));

      let out = "";
      let cur = 0;
      const unresolved = [];
      for (const r of reps) {
        if (r.start < cur) continue;
        if (r.start > cur) out += src.slice(cur, r.start);
        if (r.normalizedTag) {
          out += r.normalizedTag;
        } else if (r.asset && r.asset.id) {
          const b = lookupExactTag(r);
          if (b && b.tag) {
            out += b.tag;
          } else {
            // 无媒体文件的纯设定资产：仅保留简洁名称，绝不展开 description/本地路径
            out += r.asset.name || r.asset.handle || r.cap;
          }
        } else {
          out += r.text;
          if (!unresolved.includes(r.cap)) unresolved.push(r.cap);
        }
        cur = r.end;
      }
      if (cur < src.length) out += src.slice(cur);
      return { text: out, unresolved };
    };

    const rewritten = rewriteRefsToTags(rawText);
    const body = rewritten.text;
    const unresolvedHandles = rewritten.unresolved.filter((cap) => !extractPrevTailPromptTokens("@" + cap).length);

    let prompt = override ? rewriteRefsToTags(override).text : "";
    if (!prompt) {
      const hasStructuredHeader = /<时长>|<画面内容>|镜头\s*\d+\s*·|\[\s*\d+(?:\.\d+)?\s*(?:s|秒|:)|^\[[^\]\n]{2,28}\]/im.test(body);
      if (hasStructuredHeader) {
        prompt = body;
      } else {
        const parts = [];
        if (dialect === "h3" || dialect === "kling45" || dialect === "kling" || dialect === "seedance" || dialect === "happywan" || dialect === "wan") {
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
    }

    // 4. 统计最终编译提示词中实际引用的 @图N / @视频N / @音频N 槽位，标出未引用项
    const usedTagSet = new Set();
    const usedTagRe = /@(图|视频|音频)\s*(\d+)/g;
    let utm;
    while ((utm = usedTagRe.exec(String(prompt || "")))) {
      usedTagSet.add(`@${utm[1]}${utm[2]}`);
    }
    refImageBindings.forEach((b) => { b.usedInPrompt = usedTagSet.has(b.tag); });
    refVideoBindings.forEach((b) => { b.usedInPrompt = usedTagSet.has(b.tag); });
    refAudioBindings.forEach((b) => { b.usedInPrompt = usedTagSet.has(b.tag); });
    const unusedRefImages = refImageBindings.filter((b) => !b.usedInPrompt);
    const unusedRefTags = unusedRefImages.map((b) => b.tag);

    // 缺失参考图：绑定/引用了需要图像的资产（角色/场景/道具/图片/视频首帧）却没有任何可用图像槽位
    const NEED_IMG_KINDS = new Set(["character", "scene", "prop", "image", "video_frame"]);
    const missingRefAssets = [];
    for (const r of resolved) {
      if (!r || !r.asset || !NEED_IMG_KINDS.has(r.asset.kind)) continue;
      if (refImageBindings.some((b) => b.assetId === r.asset.id)) continue;
      if (missingRefAssets.some((m) => m.id === r.asset.id)) continue;
      missingRefAssets.push({ id: r.asset.id, name: r.asset.name || r.asset.handle || r.asset.id, kind: r.asset.kind });
    }

    return {
      dialect,
      rawPrompt: rawText,
      prompt,
      negative: Array.from(new Set(negParts.map((s) => String(s || "").trim()).filter(Boolean))).join("，"),
      refImages,
      refVideos,
      refAudios,
      refImageBindings,
      refVideoBindings,
      refAudioBindings,
      unusedRefImages,
      unusedRefTags,
      refTagMap,
      firstFrame,
      lastFrame,
      prevTailDependency,
      resolvedAssets: resolved.map((r) => ({ id: r.asset.id, name: r.asset.name, kind: r.asset.kind, role: r.role, source: r.source, refId: r.refId || "", variant: r.variant })),
      unresolvedHandles,
      missingRefAssets,
      activeIronRules: ironDocs.map((d) => ({ id: d.id, title: d.title })),
      charSummary: charDescs.join("；"),
    };
  }

  /* ── 检测已绑定但未在提示词中引用的参考图（逐图精确判定，支持同角色多图）── */
  function findUnusedShotRefs(shot, promptText, assets, chapter) {
    if (!shot || typeof shot !== "object") return { totalBound: 0, usedKeys: [], unused: [] };
    if (shot.videoNode && shot.videoNode.mediaMode === "first_last") {
      return { totalBound: 0, usedKeys: [], unused: [] };
    }
    const list = Array.isArray(assets) ? assets : [];
    const shotRefs = Array.isArray(shot.refs)
      ? shot.refs
      : Array.isArray(shot.assetRefs)
        ? shot.assetRefs
        : [];
    const bound = [];
    const seenKey = new Set();
    const seenPath = new Set();
    const prevDep = detectShotPrevTailDependency(shot, chapter);
    const sfPath = String((shot.continuity && shot.continuity.startFramePath) || (prevDep.enabled ? prevDep.existingLastFramePath : "") || "").trim();
    if (sfPath) seenPath.add(sfPath.replace(/\\/g, "/").toLowerCase());
    let slotOffset = (sfPath || prevDep.enabled) ? 1 : 0;

    for (const ref of shotRefs) {
      if (!ref || !ref.assetId) continue;
      const a = findAssetByIdOrAlias(list, ref.assetId);
      if (!a) continue;
      const role = ref.role || defaultRefRoleForAsset(a);
      if (role === "doc" || role === "ref_video" || role === "ref_audio" || role === "last_frame") continue;
      const isVidAsset = a.kind === "video" || (a.mediaPath && /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(a.mediaPath));
      const isAudAsset = a.kind === "audio" || (a.mediaPath && /\.(mp3|wav|m4a|ogg|flac|aac)$/i.test(a.mediaPath));
      if (isVidAsset || isAudAsset) continue;
      const picked = resolveAssetRefItem(a, ref.refId || ref.variant || "");
      if (!picked.path || !/\.(png|jpe?g|webp|bmp|gif|avif)$/i.test(picked.path)) continue;
      const key = shotRefMatchKey(ref, a);
      if (seenKey.has(key)) continue;
      seenKey.add(key);
      const normP = picked.path.replace(/\\/g, "/").toLowerCase();
      let index;
      if (sfPath && normP === sfPath.replace(/\\/g, "/").toLowerCase()) {
        index = 1;
      } else {
        slotOffset += 1;
        index = slotOffset;
      }
      seenPath.add(normP);
      const refToken = picked.refToken || formatAssetRefToken(a, picked.item);
      bound.push({
        ref,
        asset: a,
        key,
        index,
        tag: `@图${index}`,
        refId: picked.id || ref.refId || "",
        variant: picked.label || ref.variant || "",
        refToken,
        label: picked.isPrimary ? `主图 · ${picked.label || a.name}` : (picked.label || picked.subKey || ref.variant || a.name),
        path: picked.path,
        isPrimary: !!picked.isPrimary,
      });
    }
    if (!bound.length) return { totalBound: 0, usedKeys: [], unused: [] };

    const usedKeys = new Set();
    const tokens = tokenizeStructuredPrompt(String(promptText || ""), list, shot, chapter);
    for (const tok of tokens) {
      if (tok.type !== "asset_ref") continue;
      const idxM = /^(?:图|图片|image|img|参考图|参考)\s*(\d+)$/i.exec(String(tok.handle || tok.text || "").replace(/^@+/, ""));
      if (idxM) {
        const idx = Number(idxM[1]);
        const hit = bound.find((b) => b.index === idx);
        if (hit) usedKeys.add(hit.key);
        continue;
      }
      if (!tok.assetId) continue;
      const ast = findAssetByIdOrAlias(list, tok.assetId);
      if (!ast) continue;
      if (tok.isSubRef) {
        const mKey = shotRefMatchKey({ assetId: ast.id, refId: tok.refId || "", variant: tok.variant || "" }, ast);
        const hit = bound.find((b) => b.key === mKey);
        if (hit) usedKeys.add(hit.key);
      } else {
        const matchesForAst = bound.filter((b) => b.asset.id === ast.id);
        if (matchesForAst.length) {
          const prim = matchesForAst.find((b) => b.isPrimary) || matchesForAst[0];
          if (prim) usedKeys.add(prim.key);
        }
      }
    }

    const unused = bound.filter((b) => !usedKeys.has(b.key));
    return { totalBound: bound.length, usedKeys: Array.from(usedKeys), unused };
  }

  /* ── 片段对轨音频解析（用于视频生成音频参考与预览试听）──────────────── */
  function hashFnv1aHex(str) {
    const s = String(str || "");
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, "0");
  }

  function resolveShotAlignedAudio(chapter, shot, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const ch = chapter && typeof chapter === "object" ? chapter : {};
    const sh = shot && typeof shot === "object" ? shot : {};
    const tl = ch.timeline && typeof ch.timeline === "object" ? ch.timeline : {};
    const tracks = Array.isArray(tl.tracks) ? tl.tracks : [];
    const clips = Array.isArray(tl.clips) ? tl.clips : [];

    // 1. 解析当前片段在剪辑台时间轴上的时间区间
    const shotId = String(sh.id || "").trim();
    const linked = shotId
      ? clips.filter((c) => c && c.fromShotId === shotId && c.kind !== "audio" && c.kind !== "text")
      : [];
    let onTimeline = false;
    let spanSource = "estimated";
    let shotStartSec = 0;
    let shotEndSec = Math.max(0.5, Number(sh.durationSec) || 5);
    if (linked.length) {
      onTimeline = true;
      spanSource = "timeline";
      shotStartSec = Math.min(...linked.map((c) => Math.max(0, Number(c.timelineStartSec) || 0)));
      shotEndSec = Math.max(...linked.map((c) => Math.max(0, Number(c.timelineStartSec) || 0) + Math.max(0.1, Number(c.durationSec) || 0)));
    } else {
      const shotList = Array.isArray(ch.shots) ? ch.shots : [];
      let cursor = 0;
      for (const s of shotList) {
        if (!s) continue;
        const sd = Math.max(0.5, Number(s.durationSec) || 5);
        if (shotId && s.id === shotId) {
          shotStartSec = cursor;
          shotEndSec = cursor + sd;
          break;
        }
        cursor += sd;
      }
      if (!shotList.some((s) => s && s.id === shotId)) {
        shotStartSec = 0;
        shotEndSec = Math.max(0.5, Number(sh.durationSec) || 5);
      }
    }
    shotStartSec = round3(Math.max(0, shotStartSec));
    shotEndSec = round3(Math.max(shotStartSec + 0.1, shotEndSec));
    const shotDurationSec = round3(shotEndSec - shotStartSec);

    // 2. 匹配所有有重叠的音频轨片段
    const trackOrder = new Map(tracks.map((t, i) => [t && t.id, i]));
    const trackById = new Map(tracks.map((t) => [t && t.id, t]));
    const filterSet = new Set(
      (Array.isArray(o.trackIds) ? o.trackIds : [])
        .map((id) => String(id || "").trim())
        .filter(Boolean),
    );
    const includeMuted = !!o.includeMuted;
    const availMap = new Map();
    const items = [];

    for (const c of clips) {
      if (!c) continue;
      const tr = trackById.get(c.trackId);
      if (!tr || tr.kind !== "audio") continue;
      if (!includeMuted && (c.muted || tr.muted)) continue;
      const fp = String(c.path || "").trim();
      if (!fp) continue;
      const cs = Math.max(0, Number(c.timelineStartSec) || 0);
      const cd = Math.max(0.05, Number(c.durationSec) || 0);
      const ce = cs + cd;
      const ovStart = Math.max(shotStartSec, cs);
      const ovEnd = Math.min(shotEndSec, ce);
      if (ovEnd - ovStart <= 0.02) continue;

      if (!availMap.has(tr.id)) {
        availMap.set(tr.id, { id: tr.id, name: String(tr.name || tr.id), clipCount: 0, order: trackOrder.get(tr.id) ?? 99 });
      }
      availMap.get(tr.id).clipCount += 1;

      if (filterSet.size && !filterSet.has(tr.id)) continue;

      const speed = normalizeSpeed(c.speed);
      const clipSrcIn = Math.max(0, Number(c.sourceInSec) || 0);
      const clipOffsetSec = round3(ovStart - cs);
      const offsetInShotSec = round3(ovStart - shotStartSec);
      const durationSec = round3(ovEnd - ovStart);
      const sourceStartSec = round3(clipSrcIn + (ovStart - cs) * speed);
      const sourceEndSec = round3(clipSrcIn + (ovEnd - cs) * speed);
      const clipVol = Number.isFinite(Number(c.volume)) ? Math.max(0, Number(c.volume)) : 1;
      const trackVol = Number.isFinite(Number(tr.volume)) ? Math.max(0, Number(tr.volume)) : 1;
      const kfs = Array.isArray(c.volumeKeyframes)
        ? c.volumeKeyframes
            .filter((k) => k && Number.isFinite(Number(k.t)) && Number.isFinite(Number(k.v)))
            .map((k) => ({ t: round3(Number(k.t)), v: round3(Math.max(0, Math.min(2, Number(k.v)))) }))
            .sort((a, b) => a.t - b.t)
        : [];

      items.push({
        clipId: c.id || "",
        trackId: tr.id,
        trackName: String(tr.name || tr.id),
        label: String(c.label || fp.split(/[\\/]/).pop() || "音频"),
        path: fp,
        isVocal: !!c.isVocal,
        speed,
        clipVol,
        trackVol,
        volumeKeyframes: kfs,
        clipOffsetSec,
        timelineOverlapStartSec: round3(ovStart),
        timelineOverlapEndSec: round3(ovEnd),
        offsetInShotSec,
        durationSec,
        sourceStartSec,
        sourceEndSec,
      });
    }

    const availableTracks = Array.from(availMap.values())
      .sort((a, b) => a.order - b.order)
      .map(({ id, name, clipCount }) => ({ id, name, clipCount }));

    items.sort((a, b) => {
      const oa = trackOrder.get(a.trackId) ?? 99;
      const ob = trackOrder.get(b.trackId) ?? 99;
      return oa !== ob ? oa - ob : a.offsetInShotSec - b.offsetInShotSec;
    });

    const sigRaw = JSON.stringify({
      d: shotDurationSec,
      items: items.map((it) => [
        it.path,
        it.sourceStartSec,
        it.sourceEndSec,
        it.offsetInShotSec,
        it.speed,
        it.clipVol,
        it.trackVol,
        it.volumeKeyframes,
      ]),
    });
    const signature = hashFnv1aHex(sigRaw);

    return {
      ok: true,
      onTimeline,
      spanSource,
      shotStartSec,
      shotEndSec,
      shotDurationSec,
      availableTracks,
      items,
      signature,
    };
  }

  /* ── 10. 轻量级 NLE 时间轴纯内核（对齐 Bcut / OpenCut 模型）──────────────── */
  const SPEED_MIN = 0.1;
  const SPEED_MAX = 16;
  const SPEED_TICKS = (() => {
    const list = [];
    for (let i = 1; i <= 20; i++) list.push(round2(i * 0.1)); // 0.1..2.0 step 0.1
    for (let i = 5; i <= 8; i++) list.push(round2(i * 0.5)); // 2.5..4.0 step 0.5
    for (let i = 5; i <= 8; i++) list.push(i); // 5..8 step 1
    for (let i = 10; i <= 16; i += 2) list.push(i); // 10..16 step 2
    return list;
  })();

  function normalizeSpeed(v) {
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) return 1;
    return round3(Math.max(SPEED_MIN, Math.min(SPEED_MAX, n)));
  }

  function speedToTickIndex(v) {
    const s = normalizeSpeed(v);
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < SPEED_TICKS.length; i++) {
      const d = Math.abs(SPEED_TICKS[i] - s);
      if (d < bestDist) { bestDist = d; bestIdx = i; }
    }
    return bestIdx;
  }

  function stepSpeed(v, dir) {
    const s = normalizeSpeed(v);
    if (dir > 0) {
      for (const tk of SPEED_TICKS) {
        if (tk > s + 0.001) return tk;
      }
      return SPEED_MAX;
    }
    for (let i = SPEED_TICKS.length - 1; i >= 0; i--) {
      if (SPEED_TICKS[i] < s - 0.001) return SPEED_TICKS[i];
    }
    return SPEED_MIN;
  }

  function normalizeExcludeSet(excludeClipIdOrSet) {
    const out = new Set();
    if (!excludeClipIdOrSet) return out;
    if (typeof excludeClipIdOrSet === "string") {
      if (excludeClipIdOrSet) out.add(excludeClipIdOrSet);
    } else if (excludeClipIdOrSet instanceof Set) {
      for (const id of excludeClipIdOrSet) if (id) out.add(String(id));
    } else if (Array.isArray(excludeClipIdOrSet)) {
      for (const id of excludeClipIdOrSet) if (id) out.add(String(id));
    }
    return out;
  }

  function insertTrackOrdered(tracks, tr, position) {
    const kind = tr.kind === "audio" ? "audio" : tr.kind === "text" ? "text" : "video";
    if (kind === "text") {
      // 注释轨始终放在顶部
      if (position === "top") { tracks.unshift(tr); return tr; }
      let lastText = -1;
      for (let i = tracks.length - 1; i >= 0; i--) {
        if (tracks[i] && tracks[i].kind === "text") { lastText = i; break; }
      }
      if (lastText >= 0) { tracks.splice(lastText + 1, 0, tr); return tr; }
      tracks.unshift(tr);
      return tr;
    }
    if (kind === "video") {
      // 视频轨新建在视频组顶部（绝不插到顶端注释轨上方）
      if (position === "top") {
        const firstVid = tracks.findIndex((t) => t && t.kind === "video");
        if (firstVid >= 0) { tracks.splice(firstVid, 0, tr); return tr; }
        let lastText = -1;
        for (let i = tracks.length - 1; i >= 0; i--) {
          if (tracks[i] && tracks[i].kind === "text") { lastText = i; break; }
        }
        tracks.splice(lastText + 1, 0, tr);
        return tr;
      }
      let lastVid = -1;
      for (let i = tracks.length - 1; i >= 0; i--) {
        if (tracks[i] && tracks[i].kind === "video") { lastVid = i; break; }
      }
      if (lastVid >= 0) { tracks.splice(lastVid + 1, 0, tr); return tr; }
      const firstAud = tracks.findIndex((t) => t && t.kind === "audio");
      if (firstAud >= 0) { tracks.splice(firstAud, 0, tr); return tr; }
      tracks.push(tr);
      return tr;
    }
    // audio
    if (position === "top") {
      const firstAud = tracks.findIndex((t) => t && t.kind === "audio");
      if (firstAud >= 0) { tracks.splice(firstAud, 0, tr); return tr; }
    }
    let lastAud = -1;
    for (let i = tracks.length - 1; i >= 0; i--) {
      if (tracks[i] && tracks[i].kind === "audio") { lastAud = i; break; }
    }
    if (lastAud >= 0) { tracks.splice(lastAud + 1, 0, tr); return tr; }
    tracks.push(tr);
    return tr;
  }

  function nextTrackName(tracks, kind) {
    if (kind === "text") {
      const names = new Set(tracks.map((t) => String((t && t.name) || "")));
      if (!names.has("注释轨")) return "注释轨";
      let n = 2;
      while (names.has(`注释轨 ${n}`)) n++;
      return `注释轨 ${n}`;
    }
    const prefix = kind === "audio" ? "A" : "V";
    const suffix = kind === "audio" ? "音频" : "视频";
    let num = tracks.filter((t) => t && t.kind === kind).length + 1;
    const names = new Set(tracks.map((t) => String((t && t.name) || "")));
    while (names.has(`${prefix}${num} ${suffix}`)) num++;
    return `${prefix}${num} ${suffix}`;
  }

  function ensureTrackExists(tl, trackId, kindHint, position) {
    const tid = String(trackId || "").trim();
    if (!tid) return null;
    const found = tl.tracks.find((t) => t && t.id === tid);
    if (found) return found;
    let kind = kindHint === "audio" || kindHint === "text" || kindHint === "video" ? kindHint : "";
    if (!kind) {
      if (/^a\d/i.test(tid)) kind = "audio";
      else if (/^t\d/i.test(tid)) kind = "text";
      else kind = "video";
    }
    const defaultLabel = kind === "text"
      ? (tid.toLowerCase() === "t1" ? "注释轨" : `注释轨 ${tid.replace(/^t/i, "") || ""}`.trim())
      : (tid.toUpperCase() + (kind === "audio" ? " 音频" : " 视频"));
    const tr = {
      id: tid,
      kind,
      name: defaultLabel,
      slim: kind === "text" ? true : undefined,
      muted: false,
      locked: false,
      visible: true,
      volume: kind === "audio" && tid === "a3" ? 0.6 : kind === "audio" && tid === "a2" ? 0.85 : 1.0,
    };
    const pos = position || (kind === "video" ? "top" : "bottom");
    return insertTrackOrdered(tl.tracks, tr, pos);
  }

  function computeTrackGaps(timeline, trackId) {
    const tl = timeline || {};
    const list = (tl.clips || [])
      .filter((c) => c && c.trackId === trackId)
      .map((c) => ({
        start: Math.max(0, Number(c.timelineStartSec) || 0),
        end: Math.max(0, Number(c.timelineStartSec) || 0) + Math.max(0.05, Number(c.durationSec) || 0),
      }))
      .sort((a, b) => a.start - b.start);
    const gaps = [];
    let cursor = 0;
    for (const seg of list) {
      if (seg.start - cursor > 0.05) {
        gaps.push({
          trackId,
          startSec: round3(cursor),
          endSec: round3(seg.start),
          durationSec: round3(seg.start - cursor),
        });
      }
      if (seg.end > cursor) cursor = seg.end;
    }
    return gaps;
  }

  function findTrackGapAt(timeline, trackId, timeSec, tol) {
    const t = Math.max(0, Number(timeSec) || 0);
    const eps = Number.isFinite(Number(tol)) ? Math.max(0, Number(tol)) : 0.05;
    const gaps = computeTrackGaps(timeline, trackId);
    for (const g of gaps) {
      if (t >= g.startSec - eps && t <= g.endSec + eps) return g;
    }
    return null;
  }

  function getNonOverlapBounds(timeline, trackId, clipStart, clipEnd, excludeIds) {
    const ex = normalizeExcludeSet(excludeIds);
    const st0 = Math.max(0, Number(clipStart) || 0);
    const ed0 = Math.max(st0, Number(clipEnd) || st0);
    let minStart = 0;
    let maxEnd = Infinity;
    for (const c of (timeline && timeline.clips) || []) {
      if (!c || c.trackId !== trackId || ex.has(c.id)) continue;
      const st = Math.max(0, Number(c.timelineStartSec) || 0);
      const ed = st + Math.max(0.05, Number(c.durationSec) || 0);
      if (ed <= st0 + 0.005) {
        if (ed > minStart) minStart = ed;
      } else if (st >= ed0 - 0.005) {
        if (st < maxEnd) maxEnd = st;
      }
    }
    return { minStart: round3(minStart), maxEnd: Number.isFinite(maxEnd) ? round3(maxEnd) : Infinity };
  }

  function findNonOverlappingStart(timeline, trackId, desiredStart, durationSec, excludeIds) {
    const ex = normalizeExcludeSet(excludeIds);
    const dur = Math.max(0.05, Number(durationSec) || 0.05);
    const want = Math.max(0, Number(desiredStart) || 0);
    const others = ((timeline && timeline.clips) || [])
      .filter((c) => c && c.trackId === trackId && !ex.has(c.id))
      .map((c) => ({
        start: Math.max(0, Number(c.timelineStartSec) || 0),
        end: Math.max(0, Number(c.timelineStartSec) || 0) + Math.max(0.05, Number(c.durationSec) || 0),
      }))
      .sort((a, b) => a.start - b.start);

    const hasCollision = (s) => {
      const e = s + dur;
      for (const o of others) {
        if (s < o.end - 0.005 && e > o.start + 0.005) return true;
      }
      return false;
    };
    if (!hasCollision(want)) return round3(want);

    const candidates = [];
    for (let i = 0; i < others.length; i++) {
      const o = others[i];
      // Before this clip (right-aligned to o.start)
      const before = o.start - dur;
      if (before >= -0.001 && !hasCollision(Math.max(0, before))) {
        candidates.push(Math.max(0, before));
      }
      // After this clip (left-aligned to o.end)
      if (!hasCollision(o.end)) {
        candidates.push(o.end);
      }
    }
    if (!hasCollision(0)) candidates.push(0);
    if (!candidates.length) {
      const maxEnd = others.reduce((m, o) => Math.max(m, o.end), 0);
      return round3(maxEnd);
    }
    candidates.sort((a, b) => Math.abs(a - want) - Math.abs(b - want));
    return round3(candidates[0]);
  }

  function clampTrackHeightPx(kind, h) {
    const n = Number(h);
    if (!Number.isFinite(n) || n <= 0) return 0;
    const min = kind === "text" ? 24 : kind === "audio" ? 42 : 36;
    const max = kind === "text" ? 80 : 220;
    return Math.round(Math.max(min, Math.min(max, n)));
  }

  const LYRICS_CUE_SPEC = {
    version: "1.1",
    timebase: "source",
    description: "字幕级严格对轨歌词规范：基于源音频文件 0.000s 坐标系，每条必须具备显式且合法的 startSec/endSec（单位秒，精度 1ms），严禁时间重叠，禁止用音频生成提示词的纯文本估算时间；可选 words 词级/字级时间（向后兼容 v1.0 句级）。",
    fields: {
      id: "string (可选，唯一标识)",
      startSec: "number (必填，>= 0，源音频开始秒数)",
      endSec: "number (必填，> startSec，且 <= sourceDurationSec)",
      text: "string (必填，单句歌词正文)",
      section: "string (可选，段落标记如 Verse / Chorus)",
      words: "Array<{ text, startSec, endSec, accent?: boolean }> (可选，词级/字级精确时间戳)",
    },
    acceptedFormats: ["json", "srt", "vtt", "paired_lrc"],
    mcpReadAction: "timeline_lyrics_get",
    mcpWriteAction: "timeline_lyrics_set",
  };

  function validateCueWords(words, cueStart, cueEnd) {
    if (!Array.isArray(words) || !words.length) return { ok: true, words: [], issues: [] };
    const issues = [];
    const cleaned = [];
    for (let i = 0; i < words.length; i++) {
      const w = words[i];
      if (!w || typeof w !== "object") {
        issues.push({ index: i, message: `第 ${i + 1} 个词不是对象` });
        continue;
      }
      const text = String(w.text == null ? "" : w.text);
      if (!text.trim()) continue;
      const rawSt = w.startSec !== undefined ? w.startSec : w.start;
      const rawEd = w.endSec !== undefined ? w.endSec : w.end;
      const st = Number(rawSt);
      const ed = Number(rawEd);
      if (!Number.isFinite(st) || !Number.isFinite(ed) || st < 0 || ed <= st) {
        issues.push({ index: i, message: `词「${text.trim()}」时间戳无效 (${rawSt}-${rawEd})` });
        continue;
      }
      if (Number.isFinite(cueStart) && st < cueStart - 0.05) {
        issues.push({ index: i, message: `词「${text.trim()}」startSec (${st}) 早于所在句起点 (${cueStart})` });
        continue;
      }
      if (Number.isFinite(cueEnd) && ed > cueEnd + 0.05) {
        issues.push({ index: i, message: `词「${text.trim()}」endSec (${ed}) 晚于所在句终点 (${cueEnd})` });
        continue;
      }
      const entry = {
        text,
        startSec: round3(st),
        endSec: round3(ed),
      };
      if (w.accent) entry.accent = true;
      cleaned.push(entry);
    }
    if (issues.length) return { ok: false, error: issues[0].message, issues, words: [] };
    cleaned.sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);
    for (let i = 1; i < cleaned.length; i++) {
      if (cleaned[i].startSec < cleaned[i - 1].endSec - 0.002) {
        const msg = `词「${cleaned[i - 1].text.trim()}」与「${cleaned[i].text.trim()}」时间重叠`;
        return { ok: false, error: msg, issues: [{ index: i, message: msg }], words: [] };
      }
    }
    return { ok: true, words: cleaned, issues: [] };
  }

  function normalizeCueWords(words, cueStart, cueEnd) {
    if (!Array.isArray(words) || !words.length) return [];
    const out = [];
    for (const w of words) {
      if (!w || typeof w !== "object") continue;
      const text = String(w.text == null ? "" : w.text);
      if (!text.trim()) continue;
      let st = Number(w.startSec !== undefined ? w.startSec : w.start);
      let ed = Number(w.endSec !== undefined ? w.endSec : w.end);
      if (!Number.isFinite(st) || !Number.isFinite(ed) || st < 0 || ed <= st) continue;
      if (Number.isFinite(cueStart)) st = Math.max(cueStart - 0.05, st);
      if (Number.isFinite(cueEnd)) ed = Math.min(cueEnd + 0.05, ed);
      if (ed <= st + 0.001) continue;
      const entry = { text, startSec: round3(st), endSec: round3(ed) };
      if (w.accent) entry.accent = true;
      out.push(entry);
    }
    out.sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);
    return out;
  }

  function validateLyricsCues(cues, sourceDurationSec) {
    if (!Array.isArray(cues)) {
      return { ok: false, error: "lyricsCues 必须是数组", issues: [{ index: -1, message: "not_array" }] };
    }
    const maxDur = Number.isFinite(Number(sourceDurationSec)) && Number(sourceDurationSec) > 0 ? Number(sourceDurationSec) : Infinity;
    const issues = [];
    const cleaned = [];
    for (let i = 0; i < cues.length; i++) {
      const c = cues[i];
      if (!c || typeof c !== "object") {
        issues.push({ index: i, message: `第 ${i + 1} 条不是对象` });
        continue;
      }
      const text = String(c.text == null ? "" : c.text).trim();
      if (!text) {
        issues.push({ index: i, message: `第 ${i + 1} 条歌词文本为空` });
        continue;
      }
      const rawSt = c.startSec !== undefined ? c.startSec : c.start;
      const rawEd = c.endSec !== undefined ? c.endSec : c.end;
      if (rawSt === undefined || rawSt === null || rawSt === "") {
        issues.push({ index: i, message: `第 ${i + 1} 条「${text.slice(0, 12)}」缺少 startSec` });
        continue;
      }
      if (rawEd === undefined || rawEd === null || rawEd === "") {
        issues.push({ index: i, message: `第 ${i + 1} 条「${text.slice(0, 12)}」缺少 endSec（不允许估算结束时间）` });
        continue;
      }
      const st = Number(rawSt);
      let ed = Number(rawEd);
      if (!Number.isFinite(st) || !Number.isFinite(ed)) {
        issues.push({ index: i, message: `第 ${i + 1} 条「${text.slice(0, 12)}」时间戳不是有效数字` });
        continue;
      }
      if (st < 0) {
        issues.push({ index: i, message: `第 ${i + 1} 条「${text.slice(0, 12)}」startSec 不能为负数 (${st})` });
        continue;
      }
      if (ed <= st) {
        issues.push({ index: i, message: `第 ${i + 1} 条「${text.slice(0, 12)}」endSec (${ed}) 必须大于 startSec (${st})` });
        continue;
      }
      if (Number.isFinite(maxDur)) {
        if (st >= maxDur + 0.05 || ed > maxDur + 0.05) {
          issues.push({ index: i, message: `第 ${i + 1} 条「${text.slice(0, 12)}」超出音频总时长 ${round3(maxDur)}s` });
          continue;
        }
        if (ed > maxDur) ed = maxDur;
      }
      if (ed <= st + 0.001) {
        issues.push({ index: i, message: `第 ${i + 1} 条「${text.slice(0, 12)}」时长过短` });
        continue;
      }
      const item = {
        id: String(c.id || uid("lyr")),
        startSec: round3(st),
        endSec: round3(ed),
        text,
      };
      if (c.section !== undefined && String(c.section || "").trim()) item.section = String(c.section).trim();
      if (Array.isArray(c.words) && c.words.length) {
        const wRes = validateCueWords(c.words, item.startSec, item.endSec);
        if (!wRes.ok) {
          issues.push({ index: i, message: `第 ${i + 1} 条词级时间错误：${wRes.error}` });
          continue;
        }
        if (wRes.words.length) item.words = wRes.words;
      }
      cleaned.push(item);
    }
    if (issues.length) {
      return { ok: false, error: issues[0].message, issues };
    }
    cleaned.sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);
    for (let i = 1; i < cleaned.length; i++) {
      const prev = cleaned[i - 1];
      const cur = cleaned[i];
      if (cur.startSec < prev.endSec - 0.001) {
        const msg = `第 ${i} 条（${prev.startSec}-${prev.endSec}s）与第 ${i + 1} 条（${cur.startSec}-${cur.endSec}s）时间重叠`;
        return { ok: false, error: msg, issues: [{ index: i, message: msg }] };
      }
    }
    return { ok: true, cues: cleaned, issues: [] };
  }

  function normalizeLyricsCues(cues, maxDur) {
    if (!Array.isArray(cues) || !cues.length) return [];
    const cap = Number.isFinite(Number(maxDur)) && Number(maxDur) > 0 ? Number(maxDur) : Infinity;
    const out = [];
    for (let i = 0; i < cues.length; i++) {
      const c = cues[i];
      if (!c || typeof c !== "object") continue;
      const text = String(c.text == null ? "" : c.text).trim();
      if (!text) continue;
      const rawSt = c.startSec !== undefined ? c.startSec : c.start;
      const rawEd = c.endSec !== undefined ? c.endSec : c.end;
      if (rawSt === undefined || rawSt === null || rawSt === "" || rawEd === undefined || rawEd === null || rawEd === "") continue;
      let st = Number(rawSt);
      let ed = Number(rawEd);
      if (!Number.isFinite(st) || !Number.isFinite(ed) || st < 0 || ed <= st) continue;
      if (st >= cap) continue;
      if (Number.isFinite(cap)) ed = Math.min(cap, ed);
      if (ed <= st + 0.001) continue;
      const item = {
        id: String(c.id || uid("lyr")),
        startSec: round3(st),
        endSec: round3(ed),
        text,
      };
      if (c.section !== undefined && String(c.section || "").trim()) item.section = String(c.section).trim();
      if (Array.isArray(c.words) && c.words.length) {
        const nw = normalizeCueWords(c.words, item.startSec, item.endSec);
        if (nw.length) item.words = nw;
      }
      out.push(item);
    }
    out.sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);
    return out;
  }

  function formatLyricsCuesToSrt(cues) {
    const list = normalizeLyricsCues(cues);
    if (!list.length) return "";
    return list.map((c, idx) => `${idx + 1}\n${fmtSrtTime(c.startSec)} --> ${fmtSrtTime(c.endSec)}\n${c.text}`).join("\n\n");
  }

  function parseLyricsTimestamp(raw) {
    const s = String(raw || "").trim().replace(",", ".");
    const m = s.match(/^(?:(\d+):)?(\d{1,2}):(\d{2}(?:\.\d+)?)$/);
    if (!m) return NaN;
    const h = m[1] ? Number(m[1]) : 0;
    const min = Number(m[2]);
    const sec = Number(m[3]);
    if (!Number.isFinite(h) || !Number.isFinite(min) || !Number.isFinite(sec)) return NaN;
    return h * 3600 + min * 60 + sec;
  }

  // 严格模式：仅解析包含显式起止时间戳的格式（JSON / SRT / VTT / 成对起止 LRC），禁止纯文本估算与无结束时间戳推断
  function parseLyricsToCues(lyricsText, totalDurSec) {
    const raw = String(lyricsText || "").replace(/\r\n?/g, "\n").trim();
    if (!raw) return [];
    const total = Number.isFinite(Number(totalDurSec)) && Number(totalDurSec) > 0 ? Number(totalDurSec) : undefined;

    // 1) JSON cues 数组或 { cues: [...] }
    if (raw.startsWith("[") || raw.startsWith("{")) {
      try {
        const parsed = JSON.parse(raw);
        const arr = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.cues) ? parsed.cues : null);
        if (arr) {
          const v = validateLyricsCues(arr, total);
          return v.ok ? v.cues : [];
        }
      } catch (_) {}
    }

    // 2) SRT / WebVTT（显式 start --> end）
    const srtMatches = [];
    const srtRe = /(?:^|\n)\s*(?:\d+\s*\n)?(\d{1,2}:\d{2}(?::\d{2})?[.,]\d{1,3})\s*-->\s*(\d{1,2}:\d{2}(?::\d{2})?[.,]\d{1,3})[^\n]*\n([\s\S]*?)(?=\n\s*\n|\n\s*\d+\s*\n\d{1,2}:\d{2}|$)/g;
    let sm;
    while ((sm = srtRe.exec(raw)) !== null) {
      const st = parseLyricsTimestamp(sm[1]);
      const ed = parseLyricsTimestamp(sm[2]);
      const txt = String(sm[3] || "").replace(/\s*\n\s*/g, " ").trim();
      if (Number.isFinite(st) && Number.isFinite(ed) && ed > st && txt) {
        srtMatches.push({ id: uid("lyr"), startSec: round3(st), endSec: round3(ed), text: txt });
      }
    }
    if (srtMatches.length) {
      const v = validateLyricsCues(srtMatches, total);
      return v.ok ? v.cues : [];
    }

    // 3) 成对起止 LRC（[mm:ss.xx] text [mm:ss.xx] 或 [mm:ss.xx-mm:ss.xx] text）
    const pairedItems = [];
    const lines = raw.split("\n");
    const rangeRe = /^\s*\[(\d{1,2}:\d{2}(?:\.\d{1,3})?)\s*[-–~]\s*(\d{1,2}:\d{2}(?:\.\d{1,3})?)\]\s*(.+?)\s*$/;
    const bookendRe = /^\s*\[(\d{1,2}:\d{2}(?:\.\d{1,3})?)\]\s*(.+?)\s*\[(\d{1,2}:\d{2}(?:\.\d{1,3})?)\]\s*$/;
    for (const line of lines) {
      let m = line.match(rangeRe);
      if (m) {
        const st = parseLyricsTimestamp(m[1]);
        const ed = parseLyricsTimestamp(m[2]);
        if (Number.isFinite(st) && Number.isFinite(ed) && ed > st && m[3]) {
          pairedItems.push({ id: uid("lyr"), startSec: round3(st), endSec: round3(ed), text: m[3].trim() });
        }
        continue;
      }
      m = line.match(bookendRe);
      if (m) {
        const st = parseLyricsTimestamp(m[1]);
        const ed = parseLyricsTimestamp(m[3]);
        if (Number.isFinite(st) && Number.isFinite(ed) && ed > st && m[2]) {
          pairedItems.push({ id: uid("lyr"), startSec: round3(st), endSec: round3(ed), text: m[2].trim() });
        }
      }
    }
    if (pairedItems.length) {
      const v = validateLyricsCues(pairedItems, total);
      return v.ok ? v.cues : [];
    }

    // 纯文本提示词与无结束时间的单点 LRC 严禁估算
    return [];
  }

  function audioOverlayBaseSec(clip) {
    if (!clip) return 0;
    return (Number(clip.timelineStartSec) || 0) + (Number(clip.overlayOffsetSec) || 0);
  }

  function projectClipLyricsToTimeline(clip, cues) {
    if (!clip || !Array.isArray(cues) || !cues.length) return [];
    const projBase = audioOverlayBaseSec(clip);
    const clipDur = Math.max(0.05, Number(clip.durationSec) || 0);
    const srcIn = Math.max(0, Number(clip.sourceInSec) || 0);
    const speed = normalizeSpeed(clip.speed);
    const srcEnd = srcIn + clipDur * speed;
    const out = [];
    for (const cue of cues) {
      if (!cue || !String(cue.text || "").trim()) continue;
      const cs = Number(cue.startSec !== undefined ? cue.startSec : cue.start);
      const ce = Number(cue.endSec !== undefined ? cue.endSec : cue.end);
      if (!Number.isFinite(cs) || !Number.isFinite(ce) || ce <= cs) continue;
      const visStart = Math.max(srcIn, cs);
      const visEnd = Math.min(srcEnd, ce);
      if (visEnd <= visStart + 0.02) continue;
      const rawStart = projBase + (visStart - srcIn) / speed;
      const rawEnd = projBase + (visEnd - srcIn) / speed;
      if (rawEnd <= 0.01) continue;
      const tStart = round3(Math.max(0, rawStart));
      const tEnd = round3(Math.max(tStart + 0.01, rawEnd));
      const item = {
        id: String(cue.id || uid("lyr")),
        text: String(cue.text).trim(),
        timelineStartSec: tStart,
        timelineEndSec: tEnd,
        durationSec: round3(tEnd - tStart),
        srcStartSec: round3(visStart),
        srcEndSec: round3(visEnd),
      };
      if (Array.isArray(cue.words) && cue.words.length) {
        const pWords = [];
        for (const w of cue.words) {
          if (!w || !String(w.text || "").trim()) continue;
          const ws = Number(w.startSec !== undefined ? w.startSec : w.start);
          const we = Number(w.endSec !== undefined ? w.endSec : w.end);
          if (!Number.isFinite(ws) || !Number.isFinite(we) || we <= ws) continue;
          const wvs = Math.max(srcIn, ws);
          const wve = Math.min(srcEnd, we);
          if (wve <= wvs + 0.002) continue;
          const rawWs = projBase + (wvs - srcIn) / speed;
          const rawWe = projBase + (wve - srcIn) / speed;
          if (rawWe <= 0.01) continue;
          const wts = round3(Math.max(0, rawWs));
          const wte = round3(Math.max(wts + 0.002, rawWe));
          const pw = {
            text: String(w.text),
            startSec: round3(ws),
            endSec: round3(we),
            timelineStartSec: wts,
            timelineEndSec: wte,
            durationSec: round3(wte - wts),
          };
          if (w.accent) pw.accent = true;
          pWords.push(pw);
        }
        if (pWords.length) item.words = pWords;
      }
      out.push(item);
    }
    out.sort((a, b) => a.timelineStartSec - b.timelineStartSec);
    return out;
  }

  function projectClipInstrumentsToTimeline(clip, cues) {
    if (!clip || !Array.isArray(cues) || !cues.length) return [];
    const projBase = audioOverlayBaseSec(clip);
    const clipDur = Math.max(0.05, Number(clip.durationSec) || 0);
    const srcIn = Math.max(0, Number(clip.sourceInSec) || 0);
    const speed = normalizeSpeed(clip.speed);
    const srcEnd = srcIn + clipDur * speed;
    const out = [];
    for (const cue of cues) {
      if (!cue || typeof cue !== "object") continue;
      const cs = Number(cue.startSec !== undefined ? cue.startSec : cue.start);
      const ce = Number(cue.endSec !== undefined ? cue.endSec : cue.end);
      if (!Number.isFinite(cs) || !Number.isFinite(ce) || ce <= cs) continue;
      const visStart = Math.max(srcIn, cs);
      const visEnd = Math.min(srcEnd, ce);
      if (visEnd <= visStart + 0.01) continue;
      const rawStart = projBase + (visStart - srcIn) / speed;
      const rawEnd = projBase + (visEnd - srcIn) / speed;
      if (rawEnd <= 0.01) continue;
      const tStart = round3(Math.max(0, rawStart));
      const tEnd = round3(Math.max(tStart + 0.01, rawEnd));
      const instrument = String(cue.instrument || "").trim();
      const label = String(cue.label || cue.title || cue.text || instrument || "乐器片段").trim();
      out.push({
        id: String(cue.id || uid("inst")),
        clipId: clip.id,
        instrument,
        label,
        detail: String(cue.detail || cue.description || cue.note || "").trim(),
        color: String(cue.color || defaultInstrumentColor(instrument || label)),
        timelineStartSec: tStart,
        timelineEndSec: tEnd,
        durationSec: round3(tEnd - tStart),
        srcStartSec: round3(visStart),
        srcEndSec: round3(visEnd),
        audioPath: clip.path || "",
      });
    }
    out.sort((a, b) => a.timelineStartSec - b.timelineStartSec || a.timelineEndSec - b.timelineEndSec);
    return out;
  }

  function normalizeTimeline(tl, look) {
    if (!tl || !Array.isArray(tl.tracks)) return createDefaultTimeline(look);
    const out = clone(tl);
    out.tracks.forEach((tr) => {
      if (!tr) return;
      if (tr.height !== undefined) {
        const clamped = clampTrackHeightPx(tr.kind, tr.height);
        if (clamped > 0) tr.height = clamped;
        else delete tr.height;
      }
      if (tr.showLyrics !== undefined) {
        tr.showLyrics = tr.showLyrics !== false;
      }
      if (tr.showInstruments !== undefined) {
        tr.showInstruments = !!tr.showInstruments;
      }
      if (tr.kind !== "text") return;
      tr.slim = true;
      const nm = String(tr.name || "").trim();
      if (!nm || /^(?:(?:T\d+\s*)?(?:字幕|字幕轨|文本|注释)|字幕轨?)$/i.test(nm)) {
        const suffix = String(tr.id || "").toLowerCase() === "t1" ? "" : (" " + String(tr.id || "").replace(/^t/i, "")).trimEnd();
        tr.name = "注释轨" + suffix;
      }
    });
    if (!Array.isArray(out.clips)) out.clips = [];
    if (out.beatMap && typeof out.beatMap === "object") {
      const bmBpm = normalizeBpm(out.beatMap.bpm);
      const bmGrid = normalizeBeatGrid(out.beatMap.beatGrid);
      if (bmBpm > 0 || bmGrid.length > 0) {
        out.beatMap = {
          bpm: bmBpm,
          beatOffsetSec: Number.isFinite(Number(out.beatMap.beatOffsetSec)) ? round3(Math.max(0, Number(out.beatMap.beatOffsetSec))) : 0,
          timeSignature: normalizeTimeSignature(out.beatMap.timeSignature),
          beatGrid: bmGrid,
        };
      } else {
        delete out.beatMap;
      }
    }
    out.sections = normalizeAudioSections(out.sections);
    out.markers = normalizeAudioMarkers(out.markers);
    out.previzTracks = normalizePrevizTracksState(out.previzTracks);
    if (!out.audioMix) out.audioMix = createDefaultTimeline(look).audioMix;
    if (!out.compliance) out.compliance = createDefaultTimeline(look).compliance;
    return out;
  }

  function pickPrevizMedia(pv) {
    if (!pv || typeof pv !== "object") return null;
    const renders = Array.isArray(pv.renders) ? pv.renders : [];
    const lastVid = String(pv.lastVideoPath || "").trim();
    if (lastVid) return { mediaKind: "video", path: lastVid };
    const rVid = renders.find((r) => r && r.kind === "video" && String(r.path || "").trim());
    if (rVid) return { mediaKind: "video", path: String(rVid.path).trim() };
    const lastImg = String(pv.lastImagePath || "").trim();
    if (lastImg) return { mediaKind: "image", path: lastImg };
    const rImg = renders.find((r) => r && r.kind !== "video" && String(r.path || "").trim());
    if (rImg) return { mediaKind: "image", path: String(rImg.path).trim() };
    const scPng = String(pv.scultaPngPath || "").trim();
    if (scPng) return { mediaKind: "image", path: scPng };
    if (String(pv.glbPath || "").trim() || (Array.isArray(pv.parts) && pv.parts.length > 0)) {
      return { mediaKind: "model", path: "" };
    }
    return null;
  }

  function collectTimelinePrevizTracks(chapter, timeline) {
    const ch = chapter && typeof chapter === "object" ? chapter : null;
    const tl = timeline || (ch && ch.timeline) || null;
    const state = normalizePrevizTracksState(tl && tl.previzTracks);
    const shots = ch && Array.isArray(ch.shots) ? ch.shots : [];
    const clips = tl && Array.isArray(tl.clips) ? tl.clips : [];
    const videoTrackIds = new Set(
      (tl && Array.isArray(tl.tracks) ? tl.tracks : [])
        .filter((t) => t && t.kind === "video")
        .map((t) => t.id),
    );
    const items3d = [];
    const itemsSketch = [];
    let fallbackCursor = 0;

    for (let si = 0; si < shots.length; si++) {
      const sh = shots[si];
      if (!sh || !sh.id) continue;
      const subTl = computeSubShotTimeline(sh);
      const linkedClips = clips
        .filter((c) => c && c.fromShotId === sh.id && (videoTrackIds.has(c.trackId) || c.kind === "video" || c.kind === "image"))
        .slice()
        .sort((a, b) => (Number(a.timelineStartSec) || 0) - (Number(b.timelineStartSec) || 0));

      let windows;
      if (linkedClips.length > 0) {
        windows = linkedClips.map((c) => {
          const startSec = round3(Math.max(0, Number(c.timelineStartSec) || 0));
          const durationSec = round3(Math.max(0.05, Number(c.durationSec) || 0.5));
          if (startSec + durationSec > fallbackCursor) fallbackCursor = round3(startSec + durationSec);
          return {
            startSec,
            durationSec,
            endSec: round3(startSec + durationSec),
            sourceInSec: Math.max(0, Number(c.sourceInSec) || 0),
            speed: normalizeSpeed(c.speed),
            clipId: c.id || "",
          };
        });
      } else {
        const dur = round3(Math.max(0.5, Number(subTl.totalDurationSec) || Number(sh.durationSec) || 2));
        const startSec = round3(fallbackCursor);
        const endSec = round3(startSec + dur);
        fallbackCursor = endSec;
        windows = [{
          startSec,
          durationSec: dur,
          endSec,
          sourceInSec: 0,
          speed: 1,
          clipId: "",
        }];
      }

      const shotCode = String(sh.code || `S${si + 1}`);
      const shotTitle = String(sh.title || "");
      // 只读拷贝 previzStage，兼容旧版存放在 subShots[].previz 的数据（不改写原 shot 对象）
      const pvStage = createDefaultPrevizStage(sh.previzStage);
      if (!pvStage.glbPath && Array.isArray(sh.subShots)) {
        const legacy = sh.subShots.find((ss) => ss && ss.previz && (ss.previz.glbPath || ss.previz.scultaCode || (Array.isArray(ss.previz.cameraTrack) && ss.previz.cameraTrack.length) || (Array.isArray(ss.previz.renders) && ss.previz.renders.length)));
        if (legacy && legacy.previz) {
          const lv = legacy.previz;
          if (!pvStage.glbPath && lv.glbPath) pvStage.glbPath = String(lv.glbPath);
          if (!pvStage.scultaPngPath && lv.scultaPngPath) pvStage.scultaPngPath = String(lv.scultaPngPath);
          if (!pvStage.lastImagePath && lv.lastImagePath) pvStage.lastImagePath = String(lv.lastImagePath);
          if (!pvStage.lastVideoPath && lv.lastVideoPath) pvStage.lastVideoPath = String(lv.lastVideoPath);
          if ((!pvStage.cameraTrack || !pvStage.cameraTrack.length) && Array.isArray(lv.cameraTrack) && lv.cameraTrack.length) pvStage.cameraTrack = clone(lv.cameraTrack);
          if ((!pvStage.actorTracks || !Object.keys(pvStage.actorTracks).length) && lv.actorTracks && typeof lv.actorTracks === "object") pvStage.actorTracks = clone(lv.actorTracks);
          if (!pvStage.renders.length && Array.isArray(lv.renders) && lv.renders.length) pvStage.renders = clone(lv.renders);
          if (lv.shadeMode) pvStage.shadeMode = String(lv.shadeMode);
        }
      }
      const stageVid = (String(pvStage.lastVideoPath || "").trim())
        ? { mediaKind: "video", path: String(pvStage.lastVideoPath).trim() }
        : (() => {
            const rv = (pvStage.renders || []).find((r) => r && r.kind === "video" && String(r.path || "").trim());
            return rv ? { mediaKind: "video", path: String(rv.path).trim() } : null;
          })();
      const subMediaList = subTl.spans.map((sp) => {
        const ss = sp.subShot;
        const m = pickPrevizMedia(ss && ss.previz);
        return m ? { sp, media: m } : null;
      }).filter(Boolean);
      const hasSubVisual3d = subMediaList.some((x) => x.media.mediaKind === "video" || x.media.mediaKind === "image");
      const stageFallback = pickPrevizMedia(pvStage);
      const thumbPath = (stageFallback && stageFallback.mediaKind === "image" && stageFallback.path)
        ? stageFallback.path
        : (() => {
            const rImg = (pvStage.renders || []).find((r) => r && r.kind !== "video" && String(r.path || "").trim());
            if (rImg) return String(rImg.path).trim();
            return String(pvStage.lastImagePath || pvStage.scultaPngPath || "").trim();
          })();

      for (const w of windows) {
        const winSrcEnd = w.sourceInSec + w.durationSec * w.speed;
        const projectSpan = (sp) => {
          const vs = Math.max(w.sourceInSec, sp.startSec);
          const ve = Math.min(winSrcEnd, sp.endSec);
          if (ve <= vs + 0.02) return null;
          const ts = round3(w.startSec + (vs - w.sourceInSec) / w.speed);
          const te = round3(w.startSec + (ve - w.sourceInSec) / w.speed);
          return { timelineStartSec: ts, timelineEndSec: te, durationSec: round3(Math.max(0.02, te - ts)) };
        };

        // 3D 预演投影（只读）：整段视频 > 实时 GLB 3D 动画(3d_live) > 分镜级视频/图 > 整段静图 > 已建模占位
        if (stageVid) {
          items3d.push({
            id: `pv3d:${sh.id}:${w.clipId || w.startSec}`,
            mode: "3d",
            mediaKind: "video",
            path: stageVid.path,
            thumbPath,
            glbPath: String(pvStage.glbPath || "").trim(),
            sourceInSec: w.sourceInSec,
            speed: w.speed,
            style: pvStage.shadeMode || "clay",
            prompt: "",
            shotId: sh.id,
            shotCode,
            shotTitle,
            subShotId: "",
            subShotOrder: 0,
            subShotTitle: "",
            label: `${shotCode}${shotTitle ? " · " + shotTitle : ""}`,
            timelineStartSec: w.startSec,
            timelineEndSec: w.endSec,
            durationSec: w.durationSec,
            clipId: w.clipId,
          });
        } else if (String(pvStage.glbPath || "").trim()) {
          items3d.push({
            id: `pv3d:${sh.id}:${w.clipId || w.startSec}`,
            mode: "3d",
            mediaKind: "3d_live",
            path: thumbPath,
            glbPath: String(pvStage.glbPath).trim(),
            sourceInSec: w.sourceInSec,
            speed: w.speed,
            hasCameraTrack: Array.isArray(pvStage.cameraTrack) && pvStage.cameraTrack.length > 0,
            style: pvStage.shadeMode || "clay",
            prompt: "",
            shotId: sh.id,
            shotCode,
            shotTitle,
            subShotId: "",
            subShotOrder: 0,
            subShotTitle: "",
            label: `${shotCode}${shotTitle ? " · " + shotTitle : ""}`,
            timelineStartSec: w.startSec,
            timelineEndSec: w.endSec,
            durationSec: w.durationSec,
            clipId: w.clipId,
          });
        } else if (hasSubVisual3d) {
          for (const { sp, media } of subMediaList) {
            if (media.mediaKind === "model") continue;
            const pr = projectSpan(sp);
            if (!pr) continue;
            const ss = sp.subShot;
            items3d.push({
              id: `pv3d:${sh.id}:${ss.id}:${w.clipId || w.startSec}`,
              mode: "3d",
              mediaKind: media.mediaKind,
              path: media.path,
              sourceInSec: w.sourceInSec,
              speed: w.speed,
              style: (ss.previz && ss.previz.shadeMode) || "clay",
              prompt: "",
              shotId: sh.id,
              shotCode,
              shotTitle,
              subShotId: ss.id,
              subShotOrder: sp.order,
              subShotTitle: String(ss.title || ""),
              label: `${shotCode} #${sp.order}${ss.title ? " · " + ss.title : ""}`,
              timelineStartSec: pr.timelineStartSec,
              timelineEndSec: pr.timelineEndSec,
              durationSec: pr.durationSec,
              clipId: w.clipId,
            });
          }
        } else if (stageFallback) {
          items3d.push({
            id: `pv3d:${sh.id}:${w.clipId || w.startSec}`,
            mode: "3d",
            mediaKind: stageFallback.mediaKind,
            path: stageFallback.path,
            sourceInSec: w.sourceInSec,
            speed: w.speed,
            style: pvStage.shadeMode || "clay",
            prompt: "",
            shotId: sh.id,
            shotCode,
            shotTitle,
            subShotId: "",
            subShotOrder: 0,
            subShotTitle: "",
            label: stageFallback.mediaKind === "model"
              ? `${shotCode} · 3D已建模(待出图)`
              : `${shotCode}${shotTitle ? " · " + shotTitle : ""}`,
            timelineStartSec: w.startSec,
            timelineEndSec: w.endSec,
            durationSec: w.durationSec,
            clipId: w.clipId,
          });
        } else if (subMediaList.length) {
          items3d.push({
            id: `pv3d:${sh.id}:${w.clipId || w.startSec}`,
            mode: "3d",
            mediaKind: "model",
            path: "",
            style: pvStage.shadeMode || "clay",
            prompt: "",
            shotId: sh.id,
            shotCode,
            shotTitle,
            subShotId: "",
            subShotOrder: 0,
            subShotTitle: "",
            label: `${shotCode} · 3D已建模(待出图)`,
            timelineStartSec: w.startSec,
            timelineEndSec: w.endSec,
            durationSec: w.durationSec,
            clipId: w.clipId,
          });
        }

        // 漫画分镜预演投影（逐分镜 sketch.path）
        for (const sp of subTl.spans) {
          const ss = sp.subShot;
          const sk = ss && ss.sketch;
          if (!sk || !String(sk.path || "").trim()) continue;
          const pr = projectSpan(sp);
          if (!pr) continue;
          itemsSketch.push({
            id: `pvsk:${sh.id}:${ss.id}:${w.clipId || w.startSec}`,
            mode: "sketch",
            mediaKind: "image",
            path: String(sk.path).trim(),
            style: String(sk.style || "storyboard_bw"),
            prompt: String(sk.prompt || ""),
            shotId: sh.id,
            shotCode,
            shotTitle,
            subShotId: ss.id,
            subShotOrder: sp.order,
            subShotTitle: String(ss.title || ""),
            label: `${shotCode} #${sp.order}${ss.title ? " · " + ss.title : ""}`,
            timelineStartSec: pr.timelineStartSec,
            timelineEndSec: pr.timelineEndSec,
            durationSec: pr.durationSec,
            clipId: w.clipId,
          });
        }
      }
    }

    items3d.sort((a, b) => a.timelineStartSec - b.timelineStartSec || a.timelineEndSec - b.timelineEndSec);
    itemsSketch.sort((a, b) => a.timelineStartSec - b.timelineStartSec || a.timelineEndSec - b.timelineEndSec);
    const has3d = items3d.length > 0;
    const hasSketch = itemsSketch.length > 0;
    let effectiveActiveMode = "none";
    if (state.activeMode === "3d" && has3d && state.show3d) effectiveActiveMode = "3d";
    else if (state.activeMode === "sketch" && hasSketch && state.showSketch) effectiveActiveMode = "sketch";
    let maxEndSec = 0;
    for (const it of items3d) if (it.timelineEndSec > maxEndSec) maxEndSec = it.timelineEndSec;
    for (const it of itemsSketch) if (it.timelineEndSec > maxEndSec) maxEndSec = it.timelineEndSec;
    return {
      has3d,
      hasSketch,
      items3d,
      itemsSketch,
      state,
      effectiveActiveMode,
      maxEndSec: round3(maxEndSec),
    };
  }

  function resolvePrevizItemAt(previzData, mode, sec) {
    if (!previzData || (mode !== "3d" && mode !== "sketch")) return null;
    const list = mode === "3d" ? previzData.items3d : previzData.itemsSketch;
    if (!Array.isArray(list) || !list.length) return null;
    const t = Math.max(0, Number(sec) || 0);
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      if (t >= it.timelineStartSec && t < it.timelineEndSec) return it;
    }
    if (t > 0) {
      for (let i = list.length - 1; i >= 0; i--) {
        const it = list[i];
        if (t >= it.timelineStartSec && t <= it.timelineEndSec + 0.05 && Math.abs(t - it.timelineEndSec) <= 0.05) {
          return it;
        }
      }
    }
    return null;
  }

  function normAudioPathKey(p) {
    return String(p || "").replace(/\\/g, "/").trim().toLowerCase();
  }

  function findLinkedAudioAssetForClip(clip, chapter, work) {
    if (!clip || !clip.path) return null;
    const key = normAudioPathKey(clip.path);
    if (!key) return null;
    const pool = []
      .concat(chapter && Array.isArray(chapter.assets) ? chapter.assets : [])
      .concat(work && work.global && Array.isArray(work.global.assets) ? work.global.assets : [])
      .filter(Boolean);
    return pool.find((a) => {
      if (a.kind !== "audio") return false;
      if (normAudioPathKey(a.mediaPath) === key) return true;
      return Array.isArray(a.refGallery) && a.refGallery.some((g) => g && normAudioPathKey(g.path) === key);
    }) || null;
  }

  function resolveTimelineBeatConfig(timeline, chapter, work) {
    const tl = timeline || (chapter && chapter.timeline);
    if (!tl) return null;
    if (tl.beatMap && typeof tl.beatMap === "object") {
      const bmBpm = normalizeBpm(tl.beatMap.bpm);
      const bmGrid = normalizeBeatGrid(tl.beatMap.beatGrid);
      if (bmBpm > 0 || bmGrid.length >= 2) {
        return {
          bpm: bmBpm,
          beatOffsetSec: Number.isFinite(Number(tl.beatMap.beatOffsetSec)) ? round3(Math.max(0, Number(tl.beatMap.beatOffsetSec))) : 0,
          timeSignature: normalizeTimeSignature(tl.beatMap.timeSignature),
          beatGrid: bmGrid,
          source: "timeline",
          clipId: "",
          assetId: "",
        };
      }
    }
    const audioClips = (Array.isArray(tl.clips) ? tl.clips : []).filter((c) => c && c.kind === "audio" && c.path);
    for (const c of audioClips) {
      const ast = findLinkedAudioAssetForClip(c, chapter, work);
      const ap = ast && ast.audioProfile;
      if (!ap) continue;
      const rawBpm = normalizeBpm(ap.bpm);
      const rawGrid = normalizeBeatGrid(ap.beatGrid);
      if (!(rawBpm > 0) && rawGrid.length < 2) continue;
      const speed = normalizeSpeed(c.speed);
      const projBase = audioOverlayBaseSec(c);
      const srcIn = Math.max(0, Number(c.sourceInSec) || 0);
      const rawOffset = Number.isFinite(Number(ap.beatOffsetSec)) ? Math.max(0, Number(ap.beatOffsetSec)) : 0;
      const projOffset = projBase + (rawOffset - srcIn) / speed;
      const projGrid = rawGrid.map((t) => round3(projBase + (t - srcIn) / speed)).filter((t) => t >= -0.001);
      return {
        bpm: rawBpm > 0 ? Math.round(rawBpm * speed * 100) / 100 : 0,
        beatOffsetSec: round3(projOffset),
        timeSignature: normalizeTimeSignature(ap.timeSignature),
        beatGrid: projGrid,
        source: "asset",
        clipId: c.id || "",
        assetId: ast.id || "",
        clipStartSec: projBase,
        sourceInSec: srcIn,
        speed,
      };
    }
    return null;
  }

  function computeBeatTimesInRange(beatCfg, startSec, endSec, subdiv) {
    if (!beatCfg) return [];
    const s = Math.max(0, Number(startSec) || 0);
    const e = Math.max(s, Number(endSec) || s);
    const div = Number(subdiv) === 2 ? 2 : 1;
    const ts = normalizeTimeSignature(beatCfg.timeSignature);
    const num = ts.num || 4;
    const out = [];
    if (Array.isArray(beatCfg.beatGrid) && beatCfg.beatGrid.length >= 2) {
      const grid = beatCfg.beatGrid;
      for (let i = 0; i < grid.length; i++) {
        const t = grid[i];
        if (t >= s - 0.001 && t <= e + 0.001) {
          out.push({
            timeSec: round3(t),
            bar: Math.floor(i / num) + 1,
            beat: (i % num) + 1,
            sub: 0,
            isDownbeat: i % num === 0,
            isHalfBeat: false,
          });
        }
        if (div === 2 && i + 1 < grid.length) {
          const mid = (t + grid[i + 1]) / 2;
          if (mid >= s - 0.001 && mid <= e + 0.001) {
            out.push({
              timeSec: round3(mid),
              bar: Math.floor(i / num) + 1,
              beat: (i % num) + 1,
              sub: 0.5,
              isDownbeat: false,
              isHalfBeat: true,
            });
          }
        }
      }
      return out;
    }
    const bpm = Number(beatCfg.bpm) || 0;
    if (!(bpm > 0)) return [];
    const period = 60 / bpm;
    const t0 = Number(beatCfg.beatOffsetSec) || 0;
    const kStart = Math.floor((s - t0) / period) - 1;
    const kEnd = Math.ceil((e - t0) / period) + 1;
    const maxCount = 4000;
    let emitted = 0;
    for (let k = kStart; k <= kEnd && emitted < maxCount; k++) {
      const t = t0 + k * period;
      if (t >= -0.001 && t >= s - 0.001 && t <= e + 0.001) {
        const barIdx = Math.floor(k / num);
        const beatInBar = ((k % num) + num) % num;
        out.push({
          timeSec: round3(Math.max(0, t)),
          bar: Math.max(1, barIdx + 1),
          beat: beatInBar + 1,
          sub: 0,
          isDownbeat: beatInBar === 0,
          isHalfBeat: false,
        });
        emitted++;
      }
      if (div === 2) {
        const th = t + period * 0.5;
        if (th >= -0.001 && th >= s - 0.001 && th <= e + 0.001) {
          const barIdx = Math.floor(k / num);
          const beatInBar = ((k % num) + num) % num;
          out.push({
            timeSec: round3(Math.max(0, th)),
            bar: Math.max(1, barIdx + 1),
            beat: beatInBar + 1,
            sub: 0.5,
            isDownbeat: false,
            isHalfBeat: true,
          });
          emitted++;
        }
      }
    }
    return out;
  }

  function formatBarBeat(sec, beatCfg) {
    if (!beatCfg) return "";
    const t = Math.max(0, Number(sec) || 0);
    const ts = normalizeTimeSignature(beatCfg.timeSignature);
    const num = ts.num || 4;
    if (Array.isArray(beatCfg.beatGrid) && beatCfg.beatGrid.length >= 2) {
      const grid = beatCfg.beatGrid;
      let idx = 0;
      for (let i = 0; i < grid.length; i++) {
        if (grid[i] <= t + 0.005) idx = i;
        else break;
      }
      const next = grid[idx + 1];
      const half = next !== undefined && t >= (grid[idx] + next) / 2 ? ".5" : "";
      return `${Math.floor(idx / num) + 1}:${(idx % num) + 1}${half}`;
    }
    const bpm = Number(beatCfg.bpm) || 0;
    if (!(bpm > 0)) return "";
    const period = 60 / bpm;
    const t0 = Number(beatCfg.beatOffsetSec) || 0;
    const rawBeats = (t - t0) / period;
    const whole = Math.floor(rawBeats + 0.005);
    if (whole < 0) return `0:1`;
    const frac = rawBeats - whole;
    const half = frac >= 0.45 ? ".5" : "";
    return `${Math.floor(whole / num) + 1}:${(whole % num) + 1}${half}`;
  }

  function collectTimelineAudioStructure(timeline, chapter, work) {
    const tl = timeline || (chapter && chapter.timeline);
    const sections = [];
    const markers = [];
    const seenSec = new Set();
    const seenMrk = new Set();
    const pushSec = (s) => {
      const key = `${round3(s.startSec)}:${round3(s.endSec)}:${s.label}`;
      if (seenSec.has(key)) return;
      seenSec.add(key);
      sections.push(s);
    };
    const pushMrk = (m) => {
      const key = `${round3(m.timeSec)}:${m.kind}:${m.label}`;
      if (seenMrk.has(key)) return;
      seenMrk.add(key);
      markers.push(m);
    };
    if (tl) {
      for (const s of normalizeAudioSections(tl.sections)) pushSec(Object.assign({}, s, { source: "timeline" }));
      for (const m of normalizeAudioMarkers(tl.markers)) pushMrk(Object.assign({}, m, { source: "timeline" }));
      const audioClips = (Array.isArray(tl.clips) ? tl.clips : []).filter((c) => c && c.kind === "audio" && c.path);
      for (const c of audioClips) {
        const ast = findLinkedAudioAssetForClip(c, chapter, work);
        const ap = ast && ast.audioProfile;
        if (!ap) continue;
        const speed = normalizeSpeed(c.speed);
        const projBase = audioOverlayBaseSec(c);
        const clipDur = Math.max(0.05, Number(c.durationSec) || 0);
        const srcIn = Math.max(0, Number(c.sourceInSec) || 0);
        const srcEnd = srcIn + clipDur * speed;
        for (const s of normalizeAudioSections(ap.sections)) {
          const vs = Math.max(srcIn, s.startSec);
          const ve = Math.min(srcEnd, s.endSec);
          if (ve <= vs + 0.02) continue;
          const rawS = projBase + (vs - srcIn) / speed;
          const rawE = projBase + (ve - srcIn) / speed;
          if (rawE <= 0.01) continue;
          const cs = round3(Math.max(0, rawS));
          const ce = round3(Math.max(cs + 0.01, rawE));
          pushSec(Object.assign({}, s, {
            startSec: cs,
            endSec: ce,
            source: "asset",
            assetId: ast.id,
            clipId: c.id,
          }));
        }
        for (const m of normalizeAudioMarkers(ap.markers)) {
          if (m.timeSec < srcIn - 0.005 || m.timeSec > srcEnd + 0.005) continue;
          const rawT = projBase + (m.timeSec - srcIn) / speed;
          if (rawT < -0.005) continue;
          pushMrk(Object.assign({}, m, {
            sourceTimeSec: m.timeSec,
            timeSec: round3(Math.max(0, rawT)),
            source: "asset",
            assetId: ast.id,
            clipId: c.id,
          }));
        }
      }
    }
    sections.sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);
    markers.sort((a, b) => a.timeSec - b.timeSec);
    return { sections, markers };
  }

  function buildShotsFromAudioIntervals({ intervals, chapter, work, timeline, prefix, startIndex, useAlignedAudioRef, alignedAudioTrackIds }) {
    const tl = timeline || (chapter && chapter.timeline) || createDefaultTimeline(work && work.look);
    const pfx = String(prefix || "S").trim() || "S";
    const startIdx = Math.max(1, Math.round(Number(startIndex) || 1));
    const struct = collectTimelineAudioStructure(tl, chapter, work);
    const allLyrics = [];
    for (const c of (Array.isArray(tl.clips) ? tl.clips : [])) {
      if (!c || c.kind !== "audio") continue;
      const ast = findLinkedAudioAssetForClip(c, chapter, work);
      const cues = (Array.isArray(c.lyricsCues) && c.lyricsCues.length)
        ? c.lyricsCues
        : (ast && ast.audioProfile && Array.isArray(ast.audioProfile.lyricsCues) ? ast.audioProfile.lyricsCues : []);
      if (cues.length) {
        projectClipLyricsToTimeline(c, cues).forEach((q) => allLyrics.push(q));
      }
    }
    const items = [];
    const sorted = (Array.isArray(intervals) ? intervals : [])
      .map((iv, i) => ({
        startSec: Math.max(0, Number(iv && iv.startSec) || 0),
        endSec: Math.max(0, Number(iv && iv.endSec) || 0),
        label: String((iv && iv.label) || `段落 ${i + 1}`).trim(),
      }))
      .filter((iv) => iv.endSec > iv.startSec + 0.1)
      .sort((a, b) => a.startSec - b.startSec);

    sorted.forEach((iv, i) => {
      const idx = startIdx + i;
      const code = `${pfx}${String(idx).padStart(2, "0")}`;
      const dur = round2(Math.max(0.5, iv.endSec - iv.startSec));
      const ovMarkers = struct.markers.filter((m) => m.timeSec >= iv.startSec - 0.01 && m.timeSec <= iv.endSec + 0.01);
      const ovLyrics = allLyrics.filter((q) => q.timelineEndSec > iv.startSec + 0.01 && q.timelineStartSec < iv.endSec - 0.01);
      const descLines = [`[${round3(iv.startSec)}s – ${round3(iv.endSec)}s · ${dur}s] ${iv.label}`];
      if (ovMarkers.length) {
        descLines.push(`卡点标针：${ovMarkers.map((m) => `${m.timeSec}s ${m.label}`).join(" / ")}`);
      }
      if (ovLyrics.length) {
        descLines.push(`对应歌词：${ovLyrics.map((q) => q.text).join(" / ")}`);
      }
      const sh = createEmptyShot({
        code,
        title: iv.label || code,
        order: idx,
        sceneTag: iv.label,
        durationSec: dur,
        storyDesc: descLines.join("\n"),
        promptText: "",
        videoNode: createDefaultVideoNode({
          duration: dur,
          useAlignedAudioRef: useAlignedAudioRef === true,
          alignedAudioTrackIds: Array.isArray(alignedAudioTrackIds) ? alignedAudioTrackIds.slice() : [],
        }, work && work.look),
      }, work && work.look);
      items.push({ shot: sh, startSec: round3(iv.startSec), endSec: round3(iv.endSec), durationSec: round3(iv.endSec - iv.startSec) });
    });
    return items;
  }

  function formatAudioRefToken(refType, index, labelText) {
    const prefix = refType === "instrument" ? "乐" : "词";
    const clean = String(labelText || "").replace(/[\r\n「」]+/g, " ").trim().slice(0, 18) || (prefix === "乐" ? "乐器片段" : "歌词");
    return `@${prefix}#${Math.max(1, Number(index) || 1)}「${clean}」`;
  }

  function collectTimelineAudioRefItems(timeline, chapter, work, range) {
    const tl = timeline || (chapter && chapter.timeline);
    const fps = (tl && Number(tl.fps)) || 24;
    const lyrics = [];
    const instruments = [];
    if (!tl || !Array.isArray(tl.clips)) return { lyrics, instruments, all: [] };
    const audioClips = tl.clips
      .filter((c) => c && c.kind === "audio")
      .slice()
      .sort((a, b) => (Number(a.timelineStartSec) || 0) - (Number(b.timelineStartSec) || 0));

    for (const c of audioClips) {
      const ast = findLinkedAudioAssetForClip(c, chapter, work);
      const ap = ast && ast.audioProfile;
      const rawLyr = (Array.isArray(c.lyricsCues) && c.lyricsCues.length)
        ? c.lyricsCues
        : (ap && Array.isArray(ap.lyricsCues) ? ap.lyricsCues : []);
      if (rawLyr.length) {
        for (const qc of projectClipLyricsToTimeline(c, rawLyr)) {
          lyrics.push({
            refType: "lyric",
            id: qc.id,
            clipId: c.id,
            instrument: "",
            label: qc.text,
            text: qc.text,
            detail: "",
            color: "#22d3ee",
            timelineStartSec: qc.timelineStartSec,
            timelineEndSec: qc.timelineEndSec,
            durationSec: qc.durationSec,
            timecode: `${fmtTc(qc.timelineStartSec, fps)} ~ ${fmtTc(qc.timelineEndSec, fps)}`,
            srcStartSec: qc.srcStartSec,
            srcEndSec: qc.srcEndSec,
            audioPath: c.path || "",
          });
        }
      }
      const rawInst = (Array.isArray(c.instrumentCues) && c.instrumentCues.length)
        ? c.instrumentCues
        : (ap && Array.isArray(ap.instrumentCues) ? ap.instrumentCues : []);
      if (rawInst.length) {
        for (const ic of projectClipInstrumentsToTimeline(c, rawInst)) {
          instruments.push({
            refType: "instrument",
            id: ic.id,
            clipId: c.id,
            instrument: ic.instrument,
            label: ic.label,
            text: ic.label,
            detail: ic.detail,
            color: ic.color,
            timelineStartSec: ic.timelineStartSec,
            timelineEndSec: ic.timelineEndSec,
            durationSec: ic.durationSec,
            timecode: `${fmtTc(ic.timelineStartSec, fps)} ~ ${fmtTc(ic.timelineEndSec, fps)}`,
            srcStartSec: ic.srcStartSec,
            srcEndSec: ic.srcEndSec,
            audioPath: ic.audioPath || c.path || "",
          });
        }
      }
    }

    lyrics.sort((a, b) => a.timelineStartSec - b.timelineStartSec || a.timelineEndSec - b.timelineEndSec);
    instruments.sort((a, b) => a.timelineStartSec - b.timelineStartSec || a.timelineEndSec - b.timelineEndSec);
    lyrics.forEach((it, i) => {
      it.index = i + 1;
      it.token = formatAudioRefToken("lyric", it.index, it.text);
    });
    instruments.forEach((it, i) => {
      it.index = i + 1;
      it.token = formatAudioRefToken("instrument", it.index, it.label);
    });
    const hasRange = range && Number.isFinite(Number(range.startSec)) && Number.isFinite(Number(range.endSec)) && Number(range.endSec) > Number(range.startSec);
    if (hasRange) {
      const rs = Number(range.startSec);
      const re = Number(range.endSec);
      const overlaps = (it) => (Number(it.timelineStartSec) || 0) < re - 0.005 && (Number(it.timelineEndSec) || 0) > rs + 0.005;
      const fLyrics = lyrics.filter(overlaps);
      const fInst = instruments.filter(overlaps);
      return { lyrics: fLyrics, instruments: fInst, all: fLyrics.concat(fInst) };
    }
    return { lyrics, instruments, all: lyrics.concat(instruments) };
  }

  function resolveNoteAudioRefs(text, timeline, chapter, work, range) {
    const src = String(text || "");
    if (!src.includes("@")) return [];
    const re = /@(词|歌词|乐|乐器)(?:#(\d+))?「([^」\n]+)」/g;
    const hasRange = range && Number.isFinite(Number(range.startSec)) && Number.isFinite(Number(range.endSec)) && Number(range.endSec) > Number(range.startSec);
    const cat = collectTimelineAudioRefItems(timeline, chapter, work, hasRange ? range : undefined);
    const fullCat = hasRange ? collectTimelineAudioRefItems(timeline, chapter, work) : cat;
    const out = [];
    const matchInPool = (pool, idxNum, body, refType) => {
      let hit = null;
      if (idxNum > 0) {
        const byIdx = pool.find((x) => x.index === idxNum);
        if (byIdx && (byIdx.label.includes(body) || body.includes(byIdx.label.slice(0, 8)) || !body)) {
          hit = byIdx;
        }
      }
      if (!hit && body) {
        hit = pool.find((x) => x.label === body || x.text === body)
          || pool.find((x) => x.label.includes(body) || body.includes(x.label))
          || (refType === "instrument" ? pool.find((x) => x.instrument && body.includes(x.instrument)) : null);
      }
      if (!hit && idxNum > 0) {
        hit = pool.find((x) => x.index === idxNum) || null;
      }
      return hit;
    };
    let m;
    while ((m = re.exec(src)) !== null) {
      const token = m[0];
      const prefix = m[1];
      const idxNum = m[2] ? Number(m[2]) : 0;
      const body = String(m[3] || "").trim();
      const refType = (prefix === "乐" || prefix === "乐器") ? "instrument" : "lyric";
      const pool = refType === "instrument" ? cat.instruments : cat.lyrics;
      const hit = matchInPool(pool, idxNum, body, refType);
      if (hit) {
        out.push({
          token,
          startOffset: m.index,
          endOffset: m.index + token.length,
          refType,
          index: hit.index,
          id: hit.id,
          clipId: hit.clipId,
          instrument: hit.instrument || "",
          label: hit.label,
          text: hit.text,
          detail: hit.detail || "",
          timelineStartSec: hit.timelineStartSec,
          timelineEndSec: hit.timelineEndSec,
          durationSec: hit.durationSec,
          timecode: hit.timecode,
          srcStartSec: hit.srcStartSec,
          srcEndSec: hit.srcEndSec,
          audioPath: hit.audioPath || "",
          color: hit.color,
          resolved: true,
        });
      } else {
        const fullPool = refType === "instrument" ? fullCat.instruments : fullCat.lyrics;
        const outOfRange = hasRange && !!matchInPool(fullPool, idxNum, body, refType);
        out.push({
          token,
          startOffset: m.index,
          endOffset: m.index + token.length,
          refType,
          index: idxNum || 0,
          id: "",
          clipId: "",
          instrument: "",
          label: body,
          text: body,
          detail: "",
          timelineStartSec: 0,
          timelineEndSec: 0,
          durationSec: 0,
          timecode: "",
          srcStartSec: 0,
          srcEndSec: 0,
          audioPath: "",
          color: refType === "instrument" ? "#f5b82e" : "#22d3ee",
          resolved: false,
          outOfRange,
        });
      }
    }
    return out;
  }

  function expandNoteTextForAi(text, refs) {
    const src = String(text || "");
    const list = Array.isArray(refs) ? refs.filter((r) => r && r.resolved) : [];
    if (!list.length) return src;
    const sorted = list.slice().sort((a, b) => a.startOffset - b.startOffset);
    let out = "";
    let cursor = 0;
    for (const r of sorted) {
      if (r.startOffset < cursor) continue;
      out += src.slice(cursor, r.startOffset);
      const kindTag = r.refType === "instrument"
        ? ("乐器" + (r.instrument ? "·" + r.instrument : ""))
        : "歌词";
      const fullDesc = r.refType === "instrument"
        ? `${r.label}${r.detail ? " — " + r.detail : ""}`
        : r.text;
      out += `${r.token}[${kindTag} ${Number(r.timelineStartSec).toFixed(3)}s–${Number(r.timelineEndSec).toFixed(3)}s (${Number(r.durationSec).toFixed(2)}s): ${fullDesc}]`;
      cursor = r.endOffset;
    }
    out += src.slice(cursor);
    return out;
  }

  function extractTimelineNotes(chapter, work) {
    if (!chapter || !chapter.timeline) return [];
    const tl = normalizeTimeline(chapter.timeline);
    const fps = Number(tl.fps) || 24;
    const trackById = new Map((tl.tracks || []).map((t) => [t.id, t]));
    const shotsById = new Map((Array.isArray(chapter.shots) ? chapter.shots : []).filter(Boolean).map((s) => [s.id, s]));
    const videoClips = (tl.clips || []).filter((c) => {
      if (!c) return false;
      const tr = trackById.get(c.trackId);
      return tr && tr.kind === "video";
    });
    const noteClips = (tl.clips || [])
      .filter((c) => {
        if (!c) return false;
        const tr = trackById.get(c.trackId);
        return c.kind === "text" || (tr && tr.kind === "text");
      })
      .sort((a, b) => (Number(a.timelineStartSec) || 0) - (Number(b.timelineStartSec) || 0));

    return noteClips.map((c) => {
      const tr = trackById.get(c.trackId);
      const st = Math.max(0, Number(c.timelineStartSec) || 0);
      const dur = Math.max(0.05, Number(c.durationSec) || 0);
      const ed = st + dur;
      const overlappingShots = [];
      const seenShot = new Set();
      for (const vc of videoClips) {
        const vs = Math.max(0, Number(vc.timelineStartSec) || 0);
        const vd = Math.max(0.05, Number(vc.durationSec) || 0);
        const ve = vs + vd;
        const ovStart = Math.max(st, vs);
        const ovEnd = Math.min(ed, ve);
        if (ovEnd <= ovStart + 0.005) continue;
        const shot = vc.fromShotId ? shotsById.get(vc.fromShotId) : null;
        const key = shot ? shot.id : vc.id;
        if (seenShot.has(key)) continue;
        seenShot.add(key);
        const subHits = [];
        if (shot && Array.isArray(shot.subShots) && shot.subShots.length) {
          const spd = normalizeSpeed(vc.speed);
          const subTl = computeSubShotTimeline(shot);
          (subTl.spans || []).forEach((sp, idx) => {
            const ss = shot.subShots[idx];
            if (!ss || !sp) return;
            const sAbs = vs + (Number(sp.startSec) || 0) / spd;
            const eAbs = vs + (Number(sp.endSec) || 0) / spd;
            if (Math.min(ed, eAbs) > Math.max(st, sAbs) + 0.005) {
              subHits.push({
                id: ss.id || "",
                order: idx + 1,
                title: ss.title || "",
                startSec: round3(sAbs),
                endSec: round3(eAbs),
              });
            }
          });
        }
        overlappingShots.push({
          clipId: vc.id,
          shotId: shot ? shot.id : (vc.fromShotId || ""),
          code: shot ? (shot.code || "") : "",
          title: (shot && shot.title) || vc.label || "",
          overlapStartSec: round3(ovStart),
          overlapEndSec: round3(ovEnd),
          subShots: subHits,
        });
      }
      const contentStr = String(c.text || c.label || "").trim();
      const audioRefs = resolveNoteAudioRefs(contentStr, tl, chapter, work, { startSec: st, endSec: ed });
      const expandedContent = expandNoteTextForAi(contentStr, audioRefs);
      return {
        id: c.id,
        trackId: c.trackId,
        trackName: (tr && tr.name) || "注释轨",
        startSec: round3(st),
        endSec: round3(ed),
        durationSec: round3(dur),
        timecode: `${fmtTc(st, fps)} ~ ${fmtTc(ed, fps)}`,
        content: contentStr,
        expandedContent,
        audioRefs,
        showInPreview: c.showInPreview !== false,
        posX: Number.isFinite(Number(c.posX)) ? Number(c.posX) : null,
        posY: Number.isFinite(Number(c.posY)) ? Number(c.posY) : null,
        overlappingShots,
      };
    });
  }

  function syncTimelineFromShots(chapter, work, _mode) {
    const ch = chapter || {};
    const look = (work && work.look) || {};
    const tl = normalizeTimeline(ch.timeline, look);
    const shots = Array.isArray(ch.shots) ? ch.shots : [];

    // 严格非破坏性 upsert：永不删除音轨音乐/注释/自定义片段，也不修改已入轨镜头
    const existingVideoShotIds = new Set(
      tl.clips
        .filter((c) => c && c.fromShotId && c.kind !== "audio" && c.kind !== "text")
        .map((c) => c.fromShotId)
    );
    const existingAudioShotIds = new Set(
      tl.clips
        .filter((c) => c && c.fromShotId && c.kind === "audio")
        .map((c) => c.fromShotId)
    );

    const targetVideoTr =
      tl.tracks.find((t) => t && t.id === "v1") ||
      tl.tracks.find((t) => t && t.kind === "video") ||
      ensureTrackExists(tl, "v1", "video");

    let cursor = 0;
    for (const c of tl.clips) {
      if (c && c.trackId === targetVideoTr.id) {
        cursor = Math.max(cursor, (Number(c.timelineStartSec) || 0) + (Number(c.durationSec) || 0));
      }
    }

    const findOrCreateFreeAudioTrack = (startSec, endSec) => {
      const isFree = (trId) => !tl.clips.some((c) => {
        if (!c || c.trackId !== trId) return false;
        const cs = Math.max(0, Number(c.timelineStartSec) || 0);
        const ce = cs + Math.max(0.05, Number(c.durationSec) || 0);
        return startSec < ce - 0.005 && endSec > cs + 0.005;
      });
      const audioTracks = tl.tracks.filter((t) => t && t.kind === "audio" && !t.locked);
      const free = audioTracks.find((t) => isFree(t.id));
      if (free) return free;
      const addRes = applyTimelineOp(tl, { type: "add_track", kind: "audio", position: "bottom" });
      if (addRes && addRes.ok && addRes.track) {
        tl.tracks = addRes.timeline.tracks;
        return addRes.track;
      }
      return ensureTrackExists(tl, "a1", "audio");
    };

    for (const sh of shots) {
      if (!sh || !sh.id || existingVideoShotIds.has(sh.id)) continue;
      const take = selectedTakeOf(sh);
      const hasVideo = !!(take && take.path && !/\.(png|jpe?g|webp|bmp|gif|avif|svg)$/i.test(take.path));
      const mediaPath = hasVideo ? take.path : "";
      const subTotal = !hasVideo ? computeSubShotTimeline(sh).totalDurationSec : 0;
      const dur = Math.max(0.5, Number(hasVideo ? sh.durationSec : (subTotal || sh.durationSec)) || 4);
      tl.clips.push({
        id: uid("clip"),
        trackId: targetVideoTr.id,
        fromShotId: sh.id,
        kind: "video",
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
      existingVideoShotIds.add(sh.id);

      const dlg = sh.dialogue || {};
      if (dlg.audioPath && !existingAudioShotIds.has(sh.id)) {
        const aDur = Math.min(dur, Math.max(0.5, Number(dlg.durationSec) || dur));
        const aTr = findOrCreateFreeAudioTrack(cursor, cursor + aDur);
        tl.clips.push({
          id: uid("clip"),
          trackId: aTr.id,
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
        existingAudioShotIds.add(sh.id);
      }
      cursor = round3(cursor + dur);
    }

    tl.clips.sort((a, b) => a.timelineStartSec - b.timelineStartSec);
    return tl;
  }

  function upsertShotVideoClipOnTimeline(chapter, shot, work, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    if (!chapter || !shot || !shot.id) {
      return { ok: false, action: "skipped", reason: "invalid_args" };
    }
    const tk = o.take || selectedTakeOf(shot);
    const vPath = String(o.videoPath || (tk && tk.path) || "").trim();
    if (!vPath || /\.(png|jpe?g|webp|bmp|gif|avif|svg)$/i.test(vPath)) {
      return { ok: false, action: "skipped", reason: "not_video" };
    }
    const actualDur = Math.max(0.1, round3(Number(o.durationSec) || Number(tk && tk.durationSec) || Number(shot.durationSec) || 4));
    const tl = normalizeTimeline(chapter.timeline, work && work.look);
    const targetTr = ensureTrackExists(tl, o.trackId || "v1", "video");
    const defaultLabel = shot.title ? `${shot.code} · ${shot.title}` : (shot.code || "片段");

    const linked = tl.clips
      .filter((c) => c && c.fromShotId === shot.id && c.kind !== "audio" && c.kind !== "text")
      .sort((a, b) => (Number(a.timelineStartSec) || 0) - (Number(b.timelineStartSec) || 0));

    if (linked.length === 1) {
      const c = linked[0];
      const prevHadVideo = hasBoundedSourceMedia(c);
      const prevSrcDur = Number(c.sourceDurationSec) || 0;
      const spd = normalizeSpeed(c.speed);
      const prevMaxDur = prevSrcDur > 0 ? (prevSrcDur - Math.max(0, Number(c.sourceInSec) || 0)) / spd : 0;
      const wasUntrimmed = prevSrcDur > 0 && Math.abs((Number(c.durationSec) || 0) - prevMaxDur) <= 0.15;

      const curStart = Number(c.timelineStartSec) || 0;
      let nextStart = Infinity;
      for (const other of tl.clips) {
        if (!other || other.id === c.id || other.trackId !== c.trackId) continue;
        const oStart = Number(other.timelineStartSec) || 0;
        if (oStart >= curStart + 0.005 && oStart < nextStart) nextStart = oStart;
      }
      const maxGapDur = Number.isFinite(nextStart) ? Math.max(0.1, round3(nextStart - curStart)) : Infinity;

      const prevPath = String(c.path || "");
      c.kind = "video";
      c.path = vPath;
      c.sourceDurationSec = actualDur;
      if (!c.label || c.label === shot.code) c.label = defaultLabel;
      if (tk && tk.postProcess && typeof tk.postProcess === "object") {
        if (!c.originalPath && prevHadVideo && prevPath && prevPath !== vPath) c.originalPath = prevPath;
        if (Number(tk.postProcess.cumulativeUpscaleFactor) > 1) {
          c.upscaleFactor = round2(Number(tk.postProcess.cumulativeUpscaleFactor));
          c.upscaleCount = Math.max(1, Number(c.upscaleCount) || 1);
        } else if (Number(tk.postProcess.scale) > 1 && tk.stage && String(tk.stage).includes("upscaled")) {
          c.upscaleFactor = round2(Number(tk.postProcess.scale));
          c.upscaleCount = Math.max(1, Number(c.upscaleCount) || 1);
        }
        if (Number(tk.postProcess.toFps) > 0) c.fps = Math.round(Number(tk.postProcess.toFps));
        else if (Number(tk.postProcess.fps) > 0) c.fps = Math.round(Number(tk.postProcess.fps));
      }

      if (!prevHadVideo || wasUntrimmed) {
        c.sourceInSec = 0;
        const desiredDur = round3(Math.max(0.1, actualDur / spd));
        c.durationSec = round3(Math.max(0.1, Math.min(desiredDur, maxGapDur)));
        c.sourceOutSec = round3(Math.min(actualDur, c.sourceInSec + c.durationSec * spd));
      } else {
        c.sourceInSec = round3(Math.max(0, Math.min(Math.max(0, actualDur - 0.1), Number(c.sourceInSec) || 0)));
        const maxBySrc = round3(Math.max(0.1, (actualDur - c.sourceInSec) / spd));
        c.durationSec = round3(Math.max(0.1, Math.min(Number(c.durationSec) || maxBySrc, maxBySrc, maxGapDur)));
        c.sourceOutSec = round3(Math.min(actualDur, c.sourceInSec + c.durationSec * spd));
      }
      chapter.timeline = tl;
      return { ok: true, action: "updated", timeline: tl, clip: c, updatedCount: 1 };
    }

    if (linked.length > 1) {
      for (const c of linked) {
        const spd = normalizeSpeed(c.speed);
        c.kind = "video";
        c.path = vPath;
        c.sourceDurationSec = actualDur;
        c.sourceInSec = round3(Math.max(0, Math.min(Math.max(0, actualDur - 0.1), Number(c.sourceInSec) || 0)));
        const maxBySrc = round3(Math.max(0.1, (actualDur - c.sourceInSec) / spd));
        c.durationSec = round3(Math.max(0.1, Math.min(Number(c.durationSec) || maxBySrc, maxBySrc)));
        c.sourceOutSec = round3(Math.min(actualDur, c.sourceInSec + c.durationSec * spd));
      }
      chapter.timeline = tl;
      return { ok: true, action: "updated", timeline: tl, clip: linked[0], updatedCount: linked.length };
    }

    if (o.onlyUpdateIfPresent === true) {
      return { ok: true, action: "skipped", timeline: tl, clip: null };
    }

    const plannedDur = (s) => Math.max(0.5, Number(s && s.durationSec) || (s && computeSubShotTimeline(s).totalDurationSec) || 4);
    const hasAudioClips = tl.clips.some((c) => c && c.kind === "audio");
    const placedByShot = new Map();
    for (const c of tl.clips) {
      if (!c || c.trackId !== targetTr.id || !c.fromShotId) continue;
      const st = Math.max(0, Number(c.timelineStartSec) || 0);
      const ed = st + Math.max(0.1, Number(c.durationSec) || 0);
      const prev = placedByShot.get(c.fromShotId);
      if (!prev) placedByShot.set(c.fromShotId, { start: st, end: ed });
      else {
        prev.start = Math.min(prev.start, st);
        prev.end = Math.max(prev.end, ed);
      }
    }

    const shots = Array.isArray(chapter.shots) ? chapter.shots : [];
    const shotIdx = shots.findIndex((s) => s && s.id === shot.id);
    let prevIdx = -1;
    let nextIdx = -1;
    if (shotIdx >= 0) {
      for (let i = shotIdx - 1; i >= 0; i--) {
        if (shots[i] && placedByShot.has(shots[i].id)) { prevIdx = i; break; }
      }
      for (let i = shotIdx + 1; i < shots.length; i++) {
        if (shots[i] && placedByShot.has(shots[i].id)) { nextIdx = i; break; }
      }
    }

    let desiredStart = 0;
    if (prevIdx >= 0) {
      let gapBetween = 0;
      for (let k = prevIdx + 1; k < shotIdx; k++) gapBetween += plannedDur(shots[k]);
      const prevEnd = placedByShot.get(shots[prevIdx].id).end;
      desiredStart = (gapBetween === 0 || (!hasAudioClips && nextIdx < 0)) ? prevEnd : (prevEnd + gapBetween);
    } else if (nextIdx >= 0) {
      let gapAfter = 0;
      for (let k = shotIdx + 1; k < nextIdx; k++) gapAfter += plannedDur(shots[k]);
      const nextStart = placedByShot.get(shots[nextIdx].id).start;
      desiredStart = Math.max(0, nextStart - gapAfter - actualDur);
    } else {
      let vMaxEnd = 0;
      for (const c of tl.clips) {
        if (!c || c.trackId !== targetTr.id) continue;
        const ed = (Number(c.timelineStartSec) || 0) + Math.max(0.1, Number(c.durationSec) || 0);
        if (ed > vMaxEnd) vMaxEnd = ed;
      }
      if (vMaxEnd > 0) {
        desiredStart = vMaxEnd;
      } else if (hasAudioClips && shotIdx > 0) {
        let prefix = 0;
        for (let k = 0; k < shotIdx; k++) prefix += plannedDur(shots[k]);
        desiredStart = prefix;
      } else {
        desiredStart = 0;
      }
    }

    const res = applyTimelineOp(tl, {
      type: "add_clip",
      trackId: targetTr.id,
      fromShotId: shot.id,
      kind: "video",
      label: defaultLabel,
      path: vPath,
      timelineStartSec: round3(desiredStart),
      sourceInSec: 0,
      sourceOutSec: actualDur,
      durationSec: actualDur,
      sourceDurationSec: actualDur,
      speed: 1,
      volume: 1,
      muted: false,
    });
    if (!res || !res.ok) {
      return { ok: false, action: "skipped", error: (res && res.error) || "add_clip_failed" };
    }
    res.timeline.clips.sort((a, b) => (Number(a.timelineStartSec) || 0) - (Number(b.timelineStartSec) || 0));
    chapter.timeline = res.timeline;
    return { ok: true, action: "inserted", timeline: res.timeline, clip: res.clip };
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

  function sliceTimelineRange(timeline, startSec, endSec) {
    const tl = clone(timeline || { tracks: [], clips: [] });
    if (!Array.isArray(tl.clips)) tl.clips = [];
    const s = Math.max(0, Number(startSec) || 0);
    const rawEnd = endSec === undefined || endSec === null || endSec === "" ? NaN : Number(endSec);
    const hasEnd = Number.isFinite(rawEnd) && rawEnd > 0;
    if (s <= 0 && !hasEnd) return tl;
    const total = timelineDurationSec(tl);
    const e = hasEnd ? rawEnd : Math.max(s, total);
    if (e <= s) {
      tl.clips = [];
      return tl;
    }
    const nextClips = [];
    for (const c of tl.clips) {
      if (!c) continue;
      const cs = Math.max(0, Number(c.timelineStartSec) || 0);
      const cd = Math.max(0.05, Number(c.durationSec) || 0);
      const ce = cs + cd;
      const newStart = Math.max(cs, s);
      const newEnd = Math.min(ce, e);
      if (newEnd <= newStart + 0.001) continue;
      const deltaIn = newStart - cs;
      const deltaOut = ce - newEnd;
      const speed = normalizeSpeed(c.speed);
      const next = Object.assign({}, c);
      next.timelineStartSec = round3(newStart - s);
      next.durationSec = round3(Math.max(0.05, newEnd - newStart));
      next.sourceInSec = round3((Number(c.sourceInSec) || 0) + deltaIn * speed);
      const rawFi = Math.max(0, Number(c.fadeInSec) || 0);
      const rawFo = Math.max(0, Number(c.fadeOutSec) || 0);
      next.fadeInSec = deltaIn > 0.001 ? 0 : round3(Math.min(rawFi, next.durationSec));
      next.fadeOutSec = deltaOut > 0.001 ? 0 : round3(Math.min(rawFo, next.durationSec));
      if (next.fadeInSec + next.fadeOutSec > next.durationSec) {
        next.fadeOutSec = round3(Math.max(0, next.durationSec - next.fadeInSec));
      }
      nextClips.push(next);
    }
    nextClips.sort((a, b) => (Number(a.timelineStartSec) || 0) - (Number(b.timelineStartSec) || 0));
    tl.clips = nextClips;
    return tl;
  }

  function computeSnapTime(timeline, rawSec, pxPerSec, excludeClipIdOrSet, playheadSec, snapPx, extraOpts) {
    const raw = Math.max(0, Number(rawSec) || 0);
    const zoom = Math.max(0.2, Number(pxPerSec) || 60);
    const threshold = (Number(snapPx) > 0 ? Number(snapPx) : 8) / zoom;
    const ex = normalizeExcludeSet(excludeClipIdOrSet);
    const candidates = [{ sec: 0, prio: 3 }];
    if (Number.isFinite(Number(playheadSec))) {
      candidates.push({ sec: Math.max(0, Number(playheadSec)), prio: 1 });
    }
    for (const c of (timeline && timeline.clips) || []) {
      if (!c || ex.has(c.id)) continue;
      const st = Math.max(0, Number(c.timelineStartSec) || 0);
      const ed = st + Math.max(0.05, Number(c.durationSec) || 0);
      candidates.push({ sec: st, prio: 2 }, { sec: ed, prio: 2 });
    }
    const eo = extraOpts && typeof extraOpts === "object" ? extraOpts : null;
    if (eo) {
      if (Array.isArray(eo.markers)) {
        for (const m of eo.markers) {
          if (m && Number.isFinite(Number(m.timeSec))) candidates.push({ sec: Math.max(0, Number(m.timeSec)), prio: 2.2 });
        }
      }
      if (Array.isArray(eo.sections)) {
        for (const s of eo.sections) {
          if (!s) continue;
          if (Number.isFinite(Number(s.startSec))) candidates.push({ sec: Math.max(0, Number(s.startSec)), prio: 2.2 });
          if (Number.isFinite(Number(s.endSec))) candidates.push({ sec: Math.max(0, Number(s.endSec)), prio: 2.2 });
        }
      }
      if (eo.beatSnap && eo.beatCfg) {
        const beats = computeBeatTimesInRange(eo.beatCfg, Math.max(0, raw - threshold - 1), raw + threshold + 1, eo.beatSubdiv || 1);
        for (const b of beats) candidates.push({ sec: b.timeSec, prio: b.isDownbeat ? 2.1 : 2.5 });
      }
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

  function hasBoundedSourceMedia(clip) {
    if (!clip) return false;
    if (clip.kind === "audio") return true;
    if (clip.kind === "video") {
      const p = String(clip.path || "").trim();
      return !!p && !/\.(png|jpe?g|webp|bmp|gif|avif|svg)$/i.test(p);
    }
    return false;
  }

  function maxMediaDurationSec(clip) {
    if (!hasBoundedSourceMedia(clip)) return Infinity;
    const srcDur = Number(clip.sourceDurationSec);
    if (!(srcDur > 0)) return Infinity;
    const srcIn = Math.max(0, Number(clip.sourceInSec) || 0);
    const spd = normalizeSpeed(clip.speed);
    return round3(Math.max(0.1, (srcDur - srcIn) / spd));
  }

  function normalizeVolumeKeyframes(kfs, maxDur) {
    if (!Array.isArray(kfs) || !kfs.length) return [];
    const cap = Math.max(0.05, Number(maxDur) || 0.05);
    const cleaned = [];
    for (const k of kfs) {
      if (!k || typeof k !== "object") continue;
      const t = Number(k.t);
      const v = Number(k.v);
      if (!Number.isFinite(t) || !Number.isFinite(v)) continue;
      cleaned.push({
        id: String(k.id || uid("vkf")),
        t: round3(Math.max(0, Math.min(cap, t))),
        v: round2(Math.max(0, Math.min(2.0, v))),
      });
    }
    cleaned.sort((a, b) => a.t - b.t);
    const out = [];
    for (const item of cleaned) {
      if (out.length && Math.abs(item.t - out[out.length - 1].t) < 0.015) {
        out[out.length - 1] = item;
      } else {
        out.push(item);
      }
    }
    return out;
  }

  function clampClipFades(c, rawIn, rawOut) {
    if (!c) return;
    const dur = Math.max(0.05, Number(c.durationSec) || 0.05);
    let fIn = rawIn !== undefined ? Math.max(0, Number(rawIn) || 0) : Math.max(0, Number(c.fadeInSec) || 0);
    let fOut = rawOut !== undefined ? Math.max(0, Number(rawOut) || 0) : Math.max(0, Number(c.fadeOutSec) || 0);
    if (fIn + fOut > dur) {
      const sum = fIn + fOut;
      if (sum > 0) {
        fIn = (fIn / sum) * dur;
        fOut = (fOut / sum) * dur;
      }
    }
    fIn = round2(Math.max(0, fIn));
    fOut = round2(Math.max(0, fOut));
    if (fIn > 0) c.fadeInSec = fIn;
    else delete c.fadeInSec;
    if (fOut > 0) c.fadeOutSec = fOut;
    else delete c.fadeOutSec;
  }

  function evaluateClipFadeOpacity(clip, localSec) {
    if (!clip) return 1;
    const dur = Math.max(0.05, Number(clip.durationSec) || 0.05);
    const fIn = Math.max(0, Math.min(dur, Number(clip.fadeInSec) || 0));
    const fOut = Math.max(0, Math.min(dur, Number(clip.fadeOutSec) || 0));
    if (fIn <= 0.005 && fOut <= 0.005) return 1;
    const t = Math.max(0, Math.min(dur, Number(localSec) || 0));
    const aIn = fIn > 0.005 ? Math.min(1, t / fIn) : 1;
    const aOut = fOut > 0.005 ? Math.min(1, (dur - t) / fOut) : 1;
    return Math.max(0, Math.min(1, Math.min(aIn, aOut)));
  }

  function evaluateClipVolumeAt(clip, localSec) {
    const rawBase = Number(clip && clip.volume);
    const base = Number.isFinite(rawBase) ? Math.max(0, Math.min(2.0, rawBase)) : 1;
    const kfs = clip && Array.isArray(clip.volumeKeyframes) ? clip.volumeKeyframes : null;
    if (!kfs || !kfs.length) return base;
    const valid = kfs
      .filter((k) => k && Number.isFinite(Number(k.t)) && Number.isFinite(Number(k.v)))
      .map((k) => ({ t: Math.max(0, Number(k.t)), v: Math.max(0, Math.min(2.0, Number(k.v))) }))
      .sort((a, b) => a.t - b.t);
    if (!valid.length) return base;
    const t = Math.max(0, Number(localSec) || 0);
    if (valid.length === 1 || t <= valid[0].t) return valid[0].v;
    const last = valid[valid.length - 1];
    if (t >= last.t) return last.v;
    for (let i = 0; i < valid.length - 1; i++) {
      const a = valid[i];
      const b = valid[i + 1];
      if (t >= a.t && t <= b.t) {
        const dt = b.t - a.t;
        if (dt <= 0.0005) return b.v;
        const frac = (t - a.t) / dt;
        return Math.max(0, Math.min(2.0, a.v + (b.v - a.v) * frac));
      }
    }
    return base;
  }

  function normalizeVideoPostMeta(raw) {
    const r = raw && typeof raw === "object" ? raw : {};
    const opK = String(r.opKind || "").toLowerCase();
    const legacyScale = (Number(r.scale) > 1 && (!opK || opK.includes("upscale"))) ? Number(r.scale) : 0;
    const legacyMult = (Number(r.multiplier) > 1 && (!opK || opK.includes("interp"))) ? Number(r.multiplier) : 0;
    const upCntRaw = Math.max(0, Math.round(Number(r.upscaleCount) || 0));
    const upFacRaw = Number(r.upscaleFactor) || Number(r.cumulativeUpscaleFactor) || legacyScale || 0;
    const ipCntRaw = Math.max(0, Math.round(Number(r.interpCount) || 0));
    const ipMulRaw = Number(r.interpMultiplier) || legacyMult || 0;
    const fpsRaw = Number(r.fps) || Number(r.toFps) || 0;
    const upscaleCount = upCntRaw > 0 ? upCntRaw : (upFacRaw > 1 ? 1 : 0);
    const upscaleFactor = upFacRaw > 1 ? round2(upFacRaw) : (upscaleCount > 0 ? 2 : 1);
    const interpCount = ipCntRaw > 0 ? ipCntRaw : (ipMulRaw > 1 ? 1 : 0);
    const interpMultiplier = ipMulRaw > 1 ? round2(ipMulRaw) : (interpCount > 0 ? 2 : 1);
    return {
      originalPath: String(r.originalPath || "").trim(),
      upscaleCount,
      upscaleFactor,
      interpCount,
      interpMultiplier,
      fps: fpsRaw > 0 ? Math.round(fpsRaw) : 0,
      width: Number(r.width) > 0 ? Math.round(Number(r.width)) : 0,
      height: Number(r.height) > 0 ? Math.round(Number(r.height)) : 0,
      history: Array.isArray(r.history) ? clone(r.history).slice(-20) : [],
    };
  }

  function computeVideoPostMeta(prevRaw, opKind, opts) {
    const prev = normalizeVideoPostMeta(prevRaw);
    const o = opts && typeof opts === "object" ? opts : {};
    const mode = opKind === "interp" ? "interp" : "upscale";
    const fromPath = String(o.fromPath || "").trim();
    const outPath = String(o.outPath || o.toPath || fromPath).trim();
    const next = clone(prev);
    if (!next.originalPath && fromPath) next.originalPath = fromPath;
    if (Number(o.width) > 0) next.width = Math.round(Number(o.width));
    if (Number(o.height) > 0) next.height = Math.round(Number(o.height));
    const entry = {
      id: uid("vpp"),
      opKind: mode,
      at: nowIso(),
      useCloud: !!o.useCloud,
      fromPath,
      toPath: outPath,
      width: next.width,
      height: next.height,
    };
    if (mode === "upscale") {
      const stepScale = Number(o.scale) === 4 ? 4 : 2;
      next.upscaleCount = prev.upscaleCount + 1;
      next.upscaleFactor = round2((prev.upscaleFactor > 1 ? prev.upscaleFactor : 1) * stepScale);
      entry.scale = stepScale;
      entry.targetLongSide = Number(o.targetLongSide) || 0;
      entry.upscaleModel = String(o.upscaleModel || "");
      entry.cumulativeUpscaleFactor = next.upscaleFactor;
    } else {
      const mult = Math.max(2, Math.min(4, Math.round(Number(o.multiplier) || 2)));
      const baseFps = prev.fps > 0
        ? prev.fps
        : (Number(o.srcFps) > 0 ? Number(o.srcFps) : (Number(o.defaultFps) > 0 ? Number(o.defaultFps) : 24));
      const probedOut = Number(o.outFps) > 0 ? Number(o.outFps) : 0;
      const nextFps = probedOut > baseFps * 1.1 ? Math.round(probedOut) : Math.round(baseFps * mult);
      next.interpCount = prev.interpCount + 1;
      next.interpMultiplier = round2((prev.interpMultiplier > 1 ? prev.interpMultiplier : 1) * mult);
      next.fps = nextFps;
      entry.multiplier = mult;
      entry.fromFps = Math.round(baseFps);
      entry.toFps = nextFps;
    }
    next.history = (Array.isArray(next.history) ? next.history : []).concat([entry]).slice(-20);
    return next;
  }

  function videoPostMetaOfEntry(ent) {
    if (!ent || typeof ent !== "object") return normalizeVideoPostMeta(null);
    const a = ent.asset || {};
    if (a.videoPostMeta && typeof a.videoPostMeta === "object") {
      return normalizeVideoPostMeta(a.videoPostMeta);
    }
    if (ent.postProcess && typeof ent.postProcess === "object") {
      return normalizeVideoPostMeta(ent.postProcess);
    }
    const stage = String(ent.takeStage || a.takeStage || "").toLowerCase();
    const fallback = {
      upscaleCount: stage.includes("upscaled") ? 1 : 0,
      upscaleFactor: stage.includes("upscaled") ? 2 : 1,
      interpCount: stage.includes("interp") ? 1 : 0,
      interpMultiplier: stage.includes("interp") ? 2 : 1,
    };
    return normalizeVideoPostMeta(fallback);
  }

  function replaceVideoInWorkTimelines(work, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const newPath = String(o.newPath || "").trim();
    if (!work || !Array.isArray(work.chapters) || !newPath) {
      return { replacedClipCount: 0, affectedChapterIds: [], clips: [] };
    }
    const normP = (p) => String(p || "").replace(/\\/g, "/").toLowerCase().trim();
    const oldNorm = normP(o.oldPath);
    const shotId = String(o.shotId || "").trim();
    const pm = o.postMeta && typeof o.postMeta === "object" ? normalizeVideoPostMeta(o.postMeta) : null;
    const dur = Number(o.durationSec) > 0 ? round3(Number(o.durationSec)) : 0;
    let replacedClipCount = 0;
    const affectedChapterIds = [];
    const clipsOut = [];
    for (const ch of work.chapters) {
      if (!ch || !ch.timeline || !Array.isArray(ch.timeline.clips)) continue;
      let chHit = false;
      for (const c of ch.timeline.clips) {
        if (!c || c.kind !== "video") continue;
        const cNorm = normP(c.path);
        const matchPath = !!(oldNorm && cNorm && cNorm === oldNorm);
        const matchShot = !!(shotId && c.fromShotId === shotId && (!cNorm || cNorm === oldNorm));
        if (!matchPath && !matchShot) continue;
        const prevPath = String(c.path || "");
        c.path = newPath;
        if (!c.originalPath) c.originalPath = (pm && pm.originalPath) || prevPath || newPath;
        if (dur > 0) {
          c.sourceDurationSec = dur;
          const spd = normalizeSpeed(c.speed);
          const maxDur = Math.max(0.1, (dur - (Number(c.sourceInSec) || 0)) / spd);
          c.sourceOutSec = round3(Math.min(dur, (Number(c.sourceInSec) || 0) + Math.min(Number(c.durationSec) || maxDur, maxDur) * spd));
        }
        if (pm) {
          if (pm.upscaleFactor > 1) c.upscaleFactor = pm.upscaleFactor;
          if (pm.upscaleCount > 0) c.upscaleCount = pm.upscaleCount;
          if (pm.interpCount > 0) c.interpCount = pm.interpCount;
          if (pm.interpMultiplier > 1) c.interpMultiplier = pm.interpMultiplier;
          if (pm.fps > 0) c.fps = pm.fps;
          if (pm.width > 0) c.width = pm.width;
          if (pm.height > 0) c.height = pm.height;
          if (Array.isArray(pm.history) && pm.history.length) {
            c.postProcessHistory = clone(pm.history);
          }
        }
        replacedClipCount++;
        chHit = true;
        clipsOut.push({ chapterId: ch.id, clipId: c.id, label: c.label || c.id });
      }
      if (chHit) affectedChapterIds.push(ch.id);
    }
    return { replacedClipCount, affectedChapterIds, clips: clipsOut };
  }

  function normVidVerPath(p) {
    return String(p || "").replace(/\\/g, "/").toLowerCase().trim();
  }

  function buildVidVerLabel({ isOriginal, isFix, upscaleFactor, upscaleCount, fps, interpCount, suffix }) {
    const parts = [];
    if (upscaleCount > 0 || upscaleFactor > 1) {
      const f = Number(upscaleFactor) > 1 ? Number(upscaleFactor) : 2;
      parts.push(`超分 ${f}x`);
    }
    if (interpCount > 0) {
      parts.push(Number(fps) > 0 ? `补帧 ${Math.round(Number(fps))}fps` : "补帧");
    }
    if (parts.length) {
      if (Number(fps) > 0 && interpCount <= 0) parts.push(`${Math.round(Number(fps))}fps`);
      return parts.join(" · ");
    }
    if (isFix) {
      const sx = String(suffix || "").trim();
      return sx && sx !== "fix" && !/^修复/.test(sx) ? `修复 (${sx})` : (sx && /^修复/.test(sx) ? sx : "修复 (fix)");
    }
    if (isOriginal) return suffix ? `原版 (${suffix})` : "原版";
    return suffix ? `Take ${suffix}` : "原版";
  }

  function finalizeVideoVersionList(rawMap, preferredCurrentPath) {
    const curNorm = normVidVerPath(preferredCurrentPath);
    const items = Array.from(rawMap.values()).filter((v) => v && v.path);
    items.sort((a, b) => {
      if (a.isHd !== b.isHd) return a.isHd ? -1 : 1;
      if (a.isHd && b.isHd) {
        const sa = (Number(a.upscaleCount) || 0) + (Number(a.interpCount) || 0);
        const sb = (Number(b.upscaleCount) || 0) + (Number(b.interpCount) || 0);
        if (sa !== sb) return sb - sa;
        if ((Number(a.upscaleFactor) || 1) !== (Number(b.upscaleFactor) || 1)) {
          return (Number(b.upscaleFactor) || 1) - (Number(a.upscaleFactor) || 1);
        }
        if ((Number(a.fps) || 0) !== (Number(b.fps) || 0)) {
          return (Number(b.fps) || 0) - (Number(a.fps) || 0);
        }
        return (Number(b._order) || 0) - (Number(a._order) || 0);
      }
      const aCur = !!(curNorm && normVidVerPath(a.path) === curNorm);
      const bCur = !!(curNorm && normVidVerPath(b.path) === curNorm);
      // Keep original before un-adopted fix candidates; adopted fix floats above original
      if (a.isFix !== b.isFix) {
        if (a.isFix && aCur) return -1;
        if (b.isFix && bCur) return 1;
        return a.isFix ? 1 : -1;
      }
      if (a.isFix && b.isFix) return (Number(b._order) || 0) - (Number(a._order) || 0);
      if (a.isOriginal !== b.isOriginal) return a.isOriginal ? 1 : -1;
      return (Number(b._order) || 0) - (Number(a._order) || 0);
    });
    let markedLatestHd = false;
    return items.map((it) => {
      const isLatestHd = !!(it.isHd && !markedLatestHd);
      if (isLatestHd) markedLatestHd = true;
      const out = {
        path: it.path,
        label: buildVidVerLabel(it),
        isHd: !!it.isHd,
        isFix: !!it.isFix,
        isLatestHd,
        isOriginal: !!it.isOriginal,
        isCurrent: !!(curNorm && normVidVerPath(it.path) === curNorm),
        takeId: it.takeId || "",
        suffix: it.suffix || "",
        stage: it.stage || "",
        upscaleFactor: Number(it.upscaleFactor) || (it.isHd && it.upscaleCount > 0 ? 2 : 1),
        upscaleCount: Number(it.upscaleCount) || 0,
        interpCount: Number(it.interpCount) || 0,
        interpMultiplier: Number(it.interpMultiplier) || 1,
        fps: Number(it.fps) || 0,
        width: Number(it.width) || 0,
        height: Number(it.height) || 0,
      };
      return out;
    });
  }

  function upsertVidVer(map, rawPath, info, seqRef) {
    const p = String(rawPath || "").trim();
    const key = normVidVerPath(p);
    if (!key) return;
    seqRef.n += 1;
    const prev = map.get(key);
    const stageStr = String((info && info.stage) || "").toLowerCase();
    const suffixStr = String((info && info.suffix) || "").trim();
    const upCount = Math.max(Number(info && info.upscaleCount) || 0, stageStr.includes("upscaled") ? 1 : 0);
    const ipCount = Math.max(Number(info && info.interpCount) || 0, stageStr.includes("interp") ? 1 : 0);
    const upFactor = Math.max(
      Number(info && info.upscaleFactor) || 1,
      stageStr.includes("4x") ? 4 : stageStr.includes("upscaled") ? 2 : 1,
    );
    const ipMult = Math.max(Number(info && info.interpMultiplier) || 1, stageStr.includes("interp") ? 2 : 1);
    const isHd = upCount > 0 || ipCount > 0 || upFactor > 1 || stageStr.includes("upscaled") || stageStr.includes("interp");
    const isFix = !isHd && (stageStr === "fix" || !!(info && info.isFix) || /^fix(?:_|$)/i.test(suffixStr));
    const isOriginal = !isHd && !isFix && !!(info && info.isOriginal);
    if (!prev) {
      map.set(key, {
        path: p,
        isHd,
        isFix,
        isOriginal,
        takeId: String((info && info.takeId) || ""),
        suffix: suffixStr,
        stage: String((info && info.stage) || ""),
        upscaleFactor: upFactor,
        upscaleCount: upCount,
        interpCount: ipCount,
        interpMultiplier: ipMult,
        fps: Math.max(0, Math.round(Number(info && info.fps) || 0)),
        width: Math.max(0, Math.round(Number(info && info.width) || 0)),
        height: Math.max(0, Math.round(Number(info && info.height) || 0)),
        _order: seqRef.n,
      });
      return;
    }
    prev.isHd = prev.isHd || isHd;
    prev.isFix = !prev.isHd && (prev.isFix || isFix);
    if (prev.isHd || prev.isFix) prev.isOriginal = false;
    else prev.isOriginal = prev.isOriginal || isOriginal;
    if (!prev.takeId && info && info.takeId) prev.takeId = String(info.takeId);
    if (!prev.suffix && suffixStr) prev.suffix = suffixStr;
    if (!prev.stage && info && info.stage) prev.stage = String(info.stage);
    prev.upscaleFactor = Math.max(prev.upscaleFactor, upFactor);
    prev.upscaleCount = Math.max(prev.upscaleCount, upCount);
    prev.interpCount = Math.max(prev.interpCount, ipCount);
    prev.interpMultiplier = Math.max(prev.interpMultiplier, ipMult);
    if (info && Number(info.fps) > 0) prev.fps = Math.max(prev.fps, Math.round(Number(info.fps)));
    if (info && Number(info.width) > 0) prev.width = Math.max(prev.width, Math.round(Number(info.width)));
    if (info && Number(info.height) > 0) prev.height = Math.max(prev.height, Math.round(Number(info.height)));
    if (isHd || isFix) prev._order = Math.max(prev._order, seqRef.n);
  }

  function mergeHistoryIntoVidVerMap(map, hist, fallbackOrigPath, seqRef) {
    if (fallbackOrigPath) {
      upsertVidVer(map, fallbackOrigPath, { isOriginal: true, stage: "raw" }, seqRef);
    }
    const list = Array.isArray(hist) ? hist : [];
    let cumUpCount = 0;
    let cumUpFactor = 1;
    let cumIpCount = 0;
    let cumIpMult = 1;
    for (let i = 0; i < list.length; i++) {
      const h = list[i];
      if (!h || typeof h !== "object") continue;
      if (h.opKind === "interp") {
        cumIpCount += 1;
        cumIpMult = round2(cumIpMult * (Number(h.multiplier) || 2));
      } else {
        cumUpCount += 1;
        cumUpFactor = round2(Number(h.cumulativeUpscaleFactor) || (cumUpFactor * (Number(h.scale) === 4 ? 4 : 2)));
      }
      if (h.fromPath && !fallbackOrigPath && i === 0) {
        upsertVidVer(map, h.fromPath, { isOriginal: true, stage: "raw" }, seqRef);
      }
      const stepOut = h.outPath || h.toPath || "";
      if (stepOut) {
        upsertVidVer(map, stepOut, {
          stage: h.opKind === "interp" ? "interpolated" : "upscaled",
          upscaleFactor: cumUpFactor,
          upscaleCount: cumUpCount,
          interpCount: cumIpCount,
          interpMultiplier: cumIpMult,
          fps: Number(h.toFps) || 0,
          width: Number(h.width) || 0,
          height: Number(h.height) || 0,
        }, seqRef);
      }
    }
  }

  function collectVideoVersionsForShot(shot, preferredTakeId) {
    const map = new Map();
    const seqRef = { n: 0 };
    if (!shot || typeof shot !== "object") return [];
    const takes = Array.isArray(shot.takes) ? shot.takes : [];
    const isVidFp = (fp) => /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(String(fp || ""));
    let curPath = "";
    const prefId = String(preferredTakeId || shot.selectedTakeId || "");
    for (const tk of takes) {
      if (!tk || !tk.path) continue;
      if (tk.kind !== "video" && !isVidFp(tk.path)) continue;
      if (prefId && tk.id === prefId) curPath = tk.path;
      const pp = tk.postProcess && typeof tk.postProcess === "object" ? tk.postProcess : null;
      const stageStr = String(tk.stage || "").toLowerCase();
      const isRaw = !stageStr || stageStr === "raw";
      if (pp) {
        mergeHistoryIntoVidVerMap(map, pp.history, pp.originalPath || "", seqRef);
      }
      upsertVidVer(map, tk.path, {
        isOriginal: isRaw && !(pp && (Number(pp.upscaleCount) > 0 || Number(pp.interpCount) > 0)),
        takeId: tk.id || "",
        suffix: tk.suffix || "",
        stage: tk.stage || (isRaw ? "raw" : ""),
        upscaleFactor: pp ? (Number(pp.upscaleFactor) || Number(pp.cumulativeUpscaleFactor) || Number(pp.scale) || 1) : 1,
        upscaleCount: pp ? (Number(pp.upscaleCount) || 0) : 0,
        interpCount: pp ? (Number(pp.interpCount) || 0) : 0,
        interpMultiplier: pp ? (Number(pp.interpMultiplier) || Number(pp.multiplier) || 1) : 1,
        fps: pp ? (Number(pp.fps) || Number(pp.toFps) || 0) : 0,
        width: pp ? (Number(pp.width) || 0) : 0,
        height: pp ? (Number(pp.height) || 0) : 0,
      }, seqRef);
    }
    return finalizeVideoVersionList(map, curPath);
  }

  function collectVideoVersionsForAsset(asset) {
    const map = new Map();
    const seqRef = { n: 0 };
    if (!asset || typeof asset !== "object") return [];
    const pm = asset.videoPostMeta && typeof asset.videoPostMeta === "object"
      ? normalizeVideoPostMeta(asset.videoPostMeta)
      : null;
    if (pm) {
      mergeHistoryIntoVidVerMap(map, pm.history, pm.originalPath || "", seqRef);
    }
    const gal = Array.isArray(asset.refGallery) ? asset.refGallery : [];
    for (const g of gal) {
      if (!g || !g.path) continue;
      const role = String(g.role || "").toLowerCase();
      const lbl = String(g.label || "");
      const isUp = role.includes("upscaled") || /超分/.test(lbl);
      const isIp = role.includes("interp") || /补帧/.test(lbl);
      const isFix = !isUp && !isIp && (role === "fix" || /修复|\bfix\b/i.test(lbl));
      const isOrig = !isFix && (role === "original" || role === "raw" || /原片|原版/.test(lbl));
      const fMatch = lbl.match(/(\d+(?:\.\d+)?)x/i);
      const fpsMatch = lbl.match(/(\d+)\s*fps/i);
      upsertVidVer(map, g.path, {
        isOriginal: isOrig && !isUp && !isIp,
        isFix,
        stage: isUp && isIp ? "upscaled_interp" : isUp ? "upscaled" : isIp ? "interpolated" : isFix ? "fix" : (isOrig ? "raw" : ""),
        upscaleFactor: fMatch ? Number(fMatch[1]) : (isUp ? 2 : 1),
        upscaleCount: isUp ? 1 : 0,
        interpCount: isIp ? 1 : 0,
        fps: fpsMatch ? Number(fpsMatch[1]) : 0,
        suffix: isOrig ? "" : lbl,
      }, seqRef);
    }
    const curPath = assetThumbPathOf(asset) || asset.mediaPath || "";
    if (curPath) {
      upsertVidVer(map, curPath, {
        isOriginal: !(pm && (pm.upscaleCount > 0 || pm.interpCount > 0)) && !gal.some((g) => g && normVidVerPath(g.path) === normVidVerPath(curPath) && (String(g.role || "").includes("upscaled") || String(g.role || "").includes("interp"))),
        stage: pm ? ((pm.upscaleCount > 0 && pm.interpCount > 0) ? "upscaled_interp" : pm.upscaleCount > 0 ? "upscaled" : pm.interpCount > 0 ? "interpolated" : "raw") : "",
        upscaleFactor: pm ? pm.upscaleFactor : 1,
        upscaleCount: pm ? pm.upscaleCount : 0,
        interpCount: pm ? pm.interpCount : 0,
        interpMultiplier: pm ? pm.interpMultiplier : 1,
        fps: pm ? pm.fps : 0,
        width: pm ? pm.width : 0,
        height: pm ? pm.height : 0,
      }, seqRef);
    }
    return finalizeVideoVersionList(map, curPath);
  }

  function mergeTimelineClipsIntoVidVerMap(map, work, matchShotId, seqRef) {
    if (!work || typeof work !== "object") return;
    const chapters = Array.isArray(work.chapters) ? work.chapters : [];
    for (const ch of chapters) {
      const clips = (ch && ch.timeline && Array.isArray(ch.timeline.clips)) ? ch.timeline.clips : [];
      for (const c of clips) {
        if (!c || c.kind !== "video" || !c.path) continue;
        const cPathN = normVidVerPath(c.path);
        const cOrigN = normVidVerPath(c.originalPath);
        const hitShot = !!(matchShotId && c.fromShotId === matchShotId);
        const hitPath = !!((cPathN && map.has(cPathN)) || (cOrigN && map.has(cOrigN)));
        if (!hitShot && !hitPath) continue;
        mergeHistoryIntoVidVerMap(map, c.postProcessHistory, c.originalPath || "", seqRef);
        const cIsHd = (Number(c.upscaleCount) > 0) || (Number(c.upscaleFactor) > 1) || (Number(c.interpCount) > 0) || (Number(c.interpMultiplier) > 1);
        upsertVidVer(map, c.path, {
          isOriginal: !cIsHd && (!c.originalPath || normVidVerPath(c.originalPath) === cPathN),
          stage: (Number(c.upscaleCount) > 0 && Number(c.interpCount) > 0) ? "upscaled_interp" : Number(c.upscaleCount) > 0 ? "upscaled" : Number(c.interpCount) > 0 ? "interpolated" : "",
          upscaleFactor: Number(c.upscaleFactor) || 1,
          upscaleCount: Number(c.upscaleCount) || 0,
          interpCount: Number(c.interpCount) || 0,
          interpMultiplier: Number(c.interpMultiplier) || 1,
          fps: Number(c.fps) || 0,
          width: Number(c.width) || 0,
          height: Number(c.height) || 0,
        }, seqRef);
      }
    }
  }

  function collectVideoVersionsForClip(clip, chapter, work) {
    const map = new Map();
    const seqRef = { n: 0 };
    if (!clip || typeof clip !== "object") return [];
    const cIsHd = (Number(clip.upscaleCount) > 0) || (Number(clip.upscaleFactor) > 1) || (Number(clip.interpCount) > 0) || (Number(clip.interpMultiplier) > 1);
    mergeHistoryIntoVidVerMap(map, clip.postProcessHistory, clip.originalPath || "", seqRef);
    if (clip.path) {
      upsertVidVer(map, clip.path, {
        isOriginal: !cIsHd && (!clip.originalPath || normVidVerPath(clip.originalPath) === normVidVerPath(clip.path)),
        stage: (Number(clip.upscaleCount) > 0 && Number(clip.interpCount) > 0) ? "upscaled_interp" : Number(clip.upscaleCount) > 0 ? "upscaled" : Number(clip.interpCount) > 0 ? "interpolated" : "raw",
        upscaleFactor: Number(clip.upscaleFactor) || 1,
        upscaleCount: Number(clip.upscaleCount) || 0,
        interpCount: Number(clip.interpCount) || 0,
        interpMultiplier: Number(clip.interpMultiplier) || 1,
        fps: Number(clip.fps) || 0,
        width: Number(clip.width) || 0,
        height: Number(clip.height) || 0,
      }, seqRef);
    }
    if (Array.isArray(clip.fixCandidates)) {
      for (const fc of clip.fixCandidates) {
        if (!fc || !fc.path) continue;
        upsertVidVer(map, fc.path, {
          isFix: true,
          stage: "fix",
          suffix: fc.suffix || fc.label || "fix",
        }, seqRef);
      }
    }
    if (clip.fromShotId) {
      let sh = chapter && Array.isArray(chapter.shots) ? chapter.shots.find((s) => s && s.id === clip.fromShotId) : null;
      if (!sh && work) {
        const f = findShot(work, clip.fromShotId);
        if (f && f.shot) sh = f.shot;
      }
      if (sh) {
        for (const v of collectVideoVersionsForShot(sh)) {
          upsertVidVer(map, v.path, v, seqRef);
        }
      }
    }
    return finalizeVideoVersionList(map, clip.path || "");
  }

  function collectVideoVersionsForEntry(work, ent) {
    if (!ent || typeof ent !== "object") return [];
    const map = new Map();
    const seqRef = { n: 0 };
    if (ent.scope === "generated" && ent.shotId && work) {
      const found = findShot(work, ent.shotId);
      if (found && found.shot) {
        for (const v of collectVideoVersionsForShot(found.shot, ent.takeId)) {
          upsertVidVer(map, v.path, v, seqRef);
        }
      }
    } else if (ent.asset) {
      for (const v of collectVideoVersionsForAsset(ent.asset)) {
        upsertVidVer(map, v.path, v, seqRef);
      }
    }
    if (ent.asset && ent.asset.mediaPath && !map.size) {
      upsertVidVer(map, ent.asset.mediaPath, { isOriginal: true }, seqRef);
    }
    if (work) {
      mergeTimelineClipsIntoVidVerMap(map, work, ent.shotId || "", seqRef);
    }
    const curPath = (ent.asset && (assetThumbPathOf(ent.asset) || ent.asset.mediaPath)) || "";
    return finalizeVideoVersionList(map, curPath);
  }

  function aggregateVideoPostMetaForEntry(work, ent) {
    const base = videoPostMetaOfEntry(ent);
    const versions = collectVideoVersionsForEntry(work, ent);
    let upscaleCount = base.upscaleCount;
    let upscaleFactor = base.upscaleFactor;
    let interpCount = base.interpCount;
    let interpMultiplier = base.interpMultiplier;
    let fps = base.fps;
    let width = base.width;
    let height = base.height;
    let originalPath = base.originalPath;
    for (const v of versions) {
      if (!v) continue;
      const st = String(v.stage || "").toLowerCase();
      const vUp = (Number(v.upscaleCount) || 0) > 0 || (Number(v.upscaleFactor) || 1) > 1 || st.includes("upscaled");
      const vIp = (Number(v.interpCount) || 0) > 0 || (Number(v.interpMultiplier) || 1) > 1 || st.includes("interp");
      if (vUp) {
        upscaleCount = Math.max(upscaleCount, Number(v.upscaleCount) || 1);
        upscaleFactor = Math.max(upscaleFactor, Number(v.upscaleFactor) > 1 ? Number(v.upscaleFactor) : 2);
      }
      if (vIp) {
        interpCount = Math.max(interpCount, Number(v.interpCount) || 1);
        interpMultiplier = Math.max(interpMultiplier, Number(v.interpMultiplier) > 1 ? Number(v.interpMultiplier) : 2);
      }
      if (Number(v.fps) > 0) fps = Math.max(fps, Math.round(Number(v.fps)));
      if (!originalPath && v.isOriginal && v.path) originalPath = v.path;
    }
    const topHd = versions.find((v) => v && v.isLatestHd) || versions[0] || null;
    if (topHd) {
      if (Number(topHd.width) > 0) width = Math.round(Number(topHd.width));
      if (Number(topHd.height) > 0) height = Math.round(Number(topHd.height));
    }
    const bestPath = (topHd && topHd.path) || (ent && ent.asset && (assetThumbPathOf(ent.asset) || ent.asset.mediaPath)) || "";
    const normalized = normalizeVideoPostMeta({
      originalPath,
      upscaleCount,
      upscaleFactor,
      interpCount,
      interpMultiplier,
      fps,
      width,
      height,
      history: base.history,
    });
    return Object.assign({}, normalized, {
      bestPath,
      versionCount: versions.length,
    });
  }

  function formatTakeVersionLabel(tk) {
    if (!tk || typeof tk !== "object") return "原片";
    const stage = String(tk.stage || "").toLowerCase();
    const pm = normalizeVideoPostMeta(tk.postProcess);
    const hasUp = stage.includes("upscaled") || pm.upscaleCount > 0 || pm.upscaleFactor > 1;
    const hasIp = stage.includes("interp") || pm.interpCount > 0 || pm.interpMultiplier > 1;
    const parts = [];
    if (hasUp) {
      const f = pm.upscaleFactor > 1
        ? pm.upscaleFactor
        : (String(tk.suffix || "").includes("4x") ? 4 : 2);
      parts.push(`超分 ${f}x`);
    }
    if (hasIp) {
      parts.push(pm.fps > 0 ? `补帧 ${pm.fps}fps` : `补帧 ${pm.interpMultiplier > 1 ? pm.interpMultiplier : 2}x`);
    }
    if (parts.length) {
      if (pm.fps > 0 && !hasIp) parts.push(`${pm.fps}fps`);
      return parts.join(" · ");
    }
    if (stage === "fix") {
      const sx = String(tk.suffix || "").trim();
      return sx && sx !== "fix" && !/^修复/.test(sx) ? `修复 (${sx})` : (sx && /^修复/.test(sx) ? sx : "修复 (fix)");
    }
    if (stage === "alt") return "备选";
    if (stage === "final") return "终版";
    return "原片";
  }

  function groupShotTakesIntoFamilies(takes, selectedTakeId) {
    const list = Array.isArray(takes) ? takes.filter((t) => t && typeof t === "object") : [];
    const byId = new Map();
    const byPath = new Map();
    const isVidTake = (tk) => {
      if (!tk) return false;
      if (tk.kind === "video") return true;
      return /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(String(tk.path || ""));
    };
    const isHdTake = (tk) => {
      if (!isVidTake(tk)) return false;
      const st = String(tk.stage || "").toLowerCase();
      if (st.includes("upscaled") || st.includes("interp")) return true;
      const pm = normalizeVideoPostMeta(tk.postProcess);
      return pm.upscaleCount > 0 || pm.upscaleFactor > 1 || pm.interpCount > 0 || pm.interpMultiplier > 1;
    };
    const isFixTake = (tk) => isVidTake(tk) && String(tk.stage || "").toLowerCase() === "fix";
    const isDerivedTake = (tk) => isHdTake(tk) || isFixTake(tk);
    list.forEach((tk) => {
      if (tk.id) byId.set(tk.id, tk);
      const np = normVidVerPath(tk.path);
      if (np && !isDerivedTake(tk) && !byPath.has(np)) byPath.set(np, tk);
    });
    const findRootKey = (tk, idx) => {
      if (!isVidTake(tk) || !isDerivedTake(tk)) return tk.id || `tk_idx_${idx}`;
      // 沿 parentTakeId 向上找原始 Take
      const seen = new Set();
      let cur = tk;
      while (cur && cur.parentTakeId && !seen.has(cur.id)) {
        seen.add(cur.id);
        const par = byId.get(cur.parentTakeId);
        if (!par || !isVidTake(par)) break;
        cur = par;
        if (!isDerivedTake(cur)) return cur.id || `tk_idx_${idx}`;
      }
      // 退路：按 postProcess.originalPath 匹配原 Take 路径
      const pm = normalizeVideoPostMeta(tk.postProcess);
      const origN = normVidVerPath(pm.originalPath);
      if (origN && byPath.has(origN)) {
        const hit = byPath.get(origN);
        if (hit && hit.id) return hit.id;
      }
      if (cur && cur.id) return cur.id;
      return tk.id || `tk_idx_${idx}`;
    };

    const famMap = new Map();
    const order = [];
    list.forEach((tk, idx) => {
      const fKey = findRootKey(tk, idx);
      if (!famMap.has(fKey)) {
        famMap.set(fKey, { key: fKey, items: [] });
        order.push(fKey);
      }
      famMap.get(fKey).items.push({ take: tk, idx });
    });

    return order.map((fKey) => {
      const rawItems = famMap.get(fKey).items;
      const vidFlag = rawItems.some((x) => isVidTake(x.take));
      const versions = rawItems.map(({ take, idx }) => {
        const pm = normalizeVideoPostMeta(take.postProcess);
        const hdFlag = isHdTake(take);
        const fixFlag = !hdFlag && isFixTake(take);
        return {
          take,
          path: String(take.path || ""),
          label: vidFlag ? formatTakeVersionLabel(take) : (take.stage === "final" ? "终版" : take.stage === "alt" ? "备选" : "原图"),
          isHd: hdFlag,
          isFix: fixFlag,
          isOriginal: !hdFlag && !fixFlag,
          upscaleFactor: pm.upscaleFactor,
          upscaleCount: pm.upscaleCount,
          interpCount: pm.interpCount,
          interpMultiplier: pm.interpMultiplier,
          fps: pm.fps,
          width: pm.width,
          height: pm.height,
          _idx: idx,
        };
      });
      versions.sort((a, b) => {
        if (a.isHd !== b.isHd) return a.isHd ? -1 : 1;
        if (a.isHd && b.isHd) {
          const sa = a.upscaleCount + a.interpCount;
          const sb = b.upscaleCount + b.interpCount;
          if (sa !== sb) return sb - sa;
          if (a.upscaleFactor !== b.upscaleFactor) return b.upscaleFactor - a.upscaleFactor;
          if (a.fps !== b.fps) return b.fps - a.fps;
          return b._idx - a._idx;
        }
        if (a.isFix !== b.isFix) return a.isFix ? 1 : -1;
        return b._idx - a._idx;
      });
      let markedHd = false;
      const cleanVersions = versions.map((v) => {
        const isLatestHd = !!(v.isHd && !markedHd);
        if (isLatestHd) markedHd = true;
        return {
          take: v.take,
          path: v.path,
          label: v.label,
          isHd: v.isHd,
          isFix: !!v.isFix,
          isLatestHd,
          isOriginal: v.isOriginal,
          upscaleFactor: v.upscaleFactor,
          upscaleCount: v.upscaleCount,
          interpCount: v.interpCount,
          interpMultiplier: v.interpMultiplier,
          fps: v.fps,
          width: v.width,
          height: v.height,
        };
      });
      const selHit = selectedTakeId ? cleanVersions.find((v) => v.take.id === selectedTakeId) : null;
      const defaultVer = (selHit && selHit.isHd)
        ? selHit
        : (cleanVersions.find((v) => v.isHd) || selHit || cleanVersions[0]);
      const rootVer = cleanVersions.find((v) => v.isOriginal) || cleanVersions[cleanVersions.length - 1];
      return {
        key: fKey,
        isVideo: vidFlag,
        rootTake: rootVer ? rootVer.take : cleanVersions[0].take,
        defaultTake: defaultVer ? defaultVer.take : cleanVersions[0].take,
        hasSelected: !!selHit,
        hasHd: cleanVersions.some((v) => v.isHd),
        versions: cleanVersions,
      };
    });
  }

  function computeClipPostProcessMeta(clip, opKind, opts) {
    const c = clip && typeof clip === "object" ? clip : {};
    const o = opts && typeof opts === "object" ? opts : {};
    const mode = opKind === "interp" ? "interp" : "upscale";
    const outPath = String(o.outPath || o.path || c.path || "").trim();
    const originalPath = String(c.originalPath || c.path || "").trim();
    const history = Array.isArray(c.postProcessHistory) ? clone(c.postProcessHistory) : [];
    const patch = {
      path: outPath,
      originalPath,
    };
    const w = Number(o.width) || 0;
    const h = Number(o.height) || 0;
    if (w > 0) patch.width = Math.round(w);
    if (h > 0) patch.height = Math.round(h);

    if (mode === "upscale") {
      const stepScale = Number(o.scale) === 4 ? 4 : 2;
      const prevFactor = Number(c.upscaleFactor) > 1 ? Number(c.upscaleFactor) : 1;
      const nextFactor = round2(prevFactor * stepScale);
      const nextCount = (Number(c.upscaleCount) || 0) + 1;
      patch.upscaleFactor = nextFactor;
      patch.upscaleCount = nextCount;
      if (Number(c.interpCount) > 0) patch.interpCount = Math.round(Number(c.interpCount));
      if (Number(c.fps) > 0) patch.fps = Math.round(Number(c.fps));
      else if (Number(o.srcFps) > 0) patch.fps = Math.round(Number(o.srcFps));
      if (Number(c.interpMultiplier) > 1) patch.interpMultiplier = round2(Number(c.interpMultiplier));
      history.push({
        id: uid("pp"),
        opKind: "upscale",
        at: nowIso(),
        useCloud: !!o.useCloud,
        fromPath: String(c.path || ""),
        toPath: outPath,
        scale: stepScale,
        targetLongSide: Number(o.targetLongSide) || 0,
        upscaleModel: String(o.upscaleModel || ""),
        cumulativeUpscaleFactor: nextFactor,
        width: w > 0 ? Math.round(w) : (Number(c.width) || 0),
        height: h > 0 ? Math.round(h) : (Number(c.height) || 0),
      });
    } else {
      const mult = Math.max(2, Math.min(4, Math.round(Number(o.multiplier) || 2)));
      const baseFps = Number(c.fps) > 0
        ? Number(c.fps)
        : (Number(o.srcFps) > 0 ? Number(o.srcFps) : (Number(o.defaultFps) > 0 ? Number(o.defaultFps) : 24));
      const probedOut = Number(o.outFps) > 0 ? Number(o.outFps) : 0;
      const nextFps = probedOut > baseFps * 1.1 ? Math.round(probedOut) : Math.round(baseFps * mult);
      const prevMult = Number(c.interpMultiplier) > 1 ? Number(c.interpMultiplier) : 1;
      patch.fps = nextFps;
      patch.interpMultiplier = round2(prevMult * mult);
      patch.interpCount = (Number(c.interpCount) || 0) + 1;
      if (Number(c.upscaleFactor) > 1) patch.upscaleFactor = round2(Number(c.upscaleFactor));
      if (Number(c.upscaleCount) > 0) patch.upscaleCount = Math.round(Number(c.upscaleCount));
      history.push({
        id: uid("pp"),
        opKind: "interp",
        at: nowIso(),
        useCloud: !!o.useCloud,
        fromPath: String(c.path || ""),
        toPath: outPath,
        multiplier: mult,
        fromFps: Math.round(baseFps),
        toFps: nextFps,
        width: w > 0 ? Math.round(w) : (Number(c.width) || 0),
        height: h > 0 ? Math.round(h) : (Number(c.height) || 0),
      });
    }
    patch.postProcessHistory = history;
    return patch;
  }

  function detachClipAudioOnTimeline(timeline, clipId, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const tl = normalizeTimeline(timeline);
    const vClip = (tl.clips || []).find((c) => c && c.id === clipId);
    if (!vClip) return { ok: false, error: "视频片段不存在" };
    if (vClip.kind !== "video") return { ok: false, error: "仅视频片段支持分离音频" };
    const audioPath = String(o.audioPath || "").trim();
    if (!audioPath) return { ok: false, error: "缺少分离后的音频路径" };

    const start = round3(Math.max(0, Number(vClip.timelineStartSec) || 0));
    const dur = round3(Math.max(0.1, Number(vClip.durationSec) || 1));
    const end = round3(start + dur);
    const spd = normalizeSpeed(vClip.speed);
    const srcIn = round3(Math.max(0, Number(vClip.sourceInSec) || 0));
    const srcDur = round3(Math.max(dur * spd, Number(o.audioDurationSec) || Number(vClip.sourceDurationSec) || dur));
    const srcOut = round3(Math.min(srcDur, Number(vClip.sourceOutSec) || (srcIn + dur * spd)));

    const isFree = (trId) => !(tl.clips || []).some((c) => {
      if (!c || c.trackId !== trId) return false;
      const cs = Math.max(0, Number(c.timelineStartSec) || 0);
      const ce = cs + Math.max(0.05, Number(c.durationSec) || 0);
      return start < ce - 0.005 && end > cs + 0.005;
    });

    const audioTracks = (tl.tracks || []).filter((t) => t && t.kind === "audio" && !t.locked);
    let targetTr = null;
    if (o.targetTrackId) {
      const hint = audioTracks.find((t) => t.id === o.targetTrackId);
      if (hint && isFree(hint.id)) targetTr = hint;
    }
    if (!targetTr) targetTr = audioTracks.find((t) => isFree(t.id)) || null;

    let createdTrack = null;
    if (!targetTr) {
      const addRes = applyTimelineOp(tl, { type: "add_track", kind: "audio", position: "bottom" });
      if (!addRes || !addRes.ok || !addRes.track) return { ok: false, error: "创建新音频轨失败" };
      Object.assign(tl, addRes.timeline);
      createdTrack = addRes.track;
      targetTr = addRes.track;
    }

    const addClipRes = applyTimelineOp(tl, {
      type: "add_clip",
      trackId: targetTr.id,
      fromShotId: vClip.fromShotId || "",
      kind: "audio",
      label: String(o.audioLabel || `${vClip.label || "视频"} · 音频`),
      path: audioPath,
      timelineStartSec: start,
      sourceInSec: srcIn,
      sourceOutSec: srcOut,
      durationSec: dur,
      sourceDurationSec: srcDur,
      speed: spd,
      volume: Number.isFinite(Number(vClip.volume)) ? Number(vClip.volume) : 1,
      muted: false,
      allowOverlap: true,
      detachedFromClipId: vClip.id,
    });
    if (!addClipRes || !addClipRes.ok || !addClipRes.clip) {
      return { ok: false, error: (addClipRes && addClipRes.error) || "添加分离音频片段失败" };
    }
    const nextTl = addClipRes.timeline;
    const updV = nextTl.clips.find((c) => c && c.id === vClip.id);
    if (updV) {
      updV.muted = true;
      updV.audioDetached = true;
      updV.detachedAudioClipId = addClipRes.clip.id;
    }
    return {
      ok: true,
      timeline: nextTl,
      videoClip: updV || vClip,
      audioClip: addClipRes.clip,
      createdTrack,
    };
  }

  /* 插入点：落点压在已有片段内部时，吸附到更近的边缘（前半段→片段起点，后半段→片段终点）；
     落在空白处则保持原位。返回 { startSec, overlapped }。 */
  function findInsertPoint(timeline, trackId, desiredStart) {
    const want = Math.max(0, Number(desiredStart) || 0);
    for (const c of (timeline && timeline.clips) || []) {
      if (!c || c.trackId !== trackId) continue;
      const st = Math.max(0, Number(c.timelineStartSec) || 0);
      const ed = st + Math.max(0.05, Number(c.durationSec) || 0);
      if (want > st + 0.005 && want < ed - 0.005) {
        const mid = (st + ed) / 2;
        return { startSec: round3(want < mid ? st : ed), overlapped: true };
      }
    }
    return { startSec: round3(want), overlapped: false };
  }

  /* 插入式右推：把指定轨道上起点 >= atSec 的片段整体后移 amountSec（保持相对间隙）。 */
  function pushTrackClipsRight(timeline, trackId, atSec, amountSec, excludeIds) {
    const ex = normalizeExcludeSet(excludeIds);
    const amt = round3(Math.max(0, Number(amountSec) || 0));
    if (amt <= 0.0005) return 0;
    let n = 0;
    for (const c of (timeline && timeline.clips) || []) {
      if (!c || c.trackId !== trackId || ex.has(c.id)) continue;
      if ((Number(c.timelineStartSec) || 0) >= atSec - 0.01) {
        c.timelineStartSec = round3(Math.max(0, Number(c.timelineStartSec) + amt));
        n++;
      }
    }
    return n;
  }

  /* 拖拽波纹移动落点规划（纯计算，不修改 timeline）：
     以落点 probeSec（缺省用目标块起点）在目标轨上定位空隙/片段边缘；
     - 被移动块在源轨的位置按“波纹删”闭合：源块之后（start >= blockMax）的片段整体左移 blockSpan；
     - 落点处按“波纹插入”放入：压缩后位于落点及之后的片段整体右移 blockSpan；
     - 目标块最终落点：空隙内按吸附后的期望位置钳制（允许放入比块更短的间隙并与后段紧贴），
       落点压在已有片段上时按片段中点决定插在其前/后。
     这样同轨左右调换后，位于源与目标之后的片段净位移为 0（时间戳保持不变、不新增空白）。
     多选块按 [最早起点, 最晚终点] 的刚性跨度计算；支持跨轨、排除锁定轨。
     返回 deltaSec 为整组片段应平移的秒数，供交互层预览与 applyTimelineOp 共用。 */
  function planTimelineMoveInsertion(timeline, opts) {
    const tl = timeline || {};
    const o = opts && typeof opts === "object" ? opts : {};
    const rawIds = Array.isArray(o.clipIds) ? o.clipIds : (o.clipId ? [o.clipId] : []);
    const idSet = normalizeExcludeSet(rawIds);
    if (!idSet.size) return { ok: false, error: "缺少 clipIds" };
    const lockedTrackIds = new Set((tl.tracks || []).filter((t) => t && t.locked).map((t) => t.id));
    const moving = (tl.clips || []).filter((c) => c && idSet.has(c.id) && !lockedTrackIds.has(c.trackId));
    if (!moving.length) return { ok: false, error: "未找到可移动的片段" };
    const movingIdSet = new Set(moving.map((m) => m.id));
    const sourceTrackIds = new Set(moving.map((m) => m.trackId));
    const sourceSameTrack = sourceTrackIds.size === 1;
    const lead = moving.find((m) => m.id === o.leadClipId) || null;
    const primarySourceTrackId = lead ? lead.trackId : moving[0].trackId;
    let crossTrackId = null;
    if (o.targetTrackId && sourceSameTrack) {
      const tar = (tl.tracks || []).find((t) => t && t.id === o.targetTrackId);
      const srcKind = moving[0].kind === "audio" ? "audio" : moving[0].kind === "text" ? "text" : "video";
      if (tar && !tar.locked && (tar.kind === srcKind || o.allowAnyKindTarget)) crossTrackId = tar.id;
    }
    const primaryTrackId = crossTrackId || primarySourceTrackId;
    const primaryMoving = moving.filter((m) => m.trackId === primarySourceTrackId);
    if (!primaryMoving.length) return { ok: false, error: "未找到可移动的片段" };
    let blockMin = Infinity;
    let blockMax = -Infinity;
    for (const m of primaryMoving) {
      const st = Math.max(0, Number(m.timelineStartSec) || 0);
      const ed = st + Math.max(0.05, Number(m.durationSec) || 0);
      if (st < blockMin) blockMin = st;
      if (ed > blockMax) blockMax = ed;
    }
    const blockSpan = round3(Math.max(0.05, blockMax - blockMin));
    const rawDelta = Number(o.deltaSec) || 0;
    const desiredStart = round3(Math.max(0, blockMin + rawDelta));
    const probeRaw = Number(o.probeSec !== undefined ? o.probeSec : o.insertAtSec);
    const probe = round3(Number.isFinite(probeRaw) ? Math.max(0, probeRaw) : desiredStart);
    const sameTrack = !crossTrackId;
    const stat = (tl.clips || [])
      .filter((c) => c && c.trackId === primaryTrackId && !movingIdSet.has(c.id))
      .map((c) => {
        const start = Math.max(0, Number(c.timelineStartSec) || 0);
        const dur = Math.max(0.05, Number(c.durationSec) || 0);
        return { start, end: start + dur };
      })
      .sort((a, b) => a.start - b.start);
    const compShift = (start) => (sameTrack && start >= blockMax - 0.005 ? blockSpan : 0);
    const compStart = (s) => round3(Math.max(0, s.start - compShift(s.start)));
    const compEnd = (s) => round3(compStart(s) + (s.end - s.start));
    let hit = null;
    let prevS = null;
    let nextS = null;
    for (let i = 0; i < stat.length; i++) {
      const s = stat[i];
      if (probe > s.start + 0.005 && probe < s.end - 0.005) { hit = { s, i }; break; }
    }
    let insertBeforeHit = false;
    if (hit) {
      if (probe < (hit.s.start + hit.s.end) / 2) {
        insertBeforeHit = true;
      } else {
        prevS = hit.s;
        nextS = stat[hit.i + 1] || null;
      }
    } else {
      for (const s of stat) {
        if (s.end <= probe + 0.005) prevS = s;
        else if (s.start >= probe - 0.005 && !nextS) nextS = s;
      }
    }
    let desiredC = desiredStart;
    if (sameTrack && desiredStart >= blockMax - 0.005) desiredC = desiredStart - blockSpan;
    desiredC = round3(Math.max(0, desiredC));
    let newStart = 0;
    let gapStart = 0;
    let gapEnd = Infinity;
    let mode = "gap-fit";
    if (insertBeforeHit) {
      gapStart = compStart(hit.s);
      gapEnd = gapStart;
      newStart = round3(gapStart);
      mode = "insert-before";
    } else {
      gapStart = prevS ? compEnd(prevS) : 0;
      gapEnd = nextS ? compStart(nextS) : Infinity;
      if (Number.isFinite(gapEnd) && gapEnd < gapStart) gapEnd = gapStart;
      const gapLen = Number.isFinite(gapEnd) ? Math.max(0, gapEnd - gapStart) : Infinity;
      const fits = blockSpan <= gapLen + 0.005;
      const clamped = Math.max(gapStart, Number.isFinite(gapEnd) ? Math.min(gapEnd, desiredC) : desiredC);
      newStart = round3(clamped);
      if (hit) mode = fits ? "after-clip-fit" : "after-clip-push";
      else mode = fits ? "gap-fit" : "gap-push";
    }
    const deltaSec = round3(newStart - blockMin);
    return {
      ok: true,
      deltaSec,
      rawDeltaSec: round3(rawDelta),
      targetTrackId: crossTrackId,
      primaryTrackId,
      sourceTrackId: primarySourceTrackId,
      sourceBlockMinSec: round3(blockMin),
      sourceBlockMaxSec: round3(blockMax),
      sourceBlockSpanSec: blockSpan,
      insertionStartSec: round3(newStart),
      gapStartSec: round3(gapStart),
      gapEndSec: Number.isFinite(gapEnd) ? round3(gapEnd) : null,
      betweenClips: Number.isFinite(gapEnd),
      blockSpanSec: round3(blockSpan),
      probeSec: round3(probe),
      rippledShiftSec: blockSpan,
      shiftFromSec: round3(newStart),
      ripple: true,
      inserted: true,
      mode,
      syncEligible: primaryMoving.some((m) => m && isMainSyncKind(m.kind)),
      movingIds: Array.from(movingIdSet),
    };
  }

  /* 把已移动的片段与同轨静止片段隔开：从首个碰撞的静止片段起整体右移最小所需量（保留彼此间隙）。 */
  function pushStationariesClearOfMoved(timeline, trackId, movingIdSet, movedIntervals, collect) {
    const clips = (timeline && timeline.clips) || [];
    const intervals = (movedIntervals || []).slice().sort((a, b) => a.start - b.start || a.end - b.end);
    if (!intervals.length) return 0;
    const stat = clips
      .filter((c) => c && c.trackId === trackId && !movingIdSet.has(c.id))
      .map((c) => {
        const start = Math.max(0, Number(c.timelineStartSec) || 0);
        const dur = Math.max(0.05, Number(c.durationSec) || 0);
        return { c, start, dur, end: start + dur };
      })
      .sort((a, b) => a.start - b.start || a.end - b.end);
    if (!stat.length) return 0;
    const overlaps = (s, e, m) => s < m.end - 0.005 && e > m.start + 0.005;
    let cutIdx = -1;
    for (let i = 0; i < stat.length; i++) {
      if (intervals.some((m) => overlaps(stat[i].start, stat[i].end, m))) { cutIdx = i; break; }
    }
    if (cutIdx < 0) return 0;
    let shift = 0;
    for (let guard = 0; guard < 12; guard++) {
      let changed = false;
      for (let i = cutIdx; i < stat.length; i++) {
        const s = stat[i];
        const ns = s.start + shift;
        const ne = ns + s.dur;
        for (const m of intervals) {
          if (overlaps(ns, ne, m)) {
            const need = m.end - s.start;
            if (need > shift + 0.0005) { shift = need; changed = true; }
          }
        }
      }
      if (!changed) break;
    }
    shift = round3(shift);
    if (shift <= 0.0005) return 0;
    for (let i = cutIdx; i < stat.length; i++) {
      const c = stat[i].c;
      c.timelineStartSec = round3(Math.max(0, stat[i].start + shift));
      if (collect && Array.isArray(collect.ids)) {
        collect.ids.push(c.id);
        if (collect.trackIds) collect.trackIds.add(c.trackId);
      }
    }
    return shift;
  }

  /* 将 planTimelineMoveInsertion 的计划落到 timeline：
     1) 源块按波纹删闭合（源块之后片段左移 blockSpan）；
     2) 落点处按波纹插入右移 blockSpan（压缩后位于落点及之后的片段）；
     3) 同轨时两者叠加，源与目标之后的片段净位移为 0；跨轨时分别作用于源轨与目标轨；
     4) syncLock 开启时对其它未锁定轨道套用同样的“源闭合 + 落点插入”组合；
     5) 最后清除任何残留重叠并处理音频 overlayOffset。 */
  function applyMoveInsertionPlan(timeline, plan, movingClips, movingIdSet, opts) {
    const tl = timeline;
    const o = opts && typeof opts === "object" ? opts : {};
    const clips = tl.clips || [];
    const shiftedIds = [];
    const shiftedTrackIds = new Set();
    const oldStarts = new Map(movingClips.map((m) => [m.id, Number(m.timelineStartSec) || 0]));
    const sourceTrackIds = new Set(movingClips.map((m) => m.trackId));
    const delta = round3(Number(plan.deltaSec) || 0);
    const primarySourceTrackId = plan.sourceTrackId || plan.primaryTrackId || movingClips[0].trackId;
    const crossTargetTrackId = plan.targetTrackId || null;
    const primaryMoving = movingClips.filter((m) => m.trackId === primarySourceTrackId);
    const blockMin = Number.isFinite(Number(plan.sourceBlockMinSec))
      ? Number(plan.sourceBlockMinSec)
      : (Number(oldStarts.get(movingClips[0].id)) || 0);
    let computedMax = blockMin;
    for (const m of (primaryMoving.length ? primaryMoving : movingClips)) {
      const st = Math.max(0, Number(oldStarts.get(m.id)) || 0);
      computedMax = Math.max(computedMax, st + Math.max(0.05, Number(m.durationSec) || 0));
    }
    const blockMax = Number.isFinite(Number(plan.sourceBlockMaxSec)) ? Number(plan.sourceBlockMaxSec) : computedMax;
    const blockSpan = round3(Math.max(0.05, Number(plan.sourceBlockSpanSec) || (blockMax - blockMin) || 0.05));
    const insStart = Number.isFinite(Number(plan.insertionStartSec)) ? Number(plan.insertionStartSec) : blockMin + delta;
    const EPS = 0.005;
    const setStationaryStart = (c, nextStart) => {
      const ns = round3(Math.max(0, nextStart));
      const prev = Number(c.timelineStartSec) || 0;
      if (Math.abs(ns - prev) > 0.0005) {
        c.timelineStartSec = ns;
        shiftedIds.push(c.id);
        shiftedTrackIds.add(c.trackId);
      }
    };
    const rippleStationaryOnTrack = (trackId, mode) => {
      for (const c of clips) {
        if (!c || c.trackId !== trackId || movingIdSet.has(c.id)) continue;
        const orig = Math.max(0, Number(c.timelineStartSec) || 0);
        let s = orig;
        if (mode === "same" || mode === "sync") {
          if (orig >= blockMax - EPS) s = Math.max(0, s - blockSpan);
          if (s >= insStart - EPS) s += blockSpan;
        } else if (mode === "source") {
          if (orig >= blockMax - EPS) s = Math.max(0, s - blockSpan);
        } else if (mode === "target") {
          if (orig >= insStart - EPS) s += blockSpan;
        }
        setStationaryStart(c, s);
      }
    };
    if (!crossTargetTrackId) {
      rippleStationaryOnTrack(primarySourceTrackId, "same");
    } else {
      rippleStationaryOnTrack(primarySourceTrackId, "source");
      rippleStationaryOnTrack(crossTargetTrackId, "target");
    }
    // 多轨选区里非主源轨：各自按本轨移动块跨度做“源闭合 + 新位置插入”，共享同一 delta
    for (const tid of sourceTrackIds) {
      if (tid === primarySourceTrackId) continue;
      const tm = movingClips.filter((m) => m.trackId === tid);
      if (!tm.length) continue;
      let tMin = Infinity;
      let tMax = -Infinity;
      for (const m of tm) {
        const st = Math.max(0, Number(oldStarts.get(m.id)) || 0);
        const ed = st + Math.max(0.05, Number(m.durationSec) || 0);
        if (st < tMin) tMin = st;
        if (ed > tMax) tMax = ed;
      }
      const tSpan = round3(Math.max(0.05, tMax - tMin));
      const tIns = round3(Math.max(0, tMin + delta));
      for (const c of clips) {
        if (!c || c.trackId !== tid || movingIdSet.has(c.id)) continue;
        const orig = Math.max(0, Number(c.timelineStartSec) || 0);
        let s = orig;
        if (orig >= tMax - EPS) s = Math.max(0, s - tSpan);
        if (s >= tIns - EPS) s += tSpan;
        setStationaryStart(c, s);
      }
    }
    if (o.syncLock && plan.syncEligible && blockSpan > 0.0005) {
      for (const tr of tl.tracks || []) {
        if (!tr || tr.locked) continue;
        if (sourceTrackIds.has(tr.id)) continue;
        if (crossTargetTrackId && tr.id === crossTargetTrackId) continue;
        rippleStationaryOnTrack(tr.id, "sync");
      }
    }
    for (const m of movingClips) {
      const orig = Number(oldStarts.get(m.id)) || 0;
      m.timelineStartSec = round3(Math.max(0, orig + delta));
      if (crossTargetTrackId) m.trackId = crossTargetTrackId;
    }
    const movedTracks = new Set(movingClips.map((m) => m.trackId));
    for (const tid of movedTracks) {
      const movedIntervals = movingClips
        .filter((m) => m.trackId === tid)
        .map((m) => {
          const st = Number(m.timelineStartSec) || 0;
          return { start: st, end: st + Math.max(0.05, Number(m.durationSec) || 0) };
        });
      pushStationariesClearOfMoved(tl, tid, movingIdSet, movedIntervals, { ids: shiftedIds, trackIds: shiftedTrackIds });
    }
    if (o.decoupleAudioOverlays) {
      for (const m of movingClips) {
        if (m.kind !== "audio") continue;
        const oldStart = oldStarts.get(m.id) || 0;
        const actualDelta = round3((Number(m.timelineStartSec) || 0) - oldStart);
        if (Math.abs(actualDelta) > 1e-4) {
          const nextOff = round3((Number(m.overlayOffsetSec) || 0) - actualDelta);
          if (Math.abs(nextOff) > 1e-4) m.overlayOffsetSec = nextOff;
          else delete m.overlayOffsetSec;
        }
      }
    }
    return {
      shiftedClipIds: Array.from(new Set(shiftedIds)),
      shiftedTrackIds: Array.from(shiftedTrackIds),
    };
  }

  /* 同步锁：主轨（视频）插入/波纹删除后，其它未锁定轨道（音频/注释/其它视频）里位于
     切点之后的片段随之整体平移，避免音画错位。
     direction = +1 右推（插入），-1 左移（删除）。
     左移时若会压到切点前方跨越的片段，则整轨放弃平移（全有或全无，不产生重叠）。 */
  function syncShiftOtherTracks(timeline, originTrackId, cutStart, cutEnd, amountSec, direction, excludeIds, collect) {
    const ex = normalizeExcludeSet(excludeIds);
    const amt = round3(Math.max(0, Number(amountSec) || 0));
    if (amt <= 0.0005) return 0;
    let moved = 0;
    for (const tr of (timeline && timeline.tracks) || []) {
      if (!tr || tr.id === originTrackId || tr.locked) continue;
      if (collect && collect.skipTrackIds && collect.skipTrackIds.has(tr.id)) continue;
      const trClips = ((timeline && timeline.clips) || []).filter((c) => c && c.trackId === tr.id && !ex.has(c.id));
      const threshold = direction > 0 ? cutStart - 0.01 : cutEnd - 0.01;
      const after = trClips.filter((c) => (Number(c.timelineStartSec) || 0) >= threshold);
      if (!after.length) continue;
      if (direction < 0) {
        const firstStart = Math.min(...after.map((c) => Number(c.timelineStartSec) || 0));
        let prevEnd = 0;
        for (const c of trClips) {
          if (after.includes(c)) continue;
          const st = Number(c.timelineStartSec) || 0;
          if (st < threshold) prevEnd = Math.max(prevEnd, st + Math.max(0.05, Number(c.durationSec) || 0));
        }
        if (firstStart - amt < prevEnd - 0.005 || firstStart - amt < -0.005) continue;
      }
      for (const c of after) {
        c.timelineStartSec = round3(Math.max(0, Number(c.timelineStartSec) + (direction > 0 ? amt : -amt)));
        moved++;
        if (collect && Array.isArray(collect.ids)) {
          collect.ids.push(c.id);
          if (collect.trackIds) collect.trackIds.add(c.trackId);
        }
      }
    }
    return moved;
  }

  function isMainSyncKind(kind) {
    return kind === "video" || kind === "image";
  }

  function applyTimelineOp(timeline, op) {
    const tl = normalizeTimeline(timeline);
    const o = op && typeof op === "object" ? op : {};
    const type = String(o.type || o.op || "");
    const clips = tl.clips;

    if (type === "add_clip") {
      const kind = String(o.kind || "video");
      const clipPath = String(o.path || "").trim();
      const isStaticImg = kind === "image" || (kind !== "audio" && kind !== "text" && /\.(png|jpe?g|webp|bmp|gif|avif|svg)$/i.test(clipPath));
      if (isStaticImg) {
        return { ok: false, error: "静态图像不允许加入视频剪辑轨道", timeline: tl };
      }
      const targetTr = ensureTrackExists(tl, o.trackId || (kind === "audio" ? "a1" : kind === "text" ? "t1" : "v1"), kind);
      const spd = normalizeSpeed(o.speed);
      let srcIn = round3(Math.max(0, Number(o.sourceInSec) || 0));
      let dur = Math.max(0.1, Number(o.durationSec) || 3);
      const rawSrcDur = Number(o.sourceDurationSec);
      const bounded = hasBoundedSourceMedia({ kind, path: o.path });
      let sourceDurationSec = rawSrcDur > 0 ? round3(rawSrcDur) : round3(Math.max(dur * spd, dur));
      let srcOut = round3(Math.max(srcIn + 0.1, Number(o.sourceOutSec) || (srcIn + dur * spd)));
      if (bounded && rawSrcDur > 0) {
        srcIn = round3(Math.max(0, Math.min(Math.max(0, sourceDurationSec - 0.1), srcIn)));
        const maxDurBySrc = Math.max(0.1, (sourceDurationSec - srcIn) / spd);
        dur = Math.min(dur, maxDurBySrc);
        srcOut = round3(Math.min(sourceDurationSec, srcIn + dur * spd));
      }
      const desiredStart = Math.max(0, Number(o.timelineStartSec) || 0);
      let startSec = 0;
      let rippledShiftSec = 0;
      if (o.allowOverlap) {
        startSec = round3(desiredStart);
      } else if (o.rippleIntoGap) {
        const gap = findTrackGapAt(tl, targetTr.id, desiredStart, 0.05);
        if (gap) {
          if (dur <= gap.durationSec + 0.005) {
            startSec = round3(Math.max(gap.startSec, Math.min(gap.endSec - dur, desiredStart)));
          } else {
            startSec = round3(gap.startSec);
            rippledShiftSec = round3((gap.startSec + dur) - gap.endSec);
            if (rippledShiftSec > 0.005) {
              for (const existing of clips) {
                if (existing && existing.trackId === targetTr.id && (Number(existing.timelineStartSec) || 0) >= gap.endSec - 0.01) {
                  existing.timelineStartSec = round3(Math.max(0, Number(existing.timelineStartSec) + rippledShiftSec));
                }
              }
              if (o.syncLock && isMainSyncKind(kind)) {
                syncShiftOtherTracks(tl, targetTr.id, gap.endSec, gap.endSec, rippledShiftSec, +1, null);
              }
            }
          }
        } else if (o.insertPush) {
          const ins = findInsertPoint(tl, targetTr.id, desiredStart);
          startSec = ins.startSec;
          if (ins.overlapped) {
            // 落点压在已有片段上：插入并把后方内容整体挤向时间后方
            rippledShiftSec = round3(dur);
            pushTrackClipsRight(tl, targetTr.id, startSec, rippledShiftSec, null);
            if (o.syncLock && isMainSyncKind(kind)) {
              syncShiftOtherTracks(tl, targetTr.id, startSec, startSec, rippledShiftSec, +1, null);
            }
          } else {
            startSec = findNonOverlappingStart(tl, targetTr.id, startSec, dur, null);
          }
        } else {
          startSec = findNonOverlappingStart(tl, targetTr.id, desiredStart, dur, null);
        }
      } else {
        startSec = findNonOverlappingStart(tl, targetTr.id, desiredStart, dur, null);
      }
      const isText = kind === "text";
      const noteText = isText ? String(o.text ?? o.content ?? o.label ?? "") : String(o.text || "");
      const c = {
        id: o.id || uid("clip"),
        trackId: targetTr.id,
        fromShotId: String(o.fromShotId || ""),
        kind,
        label: isText ? "" : String(o.label || "片段"),
        text: noteText,
        path: String(o.path || ""),
        timelineStartSec: startSec,
        sourceInSec: srcIn,
        sourceOutSec: srcOut,
        durationSec: round3(dur),
        sourceDurationSec,
        speed: spd,
        volume: Number.isFinite(Number(o.volume)) ? Math.max(0, Math.min(2, Number(o.volume))) : 1,
        muted: !!o.muted,
        showInPreview: o.showInPreview !== undefined ? !!o.showInPreview : true,
      };
      if (Array.isArray(o.volumeKeyframes) && o.volumeKeyframes.length) {
        c.volumeKeyframes = normalizeVolumeKeyframes(o.volumeKeyframes, c.durationSec);
      }
      if (o.isVocal !== undefined) c.isVocal = !!o.isVocal;
      if (o.lyricsText !== undefined) c.lyricsText = String(o.lyricsText || "");
      if (Array.isArray(o.lyricsCues) && o.lyricsCues.length) {
        const vLyr = validateLyricsCues(o.lyricsCues, rawSrcDur > 0 ? rawSrcDur : undefined);
        if (!vLyr.ok) return { ok: false, error: "lyricsCues 校验失败：" + vLyr.error, issues: vLyr.issues };
        c.lyricsCues = vLyr.cues;
      }
      if (Array.isArray(o.instrumentCues) && o.instrumentCues.length) {
        c.instrumentCues = normalizeInstrumentCues(o.instrumentCues, rawSrcDur > 0 ? rawSrcDur : undefined);
      }
      if (o.fadeInSec !== undefined || o.fadeOutSec !== undefined) {
        clampClipFades(c, o.fadeInSec, o.fadeOutSec);
      }
      if (o.lyricsAligned !== undefined) c.lyricsAligned = !!o.lyricsAligned;
      if (o.posX !== undefined && o.posX !== null && Number.isFinite(Number(o.posX))) {
        c.posX = round2(Math.max(0, Math.min(95, Number(o.posX))));
      }
      if (o.posY !== undefined && o.posY !== null && Number.isFinite(Number(o.posY))) {
        c.posY = round2(Math.max(0, Math.min(92, Number(o.posY))));
      }
      if (o.originalPath) c.originalPath = String(o.originalPath);
      if (Number(o.upscaleFactor) > 1) c.upscaleFactor = round2(Number(o.upscaleFactor));
      if (Number(o.upscaleCount) > 0) c.upscaleCount = Math.round(Number(o.upscaleCount));
      if (Number(o.interpCount) > 0) c.interpCount = Math.round(Number(o.interpCount));
      if (Number(o.fps) > 0) c.fps = Math.round(Number(o.fps));
      if (Number(o.interpMultiplier) > 1) c.interpMultiplier = round2(Number(o.interpMultiplier));
      if (Number(o.width) > 0) c.width = Math.round(Number(o.width));
      if (Number(o.height) > 0) c.height = Math.round(Number(o.height));
      if (Array.isArray(o.postProcessHistory) && o.postProcessHistory.length) {
        c.postProcessHistory = clone(o.postProcessHistory);
      }
      if (o.audioDetached) c.audioDetached = true;
      if (o.detachedAudioClipId) c.detachedAudioClipId = String(o.detachedAudioClipId);
      if (o.detachedFromClipId) c.detachedFromClipId = String(o.detachedFromClipId);
      if (o.overlayOffsetSec !== undefined && Number.isFinite(Number(o.overlayOffsetSec)) && Math.abs(Number(o.overlayOffsetSec)) > 1e-4) {
        c.overlayOffsetSec = round3(Number(o.overlayOffsetSec));
      }
      clips.push(c);
      return { ok: true, timeline: tl, clip: c, rippledShiftSec };
    }

    if (type === "update_clip") {
      const c = clips.find((x) => x && x.id === o.clipId);
      if (!c) return { ok: false, error: "片段不存在" };
      if (o.label !== undefined && c.kind !== "text") c.label = String(o.label);
      if (o.text !== undefined || (c.kind === "text" && o.content !== undefined)) {
        c.text = String(o.text !== undefined ? o.text : o.content);
        if (c.kind === "text") c.label = "";
      }
      if (o.path !== undefined) c.path = String(o.path);
      if (o.originalPath !== undefined) {
        if (!o.originalPath) delete c.originalPath;
        else c.originalPath = String(o.originalPath);
      }
      if (o.upscaleFactor !== undefined) {
        const uf = Number(o.upscaleFactor);
        if (!o.upscaleFactor || !Number.isFinite(uf) || uf <= 1) delete c.upscaleFactor;
        else c.upscaleFactor = round2(uf);
      }
      if (o.upscaleCount !== undefined) {
        const uc = Number(o.upscaleCount);
        if (!o.upscaleCount || !Number.isFinite(uc) || uc <= 0) delete c.upscaleCount;
        else c.upscaleCount = Math.round(uc);
      }
      if (o.interpCount !== undefined) {
        const ic = Number(o.interpCount);
        if (!o.interpCount || !Number.isFinite(ic) || ic <= 0) delete c.interpCount;
        else c.interpCount = Math.round(ic);
      }
      if (o.fps !== undefined) {
        const fv = Number(o.fps);
        if (!o.fps || !Number.isFinite(fv) || fv <= 0) delete c.fps;
        else c.fps = Math.round(fv);
      }
      if (o.interpMultiplier !== undefined) {
        const im = Number(o.interpMultiplier);
        if (!o.interpMultiplier || !Number.isFinite(im) || im <= 1) delete c.interpMultiplier;
        else c.interpMultiplier = round2(im);
      }
      if (o.width !== undefined) {
        const wv = Number(o.width);
        if (!o.width || !Number.isFinite(wv) || wv <= 0) delete c.width;
        else c.width = Math.round(wv);
      }
      if (o.height !== undefined) {
        const hv = Number(o.height);
        if (!o.height || !Number.isFinite(hv) || hv <= 0) delete c.height;
        else c.height = Math.round(hv);
      }
      if (o.postProcessHistory !== undefined) {
        if (Array.isArray(o.postProcessHistory) && o.postProcessHistory.length) {
          c.postProcessHistory = clone(o.postProcessHistory);
        } else {
          delete c.postProcessHistory;
        }
      }
      if (o.audioDetached !== undefined) {
        if (o.audioDetached) c.audioDetached = true;
        else delete c.audioDetached;
      }
      if (o.detachedAudioClipId !== undefined) {
        if (o.detachedAudioClipId) c.detachedAudioClipId = String(o.detachedAudioClipId);
        else delete c.detachedAudioClipId;
      }
      if (o.detachedFromClipId !== undefined) {
        if (o.detachedFromClipId) c.detachedFromClipId = String(o.detachedFromClipId);
        else delete c.detachedFromClipId;
      }
      if (o.overlayOffsetSec !== undefined) {
        const ov = Number(o.overlayOffsetSec);
        if (o.overlayOffsetSec !== null && o.overlayOffsetSec !== "" && Number.isFinite(ov) && Math.abs(ov) > 1e-4) {
          c.overlayOffsetSec = round3(ov);
        } else {
          delete c.overlayOffsetSec;
        }
      }
      if (o.volume !== undefined) {
        const nv = Number(o.volume);
        c.volume = Number.isFinite(nv) ? Math.max(0, Math.min(2, nv)) : 0;
      }
      if (o.volumeKeyframes !== undefined) {
        if (Array.isArray(o.volumeKeyframes) && o.volumeKeyframes.length) {
          c.volumeKeyframes = normalizeVolumeKeyframes(o.volumeKeyframes, c.durationSec);
        } else {
          delete c.volumeKeyframes;
        }
      }
      if (o.isVocal !== undefined) c.isVocal = !!o.isVocal;
      if (o.lyricsText !== undefined) c.lyricsText = String(o.lyricsText || "");
      if (o.lyricsCues !== undefined) {
        if (Array.isArray(o.lyricsCues) && o.lyricsCues.length) {
          const vLyr = validateLyricsCues(o.lyricsCues, Number(c.sourceDurationSec) > 0 ? Number(c.sourceDurationSec) : undefined);
          if (!vLyr.ok) return { ok: false, error: "lyricsCues 校验失败：" + vLyr.error, issues: vLyr.issues };
          c.lyricsCues = vLyr.cues;
        } else {
          delete c.lyricsCues;
        }
      }
      if (o.instrumentCues !== undefined) {
        if (Array.isArray(o.instrumentCues) && o.instrumentCues.length) {
          c.instrumentCues = normalizeInstrumentCues(o.instrumentCues, Number(c.sourceDurationSec) > 0 ? Number(c.sourceDurationSec) : undefined);
        } else {
          delete c.instrumentCues;
        }
      }
      if (o.lyricsAligned !== undefined) c.lyricsAligned = !!o.lyricsAligned;
      if (o.muted !== undefined) c.muted = !!o.muted;
      if (o.showInPreview !== undefined) c.showInPreview = !!o.showInPreview;
      if (o.posX !== undefined) {
        if (o.posX === null || o.posX === "") delete c.posX;
        else if (Number.isFinite(Number(o.posX))) c.posX = round2(Math.max(0, Math.min(95, Number(o.posX))));
      }
      if (o.posY !== undefined) {
        if (o.posY === null || o.posY === "") delete c.posY;
        else if (Number.isFinite(Number(o.posY))) c.posY = round2(Math.max(0, Math.min(92, Number(o.posY))));
      }
      if (o.sourceDurationSec !== undefined && Number(o.sourceDurationSec) > 0) {
        c.sourceDurationSec = round3(Number(o.sourceDurationSec));
        if (hasBoundedSourceMedia(c)) {
          const spd = normalizeSpeed(c.speed);
          const maxSrcOut = c.sourceDurationSec;
          if ((Number(c.sourceInSec) || 0) > maxSrcOut - 0.1) c.sourceInSec = round3(Math.max(0, maxSrcOut - 0.1));
          if ((Number(c.sourceOutSec) || 0) > maxSrcOut) c.sourceOutSec = maxSrcOut;
          const maxDur = maxMediaDurationSec(c);
          if ((Number(c.durationSec) || 0) > maxDur) {
            c.durationSec = maxDur;
            c.sourceOutSec = round3(Math.min(maxSrcOut, (Number(c.sourceInSec) || 0) + maxDur * spd));
          }
        }
      }
      if (o.durationSec !== undefined && o.speed === undefined) {
        const st = Number(c.timelineStartSec) || 0;
        const ed = st + Math.max(0.1, Number(c.durationSec) || 0.1);
        const bounds = getNonOverlapBounds(tl, c.trackId, st, ed, c.id);
        const neighborMaxDur = Number.isFinite(bounds.maxEnd) ? Math.max(0.1, bounds.maxEnd - st) : Infinity;
        const mediaMaxDur = maxMediaDurationSec(c);
        const maxDur = Math.min(neighborMaxDur, mediaMaxDur);
        const nextDur = round3(Math.max(0.1, Math.min(maxDur, Number(o.durationSec) || c.durationSec)));
        const spd = normalizeSpeed(c.speed);
        c.durationSec = nextDur;
        const nextSrcOut = (Number(c.sourceInSec) || 0) + nextDur * spd;
        c.sourceOutSec = round3(hasBoundedSourceMedia(c) && Number(c.sourceDurationSec) > 0 ? Math.min(Number(c.sourceDurationSec), nextSrcOut) : nextSrcOut);
      }
      if (o.speed !== undefined) {
        const nextSpeed = normalizeSpeed(o.speed);
        const srcIn = Number(c.sourceInSec) || 0;
        const prevDur = Math.max(0.1, Number(c.durationSec) || 0.1);
        let srcOut = Number(c.sourceOutSec) || (srcIn + prevDur * normalizeSpeed(c.speed));
        if (hasBoundedSourceMedia(c) && Number(c.sourceDurationSec) > 0) {
          srcOut = Math.min(Number(c.sourceDurationSec), srcOut);
        }
        const srcSpan = Math.max(0.1, srcOut - srcIn);
        const st = Number(c.timelineStartSec) || 0;
        const bounds = getNonOverlapBounds(tl, c.trackId, st, st + prevDur, c.id);
        const maxDur = Number.isFinite(bounds.maxEnd) ? Math.max(0.1, bounds.maxEnd - st) : Infinity;
        const rawDur = srcSpan / nextSpeed;
        c.speed = nextSpeed;
        if (rawDur > maxDur + 0.001) {
          c.durationSec = round3(maxDur);
          c.sourceOutSec = round3(srcIn + c.durationSec * nextSpeed);
        } else {
          c.durationSec = round3(Math.max(0.1, rawDur));
          c.sourceOutSec = round3(srcOut);
        }
      }
      if (o.fadeInSec !== undefined || o.fadeOutSec !== undefined || o.durationSec !== undefined || o.speed !== undefined) {
        if (o.fadeInSec !== undefined || o.fadeOutSec !== undefined || Number(c.fadeInSec) > 0 || Number(c.fadeOutSec) > 0) {
          clampClipFades(c, o.fadeInSec, o.fadeOutSec);
        }
      }
      return { ok: true, timeline: tl, clip: c };
    }

    if (type === "move_clip") {
      const c = clips.find((x) => x && x.id === o.clipId);
      if (!c) return { ok: false, error: "片段不存在" };
      const useInsertMove = !o.allowOverlap && !!(o.rippleIntoGap || o.insertPush || o.insertMode);
      if (useInsertMove) {
        const srcTrack = (tl.tracks || []).find((t) => t && t.id === c.trackId);
        if (srcTrack && srcTrack.locked) return { ok: false, error: "轨道已锁定，无法移动片段" };
        let targetTrackId = c.trackId;
        if (o.trackId) {
          const kindHint = c.kind === "audio" ? "audio" : c.kind === "text" ? "text" : "video";
          const existingTarget = (tl.tracks || []).find((t) => t && t.id === o.trackId);
          if (existingTarget && existingTarget.locked) return { ok: false, error: "目标轨道已锁定" };
          const targetTrack = ensureTrackExists(tl, o.trackId, kindHint);
          if (targetTrack) targetTrackId = targetTrack.id;
        }
        const oldStart = Number(c.timelineStartSec) || 0;
        const desired = o.timelineStartSec !== undefined ? Math.max(0, Number(o.timelineStartSec) || 0) : oldStart;
        const plan = planTimelineMoveInsertion(tl, {
          clipId: c.id,
          targetTrackId: targetTrackId !== c.trackId ? targetTrackId : undefined,
          deltaSec: desired - oldStart,
          probeSec: o.insertAtSec,
          leadClipId: c.id,
          allowAnyKindTarget: true,
        });
        if (!plan.ok) return { ok: false, error: plan.error || "无法计算插入位置", timeline: tl };
        const movingIdSet = new Set([c.id]);
        const applied = applyMoveInsertionPlan(tl, plan, [c], movingIdSet, o);
        return {
          ok: true,
          timeline: tl,
          clip: c,
          deltaSec: plan.deltaSec,
          inserted: plan.inserted,
          insertMode: plan.mode,
          rippledShiftSec: plan.rippledShiftSec,
          shiftedClipIds: applied.shiftedClipIds,
          shiftedTrackIds: applied.shiftedTrackIds,
        };
      }
      let targetTrackId = c.trackId;
      if (o.trackId) {
        const kindHint = c.kind === "audio" ? "audio" : c.kind === "text" ? "text" : "video";
        const targetTrack = ensureTrackExists(tl, o.trackId, kindHint);
        if (targetTrack) targetTrackId = targetTrack.id;
      }
      const oldStart = Number(c.timelineStartSec) || 0;
      const desired = o.timelineStartSec !== undefined ? Math.max(0, Number(o.timelineStartSec) || 0) : oldStart;
      const dur = Math.max(0.1, Number(c.durationSec) || 0.1);
      c.timelineStartSec = o.allowOverlap ? round3(desired) : findNonOverlappingStart(tl, targetTrackId, desired, dur, c.id);
      if (o.decoupleAudioOverlays && c.kind === "audio") {
        const actualDelta = round3(c.timelineStartSec - oldStart);
        if (Math.abs(actualDelta) > 1e-4) {
          const nextOff = round3((Number(c.overlayOffsetSec) || 0) - actualDelta);
          if (Math.abs(nextOff) > 1e-4) c.overlayOffsetSec = nextOff;
          else delete c.overlayOffsetSec;
        }
      }
      c.trackId = targetTrackId;
      return { ok: true, timeline: tl, clip: c };
    }

    if (type === "move_clips") {
      const idSet = normalizeExcludeSet(o.clipIds);
      if (!idSet.size) return { ok: false, error: "缺少 clipIds" };
      const lockedTrackIds = new Set((tl.tracks || []).filter((t) => t && t.locked).map((t) => t.id));
      const moving = clips.filter((x) => x && idSet.has(x.id) && !lockedTrackIds.has(x.trackId));
      if (!moving.length) return { ok: false, error: "未找到可移动的片段" };
      const movingIdSet = new Set(moving.map((m) => m.id));
      const rawDelta = Number(o.deltaSec) || 0;
      const sameTrack = moving.every((m) => m.trackId === moving[0].trackId);
      let nextTrackId = null;
      if (o.targetTrackId && sameTrack) {
        const targetTr = tl.tracks.find((t) => t && t.id === o.targetTrackId);
        const srcKind = moving[0].kind === "audio" ? "audio" : moving[0].kind === "text" ? "text" : "video";
        if (targetTr && !targetTr.locked && targetTr.kind === srcKind) {
          nextTrackId = targetTr.id;
        }
      }
      const useInsertMove = !o.allowOverlap && !!(o.rippleIntoGap || o.insertPush || o.insertMode);
      if (useInsertMove) {
        const plan = planTimelineMoveInsertion(tl, {
          clipIds: moving.map((m) => m.id),
          targetTrackId: nextTrackId || undefined,
          deltaSec: rawDelta,
          probeSec: o.insertAtSec,
          leadClipId: o.leadClipId,
        });
        if (!plan.ok) return { ok: false, error: plan.error || "无法计算插入位置", timeline: tl };
        const applied = applyMoveInsertionPlan(tl, plan, moving, movingIdSet, o);
        return {
          ok: true,
          timeline: tl,
          deltaSec: plan.deltaSec,
          movedCount: moving.length,
          inserted: plan.inserted,
          insertMode: plan.mode,
          rippledShiftSec: plan.rippledShiftSec,
          shiftedClipIds: applied.shiftedClipIds,
          shiftedTrackIds: applied.shiftedTrackIds,
        };
      }
      let minDelta = -Infinity;
      let maxDelta = Infinity;
      for (const m of moving) {
        const st = Math.max(0, Number(m.timelineStartSec) || 0);
        const ed = st + Math.max(0.05, Number(m.durationSec) || 0);
        if (-st > minDelta) minDelta = -st;
        const trId = nextTrackId || m.trackId;
        const bounds = getNonOverlapBounds(tl, trId, st, ed, movingIdSet);
        if (bounds.minStart - st > minDelta) minDelta = bounds.minStart - st;
        if (Number.isFinite(bounds.maxEnd) && bounds.maxEnd - ed < maxDelta) maxDelta = bounds.maxEnd - ed;
      }
      // If cross-track move collided directly with stationary clips on targetTrackId, stay on original track
      if (nextTrackId && nextTrackId !== moving[0].trackId) {
        const blocked = moving.some((m) => {
          const st = Math.max(0, Number(m.timelineStartSec) || 0) + rawDelta;
          const ed = st + Math.max(0.05, Number(m.durationSec) || 0);
          return clips.some((other) => {
            if (!other || movingIdSet.has(other.id) || other.trackId !== nextTrackId) return false;
            const os = Math.max(0, Number(other.timelineStartSec) || 0);
            const oe = os + Math.max(0.05, Number(other.durationSec) || 0);
            return st < oe - 0.005 && ed > os + 0.005;
          });
        });
        if (blocked) nextTrackId = null;
      }
      const delta = minDelta <= maxDelta
        ? round3(Math.max(minDelta, Math.min(maxDelta, rawDelta)))
        : 0;
      for (const m of moving) {
        const oldStart = Number(m.timelineStartSec) || 0;
        m.timelineStartSec = round3(Math.max(0, oldStart + delta));
        if (o.decoupleAudioOverlays && m.kind === "audio") {
          const actualDelta = round3(m.timelineStartSec - oldStart);
          if (Math.abs(actualDelta) > 1e-4) {
            const nextOff = round3((Number(m.overlayOffsetSec) || 0) - actualDelta);
            if (Math.abs(nextOff) > 1e-4) m.overlayOffsetSec = nextOff;
            else delete m.overlayOffsetSec;
          }
        }
        if (nextTrackId) m.trackId = nextTrackId;
      }
      return { ok: true, timeline: tl, deltaSec: delta, movedCount: moving.length };
    }

    if (type === "trim_clip") {
      const c = clips.find((x) => x && x.id === o.clipId);
      if (!c) return { ok: false, error: "片段不存在" };
      const speed = normalizeSpeed(c.speed);
      const minDur = 0.2;
      const side = o.side === "left" ? "left" : "right";
      const curStart = Number(c.timelineStartSec) || 0;
      const curDur = Math.max(minDur, Number(c.durationSec) || minDur);
      const curEnd = curStart + curDur;
      const srcIn = Number(c.sourceInSec) || 0;
      const srcOut = Number(c.sourceOutSec) || srcIn + curDur * speed;
      const bounds = getNonOverlapBounds(tl, c.trackId, curStart, curEnd, c.id);

      if (side === "left") {
        const floorStart = Math.max(0, bounds.minStart);
        const targetStart = Math.max(floorStart, Math.min(curEnd - minDur, Number(o.toSec)));
        const deltaTl = targetStart - curStart;
        const nextSrcIn = Math.max(0, srcIn + deltaTl * speed);
        const realDelta = (nextSrcIn - srcIn) / speed;
        const prevKfs = Array.isArray(c.volumeKeyframes) && c.volumeKeyframes.length ? c.volumeKeyframes : null;
        const nextStart = round3(Math.max(floorStart, curStart + realDelta));
        const shift = nextStart - curStart;
        const vAtNewStart = prevKfs ? round2(evaluateClipVolumeAt(c, Math.max(0, shift))) : null;
        c.timelineStartSec = nextStart;
        c.sourceInSec = round3(nextSrcIn);
        c.durationSec = round3(Math.max(minDur, (srcOut - c.sourceInSec) / speed));
        if (prevKfs) {
          const hadTrimmed = prevKfs.some((k) => Number(k.t) < shift - 0.01);
          const kept = prevKfs
            .map((k) => ({ id: k.id, t: round3(Number(k.t) - shift), v: k.v }))
            .filter((k) => k.t > 0.01 && k.t <= c.durationSec);
          if (hadTrimmed || !kept.length) kept.unshift({ id: uid("vkf"), t: 0, v: vAtNewStart });
          c.volumeKeyframes = normalizeVolumeKeyframes(kept, c.durationSec);
        }
      } else {
        const prevKfs = Array.isArray(c.volumeKeyframes) && c.volumeKeyframes.length ? c.volumeKeyframes : null;
        const neighborCeilEnd = Number.isFinite(bounds.maxEnd) ? Math.max(curStart + minDur, bounds.maxEnd) : Infinity;
        const mediaMaxDur = maxMediaDurationSec(c);
        const mediaCeilEnd = Number.isFinite(mediaMaxDur) ? curStart + Math.max(0.1, mediaMaxDur) : Infinity;
        const ceilEnd = Math.min(neighborCeilEnd, mediaCeilEnd);
        const targetEnd = Math.min(ceilEnd, Math.max(curStart + minDur, Number(o.toSec)));
        const nextDur = Math.max(0.1, targetEnd - curStart);
        const vAtNewEnd = prevKfs ? round2(evaluateClipVolumeAt(c, nextDur)) : null;
        c.durationSec = round3(nextDur);
        const rawSrcOut = srcIn + nextDur * speed;
        c.sourceOutSec = round3(hasBoundedSourceMedia(c) && Number(c.sourceDurationSec) > 0 ? Math.min(Number(c.sourceDurationSec), rawSrcOut) : rawSrcOut);
        if (prevKfs) {
          const hadTrimmed = prevKfs.some((k) => Number(k.t) > c.durationSec + 0.01);
          const kept = prevKfs.filter((k) => Number(k.t) < c.durationSec - 0.01).map((k) => ({ id: k.id, t: k.t, v: k.v }));
          if (hadTrimmed || !kept.length) kept.push({ id: uid("vkf"), t: c.durationSec, v: vAtNewEnd });
          c.volumeKeyframes = normalizeVolumeKeyframes(kept, c.durationSec);
        }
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
      const speed = normalizeSpeed(c.speed);
      const leftDur = round3(at - st);
      const rightDur = round3(ed - at);
      const cutSrc = round3((Number(c.sourceInSec) || 0) + leftDur * speed);
      const prevKfs = Array.isArray(c.volumeKeyframes) && c.volumeKeyframes.length ? c.volumeKeyframes : null;
      const vCut = prevKfs ? round2(evaluateClipVolumeAt(c, leftDur)) : null;
      const right = Object.assign(clone(c), {
        id: uid("clip"),
        timelineStartSec: round3(at),
        sourceInSec: cutSrc,
        sourceOutSec: round3(cutSrc + rightDur * speed),
        durationSec: rightDur,
      });
      c.durationSec = leftDur;
      c.sourceOutSec = cutSrc;
      if (prevKfs) {
        const leftKfs = prevKfs
          .filter((k) => Number(k.t) < leftDur - 0.01)
          .map((k) => ({ id: k.id, t: Number(k.t), v: Number(k.v) }));
        leftKfs.push({ id: uid("vkf"), t: leftDur, v: vCut });
        c.volumeKeyframes = normalizeVolumeKeyframes(leftKfs, leftDur);
        const rightKfs = [{ id: uid("vkf"), t: 0, v: vCut }];
        prevKfs
          .filter((k) => Number(k.t) > leftDur + 0.01)
          .forEach((k) => rightKfs.push({ id: k.id, t: round3(Number(k.t) - leftDur), v: Number(k.v) }));
        right.volumeKeyframes = normalizeVolumeKeyframes(rightKfs, rightDur);
      }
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
        if (o.syncLock && isMainSyncKind(removed.kind)) {
          syncShiftOtherTracks(tl, removed.trackId, rStart, rStart + gap, gap, -1, null);
        }
      }
      return { ok: true, timeline: tl, removed };
    }

    if (type === "delete_clips" || type === "ripple_delete_clips") {
      const idSet = normalizeExcludeSet(o.clipIds);
      if (!idSet.size) return { ok: false, error: "缺少 clipIds" };
      const removedList = clips.filter((x) => x && idSet.has(x.id));
      if (!removedList.length) return { ok: false, error: "未找到可删除的片段" };
      if (type === "ripple_delete_clips") {
        const byTrack = new Map();
        for (const r of removedList) {
          if (!byTrack.has(r.trackId)) byTrack.set(r.trackId, []);
          byTrack.get(r.trackId).push(r);
        }
        // 先整体摘除，再按起点从后往前逐个波纹（前方坐标不受影响，同步轨不会被待删片段阻挡）
        const orderedRem = removedList.slice().sort((a, b) => (Number(b.timelineStartSec) || 0) - (Number(a.timelineStartSec) || 0));
        tl.clips = clips.filter((x) => !x || !idSet.has(x.id));
        const liveClips = tl.clips;
        for (const rem of orderedRem) {
          const gap = Math.max(0, Number(rem.durationSec) || 0);
          const rStart = Number(rem.timelineStartSec) || 0;
          for (const c of liveClips) {
            if (c && c.trackId === rem.trackId && (Number(c.timelineStartSec) || 0) >= rStart + gap - 0.01) {
              c.timelineStartSec = round3(Math.max(0, Number(c.timelineStartSec) - gap));
            }
          }
          if (o.syncLock && isMainSyncKind(rem.kind)) {
            syncShiftOtherTracks(tl, rem.trackId, rStart, rStart + gap, gap, -1, null);
          }
        }
      } else {
        tl.clips = clips.filter((x) => !x || !idSet.has(x.id));
      }
      return { ok: true, timeline: tl, removedCount: removedList.length };
    }

    if (type === "delete_gap") {
      const trId = String(o.trackId || "");
      const startSec = Math.max(0, Number(o.startSec) || 0);
      const endSec = Math.max(startSec, Number(o.endSec) || 0);
      const gapDur = round3(endSec - startSec);
      if (!trId || gapDur <= 0.01) return { ok: false, error: "空隙无效" };
      let shifted = 0;
      for (const c of clips) {
        if (c && c.trackId === trId && (Number(c.timelineStartSec) || 0) >= endSec - 0.01) {
          c.timelineStartSec = round3(Math.max(0, Number(c.timelineStartSec) - gapDur));
          shifted++;
        }
      }
      const gapTrack = (tl.tracks || []).find((t) => t && t.id === trId);
      if (o.syncLock && gapTrack && gapTrack.kind === "video") {
        shifted += syncShiftOtherTracks(tl, trId, startSec, endSec, gapDur, -1, null);
      }
      return { ok: true, timeline: tl, gapDur, shifted };
    }

    if (type === "add_track") {
      const kind = o.kind === "audio" ? "audio" : o.kind === "text" ? "text" : "video";
      const prefix = kind === "audio" ? "a" : kind === "text" ? "t" : "v";
      const tr = {
        id: o.id || `${prefix}_${Date.now().toString(36)}_${Math.floor(Math.random() * 1000).toString(36)}`,
        kind,
        name: String(o.name || nextTrackName(tl.tracks, kind)),
        muted: false,
        locked: false,
        visible: true,
        volume: 1.0,
      };
      if (kind === "text") tr.slim = true;
      const pos = o.position === "top" || o.position === "bottom"
        ? o.position
        : kind === "video" ? "top" : "bottom";
      insertTrackOrdered(tl.tracks, tr, pos);
      return { ok: true, timeline: tl, track: tr };
    }

    if (type === "delete_track") {
      const idx = tl.tracks.findIndex((t) => t && t.id === o.trackId);
      if (idx < 0) return { ok: false, error: "轨道不存在" };
      const tr = tl.tracks[idx];
      const sameCount = tl.tracks.filter((t) => t && t.kind === tr.kind).length;
      if (sameCount <= 1) return { ok: false, error: "每种类型至少保留一条轨道" };
      tl.tracks.splice(idx, 1);
      tl.clips = clips.filter((c) => !c || c.trackId !== tr.id);
      return { ok: true, timeline: tl, removedTrack: tr };
    }

    if (type === "update_track") {
      const tr = tl.tracks.find((t) => t.id === o.trackId);
      if (!tr) return { ok: false, error: "轨道不存在" };
      if (o.name !== undefined) tr.name = String(o.name);
      if (o.muted !== undefined) tr.muted = !!o.muted;
      if (o.locked !== undefined) tr.locked = !!o.locked;
      if (o.visible !== undefined) tr.visible = !!o.visible;
      if (o.volume !== undefined) tr.volume = Math.max(0, Math.min(2, Number(o.volume) || 0));
      if (o.height !== undefined) {
        if (o.height === null || Number(o.height) <= 0) delete tr.height;
        else {
          const clamped = clampTrackHeightPx(tr.kind, o.height);
          if (clamped > 0) tr.height = clamped;
        }
      }
      if (o.showLyrics !== undefined) tr.showLyrics = !!o.showLyrics;
      if (o.showInstruments !== undefined) tr.showInstruments = !!o.showInstruments;
      if (o.clipShowInPreview !== undefined && tr.kind === "text") {
        clips.forEach((c) => {
          if (c && c.trackId === tr.id) c.showInPreview = !!o.clipShowInPreview;
        });
      }
      return { ok: true, timeline: tl, track: tr };
    }

    if (type === "batch_update_tracks") {
      const wantKind = (o.kind === "audio" || o.kind === "video" || o.kind === "text") ? o.kind : "";
      const wantIds = Array.isArray(o.trackIds) && o.trackIds.length ? new Set(o.trackIds.map(String)) : null;
      const targets = tl.tracks.filter((t) => {
        if (!t) return false;
        if (wantIds && !wantIds.has(t.id)) return false;
        if (wantKind && t.kind !== wantKind) return false;
        return !!(wantIds || wantKind);
      });
      if (!targets.length) return { ok: false, error: "未匹配到可批量修改的轨道" };
      const patch = (o.patch && typeof o.patch === "object") ? o.patch : o;
      const targetIdSet = new Set(targets.map((t) => t.id));
      for (const tr of targets) {
        if (patch.muted !== undefined) tr.muted = !!patch.muted;
        if (patch.visible !== undefined) tr.visible = !!patch.visible;
        if (patch.locked !== undefined) tr.locked = !!patch.locked;
        if (patch.volume !== undefined) tr.volume = Math.max(0, Math.min(2, Number(patch.volume) || 0));
        if (patch.showLyrics !== undefined) tr.showLyrics = !!patch.showLyrics;
        if (patch.showInstruments !== undefined) tr.showInstruments = !!patch.showInstruments;
        if (patch.height !== undefined) {
          if (patch.height === null || Number(patch.height) <= 0) delete tr.height;
          else {
            const clamped = clampTrackHeightPx(tr.kind, patch.height);
            if (clamped > 0) tr.height = clamped;
          }
        }
      }
      let updatedClipCount = 0;
      if (patch.clipShowInPreview !== undefined || patch.clipMuted !== undefined || patch.clipVolume !== undefined) {
        for (const c of clips) {
          if (!c || !targetIdSet.has(c.trackId)) continue;
          if (patch.clipShowInPreview !== undefined && (c.kind === "text" || wantKind === "text")) {
            c.showInPreview = !!patch.clipShowInPreview;
          }
          if (patch.clipMuted !== undefined) c.muted = !!patch.clipMuted;
          if (patch.clipVolume !== undefined) c.volume = Math.max(0, Math.min(2, Number(patch.clipVolume) || 0));
          updatedClipCount++;
        }
      }
      return {
        ok: true,
        timeline: tl,
        updatedTrackIds: Array.from(targetIdSet),
        updatedCount: targets.length,
        updatedClipCount,
      };
    }

    if (type === "batch_update_clips") {
      const wantIds = Array.isArray(o.clipIds) && o.clipIds.length ? new Set(o.clipIds.map(String)) : null;
      const wantKind = (o.kind === "text" || o.kind === "video" || o.kind === "audio" || o.kind === "image") ? o.kind : "";
      if (!wantIds) return { ok: false, error: "缺少 clipIds 列表" };
      const targets = clips
        .filter((c) => {
          if (!c || !wantIds.has(c.id)) return false;
          if (!wantKind) return true;
          if (wantKind === "video") return c.kind === "video" || c.kind === "image";
          return c.kind === wantKind;
        })
        .sort((a, b) => (Number(a.timelineStartSec) || 0) - (Number(b.timelineStartSec) || 0));
      if (!targets.length) return { ok: false, error: "未匹配到可批量修改的片段" };
      const patch = (o.patch && typeof o.patch === "object") ? o.patch : o;
      const updatedClipIds = [];
      let skippedMoveCount = 0;

      for (const c of targets) {
        if (c.kind === "text") {
          if (patch.showInPreview !== undefined) {
            c.showInPreview = !!patch.showInPreview;
            if (c.showInPreview && patch.muted === undefined) c.muted = false;
          }
          if (patch.posX !== undefined) {
            if (patch.posX === null || patch.posX === "") delete c.posX;
            else if (Number.isFinite(Number(patch.posX))) c.posX = round2(Math.max(0, Math.min(95, Number(patch.posX))));
          }
          if (patch.posY !== undefined) {
            if (patch.posY === null || patch.posY === "") delete c.posY;
            else if (Number.isFinite(Number(patch.posY))) c.posY = round2(Math.max(0, Math.min(92, Number(patch.posY))));
          }
        }
        if (patch.muted !== undefined) c.muted = !!patch.muted;
        if (c.kind === "video" || c.kind === "audio") {
          if (patch.volume !== undefined) {
            const nv = Number(patch.volume);
            c.volume = Number.isFinite(nv) ? Math.max(0, Math.min(2, nv)) : 0;
          }
          if (patch.isVocal !== undefined && c.kind === "audio") c.isVocal = !!patch.isVocal;
        }
        if ((c.kind === "video" || c.kind === "image") && (patch.fadeInSec !== undefined || patch.fadeOutSec !== undefined)) {
          clampClipFades(c, patch.fadeInSec, patch.fadeOutSec);
        }
        if (patch.durationSec !== undefined && patch.speed === undefined) {
          const st = Number(c.timelineStartSec) || 0;
          const ed = st + Math.max(0.1, Number(c.durationSec) || 0.1);
          const bounds = getNonOverlapBounds(tl, c.trackId, st, ed, c.id);
          const neighborMaxDur = Number.isFinite(bounds.maxEnd) ? Math.max(0.1, bounds.maxEnd - st) : Infinity;
          const mediaMaxDur = maxMediaDurationSec(c);
          const maxDur = Math.min(neighborMaxDur, mediaMaxDur);
          const nextDur = round3(Math.max(0.1, Math.min(maxDur, Number(patch.durationSec) || c.durationSec)));
          const spd = normalizeSpeed(c.speed);
          c.durationSec = nextDur;
          const nextSrcOut = (Number(c.sourceInSec) || 0) + nextDur * spd;
          c.sourceOutSec = round3(hasBoundedSourceMedia(c) && Number(c.sourceDurationSec) > 0 ? Math.min(Number(c.sourceDurationSec), nextSrcOut) : nextSrcOut);
        }
        if (patch.speed !== undefined && (c.kind === "video" || c.kind === "audio")) {
          const nextSpeed = normalizeSpeed(patch.speed);
          const srcIn = Number(c.sourceInSec) || 0;
          const prevDur = Math.max(0.1, Number(c.durationSec) || 0.1);
          let srcOut = Number(c.sourceOutSec) || (srcIn + prevDur * normalizeSpeed(c.speed));
          if (hasBoundedSourceMedia(c) && Number(c.sourceDurationSec) > 0) {
            srcOut = Math.min(Number(c.sourceDurationSec), srcOut);
          }
          const srcSpan = Math.max(0.1, srcOut - srcIn);
          const st = Number(c.timelineStartSec) || 0;
          const bounds = getNonOverlapBounds(tl, c.trackId, st, st + prevDur, c.id);
          const maxDur = Number.isFinite(bounds.maxEnd) ? Math.max(0.1, bounds.maxEnd - st) : Infinity;
          const rawDur = srcSpan / nextSpeed;
          c.speed = nextSpeed;
          if (rawDur > maxDur + 0.001) {
            c.durationSec = round3(maxDur);
            c.sourceOutSec = round3(srcIn + c.durationSec * nextSpeed);
          } else {
            c.durationSec = round3(Math.max(0.1, rawDur));
            c.sourceOutSec = round3(srcOut);
          }
        }
        if (patch.trackId !== undefined && patch.trackId !== c.trackId) {
          const targetTr = tl.tracks.find((t) => t && t.id === patch.trackId);
          const expectKind = c.kind === "text" ? "text" : c.kind === "audio" ? "audio" : "video";
          if (targetTr && !targetTr.locked && targetTr.kind === expectKind) {
            const st = Math.max(0, Number(c.timelineStartSec) || 0);
            const ed = st + Math.max(0.05, Number(c.durationSec) || 0);
            const conflict = clips.some((other) => {
              if (!other || other.id === c.id || other.trackId !== targetTr.id) return false;
              const os = Math.max(0, Number(other.timelineStartSec) || 0);
              const oe = os + Math.max(0.05, Number(other.durationSec) || 0);
              return st < oe - 0.005 && ed > os + 0.005;
            });
            if (!conflict) c.trackId = targetTr.id;
            else skippedMoveCount++;
          } else {
            skippedMoveCount++;
          }
        }
        updatedClipIds.push(c.id);
      }

      tl.clips.sort((a, b) => a.timelineStartSec - b.timelineStartSec);
      return {
        ok: true,
        timeline: tl,
        updatedClipIds,
        updatedCount: updatedClipIds.length,
        skippedMoveCount,
      };
    }

    if (type === "reorder_tracks") {
      let targetKind = o.kind === "audio" || o.kind === "video" || o.kind === "text" ? o.kind : "";
      if (!targetKind && o.trackId) {
        const ref = tl.tracks.find((t) => t && t.id === o.trackId);
        if (!ref) return { ok: false, error: "轨道不存在" };
        targetKind = ref.kind;
      }
      if (!targetKind) return { ok: false, error: "缺少轨道类型 kind 或 trackId" };
      const textGroup = tl.tracks.filter((t) => t && t.kind === "text");
      const videoGroup = tl.tracks.filter((t) => t && t.kind === "video");
      const audioGroup = tl.tracks.filter((t) => t && t.kind === "audio");
      const group = targetKind === "text" ? textGroup : targetKind === "audio" ? audioGroup : videoGroup;
      let nextGroup = group.slice();

      if (Array.isArray(o.orderedIds) && o.orderedIds.length) {
        const byId = new Map(group.map((t) => [t.id, t]));
        const picked = [];
        const seen = new Set();
        for (const id of o.orderedIds) {
          if (byId.has(id) && !seen.has(id)) {
            picked.push(byId.get(id));
            seen.add(id);
          }
        }
        for (const t of group) {
          if (!seen.has(t.id)) picked.push(t);
        }
        nextGroup = picked;
      } else if (o.trackId && o.targetIndex !== undefined) {
        const fromIdx = nextGroup.findIndex((t) => t.id === o.trackId);
        if (fromIdx < 0) return { ok: false, error: "轨道不在指定类型组内" };
        const [item] = nextGroup.splice(fromIdx, 1);
        const toIdx = Math.max(0, Math.min(nextGroup.length, Number(o.targetIndex) || 0));
        nextGroup.splice(toIdx, 0, item);
      } else {
        return { ok: false, error: "需要提供 orderedIds 或 trackId + targetIndex" };
      }

      tl.tracks = targetKind === "text"
        ? nextGroup.concat(videoGroup, audioGroup)
        : targetKind === "video"
          ? textGroup.concat(nextGroup, audioGroup)
          : textGroup.concat(videoGroup, nextGroup);
      return { ok: true, timeline: tl, tracks: tl.tracks };
    }

    if (type === "set_mix") {
      tl.audioMix = Object.assign({}, tl.audioMix, o.audioMix || {});
      return { ok: true, timeline: tl };
    }

    if (type === "set_previz_track") {
      const cur = normalizePrevizTracksState(tl.previzTracks);
      const next = {
        activeMode: cur.activeMode,
        show3d: cur.show3d,
        showSketch: cur.showSketch,
        shadeMode3d: cur.shadeMode3d,
      };
      if (o.shadeMode3d !== undefined && PREVIZ_3D_SHADE_MODES.includes(o.shadeMode3d)) {
        next.shadeMode3d = o.shadeMode3d;
      }
      if (o.show3d !== undefined) {
        next.show3d = !!o.show3d;
        if (!next.show3d && next.activeMode === "3d") next.activeMode = "none";
      }
      if (o.showSketch !== undefined) {
        next.showSketch = !!o.showSketch;
        if (!next.showSketch && next.activeMode === "sketch") next.activeMode = "none";
      }
      if (o.toggleActive === "3d" || o.toggleActive === "sketch") {
        if (cur.activeMode === o.toggleActive) {
          next.activeMode = "none";
        } else {
          next.activeMode = o.toggleActive;
          if (o.toggleActive === "3d") next.show3d = true;
          else next.showSketch = true;
        }
      } else if (o.activeMode !== undefined) {
        if (o.activeMode === "3d") {
          next.activeMode = "3d";
          next.show3d = true;
        } else if (o.activeMode === "sketch") {
          next.activeMode = "sketch";
          next.showSketch = true;
        } else {
          next.activeMode = "none";
        }
      }
      tl.previzTracks = normalizePrevizTracksState(next);
      return { ok: true, timeline: tl, previzTracks: clone(tl.previzTracks) };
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
      const isRelaySrc = String(p.source || "") === "mtnode-relay";
      const relaySignedIn =
        typeof window !== "undefined" && window.MTNodeAuth && typeof window.MTNodeAuth.state === "function"
          ? !!(window.MTNodeAuth.state() || {}).signedIn
          : true;
      const relayBal = Number(p.relay && (p.relay.totalYuan != null ? p.relay.totalYuan : p.relay.balanceYuan)) || 0;
      const relayZero = isRelaySrc && (!(relayBal > 0) || !!(p.relay && p.relay.blocked));
      const relaySrcPool =
        isRelaySrc && Array.isArray(p.models) && p.models.length
          ? p.models
          : (isRelaySrc && p.relay && Array.isArray(p.relay.models) ? p.relay.models : []);
      const isRelayVid =
        isRelaySrc &&
        relaySignedIn &&
        (typeof relayVideoAllowedForClient !== "function" || relayVideoAllowedForClient()) &&
        ((p.relay && p.relay.kinds && Object.values(p.relay.kinds).some((k) => String(k).toLowerCase() === "video")) ||
          relaySrcPool.some((m) => /happywan|wan3\.0/i.test(String(m))));
      const relayVidModels = isRelayVid
        ? relaySrcPool.filter((m) => {
            const k = p.relay && p.relay.kinds ? String(p.relay.kinds[m] || "").toLowerCase() : "";
            return k === "video" || /happywan|wan3\.0/i.test(String(m));
          })
        : [];
      if (/^video_/.test(t) || relayVidModels.length > 0) {
        const vidList = /^video_/.test(t) ? (Array.isArray(p.models) ? p.models.slice() : [model]) : relayVidModels;
        const vidModel = vidList[0] || model;
        matrix.push({
          id: "prov:" + p.id,
          providerId: p.id,
          model: vidModel,
          models: vidList,
          label: `${p.name || p.id}（云端）`,
          type: t,
          category: "video",
          local: false,
          healthy: hasCred && !relayZero && !(p.relay && p.relay.blocked),
          statusText: hasCred && !relayZero && !(p.relay && p.relay.blocked)
            ? "就绪"
            : relayZero
              ? "余额为 0"
              : (p.relay && p.relay.blocked ? "余额不足" : isMcp ? "未登录" : "未配置凭据"),
          modes: ["t2v", "i2v_first", "fl2v", "r2v"],
          maxDurationSec: t === "video_kling_mcp" || t === "video_happywan" || relayVidModels.some((m) => /happywan/i.test(String(m))) ? 45 : 15,
        });
      }
      if (t === "image_openai" || (t === "text_openai" && Array.isArray(p.models) && p.models.some((m) => /image|flux|dall|gpt-image/i.test(m)))) {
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

  function buildExportEnrichedTimeline(timeline, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const src = timeline && typeof timeline === "object" ? timeline : {};
    const tracks = Array.isArray(src.tracks) ? src.tracks.map((t) => (t ? { ...t } : t)).filter(Boolean) : [];
    const clips = Array.isArray(src.clips) ? src.clips.map((c) => (c ? { ...c } : c)).filter(Boolean) : [];
    const out = { ...src, tracks, clips };

    const extraVideos = Array.isArray(o.extraVideos) ? o.extraVideos.filter((v) => v && String(v.path || "").trim()) : [];
    const hasVisualMedia = clips.some((c) => c && (c.kind === "video" || c.kind === "image") && String(c.path || "").trim());
    const sketchMode = o.includePrevizSketches;
    const shouldAddSketches = !!o.chapter && (sketchMode === true || (sketchMode === "auto" && !hasVisualMedia && extraVideos.length === 0));

    if (shouldAddSketches) {
      const pv = collectTimelinePrevizTracks(o.chapter, out);
      const skItems = Array.isArray(pv && pv.itemsSketch) ? pv.itemsSketch.filter((it) => it && String(it.path || "").trim()) : [];
      if (skItems.length) {
        let skTrackId = "previz_sketch_export";
        while (tracks.some((t) => t.id === skTrackId)) skTrackId += "_1";
        tracks.push({
          id: skTrackId,
          kind: "image",
          name: "漫画分镜预演",
          muted: true,
          locked: false,
          visible: true,
          volume: 0,
        });
        skItems.forEach((it, idx) => {
          const st = Math.max(0, Number(it.timelineStartSec) || 0);
          const dur = Math.max(0.05, Number(it.durationSec) || 1);
          clips.push({
            id: `pvsk_exp_${idx}_${it.subShotId || idx}`,
            trackId: skTrackId,
            kind: "image",
            label: String(it.label || `分镜 ${idx + 1}`),
            path: String(it.path).trim(),
            timelineStartSec: round3(st),
            sourceInSec: 0,
            sourceOutSec: round3(dur),
            durationSec: round3(dur),
            sourceDurationSec: round3(dur),
            speed: 1,
            volume: 0,
            muted: true,
          });
        });
      }
    }

    if (extraVideos.length) {
      let evTrackId = "v_extra_export";
      while (tracks.some((t) => t.id === evTrackId)) evTrackId += "_1";
      tracks.push({
        id: evTrackId,
        kind: "video",
        name: "V_视频素材",
        muted: extraVideos.every((v) => v.muted !== false),
        locked: false,
        visible: true,
        volume: 1,
      });
      extraVideos.forEach((v, idx) => {
        const st = Math.max(0, Number(v.startSec ?? v.timelineStartSec) || 0);
        const dur = Math.max(0.05, Number(v.durationSec) || 1);
        const srcIn = Math.max(0, Number(v.sourceInSec) || 0);
        const srcDur = Math.max(dur, Number(v.sourceDurationSec) || srcIn + dur);
        clips.push({
          id: `vext_exp_${idx}`,
          trackId: evTrackId,
          kind: "video",
          label: String(v.label || `视频 ${idx + 1}`),
          path: String(v.path).trim(),
          timelineStartSec: round3(st),
          sourceInSec: round3(srcIn),
          sourceOutSec: round3(srcIn + dur),
          durationSec: round3(dur),
          sourceDurationSec: round3(srcDur),
          speed: normalizeSpeed(v.speed),
          volume: v.muted ? 0 : (Number.isFinite(Number(v.volume)) ? Number(v.volume) : 0),
          muted: !!v.muted,
        });
      });
    }

    return out;
  }

  function buildSrtFromTimeline(timeline, opts) {
    const tl = timeline || {};
    const includeLyrics = !(opts && opts.includeLyrics === false);
    const entries = [];
    const seen = new Set();
    const pushEntry = (st, ed, rawText) => {
      const text = String(rawText || "").trim();
      if (!text) return;
      const s = Math.max(0, Number(st) || 0);
      const e = Math.max(s + 0.1, Number(ed) || s + 1);
      const key = `${Math.round(s * 100)}|${Math.round(e * 100)}|${text}`;
      if (seen.has(key)) return;
      seen.add(key);
      entries.push({ start: s, end: e, text });
    };

    const noteTrackIds = new Set((tl.tracks || []).filter((t) => t && t.kind === "text").map((t) => t.id));
    for (const c of tl.clips || []) {
      if (!c) continue;
      if ((c.kind === "text" || c.trackId === "t1" || noteTrackIds.has(c.trackId)) && String(c.text || c.label || "").trim()) {
        const st = Number(c.timelineStartSec) || 0;
        const ed = st + Math.max(0.3, Number(c.durationSec) || 1);
        pushEntry(st, ed, c.text || c.label);
      } else if (includeLyrics && c.kind === "audio" && Array.isArray(c.lyricsCues) && c.lyricsCues.length) {
        const projected = projectClipLyricsToTimeline(c, c.lyricsCues);
        for (const lyr of projected) {
          pushEntry(lyr.timelineStartSec, lyr.timelineEndSec, lyr.text);
        }
      }
    }

    entries.sort((a, b) => a.start - b.start || a.end - b.end);
    return entries
      .map((item, i) => `${i + 1}\n${fmtSrtTime(item.start)} --> ${fmtSrtTime(item.end)}\n${item.text}\n`)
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

  function toLocalFileUri(filePath) {
    const raw = String(filePath || "").trim();
    if (!raw) return "";
    if (/^file:\/\//i.test(raw)) return raw;
    if (/^[a-z]+:\/\//i.test(raw)) return raw;
    const norm = raw.replace(/\\/g, "/");
    if (/^[A-Za-z]:\//.test(norm)) {
      const drive = norm.slice(0, 2);
      const rest = norm.slice(2).split("/").map((seg) => encodeURIComponent(seg)).join("/");
      return `file:///${drive}${rest}`;
    }
    if (norm.startsWith("/")) {
      return `file://${norm.split("/").map((seg) => encodeURIComponent(seg)).join("/")}`;
    }
    return norm;
  }

  function resolveTimelineDims(ar) {
    const s = String(ar || "16:9");
    if (s === "9:16") return { width: 1080, height: 1920 };
    if (s === "1:1") return { width: 1080, height: 1080 };
    if (s === "21:9") return { width: 2560, height: 1080 };
    return { width: 1920, height: 1080 };
  }

  function fmtFcpxmlSec(sec) {
    const n = Math.max(0, Number(sec) || 0);
    return `${n.toFixed(3)}s`;
  }

  function volToFcpxmlDb(vol, muted) {
    if (muted) return "-96dB";
    const v = Number(vol);
    if (!Number.isFinite(v) || v <= 0.0005) return "-96dB";
    if (Math.abs(v - 1) < 0.005) return "";
    const db = Math.max(-96, Math.min(12, 20 * Math.log10(v)));
    return `${db.toFixed(1)}dB`;
  }

  function buildFcpxmlFromTimeline(timeline, title) {
    const tl = timeline || {};
    const fps = Number(tl.fps) || 24;
    const { width, height } = resolveTimelineDims(tl.aspectRatio);
    const tracks = Array.isArray(tl.tracks) ? tl.tracks : [];
    const clips = Array.isArray(tl.clips) ? tl.clips : [];
    const vTracks = tracks.filter((t) => t && (t.kind === "video" || t.kind === "image"));
    const aTracks = tracks.filter((t) => t && t.kind === "audio");
    const tTracks = tracks.filter((t) => t && t.kind === "text");
    const totalSec = Math.max(0.1, timelineDurationSec(tl));

    const assetIdByKey = new Map();
    const resLines = [];
    let nextResId = 2;
    const ensureRes = (c, isAudio) => {
      const p = String((c && c.path) || "").trim();
      const key = `${isAudio ? "a" : "v"}:${p || c.id || c.label || "placeholder"}`;
      if (assetIdByKey.has(key)) return assetIdByKey.get(key);
      const rid = `r${nextResId++}`;
      assetIdByKey.set(key, rid);
      const srcUri = p ? toLocalFileUri(p) : `placeholder://${encodeURIComponent(String(c.label || c.id || "clip"))}`;
      const srcDur = Math.max(0.1, Number(c.sourceDurationSec) || Number(c.durationSec) || 1);
      const isImg = !isAudio && (c.kind === "image" || /\.(png|jpe?g|webp|bmp|gif|avif)$/i.test(p));
      if (isAudio) {
        resLines.push(`<asset id="${rid}" name="${xmlEsc(c.label || c.id)}" start="0s" duration="${fmtFcpxmlSec(srcDur)}" hasAudio="1" audioSources="1" audioChannels="2"><media-rep kind="original-media" src="${xmlEsc(srcUri)}"/></asset>`);
      } else if (isImg) {
        resLines.push(`<asset id="${rid}" name="${xmlEsc(c.label || c.id)}" start="0s" duration="${fmtFcpxmlSec(srcDur)}" hasVideo="1" format="r1"><media-rep kind="original-media" src="${xmlEsc(srcUri)}"/></asset>`);
      } else {
        resLines.push(`<asset id="${rid}" name="${xmlEsc(c.label || c.id)}" start="0s" duration="${fmtFcpxmlSec(srcDur)}" hasVideo="1" hasAudio="1" format="r1"><media-rep kind="original-media" src="${xmlEsc(srcUri)}"/></asset>`);
      }
      return rid;
    };

    const primaryV = vTracks[0] || { id: "v1", kind: "video" };
    const extraV = vTracks.slice(1);
    const v1Clips = clips
      .filter((c) => c && c.trackId === primaryV.id)
      .sort((a, b) => (Number(a.timelineStartSec) || 0) - (Number(b.timelineStartSec) || 0));

    // Connected clips (额外视频轨 lane=+1,+2...，音频轨 lane=-1,-2...，注释 marker)
    const connectedItems = [];
    extraV.forEach((tr, idx) => {
      const lane = idx + 1;
      clips
        .filter((c) => c && c.trackId === tr.id)
        .sort((a, b) => (Number(a.timelineStartSec) || 0) - (Number(b.timelineStartSec) || 0))
        .forEach((c) => {
          const rid = ensureRes(c, false);
          connectedItems.push({
            start: Math.max(0, Number(c.timelineStartSec) || 0),
            xml: `<asset-clip name="${xmlEsc(c.label || c.id)}" ref="${rid}" lane="${lane}" offset="${fmtFcpxmlSec(c.timelineStartSec)}" start="${fmtFcpxmlSec(c.sourceInSec)}" duration="${fmtFcpxmlSec(Math.max(0.05, Number(c.durationSec) || 1))}"/>`,
          });
        });
    });
    aTracks.forEach((tr, idx) => {
      const lane = -(idx + 1);
      const trVol = Number.isFinite(Number(tr.volume)) ? Number(tr.volume) : 1;
      clips
        .filter((c) => c && c.trackId === tr.id)
        .sort((a, b) => (Number(a.timelineStartSec) || 0) - (Number(b.timelineStartSec) || 0))
        .forEach((c) => {
          const rid = ensureRes(c, true);
          const effVol = (Number.isFinite(Number(c.volume)) ? Number(c.volume) : 1) * trVol;
          const db = volToFcpxmlDb(effVol, !!(tr.muted || c.muted));
          const volXml = db ? `<adjust-volume amount="${db}"/>` : "";
          const role = tr.name ? ` audioRole="dialogue.${xmlEsc(tr.id)}"` : "";
          const xml = volXml
            ? `<asset-clip name="${xmlEsc(c.label || c.id)}" ref="${rid}" lane="${lane}" offset="${fmtFcpxmlSec(c.timelineStartSec)}" start="${fmtFcpxmlSec(c.sourceInSec)}" duration="${fmtFcpxmlSec(Math.max(0.05, Number(c.durationSec) || 1))}"${role}>${volXml}</asset-clip>`
            : `<asset-clip name="${xmlEsc(c.label || c.id)}" ref="${rid}" lane="${lane}" offset="${fmtFcpxmlSec(c.timelineStartSec)}" start="${fmtFcpxmlSec(c.sourceInSec)}" duration="${fmtFcpxmlSec(Math.max(0.05, Number(c.durationSec) || 1))}"${role}/>`;
          connectedItems.push({
            start: Math.max(0, Number(c.timelineStartSec) || 0),
            xml,
          });
        });
    });
    const noteTrackIds = new Set(tTracks.map((t) => t.id));
    const markerClips = clips
      .filter((c) => c && (c.kind === "text" || noteTrackIds.has(c.trackId)))
      .sort((a, b) => (Number(a.timelineStartSec) || 0) - (Number(b.timelineStartSec) || 0));
    const markersXml = markerClips.map((c) => {
      const txt = String(c.text || c.label || "注释").trim();
      const shortVal = txt.replace(/\s+/g, " ").slice(0, 60);
      return `<marker start="${fmtFcpxmlSec(c.timelineStartSec)}" duration="${fmtFcpxmlSec(Math.max(0.05, Number(c.durationSec) || 1))}" value="${xmlEsc(shortVal)}" note="${xmlEsc(txt)}"/>`;
    });

    // 主视频轨 Spine（显式插入 gap 保证时间轴绝对对齐，并挂载 connectedItems / markers）
    const spineParts = [];
    let cursor = 0;
    v1Clips.forEach((c) => {
      const st = Math.max(0, Number(c.timelineStartSec) || 0);
      const dur = Math.max(0.05, Number(c.durationSec) || 1);
      if (st - cursor > 0.01) {
        spineParts.push(`<gap name="Gap" offset="${fmtFcpxmlSec(cursor)}" start="0s" duration="${fmtFcpxmlSec(st - cursor)}"/>`);
      }
      const rid = ensureRes(c, false);
      spineParts.push(`<asset-clip name="${xmlEsc(c.label || c.id)}" ref="${rid}" offset="${fmtFcpxmlSec(st)}" start="${fmtFcpxmlSec(c.sourceInSec)}" duration="${fmtFcpxmlSec(dur)}"/>`);
      cursor = Math.max(cursor, st + dur);
    });
    const tailGap = totalSec - cursor;
    if (!spineParts.length || tailGap > 0.01) {
      const gapDur = Math.max(0.1, spineParts.length ? tailGap : totalSec);
      const gapOffset = spineParts.length ? cursor : 0;
      const children = connectedItems.map((x) => x.xml).concat(markersXml).join("\n              ");
      if (children) {
        spineParts.push(`<gap name="BaseGap" offset="${fmtFcpxmlSec(gapOffset)}" start="0s" duration="${fmtFcpxmlSec(gapDur)}">\n              ${children}\n            </gap>`);
      } else {
        spineParts.push(`<gap name="Gap" offset="${fmtFcpxmlSec(gapOffset)}" start="0s" duration="${fmtFcpxmlSec(gapDur)}"/>`);
      }
    } else if (connectedItems.length || markersXml.length) {
      // 把附加音视频轨与 marker 挂到首个 spine 节点内，保持 FCPXML offset 对齐
      const children = connectedItems.map((x) => x.xml).concat(markersXml).join("\n              ");
      spineParts[0] = spineParts[0].replace(/\/>$/, `>\n              ${children}\n            </asset-clip>`);
    }

    const resources = resLines.join("\n    ");
    const spine = spineParts.join("\n            ");
    return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE fcpxml>\n<fcpxml version="1.10">\n  <resources>\n    <format id="r1" name="MTNodeFormat" frameDuration="1/${fps}s" width="${width}" height="${height}"/>\n    ${resources}\n  </resources>\n  <library>\n    <event name="${xmlEsc(title || "MTNode")}">\n      <project name="${xmlEsc(title || "Timeline")}">\n        <sequence format="r1" duration="${fmtFcpxmlSec(totalSec)}" tcStart="0s" tcFormat="NDF">\n          <spine>\n            ${spine}\n          </spine>\n        </sequence>\n      </project>\n    </event>\n  </library>\n</fcpxml>\n`;
  }

  function buildOtioFromTimeline(timeline, title) {
    const tl = timeline || {};
    const fps = Number(tl.fps) || 24;
    const rawTracks = Array.isArray(tl.tracks) ? tl.tracks : [];
    const clips = Array.isArray(tl.clips) ? tl.clips : [];
    const noteTrackIds = new Set(rawTracks.filter((t) => t && t.kind === "text").map((t) => t.id));
    const tracks = rawTracks
      .filter((tr) => tr && tr.kind !== "text")
      .map((tr) => ({
        OTIO_SCHEMA: "Track.1",
        name: tr.name || tr.id,
        kind: tr.kind === "audio" ? "Audio" : "Video",
        children: clips
          .filter((c) => c && c.trackId === tr.id)
          .sort((a, b) => (Number(a.timelineStartSec) || 0) - (Number(b.timelineStartSec) || 0))
          .map((c) => ({
            OTIO_SCHEMA: "Clip.1",
            name: c.label || c.id,
            media_reference: {
              OTIO_SCHEMA: "ExternalReference.1",
              target_url: c.path ? toLocalFileUri(c.path) : "",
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
    const markers = clips
      .filter((c) => c && (c.kind === "text" || noteTrackIds.has(c.trackId)))
      .sort((a, b) => (Number(a.timelineStartSec) || 0) - (Number(b.timelineStartSec) || 0))
      .map((c) => ({
        OTIO_SCHEMA: "Marker.2",
        name: String(c.text || c.label || "注释").trim().slice(0, 60),
        color: "CYAN",
        comment: String(c.text || c.label || "").trim(),
        marked_range: {
          OTIO_SCHEMA: "TimeRange.1",
          start_time: { OTIO_SCHEMA: "RationalTime.1", value: Math.round((Number(c.timelineStartSec) || 0) * fps), rate: fps },
          duration: { OTIO_SCHEMA: "RationalTime.1", value: Math.max(1, Math.round((Number(c.durationSec) || 1) * fps)), rate: fps },
        },
      }));
    return JSON.stringify({
      OTIO_SCHEMA: "Timeline.1",
      name: title || "MTNode Timeline",
      tracks: { OTIO_SCHEMA: "Stack.1", children: tracks, markers },
    }, null, 2);
  }

  function buildDavinciResolvePythonScript() {
    return [
      "#!/usr/bin/env python3",
      "# -*- coding: utf-8 -*-",
      '"""Auto-generated by MTNode Director: create DaVinci Resolve project and import full timeline bundle."""',
      "import json",
      "import os",
      "import sys",
      "",
      "",
      "def load_dvr_module():",
      "    candidates = []",
      '    env_api = os.environ.get("RESOLVE_SCRIPT_API", "")',
      "    if env_api:",
      '        candidates.append(os.path.join(env_api, "Modules"))',
      "    if sys.platform.startswith('win'):",
      '        candidates.append(r"C:\\ProgramData\\Blackmagic Design\\DaVinci Resolve\\Support\\Developer\\Scripting\\Modules")',
      '    elif sys.platform == "darwin":',
      '        candidates.append("/Library/Application Support/Blackmagic Design/DaVinci Resolve/Developer/Scripting/Modules")',
      "    else:",
      '        candidates.append("/opt/resolve/Developer/Scripting/Modules")',
      '        candidates.append("/home/resolve/Developer/Scripting/Modules")',
      "    for mod_dir in candidates:",
      "        if os.path.isdir(mod_dir) and mod_dir not in sys.path:",
      "            sys.path.append(mod_dir)",
      "    import DaVinciResolveScript as dvr",
      "    return dvr",
      "",
      "",
      "def unique_project_name(pm, base_name):",
      "    existing = set(pm.GetProjectListInCurrentFolder() or [])",
      "    if base_name not in existing:",
      "        return base_name",
      "    idx = 2",
      '    while f"{base_name}_{idx}" in existing:',
      "        idx += 1",
      '    return f"{base_name}_{idx}"',
      "",
      "",
      "def import_bin_files(media_pool, root_folder, bin_name, paths):",
      "    valid = [p for p in paths if p and os.path.exists(p)]",
      "    if not valid:",
      "        return []",
      "    folder = media_pool.AddSubFolder(root_folder, bin_name)",
      "    if folder:",
      "        media_pool.SetCurrentFolder(folder)",
      "    items = media_pool.ImportMedia(valid) or []",
      "    return items",
      "",
      "",
      "def main():",
      '    bundle_dir = os.path.dirname(os.path.abspath(__file__))',
      '    manifest_path = os.path.join(bundle_dir, "manifest.json")',
      '    fcpxml_path = os.path.join(bundle_dir, "timeline.fcpxml")',
      '    otio_path = os.path.join(bundle_dir, "timeline.otio")',
      '    with open(manifest_path, "r", encoding="utf-8") as f:',
      "        manifest = json.load(f)",
      "",
      '    base_name = manifest.get("projectName") or "MTNode_DaVinci"',
      '    drp_path = os.path.join(bundle_dir, manifest.get("drpFileName") or f"{base_name}.drp")',
      "",
      "    try:",
      "        dvr = load_dvr_module()",
      '        resolve = dvr.scriptapp("Resolve")',
      "    except Exception as exc:",
      "        print(json.dumps({",
      '            "ok": False,',
      '            "error": f"Failed to load DaVinciResolveScript: {exc}",',
      '            "hint": "Ensure DaVinci Resolve Studio (or Resolve with external scripting enabled) is running.",',
      '            "fcpxmlPath": fcpxml_path,',
      '            "otioPath": otio_path,',
      "        }, ensure_ascii=False))",
      "        return 2",
      "",
      "    if not resolve:",
      "        print(json.dumps({",
      '            "ok": False,',
      '            "error": "Cannot connect to running DaVinci Resolve instance.",',
      '            "hint": "Launch DaVinci Resolve and enable Preferences -> System -> General -> External scripting using: Local.",',
      '            "fcpxmlPath": fcpxml_path,',
      '            "otioPath": otio_path,',
      "        }, ensure_ascii=False))",
      "        return 3",
      "",
      "    pm = resolve.GetProjectManager()",
      "    project_name = unique_project_name(pm, base_name)",
      "    proj = pm.CreateProject(project_name)",
      "    if not proj:",
      '        print(json.dumps({"ok": False, "error": f"CreateProject failed: {project_name}"}, ensure_ascii=False))',
      "        return 4",
      "",
      '    fps = manifest.get("fps") or 24',
      '    width = manifest.get("width") or 1920',
      '    height = manifest.get("height") or 1080',
      '    proj.SetSetting("timelineFrameRate", str(fps))',
      '    proj.SetSetting("timelineResolutionWidth", str(width))',
      '    proj.SetSetting("timelineResolutionHeight", str(height))',
      "",
      "    media_pool = proj.GetMediaPool()",
      "    root_folder = media_pool.GetRootFolder()",
      '    inv = manifest.get("mediaInventory") or {}',
      "    imported_items = []",
      '    imported_items.extend(import_bin_files(media_pool, root_folder, "01_Video", inv.get("videos") or []))',
      '    imported_items.extend(import_bin_files(media_pool, root_folder, "02_Audio", inv.get("audios") or []))',
      '    imported_items.extend(import_bin_files(media_pool, root_folder, "03_Images", inv.get("images") or []))',
      '    imported_items.extend(import_bin_files(media_pool, root_folder, "04_Original_Takes", inv.get("originalsAndTakes") or []))',
      "    media_pool.SetCurrentFolder(root_folder)",
      "",
      "    # Index imported items by normalized path for fallback timeline build",
      "    item_by_path = {}",
      "    for it in imported_items:",
      "        try:",
      '            fp = (it.GetClipProperty("File Path") or "").replace("\\\\", "/").lower()',
      "            if fp:",
      "                item_by_path[fp] = it",
      "        except Exception:",
      "            pass",
      "",
      "    timeline = None",
      '    tl_opts = {"timelineName": project_name, "importSourceClips": True}',
      "    if os.path.exists(fcpxml_path):",
      "        try:",
      "            timeline = media_pool.ImportTimelineFromFile(fcpxml_path, tl_opts)",
      "        except Exception:",
      "            timeline = None",
      "    if not timeline and os.path.exists(otio_path):",
      "        try:",
      "            timeline = media_pool.ImportTimelineFromFile(otio_path, tl_opts)",
      "        except Exception:",
      "            timeline = None",
      "",
      "    if not timeline:",
      "        timeline = media_pool.CreateEmptyTimeline(project_name)",
      "        if timeline:",
      "            clip_infos = []",
      '            for cl in manifest.get("clips") or []:',
      '                if cl.get("kind") == "text":',
      "                    continue",
      '                cp = (cl.get("path") or "").replace("\\\\", "/").lower()',
      "                mpi = item_by_path.get(cp)",
      "                if not mpi:",
      "                    continue",
      '                src_in = float(cl.get("sourceInSec") or 0)',
      '                dur = float(cl.get("durationSec") or 1)',
      '                spd = float(cl.get("speed") or 1)',
      '                st = float(cl.get("timelineStartSec") or 0)',
      "                clip_infos.append({",
      '                    "mediaPoolItem": mpi,',
      '                    "startFrame": int(round(src_in * fps)),',
      '                    "endFrame": int(round((src_in + dur * spd) * fps)),',
      '                    "recordFrame": int(round(st * fps)),',
      '                    "mediaType": 2 if cl.get("kind") == "audio" else 1,',
      "                })",
      "            if clip_infos:",
      "                try:",
      "                    media_pool.AppendToTimeline(clip_infos)",
      "                except Exception:",
      "                    pass",
      "",
      "    marker_count = 0",
      "    if timeline:",
      "        proj.SetCurrentTimeline(timeline)",
      '        for note in manifest.get("notes") or []:',
      '            frame_id = int(round(float(note.get("startSec") or 0) * fps))',
      '            dur_frames = max(1, int(round(float(note.get("durationSec") or 1) * fps)))',
      '            txt = str(note.get("text") or "").strip()',
      "            if txt:",
      '                if timeline.AddMarker(frame_id, "Cyan", txt[:60], txt, dur_frames):',
      "                    marker_count += 1",
      '        for cl in manifest.get("clips") or []:',
      '            if cl.get("kind") == "audio" and cl.get("lyricsCues"):',
      '                cl_start = float(cl.get("timelineStartSec") or 0)',
      '                cl_in = float(cl.get("sourceInSec") or 0)',
      '                spd = float(cl.get("speed") or 1) or 1',
      '                for cue in cl.get("lyricsCues") or []:',
      '                    c_st = float(cue.get("startSec") or 0)',
      '                    c_ed = float(cue.get("endSec") or c_st + 0.5)',
      '                    t_pos = cl_start + max(0.0, c_st - cl_in) / spd',
      '                    frame_id = int(round(t_pos * fps))',
      '                    dur_f = max(1, int(round(max(0.1, c_ed - c_st) / spd * fps)))',
      '                    l_txt = str(cue.get("text") or "").strip()',
      "                    if l_txt:",
      '                        if timeline.AddMarker(frame_id, "Green", l_txt[:60], l_txt, dur_f):',
      "                            marker_count += 1",
      "",
      "    pm.SaveProject()",
      "    exported = False",
      "    try:",
      "        exported = bool(pm.ExportProject(project_name, drp_path, False))",
      "    except Exception:",
      "        exported = False",
      "",
      "    print(json.dumps({",
      '        "ok": True,',
      '        "projectName": project_name,',
      '        "drpPath": drp_path if exported else "",',
      '        "drpExported": exported,',
      '        "timelineName": timeline.GetName() if timeline else "",',
      '        "importedMediaCount": len(imported_items),',
      '        "markerCount": marker_count,',
      '        "davinciDir": bundle_dir,',
      "    }, ensure_ascii=False))",
      "    return 0",
      "",
      "",
      'if __name__ == "__main__":',
      "    sys.exit(main())",
      "",
    ].join("\n");
  }

  function buildDavinciImportBundleFiles({ work, chapter, workDir, projectName, davinciDir, includeAllTakes } = {}) {
    const w = work || {};
    const ch = chapter || {};
    const tl = normalizeTimeline(ch.timeline, w.look);
    const fps = Number(tl.fps) || (w.look && Number(w.look.fps)) || 24;
    const ar = tl.aspectRatio || (w.look && w.look.aspectRatio) || "16:9";
    const { width, height } = resolveTimelineDims(ar);
    const rawName = String(projectName || `${w.name || "MTNode"}_${ch.title || "Chapter"}`).trim();
    const safeProjectName = rawName.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/\s+/g, "_").slice(0, 64) || "MTNode_DaVinci";
    const targetDir = String(davinciDir || (workDir ? `${String(workDir).replace(/[\\/]+$/, "")}/davinci/${safeProjectName}` : `davinci/${safeProjectName}`));
    const drpFileName = `${safeProjectName}.drp`;

    const uniq = (arr) => {
      const seen = new Set();
      const out = [];
      for (const item of arr) {
        const p = String(item || "").trim();
        if (!p) continue;
        const k = p.replace(/\\/g, "/").toLowerCase();
        if (seen.has(k)) continue;
        seen.add(k);
        out.push(p);
      }
      return out;
    };

    const clips = Array.isArray(tl.clips) ? tl.clips : [];
    const videos = uniq(clips.filter((c) => c && c.kind === "video" && c.path).map((c) => c.path));
    const audios = uniq(clips.filter((c) => c && c.kind === "audio" && c.path).map((c) => c.path));
    const images = uniq(clips.filter((c) => c && c.kind === "image" && c.path).map((c) => c.path));
    const usedSet = new Set(videos.concat(audios, images).map((p) => p.replace(/\\/g, "/").toLowerCase()));

    const extraTakes = [];
    if (includeAllTakes !== false) {
      for (const c of clips) {
        if (!c) continue;
        if (c.originalPath) extraTakes.push(c.originalPath);
        if (Array.isArray(c.postProcessHistory)) {
          for (const h of c.postProcessHistory) {
            if (!h) continue;
            if (h.fromPath) extraTakes.push(h.fromPath);
            if (h.toPath) extraTakes.push(h.toPath);
          }
        }
      }
      for (const sh of Array.isArray(ch.shots) ? ch.shots : []) {
        if (!sh || !Array.isArray(sh.takes)) continue;
        for (const tk of sh.takes) {
          if (tk && tk.path) extraTakes.push(tk.path);
        }
      }
    }
    const originalsAndTakes = uniq(extraTakes).filter((p) => !usedSet.has(p.replace(/\\/g, "/").toLowerCase()));

    const notes = extractTimelineNotes(ch);
    const totalDur = round3(timelineDurationSec(tl));
    const title = `${w.name || "MTNode"} - ${ch.title || "Timeline"}`;

    const manifest = {
      schemaVersion: "1.0",
      workId: w.id || "",
      workName: w.name || "",
      chapterId: ch.id || "",
      chapterTitle: ch.title || "",
      workDir: workDir || "",
      davinciDir: targetDir,
      projectName: safeProjectName,
      drpFileName,
      fps,
      aspectRatio: ar,
      width,
      height,
      durationSec: totalDur,
      tracks: (tl.tracks || []).map((t) => ({
        id: t.id,
        kind: t.kind,
        name: t.name,
        muted: !!t.muted,
        locked: !!t.locked,
        visible: t.visible !== false,
        volume: Number.isFinite(Number(t.volume)) ? Number(t.volume) : 1,
      })),
      clips: clips.map((c) => ({
        id: c.id,
        trackId: c.trackId,
        fromShotId: c.fromShotId || "",
        kind: c.kind,
        label: c.label || "",
        text: c.text || "",
        path: c.path || "",
        originalPath: c.originalPath || "",
        timelineStartSec: Number(c.timelineStartSec) || 0,
        durationSec: Number(c.durationSec) || 0,
        sourceInSec: Number(c.sourceInSec) || 0,
        sourceOutSec: Number(c.sourceOutSec) || 0,
        sourceDurationSec: Number(c.sourceDurationSec) || 0,
        speed: normalizeSpeed(c.speed),
        volume: Number.isFinite(Number(c.volume)) ? Number(c.volume) : 1,
        volumeKeyframes: Array.isArray(c.volumeKeyframes) ? clone(c.volumeKeyframes) : [],
        muted: !!c.muted,
        upscaleFactor: Number(c.upscaleFactor) || 0,
        fps: Number(c.fps) || 0,
        showInPreview: c.showInPreview !== false,
        posX: c.posX,
        posY: c.posY,
        lyricsCues: Array.isArray(c.lyricsCues) ? clone(c.lyricsCues) : [],
      })),
      notes,
      mediaInventory: {
        videos,
        audios,
        images,
        originalsAndTakes,
      },
    };

    const files = {
      "manifest.json": JSON.stringify(manifest, null, 2),
      "timeline.fcpxml": buildFcpxmlFromTimeline(tl, title),
      "timeline.otio": buildOtioFromTimeline(tl, title),
      "subtitles.srt": buildSrtFromTimeline(tl),
      "import_to_resolve.py": buildDavinciResolvePythonScript(),
    };

    const stats = {
      trackCount: (tl.tracks || []).length,
      videoTrackCount: (tl.tracks || []).filter((t) => t && t.kind === "video").length,
      audioTrackCount: (tl.tracks || []).filter((t) => t && t.kind === "audio").length,
      videoClipCount: clips.filter((c) => c && c.kind === "video").length,
      audioClipCount: clips.filter((c) => c && c.kind === "audio").length,
      imageClipCount: clips.filter((c) => c && c.kind === "image").length,
      noteCount: clips.filter((c) => c && c.kind === "text").length,
      originalAndTakeCount: originalsAndTakes.length,
      totalMediaCount: videos.length + audios.length + images.length + originalsAndTakes.length,
      durationSec: totalDur,
      fps,
      aspectRatio: ar,
      width,
      height,
    };

    return {
      projectName: safeProjectName,
      davinciDir: targetDir,
      drpFileName,
      files,
      mediaInventory: manifest.mediaInventory,
      stats,
    };
  }

  function buildDavinciResolveMcpPrompt({ work, chapter, workDir, projectName, davinciDir, includeAllTakes, bundleResult } = {}) {
    const w = work || {};
    const ch = chapter || {};
    const tl = normalizeTimeline(ch.timeline, w.look);
    const fps = Number(tl.fps) || (w.look && Number(w.look.fps)) || 24;
    const ar = tl.aspectRatio || (w.look && w.look.aspectRatio) || "16:9";
    const totalDur = round3(timelineDurationSec(tl));
    const safeName = String((bundleResult && bundleResult.projectName) || projectName || `${w.name || "MTNode"}_${ch.title || "Chapter"}`)
      .trim()
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
      .replace(/\s+/g, "_")
      .slice(0, 64) || "MTNode_DaVinci";
    const dir = String((bundleResult && bundleResult.davinciDir) || davinciDir || (workDir ? `${String(workDir).replace(/[\\/]+$/, "")}/davinci/${safeName}` : `<项目目录>/davinci/${safeName}`));
    const drpPath = `${dir.replace(/[\\/]+$/, "")}/${safeName}.drp`;
    const scriptPath = `${dir.replace(/[\\/]+$/, "")}/import_to_resolve.py`;
    const fcpxmlPath = `${dir.replace(/[\\/]+$/, "")}/timeline.fcpxml`;
    const otioPath = `${dir.replace(/[\\/]+$/, "")}/timeline.otio`;
    const vCnt = (tl.clips || []).filter((c) => c && c.kind === "video").length;
    const aCnt = (tl.clips || []).filter((c) => c && c.kind === "audio").length;
    const nCnt = (tl.clips || []).filter((c) => c && c.kind === "text").length;
    const alreadyExported = !!(bundleResult && bundleResult.ok);

    return [
      "# MTNode 剪辑台 → DaVinci Resolve 一键建项导入任务",
      "",
      "请将当前 MTNode 剪辑台中的全部轨道、素材、音频、注释标记及关联历史 Take / 原片，导入到 **新建的 DaVinci Resolve 项目** 中，并将工程文件（`.drp`）保存到该作品项目文件夹内。",
      "",
      "## 1. 精确标识与规格",
      `- workId: \`${w.id || ""}\`（${w.name || ""}）`,
      `- chapterId: \`${ch.id || ""}\`（${ch.title || ""}）`,
      `- 作品目录: \`${workDir || "<workDir>"}\``,
      `- 达芬奇项目名称: \`${safeName}\``,
      `- 目标项目文件夹: \`${dir}\``,
      `- 预计 .drp 路径: \`${drpPath}\``,
      `- 时间轴规格: ${ar} · ${fps}fps · 总时长 ${totalDur.toFixed(2)}s · ${tl.tracks.length} 条轨道 · 视频 ${vCnt} / 音频 ${aCnt} / 注释 ${nCnt}`,
      `- 包含历史 Take 与原片: ${includeAllTakes !== false ? "是（归入 04_Original_Takes）" : "否"}`,
      "",
      "## 2. 执行步骤",
      alreadyExported
        ? `### Step 1 — 导入包已就绪（可直接跳过或按需重新导出）\n工程包已写入 \`${dir}\`，包含 \`manifest.json\`、\`timeline.fcpxml\`、\`timeline.otio\`、\`subtitles.srt\` 与 \`import_to_resolve.py\`。`
        : [
            "### Step 1 — 通过 MCP 导出完整达芬奇导入包",
            "调用 `mtnode_director`：",
            "```json",
            JSON.stringify({
              action: "export_davinci_bundle",
              workId: w.id || "",
              chapterId: ch.id || "",
              options: {
                projectName: safeName,
                includeAllTakes: includeAllTakes !== false,
              },
            }, null, 2),
            "```",
          ].join("\n"),
      "",
      "### Step 2 — 启动 DaVinci Resolve 并执行自动建项导入脚本",
      "1. 检查 DaVinci Resolve 是否正在运行；若未运行且本机已安装，请先启动它并等待主界面就绪。",
      "2. 执行以下命令自动创建新项目、按媒体池分箱（`01_Video` / `02_Audio` / `03_Images` / `04_Original_Takes`）导入所有素材、载入多轨时间轴与注释/歌词标记，并导出 `.drp` 到目标项目文件夹：",
      "```bash",
      `python "${scriptPath}"`,
      "```",
      "",
      "### Step 3 — 若 Resolve 免费版限制外部脚本时的回退方案",
      `- 若脚本返回无法连接或外部脚本受限，请在 DaVinci Resolve 内打开脚本控制台或将 \`import_to_resolve.py\` 放入 Resolve \`Scripts/Utility\` 目录运行；`,
      `- 或直接在 Resolve 中新建项目 \`${safeName}\`，通过 **File → Import → Timeline** 导入 \`${fcpxmlPath}\`（备用：\`${otioPath}\`），再将 \`manifest.json\` 中的 \`mediaInventory\` 全量导入对应媒体池分箱，最后 Export Project 至 \`${drpPath}\`。`,
      "",
      "## 3. 完成后汇报",
      "请汇报：新建的达芬奇项目名称、`.drp` 保存路径、导入的媒体数量与时间轴轨道/标记统计，以及任何缺失文件或告警。",
    ].join("\n");
  }

  const JY_PLACEHOLDER = "##_draftpath_placeholder_0E685133-18CE-45ED-8CB8-2904A212EC80_##";
  const JY_PHOTO_DURATION_US = 10800000000;
  const JY_MATERIAL_KEYS = [
    "ai_generate_holders", "ai_text_effects", "ai_translates",
    "audio_balances", "audio_effects", "audio_fades", "audio_pannings", "audio_pitch_shifts", "audio_track_indexes", "audios",
    "beats", "canvases", "chromas", "color_curves", "common_mask",
    "digital_human_model_dressing", "digital_humans", "drafts", "effects", "flowers", "green_screens",
    "handwrites", "hsl", "hsl_curves", "images", "log_color_wheels", "loudnesses",
    "manual_beautys", "manual_deformations", "material_animations", "material_colors", "multi_language_refs",
    "placeholder_infos", "placeholders", "plugin_effects", "primary_color_wheels", "realtime_denoises",
    "shapes", "smart_crops", "smart_relights", "sound_channel_mappings", "speeds", "stickers",
    "tail_leaders", "text_templates", "texts", "time_marks", "transitions",
    "video_effects", "video_radius", "video_shadows", "video_strokes", "video_trackings", "videos",
    "vocal_beautifys", "vocal_separations",
  ];

  function createJianyingHexIdFactory() {
    const used = new Set();
    let seq = 1;
    return () => {
      for (let attempt = 0; attempt < 16; attempt++) {
        let hex = "";
        if (typeof crypto !== "undefined" && crypto && typeof crypto.getRandomValues === "function") {
          const buf = new Uint8Array(16);
          crypto.getRandomValues(buf);
          hex = Array.from(buf, (b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
        } else {
          const raw = `${Date.now().toString(16)}${(seq++).toString(16)}${Math.random().toString(16).slice(2)}${Math.random().toString(16).slice(2)}`;
          hex = raw.replace(/[^0-9a-f]/gi, "0").slice(0, 32).padEnd(32, "0").toUpperCase();
        }
        if (hex.length === 32 && !used.has(hex)) {
          used.add(hex);
          return hex;
        }
      }
      const fallback = (`${Date.now().toString(16)}${(seq++).toString(16)}`).padStart(32, "0").slice(-32).toUpperCase();
      used.add(fallback);
      return fallback;
    };
  }

  function sanitizeJianyingFileName(name, fallbackBase, ext) {
    const clean = String(name || "")
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
      .replace(/\s+/g, "_")
      .replace(/^\.+|\.+$/g, "")
      .slice(0, 80);
    const e = String(ext || "");
    if (!clean) return `${fallbackBase}${e}`;
    if (e && !clean.toLowerCase().endsWith(e.toLowerCase())) return `${clean}${e}`;
    return clean;
  }

  function buildJianyingDraftFromTimeline(timeline, title, opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const tl = timeline || {};
    const ar = tl.aspectRatio || "16:9";
    const { width, height } = resolveTimelineDims(ar);
    const fps = Number(tl.fps) || 24.0;
    const includeLyrics = o.includeLyrics !== false;
    const includeNotes = o.includeNotes !== false;
    const us = (s) => Math.max(0, Math.round((Number(s) || 0) * 1000000));
    const genId = createJianyingHexIdFactory();
    const draftId = genId();
    const draftName = String(o.draftName || title || "MTNode_Timeline")
      .trim()
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_")
      .replace(/^\.+|\.+$/g, "") || "MTNode_Timeline";

    const materials = {};
    for (const k of JY_MATERIAL_KEYS) materials[k] = [];
    const videos = materials.videos;
    const audios = materials.audios;
    const texts = materials.texts;

    // 打包清单去重：按 sourcePath + bucket 复用同一份素材文件
    const packedByKey = new Map();
    const usedDestByBucket = { video: new Set(), audio: new Set(), image: new Set() };
    const packedAssets = [];

    const registerPackedAsset = (srcPath, bucket, kind, fallbackExt, label) => {
      const p = String(srcPath || "").trim();
      if (!p) return { placeholderPath: "", relPath: "", destName: "", srcPath: "", metetype: kind === "audio" ? "music" : (kind === "photo" ? "photo" : "video") };
      const normKey = `${bucket}:${p.replace(/\\/g, "/").toLowerCase()}`;
      if (packedByKey.has(normKey)) return packedByKey.get(normKey);
      const base = p.split(/[\\/]/).pop() || "";
      const extMatch = base.match(/(\.[a-z0-9]{1,8})$/i);
      const ext = extMatch ? extMatch[1].toLowerCase() : fallbackExt;
      const stemRaw = extMatch ? base.slice(0, -ext.length) : (base || label || kind);
      let candidate = sanitizeJianyingFileName(stemRaw, `${kind}_${packedAssets.length + 1}`, ext);
      const usedSet = usedDestByBucket[bucket] || (usedDestByBucket[bucket] = new Set());
      if (usedSet.has(candidate.toLowerCase())) {
        const stemOnly = candidate.slice(0, -ext.length);
        let idx = 1;
        while (usedSet.has(`${stemOnly}_${idx}${ext}`.toLowerCase())) idx++;
        candidate = `${stemOnly}_${idx}${ext}`;
      }
      usedSet.add(candidate.toLowerCase());
      const relPath = `./Resources/local/${bucket}/${candidate}`;
      const placeholderPath = `${JY_PLACEHOLDER}/Resources/local/${bucket}/${candidate}`;
      const metetype = kind === "audio" ? "music" : (kind === "photo" ? "photo" : "video");
      const entry = { srcPath: p, bucket, destName: candidate, relPath, placeholderPath, metetype, materialIds: [] };
      packedByKey.set(normKey, entry);
      packedAssets.push(entry);
      return entry;
    };

    const makeSegment = ({ matId, targetStartUs, targetDurUs, sourceStartUs, sourceDurUs, speed, volume, visible, transformY }) => ({
      id: genId(),
      material_id: matId,
      target_timerange: { start: Math.max(0, Math.round(targetStartUs)), duration: Math.max(1, Math.round(targetDurUs)) },
      source_timerange: { start: Math.max(0, Math.round(sourceStartUs)), duration: Math.max(1, Math.round(sourceDurUs)) },
      speed: speed,
      volume: volume,
      last_nonzero_volume: volume > 0 ? volume : 1.0,
      visible: visible !== false,
      render_index: 2,
      track_render_index: 0,
      clip: {
        alpha: 1.0,
        flip: { horizontal: false, vertical: false },
        rotation: 0.0,
        scale: { x: 1.0, y: 1.0 },
        transform: { x: 0.0, y: Number(transformY) || 0.0 },
      },
      uniform_scale: { on: true, value: 1.0 },
      hdr_settings: { intensity: 1.0, mode: 1, nits: 1000 },
      common_keyframes: [],
      keyframe_refs: [],
      extra_material_refs: [],
      is_placeholder: false,
      template_scene: "default",
    });

    const fontSize = width >= height ? 9.0 : 8.5;
    const makeTextMaterial = (text, textType) => {
      const str = String(text || "");
      const matId = genId();
      const contentObj = {
        text: str,
        styles: [{
          fill: {
            alpha: 1.0,
            content: {
              render_type: "solid",
              solid: { alpha: 1.0, color: [1.0, 1.0, 1.0] },
            },
          },
          font: { id: "", path: "" },
          range: [0, str.length], // JS String.length is UTF-16 code units
          size: fontSize,
        }],
      };
      texts.push({
        id: matId,
        type: textType === "subtitle" ? "subtitle" : "text",
        alignment: 1,
        font_size: fontSize,
        text_color: "#FFFFFF",
        line_spacing: 0.02,
        letter_spacing: 0.0,
        check_flag: 15,
        content: JSON.stringify(contentObj),
      });
      return matId;
    };

    const rawTracks = Array.isArray(tl.tracks) ? tl.tracks : [];
    const rawClips = Array.isArray(tl.clips) ? tl.clips : [];

    // 拆分成 5 个语义层级：audio < video < image(photo) < subtitle(lyrics) < text(notes)
    const audioItemsByTrack = [];
    const videoItemsByTrack = [];
    const imageItemsByTrack = [];
    const noteItemsByTrack = [];
    const lyricItems = [];

    for (const tr of rawTracks) {
      if (!tr) continue;
      const trClips = rawClips.filter((c) => c && c.trackId === tr.id);
      if (!trClips.length) continue;

      if (tr.kind === "audio") {
        const list = [];
        for (const c of trClips) {
          const stUs = us(c.timelineStartSec);
          const durUs = Math.max(1, us(c.durationSec));
          const spd = normalizeSpeed(c.speed);
          const srcInUs = us(c.sourceInSec);
          const srcDurUs = Math.max(1, Math.round(durUs * spd));
          const matSrcDurUs = Math.max(srcInUs + srcDurUs, us(c.sourceDurationSec || c.durationSec));
          const muted = !!(tr.muted || c.muted);
          const trVol = Number.isFinite(Number(tr.volume)) ? Number(tr.volume) : 1;
          const clVol = Number.isFinite(Number(c.volume)) ? Number(c.volume) : 1;
          const effVol = muted ? 0.0 : Math.max(0.0, Math.min(2.0, Math.round(trVol * clVol * 1000) / 1000));
          const matId = genId();
          const packed = registerPackedAsset(c.path, "audio", "audio", ".mp3", c.label || c.id);
          if (packed.srcPath) packed.materialIds.push(matId);
          audios.push({
            id: matId,
            type: "music",
            path: packed.placeholderPath,
            material_name: c.label || c.id,
            name: c.label || c.id,
            duration: matSrcDurUs,
          });
          list.push({
            startUs: stUs,
            endUs: stUs + durUs,
            segment: makeSegment({
              matId,
              targetStartUs: stUs,
              targetDurUs: durUs,
              sourceStartUs: srcInUs,
              sourceDurUs: srcDurUs,
              speed: spd,
              volume: effVol,
              visible: tr.visible !== false,
              transformY: 0.0,
            }),
          });
          if (includeLyrics && Array.isArray(c.lyricsCues) && c.lyricsCues.length) {
            const projected = projectClipLyricsToTimeline(c, c.lyricsCues);
            for (const lyr of projected) {
              const lText = String(lyr.text || "").trim();
              if (!lText) continue;
              const lSt = us(lyr.timelineStartSec);
              const lDur = Math.max(1, us(lyr.durationSec));
              const matIdL = makeTextMaterial(lText, "subtitle");
              lyricItems.push({
                startUs: lSt,
                endUs: lSt + lDur,
                segment: makeSegment({
                  matId: matIdL,
                  targetStartUs: lSt,
                  targetDurUs: lDur,
                  sourceStartUs: 0,
                  sourceDurUs: lDur,
                  speed: 1.0,
                  volume: 1.0,
                  visible: true,
                  transformY: -0.78,
                }),
              });
            }
          }
        }
        if (list.length) audioItemsByTrack.push({ name: tr.name || "audio", type: "audio", items: list });
      } else if (tr.kind === "video" || tr.kind === "image") {
        const vList = [];
        const imgList = [];
        for (const c of trClips) {
          const isPhoto = tr.kind === "image" || c.kind === "image" || /\.(png|jpe?g|webp|bmp|gif|avif)$/i.test(String(c.path || ""));
          const stUs = us(c.timelineStartSec);
          const durUs = Math.max(1, us(c.durationSec));
          const spd = isPhoto ? 1.0 : normalizeSpeed(c.speed);
          const srcInUs = isPhoto ? 0 : us(c.sourceInSec);
          const srcDurUs = isPhoto ? durUs : Math.max(1, Math.round(durUs * spd));
          const matDurUs = isPhoto ? JY_PHOTO_DURATION_US : Math.max(srcInUs + srcDurUs, us(c.sourceDurationSec || c.durationSec));
          const muted = isPhoto ? true : !!(tr.muted || c.muted);
          const effVol = muted ? 0.0 : Math.max(0.0, Math.min(2.0, Number.isFinite(Number(c.volume)) ? Number(c.volume) : 1.0));
          const matId = genId();
          const bucket = isPhoto ? (tr.kind === "image" ? "image" : "video") : "video";
          const packed = registerPackedAsset(c.path, bucket, isPhoto ? "photo" : "video", isPhoto ? ".jpg" : ".mp4", c.label || c.id);
          if (packed.srcPath) packed.materialIds.push(matId);
          videos.push({
            id: matId,
            type: isPhoto ? "photo" : "video",
            path: packed.placeholderPath,
            material_name: c.label || c.id,
            duration: matDurUs,
            width,
            height,
          });
          const item = {
            startUs: stUs,
            endUs: stUs + durUs,
            segment: makeSegment({
              matId,
              targetStartUs: stUs,
              targetDurUs: durUs,
              sourceStartUs: srcInUs,
              sourceDurUs: srcDurUs,
              speed: spd,
              volume: effVol,
              visible: tr.visible !== false,
              transformY: 0.0,
            }),
          };
          if (isPhoto) imgList.push(item);
          else vList.push(item);
        }
        if (vList.length) videoItemsByTrack.push({ name: tr.name || "video", type: "video", items: vList });
        if (imgList.length) imageItemsByTrack.push({ name: tr.name || "image", type: "video", items: imgList });
      } else if (tr.kind === "text" && includeNotes) {
        const list = [];
        for (const c of trClips) {
          const tStr = String(c.text || c.label || "").trim();
          if (!tStr) continue;
          const stUs = us(c.timelineStartSec);
          const durUs = Math.max(1, us(c.durationSec));
          const matId = makeTextMaterial(tStr, "text");
          list.push({
            startUs: stUs,
            endUs: stUs + durUs,
            segment: makeSegment({
              matId,
              targetStartUs: stUs,
              targetDurUs: durUs,
              sourceStartUs: 0,
              sourceDurUs: durUs,
              speed: 1.0,
              volume: 1.0,
              visible: c.showInPreview !== false && tr.visible !== false,
              transformY: 0.78,
            }),
          });
        }
        if (list.length) noteItemsByTrack.push({ name: tr.name || "text", type: "text", items: list });
      }
    }

    // 半开区间无重叠自动分轨
    const tracksOut = [];
    const flagCountByType = { audio: 0, video: 0, text: 0 };
    const usedTrackNames = new Set();
    const allocTrackName = (base) => {
      const clean = String(base || "track").trim() || "track";
      if (!usedTrackNames.has(clean)) { usedTrackNames.add(clean); return clean; }
      let idx = 1;
      while (usedTrackNames.has(`${clean}-${idx}`)) idx++;
      const nm = `${clean}-${idx}`;
      usedTrackNames.add(nm);
      return nm;
    };

    const emitNonOverlappingTracks = (baseName, jyType, items) => {
      if (!items || !items.length) return;
      const sorted = items.slice().sort((a, b) => a.startUs - b.startUs || a.endUs - b.endUs);
      const lanes = [];
      for (const it of sorted) {
        let placed = false;
        for (const lane of lanes) {
          if (it.startUs >= lane.endUs) {
            lane.segments.push(it.segment);
            lane.endUs = it.endUs;
            placed = true;
            break;
          }
        }
        if (!placed) {
          lanes.push({ endUs: it.endUs, segments: [it.segment] });
        }
      }
      for (const lane of lanes) {
        const count = flagCountByType[jyType] || 0;
        flagCountByType[jyType] = count + 1;
        tracksOut.push({
          attribute: 0,
          flag: count === 0 ? 0 : 2,
          id: genId(),
          is_default_name: true,
          name: allocTrackName(baseName),
          segments: lane.segments,
          type: jyType,
        });
      }
    };

    for (const g of audioItemsByTrack) emitNonOverlappingTracks(g.name, "audio", g.items);
    for (const g of videoItemsByTrack) emitNonOverlappingTracks(g.name, "video", g.items);
    for (const g of imageItemsByTrack) emitNonOverlappingTracks(g.name, "video", g.items);
    if (lyricItems.length) emitNonOverlappingTracks("subtitle", "text", lyricItems);
    for (const g of noteItemsByTrack) emitNonOverlappingTracks(g.name, "text", g.items);

    let maxEndUs = us(timelineDurationSec(tl));
    for (const tr of tracksOut) {
      for (const seg of tr.segments) {
        const ed = seg.target_timerange.start + seg.target_timerange.duration;
        if (ed > maxEndUs) maxEndUs = ed;
      }
    }

    const emptyPlatform = {
      app_id: 3704,
      app_source: "lv",
      app_version: "5.9.5-beta1",
      device_id: "",
      hard_disk_id: "",
      mac_address: "",
      os: "windows",
      os_version: "10.0",
    };

    const content = {
      canvas_config: { background: null, width, height, ratio: "original" },
      color_space: 0,
      config: {
        adjust_max_index: 1,
        attachment_info: [],
        combination_max_index: 1,
        export_range: null,
        extract_audio_last_index: 1,
        hdr_vivid: false,
        lyrics_recognition_id: "",
        lyrics_sync: true,
        lyrics_taskinfo: [],
        maintrack_adsorb: true,
        material_save_mode: 0,
        multi_language_current: "none",
        multi_language_list: [],
        multi_language_main: "none",
        multi_language_mode: "none",
        original_sound_last_index: 1,
        record_audio_last_index: 1,
        sticker_max_index: 1,
        subtitle_keywords_config: null,
        subtitle_recognition_id: "",
        subtitle_sync: true,
        subtitle_taskinfo: [],
        system_font_list: [],
        use_float_render: false,
        video_mute: false,
        voice_change_sync: false,
        zoom_info_params: null,
      },
      cover: null,
      create_time: 0,
      draft_type: "video",
      duration: maxEndUs,
      extra_info: null,
      fps,
      free_render_index_mode_on: false,
      function_assistant_info: {
        audio_noise_segid_list: [],
        auto_adjust: false,
        auto_adjust_fixed: false,
        auto_adjust_fixed_value: 50.0,
        auto_adjust_segid_list: [],
        auto_caption: false,
        auto_caption_segid_list: [],
        auto_caption_template_id: "",
        caption_opt: false,
        caption_opt_segid_list: [],
        color_correction: false,
        color_correction_fixed: false,
        color_correction_fixed_value: 50.0,
        color_correction_segid_list: [],
        deflicker_segid_list: [],
        enhance_quality: false,
        enhance_quality_fixed: false,
        enhance_quality_segid_list: [],
        enhance_voice_segid_list: [],
        enhande_voice: false,
        enhande_voice_fixed: false,
        eye_correction: false,
        eye_correction_segid_list: [],
        fixed_rec_applied: false,
        fps: { den: 1, num: 0 },
        normalize_loudness: false,
        normalize_loudness_audio_denoise_segid_list: [],
        normalize_loudness_fixed: false,
        normalize_loudness_segid_list: [],
        retouch: false,
        retouch_fixed: false,
        retouch_segid_list: [],
        smart_rec_applied: false,
        smart_segid_list: [],
        smooth_slow_motion: false,
        smooth_slow_motion_fixed: false,
        video_noise_segid_list: [],
      },
      group_container: null,
      id: draftId,
      is_drop_frame_timecode: false,
      keyframe_graph_list: [],
      keyframes: { adjusts: [], audios: [], effects: [], filters: [], handwrites: [], stickers: [], texts: [], videos: [] },
      last_modified_platform: { ...emptyPlatform },
      lyrics_effects: [],
      materials,
      mixed_track_mode_on: false,
      mutable_config: null,
      name: draftName,
      new_version: "111.0.0",
      path: "",
      platform: { ...emptyPlatform },
      relationships: [],
      render_index_track_mode_on: false,
      retouch_cover: null,
      smart_ads_info: { draft_url: "", page_from: "", routine: "" },
      source: "default",
      static_cover_image_path: "",
      time_marks: null,
      tracks: tracksOut,
      uneven_animation_template_info: { composition: "", content: "", order: "", sub_template_info_list: [] },
      update_time: 0,
      version: 360000,
    };

    const nowMs = Date.now();
    const meta = {
      draft_id: draftId,
      draft_name: draftName,
      draft_fold_path: "",
      draft_root_path: "",
      tm_duration: maxEndUs,
      tm_draft_create: nowMs,
      tm_draft_modified: nowMs,
      draft_timeline_materials_size_: 0,
      draft_materials: [
        { type: 0, value: [] },
        { type: 1, value: [] },
        { type: 2, value: [] },
        { type: 3, value: [] },
        { type: 6, value: [] },
        { type: 7, value: [] },
        { type: 8, value: [] },
      ],
      source: "MTNode-Director",
    };

    const contentStr = JSON.stringify(content, null, 2);
    return {
      draft_id: draftId,
      draft_name: draftName,
      draft_content: contentStr,
      draft_info: contentStr,
      draft_meta_info: JSON.stringify(meta, null, 2),
      packedAssets,
      stats: {
        trackCount: tracksOut.length,
        videoMaterialCount: videos.filter((v) => v.type === "video").length,
        photoMaterialCount: videos.filter((v) => v.type === "photo").length,
        audioMaterialCount: audios.length,
        subtitleCount: texts.filter((t) => t.type === "subtitle").length,
        noteTextCount: texts.filter((t) => t.type === "text").length,
        packedAssetCount: packedAssets.length,
        durationSec: round3(maxEndUs / 1000000),
      },
      _contentObj: content,
      _metaObj: meta,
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

  /* ── 漫画分镜生图提示词与 MCP 指令生成器 ─────────────────────────────── */
  function sketchStyleMetaOf(styleId) {
    return SKETCH_STYLES.find((s) => s.id === styleId) || SKETCH_STYLES[0];
  }

  function buildSubShotSketchPrompt(ctx) {
    const o = ctx && typeof ctx === "object" ? ctx : {};
    const custom = String(o.customPrompt || "").trim();
    if (custom) return custom;
    const work = o.work || {};
    const chapter = o.chapter || null;
    const shot = o.shot || {};
    const ss = o.subShot || {};
    const style = sketchStyleMetaOf(o.style || (ss.sketch && ss.sketch.style) || "storyboard_bw");
    const sz = shotSizeInfo(ss.shotSize || shot.shotSize);
    const mv = cameraMoveInfo(ss.cameraMove || shot.cameraMove);
    const angle = String(ss.cameraAngle || shot.cameraAngle || "平视").trim();
    const focal = String(ss.focalLength || shot.focalLength || "50mm").trim();
    const light = String(ss.lighting || shot.lighting || "自然柔和日光").trim();
    const desc = String(ss.description || shot.storyDesc || ss.title || shot.title || "").trim();
    const dlg = String(ss.dialogue || "").trim();
    const aspect = (work.look && work.look.aspectRatio) || "16:9";

    const effAssets = Array.isArray(o.effAssets)
      ? o.effAssets
      : (chapter ? getChapterEffectiveAssets(work, chapter) : ((work.global && work.global.assets) || []));
    const matchedAssets = [];
    const seen = new Set();
    const hRe = new RegExp(ASSET_REF_RE.source, "g");
    let hm;
    while ((hm = hRe.exec(desc))) {
      const a = findAssetByHandle(hm[1], effAssets, shot);
      if (a && a.id && !seen.has(a.id)) { seen.add(a.id); matchedAssets.push(a); }
    }
    if (!matchedAssets.length) {
      for (const r of Array.isArray(shot.refs) ? shot.refs : []) {
        if (!r || !r.assetId || seen.has(r.assetId)) continue;
        const a = findAssetByIdOrAlias(effAssets, r.assetId);
        if (a) { seen.add(a.id); matchedAssets.push(a); }
        if (matchedAssets.length >= 4) break;
      }
    }
    const cleanDesc = desc.replace(/@([^\s@，。！？；：、“”‘’（）()\[\],.;:!?"'<>【】|]{1,32})/g, (full, h) => {
      const a = findAssetByHandle(h, effAssets, shot);
      return a ? a.name : h;
    });
    const refNotes = matchedAssets.slice(0, 4).map((a) => {
      const brief = String(a.appearancePrompt || a.description || "").replace(/\s+/g, " ").trim().slice(0, 72);
      return brief ? `${a.name}（${brief}）` : a.name;
    }).filter(Boolean);

    const parts = [
      style.prompt,
      `aspect ratio ${aspect}`,
      `Single storyboard panel, ${sz.label} (${sz.en}), ${angle}, ${focal} lens, camera move ${mv.label} (${mv.en}), lighting: ${light}.`,
    ];
    if (cleanDesc) parts.push(`Scene action: ${cleanDesc}.`);
    if (refNotes.length) parts.push(`Subject/setting notes: ${refNotes.join("; ")}.`);
    if (dlg) parts.push(`Moment beats (visual mood only, do NOT draw speech bubbles or text): ${dlg.slice(0, 60)}.`);
    return parts.join(" ");
  }

  function buildSketchPrevizMcpPrompt(ctx) {
    const o = ctx && typeof ctx === "object" ? ctx : {};
    const work = o.work || {};
    const chapter = o.chapter || null;
    const shot = o.shot || {};
    const targetSub = o.subShot || null;
    const style = sketchStyleMetaOf(o.style || (targetSub && targetSub.sketch && targetSub.sketch.style) || "storyboard_bw");
    const tl = computeSubShotTimeline(shot);
    const spans = targetSub
      ? tl.spans.filter((sp) => sp.subShot && sp.subShot.id === targetSub.id)
      : tl.spans;
    const effAssets = Array.isArray(o.effAssets)
      ? o.effAssets
      : (chapter ? getChapterEffectiveAssets(work, chapter) : ((work.global && work.global.assets) || []));

    const listLines = spans.map((sp) => {
      const ss = sp.subShot;
      const d = String(ss.description || "").replace(/\s+/g, " ").trim().slice(0, 120);
      return `- 分镜 #${sp.order} \`${ss.id}\` [${sp.startSec.toFixed(2)}s–${sp.endSec.toFixed(2)}s] | ${shotSizeInfo(ss.shotSize).label} / ${cameraMoveInfo(ss.cameraMove).label} / ${ss.cameraAngle || "平视"} / ${ss.focalLength || "50mm"} / ${ss.lighting || "自然柔和日光"} | ${ss.title || ""}${d ? "：" + d : ""}`;
    });

    const sampleSub = (spans[0] && spans[0].subShot) || targetSub || {};
    const samplePrompt = buildSubShotSketchPrompt({ work, chapter, shot, subShot: sampleSub, effAssets, style: style.id });

    return [
      `# MTNode 漫画分镜预演任务（MCP: \`mtnode_director\`）`,
      ``,
      `请为下方指定的分镜生成 **${style.label}** 风格的导演手绘分镜图示，并写回 MTNode 导演台。`,
      `**严禁直接手改 project.json；所有持久化与刷新必须通过 \`mtnode_director\` 完成。**`,
      ``,
      `## 1. 精确标识（原样透传）`,
      `- workId: \`${work.id || ""}\`（${work.name || ""}）`,
      `- chapterId: \`${(chapter && chapter.id) || ""}\`（${(chapter && chapter.title) || ""}）`,
      `- shotId: \`${shot.id || ""}\`（片段 \`${shot.code || ""}\` · ${shot.title || ""}）`,
      `- 画风: \`${style.id}\`（${style.label}）`,
      ``,
      `## 2. 待制作分镜（共 ${spans.length} 张）`,
      ...listLines,
      ``,
      `## 3. 执行方式（任选其一）`,
      `### 方式 A — 直接调用 MTNode 生图引擎`,
      "```json",
      JSON.stringify(spans.length === 1
        ? {
            action: "previz_sketch_generate",
            workId: work.id || "",
            chapterId: (chapter && chapter.id) || "",
            shotId: shot.id || "",
            data: { subShotId: sampleSub.id || "", style: style.id, prompt: samplePrompt, useRefs: true },
          }
        : {
            action: "previz_sketch_batch_generate",
            workId: work.id || "",
            chapterId: (chapter && chapter.id) || "",
            shotId: shot.id || "",
            data: { subShotIds: spans.map((sp) => sp.subShot.id), style: style.id, useRefs: true, skipExisting: false },
          }, null, 2),
      "```",
      ``,
      `### 方式 B — 使用 Agent 自带生图工具出图后写回`,
      "```json",
      JSON.stringify({
        action: "previz_sketch_upsert",
        workId: work.id || "",
        chapterId: (chapter && chapter.id) || "",
        shotId: shot.id || "",
        data: {
          subShotId: sampleSub.id || "",
          importSrcPath: "<生成图片的本机绝对路径（或改传 base64）>",
          style: style.id,
          prompt: samplePrompt,
          model: "<模型名>",
        },
      }, null, 2),
      "```",
      ``,
      `## 4. 完成后刷新界面`,
      "```json",
      JSON.stringify({
        action: "refresh_ui",
        workId: work.id || "",
        chapterId: (chapter && chapter.id) || "",
        shotId: shot.id || "",
        data: { tab: "chapter", chapterSubTab: "storyboard" },
      }, null, 2),
      "```",
    ].join("\n");
  }

  function buildBatchPrevizMcpPrompt(ctx) {
    const o = ctx && typeof ctx === "object" ? ctx : {};
    const mode = o.mode === "3d" ? "3d" : "sketch";
    const work = o.work || {};
    const chapter = o.chapter || null;
    const targets = Array.isArray(o.targets) ? o.targets : [];
    const style = sketchStyleMetaOf(o.style || "storyboard_bw");

    if (mode === "3d") {
      const lines = [
        `# MTNode 批量 3D 白模预演任务（MCP: \`mtnode_director\`）`,
        ``,
        `请按顺序为以下 **${targets.length} 个片段** 分别创建统一的 Sculta 3D 白模舞台、配置机位关键帧并渲染白模参考图。`,
        `**严禁直接手改 project.json；全部操作通过 \`mtnode_director\` 完成。**`,
        ``,
        `- workId: \`${work.id || ""}\`（${work.name || ""}）`,
        `- chapterId: \`${(chapter && chapter.id) || ""}\`（${(chapter && chapter.title) || ""}）`,
        ``,
        `## 待制作片段清单`,
      ];
      targets.forEach((t, i) => {
        const sh = t.shot || t;
        const tl = computeSubShotTimeline(sh);
        lines.push(`${i + 1}. \`${sh.id}\` · 片段 \`${sh.code || ""}\` ${sh.title || ""}（${tl.spans.length} 镜 · ${tl.totalDurationSec}s）`);
        tl.spans.forEach((sp) => {
          const ss = sp.subShot;
          lines.push(`   - #${sp.order} [${sp.startSec.toFixed(1)}–${sp.endSec.toFixed(1)}s] ${shotSizeInfo(ss.shotSize).label}/${cameraMoveInfo(ss.cameraMove).label}/${ss.focalLength || "50mm"}: ${String(ss.description || ss.title || "").replace(/\s+/g, " ").trim().slice(0, 80)}`);
        });
      });
      lines.push(``);
      lines.push(`## 执行步骤`);
      lines.push(`1. 先调用一次 \`{ "action": "sculta_spec", "data": { "dialect": "pipe" } }\` 查询建模语法。`);
      lines.push(`2. 对上述每个片段依次执行：\`previz_build\`（\`scope: "segment"\`）→ \`previz_update\`（配置覆盖全部分镜的 \`cameraTrack\`，切点前帧 \`ease: "step"\`）→ \`previz_render\`（\`mode: "image", style: "clay"\`）。`);
      lines.push(`3. 全部完成后调用 \`refresh_ui\`（\`workId: "${work.id || ""}"\`, \`chapterId: "${(chapter && chapter.id) || ""}"\`, \`data: { "tab": "chapter" }\`）。`);
      return lines.join("\n");
    }

    const totalSubs = targets.reduce((acc, t) => acc + ((t.subShots && t.subShots.length) || 0), 0);
    const lines = [
      `# MTNode 批量漫画分镜预演任务（MCP: \`mtnode_director\`）`,
      ``,
      `请按顺序为以下 **${targets.length} 个片段 / 共 ${totalSubs} 张分镜** 制作 **${style.label}**（\`${style.id}\`）风格导演手绘分镜图并写回 MTNode。`,
      `**严禁直接手改 project.json；全部操作通过 \`mtnode_director\` 完成。**`,
      ``,
      `- workId: \`${work.id || ""}\`（${work.name || ""}）`,
      `- chapterId: \`${(chapter && chapter.id) || ""}\`（${(chapter && chapter.title) || ""}）`,
      ``,
      `## 待制作清单`,
    ];
    targets.forEach((t, i) => {
      const sh = t.shot || t;
      const subs = Array.isArray(t.subShots) ? t.subShots : [];
      lines.push(`${i + 1}. \`${sh.id}\` · 片段 \`${sh.code || ""}\` ${sh.title || ""}（${subs.length} 张）`);
      subs.forEach((ss) => {
        lines.push(`   - 分镜 #${ss.order || 1} \`${ss.id}\` ${shotSizeInfo(ss.shotSize).label}/${cameraMoveInfo(ss.cameraMove).label}/${ss.cameraAngle || "平视"}/${ss.focalLength || "50mm"}: ${String(ss.description || ss.title || "").replace(/\s+/g, " ").trim().slice(0, 90)}`);
      });
    });
    lines.push(``);
    lines.push(`## 执行方式（任选其一）`);
    lines.push(`- 方式 A：调用 \`previz_sketch_batch_generate\`（传 \`workId\`, \`chapterId\`, \`data: { shotIds: [...], style: "${style.id}", skipExisting: true, useRefs: true }\`）。`);
    lines.push(`- 方式 B：用 Agent 自有生图工具出图后，逐张或批量调用 \`previz_sketch_upsert\`（传 \`importSrcPath\` 或 \`base64\`，可传 \`data.items\` 一次写入多张）。`);
    lines.push(`- 完成后调用 \`refresh_ui\`（\`workId: "${work.id || ""}"\`, \`chapterId: "${(chapter && chapter.id) || ""}"\`, \`data: { "tab": "chapter" }\`）。`);
    return lines.join("\n");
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
              takeStage: mx.takeStage || "",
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
                videoPostMeta: kind === "video" ? normalizeVideoPostMeta(mx.postProcess || (mx.takeStage && (mx.takeStage.includes("upscaled") || mx.takeStage.includes("interp")) ? {
                  upscaleCount: mx.takeStage.includes("upscaled") ? 1 : 0,
                  upscaleFactor: mx.takeStage.includes("upscaled") ? 2 : 1,
                  interpCount: mx.takeStage.includes("interp") ? 1 : 0,
                  interpMultiplier: mx.takeStage.includes("interp") ? 2 : 1,
                } : null)) : undefined,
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
                takeStage: String(tk.stage || ""),
                postProcess: tk.postProcess && typeof tk.postProcess === "object" ? tk.postProcess : null,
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

    const isHdEntry = (e) => {
      if (!e || e.mediaDomain !== "video") return false;
      const st = String(e.takeStage || "").toLowerCase();
      if (st.includes("upscaled") || st.includes("interp")) return true;
      const pm = videoPostMetaOfEntry(e);
      return pm.upscaleCount > 0 || pm.upscaleFactor > 1 || pm.interpCount > 0;
    };

    const genRank = (e) => {
      const hd = isHdEntry(e);
      if (e.isSelectedTake && hd) return 0;
      if (hd) return 1;
      if (e.isSelectedTake) return 2;
      if (e.genSubType === "take") return 3;
      if (e.genSubType === "start_frame") return 4;
      if (e.genSubType === "dialogue") return 4;
      if (e.genSubType === "previz") return 5;
      return 6;
    };

    return order.map((gKey) => {
      const b = buckets.get(gKey);
      const members = b.members.slice();
      if (b.isGenGroup) {
        const origIdx = new Map(members.map((m, idx) => [m, idx]));
        members.sort((a, c) => {
          const ra = genRank(a);
          const rc = genRank(c);
          if (ra !== rc) return ra - rc;
          if (ra === 1 && rc === 1) {
            const pma = videoPostMetaOfEntry(a);
            const pmc = videoPostMetaOfEntry(c);
            const sa = pma.upscaleCount + pma.interpCount;
            const sc = pmc.upscaleCount + pmc.interpCount;
            if (sa !== sc) return sc - sa;
            if (pma.upscaleFactor !== pmc.upscaleFactor) return pmc.upscaleFactor - pma.upscaleFactor;
            if (pma.fps !== pmc.fps) return pmc.fps - pma.fps;
            return (origIdx.get(c) || 0) - (origIdx.get(a) || 0);
          }
          return (origIdx.get(a) || 0) - (origIdx.get(c) || 0);
        });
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
      let secNo = 2;
      const plotTxt = String(shot.storyDesc || "").trim();
      if (plotTxt) {
        lines.push(``);
        lines.push(`## ${secNo}. 本片段通用分镜剧情（模型无关）`);
        lines.push(plotTxt);
        secNo++;
      }
      lines.push(``);
      lines.push(`## ${secNo}. 本片段分镜拆解（请严格覆盖全部时间段与镜头语言）`);
      tl.spans.forEach((sp) => {
        const ss = sp.subShot;
        lines.push(`- 分镜 ${sp.order} [${sp.startSec.toFixed(2)}s – ${sp.endSec.toFixed(2)}s] (${sp.durationSec}s) | ${shotSizeInfo(ss.shotSize).label} / ${cameraMoveInfo(ss.cameraMove).label} / ${ss.cameraAngle || "平视"} / ${ss.focalLength || "50mm"} / ${ss.lighting || "自然柔和日光"} | ${ss.title || ""}${ss.description ? "：" + ss.description : ""}`);
      });
      secNo++;
      const assetById = new Map(effAssets.filter((a) => a && a.id).map((a) => [a.id, a]));
      const refs = (shot.refs || []).map((r) => assetById.get(r.assetId)).filter(Boolean);
      if (refs.length) {
        const compSlot = compileShotPrompt(shot, work, chapter, targetId);
        const slotByAstId = new Map();
        (compSlot.refImageBindings || []).forEach((b) => { if (b.assetId) slotByAstId.set(b.assetId, b.tag); });
        (compSlot.refVideoBindings || []).forEach((b) => { if (b.assetId) slotByAstId.set(b.assetId, b.tag); });
        (compSlot.refAudioBindings || []).forEach((b) => { if (b.assetId) slotByAstId.set(b.assetId, b.tag); });
        lines.push(``);
        lines.push(`## ${secNo}. 引用资产（请按 HappyWan 规范用 @handle 或 @图N/@视频N/@音频N 指代参考用途，严禁粘贴素材说明/本地路径）`);
        refs.forEach((a) => {
          const slot = slotByAstId.get(a.id);
          lines.push(`- \`@${a.handle || a.name}\`${slot ? ` → 编译为 \`${slot}\`` : ""} [${a.kind}] ${a.name}`);
        });
        if (/happywan|wan/i.test(targetId) || /happywan|wan/i.test(targetLabel)) {
          lines.push(`- **HappyWan 引用规则**：图片/视频/音频按上传顺序各自独立从 1 计数（\`@图1\`、\`@视频1\`、\`@音频1\`）；明确写出每个素材对应的主体/场景/动作/音色与忽略边界；主体 + 场景 + 动作/时间轴 + 运镜 + 声音；严禁写入本机文件路径或资产元数据。`);
        }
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
    SKETCH_STYLES,
    createDefaultSubShotSketch,
    buildSubShotSketchPrompt,
    buildSketchPrevizMcpPrompt,
    buildBatchPrevizMcpPrompt,
    buildTargetPromptMcpPrompt,
    SHOT_STATUSES,
    GLOBAL_DOC_CATS,
    CHAPTER_DOC_CATS,
    DASHBOARD_GRID_COLS,
    DASHBOARD_ROW_PX,
    DASHBOARD_GAP_PX,
    ASSET_KINDS,
    PREV_TAIL_PROMPT_RE,
    extractPrevTailPromptTokens,
    hasPrevTailPromptToken,
    stripPrevTailPromptTokens,
    detectShotPrevTailDependency,
    clearShotPrevTailDependency,
    analyzeBatchPrevTailConflicts,
    ASSET_MEDIA_DOMAINS,
    AUDIO_ROLES,
    AUDIO_SFX_CATEGORIES,
    AUDIO_REF_ROLES,
    VOICE_EMOTION_PRESETS,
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
    normalizeVoiceDesignCandidates,
    normalizeVoiceEmotions,
    normalizeVoiceTestClips,
    resolveVoiceVariantSource,
    createDefaultAudioProfile,
    canonicalBrandId,
    brandMetaOf,
    brandOfModel,
    brandSupportsInlineParams,
    formatBrandParamsText,
    formatExtraParamsJson,
    resolveWorkTargetVideoBrand,
    resolveShotDesiredBrand,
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
    syncCharacterVoiceAssets,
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
    pruneEmptyStandardSpecs,
    specObjectToList,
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
    summarizeRefGalleryEntry,
    summarizeAssetForIndex,
    buildWorkBrief,
    createDefaultAsset,
    createDefaultVideoNode,
    computeBatchVideoConfigConsensus,
    createDefaultTimeline,
    createEmptyShot,
    createDefaultChapter,
    createStarterWork,
    createStarterProject,
    SHOT_REVIEW_LEVELS,
    normalizeShotReview,
    shotReviewMetaOf,
    applyShotReview,
    markShotPromptModifiedForRedo,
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
    computeRefGallerySubKeys,
    refGalleryItemSubKey,
    formatAssetRefToken,
    listAssetRefTokens,
    resolveAssetRefItem,
    resolveAssetImageForRef,
    shotRefMatchKey,
    resolveShotMediaSlotBindings,
    findAssetRefByToken,
    findNamedAssetRefSpans,
    assetAliasKeys,
    assetLegacyIdsOf,
    assetMatchesAlias,
    findAssetByIdOrAlias,
    migrateLegacyAssetRefs,
    findAssetByHandle,
    parseAssetHandles,
    resolveShotAssets,
    checkConsentForShot,
    collectRefImages,
    compileShotPrompt,
    findUnusedShotRefs,
    resolveShotAlignedAudio,
    normalizeTimeline,
    normalizePrevizTracksState,
    collectTimelinePrevizTracks,
    resolvePrevizItemAt,
    AUDIO_MARKER_KINDS,
    AUDIO_SECTION_COLORS,
    normalizeBpm,
    normalizeTimeSignature,
    normalizeBeatGrid,
    normalizeAudioSections,
    normalizeAudioMarkers,
    resolveTimelineBeatConfig,
    computeBeatTimesInRange,
    formatBarBeat,
    collectTimelineAudioStructure,
    buildShotsFromAudioIntervals,
    clampTrackHeightPx,
    LYRICS_CUE_SPEC,
    validateCueWords,
    normalizeCueWords,
    validateLyricsCues,
    normalizeLyricsCues,
    formatLyricsCuesToSrt,
    parseLyricsToCues,
    audioOverlayBaseSec,
    projectClipLyricsToTimeline,
    INSTRUMENT_PRESET_COLORS,
    defaultInstrumentColor,
    normalizeInstrumentCues,
    projectClipInstrumentsToTimeline,
    formatAudioRefToken,
    collectTimelineAudioRefItems,
    resolveNoteAudioRefs,
    expandNoteTextForAi,
    extractTimelineNotes,
    syncTimelineFromShots,
    upsertShotVideoClipOnTimeline,
    timelineDurationSec,
    sliceTimelineRange,
    inferVideoResolutionTier,
    createDefaultVideoFixConfig,
    normalizeVideoFixConfig,
    resolveVideoFixTarget,
    normalizeImageRefineConfig,
    resolveImageRefineTarget,
    compileVideoFixPrompt,
    computeSnapTime,
    normalizeVolumeKeyframes,
    evaluateClipVolumeAt,
    evaluateClipFadeOpacity,
    normalizeVideoPostMeta,
    computeVideoPostMeta,
    videoPostMetaOfEntry,
    replaceVideoInWorkTimelines,
    collectVideoVersionsForShot,
    collectVideoVersionsForAsset,
    collectVideoVersionsForClip,
    collectVideoVersionsForEntry,
    aggregateVideoPostMetaForEntry,
    formatTakeVersionLabel,
    groupShotTakesIntoFamilies,
    computeClipPostProcessMeta,
    detachClipAudioOnTimeline,
    applyTimelineOp,
    planTimelineMoveInsertion,
    SPEED_MIN,
    SPEED_MAX,
    SPEED_TICKS,
    normalizeSpeed,
    speedToTickIndex,
    stepSpeed,
    computeTrackGaps,
    findTrackGapAt,
  findInsertPoint,
    getNonOverlapBounds,
    findNonOverlappingStart,
    hasBoundedSourceMedia,
    maxMediaDurationSec,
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
    buildExportEnrichedTimeline,
    buildSrtFromTimeline,
    buildEdlFromTimeline,
    buildFcpxmlFromTimeline,
    buildOtioFromTimeline,
    buildDavinciImportBundleFiles,
    buildDavinciResolveMcpPrompt,
    buildJianyingDraftFromTimeline,
    buildSrt,
    buildEdl,
    buildFcpxml,
    buildOtio,
    buildJianyingDraft,
  };
});
