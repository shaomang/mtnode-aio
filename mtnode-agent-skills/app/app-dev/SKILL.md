---
name: mtnode-app-dev
title: MTNode 应用开发
description: 开发 MTNode「应用」（应用中心 / 插件 kind=window）：静态页契约、两套宿主桥、能力位、数据落盘与常见坑。
---

# MTNode 应用开发

MTNode 里的「应用」＝一份**静态** HTML / JS / CSS，由宿主用独立窗口装载，并注入一座**白名单能力桥**。两种窗口宿主：

| 宿主 | 桥（window 上的名字） | 谁来装 | 数据落点 |
| --- | --- | --- | --- |
| **应用中心**（顶栏「应用」；用户自建 / 云端下载） | **`window.appHost`**（`preload-app.js` + `apps-store.js`） | `apps-store.js` `openAppWindow`，`loadFile` 应用安装根目录 `<id>/` 的入口页 | `<数据目录>/apps-data/<id>/data.json`（可在窗口里改） |
| 插件窗口（「插件」对话框里 `kind: "window"` 的卡片） | `window.pluginApi`（= `window.forumApi`，`plugins/preload-window.js` + `plugins/main-app-plugins.js`） | 插件宿主，解包到 `<数据目录>/app-plugins/<id>/runtime/` | `<数据目录>/app-plugins/<id>/data.json` |

**新写应用优先照「应用中心」那一套**（脚手架的主路）；插件窗口那套的接口差异见第二节的对照表，脚手架 `apphost.js` 会自动探测两套，写一套代码两边都能跑。

本技能管这两种窗口应用。带本地后端 + 控制台窗 + 画布节点的插件（music3 / h3 / tts / llama / …）见 `mtnode-plugin-dev`，两者不要混。

所有结论来自当前仓库真实代码，**唯一真源**：`preload-app.js` + `apps-store.js`（应用中心桥与宿主）、`plugins/preload-window.js`（插件窗口桥）、`build.json`（打包白名单）。与代码冲突时以代码为准，并回来修订本文件。

**脚手架**：`templates/app-scaffold/`（随包分发，`build.json` 的 `files` 已含 `templates/**`）＝ 首次开发某个应用时**复制进它的源码目录**的源，占位符替换即得最小可用应用；
里面五件套：`apphost.js`（桥探测与降级 + 模型四件 + 多模态 `text()` + **图像三件 `imageModels` / `image` / `cancelImage`**）、
`app-model.js`（右上「模型」选择位，下拉分「文本模型 / 图像后端」两区）、`model.css`、`store.js`（脏标记 + 防抖存盘 + flush）、
`close.js`（关窗收尾注册）、`app.js`（业务示范：便签 + 文字/图像提问）。

**按 `capabilities` 决定复制哪些文件**：目标应用 `app.json` 的 `capabilities.textInput` 为真才复制 `speech.js` /
`speech.css`。**新建应用默认全开**（`textInput` / `showDictate` / `showAuthor` / `imageGen` / `showComplete` 缺省 true，见 `renderer/app-app-flow.js` 的 `appsCreateApp`），
所以新建出来的应用**带**这两个文件；只有用户在中栏「预览」条的 ⚙「应用设置」里把 `textInput` 关掉时才不带。
`showComplete`（输入补全）**不涉及文件复制** —— 宿主注入的是 `renderer/app-fim.js` 自己，入口页一个字都不用加。
**能力位改动只写 `app.json` 的声明，绝不重写入口页**（`apps-store.js` 的 `appCapabilitiesSet`）——
`index.html` 一个字都不动，手改过的页面内容原样保留；听写条与作者标签都只由宿主按声明注入。
`capabilities.showDictate` 决定**应用窗口底部那条宿主注入的听写条**显不显示：这一位为真，宿主才注入
`renderer/app-speech-ui.js`，**注入进来即默认可见**（`markShown`，没有隐藏标记）；条尾「收起」/ `apSpeechHide()`
只在本次窗口内藏它（不写回 `app.json`），`apSpeechReveal()` 唤回，`apSpeechHidden()` 问现状。
这条条有**两种转录模式**（与画布那枚话筒同一套口径，2026-02 二轮）：点话筒 / 点 **footer 里那枚小话筒**按
「关闭 → **持续转录** → **按键转录** → 关闭」循环 —— 持续转录按「说完一句的停顿」（默认 1500ms，`apSpeechSilenceMs(ms)` 可调）
逐句转写；按键转录**按住 F1 说话、松开立刻识别**这一句（判键走 `ev.code`，前卷 240ms，那枚小话筒按住同样能说）。
**F2** 是持续转录的开 / 关（按键转录态下按它回关闭），`Esc` 与「收起」停止。
每句定稿**落进采集开始时焦点所在的那个输入框**（`input`/`textarea`/`contenteditable`，原生 `execCommand("insertText")`，
行尾补空格；焦点跑了先挂住、`focusin` 补写）—— 自己监听 `"mtnode-dictate"` 又自己写一遍的应用请调 `apSpeechInsert(false)`。
话筒右侧还有一枚 **✨ AI 增强** Toggle（默认关）：走 `appHost.textGenStream`（不带 `model` = 跟随该应用选择 /
宿主默认，`thinking:"off"`，**不传** `maxTokens`），system prompt 只做同音字 / 标点 / 断句 / 语气词清理，
user = 这一句 + 极短上下文（约 400 字符）；失败 / 超时 / 没配模型一律回落原始识别（绝不吞话）。
**入口页里不再内联任何听写 UI**（`templates/app-default/dict.js` 与
`apps-store.js` 的 `dictScriptTag()` 内联路径已随本轮改动删除）；老应用页面里那份旧内联段在打开
「应用设置」时由 `clearLegacyDictInline()` 幂等清掉（只认我们自己的标记）。
`capabilities.showAuthor` 决定**应用 footer 里那枚宿主注入的作者 / 版本按钮**显不显示（与听写条同一条机制）：
宿主注入 `renderer/app-author-ui.js`，它现在**常驻在 footer 里的一行**（不再贴视口左下角浮空、也不再
`opacity:0` 藏起来等人 hover），写着 `@作者 - v版本`（如 `@ms2308 - v1.0.1`），**点一下弹只读「应用详情」**
（图标 / 标题 / 应用 id / 作者 / 版本 / 说明 / 标签 / 数据目录，出口只有 ✕ 与 Esc —— 浮层不做「点外部即关」）。
落点顺序：① 听写条落好的那个宿主（`#mtnode-dictate-zone` 的父元素 —— 两枚 footer 元信息同一行）
② 应用自己的 `<footer>` / `.app-foot` / `.foot` / `#appFoot`（连中两次量到看不见才搬走）③ 宿主自建的
固定底栏（听写条已经拉过一条就借它，绝不叠第二条）。名字与版本由宿主给：
`app.json` 的 `author` → 当前登录账号昵称（两级回落，系统占位名 `u_xxxxxxxx` 不算名字）；
版本取 `app.json` 的 `version`，**上架过的开发副本则取上架版本**（本机缓存里云端目录中「我这支」的
`latestVersion`，查不到退回 `app.json` 的 `cloud.version`）——于是 footer 里的版号与应用中心里那个数字永远同一个；
上架成功时渲染层会把上架版本写回 `app.json`（`apps:setMeta` 的 `version`，只收 `x.y.z`），两边不会各自漂。
**名字与版本缺任一个 / 未登录且没写过作者 → 这枚按钮整枚不出现**（不写「未知作者」）。配色只取应用自己主题的
`--bg/--fg/--muted/--accent/--line`（与听写条同一份 palette 口径），深浅底都不突兀。
注入闸门只看 `capabilities.showAuthor`（`preload-app.js` 的 `maybeInjectAppUi` + `apps-store.js` 的 `hostCapabilities`），
**两套宿主同一条闸门**：独立窗口由 preload 注入，画布里的应用节点 / 开发页预览由 `iframeAppUiSource` 把同一份
脚本连同清单（`window.__mtnodeAuthorTag`）内联进去 —— dock 与独立窗口一致（此前内嵌形态整块不注）。
应用侧**不用写任何代码**；要在别处显示「谁做的、哪一版」，调 `appHost.authorTag()`（见第二节桥表，内嵌形态也有）。
`capabilities.imageGen` 只是声明，出图接口与文本接口一样始终可调。
`capabilities.showComplete` 决定**应用里的输入框带不带 AI 补全**（2026-11 用户需求：「补全应当作为一个基础功能
打通，使得应用中可以默认开启实现自动补全」）：这一位为真，宿主把 `renderer/app-fim.js`（与主窗口同一份内核）
注入应用页，应用里**每个 `input` / `textarea` 自动获得**两种补全 —— ① 自动：边打字边在光标后给出半透明建议；
② 手动：按 **Tab** 现场要一次（第一下触发、第二下采纳），等模型时光标后转一圈「补全中 ⋯」，`Esc` 丢弃，
`Shift/Ctrl/Alt + Tab` 仍归页面自己。注入前宿主把配置写成页面世界的纯值 `window.__mtnodeFimSettings`
（`{ on, auto, manual, delayMs, maxTokens, model }`，读的是用户配置里的 `fim` 段，只读不写）；
请求走 `appHost.textGenStream`（`temperature:0`、`thinking:"off"`、`messages` 用 `<prefix>…</prefix><suffix>…</suffix>`），
**服务商与 Key 仍只在主进程**，应用拿不到。
**缺省是开**：`apps-capabilities.js` 给 `showComplete` 标了 `defaultOn: true`，所以**存量应用（含云端包）不写这一位也照样有补全** ——
「应用里每个输入框都能补全」是**基础功能**，不是逐个应用去声明的东西。**想关只有显式 `false`**（写进 `app.json`，
或在「应用设置」里取消勾选），单只输入框（密码 / 金额这类敏感字段）用 `data-fim="off"`。
两套宿主的闸门同一条：独立窗口 `preload-app.js` 的 `maybeInjectAppUi`（注入 `<script src>`），
内嵌预览 `apps-store.js` 的 `iframeAppUiSource`（内联同一份源码 + `appUiFimPrelude`）；
两处读的都是**归一后**的值（`normCapabilities` / `effectiveCapabilities`），别在闸门里另写一份缺省。
应用侧**不用写一行代码**；想自己接管就用属性 `data-fim="off"` 标记那些不该补全的输入框（敏感字段，如密码 / 金额）。
**形态（写界面时按这个预期排布局）**：多行建议 = **光标行下方的实色不透明卡片**（`rgb(10,16,22)` + `Tab 采纳 · Esc 丢弃`，
ghost 一个字都不进正文流、压不到下面的正文）；单行建议 = 光标后的**内联半透明** ghost；
**正文由别的层画的控件**（`color` / `-webkit-text-fill-color` 透明，如 mt-tex 的 `#codeHl`）连单行也走卡片 ——
所以**应用不要自己再画一套补全 UI**（会与宿主那份叠成两套字）。细节在 `renderer/app-fim.js` 的 overlay 段头注释。
**要如实告诉用户费用口径**：这一位是「每个输入框边打边补全」= 会真的发模型请求（有 400ms 防抖、单飞、按
`prefix+suffix+model` 命中缓存、没配服务商时静默不出），要省钱就分级关：单框 `data-fim="off"` → 应用设置里取消勾选 →
主窗「输入补全」面板 / `Ctrl+Tab` 总开关。
新建应用的**默认欢迎页**在 `templates/app-default/index.html`（`apps-store.js` 的 `defaultPageHtml()` 读它），与脚手架同一套设计语言与同一段上手文案。

