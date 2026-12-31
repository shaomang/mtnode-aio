// MTNode canvas tools (runs INSIDE the dsh runtime process).
//
// Registers mtnode_canvas_get / mtnode_canvas_edit / mtnode_app so the agent can
// create, title, connect, @-reference, and auto-layout nodes. Mutations travel
// over the same localhost TCP bridge as bridge-plugin.mjs (port from
// MTNODE_BRIDGE_PORT). This file may import @deepseek-ai/dsh-tools (defineTool);
// dsh API churn stays inside dsh/.
//
// Protocol (newline-delimited JSON, extra to the question/approval frames):
//   plugin → gateway: {t:'canvas', id, sessionId, op:'get'|'edit'|'app'|'vision', params}
//   plugin → gateway: {t:'drop', id, sessionId}  (we gave up on a frame we just sent)
//   gateway → plugin: {t:'canvas-result', id, ok, result?, error?} | {t:'abort', id}
//
// sessionId = the id of the agent session that issued the tool call (exec.agent.id;
// in dsh an agent's id IS its session id). The gateway gates interaction frames on it
// (see gateway.mjs onBridgeFrame): a canvas confirmation belongs to the turn that asked
// for it, so a stamp that does not match the run in flight — a warm-up turn, a leftover
// background job or subagent from a previous run — is aborted instead of being shown.
// Unstamped frames are rejected too (fail closed): an orphaned 危险操作确认框 popping
// into the session the user is watching is a dead dialog whose answer goes nowhere.

import { createConnection } from 'node:net'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { hiddenToolsFromEnv } from './tool-visibility.mjs'

export const name = 'mtnode-canvas'
export const inject = ['tools']

const KINDS = [
  'input_any', 'input_text', 'input_image', 'input_audio', 'input_video', 'input_file', 'db_table', 'proc_text', 'proc_image', 'proc_video', 'proc_tts', 'flux3klein_gen', 'qwenimage_gen', 'krea2_gen', 'mossimage_gen', 'image_upscale', 'yue_gen', 'breeze_gen', 'suno_gen', 'deepseek_tts', 'deepseek_asr', 'moss_music', 'music_studio_gen', 'audio_stem_sep', 'audio_restore', 'audio_to_midi', 'infinitetalk_gen', 'video_gen', 'video_upscale', 'video_interp', 'remotion',
  /* 表单输入 / 批量清单 / 素材绑定 / 应用节点 */
  'input_form', 'input_batch', 'asset', 'appnode',
  /* 数字人节点（插件后端，右侧菜单「处理节点 → 视频生成」的成员）：端口见 mtnode-canvas-edit-rules */
  'soulxflashhead_gen',
  /* 质检节点（五类同构 · 按 JSON 评分标准打分 · 通过 / 未过两个控制出口）：
     端口与工具口径见 mtnode-canvas-edit-rules */
  'qa_text', 'qa_image', 'qa_video', 'qa_audio', 'qa_file',
  /* MT 音频频谱分析（本机 numpy 后端 · 单一音频/视频入端子 → 分析 JSON + 频谱图 + 控制出）：
     端口见 mtnode-canvas-edit-rules；输出 JSON 自带 fieldGuide，自带这条就不必再让 agent 猜字段 */
  'audio_spectrum',
  'save', 'save_text', 'save_image', 'save_pdf', 'split', 'merge', 'global', 'wait_file', 'timer',
  'delayer', 'sequencer', 'gate', 'splitter', 'counter', 'mutex',
  /* 弹窗节点：控制流触发时弹出浮层，正文可填写（建议只由用户在画布上建，agent 少用） */
  'popup',
  'agent_task', 'super', 'db_replica',
  'control', 'judge', 'net_recv', 'net_send', 'execute',
  /* 工具节点（＝super + tool:true 变体）/ 函数节点：右键「工具」菜单的两种计算节点 */
  'tool', 'function',
]

/* ── 用户自建插件带来的节点 kind（声明式，见 plugins/user-plugins.js）──
 * 插件目录是 <数据目录>/user-plugins，kind 是 `up_<插件id>_<节点id>`。主进程每次扫描后把
 * 当前**可用**的节点定义写进 <dshHome>/user-plugin-kinds.json；这里在插件加载时读一次，
 * 把 kind 并进 enum、并把「端口与用法」一句话附进工具描述 —— 这样会话/助手也能建插件节点，
 * 且知道每个端子吃什么（不读该文件时行为与从前完全一致：只是少几个 enum 值）。 */
function userPluginKinds() {
  const home = String(process.env.DSH_HOME || '').trim()
  if (!home) return []
  try {
    const doc = JSON.parse(readFileSync(join(home, 'user-plugin-kinds.json'), 'utf8'))
    return Array.isArray(doc && doc.nodes) ? doc.nodes : []
  } catch {
    return []
  }
}
const USER_NODES = userPluginKinds()
for (const n of USER_NODES) {
  if (n && typeof n.kind === 'string' && n.kind && !KINDS.includes(n.kind)) KINDS.push(n.kind)
}

/** 插件节点的端口与用法摘要（进工具描述；没有插件时是空串） */
const USER_NODE_HINT = (() => {
  if (!USER_NODES.length) return ''
  const short = (v) => String((v && (v.zh || v.en)) || v || '').slice(0, 40)
  const lines = USER_NODES.slice(0, 40).map((n) => {
    const ins = (n.inputs || []).map((p) => p.id + ':' + p.kind).join(',') || '无'
    const outs = (n.outputs || []).map((p) => p.id + ':' + p.kind).join(',') || '无'
    return `- ${n.kind}：${short(n.title)}（插件 ${n.pluginId}）· 入 [${ins}] · 出 [${outs}]`
  })
  return (
    '\n\n【用户自建插件节点】以下 kind 由用户放在 <数据目录>/user-plugins 的插件声明，' +
    '端子即清单里的入/出端口（端口值按 id 对应），执行由该插件负责（模型或本机 HTTP）：\n' +
    lines.join('\n') +
    '\n（插件被停用 / 不兼容时这些 kind 会从本表消失；插件缺失时建节点会失败，别硬建。）'
  )
})()


/* ── 按运行裁剪工具负载（gateway 在 spawn 时注入的可见集标记）──
 * 每一次模型调用都把全部工具定义重发一遍（优化前实测：固定前缀 tools ≈ 98K 字符、空会话
 * 首步 32K token，且每一步都付），所以「这次运行根本用不上的工具」就该整个不注册。
 * 本文件里唯一判定点是 apply() 内的 register()（两个丢弃集合 + 一份规范隐藏名单）。
 * 取舍与实测见 docs/codex-agent-benchmark.md「本轮落地：Token 开销」。
 * 三个标记（lean: / nc: / hx:）都进 runtime key（gateway.getRuntime）：换档即冷起自己的
 * 运行时，绝不会出现「同一台运行时两种可见集」互相打爆提示缓存。名单真源见 tool-visibility.mjs。 */

/** 设置里的「精简工具负载」开关 → env（gateway.handleRun 按 run 参数注入）。 */
const LEAN_ENV = 'MTNODE_LEAN_TOOLS'
/** 用户声明「与画布无关」的整档闸 → env（画布智能节点不进这一档：它可以用画布工具）。 */
const NO_CANVAS_ENV = 'MTNODE_NO_CANVAS'

/** env 真值口径（两个标记共用）：1 / on / true / yes，其余（缺席、空、非法）= 关。 */
function envFlagOn(key) {
  let raw = ''
  try {
    raw = String(process.env[key] || '').trim().toLowerCase()
  } catch {
    return false
  }
  return raw === '1' || raw === 'on' || raw === 'true' || raw === 'yes'
}

/* 开精简负载时不注册的「可选能力」工具：
   · mtnode_app    3,177 字符 —— 改名 / 选中 / 撤销重做 / 删除画布 / DSH 插件管理，
                    用户在界面里自己就能做，却每次模型调用都要跟着重发一遍；
   · mtnode_vision 1,544 字符 —— 首次调用必弹窗授权，多数会话整轮用不到。
   画布主干（canvas_get / canvas_edit）与 mtnode_db（接了数据库副本时事实的唯一真源）
   任何档位都保留。合计省约 4.7K 字符 ≈ 1.5K token/步。 */
const LEAN_DROP_WHEN_LEAN = new Set(['mtnode_app', 'mtnode_vision'])

/* 用户声明「与画布无关」的运行时不注册的画布工具：这一轮不读也不改画布，
   三件套的约 25.6K 字符（实测）发过去只换来一次次撞不存在的工具。
   mtnode_vision 保留 —— 「与画布无关」只是不碰画布，识图仍可能用到。
   画布智能节点（agent_task / proc_text 智能模式）**不进这一档**：它可以用
   mtnode_canvas_get 取组内节点正文、按用户要求用 mtnode_canvas_edit 建节点 / 连线，
   只把 mtnode_app 点名叫停（见 app-db.js 的 DSH_TOOLS_DROPPED_BY_NODE_AGENT）。 */
const CANVAS_FREE_DROP = new Set([
  'mtnode_canvas_get',
  'mtnode_canvas_edit',
  'mtnode_app',
])

