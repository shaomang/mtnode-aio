"use strict";
/* ============ 启动 ============ */

/* 顶栏「数据不落应用文件夹」警示的命中缓存（声明放最前：本文件后面挂出去的
   window.checkAppDirWarn 可能被更早的装载层在 evaluate 期调一次，那时若还停在 TDZ 就会炸）。
   真源仍是主进程 app:dataAudit，这里只存最近一次结论，供绘制与切语言复用。 */
let appDirHits = [];

/* Chromium 自带的「ResizeObserver loop completed with undelivered notifications.」：
   回调里改了被观察盒子的尺寸 ⇒ 同一帧又排了新通知，浏览器把这条当成 window error 抛出来。
   它不是本应用的异常，也没有可修的地方（窗口缩放 / 面板展开一次能连抛十几条），
   所以只留一行控制台告警（每会话一次），不弹红 toast、不写崩溃日志 ——
   否则用户看到的就是一串「渲染错误：ResizeObserver loop…」。 */
const RENDERER_BENIGN_ERR =
  /ResizeObserver loop (?:completed with undelivered notifications|limit exceeded)/i;
let rendererBenignErrLogged = false;
function isRendererBenignError(text) {
  return RENDERER_BENIGN_ERR.test(String(text || ""));
}
function noteRendererBenignError(text) {
  if (rendererBenignErrLogged) return;
  rendererBenignErrLogged = true;
  console.warn("renderer benign (ignored):", String(text || ""));
}

/* 渲染层错误自诊断：toast + 写入主进程诊断日志，便于导出提交 */
window.addEventListener("error", (ev) => {
  const msg =
    (ev.message || "") +
    (ev.filename
      ? " @ " + ev.filename.split(/[\\/]/).pop() + ":" + ev.lineno
      : "");
  if (isRendererBenignError(ev.message || msg)) {
    noteRendererBenignError(ev.message || msg);
    return;
  }
  try {
    toast(I18n.t("渲染错误：") + msg.slice(0, 200), "err");
  } catch {}
  console.error("renderer uncaught:", ev.error || msg);
  try {
    if (window.api && window.api.crashLogRenderer) {
      window.api.crashLogRenderer({
        kind: "renderer-error",
        message: ev.message || String(ev.error || msg),
        stack: ev.error && ev.error.stack ? ev.error.stack : "",
        source: ev.filename
          ? String(ev.filename) + ":" + ev.lineno + ":" + ev.colno
          : "",
      });
    }
  } catch {}
});
window.addEventListener("unhandledrejection", (ev) => {
  const r = ev.reason;
  const msg = r && r.message ? r.message : String(r);
  if (isRendererBenignError(msg)) {
    noteRendererBenignError(msg);
    return;
  }
  try {
    toast(I18n.t("未处理异常：") + msg.slice(0, 200), "err");
  } catch {}
  console.error("renderer unhandledRejection:", r);
  try {
    if (window.api && window.api.crashLogRenderer) {
      window.api.crashLogRenderer({
        kind: "renderer-unhandledRejection",
        message: msg,
        stack: r && r.stack ? r.stack : "",
      });
    }
  } catch {}
});

/* 保证默认服务商存在（DeepSeek 文本 / GPT Image 2 图像）。
   播种口径：列表非空时**只补缺失的官方 DeepSeek**（全新安装里它确实是默认提供商，
   而插件卡可能先落盘让列表非空），不补回被删的其它默认项、不改写已有项的模型列表、
   不强制重排、也不剔除无 Key 的 stability/mj —— 否则设置里删除/编辑/排序都会在重启
   或再次打开设置时被改回去（gpt-image 删不掉、配置一改就还原的根因）。 */
/* 新安装（或用户清空了整份服务商列表）时的默认清单：flash（V4.1-Flash，原生
   多模态、能直接吃图）+ pro 两个模型（vision-exp 已下线、不再进清单）。 */
const DEEPSEEK_DEFAULT_MODELS = ["deepseek-flash", "deepseek-v4-pro"];

function isOfficialDeepseekProv(p) {
  if (!p || typeof p !== "object") return false;
  if (String(p.id || "") === "deepseek") return true;
  try {
    return new URL(String(p.baseUrl || "")).hostname
      .toLowerCase()
      .includes("deepseek");
  } catch {
    return false;
  }
}

function ensureDefaultProviders() {
  const provs = Array.isArray(S.config.providers)
    ? S.config.providers.slice()
    : [];
  const removed = new Set(
    (Array.isArray(S.config.removedProviders)
      ? S.config.removedProviders
      : []
    ).map(String),
  );
  if (provs.length) {
    /* 已有服务商：顺序 / 模型 / Key 一律按用户那份原样保留。
       只补一件事 —— 全新安装时插件先落盘的卡（mtnode 中转、llama.cpp）会让列表
       非空，旧口径在这里直接 return，官方 DeepSeek 就永远不播种（用户只看到那两张卡）。
       所以「官方 DeepSeek 缺失且没被用户删过」时补到首位，其它条目一条不动。 */
    if (
      !removed.has("deepseek") &&
      !provs.some((p) => isOfficialDeepseekProv(p))
    ) {
      provs.unshift({
        id: "deepseek",
        name: "DeepSeek",
        type: "text_openai",
        baseUrl: "https://api.deepseek.com",
        apiKey: "",
        models: DEEPSEEK_DEFAULT_MODELS.slice(),
      });
    }
    S.config.providers = provs;
    return;
  }
  if (!removed.has("deepseek")) {
    provs.unshift({
      id: "deepseek",
      name: "DeepSeek",
      type: "text_openai",
      baseUrl: "https://api.deepseek.com",
      apiKey: "",
      models: DEEPSEEK_DEFAULT_MODELS.slice(),
    });
  }
  if (!removed.has("gpt_image_2")) {
    provs.push({
      id: "gpt_image_2",
      name: "GPT Image 2",
      type: "image_openai",
      baseUrl: "",
      apiKey: "",
      models: ["gpt-image-2-vip"],
    });
  }
  /* 仅播种这一次把默认项排到同类型首位（此后顺序完全由用户控制） */
  const text = provs.filter((p) => p && p.type === "text_openai");
  const img = provs.filter(
    (p) => p && p.type && p.type.startsWith("image_"),
  );
  const rest = provs.filter(
    (p) =>
      !p ||
      (p.type !== "text_openai" &&
        !(p.type && p.type.startsWith("image_"))),
  );
  text.sort((a, b) => (a.id === "deepseek" ? -1 : b.id === "deepseek" ? 1 : 0));
  img.sort((a, b) =>
    a.id === "gpt_image_2" ? -1 : b.id === "gpt_image_2" ? 1 : 0,
  );
  S.config.providers = text.concat(img, rest);
}

/* 顶栏 Logo 副标题（#logoSub）：
   这一行是「<dsh 官方 logo> DeepSeek Harness Empowered」——之前那个 🐋 只是 emoji 顶替，
   现改为 **dsh 官方 logo**：路径原样取自 dsh 官方前端包自带的 favicon
   （dsh/gateway/node_modules/@deepseek-ai/dsh-web-frontend/dist/favicon.svg，50×50、
   `<title>DeepSeek Harness</title>` 的那个文件），填色用 dsh 官方品牌蓝 #4D6BFE。
   内联 SVG、不引外部图片：打包白名单与缺图都不会把这枚 logo 弄丢（同 renderer/
   app-whalecoin.js 里官方 logo 内联 path 的做法）。**不要改回 emoji、也不要用自绘的鱼剪影。**
   早前这一行还带过版本号与四条操作提示，已按要求删除（版本号在状态栏右下角 #authorLink）。 */
const DSH_LOGO_PATH =
  "M48.8354 10.0479C48.3232 9.79199 48.1025 10.2798 47.8032 10.5278C47.7007 10.6079 47.6143 10.7119 47.5273 10.8076C46.7793 11.624 45.9048 12.1597 44.7622 12.0957C43.0923 12 41.666 12.5356 40.4058 13.8398C40.1377 12.2319 39.2476 11.272 37.8926 10.6558C37.1836 10.3359 36.4668 10.0156 35.9702 9.31982C35.6235 8.82373 35.5293 8.27197 35.356 7.72754C35.2456 7.3999 35.1353 7.06396 34.7651 7.00781C34.3633 6.94385 34.2056 7.2876 34.0479 7.57568C33.418 8.75195 33.1733 10.0479 33.1973 11.3599C33.2524 14.312 34.4736 16.6641 36.8999 18.3359C37.1758 18.5278 37.2466 18.7197 37.1597 19C36.9946 19.5757 36.7974 20.1357 36.624 20.7119C36.5137 21.0801 36.3486 21.1597 35.9624 21C34.6309 20.4321 33.481 19.5918 32.4644 18.5757C30.7393 16.8721 29.1792 14.9917 27.2334 13.52C26.7764 13.1758 26.3193 12.856 25.8467 12.5518C23.8618 10.584 26.1069 8.96777 26.627 8.77588C27.1704 8.57568 26.8159 7.8877 25.0591 7.896C23.3022 7.90381 21.6953 8.50391 19.647 9.30371C19.3477 9.42383 19.0322 9.51172 18.7095 9.58398C16.8501 9.22363 14.9199 9.14355 12.9033 9.37598C9.10596 9.80762 6.07275 11.6396 3.84326 14.7681C1.16455 18.5278 0.53418 22.7998 1.30664 27.2559C2.11768 31.9521 4.46582 35.8398 8.07373 38.8799C11.8159 42.0322 16.1255 43.5762 21.041 43.2803C24.0269 43.104 27.3516 42.6963 31.1016 39.4561C32.0469 39.936 33.0396 40.1279 34.686 40.272C35.9546 40.3921 37.1758 40.208 38.1211 40.0078C39.6021 39.688 39.4995 38.2881 38.9639 38.0322C34.623 35.9678 35.5762 36.8081 34.71 36.1279C36.9155 33.4639 40.2402 30.6958 41.54 21.728C41.6426 21.0161 41.5557 20.5679 41.54 19.9917C41.5322 19.6396 41.6108 19.5039 42.0049 19.4639C43.0923 19.3359 44.1479 19.0317 45.1167 18.4878C47.9292 16.9199 49.064 14.3438 49.3315 11.2559C49.3711 10.7837 49.3237 10.2959 48.8354 10.0479ZM24.3262 37.8398C20.1196 34.4639 18.0791 33.3521 17.2358 33.3999C16.4482 33.4482 16.5898 34.3682 16.7632 34.9678C16.9443 35.5601 17.1812 35.9683 17.5117 36.4878C17.7402 36.832 17.8979 37.3442 17.2832 37.728C15.9282 38.584 13.5728 37.4399 13.4624 37.3838C10.7207 35.7358 8.42822 33.5601 6.81348 30.584C5.25342 27.7197 4.34766 24.6479 4.19775 21.3677C4.1582 20.5757 4.38672 20.2959 5.15869 20.1519C6.17529 19.96 7.22314 19.9199 8.23926 20.0718C12.5327 20.7119 16.1885 22.6719 19.2529 25.7759C21.002 27.5439 22.3252 29.6558 23.6885 31.7202C25.1377 33.9121 26.6978 36 28.6831 37.7119C29.3843 38.312 29.9434 38.7681 30.479 39.104C28.8643 39.2881 26.1699 39.3281 24.3262 37.8398ZM26.3433 24.6001C26.3433 24.248 26.6191 23.9678 26.9658 23.9678C27.0444 23.9678 27.1152 23.9839 27.1782 24.0078C27.2651 24.04 27.3438 24.0879 27.4067 24.1602C27.5171 24.272 27.5801 24.4321 27.5801 24.6001C27.5801 24.9521 27.3042 25.2319 26.9575 25.2319C26.6108 25.2319 26.3433 24.9521 26.3433 24.6001ZM32.6064 27.8799C32.2046 28.0479 31.8027 28.1919 31.4165 28.208C30.8179 28.2397 30.1641 27.9922 29.8096 27.688C29.2583 27.2158 28.8643 26.9521 28.6987 26.1279C28.6279 25.7759 28.6675 25.2319 28.7305 24.9199C28.8721 24.248 28.7144 23.8159 28.2495 23.4238C27.8716 23.104 27.3911 23.0161 26.8633 23.0161C26.666 23.0161 26.4849 22.9277 26.3511 22.856C26.1304 22.7441 25.9492 22.4639 26.1226 22.1201C26.1777 22.0078 26.4458 21.7358 26.5088 21.688C27.2256 21.272 28.0527 21.4077 28.8169 21.7197C29.5259 22.0161 30.0615 22.5601 30.834 23.3281C31.6216 24.2559 31.7632 24.5117 32.2124 25.208C32.5669 25.752 32.8901 26.312 33.1104 26.9521C33.2446 27.3521 33.0713 27.6802 32.6064 27.8799Z";

function applyLogoSub() {
  const sub = $("#logoSub");
  if (!sub) return;
  /* 不加 hover 提示：这行的可见文字就是全部信息，再挂一条同名 title 只是重复（同
     test/smoke-hint-cleanup.js 的「提示 ≡ 标签」口径）。
     尺寸与基线对齐全在 css/layout.css 的 `.logo-sub .whale-tag .dsh-mark`，这里只出图形。 */
  sub.innerHTML =
    '<span class="whale-tag">' +
    '<svg class="dsh-mark" viewBox="0 0 50 50" focusable="false" aria-hidden="true">' +
    '<path d="' +
    DSH_LOGO_PATH +
    '" fill="#4D6BFE"/></svg>' +
    " DeepSeek Harness Empowered</span>";
  sub.removeAttribute("title");
}

/* 状态栏右下角版本号（本轮需求）：原来显示作者 @ms2308，改为显示版本号（如 v1.5.4）。
   点击行为不变 —— 仍是 app-settings.js 的 openAuthorPopup（作者详情窗内容一字未改，
   里面本来就有 @ms2308 与版本号）。版本号只从 S.appVersion 取（主进程 app:version，
   唯一真源是根目录 version 文件），这里绝不写死。
   悬停提示走 index.html 的 data-i18n-title="应用详情"（切语言由 applyDom 覆盖）；
   aria-label 带上版本号，避免与 title 逐字重复。 */
function applyAuthorVersion() {
  const el = $("#authorLink");
  if (!el) return;
  const ver = String(S.appVersion || "").trim();
  el.textContent = ver ? "v" + ver : "";
  el.setAttribute("aria-label", I18n.t("应用详情") + (ver ? " v" + ver : ""));
  /* 切语言时 I18n.applyDom 会把 title 重置成「应用详情」：蓝高亮态的提示在这里补回来 */
  paintAuthorUpdate();
}

/* 会话左栏「DeepSeek Harness」后面那枚 dsh 内核版本（本次需求）：
   值来自主进程 app:version 的 dsh 字段（= 网关树里 @deepseek-ai/dsh 的 manifest 版本，
   见 dsh/main-dsh.js 的 dshKernelVersion）。拿不到 / 空串 → 整枚标签 hidden 不占位，
   绝不自己编一个版本号，也不把「未知」写进界面。 */
function applyAgentDshVersion(v) {
  const el = $("#agentDshVer");
  if (!el) return;
  const ver = String(v || "").trim();
  el.textContent = ver;
  el.hidden = !ver;
  if (ver) el.title = I18n.t("dsh 内核版本") + " " + ver;
}

/* ── 顶栏「数据不落应用文件夹」红色警示（#logoWarn / .logo-warn）──────────────
   口径：AGENTS.md「数据不落应用文件夹」——数据目录、事实库、素材库、save / 日志等一切用户
   数据只允许写 %APPDATA% 或用户选定的项目文件夹；落在应用文件夹（app.getAppPath() / exe
   同目录）内的东西，升级或卸载会带走或覆盖。
   判定只有一处真源：主进程 app:dataAudit（main.js）——它复用启动体检的 appDirDataCandidates()
   与 isInsideAppDir()，但**不弹窗、不写日志**，可反复调用。渲染层不自己拼应用目录、也不自己
   抄候选清单，避免与主进程口径跑偏。
   **只在真的查到命中时才显示**（没命中、拿不到结果都静默隐藏，绝不误报）。 */
async function refreshAppDirAudit() {
  try {
    const api = window.api || {};
    if (typeof api.appDataAudit !== "function") {
      appDirHits = [];
      return [];
    }
    const r = await api.appDataAudit();
    if (!r || !r.ok || !Array.isArray(r.hits) || !r.hits.length) {
      appDirHits = [];
      return [];
    }
    appDirHits = r.hits
      .map((h) => ({
        label: String((h && h.label) || "").trim(),
        path: String((h && h.path) || "").trim(),
      }))
      .filter((h) => h.label || h.path);
    return appDirHits;
  } catch (_) {
    appDirHits = [];
    return [];
  }
}

/* 按当前命中重画红字与 tooltip（文案一律现算，切语言时由 applyLocale 再调一次） */
function paintAppDirWarn() {
  const el = $("#logoWarn");
  if (!el) return;
  const txt = $("#logoWarnTxt");
  const hits = Array.isArray(appDirHits) ? appDirHits : [];
  if (!hits.length) {
    el.hidden = true;
    el.setAttribute("aria-hidden", "true");
    el.tabIndex = -1;
    el.removeAttribute("data-tip");
    el.removeAttribute("title");
    if (txt) txt.textContent = "";
    return;
  }
  const base = I18n.t("请勿将文件保存在应用文件夹内，升级或卸载会丢失");
  if (txt) txt.textContent = base;
  const show = hits.slice(0, 5);
  const more =
    hits.length > show.length
      ? "\n" + I18n.t("等 {n} 处").replace("{n}", String(hits.length))
      : "";
  const tip =
    base +
    "\n" +
    I18n.t(
      "应用文件夹 = 应用安装目录（app.getAppPath() 与 exe 同目录）：升级或卸载会覆盖 / 带走里面的文件。",
    ) +
    "\n" +
    I18n.t("用户数据请放在数据目录（默认 %APPDATA%\\pipeline-console）或自己的项目文件夹里。") +
    "\n" +
    I18n.t("当前检测到这些数据落在应用文件夹内：") +
    "\n" +
    show.map((h) => "· " + (h.label || "") + (h.path ? " → " + h.path : "")).join("\n") +
    more +
    "\n" +
    I18n.t("点击此处打开设置 · 配置数据目录");
  el.setAttribute("data-tip", tip);
  el.setAttribute("title", tip);
  el.setAttribute("aria-label", base);
  el.tabIndex = 0;
  el.hidden = false;
  el.setAttribute("aria-hidden", "false");
}

