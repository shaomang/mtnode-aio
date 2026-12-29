// Main-process adapter for the MTNode agent gateway.
//
// This module speaks ONLY the mtnode-owned line-delimited JSON protocol
// documented in ../DESIGN.md. It never imports dsh code: dsh release churn
// is absorbed by dsh/gateway/gateway.mjs, so a dsh upgrade does not touch
// this file, main.js, preload.js, or app.js.

'use strict'

const { spawn } = require('child_process')
const crypto = require('crypto')
const { createInterface } = require('readline')
const { app } = require('electron')
const path = require('path')
const fs = require('fs')
const {
  syncMtnodeAgentSkills,
  mtnodeAgentSkillIndex,
  getMtnodeAgentSkill,
} = require('../mtnode-agent-skills-lib.js')
const {
  NODE_MIN_VERSION,
  resolveDshNode,
  resetDshNodeCache,
  managedNodeStatus,
  installManagedNode,
  translateRuntimeReject,
  ensureGatewayRoot,
  repairGatewayRoot,
} = require('../dsh-node.js')
/* 国内镜像源单一真源（npm registry 等）：见仓库根 cn-mirrors.js */
const mirrors = require('../cn-mirrors.js')

/**
 * 插件安装专用 skill：同步到 dsh-home 供 Agent 调用，但不进入用户技能列表/工坊。
 * 真源一律是仓库根 `skills/<name>/SKILL.md`（各后端宿主目录不再留副本，
 * 否则改一处漏一处，Agent 拿到的就是旧提示词）。
 */
const INSTALL_SKILL_SOURCES = {
  'minimax-h3-install': path.join(__dirname, '..', 'skills', 'minimax-h3-install', 'SKILL.md'),
  'breeze-tts-local-install': path.join(__dirname, '..', 'skills', 'breeze-tts-local-install', 'SKILL.md'),
  'llama-local-install': path.join(__dirname, '..', 'skills', 'llama-local-install', 'SKILL.md'),
  'remotion-local-install': path.join(__dirname, '..', 'skills', 'remotion-local-install', 'SKILL.md'),
  /* Paseo 手机接管（应用插件 paseo-remote）：后端是官方 npm 包 @getpaseo/cli，
     修的是「CLI 找不到 / relay 关着 / daemon 起不来 / provider 没生效」这类现场 */
  'paseo-remote-install': path.join(__dirname, '..', 'skills', 'paseo-remote-install', 'SKILL.md'),
  /* InfiniteTalk 数字人（应用插件 infinitetalk-local）：修的是「ComfyUI / venv / SageAttention / Wan2.1 权重」
     这类现场；它的安装目录与 H3 完全隔离，SKILL 里写明逐层判据 */
  'infinitetalk-local-install': path.join(__dirname, '..', 'skills', 'infinitetalk-local-install', 'SKILL.md'),
  /* SoulX 实时数字人（应用插件 soulxflashhead-local）：修的是「flash-attn / cu128 torch / Model_Lite 权重 /
     真实流式基准」这类现场；硬门槛（flash-attn 装不上即失败）与实时口径都写在 SKILL 里 */
  'soulx-flashhead-local-install': path.join(__dirname, '..', 'skills', 'soulx-flashhead-local-install', 'SKILL.md'),
  'office-local-install': path.join(__dirname, '..', 'skills', 'office-local-install', 'SKILL.md'),
}
const INSTALL_SKILL_NAMES = new Set(Object.keys(INSTALL_SKILL_SOURCES))

/* 已下线的「按需安装」技能：正文只留仓库（skills/<名>/SKILL.md 仍在，是维护者查的真源），
   **不再随包、也不再同步进 DSH_HOME/skills** —— 模型那侧（引擎按 dsh-home/skills 发现技能）
   因此看不到它。为什么下线：gateway-capability-install 教的是「按精确版本把剪掉的网关依赖
   npm add 进网关树」，属仓库维护动作，且它引用的 docs/app-size-audit.md /
   docs/app-deps-capability.json 都不随包（在用户机上是一条断链）；留在模型手边等于多一条
   「往运行时的 node_modules 装代码」的现成配方。打包侧同步用 build.json 的
   `!skills/gateway-capability-install/**` 取反。 */
const RETIRED_INSTALL_SKILLS = ['gateway-capability-install']

/** 技能正文内容指纹（十六进制 sha256，与 ext-repo/build.mjs 的目录字段同算法）。
 *  用途：在线目录 / 工坊按「已安装 vs 远端」判是否有更新 —— 只看 version 的旧口径
 *  漏掉了「同版本号改了正文」，用户就永远拿不到新版提示词技能。 */
function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex')
}

/* 统一 Node：网关与 dsh 运行时共用一个 node —— SDK 客户端把运行时子进程写死成
   `command: process.execPath`（@deepseek-ai/dsh-sdk-client 的 resolveDshLaunch），
   所以**网关自己必须是真 Node**，否则运行时仍以 Electron 指纹起机，被 dsh 0.2 的内核
   直接拒绝（`unsupported Electron runtime fingerprint`，界面表现为「dsh 网关已退出」）。
   本机真 Node 的解析与托管安装见 ../dsh-node.js（装在数据目录，不进应用目录）。 */
/* 打包后 gateway(含 cordis.yml 与 node_modules)不再是 resources/dsh/gateway 那棵散树，
   而是单个归档 resources/dsh/gateway-tree.mtgw；首次启动由 ../dsh-node.js 的
   ensureGatewayRoot() 解到数据目录（<dataDir>/dsh-runtime/gateway-<buildId>），之后同一
   buildId 直接复用。普通 Node 子进程读不了 asar，所以运行期必须是真实目录树 —— 解包后
   的路径就是真实路径（原生 .node 与动态 require 都不经过任何打包器分析）。
   因此这里是**函数而不是常量**：要等 dataDir 才知道解包落在哪。 */
function gatewayPath(dataDir, log) {
  const root = ensureGatewayRoot({
    dataDir: dataDir || '',
    log: typeof log === 'function' ? log : undefined,
    packaged: app.isPackaged,
  })
  return path.join(root.dir, 'gateway.mjs')
}

/** 网关目录的解析结果（诊断用：来源 / buildId / 是否刚解包） */
function gatewayRoot(dataDir, log) {
  return ensureGatewayRoot({
    dataDir: dataDir || '',
    log: typeof log === 'function' ? log : undefined,
    packaged: app.isPackaged,
  })
}

/* dsh 内核版本（会话左栏「DeepSeek Harness」后面那枚版本号读的就是它）。
   真源 = 网关树里 @deepseek-ai/dsh 的 package.json（与 gateway.mjs 的 RUNTIME_BIN
   用 require.resolve('@deepseek-ai/dsh/package.json') 解析到的是同一个包，也与
   scripts/app-deps-check.mjs 的运行时入口判定同源）。dev 与打包两种布局都从
   网关目录推出来，所以只有一处路径知识。
   读不到就回空串 —— 界面宁可不显示版本，也绝不编一个。 */
