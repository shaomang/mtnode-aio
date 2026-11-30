"use strict";
/* im-avatar.js —— 「手机 IM 头像」图：把应用图标做成**圆形裁切安全**的 512×512 PNG。
 *
 * 手机端（微信 / QQ）的头像框是圆的，上传方图后由客户端按内切圆裁切。直接拿
 * build/icon.png 上传，四角会被切掉（图标本身是圆角方块，切完就缺角），所以这里
 * 先把图标缩到边长的 76%（四周各留 12%）、居中贴进 512×512 画布，边缘用图标四角
 * 采样色补齐（图标自带透明边就保持透明，不外扩背景色）。
 *
 * ── 两条口径（改之前先读）─────────────────────────────────────────────────
 * ① 为什么是 76%：圆的内切圆只保住中心 1/√2 ≈ 70.7% 的方框，贴边贴满的图标
 *    「四个角」必被裁。留到 76%（四周各 12%）既保住四角，主体又不至于缩得太小；
 *    数值写死在这里（CONTENT_RATIO），不引外部配置。
 * ② 为什么幂等复用：开一次面板就要显示一次头像，每次都重编码 512×512 是白费。
 *    按「源文件 mtime + size + 生成器版本」判缓存，命中且文件还在就直接返回原结果，
 *    不重写；换了图标（mtime/size 变）或改了输出规格（GEN_VER +1）才重做。
 *    缓存只在内存里（进程重启后重做一次，代价=一次 256×256 的解码，不再多写任何文件）。
 *
 * 通道口径：nativeImage 的 toBitmap / createFromBitmap 在同一平台上互为逆运算
 * （与 main.js 蒙版通路同一条经验），所以这里不解码通道顺序、按原样搬运；
 * 通道序不影响「alpha 在第 4 字节」这条判断。
 *
 * 边界：不联网、不改 icon 源文件、不写应用安装目录（产物只落 dataDir/im-avatar/）、
 * 零新依赖（只用 electron 的 nativeImage 与 node 的 fs / path）。
 */

const fs = require("fs");
const path = require("path");

/* 输出规格：IM 头像按正方形上传，客户端再按圆裁切。 */
const OUT_SIZE = 512;
/* 内容占边长比例（见文件头 ①）：76% = 四周各留 12%。 */
const CONTENT_RATIO = 0.76;
/* 产物相对数据目录的落点。 */
const OUT_REL = path.join("im-avatar", "mtnode-avatar.png");
/* 生成器版本：改了尺寸 / 比例 / 采样口径就 +1，让旧缓存失效。 */
const GEN_VER = 1;
/* 角点 alpha 低于这个值就算「透明边」（抗锯齿边的 alpha 通常是个位数）。 */
const ALPHA_OPAQUE = 128;

/**
 * 工厂：注入运行环境，返回 { get, clearCache }。
 *   appDir     应用目录（app.getAppPath()）：图标源按 appDir/build/icon.png → appDir/icon.png 找
 *   dataDir    数据目录（DATA()）：产物写 dataDir/im-avatar/mtnode-avatar.png
 *   nativeImage electron 的 nativeImage（由 main.js 注入，本文件不 require electron）
 *   log/errLog 日志出口（可省）
 */
