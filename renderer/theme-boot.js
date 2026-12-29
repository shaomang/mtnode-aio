'use strict';
/* 主题首绘（renderer/theme-boot.js）—— 唯一主题真源（浏览器首帧 + 主进程共用）。
 *
 * 为什么有这个文件：主题类（body.ef-skin / body.skeuo-skin / theme-*）、<html data-theme*>
 * 与强调色 #themeStyle 以前只在 app-boot.js 里调一次 applyTheme 落定，而那一句要等 config:load
 * （主进程 IPC 读盘 + parse）回来 —— 实测开机头一秒是「没挂皮肤」的旧样式，然后才跳成新皮肤。
 * 本文件在 <body> 第一个子元素处同步执行，首帧起就只有一套样式；同时导出 UMD 模块供主进程
 * （comfy/comfy-theme.js）复用，不再维护多份主题清单。
 *
 * 取值顺序（谁最权威谁在前）：
 *   ① window.__MTNODE_BOOT_THEME__：主进程建窗时用 additionalArguments 传的
 *      --mtnode-theme=<config.json 里的 theme>，preload 转成这个全局 —— 与磁盘配置同源；
 *   ② localStorage 的 mtnode.theme 镜像（下面 apply() 每次都写）：兜前者的窗口级页面；
 *   ③ skeuo-dark（新拟真 · 暗色，默认）。
 *
 * 纪律：浏览器分支不许碰 S / window.api / 任何启动期状态，也不许做异步的事 ——
 * 它是首帧之前跑的，任何依赖都还不存在。 */
const DEFAULT_THEME = "skeuo-dark";
const THEMES = {
  dsh: {
    name: "DSH",
    mode: "dark",
    skin: "ef",
    windowBg: "#151517",
    cyan: "#5686fe", cyan2: "#7ca2fe", orange: "#ff8f2e", orange2: "#ffb066",
    green: "#5fd68a", red: "#ff5f56",
  },
  industrial: {
    name: "经典 深色",
    mode: "dark",
    skin: "ef",
    windowBg: "#0d1016",
    cyan: "#38d6ff", cyan2: "#7ce8ff", orange: "#ff8f2e", orange2: "#ffb066",
    green: "#5fd68a", red: "#ff5f56",
  },
  endfield: {
    name: "终末地",
    mode: "dark",
    skin: "ef",
    windowBg: "#101010",
    cyan: "#e2dfd2", cyan2: "#f6f4ea", orange: "#fffa00", orange2: "#f2f27a",
    green: "#b6d94a", red: "#ff4a3d",
  },
  light: {
    /* 亮色：白底上的强调色按「白底 ≥4.5:1」各收深一档，别再往亮里调 */
    name: "经典 亮色",
    mode: "light",
    skin: "ef",
    windowBg: "#e8ecf3",
    cyan: "#0a7489", cyan2: "#08667a", orange: "#a94f08", orange2: "#8a3f03",
    green: "#0e5b33", red: "#96201a",
  },
  "skeuo-dark": {
    name: "新拟真 · 暗色",
    mode: "dark",
    skin: "skeuo",
    windowBg: "#181b21",
    cyan: "#4cc3ff", cyan2: "#82d8ff", orange: "#ff8b3d", orange2: "#ffb178",
    green: "#4cd485", red: "#ff5d57",
  },
  "skeuo-light": {
    name: "新拟真 · 亮色",
    mode: "light",
    skin: "skeuo",
    windowBg: "#dde2ea",
    cyan: "#1455ad", cyan2: "#0f4288", orange: "#9e410c", orange2: "#7c3107",
    green: "#146c43", red: "#b42318",
  },
  "glass-dark": {
    name: "液态玻璃 · 暗色",
    mode: "dark",
    skin: "glass",
    windowBg: "#0b101d",
    cyan: "#5ce1ff", cyan2: "#99eeff", orange: "#ff8d63", orange2: "#ffb396",
    green: "#4ee8a8", red: "#ff6b81",
  },
  "glass-light": {
    name: "液态玻璃 · 亮色",
    mode: "light",
    skin: "glass",
    windowBg: "#e4ecf7",
    cyan: "#0a58ca", cyan2: "#084298", orange: "#b33d0e", orange2: "#8f2e08",
    green: "#0c6e46", red: "#bd1e3c",
  },
  "ink-dark": {
    name: "松烟纸墨 · 暗色",
    mode: "dark",
    skin: "ink",
    windowBg: "#171513",
    cyan: "#66c9a8", cyan2: "#93dec4", orange: "#f27452", orange2: "#f89c82",
    green: "#7ed17d", red: "#f56b64",
  },
  "ink-light": {
    name: "宣纸松烟 · 亮色",
    mode: "light",
    skin: "ink",
    windowBg: "#f0e9dc",
    cyan: "#136657", cyan2: "#0d4f43", orange: "#b5331d", orange2: "#8e2513",
    green: "#1f6934", red: "#ad2222",
  },
  "brutal-dark": {
    name: "包豪斯粗野 · 暗色",
    mode: "dark",
    skin: "brutal",
    windowBg: "#111214",
    cyan: "#2ee6d6", cyan2: "#7af5ea", orange: "#ff703d", orange2: "#ff9b75",
    green: "#a6f040", red: "#ff5c67",
  },
  "brutal-light": {
    name: "包豪斯粗野 · 亮色",
    mode: "light",
    skin: "brutal",
    windowBg: "#f3efe4",
    cyan: "#1548c7", cyan2: "#0e3599", orange: "#c2350a", orange2: "#992806",
    green: "#0d6e3a", red: "#bd1b28",
  },
  prism: {
    name: "奇点棱镜 · 实验",
    mode: "dark",
    skin: "prism",
    windowBg: "#06070d",
    cyan: "#3bf4ff", cyan2: "#8cf8ff", orange: "#ff5eb8", orange2: "#ff94cf",
    green: "#3ef2a8", red: "#ff5277",
    swatches: ["#06070d", "#3bf4ff", "#d946ef", "#ffbe3b"],
  },
};

