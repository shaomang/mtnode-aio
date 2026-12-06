/* 生成 css/theme-daylight-skin.css —— 亮色主题的「皮肤层」机械覆盖
 *
 *   node scripts/gen-theme-daylight-skin.mjs            # 生成
 *   node scripts/gen-theme-daylight-skin.mjs --dry      # 只报统计，不写盘
 *
 * 为什么要有这一步：
 *   四档主题共用 css/theme-endfield.css 那套皮肤（body.ef-skin），它把
 *   「石墨底盘 + 发丝线 + 象牙板」的**具体色值**写死在几百条规则里
 *   （background:#141414 / border-color:#3b3b3b / box-shadow:rgba(0,0,0,.5) …），
 *   只换 --ef-* 变量盖不住这些字面值 —— 亮色下它们就是一块块深色补丁，
 *   再配上已经变深的前景色，正好是「fill 与文字同色」那类 bug 的源头。
 *
 *   人工一条条补 1000+ 覆盖不现实也不可靠，所以这里按**一张显式的字面值→令牌映射表**
 *   把「深色面 / 深色线 / 黑色阴影 / 亮色文字 / 品牌强调色」批量翻译成亮色侧的值，
 *   生成一份前缀为 body.ef-skin.theme-light 的覆盖层。生成物落盘、可 review、可重跑；
 *   映射表就在本文件里，改色只改这里再跑一次。
 *
 * 不翻译的东西（非常重要）：
 *   · 形状 / 动效 / 布局：只碰颜色类属性（见 COLOR_PROPS）
 *   · 已经够浅的面（#e9e7e4 象牙板这类）：原样保留
 *   · 深浅之间的中间调文字（#a1a1a1 这类）：按亮度分档翻成 --ink / --muted
 *   · 媒体件（图片 / 视频 / canvas 内绘制）：不在此列 —— 那些由运行时自己画
 *
 * 描边一律落到亮色侧的三级梯度（令牌，不再各造一支灰）：
 *   白边 rgba(255,255,255,.06~.4)  ≥.12 → --line-strong，<.12 → --line
 *   黑边 rgba(0,0,0,.08~.7)        ≥.3（硬边）→ --line-hair，<.3（软压暗）→ 阴影冷灰
 *   暗灰字面值（#141414 / #6b6b6b …）按亮度：l<.20 → --line，其余 → --line-strong
 *   「按钮整个没边」就是白边被译成 rgba(29,42,68,.02~.05)（1.02~1.2:1）造成的。
 *
 * 面与影子另有三条，都是「全站补漏」那一轮按实测补的（改了要连亮色手写层一起复核）：
 *   半透明白 / 黑底（暗色里比底亮一点、暗一点的面）→ 5~14% 的墨（下限 .05）：低于这个值
 *     就是「近白底」，既不算填充（<1.2:1）又没有描边顶着，小键 / 小条会整片消失。
 *   写死十六进制的阴影基色（#000 …）→ rgba(16,24,40,.45) 半透明墨，**不是**不透明的 #1d2a44
 *     —— 它出现在 color-mix 里时，百分比会与这支 alpha 相乘（32% × 45% ≈ 14%）。
 *   有色 / 中间调当阴影用（如 .style-card.on 的 #c792ea 内环）→ 原值留用，既不译成墨
 *     （紫环变黑实线），也不译成灰（丢色相）；它们不是影子，是「有色的内环」。
 *
 * 蒙层（#overlay / .mt-dialog / 搜索遮罩 / 灯箱 / 工坊二级浮层 …）不按「淡墨」翻：
 *   暗色里它们是 45~96% 的黑纱，压成 rgba(29,42,68,.14) 在浅底上等于没压 —— 画布整片
 *   透出来，浮层跟背景糊成一块。蒙层的浓度只在手写层的一处（--pop-scrim）定义，这里
 *   把整份值换成 var(--pop-scrim)（径向渐变同样折叠成一个值：暗色那圈本来就是同色 stops）。
 *
 * 生成之后必须跑：node test/verify-theme-light-contrast.js
 * 那只脚本会把真机渲染出来的每一个带字元素逐个量对比度，漏网的会当场列出来。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const CSS_DIR = path.join(ROOT, "renderer", "css");
const OUT = path.join(CSS_DIR, "theme-daylight-skin.css");
const DRY = process.argv.includes("--dry");

/* 参与翻译的源文件（顺序即层叠顺序，与 renderer/style.css 的 @import 一致）。
   theme-daylight.css 自己不算（它是手写的令牌层 + 手工覆盖，不许被生成物盖掉）；
   pdf-print.css 是打印样式，不进亮色主题。 */