const leanToolsOn = () => envFlagOn(LEAN_ENV)
const noCanvasToolsOn = () => envFlagOn(NO_CANVAS_ENV)

/* GET_DESC 只写「这张工具给什么 + 三档颗粒度各给什么 + 一句话指向技能」。
   每个参数的取法（ids / scope / sections / bodies / bodyLimit）唯一真源是下面的 parameters
   表，此处不再抄第二份；节点级字段清单同样不抄 —— 它是按 kind 生成的，抄在这里既每轮重发
   又会随实现漂移（旧版那句「默认就带 prompt/task/goal」早就与实现相反了）。
   开发节点「功能色卡」也不在描述里硬拷一份：它是 detail:"standard" 返回的 devFuncColors
   列表（真源 renderer/app-devnode.js 的 DEV_FUNC_COLORS），要建开发块时按需取。 */
const GET_DESC =
  'Read the canvas this run belongs to: workflow identity + the nodes in the current super scope, plus marks / wires / groups / trees / app references when asked. Always read before editing.\n' +
  'DEFAULTS TO THE CHEAPEST FORM — detail "minimal": one index line per node (only title / note / kind 标题 / 描述 / 类别) + workflow identity and scopeInfo; no config fields, no bodies, no wire / mark / group / tree block. Ask for more only when needed:\n' +
  '- "standard": + all per-kind config fields (provider / model / size / savePath / waitPath / timer / net / control / dev*, db_table rows, input_file files, 素材节点的绑定与条目清单), body *lengths* (no body text) and the build references (markColors, devFuncColors 功能色卡, cam / view) — 不含 kinds / imageSizes / defaultImageSize；要这三张静态表显式传 sections:["refs"]。\n' +
  '- "full": everything incl. body text (text, prompt, task, jscode, 素材条目正文), rows, files — ask explicitly, best with ids:[...] so only those nodes come back heavy.\n' +
  '- Narrow with ids / scope + scopeDepth / bodies / bodyLimit, or sections = whitelist of heavy blocks (nodes, marks, wires, groups, and the trees / tagCatalog / workflows / selection). 只查连线用 sections:["nodes","wires"]（minimal 档也认）。素材节点（kind asset）也回读：assetItems = 绑定与条目清单 items:[{index, id, title, type}]（条目即端子：第 i 入 ↔ 第 i 出，端子名 = 条目标题）；text/body 档每条再带 text（文本正文）或 path / url（本机文件）。\n' +
  '- ports (standard / full): fixed-port nodes (proc_image / video_gen / remotion / judge / tool·function / super / asset) carry ports:[{dir,index,name,kind,connectedTo}] — read before connecting, not after a connect error.\n' +
  '- portRule (standard / full): nodes whose input ports GROW WITH WIRES (proc_text / proc_image / remotion / input_* …) carry portRule {note,input,output,now,hint} instead: ports only lists the slots that exist right now (an unconnected node shows one data port + one control port), and further slots appear as you connect — remotion is the one node whose data AND control lines share the same ports (never assume port 0 = control for remotion), and its description (功能说明) lives in the node text (not in a port) — the build brief is remotionBuildNote, only used when the user clicks 构建. For these dynamic-port nodes (except remotion) the control input is always the LAST, dedicated control port — it sits after the data slots, data wires never take it, and several control wires may share it (any one arrival triggers a single run). Never infer "this node has only one port" from a short ports list, and never test-wire just to read the warnings.\n' +
  '- 参数（standard / full）: 有配置的节点（有 ⚙ 设置窗）末位有「参数」端子，端子号恒 9001；快照带 paramKeys（可覆写的键）。函数 / 工具节点同样有 9001，但语义不同：函数节点那份 JSON 进 input.params（不改节点字段），工具节点那份是内部图的共享参数、内部函数节点自动继承。参数只能由一根文本节点的 JSON 经这颗端子传入（toIndex 9001），没有「直接改节点参数」的写法。\n' +
  'scopeInfo is always returned（这次读的是整图还是某一颗壳内部）; every result carries a sizeHint with its cost.\n\n' +
  'When the run is locked to its own canvas（会话所属画布）, workflows lists ONLY that canvas. 建图 / 连线 / 排版的完整硬规则（super 边界端子、tool/function 参数即端子、@引用三条件、save 与 wait_file、批次与文生图）只写在技能 mtnode-canvas-edit-rules（按需加载），此处不重复。'

/* mtnode_app 的描述只写「参数怎么给 + 哪些动作只能按用户明确要求做」。
   本轮（隔离审计 #10/#11/#15）刻意**不**把插件装卸 / 删画布写成一对普通能力：
   · 它们是不可逆动作（删画布进回收站、装插件要重启引擎，且来源可以是任意本地路径 / .tgz）；
   · 「UI 会弹确认」这句在两种现场并不成立 —— 审批档为「全部允许」(all) 时
     canvasOpNeedsConfirm 第一句就放行，MCP 连接下 S._mcpAuthorized 也直接放行；
   所以描述里改成明确的调用纪律（只按用户点名做、不许拿它当「准备运行时」的手段、
   不许自作主张给本地路径），并如实写出「调用成功 ≠ 用户同意」。工具本身不增删动作，
   动作门仍走既有的确认链（renderer/app-nodes.js 的 canvasOpNeedsConfirm）。 */
const APP_DESC = `Control the MTNode desktop app beyond node graph edits (workflow status, rename, select nodes, undo/redo, canvas PNG, DSH plugin listing).

Available actions:
- status / list_workflows: inspect app + workflow catalog. When the run is locked to its own canvas（会话所属画布：agent_task nodes, agent session, assistant "current" scope）, the catalog contains ONLY that canvas — other workflows are omitted.
- rename_workflow: rename the canvas this run belongs to (or a specified workflow) — other canvases are rejected when locked
- select_nodes: select nodes by id/title (optional; empty clears selection). Selection highlight only — it acts on the canvas on screen, so it is rejected when this run's own canvas is in the background.
- undo / redo: undo or redo the last canvas edit — same foreground-only rule (the undo stack belongs to the canvas you see).
- export_canvas_png: take a high-resolution PNG "photo" of the whole canvas this run belongs to — every node, wire and mark, tiled and stitched exactly like the app's footer camera button (生成高清总览图). Read-only: nothing on the canvas changes. Like select_nodes it acts on the canvas on screen, so it is rejected when this run's own canvas is in the background (switch to it first); the host briefly reveals the canvas and restores the view afterwards, so the user sees a short pan. Pass path to choose an absolute .png destination; omit it and the PNG is written into that canvas's asset folder. The receipt returns the file path — hand it to mtnode_vision when you actually need to READ the picture (OCR / layout / verifying what was built), or give it to the user as a deliverable.
- list_dsh_plugins: list DSH agent plugins (id, package, enabled/disabled, core/user). Read-only; no restart.
- get_proxy / set_proxy / test_proxy: inspect, configure, and connectivity-test MTNode's proxy (scoped to services requiring a proxy such as suno and codex; never modifies global proxy settings or affects direct providers/nodes). set_proxy accepts proxyUrl (socks5://... or http://...), enabled (boolean), scopes (currently restricted to ["suno", "codex"]). test_proxy accepts optional proxyUrl and targetUrl (default https://www.google.com/generate_204).
- get_ui_scale / set_ui_scale: get/set UI scale (scale: 0.5–2.5 or 50–250).

Irreversible / admin actions — only when the user's own request names the action and its target; never as a diagnostic or to "prepare the runtime":
- delete_workflow: permanently delete a workflow + its local assets (a locked run: own canvas only).
- install_dsh_plugin / remove_dsh_plugin / set_dsh_plugin: change the DSH plugin set (pkg = an installed name, or an npm name / GitHub URL the user gave verbatim — never a path / .tgz they did not hand you; set_dsh_plugin also needs enabled). Install restarts the engine; packages live under the app config data dir, so they survive app updates. The host may confirm, refuse, or (全部允许 / MCP) apply them silently — treat them as needing the user's explicit words.

For creating/editing/wiring/removing NODES or canvas drawings (marks) on the canvas this run belongs to（会话所属画布，不是用户此刻看到的这张）, use mtnode_canvas_edit instead (confirmed when called from the global assistant or the agent-session view; rejection stops the agent session).`

/* 工具描述只留「卡口」：kind 枚举、端子语义一句话、6 条不变量 + 一句指向技能。
   完整硬规则（super 边界、tool/function 参数即端子、@引用三条件、
   save 与 wait_file、批次与文生图、数据库 / 开发节点 / 排版 / scope 细则）已迁到
   按需技能 mtnode-agent-skills/mtnode/canvas-edit-rules/SKILL.md —— 工具描述每轮都随
   历史重发，长规则只有「建图 / 连线 / 批量 / 媒体」时才需要，命中再加载即可。 */
