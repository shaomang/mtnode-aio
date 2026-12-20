/* renderer/canvas/take-recorder.js — 自 renderer/app.js 拆分 */
/* ============ 画布录制（take · 旁路记账） */
function takeRec() {
  if (!S._take)
    S._take = {
      on: false,
      takeId: "",
      wfId: "",
      startedAtMs: 0,
      fps: 30,
      /* 视口：开录那一刻的真实窗口尺寸（CSS 像素）+ devicePixelRatio。播放器的帧盒按它铺，
         壳里的布局也在同一把尺子上，两者才对得上（缺陷：以前不传，一律落到 1920×1080@2）。 */
      viewport: null,
      queue: [],
      timer: 0,
      pending: null,
      sent: 0,
      docs: 0,
      cams: 0,
      lastCam: null,
      lastErr: "",
      /* ── 采样侧（补的三段 + 壳快照）──
         paused = 暂停中（一条轨都不采）；bytes = 主进程回执里的「已写字节」累计；
         ptrs / uis / texts / shells = 各路采样条数（status 与收尾回执要报给人看） */
      paused: false,
      bytes: 0,
      ptrs: 0,
      uis: 0,
      texts: 0,
      shells: 0,
      shellBytes: 0,
      shellDropped: 0,
      shellHash: "",
      shellAt: 0,
      shellTimer: 0,
      uiTimer: 0,
      uiPrev: { sel: [], hover: "", shells: [] },
      textPrev: {},
      textTimer: 0,
      textEl: null,
      ptrLast: null,
      ptrScreen: null,
      ptrDown: false,
      obs: null,
      hooks: false,
      handlers: null,
    };
  return S._take;
}

function takeBridge() {
  return typeof window !== "undefined" &&
    window.api &&
    typeof window.api.takeAppend === "function"
    ? window.api
    : null;
}

/* 视口口径：**开录那一刻**的真实窗口尺寸（CSS 像素）+ devicePixelRatio。 */
function takeViewportNow() {
  const w = Math.max(1, Math.round(Number(window.innerWidth) || 0));
  const h = Math.max(1, Math.round(Number(window.innerHeight) || 0));
  const dpr = Number(window.devicePixelRatio) || 1;
  return { width: w, height: h, dpr: Math.round(dpr * 100) / 100 };
}

/* 上送时随批带的 start：主进程只在**第一次**见到这条 take 时用它建账，所以三个视口键
   必须跟着一起走（否则主进程侧建的还是默认视口）。 */
function takeStartPayload(rec) {
  const vp = (rec && rec.viewport) || takeViewportNow();
  return {
    startedAtMs: rec.startedAtMs,
    fps: rec.fps,
    wfName: (S.wf && S.wf.name) || "",
    width: vp.width,
    height: vp.height,
    dpr: vp.dpr,
  };
}

/* 上送用的文档形状：只带真源五键（take 的文档轨道与 contentHash 覆盖面一致）。 */
function takeDocPayload(doc) {
  const d = doc || {};
  const cur = S.wf || {};
  const T = typeof window !== "undefined" ? window.MTCanvasTake : null;
  const nodes = d.nodes || [];
  return {
    name: String((d.name != null ? d.name : cur.name) || ""),
    nodes: T && typeof T.stripBinary === "function" ? T.stripBinary(nodes) : nodes,
    wires: d.wires || [],
    groups: d.groups || [],
    marks: d.marks || [],
  };
}

/* pushHistory 的旁路：录的时候抄一份结果态，不录时原样返回（调用点写成一行，行为不变） */
function takeHistorySnap(snap) {
  const rec = takeRec();
  if (rec.on && snap) takeQueueDoc(snap);
  return snap;
}

/* 只认「正在录的那张画布」：录制中途切到别的画布时，那边的 pushHistory / 相机变换一律不记 ——
   一份 take 只能有一条文档时间轴，混进第二张画布，重放出来就是两张图叠在一起。 */
function takeOwnsCanvas(rec) {
  const id = (S.wf && S.wf.id) || "";
  return !rec.wfId || !id || id === rec.wfId;
}

function takeQueueDoc(doc) {
  const rec = takeRec();
  if (!rec.on || !doc || !takeOwnsCanvas(rec)) return;
  rec.queue.push({ t: "doc", ms: Date.now(), doc: takeDocPayload(doc) });
  rec.docs++;
  /* 文档态**立刻上送**（不攒批）：Agent 侧的编辑回执也在往同一条账里写，这一份晚到就会被
     排到它后面，重放会先看到「改后」再看到「改前」。相机采样才走攒批（一次拖动几十帧）。 */
  takeFlush();
}

/* applyTransform 的旁路：值没变就一条都不记（平移时每帧都会走到这里） */
function takeRecordCam() {
  const rec = takeRec();
  if (!rec.on || !takeOwnsCanvas(rec)) return;
  const cam = S.cam || {};
  const x = Number(cam.x) || 0;
  const y = Number(cam.y) || 0;
  const z = Number(cam.z) || 1;
  const last = rec.lastCam;
  if (last && last.x === x && last.y === y && last.z === z) return;
  rec.lastCam = { x, y, z };
  rec.queue.push({ t: "cam", ms: Date.now(), x, y, z });
  rec.cams++;
  takeScheduleFlush();
}

