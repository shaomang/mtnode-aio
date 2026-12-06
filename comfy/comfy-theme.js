"use strict";
/**
 * 统一主题总线（主进程唯一入口）。
 *
 * 真源来自 renderer/theme-boot.js（6 档主题：industrial / dsh / endfield / light /
 * skeuo-dark / skeuo-light，默认 industrial）。
 *
 * 职责：
 *   1. 复用唯一真源的主题校验与 BrowserWindow 初始背景色（防白闪 / 黑闪）
 *   2. 维护所有已打开的附属控制台 / 独立窗口集合；主进程 config:save 时广播
 *      comfy:themeChanged 与通用通道 mtnode:themeChanged，并在 dom-ready /
 *      did-finish-load / 实时切换时向页面同步注入 data-theme / data-theme-mode /
 *      data-theme-skin / color-scheme。
 */

const {
  THEMES,
  VALID_THEMES,
  THEME_WINDOW_BG,
  normalizeTheme,
  getThemeMeta,
  isLightTheme,
  getThemeSkin,
  windowBgForTheme,
} = require("../renderer/theme-boot.js");

let _getTheme = () => "industrial";
let _lastTheme = "";
const _windows = new Map(); // BrowserWindow -> { transparent: boolean }

function currentTheme() {
  try {
    return normalizeTheme(_getTheme());
  } catch {
    return "industrial";
  }
}

function initThemeBus(opts) {
  if (opts && typeof opts.getTheme === "function") {
    _getTheme = opts.getTheme;
  }
  _lastTheme = currentTheme();
}

function buildDomApplyScript(theme) {
  const t = normalizeTheme(theme || currentTheme());
  const meta = getThemeMeta(t);
  return `(function(){try{var r=document.documentElement;if(!r)return;r.setAttribute("data-theme",${JSON.stringify(t)});r.setAttribute("data-theme-mode",${JSON.stringify(meta.mode)});r.setAttribute("data-theme-skin",${JSON.stringify(meta.skin)});r.style.colorScheme=${JSON.stringify(meta.mode)};if(typeof CustomEvent==="function"){window.dispatchEvent(new CustomEvent("mtnode:theme-change",{detail:{theme:${JSON.stringify(t)},mode:${JSON.stringify(meta.mode)},skin:${JSON.stringify(meta.skin)}}}));}}catch(e){}})();`;
}

function applyThemeToWindow(win, theme, opts) {
  if (!win || win.isDestroyed()) return;
  const resolvedOpts = opts || _windows.get(win) || { transparent: false };
  const t = normalizeTheme(theme || currentTheme());
  const meta = getThemeMeta(t);
  if (!resolvedOpts.transparent) {
    try {
      if (typeof win.setBackgroundColor === "function") {
        win.setBackgroundColor(windowBgForTheme(t));
      }
    } catch {}
  }
  try {
    const wc = win.webContents;
    if (wc && !wc.isDestroyed()) {
      const payload = { theme: t, mode: meta.mode, skin: meta.skin };
      if (typeof wc.send === "function") {
        wc.send("comfy:themeChanged", payload);
        wc.send("mtnode:themeChanged", payload);
      }
      if (typeof wc.executeJavaScript === "function") {
        Promise.resolve(wc.executeJavaScript(buildDomApplyScript(t))).catch(() => {});
      }
    }
  } catch {}
}

function registerThemeWindow(win, opts) {
  if (!win || win.isDestroyed()) return () => {};
  const winOpts = { transparent: Boolean(opts && opts.transparent) };
  _windows.set(win, winOpts);
  const onSync = () => applyThemeToWindow(win, currentTheme(), winOpts);
  const onClosed = () => {
    _windows.delete(win);
  };
  try {
    if (win.webContents && typeof win.webContents.on === "function") {
      win.webContents.on("dom-ready", onSync);
      win.webContents.on("did-finish-load", onSync);
    }
    if (typeof win.once === "function") {
      win.once("closed", onClosed);
    }
  } catch {}
  if (win.webContents && typeof win.webContents.isLoadingMainFrame === "function" && !win.webContents.isLoadingMainFrame()) {
    onSync();
  }
  return () => {
    _windows.delete(win);
  };
}

function broadcastTheme(nextTheme) {
  const t = normalizeTheme(nextTheme || currentTheme());
  if (t === _lastTheme && _windows.size === 0) return t;
  _lastTheme = t;
  for (const [win, winOpts] of Array.from(_windows.entries())) {
    if (!win || win.isDestroyed()) {
      _windows.delete(win);
      continue;
    }
    applyThemeToWindow(win, t, winOpts);
  }
  return t;
}

module.exports = {
  THEMES,
  VALID_THEMES,
  THEME_WINDOW_BG,
  normalizeTheme,
  getThemeMeta,
  isLightTheme,
  getThemeSkin,
  windowBgForTheme,
  currentTheme,
  initThemeBus,
  buildDomApplyScript,
  applyThemeToWindow,
  registerThemeWindow,
  broadcastTheme,
};