**默认随应用生成 AGENTS.md（不必问用户）**：复制脚手架时，把 `templates/app-agents/AGENTS.md` 一并复制成**该应用根目录的 `AGENTS.md`**
（与 `index.html` 同级），再按该应用的实际情况补全其中的目录约定与「不要修改」清单。目标目录里**已经有 `AGENTS.md` 的不要覆盖**
（那是用户自己写的共识）；已有 `agent.md` 入口文件同理，别动它。这份文件是下个会话（人写的或 AI 写的）接手时先读的东西。

**界面设计先按 impeccable 规范**：动手写应用界面（默认页 / 脚手架 / 任何窗口页）之前，先加载 `mtnode-agent-skills/app/impeccable/`（`SKILL.md` 入门，`reference/craft-floor.md` 是底线，`reference/operate.md` 讲产品界面）；项目里若已有 `PRODUCT.md` / `DESIGN.md` 就先读它们，改完用该技能的检测器自查一遍。

---

## 一、应用契约（四条硬线）

1. **纯静态**：只有 HTML / JS / CSS（+ 图标、字体、json 数据等静态资源）。没有 Node、没有 `require`、没有 `import` 主程序模块。
   `index.html` 用**相对路径**引用同目录资源（`./style.css`、`./app.js`、`./assets/…`）。
2. **本身不依赖 appHost**：`window.appHost` / `window.pluginApi` **都可能不存在**（用浏览器直接打开 index.html、旧版本宿主、桥被裁剪）。
   应用必须在**没有任何 appHost 的情况下仍能启动并可用**：数据退回内存、功能按能力缺失降级、界面明确告知而不是白屏或抛异常。
   优先只调用 `typeof host.x === "function"` 判过的能力（脚手架 `apphost.js` 的 `window.AppHost.cap` 已把这层包好）。
3. **内容要落盘**：存档只走桥（应用中心 `dataWrite` / 插件窗口 `dataSet`），**不要**用 `localStorage` 当存档、**不要**往应用目录写文件；
   自动存盘（脏标记 + 防抖）+ 关窗前强制冲刷是默认姿势（脚手架 `store.js` + `close.js`，见第三节）。
4. **需要后端 / 模型 / 文件能力时才调 appHost，且必须优雅降级**：没有对应接口时不假装成功、不静默丢数据。
   appHost 是**白名单桥**，只暴露第二节列出的那些方法；**没有的接口就是没有**，不要发明（见第六节）。
5. **应用目录只有源码，整包 ≤ 10MB；后端一律「首次启动时自我安装」**（硬规则）：
   应用目录里只放 HTML / JS / CSS / 图标 / 静态数据与 `backend/backend.json` 这类**源码与清单** ——
   **不打包** venv、`node_modules`、模型权重、预编译二进制、随包运行时。云服务器空间与流量有限，
   **应用整包（含上架 zip）不得超过 10MB**，超了就是有东西该挪出去；需要重能力的应用转为
   本地后端插件（`mtnode-plugin-dev`）或把运行时装到数据目录。任何后端依赖都写成
   **按需安装**：首次打开 / 用户点「安装」时才下载并装到**数据目录**（`<数据目录>/…`，绝不落应用安装目录，
   `app-backend-pack.js` 只铺源码、`work/` 与 `runtime/` 留在数据目录），装完写标记、失败可重试；
   没装后端时页面仍要能启动并说明「点这里安装」。

窗口内的运行环境事实（`openWindowPlugin` 固定）：`contextIsolation: true`、`nodeIntegration: false`、`sandbox: false`；
`setWindowOpenHandler` 只把 http/https 交给系统浏览器，其余一律 deny；`will-navigate` 阻止离开本页。

---

## 二、appHost 能力清单（两套桥对照）

不要假设还有 `window.api`（那是**主窗口**渲染层的桥，应用窗口里没有）。

