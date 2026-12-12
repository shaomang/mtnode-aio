"use strict";
/* MOSS Image 兜底控制台窗预加载桥 */
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("mossimageApi", {
  status: () => ipcRenderer.invoke("mossimage:getStatus"),
  install: (opts) => ipcRenderer.invoke("mossimage:install", opts || {}),
  start: () => ipcRenderer.invoke("mossimage:start"),
  stop: () => ipcRenderer.invoke("mossimage:stop"),
  generate: (p) => ipcRenderer.invoke("mossimage:generate", p || {}),
  cancelGenerate: () => ipcRenderer.invoke("mossimage:cancelGenerate"),
  pickInstallDir: () => ipcRenderer.invoke("mossimage:pickInstallDir"),
  setConfig: (patch) => ipcRenderer.invoke("mossimage:setConfig", patch || {}),
  gpu: () => ipcRenderer.invoke("mossimage:gpuProbe"),
  tail: (n) => ipcRenderer.invoke("mossimage:consoleTail", n),
  clear: () => ipcRenderer.invoke("mossimage:consoleClear"),
  openPath: (p) => ipcRenderer.invoke("mossimage:openPath", p),
  listLoras: () => ipcRenderer.invoke("mossimage:listLoras"),
  onConsole: (cb) => {
    const h = (_e, payload) => cb(payload || {});
    ipcRenderer.on("mossimage:console", h);
    return () => ipcRenderer.removeListener("mossimage:console", h);
  },
  onProgress: (cb) => {
    const h = (_e, payload) => cb(payload || {});
    ipcRenderer.on("mossimage:progress", h);
    return () => ipcRenderer.removeListener("mossimage:progress", h);
  },
  onGpu: (cb) => {
    const h = (_e, payload) => cb(payload || {});
    ipcRenderer.on("mossimage:gpu", h);
    return () => ipcRenderer.removeListener("mossimage:gpu", h);
  },
});
