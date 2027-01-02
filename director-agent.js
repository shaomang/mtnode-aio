"use strict";
/**
 * director-agent.js — 导演台纯 Node Agent / MCP 执行内核（主进程）
 * ============================================================================
 * 零 Electron 窗口依赖，可直接被 main.js IPC 与 test/smoke-director.js 引入真跑。
 * 提供作品 → 全局文档/素材 → 章节/激活 → 分镜/提示词校验/引用/Take → NLE 时间轴/导出全链路原子操作。
 */

const fs = require("fs");
const path = require("path");

function createDirectorAgent(opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  const store = o.store;
  const media = o.media;
  const core = o.core;
  const sculta = o.sculta || null;
  const assetLib = typeof o.assetLib === "function" ? o.assetLib : null;
  const getDataDir = typeof o.getDataDir === "function" ? o.getDataDir : () => "";
  const appRoot = o.appRoot ? String(o.appRoot) : "";
  const openFolder = typeof o.openFolder === "function" ? o.openFolder : null;
  const onMutate = typeof o.onMutate === "function" ? o.onMutate : () => {};

  function notify(workId, action) {
    try {
      onMutate({ workId: String(workId || ""), action: String(action || "") });
    } catch (_) {}
  }

  function voiceRefFileExists(p) {
    try {
      return !!p && fs.statSync(p).isFile();
    } catch (_) {
      return false;
    }
  }

  function syncVoiceReferenceAssets(work, opts) {
    if (!core || typeof core.syncCharacterVoiceAssets !== "function") {
      return { ok: true, created: [], existing: [], skipped: [], activatedChapterIds: [], createdCount: 0, existingCount: 0, skippedCount: 0 };
    }
    return core.syncCharacterVoiceAssets(work, Object.assign({
      fileExists: voiceRefFileExists,
      activateInChapters: true,
    }, opts && typeof opts === "object" ? opts : {}));
  }

  function summarizeVoiceSync(res) {
    if (!res || !res.created || !res.created.length) return null;
    return {
      createdCount: res.created.length,
      created: res.created.map((a) => ({
        id: a && a.id,
        handle: a && (a.handle || a.name),
        name: a && a.name,
        mediaPath: a && a.mediaPath,
      })),
      activatedChapterIds: Array.isArray(res.activatedChapterIds) ? res.activatedChapterIds.slice() : [],
    };
  }

  function applyRefGalleryMutations(asset, addRefs, removeRefPaths, removeRefIds) {
    if (!asset || (!addRefs && !removeRefPaths && !removeRefIds)) return;
    let gal = core.normalizeRefGallery(asset.refGallery, asset.refImages, asset.turnaround, asset.mediaPath, asset.kind);
    const isMediaAV = asset.kind === "audio" || asset.kind === "video";
    const applyMetaFields = (target, rf) => {
      if (rf.label !== undefined) target.label = String(rf.label);
      if (rf.handle !== undefined) {
        const h = String(rf.handle).trim().replace(/^@+/, "");
        if (h) target.handle = h;
        else delete target.handle;
      }
      if (rf.role !== undefined) target.role = String(rf.role);
      if (rf.prompt !== undefined) target.prompt = String(rf.prompt);
      if (rf.negativePrompt !== undefined) target.negativePrompt = String(rf.negativePrompt);
      if (rf.model !== undefined) target.model = String(rf.model);
      if (rf.params !== undefined) target.params = core.formatBrandParamsText(rf.params, rf.model || target.model);
    };
    if (Array.isArray(addRefs)) {
      for (const rf of addRefs) {
        if (!rf || typeof rf !== "object") continue;
        const rfPath = String(rf.path || "").trim();
        const rfId = String(rf.id || "").trim();
        const rfHandle = String(rf.handle || "").trim().replace(/^@+/, "").toLowerCase();
        const rfLabel = String(rf.label || "").trim().toLowerCase();
        const isPh = !rfPath && !isMediaAV && (rf.placeholder === true || !!(rfId || rfHandle || rfLabel || rf.prompt !== undefined));
        if (!rfPath && !isPh) continue;

        let hit = null;
        if (rfId) hit = gal.find((g) => g && g.id === rfId) || null;
        if (!hit && rfPath) {
          const normP = rfPath.replace(/\\/g, "/").toLowerCase();
          hit = gal.find((g) => g && g.path && g.path.replace(/\\/g, "/").toLowerCase() === normP) || null;
        }
        if (!hit && rfHandle) {
          hit = gal.find((g) => g && String(g.handle || "").trim().replace(/^@+/, "").toLowerCase() === rfHandle) || null;
        }
        if (!hit && rfPath && rfLabel) {
          hit = gal.find((g) => g && !g.path && String(g.label || "").trim().toLowerCase() === rfLabel) || null;
        }
        if (!hit && isPh && rfLabel) {
          hit = gal.find((g) => g && !g.path && String(g.label || "").trim().toLowerCase() === rfLabel) || null;
        }

        if (hit) {
          if (rfPath) {
            hit.path = rfPath;
            delete hit.placeholder;
          }
          applyMetaFields(hit, rf);
          if (rf.isPrimary && hit.path) {
            gal.forEach((g) => { g.isPrimary = false; });
            hit.isPrimary = true;
          }
        } else {
          if (rf.isPrimary && rfPath) gal.forEach((g) => { g.isPrimary = false; });
          const defR = asset.kind === "audio" ? "master" : asset.kind === "video" ? "ref_clip" : (isPh ? "variant" : "ref");
          const entry = {
            id: rfId || core.uid("rg"),
            label: String(rf.label || (rfPath ? path.basename(rfPath).replace(/\.[^.]+$/, "") : `待补图 ${gal.length + 1}`)),
            role: String(rf.role || defR),
            path: rfPath,
            isPrimary: !!(rf.isPrimary && rfPath),
          };
          if (isPh) entry.placeholder = true;
          applyMetaFields(entry, rf);
          gal.push(entry);
        }
      }
    }
    if (Array.isArray(removeRefIds) && removeRefIds.length) {
      const rmIds = new Set(removeRefIds.map((x) => String(x || "").trim()).filter(Boolean));
      const removedPaths = new Set(
        gal.filter((g) => g && rmIds.has(g.id) && g.path).map((g) => String(g.path).replace(/\\/g, "/").toLowerCase()),
      );
      gal = gal.filter((g) => g && !rmIds.has(g.id));
      if (removedPaths.size) {
        const isRm = (pStr) => !!pStr && removedPaths.has(String(pStr).replace(/\\/g, "/").toLowerCase());
        if (isRm(asset.mediaPath)) asset.mediaPath = "";
        if (asset.turnaround && typeof asset.turnaround === "object") {
          if (isRm(asset.turnaround.front)) asset.turnaround.front = "";
          if (isRm(asset.turnaround.side)) asset.turnaround.side = "";
          if (isRm(asset.turnaround.back)) asset.turnaround.back = "";
        }
      }
    }
    if (Array.isArray(removeRefPaths) && removeRefPaths.length) {
      const rm = new Set(removeRefPaths.map((x) => String(x).replace(/\\/g, "/").toLowerCase()));
      const isRm = (pStr) => !!pStr && rm.has(String(pStr).replace(/\\/g, "/").toLowerCase());
      gal = gal.filter((g) => !isRm(g.path));
      if (!isMediaAV) {
        asset.refImages = gal.map((g) => g.path).filter(Boolean);
      }
      if (isRm(asset.mediaPath)) asset.mediaPath = "";
      if (asset.turnaround && typeof asset.turnaround === "object") {
        if (isRm(asset.turnaround.front)) asset.turnaround.front = "";
        if (isRm(asset.turnaround.side)) asset.turnaround.side = "";
        if (isRm(asset.turnaround.back)) asset.turnaround.back = "";
      }
    }
    asset.refGallery = gal;
    core.syncAssetRefFields(asset);
  }

  function upsertVideoFrameAssetForTake(work, workDir, chapter, shot, take, framePath) {
    const src = String(framePath || "").trim();
    if (!chapter || !shot || !src || !fs.existsSync(src)) return null;
    if (!Array.isArray(chapter.assets)) chapter.assets = [];
    const code = String(shot.code || shot.id || "SEG").trim();
    const handle = `${code}_尾帧`;
    const takeSuffix = (take && take.suffix) ? String(take.suffix) : "1#";
    const takeId = (take && take.id) ? String(take.id) : "";

    let storedPath = src;
    if (media && typeof media.importMediaFile === "function" && workDir) {
      const imp = media.importMediaFile({
        projectDir: workDir,
        srcPath: src,
        category: "chapter_assets",
        assetKind: "video_frame",
        assetName: handle,
        chapterIndex: Number(chapter.index) || 1,
        isChapter: true,
      });
      if (imp && imp.ok && imp.path) storedPath = imp.path;
    }

    let asset = chapter.assets.find((a) =>
      a && a.kind === "video_frame" && (a.sourceShotId === shot.id || a.handle === handle),
    ) || null;
    const normStored = storedPath.replace(/\\/g, "/").toLowerCase();
    const label = `Take ${takeSuffix} 尾帧`;
    if (asset) {
      if (!Array.isArray(asset.refGallery)) asset.refGallery = [];
      let hit = (takeId && asset.refGallery.find((g) => g && g.takeId === takeId))
        || asset.refGallery.find((g) => g && g.path && g.path.replace(/\\/g, "/").toLowerCase() === normStored)
        || null;
      asset.refGallery.forEach((g) => { if (g) g.isPrimary = false; });
      if (hit) {
        hit.path = storedPath;
        hit.label = label;
        hit.role = "first_frame";
        hit.takeId = takeId || hit.takeId || "";
        hit.isPrimary = true;
      } else {
        asset.refGallery.push({
          id: core.uid("rg"),
          label,
          role: "first_frame",
          path: storedPath,
          takeId,
          isPrimary: true,
        });
      }
      asset.mediaPath = storedPath;
      asset.sourceShotId = shot.id;
      asset.description = `来自片段 ${code}（Take ${takeSuffix}）视频尾帧，可作为后续片段首帧参考`;
      asset.rev = (Number(asset.rev) || 1) + 1;
      core.syncAssetRefFields(asset);
    } else {
      asset = core.createDefaultAsset({
        kind: "video_frame",
        name: `${code} · 视频首帧`,
        handle,
        sourceShotId: shot.id,
        description: `来自片段 ${code}（Take ${takeSuffix}）视频尾帧，可作为后续片段首帧参考`,
        mediaPath: storedPath,
        refImages: [storedPath],
        refGallery: [{
          id: core.uid("rg"),
          label,
          role: "first_frame",
          path: storedPath,
          takeId,
          isPrimary: true,
        }],
      });
      asset.sourceShotId = shot.id;
      chapter.assets.push(asset);
    }
    return { asset, path: storedPath };
  }

  function applyPrevTailShortcut(item, baseContinuity) {
    const base = Object.assign({}, baseContinuity || {}, (item && item.continuity && typeof item.continuity === "object") ? item.continuity : {});
    if (!item || typeof item !== "object") return base;
    const flag = item.usePrevTail !== undefined ? item.usePrevTail : item.usePrevVideoFirstFrame;
    if (flag === true) {
      base.mode = "prev_tail";
      if (item.prevShotId !== undefined || item.fromShotId !== undefined) {
        base.fromShotId = String(item.prevShotId !== undefined ? item.prevShotId : item.fromShotId || "");
      }
    } else if (flag === false) {
      base.mode = "none";
      base.fromShotId = "";
      if (baseContinuity && baseContinuity.mode === "prev_tail") base.startFramePath = "";
    }
    return base;
  }

  function normalizeIncomingSpec(item, existingAsset) {
    const hasIncoming = item.spec !== undefined && item.spec !== null;
    if (!hasIncoming) return;
    let incoming = [];
    if (Array.isArray(item.spec)) {
      incoming = core.normalizeSpecList(item.spec);
    } else if (typeof item.spec === "object" && typeof core.specObjectToList === "function") {
      incoming = core.specObjectToList(item.spec);
    }
    const replaceMode = item.replaceSpec === true || String(item.specMode || "").trim().toLowerCase() === "replace";
    if (existingAsset && Array.isArray(existingAsset.spec) && !replaceMode) {
      const merged = core.normalizeSpecList(existingAsset.spec);
      for (const row of incoming) {
        const keyLow = String(row.key || "").trim().toLowerCase();
        const lblLow = String(row.label || "").trim().toLowerCase();
        const hit = merged.find((x) =>
          (keyLow && String(x.key || "").trim().toLowerCase() === keyLow) ||
          (lblLow && String(x.label || "").trim().toLowerCase() === lblLow)
        );
        if (hit) {
          if (row.label) hit.label = row.label;
          if (String(row.value || "").trim() !== "" || item.allowClearSpec === true) {
            hit.value = String(row.value == null ? "" : row.value);
            if (String(hit.value).trim() !== "") hit.standard = false;
          }
        } else {
          merged.push(Object.assign({}, row, { standard: false }));
        }
      }
      item.spec = typeof core.pruneEmptyStandardSpecs === "function" ? core.pruneEmptyStandardSpecs(merged) : merged;
    } else {
      item.spec = typeof core.pruneEmptyStandardSpecs === "function" ? core.pruneEmptyStandardSpecs(incoming) : incoming;
    }
    delete item.replaceSpec;
    delete item.specMode;
    delete item.allowClearSpec;
    const plain = core.specToPlainText(item.spec);
    if (plain && item.appearancePrompt === undefined) {
      item.appearancePrompt = plain;
      if (item.description === undefined) item.description = plain;
    }
  }

  function loadWork(workId) {
    const got = store.getProject(workId);
    if (!got || !got.ok) return { error: got && got.error ? got.error : "找不到作品", code: (got && got.code) || "E_NOT_FOUND" };
    return { work: core.normalizeWork(got.project), workDir: got.projectDir };
  }

  function saveWork(work, action) {
    const sv = store.saveProject(work);
    if (!sv || !sv.ok) return { ok: false, error: (sv && sv.error) || "保存作品失败" };
    if (sv.localizedCount > 0 && sv.pathMap && typeof store.applyPathMapToWork === "function") {
      store.applyPathMapToWork(work, sv.pathMap);
    }
    notify(work.id, action);
    return {
      ok: true,
      work: sv.project || work,
      summary: sv.summary,
      staleShotIds: sv.staleShotIds || [],
      files: sv.files || null,
      localizedCount: sv.localizedCount || 0,
    };
  }

  function compactWork(work, detail) {
    const d = detail || "standard";
    if (d === "full") return work;
    const summary = {
      id: work.id,
      name: work.name,
      logline: work.logline || "",
      template: work.template,
      look: work.look,
      globalDocs: (work.global.docs || []).map((x) => ({
        id: x.id, category: x.category, title: x.title, pinned: !!x.pinned, injectToPrompt: !!x.injectToPrompt, rev: x.rev, len: (x.content || "").length,
      })),
      globalAssets: (work.global.assets || []).map((x) => ({
        id: x.id, handle: x.handle, kind: x.kind, name: x.name, rev: x.rev, hasMedia: !!core.assetThumbPathOf(x),
      })),
      chapters: (work.chapters || []).map((ch) => ({
        id: ch.id,
        index: ch.index,
        title: ch.title,
        shotCount: (ch.shots || []).length,
        docCount: (ch.docs || []).length,
        assetCount: (ch.assets || []).length,
        activatedGlobalDocIds: ch.activatedGlobalDocIds || [],
        activatedGlobalAssetIds: ch.activatedGlobalAssetIds || [],
        clipCount: (ch.timeline && ch.timeline.clips ? ch.timeline.clips.length : 0),
        shots: d === "summary"
          ? undefined
          : (ch.shots || []).map((sh) => ({
              id: sh.id,
              code: sh.code,
              title: sh.title,
              durationSec: sh.durationSec,
              status: sh.status,
              stale: !!sh.stale,
              review: sh.review ? core.normalizeShotReview(sh.review) : null,
              refCount: (sh.refs || []).length,
              takeCount: (sh.takes || []).length,
              hasSelectedTake: !!core.selectedTakeOf(sh),
              promptFormat: sh.promptFormat,
              promptPreview: String(sh.promptText || "").slice(0, 80),
            })),
      })),
    };
    return summary;
  }

  function resolveLayeredEntity(work, p, data) {
    const et = String(data.entityType || p.entityType || "").trim();
    if (et === "global_asset" || (!et && p.assetId && !p.chapterId)) {
      const a = core && typeof core.findAssetByIdOrAlias === "function"
        ? core.findAssetByIdOrAlias(work.global.assets || [], p.assetId || data.assetId)
        : (work.global.assets || []).find((x) => x && x.id === (p.assetId || data.assetId));
      return a ? { entityType: "global_asset", entity: a, chapter: null } : { error: "找不到目标全局素材" };
    }
    if (et === "chapter_asset" || (!et && p.assetId && p.chapterId)) {
      const ch = core.findChapter(work, p.chapterId);
      if (!ch) return { error: "找不到目标章节" };
      const a = core && typeof core.findAssetByIdOrAlias === "function"
        ? core.findAssetByIdOrAlias(ch.assets || [], p.assetId || data.assetId)
        : (ch.assets || []).find((x) => x && x.id === (p.assetId || data.assetId));
      return a ? { entityType: "chapter_asset", entity: a, chapter: ch } : { error: "找不到目标本章素材" };
    }
    if (et === "shot" || p.shotId || data.shotId) {
      const found = core.findShot(work, p.shotId || data.shotId);
      return found && found.shot ? { entityType: "shot", entity: found.shot, chapter: found.chapter } : { error: "找不到目标分镜" };
    }
    return { error: "请提供 assetId 或 shotId（及可选 entityType）" };
  }

  function upsertByIdOrKey(list, item, factory, matchFn) {
    const idx = list.findIndex((x) => x && (item.id && x.id === item.id ? true : matchFn ? matchFn(x, item) : false));
    if (idx >= 0) {
      const prev = list[idx];
      const next = factory(Object.assign({}, prev, item, { id: prev.id, updatedAt: core.nowIso() }));
      list[idx] = next;
      return { item: next, created: false };
    }
    const created = factory(Object.assign({}, item, { id: item.id || undefined, updatedAt: core.nowIso() }));
    list.push(created);
    return { item: created, created: true };
  }

  function collectIncomingAssetAliasKeys(item) {
    if (!item || typeof item !== "object") return [];
    const keys = [];
    if (core && typeof core.assetAliasKeys === "function") {
      for (const k of core.assetAliasKeys(item)) keys.push(k);
    } else {
      for (const field of ["aliases", "alias", "legacyAliases", "legacyIds", "legacyHandles", "previousIds", "previousHandles", "oldIds", "oldHandles"]) {
        const v = item[field];
        if (Array.isArray(v)) v.forEach((x) => keys.push(String(x || "").replace(/^@+/, "").trim()));
        else if (typeof v === "string") v.split(/[,，;；\n]+/).forEach((x) => keys.push(String(x || "").replace(/^@+/, "").trim()));
      }
    }
    if (item.id) keys.push(String(item.id).trim());
    return Array.from(new Set(keys.map((x) => String(x || "").trim()).filter(Boolean)));
  }

  function resolveAssetUpsertItem(list, item) {
    if (!item || typeof item !== "object" || !Array.isArray(list)) return item;
    if (item.id && list.some((x) => x && x.id === item.id)) return item;
    const keys = collectIncomingAssetAliasKeys(item);
    let hit = null;
    for (const key of keys) {
      const byKey = core && typeof core.findAssetByIdOrAlias === "function" ? core.findAssetByIdOrAlias(list, key) : null;
      if (byKey && byKey.id) {
        hit = byKey;
        break;
      }
    }
    if (!hit) return item;
    const ownKeys = new Set(
      [hit.id, hit.handle, hit.name]
        .map((x) => String(x || "").trim().replace(/^@+/, "").toLowerCase())
        .filter(Boolean),
    );
    const extra = keys.filter((k) => {
      const low = String(k || "").trim().replace(/^@+/, "").toLowerCase();
      return low && !ownKeys.has(low);
    });
    const existingAliases = Array.isArray(hit.aliases)
      ? hit.aliases
      : (core && typeof core.assetAliasKeys === "function" ? core.assetAliasKeys(hit) : []);
    const mergedAliases = Array.from(new Set(existingAliases.concat(extra)));
    const existingLegacyIds = Array.isArray(hit.legacyIds) ? hit.legacyIds : [];
    const mergedLegacyIds = Array.from(new Set(existingLegacyIds.concat(extra.filter((k) => /^ast_/i.test(k)))));
    return Object.assign({}, item, {
      id: hit.id,
      ...(mergedAliases.length ? { aliases: mergedAliases } : {}),
      ...(mergedLegacyIds.length ? { legacyIds: mergedLegacyIds } : {}),
    });
  }

  function matchAssetUpsertKey(x, it) {
    if (!x || !it) return false;
    if (it.id) return false;
    const itHandle = String(it.handle || "").trim().replace(/^@+/, "").toLowerCase();
    const xHandle = String(x.handle || "").trim().replace(/^@+/, "").toLowerCase();
    if (it.name && x.name === it.name) return true;
    if (itHandle && xHandle && xHandle === itHandle) return true;
    if (itHandle && core && typeof core.assetMatchesAlias === "function" && core.assetMatchesAlias(x, itHandle)) return true;
    return false;
  }

  function importAssetSrcIfPresent(item, importOpts) {
    if (!item || typeof item !== "object") return { ok: true };
    if (item.importSrcPath === undefined || item.importSrcPath === null || String(item.importSrcPath).trim() === "") {
      delete item.importSrcPath;
      return { ok: true };
    }
    const srcPath = String(item.importSrcPath).trim();
    let isFile = false;
    try {
      isFile = fs.existsSync(srcPath) && fs.statSync(srcPath).isFile();
    } catch (_) {
      isFile = false;
    }
    if (!isFile) {
      return { ok: false, error: "importSrcPath 文件不存在或不可读：" + srcPath, code: "E_MEDIA_SRC_NOT_FOUND" };
    }
    const imp = media && typeof media.importMediaFile === "function"
      ? media.importMediaFile(Object.assign({}, importOpts || {}, { srcPath }))
      : { ok: false, error: "当前环境不支持导入媒体文件" };
    if (!imp || !imp.ok) {
      return { ok: false, error: "导入素材文件失败：" + ((imp && imp.error) || srcPath), code: "E_MEDIA_IMPORT_FAILED" };
    }
    delete item.importSrcPath;
    return { ok: true, imp };
  }

  const workWriteChains = new Map();
  const READ_ONLY_ACTIONS = new Set([
    "list_works", "get_work", "get_work_brief", "inspect_work_folder", "open_work_folder",
    "asset_list", "asset_get",
    "chapter_effective_context", "shot_validate_prompt", "timeline_get", "timeline_notes_get",
    "timeline_lyrics_get", "audio_structure_get", "prefs_get", "sculta_spec", "asset_library_list",
    "audio_studio_get", "voice_list",
  ]);

  function withWorkWriteLock(workId, fn) {
    const key = String(workId || "__global__");
    const prev = workWriteChains.get(key) || Promise.resolve();
    const next = prev.then(() => fn(), () => fn());
    workWriteChains.set(key, next.catch(() => {}));
    return next;
  }

  function execute(action, rawParams) {
    const act = String(action || "").trim();
    const p = rawParams && typeof rawParams === "object" ? rawParams : {};
    const data = p.data && typeof p.data === "object" ? p.data : {};
    const options = p.options && typeof p.options === "object" ? p.options : {};
    if (p.workId && !READ_ONLY_ACTIONS.has(act)) {
      return withWorkWriteLock(p.workId, () => executeInner(act, p, data, options));
    }
    return executeInner(act, p, data, options);
  }

  async function executeInner(act, p, data, options) {

    switch (act) {
      /* ── 作品级 ──────────────────────────────────────────────────────── */
      case "list_works": {
        return store.listProjects();
      }
      case "get_work": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        return { ok: true, work: compactWork(lw.work, p.detail || "standard"), workDir: lw.workDir };
      }
      case "create_work": {
        const tpl = String(data.template || "short_drama");
        const name = String(data.name || "未命名作品").trim() || "未命名作品";
        const rawDefaultBrand = data.defaultVideoBrand || data.targetVideoBrand || (data.look && data.look.defaultVideoBrand) || "";
        const work = core.createStarterWork(tpl, name, {
          aspectRatio: data.aspectRatio,
          fps: data.fps,
          resolution: data.resolution,
          stylePrompt: data.stylePrompt,
          negativePrompt: data.negativePrompt,
          defaultVideoBrand: rawDefaultBrand,
          workspaceDir: data.workspaceDir,
          dashboard: data.dashboard,
        });
        if (data.logline) work.logline = String(data.logline);
        if (Array.isArray(data.globalDocs)) {
          data.globalDocs.forEach((gd) => {
            if (gd && typeof gd === "object") work.global.docs.push(core.createDefaultDoc(gd));
          });
        }
        const cr = store.createProject(work);
        if (!cr.ok) return cr;
        if (data.coverSrcPath && fs.existsSync(data.coverSrcPath)) {
          const imp = media.importMediaFile({ projectDir: cr.projectDir, srcPath: data.coverSrcPath, category: "cover" });
          if (imp.ok) {
            cr.project.dashboard = Object.assign(core.createDefaultDashboard(cr.project.dashboard), { coverPath: imp.path, showCover: true });
            store.saveProject(cr.project);
          }
        }
        notify(cr.project.id, act);
        const brief = core.buildWorkBrief(cr.project, cr.projectDir, { includeContent: false });
        return { ok: true, workId: cr.project.id, work: compactWork(cr.project, "standard"), workDir: cr.projectDir, files: brief.index.files };
      }
      case "get_work_brief": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const brief = core.buildWorkBrief(lw.work, lw.workDir, options);
        const fmt = String(options.format || "both");
        if (fmt === "markdown") return { ok: true, workId: lw.work.id, workDir: lw.workDir, markdown: brief.markdown, files: brief.index.files };
        if (fmt === "json") return { ok: true, workId: lw.work.id, workDir: lw.workDir, brief: brief.index };
        return { ok: true, workId: lw.work.id, workDir: lw.workDir, brief: brief.index, markdown: brief.markdown };
      }
      case "work_dashboard_update": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const w = lw.work;
        w.dashboard = core.createDefaultDashboard(w.dashboard);
        const keys = ["coverPath", "showCover", "showSpecs", "showChapters", "showAssets"];
        for (const k of keys) {
          if (data[k] !== undefined) w.dashboard[k] = data[k];
        }
        const movedIds = [];
        if (data.chaptersGrid && typeof data.chaptersGrid === "object") {
          w.dashboard.chaptersGrid = core.normalizeGridRect(data.chaptersGrid, w.dashboard.chaptersGrid);
          movedIds.push("__chapters__");
        }
        if (data.assetsGrid && typeof data.assetsGrid === "object") {
          w.dashboard.assetsGrid = core.normalizeGridRect(data.assetsGrid, w.dashboard.assetsGrid);
          movedIds.push("__assets__");
        }
        if (data.importCoverSrcPath && fs.existsSync(data.importCoverSrcPath)) {
          const imp = media.importMediaFile({ projectDir: lw.workDir, srcPath: data.importCoverSrcPath, category: "cover" });
          if (!imp.ok) return imp;
          w.dashboard.coverPath = imp.path;
          w.dashboard.showCover = true;
        }
        if (Array.isArray(data.docLayouts)) {
          for (const lay of data.docLayouts) {
            if (!lay || !lay.docId) continue;
            const doc = (w.global.docs || []).find((d) => d.id === lay.docId);
            if (!doc) continue;
            if (lay.showOnDashboard !== undefined) doc.showOnDashboard = !!lay.showOnDashboard;
            const rectSrc = lay.grid && typeof lay.grid === "object"
              ? lay.grid
              : (lay.x !== undefined || lay.y !== undefined || lay.w !== undefined || lay.h !== undefined)
                ? { x: lay.x ?? (doc.grid && doc.grid.x), y: lay.y ?? (doc.grid && doc.grid.y), w: lay.w ?? (doc.grid && doc.grid.w), h: lay.h ?? (doc.grid && doc.grid.h) }
                : null;
            if (rectSrc) {
              doc.grid = core.normalizeGridRect(rectSrc, doc.grid || { x: 0, y: 0, w: 6, h: 4 });
              movedIds.push(doc.id);
            }
          }
        }
        const movedId = movedIds.length === 1 ? movedIds[0] : "";
        core.ensureDashboardGridLayout(w, { movedId, reset: !!data.resetLayout });
        const sv = saveWork(w, act);
        if (!sv.ok) return sv;
        return { ok: true, workId: w.id, dashboard: w.dashboard, files: sv.files || null };
      }
      case "open_work_folder": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        if (openFolder) {
          const r = await openFolder(lw.workDir);
          return r && r.ok !== false
            ? { ok: true, workId: lw.work.id, path: lw.workDir, opened: true }
            : { ok: false, workId: lw.work.id, path: lw.workDir, error: (r && r.error) || "打开项目文件夹失败" };
        }
        return { ok: true, workId: lw.work.id, path: lw.workDir, opened: false };
      }
      case "inspect_work_folder": {
        if (typeof store.inspectWorkFolder !== "function") return { ok: false, error: "store 不支持目录检查" };
        return store.inspectWorkFolder(data.dir || p.dir || "");
      }
      case "import_work_folder": {
        if (typeof store.importWorkFolder !== "function") return { ok: false, error: "store 不支持目录导入" };
        const r = store.importWorkFolder({
          sourceDir: data.sourceDir || p.sourceDir || "",
          targetDir: data.targetDir || p.targetDir || "",
          name: data.name || "",
          logline: data.logline || "",
          template: data.template || "",
          mode: data.mode || options.mode || "",
          aspectRatio: data.aspectRatio,
          fps: data.fps,
          appRoot: appRoot || undefined,
        });
        if (r && r.ok && r.workId) notify(r.workId, act);
        return r;
      }
      case "export_work_zip": {
        if (typeof store.exportWorkZip !== "function") return { ok: false, error: "store 不支持 ZIP 导出" };
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const safeName = String(lw.work.name || lw.work.id)
          .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 60) || lw.work.id;
        const outputPath = String(data.outputPath || options.outputPath || p.outputPath || "").trim()
          || path.join(lw.workDir, "exports", `${safeName}_${Date.now().toString(36)}.zip`);
        return await store.exportWorkZip({
          workId: lw.work.id,
          outputPath,
          includeExports: !!(data.includeExports || options.includeExports),
          appRoot: appRoot || undefined,
        });
      }
      case "import_work_zip": {
        if (typeof store.importWorkZip !== "function") return { ok: false, error: "store 不支持 ZIP 导入" };
        const r = await store.importWorkZip({
          zipPath: String(data.zipPath || p.zipPath || "").trim(),
          name: data.name || "",
          appRoot: appRoot || undefined,
        });
        if (r && r.ok && r.workId) notify(r.workId, act);
        if (!r || !r.ok) return r;
        return {
          ok: true,
          workId: r.workId,
          work: compactWork(r.project, "standard"),
          projectDir: r.projectDir,
          importedFiles: r.importedFiles,
          extractedBytes: r.extractedBytes,
          skippedUnsafe: r.skippedUnsafe || 0,
          remappedPaths: r.remappedPaths,
          sourceWorkName: r.sourceWorkName,
        };
      }
      case "sync_work_files": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const vs = syncVoiceReferenceAssets(lw.work, { activateInChapters: true });
        let files = null;
        let voiceRefAssets = null;
        if (vs && vs.created && vs.created.length) {
          const sv = saveWork(lw.work, act);
          if (!sv.ok) return sv;
          files = sv.files || null;
          voiceRefAssets = summarizeVoiceSync(vs);
        } else {
          files = typeof store.projectWorkFiles === "function" ? store.projectWorkFiles(lw.work, lw.workDir) : null;
        }
        let mirror = null;
        if (options.mirrorWorkspace !== false && typeof store.syncWorkspaceMirror === "function") {
          mirror = store.syncWorkspaceMirror(lw.work, lw.workDir);
        }
        return voiceRefAssets
          ? { ok: true, workId: lw.work.id, files, mirror, voiceRefAssets }
          : { ok: true, workId: lw.work.id, files, mirror };
      }
      case "update_work": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const w = lw.work;
        if (data.name !== undefined) w.name = String(data.name).trim() || w.name;
        if (data.logline !== undefined) w.logline = String(data.logline);
        if (data.workspaceDir !== undefined) w.workspaceDir = String(data.workspaceDir);
        if (data.look && typeof data.look === "object") w.look = Object.assign({}, w.look, data.look);
        if (data.defaultVideoBrand !== undefined || data.targetVideoBrand !== undefined) {
          const bRaw = data.defaultVideoBrand !== undefined ? data.defaultVideoBrand : data.targetVideoBrand;
          w.look.defaultVideoBrand = String(bRaw || "").trim() ? core.canonicalBrandId(bRaw, "video") : "";
        } else if (w.look && w.look.defaultVideoBrand !== undefined) {
          w.look.defaultVideoBrand = String(w.look.defaultVideoBrand || "").trim() ? core.canonicalBrandId(w.look.defaultVideoBrand, "video") : "";
        }
        const sv = saveWork(w, act);
        if (!sv.ok) return sv;
        return { ok: true, workId: w.id, summary: sv.summary };
      }
      case "delete_work": {
        const deleteFiles = !!(options.deleteFiles || data.deleteFiles || p.deleteFiles);
        const r = await store.deleteProject({ id: p.workId, deleteFiles });
        if (r && r.ok) notify(p.workId, act);
        return r;
      }

      /* ── 全局文档与素材 ───────────────────────────────────────────────── */
      case "global_doc_upsert": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const item = Object.assign({}, data, p.docId ? { id: p.docId } : {});
        const res = upsertByIdOrKey(lw.work.global.docs, item, core.createDefaultDoc, (x, it) => !it.id && it.title && x.title === it.title);
        if (!res.created) res.item.rev = Math.max(1, Number(res.item.rev) || 1) + 1;
        const sv = saveWork(lw.work, act);
        if (!sv.ok) return sv;
        return { ok: true, doc: res.item, created: res.created };
      }
      case "global_doc_delete": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const id = p.docId || data.id;
        lw.work.global.docs = lw.work.global.docs.filter((d) => d.id !== id);
        for (const ch of lw.work.chapters) ch.activatedGlobalDocIds = (ch.activatedGlobalDocIds || []).filter((x) => x !== id);
        const sv = saveWork(lw.work, act);
        return sv.ok ? { ok: true, deletedId: id } : sv;
      }
      case "global_asset_upsert": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        let item = Object.assign({}, data, p.assetId ? { id: p.assetId } : {});
        const srcRes = importAssetSrcIfPresent(item, {
            projectDir: lw.workDir,
            category: "global_assets",
            assetKind: item.kind || "other",
            assetName: item.handle || item.name || "",
        });
        if (!srcRes.ok) return srcRes;
        if (srcRes.imp) {
          const imp = srcRes.imp;
          item.mediaPath = imp.path;
          if (/\.(png|jpe?g|webp|bmp|gif)$/i.test(imp.path) && (!item.turnaround || !item.turnaround.front)) {
            item.turnaround = Object.assign({ front: imp.path, side: "", back: "" }, item.turnaround || {});
          }
        }
        const addRefs = Array.isArray(item.addRefs) ? item.addRefs : null;
        const removeRefPaths = Array.isArray(item.removeRefPaths) ? item.removeRefPaths : null;
        const removeRefIds = Array.isArray(item.removeRefIds) ? item.removeRefIds : null;
        delete item.addRefs;
        delete item.removeRefPaths;
        delete item.removeRefIds;
        item = resolveAssetUpsertItem(lw.work.global.assets, item);
        const existingGlobal = lw.work.global.assets.find((x) => x && ((item.id && x.id === item.id) || matchAssetUpsertKey(x, item))) || null;
        normalizeIncomingSpec(item, existingGlobal);
        if (item.audioProfile && typeof item.audioProfile === "object") {
          item.audioProfile = core.createDefaultAudioProfile(
            Object.assign({}, (existingGlobal && existingGlobal.audioProfile) || {}, item.audioProfile),
            item.voiceBinding || (existingGlobal && existingGlobal.voiceBinding),
          );
          item.voiceBinding = Object.assign(
            {},
            (existingGlobal && existingGlobal.voiceBinding) || {},
            item.voiceBinding || {},
            {
              engine: item.audioProfile.provider || "auto",
              presetId: item.audioProfile.voicePresetId || "",
              refAudio: item.audioProfile.refAudioPath || "",
            },
          );
        }
        const res = upsertByIdOrKey(lw.work.global.assets, item, core.createDefaultAsset, matchAssetUpsertKey);
        if (Array.isArray(res.item.spec) && typeof core.pruneEmptyStandardSpecs === "function") {
          res.item.spec = core.pruneEmptyStandardSpecs(res.item.spec);
        }
        if (addRefs || removeRefPaths || removeRefIds) {
          applyRefGalleryMutations(res.item, addRefs, removeRefPaths, removeRefIds);
        }
        if (options.activateInChapters) {
          for (const ch of lw.work.chapters) {
            if (!ch.activatedGlobalAssetIds.includes(res.item.id)) ch.activatedGlobalAssetIds.push(res.item.id);
          }
        }
        let voiceRefAssets = null;
        if (res.item && res.item.kind === "character") {
          const vs = syncVoiceReferenceAssets(lw.work, { activateInChapters: true });
          voiceRefAssets = summarizeVoiceSync(vs);
        }
        if (core && typeof core.migrateLegacyAssetRefs === "function") core.migrateLegacyAssetRefs(lw.work);
        const sv = saveWork(lw.work, act);
        if (!sv.ok) return sv;
        const ret = { ok: true, asset: res.item, created: res.created, isPlaceholder: core.isAssetPlaceholder(res.item), staleShotIds: sv.staleShotIds };
        if (voiceRefAssets) ret.voiceRefAssets = voiceRefAssets;
        return ret;
      }
      case "global_asset_delete": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const id = p.assetId || data.id;
        lw.work.global.assets = lw.work.global.assets.filter((a) => a.id !== id);
        for (const ch of lw.work.chapters) {
          ch.activatedGlobalAssetIds = (ch.activatedGlobalAssetIds || []).filter((x) => x !== id);
          for (const sh of ch.shots || []) sh.refs = (sh.refs || []).filter((r) => r.assetId !== id);
        }
        const sv = saveWork(lw.work, act);
        return sv.ok ? { ok: true, deletedId: id } : sv;
      }

      /* ── 章节与全局激活 ───────────────────────────────────────────────── */
      case "chapter_create": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const nextIdx = lw.work.chapters.length + 1;
        const activateAll = data.activateAllGlobal !== false;
        const titleStr = String(data.title || `第 ${nextIdx} 集`).trim();
        const ch = core.createDefaultChapter(data.index || nextIdx, titleStr, {
          summary: data.summary || "",
          scriptText: data.scriptText || "",
          targetDurationSec: data.targetDurationSec || 60,
          look: lw.work.look,
          activatedGlobalDocIds: activateAll ? lw.work.global.docs.map((d) => d.id) : data.activatedGlobalDocIds || [],
          activatedGlobalAssetIds: activateAll ? lw.work.global.assets.map((a) => a.id) : data.activatedGlobalAssetIds || [],
        });
        lw.work.chapters.push(ch);
        const chapterVoiceSync = syncVoiceReferenceAssets(lw.work, { activateInChapters: true });
        const sv = saveWork(lw.work, act);
        if (!sv.ok) return sv;
        const ACT_TITLE_RE = /^(?:第\s*[一二三四五六七八九十百0-9]+\s*[幕场段节]|act\s*\d+|scene\s*\d+|part\s*\d+|序幕|开场|引子|高潮|尾声|结尾|片头|片尾)/i;
        const warning = (!data.allowActAsChapter && ACT_TITLE_RE.test(titleStr))
          ? `提示：「${titleStr}」看起来像单条视频内部的幕次/段落。在 MTNode 导演台中，1 个章节（Chapter）= 1 条完整独立成片视频（例如短剧 1 集、或单片完整正片），独占 1 条 6 轨剪辑时间轴。若它只是同一条成片内部的段落，请勿拆成多章，应合并入同一章节的 shots 并用 shot.sceneTag 标注幕次。`
          : "";
        const voiceRefAssets = summarizeVoiceSync(chapterVoiceSync);
        const createdChapter = voiceRefAssets ? { ok: true, chapter: ch, voiceRefAssets } : { ok: true, chapter: ch };
        if (warning) createdChapter.warning = warning;
        return createdChapter;
      }
      case "chapter_update": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const ch = core.findChapter(lw.work, p.chapterId);
        if (!ch) return { ok: false, error: "章节不存在" };
        if (data.title !== undefined) ch.title = String(data.title);
        if (data.summary !== undefined) ch.summary = String(data.summary);
        if (data.scriptText !== undefined) ch.scriptText = String(data.scriptText);
        if (data.targetDurationSec !== undefined) ch.targetDurationSec = Math.max(1, Number(data.targetDurationSec) || 60);
        const sv = saveWork(lw.work, act);
        return sv.ok ? { ok: true, chapterId: ch.id, title: ch.title } : sv;
      }
      case "chapter_delete": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        if (lw.work.chapters.length <= 1) return { ok: false, error: "作品至少需保留一个章节" };
        lw.work.chapters = lw.work.chapters.filter((c) => c.id !== p.chapterId);
        lw.work.chapters.forEach((c, i) => { c.index = i + 1; });
        const sv = saveWork(lw.work, act);
        return sv.ok ? { ok: true, deletedId: p.chapterId } : sv;
      }
      case "chapter_doc_upsert": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const ch = core.findChapter(lw.work, p.chapterId);
        if (!ch) return { ok: false, error: "章节不存在" };
        const item = Object.assign({}, data, p.docId ? { id: p.docId } : {});
        const res = upsertByIdOrKey(ch.docs, item, core.createDefaultDoc, (x, it) => !it.id && it.title && x.title === it.title);
        if (!res.created) res.item.rev = Math.max(1, Number(res.item.rev) || 1) + 1;
        const sv = saveWork(lw.work, act);
        return sv.ok ? { ok: true, doc: res.item, created: res.created } : sv;
      }
      case "chapter_doc_delete": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const ch = core.findChapter(lw.work, p.chapterId);
        if (!ch) return { ok: false, error: "章节不存在" };
        ch.docs = (ch.docs || []).filter((d) => d.id !== (p.docId || data.id));
        const sv = saveWork(lw.work, act);
        return sv.ok ? { ok: true } : sv;
      }
      case "chapter_asset_upsert": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const ch = core.findChapter(lw.work, p.chapterId);
        if (!ch) return { ok: false, error: "章节不存在" };
        let item = Object.assign({}, data, p.assetId ? { id: p.assetId } : {});
        const srcRes = importAssetSrcIfPresent(item, {
            projectDir: lw.workDir,
            category: "chapter_assets",
            assetKind: item.kind || "other",
            assetName: item.handle || item.name || "",
            chapterIndex: Number(ch.index) || 1,
            isChapter: true,
        });
        if (!srcRes.ok) return srcRes;
        if (srcRes.imp) item.mediaPath = srcRes.imp.path;
        const addRefs = Array.isArray(item.addRefs) ? item.addRefs : null;
        const removeRefPaths = Array.isArray(item.removeRefPaths) ? item.removeRefPaths : null;
        const removeRefIds = Array.isArray(item.removeRefIds) ? item.removeRefIds : null;
        delete item.addRefs;
        delete item.removeRefPaths;
        delete item.removeRefIds;
        item = resolveAssetUpsertItem(ch.assets || [], item);
        const existingCh = (ch.assets || []).find((x) => x && ((item.id && x.id === item.id) || matchAssetUpsertKey(x, item))) || null;
        normalizeIncomingSpec(item, existingCh);
        if (item.audioProfile && typeof item.audioProfile === "object") {
          item.audioProfile = core.createDefaultAudioProfile(
            Object.assign({}, (existingCh && existingCh.audioProfile) || {}, item.audioProfile),
            item.voiceBinding || (existingCh && existingCh.voiceBinding),
          );
          item.voiceBinding = Object.assign(
            {},
            (existingCh && existingCh.voiceBinding) || {},
            item.voiceBinding || {},
            {
              engine: item.audioProfile.provider || "auto",
              presetId: item.audioProfile.voicePresetId || "",
              refAudio: item.audioProfile.refAudioPath || "",
            },
          );
        }
        const res = upsertByIdOrKey(ch.assets, item, core.createDefaultAsset, matchAssetUpsertKey);
        if (Array.isArray(res.item.spec) && typeof core.pruneEmptyStandardSpecs === "function") {
          res.item.spec = core.pruneEmptyStandardSpecs(res.item.spec);
        }
        if (addRefs || removeRefPaths || removeRefIds) {
          applyRefGalleryMutations(res.item, addRefs, removeRefPaths, removeRefIds);
        }
        let voiceRefAssets = null;
        if (res.item && res.item.kind === "character") {
          const vs = syncVoiceReferenceAssets(lw.work, { activateInChapters: true });
          voiceRefAssets = summarizeVoiceSync(vs);
        }
        if (core && typeof core.migrateLegacyAssetRefs === "function") core.migrateLegacyAssetRefs(lw.work);
        const sv = saveWork(lw.work, act);
        if (!sv.ok) return sv;
        const ret = { ok: true, asset: res.item, created: res.created, isPlaceholder: core.isAssetPlaceholder(res.item), staleShotIds: sv.staleShotIds };
        if (voiceRefAssets) ret.voiceRefAssets = voiceRefAssets;
        return ret;
      }
      case "chapter_asset_delete": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const ch = core.findChapter(lw.work, p.chapterId);
        if (!ch) return { ok: false, error: "章节不存在" };
        const id = p.assetId || data.id;
        ch.assets = (ch.assets || []).filter((a) => a.id !== id);
        for (const sh of ch.shots || []) sh.refs = (sh.refs || []).filter((r) => r.assetId !== id);
        const sv = saveWork(lw.work, act);
        return sv.ok ? { ok: true, deletedId: id } : sv;
      }
      case "chapter_activate_global": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const ch = core.findChapter(lw.work, p.chapterId);
        if (!ch) return { ok: false, error: "章节不存在" };
        let voiceRefAssets = null;
        if (data.activateAll) {
          const vs = syncVoiceReferenceAssets(lw.work, { activateInChapters: false });
          voiceRefAssets = summarizeVoiceSync(vs);
        }
        const validDocs = new Set(lw.work.global.docs.map((d) => d.id));
        const validAssets = new Set(lw.work.global.assets.map((a) => a.id));
        if (data.activateAll) {
          ch.activatedGlobalDocIds = Array.from(validDocs);
          ch.activatedGlobalAssetIds = Array.from(validAssets);
        } else {
          if (Array.isArray(data.docIds)) ch.activatedGlobalDocIds = data.docIds.filter((id) => validDocs.has(id));
          if (Array.isArray(data.assetIds)) ch.activatedGlobalAssetIds = data.assetIds.filter((id) => validAssets.has(id));
        }
        const sv = saveWork(lw.work, act);
        if (!sv.ok) return sv;
        const ret = { ok: true, activatedGlobalDocIds: ch.activatedGlobalDocIds, activatedGlobalAssetIds: ch.activatedGlobalAssetIds };
        if (voiceRefAssets) ret.voiceRefAssets = voiceRefAssets;
        return ret;
      }
      case "asset_list": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const w = lw.work;
        const chId = String(p.chapterId || data.chapterId || options.chapterId || "").trim();
        const query = String(p.query || p.q || data.query || data.q || options.query || options.q || "").trim().toLowerCase();
        const rawScope = p.scope !== undefined ? p.scope : (data.scope !== undefined ? data.scope : options.scope);
        let scope = String(rawScope || "").trim().toLowerCase();
        if (!scope) scope = chId ? "effective" : (query ? "all" : "global");
        const rawKinds = p.kind !== undefined ? p.kind : (data.kind !== undefined ? data.kind : options.kind);
        const kindSet = new Set(
          (Array.isArray(rawKinds) ? rawKinds : (rawKinds ? [rawKinds] : []))
            .map((k) => String(k || "").trim().toLowerCase())
            .filter(Boolean),
        );
        const mediaDomain = String(p.mediaDomain || data.mediaDomain || options.mediaDomain || "").trim().toLowerCase();
        const audioRole = String(p.audioRole || data.audioRole || options.audioRole || "").trim().toLowerCase();
        const limitRaw = Number(p.limit ?? data.limit ?? options.limit);
        const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(200, Math.floor(limitRaw)) : 50;
        const offsetRaw = Number(p.offset ?? data.offset ?? options.offset);
        const offset = Number.isFinite(offsetRaw) && offsetRaw > 0 ? Math.floor(offsetRaw) : 0;
        const includeRefs = !!(p.includeRefs ?? data.includeRefs ?? options.includeRefs);
        const includeSpec = !!(p.includeSpec ?? data.includeSpec ?? options.includeSpec);
        const includeDescription = !!(p.includeDescription ?? data.includeDescription ?? options.includeDescription);

        const entries = [];
        if (scope === "chapter") {
          const ch = core.findChapter(w, chId);
          if (!ch) return { ok: false, error: "章节不存在" };
          for (const a of (ch.assets || [])) if (a) entries.push({ asset: a, scope: "chapter", chapterId: ch.id });
        } else if (scope === "effective") {
          const ch = core.findChapter(w, chId);
          if (!ch) return { ok: false, error: "章节不存在" };
          const chAstIds = new Set((ch.assets || []).map((x) => x && x.id).filter(Boolean));
          for (const a of core.getChapterEffectiveAssets(w, ch)) {
            if (!a) continue;
            const isCh = chAstIds.has(a.id);
            entries.push({ asset: a, scope: isCh ? "chapter" : "global", chapterId: isCh ? ch.id : undefined });
          }
        } else if (scope === "all") {
          for (const a of ((w.global && w.global.assets) || [])) if (a) entries.push({ asset: a, scope: "global" });
          for (const ch of (w.chapters || [])) {
            if (chId && ch.id !== chId) continue;
            for (const a of (ch.assets || [])) if (a) entries.push({ asset: a, scope: "chapter", chapterId: ch.id });
          }
        } else {
          for (const a of ((w.global && w.global.assets) || [])) if (a) entries.push({ asset: a, scope: "global" });
        }

        const countsByKind = {};
        for (const ent of entries) {
          const k = String(ent.asset.kind || "unknown").toLowerCase();
          countsByKind[k] = (countsByKind[k] || 0) + 1;
        }

        const metaFiltered = entries.filter(({ asset: a }) => {
          if (kindSet.size && !kindSet.has(String(a.kind || "").toLowerCase())) return false;
          if (mediaDomain && String(core.mediaDomainOfAsset(a) || "").toLowerCase() !== mediaDomain) return false;
          if (audioRole && (a.kind !== "audio" || String(core.audioRoleOfAsset(a) || "").toLowerCase() !== audioRole)) return false;
          return true;
        });
        let filtered = metaFiltered;
        if (query) {
          const primaryMatched = metaFiltered.filter(({ asset: a }) => {
            const aliasKeys = core && typeof core.assetAliasKeys === "function" ? core.assetAliasKeys(a) : [];
            const hay = `${a.id || ""} ${a.name || ""} ${a.handle || ""} ${aliasKeys.join(" ")}`.toLowerCase();
            return hay.includes(query);
          });
          if (primaryMatched.length) {
            filtered = primaryMatched;
          } else if (includeDescription) {
            filtered = metaFiltered.filter(({ asset: a }) => {
              const hay = `${a.description || ""} ${a.appearancePrompt || ""}`.toLowerCase();
              return hay.includes(query);
            });
          } else {
            filtered = [];
          }
        }

        const page = filtered.slice(offset, offset + limit).map(({ asset: a, scope: sc, chapterId: cId }) => {
          const row = core.summarizeAssetForIndex(a, { mode: "index", includeRefs, includeSpec });
          row.scope = sc;
          if (cId) row.chapterId = cId;
          return row;
        });

        return {
          ok: true,
          workId: w.id,
          scope,
          total: filtered.length,
          offset,
          limit,
          hasMore: offset + page.length < filtered.length,
          countsByKind,
          assets: page,
        };
      }
      case "asset_get": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const w = lw.work;
        const collectKeys = (...vals) => {
          const out = [];
          for (const v of vals) {
            if (Array.isArray(v)) {
              for (const x of v) { const s = String(x || "").trim(); if (s) out.push(s); }
            } else if (v !== undefined && v !== null) {
              const s = String(v).trim();
              if (s) out.push(s);
            }
          }
          return Array.from(new Set(out));
        };
        const keys = collectKeys(
          p.assetId, p.assetIds, p.handle, p.handles,
          data.assetId, data.assetIds, data.id, data.ids,
          data.handle, data.handles, data.name, data.names,
        );
        if (!keys.length) return { ok: false, error: "缺少 assetId / handle 参数（批量可传 assetIds / handles）" };
        const singleMode = keys.length === 1 && !Array.isArray(p.assetIds) && !Array.isArray(data.assetIds) && !Array.isArray(p.handles) && !Array.isArray(data.handles) && !Array.isArray(data.ids) && !Array.isArray(data.names);

        const scopeFilter = String(p.scope || data.scope || options.scope || "").trim().toLowerCase();
        const chId = String(p.chapterId || data.chapterId || options.chapterId || "").trim();
        const detail = String(p.detail || options.detail || data.detail || "standard").trim().toLowerCase();
        const isFull = detail === "full";
        const includeRefPrompts = isFull || options.includeRefPrompts === true || data.includeRefPrompts === true;
        const includePromptTargets = isFull || (options.includePromptTargets !== false && data.includePromptTargets !== false);
        const includeAudioProfile = options.includeAudioProfile !== undefined
          ? options.includeAudioProfile
          : (data.includeAudioProfile !== undefined ? data.includeAudioProfile : (isFull ? true : "summary"));

        const pool = [];
        if (scopeFilter !== "chapter") {
          for (const a of ((w.global && w.global.assets) || [])) if (a) pool.push({ asset: a, scope: "global" });
        }
        if (scopeFilter !== "global") {
          for (const ch of (w.chapters || [])) {
            if (chId && ch.id !== chId) continue;
            for (const a of (ch.assets || [])) if (a) pool.push({ asset: a, scope: "chapter", chapterId: ch.id });
          }
        }

        const formatAssetForGet = (a, sc, cId) => {
          if (isFull) {
            const copy = JSON.parse(JSON.stringify(a));
            copy._scope = sc;
            if (cId) copy._chapterId = cId;
            return copy;
          }
          const specList = Array.isArray(a.spec) ? a.spec : [];
          const specMap = {};
          for (const s of specList) {
            if (s && s.value && String(s.value).trim()) specMap[s.label || s.key] = String(s.value).trim();
          }
          const rawRefs = Array.isArray(a.refGallery) ? a.refGallery : [];
          const aliasKeys = core && typeof core.assetAliasKeys === "function" ? core.assetAliasKeys(a) : [];
          const legacyIds = core && typeof core.assetLegacyIdsOf === "function" ? core.assetLegacyIdsOf(a) : [];
          const out = {
            id: a.id,
            handle: a.handle || a.name,
            kind: a.kind,
            name: a.name,
            rev: a.rev || 1,
            mediaDomain: core.mediaDomainOfAsset(a),
            scope: sc,
            mediaPath: core.assetThumbPathOf(a) || "",
            description: a.description || "",
            appearancePrompt: a.appearancePrompt || "",
            spec: specList,
            specMap,
            refGallery: includeRefPrompts ? rawRefs : rawRefs.map(core.summarizeRefGalleryEntry).filter(Boolean),
          };
          if (aliasKeys.length) out.aliases = aliasKeys;
          if (legacyIds.length) out.legacyIds = legacyIds;
          if (cId) out.chapterId = cId;
          if (a.kind === "audio") out.audioRole = core.audioRoleOfAsset(a);
          const ptList = Array.isArray(a.promptTargets) ? a.promptTargets : [];
          out.promptTargets = includePromptTargets
            ? ptList
            : ptList.map((t) => ({ targetId: t.targetId, label: t.label, category: t.category, len: String(t.prompt || "").length }));
          if (includeAudioProfile === true && a.audioProfile) {
            out.audioProfile = a.audioProfile;
          } else if (includeAudioProfile === "summary" && a.audioProfile && typeof a.audioProfile === "object") {
            const ap = a.audioProfile;
            if (a.kind === "character") {
              out.audioProfile = {
                provider: ap.provider || "",
                voicePresetId: ap.voicePresetId || "",
                voiceSetting: ap.voiceSetting || "",
                voiceDesignPrompt: ap.voiceDesignPrompt || "",
                voiceDesignLine: ap.voiceDesignLine || "",
                refAudioPath: ap.refAudioPath || "",
                refText: ap.refText || "",
                candidateCount: Array.isArray(ap.voiceDesignCandidates) ? ap.voiceDesignCandidates.length : 0,
                emotionLabels: (Array.isArray(ap.voiceEmotions) ? ap.voiceEmotions : []).map((e) => e && (e.label || e.id)).filter(Boolean),
              };
            } else if (a.kind === "audio") {
              out.audioProfile = {
                audioRole: core.audioRoleOfAsset(a),
                bpm: Number(ap.bpm) || 0,
                beatOffsetSec: Number(ap.beatOffsetSec) || 0,
                timeSignature: ap.timeSignature || null,
                durationSec: Number(ap.durationSec) || 0,
                isVocal: !!ap.isVocal,
                lyricsCueCount: Array.isArray(ap.lyricsCues) ? ap.lyricsCues.length : 0,
                sectionCount: Array.isArray(ap.sections) ? ap.sections.length : 0,
                markerCount: Array.isArray(ap.markers) ? ap.markers.length : 0,
                instrumentCueCount: Array.isArray(ap.instrumentCues) ? ap.instrumentCues.length : 0,
                hint: "完整节拍/段落/标针请用 audio_structure_get，完整歌词请用 timeline_lyrics_get",
              };
            }
          }
          return out;
        };

        const found = [];
        const missing = [];
        const seenIds = new Set();
        const findPoolEntry = (rawKey) => {
          const clean = String(rawKey || "").replace(/^@/, "");
          const low = clean.toLowerCase();
          const direct = pool.find((ent) => String(ent.asset.id || "") === clean)
            || pool.find((ent) => String(ent.asset.handle || "").toLowerCase() === low)
            || pool.find((ent) => String(ent.asset.name || "").toLowerCase() === low);
          if (direct) return direct;
          const aliasHits = pool.filter((ent) => core && typeof core.assetMatchesAlias === "function" && core.assetMatchesAlias(ent.asset, clean));
          if (!aliasHits.length) return null;
          const unique = [];
          for (const hit of aliasHits) {
            if (!unique.some((x) => x.asset && hit.asset && x.asset.id === hit.asset.id)) unique.push(hit);
          }
          return unique.length === 1 ? unique[0] : null;
        };
        for (const rawKey of keys) {
          const hit = findPoolEntry(rawKey);
          if (!hit) {
            missing.push(rawKey);
            continue;
          }
          const dedup = `${hit.scope}:${hit.chapterId || ""}:${hit.asset.id}`;
          if (seenIds.has(dedup)) continue;
          seenIds.add(dedup);
          found.push(formatAssetForGet(hit.asset, hit.scope, hit.chapterId));
        }

        if (singleMode && !found.length) {
          return { ok: false, error: `找不到目标素材：${keys[0]}` };
        }
        const resp = { ok: true, workId: w.id, count: found.length, assets: found, missing };
        if (singleMode) resp.asset = found[0] || null;
        return resp;
      }
      case "sync_voice_ref_assets": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const dryRun = data.dryRun === true || options.dryRun === true || p.dryRun === true;
        const activateInChapters = data.activateInChapters !== false && options.activateInChapters !== false;
        const res = syncVoiceReferenceAssets(lw.work, { dryRun, activateInChapters });
        if (!res || res.ok === false) return res || { ok: false, error: "同步音色参考音频素材失败" };
        if (dryRun || !res.created.length) {
          return {
            ok: true,
            workId: lw.work.id,
            dryRun,
            created: res.created,
            createdCount: res.created.length,
            existing: res.existing,
            existingCount: res.existing.length,
            skipped: res.skipped,
            skippedCount: res.skipped.length,
            activatedChapterIds: res.activatedChapterIds || [],
          };
        }
        const sv = saveWork(lw.work, act);
        if (!sv.ok) return sv;
        return {
          ok: true,
          workId: lw.work.id,
          dryRun: false,
          created: res.created,
          createdCount: res.created.length,
          existing: res.existing,
          existingCount: res.existing.length,
          skipped: res.skipped,
          skippedCount: res.skipped.length,
          activatedChapterIds: res.activatedChapterIds || [],
          staleShotIds: sv.staleShotIds,
        };
      }
      case "chapter_effective_context": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const ch = core.findChapter(lw.work, p.chapterId);
        if (!ch) return { ok: false, error: "章节不存在" };
        const effDetail = String(p.detail || options.detail || data.detail || "summary").trim().toLowerCase();
        const isFull = effDetail === "full";
        const rawEffAssets = core.getChapterEffectiveAssets(lw.work, ch);
        const effAssets = isFull
          ? rawEffAssets
          : rawEffAssets.map((a) => core.summarizeAssetForIndex(a, { mode: "projection", includeRefs: !!options.includeRefs }));
        return {
          ok: true,
          chapterId: ch.id,
          assetsDetail: isFull ? "full" : "summary",
          docs: core.getChapterEffectiveDocs(lw.work, ch),
          assets: effAssets,
          timelineNotes: core.extractTimelineNotes(ch, lw.work),
          shotReviews: (ch.shots || []).map((sh) => ({
            shotId: sh.id,
            code: sh.code,
            title: sh.title || "",
            review: sh.review ? core.normalizeShotReview(sh.review) : null,
          })),
        };
      }

      /* ── 全局跨作品设置 & Sculta 3D 白模预演 ─────────────────────────── */
      case "prefs_get": {
        if (typeof store.getPrefs !== "function") return { ok: true, prefs: core.normalizeDirectorPrefs(null) };
        return store.getPrefs();
      }
      case "prefs_update": {
        if (typeof store.savePrefs !== "function") return { ok: false, error: "store 不支持 savePrefs" };
        const r = store.savePrefs(data);
        if (r && r.ok) notify("", act);
        return r;
      }
      case "sculta_spec": {
        if (!sculta || typeof sculta.getSpec !== "function") return { ok: false, error: "Sculta WASM 引擎未加载" };
        return await sculta.getSpec(data);
      }
      case "previz_build": {
        if (!sculta || typeof sculta.buildPrevizScene !== "function") return { ok: false, error: "Sculta WASM 引擎未加载" };
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const found = core.findShot(lw.work, p.shotId);
        if (!found || !found.shot) return { ok: false, error: "找不到目标片段" };
        const sh = found.shot;
        const prefix = `${sh.code || "S"}_stage`;
        const built = await sculta.buildPrevizScene({
          scultaCode: data.scultaCode,
          unit: data.unit || "m",
          strict: data.strict,
          projectDir: lw.workDir,
          prefix,
          renderPreviewPng: data.renderPreviewPng !== false,
          previewSize: data.previewSize || 512,
          previewView: data.previewView || "iso",
        });
        if (!built || !built.ok) return built;

        const ts = core.nowIso();
        const cx = built.gltfCenterYUp[0];
        const cy = built.gltfCenterYUp[1];
        const cz = built.gltfCenterYUp[2];
        const dist = Math.max(2.5, built.gltfRadius * 2.4);
        const tl = core.computeSubShotTimeline(sh);
        const firstSub = (tl.spans[0] && tl.spans[0].subShot) || null;
        const makeDefaultTrack = (dur, focalStr) => {
          const foc = core.parseFocalMm(focalStr, 35);
          return [
            { t: 0, pos: [core.round2(cx + dist * 0.65), core.round2(cy + dist * 0.35), core.round2(cz + dist * 0.85)], target: [cx, cy, cz], focalMm: foc, rollDeg: 0, ease: "smooth" },
            { t: core.round2(Math.max(0.5, Number(dur) || 2)), pos: [core.round2(cx + dist * 0.55), core.round2(cy + dist * 0.32), core.round2(cz + dist * 0.72)], target: [cx, cy, cz], focalMm: foc, rollDeg: 0, ease: "smooth" },
          ];
        };

        const curStage = core.resolveSegmentPreviz(sh);
        sh.previzStage = core.createDefaultPrevizStage(Object.assign({}, curStage, {
          scultaCode: String(data.scultaCode || ""),
          unit: built.unit,
          glbPath: built.glbPath,
          scultaPngPath: built.pngPath || "",
          parts: built.parts,
          shadeMode: data.shadeMode || curStage.shadeMode || "clay",
          lightingPreset: data.lightingPreset !== undefined ? String(data.lightingPreset) : (curStage.lightingPreset || (firstSub && firstSub.lighting) || ""),
          updatedAt: ts,
        }));
        if (Array.isArray(data.cameraTrack) && data.cameraTrack.length) {
          sh.previzStage.cameraTrack = data.cameraTrack;
        } else if (!sh.previzStage.cameraTrack.length) {
          sh.previzStage.cameraTrack = makeDefaultTrack(tl.totalDurationSec, firstSub && firstSub.focalLength);
        }
        const sv = saveWork(lw.work, act);
        if (!sv.ok) return sv;
        return Object.assign({}, built, {
          scope: "segment",
          shotId: sh.id,
          previz: sh.previzStage,
          previzStage: sh.previzStage,
        });
      }
      case "previz_update": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const found = core.findShot(lw.work, p.shotId);
        if (!found || !found.shot) return { ok: false, error: "找不到目标片段" };
        const sh = found.shot;
        const pv = core.resolveSegmentPreviz(sh);
        if (data.shadeMode !== undefined) pv.shadeMode = String(data.shadeMode);
        if (data.lightingPreset !== undefined) pv.lightingPreset = String(data.lightingPreset);
        if (data.lightAzimuth !== undefined) pv.lightAzimuth = Number(data.lightAzimuth);
        if (data.lightElevation !== undefined) pv.lightElevation = Number(data.lightElevation);
        if (data.lightIntensity !== undefined) pv.lightIntensity = Number(data.lightIntensity);
        if (data.bgColor !== undefined) pv.bgColor = String(data.bgColor);
        if (data.showGrid !== undefined) pv.showGrid = !!data.showGrid;
        if (Array.isArray(data.cameraTrack)) pv.cameraTrack = data.cameraTrack;
        if (data.actorTracks && typeof data.actorTracks === "object") pv.actorTracks = data.actorTracks;
        if (data.addRender && typeof data.addRender === "object" && data.addRender.path) {
          const entry = {
            id: core.uid("pvr"),
            kind: data.addRender.kind === "video" ? "video" : "image",
            style: String(data.addRender.style || pv.shadeMode || "clay"),
            path: String(data.addRender.path),
            timeSec: Number(data.addRender.timeSec) || 0,
            createdAt: core.nowIso(),
          };
          pv.renders.unshift(entry);
          if (pv.renders.length > 30) pv.renders = pv.renders.slice(0, 30);
          if (entry.kind === "video") pv.lastVideoPath = entry.path;
          else pv.lastImagePath = entry.path;
          if (data.setAsFirstFrame && entry.kind === "image") {
            sh.continuity = Object.assign({}, sh.continuity, { startFramePath: entry.path });
          }
          if (data.attachAsRef && entry.kind === "image" && found.chapter) {
            const refName = `${sh.code}_白模`;
            const ast = core.createDefaultAsset({ kind: "image", name: refName, mediaPath: entry.path, description: "3D 白模预演参考" });
            found.chapter.assets.push(ast);
            sh.refs.push({ assetId: ast.id, source: "chapter", role: "ref_image", variant: "" });
          }
        }
        pv.updatedAt = core.nowIso();
        const sv = saveWork(lw.work, act);
        return sv.ok ? { ok: true, shotId: sh.id, previz: pv, previzStage: pv } : sv;
      }

      case "previz_sketch_upsert": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const rawItems = Array.isArray(data.items) && data.items.length
          ? data.items
          : [Object.assign({}, data, { shotId: p.shotId || data.shotId, subShotId: p.subShotId || data.subShotId })];
        const results = [];
        for (const item of rawItems) {
          if (!item || typeof item !== "object") continue;
          const sid = item.shotId || p.shotId;
          const found = core.findShot(lw.work, sid);
          if (!found || !found.shot) {
            results.push({ ok: false, shotId: sid || "", error: "找不到目标片段" });
            continue;
          }
          const sh = found.shot;
          if (!Array.isArray(sh.subShots) || !sh.subShots.length) {
            sh.subShots = [core.createDefaultSubShot({ title: "分镜 1", durationSec: sh.durationSec, shotSize: sh.shotSize, cameraMove: sh.cameraMove, cameraAngle: sh.cameraAngle, focalLength: sh.focalLength, lighting: sh.lighting, description: sh.storyDesc || "" }, 0)];
          }
          let ss = null;
          if (item.subShotId) ss = sh.subShots.find((x) => x && x.id === item.subShotId) || null;
          if (!ss && item.subShotOrder) ss = sh.subShots.find((x, idx) => x && (Number(x.order) === Number(item.subShotOrder) || idx + 1 === Number(item.subShotOrder))) || null;
          if (!ss) ss = sh.subShots[0];
          if (!ss) {
            results.push({ ok: false, shotId: sh.id, error: "找不到目标分镜" });
            continue;
          }
          const subIdx = sh.subShots.indexOf(ss);
          const prefix = `${sh.code || "S"}_sub${subIdx + 1}_sketch`;
          let finalPath = String(item.path || "").trim();
          if (item.importSrcPath) {
            const imp = media.importMediaFile({
              srcPath: item.importSrcPath,
              projectDir: lw.workDir,
              category: "previz",
              chapterIndex: Number((found.chapter && found.chapter.index) || 1),
              segCode: String(sh.code || sh.id),
              isPreviz: true,
              readableName: prefix,
            });
            if (!imp || !imp.ok) {
              results.push({ ok: false, shotId: sh.id, subShotId: ss.id, error: (imp && imp.error) || "导入分镜图失败" });
              continue;
            }
            finalPath = imp.path;
          } else if (item.base64) {
            const saved = media.saveBase64Media({ base64: item.base64, projectDir: lw.workDir, category: "previz", ext: item.ext || "png", prefix });
            if (!saved || !saved.ok) {
              results.push({ ok: false, shotId: sh.id, subShotId: ss.id, error: (saved && saved.error) || "保存分镜图失败" });
              continue;
            }
            finalPath = saved.path;
          }
          if (!finalPath) {
            results.push({ ok: false, shotId: sh.id, subShotId: ss.id, error: "缺少图片路径或 base64" });
            continue;
          }
          const curSk = core.createDefaultSubShotSketch(ss.sketch || {});
          const ts = core.nowIso();
          const styleId = item.style || curSk.style || "storyboard_bw";
          const promptTxt = item.prompt !== undefined ? String(item.prompt) : curSk.prompt;
          const modelTxt = item.model !== undefined ? String(item.model) : curSk.model;
          const hist = Array.isArray(curSk.history) ? curSk.history.slice() : [];
          if (!hist.length || hist[0].path !== finalPath) {
            hist.unshift({ id: core.uid("sk"), path: finalPath, style: styleId, prompt: promptTxt, model: modelTxt, createdAt: ts });
          }
          ss.sketch = core.createDefaultSubShotSketch({
            path: finalPath,
            style: styleId,
            prompt: promptTxt,
            model: modelTxt,
            history: hist.slice(0, 20),
            updatedAt: ts,
          });
          if (item.setAsFirstFrame) {
            sh.continuity = Object.assign({}, sh.continuity, { startFramePath: finalPath });
          }
          if (item.attachAsRef && found.chapter) {
            const refName = `${sh.code}_分镜${subIdx + 1}_漫画预演`;
            const ast = core.createDefaultAsset({ kind: "image", name: refName, mediaPath: finalPath, description: "漫画分镜预演图" });
            found.chapter.assets.push(ast);
            sh.refs = Array.isArray(sh.refs) ? sh.refs : [];
            sh.refs.push({ assetId: ast.id, source: "chapter", role: "ref_image", variant: "" });
          }
          results.push({ ok: true, shotId: sh.id, subShotId: ss.id, path: finalPath, sketch: ss.sketch });
        }
        const okItems = results.filter((r) => r.ok);
        if (!okItems.length && results.length) {
          return { ok: false, error: results[0].error || "写入漫画分镜图失败", items: results };
        }
        const sv = saveWork(lw.work, act);
        return sv.ok ? { ok: true, updatedCount: okItems.length, items: results, sketch: okItems[0] ? okItems[0].sketch : null } : sv;
      }

      /* ── 分镜 / 校验 / 引用 / Take ───────────────────────────────────── */
      case "shot_review": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const batchList = Array.isArray(data.reviews)
          ? data.reviews
          : (Array.isArray(p.ops) ? p.ops : null);
        const items = batchList || [Object.assign({}, data, p.shotId ? { shotId: p.shotId } : {})];
        const chHint = p.chapterId ? core.findChapter(lw.work, p.chapterId) : null;
        const results = [];
        for (const item of items) {
          if (!item || typeof item !== "object") continue;
          let found = item.shotId ? core.findShot(lw.work, item.shotId) : null;
          if (!found && item.code && chHint) {
            const hit = (chHint.shots || []).find((s) => s && s.code === String(item.code));
            if (hit) found = { chapter: chHint, shot: hit };
          }
          if (!found && item.code) {
            for (const c of lw.work.chapters || []) {
              const hit = (c.shots || []).find((s) => s && s.code === String(item.code));
              if (hit) { found = { chapter: c, shot: hit }; break; }
            }
          }
          if (!found || !found.shot) {
            results.push({ ok: false, shotId: item.shotId || "", code: item.code || "", error: "找不到目标片段" });
            continue;
          }
          const rev = core.applyShotReview(found.shot, Object.assign({}, item, { source: item.source || "agent" }));
          results.push({
            ok: true,
            shotId: found.shot.id,
            code: found.shot.code,
            status: found.shot.status,
            review: rev,
          });
        }
        const okResults = results.filter((r) => r.ok);
        if (!okResults.length && results.length) {
          return { ok: false, error: results[0].error || "审片写入失败", results };
        }
        const sv = saveWork(lw.work, act);
        return sv.ok ? {
          ok: true,
          reviewedCount: okResults.length,
          review: okResults[0] ? okResults[0].review : null,
          results,
        } : sv;
      }
      case "shot_upsert": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const ch = core.findChapter(lw.work, p.chapterId);
        if (!ch) return { ok: false, error: "章节不存在" };
        const promptFieldsChanged = (a, b) => {
          if (!a || !b) return false;
          if (String(a.promptText || "") !== String(b.promptText || "")) return true;
          if (String(a.visualPrompt || "") !== String(b.visualPrompt || "")) return true;
          if (String(a.negativePrompt || "") !== String(b.negativePrompt || "")) return true;
          const aVids = (Array.isArray(a.promptTargets) ? a.promptTargets : []).filter((t) => t && t.category === "video");
          const bVids = (Array.isArray(b.promptTargets) ? b.promptTargets : []).filter((t) => t && t.category === "video");
          if (aVids.length !== bVids.length) return true;
          for (const bt of bVids) {
            const at = aVids.find((x) => x.targetId === bt.targetId || x.id === bt.id);
            if (!at) return true;
            if (String(at.prompt || "") !== String(bt.prompt || "") || String(at.negativePrompt || "") !== String(bt.negativePrompt || "")) return true;
          }
          return false;
        };
        const item = Object.assign({}, data, p.shotId ? { id: p.shotId } : {});
        if (item.storyDesc === undefined && (item.generalPlot !== undefined || item.plot !== undefined)) {
          item.storyDesc = String(item.generalPlot !== undefined ? item.generalPlot : item.plot);
        }
        const idx = ch.shots.findIndex((s) => s && (item.id && s.id === item.id ? true : !item.id && item.code && s.code === item.code));
        let shot;
        let autoRedoMarked = false;
        if (idx >= 0) {
          const prev = ch.shots[idx];
          shot = core.createEmptyShot(
            Object.assign({}, prev, item, {
              id: prev.id,
              videoNode: Object.assign({}, prev.videoNode, item.videoNode || {}),
              dialogue: Object.assign({}, prev.dialogue, item.dialogue || {}),
              continuity: applyPrevTailShortcut(item, prev.continuity),
              takes: Array.isArray(item.takes) ? item.takes : prev.takes,
              refs: Array.isArray(item.refs) ? item.refs : prev.refs,
              subShots: Array.isArray(item.subShots) ? item.subShots : prev.subShots,
              previzStage: item.previzStage && typeof item.previzStage === "object" ? item.previzStage : prev.previzStage,
              spec: Array.isArray(item.spec) ? item.spec : prev.spec,
              promptTargets: Array.isArray(item.promptTargets) ? item.promptTargets : prev.promptTargets,
            }),
            lw.work.look,
          );
          if (data.review === undefined && data.skipAutoRedo !== true && promptFieldsChanged(prev, shot)) {
            const mark = core.markShotPromptModifiedForRedo(shot, { source: "prompt_changed" });
            autoRedoMarked = !!(mark && mark.changed);
          }
          ch.shots[idx] = shot;
        } else {
          shot = core.createEmptyShot(
            Object.assign({}, item, {
              continuity: applyPrevTailShortcut(item, {}),
              code: item.code || "S" + String(ch.shots.length + 1).padStart(2, "0"),
              order: item.order || ch.shots.length + 1,
            }),
            lw.work.look,
          );
          ch.shots.push(shot);
        }
        const sv = saveWork(lw.work, act);
        const segReport = core.parsePromptSegments(shot.promptText, shot.durationSec, lw.work.look.fps);
        return sv.ok ? { ok: true, shot, promptValidation: segReport, autoRedoMarked } : sv;
      }
      case "shot_batch_upsert": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const ch = core.findChapter(lw.work, p.chapterId);
        if (!ch) return { ok: false, error: "章节不存在" };
        const promptFieldsChangedB = (a, b) => {
          if (!a || !b) return false;
          if (String(a.promptText || "") !== String(b.promptText || "")) return true;
          if (String(a.visualPrompt || "") !== String(b.visualPrompt || "")) return true;
          if (String(a.negativePrompt || "") !== String(b.negativePrompt || "")) return true;
          const aVids = (Array.isArray(a.promptTargets) ? a.promptTargets : []).filter((t) => t && t.category === "video");
          const bVids = (Array.isArray(b.promptTargets) ? b.promptTargets : []).filter((t) => t && t.category === "video");
          if (aVids.length !== bVids.length) return true;
          for (const bt of bVids) {
            const at = aVids.find((x) => x.targetId === bt.targetId || x.id === bt.id);
            if (!at) return true;
            if (String(at.prompt || "") !== String(bt.prompt || "") || String(at.negativePrompt || "") !== String(bt.negativePrompt || "")) return true;
          }
          return false;
        };
        const list = Array.isArray(p.ops) ? p.ops : Array.isArray(data.shots) ? data.shots : [];
        const savedShots = [];
        for (const raw of list) {
          if (!raw || typeof raw !== "object") continue;
          const rawPlot = raw.storyDesc === undefined && (raw.generalPlot !== undefined || raw.plot !== undefined)
            ? { storyDesc: String(raw.generalPlot !== undefined ? raw.generalPlot : raw.plot) }
            : null;
          const mergedRaw = rawPlot ? Object.assign({}, raw, rawPlot) : raw;
          const idx = ch.shots.findIndex((s) => s && (mergedRaw.id && s.id === mergedRaw.id ? true : mergedRaw.code && s.code === mergedRaw.code));
          if (idx >= 0) {
            const prev = ch.shots[idx];
            const nextShot = core.createEmptyShot(
              Object.assign({}, prev, mergedRaw, {
                id: prev.id,
                videoNode: Object.assign({}, prev.videoNode, mergedRaw.videoNode || {}),
                dialogue: Object.assign({}, prev.dialogue, mergedRaw.dialogue || {}),
                continuity: applyPrevTailShortcut(mergedRaw, prev.continuity),
                takes: Array.isArray(mergedRaw.takes) ? mergedRaw.takes : prev.takes,
                refs: Array.isArray(mergedRaw.refs) ? mergedRaw.refs : prev.refs,
                subShots: Array.isArray(mergedRaw.subShots) ? mergedRaw.subShots : prev.subShots,
                previzStage: mergedRaw.previzStage && typeof mergedRaw.previzStage === "object" ? mergedRaw.previzStage : prev.previzStage,
                spec: Array.isArray(mergedRaw.spec) ? mergedRaw.spec : prev.spec,
                promptTargets: Array.isArray(mergedRaw.promptTargets) ? mergedRaw.promptTargets : prev.promptTargets,
              }),
              lw.work.look,
            );
            if (mergedRaw.review === undefined && mergedRaw.skipAutoRedo !== true && promptFieldsChangedB(prev, nextShot)) {
              core.markShotPromptModifiedForRedo(nextShot, { source: "prompt_changed" });
            }
            ch.shots[idx] = nextShot;
            savedShots.push(ch.shots[idx]);
          } else {
            const created = core.createEmptyShot(
              Object.assign({}, mergedRaw, {
                continuity: applyPrevTailShortcut(mergedRaw, {}),
                code: mergedRaw.code || "S" + String(ch.shots.length + 1).padStart(2, "0"),
                order: mergedRaw.order || ch.shots.length + 1,
              }),
              lw.work.look,
            );
            ch.shots.push(created);
            savedShots.push(created);
          }
        }
        const sv = saveWork(lw.work, act);
        return sv.ok ? { ok: true, count: savedShots.length, shotIds: savedShots.map((s) => s.id) } : sv;
      }

      /* ── 分层：第 1 层结构化描述（spec）& 第 2 层目标模型提示词 ──────────── */
      case "spec_update": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const res = resolveLayeredEntity(lw.work, p, data);
        if (res.error) return { ok: false, error: res.error };
        const ent = res.entity;
        if (res.entityType === "shot" && data.storyDesc !== undefined) {
          ent.storyDesc = String(data.storyDesc);
        }
        if (Array.isArray(data.spec)) {
          ent.spec = core.pruneEmptyStandardSpecs(data.spec);
        } else if (data.spec && typeof data.spec === "object" && typeof core.specObjectToList === "function") {
          const objList = core.specObjectToList(data.spec);
          ent.spec = (data.replaceSpec === true || String(data.specMode || "").toLowerCase() === "replace")
            ? objList
            : core.pruneEmptyStandardSpecs(core.normalizeSpecList(ent.spec).concat(objList));
        } else if (Array.isArray(data.set) || Array.isArray(data.removeKeys)) {
          const list = core.normalizeSpecList(ent.spec);
          if (Array.isArray(data.set)) {
            for (const row of data.set) {
              if (!row || typeof row !== "object") continue;
              const k = String(row.key || row.label || "").trim();
              if (!k) continue;
              const hit = list.find((x) => x.key === k || x.id === row.id || x.label === row.label);
              if (hit) {
                if (row.label !== undefined) hit.label = String(row.label).trim() || hit.label;
                if (row.value !== undefined) hit.value = String(row.value);
              } else {
                list.push({
                  id: String(row.id || ("sp_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 5))),
                  key: k,
                  label: String(row.label || k).trim() || k,
                  value: String(row.value == null ? "" : row.value),
                  standard: false,
                });
              }
            }
          }
          if (Array.isArray(data.removeKeys) && data.removeKeys.length) {
            const rm = new Set(data.removeKeys.map((x) => String(x)));
            ent.spec = list.filter((x) => !rm.has(x.key) && !rm.has(x.id) && !rm.has(x.label));
          } else {
            ent.spec = list;
          }
        }
        if (res.entityType !== "shot") {
          const plain = core.specToPlainText(ent.spec);
          if (plain) {
            ent.appearancePrompt = plain;
            ent.description = plain;
          }
        }
        const sv = saveWork(lw.work, act);
        return sv.ok ? { ok: true, entityType: res.entityType, spec: ent.spec, storyDesc: ent.storyDesc || "", staleShotIds: sv.staleShotIds } : sv;
      }
      case "prompt_target_upsert": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const res = resolveLayeredEntity(lw.work, p, data);
        if (res.error) return { ok: false, error: res.error };
        const ent = res.entity;
        const targets = core.normalizePromptTargets(ent.promptTargets);
        const rawTargetId = String(data.targetId || data.id || "custom").trim() || "custom";
        const isAudioEnt = ent.kind === "audio" || data.category === "audio";
        const catHint = isAudioEnt ? "audio" : data.category === "image" ? "image" : (res.entityType === "shot" ? "video" : "image");
        const bm = typeof core.brandMetaOf === "function" ? core.brandMetaOf(rawTargetId, catHint) : null;
        const targetId = rawTargetId;
        const canonId = typeof core.canonicalBrandId === "function" ? core.canonicalBrandId(rawTargetId, catHint) : rawTargetId;
        const catalog = isAudioEnt
          ? (core.AUDIO_PROMPT_TARGETS || [])
          : (res.entityType === "shot" ? core.SHOT_PROMPT_TARGETS : core.IMAGE_PROMPT_TARGETS);
        const preset = catalog.find((c) => c.id === canonId || c.id === targetId);
        const label = String(data.label || (preset && preset.label) || (bm && bm.label) || targetId).trim() || targetId;
        const category = isAudioEnt
          ? "audio"
          : (data.category === "image" || (preset && preset.category === "image") ? "image" : (res.entityType === "shot" ? "video" : "image"));

        let promptVal = data.prompt !== undefined ? String(data.prompt) : undefined;
        let negVal = data.negativePrompt !== undefined ? String(data.negativePrompt) : undefined;
        let paramsVal = data.params !== undefined ? core.formatBrandParamsText(data.params, canonId) : undefined;
        let paramsWarning = "";
        if (paramsVal && !core.brandSupportsInlineParams(canonId, category)) {
          paramsWarning = `品牌 ${label} 不支持提示词级品牌参数（已忽略 params，请改用结构化视频/生图配置字段）`;
          paramsVal = "";
        }

        const idx = targets.findIndex((t) => t.targetId === targetId || (data.id && t.id === data.id));
        let item;
        let promptDidChange = false;
        if (idx >= 0) {
          const prevT = targets[idx];
          item = Object.assign({}, prevT, {
            targetId,
            label,
            category,
            prompt: promptVal !== undefined ? promptVal : prevT.prompt,
            negativePrompt: negVal !== undefined ? negVal : prevT.negativePrompt,
            params: paramsVal !== undefined ? paramsVal : prevT.params,
            source: String(data.source || prevT.source || "agent"),
            updatedAt: core.nowIso(),
          });
          promptDidChange = String(prevT.prompt || "") !== String(item.prompt || "") ||
            String(prevT.negativePrompt || "") !== String(item.negativePrompt || "");
          targets[idx] = item;
        } else {
          item = {
            id: String(data.id || ("pt_" + targetId.replace(/[^a-zA-Z0-9_-]/g, "_") + "_" + Date.now().toString(36).slice(-3))),
            targetId,
            label,
            category,
            prompt: promptVal || "",
            negativePrompt: negVal || "",
            params: paramsVal || "",
            source: String(data.source || "agent"),
            updatedAt: core.nowIso(),
          };
          promptDidChange = !!String(item.prompt || "").trim();
          targets.push(item);
        }
        ent.promptTargets = targets;
        if (data.setActive || !ent.activePromptTargetId) {
          ent.activePromptTargetId = item.targetId;
        }
        if (res.entityType === "shot" && item.category === "video" && (data.setActive || ent.activePromptTargetId === item.targetId)) {
          ent.promptText = item.prompt;
          ent.visualPrompt = item.prompt;
          if (["kling45", "h3", "seedance", "veo", "generic"].includes(item.targetId)) ent.promptFormat = item.targetId;
        }
        let autoRedoMarked = false;
        if (res.entityType === "shot" && item.category === "video" && data.skipAutoRedo !== true && promptDidChange) {
          const mark = core.markShotPromptModifiedForRedo(ent, { source: "prompt_changed" });
          autoRedoMarked = !!(mark && mark.changed);
        }
        const sv = saveWork(lw.work, act);
        return sv.ok ? { ok: true, entityType: res.entityType, target: item, promptTargets: targets, review: res.entityType === "shot" ? (ent.review || null) : undefined, autoRedoMarked, ...(paramsWarning ? { warning: paramsWarning } : {}) } : sv;
      }
      case "prompt_target_delete": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const res = resolveLayeredEntity(lw.work, p, data);
        if (res.error) return { ok: false, error: res.error };
        const ent = res.entity;
        const tid = String(data.targetId || data.id || "").trim();
        ent.promptTargets = core.normalizePromptTargets(ent.promptTargets).filter((t) => t.targetId !== tid && t.id !== tid);
        if (ent.activePromptTargetId === tid) {
          ent.activePromptTargetId = (ent.promptTargets[0] && ent.promptTargets[0].targetId) || "";
        }
        const sv = saveWork(lw.work, act);
        return sv.ok ? { ok: true, entityType: res.entityType, deleted: tid, promptTargets: ent.promptTargets } : sv;
      }
      case "shot_batch_update_video_config": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const ch = core.findChapter(lw.work, p.chapterId);
        if (!ch) return { ok: false, error: "章节不存在" };
        const patch = data.patch && typeof data.patch === "object" ? data.patch : {};
        const shotIdSet = Array.isArray(data.shotIds) && data.shotIds.length
          ? new Set(data.shotIds.map((x) => String(x || "").trim()).filter(Boolean))
          : null;
        const negMode = String(data.negativePromptMode || "keep").toLowerCase(); // keep | replace | append
        const negText = data.negativePrompt !== undefined ? String(data.negativePrompt) : "";
        const allowedKeys = [
          "engineType", "providerId", "model", "mediaMode", "resolution", "ratio", "duration",
          "useAlignedAudioRef", "h3Mode", "customWorkflowId", "steps", "fps", "seed",
          "taskType", "shotType", "outputFormat", "returnLastFrame", "watermark", "enhancePrompt",
          "klingToolMode", "klingHdr", "klingKeepOriginalSound", "extraParams",
        ];
        const updatedShotIds = [];
        for (const sh of ch.shots || []) {
          if (!sh) continue;
          if (shotIdSet && !shotIdSet.has(sh.id)) continue;
          if (!sh.videoNode || typeof sh.videoNode !== "object") {
            sh.videoNode = core.createDefaultVideoNode({}, lw.work.look);
          }
          const vn = sh.videoNode;
          for (const k of allowedKeys) {
            if (patch[k] !== undefined) {
              if (k === "duration") {
                const dv = Number(patch[k]);
                if (Number.isFinite(dv)) {
                  vn.duration = Math.round(dv);
                  if (vn.duration > 0) sh.durationSec = vn.duration;
                }
              } else if (k === "steps" || k === "fps" || k === "seed") {
                const nv = Number(patch[k]);
                if (Number.isFinite(nv)) vn[k] = Math.round(nv);
              } else if (["useAlignedAudioRef", "returnLastFrame", "watermark", "enhancePrompt", "klingKeepOriginalSound"].includes(k)) {
                vn[k] = !!patch[k];
              } else if (k === "extraParams") {
                vn.extraParams = core.formatExtraParamsJson(patch[k]);
              } else {
                vn[k] = patch[k];
              }
            }
          }
          if (Array.isArray(patch.alignedAudioTrackIds)) {
            vn.alignedAudioTrackIds = patch.alignedAudioTrackIds.map((x) => String(x || "").trim()).filter(Boolean);
          }
          if (negMode === "replace" || negMode === "append") {
            const curNeg = String(vn.negativePrompt || sh.negativePrompt || "").trim();
            const addNeg = negText.trim();
            const nextNeg = negMode === "replace"
              ? addNeg
              : (!addNeg ? curNeg : curNeg ? (curNeg.includes(addNeg) ? curNeg : `${curNeg}，${addNeg}`) : addNeg);
            vn.negativePrompt = nextNeg;
            sh.negativePrompt = nextNeg;
            const activeVidTarget = Array.isArray(sh.promptTargets)
              ? sh.promptTargets.find((t) => t && t.targetId === sh.activePromptTargetId && t.category === "video") || null
              : null;
            if (activeVidTarget) activeVidTarget.negativePrompt = nextNeg;
          }
          updatedShotIds.push(sh.id);
        }
        const sv = saveWork(lw.work, act);
        return sv.ok ? { ok: true, updatedCount: updatedShotIds.length, updatedShotIds } : sv;
      }
      case "shot_delete": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const ch = core.findChapter(lw.work, p.chapterId);
        if (!ch) return { ok: false, error: "章节不存在" };
        ch.shots = (ch.shots || []).filter((s) => s.id !== p.shotId);
        ch.shots.forEach((s, i) => { s.order = i + 1; });
        const sv = saveWork(lw.work, act);
        return sv.ok ? { ok: true, deletedId: p.shotId } : sv;
      }
      case "shot_set_refs": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const found = core.findShot(lw.work, p.shotId);
        if (!found || !found.chapter) return { ok: false, error: "分镜不存在" };
        const effAssets = core.getChapterEffectiveAssets(lw.work, found.chapter);
        const effMap = new Map(effAssets.map((a) => [a.id, a]));
        const nextRefs = Array.isArray(data.refs) ? data.refs : Array.isArray(p.ops) ? p.ops : [];
        const dedup = new Set();
        const normalized = [];
        for (const r of nextRefs) {
          if (!r || !r.assetId) continue;
          let a = effMap.get(r.assetId) || null;
          if (!a && core && typeof core.findAssetByIdOrAlias === "function") {
            a = core.findAssetByIdOrAlias(effAssets, r.assetId);
          }
          if (!a) continue;
          let refId = String(r.refId || "").trim();
          let variant = String(r.variant || "").trim();
          if (refId || variant) {
            const picked = core.resolveAssetRefItem(a, refId || variant);
            if (picked && picked.matchedVariant) {
              if (!refId && picked.id) refId = picked.id;
              if (!variant && (picked.label || picked.subKey)) variant = picked.isPrimary ? "" : (picked.label || picked.subKey);
            }
          }
          const rec = {
            assetId: a.id,
            source: r.source || a._source || "global",
            role: r.role || core.defaultRefRoleForAsset(a),
            refId,
            variant,
          };
          const mKey = core.shotRefMatchKey(rec, a);
          if (dedup.has(mKey)) continue;
          dedup.add(mKey);
          normalized.push(rec);
        }
        found.shot.refs = normalized;
        const sv = saveWork(lw.work, act);
        return sv.ok ? { ok: true, refs: found.shot.refs } : sv;
      }
      case "shot_validate_prompt": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const found = core.findShot(lw.work, p.shotId);
        if (!found || !found.chapter) return { ok: false, error: "分镜不存在" };
        const sh = found.shot;
        const promptText = data.promptText !== undefined ? String(data.promptText) : sh.promptText;
        const dur = Number(data.durationSec) || sh.durationSec;
        const fps = Number(data.fps) || lw.work.look.fps || 24;
        const segments = core.parsePromptSegments(promptText, dur, fps);
        const effAssets = core.getChapterEffectiveAssets(lw.work, found.chapter);
        const compiled = core.compileShotPrompt(Object.assign({}, sh, { promptText }), lw.work, found.chapter, data.format || sh.promptFormat);
        const unusedRefImages = Array.isArray(compiled.unusedRefImages) ? compiled.unusedRefImages : [];
        const warnings = [];
        if (unusedRefImages.length) {
          warnings.push(`以下已绑定的参考图未在提示词中引用：${unusedRefImages.map((b) => `${b.tag}${b.refToken ? `(${b.refToken})` : ""}`).join("、")}`);
        }
        return {
          ok: true,
          shotId: sh.id,
          code: sh.code,
          format: compiled.dialect,
          segments,
          resolvedAssets: compiled.resolvedAssets,
          refImageBindings: compiled.refImageBindings,
          refTagMap: compiled.refTagMap,
          unusedRefImages,
          warnings,
          unresolvedHandles: compiled.unresolvedHandles,
          activeIronRules: compiled.activeIronRules,
          tokensCount: core.tokenizeStructuredPrompt(promptText, effAssets, sh, found.chapter).length,
        };
      }
      case "shot_add_take": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const found = core.findShot(lw.work, p.shotId);
        if (!found) return { ok: false, error: "分镜不存在" };
        const sh = found.shot;
        if (!Array.isArray(sh.takes)) sh.takes = [];
        const stage = String(data.stage || "raw");
        const autoBase = data.baseTag !== undefined
          ? String(data.baseTag)
          : stage === "upscaled" ? "2x" : stage === "interpolated" ? "interp" : stage === "upscaled_interp" ? "2x_interp" : stage === "fix" ? "fix" : stage === "alt" ? "alt" : "";
        const kindStr = String(data.kind || "video");
        const isImportMode = data.imported === true || String(data.source || "").trim().toLowerCase() === "imported" || Array.isArray(data.paths);
        const rawPathsList = Array.isArray(data.paths)
          ? data.paths.map((x) => String(x || "").trim()).filter(Boolean)
          : [String(data.path || "").trim()];
        if (isImportMode) {
          const validInputs = rawPathsList.filter(Boolean);
          if (!validInputs.length) {
            return { ok: false, error: "请提供要导入的视频文件路径" };
          }
          for (const fp of validInputs) {
            if (!fs.existsSync(fp)) {
              return { ok: false, error: "视频文件不存在：" + fp };
            }
            if (kindStr === "video" && !/\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(fp)) {
              return { ok: false, error: "不支持的视频格式：" + path.basename(fp) + "（支持 mp4/mov/webm/mkv/avi/m4v）" };
            }
          }
        }
        const targetPaths = rawPathsList.length ? rawPathsList : [""];
        const isBatch = targetPaths.length > 1;
        const bins = media && typeof media.resolveFfmpeg === "function" ? media.resolveFfmpeg(getDataDir()) : null;
        const addedTakes = [];
        for (const fp of targetPaths) {
          const suffix = (!isBatch && String(data.suffix || "").trim())
            ? String(data.suffix).trim()
            : core.nextTakeSuffix(sh.takes, autoBase);
          const takeSource = data.source !== undefined ? String(data.source) : (isImportMode ? "imported" : "");
          const takeModel = String(data.model || "").trim() || (isImportMode && fp ? ("外部导入 · " + path.basename(fp)) : "");
          const takeObj = core.normalizeTake(
            Object.assign(
              {
                id: (!isBatch && data.id) ? data.id : core.uid("take"),
                kind: kindStr,
                path: fp,
                url: String(data.url || ""),
                model: takeModel,
                source: takeSource,
                durationSec: Number(data.durationSec) || sh.durationSec,
                status: "candidate",
                createdAt: core.nowIso(),
              },
              data,
              {
                path: fp,
                kind: kindStr,
                model: takeModel,
                source: takeSource,
                stage,
                suffix,
                status: "candidate",
              },
            ),
            sh.takes.length,
          );
          if (isBatch) {
            delete takeObj.paths;
            takeObj.id = core.uid("take");
          }
          if (
            takeObj.kind === "video" &&
            takeObj.path &&
            !/\.(png|jpe?g|webp|bmp|gif|avif|svg)$/i.test(takeObj.path) &&
            fs.existsSync(takeObj.path)
          ) {
            try {
              const probed = bins && typeof media.probeDurationSec === "function" ? await media.probeDurationSec(bins, takeObj.path) : 0;
              if (probed > 0) takeObj.durationSec = core.round3(probed);
            } catch (_) {}
          }
          sh.takes.push(takeObj);
          addedTakes.push(takeObj);
        }
        // 将视频尾帧图自动归档为独立「视频首帧」素材（绝不自动设为任何下一镜首帧）
        let savedLastFrameAsset = null;
        if (found.chapter && data.skipSaveLastFrameAsset !== true) {
          for (const tk of addedTakes) {
            if (!tk || tk.kind !== "video" || !tk.lastFramePath || !fs.existsSync(tk.lastFramePath)) continue;
            const archived = upsertVideoFrameAssetForTake(lw.work, lw.workDir, found.chapter, sh, tk, tk.lastFramePath);
            if (archived && archived.asset) {
              tk.lastFramePath = archived.path;
              savedLastFrameAsset = {
                id: archived.asset.id,
                name: archived.asset.name,
                handle: archived.asset.handle,
                path: archived.path,
              };
            }
          }
        }
        const primaryTake = addedTakes[addedTakes.length - 1];
        if (data.select !== false && primaryTake) {
          sh.selectedTakeId = primaryTake.id;
          sh.takes.forEach((t) => { t.status = t.id === primaryTake.id ? "selected" : "candidate"; });
          sh.status = data.status || "review";
          sh.stale = false;
          if (primaryTake.kind === "video" && sh.review && (sh.review.promptChanged || (sh.review.takeId && sh.review.takeId !== primaryTake.id))) {
            core.applyShotReview(sh, { clear: true });
          }
        }
        if (data.syncShotDuration === true && primaryTake && Number(primaryTake.durationSec) > 0) {
          sh.durationSec = core.round3(Number(primaryTake.durationSec));
        }
        let tlSync = null;
        if (
          found.chapter &&
          primaryTake &&
          data.addToTimeline !== false &&
          (data.select !== false || data.addToTimeline === true) &&
          primaryTake.kind === "video" &&
          primaryTake.path &&
          !/\.(png|jpe?g|webp|bmp|gif|avif|svg)$/i.test(primaryTake.path) &&
          typeof core.upsertShotVideoClipOnTimeline === "function"
        ) {
          tlSync = core.upsertShotVideoClipOnTimeline(found.chapter, sh, lw.work, {
            take: primaryTake,
            videoPath: primaryTake.path,
            durationSec: primaryTake.durationSec,
            trackId: data.trackId || "v1",
          });
        }
        const sv = saveWork(lw.work, act);
        return sv.ok ? {
          ok: true,
          take: primaryTake,
          takes: addedTakes,
          importedCount: addedTakes.length,
          selectedTakeId: sh.selectedTakeId,
          timelineAction: (tlSync && tlSync.action) || "",
          timelineClip: (tlSync && tlSync.clip) || null,
          savedLastFrameAsset,
        } : sv;
      }
      case "shot_update_take": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const found = core.findShot(lw.work, p.shotId);
        if (!found) return { ok: false, error: "分镜不存在" };
        const tid = String(p.takeId || data.takeId || "");
        const take = (found.shot.takes || []).find((t) => t && t.id === tid);
        if (!take) return { ok: false, error: "Take 不存在" };
        if (data.stage !== undefined) take.stage = String(data.stage);
        if (data.suffix !== undefined) take.suffix = String(data.suffix).trim() || take.suffix;
        if (data.status !== undefined) take.status = String(data.status);
        if (data.lastFramePath !== undefined) take.lastFramePath = String(data.lastFramePath);
        if (data.model !== undefined) take.model = String(data.model);
        const sv = saveWork(lw.work, act);
        return sv.ok ? { ok: true, take } : sv;
      }
      case "shot_select_take": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const found = core.findShot(lw.work, p.shotId);
        if (!found) return { ok: false, error: "分镜不存在" };
        const sh = found.shot;
        const tid = p.takeId || data.takeId;
        const hit = (sh.takes || []).find((t) => t && t.id === tid);
        if (!hit) return { ok: false, error: "Take 不存在" };
        sh.selectedTakeId = hit.id;
        sh.takes.forEach((t) => { t.status = t.id === hit.id ? "selected" : "candidate"; });
        if (data.approve) sh.status = "approved";
        let tlSync = null;
        if (
          found.chapter &&
          data.syncTimeline !== false &&
          hit.kind === "video" &&
          hit.path &&
          !/\.(png|jpe?g|webp|bmp|gif|avif|svg)$/i.test(hit.path) &&
          typeof core.upsertShotVideoClipOnTimeline === "function"
        ) {
          tlSync = core.upsertShotVideoClipOnTimeline(found.chapter, sh, lw.work, {
            take: hit,
            videoPath: hit.path,
            durationSec: hit.durationSec,
          });
        }
        const sv = saveWork(lw.work, act);
        return sv.ok ? {
          ok: true,
          selectedTakeId: sh.selectedTakeId,
          timelineAction: (tlSync && tlSync.action) || "",
          timelineClip: (tlSync && tlSync.clip) || null,
        } : sv;
      }

      /* ── 时间轴与导出 ────────────────────────────────────────────────── */
      case "timeline_get": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const ch = core.findChapter(lw.work, p.chapterId);
        if (!ch) return { ok: false, error: "章节不存在" };
        return {
          ok: true,
          timeline: ch.timeline,
          durationSec: core.timelineDurationSec(ch.timeline),
          notes: core.extractTimelineNotes(ch, lw.work),
          previzTracks: core.collectTimelinePrevizTracks(ch, ch.timeline),
        };
      }
      case "timeline_notes_get": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        if (p.chapterId) {
          const ch = core.findChapter(lw.work, p.chapterId);
          if (!ch) return { ok: false, error: "章节不存在" };
          const notes = core.extractTimelineNotes(ch, lw.work);
          return {
            ok: true,
            workId: lw.work.id,
            chapterId: ch.id,
            chapterTitle: ch.title || "",
            count: notes.length,
            notes,
          };
        }
        const chapters = [];
        const flatNotes = [];
        for (const ch of lw.work.chapters || []) {
          if (!ch) continue;
          const notes = core.extractTimelineNotes(ch, lw.work);
          chapters.push({ chapterId: ch.id, chapterTitle: ch.title || "", count: notes.length, notes });
          notes.forEach((n) => flatNotes.push(Object.assign({ chapterId: ch.id, chapterTitle: ch.title || "" }, n)));
        }
        return {
          ok: true,
          workId: lw.work.id,
          totalCount: flatNotes.length,
          chapters,
          notes: flatNotes,
        };
      }
      case "timeline_lyrics_get": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const ch = core.findChapter(lw.work, p.chapterId);
        if (!ch) return { ok: false, error: "章节不存在" };
        const tl = core.normalizeTimeline(ch.timeline, lw.work.look);
        const liveAssets = []
          .concat(Array.isArray(ch.assets) ? ch.assets : [])
          .concat(lw.work.global && Array.isArray(lw.work.global.assets) ? lw.work.global.assets : [])
          .filter(Boolean);
        const normP = (s) => String(s || "").replace(/\\/g, "/").trim().toLowerCase();
        const findAst = (mediaPath) => {
          const k = normP(mediaPath);
          if (!k) return null;
          return liveAssets.find((a) => a && (normP(a.mediaPath) === k || (Array.isArray(a.refGallery) && a.refGallery.some((g) => g && normP(g.path) === k)))) || null;
        };
        const wantClipId = String(p.clipId || data.clipId || "").trim();
        const wantAssetId = String(p.assetId || data.assetId || "").trim();
        const items = [];
        for (const c of tl.clips || []) {
          if (!c || c.kind !== "audio") continue;
          if (wantClipId && c.id !== wantClipId) continue;
          const ast = findAst(c.path);
          if (wantAssetId && (!ast || ast.id !== wantAssetId)) continue;
          const ap = ast && ast.audioProfile && typeof ast.audioProfile === "object" ? ast.audioProfile : null;
          const hasClipCues = Array.isArray(c.lyricsCues) && c.lyricsCues.length > 0;
          const hasAssetCues = !!(ap && Array.isArray(ap.lyricsCues) && ap.lyricsCues.length > 0);
          const cues = hasClipCues ? c.lyricsCues : (hasAssetCues ? ap.lyricsCues : []);
          const isVocal = c.isVocal === true ? true : c.isVocal === false ? false : !!(hasClipCues || hasAssetCues || (ap && ap.role === "bgm" && ap.instrumental === false));
          items.push({
            clipId: c.id,
            trackId: c.trackId,
            assetId: ast ? ast.id : "",
            label: c.label || "",
            path: c.path || "",
            timelineStartSec: Number(c.timelineStartSec) || 0,
            durationSec: Number(c.durationSec) || 0,
            sourceInSec: Number(c.sourceInSec) || 0,
            sourceOutSec: Number(c.sourceOutSec) || 0,
            sourceDurationSec: Number(c.sourceDurationSec) || 0,
            speed: Number(c.speed) || 1,
            isVocal,
            lyricsAligned: !!c.lyricsAligned || hasAssetCues,
            cueCount: cues.length,
            cues,
            projectedCues: core.projectClipLyricsToTimeline(c, cues),
            srt: core.formatLyricsCuesToSrt(cues),
          });
        }
        return {
          ok: true,
          spec: core.LYRICS_CUE_SPEC,
          workId: lw.work.id,
          chapterId: ch.id,
          count: items.length,
          items,
        };
      }
      case "timeline_lyrics_set": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const ch = core.findChapter(lw.work, p.chapterId);
        if (!ch) return { ok: false, error: "章节不存在" };
        const tl = core.normalizeTimeline(ch.timeline, lw.work.look);
        const liveAssets = []
          .concat(Array.isArray(ch.assets) ? ch.assets : [])
          .concat(lw.work.global && Array.isArray(lw.work.global.assets) ? lw.work.global.assets : [])
          .filter(Boolean);
        const normP = (s) => String(s || "").replace(/\\/g, "/").trim().toLowerCase();
        const findAst = (mediaPath) => {
          const k = normP(mediaPath);
          if (!k) return null;
          return liveAssets.find((a) => a && (normP(a.mediaPath) === k || (Array.isArray(a.refGallery) && a.refGallery.some((g) => g && normP(g.path) === k)))) || null;
        };
        const wantClipId = String(p.clipId || data.clipId || "").trim();
        const wantAssetId = String(p.assetId || data.assetId || "").trim();
        const clip = wantClipId ? (tl.clips || []).find((c) => c && c.id === wantClipId && c.kind === "audio") : null;
        let asset = wantAssetId ? liveAssets.find((a) => a && a.id === wantAssetId) : null;
        if (!asset && clip) asset = findAst(clip.path);
        if (!clip && !asset) return { ok: false, error: "请提供有效的音频片段 clipId 或音频资产 assetId" };

        const mode = String(data.mode || "replace").toLowerCase();
        if (mode === "clear") {
          if (clip) {
            delete clip.lyricsCues;
            clip.lyricsAligned = false;
            ch.timeline = tl;
          }
          if (asset && data.syncAsset !== false) {
            if (asset.audioProfile && typeof asset.audioProfile === "object") asset.audioProfile.lyricsCues = [];
          }
          const sv = saveWork(lw.work, act);
          return sv.ok ? { ok: true, clipId: clip ? clip.id : "", assetId: asset ? asset.id : "", cueCount: 0, cues: [], projectedCues: [], srt: "" } : sv;
        }

        let srcDur = Number((clip && clip.sourceDurationSec) || (asset && asset.durationSec) || 0);
        const mediaPath = (clip && clip.path) || (asset && asset.mediaPath) || "";
        if (!(srcDur > 0) && mediaPath) {
          try {
            const bins = media.resolveFfmpeg(getDataDir());
            if (bins) srcDur = await media.probeDurationSec(bins, mediaPath);
          } catch (_) {}
        }

        let rawCues = null;
        const arrInput = Array.isArray(data.cues) ? data.cues : (Array.isArray(data.lyricsCues) ? data.lyricsCues : null);
        const timedStr = String(data.srt ?? data.vtt ?? data.timedText ?? "").trim();
        if (arrInput) {
          rawCues = arrInput;
        } else if (timedStr) {
          rawCues = core.parseLyricsToCues(timedStr, srcDur || undefined);
          if (!rawCues.length) {
            return {
              ok: false,
              error: "缺少精确起止时间戳，禁止使用未对轨纯文本或单点 LRC（请使用 JSON cues 数组、SRT/VTT 或成对起止 LRC）",
              spec: core.LYRICS_CUE_SPEC,
            };
          }
        } else {
          return { ok: false, error: "缺少 cues 数组或 srt/vtt/timedText 精确时间戳内容", spec: core.LYRICS_CUE_SPEC };
        }

        const timebase = String(data.timebase || "source").toLowerCase();
        if (timebase === "timeline" && clip) {
          const tlStart = Number(clip.timelineStartSec) || 0;
          const srcIn = Number(clip.sourceInSec) || 0;
          const spd = core.normalizeSpeed ? core.normalizeSpeed(clip.speed) : (Number(clip.speed) || 1);
          rawCues = rawCues.map((c) => {
            if (!c || typeof c !== "object") return c;
            const st = Number(c.startSec !== undefined ? c.startSec : c.start);
            const ed = Number(c.endSec !== undefined ? c.endSec : c.end);
            const shifted = Object.assign({}, c, {
              startSec: Number.isFinite(st) ? core.round3(srcIn + (st - tlStart) * spd) : c.startSec,
              endSec: Number.isFinite(ed) ? core.round3(srcIn + (ed - tlStart) * spd) : c.endSec,
            });
            if (Array.isArray(c.words) && c.words.length) {
              shifted.words = c.words.map((w) => {
                if (!w || typeof w !== "object") return w;
                const ws = Number(w.startSec !== undefined ? w.startSec : w.start);
                const we = Number(w.endSec !== undefined ? w.endSec : w.end);
                return Object.assign({}, w, {
                  startSec: Number.isFinite(ws) ? core.round3(srcIn + (ws - tlStart) * spd) : w.startSec,
                  endSec: Number.isFinite(we) ? core.round3(srcIn + (we - tlStart) * spd) : w.endSec,
                });
              });
            }
            return shifted;
          });
        }

        if (mode === "merge") {
          const baseCues = (clip && Array.isArray(clip.lyricsCues) ? clip.lyricsCues : null)
            || (asset && asset.audioProfile && Array.isArray(asset.audioProfile.lyricsCues) ? asset.audioProfile.lyricsCues : []);
          rawCues = baseCues.concat(rawCues);
        }

        const v = core.validateLyricsCues(rawCues, srcDur || undefined);
        if (!v.ok) return { ok: false, error: v.error, issues: v.issues, spec: core.LYRICS_CUE_SPEC };

        if (clip) {
          clip.isVocal = true;
          clip.lyricsCues = v.cues;
          clip.lyricsAligned = true;
          ch.timeline = tl;
        }
        if (asset && data.syncAsset !== false) {
          if (!asset.audioProfile || typeof asset.audioProfile !== "object") {
            asset.audioProfile = core.createDefaultAudioProfile({ role: "bgm", instrumental: false });
          }
          // 严禁覆盖 audioProfile.lyrics 生成提示词，仅写独立时间戳数组 lyricsCues
          asset.audioProfile.lyricsCues = core.clone(v.cues);
        }
        const sv = saveWork(lw.work, act);
        if (!sv.ok) return sv;
        return {
          ok: true,
          clipId: clip ? clip.id : "",
          assetId: asset ? asset.id : "",
          cueCount: v.cues.length,
          cues: v.cues,
          projectedCues: clip ? core.projectClipLyricsToTimeline(clip, v.cues) : [],
          srt: core.formatLyricsCuesToSrt(v.cues),
        };
      }
      case "audio_structure_get": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const ch = p.chapterId ? core.findChapter(lw.work, p.chapterId) : null;
        const tl = ch ? core.normalizeTimeline(ch.timeline, lw.work.look) : null;
        const pool = []
          .concat(ch && Array.isArray(ch.assets) ? ch.assets : [])
          .concat(lw.work.global && Array.isArray(lw.work.global.assets) ? lw.work.global.assets : [])
          .filter((a) => a && a.kind === "audio");
        const wantAssetId = String(p.assetId || data.assetId || "").trim();
        const asset = wantAssetId ? pool.find((a) => a.id === wantAssetId) : null;
        const ap = asset && asset.audioProfile ? core.createDefaultAudioProfile(asset.audioProfile, asset.voiceBinding) : null;
        const beatCfg = tl ? core.resolveTimelineBeatConfig(tl, ch, lw.work) : null;
        const projected = tl ? core.collectTimelineAudioStructure(tl, ch, lw.work) : { sections: [], markers: [] };
        const refCat = tl ? core.collectTimelineAudioRefItems(tl, ch, lw.work) : { lyrics: [], instruments: [] };
        return {
          ok: true,
          workId: lw.work.id,
          chapterId: ch ? ch.id : "",
          assetId: asset ? asset.id : "",
          bpm: ap ? ap.bpm : (beatCfg ? beatCfg.bpm : 0),
          beatOffsetSec: ap ? ap.beatOffsetSec : (beatCfg ? beatCfg.beatOffsetSec : 0),
          timeSignature: ap ? ap.timeSignature : (beatCfg ? beatCfg.timeSignature : { num: 4, den: 4 }),
          beatGrid: ap ? ap.beatGrid : (beatCfg ? beatCfg.beatGrid : []),
          sections: ap ? ap.sections : projected.sections,
          markers: ap ? ap.markers : projected.markers,
          instrumentCues: ap ? (ap.instrumentCues || []) : refCat.instruments,
          beatCfg,
          timelineSections: projected.sections,
          timelineMarkers: projected.markers,
          timelineInstrumentCues: refCat.instruments,
          lyricsCueCount: ap && Array.isArray(ap.lyricsCues) ? ap.lyricsCues.length : 0,
          instrumentCueCount: ap && Array.isArray(ap.instrumentCues) ? ap.instrumentCues.length : refCat.instruments.length,
        };
      }
      case "audio_structure_set": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const ch = p.chapterId ? core.findChapter(lw.work, p.chapterId) : null;
        const pool = []
          .concat(ch && Array.isArray(ch.assets) ? ch.assets : [])
          .concat(lw.work.global && Array.isArray(lw.work.global.assets) ? lw.work.global.assets : [])
          .filter((a) => a && a.kind === "audio");
        const wantAssetId = String(p.assetId || data.assetId || "").trim();
        let asset = wantAssetId ? pool.find((a) => a.id === wantAssetId) : null;
        const tl = ch ? core.normalizeTimeline(ch.timeline, lw.work.look) : null;
        if (!asset && !wantAssetId && tl && data.target !== "timeline") {
          const hitCfg = core.resolveTimelineBeatConfig(tl, ch, lw.work);
          if (hitCfg && hitCfg.assetId) asset = pool.find((a) => a.id === hitCfg.assetId) || null;
        }
        const target = String(data.target || (asset && tl && data.syncTimeline ? "both" : asset ? "asset" : "timeline")).toLowerCase();
        if (!asset && !ch) return { ok: false, error: "请提供有效的 audio assetId 或 chapterId" };
        const mode = String(data.mode || "replace").toLowerCase();

        const mergeSections = (base, incoming) => {
          if (mode === "clear") return [];
          const normIn = core.normalizeAudioSections(incoming);
          if (mode === "merge") {
            const out = core.normalizeAudioSections(base).slice();
            for (const s of normIn) {
              const idx = out.findIndex((x) => x.id === s.id);
              if (idx >= 0) out[idx] = s;
              else out.push(s);
            }
            return out.sort((a, b) => a.startSec - b.startSec);
          }
          return normIn;
        };
        const mergeMarkers = (base, incoming) => {
          if (mode === "clear") return [];
          const normIn = core.normalizeAudioMarkers(incoming);
          if (mode === "merge") {
            const out = core.normalizeAudioMarkers(base).slice();
            for (const m of normIn) {
              const idx = out.findIndex((x) => x.id === m.id);
              if (idx >= 0) out[idx] = m;
              else out.push(m);
            }
            return out.sort((a, b) => a.timeSec - b.timeSec);
          }
          return normIn;
        };
        const mergeInstrumentCues = (base, incoming) => {
          if (mode === "clear") return [];
          const normIn = core.normalizeInstrumentCues(incoming);
          if (mode === "merge") {
            const out = core.normalizeInstrumentCues(base).slice();
            for (const ic of normIn) {
              const idx = out.findIndex((x) => x.id === ic.id);
              if (idx >= 0) out[idx] = ic;
              else out.push(ic);
            }
            return out.sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);
          }
          return normIn;
        };

        if ((target === "asset" || target === "both") && asset) {
          asset.audioProfile = core.createDefaultAudioProfile(asset.audioProfile || {}, asset.voiceBinding);
          const ap = asset.audioProfile;
          if (data.bpm !== undefined) ap.bpm = core.normalizeBpm(data.bpm);
          if (data.beatOffsetSec !== undefined) ap.beatOffsetSec = core.round3(Math.max(0, Number(data.beatOffsetSec) || 0));
          if (data.timeSignature !== undefined) ap.timeSignature = core.normalizeTimeSignature(data.timeSignature);
          if (data.beatGrid !== undefined) ap.beatGrid = core.normalizeBeatGrid(data.beatGrid);
          if (data.sections !== undefined || mode === "clear") ap.sections = mergeSections(ap.sections, data.sections || []);
          if (data.markers !== undefined || mode === "clear") ap.markers = mergeMarkers(ap.markers, data.markers || []);
          if (data.instrumentCues !== undefined || mode === "clear") ap.instrumentCues = mergeInstrumentCues(ap.instrumentCues, data.instrumentCues || []);
        }
        let tlInstCount = 0;
        if ((target === "timeline" || target === "both") && ch && tl) {
          if (data.bpm !== undefined || data.beatOffsetSec !== undefined || data.timeSignature !== undefined || data.beatGrid !== undefined) {
            const prev = tl.beatMap || {};
            tl.beatMap = {
              bpm: data.bpm !== undefined ? core.normalizeBpm(data.bpm) : core.normalizeBpm(prev.bpm),
              beatOffsetSec: data.beatOffsetSec !== undefined ? core.round3(Math.max(0, Number(data.beatOffsetSec) || 0)) : (Number(prev.beatOffsetSec) || 0),
              timeSignature: data.timeSignature !== undefined ? core.normalizeTimeSignature(data.timeSignature) : core.normalizeTimeSignature(prev.timeSignature),
              beatGrid: data.beatGrid !== undefined ? core.normalizeBeatGrid(data.beatGrid) : core.normalizeBeatGrid(prev.beatGrid),
            };
          }
          if (data.sections !== undefined || mode === "clear") tl.sections = mergeSections(tl.sections, data.sections || []);
          if (data.markers !== undefined || mode === "clear") tl.markers = mergeMarkers(tl.markers, data.markers || []);
          if (data.instrumentCues !== undefined || mode === "clear") {
            const wantClipId = String(data.clipId || "").trim();
            const audClips = (tl.clips || []).filter((c) => c && c.kind === "audio");
            let matchClips = [];
            if (wantClipId) matchClips = audClips.filter((c) => c.id === wantClipId);
            else if (asset) {
              const astKeys = new Set(
                [asset.mediaPath]
                  .concat(Array.isArray(asset.refGallery) ? asset.refGallery.map((g) => g && g.path) : [])
                  .filter(Boolean)
                  .map((fp) => String(fp).replace(/\\/g, "/").toLowerCase().trim()),
              );
              matchClips = audClips.filter((c) => c.path && astKeys.has(String(c.path).replace(/\\/g, "/").toLowerCase().trim()));
            } else if (audClips.length) {
              matchClips = [audClips[0]];
            }
            for (const mc of matchClips) {
              mc.instrumentCues = mergeInstrumentCues(mc.instrumentCues, data.instrumentCues || []);
              tlInstCount = Math.max(tlInstCount, mc.instrumentCues.length);
              if (mc.instrumentCues.length) {
                const trObj = (tl.tracks || []).find((t) => t && t.id === mc.trackId);
                if (trObj) trObj.showInstruments = true;
              }
            }
          }
          ch.timeline = tl;
        }
        const sv = saveWork(lw.work, act);
        if (!sv.ok) return sv;
        const apOut = asset ? asset.audioProfile : null;
        return {
          ok: true,
          target,
          assetId: asset ? asset.id : "",
          chapterId: ch ? ch.id : "",
          bpm: apOut ? apOut.bpm : (tl && tl.beatMap ? tl.beatMap.bpm : 0),
          beatOffsetSec: apOut ? apOut.beatOffsetSec : (tl && tl.beatMap ? tl.beatMap.beatOffsetSec : 0),
          timeSignature: apOut ? apOut.timeSignature : (tl && tl.beatMap ? tl.beatMap.timeSignature : { num: 4, den: 4 }),
          beatGridCount: apOut ? apOut.beatGrid.length : (tl && tl.beatMap ? tl.beatMap.beatGrid.length : 0),
          sections: apOut ? apOut.sections : (tl ? tl.sections : []),
          markers: apOut ? apOut.markers : (tl ? tl.markers : []),
          instrumentCues: apOut ? (apOut.instrumentCues || []) : [],
          instrumentCueCount: apOut ? (apOut.instrumentCues || []).length : tlInstCount,
        };
      }
      case "audio_split_to_shots": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const ch = core.findChapter(lw.work, p.chapterId);
        if (!ch) return { ok: false, error: "章节不存在" };
        const tl = core.normalizeTimeline(ch.timeline, lw.work.look);
        const struct = core.collectTimelineAudioStructure(tl, ch, lw.work);
        const source = String(data.source || "sections").toLowerCase();
        const minDur = Math.max(0.2, Number(data.minDurationSec) || 0.5);
        let intervals = [];
        if (source === "intervals" && Array.isArray(data.intervals)) {
          intervals = data.intervals;
        } else if (source === "markers") {
          const wantKinds = Array.isArray(data.markerKinds) && data.markerKinds.length ? new Set(data.markerKinds.map(String)) : null;
          const pts = struct.markers.filter((m) => !wantKinds || wantKinds.has(m.kind));
          const maxEnd = Math.max(core.timelineDurationSec(tl), pts.length ? pts[pts.length - 1].timeSec + 2 : 0);
          const bounds = [0].concat(pts.map((m) => m.timeSec));
          if (maxEnd > bounds[bounds.length - 1] + minDur) bounds.push(maxEnd);
          for (let i = 0; i + 1 < bounds.length; i++) {
            const st = bounds[i];
            const ed = bounds[i + 1];
            if (ed - st < minDur) continue;
            const mrk = pts.find((m) => Math.abs(m.timeSec - st) < 0.02);
            intervals.push({ startSec: st, endSec: ed, label: mrk ? mrk.label : `段 ${i + 1}` });
          }
        } else {
          const wantIds = Array.isArray(data.sectionIds) && data.sectionIds.length ? new Set(data.sectionIds.map(String)) : null;
          intervals = struct.sections
            .filter((s) => !wantIds || wantIds.has(s.id))
            .filter((s) => s.endSec - s.startSec >= minDur)
            .map((s) => ({ startSec: s.startSec, endSec: s.endSec, label: s.label }));
        }
        if (!intervals.length) return { ok: false, error: "没有可用于拆分分镜的有效区间" };
        if (data.replaceExisting) ch.shots = [];
        const startIdx = Array.isArray(ch.shots) ? ch.shots.length + 1 : 1;
        const built = core.buildShotsFromAudioIntervals({
          intervals,
          chapter: ch,
          work: lw.work,
          timeline: tl,
          prefix: data.prefix || "OP_",
          startIndex: startIdx,
          useAlignedAudioRef: data.useAlignedAudioRef === true,
          alignedAudioTrackIds: Array.isArray(data.alignedAudioTrackIds) ? data.alignedAudioTrackIds : [],
        });
        built.forEach((b) => ch.shots.push(b.shot));
        const createdClips = [];
        if (data.syncTimeline !== false) {
          const v1 = (tl.tracks || []).find((t) => t && t.kind === "video");
          if (v1) {
            if (data.replaceExisting) {
              tl.clips = (tl.clips || []).filter((c) => c && c.trackId !== v1.id);
            }
            for (const b of built) {
              const clip = {
                id: core.uid("clp"),
                trackId: v1.id,
                kind: "video",
                label: `${b.shot.code} ${b.shot.title}`.trim(),
                fromShotId: b.shot.id,
                path: "",
                timelineStartSec: b.startSec,
                durationSec: core.round3(Math.max(0.2, b.endSec - b.startSec)),
                sourceInSec: 0,
                sourceOutSec: core.round3(Math.max(0.2, b.endSec - b.startSec)),
                speed: 1,
                volume: 1,
                muted: false,
              };
              tl.clips.push(clip);
              createdClips.push(clip);
            }
            ch.timeline = tl;
          }
        }
        const sv = saveWork(lw.work, act);
        if (!sv.ok) return sv;
        return {
          ok: true,
          count: built.length,
          shots: built.map((b) => ({ id: b.shot.id, code: b.shot.code, title: b.shot.title, startSec: b.startSec, endSec: b.endSec, durationSec: b.shot.durationSec })),
          clipCount: createdClips.length,
        };
      }
      case "timeline_sync_shots": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const ch = core.findChapter(lw.work, p.chapterId);
        if (!ch) return { ok: false, error: "章节不存在" };
        const beforeIds = new Set(((ch.timeline && ch.timeline.clips) || []).map((c) => c && c.id).filter(Boolean));
        ch.timeline = core.syncTimelineFromShots(ch, lw.work, options.mode || data.mode || "upsert");
        const addedCount = (ch.timeline.clips || []).filter((c) => c && !beforeIds.has(c.id)).length;
        const sv = saveWork(lw.work, act);
        return sv.ok ? { ok: true, addedCount, clipCount: ch.timeline.clips.length, durationSec: core.timelineDurationSec(ch.timeline), timeline: ch.timeline } : sv;
      }
      case "timeline_edit": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const ch = core.findChapter(lw.work, p.chapterId);
        if (!ch) return { ok: false, error: "章节不存在" };
        const ops = Array.isArray(p.ops) ? p.ops : data.op ? [data.op] : [];
        if (!ops.length) return { ok: false, error: "缺少 ops 时间轴操作列表" };
        let tl = ch.timeline;
        const results = [];
        for (const op of ops) {
          let nextOp = op;
          if ((op.type === "add_clip" || op.op === "add_clip") && (op.kind === "audio" || (op.kind === "video" && op.path)) && op.path && !(Number(op.sourceDurationSec) > 0)) {
            try {
              const bins = media.resolveFfmpeg(getDataDir());
              const probed = bins ? await media.probeDurationSec(bins, op.path) : 0;
              if (probed > 0) {
                nextOp = Object.assign({}, op, {
                  sourceDurationSec: probed,
                  durationSec: Number(op.durationSec) > 0 ? op.durationSec : probed,
                });
              }
            } catch (_) {}
          }
          const r = core.applyTimelineOp(tl, nextOp);
          if (!r.ok) return { ok: false, error: r.error, failedOp: op };
          tl = r.timeline;
          results.push(Object.assign(
            { type: op.type || op.op, ok: true, clipId: (r.clip && r.clip.id) || (r.left && r.left.id) || "", rightClipId: (r.right && r.right.id) || "" },
            r.updatedCount !== undefined ? { updatedCount: r.updatedCount, updatedClipIds: r.updatedClipIds || [] } : {},
            r.skippedMoveCount !== undefined ? { skippedMoveCount: r.skippedMoveCount } : {},
            r.previzTracks ? { previzTracks: r.previzTracks } : {},
          ));
        }
        ch.timeline = tl;
        const sv = saveWork(lw.work, act);
        return sv.ok ? { ok: true, results, durationSec: core.timelineDurationSec(tl), timeline: tl } : sv;
      }
      case "extract_last_frame": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const found = p.shotId ? core.findShot(lw.work, p.shotId) : null;
        const selTake = found ? core.selectedTakeOf(found.shot) : null;
        const matchedTake = (found && data.videoPath && Array.isArray(found.shot.takes))
          ? (found.shot.takes.find((t) => t && t.path === data.videoPath) || selTake)
          : selTake;
        const videoPath = data.videoPath || (matchedTake && matchedTake.path) || "";
        const existingTail = (matchedTake && matchedTake.lastFramePath && fs.existsSync(matchedTake.lastFramePath))
          ? matchedTake.lastFramePath
          : "";
        let r;
        let reusedExisting = false;
        if (existingTail && data.forceExtract !== true) {
          r = { ok: true, path: existingTail, reused: true };
          reusedExisting = true;
        } else {
          if (!videoPath) return { ok: false, error: "缺少视频文件路径" };
          const out = path.join(lw.workDir, "media", "frames", "tail_" + Date.now().toString(36) + ".png");
          r = await media.extractLastFrame({ dataDir: getDataDir(), videoPath, outputPath: out });
        }
        let savedLastFrameAsset = null;
        let dirty = false;
        if (r && r.ok && r.path && found && found.chapter && found.shot) {
          const archived = upsertVideoFrameAssetForTake(lw.work, lw.workDir, found.chapter, found.shot, matchedTake || { suffix: "1#" }, r.path);
          if (archived && archived.asset) {
            r.path = archived.path;
            if (matchedTake) matchedTake.lastFramePath = archived.path;
            savedLastFrameAsset = {
              id: archived.asset.id,
              name: archived.asset.name,
              handle: archived.asset.handle,
              path: archived.path,
            };
            dirty = true;
          }
        }
        if (r && r.ok && data.applyToNextShotId) {
          const nextFound = core.findShot(lw.work, data.applyToNextShotId);
          if (nextFound) {
            nextFound.shot.continuity = Object.assign({}, nextFound.shot.continuity, { mode: "prev_tail", fromShotId: found && found.shot ? found.shot.id : "", startFramePath: r.path });
            dirty = true;
          }
        }
        if (dirty) saveWork(lw.work, act);
        return Object.assign({}, r, { reused: reusedExisting, savedLastFrameAsset });
      }
      case "render_final": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const ch = core.findChapter(lw.work, p.chapterId);
        if (!ch) return { ok: false, error: "章节不存在" };
        if (!ch.timeline || !Array.isArray(ch.timeline.clips) || !ch.timeline.clips.length) {
          ch.timeline = core.syncTimelineFromShots(ch, lw.work, "upsert");
        }
        const rawStart = options.startSec !== undefined ? options.startSec : data.startSec;
        const rawEnd = options.endSec !== undefined ? options.endSec : data.endSec;
        const startSec = rawStart === undefined || rawStart === null || rawStart === "" ? NaN : Number(rawStart);
        const endSec = rawEnd === undefined || rawEnd === null || rawEnd === "" ? NaN : Number(rawEnd);
        const hasRange = (Number.isFinite(startSec) && startSec > 0) || (Number.isFinite(endSec) && endSec > 0);
        const renderTl = hasRange
          ? core.sliceTimelineRange(ch.timeline, Number.isFinite(startSec) ? startSec : 0, Number.isFinite(endSec) ? endSec : undefined)
          : ch.timeline;
        if (!renderTl.clips || !renderTl.clips.length) {
          return { ok: false, error: hasRange ? "所选时间范围内没有可导出的片段" : "时间轴为空，没有可导出的片段" };
        }
        const safeName = String(ch.title || "chapter").replace(/[^a-zA-Z0-9_\u4e00-\u9fa5-]/g, "_");
        const outPath = options.outputPath || path.join(lw.workDir, "exports", `${safeName}_${Date.now().toString(36)}.mp4`);
        const srtText = core.buildSrtFromTimeline(renderTl);
        const r = await media.renderTimeline({
          dataDir: getDataDir(),
          outputPath: outPath,
          timeline: renderTl,
          resolution: options.resolution || data.resolution || lw.work.look.resolution || "720p",
          srtText,
        });
        return r;
      }
      case "timeline_render_to_asset": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const ch = p.chapterId ? core.findChapter(lw.work, p.chapterId) : null;
        const scope = String(data.scope || options.scope || "chapter").toLowerCase() === "global" ? "global" : "chapter";
        if (scope === "chapter" && !ch) return { ok: false, error: "章节不存在" };
        const videoRole = String(data.videoRole || options.videoRole || "edited_cut").trim() || "edited_cut";
        const activateInChapter = data.activateInChapter !== false && options.activateInChapter !== false;
        const existingPath = String(data.existingPath || options.existingPath || "").trim();
        const resolution = options.resolution || data.resolution || (lw.work.look && lw.work.look.resolution) || "720p";
        const rawStart = options.startSec !== undefined ? options.startSec : data.startSec;
        const rawEnd = options.endSec !== undefined ? options.endSec : data.endSec;
        const startSec = rawStart === undefined || rawStart === null || rawStart === "" ? NaN : Number(rawStart);
        const endSec = rawEnd === undefined || rawEnd === null || rawEnd === "" ? NaN : Number(rawEnd);
        const hasRange = (Number.isFinite(startSec) && startSec > 0) || (Number.isFinite(endSec) && endSec > 0);
        const rawName = String(data.name || options.name || "").trim();
        const rawHandle = String(data.handle || options.handle || "").replace(/^@+/, "").trim();
        const description = String(data.description || options.description || "").trim();

        let srcPath = "";
        let durationSec = 0;
        let renderMeta = {};
        if (existingPath) {
          if (!fs.existsSync(existingPath)) return { ok: false, error: "指定的成片文件不存在：" + existingPath };
          srcPath = existingPath;
          try {
            const bins = media.resolveFfmpeg(getDataDir());
            if (bins) durationSec = Number(await media.probeDurationSec(bins, srcPath)) || 0;
          } catch (_) {}
          if (!(durationSec > 0)) durationSec = Number(data.durationSec || options.durationSec) || 0;
        } else {
          if (!ch) return { ok: false, error: "需要指定章节以渲染时间轴" };
          if (!ch.timeline || !Array.isArray(ch.timeline.clips) || !ch.timeline.clips.length) {
            ch.timeline = core.syncTimelineFromShots(ch, lw.work, "upsert");
          }
          if (!ch.timeline || !Array.isArray(ch.timeline.clips) || !ch.timeline.clips.length) {
            return { ok: false, error: "时间轴为空，没有可渲染的片段" };
          }
          const renderTl = hasRange
            ? core.sliceTimelineRange(ch.timeline, Number.isFinite(startSec) ? startSec : 0, Number.isFinite(endSec) ? endSec : undefined)
            : ch.timeline;
          if (!renderTl.clips || !renderTl.clips.length) {
            return { ok: false, error: "所选时间范围内没有可渲染的片段" };
          }
          const safeCh = String(ch.title || "chapter").replace(/[^a-zA-Z0-9_\u4e00-\u9fa5-]/g, "_");
          const outPath = options.outputPath || path.join(lw.workDir, "exports", `${safeCh}_cut_${Date.now().toString(36)}.mp4`);
          const r = await media.renderTimeline({
            dataDir: getDataDir(),
            outputPath: outPath,
            timeline: renderTl,
            resolution,
            srtText: "",
          });
          if (!r || !r.ok) return r || { ok: false, error: "成片渲染失败" };
          srcPath = r.path;
          durationSec = Number(r.durationSec) || 0;
          renderMeta = { width: r.width, height: r.height, fps: r.fps, bytes: r.bytes };
        }

        const existingAssets = []
          .concat(Array.isArray(lw.work.global && lw.work.global.assets) ? lw.work.global.assets : [])
          .concat(ch && Array.isArray(ch.assets) ? ch.assets : []);
        const usedHandles = new Set(existingAssets.map((a) => String((a && a.handle) || "").replace(/^@+/, "").trim().toLowerCase()).filter(Boolean));
        const usedNames = new Set(existingAssets.map((a) => String((a && a.name) || "").trim()).filter(Boolean));

        const baseName = rawName || `${(ch && ch.title) || lw.work.name || "成片"}_剪辑成片`;
        const baseHandle = (rawHandle || baseName).replace(/\s+/g, "_");
        let finalHandle = baseHandle;
        let hi = 2;
        while (usedHandles.has(finalHandle.toLowerCase())) {
          finalHandle = `${baseHandle}_${hi++}`;
        }
        let finalName = baseName;
        let ni = 2;
        while (usedNames.has(finalName)) {
          finalName = `${baseName}_${ni++}`;
        }

        const imp = media.importMediaFile({
          projectDir: lw.workDir,
          srcPath,
          category: scope === "global" ? "global_assets" : "chapter_assets",
          assetKind: "video",
          assetName: finalHandle,
          chapterIndex: ch ? ch.index : undefined,
          isChapter: scope === "chapter",
        });
        if (!imp || !imp.ok) return { ok: false, error: (imp && imp.error) || "导入剪辑成片到素材目录失败" };

        const rgEntry = {
          id: "rg_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 6),
          label: finalName,
          role: videoRole,
          path: imp.path,
          isPrimary: true,
        };
        const asset = core.createDefaultAsset({
          kind: "video",
          videoRole,
          name: finalName,
          handle: finalHandle,
          mediaPath: imp.path,
          durationSec: durationSec > 0 ? Number(durationSec.toFixed(3)) : 0,
          description: description || `由剪辑台渲染导入（${hasRange ? "选区片段" : "完整成片"}${durationSec > 0 ? `，${durationSec.toFixed(2)}s` : ""}）`,
          tags: ["剪辑成片"],
          refGallery: [rgEntry],
        });
        if (durationSec > 0) asset.durationSec = Number(durationSec.toFixed(3));

        if (scope === "global") {
          if (!Array.isArray(lw.work.global.assets)) lw.work.global.assets = [];
          lw.work.global.assets.push(asset);
          if (activateInChapter && ch) {
            if (!Array.isArray(ch.activatedGlobalAssetIds)) ch.activatedGlobalAssetIds = [];
            if (!ch.activatedGlobalAssetIds.includes(asset.id)) ch.activatedGlobalAssetIds.push(asset.id);
          }
        } else {
          if (!Array.isArray(ch.assets)) ch.assets = [];
          ch.assets.push(asset);
        }

        const sv = saveWork(lw.work, "timeline_render_to_asset");
        if (!sv.ok) return sv;
        return Object.assign(
          {
            ok: true,
            scope,
            chapterId: ch ? ch.id : "",
            asset,
            renderPath: srcPath,
            mediaPath: imp.path,
            durationSec,
          },
          renderMeta,
        );
      }
      /* ── 视频修复（持久化编辑配置 + fix 备选入库） ──────────────────────── */
      case "video_fix_get": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const qVideoPath = String(data.videoPath || options.videoPath || "").trim();
        const qShotId = p.shotId || data.shotId || "";
        const qTakeId = p.takeId || data.takeId || "";
        const qAssetId = p.assetId || data.assetId || "";
        const qChapterId = p.chapterId || data.chapterId || "";
        const qClipId = data.clipId || options.clipId || "";
        if (!qShotId && !qTakeId && !qAssetId && !qClipId && !qVideoPath) {
          return { ok: true, configs: lw.work.videoFixConfigs || {} };
        }
        const target = core.resolveVideoFixTarget(lw.work, {
          shotId: qShotId,
          takeId: qTakeId,
          assetId: qAssetId,
          chapterId: qChapterId,
          clipId: qClipId,
          videoPath: qVideoPath,
        });
        if (!target || !target.videoPath) return { ok: false, error: "找不到目标视频" };
        const rawCfg = (lw.work.videoFixConfigs && lw.work.videoFixConfigs[target.key]) || null;
        const config = core.normalizeVideoFixConfig(rawCfg, lw.work.look);
        let meta = { ok: false, width: 0, height: 0, fps: 0, durationSec: 0 };
        if (target.videoPath && fs.existsSync(target.videoPath)) {
          try {
            const bins = media && typeof media.resolveFfmpeg === "function" ? media.resolveFfmpeg(getDataDir()) : null;
            if (bins && typeof media.probeVideoMeta === "function") {
              meta = Object.assign(meta, await media.probeVideoMeta(bins, target.videoPath));
            } else if (bins && typeof media.probeDurationSec === "function") {
              const d = Number(await media.probeDurationSec(bins, target.videoPath)) || 0;
              meta.durationSec = d;
              meta.ok = d > 0;
            }
          } catch (_) {}
        }
        const resolutionTier = core.inferVideoResolutionTier(meta.width, meta.height);
        let versions = [];
        if (target.kind === "take" && target.shot) {
          versions = core.collectVideoVersionsForShot(target.shot, target.takeId);
        } else if (target.kind === "asset" && target.asset) {
          versions = core.collectVideoVersionsForAsset(target.asset);
        } else if (target.kind === "clip" && target.clip) {
          versions = core.collectVideoVersionsForClip(target.clip, target.chapter, lw.work);
        }
        return {
          ok: true,
          target: {
            kind: target.kind,
            key: target.key,
            scope: target.scope || "",
            chapterId: target.chapterId || "",
            chapterIndex: target.chapterIndex || 1,
            shotId: target.shotId || "",
            takeId: target.takeId || "",
            rootTakeId: target.rootTakeId || "",
            assetId: target.assetId || "",
            clipId: target.clipId || "",
            videoPath: target.videoPath,
            label: target.label || "",
          },
          hasSavedConfig: !!rawCfg,
          config,
          videoMeta: Object.assign({}, meta, { resolutionTier }),
          versions,
        };
      }
      case "video_fix_set": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const target = core.resolveVideoFixTarget(lw.work, {
          shotId: p.shotId || data.shotId || "",
          takeId: p.takeId || data.takeId || "",
          assetId: p.assetId || data.assetId || "",
          chapterId: p.chapterId || data.chapterId || "",
          clipId: data.clipId || options.clipId || "",
          videoPath: String(data.videoPath || options.videoPath || "").trim(),
        });
        if (!target || !target.videoPath) return { ok: false, error: "找不到目标视频" };
        if (!lw.work.videoFixConfigs || typeof lw.work.videoFixConfigs !== "object") lw.work.videoFixConfigs = {};
        if (data.clear === true) {
          delete lw.work.videoFixConfigs[target.key];
          const svDel = saveWork(lw.work, "video_fix_set");
          return svDel.ok ? { ok: true, cleared: true, target: { kind: target.kind, key: target.key, label: target.label, videoPath: target.videoPath } } : svDel;
        }
        const incoming = data.config && typeof data.config === "object" ? Object.assign({}, data.config) : Object.assign({}, data);
        delete incoming.videoPath;
        delete incoming.shotId;
        delete incoming.takeId;
        delete incoming.assetId;
        delete incoming.chapterId;
        delete incoming.clipId;
        delete incoming.clear;
        delete incoming.replace;
        delete incoming.config;
        delete incoming.saveConfig;
        delete incoming.resumeTaskId;
        delete incoming.startedAt;

        // Normalize refs: allow handle / name lookup when assetId is omitted
        if (Array.isArray(incoming.refs)) {
          const allAssets = []
            .concat((lw.work.global && Array.isArray(lw.work.global.assets) ? lw.work.global.assets : []).map((a) => ({ asset: a, source: "global" })))
            .concat(
              (Array.isArray(lw.work.chapters) ? lw.work.chapters : []).reduce(
                (acc, c) => acc.concat(((c && Array.isArray(c.assets)) ? c.assets : []).map((a) => ({ asset: a, source: "chapter" }))),
                [],
              ),
            );
          const findAssetByToken = (tok) => {
            const clean = String(tok || "").replace(/^@+/, "").trim().toLowerCase();
            if (!clean) return null;
            return allAssets.find(({ asset: a }) => a && (
              String(a.handle || "").replace(/^@+/, "").trim().toLowerCase() === clean ||
              String(a.name || "").trim().toLowerCase() === clean
            )) || null;
          };
          incoming.refs = incoming.refs
            .filter((r) => r && typeof r === "object")
            .map((r) => {
              let assetId = String(r.assetId || "").trim();
              let source = String(r.source || "").trim();
              let role = String(r.role || "").trim();
              let matched = assetId ? allAssets.find(({ asset: a }) => a && a.id === assetId) : null;
              if (!matched && (r.handle || r.name)) {
                matched = findAssetByToken(r.handle || r.name);
                if (matched) assetId = matched.asset.id;
              }
              if (matched) {
                if (!source) source = matched.source;
                if (!role) {
                  role = matched.asset.kind === "audio" ? "ref_audio" : matched.asset.kind === "video" ? "ref_video" : "ref_image";
                }
              }
              return {
                assetId,
                refId: String(r.refId || "").trim(),
                variant: String(r.variant || "").trim(),
                role: role || "ref_image",
                source: source || "global",
                path: r.path ? String(r.path).trim() : "",
              };
            })
            .filter((r) => r.assetId || r.path);
        }

        const prevCfg = (data.replace === true) ? {} : (lw.work.videoFixConfigs[target.key] || {});
        const merged = core.normalizeVideoFixConfig(Object.assign({}, prevCfg, incoming), lw.work.look);
        merged.updatedAt = core.nowIso();
        lw.work.videoFixConfigs[target.key] = merged;
        const sv = saveWork(lw.work, "video_fix_set");
        if (!sv.ok) return sv;
        return {
          ok: true,
          target: {
            kind: target.kind,
            key: target.key,
            scope: target.scope || "",
            chapterId: target.chapterId || "",
            shotId: target.shotId || "",
            takeId: target.takeId || "",
            assetId: target.assetId || "",
            clipId: target.clipId || "",
            videoPath: target.videoPath,
            label: target.label || "",
          },
          config: merged,
        };
      }
      case "video_fix_commit": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const target = core.resolveVideoFixTarget(lw.work, {
          shotId: p.shotId || data.shotId || "",
          takeId: p.takeId || data.takeId || "",
          assetId: p.assetId || data.assetId || "",
          chapterId: p.chapterId || data.chapterId || "",
          clipId: data.clipId || options.clipId || "",
          videoPath: String(data.videoPath || options.videoPath || "").trim(),
        });
        if (!target || !target.videoPath) return { ok: false, error: "找不到修复源视频目标" };
        const srcOut = String(data.path || "").trim();
        if (!srcOut || !fs.existsSync(srcOut)) return { ok: false, error: "生成的修复视频文件不存在：" + srcOut };

        let outMeta = { width: 0, height: 0, fps: 0, durationSec: 0 };
        try {
          const bins = media && typeof media.resolveFfmpeg === "function" ? media.resolveFfmpeg(getDataDir()) : null;
          if (bins && typeof media.probeVideoMeta === "function") {
            outMeta = Object.assign(outMeta, await media.probeVideoMeta(bins, srcOut));
          } else if (bins && typeof media.probeDurationSec === "function") {
            outMeta.durationSec = Number(await media.probeDurationSec(bins, srcOut)) || 0;
          }
        } catch (_) {}
        const durationSec = outMeta.durationSec > 0 ? outMeta.durationSec : (Number(data.durationSec) || 0);

        let impPath = srcOut;
        let label = "修复 (fix)";
        let suffix = "fix";
        let createdTake = null;
        let createdRefItem = null;
        let versions = [];

        if (target.kind === "take" && target.shot) {
          const ch = target.chapter;
          const sh = target.shot;
          const imp = media.importMediaFile({
            projectDir: lw.workDir,
            srcPath: srcOut,
            category: "takes",
            chapterIndex: ch ? (Number(ch.index) || 1) : 1,
            segCode: String(sh.code || sh.id),
            readableName: `${sh.code || sh.id}_fix`,
          });
          if (imp && imp.ok && imp.path) impPath = imp.path;
          if (!Array.isArray(sh.takes)) sh.takes = [];
          suffix = core.nextTakeSuffix(sh.takes, "fix");
          label = suffix === "fix" ? "修复 (fix)" : `修复 (${suffix})`;
          createdTake = core.normalizeTake(
            {
              id: core.uid("take"),
              kind: "video",
              path: impPath,
              url: String(data.url || ""),
              model: String(data.model || ""),
              durationSec: durationSec || sh.durationSec || 0,
              status: "candidate",
              stage: "fix",
              suffix,
              parentTakeId: target.rootTakeId || target.takeId || "",
              prompt: String(data.prompt || ""),
              negativePrompt: String(data.negativePrompt || ""),
              createdAt: core.nowIso(),
            },
            sh.takes.length,
          );
          sh.takes.push(createdTake);
          // Do NOT change shot.selectedTakeId or timeline — remains a fix candidate (备选)
          versions = core.collectVideoVersionsForShot(sh, sh.selectedTakeId);
        } else if (target.kind === "asset" && target.asset) {
          const ast = target.asset;
          const ch = target.chapter;
          const isCh = target.scope === "chapter";
          const safeAssetName = ast.handle || ast.name || "video";
          const imp = media.importMediaFile({
            projectDir: lw.workDir,
            srcPath: srcOut,
            category: isCh ? "chapter_assets" : "global_assets",
            assetKind: "video",
            assetName: safeAssetName,
            readableName: `${safeAssetName}_fix`,
            chapterIndex: ch ? (Number(ch.index) || 1) : undefined,
            isChapter: isCh,
          });
          if (imp && imp.ok && imp.path) impPath = imp.path;
          if (!Array.isArray(ast.refGallery)) ast.refGallery = [];
          // Ensure original asset.mediaPath stays in refGallery as primary
          if (ast.mediaPath && !ast.refGallery.some((g) => g && String(g.path || "").replace(/\\/g, "/").toLowerCase() === String(ast.mediaPath).replace(/\\/g, "/").toLowerCase())) {
            ast.refGallery.push({
              id: core.uid("ref"),
              path: ast.mediaPath,
              role: "original",
              label: "原版",
              isPrimary: true,
            });
          } else if (!ast.refGallery.some((g) => g && g.isPrimary && g.path)) {
            const firstOrig = ast.refGallery.find((g) => g && g.path);
            if (firstOrig) firstOrig.isPrimary = true;
          }
          const fixCount = ast.refGallery.filter((g) => g && (String(g.role || "").toLowerCase() === "fix" || /修复|\bfix\b/i.test(String(g.label || "")))).length;
          suffix = fixCount === 0 ? "fix" : `fix_${fixCount + 1}`;
          label = fixCount === 0 ? "修复 (fix)" : `修复 (${suffix})`;
          createdRefItem = {
            id: core.uid("rg_fix"),
            path: impPath,
            role: "fix",
            label,
            isPrimary: false,
            prompt: String(data.prompt || ""),
            negativePrompt: String(data.negativePrompt || ""),
            model: String(data.model || ""),
          };
          ast.refGallery.push(createdRefItem);
          ast.rev = (Number(ast.rev) || 1) + 1;
          core.syncAssetRefFields(ast);
          // Do NOT overwrite ast.mediaPath — original remains default, fix is a 备选
          versions = core.collectVideoVersionsForAsset(ast);
        } else if (target.kind === "clip" && target.clip) {
          const clip = target.clip;
          const ch = target.chapter;
          const imp = media.importMediaFile({
            projectDir: lw.workDir,
            srcPath: srcOut,
            category: "timeline",
            chapterIndex: ch ? (Number(ch.index) || 1) : 1,
            readableName: `${clip.label || "clip"}_fix`,
          });
          if (imp && imp.ok && imp.path) impPath = imp.path;
          if (!Array.isArray(clip.fixCandidates)) clip.fixCandidates = [];
          const fixCount = clip.fixCandidates.length;
          suffix = fixCount === 0 ? "fix" : `fix_${fixCount + 1}`;
          label = fixCount === 0 ? "修复 (fix)" : `修复 (${suffix})`;
          clip.fixCandidates.push({
            id: core.uid("fix"),
            path: impPath,
            label,
            suffix,
            prompt: String(data.prompt || ""),
            negativePrompt: String(data.negativePrompt || ""),
            model: String(data.model || ""),
            createdAt: core.nowIso(),
          });
          versions = core.collectVideoVersionsForClip(clip, ch, lw.work);
        } else {
          const imp = media.importMediaFile({
            projectDir: lw.workDir,
            srcPath: srcOut,
            category: "video_fixes",
            readableName: `${target.label || "video"}_fix`,
          });
          if (imp && imp.ok && imp.path) impPath = imp.path;
          versions = [
            { path: target.videoPath, label: "原版", isOriginal: true, isFix: false, isHd: false },
            { path: impPath, label: "修复 (fix)", isOriginal: false, isFix: true, isHd: false },
          ];
        }

        const sv = saveWork(lw.work, "video_fix_commit");
        if (!sv.ok) return sv;
        return {
          ok: true,
          target: {
            kind: target.kind,
            key: target.key,
            scope: target.scope || "",
            chapterId: target.chapterId || "",
            shotId: target.shotId || "",
            takeId: target.takeId || "",
            assetId: target.assetId || "",
            clipId: target.clipId || "",
            videoPath: target.videoPath,
            label: target.label || "",
          },
          path: impPath,
          label,
          suffix,
          durationSec,
          width: outMeta.width || 0,
          height: outMeta.height || 0,
          take: createdTake,
          refItem: createdRefItem,
          versions,
        };
      }
      /* ── 与 MTNode 素材库双向同步 / 跨作品引入 ──────────────────────────── */
      case "asset_library_list": {
        if (!assetLib) return { ok: false, error: "MTNode 素材库桥未就绪" };
        const res = await assetLib("scan", {});
        if (!res || !res.ok) return res || { ok: false, error: "扫描素材库失败" };
        const scan = res.scan || {};
        const filter = String(data.filter || "").trim().toLowerCase();
        const catFilter = String(data.category || "").trim().toLowerCase();
        const typeFilter = String(data.type || "").trim().toLowerCase();
        const limit = Math.max(1, Math.min(300, Number(data.limit) || 120));
        let assets = (Array.isArray(scan.assets) ? scan.assets : []).map((a) => {
          const items = (Array.isArray(a.items) ? a.items : []).map((it) => ({
            id: String(it.id || ""),
            title: String(it.title || ""),
            type: String(it.type || ""),
            bytes: Number(it.bytes) || 0,
            absPath: String(it.absPath || ""),
          }));
          const relParts = String(a.rel || "").split("/").filter(Boolean);
          const category = relParts.length > 1 ? relParts.slice(0, -1).join("/") : "";
          return {
            id: String(a.id || ""),
            rel: String(a.rel || ""),
            displayName: String(a.displayName || relParts[relParts.length - 1] || ""),
            desc: String(a.desc || ""),
            category,
            itemCount: items.length,
            items,
          };
        });
        if (filter) {
          assets = assets.filter((a) => `${a.displayName} ${a.desc} ${a.rel}`.toLowerCase().includes(filter));
        }
        if (catFilter) {
          assets = assets.filter((a) => a.category.toLowerCase().includes(catFilter));
        }
        if (typeFilter) {
          assets = assets.filter((a) => a.items.some((it) => it.type === typeFilter));
        }
        return {
          ok: true,
          root: res.root || "",
          categories: Array.isArray(scan.categories) ? scan.categories : [],
          total: assets.length,
          assets: assets.slice(0, limit),
        };
      }
      case "sync_to_asset_library": {
        if (!assetLib) return { ok: false, error: "MTNode 素材库桥未就绪" };
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const work = lw.work;
        const safeSeg = (s, fb) => String(s || fb || "untitled").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").replace(/\s+/g, " ").trim().slice(0, 60) || String(fb || "untitled");
        const kindLabelOf = (k) => (core.ASSET_KINDS.find((x) => x.id === k) || {}).label || String(k || "素材");
        const baseCat = String(data.baseCategory || `导演台作品/${safeSeg(work.name, work.id)}`).replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
        const includeGenerated = !!data.includeGenerated;
        const includePlaceholders = data.includePlaceholders !== false;
        const dryRun = data.dryRun === true;
        const pruneMissing = data.pruneMissing === true;
        const scopeFilter = String(data.scope || "all");
        const filterIds = Array.isArray(data.assetIds) && data.assetIds.length ? new Set(data.assetIds.map(String)) : null;
        const isFullWorkSync = scopeFilter === "all" && !filterIds;

        let entries = core.collectAllWorkAssets(work, { includeGenerated });
        if (scopeFilter === "global") entries = entries.filter((e) => e.scope === "global");
        else if (scopeFilter === "chapter") entries = entries.filter((e) => e.scope === "chapter" && (!p.chapterId || e.chapterId === p.chapterId));
        else if (scopeFilter === "generated") entries = entries.filter((e) => e.scope === "generated");
        if (filterIds) entries = entries.filter((e) => filterIds.has(e.asset.id));
        if (!includePlaceholders) entries = entries.filter((e) => !e.isPlaceholder);

        const scanned = await assetLib("scan", {});
        if (!scanned || !scanned.ok) return scanned || { ok: false, error: "读取 MTNode 素材库失败" };
        const libAssets = Array.isArray(scanned.scan && scanned.scan.assets) ? scanned.scan.assets : [];
        const libById = new Map(libAssets.map((a) => [String(a.id || ""), a]));
        const libByPath = new Map(libAssets.map((a) => [String(a.rel || "").toLowerCase(), a]));

        const buildFileCandidates = (ast) => {
          const fileCandidates = [];
          const seenSrc = new Set();
          const pushFile = (fp, title) => {
            if (!fp || !fs.existsSync(fp)) return;
            let st;
            try { st = fs.statSync(fp); } catch (_) { return; }
            if (!st.isFile()) return;
            const nk = String(fp).replace(/\\/g, "/").toLowerCase();
            if (seenSrc.has(nk)) return;
            seenSrc.add(nk);
            const ext = path.extname(fp).toLowerCase();
            const type = /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/i.test(ext)
              ? "image"
              : /\.(mp4|mov|webm|mkv|avi|m4v)$/i.test(ext)
                ? "video"
                : /\.(mp3|wav|ogg|flac|aac|m4a)$/i.test(ext)
                  ? "audio"
                  : "";
            if (!type) return;
            fileCandidates.push({ srcPath: fp, title: String(title || path.basename(fp, ext)), type, bytes: st.size });
          };
          if (Array.isArray(ast.refGallery)) {
            ast.refGallery.forEach((g) => {
              if (g && g.path) pushFile(g.path, g.label || g.role || path.basename(g.path));
            });
          }
          if (ast.mediaPath) {
            const primTitle = ast.kind === "audio" ? "主音频" : ast.kind === "video" ? "主视频" : "主图";
            pushFile(ast.mediaPath, primTitle);
          }
          if (ast.turnaround && typeof ast.turnaround === "object") {
            if (ast.turnaround.front) pushFile(ast.turnaround.front, "正视图");
            if (ast.turnaround.side) pushFile(ast.turnaround.side, "侧视图");
            if (ast.turnaround.back) pushFile(ast.turnaround.back, "背视图");
          }
          if (ast.audioProfile && typeof ast.audioProfile === "object") {
            if (ast.audioProfile.refAudioPath) pushFile(ast.audioProfile.refAudioPath, "标准参考音色");
            if (Array.isArray(ast.audioProfile.voiceEmotions)) {
              ast.audioProfile.voiceEmotions.forEach((em) => {
                if (em && em.path) pushFile(em.path, `情绪参考 · ${em.label || em.emotion || em.id || "情绪"}`);
              });
            }
          }
          return fileCandidates;
        };

        const resolvePlan = () => {
          const matchedLibIds = new Set();
          const toCreate = [];
          const toUpdate = [];
          const toDeleteItems = [];
          const plans = [];
          for (const ent of entries) {
            const ast = ent.asset;
            const kindLbl = ast.kind === "audio"
              ? `音频/${core.audioRoleInfo(core.audioRoleOfAsset(ast)).short}`
              : kindLabelOf(ast.kind);
            const chSeg = ent.scope === "global"
              ? "全局素材"
              : `第${String(ent.chapterIndex || 1).padStart(2, "0")}章 ${safeSeg(ent.chapterTitle, "章节")}`;
            const catRel = ent.scope === "generated"
              ? `${baseCat}/${chSeg}/生成产物`
              : `${baseCat}/${chSeg}/${kindLbl}`;
            const dispName = safeSeg(ast.name || ast.handle || "未命名素材");

            let libEntry = ast.libraryRef && ast.libraryRef.id ? libById.get(String(ast.libraryRef.id)) : null;
            if (!libEntry) {
              const guessRel = `${catRel}/${dispName}`.toLowerCase();
              libEntry = libByPath.get(guessRel) || null;
            }
            const fileCandidates = buildFileCandidates(ast);
            if (!libEntry) {
              toCreate.push({ assetId: ast.id, name: dispName, catRel, fileCount: fileCandidates.length });
            } else {
              matchedLibIds.add(String(libEntry.id));
              toUpdate.push({ assetId: ast.id, libraryId: String(libEntry.id), name: dispName, rel: String(libEntry.rel || ""), fileCount: fileCandidates.length });
              if (isFullWorkSync) {
                const existingItems = Array.isArray(libEntry.items) ? libEntry.items : [];
                const candKeySet = new Set(fileCandidates.map((fc) => `${fc.type}::${fc.title}::${fc.bytes}`));
                for (const it of existingItems) {
                  if (!it || (it.type !== "image" && it.type !== "video" && it.type !== "audio")) continue;
                  const itKey = `${it.type}::${String(it.title || "")}::${Number(it.bytes) || 0}`;
                  if (!candKeySet.has(itKey)) {
                    toDeleteItems.push({
                      libraryId: String(libEntry.id),
                      assetName: dispName,
                      itemId: String(it.id || ""),
                      title: String(it.title || it.file || "未命名文件"),
                      type: it.type,
                    });
                  }
                }
              }
            }
            plans.push({ ent, ast, kindLbl, catRel, dispName, libEntry, fileCandidates });
          }

          const toDeleteAssets = [];
          if (isFullWorkSync) {
            const basePrefix = `${baseCat}/`.toLowerCase();
            for (const la of libAssets) {
              if (!la || !la.id) continue;
              const relLow = String(la.rel || "").replace(/\\/g, "/").toLowerCase();
              if (!relLow.startsWith(basePrefix)) continue;
              if (matchedLibIds.has(String(la.id))) continue;
              toDeleteAssets.push({
                id: String(la.id),
                name: String(la.displayName || path.basename(String(la.rel || "")) || la.id),
                rel: String(la.rel || ""),
              });
            }
          }
          return { plans, toCreate, toUpdate, toDeleteAssets, toDeleteItems };
        };

        const plan = resolvePlan();
        if (dryRun) {
          return {
            ok: true,
            dryRun: true,
            root: scanned.root || "",
            baseCategory: baseCat,
            toCreate: plan.toCreate,
            toUpdate: plan.toUpdate,
            toDeleteAssets: plan.toDeleteAssets,
            toDeleteItems: plan.toDeleteItems,
            hasDeletions: plan.toDeleteAssets.length > 0 || plan.toDeleteItems.length > 0,
            total: entries.length,
          };
        }

        let created = 0;
        let updated = 0;
        let skipped = 0;
        let deletedAssets = 0;
        let deletedItems = 0;
        const syncedItems = [];
        const now = core.nowIso();

        const upsertTextItem = async (libId, existingItems, title, content) => {
          const text = String(content || "").trim();
          if (!text) return;
          const hit = (existingItems || []).find((it) => it && it.type === "text" && it.title === title);
          if (hit) {
            await assetLib("updateText", { id: libId, itemId: hit.id, content: text, title });
          } else {
            await assetLib("addItem", { id: libId, type: "text", title, content: text });
          }
        };

        for (const pl of plan.plans) {
          const { ent, ast, kindLbl, catRel, dispName, fileCandidates } = pl;
          let libEntry = pl.libEntry;
          const descText = [
            ast.description || ast.appearancePrompt || "",
            ent.refCodes && ent.refCodes.length ? `引用片段: ${ent.refCodes.join(", ")}` : "",
            ent.isPlaceholder ? "[占位待补图]" : "",
          ].filter(Boolean).join("\n").slice(0, 400);

          let isNew = false;
          if (!libEntry) {
            const mk = await assetLib("create", { catRel, displayName: dispName, desc: descText });
            if (!mk || !mk.ok || !mk.asset) { skipped++; continue; }
            libEntry = mk.asset;
            libById.set(String(libEntry.id), libEntry);
            libByPath.set(String(libEntry.rel || "").toLowerCase(), libEntry);
            created++;
            isNew = true;
          } else {
            await assetLib("updateMeta", { id: libEntry.id, displayName: dispName, desc: descText });
            updated++;
          }

          const existingItems = Array.isArray(libEntry.items) ? libEntry.items : [];
          // 同步结构化设定文本
          const specLines = [];
          if (ast.handle) specLines.push(`@引用名: @${ast.handle}`);
          if (ast.kind) specLines.push(`类型: ${kindLbl}`);
          if (ast.description) specLines.push(`描述: ${ast.description}`);
          if (Array.isArray(ast.spec)) {
            ast.spec.forEach((sp) => {
              if (sp && String(sp.value || "").trim()) specLines.push(`${sp.label || sp.key}: ${String(sp.value).trim()}`);
            });
          }
          if (ent.refCodes && ent.refCodes.length) specLines.push(`引用片段: ${ent.refCodes.join("、")}`);
          await upsertTextItem(libEntry.id, existingItems, "设定说明", specLines.join("\n"));

          // 同步模型提示词文本
          const ptBlocks = (Array.isArray(ast.promptTargets) ? ast.promptTargets : [])
            .filter((t) => t && String(t.prompt || "").trim())
            .map((t) => `## ${t.label || t.targetId}\n${t.prompt}${t.negativePrompt ? "\n负向：" + t.negativePrompt : ""}${t.params ? "\n参数：" + t.params : ""}`);
          if (ptBlocks.length) {
            await upsertTextItem(libEntry.id, existingItems, "模型提示词", ptBlocks.join("\n\n"));
          }

          for (const fc of fileCandidates) {
            const dup = existingItems.find((it) => it && it.type === fc.type && it.title === fc.title && Number(it.bytes) === fc.bytes);
            if (dup) continue;
            await assetLib("addItem", { id: libEntry.id, type: fc.type, title: fc.title, srcPath: fc.srcPath });
          }

          if (!ent.readOnly) {
            ast.libraryRef = { id: String(libEntry.id), rel: String(libEntry.rel || ""), syncedAt: now };
          }
          syncedItems.push({ assetId: ast.id, name: ast.name, scope: ent.scope, libraryId: libEntry.id, libraryRel: libEntry.rel, created: isNew, fileCount: fileCandidates.length });
        }

        if (pruneMissing && isFullWorkSync) {
          for (const di of plan.toDeleteItems) {
            const rm = await assetLib("removeItem", { id: di.libraryId, itemId: di.itemId });
            if (rm && rm.ok) deletedItems++;
          }
          for (const da of plan.toDeleteAssets) {
            const rm = await assetLib("deleteAsset", { id: da.id });
            if (rm && rm.ok) deletedAssets++;
          }
        }

        const sv = saveWork(work, act);
        if (!sv.ok) return sv;
        return {
          ok: true,
          root: scanned.root || "",
          baseCategory: baseCat,
          created,
          updated,
          skipped,
          deletedAssets,
          deletedItems,
          staleAssetsCount: plan.toDeleteAssets.length,
          staleItemsCount: plan.toDeleteItems.length,
          pruneMissing,
          total: syncedItems.length,
          items: syncedItems,
        };
      }
      case "import_from_asset_library": {
        if (!assetLib) return { ok: false, error: "MTNode 素材库桥未就绪" };
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const work = lw.work;
        const scope = data.scope === "chapter" && p.chapterId ? "chapter" : "global";
        const ch = scope === "chapter" ? core.findChapter(work, p.chapterId) : null;
        if (scope === "chapter" && !ch) return { ok: false, error: "目标章节不存在" };

        const wantIds = new Set(
          (Array.isArray(data.libraryAssetIds) ? data.libraryAssetIds : [])
            .concat(data.libraryAssetId ? [data.libraryAssetId] : [])
            .map((x) => String(x || "").trim())
            .filter(Boolean),
        );
        const wantRel = String(data.libraryRel || "").trim().toLowerCase();
        if (!wantIds.size && !wantRel) return { ok: false, error: "请提供 libraryAssetId、libraryAssetIds 或 libraryRel" };

        const scanned = await assetLib("scan", {});
        if (!scanned || !scanned.ok) return scanned || { ok: false, error: "读取 MTNode 素材库失败" };
        const allLib = Array.isArray(scanned.scan && scanned.scan.assets) ? scanned.scan.assets : [];
        const picked = allLib.filter((a) => wantIds.has(String(a.id || "")) || (wantRel && String(a.rel || "").toLowerCase() === wantRel));
        if (!picked.length) return { ok: false, error: "在 MTNode 素材库中找不到指定素材" };

        const inferKind = (libA) => {
          if (data.kind) return String(data.kind);
          const rel = String(libA.rel || "");
          if (/角色|character|人物/i.test(rel)) return "character";
          if (/场景|scene/i.test(rel)) return "scene";
          if (/道具|prop/i.test(rel)) return "prop";
          if (/风格|style/i.test(rel)) return "style";
          const items = Array.isArray(libA.items) ? libA.items : [];
          if (items.some((i) => i.type === "video") && !items.some((i) => i.type === "image")) return "video";
          if (items.some((i) => i.type === "audio") && !items.some((i) => i.type === "image")) return "audio";
          return "image";
        };

        const catDir = scope === "chapter" ? "chapter_assets" : "global_assets";
        const targetList = scope === "chapter" ? ch.assets : work.global.assets;
        const imported = [];
        const now = core.nowIso();

        for (const libA of picked) {
          const items = Array.isArray(libA.items) ? libA.items : [];
          let desc = String(libA.desc || "");
          const refGallery = [];
          let primaryPath = "";
          const inferredKind = inferKind(libA);
          const inferAudioRole = () => {
            if (data.audioRole) return String(data.audioRole);
            const hint = `${libA.rel || ""} ${libA.displayName || ""} ${desc}`.toLowerCase();
            if (/配乐|bgm|背景音乐|音乐|music|score|ost|song|suno|yue/.test(hint)) return "bgm";
            if (/音效|拟音|环境音|sfx|foley|ambience/.test(hint)) return "sfx";
            return "voice";
          };
          const catDir = inferredKind === "audio" ? "audio" : (scope === "chapter" ? "chapter_assets" : "global_assets");
          for (const it of items) {
            if (it.type === "text" && it.title === "设定说明") {
              try {
                const rd = await assetLib("readItem", { id: libA.id, itemId: it.id });
                if (rd && rd.ok && rd.text) desc = String(rd.text);
              } catch (_) {}
              continue;
            }
            if (!["image", "video", "audio"].includes(it.type) || !it.absPath || !fs.existsSync(it.absPath)) continue;
            const imp = media.importMediaFile({ projectDir: lw.workDir, srcPath: it.absPath, category: catDir });
            if (imp && imp.ok && imp.path) {
              if (!primaryPath) primaryPath = imp.path;
              if (it.type === "image" && inferredKind !== "audio" && inferredKind !== "video") {
                refGallery.push({
                  id: core.uid("rg"),
                  label: String(it.title || path.basename(imp.path, path.extname(imp.path))),
                  role: refGallery.length === 0 ? "concept" : "ref",
                  path: imp.path,
                  isPrimary: refGallery.length === 0,
                });
              } else if (it.type === "audio" && inferredKind === "audio") {
                refGallery.push({
                  id: core.uid("rg"),
                  label: String(it.title || path.basename(imp.path, path.extname(imp.path))),
                  role: refGallery.length === 0 ? "master" : "ref",
                  path: imp.path,
                  isPrimary: refGallery.length === 0,
                });
              } else if (it.type === "video" && inferredKind === "video") {
                refGallery.push({
                  id: core.uid("rg"),
                  label: String(it.title || path.basename(imp.path, path.extname(imp.path))),
                  role: refGallery.length === 0 ? "ref_clip" : "ref",
                  path: imp.path,
                  isPrimary: refGallery.length === 0,
                });
              }
            }
          }
          const ast = core.createDefaultAsset({
            kind: inferredKind,
            audioProfile: inferredKind === "audio" ? { role: inferAudioRole() } : undefined,
            name: String(data.name || libA.displayName || "导入素材"),
            handle: String(data.handle || libA.displayName || "导入素材").replace(/^@+/, ""),
            description: desc,
            appearancePrompt: desc,
            mediaPath: primaryPath,
            refGallery,
            libraryRef: { id: String(libA.id), rel: String(libA.rel || ""), syncedAt: now },
          });
          core.syncAssetRefFields(ast);
          targetList.push(ast);
          if (scope === "global" && data.activateInAllChapters !== false) {
            for (const c of work.chapters || []) {
              if (!Array.isArray(c.activatedGlobalAssetIds)) c.activatedGlobalAssetIds = [];
              if (!c.activatedGlobalAssetIds.includes(ast.id)) c.activatedGlobalAssetIds.push(ast.id);
            }
          }
          imported.push(ast);
        }

        const sv = saveWork(work, act);
        if (!sv.ok) return sv;
        return {
          ok: true,
          scope,
          chapterId: ch ? ch.id : "",
          count: imported.length,
          assets: imported,
        };
      }
      case "export_nle": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const ch = core.findChapter(lw.work, p.chapterId);
        if (!ch) return { ok: false, error: "章节不存在" };
        if (!ch.timeline || !Array.isArray(ch.timeline.clips) || !ch.timeline.clips.length) {
          ch.timeline = core.syncTimelineFromShots(ch, lw.work, "upsert");
        }
        const fmts = options.formats || { jianying: true, fcpxml: true, otio: true, edl: true, srt: true };
        const title = `${lw.work.name}_${ch.title}`;
        const includeLyrics = options.includeLyrics !== false && data.includeLyrics !== false;
        const includePrevizSketches = options.includePrevizSketches !== undefined
          ? options.includePrevizSketches
          : (data.includePrevizSketches !== undefined ? data.includePrevizSketches : "auto");
        const extraVideos = Array.isArray(options.extraVideos)
          ? options.extraVideos
          : (Array.isArray(data.extraVideos) ? data.extraVideos : []);
        const exportTl = typeof core.buildExportEnrichedTimeline === "function"
          ? core.buildExportEnrichedTimeline(ch.timeline, {
              chapter: ch,
              includePrevizSketches,
              extraVideos,
            })
          : ch.timeline;

        const files = {};
        if (fmts.srt !== false) files["subtitles.srt"] = core.buildSrtFromTimeline(exportTl, { includeLyrics });
        if (fmts.edl !== false) files["timeline.edl"] = core.buildEdlFromTimeline(exportTl, title);
        if (fmts.fcpxml !== false) files["timeline.fcpxml"] = core.buildFcpxmlFromTimeline(exportTl, title);
        if (fmts.otio !== false) files["timeline.otio"] = core.buildOtioFromTimeline(exportTl, title);

        const stems = (exportTl.clips || []).filter((c) => c && c.path).map((c) => ({ path: c.path, name: path.basename(c.path) }));
        const exportDir = options.exportDir || path.join(lw.workDir, "exports", "nle_" + Date.now().toString(36));
        const bundleRes = media.exportNleBundle({ exportDir, files, stemPaths: stems, copyStems: !!options.copyStems });
        if (!bundleRes || !bundleRes.ok) return bundleRes;

        let jyRes = null;
        let jyStats = null;
        if (fmts.jianying !== false) {
          const jyDraftName = String(options.draftName || data.draftName || title).trim();
          const jy = core.buildJianyingDraftFromTimeline(exportTl, title, {
            draftName: jyDraftName,
            includeLyrics,
            includeNotes: options.includeNotes !== false,
          });
          jyStats = jy.stats || null;
          const jyDir = path.join(bundleRes.exportDir, "jianying_draft");
          if (typeof media.materializeJianyingDraft === "function" && jy._contentObj && jy._metaObj) {
            jyRes = await media.materializeJianyingDraft({
              targetDir: jyDir,
              contentObj: jy._contentObj,
              metaObj: jy._metaObj,
              packedAssets: jy.packedAssets || [],
              dataDir: getDataDir(),
              installToJianying: !!(options.installToJianying || data.installToJianying),
              jianyingDraftRoot: options.jianyingDraftRoot || data.jianyingDraftRoot || "",
              draftName: jyDraftName,
            });
            if (!jyRes || !jyRes.ok) {
              return { ...bundleRes, ok: false, error: (jyRes && jyRes.error) || "生成剪映草稿包失败" };
            }
            bundleRes.written = (bundleRes.written || []).concat([
              path.join(jyDir, "draft_content.json"),
              path.join(jyDir, "draft_info.json"),
              path.join(jyDir, "draft_meta_info.json"),
            ]);
          } else {
            const jyFb = media.exportNleBundle({
              exportDir: jyDir,
              files: {
                "draft_content.json": jy.draft_content,
                "draft_info.json": jy.draft_info || jy.draft_content,
                "draft_meta_info.json": jy.draft_meta_info,
              },
              stemPaths: [],
              copyStems: false,
            });
            if (jyFb && jyFb.written) bundleRes.written = (bundleRes.written || []).concat(jyFb.written);
          }
        }

        return {
          ...bundleRes,
          fcpxmlPath: fmts.fcpxml !== false ? path.join(bundleRes.exportDir, "timeline.fcpxml") : "",
          srtPath: fmts.srt !== false ? path.join(bundleRes.exportDir, "subtitles.srt") : "",
          jianyingDraftDir: jyRes ? jyRes.jianyingDraftDir : (fmts.jianying !== false ? path.join(bundleRes.exportDir, "jianying_draft") : ""),
          jianyingInstalledDir: jyRes ? jyRes.jianyingInstalledDir : "",
          jianyingInstalledName: jyRes ? jyRes.jianyingInstalledName : "",
          jianyingRootRegistered: jyRes ? !!jyRes.jianyingRootRegistered : false,
          jianyingRootRegisterError: jyRes ? (jyRes.jianyingRootRegisterError || "") : "",
          jianyingMissingAssets: jyRes ? (jyRes.missingAssets || []) : [],
          jianyingStats: jyStats,
          jianyingPackedCount: jyRes ? jyRes.packedCount : 0,
          jianyingTotalBytes: jyRes ? jyRes.totalBytes : 0,
        };
      }
      case "export_raw_media": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const exportDirRaw = String(options.exportDir || data.exportDir || "").trim();
        if (!exportDirRaw) return { ok: false, error: "缺少目标导出文件夹 exportDir" };
        const exportDir = path.resolve(exportDirRaw);
        try {
          fs.mkdirSync(exportDir, { recursive: true });
        } catch (err) {
          return { ok: false, error: `创建导出目录失败：${(err && err.message) || err}` };
        }
        const splitByKind = !!(options.splitByKind !== undefined ? options.splitByKind : data.splitByKind);
        const prefixOrder = options.prefixOrder !== undefined
          ? !!options.prefixOrder
          : (data.prefixOrder !== undefined ? !!data.prefixOrder : true);
        const vidExtRe = /\.(mp4|mov|webm|mkv|avi|m4v)$/i;
        const audExtRe = /\.(mp3|wav|ogg|flac|aac|m4a)$/i;
        const inferKind = (fp, hint) => {
          const h = String(hint || "").trim().toLowerCase();
          if (h === "video" || h === "audio") return h;
          if (vidExtRe.test(fp)) return "video";
          if (audExtRe.test(fp)) return "audio";
          return "";
        };
        const rawItems = Array.isArray(options.items)
          ? options.items
          : (Array.isArray(data.items) ? data.items : null);
        const collected = [];
        if (rawItems) {
          for (const it of rawItems) {
            if (typeof it === "string") {
              const fp = String(it || "").trim();
              const k = inferKind(fp, "");
              if (fp && k) collected.push({ path: fp, kind: k, name: "" });
            } else if (it && typeof it === "object") {
              const fp = String(it.path || "").trim();
              const k = inferKind(fp, it.kind);
              if (fp && k) collected.push({ path: fp, kind: k, name: String(it.name || it.label || "").trim() });
            }
          }
        } else {
          const ch = p.chapterId ? core.findChapter(lw.work, p.chapterId) : null;
          if (ch) {
            const tlClips = (ch.timeline && Array.isArray(ch.timeline.clips)) ? ch.timeline.clips : [];
            for (const c of tlClips) {
              if (!c || !c.path) continue;
              const k = inferKind(c.path, c.kind);
              if (k) collected.push({ path: c.path, kind: k, name: String(c.label || "").trim() });
            }
            for (const sh of Array.isArray(ch.shots) ? ch.shots : []) {
              if (!sh) continue;
              const selTk = typeof core.selectedTakeOf === "function" ? core.selectedTakeOf(sh) : null;
              if (selTk && selTk.path) {
                const k = inferKind(selTk.path, selTk.kind);
                if (k) collected.push({ path: selTk.path, kind: k, name: `${sh.code || "shot"}${selTk.suffix ? "_" + selTk.suffix : ""}` });
              }
              if (sh.dialogue && sh.dialogue.audioPath) {
                collected.push({ path: sh.dialogue.audioPath, kind: "audio", name: `${sh.code || "shot"}_dialogue` });
              }
            }
          }
          const allAsts = typeof core.collectAllWorkAssets === "function"
            ? core.collectAllWorkAssets(lw.work, { includeGenerated: true })
            : [];
          for (const e of allAsts) {
            if (!e || !e.asset) continue;
            if (e.mediaDomain !== "video" && e.mediaDomain !== "audio") continue;
            const fp = (typeof core.assetThumbPathOf === "function" && core.assetThumbPathOf(e.asset)) || e.asset.mediaPath || "";
            if (!fp) continue;
            const k = inferKind(fp, e.mediaDomain);
            if (k) collected.push({ path: fp, kind: k, name: String(e.asset.name || "").trim() });
          }
        }

        const seenSrc = new Set();
        const usedDest = new Set();
        const exported = [];
        const skipped = [];
        let videoCount = 0;
        let audioCount = 0;
        const sanitize = (s) =>
          String(s || "")
            .replace(/[<>:"/\\|?*\x00-\x1f]+/g, "_")
            .replace(/\s+/g, "_")
            .replace(/_+/g, "_")
            .replace(/^[_\.]+|[_\.]+$/g, "")
            .slice(0, 72);

        let idx = 0;
        for (const item of collected) {
          const srcAbs = path.resolve(item.path);
          const srcKey = process.platform === "win32" ? srcAbs.toLowerCase() : srcAbs;
          if (seenSrc.has(srcKey)) continue;
          seenSrc.add(srcKey);
          let okFile = false;
          try { okFile = fs.existsSync(srcAbs) && fs.statSync(srcAbs).isFile(); } catch (_) {}
          if (!okFile) {
            skipped.push({ path: item.path, kind: item.kind, reason: "源文件不存在" });
            continue;
          }
          idx++;
          const ext = path.extname(srcAbs) || (item.kind === "video" ? ".mp4" : ".wav");
          const origStem = sanitize(path.basename(srcAbs, path.extname(srcAbs))) || "media";
          const niceStem = sanitize(item.name) || origStem;
          const baseStem = prefixOrder
            ? `${String(idx).padStart(2, "0")}_${niceStem}`
            : (niceStem || origStem);
          const subDir = splitByKind ? path.join(exportDir, item.kind) : exportDir;
          fs.mkdirSync(subDir, { recursive: true });
          let destPath = path.join(subDir, `${baseStem}${ext}`);
          let seq = 2;
          while (
            usedDest.has(process.platform === "win32" ? destPath.toLowerCase() : destPath) ||
            (fs.existsSync(destPath) && !usedDest.has(process.platform === "win32" ? destPath.toLowerCase() : destPath))
          ) {
            destPath = path.join(subDir, `${baseStem}_${String(seq).padStart(2, "0")}${ext}`);
            seq++;
            if (seq > 999) break;
          }
          const destKey = process.platform === "win32" ? destPath.toLowerCase() : destPath;
          usedDest.add(destKey);
          try {
            fs.copyFileSync(srcAbs, destPath);
            if (item.kind === "video") videoCount++;
            else audioCount++;
            exported.push({ srcPath: srcAbs, destPath, kind: item.kind, name: path.basename(destPath) });
          } catch (err) {
            skipped.push({ path: srcAbs, kind: item.kind, reason: (err && err.message) || String(err) });
          }
        }

        return {
          ok: true,
          exportDir,
          exported,
          exportedCount: exported.length,
          videoCount,
          audioCount,
          skipped,
        };
      }
      case "export_davinci_bundle": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const ch = p.chapterId ? core.findChapter(lw.work, p.chapterId) : (lw.work.chapters && lw.work.chapters[0]);
        if (!ch) return { ok: false, error: "章节不存在" };
        if (!ch.timeline || !Array.isArray(ch.timeline.clips) || !ch.timeline.clips.length) {
          ch.timeline = core.syncTimelineFromShots(ch, lw.work, "upsert");
        }
        const rawName = String(options.projectName || data.projectName || `${lw.work.name}_${ch.title}`).trim();
        const safeFolder = rawName.replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").replace(/\s+/g, "_").slice(0, 64) || "MTNode_DaVinci";
        const davinciDir = String(options.exportDir || data.exportDir || path.join(lw.workDir, "davinci", safeFolder));
        const includeAllTakes = options.includeAllTakes !== false && data.includeAllTakes !== false;
        const copyStems = !!(options.copyStems || data.copyStems);
        const bundle = core.buildDavinciImportBundleFiles({
          work: lw.work,
          chapter: ch,
          workDir: lw.workDir,
          projectName: rawName,
          davinciDir,
          includeAllTakes,
        });
        const allStemPaths = bundle.mediaInventory.videos
          .concat(bundle.mediaInventory.audios, bundle.mediaInventory.images, bundle.mediaInventory.originalsAndTakes)
          .map((fp) => ({ path: fp, name: path.basename(fp) }));
        const res = media.exportNleBundle({
          exportDir: davinciDir,
          files: bundle.files,
          stemPaths: allStemPaths,
          copyStems,
        });
        if (!res || !res.ok) return res || { ok: false, error: "导出达芬奇导入包失败" };
        return {
          ok: true,
          workId: lw.work.id,
          chapterId: ch.id,
          workDir: lw.workDir,
          davinciDir,
          projectName: bundle.projectName,
          drpPath: path.join(davinciDir, bundle.drpFileName),
          scriptPath: path.join(davinciDir, "import_to_resolve.py"),
          fcpxmlPath: path.join(davinciDir, "timeline.fcpxml"),
          otioPath: path.join(davinciDir, "timeline.otio"),
          srtPath: path.join(davinciDir, "subtitles.srt"),
          manifestPath: path.join(davinciDir, "manifest.json"),
          written: res.written || [],
          copied: res.copied || [],
          stats: bundle.stats,
          mediaInventory: bundle.mediaInventory,
        };
      }
      case "detach_clip_audio": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const ch = p.chapterId ? core.findChapter(lw.work, p.chapterId) : (lw.work.chapters && lw.work.chapters[0]);
        if (!ch) return { ok: false, error: "章节不存在" };
        if (!media || typeof media.extractAudioFromVideo !== "function") {
          return { ok: false, error: "音频分离能力未就绪" };
        }
        const tl = core.normalizeTimeline(ch.timeline, lw.work.look);
        const ids = Array.isArray(data.clipIds) && data.clipIds.length
          ? data.clipIds.map((x) => String(x || "")).filter(Boolean)
          : (data.clipId ? [String(data.clipId)] : []);
        if (!ids.length) return { ok: false, error: "缺少待分离的视频片段 clipId / clipIds" };

        const results = [];
        const errors = [];
        let curTl = tl;
        for (let i = 0; i < ids.length; i++) {
          const cid = ids[i];
          const clip = (curTl.clips || []).find((c) => c && c.id === cid);
          if (!clip) {
            errors.push({ clipId: cid, error: "视频片段不存在" });
            continue;
          }
          if (clip.kind !== "video" || !clip.path) {
            errors.push({ clipId: cid, error: "仅支持包含真实视频文件的片段分离音频" });
            continue;
          }
          const safeStem = path.basename(clip.path, path.extname(clip.path)).replace(/[^a-zA-Z0-9_\u4e00-\u9fa5-]/g, "_").slice(0, 48) || "clip";
          const outWav = path.join(lw.workDir, "media", "audio", `${safeStem}_audio_${Date.now().toString(36)}_${i}.wav`);
          const ex = await media.extractAudioFromVideo({
            dataDir: getDataDir(),
            videoPath: clip.path,
            outputPath: outWav,
          });
          if (!ex || !ex.ok) {
            const errObj = { clipId: cid, label: clip.label || cid, error: (ex && ex.error) || "音频分离失败", code: (ex && ex.code) || "" };
            if (ids.length === 1) return { ok: false, error: errObj.error, code: errObj.code };
            errors.push(errObj);
            continue;
          }
          const det = core.detachClipAudioOnTimeline(curTl, cid, {
            audioPath: ex.path,
            audioDurationSec: ex.durationSec,
            targetTrackId: data.targetTrackId,
            audioLabel: data.audioLabel,
          });
          if (!det || !det.ok) {
            errors.push({ clipId: cid, label: clip.label || cid, error: (det && det.error) || "写入分离音轨失败" });
            continue;
          }
          curTl = det.timeline;
          results.push({
            clipId: cid,
            audioClipId: det.audioClip.id,
            audioTrackId: det.audioClip.trackId,
            audioPath: ex.path,
            durationSec: ex.durationSec,
            createdTrack: det.createdTrack ? det.createdTrack.id : "",
          });
        }
        if (!results.length) {
          return { ok: false, error: (errors[0] && errors[0].error) || "未成功分离任何片段音频", errors };
        }
        ch.timeline = curTl;
        const sv = saveWork(lw.work, act);
        return sv.ok ? {
          ok: true,
          detachedCount: results.length,
          results,
          errors,
          timeline: ch.timeline,
        } : sv;
      }
      default:
        return { ok: false, error: "不支持的导演台动作：" + act, code: "E_UNKNOWN_ACTION" };
    }
  }

  return { execute };
}

module.exports = { createDirectorAgent };