| 能力 | 应用中心窗口 `window.appHost`（`preload-app.js`） | 插件窗口 `window.pluginApi`（= `window.forumApi`） |
| --- | --- | --- |
| 应用 id | `id`（宿主按发送方窗口认应用，应用侧拿不到别人的） | `id`（`--mtnode-plugin-id=` 注入，取不到是 `""`） |
| **数据读写（整份）** | `dataRead({file?})` → `{ok,data,file,migrated}`；`dataWrite(data,{file?})` → `{ok,bytes}` | `dataGet()` → `{ok,data}`；`dataSet(data)` → `{ok}` |
| **数据文件夹** | `dataDirGet()` → `{ok,dir,root,def,exists,file,allow}`；`dataDirPick()`（用户亲自选）；`dataDirOpen()`；`dataDirReset()`（回默认） | —（路径由宿主管，应用看不到） |
| 键值存储（老写法） | `storageGet/Set/All/Remove`（内部走同一个 `data.json` 的 `kv`） | —（用 `dataGet`/`dataSet` 自己存对象） |
| 账号摘要 | `account()` → `{ok,loggedIn,user,encryption}`（无 token） | `authGetState()` / `authMe()` / `authLoginPassword` / `authChangePassword` / `authLogout` / `onAuthChanged(cb)` |
| **本机清单摘要（谁做的 / 哪一版）** | `authorTag()` → `{ok,name,version,id,title,description,tags,icon,dataDir}`（`icon` 是宿主读好的 data URL；名字版本凑不齐回 `{ok:false,code:"no_author_tag"}`）。**注入 footer 里那枚作者 / 版本按钮用的就是它**（内嵌形态也走它：`authorTag` 已在预览桥上）；应用自己想在别处显示也可以用（与语音 / 图像同一条纪律：能力位只管宿主注不注入，桥上接口始终在） | — |
| 创意工坊请求 | —（应用中心窗口没有网络面） | `storeRequest({method,path,json,anon})`（主进程持 token） |
| 选图 / 压图 / 缓存 | — | `pickImage()` / `compressImage()` / `cacheImage(id,base64)` / `readCachedImage(id)` |
| 模型能力（可选） | `textGenStream(opts, cb)`（**文字 + 图像多模态**；**默认关思考**，`opts.thinking` 认 `off / on(=high) / low / high / max`，非法值回 `bad_thinking`；回执带 `finishReason` / `truncated` / `reasoningChars`）。宿主注入的**听写条「AI 增强」就是它的标准用法**：`{ messages:[{role:"system",…},{role:"user",…}], thinking:"off", temperature:0.2 }` —— **不带 `model`**（跟随该应用的选择 / 宿主默认）、**不传 `maxTokens`**，失败 / 超时回落原文（见第七节坑表）· 脚手架另有 `AppHost.json(opts)`（要 JSON 就用它）· `imageGen(opts)` / `imageEdit(opts)`（出图 / 图生图，见第六节） · `hostModels()` / `hostModel()` / `hostSetModel(id)`（模型从 MTNode 继承）· `pickImage()` 系统选图。**服务商与 Key 只留主进程**，应用只能给 prompt / messages / model(清单内 id) / 温度 / 图像路径或 dataURL；**maxTokens 别随手设**（它是思考+正文共用预算，见第七节） | —（插件窗口这套没有模型桥：见第六节的正路 —— `pickImage` + 自己的后端，或升级为本地后端插件） |
| **生命周期** | `close()`（关自己窗口）· `quit()`（连 MTNode 一起退）· **`onWillClose(cb)`**（关窗前收尾，见第三节） | `close()` · `onShown(cb)` · `onAuthChanged(cb)` |
| **画布读写**（重能力，需声明 canvasHost） | `canvas.info()` / `list()` / `pick()`（用户重选绑定画布）· `graph()` / `nodes()` / `node(id)` / `form(id)`（表单带 `byLabel`）· `updateForm(id, values)` / `addNode(opts)` / `updateNode(id, patch)` / `removeNode(id)` / `connect({from,to})` / `disconnect(id)` / `save()` · **`runNode(id, {attempts})` / `nodeOutput(id)` / `cancelNode(id)`**（执行画布节点 / 读最近一次产物 / 等同画布「终止」，见 2.1.2）· `select(ids)` / `view()` / `setView(v)`（**只对用户眼前那张画布有效**，后台回 `not_foreground`） | `pluginApi.canvas.*`（同名同形；目标 = 用户当前打开的那张，插件没有绑定画布） |
| **Agent 会话**（重能力，需声明 canvasHost） | `agent.bound()` / `sessions()` / `create(opts)` / `bind(sessionId)` / `send(text,{sessionId?})` / `cancel(sessionId)` / `onEvent(cb)`（收 `{type:"agent",sessionId,frame}`；`frame.type` = text / tool / approval / question / done / error…） | `pluginApi.agent.*` |
| 画布工作目录文件 | `fs.root()` / `readText(rel)` / `writeText(rel, content)` / `list(rel)` / `mkdir` / `remove` / `exists`（根 = 那张画布的工作目录，越界回 `outside`，单文件 ≤ 8MB） | `pluginApi.fs.*` |
| 本机后端工具 | `tools.list()` / `tools.call(id, args)`（「重后端」面板里已登记的工具） · **`tools.install(id)`**（装应用自带的本地后端：铺源码到 `<数据目录>/backends/<id>/` + 登记 + 起服务 + 等 `/health`，见 `app-backend-pack.js`）—— 应用的**首次打开时自装**走这条，不把运行时塞进应用包 | `pluginApi.tools.*` |
| **语音合成**（重能力，需声明 `canvasHost`） | `audio.synth(opts)` → `{ok, path, bytes}`（`appHost.tts(opts)` 是它的薄别名，两种写法都认）；`audio.presets()` → `{ok, dir, presets}`；`audio.status()` → `{ok, backend, running, busy}`；`audio.cancel()`。**产物写盘并回 path**（不回 base64 —— 应用没有二进制写口），`opts.outputPath` **必填**且只能落在画布工作目录内（越界 `outside`），同一后端忙时回 `busy` | —（插件窗口没有这条：合成能力用本机后端插件自己提供） |
| **素材库**（重能力，需声明 `assetHost`） | `assets.root()` / `scan()` / `readItem({id,itemId?,index?,withDataUrl?})` / `create({catRel?,displayName,desc?})` / `addItem({id,type,title?,content?,srcPath?,base64?})` / `importFile({paths,name?,category?,desc?})` / `importFiles({id,paths})` / `updateText({id,itemId,content,title?})` / `updateMeta({id,displayName?,desc?,catRel?})` / `removeItem({id,itemId})` / `deleteAsset({id})`；`canvas.addAssetNode({id|rel,x?,y?})` 在应用画布上建一颗绑定该素材的节点。**归属硬口径：应用只能改删自己创建的素材与条目**（别人的回 `{ok:false,code:"forbidden"}`）；删除进回收站、改文本留 `.versions/` | —（插件窗口一律 `not_supported`） |
| 联网 | `net.fetch(url)`（经宿主取 http(s)；应用页自己的 fetch 仍受 CSP / 跨域约束） | `pluginApi.net.fetch(url)` |

调用前一律先探测：`typeof host.dataWrite === "function"`，缺就走降级分支。**脚手架的 `window.AppHost` 把两套桥统一成一套名字**
（`getData`/`setData`/`dataDir*`/`storage*`/`accountText`/`request`/`on`/`onShown`/`onWillClose`/`close`/`quit`），新应用照它写即可。

**调用样例**（先探测、再调用、失败不炸）：

```js
/* 脚手架统一层：两套桥都认，缺能力自动降级 */
const H = window.AppHost;

/* 数据落盘：带脏标记 + 防抖 + 关窗冲刷（store.js） */
const store = window.Store.create({ host: H, file: "data.json", debounceMs: 400, initial: { notes: [] } });
await store.load();            // 启动读回（老 storage/store.json 首次读会自动迁移过来）
store.set({ notes: notes });   // 改完标脏，防抖后自动写盘
store.flush();                 // 想立刻落盘时手动调
if (!store.persisted) showBanner("本次数据不会保存");   // 桥缺席：内存态 + 明确提示

/* 数据文件夹：显示 / 打开 / 让用户改 */
const info = await H.dataDirGet();          // { ok, dir, root, def, exists }
// info.dir 显示给用户；info.def=false 说明是用户改过的地方
await H.dataDirPick();                      // 弹系统目录框（只有用户亲自选的那一次生效）
await H.dataDirOpen();                      // 在资源管理器中打开
await H.dataDirReset();                     // 回默认数据根（只删指针，不删文件）

/* 账号摘要（两套桥都走这一个名字） */
const line = await H.accountText();         // "未登录" / 昵称 / "未接入宿主"
```

**生命周期 / 事件**：窗口 `ready-to-show` 与 `did-finish-load` 后宿主会 show 并置顶（应用中心窗口还会按需发 `apps:windowChanged`）。
事件订阅**都返回退订函数**，应用在收尾时退订（见第三节），避免重复绑定。

### 2.1 画布与 agent：三条硬口径（写这几族代码前必读）

1. **目标画布 = 这个应用对应的那张**，不是用户此刻打开的那张。默认是与应用同 id 的画布（新建应用时后台建好的）；
   不存在时宿主弹窗让用户选一次并记住，`canvas.pick()` 可主动重选。目标画布没打开时宿主**后台加载**它，不动用户视图。
2. **声明即放行（永久允许）**：`app.json` 的 `capabilities.canvasHost`（管 `canvas` / `fs` / `audio` / `tools` / `net`）、
   `agentHost`（管 `agent`）与 `assetHost`（管 `assets`）要为真，否则回 `not_declared`；勾上就是永久允许，
   **没有「首次调用弹一次授权窗」这一步**；在「应用设置」里取消勾选 = 当场收回。**主窗口关着时一律回 `not_ready`**（画布真源与 agent 运行态只在主窗口渲染层）。
3. **写画布 = 走同一套写入口**（撤销栈 / 落盘 / 表单归一化同源）。前台画布的改动进用户撤销栈，后台画布**不进**
   （`pushHistory` 在后台模式下早退）。写完用回执 `ok` 判断，别假设「一定写进去了」。

