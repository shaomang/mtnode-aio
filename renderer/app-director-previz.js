"use strict";
/* ============================================================================
 * renderer/app-director-previz.js — Sculta WASM + Three.js 3D 白模预演工作台
 * ----------------------------------------------------------------------------
 * 核心能力：
 *   · 绑定至整个片段（shot.previzStage），统一舞台 + 整段机位轨（支持分镜硬切 ease:"step"）
 *   · 播放 / 拖动时间轴时实时同步显示当前分镜信息（编号、标题、时长区间、景别/运镜/焦段/光影、画面描述）
 *   · 通过主进程 IPC 调用 Sculta WASM 编译 Sculta-Pipe 代码为 Y-up GLB（零 GPU、毫秒级）
 *   · 通过 directorReadBinary 读取 GLB 字节并走 GLTFLoader.parse（零 fetch(file:) CSP 冲突）
 *   · 4 种着色模式：白模 (clay) / 原色 (shaded) / 深度图 (depth, ControlNet) / 线框 (wire)
 *   · 真实 35mm 焦段相机 (camera.setFocalLength) + 画幅锁定 + 三分线构图参考
 *   · 机位关键帧动画播放、捕获当前机位、快速运镜预设（静止/推/拉/环绕/摇/升）
 *   · 导出白模参考图 (PNG) 与运镜视频 (MP4/WebM)，支持直接设为首帧 / 加入本章参考
 *   · 无头 renderHeadless() 供 MCP previz_render 全自动调用
 * ========================================================================== */