/* 打开设置并滚到「配置数据目录」小节（app-settings.js 里那一段的 id 见该文件） */
function openDataDirSettings() {
  try {
    if (typeof openSettings === "function") openSettings({ section: "data" });
    else if (typeof toast === "function") toast(I18n.t("设置尚未就绪，请稍后重试"), "warn");
  } catch (_) {}
}

/* 红字点击：数据文件夹位置就在设置里那一段改 */
function bindAppDirWarnClick() {
  const el = $("#logoWarn");
  if (!el || el.dataset.bound === "1") return;
  el.dataset.bound = "1";
  el.onclick = () => openDataDirSettings();
}

/* 体检一次并重画（启动、改数据目录 / 素材库根目录后、切语言时调用） */
async function checkAppDirWarn() {
  await refreshAppDirAudit();
  paintAppDirWarn();
}

/* 供 app-settings.js / app-assets.js 在路径变更后调用：重查并重画，失败静默 */
window.checkAppDirWarn = checkAppDirWarn;

function paintLangBtn() {
  const btn = $("#btnLang");
  const badge = $("#btnLangBadge");
  if (!btn) return;
  const loc = I18n.getLocale ? I18n.getLocale() : "zh";
  const en = loc === "en";
  if (badge) badge.textContent = en ? "EN" : "中";
  const tip =
    (en ? I18n.t("切换为中文") : I18n.t("切换为英文")) +
    "\n" +
    I18n.t("智能会话与节点的回复语言会跟随此设置");
  btn.title = tip;
  btn.setAttribute("aria-label", tip);
  btn.classList.toggle("is-en", en);
}

/* ── 内置版本更新：有新版本时顶栏高光「更新」+ 右下角版本号蓝色高亮 ── */
let _updateOff = null;
let _updateInfo = null;
/* Microsoft Store（MSIX）版：主进程已整条禁用内部更新，这里记住后强制隐藏入口，
   连 available 事件也不点亮按钮 —— 避免留下一个「点了没反应」的更新入口。
   商店包不再完全静默：主进程只读比对更新源版本号（updater.js 的 probeStoreLatestVersion），
   「商店里可能有新版」只体现为右下角版本号蓝色高亮 + 应用详情弹窗里的提示与商店按钮。 */
let _updateStore = false;
/* 最近一次更新状态：顶栏按钮、右下角版本号高亮、应用详情弹窗（app-settings.js）共用这一份。
   available 含商店版的 storeUpdateAvailable；latestVersion 是线上（更新源）版本号。
   readyToRestart = 包已下好 / 已装好，正等用户点「重启并更新」；
   staging / staged 是后台静默安装那两档（下载中 → 后台安装 → 已装好待重启）。 */
let _updateState = {
  store: false,
  available: false,
  readyToRestart: false,
  downloading: false,
  staging: false,
  staged: false,
  version: "",
  latestVersion: "",
};
/* 安装相位文案分档（主进程 statusPayload / 事件的 installWizard）：
   false = 默认档：**静默安装**（不弹安装向导，也看不到任何窗口），装完自动重新打开 → 文案说「静默安装」；
   true  = 只有排障时（MTNODE_UPDATE_SILENT_INSTALL=0）才会出现的可见向导档 → 文案说「看安装窗口」。
   主进程不会自己重启：装完的提醒只说「点「重启并更新」」，一个字都不承诺自动重启。 */
let _installWizard = true;
function noteInstallWizard(src) {
  if (src && typeof src.installWizard === "boolean") _installWizard = src.installWizard;
  return _installWizard;
}
function ubReadySub() {
  return I18n.t("更新已下载完毕，点「重启并更新」即可直接安装并重开（不会自动打断工作）");
}
/** install 相位的副行文案：向导档 / 静默档各一句 */
function ubInstallSub() {
  return _installWizard
    ? I18n.t("正在启动安装程序：安装窗口里显示进度，装完应用会自动重新打开")
    : I18n.t("更新包已就绪，正在静默安装；应用会自动重新打开");
}
function ubStageSub() {
  return ubReadySub();
}
/* 设置页（app-settings.js 的手动更新）与这里共用同一份判断，文案口径不许分叉 */
window.isUpdateInstallWizard = () => _installWizard;

/* 右下角版本号高亮（本轮需求）：有新版 / 下载中 / 已下载待安装都算「有事要你做」→ 蓝色。
   商店版的「有新版」来自 statusPayload.storeUpdateAvailable（只读比对，不下载不安装），
   所以商店包同样会亮，只是点开看到的是「去商店更新」而不是下载按钮。 */
function paintAuthorUpdate() {
  const el = $("#authorLink");
  if (!el) return;
  const s = _updateState || {};
  const hot = !!(s.available || s.readyToRestart || s.downloading);
  el.classList.toggle("has-update", hot);
  const base = I18n.t("应用详情");
  if (!hot) {
    el.setAttribute("title", base);
    return;
  }
  const ver = s.latestVersion || s.version || "";
  /* 悬停文案也跟相位走（右下角版本号几种蓝法：下载中 / 后台静默安装 / 装好待重启） */
  const tip =
    s.readyToRestart
      ? I18n.t("更新已下载完毕，点「重启并更新」直接安装") + " · " + base
      : s.downloading
        ? I18n.t("正在下载更新…") + " · " + base
        : (ver ? I18n.t("发现新版本 v") + ver : I18n.t("发现新版本")) + " · " + base;
  el.setAttribute("title", tip);
  el.setAttribute("aria-label", tip);
}

function paintUpdateBtn(st) {
  const btn = $("#btnUpdate");
  const bar = $(".topbar");
  if (!btn) return;
  if (st && st.store) _updateStore = true;
  if (st) noteInstallWizard(st);
  if (st) {
    _updateState = {
      store: !!_updateStore,
      available: !!(
        st.available ||
        st.storeUpdateAvailable ||
        st.readyToRestart ||
        st.staging ||
        st.staged
      ),
      readyToRestart: !!st.readyToRestart,
      downloading: !!st.downloading,
      /* 旁路预装两档：后台准备 / 已就绪待重启 */
      staging: !!st.staging,
      staged: !!st.staged,
      version: st.version || (_updateInfo && _updateInfo.version) || "",
      latestVersion:
        st.latestVersion || st.version || (_updateInfo && _updateInfo.version) || "",
    };
  }
  paintAuthorUpdate();
  if (_updateStore) {
    btn.hidden = true;
    btn.setAttribute("aria-hidden", "true");
    btn.classList.remove("show", "busy", "ready");
    if (bar) bar.classList.remove("has-update");
    return;
  }
  const staged = !!(st && st.staged);
  const staging = !!(st && st.staging && !staged);
  const ready = !!(st && st.readyToRestart);
  const busy = !!(st && st.downloading);
  const avail = !!(
    st &&
    (st.available || st.readyToRestart || st.staging || st.staged) &&
    (st.version || st.stageVersion || st.readyToRestart || st.staged)
  );
  const txt = btn.querySelector(".btn-update-txt");
  if (avail || ready) {
    btn.hidden = false;
    btn.setAttribute("aria-hidden", "false");
    btn.classList.add("show");
    if (bar) bar.classList.add("has-update");
    const ver =
      st.version || st.stageVersion || (_updateInfo && _updateInfo.version) || "";
    /* 四档：已装好待重启（等用户点「重启并更新」）→ 后台静默安装中 → 下载中 → 只有新版可下。
       顶点是「下一步要你点」：只差重启时说「点「重启并更新」即刻生效，不会自己重启」；
       后台装 / 下载这两档说清「装好会提示你重启，现在不用退出」。 */
    if (ready && !busy) {
      btn.title = _installWizard
        ? I18n.t("已下载，点「重启并更新」直接启动安装程序（自动跳页仅显示进度，装完自动重新打开）")
        : I18n.t("已下载，点「重启并更新」安装并重开");
      if (txt) txt.textContent = I18n.t("重启并更新");
      btn.classList.remove("busy");
      btn.classList.add("ready");
    } else {
      btn.title = busy
        ? I18n.t("正在下载更新…")
        : I18n.t("发现新版本 v") + ver + I18n.t("：点击下载更新包，下载完成后点「重启并更新」直接安装");
      if (txt)
        txt.textContent = busy
          ? I18n.t("下载中")
          : I18n.t("更新");
      btn.classList.toggle("busy", busy);
      btn.classList.remove("ready");
    }
  } else {
    btn.hidden = true;
    btn.setAttribute("aria-hidden", "true");
    btn.classList.remove("show", "busy", "ready");
    if (bar) bar.classList.remove("has-update");
  }
}
/* ── 版本更新进度条（右下角 #updateBanner）─────────────────────────────────
   主进程自己会把更新走完：发现新版本 → 自动下载 → 后台静默安装 → 装好提醒你重启。
   渲染层只负责把过程画出来，并把「下一步要你点」说清：只有「重启」这一下要用户点。相位：
     download → 真实百分比 + 已下载 / 总量 + 速度
     staging  → 正在把新版本静默装到旁路目录（可以继续用）：脉动、不打百分比
     staged   → 已经装好，只等用户点「重启并更新」：进度条走满 + 那一颗动作按钮
     install  → 用户批准后就地安装（默认静默，不弹窗口）：进度条走满并脉动，装完自动重开
     error    → 失败原因，几秒后自动收起（顶栏按钮仍可重试）
   「✕」= 暂不装（update:cancelAutoInstall）：已下好的包 / 已铺好的旁路都留着，
   下次点按钮继续；退出应用不装也不换，所以这里一个字都不承诺退出时的行为。 */
let _ubPct = 0;
let _ubPhase = "";
let _ubHideTimer = null;
/** 用户点过「暂不安装」：本次更新不再把进度条摆回来（新一轮 update:available 会复位） */
let _ubDismissed = false;

/** 字节数 → 人类可读（进度条副行用，不翻译单位） */
function ubBytes(n) {
  const v = Number(n) || 0;
  if (v <= 0) return "";
  if (v >= 1024 * 1024 * 1024) return (v / 1024 / 1024 / 1024).toFixed(2) + " GB";
  if (v >= 1024 * 1024) return (v / 1024 / 1024).toFixed(1) + " MB";
  if (v >= 1024) return Math.round(v / 1024) + " KB";
  return Math.round(v) + " B";
}

/**
 * 画更新进度条。
 * paintUpdateBanner({ phase, pct, version, sub }) / paintUpdateBanner({ hide:true })。
 * 相位缺省沿用上一次（status 事件只补版本号时不至于把安装相位打回下载相位）。
 * 副行文案缺省按相位取（staging / staged 走 ubStageSub，其余保持空 —— 老调用点都自带 sub）。
 */
function paintUpdateBanner(opt) {
  const box = $("#updateBanner");
  if (!box) return;
  const o = opt || {};
  if (_ubHideTimer) {
    clearTimeout(_ubHideTimer);
    _ubHideTimer = null;
  }
  if (o.hide) {
    box.hidden = true;
    box.classList.remove("installing", "error", "staged");
    const actsEl = $("#ubActs");
    if (actsEl) actsEl.hidden = true;
    _ubPhase = "";
    return;
  }
  const phase = o.phase || _ubPhase || "download";
  _ubPhase = phase;
  if (o.pct != null) _ubPct = Math.max(0, Math.min(100, Number(o.pct) || 0));
  const readyHere = phase === "ready" || phase === "staged";
  box.hidden = false;
  box.classList.toggle("installing", phase === "install");
  box.classList.toggle("error", phase === "error");
  box.classList.toggle("staged", readyHere);
  const titleEl = $("#ubTitle");
  const pctEl = $("#ubPct");
  const fillEl = $("#ubFill");
  const subEl = $("#ubSub");
  const actsEl = $("#ubActs");
  const ver = o.version || (_updateInfo && _updateInfo.version) || "";
  if (titleEl) {
    titleEl.textContent =
      (readyHere ? I18n.t("更新已下载") : I18n.t("正在更新 MTNode")) +
      (ver ? " v" + ver : "");
  }
  if (fillEl) {
    fillEl.style.width =
      phase === "install" ||
      phase === "error" ||
      readyHere
        ? "100%"
        : _ubPct + "%";
  }
  if (pctEl) {
    pctEl.textContent =
      phase === "install"
        ? I18n.t("安装中")
        : phase === "error"
          ? I18n.t("失败")
          : readyHere
            ? I18n.t("待安装")
            : Math.round(_ubPct) + "%";
  }
  if (subEl) {
    subEl.textContent =
      o.sub || (readyHere ? ubReadySub() : "");
  }
  if (actsEl) actsEl.hidden = !readyHere;
  const applyBtn = $("#ubApply");
  if (applyBtn && readyHere) {
    const applyTip = I18n.t(
      "直接启动安装程序覆盖安装，装完自动重新打开；点「暂不安装」会保留更新包，下次点按钮继续",
    );
    applyBtn.title = applyTip;
    applyBtn.setAttribute("aria-label", I18n.t("重启并更新"));
  }
  const closeBtn = $("#ubClose");
  if (closeBtn) {
    const laterTip = I18n.t("暂不安装（已下载的包会保留，下次点按钮继续）");
    closeBtn.title = laterTip;
    closeBtn.setAttribute("aria-label", laterTip);
  }
}

/**
 * 已就绪那一档的动作（主进程已经把更新下好、装好了，这里只差「换上去」）：
 *   1. ubRestartNow → update:restartToApply：交换器在退出瞬间换上新版本；
 *   2. ubApplyNow   → update:install：这台机器做不了旁路预装时，那一下走就地**静默**安装。
 * 三种收场都如实说，绝不假装：
 *   · 起来了 → 应用随即退出（窗口消失，新版本由 helper 拉起，全程没有控制台窗口）；
 *   · 这台机器做不了退出瞬间交换 → 主进程已回落静默就地安装，这里切安装相位；
 *   · 没起来 → 应用不退出，把原因交回去（可以再点一次；不点就什么都不换）。
 */
async function ubRestartNow() {
  const apply = $("#ubApply");
  if (apply && apply.disabled) return;
  if (apply) apply.disabled = true;
  try {
    if (!window.api || typeof window.api.updateRestartToApply !== "function") {
      throw new Error("no bridge");
    }
    const r = await window.api.updateRestartToApply();
    if (r && r.unsupported) {
      /* 这台机器只能就地装：主进程已经开始可见向导的安装，把相位切过去（向导档 / 静默档各说各的） */
      paintUpdateBanner({
        phase: "install",
        version: (r && r.version) || (_updateInfo && _updateInfo.version) || "",
        sub: ubInstallSub(),
      });
      return;
    }
    if (!r || r.ok === false) {
      const err = (r && r.error) || "";
      const why =
        err === "staging"
          ? I18n.t("还在后台准备更新，稍等片刻再试")
          : err === "not_staged"
            ? I18n.t("这次没有可应用的更新（预装的那份已经不在了）")
            : err || I18n.t("未知错误");
      toast(I18n.t("还没能重启更新：") + why + I18n.t("；可以再点一次"), "err");
      return;
    }
    /* 正常：主进程已经拉起交换器并 app.quit()，界面马上消失，这里只把按钮状态说清 */
    if (apply) apply.textContent = I18n.t("正在重启…");
  } catch (e) {
    toast(
      I18n.t("还没能重启更新：") +
        ((e && e.message) || String(e)) +
        I18n.t("；可以再点一次"),
      "err",
    );
  } finally {
    if (apply) apply.disabled = false;
  }
}

/**
 * 已就绪那一档的主按钮：**装 / 换**（update:install）。
 * 主进程平时已经在下载完就自动铺好旁路（staged），这时展示层走 ubRestartNow；
 * 走到这里的是「这台机器做不了旁路预装」的场景：那一下会走**静默**就地安装
 * （不弹窗口，装完自动重开），这里把进度条留在安装相位。
 * 任何失败都如实回一句，不留「好像装好了」的错觉。
 */
async function ubApplyNow() {
  const apply = $("#ubApply");
  if (apply && apply.disabled) return;
  if (apply) apply.disabled = true;
  try {
    if (!window.api || typeof window.api.updateInstall !== "function") {
      throw new Error("no bridge");
    }
    const r = await window.api.updateInstall();
    if (r && r.store) {
      _updateStore = true;
      paintUpdateBtn({ store: true });
      toast(
        I18n.t(
          "Microsoft Store（MSIX）版不支持应用内更新，请在 Microsoft Store 中获取更新",
        ),
        "ok",
      );
      return;
    }
    if (!r || r.ok === false) {
      const err = (r && r.error) || "";
      toast(I18n.t("还没能启动更新安装：") + (err || I18n.t("未知错误")) + I18n.t("；可以再点一次"), "err");
      return;
    }
    const ver = (r && r.version) || (_updateInfo && _updateInfo.version) || "";
    if (typeof r.installWizard === "boolean") _installWizard = r.installWizard;
    paintUpdateBanner({ phase: "install", version: ver, sub: ubInstallSub() });
  } catch (e) {
    toast(
      I18n.t("还没能启动更新安装：") +
        ((e && e.message) || String(e)) +
        I18n.t("；可以再点一次"),
      "err",
    );
  } finally {
    if (apply) apply.disabled = false;
  }
}

/** 进度条上的 ✕ = 「暂不安装」：什么都不取消 —— 已下好的包 / 已铺好的旁路都留着，
    下次点按钮继续。退出应用不装也不换，所以这里一个字都不承诺退出时的行为。 */