```js
/* 读写画布 + 让 agent 对着这张画布干活（脚手架已把两套桥统一成 AppHost.canvas / agent） */
const H = window.AppHost;
if (!H.cap.canvas) { showBanner("这个宿主没有画布能力"); return; }   // 缺能力先降级，别当异常

const g = await H.canvas.graph();                       // { ok, nodes, wires, … }
const f = await H.canvas.form(nodeId);                  // { ok, formName, fields, values, byLabel, file }
await H.canvas.updateForm(nodeId, { 标题: "新标题" });    // 只改给出的字段，其余原样保留
const n = await H.canvas.addNode({ kind: "input_text", x: 0, y: 0 });
await H.canvas.connect({ from: n.id, to: nodeId });

H.agent.onEvent(function (ev) { paint(ev.sessionId, ev.frame); });   // frame.type: text / tool / done / error…
await H.agent.send("把这张画布上的标题都改成英文");                     // 没绑会话时宿主自己建一条并绑到本应用的画布
```

常见错误码：`not_declared` / `denied` / `not_ready` / `timeout` / `no_canvas` / `not_foreground` / `outside` / `no_workdir`。
**一律如实显示**（别把 `not_foreground` 写成「成功了」——那是宿主在保护用户当前视图）。

### 2.1.2 在画布上跑图像节点：建图 → 连线 → 执行 → 取产物

应用不止能建节点，还能**真把它跑起来**并拿到图。三条接口：

| 接口 | 回执 / 语义 |
| --- | --- |
| `canvas.runNode(id, { attempts })` | **等到跑完再回**：`{ ok, nodeId, title, kind, artifacts, images, paths, meta, elapsedMs }`。`attempts` 默认 **1 张**（不继承节点自己存的多次，1–10，跑完把原值还回去）；上游没跑过的自动补齐（与用户手点 ▶ 完全一致）；同节点已有运行在飞 → 等它结束直接回它那轮的产物（不重复出图、不多花一次钱）；**没有工作目录 → `code:"no_workspace"`，不弹窗**；被 `cancelNode` 停掉 → `code:"cancelled"`（已落盘的产物还在） |
| `canvas.nodeOutput(id)` | 该节点**最近一次运行**的产物，形状同上（不含 `elapsedMs`）；从没跑过也回 `ok:true`（`artifacts` 为空、`meta.hasOutput=false`） |
| `canvas.cancelNode(id)` | 等同画布上的「终止」：这颗节点上在跑的都停（含用户手点 ▶ 那次），回 `{ ok, wasRunning, running }` |

- `artifacts` 每项：`{ kind, path, text, attempt, item?, ok?, itemError?, error? }`，`path` 一律是**本机绝对路径**（图落画布资产目录，与手点 ▶ 同一管道）；`images` 只挑图像产物。
- `meta`：`{ model, provider, size, seed, attempts, attemptErrors:[{attempt,error}], hasOutput }` —— 抽卡「3 张只成 2 张」时，成功在 `artifacts`、失败在 `meta.attemptErrors`。
- **任意 kind 都能跑**（含 `save` / 控制类 / `super`）：`save` 会真写盘、控制类会改画布状态，宿主如实回执、不设白名单。
- 宿主**不给 `runNode` 挂超时**（出图可能几分钟）：长任务自己用 `Promise.race` + `cancelNode` 收口。
- 执行完宿主自动存盘；运行态 / 进度画在画布节点上（与手动执行一致），**不回推 progress 事件**。

```js
const H = window.AppHost;
if (!H.cap.canvas) { showBanner("这个宿主没有画布能力"); return; }

/* 1) 搭一张最小出图链路：提示词 → 图像节点（参考图同理，挂 input_image） */
const txt = await H.canvas.addNode({ kind: "input_text", x: 0, y: 0 });
const img = await H.canvas.addNode({ kind: "proc_image", x: 320, y: 0 });
await H.canvas.updateForm(txt.id, { 文本: "雨夜的霓虹街角，电影感" });
await H.canvas.connect({ from: txt.id, to: img.id, toIndex: 0 });

/* 2) 跑它（默认 1 张；要抽卡传 attempts） */
const r = await H.canvas.runNode(img.id, { attempts: 2 });
if (!r.ok) {
  if (r.code === "no_workspace") showBanner("先在 MTNode 顶栏给画布选一个工作目录");
  else if (r.code === "cancelled") note("已终止");
  else showBanner(r.error);
  return;
}
const paths = r.images;                       // 本机绝对路径，用之前先 fs.exists 复核
for (const p of paths) if (!(await H.fs.exists(p)).exists) showBanner("产物不在：" + p);
console.log(r.meta.seed, r.meta.size, r.meta.model, r.elapsedMs);

/* 3) 之后想再取一次（不用重跑）/ 想中途叫停 */
const again = await H.canvas.nodeOutput(img.id);
await H.canvas.cancelNode(img.id);
```

### 2.1.1 语音合成：产物落盘，回 path 不回 base64

应用窗口**只有文本写盘**（`fs.writeText` 收 UTF-8），wav 的二进制落不进去，所以合成走宿主通道，
宿主写进画布工作目录再把**绝对路径**回给应用 —— 应用拿它 `fs.exists` 复核，与「产物必须验过才算完成」的纪律一致。

```js
const H = window.AppHost;
const tts = (H.audio && H.audio.synth) || H.tts;      // 两种宿主形态都认（同一个实现）
if (typeof tts !== "function") { note("这个宿主没有语音合成通道"); return; }

const r = await tts({
  text: "旁白正文",              // 必填
  presetId: "p_xxx",            // 角色预设 id（清单用 H.audio.presets()）
  instruction: "压低、放慢",      // 可选：语气 / 发声指令
  outputPath: "story2video/voice/01.wav",   // **必填**，相对画布工作目录或绝对路径都收
});
if (!r.ok) {
  // no_text / no_path / outside / busy / no_local_backend / preset_missing / no_file …
  show(r.error);
} else {
  const ok = await H.fs.exists(r.path);        // 真复核一次再当成功
  audio.src = "file:///" + r.path.replace(/\\/g, "/");
}
```

不看能力就画按钮 = 用户点下去才知道不行：**界面先写通道事实**（`typeof tts === "function"` 有没有、`audio.status()` 的
`running` / `busy`），缺了当场提示，别让用户试。

---

## 三、三件基础设施（每个应用都要有）

### 3.1 正确关闭（关窗 = 先请应用收尾，再关）

宿主 `close()` **不会**直接销毁窗口，而是：

```
按钮 → host.close() → 主进程 closeAppWindow(id) → webContents.send("apps:willClose")
     → 应用把所有收尾动作跑完 → ipcRenderer.invoke("apps:ackClose") → 主进程 w.close()
     （应用忘了回包 / 卡住：WILL_CLOSE_MS = 1500ms 到点直接关，绝不钉住窗口）
```

主程序退出（`before-quit` → `shutdownApps()`）走的**同一条**；`quit()`（连 MTNode 一起退）也是先让该应用收尾，再请主进程正常退出。

应用侧要做的就一件事：**把「写盘 + 退订」挂进收尾钩子**（脚手架 `close.js`）：

```js
window.AppClose.on(() => Promise.all([store.flush(), Promise.resolve(H.offAll())]));
```

`close.js` 还挂了 `visibilitychange(hidden)` / `pagehide` / `beforeunload` 三处兜底冲刷（主程序被强杀时最后一道闸），
但**主路是 willClose 握手**：只有它会等在飞的那次写盘完成。

### 3.2 内容落盘（默认数据根）

- 默认落点：`<数据目录>/apps-data/<id>/data.json`（`apps-store.js` 的 `appDataRoot`）。**不跟应用安装目录走** —— 升级 / 卸载不带走数据。
- 形态：整份 JSON，**原子写**（tmp + rename），整份上限 `2MB`（超了回 `{ok:false,error:"应用数据超出上限（2MB）"}`）。
- 文件名白名单：`data.json`（老名字 `store.json` 兼容）；**不许带分隔符 / `..` / 盘符**（`normDataFileName` 会拒）。
- **老数据自动迁移**：首次读时若 `data.json` 不在、而应用安装目录里的 `<id>/storage/store.json` 在，
  宿主自动把它迁到默认数据根（旧文件保留、不删）；只在「还没有 data.json」时搬，且**只搬默认数据根**，绝不动用户另选过的文件夹。
- 撤写白名单：只有「默认数据根 + 用户亲自选过的文件夹」是合法落点（`dataAllowList`），别的路径一律拒绝。

### 3.3 数据文件夹（用户可改）

- 默认 = 默认数据根；用户可以在**应用窗口里**（`dataDirPick()`）改 —— 应用中心那一行**本轮已撤**，
  现在只在右上角齿轮那枚「应用设置」窗里**只读**显示该应用的数据目录 + 一个「打开」按钮。
