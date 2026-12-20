"use strict";
/* renderer/app-canvas-meta.js — 图像像素尺寸与体积元信息缓存 */
const _imageMetaCache = new Map();
function formatBytes(n) {
  n = Number(n) || 0;
  if (n < 1024) return n + " B";
  if (n < 1024 * 1024)
    return (n / 1024).toFixed(n < 10 * 1024 ? 1 : 0) + " KB";
  return (n / (1024 * 1024)).toFixed(2) + " MB";
}
function formatImageMeta(m, p) {
  const parts = [];
  const name = p ? fileName(p) : "";
  if (name) parts.push(name);
  if (m && m.ok) {
    if (m.width > 0 && m.height > 0) parts.push(m.width + "×" + m.height);
    if (m.bytes > 0) parts.push(formatBytes(m.bytes));
  }
  return parts.join(" · ");
}
function invalidateImageMeta(p) {
  if (p) _imageMetaCache.delete(String(p));
}
async function getImageMeta(p) {
  const key = String(p || "");
  if (!key) return null;
  if (_imageMetaCache.has(key)) return _imageMetaCache.get(key);
  if (!window.api || !window.api.assetMeta) return null;
  const prom = window.api
    .assetMeta(key)
    .then((r) => {
      if (r && r.ok) {
        _imageMetaCache.set(key, r);
        return r;
      }
      _imageMetaCache.delete(key);
      return null;
    })
    .catch(() => {
      _imageMetaCache.delete(key);
      return null;
    });
  _imageMetaCache.set(key, prom);
  return prom;
}
function makeImageMetaEl(path, cls) {
  const el = document.createElement("div");
  el.className = cls || "img-meta";
  el.dataset.imgMeta = path || "";
  el.title = I18n.t("文件名 · 尺寸 · 大小（用于评估视觉输入 token）");
  el.textContent = path ? fileName(path) + " · …" : "";
  return el;
}
async function fillImageMetas() {
  const els = document.querySelectorAll("[data-img-meta]");
  for (const el of els) {
    if (!el.isConnected) continue;
    const p = el.dataset.imgMeta;
    if (!p) continue;
    const m = await getImageMeta(p);
    if (!el.isConnected) continue;
    const t = formatImageMeta(m, p);
    el.textContent = t || I18n.t("（无法读取）");
  }
}

/* file:// 同路径覆盖写入后需 bust，否则预览仍显示缓存旧图 */