/* ── 采样点：指针 / UI 现场 / 文字关键点 / 整窗壳快照 */
const TAKE_TEXT_IDLE_MS = 700; /* 停笔：这么久没有新输入就把整串值记下来 */
const TAKE_UI_POLL_MS = 250; /* UI 现场轮询（选中 / 悬停 / 展开壳） */
/* 壳快照最短间隔：录制胶囊上的秒数 / 字节数每 500ms 重绘一次，间隔太短就会被它带节奏
   （400ms 时一分钟的账能录进五十多份壳，8MB 上限一分钟就顶）。1.5s 一份，面板切换照样跟得上。 */
const TAKE_SHELL_MIN_MS = 1500;
/* 与 canvas-take.js 的 shellBytes 软上限同口径（32MB） */
const TAKE_SHELL_MAX_BYTES = 32 * 1024 * 1024;
/* 录制器自己的键面不进壳快照（它是「正在录」这件事的读数，不是被录的画布现场；
   而且它每半秒变一次，留着就是把壳快照的频率与体积一起毁掉）。 */
const TAKE_SHELL_SELF_SEL = "#takeUi, #takeToast";
const TAKE_SHELL_MAX_TRIM = 200; /* 一次最多换掉多少条「看不见的正文」 */
/* 快照走查上限：不可见子树的判据要逐个量布局，一次录制里 1.5s 走一遍，给个硬上限免得
   超大 DOM 把录制卡住（走不完的部分照旧进快照，只是少裁一点）。 */
const TAKE_SHELL_WALK_MAX = 8000;
/* 一份壳快照的目标上限（只对**可见内容**超标的场景生效）：可见的会话正文在屏上时一份就几百 KB，
   超预算就把最大的可滚内容区折成同尺寸空位（面板位置 / 尺寸不变），折到预算以内为止。 */
const TAKE_SHELL_BUDGET = 320 * 1024;

/** 在录、没暂停、而且录的还是「正在看的那张画布」→ 返回 rec；否则 null（所有采样点的第一个门） */
function takeLive() {
  const rec = takeRec();
  if (!rec.on || rec.paused) return null;
  /* 录制中途切到别的画布：那边的指针 / 现场 / 壳一律不记（与 takeRecordCam 同一条纪律） */
  return takeOwnsCanvas(rec) ? rec : null;
}

/* 世界坐标：toStage 就是 applyTransform 的逆。指针在画布外时同样算得出一个确定的世界点
   （只是落在可视区之外），所以这里不另设分支，只用 inCanvas 把「在不在画布里」记下来。 */
function takeWorldPoint(sx, sy) {
  const cv = $("#canvas");
  let inCanvas = false;
  if (cv) {
    const r = cv.getBoundingClientRect();
    inCanvas = sx >= r.left && sx <= r.right && sy >= r.top && sy <= r.bottom;
  }
  const p = toStage(sx, sy);
  return {
    x: Math.round((Number(p.x) || 0) * 100) / 100,
    y: Math.round((Number(p.y) || 0) * 100) / 100,
    inCanvas,
  };
}

/* 一个光标点落账：「窗口像素 → 世界坐标」只在这里做一次（只在按下 / 抬起时调） */
function takePushPointer(sx, sy, ms, down) {
  const rec = takeLive();
  if (!rec) return;
  const w = takeWorldPoint(sx, sy);
  rec.queue.push({
    t: "pointer",
    ms,
    pt: { x: w.x, y: w.y, down: !!down, sx, sy, inCanvas: w.inCanvas },
  });
  rec.ptrs++;
  rec.ptrLast = { sx, sy, ms };
  takeScheduleFlush();
  /* 点击往往就是选中 / 展开壳发生的那一刻：落一个点就顺手看一眼现场（变了才记） */
  takeSampleUi();
}

/** 指针采样：**只记点击事件** —— down（按下）/ up（抬起，带坐标）；move 只更新「手现在在哪」，
    不落账（它只给悬停命中用）。两次事件之间那段位移从来没录过，所以回放侧也**不补间**：
    停在上一次点击处，到点直接跳过去（见 take-player.js 的 cursorAt）。 */
function takeRecordPointer(ev, kind) {
  const rec = takeLive();
  if (!rec || !ev) return;
  const sx = Number(ev.clientX);
  const sy = Number(ev.clientY);
  if (!isFinite(sx) || !isFinite(sy)) return;
  rec.ptrScreen = { sx, sy };
  if (kind !== "down" && kind !== "up") return;
  const now = Date.now();
  if (kind === "down") {
    rec.ptrDown = true;
    takePushPointer(sx, sy, now, true);
    return;
  }
  /* up：这一条自己 down=false，落账后再把状态清掉 */
  takePushPointer(sx, sy, now, false);
  rec.ptrDown = false;
}