const SOURCES = [
  "base.css", "layout.css", "canvas.css", "components.css", "dsh.css",
  "dsh-tokens.css", "assist.css", "inline-img.css", "review.css", "textedit.css",
  "mask.css", "fileview.css", "auth.css", "team.css", "sidebar-files.css",
  "asr.css", "recaudio.css", "search.css", "find.css", "pdf-view.css", "repair.css",
  "toolbuild.css", "apps.css", "wallet.css", "whalecoin.css",
  "tips.css", "comments.css", "browser.css", "voice.css", "perf.css",
  "node-params.css", "ws-temp.css", "input-form.css", "canvas-dock.css",
  "theme-endfield.css", "mini-chat.css", "tts.css", "deepseek.css", "take-ui.css",
  "screenshot.css", "notify.css", "research.css", "research-slides.css",
  "ai-facts.css", "app-publish.css", "assist-isolated.css", "self-rebuild.css",
  "footer-mascot.css", "compute.css", "im-bridge.css", "fim.css",
];

/* ── 颜色工具 ───────────────────────────────────────────────────────────── */
const lin = (c) => {
  const x = c / 255;
  return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
};
const lum = (c) => 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
const hex2rgb = (h) => {
  let s = h.replace("#", "");
  if (s.length === 3) s = s.split("").map((c) => c + c).join("");
  const n = parseInt(s, 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
};
const isNeutralRgb = (c) => Math.max(c.r, c.g, c.b) - Math.min(c.r, c.g, c.b) < 26;
function rgbToHsl(c) {
  const r = c.r / 255, g = c.g / 255, b = c.b / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0, l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
    else if (max === g) h = ((b - r) / d + 2) / 6;
    else h = ((r - g) / d + 4) / 6;
  }
  return { h, s, l };
}
function hslToRgb(h, s, l) {
  const hue2rgb = (p, q, t) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  if (s === 0) {
    const v = Math.round(l * 255);
    return { r: v, g: v, b: v };
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return {
    r: Math.round(hue2rgb(p, q, h + 1 / 3) * 255),
    g: Math.round(hue2rgb(p, q, h) * 255),
    b: Math.round(hue2rgb(p, q, h - 1 / 3) * 255),
  };
}
function darkenToLum(c, targetLum) {
  if (lum(c) <= targetLum) return c;
  const hsl = rgbToHsl(c);
  const sat = hsl.s > 0.08 ? Math.min(1, Math.max(hsl.s, 0.42)) : hsl.s;
  let lo = 0, hi = hsl.l;
  for (let k = 0; k < 14; k++) {
    const mid = (lo + hi) / 2;
    const probe = hslToRgb(hsl.h, sat, mid);
    if (lum(probe) > targetLum) hi = mid;
    else lo = mid;
  }
  return hslToRgb(hsl.h, sat, lo);
}
const parseAnyColor = (v) => {
  const s = String(v || "").trim().toLowerCase();
  const m = /^rgba?\(([^)]+)\)$/.exec(s);
  if (m) {
    const p = m[1].split(/[,\s/]+/).filter(Boolean).map(Number);
    if ([p[0], p[1], p[2]].some((x) => Number.isNaN(x))) return null;
    return { r: p[0], g: p[1], b: p[2] };
  }
  if (/^#[0-9a-f]{3,6}$/.test(s)) return hex2rgb(s);
  return null;
};
const rgb2hex = (c) =>
  "#" + [c.r, c.g, c.b].map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, "0")).join("");

/* ── 一、品牌 / 强调色：暗色侧那几支 → 亮色侧（白底 ≥4.5:1 的深色版） ─────
   只认「值」，不认主题：同一个 #38d6ff 在四档皮肤里都表示强调青。 */