function bindUpdateBanner() {
  const applyBtn = $("#ubApply");
  if (applyBtn && !applyBtn.__ubBound) {
    applyBtn.__ubBound = true;
    applyBtn.onclick = () => {
      ubApplyNow();
    };
  }
  const btn = $("#ubClose");
  if (!btn || btn.__ubBound || !window.api) return;
  if (typeof window.api.updateCancelAutoInstall !== "function") return;
  btn.__ubBound = true;
  btn.onclick = async () => {
    _ubDismissed = true;
    try {
      await window.api.updateCancelAutoInstall();
    } catch (_) {}
    paintUpdateBanner({ hide: true });
    toast(I18n.t("已暂不安装：更新包保留，下次点按钮继续"), "ok");
  };
}

function bindUpdateUi() {
  const btn = $("#btnUpdate");
  if (!btn || !window.api || !window.api.updateConfirmAndStart) return;
  if (_updateOff) {
    try {
      _updateOff();
    } catch (_) {}
    _updateOff = null;
  }
  btn.onclick = () => {
    runUpdateAction();
  };
  /* 应用详情弹窗（app-settings.js 的 openAuthorPopup）里那颗「更新到 vX」走同一份实现，
     保证两处入口行为一字不差（同一句确认框、同一套 toast、同一份状态） */
  window.runUpdateAction = runUpdateAction;
  window.authorUpdateState = () => _updateState;
  bindUpdateBanner();
  bindUpdateEvents(btn);
}

/**
 * 顶栏「更新」按钮与应用详情弹窗里那颗按钮的**唯一实现**（用户口径：两处一致）。
 * 主进程平时已经把更新走完了（自动下载 → 后台静默安装），这个按钮只是「用户想催一下 /
 * 现在就重启」，所以两种点击语义：
 *   · 已经装好（staged）→ ubRestartNow（update:restartToApply）：这一刻就换版本；
 *   · 还没装好 → ubApplyNow（update:install）/ 没开始下载 → update:confirmAndStart 催一次下载
 *     （下载完主进程会自己接着静默安装，不用再点）。
 * 商店包在这里只会拿到 store_package 回执，改走「去商店更新」的明确提示。
 */
async function runUpdateAction() {
  const btn = $("#btnUpdate");
  if (btn && btn.classList.contains("busy")) return;
  /* MSIX / 商店版：内部更新不可用，明确告知走商店更新 */
  if (_updateStore) {
    toast(
      I18n.t(
        "Microsoft Store（MSIX）版不支持应用内更新，请在 Microsoft Store 中获取更新",
      ),
      "ok",
    );
    return;
  }
  if (_updateState.readyToRestart) {
    _ubDismissed = false;
    await ubApplyNow();
    return;
  }
  try {
    const r = await window.api.updateConfirmAndStart();
    noteInstallWizard(r);
    if (r && r.store) {
      _updateStore = true;
      paintUpdateBtn({ store: true });
      toast(
        I18n.t(
          "Microsoft Store（MSIX）版不支持应用内更新，请在 Microsoft Store 中获取更新",
        ),
        "ok",
      );
      return;
    }
    if (r && r.cancelled) return;
    if (r && r.ok === false) {
      toast(I18n.t("更新失败：") + (r.error || I18n.t("未知错误")), "err");
      return;
    }
    if (r && r.downloading) {
      if (btn) {
        btn.classList.add("busy");
        btn.classList.remove("ready");
        const txt = btn.querySelector(".btn-update-txt");
        if (txt) txt.textContent = I18n.t("下载中");
      }
      _updateState.downloading = true;
      _updateState.available = true;
      paintAuthorUpdate();
      toast(I18n.t("开始下载更新（差分包）…"), "ok");
    } else if (r && r.readyToRestart) {
      _ubDismissed = false;
      const v = (r && r.version) || (_updateInfo && _updateInfo.version) || "";
      paintUpdateBtn({
        available: true,
        readyToRestart: true,
        version: v,
        downloading: false,
      });
      paintUpdateBanner({
        phase: "ready",
        version: v,
        sub: ubReadySub(),
      });
    }
  } catch (e) {
    toast(I18n.t("更新失败：") + ((e && e.message) || String(e)), "err");
  }
}
/* 主进程更新事件 → 顶栏按钮 / 右下角版本号高亮 / 应用详情弹窗共用的状态。
   单独成函数只为让「动作（runUpdateAction）」与「事件」两块互不缠绕。 */
