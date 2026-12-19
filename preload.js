'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');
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

/* 首绘主题：主进程建主窗时用 additionalArguments 传 --mtnode-theme=<config.json 的 theme>，
   这里原样交给渲染层 —— renderer/theme-boot.js 在 <body> 第一个子元素处就读它挂皮肤类，
   不必等 config:load 回来再换肤（那是开机头一秒「旧样式」的来源）。
   取不到就交空串，渲染层回落 localStorage 镜像 → industrial。 */
const bootThemeArg = process.argv.find((a) => a.startsWith('--mtnode-theme='));
contextBridge.exposeInMainWorld(
  '__MTNODE_BOOT_THEME__',
  bootThemeArg ? bootThemeArg.slice('--mtnode-theme='.length) : ''
);

contextBridge.exposeInMainWorld('api', {
  toFileUrl: (p) => pathToFileURL(p).href,
  getPathForFile: (f) => webUtils.getPathForFile(f),

  appVersion: () => ipcRenderer.invoke('app:version'),
  /* 提醒音的主进程发声通道（soundAlert → sound:alert → sound-alert.js）已整体移除：
     长任务音效（全局三音上行 / 随包 all-done.wav）下线，完成音与提问/审批提示音只走页面内
     WebAudio / <audio>。主进程侧只剩「判定心跳」：soundWatch(on) 告诉主进程"现在有活在跑"，
     主进程每 2 秒回一发 onSoundTick —— 让完成判定不再只依赖渲染层定时器（后台节流会把它
     推迟到切回窗口才响，见 main.js 的 setSoundWatch）。别再把它改成主进程发声。 */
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
  onSoundTick: (cb) => {
    const h = () => { try { cb(); } catch (_) {} };
    ipcRenderer.on('sound:tick', h);
    return () => { try { ipcRenderer.removeListener('sound:tick', h); } catch (_) {} };
  },
  /* 常驻托盘 + 任务完成提醒（本次需求，主进程侧见 main-tray-notify.js）：
     · traySetRunning：把运行队列里的在飞条数报给主进程（托盘菜单「运行中任务」与
       「全部终止运行」的可用性靠它；渲染层自己判重，只在数量变化时才发）；
     · notifyShow：非前台时弹 Windows 系统通知（silent —— 声音仍由渲染层 WebAudio 发）；
     · onNotifyClick：点了通知 → 主进程唤起主窗并回传跳转目标（只含 id，不含节点对象）；
     · onTrayStopAll：托盘菜单「全部终止运行」→ 渲染层走既有 stopAllRuns。 */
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

  /* ── 更新（与 updater.js 的 IPC 契约一一对应，多一条都是错档来源）────────────────
     · updateStatus    只读状态快照：available / downloading / downloaded / readyToRestart /
                       staging / staged / installWizard / latestVersion / latestKnown / installing。
                       latestKnown = 只读探测到的线上版本（只用来点亮按钮）；
                       installing 只表示「用户刚点了安装、向导正在起」，不是「等自动安装」。
     · updateCheck / updateDownload  只检查 / 只下载，不安装
     · updateConfirmAndStart         固定「检查 + 下载」：回执 installing 恒 false，绝不安装
     · updateInstall                 唯一的安装入口（要求已下载）；失败回 { ok:false, error }
     · updateRestartToApply          已预装（staged）之后的唯一重启入口；未预装回
                                     { ok:false, error:"not_staged" }，起不来如实回 { ok:false, error } */
  updateStatus: () => ipcRenderer.invoke('update:status'),
  updateCheck: (opts) => ipcRenderer.invoke('update:check', opts || {}),
  updateDownload: () => ipcRenderer.invoke('update:download'),
  updateInstall: () => ipcRenderer.invoke('update:install'),
  updateConfirmAndStart: () => ipcRenderer.invoke('update:confirmAndStart'),
  /* 进度条「暂不安装」：不取消任何东西、不排定任何安装（包与旁路都留着，退出也不装） */
  updateCancelAutoInstall: () => ipcRenderer.invoke('update:cancelAutoInstall'),
  /* 进度条上的「重启并更新」（已下载 / 已预装好的那一档）：拉起交换器 → 退出应用，
     新版本由 helper 带 --updated 拉起来。主进程三种收场都会如实回报：
     { ok:true, quitting:true } = 正在退出 / { unsupported:true, … } = 这台机器只能就地安装
     （主进程已回落 quitAndInstall）/ { ok:false, error } = 没起来，应用不退出 */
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
  /* 输入补全的费用报告（真源在主进程，见 main.js 的 fimUsageTrack 文件头）：
       fimReport()  → { ok, rows:[{route, model, calls, inTokens, outTokens,
                      cacheReadTokens, cacheWriteTokens, lastAt, est}], totals, savedAt }
       fimClear()   → 清空台账并立刻落盘
       onFimUsage() → 有新账时主进程节流（≤1s）推 fim:usage:changed，面板开着就重读。
     账在主进程记，是因为应用窗口（mt-tex 等）里的补全在它自己的页面世界发请求，
     主窗拿不到那份账 —— 主进程是两条路唯一的汇合点。 */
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

  /* 会话转写（agentSessions）从 config.json 拆到 agent-sessions/ 之后的读写口：
     sessionLoad = 索引（左栏字段，绝不含正文）；sessionSave = 只写脏会话 + 刷索引；
     正文可以送整份（item.body），也可以只送**追加段**（item.delta = 本窗口新增条目 +
     尾部增长条目的最新内容；主进程追加到 <id>.jsonl，攒够阈值 / 切换会话 / 收尾 / 退出时
     再压回基线）；payload.compact = 点名让主进程把这几条会话的追加段压回基线。
     sessionBody = 按需读正文（懒加载：选中会话 / 轨迹·改动 / 全局搜索 / 续跑时）；
     sessionPatch = 按 id 改白名单字段（workspace 与标题三键 title / titleAuto / titleLocked，
     不读正文）—— 工作目录体检修正旧路径、改名后把标题写进会话文件本体用它：
     既没读回正文、也没标脏的会话会被 sessionSave 整条跳过，改动落不了盘。
     实现与三条硬口径见主进程 agent-sessions-store.js 文件头。 */
  sessionLoad: () => ipcRenderer.invoke('session:load'),
  sessionSave: (payload) => ipcRenderer.invoke('session:save', payload),
  sessionBody: (ids) => ipcRenderer.invoke('session:body', ids),
  sessionPatch: (payload) => ipcRenderer.invoke('session:patch', payload || {}),
  /* 会话局部批注（批注卡 / 发送栏胶囊的数据源）：按会话 id 整表读写一份小 JSON，
     不走会话正文（口径见主进程 session-annos-store.js 文件头）。
     load → { ok, id, annos:[{id,msgKey,aiIdx,quote,occ,body,at,applied,used,usedAt}] }；
     save({id, annos}) → { ok, count }；remove(id) → { ok, removed }。 */
  sessionAnnosLoad: (id) => ipcRenderer.invoke('sessionAnnos:load', String(id || '')),
  sessionAnnosSave: (payload) => ipcRenderer.invoke('sessionAnnos:save', payload || {}),
  sessionAnnosRemove: (id) => ipcRenderer.invoke('sessionAnnos:remove', String(id || '')),

  wfList: () => ipcRenderer.invoke('workflow:list'),
  wfLoad: (id) => ipcRenderer.invoke('workflow:load', id),
  wfSave: (id, data) => ipcRenderer.invoke('workflow:save', { id, data }),
  /* 画布文档服务（开关 canvases.docService = off|read|write）：读侧 = 快照 / 状态 / 列表 /
     作废缓存；写侧 = canvasDocEdit（write 档才开：服务改文档并落盘，回 receipt + diff，
     渲染层把 diff 合进 S.wf）。off 档主进程直接回 { ok:false, error:'off' }，渲染层不会走到
     这里（它先看自己的 S.config），所以老路行为不变。 */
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
  guideLoad: (id, locale) => ipcRenderer.invoke('guide:load', { id, locale }),
  docsCatalog: () => ipcRenderer.invoke('docs:catalog'),
  docsLoad: (id, locale) => ipcRenderer.invoke('docs:load', { id, locale }),
  docsSearch: (query, locale) => ipcRenderer.invoke('docs:search', { query, locale }),
  docsBundle: (locale) => ipcRenderer.invoke('docs:bundle', { locale }),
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
  /* 媒体元信息（画布读取的媒体清册用）：传一批绝对路径，回每个的
     { path, exists, bytes, mtime, type, width, height, durationSec, fps, … }。
     只读、不解码内容（图像读文件头，音视频走 ffprobe，主进程按 mtime+size 缓存）。
     与 MCP 的 mtnode_media probe 同一份实现（main.js 的 mediaMetaOf）。 */
  mediaMeta: (paths) => ipcRenderer.invoke('media:meta', paths || []),
  /* 音频字节（波形预览器取峰值用，见 renderer/app-audioview.js）：只读，超上限只回体积 */
  fileReadAudio: (p, maxBytes) => ipcRenderer.invoke('file:readAudio', p, maxBytes),
  /* 音频字节（转写用，见 renderer/app-speech.js）：与 fileReadAudio 同源，但上限更宽
     （长录音要整段解码成 16k 单声道再切片），仍只读、不落盘 */
  fileReadAudioBytes: (p, maxBytes) => ipcRenderer.invoke('file:readAudioBytes', p, maxBytes),
  fileListDir: (p) => ipcRenderer.invoke('file:listDir', p),
  /* PDF 解析（见 main.js pdf:probe / pdf:parse / pdf:render，内核 pdf-read.js = pdf.js）：
     入参为路径字符串或 { path } / { bytes } / { base64 } / { data:[…] }，
     只在主进程抽取文本 / 渲染页面后回传，绝不落盘；info 轻量探测，
     parse 出 markdown / pages / formulas / quality / warning，
     render 按页出 PNG（{ images:[{ page, dataUrl, width, height }] }），供逐页识图兜底 */
  filePdfInfo: (arg) => ipcRenderer.invoke('pdf:probe', arg),
  fileParsePdf: (arg) => ipcRenderer.invoke('pdf:parse', arg),
  fileRenderPdfPages: (arg) => ipcRenderer.invoke('pdf:render', arg),
  /* 文本 → PDF（见 main.js pdf:writeText / pdf-write.js）：Markdown 渲染 + 公式排版 +
     分页打印，落盘到 outPath；入参见 pdf-write.js writeTextPdf */
  fileWritePdf: (arg) => ipcRenderer.invoke('pdf:writeText', arg),
  /* ── 官方 Files API 上传（见 files-upload.js 文件头，IPC 在 main.js 的 files:*）──
     filesPlan: 一张附件卡片要的类型 / 可选 purpose / 缺省 purpose（规则只在主进程，
                渲染层照着画下拉，不抄第二份）。
     filesUpload: { path, name?, purpose?, providerRoute, sessionId? } → { fileId, … }；
                **apiKey 不在这条通道上**：主进程按 providerRoute 现取，回执里没有 Key。
                404 回 { code:'files_api_unsupported', fallback:'local' }，调用方转本地解析。
     filesSessionFiles: 这条会话上传过哪些文件（主进程侧账本，写回来的 file_id 在这里）。 */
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
  /* 研究演示「导出视频」：把生成器算好的 Remotion 源码树 + props + 输出路径交给宿主渲染
     （宿主人是 remotion/main-remotion.js 的 renderProjectTree，不依赖画布节点）。
     researchSlidesVideo({ jobId, files, props, narrationPath?, outputPath, coverPath,
                           fps, width, height, durationSeconds, durationInFrames, compositionId, timeoutSec })
       → { ok, path, cover, durationSec, width, height, fps } | { ok:false, error, message, logPath }
     进度走 research:slidesVideoProgress（{ jobId, pct, message, done, error, cancelled }），
     取消走 researchSlidesVideoCancel(jobId)（宿主会结束这次渲染的进程树，不报错总线）。 */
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
  /* 上架截图的**本机缓存**（本轮需求：截图本地保存，下次更新自动带上）：
     存的是压缩后真正传上云的那份字节，按 sha 内容寻址（同图跨应用只存一份）。
     shotsPut = 上传成功后把这一批存下来；shotsList(带 withData) = 开窗预填时读回；
     shotsClear({appId}) = 彻底删除该应用时回收只属于它的那些图。 */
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
  /* ── 插件安装窗（主进程 plugins/main-install.js）：安装一律在这只窗里逐步骤跑
       open({id,name?,skill?,installDir?,action?})：开窗（同 id 已开就切过去）
       close(id) / cancel(id)：关窗 / 请宿主取消正在跑的安装
       fix(id)：交给 mtnode 会话修复（新建可见会话，工作区 = 安装目录）
       openConsole(id)：开该插件自己的控制台窗（映射表在渲染层 app-plugins.js）
       事件：mtnodeInstall:session（请新建修复会话）、mtnodeInstall:openConsole（请开控制台） */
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
  /* 产出物缓存（插件详情浮层里的「清理产出物」）：长期使用后插件安装目录里的 output /
     ComfyUI/output 会占掉几十 GB。scan(id) 只读统计；clean(id, { keepDays, dryRun }) 真删
     （默认保留最近 10 分钟写过的文件，避免删到正在写的产物）。内核在 plugins/plugin-cache-clean.js，
     只碰 output / ComfyUI/output / ComfyUI/input / ComfyUI/temp，不碰模型与环境。 */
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
  /* ── 插件根目录（本轮需求：插件界面一个总的根目录 + 第一次打开时提示设置）──
     值存 <数据目录>/config.json 的 plugins.installDir（唯一真源 plugins/plugin-root.js）：
       appPluginsRootStatus()    ：现状（设过的值 / 按已设目录推断出的预填值 / 是否已设）
       appPluginsRootSet(dir)    ：写回（传空串 = 清掉，回到「未设 → 提示设置」）
       appPluginsRootPick()      ：系统目录选择框（取消回 { ok:false, cancelled:true }）
       appPluginsRootOpen()      ：在文件管理器里打开根目录
       appPluginsInstallDirOf(id)：该插件这次该装到哪（需目录而根目录没设 → need_root）
       appPluginsPluginInstallDir({ id, default })：读插件自己的目录 / 恢复默认(根目录+子目录名) */
  appPluginsRootStatus: () => ipcRenderer.invoke('appPlugins:rootStatus'),
  appPluginsRootSet: (dir) => ipcRenderer.invoke('appPlugins:rootSet', dir),
  appPluginsRootPick: () => ipcRenderer.invoke('appPlugins:rootPick'),
  appPluginsRootOpen: () => ipcRenderer.invoke('appPlugins:rootOpen'),
  appPluginsInstallDirOf: (id) => ipcRenderer.invoke('appPlugins:installDirOfPlugin', id),
  appPluginsPluginInstallDir: (payload) => ipcRenderer.invoke('appPlugins:pluginInstallDir', payload || {}),
  /* 详情面板「打开目录」：只服务插件安装目录这一件事（绝对路径 + 拒收盘符根） */
  appPluginsOpenPath: (dir) => ipcRenderer.invoke('appPlugins:openPath', dir),
  /* ── 重后端注册中心（主进程 main-backend-registry.js，数据层 backend-registry-store.js）
     与插件体系并存：插件管官方功能，这里管 Agent 在任务里现场装出来的工具（装完登记 → 之后
     任何会话 / 画布都能查到并复用）。**不预置任何后端声明**，初版列表是空的。
       · list()              ：全部登记 + 运行态（state / port / pid / 日志尾段）
       · upsert({item,actor})：登记 / 更新（字段不全直接拒绝并回原因）
       · remove({id,deleteFiles})：停服务 + 删记录；deleteFiles=true 才删磁盘（只允许删它自己记录的目录）
       · start/stop/probe(id)：生命周期与健康
       · call({id,args})     ：执行一次（http 没起会自动拉起；cli 直接 spawn）
       · log/audit({id})     ：日志尾段 / 全程留痕（谁、何时、装了什么、从哪装）
       · admin({action,...}) ：Agent 侧统一入口（list / register / start / stop / call / remove） */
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
  /* 质检节点（qa_text / qa_image / qa_video / qa_audio / qa_file）· 本机媒体活（main-qa-media.js）：
       qaProbe({path})                     → ffprobe 硬指标 + 黑帧段数
       qaFrames({path, times, shotId})     → 按时间点抽帧成 PNG（绝对路径数组）
       qaFrameTimes({durationSec, count})  → 均匀时间点（默认 7 / 上限 12）
       qaWriteReport({root, shotId, round, report}) → 落 qa/reports/{shotId}.json（+ .r{n}.json）
       qaTemplates({root})                 → 模板库（内置 / 数据目录 / 工程 qa/templates 合并后的清单）
       qaTemplateSave({root, name, json})  → 把节点 body 里改好的 JSON 另存为用户模板 */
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
  /* ── 用户自建插件（声明式 · <数据目录>/user-plugins，主进程 plugins/user-plugins.js）
     这是「不碰源码加插件」那一条路：目录 + mtnode-plugin.json 即插即用。
       list(deep)   ：插件清单（deep=true 连节点定义一起回；false 只回摘要 + 节点名）
       rescan()     ：重扫目录并重建登记（顺带把 MCP / 技能对齐一遍，幂等）
       nodes()      ：当前可用的插件节点定义（渲染层注册 kind 用）
       setEnabled(id, disabled)：启停（停用会撤掉它声明的 MCP / 技能）
       repair(id)   ：一键修复（补缺字段 → 重扫 → 重应用 MCP/技能 → 探后端健康检查）
       importPlugin(payload)：导入 zip / 目录（不传 path 时主进程弹系统选择框）
       exportDiag(id)：诊断导出到 <数据目录>/exports/
       http(payload)：通用本机 HTTP（**只允许 127.0.0.1 / localhost**）
       openFolder(id) / relaunch()：打开插件目录 / 重启应用以生效 */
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
  /* ── 插件运行期报错 → 交给渲染层弹错误报告窗 + 可见会话自动修复
      （消费方 renderer/app-repair.js，主进程侧推送与 handler 见 main.js / 各插件宿主）
      · onPluginRepairError(cb)：主进程 send('pluginRepair:error', payload) —— 启动即订阅，
        不等插件对话框打开。payload 字段全部可选（缺什么界面就不显示什么）：
        { pluginId|plugin, pluginName|name, kind, installDir|dir, scaffoldRef|scaffold, skill,
          code|errorCode, message|error, log|logTail, focus, nodeId, nodeTitle, nodeKind,
          workflowId, workflowName, marker, resultFile, at }
      · pluginRepairReport(payload)：渲染层回执本窗的处理（event: shown / accepted /
        ignored / console / fail），插件侧据此少弹自己那套重复提示。
      · pluginRepairResult(payload)：自动修复会话跑完的结论
        { pluginId, code, sessionId, workspace, ok, repairOk, outcome, reason }。
      后两条主进程 handler 缺省时只是 Promise reject，渲染层已吞异常。 */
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
  /* ── 本地模型显存释放（主进程 local-model-vram.js）：顶栏按钮 / 画布节点运行前后钩子 ──
     vramSnapshot  = 现况（各后端在跑没 / 忙没 + nvidia-smi 读数 + 最近释放日志）
     vramListBackends = 参与释放的后端清单
     vramRelease   = 真释放：{ except, ids, phase, jobNodeId, triggeredBy } → 回执 steps[] */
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
  /* ── 系统资源探针（主进程 perf-probe.js）：顶栏「性能」面板的读数口 ──
     perfStatics = 静态事实（CPU 型号 / 核心数 / 平台 / 数据目录 / 应用目录，面板开一次采一次）
     perfSample  = 轻量读数（CPU 总体与每核 / 内存 / GPU：利用率 · 显存 · 温度 · 功耗 · 风扇）
     perfSystem  = 慢项（数据盘与应用盘剩余 + 网卡名单与累计收发 / 实时网速 + TCP 连接数 + 端口监听）
     perfPorts   = 只探端口（手动刷新用） */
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
  /* ── 本地语音转写：不再有独立后端 ──
     识别统一走 dsh 运行时的官方本地 SenseVoice（见上面的 dshSpeech / dshSpeechState /
     speechCache* 三组）：从前那套 Qwen3-ASR 的 asr:* 通道（起停 / 安装 / 控制台 / ffmpeg）
     已随插件整块移除，这里也不再暴露任何 asr* 方法。 */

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

  /* ── dsh agent 网关（见 dsh/DESIGN.md）──
     run 的事件经 dsh:event 推送：{reqId, type:'reasoning'|'text'|'tool'|'status'|'title'|'usage'|'canvas'|'db'|'question'|'approval'|'ix-drop'|'session-event'|'error'|'done', data}。
     'session-event' 是运行时原始帧的透传，插话（dshSteer）的注入回执就靠它：
     data.type === 'agent/inbox/spliced' 表示那句插话真的进了正在跑的这一轮；
     暂停（dshPause）之后的收尾则以 done{paused:true} 出现（不会有 error）。 */
  dshConfig: () => ipcRenderer.invoke('dsh:config'),
  dshStatus: () => ipcRenderer.invoke('dsh:status'),
  /* 自愈：显式安装托管 Node（dsh 0.2 的内核不接受 Electron 自带的 Node，
     见 dsh/DESIGN.md「Node 运行时」）。返回 { ok, bin, version } 或 { ok:false, error }。 */
  dshInstallNode: () => ipcRenderer.invoke('dsh:installNode'),
  dshRun: (params, cb) => {
    const reqId = Date.now().toString(36) + Math.random().toString(36).slice(2);
    const off = dshSubAdd(dshRunSubs, reqId, dshSubEntry(cb, 'dshRun'));
    const p = ipcRenderer.invoke('dsh:run', Object.assign({}, params, { reqId }));
    /* 没有 done 帧的彻底失败（invoke 直接 reject）：顺手把这条订阅撤掉，免得表里留下
       一条永远收不到帧的订阅（老写法同样会留，这里只是不再留） */
    if (p && typeof p.catch === 'function') p.catch(() => off());
    return p;
  },
  /* 全局撤卡通道：ix-drop 帧按 id 兜底撤卡（渲染层 ixDrop / canvasConfirmDrop 都幂等）。
     两种帧都要收：
       ① reqId 为空 —— 不属于任何一次 run（预热轮在问话、上一轮遗留的后台 job 现在才醒
          过来提问；网关已就地 abort，但那张卡可能已经推到界面）；
       ② **带 reqId** —— 本轮收尾时网关补发的那批（gateway.mjs 的 abortBridgePending，
          它排在 done 之后：dshRun 的按 reqId 订阅在收到 done 的同一拍就退订了，帧因此
          谁都收不到）。这批帧要是丢了，屏上就留下一张网关侧 pending 已删的死卡 ——
          用户点它任何按钮都只撞 { ok:true, stale:true }，右下角弹「这张卡已失效
          （发起轮已结束）」。所以这里**不再按 reqId 过滤**（撤卡幂等，run 侧再收一次无害）。
     返回退订函数（启动时订阅一次即可）。 */
  dshOnIxDrop: (cb) => dshSubAdd(dshTypeSubs, 'ix-drop', dshSubEntry(cb, 'dshOnIxDrop')),
  dshPluginList: () => ipcRenderer.invoke('dsh:pluginList'),
  dshPluginAdd: (pkg) => ipcRenderer.invoke('dsh:pluginAdd', pkg),
  dshPluginRemove: (pkg) => ipcRenderer.invoke('dsh:pluginRemove', pkg),
  dshPluginSetEnabled: (pkg, enabled, id) => ipcRenderer.invoke('dsh:pluginSetEnabled', { pkg, enabled, id }),
  dshMcpList: () => ipcRenderer.invoke('dsh:mcpList'),
  dshMcpAdd: (cfg) => ipcRenderer.invoke('dsh:mcpAdd', cfg),
  dshMcpRemove: (serverName) => ipcRenderer.invoke('dsh:mcpRemove', serverName),
  dshMcpSetEnabled: (serverName, enabled) => ipcRenderer.invoke('dsh:mcpSetEnabled', { serverName, enabled }),
  /* ── MCP 资源（只读）──
     { action:'list'|'read', serverName, uri?, servers:[…] }：servers 是同一份 dshMcpList 的
     结果（网关不自己找配置来源）。列表只发 resources/list，读取只发 resources/read，
     绝不调用服务器的任何工具。 */
  dshMcpResources: (params) => ipcRenderer.invoke('dsh:mcpResources', params),
  setLocale: (locale) => ipcRenderer.invoke('i18n:setLocale', locale),
  dshCancel: (params) => ipcRenderer.invoke('dsh:cancel', params),
  dshInteract: (params) => ipcRenderer.invoke('dsh:interact', params),
  /* ── 会话自己的浏览器（browser_* 工具面的宿主侧控制，见 dsh/gateway/browser-host.mjs）──
     进程与 CDP 都在网关进程里，这里只透传控制面：
       { action:'status'|'open'|'stop'|'policy'|'takeover', policy?, on?, sessionId? }
     事件侧走 dsh:event：type 'browser' 是确认框 / 求助卡（答完经 dshInteract
     {kind:'browser', id, outcome, answerText} 回传），type 'browser-act' 是活动流条目
     （只供界面回看与落库，不进模型上下文）。 */
  dshBrowser: (params) => ipcRenderer.invoke('dsh:browser', params),
  /* ── 真机调试（应用开发会话的 mtnode_gui）──
     { action:'windows'|'open-app'|'outline'|'text'|'click'|'type'|'set'|'key'|'scroll'|'wait'|'eval'|'screenshot',
       params:{…} }。GUI 动作由主进程执行（窗口本体只在那边），渲染层只把运行时那一帧
      （ctx.type === 'gui'）原样转过去，回执经 dshInteract({kind:'gui'}) 回网关。 */
  dshGuiRun: (action, params) => ipcRenderer.invoke('dsh:gui', { action, params: params || {} }),
  /* ── 开发调试（mtnode_dev · 「扩展能力管理 → 开发调试」总开关打开的那一轮）──
     { action:'launch'|'attach'|'status'|'stop'|'reload'|'restart'|'eval'|'screenshot'|
                'console'|'exceptions'|'net'|'snapshot'|'click'|'type'|'key'|'scroll'|'wait',
       params:{…} }。它是**另起一只隔离的调试实例**并用 CDP 驱动它（执行体：根目录
     dev-agent.js）—— 与 dshGuiRun 点用户正在用的那只窗口是两件事。回执同样经
     dshInteract({kind:'dev'}) 回网关；失败回 {ok:false,error}，不 reject。 */
  dshDevRun: (action, params) => ipcRenderer.invoke('dsh:dev', { action, params: params || {} }),
  /* ── 语音输入（对话输入框的录音按钮）──
     一条 IPC 全包：{ workspace, action:'state'|'prepare'|'cancel'|'transcribe',
                      providerId?, downloadSource?, language?, audio?（base64 WAV）}。
     识别在网关拉起的运行时里用官方本地 SenseVoice 跑（CPU、离线、不进模型上下文）；
     首次使用要下载权重（约 239MB），进度经 onSpeechState 回流。 */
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
  /* ── DeepSeek 云端语音（官方 /v1/tools/tts 与 /v1/tools/asr，见 ds-speech/main-ds-speech.js）──
     节点 deepseek_tts / deepseek_asr 与状态栏那两颗按钮的云端档共用这三条：
       dsSpeechTts       整段合成（POST，服务端回 wav 或裸 pcm；主进程直接落盘回绝对路径）
       dsSpeechTtsStream 流式合成（WSS；PCM 帧经 onDsSpeechTtsChunk 回流，边收边播）
       dsSpeechAsr       整段识别（multipart，audio 由渲染层给 16k 单声道 WAV 的 base64）
     提供商对象 {baseUrl, apiKey} 一律由渲染层从**官方 DeepSeek 那条**带下来。 */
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
  /* ── 音频分析后端（内置 · 无插件卡，见 audio/main-audio.js）──────────────────
     节点 audio_spectrum（MT 音频频谱分析）用这三条：
       audioState    读状态（是否就绪 / 端口 / 首次准备进度 / 日志路径）
       audioEnsure   按需准备并拉起（同步脚手架 → venv → numpy → 起服务），返回最新状态
       audioAnalyze  { audioPath, options } → { ok, body } 或 { ok:false, error:{code,message,detail} }
     端口 / key / 退避重试全在这一层，画布侧只认这三条。 */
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
  /* ── 会话右边栏「实况」区（浏览器默认 dock 在会话主内容右栏，可提出来变独立窗口）──
     帧通路：网关 → main-dsh.js → main.js（dsh:event）→ 这里 onBrowserFrame。
     帧只在内存/界面里走：**不落库（activityPush 那条路不经过它）、不进模型上下文**。
     控制面（start/stop/input/mode）与 dshBrowser 同一条 IPC，method 区分动作。 */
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
  /* ── 助手侧三股流（会话流 / 活动流 / 文件树）的进程隔离（任务 8/8）──────────────
     assist.isolation = off|on|window（config.json 的 assist.isolation，缺省 off）。
     主窗这边只有六个入口：问状态、切档、发布状态 patch（或整份对齐快照）、报会话区矩形、
     公布工作区根、收隔离页转回来的动作。旧的内嵌路径不经过这里的任何一条。 */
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
  /* 运行中插话 / 暂停（只在「本轮还在跑」时点名那一轮；见 dsh/DESIGN.md）：
     params {reqId | cancelTag, sessionId?, text?|contentBlocks?（仅插话）}
     → {ok:true, reqId, sessionId, steered|paused:true}；送不出去时
     {ok:false, reason:'unsupported'|'timeout', ...}。'unsupported' 是降级口径
     （老网关 / 老运行时 / 这一轮已经结束），调用方应回落成排队消息，别当发送失败。 */
  dshSteer: (params) => ipcRenderer.invoke('dsh:steer', params),
  dshPause: (params) => ipcRenderer.invoke('dsh:pause', params),
  /* 子代理生命周期的**全局**订阅（本次需求）：{phase:'start'|'end', parentSessionId,
     childSessionId, hostSessionId, sessionTag, at, status?, stopReason?}。
     为什么不走 dshRun 的回调：子代理比父那一轮活得久 —— 模型说完「我会等它回报」这一轮
     就 idle 收尾了，而子代理跑完的通知可能几分钟后才到，那时 run 的按 reqId 订阅早退了。
     所以网关让每台 runtime 挂一条常驻长订阅、一律发 reqId 为空的全局帧（见 gateway.mjs
     的 watchSubagentLifecycle），这里只按 type 过滤，不看 reqId，永不退订（进程级）。 */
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
  /* ── 内置能力（Agent 指示 · 内置技能）：设置 →「内置能力」那一页 ──
     list     ：清单 + 每项生效正文 / 来源（override / source / default）+ 作者态
     save/reset：把某一段写进覆盖层（%APPDATA%\pipeline-console\builtin-overrides\）
     writeSource：作者（ms2308 + 找得到可写源码根）把当前正文写回源码（agent-prompts/<id>.md
                  / 技能 SKILL.md），写前自动备份；写成功后这一条就成了全应用的默认
     技能侧：builtinSkill* 是内置 SKILL.md 的覆盖层读写、源码默认正文与写回 */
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
  /* ── MCP 服务端（第三方客户端接进来操作 MTNode，见 mcp-server.js / docs/mcp-server.md）──
     主进程是服务端与执行调度的唯一入口；渲染层只出「执行桥」：
       mcpStatus / mcpSetEnabled / mcpResetToken / mcpSetClientId：面板读写（开关、令牌、客户端标识）
       mcpSelfTest：自检探针（自己走一遍 initialize → tools/list → 一次真读数）
       mcpAudit / mcpCapture：最近调用与原始 JSON-RPC 抓包（抓包需在面板里显式打开）
       mcpInteract：**执行回执**——渲染层跑完一帧后把结果交回主进程
    事件侧走 mcp:event：{id, sessionId, clientId, op, params, write}，由 mcp-bridge.js 消费。 */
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
  /* ── Blender 本地插件（应用插件 kind blender，id blender-local）────────────────
     宿主 = blender/main-blender.js。控制台窗自己那份桥在 blender/preload-blender.js；
     这一组是**主窗口**要的：卡片状态 / 打开关闭控制台 / 启用停用（= 拉起或关掉插件那只 Blender）。
     安装与卸载都走通用安装窗（mtnodeInstall*），这里不另开安装口。 */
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

  /* ── appHost 宿主桥：应用中心窗口 / 插件窗口 → 主进程 → **渲染层执行** ─────────
     app-host-bridge.js 把调用推成 {id, op, params}，renderer/app-apphost-bridge.js 执行完
     用 appHostReply 交回结果（画布真源与会话运行态只在渲染层，主进程不碰它们）。
     appHostStream：agent 一轮的流式事件 → 主进程 → 发起调用的那只应用窗口。 */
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

  /* ── 应用宿主（apps-store.js）：用户自建应用的根目录 / 云端目录 / 安装·更新·卸载 /
        导出 zip / 变更探测 / 独立窗口。
        **两套根**（下载的应用与开发的应用严格分开，删一个不误删另一个）：
          · kind='down' 下载根 → config.json 的 apps.installDir（老键名沿用）
          · kind='dev'  项目根 → config.json 的 apps.projectDir
        **路径可在界面上改（本轮需求）**：默认库 = <数据目录>\\apps、开发 = <数据目录>\\apps-dev，
        目录设置窗里每行有「修改」+「打开」两枚按钮 —— 修改走 appsRootPick（系统选目录框）或
        appsRootSet（给绝对路径），两者都可带 moveApps:true 表示「把旧目录里那一类应用一起搬过去」。
        老机器 config.json 里手改过的根**仍生效**（主进程 rootPathOf 优先读配置，行为不变）。
        不给 kind 一律按下载根（老调用点逐字不变）；解析结果落在应用目录内一律拒绝。
        应用窗口**内部**的桥另有一份：preload-app.js 的 window.appHost（无画布 / 无文件系统 /
        无账号 token），与本表互不重叠。 */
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
  /* 轻表（首帧）：与 appsList 同形，但**不含**体积 / 文件数 / 核心文件 / zip 哈希这些要递归
     目录或整读包才算得出的字段（每条带 detailPending:true 标明「还没算」）。
     opts.cache !== false 时优先回磁盘上的轻表缓存（fromCache:true），渲染层随后再问一次
     实时的轻表并原地刷新（见 renderer/app-apps.js 的两段绘制）。 */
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
  /* 二次开发 = **复制到开发目录**（本轮口径）：把「库」目录里那一份复制一份到项目根，库里的原件
     原地不动（两份互不影响）。opts.mode = 'overwrite' 时先整目录备份到 <数据目录>/merge-backups
     再整份接替；不给 mode 且目标已存在 → { ok:false, code:'exists' }（一个字节都不动），
     由界面问「覆盖 / 交给 AI 合并」。回 { ok, id, mode, from, dir, backupDir, files, kept }。 */
  appsCopyToDev: (id, opts) =>
    ipcRenderer.invoke('apps:copyToDev', Object.assign({ id }, opts || {})),  /* 云端条目元数据 → 本机**所有同 id 副本**（下载根 + 项目根两边都写；与 appsSetMeta 是两条
     独立通道，语义不重叠）：meta = { title?, description?, tags? } —— 只写传了的键，
     title 同一个值同时进 app.json 的 title 与 name；icon / dev / forkOf / capabilities / version
     一律不写（本机自己的事）。回 { ok, id, synced, missing, patched, results:[{ dir, kind, ok, error? }] }
     —— 单条写失败不抛（记进该条 error），全失败仍 ok:true，由渲染层按 results 提示。 */
  appsSyncCloudMeta: (id, meta) => ipcRenderer.invoke('apps:syncCloudMeta', Object.assign({ id }, meta || {})),
  /* 设计风格（新建时选 / 开发页换）：styles() 回清单（含预览图 data URL）+ 默认项，
     setStyle 按所选风格重写应用目录的入口页（契约见 templates/app-default/STYLES.md）。
     不传 preview:false 时带预览图；渲染层只在真开浮层时才要它。 */
  appsStyles: (opts) => ipcRenderer.invoke('apps:styles', opts || {}),
  appsSetStyle: (id, style) => ipcRenderer.invoke('apps:setStyle', { id, style }),
  /* 应用能力位（app.json 的 capabilities：textInput 文字输入 / showDictate 显示听写条 /
     imageGen 图像生成）：get 回 { ok, capabilities, list }；set 只写声明 —— **不碰入口页**，
     换 `textInput` 会补 / 撤应用目录里的 speech.js + speech.css；关掉 `showDictate` 后听写条
     由宿主注入闸门按声明决定，下次打开应用窗口生效。
     kind（'dev' / 'down'，可选）＝**改哪一套根下那一份**：同 id 在下载根与项目根各有一份时，
     开发页要点名 dev（否则能力位写到下载副本上）。 */
  appsCapabilitiesGet: (id, kind) =>
    ipcRenderer.invoke('apps:capabilitiesGet', kind ? { id, kind } : { id }),
  appsCapabilitiesSet: (id, capabilities, opts) =>
    ipcRenderer.invoke('apps:capabilitiesSet', Object.assign({ id, capabilities }, opts || {})),
  /* 只清一次存量入口页里旧版内联的听写段（打开「应用设置」窗时静默调）：不写声明、不动别的 */
  appsCapabilitiesCleanEntry: (id, kind) =>
    ipcRenderer.invoke('apps:capabilitiesCleanEntry', kind ? { id, kind } : { id }),
  appsCatalog: () => ipcRenderer.invoke('apps:catalog'),
  /* 安装 / 更新：同名目录已存在且没给 mode 时回三态
     { ok:false, conflict:true, choices:['overwrite','rename','cancel'], existing }，由界面弹窗；
     用户选完再带 mode='overwrite' | 'rename' 调一次（'cancel' 只关窗，不调）。
     version 非空 = 只下那一版（应用中心版本树里点某一版，见 docs/apps-market.md §七）。
     ownerId 非空 = 只下**那个作者的分支**（同 id 多作者，缺省 = 主干；见 §十）。 */
  appsInstall: (id, mode, version, ownerId) =>
    ipcRenderer.invoke('apps:install', { id, mode: mode || '', version: version || '', ownerId: ownerId || '' }),
  /* 删除该应用：**按类型两种语义**（用户口径：删一个绝不误删另一个）——
     · 下载的（kind='down'）：真删自己在下载根下的子文件夹 + 它自己那一棵数据
       <数据目录>/apps-data/downloaded/<id>/；项目根与 apps-data/dev/ 一个字节都不动。
     · 开发的（kind='dev'）：**只移除登记**，必须显式传 force:'dev_remove'，否则回 dev_keep_files；
       磁盘上的项目文件夹原样保留（要删文件由用户自己在资源管理器里删）。 */
  appsUninstall: (id, force, kind) =>
    ipcRenderer.invoke('apps:uninstall', { id, force: force || '', kind: kind || '' }),
  /* 删除应用（本轮需求：内容与画布一同进回收站）：**应用目录**整份送系统回收站（开发中的应用
     也真删，与上面「卸载」的「只移除登记」区分开）；kind 点名删哪一套根那一份，不点名时
     开发目录优先。画布那一半由渲染层走 wfDelete 一并处理；app 数据 / 会话 / storage 保留。
     回收站不可用时拒绝（回 code:'trash_failed'），不做物理删。 */
  appsDelete: (id, kind) =>
    ipcRenderer.invoke('apps:delete', { id, kind: kind || '' }),
  /* 本机多版本（docs/apps-market.md §九；应用详情对话窗的「本机版本」块走这两个）：
     versions = 只读台账 —— 回 { ok, id, installed, dev, version, source, installedAt,
       versions:[{ version, source, sha256, bytes, slot:'cur'|'prev', current }], canRollback, prev }；
       载荷不落盘，所以这里只有「哪一版、从哪来」，没有历史包。
     rollback = 把目标那一版**按台账来源重新下载**并换进来（地址过白名单 + sha256 校验；
       进度仍走 onAppsProgress 的 apps:progress 事件）。失败如实回 gone（本机自建 / 云端已下架）/
       bad_source（地址不在允许来源）等码，绝不静默降级成装最新版。 */
  appsVersions: (id, kind) => ipcRenderer.invoke('apps:versions', { id, kind: kind || '' }),
  appsRollback: (id, version) => ipcRenderer.invoke('apps:rollback', { id, version: version || '' }),
  /* 应用版本合并（对方那一版 → 我本机开发中的那一支；口径见 app-branch-merge.js 的文件头）：
     mergeInfo = 这个 id 在不在本机开发目录 → { ok, dev, dir, version, pending }（入口露不露读它，
       pending = 上次拉取留下的暂存目录，界面据此提示「会先清掉它」）；
     mergePull = 拉对方那一版到暂存目录 + 合并前整目录备份 + 文件级差异清单（**不写开发目录**）→
       { ok, appId, dir, staging, myVersion, their:{ownerId,author,version,note}, files:[{rel,kind,binary,…}],
         counts, backupDir, backupFiles }；
     mergeNote = app.json 的唯一写者（补一条 merges 留痕；版本号默认不动）；
     mergeEnd  = 收尾检查（Agent 写了 .merge-done.json 才落留痕 + 清暂存，否则什么都不做）。
     四个都只回回执：渲染层不下载、不解包、不碰文件系统。 */
  appsMergeInfo: (id) => ipcRenderer.invoke('apps:mergeInfo', { id }),
  appsMergePull: (id, ownerId, version) =>
    ipcRenderer.invoke('apps:mergePull', { id, ownerId: ownerId || '', version: version || '' }),
  appsMergeNote: (arg) => ipcRenderer.invoke('apps:mergeNote', arg || {}),
  appsMergeEnd: (id, staging) =>
    ipcRenderer.invoke('apps:mergeEnd', { id: id || '', staging: staging || '' }),
  /* 合并收尾（主进程的看门狗看到 Agent 的结束声明后推）：{ appId, declared, removed, their, files, version } */
  /* 应用版本「完全替换」（本轮需求 · 与合并并列的第二条路，**不经过 Agent**）：
     replaceInfo = 本机这一份的现状 + 这次要删什么 / 留什么（界面照它写后果文案）→
       { ok, dev, dir, myVersion, staging, pending, keeps:["apps-data"], deletes:[...], appWindowOpen }；
     replaceWithBranch = 真做：先请那个应用的独立窗口退出（关不掉就中止、什么都不动）→
       备份（旧应用目录 + 旧画布 + 资产）→ 旧画布进本机回收站 → 整目录换成对方那一版 →
       铺新画布（对方包里的 .mtnodes；缺档 / 坏档则建同名空画布）→ 清合并尾巴 →
       { ok, version, backupDir, canvas:{kind:"theirs"|"empty"}, purged, … }。
     两个都只回回执：渲染层不下载、不解包、不碰文件系统。口径见 app-branch-replace.js。 */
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
  /* 上架窗（renderer/app-publish.js）：拍该应用自己的窗口（回 { ok, path, bytes, width, height }）；
     再把**现打的一份** zip 读回 base64（回 { ok, base64, sha256, bytes, version, name, path, excluded }）。
     两者都只回回执，渲染层不碰文件系统、不自己拼路径。
     （appsExportZip 已下线：上架只打这**一趟**包 —— 同一份 buffer 既转 base64 又算 sha256，
       不会再出现「两趟包 sha256 不一致」的中止；见 apps-store.js 的 readPackBase64。） */
  appsShotWindow: (id) => ipcRenderer.invoke('apps:shotWindow', { id }),
  appsReadZipBase64: (id) => ipcRenderer.invoke('apps:readZipBase64', { id }),
  appsProbeChanges: () => ipcRenderer.invoke('apps:probeChanges'),
  /* 开发页（renderer/app-apps-dev.js）预览：回 { ok, url, entry, dir, files, bytes, mtimeMs }
     —— url = mtnode-preview://<appId>/<entry>（主进程注册的标准协议，同源解析相对资源、
     响应给 HTML 注入页面状态小助手，供重载预览时存 / 恢复页面状态）；
     快照（文件数 / 字节 / 最新 mtime）供每轮开发结束后判断要不要重载预览。 */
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
  /* ── 预览态宿主桥（本轮需求：开发页中栏的预览 iframe 也能连入 MTNode）──
     预览页没有 preload（window.appHost 本来是 undefined），所以那座桥是**三层**：
     预览页里的注入小助手（apps-store.js 的 PREVIEW_BRIDGE）↔ 开发页中继 ↔ 这里这几条通道。
     主进程按「预览租约」（appId + 每帧一枚 token）认应用，走**与独立窗口逐字同一条**宿主实现；
     只有主窗口能登记租约（应用窗口 / 别处一律 not_main）。 */
  appsPreviewRegister: (arg) => ipcRenderer.invoke('apps:previewRegister', arg || {}),
  appsPreviewRelease: (arg) => ipcRenderer.invoke('apps:previewRelease', arg || {}),
  appsPreviewCall: (arg) => ipcRenderer.invoke('apps:previewCall', arg || {}),
  /* ── 应用节点（画布上的 kind appnode）──
     节点把某个应用钉在画布上，页面是 mtnode-preview:// 的一只 iframe（没有 preload），
     所以页面自己拿不到 api：能力经「页面桥 → 渲染层 app-appnode.js → 这里」三层回来。
     这几条只给应用节点用（可绑清单 / 解析 / 数据根 / 工作目录内文件），见 apps-node-store.js。 */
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
  /* 应用数据目录（应用中心库页 / 开发页）：打开这个应用的数据文件夹
     （默认 <数据目录>/apps-data/<id>/，用户改过数据文件夹则是他选的那个）——
     库 / 开发页每张卡片右侧那颗 📂 走它；回 { ok, dir } 或一句失败。
     改数据文件夹位置有两条等价入口：应用窗口里（preload-app.js 的 appHost.dataDirGet /
     dataDirPick / dataDirOpen / dataDirReset → apps:hostDataDir*）与「应用设置」窗里的
     「数据目录 · 修改」（appsDataDirPick → apps:dataDirPick，同一条 pickAppDataDir 实现）。 */
  appsDataOpen: (id, kind) => ipcRenderer.invoke('apps:dataOpen', { id, kind: kind || '' }),
  /* 「应用设置」窗里那两枚「修改」（渲染层只拿回执，选目录框与搬动都在主进程）：
     appDirPick = 换**应用文件夹**：应用在列表 / 预览 / 数据里一律按 <根>\<应用 id>\ 认
       （只扫两套根的**直接子目录**），所以可选的落点就是这两套根本身 —— to 传根名
       （'dev' / 'down'）或那套根的绝对路径；别处回 code:'not_a_root'。一律整份搬过去
       （旧目录清空），目标已有同名目录回 code:'exists'（不覆盖）；搬之前会先关掉它已打开的
       独立窗口。回 { ok, id, from, to, kind, sameRoot, closed, leftover }。
     dataDirPick = 换**数据目录**：与独立窗口里 appHost.dataDirPick 逐字同源（系统选目录框 +
       只认用户亲自选的那一次 + 写本机配置指针），旧数据原地不动，不给「恢复默认」。
       回 { ok, id, dir, def:false, root }。 */
  appsAppDirPick: (id, kind, to) =>
    ipcRenderer.invoke('apps:appDirPick', { id, kind: kind || '', to: to || '' }),
  appsDataDirPick: (id, kind) => ipcRenderer.invoke('apps:dataDirPick', { id, kind: kind || '' }),
  /* 改**应用 id**（「应用设置」窗里那一行「应用 id · 修改」）：id 就是应用文件夹名，
     所以这一步在主进程里一次改到位 —— 目录改名 + app.json 的 id + 数据根（含 data.json）+
     apps-models.json 的键 + 按 id 的缓存，任何一步失败都回滚，见 apps-store.js 的 changeAppId。
     回 { ok, from, to, dir, root, kind, dataDir, canvasId, closed, leftover, movedData, warnings[] }；
     失败按 code 分支：bad_id / exists / running / move_failed / manifest_failed / data_failed。
     **画布与会话归属**不在主进程：调用方拿到 ok 后自己走 app-app-flow.js 的 appIdChangeFollow。 */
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

  /* ── 快捷会话小窗（mini-chat-window.js 那只独立 BrowserWindow，全局唯一）──
     主窗口这一侧只有「接请求 → 执行 → 回结果」与「把状态推过去」两条：
       · onMiniChatReq：小窗的 state / select / newSession / send / stop / goto 全交给渲染层执行
         （agent 运行态只在这里），实现见 renderer/app-mini-chat-host.js 文件头；
       · miniChatPush：会话列表 / 最后一条 AI 回复 / 运行态变了就推一拍；
       · miniChatOpen：左下角入口按钮打开（或聚焦）那只唯一的小窗；
       · miniChatToggle：窗内 F1 用（renderer/app-status-keys.js）—— 开着就关、没开就开到
         鼠标位置（主进程那条 toggle 是唯一实现，渲染层不自己记开合状态）；
       · onMiniChatVisibility：小窗开了 / 关了 —— 渲染层据此启停推送循环（关掉即停，不空转）。 */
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

  /* ── 内嵌 webview 的总开关（只两条，不含任何窗口级 API）──
     真正拦挂载的是主进程 main.js 的 will-attach-webview 白名单（只认
     chat.deepseek.com + persist:deepseek，并剥掉 guest 的 preload）。
     这里只让渲染层能把这个开关关掉 / 打开：不需要内嵌页时关掉，之后任何
     <webview> 挂载都被主进程直接拒掉；默认开（见 main.js 的 webviewAttachAllowed）。 */
  webviewGetEnabled: () => ipcRenderer.invoke('webview:getEnabled'),
  webviewSetEnabled: (on) => ipcRenderer.invoke('webview:setEnabled', !!on),

  /* ── 应用窗口转发过来的 F2 / F3 / F4 ──
     在应用窗口（mt-tex 等）里按这几颗键，由 preload-app 注入的 renderer/app-hotkeys.js
     判键 → 主进程 hostkey:run → 这里（"status:hotkey"）。主窗渲染层收到后走
     renderer/app-status-keys.js 的同一个 press，动作与「在主窗里自己按一次」完全一致。
     为什么要绕这一圈：应用窗口是另一只 BrowserWindow，主窗那份判键脚本不在里面。 */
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
  /* ── 内嵌页里的窗内热键（只一条：F2）──
     焦点在 chat.deepseek.com 那只 guest 里时，F1–F4 的判键拿不到键 ——
     主进程在 guest 的 before-input-event 上截下 F2 并从 'deepseek:hotkey' 转过来，
     渲染层据此开 / 合 DeepSeek 抽屉（与状态栏那颗按钮、主窗窗内 F2 同一份 toggle）。 */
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
});
