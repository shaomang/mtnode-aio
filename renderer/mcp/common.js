/* renderer/mcp/common.js — MCP 渲染层共享纯工具函数 */
(function () {
  "use strict";
  const P = (window._MTMcpParts = window._MTMcpParts || {});

  function t(s) {
    return typeof I18n !== "undefined" && I18n && typeof I18n.t === "function" ? I18n.t(s) : s;
  }

  function wfNow() {
    return typeof currentVisibleWf === "function" ? currentVisibleWf() : S.wf;
  }

  function errOut(e) {
    return { ok: false, error: String((e && e.code) || ""), message: String((e && e.message) || e) };
  }

  async function contentHashOf(wf) {
    const snap = await runAgainstWf(wf, () =>
      canvasSnapshotFull({ detail: "minimal" }, { wf: wf, restrict: false }),
    );
    return String((snap && snap.contentHash) || "");
  }

  function snap8(v) {
    return Math.round(Number(v || 0) / 8) * 8;
  }

  function clipReadStr(s, n) {
    const t = String(s == null ? "" : s);
    return n > 0 && t.length > n ? t.slice(0, n) + "…" : t;
  }

  function basenameOf(p) {
    const s = String(p || "").trim();
    if (!s) return "";
    const i = Math.max(s.lastIndexOf("/"), s.lastIndexOf("\\"));
    return i >= 0 ? s.slice(i + 1) : s;
  }

  function fastContentHash(wf) {
    try {
      if (typeof MTCanvasDoc === "object" && MTCanvasDoc && typeof MTCanvasDoc.snapshotContentHashOf === "function") {
        const host = typeof canvasDocHost === "function" ? canvasDocHost() : { state: { wf } };
        return String(MTCanvasDoc.snapshotContentHashOf(host, wf) || "");
      }
    } catch (_) {}
    return "";
  }

  function resolveSuperInWf(wf, token) {
    const raw = String(token || "").trim();
    if (!raw || raw === "global" || raw === "all" || raw === "*") return null;
    const nodes = (wf && Array.isArray(wf.nodes) && wf.nodes) || [];
    const byId = nodes.find((n) => n && n.id === raw);
    if (byId) return byId.kind === "super" ? { host: byId } : { error: "节点不是 super 壳：" + raw };
    const byTitle = nodes.filter((n) => n && n.kind === "super" && String(n.title || "") === raw);
    if (byTitle.length === 1) return { host: byTitle[0] };
    if (byTitle.length > 1) return { error: "scope 标题有歧义：" + raw };
    return { error: "找不到 scope：" + raw };
  }

  function resolveNodeRefInList(nodes, token) {
    const s = String(token || "").trim();
    if (!s) return null;
    const byId = nodes.find((n) => n && n.id === s);
    if (byId) return byId;
    const byTitle = nodes.filter((n) => n && String(n.title || "") === s);
    return byTitle.length === 1 ? byTitle[0] : null;
  }

  Object.assign(P, {
    t,
    wfNow,
    errOut,
    contentHashOf,
    snap8,
    clipReadStr,
    basenameOf,
    fastContentHash,
    resolveSuperInWf,
    resolveNodeRefInList,
  });
})();