- 路径**只能来自用户在系统目录框里亲自选的那一次**：`dataDirPick` 是宿主自己弹的框，应用（与 agent）传不了路径；主进程侧 `pickAppDataDir` 无宿主窗口直接拒绝。
- 改完**不搬数据**：新目录当场生效（没有就建），旧目录文件原样留着；「恢复默认」只删指针（`dataDir.json`），也不删文件。
- 指针存 `<数据目录>/apps-data/<id>/dataDir.json`：选在根内记**相对名**（换数据目录 / 换机器仍认），选在根外记绝对路径；落在应用目录里 / 盘根一律不认（回落默认数据根）。
- 应用窗口里还有状态徽标（「自定义位置」「还没写过数据」）与打开 / 更改… / 恢复默认三个动作；应用中心的
  「应用设置」窗只给**只读**路径 + 打开（这一格不再有改数据文件夹的入口）。

---

## 四、应用目录结构

```
<应用 id>/                        zip 根；应用中心的源码目录 / 插件窗口解包后到 runtime/
  index.html                      入口（app.json 的 entry，默认 index.html；宿主只认 .html）
  AGENTS.md                       本应用的开发共识（目录约定 / 不要修改清单 / 能力桥用法 / 数据落盘 / 设计规范）
                                  —— 从 templates/app-agents/AGENTS.md 复制，**默认就建、不询问**；已有则保留
  apphost.js                      桥探测与优雅降级（脚手架之一；两套桥都认 + 模型四件 + 多模态 text()）
  app-model.js                    模型选择位（右上「模型」按钮 + 下拉，模型从 MTNode 继承）
  model.css                       模型选择位与示例区样式
  store.js                        内容落盘：脏标记 + 防抖自动存盘 + flush()
  close.js                        关窗收尾：AppClose.on(cb) 登记，宿主关窗前跑完
  app.js                          逻辑
  style.css                       样式
  app.json                        自描述元数据（下节；离线 / 本地开发 / 发布自检用）
  assets/…                        图标 / 图片 / 字体 / 静态 json
```

宿主机上落点（**应用自己不要写这些路径**，只能通过 appHost 间接读写）：

```
应用中心这套：
  应用根目录/<AppName>/                    源码目录（**固定**：库 `<数据目录>/apps`、开发 `<数据目录>/apps-dev`；
                                           升级 / 卸载 / 删除应用 = 整目录替换或进回收站，别往里写数据）
  <数据目录>/apps-data/<id>/data.json      应用数据（默认数据根；dataRead / dataWrite 的落点）
  <数据目录>/apps-data/<id>/dataDir.json   数据文件夹指针（用户改过才有）
  <数据目录>/apps-models.json              各应用选的模型（宿主侧，按应用 id；卸载时清掉那一项）

插件窗口这套：
  <数据目录>/app-plugins/<id>/             默认 %APPDATA%\pipeline-console\app-plugins\<id>\
    runtime/                                解包后的应用静态文件（升级 = 整目录替换）
    installed.json                          宿主写的安装元数据
    data.json                               appPlugins:dataGet / dataSet 的落点
```

**本地开发目录建议**：直接把应用源码放在一个普通文件夹里（如 `apps/<id>/`），目录名与 `app.json` 的 `id` 保持一致；
应用中心「开发」页可以直接把这个目录当预览源（`mtnode-preview://<id>/<entry>?_host=1`），改完刷新即见。

**预览里也有宿主桥（本轮共识）**：开发页中栏那只预览 iframe 里 `window.appHost` **是有的**
（主进程按 `_host=1` 往页面最前面注入「宿主桥小助手」，接口与独立窗口逐字同形状；
不带 `_host=1` 直接开那个 url 才是纯静态预览）。写应用时按「有宿主」写就行，不必为预览单独降级；
两条差别要知道：

- 预览里 `close()` / `quit()` 回 `code:"preview_no_window"`（预览没有「自己的窗口」）；
- **该应用已在独立窗口运行时，预览为只读**：`dataWrite` / `storageSet` / `storageRemove` /
  `hostSetModel` / `hostImageSetModel` / `imageGen` / `imageEdit` / `dataDirPick` / `dataDirReset`
  回 `code:"readonly_preview"`（回执另带 `previewReadOnly:true`），读、文本生成、转写、账号、选图照常；
  应用侧同步判据：`window.__mtnodePreviewHost.readOnly`（真时 `localStorage` / `sessionStorage`
  已被换成内存态，不会悄悄写进浏览器存档）。

---

## 五、`app.json`：应用自描述元数据

`build.json` 的 `files` 已含 `templates/**`，脚手架 `templates/app-scaffold/app.json` 是范本。字段口径**对齐云端目录词条**
（`plugins/catalog.default.json` → `normalizePlugin`），**当前宿主不读 app.json**：真正生效的窗口参数与卡片信息来自云端
`catalog.json` / 本地 `catalog.default.json`。app.json 的用途是：让 zip 自描述、本地开发时一眼看清契约、发布打 zip 前做校验。

```jsonc
{
  "id": "my-app",                       // 必填，^[A-Za-z0-9][A-Za-z0-9._-]{1,63}$，必须与目录名 / catalog 词条 id 一致
  "kind": "window",                     // 窗口类应用固定 "window"（KNOWN_KINDS 白名单里有它）
  "entry": "index.html",                // 入口，必须 .html，仓库内相对路径，不含 .. 与盘符
  "version": "1.0.0",                   // 应用版本（与 catalog 词条、installed.json 比对更新）
  "minAppVersion": "1.2.0",             // 需要的最低 MTNode 版本；宿主低于它时卡片按「请更新应用」处理（可省）
  "title":    { "zh": "我的应用", "en": "My App" },        // 卡片标题
  "subtitle": { "zh": "一句话说明", "en": "One-liner" },   // 卡片副标题
  "icon": "my-app.png",                 // 图标名：1:1 PNG，发布放 plugins/icons/<id>.png（可省，缺省 <id>.png）
  "window": {
    "width": 380, "height": 520,        // 被夹到 280–1200 / 320–1200；缺省 380x520
    "minWidth": 280, "minHeight": 320,  // 可省
    "frame": false,                     // 默认 false：无系统标题栏，关闭按钮要自己做
    "transparent": true,                // 默认 true：窗口透明，自己画圆角背景
    "alwaysOnTop": true,                // 默认 true
    "skipTaskbar": true                 // 默认 true：不在任务栏留按钮
  },
  "description": "给用户看的一段说明（可省）",
  "permissions": ["storage", "account"] // 可选：自述用到的 appHost 能力，便于发布前审查
}
```

窗口位置由宿主固定贴在**主窗口右侧**（`pluginRightBounds`，工作区右边距 16px、垂直居中），应用**不能**指定坐标。

**`window.frame` 宿主不读**：应用窗口一律无框（没有系统标题栏），写 `frame: true` 不会变出标题栏。拖动与关闭只有两条路 ——
页面自绘（`.drag` 拖动区 + 关闭按钮接 `close()`），或交给宿主顶栏（`app.json` 的 `capabilities.windowChrome`，缺省 **开** =
宿主注入一条可拖动 + 关闭 ✕ 的顶栏；页面自己画了标题栏就写 `false` 关掉，别两套叠在一起）。

**顶栏由宿主自动让位**：注入顶栏时宿主会把 `body` 的 `padding-top` 抬到 `max(页面原值, 30px)`
（`<html>` 上挂 `--mtnode-chrome-h` = 30px 与量到的基线 `--mtnode-chrome-body-pt`，`max` 保护让老页面
自己写过 30px 的不会变成 60px），所以**页面不要再自己加 `padding-top`**。残余限制：`#root{position:fixed;inset:0}`
这类定位满屏容器、以及自绘 sticky / fixed 贴顶 header 的页面，`body` 的 padding 推不动它们，内容仍可能被压住 ——
这类页面应自绘标题栏（写 `capabilities.windowChrome: false`，或调 `window.__mtnodeWindowChrome.hide()`）。

---

## 六、模型能力：从 MTNode 继承（三条硬线）

**事实（别猜，也别再回答「应用桥只有文本、模型看不见图」）**：应用中心窗口（`window.appHost`）**有**模型能力，
而且是**多模态**的 —— 文字与图像可以一起发给模型（真源：`preload-app.js` + `apps-store.js` 的 `hostTextStream` /
`hostSpec` / `buildMessages`，以及 `main.js` 的 `buildRequestSpec`）。三条硬线：

