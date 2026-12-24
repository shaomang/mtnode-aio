"use strict";
/**
 * music-common/preload-music-console.js — 5 个原生 C++ 音频插件控制台窗共享预加载桥。
 */
const { contextBridge, ipcRenderer } = require("electron");

const argPrefix = "--mtnode-music-ipc=";
const rawArg = (process.argv || []).find((a) => String(a).startsWith(argPrefix)) || "";
const IPC = rawArg ? rawArg.slice(argPrefix.length).replace(/[^a-z0-9_]/gi, "") : "aceflash";

function on(channel, cb) {
  const handler = (_e, data) => {
    try {
      if (typeof cb === "function") cb(data);
    } catch {}
  };
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

contextBridge.exposeInMainWorld("musicConsoleApi", {
  ipc: IPC,
  getStatus: () => ipcRenderer.invoke(`${IPC}:getStatus`),
  pickInstallDir: () => ipcRenderer.invoke(`${IPC}:pickInstallDir`),
  install: (opts) => ipcRenderer.invoke(`${IPC}:install`, opts || {}),
  cancelInstall: () => ipcRenderer.invoke(`${IPC}:cancelInstall`),
  start: () => ipcRenderer.invoke(`${IPC}:start`),
  stop: () => ipcRenderer.invoke(`${IPC}:stop`),
  setOption: (patch) => ipcRenderer.invoke(`${IPC}:setOption`, patch || {}),
  run: (params) => ipcRenderer.invoke(`${IPC}:run`, params || {}),
  cancelRun: (nodeId) => ipcRenderer.invoke(`${IPC}:cancelRun`, nodeId || ""),
  consoleTail: (n) => ipcRenderer.invoke(`${IPC}:consoleTail`, n),
  consoleClear: () => ipcRenderer.invoke(`${IPC}:consoleClear`),
  onConsole: (cb) => on(`${IPC}:console`, cb),
  onConsoleCleared: (cb) => on(`${IPC}:consoleCleared`, cb),
  onGpu: (cb) => on(`${IPC}:gpu`, cb),
  onProgress: (cb) => on(`${IPC}:progress`, cb),
  onConsoleChanged: (cb) => on(`${IPC}:consoleChanged`, cb),
});
