"use strict";
/**
 * ComfyUI 插件控制台主题总线（主进程唯一真源）。
 *
 * 职责：
 *   1. 统一归一化 4 档主题名（industrial / dsh / endfield / light，默认 industrial，与 renderer/theme-boot.js 一致）
 *   2. 提供各主题的 BrowserWindow 初始背景色（防白闪）
 *   3. 维护所有已打开的 ComfyUI 控制台窗口集合；主进程 config:save 时广播 comfy:themeChanged，
 *      窗口 did-finish-load 时同步推送一次当前主题。
 */

const VALID_THEMES = new Set(["industrial", "dsh", "endfield", "light"]);

const THEME_WINDOW_BG = {
  industrial: "#0d1016",
  dsh: "#151517",
  endfield: "#101010",
  light: "#e8ecf3",
};

let _getTheme = () => "industrial";
let _lastTheme = "";
const _windows = new Set();

function normalizeTheme(name) {
  const t = String(name || "").trim().toLowerCase();
  return VALID_THEMES.has(t) ? t : "industrial";
}

function windowBgForTheme(name) {
  const t = normalizeTheme(name);
  return THEME_WINDOW_BG[t] || THEME_WINDOW_BG.industrial;
}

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

function applyThemeToWindow(win, theme) {
  if (!win || win.isDestroyed()) return;
  const t = normalizeTheme(theme || currentTheme());
  try {
    if (typeof win.setBackgroundColor === "function") {
      win.setBackgroundColor(windowBgForTheme(t));
    }
  } catch {}
  try {
    if (win.webContents && !win.webContents.isDestroyed()) {
      win.webContents.send("comfy:themeChanged", { theme: t });
    }
  } catch {}
}

function registerThemeWindow(win) {
  if (!win || win.isDestroyed()) return () => {};
  _windows.add(win);
  const onFinish = () => applyThemeToWindow(win, currentTheme());
  const onClosed = () => {
    _windows.delete(win);
  };
  try {
    win.webContents.on("did-finish-load", onFinish);
    win.once("closed", onClosed);
  } catch {}
  if (win.webContents && !win.webContents.isLoadingMainFrame()) {
    onFinish();
  }
  return () => {
    _windows.delete(win);
  };
}

function broadcastTheme(nextTheme) {
  const t = normalizeTheme(nextTheme || currentTheme());
  if (t === _lastTheme && _windows.size === 0) return t;
  _lastTheme = t;
  for (const win of Array.from(_windows)) {
    if (!win || win.isDestroyed()) {
      _windows.delete(win);
      continue;
    }
    applyThemeToWindow(win, t);
  }
  return t;
}

module.exports = {
  VALID_THEMES,
  THEME_WINDOW_BG,
  normalizeTheme,
  windowBgForTheme,
  currentTheme,
  initThemeBus,
  registerThemeWindow,
  broadcastTheme,
};
