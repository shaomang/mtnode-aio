"use strict";
/* apps/app-styles.js — 应用设计风格清单与归一化真源 */

const APP_STYLE_FALLBACK = "minimal";
const APP_STYLES = [
  {
    id: "minimal",
    zh: "极简",
    en: "Minimal",
    why: "工程笔记本：深墨底、一根竖线，材料只有线、留白与一个紫点",
    swatch: ["#0a0c12", "#1d2230", "#c792ea"],
  },
  {
    id: "tech",
    zh: "科技",
    en: "Tech",
    why: "石墨底 + 冷青强调 + 等宽标记，编号做成刻度盘",
    swatch: ["#070b12", "#16232e", "#5ad9e0"],
  },
  {
    id: "warm",
    zh: "暖读",
    en: "Warm",
    why: "纸白底、暖棕墨、大字号衬线，读五分钟也不累",
    swatch: ["#faf7f1", "#e2dacb", "#2f6b4a"],
  },
  {
    id: "editorial",
    zh: "编辑",
    en: "Editorial",
    why: "杂志内页：超大衬线标题、首字下沉、细横线分栏",
    swatch: ["#ffffff", "#12100e", "#b32c1f"],
  },
  {
    id: "terminal",
    zh: "终端",
    en: "Terminal",
    why: "磷光绿单色屏：等宽字、扫描线、提示符光标",
    swatch: ["#05100a", "#1d4530", "#4fe08a"],
  },
  {
    id: "glass",
    zh: "玻璃拟态",
    en: "Glass",
    why: "夜空光斑 + 磨砂面板 + 大圆角，正文坐在有边的玻璃里",
    swatch: ["#0a0a12", "#5a78ff", "#a9a0ff"],
  },
  {
    id: "retro",
    zh: "复古印刷",
    en: "Retro print",
    why: "棉纸底、粗线条、网点编号，一处红色错版",
    swatch: ["#f7f4ec", "#1a1713", "#c0322b"],
  },
  {
    id: "custom",
    zh: "自定义",
    en: "Custom",
    why: "先问你要什么风格：你提要求，或让 AI 按应用用途先提几套方案",
    swatch: ["#0a0c12", "#5b6cff", "#c792ea"],
    custom: true,
  },
];
const APP_STYLE_IDS = APP_STYLES.map((s) => s.id);
const APP_PRESET_STYLE_IDS = APP_STYLES.filter((s) => s.custom !== true).map((s) => s.id);
const APP_CUSTOM_STYLE = "custom";
const APP_DEFAULT_STYLE = APP_STYLE_FALLBACK;

function normAppStyle(v) {
  const id = String(v == null ? "" : v).trim().toLowerCase();
  return APP_PRESET_STYLE_IDS.indexOf(id) >= 0 ? id : APP_DEFAULT_STYLE;
}

function normStoredAppStyle(v) {
  const id = String(v == null ? "" : v).trim().toLowerCase();
  if (id === APP_CUSTOM_STYLE) return APP_CUSTOM_STYLE;
  return normAppStyle(id);
}

function appStyleIsCustom(style) {
  return String(style == null ? "" : style).trim().toLowerCase() === APP_CUSTOM_STYLE;
}

function appStyleIds() {
  return APP_STYLE_IDS.slice();
}

function appPresetStyleIds() {
  return APP_PRESET_STYLE_IDS.slice();
}

module.exports = {
  APP_STYLE_FALLBACK,
  APP_STYLES,
  APP_STYLE_IDS,
  APP_PRESET_STYLE_IDS,
  APP_CUSTOM_STYLE,
  APP_DEFAULT_STYLE,
  normAppStyle,
  normStoredAppStyle,
  appStyleIsCustom,
  appStyleIds,
  appPresetStyleIds,
};