let kernelVersionCache = ''
let kernelVersionProbed = false
function dshKernelVersion(dataDir) {
  if (kernelVersionProbed) return kernelVersionCache
  kernelVersionProbed = true
  try {
    const manifest = path.join(path.dirname(gatewayPath(dataDir)), 'node_modules', '@deepseek-ai', 'dsh', 'package.json')
    const v = String(JSON.parse(fs.readFileSync(manifest, 'utf8')).version || '').trim()
    if (v) kernelVersionCache = v
  } catch { /* 依赖还没装 / 打包缺包：留空 */ }
  return kernelVersionCache
}

function createDshAdapter(opts) {
  const { dataDir, errLog, log } = opts
  const appRoot = opts.appRoot || path.join(__dirname, '..')
  const dshHome = path.join(dataDir, 'dsh-home')
  /* 内置技能树的源目录：有**可写源码根**就用它，否则退回 appRoot。
     为什么不能直接用 appRoot：打包态 appRoot 在 app.asar 里，而作者（ms2308）跑的就是
     dist\win-unpacked 那份 exe —— 他在设置里「覆盖到源码」写的是磁盘上的 SKILL.md，
     若这里仍从 asar 拷贝，写回来的正文永远同步不进 dsh-home（症状：写了没生效）。
     判定口径与 agent-prompts-lib 的 contentRoot 完全同一份。 */
  const skillsSourceRoot = (() => {
    try {
      const r = require('../agent-prompts-lib.js').contentRoot({
        appRoot,
        execPath: process.execPath,
      })
      return r || appRoot
    } catch {
      return appRoot
    }
  })()

  let child = null
  let rl = null
  let nextId = 1
  let booting = null
  let closed = false
  const pending = new Map()
  const activeRuns = new Set()
  const activeRunMeta = new Map()
  const replayingRuns = new Set()
  /* 本适配器见过「已要求暂停」的那一轮：reqId -> {at, cancelTag}。
     pause 是同步往返：宿主这一跳 30s 超时、或网关那 10s 没回音时，暂停很可能已经落地
     （运行时收到 pause 就在同一拍 abort 收尾，那一轮随之从网关在途表消失）。
     这时用户再点一次「暂停」不该看到失败 —— 同一条在途轮直接回 ok + idempotent。
     随该轮 done 事件删除，所以按 cancelTag 兜底匹配也只可能命中「还没收尾」的那一轮
     （只给了 cancelTag、没给 reqId 的调用就是这么个情形）；整表上限兜底，网关退出即清空。 */
  const pausedReqIds = new Map()
  const PAUSED_REQS_MAX = 512
  const onEvent = opts.onEvent || (() => {})

  /* ── Node 运行时（见文件顶注与 dsh/DESIGN.md「Node 运行时」）─────────────
     nodeRuntime.info    本进程当前选定的 node（真 Node 或 Electron 回退）
     nodeRuntime.fallback = 只能拿到 Electron 自带 Node（dsh 0.2 必错）
     回退时**后台自动装托管 Node**，装好且没有在途轮就把网关收掉 —— 下一次请求用真 Node 冷起。 */
  const nodeRuntime = { info: null, installing: false, installed: false, error: '' }

  function nodeEnvFor(info, env) {
    if (info && info.electron) env.ELECTRON_RUN_AS_NODE = '1'
    else delete env.ELECTRON_RUN_AS_NODE
    /* 用户环境里的 NODE_OPTIONS 会改掉网关/运行时的启动参数，一律不带 */
    delete env.NODE_OPTIONS
    return env
  }

  function ensureNodeInfo() {
    const info = resolveDshNode({ dataDir, log })
    nodeRuntime.info = info
    if (info.fallback) startManagedNodeInstall()
    return info
  }

  function startManagedNodeInstall() {
    if (nodeRuntime.installing || nodeRuntime.installed) return
    nodeRuntime.installing = true
    nodeRuntime.error = ''
    log('dsh node: 本机没有可用的真 Node，开始后台安装托管 Node（见 dsh-node.js）')
    installManagedNode({ dataDir, log })
      .then((r) => {
        nodeRuntime.installing = false
        if (!r || !r.ok) {
          nodeRuntime.error = (r && r.error) || 'unknown'
          log('dsh node: 托管 Node 安装失败：' + nodeRuntime.error)
          return
        }
        nodeRuntime.installed = true
        nodeRuntime.info = { bin: r.bin, source: 'managed', version: r.version, electron: false, fallback: false, rejected: [] }
        resetDshNodeCache()
        log('dsh node: 托管 Node ' + r.version + ' 已就绪 → ' + r.bin)
        /* 引擎自愈：没有在途轮就收掉网关，下一次请求用真 Node 冷起（有在途轮则不打断用户） */
        if (child && activeRuns.size === 0) {
          log('dsh node: 收掉旧网关，下次请求用真 Node 重启')
          try { child.kill() } catch {}
        }
      })
      .catch((e) => {
        nodeRuntime.installing = false
        nodeRuntime.error = (e && e.message) || String(e)
        log('dsh node: 托管 Node 安装异常：' + nodeRuntime.error)
      })
  }

  const RUNTIME_REJECT_ERR_RE = /unsupported Electron runtime fingerprint|node-addon-require-builtin unsupported|host preparation failed/i
  const RUNTIME_MODULE_CRASH_RE = /node:internal\/modules\/cjs\/loader|Cannot find module|MODULE_NOT_FOUND|ERR_MODULE_NOT_FOUND|Cannot find package/i

  function isGatewayModuleCrashEvent(ev) {
    if (!ev || ev.type !== 'error' || !ev.data) return false
    const msg = String(ev.data.message || '')
    if (RUNTIME_REJECT_ERR_RE.test(msg)) return false
    if (ev.data.runtimeRepairable === 'module_not_found') return true
    return /dsh profile "sdk"|JSON-RPC input closed/i.test(msg) && RUNTIME_MODULE_CRASH_RE.test(msg)
  }

  async function selfHealAndReplayRun(reqId, meta, origErrMsg, healOpts) {
    const inPlaceOnly = !!(healOpts && healOpts.inPlaceOnly)
    const packaged = opts.packaged !== undefined ? !!opts.packaged : app.isPackaged
    log('[dsh-self-heal] 检测到运行时模块加载异常，尝试' + (inPlaceOnly ? '原地补齐' : '修复网关') + '并重试当前动作 reqId=' + reqId)
    /* 先优雅关闭旧网关进程并等其退出，释放 Windows 文件句柄后再修复解包目录（避免 EBUSY/EPERM） */
    if (!inPlaceOnly) {
      const oldChild = child
      booting = null
      if (oldChild && !oldChild.killed && oldChild.exitCode === null) {
        await new Promise((resolve) => {
          let done = false
          let killTimer = null
          const finish = () => {
            if (done) return
            done = true
            clearTimeout(shutdownTimer)
            if (killTimer) clearTimeout(killTimer)
            resolve()
          }
          const forceKillAndWait = () => {
            if (done) return
            if (oldChild.exitCode !== null) {
              finish()
              return
            }
            try { oldChild.kill() } catch {}
            killTimer = setTimeout(finish, 1500)
          }
          const shutdownTimer = setTimeout(forceKillAndWait, 1500)
          oldChild.once('exit', finish)
          try {
            if (!out({ id: nextId++, method: 'shutdown' })) forceKillAndWait()
          } catch {
            forceKillAndWait()
          }
        })
        await new Promise((resolve) => setTimeout(resolve, 80))
      }
    }
    let rep = null
    try {
      rep = repairGatewayRoot({
        dataDir,
        log,
        packaged,
        resourcesDir: opts.resourcesDir,
        inPlaceOnly,
      })
    } catch (err) {
      rep = { ok: false, error: (err && err.message) || String(err) }
    }
    if (!rep || !rep.ok) {
      log('[dsh-self-heal] 网关修复失败 reqId=' + reqId + '：' + ((rep && rep.error) || 'unknown'))
      replayingRuns.delete(reqId)
      activeRunMeta.delete(reqId)
      activeRuns.delete(reqId)
      onEvent({ reqId, type: 'error', data: { message: origErrMsg } })
      onEvent({ reqId, type: 'done', data: { finalResponse: '' } })
      return
    }
    const replayParams = Object.assign({}, meta.params)
    if (meta.hadOutput && meta.sessionId) {
      replayParams.resumeSession = meta.sessionId
      replayParams.systemPrompt = ''
      replayParams.input = '【系统恢复】上一动作执行期间运行时异常中断，已自动修复并重连。请在当前上下文基础上，仅继续完成刚才中断的这一个动作，不要重复已完成的部分或从头开始。'
    }
    meta.suppressing = false
    try {
      await request('run', replayParams, 30000)
      replayingRuns.delete(reqId)
      log('[dsh-self-heal] 已完成修复并重发当前动作 reqId=' + reqId)
    } catch (err) {
      replayingRuns.delete(reqId)
      activeRunMeta.delete(reqId)
      activeRuns.delete(reqId)
      const why = (err && err.message) || String(err)
      log('[dsh-self-heal] 重发当前动作失败 reqId=' + reqId + '：' + why)
      onEvent({ reqId, type: 'error', data: { message: origErrMsg } })
      onEvent({ reqId, type: 'done', data: { finalResponse: '' } })
    }
  }

  /* 网关透传的运行时启动失败：命中原生插件拒绝 Electron 指纹时，换成用户能懂、能修的说明 */
  function translateEvent(ev) {
    if (!ev || ev.type !== 'error' || !ev.data || typeof ev.data.message !== 'string') return ev
    const info = nodeRuntime.info || {}
    const t = translateRuntimeReject(ev.data.message, {
      fallback: !!info.fallback,
      installing: nodeRuntime.installing,
      installed: nodeRuntime.installed,
      version: info.version,
      bin: info.bin,
      error: nodeRuntime.error,
    })
    if (t) ev.data.message = t
    return ev
  }

  function notePausedReq(reqId, cancelTag) {
    const id = reqId == null ? '' : String(reqId).trim()
    if (!id) return
    pausedReqIds.set(id, { at: Date.now(), cancelTag: cancelTag ? String(cancelTag) : '' })
    while (pausedReqIds.size > PAUSED_REQS_MAX) {
      const oldest = pausedReqIds.keys().next().value
      if (oldest === undefined) break
      pausedReqIds.delete(oldest)
    }
  }

  /* 这一轮是否已被要求暂停：reqId 最准；只给 cancelTag 时扫表（见上面注释的口径）。 */
  function seenPausedReq(p) {
    if (p.reqId && pausedReqIds.has(p.reqId)) return true
    if (!p.cancelTag) return false
    for (const e of pausedReqIds.values()) if (e.cancelTag && e.cancelTag === p.cancelTag) return true
    return false
  }

  /* 往网关 stdin 写一帧。**网关刚死时这一帧绝不能打崩主进程** —— 真机崩过一次：
     网关因 SDK 握手超时 exit 1，宿主这一帧的 write 以 EPIPE 形式异步派发 'error'
     事件，没有监听者就是进程级未捕获异常（弹崩溃报告）。所以这里有三道闸：
       ① 先判子进程与 stdin 还活着（killed / exitCode / destroyed）；
       ② 写入失败在回执里就地判掉对应请求（reqId 给了才判），并让在途表跟着清；
       ③ child.stdin 挂 'error'（见 startGateway）兜住异步 in-flight 的写入失败。
     返回 true = 这一帧交出去了（不代表网关一定处理）；false = 没交出去。 */
  function out(msg, reqId) {
    const stdin = child && child.stdin
    if (!child || !stdin || stdin.destroyed || child.killed || child.exitCode !== null) return false
    let payload
    try { payload = JSON.stringify(msg) + '\n' } catch { return false }
    const onBroken = (err) => {
      const why = (err && err.message) || String(err || 'EPIPE')
      noteStdinBroken(why)
      if (reqId !== undefined && reqId !== null) failReq(reqId, 'dsh 网关连接已断开:' + why)
      else failPending('dsh 网关连接已断开:' + why)
    }
    try {
      stdin.write(payload, (err) => { if (err) onBroken(err) })
      return true
    } catch (err) {
      onBroken(err)
      return false
    }
  }

  /* stdin 已断：只记一次日志（网关半路死掉时会有连串写入失败，别刷屏） */
  let stdinBrokenLogged = false
  function noteStdinBroken(why) {
    if (stdinBrokenLogged) return
    stdinBrokenLogged = true
    errLog('dsh gateway stdin 已断开（后续写入不再尝试）: ' + why)
  }

  /* 判掉一条在途请求（不存在就什么都不做，避免 exit / stdin 两条路径重复拒绝） */
  function failReq(reqId, reason) {
    const p = pending.get(reqId)
    if (!p) return
    pending.delete(reqId)
    clearTimeout(p.timer)
    p.reject(new Error(reason))
  }

  async function startGateway() {
    if (child && !child.killed && child.exitCode === null) return
    const nodeInfo = ensureNodeInfo()
    const node = nodeInfo.bin
    /* 网关目录 = 随包归档解出来的真实目录（打包态）或仓库树（开发态）。
       解包失败不在这里抛：把原因写进日志 + 判掉在途请求，主进程照常活着。 */
    const gwRoot = gatewayRoot(dataDir, log)
    const gwPath = path.join(gwRoot.dir, 'gateway.mjs')
    if (!gwRoot.ok || !fs.existsSync(gwPath)) {
      const why = gwRoot.error || ('找不到网关入口 ' + gwPath)
      errLog('dsh 网关不可用：' + why)
      failPending('dsh 网关不可用：' + why)
      return
    }
    fs.mkdirSync(dshHome, { recursive: true })
    const env = nodeEnvFor(nodeInfo, { ...process.env })
    env.DSH_HOME = dshHome
    /* 国内 npm 镜像：DSH 扩展（插件 / 技能 / MCP）安装与网关补依赖都吃 npm_config_registry，
       免得走 registry.npmjs.org（用户级覆盖 = MTNODE_NPM_REGISTRY，见 ../cn-mirrors.js）。 */
    const npmRegistry = mirrors.installEnv().npm_config_registry
    env.npm_config_registry = npmRegistry
    env.NPM_CONFIG_REGISTRY = npmRegistry
    delete env.DSH_SESSION_ID
    delete env.DSH_SESSION_JSONL
    delete env.DSH_WEB_URL
    delete env.DSH_SHELL
    log('dsh gateway spawn: ' + node + ' ' + gwPath
      + ' [node ' + (nodeInfo.version || '?') + ' · ' + nodeInfo.source + ']'
      + ' [gateway ' + gwRoot.source + (gwRoot.buildId ? ' · ' + gwRoot.buildId : '')
      + (gwRoot.reused ? ' · 复用已解包' : '') + ']')
    child = spawn(node, [gwPath], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env,
      windowsHide: true,
    })
    const proc = child
    /* 新网关：重置「stdin 已断」记账 */
    stdinBrokenLogged = false
    /* 三条 stdio 流的 'error' 都必须有人接：网关半路死掉时已排队/在飞的写入会以
       EPIPE（或 ERR_STREAM_DESTROYED）异步派发过来，没有监听者就是进程级未捕获异常
       —— 主进程直接崩、弹崩溃报告（真机 2026-10-03 07:42 那次就是这么崩的）。
       stdin 断开 = 这一轮所有在途请求都废了，就地判失败让渲染层拿到可读错误。 */
    child.stdin.on('error', (err) => {
      const why = (err && err.message) || String(err)
      noteStdinBroken(why)
      failPending('dsh 网关连接已断开:' + why)
    })
    child.stdout.on('error', (err) => {
      log('dsh gateway stdout error: ' + ((err && err.message) || err))
    })
    child.stderr.on('error', (err) => {
      log('dsh gateway stderr error: ' + ((err && err.message) || err))
    })
    rl = createInterface({ input: child.stdout, crlfDelay: Infinity })
    const procRl = rl
    procRl.on('line', (line) => {
      const trimmed = line.trim()
      if (!trimmed) return
      let msg
      try { msg = JSON.parse(trimmed) } catch { return }
      if (msg.event) {
        const ev = msg.event
        const rid = ev.reqId
        if (ev.type === 'error' && ev.data && ev.data.message) {
          log('dsh run error [' + (rid || '-') + ']: ' + String(ev.data.message).slice(0, 1200))
        }
        const meta = rid ? activeRunMeta.get(rid) : null
        if (meta && meta.suppressing) {
          if (ev.type === 'done') return
          return
        }
        if (meta && ev.type === 'session' && ev.data && ev.data.sessionId) {
          meta.sessionId = String(ev.data.sessionId)
        }
        if (meta && (ev.type === 'text' || ev.type === 'reasoning' || ev.type === 'tool-start' || ev.type === 'tool-result')) {
          meta.hadOutput = true
        }
        if (meta && !meta.repaired && isGatewayModuleCrashEvent(ev)) {
          const isPackaged = opts.packaged !== undefined ? !!opts.packaged : app.isPackaged
          let gwMissing = false
          try { gwMissing = !fs.existsSync(gatewayPath(dataDir, log)) } catch { gwMissing = true }
          const canFullRepair = activeRuns.size <= 1 && (isPackaged || gwMissing)
          const canInPlaceRepair = activeRuns.size > 1 && isPackaged
          if (canFullRepair || canInPlaceRepair) {
            meta.repaired = true
            meta.suppressing = true
            replayingRuns.add(rid)
            void selfHealAndReplayRun(rid, meta, String(ev.data.message || ''), { inPlaceOnly: canInPlaceRepair })
            return
          }
        }
        translateEvent(msg.event)
        if (ev && ev.type === 'done' && rid) {
          activeRuns.delete(msg.event.reqId)
          pausedReqIds.delete(msg.event.reqId)
          activeRunMeta.delete(rid)
          replayingRuns.delete(rid)
        }
        onEvent(ev)
        return
      }
      if (msg.id !== undefined && pending.has(msg.id)) {
        const p = pending.get(msg.id)
        pending.delete(msg.id)
        clearTimeout(p.timer)
        if (msg.error) p.reject(new Error(msg.error))
        else p.resolve(msg.result)
      }
    })
    let errTail = ''
    child.stderr.on('data', (d) => {
      errTail = (errTail + d.toString()).slice(-4000)
      log('dsh gateway stderr: ' + d.toString().slice(0, 500))
    })
    child.on('error', (err) => {
      errLog('dsh gateway spawn error: ' + (err && err.message ? err.message : err))
      failPending('dsh 网关启动失败:' + (err && err.message ? err.message : err))
    })
    proc.on('exit', (code) => {
      log('dsh gateway exit code=' + code)
      if (errTail && code !== 0) errLog('dsh gateway exited ' + code + ': ' + errTail.slice(-1500))
      if (procRl) { try { procRl.close() } catch {} }
      /* 仅当退出的仍是当前活跃网关时才清理全局状态，避免旧进程晚退出误清已重启的新网关 */
      if (child !== proc) return
      failPending('dsh 网关已退出(code=' + code + ')')
      /* 网关消失：给所有在途 run 合成 error+done，避免渲染层永久等待（自愈重发中的轮次除外） */
      for (const reqId of Array.from(activeRuns)) {
        if (replayingRuns.has(reqId)) continue
        activeRuns.delete(reqId)
        activeRunMeta.delete(reqId)
        onEvent({ reqId, type: 'error', data: { message: '智能引擎已断开(code=' + code + ')，请重试' } })
        onEvent({ reqId, type: 'done', data: { finalResponse: '' } })
      }
      /* 引擎都没了，在途轮的暂停存根一并作废（重拉起后的轮次是全新 reqId） */
      pausedReqIds.clear()
      rl = null
      child = null
      /* 允许下次请求重新拉起网关(应用常驻期间引擎自愈) */
      booting = null
    })
  }

  function failPending(reason) {
    for (const [, p] of pending) {
      clearTimeout(p.timer)
      p.reject(new Error(reason))
    }
    pending.clear()
  }

  function request(method, params, timeoutMs) {
    if (closed) return Promise.reject(new Error('dsh 适配器已关闭'))
    booting = booting || Promise.resolve().then(() => startGateway())
    return booting.then(() => {
      if (!child) {
        return Promise.reject(new Error('dsh 网关未运行（本机需要 Node ≥' + NODE_MIN_VERSION + '，正在自动准备），稍后重试'))
      }
      const id = nextId++
      return new Promise((resolve, reject) => {
        /* 预算口径：显式给正数 = 照旧按它超时；**显式给 0 / 负数 / Infinity = 不设上限**
           （本次需求：交付「等用户回应」的那一跳与询问卡同一口径 —— 用户还没答完就不该被一个
           钟点判成失败）；完全没给 = 沿用旧默认 60 秒。不设上限也绝不悬挂：网关退出 / stdin 断
           由 failPending 立刻拒绝（见下方 child.on('exit')），本轮收尾撤卡、用户在卡上点
           「稍后 / 中断」也各有自己的出口。 */
        const budget = timeoutMs === undefined ? 60000 : Number(timeoutMs)
        const timer =
          Number.isFinite(budget) && budget > 0
            ? setTimeout(() => {
                pending.delete(id)
                reject(new Error(`dsh 请求超时:${method}`))
              }, budget)
            : null
        pending.set(id, { resolve, reject, timer })
        /* 没交出去（进程已死 / stdin 已断）就地判失败：绝不留一个等满超时的空请求，
           也绝不把 EPIPE 交给进程级异常处理 */
        if (!out({ id, method, params }, id)) {
          failReq(id, 'dsh 网关已退出，请求未发出:' + method)
        }
      })
    })
  }

  /* steer / pause 的点名参数：只透传最小字段 {reqId|cancelTag, sessionId?, 正文?}。
     网关按在途表(reqId → 那一轮的 runtime)寻址，用不上工作区，因此不像 run 那样
     补 dshHome —— 多带无关字段只会让老网关对参数形状产生误解。 */
  function inflightParams(params) {
    const p = params || {}
    const o = {}
    for (const k of ['reqId', 'cancelTag', 'sessionId']) {
      const v = p[k] == null ? '' : String(p[k]).trim()
      if (v) o[k] = v
    }
    const text = [p.text, p.content, p.input, p.message].find(
      (x) => typeof x === 'string' && x.trim(),
    )
    if (text) o.text = text
    if (Array.isArray(p.contentBlocks) && p.contentBlocks.length) o.contentBlocks = p.contentBlocks
    return o
  }

  /* 超时文案由 request() 自己铸造（`dsh 请求超时:<method>`），认它即可：
     超时 ≠ 失败 —— 那一侧的请求很可能已经生效，只是没赶上回音。 */
  function isTimeoutErr(err) {
    return /请求超时/.test(String((err && err.message) || err))
  }

  return {
    /* 网关入口（懒解析：打包态要等归档解到数据目录） */
    gatewayPath: () => gatewayPath(dataDir, log),
    gatewayRoot: () => gatewayRoot(dataDir, log),
    dshHome,

    /* 诊断 / 自检：本进程用的哪个 node、托管 Node 装没装（见 dsh/DESIGN.md「Node 运行时」） */
    nodeInfo() {
      const info = nodeRuntime.info || resolveDshNode({ dataDir, log })
      return {
        bin: info.bin,
        source: info.source,
        version: info.version,
        electron: !!info.electron,
        fallback: !!info.fallback,
        installing: nodeRuntime.installing,
        installed: nodeRuntime.installed,
        error: nodeRuntime.error,
        rejected: info.rejected || [],
        managed: managedNodeStatus(dataDir),
      }
    },

    /* 自愈入口：显式安装托管 Node（装好即清缓存，下次拉起网关生效） */
    installNode() {
      nodeRuntime.installing = true
      return installManagedNode({ dataDir, log }).then((r) => {
        nodeRuntime.installing = false
        if (r && r.ok) {
          nodeRuntime.installed = true
          resetDshNodeCache()
        } else {
          nodeRuntime.error = (r && r.error) || 'unknown'
        }
        return r
      }).catch((e) => {
        nodeRuntime.installing = false
        nodeRuntime.error = (e && e.message) || String(e)
        return { ok: false, error: nodeRuntime.error }
      })
    },

    /* 随应用启动:幂等,已运行则直接复用(避免重复运行) */
    ensureStarted() {
      if (closed) return Promise.resolve(false)
      return request('status', undefined, 30000)
        .then(() => true)
        .catch((err) => {
          log('dsh gateway ensureStarted: ' + (err && err.message ? err.message : err))
          return false
        })
    },

    /* 只读探针：网关进程是否已经在跑。**绝不因为问一句就冷启动** ——
       宿主用它挡掉「为了一条 cancel 而拉起整台网关」的纯浪费
       （BongoChat 清空会话那一下的 CPU 尖峰就是它，见 pet/standalone-main.js 的 clearCurrentSession）。 */
    isStarted() {
      return !!(child && !child.killed && child.exitCode === null)
    },

    status() {
      return request('status', undefined, 30000)
    },

    run(params) {
      // params: { reqId, workspace, input, model, maxTokens, apiKey, baseUrl, systemPrompt }
      if (!params || !params.reqId) return Promise.reject(new Error('run 需要 reqId'))
      const withHome = Object.assign({}, params, { dshHome })
      return request('run', withHome, 30000).then((res) => {
        if (res && res.accepted) {
          activeRuns.add(params.reqId)
          activeRunMeta.set(params.reqId, {
            params: withHome,
            repaired: false,
            hadOutput: false,
            sessionId: '',
            suppressing: false,
          })
        }
        return res
      })
    },

    pluginList() {
      return request('pluginList', undefined, 30000)
    },

    pluginAdd(pkg) {
      return request('pluginAdd', { pkg }, 600000)
    },

    pluginRemove(pkg) {
      return request('pluginRemove', { pkg }, 600000)
    },

    pluginSetEnabled(pkg, enabled, id) {
      return request(enabled ? 'pluginEnable' : 'pluginDisable', { pkg, id }, 120000)
    },

    mcpList() {
      return request('mcpList', undefined, 30000)
    },

    mcpAdd(cfg) {
      return request('mcpAdd', cfg, 60000)
    },

    mcpRemove(serverName) {
      return request('mcpRemove', { serverName }, 60000)
    },

    mcpSetEnabled(serverName, enabled) {
      return request('mcpSetEnabled', { serverName, enabled }, 60000)
    },

    cancel(params) {
      return request('cancel', params, 30000)
    },

    /* 中断一只子代理（运行队列那一行的 ■）：子代理是引擎里**异步**跑的后台子任务，
       父那一轮常常已经收尾，所以不能走 cancel（那会关掉整台 runtime）。
       只透传两个 id，网关按 childSessionId 找回所属 runtime 再下发给运行时侧。
       一律 resolve：失败只是「没停下来」，由界面提示，不该炸成未处理拒绝。 */
    interruptSubagent(params) {
      const p = params || {}
      const o = {}
      for (const k of ['parentSessionId', 'childSessionId']) {
        const v = p[k] == null ? '' : String(p[k]).trim()
        if (v) o[k] = v
      }
      return request('interruptSubagent', o, 30000).catch((err) => ({
        ok: false,
        reason: 'error',
        error: (err && err.message) || String(err),
      }))
    },

    /* 渲染层回答模型提问 / 审批(交互 id 由网关在事件里下发)。
       等待口径（本次需求 · 拷问共识）：**不设上限** —— 与询问卡同一条口径，回执一到就
       resolve，没到就一直等（网关侧那一问本来就是永久等待，见 gateway.mjs 的 ask()）。
       旧实现在这里给 30 秒，超时就把「用户已经答了、答案也送到了」的一次提交判成失败：
       渲染层拿到失败 → 卡不撤、浮窗不关、还弹一句「回答失败」，用户看到的就是「点了没反应」。
       回归见 test/smoke-ask-reply.js [1]。 */
    interact(params) {
      return request('interact', params, 0)
    },

    /* 插话：往「此刻正在跑的这一轮」的下一步边界投一句话(运行时侧 agent.steer)，
       不等本轮跑完，模型下一步就带着这句继续。只在本轮真在途时有效。
       网关回 {ok:false, reason:'unsupported'}(没有在途这一轮 / 老运行时没有该方法)
       时，调用方一律回落成「排队消息」—— 那是保底路径，不是发送失败。
       超时单独成形：请求可能已经落进运行时，只是没回音；插话可安全重发
       (最多让模型多看一眼同一句话)，故回 retryable:true，由调用方决定是否补发。 */
    steer(params) {
      const p = inflightParams(params)
      if (!p.reqId && !p.cancelTag) return Promise.reject(new Error('steer 需要 reqId 或 cancelTag'))
      if (!p.text && !p.contentBlocks) return Promise.reject(new Error('steer 需要插话正文(text / contentBlocks)'))
      return request('steer', p, 30000).catch((err) => {
        if (isTimeoutErr(err)) return { ok: false, reason: 'timeout', retryable: true, error: (err && err.message) || String(err) }
        throw err
      })
    },

    /* 暂停：让正在跑的这一轮停在当前步(cancel{kind:'user'} + keepInbox)——
       与 cancel 的关键区别是不关 runtime 进程、保留上下文，之后可继续跑。
       成功后本轮以 done{paused:true} 收尾(网关保证不会有 error)。
       幂等：同一条在途轮只要见过一次成功的暂停(含超时但可能已落地)，再点暂停直接回
       ok + idempotent:true —— 告诉调用方「这一轮已经不在往前跑了」，别报失败。 */
    pause(params) {
      const p = inflightParams(params)
      if (!p.reqId && !p.cancelTag) return Promise.reject(new Error('pause 需要 reqId 或 cancelTag'))
      const again = seenPausedReq(p)
      return request('pause', p, 30000).then((res) => {
        if (res && res.ok) {
          /* 网关会把这一轮真正的 reqId(以及同标签并发时的 reqIds)带回来，按它记账，
             这样下一次即便只给 reqId 或只给 cancelTag 都认得出来是同一轮。 */
          const ids = [res.reqId].concat(Array.isArray(res.reqIds) ? res.reqIds : [])
          for (const id of ids) notePausedReq(id, p.cancelTag || res.cancelTag)
          return res
        }
        if (again) return Object.assign({}, res || {}, { ok: true, paused: true, idempotent: true })
        return res
      }, (err) => {
        const message = (err && err.message) || String(err)
        if (isTimeoutErr(err)) {
          /* 请求已经发出去了，只是没赶上回音：先记账，后续同一条轮的再点按幂等成功处理 */
          notePausedReq(p.reqId, p.cancelTag)
          return { ok: false, reason: 'timeout', pending: true, error: message }
        }
        if (again) return { ok: true, paused: true, idempotent: true }
        throw err
      })
    },

    /* 会话自己的浏览器（browser_* 工具面的宿主侧控制）：
       { action: 'status' | 'open' | 'stop' | 'takeover' | 'view',
         on?, sessionId?, method?: 'status'|'start'|'stop'|'input'|'mode', ... }。
       进程与 CDP 都在网关进程里（browser-host.mjs），这里只是一条透传：
       助手求助卡的「用真窗口打开 / 接管」与右边栏实况
       （method start/stop/input/mode）全走它。实况帧走事件总线（type 'browser-frame'），
       不在这里回值。
       （本轮需求：'policy' 那条与右栏那排按钮一起下架了。）
       任何异常一律 resolve 成 {ok:false,error} —— 面板拿到失败就显示一行错误，
       不该在控制台炸出 unhandled rejection（与 steer / pause 同一口径）。 */
    browser(params) {
      const p = params && typeof params === 'object' ? params : {}
      return request('browser', p, 30000).catch((err) => ({
        ok: false,
        error: (err && err.message) || String(err),
      }))
    },

    providerCatalog() {
      return request('providerCatalog', undefined, 30000)
    },

    /* MCP 资源（只读）：{ action:'list'|'read', serverName, uri?, servers:[…] }。
       「扩展能力管理」里点开一台 MCP 服务器时列它的资源 / 读一条内容；服务器配置由宿主
       回传（网关不自己找配置来源），连接按服务器名在网关进程里缓存 60 秒。
       超时留足：stdio 服务器要冷起一个进程。失败一律 resolve 成 {ok:false,error}。 */
    mcpResources(params) {
      const p = params && typeof params === 'object' ? params : {}
      return request('mcpResources', p, 90000).catch((err) => ({
        ok: false,
        error: (err && err.message) || String(err),
      }))
    },

    /* 语音输入（对话输入框的录音按钮）：
       { workspace, action: 'state' | 'prepare' | 'cancel' | 'transcribe',
         providerId?, downloadSource?, language?, audio?（base64，16 kHz 单声道 PCM16 WAV）}。
       识别跑在本地 CPU（官方 SenseVoice），模型首次使用才下载；进度经事件总线回流
       （type 'speech-state'），这里回的是当次结果。
       超时按动作分档（下载 / 转写都要留足），任何异常一律 resolve 成 {ok:false,error} ——
       界面上显示一行错误，不在控制台炸 unhandled rejection（与 browser 同一口径）。 */
    speech(params) {
      const p = params && typeof params === 'object' ? params : {}
      const action = String(p.action || 'state')
      /* 语音权重（官方 SenseVoice，约 239MB）默认走**国内镜像**：调用方没显式给 downloadSource 时钉在 hf-mirror.com（官方 provider 自报的镜像源之一，见 dsh/gateway/speech-plugin.mjs 的 downloadSources）；显式选过就以它为准，不下发 = 运行时按官方顺序探测、国内先撞 huggingface.co。放这一层是因为它是网关调用的唯一收口（主窗口 IPC 与应用窗口 appHost 都经它）。真源见 ../cn-mirrors.js / docs/mirror-sources.md。 */
      if (action === 'prepare' && !String(p.downloadSource || '').trim()) p.downloadSource = mirrors.HF_ENDPOINT
      const timeout = action === 'prepare' ? 660000 : action === 'transcribe' ? 200000 : 60000
      return request('speech', p, timeout).catch((err) => ({
        ok: false,
        error: (err && err.message) || String(err),
      }))
    },

    /* ── skills:文件系统技能,$DSH_HOME/skills/<name>/SKILL.md ──
       运行时 skill-filesystem 提供者自动发现 user-dsh 根,无需重启引擎。
       插件安装用 skill 从仓库根 skills/ 同步到 dshHome（升级后覆盖），不进用户技能仓库 UI。
       创意工坊 / 扩展目录下载的技能不在此列，本地留存直至用户主动更新。 */
    syncInstallSkills() {
      try {
        const destRoot = path.join(dshHome, 'skills')
        fs.mkdirSync(destRoot, { recursive: true })
        for (const name of INSTALL_SKILL_NAMES) {
          const src = INSTALL_SKILL_SOURCES[name]
          if (!src || !fs.existsSync(src)) continue
          const destDir = path.join(destRoot, name)
          fs.mkdirSync(destDir, { recursive: true })
          fs.copyFileSync(src, path.join(destDir, 'SKILL.md'))
          fs.writeFileSync(path.join(destDir, '.install-only'), '1\n', 'utf8')
          try {
            const builtinMark = path.join(destDir, '.builtin')
            if (fs.existsSync(builtinMark)) fs.unlinkSync(builtinMark)
          } catch {}
        }
        /* 已下线技能的回收：只删**我们自己装出来的那一份**（带 .install-only 标记）。
           为什么要主动删：老版本（≤1.7.10）把它同步进了 dsh-home/skills，而引擎的技能发现只看
           那个目录 —— 不删掉，升级后模型那侧的技能目录里它照样还在。用户自建 / 工坊下载的
           同名技能没有这个标记，一律不动。 */
        for (const name of RETIRED_INSTALL_SKILLS) {
          const destDir = path.join(destRoot, name)
          if (!fs.existsSync(path.join(destDir, '.install-only'))) continue
          fs.rmSync(destDir, { recursive: true, force: true })
        }
      } catch (err) {
        try { log('syncInstallSkills: ' + ((err && err.message) || err)) } catch {}
      }
    },

    /* opts（可选）＝内置技能索引的「开发态」判据（见 mtnode-agent-skills-lib 的 devSkillMode）：
       { account, devMode? }。宿主把登录账号传进来，非开发态就不把「改 MTNode 自己」那几颗
       内部开发纪律技能写进模型索引。四入口都收同一份 opts，免得同一台机器上两套结论互相覆盖。 */
    syncMtnodeAgentSkills(opts) {
      try {
        return syncMtnodeAgentSkills(dshHome, skillsSourceRoot, dataDir, opts)
      } catch (err) {
        return { ok: false, error: (err && err.message) || String(err) }
      }
    },

    mtnodeAgentSkillIndex(opts) {
      try {
        this.syncMtnodeAgentSkills(opts)
        return mtnodeAgentSkillIndex(dshHome, skillsSourceRoot, dataDir, opts)
      } catch (err) {
        return { ok: false, error: (err && err.message) || String(err) }
      }
    },

    mtnodeAgentSkillGet(name, opts) {
      try {
        this.syncMtnodeAgentSkills(opts)
        return getMtnodeAgentSkill(dshHome, name, dataDir)
      } catch (err) {
        return { ok: false, error: (err && err.message) || String(err) }
      }
    },

    _parseSkillMeta(text) {
      const meta = { title: '', description: '', version: '', name: '' }
      /* 归一换行：CRLF 的 SKILL.md 会让下面 `(.*)$` 的行匹配整行失败（`.` 不匹配 \r），
         导致 name / title / description 全部读空 —— 同步按目录名装技能，名字就错了。 */
      const raw = String(text || '').replace(/\r\n?/g, '\n')
      const fm = raw.match(/^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/)
      const body = fm ? fm[2] || '' : raw
      if (fm) {
        for (const line of fm[1].split('\n')) {
          const km = line.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/)
          if (!km) continue
          const k = km[1]
          const v = String(km[2] || '').replace(/^['"]|['"]$/g, '').trim()
          if (k === 'title') meta.title = v
          if (k === 'description') meta.description = v
          if (k === 'version') meta.version = v
          if (k === 'name') meta.name = v
        }
      }
      if (!meta.title) {
        const h1 = body.match(/^#\s+(.+)$/m)
        if (h1) meta.title = String(h1[1] || '').trim()
      }
      if (!meta.description) {
        const dm = raw.match(/^description:\s*(.+)$/m)
        if (dm) meta.description = String(dm[1] || '').trim()
      }
      return meta
    },

    _readStoreMeta(dir) {
      try {
        const p = path.join(dir, '.store-meta.json')
        if (!fs.existsSync(p)) return null
        return JSON.parse(fs.readFileSync(p, 'utf8'))
      } catch {
        return null
      }
    },

    _writeStoreMeta(dir, meta) {
      if (!meta) return
      fs.writeFileSync(
        path.join(dir, '.store-meta.json'),
        JSON.stringify(meta, null, 2) + '\n',
        'utf8',
      )
    },

    skillList(opts) {
      try {
        this.syncInstallSkills()
        this.syncMtnodeAgentSkills(opts)
        const root = path.join(dshHome, 'skills')
        if (!fs.existsSync(root)) return { skills: [] }
        const out = []
        for (const e of fs.readdirSync(root, { withFileTypes: true })) {
          if (!e.isDirectory()) continue
          if (INSTALL_SKILL_NAMES.has(e.name)) continue
          if (e.name.endsWith('-install')) continue
          if (fs.existsSync(path.join(root, e.name, '.install-only'))) continue
          if (fs.existsSync(path.join(root, e.name, '.mtnode-internal'))) continue
          const skillMd = path.join(root, e.name, 'SKILL.md')
          let title = ''
          let description = ''
          let version = ''
          let sha256 = ''
          if (fs.existsSync(skillMd)) {
            const body = fs.readFileSync(skillMd)
            const meta = this._parseSkillMeta(body.toString('utf8'))
            title = meta.title || ''
            description = meta.description || ''
            version = meta.version || ''
            /* 正文内容指纹（与扩展目录 ext-repo/build.mjs 同算法）：
               在线目录 / 工坊里同版本号但正文改过的技能，靠它才能被判成「有更新」。 */
            sha256 = sha256Hex(body)
          }
          const builtin = fs.existsSync(path.join(root, e.name, '.builtin'))
          const store = this._readStoreMeta(path.join(root, e.name)) || {}
          out.push({
            name: e.name,
            title: String(title).slice(0, 80),
            description: String(description).slice(0, 200),
            version: String(store.version || version || '').slice(0, 32),
            sha256,
            builtin: !!builtin,
            storeId: store.storeId || '',
            storeUpdatedAt: store.updatedAt || 0,
            storeOfficial: !!store.official,
          })
        }
        out.sort((a, b) => {
          if (a.builtin !== b.builtin) return a.builtin ? -1 : 1
          return a.name.localeCompare(b.name)
        })
        return { skills: out }
      } catch (err) {
        return { ok: false, error: err.message || String(err) }
      }
    },

    skillGet(name) {
      try {
        this.syncInstallSkills()
        const nm = String(name || '').trim().toLowerCase()
        if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(nm)) {
          return { ok: false, error: '技能不存在' }
        }
        const root = path.resolve(path.join(dshHome, 'skills'))
        const dir = path.resolve(root, nm)
        const sep = root.endsWith(path.sep) ? root : root + path.sep
        if (dir !== root && !dir.startsWith(sep)) return { ok: false, error: '技能不存在' }
        const skillMd = path.join(dir, 'SKILL.md')
        if (!fs.existsSync(skillMd)) return { ok: false, error: '技能不存在' }
        const body = fs.readFileSync(skillMd, 'utf8')
        const installOnly =
          INSTALL_SKILL_NAMES.has(nm) ||
          fs.existsSync(path.join(dir, '.install-only'))
        const builtin =
          !installOnly && fs.existsSync(path.join(dir, '.builtin'))
        const store = this._readStoreMeta(dir) || {}
        const files = []
        try {
          const walk = (base, prefix) => {
            for (const ent of fs.readdirSync(base, { withFileTypes: true })) {
              if (ent.name.startsWith('.')) continue
              const rel = prefix ? prefix + '/' + ent.name : ent.name
              const full = path.join(base, ent.name)
              if (ent.isDirectory()) walk(full, rel)
              else if (rel.replace(/\\/g, '/') !== 'SKILL.md') {
                const buf = fs.readFileSync(full)
                files.push({
                  path: rel.replace(/\\/g, '/'),
                  bytes: buf.length,
                  base64: buf.toString('base64'),
                })
              }
            }
          }
          walk(dir, '')
        } catch {}
        files.sort((a, b) => a.path.localeCompare(b.path))
        return {
          ok: true,
          name: nm,
          body,
          builtin: !!builtin,
          installOnly: !!installOnly,
          storeId: store.storeId || '',
          version: store.version || this._parseSkillMeta(body).version || '',
          storeUpdatedAt: store.updatedAt || 0,
          files,
        }
      } catch (err) {
        return { ok: false, error: err.message || String(err) }
      }
    },

    skillAdd({ name, description, body, overwrite, storeMeta, files }) {
      try {
        const nm = String(name || '').trim().toLowerCase()
        if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(nm)) {
          return { ok: false, error: '技能名需为 kebab-case(小写字母/数字/短横线)' }
        }
        if (INSTALL_SKILL_NAMES.has(nm) || nm.endsWith('-install')) {
          return { ok: false, error: '插件安装技能名不可占用' }
        }
        const dir = path.join(dshHome, 'skills', nm)
        const exists = fs.existsSync(dir)
        if (exists && !overwrite) return { ok: false, error: '同名技能已存在' }
        if (exists && fs.existsSync(path.join(dir, '.builtin'))) {
          return { ok: false, error: '内置技能不可覆盖' }
        }
        /* 随应用内置的技能（含 skillList 不展示的 .mtnode-internal 一类）同样不许被
           工坊下载 / 用户新建顶掉：老版本这些名字来自创意工坊，用户机上可能还留着
           带 .store-meta.json 的同名目录，内置库同步会接管它，这里再堵死反向覆盖。 */
        if (
          exists &&
          (fs.existsSync(path.join(dir, '.mtnode-internal')) ||
            fs.existsSync(path.join(dir, '.mtnode-builtin')))
        ) {
          return { ok: false, error: '内置技能不可覆盖' }
        }
        if (exists && fs.existsSync(path.join(dir, '.install-only'))) {
          return { ok: false, error: '插件安装技能不可覆盖' }
        }
        fs.mkdirSync(dir, { recursive: true })
        let text = String(body || '')
        if (!/^---\s*\n/.test(text)) {
          text = [
            '---',
            'name: ' + nm,
            'description: ' + String(description || '').replace(/\n/g, ' '),
            '---',
            '',
            text,
          ].join('\n')
        }
        if (Buffer.byteLength(text, 'utf8') > 200 * 1024) {
          return { ok: false, error: '每个文件不能超过 200KB' }
        }
        fs.writeFileSync(path.join(dir, 'SKILL.md'), text, 'utf8')
        if (Array.isArray(files)) {
          for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
            if (
              ent.name === 'SKILL.md' ||
              ent.name === '.builtin' ||
              ent.name === '.install-only' ||
              ent.name === '.store-meta.json'
            ) continue
            const p = path.join(dir, ent.name)
            if (ent.isDirectory()) fs.rmSync(p, { recursive: true, force: true })
            else try { fs.unlinkSync(p) } catch {}
          }
          for (const f of files) {
            const rel = String((f && (f.path || f.name)) || '').replace(/\\/g, '/').replace(/^\.\//, '')
            if (!rel || rel === 'SKILL.md' || rel.includes('..')) continue
            const parts = rel.split('/').filter(Boolean)
            if (!parts.every((x) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(x))) continue
            let buf
            if (f.body != null) buf = Buffer.from(String(f.body), 'utf8')
            else if (f.base64) buf = Buffer.from(String(f.base64).replace(/\s+/g, ''), 'base64')
            else continue
            if (buf.length > 200 * 1024) {
              return { ok: false, error: '文件 ' + rel + ' 超过 200KB' }
            }
            const dest = path.join(dir, ...parts)
            fs.mkdirSync(path.dirname(dest), { recursive: true })
            fs.writeFileSync(dest, buf)
          }
        }
        if (storeMeta && typeof storeMeta === 'object') {
          this._writeStoreMeta(dir, {
            storeId: String(storeMeta.storeId || ''),
            version: String(storeMeta.version || ''),
            updatedAt: Number(storeMeta.updatedAt) || Date.now(),
            official: !!storeMeta.official,
            title: String(storeMeta.title || ''),
          })
        }
        return { ok: true, skills: this.skillList().skills }
      } catch (err) {
        return { ok: false, error: err.message || String(err) }
      }
    },

    skillRemove(name) {
      try {
        const nm = String(name || '').trim()
        const dir = path.join(dshHome, 'skills', nm)
        if (!nm || !fs.existsSync(dir)) return { ok: false, error: '技能不存在' }
        if (
          INSTALL_SKILL_NAMES.has(nm) ||
          fs.existsSync(path.join(dir, '.install-only'))
        ) {
          return { ok: false, error: '插件安装技能不可卸载' }
        }
        if (
          fs.existsSync(path.join(dir, '.mtnode-internal')) ||
          fs.existsSync(path.join(dir, '.mtnode-builtin'))
        ) {
          return { ok: false, error: 'MTNode 内置技能不可卸载' }
        }
        if (fs.existsSync(path.join(dir, '.builtin'))) {
          return { ok: false, error: '内置技能不可卸载' }
        }
        fs.rmSync(dir, { recursive: true, force: true })
        return { ok: true, skills: this.skillList().skills }
      } catch (err) {
        return { ok: false, error: err.message || String(err) }
      }
    },

    shutdown() {
      closed = true
      if (!child) return Promise.resolve()
      return new Promise((resolve) => {
        const t = setTimeout(resolve, 3000)
        try {
          /* 没交出去（网关已死）= 没什么可等的，直接收尾 */
          if (!out({ id: nextId++, method: 'shutdown' })) {
            clearTimeout(t)
            resolve()
            return
          }
          child.once('exit', () => { clearTimeout(t); resolve() })
        } catch { clearTimeout(t); resolve() }
      })
    },
  }
}

module.exports = { createDshAdapter, gatewayPath, gatewayRoot, dshKernelVersion }
