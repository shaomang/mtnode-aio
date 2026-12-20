/* mcp-extra.js — MCP 渲染层执行体门面（实现已拆分至 renderer/mcp/*.js） */
(function () {
  "use strict";
  const P = window._MTMcpParts || {};
  window.MTNodeMcpExtra = {
    run: P.run,
    tools: P.tools,
    sessionTask: P.sessionTask,
    mediaNode: P.mediaNode,
    handoffPrepare: P.handoffPrepare,
    handoffSend: P.handoffSend,
    canvasRead: P.canvasRead,
    canvasManage: P.canvasManage,
    prepareCanvasEdit: P.prepareCanvasEdit,
    postCanvasEdit: P.postCanvasEdit,
  };
})();
