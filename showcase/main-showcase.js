"use strict";
/**
 * MTNode 展示区 — 主进程 IPC 宿主（showcase/main-showcase.js）。
 *
 * 职责：
 *   · 初始化 showcase-cache（落在 getDataDir()/showcase-cache）与 showcase-p2p-client；
 *   · 暴露 showcase:* IPC：目录/工作流发现、云端列表/详情/发布/编辑/删除/点赞/收藏、
 *     低清缩略图本地缓存、P2P 按需拉取 + 看过即做种、本地缓存容量/限速/守护种子管理；
 *   · 启动后若本机已有缓存或开启守护种子，5 秒后后台静默连接 P2P 追踪网络恢复做种。
 */

const fs = require("fs");
const path = require("path");
const { ipcMain, dialog, nativeImage } = require("electron");
const catalog = require("./showcase-catalog.js");
const { createShowcaseCache } = require("./showcase-cache.js");
const { createShowcaseP2pClient } = require("./showcase-p2p-client.js");

let inst = null;

function discoverComfyWorkflows() {
  const out = {};
  const loaders = [
    { kind: "video_gen", mod: "../h3/main-h3.js" },
    { kind: "flux3klein_gen", mod: "../flux3klein/main-flux3klein.js" },
    { kind: "qwenimage_gen", mod: "../qwenimage/main-qwenimage.js" },
    { kind: "krea2_gen", mod: "../krea2/main-krea2.js" },
    { kind: "mossimage_gen", mod: "../mossimage/main-mossimage.js" },
    { kind: "infinitetalk_gen", mod: "../infinitetalk/main-infinitetalk.js" },
  ];
  for (const item of loaders) {
    try {
      const m = require(item.mod);
      const lib = m && typeof m.workflowLibrary === "function" ? m.workflowLibrary() : null;
      const raw = lib && typeof lib.list === "function" ? lib.list({ force: false }) : null;
      const list = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.items) ? raw.items : []);
      if (list.length) {
        out[item.kind] = list
          .filter((wf) => wf && wf.id)
          .slice(0, 60)
          .map((wf) => ({
            key: String(wf.id).startsWith("builtin:") ? String(wf.id) : "comfy:" + String(wf.id),
            label: String(wf.title || wf.id),
            builtin: String(wf.id).startsWith("builtin:"),
            group: String(wf.group || "comfy"),
          }));
      }
    } catch {}
  }
  return out;
}

