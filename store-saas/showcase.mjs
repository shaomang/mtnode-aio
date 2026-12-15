"use strict";
/**
 * MTNode 展示区 — 云端元信息与低清缩略图存储（store-saas/showcase.mjs）。
 *
 * 设计原则（热冷分离 + 零核心大文件上云）：
 *   · 元数据独立落盘 DATA_DIR/showcase/items.json（绝不写进 db.json）；
 *   · 低清缩略图落盘 DATA_DIR/showcase/thumbs/<id>.<ext>，单张严格 ≤ 512KB；
 *   · 核心高清产物与参考素材文件绝不保存在云端，仅保存内容摘要（sha256 / size / name / mime / role）供 P2P 互传；
 *   · 每人每大类（image/video/speech/music）限 100 条；管理员（ms2308）不限；
 *   · 编辑 / 删除仅限作品作者本人或管理员。
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const SHOWCASE_CATEGORIES = Object.freeze(["image", "video", "speech", "music"]);
const CATEGORY_SET = new Set(SHOWCASE_CATEGORIES);
export const SHOWCASE_QUOTA_PER_CATEGORY = 100;
export const SHOWCASE_MAX_THUMB_BYTES = 512 * 1024;

const EXT_BY_MIME = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/webp": "webp",
};

const MIME_BY_EXT = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
};

export function calcAuthorScore(stat) {
  const s = stat && typeof stat === "object" ? stat : {};
  const count = Math.max(0, Number(s.count) || 0);
  const likes = Math.max(0, Number(s.likes) || 0);
  const views = Math.max(0, Number(s.views) || 0);
  return Math.round((count * 10 + likes * 5 + views * 0.2) * 10) / 10;
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Allow-Methods": "GET,POST,PATCH,DELETE,OPTIONS",
  });
  res.end(body);
}

function sanitizeTags(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const x of raw) {
    const s = String(x || "").trim().slice(0, 32);
    if (!s || seen.has(s.toLowerCase())) continue;
    seen.add(s.toLowerCase());
    out.push(s);
    if (out.length >= 12) break;
  }
  return out;
}

function sanitizeBundle(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const rawFiles = Array.isArray(src.files) ? src.files : [];
  const files = [];
  for (const f of rawFiles.slice(0, 16)) {
    if (!f || typeof f !== "object") continue;
    const sha256 = String(f.sha256 || "").trim().toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(sha256)) continue;
    const role = f.role === "ref" ? "ref" : "output";
    const kind = ["image", "video", "audio", "file"].includes(String(f.kind || ""))
      ? String(f.kind)
      : "file";
    files.push({
      role,
      kind,
      name: String(f.name || "artifact").slice(0, 120),
      mime: String(f.mime || "application/octet-stream").slice(0, 80),
      size: Math.max(0, Number(f.size) || 0),
      sha256,
    });
  }
  return { files };
}

function parseThumbInput(thumbRaw, thumbMimeRaw) {
  if (!thumbRaw) return null;
  let b64 = String(thumbRaw).trim();
  let mime = String(thumbMimeRaw || "").trim().toLowerCase();
  const m = b64.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,(.+)$/i);
  if (m) {
    mime = m[1].toLowerCase();
    b64 = m[2];
  }
  if (!EXT_BY_MIME[mime]) {
    mime = "image/webp";
  }
  let buf;
  try {
    buf = Buffer.from(b64, "base64");
  } catch {
    return { error: "缩略图 Base64 格式无效" };
  }
  if (!buf || buf.length === 0) return null;
  if (buf.length > SHOWCASE_MAX_THUMB_BYTES) {
    return { error: `缩略图过大（上限 ${Math.round(SHOWCASE_MAX_THUMB_BYTES / 1024)} KB）` };
  }
  return { buf, mime, ext: EXT_BY_MIME[mime] || "webp" };
}

function isLocalPathString(v) {
  if (typeof v !== "string") return false;
  const s = v.trim();
  return /^[A-Za-z]:[\\/]/.test(s) || /^\\\\[^\\]/.test(s) || /^file:\/\//i.test(s);
}

function sanitizeParamsObj(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out = {};
  const deny = /(apikey|api_key|token|secret|password|auth|cookie|credential|filepath|localpath|savepath|outputpath|workspace)/i;
  let count = 0;
  for (const [k, v] of Object.entries(raw)) {
    if (count >= 64) break;
    if (!k || deny.test(k)) continue;
    if (typeof v === "number" && Number.isFinite(v)) {
      out[k] = v;
      count++;
    } else if (typeof v === "boolean") {
      out[k] = v;
      count++;
    } else if (typeof v === "string") {
      const s = v.trim();
      if (!s || isLocalPathString(s)) continue;
      out[k] = s.slice(0, 4000);
      count++;
    } else if (Array.isArray(v) && k === "loras") {
      out.loras = v.slice(0, 12);
      count++;
    } else if (v && typeof v === "object" && !Array.isArray(v) && k === "wfParams") {
      const wp = {};
      for (const [pk, pv] of Object.entries(v).slice(0, 40)) {
        if (deny.test(pk)) continue;
        if ((typeof pv === "number" && Number.isFinite(pv)) || typeof pv === "boolean") wp[pk] = pv;
        else if (typeof pv === "string" && pv.trim() && !isLocalPathString(pv)) wp[pk] = pv.trim().slice(0, 1000);
      }
      if (Object.keys(wp).length) {
        out.wfParams = wp;
        count++;
      }
    }
  }
  return out;
}

export function createShowcase(opts = {}) {
  const dataDir = String(opts.dataDir || ".");
  const rootDir = path.join(dataDir, "showcase");
  const itemsFile = path.join(rootDir, "items.json");
  const thumbsDir = path.join(rootDir, "thumbs");

  const isAdmin = typeof opts.isAdmin === "function" ? opts.isAdmin : () => false;
  const getSeederStats = typeof opts.getSeederStats === "function" ? opts.getSeederStats : () => ({ seederCount: 0, superSeederOnline: false });
  const getRatingSummary = typeof opts.getRatingSummary === "function" ? opts.getRatingSummary : () => ({ avg: 0, count: 0 });
  const getCommentCount = typeof opts.getCommentCount === "function" ? opts.getCommentCount : () => 0;
  const getTipsTotalYuan = typeof opts.getTipsTotalYuan === "function" ? opts.getTipsTotalYuan : () => 0;
  const nowFn = typeof opts.now === "function" ? opts.now : () => Date.now();

  let items = [];
  let dirty = false;

  function load() {
    try {
      if (fs.existsSync(itemsFile)) {
        const raw = JSON.parse(fs.readFileSync(itemsFile, "utf8"));
        if (Array.isArray(raw && raw.items)) items = raw.items;
        else if (Array.isArray(raw)) items = raw;
      }
    } catch {
      items = [];
    }
  }

  function save() {
    fs.mkdirSync(rootDir, { recursive: true });
    const tmp = itemsFile + ".tmp." + process.pid;
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, items }, null, 2), "utf8");
    fs.renameSync(tmp, itemsFile);
    dirty = false;
  }

  load();

  function getById(id) {
    const sid = String(id || "").trim();
    return items.find((x) => x && x.id === sid) || null;
  }

  function getAllItems() {
    return items;
  }

  function countsForUser(userId) {
    const counts = { image: 0, video: 0, speech: 0, music: 0 };
    const uid = String(userId || "");
    for (const it of items) {
      if (!it || String(it.authorId) !== uid) continue;
      if (CATEGORY_SET.has(it.category)) counts[it.category]++;
    }
    return counts;
  }

  function projectItem(it, viewer, includeBody = false) {
    const viewerId = viewer && viewer.id ? String(viewer.id) : "";
    const hashes = (it.bundle && Array.isArray(it.bundle.files) ? it.bundle.files : [])
      .map((f) => f && f.sha256)
      .filter(Boolean);
    const seed = getSeederStats(hashes);
    const likesArr = Array.isArray(it.likes) ? it.likes : [];
    const favsArr = Array.isArray(it.favorites) ? it.favorites : [];
    const canManage = !!(viewerId && (String(it.authorId) === viewerId || isAdmin(viewer)));
    const rating = getRatingSummary("showcase", it.id) || { avg: 0, count: 0 };
    const commentCount = Number(getCommentCount("showcase", it.id) || 0);
    const tipsTotalYuan = Number(getTipsTotalYuan("showcase", it.id) || 0);

    const out = {
      id: it.id,
      category: it.category,
      nodeKind: it.nodeKind,
      nodeLabel: it.nodeLabel || it.nodeKind,
      workflowKey: it.workflowKey || "",
      workflowLabel: it.workflowLabel || "",
      title: it.title,
      authorId: it.authorId,
      authorName: it.authorName || "",
      tags: Array.isArray(it.tags) ? it.tags : [],
      hasThumb: !!it.thumbFile,
      thumbUrl: it.thumbFile ? `/api/showcase/items/${encodeURIComponent(it.id)}/thumb` : "",
      thumbUpdatedAt: it.updatedAt || it.createdAt || 0,
      bundle: it.bundle || { files: [] },
      seederCount: Number(seed.seederCount) || 0,
      superSeederOnline: !!seed.superSeederOnline,
      likesCount: likesArr.length,
      favoritesCount: favsArr.length,
      liked: !!(viewerId && likesArr.includes(viewerId)),
      favorited: !!(viewerId && favsArr.includes(viewerId)),
      views: Number(it.views) || 0,
      rating,
      commentCount,
      tipsTotalYuan,
      canEdit: canManage,
      canDelete: canManage,
      createdAt: it.createdAt,
      updatedAt: it.updatedAt,
    };

    if (includeBody) {
      out.prompt = it.prompt || "";
      out.negativePrompt = it.negativePrompt || "";
      out.params = it.params || {};
      out.guideMd = it.guideMd || "";
      out.perHashSeeders = seed.perHash || [];
    } else {
      out.promptPreview = String(it.prompt || "").slice(0, 140);
    }
    return out;
  }

  function writeThumbFile(id, parsed) {
    if (!parsed || !parsed.buf) return "";
    fs.mkdirSync(thumbsDir, { recursive: true });
    // 删掉旧后缀缩略图
    for (const ext of ["png", "jpg", "jpeg", "webp"]) {
      const oldPath = path.join(thumbsDir, `${id}.${ext}`);
      try { if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath); } catch {}
    }
    const name = `${id}.${parsed.ext}`;
    const target = path.join(thumbsDir, name);
    fs.writeFileSync(target, parsed.buf);
    return name;
  }

  function deleteThumbFile(it) {
    if (!it || !it.thumbFile) return;
    const p = path.join(thumbsDir, path.basename(it.thumbFile));
    try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch {}
  }

  async function handleHttp({ req, res, p, method, user, url, readJsonBody }) {
    if (p !== "/api/showcase" && !p.startsWith("/api/showcase/")) return false;

    const jsonBody = typeof readJsonBody === "function"
      ? readJsonBody
      : async () => {
          const chunks = [];
          let total = 0;
          for await (const ch of req) {
            total += ch.length;
            if (total > 4 * 1024 * 1024) throw Object.assign(new Error("body_too_large"), { status: 413 });
            chunks.push(ch);
          }
          const raw = Buffer.concat(chunks).toString("utf8");
          return raw ? JSON.parse(raw) : {};
        };

    // GET /api/showcase/quota
    if (method === "GET" && p === "/api/showcase/quota") {
      if (!user) {
        sendJson(res, 401, { error: "请先登录", code: "AUTH_REQUIRED" });
        return true;
      }
      sendJson(res, 200, {
        ok: true,
        limit: SHOWCASE_QUOTA_PER_CATEGORY,
        unlimited: isAdmin(user),
        counts: countsForUser(user.id),
      });
      return true;
    }

    // GET /api/showcase/facets
    if (method === "GET" && p === "/api/showcase/facets") {
      const categories = { image: 0, video: 0, speech: 0, music: 0 };
      const nodes = {};
      const workflows = {}; // `${nodeKind}::${workflowKey}` -> { nodeKind, workflowKey, workflowLabel, count }
      const tagMap = new Map(); // lower -> { count, variants: Map<string, number> }
      const authorMap = new Map(); // authorId -> { authorId, authorName, count, likes, views, latestAt }
      for (const it of items) {
        if (!it) continue;
        if (CATEGORY_SET.has(it.category)) categories[it.category]++;
        const nk = String(it.nodeKind || "");
        if (nk) nodes[nk] = (nodes[nk] || 0) + 1;
        const wk = String(it.workflowKey || "");
        if (nk && wk) {
          const comp = nk + "::" + wk;
          if (!workflows[comp]) {
            workflows[comp] = {
              nodeKind: nk,
              workflowKey: wk,
              workflowLabel: it.workflowLabel || wk,
              count: 0,
            };
          }
          workflows[comp].count++;
        }
        if (Array.isArray(it.tags)) {
          for (const rawTag of it.tags) {
            const label = String(rawTag || "").trim();
            if (!label) continue;
            const key = label.toLowerCase();
            let entry = tagMap.get(key);
            if (!entry) {
              entry = { count: 0, variants: new Map() };
              tagMap.set(key, entry);
            }
            entry.count++;
            entry.variants.set(label, (entry.variants.get(label) || 0) + 1);
          }
        }
        const aid = String(it.authorId || "").trim();
        if (aid) {
          const aname = String(it.authorName || "").trim() || "匿名";
          const ts = Number(it.updatedAt) || Number(it.createdAt) || 0;
          let ae = authorMap.get(aid);
          if (!ae) {
            ae = { authorId: aid, authorName: aname, count: 0, likes: 0, views: 0, latestAt: ts };
            authorMap.set(aid, ae);
          } else if (ts >= ae.latestAt && aname) {
            ae.authorName = aname;
            ae.latestAt = ts;
          }
          ae.count++;
          ae.likes += Array.isArray(it.likes) ? it.likes.length : 0;
          ae.views += Math.max(0, Number(it.views) || 0);
        }
      }
      const tags = [];
      for (const entry of tagMap.values()) {
        let bestTag = "";
        let bestCount = -1;
        for (const [label, c] of entry.variants.entries()) {
          if (c > bestCount) {
            bestCount = c;
            bestTag = label;
          }
        }
        if (bestTag) tags.push({ tag: bestTag, count: entry.count });
      }
      tags.sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, "zh-Hans-CN"));

      const authors = [];
      for (const ae of authorMap.values()) {
        authors.push({
          authorId: ae.authorId,
          authorName: ae.authorName,
          count: ae.count,
          likes: ae.likes,
          views: ae.views,
          score: calcAuthorScore(ae),
        });
      }
      authors.sort((a, b) =>
        b.score - a.score ||
        b.likes - a.likes ||
        b.count - a.count ||
        b.views - a.views ||
        a.authorName.localeCompare(b.authorName, "zh-Hans-CN"),
      );

      sendJson(res, 200, {
        ok: true,
        total: items.length,
        categories,
        nodes,
        workflows: Object.values(workflows),
        tags,
        authors,
      });
      return true;
    }

    // GET /api/showcase/items
    if (method === "GET" && p === "/api/showcase/items") {
      const sp = url ? url.searchParams : new URL(req.url || "/", "http://local").searchParams;
      const category = String(sp.get("category") || "").trim();
      const nodeKind = String(sp.get("nodeKind") || "").trim();
      const workflowKey = String(sp.get("workflowKey") || "").trim();
      const q = String(sp.get("q") || "").trim().toLowerCase();
      const tag = String(sp.get("tag") || "").trim().toLowerCase();
      const authorId = String(sp.get("authorId") || "").trim();
      const mine = sp.get("mine") === "1";
      const fav = sp.get("fav") === "1";
      const sort = String(sp.get("sort") || "latest").trim();
      const page = Math.max(1, Number(sp.get("page")) || 1);
      const pageSize = Math.max(1, Math.min(60, Number(sp.get("pageSize")) || 24));
      const viewerId = user && user.id ? String(user.id) : "";

      let list = items.filter((it) => {
        if (!it) return false;
        if (category && it.category !== category) return false;
        if (nodeKind && it.nodeKind !== nodeKind) return false;
        if (workflowKey && it.workflowKey !== workflowKey) return false;
        if (authorId && String(it.authorId) !== authorId) return false;
        if (mine) {
          if (!viewerId || String(it.authorId) !== viewerId) return false;
        }
        if (fav) {
          if (!viewerId || !Array.isArray(it.favorites) || !it.favorites.includes(viewerId)) return false;
        }
        if (tag) {
          const tags = Array.isArray(it.tags) ? it.tags.map((t) => String(t).toLowerCase()) : [];
          if (!tags.includes(tag)) return false;
        }
        if (q) {
          const hay = [
            it.title,
            it.prompt,
            it.authorName,
            it.nodeLabel,
            it.workflowLabel,
            ...(Array.isArray(it.tags) ? it.tags : []),
          ]
            .filter(Boolean)
            .join(" ")
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      const projected = list.map((it) => projectItem(it, user, false));
      projected.sort((a, b) => {
        if (sort === "likes") return b.likesCount - a.likesCount || b.createdAt - a.createdAt;
        if (sort === "popular") return b.views - a.views || b.likesCount - a.likesCount || b.createdAt - a.createdAt;
        if (sort === "rating") return (b.rating?.avg || 0) - (a.rating?.avg || 0) || b.createdAt - a.createdAt;
        if (sort === "seeders") return b.seederCount - a.seederCount || b.createdAt - a.createdAt;
        return b.createdAt - a.createdAt;
      });

      const total = projected.length;
      const start = (page - 1) * pageSize;
      const sliced = projected.slice(start, start + pageSize);
      sendJson(res, 200, {
        ok: true,
        items: sliced,
        total,
        page,
        pageSize,
      });
      return true;
    }

    // POST /api/showcase/items
    if (method === "POST" && p === "/api/showcase/items") {
      if (!user) {
        sendJson(res, 401, { error: "请先登录后再上传展示区作品", code: "AUTH_REQUIRED" });
        return true;
      }
      const b = await jsonBody();
      const category = String(b.category || "").trim();
      if (!CATEGORY_SET.has(category)) {
        sendJson(res, 400, { error: "分类无效（仅支持 image / video / speech / music）", code: "INVALID_CATEGORY" });
        return true;
      }
      const nodeKind = String(b.nodeKind || "").trim();
      if (!nodeKind) {
        sendJson(res, 400, { error: "缺少节点类型", code: "INVALID_NODE" });
        return true;
      }
      const title = String(b.title || "").trim().slice(0, 120);
      if (!title) {
        sendJson(res, 400, { error: "请填写作品标题", code: "MISSING_TITLE" });
        return true;
      }

      // 配额校验：每用户每大类限 100 条；ms2308 / 管理员不限
      if (!isAdmin(user)) {
        const counts = countsForUser(user.id);
        if ((counts[category] || 0) >= SHOWCASE_QUOTA_PER_CATEGORY) {
          sendJson(res, 403, {
            error: `该分类发布数量已达上限（${SHOWCASE_QUOTA_PER_CATEGORY} 条）`,
            code: "SHOWCASE_QUOTA_EXCEEDED",
            limit: SHOWCASE_QUOTA_PER_CATEGORY,
            current: counts[category],
          });
          return true;
        }
      }

      const parsedThumb = parseThumbInput(b.thumbBase64, b.thumbMime);
      if (parsedThumb && parsedThumb.error) {
        sendJson(res, 400, { error: parsedThumb.error, code: "INVALID_THUMB" });
        return true;
      }

      const id = "sc_" + crypto.randomBytes(8).toString("hex");
      const ts = nowFn();
      const thumbFile = parsedThumb ? writeThumbFile(id, parsedThumb) : "";
      const item = {
        id,
        category,
        nodeKind,
        nodeLabel: String(b.nodeLabel || nodeKind).trim().slice(0, 80),
        workflowKey: String(b.workflowKey || "").trim().slice(0, 120),
        workflowLabel: String(b.workflowLabel || "").trim().slice(0, 120),
        title,
        prompt: String(b.prompt || "").slice(0, 16000),
        negativePrompt: String(b.negativePrompt || "").slice(0, 4000),
        params: sanitizeParamsObj(b.params),
        guideMd: String(b.guideMd || "").slice(0, 32000),
        tags: sanitizeTags(b.tags),
        thumbFile,
        bundle: sanitizeBundle(b.bundle),
        authorId: String(user.id),
        authorName: String(user.nickname || user.username || "MTNode 用户"),
        likes: [],
        favorites: [],
        views: 0,
        createdAt: ts,
        updatedAt: ts,
      };
      items.unshift(item);
      save();
      sendJson(res, 201, {
        ok: true,
        item: projectItem(item, user, true),
      });
      return true;
    }

    // 匹配 /api/showcase/items/:id(/action)
    const m = p.match(/^\/api\/showcase\/items\/([^/]+)(?:\/(thumb|like|favorite))?$/);
    if (!m) return false;
    const itemId = decodeURIComponent(m[1]);
    const action = m[2] || "";
    const item = getById(itemId);

    if (!item) {
      sendJson(res, 404, { error: "作品不存在", code: "NOT_FOUND" });
      return true;
    }

    // GET /api/showcase/items/:id/thumb
    if (method === "GET" && action === "thumb") {
      if (!item.thumbFile) {
        res.writeHead(404);
        res.end();
        return true;
      }
      const fp = path.join(thumbsDir, path.basename(item.thumbFile));
      if (!fs.existsSync(fp)) {
        res.writeHead(404);
        res.end();
        return true;
      }
      const ext = path.extname(fp).replace(".", "").toLowerCase();
      const mime = MIME_BY_EXT[ext] || "image/webp";
      const buf = fs.readFileSync(fp);
      res.writeHead(200, {
        "Content-Type": mime,
        "Content-Length": buf.length,
        "Cache-Control": "public, max-age=3600",
        "Access-Control-Allow-Origin": "*",
      });
      res.end(buf);
      return true;
    }

    // GET /api/showcase/items/:id
    if (method === "GET" && !action) {
      item.views = (Number(item.views) || 0) + 1;
      dirty = true;
      save();
      sendJson(res, 200, { ok: true, item: projectItem(item, user, true) });
      return true;
    }

    // POST /api/showcase/items/:id/like
    if (method === "POST" && action === "like") {
      if (!user) {
        sendJson(res, 401, { error: "请先登录", code: "AUTH_REQUIRED" });
        return true;
      }
      if (!Array.isArray(item.likes)) item.likes = [];
      const uid = String(user.id);
      const idx = item.likes.indexOf(uid);
      let liked;
      if (idx >= 0) {
        item.likes.splice(idx, 1);
        liked = false;
      } else {
        item.likes.push(uid);
        liked = true;
      }
      save();
      sendJson(res, 200, { ok: true, liked, likesCount: item.likes.length });
      return true;
    }

    // POST /api/showcase/items/:id/favorite
    if (method === "POST" && action === "favorite") {
      if (!user) {
        sendJson(res, 401, { error: "请先登录", code: "AUTH_REQUIRED" });
        return true;
      }
      if (!Array.isArray(item.favorites)) item.favorites = [];
      const uid = String(user.id);
      const idx = item.favorites.indexOf(uid);
      let favorited;
      if (idx >= 0) {
        item.favorites.splice(idx, 1);
        favorited = false;
      } else {
        item.favorites.push(uid);
        favorited = true;
      }
      save();
      sendJson(res, 200, { ok: true, favorited, favoritesCount: item.favorites.length });
      return true;
    }

    // PATCH /api/showcase/items/:id
    if (method === "PATCH" && !action) {
      if (!user) {
        sendJson(res, 401, { error: "请先登录", code: "AUTH_REQUIRED" });
        return true;
      }
      if (String(item.authorId) !== String(user.id) && !isAdmin(user)) {
        sendJson(res, 403, { error: "仅作者本人或管理员可编辑该作品", code: "FORBIDDEN" });
        return true;
      }
      const b = await jsonBody();
      if (b.category != null) {
        const nextCat = String(b.category).trim();
        if (!CATEGORY_SET.has(nextCat)) {
          sendJson(res, 400, { error: "分类无效", code: "INVALID_CATEGORY" });
          return true;
        }
        if (nextCat !== item.category && !isAdmin(user)) {
          const counts = countsForUser(item.authorId);
          if ((counts[nextCat] || 0) >= SHOWCASE_QUOTA_PER_CATEGORY) {
            sendJson(res, 403, {
              error: `目标分类发布数量已达上限（${SHOWCASE_QUOTA_PER_CATEGORY} 条）`,
              code: "SHOWCASE_QUOTA_EXCEEDED",
              limit: SHOWCASE_QUOTA_PER_CATEGORY,
            });
            return true;
          }
        }
        item.category = nextCat;
      }
      if (b.nodeKind != null && String(b.nodeKind).trim()) item.nodeKind = String(b.nodeKind).trim();
      if (b.nodeLabel != null) item.nodeLabel = String(b.nodeLabel).trim().slice(0, 80);
      if (b.workflowKey != null) item.workflowKey = String(b.workflowKey).trim().slice(0, 120);
      if (b.workflowLabel != null) item.workflowLabel = String(b.workflowLabel).trim().slice(0, 120);
      if (b.title != null) {
        const t = String(b.title).trim().slice(0, 120);
        if (!t) {
          sendJson(res, 400, { error: "标题不能为空", code: "MISSING_TITLE" });
          return true;
        }
        item.title = t;
      }
      if (b.prompt != null) item.prompt = String(b.prompt).slice(0, 16000);
      if (b.negativePrompt != null) item.negativePrompt = String(b.negativePrompt).slice(0, 4000);
      if (b.params != null) item.params = sanitizeParamsObj(b.params);
      if (b.guideMd != null) item.guideMd = String(b.guideMd).slice(0, 32000);
      if (b.tags != null) item.tags = sanitizeTags(b.tags);
      if (b.bundle != null) item.bundle = sanitizeBundle(b.bundle);
      if (b.thumbBase64) {
        const parsedThumb = parseThumbInput(b.thumbBase64, b.thumbMime);
        if (parsedThumb && parsedThumb.error) {
          sendJson(res, 400, { error: parsedThumb.error, code: "INVALID_THUMB" });
          return true;
        }
        if (parsedThumb) {
          item.thumbFile = writeThumbFile(item.id, parsedThumb);
        }
      }
      item.updatedAt = nowFn();
      save();
      sendJson(res, 200, { ok: true, item: projectItem(item, user, true) });
      return true;
    }

    // DELETE /api/showcase/items/:id
    if (method === "DELETE" && !action) {
      if (!user) {
        sendJson(res, 401, { error: "请先登录", code: "AUTH_REQUIRED" });
        return true;
      }
      if (String(item.authorId) !== String(user.id) && !isAdmin(user)) {
        sendJson(res, 403, { error: "仅作者本人或管理员可删除该作品", code: "FORBIDDEN" });
        return true;
      }
      const idx = items.indexOf(item);
      if (idx >= 0) items.splice(idx, 1);
      deleteThumbFile(item);
      save();
      sendJson(res, 200, { ok: true, id: item.id });
      return true;
    }

    return false;
  }

  return {
    handleHttp,
    getById,
    getAllItems,
    countsForUser,
    saveIfDirty: () => { if (dirty) save(); },
  };
}
