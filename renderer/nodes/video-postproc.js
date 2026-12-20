/* renderer/nodes/video-postproc.js — 自 renderer/app-nodes.js 拆分 */
/* ── 视频后处理节点（video_upscale / video_interp）执行体 */

/* 源视频端口取值：媒体值 / 路径文本 / 上游展示值统一收敛成本机绝对路径。
   外层包 withOwningWf：跨画布跑本层 / 后台批次时 S.wf 不是节点所在的图，
   按 S.wf 找线会一条都找不到（现场：整片报「请连接源视频输入（端子 V）」）。 */
function videoPostSlotValue(node, slot) {
  return withOwningWf(node, () => videoPostSlotValueIn(node, slot));
}
function videoPostSlotValueIn(node, slot) {
  const w = wiresTo(node.id).find(
    (x) => Number(x.toIndex) === Number(slot) && !wireFromIsControl(x),
  );
  if (!w) return null;
  const src = nodeById(w.from);
  if (!src) return null;
  const v = valueFromWire(w, node, 0);
  if (v && v.kind === "image") return null; /* 源视频端子不吃图像 */
  if (v && (v.kind === "video" || v.kind === "audio"))
    return { path: pathFromMediaValue(v) };
  if (v && v.kind === "text") {
    const t = String(v.text || "").trim();
    return t ? { path: pathFromMediaValue(t) } : null;
  }
  if (v && v.path) return { path: pathFromMediaValue(v) };
  if (v && v.text) {
    const t = String(v.text).trim();
    if (t) return { path: pathFromMediaValue(t) };
  }
  const d = displayValueOf(src, node);
  if (d && d.text != null) {
    const t = String(d.text).trim();
    if (t) return { path: pathFromMediaValue(t) };
  }
  if (d && d.image) return { path: String(d.image) };
  return null;
}

/** 源视频端子上接着的那颗上游（没接线 → null）。
 *  用途：把「真的没接线」和「接了线但上游还没产出」分成两句话 ——
 *  后者旧写法一律报「请连接源视频输入」，用户看到的像是「视频源未连接」，
 *  可线明明连着、重跑一次又好了（批量执行 H3 视频时的现场）。 */
function videoPostSourceNode(node, slot) {
  return withOwningWf(node, () => videoPostSourceNodeIn(node, slot));
}
function videoPostSourceNodeIn(node, slot) {
  const w = wiresTo(node.id).find(
    (x) => Number(x.toIndex) === Number(slot) && !wireFromIsControl(x),
  );
  return w ? nodeById(w.from) || null : null;
}

/* 输出路径解析：与 requireMediaGenExport 同款口径，但状态行写后处理节点的 videoStatus */
function requireVideoPostExport(node, quiet) {
  const exp = resolveMediaGenExport(node);
  if (exp && (exp.ok || exp.managed)) return exp;
  const msg = savePathResolveError(exp && exp.code);
  if (!quiet) toast(msg, "warn");
  if (node) node.videoStatus = msg;
  return null;
}

/* 源视频元数据（宽 / 高 / 帧率 / 时长）：渲染层离屏 <video> 读。
   超分要靠分辨率才执行「缩放到目标长边」；补帧要靠 fps 重算输出帧率。
   取不到一律回 0，宿主按 24fps、跳过目标长边缩放保守处理，绝不因此中断任务。 */
