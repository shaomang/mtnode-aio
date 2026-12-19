"use strict";
/**
 * 统一 ComfyUI 控制台预加载桥（contextIsolation 白名单）。
 */
const { contextBridge, ipcRenderer, webUtils } = require("electron");

function readArg(prefix) {
  const hit = process.argv.find((a) => String(a || "").startsWith(prefix));
  return hit ? String(hit).slice(prefix.length) : "";
}

const initialPluginId = readArg("--comfy-plugin=");
const initialTheme = readArg("--mtnode-theme=") || "industrial";

function on(channel, cb) {
  const h = (_e, data) => {
    try {
      if (typeof cb === "function") cb(data);
    } catch {}
  };
  ipcRenderer.on(channel, h);
  return () => ipcRenderer.removeListener(channel, h);
}

contextBridge.exposeInMainWorld("comfyConsoleApi", {
  initialPluginId,
  initialTheme,
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file) || "";
    } catch {
      return "";
    }
  },
  getSpec: (pluginId) => ipcRenderer.invoke("comfy:getSpec", pluginId),
  getTheme: () => ipcRenderer.invoke("comfy:getTheme"),
  getStatus: (pluginId) => ipcRenderer.invoke("comfy:getStatus", pluginId),
  start: (pluginId) => ipcRenderer.invoke("comfy:start", pluginId),
  stop: (pluginId) => ipcRenderer.invoke("comfy:stop", pluginId),
  forceKill: (pluginId) => ipcRenderer.invoke("comfy:forceKill", pluginId),
  openInstallWindow: (pluginId, action) => ipcRenderer.invoke("comfy:openInstallWindow", { pluginId, action }),
  setRuntimeConfig: (pluginId, patch) => ipcRenderer.invoke("comfy:setRuntimeConfig", { pluginId, patch }),
  gpuProbe: (pluginId) => ipcRenderer.invoke("comfy:gpuProbe", pluginId),
  consoleTail: (pluginId, lines) => ipcRenderer.invoke("comfy:consoleTail", { pluginId, lines }),
  consoleClear: (pluginId) => ipcRenderer.invoke("comfy:consoleClear", pluginId),
  openPath: (p) => ipcRenderer.invoke("comfy:openPath", p),
  openComfyUI: (pluginId, start) => ipcRenderer.invoke("comfy:openComfyUI", { pluginId, start }),
  wfList: (pluginId, force) => ipcRenderer.invoke("comfy:wfList", { pluginId, force }),
  wfGet: (pluginId, id) => ipcRenderer.invoke("comfy:wfGet", { pluginId, id }),
  wfImport: (pluginId, input) => ipcRenderer.invoke("comfy:wfImport", { pluginId, input }),
  wfRepair: (pluginId, opts) => ipcRenderer.invoke("comfy:wfRepair", { pluginId, ...(opts || {}) }),
  wfCheckDeps: (pluginId, id) => ipcRenderer.invoke("comfy:wfCheckDeps", { pluginId, id }),
  wfSupplyWeight: (pluginId, opts) => ipcRenderer.invoke("comfy:wfSupplyWeight", { pluginId, ...(opts || {}) }),
  wfAskAgentDeps: (pluginId, payload) => ipcRenderer.invoke("comfy:wfAskAgentDeps", { pluginId, ...(payload || {}) }),
  wfPickJson: () => ipcRenderer.invoke("comfy:wfPickJson"),
  pickFile: (kind) => ipcRenderer.invoke("comfy:pickFile", { kind }),
  wfClone: (pluginId, id, title) => ipcRenderer.invoke("comfy:wfClone", { pluginId, id, title }),
  wfRename: (pluginId, id, title) => ipcRenderer.invoke("comfy:wfRename", { pluginId, id, title }),
  wfDelete: (pluginId, id) => ipcRenderer.invoke("comfy:wfDelete", { pluginId, id }),
  wfExport: (pluginId, id) => ipcRenderer.invoke("comfy:wfExport", { pluginId, id }),
  wfValidate: (pluginId, id) => ipcRenderer.invoke("comfy:wfValidate", { pluginId, id }),
  wfEnsureModels: (pluginId, id) => ipcRenderer.invoke("comfy:wfEnsureModels", { pluginId, id }),
  wfEnsureNodes: (pluginId, opts) => ipcRenderer.invoke("comfy:wfEnsureNodes", { pluginId, ...(opts || {}) }),
  modelsDownloadState: (pluginId) => ipcRenderer.invoke("comfy:modelsDownloadState", { pluginId }),
  modelsCancel: (taskKey) => ipcRenderer.invoke("comfy:modelsCancel", { taskKey }),
  wfSyncParams: (pluginId, opts) => ipcRenderer.invoke("comfy:wfSyncParams", { pluginId, ...(opts || {}) }),
  wfObjectInfo: (pluginId) => ipcRenderer.invoke("comfy:wfObjectInfo", pluginId),
  wfOpenInEditor: (pluginId, id) => ipcRenderer.invoke("comfy:wfOpenInEditor", { pluginId, id }),
  wfEditorSaveSync: (pluginId, opts) => ipcRenderer.invoke("comfy:wfEditorSaveSync", { pluginId, ...(opts || {}) }),
  wfEditorClose: (pluginId) => ipcRenderer.invoke("comfy:wfEditorClose", pluginId),
  wfRunTest: (pluginId, payload) => ipcRenderer.invoke("comfy:wfRunTest", { pluginId, payload }),
  cancelGenerate: (pluginId) => ipcRenderer.invoke("comfy:cancelGenerate", pluginId),
  specialAction: (pluginId, actionId, args) => ipcRenderer.invoke("comfy:specialAction", { pluginId, actionId, args }),
  loraList: (pluginId) => ipcRenderer.invoke("comfy:loraList", pluginId),
  loraDownload: (pluginId, req) => ipcRenderer.invoke("comfy:loraDownload", { pluginId, req }),
  loraImport: (pluginId, opts) => ipcRenderer.invoke("comfy:loraImport", { pluginId, opts }),
  loraPickFile: (pluginId) => ipcRenderer.invoke("comfy:loraPickFile", pluginId),
  loraUpdateMeta: (pluginId, filename, patch) => ipcRenderer.invoke("comfy:loraUpdateMeta", { pluginId, filename, patch }),
  loraDelete: (pluginId, filename) => ipcRenderer.invoke("comfy:loraDelete", { pluginId, filename }),
  downloadWeight: (pluginId, variant) => ipcRenderer.invoke("comfy:downloadWeight", { pluginId, variant }),
  onThemeChanged: (cb) => on("comfy:themeChanged", cb),
  onConsole: (cb) => on("comfy:console", cb),
  onConsoleCleared: (cb) => on("comfy:consoleCleared", cb),
  onProgress: (cb) => on("comfy:progress", cb),
  onGpu: (cb) => on("comfy:gpu", cb),
  onStatusChanged: (cb) => on("comfy:statusChanged", cb),
  onEditorViewChanged: (cb) => on("comfy:editorViewChanged", cb),
  onModelsProgress: (cb) => on("comfy:modelsProgress", cb),
  onLoraProgress: (cb) => on("comfy:loraProgress", cb),
  onLorasChanged: (cb) => on("comfy:lorasChanged", cb),
  onSwitchTab: (cb) => on("comfy:switchTab", cb),
});