function registerShowcaseIpc(deps = {}) {
  const getDataDir = typeof deps.getDataDir === "function" ? deps.getDataDir : () => ".";
  const getMainWin = typeof deps.getMainWin === "function" ? deps.getMainWin : () => null;
  const getAuth = typeof deps.getAuth === "function" ? deps.getAuth : () => ({ serverUrl: "", token: "" });
  const storeRequest = typeof deps.storeRequest === "function" ? deps.storeRequest : null;
  const getP2pManager = typeof deps.getP2pManager === "function" ? deps.getP2pManager : () => null;
  const log = typeof deps.log === "function" ? deps.log : () => {};

  function sendToMain(channel, payload) {
    try {
      const win = getMainWin();
      if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
    } catch {}
  }

  const cache = createShowcaseCache({
    getDataDir,
    tryNativeImage: () => nativeImage,
  });
  cache.sweepTmp();

  const p2pClient = createShowcaseP2pClient({
    cache,
    getAuth,
    getP2pManager,
    log,
    onStatus: (st) => sendToMain("showcase:p2pStatus", st),
  });

  async function apiReq(method, apiPath, json) {
    if (!storeRequest) return { ok: false, status: 0, error: "storeRequest_unavailable" };
    return storeRequest({ method, path: apiPath, json });
  }

  ipcMain.handle("showcase:catalog", async () => {
    const discovered = discoverComfyWorkflows();
    return {
      ok: true,
      quotaPerCategory: catalog.USER_CATEGORY_QUOTA,
      categories: catalog.CATEGORIES,
      nodes: catalog.NODES,
      discoveredWorkflows: discovered,
    };
  });

  ipcMain.handle("showcase:list", async (_e, query = {}) => {
    const sp = new URLSearchParams();
    for (const k of ["category", "nodeKind", "workflowKey", "q", "tag", "authorId", "mine", "fav", "sort", "page", "pageSize"]) {
      if (query[k] !== undefined && query[k] !== null && query[k] !== "") {
        sp.set(k, String(query[k]));
      }
    }
    const qs = sp.toString();
    return apiReq("GET", "/api/showcase/items" + (qs ? "?" + qs : ""));
  });

  ipcMain.handle("showcase:facets", async () => apiReq("GET", "/api/showcase/facets"));
  ipcMain.handle("showcase:quota", async () => apiReq("GET", "/api/showcase/quota"));

  ipcMain.handle("showcase:get", async (_e, id) => {
    p2pClient.ensureConnected();
    return apiReq("GET", "/api/showcase/items/" + encodeURIComponent(String(id || "")));
  });

  ipcMain.handle("showcase:like", async (_e, id) => {
    return apiReq("POST", "/api/showcase/items/" + encodeURIComponent(String(id || "")) + "/like", {});
  });

  ipcMain.handle("showcase:favorite", async (_e, id) => {
    return apiReq("POST", "/api/showcase/items/" + encodeURIComponent(String(id || "")) + "/favorite", {});
  });

  ipcMain.handle("showcase:delete", async (_e, id) => {
    return apiReq("DELETE", "/api/showcase/items/" + encodeURIComponent(String(id || "")));
  });

  ipcMain.handle("showcase:create", async (_e, payload = {}) => {
    p2pClient.ensureConnected();
    const body = Object.assign({}, payload);
    const localPaths = Array.isArray(body._localFiles) ? body._localFiles : [];
    delete body._localFiles;

    // 把本地产物与参考素材加入持久缓存（pinned: true）并生成 bundle 清单
    const bundleFiles = Array.isArray(body.bundle && body.bundle.files) ? body.bundle.files.slice() : [];
    const committedHashes = [];
    for (const lf of localPaths) {
      if (!lf || !lf.path || !fs.existsSync(lf.path)) continue;
      const res = await cache.commitLocalFileToCache(lf.path, { pinned: true, origin: "upload" });
      committedHashes.push(res.sha256);
      if (!bundleFiles.some((x) => x.sha256 === res.sha256 && x.role === (lf.role || "output"))) {
        bundleFiles.push({
          role: lf.role === "ref" ? "ref" : "output",
          kind: res.kind,
          name: res.name,
          mime: res.mime,
          size: res.size,
          sha256: res.sha256,
        });
      }
      if (!body.thumbBase64 && lf.role !== "ref" && res.kind === "image") {
        const staged = await cache.stageLocalFile(lf.path, "output");
        if (staged && staged.thumbBase64) {
          body.thumbBase64 = staged.thumbBase64;
          body.thumbMime = staged.thumbMime;
        }
      }
    }
    body.bundle = { files: bundleFiles };
    if (body.nodeKind && body.params) {
      body.params = catalog.sanitizeNodeParams(body.nodeKind, body.params);
    }

    const res = await apiReq("POST", "/api/showcase/items", body);
    if (res && res.ok && committedHashes.length) {
      p2pClient.announceAdd(committedHashes);
    }
    return res;
  });

  ipcMain.handle("showcase:update", async (_e, { id, patch } = {}) => {
    const body = Object.assign({}, patch || {});
    if (body.nodeKind && body.params) {
      body.params = catalog.sanitizeNodeParams(body.nodeKind, body.params);
    }
    return apiReq("PATCH", "/api/showcase/items/" + encodeURIComponent(String(id || "")), body);
  });

  ipcMain.handle("showcase:thumbUrl", async (_e, { id, thumbUpdatedAt } = {}) => {
    const sid = String(id || "").trim();
    if (!sid) return { ok: false, path: "" };
    const cached = cache.getCachedThumbPath(sid);
    if (cached && !thumbUpdatedAt) {
      return { ok: true, path: cached };
    }
    if (cached && thumbUpdatedAt) {
      try {
        const st = fs.statSync(cached);
        if (st.mtimeMs >= Number(thumbUpdatedAt)) {
          return { ok: true, path: cached };
        }
      } catch {}
    }
    const r = await apiReq("GET", "/api/showcase/items/" + encodeURIComponent(sid) + "/thumb");
    if (r && r.ok && r.base64) {
      const ct = String(r.contentType || "").toLowerCase();
      const ext = ct.includes("png") ? ".png" : ct.includes("jpeg") || ct.includes("jpg") ? ".jpg" : ".webp";
      const buf = Buffer.from(r.base64, "base64");
      const saved = cache.saveThumbCache(sid, buf, ext);
      return { ok: true, path: saved };
    }
    return { ok: false, path: cached || "" };
  });

  ipcMain.handle("showcase:fetchFile", async (_e, fileMeta = {}) => {
    const sha256 = String(fileMeta.sha256 || "").trim().toLowerCase();
    return p2pClient.fetchBlob({
      sha256,
      size: Number(fileMeta.size) || 0,
      name: String(fileMeta.name || ""),
      mime: String(fileMeta.mime || ""),
      itemId: String(fileMeta.itemId || ""),
      onProgress: (got, total, extra) => {
        const ex = extra && typeof extra === "object" ? extra : {};
        sendToMain("showcase:transferProgress", {
          sha256,
          itemId: String(fileMeta.itemId || ""),
          got,
          total,
          activePeers: Number(ex.activePeers) || 0,
          speedBps: Number(ex.speedBps) || 0,
          resumedBytes: Number(ex.resumedBytes) || 0,
        });
      },
    });
  });

  ipcMain.handle("showcase:stageFiles", async (_e, entries = []) => {
    const out = [];
    for (const ent of Array.isArray(entries) ? entries : []) {
      if (!ent || !ent.path) continue;
      const r = await cache.stageLocalFile(ent.path, ent.role || "output");
      if (r && r.ok) out.push(r);
    }
    return { ok: true, files: out };
  });

  ipcMain.handle("showcase:pickFile", async (_e, optsPick = {}) => {
    const win = getMainWin();
    const kind = String(optsPick.kind || "all");
    const filters = [];
    if (kind === "image") filters.push({ name: "图像文件", extensions: ["png", "jpg", "jpeg", "webp", "gif", "bmp"] });
    else if (kind === "video") filters.push({ name: "视频文件", extensions: ["mp4", "webm", "mov", "mkv"] });
    else if (kind === "audio") filters.push({ name: "音频文件", extensions: ["wav", "mp3", "flac", "ogg", "m4a"] });
    else filters.push({ name: "媒体文件", extensions: ["png", "jpg", "jpeg", "webp", "mp4", "webm", "mov", "wav", "mp3", "flac"] });
    const res = await dialog.showOpenDialog(win || undefined, {
      properties: ["openFile"],
      filters,
    });
    if (res.canceled || !res.filePaths || !res.filePaths[0]) return { ok: false, canceled: true };
    const staged = await cache.stageLocalFile(res.filePaths[0], optsPick.role || "output");
    return staged;
  });

  ipcMain.handle("showcase:cacheStats", async () => {
    return Object.assign({ ok: true }, p2pClient.statusSnapshot(), cache.getStats());
  });

  ipcMain.handle("showcase:cacheSetConfig", async (_e, patch = {}) => {
    const res = cache.setConfig(patch);
    if (res.evicted && res.evicted.length) p2pClient.announceRemove(res.evicted);
    p2pClient.ensureConnected();
    p2pClient.sendHelloRefresh();
    return Object.assign({ ok: true }, p2pClient.statusSnapshot(), res.stats);
  });

  ipcMain.handle("showcase:cacheClear", async (_e, optsClear = {}) => {
    const res = cache.clearCache(optsClear);
    if (res.removed && res.removed.length) p2pClient.announceRemove(res.removed);
    return Object.assign({ ok: true }, p2pClient.statusSnapshot(), res.stats);
  });

  ipcMain.handle("showcase:cacheRemove", async (_e, { hashes } = {}) => {
    const arr = Array.isArray(hashes) ? hashes : (hashes ? [hashes] : []);
    const res = cache.removeBlobs(arr, { skipOwnUpload: true });
    if (res.removed && res.removed.length) {
      p2pClient.abortUploadsForHashes(res.removed);
      p2pClient.announceRemove(res.removed);
    }
    p2pClient.sendHelloRefresh();
    return Object.assign({ ok: true, removed: res.removed || [] }, p2pClient.statusSnapshot(), res.stats);
  });

  ipcMain.handle("showcase:p2pStatus", async () => {
    return Object.assign({ ok: true }, p2pClient.statusSnapshot());
  });

  ipcMain.handle("showcase:p2pConnect", async () => {
    p2pClient.ensureConnected();
    return Object.assign({ ok: true }, p2pClient.statusSnapshot());
  });

  // 应用启动 5 秒后按需后台静默恢复做种
  const bootTimer = setTimeout(() => {
    try { p2pClient.startIfNeeded(); } catch {}
  }, 5000);
  if (bootTimer.unref) bootTimer.unref();

  inst = {
    cache,
    p2pClient,
    shutdown() {
      clearTimeout(bootTimer);
      try { p2pClient.shutdown(); } catch {}
    },
  };
  return inst;
}

function shutdownShowcase() {
  if (inst) {
    inst.shutdown();
    inst = null;
  }
}

module.exports = {
  registerShowcaseIpc,
  shutdownShowcase,
};