(function () {
  const C = () => window.MTDirectorCore;
  const api = () => window.api || {};

  function el(tag, cls, txt) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (txt != null) n.textContent = txt;
    return n;
  }

  function r2(n) {
    return Math.round((Number(n) || 0) * 100) / 100;
  }

  function waitForThree(timeoutMs) {
    if (window.MTThree && window.MTThree.THREE) return Promise.resolve(window.MTThree);
    return new Promise((resolve, reject) => {
      let done = false;
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        reject(new Error("Three.js 渲染内核加载超时"));
      }, timeoutMs || 8000);
      const onReady = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(window.MTThree);
      };
      window.addEventListener("mtnode:three-ready", onReady, { once: true });
    });
  }

  function aspectToDims(aspectRatio, maxLongSide) {
    const ar = String(aspectRatio || "16:9");
    const longS = Math.max(320, Math.min(1920, Math.round(Number(maxLongSide) || 960)));
    const m = /^(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)$/.exec(ar);
    const rw = m ? Number(m[1]) : 16;
    const rh = m ? Number(m[2]) : 9;
    let w, h;
    if (rw >= rh) {
      w = longS;
      h = Math.round((longS * rh) / rw);
    } else {
      h = longS;
      w = Math.round((longS * rw) / rh);
    }
    w = Math.max(240, w - (w % 2));
    h = Math.max(240, h - (h % 2));
    return { width: w, height: h, ratio: w / h };
  }

  function lightingPresetParams(presetName) {
    const s = String(presetName || "");
    if (/黄金|逆光/.test(s)) return { keyColor: 0xffc685, hemiSky: 0xffe4c4, hemiGround: 0x3b2c20, rimColor: 0xff9e44, bg: "#221a16", intensity: 1.75, az: 145, el: 24 };
    if (/霓虹|冷暖/.test(s)) return { keyColor: 0xff6b9d, hemiSky: 0x4fc3f7, hemiGround: 0x1a1525, rimColor: 0x22d3ee, bg: "#11131a", intensity: 1.6, az: -55, el: 32 };
    if (/伦勃朗|低照/.test(s)) return { keyColor: 0xffe2be, hemiSky: 0x3a3e47, hemiGround: 0x121316, rimColor: 0x7c9cb8, bg: "#0f1116", intensity: 1.9, az: 52, el: 44 };
    if (/阴雨|冷调/.test(s)) return { keyColor: 0xc8d9ea, hemiSky: 0x8ea4ba, hemiGround: 0x262b32, rimColor: 0xa3c0d9, bg: "#1b2028", intensity: 1.1, az: 15, el: 72 };
    if (/顶光|戏剧/.test(s)) return { keyColor: 0xfff5e6, hemiSky: 0x2f333a, hemiGround: 0x101114, rimColor: 0x8aa0b8, bg: "#101217", intensity: 2.0, az: 10, el: 82 };
    if (/影棚|柔和/.test(s)) return { keyColor: 0xffffff, hemiSky: 0xe6eaf0, hemiGround: 0x494d56, rimColor: 0xd0e2f2, bg: "#1e2128", intensity: 1.3, az: 38, el: 48 };
    return { keyColor: 0xfff6ea, hemiSky: 0xdce6f2, hemiGround: 0x3a3d42, rimColor: 0xa8c4dc, bg: "#1a1d24", intensity: 1.35, az: 42, el: 55 };
  }

  function effectiveGlbPathOf(shot) {
    const pv = C().resolveSegmentPreviz(shot);
    return pv.glbPath || "";
  }

  function effectivePartsOf(shot) {
    const pv = C().resolveSegmentPreviz(shot);
    return Array.isArray(pv.parts) ? pv.parts : [];
  }

  function buildDepthMaterial(THREE, nearDist, farDist) {
    return new THREE.ShaderMaterial({
      uniforms: {
        uNear: { value: Math.max(0.1, nearDist) },
        uFar: { value: Math.max(nearDist + 1, farDist) },
      },
      vertexShader: [
        "varying float vViewZ;",
        "void main() {",
        "  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);",
        "  vViewZ = -mvPos.z;",
        "  gl_Position = projectionMatrix * mvPos;",
        "}",
      ].join("\n"),
      fragmentShader: [
        "uniform float uNear;",
        "uniform float uFar;",
        "varying float vViewZ;",
        "void main() {",
        "  float d = clamp((vViewZ - uNear) / max(0.001, (uFar - uNear)), 0.0, 1.0);",
        "  float c = 1.0 - d;",
        "  gl_FragColor = vec4(vec3(c), 1.0);",
        "}",
      ].join("\n"),
    });
  }

  async function createStageController(opts) {
    const lib = await waitForThree();
    const { THREE, GLTFLoader, OrbitControls } = lib;

    const canvas = opts.canvas;
    const width = Math.max(240, Math.round(Number(opts.width) || 640));
    const height = Math.max(240, Math.round(Number(opts.height) || 360));

    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      preserveDrawingBuffer: true,
      powerPreference: "default",
    });
    renderer.setPixelRatio(opts.pixelRatio || Math.min(2, window.devicePixelRatio || 1));
    renderer.setSize(width, height, false);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    if (THREE.ACESFilmicToneMapping) {
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.0;
    }

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(opts.bgColor || "#1a1d24");

    const camera = new THREE.PerspectiveCamera(35, width / height, 0.1, 500);
    camera.filmGauge = 36;
    camera.setFocalLength(C().parseFocalMm(opts.focalLength, 50));
    camera.position.set(4, 3, 6);

    const hemi = new THREE.HemisphereLight(0xdce6f2, 0x3a3d42, 0.72);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff6ea, 1.35);
    keyLight.position.set(6, 10, 7);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.width = 1024;
    keyLight.shadow.mapSize.height = 1024;
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 60;
    const sd = 12;
    keyLight.shadow.camera.left = -sd;
    keyLight.shadow.camera.right = sd;
    keyLight.shadow.camera.top = sd;
    keyLight.shadow.camera.bottom = -sd;
    keyLight.shadow.bias = -0.0005;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xa8c4dc, 0.5);
    rimLight.position.set(-7, 5, -6);
    scene.add(rimLight);

    const grid = new THREE.GridHelper(24, 24, 0x4b5563, 0x2c323d);
    grid.visible = opts.showGrid !== false;
    scene.add(grid);

    const shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(80, 80),
      new THREE.ShadowMaterial({ opacity: 0.3 }),
    );
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = -0.002;
    shadowPlane.receiveShadow = true;
    scene.add(shadowPlane);

    const controls = opts.interactive
      ? new OrbitControls(camera, canvas)
      : null;
    if (controls) {
      controls.enableDamping = true;
      controls.dampingFactor = 0.08;
      controls.target.set(0, 1, 0);
      controls.update();
    }

    let modelGroup = null;
    let modelCenter = new THREE.Vector3(0, 1, 0);
    let modelRadius = 2.5;
    let origMats = new Map();
    let partBindings = new Map();
    let partBindingsLower = new Map();
    let wireOverlays = [];
    let currentShade = String(opts.shadeMode || "clay");
    let depthMat = buildDepthMaterial(THREE, 0.5, 18);
    const clayMat = new THREE.MeshStandardMaterial({
      color: 0xd9d6ce,
      roughness: 0.86,
      metalness: 0.02,
    });
    const wireLineMat = new THREE.LineBasicMaterial({ color: 0x22262e, transparent: true, opacity: 0.58 });

    function updateDepthBounds() {
      const dist = camera.position.distanceTo(modelCenter);
      const near = Math.max(0.1, dist - modelRadius * 1.45);
      const far = Math.max(near + 0.5, dist + modelRadius * 1.55);
      depthMat.uniforms.uNear.value = near;
      depthMat.uniforms.uFar.value = far;
    }

    function applyShade(mode) {
      currentShade = String(mode || "clay");
      for (const line of wireOverlays) {
        if (line.parent) line.parent.remove(line);
        try { line.geometry.dispose(); } catch (_) {}
      }
      wireOverlays = [];

      if (currentShade === "depth") {
        scene.background = new THREE.Color("#000000");
        grid.visible = false;
        shadowPlane.visible = false;
      } else {
        scene.background = new THREE.Color(opts.bgColor || "#1a1d24");
        grid.visible = opts.showGrid !== false;
        shadowPlane.visible = true;
      }

      if (!modelGroup) return;
      updateDepthBounds();
      modelGroup.traverse((obj) => {
        if (!obj.isMesh) return;
        obj.castShadow = currentShade !== "depth";
        obj.receiveShadow = currentShade !== "depth";
        if (currentShade === "shaded") {
          const orig = origMats.get(obj.uuid);
          if (orig) obj.material = orig;
        } else if (currentShade === "depth") {
          obj.material = depthMat;
        } else {
          obj.material = clayMat;
          if (currentShade === "wire" && obj.geometry) {
            const eg = new THREE.EdgesGeometry(obj.geometry, 22);
            const ls = new THREE.LineSegments(eg, wireLineMat);
            obj.add(ls);
            wireOverlays.push(ls);
          }
        }
      });
    }

    function applyLighting({ preset, azimuth, elevation, intensity }) {
      const p = lightingPresetParams(preset);
      const azDeg = Number.isFinite(Number(azimuth)) ? Number(azimuth) : p.az;
      const elDeg = Number.isFinite(Number(elevation)) ? Number(elevation) : p.el;
      const intVal = Number.isFinite(Number(intensity)) ? Number(intensity) : p.intensity;
      const az = (azDeg * Math.PI) / 180;
      const elR = (elDeg * Math.PI) / 180;
      const r = Math.max(8, modelRadius * 3.2);
      keyLight.position.set(
        modelCenter.x + r * Math.cos(elR) * Math.sin(az),
        modelCenter.y + r * Math.sin(elR),
        modelCenter.z + r * Math.cos(elR) * Math.cos(az),
      );
      keyLight.color.setHex(p.keyColor);
      keyLight.intensity = intVal;
      hemi.color.setHex(p.hemiSky);
      hemi.groundColor.setHex(p.hemiGround);
      rimLight.color.setHex(p.rimColor);
      rimLight.position.set(
        modelCenter.x - r * Math.sin(az) * 0.8,
        modelCenter.y + r * 0.45,
        modelCenter.z - r * Math.cos(az) * 0.8,
      );
      if (currentShade !== "depth" && !opts.bgColorOverride) {
        opts.bgColor = p.bg;
        scene.background = new THREE.Color(p.bg);
      }
      const shadowSpan = Math.max(8, modelRadius * 2.2);
      keyLight.shadow.camera.left = -shadowSpan;
      keyLight.shadow.camera.right = shadowSpan;
      keyLight.shadow.camera.top = shadowSpan;
      keyLight.shadow.camera.bottom = -shadowSpan;
      keyLight.shadow.camera.updateProjectionMatrix();
    }

    function clearModel() {
      if (!modelGroup) return;
      for (const line of wireOverlays) {
        if (line.parent) line.parent.remove(line);
        try { line.geometry.dispose(); } catch (_) {}
      }
      wireOverlays = [];
      scene.remove(modelGroup);
      modelGroup.traverse((obj) => {
        if (obj.isMesh && obj.geometry) {
          try { obj.geometry.dispose(); } catch (_) {}
        }
      });
      origMats.clear();
      partBindings.clear();
      partBindingsLower.clear();
      modelGroup = null;
    }

    function bindSceneParts() {
      partBindings.clear();
      partBindingsLower.clear();
      if (!modelGroup) return;
      modelGroup.updateMatrixWorld(true);
      let container = modelGroup;
      if (container.children.length === 1 && !container.children[0].isMesh && container.children[0].children && container.children[0].children.length > 1) {
        container = container.children[0];
      }
      const children = container.children.slice();
      for (const child of children) {
        const name = String(child.name || "").trim();
        if (!name) continue;
        const b = new THREE.Box3().setFromObject(child);
        const pivot = new THREE.Group();
        pivot.name = name + "__pivot";
        if (!b.isEmpty()) {
          const cWorld = new THREE.Vector3();
          b.getCenter(cWorld);
          const cLocal = container.worldToLocal(cWorld.clone());
          pivot.position.copy(cLocal);
          child.position.sub(cLocal);
        }
        container.remove(child);
        pivot.add(child);
        container.add(pivot);
        const rec = {
          pivot,
          basePos: pivot.position.clone(),
          baseScale: pivot.scale.clone(),
        };
        partBindings.set(name, rec);
        partBindingsLower.set(name.toLowerCase(), rec);
      }
    }

    function applyActorStates(actorStates) {
      for (const rec of partBindings.values()) {
        rec.pivot.visible = true;
        rec.pivot.position.copy(rec.basePos);
        rec.pivot.rotation.set(0, 0, 0, "YXZ");
        rec.pivot.scale.copy(rec.baseScale);
      }
      if (!actorStates || typeof actorStates !== "object") return;
      const DEG = Math.PI / 180;
      for (const [partName, st] of Object.entries(actorStates)) {
        if (!st || typeof st !== "object") continue;
        const rec = partBindings.get(partName) || partBindingsLower.get(String(partName).toLowerCase());
        if (!rec) continue;
        rec.pivot.visible = st.visible !== false;
        if (Array.isArray(st.pos) && st.pos.length >= 3) {
          rec.pivot.position.set(Number(st.pos[0]) || 0, Number(st.pos[1]) || 0, Number(st.pos[2]) || 0);
        } else if (Array.isArray(st.offset) && st.offset.length >= 3) {
          rec.pivot.position.set(
            rec.basePos.x + (Number(st.offset[0]) || 0),
            rec.basePos.y + (Number(st.offset[1]) || 0),
            rec.basePos.z + (Number(st.offset[2]) || 0),
          );
        }
        if (Array.isArray(st.rotDeg) && st.rotDeg.length >= 3) {
          rec.pivot.rotation.set(
            (Number(st.rotDeg[0]) || 0) * DEG,
            (Number(st.rotDeg[1]) || 0) * DEG,
            (Number(st.rotDeg[2]) || 0) * DEG,
            "YXZ",
          );
        }
        if (Array.isArray(st.scale) && st.scale.length >= 3) {
          rec.pivot.scale.set(
            rec.baseScale.x * (Number.isFinite(Number(st.scale[0])) ? Number(st.scale[0]) : 1),
            rec.baseScale.y * (Number.isFinite(Number(st.scale[1])) ? Number(st.scale[1]) : 1),
            rec.baseScale.z * (Number.isFinite(Number(st.scale[2])) ? Number(st.scale[2]) : 1),
          );
        }
      }
    }

    async function loadGlbFromBytes(ab) {
      clearModel();
      if (!ab) return { ok: true, empty: true };
      const loader = new GLTFLoader();
      const gltf = await new Promise((resolve, reject) => {
        loader.parse(ab, "", resolve, reject);
      });
      modelGroup = gltf.scene || new THREE.Group();
      modelGroup.traverse((obj) => {
        if (obj.isMesh) {
          origMats.set(obj.uuid, obj.material);
          obj.castShadow = true;
          obj.receiveShadow = true;
        }
      });
      scene.add(modelGroup);
      bindSceneParts();
      const box = new THREE.Box3().setFromObject(modelGroup);
      if (!box.isEmpty()) {
        box.getCenter(modelCenter);
        const sphere = new THREE.Sphere();
        box.getBoundingSphere(sphere);
        modelRadius = Math.max(0.8, sphere.radius);
        shadowPlane.position.y = Math.min(-0.002, box.min.y - 0.002);
        grid.position.y = Math.min(0, box.min.y);
      }
      applyShade(currentShade);
      return {
        ok: true,
        center: [r2(modelCenter.x), r2(modelCenter.y), r2(modelCenter.z)],
        radius: r2(modelRadius),
      };
    }

    async function loadGlbFromDisk(workId, glbPath) {
      if (!glbPath) {
        clearModel();
        return { ok: true, empty: true };
      }
      const bin = await api().directorReadBinary({ workId, path: glbPath });
      if (!bin || !bin.ok || !bin.bytes) {
        return { ok: false, error: (bin && bin.error) || "读取 GLB 文件失败" };
      }
      const arr = bin.bytes instanceof Uint8Array ? bin.bytes : new Uint8Array(bin.bytes);
      const ab = arr.buffer.slice(arr.byteOffset, arr.byteOffset + arr.byteLength);
      return loadGlbFromBytes(ab);
    }

    function applyCameraState(camState) {
      if (!camState) return;
      camera.position.set(camState.pos[0], camState.pos[1], camState.pos[2]);
      camera.setFocalLength(C().parseFocalMm(camState.focalMm, 50));
      if (controls) {
        controls.target.set(camState.target[0], camState.target[1], camState.target[2]);
        controls.update();
      } else {
        camera.lookAt(camState.target[0], camState.target[1], camState.target[2]);
      }
      if (camState.rollDeg) {
        camera.rotateZ((Number(camState.rollDeg) * Math.PI) / 180);
      }
      camera.updateProjectionMatrix();
      if (currentShade === "depth") updateDepthBounds();
    }

    function getCameraState(tSec) {
      const tgt = controls ? controls.target : modelCenter;
      return {
        t: r2(tSec || 0),
        pos: [r2(camera.position.x), r2(camera.position.y), r2(camera.position.z)],
        target: [r2(tgt.x), r2(tgt.y), r2(tgt.z)],
        focalMm: Math.round(camera.getFocalLength()),
        rollDeg: 0,
        ease: "smooth",
      };
    }

    function renderFrame() {
      if (currentShade === "depth") updateDepthBounds();
      renderer.render(scene, camera);
    }

    function resize(w, h) {
      const nw = Math.max(200, Math.round(w));
      const nh = Math.max(150, Math.round(h));
      renderer.setSize(nw, nh, false);
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
      renderFrame();
    }

    function setShowGrid(flag) {
      opts.showGrid = !!flag;
      grid.visible = currentShade !== "depth" && !!flag;
    }

    function dispose() {
      if (controls) controls.dispose();
      clearModel();
      try { clayMat.dispose(); } catch (_) {}
      try { wireLineMat.dispose(); } catch (_) {}
      try { depthMat.dispose(); } catch (_) {}
      try { renderer.dispose(); } catch (_) {}
    }

    return {
      THREE,
      renderer,
      scene,
      camera,
      controls,
      getCenter: () => modelCenter.clone(),
      getRadius: () => modelRadius,
      loadGlbFromBytes,
      loadGlbFromDisk,
      applyShade,
      applyLighting,
      applyActorStates,
      applyCameraState,
      getCameraState,
      setShowGrid,
      renderFrame,
      resize,
      dispose,
    };
  }

  function makePresetTrack(preset, curPose, durSec) {
    const dur = Math.max(0.5, Number(durSec) || 2);
    const p0 = curPose.pos.slice();
    const t0 = curPose.target.slice();
    const foc = C().parseFocalMm(curPose.focalMm, 50);
    const dx = p0[0] - t0[0];
    const dy = p0[1] - t0[1];
    const dz = p0[2] - t0[2];
    const dist = Math.max(1.2, Math.sqrt(dx * dx + dy * dy + dz * dz));
    const ux = dx / dist, uy = dy / dist, uz = dz / dist;

    if (preset === "push_in") {
      return [
        { t: 0, pos: p0, target: t0, focalMm: foc, rollDeg: 0, ease: "smooth" },
        { t: r2(dur), pos: [r2(t0[0] + ux * dist * 0.58), r2(t0[1] + uy * dist * 0.58), r2(t0[2] + uz * dist * 0.58)], target: t0, focalMm: foc, rollDeg: 0, ease: "smooth" },
      ];
    }
    if (preset === "pull_out") {
      return [
        { t: 0, pos: p0, target: t0, focalMm: foc, rollDeg: 0, ease: "smooth" },
        { t: r2(dur), pos: [r2(t0[0] + ux * dist * 1.55), r2(t0[1] + uy * dist * 1.4), r2(t0[2] + uz * dist * 1.55)], target: t0, focalMm: foc, rollDeg: 0, ease: "smooth" },
      ];
    }
    if (preset === "orbit") {
      const a0 = Math.atan2(dx, dz);
      const rXZ = Math.max(1, Math.hypot(dx, dz));
      const frames = [];
      for (let i = 0; i <= 4; i++) {
        const u = i / 4;
        const ang = a0 + (Math.PI * 0.65) * u;
        frames.push({
          t: r2(dur * u),
          pos: [r2(t0[0] + Math.sin(ang) * rXZ), r2(p0[1]), r2(t0[2] + Math.cos(ang) * rXZ)],
          target: t0,
          focalMm: foc,
          rollDeg: 0,
          ease: "linear",
        });
      }
      return frames;
    }
    if (preset === "pan") {
      const shift = Math.max(0.8, dist * 0.35);
      return [
        { t: 0, pos: p0, target: [r2(t0[0] - shift), t0[1], t0[2]], focalMm: foc, rollDeg: 0, ease: "smooth" },
        { t: r2(dur), pos: p0, target: [r2(t0[0] + shift), t0[1], t0[2]], focalMm: foc, rollDeg: 0, ease: "smooth" },
      ];
    }
    if (preset === "crane_up") {
      return [
        { t: 0, pos: p0, target: t0, focalMm: foc, rollDeg: 0, ease: "smooth" },
        { t: r2(dur), pos: [p0[0], r2(p0[1] + Math.max(1.2, dist * 0.55)), r2(p0[2] * 1.05)], target: [t0[0], r2(t0[1] + 0.4), t0[2]], focalMm: foc, rollDeg: 0, ease: "smooth" },
      ];
    }
    return [
      { t: 0, pos: p0, target: t0, focalMm: foc, rollDeg: 0, ease: "smooth" },
    ];
  }

  function recordCanvasVideo(canvas, durationSec, fps, stepFrameFn) {
    return new Promise((resolve, reject) => {
      if (typeof MediaRecorder !== "function" || typeof canvas.captureStream !== "function") {
        reject(new Error("当前渲染环境不支持 MediaRecorder 录屏导出"));
        return;
      }
      const rate = Math.max(12, Math.min(30, Math.round(Number(fps) || 24)));
      const stream = canvas.captureStream(rate);
      const mimeTypes = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"];
      const mime = mimeTypes.find((m) => MediaRecorder.isTypeSupported(m)) || "video/webm";
      const chunks = [];
      let mr;
      try {
        mr = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 4000000 });
      } catch (e) {
        mr = new MediaRecorder(stream);
      }
      mr.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };
      mr.onerror = (ev) => reject(ev.error || new Error("视频录制失败"));
      mr.onstop = async () => {
        try {
          const blob = new Blob(chunks, { type: "video/webm" });
          const reader = new FileReader();
          reader.onloadend = () => {
            const url = String(reader.result || "");
            const idx = url.indexOf(",");
            resolve({ ok: true, base64: idx >= 0 ? url.slice(idx + 1) : url, ext: "webm" });
          };
          reader.onerror = () => reject(new Error("读取视频流失败"));
          reader.readAsDataURL(blob);
        } catch (err) {
          reject(err);
        }
      };

      const totalMs = Math.max(500, Math.round((Number(durationSec) || 2) * 1000));
      stepFrameFn(0);
      mr.start();
      const start = performance.now();
      const tick = () => {
        const elapsed = performance.now() - start;
        const t = Math.min(totalMs / 1000, elapsed / 1000);
        stepFrameFn(t);
        if (elapsed >= totalMs) {
          setTimeout(() => { try { mr.stop(); } catch (_) {} }, 80);
          return;
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  }

  /* ── Headless Render（供 MCP previz_render 全自动调用，片段级）───────────── */
  async function renderHeadless(opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const work = o.work;
    const shot = o.shot;
    if (!work || !shot) return { ok: false, error: "缺少 work/shot 参数" };
    const pv = C().resolveSegmentPreviz(shot);
    const glbPath = pv.glbPath || "";
    if (!glbPath) return { ok: false, error: "该片段尚未编译 3D 白模 GLB，请先调用 previz_build" };

    const tl = C().computeSubShotTimeline(shot);
    const dur = tl.totalDurationSec;
    const firstInfo = C().getSubShotAtTime(shot, Number(o.timeSec) || 0);
    const dims = aspectToDims(work.look && work.look.aspectRatio, Math.max(o.width || 0, o.height || 0) || 1024);
    const width = o.width || dims.width;
    const height = o.height || dims.height;
    const offCanvas = document.createElement("canvas");
    offCanvas.width = width;
    offCanvas.height = height;

    let ctrl;
    try {
      ctrl = await createStageController({
        canvas: offCanvas,
        width,
        height,
        pixelRatio: 1,
        interactive: false,
        shadeMode: o.style || pv.shadeMode || "clay",
        bgColor: pv.bgColor || "#1a1d24",
        showGrid: pv.showGrid,
        focalLength: firstInfo.subShot ? firstInfo.subShot.focalLength : 50,
      });
      const loaded = await ctrl.loadGlbFromDisk(work.id, glbPath);
      if (!loaded.ok) return loaded;
      ctrl.applyLighting({
        preset: pv.lightingPreset || (firstInfo.subShot && firstInfo.subShot.lighting),
        azimuth: pv.lightAzimuth,
        elevation: pv.lightElevation,
        intensity: pv.lightIntensity,
      });
      ctrl.applyShade(o.style || pv.shadeMode || "clay");

      const applyAt = (t) => {
        const curInfo = C().getSubShotAtTime(shot, t);
        const fbFoc = C().parseFocalMm(curInfo.subShot && curInfo.subShot.focalLength, 50);
        const cam = C().evaluateCameraAtTime(pv.cameraTrack, t, fbFoc);
        ctrl.applyActorStates(C().evaluateActorTracksAtTime(pv.actorTracks, t));
        ctrl.applyCameraState(cam);
        ctrl.renderFrame();
      };

      if (o.mode === "video") {
        const rec = await recordCanvasVideo(offCanvas, dur, o.fps || (work.look && work.look.fps) || 24, applyAt);
        return Object.assign({}, rec, { glbPath, width, height, durationSec: dur });
      }
      applyAt(Number(o.timeSec) || 0);
      const dataUrl = offCanvas.toDataURL("image/png");
      return { ok: true, base64: dataUrl, ext: "png", glbPath, width, height };
    } catch (e) {
      return { ok: false, error: String((e && e.message) || e) };
    } finally {
      if (ctrl) ctrl.dispose();
    }
  }

  /* ── 交互式 3D 白模预演弹窗（片段级 · Persistent · 实时同步当前分镜信息）── */
  function openPrevizModal(ctx) {
    const { work, chapter, shot, saveProject, rerender, notify, openModal, closeModal } = ctx;
    const pv = C().resolveSegmentPreviz(shot);
    const timeline = C().computeSubShotTimeline(shot);
    const dur = timeline.totalDurationSec;

    let activeTab = "model"; // model | camera | renders
    let curTime = Math.max(0, Math.min(dur, Number(ctx.startTimeSec) || 0));
    let playing = false;
    let rafId = 0;
    let lastTs = 0;
    let ctrl = null;
    let disposed = false;
    let showThirds = true;
    let lastRenderedSubIdx = -1;

    const root = el("div", "dr-pv-root");
    const mainCol = el("div", "dr-pv-main");
    const sideCol = el("div", "dr-pv-side");
    root.append(mainCol, sideCol);

    // 左侧视口
    const ar = (work.look && work.look.aspectRatio) || "16:9";
    const dims = aspectToDims(ar, 720);
    const vpWrap = el("div", "dr-pv-vp-wrap");
    const vpFrame = el("div", "dr-pv-vp-frame");
    vpFrame.style.aspectRatio = `${dims.width} / ${dims.height}`;
    const canvas = document.createElement("canvas");
    canvas.className = "dr-pv-canvas";
    canvas.width = dims.width;
    canvas.height = dims.height;

    const thirds = el("div", "dr-pv-thirds");
    thirds.innerHTML = '<i class="v1"></i><i class="v2"></i><i class="h1"></i><i class="h2"></i>';
    const hud = el("div", "dr-pv-hud", "");
    const emptyHint = el("div", "dr-pv-empty");
    const emptyCard = el("div", "dr-pv-empty-card");
    emptyCard.append(
      el("div", "dr-pv-empty-title", "当前片段尚无 3D 白模预演"),
      el("div", "dr-mu", `选择通过第三方 Agent（MCP）或 MTNode 本地 Agent 为本片段（${timeline.spans.length} 镜 · ${dur.toFixed(1)}s）构建统一白模舞台与机位轨`),
    );
    const emptyBtns = el("div", "dr-pv-empty-btns");
    const btnEmptyMcp = el("button", "dr-btn pri sm", "使用 MCP（复制提示词）");
    btnEmptyMcp.id = "btnPvUseMcp";
    btnEmptyMcp.type = "button";
    const btnEmptyLocal = el("button", "dr-btn cyan sm", "使用本地 Agent 生成");
    btnEmptyLocal.id = "btnPvUseLocal";
    btnEmptyLocal.type = "button";
    emptyBtns.append(btnEmptyMcp, btnEmptyLocal);
    const promptPreviewWrap = el("div", "dr-pv-prompt-preview");
    promptPreviewWrap.style.display = "none";
    const promptPreviewTa = el("textarea", "dr-textarea dr-mono");
    promptPreviewTa.rows = 7;
    promptPreviewTa.readOnly = true;
    promptPreviewWrap.appendChild(promptPreviewTa);
    emptyCard.append(emptyBtns, promptPreviewWrap);
    emptyHint.appendChild(emptyCard);

    const buildPromptNow = () => C().buildPrevizMcpPrompt({
      work,
      chapter,
      shot,
      effAssets: C().getChapterEffectiveAssets(work, chapter),
    });

    const handleCopyMcp = () => {
      const prompt = buildPromptNow();
      promptPreviewTa.value = prompt;
      if (window.MTDirectorStudio && typeof window.MTDirectorStudio.showMcpPromptPopover === "function") {
        window.MTDirectorStudio.showMcpPromptPopover({
          title: "3D 白模预演 MCP 指令",
          text: prompt,
          anchorEl: btnEmptyMcp,
          notify,
        });
        return;
      }
      promptPreviewWrap.style.display = "block";
      if (typeof appClipboardWrite === "function") {
        appClipboardWrite(prompt);
        notify("已复制第三方 Agent MCP 片段白模生成提示词", "ok");
      } else {
        notify("已生成提示词，请手动从预览框复制", "warn");
      }
    };

    const handleDispatchLocal = () => {
      const prompt = buildPromptNow();
      if (typeof agentSessionSend === "function") {
        agentSessionSend(prompt);
        notify("已派发片段 3D 白模预演任务给本地 Agent", "ok");
      } else if (typeof appClipboardWrite === "function") {
        appClipboardWrite(prompt);
        notify("未检测到活跃本地会话，已复制提示词到剪贴板", "warn");
      } else {
        promptPreviewTa.value = prompt;
        promptPreviewWrap.style.display = "block";
      }
    };

    btnEmptyMcp.onclick = handleCopyMcp;
    btnEmptyLocal.onclick = handleDispatchLocal;

    vpFrame.append(canvas, thirds, hud, emptyHint);
    vpWrap.appendChild(vpFrame);
    mainCol.appendChild(vpWrap);

    // 实时同步的当前分镜信息栏
    const subInfoBar = el("div", "dr-pv-subshot-bar");
    const subInfoHd = el("div", "dr-pv-subshot-hd");
    const subInfoDesc = el("div", "dr-pv-subshot-desc");
    subInfoBar.append(subInfoHd, subInfoDesc);
    mainCol.appendChild(subInfoBar);

    // 底部播放与导出工具条（含按时长比例分布的分镜区间条）
    const ctrlBar = el("div", "dr-pv-controls");
    const shotStrip = el("div", "dr-pv-shot-strip");
    const stripBtns = [];
    timeline.spans.forEach((sp) => {
      const sb = el("button", "dr-pv-shot-seg", `#${sp.order} ${sp.subShot.title || "分镜"}`);
      sb.type = "button";
      sb.style.flexGrow = String(Math.max(0.5, sp.durationSec));
      sb.style.flexBasis = "0";
      sb.title = `#${sp.order} ${sp.subShot.title || ""} (${sp.startSec.toFixed(1)}–${sp.endSec.toFixed(1)}s)`;
      sb.onclick = () => { stopPlay(); applyAtTime(sp.startSec); };
      stripBtns.push(sb);
      shotStrip.appendChild(sb);
    });
    const playRow = el("div", "dr-row-nw");
    const playB = el("button", "dr-btn sm pri", "▶ 播放");
    const tSlider = document.createElement("input");
    tSlider.type = "range";
    tSlider.min = "0";
    tSlider.max = String(dur);
    tSlider.step = "0.02";
    tSlider.value = String(curTime);
    tSlider.style.flex = "1";
    const tLbl = el("span", "dr-mono dr-mu", `${curTime.toFixed(2)}s / ${dur.toFixed(1)}s`);
    tLbl.style.minWidth = "96px";
    tLbl.style.textAlign = "right";
    playRow.append(playB, tSlider, tLbl);

    const kfBar = el("div", "dr-row");
    const capB = el("button", "dr-btn xs cyan", "+ 捕获当前机位");
    const moveSel = el("select", "dr-select sm");
    [["", "快速运镜预设…"], ["static", "静止机位"], ["push_in", "缓推 Push-In"], ["pull_out", "拉远 Pull-Out"], ["orbit", "环绕 Orbit"], ["pan", "摇镜 Pan"], ["crane_up", "升镜 Crane Up"]].forEach(([v, l]) => {
      const o = el("option", "", l); o.value = v; moveSel.appendChild(o);
    });
    const shadeSeg = el("div", "dr-seg");
    const shadeBtns = {};
    [["clay", "白模"], ["shaded", "原色"], ["depth", "深度"], ["wire", "线框"]].forEach(([id, lbl]) => {
      const b = el("button", (pv.shadeMode || "clay") === id ? "on" : "", lbl);
      b.type = "button";
      b.onclick = () => {
        pv.shadeMode = id;
        Object.entries(shadeBtns).forEach(([k, btn]) => btn.classList.toggle("on", k === id));
        if (ctrl) { ctrl.applyShade(id); ctrl.renderFrame(); }
        saveProject(true);
        updateHud();
      };
      shadeBtns[id] = b;
      shadeSeg.appendChild(b);
    });
    const expImgB = el("button", "dr-btn xs", "导出参考图");
    const expVidB = el("button", "dr-btn xs", "导出整段视频");
    kfBar.append(capB, moveSel, shadeSeg, el("div", "dr-spacer", ""), expImgB, expVidB);
    ctrlBar.append(shotStrip, playRow, kfBar);
    mainCol.appendChild(ctrlBar);

    // 右侧面板 Tabs
    const sideTabs = el("div", "dr-pv-tabs");
    const sideBody = el("div", "dr-pv-side-body");
    sideCol.append(sideTabs, sideBody);

    const updateSubShotSync = (force) => {
      const cur = C().getSubShotAtTime(shot, curTime);
      const ss = cur.subShot || {};
      stripBtns.forEach((btn, idx) => btn.classList.toggle("on", idx === cur.index));
      if (force || cur.index !== lastRenderedSubIdx) {
        lastRenderedSubIdx = cur.index;
        subInfoHd.innerHTML = "";
        subInfoHd.append(
          el("span", "dr-chip run dr-mono", `#${cur.order} / ${timeline.spans.length}`),
          el("span", "dr-pv-subshot-title", ss.title || `分镜 ${cur.order}`),
          el("span", "dr-chip dr-mono", `${cur.startSec.toFixed(1)}–${cur.endSec.toFixed(1)}s`),
          el("span", "dr-chip", C().shotSizeInfo(ss.shotSize).label),
          el("span", "dr-chip", C().cameraMoveInfo(ss.cameraMove).label),
          el("span", "dr-chip", ss.cameraAngle || "平视"),
          el("span", "dr-chip dr-mono", ss.focalLength || "50mm"),
          el("span", "dr-chip", ss.lighting || "自然柔和日光"),
        );
        const desc = String(ss.description || "").trim();
        const dlg = String(ss.dialogue || "").trim();
        subInfoDesc.textContent = desc
          ? (dlg ? `${desc}  「${dlg}」` : desc)
          : (dlg ? `「${dlg}」` : "（当前分镜暂无画面描述）");
      }
      return cur;
    };

    const updateHud = () => {
      const glb = effectiveGlbPathOf(shot);
      const cur = updateSubShotSync(false);
      const ss = cur.subShot || {};
      const foc = ctrl ? Math.round(ctrl.camera.getFocalLength()) : C().parseFocalMm(ss.focalLength, 50);
      const modeLbl = { clay: "白模", shaded: "原色", depth: "深度图", wire: "线框" }[pv.shadeMode || "clay"] || "白模";
      hud.textContent = `${ar} · ${foc}mm · ${curTime.toFixed(2)}s/${dur.toFixed(1)}s · #${cur.order} ${ss.title || ""} · ${modeLbl}${glb ? "" : " · 空舞台"}`;
      emptyHint.style.display = glb ? "none" : "flex";
      thirds.style.display = showThirds ? "block" : "none";
    };

    const stopPlay = () => {
      playing = false;
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      playB.textContent = "▶ 播放";
    };

    const applyActorsAt = (t) => {
      if (ctrl && typeof ctrl.applyActorStates === "function") {
        ctrl.applyActorStates(C().evaluateActorTracksAtTime(pv.actorTracks, t));
      }
    };

    const applyAtTime = (t) => {
      curTime = Math.max(0, Math.min(dur, Number(t) || 0));
      tSlider.value = String(curTime);
      tLbl.textContent = `${curTime.toFixed(2)}s / ${dur.toFixed(1)}s`;
      const cur = C().getSubShotAtTime(shot, curTime);
      if (ctrl) {
        applyActorsAt(curTime);
        if ((pv.cameraTrack || []).length) {
          const st = C().evaluateCameraAtTime(pv.cameraTrack, curTime, cur.subShot ? cur.subShot.focalLength : 50);
          ctrl.applyCameraState(st);
        }
        ctrl.renderFrame();
      }
      updateHud();
    };

    playB.onclick = () => {
      if (playing) { stopPlay(); return; }
      if (!(pv.cameraTrack || []).length) {
        notify("请先捕获关键帧或选择快速运镜预设", "warn");
        return;
      }
      playing = true;
      playB.textContent = "⏸ 暂停";
      lastTs = performance.now();
      const loop = (now) => {
        if (!playing || disposed) return;
        const dt = (now - lastTs) / 1000;
        lastTs = now;
        let next = curTime + dt;
        if (next > dur) next = 0;
        applyAtTime(next);
        rafId = requestAnimationFrame(loop);
      };
      rafId = requestAnimationFrame(loop);
    };

    tSlider.oninput = () => {
      stopPlay();
      applyAtTime(Number(tSlider.value));
    };

    capB.onclick = () => {
      if (!ctrl) return;
      const pose = ctrl.getCameraState(curTime);
      if (!Array.isArray(pv.cameraTrack)) pv.cameraTrack = [];
      const hitIdx = pv.cameraTrack.findIndex((k) => Math.abs((Number(k.t) || 0) - pose.t) < 0.08);
      if (hitIdx >= 0) pv.cameraTrack[hitIdx] = pose;
      else pv.cameraTrack.push(pose);
      pv.cameraTrack.sort((a, b) => (Number(a.t) || 0) - (Number(b.t) || 0));
      saveProject();
      if (activeTab === "camera") renderSide();
      notify(`已捕获 ${pose.t.toFixed(2)}s 机位关键帧`, "ok");
    };

    moveSel.onchange = () => {
      const preset = moveSel.value;
      moveSel.value = "";
      if (!preset || !ctrl) return;
      pv.cameraTrack = makePresetTrack(preset, ctrl.getCameraState(0), dur);
      saveProject();
      applyAtTime(0);
      if (activeTab === "camera") renderSide();
      notify("已应用运镜预设", "ok");
    };

    expImgB.onclick = async () => {
      if (!ctrl) return;
      const glb = effectiveGlbPathOf(shot);
      if (!glb) { notify("请先编译 3D 白模", "warn"); return; }
      const cur = C().getSubShotAtTime(shot, curTime);
      ctrl.renderFrame();
      const dataUrl = canvas.toDataURL("image/png");
      const saved = await api().directorSaveBase64({
        projectId: work.id,
        base64: dataUrl,
        ext: "png",
        category: "previz",
        prefix: `${shot.code}_s${cur.order}_${pv.shadeMode || "clay"}`,
      });
      if (!saved || !saved.ok) { notify((saved && saved.error) || "保存参考图失败", "err"); return; }
      pv.renders.unshift({ id: C().uid("pvr"), kind: "image", style: pv.shadeMode || "clay", path: saved.path, timeSec: r2(curTime), createdAt: C().nowIso() });
      pv.lastImagePath = saved.path;
      saveProject();
      if (activeTab === "renders") renderSide();
      rerender && rerender();
      notify("已导出 3D 白模参考图", "ok");
    };

    expVidB.onclick = async () => {
      if (!ctrl) return;
      const glb = effectiveGlbPathOf(shot);
      if (!glb) { notify("请先编译 3D 白模", "warn"); return; }
      stopPlay();
      notify("正在录制整段运镜动画视频…", "ok");
      try {
        const rec = await recordCanvasVideo(canvas, dur, (work.look && work.look.fps) || 24, (t) => {
          curTime = t;
          tSlider.value = String(t);
          const cur = C().getSubShotAtTime(shot, t);
          applyActorsAt(t);
          if ((pv.cameraTrack || []).length) {
            ctrl.applyCameraState(C().evaluateCameraAtTime(pv.cameraTrack, t, cur.subShot ? cur.subShot.focalLength : 50));
          }
          ctrl.renderFrame();
          updateHud();
        });
        const saved = await api().directorSavePrevizVideo({
          projectId: work.id,
          base64: rec.base64,
          ext: rec.ext || "webm",
          prefix: `${shot.code}_${pv.shadeMode || "clay"}`,
          fps: (work.look && work.look.fps) || 24,
          transcodeMp4: true,
        });
        if (!saved || !saved.ok) { notify((saved && saved.error) || "保存视频失败", "err"); return; }
        pv.renders.unshift({ id: C().uid("pvr"), kind: "video", style: pv.shadeMode || "clay", path: saved.path, timeSec: dur, createdAt: C().nowIso() });
        pv.lastVideoPath = saved.path;
        saveProject();
        if (activeTab === "renders") renderSide();
        rerender && rerender();
        notify(`已导出整段运镜视频（${saved.transcoded ? "MP4" : "WebM"}）`, "ok");
      } catch (e) {
        notify("导出视频失败：" + ((e && e.message) || e), "err");
      }
    };

    const reloadActiveGlb = async () => {
      if (!ctrl) return;
      const glb = effectiveGlbPathOf(shot);
      if (!glb) {
        await ctrl.loadGlbFromDisk(work.id, "");
        ctrl.renderFrame();
        updateHud();
        return;
      }
      const res = await ctrl.loadGlbFromDisk(work.id, glb);
      if (!res.ok) {
        notify(res.error || "加载 GLB 失败", "err");
      } else {
        const cur = C().getSubShotAtTime(shot, curTime);
        const fbSub = cur.subShot;
        ctrl.applyLighting({ preset: pv.lightingPreset || (fbSub && fbSub.lighting), azimuth: pv.lightAzimuth, elevation: pv.lightElevation, intensity: pv.lightIntensity });
        applyActorsAt(curTime);
        if ((pv.cameraTrack || []).length) {
          ctrl.applyCameraState(C().evaluateCameraAtTime(pv.cameraTrack, curTime, fbSub ? fbSub.focalLength : 50));
        } else {
          const c = ctrl.getCenter();
          const rad = ctrl.getRadius();
          const d = Math.max(2.5, rad * 2.4);
          ctrl.applyCameraState({ pos: [c.x + d * 0.65, c.y + d * 0.35, c.z + d * 0.85], target: [c.x, c.y, c.z], focalMm: C().parseFocalMm(fbSub && fbSub.focalLength, 50), rollDeg: 0 });
        }
        ctrl.renderFrame();
      }
      updateHud();
    };

    const renderSide = () => {
      sideTabs.innerHTML = "";
      [["model", "Sculta 建模"], ["camera", "运镜与动态"], ["renders", `已导出 (${(pv.renders || []).length})`]].forEach(([id, lbl]) => {
        const b = el("button", "dr-pv-tab" + (activeTab === id ? " on" : ""), lbl);
        b.type = "button";
        b.onclick = () => { activeTab = id; renderSide(); };
        sideTabs.appendChild(b);
      });
      sideBody.innerHTML = "";

      if (activeTab === "model") {
        const ta = el("textarea", "dr-textarea dr-mono dr-pv-code");
        ta.rows = 11;
        ta.spellcheck = false;
        ta.placeholder = "示例 (Sculta-Pipe，Z-up 米制，覆盖本片段全部镜头):\nfloor = box(10, 10, 0.2, z0=0)\ntable = box(1.8, 0.9, 0.75, z0=0.2, at=(0,0,0))\nhero = cyl(0.28, 1.75, z0=0.2, at=(-1.2,0.2,0))";
        ta.value = pv.scultaCode || "";
        ta.oninput = () => { pv.scultaCode = ta.value; saveProject(true); };
        sideBody.appendChild(ta);

        const acts = el("div", "dr-row");
        const compileB = el("button", "dr-btn pri sm", "编译 3D 白模");
        const specB = el("button", "dr-btn sm", "语法参考");
        const copyMcpB = el("button", "dr-btn sm", "复制 MCP 指令");
        const agentB = el("button", "dr-btn sm cyan", "本地 Agent 生成");
        compileB.onclick = async () => {
          const code = ta.value.trim();
          if (!code) { notify("请先输入 Sculta-Pipe 代码", "warn"); return; }
          compileB.disabled = true;
          compileB.textContent = "编译中…";
          try {
            const r = await api().directorScultaBuild({
              projectId: work.id,
              scultaCode: code,
              unit: pv.unit || "m",
              prefix: `${shot.code}_stage`,
              renderPreviewPng: true,
              previewSize: 512,
              previewView: "iso",
            });
            if (!r || !r.ok) {
              notify((r && r.error) || "Sculta 编译失败", "err");
              return;
            }
            pv.scultaCode = code;
            pv.glbPath = r.glbPath;
            pv.scultaPngPath = r.pngPath || "";
            pv.parts = r.parts || [];
            pv.updatedAt = C().nowIso();
            if (!(pv.cameraTrack || []).length) {
              const cx = r.gltfCenterYUp[0], cy = r.gltfCenterYUp[1], cz = r.gltfCenterYUp[2];
              const d = Math.max(2.5, r.gltfRadius * 2.4);
              const firstSub = (timeline.spans[0] && timeline.spans[0].subShot) || null;
              const foc = C().parseFocalMm(firstSub && firstSub.focalLength, 35);
              pv.cameraTrack = [
                { t: 0, pos: [r2(cx + d * 0.65), r2(cy + d * 0.35), r2(cz + d * 0.85)], target: [cx, cy, cz], focalMm: foc, rollDeg: 0, ease: "smooth" },
                { t: dur, pos: [r2(cx + d * 0.52), r2(cy + d * 0.3), r2(cz + d * 0.72)], target: [cx, cy, cz], focalMm: foc, rollDeg: 0, ease: "smooth" },
              ];
            }
            saveProject();
            await reloadActiveGlb();
            renderSide();
            rerender && rerender();
            notify(`编译成功：${(r.parts || []).length} 个部件 (${Math.round(r.elapsedMs || 0)}ms)`, "ok");
          } finally {
            compileB.disabled = false;
            compileB.textContent = "编译 3D 白模";
          }
        };
        specB.onclick = async () => {
          const r = await api().directorScultaSpec({ dialect: "pipe" });
          const box = el("textarea", "dr-textarea dr-mono");
          box.rows = 16;
          box.readOnly = true;
          box.value = r && r.ok ? r.spec : ((r && r.error) || "获取规范失败");
          const wrap = el("div", "dr-col");
          wrap.appendChild(box);
          openModal("Sculta-Pipe 建模语法参考", wrap, [{ label: "关闭", primary: true, onClick: closeModal }], { wide: true });
        };
        copyMcpB.onclick = handleCopyMcp;
        agentB.onclick = handleDispatchLocal;
        acts.append(compileB, specB, copyMcpB, agentB);
        sideBody.appendChild(acts);

        const parts = effectivePartsOf(shot);
        sideBody.appendChild(el("div", "dr-lbl", `场景部件 (${parts.length})`));
        if (!parts.length) {
          sideBody.appendChild(el("div", "dr-mu", "暂无已编译部件。"));
        } else {
          const pList = el("div", "dr-pv-parts");
          parts.forEach((pt) => {
            const hasDyn = pv.actorTracks && Array.isArray(pv.actorTracks[pt.name]) && pv.actorTracks[pt.name].length > 0;
            const row = el("div", "dr-pv-part-row");
            row.append(
              el("span", "dr-mono", hasDyn ? `${pt.name} · 动态` : pt.name),
              el("span", "dr-mu dr-mono", `${pt.tris || 0} tris`),
              el("span", "dr-mu dr-mono", Array.isArray(pt.size) ? pt.size.map((v) => Number(v).toFixed(1)).join("×") : ""),
            );
            row.addEventListener("contextmenu", (ev) => {
              const st = window.MTDirectorStudio;
              if (!st || typeof st.openContextMenu !== "function") return;
              const recordActorAt = (visible) => {
                if (!pv.actorTracks || typeof pv.actorTracks !== "object") pv.actorTracks = {};
                if (!Array.isArray(pv.actorTracks[pt.name])) pv.actorTracks[pt.name] = [];
                const tNow = r2(curTime);
                const list = pv.actorTracks[pt.name];
                const kf = { t: tNow, visible: !!visible, offset: [0, 0, 0], rotDeg: [0, 0, 0], scale: [1, 1, 1], ease: visible ? "smooth" : "step" };
                const hit = list.findIndex((x) => Math.abs((Number(x.t) || 0) - tNow) < 0.08);
                if (hit >= 0) list[hit] = Object.assign({}, list[hit], { visible: !!visible, ease: kf.ease });
                else list.push(kf);
                list.sort((a, b) => (Number(a.t) || 0) - (Number(b.t) || 0));
                saveProject();
                applyAtTime(curTime);
                renderSide();
                notify(`已记录 ${pt.name} 在 ${tNow.toFixed(2)}s ${visible ? "显示" : "隐藏"}`, "ok");
              };
              st.openContextMenu(ev, [
                { header: pt.name },
                { label: `在当前时间 (${r2(curTime).toFixed(2)}s) 记动态帧（显示）`, onClick: () => recordActorAt(true) },
                { label: `在当前时间 (${r2(curTime).toFixed(2)}s) 记动态帧（隐藏）`, onClick: () => recordActorAt(false) },
                { sep: true },
                {
                  label: "复制部件名",
                  onClick: () => {
                    if (typeof appClipboardWrite === "function") { appClipboardWrite(pt.name); notify(`已复制部件名 ${pt.name}`, "ok"); }
                  },
                },
              ], { anchorEl: row });
            });
            pList.appendChild(row);
          });
          sideBody.appendChild(pList);
        }
      } else if (activeTab === "camera") {
        sideBody.appendChild(el("div", "dr-lbl", "机位关键帧（整段统一时间轴）"));
        const kfs = Array.isArray(pv.cameraTrack) ? pv.cameraTrack : [];
        if (!kfs.length) {
          sideBody.appendChild(el("div", "dr-mu", "拖拽左侧视口到理想机位后，点击「+ 捕获当前机位」。"));
        } else {
          kfs.forEach((kf, idx) => {
            const kfSub = C().getSubShotAtTime(shot, Number(kf.t) || 0);
            const isStep = kf.ease === "step" || kf.ease === "hold";
            const card = el("div", "dr-pv-kf");
            const r1 = el("div", "dr-row dr-between");
            r1.append(
              el("span", "dr-chip run dr-mono", `#${kfSub.order} · ${Number(kf.t).toFixed(2)}s · ${Math.round(kf.focalMm || 50)}mm`),
              el("span", "dr-mu dr-mono", `[${(kf.pos || []).map((v) => Number(v).toFixed(1)).join(",")}]`),
            );
            const r2 = el("div", "dr-row");
            const goB = el("button", "dr-btn xs", "跳转");
            goB.onclick = () => applyAtTime(Number(kf.t) || 0);
            const easeB = el("button", "dr-btn xs" + (isStep ? " cyan" : ""), isStep ? "硬切" : "平滑");
            easeB.title = "点击切换硬切（step）/ 平滑过渡（smooth）";
            easeB.onclick = () => {
              kf.ease = isStep ? "smooth" : "step";
              saveProject();
              renderSide();
            };
            const rmB = el("button", "dr-btn xs bad", "删");
            rmB.onclick = () => { pv.cameraTrack.splice(idx, 1); saveProject(); renderSide(); };
            r2.append(goB, easeB, rmB);
            card.append(r1, r2);
            card.addEventListener("contextmenu", (ev) => {
              const st = window.MTDirectorStudio;
              if (!st || typeof st.openContextMenu !== "function") return;
              st.openContextMenu(ev, [
                { header: `机位帧 · ${Number(kf.t).toFixed(2)}s` },
                { label: "跳转到该时间点", onClick: () => applyAtTime(Number(kf.t) || 0) },
                {
                  label: isStep ? "切换为平滑过渡 (smooth)" : "切换为硬切 (step)",
                  onClick: () => { kf.ease = isStep ? "smooth" : "step"; saveProject(); renderSide(); },
                },
                {
                  label: `复制到当前时间 (${r2(curTime).toFixed(2)}s)`,
                  onClick: () => {
                    const cp = Object.assign({}, C().clone(kf), { t: r2(curTime) });
                    pv.cameraTrack.push(cp);
                    pv.cameraTrack.sort((a, b) => (Number(a.t) || 0) - (Number(b.t) || 0));
                    saveProject();
                    renderSide();
                    notify(`已复制机位帧至 ${cp.t.toFixed(2)}s`, "ok");
                  },
                },
                { sep: true },
                {
                  label: "删除关键帧",
                  danger: true,
                  onClick: () => { pv.cameraTrack.splice(idx, 1); saveProject(); renderSide(); },
                },
              ], { anchorEl: card });
            });
            sideBody.appendChild(card);
          });
        }

        sideBody.appendChild(el("div", "dr-lbl", "物体动态 (actorTracks)"));
        if (!pv.actorTracks || typeof pv.actorTracks !== "object") pv.actorTracks = {};
        const partList = effectivePartsOf(shot);
        const addBox = el("div", "dr-pv-actor-add");
        const pSel = el("select", "dr-select sm");
        if (!partList.length) {
          const o = el("option", "", "（请先编译白模）"); o.value = ""; pSel.appendChild(o);
        } else {
          partList.forEach((pt) => { const o = el("option", "", pt.name); o.value = pt.name; pSel.appendChild(o); });
        }
        const vLbl = el("label", "dr-row-nw");
        const vCb = document.createElement("input"); vCb.type = "checkbox"; vCb.checked = true;
        vLbl.append(vCb, el("span", "dr-mu", "显"));
        const mkVec = (ph) => {
          const inp = el("input", "dr-input sm dr-mono dr-pv-actor-vec");
          inp.type = "number"; inp.step = "0.2"; inp.value = "0"; inp.title = ph; inp.placeholder = ph;
          return inp;
        };
        const ox = mkVec("ΔX"); const oy = mkVec("ΔY"); const oz = mkVec("ΔZ");
        const addAkB = el("button", "dr-btn xs cyan", "+ 记物体帧");
        addAkB.type = "button";
        addAkB.onclick = () => {
          const pn = pSel.value;
          if (!pn) { notify("请先编译 3D 白模并选择部件", "warn"); return; }
          if (!Array.isArray(pv.actorTracks[pn])) pv.actorTracks[pn] = [];
          const kf = {
            t: r2(curTime),
            visible: !!vCb.checked,
            offset: [r2(ox.value), r2(oy.value), r2(oz.value)],
            rotDeg: [0, 0, 0],
            scale: [1, 1, 1],
            ease: vCb.checked ? "smooth" : "step",
          };
          const list = pv.actorTracks[pn];
          const hit = list.findIndex((x) => Math.abs((Number(x.t) || 0) - kf.t) < 0.08);
          if (hit >= 0) list[hit] = Object.assign({}, list[hit], kf);
          else list.push(kf);
          list.sort((a, b) => (Number(a.t) || 0) - (Number(b.t) || 0));
          saveProject();
          applyAtTime(curTime);
          renderSide();
          notify(`已记录 ${pn} 在 ${kf.t.toFixed(2)}s 的动态帧`, "ok");
        };
        const rowA = el("div", "dr-row-nw");
        pSel.style.flex = "1";
        rowA.append(pSel, vLbl);
        const rowB = el("div", "dr-row-nw");
        rowB.append(el("span", "dr-mu", "Δ"), ox, oy, oz, addAkB);
        addBox.append(rowA, rowB);
        sideBody.appendChild(addBox);

        const animEntries = Object.entries(pv.actorTracks).filter(([, lst]) => Array.isArray(lst) && lst.length);
        if (!animEntries.length) {
          sideBody.appendChild(el("div", "dr-mu", "暂无物体动态关键帧，可控制任意部件在特定分镜显示/隐藏或位移。"));
        } else {
          animEntries.forEach(([pn, list]) => {
            list.forEach((ak, idx) => {
              const akSub = C().getSubShotAtTime(shot, Number(ak.t) || 0);
              const isVis = ak.visible !== false;
              const isStep = ak.ease === "step" || ak.ease === "hold";
              const off = Array.isArray(ak.offset) ? ak.offset.map((v) => Number(v).toFixed(1)).join(",") : "0,0,0";
              const card = el("div", "dr-pv-kf");
              const r1 = el("div", "dr-row dr-between");
              r1.append(
                el("span", "dr-chip dr-mono" + (isVis ? " ok" : ""), `${pn} · #${akSub.order} ${Number(ak.t).toFixed(2)}s`),
                el("span", "dr-mu dr-mono", `${isVis ? "显" : "隐"} Δ[${off}]`),
              );
              const r2 = el("div", "dr-row");
              const goB = el("button", "dr-btn xs", "跳转");
              goB.onclick = () => applyAtTime(Number(ak.t) || 0);
              const visB = el("button", "dr-btn xs", isVis ? "改隐藏" : "改显示");
              visB.onclick = () => { ak.visible = !isVis; saveProject(); applyAtTime(curTime); renderSide(); };
              const easeB = el("button", "dr-btn xs" + (isStep ? " cyan" : ""), isStep ? "硬切" : "平滑");
              easeB.onclick = () => { ak.ease = isStep ? "smooth" : "step"; saveProject(); applyAtTime(curTime); renderSide(); };
              const rmB = el("button", "dr-btn xs bad", "删");
              rmB.onclick = () => {
                list.splice(idx, 1);
                if (!list.length) delete pv.actorTracks[pn];
                saveProject(); applyAtTime(curTime); renderSide();
              };
              r2.append(goB, visB, easeB, rmB);
              card.append(r1, r2);
              card.addEventListener("contextmenu", (ev) => {
                const st = window.MTDirectorStudio;
                if (!st || typeof st.openContextMenu !== "function") return;
                st.openContextMenu(ev, [
                  { header: `${pn} · ${Number(ak.t).toFixed(2)}s` },
                  { label: "跳转到该时间点", onClick: () => applyAtTime(Number(ak.t) || 0) },
                  {
                    label: isVis ? "切换为隐藏" : "切换为显示",
                    onClick: () => { ak.visible = !isVis; saveProject(); applyAtTime(curTime); renderSide(); },
                  },
                  {
                    label: isStep ? "切换为平滑过渡 (smooth)" : "切换为硬切 (step)",
                    onClick: () => { ak.ease = isStep ? "smooth" : "step"; saveProject(); applyAtTime(curTime); renderSide(); },
                  },
                  { sep: true },
                  {
                    label: "删除动态帧",
                    danger: true,
                    onClick: () => {
                      list.splice(idx, 1);
                      if (!list.length) delete pv.actorTracks[pn];
                      saveProject(); applyAtTime(curTime); renderSide();
                    },
                  },
                ], { anchorEl: card });
              });
              sideBody.appendChild(card);
            });
          });
        }

        sideBody.appendChild(el("div", "dr-lbl", "灯光与辅助线"));
        const addSlider = (lbl, min, max, step, val, onChange) => {
          const row = el("div", "dr-pv-slider-row");
          const s = document.createElement("input");
          s.type = "range"; s.min = String(min); s.max = String(max); s.step = String(step); s.value = String(val);
          const vEl = el("span", "dr-mono dr-mu", String(val));
          s.oninput = () => { vEl.textContent = s.value; onChange(Number(s.value)); };
          row.append(el("span", "dr-mu", lbl), s, vEl);
          sideBody.appendChild(row);
        };
        const applyL = () => {
          if (!ctrl) return;
          const cur = C().getSubShotAtTime(shot, curTime);
          ctrl.applyLighting({ preset: pv.lightingPreset || (cur.subShot && cur.subShot.lighting), azimuth: pv.lightAzimuth, elevation: pv.lightElevation, intensity: pv.lightIntensity });
          ctrl.renderFrame();
        };
        addSlider("方位角", -180, 180, 1, pv.lightAzimuth ?? 42, (v) => { pv.lightAzimuth = v; applyL(); saveProject(true); });
        addSlider("仰角", 5, 88, 1, pv.lightElevation ?? 55, (v) => { pv.lightElevation = v; applyL(); saveProject(true); });
        addSlider("强度", 0.2, 3.0, 0.05, pv.lightIntensity ?? 1.35, (v) => { pv.lightIntensity = v; applyL(); saveProject(true); });

        const chkRow = el("div", "dr-row");
        const gLbl = el("label", "dr-row-nw");
        const gCb = document.createElement("input"); gCb.type = "checkbox"; gCb.checked = pv.showGrid !== false;
        gCb.onchange = () => { pv.showGrid = gCb.checked; if (ctrl) { ctrl.setShowGrid(gCb.checked); ctrl.renderFrame(); } saveProject(true); };
        gLbl.append(gCb, el("span", "dr-mu", "地面网格"));

        const tLbl = el("label", "dr-row-nw");
        const tCb = document.createElement("input"); tCb.type = "checkbox"; tCb.checked = showThirds;
        tCb.onchange = () => { showThirds = tCb.checked; updateHud(); };
        tLbl.append(tCb, el("span", "dr-mu", "三分构图线"));
        chkRow.append(gLbl, tLbl);
        sideBody.appendChild(chkRow);
      } else {
        const list = Array.isArray(pv.renders) ? pv.renders : [];
        if (!list.length) {
          sideBody.appendChild(el("div", "dr-mu", "尚未导出参考图或运镜视频，可点击左下「导出参考图」或「导出整段视频」。"));
        } else {
          const grid = el("div", "dr-pv-renders");
          list.forEach((rn, idx) => {
            const card = el("div", "dr-pv-render-card");
            const cov = el("div", "cov");
            if (rn.path && window.MTDirectorStudio && window.MTDirectorStudio.createThumbImg) {
              cov.appendChild(window.MTDirectorStudio.createThumbImg(rn.path, { edge: 260, container: cov, fallbackText: rn.kind }));
            }
            const openRenderPreview = (targetRn) => {
              const st = window.MTDirectorStudio;
              const valid = list.filter((x) => x && x.path);
              const items = valid.map((x) => ({
                id: x.id || x.path,
                path: x.path,
                name: `${shot.code} · ${x.style || "clay"} · ${x.kind === "video" ? "视频" : "图"}`,
                mediaType: x.kind === "video" ? "video" : "image",
                isPrimary: !!(x.kind === "image" && shot.continuity && shot.continuity.startFramePath === x.path),
                primaryLabel: x.kind === "image" ? "设为首帧" : "",
                onSetPrimary: x.kind === "image" ? () => {
                  shot.continuity = Object.assign({}, shot.continuity, { startFramePath: x.path });
                  saveProject();
                  notify("已设为当前片段首帧", "ok");
                  return true;
                } : null,
                onDelete: () => {
                  const di = pv.renders.indexOf(x);
                  if (di >= 0) pv.renders.splice(di, 1);
                  saveProject();
                  renderSide();
                  return true;
                },
                deleteLabel: "删除记录",
              }));
              const startIdx = Math.max(0, valid.indexOf(targetRn));
              if (st && typeof st.openDirectorPreview === "function") st.openDirectorPreview({ items, index: startIdx, project: work, notify });
              else if (typeof openFilePeek === "function") openFilePeek(targetRn.path);
            };
            cov.onclick = () => openRenderPreview(rn);
            const meta = el("div", "meta");
            meta.append(el("span", "dr-chip", `${rn.style || "clay"} · ${rn.kind === "video" ? "视频" : "图"}`));
            const acts = el("div", "dr-row");
            if (rn.kind === "image") {
              const ffB = el("button", "dr-btn xs", "设首帧");
              ffB.onclick = () => {
                shot.continuity = Object.assign({}, shot.continuity, { startFramePath: rn.path });
                saveProject();
                notify("已设为当前片段首帧", "ok");
              };
              const refB = el("button", "dr-btn xs pri", "加参考");
              refB.onclick = () => {
                const refName = `${shot.code}_${rn.style || "clay"}`;
                const ast = C().createDefaultAsset({ kind: "image", name: refName, mediaPath: rn.path, description: "3D 白模预演参考" });
                chapter.assets.push(ast);
                shot.refs.push({ assetId: ast.id, source: "chapter", role: "ref_image", variant: "" });
                saveProject();
                rerender && rerender();
                notify("已加入本章素材并引用到当前片段", "ok");
              };
              acts.append(ffB, refB);
            }
            const rmB = el("button", "dr-btn xs bad", "删");
            rmB.onclick = () => { pv.renders.splice(idx, 1); saveProject(); renderSide(); };
            acts.appendChild(rmB);
            meta.appendChild(acts);
            card.append(cov, meta);
            card.addEventListener("contextmenu", (ev) => {
              const st = window.MTDirectorStudio;
              if (!st || typeof st.openContextMenu !== "function") return;
              st.openContextMenu(ev, [
                { header: `${rn.style || "clay"} · ${rn.kind === "video" ? "视频" : "图"}` },
                rn.path ? { label: "预览", onClick: () => openRenderPreview(rn) } : null,
                (rn.kind === "image" && rn.path) ? {
                  label: "设为当前片段首帧",
                  onClick: () => {
                    shot.continuity = Object.assign({}, shot.continuity, { startFramePath: rn.path });
                    saveProject();
                    notify("已设为当前片段首帧", "ok");
                  },
                } : null,
                (rn.kind === "image" && rn.path) ? {
                  label: "加入本章素材并引用",
                  onClick: () => {
                    const refName = `${shot.code}_${rn.style || "clay"}`;
                    const ast = C().createDefaultAsset({ kind: "image", name: refName, mediaPath: rn.path, description: "3D 白模预演参考" });
                    chapter.assets.push(ast);
                    shot.refs.push({ assetId: ast.id, source: "chapter", role: "ref_image", variant: "" });
                    saveProject();
                    rerender && rerender();
                    notify("已加入本章素材并引用到当前片段", "ok");
                  },
                } : null,
                rn.path ? { label: "在资源管理器中显示", onClick: () => st.revealFileInExplorer(rn.path, notify) } : null,
                { sep: true },
                {
                  label: "删除记录",
                  danger: true,
                  onClick: () => { pv.renders.splice(idx, 1); saveProject(); renderSide(); },
                },
              ], { anchorEl: card });
            });
            grid.appendChild(card);
          });
          sideBody.appendChild(grid);
        }
      }
    };

    renderSide();
    updateSubShotSync(true);
    const title = `3D 白模预演 · ${shot.code}${shot.title ? " · " + shot.title : ""}（${timeline.spans.length} 镜 · ${dur.toFixed(1)}s）`;

    const cleanup = () => {
      if (disposed) return;
      disposed = true;
      stopPlay();
      if (ctrl) { ctrl.dispose(); ctrl = null; }
      closeModal();
    };

    openModal(title, root, [
      { label: "完成并关闭", primary: true, onClick: cleanup },
    ], {
      wide: true,
      width: "min(1180px, 95vw)",
      height: "min(84vh, 800px)",
    });

    // 初始化 Three.js 视口
    (async () => {
      try {
        const initSub = C().getSubShotAtTime(shot, curTime).subShot;
        ctrl = await createStageController({
          canvas,
          width: dims.width,
          height: dims.height,
          interactive: true,
          shadeMode: pv.shadeMode || "clay",
          bgColor: pv.bgColor || "#1a1d24",
          showGrid: pv.showGrid !== false,
          focalLength: initSub ? initSub.focalLength : 50,
        });
        if (disposed) { ctrl.dispose(); return; }
        await reloadActiveGlb();
        const anim = () => {
          if (disposed || !ctrl) return;
          if (!playing && ctrl.controls) {
            ctrl.controls.update();
            ctrl.renderFrame();
            updateHud();
          }
          requestAnimationFrame(anim);
        };
        requestAnimationFrame(anim);
      } catch (e) {
        notify("初始化 3D 视口失败：" + ((e && e.message) || e), "err");
      }
    })();

    // 监听弹窗节点被外部关闭（如 Esc）时回收 WebGL 上下文
    const obs = new MutationObserver(() => {
      if (!document.body.contains(root)) {
        obs.disconnect();
        if (!disposed) {
          disposed = true;
          stopPlay();
          if (ctrl) { ctrl.dispose(); ctrl = null; }
        }
      }
    });
    obs.observe(document.body, { childList: true, subtree: true });
  }

  function createLive3dPlayer(opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    const canvas = o.canvas;
    const glbBytesCache = new Map();
    const MAX_CACHE = 20;
    let curAspect = o.aspectRatio || "16:9";
    let ctrl = null;
    let ctrlPromise = null;
    let loadedModelKey = "";
    let loadingModelKey = "";
    let appliedLookKey = "";
    let loadSeq = 0;
    let disposed = false;
    let latestReq = null;

    const getCachedBytes = async (workId, glbPath) => {
      const ck = `${workId}|${glbPath}`;
      if (glbBytesCache.has(ck)) return glbBytesCache.get(ck).slice(0);
      const bin = await api().directorReadBinary({ workId, path: glbPath });
      if (!bin || !bin.ok || !bin.bytes) return null;
      const arr = bin.bytes instanceof Uint8Array ? bin.bytes : new Uint8Array(bin.bytes);
      const ab = arr.buffer.slice(arr.byteOffset, arr.byteOffset + arr.byteLength);
      if (glbBytesCache.size >= MAX_CACHE) {
        const oldest = glbBytesCache.keys().next().value;
        if (oldest !== undefined) glbBytesCache.delete(oldest);
      }
      glbBytesCache.set(ck, ab);
      return ab.slice(0);
    };

    const ensureCtrl = async (ar) => {
      if (ctrl) return ctrl;
      if (ctrlPromise) return ctrlPromise;
      const dims = aspectToDims(ar || curAspect, 720);
      canvas.width = dims.width;
      canvas.height = dims.height;
      ctrlPromise = createStageController({
        canvas,
        width: dims.width,
        height: dims.height,
        pixelRatio: 1,
        interactive: false,
        shadeMode: "shaded",
        bgColor: "#1a1d24",
        showGrid: true,
        focalLength: 50,
      }).then((c) => {
        if (disposed) { c.dispose(); return null; }
        ctrl = c;
        ctrlPromise = null;
        return c;
      }).catch((err) => {
        ctrlPromise = null;
        throw err;
      });
      return ctrlPromise;
    };

    const drawReqNow = (req) => {
      if (!ctrl || !req || !req.shot) return;
      const pv = C().resolveSegmentPreviz(req.shot);
      const curInfo = C().getSubShotAtTime(req.shot, req.localSec);
      const fbFoc = C().parseFocalMm(curInfo && curInfo.subShot && curInfo.subShot.focalLength, 50);
      if (typeof ctrl.applyActorStates === "function") {
        ctrl.applyActorStates(C().evaluateActorTracksAtTime(pv.actorTracks, req.localSec));
      }
      if (Array.isArray(pv.cameraTrack) && pv.cameraTrack.length > 0) {
        const cam = C().evaluateCameraAtTime(pv.cameraTrack, req.localSec, fbFoc);
        ctrl.applyCameraState(cam);
      } else {
        const ctr = ctrl.getCenter();
        const rad = Math.max(1.2, ctrl.getRadius());
        ctrl.applyCameraState({
          pos: [ctr.x + rad * 1.45, ctr.y + rad * 0.72, ctr.z + rad * 1.65],
          target: [ctr.x, ctr.y, ctr.z],
          focalMm: fbFoc,
          rollDeg: 0,
        });
      }
      ctrl.renderFrame();
    };

    const setAspectRatio = (ar) => {
      const nextAr = String(ar || "16:9");
      if (nextAr === curAspect && ctrl) return;
      curAspect = nextAr;
      if (ctrl) {
        const dims = aspectToDims(curAspect, 720);
        ctrl.resize(dims.width, dims.height);
        if (latestReq && loadedModelKey === latestReq.modelKey) drawReqNow(latestReq);
      }
    };

    const normalizeShade = (mode) => (
      mode === "shaded" || mode === "clay" || mode === "wire" || mode === "depth"
        ? mode
        : "shaded"
    );

    const applyLookToCtrl = (c, req, pv, effShade) => {
      const firstInfo = C().getSubShotAtTime(req.shot, req.localSec || 0);
      c.setShowGrid(pv.showGrid !== false);
      c.applyLighting({
        preset: pv.lightingPreset || (firstInfo && firstInfo.subShot && firstInfo.subShot.lighting),
        azimuth: pv.lightAzimuth,
        elevation: pv.lightElevation,
        intensity: pv.lightIntensity,
      });
      c.applyShade(effShade);
    };

    const renderShotAt = (req) => {
      if (disposed || !req || !req.shot) return { ready: false };
      const pv = C().resolveSegmentPreviz(req.shot);
      const glbPath = String(pv.glbPath || "").trim();
      if (!glbPath) return { ready: false };
      const effShade = normalizeShade(req.shadeMode);
      const modelKey = [req.workId || "", req.shot.id || "", glbPath].join("|");
      const lookKey = [
        effShade,
        pv.lightingPreset || "",
        pv.lightAzimuth,
        pv.lightElevation,
        pv.lightIntensity,
        pv.bgColor || "#1a1d24",
        pv.showGrid !== false ? "1" : "0",
      ].join("|");
      latestReq = Object.assign({}, req, { modelKey, lookKey, effShade });
      if (req.aspectRatio && req.aspectRatio !== curAspect) setAspectRatio(req.aspectRatio);

      if (ctrl && loadedModelKey === modelKey) {
        if (appliedLookKey !== lookKey) {
          applyLookToCtrl(ctrl, latestReq, pv, effShade);
          appliedLookKey = lookKey;
        }
        drawReqNow(latestReq);
        return { ready: true };
      }
      if (loadingModelKey === modelKey) return { ready: false };
      loadingModelKey = modelKey;
      const mySeq = ++loadSeq;
      (async () => {
        try {
          const [c, ab] = await Promise.all([
            ensureCtrl(req.aspectRatio || curAspect),
            getCachedBytes(req.workId, glbPath),
          ]);
          if (disposed || mySeq !== loadSeq || !c || !ab) return;
          const loaded = await c.loadGlbFromBytes(ab);
          if (disposed || mySeq !== loadSeq || !loaded || !loaded.ok) return;
          loadedModelKey = modelKey;
          loadingModelKey = "";
          if (latestReq && latestReq.modelKey === modelKey) {
            const latestPv = C().resolveSegmentPreviz(latestReq.shot);
            applyLookToCtrl(c, latestReq, latestPv, latestReq.effShade);
            appliedLookKey = latestReq.lookKey;
            drawReqNow(latestReq);
            if (typeof latestReq.onReady === "function") latestReq.onReady();
          }
        } catch (_) {
          if (mySeq === loadSeq) loadingModelKey = "";
        }
      })();
      return { ready: false };
    };

    const dispose = () => {
      disposed = true;
      loadSeq++;
      glbBytesCache.clear();
      if (ctrl) { try { ctrl.dispose(); } catch (_) {} ctrl = null; }
      loadedModelKey = "";
      loadingModelKey = "";
      appliedLookKey = "";
      latestReq = null;
    };

    return { renderShotAt, setAspectRatio, dispose };
  }

  window.MTDirectorPreviz = {
    openPrevizModal,
    renderHeadless,
    createLive3dPlayer,
    waitForThree,
  };
})();
