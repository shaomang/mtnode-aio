"use strict";
const { contextBridge, ipcRenderer } = require("electron");

const api = {
  getStatus: () => ipcRenderer.invoke("h3:getStatus"),
  pickInstallDir: () => ipcRenderer.invoke("h3:pickInstallDir"),
  setInstallDir: (dir) => ipcRenderer.invoke("h3:setInstallDir", dir),
  install: (opts) => ipcRenderer.invoke("h3:install", opts || {}),
  agentRecoverInstall: (opts) => ipcRenderer.invoke("h3:agentRecoverInstall", opts || {}),
  selfRepair: (opts) => ipcRenderer.invoke("h3:selfRepair", opts || {}),
  /* 补装注意力加速：triton-windows + 匹配的 sageattention 预编译 wheel，宿主装完自己复检 */
  installSage: (opts) => ipcRenderer.invoke("h3:installSage", opts || {}),
  cancelInstall: () => ipcRenderer.invoke("h3:cancelInstall"),
  start: () => ipcRenderer.invoke("h3:start"),
  stop: () => ipcRenderer.invoke("h3:stop"),
  forceKillBackend: () => ipcRenderer.invoke("h3:forceKillBackend"),
  uninstallPreview: () => ipcRenderer.invoke("h3:uninstallPreview"),
  uninstall: (opts) => ipcRenderer.invoke("h3:uninstall", opts || {}),
  consoleTail: (n) => ipcRenderer.invoke("h3:consoleTail", n),
  /* 真清空日志文件（不只是清显示）：宿主 truncate 到 0 字节并广播 cleared */
  consoleClear: () => ipcRenderer.invoke("h3:consoleClear"),
  onConsoleCleared: (cb) => {
    const h = (_e, d) => {
      try {
        cb(d);
      } catch {}
    };
    ipcRenderer.on("h3:consoleCleared", h);
    return () => ipcRenderer.removeListener("h3:consoleCleared", h);
  },
  /* 左侧 Console 停靠面板：告知宿主面板开合与宽度（宿主据此把窗口往左撑 / 收，右边缘不动） */
  setConsolePane: (opts) => ipcRenderer.invoke("h3:setConsolePane", opts || {}),
  /* 右上角一键打开 ComfyUI 工作流编辑界面（opts.start = true 时先拉起后端） */
  openComfyUI: (opts) => ipcRenderer.invoke("h3:openComfyUI", opts || {}),
  freeDisk: () => ipcRenderer.invoke("h3:freeDisk"),
  setLaunchOpts: (opts) => ipcRenderer.invoke("h3:setLaunchOpts", opts || {}),
  downloadLowVramModels: () => ipcRenderer.invoke("h3:downloadLowVramModels"),
  /* 独立后处理（超分 / 补帧）：与生成解耦，管理窗 / 画布后处理节点单独调用 */
  postProcess: (params) => ipcRenderer.invoke("h3:postProcess", params || {}),
  wfList: (opts) => ipcRenderer.invoke("h3:wfList", opts || {}),
  wfImport: (input) => ipcRenderer.invoke("h3:wfImport", input || {}),
  wfRepair: (opts) => ipcRenderer.invoke("h3:wfRepair", opts || {}),
  wfCheckDeps: (id) => ipcRenderer.invoke("h3:wfCheckDeps", id),
  wfSupplyWeight: (opts) => ipcRenderer.invoke("h3:wfSupplyWeight", opts || {}),
  wfAskAgentDeps: (payload) => ipcRenderer.invoke("h3:wfAskAgentDeps", payload || {}),
  wfDelete: (id) => ipcRenderer.invoke("h3:wfDelete", id),
  wfRename: (id, title) => ipcRenderer.invoke("h3:wfRename", { id, title }),
  wfExport: (id) => ipcRenderer.invoke("h3:wfExport", id),
  wfValidate: (id) => ipcRenderer.invoke("h3:wfValidate", id),
  wfGet: (id) => ipcRenderer.invoke("h3:wfGet", id),
  /* 只读条目（内置模板 / ComfyUI 目录）另存为「我的工作流」 */
  wfClone: (opts) => ipcRenderer.invoke("h3:wfClone", opts || {}),
  wfTemplateExport: (mode) => ipcRenderer.invoke("h3:wfTemplateExport", mode),
  /* 「工作流编辑器」视图：把库里某条模板打开进内嵌 ComfyUI 编辑。
     单向（库 → ComfyUI 现场）：宿主不提供任何写回库的通道，收回库只能走「导入 JSON」。 */
  wfOpenInEditor: (opts) => ipcRenderer.invoke("h3:wfOpenInEditor", opts || {}),
  wfEditorGetView: () => ipcRenderer.invoke("h3:wfEditorGetView"),
  wfEditorClose: () => ipcRenderer.invoke("h3:wfEditorClose"),
  onProgress: (cb) => {
    const handler = (_e, data) => cb && cb(data);
    ipcRenderer.on("h3:progress", handler);
    return () => ipcRenderer.removeListener("h3:progress", handler);
  },
  onConsole: (cb) => {
    const handler = (_e, data) => cb && cb(data);
    ipcRenderer.on("h3:console", handler);
    return () => ipcRenderer.removeListener("h3:console", handler);
  },
  onGpu: (cb) => {
    const handler = (_e, data) => cb && cb(data);
    ipcRenderer.on("h3:gpu", handler);
    return () => ipcRenderer.removeListener("h3:gpu", handler);
  },
  /* Sage 自检一有结果就推一次（探测在后台跑，管理窗据此立刻刷新那一行状态） */
  onSage: (cb) => {
    const handler = (_e, data) => cb && cb(data);
    ipcRenderer.on("h3:sageChanged", handler);
    return () => ipcRenderer.removeListener("h3:sageChanged", handler);
  },
  /* 编辑器视图状态（真源在宿主）：页面 reload 后要能原地恢复浮层 */
  onWfEditorView: (cb) => {
    const handler = (_e, data) => cb && cb(data);
    ipcRenderer.on("h3:wfEditorViewChanged", handler);
    return () => ipcRenderer.removeListener("h3:wfEditorViewChanged", handler);
  },
  /* 「ComfyUI 编辑界面」后台启动作业状态（running / url / error）：启动中与失败都能看见 */
  onComfyOpen: (cb) => {
    const handler = (_e, data) => cb && cb(data);
    ipcRenderer.on("h3:comfyOpenChanged", handler);
    return () => ipcRenderer.removeListener("h3:comfyOpenChanged", handler);
  },
  close: () => {
    try {
      window.close();
    } catch {}
  },
};

contextBridge.exposeInMainWorld("h3Api", api);
