"use strict";
/* main/canvas-capture.js — 主进程视口矩形截图 IPC（view:captureRect）
 * 统一对 x/y/width/height 做非负整数钳制，并回传实际位图物理尺寸供渲染层精确校对 DPI。
 */

function registerCanvasCaptureIpc({ ipcMain, getMainWin, translate }) {
  const tr = typeof translate === "function" ? translate : (s) => s;
  ipcMain.handle("view:captureRect", async (_e, rect) => {
    const w = getMainWin();
    if (!w || w.isDestroyed()) return { ok: false, error: tr("未知错误") };
    const zf =
      w.webContents && typeof w.webContents.getZoomFactor === "function"
        ? Number(w.webContents.getZoomFactor()) || 1
        : 1;
    const x = Math.max(0, Math.round((Number(rect && rect.x) || 0) * zf));
    const y = Math.max(0, Math.round((Number(rect && rect.y) || 0) * zf));
    const width = Math.max(1, Math.round((Number(rect && rect.width) || 0) * zf));
    const height = Math.max(1, Math.round((Number(rect && rect.height) || 0) * zf));
    try {
      const image = await w.webContents.capturePage({ x, y, width, height });
      const size = image.getSize();
      if (!size || !size.width || !size.height) {
        return { ok: false, error: tr("生成总览图失败：") + "empty" };
      }
      return {
        ok: true,
        dataUrl: image.toDataURL(),
        width: size.width,
        height: size.height,
      };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
  });
}

module.exports = { registerCanvasCaptureIpc };
