"use strict";
/* renderer/app-wf-io.js — 画布 Base64 导入导出与环境体检 */
async function sanitizeWfEnvironment(opts) {
  opts = opts || {};
  if (S._sanitizingEnv) return;
  S._sanitizingEnv = true;
  try {
    await sanitizeInvalidWorkspaces(opts);
  } finally {
    S._sanitizingEnv = false;
  }
}

/* Base64 导出结果展示：含多媒体或体积较大时提示改用文件 */
async function doExportBase64() {
  const body = $("#ovBody");
  const foot = $("#ovFoot");
  body.innerHTML = "";
  foot.innerHTML = "";
  const data = cloneWfForExport();
  if (!data) {
    body.appendChild(hintEl(I18n.t("导出失败：画布包含无法序列化的数据")));
    foot.appendChild(mkMiniBtn(I18n.t("返回"), exportWorkflowDialog));
    return;
  }
  const r = await window.api.mtnodesExportBase64(data);
  if (!r || !r.ok) {
    body.appendChild(hintEl(I18n.t("导出失败：") + ((r && r.error) || I18n.t("未知错误"))));
    foot.appendChild(mkMiniBtn(I18n.t("返回"), exportWorkflowDialog));
    return;
  }
  if (r.assets > 0 || r.bytes > 1024 * 1024) {
    const warn = hintEl(
      I18n.t("⚠ 本画布包含图像等多媒体资产或体积较大（约 ") +
        fmtBytes(r.bytes) +
        I18n.t("），Base64 会明显膨胀，建议改用「导出为文件」以保证完整可靠。"),
    );
    warn.style.color = "#e6a23c";
    body.appendChild(warn);
  }
  const ta = document.createElement("textarea");
  ta.className = "b64-area";
  ta.readOnly = true;
  ta.spellcheck = false;
  ta.value = r.base64;
  body.appendChild(ta);
  foot.appendChild(mkMiniBtn(I18n.t("返回"), exportWorkflowDialog));
  foot.appendChild(
    mkMiniBtn(I18n.t("复制到剪贴板"), () => {
      /* 走唯一出口（renderer/app-clipboard.js 的三级链路）：这里原来直连 preload 桥 ——
         能用，但全仓的复制出口只应该有一个（桥没应答时也得知道失败原因）。 */
      appClipboardWrite(r.base64).then((c) =>
        toast(
          c && c.ok
            ? I18n.t("已复制 Base64 到剪贴板（") + fmtBytes(r.bytes) + "）"
            : appClipboardFailureText(c),
          c && c.ok ? "ok" : "err",
        ),
      );
    }, true),
  );
  toast(I18n.t("Base64 已生成（") + fmtBytes(r.bytes) + "）", "ok");
}

/* 导出方式选择 */
function exportWorkflowDialog() {
  if (!S.wf) {
    toast(I18n.t("当前没有已加载的画布"), "err");
    return;
  }
  openOverlay(I18n.t("导出画布"), { persistent: true });
  const body = $("#ovBody");
  const foot = $("#ovFoot");
  body.appendChild(
    hintEl(
      I18n.t("文件方式适合含图像或体积较大的画布；Base64 适合纯文本小画布，可复制到剪贴板后粘贴到另一台客户端。"),
    ),
  );
  foot.appendChild(mkMiniBtn(I18n.t("取消"), closeOverlay));
  foot.appendChild(mkMiniBtn(I18n.t("导出为文件"), async () => {
    closeOverlay();
    await doExportFile();
  }));
  foot.appendChild(mkMiniBtn(I18n.t("复制为 Base64"), doExportBase64, true));
}

/* Base64 粘贴导入 */
function doImportBase64() {
  const body = $("#ovBody");
  const foot = $("#ovFoot");
  body.innerHTML = "";
  foot.innerHTML = "";
  body.appendChild(hintEl(I18n.t("粘贴 .mtnodes 的 Base64 内容：")));
  const ta = document.createElement("textarea");
  ta.className = "b64-area";
  ta.placeholder = I18n.t("粘贴 Base64 内容…");
  ta.spellcheck = false;
  body.appendChild(ta);
  foot.appendChild(mkMiniBtn(I18n.t("返回"), importWorkflowDialog));
  foot.appendChild(mkMiniBtn(I18n.t("导入"), async () => {
    const r = await window.api.mtnodesImportBase64(ta.value);
    if (!r || !r.ok) {
      toast(I18n.t("导入失败：") + ((r && r.error) || I18n.t("未知错误")), "err");
      return;
    }
    closeOverlay();
    adoptImportedWorkflow(r.workflow);
  }, true));
}

/* 从应用中心删掉某个应用的画布（本轮需求：删除应用 = 应用文件夹 + 画布一同进回收站）。
   主进程那一半是既有的 workflow:delete（save/<id>.json 与 assets/<id> 整体搬进 trash/<时间戳>__<id>/，
   可在回收站还原）；渲染层这一半必须做完整收口，否则会留下「删掉的画布又回来」这个老坑：
   掐待保存定时器 + 摘 wfBag + 剔运行绑定栈 + 清 nodeWfId 归属 + 记黑名单（forgetDeletedWf 一处做全）。
   调用方（app-apps.js 的删除应用）拿回执决定要不要报成功；画布本来就已不在 = noop，不算失败。 */