function probeVideoSourceMeta(path) {
  return new Promise((resolve) => {
    const out = { width: 0, height: 0, fps: 0, duration: 0 };
    const src = String(path || "").trim();
    if (!src || !window.api || !window.api.toFileUrl) return resolve(out);
    let v = null;
    let done = false;
    let timer = null;
    let frames = 0;
    let base = null;
    const finish = () => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      try {
        v.pause();
      } catch (_) {}
      try {
        v.removeAttribute("src");
        v.load();
      } catch (_) {}
      try {
        v.remove();
      } catch (_) {}
      resolve(out);
    };
    try {
      v = document.createElement("video");
      v.muted = true;
      v.playsInline = true;
      v.preload = "auto";
      /* 必须挂进文档、且不透明才会真的解码出帧（离屏到屏幕外、2px 大，
         不遮挡也不接收指针；用 opacity:0 会被合成器跳过 → 取不到帧率） */
      v.style.cssText =
        "position:fixed;left:-10000px;top:0;width:2px;height:2px;pointer-events:none";
      v.addEventListener("loadedmetadata", () => {
        out.width = Number(v.videoWidth) || 0;
        out.height = Number(v.videoHeight) || 0;
        out.duration = isFinite(v.duration) ? Number(v.duration) : 0;
      });
      v.addEventListener("error", finish);
      v.src = String(window.api.toFileUrl(src) || "");
      if (!v.src) {
        finish();
        return;
      }
      document.body.appendChild(v);
      /* 上限：无论哪条路径，2.5s 内一定收摊（只拿到分辨率也算有收获） */
      timer = setTimeout(finish, 2500);
      const rvfc =
        typeof v.requestVideoFrameCallback === "function"
          ? v.requestVideoFrameCallback.bind(v)
          : null;
      if (!rvfc) {
        v.addEventListener("loadedmetadata", () => setTimeout(finish, 80));
        return;
      }
      const tick = (_now, meta) => {
        if (done) return;
        const t = Number(meta && meta.mediaTime);
        const f = Number(meta && meta.presentedFrames);
        frames++;
        const fc = isFinite(f) ? f : frames;
        if (!base) base = { t, f: fc };
        else {
          const dt = t - base.t;
          const df = fc - base.f;
          if (dt >= 0.2 && df > 0) {
            out.fps = Math.max(1, Math.min(240, Math.round(df / dt)));
            finish();
            return;
          }
        }
        rvfc(tick);
      };
      v.play()
        .then(() => rvfc(tick))
        .catch(() => v.addEventListener("loadedmetadata", () => setTimeout(finish, 80)));
    } catch (_) {
      finish();
    }
  });
}

/* 组装 h3:postProcess 参数：kind 由节点类型决定；超分 / 补帧各自一组选项， */
function buildVideoPostRunParams(node, ctx) {
  const c = ctx || {};
  const exp = c.exp || {};
  /* 托管（输出接保存节点、节点自己没配路径）：不下发 outputDir / filename，
     命名与落盘交给宿主托管兜底，回执里的绝对路径只进 node.output。 */
  const outParams = exp.managed ? {} : { outputDir: exp.outputDir, filename: exp.filename };
  return {
    nodeId: node.id,
    kind: node.kind === "video_interp" ? "interp" : "upscale",
    canvasWorkflowId: (S.wf && S.wf.id) || "",
    sourcePath: String(c.sourcePath || ""),
    fps: Number(c.fps) || 24,
    bitDepth: Number(node.bitDepth) || 8,
    videoFormat: "auto",
    videoCodec: "auto",
    /* 分辨率缺失（探测失败）时宿主跳过「缩放到目标长边」，只出 x4 原始尺寸 */
    sourceWidth: Number(c.width) || 0,
    sourceHeight: Number(c.height) || 0,
    ...outParams,
    upscale: {
      model: videoUpscaleModelValue(node.model),
      /* 倍率 2 / 4：默认 2 = 输出只放大 2 倍（原生 x2 权重算力更低、速度更快） */
      scale: Number(node.scale) === 4 ? 4 : 2,
      targetLongSide: Number(node.targetLongSide) || 1920,
      perBatch: Number(node.perBatch) || 1,
      tile: Number(node.tile) || 0,
      /* 流式 / 图选路：默认逐帧分块流式；显式 graph 才走旧 ComfyUI 图链 */
      engine: node.engine === "graph" ? "graph" : "stream",
      /* 只透传节点显式存过的精度，空串表示「交给宿主按 lowVram / 显存决定」 */
      precision: node.precision === "fp16" || node.precision === "fp32" ? node.precision : "",
      /* 低显存安全档默认关：节点没存过就当关（只有显式 true 才开） */
      lowVram: node.lowVram === true,
    },
    interp: {
      multiplier: Number(node.multiplier) || 2,
      clearCacheEvery: Number(node.clearCacheEvery) || 2,
      batchSize: Number(node.batchSize) || 1,
      scaleFactor: node.scaleFactor != null ? Number(node.scaleFactor) : 1.0,
      /* 流式 / 图选路：默认逐帧流式补帧（内存与时长无关）；显式 graph 才走旧 ComfyUI 图链 */
      engine: node.engine === "graph" ? "graph" : "stream",
      /* 只透传节点显式存过的精度，空串表示「交给宿主按 lowVram / 显存决定」 */
      precision: node.precision === "fp16" || node.precision === "fp32" ? node.precision : "",
      lowVram: node.lowVram !== false,
    },
  };
}

