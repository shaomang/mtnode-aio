"use strict";
/* ===== 输入框的 Markdown 预览档（renderer/app-mdpreview.js · 出口 window.MTMdPreview）=====
 *
 * 需求：文本节点板身正文框、文本处理节点（proc_text）提示词框里的 Markdown 能就地渲染出来看。
 * 口径（与用户逐条谈定，别自行放宽）：
 *   · **框内保持源码可编辑**，另给一颗框内右上角的小按钮手动在「源码 / 预览」两档间切；
 *     失焦不自动渲染、框内点击不切回（唯一出口就是那颗按钮）。
 *     **文本节点板身正文框那一颗已按用户要求移除**（absolute 按钮压住正文右上角挡字），
 *     所以现在只有 proc_text 提示词框还挂预览档；supported() 仍认 input_text 是给自验 /
 *     后续复用留的口子，但 buildBody 不再对它 attach。
 *   · 预览态只读（正文不可编），**框的宽高一律不变**（含手动拖过尺寸的节点）：
 *     预览层绝对铺满输入框，内容多了在框内滚动 —— 与输出区同款滚动容器。
 *   · 预览层上文字可选中 / 可复制；链接不可点（链接由全站 renderMarkdown 生成，
 *     与输出区同一口径）。
 *   · 空内容时预览态仍是空框 + 与编辑态完全相同的占位提示。
 *   · 每次切到预览都对当前正文重新渲染一遍（不缓存）。
 *   · 预览开关只是**界面态**：不写进节点、不进保存、不影响运行与下游。
 *
 * 渲染：走全站唯一入口 renderer/app.js 的 renderMarkdown（gfm + breaks，表格 / 公式一并渲染），
 *   样式复用输出区那套 .md，底色就地改成与输入框一致的 var(--code)（见 canvas.css 的 .n-md-prev）。
 *
 * @ 引用 / @标签 / 内嵌图像胶囊必须在预览态保住（用户明确要求）：
 *   它们的原文都是**普通 Markdown 文本**，直接交给 marked 会被当成强调符 / 自动链接吃掉
 *   （正文里的 `*` 会把跨行文本变成 <em>，`@img:xxx` 会被切成 `@img` 加残渣）。
 *   做法：渲染前把这三类片段换成**解析期不可能出现的占位符**（PUA 私用区包围 + 序号，与
 *   renderer/math-render.js 的公式占位符同一套思路），交给 renderMarkdown 解析，最后在
 *   解析结果里把占位符原样注回成高亮 span / 胶囊块 —— 于是 `**@文本节点 2**` 既保住粗体，
 *   又保住 @ 的青色高亮。
 *   占位符只落在「已渲染的 HTML」里做替换，用户输入从不被拼进 HTML，安全纪律不变
 *   （renderMarkdown 自身仍是先转义再解析）。
 *
 * 依赖（全部在调用期取，缺了就降级，不在加载期依赖）：
 *   renderMarkdown / refCandidates / refTagCandidates / atMentionsOf / findCandidateByTitle /
 *   tagByAtToken / promptCapsuleSupported / promptCapsuleMap / promptCapsuleTokens /
 *   PROMPT_CAP_SRC_LABELS / mediaFileUrlOf / fileName / I18n（app.js / app-canvas.js 同层脚本）。
 *
 * 接入点（调用方只加两行，判定与渲染全在本模块）：
 *   · 文本处理节点提示词框 —— renderer/app.js 的 mountPromptTextarea 末尾
 *   · 文本节点板身正文框 —— **已移除**（见上面那颗按钮的说明；app-canvas.js 的
 *     buildBody 不再 attach，也不再有 .n-md-wrap 定位宿主）
 *
 * 附带能力：**画布上 @引用的 hover 预览**（见文件内「@引用 hover 预览（整张画布）」）。
 *   鼠标在节点里被 @ 的青字上停留 300ms 才浮出被引用内容（有图出图，无图出文字摘要），
 *   快速路过不闪。它不属于「预览档」，只是搭在这份文件里（同一处 @ span 的渲染上下文），
 *   自己挂 document 级监听、不要求任何调用方接入。
 */