function bindUpdateEvents(btn) {
  if (window.api.onUpdateEvent) {
    _updateOff = window.api.onUpdateEvent((channel, data) => {
      /* 安装相位文案分档（installWizard）随事件下发：先记下来，后面的文案才说得准 */
      noteInstallWizard(data);
      if (channel === "update:available") {
        _updateInfo = data || null;
        _ubDismissed = false; /* 新一轮更新：上一轮点过的「暂不安装」不再挡进度条 */
        /* 发现新版本：主进程会自己接着下载 + 后台静默安装（第一次不用确认），
           所以这里只点亮按钮、不摆进度条；按钮悬停写着「会自动下载并静默安装」 */
        paintUpdateBtn({
          available: true,
          version: data && data.version,
          downloading: false,
          readyToRestart: false,
        });
      } else if (channel === "update:progress") {
        /* 下载中也是「有事要你做」：右下角版本号保持蓝色（与顶栏按钮 show 同步） */
        _updateState.downloading = true;
        _updateState.available = true;
        paintAuthorUpdate();
        const pct =
          data && data.percent != null ? Math.round(data.percent) : 0;
        const txt = btn.querySelector(".btn-update-txt");
        if (txt) txt.textContent = pct > 0 ? pct + "%" : I18n.t("下载中");
        btn.classList.add("busy", "show");
        btn.classList.remove("ready");
        btn.hidden = false;
        const bar = $(".topbar");
        if (bar) bar.classList.add("has-update");
        /* 进度条：真实百分比 + 已下载 / 总量 + 速度（用户点过「暂不安装」就不再摆回来） */
        const done = ubBytes(data && data.transferred);
        const total = ubBytes(data && data.total);
        const speed = ubBytes(data && data.bytesPerSecond);
        const parts = [];
        if (done && total) parts.push(done + " / " + total);
        if (speed) parts.push(speed + "/s");
        if (!_ubDismissed) {
          paintUpdateBanner({
            phase: "download",
            pct,
            sub:
              parts.join(" · ") ||
              I18n.t("正在下载更新包…（下载完后可随时点「重启并更新」直接安装）"),
          });
        }
      } else if (channel === "update:installing") {
        if (!_ubDismissed) {
          paintUpdateBanner({
            phase: "install",
            version: (data && data.version) || (_updateInfo && _updateInfo.version),
            sub: ubInstallSub(),
          });
        }
      } else if (channel === "update:downloaded") {
        toast(
          I18n.t("更新已下载完毕：点「重启并更新」直接安装（不会自动打断工作）"),
          "ok",
        );
        const ver = (data && data.version) || (_updateInfo && _updateInfo.version);
        paintUpdateBtn({
          available: true,
          readyToRestart: true,
          version: ver,
          downloading: false,
        });
        if (!_ubDismissed) {
          paintUpdateBanner({ phase: "ready", version: ver, sub: ubReadySub() });
        }
      } else if (channel === "update:readyToRestart") {
        paintUpdateBtn({
          available: true,
          readyToRestart: true,
          version: (data && data.version) || (_updateInfo && _updateInfo.version),
          downloading: false,
        });
        if (data && data.auto) {
          const av = (data && data.version) || (_updateInfo && _updateInfo.version) || "";
          _ubDismissed = false;
          toast(
            I18n.t("更新已下载完毕") +
              (av ? " v" + av : "") +
              I18n.t("：点「重启并更新」直接安装"),
            "ok",
          );
          paintUpdateBanner({ phase: "ready", version: av, sub: ubReadySub() });
        }
      } else if (channel === "update:error") {
        btn.classList.remove("busy");
        _updateState.downloading = false;
        paintAuthorUpdate();
        if (data && data.error)
          toast(I18n.t("更新失败：") + data.error, "err");
        /* 进度条不再停在某个百分比上骗人：切失败相位，6 秒后收起 */
        paintUpdateBanner({
          phase: "error",
          sub: (data && data.error) || I18n.t("更新失败，可点顶栏「更新」重试"),
        });
        _ubHideTimer = setTimeout(() => paintUpdateBanner({ hide: true }), 6000);
      } else if (channel === "update:status") {
        paintUpdateBtn(data);
        if (_ubDismissed || !data) return;
        const ver = data.version || "";
        if (data.installing) {
          paintUpdateBanner({
            phase: "install",
            version: data.version,
            sub: ubInstallSub(),
          });
        } else if (data.readyToRestart || data.downloaded) {
          paintUpdateBanner({
            phase: "ready",
            version: ver,
            sub: ubReadySub(),
          });
        } else if (!_ubPhase && data.downloading) {
          paintUpdateBanner({
            phase: "download",
            pct: 0,
            version: data.version,
            sub: I18n.t("正在下载更新包…（下载完后可随时点「重启并更新」直接安装）"),
          });
        }
      }
    });
  }
  window.api
    .updateStatus()
    .then((st) => {
      paintUpdateBtn(st);
      if (!st) return;
      const ver = st.version || "";
      if (st.installing) {
        paintUpdateBanner({
          phase: "install",
          version: st.version,
          sub: ubInstallSub(),
        });
      } else if (st.readyToRestart || st.downloaded) {
        paintUpdateBanner({
          phase: "ready",
          version: ver,
          sub: ubReadySub(),
        });
      } else if (st.downloading) {
        paintUpdateBanner({
          phase: "download",
          pct: 0,
          version: st.version,
          sub: I18n.t("正在下载更新包…（下载完后可随时点「重启并更新」直接安装）"),
        });
      }
    })
    .catch(() => {});

  /* ── 后台模型 / LoRA / 自定义节点拉取浮窗（#assetDlBanner / #assetDlPill） ─────────────── */
  (function initAssetDownloadHud() {
    const store = (window.__mtnodeAssetDownloads = window.__mtnodeAssetDownloads || new Map());
    let collapsed = false;
    const dismissed = new Set();

    function fmtMb(bytes) {
      const n = Number(bytes) || 0;
      return n > 0 ? (n / 1024 / 1024).toFixed(1) : "0.0";
    }
    function fmtSpeed(bps) {
      const n = Number(bps) || 0;
      if (n <= 0) return "";
      if (n >= 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + " MB/s";
      return Math.round(n / 1024) + " KB/s";
    }

    function resumeTask(ev) {
      if (!window.api || !ev) return;
      const key = String(ev.taskKey || "");
      if (key.includes("::nodes::") && typeof api.comfyWfEnsureNodes === "function") {
        api.comfyWfEnsureNodes(ev.pluginId, { workflowId: ev.workflowId || "" });
      } else if (ev.pluginId === "minimax-h3" && key.includes("::wf::") && typeof api.h3WorkflowEnsureModels === "function") {
        api.h3WorkflowEnsureModels(ev.workflowId || "");
      } else if (key.includes("::lora::") && typeof api.loraDownload === "function") {
        api.comfyWfEnsureModels(ev.pluginId, ev.workflowId || "");
      } else if (typeof api.comfyWfEnsureModels === "function") {
        api.comfyWfEnsureModels(ev.pluginId, ev.workflowId || "");
      }
    }

    function renderAssetDlHud() {
      const banner = $("#assetDlBanner");
      const listEl = $("#adbList");
      const titleEl = $("#adbTitle");
      const countEl = $("#adbCount");
      const pill = $("#assetDlPill");
      const pillTxt = $("#assetDlPillText");
      if (!banner || !listEl) return;

      const items = [];
      const now = Date.now();
      for (const ev of store.values()) {
        if (!ev || dismissed.has(ev.taskKey)) continue;
        if (ev.status === "done" && now - (Number(ev.updatedAt) || now) > 8000) continue;
        items.push(ev);
      }
      if (!items.length) {
        banner.hidden = true;
        if (pill) pill.hidden = true;
        return;
      }

      const running = items.filter((x) => x.status === "running");
      if (collapsed) {
        banner.hidden = true;
        if (pill) {
          pill.hidden = false;
          const head = running[0] || items[0];
          const pct = Math.max(0, Math.min(100, Number(head.pct) || 0));
          if (pillTxt) {
            pillTxt.textContent = running.length
              ? `后台拉取 (${running.length}) ${pct}%`
              : items.some((x) => x.status === "paused")
                ? `已暂停 (${items.length} 断点)`
                : "依赖已就绪";
          }
        }
        return;
      }

      if (pill) pill.hidden = true;
      banner.hidden = false;
      if (titleEl) {
        titleEl.textContent = running.length
          ? "正在后台拉取节点 / 模型"
          : items.some((x) => x.status === "paused")
            ? "后台拉取已暂停（已保留断点）"
            : "节点 / 模型拉取状态";
      }
      if (countEl) countEl.textContent = `${items.length} 项`;
      listEl.innerHTML = "";

      for (const ev of items) {
        const card = document.createElement("div");
        card.className = "adb-item" + (ev.status === "paused" ? " is-paused" : ev.status === "error" ? " is-error" : "");
        const top = document.createElement("div");
        top.className = "adb-item-top";
        const nm = document.createElement("span");
        nm.className = "adb-item-name";
        const kindTag = ev.kind === "node" ? "[节点]" : "[模型]";
        const idxInfo = Number(ev.total) > 1 ? `(${ev.index || 1}/${ev.total}) ` : "";
        nm.textContent = `${kindTag} ${idxInfo}${ev.filename || ev.label || ev.workflowId || "依赖"}`;
        const pctEl = document.createElement("span");
        pctEl.className = "adb-item-pct";
        pctEl.textContent = ev.status === "done" ? "100%" : `${Math.max(0, Math.min(100, Number(ev.pct) || 0))}%`;
        top.appendChild(nm);
        top.appendChild(pctEl);
        card.appendChild(top);

        const trk = document.createElement("div");
        trk.className = "adb-track";
        const fill = document.createElement("i");
        fill.className = "adb-fill";
        fill.style.width = (ev.status === "done" ? 100 : Math.max(2, Math.min(100, Number(ev.pct) || 0))) + "%";
        trk.appendChild(fill);
        card.appendChild(trk);

        const sub = document.createElement("div");
        sub.className = "adb-item-sub";
        const infoTxt = document.createElement("span");
        const parts = [];
        if (ev.status === "running") {
          const allMb = ev.totalBytes > 0 ? fmtMb(ev.totalBytes) : "?";
          parts.push(`${fmtMb(ev.receivedBytes)}/${allMb} MB`);
          const sp = fmtSpeed(ev.speedBps);
          if (sp) parts.push(sp);
          if (ev.provider) parts.push(ev.provider);
          if (Number(ev.resumedFromBytes) > 0) parts.push("断点续传");
        } else {
          parts.push(ev.message || (ev.status === "paused" ? "已暂停（保留断点）" : ev.status === "done" ? "已就绪" : "失败"));
        }
        infoTxt.textContent = parts.join(" · ");
        sub.appendChild(infoTxt);

        const actWrap = document.createElement("span");
        if (ev.status === "running" && window.api && typeof api.comfyModelsCancel === "function") {
          const pauseBtn = document.createElement("button");
          pauseBtn.type = "button";
          pauseBtn.className = "adb-act";
          pauseBtn.textContent = "暂停";
          pauseBtn.onclick = () => api.comfyModelsCancel(ev.taskKey);
          actWrap.appendChild(pauseBtn);
        } else if ((ev.status === "paused" || ev.status === "error") && ev.workflowId) {
          const resBtn = document.createElement("button");
          resBtn.type = "button";
          resBtn.className = "adb-act";
          resBtn.textContent = "继续";
          resBtn.onclick = () => resumeTask(ev);
          actWrap.appendChild(resBtn);
        }
        if (ev.status !== "running") {
          const dropBtn = document.createElement("button");
          dropBtn.type = "button";
          dropBtn.className = "adb-act";
          dropBtn.style.marginLeft = "4px";
          dropBtn.textContent = "收起";
          dropBtn.onclick = () => {
            dismissed.add(ev.taskKey);
            renderAssetDlHud();
          };
          actWrap.appendChild(dropBtn);
        }
        sub.appendChild(actWrap);
        card.appendChild(sub);
        listEl.appendChild(card);
      }
    }

    const minBtn = $("#adbMinBtn");
    const closeBtn = $("#adbCloseBtn");
    const pill = $("#assetDlPill");
    if (minBtn) minBtn.addEventListener("click", () => { collapsed = true; renderAssetDlHud(); });
    if (pill) pill.addEventListener("click", () => { collapsed = false; renderAssetDlHud(); });
    if (closeBtn) {
      closeBtn.addEventListener("click", () => {
        const hasRunning = Array.from(store.values()).some((x) => x && x.status === "running");
        if (hasRunning) {
          collapsed = true;
        } else {
          for (const k of store.keys()) dismissed.add(k);
        }
        renderAssetDlHud();
      });
    }

    const onUpdate = (ev) => {
      if (!ev || !ev.taskKey) return;
      dismissed.delete(ev.taskKey);
      store.set(ev.taskKey, ev);
      if (ev.status === "running") {
        // Don't force-expand if user deliberately minimized to pill
      }
      renderAssetDlHud();
      try {
        window.dispatchEvent(new CustomEvent("mtnode:assetDownloadUpdate", { detail: ev }));
      } catch {}
      if (ev.status === "done") {
        setTimeout(renderAssetDlHud, 8500);
      }
    };

    if (window.api && typeof api.onComfyModelsProgress === "function") {
      api.onComfyModelsProgress(onUpdate);
    }
    if (window.api && typeof api.comfyModelsDownloadState === "function") {
      api.comfyModelsDownloadState().then((r) => {
        if (r && r.ok && Array.isArray(r.tasks)) {
          for (const t of r.tasks) onUpdate(t);
        }
      }).catch(() => {});
    }
  })();
}

function applyLocale(locale, persist) {
  const loc = I18n.setLocale(locale === "en" ? "en" : "zh");
  document.documentElement.lang = loc === "en" ? "en" : "zh-CN";
  document.title = I18n.t("MTNode AI工作站");
  I18n.applyDom(document);
  paintLangBtn();
  paintApprovalsBtn();
  document.querySelectorAll(".topbar .btn-ico").forEach((el) => {
    const tip = el.getAttribute("data-tip");
    const cap = el.querySelector(".btn-ico-txt");
    if (cap && cap.textContent) el.setAttribute("aria-label", cap.textContent);
    else if (tip) el.setAttribute("aria-label", tip);
  });
  document.querySelectorAll(".topbar .btn-stack").forEach((el) => {
    if (el.title) el.setAttribute("aria-label", el.title);
  });
  if ($("#approvalsPanel") && $("#approvalsPanel").classList.contains("on"))
    openApprovalsPanel();
  applyLogoSub();
  applyAuthorVersion();
  /* 顶栏「数据不落应用文件夹」警示的文案与 tooltip 由 JS 现算（含命中明细）→ 切语言重画一次 */
  bindAppDirWarnClick();
  paintAppDirWarn();
  /* 全局搜索浮层（Ctrl+F）：切语言时重绘占位符与提示文案 */
  if (typeof globalSearchRepaint === "function") globalSearchRepaint();
  /* 输入框内查找条（Ctrl+F · app-find.js）：同一口径，切语言时重绘文案与计数 */
  if (typeof fieldFindRepaint === "function") fieldFindRepaint();
  /* 浏览器活动右栏（app-browser.js）：跟随最新 / 接管 这些键面文字是 JS 画的，
     applyDom 碰不到它们 → 切语言后重画一次。 */
  if (window.BrowserAct && typeof window.BrowserAct.repaintChrome === "function") {
    window.BrowserAct.repaintChrome();
  }
  const overlayOpen = $("#overlay") && $("#overlay").style.display === "flex";
  const reopenSettings = overlayKind === "settings" && overlayOpen;
  const reopenTpl = overlayKind === "tplstore" && overlayOpen;
  if (S.config) {
    S.config.locale = loc;
    if (persist !== false) window.api.configSave(S.config).catch(() => {});
  }
  if (window.api.setLocale) window.api.setLocale(loc);
  if (S.wf) renderAll();
  if (S.view === "agent") {
    renderAgentSession();
  }
  renderSidebar();
  /* 助手栏「预设」下拉的档位名现在由 JS 按 AGENT_PRESETS 真源生成
     （app-assist.js 的 syncAssistPresetOptions），applyDom 碰不到它们 →
     切语言后重画一次助手栏，档位名与 tooltip 跟着换。 */
  if (S.assistOpen && typeof renderAssistPanel === "function") renderAssistPanel();
  if (reopenSettings) openSettings();
  if (reopenTpl) openTemplateStore();
  refreshAppDocsIfOpen();
}

/* ---------------- 应用 UI 缩放（等同 Windows 显示缩放，Electron setZoomFactor） ---------------- */
const UI_SCALE_PRESETS = [0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
function normalizeUiScaleValue(v) {
  if (v === null || v === undefined || v === "") return 1;
  let s = String(v).trim();
  let isPercent = false;
  if (s.endsWith("%")) {
    isPercent = true;
    s = s.slice(0, -1).trim();
  }
  const num = Number(s);
  if (!Number.isFinite(num) || num <= 0) return 1;
  let factor = isPercent || num > 10 ? num / 100 : num;
  if (factor < 0.5) factor = 0.5;
  if (factor > 2.5) factor = 2.5;
  return Math.round(factor * 100) / 100;
}
function currentUiScaleValue() {
  const fromCfg = S.config && S.config.window && S.config.window.uiScale;
  if (fromCfg !== undefined && fromCfg !== null && fromCfg !== "") {
    return normalizeUiScaleValue(fromCfg);
  }
  if (typeof window !== "undefined" && window.__MTNODE_BOOT_UI_SCALE__ !== undefined) {
    return normalizeUiScaleValue(window.__MTNODE_BOOT_UI_SCALE__);
  }
  return 1;
}
function syncUiScaleSettingControls(scale) {
  const sel = document.getElementById("setUiScaleSelect");
  const resetBtn = document.getElementById("setUiScaleReset");
  if (sel) {
    const valStr = String(scale);
    let found = false;
    for (let i = 0; i < sel.options.length; i++) {
      if (Number(sel.options[i].value) === scale) {
        found = true;
        sel.selectedIndex = i;
        break;
      }
    }
    if (!found) {
      const opt = document.createElement("option");
      opt.value = valStr;
      opt.textContent = Math.round(scale * 100) + "%";
      sel.appendChild(opt);
      sel.value = valStr;
    }
  }
  if (resetBtn) resetBtn.hidden = scale === 1;
}
async function applyUiScale(rawScale, persist) {
  const scale = normalizeUiScaleValue(rawScale);
  if (S.config) {
    if (!S.config.window || typeof S.config.window !== "object") S.config.window = {};
    S.config.window.uiScale = scale;
  }
  syncUiScaleSettingControls(scale);
  if (persist !== false && window.api && typeof window.api.uiSetScale === "function") {
    const res = await window.api.uiSetScale(scale);
    if (res && res.ok === false) {
      throw new Error((res && res.error) || I18n.t("设置界面缩放失败"));
    }
  }
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(() => {
      try {
        if (typeof repositionNodePops === "function") repositionNodePops();
      } catch (_) {}
      try {
        if (typeof updateWires === "function") updateWires();
      } catch (_) {}
      try {
        if (typeof updateGroupFrames === "function") updateGroupFrames();
      } catch (_) {}
    });
  }
  return { ok: true, scale, percent: Math.round(scale * 100) };
}
(function bindUiScaleResetHotkey() {
  if (typeof document === "undefined" || window.__mtnodeUiScaleKeyBound) return;
  window.__mtnodeUiScaleKeyBound = true;
  document.addEventListener("keydown", (ev) => {
    if (!(ev.ctrlKey || ev.metaKey) || ev.altKey || ev.shiftKey) return;
    if (ev.key !== "0") return;
    if (currentUiScaleValue() === 1) return;
    ev.preventDefault();
    applyUiScale(1, true)
      .then(() => {
        if (typeof toast === "function") toast(I18n.t("界面缩放已重置为 100%"), "ok");
      })
      .catch(() => {});
  });
})();

/* ---------------- 启动首绘闸门（本次需求：修「打开应用后刷新两次（闪烁）」） ----------------
   根因：init() 里有两次整屏重绘 —— ① await ensureWorkflow() 之后那句 renderAll()；
   ② ensureProviderCatalog().then(...) 到达时的那次 renderCanvas() / renderAgentSession()。
   两次都真拆真建 DOM（renderCanvas 先把 .wf-node / .wf-mark / 连线整批 detach 再重建；
   renderAgentSession 先 list.innerHTML="" 再逐条重建），于是第一帧画完又整屏重画一次
   = 用户看到的「刷新了两次」。
   收口：首绘只做一次，且必须等「要的数据都到齐」（当前画布 + 服务商目录）。启动期间来的
   整屏重绘请求一律只记账（bootPaintDeferred = true）不拆建 DOM，等数据齐了在**同一帧**里
   连同视图类 / 主题一起画出来。运行期不受影响：闸门只在启动这一段（S._bootSeen 为假）生效。 */
let bootPaintDeferred = false;
function paintBootFrame() {
  if (!S._bootSeen) {
    /* 首绘还没落：只记账（数据齐了统一画一次），绝不在这里拆建 DOM */
    bootPaintDeferred = true;
    return;
  }
  renderAll();
}

async function init() {
  S.config = await window.api.configLoad();
  /* 默认主题 = 新拟真 · 暗色（skeuo-dark）。上一版默认把 dsh 写进了存档，
     这里做一次性迁移：没有主题 / 仍是旧默认 dsh / 已隐藏的 light 都切到当前默认，
     迁移标记写盘后不再干预用户手选的主题。 */
  if (S.config && !S.config.themeDefaultMt) {
    const cur = S.config.theme;
    if (!cur || cur === "dsh" || cur === "light") S.config.theme = "skeuo-dark";
    S.config.themeDefaultMt = true;
    window.api.configSave(S.config).catch(() => {});
  }
  /* 默认主题再升一档：仍是旧默认（没选 / industrial）的存档一次性跟到「新拟真 · 暗色」，
     手选过其它主题（含亮色）的不动；标记写盘后不再干预。 */
  if (S.config && !S.config.themeDefaultSkeuo) {
    const cur = S.config.theme;
    if (!cur || cur === "industrial") S.config.theme = "skeuo-dark";
    S.config.themeDefaultSkeuo = true;
    window.api.configSave(S.config).catch(() => {});
  }
  /* 旧版把商店 / 论坛会话存在 S.config.storeAuth 里，现已统一到主进程 auth-store
     （启动时一次性迁移，见 main.js migrateLegacyStoreAuth）；这里只清掉内存残留。 */
  if (S.config) S.config.storeAuth = null;
  try {
    if (window.MTTopbarConfig && typeof window.MTTopbarConfig.apply === "function") {
      window.MTTopbarConfig.apply();
    }
  } catch (_) {}
  if (window.api && window.api.onLlamaProviderSynced) {
    window.api.onLlamaProviderSynced(async () => {
      if (!S.config) return;
      const settingsOpen =
        overlayKind === "settings" && $("#overlay") && $("#overlay").style.display === "flex";
      try {
        const fresh = await window.api.configLoad();
        if (!fresh || !Array.isArray(fresh.providers)) return;
        if (settingsOpen) mergePluginManagedProviders(S.config, fresh);
        else S.config.providers = fresh.providers;
      } catch {}
      /* 本轮共识 q5：部署 / 停止成功后**已打开的界面当场刷新**（不要求重开设置或重启应用）：
         打开着的服务商卡 / 设置页就地重画（模型行的状态徽标与「部署 / 停止」跟着变）。
         插件对话框那一侧由 app-plugins.js 自己订阅同一个事件重画卡片。 */
      try {
        if (typeof settingsOnProvidersSynced === "function") settingsOnProvidersSynced();
      } catch {}
    });
  }
  /* 运行前的「模型没加载就先加载」闸门（llama/main-llama.js 的 ensureModel）：
     加载 / 就绪 / 失败都报一句，别让用户对着一个没反应的界面等十分钟。 */
  if (window.api && window.api.onLlamaModelLoading) {
    window.api.onLlamaModelLoading((data) => {
      const d = data || {};
      const phase = String(d.phase || "");
      if (phase === "ready") {
        toast(d.text || I18n.t("本地模型已就绪"), "ok");
      } else if (phase === "failed") {
        toast(d.text || I18n.t("本地模型加载失败"), "err");
      } else if (phase === "deploy" || phase === "starting") {
        toast(d.text || I18n.t("正在加载本地模型…"), "warn");
      }
    });
  }
  if (window.api && window.api.onTtsProviderSynced) {
    window.api.onTtsProviderSynced(async () => {
      if (!S.config) return;
      const settingsOpen =
        overlayKind === "settings" && $("#overlay") && $("#overlay").style.display === "flex";
      try {
        const fresh = await window.api.configLoad();
        if (!fresh || !Array.isArray(fresh.providers)) return;
        if (settingsOpen) mergePluginManagedProviders(S.config, fresh);
        else S.config.providers = fresh.providers;
      } catch {}
    });
  }
  /* 全局撤卡通道：网关撤销「无在途归属」的提问 / 审批卡时会发 reqId 为空的 ix-drop
     （预热轮在问话、上一轮遗留 job 现在才醒过来提问，卡可能已经推到界面上）。
     这类帧不属于任何一次 run 的事件流，只有这条全局通道能收到 → 按 id 兜底撤卡，
     绝不让它变成一张点任何选项都没反应的死卡。 */
  if (window.api && window.api.dshOnIxDrop) {
    window.api.dshOnIxDrop((data) => {
      try {
        if (typeof ixDrop === "function") ixDrop((data && data.id) || "");
        /* 同一帧 id 也可能属于画布 / 危险操作确认框（网关 abortBridgePending 对
           canvas 类 pending 一并补发），无在途归属时只有这条全局通道能收到 */
        if (typeof canvasConfirmDrop === "function")
          canvasConfirmDrop((data && data.id) || "");
      } catch (_) {}
    });
  }
  /* 子代理生命周期（本次需求）：接上全局通道一次就够 —— 帧不按 reqId 走，因为子代理
     常常比父那一轮活得久（模型说完「我会等它回报」这一轮就 idle 了）。见
     renderer/app-subagent.js 与 preload.js 的 dshOnSubagent。 */
  try {
    if (window.MTNodeSubagent && typeof window.MTNodeSubagent.wire === "function")
      window.MTNodeSubagent.wire();
  } catch (_) {}
  if (S.config.locale !== "en" && S.config.locale !== "zh") S.config.locale = "zh";
  I18n.setLocale(S.config.locale);
  document.documentElement.lang = S.config.locale === "en" ? "en" : "zh-CN";
  document.title = I18n.t("MTNode AI工作站");
  /* 登录态比配置先到（app-auth.js 在 DOMContentLoaded 就刷新登录态，那时 S.config
     还是 null）：中转服务（renderer/app-relay.js）那一次同步只能记一笔待补，
     配置就绪后在这里补拉一次 —— 否则「新装应用 + 重新登录充值账号」进界面后
     一直缺中转卡与凭据（main.js checkProvider 会报「需要登录账号」）。 */
  try {
    if (window.MtRelay && window.MtRelay.flush) window.MtRelay.flush();
  } catch (_) {}
  I18n.applyDom(document);
  paintLangBtn();
  paintApprovalsBtn();
  document.querySelectorAll(".topbar .btn-ico").forEach((el) => {
    const tip = el.getAttribute("data-tip");
    const cap = el.querySelector(".btn-ico-txt");
    if (cap && cap.textContent) el.setAttribute("aria-label", cap.textContent);
    else if (tip) el.setAttribute("aria-label", tip);
  });
  document.querySelectorAll(".topbar .btn-stack").forEach((el) => {
    if (el.title) el.setAttribute("aria-label", el.title);
  });
  const langBtn = $("#btnLang");
  if (langBtn) {
    langBtn.onclick = () =>
      applyLocale(I18n.getLocale() === "en" ? "zh" : "en", true);
  }
  const apprBtn = $("#btnApprovals");
  if (apprBtn) {
    apprBtn.onclick = () => toggleApprovalsPanel();
  }
  bindUpdateUi();
  if (window.api.setLocale) window.api.setLocale(S.config.locale);
  /* dsh 配置缺省合并；workspaceFallback 由主进程给出（应用数据目录）
     默认模型不在此硬编码（曾强制 deepseek-v4-flash）：留空 = 跟随实际生效的
     智能路由默认模型（设置面板 / 运行时统一按 preferredAgentProviderRoute 计算） */
  S.config.dsh = Object.assign(
    {
      enabled: true,
      nodePath: "",
      model: "",
      /* 「默认模型」= 设置整页第一块（本次需求）：提供商 + 模型 + 思考强度三格与会话
         的模型菜单对齐，preset / compact 也在那一块里。provider 留空 = 没选过 → 跟随
         本机生效的默认智能路由（dshDefaultProviderRoute）；effort 缺省 high。 */
      provider: "",
      effort: "high",
      maxTokens: 0,
      defaultWorkspace: "",
      preset: AGENT_PRESET_DEFAULT,
      chatEnter: "send",
      permissionPreset: "mtnode-unattended",
      /* 开发者工具（默认开）：会话右栏的「运行轨迹」View、工具调用可展开详情、以及
         后续的 Inspect / CDP 面板都在这个开关下；关掉 = 这些入口整体不出现（会话与
         助手两个窗格回到只有对话的形态）。设置项见 app-settings.js，消费方见
         renderer/app-trajectory.js 的 devOn()。 */
      developerTools: true,
      /* 工作步骤展示档位（本次需求 · 对齐上游 ChatPresentationPolicy 的四档）：
         compact / standard / detailed / verbose —— 简洁 / 标准 / 详细 / 完全展开。
         默认 standard（上游默认档）。这里只是**新会话的默认值**：每条会话还能在
         输入区「模式」菜单里单独覆盖（存 st.transcriptView），消费方见
         renderer/app-assist.js 的 dshPolicyOfView / dshTranscriptViewFor。 */
      transcriptView: "standard",
      visionInspectAllowed: false,
      /* 画布修改确认档：ask（默认，每次确认）/ approve（编辑放行，危险操作仍确认）
         / all（连危险操作也放行）。真源与读写见 app-nodes.js 的 canvasEditMode。 */
      assistCanvasMode: "ask",
      /* 旧布尔字段（= 画布修改确认不再弹窗），保留写入口径，读路径已统一到上一条 */
      assistAutoApprove: false,
      doneSound: true,
      /* 内置完成音（内置「叮咚」）的音量百分比，0 = 静音；只影响内置音，
         自定义音频文件按文件自身响度播（见 app-db.js 的 doneSoundVolumePct） */
      doneSoundVolume: 35,
      theme: "skeuo-dark",
    },
    S.config.dsh || {},
  );
  /* 旧默认有上限；现默认 0 = 不限制单次输出 */
  const legacyMt = Number(S.config.dsh.maxTokens);
  if (legacyMt === 49152 || legacyMt === 98304) S.config.dsh.maxTokens = 0;
  ensureAgentToolPresets();
  /* 专家团配置缺省合并 + 迁移（旧配置无 team 键即初始化，幂等；schema / 默认
     toolAllow 表的唯一真源在 renderer/app-team.js，见该文件头注释）。
     启动路径只做内存合并，不落盘 —— 下一次正常保存配置时一并写入。 */
  if (window.MTNodeTeam) window.MTNodeTeam.ensure(S.config);
  /* 已访问画布(画布 Tab 条),持久化于配置 */
  if (!Array.isArray(S.config.visitedWorkflows)) S.config.visitedWorkflows = [];
  if (!Array.isArray(S.config.onlineRepos)) S.config.onlineRepos = [];
  /* 旧版商店 / 论坛会话字段已废弃（统一走主进程 auth-store）。 */
  S.config.storeAuth = null;
  /* 会话列表：**索引**来自主进程 agent-sessions/（不再从 S.config.agentSessions 读）。
     旧版单会话（agentSession）→ 多会话数组的迁移已搬到主进程（agent-sessions-store.js
     的 migrateFromConfig），这里只留一句兜底：老渲染层残留的键直接清掉，免得它又被整份
     写回 config.json（主进程那边也有对应的保护，见 main.js 的 mergeConfigForSave）。 */
  S.config.agentSessions = [];
  delete S.config.agentSession;
  /* 索引只带左栏字段（title / appId / canvasWfId / updatedAt…），**不含正文**：
     正文按需读回（懒加载），标记 _lcLoaded = false；只在真要读 messages 的三处加载
     —— 选中会话、全局搜索接会话内容、续跑 / 轨迹·改动栏。见 app-assist.js 的
     agentEnsureSessionBody / agentEnsureAllSessionBodies。 */
  /* 并发预取彼此独立的启动 IPC（dshConfig / appVersion / loadPluginNodes），避免串行瀑布等待 */
  const _bootDshProm = (window.api && window.api.dshConfig
    ? window.api.dshConfig()
    : Promise.resolve(null)
  ).catch(() => null);
  const _bootVerProm = (window.api && window.api.appVersion
    ? window.api.appVersion()
    : Promise.resolve(null)
  ).catch(() => null);
  const _bootPluginNodesProm =
    typeof loadPluginNodes === "function"
      ? Promise.resolve().then(() => loadPluginNodes()).catch(() => null)
      : Promise.resolve(null);
  let sessIndex = null;
  try {
    sessIndex = window.api && window.api.sessionLoad ? await window.api.sessionLoad() : null;
  } catch (_) {
    sessIndex = null;
  }
  const idxList = sessIndex && Array.isArray(sessIndex.sessions) ? sessIndex.sessions : [];
  S.config.agentActiveId = (sessIndex && sessIndex.activeId) || S.config.agentActiveId || "";
  /* 会话档位白名单归一：值在词汇表内（high/max 等）原样保留 —— 不迁移不重置已存档位；
     旧档/非法值 → high 兜底默认 */
  S.agentSessions = idxList.map((s) => {
    const sess = Object.assign(
      {
        title: I18n.t("新会话"),
        canvasWfId: "",
        preset: AGENT_PRESET_DEFAULT,
        model: "",
        effort: "high",
        draft: "",
        archived: false,
        updatedAt: 0,
        /* 懒加载状态位：正文（messages / segments…）还没有从 agent-sessions/ 读回来。
           _lcDirty = 本地改过、还没落盘（500 ms 合并窗口里排着队）。 */
        _lcLoaded: false,
        _lcDirty: false,
      },
      s,
      { _lcLoaded: false, _lcDirty: false, messages: [] },
    );
    sess.effort = normalizeAgentEffort(sess.effort);
    /* 所属画布 id：带回来就是带回来（旧存档没有 → 空串，开轮时补绑一次） */
    sess.canvasWfId =
      typeof sess.canvasWfId === "string" ? sess.canvasWfId : "";
    /* 开发绑定会话「不读画布」标记：重启后必须还是它自己那一份，否则可见集漂移
       （网关 hx: 指纹变化 → 换 runtime 冷起）。旧存档无此位 → false = 照常读画布。 */
    sess.noCanvasRead = !!sess.noCanvasRead;
    /* 「与画布无关」（Gate B）同样必须载回原值：丢了这一位 = 可见集漂移 → 换 runtime */
    sess.canvasFree = !!sess.canvasFree;
    /* 「超频模式」：开着才固定 Max 思考档并注入极限测试提示词，丢了这一位就静默降档 */
    sess.overclock = !!sess.overclock;
    /* 会话「显示思考」（本次需求：原四档「工作步骤展示」在会话里收回成这一枚开关，
       全局默认档仍留在 设置 · 智能能力 的 dsh.transcriptView）：
       缺省 null = 跟随全局默认档；布尔 = 用户亲口点过这一枚开关，以它为准。
       老存档迁移：旧字段 sess.transcriptView（会话级四档）历史上与之等价 ——
       「简洁」档 = 不显示思考，其余档 = 显示；迁完就删掉旧字段（不再有两个真源）。 */
    const legacyView = dshTranscriptViewNorm(sess.transcriptView);
    sess.showThink = legacyView ? legacyView !== "compact" : null;
    delete sess.transcriptView;
    /* 会话头部的 View 选择（本次需求 · 上游的 View 偏好 + 本轮的第三栏「改动」）：
       只认 "trace" / "changes"，其余一律回「对话」（判据与 app-trajectory.js 的 VIEWS 同源） */
    sess.trajView = sess.trajView === "trace" || sess.trajView === "changes" ? sess.trajView : "";
    /* 「不走普通会话计划这条线」（长任务新建窗的引导建图会话）：重启后仍豁免 ——
       否则再跑一轮就会拿到「任务流程 / 交计划块」指令，交出来的就是普通会话计划了。 */
    sess.noPlanFlow = !!sess.noPlanFlow;
    /* 画布助手会话（本轮需求 · 拷问共识）：这条会话由右侧助手栏驱动，与助手栏共用
       同一份正文；它与普通会话一样带 canvasWfId（建立那一刻绑定的画布，bug 修复：
       过去这里被强制清空，重启后又变回「未绑定」→ 跟着切图漂），也不进「绑定会话」候选。
       老存档没有这一位 → false = 普通会话。 */
    sess.assist = !!sess.assist;
    /* 用户已主动结束这条助手会话（清空 / 新建一条）：重启后不得再被自动绑回 */
    sess.assistEnded = !!sess.assistEnded;
    /* 手动压缩的记录与折组展开态（本次开发需求 · 拷问共识）：与落盘白名单
       （app-assist.js 的 agentSessionMetaForDisk）同口径归一 —— 老存档没这两位 →
       空表 / 空表；坏档里的非数组、非对象值一律吃掉，别让渲染层拿着它崩。
       compacts 每条 = {id, kind, at, count, chars, summary, usage, provider, model, tools}
       （摘要只留最近一份；kind = manual / auto，usage = {inputTokens, outputTokens,
       cacheReadTokens, reasoningTokens}，tools 只有自动压缩那类带 —— 精简清单
       {name, result}，结果前 500 字、最多 20 条）；老记录没 kind 一律按 manual；
       foldOpen 的键 = 折组 id，展开才写 true（默认收起不在表里）。 */
    sess.compacts = (Array.isArray(sess.compacts) ? sess.compacts : [])
      .filter((c) => c && c.id)
      .slice(-40)
      .map((c) => {
        const kind = c.kind === "auto" ? "auto" : "manual";
        return {
          id: String(c.id),
          kind: kind,
          at: Number(c.at) || 0,
          count: Math.max(0, Number(c.count) || 0),
          chars: Math.max(0, Number(c.chars) || 0),
          summary: String(c.summary || ""),
          usage:
            typeof compactUsageOfMetrics === "function"
              ? compactUsageOfMetrics(c.usage)
              : null,
          provider: String(c.provider || ""),
          model: String(c.model || ""),
          tools:
            kind === "auto" && Array.isArray(c.tools)
              ? c.tools.slice(0, 20).map((t) => ({
                  name: String((t && t.name) || ""),
                  result: String((t && t.result) || "").slice(0, 500),
                }))
              : undefined,
        };
      });
    sess.foldOpen =
      sess.foldOpen && typeof sess.foldOpen === "object" && !Array.isArray(sess.foldOpen)
        ? sess.foldOpen
        : {};
    return sess;
  });
  S.agentActiveId = S.config.agentActiveId || "";
  /* 右侧画布助手：开关 / 对话历史 / 模型与预设 */
  S.assistOpen = !!S.config.assistOpen;
  S.assistLive2d = !!S.config.assistLive2d;
  S.assistPreset = S.config.assistPreset || AGENT_PRESET_DEFAULT;
  /* ── 「默认模型」= 唯一一份默认（本次需求 · 与会话对齐）──────────────────────
     助手栏的提供商 / 模型 / 思考强度原本另有 config.assistProvider / assistModel /
     assistEffort，与设置里的 dsh.model 是两份真源（设置改了助手不变、助手改了设置不变）。
     现在合并成一份：启动时把老值一次性并入 dsh.*（只在目标为空时迁），随后删掉那三个键，
     助手栏与会话都只读 dsh.*；S.assist* 退化成运行期镜像（长任务等旧入口仍读它）。 */
  (function migrateAssistDefaultsToDsh() {
    const d = S.config.dsh;
    const has = (v) => String(v == null ? "" : v).trim() !== "";
    const legacyProv = String(S.config.assistProvider || "").trim();
    const legacyModel = String(S.config.assistModel || "").trim();
    const legacyEffort = String(S.config.assistEffort || "").trim();
    if (!has(d.provider) && has(legacyProv)) d.provider = legacyProv;
    if (!has(d.model) && has(legacyModel)) d.model = legacyModel;
    if (!has(d.effort) && has(legacyEffort))
      d.effort = normalizeAgentEffort(legacyEffort);
    /* 老配置只有模型没有提供商：反查它所属的那一家（devRouteOfModel 是模型→路由的真源） */
    if (!has(d.provider) && has(d.model) && typeof devRouteOfModel === "function") {
      try {
        d.provider = String(devRouteOfModel(d.model) || "");
      } catch (_) {}
    }
    if (!has(d.effort)) d.effort = "high";
    d.effort = normalizeAgentEffort(d.effort);
    delete S.config.assistProvider;
    delete S.config.assistModel;
    delete S.config.assistEffort;
  })();
  S.assistProvider = dshDefaultProviderRoute() || "deepseek-official";
  S.assistModel = dshDefaultModelValue();
  S.assistEffort = dshDefaultEffortValue();
  S.assistWorkspace = S.config.assistWorkspace || "";
  S.assistScope = S.config.assistScope === "global" ? "global" : "current";
  /* 助手侧「与画布无关」（Gate B）：全局偏好，与会话级同名开关各存各的 */
  S.assistCanvasFree = !!S.config.assistCanvasFree;
  S.assistW = clampAssistW(S.config.assistW || 320);
  S.agentSideW = clampAgentSideW(S.config.agentSideW || AGENT_SIDE_W_MIN);
  /* 应用开发界面三栏栏宽（开发页会话的左 / 中 / 右）：全局偏好，启动先按当前窗口夹一次
     （整页左导航固定 176px，不受这里影响） */
  if (typeof clampAppsColsW === "function") {
    S.appsDevSideW = clampAppsColsW("side", S.config.appsDevSideW);
    S.appsDevConvW = clampAppsColsW("conv", S.config.appsDevConvW);
  }
  /* 会话「计划」清单最小高度：默认即最小，把手可继续向上拖高（全局偏好，启动先夹一次） */
  S.agentPlanH = clampAgentPlanH(S.config.agentPlanH || PLAN_LIST_MIN_H);
  /* 右侧画布助手的对话 = 一条普通会话（本轮需求 · 拷问共识）：
     config 只留指针 assistSessionId，正文在 agent-sessions/<id>.json；
     老配置里那份 assistMessages 一次性迁成一条助手会话（q6），迁完删键。 */
  S.assistSessionId = String(S.config.assistSessionId || "");
  const legacyAssistMsgs = Array.isArray(S.config.assistMessages)
    ? S.config.assistMessages
    : [];
  delete S.config.assistMessages;
  /* 老配置里的助手台账键 + 那两枚全局开关（本轮需求 · 会话为主体）：
     台账只挂会话（st.tokenReport），纯净模式 / 先拷问只认会话字段（st.pure / st.grill）。
     这两类键读回来一律删掉，免得又被当成第二份真源。 */
  delete S.config.assistTokenReport;
  delete S.config.assistGrill;
  delete S.config.assistPure;
  S.assistMessages = [];
  let assistBoundSt = S.assistSessionId
    ? typeof agentSessionById === "function"
      ? agentSessionById(S.assistSessionId)
      : null
    : null;
  let assistMigrated = false;
  /* 旧键 assistMessages 只能迁一次：会话历史里已经有助手会话 = 当初那一次迁移早就做过了，
     盘上这份旧正文只是「顶层浅合并删不掉」的残留（bug：清空助手后重启，启动又照它迁出
     一条新助手会话，旧对话就「回来」了）。有历史时一律不迁，只把残留清掉。 */
  const assistHistoryHas =
    (Array.isArray(S.agentSessions) ? S.agentSessions : []).some((s) => s && s.assist);
  if (
    !assistBoundSt &&
    !assistHistoryHas &&
    legacyAssistMsgs.length &&
    typeof assistMigrateLegacy === "function"
  ) {
    /* 还没有指针 / 指针指向的会话已不在，但有旧历史：迁成一条可回看的助手会话 */
    assistBoundSt = assistMigrateLegacy(legacyAssistMsgs);
    if (assistBoundSt) {
      S.assistSessionId = String(assistBoundSt.id);
      assistMigrated = true;
    }
  }
  /* 老数据与重启回落（本轮需求）：助手会话的 canvasWfId 上面只做了规范化，
     **绝不因 assist 标识清空它** —— 它建立时绑的那张图就是它重启后的归属。
     没有 canvasWfId 的老会话也不在这里补一个：保持「未绑定」显示全局，等它
     第一次在画布上发言时由 assistEnsureSessionForSend 就地补绑。 */
  let assistCanvasGone = false;
  if (assistBoundSt && assistBoundSt.assist) {
    const boundId = String(assistBoundSt.canvasWfId || "").trim();
    if (boundId) {
      let wfListNow = null;
      try {
        wfListNow =
          window.api && typeof window.api.wfList === "function"
            ? await window.api.wfList()
            : null;
      } catch (_) {
        wfListNow = null;
      }
      /* 只有真拿到画布列表才下结论（列表里没有 = 那张画布已被删）：读盘失败时
         按原归属照绑，绝不因为一次 IPC 失败就把指针清掉。 */
      if (Array.isArray(wfListNow))
        assistCanvasGone = !wfListNow.some((w) => w && String(w.id) === boundId);
    }
  }
  if (assistBoundSt && (assistCanvasGone || assistBoundSt.assistEnded)) {
    /* 指针指着一条**所属画布已删**、或**用户已主动结束**（清空 / 新建一条）的助手会话：
       兜底为空白态，不套用前台画布、也不静默改绑到别的图（会话本身原样留在左栏
       可回看 / 删除；下一次输入会新建一条）。 */
    S.assistSessionId = "";
    S.assistMessages = [];
    if (S.config) S.config.assistSessionId = "";
    try {
      if (typeof persistAssistUi === "function") persistAssistUi();
    } catch (_) {}
  } else if (assistBoundSt) {
    if (!assistBoundSt._lcLoaded && typeof agentEnsureSessionBody === "function") {
      try {
        await agentEnsureSessionBody(assistBoundSt);
      } catch (_) {}
    }
    if (typeof assistBindSession === "function") assistBindSession(assistBoundSt);
    /* 迁移这件事必须立刻落到 config（新的指针 + 删掉旧键）：否则下次启动又迁一遍，
       左栏会攒出一串重复的助手会话。 */
    if (assistMigrated && typeof persistAssistUi === "function") persistAssistUi();
  } else {
    S.assistSessionId = "";
  }
  /* 旧键已经从内存里删掉了，必须真落盘一次（assistMessages 迁过 / 判定为残留都算）：
     不写回的话盘上那份还在，每次启动都要重新判一遍「这算不算旧历史」。 */
  if (legacyAssistMsgs.length && typeof persistAssistUi === "function") {
    try {
      persistAssistUi();
    } catch (_) {}
  }
  const [dc, vr] = await Promise.all([_bootDshProm, _bootVerProm, _bootPluginNodesProm]);
  if (dc && dc.workspaceFallback) S.dshWorkspaceFallback = dc.workspaceFallback;
  if (vr && vr.ok) S.appVersion = vr.version || "0.0.0";
  applyAgentDshVersion(vr && vr.ok ? vr.dsh : "");
  applyLogoSub();
  applyAuthorVersion();
  ensureDefaultProviders();
  await ensureWorkflow();
  renderWfTabs();
  /* 供应商目录懒加载(pi-ai + DeepSeek 官方)：目录只补「模型可选清单」，不给画布内容 ——
     所以它到达时**不再**整屏重绘一次（那正是启动第二次刷新的来源），只刷新会话面板里
     那几个模型下拉。首绘落点见下面 bootPaintDeferred 那段：数据没齐就交给首绘一起画。 */
  ensureProviderCatalog().then(() => {
    if (!S._bootSeen || bootPaintDeferred) return;
    if (S.config && S.config.view === "agent") {
      if (typeof renderAgentComposer === "function") renderAgentComposer();
    } else if (typeof fillAssistModelControls === "function") {
      fillAssistModelControls();
    }
  });

  $("#btnNewWf").onclick = newWorkflowDialog;
  $("#btnRenameWf").onclick = renameWorkflowDialog;
  $("#btnExport").onclick = exportWorkflowDialog;
  if ($("#btnStore")) $("#btnStore").onclick = openTemplateStore;
  if ($("#btnShowcase")) {
    $("#btnShowcase").onclick = () => {
      if (window.MTShowcase && typeof window.MTShowcase.toggle === "function") {
        window.MTShowcase.toggle();
      }
    };
  }
  if ($("#btnForum") && window.api && window.api.forumOpen) {
    $("#btnForum").onclick = async () => {
      const r = await window.api.forumOpen();
      if (r && r.ok) return;
      toast(I18n.t("打开失败：") + pluginErrText(r && r.error), "err");
    };
  }
  $("#btnImport").onclick = importWorkflowDialog;
  $("#btnDelWf").onclick = deleteWorkflowDialog;
  $("#btnSettings").onclick = openSettings;
  if ($("#btnTheme") && typeof toggleThemePanel === "function") $("#btnTheme").onclick = toggleThemePanel;
  if ($("#btnPlugins")) $("#btnPlugins").onclick = openAppPluginsDialog;
  /* 顶栏「工具库」＝直达工具库对话框（只管理本机已保存的工具 / 函数）；
     新建工具节点 / 函数节点的入口在画布右键菜单的「其他节点」二级菜单里（app.js canvasCreateMenuGroups） */
  if ($("#btnTools")) $("#btnTools").onclick = () => openToolsLibrary();
  /* 顶栏「工作流库」＝一颗节点层（封装好的工作流）的跨画布库（renderer/app-workflows.js）：
     插入当前画布 / 改名 / 删除 / 分享到工坊。节点层自己的头部菜单与右键里也有保存入口。 */
  if ($("#btnWorkflows")) $("#btnWorkflows").onclick = () => openWorkflowLibrary();
  /* 顶栏「素材库」＝跨画布的本机素材仓库（首次使用会先引导指定根目录）；
     左右栏对话框与全部库操作在 app-assets.js，素材节点「绑定」选择器复用同一份组件 */
  if ($("#btnAssets")) $("#btnAssets").onclick = () => openAssetsLibrary();
  /* 顶栏「性能」＝系统资源面板（renderer/app-perf.js + 主进程 perf-probe.js）：
     性能总览 + 「显存与本地模型」区块（就是原来的显存释放内容，渲染仍走
     renderer/app-vram.js 的 vramRenderPanel）+ CPU / 内存 / GPU / 磁盘 / 网络明细。
     画布本地模型节点运行前后的释放钩子在 app-nodes.js 的 runMediaGenSerial 包装里。 */
  if ($("#btnPerf") && typeof openPerfPanel === "function") $("#btnPerf").onclick = () => openPerfPanel();
  if ($("#btnGuide"))
    $("#btnGuide").onclick = () => {
      if (window.MTOnboarding && typeof window.MTOnboarding.toggleHub === "function") {
        window.MTOnboarding.toggleHub();
      }
    };
  $("#authorLink").onclick = openAuthorPopup;
  $("#btnToolWf").onclick = () => setView("workflow");
  $("#btnToolAgent").onclick = () => setView("agent");
  if ($("#btnTeam")) $("#btnTeam").onclick = () => setView("team");
  /* 研究（第 4 个视图）：入口对所有用户开放（显隐在 app-research.js 的 researchSyncEntry，
     已取消账号白名单）。 */
  if ($("#btnResearch"))
    $("#btnResearch").onclick = () => {
      setView("research");
    };
  /* 导演台（第 5 个视图，仅测试管理员 ms2308）：显隐与权限由 app-director.js 控制。 */
  if ($("#btnDirector"))
    $("#btnDirector").onclick = () => {
      setView("director");
    };
  /* 顶栏画布下拉（自绘菜单，见 app.js 的 wfPickToggle）：点按钮开合，点外部 / Esc 收起 */
  if ($("#wfPickBtn")) {
    $("#wfPickBtn").onclick = (ev) => {
      ev.stopPropagation();
      wfPickToggle();
    };
    document.addEventListener("click", (ev) => {
      const box = $("#wfPick");
      if (!box || box.contains(ev.target)) return;
      wfPickClose();
    });
    document.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape") wfPickClose();
    });
  }
  $("#btnUndo").onclick = undo;
  $("#btnRedo").onclick = redo;
  /* 顶栏「复制」（Ctrl+D）：就地完整克隆选中节点（等同复制 + 粘贴，落点在源节点右下各一格；
     与 Ctrl+V 同源的内容口径，但不写内部粘贴板）。
     与快捷键 Ctrl+D 同一入口 —— 键位在 renderer/app.js 的组合键分支里（app-keys.js
     只管单键，组合键一律不占）。 */
  const btnDupNode = $("#btnDupNode");
  if (btnDupNode)
    btnDupNode.onclick = () => {
      if (typeof duplicateNodesBeside === "function")
        duplicateNodesBeside(currentSelection());
    };
  $("#btnFit").onclick = fitCanvas;
  const btnCanvasShot = $("#btnCanvasShot");
  if (btnCanvasShot) btnCanvasShot.onclick = () => exportCanvasOverviewPng();
  const btnRunQueue = $("#btnRunQueue");
  if (btnRunQueue)
    btnRunQueue.onclick = () => {
      /* 条状按钮：点击展开 / 收起运行队列悬浮窗 */
      S._rqCollapsed = !S._rqCollapsed;
      updateRunQueuePanel();
    };
  $("#btnGroup").onclick = toggleGroupAction;
  const btnWrapSuper = $("#btnWrapSuper");
  /* 顶栏「节点层」：无单个节点层被选中时 = 框选合并；正好选中一颗普通节点层时
     = 二次点击 → 拆开它（内容移回外层 + 删除空壳）。分叉在 onWrapSuperButton 里。 */
  if (btnWrapSuper) btnWrapSuper.onclick = () => onWrapSuperButton();
  const btnAutoLayout = $("#btnAutoLayout");
  if (btnAutoLayout) btnAutoLayout.onclick = () => oneClickAutoLayout();
  const btnHideWires = $("#btnHideWires");
  if (btnHideWires) btnHideWires.onclick = () => toggleHideWires();
  /* 「查找」按钮：与 Ctrl+F 同一入口（顶栏「排版」与「隐藏线」之间） */
  const btnFind = $("#btnFind");
  if (btnFind) btnFind.onclick = () => {
    if (typeof openGlobalSearch === "function") openGlobalSearch();
  };
  /* 「隐藏线」记住上次状态（跨重启的视觉偏好，不入画布数据） */
  try {
    S.hideWires = localStorage.getItem(HIDE_WIRES_LS) === "1";
  } catch {
    S.hideWires = false;
  }
  applyWiresVisibility();
  /* 「简略」：同样记住上次状态（跨重启的渲染偏好，不入画布数据）。
     开机就生效 —— 上一次是为了跑本地视频模型关的图像预览，重开画布不该又全加载回来。 */
  const btnLean = $("#btnLean");
  if (btnLean) btnLean.onclick = () => toggleLeanCanvas();
  try {
    S.leanCanvas = localStorage.getItem(LEAN_CANVAS_LS) === "1";
  } catch {
    S.leanCanvas = false;
  }
  applyLeanCanvas();
  $("#btnSidebar").onclick = toggleSidebar;
  $("#sideFilter").addEventListener("input", renderSidebar);
  $("#wfName").addEventListener("input", (ev) => {
    if (!S.wf) return;
    S.wf.name = ev.target.value;
    renderStatus();
    renderWfTabs();
  });
  /* 弹窗一律 persistent：点蒙层（弹窗外部）**不**关闭，只走「取消 / 完成并关闭」/ ✕ / Esc。
     以前在蒙层上点一下就关，用户在窗里改了一半的输入会凭空丢掉；这条已升级为全应用
     开发原则（见 AGENTS.md「协作约定」），所以这里不再挂任何点外部收起的监听。 */
  /* 打字时不保存：仅当焦点移出输入控件后才落盘（避免保存触发重渲染导致失焦） */
  document.addEventListener("focusout", (ev) => {
    const t = ev.target;
    if (
      t &&
      (t.tagName === "INPUT" ||
        t.tagName === "TEXTAREA" ||
        t.tagName === "SELECT") &&
      S.wf
    ) {
      clearTimeout(S.saveTimer);
      persist();
    }
    /* 焦点守卫闸：编辑结束（焦点移出）→ 把被推迟的那一拍画布重绘补上 */
    if (typeof flushDeferredCanvasFocus === "function") {
      setTimeout(() => {
        try {
          flushDeferredCanvasFocus();
        } catch (_) {}
      }, 0);
    }
  });
  /* 输入法组合态（本次需求 · 保存后失焦）：组合期间一律不重建画布 —— 重建会打断拼音
     组合（正在拼的那个字丢掉）。组合结束由 compositionend 摘标记，同一拍补重绘（收尾在
     flushDeferredCanvasFocus 里做，与失焦同一条补拍路径）。 */
  S._canvasImeComposing = false;
  document.addEventListener("compositionstart", (ev) => {
    const t = ev && ev.target;
    if (!t) return;
    /* 判据与焦点守卫闸同一份（canvasStageFieldEl 一路走到根，不设层数上限：
       深层输入框上若漏判，组合期间照样会重建画布，正在拼的那个字就丢了） */
    if (typeof canvasStageFieldEl === "function") {
      if (canvasStageFieldEl()) S._canvasImeComposing = true;
      return;
    }
    let el = t;
    for (let i = 0; i < 10 && el; i++) {
      if (el.id === "stage") {
        S._canvasImeComposing = true;
        return;
      }
      el = el.parentElement || el.parentNode || null;
    }
  });
  document.addEventListener("compositionend", () => {
    S._canvasImeComposing = false;
    if (typeof flushDeferredCanvasFocus === "function") {
      setTimeout(() => {
        try {
          flushDeferredCanvasFocus();
        } catch (_) {}
      }, 0);
    }
  });
  window.addEventListener("blur", () => {
    cancelDrag();
    flushNow();
  });
  window.addEventListener("beforeunload", flushNow);
  window.addEventListener("click", hideCtx);
  window.addEventListener("contextmenu", hideCtx);

  bindCanvas();
  bindCanvasAxis();
  bindMediaBackendListeners();
  bindNetMessageListener();
  /* 应用插件目录缓存（菜单可见性 / remotion 节点警示条）；插件对话框增删后再刷 */
  refreshAppPluginsCache().catch(() => {});
  /* 第一帧：这里只记账（数据齐了统一画一次，见上方「启动首绘闸门」） */
  paintBootFrame();
  /* MTNode 启动：让当前画布处于监听模式的接收节点自动进入监听状态 */
  autoListenNetRecvNodes(true).catch(() => {});
  try { ensureMediaBackendProbesForWorkflow({ reset: true }); } catch {}
  /* 智能会话控件绑定 */
  {
    const wsInput = $("#agentWsInput");
    if (wsInput) {
      wsInput.addEventListener("change", () => {
        /* 统一入口（标脏 + session:patch 改会话文件本体）：会话没读回正文时，
           光 persistAgentSession 会被落盘层整条跳过，用户填的目录就落不了盘 */
        agentSetSessionWorkspace(agentSessionState(), wsInput.value.trim());
        persistAgentSession();
      });
    }
    const wsBr = $("#agentWsBrowse");
    if (wsBr) fillWorkspaceBrowseIcon(wsBr);
    if (wsBr && wsInput)
      wsBr.onclick = () => {
        pickFolder(wsInput, (p) => {
          agentSetSessionWorkspace(agentSessionState(), p);
          persistAgentSession();
        });
      };
    const wsOpen = $("#agentWsOpen");
    if (wsOpen && wsInput)
      wsOpen.onclick = () => {
        openWorkspaceFolder(
          wsInput.value ||
            (agentSessionState() && agentSessionState().workspace) ||
            "",
        );
      };
    const sideFilter = $("#agentSideFilter");
    if (sideFilter)
      sideFilter.addEventListener("input", () => renderAgentSessionSidebar());
    /* 会话改名:双击会话列表内的会话名称 → 行内编辑(事件委托,渲染重建后仍有效)
       注意:会话列表只存在于会话视图的 #agentSideList,画布边栏 #sideTree 不再承载会话行 */
    for (const sel of ["#agentSideList"]) {
      const sc = $(sel);
      if (!sc) continue;
      sc.addEventListener("dblclick", (ev) => {
        if (!ev.target || !ev.target.closest) return;
        if (ev.target.closest(".side-sess-btns") || ev.target.closest(".side-sess-status")) return;
        const nameEl = ev.target.closest(".side-sess-name");
        if (!nameEl) return;
        const rowEl = nameEl.closest(".side-sess");
        const sid = rowEl && rowEl.dataset.sid;
        if (!sid) return;
        const s = agentSessions().find((x) => x.id === sid);
        if (s) startSessionTitleEdit(s, nameEl);
      });
    }
    const mt = $("#agentModelTrigger");
    if (mt)
      mt.onclick = () => {
        const el = $("#agentModelMenu");
        if (!el) return;
        if (el.hidden) { el.dataset.pane = "root"; buildAgentModelMenu(); openAgentMenu("agentModelMenu"); }
        else closeAgentMenus();
      };
    const ct = $("#agentCmdTrigger");
    if (ct)
      ct.onclick = async () => {
        const el = $("#agentCmdMenu");
        if (!el) return;
        if (el.hidden) { await buildAgentCmdMenu(); openAgentMenu("agentCmdMenu"); }
        else closeAgentMenus();
      };
    const tt = $("#agentToolsTrigger");
    if (tt)
      tt.onclick = () => {
        const el = $("#agentToolsMenu");
        if (!el) return;
        if (el.hidden) { buildAgentToolsMenu(); openAgentMenu("agentToolsMenu"); }
        else closeAgentMenus();
      };
    /* 「模式」chip：会话级开关的收纳口（先拷问需求 + 纯净模式 + 自动续跑 + 显示思考），
       与「工具」chip 同款下拉。各枚开关的点击处置仍在各自模块（app-assist.js 的
       agentModeEntryOf / app-longrun.js 的 toggleAuto），这里只管开合这只菜单。 */
    const mdt = $("#agentModeTrigger");
    if (mdt)
      mdt.onclick = () => {
        const el = $("#agentModeMenu");
        if (!el) return;
        if (el.hidden) { buildAgentModeMenu(); openAgentMenu("agentModeMenu"); }
        else closeAgentMenus();
      };
    /* 助手栏「模式」chip（本次需求）：与会话侧同一个构件，开合走 openAssistModeMenu ——
       它除了建菜单，还要按「模式」按钮现算落点（app-assist.js 的 placeAssistModeMenu：
       优先向下、左对齐按钮、不超出助手栏），否则复用会话侧 CSS 的 bottom:calc(100% - 8px)
       会把整块菜单顶到助手栏上边界之外。 */
    const amt = $("#assistModeTrigger");
    if (amt)
      amt.onclick = () => {
        const el = $("#assistModeMenu");
        if (!el) return;
        if (el.hidden) openAssistModeMenu();
        else closeAgentMenus();
      };
    /* 会话「与画布无关」chip 已随本次需求移除（改为按消息自动判定，见 app-assist.js 的
       agentCanvasTurnRelated）：chip 与它上面那段 onclick 都不再存在，这里不留空绑定。 */
    const wt = $("#agentWsTrigger");
    if (wt)
      wt.onclick = () => {
        const wsInput = $("#agentWsInput");
        if (wsInput) pickFolder(wsInput, (p) => {
          agentSetSessionWorkspace(agentSessionState(), p);
          persistAgentSession();
          renderAgentSession();
          renderAgentSessionSidebar();
        });
      };
    /* 「规划」仍只有 /plan 命令入口（那枚 chip 按上一轮需求撤走，不再绑定）。
       「压缩」这一枚本轮以新形态回来（本次开发需求）：#agentCompactBtn = 手动压一次
       （确认卡在 app-assist.js 的 agentCompact 里，与手敲 /compact 同一条链）；
       #agentCompactViewBtn = 看最近一次压缩产出的摘要全文（压过才出现）。 */
    const cpb = $("#agentCompactBtn");
    if (cpb) cpb.onclick = () => void agentCompact();
    const cvb = $("#agentCompactViewBtn");
    if (cvb) cvb.onclick = () => openCompactSummaryPop();
    const rpb = $("#agentRunPlanBtn");
    if (rpb) rpb.onclick = () => agentExecutePlan();
    document.addEventListener("mousedown", (ev) => {
      /* 只收会话输入框那一族：助手栏「模式」菜单是常驻设置浮层（不点外部关闭），
         它的开合由 #assistModeTrigger 与 Esc 负责（见 app-assist.js openAssistModeMenu）。 */
      if (!ev.target.closest(".agent-composer")) closeComposerMenus();
    });
    const presetSel = $("#agentPresetSel");
    if (presetSel)
      presetSel.onchange = () => {
        agentSessionState().preset = presetSel.value;
        persistAgentSession();
      };
    const modelSel = $("#agentModelSel");
    if (modelSel)
      modelSel.onchange = () => {
        agentSessionState().model = modelSel.value;
        persistAgentSession();
      };
    const sideBtn = $("#agentSidebarBtn");
    if (sideBtn) sideBtn.onclick = toggleSidebar;
    const effortSel = $("#agentEffortSel");
    if (effortSel)
      effortSel.onchange = () => {
        agentSessionState().effort = effortSel.value;
        persistAgentSession();
      };
    const newBtn = $("#agentNew");
    if (newBtn)
      newBtn.onclick = async () => {
        newAgentSession();
        await persistAgentSession();
        renderAgentSession();
        toast(I18n.t("已新建会话"), "ok");
      };
    /* 左栏标题「DeepSeek Harness + 版本」是纯文字：点了**不**新建会话
       （新建只走旁边的 ＋ #agentNew）。早前这里把 newBtn.onclick 挂到标题上，
       用户点标题本意是选文字 / 无动作，却凭空开出一个新会话。 */
    const logoEl = $("#agentLogo");
    if (logoEl) {
      logoEl.onclick = null;
      logoEl.removeAttribute("title");
      logoEl.removeAttribute("data-i18n-title");
    }
    const inp = $("#agentInput");
    /* 输入框清空后立刻把高度收回来（renderer/app-grow-input.js 的「发送后回落到基线」）。
       模块自己有一条 250ms 兜底比对，但发送是用户最在意的一瞬，不等那一拍。 */
    const growTick = (el) => {
      try {
        if (el && window.MTGrowInput && MTGrowInput.refresh) MTGrowInput.refresh(el);
      } catch (_) {}
    };
    /* 真正干活的那一发（async：忙时要等用户在裁决卡上点一下）。
       opts.steer = 这一发按「直接插话」走，跳过裁决卡（Alt+Enter / Alt+Ctrl+Enter）。 */
    const doSendNow = async (opts) => {
      const st = agentSessionState();
      const live = liveNodeForSession(st);
      const raw = inp ? String(inp.value || "") : "";
      const t = raw.trim();
      const forceSteer = !!(opts && opts.steer);
      /* 输入框留空也能发出去的唯一情形：这一条会话里已经有写好字的批注（用户口径 ·
         本次需求「当存在批注时，输入框可以为空并发送」）。批注只在发送那一瞬由
         app-annotate.js 的 takeForSend 拼进消息，所以这里只问「有没有待发的批注」，
         一个字都不往输入框里插。运行中同理：空框 + 有批注 = 排队，而不是「终止」。 */
      const annoPending =
        !!st &&
        !!window.SessionAnnotate &&
        typeof SessionAnnotate.pendingCount === "function" &&
        SessionAnnotate.pendingCount(st) > 0;
      /* 开发页（renderer/app-apps-dev.js）的首轮优先：它的输入框就是这一只，首轮输入
         等同「在该应用的开发节点上点开发并提交」（新建绑定会话 + 契约注入），由开发页
         接管这一发 —— 不受「当前活动会话正忙 → 进它的发送队列」影响（那会话可能压根
         不是这个应用的）。返回 false = 不是首轮 / 开发页没开着 → 走下面的原路。 */
      if (
        t &&
        typeof appsDevComposerSend === "function" &&
        appsDevComposerSend(raw)
      ) {
        if (inp) inp.value = "";
        st._draft = "";
        growTick(inp);
        return;
      }
      if (st.running || live) {
        /* 会话未结束又发消息 → 进「发送队列」，绝不打断前面的任务。
           只有输入框为空时点 ■ 才是「终止本轮」（节点绑定则终止该节点）；
           空框但还有待发批注时不算空 —— 那一发是排队发送。 */
        if (!t && !annoPending) {
          if (live) {
            stopNode(live);
            return;
          }
          /* 会话视图里的 ■ 与左下角运行队列同一条口径（app.js stopSessionRuns）：
             除了作废并取消自己那一轮，还顺手停掉正在跑的计划并行组
             （并行组里每个子任务各有 runKey，只 cancel agent:<id> 停不掉它们）。 */
          if (typeof stopSessionRuns === "function") stopSessionRuns(st);
          else {
            st._cancelled = true;
            dshCancelActive("agent:" + st.id);
          }
          return;
        }
        /* 忙时发送不再静默入队，先问一句「排队 or 即时插话」
           （卡片与裁决都在 renderer/app-assist.js 的 agentBusySendAsk / agentBusySendApply）。
           两条免询问的快捷路径（其余一律弹卡）：
             ① Alt+Enter（发送语义下）/ Alt+Ctrl+Enter → 直接插话；
             ② 正文以 /btw 开头（大小写不敏感，含中文顿号「、btw」）→ 剥掉前缀后直接插话。
           这样 /btw 那一段也不会被斜杠命令 / 技能解析吃掉（剥前缀在 agentSessionSend 里同源）。 */
        const btw = busySendBtw(raw);
        const body = btw.hit ? btw.body : raw;
        /* "/btw" 后面一个字都没有、又没有待发批注 = 这一发没有内容：什么都不做，正文留在框里 */
        if (!String(body || "").trim() && !annoPending) return;
        let decision = "steer";
        if (!forceSteer && !btw.hit) {
          try {
            decision = await agentBusySendAsk(st, body);
          } catch (_) {
            /* 卡片这一侧出任何岔子都不许把这句话卡在半路：退回旧口径（排队，本轮跑完再发） */
            decision = "queue";
          }
        }
        /* null = 用户取消：什么都不发，输入框正文与草稿原样留着（卡片从不碰 value） */
        if (!decision) return;
        if (inp) inp.value = "";
        st._draft = "";
        growTick(inp);
        await agentBusySendApply(st, body, decision, { sessionId: st.id });
        paintAgentSendState();
        return;
      }
      if (!t && !annoPending) return;
      /* 空闲这一发就是普通一轮消息（Alt+Enter / /btw 在这里没有「本轮」可插，行为与
         直接按发送一致；/btw 前缀由 agentSessionSend 在忙判据之前剥掉）。
         唯一的例外照上面那条来："/btw" 后面一个字都没有、又没有批注 = 这一发没有内容，
         什么都不做，正文留在框里。 */
      const idleBtw = busySendBtw(raw);
      if (idleBtw.hit && !idleBtw.body.trim() && !annoPending) return;
      /* 与上面那条分支同口径（inp 可能取不到：视图搬家 / 首帧之前） */
      if (inp) inp.value = "";
      st._draft = "";
      growTick(inp);
      agentSessionSend(raw);
    };
    /* 对外的 doSend：三个入口（Enter / Ctrl+Enter / ↑ #agentSend）共用这一只，行为不可能分叉。
       内部是 async 的（忙时要等裁决卡），所以这里必须自己兜住异常 —— 否则一次卡片事故就是
       一个没人接的 rejected Promise，输入区看着像卡死。 */
    const doSend = (opts) => {
      let p;
      try {
        p = doSendNow(opts);
      } catch (e) {
        p = Promise.reject(e);
      }
      return Promise.resolve(p).catch((e) => {
        try {
          toast(I18n.t("发送失败：") + String((e && e.message) || e), "err");
        } catch (_) {}
      });
    };
    if (inp) {
      inp.addEventListener("input", () => {
        slashTick(inp, "agent");
        /* 输入即记草稿（app-assist.js 的 agentDraftTick）：未发完的字不能只活在 DOM 里 ——
           任何一次整页重绘 / 自动选会话 / 关页回收都要能按视图键把它找回来。 */
        try {
          if (typeof agentDraftTick === "function") agentDraftTick();
        } catch (_) {}
        paintAgentSendState();
      });
      inp.addEventListener("compositionend", () => slashTick(inp, "agent"));
      inp.addEventListener("keydown", (ev) => {
        if (slashKey(inp, ev)) return;
        const sendOnEnter =
          !S.config.dsh || S.config.dsh.chatEnter !== "newline";
        /* Alt+Enter（发送语义下）/ Alt+Ctrl+Enter（回车换行语义下）= 跳过「排队 or 插话」
           那张裁决卡，直接插话。这一发与 Enter 走的是同一个 doSend，只多带一个 steer 位。 */
        const steer = !!ev.altKey;
        if (sendOnEnter) {
          if (ev.key === "Enter" && !ev.shiftKey) {
            ev.preventDefault();
            doSend({ steer });
          }
        } else if (ev.key === "Enter" && ev.ctrlKey) {
          ev.preventDefault();
          doSend({ steer });
        }
      });
    }
    const sendBtn = $("#agentSend");
    if (sendBtn) sendBtn.onclick = doSend;
  }
  /* 右侧画布助手 */
  {
    setAssistOpen(S.assistOpen, false);
    applyAssistWidth(S.assistW, false);
    bindAssistResize();
    /* 会话左栏宽度：启动夹取一次 + 绑拖拽把手 */
    applyAgentSideWidth(S.agentSideW, false);
    bindAgentSideResize();
    /* 会话窗：滚轮落在主会话列两侧的空白也能上下滚动会话（app-assist.js） */
    bindAgentPaneWheelScroll();
    /* 会话正文字号档位：Ctrl（⌘）+ 滚轮调档 + 右下角档位提示 + 滚动锚点（app-assist.js） */
    bindConvFontWheel();
    /* 会话正文字号档位（真源 = config.json 的 convFontLevel，0–9）：首绘前就把
       --conv-scale 写到 <html>，否则会话会先按旧字号排一遍再跳（app-assist.js） */
    applyConvFontLevel(S.config.convFontLevel, false);
    /* 会话「计划」清单最小高度：把夹好的值写进 #agentPlan 的 --ap-h（把手在 app-plan.js 渲染） */
    applyAgentPlanH(S.agentPlanH, false);
    bindOpenableContentClicks();
    bindYamlViewerIpc();
    bindMdViewerIpc();
    setAssistLive2d(false, false); /* Live2D 入口已隐藏，占位默认关闭 */
    const aBtn = $("#btnAssist");
    if (aBtn) aBtn.onclick = toggleAssist;
    const aBtn2 = $("#btnAssistAgent");
    if (aBtn2) aBtn2.onclick = toggleAssist;
    const aClose = $("#btnAssistClose");
    if (aClose) aClose.onclick = () => setAssistOpen(false);
    /* 头部那颗按钮现在就叫「清空」（原名「新建一条」）：同一件事只有一个入口 ——
       结束当前这条助手会话（正文立刻清空、落盘 assistEnded，重启不再自动绑回），
       旧会话只留在左栏会话历史里可回看，下一次输入时新建。 */
    const presetSel = $("#assistPresetSel");
    if (presetSel)
      presetSel.onchange = () => {
        /* 预设以**会话字段**为唯一真源（共识 q7）：助手栏的下拉就是改当前那条助手会话；
           还没会话时 assistOptSet 只更新播种镜像，新建时按它下发。 */
        if (typeof assistOptSet === "function")
          assistOptSet("preset", presetSel.value);
        else S.assistPreset = presetSel.value;
        persistAssistUi();
      };
    const effortSel = $("#assistEffortSel");
    if (effortSel)
      effortSel.onchange = () => {
        /* 思考强度同样跟会话走（共识 q7），同时写「设置 · 默认模型」那一格作新建播种值。 */
        const ef =
          typeof normalizeAgentEffortForRoute === "function"
            ? normalizeAgentEffortForRoute(
                effortSel.value,
                typeof assistOpt === "function" ? assistOpt("provider") : "",
              )
            : normalizeAgentEffort(effortSel.value);
        if (typeof assistOptSet === "function") assistOptSet("effort", ef);
        else S.assistEffort = ef;
        S.config.dsh.effort = ef;
        persistAssistUi();
      };
    /* 助手栏「上下文压缩」档位（本次需求 · 思考强度下一行）：与「设置 · 智能能力」同一份值，
       写回走 app-assist.js 的 applyAssistCompactChoice（落盘后由 main.js 改写 dsh 组合行） */
    const compactSel = $("#assistCompactSel");
    if (compactSel)
      compactSel.onchange = () => applyAssistCompactChoice(compactSel.value);
    /* 自定义档的触发线输入框（本次需求第三处入口）：写回走 applyAssistCompactTrigger
       （越界拒绝并提示），拒绝时把框里的值回填成当前生效值 */
    const compactCustomInput = $("#assistCompactCustomInput");
    if (compactCustomInput)
      compactCustomInput.onchange = () => {
        if (!applyAssistCompactTrigger(compactCustomInput.value))
          syncCompactCustomInput(compactCustomInput);
      };
    /* 「压缩后的大小」两个可调量（本次需求）：保留的最近原文 / 摘要输出上限。
       写回走 applyAssistCompactLimit（留空 = 跟随档位默认，越界拒绝并提示），
       拒绝时把框里的值回填成当前生效值。 */
    const compactRetainInput = $("#assistCompactRetainInput");
    if (compactRetainInput)
      compactRetainInput.onchange = () => {
        if (!applyAssistCompactLimit("retain", compactRetainInput.value)) syncCompactLimitInputs();
      };
    const compactSummaryInput = $("#assistCompactSummaryInput");
    if (compactSummaryInput)
      compactSummaryInput.onchange = () => {
        if (!applyAssistCompactLimit("summary", compactSummaryInput.value)) syncCompactLimitInputs();
      };
    const scopeSel = $("#assistScopeSel");
    if (scopeSel && !scopeSel._bound) {
      scopeSel._bound = true;
      scopeSel.onchange = async () => {
        const next = scopeSel.value === "global" ? "global" : "current";
        if (next === "global" && S.assistScope !== "global") {
          const ok = await confirmDialog(
            I18n.t(
              "该操作允许助手参考其他画布内容，当画布较多时可能导致速度较慢。确定切换为「全局」？",
            ),
            { title: I18n.t("工作范围") },
          );
          if (!ok) {
            fillAssistScopeControl();
            return;
          }
        }
        S.assistScope = next;
        persistAssistUi();
        updateAssistScopeChrome();
        fillAssistScopeControl();
        syncAssistWorkspaceChrome();
        renderAssistPanel();
      };
    }
    /* 助手「与画布无关」按钮已随本次需求移除（改为按消息自动判定，见 app-assist.js 的
       agentCanvasTurnRelated）：原来这里那段 cfBtn.onclick（切档 + 落盘 + 重绘）一并删掉。 */
    const wsInput = $("#assistWsInput");
    if (wsInput)
      wsInput.addEventListener("change", () => {
        if (assistWorkspaceLocked()) {
          syncAssistWorkspaceChrome();
          return;
        }
        S.assistWorkspace = wsInput.value.trim();
        persistAssistUi();
      });
    const wsBr = $("#assistWsBrowse");
    if (wsBr) fillWorkspaceBrowseIcon(wsBr);
    if (wsBr && wsInput)
      wsBr.onclick = () => {
        if (assistWorkspaceLocked()) return;
        pickFolder(wsInput, (p) => {
          if (assistWorkspaceLocked()) return;
          S.assistWorkspace = p;
          persistAssistUi();
        });
      };
    const wsOpen = $("#assistWsOpen");
    if (wsOpen && wsInput)
      wsOpen.onclick = () => {
        openWorkspaceFolder(
          assistDisplayWorkspace() ||
            wsInput.value ||
            S.assistWorkspace ||
            wfWorkspace() ||
            "",
        );
      };
    const aInp = $("#assistInput");
    const doAssistSend = () => {
      /* 运行态只认会话（共识 q2/q4）：这一轮无论从助手栏还是会话视图发起，
         按钮在这两种情况下都必须是「■ 终止」，否则点了会当发送处理。 */
      const bst =
        typeof assistBoundSession === "function" ? assistBoundSession() : null;
      const running =
        !!S.assistRunning ||
        (bst && typeof sessionIsRunning === "function" && sessionIsRunning(bst));
      if (running) {
        assistStop();
        return;
      }
      const t = aInp ? aInp.value : "";
      /* 与 #agentInput 同一口径：输入区上方已有写好字的批注时，输入框可以留空照样发
         （用户口径 · 本次需求）。批注正文由发送链里的 takeForSend 拼进消息。 */
      const annoPending =
        !!bst &&
        !!window.SessionAnnotate &&
        typeof SessionAnnotate.pendingCount === "function" &&
        SessionAnnotate.pendingCount(bst) > 0;
      if (!String(t).trim() && !annoPending) return;
      if (aInp) aInp.value = "";
      /* 清空即收高度（与 #agentInput 同一口径：发送后回落到基线，见 app-grow-input.js） */
      try {
        if (aInp && window.MTGrowInput && MTGrowInput.refresh) MTGrowInput.refresh(aInp);
      } catch (_) {}
      /* 助手栏的发送走会话那条链（本轮需求 · 单一根源，见 assistPanelSend） */
      if (typeof assistPanelSend === "function") assistPanelSend(t);
      else assistSend(t);
    };
    if (aInp) {
      aInp.addEventListener("input", () => slashTick(aInp, "assist"));
      aInp.addEventListener("compositionend", () => slashTick(aInp, "assist"));
      aInp.addEventListener("keydown", (ev) => {
        if (slashKey(aInp, ev)) return;
        const sendOnEnter =
          !S.config.dsh || S.config.dsh.chatEnter !== "newline";
        if (sendOnEnter) {
          if (ev.key === "Enter" && !ev.shiftKey) {
            ev.preventDefault();
            doAssistSend();
          }
        } else if (ev.key === "Enter" && ev.ctrlKey) {
          ev.preventDefault();
          doAssistSend();
        }
      });
    }
    const aSend = $("#assistSend");
    if (aSend) aSend.onclick = doAssistSend;
    renderAssistPanel();
  }
  /* 视图与左侧栏互斥：先把整套视图外壳落定，让 CSS 硬闸从首帧起生效 */
  const rawBootView = (S.config && S.config.view) || "workflow";
  const bootView =
    rawBootView === "director" &&
    !(window.MTDirector && typeof window.MTDirector.isAllowed === "function" && window.MTDirector.isAllowed())
      ? "workflow"
      : rawBootView;
  /* S.view = 「现在是哪个视图」的唯一真源，必须在这儿就落定：下面那句 setView 只给
     agent / team 调（启动期视图外壳由 applyViewChrome 落定，不再多跑一遍 renderCanvas），
     于是一路 boot 进画布的用户 S.view 一直是 undefined —— 而 canvasPasteFromClipboard 开头的
     `if (S.view !== "workflow") return;` 读的正是它，画布 Ctrl+V 被整条吃掉：
     Ctrl+C 有「已复制 N 个节点」的提示、Ctrl+V 却毫无反应（本轮修的 bug：复制节点后粘不出来）。
     这里落定后，S.view 与 body 上的视图类同源，视图切换仍由 setView 收口。 */
  S.view = bootView;
  /* 视图外壳（面板显隐 / body 视图类 / 顶栏高亮 / 画布边栏）一次写齐 —— 与运行期切视图
     共用 applyViewChrome()。以前这里只补了 body 上的视图类：上次关在会话（或团队）视图的
     用户开机后 #wfWrap 仍是初值可见、#agentPane 仍是 display:none，画面上是画布而 S.view
     说 agent，点画布工具条那枚 ☰ 只会弹「会话视图不使用画布边栏」（用户报的 bug）。 */
  if (typeof applyViewChrome === "function") applyViewChrome(bootView);
  else {
    document.body.classList.toggle("view-agent", bootView === "agent");
    document.body.classList.toggle("view-team", bootView === "team");
    document.body.classList.toggle("view-workflow", bootView === "workflow");
  }
  const bootToAgentOrTeam = bootView === "agent" || bootView === "team";
  /* 会话 / 团队视图把右侧画布助手栏收掉（与 setView 同口径；不持久化，回画布仍按用户偏好） */
  if ((bootToAgentOrTeam || bootView === "research" || bootView === "director") && typeof setAssistOpen === "function")
    setAssistOpen(false, false);
  /* 启动期先把视图切过去，但**别**在这里拆建 DOM：setView 对 agent / team 会各画一遍
     （renderAgentSession / renderTeamPane），紧接着下面那句首绘还要整屏再画一遍 ——
     那正是「刷新两次」的另一半来源。视图外壳上面已落定，这里让首绘一次性画齐。
     （S._bootSeen 为假 = 还在启动这一段；运行期切视图照旧走 setView。） */
  if (bootToAgentOrTeam && S._bootSeen) setView(bootView);
  else if (!bootToAgentOrTeam && typeof applySidebarVisibility === "function")
    applySidebarVisibility();
  applyTheme((S.config && S.config.theme) || "skeuo-dark");
  /* 首绘落点：到此为止「画布 / 视图与主题 / 服务商目录」都齐了 —— 一帧画一次，
     中间那些被记下的整屏重绘请求（bootPaintDeferred）在这里一并结清，不再画第二遍。
     闸门随后永久打开（S._bootSeen）：此后 renderAll 一律照常真画。 */
  S._bootSeen = true;
  renderAll();
  bootPaintDeferred = false;
  /* 首绘的另一半：会话 / 团队视图自己的内容（renderAll 只画了画布那一层）。
     跳过 setView 之后这两块以前没人画 —— 面板一显示就是空白（会话列表与正文全空）。 */
  if (bootView === "agent" && typeof renderAgentSession === "function")
    renderAgentSession();
  else if (bootView === "team" && typeof renderTeamPane === "function")
    renderTeamPane();
  else if (bootView === "research") {
    /* 研究视图（第 4 个视图）：首绘之后按当前画布装载 research/ 目录。
       研究视图已对所有用户开放（入口显隐在 app-research.js 的 researchSyncEntry），
       带 view=research 的旧配置启动时直接装载即可。 */
    try {
      if (window.MTResearch && typeof window.MTResearch.enter === "function")
        window.MTResearch.enter();
    } catch (_) {}
  } else if (bootView === "director") {
    try {
      if (window.MTDirector && typeof window.MTDirector.enter === "function")
        window.MTDirector.enter();
    } catch (_) {}
  }
  /* 首次使用引导：本机一个「带 Key 的文本服务商」都没有（新装 / 刚清掉 DeepSeek Key）
     → 首绘落定后弹一次图文引导窗（renderer/app-deepseek-onboard.js，persistent，可「稍后配置」）。
     需求：进应用时**只显示第一次** —— 弹过的那次把 config.dsGuideSeen 落盘，之后开
     机不再自动弹；「调用官方 DeepSeek API 且没 Key」那条闸（dsEnsureModelReady /
     主进程 ds:needKey）不受影响，仍然每次调用都弹。 */
  try {
    const bootProvs = (S.config && Array.isArray(S.config.providers)) ? S.config.providers : [];
    const bootHasTextKey = bootProvs.some(
      (p) => p && p.type === "text_openai" && String(p.apiKey || "").trim(),
    );
    /* 余额中转兜底：中转可用（已登录 + 余额 > 0 + 没被 blocked）就不弹这张海报
       （判据见 renderer/app-deepseek-onboard.js 的 relayUsableNow，与调用路径同一口径） */
    const bootRelayOk =
      typeof relayUsableNow === "function" && relayUsableNow();
    if (!bootHasTextKey && !bootRelayOk && typeof dsOpenBootGuide === "function")
      dsOpenBootGuide();
  } catch (_) {}
  ensureTimerScheduler();
  /* 会话正文的后台空闲补读（懒加载的第二条腿，见 app-assist.js agentWireBodyBackfill）：
     首屏已经按索引画完了，这一步只是趁空闲把还没读回来的会话分批读进内存 ——
     这样「用到才读」的首次打开不再现读一份几 MB 的文件，全局搜索也不必等它。
     幂等、可失败：读不到就当没这回事，按需路径仍然保证功能正确。 */
  if (typeof agentWireBodyBackfill === "function") {
    try {
      agentWireBodyBackfill();
    } catch (_) {}
  }
  /* 中转凭据提示（renderer/app-relay-auth.js）：登录态一就绪就按主进程的凭据状态
     决定要不要亮顶部那条横幅（凭据解不开 / 存不住、快到期时亮）——
     没有它，用户会在「看起来还登录着」的状态下反复撞「缺少或已失效的中转 Key」401。
     「登录着但本机还没有独立中转票」那条过渡态提示已按要求移除（票由客户端自动领）。 */
  if (typeof MtRelayAuth !== "undefined" && MtRelayAuth.init) {
    try {
      MtRelayAuth.init();
    } catch (e) {}
  }
  /* 顶栏「数据不落应用文件夹」警示：启动后做一次只读体检（主进程 app:dataAudit），
     只在真的查到命中时才亮红字；失败静默不显示（见本文件 paintAppDirWarn）。 */
  bindAppDirWarnClick();
  checkAppDirWarn();
  /* 画布底部「建造面板」（renderer/app-canvas-dock.js）：首帧之后再挂 —— 它要按 toStage
     量画布矩形来建菜单快照，此时 #stage / #canvas 的布局已经落定。总开关在 S.config.canvasDock。 */
  if (window.CanvasDock && typeof CanvasDock.mount === "function") {
    try {
      CanvasDock.mount();
    } catch (e) {
      console.warn("[canvas-dock] mount failed", e);
    }
  }
  try {
    if (window.MTTopbarConfig && typeof window.MTTopbarConfig.apply === "function") {
      window.MTTopbarConfig.apply();
    }
  } catch (_) {}
  try {
    if (window.MTOnboarding && typeof window.MTOnboarding.init === "function") {
      window.MTOnboarding.init();
    }
  } catch (_) {}
  try {
    if (window.MTShowcase && typeof window.MTShowcase.restoreOnBoot === "function") {
      window.MTShowcase.restoreOnBoot();
    }
  } catch (_) {}
  setTimeout(() => {
    void autoResumeInflightCloudTasks();
  }, 1200);
}

