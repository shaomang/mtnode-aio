"use strict";
/* Krea 2 兜底控制台窗预加载桥 */
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("krea2Api", {
  status: () => ipcRenderer.invoke("krea2:getStatus"),
  install: (opts) => ipcRenderer.invoke("krea2:install", opts || {}),
  start: () => ipcRenderer.invoke("krea2:start"),
  stop: () => ipcRenderer.invoke("krea2:stop"),
  generate: (p) => ipcRenderer.invoke("krea2:generate", p || {}),
  cancelGenerate: () => ipcRenderer.invoke("krea2:cancelGenerate"),
  pickInstallDir: () => ipcRenderer.invoke("krea2:pickInstallDir"),
  setConfig: (patch) => ipcRenderer.invoke("krea2:setConfig", patch || {}),
  gpu: () => ipcRenderer.invoke("krea2:gpuProbe"),
  tail: (n) => ipcRenderer.invoke("krea2:consoleTail", n),
  clear: () => ipcRenderer.invoke("krea2:consoleClear"),
  openPath: (p) => ipcRenderer.invoke("krea2:openPath", p),
  listLoras: () => ipcRenderer.invoke("krea2:listLoras"),
  onConsole: (cb) => {
    const h = (_e, payload) => cb(payload || {});
    ipcRenderer.on("krea2:console", h);
    return () => ipcRenderer.removeListener("krea2:console", h);
  },
  onProgress: (cb) => {
    const h = (_e, payload) => cb(payload || {});
    ipcRenderer.on("krea2:progress", h);
    return () => ipcRenderer.removeListener("krea2:progress", h);
  },
  onGpu: (cb) => {
    const h = (_e, payload) => cb(payload || {});
    ipcRenderer.on("krea2:gpu", h);
    return () => ipcRenderer.removeListener("krea2:gpu", h);
  },
});
