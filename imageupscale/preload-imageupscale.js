"use strict";
/* SeedVR2 图像超分辨率插件控制台预加载桥 */
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("imageupscaleApi", {
  status: () => ipcRenderer.invoke("imageupscale:getStatus"),
  install: (opts) => ipcRenderer.invoke("imageupscale:install", opts || {}),
  start: () => ipcRenderer.invoke("imageupscale:start"),
  stop: () => ipcRenderer.invoke("imageupscale:stop"),
  upscale: (p) => ipcRenderer.invoke("imageupscale:upscale", p || {}),
  cancelUpscale: () => ipcRenderer.invoke("imageupscale:cancelUpscale"),
  download7B: () => ipcRenderer.invoke("imageupscale:download7B"),
  pickInstallDir: () => ipcRenderer.invoke("imageupscale:pickInstallDir"),
  pickTestImage: () => ipcRenderer.invoke("imageupscale:pickTestImage"),
  setConfig: (patch) => ipcRenderer.invoke("imageupscale:setConfig", patch || {}),
  gpu: () => ipcRenderer.invoke("imageupscale:gpuProbe"),
  tail: (n) => ipcRenderer.invoke("imageupscale:consoleTail", n),
  clear: () => ipcRenderer.invoke("imageupscale:consoleClear"),
  openPath: (p) => ipcRenderer.invoke("imageupscale:openPath", p),
  onConsole: (cb) => {
    const h = (_e, payload) => cb(payload || {});
    ipcRenderer.on("imageupscale:console", h);
    return () => ipcRenderer.removeListener("imageupscale:console", h);
  },
  onProgress: (cb) => {
    const h = (_e, payload) => cb(payload || {});
    ipcRenderer.on("imageupscale:progress", h);
    return () => ipcRenderer.removeListener("imageupscale:progress", h);
  },
  onGpu: (cb) => {
    const h = (_e, payload) => cb(payload || {});
    ipcRenderer.on("imageupscale:gpu", h);
    return () => ipcRenderer.removeListener("imageupscale:gpu", h);
  },
});
