"use strict";
/* ═══════════════════════════════════════════════════════════════════════════
 * MTNode 社区展示区（renderer/app-showcase.js · window.MTShowcase）
 *
 * 特点：
 *   · 独立全屏浮层（#showcaseHub，挂在 document.body，z-index 90，底边避让状态栏）；
 *   · 不与任何画布绑定，窗口浏览状态持久化于 S.config.showcaseState + localStorage；
 *   · 左栏三级分类（4 大类大按钮 → 具体节点 → 工作流）+ 右侧面包屑与画廊/详情；
 *   · 元数据与低清封面走云端，核心产物与参考素材走 WebRTC P2P 静默互传 + 看过即分享；
 *   · 画布双向闭环：节点右键「发布到展示区…」 ↔ 详情页「发送到画布复现」。
 *   · 所有浮层严格 persistent：绝不点外部/蒙层关闭，仅通过显式按钮 / Esc / 开关关闭。
 * ═══════════════════════════════════════════════════════════════════════════ */
(function () {
  const LS_STATE_KEY = "mtnode_showcase_state_v1";

  const SHOWCASE_AUTOFILL_PROMPT_DEFAULT =
    "你是 MTNode 社区展示区的作品整理助手。请结合提供的图像内容与当前表单上下文，在无思考模式下快速输出严格 JSON（禁止输出 Markdown 代码块或任何多余解释），包含以下字段：\n" +
    "1. title（字符串，10~28字简洁有吸引力的中文作品标题；若用户已填标题，只需补充关键风格/特征词，不要重复原标题）\n" +
    "2. prompt（字符串；若已有提示词为空，请反推高质量中英文生成提示词；若已有提示词非空，仅补充值得追加的光影、构图或质感关键词，不要重复原文）\n" +
    "3. guideMd（字符串，简短 Markdown 创作心得：构图、光影、参数与参考说明；若用户已填，仅补充新增建议）\n" +
    "4. tags（字符串数组，3~6个精简标签，优先从社区热门标签中挑选匹配项，每枚不超过10字）\n" +
    "5. params（对象，仅在能确认核心参数时给出少数键值；不确定请输出 {}）\n" +
    "严格示例：{\"title\":\"...\",\"prompt\":\"...\",\"guideMd\":\"...\",\"tags\":[\"人像\",\"写实\"],\"params\":{}}";

  const FALLBACK_POPULAR_TAGS = [
    "人像", "写实", "赛博朋克", "电影光影", "二次元", "国风", "产品摄影", "概念设计", "运镜", "配音",
  ];

  const DEFAULT_STATE = {
    isOpen: false,
    tab: "all", // all | mine | fav
    category: "", // "" | image | video | speech | music
    nodeKind: "",
    workflowKey: "",
    tag: "",
    authorId: "",
    authorName: "",
    search: "",
    sort: "latest",
    page: 1,
    scrollTop: 0,
    detailId: "",
  };

  const SHOWCASE_REMOVE_CACHE_MIN_BYTES = 2 * 1024 * 1024; // 2 MB

  let hubEl = null;
  let modalEl = null;
  let catalogData = null;
  let facetsData = { total: 0, categories: {}, nodes: {}, workflows: [], tags: [], authors: [] };
  let quotaData = null;
  let listData = { items: [], total: 0, page: 1, pageSize: 24 };
  let detailItem = null;
  let detailLoading = false;
  let listLoading = false;
  let p2pStatus = { connected: false, onlinePeers: 0, blobCount: 0, totalBytes: 0, maxBytes: 2147483648, superSeeder: false, autoSeed: true };
  let searchTimer = null;
  let unsubProgress = null;
  let unsubP2p = null;
  const thumbUrlCache = new Map(); // id -> fileUrl
  const activeFileProgress = new Map(); // sha256 -> { got, total }
  const fetchedLocalPaths = new Map(); // sha256 -> { ok, path, error, code }

  function T(s, vars) {
    return window.I18n && typeof window.I18n.t === "function" ? window.I18n.t(s, vars) : s;
  }

  function toastSafe(msg, kind) {
    if (typeof toast === "function") toast(msg, kind);
  }

  function toFileUrl(p) {
    const s = String(p || "").trim();
    if (!s) return "";
    if (/^(file|https?|data|blob):/i.test(s)) return s;
    if (typeof mediaFileUrlOf === "function") return mediaFileUrlOf(s);
    const norm = s.replace(/\\/g, "/");
    return norm.startsWith("/") ? "file://" + encodeURI(norm) : "file:///" + encodeURI(norm);
  }

  function fmtBytesLocal(n) {
    const v = Math.max(0, Number(n) || 0);
    if (v < 1024) return v + " B";
    if (v < 1024 * 1024) return (v / 1024).toFixed(1) + " KB";
    if (v < 1024 * 1024 * 1024) return (v / (1024 * 1024)).toFixed(1) + " MB";
    return (v / (1024 * 1024 * 1024)).toFixed(2) + " GB";
  }

  function fmtTimeLocal(ms) {
    if (!ms) return "—";
    try {
      const d = new Date(Number(ms));
      const p = (n) => String(n).padStart(2, "0");
      return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
    } catch {
      return "—";
    }
  }

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = String(text);
    return n;
  }

  function isSignedIn() {
    try {
      const st = window.MTNodeAuth && typeof window.MTNodeAuth.state === "function" ? window.MTNodeAuth.state() : null;
      return !!(st && st.signedIn && st.user);
    } catch {
      return false;
    }
  }

  function currentUserId() {
    try {
      const st = window.MTNodeAuth && typeof window.MTNodeAuth.state === "function" ? window.MTNodeAuth.state() : null;
      return (st && st.signedIn && st.user && st.user.id) ? String(st.user.id) : "";
    } catch {
      return "";
    }
  }

  function isOwnShowcaseItem(item, viewerUserId) {
    const uid = viewerUserId !== undefined ? String(viewerUserId || "") : currentUserId();
    return !!(uid && item && item.authorId && String(item.authorId) === uid);
  }

  function canRemoveCachedFile(item, fileMeta, cached, viewerUserId) {
    if (!item || !fileMeta || !fileMeta.sha256) return false;
    if (isOwnShowcaseItem(item, viewerUserId)) return false;
    if (!cached || !cached.ok || !cached.path) return false;
    if (cached.origin === "upload") return false;
    const effSize = Math.max(Number(cached.size) || 0, Number(fileMeta.size) || 0);
    return effSize >= SHOWCASE_REMOVE_CACHE_MIN_BYTES;
  }

  function getState() {
    let base = null;
    if (typeof S !== "undefined" && S && S.config && S.config.showcaseState) {
      base = S.config.showcaseState;
    } else {
      try {
        const raw = localStorage.getItem(LS_STATE_KEY);
        if (raw) base = JSON.parse(raw);
      } catch {}
    }
    const merged = Object.assign({}, DEFAULT_STATE, base || {});
    if (typeof S !== "undefined" && S && S.config) {
      S.config.showcaseState = merged;
    }
    return merged;
  }

  let saveStateTimer = null;
  function saveState(patch, immediate) {
    const st = getState();
    if (patch && typeof patch === "object") Object.assign(st, patch);
    try {
      localStorage.setItem(LS_STATE_KEY, JSON.stringify(st));
    } catch {}
    if (typeof S !== "undefined" && S && S.config) {
      S.config.showcaseState = st;
      if (window.api && window.api.configSave) {
        if (immediate) {
          if (saveStateTimer) { clearTimeout(saveStateTimer); saveStateTimer = null; }
          window.api.configSave(S.config).catch(() => {});
        } else {
          if (saveStateTimer) clearTimeout(saveStateTimer);
          saveStateTimer = setTimeout(() => {
            saveStateTimer = null;
            window.api.configSave(S.config).catch(() => {});
          }, 300);
        }
      }
    }
    return st;
  }

  function syncFootGap() {
    if (!hubEl) return;
    let px = 0;
    try {
      const sb = document.querySelector("footer.statusbar");
      const r = sb && sb.getBoundingClientRect ? sb.getBoundingClientRect() : null;
      if (r && r.height > 0) px = Math.ceil(r.height);
    } catch {}
    if (px > 0) hubEl.style.setProperty("--apps-hub-foot", px + "px");
    else hubEl.style.removeProperty("--apps-hub-foot");
  }

  function catList() {
    return (catalogData && Array.isArray(catalogData.categories))
      ? catalogData.categories
      : [
          { id: "image", label: "图像", icon: "🖼", desc: "文生图 / 图生图" },
          { id: "video", label: "视频", icon: "🎬", desc: "视频 / 数字人 / 后处理" },
          { id: "speech", label: "语音", icon: "🎙", desc: "语音合成 / 克隆" },
          { id: "music", label: "音乐", icon: "🎵", desc: "音乐创作 / 旋律引导" },
        ];
  }

  function nodeList(catId) {
    const all = (catalogData && Array.isArray(catalogData.nodes)) ? catalogData.nodes : [];
    if (!catId) return all;
    return all.filter((n) => n.category === catId);
  }

  function findNodeSpec(kind) {
    return nodeList("").find((n) => n.kind === kind) || null;
  }

  function workflowsForNode(kind) {
    const spec = findNodeSpec(kind);
    const map = new Map();
    if (spec && Array.isArray(spec.workflows)) {
      for (const wf of spec.workflows) {
        map.set(wf.key, { key: wf.key, label: wf.label, count: 0 });
      }
    }
    const disc = catalogData && catalogData.discoveredWorkflows && catalogData.discoveredWorkflows[kind];
    if (Array.isArray(disc)) {
      for (const wf of disc) {
        if (!map.has(wf.key)) map.set(wf.key, { key: wf.key, label: wf.label, count: 0 });
      }
    }
    const facetWfs = Array.isArray(facetsBody().workflows) ? facetsBody().workflows : [];
    for (const fw of facetWfs) {
      if (fw.nodeKind !== kind) continue;
      const cur = map.get(fw.workflowKey);
      if (cur) cur.count = fw.count;
      else map.set(fw.workflowKey, { key: fw.workflowKey, label: fw.workflowLabel || fw.workflowKey, count: fw.count });
    }
    return Array.from(map.values());
  }

  function normalizeTagList(rawList, limit) {
    const cap = Number(limit) > 0 ? Number(limit) : 12;
    const arr = Array.isArray(rawList)
      ? rawList
      : typeof rawList === "string"
        ? rawList.split(/[,，\n]/)
        : [];
    const seen = new Set();
    const out = [];
    for (const item of arr) {
      const s = String(item || "").trim().slice(0, 32);
      if (!s) continue;
      const k = s.toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(s);
      if (out.length >= cap) break;
    }
    return out;
  }

  /* facets 接口回的是 {ok,status,data}（见 showcase/main-showcase.js 的 apiReq）：
     计数 / 标签 / 工作流统计都在 data 里，直接读 facetsData.categories 会一直是 undefined
     （症状：侧栏四大类全是 0、标签栏「暂无标签」）。 */
  function facetsBody() {
    if (!facetsData) return {};
    return facetsData.data && typeof facetsData.data === "object" ? facetsData.data : facetsData;
  }

  function sortedCommunityTags() {
    const raw = Array.isArray(facetsBody().tags) ? facetsBody().tags : [];
    return raw
      .filter((x) => x && String(x.tag || "").trim())
      .map((x) => ({ tag: String(x.tag).trim(), count: Math.max(0, Number(x.count) || 0) }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, "zh-Hans-CN"));
  }

  function calcAuthorScore(stat) {
    const s = stat && typeof stat === "object" ? stat : {};
    const count = Math.max(0, Number(s.count) || 0);
    const likes = Math.max(0, Number(s.likes) || 0);
    const views = Math.max(0, Number(s.views) || 0);
    return Math.round((count * 10 + likes * 5 + views * 0.2) * 10) / 10;
  }

  function sortedCommunityAuthors() {
    const raw = Array.isArray(facetsBody().authors) ? facetsBody().authors : [];
    return raw
      .filter((x) => x && String(x.authorId || "").trim())
      .map((x) => {
        const count = Math.max(0, Number(x.count) || 0);
        const likes = Math.max(0, Number(x.likes) || 0);
        const views = Math.max(0, Number(x.views) || 0);
        const score = Number.isFinite(Number(x.score)) ? Number(x.score) : calcAuthorScore({ count, likes, views });
        return {
          authorId: String(x.authorId).trim(),
          authorName: String(x.authorName || "").trim() || "匿名",
          count,
          likes,
          views,
          score,
        };
      })
      .sort((a, b) =>
        b.score - a.score ||
        b.likes - a.likes ||
        b.count - a.count ||
        b.views - a.views ||
        a.authorName.localeCompare(b.authorName, "zh-Hans-CN"),
      );
  }

  function parseAutofillJson(rawText) {
    const s0 = String(rawText || "").trim();
    if (!s0) return null;
    const stripped = s0
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```\s*$/i, "")
      .trim();
    let obj = null;
    const tryParse = (txt) => {
      try {
        return JSON.parse(txt);
      } catch {
        return null;
      }
    };
    obj = tryParse(stripped);
    if (!obj || typeof obj !== "object") {
      const l = stripped.indexOf("{");
      const r = stripped.lastIndexOf("}");
      if (l >= 0 && r > l) obj = tryParse(stripped.slice(l, r + 1));
    }
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
    return {
      title: typeof obj.title === "string" ? obj.title.trim() : "",
      prompt: typeof obj.prompt === "string" ? obj.prompt.trim() : "",
      guideMd: typeof obj.guideMd === "string"
        ? obj.guideMd.trim()
        : (typeof obj.guide === "string" ? obj.guide.trim() : ""),
      tags: normalizeTagList(obj.tags, 12),
      params: obj.params && typeof obj.params === "object" && !Array.isArray(obj.params) ? obj.params : null,
    };
  }

  function mergeAutofillFields(current, generated) {
    const cur = current && typeof current === "object" ? current : {};
    const gen = generated && typeof generated === "object" ? generated : {};

    const curTitle = String(cur.title || "").trim();
    const genTitle = String(gen.title || "").trim();
    let nextTitle = String(cur.title || "");
    if (!curTitle) {
      nextTitle = genTitle;
    } else if (genTitle && !curTitle.toLowerCase().includes(genTitle.toLowerCase())) {
      nextTitle = curTitle + " · " + genTitle;
    }

    const curPromptRaw = String(cur.prompt || "");
    const curPromptTrim = curPromptRaw.replace(/\s+$/, "");
    const genPrompt = String(gen.prompt || "").trim();
    let nextPrompt = curPromptRaw;
    if (!curPromptTrim.trim()) {
      nextPrompt = genPrompt;
    } else if (genPrompt && !curPromptTrim.toLowerCase().includes(genPrompt.toLowerCase())) {
      nextPrompt = curPromptTrim + "\n" + genPrompt;
    }

    const curGuideRaw = String(cur.guideMd || "");
    const curGuideTrim = curGuideRaw.replace(/\s+$/, "");
    const genGuide = String(gen.guideMd || "").trim();
    let nextGuide = curGuideRaw;
    if (!curGuideTrim.trim()) {
      nextGuide = genGuide;
    } else if (genGuide && !curGuideTrim.toLowerCase().includes(genGuide.toLowerCase())) {
      nextGuide = curGuideTrim + "\n\n" + genGuide;
    }

    const nextTags = normalizeTagList(
      [].concat(Array.isArray(cur.tags) ? cur.tags : [], Array.isArray(gen.tags) ? gen.tags : []),
      12,
    );

    const curParamsText = String(cur.paramsText || "");
    let nextParamsText = curParamsText;
    if (gen.params && typeof gen.params === "object" && !Array.isArray(gen.params) && Object.keys(gen.params).length) {
      let curObj = null;
      try {
        curObj = curParamsText.trim() ? JSON.parse(curParamsText) : {};
      } catch {
        curObj = null;
      }
      if (curObj && typeof curObj === "object" && !Array.isArray(curObj)) {
        const mergedObj = Object.assign({}, curObj);
        let added = false;
        for (const [k, v] of Object.entries(gen.params)) {
          if (!k || v === undefined || v === null || v === "") continue;
          const exists = Object.prototype.hasOwnProperty.call(mergedObj, k) &&
            mergedObj[k] !== undefined && mergedObj[k] !== null && mergedObj[k] !== "";
          if (!exists) {
            mergedObj[k] = v;
            added = true;
          }
        }
        if (added) nextParamsText = JSON.stringify(mergedObj, null, 2);
      }
    }

    return {
      title: nextTitle,
      prompt: nextPrompt,
      guideMd: nextGuide,
      tags: nextTags,
      paramsText: nextParamsText,
    };
  }

  function toImageDataUrl(rawBase64, mime) {
    const s = String(rawBase64 || "").trim();
    if (!s) return "";
    if (/^data:image\//i.test(s)) return s;
    const m = /^image\/(png|jpe?g|webp|gif)$/i.test(String(mime || "").trim())
      ? String(mime).trim().toLowerCase()
      : "image/jpeg";
    return `data:${m};base64,${s}`;
  }

  function pickDefaultAgentSelection() {
    const groups = typeof agentRouteGroupsNow === "function" ? agentRouteGroupsNow() : [];
    const options = [];
    for (const g of groups) {
      if (!g || !g.id || !Array.isArray(g.models)) continue;
      for (const m of g.models) {
        if (m) options.push({ route: g.id, groupName: g.name || g.id, model: String(m) });
      }
    }
    const defRoute = typeof dshDefaultProviderRoute === "function" ? String(dshDefaultProviderRoute() || "").trim() : "";
    const defModel = typeof dshDefaultModelValue === "function" ? String(dshDefaultModelValue() || "").trim() : "";
    let selected = "";
    if (defRoute && defModel) {
      const exact = options.find((o) => o.route === defRoute && o.model === defModel);
      if (exact) selected = exact.route + "::" + exact.model;
    }
    if (!selected && defRoute) {
      const byRoute = options.find((o) => o.route === defRoute);
      if (byRoute) selected = byRoute.route + "::" + byRoute.model;
    }
    if (!selected && options[0]) {
      selected = options[0].route + "::" + options[0].model;
    }
    return { groups, options, selected };
  }

  async function ensureCatalog() {
    if (catalogData) return catalogData;
    if (window.api && window.api.showcaseCatalog) {
      try {
        const r = await window.api.showcaseCatalog();
        if (r && r.ok) catalogData = r;
      } catch {}
    }
    return catalogData;
  }

  async function refreshFacetsAndQuota() {
    if (!window.api) return;
    try {
      if (window.api.showcaseFacets) {
        const f = await window.api.showcaseFacets();
        if (f && f.ok) facetsData = f;
      }
    } catch {}
    try {
      if (isSignedIn() && window.api.showcaseQuota) {
        const q = await window.api.showcaseQuota();
        if (q && q.ok) quotaData = q;
      } else {
        quotaData = null;
      }
    } catch {}
    try {
      if (window.api.showcaseP2pStatus) {
        const st = await window.api.showcaseP2pStatus();
        if (st && st.ok) p2pStatus = st;
      }
    } catch {}
  }

  async function loadList() {
    const st = getState();
    listLoading = true;
    renderMainBody();
    try {
      if (window.api && window.api.showcaseList) {
        const r = await window.api.showcaseList({
          category: st.category || "",
          nodeKind: st.nodeKind || "",
          workflowKey: st.workflowKey || "",
          tag: st.tag || "",
          authorId: st.authorId || "",
          q: st.search || "",
          mine: st.tab === "mine" ? "1" : "",
          fav: st.tab === "fav" ? "1" : "",
          sort: st.sort || "latest",
          page: st.page || 1,
          pageSize: 24,
        });
        if (r && r.ok && r.data) {
          listData = r.data;
        } else if (r && r.items) {
          listData = r;
        }
      }
    } catch {}
    listLoading = false;
    renderSidebar();
    renderCrumb();
    renderMainBody();
  }

  async function loadDetail(id) {
    const sid = String(id || "").trim();
    if (!sid) {
      detailItem = null;
      return;
    }
    detailLoading = true;
    renderCrumb();
    renderMainBody();
    try {
      if (window.api && window.api.showcaseGet) {
        const r = await window.api.showcaseGet(sid);
        const item = (r && r.data && r.data.item) || (r && r.item) || null;
        detailItem = item;
      }
    } catch {
      detailItem = null;
    }
    detailLoading = false;
    renderCrumb();
    renderMainBody();
    if (detailItem) {
      autoFetchDetailPrimaryFile(detailItem);
    }
  }

  async function autoFetchDetailPrimaryFile(item) {
    if (!item || !item.bundle || !Array.isArray(item.bundle.files)) return;
    const primary = item.bundle.files.find((f) => f && f.role === "output") || item.bundle.files[0];
    if (!primary || !primary.sha256) return;
    if (fetchedLocalPaths.has(primary.sha256) && fetchedLocalPaths.get(primary.sha256).ok) return;
    await fetchFileViaP2p(primary, item.id);
  }

  async function fetchFileViaP2p(fileMeta, itemId) {
    if (!fileMeta || !fileMeta.sha256 || !window.api || !window.api.showcaseFetchFile) return null;
    const sha = fileMeta.sha256;
    fetchedLocalPaths.set(sha, { pending: true });
    renderMediaStageOnly();
    try {
      const r = await window.api.showcaseFetchFile({
        sha256: sha,
        size: fileMeta.size,
        name: fileMeta.name,
        mime: fileMeta.mime,
        itemId: itemId || "",
      });
      fetchedLocalPaths.set(sha, r || { ok: false, error: "拉取失败" });
      activeFileProgress.delete(sha);
      renderMediaStageOnly();
      return r;
    } catch (e) {
      const errRes = { ok: false, error: String((e && e.message) || e) };
      fetchedLocalPaths.set(sha, errRes);
      activeFileProgress.delete(sha);
      renderMediaStageOnly();
      return errRes;
    }
  }

  function resolveThumbIntoImg(imgEl, item) {
    if (!imgEl || !item || !item.id) return;
    const key = item.id + ":" + (item.thumbUpdatedAt || 0);
    if (thumbUrlCache.has(key)) {
      imgEl.src = thumbUrlCache.get(key);
      return;
    }
    if (!item.hasThumb || !window.api || !window.api.showcaseThumbUrl) return;
    window.api.showcaseThumbUrl(item.id, item.thumbUpdatedAt || 0).then((r) => {
      if (r && r.ok && r.path) {
        const u = toFileUrl(r.path);
        thumbUrlCache.set(key, u);
        if (imgEl.isConnected) imgEl.src = u;
      }
    }).catch(() => {});
  }

  /* ── DOM 构建：左栏 + 右栏壳 ── */
  function ensureHubDom() {
    if (hubEl && hubEl.isConnected) return hubEl;
    hubEl = document.createElement("div");
    hubEl.id = "showcaseHub";
    hubEl.className = "showcase-hub";
    hubEl.hidden = true;

    const side = el("aside", "sc-side");
    const sideHead = el("div", "sc-side-head");
    sideHead.appendChild(el("div", "sc-brand", T("展示区")));
    const p2pPill = el("button", "sc-p2p-pill");
    p2pPill.type = "button";
    p2pPill.id = "scP2pPill";
    p2pPill.title = T("查看 P2P 静默缓存与守护种子设置");
    p2pPill.onclick = () => openCacheModal();
    sideHead.appendChild(p2pPill);
    side.appendChild(sideHead);

    const scopeTabs = el("div", "sc-scope-tabs");
    scopeTabs.id = "scScopeTabs";
    side.appendChild(scopeTabs);

    const catGrid = el("div", "sc-cat-grid");
    catGrid.id = "scCatGrid";
    side.appendChild(catGrid);

    const treeWrap = el("div", "sc-tree-wrap");
    treeWrap.id = "scTreeWrap";
    side.appendChild(treeWrap);

    const sideFoot = el("div", "sc-side-foot");
    const pubBtn = el("button", "primary sc-publish-btn", T("＋ 上传到展示区"));
    pubBtn.type = "button";
    pubBtn.onclick = () => openPublishModal(null);
    const quotaLine = el("div", "sc-quota-line");
    quotaLine.id = "scQuotaLine";
    sideFoot.appendChild(pubBtn);
    sideFoot.appendChild(quotaLine);
    side.appendChild(sideFoot);

    const main = el("section", "sc-main");
    const topbar = el("div", "sc-topbar");
    const crumb = el("div", "sc-crumb");
    crumb.id = "scCrumb";

    const searchInp = document.createElement("input");
    searchInp.type = "text";
    searchInp.className = "sc-search";
    searchInp.id = "scSearchInp";
    searchInp.placeholder = T("搜索提示词、标题、作者…");
    searchInp.value = getState().search || "";
    searchInp.addEventListener("input", () => {
      if (searchTimer) clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        saveState({ search: searchInp.value.trim(), page: 1, detailId: "" });
        detailItem = null;
        loadList();
      }, 220);
    });

    const sortSel = document.createElement("select");
    sortSel.className = "sc-sort";
    sortSel.id = "scSortSel";
    for (const [val, label] of [
      ["latest", "最新上传"],
      ["popular", "最多浏览"],
      ["likes", "最多点赞"],
      ["rating", "评分最高"],
      ["seeders", "在线种子"],
    ]) {
      const op = document.createElement("option");
      op.value = val;
      op.textContent = T(label);
      sortSel.appendChild(op);
    }
    sortSel.value = getState().sort || "latest";
    sortSel.addEventListener("change", () => {
      saveState({ sort: sortSel.value, page: 1 });
      loadList();
    });

    const refreshBtn = el("button", "mini", "↻ " + T("刷新"));
    refreshBtn.type = "button";
    refreshBtn.onclick = async () => {
      await refreshFacetsAndQuota();
      if (getState().detailId) await loadDetail(getState().detailId);
      else await loadList();
    };

    const backBtn = el("button", "mini primary", T("返回 MTNode"));
    backBtn.type = "button";
    backBtn.onclick = () => close();

    const toolsWrap = el("div", "sc-topbar-tools");
    toolsWrap.appendChild(searchInp);
    toolsWrap.appendChild(sortSel);
    toolsWrap.appendChild(refreshBtn);
    toolsWrap.appendChild(backBtn);

    topbar.appendChild(crumb);
    topbar.appendChild(toolsWrap);

    const body = el("div", "sc-body");
    body.id = "scBody";
    body.addEventListener("scroll", () => {
      if (!getState().detailId) {
        saveState({ scrollTop: body.scrollTop });
      }
    });

    main.appendChild(topbar);
    main.appendChild(body);
    hubEl.appendChild(side);
    hubEl.appendChild(main);
    document.body.appendChild(hubEl);

    if (!unsubProgress && window.api && window.api.showcaseOnTransferProgress) {
      unsubProgress = window.api.showcaseOnTransferProgress((ev) => {
        if (!ev || !ev.sha256) return;
        activeFileProgress.set(ev.sha256, {
          got: ev.got || 0,
          total: ev.total || 0,
          activePeers: Number(ev.activePeers) || 0,
          speedBps: Number(ev.speedBps) || 0,
          resumedBytes: Number(ev.resumedBytes) || 0,
        });
        renderMediaStageOnly();
      });
    }
    if (!unsubP2p && window.api && window.api.showcaseOnP2pStatus) {
      unsubP2p = window.api.showcaseOnP2pStatus((st) => {
        if (!st) return;
        p2pStatus = st;
        renderP2pPill();
      });
    }
    return hubEl;
  }

  function renderP2pPill() {
    const pill = document.getElementById("scP2pPill");
    if (!pill) return;
    pill.innerHTML = "";
    const dot = el("span", "sc-p2p-dot" + (p2pStatus.connected ? " on" : ""));
    const txt = p2pStatus.superSeeder
      ? T("守护种子")
      : p2pStatus.connected
        ? T("P2P 在线 ({n})", { n: p2pStatus.blobCount || 0 })
        : T("P2P 离线");
    pill.appendChild(dot);
    pill.appendChild(document.createTextNode(txt));
  }

  function renderSidebar() {
    if (!hubEl) return;
    const st = getState();
    renderP2pPill();

    // Scope tabs
    const scopeEl = document.getElementById("scScopeTabs");
    if (scopeEl) {
      scopeEl.innerHTML = "";
      for (const [k, label] of [["all", "全部"], ["mine", "我的"], ["fav", "收藏"]]) {
        const b = el("button", "mini sc-scope-btn" + (st.tab === k ? " on" : ""), T(label));
        b.type = "button";
        b.onclick = () => {
          if ((k === "mine" || k === "fav") && !isSignedIn()) {
            if (window.MTNodeAuth && window.MTNodeAuth.open) window.MTNodeAuth.open();
            else toastSafe(T("请先登录"), "warn");
            return;
          }
          detailItem = null;
          const tabPatch = { tab: k, detailId: "", page: 1, scrollTop: 0 };
          if (k === "mine") {
            tabPatch.authorId = "";
            tabPatch.authorName = "";
          }
          saveState(tabPatch);
          loadList();
        };
        scopeEl.appendChild(b);
      }
    }

    // 4 大类按钮
    const catGrid = document.getElementById("scCatGrid");
    if (catGrid) {
      catGrid.innerHTML = "";
      for (const cat of catList()) {
        const b = el("button", "sc-cat-btn" + (st.category === cat.id ? " on" : ""));
        b.type = "button";
        const top = el("div", "sc-cat-top");
        top.appendChild(el("span", "", `${cat.icon || ""} ${T(cat.label)}`.trim()));
        const cnt = (facetsBody().categories && facetsBody().categories[cat.id]) || 0;
        top.appendChild(el("span", "sc-cat-cnt", String(cnt)));
        b.appendChild(top);
        b.appendChild(el("div", "sc-cat-sub", T(cat.desc || "")));
        b.onclick = () => {
          const nextCat = st.category === cat.id ? "" : cat.id;
          detailItem = null;
          saveState({ category: nextCat, nodeKind: "", workflowKey: "", detailId: "", page: 1, scrollTop: 0 });
          loadList();
        };
        catGrid.appendChild(b);
      }
    }

    // 二级模型列表（以模型为最小单位，本地模型与云模型分组展示；工作流体现在右侧内容区）
    const treeWrap = document.getElementById("scTreeWrap");
    if (treeWrap) {
      treeWrap.innerHTML = "";
      if (!st.category) {
        treeWrap.appendChild(el("div", "sc-tree-empty", T("先在上方选择「图像 / 视频 / 语音 / 音乐」，即可按具体模型浏览（支持本地节点模型与云模型）。")));
      } else {
        const allModels = nodeList(st.category);
        const localModels = allModels.filter((n) => !n.cloud);
        const cloudModels = allModels.filter((n) => !!n.cloud);

        const renderModelGroup = (groupTitle, list) => {
          if (!list.length) return;
          treeWrap.appendChild(el("div", "sc-tree-label", groupTitle));
          for (const nd of list) {
            const active = st.nodeKind === nd.kind;
            const nb = el("button", "sc-node-btn" + (active ? " on" : ""));
            nb.type = "button";
            const leftBox = el("span", "sc-node-btn-left");
            leftBox.appendChild(el("span", "sc-node-name", T(nd.label)));
            if (nd.cloud) leftBox.appendChild(el("span", "sc-cloud-tag", T("☁ 云")));
            nb.appendChild(leftBox);
            const cnt = (facetsBody().nodes && facetsBody().nodes[nd.kind]) || 0;
            nb.appendChild(el("span", "sc-cat-cnt", String(cnt)));
            nb.onclick = () => {
              const nextNode = active ? "" : nd.kind;
              detailItem = null;
              saveState({ nodeKind: nextNode, workflowKey: "", detailId: "", page: 1, scrollTop: 0 });
              loadList();
            };
            treeWrap.appendChild(nb);
          }
        };

        renderModelGroup(T("本地模型"), localModels);
        renderModelGroup(T("云模型（仅展示区添加）"), cloudModels);
      }
    }

    // 底部配额
    const quotaEl = document.getElementById("scQuotaLine");
    if (quotaEl) {
      if (!isSignedIn()) {
        quotaEl.textContent = T("登录后可上传（每类限 100 条）");
      } else if (quotaData && quotaData.unlimited) {
        quotaEl.textContent = T("管理员配额：全部分类无限制");
      } else if (quotaData && quotaData.counts) {
        const curCat = st.category || "image";
        const curName = (catList().find((c) => c.id === curCat) || {}).label || curCat;
        const used = quotaData.counts[curCat] || 0;
        quotaEl.textContent = T("{cat} 配额：{used} / {limit}", { cat: T(curName), used, limit: quotaData.limit || 100 });
      } else {
        quotaEl.textContent = T("每大类最多上传 100 条作品");
      }
    }
  }

  function renderCrumb() {
    const crumb = document.getElementById("scCrumb");
    if (!crumb) return;
    crumb.innerHTML = "";
    const st = getState();

    const addSeg = (label, isCur, onClick) => {
      if (crumb.childNodes.length) crumb.appendChild(el("span", "sc-crumb-sep", "›"));
      const b = el("button", "sc-crumb-btn" + (isCur ? " cur" : ""), label);
      b.type = "button";
      b.onclick = onClick;
      crumb.appendChild(b);
    };

    const hasDetail = !!st.detailId;
    addSeg(T("展示区"), !st.category && !st.authorId && !hasDetail, () => {
      detailItem = null;
      saveState({ category: "", nodeKind: "", workflowKey: "", authorId: "", authorName: "", detailId: "", page: 1, scrollTop: 0 });
      loadList();
    });

    if (st.category) {
      const cSpec = catList().find((c) => c.id === st.category);
      addSeg(T((cSpec && cSpec.label) || st.category), !st.nodeKind && !st.authorId && !hasDetail, () => {
        detailItem = null;
        saveState({ nodeKind: "", workflowKey: "", detailId: "", page: 1, scrollTop: 0 });
        loadList();
      });
    }
    if (st.nodeKind) {
      const nSpec = findNodeSpec(st.nodeKind);
      addSeg(T((nSpec && nSpec.label) || st.nodeKind), !st.authorId && !hasDetail, () => {
        detailItem = null;
        saveState({ workflowKey: "", detailId: "", page: 1, scrollTop: 0 });
        loadList();
      });
    }
    if (st.authorId) {
      const aHit = sortedCommunityAuthors().find((a) => a.authorId === st.authorId);
      const aName = (aHit && aHit.authorName) || st.authorName || st.authorId;
      addSeg("@" + aName, !hasDetail, () => {
        detailItem = null;
        saveState({ detailId: "", page: 1, scrollTop: 0 });
        loadList();
      });
    }
    if (hasDetail) {
      addSeg((detailItem && detailItem.title) || T("作品详情"), true, () => {});
    }
  }

  function renderMainBody() {
    const body = document.getElementById("scBody");
    if (!body) return;
    const st = getState();
    body.innerHTML = "";

    if (st.detailId) {
      if (detailLoading) {
        body.appendChild(el("div", "sc-empty", T("正在加载作品详情…")));
        return;
      }
      if (!detailItem) {
        const box = el("div", "sc-empty");
        box.appendChild(el("div", "", T("该作品不存在或已被作者删除")));
        const back = el("button", "mini primary", T("返回列表"));
        back.style.marginTop = "10px";
        back.onclick = () => {
          saveState({ detailId: "" });
          loadList();
        };
        box.appendChild(back);
        body.appendChild(box);
        return;
      }
      renderDetailInto(body, detailItem);
      return;
    }

    if (listLoading) {
      body.appendChild(el("div", "sc-empty", T("正在加载展示区画廊…")));
      return;
    }

    // 单行标签筛选栏：按数量降序排列，右侧固定「搜索选择」下拉
    {
      const tagsBar = el("div", "sc-tags-bar");
      tagsBar.appendChild(el("span", "sc-tags-lbl", T("标签：")));
      const track = el("div", "sc-tags-track");
      const curTagLower = String(st.tag || "").trim().toLowerCase();
      const allChip = el("button", "sc-tag-chip" + (!curTagLower ? " on" : ""), T("全部"));
      allChip.type = "button";
      allChip.onclick = () => {
        saveState({ tag: "", page: 1, scrollTop: 0 });
        loadList();
      };
      track.appendChild(allChip);

      const allTags = sortedCommunityTags();
      const ordered = allTags.slice();
      if (curTagLower) {
        const idx = ordered.findIndex((t) => t.tag.toLowerCase() === curTagLower);
        if (idx > 0) {
          const [picked] = ordered.splice(idx, 1);
          ordered.unshift(picked);
        } else if (idx < 0) {
          ordered.unshift({ tag: st.tag, count: 0 });
        }
      }

      if (!ordered.length) {
        track.appendChild(el("span", "muted", T("暂无标签")));
      } else {
        for (const t of ordered.slice(0, 24)) {
          const isOn = curTagLower && t.tag.toLowerCase() === curTagLower;
          const chip = el("button", "sc-tag-chip" + (isOn ? " on" : ""));
          chip.type = "button";
          chip.title = `${t.tag} (${t.count})`;
          chip.appendChild(el("span", "", `#${t.tag}`));
          if (t.count > 0) chip.appendChild(el("span", "sc-tag-cnt", String(t.count)));
          chip.onclick = () => {
            const nextTag = isOn ? "" : t.tag;
            saveState({ tag: nextTag, page: 1, scrollTop: 0 });
            loadList();
          };
          track.appendChild(chip);
        }
      }
      tagsBar.appendChild(track);

      // 搜索选择下拉触发器（固定于单行右侧，不挤换行）
      const pickerWrap = el("div", "sc-tag-picker-wrap");
      const pickBtn = el("button", "mini sc-tag-picker-btn" + (curTagLower ? " on" : ""), curTagLower ? `#${st.tag} ▾` : T("🔍 搜索标签 ▾"));
      pickBtn.type = "button";
      const pickPop = el("div", "sc-tag-picker-pop");
      pickPop.hidden = true;
      const pickInp = document.createElement("input");
      pickInp.type = "text";
      pickInp.className = "sc-tag-picker-inp";
      pickInp.placeholder = T("搜索标签…");
      const pickList = el("div", "sc-tag-picker-list");

      const fillPickList = (kw) => {
        pickList.innerHTML = "";
        const q = String(kw || "").trim().toLowerCase();
        const clearOpt = el("button", "sc-tag-picker-opt" + (!curTagLower ? " on" : ""));
        clearOpt.type = "button";
        clearOpt.appendChild(el("span", "", T("全部标签")));
        clearOpt.appendChild(el("span", "muted", String(facetsBody().total || "")));
        clearOpt.onclick = () => {
          pickPop.hidden = true;
          saveState({ tag: "", page: 1, scrollTop: 0 });
          loadList();
        };
        pickList.appendChild(clearOpt);

        const hits = allTags.filter((t) => !q || t.tag.toLowerCase().includes(q));
        if (!hits.length) {
          pickList.appendChild(el("div", "muted", T("无匹配标签")));
          return;
        }
        for (const t of hits) {
          const isOn = curTagLower && t.tag.toLowerCase() === curTagLower;
          const opt = el("button", "sc-tag-picker-opt" + (isOn ? " on" : ""));
          opt.type = "button";
          opt.appendChild(el("span", "", `#${t.tag}`));
          opt.appendChild(el("span", "muted", String(t.count)));
          opt.onclick = () => {
            pickPop.hidden = true;
            const nextTag = isOn ? "" : t.tag;
            saveState({ tag: nextTag, page: 1, scrollTop: 0 });
            loadList();
          };
          pickList.appendChild(opt);
        }
      };

      const outsidePickClose = (ev) => {
        if (!pickerWrap.isConnected) {
          document.removeEventListener("mousedown", outsidePickClose);
          return;
        }
        if (!pickerWrap.contains(ev.target)) {
          pickPop.hidden = true;
          document.removeEventListener("mousedown", outsidePickClose);
        }
      };

      pickBtn.onclick = () => {
        const willOpen = pickPop.hidden;
        pickPop.hidden = !willOpen;
        if (willOpen) {
          pickInp.value = "";
          fillPickList("");
          document.addEventListener("mousedown", outsidePickClose);
          requestAnimationFrame(() => pickInp.focus());
        } else {
          document.removeEventListener("mousedown", outsidePickClose);
        }
      };
      pickInp.addEventListener("input", () => fillPickList(pickInp.value));
      pickInp.addEventListener("keydown", (ev) => {
        if (ev.key === "Escape") {
          ev.stopPropagation();
          pickPop.hidden = true;
          document.removeEventListener("mousedown", outsidePickClose);
        } else if (ev.key === "Enter") {
          const q = pickInp.value.trim().toLowerCase();
          const hit = allTags.find((t) => !q || t.tag.toLowerCase().includes(q));
          if (hit) {
            pickPop.hidden = true;
            document.removeEventListener("mousedown", outsidePickClose);
            saveState({ tag: hit.tag, page: 1, scrollTop: 0 });
            loadList();
          }
        }
      });

      pickPop.appendChild(pickInp);
      pickPop.appendChild(pickList);
      pickerWrap.appendChild(pickBtn);
      pickerWrap.appendChild(pickPop);
      tagsBar.appendChild(pickerWrap);
      body.appendChild(tagsBar);
    }

    // 单行作者筛选栏 + 综合权重排行作者名单下拉（作品数×10 + 点赞×5 + 阅读×0.2）
    {
      const authorsBar = el("div", "sc-authors-bar");
      const aLbl = el("span", "sc-tags-lbl", T("作者："));
      aLbl.title = T("综合权重排序：作品数×10 + 点赞×5 + 阅读×0.2");
      authorsBar.appendChild(aLbl);

      const track = el("div", "sc-authors-track");
      const curAuthorId = String(st.authorId || "").trim();
      const applyAuthorFilter = (aid, aname) => {
        detailItem = null;
        saveState({
          tab: aid && st.tab === "mine" ? "all" : st.tab,
          authorId: aid || "",
          authorName: aname || "",
          detailId: "",
          page: 1,
          scrollTop: 0,
        });
        loadList();
      };

      const allAuthChip = el("button", "sc-author-chip" + (!curAuthorId ? " on" : ""), T("全部作者"));
      allAuthChip.type = "button";
      allAuthChip.onclick = () => applyAuthorFilter("", "");
      track.appendChild(allAuthChip);

      const allAuthors = sortedCommunityAuthors();
      const rankMap = new Map(allAuthors.map((a, i) => [a.authorId, i + 1]));
      const ordered = allAuthors.slice();
      if (curAuthorId) {
        const idx = ordered.findIndex((a) => a.authorId === curAuthorId);
        if (idx > 0) {
          const [picked] = ordered.splice(idx, 1);
          ordered.unshift(picked);
        } else if (idx < 0) {
          ordered.unshift({
            authorId: curAuthorId,
            authorName: st.authorName || curAuthorId,
            count: 0,
            likes: 0,
            views: 0,
            score: 0,
          });
        }
      }

      if (!ordered.length) {
        track.appendChild(el("span", "muted", T("暂无作者记录")));
      } else {
        for (const au of ordered.slice(0, 18)) {
          const isOn = curAuthorId && au.authorId === curAuthorId;
          const rk = rankMap.get(au.authorId);
          const rkBadge = rk === 1 ? "🥇" : rk === 2 ? "🥈" : rk === 3 ? "🥉" : rk ? `#${rk}` : "";
          const chip = el("button", "sc-author-chip" + (isOn ? " on" : ""));
          chip.type = "button";
          chip.title = T("@{name} · 作品 {c} · 点赞 {l} · 阅读 {v} · 综合分 {s}", {
            name: au.authorName,
            c: au.count,
            l: au.likes,
            v: au.views,
            s: au.score,
          });
          if (rkBadge) chip.appendChild(el("span", "sc-author-rank", rkBadge));
          chip.appendChild(el("span", "", `@${au.authorName}`));
          if (au.count > 0) chip.appendChild(el("span", "sc-author-meta", `${au.count}`));
          chip.onclick = () => {
            if (isOn) applyAuthorFilter("", "");
            else applyAuthorFilter(au.authorId, au.authorName);
          };
          track.appendChild(chip);
        }
      }
      authorsBar.appendChild(track);

      // 作者排行榜完整名单搜索选择下拉（默认 hidden，仅点击展开）
      const curAuthorHit = allAuthors.find((a) => a.authorId === curAuthorId);
      const curAuthorLabel = curAuthorId
        ? `@${(curAuthorHit && curAuthorHit.authorName) || st.authorName || curAuthorId} ▾`
        : T("👥 作者名单 ▾");
      const aPickerWrap = el("div", "sc-author-picker-wrap");
      const aPickBtn = el("button", "mini sc-author-picker-btn" + (curAuthorId ? " on" : ""), curAuthorLabel);
      aPickBtn.type = "button";
      const aPickPop = el("div", "sc-author-picker-pop");
      aPickPop.hidden = true;

      const aNote = el("div", "sc-author-picker-note", T("综合排序：作品×10 + 点赞×5 + 阅读×0.2（共 {n} 位作者）", { n: allAuthors.length }));
      const aPickInp = document.createElement("input");
      aPickInp.type = "text";
      aPickInp.className = "sc-tag-picker-inp";
      aPickInp.placeholder = T("搜索作者名…");
      const aPickList = el("div", "sc-tag-picker-list");

      const fillAuthorList = (kw) => {
        aPickList.innerHTML = "";
        const q = String(kw || "").trim().toLowerCase();
        const clearOpt = el("button", "sc-author-row" + (!curAuthorId ? " on" : ""));
        clearOpt.type = "button";
        const clMain = el("div", "sc-author-row-main");
        clMain.appendChild(el("span", "sc-author-row-name", T("全部作者")));
        clearOpt.appendChild(clMain);
        clearOpt.appendChild(el("span", "muted", T("{n} 条", { n: facetsBody().total || 0 })));
        clearOpt.onclick = () => {
          aPickPop.hidden = true;
          applyAuthorFilter("", "");
        };
        aPickList.appendChild(clearOpt);

        const hits = allAuthors.filter((a) => !q || a.authorName.toLowerCase().includes(q));
        if (!hits.length) {
          aPickList.appendChild(el("div", "muted", T("无匹配作者")));
          return;
        }
        for (const au of hits) {
          const isOn = curAuthorId && au.authorId === curAuthorId;
          const rk = rankMap.get(au.authorId) || 0;
          const rkPrefix = rk === 1 ? "🥇 " : rk === 2 ? "🥈 " : rk === 3 ? "🥉 " : `#${rk} `;
          const row = el("button", "sc-author-row" + (isOn ? " on" : ""));
          row.type = "button";
          const mainCol = el("div", "sc-author-row-main");
          mainCol.appendChild(el("span", "sc-author-row-name", `${rkPrefix}@${au.authorName}`));
          mainCol.appendChild(el("span", "sc-author-row-stats", T("作品 {c} · 👍 {l} · 👁 {v}", { c: au.count, l: au.likes, v: au.views })));
          row.appendChild(mainCol);
          row.appendChild(el("span", "sc-author-score", String(au.score)));
          row.onclick = () => {
            aPickPop.hidden = true;
            if (isOn) applyAuthorFilter("", "");
            else applyAuthorFilter(au.authorId, au.authorName);
          };
          aPickList.appendChild(row);
        }
      };

      const outsideAuthorClose = (ev) => {
        if (!aPickerWrap.isConnected) {
          document.removeEventListener("mousedown", outsideAuthorClose);
          return;
        }
        if (!aPickerWrap.contains(ev.target)) {
          aPickPop.hidden = true;
          document.removeEventListener("mousedown", outsideAuthorClose);
        }
      };

      aPickBtn.onclick = () => {
        const willOpen = aPickPop.hidden;
        aPickPop.hidden = !willOpen;
        if (willOpen) {
          aPickInp.value = "";
          fillAuthorList("");
          document.addEventListener("mousedown", outsideAuthorClose);
          requestAnimationFrame(() => aPickInp.focus());
        } else {
          document.removeEventListener("mousedown", outsideAuthorClose);
        }
      };
      aPickInp.addEventListener("input", () => fillAuthorList(aPickInp.value));
      aPickInp.addEventListener("keydown", (ev) => {
        if (ev.key === "Escape") {
          ev.stopPropagation();
          aPickPop.hidden = true;
          document.removeEventListener("mousedown", outsideAuthorClose);
        } else if (ev.key === "Enter") {
          const q = aPickInp.value.trim().toLowerCase();
          const hit = allAuthors.find((a) => !q || a.authorName.toLowerCase().includes(q));
          if (hit) {
            aPickPop.hidden = true;
            document.removeEventListener("mousedown", outsideAuthorClose);
            applyAuthorFilter(hit.authorId, hit.authorName);
          }
        }
      });

      aPickPop.appendChild(aNote);
      aPickPop.appendChild(aPickInp);
      aPickPop.appendChild(aPickList);
      aPickerWrap.appendChild(aPickBtn);
      aPickerWrap.appendChild(aPickPop);
      authorsBar.appendChild(aPickerWrap);
      body.appendChild(authorsBar);
    }

    // 选中具体模型时，在右侧内容顶部展示工作流筛选芯片（工作流体现在具体内容中）
    if (st.nodeKind) {
      const wfs = workflowsForNode(st.nodeKind);
      if (wfs.length) {
        const wfBar = el("div", "sc-wf-filter-bar");
        wfBar.appendChild(el("span", "sc-wf-filter-lbl", T("工作流：")));
        const allChip = el("button", "mini sc-wf-chip" + (!st.workflowKey ? " on" : ""), T("全部"));
        allChip.type = "button";
        allChip.onclick = () => {
          saveState({ workflowKey: "", page: 1, scrollTop: 0 });
          loadList();
        };
        wfBar.appendChild(allChip);
        for (const wf of wfs) {
          const ch = el("button", "mini sc-wf-chip" + (st.workflowKey === wf.key ? " on" : ""), wf.label + (wf.count > 0 ? ` (${wf.count})` : ""));
          ch.type = "button";
          ch.onclick = () => {
            const nextWf = st.workflowKey === wf.key ? "" : wf.key;
            saveState({ workflowKey: nextWf, page: 1, scrollTop: 0 });
            loadList();
          };
          wfBar.appendChild(ch);
        }
        body.appendChild(wfBar);
      }
    }

    const items = Array.isArray(listData.items) ? listData.items : [];
    const totalCount = Math.max(0, Number(listData.total) || 0);
    const pageSizeNow = Number(listData.pageSize) || 24;
    const totalPagesNow = Math.max(1, Math.ceil(totalCount / pageSizeNow));

    /* 页码越界：筛选 / 排序 / 删除之后总数变少，旧状态还停在第 N 页 ——
       服务端照旧回空列表，不修正就会显示「当前分类下还没有作品」，可实际有内容。 */
    if (!items.length && totalCount > 0 && (Number(st.page) || 1) > 1) {
      saveState({ page: 1, scrollTop: 0 });
      setTimeout(() => loadList(), 0);
      return;
    }

    /* 内容数量恒定显示：以前「共 N 条」只做在分页器里，单页（totalPages === 1）
       时整条数量就消失了 —— 用户看到的就是「展示区未正确显示内容数量」。 */
    body.appendChild(el("div", "sc-count-line", T("共 {n} 条", { n: totalCount })));

    if (!items.length) {
      const empty = el("div", "sc-empty");
      empty.innerHTML = "";
      empty.appendChild(el("div", "", T("当前分类下还没有作品")));
      empty.appendChild(el("div", "", T("你可以点击左侧「＋ 上传到展示区」（支持本地节点与云模型），或在本地画布节点右键选择「发布到展示区…」。")));
      body.appendChild(empty);
      return;
    }

    const grid = el("div", "sc-grid");
    for (const it of items) {
      const card = el("div", "sc-card");
      card.onclick = () => {
        detailItem = null;
        saveState({ detailId: it.id });
        loadDetail(it.id);
      };

      const cover = el("div", "sc-card-cover");
      if (it.hasThumb) {
        const img = document.createElement("img");
        img.alt = it.title || "";
        img.loading = "lazy";
        resolveThumbIntoImg(img, it);
        cover.appendChild(img);
      } else {
        const ph = el("div", "sc-card-ph");
        const ico = it.category === "video" ? "🎬" : it.category === "speech" ? "🎙" : it.category === "music" ? "🎵" : "🖼";
        ph.appendChild(el("div", "sc-card-ph-ico", ico));
        ph.appendChild(el("div", "", it.nodeLabel || it.nodeKind));
        cover.appendChild(ph);
      }

      const badges = el("div", "sc-card-badges");
      badges.appendChild(el("span", "sc-badge", it.nodeLabel || it.nodeKind));
      const seedText = it.seederCount > 0
        ? T("● {n} 节点", { n: it.seederCount })
        : T("○ 仅元信息");
      badges.appendChild(el("span", "sc-seed-badge" + (it.seederCount > 0 ? " online" : ""), seedText));
      cover.appendChild(badges);
      card.appendChild(cover);

      const cBody = el("div", "sc-card-body");
      cBody.appendChild(el("div", "sc-card-title", it.title));
      const subRow = el("div", "sc-card-sub");
      subRow.appendChild(el("span", "", `${it.workflowLabel || T("默认模式")} · `));
      const aLink = el("button", "sc-author-link", `@${it.authorName || "匿名"}`);
      aLink.type = "button";
      aLink.title = T("查看该作者全部作品");
      aLink.onclick = (ev) => {
        ev.stopPropagation();
        if (!it.authorId) return;
        detailItem = null;
        saveState({
          tab: st.tab === "mine" ? "all" : st.tab,
          authorId: it.authorId,
          authorName: it.authorName || "匿名",
          detailId: "",
          page: 1,
          scrollTop: 0,
        });
        loadList();
      };
      subRow.appendChild(aLink);
      cBody.appendChild(subRow);
      cBody.appendChild(el("div", "sc-card-prompt", it.promptPreview || T("（无提示词，查看参数与指南）")));

      const foot = el("div", "sc-card-foot");
      const leftStats = el("span", "", `👍 ${it.likesCount || 0} · 👁 ${it.views || 0}`);
      foot.appendChild(leftStats);
      if (window.MtComments && typeof window.MtComments.cardEl === "function") {
        /* cardEl 在「无评分且无评论」时返回 null（见 app-comments.js 的注释）：
           直接 appendChild(null) 会抛 TypeError，整张列表渲染中断、画廊一片空白。 */
        const ratingEl = window.MtComments.cardEl(it, { kind: "showcase", id: it.id }, { empty: T("暂无评价") });
        if (ratingEl) foot.appendChild(ratingEl);
      }
      cBody.appendChild(foot);

      card.appendChild(cBody);
      grid.appendChild(card);
    }
    body.appendChild(grid);

    // 分页（只有多于一页才出现翻页按钮；总条数已在列表上方恒显）
    if (totalPagesNow > 1) {
      const pager = el("div", "sc-pager");
      const prev = el("button", "mini", T("上一页"));
      prev.disabled = st.page <= 1;
      prev.onclick = () => {
        saveState({ page: Math.max(1, (st.page || 1) - 1), scrollTop: 0 });
        loadList();
      };
      const next = el("button", "mini", T("下一页"));
      next.disabled = st.page >= totalPagesNow;
      next.onclick = () => {
        saveState({ page: Math.min(totalPagesNow, (st.page || 1) + 1), scrollTop: 0 });
        loadList();
      };
      pager.appendChild(prev);
      pager.appendChild(el("span", "", T("第 {a} / {b} 页", { a: st.page, b: totalPagesNow })));
      pager.appendChild(next);
      body.appendChild(pager);
    }

    if (st.scrollTop > 0) {
      requestAnimationFrame(() => {
        if (body.isConnected) body.scrollTop = st.scrollTop;
      });
    }
  }

  function releaseStageMediaHandles() {
    try {
      const stage = document.getElementById("scDetailMediaStage");
      if (!stage) return;
      for (const m of stage.querySelectorAll("video, audio")) {
        try { m.pause(); } catch {}
        try { m.removeAttribute("src"); } catch {}
        try { m.src = ""; } catch {}
        try { m.load(); } catch {}
      }
    } catch {}
  }

  async function confirmAndRemoveCachedFile(item, fileMeta, cached, opts) {
    if (!fileMeta || !fileMeta.sha256 || !window.api || !window.api.showcaseCacheRemove) return false;
    const o = opts || {};
    const effSize = Math.max(Number(cached && cached.size) || 0, Number(fileMeta.size) || 0);
    const msg = T(
      "确定移除「{name}」（{size}）？\n\n将直接删除本机缓存文件，且不再继续通过 P2P 分享给他人。之后如需查看可再次拉取。",
      { name: fileMeta.name || T("该内容"), size: fmtBytesLocal(effSize) },
    );
    const ok = typeof confirmDialog === "function"
      ? await confirmDialog(msg, { defaultCancel: true })
      : true;
    if (!ok) return false;

    if (o.isPrimary) {
      releaseStageMediaHandles();
      await new Promise((r) => setTimeout(r, 80));
    }

    const r = await window.api.showcaseCacheRemove([fileMeta.sha256]);
    if (r && r.ok) {
      p2pStatus = r;
      renderP2pPill();
      fetchedLocalPaths.delete(fileMeta.sha256);
      activeFileProgress.delete(fileMeta.sha256);
      renderMediaStageOnly();
      if (typeof o.onRemoved === "function") o.onRemoved();
      toastSafe(T("已删除本地缓存并停止分享给他人"), "ok");
      return true;
    }
    toastSafe((r && r.error) || T("移除缓存失败"), "err");
    return false;
  }

  function renderMediaStageOnly() {
    const stage = document.getElementById("scDetailMediaStage");
    const bar = document.getElementById("scDetailP2pBar");
    if (!stage || !bar || !detailItem) return;
    paintMediaStage(stage, bar, detailItem);
  }

  function paintMediaStage(stage, bar, item) {
    stage.innerHTML = "";
    bar.innerHTML = "";
    const files = item.bundle && Array.isArray(item.bundle.files) ? item.bundle.files : [];
    const primary = files.find((f) => f && f.role === "output") || files[0];

    if (!primary) {
      if (item.hasThumb) {
        const img = document.createElement("img");
        resolveThumbIntoImg(img, item);
        stage.appendChild(img);
      } else {
        stage.appendChild(el("div", "sc-card-ph", T("纯参数与提示词方案（无附带媒体文件）")));
      }
      bar.appendChild(el("span", "muted", T("纯配置/提示词方案，可直接复制到画布使用")));
      return;
    }

    const cached = fetchedLocalPaths.get(primary.sha256);
    const prog = activeFileProgress.get(primary.sha256);

    if (cached && cached.ok && cached.path) {
      const url = toFileUrl(cached.path);
      if (primary.kind === "video") {
        const v = document.createElement("video");
        v.src = url;
        v.controls = true;
        v.preload = "metadata";
        stage.appendChild(v);
      } else if (primary.kind === "audio") {
        const a = document.createElement("audio");
        a.src = url;
        a.controls = true;
        stage.appendChild(a);
      } else {
        const img = document.createElement("img");
        img.src = url;
        img.alt = item.title || "";
        stage.appendChild(img);
      }
      bar.appendChild(el("span", "", `✅ ${T("已缓存本机并静默做种")} · ${primary.name} (${fmtBytesLocal(primary.size)})`));
      const openBtn = el("button", "mini", T("打开位置"));
      openBtn.onclick = () => {
        if (window.api && window.api.shellShowItem) window.api.shellShowItem(cached.path);
      };
      bar.appendChild(openBtn);
      if (canRemoveCachedFile(item, primary, cached)) {
        const rmBtn = el("button", "mini danger", T("移除缓存"));
        rmBtn.type = "button";
        rmBtn.title = T("直接删除本机缓存并不再通过 P2P 分享给他人");
        rmBtn.onclick = () => confirmAndRemoveCachedFile(item, primary, cached, { isPrimary: true });
        bar.appendChild(rmBtn);
      }
      return;
    }

    // 还没拉通高清时先展示低清封面占位
    if (item.hasThumb) {
      const img = document.createElement("img");
      resolveThumbIntoImg(img, item);
      stage.appendChild(img);
    } else {
      stage.appendChild(el("div", "sc-card-ph", primary.name || T("等待 P2P 传输…")));
    }

    if (cached && cached.pending) {
      const pct = prog && prog.total > 0 ? Math.min(100, Math.round((prog.got / prog.total) * 100)) : 0;
      let msg;
      if (prog && prog.total > 0) {
        const parts = [
          T("正在通过 P2P 拉取高清产物… {pct}% ({got}/{tot})", {
            pct,
            got: fmtBytesLocal(prog.got),
            tot: fmtBytesLocal(prog.total),
          }),
        ];
        if (prog.activePeers > 1) parts.push(T("{n} 节点并行", { n: prog.activePeers }));
        if (prog.speedBps > 0) parts.push(fmtBytesLocal(prog.speedBps) + "/s");
        msg = parts.join(" · ");
      } else {
        msg = T("正在搜索在线分享节点并建立 P2P 连接…");
      }
      bar.appendChild(el("span", "", msg));
    } else if (cached && !cached.ok) {
      const hasPartial = Number(cached.partialGot) > 0 && Number(cached.partialTotal) > 0;
      const errPrefix = hasPartial
        ? T("传输中断（已保存断点 {pct}%：{got}/{tot}）", {
            pct: Math.min(99, Math.round((cached.partialGot / cached.partialTotal) * 100)),
            got: fmtBytesLocal(cached.partialGot),
            tot: fmtBytesLocal(cached.partialTotal),
          })
        : (cached.error || T("暂无在线种子"));
      bar.appendChild(el("span", "", `⚠ ${errPrefix}`));
      const retry = el("button", "mini primary", hasPartial ? T("继续断点续传") : T("重试 P2P 拉取"));
      retry.onclick = () => fetchFileViaP2p(primary, item.id);
      bar.appendChild(retry);
    } else {
      bar.appendChild(el("span", "", `${primary.name} (${fmtBytesLocal(primary.size)}) · ${T("在线节点: {n}", { n: item.seederCount || 0 })}`));
      const pullBtn = el("button", "mini primary", T("立即拉取高清"));
      pullBtn.onclick = () => fetchFileViaP2p(primary, item.id);
      bar.appendChild(pullBtn);
    }
  }

  function renderDetailInto(body, item) {
    const wrap = el("div", "sc-detail-wrap");

    /* 左列：媒体区 + P2P 状态 + 参考素材 */
    const left = el("div", "sc-detail-media-card");
    const stage = el("div", "sc-media-stage");
    stage.id = "scDetailMediaStage";
    const p2pBar = el("div", "sc-p2p-bar");
    p2pBar.id = "scDetailP2pBar";
    left.appendChild(stage);
    left.appendChild(p2pBar);
    paintMediaStage(stage, p2pBar, item);

    const refs = (item.bundle && Array.isArray(item.bundle.files) ? item.bundle.files : []).filter((f) => f && f.role === "ref");
    if (refs.length) {
      left.appendChild(el("div", "sc-block-head", T("参考素材（P2P 按需拉取）")));
      const refList = el("div", "sc-ref-list");
      for (const rf of refs) {
        const row = el("div", "sc-ref-item");
        const refreshRefRow = () => {
          row.innerHTML = "";
          row.appendChild(el("span", "", `${rf.kind === "audio" ? "🔊" : rf.kind === "video" ? "🎞" : "🖼"} ${rf.name} (${fmtBytesLocal(rf.size)})`));
          const curCached = fetchedLocalPaths.get(rf.sha256);
          if (curCached && curCached.ok && curCached.path) {
            const openBtn = el("button", "mini", T("打开位置"));
            openBtn.type = "button";
            openBtn.onclick = () => {
              if (window.api && window.api.shellShowItem) window.api.shellShowItem(curCached.path);
            };
            row.appendChild(openBtn);
            if (canRemoveCachedFile(item, rf, curCached)) {
              const rmBtn = el("button", "mini danger", T("移除缓存"));
              rmBtn.type = "button";
              rmBtn.title = T("直接删除本机缓存并不再通过 P2P 分享给他人");
              rmBtn.onclick = () => confirmAndRemoveCachedFile(item, rf, curCached, { isPrimary: false, onRemoved: refreshRefRow });
              row.appendChild(rmBtn);
            }
            return;
          }
          const btn = el("button", "mini", T("拉取并查看"));
          btn.type = "button";
          btn.onclick = async () => {
            btn.disabled = true;
            btn.textContent = T("拉取中…");
            const r = await fetchFileViaP2p(rf, item.id);
            btn.disabled = false;
            if (r && r.ok && r.path) {
              refreshRefRow();
              if (window.api && window.api.shellShowItem) window.api.shellShowItem(r.path);
            } else {
              btn.textContent = T("重试");
              toastSafe((r && r.error) || T("暂无在线种子"), "warn");
            }
          };
          row.appendChild(btn);
        };
        refreshRefRow();
        refList.appendChild(row);
      }
      left.appendChild(refList);
    }

    /* 右列：标题/动作 + 提示词 + 参数 + Markdown 指导 + 评论 */
    const right = el("div", "sc-detail-info-card");
    const head = el("div", "sc-detail-head");
    head.appendChild(el("div", "sc-detail-title", item.title));
    const meta = el("div", "sc-detail-meta");
    const dAuthorBtn = el("button", "sc-author-link", `@${item.authorName || "匿名"}`);
    dAuthorBtn.type = "button";
    dAuthorBtn.title = T("按作者「{name}」筛选", { name: item.authorName || "匿名" });
    dAuthorBtn.onclick = () => {
      if (!item.authorId) return;
      const curSt = getState();
      detailItem = null;
      saveState({
        tab: curSt.tab === "mine" ? "all" : curSt.tab,
        authorId: item.authorId,
        authorName: item.authorName || "匿名",
        detailId: "",
        page: 1,
        scrollTop: 0,
      });
      loadList();
    };
    meta.appendChild(dAuthorBtn);
    meta.appendChild(el("span", "", `· ${item.nodeLabel || item.nodeKind}`));
    if (item.workflowLabel) meta.appendChild(el("span", "", `· ${item.workflowLabel}`));
    meta.appendChild(el("span", "", `· ${fmtTimeLocal(item.createdAt)}`));
    meta.appendChild(el("span", "", `· 👁 ${item.views || 0}`));
    head.appendChild(meta);
    if (Array.isArray(item.tags) && item.tags.length) {
      const dTags = el("div", "sc-detail-tags");
      for (const tg of item.tags) {
        const chip = el("button", "sc-tag-chip", `#${tg}`);
        chip.type = "button";
        chip.title = T("按标签「{tag}」筛选", { tag: tg });
        chip.onclick = () => {
          detailItem = null;
          saveState({ tag: tg, detailId: "", page: 1, scrollTop: 0 });
          loadList();
        };
        dTags.appendChild(chip);
      }
      head.appendChild(dTags);
    }
    right.appendChild(head);

    const actions = el("div", "sc-detail-actions");
    const backBtn = el("button", "mini", "← " + T("返回列表"));
    backBtn.onclick = () => {
      detailItem = null;
      saveState({ detailId: "" });
      loadList();
    };
    const itemSpec = findNodeSpec(item.nodeKind);
    const canRepro = !itemSpec || !itemSpec.cloud || !!itemSpec.reproduceNodeKind;
    let reproBtn;
    if (canRepro) {
      reproBtn = el("button", "mini primary", "⚡ " + T("发送到画布复现"));
      reproBtn.onclick = () => reproduceToCanvas(item);
    } else {
      reproBtn = el("button", "mini primary", "📋 " + T("复制提示词与参数"));
      reproBtn.onclick = async () => {
        const bundleText = [
          `# ${item.title} (${item.nodeLabel || item.nodeKind})`,
          item.workflowLabel ? `Workflow: ${item.workflowLabel}` : "",
          item.prompt ? `\nPrompt:\n${item.prompt}` : "",
          item.params && Object.keys(item.params).length ? `\nParams:\n${JSON.stringify(item.params, null, 2)}` : "",
        ].filter(Boolean).join("\n");
        if (typeof appClipboardWrite === "function") await appClipboardWrite(bundleText);
        toastSafe(T("已复制云模型提示词与参数"), "ok");
      };
    }

    const likeBtn = el("button", "mini" + (item.liked ? " on" : ""), `👍 ${item.likesCount || 0}`);
    likeBtn.onclick = async () => {
      if (!isSignedIn()) {
        if (window.MTNodeAuth && window.MTNodeAuth.open) window.MTNodeAuth.open();
        return;
      }
      const r = await window.api.showcaseLike(item.id);
      const d = (r && r.data) || r;
      if (d && d.ok) {
        item.liked = !!d.liked;
        item.likesCount = d.likesCount;
        likeBtn.classList.toggle("on", item.liked);
        likeBtn.textContent = `👍 ${item.likesCount || 0}`;
      }
    };

    const favBtn = el("button", "mini" + (item.favorited ? " on" : ""), (item.favorited ? "★ " : "☆ ") + T("收藏") + ` (${item.favoritesCount || 0})`);
    favBtn.onclick = async () => {
      if (!isSignedIn()) {
        if (window.MTNodeAuth && window.MTNodeAuth.open) window.MTNodeAuth.open();
        return;
      }
      const r = await window.api.showcaseFavorite(item.id);
      const d = (r && r.data) || r;
      if (d && d.ok) {
        item.favorited = !!d.favorited;
        item.favoritesCount = d.favoritesCount;
        favBtn.classList.toggle("on", item.favorited);
        favBtn.textContent = (item.favorited ? "★ " : "☆ ") + T("收藏") + ` (${item.favoritesCount || 0})`;
      }
    };

    actions.appendChild(backBtn);
    actions.appendChild(reproBtn);
    actions.appendChild(likeBtn);
    actions.appendChild(favBtn);

    if (window.MtTips && typeof window.MtTips.buttonEl === "function") {
      actions.appendChild(
        window.MtTips.buttonEl(
          { kind: "showcase", id: item.id },
          { title: item.title, totalYuan: item.tipsTotalYuan || 0 },
        ),
      );
    }

    if (item.canEdit) {
      const editBtn = el("button", "mini", T("编辑"));
      editBtn.onclick = () => openPublishModal({ mode: "edit", item });
      actions.appendChild(editBtn);
    }
    if (item.canDelete) {
      const delBtn = el("button", "mini danger", T("删除"));
      delBtn.onclick = async () => {
        const ok = typeof confirmDialog === "function"
          ? await confirmDialog(T("确定删除展示区作品「{title}」？删除后无法恢复。", { title: item.title }), { defaultCancel: true })
          : true;
        if (!ok) return;
        const r = await window.api.showcaseDelete(item.id);
        if (r && r.ok) {
          toastSafe(T("已删除"), "ok");
          detailItem = null;
          saveState({ detailId: "" });
          await refreshFacetsAndQuota();
          await loadList();
        } else {
          toastSafe((r && r.data && r.data.error) || (r && r.error) || T("删除失败"), "err");
        }
      };
      actions.appendChild(delBtn);
    }
    right.appendChild(actions);

    if (item.prompt) {
      const blk = el("div", "sc-block");
      const bh = el("div", "sc-block-head");
      bh.appendChild(el("span", "", T("提示词 (Prompt)")));
      const cp = el("button", "mini", T("复制"));
      cp.onclick = async () => {
        if (typeof appClipboardWrite === "function") await appClipboardWrite(item.prompt);
        toastSafe(T("已复制提示词"), "ok");
      };
      bh.appendChild(cp);
      blk.appendChild(bh);
      blk.appendChild(el("pre", "sc-prompt-pre", item.prompt));
      right.appendChild(blk);
    }

    if (item.negativePrompt) {
      const blk = el("div", "sc-block");
      blk.appendChild(el("div", "sc-block-head", T("负向提示词 (Negative Prompt)")));
      blk.appendChild(el("pre", "sc-prompt-pre", item.negativePrompt));
      right.appendChild(blk);
    }

    const params = item.params && typeof item.params === "object" ? item.params : {};
    const paramEntries = Object.entries(params);
    if (paramEntries.length) {
      const blk = el("div", "sc-block");
      const bh = el("div", "sc-block-head");
      bh.appendChild(el("span", "", T("工作流与节点参数")));
      const cpJson = el("button", "mini", T("复制 JSON"));
      cpJson.onclick = async () => {
        if (typeof appClipboardWrite === "function") await appClipboardWrite(JSON.stringify(params, null, 2));
        toastSafe(T("已复制参数 JSON"), "ok");
      };
      bh.appendChild(cpJson);
      blk.appendChild(bh);
      const grid = el("div", "sc-params-grid");
      for (const [k, v] of paramEntries) {
        const kv = el("div", "sc-param-kv");
        kv.appendChild(el("div", "sc-param-k", k));
        kv.appendChild(el("div", "sc-param-v", typeof v === "object" ? JSON.stringify(v) : String(v)));
        grid.appendChild(kv);
      }
      blk.appendChild(grid);
      right.appendChild(blk);
    }

    if (item.guideMd) {
      const blk = el("div", "sc-block");
      blk.appendChild(el("div", "sc-block-head", T("创作思路与参考指导")));
      const mdBox = el("div", "sc-guide-md");
      if (window.MTRender && typeof window.MTRender.toHtml === "function") {
        mdBox.innerHTML = window.MTRender.toHtml(item.guideMd);
      } else {
        mdBox.textContent = item.guideMd;
      }
      blk.appendChild(mdBox);
      right.appendChild(blk);
    }

    if (window.MtComments && typeof window.MtComments.mount === "function") {
      const chost = el("div", "sc-comments-host");
      right.appendChild(chost);
      window.MtComments.mount(chost, { kind: "showcase", id: item.id }, { title: item.title });
    }

    wrap.appendChild(left);
    wrap.appendChild(right);
    body.appendChild(wrap);
  }

  /* ── 持久化弹窗辅助（严禁点外部关闭） ── */
  function closeModal() {
    if (modalEl && modalEl.parentNode) modalEl.parentNode.removeChild(modalEl);
    modalEl = null;
  }

  function createPersistentModal(titleText, opts) {
    closeModal();
    const o = opts || {};
    const backdrop = el("div", "sc-modal-backdrop");
    backdrop.id = "scModalBackdrop";
    backdrop.setAttribute("role", "dialog");
    backdrop.setAttribute("aria-modal", "true");
    const box = el("div", "sc-modal-box");
    const head = el("div", "sc-modal-head");
    const titleEl = el("span", "sc-modal-title", titleText);
    head.appendChild(titleEl);
    const rightGroup = el("div", "sc-modal-head-right");
    if (o.headRight) {
      const list = Array.isArray(o.headRight) ? o.headRight : [o.headRight];
      for (const node of list) {
        if (node) rightGroup.appendChild(node);
      }
    }
    const closeBtn = el("button", "mini ghost", "✕");
    closeBtn.type = "button";
    closeBtn.onclick = closeModal;
    rightGroup.appendChild(closeBtn);
    head.appendChild(rightGroup);
    const body = el("div", "sc-modal-body");
    const foot = el("div", "sc-modal-foot");
    box.appendChild(head);
    box.appendChild(body);
    box.appendChild(foot);
    backdrop.appendChild(box);
    document.body.appendChild(backdrop);
    modalEl = backdrop;
    return { backdrop, head, body, foot };
  }

  async function captureVideoThumbBase64(filePath) {
    return new Promise((resolve) => {
      try {
        const v = document.createElement("video");
        v.muted = true;
        v.playsInline = true;
        v.preload = "auto";
        v.src = toFileUrl(filePath);
        const timer = setTimeout(() => { cleanup(); resolve(null); }, 4500);
        const cleanup = () => {
          clearTimeout(timer);
          try { v.src = ""; } catch {}
        };
        v.onloadeddata = () => {
          try {
            v.currentTime = Math.min(0.4, (v.duration || 1) * 0.1);
          } catch {
            draw();
          }
        };
        v.onseeked = draw;
        v.onerror = () => { cleanup(); resolve(null); };
        function draw() {
          try {
            const w = v.videoWidth || 480;
            const h = v.videoHeight || 270;
            const scale = Math.min(1, 480 / Math.max(w, h));
            const cv = document.createElement("canvas");
            cv.width = Math.max(1, Math.round(w * scale));
            cv.height = Math.max(1, Math.round(h * scale));
            const ctx = cv.getContext("2d");
            ctx.drawImage(v, 0, 0, cv.width, cv.height);
            const dataUrl = cv.toDataURL("image/jpeg", 0.72);
            cleanup();
            resolve({ thumbBase64: dataUrl, thumbMime: "image/jpeg" });
          } catch {
            cleanup();
            resolve(null);
          }
        }
      } catch {
        resolve(null);
      }
    });
  }

  /* ── 上传 / 编辑弹窗（支持从画布节点预填） ── */
  async function openPublishModal(optsPub) {
    if (!isSignedIn()) {
      if (window.MTNodeAuth && typeof window.MTNodeAuth.open === "function") {
        window.MTNodeAuth.open();
      } else {
        toastSafe(T("请先登录账户"), "warn");
      }
      return;
    }
    await ensureCatalog();
    const o = optsPub || {};
    const isEdit = o.mode === "edit" && o.item;
    const pre = o.prefill || {};
    const it = isEdit ? o.item : null;

    // 媒体与参考文件状态（供 AI 填充与发布共用）
    let stagedOutput = pre.outputFile || null; // { path, name, thumbBase64, thumbMime }
    const stagedRefs = Array.isArray(pre.refFiles) ? pre.refFiles.slice() : [];
    let pickedThumb = pre.thumb || null;

    // 右上角 Agent 智能填充栏（选择模型默认来自设置；无思考快速填充；严禁覆盖已填内容）
    const agentBar = el("div", "sc-agent-bar");
    const agentSel = document.createElement("select");
    agentSel.className = "sc-agent-model-sel";
    agentSel.id = "scAgentModelSel";
    agentSel.title = T("选择用于智能填充的文本 / 视觉模型（默认跟随设置中的默认模型）");
    const agentState = pickDefaultAgentSelection();
    if (agentState.groups.length) {
      for (const g of agentState.groups) {
        if (!g || !Array.isArray(g.models) || !g.models.length) continue;
        const og = document.createElement("optgroup");
        og.label = g.name || g.id;
        for (const m of g.models) {
          const op = document.createElement("option");
          op.value = g.id + "::" + m;
          op.textContent = String(m);
          og.appendChild(op);
        }
        agentSel.appendChild(og);
      }
      if (agentState.selected) agentSel.value = agentState.selected;
    } else {
      const op = document.createElement("option");
      op.value = "";
      op.textContent = T("未配置可用模型");
      agentSel.appendChild(op);
    }

    const agentFillBtn = el("button", "mini primary sc-agent-fill-btn", T("✦ AI 填充"));
    agentFillBtn.type = "button";
    agentFillBtn.id = "scAgentFillBtn";
    agentFillBtn.title = T("无思考快速根据图像与上下文填充（已有内容仅追加不覆盖）");
    agentBar.appendChild(agentSel);
    agentBar.appendChild(agentFillBtn);

    const { body, foot } = createPersistentModal(
      isEdit ? T("编辑展示区作品") : T("上传到展示区（P2P 分享）"),
      { headRight: agentBar },
    );
    const st = getState();

    const initCat = (it && it.category) || pre.category || st.category || "image";
    const initNode = (it && it.nodeKind) || pre.nodeKind || st.nodeKind || (nodeList(initCat)[0] && nodeList(initCat)[0].kind) || "";
    const initWf = (it && it.workflowKey) || pre.workflowKey || st.workflowKey || "";

    const rowCatNode = el("div", "sc-form-row-2");
    const catCol = el("label", "sc-form-row");
    catCol.appendChild(el("span", "", T("大分类")));
    const catSel = document.createElement("select");
    for (const c of catList()) {
      const op = document.createElement("option");
      op.value = c.id;
      op.textContent = `${c.icon || ""} ${T(c.label)}`;
      catSel.appendChild(op);
    }
    catSel.value = initCat;
    catCol.appendChild(catSel);

    const nodeCol = el("label", "sc-form-row");
    nodeCol.appendChild(el("span", "", T("模型（最小单位）")));
    const nodeSel = document.createElement("select");
    nodeCol.appendChild(nodeSel);
    rowCatNode.appendChild(catCol);
    rowCatNode.appendChild(nodeCol);
    body.appendChild(rowCatNode);

    const cloudHintBox = el("div", "sc-cloud-hint");
    cloudHintBox.hidden = true;
    cloudHintBox.textContent = T("该模型为云模型（仅可通过展示区页面添加，无法从画布上传）。您选择的产物与参考素材将自动保存至本机缓存用于 P2P 静默分享，不会上传原文件至云服务器。");
    body.appendChild(cloudHintBox);

    const rowWfTitle = el("div", "sc-form-row-2");
    const wfCol = el("label", "sc-form-row");
    wfCol.appendChild(el("span", "", T("工作流 / 模式（体现于内容中）")));
    const wfSel = document.createElement("select");
    wfCol.appendChild(wfSel);

    const titleCol = el("label", "sc-form-row");
    titleCol.appendChild(el("span", "", T("作品标题（必填）")));
    const titleInp = document.createElement("input");
    titleInp.type = "text";
    titleInp.placeholder = T("例如：赛博朋克雨夜人像 · 8步直出");
    titleInp.value = (it && it.title) || pre.title || "";
    titleCol.appendChild(titleInp);
    rowWfTitle.appendChild(wfCol);
    rowWfTitle.appendChild(titleCol);
    body.appendChild(rowWfTitle);

    function syncCloudHint() {
      const spec = findNodeSpec(nodeSel.value);
      cloudHintBox.hidden = !(spec && spec.cloud);
    }

    function refillNodes(selNode) {
      nodeSel.innerHTML = "";
      const list = nodeList(catSel.value);
      const localList = list.filter((n) => !n.cloud);
      const cloudList = list.filter((n) => !!n.cloud);
      if (localList.length) {
        const og = document.createElement("optgroup");
        og.label = T("本地模型");
        for (const nd of localList) {
          const op = document.createElement("option");
          op.value = nd.kind;
          op.textContent = T(nd.label);
          og.appendChild(op);
        }
        nodeSel.appendChild(og);
      }
      if (cloudList.length) {
        const og = document.createElement("optgroup");
        og.label = T("云模型（仅展示区添加 · 产物本地分享）");
        for (const nd of cloudList) {
          const op = document.createElement("option");
          op.value = nd.kind;
          op.textContent = "☁ " + T(nd.label);
          og.appendChild(op);
        }
        nodeSel.appendChild(og);
      }
      if (selNode && list.some((n) => n.kind === selNode)) nodeSel.value = selNode;
      syncCloudHint();
      refillWorkflows(initWf);
    }
    function refillWorkflows(selWf) {
      wfSel.innerHTML = "";
      const list = workflowsForNode(nodeSel.value);
      const noneOp = document.createElement("option");
      noneOp.value = "";
      noneOp.textContent = T("默认 / 通用");
      wfSel.appendChild(noneOp);
      for (const wf of list) {
        const op = document.createElement("option");
        op.value = wf.key;
        op.textContent = wf.label;
        wfSel.appendChild(op);
      }
      if (selWf && list.some((w) => w.key === selWf)) wfSel.value = selWf;
      else if (list[0] && !selWf) wfSel.value = list[0].key;
    }
    catSel.onchange = () => refillNodes("");
    nodeSel.onchange = () => {
      syncCloudHint();
      refillWorkflows("");
    };
    refillNodes(initNode);

    const promptRow = el("label", "sc-form-row");
    promptRow.appendChild(el("span", "", T("提示词 (Prompt)")));
    const promptTa = document.createElement("textarea");
    promptTa.rows = 3;
    promptTa.value = (it && it.prompt) || pre.prompt || "";
    promptRow.appendChild(promptTa);
    body.appendChild(promptRow);

    const paramsRow = el("label", "sc-form-row");
    paramsRow.appendChild(el("span", "", T("工作流参数 JSON（已自动过滤密钥与本地路径）")));
    const paramsTa = document.createElement("textarea");
    paramsTa.rows = 4;
    paramsTa.value = JSON.stringify((it && it.params) || pre.params || {}, null, 2);
    paramsRow.appendChild(paramsTa);
    body.appendChild(paramsRow);

    const guideRow = el("label", "sc-form-row");
    guideRow.appendChild(el("span", "", T("创作心得与使用指导 (支持 Markdown)")));
    const guideTa = document.createElement("textarea");
    guideTa.rows = 3;
    guideTa.placeholder = T("可写参数调优经验、参考图说明、注意事项…");
    guideTa.value = (it && it.guideMd) || pre.guideMd || "";
    guideRow.appendChild(guideTa);
    body.appendChild(guideRow);

    const tagsRow = el("div", "sc-form-row");
    tagsRow.appendChild(el("span", "", T("标签（可从下拉快捷选择，或输入后回车自定义添加，最多 12 个）")));
    let selectedTags = normalizeTagList(
      it && Array.isArray(it.tags) ? it.tags : (Array.isArray(pre.tags) ? pre.tags : []),
      12,
    );
    const tagEditor = el("div", "sc-tag-editor");
    const tagChipsWrap = el("div", "sc-tag-chips");
    const tagInputRow = el("div", "sc-tag-input-row");
    const tagNewInp = document.createElement("input");
    tagNewInp.type = "text";
    tagNewInp.id = "scTagNewInp";
    tagNewInp.placeholder = T("搜索热门标签或输入新标签按 Enter 添加…");
    const tagAddBtn = el("button", "mini", T("＋ 添加"));
    tagAddBtn.type = "button";
    const tagDropBtn = el("button", "mini", T("▾ 快捷选择"));
    tagDropBtn.type = "button";
    const tagDrop = el("div", "sc-tag-drop");
    tagDrop.hidden = true;

    function getQuickTagCandidates() {
      const map = new Map();
      for (const itemTag of sortedCommunityTags()) {
        map.set(itemTag.tag.toLowerCase(), itemTag);
      }
      for (const fb of FALLBACK_POPULAR_TAGS) {
        const k = fb.toLowerCase();
        if (!map.has(k)) map.set(k, { tag: fb, count: 0 });
      }
      return Array.from(map.values()).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, "zh-Hans-CN"));
    }

    function renderSelectedTags() {
      tagChipsWrap.innerHTML = "";
      if (!selectedTags.length) {
        tagChipsWrap.appendChild(el("span", "muted", T("尚未选择标签")));
        return;
      }
      for (const tg of selectedTags) {
        const chip = el("span", "sc-edit-chip");
        chip.appendChild(el("span", "", "#" + tg));
        const rm = el("button", "sc-edit-chip-x", "×");
        rm.type = "button";
        rm.title = T("移除标签");
        rm.onclick = () => {
          selectedTags = selectedTags.filter((x) => x.toLowerCase() !== tg.toLowerCase());
          renderSelectedTags();
          if (!tagDrop.hidden) renderTagDrop();
        };
        chip.appendChild(rm);
        tagChipsWrap.appendChild(chip);
      }
    }

    function addTagsFromRaw(rawVal) {
      const incoming = normalizeTagList(rawVal, 12);
      if (!incoming.length) return false;
      const before = selectedTags.length;
      selectedTags = normalizeTagList([].concat(selectedTags, incoming), 12);
      renderSelectedTags();
      if (!tagDrop.hidden) renderTagDrop();
      return selectedTags.length > before;
    }

    function renderTagDrop() {
      tagDrop.innerHTML = "";
      const q = tagNewInp.value.trim();
      const qLower = q.toLowerCase();
      const selSet = new Set(selectedTags.map((x) => x.toLowerCase()));
      const candidates = getQuickTagCandidates();

      if (q && !selSet.has(qLower) && !candidates.some((c) => c.tag.toLowerCase() === qLower)) {
        const createOpt = el("button", "sc-tag-picker-opt");
        createOpt.type = "button";
        createOpt.appendChild(el("span", "", T("＋ 添加新标签「{tag}」", { tag: q })));
        createOpt.appendChild(el("span", "muted", "Enter"));
        createOpt.onclick = () => {
          addTagsFromRaw(q);
          tagNewInp.value = "";
          renderTagDrop();
          tagNewInp.focus();
        };
        tagDrop.appendChild(createOpt);
      }

      const hits = candidates.filter((c) => !qLower || c.tag.toLowerCase().includes(qLower));
      if (!hits.length) {
        tagDrop.appendChild(el("div", "muted", T("输入标签名后按 Enter 即可直接创建")));
        return;
      }
      for (const c of hits.slice(0, 60)) {
        const active = selSet.has(c.tag.toLowerCase());
        const opt = el("button", "sc-tag-picker-opt" + (active ? " on" : ""));
        opt.type = "button";
        opt.appendChild(el("span", "", (active ? "✓ #" : "#") + c.tag));
        opt.appendChild(el("span", "muted", c.count > 0 ? String(c.count) : T("推荐")));
        opt.onclick = () => {
          if (active) {
            selectedTags = selectedTags.filter((x) => x.toLowerCase() !== c.tag.toLowerCase());
          } else {
            selectedTags = normalizeTagList([].concat(selectedTags, [c.tag]), 12);
          }
          renderSelectedTags();
          renderTagDrop();
        };
        tagDrop.appendChild(opt);
      }
    }

    const outsideEditTagDrop = (ev) => {
      if (!tagEditor.isConnected) {
        document.removeEventListener("mousedown", outsideEditTagDrop);
        return;
      }
      if (!tagEditor.contains(ev.target)) {
        tagDrop.hidden = true;
        document.removeEventListener("mousedown", outsideEditTagDrop);
      }
    };

    function setTagDropOpen(openIt) {
      tagDrop.hidden = !openIt;
      if (openIt) {
        renderTagDrop();
        document.addEventListener("mousedown", outsideEditTagDrop);
      } else {
        document.removeEventListener("mousedown", outsideEditTagDrop);
      }
    }

    tagAddBtn.onclick = () => {
      if (!tagNewInp.value.trim()) {
        setTagDropOpen(tagDrop.hidden);
        return;
      }
      addTagsFromRaw(tagNewInp.value);
      tagNewInp.value = "";
      if (!tagDrop.hidden) renderTagDrop();
      tagNewInp.focus();
    };
    tagDropBtn.onclick = () => {
      setTagDropOpen(tagDrop.hidden);
      if (!tagDrop.hidden) tagNewInp.focus();
    };
    tagNewInp.addEventListener("focus", () => setTagDropOpen(true));
    tagNewInp.addEventListener("input", () => {
      if (tagDrop.hidden) setTagDropOpen(true);
      else renderTagDrop();
    });
    tagNewInp.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter" || ev.key === "," || ev.key === "，") {
        ev.preventDefault();
        if (tagNewInp.value.trim()) {
          addTagsFromRaw(tagNewInp.value);
          tagNewInp.value = "";
          renderTagDrop();
        }
      } else if (ev.key === "Escape" && !tagDrop.hidden) {
        ev.stopPropagation();
        setTagDropOpen(false);
      }
    });

    tagInputRow.appendChild(tagNewInp);
    tagInputRow.appendChild(tagAddBtn);
    tagInputRow.appendChild(tagDropBtn);
    tagEditor.appendChild(tagChipsWrap);
    tagEditor.appendChild(tagInputRow);
    tagEditor.appendChild(tagDrop);
    tagsRow.appendChild(tagEditor);
    body.appendChild(tagsRow);
    renderSelectedTags();

    async function resolveModalVisionDataUrl() {
      if (pickedThumb && pickedThumb.thumbBase64) {
        return toImageDataUrl(pickedThumb.thumbBase64, pickedThumb.thumbMime);
      }
      if (stagedOutput && stagedOutput.path && stagedOutput.kind === "image" && window.api && window.api.showcaseStageFiles) {
        try {
          const sr = await window.api.showcaseStageFiles([{ path: stagedOutput.path, role: "output" }]);
          const f0 = sr && sr.files && sr.files[0];
          if (f0 && f0.thumbBase64) {
            pickedThumb = { thumbBase64: f0.thumbBase64, thumbMime: f0.thumbMime };
            return toImageDataUrl(f0.thumbBase64, f0.thumbMime);
          }
        } catch {}
      }
      for (const rf of stagedRefs) {
        if (!rf || !rf.path || !window.api || !window.api.showcaseStageFiles) continue;
        try {
          const sr = await window.api.showcaseStageFiles([{ path: rf.path, role: "ref" }]);
          const f0 = sr && sr.files && sr.files[0];
          if (f0 && f0.file && f0.file.kind === "image" && f0.thumbBase64) {
            return toImageDataUrl(f0.thumbBase64, f0.thumbMime);
          }
        } catch {}
      }
      if (isEdit && it && it.hasThumb && window.api && window.api.showcaseThumbUrl && window.api.showcaseStageFiles) {
        try {
          const tr = await window.api.showcaseThumbUrl(it.id, it.thumbUpdatedAt || 0);
          if (tr && tr.ok && tr.path) {
            const sr = await window.api.showcaseStageFiles([{ path: tr.path, role: "output" }]);
            const f0 = sr && sr.files && sr.files[0];
            if (f0 && f0.thumbBase64) return toImageDataUrl(f0.thumbBase64, f0.thumbMime);
          }
        } catch {}
      }
      return "";
    }

    agentFillBtn.onclick = async () => {
      if (!window.api || typeof window.api.apiCall !== "function") {
        toastSafe(T("当前环境不支持模型调用接口"), "err");
        return;
      }
      const pickedVal = String(agentSel.value || "").trim();
      const sepIdx = pickedVal.indexOf("::");
      if (sepIdx <= 0) {
        toastSafe(T("请先在设置中配置可用文本/多模态模型"), "warn");
        return;
      }
      const route = pickedVal.slice(0, sepIdx);
      const model = pickedVal.slice(sepIdx + 2);
      const provider = typeof providerForAgentRoute === "function" ? providerForAgentRoute(route) : null;
      if (!provider || !provider.baseUrl) {
        toastSafe(T("所选模型服务商不可用，请检查设置"), "err");
        return;
      }

      agentFillBtn.disabled = true;
      agentFillBtn.textContent = T("AI 填充中…");
      try {
        const imgDataUrl = await resolveModalVisionDataUrl();
        const catSpec = catList().find((c) => c.id === catSel.value);
        const nSpec = findNodeSpec(nodeSel.value);
        const wSpec = workflowsForNode(nodeSel.value).find((w) => w.key === wfSel.value);
        const popTags = sortedCommunityTags().slice(0, 30).map((t) => `${t.tag}(${t.count})`);

        const ctxLines = [
          `大分类: ${(catSpec && catSpec.label) || catSel.value}`,
          `生成模型: ${(nSpec && nSpec.label) || nodeSel.value}`,
          wSpec ? `工作流: ${wSpec.label}` : "",
          titleInp.value.trim() ? `已有标题(严禁覆盖，仅补充): ${titleInp.value.trim()}` : "已有标题: (空)",
          promptTa.value.trim() ? `已有提示词(严禁覆盖，仅给出可追加词): ${promptTa.value.trim()}` : "已有提示词: (空)",
          guideTa.value.trim() ? `已有创作指导(严禁覆盖，仅给出补充要点): ${guideTa.value.trim()}` : "已有创作指导: (空)",
          selectedTags.length ? `已有标签: ${selectedTags.join(", ")}` : "已有标签: (无)",
          popTags.length ? `社区热门标签参考(按数量排序): ${popTags.join(", ")}` : "",
          paramsTa.value.trim() && paramsTa.value.trim() !== "{}" ? `已有参数JSON: ${paramsTa.value.trim().slice(0, 800)}` : "",
        ].filter(Boolean).join("\n");

        const sysPrompt = typeof PS === "function"
          ? PS("showcase.autofill", SHOWCASE_AUTOFILL_PROMPT_DEFAULT)
          : SHOWCASE_AUTOFILL_PROMPT_DEFAULT;

        const callModel = async (withImage) => {
          const userContent = withImage && imgDataUrl
            ? [{ type: "text", text: ctxLines }, { type: "image_url", image_url: { url: imgDataUrl } }]
            : ctxLines;
          return window.api.apiCall({
            provider,
            kind: "text",
            model,
            chatMessages: [
              { role: "system", content: sysPrompt },
              { role: "user", content: userContent },
            ],
            effort: "off",
            temperature: 0.3,
            maxTokens: 1024,
          });
        };

        let res = await callModel(!!imgDataUrl);
        if ((!res || !res.ok) && imgDataUrl) {
          res = await callModel(false);
          if (res && res.ok) {
            toastSafe(T("该模型端点暂不支持直接识图，已基于已有文本上下文完成快速填充"), "warn");
          }
        }
        if (!res || !res.ok) {
          toastSafe((res && res.error) || T("AI 填充调用失败"), "err");
          return;
        }
        const parsed = parseAutofillJson(res.text);
        if (!parsed) {
          toastSafe(T("模型返回内容未能解析为 JSON，请重试或换模型"), "warn");
          return;
        }

        const merged = mergeAutofillFields(
          {
            title: titleInp.value,
            prompt: promptTa.value,
            guideMd: guideTa.value,
            tags: selectedTags,
            paramsText: paramsTa.value,
          },
          parsed,
        );
        titleInp.value = merged.title;
        promptTa.value = merged.prompt;
        guideTa.value = merged.guideMd;
        paramsTa.value = merged.paramsText;
        selectedTags = merged.tags;
        renderSelectedTags();
        if (!tagDrop.hidden) renderTagDrop();
        toastSafe(imgDataUrl ? T("已结合图像无思考快速填充（已有内容已保留追加）") : T("已完成无思考快速填充（已有内容已保留追加）"), "ok");
      } catch (err) {
        toastSafe((err && err.message) || String(err), "err");
      } finally {
        agentFillBtn.disabled = false;
        agentFillBtn.textContent = T("✦ AI 填充");
      }
    };

    if (!isEdit) {
      const filesBox = el("div", "sc-block");
      filesBox.appendChild(el("div", "sc-block-head", T("核心产物与参考素材（仅存本地做 P2P 分享，绝不上传原文件到云服务器）")));
      const outLine = el("div", "sc-ref-item");
      const outLbl = el("span", "", stagedOutput ? `${T("主产物")}: ${stagedOutput.name || stagedOutput.path}` : T("主产物：未选择"));
      const outPick = el("button", "mini", T("选择产物文件…"));
      outPick.type = "button";
      outPick.onclick = async () => {
        const r = await window.api.showcasePickFile({ role: "output", kind: catSel.value });
        if (r && r.ok && r.file) {
          stagedOutput = { path: r.file.localPath, name: r.file.name, kind: r.file.kind };
          if (r.thumbBase64) pickedThumb = { thumbBase64: r.thumbBase64, thumbMime: r.thumbMime };
          else if (r.file.kind === "video") pickedThumb = await captureVideoThumbBase64(r.file.localPath);
          outLbl.textContent = `${T("主产物")}: ${r.file.name} (${fmtBytesLocal(r.file.size)})`;
        }
      };
      outLine.appendChild(outLbl);
      outLine.appendChild(outPick);
      filesBox.appendChild(outLine);

      const refLine = el("div", "sc-ref-item");
      const refLbl = el("span", "", T("参考素材：{n} 个", { n: stagedRefs.length }));
      const refPick = el("button", "mini", T("＋ 添加参考素材"));
      refPick.type = "button";
      refPick.onclick = async () => {
        const r = await window.api.showcasePickFile({ role: "ref", kind: "all" });
        if (r && r.ok && r.file) {
          stagedRefs.push({ path: r.file.localPath, name: r.file.name });
          refLbl.textContent = T("参考素材：{n} 个", { n: stagedRefs.length });
        }
      };
      refLine.appendChild(refLbl);
      refLine.appendChild(refPick);
      filesBox.appendChild(refLine);
      body.appendChild(filesBox);
    }

    const cancelBtn = el("button", "mini", T("取消"));
    cancelBtn.type = "button";
    cancelBtn.onclick = closeModal;

    const submitBtn = el("button", "mini primary", isEdit ? T("保存修改") : T("发布并开始 P2P 分享"));
    submitBtn.type = "button";
    submitBtn.onclick = async () => {
      const title = titleInp.value.trim();
      if (!title) {
        toastSafe(T("请填写作品标题"), "warn");
        titleInp.focus();
        return;
      }
      let parsedParams = {};
      try {
        parsedParams = paramsTa.value.trim() ? JSON.parse(paramsTa.value) : {};
      } catch {
        toastSafe(T("参数 JSON 格式有误，请检查"), "err");
        return;
      }
      if (tagNewInp.value.trim()) {
        addTagsFromRaw(tagNewInp.value);
        tagNewInp.value = "";
      }
      const tags = selectedTags.slice(0, 12);
      const nSpec = findNodeSpec(nodeSel.value);
      const wList = workflowsForNode(nodeSel.value);
      const wSpec = wList.find((w) => w.key === wfSel.value);

      submitBtn.disabled = true;
      submitBtn.textContent = T("提交中…");
      try {
        if (isEdit) {
          const r = await window.api.showcaseUpdate(it.id, {
            category: catSel.value,
            nodeKind: nodeSel.value,
            nodeLabel: nSpec ? nSpec.label : nodeSel.value,
            workflowKey: wfSel.value,
            workflowLabel: wSpec ? wSpec.label : "",
            title,
            prompt: promptTa.value,
            params: parsedParams,
            guideMd: guideTa.value,
            tags,
          });
          if (r && r.ok) {
            toastSafe(T("已更新作品"), "ok");
            closeModal();
            await refreshFacetsAndQuota();
            await loadDetail(it.id);
          } else {
            toastSafe((r && r.data && r.data.error) || (r && r.error) || T("更新失败"), "err");
          }
        } else {
          if (stagedOutput && stagedOutput.kind === "video" && !pickedThumb) {
            pickedThumb = await captureVideoThumbBase64(stagedOutput.path);
          }
          const localFiles = [];
          if (stagedOutput && stagedOutput.path) localFiles.push({ path: stagedOutput.path, role: "output" });
          for (const rf of stagedRefs) {
            if (rf && rf.path) localFiles.push({ path: rf.path, role: "ref" });
          }
          const r = await window.api.showcaseCreate({
            category: catSel.value,
            nodeKind: nodeSel.value,
            nodeLabel: nSpec ? nSpec.label : nodeSel.value,
            workflowKey: wfSel.value,
            workflowLabel: wSpec ? wSpec.label : "",
            title,
            prompt: promptTa.value,
            params: parsedParams,
            guideMd: guideTa.value,
            tags,
            thumbBase64: pickedThumb ? pickedThumb.thumbBase64 : "",
            thumbMime: pickedThumb ? pickedThumb.thumbMime : "",
            _localFiles: localFiles,
          });
          if (r && r.ok) {
            toastSafe(T("发布成功！本机已静默加入 P2P 做种"), "ok");
            closeModal();
            await refreshFacetsAndQuota();
            const created = (r.data && r.data.item) || r.item;
            if (created && created.id && hubEl && !hubEl.hidden) {
              saveState({ category: created.category, nodeKind: created.nodeKind, detailId: created.id });
              await loadDetail(created.id);
            }
          } else {
            toastSafe((r && r.data && r.data.error) || (r && r.error) || T("发布失败"), "err");
          }
        }
      } finally {
        submitBtn.disabled = false;
        submitBtn.textContent = isEdit ? T("保存修改") : T("发布并开始 P2P 分享");
      }
    };

    foot.appendChild(cancelBtn);
    foot.appendChild(submitBtn);
  }

  /* ── P2P 静默缓存与守护种子配置弹窗 ── */
  async function openCacheModal() {
    const stats = window.api && window.api.showcaseCacheStats ? await window.api.showcaseCacheStats() : p2pStatus;
    const { body, foot } = createPersistentModal(T("P2P 静默分享与本地缓存管理"));

    const info = el("div", "sc-block");
    info.appendChild(el("div", "sc-block-head", T("节点状态")));
    info.appendChild(el("div", "", `${T("追踪器状态")}: ${stats.connected ? T("已连接") : T("未连接")} · PeerID: ${stats.peerId || "—"}`));
    info.appendChild(el("div", "", `${T("当前已缓存文件")}: ${stats.blobCount || 0} 个 · ${T("占用磁盘")}: ${fmtBytesLocal(stats.totalBytes)} / ${fmtBytesLocal(stats.maxBytes)}`));
    if (stats.cacheDir) info.appendChild(el("div", "muted", `${T("缓存目录")}: ${stats.cacheDir}`));
    body.appendChild(info);

    const rowLimit = el("label", "sc-form-row");
    rowLimit.appendChild(el("span", "", T("本地 LRU 自动缓存容量上限（超出自动清理最久未看）")));
    const limSel = document.createElement("select");
    for (const [bytes, lbl] of [
      [500 * 1024 * 1024, "500 MB"],
      [1024 * 1024 * 1024, "1 GB"],
      [2 * 1024 * 1024 * 1024, "2 GB（推荐）"],
      [5 * 1024 * 1024 * 1024, "5 GB"],
      [10 * 1024 * 1024 * 1024, "10 GB"],
    ]) {
      const op = document.createElement("option");
      op.value = String(bytes);
      op.textContent = lbl;
      limSel.appendChild(op);
    }
    limSel.value = String(stats.maxBytes || 2 * 1024 * 1024 * 1024);
    if (!limSel.value) limSel.selectedIndex = 2;
    rowLimit.appendChild(limSel);
    body.appendChild(rowLimit);

    const autoLbl = el("label", "tb-cfg-item");
    const autoCb = document.createElement("input");
    autoCb.type = "checkbox";
    autoCb.checked = stats.autoSeed !== false;
    autoLbl.appendChild(autoCb);
    autoLbl.appendChild(el("span", "", T("看过即分享：预览后在后台静默为其他社区成员做种")));
    body.appendChild(autoLbl);

    const superLbl = el("label", "tb-cfg-item");
    const superCb = document.createElement("input");
    superCb.type = "checkbox";
    superCb.checked = !!stats.superSeeder;
    superLbl.appendChild(superCb);
    superLbl.appendChild(el("span", "", T("守护种子模式（Super-Seeder）：常在线设备自动补种稀缺作品（不计入 LRU 淘汰）")));
    body.appendChild(superLbl);

    const clearBtn = el("button", "mini danger", T("清理非置顶缓存"));
    clearBtn.type = "button";
    clearBtn.onclick = async () => {
      if (!window.api || !window.api.showcaseCacheClear) return;
      const r = await window.api.showcaseCacheClear({ includePinned: false });
      if (r && r.ok) {
        p2pStatus = r;
        renderP2pPill();
        toastSafe(T("已清理非置顶缓存"), "ok");
        closeModal();
      }
    };

    const doneBtn = el("button", "mini primary", T("保存并关闭"));
    doneBtn.type = "button";
    doneBtn.onclick = async () => {
      if (window.api && window.api.showcaseCacheSetConfig) {
        const r = await window.api.showcaseCacheSetConfig({
          maxBytes: Number(limSel.value),
          autoSeed: autoCb.checked,
          superSeeder: superCb.checked,
        });
        if (r && r.ok) {
          p2pStatus = r;
          renderP2pPill();
        }
      }
      closeModal();
    };

    foot.appendChild(clearBtn);
    foot.appendChild(doneBtn);
  }

  /* ── 画布节点 → 展示区预填提取 ── */
  function sanitizeParamsLocal(node) {
    const out = {};
    const skip = new Set([
      "id", "kind", "x", "y", "w", "h", "title", "note", "output", "outputs", "parentSuperId",
      "providerId", "provider", "apiKey", "token", "outputPath", "savePath", "maskPath", "execPath",
      "workspace", "agentWorkspace", "ro", "batch", "batchMode", "entries", "items",
    ]);
    for (const [k, v] of Object.entries(node || {})) {
      if (skip.has(k) || /(key|token|secret|path|dir|workspace|auth)/i.test(k)) continue;
      if (typeof v === "number" && Number.isFinite(v)) out[k] = v;
      else if (typeof v === "boolean") out[k] = v;
      else if (typeof v === "string" && v.trim() && !/^[A-Za-z]:[\\/]/.test(v) && !/^file:\/\//i.test(v)) {
        out[k] = v.trim().slice(0, 2000);
      } else if (k === "wfParams" && v && typeof v === "object") {
        out.wfParams = v;
      } else if (k === "loras" && Array.isArray(v)) {
        out.loras = v;
      }
    }
    return out;
  }

  function extractPromptAndRefsFromCanvas(node) {
    let prompt = String(node.prompt || node.srcText || node.style || "").trim();
    const refFiles = [];
    if (typeof S !== "undefined" && S && S.wf && Array.isArray(S.wf.wires) && Array.isArray(S.wf.nodes)) {
      const nodeMap = new Map(S.wf.nodes.map((n) => [n.id, n]));
      for (const w of S.wf.wires) {
        if (!w || w.rel || w.to !== node.id) continue;
        const src = nodeMap.get(w.from);
        if (!src) continue;
        if (src.kind === "input_text" && src.text && !prompt) {
          prompt = String(src.text).trim();
        } else if (src.kind === "input_image" && src.imageAsset) {
          refFiles.push({ path: String(src.imageAsset), role: "ref" });
        } else if ((src.kind === "input_audio" || src.kind === "input_video") && src.mediaAsset) {
          refFiles.push({ path: String(src.mediaAsset), role: "ref" });
        }
      }
    }
    return { prompt, refFiles };
  }

  async function openPublishFromNode(node) {
    if (!node || !node.kind) return;
    await ensureCatalog();
    const spec = findNodeSpec(node.kind);
    if (!spec) {
      toastSafe(T("该节点暂不支持发布到展示区"), "warn");
      return;
    }
    const { prompt, refFiles } = extractPromptAndRefsFromCanvas(node);
    const outPath = (node.output && node.output.path) || node.lastOutputPath || "";
    let outputFile = null;
    let thumb = null;
    if (outPath && window.api && window.api.showcaseStageFiles) {
      const staged = await window.api.showcaseStageFiles([{ path: outPath, role: "output" }]);
      const f0 = staged && staged.files && staged.files[0];
      if (f0 && f0.file) {
        outputFile = { path: f0.file.localPath, name: f0.file.name, kind: f0.file.kind };
        if (f0.thumbBase64) thumb = { thumbBase64: f0.thumbBase64, thumbMime: f0.thumbMime };
        else if (f0.file.kind === "video") thumb = await captureVideoThumbBase64(f0.file.localPath);
      }
    }
    let wfKey = "";
    if (node.workflowId) {
      wfKey = String(node.workflowId).startsWith("builtin:") ? String(node.workflowId) : "comfy:" + String(node.workflowId);
    } else if (node.kind === "video_gen") {
      wfKey = node.videoMode === "fl2va" ? "builtin:fl2va" : "builtin:r2v";
    }
    openPublishModal({
      mode: "create",
      prefill: {
        category: spec.category,
        nodeKind: node.kind,
        workflowKey: wfKey,
        title: String(node.title || spec.label || ""),
        prompt,
        params: sanitizeParamsLocal(node),
        outputFile,
        refFiles,
        thumb,
      },
    });
  }

  /* ── 展示区 → 画布一键复现 ── */
  async function reproduceToCanvas(item) {
    if (!item || !item.nodeKind) return;
    if (typeof addNode !== "function" || typeof S === "undefined" || !S.wf) {
      toastSafe(T("画布尚未就绪"), "err");
      return;
    }

    const refs = (item.bundle && Array.isArray(item.bundle.files) ? item.bundle.files : []).filter((f) => f && f.role === "ref");
    const fetchedRefs = [];
    let missingRef = 0;
    for (const rf of refs) {
      const r = await fetchFileViaP2p(rf, item.id);
      if (r && r.ok && r.path) fetchedRefs.push({ meta: rf, path: r.path });
      else missingRef++;
    }

    if (typeof setView === "function" && S.view !== "workflow") {
      setView("workflow");
    }
    close();

    // 计算当前视口中心世界坐标
    const canvasEl = document.getElementById("canvas");
    const cw = (canvasEl && canvasEl.clientWidth) || 960;
    const ch = (canvasEl && canvasEl.clientHeight) || 640;
    const zoom = Number((S.wf && S.wf.zoom) || S.zoom || 1) || 1;
    const panX = Number((S.wf && S.wf.panX) || S.panX || 0) || 0;
    const panY = Number((S.wf && S.wf.panY) || S.panY || 0) || 0;
    const cx = Math.round((cw * 0.55 - panX) / zoom);
    const cy = Math.round((ch * 0.45 - panY) / zoom);

    const spec = findNodeSpec(item.nodeKind);
    const targetKind = (spec && spec.reproduceNodeKind) || item.nodeKind;
    if (spec && spec.cloud && !spec.reproduceNodeKind) {
      toastSafe(T("该云模型暂无对应画布节点，已复制提示词到剪贴板"), "warn");
      if (item.prompt && typeof appClipboardWrite === "function") await appClipboardWrite(item.prompt);
      return;
    }

    const extra = Object.assign({}, item.params || {}, { title: item.title || item.nodeLabel });
    const mainNode = addNode(targetKind, cx, cy, extra);
    if (!mainNode) {
      toastSafe(T("当前画布无法创建节点类型: {kind}", { kind: targetKind }), "err");
      return;
    }

    const inKinds = typeof IN_PORT_DATA_KINDS !== "undefined" && IN_PORT_DATA_KINDS[targetKind]
      ? IN_PORT_DATA_KINDS[targetKind]
      : null;
    const findPort = (wantKind, fallbackIdx) => {
      if (inKinds) {
        const idx = inKinds.indexOf(wantKind);
        if (idx >= 0) return idx;
      }
      return fallbackIdx;
    };

    let offsetY = -80;
    if (item.prompt) {
      const txtNode = addNode("input_text", cx - 330, cy + offsetY, { title: T("展示区提示词"), text: item.prompt });
      offsetY += 160;
      if (txtNode && Array.isArray(S.wf.wires)) {
        const toIdx = findPort("text", targetKind === "video_gen" ? 1 : 0);
        S.wf.wires.push({
          id: typeof uid === "function" ? uid("w") : "w_" + Date.now() + "_t",
          from: txtNode.id,
          to: mainNode.id,
          fromIndex: 0,
          toIndex: toIdx,
        });
      }
    }

    for (let i = 0; i < fetchedRefs.length; i++) {
      const fr = fetchedRefs[i];
      const k = fr.meta.kind;
      const inKind = k === "video" ? "input_video" : k === "audio" ? "input_audio" : "input_image";
      const patch = inKind === "input_image"
        ? { title: fr.meta.name || T("参考图"), imageAsset: fr.path }
        : { title: fr.meta.name || T("参考媒体"), mediaAsset: fr.path };
      const refNode = addNode(inKind, cx - 330, cy + offsetY, patch);
      offsetY += 200;
      if (refNode && Array.isArray(S.wf.wires)) {
        const toIdx = findPort(k, k === "image" ? 1 : 0);
        S.wf.wires.push({
          id: typeof uid === "function" ? uid("w") : "w_" + Date.now() + "_r" + i,
          from: refNode.id,
          to: mainNode.id,
          fromIndex: 0,
          toIndex: toIdx,
        });
      }
    }

    if (typeof renderCanvas === "function") renderCanvas();
    if (typeof scheduleSave === "function") scheduleSave(true);
    if (typeof focusNode === "function") focusNode(mainNode.id);

    if (missingRef > 0) {
      toastSafe(T("已复现提示词与参数到画布（{n} 个参考素材暂无在线节点未能拉取）", { n: missingRef }), "warn");
    } else {
      toastSafe(T("已将作品完整复现到当前画布"), "ok");
    }
  }

  /* ── 打开 / 关闭 / 持久化恢复 ── */
  async function open() {
    ensureHubDom();
    if (typeof closeNodePopsExcept === "function") closeNodePopsExcept(null);
    if (typeof appsHubClose === "function") appsHubClose();
    syncFootGap();
    hubEl.hidden = false;
    const btn = document.getElementById("btnShowcase");
    if (btn) btn.classList.add("on");
    saveState({ isOpen: true }, true);

    if (window.api && window.api.showcaseP2pConnect) {
      window.api.showcaseP2pConnect().catch(() => {});
    }
    await ensureCatalog();
    await refreshFacetsAndQuota();
    renderSidebar();
    renderCrumb();

    const st = getState();
    if (st.detailId) await loadDetail(st.detailId);
    else await loadList();
  }

  function close() {
    closeModal();
    if (hubEl) hubEl.hidden = true;
    const btn = document.getElementById("btnShowcase");
    if (btn) btn.classList.remove("on");
    saveState({ isOpen: false }, true);
  }

  function toggle() {
    if (hubEl && !hubEl.hidden) close();
    else open();
  }

  function restoreOnBoot() {
    const st = getState();
    if (st && st.isOpen) open();
  }

  /* 云模型（cloud:*）与通用云端节点不可从画布右键发布，仅可在展示区页面添加 */
  function canPublishNodeKind(kind) {
    const known = new Set([
      "qwenimage_gen", "flux3klein_gen", "krea2_gen", "mossimage_gen", "image_upscale",
      "video_gen", "infinitetalk_gen", "soulxflashhead_gen", "video_upscale", "video_interp", "remotion",
      "breeze_gen", "deepseek_tts", "yue_gen",
    ]);
    return known.has(String(kind || "").trim());
  }

  window.addEventListener("resize", () => {
    if (hubEl && !hubEl.hidden) syncFootGap();
  });

  document.addEventListener("keydown", (ev) => {
    if (ev.key !== "Escape") return;
    if (modalEl) {
      ev.stopPropagation();
      ev.preventDefault();
      closeModal();
      return;
    }
    if (hubEl && !hubEl.hidden) {
      const ov = document.getElementById("overlay");
      const pop = document.getElementById("mtPop");
      const tbCfg = document.getElementById("tbCfgPop");
      if ((ov && ov.style.display === "flex") || (pop && !pop.hidden) || tbCfg) return;
      ev.stopPropagation();
      ev.preventDefault();
      close();
    }
  });

  function resolveShowcaseNodeForMedia({ mediaType, audioRole, model } = {}) {
    const mt = String(mediaType || "image").toLowerCase();
    const ar = String(audioRole || "").toLowerCase();
    const ml = String(model || "").toLowerCase();

    let category = "image";
    let preferKinds = [];
    if (mt === "video") {
      category = "video";
      if (/happywan|wan\b|通义万相/.test(ml)) preferKinds = ["cloud:happywan"];
      else if (/kling|可灵/.test(ml)) preferKinds = ["cloud:kling"];
      else if (/seedance|即梦|jimeng/.test(ml)) preferKinds = ["cloud:seedance"];
      else if (/infinitetalk/.test(ml)) preferKinds = ["infinitetalk_gen"];
      else if (/soulx/.test(ml)) preferKinds = ["soulxflashhead_gen"];
      else if (/remotion/.test(ml)) preferKinds = ["remotion"];
      else if (/minimax|h3|海螺/.test(ml)) preferKinds = ["cloud:minimax-h3", "video_gen"];
      preferKinds.push("cloud:happywan", "video_gen");
    } else if (mt === "audio") {
      const isMusic = ar === "bgm" || ar === "music" || /yue|suno|udio|ace/.test(ml);
      if (isMusic) {
        category = "music";
        preferKinds = ["yue_gen"];
      } else {
        category = "speech";
        preferKinds = /deepseek/.test(ml) ? ["deepseek_tts", "breeze_gen"] : ["breeze_gen", "deepseek_tts"];
      }
    } else {
      category = "image";
      if (/qwen/.test(ml)) preferKinds = ["qwenimage_gen"];
      else if (/flux/.test(ml)) preferKinds = ["flux3klein_gen"];
      else if (/krea/.test(ml)) preferKinds = ["krea2_gen"];
      else if (/moss/.test(ml)) preferKinds = ["mossimage_gen"];
      else if (/midjourney|\bmj\b/.test(ml)) preferKinds = ["cloud:midjourney"];
      else if (/nanobanana|nano\s*banana/.test(ml)) preferKinds = ["cloud:nanobanana"];
      else if (/gpt[-_ ]?image|openai|dall/.test(ml)) preferKinds = ["cloud:gpt-image"];
      preferKinds.push("cloud:nanobanana", "cloud:gpt-image", "qwenimage_gen");
    }

    const list = nodeList(category);
    let picked = null;
    for (const k of preferKinds) {
      picked = list.find((n) => n && n.kind === k);
      if (picked) break;
    }
    if (!picked) picked = list[0] || null;
    return { category, nodeKind: picked ? picked.kind : "" };
  }

  /**
   * 通用媒体一键上传展示区入口（供导演台图像 / 音频 / 视频直接调用）
   * 仅携带标题、核心提示词与精简标量参数，自动暂存主文件与参考图（视频自动截封面）。
   */
  async function openPublishFromMedia(opts) {
    const o = opts && typeof opts === "object" ? opts : {};
    if (!isSignedIn()) {
      if (window.MTNodeAuth && typeof window.MTNodeAuth.open === "function") {
        window.MTNodeAuth.open();
      } else {
        toastSafe(T("请先登录账户"), "warn");
      }
      return { ok: false, reason: "auth_required" };
    }
    await ensureCatalog();

    const filePath = String(o.filePath || "").trim();
    if (!filePath) {
      toastSafe(T("当前条目没有可上传的媒体文件"), "warn");
      return { ok: false, reason: "no_file" };
    }

    const mapped = resolveShowcaseNodeForMedia({
      mediaType: o.mediaType,
      audioRole: o.audioRole,
      model: o.model,
    });

    let outputFile = null;
    let thumb = null;
    if (window.api && typeof window.api.showcaseStageFiles === "function") {
      try {
        const staged = await window.api.showcaseStageFiles([{ path: filePath, role: "output" }]);
        const f0 = staged && staged.files && staged.files[0];
        if (f0 && f0.file) {
          outputFile = { path: f0.file.localPath, name: f0.file.name, kind: f0.file.kind };
          if (f0.thumbBase64) thumb = { thumbBase64: f0.thumbBase64, thumbMime: f0.thumbMime };
          else if (f0.file.kind === "video") thumb = await captureVideoThumbBase64(f0.file.localPath);
        }
      } catch (_) {}
    }
    if (!outputFile) {
      outputFile = {
        path: filePath,
        name: filePath.split(/[\\/]/).pop() || filePath,
        kind: o.mediaType === "video" ? "video" : o.mediaType === "audio" ? "audio" : "image",
      };
    }

    const refFiles = [];
    if (Array.isArray(o.refPaths)) {
      const seen = new Set([filePath.replace(/\\/g, "/").toLowerCase()]);
      for (const rp of o.refPaths) {
        const s = String(rp || "").trim();
        if (!s) continue;
        const k = s.replace(/\\/g, "/").toLowerCase();
        if (seen.has(k)) continue;
        seen.add(k);
        refFiles.push({ path: s, role: "ref" });
        if (refFiles.length >= 4) break;
      }
    }

    // 精简关键参数（过滤本地路径、敏感字段与空值）
    const cleanParams = {};
    const addParam = (k, v) => {
      if (v == null || v === "") return;
      if (typeof v === "string") {
        const s = v.trim();
        if (!s || /^[A-Za-z]:[\\/]/.test(s) || /^file:\/\//i.test(s)) return;
        cleanParams[k] = s.length > 1000 ? s.slice(0, 1000) : s;
      } else if (typeof v === "number" && Number.isFinite(v)) {
        cleanParams[k] = v;
      } else if (typeof v === "boolean") {
        cleanParams[k] = v;
      }
    };
    if (o.model) addParam("model", String(o.model));
    if (o.negativePrompt) addParam("negativePrompt", String(o.negativePrompt));
    if (o.params && typeof o.params === "object") {
      for (const [k, v] of Object.entries(o.params)) {
        if (/(api[-_]?key|token|secret|password|auth|path|dir|workspace)/i.test(k)) continue;
        addParam(k, v);
      }
    }

    await openPublishModal({
      mode: "create",
      prefill: {
        category: mapped.category,
        nodeKind: mapped.nodeKind,
        workflowKey: "",
        title: String(o.title || outputFile.name.replace(/\.[^.]+$/, "")).slice(0, 60),
        prompt: String(o.prompt || "").trim(),
        params: cleanParams,
        tags: Array.isArray(o.tags) ? o.tags : [],
        outputFile,
        refFiles,
        thumb,
      },
    });
    return { ok: true, category: mapped.category, nodeKind: mapped.nodeKind };
  }

  window.MTShowcase = {
    open,
    close,
    toggle,
    restoreOnBoot,
    openPublishFromNode,
    openPublishFromMedia,
    canPublishNodeKind,
    reproduceToCanvas,
    isOpen: () => !!(hubEl && !hubEl.hidden),
    _helpers: {
      normalizeTagList,
      parseAutofillJson,
      mergeAutofillFields,
      canRemoveCachedFile,
      calcAuthorScore,
      resolveShowcaseNodeForMedia,
      SHOWCASE_REMOVE_CACHE_MIN_BYTES,
      SHOWCASE_AUTOFILL_PROMPT_DEFAULT,
    },
  };
})();