const EDIT_DESC = `在当前画布上创建 / 修改 / 连线 / 删除 / 分组 / 自动排版节点，并用 createMarks 画文本标注（text）、groups 划分分区。先 mtnode_canvas_get 读图，再在一次调用里建完整子图；alias 只在本调用内有效（connect / update / refs 用它）。回执自足（坐标 / 端口占用 + warnings），不必回读；要复核别的节点或取正文再用 mtnode_canvas_get（ids:[...]）。

create.kind 枚举见 schema（生成族含 yue_gen / breeze_gen / video_gen / remotion）。端子语义：tool / function 的参数表就是端子表（输入端子 0 = 控制入、1..N 各入参；输出 0..M-1 各出参、末位控制出）；judge 只有两个输出：fromIndex 0 = YES、1 = NO；super 对外只暴露边界端子，跨壳 / 跨层级用 superConnect。

参数：节点参数**只能通过「参数」端子**给 —— 建一颗 input_text 写参数 JSON，再 connect（来源 → 目标节点，toIndex 9001）；键 = canvas_get 的 paramKeys。create / update 里带 params 会被整笔拒绝。paramStrict:true = 参数端子上的 JSON 有键不合法就整份拒绝、该节点不运行。breeze_gen 的角色 / 组走名称参数 breezePreset（角色名称，或角色 id）+ breezeGroup（组名 / 「第 N 组」/ 组 id；不给 = 该角色第一组）：运行期临时翻译，跑完恢复、不写回节点；对不上就报错并停止这次合成（绝不默默换声）。

不变量（违反即接线错）：
- 标题必须唯一。端子先看 canvas_get 的 ports / portRule 再接线，别试连反推；动态端子的专用控制入恒为末位那颗，数据线不占它。
- @引用（图像同理）：连线源在 prompt/task 里写 @标题（@标签名 注入带该标签的全部节点）；图像节点（input_image / 生成出的图）也必须 @ 它的标题，只把线接到端口、prompt 里不 @，节点这轮看不到那张图；全局广播须同时接 kind "global" + globalRefs:true + 明文 @。
- 智能节点（agent_task、agent:true 的 proc_text）自己会写文件：其后不接 save、也不当数据输入；用 wait_file 控制线挡下游。
- 图像生成节点（proc_image）每次运行只出 1 张图；显式批量优先使用「批量清单（input_batch）→ 批量容器（super + batchLoop:true）」按单条子图搭图（迭代入 1..N + 共享入），普通处理节点直连批量容器输出即自动汇总（Map-Reduce）。
- 跨节点层只能经边界端子中转：connect 遇跨层自动改写成逐层链，superConnect 同一口径；任何入口都不许留下「层内节点直连层外」的线。
- 新建完整工作流时显式传 layout:true 自动排版（局部微调省略或传 false）；绝不删除或与正在运行本任务的节点重叠；改完告诉用户可编辑输入并用 control ▶ 重跑。

字段只给一句：每个字段的完整语义、save 与 wait_file、@引用、批次与文生图、数据库 / 开发节点 / 排版 / scope 细则只在技能 mtnode-canvas-edit-rules（搭完整工作流用 mtnode-workflow-design，开发节点用 mtnode-dev-architect）。` + USER_NODE_HINT

/* 绘制（mark）字段表：createMarks 用这份表；updateMarks 与旧别名 marks 只指回它，不重复序列化。
   各字段细则见技能 mtnode-canvas-edit-rules「字段速查」。 */
const MARK_PROPS = {
  kind: { type: 'string', enum: ['text'], description: '仅支持 text 文本标注（分区请用 groups，不支持 box/arrow）。' },
  text: { type: 'string' },
  x: { type: 'number' },
  y: { type: 'number' },
  w: { type: 'number' },
  h: { type: 'number' },
  color: { type: 'string' },
  fontSize: { type: 'number' },
}

const MARK_SPEC = {
  type: 'object',
  additionalProperties: false,
  properties: {
    alias: { type: 'string', description: '本调用内局部名（updateMarks / removeMarks / group 引用）。' },
    ...MARK_PROPS,
  },
}

const MARK_UPDATE_SPEC = {
  type: 'object',
  additionalProperties: true,
  description: '按 id | alias | 精确正文（title）定位，其余字段同 createMarks[]。',
  properties: {
    id: { type: 'string' },
    alias: { type: 'string' },
    title: { type: 'string', description: '按精确正文查找（须唯一）。' },
  },
}

/* 工具 / 函数节点的参数条目与工具定义（同一参数模型 [{name,kind,list}]）：参数即端子。 */
const PARAM_ENTRY_SPEC = {
  type: 'object',
  additionalProperties: false,
  properties: {
    name: { type: 'string' },
    kind: { type: 'string', enum: ['text', 'image'] },
    list: { type: 'boolean', description: '数组端子（可接多条线）。' },
  },
}

const TOOL_CONFIG_SPEC = {
  type: 'object',
  additionalProperties: false,
  description: '工具节点（super + tool:true）的定义。',
  properties: {
    name: { type: 'string', description: '工具名（标题默认跟随它）。' },
    description: { type: 'string', description: '用途说明。' },
    inputs: { type: 'array', items: PARAM_ENTRY_SPEC, description: '输入端子表（传完整数组）。' },
    outputs: { type: 'array', items: PARAM_ENTRY_SPEC, description: '输出端子表（末位控制出不在表内）。' },
  },
}

/* 节点属性表：create 与 update 共用（同一份对象引用，每个字段的描述只写一遍）。
   这里只留 参数名 + 类型 + 一句短说明；各 kind 的细则在技能
   mtnode-agent-skills/mtnode/canvas-edit-rules/SKILL.md「字段速查」——
   工具 schema 每轮都随历史重发，长说明只在真要建这类节点时才需要。 */
