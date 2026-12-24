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

  function loadWork(workId) {
    const got = store.getProject(workId);
    if (!got || !got.ok) return { error: got && got.error ? got.error : "找不到作品", code: (got && got.code) || "E_NOT_FOUND" };
    return { work: core.normalizeWork(got.project), workDir: got.projectDir };
  }

  function saveWork(work, action) {
    const sv = store.saveProject(work);
    if (!sv || !sv.ok) return { ok: false, error: (sv && sv.error) || "保存作品失败" };
    notify(work.id, action);
    return { ok: true, work: sv.project || work, summary: sv.summary, staleShotIds: sv.staleShotIds || [], files: sv.files || null };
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
      const a = (work.global.assets || []).find((x) => x && x.id === (p.assetId || data.assetId));
      return a ? { entityType: "global_asset", entity: a, chapter: null } : { error: "找不到目标全局素材" };
    }
    if (et === "chapter_asset" || (!et && p.assetId && p.chapterId)) {
      const ch = core.findChapter(work, p.chapterId);
      if (!ch) return { error: "找不到目标章节" };
      const a = (ch.assets || []).find((x) => x && x.id === (p.assetId || data.assetId));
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

  async function execute(action, rawParams) {
    const act = String(action || "").trim();
    const p = rawParams && typeof rawParams === "object" ? rawParams : {};
    const data = p.data && typeof p.data === "object" ? p.data : {};
    const options = p.options && typeof p.options === "object" ? p.options : {};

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
        const work = core.createStarterWork(tpl, name, {
          aspectRatio: data.aspectRatio,
          fps: data.fps,
          resolution: data.resolution,
          stylePrompt: data.stylePrompt,
          negativePrompt: data.negativePrompt,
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
      case "sync_work_files": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const files = typeof store.projectWorkFiles === "function" ? store.projectWorkFiles(lw.work, lw.workDir) : null;
        let mirror = null;
        if (options.mirrorWorkspace !== false && typeof store.syncWorkspaceMirror === "function") {
          mirror = store.syncWorkspaceMirror(lw.work, lw.workDir);
        }
        return { ok: true, workId: lw.work.id, files, mirror };
      }
      case "update_work": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const w = lw.work;
        if (data.name !== undefined) w.name = String(data.name).trim() || w.name;
        if (data.logline !== undefined) w.logline = String(data.logline);
        if (data.workspaceDir !== undefined) w.workspaceDir = String(data.workspaceDir);
        if (data.look && typeof data.look === "object") w.look = Object.assign({}, w.look, data.look);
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
        const item = Object.assign({}, data, p.assetId ? { id: p.assetId } : {});
        if (item.importSrcPath && fs.existsSync(item.importSrcPath)) {
          const imp = media.importMediaFile({ projectDir: lw.workDir, srcPath: item.importSrcPath, category: "global_assets" });
          if (imp.ok) {
            if (/\.(png|jpe?g|webp|bmp|gif)$/i.test(imp.path)) {
              item.mediaPath = imp.path;
              if (!item.turnaround || !item.turnaround.front) item.turnaround = Object.assign({ front: imp.path, side: "", back: "" }, item.turnaround || {});
            } else {
              item.mediaPath = imp.path;
            }
          }
          delete item.importSrcPath;
        }
        const addRefs = Array.isArray(item.addRefs) ? item.addRefs : null;
        const removeRefPaths = Array.isArray(item.removeRefPaths) ? item.removeRefPaths : null;
        delete item.addRefs;
        delete item.removeRefPaths;
        const existingGlobal = lw.work.global.assets.find((x) => x && ((item.id && x.id === item.id) || (!item.id && item.name && x.name === item.name))) || null;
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
        const res = upsertByIdOrKey(lw.work.global.assets, item, core.createDefaultAsset, (x, it) => !it.id && it.name && x.name === it.name);
        if (addRefs || removeRefPaths) {
          let gal = core.normalizeRefGallery(res.item.refGallery, res.item.refImages, res.item.turnaround, res.item.mediaPath, res.item.kind);
          if (addRefs) {
            for (const rf of addRefs) {
              if (!rf || !rf.path) continue;
              const normP = String(rf.path).replace(/\\/g, "/").toLowerCase();
              const hit = gal.find((g) => g.path.replace(/\\/g, "/").toLowerCase() === normP);
              if (hit) {
                if (rf.label !== undefined) hit.label = String(rf.label);
                if (rf.role !== undefined) hit.role = String(rf.role);
                if (rf.isPrimary) { gal.forEach((g) => { g.isPrimary = false; }); hit.isPrimary = true; }
              } else {
                if (rf.isPrimary) gal.forEach((g) => { g.isPrimary = false; });
                const defR = res.item.kind === "audio" ? "master" : res.item.kind === "video" ? "ref_clip" : "ref";
                gal.push({ id: core.uid("rg"), label: String(rf.label || path.basename(rf.path).replace(/\.[^.]+$/, "")), role: String(rf.role || defR), path: String(rf.path), isPrimary: !!rf.isPrimary });
              }
            }
          }
          if (removeRefPaths && removeRefPaths.length) {
            const rm = new Set(removeRefPaths.map((x) => String(x).replace(/\\/g, "/").toLowerCase()));
            const isRm = (pStr) => !!pStr && rm.has(String(pStr).replace(/\\/g, "/").toLowerCase());
            gal = gal.filter((g) => !isRm(g.path));
            if (res.item.kind !== "audio" && res.item.kind !== "video") {
              res.item.refImages = gal.map((g) => g.path);
            }
            if (isRm(res.item.mediaPath)) res.item.mediaPath = "";
            if (res.item.turnaround && typeof res.item.turnaround === "object") {
              if (isRm(res.item.turnaround.front)) res.item.turnaround.front = "";
              if (isRm(res.item.turnaround.side)) res.item.turnaround.side = "";
              if (isRm(res.item.turnaround.back)) res.item.turnaround.back = "";
            }
          }
          res.item.refGallery = gal;
          core.syncAssetRefFields(res.item);
        }
        if (options.activateInChapters) {
          for (const ch of lw.work.chapters) {
            if (!ch.activatedGlobalAssetIds.includes(res.item.id)) ch.activatedGlobalAssetIds.push(res.item.id);
          }
        }
        const sv = saveWork(lw.work, act);
        if (!sv.ok) return sv;
        return { ok: true, asset: res.item, created: res.created, isPlaceholder: core.isAssetPlaceholder(res.item), staleShotIds: sv.staleShotIds };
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
        const ch = core.createDefaultChapter(data.index || nextIdx, data.title || `第 ${nextIdx} 章`, {
          summary: data.summary || "",
          scriptText: data.scriptText || "",
          targetDurationSec: data.targetDurationSec || 60,
          look: lw.work.look,
          activatedGlobalDocIds: activateAll ? lw.work.global.docs.map((d) => d.id) : data.activatedGlobalDocIds || [],
          activatedGlobalAssetIds: activateAll ? lw.work.global.assets.map((a) => a.id) : data.activatedGlobalAssetIds || [],
        });
        lw.work.chapters.push(ch);
        const sv = saveWork(lw.work, act);
        return sv.ok ? { ok: true, chapter: ch } : sv;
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
        const item = Object.assign({}, data, p.assetId ? { id: p.assetId } : {});
        if (item.importSrcPath && fs.existsSync(item.importSrcPath)) {
          const imp = media.importMediaFile({ projectDir: lw.workDir, srcPath: item.importSrcPath, category: "chapter_assets" });
          if (imp.ok) item.mediaPath = imp.path;
          delete item.importSrcPath;
        }
        const addRefs = Array.isArray(item.addRefs) ? item.addRefs : null;
        const removeRefPaths = Array.isArray(item.removeRefPaths) ? item.removeRefPaths : null;
        delete item.addRefs;
        delete item.removeRefPaths;
        const existingCh = (ch.assets || []).find((x) => x && ((item.id && x.id === item.id) || (!item.id && item.name && x.name === item.name))) || null;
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
        const res = upsertByIdOrKey(ch.assets, item, core.createDefaultAsset, (x, it) => !it.id && it.name && x.name === it.name);
        if (addRefs || removeRefPaths) {
          let gal = core.normalizeRefGallery(res.item.refGallery, res.item.refImages, res.item.turnaround, res.item.mediaPath, res.item.kind);
          if (addRefs) {
            for (const rf of addRefs) {
              if (!rf || !rf.path) continue;
              const normP = String(rf.path).replace(/\\/g, "/").toLowerCase();
              const hit = gal.find((g) => g.path.replace(/\\/g, "/").toLowerCase() === normP);
              if (hit) {
                if (rf.label !== undefined) hit.label = String(rf.label);
                if (rf.role !== undefined) hit.role = String(rf.role);
                if (rf.isPrimary) { gal.forEach((g) => { g.isPrimary = false; }); hit.isPrimary = true; }
              } else {
                if (rf.isPrimary) gal.forEach((g) => { g.isPrimary = false; });
                const defR = res.item.kind === "audio" ? "master" : res.item.kind === "video" ? "ref_clip" : "ref";
                gal.push({ id: core.uid("rg"), label: String(rf.label || path.basename(rf.path).replace(/\.[^.]+$/, "")), role: String(rf.role || defR), path: String(rf.path), isPrimary: !!rf.isPrimary });
              }
            }
          }
          if (removeRefPaths && removeRefPaths.length) {
            const rm = new Set(removeRefPaths.map((x) => String(x).replace(/\\/g, "/").toLowerCase()));
            const isRm = (pStr) => !!pStr && rm.has(String(pStr).replace(/\\/g, "/").toLowerCase());
            gal = gal.filter((g) => !isRm(g.path));
            if (res.item.kind !== "audio" && res.item.kind !== "video") {
              res.item.refImages = gal.map((g) => g.path);
            }
            if (isRm(res.item.mediaPath)) res.item.mediaPath = "";
            if (res.item.turnaround && typeof res.item.turnaround === "object") {
              if (isRm(res.item.turnaround.front)) res.item.turnaround.front = "";
              if (isRm(res.item.turnaround.side)) res.item.turnaround.side = "";
              if (isRm(res.item.turnaround.back)) res.item.turnaround.back = "";
            }
          }
          res.item.refGallery = gal;
          core.syncAssetRefFields(res.item);
        }
        const sv = saveWork(lw.work, act);
        return sv.ok ? { ok: true, asset: res.item, created: res.created, isPlaceholder: core.isAssetPlaceholder(res.item), staleShotIds: sv.staleShotIds } : sv;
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
        return sv.ok
          ? { ok: true, activatedGlobalDocIds: ch.activatedGlobalDocIds, activatedGlobalAssetIds: ch.activatedGlobalAssetIds }
          : sv;
      }
      case "chapter_effective_context": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const ch = core.findChapter(lw.work, p.chapterId);
        if (!ch) return { ok: false, error: "章节不存在" };
        return {
          ok: true,
          chapterId: ch.id,
          docs: core.getChapterEffectiveDocs(lw.work, ch),
          assets: core.getChapterEffectiveAssets(lw.work, ch),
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

      /* ── 分镜 / 校验 / 引用 / Take ───────────────────────────────────── */
      case "shot_upsert": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const ch = core.findChapter(lw.work, p.chapterId);
        if (!ch) return { ok: false, error: "章节不存在" };
        const item = Object.assign({}, data, p.shotId ? { id: p.shotId } : {});
        const idx = ch.shots.findIndex((s) => s && (item.id && s.id === item.id ? true : !item.id && item.code && s.code === item.code));
        let shot;
        if (idx >= 0) {
          const prev = ch.shots[idx];
          shot = core.createEmptyShot(
            Object.assign({}, prev, item, {
              id: prev.id,
              videoNode: Object.assign({}, prev.videoNode, item.videoNode || {}),
              dialogue: Object.assign({}, prev.dialogue, item.dialogue || {}),
              continuity: Object.assign({}, prev.continuity, item.continuity || {}),
              takes: Array.isArray(item.takes) ? item.takes : prev.takes,
              refs: Array.isArray(item.refs) ? item.refs : prev.refs,
              subShots: Array.isArray(item.subShots) ? item.subShots : prev.subShots,
              previzStage: item.previzStage && typeof item.previzStage === "object" ? item.previzStage : prev.previzStage,
              spec: Array.isArray(item.spec) ? item.spec : prev.spec,
              promptTargets: Array.isArray(item.promptTargets) ? item.promptTargets : prev.promptTargets,
            }),
            lw.work.look,
          );
          ch.shots[idx] = shot;
        } else {
          shot = core.createEmptyShot(
            Object.assign({}, item, {
              code: item.code || "S" + String(ch.shots.length + 1).padStart(2, "0"),
              order: item.order || ch.shots.length + 1,
            }),
            lw.work.look,
          );
          ch.shots.push(shot);
        }
        const sv = saveWork(lw.work, act);
        const segReport = core.parsePromptSegments(shot.promptText, shot.durationSec, lw.work.look.fps);
        return sv.ok ? { ok: true, shot, promptValidation: segReport } : sv;
      }
      case "shot_batch_upsert": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const ch = core.findChapter(lw.work, p.chapterId);
        if (!ch) return { ok: false, error: "章节不存在" };
        const list = Array.isArray(p.ops) ? p.ops : Array.isArray(data.shots) ? data.shots : [];
        const savedShots = [];
        for (const raw of list) {
          if (!raw || typeof raw !== "object") continue;
          const idx = ch.shots.findIndex((s) => s && (raw.id && s.id === raw.id ? true : raw.code && s.code === raw.code));
          if (idx >= 0) {
            const prev = ch.shots[idx];
            ch.shots[idx] = core.createEmptyShot(
              Object.assign({}, prev, raw, {
                id: prev.id,
                videoNode: Object.assign({}, prev.videoNode, raw.videoNode || {}),
                dialogue: Object.assign({}, prev.dialogue, raw.dialogue || {}),
                takes: Array.isArray(raw.takes) ? raw.takes : prev.takes,
                refs: Array.isArray(raw.refs) ? raw.refs : prev.refs,
                subShots: Array.isArray(raw.subShots) ? raw.subShots : prev.subShots,
                previzStage: raw.previzStage && typeof raw.previzStage === "object" ? raw.previzStage : prev.previzStage,
                spec: Array.isArray(raw.spec) ? raw.spec : prev.spec,
                promptTargets: Array.isArray(raw.promptTargets) ? raw.promptTargets : prev.promptTargets,
              }),
              lw.work.look,
            );
            savedShots.push(ch.shots[idx]);
          } else {
            const created = core.createEmptyShot(
              Object.assign({}, raw, {
                code: raw.code || "S" + String(ch.shots.length + 1).padStart(2, "0"),
                order: raw.order || ch.shots.length + 1,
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
          ent.spec = core.normalizeSpecList(data.spec);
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
        let paramsVal = data.params !== undefined ? String(data.params) : undefined;

        const idx = targets.findIndex((t) => t.targetId === targetId || (data.id && t.id === data.id));
        let item;
        if (idx >= 0) {
          item = Object.assign({}, targets[idx], {
            targetId,
            label,
            category,
            prompt: promptVal !== undefined ? promptVal : targets[idx].prompt,
            negativePrompt: negVal !== undefined ? negVal : targets[idx].negativePrompt,
            params: paramsVal !== undefined ? paramsVal : targets[idx].params,
            source: String(data.source || targets[idx].source || "agent"),
            updatedAt: core.nowIso(),
          });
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
        const sv = saveWork(lw.work, act);
        return sv.ok ? { ok: true, entityType: res.entityType, target: item, promptTargets: targets } : sv;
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
        found.shot.refs = nextRefs
          .filter((r) => r && r.assetId && effMap.has(r.assetId))
          .map((r) => {
            const a = effMap.get(r.assetId);
            return { assetId: a.id, source: r.source || a._source || "global", role: r.role || core.defaultRefRoleForAsset(a), variant: r.variant || "" };
          });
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
        return {
          ok: true,
          shotId: sh.id,
          code: sh.code,
          format: compiled.dialect,
          segments,
          resolvedAssets: compiled.resolvedAssets,
          unresolvedHandles: compiled.unresolvedHandles,
          activeIronRules: compiled.activeIronRules,
          tokensCount: core.tokenizeStructuredPrompt(promptText, effAssets, sh).length,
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
          : stage === "upscaled" ? "2x" : stage === "interpolated" ? "interp" : stage === "upscaled_interp" ? "2x_interp" : stage === "alt" ? "alt" : "";
        const suffix = String(data.suffix || "").trim() || core.nextTakeSuffix(sh.takes, autoBase);
        const take = core.normalizeTake(
          Object.assign(
            {
              id: data.id || core.uid("take"),
              kind: data.kind || "video",
              path: String(data.path || ""),
              url: String(data.url || ""),
              model: String(data.model || ""),
              durationSec: Number(data.durationSec) || sh.durationSec,
              status: data.select !== false ? "selected" : "candidate",
              createdAt: core.nowIso(),
            },
            data,
            { stage, suffix },
          ),
          sh.takes.length,
        );
        sh.takes.push(take);
        if (data.select !== false) {
          sh.selectedTakeId = take.id;
          sh.takes.forEach((t) => { t.status = t.id === take.id ? "selected" : "candidate"; });
          sh.status = data.status || "review";
          sh.stale = false;
        }
        const sv = saveWork(lw.work, act);
        return sv.ok ? { ok: true, take, selectedTakeId: sh.selectedTakeId } : sv;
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
        const sv = saveWork(lw.work, act);
        return sv.ok ? { ok: true, selectedTakeId: sh.selectedTakeId } : sv;
      }

      /* ── 时间轴与导出 ────────────────────────────────────────────────── */
      case "timeline_get": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const ch = core.findChapter(lw.work, p.chapterId);
        if (!ch) return { ok: false, error: "章节不存在" };
        return { ok: true, timeline: ch.timeline, durationSec: core.timelineDurationSec(ch.timeline) };
      }
      case "timeline_sync_shots": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const ch = core.findChapter(lw.work, p.chapterId);
        if (!ch) return { ok: false, error: "章节不存在" };
        ch.timeline = core.syncTimelineFromShots(ch, lw.work, options.mode || data.mode || "replace");
        const sv = saveWork(lw.work, act);
        return sv.ok ? { ok: true, clipCount: ch.timeline.clips.length, durationSec: core.timelineDurationSec(ch.timeline), timeline: ch.timeline } : sv;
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
          const r = core.applyTimelineOp(tl, op);
          if (!r.ok) return { ok: false, error: r.error, failedOp: op };
          tl = r.timeline;
          results.push({ type: op.type || op.op, ok: true, clipId: (r.clip && r.clip.id) || (r.left && r.left.id) || "", rightClipId: (r.right && r.right.id) || "" });
        }
        ch.timeline = tl;
        const sv = saveWork(lw.work, act);
        return sv.ok ? { ok: true, results, durationSec: core.timelineDurationSec(tl), timeline: tl } : sv;
      }
      case "extract_last_frame": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const found = p.shotId ? core.findShot(lw.work, p.shotId) : null;
        const videoPath = data.videoPath || (found && core.selectedTakeOf(found.shot) && core.selectedTakeOf(found.shot).path) || "";
        if (!videoPath) return { ok: false, error: "缺少视频文件路径" };
        const out = path.join(lw.workDir, "media", "frames", "tail_" + Date.now().toString(36) + ".png");
        const r = await media.extractLastFrame({ dataDir: getDataDir(), videoPath, outputPath: out });
        if (r.ok && data.applyToNextShotId) {
          const nextFound = core.findShot(lw.work, data.applyToNextShotId);
          if (nextFound) {
            nextFound.shot.continuity = Object.assign({}, nextFound.shot.continuity, { mode: "prev_tail", startFramePath: r.path });
            saveWork(lw.work, act);
          }
        }
        return r;
      }
      case "render_final": {
        const lw = loadWork(p.workId);
        if (lw.error) return { ok: false, error: lw.error, code: lw.code };
        const ch = core.findChapter(lw.work, p.chapterId);
        if (!ch) return { ok: false, error: "章节不存在" };
        if (!ch.timeline || !Array.isArray(ch.timeline.clips) || !ch.timeline.clips.length) {
          ch.timeline = core.syncTimelineFromShots(ch, lw.work, "replace");
        }
        const safeName = String(ch.title || "chapter").replace(/[^a-zA-Z0-9_\u4e00-\u9fa5-]/g, "_");
        const outPath = options.outputPath || path.join(lw.workDir, "exports", `${safeName}_${Date.now().toString(36)}.mp4`);
        const srtText = core.buildSrtFromTimeline(ch.timeline);
        const r = await media.renderTimeline({
          dataDir: getDataDir(),
          outputPath: outPath,
          timeline: ch.timeline,
          resolution: options.resolution || lw.work.look.resolution || "720p",
          srtText,
        });
        return r;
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
        const scopeFilter = String(data.scope || "all");
        const filterIds = Array.isArray(data.assetIds) && data.assetIds.length ? new Set(data.assetIds.map(String)) : null;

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

        let created = 0;
        let updated = 0;
        let skipped = 0;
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

        for (const ent of entries) {
          const ast = ent.asset;
          const kindLbl = ast.kind === "audio"
            ? `音频/${core.audioRoleInfo(core.audioRoleOfAsset(ast)).short}`
            : kindLabelOf(ast.kind);
          const chSeg = ent.scope === "global"
            ? "全局素材"
            : `第${String(ent.chapterIndex || 1).padStart(2, "0")}幕 ${safeSeg(ent.chapterTitle, "章节")}`;
          const catRel = ent.scope === "generated"
            ? `${baseCat}/${chSeg}/生成产物`
            : `${baseCat}/${chSeg}/${kindLbl}`;
          const dispName = safeSeg(ast.name || ast.handle || "未命名素材");

          let libEntry = ast.libraryRef && ast.libraryRef.id ? libById.get(String(ast.libraryRef.id)) : null;
          if (!libEntry) {
            const guessRel = `${catRel}/${dispName}`.toLowerCase();
            libEntry = libByPath.get(guessRel) || null;
          }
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

          // 同步全部真实本地媒体文件（按 title + bytes 去重，幂等重同步不产生重复副本）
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

        const sv = saveWork(work, act);
        if (!sv.ok) return sv;
        return {
          ok: true,
          root: scanned.root || "",
          baseCategory: baseCat,
          created,
          updated,
          skipped,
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
          ch.timeline = core.syncTimelineFromShots(ch, lw.work, "replace");
        }
        const fmts = options.formats || { jianying: true, fcpxml: true, otio: true, edl: true, srt: true };
        const title = `${lw.work.name}_${ch.title}`;
        const files = {};
        if (fmts.srt !== false) files["subtitles.srt"] = core.buildSrtFromTimeline(ch.timeline);
        if (fmts.edl !== false) files["timeline.edl"] = core.buildEdlFromTimeline(ch.timeline, title);
        if (fmts.fcpxml !== false) files["timeline.fcpxml"] = core.buildFcpxmlFromTimeline(ch.timeline, title);
        if (fmts.otio !== false) files["timeline.otio"] = core.buildOtioFromTimeline(ch.timeline, title);
        if (fmts.jianying !== false) {
          const jy = core.buildJianyingDraftFromTimeline(ch.timeline, title);
          files["jianying_draft/draft_content.json"] = jy.draft_content;
          files["jianying_draft/draft_meta_info.json"] = jy.draft_meta_info;
        }
        const stems = (ch.timeline.clips || []).filter((c) => c && c.path).map((c) => ({ path: c.path, name: path.basename(c.path) }));
        const exportDir = options.exportDir || path.join(lw.workDir, "exports", "nle_" + Date.now().toString(36));
        return media.exportNleBundle({ exportDir, files, stemPaths: stems, copyStems: !!options.copyStems });
      }
      default:
        return { ok: false, error: "不支持的导演台动作：" + act, code: "E_UNKNOWN_ACTION" };
    }
  }

  return { execute };
}

module.exports = { createDirectorAgent };
