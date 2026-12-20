"use strict";
/* renderer/app-assist-chatimg.js — 会话输入框内嵌图胶囊与 GC */
const CHAT_IMG_SPECS = [
  /* ws：落盘目录的基准（现取 —— 切会话 / 换工作目录后仍然正确） */
  { id: "agentInput", ws: () => agentRunWorkspace(agentSessionState()) },
  { id: "assistInput", ws: () => assistDisplayWorkspace() },
];

function chatImgModule() {
  return window.MTInlineImg || null;
}
function chatImgInput(spec) {
  const el = document.getElementById(spec.id);
  return el && /^textarea$/i.test(el.tagName || "") ? el : null;
}
/* 落盘目录：工作目录下 .mtnode-input/（相对路径的基准就在旁边，模型也读得到） */
function chatImgDirFor(ws) {
  const base = String(ws || "").trim();
  if (!base) return "";
  return joinPath(base, ".mtnode-input");
}
/* base64 → 字节（file:writeBytes 只认字节，字符串会被当 utf8 写坏）。
   先归一 data URL 前缀：来源可能是整条 data:image/png;base64,…（FileReader 的形态），
   直接 atob 会抛 InvalidCharacterError —— 表现就是「图片落盘失败，无法插入」。
   stripDataUrl 是共享模块的同一份口径（模块没就绪时本地兜一道，绝不写坏字节）。 */