const NODE_PROPS = {
  title: { type: 'string', description: '唯一标题；@标题 引用它。' },
  tags: { type: 'array', items: { type: 'string' }, description: '@标签名 引用。' },
  text: { type: 'string', description: 'input_text 正文；remotion 功能说明也在这。' },
  prompt: { type: 'string', description: '提示词（judge 判据）；可写 @。' },
  task: { type: 'string', description: 'agent_task 任务描述；可写 @。' },
  parentSuperId: { type: 'string' },
  scope: { type: 'string', description: '局部画布：本次只在这一颗壳内（id 或唯一标题；"global" = 整图）。' },
  scopeDepth: { type: 'string', enum: ['direct', 'all'], description: 'direct（默认）/ all。' },
  note: { type: 'string', description: 'super 卡片说明（开发节点必须两段：【功能】+【实现】）。' },
  expandW: { type: 'number' },
  expandH: { type: 'number' },
  subFolder: { type: 'string' },
  superOpen: { type: 'boolean' },
  db: { type: 'boolean' },
  dbMode: { type: 'string', enum: ['super', 'db'] },
  dev: { type: 'boolean' },
  devPath: { type: 'string', description: 'dev：项目根绝对路径。' },
  devStatus: { type: 'string', enum: ['pending', 'wip', 'done'] },
  devKind: { type: 'string', enum: ['module', 'file', 'class', 'interface', 'enum'], description: 'dev：module → file → 类图。' },
  devColor: { type: 'string', description: 'dev：外框色 #rrggbb。' },
  devModel: { type: 'string', description: 'dev：本块 Agent 模型 id（建议 / 开发 / 细化会话按此三项下达；子块继承）。' },
  devProvider: { type: 'string' },
  devPreset: { type: 'string', description: 'dev：预设档。' },
  devEffort: { type: 'string', enum: ['low', 'medium', 'high', 'xhigh', 'max', ''], description: 'dev：思考强度。' },
  devFiles: { type: 'array', items: { type: 'string' }, description: 'dev：核心文件 ≤10 条。' },
  execPath: { type: 'string', description: 'execute：绑定文件绝对路径。' },
  execIcon: { type: 'string' },
  execColor: { type: 'string' },
  savePath: { type: 'string', description: 'save：落盘路径（后缀强制）。' },
  waitPath: { type: 'string', description: 'wait_file：等这个文件出现。' },
  waitIntervalSec: { type: 'number' },
  timerMode: { type: 'string', enum: ['once', 'interval', 'cron'] },
  timerAt: { type: 'string', description: 'once：本地时间 YYYY-MM-DDTHH:mm。' },
  timerEverySec: { type: 'number' },
  timerCron: { type: 'string', description: '5 段 cron。' },
  timerArmed: { type: 'boolean' },
  imagePath: { type: 'string', description: 'input_image：本机图片路径。' },
  imagePaths: { type: 'array', items: { type: 'string' }, description: '多张图片（批量项）。' },
  audioPath: { type: 'string', description: 'input_audio：本机音频文件路径（mp3/wav/ogg/flac/m4a 等）。' },
  videoPath: { type: 'string', description: 'input_video：本机视频文件路径（mp4/mov/webm/mkv 等）。' },
  mediaPath: { type: 'string', description: 'input_audio/input_video：本机媒体路径（alias of audioPath/videoPath）。' },
  filePath: { type: 'string', description: 'input_any/input_file：本机文件路径。' },
  filePaths: { type: 'array', items: { type: 'string' }, description: 'input_file：多个本机文件路径。' },
  assetId: { type: 'string', description: 'asset：绑定的素材库素材 id。' },
  formName: { type: 'string', description: 'input_form：表单名。' },
  fields: { type: 'array', items: { type: 'object', additionalProperties: true }, description: 'input_form：字段定义表。' },
  values: { type: 'object', additionalProperties: true, description: 'input_form：字段值键值对象。' },
  popupTitle: { type: 'string', description: 'popup：弹窗标题。' },
  popupText: { type: 'string', description: 'popup：弹窗正文。' },
  toolConfig: TOOL_CONFIG_SPEC,
  fnName: { type: 'string' },
  description: { type: 'string' },
  jscode: { type: 'string', description: 'input = 参数对象 → return 输出对象。' },
  inputs: { type: 'array', items: PARAM_ENTRY_SPEC, description: '输入端子表（整体替换）；list = 数组端子。' },
  outputs: { type: 'array', items: PARAM_ENTRY_SPEC, description: '输出端子表（末位控制出不在表内）。' },
  /* 「文本处理节点转智能节点」已移除：不再暴露 agent 键（只能传 false 关闭旧节点） */
  agent: { type: 'boolean', description: '已下线：只接受 false（关闭旧画布的文本智能模式）；true 会被忽略。' },
  bgRmOn: { type: 'boolean', description: 'qwenimage_gen：开启原生 RGBA 透明背景直出。' },
  globalRefs: { type: 'boolean' },
  auto: { type: 'boolean', description: 'save：上游运行即自动保存。' },
  batch: { type: 'boolean' },
  batchMode: { type: 'string', enum: ['batch', 'agg'], description: '旧版兼容：batch 每条一次 / agg 一次看全部；新建批量统一用 input_batch + super(batchLoop:true)。' },
  batchLoop: { type: 'boolean', description: 'super 设 true 即显式批量容器（入 0=控制、1..K=迭代/共享；出 0..M-1=结果集、末位=控制）。' },
  batchConfig: {
    type: 'object',
    additionalProperties: true,
    description: '批量容器配置：{inputs:[{name,mode:"iter"|"shared",kind?,splitMode?}],outputs:[{name,kind?}],pairMode?:"zip"|"cartesian",zipMismatch?:"truncate"|"cycle",concurrencyMode?:"auto"|"manual",concurrency?,onError?:"continue"|"stop",namingTemplate?}。',
  },
  batchInputMode: { type: 'string', enum: ['list', 'table'], description: 'input_batch 模式：list 列表 / table 表格。' },
  columns: { type: 'array', items: { type: 'object', additionalProperties: true }, description: 'input_batch 表格列 [{id?,name,kind?}]。' },
  items: { type: 'array', items: { type: 'json' }, description: 'input_batch 手动条目（字符串数组或 {title?,text?,path?,enabled?,value?} 对象数组）。' },
  providerId: { type: 'string' },
  provider: { type: 'string' },
  model: { type: 'string' },
  size: { type: 'string', description: 'proc_image 尺寸（见 refs）。' },
  imgQuality: { type: 'string', enum: ['', 'auto', 'low', 'medium', 'high', 'xhigh', 'max'], description: 'quality；空 = 不传。' },
  imgBackground: { type: 'string', enum: ['', 'auto', 'opaque', 'transparent'] },
  maskOn: { type: 'boolean', description: '蒙版重绘（透明区 = 重绘）。' },
  negativePrompt: { type: 'string', description: 'proc_video 反向提示词（HappyWan / 可灵 AI MCP / 自定义视频 API 生效）。' },
  videoMediaMode: { type: 'string', enum: ['auto', 'reference', 'first_last'], description: 'proc_video 输入素材角色模式：auto（自动） / reference（多参考素材） / first_last（首尾帧，会固化输入端子为 0=提示词 / 1=首帧 / 2=尾帧 / 3=控制，不可与多参考混用）。' },
  videoDuration: { type: 'number', description: 'proc_video 时长（秒）：HappyWan 支持 -1（自动）或 2–45；可灵 MCP 支持 -1（默认）或 3–45；MAGI-2 支持 4–30。' },
  videoResolution: { type: 'string', enum: ['480P', '720P', '1080P'], description: 'proc_video 输出分辨率（HappyWan/可灵 MCP 480P/720P/1080P；MAGI-2 固定 1080p）。' },
  videoRatio: { type: 'string', enum: ['adaptive', '21:9', '16:9', '4:3', '1:1', '3:4', '9:16'], description: 'proc_video 画幅比例（adaptive 仅 HappyWan/可灵 MCP 可用）。' },
  videoAudio: { type: 'boolean', description: 'proc_video 是否生成有声视频（默认 true）。' },
  videoOutputFormat: { type: 'string', enum: ['mp4', 'mov'], description: 'proc_video 输出格式（HappyWan 支持 mp4/mov）。' },
  videoWatermark: { type: 'boolean', description: 'proc_video 是否添加 AI 水印（仅 HappyWan 支持，MAGI-2 禁止下发）。' },
  videoReturnLastFrame: { type: 'boolean', description: 'proc_video 是否返回尾帧图并从端口 1 输出（HappyWan 支持）。' },
  videoTaskType: { type: 'string', enum: ['auto', 'reference', 'edit', 'extend'], description: 'proc_video 参考任务类型（HappyWan reference_task_type）。' },
  videoShotType: { type: 'string', enum: ['', 'single', 'multi'], description: 'proc_video 镜头分镜类型（HappyWan shot_type / 可灵 MCP prefer_multi_shots）。' },
  videoKlingTool: { type: 'string', enum: ['auto', 'text_to_video', 'image_to_video', 'omni_ref_video', 'motion_control'], description: 'proc_video 可灵 AI MCP 生成工具路由。' },
  videoKeepOriginalSound: { type: 'boolean', description: 'proc_video 是否保留参考视频原声（可灵 AI MCP）。' },
  videoHdr: { type: 'string', enum: ['', 'hdr'], description: 'proc_video 动态范围输出（"" 默认 SDR / "hdr" 高动态范围，可灵 AI MCP）。' },
  videoEnhancePrompt: { type: 'boolean', description: 'proc_video 提示词增强开关（MAGI-2 原生 V2）。' },
  videoSeed: { type: 'number', description: 'proc_video 随机种子（-1 随机或 0..4294967295；MAGI-2/自定义支持，HappyWan 不发送）。' },
  videoExtraParams: { type: 'string', description: 'proc_video 附加 JSON 参数（仅自定义视频 API 合并到请求体）。' },
  ttsVoice: { type: 'string', description: 'proc_tts 音色 ID（留空用默认；支持声音复刻自定义 ID）。' },
  ttsSpeed: { type: 'number', description: 'proc_tts 语速（0.5–2.0，默认 1.0）。' },
  ttsVolume: { type: 'number', description: 'proc_tts 音量（0.1–2.0，默认 1.0）。' },
  ttsPitch: { type: 'number', description: 'proc_tts 音调偏移（-12–12，默认 0）。' },
  ttsEmotion: { type: 'string', description: 'proc_tts 情绪标签（按厂商支持的枚举或字符串传入）。' },
  ttsFormat: { type: 'string', enum: ['mp3', 'wav', 'pcm', 'opus', 'flac', 'ogg_opus', 'aac'], description: 'proc_tts 输出音频格式（不同模型支持子集见厂商设置）。' },
  ttsSampleRate: { type: 'number', description: 'proc_tts 输出采样率 Hz（0=服务端默认；可选如 8000/16000/22050/24000/32000/44100/48000）。' },
  ttsLanguage: { type: 'string', description: 'proc_tts 语种 / 语种增强提示（留空自动识别）。' },
  ttsInstruction: { type: 'string', description: 'proc_tts 自然语言语气/导演指令（百炼 --instruction / 火山 --context-texts / 阶跃 voice_label.style / 自定义 instructions）。' },
  ttsEmotionScale: { type: 'number', description: 'proc_tts 情绪强度（0=默认；火山 1–5 / 腾讯云 50–200，需同时设置 ttsEmotion）。' },
  ttsDialect: { type: 'string', description: 'proc_tts 方言（火山 Seed-TTS 2.0：dongbei / shaanxi / sichuan）。' },
  ttsSeed: { type: 'number', description: 'proc_tts 随机种子（-1=随机；百炼 0–65535 / 火山 seed）。' },
  ttsBitrate: { type: 'number', description: 'proc_tts 音频比特率 bps（0=默认；如 16000/32000/64000/128000/256000）。' },
  ttsSilenceMs: { type: 'number', description: 'proc_tts 句尾静音时长 ms（火山 Seed-TTS 2.0：0–30000）。' },
  ttsEnableSsml: { type: 'boolean', description: 'proc_tts 启用 SSML 标记解析（百炼 / 火山 Seed-TTS 2.0）。' },
  ttsTextNorm: { type: 'boolean', description: 'proc_tts 启用文本规范化 / LaTeX 公式朗读（MiniMax / 火山 / 腾讯云）。' },
  ttsEnableSubtitle: { type: 'boolean', description: 'proc_tts 同步返回字/句级字幕时间戳（火山 / MiniMax / 腾讯云）。' },
  ttsRefAudio: { type: 'string', description: 'proc_tts 参考音频路径（Seed Audio/分离）。' },
  ttsAudioTask: { type: 'string', enum: ['', 't2a', 'reference', 'separate', 'dubbing'], description: 'Seed Audio 1.5 任务模式。' },
  ttsRefAudios: { type: 'string', description: 'proc_tts 多参考音频（每行一条）。' },
  ttsRefImage: { type: 'string', description: 'Seed Audio TI2A 单图参考。' },
  ttsRefVideo: { type: 'string', description: 'Seed Audio TV2A/配音视频。' },
  ttsTargetLanguage: { type: 'string', description: 'Seed Audio 翻配目标语种（30种）。' },
  ttsGlossary: { type: 'string', description: '翻配术语表（每行 src=target，≤20）。' },
  ttsCustomSubtitle: { type: 'string', description: '翻配 SRT URL（与术语表互斥）。' },
  ttsIncludeVideo: { type: 'boolean', description: 'Seed Audio 返回 video_url。' },
  ttsIncludeSourceSub: { type: 'boolean', description: '翻配返回源语言字幕。' },
  ttsChannels: { type: 'number', description: '声道数（0默认/1/2）。' },
  ttsWatermark: { type: 'boolean', description: '听感水印 / AIGC 标识。' },
  ttsLatexRead: { type: 'boolean', description: 'MiniMax LaTeX 朗读。' },
  ttsPronunciation: { type: 'string', description: 'MiniMax 读音字典（每行 from/to）。' },
  ttsFastVoiceType: { type: 'string', description: '腾讯云 FastVoiceType 复刻音色。' },
  ttsSegmentRate: { type: 'number', description: '腾讯云 SegmentRate（0/1/2）。' },
  ttsDialogueEnhancement: { type: 'string', enum: ['off', 'low', 'medium', 'high'], description: 'Seed Audio 人声增强档位。' },
  ttsExtraParams: { type: 'string', description: 'proc_tts 附加 JSON 参数（仅自定义语音 API 合并到请求体）。' },
  remotionSize: { type: 'string' },
  remotionBuildNote: { type: 'string', description: '构建需求（只有它进构建 Agent）。' },
  tsx: { type: 'string', description: 'Composition.tsx 全文（导出 Main）。' },
  remotionFiles: { type: 'object', additionalProperties: true, description: '源码树；入口 Composition.tsx。' },
  remotionInputs: {
    type: 'array',
    description: '端子契约（通常由源码派生）。',
    items: {
      type: 'object',
      additionalProperties: true,
      properties: {
        key: { type: 'string' },
        kind: { type: 'string', enum: ['image', 'audio', 'video', 'text', 'number', 'boolean', 'json'] },
        label: { type: 'string' },
        list: { type: 'boolean' },
        required: { type: 'boolean' },
        default: { type: 'json' },
      },
    },
  },
  backgroundColor: { type: 'string' },
  fps: { type: 'number' },
  attempts: { type: 'number', description: '抽卡次数 1–10。' },
  outputPath: { type: 'string', description: '输出路径（.mp4 / .wav / .flac / .mp3）。' },
  voice: { type: 'string', description: 'breeze_gen 音色 id；空 = 用端子音频。' },
  breezeVoice: { type: 'string' },
  breezeMode: { type: 'string', enum: ['auto', 'clone', 'design', 'direction'] },
  breezeInstruction: { type: 'string' },
  breezeCfgScale: { type: 'number' },
  breezeSeed: { type: 'number' },
  breezeFormat: { type: 'string', enum: ['wav', 'flac', 'mp3'] },
  cot: { type: 'string', enum: ['full', 'melody', 'off'], description: 'yue_gen 思维链档位（full/melody/off）。' },
  style: { type: 'string', description: 'yue_gen 风格提示词。' },
  lyrics: { type: 'string', description: 'yue_gen 歌词（留空按纯器乐）。' },
  abc: { type: 'string', description: 'yue_gen 外接 ABC 乐谱（仅 cot=full/melody 有效）。' },
  audioDuration: { type: 'number', description: 'yue_gen 最大时长秒数（0=自动按歌词最长360s；10-360=按25tokens/s限长）。' },
  cfgScale: { type: 'number', description: 'yue_gen 文本引导强度（0=默认；0.1-20）。' },
  odeSteps: { type: 'number', description: 'yue_gen Flow-Matching 合成步数（0=默认32；4-64）。' },
  temperature: { type: 'number', description: 'yue_gen 采样温度（0=默认1.0；0.1-2.0）。' },
  topP: { type: 'number', description: 'yue_gen 核采样 top_p（0=默认0.95；0.1-1.0）。' },
  topK: { type: 'number', description: 'yue_gen top_k（0=默认100；1-500）。' },
  repetitionPenalty: { type: 'number', description: 'yue_gen 重复惩罚（0=默认1.2；1.0-2.0）。' },
  engine: { type: 'string', enum: ['ace_flash', 'ace_step', 'yue2'], description: 'music_studio_gen（本地音乐生成）引擎（ace_flash / ace_step / yue2）。' },
  taskType: { type: 'string', enum: ['text2music', 'cover', 'remix', 'repaint', 'extract', 'complete'], description: 'music_studio_gen 任务模式（ACE-Step 生效）。' },
  enableAbc: { type: 'boolean', description: 'music_studio_gen 是否启用 ABC 乐谱规划（ACE Flash）。' },
  lowVram: { type: 'string', enum: ['auto', 'on', 'off'], description: 'music_studio_gen 低显存模式（ACE Flash）。' },
  steps: { type: 'number', description: 'music_studio_gen 采样步数（0=引擎默认）。' },
  sepModel: { type: 'string', enum: ['htdemucs', 'deformer_s', 'deformer_m', 'bs_roformer_sw'], description: 'audio_stem_sep 分轨模型。' },
  overlapSeconds: { type: 'number', description: 'audio_stem_sep DeFormer 重叠秒数（0-3.9）。' },
  numOverlap: { type: 'number', description: 'audio_stem_sep BS-RoFormer SW 重叠档（1/2/4/8）。' },
  chunkSec: { type: 'number', description: 'audio_restore Apollo 分窗时长秒数（2-20）。' },
  overlapSec: { type: 'number', description: 'audio_restore Apollo 分窗重叠秒数（0.2-4）。' },
  midiModel: { type: 'string', enum: ['small', 'medium', 'large'], description: 'audio_to_midi MuScriptor 模型档位。' },
  instruments: { type: 'string', description: 'audio_to_midi 可选乐器白名单（逗号分隔）。' },
  numBeams: { type: 'number', description: 'audio_to_midi beam 宽度（默认 1）。' },
  videoMode: { type: 'string', enum: ['r2v', 'fl2va'], description: '首末帧 / 多参考；端口见技能。' },
  duration: { type: 'number', description: '秒：video_gen 4–15 / remotion 1–60。' },
  outputRes: { type: 'string', enum: ['auto', '480p', '720p', '1080p'] },
  postEnabled: { type: 'boolean' },
  postInterp: { type: 'boolean' },
  workflowId: { type: 'string', description: 'ComfyUI 工作流库 id（勿编造）。' },
  wfParamValues: { type: 'object', additionalProperties: true, description: 'ComfyUI 工作流映射参数键值对。' },
  wfPortMap: { type: 'object', additionalProperties: true },
  wfOutputs: { type: 'array', items: { type: 'object', additionalProperties: true } },
  customOutputNodeId: { type: 'string' },
  pluginParams: { type: 'object', additionalProperties: true, description: '用户自建插件（up_*）节点参数键值对。' },
  negative: { type: 'string', description: '负向提示词（flux3klein_gen / qwenimage_gen / krea2_gen / mossimage_gen / infinitetalk_gen）。' },
  ratioBucket: { type: 'string', description: '生图画幅比例档位（如 1:1 / 16:9 / 9:16 / 4:3 / 3:4）。' },
  width: { type: 'number' },
  height: { type: 'number' },
  steps: { type: 'number' },
  cfg: { type: 'number' },
  seed: { type: 'number' },
  rerollSeed: { type: 'boolean' },
  rolls: { type: 'number' },
  workflowMode: {
    type: 'string',
    enum: ['turbo', 'hires', 'raw', 'style_ref', 'sft', 'pro_tsr', 'edit'],
    description: 'krea2_gen（turbo / hires / raw / style_ref）或 mossimage_gen（sft / hires / pro_tsr / edit）出图工作流档。',
  },
  precision: {
    type: 'string',
    description: 'krea2_gen/mossimage_gen/qwenimage_gen/flux3klein_gen 底模精度档（krea2_gen 为 turbo_int8 / turbo_fp8 / raw_int8 / turbo_bf16；mossimage_gen 为 sft_int8 / sft_bf16 / base_int8 / base_bf16）。',
  },
  resTier: {
    type: 'string',
    description: 'krea2_gen/mossimage_gen/qwenimage_gen/flux3klein_gen 画幅档（krea2_gen / mossimage_gen 为 1mp / 1.5k）。',
  },
  stylePreset: {
    type: 'string',
    description: 'krea2_gen / mossimage_gen 一键风格预设 id（如 anime_cinematic_cg / epic_dark_fantasy / cinematic_poster_tsr）。',
  },
  loras: {
    type: 'array',
    description: 'krea2_gen / mossimage_gen 多 LoRA 堆叠（≤5 项）：[{name, strength?, enabled?, autoTrigger?, triggerWords?}]。',
    items: { type: 'object', additionalProperties: true },
  },
  hiresScale: { type: 'number', description: 'krea2_gen / mossimage_gen Hires 二阶段放大倍率（1.2–2.0，默认 1.5）。' },
  hiresDenoise: { type: 'number', description: 'krea2_gen / mossimage_gen 二阶段重绘幅度（0.2–0.75）。' },
  hiresSteps: { type: 'number', description: 'krea2_gen / mossimage_gen 二阶段精修步数（krea2 默认 6；mossimage 默认 12）。' },
  styleRefStrength: { type: 'number', description: 'krea2_gen Style Reference 参考引导强度（0–2，默认 1.0）。' },
  editLoraStrength: { type: 'number', description: 'mossimage_gen Edit Rank-64 指令修图适配器强度（0–2，默认 1.0）。' },
  promptEnhance: { type: 'boolean', description: 'krea2_gen / mossimage_gen 内置提示词扩写开关（TextGenerateV2）。' },
  scaleMode: { type: 'string', enum: ['4k', '2k', '2x', '4x'], description: 'image_upscale 超分辨率节点目标档位：4k（默认长边 3840）/ 2k（2048）/ 2x / 4x。' },
  maxLongSide: { type: 'number', description: 'image_upscale 输出最大长边像素上限（512–4096，默认 4096）。' },
  modelVariant: { type: 'string', enum: ['3b_int8', '7b_sharp_int8'], description: 'image_upscale 推理模型档位：3b_int8（默认）/ 7b_sharp_int8。' },
  colorFix: { type: 'string', enum: ['lab', 'wavelet', 'adain', 'none'], description: 'image_upscale 色彩一致性校正模式（默认 lab）。' },
  ctrlAction: { type: 'string', enum: ['run', 'clear'], description: '只建 run，不要 clear。' },
  refs: { type: 'array', items: { type: 'string' }, description: '要补进 prompt/task 的 @。' },
  delaySec: { type: 'number' },
  seqOutputs: { type: 'number' },
  seqGapSec: { type: 'number' },
  gateInputs: { type: 'number' },
  splitOutputs: { type: 'number' },
  counterEvery: { type: 'number' },
  counterCount: { type: 'number' },
  mutexInputs: { type: 'number' },
  mutexMode: { type: 'string', enum: ['first', 'priority', 'random'], description: '哪个输入胜出。' },
  netChannel: { type: 'number' },
  netProto: { type: 'string', enum: ['tcp', 'udp'] },
  netHost: { type: 'string' },
  netPort: { type: 'number' },
  netAutoListen: { type: 'boolean' },
  dbNodeId: { type: 'string', description: '镜像的数据库 super id。' },
  dbName: { type: 'string' },
  ctrlFillOnly: { type: 'boolean', description: '只填数据不触发运行。' },
  paramStrict: { type: 'boolean', description: '不合法整份拒绝。' },
  useCloudCompute: {
    type: 'boolean',
    description: '点亮或关闭节点「云」按钮（true=执行时租用云端算力，false=本机运行）；适用于 video_gen / qwenimage_gen / flux3klein_gen / krea2_gen / mossimage_gen / image_upscale / breeze_gen / yue_gen。',
  },
  x: { type: 'number' },
  y: { type: 'number' },
}

