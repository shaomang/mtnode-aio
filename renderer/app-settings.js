"use strict";
/* ============ 设置（默认模型提供商） ============ */

/* ── 设置页写剪贴板：薄封装，实现已收敛到全渲染层唯一出口 ───────────────────
   历史：这条三级链路（① navigator.clipboard.writeText → ② preload 桥
   window.api.clipboardWriteText → ③ execCommand 兜底）当初就写在这里，为修「设置页
   API Key 复制失败」—— 根因是主窗权限闸（main.js 的 setPermissionRequestHandler /
   setPermissionCheckHandler）把 clipboard-write 一律拒，裸调原生 API 的地方只拿到一个
   NotAllowedError（详见 renderer/app-clipboard.js 文件头）。
   同一类 bug 后来又在画布节点 OUTPUT 面板的「复制」上复现，于是实现整体搬去
   renderer/app-clipboard.js（appClipboardWrite），这里只留同名薄封装：老调用点
   （设置页两处复制按钮 + 别处引用 settingsClipboardWrite 的地方）一个字都不用改。
   契约不变：返回 Promise<{ ok, via, error }>。 */
function settingsClipboardWrite(text) {
  return appClipboardWrite(text);
}

/* 「打开设置并直接滚到某一节」的请求位（顶栏红色警示点进来时落在「配置数据目录」）。
   只在 openSettings(opts) 里写入、openSettingsBody 末尾消费一次，消费后即清空。 */
let settingsFocusSection = "";

function mergePluginManagedProviders(targetCfg, sourceCfg) {
  if (!targetCfg || !sourceCfg) return;
  const incoming = Array.isArray(sourceCfg.providers) ? sourceCfg.providers : [];
  const managed = incoming.filter(
    (p) => p && (p.source === "llama-plugin" || p.id === "llama-local"),
  );
  if (!managed.length) return;
  const base = (Array.isArray(targetCfg.providers) ? targetCfg.providers : []).filter(
    (p) => p && p.source !== "llama-plugin" && p.id !== "llama-local",
  );
  targetCfg.providers = base.concat(managed);
}

/* 打开设置时仅合并插件托管服务商（llama 本地等），绝不整表覆盖：
   整表覆盖会把「添加服务商」弹窗刚 push 的内存项与用户在本页的
   增/删/排序全部丢弃 —— 手动添加服务商保存后不在列表中的根因。
   注意：此处不调用 ensureDefaultProviders()——默认服务商只在启动时播种
   （app-boot.js），若每次打开设置都补默认，被用户删除的 gpt_image_2 /
   deepseek 会在列表里立刻「复活」，删除与编辑永远无法保存。 */
async function reloadConfigProvidersFromDisk() {
  if (!window.api || !window.api.configLoad || !S.config) return;
  try {
    const fresh = await window.api.configLoad();
    if (fresh && Array.isArray(fresh.providers)) {
      mergePluginManagedProviders(S.config, fresh);
    }
  } catch {}
}

/* ── 设置改动即时生效 ─────────────────────────────────────────────────
   设置窗不再有「保存并关闭」：任一设置项一改，立刻写进 S.config、该重绘的立刻重绘，
   然后落盘。configSave 是「全量写 config.json」——会话正文已拆到 agent-sessions/
   （见主进程 agent-sessions-store.js），这份文件现在只有几百 KB（本机实测 75.8 MB →
   0.38 MB），落盘从「单次主进程同步 775 ms」降到约 6 ms；主进程每次写前仍会备份一份
   快照（config-backups 只留最近 30 份），逐键写盘依旧只会把快照刷成一堆垃圾 —— 所以
   打字类改动（服务商名称 / 接口地址 / API Key / 端口 / 网格间距）走防抖合并写，
   下拉、勾选、增删与排序这类离散动作直接写。子对话框（服务商配置卡）与关窗路径一律
   先 flush。状态回显走窗底那一行小字（settingsSaveStampEl），不再用 toast 打扰用户。 */
let settingsSaveTimer = null;
let settingsSaveStampEl = null;

function settingsStamp(text, bad) {
  if (!settingsSaveStampEl) return;
  settingsSaveStampEl.textContent = text;
  settingsSaveStampEl.classList.toggle("settings-stamp-bad", !!bad);
}

/* 只刷状态行：改动已由别的路径（如 applyTheme）写盘时用，避免同一次改动写两份备份快照 */
function settingsStampSavedNow() {
  if (settingsSaveTimer) {
    clearTimeout(settingsSaveTimer);
    settingsSaveTimer = null;
  }
  settingsStamp(I18n.t("已即时生效 · ") + new Date().toLocaleTimeString(), false);
}

/* 立刻写盘（顺带取消排队中的防抖写）；返回 promise，供关窗路径 await */
function settingsSaveNow() {
  if (settingsSaveTimer) {
    clearTimeout(settingsSaveTimer);
    settingsSaveTimer = null;
  }
  if (!S.config || !window.api || !window.api.configSave) return Promise.resolve(false);
  return Promise.resolve(window.api.configSave(S.config)).then(
    () => {
      settingsStampSavedNow();
      return true;
    },
    () => {
      settingsStamp(I18n.t("保存失败：改动只在当前会话内生效"), true);
      toast(I18n.t("保存失败"), "err");
      return false;
    },
  );
}

/* 设置项改完统一走这里：省略 ms = 直接写盘；给 ms = 把这段时间内的连续打字合并成一次写 */
function settingsSaved(ms) {
  if (!ms) return settingsSaveNow();
  settingsStamp(I18n.t("正在保存…"), false);
  if (settingsSaveTimer) clearTimeout(settingsSaveTimer);
  settingsSaveTimer = setTimeout(settingsSaveNow, ms);
  return Promise.resolve(false);
}

/* ── 设置里的说明提示（本次需求：界面上不再有「?」，说明挂在标题 / 标签本身）──
   设置页原先平铺着十几段说明文字（小节导语、字段口径、括注），一屏里一半是灰字。
   上一版把它们收进一枚 12px 圆形「?」；本轮按用户口径把「?」整个去掉：
   鼠标移到小节标题 / 字段标签上（或键盘 focus）就出同一份全文，界面不留任何图标。
   为什么不用 ::after 伪元素（顶栏 data-tip 那套）：设置正文 .overlay-body 是
   overflow-y:auto 的滚动容器，伪元素提示会被 overflow 裁掉；所以提示走
   body 级浮层 #setQTip（position:fixed，显示前先量尺寸、按视口夹紧，放不下就翻到上方）。
   文案口径：settingsTip(中文原文) 内在绑定时就翻一次（切语言会整体重建设置页，
   见 renderer/app-boot.js 的 applyLocale），data-tip 与浮层 aria 同源。 */
let setQTipEl = null;
let setQTipBound = false;

function setQTipHide() {
  if (setQTipEl) setQTipEl.hidden = true;
}

/* 宿主里的「真控件」不弹提示：悬停按钮 / 往输入框里打字时冒出一条说明只会碍事 */
function setQTipIsControl(el) {
  if (!el || !el.tagName) return false;
  const tag = String(el.tagName).toUpperCase();
  if (tag === "BUTTON" || tag === "A" || tag === "SELECT" || tag === "TEXTAREA") return true;
  if (tag === "INPUT") {
    const t = String(
      (el.getAttribute && el.getAttribute("type")) || el.type || "text",
    ).toLowerCase();
    return t !== "checkbox" && t !== "radio";
  }
  return false;
}

/* 浮层只建一次：id 固定 #setQTip，宿主的 aria-describedby 指向它 */
function setQTipEnsure() {
  if (setQTipEl && setQTipEl.isConnected !== false) return setQTipEl;
  const box = document.createElement("div");
  box.className = "set-tip-pop";
  box.id = "setQTip";
  box.setAttribute("role", "tooltip");
  box.hidden = true;
  (document.body || document.documentElement).appendChild(box);
  setQTipEl = box;
  return box;
}

function setQTipShow(host) {
  if (!host) return;
  const txt = host.getAttribute("data-tip") || "";
  if (!txt) return;
  const box = setQTipEnsure();
  box.textContent = txt;
  const lab = host.getAttribute("data-tip-label") || "";
  if (lab) box.setAttribute("aria-label", lab);
  else if (typeof box.removeAttribute === "function") box.removeAttribute("aria-label");
  box.hidden = false;
  /* 只装一次：滚轮 / 缩放 / 点到别处都立刻收提示（设置正文可滚动，提示是 fixed 定位，
     不跟着滚会飘在错的位置）。 */
  if (!setQTipBound && typeof window !== "undefined" && window.addEventListener) {
    setQTipBound = true;
    window.addEventListener("scroll", setQTipHide, true);
    window.addEventListener("resize", setQTipHide);
    document.addEventListener("pointerdown", setQTipHide, true);
    document.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape") setQTipHide();
    }, true);
  }
  /* 先量尺寸再定落点：默认贴标题 / 标签下方，下方放不下翻到上方，左右按视口夹紧。
     宽行（整行 label）里文字在左，所以提示贴左边出，不居中飘到行中间去。 */
  let r = null;
  try {
    r = typeof host.getBoundingClientRect === "function" ? host.getBoundingClientRect() : null;
  } catch (_) {}
  if (!r) return;
  const vw = document.documentElement.clientWidth || window.innerWidth || 0;
  const vh = document.documentElement.clientHeight || window.innerHeight || 0;
  const bw = box.offsetWidth;
  const bh = box.offsetHeight;
  let left = r.width > bw ? r.left + 8 : r.left + r.width / 2 - bw / 2;
  left = Math.max(8, Math.min(left, Math.max(8, vw - bw - 8)));
  let top = r.bottom + 8;
  if (vh && top + bh > vh - 8) top = Math.max(8, r.top - bh - 8);
  box.style.left = Math.round(left) + "px";
  box.style.top = Math.round(top) + "px";
}

/* 把说明挂到宿主（小节标题 / 字段标签 / 字段行）本身上 —— 不再造「?」图标：
   鼠标移到这处标题（hover）或键盘 focus 到它，才在 #setQTip 里出全文。
   text 传中文原文（同时是 I18n 词条 key），label 可选（无障碍短名，给浮层当 aria-label）。
   宿主里还有按钮 / 输入框时，指向这些控件的那部分鼠标与焦点不弹提示（见 setQTipIsControl），
   所以「悬停标题看说明、点按钮干活、往框里打字」互不打扰。 */
function settingsTip(host, text, label) {
  if (!host || !host.setAttribute) return null;
  const body = I18n.t(text);
  host.setAttribute("data-tip", body);
  if (label) host.setAttribute("data-tip-label", I18n.t(label));
  if (host.classList && host.classList.add) host.classList.add("has-tip");
  /* 读屏：说明挂在浮层上，宿主用 aria-describedby 指过去（不用 aria-label：
     这些宿主大多是 <label>，改 aria-label 会把勾选项的名字也一起换掉） */
  host.setAttribute("aria-describedby", "setQTip");
  /* 键盘可达：宿主里没有可聚焦控件、自己也不是控件时补一个 tabindex
     （冒烟沙箱里的最小 DOM 未必有 hasAttribute / removeAttribute，一律按能力探测） */
  const hasAttr = (el, k) =>
    typeof el.hasAttribute === "function" ? el.hasAttribute(k) : el.getAttribute(k) != null;
  let focusable = false;
  try {
    focusable =
      typeof host.querySelector === "function" &&
      !!host.querySelector("input, select, textarea, button, a[href]");
  } catch (_) {}
  if (!focusable && !setQTipIsControl(host) && !hasAttr(host, "tabindex")) {
    host.setAttribute("tabindex", "0");
  }
  if (typeof host.addEventListener !== "function") return host;
  host.addEventListener("mouseover", (ev) => {
    if (setQTipIsControl(ev && ev.target)) return setQTipHide();
    setQTipShow(host);
  });
  host.addEventListener("mouseout", (ev) => {
    const to = ev && ev.relatedTarget;
    if (to && typeof host.contains === "function" && host.contains(to)) return;
    setQTipHide();
  });
  host.addEventListener("focusin", (ev) => {
    if (setQTipIsControl(ev && ev.target)) return setQTipHide();
    setQTipShow(host);
  });
  host.addEventListener("focusout", setQTipHide);
  return host;
}

/* 兼容既有调用名：说明就挂在 anchor（标题 / 字段标签本身）上 */
function settingsTipBeside(anchor, text, label) {
  return settingsTip(anchor, text, label);
}

function openSettings(opts) {
  if (typeof closeThemePanel === "function") closeThemePanel();
  /* opts.section === "data"：打开设置并把「配置数据目录」那一节滚进视野
     （顶栏「数据不落应用文件夹」红色警示的点击入口，见 renderer/app-boot.js）。 */
  settingsFocusSection = typeof opts === "string" ? opts : (opts && opts.section) || "";
  reloadConfigProvidersFromDisk().then(() => {
    openSettingsBody();
    /* 打开设置 = 用户要看提供商了：本地没有快照时顺手拉一次；快照带着失败原因 /
       超过 24 小时没同步时也自动重拉一次（retry:true）——
       设置里已无手动刷新按钮，这里是它唯一的用户侧自救入口（见 renderer/app-relay.js）。 */
    if (typeof MtRelay !== "undefined" && MtRelay.syncIfStale) {
      try {
        MtRelay.syncIfStale({ retry: true });
      } catch {}
    }
  });
}

/* ===== DeepSeek 官方充值通道（新安装默认没有 Key 时给出的第一个指引） =====
   口径：默认服务商 DeepSeek（id "deepseek"，baseUrl 指向 api.deepseek.com）的 API Key
   为空时 —— 也就是刚装好、还没填过 Key 的默认状态 —— 在「提供商配置」上方显示一条
   醒目横幅，点一下在浏览器里打开官方充值页 https://platform.deepseek.com/ 。
   填了 Key（任何非空值）就立刻收起；在服务商配置对话框里改 Key 时即时回刷
   （见 repaintSettingsTopup，卡里 Key 输入框与关窗路径各调一次），不必重开设置。 */
const DEEPSEEK_TOPUP_URL = "https://platform.deepseek.com/";

function deepseekTopupNeeded() {
  const list = (S.config && Array.isArray(S.config.providers)
    ? S.config.providers
    : []
  ).filter((p) => p && String(p.id || "") === "deepseek");
  if (!list.length) return false;
  /* 以「当前优先使用」的那一条为准：官方默认项被留空 Key 就是新安装的样子 */
  const p = list[0];
  return !String(p.apiKey || "").trim();
}

function deepseekTopupBanner() {
  const bar = document.createElement("div");
  bar.className = "ds-topup";
  const text = document.createElement("div");
  text.className = "ds-topup-text";
  const b = document.createElement("b");
  b.textContent = I18n.t("尚未填写 DeepSeek API Key");
  text.appendChild(b);
  const desc = document.createElement("span");
  desc.textContent = I18n.t(
    "首次使用请先在下方「提供商配置」里填入 Key；还没有余额可先到官方充值通道充值。",
  );
  text.appendChild(desc);
  const link = document.createElement("a");
  link.className = "ds-topup-link";
  link.href = DEEPSEEK_TOPUP_URL;
  link.textContent = I18n.t("DeepSeek 官方充值通道") + " ↗";
  link.title = DEEPSEEK_TOPUP_URL + I18n.t("（在浏览器中打开）");
  link.onclick = (ev) => {
    ev.preventDefault();
    try {
      if (window.api && window.api.openExternal) {
        window.api.openExternal(DEEPSEEK_TOPUP_URL);
        return;
      }
    } catch {}
    try {
      window.open(DEEPSEEK_TOPUP_URL, "_blank");
    } catch {}
  };
  /* 图文指引：直接打开那张 5 步海报 + Key 输入窗（renderer/app-deepseek-onboard.js）。
     用户把引导窗「稍后配置」关掉之后，这里是它唯一还能回来的入口。 */
  const guide = document.createElement("a");
  guide.className = "ds-topup-link";
  guide.href = "#";
  guide.textContent = I18n.t("图文指引：注册 / 充值 / 拿 API Key") + " ↗";
  guide.title = I18n.t("打开图文海报引导窗（含 Key 输入与验证）");
  guide.onclick = (ev) => {
    ev.preventDefault();
    if (typeof dsOpenOnboard === "function") dsOpenOnboard();
  };
  bar.appendChild(text);
  bar.appendChild(guide);
  bar.appendChild(link);
  return bar;
}

function openSettingsBody() {
  openOverlay(I18n.t("设置 · 默认模型提供商"));
  overlayPersistent = true; // 设置栏：点击外部不关闭，只走窗底那枚「关闭」（改动本身即时生效）
  overlayKind = "settings";
  /* 每一项改动都直接写进 S.config 并落盘（见文件头「设置改动即时生效」），
     所以下面所有控件都挂 oninput / onchange 即时处理器，末尾只有一个「关闭」。 */
  if (!S.config.dsh) S.config.dsh = {};
  const body = $("#ovBody");
  let enterSelEl = null;
  /* 「运行中发送行为」下拉（本次需求）：建在发送行为那一行下面（与 Enter 行为同一组），
     collect() 收口时要读它 —— 与 enterSelEl 一样提到函数顶部声明 */
  let busySelEl = null;
  /* busySend 档位归一：'ask'（每次询问，缺省）/ 'queue'（直接排队）/ 'steer'（直接插话）。
     老 config.json 没这枚键、或被人手改成别的值，一律按 'ask' —— 行为与改动前一致。 */
  const busySendNorm = (v) => {
    const s = String(v || "");
    return s === "queue" || s === "steer" ? s : "ask";
  };

  /* 很少用的小节（网络 / 配置数据目录 / 画布备份 / 存储占用与清理 / 错误与崩溃日志）
     统一沉到最下方：这里先登记，函数末尾按 tailOrder 补挂，避免它们在正文里抢占视线。
     注意：登记 ≠ 可选 —— 凡是「建了 sec 却忘了登记」的小节在界面上等于不存在
     （只剩一个游离 DOM，用户找不到入口），新增小节务必同时补 tailSecs 与 tailOrder。 */
  const tailSecs = { net: null, data: null, backup: null, storage: null, logs: null };
  const tailOrder = ["data", "backup", "storage", "net", "logs"];

  /* ═══════════ 默认模型（设置整页第一块 · 本次需求）════════════════════════
     这是全应用**唯一**一份默认模型，位置 = 设置最上方（在「提供商配置」之上）。
     内容与**会话输入区那颗「模型」菜单**对齐（模型提供商 / 预设 / 模型 / 思考强度），
     口径也同一份真源：
       · 提供商清单 = agentRouteGroupsNow()，只留**有模型**的服务商（= 已配置且有 Key、
         没被停用；没 Key 的选了也跑不动，直接不列）；
       · 模型清单 = 只列当前提供商的模型（不再跨服务商平铺成一长串，同名歧义消失）；
       · 思考强度 = AGENT_EFFORT_UI_ORDER（与会话菜单同一张档位表）；
       · 预设 = config.dsh.preset（原先在「智能能力（dsh）」小节里，整体搬到这里；
         那边只剩子代理 / 权限预设 / 自动执行下游 / 声音）。
     上下文压缩已按用户要求从设置里移除（档位改在会话侧设置：助手栏 / 会话 ⚙ 菜单），
     写回链与生效时机不变。
     生效口径：新建会话按这里播种；会话自己没选过模型时运行期回落到这里
     （见 app-db.js 的 dshRunSpec）；助手栏读写的也是这几格（不再有 config.assistProvider /
     assistModel / assistEffort 那套独立默认）。每一项都即时落盘，与设置里其它项同一条链。 */
  const dshEls = {};
  {
    const sec = document.createElement("div");
    sec.className = "settings-sec settings-sec-lead";

    const secTitleRow = document.createElement("div");
    secTitleRow.className = "settings-sec-title settings-sec-title-row";
    const secTitleSpan = document.createElement("span");
    secTitleSpan.textContent = I18n.t("默认模型");
    secTitleRow.appendChild(secTitleSpan);
    sec.appendChild(secTitleRow);

    /* 可用服务商清单：与「会话 · 模型提供商」那一格同源（agentRouteGroupsNow），
       再滤掉「没填 Key / 一只模型都没有」的 —— 列出来选了也跑不动（本次共识：只列可用）。
       DeepSeek 官方那条即使没有 Key 也会回落到目录里的模型清单，所以 Key 这一关必须
       自己再过一遍（providerForAgentRoute 是「路由 → 服务商」的真源）。 */
    const defaultProviderKeyOk = (id) => {
      try {
        if (typeof providerForAgentRoute === "function") {
          const p = providerForAgentRoute(id);
          return !!(p && String(p.apiKey || "").trim());
        }
      } catch (_) {}
      return true;
    };
    const defaultProviderGroups = () => {
      let groups = [];
      try {
        groups =
          typeof agentRouteGroupsNow === "function"
            ? agentRouteGroupsNow() || []
            : [];
      } catch (_) {
        groups = [];
      }
      if (!groups.length) {
        /* 兜底（会话那份清单不可用）：老口径 —— dshProvider() + mtnodePiProviders() */
        const out = [];
        const dp = dshProvider();
        if (dp && Array.isArray(dp.models) && dp.models.length)
          out.push({
            id: "deepseek-official",
            name: (dp && dp.name) || I18n.t("DeepSeek 官方"),
            models: dp.models.map((m) => String(m)),
          });
        for (const p of mtnodePiProviders()) {
          const models = (p && p.models) || [];
          if (!models.length) continue;
          out.push({
            id: "mtnode_" + p.route,
            name: p.name || p.route,
            models: models.map((m) => String(m)),
          });
        }
        groups = out;
      }
      return groups.filter(
        (g) => g && g.id && (g.models || []).length && defaultProviderKeyOk(g.id),
      );
    };

    /* ── ① 模型提供商（与会话那一格同构：先选服务商，模型只列这家）── */
    const provRow = document.createElement("label");
    provRow.className = "n-field";
    provRow.appendChild(document.createTextNode(I18n.t("模型提供商")));
    const provSel = document.createElement("select");
    provRow.appendChild(provSel);
    sec.appendChild(provRow);
    dshEls.provider = provSel;

    /* ── ② 模型 ── */
    const modelRow = document.createElement("label");
    modelRow.className = "n-field";
    modelRow.appendChild(document.createTextNode(I18n.t("模型")));
    const modelSel = document.createElement("select");
    modelRow.appendChild(modelSel);
    sec.appendChild(modelRow);
    dshEls.model = modelSel;

    /* ── ③ 思考强度（默认档：新会话与助手栏都从这一档起）── */
    const effortRow = document.createElement("label");
    effortRow.className = "n-field";
    effortRow.appendChild(document.createTextNode(I18n.t("思考强度")));
    const effortSel = document.createElement("select");
    const paintEffortOptions = (route, preferEffort) => {
      if (typeof syncEffortSelectForRoute === "function") {
        return syncEffortSelectForRoute(effortSel, route, preferEffort);
      }
      const effortOrder =
        (typeof AGENT_EFFORT_UI_ORDER !== "undefined" && AGENT_EFFORT_UI_ORDER) || [
          "off",
          "low",
          "high",
          "xhigh",
          "max",
        ];
      effortSel.innerHTML = "";
      for (const v of effortOrder) {
        const o = document.createElement("option");
        o.value = v;
        o.textContent = I18n.t(
          (typeof AGENT_EFFORT_LABELS === "object" && AGENT_EFFORT_LABELS[v]) || v,
        );
        effortSel.appendChild(o);
      }
      const norm = normalizeAgentEffort(preferEffort || "high");
      effortSel.value = effortOrder.includes(norm) ? norm : "high";
      return effortSel.value;
    };
    paintEffortOptions(dshDefaultProviderRoute(), S.config.dsh.effort || "high");
    effortRow.appendChild(effortSel);
    sec.appendChild(effortRow);
    dshEls.effort = effortSel;
    effortSel.onchange = () => {
      /* 即时生效：写进 config.dsh.effort（新建会话播种 / 助手栏 / 运行入口都读它） */
      const next =
        typeof normalizeAgentEffortForRoute === "function"
          ? normalizeAgentEffortForRoute(effortSel.value, provSel.value)
          : normalizeAgentEffort(effortSel.value);
      S.config.dsh.effort = next;
      S.assistEffort = next;
      settingsSaved(0);
    };

    /* ── ④ Agent 预设（迁移自 dsh 的 agent-presets；原先在智能能力小节，整体搬来）── */
    const presetRow = document.createElement("label");
    presetRow.className = "n-field";
    presetRow.appendChild(document.createTextNode(I18n.t("Agent 预设")));
    /* 括注（角色与行为风格）挂标签本身：悬停即出 */
    settingsTipBeside(
      presetRow,
      "Agent 预设（智能能力的角色与行为风格）",
      "Agent 预设说明",
    );
    const presetSel = document.createElement("select");
    /* 档位真源：app.js 的 AGENT_PRESETS（与智能会话 / 智能节点面板同一张表），
       这里只用带说明的 settingsLabelKey */
    for (const p of AGENT_PRESETS) {
      const o = document.createElement("option");
      o.value = p.id;
      o.textContent = I18n.t(p.settingsLabelKey || p.labelKey);
      if (p.hint) o.title = I18n.t(p.hint);
      presetSel.appendChild(o);
    }
    presetSel.value = S.config.dsh.preset || AGENT_PRESET_DEFAULT;
    presetRow.appendChild(presetSel);
    sec.appendChild(presetRow);
    dshEls.preset = presetSel;
    /* 即时生效：Agent 预设在下一次智能运行时读取 */
    presetSel.onchange = () => {
      S.config.dsh.preset = presetSel.value;
      settingsSaved(0);
    };

    /* ── 选中服务商后重建模型格（只列这家的模型）：空模型 = 跟随该家第一只，
       与运行期同一口径（见 app-db.js 的默认模型兜底）。 ── */
    const paintModelOptions = (provId, preferModel) => {
      const groups = defaultProviderGroups();
      const g = groups.filter((x) => x.id === provId)[0] || null;
      const models = ((g && g.models) || []).map(String);
      const all = models.slice();
      /* 保底：老配置里保存过、但已不在该家清单中的值也要能显示出来（不丢用户的选择）。
         只在这格显示的就是「存它的那一家」时才补 —— 换到别家后把 A 家的模型塞进 B 家
         清单，会让人以为可以这么配（实际运行期会按成对口径拨正）。 */
      const cur = String(preferModel || "").trim();
      const savedProv = String((S.config.dsh && S.config.dsh.provider) || "").trim();
      if (cur && (!savedProv || savedProv === provId) && all.indexOf(cur) < 0)
        all.push(cur);
      modelSel.innerHTML = "";
      if (!all.length) {
        const o = document.createElement("option");
        o.value = "";
        o.textContent = I18n.t("（无可用模型）");
        modelSel.appendChild(o);
        modelSel.value = "";
        return;
      }
      for (const m of all) {
        const o = document.createElement("option");
        o.value = m;
        o.textContent = m;
        modelSel.appendChild(o);
      }
      modelSel.value = cur && all.indexOf(cur) >= 0 ? cur : all[0];
    };
    /* 服务商格重建 + 回显：provider 为空（从没选过）→ 跟随实际生效的默认智能路由，
       与 dshDefaultProviderRoute 同一口径；模型为空 → 回显该家第一只（空 = 跟随）。 */
    const paintDefaultModelRows = () => {
      const groups = defaultProviderGroups();
      const cur = String(dshDefaultProviderRoute() || "");
      provSel.innerHTML = "";
      if (!groups.length) {
        const o = document.createElement("option");
        o.value = "";
        o.textContent = I18n.t(
          "（无可用服务商：请先在下方「提供商配置」里填 API Key）",
        );
        provSel.appendChild(o);
        provSel.value = "";
        paintModelOptions("", "");
        return;
      }
      for (const g of groups) {
        const o = document.createElement("option");
        o.value = g.id;
        o.textContent = g.name || g.id;
        o.title = g.id;
        provSel.appendChild(o);
      }
      const hit = groups.filter((g) => g.id === cur)[0] ? cur : groups[0].id;
      provSel.value = hit;
      paintModelOptions(hit, dshDefaultModelValue());
      paintEffortOptions(hit, S.config.dsh.effort || "high");
    };
    paintDefaultModelRows();

    provSel.onchange = () => {
      /* 换提供商 = 换「设置里的提供商」；模型清空（= 跟随新家的第一只），
         绝不留下「A 家的模型配 B 家路由」这种只到运行时才炸的组合。 */
      S.config.dsh.provider = String(provSel.value || "");
      S.config.dsh.model = "";
      S.assistProvider = S.config.dsh.provider;
      S.assistModel = "";
      paintModelOptions(S.config.dsh.provider, "");
      const nextEffort = paintEffortOptions(
        S.config.dsh.provider,
        S.config.dsh.effort || "high",
      );
      S.config.dsh.effort = nextEffort;
      S.assistEffort = nextEffort;
      /* 换服务商 = 换「能不能吃 DeepSeek 服务端工具」：联网搜索那格的置灰与说明立刻重画 */
      paintWebRow();
      settingsSaved(0);
      /* 助手栏此刻可能开着：它的两格读的就是这一份，顺手回刷 */
      if (typeof fillAssistModelControls === "function") {
        try {
          fillAssistModelControls();
        } catch (_) {}
      }
    };
    modelSel.onchange = () => {
      S.config.dsh.model = String(modelSel.value || "").trim();
      /* 模型一旦显式选定，提供商也一并落定（否则会留下「只有模型没有提供商」的孤儿值） */
      if (!String(S.config.dsh.provider || "").trim())
        S.config.dsh.provider = String(provSel.value || "");
      S.assistProvider = S.config.dsh.provider || S.assistProvider;
      S.assistModel = S.config.dsh.model;
      settingsSaved(0);
      if (typeof fillAssistModelControls === "function") {
        try {
          fillAssistModelControls();
        } catch (_) {}
      }
    };

    /* ── ⑤ 联网搜索（DeepSeek 服务端工具，默认开）──
       只有两类服务商吃这套协议（OpenAI 兼容 /chat/completions + 服务端工具声明，实测见
       docs/deepseek-web-tools-probe.md）：DeepSeek 官方与 MTNode 中转。其它服务商声明
       这两条会被上游拒，所以这里不是隐藏而是**置灰 + 写明原因** —— 换回官方 / 中转立刻
       恢复可点（paintWebRow 在换服务商时重画）。
       思考档开着时上游自动走深度搜索（kind="deep_search" 由服务端决定，协议里没有对应的
       客户端参数），所以这一项不需要第二枚 UI。 */
    const webRow = document.createElement("label");
    webRow.className = "n-field dsh-websearch-row";
    const webLine = document.createElement("span");
    webLine.className = "dsh-websearch-line";
    const webCb = document.createElement("input");
    webCb.type = "checkbox";
    webCb.checked = dshWebSearchOn();
    webLine.appendChild(webCb);
    webLine.appendChild(
      document.createTextNode(I18n.t("联网搜索（DeepSeek 服务端工具）")),
    );
    webRow.appendChild(webLine);
    const webNote = document.createElement("span");
    webNote.className = "dsh-websearch-note";
    webRow.appendChild(webNote);
    settingsTipBeside(
      webRow,
      "联网搜索（DeepSeek 服务端工具）",
      "开着时每一轮都随请求声明 deepseek_web_search / deepseek_read_url，由上游执行搜索与抓取；" +
        "关掉则一条都不声明（省 token、不再产生联网调用）。只对 DeepSeek 官方与 MTNode 生效。",
    );
    /* 置灰口径 = 当前选中的服务商能不能吃这套协议（判据真源在 app-agent.js：
       providerSupportsServerWebTools，与会话下发用的是同一枚函数） */
    const paintWebRow = () => {
      const route = String(provSel.value || "");
      const ok =
        typeof providerSupportsServerWebTools === "function"
          ? providerSupportsServerWebTools(route)
          : false;
      webCb.disabled = !ok;
      webRow.classList.toggle("is-off", !ok);
      if (ok) {
        webNote.textContent = "";
        webNote.style.display = "none";
        return;
      }
      const g = defaultProviderGroups().filter((x) => x.id === route)[0];
      webNote.textContent = I18n.t(
        "当前服务商「{name}」不走 DeepSeek 官方协议，声明这两条工具会被上游拒绝，所以这里不可用；换成 DeepSeek 官方或 MTNode 即恢复。",
        { name: (g && g.name) || route || I18n.t("（未选择）") },
      );
      webNote.style.display = "";
    };
    webCb.onchange = () => {
      S.config.dsh.webSearch = !!webCb.checked;
      settingsSaved(0);
    };
    sec.appendChild(webRow);
    paintWebRow();

    body.appendChild(sec);
  }

  /* ── 提供商配置（模型服务）：紧跟「默认模型」之后 ──
     两列网格，每格只显示服务商名称（标题）；点击该格弹出对话框做具体配置
     （类型 / Base URL / API Key / 模型等）。网格顺序 = 服务商使用优先级。 */
  {
    const provSec = document.createElement("div");
    provSec.className = "settings-sec";

    const provTitleRow = document.createElement("div");
    provTitleRow.className = "settings-sec-title settings-sec-title-row";
    const provTitleSpan = document.createElement("span");
    provTitleSpan.textContent = I18n.t("提供商配置");
    provTitleRow.appendChild(provTitleSpan);
    /* MTNode 中转服务（账号托管）：清单与地址由云端下发（见 renderer/app-relay.js）。
       这里**没有手动刷新按钮**（需求：移除「刷新中转清单」）：登录态刷新、充值到账、
       打开设置时按 syncIfStale 的判据自动拉取/重试，用户零操作。 */
    const add = document.createElement("button");
    add.className = "mini";
    add.textContent = I18n.t("＋ 添加服务商");
    add.title = I18n.t("从服务商目录选择或手动配置");
    add.onclick = () => addProviderDialog();
    provTitleRow.appendChild(add);
    provSec.appendChild(provTitleRow);

    /* 无 Key（新安装默认）时的 DeepSeek 官方充值通道：就在「提供商配置」标题下方、
       服务商网格上方，填了 Key 立刻收起 */
    const topupSlot = document.createElement("div");
    topupSlot.className = "ds-topup-slot";
    const paintTopup = () => {
      topupSlot.innerHTML = "";
      if (!deepseekTopupNeeded()) {
        topupSlot.style.display = "none";
        return;
      }
      topupSlot.style.display = "";
      topupSlot.appendChild(deepseekTopupBanner());
    };
    paintTopup();
    provSec.appendChild(topupSlot);

    /* 中转服务状态行：卡在（账号有过充值）才出现，一行给出「可用余额 + 上次同步 /
       失败原因 / 余额不足」——余额与清单都来自云端，这里是它当前能不能用的一句话结论。
       余额按**鲸圆币**显示（1 币 = ¥0.02，见 renderer/app-whalecoin.js）；快照里的 totalYuan
       仍是元，判定与门禁口径一律不动。 */
    const relaySlot = document.createElement("div");
    relaySlot.className = "relay-sync-slot";
    const paintRelay = () => {
      relaySlot.innerHTML = "";
      const prov = typeof MtRelay !== "undefined" ? MtRelay.provider() : null;
      /* 没有中转卡时整行不显示（也不再挂「刷新中转清单」按钮：拉取交给 syncIfStale） */
      if (!prov) {
        relaySlot.style.display = "none";
        return;
      }
      const m = MtRelay.meta(prov);
      relaySlot.style.display = "";
      const line = document.createElement("div");
      line.className = "relay-sync" + (m.blocked || m.error ? " bad" : "");
      const name = document.createElement("b");
      name.textContent = (prov.name && prov.name !== "MTNode 中转服务" && prov.name !== "MTNode 中转") ? prov.name : I18n.t("MTNode");
      line.appendChild(name);
      const bal = document.createElement("span");
      bal.textContent = " · " + I18n.t("可用余额 ");
      bal.appendChild(relayBalanceEl(m.totalYuan));
      line.appendChild(bal);
      const state = document.createElement("span");
      state.className = "relay-sync-state";
      state.textContent = " · " + MtRelay.stateText(prov);
      line.appendChild(state);
      relaySlot.appendChild(line);
    };
    settingsRelayRepaint = paintRelay;
    paintRelay();
    provSec.appendChild(relaySlot);

    const groupsWrap = document.createElement("div");
    groupsWrap.className = "prov-groups";
    const provCategories = [
      {
        kind: "text",
        title: I18n.t("大语言模型"),
        empty: I18n.t("暂无大语言模型服务商，点右上「＋ 添加」新建"),
      },
      {
        kind: "image",
        title: I18n.t("图像模型"),
        empty: I18n.t("暂无图像模型服务商，点右上「＋ 添加」新建"),
      },
      {
        kind: "video",
        title: I18n.t("视频模型"),
        empty: I18n.t("暂无视频 API 服务商，点右上「＋ 添加 API」新建"),
      },
      {
        kind: "tts",
        title: I18n.t("语音模型"),
        empty: I18n.t("暂无语音 API 服务商，点右上「＋ 添加 API」或「＋ 添加平台」接入"),
      },
      {
        kind: "music",
        title: I18n.t("音乐模型"),
        empty: I18n.t("暂无音乐模型服务商，可点击上方内置预设或「＋ 添加」新建"),
        presets: BUILTIN_MUSIC_PRESETS,
      },
    ];
    const kindOfProvForGroup = (p) => {
      if (typeof primaryKindOfProvider === "function") return primaryKindOfProvider(S.config, p);
      const t = String((p && p.type) || "").toLowerCase();
      if (t.startsWith("video_")) return "video";
      if (t.startsWith("tts_")) return "tts";
      if (t.startsWith("music_")) return "music";
      if (t.startsWith("image_")) return "image";
      return "text";
    };
    const quickAddVideoPreset = (preset) => {
      const idx = (S.config.providers || []).findIndex((x) => {
        if (!x) return false;
        if (x.source === preset.id) return true;
        if (x.type !== preset.type) return false;
        /* 千问 HappyWan 一台机器只留一条：地址由「服务通道」决定，历史配置里可能
           还是旧地址（如 /compatible-mode/v1），按地址比对会漏判成「没建过」并加出
           第二条重复服务商。类型对上就直接打开已有那条。 */
        if (preset.type === "video_happywan") return true;
        if (isMcpVideoType(preset.type) || isMcpMusicType(preset.type)) return true;
        return String(x.baseUrl || "") === String(preset.baseUrl || "");
      });
      if (idx >= 0) {
        openProviderConfigDialog(S.config.providers[idx]);
        return;
      }
      const created = materializeBuiltinVideoPreset(preset);
      S.config.providers.push(created);
      settingsSaved(0);
      paintTiles();
      openProviderConfigDialog(created);
      toast(
        I18n.t(isMcpMusicType(created.type) ? "已加入音乐预设：" : "已加入视频预设：") +
          created.name +
          I18n.t(
            created.type === "music_suno_mcp"
              ? "（请点击登录 Suno 账号完成授权）"
              : created.type === "video_kling_mcp"
                ? "（请点击登录可灵账号完成授权）"
                : created.type === "video_libtv_mcp"
                  ? "（请点击登录 LibTV 账号完成授权）"
                  : created.type === "video_runninghub_mcp"
                    ? "（可点击 OAuth 登录或填入 API Key）"
                    : created.type === "video_vidu_mcp"
                      ? "（请填入 Vidu Token）"
                      : created.type === "video_jimeng_mcp"
                        ? "（请选择通道并填写火山方舟 Key 或登录 CLI）"
                        : created.type === "video_tapnow_mcp"
                          ? "（请点击登录 TapNow 账号完成授权）"
                          : created.type === "video_updream_mcp"
                            ? "（请安装 updream CLI 并填写 sk- API Key）"
                            : "（请填入 API Key）",
          ),
        "ok",
      );
    };
    const paintTiles = () => {
      groupsWrap.innerHTML = "";
      const all = Array.isArray(S.config.providers) ? S.config.providers : [];
      for (const cat of provCategories) {
        const sec = document.createElement("div");
        sec.className = "prov-group";
        sec.dataset.kind = cat.kind;

        const gHead = document.createElement("div");
        gHead.className = "prov-group-head";
        const gTitle = document.createElement("span");
        gTitle.className = "prov-group-title";
        gTitle.textContent = cat.title;
        gHead.appendChild(gTitle);
        const items = all
          .map((p, idx) => ({ p, idx }))
          .filter(({ p }) => kindOfProvForGroup(p) === cat.kind);
        if (cat.kind === "video") {
          const apiItems = items.filter(({ p }) => !isMcpVideoType(p.type));
          const platformItems = items.filter(({ p }) => isMcpVideoType(p.type));
          const gCount = document.createElement("span");
          gCount.className = "prov-group-count";
          gCount.textContent = apiItems.length + " API";
          gHead.appendChild(gCount);

          const actions = document.createElement("div");
          actions.className = "prov-group-actions";
          const gAddApi = document.createElement("button");
          gAddApi.type = "button";
          gAddApi.className = "mini prov-add-api-btn";
          gAddApi.textContent = I18n.t("＋ 添加 API");
          gAddApi.title = I18n.t("添加视频 API 服务商（按量 / 密钥接口）");
          gAddApi.onclick = () =>
            addProviderDialog({
              kind: "video",
              mode: "catalog",
              defaultType: "video_happywan",
              videoScope: "api",
            });
          const gAddPlat = document.createElement("button");
          gAddPlat.type = "button";
          gAddPlat.className = "mini primary prov-add-platform-btn";
          gAddPlat.textContent = I18n.t("＋ 添加平台");
          gAddPlat.title = I18n.t("绑定可灵 / LibTV / 即梦 / RunningHub / Vidu / TapNow / Updream 等平台账号");
          gAddPlat.onclick = () => openVideoPlatformHubDialog();
          actions.appendChild(gAddApi);
          actions.appendChild(gAddPlat);
          gHead.appendChild(actions);
          sec.appendChild(gHead);

          /* 上区：API 服务商网格 */
          const apiSubHead = document.createElement("div");
          apiSubHead.className = "prov-sub-head";
          const apiSubTitle = document.createElement("span");
          apiSubTitle.className = "prov-sub-title";
          apiSubTitle.textContent = I18n.t("API");
          const apiSubCount = document.createElement("span");
          apiSubCount.className = "prov-sub-count";
          apiSubCount.textContent = apiItems.length + I18n.t(" 家");
          apiSubHead.appendChild(apiSubTitle);
          apiSubHead.appendChild(apiSubCount);
          sec.appendChild(apiSubHead);

          const grid = document.createElement("div");
          grid.className = "prov-tiles";
          apiItems.forEach(({ p, idx }) => grid.appendChild(provTile(p, idx)));
          if (!apiItems.length) {
            const empty = document.createElement("div");
            empty.className = "settings-hint";
            empty.style.margin = "0";
            empty.textContent = cat.empty;
            grid.appendChild(empty);
          }
          sec.appendChild(grid);

          /* 分界线 */
          const divider = document.createElement("div");
          divider.className = "prov-sub-divider";
          sec.appendChild(divider);

          /* 下区：账号绑定（仅展示已登录 / 授权过期的平台账号） */
          const acctSubHead = document.createElement("div");
          acctSubHead.className = "prov-sub-head";
          const acctSubTitle = document.createElement("span");
          acctSubTitle.className = "prov-sub-title";
          acctSubTitle.textContent = I18n.t("账号绑定");
          const acctSubCount = document.createElement("span");
          acctSubCount.className = "prov-sub-count";
          acctSubCount.textContent = "0 " + I18n.t("个已登录");
          const acctRefreshBtn = document.createElement("button");
          acctRefreshBtn.type = "button";
          acctRefreshBtn.className = "mini prov-acct-refresh-btn";
          acctRefreshBtn.textContent = "↻ " + I18n.t("刷新额度");
          acctRefreshBtn.title = I18n.t("重新查询已绑定平台的余额与每日额度");
          acctSubHead.appendChild(acctSubTitle);
          acctSubHead.appendChild(acctSubCount);
          acctSubHead.appendChild(acctRefreshBtn);
          sec.appendChild(acctSubHead);

          const acctList = document.createElement("div");
          acctList.className = "prov-acct-list";
          sec.appendChild(acctList);

          let probingCount = 0;
          const drawBoundAccounts = () => {
            acctList.innerHTML = "";
            const bound = [];
            for (const { p } of platformItems) {
              const cached = _videoPlatformStatusCache.get(p.id);
              const st = cached && cached.st;
              if (st && (st.loggedIn || st.expired)) bound.push({ p, st });
            }
            if (!bound.length && probingCount > 0) {
              acctSubCount.textContent = I18n.t("检测中…");
              gCount.textContent = apiItems.length + " API · " + I18n.t("检测中…");
              const emptyAcct = document.createElement("div");
              emptyAcct.className = "settings-hint prov-acct-empty";
              emptyAcct.textContent = I18n.t("正在检测已登录的视频平台账号…");
              acctList.appendChild(emptyAcct);
              return;
            }
            acctSubCount.textContent = bound.length + " " + I18n.t("个已登录");
            gCount.textContent =
              apiItems.length + " API · " + bound.length + " " + I18n.t("账号");
            if (!bound.length) {
              const emptyAcct = document.createElement("div");
              emptyAcct.className = "settings-hint prov-acct-empty";
              emptyAcct.textContent = I18n.t(
                "暂无已登录的视频平台账号，点右上「＋ 添加平台」登录绑定 MCP / CLI 并查看余额与每日额度",
              );
              acctList.appendChild(emptyAcct);
              return;
            }
            for (const { p, st } of bound) {
              const row = document.createElement("div");
              row.className =
                "prov-acct-row" +
                (st.expired ? " is-warn" : "") +
                (p.disabled ? " is-off" : "");
              row.dataset.providerId = p.id || "";

              const dot = document.createElement("span");
              dot.className = "prov-acct-dot " + (st.expired ? "is-warn" : "is-on");
              row.appendChild(dot);

              const info = document.createElement("div");
              info.className = "prov-acct-info";
              const nameEl = document.createElement("div");
              nameEl.className = "prov-acct-name";
              nameEl.textContent = p.name || p.type;
              info.appendChild(nameEl);

              const metaParts = [];
              const acctName =
                (st.account && st.account.name) ||
                (st.account && st.account.userId != null ? "ID " + String(st.account.userId) : "") ||
                (st.credits && st.credits.userId != null ? "ID " + String(st.credits.userId) : "");
              const acctTier =
                (st.account && st.account.tier) ||
                (st.credits && (st.credits.membershipTypeDescription || st.credits.membershipType)) ||
                "";
              if (acctName) metaParts.push(String(acctName));
              if (acctTier) metaParts.push(String(acctTier));
              const pMeta = VIDEO_PLATFORM_META[p.type] || {};
              metaParts.push(
                p.videoChannel === "cli"
                  ? "CLI"
                  : p.videoChannel === "ark"
                    ? "API"
                    : pMeta.modeTag || "MCP",
              );
              if (st.expired) metaParts.push(I18n.t("授权已过期"));
              if (p.disabled) metaParts.push(I18n.t("已停用"));
              const metaEl = document.createElement("div");
              metaEl.className = "prov-acct-meta";
              metaEl.textContent = metaParts.join(" · ");
              info.appendChild(metaEl);
              row.appendChild(info);

              const quotasWrap = document.createElement("div");
              quotasWrap.className = "prov-acct-quotas";
              appendVideoQuotaPills(quotasWrap, p, st);
              row.appendChild(quotasWrap);

              const setBtn = document.createElement("button");
              setBtn.type = "button";
              setBtn.className = "mini prov-acct-set-btn";
              setBtn.textContent = I18n.t("设置");
              setBtn.title = I18n.t("查看账号详情、额度明细或退出登录");
              setBtn.onclick = () => openVideoAccountDetailDialog(p);
              row.appendChild(setBtn);

              acctList.appendChild(row);
            }
          };

          const probeBoundAccounts = async (forceRefresh) => {
            if (!platformItems.length) {
              drawBoundAccounts();
              return;
            }
            const toProbe = [];
            for (const { p } of platformItems) {
              const cached = _videoPlatformStatusCache.get(p.id);
              if (!forceRefresh && cached && Date.now() - cached.fetchedAt < 30000) continue;
              toProbe.push(p);
            }
            if (!toProbe.length) {
              drawBoundAccounts();
              return;
            }
            probingCount = toProbe.length;
            if (forceRefresh) {
              acctRefreshBtn.disabled = true;
              acctRefreshBtn.textContent = I18n.t("刷新中…");
            } else {
              acctRefreshBtn.disabled = false;
              acctRefreshBtn.textContent = I18n.t("同步中…");
            }
            drawBoundAccounts();
            try {
              const jobs = toProbe.map((p) =>
                fetchVideoPlatformStatus(p, !!forceRefresh).finally(() => {
                  probingCount = Math.max(0, probingCount - 1);
                  drawBoundAccounts();
                }),
              );
              await Promise.allSettled(jobs);
              if (forceRefresh) toast(I18n.t("平台账号额度已刷新"), "ok");
            } finally {
              probingCount = 0;
              acctRefreshBtn.disabled = false;
              acctRefreshBtn.textContent = "↻ " + I18n.t("刷新额度");
              drawBoundAccounts();
            }
          };
          acctRefreshBtn.onclick = () => {
            void probeBoundAccounts(true);
          };
          hydrateVideoPlatformCacheFromConfig(platformItems);
          drawBoundAccounts();
          if (platformItems.length) void probeBoundAccounts(false);

          groupsWrap.appendChild(sec);
          continue;
        }
        if (cat.kind === "tts") {
          const ttsApiItems = items.filter(({ p }) => !isTtsPlatformType(p.type));
          const ttsPlatformItems = items.filter(({ p }) => isTtsPlatformType(p.type));
          const gCount = document.createElement("span");
          gCount.className = "prov-group-count";
          gCount.textContent = ttsApiItems.length + " API";
          gHead.appendChild(gCount);

          const actions = document.createElement("div");
          actions.className = "prov-group-actions";
          const gAddApi = document.createElement("button");
          gAddApi.type = "button";
          gAddApi.className = "mini prov-add-api-btn";
          gAddApi.textContent = I18n.t("＋ 添加 API");
          gAddApi.title = I18n.t("添加自定义 OpenAI 兼容语音 API 服务商");
          gAddApi.onclick = () =>
            addProviderDialog({
              kind: "tts",
              mode: "manual",
              defaultType: "tts_custom",
              ttsScope: "api",
            });
          const gAddPlat = document.createElement("button");
          gAddPlat.type = "button";
          gAddPlat.className = "mini primary prov-add-platform-btn";
          gAddPlat.textContent = I18n.t("＋ 添加平台");
          gAddPlat.title = I18n.t("绑定火山豆包 / MiniMax（API & MCP） / 阿里云百炼 / 腾讯云 / 科大讯飞 / 阶跃星辰等语音平台账号");
          gAddPlat.onclick = () => openTtsPlatformHubDialog();
          actions.appendChild(gAddApi);
          actions.appendChild(gAddPlat);
          gHead.appendChild(actions);
          sec.appendChild(gHead);

          /* 上区：API 服务商网格（自定义 OpenAI 兼容 TTS API） */
          const apiSubHead = document.createElement("div");
          apiSubHead.className = "prov-sub-head";
          const apiSubTitle = document.createElement("span");
          apiSubTitle.className = "prov-sub-title";
          apiSubTitle.textContent = I18n.t("API");
          const apiSubCount = document.createElement("span");
          apiSubCount.className = "prov-sub-count";
          apiSubCount.textContent = ttsApiItems.length + I18n.t(" 家");
          apiSubHead.appendChild(apiSubTitle);
          apiSubHead.appendChild(apiSubCount);
          sec.appendChild(apiSubHead);

          const grid = document.createElement("div");
          grid.className = "prov-tiles";
          ttsApiItems.forEach(({ p, idx }) => grid.appendChild(provTile(p, idx)));
          if (!ttsApiItems.length) {
            const empty = document.createElement("div");
            empty.className = "settings-hint";
            empty.style.margin = "0";
            empty.textContent = cat.empty;
            grid.appendChild(empty);
          }
          sec.appendChild(grid);

          /* 分界线 */
          const divider = document.createElement("div");
          divider.className = "prov-sub-divider";
          sec.appendChild(divider);

          /* 下区：账号绑定（对齐视频标准，展示已绑定的语音平台账号） */
          const acctSubHead = document.createElement("div");
          acctSubHead.className = "prov-sub-head";
          const acctSubTitle = document.createElement("span");
          acctSubTitle.className = "prov-sub-title";
          acctSubTitle.textContent = I18n.t("账号绑定");
          const acctSubCount = document.createElement("span");
          acctSubCount.className = "prov-sub-count";
          acctSubCount.textContent = "0 " + I18n.t("个已绑定");
          const acctRefreshBtn = document.createElement("button");
          acctRefreshBtn.type = "button";
          acctRefreshBtn.className = "mini prov-acct-refresh-btn";
          acctRefreshBtn.textContent = "↻ " + I18n.t("刷新状态");
          acctRefreshBtn.title = I18n.t("重新校验已绑定的语音平台账号状态");
          acctSubHead.appendChild(acctSubTitle);
          acctSubHead.appendChild(acctSubCount);
          acctSubHead.appendChild(acctRefreshBtn);
          sec.appendChild(acctSubHead);

          const acctList = document.createElement("div");
          acctList.className = "prov-acct-list";
          sec.appendChild(acctList);

          let probingCount = 0;
          const drawBoundAccounts = () => {
            acctList.innerHTML = "";
            const bound = [];
            for (const { p } of ttsPlatformItems) {
              const cached = _ttsPlatformStatusCache.get(p.id);
              const st = cached && cached.st;
              if (st && (st.loggedIn || st.expired)) bound.push({ p, st });
            }
            if (!bound.length && probingCount > 0) {
              acctSubCount.textContent = I18n.t("检测中…");
              gCount.textContent = ttsApiItems.length + " API · " + I18n.t("检测中…");
              const emptyAcct = document.createElement("div");
              emptyAcct.className = "settings-hint prov-acct-empty";
              emptyAcct.textContent = I18n.t("正在检测已绑定的语音平台账号…");
              acctList.appendChild(emptyAcct);
              return;
            }
            acctSubCount.textContent = bound.length + " " + I18n.t("个已绑定");
            gCount.textContent =
              ttsApiItems.length + " API · " + bound.length + " " + I18n.t("账号");
            if (!bound.length) {
              const emptyAcct = document.createElement("div");
              emptyAcct.className = "settings-hint prov-acct-empty";
              emptyAcct.textContent = I18n.t(
                "暂无已绑定的语音平台账号，点右上「＋ 添加平台」绑定豆包 / MiniMax / 百炼 / 腾讯 / 讯飞 / 阶跃等语音平台",
              );
              acctList.appendChild(emptyAcct);
              return;
            }
            for (const { p, st } of bound) {
              const row = document.createElement("div");
              row.className =
                "prov-acct-row" +
                (st.expired ? " is-warn" : "") +
                (p.disabled ? " is-off" : "");
              row.dataset.providerId = p.id || "";

              const dot = document.createElement("span");
              dot.className = "prov-acct-dot " + (st.expired ? "is-warn" : "is-on");
              row.appendChild(dot);

              const info = document.createElement("div");
              info.className = "prov-acct-info";
              const nameEl = document.createElement("div");
              nameEl.className = "prov-acct-name";
              nameEl.textContent = p.name || p.type;
              info.appendChild(nameEl);

              const tMeta = TTS_PLATFORM_META[p.type] || {};
              const metaParts = [];
              if (st.account && st.account.name) metaParts.push(String(st.account.name));
              if (st.account && st.account.tier) metaParts.push(String(st.account.tier));
              metaParts.push(st.authMode === "mcp" ? "MCP" : tMeta.modeTag || "API");
              if (st.expired) metaParts.push(I18n.t("授权已过期"));
              if (p.disabled) metaParts.push(I18n.t("已停用"));
              const metaEl = document.createElement("div");
              metaEl.className = "prov-acct-meta";
              metaEl.textContent = metaParts.join(" · ");
              info.appendChild(metaEl);
              row.appendChild(info);

              const pillsWrap = document.createElement("div");
              pillsWrap.className = "prov-acct-quotas";
              appendTtsStatusPills(pillsWrap, p, st);
              row.appendChild(pillsWrap);

              const setBtn = document.createElement("button");
              setBtn.type = "button";
              setBtn.className = "mini prov-acct-set-btn";
              setBtn.textContent = I18n.t("设置");
              setBtn.title = I18n.t("查看账号详情、状态校验或解除绑定");
              setBtn.onclick = () => openTtsAccountDetailDialog(p);
              row.appendChild(setBtn);

              acctList.appendChild(row);
            }
          };

          const probeBoundAccounts = async (forceRefresh) => {
            if (!ttsPlatformItems.length) {
              drawBoundAccounts();
              return;
            }
            const toProbe = [];
            for (const { p } of ttsPlatformItems) {
              const cached = _ttsPlatformStatusCache.get(p.id);
              if (!forceRefresh && cached && Date.now() - cached.fetchedAt < 30000) continue;
              toProbe.push(p);
            }
            if (!toProbe.length) {
              drawBoundAccounts();
              return;
            }
            probingCount = toProbe.length;
            if (forceRefresh) {
              acctRefreshBtn.disabled = true;
              acctRefreshBtn.textContent = I18n.t("刷新中…");
            } else {
              acctRefreshBtn.disabled = false;
              acctRefreshBtn.textContent = I18n.t("同步中…");
            }
            drawBoundAccounts();
            try {
              const jobs = toProbe.map((p) =>
                fetchTtsPlatformStatus(p, !!forceRefresh).finally(() => {
                  probingCount = Math.max(0, probingCount - 1);
                  drawBoundAccounts();
                }),
              );
              await Promise.allSettled(jobs);
              if (forceRefresh) toast(I18n.t("语音平台账号状态已刷新"), "ok");
            } finally {
              probingCount = 0;
              acctRefreshBtn.disabled = false;
              acctRefreshBtn.textContent = "↻ " + I18n.t("刷新状态");
              drawBoundAccounts();
            }
          };
          acctRefreshBtn.onclick = () => {
            void probeBoundAccounts(true);
          };
          hydrateTtsPlatformCacheFromConfig(ttsPlatformItems);
          drawBoundAccounts();
          if (ttsPlatformItems.length) void probeBoundAccounts(false);

          groupsWrap.appendChild(sec);
          continue;
        }
        const gCount = document.createElement("span");
        gCount.className = "prov-group-count";
        gCount.textContent = items.length + I18n.t(" 家");
        gHead.appendChild(gCount);
        const gAdd = document.createElement("button");
        gAdd.type = "button";
        gAdd.className = "mini";
        gAdd.textContent = I18n.t("＋ 添加");
        gAdd.title = I18n.t("添加") + " " + cat.title;
        gAdd.onclick = () =>
          addProviderDialog(
            cat.kind === "music"
              ? { kind: "music", mode: "catalog", defaultType: "music_suno_mcp" }
              : cat.kind === "video"
                ? { kind: "video", mode: "manual", defaultType: "video_custom" }
                : cat.kind === "image"
                  ? { kind: "image", mode: "manual", defaultType: "image_openai" }
                  : { kind: "text", mode: "catalog", defaultType: "text_openai" },
          );
    gHead.appendChild(gAdd);
    if (cat.kind === "text") {
      const gCodex = document.createElement("button");
      gCodex.type = "button";
      gCodex.className = "mini";
      gCodex.textContent = I18n.t("＋ GPT Codex CLI");
      gCodex.title = I18n.t("接入 OpenAI Codex CLI，支持 API Key（gpt-6.3-astra）或复用本机登录态");
      gCodex.onclick = () => {
        const exist = ((S.config && S.config.providers) || []).find(
          (x) => x && x.type === "text_openai" && String(x.engine || "") === "codex_cli",
        );
        if (exist) {
          openProviderConfigDialog(exist);
          return;
        }
        addProviderDialog({
          kind: "text",
          mode: "catalog",
          defaultType: "text_openai",
          presetId: "openai-codex-cli",
        });
      };
      gHead.appendChild(gCodex);
    }
    sec.appendChild(gHead);

        if (cat.presets && cat.presets.length) {
          const pbar = document.createElement("div");
          pbar.className = "prov-preset-bar";
          const plbl = document.createElement("span");
          plbl.className = "prov-preset-lbl";
          plbl.textContent = I18n.t("内置预设：");
          pbar.appendChild(plbl);
          for (const pr of cat.presets) {
            const pb = document.createElement("button");
            pb.type = "button";
            pb.className = "mini prov-preset-btn";
            pb.textContent = "＋ " + I18n.t(pr.shortName || pr.name);
            pb.title = I18n.t("快速加入或配置 ") + I18n.t(pr.name);
            pb.onclick = () => quickAddVideoPreset(pr);
            pbar.appendChild(pb);
          }
          const cBtn = document.createElement("button");
          cBtn.type = "button";
          cBtn.className = "mini prov-preset-btn";
          cBtn.textContent = "＋ " + I18n.t("自定义视频 API");
          cBtn.title = I18n.t("手动添加自定义视频生成接口");
          cBtn.onclick = () =>
            addProviderDialog({ kind: "video", mode: "manual", defaultType: "video_custom" });
          pbar.appendChild(cBtn);
          sec.appendChild(pbar);
        }

        const grid = document.createElement("div");
        grid.className = "prov-tiles";
        items.forEach(({ p, idx }) => grid.appendChild(provTile(p, idx)));
        if (!items.length) {
          const empty = document.createElement("div");
          empty.className = "settings-hint";
          empty.style.margin = "0";
          empty.textContent = cat.empty;
          grid.appendChild(empty);
        }
        sec.appendChild(grid);
        if (cat.kind === "music" && items.some(({ p }) => p && p.type === "music_suno_mcp")) {
          const sunoProv = items.find(({ p }) => p && p.type === "music_suno_mcp").p;
          const mDiv = document.createElement("div");
          mDiv.className = "prov-sub-divider";
          sec.appendChild(mDiv);
          const mSubHead = document.createElement("div");
          mSubHead.className = "prov-sub-head";
          const mSubTitle = document.createElement("span");
          mSubTitle.className = "prov-sub-title";
          mSubTitle.textContent = I18n.t("账号额度");
          const mRefBtn = document.createElement("button");
          mRefBtn.type = "button";
          mRefBtn.className = "mini prov-acct-refresh-btn";
          mRefBtn.textContent = "↻ " + I18n.t("刷新额度");
          mSubHead.appendChild(mSubTitle);
          mSubHead.appendChild(mRefBtn);
          sec.appendChild(mSubHead);

          const mAcctList = document.createElement("div");
          mAcctList.className = "prov-acct-list";
          const mRow = document.createElement("div");
          mRow.className = "prov-acct-row";
          const mDot = document.createElement("span");
          mDot.className = "prov-acct-dot";
          const mInfo = document.createElement("div");
          mInfo.className = "prov-acct-info";
          const mName = document.createElement("div");
          mName.className = "prov-acct-name";
          mName.textContent = sunoProv.name || "Suno（MCP）";
          const mMeta = document.createElement("div");
          mMeta.className = "prov-acct-meta";
          mInfo.appendChild(mName);
          mInfo.appendChild(mMeta);
          const mQuotas = document.createElement("div");
          mQuotas.className = "prov-acct-quotas";
          mRow.appendChild(mDot);
          mRow.appendChild(mInfo);
          mRow.appendChild(mQuotas);
          mAcctList.appendChild(mRow);
          sec.appendChild(mAcctList);

          const paintSunoSettingsQuota = () => {
            mQuotas.innerHTML = "";
            const st = (typeof S === "object" && S && S._sunoQuota) || null;
            const d = st && st.data;
            if (!st || (st.loading && !d)) {
              mDot.className = "prov-acct-dot";
              mMeta.textContent = I18n.t("额度加载中…");
              return;
            }
            if (!d || d.ok === false) {
              mDot.className = "prov-acct-dot is-warn";
              mMeta.textContent = I18n.t("额度暂不可用");
              return;
            }
            if (!d.loggedIn) {
              mDot.className = "prov-acct-dot";
              mMeta.textContent = I18n.t("未登录 Suno");
              return;
            }
            mDot.className = "prov-acct-dot is-on";
            mMeta.textContent = (d.planName ? String(d.planName) + " · " : "") + "OAuth MCP";
            if (d.downloadCreditsRemaining != null) {
              const p1 = document.createElement("span");
              p1.className = "prov-quota-pill is-daily";
              p1.textContent = I18n.t("下载额度 ") + fmtQuotaNum(d.downloadCreditsRemaining);
              p1.title = I18n.t("剩余下载解锁额度");
              mQuotas.appendChild(p1);
            }
            if (d.creditsRemaining != null) {
              const p2 = document.createElement("span");
              p2.className = "prov-quota-pill is-main";
              p2.textContent = I18n.t("积分 ") + fmtQuotaNum(d.creditsRemaining);
              p2.title = I18n.t("当前可用生成积分");
              mQuotas.appendChild(p2);
            }
            if (!mQuotas.children.length) {
              const p0 = document.createElement("span");
              p0.className = "prov-quota-pill is-muted";
              p0.textContent = I18n.t("已登录");
              mQuotas.appendChild(p0);
            }
          };

          const probeSunoQuota = async (force) => {
            if (!window.api || !window.api.sunoMcpQuota) {
              paintSunoSettingsQuota();
              return;
            }
            if (force) {
              mRefBtn.disabled = true;
              mRefBtn.textContent = I18n.t("刷新中…");
            }
            try {
              const cur = (S && S._sunoQuota) || null;
              if (!force && cur && cur.data && Date.now() - cur.fetchedAt < 60000) {
                paintSunoSettingsQuota();
                return;
              }
              if (typeof S === "object" && S) {
                S._sunoQuota = { data: cur ? cur.data : null, loading: true, fetchedAt: cur ? cur.fetchedAt : 0 };
              }
              paintSunoSettingsQuota();
              const r = await window.api.sunoMcpQuota({ force: !!force });
              if (typeof S === "object" && S) {
                S._sunoQuota = { data: r, loading: false, fetchedAt: Date.now() };
              }
              paintSunoSettingsQuota();
              try {
                if (typeof paintSunoQuotaEl === "function") {
                  document.querySelectorAll(".suno-quota-text").forEach(paintSunoQuotaEl);
                }
              } catch {}
              if (force && r && r.ok !== false) toast(I18n.t("Suno 额度已刷新"), "ok");
            } catch (e) {
              if (typeof S === "object" && S) {
                S._sunoQuota = { data: { ok: false, error: String(e) }, loading: false, fetchedAt: Date.now() };
              }
              paintSunoSettingsQuota();
            } finally {
              mRefBtn.disabled = false;
              mRefBtn.textContent = "↻ " + I18n.t("刷新额度");
            }
          };
          mRefBtn.onclick = () => {
            void probeSunoQuota(true);
          };
          paintSunoSettingsQuota();
          void probeSunoQuota(false);
        }
        groupsWrap.appendChild(sec);
      }
    };
    /* 配置对话框关窗后回刷网格（改过名称 / 删过服务商都在这里体现）；
       充值横幅跟着 Key 走：刚填上 Key 就收起、清空 Key 就回来。
       两个句柄都注册给 repaintSettingsProvTiles / repaintSettingsTopup。 */
    settingsProvTilesRepaint = paintTiles;
    settingsTopupRepaint = paintTopup;
    paintTiles();
    provSec.appendChild(groupsWrap);
    body.appendChild(provSec);
  }

  const snapRow = document.createElement("label");
  snapRow.className = "n-field";
  snapRow.style.flexDirection = "row";
  snapRow.style.alignItems = "center";
  snapRow.appendChild(document.createTextNode(I18n.t("画布网格间距（px）：")));
  const snapInp = document.createElement("input");
  snapInp.type = "number";
  snapInp.min = 4;
  snapInp.max = 64;
  snapInp.step = 2;
  snapInp.value = S.config.snap || 24;
  snapInp.style.width = "80px";
  /* 即时生效：画布的 grid() 每次都重读 S.config.snap，改完不必重开也立刻跟手；
     打字用 400ms 防抖合并写盘，失焦 / 回车（change）再补一次确定性写入并重绘。
     命名避开 app.js 的全局 applySnap(s)（那个是画布存档快照，不是一回事） */
  const commitSnap = (repaint) => {
    S.config.snap = Math.max(4, Math.min(64, Number(snapInp.value) || 24));
    settingsSaved(repaint ? 0 : 400);
    if (repaint) renderCanvas();
  };
  snapInp.oninput = () => commitSnap(false);
  snapInp.onchange = () => commitSnap(true);
  snapRow.appendChild(snapInp);
  body.appendChild(snapRow);

  /* 节点「?」说明按钮：每个节点头部那颗小问号，点击弹出最简语言的功能说明；
     这里可以整体隐藏，默认打开（见 renderer/app-nodehelp.js 的 nodeHelpEnabled） */
  const helpRow = document.createElement("label");
  helpRow.className = "n-field";
  helpRow.style.flexDirection = "row";
  helpRow.style.alignItems = "center";
  const helpCb = document.createElement("input");
  helpCb.type = "checkbox";
  helpCb.checked = !(S.config && S.config.showNodeHelp === false);
  /* 即时生效：勾 / 取消后马上重绘画布，节点头部那颗「?」立刻出现或消失 */
  helpCb.onchange = () => {
    S.config.showNodeHelp = !!helpCb.checked;
    settingsSaved(0);
    renderCanvas();
  };
  helpRow.appendChild(helpCb);
  helpRow.appendChild(document.createTextNode(I18n.t("节点「?」说明按钮")));
  /* 括注（点了看什么、默认开）挂勾选项文字本身：悬停即出 */
  settingsTipBeside(
    helpRow,
    "节点「?」说明按钮（点击查看该节点是做什么的；取消勾选则隐藏，默认打开）",
    "节点说明按钮",
  );
  body.appendChild(helpRow);

  /* 画布底部「建造面板」（renderer/app-canvas-dock.js）：终末地 HUD 风的面板条，
     内容完全继承画布右键菜单（方形按钮 + 上 icon 下文字、竖分隔线、点条目出全息幽灵放置）。
     默认开；取消勾选后整条面板不渲染、不占画布底部，右键菜单照旧。 */
  const dockRow = document.createElement("label");
  dockRow.className = "n-field";
  dockRow.style.flexDirection = "row";
  dockRow.style.alignItems = "center";
  const dockCb = document.createElement("input");
  dockCb.type = "checkbox";
  dockCb.checked = !(S.config && S.config.canvasDock === false);
  /* 即时生效：勾 / 取消后马上 apply（模块自己负责挂载与显隐），不必重开设置 */
  dockCb.onchange = () => {
    S.config.canvasDock = !!dockCb.checked;
    settingsSaved(0);
    if (window.CanvasDock && typeof CanvasDock.apply === "function") {
      try {
        CanvasDock.apply();
      } catch (_) {}
    }
  };
  dockRow.appendChild(dockCb);
  dockRow.appendChild(document.createTextNode(I18n.t("画布底部「建造面板」")));
  settingsTipBeside(
    dockRow,
    "画布底部「建造面板」（终末地风格的面板条：方形按钮 + 上 icon 下文字，组间竖分隔线，内容继承右键菜单；点条目后在按钮上方展开小面板，选中节点类型后出浅绿全息幽灵，左键在该处创建、右键 / Esc 取消；左下角按钮可收纳到画布左下角，默认打开）",
    "建造面板",
  );
  body.appendChild(dockRow);

  /* 对话发送行为(迁移自 dsh 的 Enter 行为设置) */
  const enterRow = document.createElement("label");
  enterRow.className = "n-field";
  enterRow.style.flexDirection = "row";
  enterRow.style.alignItems = "center";
  enterRow.appendChild(document.createTextNode(I18n.t("对话节点发送行为：")));
  const enterSel = document.createElement("select");
  {
    const o1 = document.createElement("option");
    o1.value = "send";
    o1.textContent = I18n.t("Enter 发送 · Shift+Enter 换行");
    const o2 = document.createElement("option");
    o2.value = "newline";
    o2.textContent = I18n.t("Enter 换行 · Ctrl+Enter 发送");
    enterSel.appendChild(o1);
    enterSel.appendChild(o2);
    enterSel.value =
      S.config.dsh.chatEnter === "newline" ? "newline" : "send";
  }
  enterRow.appendChild(enterSel);
  body.appendChild(enterRow);
  enterSelEl = enterSel;
  /* 即时生效：发送行为在下一条消息就按新档位走 */
  enterSel.onchange = () => {
    S.config.dsh.chatEnter = enterSel.value;
    settingsSaved(0);
  };

  /* 运行中发送行为（本次需求 · 紧接上面那一行）：会话还在跑的时候按发送怎么走 ——
     每次询问（弹裁决卡）/ 直接排队（旧口径）/ 直接插话（趁本轮下一步塞进去）。
     键 = config.dsh.busySend，取值 'ask' | 'queue' | 'steer'，缺省 'ask'；
     读方是 renderer/app-assist.js 的 busySendAskMode()（忙时发送裁决卡的唯一真源）。
     双向回显：卡片上「记住我的选择，以后不再问」写的也是这枚键（busyAskPick），
     每次开设置都按 config 现值回显，所以勾过之后重开设置就能看到新的档位。 */
  const busyRow = document.createElement("label");
  busyRow.className = "n-field";
  busyRow.style.flexDirection = "row";
  busyRow.style.alignItems = "center";
  busyRow.appendChild(document.createTextNode(I18n.t("运行中发送行为：")));
  const busySel = document.createElement("select");
  for (const [v, label] of [
    ["ask", "每次询问"],
    ["queue", "直接排队"],
    ["steer", "直接插话"],
  ]) {
    const o = document.createElement("option");
    o.value = v;
    o.textContent = I18n.t(label);
    busySel.appendChild(o);
  }
  busySel.value = busySendNorm(S.config.dsh && S.config.dsh.busySend);
  /* 即时生效：下一次忙时发送就按新档位走（裁决卡每次现读 busySendAskMode） */
  busySel.onchange = () => {
    S.config.dsh.busySend = busySendNorm(busySel.value);
    settingsSaved(0);
  };
  busyRow.appendChild(busySel);
  body.appendChild(busyRow);
  busySelEl = busySel;

  /* 主题选择器已独立为顶栏 #btnTheme 按钮（位于「设置」左侧），支持悬停左侧预览。 */

  /* ── 顶栏按钮自定义（工具库默认隐藏；可勾选显示/隐藏除「设置」外所有按钮） ── */
  if (typeof window !== "undefined" && window.MTTopbarConfig) {
    const tbRow = document.createElement("div");
    tbRow.className = "n-field settings-topbar-row";
    tbRow.style.flexDirection = "row";
    tbRow.style.alignItems = "center";
    tbRow.style.gap = "8px";
    const tbLbl = document.createElement("span");
    tbLbl.textContent = I18n.t("顶栏按钮：");
    const tbBtn = document.createElement("button");
    tbBtn.type = "button";
    tbBtn.className = "mini";
    tbBtn.textContent = I18n.t("自定义显示按钮…");
    const tbHint = document.createElement("span");
    tbHint.className = "muted";
    tbHint.style.fontSize = "11px";
    const syncTbHint = () => {
      const n = window.MTTopbarConfig.hiddenCount();
      tbHint.textContent = n > 0 ? I18n.t("已隐藏 {n} 项", { n }) : I18n.t("全部显示");
    };
    syncTbHint();
    tbBtn.addEventListener("click", () => {
      window.MTTopbarConfig.openDialog(syncTbHint);
    });
    tbRow.appendChild(tbLbl);
    tbRow.appendChild(tbBtn);
    tbRow.appendChild(tbHint);
    body.appendChild(tbRow);
  }

  /* ── 网络（Network）：所有网络节点共用的固定端口 ── */
  let netPortInp = null;
  {
    const sec = document.createElement("div");
    sec.className = "settings-sec";
    const secTitle = document.createElement("div");
    secTitle.className = "settings-sec-title";
    secTitle.textContent = I18n.t("网络（Network）");
    sec.appendChild(secTitle);
    const row = document.createElement("label");
    row.className = "n-field";
    row.style.flexDirection = "row";
    row.style.alignItems = "center";
    row.appendChild(document.createTextNode(I18n.t("网络端口（全局默认）：")));
    netPortInp = document.createElement("input");
    netPortInp.type = "number";
    netPortInp.min = "1";
    netPortInp.max = "65535";
    netPortInp.step = "1";
    netPortInp.style.width = "110px";
    netPortInp.value = String(
      Math.max(1, Math.min(65535, Number(S.config && S.config.netPort) || NET_DEFAULT_PORT)),
    );
    /* 即时生效：端口只在 netPortOf() 运行时读，改完即被下一个未填端口的网络节点用到；
       重绘一次画布，把节点上「全局 40999」这类回显也一起跟上 */
    const commitPort = (repaint) => {
      S.config.netPort = Math.max(
        1,
        Math.min(65535, Number(netPortInp.value) || NET_DEFAULT_PORT),
      );
      settingsSaved(repaint ? 0 : 400);
      if (repaint) renderCanvas();
    };
    netPortInp.oninput = () => commitPort(false);
    netPortInp.onchange = () => commitPort(true);
    row.appendChild(netPortInp);
    sec.appendChild(row);

    /* ── 代理（仅对需要代理的海外服务生效，不影响国内模型与其他直连节点）── */
    {
      const pWrap = document.createElement("div");
      pWrap.id = "setProxyBox";
      pWrap.style.marginTop = "12px";
      pWrap.style.paddingTop = "10px";
      pWrap.style.borderTop = "1px solid var(--border)";

      const pTitle = document.createElement("div");
      pTitle.style.fontWeight = "600";
      pTitle.style.fontSize = "12px";
      pTitle.style.marginBottom = "6px";
      pTitle.textContent = I18n.t("代理");
      pWrap.appendChild(pTitle);

      const curProxy =
        S.config && S.config.scopedProxy && typeof S.config.scopedProxy === "object"
          ? S.config.scopedProxy
          : { enabled: false, url: "", scopes: ["suno", "codex"] };

      const enRow = document.createElement("label");
      enRow.className = "n-field";
      enRow.style.flexDirection = "row";
      enRow.style.alignItems = "center";
      enRow.style.gap = "6px";
      const enChk = document.createElement("input");
      enChk.type = "checkbox";
      enChk.checked = !!curProxy.enabled;
      enRow.appendChild(enChk);
      enRow.appendChild(document.createTextNode(I18n.t("启用代理（SOCKS5 / HTTP）")));
      pWrap.appendChild(enRow);

      const urlRow = document.createElement("div");
      urlRow.style.display = "flex";
      urlRow.style.flexWrap = "wrap";
      urlRow.style.alignItems = "center";
      urlRow.style.gap = "6px";
      urlRow.style.marginTop = "6px";

      const urlInp = document.createElement("input");
      urlInp.type = "text";
      urlInp.placeholder = "socks5://127.0.0.1:8400 或 http://127.0.0.1:8400";
      urlInp.value = String(curProxy.url || "");
      urlInp.style.flex = "1";
      urlInp.style.minWidth = "220px";
      urlRow.appendChild(urlInp);

      const detectBtn = document.createElement("button");
      detectBtn.type = "button";
      detectBtn.className = "btn btn-sm";
      detectBtn.textContent = I18n.t("检测本机代理");

      const testBtn = document.createElement("button");
      testBtn.type = "button";
      testBtn.className = "btn btn-sm";
      testBtn.textContent = I18n.t("测试连通性 (Google)");

      const saveBtn = document.createElement("button");
      saveBtn.type = "button";
      saveBtn.className = "btn btn-sm";
      saveBtn.textContent = I18n.t("保存");

      urlRow.appendChild(detectBtn);
      urlRow.appendChild(testBtn);
      urlRow.appendChild(saveBtn);
      pWrap.appendChild(urlRow);

      const statusEl = document.createElement("div");
      statusEl.className = "hint";
      statusEl.style.marginTop = "4px";
      statusEl.textContent = I18n.t(
        "仅对需要代理的海外服务（如 Suno、OpenAI Codex 账号登录）生效，不影响国内模型与其他直连节点。",
      );
      pWrap.appendChild(statusEl);

      const syncProxySave = async (showSaved) => {
        const nextUrl = String(urlInp.value || "").trim();
        const nextEn = !!enChk.checked;
        if (window.api && window.api.proxySet) {
          const r = await window.api.proxySet({
            enabled: nextEn,
            url: nextUrl,
            scopes: ["suno", "codex"],
          });
          if (!r || r.ok === false) {
            statusEl.style.color = "var(--err, #e05252)";
            statusEl.textContent = (r && r.error) || I18n.t("保存代理配置失败");
            return false;
          }
          if (S.config) S.config.scopedProxy = r.config;
          statusEl.style.color = "var(--ok, #3aa66b)";
          if (showSaved) {
            statusEl.textContent = r.config.enabled
              ? I18n.t("已保存（代理已启用）：") + (r.maskedUrl || "")
              : I18n.t("已保存（代理已关闭）");
          }
          return true;
        }
        if (S.config) S.config.scopedProxy = { enabled: nextEn, url: nextUrl, scopes: ["suno", "codex"] };
        settingsSaved(0);
        return true;
      };

      enChk.onchange = () => { void syncProxySave(true); };
      saveBtn.onclick = () => { void syncProxySave(true); };

      detectBtn.onclick = async () => {
        if (!window.api || !window.api.proxyGet) return;
        detectBtn.disabled = true;
        try {
          const r = await window.api.proxyGet();
          const cands = (r && r.detected && r.detected.candidates) || [];
          if (!cands.length) {
            statusEl.style.color = "var(--muted)";
            statusEl.textContent = I18n.t("未检测到本机代理端口，请手动填写 socks5://host:port 或 http://host:port");
          } else {
            urlInp.value = cands[0].url;
            statusEl.style.color = "";
            statusEl.textContent =
              I18n.t("检测到候选代理：") + cands.map((c) => c.maskedUrl || c.url).join(" / ");
          }
        } finally {
          detectBtn.disabled = false;
        }
      };

      testBtn.onclick = async () => {
        if (!window.api || !window.api.proxyTest) return;
        testBtn.disabled = true;
        statusEl.style.color = "";
        statusEl.textContent = I18n.t("正在通过代理访问 Google 测试连通性…");
        try {
          const r = await window.api.proxyTest({
            url: String(urlInp.value || "").trim(),
            targetUrl: "https://www.google.com/generate_204",
          });
          if (r && r.ok) {
            statusEl.style.color = "var(--ok, #3aa66b)";
            statusEl.textContent =
              I18n.t("代理连通成功：") +
              `HTTP ${r.status} · ${r.ms}ms (${r.protocol || "proxy"} ${r.maskedUrl || ""})`;
          } else {
            statusEl.style.color = "var(--err, #e05252)";
            statusEl.textContent =
              I18n.t("代理测试失败：") + ((r && r.error) || I18n.t("无法连接到目标"));
          }
        } finally {
          testBtn.disabled = false;
        }
      };

      sec.appendChild(pWrap);
    }

    /* 很少用 → 沉到设置最下方（见函数末尾统一补挂） */
    tailSecs.net = sec;
  }

  /* ── 配置数据目录（API Key / 工作流等；更改后需重启）──
     id = 顶栏「数据不落应用文件夹」红色警示点击后的滚动落点（见文件头的 settingsFocusSection） */
  {
    const sec = document.createElement("div");
    sec.className = "settings-sec";
    sec.id = "setDataRootSec";
    const secTitle = document.createElement("div");
    secTitle.className = "settings-sec-title";
    secTitle.textContent = I18n.t("配置数据目录");
    sec.appendChild(secTitle);

    const pathRow = document.createElement("div");
    pathRow.className = "n-field";
    pathRow.style.flexDirection = "row";
    pathRow.style.alignItems = "center";
    pathRow.style.gap = "8px";
    pathRow.style.flexWrap = "wrap";
    const pathLab = document.createElement("span");
    pathLab.textContent = I18n.t("当前路径：");
    const pathEl = document.createElement("code");
    pathEl.style.wordBreak = "break-all";
    pathEl.style.fontSize = "12px";
    pathEl.textContent = "…";
    pathRow.appendChild(pathLab);
    pathRow.appendChild(pathEl);
    sec.appendChild(pathRow);

    const btnRow = document.createElement("div");
    btnRow.className = "n-field";
    btnRow.style.flexDirection = "row";
    btnRow.style.gap = "8px";
    btnRow.style.flexWrap = "wrap";

    const changeBtn = document.createElement("button");
    changeBtn.className = "mini";
    changeBtn.textContent = I18n.t("更改目录…");
    changeBtn.title = I18n.t("选择新的配置数据目录；改完需重启应用生效");

    const resetBtn = document.createElement("button");
    resetBtn.className = "mini";
    resetBtn.textContent = I18n.t("恢复默认");
    resetBtn.title = I18n.t("清除自定义路径，回到应用默认数据目录");

    const openBtn = document.createElement("button");
    openBtn.className = "mini";
    openBtn.textContent = I18n.t("打开目录");
    openBtn.title = I18n.t("在资源管理器中打开当前配置数据目录");

    let rootInfo = null;
    const refreshRoot = async () => {
      try {
        rootInfo = await window.api.dataGetRoot();
      } catch (e) {
        rootInfo = { ok: false, error: e.message || String(e) };
      }
      if (!rootInfo || !rootInfo.ok) {
        pathEl.textContent = (rootInfo && rootInfo.error) || I18n.t("未知错误");
        changeBtn.disabled = true;
        resetBtn.disabled = true;
        return;
      }
      pathEl.textContent = rootInfo.path || "";
      const locked = !!rootInfo.envLocked;
      changeBtn.disabled = locked;
      resetBtn.disabled = locked || !rootInfo.isCustom;
      if (locked) {
        changeBtn.title = I18n.t(
          "当前由环境变量 MTNODE_DATA_DIR 指定数据目录，无法在设置中更改",
        );
        resetBtn.title = changeBtn.title;
      }
    };
    refreshRoot();

    const relaunchAfter = async () => {
      toast(I18n.t("正在重启应用…"), "ok");
      try {
        await window.api.appRelaunch();
      } catch (e) {
        toast(I18n.t("重启失败：") + (e.message || String(e)), "err");
      }
    };

    changeBtn.onclick = async () => {
      if (
        !(await confirmDialog(
          I18n.t(
            "更改配置数据目录后需要重启应用才能生效。是否继续选择新目录？",
          ),
          { title: I18n.t("更改数据目录") },
        ))
      )
        return;
      const picked = await window.api.fileOpenDialog({
        title: I18n.t("选择配置数据目录"),
        directory: true,
      });
      const next = picked && picked.path;
      if (!next) return;
      const migrate = await confirmDialog(
        I18n.t("是否将现有配置（API Key、画布等）复制到新目录？") +
          "\n\n" +
          I18n.t("若新目录已有 config.json，则不会覆盖。"),
        { title: I18n.t("迁移配置"), okText: I18n.t("复制"), cancelText: I18n.t("不复制") },
      );
      try {
        const r = await window.api.dataSetRoot({ path: next, migrate });
        if (!r || !r.ok) {
          toast(
            I18n.t("更改失败：") +
              ((r && r.error) || I18n.t("未知错误")),
            "err",
          );
          return;
        }
        if (r.unchanged) {
          toast(I18n.t("目录未变化"), "ok");
          return;
        }
        if (
          !(await confirmDialog(
            I18n.t("配置数据目录已更新。需要立即重启应用才能生效，是否现在重启？"),
            { title: I18n.t("重启应用"), okText: I18n.t("立即重启") },
          ))
        ) {
          toast(I18n.t("已保存新路径，请手动重启应用后生效"), "ok");
          await refreshRoot();
          /* 顶栏「数据不落应用文件夹」警示：新数据目录也可能正好落在应用文件夹内
             （或从里面挪了出来）→ 立刻重查一次，别让警示停在旧结论上 */
          if (typeof window.checkAppDirWarn === "function") {
            try { await window.checkAppDirWarn(); } catch (_) {}
          }
          return;
        }
        await relaunchAfter();
      } catch (e) {
        toast(I18n.t("更改失败：") + (e.message || String(e)), "err");
      }
    };

    resetBtn.onclick = async () => {
      if (
        !(await confirmDialog(
          I18n.t(
            "恢复默认配置数据目录后需要重启应用才能生效。是否继续？",
          ),
          { title: I18n.t("恢复默认目录"), danger: true },
        ))
      )
        return;
      try {
        const r = await window.api.dataSetRoot({ path: null });
        if (!r || !r.ok) {
          toast(
            I18n.t("更改失败：") +
              ((r && r.error) || I18n.t("未知错误")),
            "err",
          );
          return;
        }
        if (
          !(await confirmDialog(
            I18n.t("已恢复默认目录。需要立即重启应用才能生效，是否现在重启？"),
            { title: I18n.t("重启应用"), okText: I18n.t("立即重启") },
          ))
        ) {
          toast(I18n.t("已恢复默认路径，请手动重启应用后生效"), "ok");
          await refreshRoot();
          if (typeof window.checkAppDirWarn === "function") {
            try { await window.checkAppDirWarn(); } catch (_) {}
          }
          return;
        }
        await relaunchAfter();
      } catch (e) {
        toast(I18n.t("更改失败：") + (e.message || String(e)), "err");
      }
    };

    openBtn.onclick = async () => {
      const r = await window.api.dataOpenRoot();
      if (!r || !r.ok)
        toast(
          I18n.t("无法打开目录：") +
            ((r && r.error) || I18n.t("未知错误")),
          "err",
        );
    };

    btnRow.appendChild(changeBtn);
    btnRow.appendChild(resetBtn);
    btnRow.appendChild(openBtn);
    sec.appendChild(btnRow);
    /* 很少用 → 沉到设置最下方（见函数末尾统一补挂） */
    tailSecs.data = sec;
  }

  /* ── 画布备份（每 5 分钟自动快照到独立备份文件夹）── */
  {
    const sec = document.createElement("div");
    sec.className = "settings-sec";
    const secTitle = document.createElement("div");
    secTitle.className = "settings-sec-title";
    secTitle.textContent = I18n.t("画布备份");
    sec.appendChild(secTitle);

    const row = document.createElement("div");
    row.className = "n-field";
    row.style.display = "flex";
    row.style.flexDirection = "row";
    row.style.alignItems = "center";
    row.style.justifyContent = "space-between";
    row.style.gap = "8px";
    row.style.flexWrap = "nowrap";

    const statusEl = document.createElement("div");
    statusEl.style.flex = "1";
    statusEl.style.minWidth = "0";
    statusEl.style.fontSize = "12px";
    statusEl.style.opacity = "0.9";
    statusEl.style.overflow = "hidden";
    statusEl.style.textOverflow = "ellipsis";
    statusEl.style.whiteSpace = "nowrap";
    statusEl.textContent = I18n.t("正在读取备份状态…");
    row.appendChild(statusEl);

    const openBakBtn = document.createElement("button");
    openBakBtn.className = "mini";
    openBakBtn.style.flexShrink = "0";
    openBakBtn.style.whiteSpace = "nowrap";
    openBakBtn.textContent = I18n.t("打开备份文件夹");
    openBakBtn.title = I18n.t("在资源管理器中打开工作流备份目录");
    openBakBtn.onclick = async () => {
      const r = await window.api.wfBackupOpen();
      if (!r || !r.ok)
        toast(
          I18n.t("无法打开目录：") +
            ((r && r.error) || I18n.t("未知错误")),
          "err",
        );
      refreshBak();
    };
    row.appendChild(openBakBtn);
    sec.appendChild(row);

    const refreshBak = async () => {
      try {
        const st = await window.api.wfBackupStatus();
        if (!st || !st.ok) {
          statusEl.textContent =
            I18n.t("无法读取：") + ((st && st.error) || I18n.t("未知错误"));
          statusEl.title = statusEl.textContent;
          return;
        }
        const bits = [
          I18n.t("备份目录：") + (st.dir || ""),
          (st.count || 0) + " " + I18n.t("份"),
        ];
        if (st.latest)
          bits.push(
            I18n.t("最近更新：") + new Date(st.latest).toLocaleString(),
          );
        statusEl.textContent = bits.join(" · ");
        statusEl.title = statusEl.textContent;
      } catch (e) {
        statusEl.textContent = I18n.t("无法读取：") + (e.message || String(e));
        statusEl.title = statusEl.textContent;
      }
    };
    refreshBak();
    /* 很少用 → 沉到设置最下方（见函数末尾统一补挂） */
    tailSecs.backup = sec;
  }

  /* ── 存储占用与清理 ──────────────────────────────────────────────────
     设置一打开就自动统计（storage:scan，主进程扫，后台跑、结果回来再渲染），
     按分类列「总占用 + 文件数 + 其中可清理大小」，每行一个「清理」按钮，底部一个「全部清理」。
     判据是「文件还被不被 MTNode 用着」，规则与落点全部在主进程 storage-clean.js：
       · 画布资产：没被任何存档 / 备份 / 回收站引用的直属文件（正在跑的画布整个跳过）
       · 画布备份 / 配置备份：超出保留份数（72 / 30）的旧快照
       · 缓存：工坊 / 应用 / 讨论区 / 截图目录
       · 回收站内容、浏览器缓存子目录（保留 Cookie）
       · 历史回滚数据（会话轮次回滚功能已移除，剩下的历史目录整目录删除）、超期会话记录（默认 7 天，可改）
     删除一律先搬进系统回收站（失败回退数据目录下的清理暂存区）；会话记录与历史回滚
     数据是永久删除（回执里注明）。 */
  let scRefresh = null;
  let scInputs = null;
  let scBusy = false;
  let scBusyText = "";
  {
    const sec = document.createElement("div");
    sec.className = "settings-sec";
    /* id = 顶栏「性能」面板「查看数据目录占用明细…」的滚动落点（openSettings({section:"storage"})） */
    sec.id = "setStorageSec";
    const secTitle = document.createElement("div");
    secTitle.className = "settings-sec-title";
    secTitle.textContent = I18n.t("存储占用与清理");
    /* 长导语收进标题本身（本次需求：说明不占界面，悬停标题才出） */
    settingsTipBeside(
      secTitle,
      "统计数据目录里各类冗余的占用，并清理「已经没被 MTNode 用着」的文件：画布资产只清没有任何存档 / 备份 / 回收站引用的；正在运行的画布与正在编辑的文件一律跳过。清理默认把文件搬进系统回收站（可在资源管理器「还原」），只有会话记录与历史回滚数据是永久删除。",
      "存储占用与清理说明",
    );
    sec.appendChild(secTitle);

    const summaryEl = document.createElement("div");
    summaryEl.className = "n-field";
    summaryEl.style.fontSize = "12px";
    summaryEl.style.opacity = "0.9";
    summaryEl.textContent = I18n.t("正在统计存储占用…");
    sec.appendChild(summaryEl);

    const listEl = document.createElement("div");
    listEl.className = "sc-list";
    sec.appendChild(listEl);

    const sessRow = document.createElement("label");
    sessRow.className = "n-field";
    sessRow.style.flexDirection = "row";
    sessRow.style.alignItems = "center";
    sessRow.style.gap = "6px";
    sessRow.appendChild(
      document.createTextNode(I18n.t("会话记录保留最近")),
    );
    const sessDays = document.createElement("input");
    sessDays.type = "number";
    sessDays.min = "1";
    sessDays.max = "365";
    sessDays.step = "1";
    sessDays.value = "7";
    sessDays.style.width = "64px";
    sessDays.title = I18n.t("超过这些天没动过的会话目录才计入「可清理」");
    sessRow.appendChild(sessDays);
    sessRow.appendChild(document.createTextNode(I18n.t("天（只统计，不自动删）")));
    sec.appendChild(sessRow);

    const btnRow = document.createElement("div");
    btnRow.className = "n-field";
    btnRow.style.flexDirection = "row";
    btnRow.style.gap = "8px";
    btnRow.style.flexWrap = "wrap";
    const rescanBtn = document.createElement("button");
    rescanBtn.className = "mini";
    rescanBtn.textContent = I18n.t("重新统计");
    rescanBtn.title = I18n.t("重新扫描各类占用（打开设置时会自动统计一次）");
    const cleanAllBtn = document.createElement("button");
    cleanAllBtn.className = "mini danger";
    cleanAllBtn.textContent = I18n.t("全部清理");
    cleanAllBtn.title = I18n.t("对所有有冗余的分类执行清理（逐类确认一次）");
    const openDirBtn = document.createElement("button");
    openDirBtn.className = "mini";
    openDirBtn.textContent = I18n.t("打开数据目录");
    openDirBtn.title = I18n.t("在资源管理器中打开当前配置数据目录");
    btnRow.appendChild(rescanBtn);
    btnRow.appendChild(cleanAllBtn);
    btnRow.appendChild(openDirBtn);
    sec.appendChild(btnRow);

    /* 工作目录那一侧（.mtnode / .mtnode-input / recordings）不进上面的分类清单：
       它统计的是**画布工作目录**而不是数据目录。按钮打开的是顶栏那颗按钮同一个
       常驻面板（renderer/app-ws-temp.js），一套 UI、一套实现，不在这里长第二份。 */
    const wsRow = document.createElement("div");
    wsRow.className = "n-field";
    wsRow.style.flexDirection = "row";
    wsRow.style.alignItems = "center";
    wsRow.style.gap = "8px";
    wsRow.style.flexWrap = "wrap";
    const wsTempBtn = document.createElement("button");
    wsTempBtn.className = "mini";
    wsTempBtn.textContent = I18n.t("工作目录临时文件…");
    wsTempBtn.title = I18n.t(
      "统计并清理当前画布工作目录里的 .mtnode / .mtnode-input / recordings（打开的是顶栏那颗按钮同一个面板）",
    );
    wsTempBtn.onclick = () => {
      if (typeof window.openWorkspaceTempPanel === "function") window.openWorkspaceTempPanel();
    };
    wsRow.appendChild(wsTempBtn);
    const wsTempHint = document.createElement("span");
    wsTempHint.style.fontSize = "12px";
    wsTempHint.style.opacity = "0.75";
    wsTempHint.textContent = I18n.t("工作目录里的渲染工程、粘贴图与录音：与顶栏工作目录右侧那颗按钮同一个面板");
    wsRow.appendChild(wsTempHint);
    sec.appendChild(wsRow);

    const statusEl = document.createElement("div");
    statusEl.className = "n-field";
    statusEl.style.fontSize = "12px";
    statusEl.style.opacity = "0.9";
    statusEl.style.whiteSpace = "pre-wrap";
    statusEl.textContent = "";
    sec.appendChild(statusEl);

    /* 正在跑的画布 + 当前打开的画布：交给主进程整个跳过它的资产目录 */
    const protectedIds = () => {
      const out = [];
      try {
        const add = (v) => {
          const s = String(v || "").trim();
          if (s && out.indexOf(s) < 0) out.push(s);
        };
        if (typeof S !== "undefined" && S && S.wf && S.wf.id) add(S.wf.id);
        const visited =
          S && S.config && Array.isArray(S.config.visitedWorkflows)
            ? S.config.visitedWorkflows
            : [];
        for (const item of visited) {
          const wf = item && item.id ? item : null;
          if (!wf) continue;
          if (!Array.isArray(wf.nodes)) continue;
          if (wf.nodes.some((n) => n && (n.running || n.pendingRun))) add(wf.id);
          if (S.pendingRun && S.pendingRun.size && wf.id === (S.wf && S.wf.id))
            add(wf.id);
        }
      } catch {}
      return out;
    };

    const scFmtSize = (n) => {
      const b = Number(n) || 0;
      if (b < 1024) return b + " B";
      if (b < 1024 * 1024) return (b / 1024).toFixed(1) + " KB";
      if (b < 1024 * 1024 * 1024) return (b / 1048576).toFixed(1) + " MB";
      return (b / 1073741824).toFixed(2) + " GB";
    };

    /* 待确认的清理请求（渲染层先弹二次确认，再调到主进程） */
    let scPending = null;
    const scRows = [];
    const scPick = (rows) => {
      scPending = rows;
      listEl.innerHTML = "";
      const box = document.createElement("div");
      box.className = "sc-pick";
      const head = document.createElement("div");
      head.className = "sc-pick-head";
      let total = 0;
      for (const r of rows) total += r.cat.cleanBytes || 0;
      head.textContent = I18n.t("即将清理：") + scFmtSize(total);
      box.appendChild(head);
      for (const r of rows) {
        const line = document.createElement("div");
        line.className = "sc-pick-row";
        const who = document.createElement("b");
        who.textContent = r.cat.label;
        line.appendChild(who);
        const what = document.createElement("span");
        what.style.opacity = "0.85";
        what.textContent =
          " · " + (r.cat.cleanLabel || I18n.t("清理")) + " " +
          scFmtSize(r.cat.cleanBytes || 0) +
          (r.cat.cleanFiles ? "（" + r.cat.cleanFiles + I18n.t(" 个文件") + "）" : "");
        line.appendChild(what);
        if (r.cat.permanent) {
          const warn = document.createElement("span");
          warn.style.color = "var(--red)";
          warn.textContent = " · " + I18n.t("永久删除，不进回收站");
          line.appendChild(warn);
        }
        box.appendChild(line);
      }
      const where = document.createElement("div");
      where.className = "sc-pick-note";
      where.textContent = I18n.t(
        "非永久删除的项会先搬进系统回收站（失败时回退数据目录下的 .storage-clean 清理暂存区）；可在资源管理器里还原。",
      );
      box.appendChild(where);
      const row = document.createElement("div");
      row.className = "sc-pick-btns";
      const okBtn = document.createElement("button");
      okBtn.className = "mini danger";
      okBtn.textContent = I18n.t("确认清理");
      const cancelBtn = document.createElement("button");
      cancelBtn.className = "mini";
      cancelBtn.textContent = I18n.t("取消清理");
      cancelBtn.onclick = () => {
        scPending = null;
        paint();
      };
      okBtn.onclick = () => doClean(rows);
      row.appendChild(okBtn);
      row.appendChild(cancelBtn);
      box.appendChild(row);
      listEl.appendChild(box);
      okBtn.focus();
    };

    const doClean = async (rows) => {
      if (scBusy) return;
      scPending = null;
      scBusy = true;
      let freed = 0;
      let removed = 0;
      let failed = 0;
      const parts = [];
      for (let i = 0; i < rows.length; i++) {
        const cat = rows[i].cat;
        scBusyText =
          I18n.t("正在清理：") + cat.label + "（" + (i + 1) + "/" + rows.length + "）";
        paint();
        try {
          const r = await window.api.storageClean({
            id: cat.id,
            runningWfIds: protectedIds(),
            sessionDays: Math.max(1, Math.min(365, parseInt(sessDays.value, 10) || 7)),
          });
          const one = (r && r.results && r.results[0]) || {};
          if (r && r.ok === false) {
            parts.push(cat.label + "：" + (r.error || I18n.t("失败")));
          } else if (one.ok === false) {
            parts.push(cat.label + "：" + (one.error || I18n.t("失败")));
          } else {
            freed += one.bytesFreed || 0;
            removed += one.removed || 0;
            failed += one.failed || 0;
            if (one.detail) parts.push(cat.label + "：" + one.detail);
          }
        } catch (err) {
          parts.push(cat.label + "：" + ((err && err.message) || String(err)));
        }
      }
      scBusy = false;
      scBusyText = "";
      statusEl.textContent =
        I18n.t("清理完成：释放 ") +
        scFmtSize(freed) +
        "，" +
        I18n.t("处理 ") +
        removed +
        I18n.t(" 项") +
        (failed ? "，" + failed + I18n.t(" 项失败（文件可能被占用）") : "") +
        (parts.length ? "\n" + parts.join("\n") : "");
      try {
        toast(
          I18n.t("已清理冗余文件，释放 ") + scFmtSize(freed),
          failed ? "warn" : "ok",
        );
      } catch {}
    };

    const paint = () => {
      if (scPending) return;
      const last = scRows.length ? scRows[scRows.length - 1] : null;
      listEl.innerHTML = "";
      if (scBusy) {
        const busy = document.createElement("div");
        busy.className = "sc-busy";
        busy.textContent = scBusyText || I18n.t("正在统计存储占用…");
        listEl.appendChild(busy);
        return;
      }
      if (!last) return;
      if (last.error) {
        const err = document.createElement("div");
        err.className = "sc-empty";
        err.textContent = I18n.t("统计失败：") + last.error;
        listEl.appendChild(err);
        return;
      }
      for (const cat of last.scan.cats || []) {
        const row = document.createElement("div");
        row.className = "sc-row";
        const left = document.createElement("div");
        left.className = "sc-row-main";
        const name = document.createElement("div");
        name.className = "sc-row-name";
        name.textContent = cat.label;
        left.appendChild(name);
        const meta = document.createElement("div");
        meta.className = "sc-row-meta";
        meta.textContent =
          scFmtSize(cat.bytes) +
          " · " +
          (cat.files || 0) +
          I18n.t(" 个文件") +
          (cat.cleanBytes
            ? " · " + I18n.t("其中可清理 ") + scFmtSize(cat.cleanBytes)
            : "") +
          (cat.items && cat.id === "sessions" ? " · " + cat.items + I18n.t(" 个会话") : "");
        left.appendChild(meta);
        if (cat.detail || cat.hint) {
          const note = document.createElement("div");
          note.className = "sc-row-note";
          note.textContent = [cat.detail, cat.hint].filter(Boolean).join(" · ");
          left.appendChild(note);
        }
        row.appendChild(left);
        const b = document.createElement("button");
        b.className = "mini";
        b.textContent = cat.cleanLabel || I18n.t("清理");
        b.disabled = !cat.cleanable;
        b.title = cat.cleanable
          ? I18n.t("清理这一类里没被引用的部分") + "（" + scFmtSize(cat.cleanBytes) + "）"
          : I18n.t("这一类暂时没有可清理的内容");
        b.onclick = () => scPick([{ cat: cat }]);
        row.appendChild(b);
        listEl.appendChild(row);
      }
    };

    const scanNow = async () => {
      if (scBusy) return;
      scBusy = true;
      scBusyText = I18n.t("正在统计存储占用…");
      statusEl.textContent = "";
      paint();
      try {
        const r = await window.api.storageScan({
          runningWfIds: protectedIds(),
          sessionDays: Math.max(1, Math.min(365, parseInt(sessDays.value, 10) || 7)),
        });
        if (!r || r.ok === false) {
          scRows.push({ error: (r && r.error) || I18n.t("未知错误") });
        } else {
          scRows.push({ scan: r });
          const t = r.totals || {};
          summaryEl.textContent =
            I18n.t("数据目录：") +
            (r.root || "") +
            "\n" +
            I18n.t("合计 ") +
            scFmtSize(t.bytes) +
            " / " +
            (t.files || 0) +
            I18n.t(" 个文件，其中可清理 ") +
            scFmtSize(t.cleanBytes) +
            "（" +
            (t.cleanFiles || 0) +
            I18n.t(" 个文件）");
        }
      } catch (err) {
        scRows.push({ error: (err && err.message) || String(err) });
      }
      scBusy = false;
      scBusyText = "";
      paint();
    };

    rescanBtn.onclick = () => scanNow();
    openDirBtn.onclick = async () => {
      const r = await window.api.dataOpenRoot();
      if (!r || !r.ok)
        toast(
          I18n.t("无法打开目录：") + ((r && r.error) || I18n.t("未知错误")),
          "err",
        );
    };
    cleanAllBtn.onclick = () => {
      const last = scRows.length ? scRows[scRows.length - 1] : null;
      if (!last || !last.scan) {
        toast(I18n.t("还没有统计数据，请先「重新统计」"), "warn");
        return;
      }
      const rows = (last.scan.cats || [])
        .filter((c) => c.cleanable)
        .map((c) => ({ cat: c }));
      if (!rows.length) {
        toast(I18n.t("没有可清理的内容"), "ok");
        return;
      }
      scPick(rows);
    };
    sessDays.onchange = () => scanNow();
    /* 窗内自刷新入口：外部（重开设置 / 手动）想重扫时调它 */
    scRefresh = () => scanNow();
    scInputs = { sessDays: sessDays };
    /* 打开设置即自动统计（后台跑，结果回来再渲染） */
    scanNow();
    /* 很少用 → 沉到设置最下方（跟「配置数据目录 / 画布备份」挨着，见函数末尾统一补挂） */
    tailSecs.storage = sec;
  }


  /* ── 画布粘贴（剪贴板图像）：画布上 Ctrl+V 时要不要先问一句 ──
     沿用既有口径：字段缺省（没写过）= 询问；只有显式 false 才免询问。
     与询问窗里「以后不再询问」同一个开关（都写 S.config.askPasteClipImage + 立即落盘），
     这里就是它的恢复入口。 */
  {
    const sec = document.createElement("div");
    sec.className = "settings-sec";
    const secTitle = document.createElement("div");
    secTitle.className = "settings-sec-title";
    secTitle.textContent = I18n.t("画布粘贴");
    sec.appendChild(secTitle);

    const askRow = document.createElement("label");
    askRow.className = "n-field";
    askRow.style.flexDirection = "row";
    askRow.style.alignItems = "center";
    const askCb = document.createElement("input");
    askCb.type = "checkbox";
    askCb.checked = !(S.config && S.config.askPasteClipImage === false);
    askCb.onchange = () => {
      S.config.askPasteClipImage = !!askCb.checked;
      settingsSaved(0);
    };
    askRow.appendChild(askCb);
    askRow.appendChild(document.createTextNode(I18n.t("粘贴剪贴板图像时先询问")));
    settingsTipBeside(
      askRow,
      "粘贴剪贴板图像时先询问（取消勾选 = 以后不再询问）",
      "粘贴图像询问",
    );
    sec.appendChild(askRow);

    body.appendChild(sec);
  }

  /* ── 画布预览（预览画质三档）──
     显存优化需求的第一块：画布上的图像 / 视频预览统一按这一档取缩略图，
     档位越低长边压得越小、按源分辨率建的纹理就越小。
     读值真源只有一处：renderer/app-canvas.js 的 previewEdge()（缺省「中 320」），
     这里只负责写 S.config.previewQuality 并即时落盘；已画好的预览在下次重绘 /
     重新进入视口时按新档取图。 */
  {
    const sec = document.createElement("div");
    sec.className = "settings-sec";
    const secTitle = document.createElement("div");
    secTitle.className = "settings-sec-title";
    secTitle.textContent = I18n.t("画布预览");
    settingsTipBeside(
      secTitle,
      "画布上图像 / 视频预览的清晰度，与显存占用直接相关：档位越低，预览图长边越小，显存占用越少。",
      "画布预览说明",
    );
    sec.appendChild(secTitle);

    const qRow = document.createElement("label");
    qRow.className = "n-field";
    qRow.appendChild(document.createTextNode(I18n.t("预览画质")));
    const qSel = document.createElement("select");
    for (const [v, label] of [
      ["low", "低（192）"],
      ["mid", "中（320）"],
      ["high", "高（640）"],
    ]) {
      const o = document.createElement("option");
      o.value = v;
      o.textContent = I18n.t(label);
      qSel.appendChild(o);
    }
    /* 缺省 / 不认识的值 = 中（320），与 previewEdge() 同一口径 */
    const curQ = S.config && S.config.previewQuality;
    qSel.value = curQ === "low" || curQ === "high" ? curQ : "mid";
    qSel.onchange = () => {
      if (!S.config) return;
      S.config.previewQuality =
        qSel.value === "low" || qSel.value === "high" ? qSel.value : "mid";
      settingsSaved(0);
    };
    qRow.appendChild(qSel);
    settingsTipBeside(
      qRow,
      "预览图长边像素：低 192 / 中 320 / 高 640（默认中）。画布节点、素材库与应用网格的预览都按这一档取图。",
      "预览画质",
    );
    sec.appendChild(qRow);

    body.appendChild(sec);
  }

  /* ── 缩放和布局（等同 Windows 显示设置缩放，真源 = config.json 的 window.uiScale）── */
  {
    const sec = document.createElement("div");
    sec.className = "settings-sec";
    sec.id = "setScaleSec";
    const secTitle = document.createElement("div");
    secTitle.className = "settings-sec-title";
    secTitle.textContent = I18n.t("缩放和布局");
    sec.appendChild(secTitle);

    const presets =
      typeof UI_SCALE_PRESETS !== "undefined" && Array.isArray(UI_SCALE_PRESETS)
        ? UI_SCALE_PRESETS
        : [0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
    const curScale =
      typeof currentUiScaleValue === "function"
        ? currentUiScaleValue()
        : typeof normalizeUiScaleValue === "function"
          ? normalizeUiScaleValue(S.config && S.config.window && S.config.window.uiScale)
          : 1;

    const card = document.createElement("div");
    card.className = "ui-scale-card";

    const left = document.createElement("div");
    left.className = "ui-scale-left";
    const icon = document.createElement("span");
    icon.className = "ui-scale-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.innerHTML =
      '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
      '<path d="M3 8V5a2 2 0 0 1 2-2h3"/><path d="M16 3h3a2 2 0 0 1 2 2v3"/>' +
      '<path d="M21 16v3a2 2 0 0 1-2 2h-3"/><path d="M8 21H5a2 2 0 0 1-2-2v-3"/>' +
      '<rect x="7" y="10" width="7" height="7" rx="1.2"/></svg>';
    const meta = document.createElement("div");
    meta.className = "ui-scale-meta";
    const titleEl = document.createElement("div");
    titleEl.className = "ui-scale-title";
    titleEl.textContent = I18n.t("缩放");
    const descEl = document.createElement("div");
    descEl.className = "ui-scale-desc";
    descEl.textContent = I18n.t("更改文本、应用和其他项目的大小");
    meta.appendChild(titleEl);
    meta.appendChild(descEl);
    left.appendChild(icon);
    left.appendChild(meta);

    const ctrl = document.createElement("div");
    ctrl.className = "ui-scale-ctrl";
    const sel = document.createElement("select");
    sel.id = "setUiScaleSelect";
    sel.className = "ui-scale-select";
    const allOpts = presets.slice();
    if (!allOpts.includes(curScale)) {
      allOpts.push(curScale);
      allOpts.sort((a, b) => a - b);
    }
    for (const v of allOpts) {
      const opt = document.createElement("option");
      opt.value = String(v);
      opt.textContent = v === 1 ? I18n.t("100%（默认）") : Math.round(v * 100) + "%";
      if (v === curScale) opt.selected = true;
      sel.appendChild(opt);
    }

    const resetBtn = document.createElement("button");
    resetBtn.type = "button";
    resetBtn.id = "setUiScaleReset";
    resetBtn.className = "mini ui-scale-reset";
    resetBtn.textContent = I18n.t("重置");
    resetBtn.hidden = curScale === 1;

    const applyChoice = async (nextVal) => {
      try {
        if (typeof applyUiScale === "function") {
          await applyUiScale(nextVal, true);
        } else if (window.api && typeof window.api.uiSetScale === "function") {
          const r = await window.api.uiSetScale(nextVal);
          if (r && r.ok === false) throw new Error(r.error || I18n.t("设置界面缩放失败"));
          if (!S.config.window) S.config.window = {};
          S.config.window.uiScale = (r && r.scale) || Number(nextVal) || 1;
          resetBtn.hidden = S.config.window.uiScale === 1;
        }
        settingsStampSavedNow();
      } catch (err) {
        toast(I18n.t("设置界面缩放失败") + (err && err.message ? "：" + err.message : ""), "err");
      }
    };

    sel.onchange = () => {
      applyChoice(sel.value);
    };
    resetBtn.onclick = () => {
      sel.value = "1";
      applyChoice(1);
    };

    ctrl.appendChild(sel);
    ctrl.appendChild(resetBtn);
    card.appendChild(left);
    card.appendChild(ctrl);
    sec.appendChild(card);

    const hint = document.createElement("div");
    hint.className = "n-hint";
    hint.textContent = I18n.t("效果等同于 Windows 显示缩放，切换后立即生效；按 Ctrl+0 可随时恢复 100%");
    sec.appendChild(hint);

    body.appendChild(sec);
  }

  /* ── 窗口（关闭主窗口时怎么办）──
     真源 = config.json 的 window.closeAction，**主进程**在 close 拦截里读它
     （main.js 的 closeActionFromDisk / setCloseActionOnDisk）。第一次点 ✕ 会问一次并把
     选择记进去；这里就是它的修改入口（缺省 "ask" = 每次都问）。 */
  {
    const sec = document.createElement("div");
    sec.className = "settings-sec";
    const secTitle = document.createElement("div");
    secTitle.className = "settings-sec-title";
    secTitle.textContent = I18n.t("窗口");
    settingsTipBeside(
      secTitle,
      "点主窗口右上角 ✕ 时的行为。第一次会问一次并记住你的选择，之后直接按它执行；这里随时可以改。",
      "关闭窗口行为说明",
    );
    sec.appendChild(secTitle);

    const cRow = document.createElement("label");
    cRow.className = "n-field";
    cRow.appendChild(document.createTextNode(I18n.t("关闭主窗口时")));
    const cSel = document.createElement("select");
    for (const [v, label] of [
      ["ask", "每次询问"],
      ["minimize", "最小化到任务栏"],
      ["quit", "直接退出程序"],
    ]) {
      const o = document.createElement("option");
      o.value = v;
      o.textContent = I18n.t(label);
      cSel.appendChild(o);
    }
    const curClose = String((S.config.window && S.config.window.closeAction) || "");
    cSel.value =
      curClose === "minimize" || curClose === "quit" ? curClose : "ask";
    cSel.onchange = () => {
      if (!S.config) return;
      if (!S.config.window) S.config.window = {};
      S.config.window.closeAction =
        cSel.value === "minimize" || cSel.value === "quit" ? cSel.value : "ask";
      settingsSaved(0);
    };
    cRow.appendChild(cSel);
    settingsTipBeside(
      cRow,
      "最小化到任务栏：程序留在后台，正在跑的任务不受影响（托盘图标点回来）。直接退出程序：结束所有运行。",
      "关闭主窗口时",
    );
    sec.appendChild(cRow);

    body.appendChild(sec);
  }

  /* ── 错误与崩溃日志（自动保存，可导出提交给开发者）── */
  {
    const sec = document.createElement("div");
    sec.className = "settings-sec";
    const secTitle = document.createElement("div");
    secTitle.className = "settings-sec-title";
    secTitle.textContent = I18n.t("错误与崩溃日志");
    settingsTipBeside(
      secTitle,
      "应用内部错误与崩溃会自动写入本地诊断日志（不含 API Key）。导出后可发给开发者协助排查。",
      "错误与崩溃日志说明",
    );
    sec.appendChild(secTitle);

    const statusEl = document.createElement("div");
    statusEl.className = "n-field";
    statusEl.style.fontSize = "12px";
    statusEl.style.opacity = "0.9";
    statusEl.textContent = I18n.t("正在读取日志状态…");
    sec.appendChild(statusEl);

    const btnRow = document.createElement("div");
    btnRow.className = "n-field";
    btnRow.style.flexDirection = "row";
    btnRow.style.gap = "8px";
    btnRow.style.flexWrap = "wrap";

    const exportBtn = document.createElement("button");
    exportBtn.className = "mini";
    exportBtn.textContent = I18n.t("导出诊断日志…");
    exportBtn.title = I18n.t("打包环境信息与近期错误日志为 .txt，便于提交");

    const openLogsBtn = document.createElement("button");
    openLogsBtn.className = "mini";
    openLogsBtn.textContent = I18n.t("打开日志文件夹");
    openLogsBtn.title = I18n.t("在资源管理器中打开自动保存的日志目录");

    const refreshStatus = async () => {
      try {
        const st = await window.api.crashStatus();
        if (!st || !st.ok) {
          statusEl.textContent =
            I18n.t("无法读取：") + ((st && st.error) || I18n.t("未知错误"));
          return;
        }
        const bits = [];
        bits.push(I18n.t("日志目录：") + (st.logsDir || ""));
        if (st.errorBytes)
          bits.push(
            I18n.t("error.log：") +
              Math.max(1, Math.round(st.errorBytes / 1024)) +
              " KB" +
              (st.errorMtime ? " · " + st.errorMtime : ""),
          );
        else bits.push(I18n.t("尚无 error.log"));
        if (st.latestReport)
          bits.push(
            I18n.t("最近崩溃报告：") +
              st.latestReport.name +
              (st.latestReport.mtime ? " · " + st.latestReport.mtime : ""),
          );
        else bits.push(I18n.t("尚无崩溃报告"));
        if (st.reportCount)
          bits.push(I18n.t("已保存报告数：") + st.reportCount);
        statusEl.textContent = bits.join("\n");
        statusEl.style.whiteSpace = "pre-wrap";
      } catch (e) {
        statusEl.textContent =
          I18n.t("无法读取：") + (e.message || String(e));
      }
    };
    refreshStatus();

    exportBtn.onclick = async () => {
      exportBtn.disabled = true;
      try {
        const r = await window.api.crashExport();
        if (r && r.canceled) return;
        if (!r || !r.ok) {
          toast(
            I18n.t("导出失败：") + ((r && r.error) || I18n.t("未知错误")),
            "err",
          );
          return;
        }
        toast(I18n.t("诊断日志已导出，请将该文件发送给开发者"), "ok");
        await refreshStatus();
      } catch (e) {
        toast(I18n.t("导出失败：") + (e.message || String(e)), "err");
      } finally {
        exportBtn.disabled = false;
      }
    };

    openLogsBtn.onclick = async () => {
      const r = await window.api.crashOpenLogs();
      if (!r || !r.ok)
        toast(
          I18n.t("无法打开目录：") +
            ((r && r.error) || I18n.t("未知错误")),
          "err",
        );
    };

    btnRow.appendChild(exportBtn);
    btnRow.appendChild(openLogsBtn);
    sec.appendChild(btnRow);
    /* 很少用 → 沉到设置最下方（见函数末尾统一补挂） */
    tailSecs.logs = sec;
  }

  /* ── 智能能力（dsh）区块 ──
     默认模型 / Agent 预设两块已整体搬到设置最上方的「默认模型」小节
     （上下文压缩已从设置移除，改在会话侧设置）。这里只留与「模型选哪只」无关的智能能力
     设置：权限预设 / 自动执行下游 / 声音 / 工具负载 / 开发工具 / 工作步骤展示档位。
     子代理（委派）的界面已按需求整块移除（连同「默认模型已搬走」的指路提示与
     「交流语言（Agent 口味）」纯回显）：配置键 config.dsh.subagent 与运行期取值不变，
     仍由 dsh-agent-policy.js 的 policyFromConfig / normalizePolicy 读取
     （缺省 = 开 / 允许 fork / 允许后台 / 深度 1）。 */
  {
    const sec = document.createElement("div");
    sec.className = "settings-sec";
    const secTitle = document.createElement("div");
    secTitle.className = "settings-sec-title";
    secTitle.textContent = I18n.t("智能能力（DeepSeek Harness / dsh）");
    sec.appendChild(secTitle);

    /* 权限预设(dsh permission-presets:沙箱模式 + 审批策略,热重载生效) */
    const permRow = document.createElement("label");
    permRow.className = "n-field";
    permRow.appendChild(
      document.createTextNode(I18n.t("权限预设")),
    );
    const permSel = document.createElement("select");
    const PERM_OPTIONS = permissionPresetOptions();
    for (const [v, l] of PERM_OPTIONS) {
      const o = document.createElement("option");
      o.value = v;
      o.textContent = l;
      permSel.appendChild(o);
    }
    permSel.value = S.config.dsh.permissionPreset || "mtnode-unattended";
    /* 即时生效：走顶栏「审批与权限」同一真源 setPermissionPreset（写盘 + 回刷 + 提示），
       下一轮智能运行即按新档位放行 */
    permSel.onchange = () => {
      setPermissionPreset(permSel.value);
      settingsStampSavedNow();
    };
    permRow.appendChild(permSel);
    sec.appendChild(permRow);
    dshEls.permissionPreset = permSel;

    /* 防失控开关：节点跑完是否自动接力下游（默认关；连跑请用控制节点 ▶） */
    const cascRow = document.createElement("label");
    cascRow.className = "n-field";
    cascRow.style.flexDirection = "row";
    cascRow.style.alignItems = "center";
    const cascCb = document.createElement("input");
    cascCb.type = "checkbox";
    try {
      cascCb.checked = localStorage.getItem("mtnode.autoRunDownstream") === "1";
    } catch {
      cascCb.checked = false;
    }
    cascCb.onchange = () => setAutoRunDownstream(cascCb.checked);
    cascRow.appendChild(cascCb);
    cascRow.appendChild(document.createTextNode(I18n.t("节点完成后自动执行下游")));
    /* 括注（默认关、连跑用控制节点）挂勾选项文字本身：悬停即出 */
    settingsTipBeside(
      cascRow,
      "节点完成后自动执行下游（默认关：连跑请用控制节点 ▶）",
      "自动执行下游说明",
    );
    sec.appendChild(cascRow);

    /* 完成音效（本次需求：只剩一把音色、一档音量）:
       只有一种声音 —— 任何一件任务跑完（含最后一件，也就是「全部完成」）都响同一声
       短促的「叮咚」（E5→A5，0.42 秒）。原来「所有任务都完成 → 同一把音色 ×1.5 音量
       再响一声」那一档已整体删除（与「全局三音上行 / 总时长超 5 分钟」的长任务音效
       一样下线了）。
       共用这个开关与下面的音量滑杆；自定义音频文件也用它（设了就用用户选的音，
       留空用内置音）。 */
    const sndRow = document.createElement("label");
    sndRow.className = "n-field";
    sndRow.style.flexDirection = "row";
    sndRow.style.alignItems = "center";
    const sndCb = document.createElement("input");
    sndCb.type = "checkbox";
    sndCb.checked = S.config.dsh.doneSound !== false;
    /* 即时生效：勾 / 取消立刻写盘，下一次任务收尾就按新档位响或不响 */
    sndCb.onchange = () => {
      S.config.dsh.doneSound = !!sndCb.checked;
      settingsSaved(0);
    };
    sndRow.appendChild(sndCb);
    sndRow.appendChild(document.createTextNode(I18n.t("任务完成音效")));
    /* 括注（什么时候响、响几声）挂勾选项文字本身：悬停即出 */
    settingsTipBeside(
      sndRow,
      "任务完成音效（任何一件任务跑完 → 一声短促的「叮咚」；全部完成也是同一声，不再额外响一次）",
      "完成音效说明",
    );
    sec.appendChild(sndRow);
    dshEls.doneSound = sndCb;
    /* 任务完成弹窗（本次需求）：应用不在前台（最小化 / 已收托盘 / 被别的窗口盖住）时，
       任务跑完会弹 Windows 系统通知 + 右下角完成卡片。这个开关只管弹窗，不影响上面的
       音效（两件事分开控制，见 renderer/app-notify.js）；默认开，不写配置就是开。 */
    const popRow = document.createElement("label");
    popRow.className = "n-field";
    popRow.style.flexDirection = "row";
    popRow.style.alignItems = "center";
    const popCb = document.createElement("input");
    popCb.type = "checkbox";
    popCb.checked = S.config.dsh.donePopup !== false;
    /* 即时生效：勾 / 取消立刻写盘，下一次任务收尾就按新档位弹或不弹 */
    popCb.onchange = () => {
      S.config.dsh.donePopup = !!popCb.checked;
      settingsSaved(0);
    };
    popRow.appendChild(popCb);
    popRow.appendChild(document.createTextNode(I18n.t("任务完成弹窗")));
    settingsTipBeside(
      popRow,
      "任务完成弹窗（应用不在前台时 → 系统通知 + 右下角完成卡片；多件同时完成合成一条「N 项任务已完成」）",
      "完成弹窗说明",
    );
    sec.appendChild(popRow);
    dshEls.donePopup = popCb;
    /* 完成音效音量（本次需求）：滑杆只调这一档响度 —— 任务完成与「全部完成」同一把尺，
        没有「收尾那一声再乘 1.5」的档；自定义音频文件同理（<audio> 音量固定 0.5）。
        拖动时轻轻试听一声音量实况；即时写盘，无保存按钮。 */
    const sndVolRow = document.createElement("div");
    sndVolRow.className = "dsh-btn-row";
    const sndVol = document.createElement("input");
    sndVol.type = "range";
    sndVol.min = "0";
    sndVol.max = "100";
    sndVol.step = "5";
    /* 滑杆初值：与 app-db.js 的 doneSoundVolumePct 同一口径就地算一遍（设置面板要能在
       最小 DOM 影子 / 单测沙箱里独立跑，不依赖运行时全局函数） */
    const doneVolNow = (function () {
      const n = Number(S.config.dsh.doneSoundVolume);
      if (!isFinite(n) || n <= 0) return n === 0 ? 0 : 35;
      return Math.max(0, Math.min(100, n));
    })();
    sndVol.value = String(doneVolNow);
    sndVol.style.flex = "1";
    /* 音量口径（只有这一档 / 0 = 静音）挂在右侧百分比读数上：悬停「35%」即出，不再有「?」，
       原生 title 也不挂（两套提示会打架） */
    const sndVolLabel = document.createElement("span");
    sndVolLabel.style.minWidth = "42px";
    sndVolLabel.style.textAlign = "right";
    sndVolLabel.textContent = sndVol.value + "%";
    settingsTip(
      sndVolLabel,
      "完成音效音量（只有一个音量档；0 = 静音）",
      "完成音效音量说明",
    );
    /* 拖动时逐格试听会叠成一串：只在最后一格（180ms 静默）与松手各响一次 */
    let volPreviewTimer = null;
    const volPreview = () => {
      if (volPreviewTimer) clearTimeout(volPreviewTimer);
      volPreviewTimer = setTimeout(() => {
        volPreviewTimer = null;
        try {
          previewDoneSoundVolume();
        } catch (_) {}
      }, 180);
    };
    sndVol.oninput = () => {
      S.config.dsh.doneSoundVolume = Number(sndVol.value) || 0;
      sndVolLabel.textContent = sndVol.value + "%";
      volPreview();
    };
    /* 松手即落盘（拖动中的 oninput 只改内存值，避免每格一次写盘） */
    sndVol.onchange = () => {
      S.config.dsh.doneSoundVolume = Number(sndVol.value) || 0;
      settingsSaved(0);
      volPreview();
    };
    sndVolRow.appendChild(sndVol);
    sndVolRow.appendChild(sndVolLabel);
    sec.appendChild(sndVolRow);
    dshEls.doneSoundVolume = sndVol;
    const sndFileRow = document.createElement("div");
    sndFileRow.className = "dsh-btn-row";
    const sndFile = document.createElement("input");
    sndFile.type = "text";
    sndFile.value = S.config.dsh.doneSoundFile || "";
    sndFile.style.flex = "1";
    sndFile.readOnly = true;
    /* 音效文件路径：选完 / 清除就立刻写回 S.config 并落盘（本窗不再有「保存」按钮） */
    const setSoundFile = (el, key) => {
      S.config.dsh[key] = String(el.value || "").trim();
      settingsSaved(0);
    };
    const sndPick = document.createElement("button");
    sndPick.className = "mini";
    sndPick.textContent = I18n.t("替换…");
    sndPick.onclick = async () => {
      const r = await window.api.fileOpenDialog({
        title: I18n.t("选择完成音效"),
        filters: [{ name: I18n.t("音频"), extensions: ["mp3", "wav", "ogg", "m4a"] }],
      });
      if (r && r.path) {
        sndFile.value = r.path;
        setSoundFile(sndFile, "doneSoundFile");
      }
    };
    const sndPlay = document.createElement("button");
    sndPlay.className = "mini";
    sndPlay.textContent = I18n.t("试听");
    /* 试听就是任务跑完那一刻真实的那一声（没有「收尾更响」的另一档） */
    sndPlay.onclick = () =>
      previewDoneSound(
        sndFile.value.trim() || (S.config.dsh && S.config.dsh.doneSoundFile) || "",
      );
    const sndClear = document.createElement("button");
    sndClear.className = "mini";
    sndClear.textContent = I18n.t("清除");
    sndClear.onclick = () => { sndFile.value = ""; setSoundFile(sndFile, "doneSoundFile"); };
    sndFileRow.appendChild(sndFile);
    sndFileRow.appendChild(sndPick);
    sndFileRow.appendChild(sndPlay);
    sndFileRow.appendChild(sndClear);
    sec.appendChild(sndFileRow);
    dshEls.doneSoundFile = sndFile;

    /* 提问/审批提示音:模型请求等待回应时短促提示;可替换音频文件并试听 */
    const askRow = document.createElement("label");
    askRow.className = "n-field";
    askRow.style.flexDirection = "row";
    askRow.style.alignItems = "center";
    const askCb = document.createElement("input");
    askCb.type = "checkbox";
    askCb.checked = S.config.dsh.askSound !== false;
    /* 即时生效：勾 / 取消立刻写盘，下一次模型等待回应就按新档位提示 */
    askCb.onchange = () => {
      S.config.dsh.askSound = !!askCb.checked;
      settingsSaved(0);
    };
    askRow.appendChild(askCb);
    askRow.appendChild(document.createTextNode(I18n.t("提问/审批提示音")));
    settingsTipBeside(
      askRow,
      "提问/审批提示音（模型等待你回应时弹出并提示）",
      "提问提示音说明",
    );
    sec.appendChild(askRow);
    dshEls.askSound = askCb;
    const askFileRow = document.createElement("div");
    askFileRow.className = "dsh-btn-row";
    const askFile = document.createElement("input");
    askFile.type = "text";
    askFile.value = S.config.dsh.askSoundFile || "";
    askFile.style.flex = "1";
    askFile.readOnly = true;
    const askPick = document.createElement("button");
    askPick.className = "mini";
    askPick.textContent = I18n.t("替换…");
    askPick.onclick = async () => {
      const r = await window.api.fileOpenDialog({
        title: I18n.t("选择提示音"),
        filters: [{ name: I18n.t("音频"), extensions: ["mp3", "wav", "ogg", "m4a"] }],
      });
      if (r && r.path) {
        askFile.value = r.path;
        setSoundFile(askFile, "askSoundFile");
      }
    };
    const askPlay = document.createElement("button");
    askPlay.className = "mini";
    askPlay.textContent = I18n.t("试听");
    askPlay.onclick = () => {
      if (!playDoneSoundFile(askFile.value.trim() || (S.config.dsh && S.config.dsh.askSoundFile) || "")) builtinIxBeep();
    };
    const askClear = document.createElement("button");
    askClear.className = "mini";
    askClear.textContent = I18n.t("清除");
    askClear.onclick = () => {
      askFile.value = "";
      setSoundFile(askFile, "askSoundFile");
    };
    askFileRow.appendChild(askFile);
    askFileRow.appendChild(askPick);
    askFileRow.appendChild(askPlay);
    askFileRow.appendChild(askClear);
    sec.appendChild(askFileRow);
    dshEls.askSoundFile = askFile;

    /* 精简工具负载：本轮运行时干脆不注册「这次用不上」的可选工具（mtnode_app /
       mtnode_vision），每一次模型调用都少重发约 4.7K 字符的工具定义。默认关 =
       行为与此前逐字一致。画布智能节点不整档裁画布工具（它要读组内节点正文、
       按用户要求建节点 / 连线），只点名藏掉 mtnode_app，与本开关无关。
       实测口径与取舍见 docs/codex-agent-benchmark.md「本轮落地：Token 开销」。 */
    const leanRow = document.createElement("label");
    leanRow.className = "n-field";
    leanRow.style.flexDirection = "row";
    leanRow.style.alignItems = "center";
    const leanCb = document.createElement("input");
    leanCb.type = "checkbox";
    leanCb.checked = S.config.dsh.leanToolPayload === true;
    leanRow.appendChild(leanCb);
    leanRow.appendChild(document.createTextNode(I18n.t("精简工具负载")));
    /* 括注（省什么、何时生效）挂勾选项文字本身：悬停即出 */
    settingsTipBeside(
      leanRow,
      "精简工具负载（不注册「应用操作 / 识图子代理」等可选工具，每步少发约 4.7K 字符；下一轮运行生效）",
      "精简工具负载说明",
    );
    sec.appendChild(leanRow);
    dshEls.leanToolPayload = leanCb;

    /* 开发者工具（默认开）：会话右栏的「运行轨迹」View（轨迹列表 + 工具调用可展开详情）
       与后续的 Inspect / CDP 面板。关掉 = 这些入口整体不出现，两个窗格回到只有对话的
       形态（不影响已有会话数据与运行）。消费方：renderer/app-trajectory.js 的 devOn()。 */
    const devRow = document.createElement("label");
    devRow.className = "n-field";
    devRow.style.flexDirection = "row";
    devRow.style.alignItems = "center";
    const devCb = document.createElement("input");
    devCb.type = "checkbox";
    devCb.checked = S.config.dsh.developerTools !== false;
    /* 即时生效：勾 / 取消立刻写盘，切回会话即可看到入口出现 / 消失 */
    devCb.onchange = () => {
      S.config.dsh.developerTools = !!devCb.checked;
      settingsSaved(0);
      try {
        if (window.MTNodeTrajectory && typeof window.MTNodeTrajectory.sync === "function") {
          window.MTNodeTrajectory.sync();
        }
      } catch {
        /* 面板还没建也不影响设置本身 */
      }
    };
    devRow.appendChild(devCb);
    devRow.appendChild(document.createTextNode(I18n.t("开发者工具")));
    settingsTipBeside(
      devRow,
      "开发者工具（会话右栏「运行轨迹」视图：逐步看思考 / 正文 / 工具调用，工具调用可展开详情）",
      "开发者工具说明",
    );
    sec.appendChild(devRow);
    dshEls.developerTools = devCb;

    /* 工作步骤展示（对齐上游 ChatPresentationPolicy 的四档）：**新会话的默认档位** ——
       简洁 / 标准 / 详细 / 完全展开。逐会话不再切档，而是在输入区「模式」菜单里用
       本次需求新收回来的「显示思考」开关单独隐藏 / 显示思考（存 st.showThink，
       布尔覆盖 showThink 那一位；档位本身仍决定思考与工具卡的默认展开口径）。
       本轮需求：**过程行折叠已撤掉** —— 工具与上下文注入段一律按时间线内联显示，
       四档只在「思考显不显示 / 思考与工具卡默认展不展开」上分档。
       消费方：renderer/app-assist.js 的 dshPolicyOfView / dshTranscriptViewGlobal。 */
    const tvRow = document.createElement("label");
    tvRow.className = "n-field";
    tvRow.style.flexDirection = "row";
    tvRow.style.alignItems = "center";
    tvRow.style.gap = "6px";
    const tvSel = document.createElement("select");
    for (const v of DSH_TRANSCRIPT_VIEWS) {
      const op = document.createElement("option");
      op.value = v;
      op.textContent = dshTranscriptViewLabel(v);
      if (v === dshTranscriptViewGlobal()) op.selected = true;
      tvSel.appendChild(op);
    }
    /* 即时生效：改完落盘，会话视图按新档位重绘（当下打开的那条会话若没单独覆盖就跟它走） */
    tvSel.onchange = () => {
      S.config.dsh.transcriptView = dshTranscriptViewNorm(tvSel.value) || DSH_TRANSCRIPT_DEFAULT;
      settingsSaved(0);
      try {
        if (typeof renderAgentSession === "function") renderAgentSession();
      } catch {
        /* 会话窗还没建也不影响设置本身 */
      }
    };
    tvRow.appendChild(tvSel);
    tvRow.appendChild(document.createTextNode(I18n.t("工作步骤展示")));
    settingsTipBeside(
      tvRow,
      "工作步骤展示（新会话默认档位：简洁 = 不显示思考 / 标准 / 详细 / 完全展开 = 思考与工具卡都默认摊开；工具调用一律按时间线内联、不收纳；每会话还可在输入区「模式」菜单里用「显示思考」开关单独隐藏 / 显示思考）",
      "工作步骤展示说明",
    );
    sec.appendChild(tvRow);
    dshEls.transcriptView = tvSel;
    /* 即时生效：开关只影响「下一次运行注册哪些工具」，改完立刻落盘即可 */
    leanCb.onchange = () => {
      S.config.dsh.leanToolPayload = !!leanCb.checked;
      settingsSaved(0);
    };

    /* ── 扩展能力（DSH 插件 / 技能 Skills / MCP 服务器）：设置里只留一个整合界面，
       真正的清单与增删改全部收进「管理」对话框（样式统一沿用 DSH 插件那套卡片）。── */
    const extTitle = document.createElement("div");
    extTitle.className = "settings-sec-title settings-sec-title-row";
    extTitle.style.marginTop = "8px";
    const extTitleSpan = document.createElement("span");
    extTitleSpan.textContent = I18n.t(
      "扩展能力（DSH 插件 · 技能 Skills · MCP 服务器）",
    );
    extTitle.appendChild(extTitleSpan);
    const extTitleBtns = document.createElement("div");
    extTitleBtns.className = "dsh-btn-row";
    const extBrowseBtn = document.createElement("button");
    extBrowseBtn.className = "mini";
    extBrowseBtn.textContent = I18n.t("🌐 在线浏览");
    extBrowseBtn.title = I18n.t(
      "在线浏览:线上目录(插件 / 技能 / MCP),可安装与卸载",
    );
    extBrowseBtn.onclick = () => {
      closeExtManagerDialog();
      openStoreDialog();
    };
    extTitleBtns.appendChild(extBrowseBtn);
    extTitle.appendChild(extTitleBtns);
    sec.appendChild(extTitle);

    const extHintRow = document.createElement("div");
    extHintRow.className = "dsh-plugin-manage-row";
    const extHint = document.createElement("div");
    extHint.className = "dsh-plugin-empty";
    extHint.textContent = I18n.t("（读取中…）");
    const extManage = document.createElement("button");
    extManage.className = "mini primary";
    extManage.textContent = I18n.t("管理…");
    extManage.onclick = () => openExtManagerDialog("dsh");
    extHintRow.appendChild(extHint);
    extHintRow.appendChild(extManage);
    sec.appendChild(extHintRow);
    EXT_UI.hintEl = extHint;
    refreshExtInventory();

    body.appendChild(sec);
  }

  /* ── 内置能力（Agent 指示 · 内置技能）：统一管理全应用注入给模型的固定提示词与内置
     SKILL.md —— 可改、可恢复默认、可与默认比差异；作者账号（ms2308）在开发态还能把改动
     覆盖到源码路径（= 覆盖随包默认）。整块由 renderer/app-builtin.js 自包含提供
     （window.BuiltinCap.settingsSection / open），这里只负责放进设置正文。 */
  {
    try {
      if (typeof window !== "undefined" && window.BuiltinCap && typeof window.BuiltinCap.settingsSection === "function") {
        const builtinSec = window.BuiltinCap.settingsSection();
        if (builtinSec) body.appendChild(builtinSec);
      }
    } catch (err) {
      console.warn("[settings] 内置能力小节挂载失败：", err);
    }
  }

  /* ── 语音输入（全局）：状态栏最左那枚话筒的行为设置 ──
     整块由 renderer/app-voice.js 自包含提供（window.VoiceInput.settingsSection），
     设置项与按钮右键快捷菜单共用同一份配置（S.config.voice），这里只负责放进设置正文。
     缺模块（老 preload / 未加载）时整块不出现，不报错。 */
  {
    try {
      if (typeof window !== "undefined" && window.VoiceInput && typeof window.VoiceInput.settingsSection === "function") {
        const voiceSec = window.VoiceInput.settingsSection();
        if (voiceSec) body.appendChild(voiceSec);
      }
    } catch (err) {
      console.warn("[settings] 语音输入小节挂载失败：", err);
    }
  }

  /* 很少用的小节沉底：配置数据目录 → 画布备份 → 网络 → 错误与崩溃日志 */
  for (const k of tailOrder) {
    if (tailSecs[k]) body.appendChild(tailSecs[k]);
  }

  /* ── 界面语言（从顶栏移至设置倒数第二项，手动更新之前）── */
  {
    const sec = document.createElement("div");
    sec.className = "settings-sec";
    sec.id = "setLocaleSec";
    const secTitle = document.createElement("div");
    secTitle.className = "settings-sec-title";
    secTitle.textContent = I18n.t("界面语言");
    sec.appendChild(secTitle);

    const f = document.createElement("label");
    f.className = "n-field";
    const sel = document.createElement("select");
    sel.id = "setLocaleSelect";
    const curLoc =
      (typeof I18n !== "undefined" && typeof I18n.getLocale === "function"
        ? I18n.getLocale()
        : (S.config && S.config.locale)) === "en"
        ? "en"
        : "zh";
    [
      ["zh", "简体中文"],
      ["en", "English"],
    ].forEach(([val, label]) => {
      const opt = document.createElement("option");
      opt.value = val;
      opt.textContent = label;
      if (curLoc === val) opt.selected = true;
      sel.appendChild(opt);
    });
    sel.onchange = () => {
      const next = sel.value === "en" ? "en" : "zh";
      if (typeof applyLocale === "function") applyLocale(next, true);
    };
    f.appendChild(sel);
    sec.appendChild(f);

    const hint = document.createElement("div");
    hint.className = "n-hint";
    hint.textContent = I18n.t("智能会话与节点的回复语言会跟随此设置");
    sec.appendChild(hint);

    body.appendChild(sec);
  }

  /* ── 手动更新（设置最底部，整页最后一项）──
     正常更新只在线上版本号比本机新时才可用；极小更新 / 测试包常常是同一个版本号，
     版本比较这一步会把它们整条挡掉。这里给一条手动通道：不比对版本号，直接用当前
     更新源里那份包重装一遍 —— 下载（差分包）→ 自动安装（默认弹出安装向导，用户能看见
     进度；主进程静默回退时才是后台装）→ 装完自动重开，
     与正常更新完全同一条链（主进程 updater.js 的 update:reinstallSame）。 */
  {
    /* 文案分档：本次安装是否弹出可见的安装向导（installWizard）。与 app-boot.js 的更新
       进度条共用同一份判断（window.isUpdateInstallWizard）；取不到按常态（向导）算。
       静默回退时一个「向导」字都不许提，否则就是骗人。 */
    const updateWizardOn = (res) => {
      if (res && typeof res.installWizard === "boolean") return res.installWizard;
      try {
        if (typeof window.isUpdateInstallWizard === "function")
          return !!window.isUpdateInstallWizard();
      } catch (e) {}
      return true;
    };
    const sec = document.createElement("div");
    sec.className = "settings-sec";
    const secTitle = document.createElement("div");
    secTitle.className = "settings-sec-title";
    secTitle.textContent = I18n.t("手动更新（同版本号重装）");
    settingsTipBeside(
      secTitle,
      updateWizardOn(null)
        ? I18n.t("普通更新只在线上版本号更高时才可用。这里不比对版本号：直接用更新源里那份安装包重装一遍，适合极小更新与测试。下载过程与正常更新完全一致，装的时候会弹出安装向导、窗口里显示进度，装完自动重新打开应用。")
        : I18n.t("普通更新只在线上版本号更高时才可用。这里不比对版本号：直接用更新源里那份安装包重装一遍，适合极小更新与测试。下载与静默安装过程与正常更新完全一致，安装时应用会短暂重启。"),
      "手动更新说明",
    );
    sec.appendChild(secTitle);

    const verEl = document.createElement("div");
    verEl.className = "n-field";
    verEl.style.fontSize = "12px";
    verEl.style.opacity = "0.9";
    verEl.textContent = I18n.t("当前版本：v") + (S.appVersion || "");
    sec.appendChild(verEl);

    const btnRow = document.createElement("div");
    btnRow.className = "n-field";
    btnRow.style.flexDirection = "row";
    btnRow.style.gap = "8px";
    btnRow.style.flexWrap = "wrap";

    const reBtn = document.createElement("button");
    reBtn.className = "mini";
    reBtn.textContent = I18n.t("立即手动更新（重装更新源那份包）");
    reBtn.title = I18n.t(
      "不比对版本号，直接用更新源里那份包重装一次（极小更新与测试用）",
    );    reBtn.onclick = async () => {
      if (!window.api || !window.api.updateReinstallSame) {
        toast(I18n.t("当前版本不支持手动更新"), "err");
        return;
      }
      const ver = S.appVersion || "";
      const wizardOn = updateWizardOn(null);
      const yes = await confirmDialog(
        I18n.t("确定手动更新？") +
          "\n" +
          I18n.t(
            "将不比对版本号，直接用更新源里那份安装包重装一次（可能是同一个版本号 v",
          ) +
          ver +
          (wizardOn
            ? I18n.t(
                "）。下载完成后点击「重启并更新」即可直接启动安装程序（自动跳页仅显示进度，装完自动重新打开）；期间请先保存当前工作。",
              )
            : I18n.t(
                "）。下载完成后点击「重启并更新」将直接安装并自动重新打开应用；期间请先保存当前工作。",
              )),
        { title: I18n.t("手动更新"), okText: I18n.t("开始更新") },
      );
      if (!yes) return;
      reBtn.disabled = true;
      const old = reBtn.textContent;
      reBtn.textContent = I18n.t("正在检查并下载…");
      try {
        const r = await window.api.updateReinstallSame();
        if (r && r.store) {
          toast(
            I18n.t(
              "Microsoft Store（MSIX）版不支持应用内更新，请在 Microsoft Store 中获取更新",
            ),
            "ok",
          );
          return;
        }
        if (r && r.ok === false) {
          toast(I18n.t("更新失败：") + (r.error || I18n.t("未知错误")), "err");
          return;
        }
        if (r && r.downloading) {
          toast(I18n.t("开始下载更新（差分包）…"), "ok");
          return;
        }
        if (r && r.readyToRestart) {
          /* 下载完就停住（主进程不自动装）：这里只说「点「重启并更新」才会安装」 */
          toast(I18n.t("更新已下载完毕：点「重启并更新」才会安装（不会自动装）"), "ok");
          return;
        }
        toast(
          updateWizardOn(r)
            ? I18n.t("已开始手动更新：下载完会弹出安装向导，装完自动重新打开")
            : I18n.t("已开始手动更新，将后台静默安装"),
          "ok",
        );
      } catch (e) {
        toast(I18n.t("更新失败：") + ((e && e.message) || String(e)), "err");
      } finally {
        reBtn.disabled = false;
        reBtn.textContent = old;
      }
    };
    btnRow.appendChild(reBtn);
    sec.appendChild(btnRow);
    /* 手动更新是偶尔用一次的入口：放在设置整页最底部（其余沉底小节之后） */
    body.appendChild(sec);
  }

  dshEls.collect = () => ({
    /* 提供商 / 模型 / 思考强度 = 设置最上方那块「默认模型」（本次需求）。
       格子里拿不到值（无可用服务商 / 老窗没挂上那块）时保留现值，绝不用空串覆盖用户已存的选择。 */
    provider: dshEls.provider
      ? String(dshEls.provider.value || "").trim() ||
        String((S.config.dsh && S.config.dsh.provider) || "")
      : String((S.config.dsh && S.config.dsh.provider) || ""),
    model: dshEls.model
      ? dshEls.model.value.trim() ||
        String((S.config.dsh && S.config.dsh.model) || "")
      : String((S.config.dsh && S.config.dsh.model) || ""),
    effort: dshEls.effort
      ? normalizeAgentEffort(dshEls.effort.value)
      : dshDefaultEffortValue(),
    preset: dshEls.preset
      ? dshEls.preset.value
      : String((S.config.dsh && S.config.dsh.preset) || AGENT_PRESET_DEFAULT),
    chatEnter: enterSelEl ? enterSelEl.value : "send",
    /* 运行中发送行为（本次需求）：以下拉那一刻为准；那个框不在场（老窗）时保留现值，
       缺省 'ask' = 每次询问。归一口径与 openSettingsBody 里同一个 busySendNorm。 */
    busySend: busySelEl
      ? busySendNorm(busySelEl.value)
      : busySendNorm(S.config.dsh && S.config.dsh.busySend),
    permissionPreset: dshEls.permissionPreset.value,
    doneSound: dshEls.doneSound.checked,
    doneSoundFile: dshEls.doneSoundFile ? dshEls.doneSoundFile.value.trim() : (S.config.dsh && S.config.dsh.doneSoundFile) || "",
    /* 完成音效音量（本次需求）：以滑杆那一刻为准；滑杆不在场（老窗）时保留现值 */
    doneSoundVolume: dshEls.doneSoundVolume
      ? Number(dshEls.doneSoundVolume.value) || 0
      : (function () {
          const n = Number(S.config.dsh && S.config.dsh.doneSoundVolume);
          if (!isFinite(n) || n <= 0) return n === 0 ? 0 : 35;
          return Math.max(0, Math.min(100, n));
        })(),
    askSound: dshEls.askSound ? dshEls.askSound.checked : (S.config.dsh && S.config.dsh.askSound) !== false,
    askSoundFile: dshEls.askSoundFile ? dshEls.askSoundFile.value.trim() : (S.config.dsh && S.config.dsh.askSoundFile) || "",
    leanToolPayload: dshEls.leanToolPayload
      ? !!dshEls.leanToolPayload.checked
      : !!(S.config.dsh && S.config.dsh.leanToolPayload),
    /* 开发者工具（默认开）：关窗那一刻以勾选框为准；勾选框不在场（老窗）时保留现值 */
    developerTools: dshEls.developerTools
      ? !!dshEls.developerTools.checked
      : (S.config.dsh && S.config.dsh.developerTools) !== false,
    /* 工作步骤展示档位（本次需求）：以选择框那一刻为准；选择框不在场（老窗）时保留现值 */
    transcriptView: dshEls.transcriptView
      ? dshTranscriptViewNorm(dshEls.transcriptView.value) || DSH_TRANSCRIPT_DEFAULT
      : dshTranscriptViewGlobal(),
    theme: (S.config && S.config.theme) || (S.config.dsh && S.config.dsh.theme) || "skeuo-dark",
  });

  /* 提供商配置（模型服务）已挪到函数开头（设置项最前面），这里不再重复渲染 */

  const foot = $("#ovFoot");
  /* ── 本窗没有「保存并关闭」：上面每一项都即时生效，这里只剩最后一次收口 + 关窗 ──
     收口只做两件平时不适合做的事：① 服务商字段去首尾空白并丢掉空名项（平时打字
     中途清空名称不该让整格服务商凭空消失）；② 把 dsh 各字段与默认档合并一遍，
     保证老存档里缺的键在写盘后补齐。 */
  const finalizeSettings = () => {
    for (const p of S.config.providers) {
      p.name = String(p.name || "").trim();
      p.baseUrl = String(p.baseUrl || "").trim();
      p.apiKey = String(p.apiKey || "").trim();
      if (Array.isArray(p.models)) {
        p.models = p.models.map((m) => String(m || "").trim()).filter(Boolean);
      } else {
        p.models = String(p.models || "")
          .split(",")
          .map((m) => m.trim())
          .filter(Boolean);
      }
    }
    S.config.providers = S.config.providers.filter((p) => p.name);
    S.config.dsh = Object.assign(
      {
        enabled: true,
        nodePath: "",
        /* 设置最上方那块「默认模型」：provider / model / effort（本次需求） */
        provider: "",
        model: "",
        effort: "high",
        preset: AGENT_PRESET_DEFAULT,
        chatEnter: "send",
        /* 运行中发送行为：缺省 'ask' = 每次询问（老 config.json 没这枚键就落到这里，
           行为与改动前一致：忙时发送先问一句「排队 or 插话」） */
        busySend: "ask",
        permissionPreset: "mtnode-unattended",
        doneSound: true,
        doneSoundVolume: 35,
        askSound: true,
        developerTools: true,
        transcriptView: "standard",
        theme: "skeuo-dark",
      },
      S.config.dsh || {},
      dshEls.collect(),
    );
    /* 空名服务商可能在关窗这一刻才被丢掉：把网格里显的回刷成真实列表 */
    repaintSettingsProvTiles();
  };
  const closeBtn = document.createElement("button");
  closeBtn.className = "mini primary";
  closeBtn.textContent = I18n.t("关闭");
  closeBtn.title = I18n.t("改动已即时生效，关窗前自动补一次写盘");
  closeBtn.onclick = async () => {
    finalizeSettings();
    settingsSaveStampEl = null; // 状态行随窗作废
    await settingsSaveNow();
    closeOverlay();
    /* 关窗之后再重绘（与旧「保存设置」同一顺序）：画布上的全局端口 / 网格间距 /
       节点「?」按钮 / 顶栏档位字样一律以最终值为准刷一遍 */
    renderCanvas();
    renderStatus();
    paintApprovalsBtn();
  };
  const storageBtn = document.createElement("button");
  storageBtn.className = "mini";
  storageBtn.textContent = I18n.t("打开存档位置");
  storageBtn.title = I18n.t("打开画布保存的文件夹");
  storageBtn.onclick = async () => {
    const r = await window.api.storageOpen();
    if (!r || !r.ok)
      toast(
        I18n.t("无法打开存档位置：") + (r && r.error ? r.error : I18n.t("未知错误")),
        "err",
      );
  };
  const helpBtn = document.createElement("button");
  helpBtn.className = "mini";
  helpBtn.textContent = I18n.t("查看说明");
  helpBtn.title = I18n.t("打开使用说明");
  helpBtn.onclick = openHelp;
  /* 底部状态行：告诉用户「这一页不需要保存」，并在每次写盘后回显时间戳 */
  const stamp = document.createElement("span");
  stamp.className = "settings-save-stamp";
  stamp.textContent = I18n.t("改动即时生效");
  settingsSaveStampEl = stamp;
  foot.appendChild(storageBtn);
  foot.appendChild(helpBtn);
  const spacer = document.createElement("span");
  spacer.style.flex = "1";
  foot.appendChild(spacer);
  foot.appendChild(stamp);
  foot.appendChild(closeBtn);

  /* 请求过的落点（顶栏红色警示 → 「配置数据目录」；顶栏「性能」面板 → 「存储占用与清理」）：
     整页挂完后再滚，只消费一次。小节是沉底的，不滚的话用户进来只看到最上面的提供商配置。 */
  const focusId =
    settingsFocusSection === "data"
      ? "setDataRootSec"
      : settingsFocusSection === "storage"
        ? "setStorageSec"
        : settingsFocusSection === "proxy" || settingsFocusSection === "setProxyBox"
          ? "setProxyBox"
          : "";
  if (focusId) {
    settingsFocusSection = "";
    const tgt = $("#" + focusId);
    if (tgt) {
      try {
        tgt.scrollIntoView({ block: "center", behavior: "auto" });
      } catch (_) {
        try { tgt.scrollIntoView(); } catch (_) {}
      }
    }
  } else if (settingsFocusSection) {
    settingsFocusSection = "";
  }
}

/* 内置视频服务商预设（千问 HappyWan · MAGI-2 国内）：
   同时供「设置 · 视频模型」预设条与「添加服务商 · 服务商目录」使用（离线可用）。
   HappyWan 的接口地址由内置通道给出（按量付费 / Token Plan / 百炼公网），不再要求用户手填。 */

/* 千问 HappyWan 的官方通道（与 video-api.js 的 HAPPYWAN_CHANNELS 同一份口径，
   test/smoke-video-api.js 会比对两份，改一处必须改另一处）：
   两种计费通道二选一即可，协议完全一样，只有主机名不同；「自定义」留给代理 / 自建网关。
   /compatible-mode/v1 是 OpenAI 兼容入口，**不代理** services/aigc/*，填它建单必 404。 */
const HAPPYWAN_CHANNELS = [
  {
    id: "metered",
    name: "千问 · 按量付费",
    host: "maas.qianwenaiapi.com",
    baseUrl: "https://maas.qianwenaiapi.com/api/v1",
  },
  {
    id: "token-plan",
    name: "千问 · Token Plan",
    host: "token-plan.maas.qianwenaiapi.com",
    baseUrl: "https://token-plan.maas.qianwenaiapi.com/api/v1",
  },
  {
    id: "dashscope",
    name: "阿里云百炼 · 公网",
    host: "dashscope.aliyuncs.com",
    baseUrl: "https://dashscope.aliyuncs.com/api/v1",
  },
];
const HAPPYWAN_CHANNEL_CUSTOM = "custom";
const HAPPYWAN_DEFAULT_CHANNEL = "metered";
const HAPPYWAN_DEFAULT_BASE_URL = HAPPYWAN_CHANNELS[0].baseUrl;

function happywanChannelById(id) {
  const v = String(id || "").trim().toLowerCase();
  return HAPPYWAN_CHANNELS.find((c) => c.id === v) || null;
}

/* 通道显示名：逐条写成字面量再交给 I18n.t —— 别用 I18n.t(c.name) 这种变量键，
   否则词条扫描（死词条检测）看不到引用，英文界面会掉回中文。 */
function happywanChannelLabel(c) {
  const id = String((c && c.id) || "");
  if (id === "metered") return I18n.t("千问 · 按量付费");
  if (id === "token-plan") return I18n.t("千问 · Token Plan");
  if (id === "dashscope") return I18n.t("阿里云百炼 · 公网");
  return String((c && c.name) || "");
}

/* 与主进程 normalizeHappywanBaseUrl 同一套规则：剥掉误粘的 Key 与
   /compatible-mode/v1 兼容尾巴，补 /api/v1。渲染层只用它做「值相等」比较与显示。 */
function normalizeHappywanBaseUrl(raw) {
  let base = String(raw == null ? "" : raw).trim().replace(/\s+/g, "");
  if (!base) return "";
  const glued = base.match(/^(https?:\/\/[^\s]*?)(sk-[A-Za-z0-9._-]{8,}.*)$/i);
  if (glued) base = glued[1];
  if (!/^https?:\/\/[^\s/]+/i.test(base)) return "";
  base = base.replace(/\/+$/, "");
  base = base.replace(/\/compatible-mode(\/v\d+)?$/i, "");
  base = base.replace(/\/+$/, "");
  if (!/^https?:\/\/[^\s/]+/i.test(base)) return "";
  if (/\/services\/aigc\/video-generation\/video-synthesis$/i.test(base)) return base;
  if (/\/api\/v\d+$/i.test(base) || /\/v\d+$/i.test(base)) return base;
  return base + "/api/v1";
}

/* 这条服务商现在落在哪条通道上：内置通道 id / "custom" / ""（完全没配） */
function happywanChannelOf(prov) {
  const p = prov || {};
  const picked = happywanChannelById(p.videoChannel);
  if (picked) return picked.id;
  const base = normalizeHappywanBaseUrl(p.baseUrl);
  if (!base) return "";
  for (const c of HAPPYWAN_CHANNELS) {
    if (base === normalizeHappywanBaseUrl(c.baseUrl)) return c.id;
  }
  return HAPPYWAN_CHANNEL_CUSTOM;
}

/* 可灵 AI 官方远程 MCP 通道（仅国内直连，与 kling-mcp.js 的 KLING_MCP_CHANNELS 同一份口径） */
const KLING_MCP_CHANNELS = [
  {
    id: "cn",
    name: "可灵 AI · 国内版",
    host: "klingai.com",
    baseUrl: "https://klingai.com/mcp/plugin",
  },
];
const KLING_MCP_CHANNEL_CUSTOM = "custom";
const KLING_MCP_DEFAULT_CHANNEL = "cn";
const KLING_MCP_DEFAULT_BASE_URL = KLING_MCP_CHANNELS[0].baseUrl;

function klingMcpChannelById(id) {
  const v = String(id || "").trim().toLowerCase();
  return KLING_MCP_CHANNELS.find((c) => c.id === v) || null;
}

function klingMcpChannelLabel(c) {
  const id = String((c && c.id) || "");
  if (id === "cn") return I18n.t("可灵 AI · 国内版");
  if (id === "global") return I18n.t("Kling AI · 国际版");
  return String((c && c.name) || "");
}

function normalizeKlingMcpBaseUrl(raw) {
  let base = String(raw == null ? "" : raw).trim().replace(/\s+/g, "");
  if (!base) return "";
  if (!/^https?:\/\/[^\s/]+/i.test(base)) return "";
  base = base.replace(/\/+$/, "");
  let parsed = null;
  try {
    parsed = new URL(base);
  } catch {
    return "";
  }
  if (!parsed.pathname || parsed.pathname === "/") {
    return parsed.origin + "/mcp/plugin";
  }
  return parsed.origin + parsed.pathname.replace(/\/+$/, "");
}

function klingMcpChannelOf(prov) {
  const p = prov || {};
  const picked = klingMcpChannelById(p.videoChannel);
  if (picked) return picked.id;
  const base = normalizeKlingMcpBaseUrl(p.baseUrl);
  if (!base) return "";
  for (const c of KLING_MCP_CHANNELS) {
    if (base === normalizeKlingMcpBaseUrl(c.baseUrl)) return c.id;
    try {
      const u = new URL(base);
      if (u.hostname.toLowerCase() === c.host && /^\/mcp(\/plugin)?$/i.test(u.pathname)) {
        return c.id;
      }
    } catch {}
  }
  return KLING_MCP_CHANNEL_CUSTOM;
}

/* 中国主流 AIGC 视频平台 MCP 通道定义（全部面向中国境内直连，与 aigc-mcp-platforms.js 同步） */
const AIGC_MCP_CHANNEL_MAP = {
  video_bailian_mcp: [
    { id: "cn", name: "国内站（bailian-cli · OAuth 免 Key）", host: "bailian.console.aliyun.com", baseUrl: "" },
    { id: "global", name: "国际站（bailian-cli · OAuth 免 Key）", host: "modelstudio.console.alibabacloud.com", baseUrl: "" },
  ],
  video_minimax_mcp: [
    { id: "cn", name: "国内站（mmx-cli · OAuth 免 Key）", host: "account.minimaxi.com", baseUrl: "" },
    { id: "global", name: "国际站（mmx-cli · OAuth 免 Key）", host: "account.minimax.io", baseUrl: "" },
  ],
  video_libtv_mcp: [
    { id: "cn", name: "LibTV 官方（国内）", host: "mcp.liblib.tv", baseUrl: "https://mcp.liblib.tv/mcp" },
  ],
  video_runninghub_mcp: [
    { id: "cn", name: "RunningHub 国内站", host: "www.runninghub.cn", baseUrl: "https://www.runninghub.cn/canvas-api/v1/mcp" },
  ],
  video_vidu_mcp: [
    { id: "cn", name: "Vidu 中国站", host: "service.vidu.cn", baseUrl: "https://service.vidu.cn/vidu/mcp" },
  ],
  video_jimeng_mcp: [
    { id: "ark_cli", name: "火山方舟官方 CLI（arkcli · SSO 免 Key）", host: "local-cli", baseUrl: "" },
    { id: "ark", name: "火山方舟官方 API", host: "ark.cn-beijing.volces.com", baseUrl: "https://ark.cn-beijing.volces.com/api/v3" },
    { id: "remote_mcp", name: "远程 MCP URL（火山 MCP 广场 / 自建）", host: "custom-mcp", baseUrl: "" },
    { id: "cli", name: "本机即梦画布 CLI（dreamina-canvas）", host: "local-cli", baseUrl: "" },
  ],
  video_tapnow_mcp: [
    { id: "general", name: "TapNow 官方 MCP（国内直连）", host: "mcp.tapnow.media", baseUrl: "https://mcp.tapnow.media/api/agent-gateway/mcp/general/mcp" },
    { id: "claude", name: "TapNow 官方 MCP（Claude 网关 · 国内直连）", host: "mcp.tapnow.media", baseUrl: "https://mcp.tapnow.media/api/agent-gateway/mcp/claude/mcp" },
  ],
  video_updream_mcp: [
    { id: "cli", name: "Updream 官方 CLI（updream · 推荐）", host: "local-cli", baseUrl: "" },
    { id: "remote_mcp", name: "远程 MCP URL（官方 / 自建）", host: "custom-mcp", baseUrl: "" },
  ],
};

function isOAuthOnlyVideoType(t) {
  return (
    t === "video_bailian_mcp" ||
    t === "video_minimax_mcp" ||
    t === "video_kling_mcp" ||
    t === "video_libtv_mcp" ||
    t === "video_tapnow_mcp"
  );
}
function isOAuthOnlyMusicType(t) {
  return t === "music_suno_mcp";
}
function isMcpTtsType(t) {
  return String(t || "").trim().toLowerCase() === "tts_minimax_mcp";
}
function isCliTtsType(t) {
  const s = String(t || "").trim().toLowerCase();
  return (
    s === "tts_bailian" ||
    s === "tts_volc" ||
    s === "tts_minimax_mcp" ||
    s === "tts_minimax" ||
    s === "tts_tencent"
  );
}
function isTtsPlatformType(t) {
  const s = String(t || "").trim().toLowerCase();
  return (
    s === "tts_volc" ||
    s === "tts_minimax" ||
    s === "tts_minimax_mcp" ||
    s === "tts_bailian" ||
    s === "tts_tencent" ||
    s === "tts_iflytek" ||
    s === "tts_stepfun"
  );
}
function isMcpMusicType(t) {
  return t === "music_suno_mcp";
}
function isMcpVideoType(t) {
  return (
    t === "video_bailian_mcp" ||
    t === "video_minimax_mcp" ||
    t === "video_kling_mcp" ||
    t === "video_libtv_mcp" ||
    t === "video_runninghub_mcp" ||
    t === "video_vidu_mcp" ||
    t === "video_jimeng_mcp" ||
    t === "video_tapnow_mcp" ||
    t === "video_updream_mcp"
  );
}
function aigcChannelsFor(type) {
  return AIGC_MCP_CHANNEL_MAP[String(type || "")] || [];
}

const BUILTIN_MUSIC_PRESETS = [
  {
    id: "preset-suno-mcp",
    name: "Suno（MCP）",
    shortName: "Suno（MCP）",
    type: "music_suno_mcp",
    api: "suno-mcp",
    baseUrl: "https://api.suno.com/mcp",
    models: [
      { id: "suno-auto", api: "suno-mcp" },
      { id: "v6.1", api: "suno-mcp" },
      { id: "v6.1-wild", api: "suno-mcp" },
      { id: "v6", api: "suno-mcp" },
      { id: "v6-wild", api: "suno-mcp" },
      { id: "v6-mini", api: "suno-mcp" },
    ],
  },
];

const BUILTIN_VIDEO_PRESETS = [
  {
    id: "preset-happywan",
    name: "千问 HappyWan（阿里云百炼）",
    shortName: "千问 HappyWan",
    type: "video_happywan",
    api: "dashscope-video",
    baseUrl: HAPPYWAN_DEFAULT_BASE_URL,
    videoChannel: HAPPYWAN_DEFAULT_CHANNEL,
    models: [
      { id: "happywan", api: "dashscope-video" },
      { id: "happywan-prime", api: "dashscope-video" },
      { id: "qwen-image-3.5", api: "dashscope-image" },
    ],
  },
  {
    id: "preset-kling-mcp",
    name: "可灵 AI（MCP）",
    shortName: "可灵 AI（MCP）",
    type: "video_kling_mcp",
    api: "kling-mcp",
    baseUrl: KLING_MCP_DEFAULT_BASE_URL,
    videoChannel: KLING_MCP_DEFAULT_CHANNEL,
    models: [
      { id: "kling-video-v4_5_preview", api: "kling-mcp" },
      { id: "kling-video-v4_0", api: "kling-mcp" },
      { id: "kling-video-v4_0_flash", api: "kling-mcp" },
    ],
  },
  {
    id: "preset-libtv-mcp",
    name: "LibTV（哩布哩布 MCP）",
    shortName: "LibTV（MCP）",
    type: "video_libtv_mcp",
    api: "libtv-mcp",
    baseUrl: "https://mcp.liblib.tv/mcp",
    videoChannel: "cn",
    models: [
      { id: "star-video2.6", api: "libtv-mcp" },
      { id: "star-video2.6-flash", api: "libtv-mcp" },
      { id: "star-video2.5", api: "libtv-mcp" },
      { id: "kling-v4-5", api: "libtv-mcp" },
      { id: "happywan", api: "libtv-mcp" },
      { id: "magi-2", api: "libtv-mcp" },
    ],
  },
  {
    id: "preset-jimeng-mcp",
    name: "即梦 AI（火山方舟 / 画布 CLI / MCP）",
    shortName: "即梦 AI",
    type: "video_jimeng_mcp",
    api: "jimeng-mcp",
    baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    videoChannel: "ark",
    models: [
      { id: "doubao-seedance-2-0-260128", api: "jimeng-mcp" },
      { id: "doubao-seedance-1-5-pro-251215", api: "jimeng-mcp" },
      { id: "doubao-seedance-1-0-pro-250528", api: "jimeng-mcp" },
      { id: "doubao-seedream-4-5-251128", api: "jimeng-mcp" },
    ],
  },
  {
    id: "preset-runninghub-mcp",
    name: "RunningHub（rhTV MCP）",
    shortName: "RunningHub（MCP）",
    type: "video_runninghub_mcp",
    api: "runninghub-mcp",
    baseUrl: "https://www.runninghub.cn/canvas-api/v1/mcp",
    videoChannel: "cn",
    models: [
      { id: "text-video-bytedance-seedance-2.6-token", api: "runninghub-mcp" },
      { id: "text-video-seedance-2.5-token", api: "runninghub-mcp" },
      { id: "text-video-alibaba-wan-3.0-prime-reference-to-video", api: "runninghub-mcp" },
      { id: "text-video-kling-v4", api: "runninghub-mcp" },
    ],
  },
  {
    id: "preset-vidu-mcp",
    name: "Vidu（生数科技官方 MCP）",
    shortName: "Vidu（MCP）",
    type: "video_vidu_mcp",
    api: "vidu-mcp",
    baseUrl: "https://service.vidu.cn/vidu/mcp",
    videoChannel: "cn",
    models: [
      { id: "viduq3-pro", api: "vidu-mcp" },
      { id: "viduq3-turbo", api: "vidu-mcp" },
      { id: "viduq2-pro", api: "vidu-mcp" },
      { id: "viduq2-turbo", api: "vidu-mcp" },
      { id: "viduq2", api: "vidu-mcp" },
      { id: "viduq1", api: "vidu-mcp" },
      { id: "vidu2.0", api: "vidu-mcp" },
    ],
  },
  {
    id: "preset-tapnow-mcp",
    name: "TapNow（官方 MCP）",
    shortName: "TapNow（MCP）",
    type: "video_tapnow_mcp",
    api: "tapnow-mcp",
    baseUrl: "https://mcp.tapnow.media/api/agent-gateway/mcp/general/mcp",
    videoChannel: "general",
    models: [
      { id: "tapnow-auto", api: "tapnow-mcp" },
      { id: "kling", api: "tapnow-mcp" },
      { id: "seedance", api: "tapnow-mcp" },
      { id: "veo", api: "tapnow-mcp" },
      { id: "sora", api: "tapnow-mcp" },
    ],
  },
  {
    id: "preset-updream-mcp",
    name: "Updream（B站官方 CLI / MCP）",
    shortName: "Updream",
    type: "video_updream_mcp",
    api: "updream-mcp",
    baseUrl: "",
    videoChannel: "cli",
    models: [
      { id: "updream-auto", api: "updream-mcp" },
      { id: "seedance-2.6", api: "updream-mcp" },
      { id: "kling-4.5", api: "updream-mcp" },
      { id: "vidu", api: "updream-mcp" },
      { id: "hailuo", api: "updream-mcp" },
    ],
  },
  {
    id: "preset-bailian-mcp",
    name: "阿里云百炼 · HappyWan（官方 CLI）",
    shortName: "阿里云百炼 CLI",
    type: "video_bailian_mcp",
    api: "bailian-cli",
    baseUrl: "",
    videoChannel: "cn",
    models: [
      { id: "happywan", api: "bailian-cli" },
      { id: "happywan-prime", api: "bailian-cli" },
      { id: "wan3.0-video", api: "bailian-cli" },
      { id: "qwen-image-3.5", api: "bailian-cli" },
      { id: "qwen-image-3.0", api: "bailian-cli" },
      { id: "qwen-audio-3.1-tts-flash", api: "bailian-cli" },
      { id: "qwen-audio-3.1-tts-plus", api: "bailian-cli" },
      { id: "qwen-audio-3.1-tts-next", api: "bailian-cli" },
      { id: "qwen-audio-3.0-tts-plus", api: "bailian-cli" },
      { id: "qwen-audio-3.0-tts-flash", api: "bailian-cli" },
      { id: "qwen3-tts-flash", api: "bailian-cli" },
      { id: "cosyvoice-v3.5-plus", api: "bailian-cli" },
      { id: "cosyvoice-v3.5-flash", api: "bailian-cli" },
      { id: "cosyvoice-v3-plus", api: "bailian-cli" },
      { id: "cosyvoice-v3-flash", api: "bailian-cli" },
      { id: "cosyvoice-v2", api: "bailian-cli" },
    ],
  },
  {
    id: "preset-minimax-mcp",
    name: "MiniMax · 海螺视频（官方 CLI）",
    shortName: "MiniMax CLI",
    type: "video_minimax_mcp",
    api: "mmx-cli",
    baseUrl: "",
    videoChannel: "cn",
    models: [
      { id: "MiniMax-H3", api: "mmx-cli" },
      { id: "MiniMax-Hailuo-2.3", api: "mmx-cli" },
      { id: "MiniMax-H3-Image", api: "mmx-cli" },
      { id: "speech-2.8-hd", api: "mmx-cli" },
      { id: "speech-2.8-turbo", api: "mmx-cli" },
      { id: "speech-2.6-hd", api: "mmx-cli" },
      { id: "speech-2.6-turbo", api: "mmx-cli" },
      { id: "speech-02-hd", api: "mmx-cli" },
    ],
  },
  {
    id: "preset-magi2-cn",
    name: "MAGI-2（Sand.ai 国内）",
    shortName: "MAGI-2（国内）",
    type: "video_magi2",
    api: "sandai-v2",
    videoEndpointMode: "auto",
    baseUrl: "https://api.sandai.cn",
    models: [{ id: "magi-2", api: "sandai-v2" }],
  },
];

/* ── 中国境内 6 大云端配音（TTS）服务商内置预设（官方 CLI 免 Key 优先） ── */
const BUILTIN_TTS_PRESETS = [
  {
    id: "preset-tts-volc",
    name: "火山引擎 · 豆包语音（arkcli）",
    shortName: "火山豆包语音",
    type: "tts_volc",
    api: "ark-cli",
    baseUrl: "https://openspeech.bytedance.com",
    ttsChannel: "cli",
    ttsResourceId: "seed-tts-2.0",
    models: [
      { id: "doubao-seed-tts-2.0", api: "ark-cli" },
      { id: "seed-tts-2.0", api: "ark-cli" },
      { id: "doubao-seed-audio-1-5-261128", api: "ark-cli" },
    ],
  },
  {
    id: "preset-tts-minimax",
    name: "MiniMax · 海螺语音 API",
    shortName: "MiniMax 语音",
    type: "tts_minimax",
    api: "mmx-cli",
    baseUrl: "https://api.minimaxi.com",
    ttsChannel: "cli",
    models: [
      { id: "speech-2.8-hd", api: "mmx-cli" },
      { id: "speech-2.8-turbo", api: "mmx-cli" },
      { id: "speech-2.6-hd", api: "mmx-cli" },
      { id: "speech-2.6-turbo", api: "mmx-cli" },
      { id: "speech-02-hd", api: "mmx-cli" },
    ],
  },
  {
    id: "preset-tts-minimax-mcp",
    name: "MiniMax · 海螺语音（mmx CLI）",
    shortName: "MiniMax 语音",
    type: "tts_minimax_mcp",
    api: "mmx-cli",
    baseUrl: "https://api.minimaxi.com",
    ttsChannel: "cli",
    models: [
      { id: "speech-2.8-hd", api: "mmx-cli" },
      { id: "speech-2.8-turbo", api: "mmx-cli" },
      { id: "speech-2.6-hd", api: "mmx-cli" },
      { id: "speech-2.6-turbo", api: "mmx-cli" },
    ],
  },
  {
    id: "preset-tts-bailian",
    name: "阿里云百炼 · CosyVoice / Qwen-TTS（bl CLI）",
    shortName: "阿里云百炼 TTS",
    type: "tts_bailian",
    api: "bailian-cli",
    baseUrl: "https://dashscope.aliyuncs.com",
    ttsChannel: "cli",
    models: [
      { id: "qwen-audio-3.1-tts-flash", api: "bailian-cli" },
      { id: "qwen-audio-3.1-tts-plus", api: "bailian-cli" },
      { id: "qwen-audio-3.1-tts-next", api: "bailian-cli" },
      { id: "qwen-audio-3.0-tts-plus", api: "bailian-cli" },
      { id: "qwen-audio-3.0-tts-flash", api: "bailian-cli" },
      { id: "qwen3-tts-flash", api: "bailian-cli" },
      { id: "cosyvoice-v3.5-plus", api: "bailian-cli" },
      { id: "cosyvoice-v3.5-flash", api: "bailian-cli" },
      { id: "cosyvoice-v3-plus", api: "bailian-cli" },
      { id: "cosyvoice-v3-flash", api: "bailian-cli" },
      { id: "cosyvoice-v2", api: "bailian-cli" },
    ],
  },
  {
    id: "preset-tts-tencent",
    name: "腾讯云 · 语音合成（tccli）",
    shortName: "腾讯云 TTS",
    type: "tts_tencent",
    api: "tccli",
    baseUrl: "https://tts.tencentcloudapi.com",
    ttsChannel: "cli",
    ttsRegion: "ap-beijing",
    models: [
      { id: "tencent-tts-llm", api: "tccli" },
      { id: "tencent-tts-standard", api: "tccli" },
    ],
  },
  {
    id: "preset-tts-iflytek",
    name: "科大讯飞 · 星火超拟人语音",
    shortName: "讯飞星火 TTS",
    type: "tts_iflytek",
    api: "iflytek-tts",
    baseUrl: "wss://cbm01.cn-huabei-1.xf-yun.com/v1/private/mcd9m97e6",
    models: [
      { id: "spark-super-tts", api: "iflytek-tts" },
      { id: "xfyun-tts-v2", api: "iflytek-tts" },
    ],
  },
  {
    id: "preset-tts-stepfun",
    name: "阶跃星辰 · Step-TTS",
    shortName: "阶跃星辰 TTS",
    type: "tts_stepfun",
    api: "stepfun-tts",
    baseUrl: "https://api.stepfun.com/v1",
    models: [
      { id: "step-tts-2", api: "stepfun-tts" },
      { id: "step-tts-mini", api: "stepfun-tts" },
      { id: "step-tts-vivid", api: "stepfun-tts" },
    ],
  },
];

const TTS_PLATFORM_META = {
  tts_volc: {
    unit: "额度",
    cliTool: "arkcli",
    modeTag: "官方 CLI (arkcli)",
    apiKeyUrl: "https://console.volcengine.com/speech/app",
    consoleUrl: "https://console.volcengine.com/ark",
    keyUrl: "https://console.volcengine.com/speech/app",
    apiKeyLabel: "打开控制台 ↗",
    desc: "通过火山方舟官方 arkcli 浏览器 SSO 登录（免 API Key，可自动借用 ve login），支持实时查询套餐额度与免费 Token 余额。",
    keyPlaceholder: "",
  },
  tts_minimax: {
    unit: "额度",
    cliTool: "mmx",
    modeTag: "官方 CLI (mmx)",
    apiKeyUrl: "https://platform.minimaxi.com/user-center/basic-information/interface-key",
    apiKeyUrlGlobal: "https://platform.minimax.io/user-center/basic-information/interface-key",
    consoleUrl: "https://platform.minimaxi.com",
    keyUrl: "https://platform.minimaxi.com/user-center/basic-information/interface-key",
    apiKeyLabel: "打开控制台 ↗",
    desc: "通过 MiniMax 官方 mmx-cli 设备码 OAuth 登录（免 API Key），支持实时查询 Token Plan 额度与余额。",
    keyPlaceholder: "",
  },
  tts_minimax_mcp: {
    unit: "额度",
    cliTool: "mmx",
    modeTag: "官方 CLI (mmx)",
    apiKeyUrl: "https://platform.minimaxi.com/user-center/basic-information/interface-key",
    apiKeyUrlGlobal: "https://platform.minimax.io/user-center/basic-information/interface-key",
    consoleUrl: "https://platform.minimaxi.com",
    keyUrl: "https://platform.minimaxi.com/user-center/basic-information/interface-key",
    apiKeyLabel: "打开控制台 ↗",
    desc: "通过 MiniMax 官方 mmx-cli 浏览器 OAuth 设备码授权（免 API Key），直连国内/国际站并实时同步 Token Plan 额度。",
    keyPlaceholder: "",
  },
  tts_bailian: {
    unit: "额度",
    cliTool: "bl",
    modeTag: "官方 CLI (bl)",
    apiKeyUrl: "https://bailian.console.aliyun.com/?tab=model#/api-key",
    consoleUrl: "https://bailian.console.aliyun.com",
    keyUrl: "https://bailian.console.aliyun.com/?tab=model#/api-key",
    apiKeyLabel: "打开控制台 ↗",
    desc: "通过阿里云百炼官方 bailian-cli (bl) 浏览器 OAuth 登录（免 API Key），支持实时查询免费额度与近 7 天账单用量。",
    keyPlaceholder: "",
  },
  tts_tencent: {
    unit: "元",
    cliTool: "tccli",
    modeTag: "官方 CLI (tccli)",
    apiKeyUrl: "https://console.cloud.tencent.com/cam/capi",
    consoleUrl: "https://console.cloud.tencent.com/expense/overview",
    keyUrl: "https://console.cloud.tencent.com/cam/capi",
    apiKeyLabel: "打开控制台 ↗",
    desc: "通过腾讯云官方 tccli 浏览器 OAuth 登录（免 API Key，自动拉起浏览器授权），实时查询账户现金余额与赠送金（元）。",
    keyPlaceholder: "可选：留空走浏览器 OAuth，企业账号可填 CAM SSO URL",
  },
  tts_iflytek: {
    modeTag: "官方 API（暂无 CLI）",
    apiKeyUrl: "https://console.xfyun.cn/app/myapp",
    consoleUrl: "https://console.xfyun.cn/app/myapp",
    keyUrl: "https://console.xfyun.cn/app/myapp",
    apiKeyLabel: "获取讯飞凭据 ↗",
    desc: "科大讯飞官方暂未发布 TTS/账单 CLI，保留官方 WebSocket HMAC API 接入。需 AppID + API Key + API Secret。",
    keyPlaceholder: "输入 API Key",
  },
  tts_stepfun: {
    modeTag: "官方 API（暂无 CLI）",
    apiKeyUrl: "https://platform.stepfun.com/interface-key",
    consoleUrl: "https://platform.stepfun.com/interface-key",
    keyUrl: "https://platform.stepfun.com/interface-key",
    apiKeyLabel: "获取阶跃 Key ↗",
    desc: "阶跃星辰官方暂未发布语音/账单 CLI，保留官方 OpenAI 兼容 API 接入。",
    keyPlaceholder: "输入 StepFun API Key",
  },
};

function resolveProviderApiKeyUrl(type, channelOrBaseUrl) {
  const t = String(type || "").trim();
  const hint = String(channelOrBaseUrl || "").trim().toLowerCase();
  const isGlobal = hint === "global" || hint.includes("minimax.io");
  const tMeta = TTS_PLATFORM_META[t];
  if (tMeta && (tMeta.apiKeyUrl || tMeta.keyUrl)) {
    const url = isGlobal && tMeta.apiKeyUrlGlobal ? tMeta.apiKeyUrlGlobal : (tMeta.apiKeyUrl || tMeta.keyUrl);
    return { url, label: tMeta.apiKeyLabel || "获取凭据 ↗" };
  }
  const vMeta = VIDEO_PLATFORM_META[t];
  if (vMeta && vMeta.apiKeyUrl) {
    const url = isGlobal && vMeta.apiKeyUrlGlobal ? vMeta.apiKeyUrlGlobal : vMeta.apiKeyUrl;
    return { url, label: vMeta.apiKeyLabel || "获取 Key ↗" };
  }
  if (t === "video_happywan") {
    return { url: "https://bailian.console.aliyun.com/?tab=model#/api-key", label: "获取百炼 Key ↗" };
  }
  if (t === "video_magi2") {
    return { url: "https://platform.sandai.cn", label: "获取 MAGI-2 Key ↗" };
  }
  return null;
}

const TTS_PLATFORM_PRESETS = [
  "preset-tts-volc",
  "preset-tts-minimax-mcp",
  "preset-tts-bailian",
  "preset-tts-tencent",
  "preset-tts-iflytek",
  "preset-tts-stepfun",
]
  .map((id) => BUILTIN_TTS_PRESETS.find((p) => p.id === id))
  .filter(Boolean);

const _ttsPlatformStatusCache = new Map();
let settingsTtsHubRepaint = null;

function findTtsPlatformProvider(preset) {
  if (!preset) return null;
  const list = (S.config && Array.isArray(S.config.providers) && S.config.providers) || [];
  const exact = list.find((x) => x && (x.source === preset.id || x.type === preset.type));
  if (exact) return exact;
  if (preset.type === "tts_minimax_mcp") {
    const mmRest = list.find((x) => x && x.type === "tts_minimax");
    if (mmRest) return mmRest;
    return list.find((x) => x && x.type === "video_minimax_mcp") || null;
  }
  if (preset.type === "tts_bailian") {
    return list.find((x) => x && x.type === "video_bailian_mcp") || null;
  }
  if (preset.type === "tts_volc") {
    return list.find((x) => x && x.type === "video_jimeng_mcp" && String(x.videoChannel || "").toLowerCase() === "ark_cli") || null;
  }
  return null;
}

function materializeBuiltinTtsPreset(preset, opts) {
  const o = opts || {};
  const name = String(o.name || I18n.t(preset.name)).trim() || preset.name;
  const prov = {
    id: typeof uid === "function" ? uid("p") : "p_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    name,
    type: preset.type,
    baseUrl: String(o.baseUrl || preset.baseUrl || ""),
    api: preset.api || "tts",
    source: preset.id,
    apiKey: String(o.apiKey || "").trim(),
    models: Array.isArray(preset.models) ? preset.models.map((m) => (typeof m === "string" ? m : m.id)) : [],
  };
  if (preset.ttsChannel) prov.ttsChannel = preset.ttsChannel;
  if (preset.ttsResourceId) prov.ttsResourceId = preset.ttsResourceId;
  if (preset.ttsRegion) prov.ttsRegion = preset.ttsRegion;
  for (const k of ["ttsChannel", "ttsAppId", "ttsResourceId", "ttsGroupId", "mcpUrl", "ttsWorkspaceId", "ttsSecretId", "ttsRegion", "ttsApiSecret"]) {
    if (o[k] !== undefined) prov[k] = String(o[k]).trim();
  }
  return prov;
}

function ensureTtsPlatformProvider(preset, overrides) {
  const ov = overrides || {};
  let prov = findTtsPlatformProvider(preset);
  if (!prov) {
    prov = materializeBuiltinTtsPreset(preset, ov);
    if (!S.config) S.config = {};
    if (!Array.isArray(S.config.providers)) S.config.providers = [];
    S.config.providers.push(prov);
    settingsSaved(0);
    return prov;
  }
  let changed = false;
  for (const k of ["apiKey", "baseUrl", "ttsChannel", "ttsAppId", "ttsResourceId", "ttsGroupId", "mcpUrl", "ttsWorkspaceId", "ttsSecretId", "ttsRegion", "ttsApiSecret"]) {
    if (ov[k] !== undefined && String(ov[k]) !== String(prov[k] || "")) {
      prov[k] = String(ov[k]);
      changed = true;
    }
  }
  if (changed) settingsSaved(0);
  return prov;
}

function mergeMissingDefaultTtsModels(prov, extraModels) {
  if (!prov || typeof prov !== "object") return false;
  const t = String(prov.type || "").trim().toLowerCase();
  let presetType = "";
  if (t.startsWith("tts_")) {
    presetType = t;
  } else if (t === "video_bailian_mcp") {
    presetType = "tts_bailian";
  } else if (t === "video_minimax_mcp") {
    presetType = "tts_minimax_mcp";
  } else if (t === "video_jimeng_mcp" && String(prov.videoChannel || "").trim().toLowerCase() === "ark_cli") {
    presetType = "tts_volc";
  } else {
    return false;
  }
  const preset = BUILTIN_TTS_PRESETS.find((x) => x.type === presetType);
  const defaults = [];
  if (preset && Array.isArray(preset.models)) {
    for (const m of preset.models) defaults.push(typeof m === "string" ? m : m.id);
  }
  if (Array.isArray(extraModels)) {
    for (const m of extraModels) {
      const id = typeof m === "string" ? m : (m && m.id);
      if (id) defaults.push(String(id));
    }
  }
  if (!defaults.length) return false;
  if (!Array.isArray(prov.models)) prov.models = [];
  const existing = new Set(
    prov.models
      .map((m) => (typeof m === "string" ? m : (m && m.id) || ""))
      .filter(Boolean)
      .map((s) => String(s).trim()),
  );
  const useObj = prov.models.length > 0 && typeof prov.models[0] === "object" && prov.models[0] !== null;
  let changed = false;
  for (const id of defaults) {
    const clean = String(id || "").trim();
    if (!clean || existing.has(clean)) continue;
    existing.add(clean);
    prov.models.push(useObj ? { id: clean, api: prov.api || (preset && preset.api) || "tts" } : clean);
    changed = true;
  }
  return changed;
}

function hydrateTtsPlatformCacheFromConfig(providers) {
  if (!Array.isArray(providers)) return;
  let mergedAny = false;
  for (const item of providers) {
    const prov = item && item.p ? item.p : item;
    if (!prov || !prov.id) continue;
    if (mergeMissingDefaultTtsModels(prov)) mergedAny = true;
    if (_ttsPlatformStatusCache.has(prov.id)) continue;
    const ac = prov.acctCache;
    if (ac && typeof ac === "object" && (ac.loggedIn || ac.expired)) {
      _ttsPlatformStatusCache.set(prov.id, {
        st: Object.assign({ ok: true, fromCache: true }, ac),
        fetchedAt: 0,
      });
    }
  }
  if (mergedAny && typeof settingsSaved === "function") settingsSaved(0);
}

function persistTtsPlatformAcctCache(prov, st) {
  if (prov && st && Array.isArray(st.models) && mergeMissingDefaultTtsModels(prov, st.models)) {
    if (typeof settingsSaved === "function") settingsSaved(0);
  }
  return persistVideoPlatformAcctCache(prov, st);
}

async function fetchTtsPlatformStatus(prov, forceRefresh) {
  if (!prov) return null;
  if (!window.api || typeof window.api.ttsMcpStatus !== "function") {
    const fallback = {
      ok: true,
      loggedIn: false,
      fallbackNoIpc: true,
      endpoint: prov.baseUrl || "",
      models: Array.isArray(prov.models) ? prov.models.slice() : [],
    };
    _ttsPlatformStatusCache.set(prov.id, { st: fallback, fetchedAt: Date.now() });
    return fallback;
  }
  try {
    const st = await window.api.ttsMcpStatus({
      provider: prov,
      refresh: !!forceRefresh,
    });
    const norm = st || { ok: false, loggedIn: false };
    _ttsPlatformStatusCache.set(prov.id, { st: norm, fetchedAt: Date.now() });
    persistTtsPlatformAcctCache(prov, norm);
    if (norm.loggedIn && Array.isArray(norm.models) && norm.models.length && (!Array.isArray(prov.models) || !prov.models.length)) {
      prov.models = norm.models.slice();
      settingsSaved(0);
    }
    return norm;
  } catch (err) {
    const errMsg = String((err && err.message) || err);
    const failSt = { ok: false, loggedIn: false, error: errMsg };
    _ttsPlatformStatusCache.set(prov.id, { st: failSt, fetchedAt: Date.now() });
    return failSt;
  }
}

async function logoutTtsPlatformProvider(prov) {
  if (!prov) return;
  if (isCliTtsType(prov.type) && prov.ttsChannel !== "api" && window.api && typeof window.api.ttsCliLogout === "function") {
    try {
      await window.api.ttsCliLogout({ provider: prov });
    } catch {}
  }
  let changed = false;
  for (const k of ["apiKey", "ttsAppId", "ttsSecretId", "ttsApiSecret", "mcpUrl"]) {
    if (prov[k]) {
      prov[k] = "";
      changed = true;
    }
  }
  if (prov.acctCache) {
    delete prov.acctCache;
    changed = true;
  }
  if (changed) settingsSaved(0);
  _ttsPlatformStatusCache.set(prov.id, {
    st: { ok: true, loggedIn: false },
    fetchedAt: Date.now(),
  });
  repaintSettingsProvTiles();
  if (typeof settingsTtsHubRepaint === "function") {
    try {
      settingsTtsHubRepaint();
    } catch {}
  }
}

function appendTtsStatusPills(container, prov, st) {
  if (st && st.credits && typeof formatVideoPlatformQuotaSummary === "function") {
    const { pills } = formatVideoPlatformQuotaSummary(prov, st);
    if (pills && pills.length) {
      for (const pill of pills) {
        if (pill.kind === "muted" && !st.credits.balance && !st.credits.free && !st.credits.promo) continue;
        const el = document.createElement("span");
        el.className = "prov-quota-pill " + (pill.kind || "muted");
        el.textContent = pill.text;
        if (pill.title) el.title = pill.title;
        container.appendChild(el);
      }
    }
  }
  const modePill = document.createElement("span");
  modePill.className = "prov-quota-pill main";
  modePill.textContent = st && st.authMode === "cli" ? "CLI" : st && st.authMode === "mcp" ? "MCP" : st && st.authMode === "api_fallback" ? "API/MCP" : "API";
  container.appendChild(modePill);

  const modelCnt = (st && Array.isArray(st.models) && st.models.length) || (prov && Array.isArray(prov.models) && prov.models.length) || 0;
  if (modelCnt > 0) {
    const mPill = document.createElement("span");
    mPill.className = "prov-quota-pill muted";
    mPill.textContent = modelCnt + I18n.t(" 模型");
    container.appendChild(mPill);
  }
  if (st && st.voiceCount > 0) {
    const vPill = document.createElement("span");
    vPill.className = "prov-quota-pill daily";
    vPill.textContent = st.voiceCount + I18n.t(" 音色");
    container.appendChild(vPill);
  }
}

/* ── 语音平台接入中心（#ttsPlatformDlg · persistent） ── */
function ensureTtsPlatformDlg() {
  let host = document.getElementById("ttsPlatformDlg");
  if (host) return host;
  host = document.createElement("div");
  host.id = "ttsPlatformDlg";
  host.className = "mt-dialog video-platform-dlg";
  host.tabIndex = -1;
  host.innerHTML =
    '<div class="mt-dialog-box video-platform-box" role="dialog" aria-modal="true">' +
    '<div class="mt-dialog-head"><b id="ttsPlatTitle"></b>' +
    '<button type="button" class="ov-close-btn" id="ttsPlatCloseX" aria-label="关闭">✕</button>' +
    "</div>" +
    '<div class="mt-dialog-body" id="ttsPlatBody"></div>' +
    '<div class="mt-dialog-foot" id="ttsPlatFoot"></div>' +
    "</div>";
  document.body.appendChild(host);
  const cx = host.querySelector("#ttsPlatCloseX");
  if (cx) cx.onclick = () => closeTtsPlatformHubDialog();
  host.addEventListener("keydown", (ev) => {
    if (ev.key !== "Escape") return;
    ev.preventDefault();
    closeTtsPlatformHubDialog();
  });
  return host;
}

function closeTtsPlatformHubDialog() {
  const host = document.getElementById("ttsPlatformDlg");
  if (host) host.classList.remove("on");
  settingsTtsHubRepaint = null;
  repaintSettingsProvTiles();
}

function openTtsPlatformHubDialog() {
  const host = ensureTtsPlatformDlg();
  const titleEl = host.querySelector("#ttsPlatTitle");
  const bodyEl = host.querySelector("#ttsPlatBody");
  const footEl = host.querySelector("#ttsPlatFoot");
  titleEl.textContent = I18n.t("语音平台接入与账号绑定（API / MCP）");

  const paintHub = () => {
    hydrateTtsPlatformCacheFromConfig((S.config && S.config.providers) || []);
    bodyEl.innerHTML = "";
    const intro = document.createElement("div");
    intro.className = "settings-hint";
    intro.style.margin = "0 0 10px";
    intro.textContent = I18n.t(
      "已绑定的语音平台会自动显示在外部「账号绑定」列表中。未绑定的平台可在此一键跳转官网获取凭据并直接完成绑定。",
    );
    bodyEl.appendChild(intro);

    const list = document.createElement("div");
    list.className = "vplat-list";

    for (const preset of TTS_PLATFORM_PRESETS) {
      const meta = TTS_PLATFORM_META[preset.type] || {};
      const existing = findTtsPlatformProvider(preset);
      const cached = existing ? _ttsPlatformStatusCache.get(existing.id) : null;
      const st = cached ? cached.st : null;
      const isBound = !!(st && st.loggedIn);
      const isExpired = !!(st && st.expired);

      const card = document.createElement("div");
      card.className = "vplat-card" + (isBound ? " is-on" : "");
      card.dataset.platformType = preset.type;

      const head = document.createElement("div");
      head.className = "vplat-head";
      const nameWrap = document.createElement("div");
      nameWrap.className = "vplat-title-wrap";
      const nameEl = document.createElement("b");
      nameEl.className = "vplat-name";
      nameEl.textContent = I18n.t(preset.shortName || preset.name);
      const modeTag = document.createElement("span");
      modeTag.className = "vplat-mode-tag";
      modeTag.textContent = meta.modeTag || "API";
      nameWrap.append(nameEl, modeTag);
      head.appendChild(nameWrap);

      const badge = document.createElement("span");
      badge.className = "vplat-badge " + (isBound ? "is-on" : isExpired ? "is-warn" : "is-off");
      badge.textContent = isBound
        ? "✓ " + I18n.t("已绑定")
        : isExpired
          ? I18n.t("授权已过期")
          : I18n.t("未绑定");
      head.appendChild(badge);
      card.appendChild(head);

      const desc = document.createElement("div");
      desc.className = "vplat-desc";
      desc.textContent = I18n.t(meta.desc || preset.name);
      card.appendChild(desc);

      if (isBound && existing) {
        const acctRow = document.createElement("div");
        acctRow.className = "vplat-logged-row";
        const acctText = document.createElement("span");
        acctText.className = "vplat-acct-text";
        const aParts = [];
        if (st.account && st.account.name) aParts.push(String(st.account.name));
        if (st.account && st.account.tier) aParts.push(String(st.account.tier));
        acctText.textContent = aParts.join(" · ") || I18n.t("账号已绑定");
        acctRow.appendChild(acctText);

        const qWrap = document.createElement("div");
        qWrap.className = "prov-acct-quotas";
        appendTtsStatusPills(qWrap, existing, st);
        acctRow.appendChild(qWrap);
        card.appendChild(acctRow);

        const btnRow = document.createElement("div");
        btnRow.className = "vplat-controls";
        const detailBtn = document.createElement("button");
        detailBtn.type = "button";
        detailBtn.className = "mini primary";
        detailBtn.textContent = I18n.t("查看详情");
        detailBtn.onclick = () => openTtsAccountDetailDialog(existing);
        btnRow.appendChild(detailBtn);

        const linkInfo = resolveProviderApiKeyUrl(existing.type, existing.baseUrl);
        if (linkInfo) {
          const consoleBtn = document.createElement("button");
          consoleBtn.type = "button";
          consoleBtn.className = "mini";
          consoleBtn.textContent = I18n.t("官网控制台 ↗");
          consoleBtn.title = linkInfo.url;
          consoleBtn.onclick = () => {
            try {
              if (window.api && window.api.openExternal) window.api.openExternal(linkInfo.url);
            } catch {}
          };
          btnRow.appendChild(consoleBtn);
        }

        const logoutBtn = document.createElement("button");
        logoutBtn.type = "button";
        logoutBtn.className = "mini";
        logoutBtn.textContent = I18n.t("解除绑定");
        logoutBtn.onclick = async () => {
          logoutBtn.disabled = true;
          try {
            await logoutTtsPlatformProvider(existing);
            toast(I18n.t("已解除绑定：") + (existing.name || preset.shortName), "ok");
          } finally {
            logoutBtn.disabled = false;
          }
        };
        btnRow.appendChild(logoutBtn);
        card.appendChild(btnRow);
      } else if (isCliTtsType(preset.type)) {
        const ctrlRow = document.createElement("div");
        ctrlRow.className = "vplat-controls";
        ctrlRow.style.flexWrap = "wrap";

        let siteSel = null;
        if (preset.type === "tts_bailian" || preset.type === "tts_minimax_mcp") {
          siteSel = document.createElement("select");
          siteSel.className = "vplat-ch-sel";
          for (const [v, l] of [["cn", "国内站（OAuth 免 Key）"], ["global", "国际站（OAuth 免 Key）"]]) {
            const o = document.createElement("option");
            o.value = v;
            o.textContent = I18n.t(l);
            siteSel.appendChild(o);
          }
          siteSel.value = existing && (existing.ttsSite === "global" || /minimax\.io|alibabacloud/i.test(String(existing.baseUrl || ""))) ? "global" : "cn";
          ctrlRow.appendChild(siteSel);
        }

        let ssoInp = null;
        if (preset.type === "tts_tencent") {
          ssoInp = document.createElement("input");
          ssoInp.type = "text";
          ssoInp.className = "vplat-key-inp";
          ssoInp.placeholder = I18n.t("可选：留空走浏览器 OAuth，企业账号可填 CAM SSO URL");
          ssoInp.value = (existing && existing.ssoUrl) || "";
          ctrlRow.appendChild(ssoInp);
        }

        const loginBtn = document.createElement("button");
        loginBtn.type = "button";
        loginBtn.className = "mini primary vplat-login-btn";
        const needsInstall = !!(st && st.cliInstalled === false);
        loginBtn.textContent = needsInstall ? I18n.t("自动安装并登录") : I18n.t("浏览器登录并接入");
        ctrlRow.appendChild(loginBtn);

        const cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = "mini";
        cancelBtn.textContent = I18n.t("取消");
        cancelBtn.style.display = "none";
        ctrlRow.appendChild(cancelBtn);

        const linkInfo = resolveProviderApiKeyUrl(preset.type, siteSel ? siteSel.value : "");
        if (linkInfo) {
          const consoleBtn = document.createElement("button");
          consoleBtn.type = "button";
          consoleBtn.className = "mini vplat-key-link";
          consoleBtn.textContent = I18n.t("官网控制台 ↗");
          consoleBtn.title = meta.consoleUrl || linkInfo.url;
          consoleBtn.onclick = () => {
            try {
              if (window.api && window.api.openExternal) window.api.openExternal(meta.consoleUrl || linkInfo.url);
            } catch {}
          };
          ctrlRow.appendChild(consoleBtn);
        }

        const advBtn = document.createElement("button");
        advBtn.type = "button";
        advBtn.className = "mini";
        advBtn.textContent = I18n.t("高级配置");
        advBtn.onclick = () => {
          const p = ensureTtsPlatformProvider(preset, { ttsChannel: "cli" });
          openProviderConfigDialog(p);
        };
        ctrlRow.appendChild(advBtn);
        card.appendChild(ctrlRow);

        const hintLine = document.createElement("div");
        hintLine.className = "settings-hint";
        hintLine.style.margin = "0";
        hintLine.textContent = (st && st.hint) || "";
        hintLine.style.display = hintLine.textContent ? "" : "none";
        card.appendChild(hintLine);

        const errLine = document.createElement("div");
        errLine.className = "vplat-err";
        errLine.textContent = (st && st.error) || "";
        errLine.style.display = errLine.textContent ? "" : "none";
        card.appendChild(errLine);

        loginBtn.onclick = async () => {
          const ov = { ttsChannel: "cli" };
          if (siteSel) ov.ttsSite = siteSel.value;
          if (ssoInp && ssoInp.value.trim()) ov.ssoUrl = ssoInp.value.trim();
          const prov = ensureTtsPlatformProvider(preset, ov);
          loginBtn.disabled = true;
          const prevLabel = loginBtn.textContent;
          loginBtn.textContent = needsInstall ? I18n.t("正在安装官方 CLI 并登录…") : I18n.t("等待浏览器授权…");
          cancelBtn.style.display = "";
          errLine.style.display = "none";
          try {
            if (!window.api || typeof window.api.ttsCliLogin !== "function") {
              throw new Error(I18n.t("当前版本不支持 CLI OAuth 登录"));
            }
            const nextSt = await window.api.ttsCliLogin({
              provider: prov,
              ssoUrl: ov.ssoUrl || "",
            });
            if (nextSt && nextSt.loggedIn) {
              _ttsPlatformStatusCache.set(prov.id, { st: nextSt, fetchedAt: Date.now() });
              persistTtsPlatformAcctCache(prov, nextSt);
              repaintSettingsProvTiles();
              paintHub();
              toast(I18n.t("已通过官方 CLI 接入：") + (prov.name || preset.shortName), "ok");
            } else {
              const msg = (nextSt && (nextSt.error || nextSt.message)) || I18n.t("授权未完成");
              errLine.textContent = msg;
              errLine.style.display = "";
              toast(I18n.t("登录失败：") + msg, "err");
            }
          } catch (e) {
            const msg = String((e && e.message) || e);
            errLine.textContent = msg;
            errLine.style.display = "";
            toast(I18n.t("登录失败：") + msg, "err");
          } finally {
            loginBtn.disabled = false;
            loginBtn.textContent = prevLabel;
            cancelBtn.style.display = "none";
          }
        };
        cancelBtn.onclick = async () => {
          const prov = findTtsPlatformProvider(preset);
          if (prov && window.api && typeof window.api.ttsCliCancelLogin === "function") {
            try { await window.api.ttsCliCancelLogin({ provider: prov }); } catch {}
          }
          cancelBtn.style.display = "none";
          loginBtn.disabled = false;
        };
      } else {
        const ctrlRow = document.createElement("div");
        ctrlRow.className = "vplat-controls";
        ctrlRow.style.flexWrap = "wrap";

        let chSel = null;
        if (preset.type === "tts_volc") {
          chSel = document.createElement("select");
          chSel.className = "vplat-ch-sel";
          for (const [v, l] of [["v3", "v3 单向流式（推荐）"], ["v1", "v1 HTTP"]]) {
            const o = document.createElement("option");
            o.value = v;
            o.textContent = I18n.t(l);
            chSel.appendChild(o);
          }
          chSel.value = (existing && existing.ttsChannel) || preset.ttsChannel || "v3";
          ctrlRow.appendChild(chSel);
        } else if (preset.type === "tts_minimax_mcp") {
          chSel = document.createElement("select");
          chSel.className = "vplat-ch-sel";
          for (const [v, l] of [
            ["cn", "国内站 API（minimaxi.com）"],
            ["global", "国际站 API（minimax.io）"],
            ["remote_mcp", "远程 MCP 网关"],
          ]) {
            const o = document.createElement("option");
            o.value = v;
            o.textContent = I18n.t(l);
            chSel.appendChild(o);
          }
          chSel.value =
            existing && existing.mcpUrl
              ? "remote_mcp"
              : existing && /minimax\.io/i.test(String(existing.baseUrl || ""))
                ? "global"
                : "cn";
          ctrlRow.appendChild(chSel);
        }

        const mkInp = (type, placeholder, val) => {
          const inp = document.createElement("input");
          inp.type = type;
          inp.className = "vplat-key-inp";
          inp.placeholder = I18n.t(placeholder);
          inp.value = String(val || "");
          ctrlRow.appendChild(inp);
          return inp;
        };

        let appIdInp = null;
        let secretIdInp = null;
        let apiSecretInp = null;
        let mcpUrlInp = null;
        let keyInp = null;

        if (preset.type === "tts_volc") {
          appIdInp = mkInp("text", "火山 AppID", existing && existing.ttsAppId);
          keyInp = mkInp("password", "Access Token / API Key", existing && existing.apiKey);
        } else if (preset.type === "tts_minimax_mcp") {
          keyInp = mkInp("password", "MiniMax API Key", existing && existing.apiKey);
          mcpUrlInp = mkInp("text", "远程 MCP URL（https://.../mcp）", existing && existing.mcpUrl);
        } else if (preset.type === "tts_tencent") {
          secretIdInp = mkInp("text", "腾讯云 SecretId", existing && existing.ttsSecretId);
          keyInp = mkInp("password", "腾讯云 SecretKey", existing && existing.apiKey);
        } else if (preset.type === "tts_iflytek") {
          appIdInp = mkInp("text", "讯飞 AppID", existing && existing.ttsAppId);
          keyInp = mkInp("password", "讯飞 API Key", existing && existing.apiKey);
          apiSecretInp = mkInp("password", "讯飞 API Secret", existing && existing.ttsApiSecret);
        } else {
          keyInp = mkInp("password", meta.keyPlaceholder || "API Key", existing && existing.apiKey);
        }

        const curChVal = () => (chSel ? chSel.value : "");
        const keyLinkBtn = document.createElement("button");
        keyLinkBtn.type = "button";
        keyLinkBtn.className = "mini vplat-key-link";
        const syncCardInputs = () => {
          const chId = curChVal();
          if (mcpUrlInp) mcpUrlInp.style.display = chId === "remote_mcp" ? "" : "none";
          const linkInfo = resolveProviderApiKeyUrl(preset.type, chId || (existing && existing.baseUrl));
          if (linkInfo) {
            keyLinkBtn.style.display = "";
            keyLinkBtn.textContent = I18n.t(linkInfo.label || "获取凭据 ↗");
            keyLinkBtn.title = linkInfo.url;
            keyLinkBtn.onclick = () => {
              try {
                if (window.api && window.api.openExternal) window.api.openExternal(linkInfo.url);
              } catch {}
            };
          } else {
            keyLinkBtn.style.display = "none";
          }
        };
        if (chSel) chSel.onchange = syncCardInputs;
        syncCardInputs();
        ctrlRow.appendChild(keyLinkBtn);

        const bindBtn = document.createElement("button");
        bindBtn.type = "button";
        bindBtn.className = "mini primary vplat-login-btn";
        bindBtn.textContent = I18n.t("保存并绑定");
        ctrlRow.appendChild(bindBtn);

        const advBtn = document.createElement("button");
        advBtn.type = "button";
        advBtn.className = "mini";
        advBtn.textContent = I18n.t("高级配置");
        advBtn.onclick = () => {
          const p = ensureTtsPlatformProvider(preset);
          openProviderConfigDialog(p);
        };
        ctrlRow.appendChild(advBtn);
        card.appendChild(ctrlRow);

        const errLine = document.createElement("div");
        errLine.className = "vplat-err";
        errLine.textContent = (st && st.error) || "";
        errLine.style.display = errLine.textContent ? "" : "none";
        card.appendChild(errLine);

        bindBtn.onclick = async () => {
          const chId = curChVal();
          const ov = {};
          if (keyInp) ov.apiKey = keyInp.value.trim();
          if (appIdInp) ov.ttsAppId = appIdInp.value.trim();
          if (secretIdInp) ov.ttsSecretId = secretIdInp.value.trim();
          if (apiSecretInp) ov.ttsApiSecret = apiSecretInp.value.trim();
          if (preset.type === "tts_volc") ov.ttsChannel = chId || "v3";
          if (preset.type === "tts_minimax_mcp") {
            if (chId === "remote_mcp") {
              ov.mcpUrl = mcpUrlInp ? mcpUrlInp.value.trim() : "";
            } else {
              ov.mcpUrl = "";
              ov.baseUrl = chId === "global" ? "https://api.minimax.io" : "https://api.minimaxi.com";
            }
          }
          let missingMsg = "";
          if (preset.type === "tts_volc" && (!ov.ttsAppId || !ov.apiKey)) {
            missingMsg = "请先填写火山引擎 AppID 和 Access Token / API Key";
          } else if (preset.type === "tts_tencent" && (!ov.ttsSecretId || !ov.apiKey)) {
            missingMsg = "请先填写腾讯云 SecretId 和 SecretKey";
          } else if (preset.type === "tts_iflytek" && (!ov.ttsAppId || !ov.apiKey || !ov.ttsApiSecret)) {
            missingMsg = "请先填写完整的讯飞 AppID、API Key 与 API Secret";
          } else if (preset.type === "tts_minimax_mcp" && !ov.mcpUrl && !ov.apiKey) {
            missingMsg = chId === "remote_mcp" ? "请填写远程 MCP URL" : "请先填写 MiniMax API Key";
          } else if (preset.type !== "tts_minimax_mcp" && !ov.apiKey) {
            missingMsg = "请先点击「获取凭据 ↗」获取 API Key 并粘贴";
          }
          if (missingMsg) {
            errLine.textContent = I18n.t(missingMsg);
            errLine.style.display = "";
            toast(I18n.t(missingMsg), "warn");
            return;
          }

          const prov = ensureTtsPlatformProvider(preset, ov);
          bindBtn.disabled = true;
          const prevLabel = bindBtn.textContent;
          bindBtn.textContent = I18n.t("校验绑定中…");
          errLine.style.display = "none";
          try {
            const nextSt = await fetchTtsPlatformStatus(prov, true);
            if (nextSt && nextSt.loggedIn) {
              repaintSettingsProvTiles();
              paintHub();
              toast(I18n.t("已绑定语音平台：") + (prov.name || preset.shortName), "ok");
            } else {
              const msg = (nextSt && (nextSt.error || nextSt.message)) || I18n.t("绑定校验未通过");
              errLine.textContent = msg;
              errLine.style.display = "";
              toast(I18n.t("绑定失败：") + msg, "err");
            }
          } catch (e) {
            const msg = String((e && e.message) || e);
            errLine.textContent = msg;
            errLine.style.display = "";
            toast(I18n.t("绑定失败：") + msg, "err");
          } finally {
            bindBtn.disabled = false;
            bindBtn.textContent = prevLabel;
          }
        };
      }

      list.appendChild(card);
    }

    bodyEl.appendChild(list);
  };

  footEl.innerHTML = "";
  const refreshAllBtn = document.createElement("button");
  refreshAllBtn.type = "button";
  refreshAllBtn.className = "mini";
  refreshAllBtn.textContent = "↻ " + I18n.t("刷新全部");
  refreshAllBtn.onclick = async () => {
    refreshAllBtn.disabled = true;
    try {
      const jobs = [];
      for (const pr of TTS_PLATFORM_PRESETS) {
        const ex = findTtsPlatformProvider(pr);
        if (ex) jobs.push(fetchTtsPlatformStatus(ex, true));
      }
      if (jobs.length) await Promise.allSettled(jobs);
      paintHub();
      repaintSettingsProvTiles();
      toast(I18n.t("已刷新全部语音平台状态"), "ok");
    } finally {
      refreshAllBtn.disabled = false;
    }
  };
  const doneBtn = document.createElement("button");
  doneBtn.type = "button";
  doneBtn.className = "mini primary";
  doneBtn.textContent = I18n.t("完成");
  doneBtn.onclick = () => closeTtsPlatformHubDialog();
  footEl.appendChild(refreshAllBtn);
  footEl.appendChild(doneBtn);

  settingsTtsHubRepaint = paintHub;
  paintHub();
  host.classList.add("on");
  try {
    host.focus();
  } catch {}

  const initJobs = [];
  for (const pr of TTS_PLATFORM_PRESETS) {
    const ex = findTtsPlatformProvider(pr);
    if (ex) initJobs.push(fetchTtsPlatformStatus(ex, false));
  }
  if (initJobs.length) {
    Promise.allSettled(initJobs).then(() => {
      if (host.classList.contains("on") && settingsTtsHubRepaint === paintHub) {
        paintHub();
        repaintSettingsProvTiles();
      }
    });
  }
}

/* ── 语音平台账号详情弹窗（#ttsAcctDlg · persistent） ── */
function ensureTtsAcctDlg() {
  let host = document.getElementById("ttsAcctDlg");
  if (host) return host;
  host = document.createElement("div");
  host.id = "ttsAcctDlg";
  host.className = "mt-dialog video-acct-dlg";
  host.tabIndex = -1;
  host.innerHTML =
    '<div class="mt-dialog-box video-acct-box" role="dialog" aria-modal="true">' +
    '<div class="mt-dialog-head"><b id="ttsAcctTitle"></b>' +
    '<button type="button" class="ov-close-btn" id="ttsAcctCloseX" aria-label="关闭">✕</button>' +
    "</div>" +
    '<div class="mt-dialog-body" id="ttsAcctBody"></div>' +
    '<div class="mt-dialog-foot" id="ttsAcctFoot"></div>' +
    "</div>";
  document.body.appendChild(host);
  const cx = host.querySelector("#ttsAcctCloseX");
  if (cx) cx.onclick = () => closeTtsAccountDetailDialog();
  host.addEventListener("keydown", (ev) => {
    if (ev.key !== "Escape") return;
    ev.preventDefault();
    closeTtsAccountDetailDialog();
  });
  return host;
}

function closeTtsAccountDetailDialog() {
  const host = document.getElementById("ttsAcctDlg");
  if (host) host.classList.remove("on");
}

function openTtsAccountDetailDialog(prov) {
  if (!prov) return;
  const host = ensureTtsAcctDlg();
  const titleEl = host.querySelector("#ttsAcctTitle");
  const bodyEl = host.querySelector("#ttsAcctBody");
  const footEl = host.querySelector("#ttsAcctFoot");
  const meta = TTS_PLATFORM_META[prov.type] || {};
  titleEl.textContent = (prov.name || prov.type) + " · " + I18n.t("账号详情");

  const paintDetail = (st) => {
    bodyEl.innerHTML = "";
    const statusOk = !!(st && st.loggedIn);

    const addKv = (grid, label, value, accent) => {
      const box = document.createElement("div");
      box.className = "vacct-kv" + (accent ? " is-" + accent : "");
      const k = document.createElement("div");
      k.className = "vacct-k";
      k.textContent = label;
      const v = document.createElement("div");
      v.className = "vacct-v";
      v.textContent = value;
      box.append(k, v);
      grid.appendChild(box);
    };

    const sec1 = document.createElement("div");
    sec1.className = "vacct-sec";
    const s1Title = document.createElement("div");
    s1Title.className = "vacct-sec-title";
    s1Title.textContent = I18n.t("账号与接入信息");
    sec1.appendChild(s1Title);
    const g1 = document.createElement("div");
    g1.className = "vacct-grid";
    addKv(g1, I18n.t("绑定状态"), statusOk ? "✓ " + I18n.t("已绑定") : I18n.t("未绑定"), statusOk ? "daily" : "promo");
    addKv(g1, I18n.t("账号/凭据标识"), (st && st.account && st.account.name) || I18n.t("（未返回）"));
    addKv(g1, I18n.t("接入模式/通道"), (st && st.account && st.account.tier) || meta.modeTag || "API");
    addKv(g1, I18n.t("当前端点"), (st && st.endpoint) || prov.mcpUrl || prov.baseUrl || "—");
    addKv(g1, I18n.t("上次校验"), st && st.updatedAt ? new Date(st.updatedAt).toLocaleString() : I18n.t("刚刚"));
    sec1.appendChild(g1);
    bodyEl.appendChild(sec1);

    const sec2 = document.createElement("div");
    sec2.className = "vacct-sec";
    const s2Head = document.createElement("div");
    s2Head.className = "vacct-sec-head";
    const s2Title = document.createElement("div");
    s2Title.className = "vacct-sec-title";
    s2Title.textContent = I18n.t("连接状态与控制台");
    const s2Actions = document.createElement("div");
    s2Actions.style.cssText = "display:flex;gap:6px;align-items:center";
    const linkInfo = resolveProviderApiKeyUrl(prov.type, prov.baseUrl);
    if (linkInfo) {
      const siteBtn = document.createElement("button");
      siteBtn.type = "button";
      siteBtn.className = "mini";
      siteBtn.textContent = I18n.t("前往控制台 / 获取凭据 ↗");
      siteBtn.title = linkInfo.url;
      siteBtn.onclick = () => {
        try {
          if (window.api && window.api.openExternal) window.api.openExternal(linkInfo.url);
        } catch {}
      };
      s2Actions.appendChild(siteBtn);
    }
    const refreshBtn = document.createElement("button");
    refreshBtn.type = "button";
    refreshBtn.className = "mini";
    refreshBtn.textContent = "↻ " + I18n.t("刷新状态与余额");
    refreshBtn.onclick = async () => {
      refreshBtn.disabled = true;
      try {
        const nextSt = await fetchTtsPlatformStatus(prov, true);
        paintDetail(nextSt);
        repaintSettingsProvTiles();
        if (typeof settingsTtsHubRepaint === "function") settingsTtsHubRepaint();
        toast(I18n.t("账号状态与余额已刷新"), "ok");
      } finally {
        refreshBtn.disabled = false;
      }
    };
    s2Actions.appendChild(refreshBtn);
    s2Head.append(s2Title, s2Actions);
    sec2.appendChild(s2Head);

    const g2 = document.createElement("div");
    g2.className = "vacct-grid";
    addKv(g2, I18n.t("状态说明"), (st && (st.message || st.error)) || I18n.t("未检测"));
    addKv(g2, I18n.t("鉴权通道"), (st && st.authMode) || "cli");
    addKv(g2, I18n.t("预置音色数"), st && st.voiceCount ? String(st.voiceCount) : "—");
    if (st && st.toolCount != null) addKv(g2, I18n.t("远程 MCP 工具数"), String(st.toolCount));
    if (st && st.credits && typeof formatVideoPlatformQuotaSummary === "function") {
      const { detailRows } = formatVideoPlatformQuotaSummary(prov, st);
      for (const r of detailRows || []) {
        addKv(g2, r.label, r.value, r.accent || "");
      }
    }
    sec2.appendChild(g2);
    bodyEl.appendChild(sec2);

    const sec3 = document.createElement("div");
    sec3.className = "vacct-sec";
    const s3Title = document.createElement("div");
    s3Title.className = "vacct-sec-title";
    s3Title.textContent = I18n.t("模型与快捷操作");
    sec3.appendChild(s3Title);
    const models = (st && Array.isArray(st.models) && st.models.length ? st.models : prov.models) || [];
    const mWrap = document.createElement("div");
    mWrap.className = "vacct-models";
    if (models.length) {
      for (const m of models) {
        const chip = document.createElement("span");
        chip.className = "vacct-model-chip";
        chip.textContent = String(m);
        mWrap.appendChild(chip);
      }
    } else {
      mWrap.textContent = I18n.t("暂未同步到模型列表");
    }
    sec3.appendChild(mWrap);

    const opsRow = document.createElement("div");
    opsRow.className = "vacct-ops";
    const enLbl = document.createElement("label");
    enLbl.style.cssText = "display:inline-flex;align-items:center;gap:6px;font-size:12px;cursor:pointer";
    const enCb = document.createElement("input");
    enCb.type = "checkbox";
    enCb.checked = !prov.disabled;
    enCb.onchange = () => {
      prov.disabled = !enCb.checked;
      settingsSaved(0);
      repaintSettingsProvTiles();
    };
    enLbl.append(enCb, document.createTextNode(I18n.t("在模型选择器中启用")));
    opsRow.appendChild(enLbl);

    const priBtn = document.createElement("button");
    priBtn.type = "button";
    priBtn.className = "mini";
    priBtn.textContent = I18n.t("设为优先");
    priBtn.onclick = () => {
      const list = S.config && S.config.providers;
      if (!Array.isArray(list)) return;
      const idx = list.indexOf(prov);
      if (idx > 0) {
        list.splice(idx, 1);
        list.unshift(prov);
        settingsSaved(0);
        repaintSettingsProvTiles();
        toast(I18n.t("已设为优先使用：") + (prov.name || prov.type), "ok");
      }
    };
    const advBtn = document.createElement("button");
    advBtn.type = "button";
    advBtn.className = "mini";
    advBtn.textContent = I18n.t("高级配置（模型 / 通道 / URL）");
    advBtn.onclick = () => openProviderConfigDialog(prov);
    opsRow.append(priBtn, advBtn);
    sec3.appendChild(opsRow);
    bodyEl.appendChild(sec3);
  };

  footEl.innerHTML = "";
  const logoutBtn = document.createElement("button");
  logoutBtn.type = "button";
  logoutBtn.className = "mini danger";
  logoutBtn.style.marginRight = "auto";
  logoutBtn.textContent = I18n.t("解除绑定");
  logoutBtn.onclick = async () => {
    logoutBtn.disabled = true;
    try {
      await logoutTtsPlatformProvider(prov);
      closeTtsAccountDetailDialog();
      toast(I18n.t("已解除绑定：") + (prov.name || prov.type), "ok");
    } finally {
      logoutBtn.disabled = false;
    }
  };
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "mini primary";
  closeBtn.textContent = I18n.t("关闭");
  closeBtn.onclick = () => closeTtsAccountDetailDialog();
  footEl.append(logoutBtn, closeBtn);

  const cached = _ttsPlatformStatusCache.get(prov.id);
  paintDetail(cached ? cached.st : null);
  host.classList.add("on");
  try {
    host.focus();
  } catch {}

  if (!cached || !cached.st) {
    fetchTtsPlatformStatus(prov, false).then((nextSt) => {
      if (host.classList.contains("on")) {
        paintDetail(nextSt);
        repaintSettingsProvTiles();
      }
    });
  }
}

function materializeBuiltinVideoPreset(preset, opts) {
  const o = opts || {};
  const name = String(o.name || I18n.t(preset.name)).trim() || preset.name;
  const prov = {
    id: typeof uid === "function" ? uid("p") : "p_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    name,
    type: preset.type,
    baseUrl: String(o.baseUrl || preset.baseUrl || ""),
    api: preset.api,
    source: preset.id,
    apiKey: String(o.apiKey || "").trim(),
    models: (preset.models || []).map((m) => (typeof m === "string" ? m : m.id)),
  };
  if (preset.type === "video_happywan") {
    /* 内置通道一起带进配置：地址由通道决定，用户不用手填；老配置里被误填的
       workspaceId（曾经被粘成一条 URL）一律不带进来。 */
    const chId = happywanChannelById(o.videoChannel || preset.videoChannel) 
      ? String(o.videoChannel || preset.videoChannel)
      : HAPPYWAN_DEFAULT_CHANNEL;
    prov.videoChannel = chId;
    prov.baseUrl = happywanChannelById(chId).baseUrl;
  }
  if (preset.type === "video_kling_mcp") {
    const chId = klingMcpChannelById(o.videoChannel || preset.videoChannel)
      ? String(o.videoChannel || preset.videoChannel)
      : KLING_MCP_DEFAULT_CHANNEL;
    prov.videoChannel = chId;
    prov.baseUrl = klingMcpChannelById(chId).baseUrl;
    prov.apiKey = "";
  }
  if (AIGC_MCP_CHANNEL_MAP[preset.type]) {
    const chList = aigcChannelsFor(preset.type);
    const chId = String(o.videoChannel || preset.videoChannel || (chList[0] && chList[0].id) || "");
    const hit = chList.find((c) => c.id === chId) || chList[0];
    prov.videoChannel = hit ? hit.id : "custom";
    if (hit && hit.baseUrl) prov.baseUrl = hit.baseUrl;
    if (isOAuthOnlyVideoType(preset.type)) prov.apiKey = "";
  }
  if (preset.type === "video_magi2") {
    prov.videoEndpointMode = String(o.videoEndpointMode || preset.videoEndpointMode || "auto");
  }
  return prov;
}

/* ── 视频平台账号绑定元数据、状态缓存与额度解析 ── */
const VIDEO_PLATFORM_META = {
  video_bailian_mcp: {
    unit: "额度",
    modeTag: "官方 CLI (bl)",
    creditsUrl: "https://bailian.console.aliyun.com",
    desc: "阿里云百炼官方 bailian-cli (bl) 全模态共用入口（视频 / 图像 / 语音），浏览器 OAuth 免 Key 登录，支持 HappyWan / Wan 3.0 / Qwen-Image / Qwen-Audio TTS / CosyVoice。",
    keyPlaceholder: "",
  },
  video_minimax_mcp: {
    unit: "额度",
    modeTag: "官方 CLI (mmx)",
    creditsUrl: "https://platform.minimaxi.com",
    desc: "MiniMax 官方 mmx-cli 全模态共用入口（视频 / 图像 / 语音），设备码 OAuth 免 Key 登录，支持 MiniMax-H3 / Hailuo-2.3 / Speech-2.8 与实时 Token Plan 额度查询。",
    keyPlaceholder: "",
  },
  video_kling_mcp: {
    unit: "灵感值",
    modeTag: "OAuth MCP",
    creditsUrl: "https://klingai.com/app/membership/membership-plan?r=26",
    desc: "快手可灵官方远程 MCP，支持浏览器 OAuth 授权登录并实时查询灵感值与每日额度。",
    keyPlaceholder: "",
  },
  video_libtv_mcp: {
    unit: "积分",
    modeTag: "OAuth MCP",
    creditsUrl: "https://www.liblib.tv",
    supportsBalance: false,
    desc: "哩布哩布 LibTV 官方 MCP（mcp.liblib.tv），支持浏览器 OAuth 授权接入（MCP 暂未开放余额查询）。",
    keyPlaceholder: "",
  },
  video_jimeng_mcp: {
    unit: "积分",
    modeTag: "API / CLI / MCP",
    creditsUrl: "https://jimeng.jianying.com",
    apiKeyUrl: "https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey",
    apiKeyLabel: "获取方舟 Key ↗",
    desc: "即梦 AI 三通道融合：火山方舟 CLI（ark_cli，视频/图像/语音全模态共用，含 Seed Audio 1.5 / Seed-TTS 2.0）、火山方舟 API、即梦画布 CLI（dreamina-canvas，仅视频/图像）或远程 MCP URL。",
    keyPlaceholder: "输入火山方舟 API Key 或留空使用 CLI",
  },
  video_runninghub_mcp: {
    unit: "RH币",
    modeTag: "OAuth / Key MCP",
    creditsUrl: "https://www.runninghub.cn",
    apiKeyUrl: "https://www.runninghub.cn",
    apiKeyUrlGlobal: "https://www.runninghub.ai",
    apiKeyLabel: "获取 API Key ↗",
    desc: "RunningHub（rhTV）官方 MCP，支持浏览器 OAuth 登录或直接填 API Key。",
    keyPlaceholder: "可选：API Key（留空走 OAuth 登录）",
  },
  video_vidu_mcp: {
    unit: "积分",
    modeTag: "Token MCP",
    creditsUrl: "https://www.vidu.cn",
    apiKeyUrl: "https://platform.vidu.cn",
    apiKeyUrlGlobal: "https://platform.vidu.com",
    apiKeyLabel: "获取 Vidu Token ↗",
    supportsBalance: true,
    desc: "生数科技 Vidu，自动兼容开放平台 API Key（vda_ 开头，支持查余额与直接生成）与创作平台 MCP Token。",
    keyPlaceholder: "粘贴 Vidu API Key（vda_ 开头）或创作平台 MCP Token",
  },
  video_tapnow_mcp: {
    unit: "Tapies",
    modeTag: "OAuth MCP",
    creditsUrl: "https://app.tapnow.media",
    desc: "TapNow 官方国内直连 MCP（mcp.tapnow.media），浏览器 OAuth 授权后同步 Tapies 余额。",
    keyPlaceholder: "",
  },
  video_updream_mcp: {
    unit: "积分",
    modeTag: "CLI / MCP",
    creditsUrl: "https://www.updream.cn",
    apiKeyUrl: "https://www.updream.cn/settings?tab=apikeys",
    apiKeyLabel: "获取 Updream Key ↗",
    desc: "B 站 Updream 官方 updream CLI（支持一键自动安装），粘贴 sk- API Key 即可接入。",
    keyPlaceholder: "输入 sk- API Key（留空复用 ~/.updream/cli.json）",
  },
};

const VIDEO_PLATFORM_PRESETS = BUILTIN_VIDEO_PRESETS.filter((p) => isMcpVideoType(p.type));
const _videoPlatformStatusCache = new Map();
let settingsVideoHubRepaint = null;

function findVideoPlatformProvider(preset) {
  if (!preset) return null;
  const list = (S.config && Array.isArray(S.config.providers) && S.config.providers) || [];
  return (
    list.find((x) => x && (x.source === preset.id || x.type === preset.type)) || null
  );
}

function ensureVideoPlatformProvider(preset, overrides) {
  const ov = overrides || {};
  let prov = findVideoPlatformProvider(preset);
  if (!prov) {
    prov = materializeBuiltinVideoPreset(preset, ov);
    if (!S.config) S.config = {};
    if (!Array.isArray(S.config.providers)) S.config.providers = [];
    S.config.providers.push(prov);
    settingsSaved(0);
    return prov;
  }
  let changed = false;
  if (ov.videoChannel !== undefined && ov.videoChannel !== prov.videoChannel) {
    prov.videoChannel = ov.videoChannel;
    changed = true;
  }
  if (ov.baseUrl !== undefined && ov.baseUrl !== prov.baseUrl) {
    prov.baseUrl = ov.baseUrl;
    changed = true;
  }
  if (
    prov.type === "video_tapnow_mcp" &&
    /^https?:\/\/mcp\.tapnow\.ai(\/|$)/i.test(String(prov.baseUrl || ""))
  ) {
    prov.baseUrl = String(prov.baseUrl).replace(/^https?:\/\/mcp\.tapnow\.ai/i, "https://mcp.tapnow.media");
    changed = true;
  }
  if (ov.apiKey !== undefined && ov.apiKey !== prov.apiKey) {
    prov.apiKey = ov.apiKey;
    changed = true;
  }
  if (changed) settingsSaved(0);
  return prov;
}

function syncModelsIntoVideoProvider(prov, models, meta, opts) {
  if (opts && opts.isFallback && Array.isArray(prov && prov.models) && prov.models.length > 0) {
    return false;
  }
  const live = Array.isArray(models)
    ? models.map((m) => String(m || "").trim()).filter(Boolean)
    : [];
  if (!live.length || !prov) return false;
  const cur = Array.isArray(prov.models) ? prov.models.map(String) : [];
  const liveSet = new Set(live);
  const kept = cur.filter((m) => liveSet.has(m));
  const added = live.filter((m) => !kept.includes(m));
  const next = kept.concat(added);
  let changed = JSON.stringify(cur) !== JSON.stringify(next);
  if (changed) prov.models = next;
  if (Array.isArray(meta) && meta.length) {
    const prevKinds = prov.modelKinds && typeof prov.modelKinds === "object" ? prov.modelKinds : {};
    const nextKinds = {};
    for (const m of meta) {
      if (!m || !m.id) continue;
      const id = String(m.id).trim();
      if (!liveSet.has(id)) continue;
      if (m.kind === "image" || m.image === true) nextKinds[id] = "image";
      else if (m.kind === "video" || m.video === true) nextKinds[id] = "video";
    }
    if (JSON.stringify(prevKinds) !== JSON.stringify(nextKinds)) {
      if (Object.keys(nextKinds).length) prov.modelKinds = nextKinds;
      else delete prov.modelKinds;
      changed = true;
    }
  }
  if (changed) {
    settingsSaved(0);
    return true;
  }
  return false;
}

const VIDEO_ACCT_SECRET_KEY_RE = /token|secret|apikey|api_key|password|cookie|authorization/i;

function sanitizeAcctPlainObj(obj, maxDepth = 2) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj) || maxDepth < 0) return null;
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (VIDEO_ACCT_SECRET_KEY_RE.test(k)) continue;
    if (v === undefined || v === null || typeof v === "function") continue;
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
      out[k] = v;
    } else if (typeof v === "object" && !Array.isArray(v) && maxDepth > 0) {
      const sub = sanitizeAcctPlainObj(v, maxDepth - 1);
      if (sub && Object.keys(sub).length) out[k] = sub;
    }
  }
  return Object.keys(out).length ? out : null;
}

function sanitizeVideoAcctCache(st) {
  if (!st || (!st.loggedIn && !st.expired)) return null;
  const out = {
    ok: true,
    loggedIn: !!st.loggedIn,
  };
  if (st.expired) out.expired = true;
  if (st.authMode) out.authMode = String(st.authMode);
  if (st.channel) out.channel = String(st.channel);
  if (st.endpoint) out.endpoint = String(st.endpoint);
  if (typeof st.cliInstalled === "boolean") out.cliInstalled = st.cliInstalled;
  const acct = sanitizeAcctPlainObj(st.account, 2);
  if (acct) out.account = acct;
  const credits = sanitizeAcctPlainObj(st.credits, 2);
  if (credits) out.credits = credits;
  out.cachedAt = Date.now();
  return out;
}

function acctCacheSemanticJson(obj) {
  if (!obj || typeof obj !== "object") return "";
  const clone = Object.assign({}, obj);
  delete clone.cachedAt;
  return JSON.stringify(clone);
}

function persistVideoPlatformAcctCache(prov, st) {
  if (!prov || !st) return false;
  if (st.loggedIn || st.expired) {
    const next = sanitizeVideoAcctCache(st);
    if (!next) return false;
    if (acctCacheSemanticJson(prov.acctCache) === acctCacheSemanticJson(next)) return false;
    prov.acctCache = next;
    settingsSaved(0);
    return true;
  }
  if (st.ok !== false && !st.loggedIn && !st.expired && !st.fallbackNoIpc) {
    if (prov.acctCache) {
      delete prov.acctCache;
      settingsSaved(0);
      return true;
    }
  }
  return false;
}

function hydrateVideoPlatformCacheFromConfig(providers) {
  if (!Array.isArray(providers)) return;
  for (const item of providers) {
    const prov = item && item.p ? item.p : item;
    if (!prov || !prov.id) continue;
    if (_videoPlatformStatusCache.has(prov.id)) continue;
    const ac = prov.acctCache;
    if (ac && typeof ac === "object" && (ac.loggedIn || ac.expired)) {
      _videoPlatformStatusCache.set(prov.id, {
        st: Object.assign({ ok: true, fromCache: true }, ac),
        fetchedAt: 0,
      });
    }
  }
}

async function fetchVideoPlatformStatus(prov, forceRefresh) {
  if (!prov) return null;
  if (
    prov.type === "video_tapnow_mcp" &&
    /^https?:\/\/mcp\.tapnow\.ai(\/|$)/i.test(String(prov.baseUrl || ""))
  ) {
    prov.baseUrl = String(prov.baseUrl).replace(/^https?:\/\/mcp\.tapnow\.ai/i, "https://mcp.tapnow.media");
    settingsSaved(0);
  }
  const isKling = prov.type === "video_kling_mcp";
  const hasApi = isKling
    ? !!(window.api && window.api.klingMcpStatus)
    : !!(window.api && window.api.videoMcpStatus);
  if (!hasApi) {
    const fallback = {
      ok: true,
      loggedIn: false,
      fallbackNoIpc: true,
      endpoint: prov.baseUrl || prov.videoChannel || "",
      models: Array.isArray(prov.models) ? prov.models.slice() : [],
    };
    _videoPlatformStatusCache.set(prov.id, { st: fallback, fetchedAt: Date.now() });
    return fallback;
  }
  try {
    const payload = isKling
      ? {
          providerId: prov.id,
          baseUrl: prov.baseUrl,
          videoChannel: prov.videoChannel,
          refresh: !!forceRefresh,
        }
      : {
          type: prov.type,
          providerId: prov.id,
          baseUrl: prov.baseUrl,
          videoChannel: prov.videoChannel,
          apiKey: prov.apiKey || "",
          refresh: !!forceRefresh,
        };
    const st = isKling
      ? await window.api.klingMcpStatus(payload)
      : await window.api.videoMcpStatus(payload);
    const norm = st || { ok: false, loggedIn: false };
    if (
      norm.ok === false &&
      !norm.loggedIn &&
      !norm.expired &&
      prov.acctCache &&
      (prov.acctCache.loggedIn || prov.acctCache.expired)
    ) {
      const kept = Object.assign(
        { ok: true, fromCache: true, stale: true, lastError: norm.error || "" },
        prov.acctCache,
      );
      _videoPlatformStatusCache.set(prov.id, { st: kept, fetchedAt: Date.now() });
      return kept;
    }
    _videoPlatformStatusCache.set(prov.id, { st: norm, fetchedAt: Date.now() });
    persistVideoPlatformAcctCache(prov, norm);
    if (norm.loggedIn && Array.isArray(norm.models) && norm.models.length) {
      syncModelsIntoVideoProvider(prov, norm.models, norm.meta, {
        isFallback: !!norm.modelsFromFallback,
      });
    }
    return norm;
  } catch (err) {
    const errMsg = String((err && err.message) || err);
    if (prov.acctCache && (prov.acctCache.loggedIn || prov.acctCache.expired)) {
      const kept = Object.assign(
        { ok: true, fromCache: true, stale: true, lastError: errMsg },
        prov.acctCache,
      );
      _videoPlatformStatusCache.set(prov.id, { st: kept, fetchedAt: Date.now() });
      return kept;
    }
    const failSt = {
      ok: false,
      loggedIn: false,
      error: errMsg,
    };
    _videoPlatformStatusCache.set(prov.id, { st: failSt, fetchedAt: Date.now() });
    return failSt;
  }
}

async function logoutVideoPlatformProvider(prov) {
  if (!prov) return;
  const isKling = prov.type === "video_kling_mcp";
  try {
    if (isKling && window.api && window.api.klingMcpLogout) {
      await window.api.klingMcpLogout({
        providerId: prov.id,
        baseUrl: prov.baseUrl,
        videoChannel: prov.videoChannel,
      });
    } else if (!isKling && window.api && window.api.videoMcpLogout) {
      await window.api.videoMcpLogout({
        type: prov.type,
        providerId: prov.id,
        baseUrl: prov.baseUrl,
        videoChannel: prov.videoChannel,
      });
    }
  } catch {}
  let changed = false;
  if (!isOAuthOnlyVideoType(prov.type) && prov.apiKey) {
    prov.apiKey = "";
    changed = true;
  }
  if (prov.acctCache) {
    delete prov.acctCache;
    changed = true;
  }
  if (changed) settingsSaved(0);
  _videoPlatformStatusCache.set(prov.id, {
    st: { ok: true, loggedIn: false },
    fetchedAt: Date.now(),
  });
  repaintSettingsProvTiles();
  if (typeof settingsVideoHubRepaint === "function") {
    try {
      settingsVideoHubRepaint();
    } catch {}
  }
}

function fmtQuotaNum(v) {
  if (v === undefined || v === null || v === "") return "";
  const s = String(v).trim();
  const n = Number(s);
  if (Number.isFinite(n) && /^-?\d+(\.\d+)?$/.test(s)) {
    return Number.isInteger(n) ? n.toLocaleString() : String(n);
  }
  return s;
}

function findCreditValDeep(obj, keys, maxDepth = 3) {
  if (!obj || typeof obj !== "object" || maxDepth < 0) return "";
  for (const k of keys) {
    if (obj[k] !== undefined && obj[k] !== null && String(obj[k]).trim() !== "") {
      if (typeof obj[k] === "number" || typeof obj[k] === "string") return String(obj[k]).trim();
    }
  }
  for (const [k, v] of Object.entries(obj)) {
    if (/token|secret|apikey|api_key|password|cookie|authorization/i.test(k)) continue;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const hit = findCreditValDeep(v, keys, maxDepth - 1);
      if (hit !== "") return hit;
    }
  }
  return "";
}

function findCreditNumByRegex(obj, re, maxDepth = 3) {
  if (!obj || typeof obj !== "object" || maxDepth < 0) return "";
  const skipMeta = /^(?:user_?id|id|code|status|version|limit|count|port|time|timestamp|at|max|min|membership.*|tier.*)$/i;
  for (const [k, v] of Object.entries(obj)) {
    if (/token|secret|apikey|api_key|password|cookie|authorization/i.test(k) || skipMeta.test(k)) continue;
    if (re.test(k) && (typeof v === "number" || (typeof v === "string" && /^-?\d+(?:\.\d+)?$/.test(v.trim())))) {
      return String(v).trim();
    }
  }
  for (const [k, v] of Object.entries(obj)) {
    if (/token|secret|apikey|api_key|password|cookie|authorization/i.test(k)) continue;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const hit = findCreditNumByRegex(v, re, maxDepth - 1);
      if (hit !== "") return hit;
    }
  }
  return "";
}

function formatVideoPlatformQuotaSummary(prov, st) {
  const meta = (prov && VIDEO_PLATFORM_META[prov.type]) || {};
  const cr = st && st.credits && typeof st.credits === "object" ? st.credits : null;
  const unit = (cr && cr.unit) || meta.unit || I18n.t("积分");
  const pills = [];
  const detailRows = [];
  const extraPairs = [];

  if (cr) {
    let dailyVal = findCreditValDeep(cr, [
      "daily",
      "dailyRemainCredits",
      "daily_remain_credits",
      "dailyFreeCredits",
      "daily_free_credits",
      "dailyCredits",
      "daily_credits",
      "todayCredits",
      "today_credits",
      "dailyRemaining",
      "daily_remaining",
      "freeDaily",
      "dailyTapies",
      "daily_tapies",
    ]);
    const freeVal = findCreditValDeep(cr, [
      "free",
      "freeQuotaRemaining",
      "free_quota_remaining",
      "freeRemainCredits",
      "free_remain_credits",
      "giftRemainCredits",
      "gift_remain_credits",
      "freeCredits",
      "free_credits",
      "freeCredit",
      "giftCredits",
      "gift_credits",
      "bonusCredits",
      "bonus_credits",
      "exclusiveCredits",
      "exclusive_credits",
      "promoCredits",
      "promo_credits",
      "activityCredits",
      "activity_credits",
      "freeTapies",
      "free_tapies",
      "freeQuota",
      "free_quota",
    ]);
    let mainVal = findCreditValDeep(cr, [
      "availableRemainCredits",
      "available_remain_credits",
      "availableCredits",
      "available_credits",
      "remainCredits",
      "remain_credits",
      "remainingCredits",
      "remaining_credits",
      "balanceCredits",
      "balance_credits",
      "permanentCredits",
      "permanent_credits",
      "creditBalance",
      "credit_balance",
      "creditsBalance",
      "credits_balance",
      "tapiesBalance",
      "tapies_balance",
      "remainingTapies",
      "remaining_tapies",
      "availableTapies",
      "available_tapies",
      "totalTapies",
      "total_tapies",
      "tapies",
      "rhCoin",
      "rh_coin",
      "coinBalance",
      "coin_balance",
      "totalCredits",
      "total_credits",
      "generalCredits",
      "general_credits",
      "credits",
      "balance",
      "points",
      "quota",
    ]);
    if (!dailyVal) {
      dailyVal = findCreditNumByRegex(cr, /(?:daily|today).*(?:credit|point|coin|tapie|quota|free)/i, 3);
    }
    if (!mainVal) {
      mainVal = findCreditNumByRegex(
        cr,
        /(?:remain|avail|left|curr|total|usable|wallet|balance).*(?:credit|point|coin|tapie|balance|quota)|(?:credit|point|coin|tapie|balance|quota).*(?:remain|avail|left|balance)/i,
        3,
      );
    }
    const frozenVal = findCreditValDeep(cr, ["frozen", "frozenCredits", "frozen_credits"]);
    const monthlyVal = findCreditValDeep(cr, ["monthly", "monthlyCredits", "monthly_credits", "monthlyRemaining", "monthly_remaining"]);
    const monthlyLimit = findCreditValDeep(cr, ["monthlyLimit", "monthly_limit"]);
    const promoVal = findCreditValDeep(cr, ["promo", "promotion", "discount", "benefit", "coupon", "vipBenefit"]);
    const expiresVal = findCreditValDeep(cr, ["expiresAt", "expireAt", "expires_at", "expireTime", "resetAt", "reset_at"]);

    if (dailyVal !== "") {
      const f = fmtQuotaNum(dailyVal);
      pills.push({ text: I18n.t("每日 ") + f, kind: "daily", title: I18n.t("每日免费 / 赠送额度") });
      detailRows.push({ label: I18n.t("每日额度"), value: f + " " + unit, accent: "daily" });
    }
    if (freeVal !== "") {
      const f = fmtQuotaNum(freeVal);
      pills.push({ text: I18n.t("赠送 ") + f, kind: "daily", title: I18n.t("赠送 / 专属额度") });
      detailRows.push({ label: I18n.t("赠送/专属额度"), value: f + " " + unit, accent: "daily" });
    }
    if (promoVal !== "") {
      pills.push({ text: String(promoVal), kind: "promo", title: I18n.t("优惠 / 活动信息") });
      detailRows.push({ label: I18n.t("优惠/权益"), value: String(promoVal), accent: "promo" });
    }
    if (mainVal !== "") {
      const f = fmtQuotaNum(mainVal);
      pills.push({ text: unit + " " + f, kind: "main", title: I18n.t("当前可用总余额") });
      detailRows.push({ label: I18n.t("可用余额"), value: f + " " + unit, accent: "main" });
    }
    if (frozenVal !== "" && Number(frozenVal) > 0) {
      detailRows.push({ label: I18n.t("冻结额度"), value: fmtQuotaNum(frozenVal) + " " + unit });
    }
    if (monthlyVal !== "") {
      const mTxt = monthlyLimit
        ? fmtQuotaNum(monthlyVal) + " / " + fmtQuotaNum(monthlyLimit)
        : fmtQuotaNum(monthlyVal);
      detailRows.push({ label: I18n.t("月度额度"), value: mTxt + " " + unit });
    }
    if (expiresVal !== "") {
      detailRows.push({ label: I18n.t("重置/过期时间"), value: String(expiresVal) });
    }

    const packs = cr.resourcePacks || cr.creditPacks || cr.packages || cr.items;
    if (Array.isArray(packs)) {
      packs.slice(0, 8).forEach((pk, idx) => {
        if (!pk || typeof pk !== "object") return;
        const pkName = String(pk.name || pk.title || pk.type || I18n.t("资源包 ") + (idx + 1));
        const pkVal = pk.remaining ?? pk.balance ?? pk.credits ?? pk.amount ?? pk.available;
        const pkExp = pk.expireAt || pk.expireTime || pk.expires_at || "";
        const valText =
          pkVal !== undefined && pkVal !== null
            ? fmtQuotaNum(pkVal) + " " + unit + (pkExp ? "（" + pkExp + "）" : "")
            : JSON.stringify(pk).slice(0, 80);
        detailRows.push({ label: pkName, value: valText, accent: /daily|free|gift|每日|赠送/i.test(pkName) ? "daily" : "" });
      });
    }

    const rawObj = cr.raw && typeof cr.raw === "object" && !Array.isArray(cr.raw) ? cr.raw : cr;
    const skipKeys = new Set([
      "unit",
      "raw",
      "balance",
      "daily",
      "free",
      "monthly",
      "monthlyLimit",
      "promo",
      "expiresAt",
      "availableCredits",
      "availableRemainCredits",
      "available_remain_credits",
      "balanceCredits",
      "balance_credits",
      "frozenCredits",
      "frozen_credits",
      "creditBalance",
      "credit_balance",
      "creditsBalance",
      "freeQuotaRemaining",
      "dailyFreeCredits",
      "daily_free_credits",
      "dailyCredits",
      "membershipType",
      "membershipTypeDescription",
      "userId",
      "user_id",
      "resourcePacks",
      "creditPacks",
      "packages",
      "items",
    ]);
    for (const [k, v] of Object.entries(rawObj)) {
      if (skipKeys.has(k) || /token|secret|apikey|api_key|password|cookie|authorization/i.test(k)) continue;
      if (v === null || v === undefined || v === "") continue;
      const valStr = typeof v === "object" ? JSON.stringify(v).slice(0, 100) : String(v);
      extraPairs.push({ key: k, value: valStr });
      if (extraPairs.length >= 10) break;
    }
  }

  if (!pills.length) {
    if (meta.supportsBalance === false) {
      pills.push({
        text: I18n.t("MCP 暂不支持查额"),
        kind: "muted",
        title: I18n.t("该平台官方 MCP 暂未开放实时余额查询，可在详情弹窗中直达官网查看"),
      });
    } else {
      const modelCnt =
        (st && Array.isArray(st.models) && st.models.length) ||
        (prov && Array.isArray(prov.models) && prov.models.length) ||
        0;
      pills.push({
        text: modelCnt ? I18n.t("已接入 · ") + modelCnt + I18n.t(" 模型") : I18n.t("已绑定"),
        kind: "muted",
      });
    }
  }
  return { pills, detailRows, extraPairs };
}

function appendVideoQuotaPills(container, prov, st) {
  const { pills } = formatVideoPlatformQuotaSummary(prov, st);
  for (const pill of pills) {
    const el = document.createElement("span");
    el.className = "prov-quota-pill " + (pill.kind || "muted");
    el.textContent = pill.text;
    if (pill.title) el.title = pill.title;
    container.appendChild(el);
  }
}

/* ── 视频平台接入中心（#videoPlatformDlg · persistent） ── */
function ensureVideoPlatformDlg() {
  let host = document.getElementById("videoPlatformDlg");
  if (host) return host;
  host = document.createElement("div");
  host.id = "videoPlatformDlg";
  host.className = "mt-dialog video-platform-dlg";
  host.tabIndex = -1;
  host.innerHTML =
    '<div class="mt-dialog-box video-platform-box" role="dialog" aria-modal="true">' +
    '<div class="mt-dialog-head"><b id="videoPlatTitle"></b>' +
    '<button type="button" class="ov-close-btn" id="videoPlatCloseX" aria-label="关闭">✕</button>' +
    "</div>" +
    '<div class="mt-dialog-body" id="videoPlatBody"></div>' +
    '<div class="mt-dialog-foot" id="videoPlatFoot"></div>' +
    "</div>";
  document.body.appendChild(host);
  const cx = host.querySelector("#videoPlatCloseX");
  if (cx) cx.onclick = () => closeVideoPlatformHubDialog();
  host.addEventListener("keydown", (ev) => {
    if (ev.key !== "Escape") return;
    ev.preventDefault();
    closeVideoPlatformHubDialog();
  });
  return host;
}

function closeVideoPlatformHubDialog() {
  const host = document.getElementById("videoPlatformDlg");
  if (host) host.classList.remove("on");
  settingsVideoHubRepaint = null;
  repaintSettingsProvTiles();
}

function openVideoPlatformHubDialog() {
  const host = ensureVideoPlatformDlg();
  const titleEl = host.querySelector("#videoPlatTitle");
  const bodyEl = host.querySelector("#videoPlatBody");
  const footEl = host.querySelector("#videoPlatFoot");
  titleEl.textContent = I18n.t("视频平台接入与账号绑定（MCP / CLI）");

  const paintHub = () => {
    hydrateVideoPlatformCacheFromConfig((S.config && S.config.providers) || []);
    bodyEl.innerHTML = "";
    const intro = document.createElement("div");
    intro.className = "settings-hint";
    intro.style.margin = "0 0 10px";
    intro.textContent = I18n.t(
      "已登录的平台会自动显示在外部「账号绑定」列表中，并透出余额与每日额度。未登录的平台可在此直接接入 MCP 或 CLI。",
    );
    bodyEl.appendChild(intro);

    const list = document.createElement("div");
    list.className = "vplat-list";

    for (const preset of VIDEO_PLATFORM_PRESETS) {
      const meta = VIDEO_PLATFORM_META[preset.type] || {};
      const existing = findVideoPlatformProvider(preset);
      const cached = existing ? _videoPlatformStatusCache.get(existing.id) : null;
      const st = cached ? cached.st : null;
      const isLoggedIn = !!(st && st.loggedIn);
      const isExpired = !!(st && st.expired);

      const card = document.createElement("div");
      card.className = "vplat-card" + (isLoggedIn ? " is-on" : "");
      card.dataset.platformType = preset.type;

      const head = document.createElement("div");
      head.className = "vplat-head";
      const nameWrap = document.createElement("div");
      nameWrap.className = "vplat-title-wrap";
      const nameEl = document.createElement("b");
      nameEl.className = "vplat-name";
      nameEl.textContent = I18n.t(preset.shortName || preset.name);
      const modeTag = document.createElement("span");
      modeTag.className = "vplat-mode-tag";
      modeTag.textContent = meta.modeTag || "MCP";
      nameWrap.appendChild(nameEl);
      nameWrap.appendChild(modeTag);
      head.appendChild(nameWrap);

      const badge = document.createElement("span");
      badge.className = "vplat-badge " + (isLoggedIn ? "is-on" : isExpired ? "is-warn" : "is-off");
      badge.textContent = isLoggedIn
        ? "✓ " + I18n.t("已登录")
        : isExpired
          ? I18n.t("授权已过期")
          : st && st.cliInstalled === false
            ? I18n.t("可自动安装")
            : I18n.t("未登录");
      head.appendChild(badge);
      card.appendChild(head);

      const desc = document.createElement("div");
      desc.className = "vplat-desc";
      desc.textContent = I18n.t(meta.desc || preset.name);
      card.appendChild(desc);

      if (isLoggedIn && existing) {
        const acctRow = document.createElement("div");
        acctRow.className = "vplat-logged-row";
        const acctText = document.createElement("span");
        acctText.className = "vplat-acct-text";
        const aParts = [];
        if (st.account && st.account.name) aParts.push(String(st.account.name));
        if (st.account && st.account.tier) aParts.push(String(st.account.tier));
        acctText.textContent = aParts.join(" · ") || I18n.t("账号已授权");
        acctRow.appendChild(acctText);

        const qWrap = document.createElement("div");
        qWrap.className = "prov-acct-quotas";
        appendVideoQuotaPills(qWrap, existing, st);
        acctRow.appendChild(qWrap);
        card.appendChild(acctRow);

        const btnRow = document.createElement("div");
        btnRow.className = "vplat-controls";
        const detailBtn = document.createElement("button");
        detailBtn.type = "button";
        detailBtn.className = "mini primary";
        detailBtn.textContent = I18n.t("查看详情");
        detailBtn.onclick = () => openVideoAccountDetailDialog(existing);
        const logoutBtn = document.createElement("button");
        logoutBtn.type = "button";
        logoutBtn.className = "mini";
        logoutBtn.textContent = I18n.t("退出登录");
        logoutBtn.onclick = async () => {
          logoutBtn.disabled = true;
          try {
            await logoutVideoPlatformProvider(existing);
            toast(I18n.t("已退出登录：") + (existing.name || preset.shortName), "ok");
          } finally {
            logoutBtn.disabled = false;
          }
        };
        btnRow.appendChild(detailBtn);
        btnRow.appendChild(logoutBtn);
        card.appendChild(btnRow);
      } else {
        const ctrlRow = document.createElement("div");
        ctrlRow.className = "vplat-controls";
        const chList =
          preset.type === "video_kling_mcp"
            ? KLING_MCP_CHANNELS
            : aigcChannelsFor(preset.type);
        let chSel = null;
        if (chList && chList.length > 1) {
          chSel = document.createElement("select");
          chSel.className = "vplat-ch-sel";
          for (const c of chList) {
            const o = document.createElement("option");
            o.value = c.id;
            o.textContent = I18n.t(c.name || c.id);
            chSel.appendChild(o);
          }
          chSel.value =
            (existing && existing.videoChannel) ||
            preset.videoChannel ||
            (chList[0] && chList[0].id) ||
            "";
          ctrlRow.appendChild(chSel);
        }

        const keyInp = document.createElement("input");
        keyInp.type = "password";
        keyInp.className = "vplat-key-inp";
        keyInp.placeholder = I18n.t(meta.keyPlaceholder || "API Key / Token");
        keyInp.value = (existing && existing.apiKey) || "";
        ctrlRow.appendChild(keyInp);

        const keyLinkBtn = document.createElement("button");
        keyLinkBtn.type = "button";
        keyLinkBtn.className = "mini vplat-key-link";
        keyLinkBtn.textContent = I18n.t(meta.apiKeyLabel || "获取 Key ↗");
        keyLinkBtn.style.display = "none";
        ctrlRow.appendChild(keyLinkBtn);

        const loginBtn = document.createElement("button");
        loginBtn.type = "button";
        loginBtn.className = "mini primary vplat-login-btn";
        const cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = "mini";
        cancelBtn.textContent = I18n.t("取消");
        cancelBtn.style.display = "none";
        const advBtn = document.createElement("button");
        advBtn.type = "button";
        advBtn.className = "mini";
        advBtn.textContent = I18n.t("高级配置");
        advBtn.onclick = () => {
          const p = ensureVideoPlatformProvider(preset);
          openProviderConfigDialog(p);
        };

        const curChVal = () => (chSel ? chSel.value : preset.videoChannel || "");
        const resolveKeyUrl = (chId) => {
          if (!meta.apiKeyUrl) return "";
          if (chId === "global" && meta.apiKeyUrlGlobal) return meta.apiKeyUrlGlobal;
          return meta.apiKeyUrl;
        };
        const syncCardInputs = () => {
          const chId = curChVal();
          const showKey =
            preset.type === "video_vidu_mcp" ||
            preset.type === "video_runninghub_mcp" ||
            (preset.type === "video_jimeng_mcp" && (chId === "ark" || chId === "remote_mcp")) ||
            preset.type === "video_updream_mcp";
          keyInp.style.display = showKey ? "" : "none";
          const kUrl = showKey ? resolveKeyUrl(chId) : "";
          keyLinkBtn.style.display = kUrl ? "" : "none";
          if (kUrl) {
            keyLinkBtn.title = kUrl;
            keyLinkBtn.onclick = () => {
              try {
                if (window.api && window.api.openExternal) window.api.openExternal(kUrl);
              } catch {}
            };
          }
          const needsInstall = !!(st && st.cliInstalled === false);
          if (preset.type === "video_vidu_mcp" || (preset.type === "video_jimeng_mcp" && chId === "ark")) {
            loginBtn.textContent = I18n.t("保存并接入");
          } else if (preset.type === "video_jimeng_mcp" && (chId === "cli" || chId === "ark_cli")) {
            loginBtn.textContent = needsInstall ? I18n.t("自动安装并登录") : I18n.t("浏览器登录并接入");
          } else if (preset.type === "video_updream_mcp" && chId === "cli") {
            loginBtn.textContent = needsInstall ? I18n.t("自动安装并接入") : I18n.t("校验并接入");
          } else if (isOAuthOnlyVideoType(preset.type) && needsInstall) {
            loginBtn.textContent = I18n.t("自动安装并登录");
          } else {
            loginBtn.textContent = I18n.t("登录并接入");
          }
        };
        if (chSel) chSel.onchange = syncCardInputs;
        syncCardInputs();

        const hintLine = document.createElement("div");
        hintLine.className = "settings-hint";
        hintLine.style.margin = "0";
        const errLine = document.createElement("div");
        errLine.className = "vplat-err";
        errLine.textContent = (st && st.error) || "";
        errLine.style.display = errLine.textContent ? "" : "none";
        hintLine.textContent = st && st.hint && !errLine.textContent ? String(st.hint) : "";
        hintLine.style.display = hintLine.textContent ? "" : "none";

        loginBtn.onclick = async () => {
          const chId = curChVal();
          const chHit = (chList || []).find((c) => c.id === chId);
          const ov = {};
          if (chId) ov.videoChannel = chId;
          if (chHit && chHit.baseUrl) ov.baseUrl = chHit.baseUrl;
          else if (preset.type === "video_updream_mcp" && chId === "cli") ov.baseUrl = "";
          if (keyInp.style.display !== "none" && keyInp.value.trim()) {
            ov.apiKey = keyInp.value.trim();
          }
          const prov = ensureVideoPlatformProvider(preset, ov);
          loginBtn.disabled = true;
          const prevLabel = loginBtn.textContent;
          loginBtn.textContent =
            st && st.cliInstalled === false ? I18n.t("正在自动安装并接入…") : I18n.t("接入中…");
          cancelBtn.style.display = isOAuthOnlyVideoType(preset.type) ? "" : "none";
          errLine.style.display = "none";
          hintLine.style.display = "none";
          try {
            let nextSt = null;
            if (preset.type === "video_kling_mcp") {
              if (!window.api || !window.api.klingMcpLogin) {
                throw new Error(I18n.t("当前版本不支持可灵 OAuth 登录"));
              }
              nextSt = await window.api.klingMcpLogin({
                providerId: prov.id,
                baseUrl: prov.baseUrl,
                videoChannel: prov.videoChannel,
              });
            } else if (
              preset.type === "video_vidu_mcp" ||
              (preset.type === "video_jimeng_mcp" && chId === "ark") ||
              (preset.type === "video_runninghub_mcp" && ov.apiKey)
            ) {
              if (!ov.apiKey && !prov.apiKey) {
                throw new Error(I18n.t("请先点击「获取」复制 API Key / Token 并粘贴"));
              }
              nextSt = await fetchVideoPlatformStatus(prov, true);
              if (nextSt && nextSt.ok === false && nextSt.error) {
                throw new Error(nextSt.error);
              }
            } else {
              if (!window.api || !window.api.videoMcpLogin) {
                throw new Error(I18n.t("当前版本不支持该平台 MCP / CLI 登录"));
              }
              nextSt = await window.api.videoMcpLogin({
                type: prov.type,
                providerId: prov.id,
                baseUrl: prov.baseUrl,
                videoChannel: prov.videoChannel,
                apiKey: prov.apiKey || "",
              });
            }
            if (nextSt && nextSt.loggedIn) {
              _videoPlatformStatusCache.set(prov.id, { st: nextSt, fetchedAt: Date.now() });
              persistVideoPlatformAcctCache(prov, nextSt);
              if (Array.isArray(nextSt.models) && nextSt.models.length) {
                syncModelsIntoVideoProvider(prov, nextSt.models, nextSt.meta);
              }
              repaintSettingsProvTiles();
              paintHub();
              toast(I18n.t("已接入平台：") + (prov.name || preset.shortName), "ok");
            } else if (nextSt && nextSt.needsApiKey) {
              _videoPlatformStatusCache.set(prov.id, {
                st: Object.assign({ ok: true, cliInstalled: true, loggedIn: false }, nextSt),
                fetchedAt: Date.now(),
              });
              paintHub();
              toast(String(nextSt.error || I18n.t("请填写 API Key 后再接入")), "warn");
            } else {
              const msg = (nextSt && nextSt.error) || I18n.t("登录未完成");
              _videoPlatformStatusCache.set(prov.id, {
                st: Object.assign({ ok: false, loggedIn: false }, nextSt || {}, { error: msg }),
                fetchedAt: Date.now(),
              });
              errLine.textContent = msg;
              errLine.style.display = "";
              toast(I18n.t("接入失败：") + msg, "err");
            }
          } catch (e) {
            const msg = String((e && e.message) || e);
            errLine.textContent = msg;
            errLine.style.display = "";
            toast(I18n.t("接入失败：") + msg, "err");
          } finally {
            loginBtn.disabled = false;
            loginBtn.textContent = prevLabel;
            cancelBtn.style.display = "none";
          }
        };

        cancelBtn.onclick = async () => {
          const prov = findVideoPlatformProvider(preset);
          if (!prov) return;
          try {
            if (preset.type === "video_kling_mcp" && window.api && window.api.klingMcpCancelLogin) {
              await window.api.klingMcpCancelLogin({ providerId: prov.id });
            } else if (window.api && window.api.videoMcpCancelLogin) {
              await window.api.videoMcpCancelLogin({ type: prov.type, providerId: prov.id });
            }
          } catch {}
          cancelBtn.style.display = "none";
          loginBtn.disabled = false;
        };

        ctrlRow.appendChild(loginBtn);
        ctrlRow.appendChild(cancelBtn);
        ctrlRow.appendChild(advBtn);
        card.appendChild(ctrlRow);
        card.appendChild(hintLine);
        card.appendChild(errLine);
      }

      list.appendChild(card);
    }

    bodyEl.appendChild(list);
  };

  footEl.innerHTML = "";
  const refreshAllBtn = document.createElement("button");
  refreshAllBtn.type = "button";
  refreshAllBtn.className = "mini";
  refreshAllBtn.textContent = "↻ " + I18n.t("刷新全部");
  refreshAllBtn.onclick = async () => {
    refreshAllBtn.disabled = true;
    try {
      const jobs = [];
      for (const pr of VIDEO_PLATFORM_PRESETS) {
        const ex = findVideoPlatformProvider(pr);
        if (ex) jobs.push(fetchVideoPlatformStatus(ex, true));
      }
      if (jobs.length) await Promise.allSettled(jobs);
      paintHub();
      repaintSettingsProvTiles();
      toast(I18n.t("已刷新全部平台状态"), "ok");
    } finally {
      refreshAllBtn.disabled = false;
    }
  };
  const doneBtn = document.createElement("button");
  doneBtn.type = "button";
  doneBtn.className = "mini primary";
  doneBtn.textContent = I18n.t("完成");
  doneBtn.onclick = () => closeVideoPlatformHubDialog();
  footEl.appendChild(refreshAllBtn);
  footEl.appendChild(doneBtn);

  settingsVideoHubRepaint = paintHub;
  paintHub();
  host.classList.add("on");
  try {
    host.focus();
  } catch {}

  const initJobs = [];
  for (const pr of VIDEO_PLATFORM_PRESETS) {
    const ex = findVideoPlatformProvider(pr);
    if (ex) initJobs.push(fetchVideoPlatformStatus(ex, false));
  }
  if (initJobs.length) {
    Promise.allSettled(initJobs).then(() => {
      if (host.classList.contains("on") && settingsVideoHubRepaint === paintHub) {
        paintHub();
        repaintSettingsProvTiles();
      }
    });
  }
}

/* ── 视频平台账号详情弹窗（#videoAcctDlg · persistent） ── */
function ensureVideoAcctDlg() {
  let host = document.getElementById("videoAcctDlg");
  if (host) return host;
  host = document.createElement("div");
  host.id = "videoAcctDlg";
  host.className = "mt-dialog video-acct-dlg";
  host.tabIndex = -1;
  host.innerHTML =
    '<div class="mt-dialog-box video-acct-box" role="dialog" aria-modal="true">' +
    '<div class="mt-dialog-head"><b id="videoAcctTitle"></b>' +
    '<button type="button" class="ov-close-btn" id="videoAcctCloseX" aria-label="关闭">✕</button>' +
    "</div>" +
    '<div class="mt-dialog-body" id="videoAcctBody"></div>' +
    '<div class="mt-dialog-foot" id="videoAcctFoot"></div>' +
    "</div>";
  document.body.appendChild(host);
  const cx = host.querySelector("#videoAcctCloseX");
  if (cx) cx.onclick = () => closeVideoAccountDetailDialog();
  host.addEventListener("keydown", (ev) => {
    if (ev.key !== "Escape") return;
    ev.preventDefault();
    closeVideoAccountDetailDialog();
  });
  return host;
}

function closeVideoAccountDetailDialog() {
  const host = document.getElementById("videoAcctDlg");
  if (host) host.classList.remove("on");
}

function openVideoAccountDetailDialog(prov) {
  if (!prov) return;
  const host = ensureVideoAcctDlg();
  const titleEl = host.querySelector("#videoAcctTitle");
  const bodyEl = host.querySelector("#videoAcctBody");
  const footEl = host.querySelector("#videoAcctFoot");
  const meta = VIDEO_PLATFORM_META[prov.type] || {};
  titleEl.textContent = (prov.name || prov.type) + " · " + I18n.t("账号详情");

  const paintDetail = (st) => {
    bodyEl.innerHTML = "";
    const statusOk = !!(st && st.loggedIn);
    const { detailRows, extraPairs } = formatVideoPlatformQuotaSummary(prov, st);

    const addKv = (grid, label, value, accent) => {
      const box = document.createElement("div");
      box.className = "vacct-kv" + (accent ? " is-" + accent : "");
      const k = document.createElement("div");
      k.className = "vacct-k";
      k.textContent = label;
      const v = document.createElement("div");
      v.className = "vacct-v";
      v.textContent = value;
      box.appendChild(k);
      box.appendChild(v);
      grid.appendChild(box);
    };

    /* 1. 账号信息 */
    const sec1 = document.createElement("div");
    sec1.className = "vacct-sec";
    const s1Title = document.createElement("div");
    s1Title.className = "vacct-sec-title";
    s1Title.textContent = I18n.t("账号信息");
    sec1.appendChild(s1Title);
    const g1 = document.createElement("div");
    g1.className = "vacct-grid";
    addKv(g1, I18n.t("登录状态"), statusOk ? "✓ " + I18n.t("已登录") : st && st.expired ? I18n.t("授权已过期") : I18n.t("未登录"), statusOk ? "daily" : "promo");
    const acctDispName =
      (st && st.account && st.account.name) ||
      (st && st.account && st.account.userId != null ? "ID " + String(st.account.userId) : "") ||
      (st && st.credits && st.credits.userId != null ? "ID " + String(st.credits.userId) : "");
    const acctDispTier =
      (st && st.account && st.account.tier) ||
      (st && st.credits && (st.credits.membershipTypeDescription || st.credits.membershipType)) ||
      "";
    addKv(g1, I18n.t("账号昵称/ID"), acctDispName || I18n.t("（未返回）"));
    addKv(g1, I18n.t("会员等级"), acctDispTier || I18n.t("标准"));
    addKv(g1, I18n.t("接入方式"), prov.videoChannel === "cli" ? "CLI" : prov.videoChannel === "ark" ? "API" : meta.modeTag || "MCP");
    addKv(g1, I18n.t("当前端点"), (st && st.endpoint) || prov.baseUrl || "—");
    addKv(
      g1,
      I18n.t("上次刷新"),
      st && st.updatedAt ? new Date(st.updatedAt).toLocaleString() : I18n.t("刚刚"),
    );
    sec1.appendChild(g1);
    bodyEl.appendChild(sec1);

    /* 2. 额度与优惠明细 */
    const sec2 = document.createElement("div");
    sec2.className = "vacct-sec";
    const s2Head = document.createElement("div");
    s2Head.className = "vacct-sec-head";
    const s2Title = document.createElement("div");
    s2Title.className = "vacct-sec-title";
    s2Title.textContent = I18n.t("额度与优惠明细");
    const refreshBtn = document.createElement("button");
    refreshBtn.type = "button";
    refreshBtn.className = "mini";
    refreshBtn.textContent = "↻ " + I18n.t("刷新账号与额度");
    refreshBtn.onclick = async () => {
      refreshBtn.disabled = true;
      try {
        const nextSt = await fetchVideoPlatformStatus(prov, true);
        paintDetail(nextSt);
        repaintSettingsProvTiles();
        if (typeof settingsVideoHubRepaint === "function") settingsVideoHubRepaint();
        toast(I18n.t("账号与额度已刷新"), "ok");
      } finally {
        refreshBtn.disabled = false;
      }
    };
    s2Head.appendChild(s2Title);
    const s2Actions = document.createElement("div");
    s2Actions.style.cssText = "display:flex;gap:6px;align-items:center";
    if (meta.creditsUrl) {
      const siteBtn = document.createElement("button");
      siteBtn.type = "button";
      siteBtn.className = "mini";
      siteBtn.textContent = I18n.t("官网查看额度 ↗");
      siteBtn.onclick = () => {
        try {
          if (window.api && window.api.openExternal) window.api.openExternal(meta.creditsUrl);
        } catch {}
      };
      s2Actions.appendChild(siteBtn);
    }
    s2Actions.appendChild(refreshBtn);
    s2Head.appendChild(s2Actions);
    sec2.appendChild(s2Head);

    const g2 = document.createElement("div");
    g2.className = "vacct-grid";
    if (detailRows.length) {
      for (const r of detailRows) addKv(g2, r.label, r.value, r.accent || "");
    } else if (meta.supportsBalance === false) {
      addKv(
        g2,
        I18n.t("额度查询"),
        I18n.t("该平台 MCP 接口暂未开放余额查询，可点击右侧按钮前往官网查看"),
      );
    } else {
      addKv(g2, I18n.t("额度信息"), I18n.t("当前平台未返回可解析的余额字段"));
    }
    for (const pair of extraPairs) {
      addKv(g2, pair.key, pair.value);
    }
    sec2.appendChild(g2);
    bodyEl.appendChild(sec2);

    /* 3. 模型与控制 */
    const sec3 = document.createElement("div");
    sec3.className = "vacct-sec";
    const s3Title = document.createElement("div");
    s3Title.className = "vacct-sec-title";
    s3Title.textContent = I18n.t("模型与快捷操作");
    sec3.appendChild(s3Title);
    const models = (st && Array.isArray(st.models) && st.models.length ? st.models : prov.models) || [];
    const mWrap = document.createElement("div");
    mWrap.className = "vacct-models";
    if (models.length) {
      for (const m of models) {
        const chip = document.createElement("span");
        chip.className = "vacct-model-chip";
        chip.textContent = String(m);
        mWrap.appendChild(chip);
      }
    } else {
      mWrap.textContent = I18n.t("暂未同步到模型列表");
    }
    sec3.appendChild(mWrap);

    const opsRow = document.createElement("div");
    opsRow.className = "vacct-ops";
    const enLbl = document.createElement("label");
    enLbl.style.cssText = "display:inline-flex;align-items:center;gap:6px;font-size:12px;cursor:pointer";
    const enCb = document.createElement("input");
    enCb.type = "checkbox";
    enCb.checked = !prov.disabled;
    enCb.onchange = () => {
      prov.disabled = !enCb.checked;
      settingsSaved(0);
      repaintSettingsProvTiles();
    };
    enLbl.appendChild(enCb);
    enLbl.appendChild(document.createTextNode(I18n.t("在模型选择器中启用")));
    opsRow.appendChild(enLbl);

    const priBtn = document.createElement("button");
    priBtn.type = "button";
    priBtn.className = "mini";
    priBtn.textContent = I18n.t("设为优先");
    priBtn.onclick = () => {
      const list = S.config && S.config.providers;
      if (!Array.isArray(list)) return;
      const idx = list.indexOf(prov);
      if (idx > 0) {
        list.splice(idx, 1);
        list.unshift(prov);
        settingsSaved(0);
        repaintSettingsProvTiles();
        toast(I18n.t("已设为优先使用：") + (prov.name || prov.type), "ok");
      }
    };
    const advBtn = document.createElement("button");
    advBtn.type = "button";
    advBtn.className = "mini";
    advBtn.textContent = I18n.t("高级配置（模型 / 通道 / URL）");
    advBtn.onclick = () => openProviderConfigDialog(prov);
    opsRow.appendChild(priBtn);
    opsRow.appendChild(advBtn);
    sec3.appendChild(opsRow);
    bodyEl.appendChild(sec3);
  };

  footEl.innerHTML = "";
  const logoutBtn = document.createElement("button");
  logoutBtn.type = "button";
  logoutBtn.className = "mini danger";
  logoutBtn.style.marginRight = "auto";
  logoutBtn.textContent = I18n.t("退出登录");
  logoutBtn.onclick = async () => {
    logoutBtn.disabled = true;
    try {
      await logoutVideoPlatformProvider(prov);
      closeVideoAccountDetailDialog();
      toast(I18n.t("已退出登录：") + (prov.name || prov.type), "ok");
    } finally {
      logoutBtn.disabled = false;
    }
  };
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "mini primary";
  closeBtn.textContent = I18n.t("关闭");
  closeBtn.onclick = () => closeVideoAccountDetailDialog();
  footEl.appendChild(logoutBtn);
  footEl.appendChild(closeBtn);

  const cached = _videoPlatformStatusCache.get(prov.id);
  paintDetail(cached ? cached.st : null);
  host.classList.add("on");
  try {
    host.focus();
  } catch {}

  if (!cached || !cached.st || !cached.st.credits) {
    fetchVideoPlatformStatus(prov, !cached).then((nextSt) => {
      if (host.classList.contains("on")) {
        paintDetail(nextSt);
        repaintSettingsProvTiles();
      }
    });
  }
}

/* 目录中可添加的服务商(与 dsh 一致的全部内置服务商 + 内置视频预设):
   每个服务商取其首选 api(优先 openai-completions,否则首个 api),
   baseUrl 取自同 api 的首个模型,模型列表 = 该 api 的模型。 */
function catalogAddableProviders() {
  const out = [];
  const c = S.providerCatalog || { deepseek: [], piai: [] };
  const official = c.deepseek || [];
  if (official.length)
    out.push({
      id: "deepseek-official",
      name: I18n.t("DeepSeek 官方"),
      api: "openai-completions",
      baseUrl: (official[0] && official[0].baseUrl) || "https://api.deepseek.com",
      models: official,
    });
  out.push({
    id: "openai-codex-cli",
    name: "GPT · Codex CLI",
    api: "openai-responses",
    engine: "codex_cli",
    authMode: "api",
    baseUrl: "https://api.openai.com/v1",
    models: [
      { id: "gpt-6.3-astra", name: "GPT-6.3 Astra", input: ["text", "image"] },
      { id: "gpt-6.2-astra", name: "GPT-6.2 Astra", input: ["text", "image"] },
      { id: "gpt-6-astra", name: "GPT-6 Astra", input: ["text", "image"] },
      { id: "gpt-6-luna", name: "GPT-6 Luna", input: ["text", "image"] },
      { id: "gpt-6-sol", name: "GPT-6 Sol", input: ["text", "image"] },
      { id: "gpt-5.4", name: "GPT-5.4", input: ["text", "image"] },
      { id: "gpt-5.3-codex", name: "GPT-5.3 Codex", input: ["text", "image"] },
      { id: "o3", name: "o3", input: ["text", "image"] },
    ],
    builtinCodexCli: true,
  });
  for (const p of c.piai || []) {
    const models = p.models || [];
    if (!models.length) continue;
    let api = "";
    for (const m of models) {
      if (m.api === "openai-completions") {
        api = m.api;
        break;
      }
    }
    if (!api) api = models[0].api || "openai-completions";
    const same = models.filter((m) => (m.api || "openai-completions") === api);
    const first = same[0];
    out.push({
      id: p.id,
      name: p.id,
      api,
      baseUrl: (first && first.baseUrl) || "",
      models: same,
    });
  }
  for (const vp of BUILTIN_VIDEO_PRESETS) {
    out.push(Object.assign({}, vp, { name: I18n.t(vp.name), builtinVideo: true }));
  }
  for (const tp of BUILTIN_TTS_PRESETS) {
    out.push(Object.assign({}, tp, { name: I18n.t(tp.name), builtinTts: true }));
  }
  for (const mp of BUILTIN_MUSIC_PRESETS) {
    out.push(Object.assign({}, mp, { name: I18n.t(mp.name), builtinMusic: true }));
  }
  return out;
}

/* 粘贴导入:把剪贴板 / 粘贴的配置文字解析为服务商字段
   (名称 / 接口地址 / API Key / 模型 / 类型)。按优先级尝试三种格式:
   1) JSON 对象(含 name/baseUrl/apiKey/models 等字段,models 可为数组或逗号分隔字符串)
   2) 逐行「字段名: 值」或「字段名=值」(中英文键名均可;模型可多行,值可逗号/分号分隔)
   3) 纯逐行位置:第1行=名称,第2行=接口地址,第3行=API Key,其余行=模型(每行可再拆分) */
function parseProviderText(text) {
  const t = String(text || "").replace(/^\uFEFF/, "").trim();
  if (!t) return { ok: false, error: I18n.t("粘贴内容为空") };
  const clean = (v) =>
    String(v == null ? "" : v)
      .trim()
      .replace(/^["'“”‘’]+|["'“”‘’]+$/g, "")
      .trim();
  const normKey = (k) =>
    String(k || "").trim().toLowerCase().replace(/[\s_-]+/g, "").replace(/[：:]/g, "");
  const splitModels = (val) => {
    const out = [];
    for (const id of String(val).split(/[,，;；\n]+/)) {
      const x = clean(id);
      if (x) out.push(x);
    }
    return out;
  };

  /* 1) JSON */
  if (t[0] === "{" || t[0] === "[") {
    try {
      const obj = JSON.parse(t);
      const src = Array.isArray(obj) ? obj[0] : obj;
      if (src && typeof src === "object") {
        const data = {
          name: clean(src.name || src.title || src.provider || src.providerName),
          baseUrl: clean(
            src.baseUrl || src.base_url || src.url || src.endpoint || src.apiBase || src.api_base,
          ),
          apiKey: clean(
            src.apiKey || src.api_key || src.key || src.token || src.secret || src.secretKey,
          ),
          type: clean(src.type || src.api || src.kind),
          models: [],
        };
        if (Array.isArray(src.models)) {
          for (const m of src.models) {
            const id = clean(m && typeof m === "object" ? m.id || m.model || m.name : m);
            if (id) data.models.push(id);
          }
        } else if (typeof src.models === "string") {
          data.models = splitModels(src.models);
        }
        if (data.name || data.baseUrl || data.apiKey || data.type || data.models.length)
          return { ok: true, data };
      }
    } catch {}
    return { ok: false, error: I18n.t("JSON 解析失败：请确认内容为有效的 JSON 配置") };
  }

  /* 2) 逐行「字段名: 值」/「字段名=值」(中英文键名) */
  const KEY_MAP = [
    [
      "name",
      ["name", "title", "provider", "providername", "服务商名称", "服务商", "供应商", "名称", "名字"],
    ],
    [
      "baseUrl",
      [
        "baseurl",
        "baseurl地址",
        "base_url",
        "api_base",
        "apibase",
        "url",
        "接口地址",
        "接口",
        "地址",
        "endpoint",
        "api地址",
        "服务器地址",
      ],
    ],
    [
      "apiKey",
      ["apikey", "api_key", "api-key", "api密钥", "api key", "key", "密钥", "token", "secret", "sk", "授权码", "authorization"],
    ],
    ["models", ["models", "model", "模型列表", "模型id", "模型", "modelslist", "modelids"]],
    ["type", ["type", "类型", "api类型", "apitype", "kind", "api"]],
  ];
  const data = { name: "", baseUrl: "", apiKey: "", type: "", models: [] };
  let labeledHits = 0;
  const extra = [];
  const lines = t.split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim().replace(/^[-*•·#>\d.)、\s]+/, "");
    if (!line) continue;
    const m = line.match(/^([^=:：]+?)\s*[:=：]\s*(.*)$/);
    if (!m) {
      extra.push(line);
      continue;
    }
    const key = normKey(m[1]);
    const val = clean(m[2]);
    if (!key || !val) continue;
    let field = null;
    for (const [f, keys] of KEY_MAP) {
      if (keys.some((k) => normKey(k) === key)) {
        field = f;
        break;
      }
    }
    if (!field) continue;
    labeledHits++;
    if (field === "models") data.models = data.models.concat(splitModels(val));
    else if (!data[field]) data[field] = val;
  }
  if (labeledHits) {
    /* 无分隔符的整行并入模型(如「模型:」后另起一行的模型名);
       跳过疑似 Key / URL,避免把密钥误当模型 */
    for (const e of extra) {
      const x = clean(e);
      if (!x) continue;
      if (/^https?:\/\//i.test(x)) continue;
      if (/^sk[-_]?[a-z0-9]/i.test(x)) continue;
      if (!data.models.includes(x)) data.models.push(x);
    }
    return { ok: true, data };
  }

  /* 3) 纯逐行位置 */
  const pos = lines.map(clean).filter(Boolean);
  if (pos.length >= 2) {
    data.name = pos[0];
    data.baseUrl = pos[1];
    if (pos[2] && !/^https?:\/\//i.test(pos[2])) data.apiKey = pos[2];
    for (let i = 3; i < pos.length; i++) data.models = data.models.concat(splitModels(pos[i]));
    return { ok: true, data };
  }

  return {
    ok: false,
    error: I18n.t(
      "未能识别配置：请使用「字段名: 值」逐行、JSON 或「名称/接口地址/API Key/模型」顺序粘贴",
    ),
  };
}

/* 把粘贴 / JSON 里的类型写法归一为设置页类型值(text_openai 等) */
function normalizeProviderType(t) {
  const v = String(t || "").trim().toLowerCase();
  if (!v) return "text_openai";
  if (v === "tts_volc" || v.includes("volc-tts")) return "tts_volc";
  if (v === "tts_minimax_mcp") return "tts_minimax_mcp";
  if (v === "tts_minimax" || v.includes("minimax-tts")) return "tts_minimax";
  if (v === "tts_bailian" || v.includes("cosyvoice") || v.includes("qwen-tts")) return "tts_bailian";
  if (v === "tts_tencent") return "tts_tencent";
  if (v === "tts_iflytek" || v.includes("iflytek") || v.includes("xfyun")) return "tts_iflytek";
  if (v === "tts_stepfun" || v.includes("step-tts")) return "tts_stepfun";
  if (v === "tts_custom" || v === "tts") return "tts_custom";
  if (v === "video_happywan" || v.includes("happywan")) return "video_happywan";
  if (v === "video_kling_mcp" || v.includes("kling")) return "video_kling_mcp";
  if (v === "video_magi2" || v.includes("magi-2") || v.includes("magi2") || v.includes("sandai"))
    return "video_magi2";
  if (v === "video_custom" || v.includes("视频") || v.includes("video"))
    return "video_custom";
  if (v.includes("stability") || v === "image_stability") return "image_stability";
  if (v.includes("midjourney") || v === "image_mj" || v === "mj") return "image_mj";
  if (v.includes("图像") || v.includes("image") || v.includes("images/generations"))
    return "image_openai";
  return "text_openai";
}

function providerTypeMatchesKind(type, kind) {
  if (!kind) return true;
  const t = String(type || "").toLowerCase();
  if (kind === "music") return t.startsWith("music_");
  if (kind === "tts") return t.startsWith("tts_");
  if (kind === "video") return t.startsWith("video_");
  if (kind === "image") return t.startsWith("image_");
  if (kind === "text") return t.startsWith("text_");
  return true;
}

function catalogProviderMatchesKind(p, kind) {
  if (!kind) return true;
  if (!p) return false;
  const t = String(p.type || "").toLowerCase();
  if (kind === "music") return !!(p.builtinMusic || t.startsWith("music_"));
  if (kind === "tts") return !!(p.builtinTts || t.startsWith("tts_"));
  if (kind === "video") return !!(p.builtinVideo || t.startsWith("video_"));
  if (kind === "image") {
    return !!(
      t.startsWith("image_") ||
      (!p.builtinVideo &&
        !p.builtinTts &&
        !p.builtinMusic &&
        Array.isArray(p.models) &&
        p.models.some((m) => inferModelKind(typeof m === "string" ? m : m.id) === "image"))
    );
  }
  if (kind === "text") return !p.builtinVideo && !p.builtinTts && !p.builtinMusic && !t.startsWith("video_") && !t.startsWith("tts_") && !t.startsWith("music_") && !t.startsWith("image_");
  return true;
}

/* 添加服务商:从目录选择(选服务商 → 输 Key → 自动载入模型列表)、粘贴导入或手动配置 */
function addProviderDialog(opts) {
  const dlgOpts = opts || {};
  const filterKind =
    dlgOpts.kind === "music" || dlgOpts.kind === "tts" || dlgOpts.kind === "video" || dlgOpts.kind === "image" || dlgOpts.kind === "text"
      ? dlgOpts.kind
      : "";
  const videoScope = String(dlgOpts.videoScope || "").trim();
  const ttsScope = String(dlgOpts.ttsScope || "").trim();
  const isVideoApiOnly = filterKind === "video" && videoScope === "api";
  const isTtsApiOnly = filterKind === "tts" && ttsScope === "api";
  openOverlay(
    filterKind === "music"
      ? I18n.t("添加服务商 · 音乐模型")
      : isTtsApiOnly
        ? I18n.t("添加语音 API")
        : filterKind === "tts"
          ? I18n.t("添加服务商 · 语音模型")
          : isVideoApiOnly
            ? I18n.t("添加视频 API")
            : filterKind === "video"
              ? I18n.t("添加服务商 · 视频模型")
              : filterKind === "image"
                ? I18n.t("添加服务商 · 图像模型")
                : filterKind === "text"
                  ? I18n.t("添加服务商 · 大语言模型")
                  : I18n.t("添加服务商"),
  );
  overlayPersistent = true;
  const body = $("#ovBody");
  const srcRow = document.createElement("label");
  srcRow.className = "n-field";
  srcRow.style.flexDirection = "row";
  srcRow.style.alignItems = "center";
  srcRow.appendChild(document.createTextNode(I18n.t("来源：")));
  const srcSel = document.createElement("select");
  {
    const o1 = document.createElement("option");
    o1.value = "catalog";
    o1.textContent = I18n.t("从服务商目录选择（推荐）");
    const o2 = document.createElement("option");
    o2.value = "manual";
    o2.textContent = I18n.t("手动配置");
    srcSel.appendChild(o1);
    srcSel.appendChild(o2);
    const o3 = document.createElement("option");
    o3.value = "paste";
    o3.textContent = I18n.t("粘贴导入（一键解析）");
    srcSel.appendChild(o3);
  }
  srcRow.appendChild(srcSel);
  body.appendChild(srcRow);

  /* 目录模式容器 */
  const catBox = document.createElement("div");
  catBox.className = "store-form";
  const provRow = document.createElement("label");
  provRow.className = "n-field";
  provRow.appendChild(document.createTextNode(I18n.t("服务商")));
  const provSel = document.createElement("select");
  const provOpt = document.createElement("option");
  provOpt.value = "";
  provOpt.textContent = I18n.t("（读取目录中…）");
  provSel.appendChild(provOpt);
  provSel.disabled = true;
  provRow.appendChild(provSel);
  /* 「选择服务商后自动载入模型列表与接口地址」这条口径挂在标签本身（悬停即出） */
  settingsTipBeside(
    provRow,
    "选择服务商后自动载入其模型列表与接口地址。",
    "服务商说明",
  );
  catBox.appendChild(provRow);
  /* 载入说明（模型数量 / 接口地址 / API 类型），由 updateInfo 填充 */
  const infoRow = document.createElement("div");
  infoRow.className = "store-desc";
  catBox.appendChild(infoRow);
  const nameRow = document.createElement("label");
  nameRow.className = "n-field";
  nameRow.appendChild(document.createTextNode(I18n.t("名称")));
  const nameInp = document.createElement("input");
  nameInp.type = "text";
  nameRow.appendChild(nameInp);
  catBox.appendChild(nameRow);
  const keyRow = document.createElement("label");
  keyRow.className = "n-field";
  keyRow.appendChild(document.createTextNode("API Key"));
  const keyWrap = document.createElement("div");
  keyWrap.style.display = "flex";
  keyWrap.style.gap = "4px";
  const keyInp = document.createElement("input");
  keyInp.type = "password";
  keyInp.placeholder = I18n.t("输入 API Key（隐藏显示，仅存本机）");
  keyInp.style.flex = "1";
  const keyTest = document.createElement("button");
  keyTest.type = "button";
  keyTest.className = "mini";
  keyTest.textContent = I18n.t("验证");
  keyTest.title = I18n.t("向服务商发起无 Token 消耗的校验请求");
  keyTest.onclick = async (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    const p = catalogAddableProviders().find((x) => x.id === provSel.value);
    await validateProviderApiKey(
      {
        id: (p && p.id) || "",
        name: nameInp.value || (p && p.name) || "",
        type: (p && p.type) || "text_openai",
        baseUrl: (p && p.baseUrl) || "",
        source: (p && p.source) || "",
        videoChannel: (p && p.videoChannel) || "",
        ttsChannel: (p && p.ttsChannel) || "",
        apiKey: keyInp.value,
      },
      keyTest,
    );
  };
  const keyLinkBtn = document.createElement("button");
  keyLinkBtn.type = "button";
  keyLinkBtn.className = "mini";
  keyLinkBtn.textContent = I18n.t("获取凭据 ↗");
  keyLinkBtn.style.display = "none";
  keyWrap.appendChild(keyInp);
  keyWrap.appendChild(keyLinkBtn);
  keyWrap.appendChild(keyTest);
  keyRow.appendChild(keyWrap);
  catBox.appendChild(keyRow);
  const codexOptsBox = document.createElement("div");
  codexOptsBox.className = "store-form";
  codexOptsBox.style.display = "none";
  const codexAuthRow = document.createElement("label");
  codexAuthRow.className = "n-field";
  codexAuthRow.appendChild(document.createTextNode(I18n.t("鉴权模式")));
  const codexAuthSel = document.createElement("select");
  {
    const oApi = document.createElement("option");
    oApi.value = "api";
    oApi.textContent = I18n.t("API Key（推荐，支持官方与自定义 Responses API 中转）");
    const oCli = document.createElement("option");
    oCli.value = "cli_login";
    oCli.textContent = I18n.t("OpenAI / ChatGPT 账号登录（订阅 Plan · 需经代理）");
    codexAuthSel.appendChild(oApi);
    codexAuthSel.appendChild(oCli);
  }
  codexAuthRow.appendChild(codexAuthSel);
  codexOptsBox.appendChild(codexAuthRow);
  const codexBaseRow = document.createElement("label");
  codexBaseRow.className = "n-field";
  codexBaseRow.appendChild(document.createTextNode(I18n.t("Base URL（兼容 Responses API）")));
  const codexBaseInp = document.createElement("input");
  codexBaseInp.type = "text";
  codexBaseInp.value = "https://api.openai.com/v1";
  codexBaseInp.placeholder = "https://api.openai.com/v1";
  codexBaseRow.appendChild(codexBaseInp);
  codexOptsBox.appendChild(codexBaseRow);
  const codexAuthHint = document.createElement("div");
  codexAuthHint.className = "settings-hint";
  codexAuthHint.style.margin = "0";
  const updateCodexAuthHint = () => {
    codexAuthHint.textContent =
      codexAuthSel.value === "cli_login"
        ? I18n.t("添加后将打开配置窗完成 OpenAI 账号登录；中国境内无法直连 Codex，需先启用海外代理并注意账号风控风险。")
        : I18n.t("Codex CLI 使用 OpenAI Responses API（wire_api = responses），API Key 仅经环境变量传递，不写入配置。");
  };
  updateCodexAuthHint();
  codexOptsBox.appendChild(codexAuthHint);
  catBox.appendChild(codexOptsBox);
  codexAuthSel.onchange = () => {
    const isCli = codexAuthSel.value === "cli_login";
    keyRow.style.display = isCli ? "none" : "";
    codexBaseRow.style.display = isCli ? "none" : "";
    updateCodexAuthHint();
  };
  body.appendChild(catBox);

  /* 手动模式容器 */
  const manBox = document.createElement("div");
  manBox.className = "store-form";
  manBox.style.display = "none";
  const mName = document.createElement("label");
  mName.className = "n-field";
  mName.appendChild(document.createTextNode(I18n.t("名称")));
  const mNameInp = document.createElement("input");
  mNameInp.type = "text";
  mName.appendChild(mNameInp);
  manBox.appendChild(mName);
  const mType = document.createElement("label");
  mType.className = "n-field";
  mType.appendChild(document.createTextNode(I18n.t("类型")));
  const mTypeSel = document.createElement("select");
  for (const [v, l] of PROVIDER_TYPE_LABELS) {
    if (!providerTypeMatchesKind(v, filterKind)) continue;
    if (isVideoApiOnly && isMcpVideoType(v)) continue;
    const o = document.createElement("option");
    o.value = v;
    o.textContent = I18n.t(l);
    mTypeSel.appendChild(o);
  }
  mType.appendChild(mTypeSel);
  manBox.appendChild(mType);
  const mUrl = document.createElement("label");
  mUrl.className = "n-field";
  mUrl.appendChild(document.createTextNode(I18n.t("接口地址 Base URL")));
  const mUrlInp = document.createElement("input");
  mUrlInp.type = "text";
  mUrl.appendChild(mUrlInp);

  /* 千问 HappyWan 的服务通道（新建时也不用手填地址）：按量付费 / Token Plan 二选一，
     另留百炼公网；「自定义」才打开上面的地址输入。别的类型不显示这一行。 */
  const mHwChannelRow = document.createElement("label");
  mHwChannelRow.className = "n-field";
  mHwChannelRow.style.display = "none";
  mHwChannelRow.appendChild(document.createTextNode(I18n.t("服务通道")));
  const mHwChannelSel = document.createElement("select");
  for (const c of HAPPYWAN_CHANNELS) {
    const o = document.createElement("option");
    o.value = c.id;
    o.textContent = happywanChannelLabel(c) + "（" + c.host + "）";
    mHwChannelSel.appendChild(o);
  }
  {
    const o = document.createElement("option");
    o.value = HAPPYWAN_CHANNEL_CUSTOM;
    o.textContent = I18n.t("自定义地址（自行填写 Base URL）");
    mHwChannelSel.appendChild(o);
  }
  mHwChannelSel.value = HAPPYWAN_DEFAULT_CHANNEL;
  mHwChannelRow.appendChild(mHwChannelSel);
  /* 可灵 AI MCP 区域通道（国内版 / 国际版 / 自定义） */
  const mKlingChannelRow = document.createElement("label");
  mKlingChannelRow.className = "n-field";
  mKlingChannelRow.style.display = "none";
  mKlingChannelRow.appendChild(document.createTextNode(I18n.t("可灵区域")));
  const mKlingChannelSel = document.createElement("select");
  for (const c of KLING_MCP_CHANNELS) {
    const o = document.createElement("option");
    o.value = c.id;
    o.textContent = klingMcpChannelLabel(c) + "（" + c.host + "）";
    mKlingChannelSel.appendChild(o);
  }
  {
    const o = document.createElement("option");
    o.value = KLING_MCP_CHANNEL_CUSTOM;
    o.textContent = I18n.t("自定义 MCP 地址");
    mKlingChannelSel.appendChild(o);
  }
  mKlingChannelSel.value = KLING_MCP_DEFAULT_CHANNEL;
  mKlingChannelRow.appendChild(mKlingChannelSel);
  manBox.appendChild(mKlingChannelRow);
  const syncKlingChannel = () => {
    const custom = mKlingChannelSel.value === KLING_MCP_CHANNEL_CUSTOM;
    mUrlInp.readOnly = !custom && mTypeSel.value === "video_kling_mcp";
    mUrlInp.style.opacity = mUrlInp.readOnly ? "0.7" : "";
    if (!custom && mTypeSel.value === "video_kling_mcp") {
      const c = klingMcpChannelById(mKlingChannelSel.value);
      if (c) mUrlInp.value = c.baseUrl;
    }
  };
  mKlingChannelSel.addEventListener("change", syncKlingChannel);

  /* 通道排在地址前面（先选通道、地址只回显）；非对应类型时整行隐藏 */
  manBox.appendChild(mHwChannelRow);
  manBox.appendChild(mUrl);
  settingsTipBeside(
    mHwChannelRow,
    "千问的按量付费与 Token Plan 是同一个原生视频接口的两种计费通道，二选一即可；地址自动配好，不用手填。只有在用自建代理 / 网关时才选「自定义地址」。",
    "服务通道说明",
  );
  const syncHwChannel = () => {
    const custom = mHwChannelSel.value === HAPPYWAN_CHANNEL_CUSTOM;
    mUrlInp.readOnly = !custom && mTypeSel.value === "video_happywan";
    mUrlInp.style.opacity = mUrlInp.readOnly ? "0.7" : "";
    if (!custom && mTypeSel.value === "video_happywan") {
      const c = happywanChannelById(mHwChannelSel.value);
      if (c) mUrlInp.value = c.baseUrl;
    }
  };
  mHwChannelSel.addEventListener("change", syncHwChannel);
  syncHwChannel();
  const mKey = document.createElement("label");
  mKey.className = "n-field";
  mKey.appendChild(document.createTextNode(I18n.t("API Key（隐藏显示）")));
  const mKeyWrap = document.createElement("div");
  mKeyWrap.style.display = "flex";
  mKeyWrap.style.gap = "4px";
  const mKeyInp = document.createElement("input");
  mKeyInp.type = "password";
  mKeyInp.style.flex = "1";
  const mKeyTest = document.createElement("button");
  mKeyTest.type = "button";
  mKeyTest.className = "mini";
  mKeyTest.textContent = I18n.t("验证");
  mKeyTest.title = I18n.t("向服务商发起无 Token 消耗的校验请求");
  mKeyTest.onclick = async (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    await validateProviderApiKey(
      {
        name: (typeof mNameInp !== "undefined" && mNameInp && mNameInp.value) || "",
        type: mTypeSel.value,
        baseUrl: mUrlInp.value,
        videoChannel: (typeof mHwChannelSel !== "undefined" && mHwChannelSel && mHwChannelSel.value) || "",
        videoCreatePath: (typeof mCvCreateInp !== "undefined" && mCvCreateInp && mCvCreateInp.value) || "",
        apiKey: mKeyInp.value,
      },
      mKeyTest,
    );
  };
  const mKeyLinkBtn = document.createElement("button");
  mKeyLinkBtn.type = "button";
  mKeyLinkBtn.className = "mini";
  mKeyLinkBtn.textContent = I18n.t("获取凭据 ↗");
  mKeyLinkBtn.style.display = "none";
  mKeyWrap.appendChild(mKeyInp);
  mKeyWrap.appendChild(mKeyLinkBtn);
  mKeyWrap.appendChild(mKeyTest);
  mKey.appendChild(mKeyWrap);
  manBox.appendChild(mKey);
  const mModels = document.createElement("label");
  mModels.className = "n-field";
  mModels.appendChild(document.createTextNode(I18n.t("模型（逗号分隔）")));
  const mModelsInp = document.createElement("input");
  mModelsInp.type = "text";
  mModels.appendChild(mModelsInp);
  manBox.appendChild(mModels);

  const mCustomVidBox = document.createElement("div");
  mCustomVidBox.style.display = "none";
  const mCvCreateRow = document.createElement("label");
  mCvCreateRow.className = "n-field";
  mCvCreateRow.appendChild(document.createTextNode(I18n.t("创建任务路径")));
  const mCvCreateInp = document.createElement("input");
  mCvCreateInp.type = "text";
  mCvCreateInp.value = "/v1/videos/generations";
  mCvCreateRow.appendChild(mCvCreateInp);
  mCustomVidBox.appendChild(mCvCreateRow);
  const mCvPollRow = document.createElement("label");
  mCvPollRow.className = "n-field";
  mCvPollRow.appendChild(document.createTextNode(I18n.t("轮询路径模板（同步留空）")));
  const mCvPollInp = document.createElement("input");
  mCvPollInp.type = "text";
  mCvPollInp.value = "/v1/videos/{task_id}";
  mCvPollRow.appendChild(mCvPollInp);
  mCustomVidBox.appendChild(mCvPollRow);
  manBox.appendChild(mCustomVidBox);

  const syncManualTypeFields = () => {
    const t = mTypeSel.value;
    mCustomVidBox.style.display = t === "video_custom" ? "" : "none";
    mHwChannelRow.style.display = t === "video_happywan" ? "" : "none";
    mKlingChannelRow.style.display = t === "video_kling_mcp" ? "" : "none";
    mKey.style.display = isOAuthOnlyVideoType(t) || isOAuthOnlyMusicType(t) ? "none" : "";
    if (t === "video_happywan") {
      if (!mModelsInp.value.trim()) mModelsInp.value = "happywan, happywan-prime";
      syncHwChannel();
    } else if (t === "video_kling_mcp") {
      if (!mModelsInp.value.trim()) mModelsInp.value = "kling-video-v4_5_preview, kling-video-v4_0, kling-video-v4_0_flash";
      syncKlingChannel();
    } else if (t === "music_suno_mcp") {
      mUrlInp.readOnly = false;
      mUrlInp.style.opacity = "";
      if (!mUrlInp.value.trim()) mUrlInp.value = "https://api.suno.com/mcp";
      if (!mModelsInp.value.trim()) mModelsInp.value = "suno-auto, v6.1, v6.1-wild, v6, v6-wild, v6-mini";
    } else {
      mUrlInp.readOnly = false;
      mUrlInp.style.opacity = "";
      const preset = BUILTIN_VIDEO_PRESETS.find((x) => x.type === t) || BUILTIN_TTS_PRESETS.find((x) => x.type === t);
      if (preset) {
        if (!mUrlInp.value.trim() && preset.baseUrl) mUrlInp.value = preset.baseUrl;
        if (!mModelsInp.value.trim() && Array.isArray(preset.models)) {
          mModelsInp.value = preset.models.map((m) => (typeof m === "string" ? m : m.id)).join(", ");
        }
      }
    }
    const mLinkInfo = resolveProviderApiKeyUrl(t, mUrlInp.value);
    if (mLinkInfo) {
      mKeyLinkBtn.style.display = "";
      mKeyLinkBtn.textContent = I18n.t(mLinkInfo.label || "获取凭据 ↗");
      mKeyLinkBtn.title = mLinkInfo.url;
      mKeyLinkBtn.onclick = (ev) => {
        ev.preventDefault();
        try {
          if (window.api && window.api.openExternal) window.api.openExternal(mLinkInfo.url);
        } catch {}
      };
    } else {
      mKeyLinkBtn.style.display = "none";
    }
  };
  mTypeSel.addEventListener("change", syncManualTypeFields);
  if (dlgOpts.defaultType && PROVIDER_TYPE_LABELS.some(([v]) => v === dlgOpts.defaultType)) {
    mTypeSel.value = dlgOpts.defaultType;
    syncManualTypeFields();
  }
  body.appendChild(manBox);

  /* 粘贴导入容器 */
  const pasteBox = document.createElement("div");
  pasteBox.className = "store-form";
  pasteBox.style.display = "none";
  /* 说明不再平铺：给它一个字段标签，口径挂在该标签上（悬停即出） */
  const pasteLabel = document.createElement("div");
  pasteLabel.className = "n-field";
  pasteLabel.style.flexDirection = "row";
  pasteLabel.style.alignItems = "center";
  pasteLabel.style.gap = "0";
  pasteLabel.appendChild(document.createTextNode(I18n.t("粘贴导入（一键解析）")));
  settingsTipBeside(
    pasteLabel,
    "把服务商配置文字粘贴到下方（支持「字段名: 值」逐行、JSON，或按 名称/接口地址/API Key/模型 顺序逐行），点「解析并填入」自动识别。",
    "粘贴导入说明",
  );
  pasteBox.appendChild(pasteLabel);
  const pasteInp = document.createElement("textarea");
  pasteInp.rows = 8;
  pasteInp.placeholder =
    "名称: SiliconFlow\n接口地址: https://api.siliconflow.cn/v1\nAPI Key: sk-xxxx\n模型: deepseek-ai/DeepSeek-V3, Qwen/Qwen2.5-7B-Instruct";
  pasteInp.style.cssText =
    "width:100%; box-sizing:border-box; font-family:monospace; margin-top:8px;";
  pasteBox.appendChild(pasteInp);
  const pasteBtns = document.createElement("div");
  pasteBtns.style.cssText = "display:flex; gap:8px; margin-top:8px;";
  const pasteClip = document.createElement("button");
  pasteClip.type = "button";
  pasteClip.className = "mini";
  pasteClip.textContent = I18n.t("读取剪贴板");
  pasteClip.title = I18n.t("从系统剪贴板读取文字并解析");
  pasteClip.onclick = async (ev) => {
    ev.preventDefault();
    let txt = "";
    try {
      if (window.api && window.api.clipboardReadText) txt = await window.api.clipboardReadText();
    } catch {}
    if (!txt || !txt.trim()) {
      toast(I18n.t("剪贴板为空：请先复制配置文字再点此按钮"), "warn");
      return;
    }
    pasteInp.value = txt;
    doParsePaste();
  };
  const pasteGo = document.createElement("button");
  pasteGo.type = "button";
  pasteGo.className = "mini primary";
  pasteGo.textContent = I18n.t("解析并填入");
  pasteGo.title = I18n.t("按行解析并填入下方表单，可再核对修改");
  pasteGo.onclick = (ev) => {
    ev.preventDefault();
    doParsePaste();
  };
  pasteBtns.appendChild(pasteClip);
  pasteBtns.appendChild(pasteGo);
  pasteBox.appendChild(pasteBtns);
  body.appendChild(pasteBox);

  /* 解析成功 → 填入手动表单并切到手动模式,用户核对后点「添加」 */
  const doParsePaste = () => {
    const r = parseProviderText(pasteInp.value);
    if (!r.ok) {
      toast(r.error, "warn");
      return;
    }
    const d = r.data;
    if (d.name) mNameInp.value = d.name;
    if (d.baseUrl) mUrlInp.value = d.baseUrl;
    if (d.apiKey) mKeyInp.value = d.apiKey;
    if (Array.isArray(d.models) && d.models.length) mModelsInp.value = d.models.join(", ");
    const t = normalizeProviderType(d.type);
    if (
      providerTypeMatchesKind(t, filterKind) &&
      PROVIDER_TYPE_LABELS.some(([v]) => v === t) &&
      Array.from(mTypeSel.options || []).some((o) => o.value === t)
    ) {
      mTypeSel.value = t;
    }
    /* 粘进来的若是千问 HappyWan 的地址，按地址认出通道（兼容模式尾巴 / 误粘的 Key
       在这里就被收敛掉）；认不出来才算自定义。 */
    if (mTypeSel.value === "video_happywan") {
      const ch = happywanChannelOf({ baseUrl: mUrlInp.value });
      mHwChannelSel.value = ch || HAPPYWAN_DEFAULT_CHANNEL;
    }
    syncManualTypeFields();
    srcSel.value = "manual";
    catBox.style.display = "none";
    manBox.style.display = "";
    pasteBox.style.display = "none";
    const parts = [];
    if (d.name) parts.push(I18n.t("名称 ") + d.name);
    if (d.baseUrl) parts.push(I18n.t("接口 ") + d.baseUrl);
    if (d.apiKey) parts.push(I18n.t("API Key 已填入"));
    if (d.models.length) parts.push(d.models.length + I18n.t(" 个模型"));
    toast(I18n.t("已解析并填入（请核对后点「添加」）：") + parts.join(" · "), "ok");
  };

  srcSel.addEventListener("change", () => {
    /* 三种模式各自只显示自己那一块：手动配置 = 自定义服务商，
       上方的「服务商目录」下拉（及名称 / API Key 那两个目录专用输入）一块都不该留。 */
    catBox.style.display = srcSel.value === "catalog" ? "" : "none";
    manBox.style.display = srcSel.value === "manual" ? "" : "none";
    pasteBox.style.display = srcSel.value === "paste" ? "" : "none";
  });
  if (dlgOpts.mode === "manual" || dlgOpts.mode === "paste") {
    srcSel.value = dlgOpts.mode;
    srcSel.dispatchEvent(new Event("change"));
  }

  const renderCatalog = () => {
    const provs = catalogAddableProviders().filter(
      (p) =>
        catalogProviderMatchesKind(p, filterKind) &&
        !(isVideoApiOnly && isMcpVideoType(p.type)) &&
        !(isTtsApiOnly && isTtsPlatformType(p.type)),
    );
    provSel.innerHTML = "";
    if (!provs.length) {
      const o = document.createElement("option");
      o.value = "";
      o.textContent = I18n.t(
        filterKind ? "当前类型暂无内置目录（请切换「手动配置」）" : "目录暂不可用（引擎未连接）",
      );
      provSel.appendChild(o);
      provSel.disabled = true;
      updateInfo();
      return;
    }
    provSel.disabled = false;
    const og1 = document.createElement("optgroup");
    og1.label = I18n.t("DeepSeek 官方");
    const ogVid = document.createElement("optgroup");
    ogVid.label = I18n.t("视频模型 · 内置预设");
    const ogTts = document.createElement("optgroup");
    ogTts.label = I18n.t("语音模型 · 内置预设");
    const ogMus = document.createElement("optgroup");
    ogMus.label = I18n.t("音乐模型 · 内置预设");
    const og2 = document.createElement("optgroup");
    og2.label = I18n.t("pi-ai 目录");
    for (const p of provs) {
      const o = document.createElement("option");
      o.value = p.id;
      o.textContent =
        p.name +
        " · " +
        p.api +
        "（" +
        p.models.length +
        I18n.t(" 个模型）");
      if (p.id === "deepseek-official" || p.builtinCodexCli) og1.appendChild(o);
      else if (p.builtinVideo) ogVid.appendChild(o);
      else if (p.builtinTts) ogTts.appendChild(o);
      else if (p.builtinMusic) ogMus.appendChild(o);
      else og2.appendChild(o);
    }
    if (og1.children.length) provSel.appendChild(og1);
    if (ogVid.children.length) provSel.appendChild(ogVid);
    if (ogTts.children.length) provSel.appendChild(ogTts);
    if (ogMus.children.length) provSel.appendChild(ogMus);
    if (og2.children.length) provSel.appendChild(og2);
    if (dlgOpts.presetId && provs.some((x) => x.id === dlgOpts.presetId)) {
      provSel.value = dlgOpts.presetId;
    } else if (provs.some((x) => x.id === "deepseek-official")) {
      provSel.value = "deepseek-official";
    } else {
      provSel.value = provs[0].id;
    }
    updateInfo();
  };
  const updateInfo = () => {
    const p = catalogAddableProviders().find((x) => x.id === provSel.value);
    nameInp.value = p ? p.name : "";
    const isCodexPreset = !!(p && p.builtinCodexCli);
    codexOptsBox.style.display = isCodexPreset ? "" : "none";
    if (isCodexPreset) {
      const isCli = codexAuthSel.value === "cli_login";
      keyRow.style.display = isCli ? "none" : "";
      codexBaseRow.style.display = isCli ? "none" : "";
    } else {
      keyRow.style.display = p && (isOAuthOnlyVideoType(p.type) || isOAuthOnlyMusicType(p.type)) ? "none" : "";
    }
    if (!p) {
      infoRow.textContent = "";
      keyLinkBtn.style.display = "none";
      return;
    }
    const cLinkInfo = resolveProviderApiKeyUrl(p.type, p.baseUrl);
    if (cLinkInfo) {
      keyLinkBtn.style.display = "";
      keyLinkBtn.textContent = I18n.t(cLinkInfo.label || "获取凭据 ↗");
      keyLinkBtn.title = cLinkInfo.url;
      keyLinkBtn.onclick = (ev) => {
        ev.preventDefault();
        try {
          if (window.api && window.api.openExternal) window.api.openExternal(cLinkInfo.url);
        } catch {}
      };
    } else {
      keyLinkBtn.style.display = "none";
    }
    /* 目录里同一服务商可能同时有文本 / 图像 / 视频 / 音乐模型（如 openai 兼容网关）：
       保存时会按模型形态拆成对应服务商条目，各自类型正确，
       各类节点才都选得到。 */
    const kinds = (p.models || []).map((m) =>
      String(p.type || "").startsWith("tts_")
        ? "tts"
        : String(p.type || "").startsWith("video_")
          ? "video"
          : String(p.type || "").startsWith("music_")
            ? "music"
            : inferModelKind(typeof m === "string" ? m : m.id),
    );
    const nTts = kinds.filter((k) => k === "tts").length;
    const nImg = kinds.filter((k) => k === "image").length;
    const nVid = kinds.filter((k) => k === "video").length;
    const nMus = kinds.filter((k) => k === "music").length;
    const kindTxt =
      nTts === kinds.length
        ? I18n.t("（语音模型）")
        : nMus === kinds.length
          ? I18n.t("（音乐模型）")
          : nVid === kinds.length
            ? I18n.t("（视频模型）")
            : nImg && nImg < kinds.length
              ? I18n.t("（文本 + 图像混挂，保存时自动拆成两条服务商）")
              : nImg
                ? I18n.t("（图像模型）")
                : I18n.t("（文本模型）");
    infoRow.textContent =
      I18n.t("已载入 ") +
      p.models.length +
      I18n.t(" 个模型") +
      kindTxt +
      I18n.t(" · 接口地址 ") +
      (p.baseUrl || I18n.t("（待定）")) +
      I18n.t(" · API 类型 ") +
      p.api +
      I18n.t("。添加后自动生成模型列表。");
  };
  provSel.addEventListener("change", updateInfo);
  ensureProviderCatalog().then(renderCatalog).catch(renderCatalog);

  const foot = $("#ovFoot");
  const cancel = document.createElement("button");
  cancel.className = "mini";
  cancel.textContent = "取消";
  /* 本对话框是从设置页的「＋ 添加服务商」进来的（#overlay 独一份，会把设置页顶掉）：
     取消要回到设置页，不能一关就把整个设置窗也带走 */
  cancel.onclick = () => {
    closeOverlay();
    openSettings();
  };
  const ok = document.createElement("button");
  ok.className = "mini primary";
  ok.textContent = "添加";
  ok.onclick = () => {
    let prov = null;
    if (srcSel.value === "paste") {
      toast(I18n.t("请先粘贴配置文字并点「解析并填入」"), "warn");
      return;
    }
    if (srcSel.value === "catalog") {
      const p = catalogAddableProviders().find((x) => x.id === provSel.value);
      if (!p) {
        toast("请先选择服务商", "warn");
        return;
      }
      const needKey =
        !isOAuthOnlyVideoType(p.type) &&
        !isOAuthOnlyMusicType(p.type) &&
        p.type !== "video_runninghub_mcp" &&
        p.type !== "video_updream_mcp" &&
        !(p.builtinCodexCli && codexAuthSel.value === "cli_login");
      if (!keyInp.value.trim() && needKey) {
        toast("请填写 API Key", "warn");
        return;
      }
      if (p.builtinCodexCli) {
        const authMode = codexAuthSel.value === "cli_login" ? "cli_login" : "api";
        const baseUrl = String(codexBaseInp.value || p.baseUrl || "https://api.openai.com/v1").trim() || "https://api.openai.com/v1";
        const created = {
          id: uid("p"),
          name: (nameInp.value || p.name).trim() || "GPT · Codex CLI",
          type: "text_openai",
          baseUrl,
          api: "openai-responses",
          source: "openai-codex-cli",
          engine: "codex_cli",
          authMode,
          apiKey: authMode === "cli_login" ? "" : keyInp.value.trim(),
          models: p.models.map((m) => (typeof m === "string" ? m : m.id)),
        };
        S.config.providers.push(created);
        settingsSaved(0);
        closeOverlay();
        openSettings();
        openProviderConfigDialog(created);
        toast(I18n.t("已添加 GPT · Codex CLI 服务商"), "ok");
        return;
      }
      if (p.builtinTts) {
        const created = materializeBuiltinTtsPreset(p, {
          name: (nameInp.value || p.name).trim(),
          apiKey: keyInp.value.trim(),
        });
        S.config.providers.push(created);
        settingsSaved(0);
        closeOverlay();
        openSettings();
        if (created.type === "tts_volc" || created.type === "tts_tencent" || created.type === "tts_iflytek" || created.type === "tts_minimax_mcp") {
          openProviderConfigDialog(created);
          toast(I18n.t("已加入语音预设：") + created.name + I18n.t("（请补齐平台专属凭据字段）"), "ok");
        } else {
          toast(I18n.t("语音服务商已添加：") + created.name, "ok");
        }
        return;
      }
      if (p.builtinVideo || p.builtinMusic) {
        const created = materializeBuiltinVideoPreset(p, {
          name: (nameInp.value || p.name).trim(),
          apiKey: isOAuthOnlyVideoType(p.type) || isOAuthOnlyMusicType(p.type) ? "" : keyInp.value.trim(),
        });
        S.config.providers.push(created);
        settingsSaved(0);
        closeOverlay();
        openSettings();
        if (isOAuthOnlyVideoType(created.type) || isOAuthOnlyMusicType(created.type) || created.type === "video_runninghub_mcp" || created.type === "video_updream_mcp") {
          openProviderConfigDialog(created);
          toast(
            I18n.t(p.builtinMusic ? "已加入音乐预设：" : "已加入视频预设：") +
              created.name +
              I18n.t(
                created.type === "music_suno_mcp"
                  ? "（请点击登录 Suno 账号完成授权）"
                  : created.type === "video_kling_mcp"
                    ? "（请点击登录可灵账号完成授权）"
                    : created.type === "video_tapnow_mcp"
                      ? "（请点击登录 TapNow 账号完成授权）"
                      : created.type === "video_updream_mcp"
                        ? "（请安装 updream CLI 并填写 sk- API Key）"
                        : "（请点击登录完成授权或填写密钥）",
              ),
            "ok",
          );
        } else {
          toast(I18n.t("服务商已添加：") + created.name, "ok");
        }
        return;
      }
      /* 按模型形态拆分：目录里若混挂文本 / 图像 / 视频模型，分别落成对应服务商，
         各自的 type 与节点侧选择保持一致。 */
      const baseName = (nameInp.value || p.name).trim() || p.id;
      const all = p.models.map((m) => (typeof m === "string" ? m : m.id));
      const textModels = all.filter((m) => inferModelKind(m) === "text");
      const imageModels = all.filter((m) => inferModelKind(m) === "image");
      const videoModels = all.filter((m) => inferModelKind(m) === "video");
      const mk = (models, type, name, source) => ({
        id: uid("p"),
        name,
        type,
        baseUrl: p.baseUrl || "",
        api: p.api || "openai-completions",
        source,
        apiKey: keyInp.value.trim(),
        models,
      });
      const added = [];
      if (textModels.length)
        added.push(mk(textModels, providerTypeForKind("text_openai", "text"), baseName, p.id));
      if (imageModels.length)
        added.push(
          mk(
            imageModels,
            providerTypeForKind("text_openai", "image"),
            textModels.length ? baseName + " · " + I18n.t("图像") : baseName,
            /* 拆出第二条时 source 带后缀，避免下次导入被当成同一条合并 */
            textModels.length ? p.id + ":image" : p.id,
          ),
        );
      if (videoModels.length)
        added.push(
          mk(
            videoModels,
            providerTypeForKind("text_openai", "video"),
            textModels.length || imageModels.length ? baseName + " · " + I18n.t("视频") : baseName,
            textModels.length || imageModels.length ? p.id + ":video" : p.id,
          ),
        );
      if (!added.length) added.push(mk(all, "text_openai", baseName, p.id));
      for (const a of added) S.config.providers.push(a);
      /* 即时生效：新服务商当场写盘，不依赖设置页的「保存」（该按钮已取消） */
      settingsSaved(0);
      closeOverlay();
      openSettings();
      toast(I18n.t("服务商已添加：") + added.map((a) => a.name).join(" / "), "ok");
      return;
    }
    {
      if (!mNameInp.value.trim()) {
        toast(I18n.t("请填写服务商名称"), "warn");
        return;
      }
      /* 自定义服务商没有目录兜底：接口地址必填，否则保存下来也建不出任何请求。
         例外是千问 HappyWan —— 内置通道自带地址，选了通道就不需要用户填。 */
      if (!mUrlInp.value.trim() && mTypeSel.value !== "video_happywan" && !isMcpVideoType(mTypeSel.value) && !isMcpMusicType(mTypeSel.value)) {
        toast(I18n.t("请填写接口地址 Base URL"), "warn");
        return;
      }
      prov = {
        id: uid("p"),
        name: mNameInp.value.trim(),
        type: mTypeSel.value,
        baseUrl: mUrlInp.value.trim(),
        apiKey: isOAuthOnlyVideoType(mTypeSel.value) || isOAuthOnlyMusicType(mTypeSel.value) ? "" : mKeyInp.value.trim(),
        models: mModelsInp.value.split(",").map((m) => m.trim()).filter(Boolean),
      };
      if (prov.type === "video_happywan") {
        const chId = happywanChannelById(mHwChannelSel.value)
          ? mHwChannelSel.value
          : HAPPYWAN_CHANNEL_CUSTOM;
        prov.videoChannel = chId;
        if (chId !== HAPPYWAN_CHANNEL_CUSTOM) prov.baseUrl = happywanChannelById(chId).baseUrl;
        if (!prov.baseUrl) prov.baseUrl = HAPPYWAN_DEFAULT_BASE_URL;
        if (!prov.models.length) prov.models = ["happywan", "happywan-prime"];
      } else if (prov.type === "video_kling_mcp") {
        const chId = klingMcpChannelById(mKlingChannelSel.value)
          ? mKlingChannelSel.value
          : KLING_MCP_CHANNEL_CUSTOM;
        prov.videoChannel = chId;
        if (chId !== KLING_MCP_CHANNEL_CUSTOM) prov.baseUrl = klingMcpChannelById(chId).baseUrl;
        if (!prov.baseUrl) prov.baseUrl = KLING_MCP_DEFAULT_BASE_URL;
        if (!prov.models.length) prov.models = ["kling-video-v4_5_preview", "kling-video-v4_0", "kling-video-v4_0_flash"];
      } else if (AIGC_MCP_CHANNEL_MAP[prov.type]) {
        const preset = BUILTIN_VIDEO_PRESETS.find((x) => x.type === prov.type);
        const chList = aigcChannelsFor(prov.type);
        prov.videoChannel = (chList[0] && chList[0].id) || "custom";
        if (!prov.baseUrl && preset && preset.baseUrl) prov.baseUrl = preset.baseUrl;
        if (!prov.models.length && preset && Array.isArray(preset.models)) {
          prov.models = preset.models.map((m) => (typeof m === "string" ? m : m.id));
        }
      } else if (prov.type === "video_magi2") {
        prov.videoEndpointMode = "auto";
        if (!prov.models.length) prov.models = ["magi-2"];
      } else if (prov.type === "video_custom") {
        prov.videoCreatePath = mCvCreateInp.value.trim();
        prov.videoPollPath = mCvPollInp.value.trim();
      }
      /* 手动配置时用户可能把类型选错（最典型：OpenAI 兼容端点配了文本类型，
         模型却是 gpt-image-* 或 happywan）。类型与模型形态不符就按模型纠正，并说明原因。 */
      const k = defaultKindOfProvider(S.config, prov);
      const want = providerTypeForKind(prov.type, k);
      if (want !== prov.type) {
        prov.type = want;
        toast(
          I18n.t("按模型自动识别为") +
            I18n.t(k === "video" ? "视频服务商" : k === "image" ? "图像服务商" : "文本服务商") +
            I18n.t("，类型已相应设置（可在列表里逐模型调整）"),
          "warn",
        );
      }
    }
    S.config.providers.push(prov);
    /* 即时生效：手动添加同样当场写盘 */
    settingsSaved(0);
    closeOverlay();
    openSettings();
    toast(I18n.t("服务商已添加：") + prov.name, "ok");
  };
  foot.appendChild(cancel);
  foot.appendChild(ok);
}

/* ── 在线浏览(插件 / 技能 / MCP):经主进程代取线上目录(国内可达镜像源);
   支持用户自添加 repo,以 tabs 切换 ── */
async function netJson(url) {
  const r = await window.api.netFetch(url);
  if (!r || r.ok === false) throw new Error((r && r.error) || I18n.t("网络请求失败"));
  return JSON.parse(r.text);
}
async function netText(url) {
  const r = await window.api.netFetch(url);
  if (!r || r.ok === false) throw new Error((r && r.error) || I18n.t("网络请求失败"));
  return r.text;
}

const MTNODE_EXT_CATALOG = "http://mt-agent.com/mtnode/ext/catalog.json";

/* 内置 repo(默认标签,不可移除;用户源可移除) */
const DEFAULT_REPOS = [
  {
    id: "mtnode-official",
    label: "MTNode 官方",
    kind: "catalog",
    url: MTNODE_EXT_CATALOG,
  },
  {
    id: "npmmirror-dsh",
    label: "插件",
    kind: "plugins",
    url: "https://registry.npmmirror.com/-/v1/search?text=%40deepseek-ai%2Fdsh&size=50",
  },
  {
    id: "jsdelivr-skills",
    label: "技能",
    kind: "skills",
    url: "https://data.jsdelivr.com/v1/package/gh/anthropics/skills@main",
    path: "skills",
  },
  {
    id: "jsdelivr-mcp",
    label: "MCP",
    kind: "mcp",
    url: "https://data.jsdelivr.com/v1/package/gh/modelcontextprotocol/servers@main",
    path: "src",
  },
];
function storeRepos() {
  const user = (S.config.onlineRepos || []).filter(
    (r) => r && r.label && r.url,
  );
  return DEFAULT_REPOS.concat(user);
}
function storeKindLabel(kind) {
  if (kind === "plugins") return I18n.t("插件");
  if (kind === "skills") return I18n.t("技能");
  if (kind === "mcp") return I18n.t("MCP 服务器");
  if (kind === "catalog") return I18n.t("目录");
  return "";
}
function storeRepoHint(repo) {
  const url = String(repo.url || "");
  const src =
    url.includes("/mtnode/ext/") || repo.kind === "catalog"
      ? I18n.t("MTNode 官方源")
      : url.includes("registry.npmmirror.com")
        ? I18n.t("npm 镜像 registry.npmmirror.com")
        : url.includes("jsdelivr")
          ? "jsDelivr CDN"
          : I18n.t("自定义源");
  return I18n.t("来源:") + src;
}
function storeCdnUrl(dataUrl) {
  return String(dataUrl || "").replace(
    "data.jsdelivr.com/v1/package/gh/",
    "cdn.jsdelivr.net/gh/",
  );
}
function storeResolveUrl(baseUrl, rel) {
  const r = String(rel || "").trim();
  if (!r) return "";
  if (/^https?:\/\//i.test(r) || /^github:/i.test(r)) return r;
  const base = String(baseUrl || "").replace(/\/catalog\.json$/i, "").replace(/\/$/, "");
  return base + "/" + r.replace(/^\.\//, "").replace(/^\/+/, "");
}
function isMtnodeExtCatalog(j) {
  return !!(
    j &&
    (j.format === "mtnode-ext-v1" ||
      ((Array.isArray(j.plugins) || Array.isArray(j.skills) || Array.isArray(j.mcp)) &&
        !Array.isArray(j.objects) &&
        !Array.isArray(j.files)))
  );
}
function storeItemsFromExtCatalog(j, repo) {
  const kinds =
    repo.kind === "catalog" || !repo.kind
      ? ["plugins", "skills", "mcp"]
      : [repo.kind];
  const out = [];
  for (const kind of kinds) {
    const arr = Array.isArray(j[kind]) ? j[kind] : [];
    for (const raw of arr) {
      if (!raw || !raw.id) continue;
      const pathRel =
        raw.path ||
        (kind === "skills" ? "skills/" + raw.id + "/SKILL.md" : "");
      out.push({
        id: raw.id,
        name: raw.name || raw.id,
        desc: raw.description || "",
        version: raw.version || "",
        /* 正文内容指纹（build.mjs 生成）：同版本号改了正文也能判出「有更新」 */
        sha256: String(raw.sha256 || ""),
        kind,
        install: storeResolveUrl(repo.url, raw.install || raw.tgz || ""),
        skillUrl: storeResolveUrl(repo.url, pathRel),
        transport: raw.transport || "stdio",
        command: raw.command || "npx.cmd",
        args: raw.args || "",
        mcpUrl: raw.url || "",
      });
    }
  }
  return out;
}
async function storeFetchItems(repo) {
  const j = await netJson(repo.url);
  if (isMtnodeExtCatalog(j) || repo.format === "mtnode-ext") {
    return storeItemsFromExtCatalog(j, repo);
  }
  if (repo.kind === "plugins") {
    return (j.objects || []).map((o) => ({
      id: o.package.name,
      name: o.package.name,
      desc: o.package.description || "",
      version: o.package.version,
      kind: "plugins",
    }));
  }
  /* skills / mcp:jsDelivr data 目录树 → 取子目录列表 */
  const files = Array.isArray(j.files) ? j.files : [];
  let dirs = files;
  if (repo.path) {
    const d = files.find((f) => f.name === repo.path && f.type === "directory");
    dirs = (d && d.files) || [];
  }
  return dirs
    .filter((f) => f.type === "directory")
    .map((f) => ({
      id: f.name,
      name: f.name,
      desc:
        repo.kind === "skills"
          ? I18n.t("技能（安装时从 CDN 拉取 SKILL.md）")
          : I18n.t("MCP 服务器（stdio，经 npx 运行）"),
      version: "",
      kind: repo.kind,
    }));
}

async function openStoreDialog() {
  openOverlay(I18n.t("在线浏览 · 插件 / 技能 / MCP"));
  overlayPersistent = true;
  const box = document.querySelector("#overlay .overlay-box");
  if (box) box.classList.add("wide");
  const body = $("#ovBody");
  const tabs = document.createElement("div");
  tabs.className = "store-tabs";
  body.appendChild(tabs);
  const manageRow = document.createElement("div");
  manageRow.className = "dsh-btn-row";
  manageRow.style.marginTop = "6px";
  const addSrcBtn = document.createElement("button");
  addSrcBtn.className = "mini";
  addSrcBtn.textContent = I18n.t("＋ 添加源");
  addSrcBtn.title = I18n.t("添加自定义在线源（MTNode catalog.json / npm search / jsDelivr），以标签切换");
  addSrcBtn.onclick = openAddStoreSource;
  manageRow.appendChild(addSrcBtn);
  body.appendChild(manageRow);
  const search = document.createElement("input");
  search.type = "text";
  search.className = "dsh-plugin-search";
  search.placeholder = I18n.t("筛选…");
  body.appendChild(search);
  const status = document.createElement("div");
  status.className = "settings-hint";
  body.appendChild(status);
  const grid = document.createElement("div");
  grid.className = "store-grid";
  body.appendChild(grid);
  const foot = $("#ovFoot");
  const closeBtn = document.createElement("button");
  closeBtn.className = "mini primary";
  closeBtn.textContent = I18n.t("关闭");
  closeBtn.onclick = closeOverlay;
  foot.appendChild(closeBtn);

  const repos = storeRepos();
  let active = (repos[0] && repos[0].id) || "mtnode-official";
  let activeRepo = () => storeRepos().find((r) => r.id === active) || storeRepos()[0];
  let items = [];
  const installed = { plugins: [], skills: [], mcp: [] };
  const refreshInstalled = async () => {
    try {
      const r = await window.api.dshPluginList();
      installed.plugins = (r && Array.isArray(r.plugins) && r.plugins) || [];
    } catch {}
    try {
      const r = await window.api.skillList();
      installed.skills = (r && r.skills) || [];
    } catch {}
    try {
      const r = await window.api.dshMcpList();
      installed.mcp = (r && r.servers) || [];
    } catch {}
  };
  const paintTabs = () => {
    tabs.innerHTML = "";
    for (const r of storeRepos()) {
      const b = document.createElement("button");
      b.className = "mini" + (active === r.id ? " on" : "");
      b.textContent =
        I18n.t(r.label) +
        (r.kind && r.kind !== "catalog" ? " · " + storeKindLabel(r.kind) : "");
      b.title = r.url;
      b.onclick = async () => {
        if (active === r.id) return;
        active = r.id;
        paintTabs();
        grid.innerHTML = "";
        items = [];
        await load();
        render();
      };
      tabs.appendChild(b);
      const isUser = !DEFAULT_REPOS.some((d) => d.id === r.id);
      if (isUser) {
        const x = document.createElement("button");
        x.className = "mini store-tab-x";
        x.textContent = "✕";
        x.title = I18n.t("移除该源");
        x.onclick = async (ev) => {
          ev.stopPropagation();
          if (!(await confirmDialog(I18n.t("移除在线源「{name}」？", { name: r.label }), { title: I18n.t("移除"), danger: true, okText: I18n.t("移除") }))) return;
          S.config.onlineRepos = (S.config.onlineRepos || []).filter(
            (u) => u.id !== r.id,
          );
          await window.api.configSave(S.config);
          openStoreDialog();
        };
        tabs.appendChild(x);
      }
    }
  };
  const load = async () => {
    const repo = activeRepo();
    if (!repo) return;
    status.textContent =
      I18n.t("读取线上目录中…（") + storeRepoHint(repo) + "：" + (repo.url || "") + "）";
    try {
      items = await storeFetchItems(repo);
      status.textContent =
        I18n.t("线上目录 ") +
        items.length +
        I18n.t(" 项 · ") +
        storeRepoHint(repo);
    } catch (e) {
      items = [];
      status.textContent =
        I18n.t("线上目录暂不可用（") + (e.message || String(e)) + I18n.t("）· 请检查网络或源地址后重试");
    }
  };
  /* 技能安装 / 更新共用的一步：从线上源拉 SKILL.md 落进本机技能目录。
     更新必须带 overwrite —— 否则 skillAdd 以「同名技能已存在」拒绝，
     已安装技能就只能「卸载了再装」，提示词技能改版永远进不来。 */
  const installSkillFromRepo = async (it, repo, opts) => {
    opts = opts || {};
    let mdUrl = it.skillUrl;
    if (!mdUrl) {
      const cdn = storeCdnUrl(repo.url);
      if (!cdn || !String(cdn).includes("jsdelivr")) {
        throw new Error(I18n.t("该源无法安装技能（需要 jsDelivr 或 MTNode catalog）"));
      }
      mdUrl =
        cdn +
        (repo.path ? "/" + repo.path : "") +
        "/" +
        it.id +
        "/SKILL.md";
    }
    const md = await netText(mdUrl);
    let desc = it.desc || it.id;
    const m = md.match(/^---\s*\n([\s\S]*?)\n---/);
    if (m) {
      const dm = m[1].match(/^description:\s*(.+)$/m);
      if (dm) desc = dm[1].replace(/['"]/g, "").trim();
    }
    return window.api.skillAdd({
      name: it.id,
      description: desc,
      body: md,
      overwrite: !!opts.overwrite,
    });
  };
  /* 本机已装技能 vs 线上目录：先比正文指纹 sha256（同版本号改了正文也算有更新），
     目录没给指纹时退回版本号比较。 */
  const skillHasUpdate = (it, rec) => {
    if (!rec) return false;
    if (it.sha256 && rec.sha256)
      return String(it.sha256) !== String(rec.sha256);
    return !!(
      it.version &&
      rec.version &&
      String(it.version) !== String(rec.version)
    );
  };
  const render = () => {
    const repo = activeRepo();
    const q = search.value.trim().toLowerCase();
    grid.innerHTML = "";
    const list = items.filter(
      (x) => !q || x.name.toLowerCase().includes(q) || (x.desc || "").toLowerCase().includes(q),
    );
    if (!list.length) {
      const em = document.createElement("div");
      em.className = "dsh-plugin-empty";
      em.textContent = q ? I18n.t("无匹配项") : I18n.t("暂无条目");
      grid.appendChild(em);
      return;
    }
    for (const it of list) {
      const itemKind = it.kind || (repo && repo.kind) || "plugins";
      const card = document.createElement("div");
      card.className = "store-card";
      const nm = document.createElement("div");
      nm.className = "store-name";
      nm.textContent = it.name;
      nm.title = it.id;
      const ds = document.createElement("div");
      ds.className = "store-desc";
      ds.textContent = it.desc || "";
      const meta = document.createElement("div");
      meta.className = "store-meta";
      meta.textContent = it.version ? "v" + it.version : it.id;
      const btns = document.createElement("div");
      btns.className = "store-btns";
      if (repo && repo.kind === "catalog") {
        const kindTag = document.createElement("span");
        kindTag.className = "store-kind";
        kindTag.textContent = storeKindLabel(itemKind);
        btns.appendChild(kindTag);
      }
      const skillRec = installed.skills.find((s) => s.name === it.id);
      const isInstalled = (() => {
        if (itemKind === "plugins") return installed.plugins.some((p) => p.name === it.id);
        if (itemKind === "skills") return !!skillRec;
        return installed.mcp.some((s) => s.serverName === it.id);
      })();
      const canUninstall = itemKind !== "skills" || !(skillRec && skillRec.builtin);
      if (isInstalled) {
        const hasUpdate = itemKind === "skills" && skillHasUpdate(it, skillRec);
        const tag = document.createElement("span");
        tag.className = "store-installed";
        tag.textContent = hasUpdate ? I18n.t("有更新") : I18n.t("已安装");
        btns.appendChild(tag);
        if (itemKind === "skills" && canUninstall) {
          const upd = document.createElement("button");
          upd.className = "mini" + (hasUpdate ? " primary" : "");
          upd.textContent = I18n.t("更新");
          upd.title = hasUpdate
            ? I18n.t("线上目录已换新版，点此覆盖本机技能")
            : I18n.t("重新下载并覆盖本机技能");
          upd.onclick = async () => {
            try {
              if (
                !(await confirmDialog(
                  I18n.t("将用线上目录版本覆盖本机技能「{name}」。确定更新？", {
                    name: it.id,
                  }),
                  { title: I18n.t("更新技能") },
                ))
              )
                return;
              const rr = await installSkillFromRepo(it, repo, {
                overwrite: true,
              });
              if (rr && rr.ok === false) throw new Error(rr.error);
              toast(I18n.t("已更新 ") + it.id, "ok");
            } catch (e) {
              toast(I18n.t("更新失败：") + (e.message || String(e)), "err");
            }
            await refreshInstalled();
            render();
          };
          btns.appendChild(upd);
        }
        if (canUninstall) {
          const rm = document.createElement("button");
          rm.className = "mini danger";
          rm.textContent = I18n.t("卸载");
          rm.onclick = async () => {
            try {
              let rr;
              if (itemKind === "plugins") {
                if (!(await confirmDialog(I18n.t("卸载插件 ") + it.id + I18n.t("？引擎将自动重启。"), { title: I18n.t("卸载插件"), danger: true, okText: I18n.t("卸载") }))) return;
                rr = await window.api.dshPluginRemove(it.id);
              } else if (itemKind === "skills") {
                if (!(await confirmDialog(I18n.t("移除技能 ") + it.id + I18n.t("？"), { title: I18n.t("移除技能"), danger: true, okText: I18n.t("移除") }))) return;
                rr = await window.api.skillRemove(it.id);
              } else {
                if (!(await confirmDialog(I18n.t("移除 MCP 服务器 ") + it.id + I18n.t("？引擎将自动重启。"), { title: I18n.t("移除 MCP"), danger: true, okText: I18n.t("移除") }))) return;
                rr = await window.api.dshMcpRemove(it.id);
              }
              if (rr && rr.ok === false) throw new Error(rr.error);
              toast(I18n.t("已卸载 ") + it.id, "ok");
            } catch (e) {
              toast(I18n.t("卸载失败：") + (e.message || String(e)), "err");
            }
            await refreshInstalled();
            render();
          };
          btns.appendChild(rm);
        }
      } else {
        const inBtn = document.createElement("button");
        inBtn.className = "mini primary";
        inBtn.textContent = I18n.t("安装");
        inBtn.onclick = async () => {
          try {
            let rr;
            if (itemKind === "plugins") {
              rr = await window.api.dshPluginAdd(it.install || it.id);
            } else if (itemKind === "skills") {
              rr = await installSkillFromRepo(it, repo);
            } else {
              rr = await window.api.dshMcpAdd({
                serverName: it.id,
                transport: it.transport || "stdio",
                command: it.command || "npx.cmd",
                args: it.args || "-y @modelcontextprotocol/server-" + it.id,
                url: it.mcpUrl || "",
              });
            }
            if (rr && rr.ok === false) throw new Error(rr.error);
            toast(I18n.t("已安装 ") + it.id, "ok");
          } catch (e) {
            toast(I18n.t("安装失败：") + (e.message || String(e)), "err");
          }
          await refreshInstalled();
          render();
        };
        btns.appendChild(inBtn);
      }
      card.appendChild(nm);
      card.appendChild(ds);
      card.appendChild(meta);
      card.appendChild(btns);
      grid.appendChild(card);
    }
  };
  search.addEventListener("input", render);
  paintTabs();
  await refreshInstalled();
  await load();
  render();
}

/* 添加自定义在线源:MTNode catalog.json / npm search / jsDelivr repo */
function openAddStoreSource() {
  openOverlay(I18n.t("添加在线源"));
  overlayPersistent = true;
  const body = $("#ovBody");
  const f1 = document.createElement("label");
  f1.className = "n-field";
  f1.appendChild(document.createTextNode(I18n.t("名称（显示为标签）")));
  const nameInp = document.createElement("input");
  nameInp.type = "text";
  nameInp.placeholder = I18n.t("如「团队插件源」");
  f1.appendChild(nameInp);
  body.appendChild(f1);
  const f2 = document.createElement("label");
  f2.className = "n-field";
  f2.appendChild(document.createTextNode(I18n.t("类型")));
  const kindSel = document.createElement("select");
  for (const [v, l] of [
    ["catalog", I18n.t("MTNode 目录（插件+技能+MCP）")],
    ["plugins", I18n.t("插件（npm search 或 MTNode catalog）")],
    ["skills", I18n.t("技能（jsDelivr 或 MTNode catalog）")],
    ["mcp", I18n.t("MCP（jsDelivr 或 MTNode catalog）")],
  ]) {
    const o = document.createElement("option");
    o.value = v;
    o.textContent = l;
    kindSel.appendChild(o);
  }
  f2.appendChild(kindSel);
  body.appendChild(f2);
  const f3 = document.createElement("label");
  f3.className = "n-field";
  f3.appendChild(document.createTextNode("URL"));
  settingsTipBeside(
    f3,
    "MTNode 目录填 catalog.json 即可（官方源已预置）。也可填 npm search 或 jsDelivr repo；技能子目录含 SKILL.md。",
    "在线源说明",
  );
  const urlInp = document.createElement("input");
  urlInp.type = "text";
  urlInp.placeholder = I18n.t("MTNode 目录：http://mt-agent.com/mtnode/ext/catalog.json");
  kindSel.addEventListener("change", () => {
    if (kindSel.value === "catalog" && !urlInp.value.trim()) {
      urlInp.value = MTNODE_EXT_CATALOG;
    }
  });
  f3.appendChild(urlInp);
  body.appendChild(f3);
  const f4 = document.createElement("label");
  f4.className = "n-field";
  f4.appendChild(document.createTextNode(I18n.t("子目录（可选，技能/MCP 的列表所在目录）")));
  const pathInp = document.createElement("input");
  pathInp.type = "text";
  pathInp.placeholder = I18n.t("如 skills 或 src；留空 = 仓库根目录");
  f4.appendChild(pathInp);
  body.appendChild(f4);
  const foot = $("#ovFoot");
  const cancel = document.createElement("button");
  cancel.className = "mini";
  cancel.textContent = I18n.t("取消");
  cancel.onclick = closeOverlay;
  const ok = document.createElement("button");
  ok.className = "mini primary";
  ok.textContent = I18n.t("添加");
  ok.onclick = async () => {
    const label = nameInp.value.trim();
    const url = urlInp.value.trim();
    if (!label || !url) {
      toast(I18n.t("请填写名称与 URL"), "warn");
      return;
    }
    if (!/^https?:\/\//.test(url)) {
      toast(I18n.t("URL 需以 http(s):// 开头"), "warn");
      return;
    }
    S.config.onlineRepos = S.config.onlineRepos || [];
    S.config.onlineRepos.push({
      id: "repo_" + Date.now().toString(36),
      label,
      kind: kindSel.value,
      url,
      path: pathInp.value.trim() || "",
      format: /\/catalog\.json$/i.test(url) || kindSel.value === "catalog" ? "mtnode-ext" : "",
    });
    await window.api.configSave(S.config);
    openStoreDialog();
    toast(I18n.t("已添加在线源：") + label, "ok");
  };
  foot.appendChild(cancel);
  foot.appendChild(ok);
}

/* 实时获取该服务商当前可用的模型列表（设置 · 服务商卡片「获取模型」）：
   OpenAI 兼容走主进程 GET <base>/v1/models（或 /models）——**纯 HTTP 元信息读取，
   不调用任何 AI，零 Token 消耗**；Stability 再回退账户信息里的 engines。
   结果落进一个多选对话框：已配的自动勾上（取消勾选 = 只保留不删），新增的默认勾上，
   一键批量加入模型列表；同时按模型元信息标出「能吃图 / 画图」。
   拿不到（老网关没有 /models、Key 无权限）就如实报错，退回手工填写。 */
/* 获取模型选择对话框宿主（#modelPickDlg）：独立于 #overlay 与 #provCfgDlg 的持久浮层。
   z-index 高于 #provCfgDlg (2425)，避免被服务商配置窗遮挡；persistent：仅走取消 / 加入 / ✕ / Esc 关闭。 */
function ensureModelPickDlg() {
  let host = document.getElementById("modelPickDlg");
  if (host) return host;
  host = document.createElement("div");
  host.id = "modelPickDlg";
  host.className = "mt-dialog model-pick-dlg";
  host.tabIndex = -1;
  const box = document.createElement("div");
  box.className = "mt-dialog-box model-pick-box";
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-modal", "true");
  const head = document.createElement("div");
  head.className = "mt-dialog-head";
  const ttl = document.createElement("b");
  ttl.id = "modelPickTitle";
  const xBtn = document.createElement("button");
  xBtn.type = "button";
  xBtn.className = "mini";
  xBtn.id = "modelPickClose";
  xBtn.textContent = "✕";
  xBtn.title = I18n.t("关闭");
  xBtn.onclick = () => closeModelPickDlg();
  head.appendChild(ttl);
  head.appendChild(xBtn);
  const body = document.createElement("div");
  body.className = "mt-dialog-body";
  body.id = "modelPickBody";
  const foot = document.createElement("div");
  foot.className = "mt-dialog-foot";
  foot.id = "modelPickFoot";
  box.appendChild(head);
  box.appendChild(body);
  box.appendChild(foot);
  host.appendChild(box);
  document.body.appendChild(host);
  host.addEventListener("keydown", (ev) => {
    if (ev.key !== "Escape") return;
    ev.preventDefault();
    ev.stopPropagation();
    closeModelPickDlg();
  });
  return host;
}

function closeModelPickDlg() {
  const host = document.getElementById("modelPickDlg");
  if (!host) return;
  host.classList.remove("on");
  const body = host.querySelector("#modelPickBody") || document.getElementById("modelPickBody");
  const foot = host.querySelector("#modelPickFoot") || document.getElementById("modelPickFoot");
  if (body) body.innerHTML = "";
  if (foot) foot.innerHTML = "";
}

async function fetchModelsToProvider(prov, btn) {
  if (!prov) return;
  const apiKey = String(prov.apiKey || "").trim();
  const baseUrl = String(prov.baseUrl || "").trim();
  /* HappyWan / 可灵 / Suno MCP 的地址有内置通道兜底，地址空着也能读 */
  const isHappywan = String(prov.type || "") === "video_happywan";
  const isMcp = isMcpVideoType(String(prov.type || "")) || isMcpMusicType(String(prov.type || ""));
  if (!baseUrl && !isHappywan && !isMcp) {
    toast(I18n.t("未配置接口地址（设置 · API/配置）"), "warn");
    return;
  }
  if (!apiKey && !isMcp) {
    toast(I18n.t("请填写 API Key"), "warn");
    return;
  }
  const label = btn ? btn.textContent : "";
  if (btn) {
    btn.disabled = true;
    btn.textContent = I18n.t("读取中…");
  }
  let r = null;
  try {
    if (!window.api || !window.api.apiListModels) throw new Error(I18n.t("当前版本不支持读取模型列表"));
    r = await window.api.apiListModels({
      id: prov.id || "",
      type: prov.type || "text_openai",
      baseUrl,
      workspaceId: prov.workspaceId || "",
      videoRegion: prov.videoRegion || "",
      videoChannel: prov.videoChannel || "",
      apiKey,
    });
  } catch (e) {
    r = { ok: false, error: (e && e.message) || String(e) };
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = label || I18n.t("获取模型");
    }
  }
  if (!r || !r.ok) {
    const detail = (r && r.error) || "";
    toast(
      (detail || I18n.t("获取模型列表失败")) + I18n.t("（可继续手工添加模型）"),
      "err",
    );
    return;
  }
  const live = (r.models || []).map(String);
  const meta = new Map(
    (r.meta || []).filter((m) => m && m.id).map((m) => [String(m.id), m]),
  );
  const have = new Set(
    (Array.isArray(prov.models) ? prov.models : []).map(String),
  );
  const added = live.filter((m) => !have.has(m));
  if (!live.length) return;
  const host = ensureModelPickDlg();
  const titleEl = host.querySelector("#modelPickTitle") || document.getElementById("modelPickTitle");
  const body = host.querySelector("#modelPickBody") || document.getElementById("modelPickBody");
  const foot = host.querySelector("#modelPickFoot") || document.getElementById("modelPickFoot");
  if (titleEl) {
    titleEl.textContent = I18n.t("获取模型列表");
    /* 口径说明挂到窗标题本身（这一屏没有字段标签可挂；悬停标题即出） */
    settingsTipBeside(
      titleEl,
      "已从服务商接口读取到可用模型（只读元信息，未消耗任何 Token）。勾选要加入下方模型列表的条目：已配置的默认勾上（取消勾选只是不重复添加，不会删除已有项）。",
      "获取模型列表说明",
    );
  }
  if (body) body.innerHTML = "";
  if (foot) foot.innerHTML = "";
  const list = document.createElement("div");
  list.className = "model-pick-list";
  const boxes = [];
  const mkRow = (id, fresh) => {
    const row = document.createElement("label");
    row.className = "mp-row";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = true;
    cb.value = id;
    boxes.push(cb);
    const name = document.createElement("span");
    name.className = "mp-name";
    name.textContent = id;
    row.appendChild(cb);
    row.appendChild(name);
    const mt = meta.get(id);
    const metaKind =
      mt && (mt.kind === "video" || mt.kind === "image" || mt.kind === "text")
        ? mt.kind
        : mt && mt.image === true
          ? "image"
          : mt && mt.video === true
            ? "video"
            : "";
    const kind = metaKind || modelKindOf(S.config, prov.id, id);
    const tag = document.createElement("span");
    tag.className =
      "pk-badge pk-" + (kind === "video" ? "video" : kind === "tts" ? "music" : kind === "image" ? "image" : "text");
    tag.textContent =
      kind === "video" ? I18n.t("视频") : kind === "tts" ? I18n.t("语音") : kind === "image" ? I18n.t("图像") : I18n.t("文本");
    row.appendChild(tag);
    if (mt && mt.input) {
      const vis = document.createElement("span");
      vis.className = "pk-badge pk-mix";
      vis.textContent = I18n.t("能吃图");
      vis.title = I18n.t("该模型支持图片输入（视觉输入），不是「会画图」");
      row.appendChild(vis);
    }
    if (fresh) {
      const nw = document.createElement("span");
      nw.className = "mp-new";
      nw.textContent = I18n.t("新发现");
      row.appendChild(nw);
    }
    list.appendChild(row);
  };
  for (const id of live) mkRow(id, !have.has(id));
  body.appendChild(list);
  const state = document.createElement("div");
  state.className = "settings-hint";
  state.textContent = I18n.t("共 {n} 个模型 · 新发现 {m} 个")
    .replace("{n}", String(live.length))
    .replace("{m}", String(added.length));
  body.appendChild(state);
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "mini";
  cancel.textContent = I18n.t("取消");
  cancel.onclick = closeModelPickDlg;
  const okBtn = document.createElement("button");
  okBtn.type = "button";
  okBtn.className = "mini primary";
  okBtn.textContent = I18n.t("加入所选模型");
  okBtn.onclick = () => {
    /* 勾选顺序 = 服务商返回顺序 = 新的使用优先级（已有的排在最前，保持原顺序） */
    const picked = boxes.filter((b) => b.checked).map((b) => String(b.value));
    const kept = (Array.isArray(prov.models) ? prov.models : []).filter((m) =>
      have.has(String(m)),
    );
    if (picked.length) prov.models = Array.from(new Set(kept.concat(picked)));
    if (picked.length && meta.size) {
      const nextKinds =
        prov.modelKinds && typeof prov.modelKinds === "object"
          ? Object.assign({}, prov.modelKinds)
          : {};
      let kindsChanged = false;
      for (const id of picked) {
        const mt = meta.get(id);
        if (!mt) continue;
        const mk =
          mt.kind === "image" || mt.image === true
            ? "image"
            : mt.kind === "video" || mt.video === true
              ? "video"
              : "";
        if (mk && nextKinds[id] !== mk) {
          nextKinds[id] = mk;
          kindsChanged = true;
        }
      }
      if (kindsChanged) prov.modelKinds = nextKinds;
    }
    closeModelPickDlg();
    settingsSaved(0);
    if (typeof settingsSaveNow === "function") settingsSaveNow();
    /* 就地重画 #provCfgDlg（不再关闭配置窗或重建 #overlay），同时回刷瓷砖与画布下拉 */
    const cfgHost = document.getElementById("provCfgDlg");
    if (cfgHost && cfgHost.classList.contains("on") && typeof openProviderConfigDialog === "function") {
      try {
        openProviderConfigDialog(prov);
      } catch {}
    }
    if (typeof repaintSettingsProvTiles === "function") repaintSettingsProvTiles();
    if (typeof settingsProvTilesRepaint === "function") settingsProvTilesRepaint();
    if (typeof settingsVideoHubRepaint === "function") {
      try {
        settingsVideoHubRepaint();
      } catch {}
    }
    if (typeof settingsTtsHubRepaint === "function") {
      try {
        settingsTtsHubRepaint();
      } catch {}
    }
    if (typeof renderCanvas === "function") {
      try {
        renderCanvas();
      } catch {}
    }
    toast(
      I18n.t("已加入 {n} 个模型（新发现 {m} 个）")
        .replace("{n}", String(picked.length))
        .replace("{m}", String(added.length)),
      "ok",
    );
  };
  foot.appendChild(cancel);
  foot.appendChild(okBtn);
  host.classList.add("on");
  host.focus();
}

/* 设置页：无 Token 消耗校验 API Key（内联状态提示 + 明确区分真校验与「无校验接口」） */
function setKeyTestStatusEl(btn, kind, text) {
  if (!btn || !btn.parentNode) return;
  const host = btn.parentNode.parentNode || btn.parentNode;
  if (!host || !host.appendChild) return;
  let msgEl = host.querySelector(".pf-key-test-msg");
  if (!text) {
    if (msgEl && msgEl.parentNode) msgEl.parentNode.removeChild(msgEl);
    return;
  }
  if (!msgEl) {
    msgEl = document.createElement("div");
    msgEl.className = "pf-key-test-msg";
    host.appendChild(msgEl);
  }
  msgEl.className = "pf-key-test-msg" + (kind ? " is-" + kind : "");
  msgEl.textContent = text;
}

async function validateProviderApiKey(prov, btn) {
  const p = prov || {};
  const pType = String(p.type || "text_openai");
  const apiKey = String(p.apiKey || "").trim();
  const baseUrl = String(p.baseUrl || "").trim();
  const isHappywan = pType === "video_happywan";
  const isMcp = isMcpVideoType(pType) || isMcpMusicType(pType);
  const isTts = /^tts_/i.test(pType);
  if (!apiKey && !isMcp && !isTts) {
    const m = I18n.t("请填写 API Key");
    setKeyTestStatusEl(btn, "warn", "ⓘ " + m);
    toast(m, "warn");
    return false;
  }
  if (!baseUrl && !isHappywan && !isMcp && (!isTts || pType === "tts_custom")) {
    const m = I18n.t("未配置接口地址（设置 · API/配置）");
    setKeyTestStatusEl(btn, "warn", "ⓘ " + m);
    toast(m, "warn");
    return false;
  }
  if (!window.api || typeof window.api.apiValidateKey !== "function") {
    const m = I18n.t("当前环境不支持在线验证 API Key");
    setKeyTestStatusEl(btn, "warn", "ⓘ " + m);
    toast(m, "warn");
    return false;
  }
  const origLabel = (btn && btn.dataset && btn.dataset.origLabel) || (btn ? btn.textContent : "") || I18n.t("验证");
  if (btn) {
    if (btn.dataset) btn.dataset.origLabel = origLabel;
    btn.disabled = true;
    btn.textContent = I18n.t("验证中…");
  }
  setKeyTestStatusEl(btn, "busy", I18n.t("正在验证 API Key…"));
  let tempLabel = "";
  try {
    const r = await window.api.apiValidateKey({
      id: p.id || "",
      name: p.name || "",
      source: p.source || "",
      type: pType,
      baseUrl,
      workspaceId: p.workspaceId || "",
      videoRegion: p.videoRegion || "",
      videoCreatePath: p.videoCreatePath || "",
      videoChannel: p.videoChannel || "",
      ttsAppId: p.ttsAppId || p.appId || "",
      ttsSecretId: p.ttsSecretId || p.secretId || "",
      ttsApiSecret: p.ttsApiSecret || p.apiSecret || "",
      ttsChannel: p.ttsChannel || "",
      mcpUrl: p.mcpUrl || "",
      apiKey,
    });
    if (r && r.ok) {
      if (r.unsupported) {
        const msg = String(r.message || I18n.t("该服务商暂未提供无消耗的 Key 校验功能，请以实际调用为准"));
        setKeyTestStatusEl(btn, "warn", "ⓘ " + msg);
        toast(msg, "warn");
        tempLabel = I18n.t("无校验接口");
        return true;
      }
      const msg = String(r.message || I18n.t("API Key 验证成功（无 Token 消耗）"));
      setKeyTestStatusEl(btn, "ok", "✓ " + msg);
      toast(msg, "copy");
      tempLabel = I18n.t("✓ 已通过");
      return true;
    }
    const detail = r && r.error ? String(r.error) : I18n.t("服务商未返回明确原因");
    const errText =
      detail.indexOf(I18n.t("API Key 验证失败")) === 0
        ? detail
        : I18n.t("API Key 验证失败") + (detail ? "：" + detail : "");
    setKeyTestStatusEl(btn, "err", "✕ " + errText);
    toast(errText, "err");
    return false;
  } catch (e) {
    const errText = I18n.t("API Key 验证失败") + "：" + ((e && e.message) || String(e));
    setKeyTestStatusEl(btn, "err", "✕ " + errText);
    toast(errText, "err");
    return false;
  } finally {
    if (btn) {
      btn.disabled = false;
      if (tempLabel) {
        btn.textContent = tempLabel;
        setTimeout(() => {
          if (btn.textContent === tempLabel) btn.textContent = origLabel;
        }, 2200);
      } else {
        btn.textContent = origLabel;
      }
    }
  }
}

/* 提供商网格的回刷句柄：设置窗重开时重绑，配置对话框关窗时回刷一次。
   旁边的 settingsTopupRepaint 只管「无 Key 时的 DeepSeek 官方充值通道」那条横幅，
   可以单独调用（在 Key 输入框里打字就即时收起 / 回来，不必等关窗）。 */
let settingsProvTilesRepaint = null;
let settingsTopupRepaint = null;
let settingsRelayRepaint = null;
function repaintSettingsProvTiles() {
  if (typeof settingsProvTilesRepaint === "function") {
    try {
      settingsProvTilesRepaint();
    } catch {}
  }
  repaintSettingsTopup();
  repaintSettingsRelay();
}
function repaintSettingsRelay() {
  if (typeof settingsRelayRepaint === "function") {
    try {
      settingsRelayRepaint();
    } catch {}
  }
}
function repaintSettingsTopup() {
  if (typeof settingsTopupRepaint === "function") {
    try {
      settingsTopupRepaint();
    } catch {}
  }
}

/* 提供商网格里的一格：只显示标题（服务商名称），点击弹出该服务商的配置对话框 */
function provTile(prov, i) {
  const tile = document.createElement("button");
  tile.type = "button";
  /* 角标分两种叫法：用户自己关掉的（已停用）/ 中转服务余额耗尽的（余额不足）——
     两者都不进模型选择器，但用户该做的事完全不同（一个是取消勾选，一个是去充值）。 */
  const state =
    typeof providerStateText === "function" ? providerStateText(prov) : "";
  const relay = typeof MtRelay !== "undefined" && MtRelay.isRelay(prov);
  const isCodexTile = String((prov && prov.engine) || "") === "codex_cli";
  const tileTag = state || (isCodexTile ? "Codex CLI" : "");
  tile.className =
    "prov-tile" +
    (i === 0 ? " pri" : "") +
    (state ? " off" : "") +
    (relay ? " relay" : "");
  tile.title =
    (i === 0 ? I18n.t("当前优先使用") + " · " : "") +
    I18n.t("点击配置该服务商") +
    /* 停用只影响「出现在模型选择器里」，卡片照旧留着、可编辑、可恢复 */
    (state ? " · " + state : "") +
    (isCodexTile ? " · Codex CLI" : "") +
    (relay ? " · " + I18n.t("接入信息由 MTNode 账号托管") : "");
  const name = document.createElement("span");
  name.className = "prov-tile-name";
  name.textContent = prov.name || I18n.t("（未命名）");
  tile.appendChild(name);
  if (tileTag) {
    const tag = document.createElement("span");
    tag.className = "prov-tile-off";
    tag.textContent = tileTag;
    tile.appendChild(tag);
  }
  tile.onclick = () => openProviderConfigDialog(prov);
  return tile;
}

/* 服务商具体配置对话框：独立宿主 #provCfgDlg（.mt-dialog，层级高于 #overlay）。
   #overlay 全应用独一份、不能叠窗，所以这里不用 openOverlay——设置窗原样留在
   下面，用户改到一半的其它设置项（网格间距 / 主题 / 智能能力）不会被冲掉。
   persistent：点蒙层 / 点外部一律不关，关窗只走窗内「完成」或 Esc。 */
function ensureProvCfgDlg() {
  let host = document.getElementById("provCfgDlg");
  if (host) return host;
  host = document.createElement("div");
  host.id = "provCfgDlg";
  host.className = "mt-dialog prov-cfg-dlg";
  host.tabIndex = -1;
  host.innerHTML =
    '<div class="mt-dialog-box prov-cfg-box" role="dialog" aria-modal="true">' +
    '<div class="mt-dialog-head"><b id="provCfgTitle"></b></div>' +
    '<div class="mt-dialog-body" id="provCfgBody"></div>' +
    '<div class="mt-dialog-foot" id="provCfgFoot"></div>' +
    "</div>";
  document.body.appendChild(host);
  host.addEventListener("keydown", (ev) => {
    if (ev.key !== "Escape") return;
    ev.preventDefault();
    closeProvCfgDlg();
  });
  return host;
}

function closeProvCfgDlg() {
  const host = document.getElementById("provCfgDlg");
  if (host) {
    host.classList.remove("on");
    /* 中转卡那次订阅（openProviderConfigDialog 里挂的）随关窗退掉 */
    if (host.__relayOff) {
      try {
        host.__relayOff();
      } catch {}
      host.__relayOff = null;
    }
  }
  /* 收子对话框 = 打字类改动（名称 / Base URL / API Key）的防抖该落地了：
     设置页没有「保存设置」兜底，这里不 flush 就会丢掉最后一次编辑 */
  settingsSaveNow();
  repaintSettingsProvTiles();
  if (typeof settingsVideoHubRepaint === "function") {
    try {
      settingsVideoHubRepaint();
    } catch {}
  }
  if (typeof settingsTtsHubRepaint === "function") {
    try {
      settingsTtsHubRepaint();
    } catch {}
  }
  /* 节点上的服务商 / 模型下拉读的是 S.config.providers：改完顺手重绘一次画布，
     让「加了一家服务商」在画布上立刻可见，而不是等设置窗关掉 */
  if (typeof renderCanvas === "function") {
    try {
      renderCanvas();
    } catch {}
  }
}

function openProviderConfigDialog(prov) {
  const host = ensureProvCfgDlg();
  const titleEl = host.querySelector("#provCfgTitle");
  const bodyEl = host.querySelector("#provCfgBody");
  const footEl = host.querySelector("#provCfgFoot");
  /* 每次重画都按「服务商对象」重算下标：窗口开着时也能删 / 调优先级。
     对象在 config.providers 里被整只换掉（中转卡每次同步都会重建一份，见
     renderer/app-relay.js 的 applyDoc）时必须**按 id / source 重绑到新的那一只**，
     不能判成「已删除」：老写法只看 indexOf(prov)，中转卡一同步就把自己这张窗关掉，
     用户看到的就是「打开立刻被自动关闭」。 */
  let alive = true;
  const resolve = () => {
    const list = (S.config && Array.isArray(S.config.providers) && S.config.providers) || [];
    if (list.indexOf(prov) >= 0) return prov;
    const id = String((prov && prov.id) || "");
    const src = String((prov && prov.source) || "");
    const hit =
      (id && list.find((p) => p && String(p.id || "") === id)) ||
      (src && list.find((p) => p && String(p.source || "") === src)) ||
      null;
    return hit;
  };
  const paint = () => {
    const cur = resolve();
    if (!cur) {
      /* 真的被删掉了：收窗（关窗路径里会回刷网格）；别再把自己显示回来 */
      alive = false;
      closeProvCfgDlg();
      return;
    }
    prov = cur;
    const i = S.config.providers.indexOf(cur);
    titleEl.textContent =
      I18n.t("服务商配置") + " · " + (prov.name || I18n.t("（未命名）"));
    bodyEl.innerHTML = "";
    bodyEl.appendChild(provCard(prov, i, paint));
    footEl.innerHTML = "";
    const done = document.createElement("button");
    done.type = "button";
    done.className = "mini primary";
    done.textContent = I18n.t("完成");
    /* 过去这里没有「保存」是因为整页设置靠底部的「保存设置」收口；现在这一页
       连那个按钮也去掉了 —— 卡片里的每一项都在改完那一刻写盘，「完成」只收窗 */
    done.title = I18n.t("这张卡的改动已即时生效，点「完成」收窗");
    done.onclick = () => closeProvCfgDlg();
    footEl.appendChild(done);
  };
  paint();
  if (!alive) return;
  /* 插件（llama 等）把新模型清单写回配置后要就地重画这张卡：settingsOnProvidersSynced
     从这里取重画入口（不重开窗、也不丢用户改到一半的输入） */
  host.__paint = () => {
    try {
      paint();
    } catch {}
  };
  host.classList.add("on");
  /* 中转服务卡：打开时本地没有快照才顺手拉一次，并把同步结果落回这张卡
     （判定见 renderer/app-relay.js 的 syncIfStale；订阅 MtRelay 的变更 → 重画，关窗时退订） */
  if (typeof MtRelay !== "undefined" && MtRelay.isRelay(prov)) {
    if (MtRelay.onChange) {
      host.__relayOff = MtRelay.onChange(() => {
        if (!alive) return;
        try {
          paint();
        } catch {}
      });
    }
    if (MtRelay.syncIfStale) {
      try {
        /* retry:true = 快照过期 / 上次失败时自动重拉（卡上没有刷新按钮了） */
        MtRelay.syncIfStale({ retry: true });
      } catch {}
    }
  } else if (host.__relayOff) {
    host.__relayOff();
    host.__relayOff = null;
  }
  try {
    host.focus();
  } catch {}
}

/* 逐模型价目的一行文字（中转只读卡专用）：价目由云端随快照下发（meta.prices），
   与本地「中转按币」计价同一份 —— 用户对不上账时能自己核。
   口径：存的是元（与云端账本同源），括号里给鲸圆币（用户看的就是币）；
   文本行标出「入（未命中 / 缓存命中）· 出」与高峰倍率，图像行给元/张。
   没有价目（老部署没下发 / 老快照）返回空串 —— 卡上不写「—」，免得看着像免费。 */
function relayPriceText(id, meta) {
  const p = ((meta && meta.prices) || {})[id] || null;
  if (!p) return "";
  const coinYuan = Number((meta && meta.coinYuan) || 0) || 0.02; /* 1 币 = ¥0.02（云端汇率优先） */
  const per = 1 / coinYuan; /* 1 元 = 多少币 */
  const y = (v) => "¥" + (Number(v) || 0);
  const coinLabel = (v) => {
    const coins = (Number(v) || 0) * per;
    const rounded = Math.round(coins * 100) / 100;
    if (coins > 0 && rounded === 0) return "<0.01" + I18n.t("币");
    return String(rounded) + I18n.t("币");
  };
  if (p.kind === "video") {
    const ceilCoins = (y0) => {
      const n = Number(y0);
      return Number.isFinite(n) && n > 0 ? Math.ceil(n / coinYuan - 1e-9) : 0;
    };
    const tierTxt = (res, suf) => {
      const ec = Number(p["coinsPerSec" + suf]);
      const ry = Number(p["perSec" + suf]) || 0;
      const by = Number(p["basePerSec" + suf]) || 0;
      const cSec = ec > 0 ? Math.ceil(ec - 1e-9) : ceilCoins(ry);
      const ySec = by > 0 || ec > 0 ? cSec * coinYuan : ry;
      if (!(cSec > 0 || ySec > 0)) return "";
      return res + " " + cSec + I18n.t("币") + "(¥" + ySec.toFixed(2) + ")/" + I18n.t("秒");
    };
    return [tierTxt("480P", "480p"), tierTxt("720P", "720p"), tierTxt("1080P", "1080p")]
      .filter(Boolean)
      .join(" · ");
  }
  if (p.kind === "image") {
    const y0 = Number(p.perImageYuan) || 0;
    return y(y0) + I18n.t("/张") + "（" + coinLabel(y0) + I18n.t("/张") + "）";
  }
  const peak = Number(p.peakMultiplier) || 1;
  return (
    I18n.t("入 ") + y(p.cacheMiss) + "(" + coinLabel(p.cacheMiss) + ")" +
    I18n.t(" · 命中 ") + y(p.cacheHit) + "(" + coinLabel(p.cacheHit) + ")" +
    I18n.t(" · 出 ") + y(p.output) + "(" + coinLabel(p.output) + ")" +
    I18n.t("/百万") +
    (peak > 1 ? I18n.t(" · 高峰 ×") + peak : "")
  );
}

function deepseekOfficialPriceText(modelId) {
  if (typeof costPriceOf !== "function") return null;
  const p = costPriceOf(modelId);
  if (!p) return null;
  const trimNum = (v) => String(Math.round(Number(v) * 10000) / 10000);
  const ratio = typeof costOffPeakRatio === "function" ? costOffPeakRatio() : 0.5;
  const text =
    I18n.t("入 ¥") + trimNum(p.cacheMiss) +
    I18n.t("（命中 ¥") + trimNum(p.cacheHit) +
    I18n.t("）· 出 ¥") + trimNum(p.output) +
    I18n.t("/百万 · 谷时半价") +
    (p.estimated ? I18n.t("（估算）") : "");
  const title =
    I18n.t("DeepSeek 官方计价（每百万 token）") + "\n" +
    I18n.t("高峰（工作日 9:00-12:00 / 14:00-18:00）：入 ¥") + trimNum(p.cacheMiss) +
    I18n.t(" / 命中 ¥") + trimNum(p.cacheHit) +
    I18n.t(" / 出 ¥") + trimNum(p.output) + "\n" +
    I18n.t("空闲（其余时段与周末）：入 ¥") + trimNum(p.cacheMiss * ratio) +
    I18n.t(" / 命中 ¥") + trimNum(p.cacheHit * ratio) +
    I18n.t(" / 出 ¥") + trimNum(p.output * ratio);
  return { text, title };
}

/* ── MTNode 中转服务的余额元件（鲸圆币）──────────────────────────────
   中转余额是本机唯一「按币计费」的钱：快照里的 totalYuan 仍是元（云端不下发币），
   这里只把显示换成币（换算与金币图标见 renderer/app-whalecoin.js）。
   悬停提示**不带汇率** —— 需求口径「账户里不提示 1￥=50 币，只在充值界面提示」，
   汇率那行只写在充值窗（renderer/app-wallet.js 的 #wlRate）。
   MtCoin 缺席（老版渲染层）时退回元的 1 位小数串，界面不至于空着。 */
function relayBalanceEl(totalYuan) {
  const yuan = Number(totalYuan) || 0;
  if (window.MtCoin && window.MtCoin.balanceEl) {
    const bal = window.MtCoin.balanceEl(yuan);
    if (bal) bal.title = I18n.t("鲸圆币");
    return bal;
  }
  return document.createTextNode(
    typeof MtRelay !== "undefined" ? MtRelay.money(yuan) : "¥" + yuan.toFixed(1),
  );
}

/* ── MTNode 中转服务（账号托管）的只读卡 ──────────────────────────────
   口径（共识 · 见 renderer/app-relay.js 与 docs/relay-admin.md）：
     · **大部分设置只读** —— 类型 / 形态 / 名称 / Base URL / API Key / 模型清单
       全部由云端下发或主进程托管，卡上没有一处可编辑接入信息的输入框；
     · 用户能改的只有「启用开关」与「本机优先级 ↑↓」；
     · 不提供「✕ 删除」，也不提供「复制为自定义服务商」——这张卡跟着账号走，
       没充值过的账号根本不会有它（everRecharged=false 时连卡都不建）。 */
function relayProvCard(prov, i, onChange) {
  const card = document.createElement("div");
  card.className = "prov-card relay-card";
  const rerender = () => {
    settingsSaved(0);
    if (typeof onChange === "function") onChange();
  };
  const meta = typeof MtRelay !== "undefined" ? MtRelay.meta(prov) : {};
  const state =
    typeof providerStateText === "function" ? providerStateText(prov) : "";

  /* 头部：#序号 + 名称 + 角标 + ↑↓（没有「✕ 删除」） */
  const head = document.createElement("div");
  head.className = "prov-head";
  const idx = document.createElement("span");
  idx.className = "idx";
  idx.textContent = "#" + (i + 1);
  idx.title =
    i === 0
      ? I18n.t("当前优先使用")
      : I18n.t("供应商使用优先级（越小越优先）");
  head.appendChild(idx);
  const nameSpan = document.createElement("span");
  nameSpan.className = "prov-name" + (i === 0 ? " pri" : "");
  nameSpan.textContent = (prov.name && prov.name !== "MTNode 中转服务" && prov.name !== "MTNode 中转") ? prov.name : I18n.t("MTNode");
  head.appendChild(nameSpan);
  const badge = document.createElement("span");
  badge.className = "relay-badge" + (state ? " bad" : "");
  badge.textContent = state || I18n.t("账号托管");
  head.appendChild(badge);
  const move = document.createElement("span");
  move.className = "prov-move";
  const swap = (a, b) => {
    const arr = S.config.providers;
    const t = arr[a];
    arr[a] = arr[b];
    arr[b] = t;
    rerender();
  };
  const up = document.createElement("button");
  up.type = "button";
  up.className = "mini";
  up.textContent = "↑";
  up.title = I18n.t("提高供应商优先级");
  up.disabled = i === 0;
  up.onclick = (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    if (i > 0) swap(i - 1, i);
  };
  const down = document.createElement("button");
  down.type = "button";
  down.className = "mini";
  down.textContent = "↓";
  down.title = I18n.t("降低供应商优先级");
  down.disabled = i >= S.config.providers.length - 1;
  down.onclick = (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    if (i < S.config.providers.length - 1) swap(i + 1, i);
  };
  move.appendChild(up);
  move.appendChild(down);
  head.appendChild(move);
  card.appendChild(head);

  /* 只读字段：一律 <code> 展示，不放输入框 —— 改不了的东西别长得像能改。
     返回那个 <code> 元素，调用方要补 title / 徽标就自己补（如 API Key 那一行）。 */
  const gridEl = document.createElement("div");
  gridEl.className = "prov-grid";
  const ro = (label, value, wide, tipText, tipLabel) => {
    const f = document.createElement("div");
    f.className = "pf" + (wide ? " pf-wide" : "");
    f.appendChild(document.createTextNode(label));
    /* 说明性文字挂标签本身（见 settingsTipBeside），不再平铺一行灰字 */
    if (tipText) settingsTipBeside(f, tipText, tipLabel);
    const v = document.createElement("code");
    v.className = "relay-ro";
    v.textContent = value == null || value === "" ? "—" : String(value);
    f.appendChild(v);
    gridEl.appendChild(f);
    return v;
  };
  ro(I18n.t("类型"), I18n.t("OpenAI 兼容（由 MTNode 账号下发）"), true);
  const hasVideoKind =
    (typeof relayVideoAllowedForClient !== "function" || relayVideoAllowedForClient()) &&
    (typeof providerHasKind === "function"
      ? providerHasKind(S.config, prov, "video")
      : !!(meta.kinds && Object.values(meta.kinds).some((k) => k === "video")));
  ro(
    I18n.t("形态"),
    I18n.t(
      hasVideoKind
        ? "文本 + 图像 + 视频（同一端点混合，按模型区分）"
        : "文本 + 图像（同一端点混合，按模型区分）",
    ),
    true,
  );
  ro(I18n.t("名称"), (prov.name && prov.name !== "MTNode 中转服务" && prov.name !== "MTNode 中转") ? prov.name : I18n.t("MTNode"));
  ro(I18n.t("接口地址 Base URL"), prov.baseUrl || "", true);
  /* API Key：中转 Key 由账号托管，但**明文就在这张卡上**（主进程写进本机 config.json
     的那一串，见 docs/relay-admin.md）——这里显示完整值（等宽、可选中、长串换行）+ 复制按钮，
     用户拿它就能直接填进 Codex 等 OpenAI 兼容客户端（Base URL 即上面那行接口地址）。
     换票走「更换 Key」按钮（服务端按账号自然日限 5 次），不提供可手改的输入框：
     手改的值下一次同步就会被覆盖，只会让人白改一遍。 */
  {
    const view =
      typeof MtRelay !== "undefined" && MtRelay.keyView
        ? MtRelay.keyView(prov)
        : { key: String(prov.apiKey || ""), authKey: !!String(prov.apiKey || "") };
    const keyText = String(view.key || "");
    const rotate = meta.rotate && typeof meta.rotate === "object" ? meta.rotate : null;
    const kv = ro(
      I18n.t("API Key"),
      keyText,
      true,
      keyText
        ? "可直接用于 Codex 等 OpenAI 兼容客户端：Base URL 就是上面那行接口地址"
        : "",
      "中转 Key 用法",
    );
    kv.classList.add("relay-key");
    kv.title = keyText
      ? I18n.t("这串就是中转 Key：可直接用于 Codex 等 OpenAI 兼容客户端（Base URL 即上面的接口地址）")
      : "";
    const row = document.createElement("div");
    row.className = "relay-keyops";
    const cp = document.createElement("button");
    cp.className = "mini";
    cp.type = "button";
    cp.textContent = I18n.t("复制");
    cp.title = I18n.t("复制中转 Key 到剪贴板");
    cp.disabled = !keyText;
    cp.onclick = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (!keyText) {
        toast(I18n.t("还没有取到中转 Key"), "warn");
        return;
      }
      settingsClipboardWrite(keyText).then((r) =>
        r && r.ok
          ? toast(I18n.t("中转 Key 已复制到剪贴板"), "ok")
          : toast(I18n.t("复制失败，请手动选中后按 Ctrl+C 复制"), "err"),
      );
    };
    const rb = document.createElement("button");
    rb.className = "mini";
    rb.type = "button";
    rb.textContent = I18n.t("更换 Key");
    rb.title = I18n.t("换一张新的中转 Key（旧 Key 立即失效）");
    rb.disabled = !keyText;
    rb.onclick = async (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const left = rotate && typeof rotate.left === "number" ? rotate.left : null;
      const okGo = await confirmDialog(
        I18n.t("确定更换中转 Key？") +
          "\n\n" +
          I18n.t(
            "换新的之后旧 Key 立即失效：正在用旧 Key 的其它客户端（Codex、桌宠、别的电脑）需要重新复制这一串。",
          ) +
          (left == null ? "" : "\n\n" + I18n.t("今日还可更换 {n} 次（每天 5 次）", { n: left })),
        {
          title: I18n.t("更换中转 Key"),
          okText: I18n.t("更换"),
          cancelText: I18n.t("取消"),
        },
      );
      if (!okGo) return;
      if (typeof MtRelay === "undefined" || !MtRelay.rotateKey) {
        toast(I18n.t("更换中转 Key 失败，请稍后重试"), "warn");
        return;
      }
      rb.disabled = true;
      try {
        const r = await MtRelay.rotateKey();
        if (r && r.ok) {
          toast(I18n.t("已更换中转 Key（旧 Key 已失效）"), "ok");
          rerender();
        } else {
          toast((r && r.error) || I18n.t("更换中转 Key 失败，请稍后重试"), "warn");
        }
      } finally {
        rb.disabled = false;
      }
    };
    row.appendChild(cp);
    row.appendChild(rb);
    /* 按钮贴着 API Key 那一格放（跟在 <code> 后面），别在网格里另起一格 */
    (kv.parentElement || gridEl).appendChild(row);
    /* 没票时的两种「下一步该做什么」属于阻断性引导，仍常显（共识：引导不藏）；
       有票时的用法说明挂在上面标签本身（悬停即出）。 */
    if (!keyText) {
      const keyHint = document.createElement("div");
      keyHint.className = "settings-hint";
      keyHint.style.margin = "0";
      keyHint.textContent =
        meta.keyIssue === "server_no_relay_key"
          ? I18n.t("服务端这次没有下发独立中转凭据：稍后会自动重试（与是否重新登录无关）")
          : I18n.t("还没有取到中转 Key：请先登录 MTNode 账号（登录后会自动拉取）");
      gridEl.appendChild(keyHint);
    }
  }

  /* 模型清单：只读视图，逐行标出形态。余额耗尽时整块置灰，但**清单照旧列出来** ——
     让用户看得见这张卡正常时能用什么；它们在节点里选不到（见 app-model-kind.js
     的 providerDisabled / providerRelayBlocked）。 */
  const modelsField = document.createElement("div");
  modelsField.className = "pf pf-wide";
  {
    /* 标题行：价目口径挂在标题文字上（说明不再平铺一行灰字） */
    const head = document.createElement("span");
    head.appendChild(
      document.createTextNode(I18n.t("模型清单（云端下发，从上到下为使用优先级）")),
    );
    settingsTipBeside(
      head,
      "价目由云端随账号下发（元为平台账本口径，括号内为鲸圆币，1 币 = ¥0.02）：会话 Token 统计里中转模型按这份价目折算成币。",
      "价目口径",
    );
    modelsField.appendChild(head);
  }
  const orderBox = document.createElement("div");
  orderBox.className = "model-order relay-model-order" + (meta.blocked ? " off" : "");
  const ids = (meta.models || []).map(String);
  if (!ids.length) {
    const empty = document.createElement("div");
    empty.className = "settings-hint";
    empty.style.margin = "0";
    empty.textContent = I18n.t("账号当前没有可用模型：充值后会自动刷新");
    orderBox.appendChild(empty);
  }
  for (const id of ids) {
    const row = document.createElement("div");
    row.className = "model-order-row relay-model-row";
    const txt = document.createElement("span");
    txt.className = "mo-name";
    txt.textContent = id;
    row.appendChild(txt);
    const kind = document.createElement("span");
    kind.className = "relay-kind";
    const k = (meta.kinds || {})[id];
    kind.textContent = k === "video" ? I18n.t("视频") : k === "image" ? I18n.t("图像") : I18n.t("文本");
    row.appendChild(kind);
    const priceTxt = relayPriceText(id, meta);
    if (priceTxt) {
      const price = document.createElement("span");
      price.className = "relay-price";
      price.textContent = priceTxt;
      price.title = I18n.t("本地计价用的价目（与中转站同一份）：文本按元/百万 token、图像按元/张、视频按鲸圆币/秒（按分辨率区分）");
      row.appendChild(price);
    }
    orderBox.appendChild(row);
  }
  modelsField.appendChild(orderBox);
  gridEl.appendChild(modelsField);
  card.appendChild(gridEl);

  /* 余额：**没有刷新按钮**（需求：移除「刷新中转清单」/ 卡内「刷新」）——
     拉取与失败重试由 MtRelay.syncIfStale 在打开设置 / 卡时自动做，充值到账也会自动重拉。
     口径：充值入口只留一处，用户不必记「充值得去设置里找那张卡」；卡本身只有充过值的
     账号才有（everRecharged），把入口挂在卡上等于对没充值的账号把它藏起来。
     余额按鲸圆币显示（快照里的 totalYuan 仍是元，见本文件 relayBalanceEl）。 */
  const moneyRow = document.createElement("div");
  moneyRow.className = "relay-balance";
  const bal = document.createElement("b");
  bal.appendChild(document.createTextNode(I18n.t("可用余额 ")));
  bal.appendChild(relayBalanceEl(Number(meta.totalYuan) || 0));
  moneyRow.appendChild(bal);
  card.appendChild(moneyRow);

  /* 状态行：上次同步时间 / 余额不足 / 刷新失败原因（三选一，口径见 MtRelay.stateText） */
  const stateLine = document.createElement("div");
  stateLine.className =
    "settings-hint relay-sync" + (meta.blocked || meta.error ? " bad" : "");
  stateLine.style.margin = "0";
  stateLine.textContent =
    typeof MtRelay !== "undefined" ? MtRelay.stateText(prov) : "";
  card.appendChild(stateLine);

  /* ── 启用开关（可改；手动停用后刷新不会自动恢复） ── */
  const offRow = document.createElement("label");
  offRow.className = "pf pf-inline";
  const offCb = document.createElement("input");
  offCb.type = "checkbox";
  offCb.checked =
    typeof providerManuallyOff === "function" && providerManuallyOff(prov);
  offCb.onchange = () => {
    if (offCb.checked) prov.disabled = true;
    else delete prov.disabled;
    settingsSaved(0);
    if (typeof settingsProvTilesRepaint === "function") settingsProvTilesRepaint();
  };
  offRow.appendChild(offCb);
  offRow.appendChild(document.createTextNode(I18n.t("停用该服务商")));
  /* 「停用只影响可见性」这句括注挂勾选项文字本身（悬停即出） */
  settingsTipBeside(offRow, "停用后不出现在模型选择器里", "停用说明");
  card.appendChild(offRow);
  return card;
}

/* ── llama.cpp 本地模型（插件托管那家）：状态徽标 + 「部署 / 停止」──────────────
   服务商条目上的 llamaModels 由插件每次同步写回（见 llama/provider-sync.js），
   这里只读不写：状态文字一律走 I18n（中英同源），状态本身是插件给的英文 key。 */
function llamaProviderManaged(prov) {
  return !!(
    prov &&
    (String(prov.source || "") === "llama-plugin" || String(prov.id || "") === "llama-local")
  );
}
function llamaModelRowOf(prov, modelId) {
  const rows = prov && Array.isArray(prov.llamaModels) ? prov.llamaModels : [];
  const m = String(modelId || "");
  return (
    rows.find((r) => r && (String(r.id) === m || String(r.modelId) === m)) || null
  );
}
function llamaStatusTextOf(row) {
  const s = String((row && row.status) || "downloaded");
  if (s === "running") return "运行中";
  if (s === "starting") return "加载中";
  if (s === "failed") return "加载失败";
  return "未部署";
}

/* 插件把新的模型清单写回配置后：打开着的服务商卡 / 设置页就地刷新（本轮共识 q5：
   部署 / 停止成功后已打开的界面当场刷新，不要求重开）。找不到落点时什么都不做。 */
function settingsOnProvidersSynced() {
  try {
    const dlg = document.getElementById("provCfgDlg");
    if (dlg && dlg.classList.contains("on") && typeof dlg.__paint === "function") {
      dlg.__paint();
      return true;
    }
    if (
      overlayKind === "settings" &&
      typeof openSettingsBody === "function" &&
      document.getElementById("overlay") &&
      document.getElementById("overlay").style.display === "flex"
    ) {
      openSettingsBody();
      return true;
    }
  } catch {}
  return false;
}

function provCard(prov, i, onChange) {
  /* MTNode 中转服务（账号托管）：接入信息与模型清单由云端下发，一处都不许手改，
     走上面那套只读卡（可改的只有启用开关与本机优先级）。 */
  if (typeof MtRelay !== "undefined" && MtRelay.isRelay(prov)) {
    return relayProvCard(prov, i, onChange);
  }
  const card = document.createElement("div");
  card.className = "prov-card";
  /* 类型改 / 排序 / 删除后就地重建这张卡（配置对话框内 = 重画该服务商），
     不整页重开设置，也避免 openSettings() 重读磁盘把未保存的改动吞掉。
     设置页已无「保存设置」：这张卡里的每一项改动都直接落盘（见 settingsSaved）。 */
  const rerender = () => {
    settingsSaved(0);
    if (typeof onChange === "function") onChange();
  };
  const head = document.createElement("div");
  head.className = "prov-head";
  const idx = document.createElement("span");
  idx.className = "idx";
  idx.textContent = "#" + (i + 1);
  idx.title = i === 0 ? I18n.t("当前优先使用") : I18n.t("供应商使用优先级（越小越优先）");
  head.appendChild(idx);
  const nameSpan = document.createElement("span");
  nameSpan.className = "prov-name" + (i === 0 ? " pri" : "");
  nameSpan.textContent = prov.name || I18n.t("（未命名）");
  head.appendChild(nameSpan);
  const move = document.createElement("span");
  move.className = "prov-move";
  const up = document.createElement("button");
  up.type = "button";
  up.className = "mini";
  up.textContent = "↑";
  up.title = I18n.t("提高供应商优先级");
  up.disabled = i === 0;
  up.onclick = (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    if (i <= 0) return;
    const arr = S.config.providers;
    const t = arr[i - 1];
    arr[i - 1] = arr[i];
    arr[i] = t;
    rerender();
  };
  const down = document.createElement("button");
  down.type = "button";
  down.className = "mini";
  down.textContent = "↓";
  down.title = I18n.t("降低供应商优先级");
  down.disabled = i >= S.config.providers.length - 1;
  down.onclick = (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    if (i >= S.config.providers.length - 1) return;
    const arr = S.config.providers;
    const t = arr[i + 1];
    arr[i + 1] = arr[i];
    arr[i] = t;
    rerender();
  };
  move.appendChild(up);
  move.appendChild(down);
  head.appendChild(move);
  /* 官方 DeepSeek 供应商不允许删除（需求）：这里不给「✕ 删除」，只留一枚只读角标。
     模型仍然可以手动增删 / 排序（下方「添加模型」）—— 以后官方上新模型直接加一行即可，
     不必等应用更新；真要删整家只能改配置文件，界面上不给这个入口。 */
  if (typeof dsIsOfficialProvider === "function" && dsIsOfficialProvider(prov)) {
    const locked = document.createElement("span");
    locked.className = "prov-locked";
    locked.textContent = I18n.t("官方 · 不可删除");
    locked.title = I18n.t(
      "官方 DeepSeek 供应商不允许删除；模型可以手动增删与排序（以后官方上新模型直接在「添加模型」里加）",
    );
    head.appendChild(locked);
  } else {
    const del = document.createElement("span");
    del.className = "del";
    del.textContent = I18n.t("✕ 删除");
    del.title = I18n.t("删除该服务商");
    del.onclick = () => {
      const pid = prov && prov.id ? String(prov.id) : "";
      S.config.providers.splice(i, 1);
      if (pid) {
        /* 记入删除清单，随保存持久化：重启时 ensureDefaultProviders()
           不再把该默认项补回来 */
        S.config.removedProviders = Array.isArray(S.config.removedProviders)
          ? S.config.removedProviders.slice()
          : [];
        if (S.config.removedProviders.indexOf(pid) < 0)
          S.config.removedProviders.push(pid);
      }
      rerender();
    };
    head.appendChild(del);
  }
  card.appendChild(head);

  const gridEl = document.createElement("div");
  gridEl.className = "prov-grid";

  const mkField = (label, ctrl, wide, tipText, tipLabel) => {
    const f = document.createElement("label");
    f.className = "pf" + (wide ? " pf-wide" : "");
    f.appendChild(document.createTextNode(label));
    /* 字段口径挂在字段标签本身（见 settingsTipBeside） */
    if (tipText) settingsTipBeside(f, tipText, tipLabel);
    f.appendChild(ctrl);
    gridEl.appendChild(f);
    return f;
  };

  const typeSel = document.createElement("select");
  for (const [v, l] of PROVIDER_TYPE_LABELS) {
    const o = document.createElement("option");
    o.value = v;
    o.textContent = I18n.t(l);
    typeSel.appendChild(o);
  }
  typeSel.value = prov.type;
  typeSel.onchange = () => {
    prov.type = typeSel.value;
    rerender();
  };
  mkField(I18n.t("类型"), typeSel);

  /* 形态（文本 / 图像 / 视频）：在类型旁把「这个服务商算哪一类」说清楚 ——
     过去只有类型名（text_openai / image_openai …），同一个 OpenAI 兼容端点既挂
     多类模型时分不清，节点还会因此选不到这家。形态由模型列表逐个识别
     （见 renderer/app-model-kind.js），配错的一键纠回。 */
  const kinds = providerKinds(S.config, prov);
  const kindLabelOf = (k) =>
    k === "music" ? I18n.t("音乐生成") : k === "video" ? I18n.t("视频生成") : k === "image" ? I18n.t("图像生成") : I18n.t("文本");
  const kindHint =
    kinds.length > 1
      ? kinds.map((k) => (k === "music" ? I18n.t("音乐") : k === "video" ? I18n.t("视频") : k === "image" ? I18n.t("图像") : I18n.t("文本"))).join(" + ") +
        I18n.t("（同一端点混合，按模型区分）")
      : kindLabelOf(kinds[0]);
  const kindWrap = document.createElement("div");
  kindWrap.className = "pf-kind";
  const kindTag = document.createElement("span");
  kindTag.className = "pk-badge pk-" + (kinds.length > 1 ? "mix" : kinds[0]);
  kindTag.textContent = kindHint;
  kindWrap.appendChild(kindTag);
  const wantType = providerTypeForKind(prov.type, kinds[0]);
  if (wantType !== prov.type) {
    const fix = document.createElement("button");
    fix.type = "button";
    fix.className = "mini";
    fix.textContent = I18n.t("按模型纠正类型");
    fix.title = I18n.t(
      "服务商类型与模型形态不符：按模型列表把类型改为对应的文本 / 图像 / 视频类型，改完节点即可选到这些模型",
    );
    fix.onclick = (ev) => {
      ev.preventDefault();
      prov.type = wantType;
      rerender();
    };
    kindWrap.appendChild(fix);
  }
  mkField(I18n.t("形态"), kindWrap, true);

  const nameInp = document.createElement("input");
  nameInp.type = "text";
  nameInp.value = prov.name || "";
  nameInp.placeholder = I18n.t("服务商名称");
  nameInp.oninput = () => {
    prov.name = nameInp.value;
    nameSpan.textContent = nameInp.value || I18n.t("（未命名）");
    /* 打字合并写盘；空名称不立刻把整格服务商弄丢（收口在关窗时做） */
    settingsSaved(600);
  };
  mkField(I18n.t("名称"), nameInp);

  const urlInp = document.createElement("input");
  urlInp.type = "text";
  urlInp.value = prov.baseUrl || "";
  urlInp.placeholder = "https://api.example.com/v1";
  urlInp.oninput = () => {
    prov.baseUrl = urlInp.value;
    /* HappyWan / 可灵 MCP 手改地址 = 走自定义通道：否则内置通道会在下次解析时把地址改回去 */
    if (prov.type === "video_happywan" && happywanChannelOf(prov) === HAPPYWAN_CHANNEL_CUSTOM)
      prov.videoChannel = HAPPYWAN_CHANNEL_CUSTOM;
    if (prov.type === "video_kling_mcp" && klingMcpChannelOf(prov) === KLING_MCP_CHANNEL_CUSTOM)
      prov.videoChannel = KLING_MCP_CHANNEL_CUSTOM;
    if (isTtsPlatformType(prov.type)) _ttsPlatformStatusCache.delete(prov.id);
    settingsSaved(600);
  };
  const urlField = mkField(I18n.t("接口地址 Base URL"), urlInp, true);

  /* ── 视频服务商专属配置（千问 HappyWan / MAGI-2 / 自定义视频 API）──
     HappyWan 的地址由「服务通道」给出（按量付费 / Token Plan 二选一，另留百炼公网与自定义），
     用户不需要手填；历史配置里的兼容模式尾巴与误填的业务空间在这里当场收敛。 */
  if (prov.type === "video_happywan") {
    const rawBase = String(prov.baseUrl || "").trim();
    const legacyWs = String(prov.workspaceId || "").trim();
    let curChannel = happywanChannelOf(prov);
    if (!curChannel) curChannel = HAPPYWAN_DEFAULT_CHANNEL;
    let migrated = false;
    /* 老配置的 {WorkspaceId} 占位符先替换（有业务空间才替换），再统一归一 */
    const expanded = /\{workspaceid\}/i.test(rawBase) && legacyWs
      ? rawBase.replace(/\{workspaceid\}/gi, legacyWs)
      : rawBase;
    const fixedBase = normalizeHappywanBaseUrl(expanded);
    if (curChannel !== HAPPYWAN_CHANNEL_CUSTOM) {
      const target = happywanChannelById(curChannel).baseUrl;
      if (String(prov.videoChannel || "") !== curChannel) {
        prov.videoChannel = curChannel;
        migrated = true;
      }
      if (rawBase !== target) {
        prov.baseUrl = target;
        urlInp.value = target;
        migrated = true;
      }
    } else if (fixedBase && fixedBase !== rawBase) {
      /* 自定义地址里混进了 /compatible-mode/v1 或 Key：剥干净，别让它继续 404 */
      prov.baseUrl = fixedBase;
      urlInp.value = fixedBase;
      migrated = true;
    }
    /* 业务空间被误填成一条 URL（历史粘贴事故）：清掉，别再拼出双协议地址 */
    if (legacyWs && /^https?:\/\//i.test(legacyWs)) {
      delete prov.workspaceId;
      migrated = true;
    }
    /* 归一就是修复：当场写盘，用户不必做任何操作，下次出片直接走对的那条路 */
    if (migrated) settingsSaved(0);

    const chSel = document.createElement("select");
    for (const c of HAPPYWAN_CHANNELS) {
      const o = document.createElement("option");
      o.value = c.id;
      o.textContent = happywanChannelLabel(c) + "（" + c.host + "）";
      chSel.appendChild(o);
    }
    {
      const o = document.createElement("option");
      o.value = HAPPYWAN_CHANNEL_CUSTOM;
      o.textContent = I18n.t("自定义地址（自行填写 Base URL）");
      chSel.appendChild(o);
    }
    chSel.value = curChannel;
    const syncUrlBox = () => {
      const custom = chSel.value === HAPPYWAN_CHANNEL_CUSTOM;
      urlInp.readOnly = !custom;
      urlInp.style.opacity = custom ? "" : "0.7";
      urlInp.title = custom ? "" : I18n.t("这条通道的地址由内置配置提供，无需手填");
    };
    chSel.onchange = () => {
      const id = chSel.value;
      if (id === HAPPYWAN_CHANNEL_CUSTOM) {
        prov.videoChannel = HAPPYWAN_CHANNEL_CUSTOM;
        urlInp.value = String(prov.baseUrl || "");
      } else {
        const c = happywanChannelById(id);
        prov.videoChannel = c.id;
        prov.baseUrl = c.baseUrl;
        urlInp.value = c.baseUrl;
      }
      syncUrlBox();
      settingsSaved(0);
    };
    const chField = mkField(I18n.t("服务通道"), chSel, true);
    settingsTipBeside(
      chField,
      "千问只提供一种原生视频接口，按量付费与 Token Plan 只是计费通道不同、协议完全一样：二选一即可，地址自动配好，不用手填。自定义留给自己搭的代理或网关。",
      "服务通道说明",
    );
    syncUrlBox();
  } else if (prov.type === "video_kling_mcp") {
    let curCh = klingMcpChannelOf(prov);
    if (!curCh) curCh = KLING_MCP_DEFAULT_CHANNEL;
    let migrated = false;
    if (curCh !== KLING_MCP_CHANNEL_CUSTOM) {
      const target = klingMcpChannelById(curCh).baseUrl;
      if (String(prov.videoChannel || "") !== curCh) {
        prov.videoChannel = curCh;
        migrated = true;
      }
      if (String(prov.baseUrl || "").trim() !== target) {
        prov.baseUrl = target;
        urlInp.value = target;
        migrated = true;
      }
    }
    if (migrated) settingsSaved(0);

    const chSel = document.createElement("select");
    for (const c of KLING_MCP_CHANNELS) {
      const o = document.createElement("option");
      o.value = c.id;
      o.textContent = klingMcpChannelLabel(c) + "（" + c.host + "）";
      chSel.appendChild(o);
    }
    {
      const o = document.createElement("option");
      o.value = KLING_MCP_CHANNEL_CUSTOM;
      o.textContent = I18n.t("自定义 MCP 地址（自行填写 Base URL）");
      chSel.appendChild(o);
    }
    chSel.value = curCh;
    const syncKlingUrlBox = () => {
      const custom = chSel.value === KLING_MCP_CHANNEL_CUSTOM;
      urlInp.readOnly = !custom;
      urlInp.style.opacity = custom ? "" : "0.7";
      urlInp.title = custom ? "" : I18n.t("该区域的官方 MCP 地址由内置配置提供，无需手填");
    };
    let refreshKlingAuthUi = () => {};
    chSel.onchange = () => {
      const id = chSel.value;
      if (id === KLING_MCP_CHANNEL_CUSTOM) {
        prov.videoChannel = KLING_MCP_CHANNEL_CUSTOM;
        urlInp.value = String(prov.baseUrl || "");
      } else {
        const c = klingMcpChannelById(id);
        prov.videoChannel = c.id;
        prov.baseUrl = c.baseUrl;
        urlInp.value = c.baseUrl;
      }
      syncKlingUrlBox();
      settingsSaved(0);
      refreshKlingAuthUi(false);
    };
    const chField = mkField(I18n.t("可灵区域（国内 / 国际）"), chSel, true);
    settingsTipBeside(
      chField,
      "可灵国内版（klingai.com）与国际版（kling.ai）账号、灵感值与任务各自独立；选定对应区服后点击下方「登录可灵账号」在浏览器授权即可。",
      "可灵区域说明",
    );
    syncKlingUrlBox();

    /* 可灵 AI 官方 MCP OAuth 2.1 登录授权面板（替代 API Key 输入框） */
    const authBox = document.createElement("div");
    authBox.style.cssText =
      "display:flex;flex-direction:column;gap:8px;padding:10px 12px;border:1px solid var(--border, #8884);border-radius:8px;background:var(--bg-soft, rgba(128,128,128,0.06))";
    const statusLine = document.createElement("div");
    statusLine.style.cssText = "font-size:12.5px;line-height:1.5";
    statusLine.textContent = I18n.t("正在检查可灵 AI 登录状态…");
    const subLine = document.createElement("div");
    subLine.style.cssText = "font-size:11.5px;opacity:.75;line-height:1.45";
    const btnRow = document.createElement("div");
    btnRow.style.cssText = "display:flex;gap:8px;flex-wrap:wrap;align-items:center";

    const loginBtn = document.createElement("button");
    loginBtn.type = "button";
    loginBtn.className = "mini primary";
    loginBtn.textContent = I18n.t("登录可灵账号");

    const cancelLoginBtn = document.createElement("button");
    cancelLoginBtn.type = "button";
    cancelLoginBtn.className = "mini";
    cancelLoginBtn.textContent = I18n.t("取消登录");
    cancelLoginBtn.style.display = "none";

    const refreshBtn = document.createElement("button");
    refreshBtn.type = "button";
    refreshBtn.className = "mini";
    refreshBtn.textContent = I18n.t("刷新状态与模型");

    const logoutBtn = document.createElement("button");
    logoutBtn.type = "button";
    logoutBtn.className = "mini";
    logoutBtn.textContent = I18n.t("退出登录");
    logoutBtn.style.display = "none";

    btnRow.appendChild(loginBtn);
    btnRow.appendChild(cancelLoginBtn);
    btnRow.appendChild(refreshBtn);
    btnRow.appendChild(logoutBtn);
    authBox.appendChild(statusLine);
    authBox.appendChild(subLine);
    authBox.appendChild(btnRow);

    const applyKlingModelsSync = (models, meta) => syncModelsIntoVideoProvider(prov, models, meta);

    const renderKlingStatus = (st) => {
      if (!st) {
        statusLine.textContent = I18n.t("未登录可灵账号（需通过浏览器 OAuth 授权后方可使用）");
        subLine.textContent = I18n.t("点击「登录可灵账号」将在系统浏览器打开可灵官方授权页；令牌加密保存在本机应用数据目录。");
        loginBtn.textContent = I18n.t("登录可灵账号");
        logoutBtn.style.display = "none";
        return;
      }
      if (st.loggedIn) {
        const parts = [I18n.t("已登录可灵 AI（MCP）")];
        const cr = st.credits;
        const kName =
          (st.account && st.account.name) ||
          (st.account && st.account.userId != null ? "ID " + String(st.account.userId) : "") ||
          (cr && cr.userId != null ? "ID " + String(cr.userId) : "");
        const kTier =
          (st.account && st.account.tier) ||
          (cr && (cr.membershipTypeDescription || cr.membershipType)) ||
          "";
        if (kName) parts.push(String(kName));
        if (kTier) parts.push(String(kTier));
        if (cr && typeof cr === "object") {
          const val =
            cr.availableRemainCredits ??
            cr.availableCredits ??
            cr.credits ??
            cr.balance ??
            cr.totalCredits;
          if (val !== undefined && val !== null) parts.push(I18n.t("灵感值：") + String(val));
        }
        statusLine.textContent = parts.join(" · ");
        subLine.textContent =
          I18n.t("当前端点：") +
          String(st.endpoint || prov.baseUrl || "") +
          (Array.isArray(st.models) && st.models.length
            ? " · " + I18n.t("实时可用模型：") + st.models.join(", ")
            : "");
        loginBtn.textContent = I18n.t("重新登录 / 切换账号");
        logoutBtn.style.display = "";
      } else {
        statusLine.textContent = st.expired
          ? I18n.t("可灵 AI 登录授权已过期，请重新登录")
          : I18n.t("未登录可灵账号（点击下方按钮通过浏览器 OAuth 授权）");
        subLine.textContent = st.error
          ? String(st.error)
          : I18n.t("国内版与国际版账号、灵感值和任务相互独立；授权凭据仅加密保存在本机。");
        loginBtn.textContent = I18n.t("登录可灵账号");
        logoutBtn.style.display = "none";
      }
    };

    refreshKlingAuthUi = async (forceRefresh) => {
      if (!window.api || !window.api.klingMcpStatus) {
        renderKlingStatus(null);
        return;
      }
      if (forceRefresh) {
        refreshBtn.disabled = true;
        refreshBtn.textContent = I18n.t("刷新中…");
      }
      try {
        const st = await window.api.klingMcpStatus({
          providerId: prov.id,
          baseUrl: prov.baseUrl,
          videoChannel: prov.videoChannel,
          refresh: !!forceRefresh,
        });
        renderKlingStatus(st);
        if (st && st.loggedIn && Array.isArray(st.models) && st.models.length) {
          if (applyKlingModelsSync(st.models, st.meta)) {
            rerender();
            return;
          }
        }
        if (forceRefresh) {
          if (st && st.loggedIn) toast(I18n.t("可灵 MCP 状态与模型已刷新"), "ok");
          else if (st && st.error) toast(String(st.error), "err");
        }
      } catch (e) {
        renderKlingStatus({ loggedIn: false, error: (e && e.message) || String(e) });
      } finally {
        refreshBtn.disabled = false;
        refreshBtn.textContent = I18n.t("刷新状态与模型");
      }
    };

    loginBtn.onclick = async (ev) => {
      ev.preventDefault();
      if (!window.api || !window.api.klingMcpLogin) {
        toast(I18n.t("当前版本不支持可灵 OAuth 登录"), "err");
        return;
      }
      loginBtn.disabled = true;
      loginBtn.textContent = I18n.t("等待浏览器授权…");
      cancelLoginBtn.style.display = "";
      statusLine.textContent = I18n.t("已在系统浏览器打开可灵 AI 授权页，请在浏览器中完成登录并同意授权…");
      try {
        const r = await window.api.klingMcpLogin({
          providerId: prov.id,
          baseUrl: prov.baseUrl,
          videoChannel: prov.videoChannel,
        });
        if (r && r.ok && r.loggedIn) {
          _videoPlatformStatusCache.set(prov.id, { st: r, fetchedAt: Date.now() });
          persistVideoPlatformAcctCache(prov, r);
          applyKlingModelsSync(r.models, r.meta);
          renderKlingStatus(r);
          toast(
            I18n.t("可灵 AI 登录成功") +
              (Array.isArray(r.models) && r.models.length
                ? I18n.t("（已同步 ") + r.models.length + I18n.t(" 个实时可用模型）")
                : ""),
            "ok",
          );
          rerender();
          return;
        }
        const errMsg = (r && r.error) || I18n.t("登录未完成");
        renderKlingStatus({ loggedIn: false, error: errMsg });
        toast(I18n.t("可灵登录失败：") + errMsg, "err");
      } catch (e) {
        const errMsg = (e && e.message) || String(e);
        renderKlingStatus({ loggedIn: false, error: errMsg });
        toast(I18n.t("可灵登录失败：") + errMsg, "err");
      } finally {
        loginBtn.disabled = false;
        cancelLoginBtn.style.display = "none";
      }
    };

    cancelLoginBtn.onclick = async (ev) => {
      ev.preventDefault();
      try {
        if (window.api && window.api.klingMcpCancelLogin) {
          await window.api.klingMcpCancelLogin({ providerId: prov.id });
        }
      } catch {}
    };

    refreshBtn.onclick = (ev) => {
      ev.preventDefault();
      void refreshKlingAuthUi(true);
    };

    logoutBtn.onclick = async (ev) => {
      ev.preventDefault();
      if (!window.api || !window.api.klingMcpLogout) return;
      logoutBtn.disabled = true;
      try {
        const st = await window.api.klingMcpLogout({
          providerId: prov.id,
          baseUrl: prov.baseUrl,
          videoChannel: prov.videoChannel,
        });
        if (prov.acctCache) {
          delete prov.acctCache;
          settingsSaved(0);
        }
        _videoPlatformStatusCache.set(prov.id, {
          st: st || { ok: true, loggedIn: false },
          fetchedAt: Date.now(),
        });
        renderKlingStatus(st);
        toast(I18n.t("已退出可灵 AI 登录"), "ok");
      } catch (e) {
        toast(I18n.t("退出登录失败：") + ((e && e.message) || String(e)), "err");
      } finally {
        logoutBtn.disabled = false;
      }
    };

    mkField(I18n.t("可灵账号登录（OAuth 2.1 MCP）"), authBox, true);
    void refreshKlingAuthUi(false);
  } else if (prov.type === "music_suno_mcp") {
    if (!String(prov.baseUrl || "").trim()) {
      prov.baseUrl = "https://api.suno.com/mcp";
      urlInp.value = prov.baseUrl;
    }
    const authBox = document.createElement("div");
    authBox.style.cssText =
      "display:flex;flex-direction:column;gap:8px;padding:10px 12px;border:1px solid var(--border, #8884);border-radius:8px;background:var(--bg-soft, rgba(128,128,128,0.06))";
    const statusLine = document.createElement("div");
    statusLine.style.cssText = "font-size:12.5px;line-height:1.5";
    statusLine.textContent = I18n.t("正在检查 Suno 登录状态…");
    const subLine = document.createElement("div");
    subLine.style.cssText = "font-size:11.5px;opacity:.75;line-height:1.45";
    const btnRow = document.createElement("div");
    btnRow.style.cssText = "display:flex;gap:8px;flex-wrap:wrap;align-items:center";

    const loginBtn = document.createElement("button");
    loginBtn.type = "button";
    loginBtn.className = "mini primary";
    loginBtn.textContent = I18n.t("登录 Suno 账号");

    const cancelLoginBtn = document.createElement("button");
    cancelLoginBtn.type = "button";
    cancelLoginBtn.className = "mini";
    cancelLoginBtn.textContent = I18n.t("取消登录");
    cancelLoginBtn.style.display = "none";

    const refreshBtn = document.createElement("button");
    refreshBtn.type = "button";
    refreshBtn.className = "mini";
    refreshBtn.textContent = I18n.t("刷新状态");

    const logoutBtn = document.createElement("button");
    logoutBtn.type = "button";
    logoutBtn.className = "mini";
    logoutBtn.textContent = I18n.t("退出登录");
    logoutBtn.style.display = "none";

    const proxyBtn = document.createElement("button");
    proxyBtn.type = "button";
    proxyBtn.className = "mini";
    proxyBtn.textContent = I18n.t("配置代理");
    proxyBtn.onclick = () => {
      closeOverlay();
      openSettings("setProxyBox");
    };

    btnRow.appendChild(loginBtn);
    btnRow.appendChild(cancelLoginBtn);
    btnRow.appendChild(refreshBtn);
    btnRow.appendChild(logoutBtn);
    btnRow.appendChild(proxyBtn);
    authBox.appendChild(statusLine);
    authBox.appendChild(subLine);
    authBox.appendChild(btnRow);

    const paintSunoAuth = (r) => {
      if (!r || r.ok === false) {
        statusLine.style.color = "var(--err, #e05252)";
        statusLine.textContent = (r && r.error) || I18n.t("无法获取 Suno 状态");
        subLine.textContent = "";
        logoutBtn.style.display = "none";
        return;
      }
      const proxyTip = r.proxyConfigured
        ? I18n.t("代理已就绪：") + (r.proxyMaskedUrl || "")
        : I18n.t("未启用代理（可在「设置 → 网络 → 代理」中配置）");
      subLine.textContent = proxyTip;
      if (r.loggedIn) {
        statusLine.style.color = "var(--ok, #3aa66b)";
        statusLine.textContent = I18n.t("已登录 Suno 官方 MCP");
        loginBtn.textContent = I18n.t("重新授权");
        logoutBtn.style.display = "";
      } else {
        statusLine.style.color = "";
        statusLine.textContent = I18n.t("未登录 Suno 官方 MCP");
        loginBtn.textContent = I18n.t("登录 Suno 账号");
        logoutBtn.style.display = "none";
      }
    };
    const refreshSunoAuthUi = async () => {
      if (!window.api || !window.api.sunoMcpStatus) {
        statusLine.textContent = I18n.t("Suno MCP 接口不可用");
        return;
      }
      try {
        paintSunoAuth(await window.api.sunoMcpStatus());
      } catch (e) {
        paintSunoAuth({ ok: false, error: (e && e.message) || String(e) });
      }
    };
    const syncSunoModels = async () => {
      if (!window.api || !window.api.apiListModels) return;
      try {
        const mr = await window.api.apiListModels({
          id: prov.id || "",
          type: "music_suno_mcp",
          baseUrl: prov.baseUrl || "",
        });
        if (mr && mr.ok && Array.isArray(mr.models) && mr.models.length) {
          const cur = Array.isArray(prov.models) ? prov.models.map(String) : [];
          const next = mr.models.map(String);
          if (JSON.stringify(cur) !== JSON.stringify(next)) {
            prov.models = next;
            if (typeof settingsSaved === "function") settingsSaved(0);
            if (typeof rerender === "function") rerender();
          }
        }
      } catch {}
    };
    loginBtn.onclick = async () => {
      if (!window.api || !window.api.sunoMcpLogin) return;
      loginBtn.disabled = true;
      cancelLoginBtn.style.display = "";
      statusLine.style.color = "";
      statusLine.textContent = I18n.t("已在浏览器打开 Suno 授权页，请完成登录…");
      try {
        const st = await window.api.sunoMcpLogin({});
        paintSunoAuth(st);
        if (st && st.loggedIn) {
          await syncSunoModels();
        }
      } catch (e) {
        paintSunoAuth({ ok: false, error: (e && e.message) || String(e) });
      } finally {
        loginBtn.disabled = false;
        cancelLoginBtn.style.display = "none";
      }
    };
    cancelLoginBtn.onclick = () => {
      if (window.api && window.api.sunoMcpCancelLogin) void window.api.sunoMcpCancelLogin();
    };
    refreshBtn.onclick = () => { void refreshSunoAuthUi(); };
    logoutBtn.onclick = async () => {
      if (!window.api || !window.api.sunoMcpLogout) return;
      logoutBtn.disabled = true;
      try {
        paintSunoAuth(await window.api.sunoMcpLogout());
      } finally {
        logoutBtn.disabled = false;
      }
    };
    mkField(I18n.t("Suno 账号登录（OAuth 2.1 MCP）"), authBox, true);
    void refreshSunoAuthUi();
  } else if (AIGC_MCP_CHANNEL_MAP[prov.type]) {
    const chList = aigcChannelsFor(prov.type);
    const isJimeng = prov.type === "video_jimeng_mcp";
    const isVidu = prov.type === "video_vidu_mcp";
    const isRunningHub = prov.type === "video_runninghub_mcp";
    const isLibtv = prov.type === "video_libtv_mcp";
    const isTapnow = prov.type === "video_tapnow_mcp";
    const isUpdream = prov.type === "video_updream_mcp";

    let curCh = String(prov.videoChannel || "").trim();
    if (!curCh || (!chList.some((c) => c.id === curCh) && curCh !== "custom")) {
      curCh = (chList[0] && chList[0].id) || "custom";
      prov.videoChannel = curCh;
      if (chList[0] && chList[0].baseUrl && !String(prov.baseUrl || "").trim()) {
        prov.baseUrl = chList[0].baseUrl;
        urlInp.value = chList[0].baseUrl;
      }
      settingsSaved(0);
    }

    const chSel = document.createElement("select");
    for (const c of chList) {
      const o = document.createElement("option");
      o.value = c.id;
      o.textContent = I18n.t(c.name) + (c.host && c.host !== "custom-mcp" && c.host !== "local-cli" ? "（" + c.host + "）" : "");
      chSel.appendChild(o);
    }
    if (!isJimeng && !isUpdream) {
      const o = document.createElement("option");
      o.value = "custom";
      o.textContent = I18n.t("自定义 MCP 地址（自行填写 Base URL）");
      chSel.appendChild(o);
    }
    chSel.value = curCh;

    const authBox = document.createElement("div");
    authBox.style.cssText =
      "display:flex;flex-direction:column;gap:8px;padding:10px 12px;border:1px solid var(--border, #8884);border-radius:8px;background:var(--bg-soft, rgba(128,128,128,0.06))";
    const statusLine = document.createElement("div");
    statusLine.style.cssText = "font-size:12.5px;line-height:1.5";
    const subLine = document.createElement("div");
    subLine.style.cssText = "font-size:11.5px;opacity:.75;line-height:1.45";
    const btnRow = document.createElement("div");
    btnRow.style.cssText = "display:flex;gap:8px;flex-wrap:wrap;align-items:center";
    const loginBtn = document.createElement("button");
    loginBtn.type = "button";
    loginBtn.className = "mini primary";
    loginBtn.textContent = I18n.t("登录账号（OAuth）");
    const installCliBtn = document.createElement("button");
    installCliBtn.type = "button";
    installCliBtn.className = "mini";
    installCliBtn.textContent = I18n.t("一键自动安装 CLI");
    installCliBtn.style.display = "none";
    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.className = "mini";
    cancelBtn.textContent = I18n.t("取消登录");
    cancelBtn.style.display = "none";
    const refreshBtn = document.createElement("button");
    refreshBtn.type = "button";
    refreshBtn.className = "mini";
    refreshBtn.textContent = I18n.t("刷新状态与模型");
    const logoutBtn = document.createElement("button");
    logoutBtn.type = "button";
    logoutBtn.className = "mini";
    logoutBtn.textContent = I18n.t("退出登录");
    logoutBtn.style.display = "none";
    btnRow.appendChild(loginBtn);
    btnRow.appendChild(installCliBtn);
    btnRow.appendChild(cancelBtn);
    btnRow.appendChild(refreshBtn);
    btnRow.appendChild(logoutBtn);
    authBox.appendChild(statusLine);
    authBox.appendChild(subLine);
    authBox.appendChild(btnRow);

    const authFieldLabel = isLibtv
      ? I18n.t("LibTV 账号登录（OAuth 2.1 MCP）")
      : isTapnow
        ? I18n.t("TapNow 账号登录（OAuth 2.1 MCP）")
        : isUpdream
          ? I18n.t("Updream CLI 密钥校验 / 远程 MCP 授权")
          : isRunningHub
            ? I18n.t("RunningHub 认证（OAuth 2.1 或上方 API Key）")
            : I18n.t("即梦账号授权 / CLI 登录");
    const authField = mkField(authFieldLabel, authBox, true);

    const syncPlatformUi = () => {
      const id = chSel.value;
      const hit = chList.find((c) => c.id === id);
      const isCli = (isJimeng || isUpdream) && id === "cli";
      const isArk = isJimeng && id === "ark";
      const showFixedUrl = !!(hit && hit.baseUrl);
      urlInp.readOnly = showFixedUrl;
      urlInp.style.opacity = showFixedUrl ? "0.7" : "";
      urlInp.placeholder = isCli
        ? isUpdream
          ? I18n.t("留空自动查找本机 updream，也可填可执行文件路径")
          : I18n.t("留空自动查找本机 dreamina，也可填可执行文件路径")
        : I18n.t("https://.../mcp");
      authField.style.display = isVidu || isArk ? "none" : "";
      if (isCli) {
        loginBtn.textContent = isUpdream
          ? I18n.t("写入并校验 Updream CLI")
          : I18n.t("登录即梦 CLI");
      } else if (isLibtv) {
        loginBtn.textContent = I18n.t("登录 LibTV 账号");
      } else if (isTapnow) {
        loginBtn.textContent = I18n.t("登录 TapNow 账号");
      } else if (isRunningHub) {
        loginBtn.textContent = I18n.t("登录 RunningHub 账号");
      } else {
        loginBtn.textContent = I18n.t("登录账号（OAuth）");
      }
    };

    const renderMcpStatus = (st) => {
      const isCliMode = (isJimeng || isUpdream) && chSel.value === "cli";
      installCliBtn.style.display = isCliMode && st && st.cliInstalled === false ? "" : "none";
      if (!st) {
        statusLine.textContent = I18n.t("未登录或未配置密钥");
        subLine.textContent = isCliMode
          ? I18n.t("点击下方按钮即可自动安装官方 CLI 并登录，无需手动运行终端命令。")
          : I18n.t("点击登录在浏览器完成 OAuth 2.1 授权，凭据仅加密保存在本机应用数据目录。");
        logoutBtn.style.display = "none";
        return;
      }
      if (st.loggedIn) {
        const parts = [I18n.t("已连接 / 已登录")];
        if (st.account && st.account.name) parts.push(String(st.account.name));
        if (st.credits && st.credits.balance != null) parts.push(I18n.t("余额/积分：") + String(st.credits.balance));
        statusLine.textContent = parts.join(" · ");
        subLine.textContent =
          I18n.t("当前端点：") +
          String(st.endpoint || prov.baseUrl || "") +
          (Array.isArray(st.models) && st.models.length ? " · " + I18n.t("可用模型：") + st.models.join(", ") : "");
        logoutBtn.style.display = st.authMode === "bearer" || (isUpdream && chSel.value === "cli") ? "none" : "";
      } else {
        statusLine.textContent = st.cliInstalled === false
          ? I18n.t("可自动安装官方 CLI（点击下方按钮一键完成）")
          : I18n.t("尚未登录（点击下方按钮完成授权）");
        subLine.textContent = st.error
          ? String(st.error)
          : st.hint
            ? String(st.hint)
            : I18n.t("授权凭据仅加密保存在本机应用数据目录。");
        logoutBtn.style.display = "none";
      }
    };

    installCliBtn.onclick = async (ev) => {
      ev.preventDefault();
      if (!window.api || !window.api.videoMcpInstallCli) return;
      installCliBtn.disabled = true;
      installCliBtn.textContent = I18n.t("正在自动安装…");
      try {
        const r = await window.api.videoMcpInstallCli({
          type: prov.type,
          providerId: prov.id,
          baseUrl: prov.baseUrl,
          videoChannel: prov.videoChannel,
        });
        if (r && r.ok) {
          toast(I18n.t("官方 CLI 自动安装完成"), "ok");
          await refreshMcpUi(false);
        } else {
          toast(I18n.t("自动安装失败：") + ((r && r.error) || I18n.t("未知错误")), "err");
        }
      } catch (e) {
        toast(I18n.t("自动安装失败：") + ((e && e.message) || String(e)), "err");
      } finally {
        installCliBtn.disabled = false;
        installCliBtn.textContent = I18n.t("一键自动安装 CLI");
      }
    };

    const refreshMcpUi = async (forceRefresh) => {
      if (isVidu || (isJimeng && chSel.value === "ark")) return;
      if (!window.api || !window.api.videoMcpStatus) {
        renderMcpStatus(null);
        return;
      }
      try {
        const st = await window.api.videoMcpStatus({
          type: prov.type,
          providerId: prov.id,
          baseUrl: prov.baseUrl,
          videoChannel: prov.videoChannel,
          apiKey: prov.apiKey || "",
          refresh: !!forceRefresh,
        });
        renderMcpStatus(st);
        if (forceRefresh && st && Array.isArray(st.models) && st.models.length) {
          syncModelsIntoVideoProvider(prov, st.models, st.meta);
        }
      } catch (e) {
        renderMcpStatus({ loggedIn: false, error: String((e && e.message) || e) });
      }
    };

    chSel.onchange = () => {
      const id = chSel.value;
      prov.videoChannel = id;
      const hit = chList.find((c) => c.id === id);
      if (hit && hit.baseUrl) {
        prov.baseUrl = hit.baseUrl;
        urlInp.value = hit.baseUrl;
      } else if (id === "cli") {
        prov.baseUrl = "";
        urlInp.value = "";
      }
      syncPlatformUi();
      settingsSaved(0);
      void refreshMcpUi(false);
    };

    loginBtn.onclick = async (ev) => {
      ev.preventDefault();
      if (!window.api || !window.api.videoMcpLogin) return;
      loginBtn.disabled = true;
      cancelBtn.style.display = "";
      statusLine.textContent = I18n.t("正在等待浏览器授权登录…");
      try {
        const st = await window.api.videoMcpLogin({
          type: prov.type,
          providerId: prov.id,
          baseUrl: prov.baseUrl,
          videoChannel: prov.videoChannel,
          apiKey: prov.apiKey || "",
        });
        if (st && st.loggedIn) {
          _videoPlatformStatusCache.set(prov.id, { st, fetchedAt: Date.now() });
          persistVideoPlatformAcctCache(prov, st);
        }
        renderMcpStatus(st);
        if (st && Array.isArray(st.models) && st.models.length) {
          syncModelsIntoVideoProvider(prov, st.models, st.meta);
        }
        toast(I18n.t("登录授权成功"), "ok");
      } catch (e) {
        const msg = String((e && e.message) || e);
        renderMcpStatus({ loggedIn: false, error: msg });
        toast(I18n.t("登录失败：") + msg, "err");
      } finally {
        loginBtn.disabled = false;
        cancelBtn.style.display = "none";
      }
    };
    cancelBtn.onclick = async (ev) => {
      ev.preventDefault();
      if (window.api && window.api.videoMcpCancelLogin) {
        await window.api.videoMcpCancelLogin({ type: prov.type, providerId: prov.id });
      }
      cancelBtn.style.display = "none";
      loginBtn.disabled = false;
    };
    refreshBtn.onclick = async (ev) => {
      ev.preventDefault();
      refreshBtn.disabled = true;
      try {
        await refreshMcpUi(true);
      } finally {
        refreshBtn.disabled = false;
      }
    };
    logoutBtn.onclick = async (ev) => {
      ev.preventDefault();
      if (!window.api || !window.api.videoMcpLogout) return;
      logoutBtn.disabled = true;
      try {
        const st = await window.api.videoMcpLogout({
          type: prov.type,
          providerId: prov.id,
          baseUrl: prov.baseUrl,
          videoChannel: prov.videoChannel,
        });
        if (prov.acctCache) {
          delete prov.acctCache;
          settingsSaved(0);
        }
        _videoPlatformStatusCache.set(prov.id, {
          st: st || { ok: true, loggedIn: false },
          fetchedAt: Date.now(),
        });
        renderMcpStatus(st);
        toast(I18n.t("已退出登录"), "ok");
      } finally {
        logoutBtn.disabled = false;
      }
    };

    const chLabel = isLibtv
      ? I18n.t("LibTV 通道")
      : isTapnow
        ? I18n.t("TapNow MCP 网关")
        : isUpdream
          ? I18n.t("Updream 接入通道")
          : isRunningHub
            ? I18n.t("RunningHub 区域")
            : isVidu
              ? I18n.t("Vidu 区域（国内 / 国际）")
              : I18n.t("即梦接入通道");
    const chField = mkField(chLabel, chSel, true);
    if (isVidu) {
      settingsTipBeside(
        chField,
        "Vidu 官方 MCP 使用 Token 鉴权，请在下方 API Key 中直接粘贴 Vidu Token（系统会自动加上 Authorization: Token 前缀）。",
        "Vidu 鉴权说明",
      );
    } else if (isJimeng) {
      settingsTipBeside(
        chField,
        "默认推荐「火山方舟官方 API」（纯 HTTP 零子进程，填方舟 API Key 即可调用 Seedance）；也可切到「远程 MCP URL」对接云部署 MCP，或切到「本机即梦官方 CLI」调用个人账号。",
        "即梦三通道说明",
      );
    } else if (isTapnow) {
      settingsTipBeside(
        chField,
        "TapNow 官方国内直连 Streamable HTTP MCP（mcp.tapnow.media），通过浏览器 OAuth 2.1 + PKCE 授权登录，无需填写 API Key，凭据仅加密保存在本机。",
        "TapNow 鉴权说明",
      );
    } else if (isUpdream) {
      settingsTipBeside(
        chField,
        "默认使用 B 站 Updream 官方 updream CLI（v0.2.0，短命子进程零常驻），在 https://www.updream.cn/settings?tab=apikeys 创建 sk- API Key 填入下方即可；留空可复用本机 ~/.updream/cli.json。也可切到「远程 MCP URL」对接自建或未来官方 MCP 服务。",
        "Updream 接入说明",
      );
    } else if (isRunningHub) {
      settingsTipBeside(
        chField,
        "RunningHub（rhTV）支持浏览器 OAuth 2.1 登录，也支持直接填写 API Key（Bearer 鉴权，优先使用 Key）。",
        "RunningHub 鉴权说明",
      );
    }
    syncPlatformUi();
    void refreshMcpUi(false);
  } else if (prov.type === "video_magi2") {
    const epRegSel = document.createElement("select");
    for (const [u, l] of [
      ["https://api.sandai.cn", "国内平台（api.sandai.cn）"],
      ["custom", "自定义地址"],
    ]) {
      const o = document.createElement("option");
      o.value = u;
      o.textContent = I18n.t(l);
      epRegSel.appendChild(o);
    }
    const curBase = String(prov.baseUrl || "").trim().replace(/\/+$/, "");
    epRegSel.value = curBase === "https://api.sandai.cn" ? curBase : "custom";
    epRegSel.onchange = () => {
      if (epRegSel.value !== "custom") {
        prov.baseUrl = epRegSel.value;
        urlInp.value = epRegSel.value;
        settingsSaved(0);
      }
    };
    mkField(I18n.t("平台节点"), epRegSel);

    const modeSel = document.createElement("select");
    for (const [mv, ml] of [
      ["auto", "自动（无首尾帧走原生 /v2/generations · 首尾帧走 Ark 兼容）"],
      ["native", "强制原生（/v2/generations · 多模态 parts）"],
      ["ark", "强制 Ark 兼容（/compatible/ark/api/v3 · 首尾帧/多模态）"],
    ]) {
      const mo = document.createElement("option");
      mo.value = mv;
      mo.textContent = I18n.t(ml);
      modeSel.appendChild(mo);
    }
    modeSel.value = prov.videoEndpointMode || "auto";
    modeSel.onchange = () => {
      prov.videoEndpointMode = modeSel.value;
      settingsSaved(0);
    };
    mkField(I18n.t("接口协议模式"), modeSel, true);
  } else if (prov.type === "video_custom") {
    const createInp = document.createElement("input");
    createInp.type = "text";
    createInp.value =
      prov.videoCreatePath != null ? String(prov.videoCreatePath) : "/v1/videos/generations";
    createInp.placeholder = "/v1/videos/generations";
    createInp.oninput = () => {
      prov.videoCreatePath = createInp.value;
      settingsSaved(600);
    };
    mkField(I18n.t("创建任务路径"), createInp);

    const pollInp = document.createElement("input");
    pollInp.type = "text";
    pollInp.value =
      prov.videoPollPath != null ? String(prov.videoPollPath) : "/v1/videos/{task_id}";
    pollInp.placeholder = I18n.t("/v1/videos/{task_id}（同步接口留空）");
    pollInp.oninput = () => {
      prov.videoPollPath = pollInp.value;
      settingsSaved(600);
    };
    mkField(I18n.t("轮询路径模板"), pollInp);

    const intervalInp = document.createElement("input");
    intervalInp.type = "number";
    intervalInp.min = "1";
    intervalInp.step = "1";
    intervalInp.placeholder = "5";
    intervalInp.value = prov.videoPollIntervalSec ? String(prov.videoPollIntervalSec) : "";
    intervalInp.oninput = () => {
      const n = Number(intervalInp.value);
      if (intervalInp.value.trim() && Number.isFinite(n) && n > 0)
        prov.videoPollIntervalSec = Math.round(n);
      else delete prov.videoPollIntervalSec;
      settingsSaved(600);
    };
    mkField(I18n.t("轮询间隔（秒）"), intervalInp);

    const hdrTa = document.createElement("textarea");
    hdrTa.rows = 2;
    hdrTa.style.fontFamily = "monospace";
    hdrTa.placeholder = '{"X-Custom-Header": "value"}';
    hdrTa.value = String(prov.videoHeadersJson || "");
    hdrTa.oninput = () => {
      prov.videoHeadersJson = hdrTa.value;
      settingsSaved(600);
    };
    mkField(I18n.t("自定义请求头 JSON（可选）"), hdrTa, true);

    const extraTa = document.createElement("textarea");
    extraTa.rows = 2;
    extraTa.style.fontFamily = "monospace";
    extraTa.placeholder = '{"fps": 24}';
    extraTa.value = String(prov.videoExtraBodyJson || "");
    extraTa.oninput = () => {
      prov.videoExtraBodyJson = extraTa.value;
      settingsSaved(600);
    };
    mkField(I18n.t("额外请求体 JSON（可选）"), extraTa, true);
  } else if (String(prov.type || "").startsWith("tts_")) {
    const tType = String(prov.type || "");
    const tMeta = TTS_PLATFORM_META[tType] || {};
    const touchTtsStatus = () => {
      if (isTtsPlatformType(tType)) _ttsPlatformStatusCache.delete(prov.id);
    };
    if (tMeta.desc) {
      const tip = document.createElement("div");
      tip.className = "settings-hint";
      tip.style.marginBottom = "8px";
      tip.textContent = I18n.t(tMeta.desc);
      mkField(I18n.t("平台说明"), tip, true);
    }
    if (isCliTtsType(tType)) {
      const modeSel = document.createElement("select");
      for (const [v, l] of [["cli", "官方 CLI（浏览器 OAuth 免 Key · 推荐）"], ["api", "兼容 API Key 模式（旧）"]]) {
        const o = document.createElement("option");
        o.value = v;
        o.textContent = I18n.t(l);
        modeSel.appendChild(o);
      }
      modeSel.value = String(prov.ttsChannel || "").toLowerCase() === "api" ? "api" : "cli";
      modeSel.onchange = () => {
        prov.ttsChannel = modeSel.value;
        touchTtsStatus();
        settingsSaved(0);
        openProviderConfigDialog(prov);
      };
      mkField(I18n.t("鉴权方式"), modeSel, true);
      if (modeSel.value === "cli") {
        const cliBar = document.createElement("div");
        cliBar.style.cssText = "display:flex;gap:6px;flex-wrap:wrap;align-items:center";
        const cliLoginBtn = document.createElement("button");
        cliLoginBtn.type = "button";
        cliLoginBtn.className = "mini primary";
        cliLoginBtn.textContent = I18n.t("自动安装 / 浏览器登录");
        cliLoginBtn.onclick = async () => {
          cliLoginBtn.disabled = true;
          try {
            const st = window.api && typeof window.api.ttsCliLogin === "function"
              ? await window.api.ttsCliLogin({ provider: prov, ssoUrl: prov.ssoUrl || "" })
              : null;
            if (st && st.loggedIn) {
              _ttsPlatformStatusCache.set(prov.id, { st, fetchedAt: Date.now() });
              persistTtsPlatformAcctCache(prov, st);
              repaintSettingsProvTiles();
              toast(I18n.t("官方 CLI 登录成功"), "ok");
            } else {
              toast((st && (st.error || st.message)) || I18n.t("登录未完成"), "warn");
            }
          } catch (e) {
            toast(I18n.t("登录失败：") + ((e && e.message) || e), "err");
          } finally {
            cliLoginBtn.disabled = false;
          }
        };
        const cliRefreshBtn = document.createElement("button");
        cliRefreshBtn.type = "button";
        cliRefreshBtn.className = "mini";
        cliRefreshBtn.textContent = "↻ " + I18n.t("刷新状态与余额");
        cliRefreshBtn.onclick = async () => {
          const st = await fetchTtsPlatformStatus(prov, true);
          toast((st && st.message) || I18n.t("状态已刷新"), st && st.loggedIn ? "ok" : "warn");
        };
        const cliOutBtn = document.createElement("button");
        cliOutBtn.type = "button";
        cliOutBtn.className = "mini";
        cliOutBtn.textContent = I18n.t("退出登录");
        cliOutBtn.onclick = async () => {
          await logoutTtsPlatformProvider(prov);
          toast(I18n.t("已退出官方 CLI 登录"), "ok");
        };
        cliBar.append(cliLoginBtn, cliRefreshBtn, cliOutBtn);
        mkField(I18n.t("CLI 登录"), cliBar, true);
      }
    }
    if (tType === "tts_volc") {
      const chSel = document.createElement("select");
      for (const [v, l] of [["v3", "v3 单向流式 HTTP（推荐 · 大模型）"], ["v1", "v1 传统 HTTP 合成"]]) {
        const o = document.createElement("option"); o.value = v; o.textContent = I18n.t(l); chSel.appendChild(o);
      }
      chSel.value = prov.ttsChannel || "v3";
      chSel.onchange = () => { prov.ttsChannel = chSel.value; touchTtsStatus(); settingsSaved(0); };
      mkField(I18n.t("协议通道"), chSel);

      const appIdInp = document.createElement("input");
      appIdInp.type = "text"; appIdInp.value = prov.ttsAppId || ""; appIdInp.placeholder = I18n.t("火山引擎语音 AppID");
      appIdInp.oninput = () => { prov.ttsAppId = appIdInp.value.trim(); touchTtsStatus(); settingsSaved(400); };
      mkField("AppID", appIdInp);

      const resInp = document.createElement("input");
      resInp.type = "text"; resInp.value = prov.ttsResourceId || "seed-tts-2.0"; resInp.placeholder = "seed-tts-2.0";
      resInp.oninput = () => { prov.ttsResourceId = resInp.value.trim(); touchTtsStatus(); settingsSaved(400); };
      mkField("Resource ID", resInp);
    } else if (tType === "tts_minimax" || tType === "tts_minimax_mcp") {
      const regSel = document.createElement("select");
      for (const [u, l] of [["https://api.minimaxi.com", "国内站（api.minimaxi.com）"], ["https://api.minimax.io", "国际站（api.minimax.io）"]]) {
        const o = document.createElement("option"); o.value = u; o.textContent = I18n.t(l); regSel.appendChild(o);
      }
      regSel.value = String(prov.baseUrl || "").includes("minimax.io") ? "https://api.minimax.io" : "https://api.minimaxi.com";
      regSel.onchange = () => { prov.baseUrl = regSel.value; urlInp.value = regSel.value; touchTtsStatus(); settingsSaved(0); };
      mkField(I18n.t("官方站点"), regSel);

      const grpInp = document.createElement("input");
      grpInp.type = "text"; grpInp.value = prov.ttsGroupId || ""; grpInp.placeholder = I18n.t("GroupId（可选）");
      grpInp.oninput = () => { prov.ttsGroupId = grpInp.value.trim(); touchTtsStatus(); settingsSaved(400); };
      mkField("GroupId", grpInp);

      if (tType === "tts_minimax_mcp") {
        const mcpInp = document.createElement("input");
        mcpInp.type = "text"; mcpInp.value = prov.mcpUrl || ""; mcpInp.placeholder = I18n.t("可选：远程 Streamable HTTP MCP URL（留空自动直连官方 t2a_v2 API）");
        mcpInp.oninput = () => { prov.mcpUrl = mcpInp.value.trim(); touchTtsStatus(); settingsSaved(400); };
        mkField(I18n.t("远程 MCP URL"), mcpInp, true);
      }
    } else if (tType === "tts_bailian") {
      const wsInp = document.createElement("input");
      wsInp.type = "text"; wsInp.value = prov.ttsWorkspaceId || ""; wsInp.placeholder = I18n.t("可选：百炼业务空间 Workspace ID");
      wsInp.oninput = () => { prov.ttsWorkspaceId = wsInp.value.trim(); touchTtsStatus(); settingsSaved(400); };
      mkField("Workspace ID", wsInp);
    } else if (tType === "tts_tencent") {
      const sidInp = document.createElement("input");
      sidInp.type = "text"; sidInp.value = prov.ttsSecretId || ""; sidInp.placeholder = I18n.t("腾讯云 SecretId（API Key 框填写 SecretKey）");
      sidInp.oninput = () => { prov.ttsSecretId = sidInp.value.trim(); touchTtsStatus(); settingsSaved(400); };
      mkField("SecretId", sidInp, true);

      const regInp = document.createElement("input");
      regInp.type = "text"; regInp.value = prov.ttsRegion || "ap-beijing"; regInp.placeholder = "ap-beijing";
      regInp.oninput = () => { prov.ttsRegion = regInp.value.trim(); touchTtsStatus(); settingsSaved(400); };
      mkField(I18n.t("地域 Region"), regInp);
    } else if (tType === "tts_iflytek") {
      const appIdInp = document.createElement("input");
      appIdInp.type = "text"; appIdInp.value = prov.ttsAppId || ""; appIdInp.placeholder = I18n.t("科大讯飞 AppID");
      appIdInp.oninput = () => { prov.ttsAppId = appIdInp.value.trim(); touchTtsStatus(); settingsSaved(400); };
      mkField("AppID", appIdInp);

      const secInp = document.createElement("input");
      secInp.type = "password"; secInp.value = prov.ttsApiSecret || ""; secInp.placeholder = I18n.t("科大讯飞 API Secret");
      secInp.oninput = () => { prov.ttsApiSecret = secInp.value.trim(); touchTtsStatus(); settingsSaved(400); };
      mkField("API Secret", secInp);
    } else if (tType === "tts_custom") {
      const epInp = document.createElement("input");
      epInp.type = "text"; epInp.value = prov.ttsPath || "/audio/speech"; epInp.placeholder = "/audio/speech";
      epInp.oninput = () => { prov.ttsPath = epInp.value.trim(); settingsSaved(400); };
      mkField(I18n.t("接口路径"), epInp);
    }
  }

  /* DeepSeek 官方服务商卡：没填 Key 时在 API Key 上方给一行官方充值通道，
     地址就贴在手边（与设置页顶部那条横幅同源，都用 DEEPSEEK_TOPUP_URL） */
  const isDsOfficial =
    String(prov.id || "") === "deepseek" ||
    /deepseek/i.test(String(prov.baseUrl || ""));
  if (isDsOfficial && !String(prov.apiKey || "").trim()) {
    const hint = document.createElement("div");
    hint.className = "ds-topup-hint";
    hint.appendChild(
      document.createTextNode(I18n.t("还没有 API Key？官方充值通道：")),
    );
    const a = document.createElement("a");
    a.className = "ds-topup-link";
    a.href = DEEPSEEK_TOPUP_URL;
    a.textContent = DEEPSEEK_TOPUP_URL;
    a.title = DEEPSEEK_TOPUP_URL + I18n.t("（在浏览器中打开）");
    a.onclick = (ev) => {
      ev.preventDefault();
      try {
        if (window.api && window.api.openExternal) {
          window.api.openExternal(DEEPSEEK_TOPUP_URL);
          return;
        }
      } catch {}
      try {
        window.open(DEEPSEEK_TOPUP_URL, "_blank");
      } catch {}
    };
    hint.appendChild(a);
    gridEl.appendChild(hint);
  }

  const isCliTtsActive = isCliTtsType(prov.type) && String(prov.ttsChannel || "").toLowerCase() !== "api";
  const keyRow =
    isOAuthOnlyVideoType(prov.type) || isOAuthOnlyMusicType(prov.type) || isCliTtsActive
      ? null
      : mkField(
          prov.type === "video_vidu_mcp"
            ? I18n.t("Vidu Token（自动加 Token 前缀）")
            : prov.type === "video_runninghub_mcp"
              ? I18n.t("API Key（可选，留空走 OAuth）")
              : prov.type === "video_updream_mcp"
                ? I18n.t("Updream API Key（sk- 开头，留空则复用本机 ~/.updream/cli.json）")
                : prov.type === "tts_tencent"
                  ? I18n.t("SecretKey（对应上方 SecretId）")
                  : prov.type === "tts_volc"
                    ? I18n.t("Access Token / API Key")
                    : "API Key",
          (() => {
    const wrap = document.createElement("div");
    wrap.style.display = "flex";
    wrap.style.gap = "4px";
    wrap.style.flex = "1";
    const inp = document.createElement("input");
    inp.type = "password";
    inp.value = prov.apiKey || "";
    inp.placeholder = "API Key";
    inp.style.flex = "1";
    inp.oninput = () => {
      prov.apiKey = inp.value;
      if (isTtsPlatformType(prov.type)) _ttsPlatformStatusCache.delete(prov.id);
      settingsSaved(800);
      /* DeepSeek 官方这条：清空 Key 横幅立刻回来、填上立刻收起（关窗时还会再对齐一次） */
      if (isDsOfficial) repaintSettingsTopup();
    };
    const cp = document.createElement("button");
    cp.className = "mini";
    cp.textContent = I18n.t("复制");
    cp.title = I18n.t("复制 API Key 到剪贴板");
    cp.type = "button";
    cp.onclick = (ev) => {
      ev.preventDefault();
      const v = prov.apiKey || "";
      if (!v) {
        toast(I18n.t("暂无 API Key"), "warn");
        return;
      }
      settingsClipboardWrite(v).then((r) =>
        r && r.ok
          ? toast(I18n.t("API Key 已复制到剪贴板"), "ok")
          : toast(I18n.t("复制失败，请手动选中后按 Ctrl+C 复制"), "err"),
      );
    };
    const testBtn = document.createElement("button");
    testBtn.className = "mini";
    testBtn.textContent = I18n.t("验证");
    testBtn.title = I18n.t("向服务商发起无 Token 消耗的校验请求");
    testBtn.type = "button";
    testBtn.onclick = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      validateProviderApiKey(prov, testBtn);
    };
    wrap.appendChild(inp);
    const keyLinkInfo = resolveProviderApiKeyUrl(prov.type, prov.videoChannel || prov.baseUrl);
    if (keyLinkInfo && keyLinkInfo.url) {
      const getKeyBtn = document.createElement("button");
      getKeyBtn.className = "mini";
      getKeyBtn.type = "button";
      getKeyBtn.textContent = I18n.t("获取 ↗");
      getKeyBtn.title = keyLinkInfo.url;
      getKeyBtn.onclick = (ev) => {
        ev.preventDefault();
        try {
          if (window.api && window.api.openExternal) window.api.openExternal(keyLinkInfo.url);
        } catch {}
      };
      wrap.appendChild(getKeyBtn);
    }
    wrap.appendChild(testBtn);
    wrap.appendChild(cp);
    return wrap;
  })(), true);

  /* ── Agent 运行引擎（文本服务商可选接入 OpenAI Codex CLI）── */
  if (
    prov.type === "text_openai" &&
    !(typeof dsIsOfficialProvider === "function" && dsIsOfficialProvider(prov))
  ) {
    const engSel = document.createElement("select");
    {
      const oDsh = document.createElement("option");
      oDsh.value = "";
      oDsh.textContent = I18n.t("默认引擎（DSH）");
      const oCodex = document.createElement("option");
      oCodex.value = "codex_cli";
      oCodex.textContent = I18n.t("GPT Codex CLI（codex）");
      engSel.appendChild(oDsh);
      engSel.appendChild(oCodex);
    }
    engSel.value = String(prov.engine || "") === "codex_cli" ? "codex_cli" : "";
    engSel.onchange = () => {
      if (engSel.value === "codex_cli") {
        prov.engine = "codex_cli";
        if (!prov.authMode) prov.authMode = "api";
        if (!prov.api) prov.api = "openai-responses";
      } else {
        delete prov.engine;
      }
      rerender();
    };
    mkField(I18n.t("Agent 运行引擎"), engSel, true);

    if (String(prov.engine || "") === "codex_cli") {
      /* 自动自愈历史误填：codexBin 若被误填成 https:// 接口地址，立即清除以免探测与安装失败 */
      if (/^https?:\/\//i.test(String(prov.codexBin || "").trim())) {
        delete prov.codexBin;
        settingsSaved(0);
      }

      const authSel = document.createElement("select");
      {
        const oApi = document.createElement("option");
        oApi.value = "api";
        oApi.textContent = I18n.t("API Key（官方 / 自定义 Responses API）");
        const oCli = document.createElement("option");
        oCli.value = "cli_login";
        oCli.textContent = I18n.t("OpenAI / ChatGPT 账号登录（订阅 Plan · 需经代理）");
        authSel.appendChild(oApi);
        authSel.appendChild(oCli);
      }
      authSel.value = String(prov.authMode || "") === "cli_login" ? "cli_login" : "api";
      authSel.onchange = () => {
        prov.authMode = authSel.value;
        rerender();
      };
      mkField(I18n.t("Codex CLI 鉴权模式"), authSel, true);

      const isCliLoginMode = prov.authMode === "cli_login";
      if (isCliLoginMode) {
        const riskBox = document.createElement("div");
        riskBox.className = "pf-wide";
        riskBox.style.cssText =
          "display:flex;flex-direction:column;gap:4px;padding:10px 12px;border:1px solid var(--warn, #d9822b);border-radius:8px;background:rgba(217,130,43,0.09);font-size:12px;line-height:1.55";
        const riskTitle = document.createElement("div");
        riskTitle.style.cssText = "font-weight:600;color:var(--warn, #d9822b)";
        riskTitle.textContent = I18n.t("地区限制、代理要求与风险提示");
        const riskBody1 = document.createElement("div");
        riskBody1.textContent = I18n.t(
          "中国境内无法直连 OpenAI / Codex 服务：登录及登录后所有订阅通道会话均强制经由「设置 → 网络 → 代理」的定向代理通道转发（不影响国内模型与直连节点）。浏览器打开授权页时同样需能访问 auth.openai.com。",
        );
        const riskBody2 = document.createElement("div");
        riskBody2.style.opacity = "0.9";
        riskBody2.textContent = I18n.t(
          "风险提示：使用 OpenAI / ChatGPT 订阅账号经代理接入存在地区/IP 变动风控、限速降频或账号封禁风险，请自行评估并遵守 OpenAI 服务条款与当地法律法规；稳定生产或高频调用建议使用 API Key 模式。",
        );
        riskBox.appendChild(riskTitle);
        riskBox.appendChild(riskBody1);
        riskBox.appendChild(riskBody2);
        gridEl.appendChild(riskBox);
      } else {
        const codexTip = document.createElement("div");
        codexTip.className = "settings-hint pf-wide";
        codexTip.style.margin = "0";
        codexTip.textContent = I18n.t(
          "接口地址请在上方「接口地址 Base URL」一栏填写（默认 https://api.openai.com/v1，支持自定义兼容 Responses API 的中转地址）。",
        );
        gridEl.appendChild(codexTip);
      }

      let lastCliStatus = null;
      let paintLoginPanel = null;
      if (isCliLoginMode) {
        const authBox = document.createElement("div");
        authBox.style.cssText =
          "display:flex;flex-direction:column;gap:8px;padding:10px 12px;border:1px solid var(--border, #8884);border-radius:8px;background:var(--bg-soft, rgba(128,128,128,0.06))";
        const loginStatusLine = document.createElement("div");
        loginStatusLine.style.cssText = "font-size:12.5px;line-height:1.5";
        loginStatusLine.textContent = I18n.t("正在检查 OpenAI / ChatGPT 登录状态…");
        const proxySubLine = document.createElement("div");
        proxySubLine.style.cssText = "font-size:11.5px;opacity:.85;line-height:1.45";
        const authBtnRow = document.createElement("div");
        authBtnRow.style.cssText = "display:flex;gap:8px;flex-wrap:wrap;align-items:center";

        const loginBtn = document.createElement("button");
        loginBtn.type = "button";
        loginBtn.className = "mini primary";
        loginBtn.textContent = I18n.t("登录 OpenAI 账号");

        const cancelLoginBtn = document.createElement("button");
        cancelLoginBtn.type = "button";
        cancelLoginBtn.className = "mini";
        cancelLoginBtn.textContent = I18n.t("取消登录");
        cancelLoginBtn.style.display = "none";

        const logoutBtn = document.createElement("button");
        logoutBtn.type = "button";
        logoutBtn.className = "mini";
        logoutBtn.textContent = I18n.t("退出登录");
        logoutBtn.style.display = "none";

        const refreshAuthBtn = document.createElement("button");
        refreshAuthBtn.type = "button";
        refreshAuthBtn.className = "mini";
        refreshAuthBtn.textContent = I18n.t("刷新状态");

        const proxyBtn = document.createElement("button");
        proxyBtn.type = "button";
        proxyBtn.className = "mini";
        proxyBtn.textContent = I18n.t("配置代理");
        proxyBtn.onclick = () => {
          closeOverlay();
          openSettings("setProxyBox");
        };

        authBtnRow.appendChild(loginBtn);
        authBtnRow.appendChild(cancelLoginBtn);
        authBtnRow.appendChild(logoutBtn);
        authBtnRow.appendChild(refreshAuthBtn);
        authBtnRow.appendChild(proxyBtn);
        authBox.appendChild(loginStatusLine);
        authBox.appendChild(proxySubLine);
        authBox.appendChild(authBtnRow);

        paintLoginPanel = (st) => {
          if (!st) return;
          if (st.proxyConfigured) {
            proxySubLine.style.color = "";
            proxySubLine.textContent =
              I18n.t("代理已就绪：") +
              (st.proxyMaskedUrl || "") +
              I18n.t("（登录与订阅会话均通过此代理转发）");
          } else {
            proxySubLine.style.color = "var(--err, #e05252)";
            proxySubLine.textContent = I18n.t(
              "未启用代理 — 中国境内无法直连 Codex，请先点击「配置代理」启用 SOCKS5 / HTTP 海外代理。",
            );
          }
          if (!st.installed) {
            loginStatusLine.style.color = "";
            loginStatusLine.textContent = I18n.t("请先在下方安装 Codex CLI 后再登录 OpenAI 账号。");
            loginBtn.textContent = I18n.t("登录 OpenAI 账号");
            logoutBtn.style.display = "none";
            return;
          }
          const kind = st.loginKind || (st.chatgptLoggedIn ? "chatgpt" : st.loggedIn ? "api_key" : "none");
          if (kind === "chatgpt") {
            loginStatusLine.style.color = "var(--ok, #3aa66b)";
            loginStatusLine.textContent = I18n.t("已登录 OpenAI / ChatGPT 订阅账号");
            loginBtn.textContent = I18n.t("重新登录账号");
            logoutBtn.style.display = "";
          } else if (kind === "api_key") {
            loginStatusLine.style.color = "var(--warn, #d9822b)";
            loginStatusLine.textContent = I18n.t(
              "检测到本机 API Key 凭据（非 ChatGPT 订阅登录），请点击「登录 OpenAI 账号」切换。",
            );
            loginBtn.textContent = I18n.t("登录 OpenAI 账号");
            logoutBtn.style.display = "";
          } else {
            loginStatusLine.style.color = "";
            loginStatusLine.textContent = I18n.t("未登录 OpenAI / ChatGPT 账号");
            loginBtn.textContent = I18n.t("登录 OpenAI 账号");
            logoutBtn.style.display = "none";
          }
        };

        loginBtn.onclick = async () => {
          if (!window.api || !window.api.codexCliLogin) {
            toast(I18n.t("当前环境不支持 Codex CLI 登录接口"), "err");
            return;
          }
          if (lastCliStatus && !lastCliStatus.installed) {
            toast(I18n.t("请先点击「一键安装 Codex CLI」"), "warn");
            return;
          }
          if (lastCliStatus && !lastCliStatus.proxyConfigured) {
            proxySubLine.style.color = "var(--err, #e05252)";
            toast(I18n.t("请先配置并启用海外代理后再登录 OpenAI 账号"), "warn");
            return;
          }
          loginBtn.disabled = true;
          logoutBtn.disabled = true;
          refreshAuthBtn.disabled = true;
          cancelLoginBtn.style.display = "";
          loginStatusLine.style.color = "";
          loginStatusLine.textContent = I18n.t(
            "已在浏览器打开 OpenAI 授权页，请完成登录（请确保浏览器也可访问 auth.openai.com）…",
          );
          try {
            const r = await window.api.codexCliLogin({ codexBin: prov.codexBin || "" });
            if (r) {
              lastCliStatus = r;
              paintCliStatus(r);
            }
            if (r && r.ok && r.chatgptLoggedIn) {
              toast(I18n.t("已登录 OpenAI / ChatGPT 账号"), "ok");
            } else if (r && r.ok) {
              toast(I18n.t("Codex 登录流程已完成"), "ok");
            } else if (r && r.cancelled) {
              toast(I18n.t("已取消 OpenAI 账号登录"), "warn");
            } else if (r && r.error) {
              toast(I18n.t("OpenAI 账号登录失败：") + r.error, "err");
            }
          } catch (e) {
            const msg = (e && e.message) || String(e);
            toast(I18n.t("OpenAI 账号登录失败：") + msg, "err");
            void probeCodex();
          } finally {
            loginBtn.disabled = false;
            logoutBtn.disabled = false;
            refreshAuthBtn.disabled = false;
            cancelLoginBtn.style.display = "none";
          }
        };

        cancelLoginBtn.onclick = () => {
          if (window.api && window.api.codexCliCancelLogin) {
            void window.api.codexCliCancelLogin();
          }
        };

        logoutBtn.onclick = async () => {
          if (!window.api || !window.api.codexCliLogout) return;
          logoutBtn.disabled = true;
          try {
            const st = await window.api.codexCliLogout({ codexBin: prov.codexBin || "" });
            if (st) {
              lastCliStatus = st;
              paintCliStatus(st);
            }
            toast(I18n.t("已退出 OpenAI / ChatGPT 账号登录"), "ok");
          } catch (e) {
            toast(I18n.t("退出登录失败：") + ((e && e.message) || String(e)), "err");
          } finally {
            logoutBtn.disabled = false;
          }
        };

        refreshAuthBtn.onclick = () => { void probeCodex(); };

        mkField(I18n.t("OpenAI / ChatGPT 账号登录（订阅 Plan · 代理通道）"), authBox, true);
      }

      const cliWrap = document.createElement("div");
      cliWrap.style.display = "flex";
      cliWrap.style.flexWrap = "wrap";
      cliWrap.style.alignItems = "center";
      cliWrap.style.gap = "6px";
      const cliText = document.createElement("span");
      cliText.className = "settings-hint";
      cliText.style.margin = "0";
      cliText.textContent = I18n.t("正在检测 Codex CLI…");
      const recheckBtn = document.createElement("button");
      recheckBtn.type = "button";
      recheckBtn.className = "mini";
      recheckBtn.textContent = I18n.t("重新检测");
      const installBtn = document.createElement("button");
      installBtn.type = "button";
      installBtn.className = "mini primary";
      installBtn.textContent = I18n.t("一键安装 Codex CLI");
      installBtn.style.display = "none";
      const clearBadBtn = document.createElement("button");
      clearBadBtn.type = "button";
      clearBadBtn.className = "mini";
      clearBadBtn.textContent = I18n.t("清除无效路径");
      clearBadBtn.style.display = "none";
      cliWrap.appendChild(cliText);
      cliWrap.appendChild(recheckBtn);
      cliWrap.appendChild(installBtn);
      cliWrap.appendChild(clearBadBtn);
      mkField(I18n.t("CLI 运行时状态"), cliWrap, true);

      const rsSel = document.createElement("select");
      for (const [val, lbl] of [
        ["auto", "自动（默认）"],
        ["detailed", "详细（detailed）"],
        ["concise", "精简（concise）"],
        ["none", "关闭（none）"],
      ]) {
        const o = document.createElement("option");
        o.value = val;
        o.textContent = I18n.t(lbl);
        rsSel.appendChild(o);
      }
      rsSel.value = ["auto", "detailed", "concise", "none"].includes(String(prov.codexReasoningSummary || ""))
        ? String(prov.codexReasoningSummary)
        : "auto";
      rsSel.onchange = () => {
        prov.codexReasoningSummary = rsSel.value;
        settingsSaved(0);
      };
      mkField(I18n.t("思考摘要（Reasoning Summary）"), rsSel);

      const wsSel = document.createElement("select");
      for (const [val, lbl] of [
        ["cached", "缓存检索（cached，默认）"],
        ["live", "实时联网（live）"],
        ["disabled", "关闭（disabled）"],
      ]) {
        const o = document.createElement("option");
        o.value = val;
        o.textContent = I18n.t(lbl);
        wsSel.appendChild(o);
      }
      wsSel.value = ["cached", "live", "disabled"].includes(String(prov.codexWebSearch || ""))
        ? String(prov.codexWebSearch)
        : "cached";
      wsSel.onchange = () => {
        prov.codexWebSearch = wsSel.value;
        settingsSaved(0);
      };
      mkField(I18n.t("内置联网搜索（Web Search）"), wsSel);

      const vbSel = document.createElement("select");
      for (const [val, lbl] of [
        ["", "模型默认"],
        ["low", "精简（low）"],
        ["medium", "标准（medium）"],
        ["high", "详细（high）"],
      ]) {
        const o = document.createElement("option");
        o.value = val;
        o.textContent = I18n.t(lbl);
        vbSel.appendChild(o);
      }
      vbSel.value = ["", "low", "medium", "high"].includes(String(prov.codexVerbosity || ""))
        ? String(prov.codexVerbosity || "")
        : "";
      vbSel.onchange = () => {
        if (vbSel.value) prov.codexVerbosity = vbSel.value;
        else delete prov.codexVerbosity;
        settingsSaved(0);
      };
      mkField(I18n.t("回复详略（Verbosity）"), vbSel);

      const binInp = document.createElement("input");
      binInp.type = "text";
      binInp.value = prov.codexBin || "";
      binInp.placeholder = I18n.t("留空自动检测（填本机 codex.exe / codex.js 路径，勿填 https:// 接口地址）");
      const applyBinInput = () => {
        const v = binInp.value.trim();
        if (/^https?:\/\//i.test(v)) {
          toast(I18n.t("此处填写的是本机 codex 可执行文件路径，接口地址请填在上方 Base URL 栏"), "warn");
          binInp.value = prov.codexBin || "";
          return;
        }
        if (v) prov.codexBin = v;
        else delete prov.codexBin;
        settingsSaved(600);
      };
      binInp.oninput = () => {
        const v = binInp.value.trim();
        if (/^https?:\/\//i.test(v)) return;
        if (v) prov.codexBin = v;
        else delete prov.codexBin;
        settingsSaved(600);
      };
      binInp.onchange = applyBinInput;
      mkField(I18n.t("高级 · 自定义 codex 可执行文件路径（可选）"), binInp, true);

      const srcLabelOf = (src) => {
        if (src === "managed") return I18n.t("托管安装");
        if (src === "custom") return I18n.t("自定义路径");
        if (src === "path") return I18n.t("系统 PATH");
        return "";
      };

      const paintCliStatus = (st) => {
        lastCliStatus = st || null;
        if (paintLoginPanel) paintLoginPanel(st);
        if (st && st.invalidCodexBin) {
          clearBadBtn.style.display = "";
        } else {
          clearBadBtn.style.display = "none";
        }
        if (st && st.installed) {
          installBtn.style.display = "none";
          const kind = st.loginKind || (st.chatgptLoggedIn ? "chatgpt" : st.loggedIn ? "api_key" : "none");
          const loginTxt =
            kind === "chatgpt"
              ? I18n.t("ChatGPT 订阅已登录")
              : kind === "api_key"
                ? I18n.t("已配 API Key 凭据（非订阅登录）")
                : I18n.t("未登录本机 ChatGPT");
          const srcTxt = srcLabelOf(st.source);
          const warnTxt = st.invalidCodexBin
            ? I18n.t(" · 自定义路径无效已回退")
            : "";
          cliText.style.color = st.invalidCodexBin ? "var(--warn, #d9822b)" : "";
          cliText.textContent =
            I18n.t("已安装 ") +
            (st.version || "codex") +
            (srcTxt ? " · " + srcTxt : "") +
            " · " +
            loginTxt +
            warnTxt +
            (st.bin ? "（" + st.bin + "）" : "");
        } else {
          installBtn.style.display = "";
          cliText.style.color = "";
          cliText.textContent = I18n.t("未检测到 codex CLI，可点击一键安装或全局安装 @openai/codex");
        }
      };

      const probeCodex = async () => {
        if (!window.api || !window.api.codexCliStatus) {
          cliText.textContent = I18n.t("当前环境不支持 Codex CLI 状态检测");
          return;
        }
        recheckBtn.disabled = true;
        cliText.style.color = "";
        cliText.textContent = I18n.t("正在检测 Codex CLI…");
        try {
          const st = await window.api.codexCliStatus({ codexBin: prov.codexBin || "" });
          paintCliStatus(st);
        } catch (e) {
          cliText.textContent =
            I18n.t("检测失败：") + ((e && e.message) || String(e));
        } finally {
          recheckBtn.disabled = false;
        }
      };
      clearBadBtn.onclick = () => {
        delete prov.codexBin;
        binInp.value = "";
        settingsSaved(0);
        void probeCodex();
      };
      recheckBtn.onclick = () => { void probeCodex(); };
      installBtn.onclick = async () => {
        if (!window.api || !window.api.codexCliInstall) return;
        installBtn.disabled = true;
        recheckBtn.disabled = true;
        cliText.style.color = "";
        cliText.textContent = I18n.t("正在安装 @openai/codex 到托管目录…");
        try {
          const r = await window.api.codexCliInstall();
          if (r && r.ok && r.installed) {
            if (prov.codexBin) {
              delete prov.codexBin;
              binInp.value = "";
              settingsSaved(0);
            }
            paintCliStatus(r);
            toast(I18n.t("Codex CLI 安装成功：") + (r.version || ""), "ok");
          } else {
            toast(I18n.t("Codex CLI 安装失败：") + ((r && r.error) || ""), "err");
          }
        } catch (e) {
          toast(I18n.t("Codex CLI 安装失败：") + ((e && e.message) || String(e)), "err");
        } finally {
          installBtn.disabled = false;
          recheckBtn.disabled = false;
          void probeCodex();
        }
      };
      void probeCodex();
    }
  }

  const modelField = document.createElement("div");
  modelField.className = "pf pf-wide";
  modelField.appendChild(
    document.createTextNode(I18n.t("模型列表（从上到下为使用优先级）")),
  );
  const orderBox = document.createElement("div");
  orderBox.className = "model-order";
  /* 拖动整行调整优先级：dragFrom 记录本次拖拽的源下标，-1 = 无拖拽。
     orderBox 级监听只挂一次（拖到列表底部空白处 = 移到末尾），行级监听每次重绘重建 */
  let dragFrom = -1;
  const clearDragUI = () => {
    dragFrom = -1;
    orderBox
      .querySelectorAll(".mo-dragging,.mo-drop-before,.mo-drop-after")
      .forEach((el) =>
        el.classList.remove("mo-dragging", "mo-drop-before", "mo-drop-after"),
      );
  };
  orderBox.addEventListener("dragover", (ev) => {
    if (dragFrom < 0) return;
    ev.preventDefault();
    ev.dataTransfer.dropEffect = "move";
  });
  orderBox.addEventListener("drop", (ev) => {
    if (dragFrom < 0) return;
    const rowEl = ev.target && ev.target.closest
      ? ev.target.closest(".model-order-row")
      : null;
    if (rowEl) return; /* 行内 drop 由各行的处理器负责 */
    ev.preventDefault();
    const from = dragFrom;
    clearDragUI();
    const arr = prov.models;
    if (from >= 0 && from < arr.length) {
      arr.push(arr.splice(from, 1)[0]);
      paintModels();
    }
  });
  /* 模型列表的每一次增删 / 排序都算一次改动；但「刚打开对话框画第一遍」不算，
     所以用 dirty 位把首次绘制排除掉，避免只是点开看一眼就写一份配置备份 */
  let modelsDirty = false;
  const paintModels = () => {
    if (!Array.isArray(prov.models)) prov.models = [];
    orderBox.innerHTML = "";
    prov.models.forEach((mid, mi) => {
      const row = document.createElement("div");
      row.className = "model-order-row";
      row.draggable = true;
      const idxEl = document.createElement("span");
      idxEl.className = "mo-idx";
      idxEl.textContent = String(mi + 1);
      const name = document.createElement("span");
      name.className = "mo-name" + (mi === 0 ? " pri" : "");
      name.textContent = mid;
      name.title =
        mi === 0
          ? I18n.t("当前优先使用") + " · " + mid
          : I18n.t("拖动或点击箭头调整优先级");
      /* 形态徽标：点一下在「文本 → 图像 → 视频」间循环切换（写进 config.modelKinds 覆盖自动识别）。
         徽标文字 = 当前形态；手工指定的与自动识别的差别写在 tooltip 里。 */
      const curKind = modelKindOf(S.config, prov.id, mid);
      const kindBtn = document.createElement("button");
      kindBtn.type = "button";
      kindBtn.className = "pk-badge pk-btn pk-" + curKind;
      const isOverride = !!modelKindOverride(S.config, prov.id, mid);
      const kindTextOf = (k) =>
        k === "video" ? I18n.t("视频") : k === "image" ? I18n.t("图像") : I18n.t("文本");
      const kindFullTextOf = (k) =>
        k === "video"
          ? I18n.t("视频模型")
          : k === "image"
            ? I18n.t("图像模型")
            : I18n.t("文本模型");
      kindBtn.textContent = kindTextOf(curKind);
      kindBtn.title = isOverride
        ? I18n.t("已手工指定为") +
          kindTextOf(curKind) +
          " · " +
          I18n.t("点击切换或回到自动识别")
        : I18n.t("自动识别为") +
          kindFullTextOf(curKind) +
          " · " +
          I18n.t("点击切换类型（并记住）");
      kindBtn.onclick = (ev) => {
        ev.preventDefault();
        const cur = modelKindOf(S.config, prov.id, mid);
        const next = cur === "text" ? "image" : cur === "image" ? "video" : "text";
        if (isOverride && next === inferModelKind(mid)) {
          /* 切回自动识别：删掉这条覆盖 */
          const per = (S.config.modelKinds || {})[prov.id] || {};
          delete per[mid];
          if (!Object.keys(per).length) delete S.config.modelKinds[prov.id];
          else S.config.modelKinds[prov.id] = per;
        } else {
          if (!S.config.modelKinds) S.config.modelKinds = {};
          if (!S.config.modelKinds[prov.id]) S.config.modelKinds[prov.id] = {};
          S.config.modelKinds[prov.id][mid] = next;
        }
        /* 整卡片重画：形态提示行与「按模型纠正类型」按钮都跟着新形态走 */
        rerender();
      };
      const up = document.createElement("button");
      up.type = "button";
      up.className = "mini";
      up.textContent = "↑";
      up.title = I18n.t("提高优先级");
      up.disabled = mi === 0;
      up.onclick = (ev) => {
        ev.preventDefault();
        if (mi <= 0) return;
        const arr = prov.models;
        const t = arr[mi - 1];
        arr[mi - 1] = arr[mi];
        arr[mi] = t;
        paintModels();
      };
      const down = document.createElement("button");
      down.type = "button";
      down.className = "mini";
      down.textContent = "↓";
      down.title = I18n.t("降低优先级");
      down.disabled = mi >= prov.models.length - 1;
      down.onclick = (ev) => {
        ev.preventDefault();
        if (mi >= prov.models.length - 1) return;
        const arr = prov.models;
        const t = arr[mi + 1];
        arr[mi + 1] = arr[mi];
        arr[mi] = t;
        paintModels();
      };
      const rm = document.createElement("button");
      rm.type = "button";
      rm.className = "mini";
      rm.textContent = "✕";
      rm.title = I18n.t("移除该模型");
      rm.onclick = (ev) => {
        ev.preventDefault();
        prov.models.splice(mi, 1);
        paintModels();
      };
      const grip = document.createElement("span");
      grip.className = "mo-grip";
      grip.textContent = "⠿";
      grip.title = I18n.t("拖动或点击箭头调整优先级");
      row.appendChild(grip);
      row.appendChild(idxEl);
      row.appendChild(name);
      if (typeof dsIsOfficialProvider === "function" && dsIsOfficialProvider(prov)) {
        const dsPrice = deepseekOfficialPriceText(mid);
        if (dsPrice) {
          row.classList.add("has-model-price");
          const priceEl = document.createElement("span");
          priceEl.className = "mo-price";
          priceEl.textContent = dsPrice.text;
          priceEl.title = dsPrice.title;
          row.appendChild(priceEl);
        }
      }
      /* llama.cpp 本地模型（插件托管那家）：状态徽标（未部署 / 加载中 / 运行中 / 加载失败）
         + 「部署 / 停止」两颗按钮 —— 状态由插件每次同步写进 prov.llamaModels（见
         llama/provider-sync.js 的 modelRows），这里只读它画；点按钮走 llama 宿主 IPC。 */
      if (llamaProviderManaged(prov)) {
        const lrow = llamaModelRowOf(prov, mid);
        if (lrow) {
          const stBadge = document.createElement("span");
          stBadge.className = "llama-st-badge llama-st-" + String(lrow.status || "downloaded");
          stBadge.textContent = I18n.t(llamaStatusTextOf(lrow));
          stBadge.title =
            I18n.t("本机 llama.cpp 的模型状态") +
            " · " +
            String(lrow.modelId || mid) +
            (lrow.error ? " · " + lrow.error : "") +
            (lrow.status === "downloaded"
              ? " · " + I18n.t("运行时会先自动加载它再继续（最多等 10 分钟）")
              : "");
          row.appendChild(stBadge);
          const running = lrow.status === "running";
          const busy = lrow.status === "starting";
          const act = document.createElement("button");
          act.type = "button";
          act.className = "mini";
          act.textContent = running ? I18n.t("停止") : I18n.t("部署");
          act.title = running
            ? I18n.t("停止这个本地模型（后端服务照旧运行）")
            : I18n.t("现在就把这个模型加载起来（首次可能要几十秒）");
          act.disabled = busy;
          act.onclick = async (ev) => {
            ev.preventDefault();
            const fn = running
              ? window.api && window.api.llamaStopModel
              : window.api && window.api.llamaDeployModel;
            if (typeof fn !== "function") {
              toast(I18n.t("当前版本不支持在设置里管理本地模型"), "warn");
              return;
            }
            act.disabled = true;
            act.textContent = running ? I18n.t("停止中…") : I18n.t("加载中…");
            let r = null;
            try {
              r = await fn(String(lrow.modelId || mid));
            } catch (err) {
              r = { ok: false, message: (err && err.message) || String(err) };
            }
            if (!r || !r.ok) {
              toast((r && (r.message || r.error)) || I18n.t("操作失败"), "err");
            } else {
              toast(running ? I18n.t("已停止本地模型") : I18n.t("本地模型已就绪"), "ok");
            }
            /* 先把插件刚写回盘上的那一份读回来（状态徽标跟着刷新），再重画这张卡 */
            try {
              await reloadConfigProvidersFromDisk();
            } catch {}
            rerender();
          };
          row.appendChild(act);
        }
      }
      row.appendChild(kindBtn);
      row.appendChild(up);
      row.appendChild(down);
      row.appendChild(rm);
      /* 拖动整行排序：从行身（含行名 / 抓手）拖起；按下按钮不算拖拽 */
      row.addEventListener("dragstart", (ev) => {
        if (ev.target && ev.target.closest && ev.target.closest("button")) {
          ev.preventDefault();
          return;
        }
        dragFrom = mi;
        row.classList.add("mo-dragging");
        if (ev.dataTransfer) {
          ev.dataTransfer.effectAllowed = "move";
          try {
            ev.dataTransfer.setData("text/plain", String(mi));
          } catch (e) {
            /* 个别平台不允许 setData 时仍可拖动，忽略 */
          }
        }
      });
      row.addEventListener("dragover", (ev) => {
        if (dragFrom < 0 || dragFrom === mi) return;
        ev.preventDefault();
        ev.dataTransfer.dropEffect = "move";
        const r = row.getBoundingClientRect();
        const before = ev.clientY < r.top + r.height / 2;
        orderBox
          .querySelectorAll(".mo-drop-before,.mo-drop-after")
          .forEach((el) =>
            el.classList.remove("mo-drop-before", "mo-drop-after"),
          );
        row.classList.add(before ? "mo-drop-before" : "mo-drop-after");
      });
      row.addEventListener("dragleave", () => {
        row.classList.remove("mo-drop-before", "mo-drop-after");
      });
      row.addEventListener("drop", (ev) => {
        if (dragFrom < 0) return;
        ev.preventDefault();
        ev.stopPropagation();
        const from = dragFrom;
        const arr = prov.models;
        if (from === mi || from < 0 || from >= arr.length || mi >= arr.length) {
          clearDragUI();
          return;
        }
        const r = row.getBoundingClientRect();
        const before = ev.clientY < r.top + r.height / 2;
        /* 以移动前数组语义计算落点：目标行前半 = 插到它前面，后半 = 插到它后面 */
        let to = mi;
        if (from < mi) to = before ? mi - 1 : mi;
        else to = before ? mi : mi + 1;
        clearDragUI();
        const item = arr.splice(from, 1)[0];
        arr.splice(to, 0, item);
        paintModels();
      });
      row.addEventListener("dragend", () => clearDragUI());
      orderBox.appendChild(row);
    });
    if (!prov.models.length) {
      const empty = document.createElement("div");
      empty.className = "settings-hint";
      empty.style.margin = "0";
      empty.textContent = I18n.t("暂无模型，请在下方添加");
      orderBox.appendChild(empty);
    }
    if (modelsDirty) settingsSaved(300);
  };
  paintModels();
  modelsDirty = true;
  modelField.appendChild(orderBox);
  /* llama.cpp 本地那家的两句实话（本轮共识 q10 / q14）：
     · 后端没启动：列表照旧是本机已下载的模型（都标「未部署」），选中时运行前会自动拉起后端再加载；
     · 安装目录冲突未决：端口上跑的是另一份脚手架，本机模型先不登记（去插件卡片上做选择）。 */
  if (llamaProviderManaged(prov)) {
    const sync = prov && prov.llamaSync ? prov.llamaSync : null;
    const hints = [];
    if (sync && sync.online === false) {
      hints.push(
        I18n.t(
          "本地大模型后端未启动：上面列的是本机已下载的模型（都标「未部署」）；选中其中任何一个，运行前会自动拉起后端并加载它。",
        ),
      );
    }
    if (sync && sync.conflict === true) {
      hints.push(
        I18n.t("安装目录冲突未决：端口上跑的是另一份本地大模型服务，本机模型暂不登记 —— 请到顶栏「插件」的「本地大模型」卡片上选一次。"),
      );
    }
    for (const h of hints) {
      const hint = document.createElement("div");
      hint.className = "mo-kind-hint";
      hint.textContent = h;
      modelField.appendChild(hint);
    }
  }
  const addRow = document.createElement("div");
  addRow.className = "model-order-add";
  const addInp = document.createElement("input");
  addInp.type = "text";
  addInp.placeholder = I18n.t("添加模型 id，如 gpt-4o-mini");
  const addBtn = document.createElement("button");
  addBtn.type = "button";
  addBtn.className = "mini";
  addBtn.textContent = I18n.t("添加");
  const doAdd = () => {
    const id = String(addInp.value || "").trim();
    if (!id) return;
    if (!Array.isArray(prov.models)) prov.models = [];
    if (prov.models.includes(id)) {
      toast(I18n.t("模型已存在"), "warn");
      return;
    }
    prov.models.push(id);
    addInp.value = "";
    paintModels();
  };
  addBtn.onclick = (ev) => {
    ev.preventDefault();
    doAdd();
  };
  addInp.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") {
      ev.preventDefault();
      doAdd();
    }
  });
  addRow.appendChild(addInp);
  addRow.appendChild(addBtn);
  modelField.appendChild(addRow);
  /* 一键识别：按模型 id 家族特征词把每个模型标成文本 / 图像（清掉手工覆盖，
     回到纯自动识别）。徽标仍可逐个手改。 */
  const kindRow = document.createElement("div");
  kindRow.className = "mo-kind-hint";
  const detectBtn = document.createElement("button");
  detectBtn.type = "button";
  detectBtn.className = "mini";
  detectBtn.textContent = I18n.t("自动识别模型类型");
  detectBtn.title = I18n.t(
    "按模型 id 识别每个模型是文本模型还是图像生成模型，结果决定它在文本 / 图像节点与保存对话框里是否可选",
  );
  detectBtn.onclick = (ev) => {
    ev.preventDefault();
    const list = prov.models || [];
    const nImg = list.filter((m) => inferModelKind(m) === "image").length;
    const nVid = list.filter((m) => inferModelKind(m) === "video").length;
    if (S.config.modelKinds) delete S.config.modelKinds[prov.id];
    paintModels();
    toast(
      I18n.t("已识别 ") +
        list.length +
        I18n.t(" 个模型 · 图像 ") +
        nImg +
        I18n.t(" · 视频 ") +
        nVid +
        I18n.t(" · 文本 ") +
        (list.length - nImg - nVid),
      "ok",
    );
  };
  kindRow.appendChild(detectBtn);
  /* 实时获取：向服务商自身的 /models 端点要一份当前可用模型（纯 HTTP 元信息读取，
     不调用 AI、不消耗 Token），多选后批量加入上面的模型列表；老网关没有该端点时
     如实报错，用户继续手工添加。 */
  const fetchBtn = document.createElement("button");
  fetchBtn.type = "button";
  fetchBtn.className = "mini";
  fetchBtn.textContent = I18n.t("获取模型");
  fetchBtn.title = I18n.t(
    "实时向服务商接口读取当前可用的模型列表并一键加入（只读元信息，不消耗 Token）",
  );
  fetchBtn.onclick = (ev) => {
    ev.preventDefault();
    fetchModelsToProvider(prov, fetchBtn);
  };
  kindRow.appendChild(fetchBtn);
  /* 徽标口径挂在这一行上（指向两个动作按钮时不弹，见 setQTipIsControl） */
  settingsTipBeside(
    kindRow,
    "徽标 = 模型类型（点一下可改）；同一端点混挂文本与图像模型时会自动区分",
    "模型类型说明",
  );
  modelField.appendChild(kindRow);
  gridEl.appendChild(modelField);

  const tmoTip = "三档都是毫秒，缺省 300000；留空即用缺省。哪一档等超了就在报错里写明哪一档";
  for (const [key, label] of [
    ["timeoutConnect", "连接超时（毫秒）"],
    ["timeoutHeader", "首字节超时（毫秒）"],
    ["timeoutChunk", "分块超时（毫秒）"],
  ]) {
    const inp = document.createElement("input");
    inp.type = "number";
    inp.min = "1";
    inp.step = "1000";
    inp.placeholder = "300000";
    inp.value = prov[key] != null && Number(prov[key]) > 0 ? String(Math.round(Number(prov[key]))) : "";
    inp.oninput = () => {
      const raw = inp.value.trim();
      const v = Number(raw);
      if (raw && Number.isFinite(v) && v > 0) prov[key] = Math.round(v);
      else delete prov[key];
      settingsSaved(600);
    };
    mkField(I18n.t(label), inp, false, tmoTip, "超时说明");
  }

  /* ── 停用该服务商 ──
     停用只影响**可见性**：它不再出现在任何模型选择器里（节点 / 会话 / 助手 / 开发节点，
     以及「DeepSeek 官方」这条路由），但配置与密钥原样保留，卡片也照旧在这里，
     随时取消勾选即可恢复。画布上早就绑着它的节点不受影响（跑的还是原配置）。 */
  const offRow = document.createElement("label");
  offRow.className = "pf pf-inline";
  const offCb = document.createElement("input");
  offCb.type = "checkbox";
  offCb.checked = typeof providerManuallyOff === "function" && providerManuallyOff(prov);
  offCb.onchange = () => {
    if (offCb.checked) prov.disabled = true;
    else delete prov.disabled; /* 取消勾选就删键，老配置里根本没有它 */
    settingsSaved(0);
    /* 服务商网格上的「已停用」角标立刻回刷 */
    if (typeof settingsProvTilesRepaint === "function") settingsProvTilesRepaint();
  };
  offRow.appendChild(offCb);
  offRow.appendChild(document.createTextNode(I18n.t("停用该服务商")));
  /* 括注「配置与密钥保留」挂勾选项文字本身（悬停即出） */
  settingsTipBeside(
    offRow,
    "停用后不出现在模型选择器里（配置与密钥保留）",
    "停用说明",
  );
  gridEl.appendChild(offRow);

  card.appendChild(gridEl);
  return card;
}

/* ============ 帮助 ============ */

function openHelp() {
  if (window.MTOnboarding && typeof window.MTOnboarding.openHub === "function") {
    window.MTOnboarding.openHub();
  }
}

/* 作者弹窗：居中小窗口。作者名 @ms2308 本身是 B 站主页链接，下方是「MTNode 主页」
   入口，末尾一行版本号 —— 两处都只显示文字、不显示网址（本轮需求）。 */
/* 应用详情弹窗里的「版本更新」区（本轮需求）：版本号下方那一块。
   · OSS（NSIS）版：有新版时给一枚按钮，点击走与顶栏同一份 window.runUpdateAction
     （同一句确认框、同一套 toast、同一份状态），绝不另写一条下载链；
   · Microsoft Store 版：内部更新按商店政策不可用，给提示条 + 「打开 Microsoft Store」
     （深链在主进程 updater.js 的 openStorePage，渲染层只发无参命令）。
   状态来自 app-boot.js 的 window.authorUpdateState()（与右下角蓝色高亮同一份）。 */
function authorUpdateBlockOf(upd) {
  const box = document.createElement("div");
  box.className = "author-update";
  if (upd.store) {
    const tip = document.createElement("div");
    tip.className = "author-update-tip";
    tip.textContent = I18n.t(
      "这是 Microsoft Store 版：请在 Microsoft Store 中更新。因为商店审核，新版本上架最多可能延后 3 天。",
    );
    box.appendChild(tip);
    const go = document.createElement("button");
    go.type = "button";
    go.className = "mini primary";
    go.textContent = I18n.t("打开 Microsoft Store");
    go.onclick = async () => {
      try {
        if (!window.api || typeof window.api.updateOpenStore !== "function")
          throw new Error("no bridge");
        const r = await window.api.updateOpenStore();
        if (!r || r.ok === false) throw new Error((r && r.error) || "open failed");
      } catch (e) {
        toast(I18n.t("没能打开 Microsoft Store，请从开始菜单打开"), "err");
      }
    };
    box.appendChild(go);
    return box;
  }
  const ver = String(upd.latestVersion || upd.version || "");
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "mini primary author-update-btn";
  if (upd.downloading) {
    btn.textContent = I18n.t("下载中");
    btn.disabled = true;
  } else if (upd.readyToRestart) {
    btn.textContent = I18n.t("安装更新");
  } else {
    /* 文案带上版本号，行为与顶栏「更新」完全一致 */
    btn.textContent = ver ? I18n.t("更新到 v") + ver : I18n.t("更新");
  }
  btn.title = ver
    ? I18n.t("发现新版本 v") + ver + I18n.t("，点此下载（下载完不会自动安装）")
    : I18n.t("发现新版本，点此下载（下载完不会自动安装）");
  btn.onclick = () => {
    if (typeof window.runUpdateAction === "function") window.runUpdateAction();
  };
  box.appendChild(btn);
  return box;
}

function openChangelogModal(opts) {
  opts = opts || {};
  openOverlay(I18n.t("更新日志"));
  const box = $("#overlay .overlay-box");
  if (box) box.classList.add("changelog-box");
  const body = $("#ovBody");
  if (body) body.classList.add("changelog-ov-body");

  const toolbar = document.createElement("div");
  toolbar.className = "cl-toolbar";

  const search = document.createElement("input");
  search.type = "search";
  search.className = "cl-search";
  search.placeholder = I18n.t("搜索版本号或更新内容…");
  toolbar.appendChild(search);

  const filters = document.createElement("div");
  filters.className = "cl-filters";
  const FILTER_DEFS = [
    { id: "all", label: I18n.t("全部") },
    { id: "新增", label: I18n.t("新增") },
    { id: "改进", label: I18n.t("改进") },
    { id: "修复", label: I18n.t("修复") },
  ];
  let activeFilter = "all";
  let entries = [];
  let loaded = false;

  const filterBtns = FILTER_DEFS.map((fd) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "cl-filter" + (fd.id === activeFilter ? " on" : "");
    b.dataset.f = fd.id;
    b.textContent = fd.label;
    b.onclick = () => {
      activeFilter = fd.id;
      filterBtns.forEach((x) => x.classList.toggle("on", x === b));
      renderList();
    };
    filters.appendChild(b);
    return b;
  });
  toolbar.appendChild(filters);

  const meta = document.createElement("div");
  meta.className = "cl-meta";
  meta.textContent = I18n.t("正在加载更新日志…");
  toolbar.appendChild(meta);

  const list = document.createElement("div");
  list.className = "cl-list";
  const loadingEl = document.createElement("div");
  loadingEl.className = "cl-empty";
  loadingEl.textContent = I18n.t("正在加载更新日志…");
  list.appendChild(loadingEl);

  body.appendChild(toolbar);
  body.appendChild(list);

  const foot = $("#ovFoot");
  if (opts.backToAuthor) {
    const back = document.createElement("button");
    back.type = "button";
    back.className = "mini";
    back.textContent = I18n.t("返回");
    back.onclick = () => openAuthorPopup();
    foot.appendChild(back);
  }
  const ok = document.createElement("button");
  ok.type = "button";
  ok.className = "mini primary";
  ok.textContent = I18n.t("关闭");
  ok.onclick = closeOverlay;
  foot.appendChild(ok);

  const clEsc = (s) =>
    String(s == null ? "" : s).replace(/[&<>"']/g, (m) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[m]));
  const clFmt = (s) =>
    clEsc(s)
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  const secKind = (t) =>
    /新增/.test(t) ? "新增" : /改进|优化/.test(t) ? "改进" : /修复/.test(t) ? "修复" : "其他";
  const curVer = S.appVersion ? "v" + String(S.appVersion).trim() : "";

  function renderList() {
    if (!loaded || !list.isConnected) return;
    const q = search.value.trim().toLowerCase();
    const out = [];
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i] || {};
      const verStr = String(e.version || "");
      const dispVer = String(e.displayVersion || verStr);
      const sumStr = String(e.summary || "");
      const dateStr = String(e.date || "");
      const secs = (Array.isArray(e.sections) ? e.sections : [])
        .map((sec) => {
          const title = String((sec && sec.title) || "");
          const kind = secKind(title);
          if (activeFilter !== "all" && kind !== activeFilter) return null;
          const items = (Array.isArray(sec && sec.items) ? sec.items : []).filter((it) => {
            if (!q) return true;
            return (
              String(it).toLowerCase().includes(q) ||
              verStr.toLowerCase().includes(q) ||
              dispVer.toLowerCase().includes(q) ||
              sumStr.toLowerCase().includes(q) ||
              dateStr.toLowerCase().includes(q)
            );
          });
          return items.length ? { title, kind, items } : null;
        })
        .filter(Boolean);
      const matchHead =
        !q ||
        verStr.toLowerCase().includes(q) ||
        dispVer.toLowerCase().includes(q) ||
        sumStr.toLowerCase().includes(q) ||
        dateStr.toLowerCase().includes(q);
      if (activeFilter === "all" && !secs.length && !matchHead) continue;
      if (activeFilter !== "all" && !secs.length) continue;

      const isCur = curVer && verStr.toLowerCase() === curVer.toLowerCase();
      const openAttr = q || activeFilter !== "all" || out.length < 3 ? " open" : "";
      const summaryPreview = sumStr || (secs[0] && secs[0].items[0]) || "";
      out.push(
        '<details class="cl-ver' +
          (i === 0 ? " latest" : "") +
          (isCur ? " current" : "") +
          '"' +
          openAttr +
          ">" +
          '<summary class="cl-sum">' +
          '<span class="cl-vnum">' +
          clEsc(dispVer) +
          "</span>" +
          (isCur ? '<span class="cl-badge-cur">' + clEsc(I18n.t("当前")) + "</span>" : "") +
          (dateStr ? '<span class="cl-vdate">' + clEsc(dateStr) + "</span>" : "") +
          '<span class="cl-vsum">' +
          clEsc(summaryPreview) +
          "</span>" +
          '<span class="cl-chev" aria-hidden="true">▸</span>' +
          "</summary>" +
          '<div class="cl-body">' +
          (sumStr ? '<p class="cl-sum-full">' + clFmt(sumStr) + "</p>" : "") +
          secs
            .map(
              (s) =>
                '<div class="cl-sec" data-kind="' +
                clEsc(s.kind) +
                '">' +
                "<h3>" +
                clEsc(s.title) +
                "</h3>" +
                "<ul>" +
                s.items.map((it) => "<li>" + clFmt(it) + "</li>").join("") +
                "</ul>" +
                "</div>",
            )
            .join("") +
          "</div>" +
          "</details>",
      );
    }
    if (q || activeFilter !== "all") {
      meta.textContent = I18n.t("匹配 ") + out.length + " / " + entries.length + I18n.t(" 个版本");
    } else {
      meta.textContent = I18n.t("共收录 ") + entries.length + I18n.t(" 个版本");
    }
    list.innerHTML = out.length
      ? out.join("")
      : '<div class="cl-empty">' + clEsc(I18n.t("没有找到匹配的更新记录")) + "</div>";
  }

  search.addEventListener("input", renderList);

  (async () => {
    try {
      if (!window.api || typeof window.api.docsChangelog !== "function") {
        throw new Error("no bridge");
      }
      const r = await window.api.docsChangelog();
      if (!list.isConnected) return;
      if (!r || !r.ok) {
        meta.textContent = I18n.t("加载更新日志失败");
        list.innerHTML =
          '<div class="cl-empty">' +
          clEsc(I18n.t("加载更新日志失败")) +
          (r && r.error ? "：" + clEsc(r.error) : "") +
          "</div>";
        return;
      }
      entries = Array.isArray(r.entries) ? r.entries : [];
      loaded = true;
      if (!entries.length) {
        meta.textContent = I18n.t("暂无更新日志");
        list.innerHTML = '<div class="cl-empty">' + clEsc(I18n.t("暂无更新日志")) + "</div>";
        return;
      }
      renderList();
    } catch (e) {
      if (!list.isConnected) return;
      meta.textContent = I18n.t("加载更新日志失败");
      list.innerHTML =
        '<div class="cl-empty">' +
        clEsc(I18n.t("加载更新日志失败")) +
        (e && e.message ? "：" + clEsc(e.message) : "") +
        "</div>";
    }
  })();
}
window.openChangelogModal = openChangelogModal;

function openAuthorPopup() {
  openOverlay("");
  /* 尺寸 / 顶边色只走 .overlay-box.author-box 这个类：以前这里内联 cssText 改的是
     全应用共享的 .overlay-box，关窗后残留的 width/max-height 会被下一个弹窗
     （设置等）继承，变得又窄又高、超出视口后底部的关闭按钮够不着。 */
  const box = $("#overlay .overlay-box");
  if (box) box.classList.add("author-box");
  const body = $("#ovBody");
  const pop = document.createElement("div");
  pop.className = "author-pop";
  /* 作者名本身就是进 B 站主页的入口（本轮需求）：不再把 B 站网址当正文显示，
     文字只有 @ms2308，点它直接用系统浏览器打开空间页。 */
  const name = document.createElement("a");
  name.className = "author-name";
  name.textContent = "@ms2308";
  name.href = "https://space.bilibili.com/16411347";
  name.title = I18n.t("在浏览器中打开");
  name.onclick = (ev) => {
    ev.preventDefault();
    window.api.openExternal(name.href);
  };
  pop.appendChild(name);
  /* 名称下方就是 MTNode 主页入口：只显示「MTNode 主页」这几个字，不显示网址。 */
  const home = document.createElement("a");
  home.className = "author-link";
  home.textContent = I18n.t("MTNode 主页");
  home.href = "http://mt-agent.com/mtnode";
  home.title = I18n.t("在浏览器中打开主页与下载页");
  home.onclick = (ev) => {
    ev.preventDefault();
    window.api.openExternal(home.href);
  };
  pop.appendChild(home);
  /* 官方 QQ 群（用户需求：版本号弹窗里给出群号，方便加群）：QQ 群没有稳定的加群
     URL，唯一可靠的一步就是「复制群号 → 去 QQ 里搜索」，所以点它只做复制。
     成功回执走 copy 档（右下角金色提示），复制被拒时把群号写在提示里让人手抄。 */
  const QQ_GROUP = "971061784";
  const qq = document.createElement("button");
  qq.type = "button";
  qq.className = "author-qq";
  qq.textContent = I18n.t("官方 QQ 群 ") + QQ_GROUP;
  qq.title = I18n.t("点击复制群号：971061784");
  qq.onclick = async () => {
    try {
      const r = await settingsClipboardWrite(QQ_GROUP);
      if (r && r.ok) {
        toast(I18n.t("已复制群号 971061784，在 QQ 里搜索即可加群"), "copy");
      } else {
        toast(I18n.t("群号：971061784（没能写入剪贴板，请手动抄一下）"), "warn");
      }
    } catch (e) {
      toast(I18n.t("群号：971061784（没能写入剪贴板，请手动抄一下）"), "warn");
    }
  };
  pop.appendChild(qq);
  const ver = document.createElement("div");
  ver.className = "author-ver";
  ver.textContent = "v" + S.appVersion;
  pop.appendChild(ver);
  const clBtn = document.createElement("button");
  clBtn.type = "button";
  clBtn.className = "mini author-cl-btn";
  clBtn.textContent = I18n.t("更新日志");
  clBtn.title = I18n.t("查看各版本更新内容");
  clBtn.onclick = () => openChangelogModal({ backToAuthor: true });
  pop.appendChild(clBtn);
  /* 版本号下方：有新版本才出现这一块（OSS 给按钮 / 商店版给提示与商店按钮） */
  const upd =
    typeof window.authorUpdateState === "function"
      ? window.authorUpdateState()
      : null;
  if (upd && (upd.available || upd.readyToRestart || upd.downloading)) {
    pop.appendChild(authorUpdateBlockOf(upd));
  }
  body.appendChild(pop);
  const foot = $("#ovFoot");
  const ok = document.createElement("button");
  ok.className = "mini primary";
  ok.textContent = I18n.t("关闭");
  ok.onclick = closeOverlay;
  foot.appendChild(ok);
}

/* ============ 渲染外壳 ============ */

function renderTop() {
  $("#wfName").value = S.wf ? S.wf.name : "";
  refreshWfSelect();
  renderWfWorkspace();
}
function renderStatus() {
  if (!S.wf) return;
  $("#statZoom").textContent = Math.round(S.cam.z * 100) + "%";
  /* 状态栏右侧不再显示保存状态（本轮需求）：成功 / 进行中 / 待保存 / 失败一概不上 footer。
     这个槽位只留给「生成高清总览图」的进度（app.js 的 canvasShot 临时写入，拍完清空），
     所以这里只负责把上一次的残留清掉 —— 拍图期间（_capturingCanvas）不许覆盖它的进度。 */
  const st = $("#saveState");
  if (st && !S._capturingCanvas) {
    st.textContent = "";
    st.className = "";
  }
  updateRunQueuePanel();
}
function renderAll() {
  renderTop();
  renderCanvas();
  renderStatus();
  renderAssistPanel();
}

/* ═══════════════ 独立顶栏「主题」面板（#btnTheme，位于「设置」左侧）═══════════════
   strictly persistent：不挂点外部 / 点蒙层自动关闭，仅通过再点 #btnTheme、窗内 ✕、
   Esc 或打开设置关闭。悬停 / 聚焦任一主题项时，在面板左侧弹出该主题的微缩界面预览卡。 */
const THEME_PREVIEW_TOKENS = {
  "skeuo-dark": {
    bg: "#181b21", bg2: "#13161b", panel: "#20252e", panel2: "#272d38", code: "#12151a",
    bd: "#323946", bd2: "#495368", ink: "#eef2f8", muted: "#98a4b8",
    cyan: "#4cc3ff", orange: "#ff8b3d", green: "#4cd485", radius: "8px",
  },
  "skeuo-light": {
    bg: "#dde2ea", bg2: "#d3d9e3", panel: "#e8ecf2", panel2: "#f1f4f8", code: "#d8dee8",
    bd: "#bcc5d3", bd2: "#6d798d", ink: "#1b2433", muted: "#58657a",
    cyan: "#1455ad", orange: "#9e410c", green: "#146c43", radius: "8px",
  },
  "glass-dark": {
    bg: "#0b101d", bg2: "#080c17", panel: "#141d31", panel2: "#1b2742", code: "#0e1526",
    bd: "#2b3b5c", bd2: "#4d6185", ink: "#f0f5ff", muted: "#9cb0cf",
    cyan: "#5ce1ff", orange: "#ff8d63", green: "#4ee8a8", radius: "11px",
  },
  "glass-light": {
    bg: "#e4ecf7", bg2: "#dae4f2", panel: "#f1f5fc", panel2: "#f8faff", code: "#e9eff9",
    bd: "#bfd0e6", bd2: "#6c7f9e", ink: "#142136", muted: "#536580",
    cyan: "#0a58ca", orange: "#b33d0e", green: "#0c6e46", radius: "11px",
  },
  "ink-dark": {
    bg: "#171513", bg2: "#13110f", panel: "#201d1a", panel2: "#292521", code: "#141210",
    bd: "#36302a", bd2: "#595046", ink: "#f0e9dd", muted: "#a89d8e",
    cyan: "#66c9a8", orange: "#f27452", green: "#7ed17d", radius: "4px",
  },
  "ink-light": {
    bg: "#f0e9dc", bg2: "#e7decb", panel: "#f8f3e9", panel2: "#fcf9f2", code: "#ece4d4",
    bd: "#d4c9b6", bd2: "#786c5c", ink: "#241d15", muted: "#6c5f4e",
    cyan: "#136657", orange: "#b5331d", green: "#1f6934", radius: "4px",
  },
  "brutal-dark": {
    bg: "#111214", bg2: "#0d0e11", panel: "#1a1c20", panel2: "#23262c", code: "#0d0e11",
    bd: "#3a3f4a", bd2: "#f7f7f2", ink: "#f7f7f2", muted: "#a8aeb8",
    cyan: "#2ee6d6", orange: "#ff703d", green: "#a6f040", radius: "2px",
  },
  "brutal-light": {
    bg: "#f3efe4", bg2: "#e7e1d1", panel: "#fffdf7", panel2: "#faf6eb", code: "#ece6d6",
    bd: "#111111", bd2: "#111111", ink: "#111111", muted: "#4e4a40",
    cyan: "#1548c7", orange: "#c2350a", green: "#0d6e3a", radius: "2px",
  },
  prism: {
    bg: "#06070d", bg2: "#04050a", panel: "#0e1120", panel2: "#151931", code: "#090b16",
    bd: "#2a3052", bd2: "#4d5685", ink: "#f2f5ff", muted: "#9da9cb",
    cyan: "#3bf4ff", orange: "#ff5eb8", green: "#3ef2a8", radius: "9px",
  },
  industrial: {
    bg: "#0d1016", bg2: "#12161f", panel: "#161b25", panel2: "#1b2230", code: "#0f131b",
    bd: "#2a3342", bd2: "#39465c", ink: "#d8dee8", muted: "#7f8a9c",
    cyan: "#38d6ff", orange: "#ff8f2e", green: "#5fd68a", radius: "3px",
  },
  light: {
    bg: "#e8ecf3", bg2: "#e1e6ef", panel: "#f7f9fb", panel2: "#f0f4f9", code: "#e3e8f0",
    bd: "#ccd4e0", bd2: "#98a4b8", ink: "#1c2330", muted: "#586578",
    cyan: "#0a7489", orange: "#a94f08", green: "#0e5b33", radius: "3px",
  },
  dsh: {
    bg: "#151517", bg2: "#1b1b1c", panel: "#1b1b1c", panel2: "#232324", code: "#151517",
    bd: "#2a2a2d", bd2: "#3a3a3e", ink: "#ebedf2", muted: "#818590",
    cyan: "#5686fe", orange: "#ff8f2e", green: "#5fd68a", radius: "3px",
  },
  endfield: {
    bg: "#101010", bg2: "#141414", panel: "#1b1b1b", panel2: "#222222", code: "#141414",
    bd: "#3b3b3b", bd2: "#565656", ink: "#e9e7e4", muted: "#9a9992",
    cyan: "#e2dfd2", orange: "#fffa00", green: "#b6d94a", radius: "0px",
  },
};

const THEME_GROUPS = [
  { skin: "skeuo", label: "新拟真风格" },
  { skin: "glass", label: "液态玻璃风格" },
  { skin: "ink", label: "东方纸墨风格" },
  { skin: "brutal", label: "包豪斯粗野风格" },
  { skin: "prism", label: "实验前卫风格" },
  { skin: "ef", label: "工业 HUD 风格" },
];

let _themePopEscBound = null;
let _themePopResizeBound = null;

function _themeSwatchesOf(key) {
  const t = (typeof THEMES !== "undefined" && THEMES[key]) || null;
  if (!t) return [];
  return Array.isArray(t.swatches) && t.swatches.length
    ? t.swatches
    : [t.windowBg, t.cyan, t.orange].filter(Boolean);
}

function _positionThemePanel(pan) {
  if (!pan) return;
  const btn = document.getElementById("btnTheme");
  const vw = window.innerWidth || 1280;
  const vh = window.innerHeight || 800;
  const pw = pan.offsetWidth || 268;
  const rect = btn && btn.getBoundingClientRect ? btn.getBoundingClientRect() : null;
  if (rect && rect.width > 0) {
    const left = Math.max(10, Math.min(vw - pw - 10, rect.right - pw));
    const top = Math.max(8, Math.min(vh - 120, rect.bottom + 8));
    pan.style.left = left + "px";
    pan.style.top = top + "px";
    pan.style.maxHeight = Math.max(220, vh - top - 16) + "px";
  } else {
    pan.style.left = Math.max(10, vw - pw - 16) + "px";
    pan.style.top = "52px";
    pan.style.maxHeight = Math.max(220, vh - 68) + "px";
  }
}

function _ensureThemePreviewCard() {
  let card = document.getElementById("themePreviewCard");
  if (card) return card;
  card = document.createElement("div");
  card.id = "themePreviewCard";
  card.className = "theme-preview-card";
  card.setAttribute("aria-hidden", "true");
  card.innerHTML =
    '<div class="tpv-stage">' +
      '<div class="tpv-top">' +
        '<span class="tpv-dots"><i></i><i></i><i></i></span>' +
        '<span class="tpv-tab active"></span>' +
        '<span class="tpv-tab"></span>' +
        '<span class="tpv-cta"></span>' +
      "</div>" +
      '<div class="tpv-main">' +
        '<div class="tpv-canvas">' +
          '<svg class="tpv-wire" viewBox="0 0 180 100" preserveAspectRatio="none">' +
            '<path d="M 68 32 C 92 32, 90 66, 112 66" fill="none" stroke="var(--pv-cyan)" stroke-width="2"/>' +
          "</svg>" +
          '<div class="tpv-node n1">' +
            '<div class="tpv-node-h"><i></i><span></span></div>' +
            '<div class="tpv-node-b"><b></b><b class="s"></b></div>' +
          "</div>" +
          '<div class="tpv-node n2">' +
            '<div class="tpv-node-h ok"><i></i><span></span></div>' +
            '<div class="tpv-node-b"><b></b><b class="s"></b></div>' +
          "</div>" +
        "</div>" +
        '<div class="tpv-side">' +
          '<div class="tpv-side-box hi"></div>' +
          '<div class="tpv-side-box"></div>' +
          '<div class="tpv-side-line"></div>' +
          '<div class="tpv-side-line s"></div>' +
        "</div>" +
      "</div>" +
    "</div>" +
    '<div class="tpv-foot">' +
      '<div class="tpv-foot-l">' +
        '<span class="tpv-title"></span>' +
        '<span class="tpv-badge"></span>' +
      "</div>" +
      '<span class="tpv-swatches"></span>' +
    "</div>";
  document.body.appendChild(card);
  return card;
}

function _hideThemePreview() {
  const card = document.getElementById("themePreviewCard");
  if (card) card.classList.remove("on");
}

function _showThemePreview(key, itemEl) {
  const pan = document.getElementById("themePickerPop");
  if (!pan || !pan.classList.contains("on")) return;
  const meta = (typeof THEMES !== "undefined" && THEMES[key]) || null;
  if (!meta) return;
  const tok = THEME_PREVIEW_TOKENS[key] || THEME_PREVIEW_TOKENS["skeuo-dark"];
  const card = _ensureThemePreviewCard();
  card.setAttribute("data-preview-skin", meta.skin || "ef");
  card.setAttribute("data-preview-theme", key);
  const st = card.style;
  st.setProperty("--pv-bg", tok.bg);
  st.setProperty("--pv-bg2", tok.bg2);
  st.setProperty("--pv-panel", tok.panel);
  st.setProperty("--pv-panel2", tok.panel2);
  st.setProperty("--pv-code", tok.code);
  st.setProperty("--pv-bd", tok.bd);
  st.setProperty("--pv-bd2", tok.bd2);
  st.setProperty("--pv-ink", tok.ink);
  st.setProperty("--pv-muted", tok.muted);
  st.setProperty("--pv-cyan", tok.cyan);
  st.setProperty("--pv-orange", tok.orange);
  st.setProperty("--pv-green", tok.green);
  st.setProperty("--pv-radius", tok.radius);

  const titleEl = card.querySelector(".tpv-title");
  if (titleEl) titleEl.textContent = I18n.t(meta.name);
  const badgeEl = card.querySelector(".tpv-badge");
  if (badgeEl) {
    const isLight = meta.mode === "light";
    badgeEl.textContent = isLight ? I18n.t("亮色") : I18n.t("暗色");
    badgeEl.classList.toggle("light", isLight);
  }
  const swEl = card.querySelector(".tpv-swatches");
  if (swEl) {
    swEl.innerHTML = "";
    for (const hex of _themeSwatchesOf(key)) {
      const dot = document.createElement("i");
      dot.className = "tp-dot";
      dot.style.background = hex;
      swEl.appendChild(dot);
    }
  }

  card.classList.add("on");
  const panRect = pan.getBoundingClientRect();
  const itemRect = itemEl && itemEl.getBoundingClientRect ? itemEl.getBoundingClientRect() : panRect;
  const cw = card.offsetWidth || 292;
  const ch = card.offsetHeight || 204;
  const vw = window.innerWidth || 1280;
  const vh = window.innerHeight || 800;
  let left = panRect.left - cw - 10;
  if (left < 12) left = Math.min(vw - cw - 12, panRect.right + 10);
  if (left < 12) left = 12;
  const idealTop = itemRect.top - Math.round(ch * 0.28);
  const top = Math.max(8, Math.min(vh - ch - 8, idealTop));
  card.style.left = left + "px";
  card.style.top = top + "px";
}

function closeThemePanel() {
  const pan = document.getElementById("themePickerPop");
  if (pan) pan.classList.remove("on");
  const btn = document.getElementById("btnTheme");
  if (btn) btn.classList.remove("on");
  _hideThemePreview();
  if (_themePopEscBound) {
    window.removeEventListener("keydown", _themePopEscBound);
    _themePopEscBound = null;
  }
  if (_themePopResizeBound) {
    window.removeEventListener("resize", _themePopResizeBound);
    _themePopResizeBound = null;
  }
}

function openThemePanel() {
  let pan = document.getElementById("themePickerPop");
  if (!pan) {
    pan = document.createElement("div");
    pan.id = "themePickerPop";
    pan.className = "theme-picker-pop";
    pan.setAttribute("role", "dialog");
    pan.setAttribute("aria-label", I18n.t("主题"));
    document.body.appendChild(pan);
  }
  const curKey = S && S.config && THEMES[S.config.theme] ? S.config.theme : "skeuo-dark";
  pan.innerHTML = "";

  const head = document.createElement("div");
  head.className = "tp-head";
  const headText = document.createElement("div");
  headText.className = "tp-head-text";
  const title = document.createElement("b");
  title.textContent = I18n.t("主题");
  const sub = document.createElement("span");
  sub.className = "tp-sub";
  sub.textContent = I18n.t("悬停预览 · 点击立即切换");
  headText.appendChild(title);
  headText.appendChild(sub);
  const xBtn = document.createElement("button");
  xBtn.type = "button";
  xBtn.className = "tp-close";
  xBtn.setAttribute("aria-label", I18n.t("关闭"));
  xBtn.innerHTML =
    '<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><path fill="currentColor" d="M6.4 5.3 12 10.9l5.6-5.6 1.1 1.1L13.1 12l5.6 5.6-1.1 1.1L12 13.1l-5.6 5.6-1.1-1.1L10.9 12 5.3 6.4z"/></svg>';
  xBtn.onclick = closeThemePanel;
  head.appendChild(headText);
  head.appendChild(xBtn);
  pan.appendChild(head);

  const list = document.createElement("div");
  list.className = "tp-list";
  const entries = Object.entries(THEMES);
  const itemBtns = [];
  const syncActive = (activeKey) => {
    for (const pair of itemBtns) {
      const on = pair.key === activeKey;
      pair.el.classList.toggle("active", on);
      pair.el.setAttribute("aria-pressed", on ? "true" : "false");
    }
  };

  for (const g of THEME_GROUPS) {
    const items = entries.filter(([, t]) => ((t && t.skin) || "ef") === g.skin);
    if (!items.length) continue;
    const grp = document.createElement("div");
    grp.className = "tp-group";
    const gt = document.createElement("div");
    gt.className = "tp-group-title";
    gt.textContent = I18n.t(g.label);
    grp.appendChild(gt);
    for (const [k, t] of items) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "tp-item" + (k === curKey ? " active" : "");
      b.dataset.themeKey = k;
      b.setAttribute("aria-pressed", k === curKey ? "true" : "false");
      const sw = document.createElement("span");
      sw.className = "tp-swatches";
      for (const hex of _themeSwatchesOf(k)) {
        const dot = document.createElement("i");
        dot.className = "tp-dot";
        dot.style.background = hex;
        sw.appendChild(dot);
      }
      const nm = document.createElement("span");
      nm.className = "tp-name";
      nm.textContent = I18n.t(t.name);
      const ck = document.createElement("span");
      ck.className = "tp-check";
      ck.setAttribute("aria-hidden", "true");
      ck.textContent = "✓";
      b.appendChild(sw);
      b.appendChild(nm);
      b.appendChild(ck);
      b.addEventListener("mouseenter", () => _showThemePreview(k, b));
      b.addEventListener("focus", () => _showThemePreview(k, b));
      b.addEventListener("click", () => {
        if (typeof applyTheme === "function") applyTheme(k);
        syncActive(k);
        _showThemePreview(k, b);
      });
      itemBtns.push({ key: k, el: b });
      grp.appendChild(b);
    }
    list.appendChild(grp);
  }
  list.addEventListener("mouseleave", _hideThemePreview);
  pan.appendChild(list);

  pan.classList.add("on");
  const btn = document.getElementById("btnTheme");
  if (btn) btn.classList.add("on");
  _positionThemePanel(pan);

  if (!_themePopEscBound) {
    _themePopEscBound = (ev) => {
      if (ev.key === "Escape") closeThemePanel();
    };
    window.addEventListener("keydown", _themePopEscBound);
  }
  if (!_themePopResizeBound) {
    _themePopResizeBound = () => {
      const p = document.getElementById("themePickerPop");
      if (p && p.classList.contains("on")) _positionThemePanel(p);
    };
    window.addEventListener("resize", _themePopResizeBound);
  }
}

function toggleThemePanel() {
  const pan = document.getElementById("themePickerPop");
  if (pan && pan.classList.contains("on")) closeThemePanel();
  else openThemePanel();
}

window.openThemePanel = openThemePanel;
window.closeThemePanel = closeThemePanel;
window.toggleThemePanel = toggleThemePanel;