/* 悬停：按最后一次指针位置做 DOM 命中（比世界坐标命中更准 —— 壳层 / 端子 / 内容都算） */
function takeHoverId(rec) {
  const s = (rec || takeRec()).ptrScreen;
  if (!s || typeof document.elementFromPoint !== "function") return "";
  let el = null;
  try {
    el = document.elementFromPoint(s.sx, s.sy);
  } catch (_) {
    el = null;
  }
  const host = el && el.closest ? el.closest("[data-nid]") : null;
  const id = host ? String(host.dataset.nid || "") : "";
  return id && nodeById(id) ? id : "";
}

/** 节点头部菜单条上那排按钮的真值：种类图标 / 标题 / ? / ✕ 由渲染内核自己画，
    这里只收它们中间那段（徽标 / ⚙ 设置 / ▶ 运行 / ■ 停止 / 批量 …）。
    形状：[tag, class, text, innerHTML?]（最后一项只在没有文字时给，图标按钮靠它还原）。 */
function takeHeadButtons() {
  const stage = typeof $ === "function" ? $("#stage") : null;
  if (!stage || typeof stage.querySelectorAll !== "function") return {};
  const out = {};
  for (const el of stage.querySelectorAll(".wf-node[data-nid]")) {
    const nid = String((el.dataset && el.dataset.nid) || "");
    if (!nid) continue;
    let head = null;
    for (const c of el.children) if (c.classList && c.classList.contains("n-head")) head = c;
    if (!head) continue;
    const list = [];
    for (const b of head.children) {
      const cls = String(b.getAttribute("class") || "");
      if (!cls) continue;
      if (/(^|\s)n-drag-handle(\s|$)/.test(cls) || /(^|\s)n-title(\s|$)/.test(cls)) continue;
      if (/(^|\s)n-help-btn(\s|$)/.test(cls) || /(^|\s)n-del(\s|$)/.test(cls)) continue;
      const text = String(b.textContent || "").replace(/\s+/g, " ").trim();
      const row = [String(b.tagName || "SPAN").toLowerCase(), cls, text];
      if (!text) {
        const inner = String(b.innerHTML || "");
        if (inner && inner.length <= 600) row.push(inner);
      }
      list.push(row);
    }
    if (list.length) out[nid] = list;
  }
  return out;
}

/** UI 现场：选中 / 悬停 / 展开壳 / 当前层 / 头部按钮（值恒为具体值，见本节头注释） */
function takeUiSnapshot(rec) {
  const ids = [];
  if (S.selSet && typeof S.selSet.forEach === "function" && S.selSet.size)
    S.selSet.forEach((id) => ids.push(String(id)));
  else if (S.sel) ids.push(String(S.sel));
  ids.sort();
  const shells = [];
  for (const n of (S.wf && S.wf.nodes) || [])
    if (n && n.kind === "super" && n.superOpen) shells.push(String(n.id));
  shells.sort();
  return {
    sel: ids,
    hover: takeHoverId(rec),
    shells,
    layer: String((typeof currentSuperFocus === "function" && currentSuperFocus()) || ""),
    head: takeHeadButtons(),
  };
}

/** 采一次 UI 现场：只把变了的键塞进一条 ui 条目（没变就一条都不记） */
function takeSampleUi() {
  const rec = takeLive();
  if (!rec) return;
  const snap = takeUiSnapshot(rec);
  const prev = rec.uiPrev || { sel: [], hover: "", shells: [], layer: "", head: {} };
  const set = {};
  let changed = false;
  for (const k of ["sel", "hover", "shells", "layer", "head"]) {
    if (JSON.stringify(snap[k]) === JSON.stringify(prev[k])) continue;
    set[k] = snap[k];
    changed = true;
  }
  if (!changed) return;
  rec.uiPrev = snap;
  rec.queue.push({ t: "ui", ms: Date.now(), ui: set });
  rec.uis++;
  takeScheduleFlush();
}

/** 能不能当「文字关键点」采：输入控件 / 可选区（密码框一律不采，值不许进 take） */
function takeIsField(el) {
  if (!el || !el.tagName) return false;
  const tag = String(el.tagName);
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag === "INPUT") return String(el.type || "") !== "password";
  return !!el.isContentEditable;
}

function takeFieldValueOf(el) {
  if (!el) return "";
  if (typeof el.value === "string") return el.value;
  return String(el.textContent || "");
}

/* 字段的稳定键：画布节点字段认「节点 id + 标签名 + 同标签序号」；壳内输入框认 id
   （#assistInput 这类）。键要能从结果态复原出来，所以不用随机 id / 文案。 */
function takeFieldKeyOf(el) {
  if (!el || !el.tagName) return "";
  const tag = String(el.tagName).toLowerCase();
  const host = el.closest ? el.closest("[data-nid]") : null;
  const nid = host ? String(host.dataset.nid || "") : "";
  if (nid) {
    const list = host.querySelectorAll(tag);
    let idx = 0;
    for (let i = 0; i < list.length; i++)
      if (list[i] === el) {
        idx = i;
        break;
      }
    return "text:" + nid + ":" + tag + "#" + idx;
  }
  if (el.id) return "text:#" + String(el.id);
  return "";
}

