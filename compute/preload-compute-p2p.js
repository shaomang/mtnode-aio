"use strict";
/**
 * 隐藏 WebRTC P2P 桥窗口的专用窄口预加载脚本（contextIsolation: true）。
 * 只暴露 computeP2pBridge 双向 IPC，不暴露任何文件系统或 Node 能力。
 */
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("computeP2pBridge", {
  send(event, payload) {
    ipcRenderer.send("compute:p2p:fromBridge", { event, payload });
  },
  onCommand(fn) {
    if (typeof fn !== "function") return () => {};
    const handler = (_e, msg) => {
      try { fn(msg); } catch {}
    };
    ipcRenderer.on("compute:p2p:toBridge", handler);
    return () => ipcRenderer.removeListener("compute:p2p:toBridge", handler);
  },
});
