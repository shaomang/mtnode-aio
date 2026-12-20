"use strict";
/* main/sidebar-files-ipc.js — 左侧边栏「文件」页、系统文件剪贴板与 shell 打开/定位 IPC */
function registerSidebarFilesIpc({
  ipcMain, fs, path, join, app, shell, dialog, clipboard, nativeImage,
  fileURLToPath, win, mk, I18n, fsClipboard, broadcastFilesChanged,
  foregroundCanvasWorkspace, launchDetached, appRootDir,
}) {
  const APP_ROOT_DIR = path.resolve(appRootDir);
/* ── 左侧边栏「文件」页（renderer/app-sidebar-files.js）的文件系统能力 */
/* 目标就是应用根目录、或是它的上级目录时拒绝（误删 / 误改名安装目录不可恢复）；
   应用目录**里面**的普通文件不在此列 —— 用户完全可以把工作目录设成项目根。 */
function sfAppRootGuard(p) {
  const abs = path.resolve(String(p || ""));
  if (!abs) return false;
  if (abs === APP_ROOT_DIR) return true;
  const rel = path.relative(abs, APP_ROOT_DIR);
  return !!rel && !rel.startsWith("..") && !path.isAbsolute(rel);
}
function sfNeedPath(p) {
  const s = String(p || "").trim();
  if (!s) return "";
  return path.resolve(s);
}
/* 目录一层列举：{name, isDir, size, mtime, hidden}（不排序，排序在渲染层）。
   两处共用同一份实现：file:readDir（渲染层文件页）与 assist:iso:readDir（隔离进程里的
   文件树）—— 口径必须逐字一致，否则「同一层目录两个界面看着不一样」。 */
function sfReadDirOne(p) {
  try {
    const dir = sfNeedPath(p);
    if (!dir) return { ok: true, exists: false, entries: [] };
    let ents;
    try {
      ents = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return { ok: true, exists: false, entries: [] };
    }
    const entries = [];
    for (const ent of ents) {
      let isDir = false;
      let size = 0;
      let mtime = 0;
      try {
        const st = fs.statSync(join(dir, ent.name));
        isDir = st.isDirectory();
        size = isDir ? 0 : st.size;
        mtime = Math.floor(st.mtimeMs);
      } catch {
        isDir = ent.isDirectory();
      }
      entries.push({
        name: ent.name,
        isDir,
        size,
        mtime,
        hidden: ent.name.startsWith("."),
      });
    }
    return { ok: true, exists: true, entries };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
}
ipcMain.handle("file:readDir", (e, p) => sfReadDirOne(p));
/* 重命名：path = 原绝对路径，name = 新文件名（同目录内改名，不含路径分隔符） */
ipcMain.handle("file:rename", async (e, { path: p, name }) => {
  try {
    const src = sfNeedPath(p);
    const to = String(name || "").trim();
    if (!src) return { ok: false, error: I18n.t("未选择") };
    if (!to) return { ok: false, error: I18n.t("文件名不能为空") };
    if (/[\\/]/.test(to) || to === "." || to === "..")
      return { ok: false, error: I18n.t("文件名不能包含路径分隔符") };
    const dest = join(path.dirname(src), to);
    if (path.resolve(dest) === src) return { ok: true, path: dest, unchanged: true };
    if (sfAppRootGuard(src) || sfAppRootGuard(dest))
      return { ok: false, error: I18n.t("不能改动应用目录本身") };
    if (fs.existsSync(dest)) return { ok: false, error: I18n.t("同名文件已存在") };
    await fs.promises.rename(src, dest);
    return { ok: true, path: dest };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});
/* 复制：文件 copyFile，目录递归 cp（dest 是完整目标路径） */
ipcMain.handle("file:copy", async (e, { src, dest }) => {
  try {
    const from = sfNeedPath(src);
    const to = sfNeedPath(dest);
    if (!from || !to) return { ok: false, error: I18n.t("未选择") };
    if (sfAppRootGuard(to)) return { ok: false, error: I18n.t("不能改动应用目录本身") };
    if (fs.existsSync(to)) return { ok: false, error: I18n.t("同名文件已存在") };
    mk(path.dirname(to));
    const st = fs.statSync(from);
    if (st.isDirectory()) await fs.promises.cp(from, to, { recursive: true });
    else await fs.promises.copyFile(from, to);
    return { ok: true, path: to };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});
/* 移动 / 剪切粘贴：先 rename，跨卷（EXDEV / EPERM）退化为 copy + 校验 + 删源 */
ipcMain.handle("file:move", async (e, { src, dest }) => {
  try {
    const from = sfNeedPath(src);
    const to = sfNeedPath(dest);
    if (!from || !to) return { ok: false, error: I18n.t("未选择") };
    if (from === to) return { ok: true, path: to, unchanged: true };
    if (sfAppRootGuard(from) || sfAppRootGuard(to))
      return { ok: false, error: I18n.t("不能改动应用目录本身") };
    if (fs.existsSync(to)) return { ok: false, error: I18n.t("同名文件已存在") };
    mk(path.dirname(to));
    try {
      await fs.promises.rename(from, to);
      return { ok: true, path: to };
    } catch (_) {
      const st = fs.statSync(from);
      if (st.isDirectory()) {
        await fs.promises.cp(from, to, { recursive: true });
        await fs.promises.rm(from, { recursive: true, force: true });
      } else {
        await fs.promises.copyFile(from, to);
        await fs.promises.rm(from, { force: true });
      }
      return { ok: true, path: to };
    }
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});
/* 删除：一律进系统回收站；不支持回收站的位置（网络盘 / 特殊卷）直接报错，
   由渲染层提示并中止 —— 绝不静默物理删除。 */
ipcMain.handle("file:trash", async (e, p) => {
  try {
    const abs = sfNeedPath(p);
    if (!abs) return { ok: false, error: I18n.t("未选择") };
    if (sfAppRootGuard(abs)) return { ok: false, error: I18n.t("不能改动应用目录本身") };
    if (!fs.existsSync(abs)) return { ok: false, error: I18n.t("路径不存在") };
    await shell.trashItem(abs);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});
/* ── 系统剪贴板 ↔ 文件列表：左侧「文件」页与 Windows 资源管理器互通 */
ipcMain.handle("fsclip:readFiles", async () => {
  const out = { ok: true, effect: "copy", paths: [], error: "" };
  let r = null;
  try {
    r = await fsClipboard.fsClipRead();
  } catch (err) {
    r = { ok: false, error: String((err && err.message) || err) };
  }
  out.error = (r && r.error) || "";
  let list = r && r.ok && Array.isArray(r.paths) ? r.paths : [];
  if (r && r.ok) out.effect = r.effect === "cut" ? "cut" : "copy";
  if (!list.length) {
    /* 退回 Electron：CF_HDROP 在 Chromium 里只映射成 FileNameW 的第一项 */
    try {
      const buf = clipboard.readBuffer("FileNameW");
      if (buf && buf.length) list = fsClipboard.fsClipParseList(buf.toString("ucs2"));
    } catch (_) {}
    if (!list.length) {
      try {
        list = fsClipboard.fsClipParseList(String(clipboard.read("text/uri-list") || ""));
      } catch (_) {}
    }
    out.effect = "copy";
  }
  for (const p of list) {
    try {
      const st = fs.statSync(p);
      out.paths.push({
        path: p,
        name: path.basename(p),
        isDir: st.isDirectory(),
        size: st.size,
      });
    } catch (_) {
      /* 已被移走 / 已删除的条目直接跳过：宁可少粘一项，也不把过期路径交出去 */
    }
  }
  if (!out.paths.length) out.effect = "copy";
  return out;
});
ipcMain.handle("fsclip:writeFiles", async (e, opts) => {
  try {
    const o = opts && typeof opts === "object" ? opts : {};
    const raw = Array.isArray(o.paths) ? o.paths : [];
    const list = [];
    let skipped = 0;
    for (const p of raw) {
      const abs = sfNeedPath(p);
      if (!abs) continue;
      try {
        fs.statSync(abs);
        list.push(abs);
      } catch (_) {
        /* 已经不存在的路径不往剪贴板里放：粘过去也只会立刻失败 */
        skipped++;
      }
    }
    if (!list.length) return { ok: false, count: 0, skipped, error: I18n.t("未选择") };
    const mode = o.mode === "cut" ? "cut" : "copy";
    const r = await fsClipboard.fsClipWrite(list, mode);
    if (!r || r.ok === false) {
      return { ok: false, count: 0, skipped, error: (r && r.error) || "" };
    }
    return { ok: true, count: r.count, mode: r.mode, skipped };
  } catch (err) {
    return { ok: false, count: 0, error: String((err && err.message) || err) };
  }
});
ipcMain.handle(
  "file:saveDialog",
  async (e, { title, defaultName, filters }) => {
    const r = await dialog.showSaveDialog(win(), {
      title: title || I18n.t("选择保存位置"),
      defaultPath: defaultName || "output.yaml",
      filters: filters || [{ name: I18n.t("全部文件"), extensions: ["*"] }],
    });
    return r.canceled ? { path: null } : { path: r.filePath };
  },
);
/* 导出文本:保存对话框 + 直接写盘(智能会话 /export 命令) */
ipcMain.handle("file:saveText", async (e, { name, content }) => {
  const r = await dialog.showSaveDialog(win(), {
    title: I18n.t("导出会话"),
    defaultPath: name || "session.txt",
    filters: [{ name: I18n.t("文本文件"), extensions: ["txt", "md"] }],
  });
  if (r.canceled || !r.filePath) return { ok: false, error: I18n.t("已取消") };
  try {
    fs.writeFileSync(r.filePath, String(content || ""), "utf8");
    broadcastFilesChanged(r.filePath);
    return { ok: true, path: r.filePath };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});
ipcMain.handle("file:openDialog", async (e, { title, filters, multi, directory, defaultPath }) => {
  /* 文件夹选择器允许用户当场新建文件夹（Windows / Linux 的系统对话框本来就有「新建文件夹」，
     createDirectory 是 macOS 上等价的那个开关 —— 显式传上，三平台口径一致）。 */
  const props = directory
    ? multi
      ? ["openDirectory", "multiSelections", "createDirectory"]
      : ["openDirectory", "createDirectory"]
    : multi
      ? ["openFile", "multiSelections"]
      : ["openFile"];
  /* 默认落点：调用方显式给的 defaultPath 优先，否则用当前画布的工作目录
     （选参考音频 / 素材这类「跟画布一起走」的文件，默认就该从项目目录开始翻）。 */
  const start = String(defaultPath || "").trim() || foregroundCanvasWorkspace();
  const r = await dialog.showOpenDialog(win(), {
    title: title || (directory ? I18n.t("选择文件夹") : I18n.t("选择文件")),
    properties: props,
    filters: filters || [{ name: I18n.t("全部文件"), extensions: ["*"] }],
    ...(start ? { defaultPath: start } : {}),
  });
  return r.canceled
    ? { path: null, paths: [] }
    : { path: r.filePaths[0] || null, paths: r.filePaths };
});
/* 「位置 / 在文件夹中显示」的唯一出口：Markdown 阅读器、YAML 阅读器、文件预览、 */
function normalizeRevealPath(p) {
  let s = String(p == null ? "" : p).trim();
  if (!s) return "";
  /* 从命令行 / 属性框 / 聊天里复制来的路径常带成对引号 */
  while (s.length >= 2) {
    const a = s[0];
    const b = s[s.length - 1];
    if ((a === '"' && b === '"') || (a === "'" && b === "'")) s = s.slice(1, -1).trim();
    else break;
  }
  if (!s) return "";
  /* 媒体节点 / 音频视频输入给的是 file:/// 这条 URL（不是路径）：
     shell 接口认不得，会直接把资源管理器开在默认目录 —— 先解回本机路径 */
  if (/^file:\/\//i.test(s)) {
    try {
      s = fileURLToPath(s);
    } catch (_) {
      try {
        s = decodeURIComponent(s.replace(/^file:\/*/i, "/")).replace(/^\/([A-Za-z]:)/, "$1");
      } catch (_) {}
    }
  }
  /* ~ / ~/xxx 是用户主目录简写 */
  if (s === "~" || /^~[\\/]/.test(s)) {
    try {
      s = path.join(app.getPath("home"), s.replace(/^~[\\/]?/, ""));
    } catch (_) {}
  }
  /* Windows 的 shell 接口只认反斜杠；正斜杠会让它静默落到默认目录 */
  if (process.platform === "win32") s = s.replace(/\//g, "\\");
  return s;
}
ipcMain.handle("shell:showItem", (e, p) => revealInFolder(p));
/* 上面那条 IPC 的实体：截图浮层的「打开文件夹」也走同一份（新增一条出口 = 多一处行为分叉，
   路径规范化 / 目标没了退父目录这两件事只写一遍）。 */
async function revealInFolder(p) {
  const target = normalizeRevealPath(p);
  if (!target) return { ok: false, error: "empty path" };
  let st = null;
  try {
    st = fs.statSync(target);
  } catch (_) {
    st = null;
  }
  if (st) {
    /* 文件 → 在资源管理器里选中它；目录 → 在父目录里选中该文件夹（沿用既有语义） */
    shell.showItemInFolder(target);
    return { ok: true, path: target, opened: "select" };
  }
  /* 目标不在（改名 / 删除 / 盘符不在）：退到父目录，总好过落到「此电脑」 */
  const parent = path.dirname(target);
  if (parent && parent !== target) {
    try {
      if (fs.statSync(parent).isDirectory()) {
        const err = await shell.openPath(parent);
        if (err) return { ok: false, error: err, path: parent };
        return { ok: true, path: parent, opened: "parent" };
      }
    } catch (_) {}
  }
  return { ok: false, error: "not found", path: target };
}
ipcMain.handle("shell:openPath", async (e, p) => {
  try {
    const dir = String(p || "").trim();
    if (!dir) return { ok: false, error: "empty path" };
    const err = await shell.openPath(dir);
    if (err) return { ok: false, error: err };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});
/* 执行节点专用：独立进程启动绑定文件（win32: cmd /c start → 新控制台 + 新进程组，
   不随 MTNode 主程序退出而关闭；编译脚本的 console 不再被主程序退出带走）。
   仅执行节点使用；其它 shell:openPath 调用保持不变。 */
ipcMain.handle("shell:openPathDetached", async (e, p) => {
  try {
    const r = launchDetached(p);
    if (r && r.fallback === "shell-open") {
      const err = await shell.openPath(String(p || "").trim());
      return err ? { ok: false, error: err } : { ok: true };
    }
    return r;
  } catch (err) {
    return { ok: false, error: (err && err.message) || String(err) };
  }
});
/* 用系统默认浏览器打开外部链接（shell.openExternal → 系统默认浏览器），
   这里只做协议白名单（http/https/mailto），不加域名白名单、不做额外拦截；
   微信登录地址的域名口径（https + open.weixin.qq.com）在微信登录入口单独校验。 */
ipcMain.handle("shell:openExternal", (e, url) => {
  if (typeof url === "string" && /^(https?:\/\/|mailto:)/i.test(url))
    shell.openExternal(url);
});
  return { sfNeedPath, sfReadDirOne, revealInFolder };
}
module.exports = { registerSidebarFilesIpc };