const ALL_THEME_KEYS = Object.keys(THEMES);
const ALL_SKINS = Array.from(new Set(Object.values(THEMES).map((t) => t.skin)));
const VALID_THEMES = new Set(ALL_THEME_KEYS);
const THEME_WINDOW_BG = Object.fromEntries(
  Object.entries(THEMES).map(([k, v]) => [k, v.windowBg])
);
/* localStorage 镜像键：apply() 写、boot() 读（见文件头取值顺序 ②） */
const MT_THEME_LS = "mtnode.theme";

function normalizeTheme(name) {
  const t = String(name || "").trim().toLowerCase();
  return THEMES[t] ? t : DEFAULT_THEME;
}

function getThemeMeta(name) {
  return THEMES[normalizeTheme(name)] || THEMES[DEFAULT_THEME];
}

function isLightTheme(name) {
  if (name == null && typeof document !== "undefined" && document.documentElement) {
    const mode = document.documentElement.dataset.themeMode;
    if (mode === "light") return true;
    if (mode === "dark") return false;
    return document.documentElement.dataset.theme === "light";
  }
  return getThemeMeta(name).mode === "light";
}

function getThemeSkin(name) {
  if (name == null && typeof document !== "undefined" && document.documentElement) {
    const sk = document.documentElement.dataset.themeSkin;
    if (sk) return sk;
  }
  return getThemeMeta(name).skin;
}

function windowBgForTheme(name) {
  return getThemeMeta(name).windowBg;
}

/* 把一个主题名落到 DOM 上（不写盘、不碰配置）：
   <html data-theme / data-theme-mode / data-theme-skin>
   + body 的皮肤类（ef-skin | skeuo-skin）与主题类（theme-*）
   + #themeStyle 里那一段 :root 强调色覆盖（首帧就要用到的几支颜色）。
   主题名不认识一律按 industrial 收口，返回真正落下去的那个名字。 */
function mtThemeApply(name) {
  const theme = normalizeTheme(name);
  const t = THEMES[theme];
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.dataset.themeMode = t.mode;
  root.dataset.themeSkin = t.skin;
  const b = document.body;
  if (b) {
    /* 皮肤解耦：按 THEMES 中注册的 skin / key 动态切换，互不污染 */
    for (const sk of ALL_SKINS) {
      b.classList.toggle(sk + "-skin", t.skin === sk);
    }
    for (const k of ALL_THEME_KEYS) {
      b.classList.toggle("theme-" + k, theme === k);
    }
  }
  let el = document.getElementById("themeStyle");
  if (!el) {
    el = document.createElement("style");
    el.id = "themeStyle";
    (document.head || document.documentElement).appendChild(el);
  }
  el.textContent =
    ":root{--cyan:" + t.cyan + ";--cyan2:" + t.cyan2 +
    ";--orange:" + t.orange + ";--orange2:" + t.orange2 +
    ";--green:" + t.green + ";--red:" + t.red + "}";
  try { localStorage.setItem(MT_THEME_LS, theme); } catch (_) {}
  return theme;
}

/* 首绘这一次：按文件头的三级顺序挑主题名，落 DOM 并把镜像对齐。 */
function mtThemeBoot() {
  let injected = "";
  try { injected = String(window.__MTNODE_BOOT_THEME__ || ""); } catch (_) {}
  let mirrored = "";
  try { mirrored = String(localStorage.getItem(MT_THEME_LS) || ""); } catch (_) {}
  return mtThemeApply(injected || mirrored || "");
}

if (typeof window !== "undefined" && typeof document !== "undefined") {
  window.MTTheme = {
    THEMES,
    DEFAULT_THEME,
    apply: mtThemeApply,
    boot: mtThemeBoot,
    normalize: normalizeTheme,
    getMeta: getThemeMeta,
    isLight: isLightTheme,
    getSkin: getThemeSkin,
    windowBgForTheme,
    LS_KEY: MT_THEME_LS,
  };
  mtThemeBoot();
  try {
    window.addEventListener("storage", function (ev) {
      if (ev && ev.key === MT_THEME_LS && ev.newValue && THEMES[ev.newValue]) {
        if (document.documentElement.dataset.theme !== ev.newValue) {
          mtThemeApply(ev.newValue);
        }
      }
    });
  } catch (_) {}
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    THEMES,
    DEFAULT_THEME,
    VALID_THEMES,
    THEME_WINDOW_BG,
    normalizeTheme,
    getThemeMeta,
    isLightTheme,
    getThemeSkin,
    windowBgForTheme,
  };
}