const ACCENTS = [
  // 青 / 蓝
  ["#38d6ff", "#0a7489"], ["#7ce8ff", "#08667a"], ["#5686fe", "#155fb0"],
  ["#7ca2fe", "#155fb0"], ["#4d9bff", "#155fb0"], ["#2f9eff", "#155fb0"],
  ["#22a6f2", "#155fb0"], ["#7fd6ff", "#0a7489"], ["#4dd0e1", "#0a7489"],
  ["#3ea6d8", "#0a7489"], ["#7ec7f0", "#0a7489"], ["#38bdf8", "#0a7489"],
  // 信号黄 / 橄榄（终末地那两支）
  ["#fffa00", "#0a7489"], ["#f2f27a", "#08667a"], ["#d8d400", "#08667a"],
  ["#c6ca4c", "#6a4d00"], ["#b6d94a", "#0e5b33"], ["#e2dfd2", "#1d2a44"],
  ["#f6f4ea", "#1d2a44"], ["#ffd166", "#6a4d00"], ["#ffcf6a", "#7a4f00"],
  ["#dcae52", "#7a4f00"],
  // 橙 / 琥珀
  ["#ff8f2e", "#a94f08"], ["#ffb066", "#8a3f03"], ["#f97501", "#a94f08"],
  ["#ff9f43", "#a94f08"], ["#e89a3c", "#a94f08"], ["#d9660a", "#a94f08"],
  // 绿 / 成功
  ["#5fd68a", "#0e5b33"], ["#8ce03c", "#0e5b33"], ["#4ade80", "#0e5b33"],
  ["#7ce6a0", "#0e5b33"], ["#2f9e63", "#0e5b33"], ["#1d7a45", "#0e5b33"],
  ["#7fd6b8", "#0f6b5c"], ["#7fe0c8", "#0f6b5c"],
  // 红 / 危险
  ["#ff5f56", "#96201a"], ["#ff4a3d", "#96201a"], ["#e5383b", "#96201a"],
  ["#ff7d8d", "#96201a"], ["#ff4d4d", "#96201a"], ["#b3261e", "#96201a"],
  ["#cf2a1e", "#96201a"],
  // Material / Tailwind 那一族浅色变体（原皮肤里用它们当「浅色强调」）
  ["#ff8a65", "#a94f08"], ["#ff9c9c", "#96201a"], ["#e0a94a", "#7a4f00"],
  ["#ffd54f", "#6a4d00"], ["#ffe082", "#7a4f00"], ["#90caf9", "#155fb0"],
  ["#a5d6a7", "#0e5b33"], ["#f48fb1", "#96201a"], ["#ce93d8", "#5b3a8c"],
  ["#80deea", "#0a7489"], ["#4dd0e1", "#0a7489"], ["#ffab91", "#a94f08"],
  ["#b0bec5", "#5b6577"], ["#cfd8dc", "#5b6577"], ["#e0e0e0", "#5b6577"],
  ["#ffcc80", "#7a4f00"], ["#c5e1a5", "#0e5b33"], ["#9fa8da", "#5b3a8c"],
  ["#ffb74d", "#7a4f00"], ["#81c784", "#0e5b33"], ["#64b5f6", "#155fb0"],
  ["#e57373", "#96201a"], ["#ba68c8", "#5b3a8c"], ["#4db6ac", "#0f6b5c"],
  // 紫（判断 / 互斥节点那一族）
  ["#c3a6ec", "#5b3a8c"], ["#b3a4f5", "#5b3a8c"], ["#a9a2e0", "#5b3a8c"],
  // 节点内补充状态 / 徽标亮色（原仅用于暗底）
  ["#7ee8e0", "#0a6b65"], ["#8dffb5", "#0e5b33"], ["#ffb0b0", "#96201a"],
  ["#ffe08a", "#6a4d00"], ["#ddc2ff", "#5b3a8c"], ["#6fd8ff", "#0a7489"],
  ["#7fd4e8", "#0a7489"], ["#9fe8ff", "#0a7489"], ["#ffc98f", "#8a3f03"],
  ["#ffb0d4", "#9e225c"], ["#a8c8ff", "#155fb0"], ["#9fe3cd", "#0e5b33"],
  ["#e0c8ff", "#5b3a8c"], ["#dcbcff", "#5b3a8c"], ["#9dc0ff", "#155fb0"],
  ["#9ff0dd", "#0a6b65"], ["#a3ecbb", "#0e5b33"], ["#d3dde8", "#475467"],
  ["#a8efc6", "#0e5b33"], ["#a8cfff", "#155fb0"], ["#ffd59b", "#7a4f00"],
  ["#e0c4f5", "#5b3a8c"], ["#ffbcc7", "#96201a"], ["#e6d8ff", "#5b3a8c"],
  ["#ffd98a", "#6a4d00"], ["#a3e6d6", "#0f6b5c"], ["#c6e8dd", "#0f6b5c"],
  ["#b3d4ff", "#155fb0"], ["#f2d3a3", "#7a4f00"], ["#b2e3f5", "#0a7489"],
  ["#f6c6ab", "#8a3f03"], ["#e8c8e2", "#6e2c64"], ["#cfdae5", "#475467"],
  ["#56d6b8", "#0f6b5c"], ["#6fe3a5", "#0e5b33"], ["#6db4ff", "#155fb0"],
  ["#ffb454", "#8a3f03"], ["#ff8fa3", "#96201a"], ["#b18cff", "#5b3a8c"],
  ["#f0c14d", "#6a4d00"], ["#c9a0ff", "#5b3a8c"], ["#5ec8b0", "#0f6b5c"],
  ["#9ad0c0", "#0f6b5c"], ["#7eb8ff", "#155fb0"], ["#e8b86a", "#7a4f00"],
  ["#7ec8e8", "#0a7489"], ["#e8a07a", "#8a3f03"], ["#d0a0c8", "#6e2c64"],
  ["#8fa4b8", "#475467"],
  /* 注意：#c792ea（应用中心「风格」选中环那支亮紫）**故意不进这张表**。
     它同时被二十来处当边框 / 字色用（顶栏工具键、状态栏语音增强、开发节点的类型色 …），
     进表就会把这些地方一律改成紫色，越出「补漏」的范围；它作为阴影时改由
     mapColor 的 shadow 分支原值留用（见下面「写死十六进制的阴影基色」那段），
     一圈紫环不会再被译成近黑实线，也不再丢色相。 */
];
const ACCENT_MAP = new Map(ACCENTS.map(([a, b]) => [a, b]));

/* ── 二、面（background*）分档：源越暗 → 亮色侧越亮，保持「谁在谁上面」的层序 ──
   v5（用户口径「亮色不许出现纯白背景」）：整条阶梯下一档，#ffffff 换成最亮的淡灰
   #f7f9fb（= 手写层 --panel）。生成层里几百条写死的白底就是第一档来的，改这里一处即可。
   分档与 theme-daylight.css 令牌层同步：0.035→--panel / 0.075→--panel2 / 0.23→--bg /
   0.45→--bg2，任意相邻两档仍保持 ≥1.03 的层次，不会糊成一片。 */