/* ── 重启后自动续接运行中的云端任务（导演台 + 画布，不重新提交、不重复计费）── */
async function autoResumeInflightCloudTasks(opts) {
  try {
    if (!window.api || typeof window.api.cloudTasksList !== "function") return;
    const o = opts && typeof opts === "object" ? opts : {};
    const r = await window.api.cloudTasksList();
    if (!r || !r.ok || !Array.isArray(r.tasks) || !r.tasks.length) return;
    const needsRelay = r.tasks.some((t) => t && String(t.providerId || "") === "mtnode-relay");
    if (needsRelay && window.MtRelay && typeof window.MtRelay.flush === "function") {
      try {
        await window.MtRelay.flush();
      } catch (_) {}
    }
    const cfgProvs = (typeof S !== "undefined" && S && S.config && Array.isArray(S.config.providers)) ? S.config.providers : [];
    const hasRelayCard = cfgProvs.some((p) => p && (p.id === "mtnode-relay" || p.source === "mtnode-relay"));
    if (needsRelay && !hasRelayCard && !window.__mtAutoResumeRelayHooked) {
      window.__mtAutoResumeRelayHooked = true;
      const retryLater = () => {
        setTimeout(() => {
          void autoResumeInflightCloudTasks({ fromRelayReady: true });
        }, 300);
      };
      if (window.MtRelay && typeof window.MtRelay.onChange === "function") {
        window.MtRelay.onChange((kind) => {
          if (kind === "synced") retryLater();
        });
      }
      if (window.MTNodeAuth && typeof window.MTNodeAuth.onChange === "function") {
        window.MTNodeAuth.onChange((st) => {
          if (st && st.signedIn) retryLater();
        });
      }
    }
    const resumed = window.__mtAutoResumedTaskIds || (window.__mtAutoResumedTaskIds = new Set());
    const say = (msg, kind) => {
      try {
        if (typeof toast === "function") toast(msg, kind || "ok");
      } catch (_) {}
    };

    if (!o.canvasOnly) {
      const canDir =
        window.MTDirector &&
        typeof window.MTDirector.isAllowed === "function" &&
        window.MTDirector.isAllowed() &&
        window.MTDirectorMcp &&
        typeof window.MTDirectorMcp.execute === "function";
      const dirVideoTasks = canDir
        ? r.tasks.filter((t) => t && t.scope === "director" && t.kind !== "image_refine" && t.taskId && !resumed.has(t.taskId))
        : [];
      const dirRefineTasks = canDir
        ? r.tasks.filter((t) => t && t.scope === "director" && t.kind === "image_refine" && t.taskId && !resumed.has(t.taskId))
        : [];
      if (dirVideoTasks.length) {
        say(
          I18n.t("检测到 ") + dirVideoTasks.length + I18n.t(" 个重启前未完成的云端视频任务，正在自动续接（不重复计费）…"),
          "ok",
        );
        dirVideoTasks.forEach((t, idx) => {
          resumed.add(t.taskId);
          setTimeout(async () => {
            try {
              if (typeof window.api.cloudTasksMarkAttempt === "function") {
                Promise.resolve(window.api.cloudTasksMarkAttempt(t.id)).catch(() => {});
              }
              const isFix = t.kind === "video_fix";
              const res = await window.MTDirectorMcp.execute(
                isFix ? "video_fix_generate" : "generate_shot_video",
                isFix
                  ? {
                      workId: t.workId,
                      chapterId: t.chapterId,
                      shotId: t.shotId,
                      takeId: t.takeId || "",
                      assetId: t.assetId || "",
                      data: {
                        videoPath: t.videoPath || "",
                        clipId: t.clipId || "",
                        resumeTaskId: t.taskId,
                        startedAt: t.startedAt,
                        autoResumed: true,
                      },
                    }
                  : {
                      workId: t.workId,
                      chapterId: t.chapterId,
                      shotId: t.shotId,
                      data: { resumeTaskId: t.taskId, startedAt: t.startedAt, autoResumed: true },
                    },
                { fromUi: true },
              );
              if (res && res.ok) {
                const tkSuf = res.take && res.take.suffix ? `（Take ${res.take.suffix}）` : "";
                const tlSuf = res.timelineAction ? "，已自动入轨剪辑台" : "";
                say(`已自动续接取回 ${t.shotCode || "片段"} 视频${tkSuf}${tlSuf}`, "ok");
                if (window.MTDirector && typeof window.MTDirector.refreshUi === "function") {
                  void window.MTDirector.refreshUi({ workId: t.workId });
                }
              } else if (res && res.error) {
                if (/请先登录 MTNode 账号|未找到可用视频服务商|不可用或未就绪/i.test(String(res.error))) {
                  resumed.delete(t.taskId);
                }
                if (/找不到目标分镜|作品不存在|找不到作品|E_NOT_FOUND/i.test(String(res.error)) && typeof window.api.cloudTasksRemove === "function") {
                  Promise.resolve(window.api.cloudTasksRemove({ id: t.id })).catch(() => {});
                }
                say(`自动续接 ${t.shotCode || t.taskId} 失败：${res.error}`, "warn");
              }
            } catch (err) {
              say(`自动续接 ${t.shotCode || t.taskId} 异常：${(err && err.message) || err}`, "warn");
            }
          }, 120 * idx);
        });
      }

      if (dirRefineTasks.length) {
        const runRefineResume = async (t) => {
          if (typeof window.api.cloudTasksMarkAttempt === "function") {
            Promise.resolve(window.api.cloudTasksMarkAttempt(t.id)).catch(() => {});
          }
          try {
            const res = await window.MTDirectorMcp.execute(
              "refine_asset_image",
              {
                workId: t.workId,
                chapterId: t.chapterId || "",
                assetId: t.assetId || "",
                data: {
                  scope: t.assetScope || (t.chapterId ? "chapter" : "global"),
                  imagePath: t.sourceImagePath || "",
                  imageEngineId: t.engineId || "",
                  providerId: t.providerId || "",
                  model: t.model || "",
                  prompt: t.prompt || "",
                  negative: t.negative || "",
                  size: t.size || "auto",
                  count: Number(t.count) || 1,
                  imgQuality: t.imgQuality || "",
                  imgBackground: t.imgBackground || "",
                  consistentEdit: t.consistentEdit !== false,
                  useCloudCompute: !!t.useCloudCompute,
                  steps: t.steps,
                  cfg: t.cfg,
                  seed: t.seed,
                  resumeTaskId: t.resumeMode === "poll_remote" ? t.taskId : "",
                  resumeRecordId: t.id,
                  startedAt: t.startedAt,
                  autoResumed: true,
                },
              },
              { fromUi: true },
            );
            if (res && res.ok) {
              say(`已自动续接完成「${t.assetName || "图像"}」精修，并加入备选`, "ok");
              if (window.MTDirector && typeof window.MTDirector.refreshUi === "function") {
                void window.MTDirector.refreshUi({ workId: t.workId });
              }
            } else if (res && res.error) {
              if (/请先登录 MTNode 账号|未找到|不可用或未就绪/i.test(String(res.error))) {
                resumed.delete(t.taskId);
              }
              say(`图像精修续接 ${t.assetName || t.taskId} 失败：${res.error}`, "warn");
            }
          } catch (err) {
            say(`图像精修续接异常：${(err && err.message) || err}`, "warn");
          }
        };

        const autoRefines = dirRefineTasks.filter((t) => t.resumeMode === "poll_remote" || t.resumeMode === "local_restart");
        const confirmRefines = dirRefineTasks.filter((t) => t.resumeMode !== "poll_remote" && t.resumeMode !== "local_restart");

        if (autoRefines.length) {
          say(`检测到 ${autoRefines.length} 个重启前未完成的图像精修任务，正在自动续接…`, "ok");
          autoRefines.forEach((t, idx) => {
            resumed.add(t.taskId);
            setTimeout(() => { void runRefineResume(t); }, 180 * idx);
          });
        }

        if (confirmRefines.length && typeof document !== "undefined" && document.body) {
          confirmRefines.forEach((t) => resumed.add(t.taskId));
          const mask = document.createElement("div");
          mask.className = "dr-modal-mask dr-mcp-confirm-mask";
          mask.setAttribute("role", "dialog");
          mask.setAttribute("aria-modal", "true");
          mask.dataset.drPersistent = "1";
          const card = document.createElement("div");
          card.className = "dr-mcp-confirm-card";
          const hd = document.createElement("div");
          hd.className = "dr-mcp-confirm-hd";
          const hdTitle = document.createElement("span");
          hdTitle.textContent = `↺ 恢复未完成的图像精修任务（${confirmRefines.length} 个）`;
          const xBtn = document.createElement("button");
          xBtn.type = "button";
          xBtn.className = "dr-btn xs";
          xBtn.textContent = "✕";
          hd.append(hdTitle, xBtn);
          const bd = document.createElement("div");
          bd.className = "dr-mcp-confirm-bd";
          const tip = document.createElement("div");
          tip.textContent = "以下同步云端图像精修任务在重启前尚未收到结果，为避免重复计费，请确认是否继续续跑：";
          bd.appendChild(tip);
          confirmRefines.forEach((t) => {
            const kv = document.createElement("div");
            kv.className = "dr-mcp-confirm-kv";
            const k1 = document.createElement("span"); k1.className = "k"; k1.textContent = "素材";
            const v1 = document.createElement("span"); v1.textContent = `${t.assetName || t.sourceImagePath || "图像"}`;
            const k2 = document.createElement("span"); k2.className = "k"; k2.textContent = "模型";
            const v2 = document.createElement("span"); v2.textContent = `${t.model || t.engineId || "图像模型"}`;
            const k3 = document.createElement("span"); k3.className = "k"; k3.textContent = "提示词";
            const v3 = document.createElement("span"); v3.textContent = String(t.prompt || "").slice(0, 80);
            kv.append(k1, v1, k2, v2, k3, v3);
            bd.appendChild(kv);
          });
          const ft = document.createElement("div");
          ft.className = "dr-mcp-confirm-ft";
          const dropBtn = document.createElement("button");
          dropBtn.type = "button";
          dropBtn.className = "dr-btn sm";
          dropBtn.textContent = "放弃并清理";
          const goBtn = document.createElement("button");
          goBtn.type = "button";
          goBtn.className = "dr-btn sm pri";
          goBtn.textContent = "立即续跑";
          ft.append(dropBtn, goBtn);
          card.append(hd, bd, ft);
          mask.appendChild(card);
          const close = () => {
            document.removeEventListener("keydown", onKey, true);
            if (mask.parentNode) mask.parentNode.removeChild(mask);
          };
          const onKey = (ev) => {
            if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); close(); }
          };
          xBtn.onclick = close;
          dropBtn.onclick = () => {
            confirmRefines.forEach((t) => {
              if (typeof window.api.cloudTasksRemove === "function") {
                Promise.resolve(window.api.cloudTasksRemove({ id: t.id })).catch(() => {});
              }
            });
            close();
          };
          goBtn.onclick = () => {
            close();
            confirmRefines.forEach((t, idx) => setTimeout(() => { void runRefineResume(t); }, 150 * idx));
          };
          document.addEventListener("keydown", onKey, true);
          document.body.appendChild(mask);
        }
      }
    }

    const curWfId = (typeof S !== "undefined" && S && S.wf && S.wf.id) ? String(S.wf.id) : "";
    const curNodes = (typeof S !== "undefined" && S && S.wf && Array.isArray(S.wf.nodes)) ? S.wf.nodes : [];
    const canvasTasks = r.tasks.filter((t) => t && t.scope === "canvas" && t.taskId && !resumed.has(t.taskId));
    let otherWfCnt = 0;
    for (const t of canvasTasks) {
      if (!curWfId || String(t.wfId || "") !== curWfId) {
        otherWfCnt++;
        continue;
      }
      const nd = curNodes.find((x) => x && x.id === t.nodeId);
      if (
        nd &&
        !nd.running &&
        typeof videoResumeSupported === "function" &&
        videoResumeSupported(nd) &&
        typeof videoResumeRun === "function"
      ) {
        resumed.add(t.taskId);
        if (typeof window.api.cloudTasksMarkAttempt === "function") {
          Promise.resolve(window.api.cloudTasksMarkAttempt(t.id)).catch(() => {});
        }
        say(`正在自动续接画布节点「${nd.title || nd.id}」的云端视频任务…`, "ok");
        void videoResumeRun(nd, t.taskId);
      }
    }
    if (otherWfCnt > 0 && !o.canvasOnly) {
      say(`其他画布有 ${otherWfCnt} 个未完成的云端视频任务，切换至对应画布时将自动续接`, "warn");
    }
  } catch (_) {}
}
window.mtAutoResumeCloudTasks = autoResumeInflightCloudTasks;

init();