const NODE_SPEC = {
  type: 'object',
  additionalProperties: true,
  properties: {
    alias: { type: 'string', required: true, description: '本调用内局部名（必填）。' },
    kind: { type: 'string', required: true, enum: KINDS, description: '节点类型（必填）；图像参考节点用 input_image。' },
    ...NODE_PROPS,
  },
}

/* update 与 create 共用上面那份属性表：这里不再整表重复一遍（那会在工具 JSON 里
   序列化两次），只显式列定位与尺寸键，其余字段语义指向 create[]。
   渲染层 applyNodePatch 只认属性表内的字段（kind 建好即不可改）。 */
const UPDATE_SPEC = {
  type: 'object',
  additionalProperties: true,
  description: '可改字段与 create[] 的属性表同一份（省略的键保持原样，数组整体替换；kind 不可改）。',
  properties: {
    id: { type: 'string', description: '目标节点 id（最稳）。' },
    alias: { type: 'string', description: '本次 create[] 的 alias。' },
    title: { type: 'string', description: '按现有标题查找（须唯一）。' },
    setTitle: { type: 'string', description: '改标题（自动去重）。' },
    w: { type: 'number' },
    h: { type: 'number' },
  },
}

const PAIR_SPEC = {
  type: 'object',
  additionalProperties: false,
  properties: {
    from: { type: 'string', required: true, description: '源节点：id / alias / 唯一标题。' },
    to: { type: 'string', required: true, description: '目标节点：id / alias / 唯一标题。' },
    fromIndex: { type: 'number', description: '源的输出端子序号（默认 0）；judge 0 = YES、1 = NO；tool / function 按参数表数端子。' },
    toIndex: { type: 'number', description: '输入端子号（0 起始；省略 = 自动落点）。参数端子 = 9001；媒体 / 动态端子的槽位表见技能；接已占用的普通端子 = 替换旧线。' },
    rel: { type: 'boolean', description: '关系线：UML 直线，不传数据也不参与执行（忽略 fromIndex）。' },
    relLabel: { type: 'string', description: '关系线文字（如 调用 / 依赖）。' },
    relArrow: { type: 'string', enum: ['forward', 'backward', 'both', 'none'] },
  },
}