/** 文字关键点：记整串值（停笔 / 失焦时各调一次）；值没变不记 */
function takeRecordText(el) {
  const rec = takeLive();
  if (!rec || !takeIsField(el)) return;
  const key = takeFieldKeyOf(el);
  if (!key) return;
  const val = takeFieldValueOf(el);
  if (rec.textPrev[key] === val) return;
  rec.textPrev[key] = val;
  /* 落 uiTrack：键名 text:… 与 sel / hover / shells 互不冲突 */
  rec.queue.push({ t: "ui", ms: Date.now(), ui: { [key]: val } });
  rec.texts++;
  takeScheduleFlush();
}

/** 停笔计时：700ms 没有新输入就把那一格的值记下来（继续输入就重新计时） */
function takeArmTextIdle(el) {
  const rec = takeLive();
  if (!rec) return;
  if (rec.textTimer) clearTimeout(rec.textTimer);
  rec.textEl = el;
  rec.textTimer = setTimeout(() => {
    rec.textTimer = 0;
    const r = takeLive();
    if (!r) return;
    const el0 = r.textEl;
    r.textEl = null;
    takeRecordText(el0);
  }, TAKE_TEXT_IDLE_MS);
}

/* FNV-1a（32 位）+ 长度：壳快照的内容哈希（只用于去重，不参与重放） */
function takeHashOf(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = (h * 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0") + "-" + s.length.toString(16);
}

/* 元素 → 「从 root 起算的子节点下标路径」（克隆照这条路径改，真 DOM 不动） */
function takePathOf(root, el) {
  const path = [];
  let cur = el;
  while (cur && cur !== root) {
    const p = cur.parentElement;
    if (!p) return null;
    path.unshift(Array.prototype.indexOf.call(p.children, cur));
    cur = p;
  }
  return cur === root ? path : null;
}

function takeByPath(root, path) {
  let el = root;
  for (let i = 0; i < path.length; i++) {
    const kids = el && el.children;
    if (!kids || !kids[path[i]]) return null;
    el = kids[path[i]];
  }
  return el;
}

/* 真 DOM 上量一次：不可见子树 / 滚出可视区的叶子正文 / 要换空位的媒体 / 可滚内容区，
   一律记路径（克隆之后照路径改，真 DOM 一个字节都不动） */
function takeShellTrimTargets(root) {
  /* ① 不可见子树：**回放里它本来就不占一个像素**，一个字节都不该进 take（实测一次 36 秒的 */
  const hidden = [];
  let walks = TAKE_SHELL_WALK_MAX;
  const walkHidden = (el) => {
    for (let i = 0; i < el.children.length && walks > 0; i++) {
      const c = el.children[i];
      walks--;
      let shown = true;
      try {
        if (typeof c.checkVisibility === "function")
          shown = c.checkVisibility({ checkVisibilityCSS: true, checkOpacity: false });
        else shown = c.getClientRects().length > 0;
      } catch (_) {
        shown = true;
      }
      /* display:contents 这类：自己没盒子、子节点照渲染 —— 子节点有几何就不许整棵删 */
      if (!shown && c.children.length) {
        for (const k of c.children) {
          if (k.getClientRects().length) {
            shown = true;
            break;
          }
        }
      }
      if (!shown) {
        if (c.children.length || String(c.textContent || "").trim()) {
          const p = takePathOf(root, c);
          if (p) hidden.push(p);
        }
        continue; /* 整棵都不再往下走 */
      }
      walkHidden(c);
    }
  };
  walkHidden(root);
  const texts = [];
  const media = [];
  for (const el of root.querySelectorAll(
    "video, webview, [data-live2d], #assistLive2d, #assistLive2d canvas",
  )) {
    const p = takePathOf(root, el);
    if (!p) continue;
    const r = el.getBoundingClientRect();
    media.push({
      path: p,
      tag: String(el.tagName || "").toLowerCase(),
      w: Math.round(r.width),
      h: Math.round(r.height),
    });
  }
  /* 条目正文：只在「真的能滚」的容器里找叶子 —— 不扫全树（一份快照几十毫秒就打不住） */
  const hosts = [];
  const cands = root.querySelectorAll("div, ul, ol, section, aside, main");
  for (let i = 0; i < cands.length && i < 1500; i++) {
    const el = cands[i];
    if (!(el.scrollHeight > el.clientHeight + 4) || el.clientHeight < 1) continue;
    const ov = getComputedStyle(el).overflowY;
    if (ov === "auto" || ov === "scroll") hosts.push(el);
  }
  for (const host of hosts) {
    const hr = host.getBoundingClientRect();
    const leaves = host.querySelectorAll("*");
    for (let i = 0; i < leaves.length && texts.length < TAKE_SHELL_MAX_TRIM; i++) {
      const el = leaves[i];
      if (el.children.length) continue; /* 只认叶子：换正文不能把结构一起换掉 */
      if (String(el.textContent || "").trim().length < 20) continue;
      const r = el.getBoundingClientRect();
      if (!r.width && !r.height) continue;
      if (r.bottom > hr.top + 1 && r.top < hr.bottom - 1) continue; /* 还看得见 */
      const p = takePathOf(root, el);
      if (p) texts.push(p);
    }
  }
  /* 可滚内容区（超预算时的保底折点）：按克隆后的字节数从大到小排，只要几条，现量。
     #canvas 里面的不算：那一片马上要整个清空，清空会改它内部的下标路径。 */
  const collapses = hosts
    .filter((el) => !(el.closest && el.closest("#canvas")))
    .map((el) => ({ path: takePathOf(root, el), bytes: String(el.innerHTML || "").length }))
    .filter((h) => h.path && h.bytes > 8 * 1024)
    .sort((a, b) => b.bytes - a.bytes);
  return { hidden, texts, media, collapses };
}

/* 壳快照的根样式：**body 自己的排版与主题令牌都带不进 outerHTML** —— `body` 元素一进 */
function takeShellRootCss() {
  const b = document.body;
  if (!b) return "";
  const cs = getComputedStyle(b);
  const box = [
    "display",
    "flex-direction",
    "flex-wrap",
    "align-items",
    "justify-content",
    "gap",
    "padding",
    "box-sizing",
    "overflow",
    "font-family",
    "font-size",
    "line-height",
    "color",
    "background-color",
  ];
  const out = ["position:absolute", "left:0", "top:0", "width:100%", "height:100%"];
  for (const k of box) {
    const v = cs.getPropertyValue(k);
    if (v) out.push(k + ":" + v);
  }
  for (let i = 0; i < cs.length; i++) {
    const p = cs[i];
    if (p.slice(0, 2) === "--") out.push(p + ":" + cs.getPropertyValue(p));
  }
  return out.join(";");
}

/** 整窗壳快照（已裁过的 outerHTML）：只读、只量几何，改的全是克隆 */
function takeShellHtml() {
  const root = document.body;
  if (!root) return "";
  const trim = takeShellTrimTargets(root);
  const clone = root.cloneNode(true); /* 先克隆：后面所有裁剪都只动这一份 */
  /* ⓪ 不可见子树整棵换掉（display:none / hidden / 零几何）：回放里它本来就不占一个像素。 */
  for (let i = trim.hidden.length - 1; i >= 0; i--) {
    const el = takeByPath(clone, trim.hidden[i]);
    if (!el || !el.parentElement) continue;
    const stub = clone.ownerDocument.createElement("div");
    stub.setAttribute("hidden", "");
    el.parentElement.replaceChild(stub, el);
  }
  /* ① 滚出可视区的条目正文 →「…」 */
  for (const p of trim.texts) {
    const el = takeByPath(clone, p);
    if (el) el.textContent = "…";
  }
  /* ② 媒体 → 同尺寸空位（webview 带登录态、video 是解码器、live2d 是 GPU 画布，
        这些东西在 outerHTML 里没有可重放的内容） */
  for (const m of trim.media) {
    const el = takeByPath(clone, m.path);
    if (!el || !el.parentElement) continue;
    const box = clone.ownerDocument.createElement("div");
    box.className = "take-blank take-blank-" + m.tag;
    box.setAttribute("data-take-empty", m.tag);
    if (m.w || m.h) box.setAttribute("style", "width:" + m.w + "px;height:" + m.h + "px");
    el.parentElement.replaceChild(box, el);
  }
  /* ③ #canvas 内部全清空（连线 / 端子 / 标注每帧由文档轨道重算，容器与工具条留着）： */
  const cv = clone.querySelector("#canvas");
  if (cv) while (cv.firstChild) cv.removeChild(cv.firstChild);
  /* ④ #stage 的内联 transform 剔掉：相机走 camTrack，留着会让平移期间每份快照都「不一样」 */
  const st = clone.querySelector("#stage");
  if (st) st.removeAttribute("style");
  /* ⑤ 录制器自己的键面剔掉（见 TAKE_SHELL_SELF_SEL 的注释）：它是「正在录」的读数，不是现场 */
  for (const self of clone.querySelectorAll(TAKE_SHELL_SELF_SEL)) self.remove();
  /* ⑥ 体积闸（保底）：可见内容也可能很大（会话正文摊在屏上时一份快照就是几百 KB）。 */
  const bodyCls = root.className ? String(root.className) : "";
  const cls = "take-shell-root" + (bodyCls ? " " + bodyCls : "");
  const rootCss = takeShellRootCss();
  const wrap = (inner) =>
    '<div class="' + cls + '"' +
    (bodyCls ? ' data-take-body-class="' + bodyCls.replace(/"/g, "&quot;") + '"' : "") +
    ' style="' + rootCss + '">' + inner + "</div>";
  let html = wrap(clone.innerHTML);
  for (let i = 0; i < trim.collapses.length && html.length > TAKE_SHELL_BUDGET; i++) {
    const host = takeByPath(clone, trim.collapses[i].path);
    /* 只认真元素：那一格要是已经被换成注释（不可见子树）或干脆没了，就跳过这一条 */
    if (!host || host.nodeType !== 1 || host === cv) continue;
    const box = clone.ownerDocument.createElement("div");
    box.setAttribute("data-take-collapsed", "scroll");
    box.setAttribute("style", "width:100%;height:100%");
    while (host.firstChild) host.removeChild(host.firstChild);
    host.appendChild(box);
    html = wrap(clone.innerHTML);
  }
  return html;
}

/** 采一份壳快照：内容哈希去重 + 字节软上限（与 canvas-take.js 同口径） */
function takeSampleShell(src) {
  const rec = takeLive();
  if (!rec) return;
  const html = takeShellHtml();
  if (!html) return;
  const h = takeHashOf(html);
  if (rec.shellHash === h) return; /* 与上一份一样：一条都不记 */
  if (rec.shellBytes + html.length > TAKE_SHELL_MAX_BYTES) {
    rec.shellDropped++; /* 超软上限：不再往里塞（内核那侧也只 warn） */
    return;
  }
  rec.shellHash = h;
  rec.shellBytes += html.length;
  rec.shellAt = Date.now();
  rec.shells++;
  rec.queue.push({ t: "shell", ms: Date.now(), html, src: src || "ui" });
  takeScheduleFlush();
}

/* 壳采样间隔：账小的时候照 1.5s 走；账已经攒到 8MB / 16MB 就放稀到 4s / 8s。
   长录制不该因为「界面一直在动」就把账录成几百 MB —— 内容那半已经靠「只录可见 + 体积闸」
   压过了，剩下能省的只有重复的壳。 */
function takeShellIntervalMs(rec) {
  const mb = rec.shellBytes / (1024 * 1024);
  if (mb > 16) return 8000;
  if (mb > 8) return 4000;
  return TAKE_SHELL_MIN_MS;
}

/* MutationObserver 的落点：抖得再凶也只按「当前档位的最短间隔」走 */
function takeMarkShellDirty() {
  const rec = takeLive();
  if (!rec || rec.shellTimer) return;
  const wait = Math.max(0, takeShellIntervalMs(rec) - (Date.now() - (rec.shellAt || 0)));
  rec.shellTimer = setTimeout(() => {
    rec.shellTimer = 0;
    takeSampleShell("mutation");
  }, wait);
}

/** 挂采样：开录时一次（暂停 / 收尾时由 takeHooksDetach 摘干净） */
function takeHooksAttach() {
  const rec = takeRec();
  if (rec.hooks) return;
  rec.hooks = true;
  const H =
    rec.handlers ||
    (rec.handlers = {
      down: (ev) => takeRecordPointer(ev, "down"),
      up: (ev) => takeRecordPointer(ev, "up"),
      move: (ev) => takeRecordPointer(ev, "move"),
      /* 输入 / 失焦：停笔记一次、失焦再记一次（同一格值没变就只落一条） */
      input: (ev) => {
        if (takeLive() && takeIsField(ev.target)) takeArmTextIdle(ev.target);
      },
      blur: (ev) => {
        if (takeLive() && takeIsField(ev.target)) takeRecordText(ev.target);
      },
    });
  window.addEventListener("pointerdown", H.down, true);
  window.addEventListener("pointerup", H.up, true);
  window.addEventListener("pointermove", H.move, { capture: true, passive: true });
  document.addEventListener("input", H.input, true);
  document.addEventListener("focusout", H.blur, true);
  if (typeof MutationObserver === "function" && document.body) {
    rec.obs = new MutationObserver((list) => {
      /* 平移 / 缩放每帧都在改 #stage 的 transform：那条不算「壳变了」（见 takeShellHtml ④）。
         录制胶囊（#takeUi / #takeToast）自己每半秒重绘一次：它不进快照（⑤），也不算壳变了 ——
         少了这一条，观察器会被自家读数带着跑，白白克隆 + 序列化整窗。 */
      const hit = list.some(
        (m) =>
          !(
            (m.target && m.target.closest && m.target.closest(TAKE_SHELL_SELF_SEL)) ||
            (m.type === "attributes" &&
              m.attributeName === "style" &&
              m.target &&
              m.target.id === "stage")
          ),
      );
      if (hit) takeMarkShellDirty();
    });
    rec.obs.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      characterData: true,
    });
  }
  rec.uiTimer = setInterval(takeSampleUi, TAKE_UI_POLL_MS);
  takeSampleUi(); /* 起手那一份现场 */
  takeSampleShell("start"); /* 起手那一份壳 */
}

/** 摘采样：暂停 / 收尾时调（监听、观察器、三个计时器一并清掉） */
function takeHooksDetach() {
  const rec = takeRec();
  if (rec.uiTimer) {
    clearInterval(rec.uiTimer);
    rec.uiTimer = 0;
  }
  if (rec.shellTimer) {
    clearTimeout(rec.shellTimer);
    rec.shellTimer = 0;
  }
  if (rec.textTimer) {
    clearTimeout(rec.textTimer);
    rec.textTimer = 0;
  }
  rec.textEl = null;
  rec.ptrScreen = null;
  if (rec.obs) {
    try {
      rec.obs.disconnect();
    } catch (_) {
      /* 已经断开过 */
    }
    rec.obs = null;
  }
  if (!rec.hooks) return;
  rec.hooks = false;
  const H = rec.handlers;
  if (!H) return;
  window.removeEventListener("pointerdown", H.down, true);
  window.removeEventListener("pointerup", H.up, true);
  window.removeEventListener("pointermove", H.move, true);
  document.removeEventListener("input", H.input, true);
  document.removeEventListener("focusout", H.blur, true);
}

/* 攒批上送：相机采样一次一送会把 IPC 打成筛子 */
function takeScheduleFlush() {
  const rec = takeRec();
  if (!rec.on || rec.timer) return;
  rec.timer = setTimeout(() => {
    rec.timer = 0;
    takeFlush();
  }, 700);
}

async function takeFlush() {
  const rec = takeRec();
  if (!rec.on) return { ok: false, error: "off" };
  const api = takeBridge();
  if (!api) return { ok: false, error: "no_bridge" };
  if (rec.timer) {
    clearTimeout(rec.timer);
    rec.timer = 0;
  }
  /* 串行排队：文档态立刻上送、相机采样攒批，两条路都会叫到这里 —— 排进同一条链，
     免得两批交叉上送（后到的那批反而先落盘，轨道顺序就乱了） */
  const prev = rec.pending || Promise.resolve();
  rec.pending = prev.then(
    () => takeSendBatch(rec, api),
    () => takeSendBatch(rec, api),
  );
  return rec.pending;
}

async function takeSendBatch(rec, api) {
  if (!rec.on || !rec.queue.length) return { ok: true, sent: 0 };
  const batch = rec.queue.splice(0, 400);
  try {
    const r = await api.takeAppend({
      wfId: rec.wfId,
      takeId: rec.takeId,
      start: takeStartPayload(rec),
      entries: batch,
    });
    if (r && r.ok) {
      rec.sent += batch.length;
      /* 已写字节：主进程每次落盘回的就是「当时那份 take 文件」的字节数，
         取最后一次的值（同一份账累计覆盖写，不该把每次的字节加在一起） */
      if (r.bytes) rec.bytes = Number(r.bytes) || rec.bytes;
      rec.lastErr = "";
    } else {
      /* 上送失败：把这批退回队头（宁可下次重发，不许静默丢帧） */
      rec.queue = batch.concat(rec.queue);
      rec.lastErr = String((r && r.error) || "append_failed");
    }
  } catch (err) {
    rec.queue = batch.concat(rec.queue);
    rec.lastErr = String((err && err.message) || err);
  }
  if (rec.queue.length) takeScheduleFlush();
  return { ok: !rec.lastErr, sent: batch.length, error: rec.lastErr };
}

/** 开录：先记一份「现在的画布」当基础态（没有它，后面所有差量都没有可贴的地方） */
function canvasTakeStart(opts) {
  const o = opts && typeof opts === "object" ? opts : {};
  const rec = takeRec();
  if (rec.on) return { ok: false, error: I18n.t("已经在录制：") + rec.takeId };
  const T = typeof window !== "undefined" ? window.MTCanvasTake : null;
  if (!T) return { ok: false, error: I18n.t("录制不可用：canvas-take.js 未加载") };
  if (!takeBridge()) return { ok: false, error: I18n.t("录制不可用：主进程桥未就绪") };
  const at = Date.now();
  const vp = takeViewportNow();
  const take = T.newTake({
    id: o.takeId,
    wfId: (S.wf && S.wf.id) || "",
    wfName: (S.wf && S.wf.name) || "",
    fps: o.fps || 30,
    startedAtMs: at,
    width: vp.width,
    height: vp.height,
    dpr: vp.dpr,
  });
  rec.on = true;
  rec.takeId = take.id;
  rec.wfId = take.wfId;
  rec.startedAtMs = at;
  rec.fps = take.fps;
  rec.viewport = { width: take.width, height: take.height, dpr: take.dpr };
  rec.queue = [];
  rec.timer = 0;
  rec.pending = null;
  rec.sent = 0;
  rec.bytes = 0;
  rec.docs = 0;
  rec.cams = 0;
  rec.ptrs = 0;
  rec.uis = 0;
  rec.texts = 0;
  rec.shells = 0;
  rec.shellBytes = 0;
  rec.shellDropped = 0;
  rec.shellHash = "";
  rec.shellAt = 0;
  rec.paused = false;
  rec.uiPrev = { sel: [], hover: "", shells: [], layer: "", head: {} };
  rec.textPrev = {};
  rec.ptrLast = null;
  rec.ptrScreen = null;
  rec.ptrDown = false;
  rec.lastCam = null;
  rec.lastErr = "";
  takeQueueDoc(S.wf);
  takeRecordCam();
  /* 采样从这里开始挂（指针 / UI / 文字 / 壳快照）：不录时一个监听都不挂 */
  takeHooksAttach();
  return { ok: true, takeId: take.id, wfId: take.wfId, fps: take.fps, paused: false };
}

/** 暂停：暂停期间一条轨都不采（监听一并摘下 = 真零开销）；已采的先落盘 */
function canvasTakePause() {
  const rec = takeRec();
  if (!rec.on) return { ok: false, error: "not_recording" };
  if (rec.paused) return { ok: true, paused: true, takeId: rec.takeId };
  /* 还压在「停笔」计时里的那一格先补记，别把用户刚敲的字丢掉 */
  if (rec.textTimer) {
    clearTimeout(rec.textTimer);
    rec.textTimer = 0;
    const el = rec.textEl;
    rec.textEl = null;
    takeRecordText(el);
  }
  rec.paused = true;
  takeHooksDetach();
  takeFlush();
  return { ok: true, paused: true, takeId: rec.takeId, bytes: rec.bytes, sent: rec.sent };
}

/** 继续：暂停期间画布可能已经变了，先补一份结果态与机位，再把采样挂回去 */
function canvasTakeResume() {
  const rec = takeRec();
  if (!rec.on) return { ok: false, error: "not_recording" };
  if (!rec.paused) return { ok: true, paused: false, takeId: rec.takeId };
  rec.paused = false;
  takeQueueDoc(S.wf);
  takeRecordCam();
  takeHooksAttach();
  return { ok: true, paused: false, takeId: rec.takeId, bytes: rec.bytes, sent: rec.sent };
}

/** 收尾：补记最后一份结果态（否则最后一笔操作永远不在 take 里）→ 上送 → 定长 / 定校验和 */
async function canvasTakeStop() {
  const rec = takeRec();
  if (!rec.on) return { ok: false, error: "not_recording" };
  /* 先补那一格还压在「停笔」计时里的文字（摘监听之后就找不回那颗元素了），再停采样
     （摘监听 → 收尾这一份不会被新采样插到前面） */
  rec.paused = false; /* 收尾这一笔要能落账（监听马上就摘，不会再有新采样） */
  if (rec.textTimer) {
    clearTimeout(rec.textTimer);
    rec.textTimer = 0;
    const el = rec.textEl;
    rec.textEl = null;
    takeRecordText(el);
  }
  takeHooksDetach();
  takeQueueDoc(S.wf);
  await takeFlush();
  const api = takeBridge();
  const at = Date.now();
  let r = null;
  try {
    r = api
      ? await api.takeAppend({
          wfId: rec.wfId,
          takeId: rec.takeId,
          start: takeStartPayload(rec),
          entries: [],
          stop: { endedAtMs: at },
        })
      : null;
  } catch (err) {
    rec.lastErr = String((err && err.message) || err);
  }
  rec.on = false;
  rec.paused = false;
  rec.lastCam = null;
  const out = {
    ok: !!(r && r.ok),
    takeId: rec.takeId,
    wfId: rec.wfId,
    path: (r && r.path) || "",
    /* 主进程在收尾那一笔顺手生成的自包含播放页（<数据目录>\takes\<wfId>\<takeId>.html）：
       生成失败时是空串 + htmlError 说明，take 本身不受影响 */
    htmlPath: (r && r.htmlPath) || "",
    htmlBytes: (r && r.htmlBytes) || 0,
    htmlError: (r && r.htmlError) || "",
    bytes: (r && r.bytes) || rec.bytes,
    durationFrames: (r && r.durationFrames) || 0,
    finalHash: (r && r.finalHash) || "",
    docs: rec.docs,
    cams: rec.cams,
    ptrs: rec.ptrs,
    uis: rec.uis,
    texts: rec.texts,
    shells: rec.shells,
    shellBytes: rec.shellBytes,
    shellDropped: rec.shellDropped,
    error: (r && r.error) || rec.lastErr || "",
  };
  return out;
}

function canvasTakeStatus() {
  const rec = takeRec();
  return {
    recording: rec.on,
    paused: !!rec.paused,
    takeId: rec.takeId,
    wfId: rec.wfId,
    fps: rec.fps,
    queued: rec.queue.length,
    sent: rec.sent,
    bytes: rec.bytes,
    docs: rec.docs,
    cams: rec.cams,
    ptrs: rec.ptrs,
    uis: rec.uis,
    texts: rec.texts,
    shells: rec.shells,
    shellBytes: rec.shellBytes,
    shellDropped: rec.shellDropped,
    lastError: rec.lastErr,
  };
}

window.CanvasTake = {
  start: canvasTakeStart,
  stop: canvasTakeStop,
  pause: canvasTakePause,
  resume: canvasTakeResume,
  flush: () => takeFlush(),
  status: canvasTakeStatus,
};


