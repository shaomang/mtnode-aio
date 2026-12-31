"use strict";
/* 顶栏按钮显示配置（设置 -> 顶栏按钮）：
 * - 单一真源 TOPBAR_BUTTON_GROUPS，覆盖顶栏全部可定制按钮（排除 #btnSettings，设置永不可隐藏）
 * - 默认隐藏 #btnTools（工具库），其余默认显示
 * - 持久化在 S.config.topbarVisibility = { [id]: boolean }
 * - 用户隐藏使用 data-tb-user-hidden="1"，绝不碰元素自身的 hidden 属性（避免与登录态/更新态冲突）
 * - 弹出的配置窗严格 persistent：禁止点外部/蒙层关闭，仅通过 ✕ / 完成 / Esc 关闭
 */
(function () {
  const TOPBAR_BUTTON_GROUPS = [
    {
      group: "顶栏右上功能",
      items: [
        { id: "btnPlugins", label: "插件", defaultVisible: true },
        { id: "btnAssets", label: "素材库", defaultVisible: true },
        { id: "btnPerf", label: "性能", defaultVisible: true },
        { id: "btnShowcase", label: "展示区", defaultVisible: true },
        { id: "btnApps", label: "应用（登录后可见）", defaultVisible: true },
        { id: "btnCompute", label: "算力", defaultVisible: true },
        { id: "btnGuide", label: "引导", defaultVisible: true },
        { id: "btnApprovals", label: "审批", defaultVisible: true },
        { id: "btnAccount", label: "账户 / 登录", defaultVisible: true },
        { id: "btnTheme", label: "主题", defaultVisible: true },
      ],
    },
    {
      group: "主视图切换",
      items: [
        { id: "btnToolWf", label: "画布", defaultVisible: true },
        { id: "btnToolAgent", label: "会话", defaultVisible: true },
        { id: "btnTeam", label: "专家团", defaultVisible: false },
        { id: "btnResearch", label: "研究", defaultVisible: true },
        { id: "btnDirector", label: "导演台", defaultVisible: true },
      ],
    },
    {
      group: "画布编辑",
      items: [
        { id: "btnUndo", label: "撤销", defaultVisible: true },
        { id: "btnRedo", label: "重做", defaultVisible: true },
        { id: "btnDupNode", label: "复制", defaultVisible: true },
        { id: "btnFit", label: "居中", defaultVisible: true },
        { id: "btnGroup", label: "组", defaultVisible: true },
        { id: "btnWrapSuper", label: "节点层", defaultVisible: true },
        { id: "btnAutoLayout", label: "排版", defaultVisible: true },
        { id: "btnFind", label: "查找", defaultVisible: true },
        { id: "btnHideWires", label: "隐藏线", defaultVisible: true },
        { id: "btnLean", label: "简略", defaultVisible: true },
      ],
    },
    {
      group: "画布管理",
      items: [
        { id: "btnNewWf", label: "新建", defaultVisible: true },
        { id: "wfPick", label: "画布切换下拉", defaultVisible: true },
        { id: "btnRenameWf", label: "改名", defaultVisible: true },
        { id: "btnImport", label: "导入", defaultVisible: true },
        { id: "btnExport", label: "导出", defaultVisible: true },
        { id: "btnDelWf", label: "删除", defaultVisible: true },
      ],
    },
    {
      group: "画布扩展与库",
      items: [
        { id: "btnTools", label: "工具库", defaultVisible: false },
        { id: "btnWorkflows", label: "工作流", defaultVisible: true },
        { id: "btnStore", label: "工坊", defaultVisible: true },
      ],
    },
  ];

  const ITEM_BY_ID = new Map();
  for (const g of TOPBAR_BUTTON_GROUPS) {
    for (const it of g.items) ITEM_BY_ID.set(it.id, it);
  }

  function T(s, vars) {
    if (window.I18n && typeof window.I18n.t === "function") {
      return window.I18n.t(s, vars);
    }
    let out = String(s == null ? "" : s);
    if (vars && typeof vars === "object") {
      for (const k of Object.keys(vars)) {
        out = out.split("{" + k + "}").join(String(vars[k]));
      }
    }
    return out;
  }

  function ensureMap() {
    if (typeof S === "undefined" || !S) return {};
    if (!S.config || typeof S.config !== "object") S.config = {};
    if (!S.config.topbarVisibility || typeof S.config.topbarVisibility !== "object") {
      S.config.topbarVisibility = {};
    }
    return S.config.topbarVisibility;
  }

  function isVisible(id) {
    if (id === "btnSettings") return true;
    const def = ITEM_BY_ID.get(id);
    const map = typeof S !== "undefined" && S && S.config && S.config.topbarVisibility;
    if (map && Object.prototype.hasOwnProperty.call(map, id)) {
      return map[id] !== false;
    }
    return def ? def.defaultVisible !== false : true;
  }

  function hiddenCount() {
    let n = 0;
    for (const id of ITEM_BY_ID.keys()) {
      if (!isVisible(id)) n++;
    }
    return n;
  }

  function setVisible(id, visible) {
    if (id === "btnSettings" || !ITEM_BY_ID.has(id)) return;
    const map = ensureMap();
    map[id] = !!visible;
    apply();
    saveImmediate();
  }

  function setAllVisible(visible) {
    const map = ensureMap();
    for (const id of ITEM_BY_ID.keys()) {
      map[id] = !!visible;
    }
    apply();
    saveImmediate();
  }

  function resetDefault() {
    const map = ensureMap();
    for (const [id, def] of ITEM_BY_ID.entries()) {
      map[id] = def.defaultVisible !== false;
    }
    apply();
    saveImmediate();
  }

  function saveImmediate() {
    try {
      if (typeof settingsSaved === "function") {
        settingsSaved(0);
        return;
      }
      if (typeof S !== "undefined" && S && S.config && window.api && window.api.configSave) {
        window.api.configSave(S.config).catch(() => {});
      }
    } catch (_) {}
  }

  const SHORT_LABEL_BY_ID = {
    btnApps: "应用",
    btnAccount: "账户",
    btnDirector: "导演台",
    wfPick: "画布切换下拉",
  };

  let revealAll = false;
  let ctxMenuEl = null;
  let ctxBindTimer = null;

  function isRevealAll() {
    return revealAll;
  }

  function setRevealAll(on) {
    revealAll = !!on;
    apply();
    return revealAll;
  }

  function toggleRevealAll() {
    return setRevealAll(!revealAll);
  }

  function getButtonDisplayName(id) {
    if (Object.prototype.hasOwnProperty.call(SHORT_LABEL_BY_ID, id)) {
      return T(SHORT_LABEL_BY_ID[id]);
    }
    const def = ITEM_BY_ID.get(id);
    return def ? T(def.label) : id;
  }

  function findTargetItemId(target, topbar) {
    let cur = target;
    while (cur && cur !== topbar) {
      const id = cur.id || "";
      if (id === "btnSettings" || ITEM_BY_ID.has(id)) return id;
      cur = cur.parentElement || cur.parentNode || null;
    }
    return "";
  }

  function syncSeparators() {
    if (typeof document === "undefined") return;
    const row = document.querySelector(".topbar .tb-row-2");
    if (!row) return;
    const bc = document.body && document.body.classList ? document.body.classList : null;
    const isWf = !bc || bc.contains("view-workflow");
    const isRs = !!(bc && bc.contains("view-research"));
    const isDr = !!(bc && bc.contains("view-director"));
    const isViewScopedHidden = (el) => {
      if (!el || !el.classList) return false;
      if (el.classList.contains("tb-wf-only") && !isWf) return true;
      if (el.classList.contains("tb-wf-rs-only") && !isWf && !isRs) return true;
      if (el.classList.contains("tb-rs-only") && !isRs) return true;
      if (el.classList.contains("tb-dr-only") && !isDr) return true;
      return false;
    };
    const children = Array.from(row.children);
    let hasVisibleBefore = false;
    const seps = [];
    for (const ch of children) {
      if (ch.classList.contains("sep")) {
        seps.push({ el: ch, hasBefore: hasVisibleBefore });
        ch.removeAttribute("data-tb-user-hidden");
      } else {
        const isInputHidden = ch.tagName === "INPUT" && ch.style && ch.style.display === "none";
        const isUserHidden = ch.getAttribute("data-tb-user-hidden") === "1";
        const isHidden = ch.hidden || (!revealAll && isUserHidden) || isInputHidden || isViewScopedHidden(ch);
        if (!isHidden) hasVisibleBefore = true;
      }
    }
    /* 从后向前看，如果某个 sep 前面没东西，或者后面直到下一个 sep/末尾都没有可见按钮，就隐藏 */
    let hasVisibleAfter = false;
    for (let i = children.length - 1; i >= 0; i--) {
      const ch = children[i];
      if (ch.classList.contains("sep")) {
        const info = seps.find((s) => s.el === ch);
        const show = !!(info && info.hasBefore && hasVisibleAfter && !isViewScopedHidden(ch));
        if (!show) ch.setAttribute("data-tb-user-hidden", "1");
        else ch.removeAttribute("data-tb-user-hidden");
        hasVisibleAfter = false;
      } else {
        const isInputHidden = ch.tagName === "INPUT" && ch.style && ch.style.display === "none";
        const isUserHidden = ch.getAttribute("data-tb-user-hidden") === "1";
        const isHidden = ch.hidden || (!revealAll && isUserHidden) || isInputHidden || isViewScopedHidden(ch);
        if (!isHidden) hasVisibleAfter = true;
      }
    }
  }

  function apply() {
    if (typeof document === "undefined") return;
    const topbar = typeof document.querySelector === "function" ? document.querySelector(".topbar") : null;
    if (topbar) {
      if (revealAll) topbar.setAttribute("data-tb-reveal-all", "1");
      else topbar.removeAttribute("data-tb-reveal-all");
    }
    for (const id of ITEM_BY_ID.keys()) {
      const el = document.getElementById(id);
      if (!el) continue;
      if (isVisible(id)) el.removeAttribute("data-tb-user-hidden");
      else el.setAttribute("data-tb-user-hidden", "1");
    }
    /* 设置按钮永不可隐藏 */
    const settingsBtn = document.getElementById("btnSettings");
    if (settingsBtn) settingsBtn.removeAttribute("data-tb-user-hidden");
    syncSeparators();
  }

  /* ── 顶栏右键快捷菜单（瞬时菜单：点外部 / 右键外部 / Esc / 失焦 / resize 即收） ── */
  function onCtxOutside(ev) {
    if (!ctxMenuEl) return;
    if (ev && ev.target && typeof ctxMenuEl.contains === "function" && ctxMenuEl.contains(ev.target)) {
      return;
    }
    closeCtxMenu();
  }

  function onCtxKey(ev) {
    if (ev && ev.key === "Escape" && ctxMenuEl) {
      ev.stopPropagation();
      ev.preventDefault();
      closeCtxMenu();
    }
  }

  function closeCtxMenu() {
    if (ctxBindTimer) {
      clearTimeout(ctxBindTimer);
      ctxBindTimer = null;
    }
    if (ctxMenuEl && ctxMenuEl.parentNode) {
      ctxMenuEl.parentNode.removeChild(ctxMenuEl);
    }
    ctxMenuEl = null;
    if (typeof document !== "undefined" && typeof document.removeEventListener === "function") {
      document.removeEventListener("mousedown", onCtxOutside, true);
      document.removeEventListener("contextmenu", onCtxOutside, true);
      document.removeEventListener("keydown", onCtxKey, true);
    }
    if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
      window.removeEventListener("blur", closeCtxMenu);
      window.removeEventListener("resize", closeCtxMenu);
    }
  }

  function appendCtxSep(menu) {
    const sep = document.createElement("div");
    sep.className = "tb-ctx-sep";
    sep.setAttribute("role", "separator");
    menu.appendChild(sep);
  }

  function openCtxMenu(x, y, targetId) {
    closeCtxMenu();
    if (typeof hideCtx === "function") {
      try { hideCtx(); } catch (_) {}
    }
    if (typeof document === "undefined" || !document.body) return null;

    const menu = document.createElement("div");
    menu.id = "tbCtxMenu";
    menu.className = "tb-ctx-menu";
    menu.setAttribute("role", "menu");

    if (targetId === "btnSettings") {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "tb-ctx-item";
      btn.setAttribute("role", "menuitem");
      btn.disabled = true;
      const lbl = document.createElement("span");
      lbl.className = "tb-ctx-label";
      lbl.textContent = T("「设置」不可隐藏");
      btn.appendChild(lbl);
      menu.appendChild(btn);
      appendCtxSep(menu);
    } else if (targetId && ITEM_BY_ID.has(targetId)) {
      const vis = isVisible(targetId);
      const name = getButtonDisplayName(targetId);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "tb-ctx-item";
      btn.setAttribute("role", "menuitem");
      const lbl = document.createElement("span");
      lbl.className = "tb-ctx-label";
      lbl.textContent = vis
        ? T("隐藏「{name}」", { name })
        : T("重新显示「{name}」", { name });
      btn.appendChild(lbl);
      btn.onclick = () => {
        closeCtxMenu();
        setVisible(targetId, !vis);
      };
      menu.appendChild(btn);
      appendCtxSep(menu);
    }

    const hCount = hiddenCount();
    const toggleBtn = document.createElement("button");
    toggleBtn.type = "button";
    toggleBtn.className = "tb-ctx-item" + (revealAll ? " is-active" : "");
    toggleBtn.setAttribute("role", "menuitemcheckbox");
    toggleBtn.setAttribute("aria-checked", revealAll ? "true" : "false");

    const chk = document.createElement("span");
    chk.className = "tb-ctx-check";
    chk.textContent = revealAll ? "✓" : "";
    toggleBtn.appendChild(chk);

    const tLbl = document.createElement("span");
    tLbl.className = "tb-ctx-label";
    tLbl.textContent = T("显示全部");
    toggleBtn.appendChild(tLbl);

    if (hCount > 0) {
      const badge = document.createElement("span");
      badge.className = "tb-ctx-badge";
      badge.textContent = "(" + hCount + ")";
      toggleBtn.appendChild(badge);
    }

    toggleBtn.onclick = () => {
      closeCtxMenu();
      toggleRevealAll();
    };
    menu.appendChild(toggleBtn);

    document.body.appendChild(menu);
    if (menu.style) {
      const r =
        typeof menu.getBoundingClientRect === "function"
          ? menu.getBoundingClientRect()
          : { width: 180, height: 80 };
      const vw = (typeof window !== "undefined" && window.innerWidth) || 1280;
      const vh = (typeof window !== "undefined" && window.innerHeight) || 720;
      const px = Math.max(4, Math.min(Number(x) || 0, vw - (r.width || 180) - 8));
      const py = Math.max(4, Math.min(Number(y) || 0, vh - (r.height || 80) - 8));
      menu.style.left = px + "px";
      menu.style.top = py + "px";
    }
    ctxMenuEl = menu;

    ctxBindTimer = setTimeout(() => {
      ctxBindTimer = null;
      if (!ctxMenuEl) return;
      if (typeof document.addEventListener === "function") {
        document.addEventListener("mousedown", onCtxOutside, true);
        document.addEventListener("contextmenu", onCtxOutside, true);
        document.addEventListener("keydown", onCtxKey, true);
      }
      if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
        window.addEventListener("blur", closeCtxMenu);
        window.addEventListener("resize", closeCtxMenu);
      }
    }, 0);
    return menu;
  }

  function onTopbarContextMenu(ev) {
    if (!ev || !ev.target || typeof ev.target.closest !== "function") return;
    const topbar = ev.target.closest(".topbar");
    if (!topbar) return;
    if (ev.target.closest("#wfName, #wfPickMenu")) return;
    ev.preventDefault();
    ev.stopPropagation();
    const targetId = findTargetItemId(ev.target, topbar);
    openCtxMenu(ev.clientX, ev.clientY, targetId);
  }

  if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
    document.addEventListener("contextmenu", onTopbarContextMenu, false);
  }

  let popEl = null;

  function closeDialog() {
    if (popEl && popEl.parentNode) popEl.parentNode.removeChild(popEl);
    popEl = null;
    if (typeof document !== "undefined") {
      document.removeEventListener("keydown", onEscKey, true);
    }
  }

  function onEscKey(ev) {
    if (ev.key === "Escape" && popEl) {
      ev.stopPropagation();
      ev.preventDefault();
      closeDialog();
    }
  }

  function openDialog(onChanged) {
    closeDialog();
    if (typeof document === "undefined") return;

    const backdrop = document.createElement("div");
    backdrop.id = "tbCfgPop";
    backdrop.className = "tb-cfg-backdrop";
    backdrop.setAttribute("role", "dialog");
    backdrop.setAttribute("aria-modal", "true");

    const box = document.createElement("div");
    box.className = "tb-cfg-box";

    const head = document.createElement("div");
    head.className = "tb-cfg-head";
    const title = document.createElement("div");
    title.className = "tb-cfg-title";
    title.textContent = T("自定义顶栏显示按钮");
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "mini ghost tb-cfg-close";
    closeBtn.textContent = "✕";
    closeBtn.setAttribute("aria-label", T("关闭"));
    head.appendChild(title);
    head.appendChild(closeBtn);

    const hint = document.createElement("div");
    hint.className = "tb-cfg-hint";
    hint.textContent = T("勾选要在主界面上方保留显示的菜单按钮。改动即时生效并保存；「设置」按钮始终保留。");

    const body = document.createElement("div");
    body.className = "tb-cfg-body";

    const checkInputs = new Map();

    function syncInputs() {
      for (const [id, inp] of checkInputs.entries()) {
        inp.checked = isVisible(id);
      }
      if (typeof onChanged === "function") {
        try { onChanged(); } catch (_) {}
      }
    }

    for (const grp of TOPBAR_BUTTON_GROUPS) {
      const sec = document.createElement("div");
      sec.className = "tb-cfg-sec";
      const secTitle = document.createElement("div");
      secTitle.className = "tb-cfg-sec-title";
      secTitle.textContent = T(grp.group);
      sec.appendChild(secTitle);

      const grid = document.createElement("div");
      grid.className = "tb-cfg-grid";
      for (const it of grp.items) {
        if (
          it.id === "btnDirector" &&
          !(window.MTDirector && typeof window.MTDirector.isAllowed === "function" && window.MTDirector.isAllowed())
        ) {
          continue;
        }
        const lbl = document.createElement("label");
        lbl.className = "tb-cfg-item";
        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.checked = isVisible(it.id);
        cb.addEventListener("change", () => {
          setVisible(it.id, cb.checked);
          if (typeof onChanged === "function") {
            try { onChanged(); } catch (_) {}
          }
        });
        checkInputs.set(it.id, cb);
        const span = document.createElement("span");
        span.textContent = T(it.label);
        lbl.appendChild(cb);
        lbl.appendChild(span);
        grid.appendChild(lbl);
      }
      sec.appendChild(grid);
      body.appendChild(sec);
    }

    const foot = document.createElement("div");
    foot.className = "tb-cfg-foot";

    const btnAll = document.createElement("button");
    btnAll.type = "button";
    btnAll.className = "mini";
    btnAll.textContent = T("全部显示");
    btnAll.onclick = () => {
      setAllVisible(true);
      syncInputs();
    };

    const btnDef = document.createElement("button");
    btnDef.type = "button";
    btnDef.className = "mini";
    btnDef.textContent = T("恢复默认（隐藏专家团、工具库）");
    btnDef.onclick = () => {
      resetDefault();
      syncInputs();
    };

    const spacer = document.createElement("div");
    spacer.style.flex = "1";

    const btnDone = document.createElement("button");
    btnDone.type = "button";
    btnDone.className = "primary mini";
    btnDone.textContent = T("完成");

    const doClose = () => {
      closeDialog();
      if (typeof onChanged === "function") {
        try { onChanged(); } catch (_) {}
      }
    };
    closeBtn.onclick = doClose;
    btnDone.onclick = doClose;

    foot.appendChild(btnAll);
    foot.appendChild(btnDef);
    foot.appendChild(spacer);
    foot.appendChild(btnDone);

    box.appendChild(head);
    box.appendChild(hint);
    box.appendChild(body);
    box.appendChild(foot);
    backdrop.appendChild(box);
    document.body.appendChild(backdrop);
    popEl = backdrop;

    /* persistent 纪律：严禁点外部/蒙层关闭，只绑 Esc */
    document.addEventListener("keydown", onEscKey, true);
  }

  window.MTTopbarConfig = {
    GROUPS: TOPBAR_BUTTON_GROUPS,
    apply,
    syncSeparators,
    isVisible,
    setVisible,
    setAllVisible,
    resetDefault,
    hiddenCount,
    isRevealAll,
    setRevealAll,
    toggleRevealAll,
    openCtxMenu,
    closeCtxMenu,
    openDialog,
    closeDialog,
  };
})();