const BG_BUCKETS = [
  [0.035, "#f7f9fb"],
  [0.075, "#f2f5fa"],
  [0.13, "#edf1f7"],
  [0.23, "#e8ecf3"],
  [0.45, "#e1e6ef"],
];
/* ── 三、线（border* / outline* / fill / stroke）→ 亮色侧三级梯度 ────────
   亮色的描边只有三档，全部取 css/theme-daylight.css 的令牌，不再各造一支灰：
     --line-hair    面板内区隔（表头下沿 / 行分隔 / 列分隔）
     --line         结构框（卡片 / 浮层 / 区域）
     --line-strong  控件可见边界（按钮 / 输入件，白底 3.07:1，过 WCAG 1.4.11）
   分档只看**源色在暗色世界里有多显眼**：暗色里几乎与底色同色的边（l < .20，
   #141414 / #2b2b2b 这类）在亮色里就是结构框 → --line；中间调灰（#6b6b6b 往上）
   在暗色里已经是一眼能看见的边 → 控件档 --line-strong。 */
const TOK = { hair: "var(--line-hair)", line: "var(--line)", strong: "var(--line-strong)" };
const LINE_BUCKETS = [
  [0.20, TOK.line],
  [1.01, TOK.strong],
];
/* 控件选择器：命中就无条件落 --line-strong（WCAG 1.4.11 对「控件可见边界」要求 ≥3:1）。
   输入件 / 按钮在暗色里常只给一条 rgba(255,255,255,.08) 的发丝边，光按 alpha 分档会
   把它们当成结构框，白底上还是看不出框 —— 所以选择器也算语义的一部分。 */