async function playVideoPostNode(node, quiet) {
  const postModelId = node.kind === "video_interp" ? "video-interp-local" : "video-upscale-local";
  const useCloud = !!(
    window.MTNodeCompute &&
    window.MTNodeCompute.resolveTargetFor(node, postModelId)
  );
  if (!useCloud && (!window.api || !window.api.h3PostProcess)) {
    toast(I18n.t("视频生成插件未就绪"), "err");
    return;
  }
  /* 串行链出队后由 mediaRunPrestart 先点亮了运行态（显存预释放那段也算本次运行）：放行这一次交接。
     其余「running 且不是预点亮」的说明是上一次留下的残状态（没有运行体）：就地清残照常起跑，
     真在跑（有运行体证据）才等待。 */
  if (node.running && !node._prestart) {
    if (nodeRunAliveEvidence(node)) return;
    clearGhostRunningNode(node, "视频后处理起跑入口：running 残状态（无运行体）");
  }
  /* 同 video_gen：被终止过的节点不得再起跑 */
  if (mediaRunStopped(node)) {
    mediaGenMarkDropped(node, false);
    return;
  }

  const kind = node.kind === "video_interp" ? "interp" : "upscale";
  const label = kind === "interp" ? I18n.t("视频补帧") : I18n.t("视频超分");
  const forceFresh = !!node._forceFreshRun;
  node._forceFreshRun = false;
  const srcVal = videoPostSlotValue(node, 1);
  const sourcePath = String((srcVal && srcVal.path) || "").trim();
  if (!sourcePath) {
    /* 取不到值分两种：① 端子上根本没有线；② 有线但上游这一刻还没产出 */
    const up = videoPostSourceNode(node, 1);
    if (!up) {
      /* 真没接线（或源头节点已不在画布上）：只写状态行，静默（本层 / 后台批次里
         一颗一颗弹 toast 会把屏幕刷满，用户看到的正是「大量出现」的那一片）。 */
      const msg = I18n.t("请连接源视频输入（端子 V）");
      node.videoStatus = msg;
      renderCanvas();
      if (!quiet) toast(msg, "warn");
      return;
    }
    const upName = up.title || up.kind || I18n.t("上游节点");
    const upBusy = !!(
      up.running ||
      (typeof isNodePending === "function" && isNodePending(up)) ||
      (typeof mediaGenQueueHolds === "function" && mediaGenQueueHolds(up.id))
    );
    const upErr = String(up.error || "").trim();
    const msg = upBusy
      ? I18n.t(
          "源视频还没产出：上游「{name}」正在生成 / 排队，等它跑完再执行本节点（端子是连着线的，不是未连接）",
          { name: upName },
        )
      : upErr
        ? I18n.t("源视频没有产出：上游「{name}」失败了（{why}）。先修好上游再重跑本节点", {
            name: upName,
            why: upErr,
          })
        : I18n.t(
            "源视频还没产出：上游「{name}」还没有输出视频。先执行上游，或重新执行本节点",
            { name: upName },
          );
    /* 只写媒体状态行、不写 node.error：这一颗是「还没轮到源视频」而不是执行失败，
       写 error 会让「运行本层」把整层当成真报错终止（旧行为只是记一条空产出、继续跑）。 */
    node.videoStatus = msg;
    renderCanvas();
    if (!quiet) toast(msg, "warn");
    return;
  }

  if (!useCloud) {
    try {
      const lock = await fetchMediaGenLock();
      if (lock && lock.nodeId && lock.nodeId !== node.id) {
        node.error = mediaGenLockBusyMsg(lock);
        node._busyErrAt = Date.now(); /* 见 app.js sweepStaleMediaBusyErrors：新报的别当场扫掉 */
        node.videoStatus = node.error;
        if (!quiet) toast(node.error, "warn");
        renderCanvas();
        return;
      }
    } catch {}
  }

  const exp0 = requireVideoPostExport(node, quiet);
  if (!exp0) {
    renderCanvas();
    return;
  }
  const nRolls = attemptCount(node);

  let st = null;
  if (!useCloud) {
    try {
      st = await window.api.h3Status();
    } catch {}
  }
  {
    const ui = ensureBackendUiState(node);
    ui.ok = null;
    ui.info = useCloud ? {} : summarizeMediaBackendStatus(node, st);
    ui.genPct = 2;
    ui.genMsg = useCloud ? I18n.t("正在匹配云端算力…") : I18n.t("启动后端并处理…");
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
  node.videoStatus = useCloud ? I18n.t("正在匹配云端算力…") : I18n.t("启动后端并处理…");
  if (!useCloud) startMediaBackendRunWatcher(node);
  renderCanvas();

  const t0 = Date.now();
  let okCount = 0;
  let lastPath = "";
  let managedRun = false;

  try {
    const meta = await probeVideoSourceMeta(sourcePath);
    for (let roll = 1; roll <= nRolls; roll++) {
      if (mediaRunStopped(node)) break;
      const exp = await prepareMediaGenRollExport(node, roll, nRolls);
      if (!exp || !exp.ok) {
        requireVideoPostExport(node, quiet);
        node.error = savePathResolveError(exp && exp.code);
        node.videoStatus = node.error;
        if (!quiet) toast(node.error, "warn");
        return;
      }
      if (roll === 1 && nRolls === 1 && exp.renamed) {
        syncMediaGenPathFromExport(node, exp);
        if (!quiet) toast(I18n.t("目标文件已存在，改为保存为：") + exp.filename, "ok");
      }
      if (exp.managed) managedRun = true;
      {
        const ui = ensureBackendUiState(node);
        ui.genPct = Math.max(2, ui.genPct || 2);
        ui.genMsg =
          mediaGenRollProgressTag(node) +
          (nRolls > 1
            ? I18n.t("处理中…")
            : useCloud
              ? I18n.t("正在匹配云端算力…")
              : I18n.t("启动后端并处理…"));
        node.videoStatus = ui.genMsg;
      }
      node.genRollDone = roll - 1;
      refreshMediaNodeUi(node, { soft: true });

      const r = await withVramConfirm((forceVram) => {
        const params = buildVideoPostRunParams(node, {
          exp,
          sourcePath,
          fps: meta.fps,
          width: meta.width,
          height: meta.height,
        });
        if (meta && Number(meta.duration) > 0) params.durationSec = Number(meta.duration);
        if (forceFresh || roll > 1) params.forceFresh = true;
        if (forceVram) params.forceVram = true;
        if (useCloud) {
          return window.MTNodeCompute.runNodeWithCloud(postModelId, node, params, (ev) => {
            if (!ev) return;
            const ui = ensureBackendUiState(node);
            if (Number.isFinite(Number(ev.pct))) ui.genPct = Number(ev.pct);
            ui.genMsg = (ev.message || ev.stage || I18n.t("云端后处理中…")) + (ev.pct ? ` (${ev.pct}%)` : "");
            node.videoStatus = ui.genMsg;
            refreshMediaNodeUi(node, { soft: true });
          });
        }
        return window.api.h3PostProcess(params);
      });
      if (node._aborted || (r && (r.error === "cancelled" || r.error === "stopped" || r.cancelled))) {
        node.error = null;
        node.videoStatus = I18n.t("已取消");
        const ui = ensureBackendUiState(node);
        ui.genMsg = I18n.t("已取消");
        ui.genPct = 0;
        return;
      }
      if (!r || !r.ok) {
        const err = (r && (r.message || r.error)) || I18n.t("处理失败");
        if (err === "busy_other_node" || (r && r.error === "busy_other_node")) {
          node.error = I18n.t("已有音视频生成任务进行中，已中断本节点（全局仅 1 个，禁止并行）");
          node._busyErrAt = Date.now();
        } else if (String(err) === "cancelled" || String(err) === "stopped") {
          node.error = null;
          node.videoStatus = I18n.t("已取消");
          return;
        } else {
          node.error = String(err);
        }
        node.videoStatus = node.error;
        if (!useCloud && looksLikeBackendConnError(err)) markMediaBackendDown(node);
        videoErrorToast(node, node.error);
        return;
      }
      okCount++;
      lastPath = String(r.path || "");
      /* 回执说成功但一个产物路径都没有 = 这次没有真正生成（后端命中执行缓存 / 空回执）。
         旧写法照记「完成」+ ranAt，用户看到的就是「秒级完成、没有任何新产物」。
         这里明确报出来，绝不把「没产物」写成完成。 */
      if (!lastPath) {
        okCount--;
        node.error = I18n.t("后端回执里没有产物路径：这次没有真正生成，请重跑（若反复出现，请清一次后端执行缓存）");
        node.videoStatus = node.error;
        videoErrorToast(node, node.error);
        return;
      }
      node.genPaths.push(lastPath);
      const outs = Array.isArray(r.outputs) && r.outputs.length
        ? r.outputs
        : [{ key: "out_0", kind: "video", path: lastPath }];
      node.wfOutputResults = outs;
      const outKind = (outs[0] && outs[0].kind) || "video";
      node.output = { kind: outKind, path: lastPath, text: lastPath };
      node.ranAt = Date.now();
      /* 托管：宿主回传的绝对路径只进 node.output（下游保存节点取它落盘），
         绝不写回节点自己的 outputPath 配置 —— 一写就退回「已配路径」口径。 */
      if (nRolls === 1 && !exp.managed) syncMediaGenPathFromExport(node, lastPath);
      node.genRollDone = roll;
    }
    if (node._aborted) {
      node.error = null;
      node.videoStatus = I18n.t("已取消");
      const ui = ensureBackendUiState(node);
      ui.genMsg = I18n.t("已取消");
      ui.genPct = 0;
      return;
    }
    if (!okCount) return;
    const doneMsg = mediaGenDoneMsg(Date.now() - t0) + mediaGenManagedTag(managedRun);
    node.videoStatus = doneMsg;
    {
      const ui = ensureBackendUiState(node);
      ui.genPct = 100;
      ui.genMsg = doneMsg;
      ui.ok = false;
    }
    if (!quiet) {
      toast(
        nRolls > 1
          ? label + I18n.t(" 完成：") + okCount + "/" + nRolls + I18n.t(" 次")
          : label + I18n.t(" 完成：") + lastPath,
        "ok",
      );
    }
  } catch (e) {
    if (node._aborted) {
      node.error = null;
      node.videoStatus = I18n.t("已取消");
    } else {
      node.error = (e && e.message) || String(e);
      node.videoStatus = node.error;
      if (looksLikeBackendConnError(node.error)) markMediaBackendDown(node);
      videoErrorToast(node, node.error);
    }
  } finally {
    /* 与 video_gen 同口径：终止后不再驱动下游控制线，成功才触发控制输出端子（端口 1） */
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

