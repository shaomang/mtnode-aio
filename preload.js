'use strict';
const { contextBridge, ipcRenderer, webUtils, webFrame } = require('electron');
const { pathToFileURL } = require('url');
const path = require('path');

/* ── dsh:event 单监听分发 ──────────────────────────────────────────────────
   网关事件统一从**一条** ipcRenderer.on('dsh:event') 进来，再按 reqId / type 派发给订阅者：
     · dshRun            → 按 reqId 认领（收到 done 即退订，与 removeListener 同序：先退订再回调）
     · dshOnIxDrop / onSpeechState / onBrowserFrame / dshOnActivity / dshOnSubagent → 按 type 认领
     · dshOnEventAny     → 不筛，整帧收
   为什么不再每条 API 各挂一条监听：一次长回答的正文与思考是增量帧（数千帧），每帧都要在
   每条监听里各跑一遍 if 判断，重复开销纯属浪费；合成一条后每帧只查两张表。
   语义逐条对齐既有实现：回调签名不变（dshRun 收整帧，其余收 msg.data || {}）、
   各 API 照旧返回退订函数、异常仍只打日志不打断其它订阅者。
   挂在模块作用域：preload 进程级只注册这一次，订阅表随 API 的调用 / 退订增减。 */
const dshRunSubs = new Map();   // reqId -> Set<{cb,label,silent}>
const dshTypeSubs = new Map();  // type  -> Set<{cb,label,silent}>
const dshAnySubs = new Set();   // 通用订阅 {cb,label,silent}
function dshSubEntry(cb, label, silent) {
  return { cb, label, silent: !!silent };
}
function dshSubAdd(table, key, entry) {
  let set = table.get(key);
  if (!set) { set = new Set(); table.set(key, set); }
  set.add(entry);
  return () => { set.delete(entry); if (!set.size) table.delete(key); };
}
function dshSubCall(entry, arg) {
  try { entry.cb(arg); } catch (e) { if (!entry.silent) console.error(entry.label + ' cb error:', e); }
}
function dshSubCallAll(set, arg) {
  if (!set || !set.size) return;
  for (const entry of Array.from(set)) dshSubCall(entry, arg);
}
function dshEventDispatch(_e, msg) {
  if (!msg) return;
  if (msg.reqId) {
    const runs = dshRunSubs.get(msg.reqId);
    if (runs) {
      if (msg.type === 'done') dshRunSubs.delete(msg.reqId);
      dshSubCallAll(runs, msg);
    }
  }
  dshSubCallAll(dshTypeSubs.get(msg.type), msg.data || {});
  if (dshAnySubs.size) for (const entry of Array.from(dshAnySubs)) dshSubCall(entry, msg);
}
ipcRenderer.on('dsh:event', dshEventDispatch);

/* 首绘主题：主进程建主窗时用 additionalArguments 传 --mtnode-theme=<config.json 的 theme>， */
const bootThemeArg = process.argv.find((a) => a.startsWith('--mtnode-theme='));
/* 首绘 UI 缩放：主进程建主窗时用 additionalArguments 传 --mtnode-ui-scale=<0.5..2.5> */
const bootUiScaleArg = process.argv.find((a) => a.startsWith('--mtnode-ui-scale='));
const bootUiScale = (() => {
  const n = Number(bootUiScaleArg ? bootUiScaleArg.slice('--mtnode-ui-scale='.length) : 1);
  if (!Number.isFinite(n) || n <= 0) return 1;
  return Math.round(Math.min(2.5, Math.max(0.5, n)) * 100) / 100;
})();
try {
  if (webFrame && typeof webFrame.setZoomFactor === 'function') {
    webFrame.setZoomFactor(bootUiScale);
  }
} catch (_) {}
contextBridge.exposeInMainWorld('__MTNODE_BOOT_UI_SCALE__', bootUiScale);
contextBridge.exposeInMainWorld(
  '__MTNODE_BOOT_THEME__',
  bootThemeArg ? bootThemeArg.slice('--mtnode-theme='.length) : ''
);