(function () {
  /* 占位符：PUA 私用区包围 + 序号。marked 不会转义 / 不会自动链接化 / 不会吞掉它，
     用户正文里也敲不出（真敲了也会被 escapeHtml 挡在解析之前）。 */
  const PH_L = "\uE000";
  const PH_R = "\uE001";
  /* 两类占位：@ 引用（节点 / 标签）与内嵌图像胶囊 */
  const PH_AT_RE = new RegExp(PH_L + "(\\d+)" + PH_R, "g");
  const PH_CAP_RE = new RegExp(PH_L + "c(\\d+)" + PH_R, "g");

  /* ta → 本模块给这颗框登记的现场（WeakMap：框被重画即自动回收，不留悬挂引用） */
  const NODES = new WeakMap();
  /* 宿主 → 同一份现场。**节点被重画时（选中 / 改尺寸 / 运行 / 切画布都算）textarea、按钮、
     预览层会整批换成新元素**，旧现场里的三个引用当场作废（表现为「点编辑反而开预览」）。
     所以按钮与 API 一律先用宿主取现场，再把现场里的 ta 指向当前这颗 textarea。 */
  const HOSTS = new WeakMap();

  const T_PREVIEW = () => I18n.t("预览");
  const T_EDIT = () => I18n.t("编辑");
  const T_HINT = () => I18n.t("Markdown 预览 / 回到编辑");

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  /* 预览层里那颗只读胶囊（复用编辑态 .pc-pill 的内层观感：缩略图 + 文件名，不带 ✕）。
     类名另起 .n-md-pill —— 编辑态的 .pc-pill 是绝对定位盖在镜像层上的，不能就地复用。 */
  function pillHtml(entry) {
    if (!entry) return "";
    const url = typeof mediaFileUrlOf === "function" ? mediaFileUrlOf(entry.path) : "";
    const name = String(entry.name || (typeof fileName === "function" ? fileName(entry.path) : "") || "");
    const srcLabel =
      typeof PROMPT_CAP_SRC_LABELS !== "undefined" && PROMPT_CAP_SRC_LABELS[entry.src]
        ? I18n.t(PROMPT_CAP_SRC_LABELS[entry.src])
        : "";
    const title = [name, srcLabel].filter(Boolean).join(" · ");
    return (
      '<span class="n-md-pill"' +
      (title ? ' title="' + esc(title) + '"' : "") +
      ">" +
      (url ? '<img class="pc-thumb" alt="" src="' + esc(url) + '">' : "") +
      '<span class="pc-name">' +
      esc(name) +
      "</span></span>"
    );
  }

  /* @ 命中片段的高亮标签（注回阶段与占位阶段共用同一份写法，两处不会漂） */
  function mark(raw) {
    return '<span class="' + raw.cls + '">' + esc(raw.seg) + "</span>";
  }

  /* 正文 → 预览 HTML。返回 { html, mentions }（mentions 只用于调试 / 测试断言） */
  function previewHtml(node, text) {
    const s = String(text == null ? "" : text);
    if (!s.trim()) return { html: "", mentions: 0 };
    const mentions = [];

    /* ① 内嵌图像胶囊 token：注册表里认得出的才换占位（认不出的原样留着，语义与编辑态一致） */
    const caps = [];
    let work = s;
    if (
      typeof promptCapsuleSupported === "function" &&
      promptCapsuleSupported(node) &&
      typeof promptCapsuleMap === "function" &&
      typeof promptCapsuleTokens === "function"
    ) {
      const reg = promptCapsuleMap(node);
      if (reg.size) {
        const toks = promptCapsuleTokens(s);
        let out = "";
        let last = 0;
        for (const t of toks) {
          const e = reg.get(String(t.id));
          if (!e) continue;
          out += s.slice(last, t.start) + PH_L + "c" + caps.length + PH_R;
          caps.push(e);
          last = t.end;
        }
        out += s.slice(last);
        work = out;
      }
    }

    /* ② @ 节点引用 / @标签：切词与匹配规则和编辑态高亮同源（atMentionsOf + 同一套判定），
          所以「预览里高亮的」与「编辑态高亮的 / 运行期真会解析的」严格一致。 */
    let cands = [];
    let tags = new Set();
    let names = [];
    try {
      cands = typeof refCandidates === "function" ? refCandidates(node) || [] : [];
      tags =
        typeof refTagCandidates === "function" ? new Set(refTagCandidates(node) || []) : new Set();
      names = typeof atRefNamesFor === "function" ? atRefNamesFor(cands) : [];
    } catch (_) {
      cands = [];
      tags = new Set();
      names = [];
    }
    if (names.length && typeof atMentionsOf === "function") {
      const hits = atMentionsOf(work, names);
      if (hits.length) {
        let out = "";
        let last = 0;
        for (const h of hits) {
          const key = h.name || h.token;
          /* 判定与编辑态高亮同源：findCandidateByTitle / tagByAtToken 吃的是**去 @ 的键** */
          const tag = typeof tagByAtToken === "function" ? tagByAtToken(key) : "";
          const cls =
            typeof findCandidateByTitle === "function" && findCandidateByTitle(cands, key)
              ? "at-ref-node"
              : tag && tags.has(tag)
                ? "at-ref-tag"
                : "";
          if (!cls) continue; /* 不认识的 @ 原样保留，不上高亮（编辑态同口径） */
          const seg = work.slice(h.start, h.end);
          out += work.slice(last, h.start) + PH_L + mentions.length + PH_R;
          mentions.push({ seg, cls });
          last = h.end;
        }
        out += work.slice(last);
        work = out;
      }
    }

    /* ③ 交给全站唯一入口渲染（表格 / 公式一并渲染） */
    let html = "";
    try {
      html =
        typeof renderMarkdown === "function"
          ? String(renderMarkdown(work) || "")
          : "<pre>" + esc(work) + "</pre>";
    } catch (_) {
      html = "<pre>" + esc(work) + "</pre>";
    }

    /* ④ 占位符注回：只替换我们自己发出的那两类占位，其余 HTML 一律不碰 */
    html = html.replace(PH_AT_RE, (m, i) => {
      const it = mentions[Number(i)];
      return it ? mark(it) : m;
    });
    html = html.replace(PH_CAP_RE, (m, i) => {
      const e = caps[Number(i)];
      return e ? pillHtml(e) : m;
    });
    return { html, mentions: mentions.length };
  }

  /* 当前正文：预览永远读 textarea 的真值（框就是真源，不做第二份缓存） */
  function textOf(rec) {
    return String((rec && rec.ta && rec.ta.value) || "");
  }

  function render(rec) {
    if (!rec || !rec.preview) return;
    const src = textOf(rec);
    rec.preview.innerHTML = previewHtml(rec.node, src).html;
    rec.preview.scrollTop = 0;
    rec.lastSrc = src;
    rec.lastHtml = rec.preview.innerHTML;
  }

  function apply(rec) {
    if (!rec) return;
    const on = !!rec.on;
    rec.preview.classList.toggle("on", on);
    /* 预览态：源码只让位、不退出排版（position:absolute 的预览层正是铺在它这份尺寸上，
       display:none 会让包裹层塌成 0 高 —— 那正是「框高会变」这个坑）。 */
    rec.ta.classList.toggle("n-md-src-hidden", on);
    if (on) {
      render(rec);
      rec.ta.setAttribute("aria-hidden", "true");
      rec.btn.classList.add("on");
      rec.btn.textContent = T_EDIT();
    } else {
      rec.preview.innerHTML = "";
      rec.ta.removeAttribute("aria-hidden");
      rec.btn.classList.remove("on");
      rec.btn.textContent = T_PREVIEW();
    }
    rec.btn.title = T_HINT();
    rec.btn.setAttribute("aria-label", rec.btn.title);
    rec.btn.setAttribute("aria-pressed", on ? "true" : "false");
  }

  /* 按宿主找现场：节点重画后 textarea / 按钮 / 预览层都是新元素，宿主是同一颗
     （.n-prompt-wrap 由提示词框那边重建，重画即连同现场一起换掉）。
     找不到现场时退回按 textarea 找（attach 那一刻的调用路径）。 */
  function recOf(hostOrTa) {
    if (!hostOrTa) return null;
    const rec =
      hostOrTa.tagName === "TEXTAREA"
        ? NODES.get(hostOrTa) || HOSTS.get(hostOrTa.parentNode || {})
        : HOSTS.get(hostOrTa);
    if (!rec) return null;
    if (rec.host && rec.host.isConnected === false) return null; /* 节点被删 / 切了画布 */
    return rec;
  }

  /* 每次要动 DOM 之前先问一句：现场里的三个引用还是当前这一帧的元素吗？
     不是就按宿主重新认一遍（宿主自己也被换过 → 整份现场作废，返回 null）。
     认的时候**档位一律回到编辑态**：新按钮 new 出来就是「预览」文案，若续用旧的 on，
     用户点一下会「看着像预览、实际是关掉」—— 宁可让他再点一次，也不给错位的档位。 */
  function rehost(rec) {
    if (!rec) return null;
    if (rec.btn && rec.btn.isConnected === false) {
      const host = rec.host;
      if (!host || host.isConnected === false) return null;
      const btn = host.querySelector(".n-md-toggle");
      const prev = host.querySelector(".n-md-prev");
      const ta = host.querySelector("textarea");
      if (!btn || !prev || !ta) return null;
      rec.btn = btn;
      rec.preview = prev;
      rec.ta = ta;
      rec.on = false;
      rec.lastHtml = null; /* 换了层，缓存内容作废 */
      rec.lastSrc = null;
      apply(rec);
    }
    return rec;
  }

  /* 把当前档位摆正（框被重画 / 节点正文被上游改写后调用）。
     正文没变就只搬现场、不重画 —— 否则预览态里每次滚动 / 选中都会把预览层重画一遍，
     滚动位置当场被拉回顶部。 */
  function refresh(hostOrTa) {
    const rec = rehost(recOf(hostOrTa));
    if (!rec || !rec.on) return;
    if (rec.lastHtml != null && textOf(rec) === rec.lastSrc) return;
    render(rec);
  }

  /* 只读面（node.ro / 继承输入 / 批量条目）不需要预览档：那些框本身就是只读展示 */
  function supported(node) {
    if (!node) return false;
    return (
      node.kind === "input_text" || node.kind === "proc_text"
    );
  }

  /* 一次挂载：宿主上补预览层 + 右上角那颗开关，现场按宿主与 textarea 双向登记
     （宿主那份用于「节点重画后按宿主找回现场」，textarea 那份用于按框调 API）。 */
  function attach(ta, node, opts) {
    if (!ta || !node) return null;
    if (!supported(node)) return null;
    const host = ta.parentNode;
    if (!host) return null;
    /* 同一颗宿主上已经挂过（重复调用 / 重画后忘了清）→ 复用现场，不叠第二套 */
    const old = HOSTS.get(host);
    if (old && old.btn && old.btn.isConnected !== false && old.ta) {
      old.ta = ta;
      NODES.set(ta, old);
      const cur = rehost(old);
      if (cur) return cur;
    }
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "n-md-toggle";
    btn.textContent = T_PREVIEW();
    btn.title = T_HINT();
    btn.setAttribute("aria-label", btn.title);
    btn.setAttribute("aria-pressed", "false");
    const prev = document.createElement("div");
    prev.className = "n-md-prev md";
    prev.setAttribute("aria-hidden", "true");
    /* 空内容时的占位文案与编辑态同源：直接用这颗 textarea 自己的 placeholder，
       不在预览层里再抄一份（两处文案永远不会漂）。 */
    prev.setAttribute("data-ph", String(ta.placeholder || ""));
    /* 按钮与预览层都挂在**输入的宿主**上（不是 textarea 的父级 iframe 式包装）：
       预览层铺满宿主，于是「框高不变」天然成立 —— 它不参与排版，只覆盖。 */
    host.appendChild(prev);
    host.appendChild(btn);
    /* 现场登记的键名与两处读取严格同名：preview / btn / ta / node / host。
       改名时三处一起改 —— 少改一处就是「切换时抛异常、预览根本不出现」。 */
    const rec = { ta, node, host, btn, preview: prev, on: false };
    NODES.set(ta, rec);
    HOSTS.set(host, rec);
    btn.addEventListener("mousedown", (ev) => {
      /* 别让这一下落到节点上（画布会开始拖节点）或吃掉 textarea 的焦点语义 */
      ev.preventDefault();
      ev.stopPropagation();
    });
    btn.addEventListener("click", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const cur = recOf(host) || rec;
      cur.on = !cur.on;
      apply(cur);
    });
    /* 编辑态里正文变了（打字 / 上游改写 / 程序写入）→ 预览层若正开着就跟着重画一次 */
    ta.addEventListener("input", () => refresh(ta));
    return rec;
  }

  /* ===== @引用 hover 预览（整张画布）=========================================
   * 需求：画布节点里被 @ 到的引用（青字，如视频节点提示词里的 @某张参考图）
   *   鼠标**停留 300ms** 才浮出被引用内容的预览（快速路过不闪）。
   * 取值与画布节点 body 同源：普通节点走 displayValueOf，素材条目走 assetDisplayValueOfPort；
   * 拿到图就出图（缩略图协议，长边 640），只有文字就出一段摘要；都没有就不弹。
   * 命中方式与高亮同源：span 里的原文就是 @标题，去掉 @ 后交给 findCandidateByTitle。
   * 三种落脚面（配色同源、取值同源，只是「怎么知道鼠标在这个 span 上」不同）：
   *   ① 只读正文里的 span —— 浏览态 .n-md-browse / 只读正文 .n-view（nodeTextViewEl 着色，
   *      视频 / 图片节点的浏览态提示词就是这一种）：span 自己收 mouseover，直接命中；
   *   ② 提示词编辑层 .n-prompt-hl —— 它在 textarea **底下**且 pointer-events:none，
   *      事件永远落在 textarea 上、span 收不到任何指针事件 → 由 textarea 的 mousemove
   *      按 span 的 client rects 做几何命中（见 peekSpanUnderPointer）；
   *   ③ 预览档 .n-md-prev —— 同 ①。
   * 弹层 pointer-events:none —— 它绝不能抢鼠标，否则一浮出就自己把自己关掉。 */
  const PEEK_MS = 300;
  const PEEK_MAX_TXT = 600;
  /* 能承载 @ span 的只读 / 编辑宿主；.n-prompt-hl 那条走几何命中，但列进来是为了让
     命中函数一套口径（将来若把 @ span 放行成可点击，事件路径不用再改） */
  const PEEK_HOST_SEL = ".n-md-prev, .n-md-browse, .n-view, .n-prompt-hl";
  let peekTimer = 0;
  let peekEl = null;
  let peekSpan = null;
  /* 提示词编辑层的几何缓存：一次连续悬停里 span 与它们的矩形都不变，
     缓存住就不必每个 mousemove 都查一遍 DOM（长提示词 + 高频指针事件会明显发烫）。 */
  let peekHit = null;
  let peekMoveAt = 0;
  /* 最后一次指针位置（节流不更新状态时也照记）：定时器到点要按它复核命中 */
  const peekPos = { x: 0, y: 0 };

  function peekHide() {
    if (peekTimer) {
      clearTimeout(peekTimer);
      peekTimer = 0;
    }
    peekSpan = null;
    peekHit = null;
    if (peekEl) {
      peekEl.remove();
      peekEl = null;
    }
  }

  /* span 所在的节点（消费方）：@ 的候选表由它算，与编辑态高亮严格同一份 */
  function peekHostNode(span) {
    const el = span && span.closest ? span.closest(".wf-node") : null;
    const id = el && el.dataset ? String(el.dataset.nid || "") : "";
    return id && typeof nodeById === "function" ? nodeById(id) : null;
  }

  function peekValueOf(cand, consumer) {
    try {
      if (!cand) return null;
      if (cand.__assetItem) {
        return typeof assetDisplayValueOfPort === "function"
          ? assetDisplayValueOfPort(cand.parent, cand.itemIdx)
          : null;
      }
      return typeof displayValueOf === "function" ? displayValueOf(cand, consumer) : null;
    } catch (_) {
      return null;
    }
  }

  function peekImgSrc(p) {
    if (!p) return "";
    if (typeof thumbUrlWithBust === "function") return thumbUrlWithBust(p, undefined, 640);
    return typeof mediaFileUrlOf === "function" ? mediaFileUrlOf(p) : "";
  }

  function peekShow(span) {
    const key = String(span.textContent || "").trim().replace(/^@/, "");
    const host = peekHostNode(span);
    const cands = host && typeof refCandidates === "function" ? refCandidates(host) || [] : [];
    const cand =
      key && cands.length && typeof findCandidateByTitle === "function"
        ? findCandidateByTitle(cands, key)
        : null;
    const v = peekValueOf(cand, host);
    if (!v) return;
    const imgs = [];
    if (v.image) imgs.push(v.image);
    if (Array.isArray(v.images))
      for (const it of v.images) if (it && it.path) imgs.push(it.path);
    let text = "";
    if (v.text != null) text = String(v.text);
    else if (Array.isArray(v.items) && v.items.length)
      text = v.items.map((it) => String((it && it.content) || "")).join("\n\n");
    if (!imgs.length && !text) return;

    if (peekEl) {
      peekEl.remove();
      peekEl = null;
    }
    const box = document.createElement("div");
    box.className = "at-ref-peek";
    const hd = document.createElement("div");
    hd.className = "at-ref-peek-hd";
    hd.textContent =
      "@" + ((cand && cand.title) || key) + (imgs.length > 1 ? " · " + imgs.length + " 张" : "");
    box.appendChild(hd);
    if (imgs.length) {
      const img = document.createElement("img");
      img.className = "at-ref-peek-img";
      img.alt = "";
      img.src = peekImgSrc(imgs[0]);
      box.appendChild(img);
    } else {
      const pre = document.createElement("pre");
      pre.className = "at-ref-peek-txt";
      pre.textContent = text.length > PEEK_MAX_TXT ? text.slice(0, PEEK_MAX_TXT) + " …" : text;
      box.appendChild(pre);
    }
    document.body.appendChild(box);
    /* 贴光标右下；越界就翻到另一侧（先插入再量，尺寸才是真的） */
    const r = box.getBoundingClientRect();
    let x = Number(span.__peekX || 0) + 14;
    let y = Number(span.__peekY || 0) + 16;
    if (x + r.width > window.innerWidth - 8) x = Math.max(8, window.innerWidth - r.width - 8);
    if (y + r.height > window.innerHeight - 8) y = Math.max(8, y - r.height - 28);
    box.style.left = x + "px";
    box.style.top = y + "px";
    peekEl = box;
  }

  function peekSpanOf(t) {
    const span = t && t.closest ? t.closest(".at-ref-node") : null;
    if (!span || !span.closest) return null;
    return span.closest(PEEK_HOST_SEL) ? span : null;
  }

  /* 悬停命中一台状态机（两路事件共用）：换 span 才重置 300ms 计时，同一 span 上
     移动只更新落点，绝不反复重启计时（否则手一直在动就永远不弹）。 */
  function peekHover(span, x, y) {
    if (!span) return;
    if (span === peekSpan) {
      span.__peekX = x;
      span.__peekY = y;
      return;
    }
    peekHide();
    peekSpan = span;
    span.__peekX = x;
    span.__peekY = y;
    peekTimer = setTimeout(() => {
      peekTimer = 0;
      if (peekSpan !== span || !span.isConnected) return;
      /* 提示词编辑层这一路：到点按**最后一次指针位置**复核一次 —— 几何命中被节流到
         30ms，快速划过时空档里那几次移动不会更新状态，不复核就会在指针早已离开的地方
         弹出浮层（表现成「手已经移开了却还是闪了一下」）。 */
      if (span.__peekTa) {
        const liveSpan = peekSpanUnderPointer(span.__peekTa, peekPos.x, peekPos.y);
        if (!liveSpan) return;
        if (liveSpan !== span) {
          liveSpan.__peekTa = span.__peekTa;
          liveSpan.__peekX = peekPos.x;
          liveSpan.__peekY = peekPos.y;
          peekSpan = liveSpan;
          peekShow(liveSpan);
          return;
        }
        span.__peekX = peekPos.x;
        span.__peekY = peekPos.y;
      }
      peekShow(span);
    }, PEEK_MS);
  }

  /* 提示词编辑层的候选矩形（含缓存）：.n-prompt-hl 里的 @ span 是真实排版出来的，
     getClientRects 给的就是它们在屏幕上的准确位置 —— 换成 textarea 侧问「光标在第几个
     字符」反而要另做一份度量，且必然与镜像层错位。缓存键带上滚动位置：框一滚，
     矩形就全部作废。 */
  function peekHitItems(hl, ta) {
    if (ta && typeof ta.scrollTop === "number" && hl.scrollTop !== ta.scrollTop)
      hl.scrollTop = ta.scrollTop;
    if (ta && typeof ta.scrollLeft === "number" && hl.scrollLeft !== ta.scrollLeft)
      hl.scrollLeft = ta.scrollLeft;
    /* 时间桶（500ms）兜住「缓存期间有人改了正文」：悬停时正文几乎不变，
       但上游改写 / 本人一边悬停一边打字都可能让矩形作废 —— 最坏只差半秒。 */
    const sig =
      Math.floor(Date.now() / 500) +
      "|" +
      (hl.textContent ? hl.textContent.length : 0) +
      "|" +
      (hl.scrollTop || 0) +
      "|" +
      (hl.scrollLeft || 0) +
      "|" +
      (ta && ta.scrollTop ? ta.scrollTop : 0) +
      "|" +
      (ta && ta.scrollLeft ? ta.scrollLeft : 0);
    const fc = hl.firstChild || null;
    if (
      peekHit &&
      peekHit.hl === hl &&
      peekHit.sig === sig &&
      peekHit.firstChild === fc &&
      (!peekHit.items.length || peekHit.items[0].span.isConnected !== false)
    )
      return peekHit.items;
    const items = [];
    const spans = hl.querySelectorAll ? hl.querySelectorAll(".at-ref-node") : [];
    for (let i = 0; i < spans.length; i++) {
      const rects = spans[i].getClientRects ? spans[i].getClientRects() : null;
      if (rects && rects.length) items.push({ span: spans[i], rects: rects });
    }
    peekHit = { hl: hl, sig: sig, firstChild: fc, items: items };
    return items;
  }

  function peekSpanUnderPointer(ta, x, y) {
    if (!ta || !ta.closest) return null;
    const wrap = ta.closest(".n-prompt-wrap");
    const hl = wrap && wrap.querySelector ? wrap.querySelector(".n-prompt-hl") : null;
    if (!hl) return null;
    /* 提示词里没有 @ 时完全没有命中可能：先挡掉，免得每次 mousemove 都白查一遍 DOM */
    if (String(ta.value == null ? "" : ta.value).indexOf("@") < 0) return null;
    const items = peekHitItems(hl, ta);
    /* 一个 span 折行后有多段矩形：逐段试，命中判定用 union 会把行尾右侧的空白也算进去。
       精确命中优先返回；相邻 span 紧贴时在 ±1px 容差内取最近距离。 */
    let bestFuzzy = null;
    let bestDist = Infinity;
    for (let i = 0; i < items.length; i++) {
      const rects = items[i].rects;
      for (let j = 0; j < rects.length; j++) {
        const r = rects[j];
        if (!r) continue;
        const w = r.width != null ? r.width : r.right - r.left;
        const h = r.height != null ? r.height : r.bottom - r.top;
        if (w <= 0 || h <= 0) continue;
        if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom)
          return items[i].span;
        if (x >= r.left - 1 && x <= r.right + 1 && y >= r.top - 1 && y <= r.bottom + 1) {
          const dx = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
          const dy = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
          const dist = dx * dx + dy * dy;
          if (dist < bestDist) {
            bestDist = dist;
            bestFuzzy = items[i].span;
          }
        }
      }
    }
    return bestFuzzy;
  }

  /* 冒烟环境（vm 里的假 document）没有 addEventListener：挂不上就不挂，渲染面照旧 */
  if (typeof document.addEventListener === "function") {
    document.addEventListener("mouseover", (ev) => {
      const span = peekSpanOf(ev.target);
      if (!span) return;
      /* 这一路是「span 自己收事件」的只读面：清掉几何命中留下的标记，
         免得定时器到点又按 textarea 的指针位置去复核一个不归它管的面 */
      if (span.__peekTa) span.__peekTa = null;
      peekHover(span, ev.clientX, ev.clientY);
    });
    /* 提示词编辑层：@ span 压在 textarea 底下、收不到指针事件，只能自己按几何命中。
       节流 30ms（≈30 次/秒）—— 人手移动远用不到更高频，DOM 与矩形遍历也就不白烧。
       节流会跳过中间那几次移动，所以指针位置每次都要记下来（peekPos）：到点复核用得到。 */
    document.addEventListener("mousemove", (ev) => {
      const t = ev.target;
      if (!t || t.tagName !== "TEXTAREA" || !t.closest || !t.closest(".n-prompt-wrap"))
        return;
      peekPos.x = ev.clientX;
      peekPos.y = ev.clientY;
      const now = Date.now();
      if (!peekEl && now - peekMoveAt < 30) return;
      peekMoveAt = now;
      const span = peekSpanUnderPointer(t, ev.clientX, ev.clientY);
      if (!span) {
        if (peekSpan) peekHide();
        return;
      }
      span.__peekTa = t;
      peekHover(span, ev.clientX, ev.clientY);
    });
    document.addEventListener("mouseout", (ev) => {
      const t = ev.target;
      /* 指针离开提示词框（textarea 自己不产生 span 级 mouseout）→ 立刻收 */
      if (t && t.tagName === "TEXTAREA") {
        if (peekSpan) peekHide();
        return;
      }
      if (peekSpanOf(t) === peekSpan) peekHide();
    });
    window.addEventListener("scroll", peekHide, true);
    /* 画布平移 / 缩放、框内滚动都会让浮层与原文脱位（它们不产生 scroll 事件） */
    window.addEventListener("wheel", peekHide, true);
    document.addEventListener("mousedown", peekHide, true);
  }

  window.MTMdPreview = {
    attach: attach,
    refresh: refresh,
    toggle: function (ta, on) {
      const rec = rehost(recOf(ta));
      if (!rec) return;
      rec.on = on == null ? !rec.on : !!on;
      apply(rec);
    },
    isOn: function (ta) {
      const rec = recOf(ta);
      return !!(rec && rec.on);
    },
    /* 给冒烟 / 自验用：直接拿正文算预览 HTML，不碰 DOM */
    html: previewHtml,
  };
})();
