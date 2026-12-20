/* renderer/mcp/canvas-manage.js — MCP 画布管理（list / create / open / fit / rename） */
(function () {
  "use strict";
  const P = (window._MTMcpParts = window._MTMcpParts || {});
  const { wfNow, fastContentHash, resolveSuperInWf, resolveNodeRefInList } = P;

  async function canvasManage(params) {
    const p = params || {};
    const action = String(p.action || "list").trim() || "list";
    const cur = wfNow();

    if (action === "list") {
      const list = window.api && typeof window.api.wfList === "function" ? (await window.api.wfList()) || [] : [];
      const q = String(p.query || "").trim().toLowerCase();
      const canvases = list
        .filter((w) => {
          if (!w) return false;
          if (!q) return true;
          return (
            String(w.name || "").toLowerCase().includes(q) ||
            String(w.workspace || "").toLowerCase().includes(q) ||
            String(w.id || "").toLowerCase().includes(q)
          );
        })
        .map((w) => ({
          id: w.id,
          name: w.name,
          nodes: w.nodes,
          workspace: w.workspace || "",
          active: !!(cur && String(cur.id) === String(w.id)),
        }));
      return {
        ok: true,
        action: "list",
        active: cur ? String(cur.id || "") : "",
        count: canvases.length,
        canvases,
      };
    }

    if (action === "create") {
      let ws = String(p.workspace || "").trim();
      if (ws && window.api && typeof window.api.fileIsDir === "function") {
        const okDir = await window.api.fileIsDir(ws);
        if (!okDir) return { ok: false, error: "INVALID_WORKSPACE", message: "工作目录不存在或不是目录：" + ws };
      }
      if (!ws) ws = String((cur && cur.workspace) || "").trim();
      const id = "wf_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      const name = String(p.name || "").trim() || "新画布";
      const wf = { id, name, nodes: [], wires: [], groups: [], marks: [], workspace: ws };
      const r = await window.api.wfSave(id, wf);
      if (r && r.ok === false) {
        return { ok: false, error: "CREATE_FAILED", message: "创建画布失败：" + String(r.error || "写盘失败") };
      }
      if (typeof trackWorkflow === "function") {
        try {
          trackWorkflow(id, name);
        } catch (_) {}
      }
      const shouldOpen = p.open !== false;
      if (shouldOpen && typeof loadWorkflow === "function") {
        await loadWorkflow(id);
      }
      const liveWf = wfNow();
      return {
        ok: true,
        action: "create",
        canvas: { id, name, workspace: ws, active: shouldOpen },
        contentHash: fastContentHash(liveWf && liveWf.id === id ? liveWf : wf),
      };
    }

    if (action === "open") {
      const wf = p.canvas ? await window.MTNodeMcp.resolveWf(p.canvas) : cur;
      if (!wf) return { ok: false, error: "NO_CANVAS", message: "找不到目标画布" };
      if ((!cur || cur.id !== wf.id) && typeof loadWorkflow === "function") {
        await loadWorkflow(wf.id);
      }
      let fitted = false;
      if (p.fit !== false && typeof fitCanvas === "function") {
        fitCanvas();
        fitted = true;
      }
      return {
        ok: true,
        action: "open",
        canvas: { id: wf.id, name: wf.name || "", workspace: wf.workspace || "", active: true },
        fitted,
        contentHash: fastContentHash(wfNow() || wf),
      };
    }

    if (action === "fit") {
      const wf = p.canvas ? await window.MTNodeMcp.resolveWf(p.canvas) : cur;
      if (!wf) return { ok: false, error: "NO_CANVAS", message: "没有可用的画布" };
      if ((!cur || cur.id !== wf.id) && typeof loadWorkflow === "function") {
        await loadWorkflow(wf.id);
      }
      if (typeof fitCanvas === "function") fitCanvas();
      return {
        ok: true,
        action: "fit",
        canvas: { id: wf.id, name: wf.name || "" },
      };
    }

    if (action === "rename") {
      const name = String(p.name || "").trim();
      if (!name) return { ok: false, error: "NO_NAME", message: "rename 需要 name" };
      const wf = p.canvas ? await window.MTNodeMcp.resolveWf(p.canvas) : cur;
      if (!wf) return { ok: false, error: "NO_CANVAS", message: "找不到目标画布" };
      if (typeof renameWorkflowByRef === "function") {
        await renameWorkflowByRef(wf.id, name);
      } else {
        wf.name = name;
        if (typeof persistWf === "function") persistWf(wf);
        else if (window.api && typeof window.api.wfSave === "function") await window.api.wfSave(wf.id, wf);
      }
      return {
        ok: true,
        action: "rename",
        canvas: { id: wf.id, name },
      };
    }

    if (action === "setWorkspace") {
      const ws = String(p.workspace || "").trim();
      if (ws && window.api && typeof window.api.fileIsDir === "function") {
        const okDir = await window.api.fileIsDir(ws);
        if (!okDir) return { ok: false, error: "INVALID_WORKSPACE", message: "工作目录不存在或不是目录：" + ws };
      }
      const wf = p.canvas ? await window.MTNodeMcp.resolveWf(p.canvas) : cur;
      if (!wf) return { ok: false, error: "NO_CANVAS", message: "找不到目标画布" };
      wf.workspace = ws;
      if (typeof persistWf === "function") persistWf(wf);
      else if (window.api && typeof window.api.wfSave === "function") await window.api.wfSave(wf.id, wf);
      if (cur && cur.id === wf.id && typeof renderStatus === "function") renderStatus();
      return {
        ok: true,
        action: "setWorkspace",
        canvas: { id: wf.id, name: wf.name || "", workspace: ws },
        contentHash: fastContentHash(wf),
      };
    }

    if (action === "undo" || action === "redo") {
      const wf = p.canvas ? await window.MTNodeMcp.resolveWf(p.canvas) : cur;
      if (!wf) return { ok: false, error: "NO_CANVAS", message: "没有可用的画布" };
      if ((!cur || cur.id !== wf.id) && typeof loadWorkflow === "function") {
        await loadWorkflow(wf.id);
      }
      if (action === "undo" && typeof undo === "function") undo();
      if (action === "redo" && typeof redo === "function") redo();
      const liveWf = wfNow() || wf;
      return {
        ok: true,
        action,
        canvas: { id: liveWf.id, name: liveWf.name || "" },
        contentHash: fastContentHash(liveWf),
      };
    }

    if (action === "select") {
      const wf = p.canvas ? await window.MTNodeMcp.resolveWf(p.canvas) : cur;
      if (!wf) return { ok: false, error: "NO_CANVAS", message: "没有可用的画布" };
      if ((!cur || cur.id !== wf.id) && typeof loadWorkflow === "function") {
        await loadWorkflow(wf.id);
      }
      const tokens = Array.isArray(p.ids) ? p.ids : p.node ? [p.node] : [];
      const picked = [];
      const nodes = Array.isArray(wf.nodes) ? wf.nodes : [];
      for (const tok of tokens) {
        const hit = resolveNodeRefInList(nodes, tok);
        if (hit && !picked.includes(hit.id)) picked.push(hit.id);
      }
      if (typeof S === "object" && S) {
        S.selSet = new Set(picked);
        S.sel = picked[0] || null;
        S.selGroup = null;
        S.selWire = null;
        if (typeof renderCanvas === "function") renderCanvas();
      }
      return {
        ok: true,
        action: "select",
        canvas: { id: wf.id, name: wf.name || "" },
        selected: picked,
      };
    }

    if (action === "enterSuper") {
      const wf = p.canvas ? await window.MTNodeMcp.resolveWf(p.canvas) : cur;
      if (!wf) return { ok: false, error: "NO_CANVAS", message: "没有可用的画布" };
      if ((!cur || cur.id !== wf.id) && typeof loadWorkflow === "function") {
        await loadWorkflow(wf.id);
      }
      const token = String(p.scope || p.superId || "").trim();
      if (!token) {
        if (typeof resetSuperFocus === "function") resetSuperFocus();
        if (typeof renderCanvas === "function") renderCanvas();
        return { ok: true, action: "enterSuper", superFocus: "" };
      }
      const sc = resolveSuperInWf(wf, token);
      if (sc && sc.error) return { ok: false, error: "NO_SUPER", message: sc.error };
      if (!sc || !sc.host) return { ok: false, error: "NO_SUPER", message: "找不到节点层：" + token };
      if (typeof enterSuper === "function") enterSuper(sc.host, { toast: false });
      else if (typeof setSuperFocus === "function") setSuperFocus(sc.host.id);
      return {
        ok: true,
        action: "enterSuper",
        superFocus: sc.host.id,
        title: sc.host.title || "",
      };
    }

    return { ok: false, error: "BAD_ACTION", message: "未知 canvas_list action：" + action };
  }


  Object.assign(P, { canvasManage });
})();
