/* renderer/canvas/mtnodes-io.js — 自 renderer/app.js 拆分 */
/* ============ 画布导出 / 导入（.mtnodes 二进制包） ============ */

function fmtBytes(n) {
  if (n == null) return "";
  if (n < 1024) return n + " B";
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + " KB";
  return (n / 1024 / 1024).toFixed(2) + " MB";
}

function mkMiniBtn(label, onclick, primary) {
  const b = document.createElement("button");
  b.className = primary ? "mini primary" : "mini";
  b.textContent = label;
  b.onclick = onclick;
  return b;
}
function mkIconBtn(icon, title, onclick, opts) {
  const b = document.createElement("button");
  b.type = "button";
  let cls = "mini btn-sq tpl-ico";
  if (opts && opts.primary) cls += " primary";
  if (opts && opts.on) cls += " on";
  if (opts && opts.danger) cls += " danger";
  b.className = cls;
  /* icon 可以是字符（老口径），也可以是**节点**（本轮：鲸圆币图标是自绘 SVG 元件，
     直接挂进按钮，不再退化成 "[object HTMLSpanElement]"） */
  if (icon && typeof icon === "object" && icon.nodeType === 1) b.appendChild(icon);
  else b.textContent = icon;
  b.title = title;
  b.setAttribute("aria-label", title);
  b.onclick = onclick;
  return b;
}
/* 模板商店：按视图与可用面积估算每页条数（上限 48） */
function tplBrowsePageSize() {
  const box = document.querySelector("#overlay .overlay-box");
  const body = $("#ovBody");
  const w = Math.max(360, (body && body.clientWidth) || (box && box.clientWidth) || 900);
  const boxH = (box && box.clientHeight) || Math.min(window.innerHeight * 0.9, 860);
  const availH = Math.max(220, boxH - 230);
  if (TPL_ST.view === "list") {
    const rowH = 72;
    const rows = Math.max(4, Math.floor(availH / rowH));
    return Math.min(48, Math.max(10, rows));
  }
  const cardW = 136;
  const cardH = 206;
  const cols = Math.max(2, Math.floor((w - 24) / cardW));
  const rows = Math.max(2, Math.floor(availH / cardH));
  return Math.min(48, Math.max(8, cols * rows));
}

function hintEl(text) {
  const d = document.createElement("div");
  d.className = "settings-hint";
  d.textContent = text;
  return d;
}

/* 序列化当前画布为可打包的纯数据对象（去除 Promise/函数等不可克隆字段） */
function cloneWfForExport() {
  try {
    return JSON.parse(JSON.stringify(S.wf));
  } catch (e) {
    return null;
  }
}

/* 创意工坊上传：去掉工作流/节点上的本机工作目录 */
function stripWorkspacesForStoreUpload(wf) {
  if (!wf || typeof wf !== "object") return wf;
  wf.workspace = "";
  for (const n of wf.nodes || []) {
    if (!n || typeof n !== "object") continue;
    if (typeof n.workspace === "string") n.workspace = "";
    if (typeof n.agentWorkspace === "string") n.agentWorkspace = "";
  }
  return wf;
}

async function stripStoreMtNodesBase64(base64) {
  const r = await window.api.mtnodesStripWorkspaceBase64(base64);
  if (!r || !r.ok) {
    throw new Error((r && r.error) || I18n.t("未知错误"));
  }
  return r;
}

/* 文件导出（复用主进程保存对话框） */
async function doExportFile() {
  const data = cloneWfForExport();
  if (!data) {
    toast(I18n.t("导出失败：画布包含无法序列化的数据"), "err");
    return;
  }
  const r = await window.api.mtnodesExport(data);
  if (r && r.ok) {
    toast(I18n.t("画布已导出（") + fmtBytes(r.bytes) + "）", "ok");
  } else if (r && r.error !== I18n.t("已取消")) {
    toast(I18n.t("导出失败：") + r.error, "err");
  }
}

/* 文件导入（复用主进程打开对话框） */
async function doImportFile() {
  const r = await window.api.mtnodesImport();
  if (!r) return;
  if (!r.ok) {
    if (r.error !== I18n.t("已取消")) toast(I18n.t("导入失败：") + r.error, "err");
    return;
  }
  adoptImportedWorkflow(r.workflow);
}

/* 导入成功后接管画布 */
async function adoptImportedWorkflow(workflow) {
  clearHistory();
  setForegroundWf(workflow); /* 导入接管画布：用户可见切换，_fgWf 同步 */
  S.wf.id = workflow.id;
  migrateWf(S.wf);
  S.config.activeWorkflowId = S.wf.id;
  await sanitizeWfEnvironment({ quiet: false });
  reviveWf(S.wf.id); /* 导入的是全新对象：同名 id 曾被删时，解禁让这张新画布能落盘 */
  await window.api.wfSave(S.wf.id, S.wf);
  await window.api.configSave(S.config);
  renderAll();
  refreshWfSelect();
  trackWorkflow(S.wf.id, S.wf.name);
  toast(I18n.t("画布已导入：") + (S.wf.name || S.wf.id), "ok");
}

/* ── 无效工作目录 / 服务商 · 模型：导入或打开他人模板后的修复 ── */
async function wipeMatchingWorkspaces(badPath) {
  const bad = String(badPath || "").trim();
  if (!bad) return;
  let changed = false;
  const clr = (obj, key) => {
    if (obj && String(obj[key] || "").trim() === bad) {
      obj[key] = "";
      changed = true;
    }
  };
  if (S.wf) {
    clr(S.wf, "workspace");
    for (const n of S.wf.nodes || []) {
      clr(n, "workspace");
      clr(n, "agentWorkspace");
    }
  }
  if (String(S.assistWorkspace || "").trim() === bad) {
    S.assistWorkspace = "";
    if (S.config) S.config.assistWorkspace = "";
    changed = true;
  }
  /* 会话的工作目录「创建即冻结」（本次需求 · 用户已确认）：画布 / 节点的无效路径照旧清理，
     但**绝不改写 / 清空会话字段** —— 那个目录只由用户手动点选来改。失效状态由启动体检
     （sanitizeInvalidWorkspaces）打标记、会话行挂警示标，运行期退到应用默认目录。 */

  if (changed) {
    scheduleSave(true);
    try {
      if (S.config) await window.api.configSave(S.config);
    } catch (_) {}
  }
}