contextBridge.exposeInMainWorld('api', {
  toFileUrl: (p) => pathToFileURL(p).href,
  getPathForFile: (f) => webUtils.getPathForFile(f),

  appVersion: () => ipcRenderer.invoke('app:version'),
  /* 「内录」原生 WASAPI 回环兜底（main/sysaudio-loopback.js）：数据块按 id 区分会话 */
  sysAudioStart: () => ipcRenderer.invoke('sysaudio:start'),
  sysAudioStop: () => ipcRenderer.invoke('sysaudio:stop'),
  onSysAudioData: (cb) => {
    const h = (_e, m) => { try { cb(m || {}); } catch (_) {} };
    ipcRenderer.on('sysaudio:data', h);
    return () => { try { ipcRenderer.removeListener('sysaudio:data', h); } catch (_) {} };
  },
  onSysAudioEnd: (cb) => {
    const h = (_e, m) => { try { cb(m || {}); } catch (_) {} };
    ipcRenderer.on('sysaudio:end', h);
    return () => { try { ipcRenderer.removeListener('sysaudio:end', h); } catch (_) {} };
  },
  uiGetScale: () => ipcRenderer.invoke('ui:getScale'),
  uiSetScale: (scale) => ipcRenderer.invoke('ui:setScale', scale),
  /* 提醒音的主进程发声通道（soundAlert → sound:alert → sound-alert.js）已整体移除： */
  /* ── MOSS-TTS-Nano 内置语音（状态栏那枚 TTS 开关）：见 moss-tts/main-moss-tts.js。
        后端随包、首次启用自动下载，所以这里只有「状态 / 启停 / 合成 / 音色」四类入口。 ── */
  mossTtsState: () => ipcRenderer.invoke('mosstts:getState'),
  mossTtsEnable: () => ipcRenderer.invoke('mosstts:enable'),
  mossTtsDisable: () => ipcRenderer.invoke('mosstts:disable'),
  mossTtsInstall: () => ipcRenderer.invoke('mosstts:install'),
  mossTtsSpeak: (payload) => ipcRenderer.invoke('mosstts:speak', payload || {}),
  mossTtsCancel: (reqId) => ipcRenderer.invoke('mosstts:cancel', reqId || ''),
  mossTtsSetVoice: (voice) => ipcRenderer.invoke('mosstts:setVoice', voice || {}),
  mossTtsSetProvider: (provider) => ipcRenderer.invoke('mosstts:setProvider', provider || 'auto'),
  mossTtsSetParams: (params) => ipcRenderer.invoke('mosstts:setParams', params || {}),
  mossTtsPickAudio: () => ipcRenderer.invoke('mosstts:pickAudio'),
  mossTtsListBreeze: () => ipcRenderer.invoke('mosstts:listBreeze'),
  mossTtsOpenRoot: () => ipcRenderer.invoke('mosstts:openRoot'),
  mossTtsLog: (n) => ipcRenderer.invoke('mosstts:log', n),
  mossTtsClearOut: () => ipcRenderer.invoke('mosstts:clearOut'),
  onMossTtsProgress: (cb) => {
    const h = (_e, d) => { try { cb(d); } catch (_) {} };
    ipcRenderer.on('mosstts:progress', h);
    return () => { try { ipcRenderer.removeListener('mosstts:progress', h); } catch (_) {} };
  },
  onMossTtsEvent: (cb) => {
    const h = (_e, d) => { try { cb(d); } catch (_) {} };
    ipcRenderer.on('mosstts:event', h);
    return () => { try { ipcRenderer.removeListener('mosstts:event', h); } catch (_) {} };
  },

  /* 官方 DeepSeek 还没配 API Key：主进程 checkProvider 撞到时报一次，渲染层弹
     图文引导窗（renderer/app-deepseek-onboard.js）。载荷只有 { reason }，不含 Key。 */
  onDsNeedKey: (cb) => {
    const h = (_e, d) => { try { cb(d || {}); } catch (_) {} };
    ipcRenderer.on('ds:needKey', h);
    return () => { try { ipcRenderer.removeListener('ds:needKey', h); } catch (_) {} };
  },
  soundWatch: (on) => ipcRenderer.invoke('sound:watch', !!on),
  powerSetHold: (key, on) => ipcRenderer.invoke('power:setHold', { key: String(key || ''), on: !!on }),
  deepseekDrawerState: (open) => ipcRenderer.invoke('deepseek:drawerState', !!open),
  onSoundTick: (cb) => {
    const h = () => { try { cb(); } catch (_) {} };
    ipcRenderer.on('sound:tick', h);
    return () => { try { ipcRenderer.removeListener('sound:tick', h); } catch (_) {} };
  },
  /* 常驻托盘 + 任务完成提醒（本次需求，主进程侧见 main-tray-notify.js）： */
  traySetRunning: (n) => ipcRenderer.invoke('tray:setRunning', Number(n) || 0),
  trayStatus: () => ipcRenderer.invoke('tray:status'),
  notifyShow: (payload) => ipcRenderer.invoke('notify:show', payload || {}),
  onNotifyClick: (cb) => {
    const h = (_e, jump) => { try { cb(jump || null); } catch (_) {} };
    ipcRenderer.on('notify:click', h);
    return () => { try { ipcRenderer.removeListener('notify:click', h); } catch (_) {} };
  },
  onTrayStopAll: (cb) => {
    const h = () => { try { cb(); } catch (_) {} };
    ipcRenderer.on('tray:stopAll', h);
    return () => { try { ipcRenderer.removeListener('tray:stopAll', h); } catch (_) {} };
  },
  crashStatus: () => ipcRenderer.invoke('crash:status'),
  crashExport: () => ipcRenderer.invoke('crash:export'),
  crashOpenLogs: () => ipcRenderer.invoke('crash:openLogs'),
  crashLogRenderer: (payload) => ipcRenderer.invoke('crash:logRenderer', payload || {}),

  /* ── 更新（与 updater.js 的 IPC 契约一一对应，多一条都是错档来源） */
  updateStatus: () => ipcRenderer.invoke('update:status'),
  updateCheck: (opts) => ipcRenderer.invoke('update:check', opts || {}),
  updateDownload: () => ipcRenderer.invoke('update:download'),
  updateInstall: () => ipcRenderer.invoke('update:install'),
  updateConfirmAndStart: () => ipcRenderer.invoke('update:confirmAndStart'),
  /* 进度条「暂不安装」：不取消任何东西、不排定任何安装（包与旁路都留着，退出也不装） */
  updateCancelAutoInstall: () => ipcRenderer.invoke('update:cancelAutoInstall'),
  /* 进度条上的「重启并更新」（已下载 / 已预装好的那一档）：拉起交换器 → 退出应用， */
  updateRestartToApply: () => ipcRenderer.invoke('update:restartToApply'),
  /* 设置最底部「手动更新」：同版本号也照装一次（极小更新 / 测试用；安装链与正常更新一致） */
  updateReinstallSame: () => ipcRenderer.invoke('update:reinstallSame'),
  /* 商店包「打开 Microsoft Store」：无参命令，深链与协议白名单都在主进程（updater.js 的 openStorePage） */
  updateOpenStore: () => ipcRenderer.invoke('update:openStore'),
  onUpdateEvent: (cb) => {
    const chans = [
      'update:available',
      'update:progress',
      'update:downloaded',
      /* 用户刚点了安装、向导 / 就地安装正在起（不是「等自动安装」，没有这样的排队） */
      'update:installing',
      'update:readyToRestart',
      'update:error',
      'update:status',
    ];
    const handler = (ev, data) => {
      try { cb(ev && ev.type ? ev : { channel: null }, data); } catch (_) {}
    };
    /* 分别监听；回调收到 {channel, data} */
    const wraps = {};
    for (const ch of chans) {
      wraps[ch] = (_e, data) => {
        try { cb(ch, data); } catch (e) { console.error('onUpdateEvent', e); }
      };
      ipcRenderer.on(ch, wraps[ch]);
    }
    return () => {
      for (const ch of chans) ipcRenderer.removeListener(ch, wraps[ch]);
    };
  },

  configLoad: () => ipcRenderer.invoke('config:load'),
  configSave: (c) => ipcRenderer.invoke('config:save', c),
  /* 输入补全总开关的跨窗广播（主进程 → 所有窗口，见 main.js 的 broadcastFimOn）：
     应用窗口里按 Ctrl+Tab / 在应用那边改了开关时，主窗这颗 #btnFim 的勾选态与呼吸灯
     要跟着变 —— 主窗只在"自己"按 Ctrl+Tab 时才知道，所以由主进程统一广播。 */
  onFimChanged: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const fn = (ev, d) => {
      try {
        cb(d || {});
      } catch {}
    };
    ipcRenderer.on('fim:changed', fn);
    return () => ipcRenderer.removeListener('fim:changed', fn);
  },
  /* 主窗自己的总开关写口（应用窗口走 preload-app 的 __mtnodeFimSetEnabled 那条） */
  fimSetEnabled: (on) => ipcRenderer.invoke('fim:setEnabled', on !== false),
  /* 输入补全的费用报告（真源在主进程，见 main.js 的 fimUsageTrack 文件头）： */
  fimReport: () => ipcRenderer.invoke('fim:report'),
  fimClear: () => ipcRenderer.invoke('fim:clear'),
  onFimUsage: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const fn = (ev, d) => {
      try {
        cb(d || {});
      } catch {}
    };
    ipcRenderer.on('fim:usage:changed', fn);
    return () => ipcRenderer.removeListener('fim:usage:changed', fn);
  },

  /* 会话转写（agentSessions）从 config.json 拆到 agent-sessions/ 之后的读写口： */
  sessionLoad: () => ipcRenderer.invoke('session:load'),
  sessionSave: (payload) => ipcRenderer.invoke('session:save', payload),
  sessionBody: (ids) => ipcRenderer.invoke('session:body', ids),
  sessionPatch: (payload) => ipcRenderer.invoke('session:patch', payload || {}),
  /* 会话局部批注（批注卡 / 发送栏胶囊的数据源）：按会话 id 整表读写一份小 JSON， */
  sessionAnnosLoad: (id) => ipcRenderer.invoke('sessionAnnos:load', String(id || '')),
  sessionAnnosSave: (payload) => ipcRenderer.invoke('sessionAnnos:save', payload || {}),
  sessionAnnosRemove: (id) => ipcRenderer.invoke('sessionAnnos:remove', String(id || '')),

  wfList: () => ipcRenderer.invoke('workflow:list'),
  wfLoad: (id) => ipcRenderer.invoke('workflow:load', id),
  wfSave: (id, data) => ipcRenderer.invoke('workflow:save', { id, data }),
  /* 画布文档服务（开关 canvases.docService = off|read|write）：读侧 = 快照 / 状态 / 列表 / */
  canvasDocGet: (id, opts) => ipcRenderer.invoke('canvasdoc:get', { id, opts: opts || {} }),
  canvasDocStatus: () => ipcRenderer.invoke('canvasdoc:status'),
  canvasDocList: () => ipcRenderer.invoke('canvasdoc:list'),
  canvasDocInvalidate: (id) => ipcRenderer.invoke('canvasdoc:invalidate', { id }),
  canvasDocEdit: (id, params, opts) =>
    ipcRenderer.invoke('canvasdoc:edit', {
      id,
      params: params || {},
      runKey: String((opts && opts.runKey) || ''),
      snap: Number((opts && opts.snap) || 0) || 0,
    }),
  /* 画布录制账本（take）：只上送「记什么」（doc / cam / ui / pointer 四种条目 + 起手元数据），
     怎么合、帧号怎么算、写到哪儿全在主进程（take:append 与 canvas-doc/canvas-take.js）。
     默认不录：渲染层 window.CanvasTake.start() 才打开，没录时这条桥一次都不会被调用。 */
  takeAppend: (arg) => ipcRenderer.invoke('take:append', arg || {}),
  /* 用系统默认浏览器打开一条 take 的播放页（take:append 收尾时生成的自包含 html）。
     这里只把路径原样交给主进程：目录 / 后缀的校验在 take:openHtml 那一侧做。 */
  takeOpenHtml: (p) => ipcRenderer.invoke('take:openHtml', p),
  /* 删除画布：兼容旧调用（传 id 字符串）；新调用传 { id, expectId, expectName }，
     要连画布的项目文件夹（workspace）一起删再加 { deleteWorkspace:true, expectWorkspace }。
     由主进程双重校验后移入回收站（软删 / 文件夹进系统回收站），失败返回 { ok:false, code, error }。 */
  wfDelete: (idOrOpts, maybeOpts) => {
    const isPlainId = typeof idOrOpts === 'string' || typeof idOrOpts === 'number';
    const payload = isPlainId
      ? (maybeOpts ? Object.assign({}, maybeOpts, { id: String(idOrOpts) }) : String(idOrOpts))
      : idOrOpts;
    return ipcRenderer.invoke('workflow:delete', payload);
  },
  wfBackupStatus: () => ipcRenderer.invoke('workflow:backupStatus'),
  wfBackupOpen: () => ipcRenderer.invoke('workflow:backupOpen'),

  /* native=true：原样复制（不改尺寸 / 不重编码）—— 泛用「文件节点」载入图像时用它保留原图尺寸 */
  assetCopy: (srcPath, wfId, name, native) => ipcRenderer.invoke('asset:copy', { srcPath, wfId, name, native: !!native }),
  /* native=true：base64 字节原样落盘（剪贴板截图 / 位图原样保存，上限放宽到 64MB） */
  assetWriteBase64: (wfId, name, base64, ext, native) => ipcRenderer.invoke('asset:writeBase64', { wfId, name, base64, ext, native: !!native }),
  assetReadDataUrl: (p) => ipcRenderer.invoke('asset:readDataUrl', p),
  assetMeta: (p) => ipcRenderer.invoke('asset:meta', p),
  /* 删工作流资产目录里的图像：只删 <数据目录>/assets/<wfId>/ 下的直属图像文件（主进程按目录白名单
     校验，目录外的路径一律 skipped）。入参 = 绝对路径数组，返回 { ok, removed, skipped, failed }。 */
  assetDeleteImages: (paths) => ipcRenderer.invoke('asset:deleteImages', { paths: paths || [] }),
  /* 删输入框 / 草稿框内嵌图（本功能自己落的临时图）：只删 .mtnode-input / chat-input /
     devnode-input 目录下 paste-<时间戳>.<ext> 那一类（主进程双白名单校验，不合规一律 skipped）。 */
  chatInputDeleteImages: (paths) => ipcRenderer.invoke('chat-input:deleteImages', { paths: paths || [] }),

  fileReadText: (p) => ipcRenderer.invoke('file:readText', p),
  docsChangelog: () => ipcRenderer.invoke('docs:changelog'),
  fileWriteText: (p, c) => ipcRenderer.invoke('file:writeText', { path: p, content: c }),
  fileWriteBytes: (p, data) => ipcRenderer.invoke('file:writeBytes', { path: p, data }),
  captureRect: (rect) => ipcRenderer.invoke('view:captureRect', rect),
  /* 桌面 / 窗口截图（main.js desktop-capture.js）：拍的不是本窗口，而是别的屏幕 / 别的窗口。
     desktopList 只读列举（屏幕 / 窗口，用来挑目标），desktopShot 拍一张并回落盘路径。
     函数节点里的 mtnode.screenShot 走主进程直连，不经这里。 */
  desktopList: (what) => ipcRenderer.invoke('desktop:list', { what: what || 'screens' }),
  desktopShot: (params) => ipcRenderer.invoke('desktop:shot', params || {}),
  /* 截屏标注工具的 Agent 入口（main.js 的 shot:agent → screenshot-overlay.js 的 request）：
     先弹询问窗，用户点头才冻结鼠标那块屏；回来是 { ok, path, markdown, notes, width, height }，
     或 { ok:false, canceled:true }（用户按 Esc / 选「暂不」）。见 renderer/app-shot.js。 */
  shotAgent: (payload) => ipcRenderer.invoke('shot:agent', payload || {}),
  /* 全局快捷键现在注册上了没（{ ok, accel, error }）：被别的程序占用时主进程只记日志、
     不弹窗，界面靠这条自己写一行「这颗键没生效，用按钮照样能截」。 */
  shotStatus: () => ipcRenderer.invoke('shot:status'),
  fileCopyAssetTo: (a, d) => ipcRenderer.invoke('file:copyAssetTo', { assetPath: a, destPath: d }),
  fileExists: (p) => ipcRenderer.invoke('file:exists', p),
  fileIsDir: (p) => ipcRenderer.invoke('file:isDir', p),
  /* 建文件夹（画布工作目录填了不存在的路径 → 用户确认新建时用）：已存在且是目录 = 成功，
     同名文件 = 失败（不覆盖），recursive 一次补齐整条路径 */
  fileMkdir: (p) => ipcRenderer.invoke('file:mkdir', p),
  fileStat: (p) => ipcRenderer.invoke('file:stat', p),
  /* 媒体元信息（画布读取的媒体清册用）：传一批绝对路径，回每个的 */
  mediaMeta: (paths) => ipcRenderer.invoke('media:meta', paths || []),
  /* 音频字节（波形预览器取峰值用，见 renderer/app-audioview.js）：只读，超上限只回体积 */
  fileReadAudio: (p, maxBytes) => ipcRenderer.invoke('file:readAudio', p, maxBytes),
  fileReadImagePrompt: (p) => ipcRenderer.invoke('file:readImagePrompt', p),
  /* 音频字节（转写用，见 renderer/app-speech.js）：与 fileReadAudio 同源，但上限更宽
     （长录音要整段解码成 16k 单声道再切片），仍只读、不落盘 */
  fileReadAudioBytes: (p, maxBytes) => ipcRenderer.invoke('file:readAudioBytes', p, maxBytes),
  fileListDir: (p) => ipcRenderer.invoke('file:listDir', p),
  /* PDF 解析（见 main.js pdf:probe / pdf:parse / pdf:render，内核 pdf-read.js = pdf.js）： */
  filePdfInfo: (arg) => ipcRenderer.invoke('pdf:probe', arg),
  fileParsePdf: (arg) => ipcRenderer.invoke('pdf:parse', arg),
  fileRenderPdfPages: (arg) => ipcRenderer.invoke('pdf:render', arg),
  /* 文本 → PDF（见 main.js pdf:writeText / pdf-write.js）：Markdown 渲染 + 公式排版 +
     分页打印，落盘到 outPath；入参见 pdf-write.js writeTextPdf */
  fileWritePdf: (arg) => ipcRenderer.invoke('pdf:writeText', arg),
  /* ── 官方 Files API 上传（见 files-upload.js 文件头，IPC 在 main.js 的 files:*） */
  filesPlan: (payload) => ipcRenderer.invoke('files:plan', payload || {}),
  filesUpload: (payload) => ipcRenderer.invoke('files:upload', payload || {}),
  filesSessionFiles: (sessionId) => ipcRenderer.invoke('files:sessionFiles', sessionId || ''),
  /* 左侧边栏「文件」页：一层列举 + 重命名 / 复制 / 移动 / 删除（删除走系统回收站） */
  fileReadDir: (p) => ipcRenderer.invoke('file:readDir', p),
  fileRename: (p, name) => ipcRenderer.invoke('file:rename', { path: p, name }),
  fileCopy: (src, dest) => ipcRenderer.invoke('file:copy', { src, dest }),
  fileMove: (src, dest) => ipcRenderer.invoke('file:move', { src, dest }),
  fileTrash: (p) => ipcRenderer.invoke('file:trash', p),
  /* 系统剪贴板 ↔ 文件列表（Windows CF_HDROP）：文件页与资源管理器双向复制 / 剪切 / 粘贴。
     读回 { ok, effect:'copy'|'cut', paths:[{path,name,isDir,size}] }，写 { paths, mode }。
     实现在 main.js，读写都走 PowerShell（Electron clipboard 拿不到完整文件列表）。 */
  fsClipReadFiles: () => ipcRenderer.invoke('fsclip:readFiles'),
  fsClipWriteFiles: (paths, mode) => ipcRenderer.invoke('fsclip:writeFiles', { paths, mode }),
  dbCompile: (dir, records) => ipcRenderer.invoke('db:compile', { dir, records }),
  dbList: (dir) => ipcRenderer.invoke('db:list', { dir }),
  dbQuery: (dir, q, limit) => ipcRenderer.invoke('db:query', { dir, q, limit }),
  dbGet: (dir, id) => ipcRenderer.invoke('db:get', { dir, id }),
  dbWrite: (dir, records) => ipcRenderer.invoke('db:write', { dir, records }),
  dbDelete: (dir, ids) => ipcRenderer.invoke('db:delete', { dir, ids }),
  dbCalc: (expr) => ipcRenderer.invoke('db:calc', { expr }),
  dbLog: (dir, entry) => ipcRenderer.invoke('db:log', { dir, entry }),
  /* 存储占用与清理（设置 · 存储占用与清理）：分类统计 + 按类清理（见 storage-clean.js） */
  storageScan: (opts) => ipcRenderer.invoke('storage:scan', opts || {}),
  storageClean: (opts) => ipcRenderer.invoke('storage:clean', opts || {}),
  /* 工作目录临时文件（.mtnode / .mtnode-input / recordings）的统计与清理：
     只统计与回收站删除，绝不按传入路径直删（白名单在主进程 workspace-temp.js 里）。 */
  wsTempScan: (opts) => ipcRenderer.invoke('wsTemp:scan', opts || {}),
  wsTempClean: (opts) => ipcRenderer.invoke('wsTemp:clean', opts || {}),
  netListen: (o) => ipcRenderer.invoke('net:listen', o),
  netUnlisten: (o) => ipcRenderer.invoke('net:unlisten', o),
  netSend: (o) => ipcRenderer.invoke('net:send', o),
  netOpenDebug: (o) => ipcRenderer.invoke('net:open-debug', o),
  onNetMessage: (cb) => {
    const handler = (_e, data) => {
      try {
        cb(data);
      } catch (_) {}
    };
    ipcRenderer.on('net:message', handler);
    return () => ipcRenderer.removeListener('net:message', handler);
  },
  fileSaveDialog: (o) => ipcRenderer.invoke('file:saveDialog', o),
  saveTextFile: (o) => ipcRenderer.invoke('file:saveText', o),
  fileOpenDialog: (o) => ipcRenderer.invoke('file:openDialog', o),
  pathIsAbsolute: (p) => path.isAbsolute(String(p || '')),
  pathJoin: (...parts) => path.join(...parts.map((x) => String(x == null ? '' : x))),
  pathRelative: (from, to) => path.relative(String(from || ''), String(to || '')),
  shellShowItem: (p) => ipcRenderer.invoke('shell:showItem', p),
  shellOpenPath: (p) => ipcRenderer.invoke('shell:openPath', p),
  shellOpenPathDetached: (p) => ipcRenderer.invoke('shell:openPathDetached', p),
  /* 隐藏进程宿主（函数节点运行期）：起隐藏外部进程并按 runId 记账 / 回收 */
  procRun: (o) => ipcRenderer.invoke('proc:run', o || {}),
  procSpawn: (o) => ipcRenderer.invoke('proc:spawn', o || {}),
  procKillRun: (runId) => ipcRenderer.invoke('proc:killRun', runId),
  /* 函数节点运行时：代码在主进程的独立线程里跑（见 fn-runtime.js），
     一次运行 = 一个 runId；停止即终止线程并回收它拉起的外部进程。
     事件帧（log / progress / end）经 onFnEvent 回传。 */
  fnRun: (o) => ipcRenderer.invoke('fn:run', o || {}),
  fnCancel: (runId) => ipcRenderer.invoke('fn:cancel', { runId }),
  fnActive: () => ipcRenderer.invoke('fn:active'),
  /* 图像后端清单（函数节点头部「图像后端」按钮列候选）：云端图像服务商，
     每项 { id, label, providerName, local, refImages, maxRefImages, strength }。
     与应用窗口 appHost.hostImageModels 同一份清单（apps-store.js 的 imageBackendsForUi）。 */
  imageBackends: () => ipcRenderer.invoke('image:backends'),
  onFnEvent: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('fn:event', handler);
    return () => ipcRenderer.removeListener('fn:event', handler);
  },
  openInAppDialog: (opts) => ipcRenderer.invoke('shell:openInAppDialog', opts || {}),
  /* 演讲者第二屏：主窗的 window.open 被拒，第二屏必须由主进程开窗
     （见 slides-export.js 与 main.js 的 research:slidesPresenter*）。 */
  slidesPresenter: (html) => ipcRenderer.invoke('research:slidesPresenter', { html: String(html || '') }),
  slidesPresenterPush: (id, state) =>
    ipcRenderer.invoke('research:slidesPresenterPush', { id: String(id || ''), state: state || null }),
  slidesPresenterClose: (id) =>
    ipcRenderer.invoke('research:slidesPresenterClose', { id: String(id || '') }),
  /* 研究演示「导出视频」：把生成器算好的 Remotion 源码树 + props + 输出路径交给宿主渲染 */
  researchSlidesVideo: (o) => ipcRenderer.invoke('research:slidesVideo', o || {}),
  researchSlidesVideoCancel: (jobId) => ipcRenderer.invoke('research:slidesVideoCancel', String(jobId || '')),
  onResearchSlidesVideoProgress: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('research:slidesVideoProgress', handler);
    return () => ipcRenderer.removeListener('research:slidesVideoProgress', handler);
  },
  onYamlViewerOpen: (cb) => {
    const handler = (_e, data) => {
      try {
        cb(data);
      } catch (_) {}
    };
    ipcRenderer.on('yaml-viewer:open', handler);
    return () => ipcRenderer.removeListener('yaml-viewer:open', handler);
  },
  onMdViewerOpen: (cb) => {
    const handler = (_e, data) => {
      try {
        cb(data);
      } catch (_) {}
    };
    ipcRenderer.on('md-viewer:open', handler);
    return () => ipcRenderer.removeListener('md-viewer:open', handler);
  },
  mtnodesExport: (wf) => ipcRenderer.invoke('mtnodes:export', wf),
  mtnodesImport: () => ipcRenderer.invoke('mtnodes:import'),
  mtnodesExportBase64: (wf) => ipcRenderer.invoke('mtnodes:exportBase64', wf),
  mtnodesImportBase64: (base64) => ipcRenderer.invoke('mtnodes:importBase64', base64),
  mtnodesPeekBase64: (base64) => ipcRenderer.invoke('mtnodes:peekBase64', base64),
  mtnodesStripWorkspaceBase64: (base64) => ipcRenderer.invoke('mtnodes:stripWorkspaceBase64', base64),
  clipboardWriteText: (text) => ipcRenderer.invoke('clipboard:writeText', text),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),
  storageOpen: () => ipcRenderer.invoke('storage:open'),
  dataGetRoot: () => ipcRenderer.invoke('data:getRoot'),
  /* 应用目录（app.getAppPath() / exe 目录）：事实库路径守卫用，库绝不允许落在应用目录内 */
  appDirs: () => ipcRenderer.invoke('app:dirs'),
  /* 只读：当前有哪些用户数据落在应用文件夹内（顶栏红色警示；与启动体检同口径，不弹窗不写日志） */
  appDataAudit: () => ipcRenderer.invoke('app:dataAudit'),
  dataSetRoot: (opts) => ipcRenderer.invoke('data:setRoot', opts || {}),
  dataOpenRoot: () => ipcRenderer.invoke('data:openRoot'),
  appRelaunch: () => ipcRenderer.invoke('app:relaunch'),
  /* 状态栏「重新编译并重启」（仅打包版 + 账号 ms2308）：
     selfRebuildInfo 只读探测（脚本在不在、是不是打包版、日志目录）；
     selfRebuild 拉起脱离进程的控制台窗去编译，随后应用自己退出并重启。 */
  selfRebuildInfo: () => ipcRenderer.invoke('app:selfRebuildInfo'),
  selfRebuild: () => ipcRenderer.invoke('app:selfRebuild'),
  clipboardReadText: () => ipcRenderer.invoke('clipboard:readText'),
  /* 事实库插图：剪贴板/截图取图 + 复制进 assets 目录 + 删无引用图片（主进程校验目录白名单） */
  clipboardReadImage: () => ipcRenderer.invoke('clipboard:readImage'),
  /* 画布 Ctrl+V 的取材口：一次读完剪贴板里的图像两态 ——
     files:[{path,name,size}]（被复制的图片文件）与 bitmap:{base64,bytes,width,height}
     （位图截图，只有内存 PNG、本调用绝不落盘）；两态都没有 = 剪贴板里没有图像。 */
  clipboardReadImages: () => ipcRenderer.invoke('clipboard:readImages'),
  factSaveImage: (opts) => ipcRenderer.invoke('fact:saveImage', opts || {}),
  factDeleteImages: (paths) => ipcRenderer.invoke('fact:deleteImages', { paths: paths || [] }),
  /* 事实库单篇文档的重命名：入参 opts = { file, name? }（file = 该文档 <doc>.md 绝对路径）。
     主进程校验路径，只动这一篇的 md + sidecar；库内其它文档与共享 assets/ 不受影响。 */
  factRenameLibrary: (opts) => ipcRenderer.invoke('fact:renameLibrary', opts || {}),
  /* 事实库删除（**进系统回收站**，不物理删除）：opts = { file }（单篇 <doc>.md）或 { dir }（整个「团队事实库」目录）。
     单篇只搬这一篇的 md + sidecar；删掉库内最后一篇时整库目录（含共享 assets/）一起进回收站。 */
  factRemoveLibrary: (opts) => ipcRenderer.invoke('fact:removeLibrary', opts || {}),
  /* 整库搬迁（历史错位修复）：opts = { from, to }（两边都是「团队事实库」目录的绝对路径）。
     主进程把 from 整个搬到 to（rename / 跨卷 copy + 校验），用于把误建在应用文件夹里的库迁回画布文件夹。 */
  factRelocateLibrary: (opts) => ipcRenderer.invoke('fact:relocateLibrary', opts || {}),
  netFetch: (url) => ipcRenderer.invoke('net:fetch', url),
  storeRequest: (opts) => ipcRenderer.invoke('store:request', opts),
  storePickMtNodes: () => ipcRenderer.invoke('store:pickMtNodes'),
  storePickSkillMd: () => ipcRenderer.invoke('store:pickSkillMd'),
  storePickSkillFiles: () => ipcRenderer.invoke('store:pickSkillFiles'),
  storePickPreview: () => ipcRenderer.invoke('store:pickPreview'),
  storeCacheGet: (id) => ipcRenderer.invoke('store:cacheGet', id),
  storeCachePut: (opts) => ipcRenderer.invoke('store:cachePut', opts),
  storeCacheDelete: (id) => ipcRenderer.invoke('store:cacheDelete', id),
  storeCacheHas: (id) => ipcRenderer.invoke('store:cacheHas', id),
  /* 云端图片内容指纹索引（上架省流量）：主进程按云端主机分桶存一份见过的 sha256，
     客户端上架窗开窗时读它、上传成功后写它 —— 命中就只发 { sha } 引用、不推字节。 */
  storeHost: () => ipcRenderer.invoke('store:host'),
  storeImgFpLoad: (opts) => ipcRenderer.invoke('store:imgFpLoad', opts || {}),
  storeImgFpPut: (opts) => ipcRenderer.invoke('store:imgFpPut', opts || {}),
  /* 上架截图的**本机缓存**（本轮需求：截图本地保存，下次更新自动带上）： */
  storeShotsPut: (opts) => ipcRenderer.invoke('store:shotsPut', opts || {}),
  storeShotsList: (opts) => ipcRenderer.invoke('store:shotsList', opts || {}),
  storeShotsClear: (opts) => ipcRenderer.invoke('store:shotsClear', opts || {}),
  /* 账户与登录：token 由主进程 auth-store 持有，渲染层只拿账号摘要（不暴露任意 URL 请求） */
  authState: () => ipcRenderer.invoke('auth:state'),
  authLoginPassword: (opts) => ipcRenderer.invoke('auth:loginPassword', opts || {}),
  authChangePassword: (opts) => ipcRenderer.invoke('auth:changePassword', opts || {}),
  authSmsSend: (opts) => ipcRenderer.invoke('auth:smsSend', opts || {}),
  authSmsLogin: (opts) => ipcRenderer.invoke('auth:smsLogin', opts || {}),
  authWechatStart: (opts) => ipcRenderer.invoke('auth:wechatStart', opts || {}),
  authWechatPoll: (opts) => ipcRenderer.invoke('auth:wechatPoll', opts || {}),
  authWechatLocal: () => ipcRenderer.invoke('auth:wechatLocal'),
  authWechatLaunch: () => ipcRenderer.invoke('auth:wechatLaunch'),
  authMe: () => ipcRenderer.invoke('auth:me'),
  /* 微信 / QQ 通道（footer 那颗「IM 播报」，主进程 im-bridge.js）：面板只拿状态与审计，
     凭据（AppSecret / iLink token）永远留在主进程，绝不回传渲染层。 */
  imStatus: () => ipcRenderer.invoke('im:status'),
  imConfig: (patch) => ipcRenderer.invoke('im:config', patch || {}),
  imWhitelistAdd: (channel, id) => ipcRenderer.invoke('im:whitelistAdd', { channel, id }),
  imAudit: () => ipcRenderer.invoke('im:audit'),
  imAuditClear: () => ipcRenderer.invoke('im:auditClear'),
  imQrStart: () => ipcRenderer.invoke('im:qrStart'),
  imQrPoll: (id) => ipcRenderer.invoke('im:qrPoll', id),
  imPush: (payload) => ipcRenderer.invoke('im:push', payload || {}),
  /* 模型自检的回执：主进程把手机发来的指令转过来（im:guard），这里判完把结论送回去 */
  imGuardResult: (payload) => ipcRenderer.invoke('im:guardResult', payload || {}),
  /* 入站指令：主进程把手机发来的话转给渲染层的固定 IM 会话（im:incoming），
     那一轮跑完后用 imAnswer 把结论交回去 —— 超时 / 无人接由主进程兜底，这里不做判断。
     id 是这一轮的唯一凭据，渲染层必须原样带回来。 */
  onImIncoming: (cb) => {
    const handler = (_e, payload) => {
      try { cb(payload); } catch (_) {}
    };
    ipcRenderer.on('im:incoming', handler);
    return () => ipcRenderer.removeListener('im:incoming', handler);
  },
  imAnswer: (payload) => ipcRenderer.invoke('im:answer', payload || {}),
  /* 长任务进度回执（只在慢任务 / 派发桌面会话超时阈值后触发，轻聊不发） */
  imProgress: (payload) => ipcRenderer.invoke('im:progress', payload || {}),
  /* 一站式获取凭据（面板那颗「一键获取」）：起一轮引导 / 采纳会话末条里的值 / 真校验 / 撤销。
     值只往主进程递一次，主进程只回脱敏结论（appIdMasked、hasSecret），明文不出主进程。 */
  imGuideState: () => ipcRenderer.invoke('im:guideState'),
  imGuideBegin: (payload) => ipcRenderer.invoke('im:guideBegin', payload || {}),
  imGuideAdopt: (payload) => ipcRenderer.invoke('im:guideAdopt', payload || {}),
  imGuideProbe: (channel) => ipcRenderer.invoke('im:guideProbe', { channel }),
  imGuideCancel: () => ipcRenderer.invoke('im:guideCancel'),
  /* 手机 IM 头像图（主进程 im-avatar.js）：把应用图标做成圆形裁切安全的 512×512 PNG，
     回本机绝对路径 + 尺寸；面板只把路径交出去 / 展示，自己不拼图、不写盘。 */
  imAvatar: () => ipcRenderer.invoke('im:avatar'),
  onImGuard: (cb) => {
    const handler = (_e, payload) => {
      try { cb(payload); } catch (_) {}
    };
    ipcRenderer.on('im:guard', handler);
    return () => ipcRenderer.removeListener('im:guard', handler);
  },
  onImStatus: (cb) => {
    const handler = (_e, st) => {
      try { cb(st); } catch (_) {}
    };
    ipcRenderer.on('im:status', handler);
    return () => ipcRenderer.removeListener('im:status', handler);
  },
  onImAudit: (cb) => {
    const handler = (_e, row) => {
      try { cb(row); } catch (_) {}
    };
    ipcRenderer.on('im:audit', handler);
    return () => ipcRenderer.removeListener('im:audit', handler);
  },
  authSetNickname: (opts) => ipcRenderer.invoke('auth:setNickname', opts || {}),
  authBind: (opts) => ipcRenderer.invoke('auth:bind', opts || {}),
  authUnbind: (opts) => ipcRenderer.invoke('auth:unbind', opts || {}),
  authLogout: () => ipcRenderer.invoke('auth:logout'),
  /* MTNode 中转服务（账号托管）：主进程带着账号 token 拉 /api/relay/me，回快照 + 凭据。
     地址由服务端下发；中转 Key 由主进程落进本机 config.json 那张卡（设置卡上直接显示全文，
     可复制给 Codex 等 OpenAI 兼容客户端，桌宠读同一份配置）。 */
  relayMe: () => ipcRenderer.invoke('relay:me'),
  /* 中转凭据现状（**含明文 Key** —— 卡上要显示完整值并给复制按钮，见 docs/relay-admin.md）：
     key / keyLength / fromConfig / fromRelayKey / expiresAt / renewDue / rotate（当日换票余量）。
     没票时 key 为空串，卡片据此提示「先登录 / 点刷新中转清单」，绝不显示占位串。 */
  relayKeyInfo: () => ipcRenderer.invoke('relay:keyInfo'),
  /* 手动更换中转 Key：POST /api/relay/me { rotate: true }（服务端按账号自然日限 5 次，
     超限回 429），换到的票照旧落本机凭据档 + config.json。 */
  relayRotateKey: () => ipcRenderer.invoke('relay:rotateKey'),
  onAuthChanged: (cb) => {
    const handler = (_e, state) => {
      try { cb(state); } catch (_) {}
    };
    ipcRenderer.on('auth:changed', handler);
    return () => ipcRenderer.removeListener('auth:changed', handler);
  },
  forumOpen: () => ipcRenderer.invoke('forum:open'),
  /* ── 插件安装窗（主进程 plugins/main-install.js）：安装一律在这只窗里逐步骤跑 */
  mtnodeInstallOpen: (payload) => ipcRenderer.invoke('mtnodeInstall:open', payload || {}),
  mtnodeInstallClose: (id) => ipcRenderer.invoke('mtnodeInstall:close', { id: id || '' }),
  mtnodeInstallCancel: (id) => ipcRenderer.invoke('mtnodeInstall:cancel', { id: id || '' }),
  mtnodeInstallFix: (id) => ipcRenderer.invoke('mtnodeInstall:fix', { id: id || '' }),
  mtnodeInstallState: (id) => ipcRenderer.invoke('mtnodeInstall:state', { id: id || '' }),
  /* 安装窗里跑完一次安装（成功 / 失败 / 取消）→ 主窗口重画插件卡片 + 刷新画布插件缓存。
     卡片上不再有安装进度条，这是主窗口唯一能知道「装完了」的通道。 */
  onMtnodeInstallFinished: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('mtnodeInstall:finished', handler);
    return () => ipcRenderer.removeListener('mtnodeInstall:finished', handler);
  },
  onMtnodeInstallSession: (cb) => {
    const handler = (_e, payload) => cb(payload);
    ipcRenderer.on('mtnodeInstall:session', handler);
    return () => ipcRenderer.removeListener('mtnodeInstall:session', handler);
  },
  onMtnodeInstallOpenConsole: (cb) => {
    const handler = (_e, payload) => cb(payload);
    ipcRenderer.on('mtnodeInstall:openConsole', handler);
    return () => ipcRenderer.removeListener('mtnodeInstall:openConsole', handler);
  },
  onComfyWorkflowDepsAgent: (cb) => {
    const handler = (_e, payload) => {
      try { cb(payload); } catch (_) {}
    };
    ipcRenderer.on('comfy:workflowDepsAgent', handler);
    return () => ipcRenderer.removeListener('comfy:workflowDepsAgent', handler);
  },
  /* 安装后自检（本轮需求）：卡片封面左上角的勾角标 = 该插件最近一次自检通过。
     一份快照回全部生成类插件的结论（{ checks: { id: { passed, result, running } } }），
     卡片重画时一次问齐，不必一卡一次。结果落 <数据目录>/plugin-selfcheck/。 */
  pluginSelfcheckSummary: () => ipcRenderer.invoke('plugin-selfcheck:summary'),
  /* 自检结论变了（跑完 / 清理）：卡片封面左上角的勾据此重画 */
  onPluginSelfcheckChanged: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('plugin-selfcheck:changed', handler);
    return () => ipcRenderer.removeListener('plugin-selfcheck:changed', handler);
  },
  /* 产出物缓存（插件详情浮层里的「清理产出物」）：长期使用后插件安装目录里的 output / */
  pluginCacheScan: (id) => ipcRenderer.invoke('pluginCache:scan', { id: id || '' }),
  pluginCacheClean: (id, opts) => ipcRenderer.invoke('pluginCache:clean', Object.assign({}, opts || {}, { id: id || '' })),
  appPluginsCatalog: () => ipcRenderer.invoke('appPlugins:catalog'),
  /* 显存门槛现状（插件对话框「显示不支持的插件」开关 + 卡片「本机显存可能不足」标注）：
     目录本身已经把不支持的插件滤掉了，这一份**不滤**，供用户手动翻出来看。
     口径与名单的唯一真源在 plugins/vram-gate.js。 */
  appPluginsVramState: (opts) => ipcRenderer.invoke('appPlugins:vramState', opts),
  appPluginsIcon: (name) => ipcRenderer.invoke('appPlugins:icon', name),
  appPluginsInstall: (id) => ipcRenderer.invoke('appPlugins:install', id),
  /* 窗口插件的下载中断（安装窗走主进程的兜底取消口；这条给控制台 / 卡片直接调） */
  appPluginsCancelInstall: (id) => ipcRenderer.invoke('appPlugins:cancelInstall', id),
  appPluginsUninstall: (id) => ipcRenderer.invoke('appPlugins:uninstall', id),
  appPluginsOpen: (id) => ipcRenderer.invoke('appPlugins:open', id),
  appPluginsClose: (id) => ipcRenderer.invoke('appPlugins:closeById', id),
  appPluginsIsOpen: (id) => ipcRenderer.invoke('appPlugins:isOpen', id),
  /* ── 插件根目录（本轮需求：插件界面一个总的根目录 + 第一次打开时提示设置） */
  appPluginsRootStatus: () => ipcRenderer.invoke('appPlugins:rootStatus'),
  appPluginsRootSet: (dir) => ipcRenderer.invoke('appPlugins:rootSet', dir),
  appPluginsRootPick: () => ipcRenderer.invoke('appPlugins:rootPick'),
  appPluginsRootOpen: () => ipcRenderer.invoke('appPlugins:rootOpen'),
  appPluginsInstallDirOf: (id) => ipcRenderer.invoke('appPlugins:installDirOfPlugin', id),
  appPluginsPluginInstallDir: (payload) => ipcRenderer.invoke('appPlugins:pluginInstallDir', payload || {}),
  /* 详情面板「打开目录」：只服务插件安装目录这一件事（绝对路径 + 拒收盘符根） */
  appPluginsOpenPath: (dir) => ipcRenderer.invoke('appPlugins:openPath', dir),
  /* ── 重后端注册中心（主进程 main-backend-registry.js，数据层 backend-registry-store.js） */
  backendRegistryList: () => ipcRenderer.invoke('backendRegistry:list'),
  /* 装「应用自带的本地后端」（<appDir>/backend/backend.json）：铺盘 → 登记 → 起服务。
     应用页没有 exec 与注册表写权，首次打开应用那条安装链经 appHost.tools.install 走到这里。 */
  backendRegistryInstall: (payload) => ipcRenderer.invoke('backendRegistry:install', payload || {}),
  backendRegistryUpsert: (payload) => ipcRenderer.invoke('backendRegistry:upsert', payload || {}),
  backendRegistryRemove: (payload) => ipcRenderer.invoke('backendRegistry:remove', payload || {}),
  backendRegistryStart: (id) => ipcRenderer.invoke('backendRegistry:start', { id }),
  backendRegistryStop: (id) => ipcRenderer.invoke('backendRegistry:stop', { id }),
  backendRegistryProbe: (id) => ipcRenderer.invoke('backendRegistry:probe', { id }),
  backendRegistryCall: (payload) => ipcRenderer.invoke('backendRegistry:call', payload || {}),
  backendRegistryLog: (payload) => ipcRenderer.invoke('backendRegistry:log', payload || {}),
  backendRegistryAudit: (payload) => ipcRenderer.invoke('backendRegistry:audit', payload || {}),
  backendRegistryPickDir: () => ipcRenderer.invoke('backendRegistry:pickDir'),
  backendRegistryOpenDir: (id) => ipcRenderer.invoke('backendRegistry:openDir', { id }),
  backendRegistryAdmin: (payload) => ipcRenderer.invoke('backendRegistry:admin', payload || {}),
  /* 项目 manifest（<工程根>/manifest.json · 缺口文档 P0-2 / G2+G3）：
     op({root, action, params}) —— 资产登记 / 版本 / 依赖图 / stale 计划 / 校验；
     root 由渲染层按「显式 root > 画布工作目录」定好，主进程不猜路径。 */
  manifestOp: (payload) => ipcRenderer.invoke('manifest:op', payload || {}),
  /* 质检节点（qa_text / qa_image / qa_video / qa_audio / qa_file）· 本机媒体活（main-qa-media.js）： */
  qaProbe: (payload) => ipcRenderer.invoke('qa:probe', payload || {}),
  qaFrames: (payload) => ipcRenderer.invoke('qa:frames', payload || {}),
  qaFrameTimes: (payload) => ipcRenderer.invoke('qa:frametimes', payload || {}),
  qaWriteReport: (payload) => ipcRenderer.invoke('qa:report', payload || {}),
  qaTemplates: (payload) => ipcRenderer.invoke('qa:templates', payload || {}),
  qaTemplateSave: (payload) => ipcRenderer.invoke('qa:template-save', payload || {}),
  onBackendRegistryChanged: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('backendRegistry:changed', handler);
    return () => ipcRenderer.removeListener('backendRegistry:changed', handler);
  },
  /* ── 用户自建插件（声明式 · <数据目录>/user-plugins，主进程 plugins/user-plugins.js） */
  userPluginsList: (deep) => ipcRenderer.invoke('userPlugins:list', deep),
  userPluginsRescan: () => ipcRenderer.invoke('userPlugins:rescan'),
  userPluginsNodes: () => ipcRenderer.invoke('userPlugins:nodes'),
  userPluginsSetEnabled: (id, disabled) => ipcRenderer.invoke('userPlugins:setEnabled', id, disabled),
  userPluginsRepair: (id) => ipcRenderer.invoke('userPlugins:repair', id),
  userPluginsImport: (payload) => ipcRenderer.invoke('userPlugins:import', payload),
  userPluginsExport: (id) => ipcRenderer.invoke('userPlugins:export', id),
  userPluginsHttp: (payload) => ipcRenderer.invoke('userPlugins:http', payload),
  userPluginsHealth: () => ipcRenderer.invoke('userPlugins:health'),
  userPluginsOpenFolder: (id) => ipcRenderer.invoke('userPlugins:openFolder', id),
  userPluginsRelaunch: () => ipcRenderer.invoke('userPlugins:relaunch'),
  onAppPluginsProgress: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('appPlugins:progress', handler);
    return () => ipcRenderer.removeListener('appPlugins:progress', handler);
  },
  onAppPluginsWindowChanged: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('appPlugins:windowChanged', handler);
    return () => ipcRenderer.removeListener('appPlugins:windowChanged', handler);
  },
  /* ── 插件运行期报错 → 交给渲染层弹错误报告窗 + 可见会话自动修复 */
  onPluginRepairError: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (e) { console.error('onPluginRepairError', e); }
    };
    ipcRenderer.on('pluginRepair:error', handler);
    return () => ipcRenderer.removeListener('pluginRepair:error', handler);
  },
  pluginRepairReport: (payload) => ipcRenderer.invoke('pluginRepair:report', payload || {}),
  pluginRepairResult: (payload) => ipcRenderer.invoke('pluginRepair:result', payload || {}),
  onForumAuthChanged: (cb) => {
    const handler = (_e, auth) => {
      try { cb(auth); } catch (_) {}
    };
    ipcRenderer.on('forum:authChanged', handler);
    return () => ipcRenderer.removeListener('forum:authChanged', handler);
  },
  gifMake: (wfId, name, frames, delay) => ipcRenderer.invoke('gif:make', { wfId, name, frames, delay }),

  petStatus: () => ipcRenderer.invoke('pet:status'),
  petInstall: () => ipcRenderer.invoke('pet:install'),
  petUninstall: () => ipcRenderer.invoke('pet:uninstall'),
  petStart: () => ipcRenderer.invoke('pet:start'),
  petStop: () => ipcRenderer.invoke('pet:stop'),
  petToggle: () => ipcRenderer.invoke('pet:toggle'),
  petGetConfig: () => ipcRenderer.invoke('pet:getConfig'),
  petSetConfig: (partial) => ipcRenderer.invoke('pet:setConfig', partial || {}),
  petListSkins: () => ipcRenderer.invoke('pet:listSkins'),
  petImportSkin: () => ipcRenderer.invoke('pet:importSkin'),
  petSetSkin: (id) => ipcRenderer.invoke('pet:setSkin', id),
  onPetProgress: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('pet:progress', handler);
    return () => ipcRenderer.removeListener('pet:progress', handler);
  },

  mediaGenGetLock: () => ipcRenderer.invoke('mediaGen:getLock'),
  /* ── 本地模型显存释放（主进程 local-model-vram.js）：顶栏按钮 / 画布节点运行前后钩子 */
  vramSnapshot: () => ipcRenderer.invoke('vram:snapshot'),
  vramListBackends: () => ipcRenderer.invoke('vram:listBackends'),
  vramRelease: (payload) => ipcRenderer.invoke('vram:release', payload || {}),
  onVramReleased: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('vram:released', handler);
    return () => ipcRenderer.removeListener('vram:released', handler);
  },
  /* ── 系统资源探针（主进程 perf-probe.js）：顶栏「性能」面板的读数口 */
  perfStatics: () => ipcRenderer.invoke('perf:statics'),
  perfSample: () => ipcRenderer.invoke('perf:sample'),
  perfSystem: (payload) => ipcRenderer.invoke('perf:system', payload || {}),
  perfPorts: (payload) => ipcRenderer.invoke('perf:ports', payload || {}),
  /* ── 本地音乐生成（YuE2）：方法名与 yue/main-yue.js 的 yue: IPC 通道一一对应 ── */
  yue2Status: () => ipcRenderer.invoke('yue:getStatus'),
  yue2Open: () => ipcRenderer.invoke('yue:open'),
  yue2Close: () => ipcRenderer.invoke('yue:close'),
  yue2Install: (opts) => ipcRenderer.invoke('yue:install', opts || {}),
  yue2CancelInstall: () => ipcRenderer.invoke('yue:cancelInstall'),
  yue2Start: () => ipcRenderer.invoke('yue:start'),
  yue2Stop: () => ipcRenderer.invoke('yue:stop'),
  yue2PickInstallDir: () => ipcRenderer.invoke('yue:pickInstallDir'),
  yue2Generate: (params) => ipcRenderer.invoke('yue:generate', params || {}),
  yue2CancelGenerate: (nodeId) => ipcRenderer.invoke('yue:cancelGenerate', nodeId),
  yue2GetLock: () => ipcRenderer.invoke('yue:getLock'),
  /* 插件界面内嵌 console 用：读本插件后端日志尾部（只读，不再连带 probe + nvidia-smi） */
  yue2ConsoleTail: (n) => ipcRenderer.invoke('yue:consoleTail', n),
  /* 清空日志：真删内容（宿主 truncate 日志文件），不是只清界面显示 */
  yue2ConsoleClear: () => ipcRenderer.invoke('yue:consoleClear'),
  yue2RemovePluginMeta: () => ipcRenderer.invoke('yue:removePluginMeta'),
  onYueProgress: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('yue:progress', handler);
    return () => ipcRenderer.removeListener('yue:progress', handler);
  },
  onYueConsoleChanged: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('yue:consoleChanged', handler);
    return () => ipcRenderer.removeListener('yue:consoleChanged', handler);
  },
  onYueGpu: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('yue:gpu', handler);
    return () => ipcRenderer.removeListener('yue:gpu', handler);
  },

  h3Status: () => ipcRenderer.invoke('h3:getStatus'),
  h3UpdateRuntime: () => ipcRenderer.invoke('h3:updateRuntime'),
  h3Open: () => ipcRenderer.invoke('h3:open'),
  h3Close: () => ipcRenderer.invoke('h3:close'),
  h3Install: (opts) => ipcRenderer.invoke('h3:install', opts || {}),
  h3CancelInstall: () => ipcRenderer.invoke('h3:cancelInstall'),
  h3Start: () => ipcRenderer.invoke('h3:start'),
  /* Sage 加速必须项：错误报告窗里的「立即补装 Sage」快修走这条路（补装 + 复检） */
  h3InstallSage: () => ipcRenderer.invoke('h3:installSage'),
  h3Stop: () => ipcRenderer.invoke('h3:stop'),
  h3UninstallPreview: () => ipcRenderer.invoke('h3:uninstallPreview'),
  h3Uninstall: (opts) => ipcRenderer.invoke('h3:uninstall', opts || {}),
  h3PickInstallDir: () => ipcRenderer.invoke('h3:pickInstallDir'),
  h3Generate: (params) => ipcRenderer.invoke('h3:generate', params || {}),
  h3CancelGenerate: (nodeId) => ipcRenderer.invoke('h3:cancelGenerate', nodeId),
  /* 独立后处理（超分 / 补帧）：不再随 h3:generate 内联跑，画布后处理节点单独调用 */
  h3PostProcess: (params) => ipcRenderer.invoke('h3:postProcess', params || {}),
  h3WorkflowList: (opts) => ipcRenderer.invoke('h3:wfList', opts || {}),
  h3WorkflowGet: (id) => ipcRenderer.invoke('h3:wfGet', id),
  h3WorkflowValidate: (id) => ipcRenderer.invoke('h3:wfValidate', id),
  h3WorkflowEnsureModels: (id) => ipcRenderer.invoke('h3:wfEnsureModels', id),
  h3WorkflowModelsState: () => ipcRenderer.invoke('h3:wfModelsState'),
  h3WorkflowCancelModels: (taskKey) => ipcRenderer.invoke('h3:wfCancelModels', taskKey),
  h3WorkflowSyncParams: (opts) => ipcRenderer.invoke('h3:wfSyncParams', opts || {}),
  /* 只读条目（内置模板 / ComfyUI 目录）另存一份到「我的工作流」 */
  h3WorkflowClone: (opts) => ipcRenderer.invoke('h3:wfClone', opts || {}),
  h3WorkflowTemplateExport: (mode) => ipcRenderer.invoke('h3:wfTemplateExport', mode),
  /* 通用 ComfyUI 工作流库（4 款 ComfyUI 节点共享：minimax-h3 / flux3-klein-local / qwen-image-local / infinitetalk-local） */
  comfyWfList: (pluginId, opts) => ipcRenderer.invoke('comfy:wfList', { pluginId, force: !!(opts && opts.force) }),
  comfyWfGet: (pluginId, id) => ipcRenderer.invoke('comfy:wfGet', { pluginId, id }),
  comfyWfValidate: (pluginId, id) => ipcRenderer.invoke('comfy:wfValidate', { pluginId, id }),
  comfyWfEnsureModels: (pluginId, id) => ipcRenderer.invoke('comfy:wfEnsureModels', { pluginId, id }),
  comfyWfEnsureNodes: (pluginId, opts) => ipcRenderer.invoke('comfy:wfEnsureNodes', { pluginId, ...(opts || {}) }),
  comfyModelsDownloadState: (pluginId) => ipcRenderer.invoke('comfy:modelsDownloadState', { pluginId }),
  comfyModelsCancel: (taskKey) => ipcRenderer.invoke('comfy:modelsCancel', { taskKey }),
  onComfyModelsProgress: (cb) => {
    const handler = (_e, data) => {
      try { if (typeof cb === 'function') cb(data); } catch (_) {}
    };
    ipcRenderer.on('comfy:modelsProgress', handler);
    return () => ipcRenderer.removeListener('comfy:modelsProgress', handler);
  },
  comfyWfSyncParams: (pluginId, opts) => ipcRenderer.invoke('comfy:wfSyncParams', { pluginId, ...(opts || {}) }),
  comfyWfObjectInfo: (pluginId) => ipcRenderer.invoke('comfy:wfObjectInfo', pluginId),
  comfyWfOpenInEditor: (pluginId, id) => ipcRenderer.invoke('comfy:wfOpenInEditor', { pluginId, id }),
  comfyOpenConsole: (pluginId) => {
    if (pluginId === 'minimax-h3') return ipcRenderer.invoke('h3:open');
    if (pluginId === 'flux3-klein-local') return ipcRenderer.invoke('flux3klein:open');
    if (pluginId === 'qwen-image-local') return ipcRenderer.invoke('qwenimage:open');
    if (pluginId === 'krea2-local') return ipcRenderer.invoke('krea2:open');
    if (pluginId === 'moss-image-local') return ipcRenderer.invoke('mossimage:open');
    if (pluginId === 'image-upscale-local') return ipcRenderer.invoke('imageupscale:open');
    if (pluginId === 'infinitetalk-local') return ipcRenderer.invoke('infinitetalk:open');
    return Promise.resolve({ ok: false });
  },
  onComfyWorkflowUpdated: (cb) => {
    const handler = (_e, data) => {
      try { if (typeof cb === 'function') cb(data); } catch (_) {}
    };
    ipcRenderer.on('comfy:workflowUpdated', handler);
    return () => ipcRenderer.removeListener('comfy:workflowUpdated', handler);
  },
  h3ForceKillBackend: () => ipcRenderer.invoke('h3:forceKillBackend'),
  h3GetLock: () => ipcRenderer.invoke('h3:getLock'),
  /* 插件界面内嵌 console 用：读本插件后端日志尾部 */
  h3ConsoleTail: (n) => ipcRenderer.invoke('h3:consoleTail', n),
  /* 清空日志：真删内容（宿主 truncate 日志文件），不是只清界面显示 */
  h3ConsoleClear: () => ipcRenderer.invoke('h3:consoleClear'),
  h3RemovePluginMeta: () => ipcRenderer.invoke('h3:removePluginMeta'),
  onH3Progress: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('h3:progress', handler);
    return () => ipcRenderer.removeListener('h3:progress', handler);
  },
  onH3ConsoleChanged: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('h3:consoleChanged', handler);
    return () => ipcRenderer.removeListener('h3:consoleChanged', handler);
  },
  onH3Gpu: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('h3:gpu', handler);
    return () => ipcRenderer.removeListener('h3:gpu', handler);
  },

  llamaStatus: () => ipcRenderer.invoke('llama:getStatus'),
  llamaOpen: () => ipcRenderer.invoke('llama:open'),
  llamaClose: () => ipcRenderer.invoke('llama:close'),
  llamaInstall: (opts) => ipcRenderer.invoke('llama:install', opts || {}),
  llamaCancelInstall: () => ipcRenderer.invoke('llama:cancelInstall'),
  llamaStart: () => ipcRenderer.invoke('llama:start'),
  llamaStop: () => ipcRenderer.invoke('llama:stop'),
  llamaPickInstallDir: () => ipcRenderer.invoke('llama:pickInstallDir'),
  llamaRemovePluginMeta: () => ipcRenderer.invoke('llama:removePluginMeta'),
  /* 登记链（本轮）：设置里模型行上的「部署 / 停止」、安装目录冲突的两个选择、
     以及运行前的「模型没加载就先加载」闸门（主进程也会自己走 llama:ensureModel） */
  llamaDeployModel: (modelId) => ipcRenderer.invoke('llama:deployModel', modelId),
  llamaStopModel: (modelId) => ipcRenderer.invoke('llama:stopModel', modelId),
  llamaResolveRootChoice: (mode) => ipcRenderer.invoke('llama:resolveRootChoice', mode),
  llamaEnsureModel: (modelId) => ipcRenderer.invoke('llama:ensureModel', modelId),
  llamaSyncProvider: () => ipcRenderer.invoke('llama:syncProvider'),
  /* 正在加载本地模型（运行前闸门）：界面据此显示「正在加载本地模型…」与失败原因 */
  onLlamaModelLoading: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('llama:modelLoading', handler);
    return () => ipcRenderer.removeListener('llama:modelLoading', handler);
  },
  /* 插件界面内嵌 console 用：日志尾部 + 后端求助通知（不再自动弹控制台窗） */
  llamaConsoleTail: (n) => ipcRenderer.invoke('llama:consoleTail', n),
  /* 清空日志：真删内容（宿主 truncate 日志文件），不是只清界面显示 */
  llamaConsoleClear: () => ipcRenderer.invoke('llama:consoleClear'),
  onLlamaNotice: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('llama:notice', handler);
    return () => ipcRenderer.removeListener('llama:notice', handler);
  },
  onLlamaProgress: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('llama:progress', handler);
    return () => ipcRenderer.removeListener('llama:progress', handler);
  },
  onLlamaConsoleChanged: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('llama:consoleChanged', handler);
    return () => ipcRenderer.removeListener('llama:consoleChanged', handler);
  },
  onLlamaProviderSynced: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('llama:providerSynced', handler);
    return () => ipcRenderer.removeListener('llama:providerSynced', handler);
  },

  /* ── Breeze TTS 2 本地 TTS（见 breeze/main-breeze.js）──
     画布节点 breeze_gen 走 breezeGenerate；插件卡片的启停 / 安装走其余通道。 */
  breezeStatus: () => ipcRenderer.invoke('breeze:getStatus'),
  breezeOpen: () => ipcRenderer.invoke('breeze:open'),
  breezeClose: () => ipcRenderer.invoke('breeze:close'),
  breezeInstall: (opts) => ipcRenderer.invoke('breeze:install', opts || {}),
  breezeCancelInstall: () => ipcRenderer.invoke('breeze:cancelInstall'),
  breezeStart: () => ipcRenderer.invoke('breeze:start'),
  breezeStop: () => ipcRenderer.invoke('breeze:stop'),
  breezePickInstallDir: () => ipcRenderer.invoke('breeze:pickInstallDir'),
  breezeRemovePluginMeta: () => ipcRenderer.invoke('breeze:removePluginMeta'),
  breezeApiFetch: (opts) => ipcRenderer.invoke('breeze:apiFetch', opts || {}),
  breezeGenerate: (opts) => ipcRenderer.invoke('breeze:generate', opts || {}),
  /* 取消在途语音合成：断连接 + 停引擎（节点 ■ 用，见 breeze/main-breeze.js 的 cancelBreezeRuns） */
  breezeCancelGenerate: (nodeId) => ipcRenderer.invoke('breeze:cancelGenerate', nodeId || ''),
  /* 角色预设（角色名 + 多组「音频 + 样本文字 + 指令」）：画布节点选角色 / 试听样本都走这里 */
  breezePresets: () => ipcRenderer.invoke('breeze:presets'),
  breezePresetSave: (p) => ipcRenderer.invoke('breeze:presetSave', p || {}),
  breezePresetDelete: (id) => ipcRenderer.invoke('breeze:presetDelete', id),
  /* 角色左列拖动排序：order = 角色 id 数组，宿主按它重写 index.json 顺序 */
  breezePresetReorder: (order) => ipcRenderer.invoke('breeze:presetReorder', order || []),
  breezePresetResolve: (o) => ipcRenderer.invoke('breeze:presetResolve', o || {}),
  /* 创建角色 / 备选音色的三步流程（画布跳窗）：提示词优化 · 台词 · 候选音色合成与挑选。
     提示词与台词由主进程直连默认文本模型（内置技能当系统提示词），不经过 Agent 会话。 */
  breezePresetLlm: () => ipcRenderer.invoke('breeze:presetLlm'),
  breezePresetLlmSetModel: (m) => ipcRenderer.invoke('breeze:presetLlmSetModel', m || ''),
  breezePresetOptimize: (o) => ipcRenderer.invoke('breeze:presetOptimize', o || {}),
  breezePresetLines: (o) => ipcRenderer.invoke('breeze:presetLines', o || {}),
  breezePresetCandidate: (o) => ipcRenderer.invoke('breeze:presetCandidate', o || {}),
  breezePresetCandidateImport: (o) => ipcRenderer.invoke('breeze:presetCandidateImport', o || {}),
  breezePresetCandidateDelete: (o) => ipcRenderer.invoke('breeze:presetCandidateDelete', o || {}),
  breezePresetCandidatePick: (o) => ipcRenderer.invoke('breeze:presetCandidatePick', o || {}),
  /* 插件界面内嵌 console 用：日志尾部 + 后端求助通知（不再自动弹控制台窗） */
  breezeConsoleTail: (n) => ipcRenderer.invoke('breeze:consoleTail', n),
  /* 清空日志：真删内容（宿主 truncate 日志文件），不是只清界面显示 */
  breezeConsoleClear: () => ipcRenderer.invoke('breeze:consoleClear'),
  onBreezeNotice: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('breeze:notice', handler);
    return () => ipcRenderer.removeListener('breeze:notice', handler);
  },
  onBreezeProgress: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('breeze:progress', handler);
    return () => ipcRenderer.removeListener('breeze:progress', handler);
  },
  onBreezeConsoleChanged: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('breeze:consoleChanged', handler);
    return () => ipcRenderer.removeListener('breeze:consoleChanged', handler);
  },
  /* ── 本地语音转写：不再有独立后端 */

  /* ── FLUX 3 Image Klein（本机 ComfyUI）：安装 / 启停 / 出图，见 flux3klein/main-flux3klein.js ── */
  flux3kleinStatus: () => ipcRenderer.invoke('flux3klein:getStatus'),
  flux3kleinOpen: () => ipcRenderer.invoke('flux3klein:open'),
  flux3kleinClose: () => ipcRenderer.invoke('flux3klein:close'),
  flux3kleinInstall: (opts) => ipcRenderer.invoke('flux3klein:install', opts || {}),
  flux3kleinCancelInstall: () => ipcRenderer.invoke('flux3klein:cancelInstall'),
  flux3kleinStart: () => ipcRenderer.invoke('flux3klein:start'),
  flux3kleinStop: () => ipcRenderer.invoke('flux3klein:stop'),
  flux3kleinEnsureReady: () => ipcRenderer.invoke('flux3klein:ensureReady'),
  flux3kleinGenerate: (params) => ipcRenderer.invoke('flux3klein:generate', params || {}),
  flux3kleinCancelGenerate: () => ipcRenderer.invoke('flux3klein:cancelGenerate'),
  flux3kleinGetLock: () => ipcRenderer.invoke('flux3klein:getLock'),
  flux3kleinPickInstallDir: () => ipcRenderer.invoke('flux3klein:pickInstallDir'),
  flux3kleinSetInstallDir: (dir) => ipcRenderer.invoke('flux3klein:setInstallDir', dir),
  flux3kleinSetConfig: (patch) => ipcRenderer.invoke('flux3klein:setConfig', patch || {}),
  flux3kleinGpuProbe: () => ipcRenderer.invoke('flux3klein:gpuProbe'),
  flux3kleinConsoleTail: (n) => ipcRenderer.invoke('flux3klein:consoleTail', n),
  flux3kleinConsoleClear: () => ipcRenderer.invoke('flux3klein:consoleClear'),
  flux3kleinRemovePluginMeta: () => ipcRenderer.invoke('flux3klein:removePluginMeta'),
  onFlux3KleinProgress: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('flux3klein:progress', handler);
    return () => ipcRenderer.removeListener('flux3klein:progress', handler);
  },
  onFlux3KleinConsoleChanged: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('flux3klein:consoleChanged', handler);
    return () => ipcRenderer.removeListener('flux3klein:consoleChanged', handler);
  },
  onFlux3KleinGpu: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('flux3klein:gpu', handler);
    return () => ipcRenderer.removeListener('flux3klein:gpu', handler);
  },

  /* ── Qwen Image 2.1（本机 ComfyUI）：安装 / 启停 / 出图，见 qwenimage/main-qwenimage.js ── */
  qwenimageStatus: () => ipcRenderer.invoke('qwenimage:getStatus'),
  qwenimageOpen: () => ipcRenderer.invoke('qwenimage:open'),
  qwenimageClose: () => ipcRenderer.invoke('qwenimage:close'),
  qwenimageInstall: (opts) => ipcRenderer.invoke('qwenimage:install', opts || {}),
  qwenimageCancelInstall: () => ipcRenderer.invoke('qwenimage:cancelInstall'),
  qwenimageStart: () => ipcRenderer.invoke('qwenimage:start'),
  qwenimageStop: () => ipcRenderer.invoke('qwenimage:stop'),
  qwenimageEnsureReady: () => ipcRenderer.invoke('qwenimage:ensureReady'),
  qwenimageGenerate: (params) => ipcRenderer.invoke('qwenimage:generate', params || {}),
  qwenimageCancelGenerate: () => ipcRenderer.invoke('qwenimage:cancelGenerate'),
  qwenimageGetLock: () => ipcRenderer.invoke('qwenimage:getLock'),
  qwenimagePickInstallDir: () => ipcRenderer.invoke('qwenimage:pickInstallDir'),
  qwenimageSetInstallDir: (dir) => ipcRenderer.invoke('qwenimage:setInstallDir', dir),
  qwenimageSetConfig: (patch) => ipcRenderer.invoke('qwenimage:setConfig', patch || {}),
  /* 本地模型算力共享（Phase 0 私密算力桥） */
  computeGetConfig: () => ipcRenderer.invoke('compute:getConfig'),
  computeGetGpuProcesses: () => ipcRenderer.invoke('compute:getGpuProcesses'),
  computeSetConfig: (patch) => ipcRenderer.invoke('compute:setConfig', patch || {}),
  computeProviderStart: () => ipcRenderer.invoke('compute:providerStart'),
  computeProviderStop: (opts) => ipcRenderer.invoke('compute:providerStop', opts || {}),
  computeProviderCancelJob: (reason) => ipcRenderer.invoke('compute:providerCancelJob', reason || 'provider_cancelled'),
  computeListNodes: () => ipcRenderer.invoke('compute:listNodes'),
  computeGetMarket: (filters) => ipcRenderer.invoke('compute:getMarket', filters || {}),
  computeQuoteJob: (req) => ipcRenderer.invoke('compute:quoteJob', req || {}),
  computeToggleFavorite: (targetUserId) => ipcRenderer.invoke('compute:toggleFavorite', targetUserId || ''),
  computeSearchUsers: (q) => ipcRenderer.invoke('compute:searchUsers', q || ''),
  computeCreateGroup: (name) => ipcRenderer.invoke('compute:createGroup', name || ''),
  computeJoinGroup: (inviteCode) => ipcRenderer.invoke('compute:joinGroup', inviteCode || ''),
  computeRunJob: (req) => ipcRenderer.invoke('compute:runJob', req || {}),
  computeCancelJob: (jobId, opts) => ipcRenderer.invoke('compute:cancelJob', jobId || '', opts || {}),
  computeGetHistory: () => ipcRenderer.invoke('compute:getHistory'),
  computeClearHistory: (role) => ipcRenderer.invoke('compute:clearHistory', role || 'all'),
  computePruneHistoryBefore: (opts) => ipcRenderer.invoke('compute:pruneHistoryBefore', opts || {}),
  computeOnProviderStatus: (fn) => {
    if (typeof fn !== 'function') return () => {};
    const h = (_e, ev) => { try { fn(ev); } catch {} };
    ipcRenderer.on('compute:providerStatus', h);
    return () => ipcRenderer.removeListener('compute:providerStatus', h);
  },
  computeOnJobProgress: (fn) => {
    if (typeof fn !== 'function') return () => {};
    const h = (_e, ev) => { try { fn(ev); } catch {} };
    ipcRenderer.on('compute:jobProgress', h);
    return () => ipcRenderer.removeListener('compute:jobProgress', h);
  },
  computeOnHistoryUpdated: (fn) => {
    if (typeof fn !== 'function') return () => {};
    const h = (_e, ev) => { try { fn(ev); } catch {} };
    ipcRenderer.on('compute:historyUpdated', h);
    return () => ipcRenderer.removeListener('compute:historyUpdated', h);
  },
  computeOnRelayConfirmPrompt: (fn) => {
    if (typeof fn !== 'function') return () => {};
    const h = (_e, ev) => { try { fn(ev); } catch {} };
    ipcRenderer.on('compute:relayConfirmPrompt', h);
    return () => ipcRenderer.removeListener('compute:relayConfirmPrompt', h);
  },
  computeReplyRelayConfirm: (payload) => ipcRenderer.invoke('compute:replyRelayConfirm', payload || {}),
  /* 社区展示区（P2P 静默缓存 + 云端元数据） */
  showcaseCatalog: () => ipcRenderer.invoke('showcase:catalog'),
  showcaseList: (q) => ipcRenderer.invoke('showcase:list', q || {}),
  showcaseFacets: () => ipcRenderer.invoke('showcase:facets'),
  showcaseQuota: () => ipcRenderer.invoke('showcase:quota'),
  showcaseGet: (id) => ipcRenderer.invoke('showcase:get', id || ''),
  showcaseLike: (id) => ipcRenderer.invoke('showcase:like', id || ''),
  showcaseFavorite: (id) => ipcRenderer.invoke('showcase:favorite', id || ''),
  showcaseDelete: (id) => ipcRenderer.invoke('showcase:delete', id || ''),
  showcaseCreate: (payload) => ipcRenderer.invoke('showcase:create', payload || {}),
  showcaseUpdate: (id, patch) => ipcRenderer.invoke('showcase:update', { id: id || '', patch: patch || {} }),
  showcaseThumbUrl: (id, thumbUpdatedAt) => ipcRenderer.invoke('showcase:thumbUrl', { id: id || '', thumbUpdatedAt: thumbUpdatedAt || 0 }),
  showcaseFetchFile: (meta) => ipcRenderer.invoke('showcase:fetchFile', meta || {}),
  showcaseStageFiles: (entries) => ipcRenderer.invoke('showcase:stageFiles', entries || []),
  showcasePickFile: (opts) => ipcRenderer.invoke('showcase:pickFile', opts || {}),
  showcaseCacheStats: () => ipcRenderer.invoke('showcase:cacheStats'),
  showcaseCacheSetConfig: (patch) => ipcRenderer.invoke('showcase:cacheSetConfig', patch || {}),
  showcaseCacheClear: (opts) => ipcRenderer.invoke('showcase:cacheClear', opts || {}),
  showcaseCacheRemove: (hashes) => ipcRenderer.invoke('showcase:cacheRemove', { hashes: Array.isArray(hashes) ? hashes : [hashes].filter(Boolean) }),
  showcaseP2pStatus: () => ipcRenderer.invoke('showcase:p2pStatus'),
  showcaseP2pConnect: () => ipcRenderer.invoke('showcase:p2pConnect'),
  showcaseOnTransferProgress: (fn) => {
    if (typeof fn !== 'function') return () => {};
    const h = (_e, ev) => { try { fn(ev); } catch {} };
    ipcRenderer.on('showcase:transferProgress', h);
    return () => ipcRenderer.removeListener('showcase:transferProgress', h);
  },
  showcaseOnP2pStatus: (fn) => {
    if (typeof fn !== 'function') return () => {};
    const h = (_e, ev) => { try { fn(ev); } catch {} };
    ipcRenderer.on('showcase:p2pStatus', h);
    return () => ipcRenderer.removeListener('showcase:p2pStatus', h);
  },
  qwenimageGpuProbe: () => ipcRenderer.invoke('qwenimage:gpuProbe'),
  qwenimageConsoleTail: (n) => ipcRenderer.invoke('qwenimage:consoleTail', n),
  qwenimageConsoleClear: () => ipcRenderer.invoke('qwenimage:consoleClear'),
  qwenimageRemovePluginMeta: () => ipcRenderer.invoke('qwenimage:removePluginMeta'),
  qwenimageOpenPath: (p) => ipcRenderer.invoke('qwenimage:openPath', p),
  onQwenImageProgress: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('qwenimage:progress', handler);
    return () => ipcRenderer.removeListener('qwenimage:progress', handler);
  },
  onQwenImageConsoleChanged: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('qwenimage:consoleChanged', handler);
    return () => ipcRenderer.removeListener('qwenimage:consoleChanged', handler);
  },
  onQwenImageGpu: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('qwenimage:gpu', handler);
    return () => ipcRenderer.removeListener('qwenimage:gpu', handler);
  },

  /* ── Krea 2（本机 ComfyUI + LoRA 库）：安装 / 启停 / 出图 / LoRA 管理，见 krea2/main-krea2.js ── */
  krea2Status: () => ipcRenderer.invoke('krea2:getStatus'),
  krea2Open: (opts) => ipcRenderer.invoke('krea2:open', opts || {}),
  krea2Close: () => ipcRenderer.invoke('krea2:close'),
  krea2Install: (opts) => ipcRenderer.invoke('krea2:install', opts || {}),
  krea2CancelInstall: () => ipcRenderer.invoke('krea2:cancelInstall'),
  krea2Start: () => ipcRenderer.invoke('krea2:start'),
  krea2Stop: () => ipcRenderer.invoke('krea2:stop'),
  krea2EnsureReady: () => ipcRenderer.invoke('krea2:ensureReady'),
  krea2Generate: (params) => ipcRenderer.invoke('krea2:generate', params || {}),
  krea2CancelGenerate: () => ipcRenderer.invoke('krea2:cancelGenerate'),
  krea2GetLock: () => ipcRenderer.invoke('krea2:getLock'),
  krea2PickInstallDir: () => ipcRenderer.invoke('krea2:pickInstallDir'),
  krea2SetInstallDir: (dir) => ipcRenderer.invoke('krea2:setInstallDir', dir),
  krea2SetConfig: (patch) => ipcRenderer.invoke('krea2:setConfig', patch || {}),
  krea2GpuProbe: () => ipcRenderer.invoke('krea2:gpuProbe'),
  krea2ConsoleTail: (n) => ipcRenderer.invoke('krea2:consoleTail', n),
  krea2ConsoleClear: () => ipcRenderer.invoke('krea2:consoleClear'),
  krea2RemovePluginMeta: () => ipcRenderer.invoke('krea2:removePluginMeta'),
  krea2OpenPath: (p) => ipcRenderer.invoke('krea2:openPath', p),
  krea2ListLoras: () => ipcRenderer.invoke('krea2:listLoras'),
  krea2DownloadLora: (req) => ipcRenderer.invoke('krea2:downloadLora', req || {}),
  krea2ImportLoraFile: (opts) => ipcRenderer.invoke('krea2:importLoraFile', opts || {}),
  krea2PickLoraFile: () => ipcRenderer.invoke('krea2:pickLoraFile'),
  krea2UpdateLoraMeta: (filename, patch) => ipcRenderer.invoke('krea2:updateLoraMeta', { filename, patch }),
  krea2DeleteLora: (filename) => ipcRenderer.invoke('krea2:deleteLora', filename),
  krea2DownloadWeight: (variant) => ipcRenderer.invoke('krea2:downloadWeight', variant),
  onKrea2Progress: (cb) => {
    const handler = (_e, data) => { try { cb(data); } catch (_) {} };
    ipcRenderer.on('krea2:progress', handler);
    return () => ipcRenderer.removeListener('krea2:progress', handler);
  },
  onKrea2LoraProgress: (cb) => {
    const handler = (_e, data) => { try { cb(data); } catch (_) {} };
    ipcRenderer.on('krea2:loraProgress', handler);
    return () => ipcRenderer.removeListener('krea2:loraProgress', handler);
  },
  onKrea2ConsoleChanged: (cb) => {
    const handler = (_e, data) => { try { cb(data); } catch (_) {} };
    ipcRenderer.on('krea2:consoleChanged', handler);
    return () => ipcRenderer.removeListener('krea2:consoleChanged', handler);
  },
  onKrea2LorasChanged: (cb) => {
    const handler = (_e, data) => { try { cb(data); } catch (_) {} };
    ipcRenderer.on('krea2:lorasChanged', handler);
    return () => ipcRenderer.removeListener('krea2:lorasChanged', handler);
  },
  onKrea2Gpu: (cb) => {
    const handler = (_e, data) => { try { cb(data); } catch (_) {} };
    ipcRenderer.on('krea2:gpu', handler);
    return () => ipcRenderer.removeListener('krea2:gpu', handler);
  },

  /* ── MOSS Image（本机 ComfyUI + LoRA 库）：安装 / 启停 / 出图 / LoRA 管理，见 mossimage/main-mossimage.js ── */
  mossimageStatus: () => ipcRenderer.invoke('mossimage:getStatus'),
  mossimageOpen: (opts) => ipcRenderer.invoke('mossimage:open', opts || {}),
  mossimageClose: () => ipcRenderer.invoke('mossimage:close'),
  mossimageInstall: (opts) => ipcRenderer.invoke('mossimage:install', opts || {}),
  mossimageCancelInstall: () => ipcRenderer.invoke('mossimage:cancelInstall'),
  mossimageStart: () => ipcRenderer.invoke('mossimage:start'),
  mossimageStop: () => ipcRenderer.invoke('mossimage:stop'),
  mossimageEnsureReady: () => ipcRenderer.invoke('mossimage:ensureReady'),
  mossimageGenerate: (params) => ipcRenderer.invoke('mossimage:generate', params || {}),
  mossimageCancelGenerate: () => ipcRenderer.invoke('mossimage:cancelGenerate'),
  mossimageGetLock: () => ipcRenderer.invoke('mossimage:getLock'),
  mossimagePickInstallDir: () => ipcRenderer.invoke('mossimage:pickInstallDir'),
  mossimageSetInstallDir: (dir) => ipcRenderer.invoke('mossimage:setInstallDir', dir),
  mossimageSetConfig: (patch) => ipcRenderer.invoke('mossimage:setConfig', patch || {}),
  mossimageGpuProbe: () => ipcRenderer.invoke('mossimage:gpuProbe'),
  mossimageConsoleTail: (n) => ipcRenderer.invoke('mossimage:consoleTail', n),
  mossimageConsoleClear: () => ipcRenderer.invoke('mossimage:consoleClear'),
  mossimageRemovePluginMeta: () => ipcRenderer.invoke('mossimage:removePluginMeta'),
  mossimageOpenPath: (p) => ipcRenderer.invoke('mossimage:openPath', p),
  mossimageListLoras: () => ipcRenderer.invoke('mossimage:listLoras'),
  mossimageDownloadLora: (req) => ipcRenderer.invoke('mossimage:downloadLora', req || {}),
  mossimageImportLoraFile: (opts) => ipcRenderer.invoke('mossimage:importLoraFile', opts || {}),
  mossimagePickLoraFile: () => ipcRenderer.invoke('mossimage:pickLoraFile'),
  mossimageUpdateLoraMeta: (filename, patch) => ipcRenderer.invoke('mossimage:updateLoraMeta', { filename, patch }),
  mossimageDeleteLora: (filename) => ipcRenderer.invoke('mossimage:deleteLora', filename),
  mossimageDownloadWeight: (variant) => ipcRenderer.invoke('mossimage:downloadWeight', variant),
  onMossImageProgress: (cb) => {
    const handler = (_e, data) => { try { cb(data); } catch (_) {} };
    ipcRenderer.on('mossimage:progress', handler);
    return () => ipcRenderer.removeListener('mossimage:progress', handler);
  },
  onMossImageLoraProgress: (cb) => {
    const handler = (_e, data) => { try { cb(data); } catch (_) {} };
    ipcRenderer.on('mossimage:loraProgress', handler);
    return () => ipcRenderer.removeListener('mossimage:loraProgress', handler);
  },
  onMossImageConsoleChanged: (cb) => {
    const handler = (_e, data) => { try { cb(data); } catch (_) {} };
    ipcRenderer.on('mossimage:consoleChanged', handler);
    return () => ipcRenderer.removeListener('mossimage:consoleChanged', handler);
  },
  onMossImageLorasChanged: (cb) => {
    const handler = (_e, data) => { try { cb(data); } catch (_) {} };
    ipcRenderer.on('mossimage:lorasChanged', handler);
    return () => ipcRenderer.removeListener('mossimage:lorasChanged', handler);
  },
  onMossImageGpu: (cb) => {
    const handler = (_e, data) => { try { cb(data); } catch (_) {} };
    ipcRenderer.on('mossimage:gpu', handler);
    return () => ipcRenderer.removeListener('mossimage:gpu', handler);
  },

  /* ── SeedVR2 图像超分辨率（本机 ComfyUI 8193）：单图超分至 4K，见 imageupscale/main-imageupscale.js ── */
  imageupscaleStatus: () => ipcRenderer.invoke('imageupscale:getStatus'),
  imageupscaleOpen: (opts) => ipcRenderer.invoke('imageupscale:open', opts || {}),
  imageupscaleClose: () => ipcRenderer.invoke('imageupscale:close'),
  imageupscaleInstall: (opts) => ipcRenderer.invoke('imageupscale:install', opts || {}),
  imageupscaleCancelInstall: () => ipcRenderer.invoke('imageupscale:cancelInstall'),
  imageupscaleStart: () => ipcRenderer.invoke('imageupscale:start'),
  imageupscaleStop: () => ipcRenderer.invoke('imageupscale:stop'),
  imageupscaleEnsureReady: () => ipcRenderer.invoke('imageupscale:ensureReady'),
  imageupscaleUpscale: (params) => ipcRenderer.invoke('imageupscale:upscale', params || {}),
  imageupscaleCancelUpscale: () => ipcRenderer.invoke('imageupscale:cancelUpscale'),
  imageupscaleDownload7B: () => ipcRenderer.invoke('imageupscale:download7B'),
  imageupscaleGetLock: () => ipcRenderer.invoke('imageupscale:getLock'),
  imageupscalePickInstallDir: () => ipcRenderer.invoke('imageupscale:pickInstallDir'),
  imageupscaleSetInstallDir: (dir) => ipcRenderer.invoke('imageupscale:setInstallDir', dir),
  imageupscaleSetConfig: (patch) => ipcRenderer.invoke('imageupscale:setConfig', patch || {}),
  imageupscaleGpuProbe: () => ipcRenderer.invoke('imageupscale:gpuProbe'),
  imageupscaleConsoleTail: (n) => ipcRenderer.invoke('imageupscale:consoleTail', n),
  imageupscaleConsoleClear: () => ipcRenderer.invoke('imageupscale:consoleClear'),
  imageupscaleRemovePluginMeta: () => ipcRenderer.invoke('imageupscale:removePluginMeta'),
  imageupscaleOpenPath: (p) => ipcRenderer.invoke('imageupscale:openPath', p),
  onImageUpscaleProgress: (cb) => {
    const handler = (_e, data) => { try { cb(data); } catch (_) {} };
    ipcRenderer.on('imageupscale:progress', handler);
    return () => ipcRenderer.removeListener('imageupscale:progress', handler);
  },
  onImageUpscaleConsoleChanged: (cb) => {
    const handler = (_e, data) => { try { cb(data); } catch (_) {} };
    ipcRenderer.on('imageupscale:consoleChanged', handler);
    return () => ipcRenderer.removeListener('imageupscale:consoleChanged', handler);
  },
  onImageUpscaleGpu: (cb) => {
    const handler = (_e, data) => { try { cb(data); } catch (_) {} };
    ipcRenderer.on('imageupscale:gpu', handler);
    return () => ipcRenderer.removeListener('imageupscale:gpu', handler);
  },

  /* ── MOSS-Music 本地音乐理解：安装 / 启停 / 分析，见 moss-music/main-moss-music.js ── */
  mossmusicStatus: () => ipcRenderer.invoke('mossmusic:getStatus'),
  mossmusicOpen: () => ipcRenderer.invoke('mossmusic:open'),
  mossmusicClose: () => ipcRenderer.invoke('mossmusic:close'),
  mossmusicInstall: (opts) => ipcRenderer.invoke('mossmusic:install', opts || {}),
  mossmusicCancelInstall: () => ipcRenderer.invoke('mossmusic:cancelInstall'),
  mossmusicStart: () => ipcRenderer.invoke('mossmusic:start'),
  mossmusicStop: () => ipcRenderer.invoke('mossmusic:stop'),
  mossmusicSwitchModel: (payload) => ipcRenderer.invoke('mossmusic:switchModel', payload || {}),
  mossmusicSetQuant: (payload) => ipcRenderer.invoke('mossmusic:setQuant', payload || {}),
  mossmusicGenerate: (params) => ipcRenderer.invoke('mossmusic:generate', params || {}),
  /* 真打断在途推理：/cancel（分块边界退出）→ 3s → taskkill → /unload，画布节点 ■ 用 */
  mossmusicCancelGenerate: (nodeId) => ipcRenderer.invoke('mossmusic:cancelGenerate', nodeId || ''),
  mossmusicPickInstallDir: () => ipcRenderer.invoke('mossmusic:pickInstallDir'),
  mossmusicConsoleTail: (n) => ipcRenderer.invoke('mossmusic:consoleTail', n),
  onMossMusicConsole: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('mossmusic:console', handler);
    return () => ipcRenderer.removeListener('mossmusic:console', handler);
  },
  onMossMusicGpu: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('mossmusic:gpu', handler);
    return () => ipcRenderer.removeListener('mossmusic:gpu', handler);
  },
  onMossMusicConsoleChanged: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('mossmusic:consoleChanged', handler);
    return () => ipcRenderer.removeListener('mossmusic:consoleChanged', handler);
  },

  /* ── UMS 系列 5 个原生 C++ 音频插件（aceflash / acestep / stemsep / audiorestore / audiomidi） ── */
  ...Object.fromEntries(
    ['aceflash', 'acestep', 'stemsep', 'audiorestore', 'audiomidi'].flatMap((p) => {
      const cap = p.charAt(0).toUpperCase() + p.slice(1);
      const makeOn = (ev) => (cb) => {
        const handler = (_e, data) => {
          try { cb(data); } catch (_) {}
        };
        ipcRenderer.on(`${p}:${ev}`, handler);
        return () => ipcRenderer.removeListener(`${p}:${ev}`, handler);
      };
      return [
        [`${p}Status`, () => ipcRenderer.invoke(`${p}:getStatus`)],
        [`${p}Open`, () => ipcRenderer.invoke(`${p}:open`)],
        [`${p}Close`, () => ipcRenderer.invoke(`${p}:close`)],
        [`${p}Install`, (opts) => ipcRenderer.invoke(`${p}:install`, opts || {})],
        [`${p}CancelInstall`, () => ipcRenderer.invoke(`${p}:cancelInstall`)],
        [`${p}Start`, () => ipcRenderer.invoke(`${p}:start`)],
        [`${p}Stop`, () => ipcRenderer.invoke(`${p}:stop`)],
        [`${p}PickInstallDir`, () => ipcRenderer.invoke(`${p}:pickInstallDir`)],
        [`${p}SetOption`, (patch) => ipcRenderer.invoke(`${p}:setOption`, patch || {})],
        [`${p}Run`, (params) => ipcRenderer.invoke(`${p}:run`, params || {})],
        [`${p}CancelRun`, (nodeId) => ipcRenderer.invoke(`${p}:cancelRun`, nodeId || '')],
        [`${p}ConsoleTail`, (n) => ipcRenderer.invoke(`${p}:consoleTail`, n)],
        [`${p}ConsoleClear`, () => ipcRenderer.invoke(`${p}:consoleClear`)],
        [`on${cap}Console`, makeOn('console')],
        [`on${cap}Gpu`, makeOn('gpu')],
        [`on${cap}Progress`, makeOn('progress')],
        [`on${cap}ConsoleChanged`, makeOn('consoleChanged')],
      ];
    }),
  ),

  /* ── InfiniteTalk 数字人（Wan2.1 I2V 14B · 独立 ComfyUI）：安装 / 启停 / 出片，
        见 infinitetalk/main-infinitetalk.js 与控制台窗 infinitetalk/preload-infinitetalk.js ── */
  infinitetalkStatus: () => ipcRenderer.invoke('infinitetalk:getStatus'),
  infinitetalkHealth: (opts) => ipcRenderer.invoke('infinitetalk:health', opts || {}),
  infinitetalkOpen: () => ipcRenderer.invoke('infinitetalk:open'),
  infinitetalkClose: () => ipcRenderer.invoke('infinitetalk:close'),
  infinitetalkInstall: (opts) => ipcRenderer.invoke('infinitetalk:install', opts || {}),
  infinitetalkCancelInstall: () => ipcRenderer.invoke('infinitetalk:cancelInstall'),
  infinitetalkStart: (opts) => ipcRenderer.invoke('infinitetalk:start', opts || {}),
  infinitetalkStop: () => ipcRenderer.invoke('infinitetalk:stop'),
  infinitetalkEnsureReady: (opts) => ipcRenderer.invoke('infinitetalk:ensureReady', opts || {}),
  infinitetalkGenerate: (params) => ipcRenderer.invoke('infinitetalk:generate', params || {}),
  infinitetalkResume: (params) => ipcRenderer.invoke('infinitetalk:resume', params || {}),
  infinitetalkCancelGenerate: (nodeId) => ipcRenderer.invoke('infinitetalk:cancelGenerate', nodeId),
  infinitetalkGetLock: () => ipcRenderer.invoke('infinitetalk:getLock'),
  infinitetalkPickInstallDir: () => ipcRenderer.invoke('infinitetalk:pickInstallDir'),
  infinitetalkSetInstallDir: (dir) => ipcRenderer.invoke('infinitetalk:setInstallDir', dir),
  infinitetalkSetConfig: (patch) => ipcRenderer.invoke('infinitetalk:setConfig', patch || {}),
  infinitetalkGpuProbe: () => ipcRenderer.invoke('infinitetalk:gpuProbe'),
  infinitetalkConsoleTail: (n) => ipcRenderer.invoke('infinitetalk:consoleTail', n),
  infinitetalkConsoleClear: () => ipcRenderer.invoke('infinitetalk:consoleClear'),
  infinitetalkOpenPath: (p) => ipcRenderer.invoke('infinitetalk:openPath', p),
  infinitetalkRemovePluginMeta: () => ipcRenderer.invoke('infinitetalk:removePluginMeta'),
  onInfinitetalkProgress: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('infinitetalk:progress', handler);
    return () => ipcRenderer.removeListener('infinitetalk:progress', handler);
  },
  onInfinitetalkConsoleChanged: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('infinitetalk:consoleChanged', handler);
    return () => ipcRenderer.removeListener('infinitetalk:consoleChanged', handler);
  },
  onInfinitetalkGpu: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('infinitetalk:gpu', handler);
    return () => ipcRenderer.removeListener('infinitetalk:gpu', handler);
  },

  /* ── SoulX-FlashHead Lite（实时数字人 · 1.3B 流式）：安装 / 启停 / 出片 / 实时基准，
        见 soulxflashhead/main-soulxflashhead.js 与控制台窗 soulxflashhead/preload-soulxflashhead.js ── */
  soulxflashheadStatus: () => ipcRenderer.invoke('soulxflashhead:getStatus'),
  soulxflashheadHealth: (opts) => ipcRenderer.invoke('soulxflashhead:health', opts || {}),
  soulxflashheadOpen: () => ipcRenderer.invoke('soulxflashhead:open'),
  soulxflashheadClose: () => ipcRenderer.invoke('soulxflashhead:close'),
  soulxflashheadInstall: (opts) => ipcRenderer.invoke('soulxflashhead:install', opts || {}),
  soulxflashheadCancelInstall: () => ipcRenderer.invoke('soulxflashhead:cancelInstall'),
  soulxflashheadStart: (opts) => ipcRenderer.invoke('soulxflashhead:start', opts || {}),
  soulxflashheadStop: () => ipcRenderer.invoke('soulxflashhead:stop'),
  soulxflashheadEnsureReady: (opts) => ipcRenderer.invoke('soulxflashhead:ensureReady', opts || {}),
  soulxflashheadGenerate: (params) => ipcRenderer.invoke('soulxflashhead:generate', params || {}),
  soulxflashheadBenchmark: (params) => ipcRenderer.invoke('soulxflashhead:benchmark', params || {}),
  soulxflashheadCancelGenerate: (nodeId) => ipcRenderer.invoke('soulxflashhead:cancelGenerate', nodeId),
  soulxflashheadGetLock: () => ipcRenderer.invoke('soulxflashhead:getLock'),
  soulxflashheadPickInstallDir: () => ipcRenderer.invoke('soulxflashhead:pickInstallDir'),
  soulxflashheadSetInstallDir: (dir) => ipcRenderer.invoke('soulxflashhead:setInstallDir', dir),
  soulxflashheadSetConfig: (patch) => ipcRenderer.invoke('soulxflashhead:setConfig', patch || {}),
  soulxflashheadGpuProbe: () => ipcRenderer.invoke('soulxflashhead:gpuProbe'),
  soulxflashheadConsoleTail: (n) => ipcRenderer.invoke('soulxflashhead:consoleTail', n),
  soulxflashheadConsoleClear: () => ipcRenderer.invoke('soulxflashhead:consoleClear'),
  soulxflashheadOpenPath: (p) => ipcRenderer.invoke('soulxflashhead:openPath', p),
  soulxflashheadRemovePluginMeta: () => ipcRenderer.invoke('soulxflashhead:removePluginMeta'),
  onSoulxflashheadProgress: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('soulxflashhead:progress', handler);
    return () => ipcRenderer.removeListener('soulxflashhead:progress', handler);
  },
  onSoulxflashheadConsoleChanged: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('soulxflashhead:consoleChanged', handler);
    return () => ipcRenderer.removeListener('soulxflashhead:consoleChanged', handler);
  },
  onSoulxflashheadGpu: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('soulxflashhead:gpu', handler);
    return () => ipcRenderer.removeListener('soulxflashhead:gpu', handler);
  },

  remotionStatus: () => ipcRenderer.invoke('remotion:getStatus'),  remotionInstall: (opts) => ipcRenderer.invoke('remotion:install', opts || {}),
  remotionOpen: () => ipcRenderer.invoke('remotion:open'),
  remotionClose: () => ipcRenderer.invoke('remotion:close'),
  remotionGenerate: (params) => ipcRenderer.invoke('remotion:render', params || {}),
  /* 自定义合成参数预览：按与真正渲染完全相同的口径（接线文本里的 props + 节点参数里的
     未知键 + 参数文件）算出本次会传给合成的 props，供设置窗与 Agent 核对。 */
  remotionResolveProps: (params) => ipcRenderer.invoke('remotion:resolveProps', params || {}),
  remotionCancel: (nodeId) => ipcRenderer.invoke('remotion:cancelRender', nodeId),
  /* 短试渲染（构建验证 / 设置窗「试渲染」）：≤2 秒、不占全局音视频锁、产物即弃 */
  remotionVerify: (params) => ipcRenderer.invoke('remotion:verify', params || {}),
  remotionRemovePluginMeta: () => ipcRenderer.invoke('remotion:removePluginMeta'),
  /* 卡片「安装 / 重装」用：先选安装目录（系统选择框，不开插件窗），装不装得下由用户定 */
  remotionPickInstallDir: () => ipcRenderer.invoke('remotion:pickInstallDir'),
  /* 插件界面内嵌 console 用：读本插件后端日志尾部 */
  remotionConsoleTail: (n) => ipcRenderer.invoke('remotion:consoleTail', n),
  /* 清空日志：真删内容（宿主 truncate 日志文件），不是只清界面显示 */
  remotionConsoleClear: () => ipcRenderer.invoke('remotion:consoleClear'),
  onRemotionProgress: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('remotion:progress', handler);
    return () => ipcRenderer.removeListener('remotion:progress', handler);
  },
  onRemotionConsoleChanged: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('remotion:consoleChanged', handler);
    return () => ipcRenderer.removeListener('remotion:consoleChanged', handler);
  },

  apiCall: (spec) => ipcRenderer.invoke('api:call', spec),
  apiAbort: (key) => ipcRenderer.invoke('api:abort', key),
  apiPreview: (spec) => ipcRenderer.invoke('api:preview', spec),
  apiValidateKey: (provider) => ipcRenderer.invoke('api:validateKey', provider),
  /* 实时取服务商模型列表（GET <base>/v1/models 等，只读、零 Token 消耗） */
  apiListModels: (provider) => ipcRenderer.invoke('api:listModels', provider),
  apiDeepseekBalance: (provider) => ipcRenderer.invoke('api:deepseekBalance', provider),
  onVideoProgress: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const fn = (_e, d) => { try { cb(d || {}); } catch {} };
    ipcRenderer.on('video:progress', fn);
    return () => ipcRenderer.removeListener('video:progress', fn);
  },
  /* 断点续联：列出该账号最近的云端视频任务（HappyWan / 可灵 AI MCP），由用户挑一条接着轮询 */
  videoListTasks: (p) => ipcRenderer.invoke('video:tasks', p || {}),
  /* 可灵 AI 官方 MCP OAuth 2.1 状态 / 浏览器登录 / 取消 / 退出 */
  klingMcpStatus: (p) => ipcRenderer.invoke('klingMcp:status', p || {}),
  klingMcpLogin: (p) => ipcRenderer.invoke('klingMcp:login', p || {}),
  klingMcpCancelLogin: (p) => ipcRenderer.invoke('klingMcp:cancelLogin', p || {}),
  klingMcpLogout: (p) => ipcRenderer.invoke('klingMcp:logout', p || {}),
  /* 定向作用域代理（仅用于 Suno，不影响其他模型或节点） */
  proxyGet: () => ipcRenderer.invoke('proxy:get'),
  proxySet: (p) => ipcRenderer.invoke('proxy:set', p || {}),
  proxyTest: (p) => ipcRenderer.invoke('proxy:test', p || {}),
  /* Suno 官方远程 MCP（先试听再采纳 + 专用代理） */
  sunoMcpStatus: () => ipcRenderer.invoke('sunoMcp:status'),
  sunoMcpLogin: (p) => ipcRenderer.invoke('sunoMcp:login', p || {}),
  sunoMcpCancelLogin: () => ipcRenderer.invoke('sunoMcp:cancelLogin'),
  sunoMcpLogout: () => ipcRenderer.invoke('sunoMcp:logout'),
  sunoMcpGenerate: (p) => ipcRenderer.invoke('sunoMcp:generate', p || {}),
  sunoMcpDownload: (p) => ipcRenderer.invoke('sunoMcp:download', p || {}),
  sunoMcpCancel: (p) => ipcRenderer.invoke('sunoMcp:cancel', p || {}),
  sunoMcpPreviewUrl: (p) => ipcRenderer.invoke('sunoMcp:previewUrl', p || {}),
  sunoMcpPrepareEmbed: (p) => ipcRenderer.invoke('sunoMcp:prepareEmbed', p || {}),
  sunoMcpExtend: (p) => ipcRenderer.invoke('sunoMcp:extend', p || {}),
  sunoMcpLibrary: (p) => ipcRenderer.invoke('sunoMcp:library', p || {}),
  sunoMcpQuota: (p) => ipcRenderer.invoke('sunoMcp:quota', p || {}),
  onSunoProgress: (cb) => {
    const fn = (_e, d) => { if (typeof cb === 'function') cb(d); };
    ipcRenderer.on('suno:progress', fn);
    return () => ipcRenderer.removeListener('suno:progress', fn);
  },
  /* 统一 AIGC 视频平台 MCP / CLI 认证与状态（可灵 / LibTV / RunningHub / Vidu / 即梦） */
  videoMcpStatus: (p) => ipcRenderer.invoke('videoMcp:status', p || {}),
  videoMcpLogin: (p) => ipcRenderer.invoke('videoMcp:login', p || {}),
  videoMcpCancelLogin: (p) => ipcRenderer.invoke('videoMcp:cancelLogin', p || {}),
  videoMcpLogout: (p) => ipcRenderer.invoke('videoMcp:logout', p || {}),
  videoMcpInstallCli: (p) => ipcRenderer.invoke('videoMcp:installCli', p || {}),

  /* 流式调用：回调接收 {type:'reasoning'|'delta'|'done'|'error', text?, error?}；
     done/error 后自动移除监听。返回 invoke 的 Promise（{ok}）。 */
  apiCallStream: (spec, cb) => {
    const reqId = Date.now().toString(36) + Math.random().toString(36).slice(2);
    const onEv = (ev, msg) => {
      if (!msg || msg.reqId !== reqId) return;
      if (msg.type === 'done' || msg.type === 'error') ipcRenderer.removeListener('api:streamEvent', onEv);
      try { cb(msg); } catch (e) { console.error('apiCallStream cb error:', e); }
    };
    ipcRenderer.on('api:streamEvent', onEv);
    return ipcRenderer.invoke('api:callStream', Object.assign({}, spec, { reqId }));
  },

  /* ── dsh agent 网关（见 dsh/DESIGN.md） */
  dshConfig: () => ipcRenderer.invoke('dsh:config'),
  dshStatus: () => ipcRenderer.invoke('dsh:status'),
  /* 自愈：显式安装托管 Node（dsh 0.2 的内核不接受 Electron 自带的 Node，
     见 dsh/DESIGN.md「Node 运行时」）。返回 { ok, bin, version } 或 { ok:false, error }。 */
  dshInstallNode: () => ipcRenderer.invoke('dsh:installNode'),
  /* OpenAI Codex CLI 状态探测与托管安装（见 codex-cli-agent.js） */
  codexCliStatus: (opts) => ipcRenderer.invoke('codex:status', opts),
  codexCliInstall: () => ipcRenderer.invoke('codex:install'),
  codexCliLogin: (opts) => ipcRenderer.invoke('codex:login', opts),
  codexCliCancelLogin: () => ipcRenderer.invoke('codex:cancelLogin'),
  codexCliLogout: (opts) => ipcRenderer.invoke('codex:logout', opts),
  /* 事件类型含 'session-event'（插话注入回执 data.type === 'agent/inbox/spliced'；暂停收尾帧 done{paused:true}） */
  dshRun: (params, cb) => {
    const reqId = Date.now().toString(36) + Math.random().toString(36).slice(2);
    const off = dshSubAdd(dshRunSubs, reqId, dshSubEntry(cb, 'dshRun'));
    const p = ipcRenderer.invoke('dsh:run', Object.assign({}, params, { reqId }));
    /* 没有 done 帧的彻底失败（invoke 直接 reject）：顺手把这条订阅撤掉，免得表里留下
       一条永远收不到帧的订阅（老写法同样会留，这里只是不再留） */
    if (p && typeof p.catch === 'function') p.catch(() => off());
    return p;
  },
  /* 全局撤卡通道：ix-drop 帧按 id 兜底撤卡（渲染层 ixDrop / canvasConfirmDrop 都幂等）。 */
  dshOnIxDrop: (cb) => dshSubAdd(dshTypeSubs, 'ix-drop', dshSubEntry(cb, 'dshOnIxDrop')),
  dshPluginList: () => ipcRenderer.invoke('dsh:pluginList'),
  dshPluginAdd: (pkg) => ipcRenderer.invoke('dsh:pluginAdd', pkg),
  dshPluginRemove: (pkg) => ipcRenderer.invoke('dsh:pluginRemove', pkg),
  dshPluginSetEnabled: (pkg, enabled, id) => ipcRenderer.invoke('dsh:pluginSetEnabled', { pkg, enabled, id }),
  dshMcpList: () => ipcRenderer.invoke('dsh:mcpList'),
  dshMcpAdd: (cfg) => ipcRenderer.invoke('dsh:mcpAdd', cfg),
  dshMcpRemove: (serverName) => ipcRenderer.invoke('dsh:mcpRemove', serverName),
  dshMcpSetEnabled: (serverName, enabled) => ipcRenderer.invoke('dsh:mcpSetEnabled', { serverName, enabled }),
  /* ── MCP 资源（只读） */
  dshMcpResources: (params) => ipcRenderer.invoke('dsh:mcpResources', params),
  setLocale: (locale) => ipcRenderer.invoke('i18n:setLocale', locale),
  dshCancel: (params) => ipcRenderer.invoke('dsh:cancel', params),
  dshInteract: (params) => ipcRenderer.invoke('dsh:interact', params),
  /* ── 会话自己的浏览器（browser_* 工具面的宿主侧控制，见 dsh/gateway/browser-host.mjs） */
  dshBrowser: (params) => ipcRenderer.invoke('dsh:browser', params),
  /* ── 真机调试（应用开发会话的 mtnode_gui） */
  dshGuiRun: (action, params) => ipcRenderer.invoke('dsh:gui', { action, params: params || {} }),
  /* ── 开发调试（mtnode_dev · 「扩展能力管理 → 开发调试」总开关打开的那一轮） */
  dshDevRun: (action, params) => ipcRenderer.invoke('dsh:dev', { action, params: params || {} }),
  /* ── 语音输入（对话输入框的录音按钮） */
  dshSpeech: (params) => ipcRenderer.invoke('dsh:speech', params),
  /* 语音准备状态的**主动读**（一次性快照：提供者名单 + 各自 preparation + 当前选择）。
     与 onSpeechState 的事件推送互补：刚挂上的界面先读一次才知道该画「未下载 / 下载中 N% / 就绪」。 */
  dshSpeechState: (params) => ipcRenderer.invoke('dsh:speechState', params || {}),
  /* 转写缓存（<数据目录>/speech/transcripts.json，见 speech-store.js）：
     同一份音频命中即秒回、用户在节点上改过的错字留着（edited）；clear 按音频路径清。 */
  speechCacheGet: (opts) => ipcRenderer.invoke('speechCache:get', opts || {}),
  speechCacheSet: (opts) => ipcRenderer.invoke('speechCache:set', opts || {}),
  speechCacheClear: (opts) => ipcRenderer.invoke('speechCache:clear', opts || {}),
  speechCacheList: () => ipcRenderer.invoke('speechCache:list'),
  /* 语音准备状态的**主动读**（一次性快照：提供者名单 + 各自 preparation + 当前选择）。
     与 onSpeechState 的事件推送互补：刚挂上的界面先读一次才知道该画「未下载 / 下载中 N% / 就绪」。 */
  dshSpeechState: (params) => ipcRenderer.invoke('dsh:speechState', params || {}),
  /* 转写缓存（<数据目录>/speech/transcripts.json，见 speech-store.js）：
     同一份音频命中即秒回、用户在节点上改过的错字留着；clear 只按音频路径清。 */
  speechCacheGet: (opts) => ipcRenderer.invoke('speechCache:get', opts || {}),
  speechCacheSet: (opts) => ipcRenderer.invoke('speechCache:set', opts || {}),
  speechCacheClear: (opts) => ipcRenderer.invoke('speechCache:clear', opts || {}),
  speechCacheList: () => ipcRenderer.invoke('speechCache:list'),
  /* 语音准备状态订阅（下载进度 / 就绪 / 失败；reqId 为空的全局通道）：返回退订函数。 */
  onSpeechState: (cb) => dshSubAdd(dshTypeSubs, 'speech-state', dshSubEntry(cb, 'onSpeechState')),
  /* ── DeepSeek 云端语音（官方 /v1/tools/tts 与 /v1/tools/asr，见 ds-speech/main-ds-speech.js） */
  ttsVoices: (p) => ipcRenderer.invoke('tts:voices', p || {}),
  ttsMcpStatus: (p) => ipcRenderer.invoke('ttsMcp:status', p || {}),
  ttsCliInstall: (p) => ipcRenderer.invoke('ttsCli:install', p || {}),
  ttsCliLogin: (p) => ipcRenderer.invoke('ttsCli:login', p || {}),
  ttsCliCancelLogin: (p) => ipcRenderer.invoke('ttsCli:cancelLogin', p || {}),
  ttsCliLogout: (p) => ipcRenderer.invoke('ttsCli:logout', p || {}),
  ttsCliVoiceClone: (p) => ipcRenderer.invoke('ttsCli:voiceClone', p || {}),
  ttsCliVoiceDesign: (p) => ipcRenderer.invoke('ttsCli:voiceDesign', p || {}),
  dsSpeechTts: (opts) => ipcRenderer.invoke('dsSpeech:tts', opts || {}),
  /* 节点走这条：整段 / 流式都由主进程合成，并按段落合并成**一份** wav 落盘（回绝对路径） */
  dsSpeechTtsFile: (opts) => ipcRenderer.invoke('dsSpeech:ttsFile', opts || {}),
  dsSpeechTtsStream: (opts) => ipcRenderer.invoke('dsSpeech:ttsStream', opts || {}),
  dsSpeechTtsCancel: (session) => ipcRenderer.invoke('dsSpeech:ttsCancel', { session: session || '' }),
  dsSpeechAsr: (opts) => ipcRenderer.invoke('dsSpeech:asr', opts || {}),
  /* 流式 PCM 帧订阅（{ session, seq, pcm(base64) }）：返回退订函数。 */
  onDsSpeechTtsChunk: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const h = (_e, payload) => cb(payload);
    ipcRenderer.on('dsSpeech:ttsChunk', h);
    return () => ipcRenderer.removeListener('dsSpeech:ttsChunk', h);
  },
  /* ── 音频分析后端（内置 · 无插件卡，见 audio/main-audio.js） */
  audioState: () => ipcRenderer.invoke('audio:state'),
  audioEnsure: () => ipcRenderer.invoke('audio:ensure'),
  audioAnalyze: (opts) => ipcRenderer.invoke('audio:analyze', opts || {}),
  audioLog: (n) => ipcRenderer.invoke('audio:log', n),
  audioOpenRoot: () => ipcRenderer.invoke('audio:openRoot'),
  /* 首次准备（venv / numpy / 起服务）的进度推送：返回退订函数。 */
  onAudioProgress: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const h = (_e, payload) => {
      try {
        cb(payload || {});
      } catch (_) {}
    };
    ipcRenderer.on('audio:progress', h);
    return () => ipcRenderer.removeListener('audio:progress', h);
  },
  /* ── 会话右边栏「实况」区（浏览器默认 dock 在会话主内容右栏，可提出来变独立窗口） */
  dshBrowserViewStart: (params) => ipcRenderer.invoke('dsh:browser', { action: 'view', method: 'start', params: params || {} }),
  dshBrowserViewStop: () => ipcRenderer.invoke('dsh:browser', { action: 'view', method: 'stop' }),
  dshBrowserViewInput: (params) => ipcRenderer.invoke('dsh:browser', { action: 'view', method: 'input', params: params || {} }),
  dshBrowserViewMode: (mode) => ipcRenderer.invoke('dsh:browser', { action: 'view', method: 'mode', mode }),
  /* 实况帧订阅（reqId 为空的全局通道）：返回退订函数。 */
  onBrowserFrame: (cb) => dshSubAdd(dshTypeSubs, 'browser-frame', dshSubEntry(cb, 'onBrowserFrame')),
  /* 活动流留痕库（浏览器动作 + shell 命令 + 文件读写摘要；只写本机数据目录） */
  activityPush: (rows) => ipcRenderer.invoke('activity:push', rows),
  activityQuery: (params) => ipcRenderer.invoke('activity:query', params),
  activityClear: (params) => ipcRenderer.invoke('activity:clear', params),
  /* ── 助手侧三股流（会话流 / 活动流 / 文件树）的进程隔离（任务 8/8） */
  assistIsoStatus: () => ipcRenderer.invoke('assist:iso:status'),
  assistIsoSet: (mode) => ipcRenderer.invoke('assist:iso:set', String(mode || 'off')),
  assistIsoState: (msg) => ipcRenderer.invoke('assist:iso:state', msg || {}),
  assistIsoRoots: (roots) => ipcRenderer.invoke('assist:iso:roots', Array.isArray(roots) ? roots : []),
  assistIsoBounds: (rect) => ipcRenderer.invoke('assist:iso:bounds', rect || {}),
  onAssistIsoAction: (cb) => {
    const h = (_e, d) => { try { cb(d || {}); } catch (_) {} };
    ipcRenderer.on('assist-iso:action', h);
    return () => { try { ipcRenderer.removeListener('assist-iso:action', h); } catch (_) {} };
  },
  /* 活动流事件订阅：reqId 为空的全局通道（与 dshOnIxDrop 同一套路由）。
     返回退订函数。 */
  dshOnActivity: (cb) => dshSubAdd(dshTypeSubs, 'browser-act', dshSubEntry(cb, 'dshOnActivity')),
  /* 运行中插话 / 暂停（只在「本轮还在跑」时点名那一轮；见 dsh/DESIGN.md）： */
  dshSteer: (params) => ipcRenderer.invoke('dsh:steer', params),
  dshPause: (params) => ipcRenderer.invoke('dsh:pause', params),
  /* 子代理生命周期的**全局**订阅（本次需求）：{phase:'start'|'end', parentSessionId, */
  dshOnSubagent: (cb) => dshSubAdd(dshTypeSubs, 'subagent', dshSubEntry(cb, 'dshOnSubagent')),
  /* 中断一只子代理（运行队列那行的 ■）：{parentSessionId?, childSessionId} →
     {ok:true} | {ok:false, reason:'no_runtime'|'unsupported'|'rejected'|'error'}。
     只停在这一只上：不关 runtime、不动会话其它在跑的活。 */
  dshInterruptSubagent: (params) => ipcRenderer.invoke('dsh:interruptSubagent', params),
  dshProviderCatalog: () => ipcRenderer.invoke('dsh:providerCatalog'),
  skillList: () => ipcRenderer.invoke('skill:list'),
  skillGet: (name) => ipcRenderer.invoke('skill:get', name),
  mtnodeAgentSkillIndex: () => ipcRenderer.invoke('mtnodeAgentSkill:index'),
  mtnodeAgentSkillGet: (name) => ipcRenderer.invoke('mtnodeAgentSkill:get', name),
  /* ── 内置能力（Agent 指示 · 内置技能）：设置 →「内置能力」那一页 */
  agentPrompts: () => ipcRenderer.invoke('agentPrompts:list'),
  agentPromptsSave: (p) => ipcRenderer.invoke('agentPrompts:save', p || {}),
  agentPromptsReset: (p) => ipcRenderer.invoke('agentPrompts:reset', p || {}),
  agentPromptsResetAll: () => ipcRenderer.invoke('agentPrompts:resetAll'),
  agentPromptsWriteSource: (p) => ipcRenderer.invoke('agentPrompts:writeSource', p || {}),
  builtinSkillOverrides: () => ipcRenderer.invoke('builtinSkill:overrides'),
  builtinSkillSave: (p) => ipcRenderer.invoke('builtinSkill:save', p || {}),
  builtinSkillReset: (p) => ipcRenderer.invoke('builtinSkill:reset', p || {}),
  builtinSkillSource: (p) => ipcRenderer.invoke('builtinSkill:source', p || {}),
  builtinSkillWriteSource: (p) => ipcRenderer.invoke('builtinSkill:writeSource', p || {}),
  /* ── 视频提示词增强 Skill 库（持久化在 %APPDATA%/pipeline-console/video-prompt-skills/）── */
  videoPromptSkillsList: () => ipcRenderer.invoke('videoPromptSkills:list'),
  videoPromptSkillsSave: (p) => ipcRenderer.invoke('videoPromptSkills:save', p || {}),
  videoPromptSkillsDelete: (p) => ipcRenderer.invoke('videoPromptSkills:delete', p || {}),
  videoPromptSkillsToggle: (p) => ipcRenderer.invoke('videoPromptSkills:toggle', p || {}),
  videoPromptSkillsImport: (p) => ipcRenderer.invoke('videoPromptSkills:import', p || {}),
  videoPromptSkillsResetPrefs: () => ipcRenderer.invoke('videoPromptSkills:resetPrefs'),
  videoPromptDiscoverGlobalDocs: (p) => ipcRenderer.invoke('videoPrompt:discoverGlobalDocs', p || {}),
  /* ── MCP 服务端（第三方客户端接进来操作 MTNode，见 mcp-server.js / docs/mcp-server.md） */
  mcpStatus: () => ipcRenderer.invoke('mcp:status'),
  mcpSetEnabled: (enabled) => ipcRenderer.invoke('mcp:setEnabled', { enabled }),
  mcpResetToken: () => ipcRenderer.invoke('mcp:resetToken'),
  mcpSetClientId: (clientId) => ipcRenderer.invoke('mcp:setClientId', { clientId }),
  mcpSetCapture: (on) => ipcRenderer.invoke('mcp:setCapture', { on }),
  mcpAudit: (limit) => ipcRenderer.invoke('mcp:audit', { limit }),
  mcpCapture: (limit) => ipcRenderer.invoke('mcp:capture', { limit }),
  mcpSelfTest: () => ipcRenderer.invoke('mcp:selfTest'),
  /* 自用回环：把自家服务端挂进引擎的 MCP 客户端清单（generate / run / tools / session 四项），
     应用内 Agent 因此也能调自己的生成能力。作业：生成与跑节点的异步列表（内存表）。 */
  mcpSetSelfLoop: (on) => ipcRenderer.invoke('mcp:setSelfLoop', { on }),
  /* 工具面档位：slim（默认 · 只回 mtnode_agent + mtnode_catalog） / full（老的 19 个平铺） */
  mcpSetToolSurface: (surface) => ipcRenderer.invoke('mcp:setToolSurface', { surface }),
  mcpJobs: () => ipcRenderer.invoke('mcp:jobs'),
  /* 「Paseo 桥」面板（扩展能力管理 → 服务端 页里那一块）：桥脚本落点 / 真 Node / 数据目录 /
     provider 配置片段，以及 --check 自检（真 spawn 一次，读数据目录并探活本机服务端）。
     真源 = paseo/bridge-info.js（桥自己的 --config / --check 读的是同一份）。 */
  paseoStatus: () => ipcRenderer.invoke('paseo:status'),
  paseoCheck: () => ipcRenderer.invoke('paseo:check'),
  /* ── Paseo 手机接管（应用插件 kind paseo，id paseo-remote）──────────────────────
     宿主 = paseo/main-paseo.js。控制台窗自己那份桥在 paseo/preload-paseo.js；
     这一组是**主窗口**要的：卡片状态、打开/关闭控制台、以及设置页那一行入口。 */
  paseoRemoteStatus: () => ipcRenderer.invoke('paseoRemote:getStatus'),
  paseoRemoteOpen: () => ipcRenderer.invoke('paseoRemote:open'),
  paseoRemoteClose: () => ipcRenderer.invoke('paseoRemote:close'),
  paseoRemoteRemoteSet: (on) => ipcRenderer.invoke('paseoRemote:remoteSet', { on: !!on }),
  /* 修完「重启该服务」那条收尾（renderer/app-repair.js 的 PLUGIN_REPAIR_SERVICE.paseo）要的两个入口 */
  paseoRemoteStartDaemon: () => ipcRenderer.invoke('paseoRemote:startDaemon'),
  paseoRemoteStopDaemon: () => ipcRenderer.invoke('paseoRemote:stopDaemon'),
  paseoRemoteConsoleTail: (n) => ipcRenderer.invoke('paseoRemote:consoleTail', n),
  paseoRemoteOnConsoleChanged: (cb) => {
    const h = (_e, d) => { try { cb(d); } catch (_) {} };
    ipcRenderer.on('paseoRemote:consoleChanged', h);
    return () => ipcRenderer.removeListener('paseoRemote:consoleChanged', h);
  },
  /* ── Blender 本地插件（应用插件 kind blender，id blender-local） */
  blenderStatus: () => ipcRenderer.invoke('blender:getStatus'),
  blenderOpen: () => ipcRenderer.invoke('blender:open'),
  blenderClose: () => ipcRenderer.invoke('blender:close'),
  blenderStart: () => ipcRenderer.invoke('blender:start'),
  blenderStop: () => ipcRenderer.invoke('blender:stop'),
  blenderConsoleTail: (n) => ipcRenderer.invoke('blender:consoleTail', { n }),
  blenderOnConsoleChanged: (cb) => {
    const h = (_e, d) => { try { cb(d); } catch (_) {} };
    ipcRenderer.on('blender:consoleChanged', h);
    return () => ipcRenderer.removeListener('blender:consoleChanged', h);
  },
  mcpInteract: (params) => ipcRenderer.invoke('mcp:interact', params),
  /* 会话实时流（Paseo 桥）：渲染层把**已经在跑的那一轮**的 dsh 事件复制一份推给主进程，
     主进程按 sessionId 分发给 SSE 观察者（GET /session/stream，见 session-bridge.js）。
     单向 send、不 handle：没有观察者时主进程秒丢，不给热路径加往返。 */
  mcpSessionEvent: (ev) => {
    try { ipcRenderer.send('mcp:stream', ev); } catch (_) {}
  },
  mcpOnEvent: (cb) => {
    const onEv = (ev, msg) => {
      try { cb(msg); } catch (e) { console.error('mcpOnEvent cb error:', e); }
    };
    ipcRenderer.on('mcp:event', onEv);
    return () => ipcRenderer.removeListener('mcp:event', onEv);
  },

  /* ── appHost 宿主桥：应用中心窗口 / 插件窗口 → 主进程 → **渲染层执行** */
  appHostReply: (frame) => ipcRenderer.invoke('appHost:reply', frame || {}),
  appHostStream: (ev) => ipcRenderer.send('appHost:stream', ev || {}),
  appHostOnEvent: (cb) => {
    const onEv = (_e, msg) => {
      try { cb(msg); } catch (e) { console.error('appHostOnEvent cb error:', e); }
    };
    ipcRenderer.on('appHost:event', onEv);
    return () => ipcRenderer.removeListener('appHost:event', onEv);
  },
  /* AI 活动上报帧（应用内 AI 调用 → 渲染层的活动表）：主进程 apps-store.js 在应用窗口的
     模型代理调用处自动登记，app-host-bridge.js 的 ai.report 也推同一个帧。
     单向、无回执：渲染层只读，收下就翻成 window.MTNodeAiActivity 的一条。 */
  aiActivityOn: (cb) => {
    const onEv = (_e, msg) => {
      try { cb(msg); } catch (e) { console.error('aiActivityOn cb error:', e); }
    };
    ipcRenderer.on('ai:activity', onEv);
    return () => ipcRenderer.removeListener('ai:activity', onEv);
  },
  skillAdd: (skill) => ipcRenderer.invoke('skill:add', skill),
  skillRemove: (name) => ipcRenderer.invoke('skill:remove', name),

  /* ── 工具库：跨画布可复用工具包（tools-store.js 落盘 <数据目录>/tools/*.json）── */
  toolsList: () => ipcRenderer.invoke('tools:list'),

  toolsGet: (id) => ipcRenderer.invoke('tools:get', id),
  toolsSave: (pkg) => ipcRenderer.invoke('tools:save', pkg),
  toolsDelete: (id) => ipcRenderer.invoke('tools:delete', id),
  toolsPatch: (id, patch) => ipcRenderer.invoke('tools:patch', { id, patch }),
  /* 工具运行环境（只读）：数据目录与用户输出目录（Agent 描述里的 {{outDir}} 展开用） */
  toolsEnv: () => ipcRenderer.invoke('tools:env'),

  /* ── 工作流库：一颗「节点层」的封装快照（workflow-store.js 落盘
     <数据目录>/workflows/*.json）。工坊的 .mtnodes 包装也走这里。 ── */
  workflowsList: () => ipcRenderer.invoke('workflows:list'),
  workflowsGet: (id) => ipcRenderer.invoke('workflows:get', id),
  workflowsSave: (pkg) => ipcRenderer.invoke('workflows:save', pkg),
  workflowsDelete: (id) => ipcRenderer.invoke('workflows:delete', id),
  workflowsPatch: (id, patch) => ipcRenderer.invoke('workflows:patch', { id, patch }),
  workflowsExportBase64: (id, graph) => ipcRenderer.invoke('workflows:exportBase64', id, graph || null),
  workflowsImportBase64: (arg) => ipcRenderer.invoke('workflows:importBase64', arg),
  /* 中间产物（需要 Agent 跑才产出的中间文件，随工作流包一起走）：
     rules = 全局白名单 / 体积上限；materialize = 把库条目里的产物铺到当前画布；
     artifactWrite = 重生成后把新文件写进画布产物目录（不覆盖库条目那份）。 */
  workflowsArtifactRules: (patch) => ipcRenderer.invoke('workflows:artifactRules', patch || null),
  workflowsArtifactsPreview: (graph) => ipcRenderer.invoke('workflows:artifactsPreview', graph),
  workflowsArtifactsMaterialize: (arg) => ipcRenderer.invoke('workflows:artifactsMaterialize', arg),
  workflowsArtifactWrite: (arg) => ipcRenderer.invoke('workflows:artifactWrite', arg),

  /* ── AI 事实库（ai-facts-store.js）：固定文件 <画布文件夹>/团队事实库/AI/ai-facts.json
     的主进程读写 + 落盘守卫（不得落在应用目录内）。
     canvasDir = 渲染层解析出的画布文件夹绝对路径（落点由主进程拼固定三段，调用方给不出第二个）。 */
  aiFactsPathOf: (canvasDir) => ipcRenderer.invoke('aifact:pathOf', { canvasDir }),
  aiFactsLoad: (canvasDir, opts) => ipcRenderer.invoke('aifact:load', Object.assign({ canvasDir }, opts || {})),
  aiFactsSave: (canvasDir, data) => ipcRenderer.invoke('aifact:save', { canvasDir, data }),

  /* ── 应用宿主（apps-store.js）：用户自建应用的根目录 / 云端目录 / 安装·更新·卸载 / */
  appsRootGet: (kind) => ipcRenderer.invoke('apps:rootGet', { kind: kind || 'down' }),
  /* 目录设置窗的「修改」：弹系统目录框选新根（默认定位到当前根），选完写 config.json；
     opts.moveApps=true 时把旧根里**那一类**应用一起搬过去（同名跳过、别的文件不动，
     回执带 moved / skipped / scanned / movedFrom）。取消 = { ok:false, canceled:true }。 */
  appsRootPick: (kind, opts) =>
    ipcRenderer.invoke('apps:rootPick', Object.assign({ kind: kind || 'dev' }, opts || {})),
  /* 同一件事的「直接给路径」版（不弹框）：{ kind, path, moveApps? } → 与 appsRootPick 同形回执 */
  appsRootSet: (opts) => ipcRenderer.invoke('apps:rootSet', opts || {}),
  /* 旧布局显式迁移（含 dryRun 预览）：{ id?, dryRun? } —— 只搬「该在项目根却躺在下载根」的
     应用与它那一棵数据（apps-data/<id> → apps-data/<dev|downloaded>/<id>）。
     绝不自动迁移、绝不覆盖已存在的目标；回 { ok, dryRun, moves, conflicts, skipped, note, roots } */
  appsMigrateLayout: (opts) => ipcRenderer.invoke('apps:migrateLayout', opts || {}),
  appsList: () => ipcRenderer.invoke('apps:list'),
  /* 轻表（首帧）：与 appsList 同形，但**不含**体积 / 文件数 / 核心文件 / zip 哈希这些要递归 */
  appsListSlim: (opts) => ipcRenderer.invoke('apps:listSlim', opts || {}),
  /* 单个应用按需补一件（完整摘要）：{ id } → { ok, app } —— 用户点「二次开发」/ 打开发布窗 /
     打开详情时用，不必为一件重跑全库扫描。查不到回 { ok:false, error }。 */
  appsDetail: (id) => ipcRenderer.invoke('apps:detail', { id }),
  /* 首帧用的云端目录：优先拉精简清单 catalog.slim.json（拉不到就照旧走完整链路），
     本机那一侧也按轻表口径 attach。回执带 slim:true 表示「版本树 / 截图 / 校验值还没到」。 */
  appsCatalogSlim: () => ipcRenderer.invoke('apps:catalogSlim'),
  /* 新建应用：{ name 标题, id 文件夹名, style 设计风格 id, author 当前登录账号名（可空）} →
     建 <root>/<id>/ + app.json（dev:true = 开发中、author = 作者）；画布（id = 文件夹名）由渲染层
     紧接着走既有 wfSave 建（见 renderer/app-app-flow.js）。 */
  appsCreate: (name, id, style, author, capabilities) =>
    ipcRenderer.invoke('apps:create', { name, id, style: style || '', author: author || '', capabilities: capabilities || null }),
  /* 本机状态字段写入口（不碰文件系统）：{ id, dev?, author?, forkOf? } ——
     dev = 开发中（新建 / 二次开发）；author = 作者；forkOf = 二次开发来源 { id, ownerId }。
     省略的键保持原样；回 { ok, id, patched, app }。 */
  appsSetMeta: (id, patch) => ipcRenderer.invoke('apps:setMeta', Object.assign({ id }, patch || {})),
  /* 二次开发 = **复制到开发目录**（本轮口径）：把「库」目录里那一份复制一份到项目根，库里的原件 */
  appsCopyToDev: (id, opts) =>
    ipcRenderer.invoke('apps:copyToDev', Object.assign({ id }, opts || {})),  /* 云端条目元数据 → 本机**所有同 id 副本**（下载根 + 项目根两边都写；与 appsSetMeta 是两条 */
  appsSyncCloudMeta: (id, meta) => ipcRenderer.invoke('apps:syncCloudMeta', Object.assign({ id }, meta || {})),
  /* 设计风格（新建时选 / 开发页换）：styles() 回清单（含预览图 data URL）+ 默认项，
     setStyle 按所选风格重写应用目录的入口页（契约见 templates/app-default/STYLES.md）。
     不传 preview:false 时带预览图；渲染层只在真开浮层时才要它。 */
  appsStyles: (opts) => ipcRenderer.invoke('apps:styles', opts || {}),
  appsSetStyle: (id, style) => ipcRenderer.invoke('apps:setStyle', { id, style }),
  /* 应用能力位（app.json 的 capabilities：textInput 文字输入 / showDictate 显示听写条 / */
  appsCapabilitiesGet: (id, kind) =>
    ipcRenderer.invoke('apps:capabilitiesGet', kind ? { id, kind } : { id }),
  appsCapabilitiesSet: (id, capabilities, opts) =>
    ipcRenderer.invoke('apps:capabilitiesSet', Object.assign({ id, capabilities }, opts || {})),
  /* 只清一次存量入口页里旧版内联的听写段（打开「应用设置」窗时静默调）：不写声明、不动别的 */
  appsCapabilitiesCleanEntry: (id, kind) =>
    ipcRenderer.invoke('apps:capabilitiesCleanEntry', kind ? { id, kind } : { id }),
  appsCatalog: () => ipcRenderer.invoke('apps:catalog'),
  /* 安装 / 更新：同名目录已存在且没给 mode 时回三态 */
  appsInstall: (id, mode, version, ownerId) =>
    ipcRenderer.invoke('apps:install', { id, mode: mode || '', version: version || '', ownerId: ownerId || '' }),
  /* 删除该应用：**按类型两种语义**（用户口径：删一个绝不误删另一个）—— */
  appsUninstall: (id, force, kind) =>
    ipcRenderer.invoke('apps:uninstall', { id, force: force || '', kind: kind || '' }),
  /* 删除应用（本轮需求：内容与画布一同进回收站）：**应用目录**整份送系统回收站（开发中的应用 */
  appsDelete: (id, kind) =>
    ipcRenderer.invoke('apps:delete', { id, kind: kind || '' }),
  /* 本机多版本（docs/apps-market.md §九；应用详情对话窗的「本机版本」块走这两个）： */
  appsVersions: (id, kind) => ipcRenderer.invoke('apps:versions', { id, kind: kind || '' }),
  appsRollback: (id, version) => ipcRenderer.invoke('apps:rollback', { id, version: version || '' }),
  /* 应用版本合并（对方那一版 → 我本机开发中的那一支；口径见 app-branch-merge.js 的文件头）： */
  appsMergeInfo: (id) => ipcRenderer.invoke('apps:mergeInfo', { id }),
  appsMergePull: (id, ownerId, version) =>
    ipcRenderer.invoke('apps:mergePull', { id, ownerId: ownerId || '', version: version || '' }),
  appsMergeNote: (arg) => ipcRenderer.invoke('apps:mergeNote', arg || {}),
  appsMergeEnd: (id, staging) =>
    ipcRenderer.invoke('apps:mergeEnd', { id: id || '', staging: staging || '' }),
  /* 合并收尾（主进程的看门狗看到 Agent 的结束声明后推）：{ appId, declared, removed, their, files, version } */
  /* 应用版本「完全替换」（本轮需求 · 与合并并列的第二条路，**不经过 Agent**）： */
  appsReplaceInfo: (id, staging) =>
    ipcRenderer.invoke('apps:replaceInfo', { id, staging: staging || '' }),
  appsReplaceWithBranch: (id, staging, ownerId, version) =>
    ipcRenderer.invoke('apps:replaceWithBranch', {
      id,
      staging: staging || '',
      ownerId: ownerId || '',
      version: version || '',
    }),
  /* 完全替换做完（主进程推）：{ id, wfId, version, canvas:"theirs"|"empty" }。
     主窗口若正开着这个应用的画布，内存里那份已经作废（画布被整份换掉了）——
     渲染层据此重载它，免得下一次保存把新画布盖回旧内容。 */
  onAppsReplaced: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('apps:replaced', handler);
    return () => ipcRenderer.removeListener('apps:replaced', handler);
  },
  onAppsMergeDone: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('apps:mergeDone', handler);
    return () => ipcRenderer.removeListener('apps:mergeDone', handler);
  },
  /* 上架窗（renderer/app-publish.js）：拍该应用自己的窗口（回 { ok, path, bytes, width, height }）； */
  appsShotWindow: (id) => ipcRenderer.invoke('apps:shotWindow', { id }),
  appsReadZipBase64: (id) => ipcRenderer.invoke('apps:readZipBase64', { id }),
  appsProbeChanges: () => ipcRenderer.invoke('apps:probeChanges'),
  /* 开发页（renderer/app-apps-dev.js）预览：回 { ok, url, entry, dir, files, bytes, mtimeMs } */
  appsDevPreview: (id) => ipcRenderer.invoke('apps:devPreview', { id }),
  /* canvasId（可选）：画布应用节点点卡片时传**那颗节点所在的画布**——主进程据此把宿主桥的
     画布绑定钉在这张上，应用调 agent / fs 时直接用，不再弹「选一张画布」。 */
  appsOpenWindow: (id, kind, canvasId) => {
    const arg = { id };
    if (kind) arg.kind = kind;
    if (canvasId) arg.canvasId = canvasId;
    return ipcRenderer.invoke('apps:openWindow', arg);
  },
  /* 按 id 关掉某个应用的独立窗口（主窗口侧也能关）：开发页在「预览因独立窗口已开而只读」
     时给一颗「关掉独立窗口」，走它（同一条「先请应用收尾、再关」的链）。 */
  appsCloseApp: (id) => ipcRenderer.invoke('apps:closeAppWindow', { id: id || '' }),
  /* 关掉**发起这次调用**窗口所属的应用（应用窗口里的 appHost.close 走同一通道） */
  appsCloseWindow: () => ipcRenderer.invoke('apps:closeWindow'),
  appsIsOpen: (id) => ipcRenderer.invoke('apps:isOpen', { id }),
  /* 同一时间只允许一个应用打开：把除 keep 以外的应用窗口全部收掉（keep 空 = 一个都不留）。
     画布上的应用节点打开界面时调它，免得同一个应用在窗口与画布里各跑一份实例。 */
  appsCloseOthers: (keep) => ipcRenderer.invoke('apps:closeOthers', { keep: keep || '' }),
  /* ── 预览态宿主桥（本轮需求：开发页中栏的预览 iframe 也能连入 MTNode） */
  appsPreviewRegister: (arg) => ipcRenderer.invoke('apps:previewRegister', arg || {}),
  appsPreviewRelease: (arg) => ipcRenderer.invoke('apps:previewRelease', arg || {}),
  appsPreviewCall: (arg) => ipcRenderer.invoke('apps:previewCall', arg || {}),
  /* ── 应用节点（画布上的 kind appnode） */
  appNodeList: () => ipcRenderer.invoke('appnode:list', {}),
  appNodeResolve: (arg) => ipcRenderer.invoke('appnode:resolve', arg || {}),
  appNodeDataRoot: (arg) => ipcRenderer.invoke('appnode:dataRoot', arg || {}),
  appNodeDataRead: (arg) => ipcRenderer.invoke('appnode:dataRead', arg || {}),
  appNodeDataWrite: (arg) => ipcRenderer.invoke('appnode:dataWrite', arg || {}),
  appNodeOpenDir: (arg) => ipcRenderer.invoke('appnode:openDir', arg || {}),
  appNodeFs: (arg) => ipcRenderer.invoke('appnode:fs', arg || {}),
  /* 联网取素材（net.search / net.download）：主进程 apps-node-store.js 的 appnode:net，
     实现在 net-download.js；下载只认这张画布的工作目录 */
  appNodeNet: (arg) => ipcRenderer.invoke('appnode:net', arg || {}),
  /* 预览现况（当前租约 + 是不是只读）：开发页用它把「应用已在独立窗口运行 ⇒ 预览只读」
     实时写进状态行并发给预览页（窗口开关事件到点时问一次）。 */
  appsPreviewState: () => ipcRenderer.invoke('apps:previewState'),
  /* 预览态流式事件（文本 delta / 出图进度 / 语音状态）：与独立窗口的 apps:hostStream
     同一条事件，多带一个 appId（开发页按它把事件转给中栏那一帧）。 */
  onAppsHostStream: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('apps:hostStream', handler);
    return () => ipcRenderer.removeListener('apps:hostStream', handler);
  },
  /* dsh:event 的通用订阅（开发页用它接住预览里被禁 / 被拒调用发的 preview-notice 帧
     与语音状态帧；其余类型的帧它自己忽略）。 */
  dshOnEventAny: (cb) => {
    const entry = dshSubEntry(cb, 'dshOnEventAny', true);
    dshAnySubs.add(entry);
    return () => { dshAnySubs.delete(entry); };
  },
  /* 应用数据目录（应用中心库页 / 开发页）：打开这个应用的数据文件夹 */
  appsDataOpen: (id, kind) => ipcRenderer.invoke('apps:dataOpen', { id, kind: kind || '' }),
  /* 「应用设置」窗里那两枚「修改」（渲染层只拿回执，选目录框与搬动都在主进程）： */
  appsAppDirPick: (id, kind, to) =>
    ipcRenderer.invoke('apps:appDirPick', { id, kind: kind || '', to: to || '' }),
  appsDataDirPick: (id, kind) => ipcRenderer.invoke('apps:dataDirPick', { id, kind: kind || '' }),
  /* 改**应用 id**（「应用设置」窗里那一行「应用 id · 修改」）：id 就是应用文件夹名， */
  appsAppIdChange: (from, to, opts) =>
    ipcRenderer.invoke('apps:appIdChange', Object.assign({}, opts || {}, { id: from, to: to })),
  /* Standalone 独立可执行入口（.exe 启动器与桌面快捷方式） */
  appsStandaloneInfo: (id, kind) =>
    ipcRenderer.invoke('apps:standaloneInfo', { id: id || '', kind: kind || '' }),
  appsStandaloneBuild: (opts) =>
    ipcRenderer.invoke('apps:standaloneBuild', opts || {}),
  appsStandaloneShortcut: (id, kind) =>
    ipcRenderer.invoke('apps:standaloneShortcut', { id: id || '', kind: kind || '' }),
  /* 应用设置：选择/更换应用图标（写入 app.json.icon 并同步更新 .exe 图标） */
  appsIconPick: (id, kind) =>
    ipcRenderer.invoke('apps:iconPick', { id: id || '', kind: kind || '' }),
  /* 安装进度：{ id, phase:'start'|'download'|'extract'|'conflict'|'done'|'error', percent, got?, total?, version?, error? } */
  onAppsProgress: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('apps:progress', handler);
    return () => ipcRenderer.removeListener('apps:progress', handler);
  },
  /* 应用窗口开关：{ id, open } */
  onAppsWindowChanged: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('apps:windowChanged', handler);
    return () => ipcRenderer.removeListener('apps:windowChanged', handler);
  },

  /* ── 素材库：独立于画布的内容仓库（assets-store.js，根目录由用户指定并记在 config.json）── */
  assetsGetRoot: () => ipcRenderer.invoke('assets:getRoot'),
  assetsSetRoot: (p) => ipcRenderer.invoke('assets:setRoot', p),
  assetsScan: () => ipcRenderer.invoke('assets:scan'),
  assetsSetOrder: (order) => ipcRenderer.invoke('assets:setOrder', order),
  assetsMkdir: (parentRel, name) => ipcRenderer.invoke('assets:mkdir', { parentRel, name }),
  assetsRename: (rel, name, toCatRel, strict) =>
    ipcRenderer.invoke('assets:rename', { rel, name, toCatRel, strict: !!strict }),
  assetsRemove: (rel) => ipcRenderer.invoke('assets:remove', { rel }),
  assetsCreate: (arg) => ipcRenderer.invoke('assets:create', arg),
  assetsSaveMeta: (arg) => ipcRenderer.invoke('assets:saveMeta', arg),
  assetsDelete: (id) => ipcRenderer.invoke('assets:delete', { id }),
  assetsItemAdd: (arg) => ipcRenderer.invoke('assets:itemAdd', arg),
  assetsItemRead: (id, itemId, version) => ipcRenderer.invoke('assets:itemRead', { id, itemId, version }),
  assetsItemUpdateText: (id, itemId, content, title) => ipcRenderer.invoke('assets:itemUpdateText', { id, itemId, content, title }),
  assetsItemUpdateBytes: (id, itemId, arg) => ipcRenderer.invoke('assets:itemUpdateBytes', Object.assign({ id, itemId }, arg || {})),
  /* 连入的这份与库里那份是否同一个（主进程按字节比）：素材节点端子同步提示的唯一判据 */
  assetsItemSame: (id, itemId, arg) => ipcRenderer.invoke('assets:itemSame', Object.assign({ id, itemId }, arg || {})),
  assetsItemRemove: (id, itemId) => ipcRenderer.invoke('assets:itemRemove', { id, itemId }),
  /* 拖入路径判定：返回 {ok, kind:'file'|'dir'|'', name, exists}（只读） */
  assetsPathKind: (p) => ipcRenderer.invoke('assets:pathKind', p),
  assetsImportDir: (arg) => ipcRenderer.invoke('assets:importDir', arg),
  assetsImportFiles: (id, paths, createdBy) => ipcRenderer.invoke('assets:importFiles', { id, paths, createdBy }),
  /* 备份：把库增量同步到指定文件夹（同内容跳过；上次目标记在 config.json） */
  assetsBackupInfo: () => ipcRenderer.invoke('assets:backupInfo'),
  assetsBackup: (p) => ipcRenderer.invoke('assets:backup', { path: p }),
  /* 素材库被应用改过（主进程 app-host-bridge.js 的 callAssets 写成功后广播）：
     渲染层重扫一次并刷新绑定了该素材的节点 —— 应用的写入与画布上的素材节点才是同一份内容。
     cb() 不带参数；返回退订函数。 */
  onAssetsChanged: (cb) => {
    const h = () => {
      try {
        cb();
      } catch (err) {
        console.error('api.onAssetsChanged cb error:', err);
      }
    };
    ipcRenderer.on('assets:changed', h);
    return () => ipcRenderer.removeListener('assets:changed', h);
  },

  /* 任何一次保存（文件落盘 / 新建画布存档）之后主进程广播一次 files:changed：
     文件边栏据此自动刷新（渲染层按 350ms 合并，见 app-sidebar-files.js 的 sfOnFilesChanged）。
     cb({ paths:[绝对路径], at })；返回退订函数。 */
  onFilesChanged: (cb) => {
    const h = (_e, info) => {
      try {
        cb(info || {});
      } catch (err) {
        console.error('api.onFilesChanged cb error:', err);
      }
    };
    ipcRenderer.on('files:changed', h);
    return () => ipcRenderer.removeListener('files:changed', h);
  },

  /* ── 快捷会话小窗（mini-chat-window.js 那只独立 BrowserWindow，全局唯一） */
  miniChatOpen: () => ipcRenderer.invoke('minichat:open'),
  miniChatToggle: () => ipcRenderer.invoke('minichat:toggle'),
  /* 小窗此刻是否开着（只读，不会开窗）：渲染层重载后据此把推送循环接回来，
     不能靠 minichat:visibility 那个一次性事件（重载即丢）。 */
  miniChatIsOpen: () => ipcRenderer.invoke('minichat:isOpen'),
  /* 小窗上次选中的那条会话（只存 id，落 mini-chat.json）：开窗先读回来、换会话就写回去，
     关掉 MTNode 再开也仍然落在同一条上（主进程侧见 mini-chat-window.js）。 */
  miniChatLastSession: () => ipcRenderer.invoke('minichat:lastSession'),
  miniChatSetLastSession: (id) => ipcRenderer.invoke('minichat:setLastSession', String(id || '')),
  miniChatRes: (msg) => ipcRenderer.send('minichat:res', msg || {}),
  miniChatPush: (payload) => ipcRenderer.send('minichat:push', payload || {}),
  onMiniChatReq: (cb) => {
    const h = (_e, msg) => {
      try {
        cb(msg);
      } catch (err) {
        console.error('api.onMiniChatReq cb error:', err);
      }
    };
    ipcRenderer.on('minichat:req', h);
    return () => ipcRenderer.removeListener('minichat:req', h);
  },
  onMiniChatVisibility: (cb) => {
    const h = (_e, p) => {
      try {
        cb(p);
      } catch (err) {
        console.error('api.onMiniChatVisibility cb error:', err);
      }
    };
    ipcRenderer.on('minichat:visibility', h);
    return () => ipcRenderer.removeListener('minichat:visibility', h);
  },

  /* ── 内嵌 webview 的总开关（只两条，不含任何窗口级 API） */
  webviewGetEnabled: () => ipcRenderer.invoke('webview:getEnabled'),
  webviewSetEnabled: (on) => ipcRenderer.invoke('webview:setEnabled', !!on),

  /* ── 应用窗口转发过来的 F2 / F3 / F4 */
  onStatusHotkey: (cb) => {
    const h = (_e, key) => {
      try {
        cb(String(key || ''));
      } catch (err) {
        console.error('api.onStatusHotkey cb error:', err);
      }
    };
    ipcRenderer.on('status:hotkey', h);
    return () => ipcRenderer.removeListener('status:hotkey', h);
  },
  /* ── 内嵌页里的窗内热键（只一条：F2） */
  onDeepSeekHotkey: (cb) => {
    const h = (_e, key) => {
      try {
        cb(key);
      } catch (err) {
        console.error('api.onDeepSeekHotkey cb error:', err);
      }
    };
    ipcRenderer.on('deepseek:hotkey', h);
    return () => ipcRenderer.removeListener('deepseek:hotkey', h);
  },

  /* ── 运行中云端任务持久化台账（重启自动续接，画布 + 导演台共用）────────── */
  cloudTasksList: (filter) => ipcRenderer.invoke('cloud-tasks:list', filter || {}),
  cloudTasksUpsert: (rec) => ipcRenderer.invoke('cloud-tasks:upsert', rec || {}),
  cloudTasksMarkAttempt: (q) => ipcRenderer.invoke('cloud-tasks:markAttempt', q),
  cloudTasksRemove: (q) => ipcRenderer.invoke('cloud-tasks:remove', q || {}),

  /* ── 导演台（Director Console · 镜台，仅测试管理员 ms2308）─────────────────── */
  directorAccess: () => ipcRenderer.invoke('director:access'),
  directorGetPrefs: () => ipcRenderer.invoke('director:getPrefs'),
  directorSavePrefs: (patch) => ipcRenderer.invoke('director:savePrefs', patch || {}),
  directorScultaSpec: (opts) => ipcRenderer.invoke('director:scultaSpec', opts || {}),
  directorScultaBuild: (payload) => ipcRenderer.invoke('director:scultaBuild', payload || {}),
  directorReadBinary: (payload) => ipcRenderer.invoke('director:readBinary', payload || {}),
  directorReadCameraStudioAsset: (payload) => ipcRenderer.invoke('director:readCameraStudioAsset', payload || {}),
  directorSavePrevizVideo: (payload) => ipcRenderer.invoke('director:savePrevizVideo', payload || {}),
  directorListProjects: () => ipcRenderer.invoke('director:listProjects'),
  directorGetProject: (id) => ipcRenderer.invoke('director:getProject', String(id || '')),
  directorCreateProject: (payload) => ipcRenderer.invoke('director:createProject', payload || {}),
  directorSaveProject: (project) => ipcRenderer.invoke('director:saveProject', project || {}),
  directorDeleteProject: (arg) => ipcRenderer.invoke('director:deleteProject', (arg && typeof arg === 'object') ? arg : { id: String(arg || ''), deleteFiles: false }),
  directorOpenFolder: (arg) => ipcRenderer.invoke('director:openFolder', (arg && typeof arg === 'object') ? arg : { workId: String(arg || '') }),
  directorResolveFile: (payload) => ipcRenderer.invoke('director:resolveFile', payload || {}),
  directorStartDrag: (payload) => ipcRenderer.send('director:startDrag', payload || {}),
  onDirectorDragEnd: (cb) => {
    const h = (_e, d) => { try { cb(d || {}); } catch (_) {} };
    ipcRenderer.on('director:dragEnd', h);
    return () => { try { ipcRenderer.removeListener('director:dragEnd', h); } catch (_) {} };
  },
  directorInspectFolder: (arg) => ipcRenderer.invoke('director:inspectFolder', (arg && typeof arg === 'object') ? arg : { dir: String(arg || '') }),
  directorImportFolder: (payload) => ipcRenderer.invoke('director:importFolder', payload || {}),
  directorExportWorkZip: (payload) => ipcRenderer.invoke('director:exportWorkZip', payload || {}),
  directorImportWorkZip: (payload) => ipcRenderer.invoke('director:importWorkZip', payload || {}),
  directorImportMedia: (payload) => ipcRenderer.invoke('director:importMedia', payload || {}),
  directorSaveBase64: (payload) => ipcRenderer.invoke('director:saveBase64', payload || {}),
  directorPickFile: (opts) => ipcRenderer.invoke('director:pickFile', opts || {}),
  directorPickDir: (opts) => ipcRenderer.invoke('director:pickDir', opts || {}),
  directorExtractLastFrame: (payload) => ipcRenderer.invoke('director:extractLastFrame', payload || {}),
  directorContactSheet: (payload) => ipcRenderer.invoke('director:contactSheet', payload || {}),
  directorRenderTimeline: (payload) => ipcRenderer.invoke('director:renderTimeline', payload || {}),
  directorExportNle: (payload) => ipcRenderer.invoke('director:exportNle', payload || {}),
  directorExtractAlignedAudio: (payload) => ipcRenderer.invoke('director:extractAlignedAudio', payload || {}),
  directorAlignLyrics: (payload) => ipcRenderer.invoke('director:alignLyrics', payload || {}),
  directorFfmpegStatus: () => ipcRenderer.invoke('director:ffmpegStatus'),
  directorAgentOp: (payload) => ipcRenderer.invoke('director:agentOp', payload || {}),
  onDirectorChanged: (cb) => {
    const handler = (_e, data) => {
      try { cb(data); } catch (_) {}
    };
    ipcRenderer.on('director:changed', handler);
    return () => ipcRenderer.removeListener('director:changed', handler);
  },
});