const CONTROL_SEL = /(^|[\s>+~,.:#[(])(input|select|textarea|button)([\s>+~,.:#[\]]|$)|btn|chip|\bico\b|-tab\b|tab\.|preset-sel|-ta\b/i;
/* 蒙层选择器：命中就整份值换成 --pop-scrim（浓度只由手写令牌层一处决定）。
   只认「铺满视口、把底下的界面压到后面」的那一族：#overlay / .mt-dialog / 搜索遮罩 /
   灯箱 / 工坊二级浮层 / 预览幕布 / 各种 -mask。小件上的深色淡墨（.md pre / .gv-note /
   .np-q-tip / .cdock-pop 这类深色小面板）不在此列 —— 它们不是蒙层，按原分档翻译。 */
const SCRIM_SEL = /#overlay\b|scrim|mt-dialog|mt-pop\b|lightbox|pdf-pv|apps-modal|-mask\b|curtain|tpl-sub-ov|yaml-viewer|review-dlg|pub-shot-cover|apps-dev-loading|appnode-picker|tts-confirm|eqmodal/;
const pick = (buckets, l) => {
  for (const [max, v] of buckets) if (l < max) return v;
  return null;
};

const COLOR_PROPS = new Set([
  "background", "background-color", "background-image",
  "border", "border-color", "border-top", "border-bottom", "border-left", "border-right",
  "border-top-color", "border-bottom-color", "border-left-color", "border-right-color",
  "border-block", "border-inline", "border-block-color", "border-inline-color",
  "box-shadow", "outline", "outline-color", "caret-color", "accent-color",
  "fill", "stroke", "stop-color", "flood-color",
  "scrollbar-color", "text-shadow",
]);
const COLOR_ONLY = new Set(["color"]);

function kindOf(prop) {
  if (prop === "color") return "text";
  if (/^(border|outline)/.test(prop)) return "line";
  if (prop === "box-shadow" || prop === "text-shadow") return "shadow";
  if (prop === "fill" || prop === "stroke" || prop === "stop-color" || prop === "flood-color") return "line";
  return "bg";
}

/* 一个颜色字面值 → 亮色侧的值；返回 null 表示「不动」
   hint.strong = 这条规则的选择器是控件（输入件 / 按钮 / 色板 …），线一律给控件档 */
function mapColor(raw, kind, hint) {
  const s = raw.trim().toLowerCase();
  const forceStrong = !!(hint && hint.strong);
  if (ACCENT_MAP.has(s)) return ACCENT_MAP.get(s);
  const m = /^rgba?\(([^)]+)\)$/.exec(s);
  if (m) {
    const p = m[1].split(/[,\s/]+/).filter(Boolean).map(Number);
    const [r, g, b] = p;
    let a = p.length > 3 ? p[3] : 1;
    if (a > 1) a = a / 100;
    if ([r, g, b].some((x) => Number.isNaN(x))) return null;
    /* 黑 / 近黑：阴影与压暗蒙层 → 冷灰蓝、浓度压低 */
    if (r < 40 && g < 40 && b < 40) {
      /* 黑边（border 上）：暗色世界靠「压黑」画出来的边界，语义分两支 ——
         ≥.3 的是硬边（色板描边 / 硬凹槽 / 虚线段），亮色下换成最轻一档发丝线
         （浅底上压一块黑影只会脏）；<.3 的只是把边压暗一点，本质是阴影，
         换成低浓度冷灰蓝，保留「软」的观感，不当硬线用。 */
      if (kind === "line") {
        if (forceStrong) return TOK.strong;
        if (a >= 0.3) return TOK.hair;
        const softEdge = Math.min(0.12, Math.max(0.03, a * 0.55));
        return "rgba(29, 42, 68, " + +softEdge.toFixed(2) + ")";
      }
      /* 半透明黑底 / 黑影：亮色侧一律是「冷灰墨」，但**填充**要落成一层看得见的面：
         原来填充下限是 .02（合成 #fafbfb，对白 1.04:1）—— 那 90 来条就是「近白底」本身：
         既不算填充（<1.2:1），又常常没有描边顶着，小键 / 小条在浅底上整片消失。
         现在填充下限 .05（合成 #f4f4f6，对白 1.10:1，与 --panel2 的 1.06 同量级、略沉一点）、
         系数 .5、上限仍是 .14；影子维持 .02 起（影子本来就该淡，硬了就是一圈灰雾）。 */
      const isShadow = kind === "shadow";
      const soft = Math.min(isShadow ? 0.20 : 0.14, Math.max(isShadow ? 0.02 : 0.05, a * (isShadow ? 0.4 : 0.5)));
      return "rgba(29, 42, 68, " + +soft.toFixed(2) + ")";
    }
    /* 白 / 近白：暗色里的高光与半透明白底 → 亮色里的低浓度冷灰（保留层级但不脏） */
    if (r > 200 && g > 200 && b > 200) {
      if (kind === "text") return a < 0.85 ? "rgba(29, 42, 68, " + +Math.max(0.55, a).toFixed(2) + ")" : "#1d2a44";
      /* 白边（border 上）：「按钮整个没边」的真正来源 —— rgba(255,255,255,.06~.14)
         是暗色里唯一能画出来的边，翻成 rgba(29,42,68,.02~.05) 就等于 1.02~1.2:1，
         白底上完全看不见。按暗色里那根线有多重分两档：
         ≥.16（已经是一眼能看见的边）→ 控件档 --line-strong；
         <.16（贴着底色的发丝线，多是结构框）→ 结构档 --line；
         控件选择器上的白边不论多细都走 --line-strong。 */
      if (kind === "line") return forceStrong || a >= 0.16 ? TOK.strong : TOK.line;
      /* 半透明白底（暗色里「比底亮一点点」的那层，rgba(255,255,255,.04~.3)）→ 亮色侧的
         「比白暗一点点」。浓度必须真的落成一层看得见的面：原来按 a×.35 且下限 .02 算，
         .04 的白底只译成 2% 墨（合成 #fafbfb，对白 1.04:1）—— 那就是全站补漏里那一批
         「近白底」：它既不算填充（<1.2），又没有描边顶着，于是小键 / 小条整片消失。
         现按下限 .05、系数 .5 算：.04 与 .1 都落 5%（合成 #f4f4f6，对白 1.10:1），
         .2 以上封顶 10%。上限仍是 .10 —— 再深就成了「第二个板块」。 */
      const soft = Math.min(0.10, Math.max(0.05, a * 0.5));
      return "rgba(29, 42, 68, " + +soft.toFixed(2) + ")";
    }
    /* 其余带色半透明（品牌色光晕 / 状态色底）：按强调色映射，保留 alpha */
    const asHex = rgb2hex({ r, g, b });
    if (ACCENT_MAP.has(asHex)) {
      const t = hex2rgb(ACCENT_MAP.get(asHex));
      return kind === "text"
        ? ACCENT_MAP.get(asHex)
        : "rgba(" + t.r + ", " + t.g + ", " + t.b + ", " + +a.toFixed(2) + ")";
    }
    /* 文字色：亮度 ≥ 0.30 的亮字 / 粉彩字在浅底一律过暗化钳位（保障 ≥5.5:1），且不做半透明 */
    if (kind === "text") {
      const l = lum({ r, g, b });
      if (l < 0.30) return null;
      if (isNeutralRgb({ r, g, b })) return l >= 0.65 ? "#101828" : "#475467";
      return rgb2hex(darkenToLum({ r, g, b }, 0.14));
    }
    /* 彩色亮边框 / 细线：浅底上同步压深到可见阈值（lum ≤ 0.24） */
    if (kind === "line") {
      const l = lum({ r, g, b });
      if (!isNeutralRgb({ r, g, b }) && l >= 0.35) {
        const d = darkenToLum({ r, g, b }, 0.24);
        return a < 0.99 ? "rgba(" + d.r + ", " + d.g + ", " + d.b + ", " + +Math.max(0.45, a).toFixed(2) + ")" : rgb2hex(d);
      }
    }
    /* 深色半透明面：按背景分档抬亮；线直接落三级令牌（不再 hex + 保 alpha 合成，
       令牌本身已经是亮色侧那一档，再叠 alpha 只会又变回「看不见」） */
    const l = lum({ r, g, b });
    if (l < 0.45) {
      if (kind === "line") return forceStrong ? TOK.strong : pick(LINE_BUCKETS, l);
      const t = pick(BG_BUCKETS, l);
      if (!t) return null;
      const tc = hex2rgb(t);
      return "rgba(" + tc.r + ", " + tc.g + ", " + tc.b + ", " + +Math.max(0.35, a).toFixed(2) + ")";
    }
    return null;
  }
  const m2 = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(s);
  if (!m2) return null;
  const c = hex2rgb(s);
  const l = lum(c);
  if (kind === "text") {
    /* 亮字 / 粉彩字 → 深墨 / 深同色系（lum ≥ 0.30 统一压暗至 ≤0.14，杜绝浅底浅字） */
    if (l >= 0.30) {
      if (isNeutralRgb(c)) return l >= 0.65 ? "#101828" : "#475467";
      return rgb2hex(darkenToLum(c, 0.14));
    }
    return null;
  }
  if (kind === "line" && !isNeutralRgb(c) && l >= 0.35) {
    return rgb2hex(darkenToLum(c, 0.24));
  }
  if (kind === "shadow") {
    /* 写死十六进制的阴影基色分两支，判据是「这是不是一块黑」：

       ① 深色（l < .20，实际就是 #000）：它有两种落法，两种都要求带 alpha ——
          · 整条影子自己就是这支色（`box-shadow: 0 2px 8px #000`）：不透明就是一块硬黑块；
          · 它只是 color-mix 里的基色（input-form.css 的
            `0 4px 14px color-mix(in srgb, #000 32%, transparent)`）：color-mix 的百分比
            与基色 alpha 相乘，32% × 45% ≈ 14%，正是浅底上影子该有的浓度。
          所以给半透明冷灰墨（.45）：单用时是一圈可见但不发黑的软影，进 color-mix 时浓度自动减半。

       ② 中间调 / 有色（.20 ≤ l < .50，如 .style-card.on 的 #c792ea）：它在暗色里是
          「一圈有色的内环 / 光晕」，不是影子。译成墨 → 一圈紫环变成一圈近黑实线（原来是这种
          错法）；译成灰 → 丢色相。**原值留用**，浓度交给使用处的 alpha，色相不动。 */
    if (l < 0.20) return "rgba(16, 24, 40, .45)";
    return null;
  }
  if (l >= 0.45) return null; // 已经够浅的面 / 线，不动
  if (kind === "line" && forceStrong) return TOK.strong;
  return pick(kind === "line" ? LINE_BUCKETS : BG_BUCKETS, l);
}

/* 蒙层判定：整份值里的颜色全是「近黑 + 半透明」（a ≥ .35），且至少有一个颜色。
   命中就把整份值换成 --pop-scrim —— 径向渐变那种三个同色 stops 也一并折叠成这一个值
   （暗色那圈本来就是同色 stops，只是靠 alpha 渐变做边缘，浅色侧不需要那层假渐变）。 */
function isScrimValue(value) {
  const colors = value.match(/rgba?\([^)]*\)|#[0-9a-fA-F]{3,8}\b/g);
  if (!colors || !colors.length) return false;
  return colors.every((raw) => {
    const s = raw.trim().toLowerCase();
    const m = /^rgba?\(([^)]+)\)$/.exec(s);
    if (!m) return false; // 不透明十六进制 = 实色面，不是蒙层
    const p = m[1].split(/[,\s/]+/).filter(Boolean).map(Number);
    let a = p.length > 3 ? p[3] : 1;
    if (a > 1) a /= 100;
    if ([p[0], p[1], p[2]].some((x) => Number.isNaN(x))) return false;
    return p[0] < 40 && p[1] < 40 && p[2] < 40 && a >= 0.35;
  });
}