function createImAvatar(opts) {
  const o = opts || {};
  const nativeImage = o.nativeImage;
  const appDir = String(o.appDir || "").trim();
  const dataDir = String(o.dataDir || "").trim();
  const log = typeof o.log === "function" ? o.log : null;
  const errLog = typeof o.errLog === "function" ? o.errLog : null;
  const cache = new Map(); /* 产物绝对路径 → { key, result } */

  /** 图标源候选（命中第一个存在的文件）：build/icon.png 优先，缺失退根 icon.png。 */
  function pickSource() {
    if (!appDir) return null;
    const candidates = [path.join(appDir, "build", "icon.png"), path.join(appDir, "icon.png")];
    for (const file of candidates) {
      try {
        const st = fs.statSync(file);
        if (!st.isFile() || !(st.size > 0)) continue;
        return { file: file, stamp: String(st.mtimeMs) + ":" + String(st.size) };
      } catch (_) {}
    }
    return null;
  }

  /** 四角采样：全是透明边就保持透明，否则用不透明角的平均色铺满四周并把 alpha 拉满。 */
  function edgeColor(bmp, w, h) {
    const at = (x, y) => (y * w + x) * 4;
    const corners = [at(0, 0), at(w - 1, 0), at(0, h - 1), at(w - 1, h - 1)];
    let transparent = 0;
    let r = 0;
    let g = 0;
    let b = 0;
    let n = 0;
    const solid = [];
    for (const i of corners) {
      if (bmp[i + 3] < ALPHA_OPAQUE) {
        transparent++;
        continue;
      }
      solid.push(i);
      r += bmp[i];
      g += bmp[i + 1];
      b += bmp[i + 2];
      n++;
    }
    /* 3/4 以上角点透明 = 图标自带透明边（圆角方块的典型形态）：不铺色，保持透明。 */
    if (transparent >= 3 || !n) return [0, 0, 0, 0];
    return [Math.round(r / n), Math.round(g / n), Math.round(b / n), 255];
  }

  /** 图标位图 → 512×512 画布（中心 76% 双线性缩放 + 四周填边色）。返回 RGBA 位图。 */
  function compose(bmp, sw, sh) {
    const box = Math.round(OUT_SIZE * CONTENT_RATIO);
    const scale = Math.min(box / sw, box / sh);
    const dw = Math.max(1, Math.min(OUT_SIZE, Math.round(sw * scale)));
    const dh = Math.max(1, Math.min(OUT_SIZE, Math.round(sh * scale)));
    const dx = Math.floor((OUT_SIZE - dw) / 2);
    const dy = Math.floor((OUT_SIZE - dh) / 2);
    const fill = edgeColor(bmp, sw, sh);
    const out = Buffer.alloc(OUT_SIZE * OUT_SIZE * 4);
    for (let i = 0; i < out.length; i += 4) {
      out[i] = fill[0];
      out[i + 1] = fill[1];
      out[i + 2] = fill[2];
      out[i + 3] = fill[3];
    }
    const sRow = sw * 4;
    for (let y = 0; y < dh; y++) {
      /* 目标像素中心 → 源坐标；夹到有效范围（边缘像素延展，不出半像素偏移） */
      let fy = ((y + 0.5) * sh) / dh - 0.5;
      fy = Math.max(0, Math.min(sh - 1, fy));
      const y0 = Math.floor(fy);
      const y1 = Math.min(sh - 1, y0 + 1);
      const wy = fy - y0;
      for (let x = 0; x < dw; x++) {
        let fx = ((x + 0.5) * sw) / dw - 0.5;
        fx = Math.max(0, Math.min(sw - 1, fx));
        const x0 = Math.floor(fx);
        const x1 = Math.min(sw - 1, x0 + 1);
        const wx = fx - x0;
        const i00 = y0 * sRow + x0 * 4;
        const i10 = y0 * sRow + x1 * 4;
        const i01 = y1 * sRow + x0 * 4;
        const i11 = y1 * sRow + x1 * 4;
        const t = ((dy + y) * OUT_SIZE + (dx + x)) * 4;
        for (let c = 0; c < 4; c++) {
          /* Skia 的位图是预乘 alpha 的，直接线性插值即正确的合成口径 */
          const top = bmp[i00 + c] * (1 - wx) + bmp[i10 + c] * wx;
          const bot = bmp[i01 + c] * (1 - wx) + bmp[i11 + c] * wx;
          const v = Math.round(top * (1 - wy) + bot * wy);
          out[t + c] = v < 0 ? 0 : v > 255 ? 255 : v;
        }
      }
    }
    return out;
  }

  /** 源图标 → PNG 字节（解不开返回 null，调用方回 {ok:false}，不静默产错图）。 */
  function render(file) {
    if (!nativeImage) return null;
    let raw;
    try {
      raw = fs.readFileSync(file);
    } catch (_) {
      return null;
    }
    let img;
    try {
      img = nativeImage.createFromBuffer(raw);
    } catch (_) {
      return null;
    }
    if (!img || img.isEmpty()) return null;
    const sz = (img.getSize && img.getSize()) || {};
    const sw = Math.max(0, Math.round(sz.width || 0));
    const sh = Math.max(0, Math.round(sz.height || 0));
    if (!(sw > 0 && sh > 0)) return null;
    let bmp;
    try {
      bmp = img.toBitmap();
    } catch (_) {
      return null;
    }
    if (!bmp || bmp.length !== sw * sh * 4) return null;
    const canvas = compose(bmp, sw, sh);
    try {
      const out = nativeImage.createFromBitmap(canvas, { width: OUT_SIZE, height: OUT_SIZE }).toPNG();
      return out && out.length ? out : null;
    } catch (_) {
      return null;
    }
  }

  /** 取头像图：{ ok, path, width, height, source } —— 任何异常都回 { ok:false, error }。 */
  function get() {
    try {
      if (!dataDir) return { ok: false, error: "数据目录不可用" };
      const out = path.join(dataDir, OUT_REL);
      const src = pickSource();
      if (!src) return { ok: false, error: "找不到图标源文件：" + (appDir || "(应用目录未知)") + " 下的 build/icon.png / icon.png" };
      const key = src.file + "|" + src.stamp + "|" + GEN_VER;
      const hit = cache.get(out);
      if (hit && hit.key === key && fs.existsSync(out)) return hit.result;
      const png = render(src.file);
      if (!png) return { ok: false, error: "图标解码失败：" + src.file };
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, png);
      const result = { ok: true, path: out, width: OUT_SIZE, height: OUT_SIZE, source: src.file };
      cache.set(out, { key: key, result: result });
      if (log) log("生成 " + out + " ← " + src.file);
      return result;
    } catch (e) {
      const msg = (e && e.message) || String(e);
      if (errLog) errLog("生成头像失败：" + msg);
      return { ok: false, error: msg };
    }
  }

  /** 清缓存（换图标后强制重做；正常流程靠 mtime+size 自动失效，面板用不上）。 */
  function clearCache() {
    cache.clear();
  }

  return { get: get, clearCache: clearCache };
}

module.exports = { createImAvatar: createImAvatar };