const GROUP_SPEC = {
  type: 'object',
  additionalProperties: false,
  description: '把节点与 text 标注打包成分区组（整组移动 / 缩放；划分输入区 / 批量区 / 输出区）。',
  properties: {
    title: { type: 'string', description: '组名，如 ① 输入区。' },
    nodes: { type: 'array', items: { type: 'string' }, description: '要包含的节点 id、alias 或标题；省略 = 本次 create[] 的全部节点。' },
    marks: { type: 'array', items: { type: 'string' }, description: '要包含的 text 标注 id / alias / 精确正文。' },
  },
}

function jsonResult(value) {
  return [{ type: 'text', text: JSON.stringify(value) }]
}

/* 返回体积收紧：canvas_get 默认档位从 standard 再降到 minimal —— 缺省只回「节点索引」：
   每节点只有 标题 / 描述(note) / 类别(kind)，重型块只留 nodes（marks / wires / groups /
   taskTree / superTree / tagCatalog / workflows / selection 一概不带），静态词表与视角
   （kinds / imageSizes / markColors / devFuncColors / cam / view）也不带。要配置字段显式传
   detail:"standard"（配置齐全 + 正文只给 *Len + markColors / devFuncColors / cam / view），
   要看全文再显式 detail:"full"（配合 ids / sections 收窄）。三张静态建图表（kinds /
   imageSizes / defaultImageSize）在任何档位都不默认带，显式传 sections:["refs"] 才取得到。
   默认给索引，等于一次读图不再把整图配置灌进长期历史。 */
const DEFAULT_GET_DETAIL = 'minimal'

/* 在返回体里带一句体积提示：让模型知道这次读了多少字符、怎么读更省。 */
function withGetHint(value, detail) {
  if (!value || typeof value !== 'object') return value
  const chars = JSON.stringify(value).length
  const nodes = Array.isArray(value.nodes) ? value.nodes.length : 0
  return Object.assign({}, value, {
    sizeHint:
      '本次返回 ' + chars + ' 字符 / ' + nodes + ' 个节点（detail=' + detail +
      '，默认 minimal 是纯节点索引：每节点只给 标题 / 描述 / 类别，配置、正文与连线 / 绘制 / 分组 / 树一律不给；要配置用 detail:"standard"，要全文用 detail:"full" + ids:[...] 收窄，' +
      '只用连线用 sections:["nodes","wires"]）。',
  })
}

function clipLabel(s, n) {
  const str = String(s == null ? '' : s).replace(/\s+/g, ' ').trim()
  return str.length > n ? str.slice(0, n) + '…' : str
}

/* 回执自足：每条 created / updated 带上位置、尺寸与端口占用摘要（端子 index/name/kind/已连数），
   模型改完不必再 canvas_get 回读才知道长什么样、哪个端子空着。 */
function editNodeReceipt(n, withAlias) {
  if (!n || typeof n !== 'object') return n
  const ref =
    (withAlias && n.alias ? n.alias + '=' : '') +
    clipLabel(n.title || n.id || '', 60) + '(' + clipLabel(n.kind || '', 24) + ')'
  return {
    ref,
    id: n.id,
    title: clipLabel(n.title || '', 60),
    kind: n.kind,
    x: n.x,
    y: n.y,
    w: n.w,
    h: n.h,
    ports: n.ports,
  }
}

/* canvas_edit 成功时渲染层会回一整份 canvasSnapshot（含全部节点正文），历史里最占体积。
   这里只留「改动回执」，需要看画布再走 mtnode_canvas_get。
   detail:"diff" = 只回本次 created/updated/connected/removed 明细，不回计数摘要与提示。 */