/* ── 透明补灰底（v6 用户口径：亮色下所有透明都要补一层灰底，否则看不清）────────
   暗色世界把大量底色写成 `color-mix(in srgb, <色> N%, transparent)` —— 那是「半透明纱」，
   压在深底上靠底把色亮出来。transparent 在亮色里等于没有底：6~18% 的深色压到淡灰面上
   前后只差 1.02:1，chip / 段标 / 提示条 / 淡底徽标整片发虚，就是「看不清」那一类。
   这里把 color-mix 的基色从 transparent 换成令牌 --glass-base（灰色，值定义在手写
   theme-daylight.css 的令牌层），同一处变成「灰底 + 一点点色相」。
   边界（很关键）：
     · 只碰 background / background-color —— 描边、光晕、box-shadow 里的 transparent
       是「渐隐」，补灰会变成一圈硬边；
     · 值里带 gradient() / url() 的不碰 —— 那是渐隐纹理与图片，补灰就是一块硬色块；
     · 只换独立的 transparent 操作数（不是 transparent-a 这类标识符的一部分）。 */
const GLASS_BASE = "var(--glass-base, #e6ebf3)";
function glassifyBg(value) {
  if (!/color-mix\(/i.test(value) || /gradient\(|url\(/i.test(value)) return null;
  if (!/(^|[\s,(])transparent([\s,)]|$)/i.test(value)) return null;
  const out = value.replace(/(^|[\s,(])transparent(?=[\s,)])/gi, (m, pre) => pre + GLASS_BASE);
  return out === value ? null : out;
}

/* 把一段值里的颜色字面值逐个替换（保留其它 token 原样） */
function mapValue(value, kind, hint) {
  /* 蒙层：整份值换成一个令牌（只在 background / background-color 上，由调用方保证） */
  if (hint && hint.scrim && kind === "bg" && isScrimValue(value)) return "var(--pop-scrim)";
  /* 保护 conic-gradient(...) 彩虹边框：内部色标不翻成浅灰/深墨 */
  const conicSaved = [];
  const cleanVal = String(value || "").replace(/conic-gradient\((?:[^()]+|\([^()]*\))*\)/gi, (m) => {
    const idx = conicSaved.length;
    conicSaved.push(m);
    return `__MT_CONIC_${idx}__`;
  });
  let changed = false;
  let out = cleanVal.replace(/(#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\))/g, (raw) => {
    const mapped = mapColor(raw, kind, hint);
    if (mapped && mapped !== raw.toLowerCase()) {
      changed = true;
      return mapped;
    }
    return raw;
  });
  if (conicSaved.length) {
    out = out.replace(/__MT_CONIC_(\d+)__/g, (_, i) => conicSaved[Number(i)]);
  }
  if (!changed) return null;
  /* 兜底值本身被翻成同一个令牌时（var(--line, #2b2b2b) → var(--line, var(--line))）
     折叠成单层，别在生成物里留自指的 var() */
  return out.replace(/var\((--[\w-]+),\s*var\((--[\w-]+)\)\)/g, (all, a, b) => (a === b ? "var(" + a + ")" : all));
}

/* ── 四、极简 CSS 解析：拿到「选择器 → 声明」，递归进 @media / @supports ──── */
function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}
function findBlockEnd(src, openIdx) {
  let depth = 0;
  for (let i = openIdx; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}" && --depth === 0) return i;
  }
  return src.length;
}
/* 返回 [{ kind: "rule"|"at", prelude, rules: [...] , decls }] */
function parse(src, start = 0, end = src.length) {
  const nodes = [];
  let i = start;
  while (i < end) {
    const open = src.indexOf("{", i);
    if (open < 0 || open >= end) break;
    const prelude = src.slice(i, open).trim();
    const close = findBlockEnd(src, open);
    const body = src.slice(open + 1, close);
    if (prelude.startsWith("@")) {
      if (/^@(media|supports|container|layer)/.test(prelude)) nodes.push({ kind: "at", prelude, children: parse(src, open + 1, close) });
      /* @keyframes / @font-face / @page 等一律跳过 */
    } else if (prelude) {
      nodes.push({ kind: "rule", prelude, decls: splitDecls(body) });
    }
    i = close + 1;
  }
  return nodes;
}
function splitDecls(body) {
  const out = [];
  /* 声明里可能带 url(...) 或括号，按「顶层分号」切 */
  let depth = 0;
  let cur = "";
  for (const ch of body) {
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    if (ch === ";" && depth === 0) {
      if (cur.trim()) out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out.map((d) => {
    const k = d.indexOf(":");
    if (k < 0) return null;
    return { prop: d.slice(0, k).trim(), value: d.slice(k + 1).trim() };
  }).filter(Boolean);
}

const SKIP_SELECTOR = /^(:root|html|body\.theme-|body\.ef-skin\.theme-daylight)/;

const TRANSLATED_VARS = new Map([
  ["--lod-bg", "bg"],
  ["--tab-fill", "bg"],
  ["--lod-line", "line"],
  ["--rim", "line"],
  ["--lod-fg", "text"],
]);

function prefixSelector(sel) {
  const parts = [];
  for (const raw of sel.split(",")) {
    const s = raw.trim();
    if (!s) continue;
    if (/^(:root|html|body\.theme-|body\.ef-skin\.theme-|body\.skeuo-skin)/.test(s)) {
      continue;
    }
    if (/^body\.ef-skin\b/.test(s)) {
      parts.push(s.replace(/^body\.ef-skin/, "body.ef-skin.theme-light"));
      continue;
    }
    if (/^body\b/.test(s)) {
      parts.push(s.replace(/^body/, "body.ef-skin.theme-light"));
      parts.push(s.replace(/^body/, 'html[data-theme-mode="light"] body:where(:not(.ef-skin))'));
      continue;
    }
    parts.push("body.ef-skin.theme-light " + s);
    parts.push('html[data-theme-mode="light"] :where(body:not(.ef-skin)) ' + s);
  }
  return parts.join(", ");
}

let stat = { files: 0, rules: 0, kept: 0, decls: 0 };
function emit(nodes, out, indent = "") {
  for (const n of nodes) {
    if (n.kind === "at") {
      const lines = [];
      emit(n.children, lines, indent + "  ");
      if (lines.length) {
        out.push(indent + n.prelude + " {");
        out.push(...lines);
        out.push(indent + "}");
      }
      continue;
    }
    stat.rules++;
    const decls = [];
    /* 这条规则是不是在画控件（输入件 / 按钮 / 色板）：是的话线一律落控件档；
       是不是一块蒙层（#overlay / .mt-dialog / 灯箱 …）：是的话底色整份落 --pop-scrim */
    const hint = { strong: CONTROL_SEL.test(n.prelude), scrim: SCRIM_SEL.test(n.prelude) };
    let accentFill = false;
    for (const d of n.decls) {
      const prop = d.prop.toLowerCase();
      if (!/^(background|background-color)$/.test(prop)) continue;
      const m = mapValue(d.value, "bg", hint);
      if (!m) continue;
      const hexes = m.match(/#[0-9a-f]{6}/gi) || [];
      for (const h of hexes) {
        const c = hex2rgb(h);
        if (lum(c) < 0.32) accentFill = true;
      }
    }
    for (const d of n.decls) {
      const prop = d.prop.toLowerCase();
      const varKind = prop.startsWith("--") ? TRANSLATED_VARS.get(prop) : null;
      const isColorProp = COLOR_PROPS.has(prop) || COLOR_ONLY.has(prop) || !!varKind || /^(background|border|outline)/.test(prop);
      if (!isColorProp) continue;
      if (prop.startsWith("--") && !varKind) continue;
      const kind = varKind || (COLOR_ONLY.has(prop) ? "text" : kindOf(prop));
      const imp = /!important\s*$/i.test(d.value) ? " !important" : "";
      const rawVal = d.value.replace(/!important\s*$/i, "").trim();
      if (accentFill && prop === "color") {
        const c0 = parseAnyColor(rawVal);
        if (c0 && lum(c0) < 0.45) {
          decls.push("  " + prop + ": #ffffff" + imp + ";");
          continue;
        }
      }
      /* 蒙层只看 background / background-color：background-image 上的渐变纹理不能被换成单色 */
      const scrimHint = hint.scrim && (prop === "background" || prop === "background-color")
        ? hint
        : { strong: hint.strong, scrim: false };
      const mapped = mapValue(rawVal, kind, scrimHint);
      /* 半透明淡底 → 灰底：mapValue 只认色值字面值，`color-mix(…, transparent)` 里的
         transparent 是关键字，要在这之后单独补一层灰（映后值里同样含 transparent，
         所以两支都过一遍，与色值映射可以叠加）。 */
      const isBgSurface = prop === "background" || prop === "background-color";
      const glass = isBgSurface ? glassifyBg(mapped || rawVal) : null;
      const value2 = glass || mapped;
      if (value2) decls.push("  " + prop + ": " + value2 + imp + ";");
    }
    if (!decls.length) continue;
    const sel = prefixSelector(n.prelude);
    if (!sel || SKIP_SELECTOR.test(n.prelude.trim())) continue;
    stat.kept++;
    stat.decls += decls.length;
    out.push(indent + sel + " {");
    out.push(...decls.map((d) => indent + d));
    out.push(indent + "}");
  }
}

/* ── 主流程 ─────────────────────────────────────────────────────────────── */
const header = `/* ══════════════════════════════════════════════════════════════════════════
   亮色主题 · 皮肤层（**生成物，勿手改**）

   由 scripts/gen-theme-daylight-skin.mjs 生成：按一张显式的「字面值 → 令牌」映射表，
   把四档共用皮肤（css/theme-endfield.css）与各组件里写死的深色面 / 深色线 /
   黑色阴影 / 亮色文字 / 品牌强调色，批量翻译成亮色侧的值。
   所有规则前缀 body.ef-skin.theme-light —— 比 body.ef-skin 高一个类，
   稳定压过暗色皮肤，且不需要 !important。

   要改亮色的颜色：改令牌 → 改 css/theme-daylight.css（手写层）；
   要改这张映射表本身 → 改 scripts/gen-theme-daylight-skin.mjs 的 ACCENTS /
   BG_BUCKETS / LINE_BUCKETS / SCRIM_SEL（以及 mapColor 里的白边 / 黑边两支），
   再重跑生成，不要手改本文件。描边只有三级令牌：--line-hair / --line / --line-strong；
   蒙层只有一个令牌：--pop-scrim（浓度在手写令牌层定义，这里只把值换成它）。

   验收：node test/verify-theme-light-contrast.js（真机离屏渲染 + 逐元素对比度）
   ══════════════════════════════════════════════════════════════════════════ */

`;

const body = [];
const seen = new Set();
for (const name of SOURCES) {
  if (seen.has(name)) continue;
  seen.add(name);
  const p = path.join(CSS_DIR, name);
  if (!fs.existsSync(p)) continue;
  const src = stripComments(fs.readFileSync(p, "utf8"));
  const nodes = parse(src);
  const out = [];
  emit(nodes, out);
  if (!out.length) continue;
  stat.files++;
  body.push("/* ── 源：css/" + name + " ─────────────────────────────────────────────── */");
  body.push(...out);
  body.push("");
}

const text = header + body.join("\n") + "\n";
console.log("源文件 " + stat.files + " 个 / 扫到规则 " + stat.rules + " 条 / 保留 " + stat.kept + " 条 / 声明 " + stat.decls + " 条");
console.log("输出 " + (text.length / 1024).toFixed(1) + " KB → " + path.relative(ROOT, OUT));
if (!DRY) {
  fs.writeFileSync(OUT, text, "utf8");
  console.log("已写入");
}