1. **模型从 MTNode 继承**：应用侧**永远拿不到**服务商与 API Key（那是主进程的事），
   但可以在 MTNode 已配置的模型清单里挑一个：
   ```js
   const list = await appHost.hostModels();          // { ok, models, selected, hasAny, hasVision, defaultModel }
   // models[0] = { id:"auto" } = 跟随 MTNode 默认；其余每项 { id, label, providerId, providerName, vision }
   await appHost.hostSetModel("deepseek-flash");     // 只认清单里的 id / "auto"，越界回 { ok:false, code:"bad_model" }
   ```
   **选择由宿主按应用 id 持久化**（`<数据目录>/apps-models.json`，原子写）—— 应用重写代码、清自己的数据都不丢。
2. **应用渲染页里必须有一个选模型的位置**：给用户看的入口，比如顶栏「模型」按钮 / 下拉（脚手架
   `app-model.js` + `index.html` 的 `#modelBtn` + `#modelMenu` 就是这一位，两行接入）。**没有这一位的应用不算交付完成**：
   用户没配服务商时唯一的自救路径就是它。这一位在「一个可用模型都没有」时必须**置灰并写清去哪里配**
   （MTNode 设置 · 模型服务），不能静默。
3. **无模型 / 断网 / 模型不支持识图 → 明确提示，绝不降级**：一律回**结构化错误码**，界面按码给可操作的一句话：

   | code | 含义 | 界面该怎么提示 |
   | --- | --- | --- |
   | `no_provider` | MTNode 里没有可用文本服务商（没配 Key / 没配 baseUrl） | 去 MTNode「设置 · 模型服务」填好；模型位置灰 |
   | `no_vision` | 本次带图，但当前模型 / 服务商不支持识图 | 「换一个带『支持识图』的模型」并高亮模型位 |
   | `bad_model` | 传的模型 id 不在已配置清单里 | 让用户重新选一次 |
   | `bad_image` / `too_many_images` / `too_large` | 图像读不出 / 一条消息超 8 张 / 合计超 10MB | 换图或减少张数 |
   | `offline` / `http_401` / `http_429` … | 断网、超时、鉴权、限流、余额 | 提示检查网络 / 服务商配置；**不要**自动换模型重发 |
   | `cancelled` | 用户在系统选图框里点了取消 | **不是报错**，恢复按钮即可，别弹红字 |

   「降级」= 偷偷换成本地模型 / 丢掉图只用文字 / 假装成功，**一律禁止**。

**多模态怎么发**（`opts.messages[].content` 支持字符串或分片数组；`opts.model` 缺省 = 跟随 MTNode 默认）：

```js
/* 最省事：脚手架 AppHost.text(prompt, { images, model, system, onDelta }) */
const r = await AppHost.text("这张图里有什么？用一句话说", {
  model: M.model(),                       // "" = 跟随 MTNode 默认
  images: ["C:/pics/a.png", dataUrl],     // 本机绝对路径 或 data:image/png;base64,…
  onDelta: (t) => (out.textContent += t)  // 可选：流式增量
});
if (!r.ok) out.textContent = AppModel.errorText(r);   // 结构化错误码 → 当前语言的一句话
else out.textContent = r.text;

/* 原生桥写法（不用脚手架） */
appHost.textGenStream({
  model: "deepseek-flash",
  messages: [{ role: "user", content: [
    { type: "text", text: "这张图里有什么？" },
    { type: "image_url", image_url: { url: "C:/pics/a.png" } }   // 路径或 dataURL 都行
  ]}]
}, (msg) => { if (msg.type === "delta") out.textContent += msg.text; });

/* 要模型给 JSON：用脚手架的 json()（关思考 + 剥围栏 + 截断感知 + 重试一次），别自己 parse */
const j = await AppHost.json({ system: "You output strict JSON.", prompt: "给出 5 个词：…" });
if (!j.ok) out.textContent = j.error;          // code: truncated / not_json / no_provider …
else use(j.data);                              // 已经解析好的对象
```

- 图像**只能**从这两处来：应用自己手里的 dataURL，或 `appHost.pickImage()`（宿主弹系统选图框，只回 `{ok,path}`，
  用户取消回 `{ok:false, code:"cancelled"}`）。**读盘 / 解码 / 缩放全在主进程**（与画布节点同一份 `shrinkImageBuffer`，
  长边 ≤1080），页面拿不到任意文件内容；上限：**一条消息 8 张图、合计 10MB**。
- `pickImage()` 在**插件窗口那套桥也有**（`plugins/preload-window.js` 的 `forum:pickImage` 转发，返回压缩后的 base64），
  但那套桥**没有**文本生成 —— 插件窗口要用模型，仍走 `mtnode-plugin-dev` 的正路。

应用窗口**拿不到**的东西（别写这类代码，写了就是 bug）：`window.api`（主窗口的桥）、MTNode 的画布 / 工具 / dsh
（应用窗口不能 `require`、不能起子进程、不能跑 dsh）。

| 需求 | 正解 |
| --- | --- |
| 应用要有 LLM / 识图能力 | `appHost.textGenStream`（多模态）+ `hostModels()` 选模型；模型与 Key 留在主进程 |
| 应用要出图 | `appHost.imageGen(opts, cb?)`（文生图 · 每次一张，回 base64 / dataUrl；`cb` 收进度）与 **`appHost.imageEdit(opts, cb?)`**（显式图生图 / 图像编辑，参考图必填，没给回 `no_ref_image`，**不降级**成文生图）：**后端从 MTNode 继承** —— 云端图像服务商（含「图像模型挂在 text_openai 卡上」那种）或本机图像后端。清单 `hostImageModels()`（每项带 `refImages` / `maxRefImages` / `strength` 能力字段，界面据此置灰），选择 `hostImageSetModel(id)`，取消 `imageGenCancel(reqId)`；参考图 `opts.images`（本机路径或 dataURL，**整组**下发：云端 `/images/edits` 多图按顺序对应「图1 / 图2…」，本机按各后端的 `maxRefImages` 上限）走图生图 / 图像编辑；`opts.strength`（0–1，0 = 只作前缀条件、1 = 最强）**只有本机图像后端认**（看 `strength` 能力字段），云端传了在回执 `warnings` 里如实说明并忽略；本机后端与音乐 / 视频共用一个全局锁，忙时回 `code:"busy_media"`。**产物落盘看 `opts.outputDir`**：给了就把图写进那个目录、回执里带 `path`（本机与云端**同一语义**，云端写不进去回 `image_write_failed`）；不给就落 `<数据目录>\apps-data\<id>\gen`（云端同样回 `path`）。要做「出图 → 后续步骤用这张文件」的链路，一律给 `outputDir` 并用 `fs.exists(path)` 复核，不要拿 `base64` 假装已落盘 |
| 应用要更重的本地能力（本地模型 / 语音 / 视频 / 自己的后端） | 升级为**本地后端插件**（见 `mtnode-plugin-dev`）：主进程宿主用 `dsh/mtnode-llm-creds.js` 的 `resolveDshRunAuth(getDataDir())` 复用设置里的 Key |
| 纯提示词工具（不需要真调用模型） | 应用内拼好提示词，交给全局助手 / 画布工作流（`proc_text` / `proc_image` / 智能节点） |
| 需要联网但创意工坊服务端还没有路由 | 先在 `store-saas/server.mjs` 补路由，应用再用 `storeRequest` 调 |

---

## 七、常见坑

