"use strict";
/* ============ 显式批量容器与批量清单界面 (renderer/app-batch-ui.js) ============
 *
 * 依赖：renderer/app-batch.js (window.MTBatch)、app.js、app-canvas.js。
 * 纪律：
 *   · 所有浮层（#bcInputOverlay 与 registerNodeSettingsForm("batch_loop")）一律 persistent，
 *     禁止点击背景蒙层自动关闭，只能通过 ✕ / Esc 关闭；
 *   · 主题样式走 css/batch.css 的语义 CSS 变量；
 *   · 在 app-canvas.js 之后装载，因此 registerNodeSettingsForm("batch_loop", ...) 直接可用。
 * ============================================================================ */
(function () {
  function T(s, vars) {
    if (typeof I18n !== "undefined" && I18n && typeof I18n.t === "function") {
      return I18n.t(s, vars);
    }
    let out = String(s == null ? "" : s);
    if (vars && typeof vars === "object") {
      for (const [k, v] of Object.entries(vars)) {
        out = out.split("{" + k + "}").join(String(v == null ? "" : v));
      }
    }
    return out;
  }

  function el(tag, cls, text) {
    const d = document.createElement(tag);
    if (cls) d.className = cls;
    if (text != null) d.textContent = String(text);
    return d;
  }

  function batchApi() {
    return typeof window !== "undefined" ? window.MTBatch : null;
  }

  const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|avif)$/i;
  const AUDIO_EXT_RE = /\.(mp3|wav|m4a|flac|aac|ogg)$/i;
  const VIDEO_EXT_RE = /\.(mp4|mov|mkv|webm|avi|m4v)$/i;
  const TEXT_EXT_RE = /\.(txt|md|markdown|json|ya?ml|csv)$/i;

  function guessFileKind(p) {
    const s = String(p || "").trim();
    if (IMAGE_EXT_RE.test(s)) return "image";
    if (AUDIO_EXT_RE.test(s)) return "audio";
    if (VIDEO_EXT_RE.test(s)) return "video";
    if (TEXT_EXT_RE.test(s)) return "text";
    return "file";
  }

  async function appendFilesToBatchInput(node, paths) {
    const B = batchApi();
    if (!B || !node || !Array.isArray(paths) || !paths.length) return 0;
    B.ensureBatchInputState(node);
    if (typeof pushHistory === "function") pushHistory();
    let added = 0;
    for (const p of paths) {
      if (!p) continue;
      const base = String(p).split(/[\\/]/).pop() || "file";
      const stem = base.replace(/\.[^.]+$/, "") || base;
      const fk = guessFileKind(p);
      let val = null;
      if (fk === "image" && typeof copyImageFromPath === "function") {
        try {
          const copied = await copyImageFromPath(p, node.id);
          val = { kind: "image", path: copied.path };
        } catch (_) {
          val = { kind: "image", path: p };
        }
      } else if (fk === "text" && window.api && typeof window.api.fileReadText === "function") {
        try {
          const r = await window.api.fileReadText(p);
          if (r && r.ok && typeof r.text === "string" && r.text.length <= 262144) {
            val = { kind: "text", text: r.text };
          } else {
            val = { kind: "file", path: p };
          }
        } catch (_) {
          val = { kind: "file", path: p };
        }
      } else {
        val = { kind: fk === "text" ? "file" : fk, path: p };
      }

      if (node.batchInputMode === "table") {
        const col0 = node.columns[0];
        const fields = {};
        if (col0) fields[col0.name] = val;
        node.items.push({
          id: B.mkId("bi"),
          title: stem,
          enabled: true,
          value: { kind: "record", fields, text: B.formatRecordText(fields) },
          meta: { sourceName: base },
        });
      } else {
        node.items.push({
          id: B.mkId("bi"),
          title: stem,
          enabled: true,
          value: val,
          meta: { sourceName: base },
        });
      }
      added += 1;
    }
    if (added) {
      if (typeof clearDownstream === "function") clearDownstream(node.id);
      if (typeof scheduleSave === "function") scheduleSave();
      if (typeof renderCanvas === "function") renderCanvas();
    }
    return added;
  }

  async function pickAndAddFiles(node, onDone) {
    if (!window.api || typeof window.api.fileOpenDialog !== "function") return;
    const r = await window.api.fileOpenDialog({
      title: T("选择批量素材或文本文件（可多选）"),
      multi: true,
    });
    const paths = (r && r.paths) || (r && r.path ? [r.path] : []);
    if (!paths.length) return;
    const n = await appendFilesToBatchInput(node, paths);
    if (n && typeof toast === "function") toast(T("已添加 {n} 条到批量清单", { n }), "ok");
    if (onDone) onDone();
  }

  async function pasteItemsToBatchInput(node, onDone) {
    const B = batchApi();
    if (!B || !node) return;
    let txt = "";
    try {
      if (window.api && typeof window.api.clipboardReadText === "function") {
        const res = await window.api.clipboardReadText();
        txt = (res && res.text) || (typeof res === "string" ? res : "");
      } else if (navigator.clipboard && navigator.clipboard.readText) {
        txt = await navigator.clipboard.readText();
      }
    } catch (_) {}
    if (!String(txt || "").trim()) {
      if (typeof toast === "function") toast(T("剪贴板为空"), "warn");
      return;
    }
    const parsed = B.smartParseClipboard(txt, "auto");
    if (!parsed.length) return;
    B.ensureBatchInputState(node);
    if (typeof pushHistory === "function") pushHistory();
    for (const it of parsed) {
      node.items.push(it);
    }
    if (typeof clearDownstream === "function") clearDownstream(node.id);
    if (typeof scheduleSave === "function") scheduleSave();
    if (typeof renderCanvas === "function") renderCanvas();
    if (typeof toast === "function") toast(T("已从剪贴板拆条添加 {n} 项", { n: parsed.length }), "ok");
    if (onDone) onDone();
  }

  /* ── 1. 批量清单节点 (input_batch) 板身与常驻大表弹窗 ───────────────────── */

  function renderBatchInputBody(node, body) {
    const B = batchApi();
    if (!B) return;
    B.ensureBatchInputState(node);
    body.innerHTML = "";
    const wrap = el("div", "input-batch-body");

    // Drag & drop files directly onto input_batch body
    wrap.addEventListener("dragover", (ev) => {
      if (ev.dataTransfer && ev.dataTransfer.types && Array.from(ev.dataTransfer.types).includes("Files")) {
        ev.preventDefault();
        ev.stopPropagation();
      }
    });
    wrap.addEventListener("drop", async (ev) => {
      const files = ev.dataTransfer && ev.dataTransfer.files ? Array.from(ev.dataTransfer.files) : [];
      if (!files.length) return;
      ev.preventDefault();
      ev.stopPropagation();
      const paths = files.map((f) => f && f.path).filter(Boolean);
      if (paths.length) {
        const n = await appendFilesToBatchInput(node, paths);
        if (n && typeof toast === "function") toast(T("已拖入 {n} 项", { n }), "ok");
      }
    });

    const bar = el("div", "ib-toolbar");
    const tabs = el("div", "ib-mode-tabs");
    const btnList = el("button", "ib-mode-tab" + (node.batchInputMode === "list" ? " on" : ""), T("列表"));
    btnList.type = "button";
    btnList.onclick = (ev) => {
      ev.stopPropagation();
      if (node.batchInputMode === "list") return;
      if (typeof pushHistory === "function") pushHistory();
      node.batchInputMode = "list";
      if (typeof scheduleSave === "function") scheduleSave();
      if (typeof renderCanvas === "function") renderCanvas();
    };
    const btnTable = el("button", "ib-mode-tab" + (node.batchInputMode === "table" ? " on" : ""), T("表格"));
    btnTable.type = "button";
    btnTable.onclick = (ev) => {
      ev.stopPropagation();
      if (node.batchInputMode === "table") return;
      if (typeof pushHistory === "function") pushHistory();
      node.batchInputMode = "table";
      if (typeof scheduleSave === "function") scheduleSave();
      if (typeof renderCanvas === "function") renderCanvas();
    };
    tabs.append(btnList, btnTable);
    const wiredInfo = typeof B.wiredItemsForBatchInput === "function" ? B.wiredItemsForBatchInput(node) : { entries: [], items: [] };
    const enabledCount = node.items.filter((x) => x && x.enabled !== false).length;
    const cntText = wiredInfo.entries.length
      ? T("共 {total} · 接入 {w} / 手动 {m}", {
          total: wiredInfo.items.length + enabledCount,
          w: wiredInfo.items.length,
          m: enabledCount,
        })
      : T("启用 {en}/{all}", { en: enabledCount, all: node.items.length });
    const cnt = el("span", "ib-count", cntText);
    bar.append(tabs, cnt);
    wrap.appendChild(bar);

    if (wiredInfo.entries.length) {
      const wSec = el("div", "ib-wired-sec");
      wSec.appendChild(el("div", "ib-wired-head", "🔗 " + T("已接入聚合 {n} 路", { n: wiredInfo.entries.length })));
      const wList = el("div", "ib-wired-tags");
      wiredInfo.entries.forEach((ent) => {
        const tag = el(
          "span",
          "ib-wired-tag" + (ent.ready ? " ready" : ""),
          ent.fromTitle + (ent.count > 1 ? " ×" + ent.count : ent.ready ? " · " + ent.preview : " · ⏳"),
        );
        tag.title = ent.fromTitle + ": " + ent.preview;
        wList.appendChild(tag);
      });
      wSec.appendChild(wList);
      wrap.appendChild(wSec);
    }

    if (node.batchInputMode === "table") {
      const prev = el("div", "ib-table-preview");
      if (!node.items.length && !wiredInfo.entries.length) {
        const empty = el("div", "n-empty", T("暂无行 · 点下方「＋ 添加」或「大表编辑」"));
        prev.appendChild(empty);
      } else {
        const tbl = document.createElement("table");
        const thead = document.createElement("thead");
        const hr = document.createElement("tr");
        hr.appendChild(el("th", "", T("标题")));
        node.columns.slice(0, 3).forEach((c) => hr.appendChild(el("th", "", c.name)));
        thead.appendChild(hr);
        tbl.appendChild(thead);
        const tbody = document.createElement("tbody");
        node.items.slice(0, 8).forEach((it, idx) => {
          const tr = document.createElement("tr");
          if (it.enabled === false) tr.style.opacity = "0.45";
          tr.appendChild(el("td", "", it.title || T("条目 ") + (idx + 1)));
          const flds = (it.value && it.value.fields) || {};
          node.columns.slice(0, 3).forEach((c) => {
            const fv = flds[c.name];
            const txt = fv == null ? "" : typeof fv === "object" ? (fv.text || fv.path || "") : String(fv);
            tr.appendChild(el("td", "", txt));
          });
          tbody.appendChild(tr);
        });
        tbl.appendChild(tbody);
        prev.appendChild(tbl);
      }
      prev.ondblclick = (ev) => {
        ev.stopPropagation();
        openBatchInputModal(node);
      };
      wrap.appendChild(prev);
    } else {
      const list = el("div", "ib-list");
      if (!node.items.length) {
        const empty = el(
          "div",
          "n-empty",
          wiredInfo.entries.length
            ? T("可继续拖入文件或添加补充条目")
            : T("拖入多文件，或点下方添加/粘贴拆条"),
        );
        list.appendChild(empty);
      } else {
        node.items.forEach((it, idx) => {
          const row = el("div", "ib-row" + (it.enabled === false ? " off" : ""));
          const chk = document.createElement("input");
          chk.type = "checkbox";
          chk.checked = it.enabled !== false;
          chk.title = T("启用/停用该条目");
          chk.onchange = (ev) => {
            ev.stopPropagation();
            if (typeof pushHistory === "function") pushHistory();
            it.enabled = chk.checked;
            if (typeof clearDownstream === "function") clearDownstream(node.id);
            if (typeof scheduleSave === "function") scheduleSave();
            if (typeof renderCanvas === "function") renderCanvas();
          };
          row.appendChild(chk);

          const titleInp = document.createElement("input");
          titleInp.type = "text";
          titleInp.className = "ib-title-inp";
          titleInp.value = it.title || "";
          titleInp.placeholder = T("标题");
          titleInp.onchange = () => {
            it.title = titleInp.value;
            if (typeof scheduleSave === "function") scheduleSave();
          };
          row.appendChild(titleInp);

          const v = it.value || { kind: "text", text: "" };
          if (v.kind === "image" && v.path) {
            const img = document.createElement("img");
            img.className = "ib-thumb";
            if (typeof thumbUrlWithBust === "function") img.src = thumbUrlWithBust(v.path);
            else img.src = "file:///" + String(v.path).replace(/\\/g, "/");
            if (typeof bindImagePreview === "function") {
              bindImagePreview(img, v.path, it.title || "img");
            }
            row.appendChild(img);
            row.appendChild(el("span", "ib-file-chip", String(v.path).split(/[\\/]/).pop()));
          } else if ((v.kind === "audio" || v.kind === "video" || v.kind === "file") && v.path) {
            row.appendChild(el("span", "ib-file-chip", "[" + v.kind + "] " + String(v.path).split(/[\\/]/).pop()));
          } else {
            const valInp = document.createElement("input");
            valInp.type = "text";
            valInp.className = "ib-val-inp";
            valInp.value = v.kind === "record" ? B.formatRecordText(v.fields) : (v.text || "");
            valInp.placeholder = T("输入内容…");
            valInp.oninput = () => {
              it.value = { kind: "text", text: valInp.value };
              if (typeof scheduleSave === "function") scheduleSave();
            };
            row.appendChild(valInp);
          }

          const delBtn = el("button", "ib-row-btn", "✕");
          delBtn.type = "button";
          delBtn.title = T("删除条目");
          delBtn.onclick = (ev) => {
            ev.stopPropagation();
            if (typeof pushHistory === "function") pushHistory();
            node.items.splice(idx, 1);
            if (typeof clearDownstream === "function") clearDownstream(node.id);
            if (typeof scheduleSave === "function") scheduleSave();
            if (typeof renderCanvas === "function") renderCanvas();
          };
          row.appendChild(delBtn);
          list.appendChild(row);
        });
      }
      wrap.appendChild(list);
    }

    const ops = el("div", "ib-ops");
    const addBtn = el("button", "mini", T("＋ 添加"));
    addBtn.type = "button";
    addBtn.onclick = (ev) => {
      ev.stopPropagation();
      if (typeof pushHistory === "function") pushHistory();
      const idx = node.items.length + 1;
      if (node.batchInputMode === "table") {
        const fields = {};
        node.columns.forEach((c) => {
          fields[c.name] = { kind: "text", text: "" };
        });
        node.items.push({
          id: B.mkId("bi"),
          title: T("条目 ") + idx,
          enabled: true,
          value: { kind: "record", fields, text: "" },
          meta: {},
        });
      } else {
        node.items.push({
          id: B.mkId("bi"),
          title: T("条目 ") + idx,
          enabled: true,
          value: { kind: "text", text: "" },
          meta: {},
        });
      }
      if (typeof clearDownstream === "function") clearDownstream(node.id);
      if (typeof scheduleSave === "function") scheduleSave();
      if (typeof renderCanvas === "function") renderCanvas();
    };

    const fileBtn = el("button", "mini", T("＋ 文件"));
    fileBtn.type = "button";
    fileBtn.title = T("多选导入图像 / 音频 / 视频 / 文本文件");
    fileBtn.onclick = (ev) => {
      ev.stopPropagation();
      pickAndAddFiles(node);
    };

    const pasteBtn = el("button", "mini", T("粘贴拆条"));
    pasteBtn.type = "button";
    pasteBtn.title = T("从剪贴板读取 JSON / Markdown / 文本行并批量添加");
    pasteBtn.onclick = (ev) => {
      ev.stopPropagation();
      pasteItemsToBatchInput(node);
    };

    const editBtn = el("button", "mini", T("大表编辑"));
    editBtn.type = "button";
    editBtn.onclick = (ev) => {
      ev.stopPropagation();
      openBatchInputModal(node);
    };

    ops.append(addBtn, fileBtn, pasteBtn, editBtn);
    wrap.appendChild(ops);
    body.appendChild(wrap);
  }

  /* 常驻「批量清单大表」弹窗：禁止点蒙层关闭，只能通过 ✕ / Esc 关闭 */
  let _activeModalNodeId = "";

  function closeBatchInputModal() {
    const ov = document.getElementById("bcInputOverlay");
    if (!ov) return;
    ov.hidden = true;
    _activeModalNodeId = "";
    if (typeof renderCanvas === "function") renderCanvas();
  }

  function ensureBatchInputModalHost() {
    let ov = document.getElementById("bcInputOverlay");
    if (ov) return ov;
    ov = el("div", "bc-overlay");
    ov.id = "bcInputOverlay";
    ov.hidden = true;
    document.body.appendChild(ov);
    if (typeof window !== "undefined") {
      window.addEventListener("keydown", (ev) => {
        const cur = document.getElementById("bcInputOverlay");
        if (cur && !cur.hidden && ev.key === "Escape") {
          ev.stopPropagation();
          closeBatchInputModal();
        }
      }, true);
    }
    return ov;
  }

  function paintBatchInputModal(node) {
    const B = batchApi();
    const ov = ensureBatchInputModalHost();
    if (!B || !node) return;
    B.ensureBatchInputState(node);
    ov.innerHTML = "";
    const box = el("div", "bc-modal");
    box.tabIndex = -1;

    const head = el("div", "bc-modal-head");
    head.appendChild(el("span", "bc-modal-title", (node.title || T("批量清单")) + " · " + T("条目编辑")));
    const actions = el("div", "bc-modal-actions");

    const modeBtn = el(
      "button",
      "mini",
      node.batchInputMode === "table" ? T("切回简单列表") : T("切为多列表格"),
    );
    modeBtn.type = "button";
    modeBtn.onclick = () => {
      if (typeof pushHistory === "function") pushHistory();
      node.batchInputMode = node.batchInputMode === "table" ? "list" : "table";
      if (typeof scheduleSave === "function") scheduleSave();
      paintBatchInputModal(node);
    };

    const addRowBtn = el("button", "mini primary", T("＋ 添加条目"));
    addRowBtn.type = "button";
    addRowBtn.onclick = () => {
      const idx = node.items.length + 1;
      if (node.batchInputMode === "table") {
        const fields = {};
        node.columns.forEach((c) => {
          fields[c.name] = { kind: "text", text: "" };
        });
        node.items.push({
          id: B.mkId("bi"),
          title: T("条目 ") + idx,
          enabled: true,
          value: { kind: "record", fields, text: "" },
          meta: {},
        });
      } else {
        node.items.push({
          id: B.mkId("bi"),
          title: T("条目 ") + idx,
          enabled: true,
          value: { kind: "text", text: "" },
          meta: {},
        });
      }
      if (typeof scheduleSave === "function") scheduleSave();
      paintBatchInputModal(node);
    };

    const addFileBtn = el("button", "mini", T("＋ 导入文件"));
    addFileBtn.type = "button";
    addFileBtn.onclick = () => pickAndAddFiles(node, () => paintBatchInputModal(node));

    const pasteBtn = el("button", "mini", T("粘贴拆条"));
    pasteBtn.type = "button";
    pasteBtn.onclick = () => pasteItemsToBatchInput(node, () => paintBatchInputModal(node));

    const closeBtn = el("button", "mini", "✕");
    closeBtn.id = "bcInputModalClose";
    closeBtn.type = "button";
    closeBtn.title = T("关闭（Esc）");
    closeBtn.onclick = () => closeBatchInputModal();

    actions.append(modeBtn, addRowBtn, addFileBtn, pasteBtn, closeBtn);
    head.appendChild(actions);
    box.appendChild(head);

    const body = el("div", "bc-modal-body");
    if (node.batchInputMode === "table") {
      const colBar = el("div", "ib-ops");
      const addColBtn = el("button", "mini", T("＋ 添加列"));
      addColBtn.type = "button";
      addColBtn.onclick = () => {
        node.columns.push({ id: B.mkId("c"), name: T("字段") + (node.columns.length + 1), kind: "text" });
        if (typeof scheduleSave === "function") scheduleSave();
        paintBatchInputModal(node);
      };
      colBar.appendChild(addColBtn);
      body.appendChild(colBar);
    }

    const tbl = el("table", "bc-modal-table");
    const thead = document.createElement("thead");
    const hr = document.createElement("tr");
    hr.appendChild(el("th", "", T("启用")));
    hr.appendChild(el("th", "", "#"));
    hr.appendChild(el("th", "", T("标题")));
    if (node.batchInputMode === "table") {
      node.columns.forEach((col, cIdx) => {
        const th = document.createElement("th");
        const inp = document.createElement("input");
        inp.type = "text";
        inp.value = col.name;
        inp.style.width = "calc(100% - 26px)";
        inp.onchange = () => {
          const oldName = col.name;
          const nextName = inp.value.trim() || oldName;
          if (nextName !== oldName) {
            col.name = nextName;
            node.items.forEach((it) => {
              if (it.value && it.value.fields && Object.prototype.hasOwnProperty.call(it.value.fields, oldName)) {
                it.value.fields[nextName] = it.value.fields[oldName];
                delete it.value.fields[oldName];
                it.value.text = B.formatRecordText(it.value.fields);
              }
            });
            if (typeof scheduleSave === "function") scheduleSave();
          }
        };
        th.appendChild(inp);
        if (node.columns.length > 1) {
          const dc = el("button", "ib-row-btn", "✕");
          dc.type = "button";
          dc.onclick = () => {
            node.columns.splice(cIdx, 1);
            if (typeof scheduleSave === "function") scheduleSave();
            paintBatchInputModal(node);
          };
          th.appendChild(dc);
        }
        hr.appendChild(th);
      });
    } else {
      hr.appendChild(el("th", "", T("内容 / 文件路径")));
    }
    hr.appendChild(el("th", "", T("操作")));
    thead.appendChild(hr);
    tbl.appendChild(thead);

    const tbody = document.createElement("tbody");
    node.items.forEach((it, idx) => {
      const tr = document.createElement("tr");
      const tdEn = document.createElement("td");
      const chk = document.createElement("input");
      chk.type = "checkbox";
      chk.checked = it.enabled !== false;
      chk.onchange = () => {
        it.enabled = chk.checked;
        if (typeof scheduleSave === "function") scheduleSave();
      };
      tdEn.appendChild(chk);
      tr.appendChild(tdEn);

      tr.appendChild(el("td", "", String(idx + 1)));

      const tdT = document.createElement("td");
      const tInp = document.createElement("input");
      tInp.type = "text";
      tInp.value = it.title || "";
      tInp.onchange = () => {
        it.title = tInp.value;
        if (typeof scheduleSave === "function") scheduleSave();
      };
      tdT.appendChild(tInp);
      tr.appendChild(tdT);

      if (node.batchInputMode === "table") {
        if (!it.value || it.value.kind !== "record" || !it.value.fields) {
          const txt = it.value && it.value.text ? it.value.text : (it.value && it.value.path) || "";
          const fields = {};
          if (node.columns[0]) fields[node.columns[0].name] = { kind: "text", text: txt };
          it.value = { kind: "record", fields, text: B.formatRecordText(fields) };
        }
        node.columns.forEach((col) => {
          const tdC = document.createElement("td");
          const fv = it.value.fields[col.name];
          const curStr = fv == null ? "" : typeof fv === "object" ? (fv.text != null ? fv.text : fv.path || "") : String(fv);
          const inp = document.createElement("input");
          inp.type = "text";
          inp.value = curStr;
          inp.oninput = () => {
            it.value.fields[col.name] = { kind: "text", text: inp.value };
            it.value.text = B.formatRecordText(it.value.fields);
            if (typeof scheduleSave === "function") scheduleSave();
          };
          tdC.appendChild(inp);
          tr.appendChild(tdC);
        });
      } else {
        const tdV = document.createElement("td");
        const v = it.value || { kind: "text", text: "" };
        if (v.path) {
          tdV.textContent = "[" + v.kind + "] " + v.path;
        } else {
          const ta = document.createElement("textarea");
          ta.rows = 2;
          ta.value = v.text || "";
          ta.oninput = () => {
            it.value = { kind: "text", text: ta.value };
            if (typeof scheduleSave === "function") scheduleSave();
          };
          tdV.appendChild(ta);
        }
        tr.appendChild(tdV);
      }

      const tdOp = document.createElement("td");
      const upBtn = el("button", "ib-row-btn", "▲");
      upBtn.type = "button";
      upBtn.disabled = idx === 0;
      upBtn.onclick = () => {
        const tmp = node.items[idx - 1];
        node.items[idx - 1] = node.items[idx];
        node.items[idx] = tmp;
        if (typeof scheduleSave === "function") scheduleSave();
        paintBatchInputModal(node);
      };
      const dnBtn = el("button", "ib-row-btn", "▼");
      dnBtn.type = "button";
      dnBtn.disabled = idx === node.items.length - 1;
      dnBtn.onclick = () => {
        const tmp = node.items[idx + 1];
        node.items[idx + 1] = node.items[idx];
        node.items[idx] = tmp;
        if (typeof scheduleSave === "function") scheduleSave();
        paintBatchInputModal(node);
      };
      const rmBtn = el("button", "ib-row-btn", "✕");
      rmBtn.type = "button";
      rmBtn.onclick = () => {
        node.items.splice(idx, 1);
        if (typeof scheduleSave === "function") scheduleSave();
        paintBatchInputModal(node);
      };
      tdOp.append(upBtn, dnBtn, rmBtn);
      tr.appendChild(tdOp);
      tbody.appendChild(tr);
    });
    tbl.appendChild(tbody);
    body.appendChild(tbl);
    box.appendChild(body);
    ov.appendChild(box);
    box.focus();
  }

  function openBatchInputModal(node) {
    if (!node) return;
    _activeModalNodeId = node.id;
    const ov = ensureBatchInputModalHost();
    ov.hidden = false;
    paintBatchInputModal(node);
  }

  /* ── 2. 批量容器：顶栏、检视切换器、收起态摘要、展开态提示条 ─────────── */

  function statusMark(st) {
    if (st === "done") return "✓";
    if (st === "stale") return "↻";
    if (st === "error") return "✕";
    if (st === "running") return "⟳";
    return "○";
  }

  function buildInspectBar(node) {
    const B = batchApi();
    const bar = el("div", "bc-inspect-bar");
    if (!B) return bar;
    const plan = B.resolveContainerIterations(node);
    const items = B.syncBatchStateItems(node, plan);
    const curIdx = node.batchState.inspectIndex || 0;

    const prevBtn = el("button", "bc-inspect-btn", "◀");
    prevBtn.type = "button";
    prevBtn.title = T("上一条");
    prevBtn.disabled = !items.length || curIdx <= 0;
    prevBtn.onclick = (ev) => {
      ev.stopPropagation();
      if (curIdx > 0) B.hydrateInnerNodes(node, curIdx - 1);
    };

    const sel = document.createElement("select");
    sel.className = "bc-inspect-sel";
    sel.title = T("切换当前画布检视的迭代条目（内部预览与单条试跑均对应此条）");
    if (!items.length) {
      const o = document.createElement("option");
      o.value = "0";
      o.textContent = T("（无条目）");
      sel.appendChild(o);
      sel.disabled = true;
    } else {
      items.forEach((it, idx) => {
        const o = document.createElement("option");
        o.value = String(idx);
        o.textContent = "#" + (idx + 1) + "/" + items.length + " · " + it.title + " [" + statusMark(it.status) + "]";
        sel.appendChild(o);
      });
      sel.value = String(curIdx);
    }
    sel.onclick = (ev) => ev.stopPropagation();
    sel.onchange = (ev) => {
      ev.stopPropagation();
      B.hydrateInnerNodes(node, Number(sel.value || 0));
    };

    const nextBtn = el("button", "bc-inspect-btn", "▶");
    nextBtn.type = "button";
    nextBtn.title = T("下一条");
    nextBtn.disabled = !items.length || curIdx >= items.length - 1;
    nextBtn.onclick = (ev) => {
      ev.stopPropagation();
      if (curIdx < items.length - 1) B.hydrateInnerNodes(node, curIdx + 1);
    };

    const runOneBtn = el("button", "bc-inspect-run", T("▶ 跑此条"));
    runOneBtn.type = "button";
    runOneBtn.title = T("仅试跑当前检视的这一条（不触发其它条目）");
    runOneBtn.disabled = !items.length || !!node._batchRunning;
    runOneBtn.onclick = (ev) => {
      ev.stopPropagation();
      B.runBatchContainer(node, { mode: "single", itemIndex: curIdx });
    };

    bar.append(prevBtn, sel, nextBtn, runOneBtn);
    return bar;
  }

  function appendBatchContainerHeader(node, head) {
    const B = batchApi();
    if (!B) return;
    B.ensureBatchContainerState(node);
    const plan = B.resolveContainerIterations(node);
    const items = B.syncBatchStateItems(node, plan);
    const doneN = items.filter((x) => x.status === "done").length;

    head.appendChild(el("span", "bc-head-pill", "🔁 " + T("批量")));

    const cntPill = el(
      "span",
      "bc-head-count" + (items.length && doneN === items.length ? " ok" : ""),
      items.length ? "✓" + doneN + "/" + items.length : "×0",
    );
    cntPill.title = T("已完成条目 / 总条目数");
    head.appendChild(cntPill);

    const concPill = el("span", "bc-conc-pill", B.concurrencyBadgeText(node));
    concPill.title = T("当前并发调度策略（本地 GPU 自动降为串行 ×1）");
    head.appendChild(concPill);

    const openShell = typeof superIsOpenShell === "function" && superIsOpenShell(node);
    if (openShell) {
      head.appendChild(buildInspectBar(node));
    }

    const runBtn = el("button", "n-play" + (node._batchRunning ? " stop" : ""), node._batchRunning ? "■" : "▶");
    runBtn.type = "button";
    runBtn.title = node._batchRunning ? T("停止批量执行（已跑完条目保留）") : T("运行批量容器");
    runBtn.onclick = (ev) => {
      ev.stopPropagation();
      if (node._batchRunning) B.stopBatchContainer(node);
      else B.runBatchContainer(node, { mode: "incremental" });
    };
    head.appendChild(runBtn);

    const wbBtn = el("button", "mini bc-wb-btn", "⊞ " + T("结果台"));
    wbBtn.type = "button";
    wbBtn.title = T("打开批量结果工作台（挑优采纳 · 并排对比 · 微调重跑 · 拆出导出）");
    wbBtn.onclick = (ev) => {
      ev.stopPropagation();
      openBatchWorkbench(node);
    };
    head.appendChild(wbBtn);

    if (typeof nodeSettingsGearButton === "function") {
      head.appendChild(
        nodeSettingsGearButton(node, {
          label: "⚙",
          title: T("配置批量容器（迭代/共享输入端子 · 输出端子 · 配对模式 · 失败策略）"),
        }),
      );
    }

    const enter = el("button", "n-play", "↪");
    enter.type = "button";
    enter.title = T("进入批量容器：全屏编辑内部单条流水线");
    enter.onclick = (ev) => {
      ev.stopPropagation();
      if (typeof enterSuper === "function") enterSuper(node);
    };
    head.appendChild(enter);

    const tog = el("button", "n-super-expand" + (openShell ? " on" : ""), openShell ? "▾" : "▸");
    tog.type = "button";
    tog.title = openShell ? T("收起批量容器") : T("展开批量容器");
    tog.onclick = (ev) => {
      ev.stopPropagation();
      if (typeof toggleSuperOpen === "function") toggleSuperOpen(node);
    };
    head.appendChild(tog);
  }

  function appendCrumbInspectBar(crumbEl, host) {
    const B = batchApi();
    if (!B || !crumbEl || !host || !B.isBatchContainerNode(host)) return;
    crumbEl.appendChild(buildInspectBar(host));

    const runBtn = el("button", "n-play" + (host._batchRunning ? " stop" : ""), host._batchRunning ? "■ " + T("停止") : "▶ " + T("全批"));
    runBtn.type = "button";
    runBtn.style.pointerEvents = "auto";
    runBtn.onclick = (ev) => {
      ev.stopPropagation();
      if (host._batchRunning) B.stopBatchContainer(host);
      else B.runBatchContainer(host, { mode: "incremental" });
    };
    crumbEl.appendChild(runBtn);

    const wbBtn = el("button", "mini bc-wb-btn", "⊞ " + T("结果台"));
    wbBtn.type = "button";
    wbBtn.title = T("打开批量结果工作台");
    wbBtn.style.pointerEvents = "auto";
    wbBtn.onclick = (ev) => {
      ev.stopPropagation();
      openBatchWorkbench(host);
    };
    crumbEl.appendChild(wbBtn);

    if (typeof nodeSettingsGearButton === "function") {
      const gBtn = nodeSettingsGearButton(host, {
        label: "⚙",
        title: T("批量容器设置"),
      });
      gBtn.style.pointerEvents = "auto";
      crumbEl.appendChild(gBtn);
    }
  }

  function renderBatchContainerCollapsedBody(node, body) {
    const B = batchApi();
    if (!B) return;
    B.ensureBatchContainerState(node);
    const plan = B.resolveContainerIterations(node);
    const items = B.syncBatchStateItems(node, plan);
    const cfg = node.batchConfig;

    const card = el("div", "bc-collapsed");
    card.title = T("双击进入批量容器编辑内部流水线");
    card.ondblclick = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (typeof enterSuper === "function") enterSuper(node);
    };

    const ioRow = el("div", "bc-io-row");
    cfg.inputs.forEach((p, idx) => {
      const col = plan.iterCols.find((c) => c.portIndex === idx + 1);
      const countTxt = col ? " ×" + col.items.length : "";
      ioRow.appendChild(
        el("span", "bc-io-pill" + (p.mode === "iter" ? " iter" : ""), (p.mode === "iter" ? "🔁 " : "📌 ") + p.name + countTxt),
      );
    });
    cfg.outputs.forEach((p) => {
      const doneN = items.filter((x) => x.status === "done" && x.accepted !== false).length;
      ioRow.appendChild(el("span", "bc-io-pill", "📤 " + p.name + (items.length ? " ✓" + doneN + "/" + items.length : "")));
    });
    card.appendChild(ioRow);

    if (plan.mismatchWarn) {
      card.appendChild(el("div", "bc-warn-pill", "⚠ " + plan.mismatchWarn));
    }

    const total = items.length;
    const done = items.filter((x) => x.status === "done").length;
    const stale = items.filter((x) => x.status === "stale").length;
    const err = items.filter((x) => x.status === "error").length;
    const run = items.filter((x) => x.status === "running").length;

    const prog = el("div", "bc-prog-wrap");
    const bar = el("div", "bc-prog-bar");
    const fill = el("div", "bc-prog-fill" + (err ? " has-err" : ""));
    fill.style.width = total ? Math.round(((done + err) / total) * 100) + "%" : "0%";
    bar.appendChild(fill);
    const meta = el("div", "bc-prog-meta");
    meta.appendChild(
      el(
        "span",
        "",
        total
          ? stale
            ? T("{done} 完成 · {stale} 待重跑 · {run} 运行 · {err} 失败", { done, stale, run, err })
            : T("{done} 完成 · {run} 运行 · {err} 失败", { done, run, err })
          : T("等待接入迭代数据或内部节点"),
      ),
    );
    meta.appendChild(
      el("span", "", (cfg.pairMode === "cartesian" ? T("全组合") : T("按行对齐")) + " · " + B.concurrencyBadgeText(node)),
    );
    prog.append(bar, meta);
    card.appendChild(prog);

    const thumbs = el("div", "bc-thumbs");
    if (items.length) {
      items.slice(0, 5).forEach((it, idx) => {
        const chipCls = it.status === "error" ? "err" : it.status === "stale" ? "stale" : it.status === "done" ? "done" : "";
        const chip = el("div", "bc-thumb-chip " + chipCls);
        chip.title = "#" + (idx + 1) + " " + it.title + (it.error ? "\n" + it.error : "");
        const out0 = it.outputs && it.outputs.$0;
        if (out0 && out0.kind === "image" && out0.path) {
          const img = document.createElement("img");
          img.src = typeof thumbUrlWithBust === "function" ? thumbUrlWithBust(out0.path) : "file:///" + String(out0.path).replace(/\\/g, "/");
          chip.appendChild(img);
        } else {
          chip.textContent = statusMark(it.status) + " " + String(it.title || idx + 1).slice(0, 8);
        }
        chip.onclick = (ev) => {
          ev.stopPropagation();
          B.hydrateInnerNodes(node, idx, { silent: true });
          if (typeof enterSuper === "function") enterSuper(node);
        };
        thumbs.appendChild(chip);
      });
      if (items.length > 5) {
        thumbs.appendChild(el("span", "bc-thumb-more", "+" + (items.length - 5)));
      }
      const moreWb = el("button", "mini bc-wb-btn", "⊞ " + T("结果台"));
      moreWb.type = "button";
      moreWb.onclick = (ev) => {
        ev.stopPropagation();
        openBatchWorkbench(node);
      };
      thumbs.appendChild(moreWb);
    }
    card.appendChild(thumbs);
    body.appendChild(card);
  }

  function appendBatchStageHelper(node, stageEl) {
    const B = batchApi();
    if (!B || !stageEl) return;
    B.ensureBatchContainerState(node);
    const bar = el("div", "bc-vars-bar");
    const items = (node.batchState && node.batchState.items) || [];
    const cur = (node.batchState && node.batchState.inspectIndex) || 0;
    bar.appendChild(
      el(
        "span",
        "",
        items.length
          ? T("当前检视 #{n}/{total} · 可用变量（点击复制）：", { n: cur + 1, total: items.length })
          : T("可用模板变量（点击复制）："),
      ),
    );
    ["{{index}}", "{{index0}}", "{{title}}", "{{total}}"].forEach((tok) => {
      const chip = el("button", "bc-var-chip", tok);
      chip.type = "button";
      chip.onclick = (ev) => {
        ev.stopPropagation();
        if (typeof appClipboardCopy === "function") appClipboardCopy(tok, T("已复制变量 {tok}", { tok }));
      };
      bar.appendChild(chip);
    });
    stageEl.appendChild(bar);
  }

  /* ── 3. 注册批量容器设置窗 (batch_loop) ───────────────────────────────── */

  if (typeof registerNodeSettingsForm === "function") {
    registerNodeSettingsForm("batch_loop", {
      headerEntry: false,
      gearLabel: () => "⚙",
      gearTitle: () => T("批量容器设置：输入/输出端子、拆条模式、配对规则与失败策略"),
      signature(node) {
        const B = batchApi();
        if (!B) return "";
        B.ensureBatchContainerState(node);
        const c = node.batchConfig;
        return (
          c.inputs.map((p) => p.id + ":" + p.mode + ":" + p.splitMode).join("|") +
          "||" +
          c.outputs.map((p) => p.id).join("|") +
          "||" +
          c.pairMode +
          ":" +
          c.concurrencyMode +
          ":" +
          c.concurrency
        );
      },
      build(ctx) {
        const B = batchApi();
        const node = ctx.node;
        if (!B || !node) return;
        B.ensureBatchContainerState(node);
        const cfg = node.batchConfig;

        ctx.section(T("输入端子（迭代入 🔁 / 共享入 📌）"));
        const inList = el("div", "bc-set-list");
        cfg.inputs.forEach((p, idx) => {
          const row = el("div", "bc-set-row");
          const nmInp = document.createElement("input");
          nmInp.type = "text";
          nmInp.value = p.name;
          nmInp.style.width = "120px";
          nmInp.placeholder = T("端子名称");
          nmInp.onchange = () => {
            p.name = nmInp.value.trim() || T("输入 ") + (idx + 1);
            ctx.commit({ rerender: true });
          };

          const modeSel = document.createElement("select");
          [
            ["iter", T("🔁 迭代入（按条循环）")],
            ["shared", T("📌 共享入（透传常量）")],
          ].forEach(([val, lab]) => {
            const o = document.createElement("option");
            o.value = val;
            o.textContent = lab;
            modeSel.appendChild(o);
          });
          modeSel.value = p.mode;
          modeSel.onchange = () => {
            p.mode = modeSel.value === "shared" ? "shared" : "iter";
            ctx.commit({ rerender: true, rebuild: true });
          };

          row.append(nmInp, modeSel);

          if (p.mode === "iter") {
            const splitSel = document.createElement("select");
            [
              ["auto", T("自动拆条")],
              ["json", T("JSON 数组")],
              ["lines", T("按行拆条")],
              ["blank_line", T("按空行分段")],
              ["md_heading", T("Markdown 标题")],
              ["delimiter", T("分隔符")],
              ["yaml", T("YAML 键值")],
            ].forEach(([val, lab]) => {
              const o = document.createElement("option");
              o.value = val;
              o.textContent = lab;
              splitSel.appendChild(o);
            });
            splitSel.value = p.splitMode || "auto";
            splitSel.onchange = () => {
              p.splitMode = splitSel.value;
              ctx.commit({ rerender: true, rebuild: true });
            };
            row.appendChild(splitSel);

            if (p.splitMode === "delimiter") {
              const delInp = document.createElement("input");
              delInp.type = "text";
              delInp.value = p.splitDelimiter || "---";
              delInp.style.width = "70px";
              delInp.placeholder = "---";
              delInp.onchange = () => {
                p.splitDelimiter = delInp.value || "---";
                ctx.commit({ rerender: true });
              };
              row.appendChild(delInp);
            }
          }

          if (cfg.inputs.length > 1) {
            const rm = el("button", "ib-row-btn", "✕");
            rm.type = "button";
            rm.onclick = () => {
              cfg.inputs.splice(idx, 1);
              ctx.commit({ history: true, rerender: true, rebuild: true });
            };
            row.appendChild(rm);
          }
          inList.appendChild(row);
        });
        const addIn = el("button", "mini", T("＋ 添加输入端子"));
        addIn.type = "button";
        addIn.onclick = () => {
          cfg.inputs.push({
            id: B.mkId("in"),
            name: T("输入 ") + (cfg.inputs.length + 1),
            mode: "iter",
            kind: "auto",
            splitMode: "auto",
            splitDelimiter: "---",
            formField: "",
          });
          ctx.commit({ history: true, rerender: true, rebuild: true });
        };
        inList.appendChild(addIn);
        ctx.append(inList);

        ctx.section(T("输出端子（结果汇流）"));
        const outList = el("div", "bc-set-list");
        cfg.outputs.forEach((p, idx) => {
          const row = el("div", "bc-set-row");
          const nmInp = document.createElement("input");
          nmInp.type = "text";
          nmInp.value = p.name;
          nmInp.style.width = "160px";
          nmInp.onchange = () => {
            p.name = nmInp.value.trim() || T("输出 ") + (idx + 1);
            ctx.commit({ rerender: true });
          };
          row.appendChild(nmInp);
          if (cfg.outputs.length > 1) {
            const rm = el("button", "ib-row-btn", "✕");
            rm.type = "button";
            rm.onclick = () => {
              cfg.outputs.splice(idx, 1);
              ctx.commit({ history: true, rerender: true, rebuild: true });
            };
            row.appendChild(rm);
          }
          outList.appendChild(row);
        });
        const addOut = el("button", "mini", T("＋ 添加输出端子"));
        addOut.type = "button";
        addOut.onclick = () => {
          cfg.outputs.push({
            id: B.mkId("out"),
            name: T("输出 ") + (cfg.outputs.length + 1),
            kind: "auto",
          });
          ctx.commit({ history: true, rerender: true, rebuild: true });
        };
        outList.appendChild(addOut);
        ctx.append(outList);

        ctx.section(T("多路配对与执行策略"));
        if (typeof nsSelect === "function") {
          nsSelect(
            ctx,
            T("多路迭代配对"),
            cfg.pairMode,
            [
              ["zip", T("按行对齐（Zip）")],
              ["cartesian", T("全组合（笛卡尔积）")],
            ],
            (v) => {
              cfg.pairMode = v === "cartesian" ? "cartesian" : "zip";
              ctx.commit({ rerender: true, rebuild: true });
            },
          );
          if (cfg.pairMode === "zip") {
            nsSelect(
              ctx,
              T("不等长处理"),
              cfg.zipMismatch,
              [
                ["truncate", T("取最短截断（并警告）")],
                ["cycle", T("短列循环补齐")],
              ],
              (v) => {
                cfg.zipMismatch = v === "cycle" ? "cycle" : "truncate";
                ctx.commit({ rerender: true });
              },
            );
          }
          nsSelect(
            ctx,
            T("并发执行模式"),
            cfg.concurrencyMode || "auto",
            [
              ["auto", T("自动安全并发（本地 GPU 自动串行 ×1）")],
              ["manual", T("手动指定并发数")],
            ],
            (v) => {
              cfg.concurrencyMode = v === "manual" ? "manual" : "auto";
              ctx.commit({ rerender: true, rebuild: true });
            },
          );
          nsSelect(
            ctx,
            T("并发工作线程数"),
            String(cfg.concurrency || 3),
            ["1", "2", "3", "4", "6", "8", "12", "16"].map((n) => [n, "×" + n]),
            (v) => {
              cfg.concurrency = Math.max(1, Math.min(16, Number(v || 3)));
              ctx.commit({ rerender: true });
            },
          );
          nsSelect(
            ctx,
            T("单条失败策略"),
            cfg.onError,
            [
              ["continue", T("跳过失败项继续执行（推荐）")],
              ["stop", T("遇错即停")],
            ],
            (v) => {
              cfg.onError = v === "stop" ? "stop" : "continue";
              ctx.commit();
            },
          );
        }
        if (typeof nsText === "function") {
          nsText(
            ctx,
            T("默认命名模板"),
            cfg.namingTemplate || "",
            { placeholder: T("留空则自动 {原名}_{index0}_{title}") },
            (v) => {
              cfg.namingTemplate = String(v || "").trim();
              ctx.commit();
            },
          );
        }
      },
    });
  }

  /* ── 4. 常驻「批量结果工作台」(#bcWorkbenchOverlay) ─────────────────── */
  const _wbState = {
    nodeId: "",
    filter: "all",
    view: "gallery",
    cols: 3,
    compareMode: false,
    selectedKeys: new Set(),
    tuningKey: "",
  };

  function closeBatchWorkbench() {
    const ov = document.getElementById("bcWorkbenchOverlay");
    if (!ov) return;
    ov.hidden = true;
    _wbState.nodeId = "";
    _wbState.compareMode = false;
    _wbState.tuningKey = "";
    if (typeof renderCanvas === "function") renderCanvas();
  }

  function ensureWorkbenchHost() {
    let ov = document.getElementById("bcWorkbenchOverlay");
    if (ov) return ov;
    ov = el("div", "bc-overlay bc-wb-overlay");
    ov.id = "bcWorkbenchOverlay";
    ov.hidden = true;
    document.body.appendChild(ov);
    if (typeof window !== "undefined") {
      window.addEventListener("keydown", (ev) => {
        const cur = document.getElementById("bcWorkbenchOverlay");
        if (cur && !cur.hidden && ev.key === "Escape") {
          ev.stopPropagation();
          closeBatchWorkbench();
        }
      }, true);
    }
    return ov;
  }

  function summarizeOutputVal(B, v) {
    if (!v) return "";
    if (v.kind === "record") return v.text || B.formatRecordText(v.fields || {});
    if (v.kind === "image") return v.path || v.name || "[" + T("图片") + "]";
    if (v.kind === "audio" || v.kind === "video" || v.kind === "file") return v.path || v.name || "[" + v.kind + "]";
    if (v.text != null) return String(v.text);
    try {
      return JSON.stringify(v, null, 2);
    } catch (_) {
      return String(v);
    }
  }

  function summarizeInputRow(B, row, item) {
    const parts = [];
    if (item && item.override && item.override.inputText != null && String(item.override.inputText) !== "") {
      return String(item.override.inputText);
    }
    const iv = (row && row.iterValues) || {};
    for (const k of Object.keys(iv)) {
      const s = summarizeOutputVal(B, iv[k]);
      if (s) parts.push(s);
    }
    return parts.join(" | ") || (item ? item.title : "");
  }

  function appendOutputPreview(B, host, v, item, node, idx) {
    if (item.status === "error") {
      const eb = el("div", "bc-wb-errbox");
      eb.appendChild(el("div", "", item.error || T("执行失败")));
      const retry = el("button", "mini", "↻ " + T("重试"));
      retry.type = "button";
      retry.onclick = async () => {
        await B.runBatchContainer(node, { mode: "single", itemIndex: idx });
        paintBatchWorkbench(node);
      };
      eb.appendChild(retry);
      host.appendChild(eb);
      return;
    }
    if (!v) {
      host.appendChild(el("span", "ib-empty", item.status === "running" ? T("正在执行…") : T("暂无输出")));
      return;
    }
    if (v.kind === "image" && v.path) {
      const img = document.createElement("img");
      img.src =
        typeof thumbUrlWithBust === "function"
          ? thumbUrlWithBust(v.path)
          : "file:///" + String(v.path).replace(/\\/g, "/");
      host.appendChild(img);
      return;
    }
    host.textContent = summarizeOutputVal(B, v) || T("（空）");
  }

  function paintBatchWorkbench(node) {
    const B = batchApi();
    const ov = ensureWorkbenchHost();
    if (!B || !node) return;
    B.ensureBatchContainerState(node);
    const plan = B.resolveContainerIterations(node);
    const items = B.syncBatchStateItems(node, plan);
    ov.innerHTML = "";

    const box = el("div", "bc-modal bc-wb-modal");
    box.tabIndex = -1;

    // 1. Header
    const head = el("div", "bc-modal-head");
    const doneN = items.filter((x) => x.status === "done").length;
    head.appendChild(
      el(
        "span",
        "bc-modal-title",
        "⊞ " + T("结果工作台") + " · " + (node.title || T("批量容器")) + " (" + doneN + "/" + items.length + " · " + B.concurrencyBadgeText(node) + ")",
      ),
    );
    const actions = el("div", "bc-modal-actions");

    const accAllBtn = el("button", "mini", "✓ " + T("全选采纳"));
    accAllBtn.type = "button";
    accAllBtn.onclick = () => {
      B.setAllItemsAccepted(node, true);
      paintBatchWorkbench(node);
    };

    const rerunRemBtn = el("button", "mini", "↻ " + T("补跑待处理"));
    rerunRemBtn.type = "button";
    rerunRemBtn.disabled = !!node._batchRunning || !items.some((x) => x.status !== "done");
    rerunRemBtn.onclick = async () => {
      await B.runBatchContainer(node, { mode: "failed" });
      paintBatchWorkbench(node);
    };

    const cmpCount = _wbState.selectedKeys.size;
    const cmpBtn = el(
      "button",
      "mini" + (_wbState.compareMode ? " primary" : ""),
      _wbState.compareMode ? "← " + T("返回列表") : "⊞ " + T("并排对比") + " (" + cmpCount + ")",
    );
    cmpBtn.type = "button";
    cmpBtn.disabled = !_wbState.compareMode && (cmpCount < 2 || cmpCount > 4);
    cmpBtn.title = T("勾选 2–4 项进行同屏并排对比");
    cmpBtn.onclick = () => {
      _wbState.compareMode = !_wbState.compareMode;
      paintBatchWorkbench(node);
    };

    const expBtn = el("button", "mini primary", "💾 " + T("导出已采纳…"));
    expBtn.type = "button";
    expBtn.onclick = async () => {
      if (!window.api || typeof window.api.fileOpenDialog !== "function") return;
      const picked = await window.api.fileOpenDialog({
        title: T("选择导出文件夹"),
        directory: true,
      });
      const dir = picked && (picked.path || (picked.paths && picked.paths[0]));
      if (!dir) return;
      const res = await B.exportAcceptedBatchOutputs(node, dir);
      if (typeof toast === "function") {
        toast(
          res.ok
            ? T("已导出 {n} 个产物 → {dir}", { n: res.count, dir })
            : T("没有可导出的已采纳产物"),
          res.ok ? "ok" : "warn",
        );
      }
    };

    const closeBtn = el("button", "mini", "✕");
    closeBtn.type = "button";
    closeBtn.onclick = () => closeBatchWorkbench();

    actions.append(accAllBtn, rerunRemBtn, cmpBtn, expBtn, closeBtn);
    head.appendChild(actions);
    box.appendChild(head);

    // 2. Toolbar: filters + view switch
    const toolbar = el("div", "bc-wb-toolbar");
    const counts = {
      all: items.length,
      accepted: items.filter((x) => (x.status === "done" || x.status === "stale") && x.accepted !== false).length,
      rejected: items.filter((x) => (x.status === "done" || x.status === "stale") && x.accepted === false).length,
      stale: items.filter((x) => x.status === "stale").length,
      error: items.filter((x) => x.status === "error").length,
      pending: items.filter((x) => x.status === "pending").length,
    };
    const filters = el("div", "bc-wb-filters");
    [
      ["all", T("全部")],
      ["accepted", T("已采纳")],
      ["rejected", T("已剔除")],
      ["stale", T("待重跑")],
      ["error", T("失败")],
      ["pending", T("未跑")],
    ].forEach(([fid, label]) => {
      const fb = el("button", "bc-wb-filter" + (_wbState.filter === fid ? " on" : ""), label + " (" + counts[fid] + ")");
      fb.type = "button";
      fb.onclick = () => {
        _wbState.filter = fid;
        _wbState.compareMode = false;
        paintBatchWorkbench(node);
      };
      filters.appendChild(fb);
    });
    toolbar.appendChild(filters);

    const views = el("div", "bc-wb-views");
    const galBtn = el("button", "mini" + (_wbState.view === "gallery" ? " primary" : ""), "⊞ " + T("画廊"));
    galBtn.type = "button";
    galBtn.onclick = () => {
      _wbState.view = "gallery";
      _wbState.compareMode = false;
      paintBatchWorkbench(node);
    };
    const tblBtn = el("button", "mini" + (_wbState.view === "table" ? " primary" : ""), "☰ " + T("对照表格"));
    tblBtn.type = "button";
    tblBtn.onclick = () => {
      _wbState.view = "table";
      _wbState.compareMode = false;
      paintBatchWorkbench(node);
    };
    views.append(galBtn, tblBtn);
    if (_wbState.view === "gallery" && !_wbState.compareMode) {
      const colSel = document.createElement("select");
      [2, 3, 4].forEach((c) => {
        const o = document.createElement("option");
        o.value = String(c);
        o.textContent = c + T(" 列");
        colSel.appendChild(o);
      });
      colSel.value = String(_wbState.cols || 3);
      colSel.onchange = () => {
        _wbState.cols = Number(colSel.value || 3);
        paintBatchWorkbench(node);
      };
      views.appendChild(colSel);
    }
    toolbar.appendChild(views);
    box.appendChild(toolbar);

    // 3. Body
    const body = el("div", "bc-modal-body");
    const visibleItems = items.filter((it) => {
      if (_wbState.compareMode) return _wbState.selectedKeys.has(it.key);
      if (_wbState.filter === "accepted") return (it.status === "done" || it.status === "stale") && it.accepted !== false;
      if (_wbState.filter === "rejected") return (it.status === "done" || it.status === "stale") && it.accepted === false;
      if (_wbState.filter === "stale") return it.status === "stale";
      if (_wbState.filter === "error") return it.status === "error";
      if (_wbState.filter === "pending") return it.status === "pending";
      return true;
    });

    if (_wbState.compareMode && visibleItems.length >= 2) {
      const cmpGrid = el("div", "bc-wb-compare");
      cmpGrid.style.gridTemplateColumns = "repeat(" + visibleItems.length + ", minmax(0, 1fr))";
      visibleItems.forEach((it) => {
        const idx = it.index;
        const card = el("div", "bc-wb-card" + (it.accepted === false ? " rejected" : ""));
        const top = el("div", "bc-wb-card-top");
        const acc = el("button", "bc-wb-accept" + (it.accepted !== false ? " on" : ""), it.accepted !== false ? "✓ " + T("已采纳") : "✕ " + T("已剔除"));
        acc.type = "button";
        acc.onclick = () => {
          B.setItemAccepted(node, idx, it.accepted === false);
          paintBatchWorkbench(node);
        };
        top.append(acc, el("span", "bc-wb-card-title", "#" + (idx + 1) + " · " + it.title));
        card.appendChild(top);
        const inpSum = el("div", "ib-empty", T("输入：") + summarizeInputRow(B, plan.rows[idx], it));
        card.appendChild(inpSum);
        const prev = el("div", "bc-wb-preview");
        appendOutputPreview(B, prev, it.outputs && it.outputs.$0, it, node, idx);
        card.appendChild(prev);
        cmpGrid.appendChild(card);
      });
      body.appendChild(cmpGrid);
    } else if (_wbState.view === "table") {
      const tbl = el("table", "bc-wb-table");
      const thead = document.createElement("thead");
      const hr = document.createElement("tr");
      hr.appendChild(el("th", "", T("采纳")));
      hr.appendChild(el("th", "", "#"));
      hr.appendChild(el("th", "", T("条目 / 状态")));
      hr.appendChild(el("th", "", T("迭代输入")));
      (node.batchConfig.outputs || []).forEach((oDef) => {
        hr.appendChild(el("th", "", oDef.name || T("输出")));
      });
      hr.appendChild(el("th", "", T("操作")));
      thead.appendChild(hr);
      tbl.appendChild(thead);

      const tbody = document.createElement("tbody");
      visibleItems.forEach((it) => {
        const idx = it.index;
        const tr = document.createElement("tr");
        const tdA = document.createElement("td");
        const acc = el("button", "bc-wb-accept" + (it.accepted !== false ? " on" : ""), it.accepted !== false ? "✓" : "✕");
        acc.type = "button";
        acc.onclick = () => {
          B.setItemAccepted(node, idx, it.accepted === false);
          paintBatchWorkbench(node);
        };
        tdA.appendChild(acc);
        tr.appendChild(tdA);
        tr.appendChild(el("td", "", String(idx + 1)));

        const tdT = document.createElement("td");
        tdT.appendChild(el("div", "bc-wb-card-title", it.title));
        tdT.appendChild(el("div", "ib-empty", statusMark(it.status) + " " + it.status));
        tr.appendChild(tdT);

        const tdIn = document.createElement("td");
        const inDiv = el("div", "bc-wb-cell-text", summarizeInputRow(B, plan.rows[idx], it));
        tdIn.appendChild(inDiv);
        tr.appendChild(tdIn);

        (node.batchConfig.outputs || []).forEach((_, oi) => {
          const tdO = document.createElement("td");
          const cell = el("div", "bc-wb-cell-text");
          appendOutputPreview(B, cell, it.outputs && it.outputs["$" + oi], it, node, idx);
          tdO.appendChild(cell);
          tr.appendChild(tdO);
        });

        const tdOp = document.createElement("td");
        const ops = el("div", "bc-wb-actions");
        const insp = el("button", "mini", "↪");
        insp.type = "button";
        insp.title = T("切到画布检视此条");
        insp.onclick = () => {
          B.hydrateInnerNodes(node, idx);
          closeBatchWorkbench();
        };
        const rerun = el("button", "mini", "↻");
        rerun.type = "button";
        rerun.title = T("重跑此条");
        rerun.onclick = async () => {
          await B.runBatchContainer(node, { mode: "single", itemIndex: idx });
          paintBatchWorkbench(node);
        };
        const det = el("button", "mini", "⧉");
        det.type = "button";
        det.title = T("拆出为画布独立节点");
        det.onclick = () => {
          const r = B.detachBatchItemToCanvas(node, idx);
          if (r.ok && typeof toast === "function") toast(T("已拆出条目 #{n} 到画布", { n: idx + 1 }), "ok");
        };
        ops.append(insp, rerun, det);
        tdOp.appendChild(ops);
        tr.appendChild(tdOp);
        tbody.appendChild(tr);
      });
      tbl.appendChild(tbody);
      body.appendChild(tbl);
    } else {
      const grid = el("div", "bc-wb-grid");
      grid.style.gridTemplateColumns = "repeat(" + (_wbState.cols || 3) + ", minmax(0, 1fr))";
      visibleItems.forEach((it) => {
        const idx = it.index;
        const cardCls =
          "bc-wb-card" +
          (it.accepted === false ? " rejected" : "") +
          (it.status === "error" ? " err" : it.status === "stale" ? " stale" : "");
        const card = el("div", cardCls);

        const top = el("div", "bc-wb-card-top");
        const left = el("div", "bc-wb-card-left");
        const chk = document.createElement("input");
        chk.type = "checkbox";
        chk.className = "bc-wb-chk";
        chk.checked = _wbState.selectedKeys.has(it.key);
        chk.title = T("勾选用于并排对比");
        chk.onchange = () => {
          if (chk.checked) _wbState.selectedKeys.add(it.key);
          else _wbState.selectedKeys.delete(it.key);
          paintBatchWorkbench(node);
        };

        const acc = el(
          "button",
          "bc-wb-accept" + (it.accepted !== false ? " on" : ""),
          it.accepted !== false ? "✓ " + T("采纳") : "✕ " + T("剔除"),
        );
        acc.type = "button";
        acc.onclick = () => {
          B.setItemAccepted(node, idx, it.accepted === false);
          paintBatchWorkbench(node);
        };

        left.append(chk, acc, el("span", "bc-wb-card-title", "#" + (idx + 1) + " · " + it.title));
        top.appendChild(left);
        if (it.override) top.appendChild(el("span", "bc-override-pill", T("已微调")));
        top.appendChild(el("span", "ib-count", statusMark(it.status)));
        card.appendChild(top);

        const prev = el("div", "bc-wb-preview");
        appendOutputPreview(B, prev, it.outputs && it.outputs.$0, it, node, idx);
        card.appendChild(prev);

        if (_wbState.tuningKey === it.key) {
          const tbox = el("div", "bc-wb-tune-box");
          tbox.appendChild(el("label", "", T("输入内容（修改将仅影响此条并触发重跑）")));
          const inTa = document.createElement("textarea");
          inTa.rows = 2;
          inTa.value = summarizeInputRow(B, plan.rows[idx], it);

          tbox.appendChild(inTa);
          tbox.appendChild(el("label", "", T("追加指令 (extraPrompt)")));
          const epTa = document.createElement("textarea");
          epTa.rows = 2;
          epTa.value = (it.override && it.override.extraPrompt) || "";
          tbox.appendChild(epTa);

          tbox.appendChild(el("label", "", T("指定 Seed（留空按模板）")));
          const sdInp = document.createElement("input");
          sdInp.type = "text";
          sdInp.value = (it.override && it.override.seed) || "";
          tbox.appendChild(sdInp);

          const tOps = el("div", "bc-wb-actions");
          const goTune = el("button", "mini primary", "▶ " + T("应用并重跑此条"));
          goTune.type = "button";
          goTune.onclick = async () => {
            const origSum = summarizeInputRow(B, plan.rows[idx], { ...it, override: null });
            if (inTa.value !== origSum) {
              B.updateInputBatchItemText(node, idx, inTa.value);
            }
            B.setItemOverride(node, idx, {
              extraPrompt: epTa.value,
              seed: sdInp.value,
              ...(inTa.value !== origSum && !(it.override && it.override.inputText == null)
                ? { inputText: inTa.value }
                : {}),
            });
            _wbState.tuningKey = "";
            await B.runBatchContainer(node, { mode: "single", itemIndex: idx });
            paintBatchWorkbench(node);
          };
          const clrTune = el("button", "mini", T("清除微调"));
          clrTune.type = "button";
          clrTune.onclick = () => {
            B.setItemOverride(node, idx, null);
            _wbState.tuningKey = "";
            paintBatchWorkbench(node);
          };
          const cancelTune = el("button", "mini", T("收起"));
          cancelTune.type = "button";
          cancelTune.onclick = () => {
            _wbState.tuningKey = "";
            paintBatchWorkbench(node);
          };
          tOps.append(goTune, clrTune, cancelTune);
          tbox.appendChild(tOps);
          card.appendChild(tbox);
        }

        const foot = el("div", "bc-wb-actions");
        const inspBtn = el("button", "mini", "↪ " + T("检视"));
        inspBtn.type = "button";
        inspBtn.onclick = () => {
          B.hydrateInnerNodes(node, idx);
          closeBatchWorkbench();
        };
        const tuneBtn = el("button", "mini", "✎ " + T("微调"));
        tuneBtn.type = "button";
        tuneBtn.onclick = () => {
          _wbState.tuningKey = _wbState.tuningKey === it.key ? "" : it.key;
          paintBatchWorkbench(node);
        };
        const detBtn = el("button", "mini", "⧉ " + T("拆出"));
        detBtn.type = "button";
        detBtn.onclick = () => {
          const r = B.detachBatchItemToCanvas(node, idx);
          if (r.ok && typeof toast === "function") toast(T("已拆出条目 #{n} 到画布", { n: idx + 1 }), "ok");
        };
        const rrBtn = el("button", "mini", "↻");
        rrBtn.type = "button";
        rrBtn.title = T("仅重跑此条");
        rrBtn.onclick = async () => {
          await B.runBatchContainer(node, { mode: "single", itemIndex: idx });
          paintBatchWorkbench(node);
        };
        foot.append(inspBtn, tuneBtn, detBtn, rrBtn);
        card.appendChild(foot);
        grid.appendChild(card);
      });
      body.appendChild(grid);
    }

    if (!visibleItems.length) {
      body.appendChild(el("div", "ib-empty", T("当前筛选条件下暂无条目")));
    }

    box.appendChild(body);
    ov.appendChild(box);
    box.focus();
  }

  function openBatchWorkbench(node) {
    if (!node) return;
    _wbState.nodeId = node.id;
    _wbState.compareMode = false;
    _wbState.tuningKey = "";
    const ov = ensureWorkbenchHost();
    ov.hidden = false;
    paintBatchWorkbench(node);
  }

  function appendLegacyBatchBanner(node, body) {
    const B = batchApi();
    if (!B || !node || !body || !B.isLegacyBatchNode(node)) return;
    if (body.querySelector(".bc-legacy-bar")) return;
    const bar = el("div", "bc-legacy-bar");
    bar.appendChild(el("span", "", "⚠ " + T("旧版批量节点")));
    const btn = el("button", "bc-legacy-btn", T("一键升级为批量容器"));
    btn.type = "button";
    btn.title = T("将此旧版批量链路迁移为显式「批量清单 + 批量容器」（支持 Ctrl+Z 撤销）");
    btn.onclick = (ev) => {
      ev.stopPropagation();
      const res = B.migrateLegacyBatchSubgraph(node);
      if (typeof toast === "function") {
        toast(
          res && res.ok
            ? T("已升级为显式批量容器（Ctrl+Z 可撤销）")
            : (res && res.error) || T("迁移失败"),
          res && res.ok ? "ok" : "warn",
        );
      }
    };
    bar.appendChild(btn);
    body.prepend(bar);
  }

  window.MTBatchUI = {
    renderBatchInputBody,
    openBatchInputModal,
    closeBatchInputModal,
    openBatchWorkbench,
    closeBatchWorkbench,
    appendLegacyBatchBanner,
    buildInspectBar,
    appendBatchContainerHeader,
    appendCrumbInspectBar,
    renderBatchContainerCollapsedBody,
    appendBatchStageHelper,
    appendFilesToBatchInput,
  };
})();
