"use strict";
/* ============================================================================
 * renderer/app-director-camera-modal.js
 * ----------------------------------------------------------------------------
 * 导演台 · 1:1 木质假人摄影棚相机参数可视化弹窗
 *   · 100% 内置 Three.js 实时渲染（运行时不启动 Blender，秒开零阻塞）
 *   · 模型来源：优先读取静态打包的 1:1（1.75m）木质关节假人影棚
 *     （renderer/assets/camera-studio/mannequin-studio.glb），若当前进程未重启或
 *     未提供该只读资产桥，自动无缝回退内置程序化 Three.js 木质假人影棚
 *   · 交互风格：中央 16:9 实时画框 + 底部 5 列垂直滚轮选择器（景别 / 视角 / 焦段 / 运镜 / 光影）
 *   · 模态约束：严格 persistent（禁止点击外部蒙层关闭，仅通过 ✕ / Esc / 取消 / 确认关闭）
 * ========================================================================== */
(function (root) {
  const C = () => root.MTDirectorCore || {};
  const api = () => root.api || {};

  /* ── 1. 光学与光影单一真源（与 blender/camera-studio-render.py 同源）──────── */
  const SHOT_SPECS = {
    els: { label: "大远景", aimY: 0.96, frameH: 7.6, azDeg: -10 },
    ls: { label: "远景", aimY: 0.92, frameH: 4.0, azDeg: -8 },
    fs: { label: "全景", aimY: 0.90, frameH: 2.24, azDeg: -6 },
    ms: { label: "中景", aimY: 1.24, frameH: 1.28, azDeg: -7 },
    mcu: { label: "中近景", aimY: 1.46, frameH: 0.80, azDeg: -8 },
    cu: { label: "近景", aimY: 1.56, frameH: 0.52, azDeg: -10 },
    ecu: { label: "特写", aimY: 1.62, frameH: 0.29, azDeg: -12 },
    ots: { label: "过肩", aimY: 1.50, frameH: 0.90, azDeg: 18 },
    pov: { label: "主观", aimY: 1.45, frameH: 1.60, azDeg: 0 },
  };

  const ANGLE_ALIASES = {
    平视: "eye_level",
    eye_level: "eye_level",
    "eye level": "eye_level",
    level: "eye_level",
    低机位仰拍: "low_angle",
    低机位: "low_angle",
    仰拍: "low_angle",
    low_angle: "low_angle",
    "low angle": "low_angle",
    高机位俯拍: "high_angle",
    高机位: "high_angle",
    俯拍: "high_angle",
    high_angle: "high_angle",
    "high angle": "high_angle",
    鸟瞰: "birds_eye",
    俯视: "birds_eye",
    birds_eye: "birds_eye",
    "bird's eye": "birds_eye",
    top_down: "birds_eye",
    "top down": "birds_eye",
    荷兰角斜拍: "dutch_angle",
    荷兰角: "dutch_angle",
    斜拍: "dutch_angle",
    dutch_angle: "dutch_angle",
    "dutch angle": "dutch_angle",
    dutch: "dutch_angle",
  };

  const ANGLE_LABELS = {
    eye_level: "平视",
    low_angle: "低机位仰拍",
    high_angle: "高机位俯拍",
    birds_eye: "鸟瞰",
    dutch_angle: "荷兰角斜拍",
  };

  const ANGLE_SPECS = {
    eye_level: { pitchDeg: 0, rollDeg: 0, azOffset: 0 },
    low_angle: { pitchDeg: -24, rollDeg: 0, azOffset: -4 },
    high_angle: { pitchDeg: 28, rollDeg: 0, azOffset: 5 },
    birds_eye: { pitchDeg: 66, rollDeg: 0, azOffset: 0 },
    dutch_angle: { pitchDeg: -4, rollDeg: -17, azOffset: -6 },
  };

  function normalizeCameraAngle(raw) {
    const s = String(raw || "").trim().toLowerCase();
    if (Object.prototype.hasOwnProperty.call(ANGLE_ALIASES, s)) return ANGLE_ALIASES[s];
    if (s.includes("仰") || s.includes("low")) return "low_angle";
    if (s.includes("鸟") || s.includes("bird") || s.includes("top")) return "birds_eye";
    if (s.includes("俯") || s.includes("high")) return "high_angle";
    if (s.includes("荷兰") || s.includes("斜") || s.includes("dutch") || s.includes("tilt")) return "dutch_angle";
    return "eye_level";
  }

  function parseFocalMm(raw) {
    const m = /(\d+(?:\.\d+)?)/.exec(String(raw || ""));
    const n = m ? Number(m[1]) : 50;
    if (!Number.isFinite(n) || n <= 0) return 50;
    return Math.max(12, Math.min(200, n));
  }

  function resolveOpticalSpec(shotSize, cameraAngle, focalLength, aspect) {
    const szKey = Object.prototype.hasOwnProperty.call(SHOT_SPECS, String(shotSize || "").toLowerCase())
      ? String(shotSize || "").toLowerCase()
      : "fs";
    const shot = SHOT_SPECS[szKey];
    const angKey = normalizeCameraAngle(cameraAngle);
    const ang = ANGLE_SPECS[angKey] || ANGLE_SPECS.eye_level;
    const fMm = parseFocalMm(focalLength);
    const ar = Math.max(0.5, Number(aspect) || 16 / 9);

    // Full-frame 36mm horizontal sensor => effective vertical sensor height for aspect
    const sensorW = 36;
    const effSensorH = sensorW / ar;
    const vFovRad = 2 * Math.atan(effSensorH / (2 * fMm));
    const vFovDeg = (vFovRad * 180) / Math.PI;
    const hFovDeg = (2 * Math.atan(sensorW / (2 * fMm)) * 180) / Math.PI;

    if (szKey === "pov") {
      const pitchRad = ((ang.pitchDeg * 0.45) * Math.PI) / 180;
      return {
        shotSize: szKey,
        angleKey: angKey,
        angleLabel: ANGLE_LABELS[angKey] || "平视",
        focalMm: fMm,
        vFovDeg,
        hFovDeg,
        distanceM: 3.28,
        rollDeg: ang.rollDeg,
        azRad: 0,
        pitchRad,
        camPos: [0, 1.60, 0.22],
        target: [0, 1.50 - Math.tan(pitchRad) * 3.2, 3.5],
        isPov: true,
        isOts: false,
      };
    }

    const rawDist = (shot.frameH / 2) / Math.max(0.05, Math.tan(vFovRad / 2));
    const dist = Math.max(0.55, Math.min(11.5, rawDist));
    const azRad = ((shot.azDeg + ang.azOffset) * Math.PI) / 180;
    const pitchRad = (ang.pitchDeg * Math.PI) / 180;

    // Three.js Y-up (Blender -Y front maps to Three.js +Z)
    const horiz = Math.cos(pitchRad) * dist;
    const camX = Math.sin(azRad) * horiz;
    const camZ = Math.cos(azRad) * horiz;
    let camY = shot.aimY + Math.sin(pitchRad) * dist;
    if (camY < 0.14) camY = 0.14;

    return {
      shotSize: szKey,
      angleKey: angKey,
      angleLabel: ANGLE_LABELS[angKey] || "平视",
      focalMm: fMm,
      vFovDeg,
      hFovDeg,
      distanceM: dist,
      rollDeg: ang.rollDeg,
      azRad,
      pitchRad,
      camPos: [camX, camY, camZ],
      target: [0, shot.aimY, 0],
      isPov: false,
      isOts: szKey === "ots",
    };
  }

  function resolveLightingSpec(raw) {
    const s = String(raw || "").trim();
    const sl = s.toLowerCase();

    if (/黄金|逆光|golden/.test(s) || sl.includes("golden")) {
      return {
        bg: 0x3b2c20,
        cyc: 0x6a5849,
        keyColor: 0xffc784,
        keyIntensity: 4.4,
        keyPos: [-2.4, 1.9, -2.2],
        fillColor: 0xadc2eb,
        fillIntensity: 0.72,
        fillPos: [3.0, 2.0, 2.5],
        rimColor: 0xff9d42,
        rimIntensity: 3.6,
        rimPos: [0.8, 2.4, -2.6],
        hemiSky: 0x99795c,
        hemiGround: 0x261d17,
        hemiIntensity: 0.45,
        exposure: 1.0,
      };
    }
    if (/霓虹|冷暖|neon/.test(s) || sl.includes("neon")) {
      return {
        bg: 0x161926,
        cyc: 0x363b4f,
        keyColor: 0xff5c90,
        keyIntensity: 3.6,
        keyPos: [-2.8, 2.1, 1.5],
        fillColor: 0x33bdff,
        fillIntensity: 2.2,
        fillPos: [2.9, 1.9, 1.0],
        rimColor: 0x2eeaf5,
        rimIntensity: 3.0,
        rimPos: [1.6, 2.7, -2.5],
        hemiSky: 0x33405c,
        hemiGround: 0x1a1522,
        hemiIntensity: 0.42,
        exposure: 1.08,
      };
    }
    if (/伦勃朗|低照|rembrandt/.test(s) || sl.includes("rembrandt")) {
      return {
        bg: 0x15171b,
        cyc: 0x34373f,
        keyColor: 0xffdeb8,
        keyIntensity: 3.8,
        keyPos: [-2.5, 2.55, 1.9],
        fillColor: 0x7b8fb3,
        fillIntensity: 0.36,
        fillPos: [3.2, 1.7, 2.0],
        rimColor: 0x94bcf5,
        rimIntensity: 2.1,
        rimPos: [1.9, 2.6, -2.4],
        hemiSky: 0x383e4a,
        hemiGround: 0x121316,
        hemiIntensity: 0.28,
        exposure: 1.0,
      };
    }
    if (/阴雨|冷调|overcast/.test(s) || sl.includes("overcast")) {
      return {
        bg: 0x5c6878,
        cyc: 0x8995a4,
        keyColor: 0xc7defa,
        keyIntensity: 2.3,
        keyPos: [-1.2, 3.6, 2.6],
        fillColor: 0xb7ceeb,
        fillIntensity: 1.25,
        fillPos: [2.8, 2.8, 2.2],
        rimColor: 0xc2e0ff,
        rimIntensity: 1.4,
        rimPos: [0.0, 3.0, -2.6],
        hemiSky: 0x9bb2cc,
        hemiGround: 0x49515c,
        hemiIntensity: 0.72,
        exposure: 0.96,
      };
    }
    if (/顶光|戏剧|top/.test(s) || sl.includes("top")) {
      return {
        bg: 0x131518,
        cyc: 0x2c2f36,
        keyColor: 0xfff2e0,
        keyIntensity: 4.5,
        keyPos: [0.2, 3.65, 0.35],
        fillColor: 0x738094,
        fillIntensity: 0.22,
        fillPos: [2.8, 1.4, 2.6],
        rimColor: 0xadc7eb,
        rimIntensity: 1.65,
        rimPos: [-1.6, 2.3, -2.5],
        hemiSky: 0x2f343d,
        hemiGround: 0x0e1013,
        hemiIntensity: 0.20,
        exposure: 1.02,
      };
    }
    if (/影棚|柔和|studio|soft/.test(s) || sl.includes("soft")) {
      return {
        bg: 0x909296,
        cyc: 0xbebebe,
        keyColor: 0xfffaf2,
        keyIntensity: 2.6,
        keyPos: [-2.4, 2.5, 2.4],
        fillColor: 0xe6f0ff,
        fillIntensity: 1.45,
        fillPos: [2.8, 2.2, 2.3],
        rimColor: 0xf0f7ff,
        rimIntensity: 1.7,
        rimPos: [1.2, 2.9, -2.7],
        hemiSky: 0xdfe4eb,
        hemiGround: 0x727478,
        hemiIntensity: 0.78,
        exposure: 0.94,
      };
    }
    if (/黑底|石墨|暗|夜|深/.test(s)) {
      const isCool = /冷|蓝|青|白/.test(s);
      const isWarm = /暖|金|橙|琥珀/.test(s);
      return {
        bg: 0x17191d,
        cyc: 0x353942,
        keyColor: isCool && !isWarm ? 0xeaf4ff : isWarm ? 0xffd9a8 : 0xf4f5f8,
        keyIntensity: 3.45,
        keyPos: [-2.6, 2.5, 2.1],
        fillColor: isCool ? 0x859ec7 : 0x9ea3ad,
        fillIntensity: 0.56,
        fillPos: [3.0, 1.9, 2.0],
        rimColor: 0xc2e0ff,
        rimIntensity: 2.45,
        rimPos: [1.5, 2.7, -2.5],
        hemiSky: 0x3f4754,
        hemiGround: 0x14161a,
        hemiIntensity: 0.34,
        exposure: 1.0,
      };
    }
    // 默认：自然柔和日光
    return {
      bg: 0x7b7e83,
      cyc: 0xa6a5a1,
      keyColor: 0xfff2e0,
      keyIntensity: 3.1,
      keyPos: [-2.6, 2.7, 2.2],
      fillColor: 0xd1e3ff,
      fillIntensity: 1.0,
      fillPos: [3.0, 2.2, 2.2],
      rimColor: 0xf5ede0,
      rimIntensity: 1.85,
      rimPos: [1.4, 2.8, -2.6],
      hemiSky: 0xd8dfe8,
      hemiGround: 0x5c5c58,
      hemiIntensity: 0.65,
      exposure: 0.96,
    };
  }

  /* ── 2. 精致单色线性 SVG 图标（匹配参考图 2 滚轮卡片气质）──────────────── */
  function svgIcon(kind, id) {
    const stroke = "currentColor";
    if (kind === "shot") {
      const m = {
        els: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="12" cy="11.5" r="1.4"/><path d="M12 13v2.5M6 16h12" stroke-opacity=".5"/>',
        ls: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="12" cy="10.2" r="1.8"/><path d="M12 12v4.5M10 14h4"/>',
        fs: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="12" cy="8.2" r="1.9"/><path d="M12 10.2v5.4M9.5 12.2h5M10.5 18l1.5-2.4 1.5 2.4"/>',
        ms: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="12" cy="9" r="2.6"/><path d="M7.5 19c.6-4.2 2.4-6 4.5-6s3.9 1.8 4.5 6"/>',
        mcu: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="12" cy="10" r="3.4"/><path d="M6.5 20c1.1-3.8 3.2-5.4 5.5-5.4s4.4 1.6 5.5 5.4"/>',
        cu: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="12" cy="11.5" r="4.6"/><path d="M8.5 19.5c1-1.6 2.2-2.2 3.5-2.2s2.5.6 3.5 2.2"/>',
        ecu: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M5.5 12s2.7-4 6.5-4 6.5 4 6.5 4-2.7 4-6.5 4-6.5-4-6.5-4z"/><circle cx="12" cy="12" r="1.6"/>',
        ots: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8" cy="11" r="2.4" fill="currentColor" fill-opacity=".28"/><path d="M4 20c.8-3.8 2.2-5.4 4-5.4 1.5 0 2.6.9 3.4 2.7"/><circle cx="15.5" cy="9.5" r="2.2"/><path d="M13 15.5c.7-2 1.6-3 2.5-3 1 0 2 .9 2.6 2.6"/>',
        pov: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M5 17l5-5M19 17l-5-5M9 9h6M12 6v6" stroke-opacity=".75"/>',
      };
      return `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="${stroke}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${m[id] || m.fs}</svg>`;
    }
    if (kind === "angle") {
      const k = normalizeCameraAngle(id);
      const m = {
        eye_level: '<path d="M4 12h16"/><circle cx="12" cy="12" r="2.8"/><path d="M8 8l-2 4 2 4M16 8l2 4-2 4" stroke-opacity=".5"/>',
        low_angle: '<path d="M5 19L19 6"/><path d="M13 6h6v6"/><circle cx="10" cy="15" r="2"/>',
        high_angle: '<path d="M5 6l14 13"/><path d="M19 13v6h-6"/><circle cx="10" cy="9" r="2"/>',
        birds_eye: '<circle cx="12" cy="12" r="7.5" stroke-dasharray="2.5 2.5"/><circle cx="12" cy="12" r="2.6"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
        dutch_angle: '<g transform="rotate(-16 12 12)"><rect x="4.5" y="6.5" width="15" height="11" rx="2"/><path d="M4.5 14h15" stroke-opacity=".55"/></g>',
      };
      return `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="${stroke}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${m[k] || m.eye_level}</svg>`;
    }
    if (kind === "move") {
      const m = {
        static: '<rect x="5" y="6" width="14" height="12" rx="2"/><circle cx="12" cy="12" r="2"/>',
        push_in: '<rect x="4" y="6" width="16" height="12" rx="2" stroke-opacity=".5"/><path d="M12 15V9M9.5 11.5L12 9l2.5 2.5"/>',
        pull_out: '<rect x="4" y="6" width="16" height="12" rx="2" stroke-opacity=".5"/><path d="M12 9v6M9.5 12.5L12 15l2.5-2.5"/>',
        rapid_pull: '<path d="M12 4v16M8 15l4 5 4-5M7 9l5-5 5 5" stroke-opacity=".75"/>',
        aerial_push: '<path d="M5 17c3.5-8 10.5-10 14-10"/><path d="M16 4l3 3-3 3"/>',
        pan: '<path d="M5 12h14M8.5 8.5L5 12l3.5 3.5M15.5 8.5L19 12l-3.5 3.5"/>',
        track: '<path d="M4 17h16"/><rect x="7" y="6" width="10" height="7" rx="1.5"/><path d="M14 9.5h4"/>',
        orbit: '<ellipse cx="12" cy="12" rx="8.5" ry="4.5"/><path d="M17 8.5l2.5.8-1.1 2.4"/>',
        whip: '<path d="M3 12c5 0 6-5 10-5s5 10 8 5"/><path d="M18.5 9.5L21 12l-2.5 2.5"/>',
        handheld: '<path d="M4 14c2-4 4 4 6-2s4 5 6-1 3 1 4-2"/>',
        crane_up: '<path d="M6 19L16 6"/><path d="M11 6h5v5"/>',
      };
      return `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="${stroke}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${m[id] || m.static}</svg>`;
    }
    if (kind === "light") {
      const s = String(id || "");
      let inner = '<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.5 1.5M16.9 16.9l1.5 1.5M18.4 5.6l-1.5 1.5M7.1 16.9l-1.5 1.5"/>';
      if (/黄金|逆光/.test(s)) inner = '<path d="M3 16h18"/><path d="M7 16a5 5 0 0 1 10 0"/><path d="M12 6v2M6.2 9.2l1.4 1.4M17.8 9.2l-1.4 1.4"/>';
      else if (/霓虹|冷暖/.test(s)) inner = '<circle cx="9.5" cy="12" r="4.5"/><circle cx="14.5" cy="12" r="4.5" stroke-opacity=".6"/>';
      else if (/伦勃朗|低照|黑底|石墨|暗/.test(s)) inner = '<path d="M14.5 4.5a7.5 7.5 0 1 0 5 12.8 6 6 0 0 1-5-12.8z"/>';
      else if (/阴雨|冷调/.test(s)) inner = '<path d="M7 14h10a3.5 3.5 0 0 0 .5-7A5 5 0 0 0 8 6.5 3.5 3.5 0 0 0 7 14z"/><path d="M9 17.5l-1 2M13 17.5l-1 2M17 17.5l-1 2"/>';
      else if (/顶光|戏剧/.test(s)) inner = '<path d="M8 4h8l3 14H5L8 4z" fill="currentColor" fill-opacity=".14"/><path d="M5 18h14"/>';
      else if (/影棚|柔和/.test(s)) inner = '<rect x="5" y="6" width="14" height="12" rx="3"/><path d="M9 10h6M9 14h6" stroke-opacity=".5"/>';
      return `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="${stroke}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
    }
    return "";
  }

  /* ── 4. Three.js GLB 字节与缓存加载 ────────────────────────────────────── */
  let cachedGlbArrayBuffer = null;
  let glbLoadPromise = null;

  function waitForThree(timeoutMs) {
    if (root.MTThree && root.MTThree.THREE) return Promise.resolve(root.MTThree);
    return new Promise((resolve, reject) => {
      let done = false;
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        reject(new Error("Three.js 渲染内核未就绪"));
      }, timeoutMs || 8000);
      root.addEventListener("mtnode:three-ready", () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(root.MTThree);
      }, { once: true });
    });
  }

  async function loadStudioGlbBytes() {
    if (cachedGlbArrayBuffer) return cachedGlbArrayBuffer;
    if (glbLoadPromise) return glbLoadPromise;
    glbLoadPromise = (async () => {
      if (typeof api().directorReadCameraStudioAsset !== "function") {
        throw new Error("缺少 directorReadCameraStudioAsset 桥接");
      }
      const res = await api().directorReadCameraStudioAsset({ file: "mannequin-studio.glb" });
      if (!res || !res.ok || !res.bytes) {
        throw new Error((res && res.error) || "读取 1:1 木质假人影棚模型失败");
      }
      const u8 = res.bytes instanceof Uint8Array ? res.bytes : new Uint8Array(res.bytes);
      const copy = u8.slice().buffer;
      cachedGlbArrayBuffer = copy;
      return copy;
    })().catch((e) => {
      glbLoadPromise = null;
      throw e;
    });
    return glbLoadPromise;
  }

  function buildStudioPmremEnv(THREE, renderer) {
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(0x3a3d42);
    const panelGeo = new THREE.PlaneGeometry(6, 6);
    const addPanel = (pos, look, col, mult) => {
      const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(col).multiplyScalar(mult), side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(panelGeo, m);
      mesh.position.set(pos[0], pos[1], pos[2]);
      mesh.lookAt(look[0], look[1], look[2]);
      envScene.add(mesh);
    };
    addPanel([-5, 4, 4], [0, 1, 0], 0xfff5e4, 2.2);
    addPanel([5, 3, 4], [0, 1, 0], 0xdce8fa, 1.4);
    addPanel([0, 6, 0], [0, 0, 0], 0xffffff, 1.3);
    addPanel([0, 2.5, -5], [0, 1, 0], 0xfff1dc, 1.8);
    const rt = pmrem.fromScene(envScene, 0.04);
    pmrem.dispose();
    panelGeo.dispose();
    envScene.traverse((o) => { if (o.material && o.material.dispose) o.material.dispose(); });
    return rt;
  }

  function buildWoodCanvasTexture(THREE) {
    const size = 256;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    const img = ctx.createImageData(size, size);
    const data = img.data;
    const tau = Math.PI * 2;
    for (let y = 0; y < size; y++) {
      const vy = y / size;
      const av = vy * tau;
      for (let x = 0; x < size; x++) {
        const ux = x / size;
        const au = ux * tau;
        const warp = Math.sin(av + Math.sin(au * 2) * 0.35) * 0.055 + Math.sin(av * 2 - Math.cos(au) * 0.5) * 0.025;
        const ring = 0.5 + 0.5 * Math.sin((ux * 6 + warp * 2.6) * tau);
        const ring2 = 0.5 + 0.5 * Math.sin((ux * 14 + warp * 5.2 + 0.4) * tau);
        const pore = 0.5 + 0.5 * Math.sin(au * 40 + Math.sin(av * 10) * 0.8);
        const t = Math.max(0, Math.min(1, ring * 0.52 + ring2 * 0.24 + (1 - pore) * 0.14 + 0.08));
        const r = t < 0.5 ? 168 + (192 - 168) * (t * 2) : 192 + (212 - 192) * ((t - 0.5) * 2);
        const g = t < 0.5 ? 128 + (152 - 128) * (t * 2) : 152 + (174 - 152) * ((t - 0.5) * 2);
        const b = t < 0.5 ? 88 + (108 - 88) * (t * 2) : 108 + (128 - 108) * ((t - 0.5) * 2);
        const idx = (y * size + x) * 4;
        data[idx] = r;
        data[idx + 1] = g;
        data[idx + 2] = b;
        data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    if (THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  /** 内置纯 Three.js 1:1（1.75m）木质假人摄影棚（无需加载外部文件或 Blender） */
  function buildProceduralWoodenStudio(THREE) {
    const group = new THREE.Group();
    const woodTex = buildWoodCanvasTexture(THREE);
    const woodMat = new THREE.MeshStandardMaterial({
      map: woodTex,
      roughness: 0.48,
      metalness: 0.02,
      envMapIntensity: 0.55,
    });
    const darkWoodMat = new THREE.MeshStandardMaterial({ color: 0x4b3421, roughness: 0.52, metalness: 0.02, envMapIntensity: 0.45 });
    const brassMat = new THREE.MeshStandardMaterial({ color: 0xc9a15a, roughness: 0.28, metalness: 0.88, envMapIntensity: 1.25 });
    const cycMat = new THREE.MeshStandardMaterial({ color: 0xa6a5a1, roughness: 0.94, metalness: 0.0, envMapIntensity: 0.25, side: THREE.DoubleSide });
    const markMat = new THREE.MeshStandardMaterial({ color: 0x494c52, roughness: 0.82, metalness: 0.0 });
    const propMat = new THREE.MeshStandardMaterial({ color: 0x5c6066, roughness: 0.84, metalness: 0.0 });
    const standMat = new THREE.MeshStandardMaterial({ color: 0x1a1c20, roughness: 0.45, metalness: 0.5 });
    const diffMat = new THREE.MeshStandardMaterial({ color: 0xf2f2ee, roughness: 0.9, metalness: 0.0 });
    const otsMat = new THREE.MeshStandardMaterial({ color: 0x17181c, roughness: 0.72, metalness: 0.0 });

    const man = new THREE.Group();
    man.rotation.y = -0.14;
    const addMesh = (parent, geo, mat, pos, rot, scale, cast = true) => {
      const m = new THREE.Mesh(geo, mat);
      if (pos) m.position.set(pos[0], pos[1], pos[2]);
      if (rot) m.rotation.set(rot[0], rot[1], rot[2]);
      if (scale) m.scale.set(scale[0], scale[1], scale[2]);
      m.castShadow = cast;
      m.receiveShadow = true;
      parent.add(m);
      return m;
    };
    const addLimb = (p1, p2, r1, r2, mat, sx = 1, sz = 1) => {
      const v1 = new THREE.Vector3(p1[0], p1[1], p1[2]);
      const v2 = new THREE.Vector3(p2[0], p2[1], p2[2]);
      const dir = new THREE.Vector3().subVectors(v2, v1);
      const len = dir.length();
      const geo = new THREE.CylinderGeometry(r2, r1, len, 24);
      const m = new THREE.Mesh(geo, mat);
      m.position.copy(v1).addScaledVector(dir, 0.5);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
      m.scale.set(sx, 1, sz);
      m.castShadow = true;
      m.receiveShadow = true;
      man.add(m);
      return m;
    };

    // Feet (ground Y=0, front +Z)
    addMesh(man, new THREE.BoxGeometry(0.086, 0.056, 0.23), woodMat, [0.10, 0.028, 0.082], [0, -0.18, 0]);
    addMesh(man, new THREE.BoxGeometry(0.086, 0.056, 0.23), woodMat, [-0.10, 0.028, 0.022], [0, 0.04, 0]);

    // Legs
    const legs = [
      [[0.095, 0.086, 0.025], [0.096, 0.495, 0.020], [0.092, 0.905, 0.005]],
      [[-0.095, 0.086, -0.032], [-0.092, 0.495, -0.018], [-0.092, 0.905, -0.005]],
    ];
    legs.forEach(([ank, kne, hip]) => {
      addMesh(man, new THREE.SphereGeometry(0.031, 20, 14), brassMat, ank);
      addLimb(ank, kne, 0.036, 0.056, woodMat, 0.92, 1.08);
      addMesh(man, new THREE.SphereGeometry(0.044, 20, 14), brassMat, kne);
      addLimb(kne, hip, 0.058, 0.082, woodMat, 0.96, 1.06);
      addMesh(man, new THREE.SphereGeometry(0.054, 20, 14), brassMat, hip);
    });

    // Pelvis, waist & sculpted torso
    addMesh(man, new THREE.SphereGeometry(0.115, 28, 20), woodMat, [0, 0.955, 0], null, [1.28, 0.78, 0.88]);
    addMesh(man, new THREE.SphereGeometry(0.072, 24, 16), darkWoodMat, [0, 1.070, 0], null, [1.18, 0.76, 0.88]);
    addLimb([0, 1.095, 0], [0, 1.385, 0.008], 0.105, 0.165, woodMat, 1.12, 0.70);
    addMesh(man, new THREE.SphereGeometry(0.132, 28, 20), woodMat, [0, 1.375, 0.006], null, [1.36, 0.56, 0.80]);
    // Torso orientation cross
    addMesh(man, new THREE.BoxGeometry(0.006, 0.215, 0.012), darkWoodMat, [0, 1.298, 0.118]);
    addMesh(man, new THREE.BoxGeometry(0.205, 0.006, 0.012), darkWoodMat, [0, 1.305, 0.118]);

    // Neck & head (crown Y=1.75m)
    addMesh(man, new THREE.SphereGeometry(0.043, 20, 14), brassMat, [0, 1.446, 0]);
    addLimb([0, 1.446, 0], [0, 1.520, 0.008], 0.046, 0.042, woodMat);
    addMesh(man, new THREE.SphereGeometry(0.032, 20, 14), brassMat, [0, 1.520, 0.008]);
    addMesh(man, new THREE.SphereGeometry(0.105, 28, 22), woodMat, [0, 1.638, 0.010], null, [0.78, 1.08, 0.96]);
    addMesh(man, new THREE.BoxGeometry(0.012, 0.046, 0.024), woodMat, [0, 1.618, 0.112], [0.22, 0, 0]);
    addMesh(man, new THREE.BoxGeometry(0.110, 0.004, 0.012), darkWoodMat, [0, 1.640, 0.106]);
    addMesh(man, new THREE.BoxGeometry(0.004, 0.128, 0.012), darkWoodMat, [0, 1.634, 0.107]);
    addMesh(man, new THREE.SphereGeometry(0.022, 16, 12), darkWoodMat, [0.080, 1.628, 0.010], null, [0.34, 1.0, 0.65]);
    addMesh(man, new THREE.SphereGeometry(0.022, 16, 12), darkWoodMat, [-0.080, 1.628, 0.010], null, [0.34, 1.0, 0.65]);

    // Arms
    const arms = [
      [[0.205, 1.372, -0.002], [0.246, 1.105, -0.022], [0.262, 0.855, 0.052], [0.266, 0.768, 0.078]],
      [[-0.205, 1.372, 0.002], [-0.244, 1.110, -0.030], [-0.264, 0.862, 0.036], [-0.270, 0.774, 0.060]],
    ];
    arms.forEach(([sh, el, wr, hd]) => {
      addMesh(man, new THREE.SphereGeometry(0.050, 20, 14), brassMat, sh);
      addLimb(sh, el, 0.044, 0.037, woodMat);
      addMesh(man, new THREE.SphereGeometry(0.034, 20, 14), brassMat, el);
      addLimb(el, wr, 0.037, 0.027, woodMat);
      addMesh(man, new THREE.SphereGeometry(0.022, 16, 12), brassMat, wr);
      addMesh(man, new THREE.BoxGeometry(0.032, 0.125, 0.070), woodMat, hd, [-0.2, 0, 0]);
    });
    group.add(man);

    // OTS foreground shoulder proxy (hidden except shotSize === 'ots')
    const otsProxy = new THREE.Group();
    otsProxy.name = "OTS_Shoulder_Proxy";
    addMesh(otsProxy, new THREE.SphereGeometry(0.105, 22, 16), otsMat, [-0.34, 1.56, 0.78], null, [0.82, 1.06, 0.94]);
    addMesh(otsProxy, new THREE.CylinderGeometry(0.046, 0.052, 0.10, 20), otsMat, [-0.34, 1.445, 0.78]);
    addMesh(otsProxy, new THREE.CylinderGeometry(0.165, 0.145, 0.37, 24), otsMat, [-0.38, 1.235, 0.82], null, [1.28, 1, 0.78]);
    otsProxy.visible = false;
    group.add(otsProxy);

    // Seamless cyclorama cove (curved backdrop at -Z)
    const cycVerts = [];
    const cycIdx = [];
    const prof = [[0, 9.0], [0, -2.4]];
    const rad = 2.4;
    const steps = 24;
    for (let i = 1; i <= steps; i++) {
      const th = (Math.PI * 0.5) * (i / steps);
      prof.push([rad - Math.cos(th) * rad, -2.4 - Math.sin(th) * rad]);
    }
    prof.push([8.8, -2.4 - rad]);
    const hw = 10;
    for (let i = 0; i < prof.length; i++) {
      const [y, z] = prof[i];
      cycVerts.push(-hw, y, z, hw, y, z);
      if (i > 0) {
        const a = (i - 1) * 2;
        cycIdx.push(a, a + 1, i * 2 + 1, a, i * 2 + 1, i * 2);
      }
    }
    const cycGeo = new THREE.BufferGeometry();
    cycGeo.setAttribute("position", new THREE.Float32BufferAttribute(cycVerts, 3));
    cycGeo.setIndex(cycIdx);
    cycGeo.computeVertexNormals();
    const cycMesh = new THREE.Mesh(cycGeo, cycMat);
    cycMesh.name = "Studio_Cyclorama";
    cycMesh.receiveShadow = true;
    group.add(cycMesh);

    // Architectural floor calibration rings & crosshair
    [0.65, 1.35, 2.2].forEach((r, i) => {
      const ring = new THREE.Mesh(new THREE.RingGeometry(r - (i === 0 ? 0.006 : 0.0045), r + (i === 0 ? 0.006 : 0.0045), 96), markMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.002;
      ring.receiveShadow = true;
      group.add(ring);
    });
    const cx = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 0.008), markMat);
    cx.rotation.x = -Math.PI / 2;
    cx.position.y = 0.0025;
    group.add(cx);
    const cz = new THREE.Mesh(new THREE.PlaneGeometry(0.008, 1.8), markMat);
    cz.rotation.x = -Math.PI / 2;
    cz.position.y = 0.0025;
    group.add(cz);

    // Depth-reference plinths (reveal true focal-length perspective compression)
    [
      [-2.15, 0.48, -2.25, 0.21, 0.96],
      [2.15, 0.69, -2.40, 0.19, 1.38],
      [-3.75, 0.975, -1.75, 0.16, 1.95],
      [-1.45, 0.625, 3.20, 0.18, 1.25],
      [1.50, 0.46, 3.85, 0.24, 0.92],
    ].forEach(([px, py, pz, r, h]) => {
      addMesh(group, new THREE.CylinderGeometry(r, r, h, 32), propMat, [px, py, pz]);
    });

    // Studio softbox stand on far right
    addMesh(group, new THREE.CylinderGeometry(0.014, 0.014, 2.35, 16), standMat, [3.05, 1.175, -1.55]);
    addMesh(group, new THREE.BoxGeometry(0.58, 0.88, 0.16), standMat, [3.00, 2.15, -1.49], [0.2, 0.84, 0]);
    addMesh(group, new THREE.BoxGeometry(0.52, 0.82, 0.02), diffMat, [2.94, 2.13, -1.43], [0.2, 0.84, 0]);

    return { model: group, otsProxy, cycMeshMat: cycMat };
  }

  /* ── 4. 运镜实时轨迹偏移计算 ──────────────────────────────────────────── */
  function evaluateCameraMoveOffset(moveId, tNorm, baseSpec) {
    // tNorm ∈ [0, 1] smooth loop
    const ping = 0.5 - 0.5 * Math.cos(tNorm * Math.PI * 2); // 0 -> 1 -> 0
    const ease = tNorm < 0.5 ? 2 * tNorm * tNorm : 1 - Math.pow(-2 * tNorm + 2, 2) / 2;
    const wave = Math.sin(tNorm * Math.PI * 2);
    let distScale = 1.0;
    let azDelta = 0.0;
    let pitchDelta = 0.0;
    let targetX = 0.0;
    let targetY = 0.0;
    let rollDelta = 0.0;

    switch (String(moveId || "static")) {
      case "push_in":
        distScale = 1.0 - ping * 0.34;
        break;
      case "pull_out":
        distScale = 1.0 + ping * 0.48;
        break;
      case "rapid_pull":
        distScale = 0.85 + Math.pow(ping, 0.65) * 1.15;
        break;
      case "aerial_push":
        distScale = 1.25 - ping * 0.42;
        pitchDelta = 0.28 * (1 - ping);
        break;
      case "pan":
        azDelta = wave * 0.34;
        targetX = wave * (baseSpec.distanceM * 0.16);
        break;
      case "track":
        azDelta = wave * 0.28;
        targetX = wave * 0.35;
        break;
      case "orbit":
        azDelta = (tNorm * Math.PI * 2) * 0.85 - Math.PI * 0.85;
        break;
      case "whip": {
        const w = Math.sin(tNorm * Math.PI * 2);
        azDelta = Math.sign(w) * Math.pow(Math.abs(w), 0.45) * 0.58;
        rollDelta = Math.sign(w) * Math.pow(Math.abs(w), 0.6) * 5.0;
        break;
      }
      case "handheld":
        azDelta = Math.sin(tNorm * Math.PI * 2) * 0.025 + Math.sin(tNorm * Math.PI * 6) * 0.012;
        pitchDelta = Math.cos(tNorm * Math.PI * 4) * 0.018;
        rollDelta = Math.sin(tNorm * Math.PI * 4 + 0.7) * 1.4;
        targetY = Math.sin(tNorm * Math.PI * 2 + 1.1) * 0.018;
        break;
      case "crane_up":
        pitchDelta = ping * 0.42;
        distScale = 1.0 + ping * 0.22;
        targetY = ping * 0.16;
        break;
      case "static":
      default:
        break;
    }
    return { distScale, azDelta, pitchDelta, targetX, targetY, rollDelta, progress: ease };
  }

  /* ── 6. 弹窗主实现（严格 persistent）────────────────────────────────────── */
  function el(tag, cls, txt) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (txt != null) n.textContent = txt;
    return n;
  }

  function buildColumnOptions(kind, prefs, currentVal) {
    const cur = String(currentVal || "").trim();
    if (kind === "shotSize") {
      return (C().SHOT_SIZES || []).map((s) => ({ value: s.id, label: s.label, sub: s.en || "", icon: svgIcon("shot", s.id) }));
    }
    if (kind === "cameraAngle") {
      const list = Array.isArray(prefs && prefs.cameraAngles) && prefs.cameraAngles.length
        ? prefs.cameraAngles.slice()
        : (C().CAMERA_ANGLES || ["平视", "低机位仰拍", "高机位俯拍", "鸟瞰", "荷兰角斜拍"]).slice();
      const normCur = normalizeCameraAngle(cur);
      const curLabel = ANGLE_LABELS[normCur];
      const opts = list.map((lbl) => ({ value: lbl, label: lbl, sub: ANGLE_LABELS[normalizeCameraAngle(lbl)] === lbl ? "" : "", icon: svgIcon("angle", lbl) }));
      // If current value is an English alias (e.g. eye_level), map selection seamlessly to matching preset
      if (cur && !opts.some((o) => o.value === cur)) {
        const match = opts.find((o) => normalizeCameraAngle(o.value) === normCur || o.label === curLabel);
        if (!match) opts.push({ value: cur, label: curLabel ? `${curLabel} (${cur})` : cur, sub: "自定义视角", icon: svgIcon("angle", cur) });
      }
      return opts;
    }
    if (kind === "focalLength") {
      const list = Array.isArray(prefs && prefs.focalLengths) && prefs.focalLengths.length
        ? prefs.focalLengths.slice()
        : (C().FOCAL_LENGTHS || ["16mm", "24mm", "35mm", "50mm", "85mm", "135mm"]).slice();
      if (cur && !list.includes(cur)) list.push(cur);
      return list.map((v) => {
        const mm = parseFocalMm(v);
        const tag = mm <= 24 ? "超广/广角" : mm <= 40 ? "人文广角" : mm <= 60 ? "标准" : mm <= 100 ? "人像中长" : "长焦压缩";
        return { value: v, label: String(Math.round(mm)), unit: "mm", sub: tag, isNumber: true };
      });
    }
    if (kind === "cameraMove") {
      return (C().CAMERA_MOVES || []).map((m) => ({ value: m.id, label: m.label, sub: "", icon: svgIcon("move", m.id) }));
    }
    if (kind === "lighting") {
      const list = Array.isArray(prefs && prefs.lightingPresets) && prefs.lightingPresets.length
        ? prefs.lightingPresets.slice()
        : (C().LIGHTING_PRESETS || ["自然柔和日光", "黄金时刻逆光", "霓虹侧光 · 冷暖对比", "低照度伦勃朗光", "阴雨天冷调漫射", "戏剧性顶光", "柔和影棚布光"]).slice();
      if (cur && !list.includes(cur)) list.unshift(cur);
      return list.map((v) => ({ value: v, label: v, sub: "", icon: svgIcon("light", v) }));
    }
    return [];
  }

  function open(opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const prefs = o.prefs || {};
    const initVal = Object.assign({
      shotSize: "fs",
      cameraAngle: "平视",
      focalLength: "35mm",
      cameraMove: "static",
      lighting: "自然柔和日光",
    }, o.value || {});

    // Normalize English alias (e.g. eye_level) into matching Chinese preset label when available
    const normInitAngle = normalizeCameraAngle(initVal.cameraAngle);
    const anglePrefs = Array.isArray(prefs.cameraAngles) && prefs.cameraAngles.length
      ? prefs.cameraAngles
      : (C().CAMERA_ANGLES || []);
    if (initVal.cameraAngle && !anglePrefs.includes(initVal.cameraAngle)) {
      const matchAngle = anglePrefs.find((a) => normalizeCameraAngle(a) === normInitAngle);
      if (matchAngle) initVal.cameraAngle = matchAngle;
    }

    const draft = Object.assign({}, initVal);
    let showRuleOfThirds = true;
    let playMotion = true;
    let activeColIdx = 2; // focus focal length column by default
    let closed = false;

    const backdrop = el("div", "dr-cam-backdrop");
    backdrop.setAttribute("role", "dialog");
    backdrop.setAttribute("aria-modal", "true");
    backdrop.setAttribute("aria-label", "相机参数可视化预览");
    // 严格 persistent：刻意不挂点击蒙层关闭监听

    const panel = el("div", "dr-cam-modal");
    backdrop.appendChild(panel);

    /* ── 顶栏 ── */
    const header = el("div", "dr-cam-hd");
    const hdLeft = el("div", "dr-cam-hd-left");
    hdLeft.appendChild(el("span", "dr-cam-title", "相机"));
    if (o.title) hdLeft.appendChild(el("span", "dr-cam-shot-tag", o.title));

    const hdRight = el("div", "dr-cam-hd-right");
    const resetBtn = el("button", "dr-cam-ghost-btn", "全部重置");
    resetBtn.type = "button";
    const closeBtn = el("button", "dr-cam-close-btn", "✕");
    closeBtn.type = "button";
    closeBtn.title = "关闭 (Esc)";
    hdRight.append(resetBtn, closeBtn);
    header.append(hdLeft, hdRight);
    panel.appendChild(header);

    /* ── 中央 16:9 实时预览画框（纯 Three.js，无玻璃遮罩）── */
    const stageWrap = el("div", "dr-cam-stage-wrap");
    const viewport = el("div", "dr-cam-viewport");
    stageWrap.appendChild(viewport);

    const canvasHost = el("div", "dr-cam-canvas-host");
    const gridOverlay = el("div", "dr-cam-grid");
    gridOverlay.innerHTML = '<i class="v1"></i><i class="v2"></i><i class="h1"></i><i class="h2"></i>';

    const teleHud = el("div", "dr-cam-tele");
    const vpTools = el("div", "dr-cam-vp-tools");
    const gridBtn = el("button", "dr-cam-tool-btn is-on", "三分线");
    gridBtn.type = "button";
    const motionBtn = el("button", "dr-cam-tool-btn is-on", "⏸ 运镜");
    motionBtn.type = "button";
    vpTools.append(gridBtn, motionBtn);

    const captionChip = el("div", "dr-cam-caption");
    const motionBar = el("div", "dr-cam-motion-bar");
    const motionFill = el("div", "dr-cam-motion-fill");
    motionBar.appendChild(motionFill);

    viewport.append(canvasHost, gridOverlay, teleHud, vpTools, captionChip, motionBar);
    panel.appendChild(stageWrap);

    /* ── 底部 5 列滚轮选择器（参照参考图 2）── */
    const colsDef = [
      { key: "shotSize", title: "景别" },
      { key: "cameraAngle", title: "视角" },
      { key: "focalLength", title: "焦段" },
      { key: "cameraMove", title: "运镜" },
      { key: "lighting", title: "光影" },
    ];
    const wheelsWrap = el("div", "dr-cam-wheels");
    panel.appendChild(wheelsWrap);

    const colRefs = [];
    let openPopover = null;
    const closePopover = () => {
      if (openPopover) {
        openPopover.remove();
        openPopover = null;
      }
    };

    function updateHud() {
      const spec = resolveOpticalSpec(draft.shotSize, draft.cameraAngle, draft.focalLength, 16 / 9);
      const szMeta = (C().SHOT_SIZES || []).find((s) => s.id === draft.shotSize);
      const mvMeta = (C().CAMERA_MOVES || []).find((m) => m.id === draft.cameraMove);
      teleHud.textContent = `${Math.round(spec.focalMm)}mm · FOV ${spec.vFovDeg.toFixed(1)}° · 物距 ${spec.distanceM.toFixed(2)}m`;
      captionChip.textContent = `${szMeta ? szMeta.label : draft.shotSize} · ${spec.angleLabel} · ${mvMeta ? mvMeta.label : draft.cameraMove} · ${draft.lighting}`;
      const isStatic = draft.cameraMove === "static";
      motionBtn.disabled = isStatic;
      motionBtn.textContent = isStatic ? "静止" : playMotion ? "⏸ 运镜" : "▶ 运镜";
      motionBtn.classList.toggle("is-on", !isStatic && playMotion);
      motionBar.style.opacity = !isStatic ? "1" : "0";
      gridOverlay.hidden = !showRuleOfThirds;
      gridBtn.classList.toggle("is-on", showRuleOfThirds);
    }

    function renderWheelCardContent(node, opt, isCenter) {
      node.innerHTML = "";
      if (!opt) {
        node.classList.add("is-empty");
        return;
      }
      node.classList.remove("is-empty");
      if (opt.isNumber) {
        const num = el("span", "dr-cam-card-num", opt.label);
        const unit = el("span", "dr-cam-card-unit", opt.unit || "mm");
        node.append(num, unit);
        if (isCenter && opt.sub) node.appendChild(el("span", "dr-cam-card-sub", opt.sub));
      } else {
        if (opt.icon && isCenter) {
          const ic = el("span", "dr-cam-card-icon");
          ic.innerHTML = opt.icon;
          node.appendChild(ic);
        }
        const lbl = el("span", "dr-cam-card-label", opt.label);
        node.appendChild(lbl);
      }
    }

    function refreshWheels() {
      colRefs.forEach((cr, ci) => {
        const list = cr.options;
        let idx = list.findIndex((x) => x.value === draft[cr.key]);
        if (idx < 0 && cr.key === "cameraAngle") {
          const nk = normalizeCameraAngle(draft[cr.key]);
          idx = list.findIndex((x) => normalizeCameraAngle(x.value) === nk);
        }
        if (idx < 0) idx = 0;
        cr.index = idx;
        cr.el.classList.toggle("is-focused", ci === activeColIdx);
        const prev = idx > 0 ? list[idx - 1] : null;
        const cur = list[idx] || null;
        const next = idx < list.length - 1 ? list[idx + 1] : null;
        renderWheelCardContent(cr.prevBtn, prev, false);
        renderWheelCardContent(cr.curBtn, cur, true);
        renderWheelCardContent(cr.nextBtn, next, false);
        cr.prevBtn.disabled = !prev;
        cr.nextBtn.disabled = !next;
        cr.upBtn.disabled = !prev;
        cr.dnBtn.disabled = !next;
      });
    }

    function selectOption(colIdx, nextIdx) {
      const cr = colRefs[colIdx];
      if (!cr) return;
      const clamped = Math.max(0, Math.min(cr.options.length - 1, nextIdx));
      const opt = cr.options[clamped];
      if (!opt) return;
      activeColIdx = colIdx;
      draft[cr.key] = opt.value;
      if (cr.key === "cameraMove") motionPhase = 0;
      refreshWheels();
      applySceneState();
      updateHud();
    }

    function stepCol(colIdx, delta) {
      const cr = colRefs[colIdx];
      if (!cr) return;
      selectOption(colIdx, cr.index + delta);
    }

    colsDef.forEach((cd, ci) => {
      const options = buildColumnOptions(cd.key, prefs, draft[cd.key]);
      const col = el("div", "dr-cam-col");
      const title = el("div", "dr-cam-col-title", cd.title);
      const upBtn = el("button", "dr-cam-arrow-btn", "▲");
      upBtn.type = "button";
      const prevBtn = el("button", "dr-cam-card is-dim");
      prevBtn.type = "button";
      const curBtn = el("button", "dr-cam-card is-active");
      curBtn.type = "button";
      const nextBtn = el("button", "dr-cam-card is-dim");
      nextBtn.type = "button";
      const dnBtn = el("button", "dr-cam-arrow-btn", "▼");
      dnBtn.type = "button";

      const cr = { key: cd.key, options, index: 0, el: col, upBtn, dnBtn, prevBtn, curBtn, nextBtn };
      colRefs.push(cr);

      upBtn.onclick = () => stepCol(ci, -1);
      dnBtn.onclick = () => stepCol(ci, 1);
      prevBtn.onclick = () => stepCol(ci, -1);
      nextBtn.onclick = () => stepCol(ci, 1);
      curBtn.onclick = (e) => {
        e.stopPropagation();
        activeColIdx = ci;
        refreshWheels();
        if (openPopover && openPopover.dataset.col === cd.key) {
          closePopover();
          return;
        }
        closePopover();
        const pop = el("div", "dr-cam-popover");
        pop.dataset.col = cd.key;
        options.forEach((opt, oi) => {
          const item = el("button", "dr-cam-pop-item" + (oi === cr.index ? " is-on" : ""), opt.isNumber ? `${opt.label}${opt.unit || "mm"} · ${opt.sub}` : opt.label);
          item.type = "button";
          item.onclick = () => { selectOption(ci, oi); closePopover(); };
          pop.appendChild(item);
        });
        col.appendChild(pop);
        openPopover = pop;
      };
      col.addEventListener("wheel", (e) => {
        e.preventDefault();
        if (Math.abs(e.deltaY) < 4) return;
        stepCol(ci, e.deltaY > 0 ? 1 : -1);
      }, { passive: false });
      col.append(title, upBtn, prevBtn, curBtn, nextBtn, dnBtn);
      wheelsWrap.appendChild(col);
    });

    /* ── 底栏 ── */
    const footer = el("div", "dr-cam-ft");
    footer.appendChild(el("span", "dr-cam-hint", "滚轮 / 方向键切换参数 · 点击当前卡片展开列表 · Esc 关闭"));
    const ftBtns = el("div", "dr-cam-ft-btns");
    const cancelBtn = el("button", "dr-cam-ghost-btn", "取消");
    cancelBtn.type = "button";
    const okBtn = el("button", "dr-cam-ok-btn", "确认");
    okBtn.type = "button";
    ftBtns.append(cancelBtn, okBtn);
    footer.appendChild(ftBtns);
    panel.appendChild(footer);

    /* ── 3D 影棚引擎状态 ── */
    let THREE_LIB = null;
    let renderer = null;
    let scene = null;
    let camera = null;
    let envRt = null;
    let otsProxy = null;
    let cycMeshMat = null;
    let lights = null;
    let rafId = 0;
    let motionPhase = 0;
    let lastTs = 0;
    let ro = null;

    function applySceneState() {
      if (!scene || !lights || !camera) return;
      const lt = resolveLightingSpec(draft.lighting);
      scene.background = new THREE_LIB.Color(lt.bg);
      if (cycMeshMat) {
        cycMeshMat.color.setHex(lt.cyc);
      }
      lights.key.color.setHex(lt.keyColor);
      lights.key.intensity = lt.keyIntensity;
      lights.key.position.set(lt.keyPos[0], lt.keyPos[1], lt.keyPos[2]);
      lights.fill.color.setHex(lt.fillColor);
      lights.fill.intensity = lt.fillIntensity;
      lights.fill.position.set(lt.fillPos[0], lt.fillPos[1], lt.fillPos[2]);
      lights.rim.color.setHex(lt.rimColor);
      lights.rim.intensity = lt.rimIntensity;
      lights.rim.position.set(lt.rimPos[0], lt.rimPos[1], lt.rimPos[2]);
      lights.hemi.color.setHex(lt.hemiSky);
      lights.hemi.groundColor.setHex(lt.hemiGround);
      lights.hemi.intensity = lt.hemiIntensity;
      if (renderer) renderer.toneMappingExposure = lt.exposure;

      const opt = resolveOpticalSpec(draft.shotSize, draft.cameraAngle, draft.focalLength, camera.aspect || 16 / 9);
      if (otsProxy) otsProxy.visible = opt.isOts;
      updateCameraFrame(0);
    }

    function updateCameraFrame(dtSec) {
      if (!camera || !THREE_LIB) return;
      const isStatic = draft.cameraMove === "static";
      if (!isStatic && playMotion) {
        const dur = draft.cameraMove === "orbit" ? 6.5 : draft.cameraMove === "whip" ? 2.6 : 4.2;
        motionPhase = (motionPhase + dtSec / dur) % 1;
      }
      const opt = resolveOpticalSpec(draft.shotSize, draft.cameraAngle, draft.focalLength, camera.aspect || 16 / 9);
      const off = isStatic ? { distScale: 1, azDelta: 0, pitchDelta: 0, targetX: 0, targetY: 0, rollDelta: 0, progress: 0 } : evaluateCameraMoveOffset(draft.cameraMove, motionPhase, opt);

      camera.fov = opt.vFovDeg;
      camera.updateProjectionMatrix();

      if (opt.isPov) {
        camera.position.set(opt.camPos[0], opt.camPos[1] + off.targetY * 0.4, opt.camPos[2]);
        camera.lookAt(opt.target[0] + off.targetX * 1.6, opt.target[1] + off.pitchDelta * 1.5, opt.target[2]);
      } else {
        const dist = Math.max(0.55, Math.min(12.5, opt.distanceM * off.distScale));
        const az = opt.azRad + off.azDelta;
        const pitch = Math.max(-0.92, Math.min(1.42, opt.pitchRad + off.pitchDelta));
        const horiz = Math.cos(pitch) * dist;
        const cx = Math.sin(az) * horiz + off.targetX * 0.5;
        const cz = Math.cos(az) * horiz;
        const cy = Math.max(0.14, opt.target[1] + off.targetY + Math.sin(pitch) * dist);
        camera.position.set(cx, cy, cz);
        camera.lookAt(opt.target[0] + off.targetX * 0.35, opt.target[1] + off.targetY, opt.target[2]);
      }
      const totalRoll = ((opt.rollDeg + off.rollDelta) * Math.PI) / 180;
      if (Math.abs(totalRoll) > 1e-4) camera.rotateZ(totalRoll);

      motionFill.style.width = `${Math.round(motionPhase * 100)}%`;
    }

    function resizeRenderer() {
      if (!renderer || !camera) return;
      const w = Math.max(320, viewport.clientWidth || 720);
      const h = Math.max(180, viewport.clientHeight || 405);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }

    function startLoop() {
      lastTs = performance.now();
      const tick = (now) => {
        if (closed) return;
        const dt = Math.min(0.08, Math.max(0, (now - lastTs) / 1000));
        lastTs = now;
        if (renderer && scene && camera) {
          updateCameraFrame(dt);
          renderer.render(scene, camera);
        }
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
    }

    async function initThreeStudio() {
      try {
        const lib = await waitForThree();
        if (closed) return;
        const { THREE, GLTFLoader } = lib;
        THREE_LIB = THREE;

        renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "high-performance" });
        renderer.setPixelRatio(Math.min(2, root.devicePixelRatio || 1));
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 0.96;
        if ("outputColorSpace" in renderer && THREE.SRGBColorSpace) {
          renderer.outputColorSpace = THREE.SRGBColorSpace;
        }
        renderer.domElement.className = "dr-cam-canvas";
        canvasHost.innerHTML = "";
        canvasHost.appendChild(renderer.domElement);

        scene = new THREE.Scene();
        scene.background = new THREE.Color(0x7b7e83);
        envRt = buildStudioPmremEnv(THREE, renderer);
        scene.environment = envRt.texture;

        camera = new THREE.PerspectiveCamera(35, 16 / 9, 0.05, 80);

        const hemi = new THREE.HemisphereLight(0xd8dfe8, 0x5c5c58, 0.65);
        const key = new THREE.DirectionalLight(0xfff2e0, 3.1);
        key.position.set(-2.6, 2.7, 2.2);
        key.castShadow = true;
        key.shadow.mapSize.width = 2048;
        key.shadow.mapSize.height = 2048;
        key.shadow.camera.near = 0.5;
        key.shadow.camera.far = 14;
        const d = 3.2;
        key.shadow.camera.left = -d;
        key.shadow.camera.right = d;
        key.shadow.camera.top = d;
        key.shadow.camera.bottom = -d;
        key.shadow.bias = -0.0005;
        key.shadow.normalBias = 0.018;

        const fill = new THREE.DirectionalLight(0xd1e3ff, 1.0);
        fill.position.set(3.0, 2.2, 2.2);
        const rim = new THREE.DirectionalLight(0xf5ede0, 1.85);
        rim.position.set(1.4, 2.8, -2.6);
        scene.add(hemi, key, fill, rim);
        lights = { hemi, key, fill, rim };

        // 先秒开内置纯 Three.js 1:1 木质假人影棚（零等待、零阻塞），
        // 再在后台尝试无感升级至静态打包的 GLB（不启动任何 Blender 进程）
        const fallback = buildProceduralWoodenStudio(THREE);
        let activeModel = fallback.model;
        otsProxy = fallback.otsProxy;
        cycMeshMat = fallback.cycMeshMat;
        scene.add(activeModel);
        resizeRenderer();
        applySceneState();
        startLoop();

        if (typeof api().directorReadCameraStudioAsset === "function") {
          loadStudioGlbBytes()
            .then((glbBuf) => {
              if (closed) return;
              const loader = new GLTFLoader();
              loader.parse(glbBuf.slice(0), "", (gltf) => {
                if (closed) return;
                const glbModel = gltf.scene;
                let glbOts = null;
                let glbCycMat = null;
                glbModel.traverse((obj) => {
                  if (obj.name === "OTS_Shoulder_Proxy") glbOts = obj;
                  if (obj.isMesh) {
                    const isFloorOrCyc = /Studio_Cyclorama|Floor_Ring|Floor_Cross/i.test(obj.name);
                    obj.castShadow = !isFloorOrCyc;
                    obj.receiveShadow = true;
                    if (/Studio_Cyclorama/i.test(obj.name) && obj.material) {
                      glbCycMat = obj.material.clone();
                      glbCycMat.roughness = 0.94;
                      glbCycMat.metalness = 0.0;
                      glbCycMat.envMapIntensity = 0.25;
                      obj.material = glbCycMat;
                    } else if (obj.material) {
                      obj.material.envMapIntensity = obj.material.metalness > 0.5 ? 1.25 : 0.55;
                    }
                  }
                });
                scene.remove(activeModel);
                activeModel = glbModel;
                otsProxy = glbOts;
                cycMeshMat = glbCycMat;
                scene.add(activeModel);
                applySceneState();
              }, () => { /* 保持内置纯 Three.js 影棚 */ });
            })
            .catch(() => { /* 无静态 GLB 桥时保持内置纯 Three.js 影棚 */ });
        }
      } catch (err) {
        if (closed) return;
        teleHud.textContent = "3D 渲染初始化失败：" + (err && err.message ? err.message : String(err));
      }
    }

    /* ── 事件绑定与回收 ── */
    function cleanup() {
      if (closed) return;
      closed = true;
      closePopover();
      if (rafId) cancelAnimationFrame(rafId);
      if (ro) try { ro.disconnect(); } catch (_) {}
      document.removeEventListener("keydown", onKeyDown, true);
      panel.removeEventListener("click", onPanelClick);
      try { if (envRt) envRt.dispose(); } catch (_) {}
      try { if (renderer) renderer.dispose(); } catch (_) {}
      backdrop.remove();
    }

    function onKeyDown(e) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (openPopover) closePopover();
        else cleanup();
      } else if (e.key === "ArrowLeft") {
        activeColIdx = Math.max(0, activeColIdx - 1);
        refreshWheels();
      } else if (e.key === "ArrowRight") {
        activeColIdx = Math.min(colRefs.length - 1, activeColIdx + 1);
        refreshWheels();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        stepCol(activeColIdx, -1);
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        stepCol(activeColIdx, 1);
      } else if (e.key === "Enter" && !openPopover) {
        e.preventDefault();
        if (typeof o.onApply === "function") o.onApply(Object.assign({}, draft));
        cleanup();
      }
    }

    function onPanelClick(e) {
      if (openPopover && !e.target.closest(".dr-cam-popover") && !e.target.closest(".dr-cam-card.is-active")) {
        closePopover();
      }
    }

    gridBtn.onclick = () => { showRuleOfThirds = !showRuleOfThirds; updateHud(); };
    motionBtn.onclick = () => { playMotion = !playMotion; updateHud(); };
    resetBtn.onclick = () => {
      draft.shotSize = "fs";
      draft.cameraAngle = (anglePrefs && anglePrefs[0]) || "平视";
      draft.focalLength = "35mm";
      draft.cameraMove = "static";
      draft.lighting = (Array.isArray(prefs.lightingPresets) && prefs.lightingPresets[0]) || "自然柔和日光";
      motionPhase = 0;
      refreshWheels();
      applySceneState();
      updateHud();
    };
    closeBtn.onclick = () => cleanup();
    cancelBtn.onclick = () => cleanup();
    okBtn.onclick = () => {
      if (typeof o.onApply === "function") o.onApply(Object.assign({}, draft));
      cleanup();
    };

    document.addEventListener("keydown", onKeyDown, true);
    panel.addEventListener("click", onPanelClick);
    document.body.appendChild(backdrop);

    if (typeof ResizeObserver === "function") {
      ro = new ResizeObserver(() => resizeRenderer());
      ro.observe(viewport);
    }

    refreshWheels();
    updateHud();
    initThreeStudio();

    return { close: cleanup };
  }

  root.MTDirectorCameraModal = {
    open,
    normalizeCameraAngle,
    parseFocalMm,
    resolveOpticalSpec,
    resolveLightingSpec,
    buildProceduralWoodenStudio,
  };
})(typeof globalThis !== "undefined" ? globalThis : window);