| 坑 | 后果 | 正解 |
| --- | --- | --- |
| 在应用里访问 `window.api`（主窗口的桥） | 永远 `undefined`，功能全哑 | 应用窗口只有 `window.appHost`（应用中心）或 `window.pluginApi` / `window.forumApi`（插件窗口） |
| 只认 `window.pluginApi`、不认 `window.appHost` | 在应用中心窗口里功能全哑（没有 `dataGet`） | 用脚手架的 `apphost.js` 统一探测；新代码优先按 `appHost` 那套写 |
| 关了窗口最后一条内容没了 | 直接 `close()` 而没冲刷未落盘的内容 | 把 `store.flush()` 挂进 `AppClose.on(cb)`（`close.js` 已挂，主进程还会等 1.5s） |
| 以为 `close()` 会等你写完 | 实际宿主发 `apps:willClose` 等你回包 / 超时才关；不登记钩子就是「立刻走」 | 收尾只写在 `AppClose.on` / `onWillClose` 里，别只写 `beforeunload` |
| 往应用安装目录写数据 | 升级 / 卸载整目录替换带走数据，启动体检还会报警 | 数据只走 `dataWrite` / `dataSet`（默认数据根 `<数据目录>/apps-data/<id>/`） |
| 自己拼数据文件路径 / 想写别的文件名 | 宿主白名单只认 `data.json`（+ 兼容 `store.json`），越界一律拒绝 | 走 `dataDirGet()` 拿路径显示，写入交给宿主（固定文件名 + 原子写） |
| 应用自己传一个目录当数据文件夹 | 宿主不认（路径只能来自用户在系统目录框里亲自选的那一次） | 让用户点「更改」→ `dataDirPick()`；应用只显示 `dataDirGet()` 的结果 |
| 以为改数据文件夹会顺手搬数据 | 走神：**不搬**（新目录当场生效，旧文件原样留着） | 需要搬就在切换前自己读出来、切完写回去（脚手架示范：先 `flush()` 再切） |
| 把宿主对象传进 `<iframe>` / 子框架 | 自造的子框架里 **没有** appHost（桥只注入顶层文档） | 别跨框架传引用：由顶层调 appHost，再把结果 `postMessage` 给 iframe（**开发页中栏的预览 iframe 是唯一例外**：宿主自己往那一帧注入桥，见第四节「预览里也有宿主桥」） |
| 忘了探能力就 `await host.dataWrite(...)` | appHost 缺席时抛异常 / 白屏 | 一律 `typeof host.x === "function"` 先判，缺能力走降级分支 |
| 用 `fetch('./data.json')`、XHR 读本地文件 | `file://` 下被拦，读不到 | 静态数据直接写进 JS（`const DATA = {...}`）或做成 `<script>` 引入 |
| 资源写成绝对路径 / `<base href="/">` | 换机器、打包后 404 | 全部相对路径（`./app.js`、`./assets/a.png`） |
| 把 token / 密钥写进 `data.json` | 明文落盘、便于泄露 | 凭据只走宿主的 `account` / `authGetState`（token 只留主进程），应用侧一个字节都不落 |
| 把 localStorage 当存档 | 窗口 `file://` 下 localStorage 来源不稳（清缓存 / 换路径即丢） | 存档走 `store.js`（内部 `dataWrite` / `dataSet`） |
| 假设窗口大小 / 位置可自定 | 被宿主夹到合法区间；插件窗口位置固定在主窗口右侧 | 用 `minWidth` / `minHeight` 声明下限，布局自适应 |
| `frame:false` 却没做关闭按钮 | 用户关不掉应用（只能关主程序） | 画自己的关闭按钮 → `host.close()`；或留着 `capabilities.windowChrome`（缺省开）让宿主补顶栏 |
| 以为 `window.frame: true` 能给出系统标题栏 | 窗口其实仍是无框，拖动 / 关闭都没做，用户拖不动也关不掉 | `window.frame` 宿主不读：所有应用窗口都是无框，靠自绘拖动区 + 关闭按钮，或宿主顶栏（`capabilities.windowChrome`，自己画了标题栏就写 `false`） |
| 页面又自己加了 `body{padding-top:30px}`（或把 `--mtnode-chrome-h` 当自己的间距用），想给顶栏让位 | 宿主现在**自动让位**：`padding-top` 被抬到 `max(页面原值, 30px)` —— 自己再加一层就是白留的空白 | 删掉自己那句 `padding-top`；页面另有固定间距需求就写在自己的内容容器上，别写在 `body` |
| `#root{position:fixed;inset:0}` / 自绘 sticky·fixed 贴顶 header 的页面，顶栏压住了内容 | `body` 的 `padding-top` 推不动定位容器与固定定位元素 | 这类页面自绘标题栏：`capabilities.windowChrome: false`（或调 `window.__mtnodeWindowChrome.hide()`），别指望宿主让位 |
| `onShown` / `onAuthChanged` 不退订 | 重开窗口重复绑定、回调叠加 | 保存返回的退订函数，收尾钩子里调（脚手架挂进 `AppClose.on`） |
| 以为窗口就是 `app.json` 里的尺寸 | 实际生效的是云端 catalog 词条（app.json 只是自描述） | 发版时同步 catalog 词条的 `entry` / `version` / `window` |
| 以为 `canvas.*` 改的是用户眼前那张画布 | 它改的是**这个应用绑定的那张**；用户可能正看着另一张（改对了但「看不见变化」） | 用 `canvas.info()` 的 `id` / `foreground` 判断；要用户眼前那张就 `canvas.select` / `view` / `setView`（后台画布会回 `not_foreground`） |
| 以为应用写画布一定能 Ctrl+Z 撤回 | 后台画布的写入**不进**用户撤销栈（`pushHistory` 在后台模式早退），前台画布的才进 | 别用「撤销」兜底正确性：写完 `canvas.save()` 并检查回执 |
| 没声明 `canvasHost` / `agentHost` / `assetHost` 就调 `canvas` / `agent` / `assets` | 一律 `not_declared`（声明是唯一的开关，勾上即永久允许） | 在「应用设置 → 应用能力」勾上那几位；新建应用默认开 |
| 以为 `assets.*` 能改用户自己建的素材 | 归属按**条目**判：应用只能改删它自己创建的，用户那份（及用户后加进应用素材的条目）回 `forbidden` | 要改用户素材就让用户在界面上动手，或把产出建成**自己的**新素材 |
| 以为应用建了素材画布上就会出现 | `assets.create` 只写库，不碰画布 | 需要节点就显式 `canvas.addAssetNode({ id })`，别指望自动摆 |
| 主窗口最小化 / 关着时调 `canvas` / `agent` | 回 `not_ready`（画布真源与 agent 运行态只在主窗口渲染层） | 如实提示「请先打开 MTNode 主窗口」；把 `not_ready` 当可重试状态，不当作崩溃 |
| 把 `timeout` / `not_ready` 当成功 | 用户看到「已写入」但其实什么都没发生 | 这两个码逐一处理并显示人话（`timeout` = 主窗口没回执，`not_ready` = 主窗口没开） |
| app 目录没进打包白名单 | 打包后目录为空 | `build.json` 的 `files` 里加 `app/**`（或实际目录名）；仓库新增顶层目录必查 |
| 回答「应用桥只支持文本、模型看不见图」 | 写出的应用白白没有识图能力（桥其实早就支持多模态） | 按第六节：`textGenStream` 的 `messages[].content` 收多模态分片，配 `hostModels()` 选视觉模型 |
| 应用里没有选模型的位置 | 用户没配服务商时无处自救，只能改代码 | 保留脚手架的 `#modelBtn` + `app-model.js`（模型从 MTNode 继承）；无可用模型时置灰并写明去设置哪里配 |
| 模型不支持识图 / 没配服务商时偷偷换成别的模型重发 | 用户以为成功了，其实结果来自另一个模型或干脆丢了图 | 回 `no_vision` / `no_provider` 并明确提示；**不降级** |
| 应用自己读文件当图像输入 | 多一层磁盘权限、路径还会随机器变 | 只给宿主路径或 dataURL，读盘 / 缩放（≤1080）由主进程做；选图走 `pickImage()` |
| 给 `textGenStream` 设一个偏小的 `maxTokens` | 它是**思考 + 正文共用**的预算：思考一长，正文被截断成半截 JSON，应用只报「回复不是可用 JSON」，用户照着改提示词也没用（实测 deepseek-v4 开思考 + `maxTokens:1200` 时 6 次里 4 次被截断） | 不设（不传 = 不下发上限）；要思考就显式传 `thinking` 并留足预算；回执里 `finishReason==="length"` / `truncated` 就是被截断 |
| 自己 `text() + JSON.parse()` 解析模型回复 | 围栏 / 前后缀 / 截断都当成「模型不会给 JSON」，报错含糊、还白烧一次调用 | 用脚手架 `AppHost.json(opts)`：剥 ``` 围栏、截取首个 `{`/`[`、解析失败重试一次（上次被截断则重试不带 `maxTokens`），失败回 `truncated` / `not_json` |
| 以为应用通道默认开思考（或传了 `thinking:"enable"` 这种错值） | 默认其实是**关**；非法值回 `bad_thinking`（不静默降级） | 要思考显式传 `off / on(=high) / low / high / max`；不确定就不传 |
| 把 `pickImage` 的 `cancelled` 当报错弹红字 | 用户每次取消都看到一条错误 | `code === "cancelled"` 只恢复按钮，不提示 |
| 忘了默认建 `AGENTS.md`（或反过来覆盖了已有的那份） | 下个会话没有共识、或冲掉用户自己写的约定 | 从 `templates/app-agents/AGENTS.md` 复制过去（**默认就建、不必询问**）；已存在则保留只补 |
| 以为「预览里没有宿主、只能退回 localStorage」 | 白写一套预览专用降级分支，用户在开发页中栏看到的还是「进度暂存在浏览器本地」 | 开发页中栏的预览 iframe **有** `window.appHost`（见第四节）；按「有宿主」写，只额外处理 `close`/`quit` 的 `preview_no_window` 与只读时的 `readonly_preview` |
| 应用自己监听 `"mtnode-dictate"` 把文字写进输入框 | 宿主听写条**默认也会往当时焦点的那个输入框里原位写**（2026-02 二轮），同一句会写两遍 | 交给宿主落字（什么都不用做）；确实要自己接管（比如写进富文本节点）就调 `apSpeechInsert(false)` 关掉宿主的自动落字，只留事件 |
| 以为听写条只能「一直听」 | 用户要的是按住说一句就走（语音指令场景） | 按键转录态：按住 **F1** 说话、松开立刻识别；`apSpeechSetMode("ptt")` / 点话筒循环都能进这一态 |
| 用 `tools.call("breeze-tts-local", …)` 合成语音 | 那个分支只回**预设清单**、忽略 args，还回 `ok:true` —— 应用会「以为合成成功了」，却一条音频都没有 | 合成走 `appHost.audio.synth` / `appHost.tts`（见 2.1.1），产物回 `path` 用 `fs.exists` 复核；`tools.call` 那条只用来取清单 |
| 出图后只拿 `base64` 就当成功，或期待宿主自己落盘 | 云端后端以前只回 `base64`，应用没有二进制写口 → 永远拿不到可复核的文件 | 传 `opts.outputDir` 并检查回执 `path`；没有 `path` 就如实报错，**不拿 base64 假装落盘**（见第六节出图那行） |
| 用 `canvas.addNode` 建了图像节点就以为图出来了 | 节点只是块板子：不调 `runNode` 永远不会出图（以前**根本没有**执行接口） | 建图 → `connect` → `canvas.runNode(id, {attempts})` 等回执，用 `images` / `paths` 取产物（见 2.1.2） |
| 以为 `runNode` 有宿主超时会自己收口 | 它**不挂超时**（出图可能几分钟）：忘了收口就是应用界面一直转圈 | 自己要停就 `canvas.cancelNode(id)`；`code:"cancelled"` 是正常结果，不是错误 |
| 以为 `cancelNode` 只停自己发起的那一次 | 它等同画布「终止」：用户手点 ▶ 的那次也会被停 | 这是用户共识（一个节点上一次只该有一个人在跑）；按钮文案写「终止」时讲清楚 |
| 用 `canvas.runNode` 跑 `save` 节点却没有工作目录 | 回 `no_workspace`（宿主**不弹窗**，应用窗口里没人能替你选目录） | 先 `canvas.info()` 看 `workspace`，没有就让用户在主窗口顶栏选，或 `canvas.pick()` 换一张 |
| 把 AI 增强当成「必过的一步」（失败就丢字） | 模型限流 / 超时 / 没配服务商时用户的话被吞掉 | 增强只做润色、**失败一律回落原始识别**（宿主听写条就是这么做的，见第二节 `textGenStream` 那行）；自己接线时也照这个口径 |
| 应用自己给输入框加 Tab 处理，或自己画一套补全 UI | 与宿主的 Tab 仲裁打架（补全开着时裸 Tab 由宿主吃到底，第二下才是采纳），两套提示还会叠成「同一行两份字」 | 补全归宿主 `renderer/app-fim.js`（`showComplete` 缺省开）；那个框要自己用 Tab 就 `data-fim="off"`（此时裸 Tab 全归页面） |
| 以为「不声明 `showComplete` 就没有补全」，于是逐个应用去补 `true` | 缺省本来就是开（`apps-capabilities.js` 的 `defaultOn: true`），补 `true` 是空转；真正会悄悄丢补全的是**显式 `false`** | 缺省只在一处定；要关就显式写 `false`（或「应用设置」里取消勾选），单框标 `data-fim="off"`；回归 `test/smoke-fim.js` 的 [12] 段 |

---

## 八、交付清单

- [ ] 目录：`<id>/index.html` + `apphost.js` + `app-model.js` + `model.css` + `store.js` + `close.js` + `app.js` + `style.css` + `app.json`（从 `templates/app-scaffold/` 复制后替换占位符）
- [ ] **`AGENTS.md` 已默认生成**（从 `templates/app-agents/AGENTS.md` 复制到应用根；已有则不覆盖），并按其「目录约定」放置新文件
- [ ] 契约：**无 appHost 也能跑**（`window.appHost` / `window.pluginApi` 都缺时降级分支可达：内存态 + 界面明确提示）
- [ ] 预览态：开发页中栏预览里照常能用宿主（数据落该应用自己的数据文件夹）；`close` / `quit` 的
      `preview_no_window` 与只读时的 `readonly_preview` 都有可读提示，不假装成功
- [ ] 资源全相对路径；静态数据内联；`frame:false` 时自带关闭按钮接 `close()`
- [ ] **正确关闭**：写盘 + 退订挂进 `AppClose.on(cb)`（宿主 `apps:willClose` 等它跑完，上限 1.5s）
- [ ] **内容落盘**：数据只走 `store.js` / `dataWrite`（默认数据根 `apps-data/<id>/data.json`），不用 localStorage、不写应用目录
- [ ] **数据文件夹**：窗口里能显示当前落点、能让用户改（`dataDirGet` / `dataDirPick` / `dataDirOpen`），换目录不搬数据
- [ ] **输入补全（`showComplete`）不用写代码就已经有**：新建应用缺省开、存量应用缺省也开（`defaultOn: true`），
      宿主把 `renderer/app-fim.js` 注进去，每个 `input` / `textarea` 自动带「自动 / Tab 手动」两种补全；
      检查的是相反方向 —— ① **不要自己画补全 UI**、不要在输入框里抢裸 Tab（`Shift/Ctrl/Alt + Tab` 才让给页面）；
      ② 敏感框（密码 / 金额）标了 `data-fim="off"`；③ 需要关整个应用时在「应用设置」取消勾选（写进 `app.json` 的 `false`），
      不要靠删代码或改写入口页；④ 与用户交代过它会发模型请求（费用口径）
- [ ] **模型能力**（需要模型时）：界面上有选模型的位置（`#modelBtn` + `app-model.js`）；模型只从 `hostModels()` 清单里挑；
      带图走 `AppHost.text(prompt, { images })`（本机路径或 dataURL）；错误码（`no_provider` / `no_vision` / `offline` /
      `bad_image` / `too_large` / `cancelled`…）都有可操作的界面提示，**没有任何降级路径**
- [ ] **出图能力**（需要出图时）：图像后端从 `hostImageModels()` 清单里挑、按应用 id 持久化；
      界面按每项的 `refImages` / `maxRefImages` / `strength` 置灰与标注；图生图走 `AppHost.imageEdit`（参考图必填）
      或 `imageGen` 的 `opts.images`（整组下发）；`no_provider` / `bad_model` / `busy_media` / `no_ref_image` /
      `cancelled` 都有可操作提示（`cancelled` 不当报错）；云端忽略 `strength` 时如实显示 `warnings`
- [ ] 应用侧不落凭据；账号摘要走 `accountText()` / `account()` / `authGetState()`
- [ ] 事件 `onShown` / `onAuthChanged` 都退订
- [ ] `app.json` 字段与云端 catalog 词条一致（`id` / `entry` / `version` / `window`）
- [ ] 发布：打 zip（根目录就是应用目录）→ 上传 → `catalog.json` 词条补 `zipUrl` + `sha256` + `entry` + `window`
- [ ] `build.json`：若把应用放进了新的顶层目录，`files` 补 `"<目录>/**"`
- [ ] 手工验证：安装 / 更新 → 打开窗口 → 改一条内容 → **关掉再开（内容还在）** → 改数据文件夹（数据跟着走、旧目录还在） →
      拔掉 appHost（浏览器直接打开 index.html）仍可用 → 数据在 `<数据目录>/apps-data/<id>/data.json`
- [ ] **真机自验**（按技能 `mtnode-verify-in-app` 做，必做）：另起一只独立数据目录的开发态实例，用
      `tools/mtnode-gui.mjs` 真点一遍上面的手工验证（安装 / 更新 → 打开窗口 → 改内容 → 关掉再开 → 改数据文件夹 →
      拔掉 appHost），关键状态截图读像素确认并留证据；做不到就写明「未验证 + 原因」
- [ ] 一行回归：`node test/run-all.mjs apps`（数据根 / 指针 / 白名单 / 关窗握手由 `smoke-apps-roots.js`、
      `smoke-apps-dual-root.js`、`smoke-apps-root-change.js`、`smoke-apps-data-coalesce.js` 钉着；
      能力位缺省与 FIM 注入口径由 `node test/smoke-fim.js` 的 [12] 段钉着）。注意仓库里**没有** `test/smoke-apps.js` 这一只