function editSummary(value, detail) {
  if (!value || typeof value !== 'object') return value
  const list = (v) => (Array.isArray(v) ? v : [])
  const created = list(value.created)
  const updated = list(value.updated)
  const connected = list(value.connected)
  const removed = list(value.removed)
  const createdMarks = list(value.createdMarks)
  const updatedMarks = list(value.updatedMarks)
  const removedMarks = list(value.removedMarks)
  const createdReceipt = created.map((n) => editNodeReceipt(n, true))
  const updatedReceipt = updated.map((n) => editNodeReceipt(n, false))
  const connectedReceipt = connected.map((w) => clipLabel((w && (w.fromTitle || w.from)) || '', 60) + '→' + clipLabel((w && (w.toTitle || w.to)) || '', 60))
  const removedReceipt = removed.map((id) => clipLabel(id, 60))
  if (detail === 'diff') {
    return {
      ok: value.ok !== false,
      created: createdReceipt,
      updated: updatedReceipt,
      connected: connectedReceipt,
      removed: removedReceipt,
      warnings: list(value.warnings),
    }
  }
  const out = {
    ok: value.ok !== false,
    counts: {
      created: created.length,
      updated: updated.length,
      connected: connected.length,
      removed: removed.length,
      marksCreated: createdMarks.length,
      marksUpdated: updatedMarks.length,
      marksRemoved: removedMarks.length,
      grouped: Array.isArray(value.groupedList) ? value.groupedList.length : (value.grouped ? 1 : 0),
    },
    /* alias 只在本调用内有效，下一轮定位靠标题 / id，故两个都给出 */
    created: createdReceipt,
    updated: updatedReceipt,
    connected: connectedReceipt,
    removed: removedReceipt,
    marks: createdMarks.concat(updatedMarks).map((m) =>
      (m && m.alias ? m.alias + '=' : '') + clipLabel((m && m.kind) || 'mark', 12) +
      (m && m.text ? ':' + clipLabel(m.text, 40) : '')),
    removedMarks: removedMarks.map((id) => clipLabel(id, 60)),
    warnings: list(value.warnings),
    hint: '整图快照已省略（回执已含位置 / 尺寸与端口占用，无需回读）；确要复核别的节点用 mtnode_canvas_get（detail:"minimal" 或 ids:[...]）。',
  }
  if (value.message) out.message = clipLabel(value.message, 80)
  if (value.grouped) out.grouped = clipLabel(value.grouped.title || value.grouped.id || '', 60)
  return out
}