function chatImgBytes(b64) {
  const m = chatImgModule();
  const raw =
    m && typeof m.stripDataUrl === "function"
      ? m.stripDataUrl(b64)
      : String(b64 || "").replace(/^data:[^,]*,/, "");
  const bin = atob(raw);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
/* 共享模块的 saveBase64 钩子：把「没有本机路径」的图片来源落成一张真文件。
   命名 paste-<时间戳36进制>.<ext>；同一毫秒多张也不会重名。失败回 null（模块自己提示）。 */
async function chatImgWriteBase64(picked, wsGetter) {
  const ext =
    String((picked && picked.ext) || ".png").replace(/^\./, "").toLowerCase() || "png";
  let dir = "";
  try {
    dir = chatImgDirFor(wsGetter ? wsGetter() : "");
  } catch (_) {
    dir = "";
  }
  if (!dir) {
    /* 没设工作目录：退回应用数据目录（绝不落应用安装目录，见 AGENTS.md 数据纪律） */
    try {
      const r = await window.api.dataGetRoot();
      if (r && r.ok && r.path) dir = joinPath(String(r.path), "chat-input");
    } catch (_) {
      dir = "";
    }
  }
  if (!dir) return null;
  const dest = joinPath(dir, "paste-" + Date.now().toString(36) + "." + ext);
  try {
    const w = await window.api.fileWriteBytes(dest, chatImgBytes(picked && picked.base64));
    if (w && w.ok === false) return null;
  } catch (_) {
    return null;
  }
  /* 名称 = 图行里的「名称」：剪贴板位图（截图）统一叫「截图」，
     来源是图片文件时用原文件名（剥掉扩展名） */
  const nm = String((picked && picked.name) || "")
    .replace(/\.[^.\\/]+$/, "")
    .trim();
  const generic = !nm || /^(screenshot|image|blob|clipboard|untitled)$/i.test(nm);
  return { path: dest, alt: generic ? I18n.t("截图") : nm };
}
/* 输入框上方的胶囊条容器：会话 = .agent-composer-card 之前（chips 之下、卡片之上）；
   助手 = .assist-input-row 之前。输入区被搬到应用开发页时容器随它一起走，
   所以复用判据是「容器自己还在文档里」而不是「锚点还在不在」。 */
function chatImgStripEl(ta) {
  if (ta._iiStrip && ta._iiStrip.isConnected) return ta._iiStrip;
  const card = ta.closest(".agent-composer-card") || ta.closest(".assist-input-row");
  const host = card ? card.parentElement : ta.parentElement;
  if (!host) return null;
  const box = document.createElement("div");
  box.className = "ii-line-chips";
  box.hidden = true;
  if (card) host.insertBefore(box, card);
  else host.appendChild(box);
  ta._iiStrip = box;
  return box;
}
/* 点 / 删之前按当前正文重算一次：「同一行」的偏移（胶囊是按某一帧正文画的；
   正文若从别的路径变过，拿旧偏移去选 / 去删就会动到别的行）。找不到 = 那行已经没了。 */
function chatImgLineNow(ta, l) {
  const m = chatImgModule();
  if (!m || !ta || !l) return null;
  const lines = m.imgLines(ta.value);
  let hit = lines.find((x) => x.start === l.start && x.ref === l.ref);
  if (!hit) hit = lines.find((x) => x.n === l.n && x.ref === l.ref);
  if (!hit) hit = lines.find((x) => x.ref === l.ref);
  return hit || null;
}
/* 点胶囊：光标进正文那一行并整行选中（「一一对应」看得见） */
function chatImgLineFocus(ta, l) {
  const now = chatImgLineNow(ta, l);
  if (!now) return;
  try {
    ta.focus();
    ta.setSelectionRange(now.start, now.end);
  } catch (_) {}
}
/* ✕：删掉整行（连同它独占的那个换行），删完派一次 input 事件让既有监听同步
   （发送键态 / 斜杠候选 / 胶囊条自己都挂在 input 上，不必到处加钩子） */
function chatImgLineRemove(ta, l, spec) {
  const now = chatImgLineNow(ta, l);
  if (!now) {
    /* 正文已经不是画胶囊时那一帧了：只把胶囊条按现正文重画，绝不按旧偏移乱删 */
    if (spec) chatImgStripRender(spec, ta);
    return;
  }
  const v = String(ta.value || "");
  let s = now.start;
  let e = now.end;
  if (v.slice(e, e + 1) === "\n") e++;
  else if (v.slice(s - 1, s) === "\n") s--;
  ta.value = v.slice(0, s) + v.slice(e);
  try {
    ta.setSelectionRange(s, s);
  } catch (_) {}
  try {
    ta.dispatchEvent(new Event("input", { bubbles: true }));
  } catch (_) {}
  /* 「删除图」：这一行没了 → 本功能落的图若别处（会话消息 / 画布节点 / 其它输入框）
     一处引用都没有，就随这次删除回收（去抖一轮，连着删几张只跑一次）。 */
  chatImgGcSoon([now.ref]);
}
/* 胶囊条渲染（幂等：正文签名没变就不动 DOM，流式重绘期间不会被反复重建） */
function chatImgStripRender(spec, ta) {
  const m = chatImgModule();
  if (!m || !ta || !ta.isConnected) return;
  const lines = m.imgLines(ta.value);
  const box = chatImgStripEl(ta);
  if (!box) return;
  const sig = spec.id + "|" + lines.map((l) => l.n + ":" + l.ref).join("\n");
  if (box._iiSig === sig) return;
  box._iiSig = sig;
  box.innerHTML = "";
  box.hidden = !lines.length;
  if (!lines.length) return;
  for (const l of lines) {
    const chip = document.createElement("div");
    chip.className = "ii-line-chip";
    chip.title =
      I18n.t("第 ") +
      l.n +
      I18n.t(" 行 · 点击预览大图 · 双击定位到正文里的这一行") +
      "\n" +
      l.ref;
    /* 预览源（本次需求）：本机绝对路径优先（灯箱走 pathToFileURL），
       其次是已经能直接显示的 url（file:/// / http(s) / data:）—— 相对引用两者都没有。 */
    const previewPath = m && typeof m.localPathOfRef === "function" ? m.localPathOfRef(l.ref) : "";
    const previewSrc = previewPath || l.url || "";
    /* 缩略图：本机绝对路径 / file:/// 直接显示；相对引用没有基准目录 → 退回图标 */
    const thumb = document.createElement(l.url ? "img" : "span");
    thumb.className = "ii-line-chip-thumb";
    if (l.url) {
      thumb.src = l.url;
      thumb.alt = l.alt || "";
      thumb.loading = "lazy";
      if (typeof openImageLightbox === "function")
        thumb.onclick = (ev) => {
          ev.stopPropagation();
          openImageLightbox(previewSrc, l.alt || m.baseName(l.ref) || I18n.t("预览图像"));
        };
    } else {
      thumb.textContent = "🖼";
    }
    chip.appendChild(thumb);
    const idx = document.createElement("b");
    idx.className = "ii-line-chip-idx";
    idx.textContent = "#" + l.n; /* 与正文行号一一对应 */
    chip.appendChild(idx);
    const nm = document.createElement("span");
    nm.className = "ii-line-chip-name";
    /* 显示正文里那个「名称」（与 ![名称](路径) 逐字对应），没有才退回文件名 */
    nm.textContent = l.alt || m.baseName(l.ref) || "";
    chip.appendChild(nm);
    const x = document.createElement("button");
    x.type = "button";
    x.className = "ii-line-chip-x";
    x.textContent = "✕";
    x.title = I18n.t("从正文里删掉这一行");
    x.onclick = (ev) => {
      ev.stopPropagation();
      chatImgLineRemove(ta, l, spec);
    };
    chip.appendChild(x);
    /* 整枚胶囊 = 预览大图（本次需求：图小不好点，缩略图太小；定位到正文那一行改双击）。
       预览口径：本机绝对路径 / http(s) / data: 都交给灯箱；相对引用没有基准目录、
       也拿不到本机文件 —— 退回「定位正文那一行」并给一句为什么。 */
    /* 整枚胶囊 = 预览大图（本次需求：缩略图太小不好点）；**双击**才定位到正文那一行。
       单 / 双击靠一枚短定时器分开：第一次点击不立刻开灯箱（否则灯箱一盖，
       第二次点击就落在灯箱上，双击永远到不了胶囊）。 */
    let saClickTimer = 0;
    chip.onclick = () => {
      if (saClickTimer) {
        clearTimeout(saClickTimer);
        saClickTimer = 0;
        chatImgLineFocus(ta, l);
        return;
      }
      saClickTimer = setTimeout(() => {
        saClickTimer = 0;
        if (previewSrc && typeof openImageLightbox === "function") {
          openImageLightbox(previewSrc, l.alt || m.baseName(l.ref) || I18n.t("预览图像"));
          return;
        }
        chatImgLineFocus(ta, l);
        if (typeof toast === "function")
          toast(I18n.t("这张图是相对引用，没有本机路径，无法预览（双击可定位到正文那一行）"), "warn");
      }, 220);
    };
    box.appendChild(chip);
  }
}
/* 绑定 + 刷新（幂等）：挂在既有重绘点上，每轮只做一次签名比对 */
function chatInlineImgTick() {
  const m = chatImgModule();
  if (!m || typeof m.bindTextarea !== "function") return;
  for (const spec of CHAT_IMG_SPECS) {
    const ta = chatImgInput(spec);
    if (!ta) continue;
    /* 「清空框」判据用：这一帧正文里有哪几张图（绑定那一刻先按现值定一次） */
    if (!Array.isArray(ta._iiChipRefs))
      ta._iiChipRefs = m.imgLines(ta.value).map((l) => l.ref);
    m.bindTextarea(ta, {
      /* 目标：直接引用本机绝对路径（没有事实库、也不复制文件；正文写的就是绝对路径） */
      target: () => ({
        kind: "path",
        name: "",
        saveBase64: (picked) => chatImgWriteBase64(picked, spec.ws),
      }),
      /* 插入成功：派一次 input 事件（发送键态 / 胶囊条都随它同步），并直接刷一次胶囊条 */
      onInserted: () => {
        try {
          ta.dispatchEvent(new Event("input", { bubbles: true }));
        } catch (_) {}
        chatImgStripRender(spec, ta);
      },
      onChanged: () => {
        chatImgStripRender(spec, ta);
        /* 「清空框」= 输入框里原本有图，这一次改动把最后一张图也去掉了：
           记下那几张，交给回收判定（还在会话消息 / 画布里的照旧保留）。 */
        const before = ta._iiChipRefs || [];
        const now = m.imgLines(ta.value).map((l) => l.ref);
        ta._iiChipRefs = now;
        const lost = before.filter((r) => now.indexOf(r) < 0);
        if (lost.length && !now.length) chatImgGcSoon(lost);
      },
    });
    chatImgStripRender(spec, ta);
  }
}

/* ═══════════ 输入框内嵌图的无引用回收（删图 / 清空框 / 删会话） ═══════════
   候选 = 本功能自己落盘的那一类图（<工作区>/.mtnode-input/、数据目录 chat-input /
        devnode-input 下的 paste-<时间戳36进制>.<ext>，见共享模块 isChatInputImage）。
   引用 = 现存的每一处：全部会话的消息 / 草稿 / 发件箱、画布节点任何字段（登记表不算）、
        两只输入框与开发草稿框的当前正文、**全部会话的批注正文**（见下面 annosImgRefs）。
   从资源管理器拖进来的图是用户自己的文件（正文按绝对路径引用那条原文件），
   目录与命名两条都不合 → 从不进候选集，永不被本功能删。 */
/* 批注正文里的图（真源 = renderer/app-annotate.js 的 SessionAnnotate.imgRefs）：
   批注框插图与输入框插图落在同一个目录、同一套命名（app-annotate.js 的 annoImgSaveBase64
   就复用 chatImgWriteBase64），所以回收判据必须把批注一起算成引用 —— 否则「只有批注里
   用着」的那张图会被判成无人引用。
     · sid 省略 = 全部会话批注（引用侧，chatImgRefs 并入它）；
     · 给 sid    = 这条会话自己的批注（候选侧，删会话时那些图才有机会被回收）。 */
function annosImgRefs(sid) {
  const a = typeof window !== "undefined" ? window.SessionAnnotate : null;
  if (!a || typeof a.imgRefs !== "function") return [];
  try {
    const out = sid == null ? a.imgRefs() : a.imgRefs(String(sid || ""));
    return Array.isArray(out) ? out : [];
  } catch (_) {
    return [];
  }
}
/* 批注表按会话懒加载：删盘前先等一轮预取把它读齐（SessionAnnotate.imgRefsReady）。
   拿不到 / 没读齐 → false，这一轮一律不删 —— 宁可留一张孤儿图，也绝不误删别人还在
   引用的图（没打开过的会话，它批注里引着的图在内存里还看不见）。 */
function annosImgRefsReady() {
  const a = typeof window !== "undefined" ? window.SessionAnnotate : null;
  if (!a || typeof a.imgRefsReady !== "function") return Promise.resolve(true);
  return Promise.resolve(a.imgRefsReady()).then(
    (ok) => ok !== false,
    () => false,
  );
}
/* 全部会话（含归档）里出现过的内嵌图路径 */
function chatImgSessionRefs(out) {
  const m = chatImgModule();
  const list = (typeof agentSessions === "function" ? agentSessions() : S.agentSessions) || [];
  if (!m || typeof m.imgRefsIn !== "function") return out;
  for (const st of list) {
    if (!st) continue;
    out.push(
      ...m.imgRefsIn({
        messages: st.messages || [],
        draft: st._draft || st.draft || "",
        outbox: st.outbox || [],
      }),
    );
  }
  return out;
}
/* 一个会话里的内嵌图（删会话时拿它当候选：消息 + 未发的草稿 + 它的批注正文）。
   批注那一条必须在会话被摘掉之前取：一删，批注文件与内存里那份表都没了，
   它引着的图就再也没人替它进候选集（别处还引用 → 由引用判据保命）。 */
function chatImgSessionCandidates(st) {
  const m = chatImgModule();
  if (!st || !m || typeof m.imgRefsIn !== "function") return [];
  return [
    ...m.imgRefsIn({
      messages: st.messages || [],
      draft: st._draft || st.draft || "",
      outbox: st.outbox || [],
    }),
    ...annosImgRefs(st.id),
  ];
}
/* 现存的每一处引用（画布 + 全部会话 + 输入框 / 草稿框当前正文 + 全部会话的批注正文） */
function chatImgRefs() {
  const m = chatImgModule();
  const out = [];
  if (!m || typeof m.imgRefsIn !== "function") return out;
  for (const spec of CHAT_IMG_SPECS) {
    const ta = chatImgInput(spec);
    if (ta) out.push(...m.imgRefsIn(String(ta.value || "")));
  }
  /* 开发节点草稿框（同一个 mtDialogForm 宿主，正文框是 textarea.mt-form-input）：
     弹窗里当前草稿写着的图同样算在用（草稿本身随节点落盘，见 node.devDraft） */
  try {
    for (const ta of document.querySelectorAll("textarea.mt-form-input"))
      out.push(...m.imgRefsIn(String(ta.value || "")));
  } catch (_) {}
  /* 画布节点（正文框引用同一张图时也算在用；登记表不算引用，与画布侧同一口径） */
  if (typeof S !== "undefined" && S.wf && Array.isArray(S.wf.nodes))
    out.push(...m.imgRefsIn({ nodes: S.wf.nodes }, { skipKeys: ["inlineImgs"] }));
  /* 全部会话的批注正文（批注图与输入框的图同目录、同命名，必须算引用）。
     这里是同步读的那一份：盘上还没读进内存的会话由 chatImgGc 先用
     annosImgRefsReady 等齐；画布侧的 collectInlineImgRefs 只是顺手并一份近似集
     （画布候选集是 assets/<wfId>/ 下的图，与这里的 .mtnode-input / chat-input 不重叠）。 */
  out.push(...annosImgRefs());
  return chatImgSessionRefs(out);
}
/* 回收一批候选：只留本功能自己的图（目录 + 命名两条），再与全部引用比对，没引用才删盘。
   删盘由主进程校验（chat-input:deleteImages），目录 / 命名不合规一律 skipped。 */
async function chatImgGc(paths, opts) {
  const m = chatImgModule();
  const api = typeof window !== "undefined" ? window.api : null;
  const empty = { removed: [], skipped: [] };
  if (!m || typeof m.isChatInputImage !== "function" || typeof m.orphanImages !== "function")
    return empty;
  if (!api || typeof api.chatInputDeleteImages !== "function") return empty;
  const cands = (paths || []).filter((p) => m.isChatInputImage(p));
  if (!cands.length) return empty;
  /* 先等批注表读齐：没打开过的会话在内存里是空表，它批注里引着的图在引用集里还看不见，
     这时候判「无人引用」就可能删掉别人还在用的图 → 读不齐就这一轮不删。 */
  const annosOk = await annosImgRefsReady();
  if (!annosOk) return empty;
  const orphans = m.orphanImages(cands, chatImgRefs());
  if (!orphans.length) return empty;
  let r = null;
  try {
    r = await api.chatInputDeleteImages(orphans);
  } catch (_) {
    r = null;
  }
  const removed = (r && r.removed) || [];
  if (removed.length && !(opts && opts.quiet))
    toast(I18n.t("已从磁盘删除 ") + removed.length + I18n.t(" 个无引用图片"), "ok");
  return { removed, skipped: (r && r.skipped) || [] };
}
/* 去抖回收（300ms）：候选先攒着，连删多张 / 清空框只跑一轮 */
let _chatImgGcTimer = null;
let _chatImgGcPending = [];
function chatImgGcSoon(paths) {
  for (const p of paths || []) if (p) _chatImgGcPending.push(p);
  if (!_chatImgGcPending.length) return;
  if (_chatImgGcTimer) clearTimeout(_chatImgGcTimer);
  _chatImgGcTimer = setTimeout(() => {
    _chatImgGcTimer = null;
    const list = _chatImgGcPending;
    _chatImgGcPending = [];
    Promise.resolve(chatImgGc(list)).catch(() => {});
  }, 300);
}
/* 删会话（或删节点带走的会话）后回收它的内嵌图：候选来自那条会话自己，
   而它已从列表摘掉 → 引用集合天然不含它，还剩谁引用就保留给谁。 */
function chatImgGcForSessions(sessions) {
  const paths = [];
  for (const st of sessions || []) paths.push(...chatImgSessionCandidates(st));
  if (paths.length) chatImgGcSoon(paths);
}