export function apply(ctx) {
  const port = Number(process.env.MTNODE_BRIDGE_PORT || 0)
  let socket = null
  let buf = ''
  /** @type {Map<string, {resolve:(v:any)=>void, reject:(e:Error)=>void}>} */
  const pending = new Map()
  /* canvas_get 内容哈希缓存：哈希（渲染层给的结构哈希）+ 本次请求参数 都相同 = 同一份
     结果已经进过历史，直接回「无变化」短回执，不再重发整图。首读照常回全量。 */
  const getSeen = new Map()

  const send = (obj) => {
    if (socket && !socket.destroyed) {
      try { socket.write(JSON.stringify(obj) + '\n') } catch { /* gateway gone */ }
    }
  }

  const failAll = (err) => {
    for (const [id, p] of pending) {
      pending.delete(id)
      p.reject(err)
    }
  }

  const onLine = (line) => {
    let m
    try { m = JSON.parse(line) } catch { return }
    if (!m || typeof m.id !== 'string') return
    const p = pending.get(m.id)
    if (!p) return
    if (m.t === 'canvas-result') {
      pending.delete(m.id)
      if (m.ok === false) p.reject(new Error(String(m.error || 'canvas op failed')))
      else p.resolve(m.result == null ? { ok: true } : m.result)
    } else if (m.t === 'abort') {
      pending.delete(m.id)
      p.reject(new Error('canvas op aborted (task ended)'))
    }
  }

  const connect = () => {
    if (!Number.isInteger(port) || port <= 0) return
    const s = createConnection({ host: '127.0.0.1', port })
    socket = s
    s.on('data', (d) => {
      buf += d.toString()
      let i
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim()
        buf = buf.slice(i + 1)
        if (line) onLine(line)
      }
    })
    s.on('error', () => {})
    s.on('close', () => {
      if (socket === s) socket = null
      failAll(new Error('canvas channel closed'))
      setTimeout(connect, 2000)
    })
  }
  connect()

  /* 注册口（本文件里唯一的裁剪判定点）：三个闸都在 spawn 时定死，整台运行时一个形状。
     · env MTNODE_LEAN_TOOLS（设置里的「精简工具负载」）→ 不注册「可选能力」工具
       mtnode_app / mtnode_vision（集合见 LEAN_DROP_WHEN_LEAN）；
     · env MTNODE_NO_CANVAS（用户声明「与画布无关」的运行）→ 不注册画布主干
       mtnode_canvas_get / mtnode_canvas_edit / mtnode_app（集合见 CANVAS_FREE_DROP）；
       画布智能节点不进这一档 —— 它要读组内节点正文、按用户要求建节点 / 连线。
     · env MTNODE_HIDE_TOOLS（按运行算出的规范名单，真源 tool-visibility.mjs）→ 点名的
       工具整个不注册。走这条的是「Agent 工具许可」预设里被拒到点上的画布 / 应用 / 识图
       工具，以及开发绑定会话（noRead 档）整份裁掉的画布三件套 —— 含 mtnode_canvas_edit，
       这类会话按契约不读也不回写画布（名单见 app-db.js 的 DSH_TOOLS_DROPPED_BY_NO_READ，
       它是 CANVAS_FREE_DROP 的子集，因此与上面的整档闸取并集后不会重复）。
     两个标记与这份名单都进 runtime key（gateway.mjs 的 lean: / nc: / hx:），换档即冷起
     自己的运行时，绝不会出现「同一台运行时两种可见集」互相打爆提示缓存。网关同时在预设
     文本后补一句「这些工具不存在」，模型不会去撞没有的工具（见 LEAN_TOOLS_NOTE）。 */
  const lean = leanToolsOn()
  const noCanvas = noCanvasToolsOn()
  const hidden = hiddenToolsFromEnv()
  const register = (tool) => {
    const toolName = tool && tool.name
    if (lean && LEAN_DROP_WHEN_LEAN.has(toolName)) return
    if (noCanvas && CANVAS_FREE_DROP.has(toolName)) return
    if (hidden.has(toolName)) return
    ctx.tools.register(tool)
  }
  const rpc = (op, params, exec) => {
    if (!socket || socket.destroyed) {
      return Promise.reject(new Error('canvas channel unavailable (only works inside the MTNode app)'))
    }
    const id = randomUUID()
    /* 发起轮盖章:agent.id 就是该 agent 所在 session 的 id(dsh 里 Agent.id: SessionId,
       根 agent 由 restoreOrCreateConfigured → create(sessionId,…) 用 session id 建),
       与 bridge-plugin 的 question 帧取法一致。网关据此判归属;取不到 agent 就发空串,
       由网关 fail closed 直接 abort —— 归属不明的画布确认框绝不该弹给用户。 */
    const sessionId = exec && exec.agent ? String(exec.agent.id || '') : ''
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject })
      send({ t: 'canvas', id, sessionId, op, params: params || {} })
      const onAbort = () => {
        if (!pending.has(id)) return
        pending.delete(id)
        send({ t: 'drop', id, sessionId })
        reject(new Error('canvas op aborted'))
      }
      exec && exec.signal && exec.signal.addEventListener('abort', onAbort, { once: true })
    })
  }

  register(defineTool({
    name: 'mtnode_canvas_get',
    description: GET_DESC,
    parameters: {
      detail: {
        type: 'string',
        enum: ['minimal', 'standard', 'full'],
        description:
          'Node field granularity. DEFAULT (when omitted) = "minimal": per node only title / note / kind (标题 / 描述 / 类别) — no id, no position, no status, no config fields, no bodies, and no heavy block (marks / wires / groups / trees) either. standard = minimal + all per-kind config fields (provider/model/size/paths/timer/net/control/…, db_table rows, input_file files) + body *lengths* only, no body text, and the build references (markColors, devFuncColors, cam/view) — WITHOUT kinds / imageSizes / defaultImageSize; get those three static tables explicitly with sections:["refs"]. full = everything incl. full text bodies (input_text.text, prompt, task, jscode), rows, files — you must ask for it explicitly, ideally with ids:[...] so only the nodes you need come back heavy.',
      },
      ids: {
        type: 'array',
        items: { type: 'string' },
        description:
          'Return ONLY these nodes (match by node id or unique title). Wires are restricted to the selected nodes. Use with detail:"full" to fetch a single node\'s complete config cheaply.',
      },
      scope: {
        type: 'string',
        description:
          'Read ONLY the inside of this super / dev / db node (id or unique title). "global" = whole canvas. Inspect one shell without pulling the whole graph into context.',
      },
      scopeDepth: {
        type: 'string',
        enum: ['direct', 'all'],
        description:
          'With scope: "direct" = that shell plus its direct children (default) · "all" = the whole subtree underneath it.',
      },
      bodies: {
        type: 'boolean',
        description:
          'Include full body text (text/prompt/task, and 素材节点各条目的正文 / 媒体路径). Default: true when detail="full", false otherwise. When false, *Len counts are still returned.',
      },
      bodyLimit: {
        type: 'number',
        description:
          'Truncate each body value to N characters (0 = no limit, default). *Len fields always report the true length.',
      },
      sections: {
        type: 'array',
        items: { type: 'string' },
        description:
          'Whitelist of the heavy top-level blocks: nodes, marks, wires, groups, superTree, tagCatalog, workflows, selection, plus refs = 三张静态建图表 kinds / imageSizes / defaultImageSize. At detail "minimal" ONLY nodes is returned unless you name others here（只查连线就用 ["nodes","wires"]）; at "standard" / "full" the default is all of them and this list narrows it — EXCEPT refs: 它在任何档位都默认缺席，只有显式点名才回。The small envelope (workflow, scopeInfo, assistScope / scopeNote) is always included.',
      },
    },
    timeoutMs: 15000,
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => jsonResult(value),
    },
    async execute(args, exec) {
      const a = Object.assign({}, args || {})
      if (a.detail !== 'minimal' && a.detail !== 'standard' && a.detail !== 'full') {
        a.detail = DEFAULT_GET_DETAIL
      }
      const value = await rpc('get', a, exec)
      const hash = value && typeof value.contentHash === 'string' ? value.contentHash : ''
      if (hash) {
        const key = hash + '|' + JSON.stringify(a)
        if (getSeen.has(key)) {
          return jsonResult({
            ok: true,
            unchanged: true,
            contentHash: hash,
            sizeHint: '画布结构自上次读取以来无变化，本次 0 个节点重发（约 90 字符，同一份结果已在本会话历史里）。要节点正文用 ids:[...] + detail:"full"。',
          })
        }
        if (getSeen.size > 200) getSeen.clear()
        getSeen.set(key, true)
      }
      return withGetHint(value, a.detail)
    },
  }))

  register(defineTool({
    name: 'mtnode_app',
    description: APP_DESC,
    parameters: {
      action: {
        type: 'string',
        required: true,
        enum: [
          'status',
          'list_workflows',
          'rename_workflow',
          'delete_workflow',
          'select_nodes',
          'undo',
          'redo',
          'export_canvas_png',
          'list_dsh_plugins',
          'install_dsh_plugin',
          'remove_dsh_plugin',
          'set_dsh_plugin',
          'get_proxy',
          'set_proxy',
          'test_proxy',
          'get_ui_scale',
          'set_ui_scale',
        ],
        description: 'App-level action to perform.',
      },
      node: {
        type: 'string',
        description: 'For select_nodes: node id or unique title.',
      },
      nodes: {
        type: 'array',
        items: { type: 'string' },
        description: 'For select_nodes: multiple ids or unique titles.',
      },
      workflow: {
        type: 'string',
        description:
          'For rename/delete: workflow id or exact name — when the run is locked to its own canvas（会话所属画布）, that canvas is the only valid target.',
      },
      name: {
        type: 'string',
        description:
          'For rename_workflow: display name.',
      },
      pkg: {
        type: 'string',
        description:
          'For install_dsh_plugin / remove_dsh_plugin / set_dsh_plugin: an installed package name, or a name / URL / path / .tgz the user gave verbatim.',
      },
      path: {
        type: 'string',
        description:
          'For export_canvas_png: absolute .png output path. Omit = the PNG is written into the canvas asset folder and that path is returned.',
      },
      plugin: {
        type: 'string',
        description: 'Alias of pkg for DSH plugin actions.',
      },
      enabled: {
        type: 'boolean',
        description: 'For set_dsh_plugin: true = mount, false = unmount. For set_proxy: true = enable proxy, false = disable.',
      },
      proxyUrl: {
        type: 'string',
        description: 'For set_proxy / test_proxy: proxy URL such as socks5://127.0.0.1:8400 or http://127.0.0.1:8400.',
      },
      targetUrl: {
        type: 'string',
        description: 'For test_proxy: URL to test through the proxy (default https://www.google.com/generate_204).',
      },
      scopes: {
        type: 'array',
        items: { type: 'string' },
        description: 'For set_proxy: scoped targets (currently restricted to ["suno", "codex"]).',
      },
      scale: {
        type: 'number',
        description: 'For set_ui_scale: factor 0.5–2.5 or percent 50–250.',
      },
      id: {
        type: 'string',
        description: 'For set_dsh_plugin: optional cordis row id when disambiguating.',
      },
    },
    timeoutMs: 600000,
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => jsonResult(value),
    },
    async execute(args, exec) {
      return rpc('app', args || {}, exec)
    },
  }))

  register(defineTool({
    name: 'mtnode_canvas_edit',
    description: EDIT_DESC,
    parameters: {
      create: {
        type: 'array',
        description: '要新增的节点；alias 必填，本次调用内的 connect / update / refs 用它引用这个新节点。',
        items: NODE_SPEC,
      },
      update: {
        type: 'array',
        description: '补丁已有或本次新建的节点：按 id / alias / 唯一标题定位，可改字段与 create[] 同一份属性表（kind 不可改）。',
        items: UPDATE_SPEC,
      },
      connect: {
        type: 'array',
        description: '连线：源 → 目标。表达关系的 UML 直线（不传数据、不参与执行）用 rel:true + relLabel / relArrow。',
        items: PAIR_SPEC,
      },
      disconnect: {
        type: 'array',
        description: '删除匹配 from→to 的连线；字段与 connect[] 同一份表（from / to / fromIndex，断关系线带 rel:true）。',
        items: { type: 'object', additionalProperties: true },
      },
      superConnect: {
        type: 'array',
        description:
          '跨 super / 跨层级连通两个节点：[{from,to}]（字段同 connect[]）。按「内 → 直属壳输出端子 → … → 目标壳输入端子 → 内」逐层桥接，每段只连直接父子，绝不越级；同一对重复调用不新建线。需 canvas_super。',
        items: { type: 'object', additionalProperties: true },
      },
      remove: {
        type: 'array',
        items: { type: 'string' },
        description: '要删除的节点 id / alias / 唯一标题；正在运行本任务的节点删不掉。',
      },
      group: GROUP_SPEC,
      groups: {
        type: 'array',
        items: GROUP_SPEC,
        description: '一次创建多个分区组（划分输入区 / 批量区 / 输出区，替代不支持的 box 标注）。',
      },
      createMarks: {
        type: 'array',
        description: '画布文本标注（仅支持 kind:"text"，分区域框请用 groups）。',
        items: MARK_SPEC,
      },
      marks: {
        type: 'array',
        description: 'createMarks 的旧别名，字段完全相同。',
        items: { type: 'object', additionalProperties: true },
      },
      updateMarks: {
        type: 'array',
        description: '改已有绘制（按 id / createMarks 的 alias / 精确正文定位）。',
        items: MARK_UPDATE_SPEC,
      },
      removeMarks: {
        type: 'array',
        items: { type: 'string' },
        description: '要删除的绘制 id / alias / 精确正文。',
      },
      layout: {
        type: 'boolean',
        description: '自动排版：默认不重排已有节点，新建完整工作流或大幅改结构时显式传 true 自动排版。',
      },
      setWorkflowName: {
        type: 'string',
        description: '改当前画布标签名（可选）。',
      },
      setCloudComputeAll: {
        type: 'boolean',
        description: '一键点亮（true）或关闭（false）画布中所有支持云端算力的节点（video_gen / qwenimage_gen / flux3klein_gen / krea2_gen / mossimage_gen / image_upscale / breeze_gen / yue_gen）的「云」按钮。',
      },
      detail: {
        type: 'string',
        enum: ['summary', 'diff'],
        description:
          '回执口径：summary（默认）= 计数摘要 + created/updated 明细（含 x/y/w/h 与端口占用）；diff = 只回本次 created/updated/connected/removed 明细，不回计数摘要。回执已自足，无需回读画布。',
      },
    },
    timeoutMs: 300000,
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => jsonResult(value),
    },
    async execute(args, exec) {
      const a = args || {}
      return editSummary(await rpc('edit', a, exec), a.detail)
    },
  }))

  const VISION_DESC = `Vision subagent: inspect a local image with a multimodal (vision) model and return a text answer. Use when you need to READ pixels mid-task — e.g. game UI layout, screenshot OCR, icon/button recognition, verifying a generated image — without wiring a permanent vision node.

Requirements:
- imagePath must be an absolute path on THIS machine (workflow asset path, screenshot file, etc.).
- question: what to look for (Chinese OK). Be specific.
- FIRST CALL in this app requires user permission (host shows Allow once / Always allow / Deny), unless the user already set Always allow / full-access / session allow in the top-right Approvals button.
- The host picks a vision model by provider order then model order in Settings → Model services (DeepSeek Official's deepseek-flash reads images natively; any other vision-capable OpenAI-compatible provider works too).
- Prefer this over attaching large image batches to the main agent prompt (saves tokens; avoids N² batch mistakes).
- Do not use for generating new images — only for understanding existing ones.`

  register(defineTool({
    name: 'mtnode_vision',
    description: VISION_DESC,
    parameters: {
      imagePath: {
        type: 'string',
        required: true,
        description: 'Absolute path to a local image file to inspect.',
      },
      question: {
        type: 'string',
        required: true,
        description:
          'What to look for / ask about the image (e.g. describe the game HUD and list clickable buttons).',
      },
      model: {
        type: 'string',
        description: 'Optional vision model id; omit to use the host default vision route.',
      },
    },
    timeoutMs: 180000,
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => jsonResult(value),
    },
    async execute(args, exec) {
      return rpc('vision', args || {}, exec)
    },
  }))
}
