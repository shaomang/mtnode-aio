"use strict";
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.I18n = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  /* 帮助与说明的唯一真源在 guides/manual/：顶栏「文档」与设置里的「帮助」都走 openHelp →
     openAppDocs()，由主进程读 guides/manual/index.json 目录渲染页面。这里曾内嵌一整块
     ZH_EXTRA["help.html"] 帮助文（中英各一份、合计约 20 KB），应用内手册上线后再没有任何调用方
     读过它（全仓 grep 只命中定义本身），口径也早已过期（「共有 4 类节点」、旧服务商与尺寸清单）。
     新增说明只写进 guides/manual/，不要再抄回本文件。

     本文件结构：EN 的键 = 中文原文（zh 界面直接回显键本身，不报错也不缺字），值 = 英文译文。 */
  var EN = {
    /* ── 质检节点（qa_text / qa_image / qa_video / qa_audio / qa_file ·
       缺口文档 P0-4：按 JSON 评分标准打分 + 自动过关 / 失败上人工）── */
    "质检": "QA",
    "文本质检": "Text QA",
    "图像质检": "Image QA",
    "视频质检": "Video QA",
    "音频质检": "Audio QA",
    "文件质检": "File QA",
    "文本质检（按 JSON 标准打分 · 通过 / 未过门禁）":
      "Text QA (JSON criteria · pass / fail gate)",
    "图像质检（按 JSON 标准打分 · 通过 / 未过门禁）":
      "Image QA (JSON criteria · pass / fail gate)",
    "视频质检（抽帧 + 硬指标 · 按 JSON 标准打分 · 通过 / 未过门禁）":
      "Video QA (frames + probe metrics · JSON criteria · pass / fail gate)",
    "音频质检（转写 + 响度 · 按 JSON 标准打分 · 通过 / 未过门禁）":
      "Audio QA (transcript + loudness · JSON criteria · pass / fail gate)",
    "文件质检（任意文件 · 按 JSON 标准打分 · 通过 / 未过门禁）":
      "File QA (any file · JSON criteria · pass / fail gate)",
    "文本质检（正文 / 文案 / 脚本）": "Text QA (body / copy / script)",
    "图像质检（构图 / 一致性 / 瑕疵）": "Image QA (composition / consistency / defects)",
    "视频质检（抽帧 + 硬指标）": "Video QA (frames + probe metrics)",
    "音频质检（转写 + 响度 / 噪声）": "Audio QA (transcript + loudness / noise)",
    "文件质检（任意文件 · 完整 / 格式 / 元数据）":
      "File QA (any file · completeness / format / metadata)",
    "被检内容": "Content",
    "质检要求": "QA requirement",
    "质检要求（文字 + 参考样例）": "QA requirement (text + samples)",
    "报告": "Report",
    "判定": "Verdict",
    "未过": "Fail",
    "（要检查的产物）": "(the artifact under review)",
    "（验收口径：文字要求 / 脚本；也可接参考样例图 / 样片 / 基准文件，可多接）":
      "(acceptance spec: written requirement / script; sample stills / clips / baseline files also go here, multiple wires OK)",
    "（触发质检）": "(triggers QA)",
    "被检对象：": "Under review: ",
    "按 JSON 评分标准打分（每维 0–100 · 加权成总分）+ 自动过关：通过走输出 1，未过走输出 2":
      "Scores every dimension 0–100 against the JSON criteria, weights them into one total, and gates automatically: pass leaves by output 1, fail by output 2",
    "「判定」输出端子已取消（与通过 / 未过两条控制出重复），原来接在它上面的线已断开；需要判定结果请改接「报告」或「通过 / 未过」":
      "The Verdict output is gone (it duplicated the pass / fail control outputs) and its wire was dropped; use the Report output or the pass / fail control outputs instead",
    "运行质检：按评分标准取证 → 打分 → 通过 / 未过":
      "Run QA: gather evidence against the criteria → score → pass / fail",
    "停止质检": "Stop QA",
    "总分 ": "total ",
    "合格线 ": "pass line ",
    "标准：": "Criteria: ",
    "重试 ": "retries ",
    "未选": "not set",
    "未选（⚙ 里选一份 JSON 模板）": "not set (pick a JSON template in ⚙)",
    "未选模型": "no model",
    "低于合格线": "below pass line",
    "（硬失败线 ": " (hard floor ",
    "评分标准（JSON 模板 · 决定维度、权重与合格线）":
      "Criteria (JSON template · defines dimensions, weights and pass line)",
    "工程": "project",
    "重新扫描模板目录": "Rescan the template folders",
    "打开模板目录": "Open template folder",
    "打开用户模板目录（<数据目录>/qa-templates）":
      "Open the user template folder (<data>/qa-templates)",
    "模板目录还没就绪：先点一次刷新":
      "Template folders are not ready yet: hit Refresh once",
    "正在扫描模板目录…": "Scanning template folders…",
    "有模板读不出来：": "Some templates could not be read: ",
    "这一个类型还没有模板：把 JSON 放进 <数据目录>/qa-templates/ 或 <工程根>/qa/templates/ 后点「刷新」":
      "No template for this kind yet: drop a JSON file into <data>/qa-templates/ or <project>/qa/templates/ and hit Refresh",
    "模板不合法：": "Template is invalid: ",
    "抽帧数（1–12，默认 7）": "Frames to sample (1–12, default 7)",
    "质检标准 / 模型": "QA criteria / model",
    "列目录": "List folder",
    "读文本": "Read text",
    "搜文本": "Search text",
    "看图": "Look at images",
    "读媒体指标": "Probe media",
    "抽帧": "Sample frames",
    "PDF 转文本": "PDF to text",
    "执行命令": "Run command",
    "列出一层文件与子目录": "List one level of files and folders",
    "读文本文件，支持分段": "Read a text file, paged",
    "在目录 / 文件里搜关键字，返回命中行": "Grep a folder / file and return matching lines",
    "直接把图片交给视觉模型细看，返回描述":
      "Hand images to the vision model and return its description",
    "ffprobe：时长 / 分辨率 / 帧率 / 码率 / 黑帧段":
      "ffprobe: duration / resolution / fps / bitrate / black segments",
    "按时间点抽帧成 PNG（上限 12 张），图片会随下一轮一起给到你":
      "Extract PNG frames at time points (max 12); they are attached to your next turn",
    "本机 SenseVoice 逐句转写成文字": "Transcribe speech locally with SenseVoice",
    "把 PDF 文本层转成 Markdown": "Convert a PDF text layer to Markdown",
    "搜索或抓取网页正文": "Search the web or fetch a page's text",
    "在本机跑一条命令（有 180 秒上限），返回 stdout / stderr":
      "Run one command locally (180 s cap) and return stdout / stderr",
    "落中间产物（会覆盖同名文件）": "Write an intermediate file (overwrites same name)",
    "（要求写在这个文件里，可用 read 工具打开：":
      "(the requirement lives in this file; open it with the read tool: ",
    "质检未通过 · 需人工裁决": "QA failed · needs a human call",
    "接受（人工放行）": "Accept (manual override)",
    "放弃（判失败）": "Give up (fail)",
    "修复建议：": "Suggested fix: ",
    "提示词补丁：": "Prompt delta: ",
    "报告：": "Report: ",
    "人工放行": "Manually accepted",
    "已人工放行（报告已记录 override）":
      "Accepted manually (override recorded in the report)",
    "质检通过：": "QA passed: ",
    "质检未通过，已放弃该对象": "QA failed — this target was given up",
    "质检没能完成": "QA could not finish",
    "质检报告写不进去：": "Could not write the QA report: ",
    "读评分标准失败：": "Could not read the criteria: ",
    "工程目录不可用：": "Project folder is unavailable: ",
    "已手动停止": "Stopped manually",
    "没有选质检模型：请在节点 ⚙ 设置里指定服务商与模型（要能看图就选视觉模型）":
      "No QA model selected: pick a provider and model in the node's ⚙ settings (choose a vision model if it must see images)",
    "服务商「{name}」在本机没有可用的文本模型：请在设置 · 模型服务里补上模型，或换一家服务商（要能看图就选视觉模型）":
      "Provider \"{name}\" has no usable text model on this machine: add one in Settings · Model services, or switch providers (choose a vision model if it must see images)",
    "质检节点的服务商在本机已不存在：请在节点 ⚙ 设置里重新选一家（原服务商可能被删掉了）":
      "The QA node's provider no longer exists on this machine: pick one again in the node's ⚙ settings (the old provider may have been deleted)",
    "服务商「{name}」还没填接口地址：请在「设置 · API/配置」里补上，再运行质检":
      "Provider \"{name}\" has no endpoint URL yet: fill it in under Settings · API/Config, then run QA",
    "思考强度（质检默认「无」）": "Thinking effort (QA defaults to Off)",
    "思考": "Thinking",
    "这家服务商没有开启视觉（vision）：图片不会随请求下发，质检只能靠工具取证 —— 请在设置 · 模型服务里为它开启视觉，或换一家能看图的模型。":
      "This provider has vision turned off: images are not sent with the request, so QA can only gather evidence with tools. Turn on vision for it in Settings · Model services, or switch to a model that can see images.",
    "质检执行体未加载": "QA runtime not loaded",
    "保存为新模板": "Save as a new template",
    "把这份 JSON 写进 <数据目录>/qa-templates/ 并选中它（供所有节点复用）":
      "Write this JSON into <data>/qa-templates/ and select it (reusable by every node)",
    "恢复模板": "Restore template",
    "丢掉节点内的改动，回到模板库里的那一份":
      "Drop the in-node edit and go back to the template library copy",
    "人工裁决": "Human call",
    "打开裁决卡：接受（记 override 放行）/ 放弃":
      "Open the adjudication card: accept (record an override) / give up",
    "JSON 还没写完 / 有语法错，跑质检前要修好":
      "JSON is incomplete or has a syntax error — fix it before running QA",
    "已保存为新模板：": "Saved as a new template: ",
    "保存模板失败：": "Could not save the template: ",
    "JSON 不合法，先修好再保存：": "Invalid JSON — fix it before saving: ",
    "模板写入桥未就绪（preload 未加载 qaTemplateSave）":
      "Template write bridge is not ready (preload has no qaTemplateSave)",
    "给这份标准起个文件名（或填一个 title）":
      "Give this criteria set a file name (or fill in a title)",
    "节点里的评分标准不是合法 JSON：请修好 body 里的 JSON，或点「恢复模板」回到模板库那一份":
      "The in-node criteria is not valid JSON: fix the JSON in the node body, or hit “Restore template”",
    "节点里的评分标准不合法：": "The in-node criteria is invalid: ",
    "节点内标准": "In-node criteria",
    "节点内已改过": "edited in node",
    " · 节点内已改过": " · edited in node",
    "（节点内改过）": " (edited in node)",
    "旧图需重连：这个节点还有线接在已经取消的端口（原入 2 参考基准 / 入 3 控制）上，那些线不生效":
      "Old graph needs rewiring: some wires still land on removed ports (old in-2 references / in-3 control) and are ignored",
    "质检节点只判不返工：接受 = 报告记 manualOverride 并转「通过」，不会重跑上游、也不会触发下游；要让上游重做请自己在画布上重跑生成节点。":
      "QA only judges — it never reworks: accept records manualOverride in the report and turns the verdict into pass, without re-running upstream or triggering downstream. Re-run the generator yourself if you want a new take.",
    "质检未通过：": "QA failed: ",
    "这颗节点还没有质检报告：先点 ▶ 跑一次":
      "This node has no QA report yet: hit ▶ to run it once",
    "已人工放行，但报告写入失败：": "Accepted manually, but writing the report failed: ",
    /* ── 视频预览的循环播放开关（renderer/app-mediaview.js）── */
    "循环播放": "Loop",
    "循环播放已开启（点击关闭）": "Loop is on (click to turn off)",
    "循环播放已关闭（点击开启）": "Loop is off (click to turn on)",
    /* ── 函数 / 工具节点：端子类型域（文本 / 图像 / 视频 / 音频）与「参数」端子
       （9001 JSON → input.params · 工具子图共享）── */
    "（视频）": " (video)",
    "（音频）": " (audio)",
    "输出参数": "Output parameter",
    "该端子的数据类型（文本 / 图像 / 视频 / 音频）· 改类型即改端子视觉与下游取数口径":
      "The port's data type (text / image / video / audio) — it drives both the port's look and what downstream nodes receive",
    "「试跑」仅用于工具节点（函数节点直接 ▶ 运行看输出端子）":
      "Test-run is only for tool nodes (run a function node with ▶ and read its output ports)",
    "试跑不改画布：工具自身的输出与下游取值仍是上次画布 ▶ 的结果。":
      "Test-run does not touch the canvas: the tool's own outputs and downstream values stay as the last canvas ▶ left them.",
    "参数（参数端子 9001 · 注入到 JS / 工具子图）":
      "Params (param port 9001 · injected into the JS / tool subgraph)",
    "这里写一份 JSON 对象：运行时原样交给代码，不覆写任何节点字段。函数节点用 input.params 读到它；工具节点把它下发给内部子图，内部函数节点同样用 input.params 读。接在 9001「参数」端子上的 JSON 会按接线顺序深合并覆盖这份默认值（同键后者胜）。":
      "Write one JSON object here: at run time it is handed to the code as-is and never overwrites node fields. Function nodes read it via input.params; tool nodes pass it down into their subgraph, where function nodes read it the same way. JSON wired into the 9001 params port is deep-merged over these defaults in wiring order (later wins on the same key).",
    "{\n  \"阈值\": 0.5,\n  \"说明\": \"空 = 没有默认参数\"\n}":
      "{\n  \"threshold\": 0.5,\n  \"note\": \"empty = no default params\"\n}",
    "默认参数 JSON 不合法（运行时会按空对象跑）：":
      "Default params JSON is invalid (runs as an empty object): ",
    "9001 「参数」端子未接线：本次运行只用上面这份默认参数。":
      "The 9001 params port is not wired: this run uses only the defaults above.",
    "9001 「参数」端子已接 ":
      "The 9001 params port has ",
    " 条线：运行时深合并覆盖默认参数。":
      " wire(s): they are deep-merged over the defaults at run time.",
    "本次生效的键：": "Effective keys: ",
    "（参数线里没有可用的键）": "(no usable keys on the params wires)",
    "函数体里：input.params = 这份对象（没接线也没默认值 = {}）；命名入参仍从端子 1..N 来。":
      "Inside the function: input.params is this object ({} when nothing is wired and no defaults); named inputs still come from ports 1..N.",
    "内部子图的函数节点会自动继承这份参数（沿父壳就近继承）；子图里自己再接 9001 仍然优先。":
      "Function nodes inside the subgraph inherit these params automatically (nearest parent shell wins); wiring 9001 inside the subgraph still takes priority.",
    "勾选后：参数 JSON 不合法 / 不是对象时整个节点不运行并报错，而不是按空对象继续":
      "When checked, invalid params JSON (or a non-object) stops the whole run with an error instead of falling back to an empty object",
    "参数严格校验未通过：": "Strict parameter validation failed: ",
    "默认参数 JSON 不是合法对象（已按空对象跑）：":
      "Default params JSON is not a valid object (ran with an empty object): ",
    "」不是合法参数对象：": "\" is not a valid params object: ",
    "必须是 JSON 对象（{…}），数组不是一份参数表":
      "must be a JSON object ({…}); an array is not a parameter table",
    " · 参数线里没有可用的键": " · no usable keys on the params wires",
    "「{p}」是{k}参数，只接受{k}来源：请把来源节点的{k}输出端子连到它，或在{n}里把「{p}」改成{t}参数":
      "\"{p}\" is a {k} parameter and only accepts {k} sources: wire the source node's {k} output to it, or change \"{p}\" to a {t} parameter in {n}",    /* ── 长文流式预览（renderer/app-assist.js：单段正文 > 64KB 时的降级提示）── */
    "（长回复：正文以纯文本预览，结束后自动排版）":
      "(Long reply: shown as plain text while streaming, formatted when it finishes)",
    /* ── 语音输入（renderer/app-voice.js：本轮起是**全局**入口）──
       上一段是历史词条（旧的输入框话筒时代留下的，仍在用：模型准备态与报错文案），
       下面那段「全局语音输入」才是状态栏那枚话筒的三态 / 浮窗 / 设置小节文案。 */
    "语音输入：按一下开始录音，再按一下结束（本地识别，不上传）":
      "Voice input: press to start recording, press again to stop (recognized locally, never uploaded)",
    "结束录音并转成文字（Esc 也可结束）": "Stop recording and transcribe (Esc also stops)",
    "正在转写…": "Transcribing…",
    "正在下载语音模型（首次使用，约 239MB）：": "Downloading the speech model (first use, about 239 MB): ",
    "准备中": "Preparing",
    "语音输入不可用（宿主桥未就绪）": "Voice input unavailable (host bridge not ready)",
    "本机不支持录音（缺少录音接口）": "Recording is not supported on this machine (no recording API)",
    "本机不支持音频解码": "Audio decoding is not supported on this machine",
    "拿不到麦克风权限：": "Microphone permission denied: ",
    "无法开始录音：": "Cannot start recording: ",
    "没有录到声音": "No audio was recorded",
    "录音转码失败：": "Failed to convert the recording: ",
    "转写失败": "Transcription failed",
    "转写失败：": "Transcription failed: ",
    "没听清（本地识别没有出文字），可以再说一遍或直接打字":
      "Nothing was recognized — say it again or type it instead",
    "已写入草稿：": "Inserted into the draft: ",
    "无法开始下载语音模型": "Cannot start downloading the speech model",
    "语音模型已就绪，再按一下录音": "Speech model is ready — press the mic again to record",
    "正在下载语音模型（首次使用，约 239MB）":
      "Downloading the speech model (first use, about 239 MB)",
    "正在准备语音模型…": "Preparing the speech model…",
    "语音模型正在准备中…": "The speech model is still being prepared…",
    "语音模型准备失败：": "Speech model preparation failed: ",
    /* ── 全局语音输入（renderer/app-voice.js：状态栏最左那枚话筒，三态循环）──
       文案出现在按钮 tooltip、浮窗、右键快捷菜单、设置 · 语音输入小节与 toast 上。 */
    "语音输入（关闭）：点一下开启持续转录，再点按键转录，再点关闭":
      "Voice input (off): click to start continuous dictation, click again for push-to-talk, click again to turn off",
    "持续转录中：说话即写入当前输入框（点一下切按键转录）":
      "Continuous dictation: speech goes straight into the focused input (click to switch to push-to-talk)",
    "按键转录：按住 F4 说话（点一下关闭）": "Push-to-talk: hold F4 to speak (click to turn off)",
    /* ── 快捷会话小窗（mini-chat-window.js 的独立窗口 + 状态栏入口 #btnMiniChat）──
       文案出现在：入口按钮 tooltip、小窗标题 / 左栏 / 输入区 / 运行态 / 空态 / 错误提示。
       小窗自己的词条由主进程按下面这些中文原文现算后整份下发（见 main.js 的 i18nDict）。 */
    "快捷会话": "Quick chat",
    "会话列表": "Sessions",
    "在主窗口打开该会话": "Open this session in the main window",
    "输入指令…（Enter 发送，Shift+Enter 换行）":
      "Type an instruction… (Enter to send, Shift+Enter for a new line)",
    "还没有会话，点右上角 ＋ 新建一条": "No sessions yet — click ＋ at the top right to start one",
    "这条会话还没有回复": "No reply in this session yet",
    "正在跑，跑完这里会出现它的回复…": "Running — its reply shows up here when the round ends…",
    "已下发": "Sent",
    "你的指令": "Your instruction",
    "排队中": "Queued",
    "新建会话": "New session",
    "新建会话（Ctrl + N）": "New session (Ctrl + N)",
    "先写一句指令": "Type an instruction first",
    "操作失败": "Action failed",
    "主窗口不可用，先在主窗口打开一次": "Main window unavailable — open it once first",
    "主窗口没有响应，稍后再试": "The main window is not responding — try again later",
    "这条会话已不存在": "That session no longer exists",
    "F1 被其它程序占用，用左下角入口按钮打开":
      "F1 is taken by another app — use the bottom-left entry button instead",
    /* 删除会话（本轮需求）：小窗「跳主窗」左边那颗删除按钮的两态键面与 tooltip */
    "删除这条会话": "Delete this session",
    "删掉？": "Delete?",
    "再点一下删除这条会话（连会话记录一起删掉，不可恢复）":
      "Click again to delete this session (its record is removed too and cannot be restored)",
    "会话已删除": "Session deleted",
    "快捷会话（F1）：下发指令、只看最后一条回复":
      "Quick chat (F1): send instructions and see only the latest reply",
    /* 项目文件夹 + 输入框上方那两枚模式开关（本轮需求）：小窗顶部那行小字、
       左栏每行会话的第二行、以及两枚开关的键面与 tooltip 都用这几条。 */
    "项目文件夹": "Project folder",
    "未设置目录": "No folder set",
    "这条会话还没解析出项目文件夹（主窗口里给它设一个工作目录即可）":
      "This session has no project folder yet — set a working directory for it in the main window",
    "热修": "Hotfix",
    "拷问需求：开启后每轮先问清再动手（与「热修」互斥）":
      "Grill me: clear the requirements before any work each round (mutually exclusive with Hotfix)",
    "热修：最快路径 —— 只在真有歧义时问一句，不写文档、不跑 smoke test（与「拷问需求」互斥）":
      "Hotfix: the fastest path — ask only when genuinely ambiguous, write no docs, run no smoke tests (mutually exclusive with Grill me)",
    /* 粘贴截图（本轮需求）：小窗输入框上那条缩略图胶囊与提示条 */
    "已添加截图": "Screenshot added",
    "先新建或选一条会话，再贴截图":
      "Create or pick a session first, then paste the screenshot",
    "截图没能存下来，再贴一次": "The screenshot could not be saved — paste it again",
    "删掉这张图": "Remove this image",
    "点开看大图（系统看图程序）": "Open the full image (system image viewer)",
    /* 左栏分组折叠 + 组内「＋」（本轮需求）：组标题 tooltip 与那颗小加号 */
    "折叠这一组": "Collapse this group",
    "展开这一组": "Expand this group",
    "在这个文件夹里新建会话": "New session in this folder",
    /* 上方条的模型选择（本轮需求）：select 的 tooltip（清单为空时的占位项复用「（无可用模型）」） */
    "模型：这条会话用哪只模型（只改这一条会话）":
      "Model: which model this session uses (changes this session only)",
    "点击定位到正文里的这一行": "Click to jump to this line in the message",
    "持续转录已开启：说话即写入当前输入框": "Continuous dictation on — speak and it is typed into the focused input",
    "按键转录已开启：按住 F4 说话": "Push-to-talk on — hold F4 to speak",
    "按住 F4 说话": "Hold F4 to speak",
    "松开 F4 即写入": "Release F4 to insert it",
    /* 浮窗标签与右键菜单的分组标题（都是短语，不是整句）：与上面两条「已开启」文案同源 */
    "持续转录": "Continuous dictation",
    "断句停顿": "Pause cutoff",
    "语音输入已关闭": "Voice input is off",
    "语音输入（全局）": "Voice input (global)",
    /* ── AI 增强（话筒右侧那枚 ✨ 开关，renderer/app-voice.js）──
       文案出现在：开关 tooltip、右键快捷菜单那一行、设置 · 语音输入小节、浮窗说明与 toast。 */
    "AI 增强": "AI enhance",
    "AI 增强已开启": "AI enhance on",
    "AI 增强已关闭": "AI enhance off",
    "AI 增强已开启：每句识别完先用默认文本模型润色一次（无思考），再交付这一句":
      "AI enhance is on: each sentence is polished once by the default text model (thinking off) before it is delivered",
    "AI 增强已关闭：点一下打开（用默认文本模型 + 无思考，逐句润色识别结果）":
      "AI enhance is off - click to polish each sentence with the default text model (thinking off)",
    "AI 增强不可用：宿主没挂上文本生成通道（apiCallTextStream / 服务商清单缺失）":
      "AI enhance unavailable: the host exposes no text-generation channel (apiCallTextStream / provider list missing)",
    "AI 增强：还没配文本模型 —— 先到「设置 · 提供商」加一家文本服务商，增强才能生效（现在识别结果一律按原始识别交付）":
      "AI enhance: no text model configured yet - add a text provider in Settings > Providers first; until then raw recognition is delivered",
    "AI 增强：每一句识别完先用默认文本模型（无思考）润色一次（同音字 / 标点 / 断句 / 语气词），再交付这一句；调用失败、8 秒超时、没配模型或结果离谱时一律保留原始识别并说明原因。":
      "AI enhance: each recognized sentence is polished once by the default text model (thinking off) - homophones, punctuation, sentence breaks, filler words - and then delivered; on failure, an 8s timeout, a missing model or a runaway result the raw recognition is kept and the reason is shown.",
    "当前默认文本模型：": "Current default text model: ",
    "（未配置文本服务商）": " (no text provider configured)",
    "用什么：": "Using: ",
    "（默认文本模型，可在「设置 · 语音输入」里关掉）":
      " (default text model; turn it off in Settings > Voice input)",
    "开": "On",
    "关": "Off",
    "正在 AI 增强…": "AI enhancing…",
    "已 AI 增强": "AI enhanced",
    "AI 增强：这一句无需修改": "AI enhance: nothing to fix in this sentence",
    "AI 增强没生效，已交原始识别：": "AI enhance did not apply - raw recognition delivered: ",
    "AI 增强忙，这一句交原始识别": "AI enhance is busy - this sentence uses the raw recognition",
    "AI 增强没落字：输入框换了，已保留原始识别":
      "AI enhance skipped: the input box changed, raw recognition kept",
    "AI 增强没落字：原文已改动，已保留原样":
      "AI enhance skipped: the raw text was edited, it is left as it is",
    "AI 增强没落字：替换失败，已保留原始识别":
      "AI enhance skipped: replacing failed, raw recognition kept",
    "增强超时（8 秒）": "enhance timed out (8s)",
    "增强结果不可用": "the enhanced text is unusable",
    "增强失败": "enhance failed",
    "没配文本模型": "no text model configured",
    "模型调用失败": "model call failed",
    "宿主未提供文本生成能力": "the host exposes no text generation",
    "这一句是空的": "this sentence is empty",
    "上文：": "Context: ",
    "输入框已有：": "Already in the box: ",
    "这一句：": "This line: ",
    /* 设置小节的说明：口径改成「停顿才提交」后，这句话必须跟着改 ——
       「说话即写入」会让人以为边说边出字（现在是一句说完才落字）。旧那句话的词条
       随改文一并删掉：留着就是一条永不命中的死条目。 */
    "状态栏左下角第四颗话筒：点一下开启持续转录（一直听，每说完一句——停顿——就把这一整句写进当前输入框），再点一下切按键转录（按住 F4 说话），再点关闭。识别在本地 CPU 上跑，不上传。":
      "The fourth mic in the bottom-left status bar: click once for continuous dictation (it keeps listening and writes each sentence into the focused input once you pause), again for push-to-talk (hold F4 to speak), again to turn off. Recognition runs locally on the CPU and is never uploaded.",
    /* 本地识别服务未就绪 / 不可用（浮窗标签与 toast）：PTT 键是 F4，服务还在重试时先把
       「为什么现在按了没反应」讲清楚；最后一句指向右键菜单里的同一枚动作，文案必须成对。 */
    "本地语音识别服务未就绪（正在重试…）":
      "The local speech recognition service is not ready yet (retrying…)",
    "语音识别服务不可用：请稍后重试，仍失败可在右键菜单里点『重新检查语音服务』":
      "Speech recognition service unavailable: try again in a moment; if it still fails, click 'Recheck speech service' in the right-click menu",
    "重新检查语音服务": "Recheck speech service",
    /* ── 失败可见性与重试入口（模型下载 / 准备失败：按钮、tooltip、浮窗、右键菜单、设置小节）──
       口径：失败后**不停在 ↓ 百分比**，而是把「原因 + 下载源」摆出来，并给出能照做的重试入口。
       下载失败的原因来自官方结构化诊断（SpeechDownloadFailure.reason 七种），逐个给中文。 */
    "语音模型没能准备好：右键话筒 →「下载 / 检查语音模型」可以再来一次":
      "The speech model could not be prepared: right-click the mic and pick “Download / check the speech model” to try again",
    "正在检查语音服务…": "Checking the speech service…",
    "上次失败：": "Last failure: ",
    "上次下载失败：": "Last download failed: ",
    "下载失败：": "Download failed: ",
    "下载源": "Download source",
    "自动（国内优先）": "Auto (China mirrors first)",
    "用这个源重试": "Retry with this source",
    "语音模型尚未下载（首次使用约 239MB，本机识别，不上传）":
      "The speech model has not been downloaded yet (about 239 MB on first use; recognized locally, never uploaded)",
    "重试：右键这枚话筒 →「下载 / 检查语音模型」或「重新检查语音服务」":
      "To retry: right-click the mic → “Download / check the speech model” or “Recheck speech service”",
    /* 同一轮的另外三句 toast（都出现在「说了话却没落字」的那条链上）：失焦没处写、队列积压、
       模型还没下完就按了持续转录 —— 每句都把「现在该做什么」写清楚，不给一个空提示。
       本轮改口径（落点跟随光标、绝不抢焦点）：第一句不再是「先把光标点进文本框再说话」，
       而是「字先留住了，点进任意输入框即补写」—— 一个字都不会丢，所以不能再吓唬用户。 */
    "现在没有可写入的输入框：识别结果先留住，点进任意输入框即补写":
      "No input box to write into right now: the result is held and written into whatever input box you click into",
    /* 浮窗上「挂住等落字」那一行（本轮新增）：会说几句、去哪儿补 */
    "等待落字 ": "Waiting to be written: ",
    " 句（点进输入框即补写）": " line(s) — click into an input box to flush",
    "语音输入已关闭": "Voice input is off",
    "语音输入积压过多：先让它把已录的写完（或点回文本框）":
      "Voice input is backed up: let it finish the audio already recorded (or click back into a text box)",
    "语音模型还没下载完：先让它下完，就绪后会自动开始录音":
      "The speech model is still downloading: let it finish — recording starts by itself once it is ready",
    "语音模型下载失败的原因：": "The speech model download failed: ",
    "语音模型下载失败（检查网络后重试；仍失败可在设置里换一个下载源）":
      "The speech model download failed (check your network and retry; if it keeps failing, pick another download source in settings)",
    "网络连不上下载源": "the download source is unreachable",
    "域名解析失败（可能被网络环境拦了）": "the domain could not be resolved (possibly blocked by the network)",
    "下载超时": "the download timed out",
    "HTTPS 证书校验没过": "the HTTPS certificate check failed",
    "下载源返回了错误状态": "the download source returned an error status",
    "下到的文件校验不通过（可能被代理改坏了）":
      "the downloaded file failed its integrity check (a proxy may have altered it)",
    "本机写不进去（磁盘满或没有权限）":
      "the file could not be written locally (disk full or no permission)",
    "下载没能完成": "the download did not finish",
    "正在识别…": "Recognizing…",
    "请说话…": "Speak…",
    "待识别 ": "Pending: ",
    " 片": " chunk(s)",
    /* 分段改成「停顿才提交」后的浮窗回调（renderer/app-voice.js）：说话过程中没有可显示的
       文字，这里报「在听 + 已录多久 + 句数」，绝不显示假文字。 */
    "正在听…": "Listening…",
    "已录 ": "recorded ",
    " 句": " sentence(s)",
    "这句话很长：先说到的这部分已经转写，后面接着收":
      "That sentence is very long: the part so far has been transcribed and the rest keeps recording",
    "分段（全局）：一整句说完（连续安静到「断句停顿」）才交一次识别，识别拿到的是完整一句；不再按时长切片、也没有句长封顶——只剩后端单次请求约 131 秒的硬顶。画布上的音频 / 视频节点转写同样按这一项逐句切分、每句一行。":
      "Segmentation (global): a sentence is sent for recognition once you stop (that much continuous silence = the pause cutoff), so the engine gets the whole sentence. Nothing is cut by length any more and there is no sentence-length cap — the only hard edge is the backend's ~131 s per request. Audio / video node transcription on the canvas segments by the same setting and outputs one line per sentence.",
    "最近一次失败：": "Last failure: ",
    "识别语言": "Recognition language",
    "切片长度": "Chunk length",
    "切片长度（毫秒）": "Chunk length (ms)",
    "断句停顿（毫秒）": "Pause cutoff (ms)",
    "下载语音模型（≈239MB）": "Download speech model (≈239 MB)",
    "正在下载语音模型…": "Downloading the speech model…",
    "下载 / 检查语音模型": "Download / check the speech model",
    "正在检查语音模型…": "Checking the speech model…",
    "语音设置…": "Voice settings…",
    "语音模型已就绪": "The speech model is ready",
    "先选好工作目录（或打开一张画布）再用语音输入":
      "Pick a working folder (or open a canvas) before using voice input",
    /* 转写 / 采集失败一律走这几句：原始英文错误（网关、DOMException 的 message）只用来判类型，
       不进 tooltip、浮窗与 toast；「服务未就绪」那一类另有上面成对的 tri 条文案。 */
    "连不上语音服务（检查网络，或确认本地语音服务在运行）":
      "Cannot reach the speech service (check your network, or make sure the local speech service is running)",
    "语音识别没能完成（稍后再试，或右键话筒 → 下载 / 检查语音模型）":
      "Speech recognition did not finish (try again, or right-click the mic → Download / check the speech model)",
    "麦克风权限被拒绝（到系统设置里允许本应用使用麦克风）":
      "Microphone permission denied (allow this app to use the microphone in system settings)",
    "没找到可用的麦克风设备": "No usable microphone device was found",
    "麦克风被别的程序占着（关掉占用它的程序再试）":
      "The microphone is held by another program (close it and try again)",
    "麦克风没能启动（检查系统输入设备与权限）":
      "The microphone could not start (check your input device and permissions)",
    "自动": "Auto",
    "中文": "Chinese",
    "粤语": "Cantonese",
    "日本語": "Japanese",
    "한국어": "Korean",
    /* ── MCP 资源面板（renderer/app-plugins.js 的 extMcpResourcesPanel）── */
    "读取资源清单": "Read resource list",
    "只读：向这台服务器发 resources/list 与 resources/read，不会调用它的任何工具。stdio 服务器会临时起一个进程。":
      "Read-only: sends resources/list and resources/read to this server; never calls its tools. stdio servers get a temporary process.",
    "正在连接服务器…": "Connecting to the server…",
    "资源 ": "Resources: ",
    " 条": "",
    " · 模板 ": " · templates: ",
    "读取失败": "Read failed",
    "读取失败：": "Read failed: ",
    "查看": "View",
    "收起": "Collapse",
    "读取中…": "Reading…",
    "复制 URI": "Copy URI",
    "已复制资源 URI": "Resource URI copied",
    "复制失败：": "Copy failed: ",
    "（二进制内容，": "(binary content, ",
    " 字节，不在界面里展开）": " bytes — not expanded here)",
    "模板：": "Template: ",
    "这台服务器没有暴露资源（没有资源能力，或清单为空）":
      "This server exposes no resources (no resource capability, or an empty list)",
    /* ── 长周期任务（app-longtask.js / app-longtask-ui.js / 交付节点）──
       条带内部的长句一律走 I18n.t("中文")，未译即原样回退（不报错、不缺字）；
       这里只覆盖会出现在画布节点、右键菜单、设置项与条带头部的那批固定文案。 */
    "长周期任务暂时停用（正在修复中），入口与状态机已隐藏":
      "Long-running tasks are temporarily disabled (being fixed); entries and the state machine are hidden",
    "交付": "Deliver",
    "交付节点（长周期任务 · 人工交付清单）": "Deliverable node (long-running task · human delivery checklist)",
    "交付节点由长周期任务自动创建，不能手动添加": "Deliverable nodes are created by the long-running task system and cannot be added manually",
    /* 交付节点端子契约（本轮需求本体）：一个还没交的文件 = 一个仅输入端子，端子标签 = 文件名；
       节点板身那张 md 表逐行写明每个端子对应的文件要写什么，交掉后端子消失、可撤回。 */
    "待交付端子「": "Pending delivery terminal \"",
    "」": "\"",
    " · 内容：": " · Content: ",
    " · 要求：": " · Requirements: ",
    " · 选填": " · Optional",
    "（连入即视为已交 · 上传后该端子消失）":
      " (a wire counts as delivered · this terminal disappears after upload)",
    "| 文件名 | 内容说明 | 必填/选填 | 格式或大小要求 | 交付状态 |":
      "| File name | What goes in it | Required/Optional | Format or size | Delivery status |",
    "（还没有文件项：点下面「＋ 添加文件」）": "(no file items yet: click \"＋ Add file\" below)",
    "这张表就是每个输入端子对应的文件内容；点「▤ 预览 Markdown」在预览器里看全文":
      "This table is what each input terminal's file must contain; click \"▤ Preview Markdown\" to read the full text in the previewer",
    /* 板身那张 md 表渲染成真表格后，Markdown 正文由同排按钮开进应用内 Markdown 预览器
       —— 不用再把 Markdown 复制出去看；预览器自带「复制全文」，要取源码也在那个窗里。 */
    "▤ 预览 Markdown": "▤ Preview Markdown",
    "在 Markdown 预览器里打开这份交付清单（不必先复制 Markdown）":
      "Open this delivery checklist in the Markdown previewer (no need to copy the Markdown first)",
    "交付物清单 Markdown": "Deliverable checklist Markdown",
    "Markdown 预览器未就绪": "Markdown previewer is not ready",
    "待交付端子 · ": "Pending delivery terminals · ",
    " 个（连入即视为已交，上传后该端子消失）": " (a wire counts as delivered; the terminal disappears after upload)",
    "已交 · ": "Delivered · ",
    " 件（撤回可把端子放回来，文件不删）": " (revoke brings the terminal back; files are kept)",
    "上传": "Upload",
    "上传这个端子对应的文件（文件名要对得上）": "Upload the file for this terminal (the file name must match)",
    "删除": "Delete",
    "撤回": "Revoke",
    "把该端子放回来重新交（交付目录里的文件不删）":
      "Bring this terminal back to deliver again (files in the delivery folder are kept)",
    "（文件仍在交付目录里；要重新交就再点一次上传）":
      " (the file stays in the delivery folder; click upload again to re-deliver)",
    /* 与磁盘对账（「上传了仍然显示为 0」的修复）：完成状态只活在内存里，重开应用 / 切画布
       后要把交付目录与条目声明路径上的文件重新认成已交；来源标签与动作按钮同步到英文。 */
    "与磁盘对账": "Sync with disk",
    "按交付目录 / 条目声明路径重新核对哪些已经交过（重开应用或切画布后计数不对时点它）":
      "Re-check what is already delivered against the delivery folder / declared paths (use it when the count looks wrong after reopening or switching canvases)",
    "已按磁盘上的文件核对交付状态：更新 ": "Delivery status checked against files on disk: updated ",
    "已按磁盘上的文件核对交付状态：没有变化（": "Delivery status checked against files on disk: no change (",
    " 已交）": " delivered)",
    "交付目录": "Delivery folder",
    "添加文件": "Add file",
    "在清单里加一个待交付文件项（它同时多出一个输入端子）":
      "Add a pending file item to the list (it adds one input terminal)",
    "待交付端子都交齐了：在条带上点「确认交付完成」再往下跑":
      "All pending terminals are delivered: click \"Confirm delivery complete\" on the strip to continue",
    /* 交付连线自动收下（本次需求本体 · 只收线不放行）：文案真源在 app-longtask.js 的
       ltDeliverTakeWired / ltAutoCollectNow 与 app-longtask-ui.js 的人工卡。 */
    "必填项已交齐：点「确认交付完成」往下走（连线交齐的件已在画布上自动记为已交付，不必再去收线）。":
      "All required items are delivered: click \"Confirm delivery complete\" to carry on (files delivered over a wire were marked delivered on the canvas automatically — no need to collect them again).",
    " 件，不必再手动收线": " item(s); no need to collect from the wire by hand",
    "上游连线自动交付 ": "Auto-delivered from the upstream wire: ",
    "已从连线自动收下 ": "Collected automatically from the wires: ",
    " 件交付物：在条带右栏点「确认交付完成」往下走":
      " deliverable(s); click \"Confirm delivery complete\" in the strip's right panel to carry on",
    "还没有文件项：点下面「＋ 添加文件」": "No file items yet: click \"＋ Add file\" below",
    "曾有端子连入（本次交付由上传覆盖）": "A terminal was once wired in (this delivery overwrote it)",
    "添加待交付文件": "Add a pending delivery file",
    "文件名（端子标签就是它，上传时按它对齐）":
      "File name (this is the terminal label; uploads are matched against it)",
    "例：分镜表.md": "e.g. storyboard.md",
    "内容说明（这个文件要写什么）": "What goes in it (what this file must contain)",
    "例：每个镜头的景别 / 时长 / 台词 / 运镜":
      "e.g. shot size / duration / dialogue / camera move for each shot",
    "格式或大小要求": "Format or size requirement",
    "例：仅 .md · ≤ 2 MB（只提示不拦）": "e.g. .md only · ≤ 2 MB (a hint, never a block)",
    "必填（没交齐时点确认会先弹确认窗：说清原因就能继续）":
      "Required (if anything is missing, confirming opens a dialog first: explain why and you can continue)",
    /* 交付放行（本轮需求）：交付物没全交齐也能继续，提醒不阻止 —— 确认窗、放行后的 toast、
       板身横幅与清单标签的文案同步到英文（中文侧真源在 app-longtask-ui.js / longtask-store.js）。 */
    "确认交付完成": "Confirm delivery complete",
    /* 「还有 」这个片段键在全表只写一条（真源在下面 app-fileview.js 那一段）：本表是同名键后写
       覆盖的扁平对象，同一键写两个英文值 = 后一条悄悄抢走前一条的译文（smoke-filepeek 有同名键
       冲突断言）。长任务板这里的用法与文件徽标共用同一条译文。 */
    " 项必填没交齐：仍可继续，但这几项会被记成「未交付·已放行」":
      " required items are missing: you can still continue, but they will be recorded as “not delivered · released”",
    "必填项都交齐了：确认后任务继续往下跑": "All required items are delivered: confirming lets the task carry on",
    "没定下文件名（含后缀）": "no file name (extension included)",
    "没交": "not delivered",
    "（未命名）": "(unnamed)",
    "这一轮不交齐也放行：写清为什么没交、哪些需要额外交付 —— 下游 Agent 会读到这段说明（缺件影响后续时它该把本环节标为需人工）。说明可以留空，但空说明在交付目录里只会记成「（未填说明）」。":
      "This round is released even though not everything was delivered: write down why and what else must be delivered — the downstream agent reads this note (if the missing pieces affect it, it should mark its own step as needing a human). The note may be empty, but an empty note is recorded as “(no note given)” in the delivery folder.",
    "交付说明（为什么有些未交付 / 哪些需要额外交付）":
      "Delivery note (why some items were not delivered / what else must be delivered)",
    "例：第三份素材还没拿到原始文件，先用占位版推进；额外交付：成片的一版竖屏裁剪，下一轮补交":
      "e.g. the third asset has no source file yet, so a placeholder moves things along; extra delivery: a vertical crop of the final cut, to be handed in next round",
    "本环节已放行 ": "This step has been released ",
    " 轮（逐轮留痕，可在交付目录回看）": " time(s) (each round is logged; see the delivery folder)",
    "第 ": "Round ",
    "（未填说明）": "(no note given)",
    "返回补齐": "Back to fill in",
    "继续任务": "Continue task",
    "已返回：把没交的条目补齐后再点「确认交付完成」":
      "Back: fill in the missing items, then click “Confirm delivery complete” again",
    "已在未交齐的情况下放行：": "Released with items still missing: ",
    " 项必填未交，说明已记入交付目录并会带给下游":
      " required item(s) not delivered; the note is written to the delivery folder and passed downstream",
    " 项必填没交齐：仍可继续，但要先弹确认窗说清为什么、哪些需要额外交付（缺文件名的先补上文件名）":
      " required items are missing: you may continue, but a dialog asks why and what else must be delivered first (fill in file names for items that lack them)",
    "未交付·已放行": "not delivered · released",
    "未交齐放行：还有 ": "Released with items missing: still ",
    " 项必填未交，任务已继续": " required item(s) not delivered; the task has moved on",
    "放行时间：": "Released at: ",
    "（逐轮记录在交付目录的《交付清单.md》「未交付说明」段）":
      "(every round is logged in the “undelivered notes” section of 交付清单.md in the delivery folder)",
    "已在未交齐的情况下放行 ": "Released with items missing ",
    " 轮：最近一轮（第 ": " time(s); latest round (round ",
    " 轮）": ")",
    "（交付环节）": " (delivery step)",
    " 轮（": " (round ",
    "这些必填项是人工放行未交付的，不是交齐了：先评估缺件会不会影响本环节的产出 —— 会影响，就把本环节标为「需人工」并写清缺什么、要谁补，别硬跑；不影响，就照常做完并在正文里说明你是带着哪些缺件做的。":
      "These required items were released by a human, not delivered: first judge whether the missing pieces affect this step's output — if they do, mark this step as “needs a human” and state what is missing and who must supply it instead of running blind; if not, finish as usual and say in your reply which missing pieces you worked with.",
    "待交付端子都交齐了：在条带上点「确认交付完成」再往下跑（没交齐也能继续，只是会先弹确认窗要你说清原因）":
      "All pending terminals are delivered: click “Confirm delivery complete” on the ribbon to carry on (you may also continue with items missing — a dialog just asks you to explain why)",
    "取消": "Cancel",
    "添加": "Add",
    "文件名不能空：它就是这个端子的标签": "File name cannot be empty: it is this terminal's label",
    /* 交付以文件为单位（本轮需求本体）：条目名一旦不是「带后缀的文件名」就显式标「文件名待补」，
       交付必填判据也要挡住 —— 一句话类别描述不能冒充文件名。 */
    "文件名待补": "file name pending",
    "文件名必须带后缀（例：分镜表.md）：交付是一件一件文件":
      "The file name must carry an extension (e.g. storyboard.md): delivery is file by file",
    "文件名待补：交付以文件为单位，请在上面填一个带后缀的文件名（例：分镜表.md）":
      "File name pending: delivery is file by file — fill in a name with an extension above (e.g. storyboard.md)",
    "文件名待补：交付以文件为单位，请先在节点上给这一项定一个带后缀的文件名（例：分镜表.md）":
      "File name pending: delivery is file by file — give this item a name with an extension on the node first (e.g. storyboard.md)",
    /* 这几条都写成**整句**（不拼 "有 " / "还有 " 这类过泛的片段）：本表是同名键后写覆盖的
       扁平对象，「有 」/「还有 」在别处已有条目，拼片段会被那一条抢走译文。 */
    "待交付端子里有文件还没有文件名（含后缀）：交付是一件一件文件，请先在节点上给它们定下文件名":
      "Some pending terminals still have no file name (extension included): delivery is file by file — give them names on the node first",
    "必填文件还没定下文件名（含后缀），不能确认交付":
      "Required files still have no file name (extension included), so delivery cannot be confirmed",
    "必填文件没定下文件名（含后缀）：交付是一件一件文件，请先在清单里把文件名补齐":
      "Required files still have no file name (extension included): delivery is file by file — fill their names in the list first",
    "这一项还没定下文件名（含后缀）：已照样收下，请回节点补上文件名再确认交付":
      "This item has no file name (extension included) yet: it was accepted anyway — fill the name in on the node before confirming delivery",
    "已经有一个同名文件项了：端子标签要唯一，换一个名字":
      "A file item with this name already exists: terminal labels must be unique, pick another name",
    "已添加待交付文件：": "Added pending delivery file: ",
    "已交付：": "Delivered: ",
    "选择要交付的文件": "Choose the file to deliver",
    "文件后缀与要求（.": "File extension does not match the requirement (.",
    "）不符：": "): ",
    "文件体积超过要求：": "File is larger than required: ",
    "选的文件名和这个端子的文件名对不上（端子「":
      "The chosen file name does not match this terminal (terminal \"",
    "」← ": "\" ← ",
    "）：已照样收下，可撤回重传": "): it was accepted anyway, revoke and re-upload if needed",
    "已撤回：": "Revoked: ",
    "（文件仍在交付目录里）": " (the file stays in the delivery folder)",
    "已从清单删掉：": "Removed from the list: ",
    "（磁盘文件不动）": " (files on disk are untouched)",
    "待交付": "Pending",
    "已交付": "Delivered",
    "选填": "Optional",
    "必填": "Required",
    "必填·Agent 已产出": "Required · produced by agent",
    "文件": "File",
    /* 长任务「归属画布」（本轮需求：run 绑定的那张画布才是写入口，用户切画布不漂）：
       这一笔没写时的警告句 + 句尾那件东西的名字（交付节点 / 产出节点 / 长任务壳 …）。 */
    "归属画布已不在（或还没打开），这一笔没有写：": "The canvas this run belongs to is gone (or not open yet); nothing was written: ",
    "交付节点": "delivery node",
    "交付节点对齐": "delivery node alignment",
    "产出节点": "output node",
    "产出回流": "output write-back",
    "长任务壳": "long-task shell",
    /* 产出节点（kind ltout · 长任务执行中生成的信息 / 文件内容同步落到画布上的可编辑落点）：
       节点名 / 说明 / 正文占位 / 文件引用清单 / 内置 Markdown 编辑器入口 / 判不准时的确认词条。 */
    "产出": "Output",
    "产出节点（长周期任务 · 执行中产出 · 可直接编辑）":
      "Output node (long-running task · in-progress output · directly editable)",
    "产出节点：长周期任务跑出来的信息与文件内容都写在这里，你可以直接改，后续环节会用你改后的内容。":
      "Output node: information and file contents produced by the long-running task are written here; you can edit them directly, and later steps continue with your edits.",
    "长周期任务执行中生成的产出会写在这里 · 可直接编辑":
      "Output produced while the long-running task runs is written here · you can edit it directly",
    "产出文件（只读）": "Output files (read-only)",
    "用内置 Markdown 编辑器打开产出正文：保存即写回本节点，后续环节以你改后的内容为准":
      "Open the output text in the built-in Markdown editor: saving writes it back to this node, and later steps use your edited version",
    "编辑产出正文（内置 Markdown 编辑器）": "Edit output text (built-in Markdown editor)",
    "产出节点正文 · 保存即写回节点": "Output node text · saving writes it back to the node",
    /* 产物节点（kind ltart · 长任务每个环节完成时把清点出来的产物逐件摆上画布的落点）：
       节点名 / 说明 / 板身预览提示 / 头部打开入口 / 摆不上时的提示 /
       文本产物的「✎ 编辑保存」入口。 */
    "产物": "Artifact",
    "产物节点（长周期任务 · 每件产物一颗 · 板身预览 · ✎ 编辑保存 · ⇢ 打开）":
      "Artifact node (long-running task · one node per artifact · preview in the node · ✎ edit & save · ⇢ to open)",
    "用系统默认程序打开这件产物（路径见节点底部）":
      "Open this artifact with the system default app (the full path is shown at the bottom of the node)",
    "用系统默认程序打开产物": "Open the artifact with the system default app",
    "打开这件产物所在的文件夹（在文件管理器中显示）":
      "Open the folder that contains this artifact (shown in the file manager)",
    "打开产物所在文件夹": "Open the artifact's folder",
    "无法打开文件（当前环境不支持）": "Cannot open the file (not supported in this environment)",
    "这件产物没有文件路径（节点可能来自旧版）":
      "This artifact has no file path (the node may come from an older version)",
    "（空文件或读不出来，用系统程序打开看）":
      "(empty file or unreadable — open it with the system app)",
    "（读不出来，用系统程序打开看）": "(unreadable — open it with the system app)",
    "这类文件不在节点里预览 · 点上方 ⇢ 用系统程序打开":
      "This file type is not previewed in the node · click ⇢ above to open it with the system app",
    /* 文本产物的板身渲染（app-canvas.js 的 ltart 文本分支）：读取中的占位 /
       读不出来的提示 / 板身截断后的提示（截断后的出口是头部 ✎ 编辑阅读器）。 */
    "（空文件或读不出来）": "(empty file or unreadable)",
    "已截断显示 · 点上方 ✎ 编辑看全文":
      "Truncated — click ✎ above to open the editor and read it in full",
    /* 文本产物的「✎ 编辑保存」入口（app-canvas.js 的 ltartEditButtonEl）：
       按钮 tooltip / aria-label / 两条通道缺失时的显式提示（都不静默、不阻断重绘）。 */
    "编辑这件文本产物并保存回文件（Markdown 阅读器 / 行视图，保存写回原文件）":
      "Edit this text artifact and save it back to the file (Markdown reader / line view; saving writes to the original file)",
    "编辑并保存文本产物": "Edit and save the text artifact",
    "文本阅读器不可用（当前环境未就绪）":
      "The text reader is not available (not ready in this environment)",
    "无法编辑这件产物（当前环境不支持读写本地文件）":
      "Cannot edit this artifact (this environment does not support reading/writing local files)",
    "编辑器未就绪": "The editor is not ready",
    /* 旧版回跳卡住现场的救援（app-longtask.js ltRearmSkipped 的日志） */
    "发现旧版回跳留下的卡住现场：已把 ": "Found a stuck checkpoint left by an older version's jump-back: re-queued ",
    " 个被跳过的环节": " skipped steps",
    /* 旧 checkpoint（早于「产物上画布」）的产物补摆（app-longtask.js ltArtRescueDone 的日志） */
    "旧版本留下的现场：已把 ": "Checkpoint from an older version: placed ",
    " 件产物补摆到画布上": " artifacts onto the canvas",
    "产出判不准，请确认": "The output could not be verified — please confirm",
    "产出内容判不准，请确认": "The output content could not be verified — please confirm",
    "已按你的修改续跑": "Continued with your edits",
    "长周期任务": "Long-running task",
    /* 绑定会话的归属标识（app-assist.js）：侧栏行徽标 / 输入区说明 / 输入框提示。
       「长任务」同时是会话标题前缀（app-longtask.js ltAgentSessionTitle），三处共用一条。 */
    "长任务": "Long task",
    "由长任务驱动 · 这条会话归长周期任务所有":
      "Driven by a long task · this session belongs to a long-running task",
    "由长任务驱动：这条会话归长周期任务的环节所有，过程与结果自动写入；你的消息会排队等本轮结束（不打断运行）":
      "Driven by a long task: this session belongs to one of its steps; progress and results are written here automatically, and your messages queue until the current round ends (without interrupting the run)",
    "过程与结果由长任务自动写入；运行中你发的消息会排在后面等本轮结束，不会打断它":
      "Progress and results are written here automatically by the long task; while it runs, your messages queue until the current round ends and do not interrupt it",
    "由长任务驱动：你发的消息会排队等本轮结束（不会插话打断）":
      "Driven by a long task: your message queues until the current round ends (it does not interrupt the run)",
    /* 环节绑定的会话标题与收尾正文（app-longtask.js ltAgentSessionTitle / ltReleaseAgentSession）：
       标题 = 「长任务 · 任务名 · 环节名」，收尾把正文或失败原因补成会话里的一条 assistant 消息。 */
    "环节": "Step",
    "（本环节没有正文输出）": "(this step produced no output text)",
    "环节未完成：": "Step did not finish: ",
    "未知原因": "unknown reason",
    /* 输出键没写回（app-longtask.js ltRecoverOutKeys / ltFixMissingOutKeys）：先自动纠错
       补问再判失败，条带日志与运行轨迹里要能看出「这是纠错，不是又跑了一遍」。 */
    "未写回声明的输出键：": "Declared output keys were not written back: ",
    "没写回输出键，判失败": "Output keys were not written back — step failed",
    "未写回输出键：": "Output keys were not written back: ",
    "自动纠错 ": "auto-repair ",
    "；自动补写回中 ": "; writing them back automatically ",
    "纠错轮出错：": "Repair round failed: ",
    "【自动纠错 · 补写回】": "[auto-repair · write-back]",
    /* 长任务 Agent 提示词的【当前状态】段（app-longtask.js ltStateBriefLine）：共享状态是整份可见的，
       但长文不整份灌进 prompt，只报字数并指向 lt_state。 */
    " = （长文 ": " = (long text, ",
    " 字符，用 lt_state 读全文）": " chars — read the full text with lt_state)",
    /* 落盘环节（app-longtask.js ltExecOutput / ltOutputHint / ltOutputAutoName）：键按整份共享状态
       找（取自平级环节时留痕）、路径留空自动兜底；两样都取不到才判失败，失败说明里带可见键清单。 */
    "output 需要 path 与已存在的状态键": "output needs a path and an existing state key",
    /* 续跑时的落盘环节自愈（app-longtask.js ltHealOutputNodes）：键现在取得到就重排，取不到不动 */
    "落盘环节的失败已自动修复（状态键现在取得到），重新排队 ": "Failed write-files steps were auto-repaired (their state key is readable now); re-queued ",
    " 个环节": " step(s)",
    " · 已自动修复：状态键「": " · auto-repaired: state key \"",
    "」取自 ": "\" taken from ",
    " · 已自动修复：没填落盘路径，写到 ": " · auto-repaired: no output path set, wrote to ",
    "取不到状态键「": "Cannot read state key \"",
    "」的值（它现在不存在，或上游还没写回）": "\" — it does not exist yet, or no upstream step has written it back",
    "本环节还没选要落盘的状态键": "This step has not picked a state key to save",
    "现在可见的状态键：": "State keys visible now: ",
    "把「取哪个状态键 / 写到哪个文件」填对后重跑本环节即可。":
      "Fix \"which state key\" / \"which file\" and re-run this step.",
    /* 启用前的图校验（app-longtask.js ltValidate）：落盘环节两件必填缺了先提醒 */
    "：还没选要落盘的状态键": ": no state key picked to save",
    "：还没填落盘路径（跑起来会兜底到工作目录）": ": no output path set (the run falls back to the workspace folder)",
    "启用并绑定": "Enable & bind",
    /* 长任务画布本轮三条（需求 1-3）：分割线按画布记 / 状态节点列子任务 / 滚轮缩放 */
    "滚轮缩放 · 点一下回到 100%": "Scroll to zoom · click to reset to 100%",
    "内容交付": "Content delivery",
    "人工审批": "Human approval",
    "（未命名条目）": "(unnamed item)",
    "（未填目标）": "(no goal yet)",
    "（未填路径）": "(no path yet)",
    "逐项：": "Per item: ",
    " 条…": " more…",
    " 个…": " more…",
    /* 状态节点卡片缩放（app-longtask-ui.js 右下角 .lt-nd-resize 手柄）：
       文字按卡片宽度截断不会探出卡片；拖右下手柄即可缩放，拉宽后重绘显示更多说明文字。 */
    "拖右下角可调整节点大小 · 拉宽可多看几行说明":
      "Drag the bottom-right corner to resize the node · widen it to see more lines",
    "拖拽调整节点大小": "Drag to resize the node",
    "节点文字超出了卡片，已按宽度截断（拉宽节点可看更多）":
      "Node text overflowed the card and was truncated to its width (widen the node to see more)",
    /* 删除长任务（条带右上角 🗑 / 设置窗同落点）：按钮 + 确认框整句 */
    "🗑 删除任务": "🗑 Delete task",
    "删除这张长任务（会先确认）": "Delete this long-running task (asks for confirmation first)",
    "删除长任务": "Delete long-running task",
    "删除选中的任务": "Delete selected task",
    "🗑 删除选中的任务": "🗑 Delete selected task",
    /* 长任务图：加节点 / 删除选中搬进图内右键菜单，删除另可按 Delete 键 */
    "删除选中": "Delete selection",
    "删除选中的节点 / 连线（也可以直接按 Delete 键）": "Delete the selected node / wire (or just press Delete)",
    "先点选一个节点或一条连线": "Select a node or a wire first",
    "在图里加一个": "Add a ",
    "节点": " node",
    "这张画布没有可删除的长任务": "This canvas has no long-running task to delete",
    "没有找到这张长任务（可能已被删除）": "That long-running task was not found (it may already be deleted)",
    "任务已删除": "Task deleted",
    "已删除长任务：": "Deleted long-running task: ",
    "将删除长任务「": "This will delete long-running task “",
    "」：在跑的 run 会被停止，它在主画布上的交付节点会被收走，历史 run 记录一并删除。交付目录里的文件不会被删。确定删除？":
      "”: a running run is stopped, its delivery nodes on the canvas are removed, and its run history is deleted. Files in the delivery folder are NOT deleted. Delete it?",
    "重新启用（新 run）": "Re-enable (new run)",
    /* 条带右端的「▶ 启用并绑定」提为常驻主按钮后，「⋯ 更多」里那颗同名重复项收敛成
       「按当前图重跑」——它是 run 还活着时唯一能开新 run 的入口，名字与主按钮区分开。 */
    "按当前图重跑": "Re-run with the current graph",
    "停用解绑": "Disable & unbind",
    "等你处理": "Waiting for you",
    "待确认记忆": "Memories to confirm",
    "图有问题": "Graph has problems",
    "检查器": "Inspector",
    "图说明": "Graph notes",
    "已交付": "Delivered",
    "从专家团事实库导入": "Import from the expert team's fact library",
    "从外部目录导入": "Import from an external folder",
    "导出到专家团事实库": "Export to the expert team's fact library",
    "导出到外部目录": "Export to an external folder",
    "长任务记忆沉淀": "Long-running task memory digest",
    "允许读取画布": "Allow reading the canvas",
    "长周期任务 · 设置": "Long-running task · Settings",
    "这张画布的长任务": "Long-running tasks on this canvas",
    "切到哪个任务": "Switch to task",
    /* 面包屑根条目（app-longtask-ui.js ltCrumbTaskBtn）：以前写死一个「主图」标签，
       现在回显**当前这张长任务的名字**，点它就是任务清单（换一张旧长任务 / 新建一张）。
       任务名本身由用户起，不进 i18n；这几条只是它周围的说明。 */
    "当前长任务：": "Current long task: ",
    " · 点这里切换到别的长任务": " · click to switch to another long task",
    "点这里新建 / 切换长任务（目前这张画布只有这一张）":
      "Click to create / switch long tasks (this canvas has only this one for now)",
    "这张画布还没有长任务": "This canvas has no long-running task yet",
    "（就是当前显示的这张）": " (the one currently shown)",
    " · 切到这张长任务": " · switch to this long task",
    /* 下钻（子图 / 逐项并行）后的回程（app-longtask-ui.js ltRenderGraph）：
       以前面包屑里只有任务切换 + 路径条目，进了子图回不到外层图，这条是补上的出路。 */
    "← 返回外层": "← Back to outer graph",
    "退回上一层子图；退到最外层图后这枚按钮收起":
      "Back up one subgraph level; the button hides once you are at the outermost graph",
    "新建一张长周期任务（手动模板或交给 Agent 建图）":
      "Create a long-running task (manual template or let an agent draft the graph)",
    "新建长周期任务": "New long-running task",
    "＋ 创建长任务": "＋ Create long task",
    "＋ 手动新建": "＋ Create manually",
    "用 Agent 生成状态机图；也可点右上角「手动新建」，从一份空白模板（起点 → Agent 任务 → 完成）开始。":
      "Let an agent draft the state machine, or click “Create manually” at the top right to start from a blank template (Start → Agent task → Done).",
    "长周期任务的新建流程在这里进行：交给 Agent 从目标直接生成状态机图，或用手动模板起步。":
      "Long-running tasks are created here: have an agent turn your goal straight into a state-machine graph, or start from the manual template.",
    "没有打开的画布": "No canvas is open",
    "长任务模块未就绪": "The long-running task module is not ready",
    /* 新建窗的两个出口与「创建时的 Agent 选型」一栏（app-longtask-create.js）：
       取消 = 只关窗，正文与选型都留在 localStorage，重新打开原样回填 */
    "关窗；已写的内容与 Agent 选型会保留，下次打开接着写":
      "Closes the window; what you typed and the agent picks are kept — reopen and continue.",
    "关窗：已写的内容与 Agent 选型会保留（下次打开接着写）；会话不接回，每次打开本窗都是全新会话":
      "Closes the window: what you typed and the agent picks are kept (reopen and continue); the session is not re-adopted — every time this window opens it is a brand-new session.",
    "Agent 选型：本次创建就用这套模型 / 预设 / 思考强度（可全部留空跟随默认；建成后仍可逐个节点改）。":
      "Agent picks: this creation uses these model / preset / thinking settings (leave all empty to follow the default; you can still change each node afterwards).",
    "模型清单还没就绪：建成后可在节点检查器里改":
      "The model list is not ready yet — you can change it in the node inspector after creation",
    "留空 = 跟随默认路由": "Empty = follow the default route",
    "留空 = 跟随默认模型": "Empty = follow the default model",
    "关窗（取消 / Esc）不会丢掉你写的正文与上面的 Agent 选型：下次打开本窗原样回来。":
      "Closing the window (Cancel / Esc) does not drop your text or the agent picks above — they come back as-is next time.",
    "长周期任务图校验未通过：": "Long-running task graph failed validation: ",
    "。请修正后重新调用 create_longtask。": ". Fix it and call create_longtask again.",
    "。请修正后重新调用 update_longtask。": ". Fix it and call update_longtask again.",
    "该任务正在跑（run ": "This task is running (run ",
    "）：当前 run 仍按启用那刻的旧版图在跑，改图不会影响它；要按新图跑需在条带上重新启用。":
      "): the current run still follows the graph snapshot from when it was enabled — editing the graph does not affect it; re-enable on the strip to run the new graph.",
    "缺少图定义 graph": "Missing graph definition",
    /* 新建窗里的 Agent 引导建图（app-longtask-guide.js）：按钮 / 状态 / 图摘要口径 */
    "中断本轮": "Stop this round",
    "在会话视图里打开": "Open in the session view",
    "看条带": "Show the strip",
    "图摘要": "Graph summary",
    "连线 ": "edges ",
    "人工环节：": "Human steps: ",
    "汇聚": "Join",
    "选路": "Fork",
    "逐项并行": "Map",
    "子图": "Subgraph",
    "人工": "Human",
    "还没有开始：写完目标点「发送」": "Not started yet: describe the goal and hit “Send”.",
    "Agent 正在等你作答：去「🐋 模型等待你的回应」卡片里点选 / 填空":
      "The agent is waiting for your answer: use the “🐋 Model is waiting for your reply” card.",
    "正在跑本轮…": "Running this round…",
    "本轮结束：图已在条带上显示（要开跑点 ▶ 启用并绑定）":
      "Round finished: the graph is already shown on the strip (hit ▶ Enable & bind to start it).",
    "本轮结束：可以继续补充 / 追问，或点「发送」接着说":
      "Round finished: add more context or hit “Send” to continue.",
    "本轮没有拿到长周期任务图：已让 Agent 按契约重出一份（不要普通会话计划）。":
      "No long-running-task graph this round: the agent was asked to deliver one per the contract (not a plain session plan).",
    "（更早的内容在会话视图里）": "(Earlier content is in the session view)",
    "还没有图：等 Agent 问清楚并落库后，这里会出现节点 / 连线摘要与「启用并绑定」。":
      "No graph yet: once the agent has finished asking and stored it, the node / edge summary and “Enable & bind” appear here.",
    "「稍后」只是关窗，会话不会丢：它就在左侧栏里，随时能自己点开看。想从空白模板起步，用右上角「＋ 手动新建」。":
      "“Later” only closes the window — the session stays in the left sidebar and you can open it any time. For a blank template use “＋ Create manually” at the top right.",
    "这条引导会话留在左侧栏只作历史；下次打开本窗是一条全新会话（不继承上下文）":
      "This guide session stays in the left sidebar as history only; reopening this window starts a brand-new session (no inherited context).",
    "来源：create_longtask 回执（已落库）":
      "Source: create_longtask receipt (stored)",
    "来源：助手回复里的图 JSON（尚未落库；点「启用并绑定」会按它新建一个任务）":
      "Source: graph JSON in the assistant reply (not stored yet; “Enable & bind” creates a task from it)",
    "来源：本画布的长任务列表（已落库；右栏这张就是条带上那张）":
      "Source: this canvas's long-running task list (already stored; the graph on the right is the one on the strip)",
    "先用一两句说清你想让长周期任务干什么": "First say in a sentence or two what the long-running task should do",
    "先写一句要补充的说明再发送": "Type a note to send first",
    "已中断本轮：会话留着，随时可以接着说": "Round stopped: the session stays, continue any time",
    "长周期任务模块还没就绪": "The long-running task module is not ready yet",
    "启用失败：": "Enable failed: ",
    "长周期任务已启用并绑定本画布": "Long-running task enabled and bound to this canvas",
    /* 创建即显示（本轮需求）：创建那一刻图就摊在条带上，不再要求先「启用并绑定」才看得见。
       手动模板的 toast 与「任务建在后台画布上」的 toast 各一条。 */
    "已新建长周期任务：图已在条带上显示（要开跑点 ▶ 启用并绑定）":
      "Long-running task created: the graph is already shown on the strip (hit ▶ Enable & bind to start it).",
    "长周期任务已建好：在它所属的画布上条带已展开（切过去就能看见），要开跑点 ▶ 启用并绑定":
      "Long-running task created: the strip is already expanded on the canvas it belongs to (switch there to see the graph); hit ▶ Enable & bind to start it.",
    /* 创建期预建画布落点（本轮需求）：壳 / 生成工作流 / 交付节点一次摆好、一律不跑。
       toast 按「到底建了什么」分段，量词跟着有值的那几类走（单复数各一条）。 */
    "已在画布上把这条长任务的落点建好（壳 / 生成工作流 / 交付节点）：生成一律不跑 · 节点层壳 1 颗":
      "Landing points for this long-running task are on the canvas (shells / generation workflows / delivery nodes): nothing is run · 1 node-layer shell",
    "已在画布上把这条长任务的落点建好（壳 / 生成工作流 / 交付节点）：生成一律不跑 · 节点层壳 ":
      "Landing points for this long-running task are on the canvas (shells / generation workflows / delivery nodes): nothing is run · node-layer shells: ",
    "生成工作流节点 1 个": "1 generation-workflow node",
    "生成工作流节点 ": "generation-workflow nodes: ",
    "交付节点 1 颗": "1 delivery node",
    "交付节点 ": "delivery nodes: ",
    " · 交付目录：": " · Delivery folder: ",
    /* 引导区剩余文案（占位 / 悬浮说明 / 图摘要来源与校验口径）：补齐 EN，避免中英混排 */
    "先一两句说清你想让长周期任务干什么（Ctrl+Enter 发送）；开始后这里可补充说明 / 直接作答，但关键作答请在「🐋 模型等待你的回应」卡片里点选。":
      "Say in a sentence or two what the long-running task should do (Ctrl+Enter to send); afterwards you can add notes or answer here, but give key answers in the “🐋 Model is waiting for your reply” card.",
    "切到智能会话视图看这条引导会话的完整历史":
      "Switch to the agent session view to see this guide session's full history",
    "停掉正在跑的这一轮（会话留着，随时可以接着说）":
      "Stop the running round (the session stays; continue any time)",
    "先关窗：这条引导会话留在左侧栏只作历史；下次打开本窗是一条全新会话":
      "Close for now: this guide session stays in the left sidebar as history only; reopening this window starts a brand-new session",
    "按住往下拖：把输入框拉高（双击回到默认高度）":
      "Drag down to make the input box taller (double-click to reset to the default height)",
    /* 本次需求：新建窗每次打开都是全新会话（清空会话，不接回上一条引导会话）。 */
    "每次打开本窗都是全新会话（不继承上次的上下文）：上一次那条引导会话留在左侧栏只作历史；你写的正文与上面的 Agent 选型会原样回来。":
      "Every time this window opens, it is a brand-new session (no context from last time): the previous guide session stays in the left sidebar as history only, while what you typed and the agent picks above come back as-is.",
    "把想法写进下面的输入框（越具体越好），点「发送」：Agent 会先用内置技能「拷问我」，每轮在「🐋 模型等待你的回应」卡片里一次问满，你在卡片里作答；共识后它把长周期任务图落库，右栏会给图摘要与「启用并绑定」。":
      "Describe the idea in the box below (the more specific the better) and hit “Send”: the agent first loads the built-in “Grill me” skill, then asks each round's whole frontier in the “🐋 Model is waiting for your reply” card and you answer there. Once you agree, it stores the long-running-task graph, and the right column shows the graph summary with “Enable & bind”.",
    "来源：create_longtask 回执（已落库 · 任务 uid ":
      "Source: create_longtask receipt (stored · task uid ",
    "图校验有问题：": "Graph validation problem: ",
    "启用这张图并与本对话框所属画布绑定，从起点开始跑":
      "Enable this graph, bind it to the canvas this dialog belongs to, and run from the start",
    "（本轮还在跑，图可能还会被它修订）": "(this round is still running; the agent may still revise the graph)",
    "长周期任务引导": "Long-running task guide",
    "Agent": "Agent",
    /* ── 任务链修改窗（app-longtask-edit.js 的 .lte-*）+ 头部「⋯ 更多」收纳
       （app-longtask-ui.js 的 ltMoreBtn）：整句进表，不在词表里放半截片段。 ── */
    "修改任务链": "Edit task chain",
    "用一句话说清要改什么，Agent 按当前任务状态图原地改 / 修复（有全部权限）":
      "Say in one sentence what to change; the agent edits / fixes the current task graph in place (full permissions)",
    "这张画布没有可修改的长任务：先创建一张":
      "No long-running task on this canvas to edit: create one first",
    "任务链修改": "Task chain edit",
    "任务链修改模块未就绪": "The task-chain edit module is not ready",
    "写清要改什么（Ctrl+Enter 发送）：例如「把审稿拆成两轮：先初审再终审」「卡住的环节后面补一条兜底分支」「这个环节的目标太笼统，改成按分镜表逐条核对」":
      "Describe what to change (Ctrl+Enter to send): e.g. “split review into two rounds: first pass, then final”, “add a fallback branch after the blocked step”, “this step's goal is too vague — check it item by item against the shot list”",
    "Agent 会先读当前任务图与运行态，再按你的要求原地改 / 修复这张图（有全部权限：能改图、能读写文件、能查画布）；改完给一段摘要。每点一次「发送」都重启一条全新会话，不继承前面的上下文。":
      "The agent first reads the current task graph and run state, then edits / fixes that graph in place as you asked (full permissions: edit the graph, read & write files, inspect the canvas) and summarises what changed. Every “Send” restarts a brand-new session that inherits no previous context.",
    "每次「发送」都开一条全新的修改会话（不继承前面的上下文，避免干扰）；上一次那条留在左侧栏只作历史":
      "Every “Send” opens a brand-new edit session (no inherited context, so earlier edits cannot interfere); the previous one stays in the left sidebar as history only",
    "收起本窗去看条带上的那张图（条带会随修改实时刷新）":
      "Close this window and look at the graph on the strip (it refreshes live as the edit lands)",
    "「稍后」只是关窗：写了一半的要求也会原样回来。每次「发送」都开一条全新的修改会话（不继承前面的上下文），上一次那条留在左侧栏只作历史，不会被本窗接回。":
      "“Later” only closes the window — a half-written request comes back as-is. Every “Send” opens a brand-new edit session (no inherited context); the previous one stays in the left sidebar as history only and is never re-adopted by this window.",
    "在上面写清你要改什么，点「发送」：Agent 会先读当前这张任务图与运行态，再按你的要求原地改图并写回，改完给一段摘要。每次「发送」都开一条全新会话，不继承前面的上下文。":
      "Write what you want changed above and hit “Send”: the agent reads the current task graph and run state, edits the graph and writes it back in place, then summarises. Every “Send” opens a brand-new session that inherits no previous context.",
    "还没有开始：写完修改要求点「发送」": "Not started yet: write your change request and hit “Send”.",
    "本轮结束：图已按你的要求写回": "Round finished: the graph was written back as you asked.",
    "本轮结束：可以再点「发送」提新的修改（会另起一条全新会话）":
      "Round finished: hit “Send” again for a new change (a brand-new session starts).",
    "读不到这张任务（可能已被删除）": "Cannot read this task (it may already be deleted)",
    "读不到这张任务（可能已被删除）。": "Cannot read this task (it may already be deleted).",
    "图版本 v": "Graph v",
    "运行中：": "Running: ",
    " 步": " steps",
    "没有在跑的 run": "No run in progress",
    "当前 run 仍按启用那刻的 v": "The current run still follows v",
    " 在跑：重新启用才用新图": " — re-enable to run the new graph",
    "任务链已更新到 v": "Task chain updated to v",
    "本轮没有把改好的图写回：已让 Agent 按契约重做一次。":
      "This round did not write the edited graph back: the agent was asked to redo it per the contract.",
    "当前任务图": "Current task graph",
    "本轮已按你的要求写回（当前 ": "Written back as you asked this round (now ",
    "回复里给了图但没能写回：": "The reply carried a graph but it could not be written back: ",
    "请让 Agent 用 update_longtask 再试一次": "ask the agent to retry with update_longtask",
    "先用一句话写清要改什么": "First write in one sentence what to change",
    "这条修改会话留在左侧栏只作历史；下次打开本窗是一条全新会话（不继承上下文）":
      "This edit session stays in the left sidebar as history only; reopening this window starts a brand-new session (no inherited context)",
    /* 头部按钮收纳：这些手动操作收进「⋯ 更多」下拉后仍要能中英对照 */
    "⋯ 更多": "⋯ More",
    "其余不常用的操作（启用 / 停用 / 记忆 / 删除任务 等）":
      "Other seldom-used actions (enable / disable / memory / delete task …)",
    "按当前图定义拍一张快照开一个 run（图改过就用新版跑）":
      "Snapshot the current graph and start a run (a changed graph runs the new version)",
    "按当前图定义从起点重跑（正在跑的 run 会被替换）":
      "Restart from the beginning with the current graph (replaces the running run)",
    "解绑本画布：图与历史记录都保留，随时可再启用":
      "Unbind this canvas: the graph and run history stay, re-enable any time",
    "长任务记忆沉淀：查 / 记 / 导出到事实库":
      "Long-task memory: search / add / export to the fact library",
    "看这张任务跑过的每一轮 run 与它们的图版本":
      "Every run this task has had, with the graph version each used",
    "扫交付目录：报告缺项 / 孤儿，只报告不删":
      "Scan the delivery folder: report missing items / orphans, never deletes",
    "按引擎规则校验当前这张图，列出 err / warn":
      "Validate the current graph with the engine rules and list err / warn",
    "长任务设置：任务切换 / 历史 run / 交付目录体检 / 图校验":
      "Long-task settings: task switch / run history / delivery check / graph validation",
    "收起长任务条带": "Collapse the long-task strip",
    /* 修改窗与引导区共用的两句出口说明（同义不同主语：这里是「修改会话」） */
    "切到智能会话视图看这条会话的完整历史":
      "Switch to the agent session view to see this session's full history",
    "先关窗：这条会话留在左侧栏只作历史；下次打开本窗是一条全新会话":
      "Close for now: this session stays in the left sidebar as history only; reopening this window starts a brand-new session",
    "关窗：写了一半的要求会原样回来；这条会话留在左侧栏只作历史":
      "Close the window: your half-written request comes back as is and this session stays in the left sidebar as history only",
    /* 图摘要里的节点类型（修改窗右栏与条带节点卡共用同一套叫法） */
    "Agent 任务": "Agent task",
    "人工任务": "Human task",
    /* 条带头部常驻按钮（这些标签原本只有中文，切英文时会中英混排） */
    "▶ 继续": "▶ Resume",
    "■ 停止": "■ Stop",
    "⚙": "⚙",
    "▶ 启用并绑定": "▶ Enable & bind",
    "停用解绑": "Disable & unbind",
    "记忆": "Memory",
    "历史 run": "Run history",
    "交付目录体检": "Delivery folder check",
    "任务图校验": "Graph validation",
    /* ── 长任务设置控件（app-longtask-ctl.js 的 .lt-sel-* + app-longtask-ui.js 的设置项）
       —— 非文字设置一律改可搜索下拉：输入框只用来搜索，值只能从清单里点出来。
       带变量的整句用 {name} / {route} / {model} / {n} / {title} 占位（I18n.t 第二参）。 ── */
    "跟随默认": "Follow default",
    "请选择": "Please choose",
    "没有候选项": "No options",
    "输入以搜索…": "Type to search…",
    "留空 = 全部": "Empty = all",
    "＋ 新建「{name}」": "＋ New “{name}”",
    "新建「{name}」": "New “{name}”",
    "默认模型": "default model",
    "{title} 声明": "declared by {title}",
    "运行态": "runtime state",
    "只能从图里已知的状态键里选；要新造键用「＋ 新建」项":
      "Choose only from state keys already known to the graph; to invent one, use the “＋ New” option",
    "图里还没有已知状态键：先给别的节点声明输出键，或上线跑一轮":
      "No known state key yet: declare output keys on other nodes first, or run the task once",
    "留空 = 自动看全部状态": "Empty = read all state automatically",
    "留空 = 全部状态": "Empty = all state",
    "输入状态键": "Input state keys",
    "输出状态键": "Output state keys",
    "跟随默认（当前 = {route} · {model}）": "Follow default (currently {route} · {model})",
    "跟随默认（当前 = {route} · {model} · {preset} · {effort}）":
      "Follow default (currently {route} · {model} · {preset} · {effort})",
    "默认预设": "default preset",
    "默认思考强度": "default effort",
    /* ── 当前选型的只读回显（app-longtask-ui.js：条带头 .lt-chip-model / 图内卡片摘要 /
       环节检查器 .lt-insp-model 那一行）—— 「本轮模型：路由 · 模型 · 预设 · 思考强度」，
       留空的字段后面跟「（跟随默认）」。 ── */
    "默认路由": "default route",
    "本轮模型：{route} · {model} · {preset} · {effort}":
      "Model this round: {route} · {model} · {preset} · {effort}",
    "（跟随默认）": " (follows default)",
    "没有可用的服务商": "No provider available",
    "没有可用的模型": "No model available",
    /* 模型格按「服务商 / 路由」收窄后，控件里那个不属于该服务商的历史值
       （老数据 / 刚换过服务商留下的裸 id）单独成组列出，说明它为什么不在本表里。 */
    "（不属于该服务商）": "(not from this provider)",
    /* 那个历史值原本属于哪一家：收窄后的模型格里就地说明归属（占位符 = 服务商名）。 */
    "（属于「{route}」）": "(belongs to \"{route}\")",
    "留空 = 用全局默认预设": "Empty = use the global default preset",
    "留空 = 用全局默认思考强度": "Empty = use the global default thinking effort",
    "模型选型继承自创建时的默认（{route} · {model}）；改动任意一项即不再继承":
      "Model choice inherited from the default captured at creation time ({route} · {model}); changing any field ends the inheritance",
    /* ── 条带头模型 chip 的选型面板（app-longtask-ui.js · ltAgentPanelOpen）──
       chip 从「只读回显」变成「选型入口」：点它开四格（服务商路由 / 模型 / 预设 /
       思考强度），改动即写回本任务**还留空**的那些 Agent 环节（含子图）。 */
    "这一轮跑哪只模型（共 {n} 个 Agent 环节）": "Which model this round runs (across {n} agent steps)",
    "改动即写回本任务全部 Agent 环节（含子图）里还留空的那几个；某一环单独指定过，就去检查器里改它":
      "A change is written back to the agent steps of this task (subgraphs included) that are still left empty; a step you already set individually is edited in its inspector",
    "　点这里改选型（改动即写回本任务全部 Agent 环节（含子图）里还留空的那几个）":
      "　Click to change the model choice (a change is written back to the agent steps of this task, subgraphs included, that are still left empty)",
    "已把 {field} 写进 {n} 个 Agent 环节（原来留空的那几个）":
      "Wrote {field} into {n} agent step(s) that were left empty",
    "{field}：本任务没有留空的环节（都各自指定过，去检查器里改）":
      "{field}: no empty agent step in this task (each was set individually — change it in its inspector)",
    "这只模型属于「{route}」：先把上面的服务商 / 路由改成它，再选模型":
      "That model belongs to “{route}”: set the provider / route above to it first, then pick the model",
    "模型选型控件未就绪": "The model picker control is not ready",
    "重试次数": "Retries",
    "{n} 次": "{n}×",
    "跟随全局默认 {n}": "Follow global default {n}",
    "留空 = 用全局默认 {n}": "Empty = use global default {n}",
    "驳回回跳到": "On reject, jump back to",
    "（不回跳）": "(no jump back)",
    "超过上限即转「失败」": "Exceeding the limit turns the step into “failed”",
    "图里没有可回跳的节点": "No node to jump back to",
    "回跳上限": "Jump-back limit",
    "不限": "Unlimited",
    " · 不限": " · unlimited",
    "{n} 轮": "{n} rounds",
    "跟随全局默认（{v}）": "Follow global default ({v})",
    "留空 = 全局默认 {n}；0 = 不限": "Empty = global default {n}; 0 = unlimited",
    "回跳次数已用完，这一环转「失败」": "Jump-back limit exhausted; this step turns into “failed”",
    "这一环没有可回跳的目标，已转「需人工」": "No jump-back target for this step; it turned into “needs a human”",
    "回跳已达上限（": "Jump-back limit reached (",
    " 轮），该环节转「失败」": " rounds); this step turns into “failed”",
    "留空 = 全局默认 {n}": "Empty = global default {n}",
    "取哪个状态键": "Which state key to take",
    "留空 = 不取值": "Empty = take no value",
    "展开哪个数组键": "Which array key to expand",
    "（未选）": "(unset)",
    "图里还没有数组型状态键：先让某个 map 节点声明回写键，或上线跑一轮":
      "No array-typed state key yet: have a map node declare a write-back key first, or run the task once",
    "回写父图的键": "Keys written back to the parent graph",
    "命名空间隔离：只这些键会提上去": "Namespace isolation: only these keys are lifted up",
    "图级并行度": "Graph-level parallelism",
    "同时最多几个 Agent 环节在跑；超出排队": "How many Agent steps may run at once; the rest queue",
    "Agent 失败重试": "Agent failure retries",
    "每个环节失败后原样重发的次数": "How many times a failed step is resent as-is",
    "驳回回跳上限": "Reject jump-back limit",
    "0 = 不限（默认）；超过上限即转「失败」": "0 = unlimited (default); exceeding the limit turns the step into “failed”",
    "记忆注入 TopK": "Memory injection TopK",
    "每个环节往提示词里塞几条记忆；0 = 不注入": "How many memory entries to inject into each step's prompt; 0 = none",
    /* ── 报错出路：无视报错直接进下一环（app-longtask.js ltManualResolve · app-longtask-ui.js
       ltErrEscapeBox）—— 两档出路同一套词：跳过这一环 / 判失败也继续，外加「跳到哪一环」。 ── */
    "无视这次报错，接着往下跑": "Ignore this error and keep going",
    "这一环照旧记为失败，但不再拦住流程：下游照常点火，缺的东西由下游自己说（判失败 ≠ 跳过）。":
      "This step still counts as failed, but no longer blocks the flow: downstream fires as usual and says what it is missing (failed ≠ skipped).",
    "这一环记为「已跳过」：它留下的东西下游照旧读得到，缺的东西下游自己会说。":
      "This step is marked “skipped”: whatever it left behind is still readable downstream, and missing pieces are reported downstream.",
    "跳到哪一环": "Jump to which step",
    "（不填 = 走它自己的下游）": "(empty = go to its own downstream)",
    "留空 = 走它自己的下游": "Empty = go to its own downstream",
    "图里没有别的环节可跳": "No other step in this graph to jump to",
    "只列同一张图里的环节；留空 = 走它自己的下游": "Lists only steps in the same graph; empty = go to its own downstream",
    "以后这一环报错都照此放行（写回图定义）": "Always let this step through on error (saved into the graph definition)",
    "无视报错并继续": "Ignore the error and continue",
    "无视报错：判失败并继续": "Ignore the error: mark failed and continue",
    "判失败也继续": "Mark failed and continue",
    "这一环记为失败，但照常点火下游（不再挂在这儿等人）":
      "This step is marked failed, but downstream still fires (no longer parked here waiting for a human)",
    "长任务引擎未就绪：先点「继续」再试": "Long-task engine not ready: click “Continue” and try again",
    "这一环当前没有报错，放行不了": "This step has no error right now, so it cannot be let through",
    "已放行：": "Let through: ",
    "图定义自动放行": "Auto let-through by graph definition",
    "无视报错，跳过这一环": "Ignoring the error; skipping this step",
    "无视报错，判失败但继续": "Ignoring the error; marking failed but continuing",
    "无视报错": "Ignore the error",
    "按图定义无视报错，继续往下走": " · ignoring the error per graph definition, continuing",
    "（下一环：": " (next step: ",
    "（走它自己的下游）": " (goes to its own downstream)",
    "已按图定义无视报错：": "Ignored the error per graph definition: ",
    "无视报错：跳过这一环": "Ignoring the error: skipping this step",
    "无视报错：判失败并继续往下跑": "Ignoring the error: marking failed and continuing",
    /* 放行入口的失败回执（app-longtask.js ltManualResolve）：说清为什么放行不了 */
    "没有这一环": "No such step",
    /* 引擎的失败回执是极短键；卡片上那句长一点的另有一条（两条都留着，别合并 ——
       合并会让引擎回执在英文界面变成一长句）。 */
    "这一环当前没有报错": "This step has no error",
    "要跳去的那一环得是图里另一个环节": "The jump target must be another step in the graph",
    "找不到该环节的图定义（图已改版？）": "This step's graph definition is missing (graph changed?)",
    /* ── 「强行进入下一状态」（本次需求 · app-longtask.js ltForceAdvance / app-longtask-ui.js
       ltForceAdvanceBtn）：条带头的 run 级出路。施加动作只在引擎里有一份，界面只报告结果。 ── */
    "⏭ 强行进入下一状态": "⏭ Force next state",
    "强行进入下一状态": "Force next state",
    "强行推进": "Force ahead",
    "把卡住的环节放行、把被停止的环节排回队列，让状态机按图继续往下走（下一次先试「▶ 继续」）":
      "Let blocked steps through and requeue stopped steps so the state machine keeps moving (try “▶ Continue” first next time)",
    "强行进入下一状态：把卡住的环节按「放行」处理（记为已跳过、照常点火下游，不假装它做成了）":
      "Force next state: blocked steps are “let through” (marked skipped, downstream still fires — never pretending they succeeded).",
    "被「停止」按下来的环节重新排回队列接着跑；正在等你确认的环节不动。确定继续？":
      "Steps stopped by “Stop” are requeued to run again; steps waiting on your confirmation are left alone. Continue?",
    "这一轮没有卡住的环节：已按「继续」恢复现场": "No blocked step in this run: restored the scene via “Continue”",
    "这一轮已经跑完了，没有要推进的状态": "This run already finished; there is no state to advance",
    "这一轮没有卡住的环节，也没有可推进的状态": "This run has no blocked step and no state to advance",
    "没有启用中的长任务": "No enabled long task",
    "已强行推进：放行 ": "Forced ahead: let through ",
    " 个环节、": " step(s), ",
    " 个环节重新排队": " step(s) requeued",
    "强行推进失败": "Force-advance failed",
    "放行失败": "Failed to let through",
    "用户手动强行进入下一状态": "User forced the next state manually",
    "强行进入下一状态：放行 ": "Force next state: let through ",
    " 个卡住的环节、": " blocked step(s), ",
    " 个被停止的环节重新排队": " stopped step(s) requeued",
    "整个任务": "Whole task",
    /* ── 结论性图问题就地补好（本次需求 · app-longtask.js ltAutoRepairGraph / ltEnable）──
       「缺起点 / 缺终点 / 空图」不是链条中间的状态，而是链条立不起来；先补，补不动才说。 ── */
    "补了一个起点（原来没有 start：任务根本没法开跑）": "Added a start node (there was no start, so the task could not begin at all)",
    "补了一个成功终点（原来没有 end_ok：跑完无处可去）": "Added a success end (there was no end_ok, so a finished run had nowhere to go)",
    "补了一个成功终点（原来只有失败终点：成功那条路无处可去）":
      "Added a success end (only a failure end existed, so the success path had nowhere to go)",
    "图里缺的那一头已就地补好：": "The missing end of the graph was patched in place: ",
    "还有这些要你自己改：": "These still need your own fix: ",
    "图定义不可用": "Graph definition is unusable",
    "图是空的：先加一个 Agent 任务或人工任务": "The graph is empty: add an Agent task or a human task first",
    /* ── 一人公司 / 专家团（app-team.js · app-teamview.js · app-team-recruit.js） ── */
    " · 运行中": " · running",
    " 位专家": " experts",
    " 类工具一律禁止": " tool categories are blocked",
    "DeepSeek 官方（默认）": "DeepSeek official (default)",
    "HR 正在写角色卡…": "HR is drafting the role card…",
    "↻ 重发": "↻ Resend",
    "① 身份与外观": "① Identity & appearance",
    "② 人设": "② Persona",
    "③ 提示词（四段式，合计 ≤470 字）": "③ Prompt (four sections, ≤470 chars total)",
    "④ 模型档位": "④ Model tier",
    "⑤ 权限": "⑤ Permissions",
    "」的身份，只就你专业那一摊给出意见，按以下小节输出：": "\", and speak only to your area of expertise, in the following sections:",
    "【你的任务】以「": "[Your task] As \"",
    "【你的任务】你是主持人，只做聚合与结构化，不新增任何观点。请输出一张「建议卡」，":
      "[Your task] You are the facilitator: only aggregate and structure, never add new opinions. Output one \"advice card\" ",
    "【你的任务】你是主持人，只决定本轮谁上桌发言：按与问题的相关性挑 2–6 位，**不要全员参与**。":
      "[Your task] You are the facilitator: decide only who takes the table this round — pick 2–6 experts by relevance to the question; **never invite everyone**.",
    "【可选专家】": "[Available experts]",
    "【本轮参与人】": "[Participants this round] ",
    "【本轮发言（只汇总这些，未参与者本轮没有发言，不得替他们编观点）】":
      "[Statements this round (summarize only these; non-participants did not speak — never invent views for them)]",
    "【历史发言（前几轮，供参照，不重复计入本轮结论）】":
      "[Earlier statements (previous rounds, for reference; not counted again in this round's conclusion)]",
    "不要自己作答，不要新增观点，也不要解释过程。":
      "Do not answer yourself, do not add new opinions, and do not explain your process.",
    "主持人按问题相关性选定本轮参与人。":
      "The facilitator selected this round's participants by relevance to the question.",
    "主持人选定": "Facilitator-picked",
    "候选不足 3 位：本轮全部参与。":
      "Fewer than 3 candidates — everyone participates this round.",
    "只输出一个 ```json 围栏，字段：participants（专家姓名数组，姓名必须与上面逐字一致，2–6 位，且不得等于全员）, reason（一句话选人理由）。":
      "Output exactly one ```json fenced block with fields: participants (array of expert names, spelled exactly as above, 2–6 of them, and never the full roster), reason (one-line rationale).",
    "按专家画像与问题的相关性选出本轮参与人（主持人选人不可用时的本地回退）。":
      "Participants chosen locally by expert profile vs. question relevance (fallback when facilitator selection is unavailable).",
    "按相关性选定": "Picked by relevance",
    "本轮参与": "Participated this round",
    "用户 @ 指定：只由被 @ 的专家参与本轮。":
      "User @ mention: only the @-mentioned expert takes part this round.",
    "被 @ 指定": "@-mentioned",
    "（暂无发言）": "(no statements yet)",
    "【已有发言（供你参考并回应，不要重复别人已说的）】":
      "[Earlier statements (reference and respond; don't repeat what others said)]",
    "【用户问题】": "[User question] ",
    "【讨论发言】": "[Discussion statements]",
    "【项目】": "[Project] ",
    "下一步": "Next steps",
    "不做什么、能力边界（≤150 字）": "What you don't do, capability boundaries (≤150 chars)",
    "专业背景": "Background",
    "专家只能在宿主审批档的交集内收窄，不能扩权":
      "Experts can only narrow within the host approval preset's intersection — never widen permissions",
    "专长：": "Expertise: ",
    "主持：": "Facilitator: ",
    "事实冲突以可核验来源为准；假设冲突不选边，改为「若 X 则 A，若 Y 则 B」；风险结论优先于收益结论；红线结论不可被推翻。":
      "Factual conflicts defer to verifiable sources; assumption conflicts pick no side — phrase as \"if X then A, if Y then B\"; risk conclusions outrank benefit conclusions; red-line conclusions cannot be overruled.",
    "人设合计": "Persona total",
    "仅存档": "Archive only",
    "你是「": "You are \"",
    "你的工具许可 —— ": "Your tool permissions — ",
    "例如：我要一个盯现金流的财务顾问，保守、爱唱反调，能测算盈亏平衡":
      "e.g. I want a cash-flow-focused financial advisor, conservative, likes to push back, can model break-even",
    "依据": "Evidence",
    "保存并录用": "Save & hire",
    "先在左侧选择一位专家": "Pick an expert on the left first",
    "先在左侧选择项目和专家": "Pick a project and expert on the left first",
    "先建一个项目": "Create a project first",
    "先说说你要招什么样的人": "First, describe who you want to hire",
    "发送（Enter 发送，Shift+Enter 换行）": "Send (Enter to send, Shift+Enter for newline)",
    "可点「重新生成」再试一次。": "Click \"Regenerate\" to try again.",
    "可直接调用：": "Can call directly: ",
    "四段合计": "Four sections total",
    "回答语言：": "Reply language: ",
    "圆桌": "Roundtable",
    "圆桌 ": "Roundtable ",
    "圆桌讨论": "Roundtable discussion",
    "在左侧选择一位专家开始对话。": "Pick an expert on the left to start chatting.",
    "实时预览 · 系统提示词（角色设置）": "Live preview · system prompt (role settings)",
    "审批档": "Approval preset",
    "少数意见（原文保留）": "Minority opinions (kept verbatim)",
    "岗位": "Title",
    "岗位名，≤40 字": "Job title, ≤40 chars",
    "工具回执里没有的结果不要声称已完成。":
      "Never claim something is done unless a tool receipt confirms it.",
    "已存档": "Archived",
    "已录用 ": "Hired ",
    "，并录入模板库": " — also saved to the template library",
    "已采纳": "Adopted",
    "已采纳为决策记录": "Adopted as a decision record",
    "已采纳为待办": "Adopted as a to-do",
    "并且**只输出一个 ```json 围栏**，字段：title, question, conclusion, rationale, evidence（数组）, dissent（数组，每项 {role, point, reason}，被否决的反对意见原文保留）, unresolved（数组）, assumptions（数组）, nextActions（数组，每项 {action, owner, due}）, confidence（高 / 中 / 低）。":
      "and **output exactly one ```json fenced block**, with fields: title, question, conclusion, rationale, evidence (array), dissent (array, each {role, point, reason}, keeping rejected dissent verbatim), unresolved (array), assumptions (array), nextActions (array, each {action, owner, due}), confidence (high / medium / low).",
    "建议卡": "Advice card",
    "建议文件：": "Advice file: ",
    "开始和这位专家聊聊你的项目。": "Start chatting with this expert about your project.",
    "开始招聘": "Start hiring",
    "录用失败（配置未就绪）": "Hire failed (config not ready)",
    "彩色 Icon": "Colored icon",
    "待验证假设": "Assumptions to verify",
    "我是谁、服务谁、以什么口吻（≤120 字）":
      "Who you are, who you serve, in what voice (≤120 chars)",
    "手动招聘": "Manual hire",
    "招募专家": "Recruit expert",
    "招聘失败：": "Hiring failed: ",
    "擅长领域": "Expertise areas",
    "擅长领域，用「、」或逗号分隔，3–6 条":
      "Expertise areas, separated by commas, 3–6 items",
    "收敛出建议": "Converge into advice",
    "新专家": "New expert",
    "新对话": "New chat",
    "新项目": "New project",
    "显示名，≤24 字": "Display name, ≤24 chars",
    "智能运行入口未就绪": "Agent run entry not ready",
    "服务商 / 路由": "Provider / route",
    "未命名项目": "Untitled project",
    "未收敛分歧": "Unresolved disagreements",
    "未设模型": "No model set",
    "校验未通过，未写入专家团": "Validation failed — not written to the team",
    "校验清单": "Validation checklist",
    "校验通过，可以录用": "Validation passed — ready to hire",
    "模板库（预置角色）": "Template library (preset roles)",
    "没有依据的数字不要编造；查不到就写「数据库中没有该信息」。":
      "Never invent unsupported numbers; if you can't find it, write \"not in the database\".",
    "没有匹配到被 @ 的专家": "No expert matched the @ mention",
    "没有可发言的专家": "No expert available to speak",
    "没有可用的主持专家": "No facilitator expert available",
    "理由": "Reason",
    "用户": "User",
    "用户(最新)": "User (latest)",
    "目标 Goal": "Goal",
    "目标：": "Goal: ",
    "确认录用": "Confirm hire",
    "立场（支持 / 反对 / 中立 / 有条件的支持）、结论（一句话）、依据（逐条可核验）、风险、代价、置信度（高 / 中 / 低）、待验证假设。":
      "Stance (support / oppose / neutral / conditional support), conclusion (one line), evidence (each verifiable), risks, costs, confidence (high / medium / low), assumptions to verify.",
    "简介：": "Summary: ",
    "约束 Constraints": "Constraints",
    "约束：": "Constraints: ",
    "终止": "Stop",
    "终止当前运行": "Stop the current run",
    "结构、语言、落盘约定（≤100 字）": "Structure, language, file conventions (≤100 chars)",
    "结论": "Conclusion",
    "继承（默认）": "Inherit (default)",
    "缺少会话": "Missing chat",
    "缺少会话或专家": "Missing chat or expert",
    "置信度 ": "Confidence ",
    "职责一句话": "One-line mandate",
    "职责一句话，≤60 字": "One-line mandate, ≤60 chars",
    "背景：": "Background: ",
    "自动招聘": "Auto hire",
    "录用后自动录入模板库（下次可一键套用）":
      "Save the recruited role to the template library automatically (reusable next time)",
    "至少需要 2 位专家才能开圆桌": "At least 2 experts are needed for a roundtable",
    "表达风格": "Style",
    "表达风格：": "Style: ",
    "角色卡解析失败：": "Failed to parse role card: ",
    "让主持人汇总讨论，生成建议卡（不采纳、不执行）":
      "Let the facilitator summarize the discussion and produce an advice card (no adoption, no execution)",
    "该专家使用的服务商": "Provider used by this expert",
    "该专家使用的模型": "Model used by this expert",
    "该画布下还没有专家，点上方 ＋ 招聘。":
      "No experts on this canvas yet — click ＋ above to recruit one.",
    "还没有画布。": "No canvas yet.",
    "语气": "Tone",
    "语气：": "Tone: ",
    "说说你要招什么样的人": "Describe who you want to hire",
    "调用「HR 招聘」提示生成严格 JSON 角色卡；本地校验通过并确认后才写入专家团。":
      "Uses the \"HR recruiter\" prompt to generate a strict JSON role card; it's written to the team only after local validation passes and you confirm.",
    "身份 Identity": "Identity",
    "输出格式 Output": "Output",
    "输出要求：": "Output requirements: ",
    "运行失败": "Run failed",
    "还没有专家：点左栏「专家」旁的 ＋ 新建一位。":
      "No experts yet — click ＋ next to \"Experts\" in the left column to create one.",
    "还没有会话，点左栏角色右侧的「＋」开一段新对话。":
      "No chats yet — click \"＋\" on the right of a role in the left column to start a new chat.",
    "这是第 1 轮独立发言：请独立判断，不要假设别人会说什么，也不要替别人发言。":
      "This is round 1, independent statements: judge independently, don't assume what others will say, and don't speak for others.",
    "这类任务的默认成功标准（≤100 字）": "Default success criteria for such tasks (≤100 chars)",
    "采纳为决策记录": "Adopt as decision record",
    "采纳并生成待办": "Adopt and create to-dos",
    "重发上一条消息": "Resend the last message",
    "重新生成": "Regenerate",
    "长度预算": "Length budget",
    "需用户确认：": "Needs user approval: ",
    "项目没有可用工作区，无法写入建议文件":
      "The project has no usable workspace — cannot write the advice file",
    "项目没有可用工作区，无法采纳": "The project has no usable workspace — cannot adopt",
    "预设档": "Preset",
    "（填写后自动生成）": "(generated once filled in)",
    "（未接通文件写入，无法落盘建议）": "(file writing not wired — cannot save advice)",
    "（未接通文件写入，无法采纳）": "(file writing not wired — cannot adopt)",
    "（未接通智能引擎，无法回复）": "(agent engine not wired — cannot reply)",
    "（未接通群聊引擎）": "(group chat engine not wired)",
    /* ── 一人公司 / 专家团：顶栏视图按钮与团队面板（renderer/index.html） ── */
    "团队": "Team",
    "专家团": "Expert team",
    "专家团：按画布管理专家，与专家对话":
      "Expert team: manage experts per canvas and chat with them",
    "一人公司": "One-person company",
    "一人公司：按项目管理专家，与专家对话（专家团）":
      "One-person company: manage experts per project and chat with them",
    "为当前专家新建会话": "New chat with the current expert",
    "项目": "Projects",
    "新建专家": "New expert",
    "新建群聊（圆桌：多位专家依次发言）":
      "New group chat (roundtable: experts speak in turn)",
    "新建群聊（圆桌：主持人挑人、专家并行作答）":
      "New group chat (roundtable: facilitator picks participants, experts answer in parallel)",
    "给专家发消息…（Enter 发送，Shift+Enter 换行）":
      "Message the expert… (Enter to send, Shift+Enter for newline)",
    /* ── 一人公司：分类树 + 自定义模板（本轮新增） ── */
    "新建分类": "New category",
    "新分类名称（≤12 字）": "New category name (≤12 chars)",
    "例如：产品 / 技术 / 商业 / 增长":
      "e.g. Product / Tech / Business / Growth",
    "所属分类": "Category",
    "左侧栏按分类树状分组；可选「＋ 新建分类」":
      "The left sidebar groups experts by category; pick \"+ New category\" to add one",
    "未分类": "Uncategorized",
    "＋ 新建分类…": "+ New category…",
    "该专家所属分类": "Category this expert belongs to",
    "删除这个分类（专家回到未分类）":
      "Delete this category (experts move to Uncategorized)",
    "删除分类「": "Delete category \"",
    "」？该分类下的专家会回到「未分类」，不会被删除。":
      "\"? Experts in it move to \"Uncategorized\" and are not deleted.",
    "新建模板": "New template",
    "从空白表单新建一个自定义模板":
      "Start a custom template from a blank form",
    "删除这个自定义模板": "Delete this custom template",
    "删除模板": "Delete template",
    "删除模板「": "Delete template \"",
    "」？已录用的专家不受影响。": "\"? Hired experts are unaffected.",
    "存为模板": "Save as template",
    "把当前表单保存成自定义模板，下次可一键套用":
      "Save this form as a custom template for one-click reuse later",
    "校验未通过，未存为模板":
      "Validation failed — not saved as a template",
    "模板存储未就绪": "Template storage is not ready",
    "模板保存失败": "Failed to save the template",
    "已存为模板：": "Saved as template: ",
    /* ── 一人公司：画布锚点 / 图标目录与选择器 / 分类管理（本轮新增） ── */
    "【画布】": "[Canvas] ",
    "分类管理": "Category management",
    "管理分类": "Manage categories",
    "已有同名分类": "A category with this name already exists",
    "改名或删除已有分类（新建 / 删除都在这里）":
      "Rename or delete existing categories (create and delete both happen here)",
    "还没有分类，点左下「＋ 新建分类」建一个。":
      "No categories yet — click \"+ New category\" at the bottom left to add one.",
    "新的分类名称（≤12 字）": "New category name (≤12 chars)",
    /* 图标目录（app-team-icons.js）：分组名 + 图标标签 */
    "角色": "Role",
    "角色扮演": "Role-play",
    "研发": "Engineering",
    "数据": "Data",
    "运维": "Ops",
    "设计": "Design",
    "商业": "Business",
    "人物": "Person",
    "负责人": "Lead",
    "战略": "Strategy",
    "沟通": "Chat",
    "安全": "Security",
    "法务": "Legal",
    "商务": "Business",
    "猫娘": "Catgirl",
    "倾听": "Listener",
    "深夜": "Late night",
    "元气": "Cheerful",
    "代码": "Code",
    "调试": "Debug",
    "服务器": "Server",
    "云": "Cloud",
    "算力": "Compute",
    "移动端": "Mobile",
    "前端": "Frontend",
    "部署": "Deploy",
    "柱状图": "Bar chart",
    "趋势": "Trend",
    "表格": "Table",
    "筛选": "Filter",
    "统计": "Statistics",
    "分析": "Analysis",
    "配置": "Config",
    "监控": "Monitoring",
    "网络": "Network",
    "密钥": "Key",
    "时效": "Timing",
    "迭代": "Iteration",
    "告警": "Alerts",
    "写作": "Writing",
    "布局": "Layout",
    "视觉": "Visual",
    "字体": "Typography",
    "财务": "Finance",
    "预算": "Budget",
    "增长": "Growth",
    "本地化": "Localization",
    "排期": "Schedule",
    "检索": "Search",
    "创意": "Ideas",
    "邮件": "Email",
    "品牌": "Brand",
    /* 图标选择器 */
    "选择图标": "Choose icon",
    "展开图标": "Expand icons",
    "收起图标": "Collapse icons",
    "点击展开 / 收起图标网格": "Click to expand / collapse the icon grid",
    "按语义分组的图标网格": "Icon grid grouped by meaning",
    /* 建议落盘（画布工作区不可用时） */
    "画布没有可用工作区，无法写入建议文件":
      "The canvas has no usable workspace — cannot write the advice file",
    "画布没有可用工作区，无法采纳":
      "The canvas has no usable workspace — cannot adopt",
    /* ── AI团队：改名 / 画布锚点移除 / 模型控制区 / 结构化专家卡（本轮新增） ── */
    "AI团队": "AI team",
    "AI团队：按画布管理专家，与专家对话（专家团）":
      "AI team: manage experts per canvas and chat with them (expert team)",
    "移除团队": "Remove team",
    "移除该画布的团队（专家与会话一并删除）":
      "Remove this canvas's team (experts and chats are deleted too)",
    "移除画布「": "Remove the team for canvas \"",
    "」的团队？该画布下的专家与会话将一并删除。":
      "\"? Its experts and chats will be deleted too.",
    /* ── 团队：标题=当前画布 / 增量复制到其他画布（本轮新增） ── */
    "团队：按画布管理专家，与专家对话（专家团）":
      "Team: manage experts per canvas and chat with them (expert team)",
    "当前画布：": "Current canvas: ",
    "复制团队到其他画布": "Copy team to another canvas",
    "把当前画布的团队（专家、会话、招聘草稿）复制到另一张画布。仅增量复制：只追加，不删除、不覆盖目标画布已有内容；当前画布不受影响。":
      "Copy the current canvas's team (experts, chats, recruit drafts) to another canvas. Incremental only: it appends — nothing on the target canvas is deleted or overwritten, and the current canvas is untouched.",
    "正在读取画布列表…": "Reading the canvas list…",
    "没有其他画布可复制。先新建一张画布再来。":
      "No other canvas to copy to. Create a canvas first.",
    "当前画布还没有可复制的团队内容":
      "The current canvas has no team content to copy",
    /* 切画布时的团队加载屏（防串线） */
    "正在切换画布…": "Switching canvas…",
    "已复制到「": "Copied to \"",
    "：专家 ": ": experts ",
    " 位、会话 ": " experts, ",
    " 个会话": " chats",
    /* ── 团队：删除专家（保留会话）/ 删除会话 / 孤儿会话（本轮新增） ── */
    "删除该专家（保留其会话）": "Delete this expert (keep its chats)",
    "删除专家": "Delete expert",
    "删除专家「{name}」？其 {n} 个会话会保留（专家已删除，仅可回看），避免信息丢失。":
      "Delete the expert \"{name}\"? Its {n} chat(s) will be kept (marked deleted-expert, view-only) so nothing is lost.",
    "删除专家「{name}」？该操作不可恢复。":
      "Delete the expert \"{name}\"? This cannot be undone.",
    "已删除专家「{name}」，{n} 个会话已保留（仅可回看）":
      "Deleted expert \"{name}\"; {n} chat(s) kept (view-only)",
    "已删除专家「{name}」": "Deleted expert \"{name}\"",
    "删除该会话": "Delete this chat",
    "删除会话「{title}」？聊天记录会一并删除，且不可恢复。":
      "Delete the chat \"{title}\"? Its messages will be deleted permanently.",
    "已删除会话「{title}」": "Deleted chat \"{title}\"",
    "专家已删除": "Expert deleted",
    "原专家：": "Former expert: ",
    "原专家已删除": "The original expert was deleted",
    " · 仅可回看历史": " · history is view-only",
    "专家已删除 · 仅可回看历史，无法继续对话":
      "Expert deleted · history is view-only; this chat cannot continue",
    "该会话的专家已删除，只能回看历史":
      "This chat's expert was deleted — only its history can be viewed",
    "专家已删除，只能回看历史": "Expert deleted — only history can be viewed",
    "向圆桌提问：主持人为本轮挑选相关专家（不全员），被选中的专家并行独立作答，再由主持人 AI 汇总；也可以 @某位专家定向提问，或点「收敛出建议」。":
      "Ask the roundtable: the facilitator picks relevant experts for this round (never everyone), they answer independently in parallel, and the facilitator AI summarizes; you can also @ an expert for a targeted question, or click \"Converge into advice\".",
    "你只做文本工作：不读写文件、不操作画布。工具回执里没有的结果不要声称已完成。":
      "You only do text work: no reading or writing files, no canvas actions. Never claim something is done unless a tool receipt confirms it.",
    /* 专家卡（app-team-recruit.js renderExpertCard / app-teamview.js 折叠区） */
    "专家卡": "Expert card",
    "实时预览 · 专家卡": "Live preview · expert card",
    "✎ 可编辑设定与权限": "✎ Editable settings & permissions",
    "✎ 编辑": "✎ Edit",
    "编辑该专家的设定与权限": "Edit this expert's settings and permissions",
    "编辑入口未就绪": "Edit entry is not ready",
    "编辑专家": "Edit expert",
    "已保存专家设定": "Expert settings saved",
    "校验未通过，未保存修改": "Validation failed; changes were not saved",
    "专家存储未就绪": "Expert store is not ready",
    "保存失败（专家已不存在）": "Save failed (expert no longer exists)",
    "专家卡渲染失败。": "Failed to render the expert card.",
    "④ 权限": "④ Permissions",
    "（未填岗位）": "(no title)",
    "基本信息": "Basic info",
    "图标": "Icon",
    "人设": "Persona",
    "简介": "Summary",
    "背景": "Background",
    "专长": "Expertise",
    "提示词": "Prompt",
    "身份": "Identity",
    "约束": "Constraints",
    "温度": "Temperature",
    /* ── 一人公司：内置专家模板名与岗位（app-team-recruit.js） ── */
    "研究分析师": "Research analyst",
    "资料研究员": "Research specialist",
    "技术文档工程师": "Technical writer",
    "代码评审员": "Code reviewer",
    "产品经理": "Product manager",
    "数据分析师": "Data analyst",
    "系统架构师": "Systems architect",
    "测试工程师": "QA engineer",
    "QA / 测试工程师": "QA / test engineer",
    "交互设计师": "Interaction designer",
    "UX / 交互设计师": "UX / interaction designer",
    "文案撰写": "Copywriter",
    "内容 / 文案撰写": "Content / copywriting",
    "译者": "Translator",
    "本地化译者": "Localization translator",
    "提示词工程师": "Prompt engineer",
    "运维执行": "SRE / Ops",
    "运维 / SRE 工程师": "Ops / SRE engineer",
    "事实库管理员": "Knowledge base curator",
    "画布编排师": "Canvas orchestrator",
    "项目经理": "Project manager",
    "项目经理 / 交付": "Project manager / delivery",
    "前端工程师": "Frontend engineer",
    "后端工程师": "Backend engineer",
    "全栈工程师": "Full-stack engineer",
    "移动端工程师": "Mobile engineer",
    "UI 设计师": "UI designer",
    "视觉 / 品牌设计": "Visual / brand designer",
    "视觉 / 品牌设计师": "Visual / brand designer",
    "安全工程师": "Security engineer",
    "DBA": "Database administrator",
    "数据库管理员": "Database administrator",
    "数据工程师": "Data engineer",
    "算法 / AI 工程师": "Algorithm / AI engineer",
    "API 设计师": "API designer",
    "DevOps 工程师": "DevOps engineer",
    "DevOps / CI 工程师": "DevOps / CI engineer",
    "增长负责人": "Growth lead",
    "市场负责人": "Marketing lead",
    "运营负责人": "Operations lead",
    "法务顾问": "Legal counsel",
    "财务顾问": "Finance advisor",
    "HR / 招聘": "HR / Recruiting",
    "HR / 招聘负责人": "HR / recruiting lead",
    "客服 / 支持": "Customer support",
    "客服 / 技术支持": "Customer / technical support",
    "商业分析师": "Business analyst",
    "商业 / 竞品分析师": "Business / competitor analyst",
    /* ── 一人公司：角色扮演类（情绪价值 / 陪伴）模板名与岗位 ── */
    "猫娘小爪": "Catgirl Paw",
    "情绪陪伴（猫娘）": "Emotional companion (catgirl)",
    "树洞": "Tree Hollow",
    "情绪倾听者": "Emotional listener",
    "深夜电台": "Late-night radio",
    "深夜陪伴主播": "Late-night companion host",
    "元气搭子": "Cheer buddy",
    "打气搭子": "Cheerleader buddy",
    /* ── 审阅（富文本 Markdown 审阅 / 批注修订） ── */
    "审阅": "AI Review",
    "让 AI 依据批注修订": "Ask AI to revise from annotations",
    "采用当前版并写回节点": "Apply this version back to node",
    "回滚到此版": "Roll back to this version",
    "已回滚作废（仅可回看）": "Discarded by rollback (view only)",
    "作废版本 · 仅可回看": "Discarded version · view only",
    "已绑定局部批注": "Local annotation attached",
    "已生成修订版，可继续批注下一轮": "New revision generated — annotate the next round",
    "修订失败：": "Revision failed: ",
    "全文批注": "Full-text annotation",
    "局部": "Local",
    "局部批注": "Local annotation",
    "原文 / 全文批注": "Full",
    "输入批注内容…": "Type your annotation…",
    "批注内容": "Annotation content",
    "添加批注": "Add annotation",
    "对整个文档附加一条批注": "Attach a note to the whole document",
    "先在正文中拖选一段文字": "Select a passage in the text first",
    "对选中的文字添加局部批注": "Annotate the selected passage",
    "拖选正文后点「局部批注」即可添加": "Select a passage, then click Local annotation",
    "插入链接": "Insert link",
    "回滚版本": "Roll back version",
    "绑定批注": "Attach",
    "历史全部批注": "All annotations across rounds",
    "当前全文": "Current full text",
    "已写回节点文本，请重新运行下游使其重算": "Written back to the node — re-run downstream to recompute",
    "字数：": "Chars: ",
    "字符（不含空白）": "Non-whitespace chars",
    "该编辑操作在当前浏览器不受支持": "This editing action is not supported in your browser",
    "请先等该节点运行完成再审阅": "Wait for the node to finish running before reviewing",
    "该节点还没有文本输出，请先运行一次再审阅": "No text output yet — run the node once first",
    /* 本轮补齐：审阅窗本体（app-review.js）与节点头部按钮提示（app-canvas.js）此前只有中文键 */
    "原始": "Original",
    "拖拽右下角调整大小": "Drag the bottom-right corner to resize",
    "审阅 · ": "AI Review · ",
    "全文": "Full text",
    "AI 修订": "AI revision ",
    "链接文字": "link text",
    "该版本的批注": "Annotations in this version",
    "该版本没有批注": "No annotations in this version",
    "暂无批注":
      "No annotations yet",
    "删除批注": "Delete annotation",
    "点击修改这条批注": "Click to edit this annotation",
    "点这里修改这条批注": "Edit this annotation",
    "只读回看，无法修改批注": "Read-only view — annotations cannot be edited",
    "保存修改": "Save changes",
    "批注已更新": "Annotation updated",
    "批注内容不能为空": "Annotation content cannot be empty",
    "批注锚点文字已变更，可能已失效": "Anchor text changed — the annotation may be stale",
    "只读回看，无法定位正文": "Read-only view — the passage cannot be located",
    "未能在正文中找到该批注片段": "Could not find that annotated passage in the text",
    "模型未返回修订正文": "The model returned no revised text",
    "回滚后该版成为当前可编辑版，其后的版本将被删除、不可恢复":
      "After rollback this version becomes the current editable one; later versions are deleted and cannot be recovered",
    "确定回滚到该版本？其后的版本将被删除，不可恢复。":
      "Roll back to this version? Later versions will be deleted and cannot be recovered.",
    "已回滚，该版现在是当前可编辑版":
      "Rolled back — this version is now the current editable one",
    /* 版本删除（两个批注窗共用同一套文案）与批注栏顶部的「修订模型设置」⚙ */
    "删除版本": "Delete version",
    "删除此版": "Delete this version",
    "删除当前查看的版本；删的是最新版时自动回滚到上一个版本":
      "Delete the version you are viewing; deleting the latest one rolls back to the previous version",
    "至少保留一个版本": "At least one version must be kept",
    "确定删除该版本？删除后不可恢复（该版正文与批注一并删除）。":
      "Delete this version? It cannot be recovered (its text and annotations are removed).",
    "确定删除最新版本？删除后自动回滚到上一个版本，该版成为当前可编辑版。":
      "Delete the latest version? It rolls back to the previous version, which becomes the current editable one.",
    "已删除该版本": "Version deleted",
    "已删除最新版本，已回滚到上一个版本":
      "Latest version deleted — rolled back to the previous version",
    "修订模型设置": "Revision model settings",
    "修订模型设置（供应商 / 模型 / 思考强度）":
      "Revision model settings (provider / model / thinking effort)",
    "AI 依据批注修订时使用的供应商 / 模型 / 思考强度":
      "Provider / model / thinking effort used when the AI revises from annotations",
    "已更新修订模型设置": "Revision model settings updated",
    "局部 · 被批注片段：": "Local · annotated passage: ",
    "对本节点输出做所见即所得全文/局部批注，并让 AI 依据批注逐轮修订出新版本（可回看 / 回滚）。":
      "Annotate this node's output (whole text or a passage) in a WYSIWYG editor and have the AI revise it round by round from your annotations (every version can be reviewed / rolled back).",
    /* ── 文本节点的 Markdown 编辑器（renderer/app-textedit.js · 节点头部 ✎ 入口） ── */
    "编辑正文（Markdown 编辑器）": "Edit text (Markdown editor)",
    "用 Markdown 编辑器打开本节点正文：所见即所得、可切源码、全套 Markdown 工具栏，支持批注与让 AI 依据批注逐轮修订（保存写回节点正文）":
      "Open this node's text in the Markdown editor: WYSIWYG with a source view, the full Markdown toolbar, annotations and round-by-round AI revision (saving writes back to the node body)",
    "Markdown 编辑器未就绪（app-textedit.js）":
      "Markdown editor is not ready (app-textedit.js)",
    "该文本节点内容只读（来自上游 / 拆分），不能编辑":
      "This text node's content is read-only (inherited from upstream or split) and cannot be edited",
    "编辑": "Edit",
    "保存": "Save",
    "文本节点 · 正文实时保存（改动自动落盘）":
      "Text node · body saves live (edits are persisted automatically)",
    "正文随节点保存持久化；批注与历史版本与「✎ 审阅」共用同一份记录":
      "The text persists with the node; annotations and version history are shared with “✎ AI Review”",
    "字数": "Characters",
    "当前版可编辑": "Current version is editable",
    "历史版只读回看": "History version · read-only",
    /* 实时保存的状态行（app-textedit.js 的 teSetSave / teRenderFoot）。
       「保存中… / 刚刚 / N 分钟前」本表已有（后写覆盖，值一致），这里只补缺的几条。 */
    "已自动保存": "Auto-saved",
    "改动会自动保存": "Changes are saved automatically",
    "Ctrl+S 立即保存": "Ctrl+S saves now",
    " 秒前": "s ago",
    "放大到全屏": "Expand to full screen",
    "AI 修订中：等这一轮跑完再关闭（或先看结果）":
      "AI revision in progress — wait for this round to finish before closing (or watch the result)",
    "已保存到节点正文": "Saved to the node body",
    /* 板身 textarea ⇄ 编辑器正文双向同步（app-textedit.js 的 teBodyEditable / tePullFromNode） */
    "Markdown 编辑器已打开：正文在那里编辑，这里只读并实时同步":
      "The Markdown editor is open — edit the text there; this box stays read-only and syncs live",
    "关闭编辑器后，这里恢复为可编辑":
      "Close the editor and this box becomes editable again",
    "已从节点正文同步最新内容": "Synced the latest content from the node body",
    "点这里在正文中定位该段": "Click to locate this passage in the text",
    "该节点的 Markdown 编辑器正开着：请先关掉它，再开 AI 审阅":
      "This node's Markdown editor is open — close it before opening AI Review",
    "插图需要先设置画布工作目录：请在弹出的窗口里选一个文件夹":
      "Inserting images needs a canvas working directory — pick a folder in the dialog that just opened",
    "回滚后该版成为当前可编辑版，其后的版本将被作废、但仍可回看":
      "After the rollback this version becomes the current editable one; later versions are discarded but remain viewable",
    "确定回滚到该版本？它会重新成为当前可编辑版，其后各版作废（仍可回看，但不再参与修订）。":
      "Roll back to this version? It becomes the current editable one again; later versions are discarded (still viewable, but no longer used for revision).",
    "已回到该版本，它现在是当前可编辑版":
      "Back to that version — it is now the current editable one",
    "内嵌图片模块未就绪（app-inline-img.js）":
      "Inline image module is not ready (app-inline-img.js)",
    "回滚": "Rollback",
    /* 修订提示词：英文界面下发英文版；正文语言仍由用户文档本身决定 */
    "你是一位严谨的文字审阅与修订助手。":
      "You are a rigorous text review and revision assistant.",
    "请依据文档全文与用户的全部批注，产出一份修订后的完整 Markdown 正文。":
      "Using the full document and all of the user's annotations, produce a complete revised Markdown text.",
    "要求：只输出修订后的 Markdown 正文本身，不要任何解释、不要前言后语、不要包在代码块里；未被批注点名的段落，如无必要请原样保留；被批注的段落请认真按其意见修改。":
      "Requirements: output only the revised Markdown text itself — no explanation, no preamble or closing remarks, and do not wrap it in a code block; leave passages that no annotation points at unchanged unless there is a reason to change them; revise the annotated passages carefully according to their notes.",
    /* ── 审阅：事实库目标（app-review.js · openFactReview） ── */
    "事实库": "Fact library",
    "事实库模块未就绪，无法打开审阅": "Fact library module is not ready — cannot open review",
    "该事实库还没有正文文件，请先在团队里建库":
      "This fact library has no body file yet — create it in Team first",
    "该事实库正文为空，请先写入内容再审阅":
      "This fact library body is empty — write something before reviewing",
    "（无可用文本服务商）": "(no text provider available)",
    "（自定义）": " (custom)",
    "锚点文字已变更，批注可能失效": "Anchor text changed — annotation may be stale",
    /* ── 团队事实库（app-factlib.js / app-team.js / app-teamview.js / app-review.js） ── */
    "团队事实库": "Team fact library",
    "> 本文件是团队共享的事实库，可手动编辑；团队成员在回答事实性问题前会先查阅这里。":
      "> This file is the team's shared fact library. You may edit it by hand; team members consult it before answering factual questions.",
    "事实": "Facts",
    "团队事实库（本团队共享的事实来源，用文件读取工具查阅）：":
      "Team fact library (this team's shared source of facts; consult it with the file-reading tool):",
    "事实库图片目录：": "Fact library image folder: ",
    "回答事实性问题前，先读取上述文件，以库中记录为准；库中没有的内容不得编造，应直说「事实库中没有该信息」或请用户补充。":
      "Before answering factual questions, read the file above and rely on what it records; never invent anything the library does not contain — say \"the fact library has no such information\" or ask the user to add it.",
    "团队事实库（本团队共享的事实来源；正文按需用文件读取工具查阅，不要凭空作答）：":
      "Team fact library (this team's shared source of facts; read the relevant file with the file-reading tool on demand — never answer from memory):",
    "事实库目录（新文档写这里）：": "Fact library folder (write new documents here): ",
    "共享图片目录（全部文档共用）：": "Shared image folder (used by every document): ",
    "查阅与建档纪律：": "Consultation and record-keeping rules:",
    "① 回答事实性问题前，先读上面最相关的那一篇文档，以库中记录为准；库中没有的内容不得编造。":
      "① Before answering a factual question, read the most relevant document above and rely on what it records; never invent content the library does not contain.",
    "② 库中信息不足时，再查阅项目内容（工作区文件）补充。":
      "② If the library is insufficient, consult the project content (workspace files) for more.",
    "③ 仍不足时，明确告知「事实库中没有该信息」，并请用户补充或确认建档 —— 不得凭记忆或推测作答。":
      "③ If it is still insufficient, state plainly \"the fact library has no such information\" and ask the user to add or confirm it — never answer from memory or guesswork.",
    "④ 对话中发现稳定事实要同步维护事实库：新主题新建独立文档（文档间内容不重叠、各司其职），已有主题就地更新对应文档；正文写进文档，不要塞进提示词。":
      "④ When a stable fact turns up in the conversation, maintain the library at once: create a separate document for a new topic (documents must not overlap; each has its own job) and update the existing document in place for a known topic. Put the body in the document, not in the prompt.",
    "事实库目录对你有写权限：新建 / 更新文档直接写入上述路径；若首次写入被沙箱拒绝，按工具提示用 sandbox_permissions + justification 原样重试一次即可（该目录已获授权，不会打扰用户）。":
      "You have write access to the fact library folder: create or update documents directly at the paths above. If the first write is denied by the sandbox, retry the same call once with sandbox_permissions + justification as the tool instructs (this folder is already authorized, so the user will not be interrupted).",
    "引用图片时按 md 里的相对路径引用，不要改写成本机绝对路径。":
      "When referencing images, use the relative paths written in the Markdown; never rewrite them as absolute local paths.",
    "事实库名称": "Fact library name",
    "重命名事实库": "Rename fact library",
    "例如：产品事实库": "e.g. Product fact library",
    "已重命名事实库": "Fact library renamed",
    "删除事实库": "Delete fact library",
    "删除事实库「{name}」？正文、批注与插图会一并移入系统回收站（可在资源管理器里还原）。":
      "Delete the fact library \"{name}\"? Its body, annotations and images will be moved to the system recycle bin (you can restore them from File Explorer).",
    "已删除事实库": "Fact library deleted",
    "已删除事实库「{name}」（进系统回收站）":
      "Fact library \"{name}\" deleted (moved to the system recycle bin)",
    "删除该事实库（移入系统回收站）": "Delete this fact library (move to the system recycle bin)",
    "事实库创建失败": "Failed to create the fact library",
    /* 事实库落点：画布文件夹（app-team.js factWorkspace）+ 应用目录 / 项目源码目录守卫（app-factlib.js / main.js） */
    "选择画布文件夹（团队事实库将建在此目录下的「团队事实库」文件夹里）":
      "Choose the canvas folder (the team fact library will be created in a \"团队事实库\" folder under it)",
    "画布文件夹": "Canvas folder",
    "事实库目录不能落在应用目录内": "The fact library folder cannot live inside the application directory",
    "事实库目录不能落在项目源码目录内（应放在画布文件夹）":
      "The fact library folder cannot live inside the project source folder — it belongs in the canvas folder",
    /* 历史错位修复：库落在应用文件夹 / 项目源码目录 → 用户确认后迁回画布文件夹（app-factlib.js relocateLibrary / main.js fact:relocateLibrary） */
    "事实库当前位于应用文件夹内，应用升级或卸载会丢失。":
      "The fact library currently sits inside the application folder and would be lost on upgrade or uninstall.",
    "事实库当前位于项目源码目录内（旧版跟着画布项目根走的落点）。":
      "The fact library currently sits inside the project source folder (an old location that followed the canvas project root).",
    "是否迁移到画布文件夹？": " Move it to the canvas folder?",
    "移动事实库": "Move fact library",
    "迁移": "Move",
    "保持不动": "Keep it where it is",
    "事实库迁移失败": "Failed to move the fact library",
    "事实库已迁移到画布工作目录": "Fact library moved to the canvas working directory",
    "事实库已改用画布文件夹中已有的库":
      "The fact library now uses the existing one in the canvas folder",
    "当前没有画布，无法创建事实库": "No canvas is open — cannot create a fact library",
    "审阅模块未就绪，无法打开事实库":
      "Review module is not ready — cannot open the fact library",
    "打开所在文件夹": "Show in folder",
    "未建库": "Not created",
    "{n} 篇": "{n} docs",
    "新建文档": "New document",
    "文档名称": "Document name",
    "重命名文档": "Rename document",
    "删除文档": "Delete document",
    "删除文档「{name}」？正文、批注与插图会移入系统回收站（可在资源管理器里还原）。":
      "Delete the document \"{name}\"? Its body, annotations and images will be moved to the system recycle bin (you can restore them from File Explorer).",
    "已新建文档「{name}」": "Document \"{name}\" created",
    "已重命名文档": "Document renamed",
    "已删除文档": "Document deleted",
    "已删除文档「{name}」（进系统回收站）":
      "Document \"{name}\" deleted (moved to the system recycle bin)",
    "删除该文档（移入系统回收站）": "Delete this document (move to the system recycle bin)",
    "新建文档失败": "Failed to create the document",
    "例如：产品规格": "e.g. Product spec",
    "由专家建档或手动新建": "Created by an expert or add one manually",
    "该文档还没有正文文件": "This document has no body file yet",
    "事实库未就绪": "Fact library is not ready",
    "文档不存在": "Document not found",
    "无法重命名": "Cannot rename",
    "无法删除": "Cannot delete",
    "事实库模块未就绪，无法新建文档":
      "Fact library module is not ready — cannot create a document",
    "事实库模块未就绪，无法重命名文档":
      "Fact library module is not ready — cannot rename the document",
    "事实库模块未就绪，无法删除文档":
      "Fact library module is not ready — cannot delete the document",
    /* ── AI 事实库（renderer/app-ai-facts.js）· 左栏入口 + 查阅弹窗 ──
       与团队事实库（人读 md）是两套独立存储：这里是「给 AI 读的极简条例」，
       落 <画布文件夹>/团队事实库/AI/ai-facts.json；口径见 docs/fact-library.md 与本模块文件头。 */
    "AI 事实库": "AI fact library",
    "{n} 条": "{n} items",
    "AI 事实库还不可用": "The AI fact library is not available yet",
    "先在左侧选中一张画布（AI 事实库一张画布一份），再来建库。":
      "Select a canvas on the left first (one AI fact library per canvas), then create the library.",
    "AI 事实库模块未就绪，无法打开":
      "AI fact library module is not ready — cannot open it",
    /* app-db.js handleAiFactsToolEvent 的两条：模块未装载时回给 AI 的错误文本。 */
    "AI 事实库模块未就绪（app-ai-facts.js）":
      "AI fact library module is not ready (app-ai-facts.js)",
    "AI 事实库写入失败": "Failed to write the AI fact library",
    "AI 事实库中没有该条例：": "No such entry in the AI fact library: ",
    "当前没有绑定画布": "No canvas is bound",
    "未知动作：": "Unknown action: ",
    "写入需要给出 records 或 record（标题或正文不能都为空）":
      "write needs records or record (title and body cannot both be empty)",
    "选择画布文件夹（AI 事实库将建在此目录下的「团队事实库/AI」里）":
      "Choose the canvas folder (the AI fact library is created in its \"团队事实库/AI\" subfolder)",
    "选择画布文件夹…": "Choose canvas folder…",
    "这张画布还没有画布文件夹（顶栏「工作目录」为空）。先选一个文件夹，AI 事实库就会建在它的「团队事实库/AI」里。":
      "This canvas has no folder yet (the top bar's \"Workspace\" is empty). Pick a folder first — the AI fact library is then created in its \"团队事实库/AI\" subfolder.",
    "条数 {n} / 上限 {cap}": "{n} entries / cap {cap}",
    "上限": "Cap",
    "上限（超出后先淘汰未固定 pin 的低分条例；固定（★）的永不淘汰）":
      "Cap (when exceeded, unpinned low-score entries are evicted first; pinned ★ entries are never evicted)",
    "上限必须是 1–1000 之间的整数": "The cap must be an integer between 1 and 1000",
    "上限已改为 {cap}": "Cap changed to {cap}",
    "上限已改为 {cap}，淘汰 {n} 条低分条例":
      "Cap changed to {cap}; evicted {n} low-score entries",
    "固定（pin）的条例已占满上限（{cap}），超额条目保留不再淘汰":
      "Pinned entries already fill the cap ({cap}); the extras are kept and nothing is evicted",
    "搜索条例（标题或正文）…": "Search entries (title or body)…",
    "＋ 新建条例": "＋ New entry",
    "标题（一行，便于检索）": "Title (one line, easy to search)",
    "正文（给 AI 读的极简条例，一行到几行）":
      "Body (a minimal entry for the AI to read — one to a few lines)",
    "标题或正文不能都为空": "Title and body cannot both be empty",
    "命中 {n}": "hits {n}",
    "分数 {n}": "score {n}",
    "固定这条（永不淘汰，也不受上限影响）":
      "Pin this entry (never evicted, not subject to the cap)",
    "取消固定（允许按分数淘汰）": "Unpin (allow eviction by score)",
    "删除条例": "Delete entry",
    "删除条例「{title}」？删除后不可恢复。":
      "Delete the entry \"{title}\"? This cannot be undone.",
    "已保存条例": "Entry saved",
    "已更新同名条例": "Updated the existing entry with the same title",
    "已删除条例": "Entry deleted",
    "还没有条例": "No entries yet",
    "没有匹配的条例": "No matching entries",
    "换个关键词，或清空搜索框看全部。":
      "Try another keyword, or clear the search box to see everything.",
    "Agent 在建架构 / 建工作流时会自动把关键结论沉淀成极简条例；也可以在这里手动新增。":
      "The agent distils key conclusions into minimal entries while building architecture or workflows; you can also add one here by hand.",
    /* ── AI 事实库（补充口径）：类型 / 标签 / 来源 · 待确认（AI propose + 用户 confirm）·
       零命中 7 天保护期 · 写 +0.5 权重 · 最近淘汰回看 · 导出 ── */
    "类型（架构 / 约定 / 命令 / 坑…）":
      "Type (architecture / convention / command / pitfall…)",
    "标签（逗号分隔，最多 8 个）": "Tags (comma-separated, up to 8)",
    "来源（哪份文件 / 哪次确认）": "Source (which file / which confirmation)",
    "权重 {n}": "weight {n}",
    "零命中保护期（剩 {n} 天）": "New-entry protection ({n} days left)",
    "另有 {n} 条处于零命中保护期（{days} 天内不淘汰）":
      "{n} more entries are inside the zero-hit protection window (kept for {days} days)",
    "正文超过约 {n} 字，建议精简成一句能传意的话":
      "The body is longer than ~{n} characters — consider trimming it to one meaningful sentence",
    "有 {n} 条条例正文超过约 200 字，建议精简成一句能传意的话（已照常保存）：":
      "{n} entries have a body longer than ~200 characters — consider trimming each to one meaningful sentence (saved as is): ",
    "待确认": "Pending",
    "待确认 {n} 条": "{n} pending",
    "待确认（{n} 条 AI 提议）": "Pending ({n} AI proposals)",
    "待确认的提议已超过 {cap} 条，请先确认或清掉一些":
      "More than {cap} proposals are pending — confirm or clear some first",
    "AI 提议": "AI proposal",
    "确认这条 AI 提议，收进库里": "Accept this AI proposal into the library",
    "驳回这条提议（直接删掉）": "Reject this proposal (it is deleted)",
    "驳回": "Reject",
    "全部确认": "Accept all",
    "把待确认区里的提议全部收进库": "Accept every proposal in the pending area",
    "全部驳回": "Reject all",
    "已确认该条例": "Entry accepted",
    "已确认 {n} 条提议": "Accepted {n} proposals",
    "已驳回该提议": "Proposal rejected",
    "已清空待确认区": "Pending area cleared",
    "最近淘汰（{n} 条）": "Recently evicted ({n})",
    "导出 AI 事实库": "Export the AI fact library",
    "导出…": "Export…",
    "把整库另存成一份 JSON（备份 / 迁移用）":
      "Save the whole library as a JSON file (for backup / migration)",
    "已导出到 {file}": "Exported to {file}",
    "导出失败": "Export failed",
    "库还是空的，没有可导出的条例": "The library is still empty — nothing to export",
    "请给出画布文件夹的绝对路径": "Give an absolute path for the canvas folder",
    "update 需要给出 id": "update needs an id",
    /* ── 审阅：插图 / 插表格（app-review.js 事实库与节点的共用工具栏） ── */
    "插入图片": "Insert image",
    "插入表格": "Insert table",
    "图片已插入": "Image inserted",
    "图片会复制到事实库的 assets 目录，正文以相对路径引用":
      "The image is copied into the fact library's assets folder and referenced by a relative path",
    "图片以本机绝对路径引用": "The image is referenced by its absolute local path",
    "选择图片文件…": "Choose an image file…",
    "从本机选择 png / jpg / webp / gif / bmp":
      "Pick a png / jpg / webp / gif / bmp from this computer",
    "选择图片": "Choose image",
    "从剪贴板粘贴（截图）": "Paste from clipboard (screenshot)",
    "复制图片或截图后点这里": "Copy an image or take a screenshot, then click here",
    "剪贴板里没有图片": "No image in the clipboard",
    "事实库模块未就绪，无法插入图片":
      "Fact library module is not ready — cannot insert images",
    "图片保存失败：": "Failed to save the image: ",
    "该目标不支持从剪贴板插入图片，请选择本机图片文件":
      "This target does not support pasting images from the clipboard — choose a local image file instead",
    "图片落盘失败，无法插入":
      "Failed to write the image to disk — cannot insert it",
    /* ── 会话 / 助手输入框：正文里的内嵌图行 + 输入区上方那排胶囊（app-assist.js） ── */
    "截图": "Screenshot",
    "第 ": "Line ",
    " 行 · 点击定位到正文里的这一行":
      " · click to jump to this line in the message",
    "从正文里删掉这一行": "Delete this line from the message",
    "已从磁盘删除 ": "Deleted from disk ",
    " 个无引用图片": " unreferenced image(s)",
    /* ── 会话批注卡里的插图与图行投影（renderer/app-annotate.js 的批注卡）──
       卡片只有「插图 / 定位 / 删除」三枚小键：插图键选截图或本机图片，正文里落一行图，
       发送时那张图随这条批注一起交给模型；投影行是 textarea 上方那排窄版胶囊
       （缩略图 + 文件名 + ✕），点缩略图 = 跳到正文那一行并整行选中。
       删图行 / 删批注两颗 ✕ 的悬停文案与输入框那排胶囊共用上面那条
       「从正文里删掉这一行」，不另写一份。 */
    "插图": "Insert image",
    "插入截图或本机图片（图会随这条批注一起发给模型）":
      "Insert a screenshot or an image from this computer (it goes to the model with this annotation)",
    "点击缩略图定位到正文里的这一行（整行选中）":
      "Click the thumbnail to jump to this line in the text (the whole line gets selected)",
    "图片": "Image",
    /* ── 提示词正文框的内嵌图像胶囊块（renderer/app.js 的 promptCapsule*） ── */
    "删除这张内嵌图片": "Remove this inline image",
    "已删除内嵌图片": "Inline image removed",
    "已删除内嵌图片（资产文件保留）": "Inline image removed (asset file kept)",
    "插入图片失败：": "Failed to insert the image: ",
    "没有打开的画布，无法落盘图片":
      "No canvas is open — cannot save the image to disk",
    "该来源没有可落盘的图片数据": "This source carries no image data to save",
    "（内嵌图片：{name}）": "(inline image: {name})",
    "（图像输入）标题：{name}\n图 {n}": "(Image input) Title: {name}\nImage {n}",
    "拖入文件": "Dropped file",
    "剪贴板截图": "Clipboard screenshot",
    "所属节点：": "Node: ",
    "时间：": "Time: ",
    "输入行数与列数（含表头行）":
      "Enter the number of rows and columns (header row included)",
    "行数": "Rows",
    "列数": "Columns",
    "列": "Column ",
    /* ── 审阅：公式录入（renderer/math-render.js · 工具栏 $ / $$ 与对话框） ── */
    "行内公式": "Inline formula",
    "显示公式": "Display formula",
    "插入行内公式": "Insert inline formula",
    "插入显示公式": "Insert display formula",
    "公式（LaTeX）": "Formula (LaTeX)",
    "输入 LaTeX 公式，支持上下标、分式、根号、希腊字母、矩阵与 \\text":
      "Enter a LaTeX formula — sub/superscripts, fractions, radicals, Greek letters, matrices and \\text are supported",
    "插入公式": "Insert formula",
    "公式已插入": "Formula inserted",
    /* ── 文件查看：工具条文件徽标 + 右侧只读预览面板（app-fileview.js） ── */
    "文件查看": "File viewer",
    "读": "Read",
    "改": "Write",
    "折行": "Wrap",
    "不换行": "No wrap",
    "复制内容": "Copy content",
    "复制路径": "Copy path",
    "在资源管理器中显示": "Show in Explorer",
    "重新加载": "Reload",
    "拖拽左边缘调整宽度": "Drag the left edge to resize",
    "已复制文件内容": "File content copied",
    "已复制文件路径": "File path copied",
    "没有可复制的内容": "Nothing to copy",
    "没有可预览的内容": "Nothing to preview",
    "无法定位该文件的完整路径，只给你看文件名":
      "Cannot resolve the full path of this file — showing the name only",
    "这个会话还没解析出工作目录，只给你看文件名":
      "No workspace resolved for this session — showing the name only",
    "找不到这个文件（不在当前工作目录里）":
      "File not found (it is not in the current working directory)",
    " 个文件，点击展开": " more files — click to expand",
    "当前环境读不到文件": "Files cannot be read in this environment",
    "文件是空的": "The file is empty",
    "文件过大（": "File too large (",
    "），预览上限 ": "), preview limit ",
    "；请用「在资源管理器中显示」交给外部编辑器":
      "; use \"Show in Explorer\" to hand it to an external editor",
    "只显示前 ": "Showing only the first ",
    "（共 ": " (of ",
    "文件较大，已关闭语法着色只出纯文本":
      "Large file — syntax coloring off, plain text only",
    "这看起来是个二进制文件，没有做预览": "This looks like a binary file — no preview",
    "文件较大（{size}），不在卡片上预览":
      "File too large ({size}) — not previewed on the card",
    "…（内容过长，只显示前 {n} 个字符）":
      "… (content too long — showing only the first {n} characters)",
    "文件不存在或读不到（可能已被删除 / 改名）":
      "File missing or unreadable (maybe deleted / renamed)",
    "这个文件现在还不存在（工具可能还没写完，或写的是别的路径）":
      "This file does not exist yet (the tool may not have written it, or wrote another path)",
    "图片显示不出来（格式不支持或文件读不到）":
      "Image cannot be shown (unsupported format or unreadable file)",
    "读目录失败：": "Failed to read the directory: ",
    "目录里没有文件（空目录，或只有被忽略的隐藏 / 重型目录）":
      "No files in this directory (empty, or only ignored hidden / heavy directories)",
    "个条目": " entries",
    "过滤条目…": "Filter entries…",
    "没有匹配的条目": "No matching entries",
    "还有 ": "Plus ",
    " 条没列出，继续输入可过滤": " more not listed — keep typing to filter",
    "递归列表：只列文件，已跳过隐藏项与 node_modules / .git":
      "Recursive listing: files only, hidden items and node_modules / .git skipped",
    /* 面板里的编辑态（app-fileview.js：进编辑 → 改 → 保存 / 撤销重做；未保存先问一句） */
    "未保存的修改": "Unsaved changes",
    "放弃改动": "Discard changes",
    "有未保存的修改，换文件会丢弃这些改动。":
      "This file has unsaved changes — switching files discards them.",
    "有未保存的修改，重新加载会丢弃这些改动。":
      "This file has unsaved changes — reloading discards them.",
    "有未保存的修改，关闭面板会丢弃这些改动。":
      "This file has unsaved changes — closing the panel discards them.",
    "有未保存的修改，退出编辑会丢弃这些改动。":
      "This file has unsaved changes — leaving edit mode discards them.",
    "文件已被修改": "File changed on disk",
    "这个文件在打开后被别的程序改过，保存会覆盖对方的改动。":
      "This file changed on disk after it was opened — saving overwrites those changes.",
    "仍然覆盖": "Overwrite anyway",
    "当前环境写不了文件": "Files cannot be written in this environment",
    /* ── 全部终止 / 媒体生成排队 ── */
    "终止全部运行？": "Stop everything?",
    "将立刻终止所有在跑与排队的任务（含画布助手与后端生成），且无法撤销。":
      "This immediately stops every running and queued task (including the canvas assistant and backend generations) and cannot be undone.",
    " 个运行中": " running",
    " 个等待中": " waiting",
    "已终止（排队中的生成任务已取消）": "Cancelled (queued generation dropped)",
    "已终止（后端生成任务已取消）": "Cancelled (backend generation stopped)",
    "已终止（显存已释放）": "Stopped (VRAM released)",
    "后端生成中": "Backend generating",
    " 个生成任务": " generation jobs",
    " 个定时": " timers",
    "已开启：节点完成后自动执行下游":
      "On: finishing a node now auto-runs its downstream",
    "已关闭：节点完成后不再自动执行下游":
      "Off: finishing a node no longer auto-runs downstream nodes",
    /* ── 会话发送队列 ── */
    "发送队列": "Outbox",
    " 条（当前任务结束后依次发送）": " queued (sent after the current run)",
    "已加入发送队列，当前任务继续执行":
      "Queued — the running task was not interrupted",
    "移出队列": "Remove from queue",
    "加入发送队列（不打断当前任务）":
      "Add to send queue (does not interrupt the current run)",
    /* ── 轮内插话 / 暂停（会话运行中的 ⚡插话 · ⏸暂停 · ▶ 继续） ──
       「送不进去」分两种口径，文案也必须分开：
       · unsupported = 引擎本身没有这枚能力（老网关 / 老运行时）→ 键置灰但留在原地，
         按下去等于「加入发送队列」，tooltip 把原因说清楚；
       · 其它失败（这一轮刚好已经结束 / 超时没回音）= 只是这一枪没赶上，
         同样回落队列，一个字都不丢。 */
    "插话": "Steer",
    "⚡ 插话": "⚡ Steer",
    "⏸ 暂停": "⏸ Pause",
    "⏸ 正在暂停": "⏸ Pausing",
    "继续": "Continue",
    "已暂停": "Paused",
    " 已暂停": " paused",
    "插话：本轮下一步就听见（不打断当前这一步）":
      "Steer: the running turn hears it at its next step (without interrupting the current one)",
    "已插话 · 将在下一步生效": "Steered · applies at the next step",
    "这一句是你趁本轮还在跑时插进去的：它按发生的那一刻留在会话里（不是新一轮，也没有被挪到会话首尾）":
      "You slipped this in while the run was going: it stays in the conversation at the moment it happened (not a new run, not moved to the top or bottom of the session)",
    "已注入本轮": "Injected into this run",
    "运行时已把这句话拼进本轮的收件箱（下一步就读到）":
      "The runtime spliced it into this run's inbox — it gets read at the next step",
    "已递交给正在跑的这一轮，在下一步边界生效；送不进去时自动改走发送队列":
      "Handed to the run in progress, taking effect at its next step boundary; if it cannot be delivered, it goes to the send queue instead",
    "当前引擎不支持轮内插话（已改走发送队列）":
      "This engine can't steer mid-run (messages go through the send queue)",
    "当前引擎不支持轮内插话，已按排队发送":
      "This engine can't steer mid-run — sent as a queued message instead",
    "插话没赶上这一轮，已加入发送队列":
      "The run was already past its last step — the message went to the send queue",
    "暂停本轮（保留上下文，可继续）":
      "Pause this run (context kept, you can continue)",
    "当前引擎不支持暂停（可用 ■ 终止这一轮）":
      "This engine can't pause (use ■ to stop this run)",
    "当前版本不支持暂停，可用 ■ 终止这一轮":
      "This version can't pause — use ■ to stop this run",
    "这一轮已经结束了": "This run has already finished",
    "暂停没有下发成功，可用 ■ 终止这一轮":
      "The pause didn't go through — use ■ to stop this run",
    "正在暂停 · 本轮会停在当前这一步":
      "Pausing · the run stops at its current step",
    "已暂停 · 上下文与已写出的内容都保留":
      "Paused · context and everything already written are kept",
    "已暂停 · 点「继续」从中断处接着跑":
      "Paused · press “Continue” to pick up where it stopped",
    " · 发送队列还有 ": " · the send queue still holds ",
    " 条（暂停期间不自动发送）": " message(s) (not sent while paused)",
    "从中断处接着跑（沿用这条会话的上下文，不重发任务）":
      "Pick up where it stopped (reuses this session's context; the task is not resent)",
    "继续该会话（从中断处接着跑）":
      "Continue this session (pick up where it stopped)",
    /* ── 忙时发送的裁决卡 + 运行中发送行为设置（本次需求）──
       会话还在跑的时候按发送：先问一句「排队 or 即时插话」，勾上「记住我的选择」后
       写 config.dsh.busySend —— 与 设置 里「运行中发送行为」那个下拉同一枚键，三档
       'ask' / 'queue' / 'steer'（「每次询问」的词条在本文件前面已有，这里不重复）。
       两条免询问的快捷路径：Alt+Enter（回车换行语义下是 Alt+Ctrl+Enter）→ 直接插话；
       正文以 /btw 开头 → 剥掉前缀后直接插话。 */
    "这一轮还在跑 · 这条消息怎么发？":
      "This run is still going — how should this message go out?",
    "1 / 2 选择 · Enter 确定 · Esc 取消":
      "1 / 2 to choose · Enter to confirm · Esc to cancel",
    "输入框为空：这次发的是左侧那几条批注":
      "The box is empty: this send carries the annotations on the left",
    "加入发送队列": "Add to send queue",
    "排队：本轮跑完再发，绝不打断当前任务":
      "Queue: sent once this run finishes — the current task is never interrupted",
    "记住我的选择，以后不再问": "Remember my choice and stop asking",
    "勾上以后运行中发送不再询问，可在 设置 → 智能能力 改回「每次询问」":
      "Once checked, sending during a run stops asking; switch it back to “Ask every time” under Settings → Smart capability",
    "插话 = 这一轮的下一步就带上它；排队 = 本轮结束再发。卡片还开着时本轮若自己跑完了，插话会自动改成直接发出。":
      "Steer = this run carries it from its next step on; Queue = send it after the run ends. If the run finishes while this card is open, steering turns into a direct send.",
    "发送失败：": "Send failed: ",
    /* 忙时发送键的 tooltip：两条免询问快捷路径的唯一可悬停入口（文案见 app-assist.js
       的 paintAgentSendState） */
    "运行中按发送会先问一句「排队 or 插话」；Alt+Enter 直接插话，正文以 /btw 开头也直接插话":
      "Sending during a run first asks “queue or steer”; Alt+Enter steers right away, and so does starting the text with /btw",
    "运行中发送行为：": "Sending while a run is in progress: ",
    "直接排队": "Always queue",
    "直接插话": "Always steer",
    /* ── 复杂任务计划确认 ── */
    "计划确认": "Plan confirmation",
    "明确不做": "Explicitly excluded",
    "任务清单（可编辑 · 增删 / 排序 / 逐项指定模型）": "Task list (editable · add / remove / reorder / per-task model)",
    "任务标题": "Task title",
    "详情 / 涉及文件 / 边界": "Detail / files / scope",
    "执行模型": "Model",
    "并行组": "Group",
    "同组名的任务并发执行（留空 = 按顺序单独跑）":
      "Same-name tasks run concurrently (blank = sequential)",
    "并行组名：填相同名字的若干任务会同时异步执行；留空则按清单顺序一项一项跑。":
      "Parallel group: tasks sharing a name run asynchronously together; leave blank to run one by one in list order.",
    "详情（做什么 / 涉及文件 / 要点与边界）": "Details (what / files / scope)",
    "建议模型": "Suggested model",
    "还原窗口大小": "Restore window size",
    "最大化窗口（也可拖右下角自由放大）":
      "Maximize (or drag the bottom-right corner to resize freely)",
    "拖拽放大 / 缩小窗口 · 双击还原默认大小":
      "Drag to resize the window · double-click to reset",
    "本任务的执行模型": "Model for this task",
    "模型：自动（跟随默认）· 点击为本任务单独选择":
      "Model: auto (follow default) · click to pick one for this task",
    "模型：": "Model: ",
    " · 点击修改（本任务单独用它执行）":
      " · click to change (this task runs with it)",
    "模型建议（未登记在模型服务）": "Suggested (not in model services)",
    "添加任务": "Add task",
    "上移": "Move up",
    "下移": "Move down",
    "删除该项": "Remove this item",
    "至少保留一个任务": "Keep at least one task",
    "确认执行": "Confirm & run",
    "按清单逐项执行（顺序 / 内容 / 模型以当前编辑结果为准）": "Run per the list (order / content / model as edited)",
    "拖右下角可放大窗口（双击还原 · ⤢ 最大化）· 清单过高时框内滚动浏览 · 标题与详情为多行输入，随内容长高 · 点「执行模型」按钮为该任务单独选模型 · 确认后按清单逐项执行（同组并行任务并发跑）· Ctrl+Enter 确认 · Esc 取消":
      "Drag the bottom-right corner to enlarge (double-click resets · ⤢ maximizes) · scroll inside the list when it gets long · title and detail are multi-line and grow with the text · click the Model button to pick a model for that task · after confirming, tasks run one by one (same-group tasks run concurrently) · Ctrl+Enter confirm · Esc cancel",
    "计划已全部执行完成": "Plan fully executed",
    "执行位置": "Runs in",
    "所属会话已关闭，计划未执行": "Its session was closed, so the plan was not executed",
    "这份计划已过期或所属会话已关闭，未执行":
      "This plan is stale or its session was closed — nothing was executed",
    "已终止：本会话的计划清单已清除":
      "Stopped: this session's plan list has been cleared",
    "这份计划不属于当前会话，已清除":
      "This plan does not belong to the current session — cleared",
    "所属会话已不存在，计划已停止":
      "The session this plan belongs to is gone — execution stopped",
    /* ── 会话内「计划」面板（st.plan 落盘 · 逐项状态 · 可续跑） ── */
    "展开 / 收起计划清单": "Expand / collapse the plan list",
    "向上拖拽加高计划清单 · 可拖到此刻放得下的最大值 · 双击回到默认最小高度":
      "Drag up to grow the plan list · it stops at the tallest height that actually fits right now · double-click to reset to its default minimum height",
    "当前最多": "max",
    "执行中…": "Running…",
    "执行中": "In progress",
    "待执行": "Pending",
    "已跳过": "Skipped",
    "继续执行": "Continue",
    "从第一条未完成的任务接着跑（剩余 ":
      "Resume from the first unfinished task (",
    " 项 · 仍在本会话内执行）":
      " left · still executed inside this session)",
    "清除本会话的计划清单（不会撤销已完成的改动）":
      "Clear this session's plan (completed changes are kept)",
    "清除本会话的计划清单？\n\n还有 ":
      "Clear this session's plan?\n\n",
    " 项未执行，清除后无法再接着跑（已经改好的内容不会被撤销）。":
      " task(s) are still pending — after clearing, it cannot be resumed (finished work is not reverted).",
    "清除计划": "Clear plan",
    "计划跑到这里：还有 ": "The plan stopped here: ",
    " 项未完成，可在「计划」面板继续执行":
      " task(s) left — press 继续执行 in the plan panel to resume",
    "该计划正在执行中": "This plan is already running",
    "该计划已全部完成": "This plan is already complete",
    /* ── 轮次标签与「上一轮遗留」（本次需求：新一轮开跑时清掉已了结的清单） ── */
    /* 会话区左上角的时间区间标签（本次需求）：那里只报整个会话的时间区间、**不报轮号** ——
       可见文案是「起点 – 终点」（时刻与语言无关），这条词条只给它的 tooltip。 */
    "本会话时间区间：{range}": "Session time range: {range}",
    "上一轮遗留 {n} 项未完": "{n} item(s) left over from the previous turn",
    "这 {n} 项是上一轮遗留、不是本轮的任务（本轮开始时不清理未完成项）；要接着跑请点「继续执行」":
      "These {n} item(s) are left over from the previous turn and are not part of the current one (unfinished items are never auto-cleared at the start of a turn); press Continue to run them",
    "会话正在运行中": "This session is already running",
    "用户取消了该计划，未执行任何改动。": "The plan was cancelled; nothing was changed.",
    "（计划已取消，未执行任何改动）": "(Plan cancelled — no changes made)",
    "检测到计划未弹出，已自动要求重新生成一次":
      "Plan dialog didn't pop up — asked the model to regenerate it once",
    "计划仍未正确生成：请重新发送你的要求，或手动整理任务清单":
      "The plan still isn't valid: resend your request, or edit the task list manually",
    "【执行已确认计划 · 并行任务】": "[Execute confirmed plan · parallel task]",
    "【执行已确认计划 · 任务 ": "[Execute confirmed plan · task ",
    "】": "]",
    "【并行任务完成】": "[Parallel tasks finished]",
    " 项计划任务。": " planned tasks.",
    "最多 ": "At most ",
    " 项任务": " tasks",
    /* ── 计划面板：并行组实时轨迹（行内状态条 + 详情里的流式转写区） ── */
    "已用时": "Elapsed",
    "输出字数": "Output chars",
    "字": " chars",
    "最近": "last",
    "token": "tokens",
    "思考": "reasoning",
    "状态：执行中": "Status: running",
    "状态：出错": "Status: error",
    "状态：已取消": "Status: cancelled",
    "状态：已结束": "Status: finished",
    " 次更早调用": " earlier call(s)",
    "错误": "Error",
    "（暂无正文输出）": "(No output text yet)",
    /* ── 会话任务清单（Todo） ── */
    "任务清单": "Tasks",
    "展开 / 收起任务清单": "Expand / collapse task list",
    "完成 / 总数": "done / total",
    " 失败": " failed",
    "未确认": "Unconfirmed",
    "关闭并清除本清单（手动删除的条目不会再出现）":
      "Dismiss this list (removed items will not reappear)",
    "从清单移除": "Remove from list",
    "工具预设": "Tool preset",
    "停止运行": "Stop run",
    "只终止这一项": "Stop only this item",
    "DSH 插件": "DSH plugins",
    "节点完成后自动执行下游（默认关：连跑请用控制节点 ▶）":
      "Auto-run downstream when a node finishes (off by default: use a control node ▶)",
    "把当前预设里的全部工具设为「允许」":
      "Set every tool in the current preset to Allow",
    "已把全部工具设为允许": "All tools set to allow",
    "允许": "Allow",
    "切换为英文": "Switch to English",
    "切换为中文": "Switch to Chinese",
    "智能会话与节点的回复语言会跟随此设置":
      "Agent sessions and node replies follow this language too",
    "交流语言（Agent 口味）：": "Communication language (agent taste): ",
    "？": "?",
    "步": "step",
    "低": "Low",
    "轻": "Light",
    "高": "High",
    "你": "You",
    "图": "Img",
    "无": "Off",
    "中": "Medium",
    "组": "Group",
    "节点层：将选中节点合并为展开的节点层（覆盖选区范围）":
      "Super: wrap selection into an expanded node layer (fits selection bounds)",
    "节点层：将选中节点合并为展开的节点层（覆盖选区范围）；选中单个节点层时再点一次 = 拆开它（内容原样移回外层，空壳删除）":
      "Super: wrap selection into an expanded node layer (fits selection bounds); with a single node layer selected, click again to unwrap it (contents move back out as they are, the empty shell is deleted)",
    "拆开节点层：内容原样移回外层，并删除这颗空壳":
      "Unwrap node layer: contents move back out as they are, and the empty shell is deleted",
    "已拆开节点层：": "Node layer unwrapped: ",
    "移出 ": "Moved out ",
    " 项内部绘制": " inner drawing(s)",
    "清理 ": "cleaned up ",
    "请先框选 / 选中要合并的节点": "Select nodes to wrap first",
    "请选择同一层级内的节点（不能跨节点层边界）":
      "Select nodes at the same level (not across node-layer boundaries)",
    "已合并为节点层：": "Wrapped into node layer: ",
    " 步": " step",
    " 图": " Img",
    " 字": " chars",
    "安装": "Install",
    "标准": "Standard",
    "参数": "Params",
    "插件": "Plugins",
    "存图": "Save img",
    "存文": "Save txt",
    "当前": "Current",
    "导入": "Import",
    "动画": "Anim",
    "对话": "Chat",
    "复制": "Copy",
    "工坊": "Store",
    "改名": "Rename",
    "新建一条": "New chat",
    "会话视图": "Sessions view",
    "改这条助手会话的标题（回车确认 · Esc 取消）": "Rename this assistant chat (Enter to confirm · Esc to cancel)",
    "结束当前这条助手会话（旧会话仍留在左栏可回看），下一条发送时新建": "End this assistant chat (the old one stays in the left list); a new one starts on your next send",
    "在会话视图打开：切到会话视图看这条会话（那里有完整的计划 / 浏览器活动面板）": "Open in sessions view: switch there to see this chat with its plan / browser activity panels",
    "重命名该会话(便于管理)": "Rename this session",
    "合并": "Merge",
    "回答": "Reply",
    "会话": "Session",
    "会话 · ": "Session · ",
    "本轮 ": "this round ",
    "输出 ": "Output ",
    "推理 ": "Reasoning ",
    "工具 ": "tools ",
    "当前会话本轮 token 消耗（运行会话后显示）": "Current session round token usage (shown after a run)",
    "居中": "Fit",
    "结果": "Result",
    "拒绝": "Deny",
    "聚合": "Aggregate",
    "类型": "Type",
    "浏览": "Browse",
    "轮第": " Step ",
    "名称": "Name",
    "模型": "Model",
    "内容": "Content",
    "批量": "Batch",
    "排版": "Layout",
    "隐藏线": "Hide wires",
    "简略": "Lite",
    "查找": "Find",
    "启用": "Enable",
    "清除": "Clear",
    "清空": "Clear all",
    "确定": "OK",
    "删除": "Delete",
    "试听": "Preview",
    "条目": "Entry",
    "停用": "Disable",
    "讨论": "Forum",
    "图像": "Image",
    "位置": "Location",
    "文本": "Text",
    "卸载": "Uninstall",
    "移除": "Remove",
    "音频": "Audio",
    "重做": "Redo",
    "撤销": "Undo",
    "只读": "Read-only",
    "智能": "Agent",
    "逐条": "Per item",
    "助手": "Assistant",
    "最强": "Max",
    "作者": "Author",
    " 副本": " copy",
    " 条线": " wires",
    " 项）": " items)",
    " 字符": " chars",
    "版本 ": "Version ",
    "不使用": "Don't use",
    "尝试 ": "Attempt ",
    "创建 ": "Created ",
    "创建组": "Create group",
    "错误:": "Error:",
    "服务商": "Provider",
    "供应商": "Provider",
    "模型提供商": "Model provider",
    "模型提供商：": "Model provider: ",
    /* 会话「模型」chip 的 tooltip（本轮起菜单多两格「上下文压缩」「简报模型」）：压缩这一档是
       **全局**设置，写在 dsh 组合的 compaction-basic 行上，下一个新会话生效；简报模型决定
       「简报那次一次性调用用哪只模型」，缺省跟随会话模型。
       （旧键「模型提供商 / 预设 / 模型 / 思考强度」已随之删除：全仓再无引用 —— 键面漏列
         「上下文压缩」会让用户以为这一档只在设置里。） */
    "模型提供商 / 预设 / 模型 / 思考强度 / 上下文压缩 / 简报模型":
      "Model provider / preset / model / thinking effort / context compaction / brief model",
    /* 简报模型（会话「模型」菜单那一格 · 真源 config.dsh.brief，见 renderer/app-brief-model.js） */
    "简报模型": "Brief model",
    "跟随会话模型": "Follow the session model",
    "跟随会话模型会与主会话争并发、成本更高（简报调用不带会话上下文，不影响会话历史）":
      "Following the session model competes with the main session for concurrency and costs more (the brief call carries no session context and leaves the session history untouched)",
    "简报模型已更新": "Brief model updated",
    "简报模型已改为跟随会话模型": "Brief model now follows the session model",
    "简报调用缺少输入正文": "The brief call has no input text",
    "简报调用失败": "The brief call failed",
    "简报模型：当前会话的服务商不可用":
      "Brief model: the provider of this session is unavailable",
    "简报模型：当前没有可用的模型，请先在「简报模型」里选一只":
      "Brief model: no model is available yet — pick one in “Brief model” first",
    "模型调用通道不可用": "The model call channel is unavailable",
    "「简报模型」所选的服务商已不可用，请在会话「模型」菜单里重选":
      "The provider picked for the brief model is no longer available — pick another one in the session Model menu",
    /* 简报降级那一句（renderer/app-brief-sched.js 失败时摆在卡片上）：保留上一版简报，
       只把状态点出来 —— 不弹框、不自动重试。 */
    "简报暂不可用": "Brief unavailable right now",
    "简报调用超时": "The brief call timed out",
    "简报调用被限流": "The brief call was rate limited",
    "简报这次没有写出内容": "The brief came back empty",
    /* 「简报模式」会话级开关（模式菜单那一格 · 真源 st.brief，见 app-assist.js 的
       agentModeEntryOf("brief")）：副标题必须明写成本 —— 这一步是额外调用。 */
    "简报模式": "Brief mode",
    "每步会额外调用模型（节流 1.5s），消耗计入用量；这一下也是之后新建会话的默认":
      "Each step makes an extra model call (throttled to 1.5s); the cost counts toward your usage. This also becomes the default for new sessions",
    "简报模式：开启中，点击关闭（关闭后不再为每一步额外调用模型；之后的会话也默认关闭，已经开着的会话不受影响）":
      "Brief mode: on — click to turn off (no more extra model calls per step; new sessions follow the off default, sessions already on stay on)",
    "简报模式：点击开启（每完成一步额外调用一次模型，节流 1.5s，消耗计入用量；之后新建的会话也默认开启）":
      "Brief mode: click to turn on (one extra model call per finished step, throttled to 1.5s, counted in your usage; new sessions start on too)",
    /* 「对话」视图里的两枚子 Tab（原始 / 简报 · 见 app-assist.js 的 agentBriefTabsSync）。
       「原始」表内已有（Original），这里只补「简报」与两枚的 tooltip。 */
    "简报": "Brief",
    "原始：这条会话完整的对话正文": "Original: the full conversation of this session",
    "简报：每完成一步刷新一次的简报（卡片由简报层绘制）":
      "Brief: refreshed once per finished step (rendered by the brief layer)",
    /* 简报区里的内容（按轮渲染 · 见 app-assist.js 的「简报子 Tab 的历史渲染」那一段）：
       卡头（简报 / 原文摘录）、结论式三段的两枚小节标题与主行、行点击提示、
       展开时的兜底一句、缺简报时的空态与两种降级。 */
    "原文摘录": "Source excerpt",
    "发现": "Findings",
    "产出 / 改动": "Output / changes",
    "卡点 / 待定": "Blockers / open questions",
    "点开读这一步的原文；再点收起":
      "Click to read this step's original text; click again to collapse",
    "这一步的原文已经不在存档里了":
      "This step's original text is no longer in the archive",
    /* 缺简报的轮（任务 5/8 的回填 · 摘录三行 + 补写状态 + 「补一份」按钮）：
       一行原文都没留下时的空态也在这一组里 */
    "思考：": "Thinking: ",
    "答复：": "Answer: ",
    "这一轮没有留下可摘的原文，也没有简报":
      "This turn left no original text to excerpt, and no brief",
    "正在补这一轮的简报…": "Backfilling this turn's brief…",
    "排队补这一轮的简报…": "Queued to backfill this turn's brief…",
    "排队补这一轮的简报（前面还有 {n} 轮）":
      "Queued to backfill this turn's brief ({n} turns ahead)",
    "这一轮的简报没能补上": "Could not backfill this turn's brief",
    "补一份": "Write one",
    "再补一次": "Try again",
    "按需为这一轮补写一份简报（一次只补一轮；不点就不调用模型）":
      "Write a brief for this turn on demand (one turn at a time; no model call unless you click)",
    /* 子 Tab 那一行的运行态与「步数没列全」的收尾一行（同上，见 agentBriefTabsSync /
       agentBriefCardEl）：开启时按钮上的短句是「简报模式：开启中…」，长 tooltip 见上面；
       卡里步数超出上限时只在末尾补一行「另有若干步」，不再逐条铺开。 */
    "简报模式：开启中…": "Brief mode: on…",
    "另有若干步": "…and more steps",
    /* 运行中那一轮（live 轮）还没有简报时卡里那一句（见 app-assist.js 的
       agentBriefLiveCardEl）：这一步只是「还没写出来」，不是失败 —— 失败另有一句 note。 */
    "正在写这一轮的简报…": "Writing this turn's brief…",
    "未选择：本功能块与子功能块跟随默认模型提供商。":
      "Not set: this block and its sub-blocks follow the default model provider.",
    "未选择：本节点需要借助 AI 时跟随默认模型提供商。":
      "Not set: this node follows the default model provider when it needs AI.",
    "来源:": "Source:",
    "来源：": "Source: ",
    "连接 ": "Connected ",
    "另存为": "Save as",
    "筛选…": "Filter…",
    "删除 ": "Deleted ",
    "输入 ": "Input ",
    "替换…": "Replace…",
    "条目 ": "Entry ",
    "网格 ": "Grid ",
    "未选择": "None selected",
    "文生图": "Text-to-image",
    "新会话": "New session",
    /* 会话左栏标题后那枚 dsh 内核版本标签的 hover 提示（本次需求）。 */
    "dsh 内核版本": "dsh kernel version",
    "已安装": "Installed",
    "已撤销": "Undone",
    "已复制": "Copied",
    "已排版": "Laid out",
    "已启用": "Enabled",
    "已停用": "Disabled",
    "已重做": "Redone",
    "用户：": "User: ",
    "助手：": "Assistant: ",
    "【我对上面问题的回答】": "[My answers to the questions above]",
    "（未作答）": "(not answered)",
    "【用户已确认的部分（续跑兜底 · 这些答案已生效，不要重复提问）】":
      "[Already confirmed by the user (resume fallback · these answers count — do not ask again)]",
    /* 历史段被防爆上限砍过时写在段首的那一行（app-db.js 的 AGENT_HIST_MAX_CHARS）：
       模型看不见被省略的轮次，必须当场知道，不能以为自己看全了。 */
    "【本次上下文省略了更早的 {n} 条上文（会话太长，只带最近一部分）】":
      "[This turn's context omits the {n} earlier entries (the session is too long, only the recent part is included)]",
    "子代理": "Sub-agent",
    "组 1": "Group 1",
    "组标题": "Group title",
    "组操作": "Group actions",
    "\n模型：": "\nModel: ",
    " · 第": " · Turn ",
    " 次成功": " succeeded",
    "粘贴板为空，请先 Ctrl+C 复制节点": "Clipboard is empty — press Ctrl+C on nodes first",
    " 节点）": " nodes)",
    " 切割）": " grid)",
    " 条连线": " wires",
    " 项成功": " succeeded",
    " 张图像": " images",
    " 字符）": " chars)",
    "… 共 ": "… total ",
    "（错误：": "(Error: ",
    "（待定）": "(Pending)",
    "（默认）": "(Default)",
    "(失败)": "(failed)",
    "」的节点": "\"",
    "【用户】": "[User]",
    "【助手】": "[Assistant]",
    "■ 终止": "■ Stop",
    "思考": "Thinking",
    "✕ 删除": "✕ Delete",
    "保存节点": "Save Node",
    "质检节点": "QA Node",
    "保存（按输入自判）": "Save (infer from input)",
    "绑定保存节点不能改接其他来源": "Bound save node cannot be rewired",
    "该连线已固定，无法删除": "This wire is pinned and cannot be deleted",
    "图像 / 音频 / 视频保存仅接受 1 个输入": "Image / audio / video save accepts only 1 input",
    "图像保存需要图像来源": "Image save needs an image source",
    "该保存节点当前按文本保存，不能混接媒体":
      "This save node currently stores text, so media inputs cannot be mixed in",
    "该保存节点按图像保存，只接受图像端子：请改接图像来源，或把保存路径改成 .yaml 用文本保存":
      "This save node stores images, so only an image port may feed it: connect an image source port, or change the save path to .yaml to save text",
    "已保存音频 → ": "Saved audio → ",
    "已保存视频 → ": "Saved video → ",
    "选择音频保存位置": "Choose audio save location",
    "选择视频保存位置": "Choose video save location",
    "保存图像": "Save image",
    "保存文本": "Save text",
    "查看说明": "View help",
    "处理节点": "Process Node",
    /* 拖线落点「新建并连入」菜单与右键新建菜单共用的一批分类 / 节点文案 */
    "批次节点": "Batch Node",
    "未知节点类型": "Unknown node type",
    "文本处理（LLM）": "Text processing (LLM)",
    "图像生成（云端服务商）": "Image generation (cloud provider)",
    "拆分（批次 → 单项只读节点）": "Split (batch → per-item read-only nodes)",
    "合并（多节点 → 批次）": "Merge (multiple nodes → batch)",
    "保存（按输入自判文本 / 图像 / 音频 / 视频）":
      "Save (auto-detect text / image / audio / video from input)",
    "Minimax H3（视频生成 · 文本 / 图像 / 音频 / 视频）":
      "Minimax H3 (video · text / image / audio / video)",
    "智能任务（读文件 / 联网 / 执行命令）":
      "Agent task (read files / network / run commands)",
    "网络 · 发送（把通道文本推送到远端）":
      "Network · Send (push channel text to a remote)",
    "待保存…": "Unsaved…",
    "导出画布": "Export canvas",
    "导出会话": "Export session",
    "导入画布": "Import canvas",
    "调用失败": "Call failed",
    "动画节点": "Anim Node",
    "服务商 ": "Providers ",
    "服务商：": "Provider: ",
    "复制请求": "Copy request",
    "复制失败": "Copy failed",
    "复制文本": "Copy text",
    "复制摘要": "Copy summary",
    "工具调用": "Tool calls",
    "工具节点": "Tool Node",
    "画布 ": "Canvas ",
    "画布：": "Canvas: ",
    "工作目录": "Working directory",
    "后台任务": "Background task",
    "缓存命中": "Cache hit",
    /* ── 会话统计 · 费用与余额（app-cost.js / app-agent.js / app.js） ── */
    "费用": "Cost",
    "本次费用": "This run's cost",
    "账户余额": "Account balance",
    "余额": "Balance",
    "DeepSeek 余额": "DeepSeek balance",
    "余额刷新": "Refresh balance",
    "刷新余额": "Refresh balance",
    "刷新中": "Refreshing",
    "余额查询失败": "Balance query failed",
    /* ── 鲸圆币（MTNode 自己的计量单位，renderer/app-whalecoin.js）──
       只用于账户钱包与 MTNode 中转服务：1 币 = ¥0.02（¥1 = 50 币）。
       官方 DeepSeek 余额 / 官方路由的费用估算仍是 ¥，那几个键不要跟着改。
       **本轮界面口径**：中文界面把「币」字换成鲸圆币图标（单位由图标承担），
       英文界面仍写 "W coins"（纯图标在英文排版里读不出单位）。 */
    "鲸圆币": "W coins",
    "币": "W coins",
    "累计被打赏": "Total tipped",
    "余额不足，去充值": "Not enough W coins — top up",
    "鲸圆币 · 1 币 = ¥0.02（¥1 = 50 币）": "W coins · 1 W coin = ¥0.02 (¥1 = 50 W coins)",
    "<1 币": "<1 W coin",
    "未知单价": "Unknown price",
    "赠送": "Granted",
    "充值": "Topped up",
    "更新于": "Updated",
    "未查询": "Not queried",
    /* ── 会话统计 · 用户曾问「为什么显示比实际账单高」──
       该问题已解决（2026-11）：会话底部「合计计费」旁的「？」口径说明入口、
       它的弹窗与整批说明词条（费用为什么高于实际消费 / 折扣与赠送未计入 /
       flash 价兜底 / 窗口口径不同 / 对账口径 / 中转按币与中转峰谷两条 / 口径脚注）
       一并移除，这里不再登记那批翻译；计价相关的其它词条（图像按张、中转计费、
       峰谷提示）仍在下文使用，保留。 */
    /* 中转按币：MTNode 中转站仍以元记账，界面按币显示（1 币 = ¥0.02，价目取服务端快照，
       缺席退回客户端内置表；金额精度 8 位小数 = 1e-8 元） */
    /* 中转图像按张计费（与 token 无关，每次调用即计费）。「图像」这个键上文已有同值条目，
       这里不重复登记（同键两写会被后写的覆盖，test/smoke-filepeek.js 会挑出来）。 */
    "图像张数": "Images",
    " 张": " img",
    " 张图": " img",
    "中转计费：高峰时段单价 × 高峰倍率（价目取中转站随快照下发的那份，缺席退回客户端内置表）":
      "Relay billing: during peak hours the rate is multiplied by the peak multiplier (prices come from what the relay sends with the snapshot, falling back to the client's built-in table).",
    "中转计费：当前为空闲时段，按价目原价（无高峰倍率）":
      "Relay billing: off-peak right now, so the list rate applies (no peak multiplier).",
    /* ── 会话统计 · 第三方服务商（opencode 等）转售的 DeepSeek ──
       用户口径：也按正常计费，但要标注是按 API 价格计费（钱实际付给第三方，
       单价 / 套餐与官方不一定相同，这一笔只是按 DeepSeek 官方 API 价目折算）。 */
    "（API 价）": "(API price)",
    "按 API 价格计费：第三方服务商的 DeepSeek 模型按其官方 API 价目折算，实际单价可能不同":
      "Billed at API price: a third-party provider's DeepSeek model is converted with DeepSeek's official API price list; the provider's actual rate may differ.",
    /* ── 会话统计 · 逐模型性能下钻（app-agent.js / app.js） ── */
    "模型性能": "Model performance",
    "首 Token 延迟 (TTFT)": "Time to first token (TTFT)",
    "TTFT 样本数": "TTFT samples",
    "输出吞吐": "Output throughput",
    "出": "Out",
    "每输出 Token 耗时 (TPOT)": "Time per output token (TPOT)",
    "端到端延迟": "End-to-end latency",
    "端到端延迟 · 单次均值": "End-to-end latency · average per call",
    "端到端延迟 · 累计": "End-to-end latency · total",
    "端到端": "End-to-end",
    "单次均值": "Average per call",
    "预处理吞吐 (Prefill)": "Prefill throughput (Prefill)",
    "调用次数": "Calls",
    "样本数": "Samples",
    "推算值": "Estimated",
    "(推算)": "(estimated)",
    "点击查看性能指标": "Click to view performance metrics",
    "点击查看性能": "Click to view performance",
    /* ── 会话统计 · 按会话轮次的细分统计（app-agent.js） ── */
    "按轮次": "By session round",
    "轮次": "Round",
    "首轮": "First round",
    "合计": "Total",
    "按模型": "By model",
    "未命名轮次": "Untitled round",
    "计划任务": "Plan task",
    "时刻": "Time",
    "序号": "No.",
    "轮 / 步": "Rounds / steps",
    "性能": "Performance",
    "该轮性能": "This round's performance",
    "点击查看该轮性能": "Click to view this round's performance",
    /* 逐轮下钻弹窗（app-agent.js 的 openRoundPerfDialog）；「标题」表里已有 → 直接复用，
       这里不重复登记（撞键会被 smoke-filepeek 判红） */
    "轮次性能": "Round performance",
    "该轮按模型": "This round by model",
    "LLM 用时": "LLM time",
    "墙钟用时": "Wall-clock time",
    /* 峰谷可见性（用户口径 · app-agent.js 的 tokPeakMark / tokPeakHoverText / tokPeakTip / tokPriceBrief）：
       「峰 / 谷」两个字的文字标记已下线，改成给左侧模型名 / 轮次标题**整段文字**上色 ——
       谷（折扣）绿、峰（全价）橙红，悬停给出峰谷口径 + 该档单价（元/百万 token）。
       下面「峰谷 / 谷」两条词条保留：纯文本报告与旧断言仍按这两个字取词。 */
    "峰谷": "peak/off-peak",
    "谷": "off-peak",
    "该行含高峰（全价）与空闲（谷时半价）两个时段的用量：已按各轮各自的记账时刻分别计价":
      "This row mixes peak (full price) and off-peak (half price) usage: each round is priced by its own accounting time.",
    "该行按空闲时段计价（谷时半价）":
      "This row is priced at the off-peak rate (half price).",
    "高峰时段全价（空闲时段半价）":
      "Peak hours are full price (off-peak hours are half price).",
    /* 悬停里的「价位简要」：这一行的模型在当前这一档的单价（元 / 百万 token） */
    "价目：缓存命中 ": "Rate: cache hit ",
    " · 未命中 ": " · miss ",
    " · 输出 ": " · output ",
    " 元/百万 token": " CNY / M tokens",
    "（高峰 × 高峰倍率）": " (peak × peak multiplier)",
    "（空闲价，无高峰倍率）": " (off-peak rate, no peak multiplier)",
    "（谷时折扣价）": " (off-peak discounted rate)",
    "（估算单价）": " (estimated rate)",
    "口径：本轮的 token 与用时按该轮自身的记账时刻（endedAt）计价 —— 峰谷折扣因此逐轮生效，明细逐行相加 = 合计。性能指标里「实测」= 网关逐次采样的累计值直接得出，「(推算)」= 缺纯生成时间 / Prefill 计数时用 LLM 用时、计费输入近似，「—」= 无样本。":
      "How to read: this round's tokens and time are priced at the round's own accounting time (endedAt), so the peak/off-peak discount applies round by round and the detail rows add up to the total. For performance metrics, measured = derived directly from the cumulative per-call samples the gateway collects; (estimated) = approximated from LLM time / billed input when pure generation time or Prefill counts are missing; — = no samples.",
    "点击展开按轮次统计": "Click to expand round-by-round stats",
    "点击收起按轮次统计": "Click to collapse round-by-round stats",
    "口径：轮次 = 一次运行的入账（标题优先取计划任务标题，否则取用户输入前 24 字）；实测＝网关逐次采样的累计值直接得出；推算＝缺纯生成时间 / Prefill 计数时用 LLM 用时、计费输入近似（标「(推算)」）；—＝无样本（老台账或该轮未采到首 Token 延迟）。":
      "How to read: a round = one run's accounting entry (title prefers the plan task title, otherwise the first 24 characters of the user input); measured = derived directly from the cumulative per-call samples the gateway collects; estimated = approximated from LLM time / billed input when pure generation time or Prefill counts are missing (marked \"(estimated)\"); — = no samples (old ledger, or no TTFT captured for this round).",
    "历史会话": "Session history",
    "连线操作": "Wire actions",
    "另存为…": "Save as…",
    "没有改动": "No changes",
    "模型服务": "Model services",
    "提供商配置": "Providers",
    "服务商配置": "Provider settings",
    "点击配置该服务商": "Click to configure this provider",
    "暂无服务商，点右上「＋ 添加服务商」新建":
      "No providers yet — use \"+ Add provider\" at the top right",
    "模型列表": "Model list",
    "默认目录": "Default directory",
    "切割列数": "Grid columns",
    "切割行数": "Grid rows",
    "请求超时": "Request timed out",
    "确认使用": "Use this",
    "色键颜色": "Chroma-key color",
    "上下文 ": "Context ",
    "尚未保存": "Not saved yet",
    "生成速度": "Generation speed",
    "手动配置": "Manual setup",
    "输出图像": "Output image",
    "输入节点": "Input Node",
    "输入图像": "Input image",
    "图像操作": "Image actions",
    "未知错误": "Unknown error",
    "文本处理": "Text processing",
    "文本文件": "Text files",
    "无匹配项": "No matches",
    "选择图像": "Choose image",
    "选择文件": "Choose file",
    "移除该源": "Remove this source",
    "已安装 ": "Installed ",
    "已保存 ": "Saved ",
    "已保存：": "Saved: ",
    "已处理 ": "Processed ",
    "已导入 ": "Imported ",
    "已启用 ": "Enabled ",
    "已添加 ": "Added ",
    "已停用 ": "Disabled ",
    "已卸载 ": "Uninstalled ",
    "已移除 ": "Removed ",
    "已载入 ": "Loaded ",
    "允许一次": "Allow once",
    "本会话后续都放行": "Allow for the rest of this session",
    "本会话后续同类沙箱放行已记住：": "Remembered for this session: ",
    "沙箱拒绝了这次访问，请确认是否放行。目标权限：": "The sandbox denied this access. Allow it? Requested permission: ",
    "「允许一次」仅这次的调用有效；「本会话后续都放行」记住后，本会话里同类沙箱放行不再询问；「拒绝」则阻止本次调用。":
      "\"Allow once\" applies to this call only; \"Allow for the rest of this session\" remembers the choice so the same kind of sandbox access is not asked again in this session; \"Deny\" blocks this call.",
    "暂无会话": "No sessions yet",
    "暂无节点": "No nodes yet",
    "暂无条目": "No entries yet",
    "展开分类": "Expand category",
    "收起分类": "Collapse category",
    "折叠分类": "Collapse category",
    "智能节点": "Agent Node",
    "智能任务": "Agent task",
    "主题色：": "Theme: ",
    "终末地": "Endfield",
    "亮色": "Light",
    "新拟真 · 暗色": "New Skeuomorphism · Dark",
    "新拟真 · 亮色": "New Skeuomorphism · Light",
    "新拟真风格": "New Skeuomorphism",
    "工业 HUD 风格": "Industrial HUD",
    "子代理 ": "Sub-agent ",
    "自定义源": "Custom source",
    "MTNode 官方": "MTNode official",
    "MTNode 官方源": "MTNode official source",
    "目录": "Catalog",
    " · 分支": " · Fork",
    " 个节点）": " nodes)",
    " 个模型）": " models)",
    " 轮 · ": " turns · ",
    " 项 · ": " items · ",
    " 帧 · ": " frames · ",
    "（请选择）": "(Select)",
    "（未命名）": "(Untitled)",
    "（无输出）": "(No output)",
    "（无图像）": "(No image)",
    "（图像输入）": "(Image input)",
    "（已停用）": "(Disabled)",
    "（已终止）": "(Stopped)",
    "用户主动关闭会话": "Session closed by you",
    "展开原始报文（运行时的退出码与 stderr 尾部，排查用）":
      "Show the raw report (runtime exit code and stderr tail, for troubleshooting)",
    "已手动终止": "Stopped manually",
    "运行长时间无响应，已自动终止": "Run timed out (no response), auto-stopped",
    "交互等待超时，已自动终止": "Interaction wait timed out, auto-stopped",
    "本轮出错，": "Error this round — auto-retry in ",
    " 秒后从中断处继续（第 ": " s, continuing from where it stopped (attempt ",
    " 秒后整轮重发（第 ": " s, resending the whole round (attempt ",
    " 次）· 不跳到下一个任务 · ": ") · not skipping to the next task · ",
    " 次）· 已写内容不重烧 · ": ") · already-written content is not re-burned · ",
    " 次）· 运行配置已变化，无法从中断处续跑 · ":
      ") · run config changed, cannot resume from the break · ",
    "[图像] ": "[Image] ",
    "＋ 添加源": "+ Add source",
    "◉ 处理中": "◉ Processing",
    "思考中": "Thinking",
    "✓ 批量 ": "✓ Batch ",
    "🐋 智能": "🐋 Agent",
    "操作失败：": "Operation failed: ",
    "处理失败：": "Process failed: ",
    "从文件导入": "Import from file",
    "打开画布": "Open canvas",
    "打开失败：": "Open failed: ",
    "导出失败:": "Export failed:",
    "导出失败：": "Export failed: ",
    "导出为文件": "Export as file",
    "导入失败：": "Import failed: ",
    "等待结果…": "Waiting for result…",
    "对话失败：": "Chat failed: ",
    "服务商名称": "Provider name",
    "复制失败：": "Copy failed: ",
    "画布名称": "Canvas name",
    "画布说明": "Canvas notes",
    "轨迹 · ": "Trace · ",
    "后台任务 ": "Background task ",
    "缓存命中 ": "Cache hit ",
    "回答失败：": "Reply failed: ",
    "剪贴板为空": "Clipboard is empty",
    "节点不存在": "Node not found",
    "没有匹配「": "No nodes matching \"",
    "默认画布": "Default canvas",
    "快速开始": "Quick Start",
    "请求已中止": "Request aborted",
    "删除该条目": "Delete this entry",
    "删除会话「": "Delete session \"",
    "上文已压缩": "Context compacted",
    "压缩": "Compact",
    "压缩上下文": "Compact context",
    /* 手动压缩（本次开发需求）：输入区那两枚 chip、确认卡、折叠行与摘要浮层的词条 */
    "压缩中…": "Compacting…",
    "查看压缩摘要": "View compact summary",
    "压缩摘要": "Compact summary",
    "已压缩的历史 · {n} 条": "Compacted history · {n} messages",
    "这段历史已被收进摘要：不再进模型上下文；点开可按原样回看（会话本身与这些记录都留着）":
      "This part is already folded into the summary: it no longer goes to the model context; click to read the original messages (the session and these records are all kept)",
    "确定压缩当前会话的上文？": "Compact the context of this session?",
    "压掉 {n} 条消息 · 原文约 {c} 字": "{n} messages compacted · about {c} characters of source text",
    "这次压缩带走的工具调用 · {n} 次": "Tool calls taken by this compaction · {n}",
    "按折组从被折消息里实时取，只读，不另存副本":
      "Read live from the folded messages of this group (read-only, no stored copy)",
    "压缩上下文：把较早的对话收成一段摘要（会话保留，原文折起来仍可回看）":
      "Compact context: fold the earlier conversation into one summary (the session is kept and the original text stays readable when expanded)",
    "查看压缩摘要：看最近一次压缩产出的摘要全文":
      "View compact summary: read the full summary produced by the most recent compaction",
    "还没有压缩记录：先点「压缩上下文」": "No compaction yet — click \"Compact context\" first",
    "复制这份摘要到剪贴板": "Copy this summary to the clipboard",
    "当前会话没有可压缩的消息": "No messages to compact in this session",
    "没有可压缩的内容：先在这个会话里聊几句":
      "Nothing to compact yet — chat a little in this session first",
    /* 自动压缩（任务 3/8）：轨迹 / 时间线上那条 k:'compact' 段与它的浮层 */
    "自动压缩": "Auto compaction",
    "自动压缩失败": "Auto compaction failed",
    "上下文已自动压缩": "Context auto-compacted",
    "上下文已自动压缩 · {n} 条": "Context auto-compacted · {n} messages",
    "上下文已自动压缩 · {n} 条 · 原约 {t} tok":
      "Context auto-compacted · {n} messages · about {t} tok originally",
    "{n} 条消息": "{n} messages",
    "原约 {t} tok": "about {t} tok originally",
    "压掉 {n} 条消息": "{n} messages compacted",
    "原文约 {t} tok": "about {t} tok of source text",
    "点开查看这次压缩的摘要与被带走的工具调用":
      "Open the summary of this compaction and the tool calls it took",
    "这次自动压缩没有完成：上面是运行时给出的错误（不进 token 统计）":
      "This auto compaction did not finish: the error above comes from the runtime (not counted in token stats)",
    "这次压缩没有返回摘要正文": "This compaction returned no summary text",
    "按这次压缩关联到的工具调用，只读":
      "Tool calls associated with this compaction (read-only)",
    /* 压缩浮层与折叠行（任务 4/8）：这次压缩自己消耗的 token、工具调用清单与其展开项 */
    "压缩消耗 输入 {i} / 输出 {o} tok": "Compaction cost — input {i} / output {o} tok",
    "工具调用 {n} 次": "{n} tool calls",
    "点开看这次调用的入参 / 结果（各最多 2000 字）":
      "Open this call's input / result (up to 2000 characters each)",
    "入参：": "Input: ",
    "结果：": "Result: ",
    "（无结果）": "(no result)",
    "（未记名）": "(unnamed)",
    /* 压缩用量的短标签与被截断标记（任务 8/8）：词条成对出现，中文回显键本身。
       截断标记同时用在压缩输入的工具行与浮层工具清单上（app-assist.js 的
       agentCompactClip → AGENT_COMPACT_CLIP_MARK），所以「已截断」两档都留着。 */
    "压缩消耗": "Compaction cost",
    "已截断": "truncated",
    "…（已截断）": "… (truncated)",
    "运行中不可压缩：请等待当前会话结束": "Cannot compact while running — wait for the current run to end",
    "会话视图不使用画布边栏：请在「画布」视图中查看节点列表":
      "The session view has no canvas sidebar — switch to the Canvas view to browse nodes",
    "上下文窗口": "Context window",
    "审批失败：": "Approval failed: ",
    "输入端子 ": "Input port ",
    /* 端子数不固定节点的读图规则（app-nodes.js snapshotDynamicPortRule）：只给 ports 会让
       模型误判「没有图像参考端子」，故随标准档快照补一条「端子怎么长」的说明 */
    "输入端子随连线增量：端口 0 = 提示词 / 内容入口，每多连一条数据线多出一个数据槽；末位另有一颗**专用控制端子**（控制线只连它，数据线永不占它，可接多条 · 任一到达即触发一次）。":
      "Input ports grow with wires: port 0 = prompt / content inlet, each extra data wire adds one data slot; the last port is a **dedicated control input** (control wires go there only, data wires never take it, several are allowed · any one arrival triggers a single run).",
    "端口 0 = 提示词 / 文本入口 · 端口 1+ = 数据槽（连一条多一个 · 文本 / 图像引用都收）· 末位 = 控制输入（现在是端口 {n}）":
      "Port 0 = prompt / text inlet · ports 1+ = data slots (one per wire · text and image references both accepted) · last port = control input (currently port {n})",
    "端口 0 = 内容 · 末位 = 控制输出": "Port 0 = content · last port = control output",
    "ports 只列当前真实存在的端子；要接参考图直接连端口 1+ 即可，不必先试连一次看 warnings。控制线（▶ control / 上游控制输出）连这颗末位控制端子即可，不传 toIndex 时也会自动落到它。":
      "ports lists only the ports that currently exist; to wire a reference image just connect port 1+ — no need to make a trial wire and read the warnings. A control wire (▶ control / an upstream control output) goes to that last control port; omitting toIndex lands it there automatically.",
    "添加服务商": "Add provider",
    "粘贴导入（一键解析）": "Paste import (auto-parse)",
    "读取剪贴板": "Read clipboard",
    "从系统剪贴板读取文字并解析": "Read text from the system clipboard and parse it",
    "解析并填入": "Parse & fill",
    "按行解析并填入下方表单，可再核对修改": "Parse line by line into the form below; review before adding",
    "把服务商配置文字粘贴到下方（支持「字段名: 值」逐行、JSON，或按 名称/接口地址/API Key/模型 顺序逐行），点「解析并填入」自动识别。":
      "Paste the provider config text below (supports \"field: value\" lines, JSON, or plain lines in the order name / base URL / API Key / models), then click \"Parse & fill\".",
    "粘贴内容为空": "Pasted content is empty",
    "JSON 解析失败：请确认内容为有效的 JSON 配置": "JSON parse failed: make sure the content is valid JSON",
    "未能识别配置：请使用「字段名: 值」逐行、JSON 或「名称/接口地址/API Key/模型」顺序粘贴":
      "Could not recognize the config: paste it as \"field: value\" lines, JSON, or plain lines in the order name / base URL / API Key / models",
    "剪贴板为空：请先复制配置文字再点此按钮": "Clipboard is empty: copy the config text first, then click this button",
    "名称 ": "Name ",
    "接口 ": "Base URL ",
    "API Key 已填入": "API Key filled",
    "已解析并填入（请核对后点「添加」）：": "Parsed and filled (review, then click Add): ",
    "请先粘贴配置文字并点「解析并填入」": "Paste the config text first, then click \"Parse & fill\"",
    "添加失败：": "Add failed: ",
    "添加在线源": "Add online source",
    "未命名节点": "Untitled node",
    "未知命令:": "Unknown command:",
    "文件不存在": "File not found",
    "无匹配插件": "No matching plugins",
    "线上目录 ": "Online catalog ",
    "卸载插件 ": "Uninstall plugin ",
    "卸载失败：": "Uninstall failed: ",
    "新建画布": "New canvas",
    "选择文件夹": "Choose folder",
    "渲染错误：": "Render error: ",
    "压缩失败：": "Compact failed: ",
    "移除插件 ": "Remove plugin ",
    "移除技能 ": "Remove skill ",
    "移除失败：": "Remove failed: ",
    "已创建组：": "Created group: ",
    "已复制请求": "Request copied",
    "已复制摘要": "Summary copied",
    "已手动停止": "Stopped manually",
    /* 「强行进入下一状态」认「被停止 / 中断按下来」的环节要用它（app-longtask.js ltForcedNode）：
       用户中途切过界面语言时，st.err 里那份文案是当时语言的，所以两种都要有词条。 */
    "已中断（应用重启或任务停止）": "Interrupted (app restarted or task stopped)",
    "已新建会话": "New session created",
    "引擎未连接": "Engine not connected",
    "预览失败：": "Preview failed: ",
    "\n工作目录：": "\nWorking directory: ",
    "\n批量模式：": "\nBatch mode: ",
    "\n输入节点：": "\nInput nodes: ",
    " · 尝试 ": " · Attempt ",
    " · 批量 ": " · Batch ",
    " 次工具调用": " tool calls",
    " 个服务商）": " providers)",
    " 节点 · ": " nodes · ",
    "（读取中…）": "(Reading…)",
    "（无批次项）": "(No batch items)",
    "【参考图像：": "[Reference image: ",
    "＋ 安装插件": "+ Install plugin",
    "＋ 创建技能": "+ Create skill",
    "＋ 添加条目": "+ Add entry",
    "＋ 添加图像": "+ Add image",
    "＋ 图像节点": "+ Image Node",
    "＋ 文本节点": "+ Text Node",
    "✓ 已合并 ": "✓ Merged ",
    "✓ 已连入 ": "✓ Wired in ",
    "✕ 删除连线": "✕ Delete wire",
    "⤓ 保存图像": "⤓ Save image",
    "插件已安装：": "Plugin installed: ",
    "打开存档位置": "Open archive folder",
    "打开使用说明": "Open user guide",
    "非法 URL": "Invalid URL",
    "复制到剪贴板": "Copy to clipboard",
    "复制输出文本": "Copy output text",
    "更改画布名称": "Rename canvas",
    "工具调用轨迹": "Tool-call trace",
    "画布不存在": "Canvas not found",
    "画布名称…": "Canvas name…",
    "画布已导出（": "Canvas exported (",
    "画布已导入：": "Canvas imported: ",
    "会话已删除：": "Session deleted: ",
    "会话已从列表删除，但没能从磁盘删干净（重启后可能又出现），已排队重试":
      "Session removed from the list, but it could not be removed from disk (it may come back after a restart). A retry is queued.",
    "结果（出错）": "Result (error)",
    "聚合(单次)": "Aggregate (once)",
    "开始对话吧…": "Start chatting…",
    "请先选中节点": "Select a node first",
    "删除该服务商": "Delete this provider",
    "设置已保存（": "Settings saved (",
    "输入批次共 ": "Input batch: ",
    "输入图像就绪": "Input image ready",
    "思考中 · ": "Thinking · ",
    "天青 Sky": "Sky",
    "图像生成完成": "Image generation complete",
    "拖拽调整尺寸": "Drag to resize",
    "网络请求失败": "Network request failed",
    "未处理异常：": "Unhandled exception: ",
    "未命名画布": "Untitled canvas",
    "未配置服务商": "No provider configured",
    "无法读取文件": "Cannot read file",
    "下载图像超时": "Image download timed out",
    "选择保存位置": "Choose save location",
    "选择拆出的项": "Choose items to split",
    "选择工作目录": "Choose working directory",
    "选择完成音效": "Choose completion sound",
    "移除在线源「": "Remove online source \"",
    "已归档 · ": "Archived · ",
    " 天前": " d ago",
    " 周前": " wk ago",
    " 个月前": " mo ago",
    " 年前": " yr ago",
    "最后对话：": "Last message: ",
    "\n所属画布: ": "\nOwning canvas: ",
    /* 会话侧栏行内元信息「▣ 所属画布」与两处悬浮说明（app-assist.js）：
       用户切去别的画布干活时，一眼看出这条会话改的是哪张图 */
    "所属画布：": "Owning canvas: ",
    "会话只读写它所属的这张画布；你切到别的画布干活不会串图":
      "This session only reads and writes the canvas it belongs to; switching to another canvas will not mix them up",
    "（已删除）": " (deleted)",
    "拖拽调整会话列表宽度": "Drag to resize the session list",
    "拖动分界线调整会话列表宽度（整条边界都可拖，双击复位）": "Drag the divider to resize the session list (the whole border is draggable · double-click to reset)",
    "尚无对话": "No messages yet",
    "已添加节点：": "Added node: ",
    /* 画布底部建造面板（renderer/app-canvas-dock.js） */
    "收纳建造面板": "Collapse build panel",
    "展开建造面板": "Expand build panel",
    "建造": "Build",
    "画布底部「建造面板」": "Bottom build panel",
    "当前没有可创建的节点": "No nodes can be created here",
    "左键放置 · 右键 / Esc 取消": "Left-click to place · Right-click / Esc to cancel",
    "已移除技能 ": "Removed skill ",
    "暂无思考内容": "No thinking content",
    "找不到节点：": "Node not found: ",
    "智能任务摘要": "Agent task summary",
    "GIF 图像": "GIF image",
    "LLM 用时": "LLM time",
    "PNG 图像": "PNG image",
    "\n\n【内容】\n": "\n\n[Content]\n",
    "\n工作目录: ": "\nWorking directory: ",
    " 帧动画 · ": " frame anim · ",
    "（无输出内容）": "(No output content)",
    "（无连入）": "(No wired-in sources)",
    "（空）": "(empty)",
    "点击空白处查看全部连入内容": "Click empty area to view all wired-in content",
    "全局参考 · ": "Global refs · ",
    "复制全部连入文本": "Copy all wired-in text",
    "复制当前连入文本": "Copy this source's text",
    "点击芯片查看内容": "Click a chip to view its content",
    "定位": "Locate",
    "【背景信息】\n": "[Background]\n",
    "**用户**：": "**User**: ",
    "＋ 添加服务器": "+ Add server",
    "＋ 添加服务商": "+ Add provider",
    "🌐 在线浏览": "🌐 Browse online",
    "不能连接成回路": "Cannot create a loop",
    "当前权限预设:": "Current permission preset:",
    "导入 YAML": "Import YAML",
    "多次尝试 · ": "Multi-attempt · ",
    "多次尝试完成：": "Multi-attempt complete: ",
    "服务商已添加：": "Provider added: ",
    "该节点暂无输出": "This node has no output yet",
    "画布已重命名：": "Canvas renamed: ",
    "会话已重命名:": "Session renamed:",
    "结果（进行中）": "Result (in progress)",
    "框选模式已关闭": "Marquee mode off",
    "轮数 / 步数": "Turns / Steps",
    "玫瑰 Rose": "Rose",
    "批量处理完成：": "Batch processing complete: ",
    "切换到画布：": "Switched to canvas: ",
    "青柠 Lime": "Lime",
    "请先选择服务商": "Select a provider first",
    "筛选节点标题…": "Filter node titles…",
    "删除当前画布": "Delete current canvas",
    "输出浏览 · ": "Output · ",
    "思考过程 · ": "Thinking · ",
    "思考内容 · ": "Thoughts · ",
    "思考强度 → ": "Thinking effort → ",
    "未知画布操作：": "Unknown canvas action: ",
    "未知节点类型：": "Unknown node type: ",
    "文本生成完成（": "Text generation complete (",
    "先填写任务描述": "Enter a task description first",
    "响应无图像数据": "Response has no image data",
    "响应无文本内容": "Response has no text",
    "已创建新画布": "New canvas created",
    "已打开画布：": "Opened canvas: ",
    "已分支新会话：": "Forked new session: ",
    "载入更早的 ": "Load earlier ",
    " 轮对话（共 ": " rounds (of ",
    " 轮）": " rounds)",
    "在列表最前端载入更早的对话": "Load earlier messages at the top of the list",
    "显示更早内容（已折叠 {n} 条）": "Show earlier content ({n} collapsed)",
    "每个会话最多同时渲染 200 条，点击展开更早的 200 条":
      "Each session renders at most 200 entries at a time; click to unfold 200 earlier ones",
    "已复制到剪贴板": "Copied to clipboard",
    "已复制思考内容": "Thinking content copied",
    "已恢复单次尝试": "Restored single attempt",
    "已切换到尝试 ": "Switched to attempt ",
    "已删除组（含 ": "Deleted group (incl. ",
    "已添加在线源：": "Added online source: ",
    "在浏览器中打开": "Open in browser",
    "粘贴 YAML": "Paste YAML",
    "这两节点已连接": "These two nodes are already connected",
    "不能连接同一节点": "Cannot connect a node to itself",
    "跨级汇入失败：": "Cross-level feed-in failed: ",
    "跨级桥接失败：": "Cross-level bridge failed: ",
    "节点层连接失败：": "Node-layer link failed: ",
    "跨节点层连接 ": "Cross-node-layer connect ",
    " 对节点": " node pair(s)",
    "正在压缩上文…": "Compacting context…",
    "只读 · 拆分": "Read-only · Split",
    "智能会话失败：": "Agent session failed: ",
    "智能任务完成（": "Agent task complete (",
    "智能运行无输出": "Agent run produced no output",
    "智能助手失败：": "Agent assistant failed: ",
    "JPEG 图像": "JPEG image",
    "KB），未导入": "KB), not imported",
    "MCP 服务器": "MCP servers",
    "WebP 图像": "WebP image",
    "\n\n任务内容：\n": "\n\nTask:\n",
    " · 工具调用 ": " · Tool calls ",
    "（读取目录中…）": "(Reading catalog…)",
    "（图像尚未生成）": "(Image not generated yet)",
    "（未选择服务商）": "(No provider selected)",
    "【对话记录】\n\n": "[Chat log]\n\n",
    "尝试次数未变化（": "Attempt count unchanged (",
    "打开画布（共 ": "Open canvas (",
    "当前选择的模型「": "The selected model \"",
    "点击就地编辑标题": "Click to edit title in place",
    "非法画布 id": "Invalid canvas id",
    "该节点不接受输入": "This node does not accept input",
    "全局节点仅接受文本或图像来源": "Global node accepts only text or image sources",
    "更改当前画布名称": "Rename current canvas",
    "琥珀 Amber": "Amber",
    "画布居中定位到：": "Canvas centered on: ",
    "技能列表不可用（": "Skill list unavailable (",
    "将选中的 <b>": "Group the selected <b>",
    "没有可撤销的操作": "Nothing to undo",
    "没有可重做的操作": "Nothing to redo",
    "模型（逗号分隔）": "Models (comma-separated)",
    "批量模式已开启（": "Batch mode on (",
    "请填写服务商名称": "Enter a provider name",
    "如「团队插件源」": "e.g. \"Team plugin source\"",
    "输出 token": "Output token",
    "输入 token": "Input token",
    "思考强度：当前「": "Thinking effort: currently \"",
    "推理 token": "Reasoning token",
    "拖拽调整上下高度": "Drag to adjust height",
    "未知服务商类型：": "Unknown provider type: ",
    "无法读取输入图像": "Cannot read input image",
    "选择图像保存位置": "Choose image save location",
    "已保存图像 → ": "Saved image → ",
    "已从剪贴板写入 ": "Wrote from clipboard ",
    "已导入文件内容（": "Imported file content (",
    "已连接图像输入：": "Connected image input: ",
    "已切断输出端子 ": "Disconnected output port ",
    "已切断输入端子 ": "Disconnected input port ",
    "已切断输出端子 {n} 条连线（Ctrl+Z 可撤销）":
      "Disconnected {n} wire(s) from this output port (Ctrl+Z to undo)",
    "已切断输入端子 {n} 条连线（Ctrl+Z 可撤销）":
      "Disconnected {n} wire(s) from this input port (Ctrl+Z to undo)",
    "已移除内侧输入端子连线 {n} 条（Ctrl+Z 可撤销）":
      "Removed {n} wire(s) from this inner input port (Ctrl+Z to undo)",
    "已移除内侧输出端子连线 {n} 条（Ctrl+Z 可撤销）":
      "Removed {n} wire(s) from this inner output port (Ctrl+Z to undo)",
    "该内侧输入端子没有连线": "This inner input port has no wire",
    "该内侧输出端子没有连线": "This inner output port has no wire",
    "在此输入文本内容": "Enter text here",
    "帧动画生成失败：": "Frame animation failed: ",
    "帧动画生成完成（": "Frame animation complete (",
    "智能能力启动失败": "Agent engine failed to start",
    "智能任务执行中…": "Agent task running…",
    "AI · 运行中": "AI · Running",
    "GIF 编码失败": "GIF encode failed",
    "pi-ai 目录": "pi-ai catalog",
    "\n\n用户(最新)：": "\n\nUser (latest): ",
    " 个图像文件 → ": " image files → ",
    " 条）· 点击关闭": " items) · Click to close",
    " 张图像到批量节点": " images to batch node",
    "？引擎将自动重启。": "? The engine will restart automatically.",
    "（等待批次输入…）": "(Waiting for batch input…)",
    "（等待图像输入…）": "(Waiting for image input…)",
    "（上文已压缩）\n\n": "(Context compacted)\n\n",
    "◉ 正在生成帧动画": "◉ Generating frame animation",
    "点击展开参数与结果": "Click to expand args and result",
    "读取线上目录中…（": "Reading online catalog… (",
    "对话节点发送行为：": "Chat node send behavior: ",
    "该节点没有输出端子": "This node has no output port",
    "该输出端子没有连线": "This output port has no wire",
    "该输入端子没有连线": "This input port has no wire",
    "该输入端子已被占用": "This input port is already taken",
    "只能把外部节点的连线接到节点层露在外面的输入端子上":
      "External wires can only land on the node layer's exposed input ports",
    "全屏进入态：请把线拖到画布左右边缘的端子上再松开":
      "Fullscreen node layer: drop the wire on the ports pinned to the left/right edge of the canvas",
    "节点层已展开：请把线拖到它左侧的内侧输入端子上再松开":
      "Node layer expanded: drop the wire on its inner input port on the left",
    "线头没落在端子上：请把线拖到目标节点的输入端子上再松开":
      "Wire end missed the ports: drop it on a target node's input port",
    "已替换端口 {p} 上的原有连线（{src}）：Ctrl+Z 可撤销":
      "Replaced the wire on port {p} (was {src}): Ctrl+Z to undo",
    "已替换 {n} 颗端口上的原有连线（端口 {ports}）：Ctrl+Z 可撤销":
      "Replaced wires on {n} ports (ports {ports}): Ctrl+Z to undo",
    "解散组（保留节点）": "Ungroup (keep nodes)",
    "没有可断开的连线：": "No wires to disconnect: ",
    "名称（显示为标签）": "Name (shown as label)",
    "输入变化时自动保存": "Auto-save on input change",
    "输入节点（仅输出）": "Input Node (output only)",
    "添加图像（可多选）": "Add images (multi-select)",
    "透明色键（Hex）": "Chroma key (Hex)",
    "图像已载入输入节点": "Image loaded into input node",
    "拖拽调整该条目高度": "Drag to adjust this entry's height",
    "未解析的 @引用：": "Unresolved @refs: ",
    "无法打开存档位置：": "Cannot open archive folder: ",
    "无法读取该文件路径": "Cannot read this file path",
    "线上目录暂不可用（": "Online catalog unavailable (",
    "已设置多次尝试 ×": "Multi-attempt set to ×",
    "樱花 Sakura": "Sakura",
    "只读 · 逐项审批": "Read-only · Approve each",
    "重复 alias：": "Duplicate alias: ",
    "最近一次智能运行：": "Last agent run: ",
    "MTNode 画布": "MTNode Canvas",
    "\n\n详细信息已写入：": "\n\nDetails written to: ",
    " · API 类型 ": " · API type ",
    " 项 → 输出为批次": " items → output as batch",
    " tok · 输出 ": " tok · output ",
    "（应用默认数据目录）": "(App default data directory)",
    "🔐 权限审批 · ": "🔐 Permission approval · ",
    "🧱 沙箱放行 · ": "🧱 Sandbox access · ",
    "标题（输出文件后缀）": "Title (output filename suffix)",
    "不支持的画布包版本：": "Unsupported canvas pack version: ",
    "撤销（Ctrl+Z）": "Undo (Ctrl+Z)",
    "当前没有打开的画布": "No canvas is open",
    "当前没有已加载的画布": "No canvas is loaded",
    "翡翠 Emerald": "Emerald",
    "复制输出中的全部文本": "Copy all text in output",
    "复制为 Base64": "Copy as Base64",
    "将删除画布 <b>": "This will delete canvas <b>",
    "没有可保存的文本输入": "No text input to save",
    "请填写名称与 URL": "Enter a name and URL",
    "深红 Crimson": "Crimson",
    "首 token 平均": "Avg first token",
    "图像输入需要视觉模型": "Image input requires a vision model",
    /* ── 模型形态识别（文本模型 / 图像生成模型，见 renderer/app-model-kind.js）── */
    "文本 + 图像（同一端点混合，按模型区分）":
      "Text + image (mixed on one endpoint, split by model)",
    "图像生成": "Image generation",
    "按模型纠正类型": "Fix type from models",
    "服务商类型与模型形态不符：按模型列表把类型改为对应的文本 / 图像类型，改完图像或文本节点即可选到这些模型":
      "Provider type does not match its models: set the type to the matching text/image type so image or text nodes can pick these models",
    "自动识别模型类型": "Auto-detect model type",
    "按模型 id 识别每个模型是文本模型还是图像生成模型，结果决定它在文本 / 图像节点与保存对话框里是否可选":
      "Detect whether each model is a text model or an image generator from its id; this decides where it can be picked in text/image nodes",
    "已识别 ": "Detected ",
    " 个模型 · 图像 ": " models · image ",
    " · 文本 ": " · text ",
    "徽标 = 模型类型（点一下可改）；同一端点混挂文本与图像模型时会自动区分":
      "Badge = model type (click to change); mixed text/image endpoints are told apart automatically",
    "点击切回自动识别": "Click to go back to auto-detect",
    "点击改为另一种（并记住）": "Click to switch to the other type (remembered)",
    "已手工指定为": "Manually set to ",
    "自动识别为": "Auto-detected as ",
    "图像模型": "image model",
    "图像生成模型": "image generation model",
    "文本模型": "text model",
    "原服务商没有": "The previous provider has no ",
    "，已切到可选的服务商；可在设置 · 模型服务里为它补模型或改模型类型。":
      "; switched to an available provider. Add models to it or change its model type under Settings · Model services.",
    "图像服务商": "image provider",
    "文本服务商": "text provider",
    "按模型自动识别为": "Auto-detected from models: ",
    "，类型已相应设置（可在列表里逐模型调整）":
      ", provider type set accordingly (adjust per model in the list)",
    "模型（图像生成）": "Model (image generation)",
    "模型（文本）": "Model (text)",
    "（形态不符）": "(type mismatch)",
    "服务商类型与模型不符，已按模型纠正为":
      "Provider type did not match its models; corrected to ",
    "服务商类型与所选模型不符，已按模型纠正为":
      "Provider type did not match the selected model; corrected to ",
    "（设置 · 模型服务里可核对）":
      " (verify under Settings · Model services)",
    "（文本 + 图像混挂，保存时自动拆成两条服务商）":
      "(text + image mixed; saved as two providers)",
    "（图像模型）": "(image models)",
    "（文本模型）": "(text models)",
    " 个模型": " models",
    "文件不存在或无法预览": "File not found or cannot preview",
    "选择图像（输入节点）": "Choose image (input node)",
    "已解散组（节点保留）": "Ungrouped (nodes kept)",
    "已自动执行上游节点：": "Auto-ran upstream nodes: ",
    "已自动执行下游节点：": "Auto-ran downstream nodes: ",
    "本节点已完成；失控保护已关闭自动级联，下游 ":
      "Node finished. Runaway guard is on, so nothing auto-ran next — ",
    " 个节点需手动 ▶（或用控制节点执行）":
      " downstream node(s) need a manual ▶ (or use a control node).",
    "下游已有内容": "Downstream already has output",
    "下游节点已有输出。继续执行将覆盖这些内容，也可以到此为止、不继续执行下游。":
      "Some downstream nodes already have output. Continue to overwrite them, or stop here and leave them unchanged.",
    "执行并覆盖": "Run and overwrite",
    "不继续执行": "Don't continue",
    "下游执行失败：": "Downstream run failed: ",
    "暂无 API Key": "No API Key",
    "智能助手已更新画布：": "Agent assistant updated the canvas: ",
    "最近一次运行的输入 ": "Last run input ",
    "MCP 列表不可用（": "MCP list unavailable (",
    /* ── MCP 服务端（renderer/app-plugins.js 的「服务端」页 + mcp-server.js）── */
    "MCP 服务端": "MCP server",
    "地址": "address",
    "令牌": "token",
    "stdio 配置": "stdio config",
    "MCP 服务端状态不可用（": "MCP server status unavailable (",
    /* ── 开发调试（mtnode_dev；面板在「扩展能力管理 → 调试」，执行体是根目录 dev-agent.js）── */
    "开发调试": "dev debugging",
    "开发调试（mtnode_dev）": "dev debugging (mtnode_dev)",
    "已开启": "on",
    "边界": "boundaries",
    "什么时候会生效": "when it takes effect",
    "开启开发调试": "Turn on dev debugging",
    "关闭开发调试": "Turn off dev debugging",
    "开发调试已开启（下一轮生效）": "Dev debugging is on (takes effect next run)",
    "开发调试已关闭": "Dev debugging is off",
    "让 Agent 自己起一只隔离的 MTNode 客户端（开发态），用 CDP 连它的渲染层：截图、读控制台与未捕获异常、看网络请求、点与输入、DOM 快照；改完代码再 reload（只动渲染层）或 restart（动了主进程）复验。":
      "Lets the agent start its own isolated MTNode client (dev build) and drive its renderer over CDP: screenshots, console and uncaught exceptions, network requests, clicking and typing, DOM snapshots; after a code change it reloads (renderer-only) or restarts (main process) and re-verifies.",
    "同时只允许一只调试实例；只接管它自己账本里登记过的那一只；默认数据目录（%APPDATA%\\pipeline-console）一律拒绝 —— 不会碰你正在用的这只实例。只连渲染层，主进程没有 --inspect，主进程改动只能靠 restart 生效。":
      "Only one debug instance at a time, and it only takes over the one recorded in its own ledger; the default data directory (%APPDATA%\\pipeline-console) is always refused, so the instance you are using is never touched. Renderer only: the main process has no --inspect, so main-process changes take effect through a restart.",
    "已开启：下一轮 Agent 运行就带 mtnode_dev（工具定义也会随之多发一点）":
      "On: the next agent run carries mtnode_dev (a bit more tool definition is sent)",
    "已关闭：Agent 手上没有这套工具（每步少发一整段工具定义）":
      "Off: the agent has none of these tools (one whole block of tool definition is saved per step)",
    "设置没保存成功：": "Settings were not saved: ",
    "开发调试：一个总开关 —— Agent 能不能自己起一只隔离的客户端、用 CDP 驱动它并复验修复。开关与边界在右侧面板。":
      "Dev debugging: a single switch for whether the agent may start its own isolated client, drive it over CDP and re-verify a fix. The switch and its boundaries are in the panel on the right.",
    "（这一页只有总开关 →）": "(this page is just the master switch ->)",
    /* ── Paseo 桥（手机端远程接管会话；面板在「服务端」页，桥与桥脚本见 paseo/）── */
    "Paseo 桥 · 远程接管会话（手机端）": "Paseo bridge · take over sessions from your phone",
    /* ── Paseo 手机接管（应用插件 kind paseo，id paseo-remote）：卡片 + 服务端页那一行入口 ── */
    "Paseo 手机接管": "Paseo phone handoff",
    "Paseo 手机接管 · 远程会话（手机端）": "Paseo phone handoff · remote sessions",
    "安装 Paseo 后端、配对二维码、provider 注册与「远程连接」总开关都已搬进插件控制台（顶栏「插件」→「Paseo 手机接管」）。这里只保留入口与排障信息。":
      "Installing the Paseo backend, the pairing QR code, provider registration and the remote-access master switch all live in the plugin console now (top bar \"Plugins\" -> \"Paseo phone handoff\"). This block keeps the entry point and troubleshooting facts only.",
    "打开「Paseo 手机接管」": "Open \"Paseo phone handoff\"",
    "当前版本没有这个插件": "This build has no such plugin",
    "未检测到 Paseo：打开控制台装后端": "No Paseo found: open the console to install the backend",
    "（插件自带）": " (bundled by the plugin)",
    "daemon 运行中": "daemon running",
    "daemon 没在跑": "daemon not running",
    "relay 已开": "relay on",
    "relay 未开": "relay off",
    "远程已开 · 接管 ": "remote on · taking over ",
    " 条": " session(s)",
    "远程未开": "remote off",
    "正在远程接管 ": "Remote takeover: ",
    " 条会话": " session(s)",
    "待机（手机没在接）": "Idle (no phone attached)",
    "Paseo 桥状态不可用（": "Paseo bridge status unavailable (",
    "手机上用 Paseo App 经它自带的 relay 扫码配对，之后就能看并接管 MTNode 的智能体会话：读消息与工具调用、发消息、中途插话、终止本轮，以及接管工具审批 / 画布确认 / 模型提问。只碰会话层，不动画布。":
      "Pair the Paseo app on your phone through its built-in relay, then you can watch and take over MTNode agent sessions: read messages and tool calls, send, steer mid-turn, stop a turn, and answer tool approvals / canvas confirmations / model questions. Sessions only — the canvas is never touched.",
    "桥脚本": "Bridge script",
    "（没找到）": "(not found)",
    "脚本状态": "Script state",
    "文件不存在（打包白名单少了 paseo/？）": "File missing (is paseo/ missing from the packaging whitelist?)",
    "拉起用的 Node": "Node used to launch it",
    "数据目录": "Data directory",
    "协议 / 最低 Paseo 版本": "Protocol / minimum Paseo version",
    "会话族工具": "Session-family tools",
    " 个（只给桥内部用，不进 MCP 的 tools/list）": " (bridge-internal only, never listed in MCP tools/list)",
    "配对与「添加主机」在 Paseo 自己的界面里做（relay 或 Tailscale 直连都行）；MTNode 这一侧只负责把会话交给桥。桥连不上时会明确报错，不会静默失败。":
      "Pairing and \"add host\" happen inside Paseo itself (relay or a direct Tailscale connection); MTNode only hands sessions to the bridge. When the bridge cannot reach MTNode it reports the reason instead of failing silently.",
    "Paseo provider 配置片段（~/.paseo/config.json，改完跑 paseo reload）":
      "Paseo provider snippet (~/.paseo/config.json, run paseo reload after editing)",
    "把这段合并进 Paseo 的配置：桥脚本会自己从数据目录读端口与令牌，不用手填地址。":
      "Merge this into Paseo's config: the bridge reads the port and token from the data directory itself, so no address to fill in.",
    "桥自检：通过": "Bridge self-check: passed",
    "桥自检：未通过": "Bridge self-check: failed",
    "（没有输出）": "(no output)",
    "复制 provider 片段": "Copy provider snippet",
    "Paseo provider 配置": "Paseo provider config",
    "桥自检": "Bridge self-check",
    "桥自检通过": "Bridge self-check passed",
    "桥自检未通过：见下方明细": "Bridge self-check failed: see details below",
    "复制自检命令": "Copy self-check command",
    "自检命令": "self-check command",
    "MCP 服务端已开启": "MCP server started",
    "MCP 服务端已关闭": "MCP server stopped",
    "开启服务端": "Start server",
    "关闭服务端": "Stop server",
    "已监听": "Listening",
    "已关闭": "Stopped",
    "未监听（总开关已关）": "Not listening (master switch is off)",
    "地址（HTTP）": "Address (HTTP)",
    "令牌（Bearer）": "Token (Bearer)",
    "工具 / 资源 / 提示词": "Tools / resources / prompts",
    "监听信息": "Listener",
    "已运行 ": "up ",
    " 分钟": " min",
    "本会话调用 ": "calls ",
    " 次": " calls",
    "连接 ": "sessions ",
    "客户端标识": "Client id",
    "（未设置，仅用于审计归类）": "(unset; only used to group audit entries)",
    "客户端标识（只用于审计归类，可留空）": "Client id (only used to group audit entries; may be empty)",
    "编辑客户端标识": "Edit client id",
    "审计目录": "Audit folder",
    "最近一次错误": "Last error",
    "这是什么": "What this is",
    "让第三方 MCP 客户端（Claude Code / Cursor / 自研 Agent）连进来操作本机 MTNode：读改画布、查数据库与事实库、素材库与识图。调用与你自己的会话走同一条执行路径，全部记进审计日志。": "Let third-party MCP clients (Claude Code / Cursor / your own agent) connect in and drive this machine's MTNode: read and edit canvases, query the database replica and the AI fact library, use the asset library and vision. Calls travel the same execution path as your own sessions and are all written to the audit log.",
    "stdio 客户端配置片段（Claude Code / Cursor 等）": "stdio client config snippet (Claude Code / Cursor …)",
    "把这段合并进客户端的 MCP 配置：桥脚本会自己从数据目录读端口与令牌，不用手填地址。": "Merge this into the client's MCP config: the bridge script reads the port and token from the data folder itself, so the address never has to be typed.",
    "复制地址": "Copy address",
    "复制令牌": "Copy token",
    /* 自用回环（应用内 Agent 也经 MCP 调自己的生成能力）与作业列表 */
    "自用回环": "Self loop",
    "开 · 引擎 MCP 清单里有 mtnode-self": "On · the engine's MCP list has mtnode-self",
    "（已挂上）": " (registered)",
    "（服务端未监听，暂不生效）": " (server not listening; inactive)",
    " · 放行的工具：": " · allowed tools: ",
    "关 · 应用内 Agent 只用手上的内置工具，不经 MCP 调生成": "Off · in-app agents use only their built-in tools, no MCP generation",
    "作业（本次运行内 · ": "Jobs (this run · ",
    " 个）": ")",
    "（只在内存里：应用一关就清空）": "(memory only: cleared when the app closes)",
    "关闭自用回环": "Disable self loop",
    "开启自用回环": "Enable self loop",
    "自用回环已关闭": "Self loop disabled",
    "自用回环已开启（引擎重连后生效）": "Self loop enabled (takes effect when the engine reconnects)",
    "进行中": "running",
    "复制配置片段": "Copy config snippet",
    "重置令牌": "Reset token",
    "重置 MCP 令牌": "Reset MCP token",
    "重置令牌后，已配置好的客户端要重新复制一次配置片段才能连上。继续？": "After resetting the token, already-configured clients must copy the config snippet again to reconnect. Continue?",
    "令牌已重置": "Token reset",
    "已复制": "Copied",
    "复制失败": "Copy failed",
    /* 设置页写剪贴板的最终退路（app-settings.js 的 settingsClipboardWrite 三级全废时）：
       不再只说「复制失败」四个字，直接教用户怎么手工拿走这一串。 */
    "复制失败，请手动选中后按 Ctrl+C 复制": "Copy failed — select the text and press Ctrl+C",
    "自检": "Self-test",
    "自检通过": "Self-test passed",
    "自检未通过：见下方明细": "Self-test failed — see the details below",
    "自检结果：通过": "Self-test: passed",
    "自检结果：未通过": "Self-test: failed",
    "（没有步骤记录）": "(no steps recorded)",
    /* 插件「安装后自检」的卡片侧词条（renderer/app-plugins.js）：卡片封面左上角的勾 +
       详情浮层那一行。真源与结果落盘在 plugins/plugin-selfcheck.js。 */
    "安装后自检": "Post-install self-test",
    "安装后自检通过": "Post-install self-test passed",
    "还没测过": "not tested yet",
    "已跳过": "skipped",
    "未通过": "failed",
    "正在跑…": "running…",
    "原因：": "reason: ",
    "产物：": "artifact: ",
    "产物目录：": "artifact dir: ",
    "自检产物：": "self-test output: ",
    "打开抓包": "Start capture",
    "关掉抓包": "Stop capture",
    "抓包已打开（只留最近 200 条，仅本机内存）": "Capture on (last 200 entries, in-memory only)",
    "抓包已关闭": "Capture off",
    "最近调用（审计 · 数据目录 mcp-audit/）": "Recent calls (audit · data folder mcp-audit/)",
    "暂无调用记录（第三方客户端调一次就会出现在这里）": "No calls yet (they appear here as soon as a third-party client calls once)",
    "原始 JSON-RPC 抓包（最近 ": "Raw JSON-RPC capture (last ",
    " 条）": ")",
    "（暂无）": "(none)",
    "MCP 服务端 ": "MCP server ",
    "本页没有可筛选的清单": "Nothing to filter on this page",
    "MTNode 作为 MCP 服务端：第三方客户端（Claude Code / Cursor / 自研 Agent）连进来操作本机 MTNode。开关、地址与令牌在右侧面板。": "MTNode as an MCP server: third-party clients (Claude Code / Cursor / your own agent) connect in and drive this machine's MTNode. The switch, address and token are in the panel on the right.",
    "\n\n【已连接图像输入】": "\n\n[Connected image inputs]",
    "（已完成，无文本输出）": "(Done, no text output)",
    "── 终端输出 ──\n": "── Terminal output ──\n",
    "▶ 图像生成（云端服务商）": "▶ Image generation (cloud provider)",
    "▶ 文本处理（LLM）": "▶ Text processing (LLM)",
    "打开画布保存的文件夹": "Open canvas save folder",
    "发送消息（Enter）": "Send message (Enter)",
    "画布网格间距（px）：": "Canvas grid spacing (px): ",
    "节点列表边栏（树状图）": "Node list sidebar (tree)",
    "请填写 API Key": "Enter an API Key",
    "首 token 平均 ": "Avg first token ",
    "移除 MCP 服务器 ": "Remove MCP server ",
    "已保存 YAML → ": "Saved YAML → ",
    "已关闭:下一轮直接执行": "Off: execute directly next round",
    "引用输入节点（@标题）": "Reference input nodes (@title)",
    " · 素材按内容条目标题引用": " · assets are referenced by entry title",
    "↑↓ 选择 · 回车确认 · Esc 取消":
      "↑↓ select · Enter confirm · Esc close",
    "全局来源需明文 @ 才注入（@标题）":
      "Global sources inject only when @-mentioned (@title)",
    "全局来源需明文 @ 才注入（@标题 / @标签 · 紫色）":
      "Global sources inject only when @-mentioned (@title / @tag · purple)",
    "预设（与智能会话一致）": "Preset (same as agent session)",
    "运行中的节点未改标题：": "Running nodes were not renamed: ",
    "紫晶 Amethyst": "Amethyst",
    "最近一次智能运行的统计": "Stats from the last agent run",
    "Base64 解码失败": "Base64 decode failed",
    "Base64 内容为空": "Base64 content is empty",
    "Base64 已生成（": "Base64 generated (",
    "DeepSeek 官方": "DeepSeek Official",
    "OUTPUT · 批量": "OUTPUT · Batch",
    "stdio（本地命令）": "stdio (local command)",
    " 个模型 · 接口地址 ": " models · endpoint ",
    "⤓ 保存文本（YAML）": "⤓ Save text (YAML)",
    "🐋 模型等待你的回应（": "🐋 Model is waiting for your reply (",
    "保存节点（接收最终输出）": "Save Node (receives final output)",
    "不能删除正在运行的节点：": "Cannot delete a running node: ",
    "从服务商目录选择（推荐）": "Pick from provider catalog (recommended)",
    "弹窗大窗显示输出 GIF": "Open output GIF in a large popup",
    "工作区读写 · 逐项审批": "Workspace read/write · Approve each",
    "画布包已损坏（清单越界）": "Canvas pack is corrupt (manifest out of range)",
    "默认模型（智能能力使用）": "Default model (for agent capability)",
    "批量输入的处理方式切换：": "Switch how batch input is processed: ",
    "其他（自定义回答，选填）": "Other (custom reply, optional)",
    "☑ 可多选：这一题能同时勾选多项": "☑ Multi-select: several options can be ticked here",
    "删除该组（连同内部节点）": "Delete this group (including inner nodes)",
    "删除节点（Delete）": "Delete node (Delete)",
    "图像保存节点需要图像来源": "Image save node needs an image source",
    "文本保存节点需要文本来源": "Text save node needs a text source",
    "下载图像失败 HTTP ": "Image download failed HTTP ",
    "选择 YAML 保存位置": "Choose YAML save location",
    "选择文本文件（文件参考）": "Choose text file (file reference)",
    "月光 Moonlight": "Moonlight",
    "在文件夹中显示已保存文件": "Show saved file in folder",
    "OUTPUT · 运行中": "OUTPUT · Running",
    " ────\n（文件不存在）": " ────\n(File not found)",
    " 个 YAML 文件 → ": " YAML files → ",
    "。添加后自动生成模型列表。": ". Model list is generated automatically once added.",
    "（等待上游输出…）内容只读": "(Waiting for upstream output…) content is read-only",
    "（等待上游输出中）内容只读": "(Waiting for upstream output) content is read-only",
    /* 函数节点来源取不到值时的三态提示（app.js fnSourceEmptyHintOf · 只对函数来源生效） */
    "上游函数节点还没运行（点它的 ▶ 运行后再看这里）":
      "The upstream function node has not run yet (click its ▶ and look here again)",
    "上游函数节点这次没有输出「{p}」这个端子":
      "The upstream function node produced no value for the \"{p}\" output port this time",
    "上游函数节点报错：{e}": "The upstream function node failed: {e}",
    /* ── 节点浏览态 · 超长文本护栏（app-nodeview.js / app-canvas.js）──
       本轮已移除只读预览大窗与头部 👁，超长文本只降级成轻量纯文本，不再指向任何预览入口。 */
    "超大文本 · 轻量显示 · {n} 字符": "Very long text · lightweight view · {n} chars",
    "超大输出 · 轻量显示 · {n} 字符": "Very long output · lightweight view · {n} chars",
    "✕ 删除组（连同内部节点）": "✕ Delete group (including inner nodes)",
    "保存路径（*.md）…": "Save path (*.md)…",
    "标题不唯一，请改用 id：": "Title is not unique, use id instead: ",
    "拆分出的只读节点，不可修改": "Split-out read-only node, cannot be edited",
    "拆分节点仅接受 1 个输入": "Split node accepts only 1 input",
    "从服务商目录选择或手动配置": "Pick from provider catalog or configure manually",
    "弹出文件夹窗口选择工作目录": "Open a folder dialog to choose the working directory",
    "弹窗大窗显示本节点输出内容": "Show this node's output in a large popup",
    "该节点已继承输入，内容只读": "This node inherited input; content is read-only",
    "回车确认 · Esc 取消": "Enter to confirm · Esc to cancel",
    "接口地址 Base URL": "Endpoint Base URL",
    "目录暂不可用（引擎未连接）": "Catalog unavailable (engine not connected)",
    "取消归档,回到对应目录分组": "Unarchive, return to its folder group",
    "输出端子（输出本节点内容）": "Output port (outputs this node's content)",
    "保存结果": "Saved result",
    "输出端子（本次保存的内容 · 与落盘内容一致）":
      "Output port (the content saved this run, identical to what was written)",
    "拖动移动组 · 双击重命名": "Drag to move group · Double-click to rename",
    "文件太小，不是有效的画布包": "File too small; not a valid canvas pack",
    "已保存聚合 YAML → ": "Saved aggregate YAML → ",
    "引用聚合条目（@条目标题）": "Reference aggregate entries (@entry title)",
    "在浏览器中打开主页与下载页": "Open homepage and download page in browser",
    "暂无技能（在上方表单创建）": "No skills yet (create with the form above)",
    "粘贴 Base64 内容…": "Paste Base64 content…",
    "API Key（隐藏显示）": "API Key (hidden)",
    " 个，切换即加载并加入标签）": " total; switching loads it and adds a tab)",
    "（空闲，连接后自动新增一个）": "(Idle; a new one is added automatically after connecting)",
    "（空闲：这条端子还没接线，连上即注入该端子）": "(Idle: nothing wired to this port yet — connect into it to feed it)",
    "⧉ 合并（多节点 → 批次）": "⧉ Merge (multiple nodes → batch)",
    "拆分出的只读节点（不可编辑）": "Split-out read-only node (not editable)",
    "复制选中节点（Ctrl+C）": "Copy selected nodes (Ctrl+C)",
    "画布包含无法序列化的数据：": "Canvas contains data that cannot be serialized: ",
    "留空 = 应用默认数据目录…": "Leave empty = app default data directory…",
    "停止回复（立即中止模型请求）": "Stop reply (abort the model request immediately)",
    "停止运行（立即中止模型请求）": "Stop run (abort the model request immediately)",
    "图像保存节点需要一个图像输入": "Image save node needs one image input",
    /* ── 保存节点「图像输出」（renderer/app-imageout.js + css/components.css）──
       尺寸 / 裁剪 / 格式 / 质量那一整块，默认档＝原样复制 */
    "图像输出 · 尺寸 / 裁剪 / 格式 / 质量":
      "Image output · size / crop / format / quality",
    "图像输出：尺寸 / 裁剪 / 格式 / 质量": "Image output: size / crop / format / quality",
    "图像输出（尺寸 / 裁剪 / 格式 / 质量）": "Image output (size / crop / format / quality)",
    "图像输出设定…": "Image output settings…",
    "原样：不缩放，沿用输入图像的像素尺寸（默认）":
      "As-is: no scaling, keep the input pixel size (default)",
    "按比例缩放：等比例采样放大 / 缩小，长宽比不变":
      "Scale by ratio: resample up / down, aspect ratio kept",
    "自定义尺寸：直接指定输出像素宽高（可单独填一侧，另一侧按原比例）":
      "Custom size: set output pixel width / height (fill one side to keep the original ratio)",
    "缩放比例（% · 等比例采样）": "Scale (%) · proportional resample",
    "输出像素宽 × 高": "Output pixel width × height",
    "不裁剪：整幅输出（默认）": "No crop: keep the whole frame (default)",
    "从中间裁：按目标长宽比取源图中央最大的那一块":
      "Crop center: take the largest centered rect matching the target ratio",
    "自定义矩形：按源图像素指定 x / y / 宽 / 高":
      "Custom rect: x / y / width / height in source pixels",
    "裁剪矩形（源图像素 x / y / 宽 / 高）":
      "Crop rect (source pixels x / y / w / h)",
    "PNG · 无损，支持透明背景（默认）":
      "PNG · lossless, keeps transparency (default)",
    "JPG · 有损压缩，体积小；不支持透明（透明区自动填白）":
      "JPG · lossy, small; no transparency (transparent areas filled white)",
    "JPEG · 与 JPG 相同（后缀写 .jpg）": "JPEG · same as JPG (file suffix .jpg)",
    "WebP · 有损压缩，体积最小；不支持透明（透明区自动填白）":
      "WebP · lossy, smallest; no transparency (transparent areas filled white)",
    "BMP · 未压缩位图，体积大；不支持透明（透明区自动填白）":
      "BMP · uncompressed bitmap, large; no transparency (transparent areas filled white)",
    "质量（仅 JPG / WebP 有损压缩生效）":
      "Quality (applies to lossy JPG / WebP only)",
    "质量 ": "Quality ",
    "尺寸 ": "Size ",
    "缩放 ": "Scale ",
    "居中裁剪": "center crop",
    "裁剪 ": "Crop ",
    "裁剪自源图 ": "cropped from ",
    "格式 ": "format ",
    "图像输出：已改过设定（尺寸 / 裁剪 / 格式 / 质量）":
      "Image output: custom settings (size / crop / format / quality)",
    /* 头部按钮的两个 hover 提示：渲染层里的字面量换行转义要在键里照样保留（\n），
       否则 key 对不上，英文界面会退回中文真源 */
    "图像输出：默认（原样复制，后缀按保存路径）\n\n可改尺寸（等比例缩放 / 自定义像素）、从中间或指定矩形裁剪、换格式（png / jpg / webp / bmp）、有损格式还能调质量。\n单击打开参数面板。":
      "Image output: default (copy as-is, suffix follows the save path)\n\nYou can change size (proportional scale / custom pixels), crop (center / custom rect), format (png / jpg / webp / bmp) and — for lossy formats — quality.\nClick to open the settings panel.",
    "图像输出：已改过设定（尺寸 / 裁剪 / 格式 / 质量）\n\n保存时先按这套设定裁剪、缩放、重编码，再写到你指定的路径。\n右键（或单击）打开参数面板。":
      "Image output: custom settings (size / crop / format / quality)\n\nOn save the image is cropped → scaled → re-encoded by these settings before writing to your path.\nClick (or right-click) to open the settings panel.",
    "图像输出设定未能应用（已按原样复制）：":
      "Image output settings could not be applied (copied as-is): ",
    "实际落盘：": "Actually written: ",
    "尚未设置保存路径（后缀 ": "No save path yet (suffix ",
    "尺寸（等比例缩放 / 自定义像素）、裁剪（从中间裁 / 指定矩形）、格式（png / jpg / webp / bmp）、有损压缩质量":
      "Size (proportional scale / custom pixels), crop (center / custom rect), format (png / jpg / webp / bmp), lossy quality",
    "恢复为「原样 + PNG」：与改动前的保存行为一致":
      "Back to “as-is + PNG”: same save behavior as before this feature",
    "默认「原样 + PNG」与改动前的保存行为完全一致；改设定后每个保存文件都会套用。":
      "Default “as-is + PNG” behaves exactly as before; once changed, every saved file uses the new setting.",
    "已恢复默认：原样 + PNG。": "Reset to default: as-is + PNG.",
    "还没有可预览的源图：先把图像接进来并保存一次，或让上游生成一张图。":
      "No source image to preview yet: connect an image and save once, or generate one upstream.",
    "预览失败：无法读取临时图像": "Preview failed: cannot read the temporary image",
    "正在生成预览…": "Building preview…",
    "图像编码失败": "Image encoding failed",
    "图像编码失败（浏览器不支持该格式）":
      "Image encoding failed (this format is unsupported here)",
    "图像写入失败": "Writing the image failed",
    "源图读取失败：": "Cannot read the source image: ",
    "保存节点接到图像输入时，先按这里的设定裁剪 → 缩放 → 重编码，再写到你指定的路径；默认「原样 + PNG」与原行为完全一致。多图 / 批量保存时每个文件都套同一套设定；聚合模式仍只写第一条中的第一张图。":
      "When a save node receives an image, it crops → scales → re-encodes by these settings before writing to your path; the default “as-is + PNG” matches the old behavior exactly. Multi-image / batch saves apply the same settings to every file; aggregate mode still writes only the first image of the first entry.",
    "拖拽移动节点（按住手柄拖动）": "Drag to move node (hold the handle)",
    "无可复制的文本（输出为图像）": "No text to copy (output is an image)",
    "新建会话(工作目录=当前画布)": "New session (working directory = current canvas)",
    "用法:/rename 新标题": "Usage: /rename new-title",
    "Industrial（默认）": "Industrial (Default)",
    "（空）— 输入中不存在所选项目": "(empty) — selected item does not exist in the input",
    "（请结合任务要求参考这些图像）": "(Please refer to these images in light of the task)",
    "）· 请检查网络或源地址后重试": ") · Check the network or source URL and retry",
    "尝试次数（1-10，默认 1）": "Attempts (1-10, default 1)",
    "弹出文件夹窗口选择统一工作目录": "Open a folder dialog to choose a shared working directory",
    "点击展开 / 收起模型思考过程": "Click to expand / collapse model thinking",
    "点击展开": "Click to expand",
    " · 点击查看": " · click to view",
    "点击收起": "Click to collapse",
    "复制本条到剪贴板": "Copy this message to clipboard",
    /* 消息最下方「复制 / 保存」动作条（app-assist.js dshMsgActionBar） */
    "复制代码（围栏已去掉）到剪贴板": "Copy the code (fences removed) to clipboard",
    "复制本条正文原文（Markdown / 代码）到剪贴板":
      "Copy this message's raw text (Markdown / code) to clipboard",
    "把本条内容另存为文件": "Save this message's content to a file",
    "保存消息内容": "Save message content",
    "代码文件": "Code files",
    "Markdown 文件": "Markdown files",
    "AI 回复": "AI reply",
    "我的输入": "My message",
    "当前环境不支持文件保存": "File saving is unavailable in this environment",
    "复制 API Key 到剪贴板": "Copy API Key to clipboard",
    "工具节点（批次拆分 / 合并）": "Tool Node (batch split / merge)",
    "画布已删除，已重建默认画布": "Canvas deleted; default canvas recreated",
    "画布已删除": "Canvas deleted",
    "画布已删除：": "Canvas deleted: ",
    /* 会话「所属画布」被删后开轮的明确错误（app.js wfOfCanvasIdForRun）：
       绝不静默漂到用户此刻正开着的另一张画布上 */
    "本会话所属画布已被删除": "This session's own canvas has been deleted",
    "本会话所属画布已被删除：": "This session's own canvas has been deleted: ",
    /* 前台视图动作（选中 / 撤销 / 重做）在本会话所属画布不在前台时明确拒绝，
       绝不替用户改动他正看着的那张图（app-nodes.js applyAppOp） */
    "该操作只作用于屏幕上正显示的画布：本会话所属画布当前不在前台，为避免改到你正在编辑的另一张图，已拒绝执行。":
      "This action only applies to the canvas shown on screen: this session's own canvas is not in the foreground, so it was refused to keep the other canvas you are editing untouched.",
    "会话列表边栏（按工作目录归类）": "Session list sidebar (grouped by working directory)",
    "技能已创建，智能节点可立即使用": "Skill created; agent nodes can use it immediately",
    "聚合：保存为 {路径}.png": "Aggregate: save as {path}.png",
    "内容符合 YAML，已解析为 ": "Content is valid YAML, parsed as ",
    "尚未保存（指定路径后点击 ▶）": "Not saved yet (set a path, then click ▶)",
    "图像保存节点仅接受 1 个输入": "Image save node accepts only 1 input",
    "一键居中：缩放并定位到全部节点": "Fit all: zoom and center on all nodes",
    "已开启:下一轮先制定计划再执行": "On: plan first, then execute next round",
    "API Key 已复制到剪贴板": "API Key copied to clipboard",
    "\n\n会话记录不可恢复，确定删除？": "\n\nSession history cannot be recovered. Delete?",
    "\n（以下请求将忽略图像输入）\n\n": "\n(The following request will ignore image input)\n\n",
    "。输入 /help 查看可用命令": ". Type /help to see available commands",
    "部分输入节点尚无文本输出，已跳过": "Some input nodes have no text output yet and were skipped",
    "处理节点（提示词 + Play）": "Process Node (prompt + Play)",
    "点击选择图像\n或拖拽文件到此节点": "Click to choose an image\nor drag a file onto this node",
    "发送消息（Ctrl+Enter）": "Send message (Ctrl+Enter)",
    "归档该会话(收起到底部已归档区)": "Archive this session (collapse into the archived section at the bottom)",
    "聚合输出：全部条目合并为一个文件": "Aggregate output: merge all entries into one file",
    "框选模式已开启：左键拖拽框选节点": "Marquee mode on: drag with left button to select nodes",
    "批量模式：逐条运行，输出批量结果": "Batch mode: run item by item, output batch results",
    "清空本节点输出（回到未处理状态）": "Clear this node's output (back to unprocessed)",
    "上下文分布 · 最近一次智能运行": "Context breakdown · Last agent run",
    "设置 · 默认模型提供商": "Settings · Default model provider",
  /* MCP 服务端面板（本轮：工具面开关 + 交接优先） */
  "工具面": "Tool surface",
  "完整 · 全部工具平铺（老口径）": "Full · every tool listed (legacy)",
  "精简 · 只回 mtnode_agent（交接）+ mtnode_catalog（展开）":
    "Slim · only mtnode_agent (handoff) + mtnode_catalog (expand)",
  " · 已有 ": " · ",
  " 条连接展开过": " connection(s) already expanded",
  "（共 ": " (of ",
  " 个工具）": " tools)",
  "工具面：切回精简": "Tool surface: back to slim",
  "工具面：切到完整": "Tool surface: switch to full",
  "工具面已切到完整：全部工具平铺": "Tool surface is now full: every tool listed",
  "工具面已切到精简：只回交接与展开两件": "Tool surface is now slim: only handoff + expand",
  /* 产出物缓存面板（同页既有文案，之前漏了英文对照） */
  "产出物缓存": "Artifact cache",
  "清理产出物": "Clean artifact cache",
  "统计中…": "Measuring…",
  "个文件": " files",
  "清理失败：": "Cleanup failed: ",
  "；有文件被占用未删，先停用后端再清": "; some files were in use and not deleted — stop the backend first, then clean again",
  "将清理以下目录里的产物（不删目录本身；最近 10 分钟内写过的文件自动跳过）：":
    "Will clean artifacts in these folders (folders themselves are kept; files written in the last 10 minutes are skipped):",
  "保留最近 7 天": "Keep the last 7 days",
  "后端运行中，建议先停用：正在写的产物会被跳过，占用中的文件删不掉。":
    "The backend is running — stop it first if you can: files being written are skipped and files in use cannot be deleted.",
    "完全放行（不限目录 · 不询问）": "Full access (no directory limit · no prompts)",
    "一次最多连接 80 条线，已截断": "At most 80 wires per operation; truncated",
    "已复制 Base64 到剪贴板（": "Copied Base64 to clipboard (",
    "已扩展为智能会话（内容完全同步）": "Expanded to an agent session (content fully synced)",
    "预览：查看运行时将发送的完整请求": "Preview: inspect the full request that will be sent at runtime",
    "暂无运行统计,先发送一条消息再试": "No run stats yet; send a message first, then try again",
    "AI 画布编排：画布式节点编排": "AI canvas orchestration: canvas-based node graph",
    "）· 重新打开设置重试</div>": ") · Reopen Settings to retry</div>",
    "⧉ 拆分（批次 → 单项只读节点）": "⧉ Split (batch → per-item read-only nodes)",
    "插件（npm search 接口）": "Plugins (npm search API)",
    "插件（npm search 或 MTNode catalog）": "Plugins (npm search or MTNode catalog)",
    "思考 · 模型 reasoning": "Thinking · model reasoning",
    "工具调用轨迹（点击展开参数与结果）": "Tool-call trace (click to expand args and result)",
    "技能（jsDelivr repo）": "Skills (jsDelivr repo)",
    "技能（jsDelivr 或 MTNode catalog）": "Skills (jsDelivr or MTNode catalog)",
    "MCP（jsDelivr 或 MTNode catalog）": "MCP (jsDelivr or MTNode catalog)",
    "MTNode 目录（插件+技能+MCP）": "MTNode catalog (plugins + skills + MCP)",
    "请将图像文件拖到「图像输入节点」上": "Drag image files onto an \"Image Input Node\"",
    "筛选插件（按包名 / 行 id）…": "Filter plugins (by package name / row id)…",
    "思考强度（标准 / 最强）": "Thinking effort (Standard / Max)",
    "无 = 关闭思考（不下发思考预算）；档位越高思考越久、越贵。":
      "Off = thinking disabled (no reasoning budget sent); higher levels reason longer and cost more.",
    "未解析到条目（格式：标题: 内容）": "No entries parsed (format: title: content)",
    "文件过大（超过 500KB，实际 ": "File too large (over 500KB, actual ",
    "一次最多创建 40 个节点，已截断": "At most 40 nodes created per operation; truncated",
    "一次最多更新 80 个节点，已截断": "At most 80 nodes updated per operation; truncated",
    "一句话描述（模型据此判断何时使用）": "One-line description (the model uses this to decide when to use it)",
    "运行：基于提示词与输入内容生成图像": "Run: generate an image from the prompt and input",
    "尚未填写 DeepSeek API Key": "DeepSeek API key not set yet",
    "首次使用请先在下方「提供商配置」里填入 Key；还没有余额可先到官方充值通道充值。":
      "Fill in your key under Provider configuration below to get started; if you have no balance yet, top up via the official channel first.",
    "DeepSeek 官方充值通道": "DeepSeek official top-up",
    "还没有 API Key？官方充值通道：": "No API key yet? Official top-up channel: ",
    "（在浏览器中打开）": " (opens in your browser)",
    "MTNode AI工作站 发生错误": "MTNode AI Orchestrator encountered an error",
    "⧗ 动画（图像 → GIF 帧动画）": "⧗ Anim (image → GIF frame animation)",
    "保存输出到本地（YAML / 图像）": "Save output locally (YAML / image)",
    "导出失败：画布包含无法序列化的数据": "Export failed: canvas contains data that cannot be serialized",
    "服务商（自动读取全局 API 配置）": "Provider (reads global API config automatically)",
    "横向缩放（仅改变横向布局，纵向不变）": "Scale horizontally (layout width only; height unchanged)",
    "请先指定保存路径（可用「浏览」选择）": "Set a save path first (use \"Browse\" to choose)",

    "未设置路径": "path not set",
    "文件不存在（生成后将显示于此）": "File not found (will appear here after generate)",
    "目标文件已存在，改为保存为：": "File exists — saving as: ",
    "覆盖缓存内容": "Overwrite Cached Output",
    "覆盖并运行": "Overwrite & Run",
    "当前节点已存在缓存产物，重新运行将替换该缓存内容。如果需要保存，请使用保存节点。\n确定继续运行并覆盖吗？":
      "This node already has cached output. Running again will replace the cached content. To keep it, please use a Save node first.\nContinue and overwrite?",
    "托管目录 · 画布资产缓存": "Managed folder · cached in the canvas asset folder",
    /* 保存节点接媒体来源（生成节点的数据输出 / 音频输入 / 视频输入节点）时的空输入提示 */
    "保存节点需要一个音频输入": "The Save node needs an audio input",
    "保存节点需要一个视频输入": "The Save node needs a video input",
    "输出路径（必填）": "Output path (required)",
    "未设置输出路径时无法启动生成": "Generation cannot start until an output path is set",
    /* 托管口径下的「输出路径」字段文案（app-nodes.js 的 nsMediaGenPathField / mediaGenPathActionButtons）：
       媒体生成类一律可以留空，产物先缓存进画布资产目录；接了保存节点再由它按自己的保存路径落盘 */
    "留空 = 缓存到画布资产目录（":
      "Leave empty = cached in the canvas asset folder (",
    "留空 = 缓存到画布资产目录，接入保存节点后由它按自己的保存路径落盘…":
      "Leave empty = cached in the canvas asset folder; once a Save node is wired, the Save node writes it to its own save path…",
    "输出路径可留空：留空时产物缓存到画布资产目录（与图像节点同一条缓存口径）；数据输出接了保存节点时，再由该保存节点按自己的保存路径落盘。也可以自己填一个固定路径（填了就以这里为准）。":
      "The output path may be left empty: the artifact is then cached in the canvas asset folder (the same caching rule as the image nodes). If the data output is wired to a Save node, that Save node writes it to its own save path afterwards. You can also set a fixed path here — when set, it wins.",
    "缓存到画布资产目录，暂无固定文件":
      "Cached in the canvas asset folder — no fixed file yet",
    "输出路径留空：产物缓存到画布资产目录；接上保存节点后由它按自己的保存路径落盘":
      "Empty output path: the artifact is cached in the canvas asset folder; once a Save node is wired, that node writes it to its own save path",
    "请先在节点设置中指定输出路径（可用「浏览」选择）":
      "Set an output path in node settings first (use \"Browse\" to choose)",
    "输出路径（必须设置，": "Output path (required, ",
    "生成前必须设置输出文件路径；相对路径需先设置顶栏工作目录":
      "Output file path is required before generate; relative paths need the workspace bar set",
    "固定节点无法删除（起点 / 终点）": "Pinned nodes cannot be deleted (start / end)",
    "已跳过固定节点（起点 / 终点）": "Skipped pinned nodes (start / end)",
    "固定节点无法删除（起点 / 终点 / 绑定保存）": "Pinned nodes cannot be deleted (start / end / bound save)",
    "已跳过固定节点（起点 / 终点 / 绑定保存）": "Skipped pinned nodes (start / end / bound save)",
    "已安装插件（点击展开查看 / 管理）": "Installed plugins (click to expand / manage)",
    "已请求中断本次运行": "Stop requested for this run",
    "已请求中断本次运行…": "Stop requested for this run…",
    "终止本会话当前运行（只停这一路）": "Stop this session's run (only this one; other sessions keep going)",
    "已请求中断(引擎正在重启该工作目录)": "Interrupt requested (engine is restarting this working directory)",
    "直接删除该会话(提示确认,不可撤销)": "Delete this session (asks for confirmation; cannot be undone)",
    "终止当前任务(重启该工作目录的引擎)": "Stop current task (restart the engine for this working directory)",
    "纵向缩放（仅改变纵向布局，横向不变）": "Scale vertically (layout height only; width unchanged)",
    "MCP 服务器已添加，引擎重启后生效": "MCP server added; takes effect after engine restart",
    " 条批量 · 点击关闭，仅显示原始内容": " batch items · Click to close, show raw content only",
    "不是有效的 .mtnodes 画布文件": "Not a valid .mtnodes canvas file",
    "当前聚合 → 点击改为批量（逐条运行）": "Currently Aggregate → click to switch to Batch (run item by item)",
    "工作目录（可留空 = 应用数据目录）…": "Working directory (leave empty = app data directory)…",
    "请求预览 · 运行时将发送以下完整请求": "Request preview · the following full request will be sent at runtime",
    "删除节点将一并删除其关联的智能会话：\n": "Deleting the node will also delete its linked agent session:\n",
    "统一目录(留空 = 各节点单独设置)…": "Shared directory (leave empty = per-node settings)…",
    "未配置服务商（设置 · API/配置）": "No provider configured (Settings · API/Config)",
    "温度 Temperature（0-2）": "Temperature (0-2)",
    "系统提示词 System Prompt": "System Prompt",
    "需要图像输入（图像节点或图像生成节点）": "Requires image input (Image Node or image generation node)",
    "已请求中断,正在重启该工作目录的引擎…": "Interrupt requested; restarting the engine for this working directory…",
    "已请求终止,正在重启该工作目录的引擎…": "Stop requested; restarting the engine for this working directory…",
    "运行：基于提示词与输入内容调用文本模型": "Run: call a text model with the prompt and input",
    "暂无 MCP 服务器（在上方表单添加）": "No MCP servers yet (add with the form above)",
    "组已选中：再次点击解散该组（节点保留）": "Group selected: click again to ungroup (nodes kept)",
    "○ 未处理 · 点击 ▶ 描述任务并运行": "○ Idle · Click ▶ to describe the task and run",
    "保存路径（*.png / *.jpg）…": "Save path (*.png / *.jpg)…",
    "点击选择图像，或直接拖拽图像文件到节点上": "Click to choose an image, or drag image files onto the node",
    "画布已设置统一工作目录,本节点只读继承": "Canvas has a shared working directory; this node inherits it read-only",
    /* ── 外层工作目录输入一律只读（画布项目目录 / 新建画布 / 助手工作区 / 功能块项目文件夹） ──
       目录一律经系统文件夹选择器选，避免手打一个字符导致深处才报「写入失败」。 */
    "工作目录只读：点右侧「选择文件夹」按钮选目录":
      "Working directory is read-only — use the “Choose folder” button on the right",
    "双击直选文件夹，Ctrl+V 粘贴路径":
      "Double-click to pick a folder; Ctrl+V to paste a path",
    "关闭标签（仅从标签条移除，不删除画布）": "Close tab (remove from the tab bar only; does not delete the canvas)",
    "扩展为智能会话(节点与会话内容完全同步)": "Expand to agent session (node and session content stay fully synced)",
    "未配置接口地址（设置 · API/配置）": "No endpoint configured (Settings · API/Config)",
    "无人值守（工作区读写 · 沙箱拒绝时询问，默认）": "Unattended (workspace read/write · asks when the sandbox denies, default)",
    "在线浏览 · 插件 / 技能 / MCP": "Browse online · Plugins / Skills / MCP",
    "暂无插件（在上方输入 npm 包名安装）": "No plugins yet (enter an npm package name above to install)",
    "create 项缺少 alias，已跳过": "create item missing alias, skipped",
    "npm 包名，例如 @scope/pkg": "npm package name, e.g. @scope/pkg",
    "URL 需以 http(s):// 开头": "URL must start with http(s)://",
    "○ 等待输入（每个输入 = 批次中的一项）": "○ Waiting for input (each input = one item in the batch)",
    "标题（YAML 字段名 / 输出文件后缀）": "Title (YAML field name / output filename suffix)",
    "点击查看模型思考与工具调用过程（流式显示）": "Click to view model thinking and tool calls (streamed)",
    "服务器名（1-32 位字母/数字/_/-）": "Server name (1-32 letters/digits/_/-)",
    "尚无智能运行统计（运行智能任务后在此显示）": "No agent run stats yet (shown here after an agent task runs)",
    "输入 API Key（隐藏显示，仅存本机）": "Enter API Key (hidden; stored on this machine only)",
    "选择服务商后自动载入其模型列表与接口地址。": "Selecting a provider loads its model list and endpoint automatically.",
    "智能节点（读文件 / 联网 / 执行命令）": "Agent Node (read files / network / run commands)",
    "」· 左键加档 / 右键降档（无 / 低 / 中 / 高 / 最强）":
      "\" · Left click to raise / right click to lower (Off / Low / Medium / High / Max)",
    "本次智能运行的统计（与 dsh 客户端一致）": "Stats for this agent run (same as the dsh client)",
    "复制该会话为新会话(参考 dsh fork)": "Duplicate this session as a new one (like dsh fork)",
    /* ── 会话行内删除（app-assist.js · 两下确认 + 悬停恢复） ── */
    "删除该会话（点两下确认，不可撤销）": "Delete this session (click twice to confirm; cannot be undone)",
    "再点一下即删除该会话，记录不可恢复": "Click once more to delete this session; the record cannot be recovered",
    "运行中的会话不能分支，请等待完成或先终止": "Cannot fork a running session; wait for it to finish or stop it first",
    "已有其他会话在运行，请等待其完成或先终止": "Another session is running; wait for it to finish or stop it first",
    "技能内容（Markdown，模型按此执行）…": "Skill content (Markdown; the model follows this)…",
    "聚合：全部条目合并保存为 {路径}.yaml": "Aggregate: merge all entries and save as {path}.yaml",
    "框选模式已开启：左键拖拽即可框选（再点关闭）": "Marquee mode on: drag with left button to select (click again to turn off)",
    "请先框选 / 选中节点（所选节点不能在组内）": "Marquee / select nodes first (selected nodes must not be inside a group)",
    "上下文用量(最近一次运行的输入 token)": "Context usage (input tokens of the last run)",
    "图像 · Midjourney（自定义接口）": "Image · Midjourney (custom API)",
    "暂无条目 · 添加图像或拖拽多张图像到节点上": "No entries yet · Add images or drag multiple images onto the node",
    "智能助手（可读文件 / 联网 / 执行命令）": "Agent assistant (can read files / network / run commands)",
    "子目录（可选，技能/MCP 的列表所在目录）": "Subdirectory (optional; folder that lists skills/MCP)",
    "Agent 预设（智能能力的角色与行为风格）": "Agent preset (role and behavior style for agent capability)",
    "MCP 服务器（jsDelivr repo）": "MCP servers (jsDelivr repo)",
    "【要求】先制定并展示分步计划,再开始执行。\n\n": "[Requirement] First make and show a step-by-step plan, then start executing.\n\n",
    "○ 未处理 · 点击 ▶ 基于提示词+输入处理": "○ Idle · Click ▶ to process from prompt + input",
    "⚠ 本画布包含图像等多媒体资产或体积较大（约 ": "⚠ This canvas contains media assets such as images, or is large (about ",
    "从文件导入条目（field=标题，内容=内容）": "Import entries from file (field=title, content=content)",
    "导入 YAML（field=标题，内容=内容）": "Import YAML (field=title, content=content)",
    "暂无条目 · 点击下方按钮添加或导入 YAML": "No entries yet · Click the button below to add or import YAML",
    "MCP 服务器（stdio，经 npx 运行）": "MCP servers (stdio, run via npx)",
    "streamable-http（远程 URL）": "streamable-http (remote URL)",
    "🐋 智能任务（读文件 / 联网 / 执行命令）": "🐋 Agent task (read files / network / run commands)",
    "合并节点：每个输入 = 批次中的一项，输出为批次": "Merge node: each input = one item in the batch; output is a batch",
    "技能（安装时从 CDN 拉取 SKILL.md）": "Skills (fetches SKILL.md from CDN on install)",
    "批量：保存为 {路径}_{输入节点标题}.png": "Batch: save as {path}_{input node title}.png",
    "批量输出：按 {文件名}_{输入节点标题} 命名": "Batch output: named {filename}_{input node title}",
    "Enter 换行 · Ctrl+Enter 发送": "Enter newline · Ctrl+Enter send",
    "」不支持识图。以下已保存的视觉模型可选，是否改用？": "\" does not support vision. Switch to one of the saved vision models below?",
    "插件（扩展 agent 能力；安装后自动重启引擎）": "Plugins (extend agent capability; engine restarts automatically after install)",
    "导入画布：从 .mtnodes 文件恢复完整画布": "Import canvas: restore a full canvas from a .mtnodes file",
    "该源不是 jsDelivr repo，无法安装技能": "This source is not a jsDelivr repo; cannot install skills",
    "该源无法安装技能（需要 jsDelivr 或 MTNode catalog）": "This source cannot install skills (needs jsDelivr or an MTNode catalog)",
    "命令（如 npx.cmd 或 node 完整路径）": "Command (e.g. npx.cmd or a full node path)",
    "批量：保存为 {路径}_{输入节点标题}.yaml": "Batch: save as {path}_{input node title}.yaml",
    "任务描述（@ 引用输入节点 · 输入内容自动附加）": "Task description (@ to reference input nodes · input is attached automatically)",
    "如 skills 或 src；留空 = 仓库根目录": "e.g. skills or src; leave empty = repo root",
    "重做（Ctrl+Y / Ctrl+Shift+Z）": "Redo (Ctrl+Y / Ctrl+Shift+Z)",
    "复制节点（Ctrl+D）：在选中节点右下各一格完整复制一份（内容 / 参数 / 子节点 / 连线照带）":
      "Duplicate node (Ctrl+D): full copy one grid cell down-right of the selected node (content, params, child nodes and wires included)",
    "助手可读写此目录下的文件；留空使用应用默认数据目录": "The assistant can read/write files in this directory; leave empty to use the app default data directory",
    "Enter 发送 · Shift+Enter 换行": "Enter send · Shift+Enter newline",
    "技能 Skills（安装后智能节点可自动发现并使用）": "Skills (agent nodes can discover and use them after install)",
    "聚合模式：所有条目作为独立输入一次运行，输出单个结果": "Aggregate mode: all entries are independent inputs in one run, outputting a single result",
    "尚未保存（指定路径后点击 ▶，预览显示所保存的图像）": "Not saved yet (set a path, then click ▶; preview shows the saved image)",
    "输入任务后点击 ▶ 发送；历史对话将保留在此（只读）": "Enter a task and click ▶ to send; chat history stays here (read-only)",
    "：点击切换查看该次结果，后续节点引用当前选中的尝试内容": ": click to view that result; downstream nodes use the currently selected attempt",
    "当前聚合（合并为一个文件）→ 点击改为批量（逐项保存）": "Currently Aggregate (merge into one file) → click to switch to Batch (save per item)",
    "当前批量（逐项保存）→ 点击改为聚合（合并为一个文件）": "Currently Batch (save per item) → click to switch to Aggregate (merge into one file)",
    "拖拽左侧边缘调整输出面板宽度（← 拉宽 · → 收窄）": "Drag the left edge to resize the output panel (← wider · → narrower)",
    "以下为模型生成该条回复前的思考内容（随对话记录保存）。": "Thinking content generated before this reply (saved with the chat log).",
    "整体缩放（横竖可分别拉伸；成员达到最小尺寸后停止缩放）": "Scale overall (stretch axes independently; stops when a member hits minimum size)",
    "执行(Enter 发送,Shift+Enter 换行)": "Run (Enter send, Shift+Enter newline)",
    "智能能力可读写此目录下的文件；留空使用应用默认数据目录": "Agent capability can read/write files in this directory; leave empty to use the app default data directory",
    "MCP 服务器（连接后智能节点自动获得该服务器的工具）": "MCP servers (agent nodes get this server's tools after connecting)",
    "<a href=\"#\" title=\"已阻止不安全链接\"": "<a href=\"#\" title=\"Blocked unsafe link\"",
    "已阻止不安全链接": "Blocked unsafe link",
    "点击打开": "Click to open",
    "预览": "Preview",
    "Markdown 预览 / 回到编辑": "Markdown preview / back to editing",
    "YAML 阅读器": "YAML Reader",
    "Markdown 阅读器": "Markdown Reader",
    "编辑模式：Ctrl+S 保存": "Editing — press Ctrl+S to save",
    /* Markdown 阅读器 · 所见即所得直接编辑（renderer/app.js buildMdViewerRichEditor /
       mdViewerRichAct / applyMdViewerChrome）：切档按钮、底栏状态与编辑工具栏。 */
    "所见即所得": "WYSIWYG",
    "查看 / 编辑 Markdown 源码": "View / edit the Markdown source",
    "回到所见即所得直接编辑": "Back to WYSIWYG direct editing",
    "源码模式 · Ctrl+S 保存": "Source mode · changes save live (Ctrl+S saves now)",
    "编辑模式：所见即所得 · Ctrl+S 保存":
      "Editing — WYSIWYG · changes save live (Ctrl+S saves now)",
    "链接地址（https://…）": "Link URL (https://…)",
    "链接": "Link",
    "一级标题": "Heading 1",
    "二级标题": "Heading 2",
    "三级标题": "Heading 3",
    "正文段落": "Paragraph",
    "加粗": "Bold",
    "斜体": "Italic",
    "删除线": "Strikethrough",
    "引用": "Quote",
    "无序列表": "Bullet list",
    "有序列表": "Numbered list",
    "行内代码": "Inline code",
    "代码块": "Code block",
    "水平线": "Horizontal rule",
    "编辑并保存此文件": "Edit and save this file",
    "退出编辑": "Exit editing",
    "回到预览（正文已实时保存，不会回退文件）":
      "Back to preview (the body is already saved live; the file is not reverted)",
    "编辑此文件：改动实时保存，Ctrl+S 立即保存":
      "Edit this file: changes save live, Ctrl+S saves immediately",
    "Markdown 编辑器未就绪（app.js mdViewer）":
      "Markdown editor is not ready (app.js mdViewer)",
    "调用方未接受这次改动": "The caller did not accept this change",
    "写回文件": "Write back to file",
    "放弃修改，回到预览": "Discard changes and return to preview",
    " 个标题": " headings",
    "用阅读器打开（Markdown / YAML · 可编辑保存）": "Open in reader (Markdown / YAML · editable)",
    "点击用阅读器打开（Markdown / YAML · 可编辑保存）": "Click to open in reader (Markdown / YAML · editable)",
    "打开该文件节点对应的文件（Markdown / YAML 用应用内阅读器 · 可编辑保存；其余用系统默认方式打开）": "Open this file node's file (Markdown / YAML open in the in-app reader · editable; others open with the system default)",
    "大纲": "Outline",
    "隐藏大纲": "Hide outline",
    "显示大纲": "Show outline",
    "换行": "Wrap",
    "取消自动换行": "Disable wrap",
    "自动换行": "Wrap lines",
    "刷新": "Reload",
    "重新加载文件": "Reload file",
    "复制全文": "Copy all",
    "在文件夹中显示": "Show in folder",
    "拖拽调整大小": "Drag to resize",
    "用 YAML 阅读器打开": "Open in YAML reader",
    "点击用 YAML 阅读器打开": "Click to open in YAML reader",
    "无大纲条目": "No outline entries",
    " 个键": " keys",
    " 行": " lines",
    "行号": "Line",
    "打开": "Open",
    "无法打开链接：": "Cannot open link: ",
    "无法打开路径": "Cannot open path",
    "无法打开路径：": "Cannot open path: ",
    "点击切换查看对应尝试结果，下游节点引用当前选中的尝试内容": "Click to view that attempt's result; downstream nodes use the currently selected attempt",
    "该服务商未填写 API Key（设置 · API/配置）": "This provider has no API Key (Settings · API/Config)",
    "未找到可用文本服务商（请在设置 · API/配置中配置并填写 API Key）":
      "No text provider available (configure one with an API Key in Settings · API/Config)",
    "未找到可用模型（请在设置中选择该服务商的模型）":
      "No model available (pick a model for this provider in Settings)",
    "未找到可用模型（请在节点设置中选择该服务商的模型）":
      "No model available (pick a model for this provider in the node settings)",
    "例如：将输入内容总结为三句话… 输入 @ 引用已连接节点": "e.g. Summarize the input in three sentences… type @ to reference connected nodes",
    "例如：将输入内容总结为三句话… 输入 @ 引用已连接节点 · 输入 / 或 、 呼出技能":
      "e.g. Summarize the input in three sentences… type @ to reference connected nodes · type / or 、 for skills",
    "运行智能任务：模型可读文件 / 联网 / 执行命令后完成": "Run agent task: the model can read files / network / run commands, then finish",
    "智能能力（DeepSeek Harness / dsh）": "Agent capability (DeepSeek Harness / dsh)",
    "当前批量 → 点击改为聚合（所有条目作为独立输入一次运行）": "Currently Batch → click to switch to Aggregate (all entries as independent inputs in one run)",
    "技能名（kebab-case，如 pdf-summary）": "Skill name (kebab-case, e.g. pdf-summary)",
    "例如：赛博朋克城市夜景… 输入 @ 引用已连接节点/参考图": "e.g. Cyberpunk city at night… type @ to reference connected nodes/reference images",
    "描述任务…（Enter 换行，Ctrl+Enter 发送）": "Describe the task… (Enter newline, Ctrl+Enter send)",
    "任务完成音效（任何一件任务跑完 → 一声短促的「叮咚」；全部完成也是同一声，不再额外响一次）":
      "Task completion sound (a short “ding-dong” the moment any task finishes; the last task gets that same single chime, no extra one)",
    "完成音效音量（只有一个音量档；0 = 静音）":
      "Completion sound volume (a single volume tier; 0 = silent)",
    /* 设置 · 智能能力 · 子代理（委派策略，写进 cordis.yml 的 subagent* 8 行，见 dsh-agent-policy.js） */
    "子代理（委派）": "Subagents (delegation)",
    "子代理嵌套深度（0 = 禁止委派）": "Subagent nesting depth (0 = delegation off)",
    "0 · 禁止委派（模型侧不再有委派工具）": "0 · Delegation off (no delegation tool reaches the model)",
    "1 · 只允许一层（默认）": "1 · One level only (default)",
    "2 · 允许两层": "2 · Allow two levels",
    "允许子代理委派（总开关：取消后模型看不到任何委派工具）": "Allow subagent delegation (master switch: unchecking hides every delegation tool from the model)",
    "允许后台并行委派（取消后子代理只在前台同步跑，一次一个）": "Allow background parallel delegation (unchecked: subagents run in the foreground, one at a time)",
    "允许 fork 型子代理（复制当前上下文另起一个子会话）": "Allow fork-type subagents (copy the current context into a child session)",
    /* 设置 · 智能能力 · 上下文压缩（写进 cordis.yml 的 compaction-basic 行，见 dsh-compact-policy.js） */
    "上下文压缩": "Context compaction",
    /* 档位文案口径 = 「档位名 · 上下文阈值」两截，不写解释性长句（三处入口共用） */
    "低 · 150k": "Low · 150k",
    "中 · 300k": "Medium · 300k",
    "晚 · 450k": "Late · 450k",
    "自定义": "Custom",
    "自定义触发线": "Custom trigger",
    "（单位：token，可填 100k – 500k；到这个数就压，与窗口大小无关）": "(tokens; 100k – 500k; compaction happens at this count, whatever the window size)",
    "自定义触发线要填 100k – 500k 之间的整数。": "The custom trigger must be an integer between 100k and 500k.",
    "自定义触发线已更新（下一个新会话生效）": "Custom trigger updated (takes effect in the next new session)",
    /* 助手栏「上下文压缩」（思考强度下一行 · 本次需求；与上面那一组同一份值） */
    "上下文压缩时机：上下文涨到设定的 token 数时，把较早的对话收成摘要，保留最近一段原文；「关闭」= 不自动压缩（仍保留额度报满时的自动恢复）": "When to compact the context: once the context reaches the configured token count, condense older conversation into a summary and keep the most recent exchange verbatim; Off = no automatic compaction (recovery when the provider reports the window full is still kept)",
    "关闭 · 不自动压缩长会话": "Off · do not compact automatically",
    "上下文压缩已关闭（下一个新会话生效）": "Context compaction turned off (takes effect in the next new session)",
    "上下文压缩时机已更新（下一个新会话生效）": "Compaction timing updated (takes effect in the next new session)",
    /* 压缩后的大小（本次需求）：保留的最近原文 / 摘要输出上限，两个数值框共用这三条词条 */
    "保留原文": "Kept transcript",
    "摘要上限": "Summary cap",
    "（单位：token；留空 = 跟随档位默认；超过触发线时按触发线夹取）": "(tokens; leave empty to follow the tier default; clamped below the trigger line when larger)",
    "（单位：token；留空 = 跟随档位默认；摘要真被截断时压缩会报错）": "(tokens; leave empty to follow the tier default; a summary that really gets truncated makes compaction fail)",
    "保留原文要填 4K – 128K 之间的整数（留空 = 跟随档位）。": "Kept transcript must be an integer between 4K and 128K (empty = follow the tier).",
    "摘要上限要填 4K – 256K 之间的整数（留空 = 跟随档位）。": "Summary cap must be an integer between 4K and 256K (empty = follow the tier).",
    "压缩后大小已更新（下一个新会话生效）": "Compacted size updated (takes effect in the next new session)",
    "已跟随档位默认（下一个新会话生效）": "Following the tier default again (takes effect in the next new session)",
    "剩下的上文都在保留量之内，没有可压缩的内容": "The remaining context is all within the kept transcript, so there is nothing to compact",
    /* 设置 · 智能能力：精简工具负载（工具可见集裁剪，见 docs/codex-agent-benchmark.md） */
    "精简工具负载（不注册「应用操作 / 识图子代理」等可选工具，每步少发约 4.7K 字符；下一轮运行生效）": "Lean tool payload (do not register optional tools such as app control / vision subagent; about 4.7K fewer characters per step; takes effect on the next run)",
    /* 设置 · 智能能力：联网搜索（DeepSeek 服务端工具，见 docs/deepseek-web-tools-probe.md） */
    "联网搜索（DeepSeek 服务端工具）": "Web search (DeepSeek server-side tools)",
    "当前服务商「{name}」不走 DeepSeek 官方协议，声明这两条工具会被上游拒绝，所以这里不可用；换成 DeepSeek 官方或 MTNode 中转即恢复。": "\"{name}\" does not speak the official DeepSeek protocol and would reject these two tool declarations, so this is unavailable here; switch back to DeepSeek official or the MTNode relay to enable it.",
    "（未选择）": "(none selected)",
    /* 会话 · 助手消息的服务端工具扩展块（联网搜索 / 阅读链接的执行账本与引用来源） */
    "联网搜索": "Web search",
    "搜索 {n} 次": "{n} searches",
    "阅读链接 {n} 次": "{n} pages read",
    "深度搜索（思考模式）": "Deep search (thinking mode)",
    "执行中…": "running…",
    "搜索词：": "Queries: ",
    "阅读链接：": "Pages: ",
    "参考来源": "Sources",
    "+{n} 条": "+{n} more",
    /* 设置 · 智能能力：开发者工具（会话右栏「运行轨迹」View · renderer/app-trajectory.js） */
    "开发者工具（会话右栏「运行轨迹」视图：逐步看思考 / 正文 / 工具调用，工具调用可展开详情）": "Developer tools (a Run trajectory view in the session's right column: step through thinking / reply / tool calls, with expandable tool details)",
    "输入消息…（Enter 换行，Ctrl+Enter 发送）": "Enter a message… (Enter newline, Ctrl+Enter send)",
    "以下为模型运行时的思考内容（仅保留在内存中，不写入存档）。": "Thinking content during the model run (kept in memory only; not written to the archive).",
    "由拆分节点生成的只读节点：标题为原批次项名，内容为该项内容": "Read-only node created by a Split node: title is the original batch item name, content is that item",
    "智能会话：全屏 agent 会话画布（等于常驻的智能任务）": "Agent session: full-screen agent session canvas (a persistent agent task)",
    "npm 镜像 registry.npmmirror.com": "npm mirror registry.npmmirror.com",
    "开启批量模式：以多个「标题+内容」条目运行，下游自动批量处理": "Enable batch mode: run with multiple \"title+content\" entries; downstream processes as a batch automatically",
    "描述任务…（Enter 发送，Shift+Enter 换行）": "Describe the task… (Enter send, Shift+Enter newline)",
    "描述任务…（Enter 发送，Shift+Enter 换行；输入 / 呼出技能）":
      "Describe the task… (Enter send, Shift+Enter newline; type / for skills)",
    "描述任务…（Enter 换行，Ctrl+Enter 发送；输入 / 呼出技能）":
      "Describe the task… (Enter newline, Ctrl+Enter send; type / for skills)",
    "描述任务…（输入 / 呼出技能，@ 引用已连接节点）":
      "Describe the task… (type / for skills, @ to reference connected nodes)",
    "任务（输入 / 呼出技能 · @ 引用输入节点）":
      "Task (type / for skills · @ to reference inputs)",
    "输入消息…（Enter 发送，Shift+Enter 换行）": "Enter a message… (Enter send, Shift+Enter newline)",
    "图像 · Stability AI（v2beta core）": "Image · Stability AI (v2beta core)",
    "YAML 解析已关闭：仅显示原始内容 · 点击恢复为批量条目": "YAML parsing is off: showing raw content only · Click to restore as batch entries",
    "模型列表，逗号分隔，如 gpt-4o-mini, gpt-4o": "Model list, comma-separated, e.g. gpt-4o-mini, gpt-4o",
    "提示词 Prompt（@ 引用输入节点 · 输入内容自动附加）": "Prompt (@ to reference input nodes · input is attached automatically)",
    "提示词 Prompt（@ 引用输入节点 · 输入 / 呼出技能）": "Prompt (@ to reference input nodes · type / for skills)",
    "未配置 API Key（请在「设置 · API/配置」中填写）": "No API Key configured (fill it in \"Settings · API/Config\")",
    "在线浏览:线上目录(插件 / 技能 / MCP),可安装与卸载": "Browse online: online catalog (Plugins / Skills / MCP), install and uninstall",
    "组：把选中的节点组成一个组（快捷键 G）；选中组后再次点击解散": "Group: group selected nodes (shortcut G); click again when a group is selected to ungroup",
    "从剪贴板读取 YAML（field=标题，内容=内容）并写入条目": "Read YAML from clipboard (field=title, content=content) and write as entries",
    "文本 · OpenAI 兼容（chat/completions）": "Text · OpenAI-compatible (chat/completions)",
    "</b> 及其全部本地数据文件（含节点图像资产）。此操作不可恢复。": "</b> and all of its local data files (including node image assets). This cannot be undone.",
    "模型正在思考，内容流式显示中…（模型支持思考时自动出现此弹窗入口）": "The model is thinking; content is streaming… (this popup entry appears automatically when the model supports thinking)",
    "输入下一条指令…（Enter 发送，Shift+Enter 换行）": "Enter the next instruction… (Enter send, Shift+Enter newline)",
    "文件参考：导入文本文件内容到本节点": "File reference: import a text file into this node",
    "），Base64 会明显膨胀，建议改用「导出为文件」以保证完整可靠。": "), Base64 will expand significantly; use \"Export as file\" instead for a complete, reliable copy.",
    "运行：把输入图像按网格（行×列）切割成 GIF 帧动画，支持透明色键": "Run: slice the input image on a grid (rows×cols) into a GIF frame animation; chroma key supported",
    "MTNode 主页": "MTNode homepage",
    "框选模式：开启后左键拖拽框选节点（也可随时按住 Ctrl+左键 框选）": "Marquee mode: when on, drag with left button to select nodes (or hold Ctrl+left-click anytime)",
    "选择导入方式：从 .mtnodes 文件，或粘贴 Base64 内容。": "Choose import method: from a .mtnodes file, or paste Base64 content.",
    "点击 ▶ 将输入图像按网格均匀切割为 GIF 帧动画（依次行、从左到右）": "Click ▶ to slice the input image evenly on a grid into a GIF frame animation (row by row, left to right)",
    "运行智能任务：提示词成为任务，模型可读文件 / 联网 / 执行命令后完成": "Run agent task: the prompt becomes the task; the model can read files / network / run commands, then finish",
    "点击切换查看对应尝试的结果，<b>下游节点引用当前选中的尝试内容</b>。": "Click to view that attempt's result; <b>downstream nodes use the currently selected attempt</b>.",
    "该节点已连接输入：内容只读，自动继承输入内容（符合 YAML 则转为批量）": "This node has connected input: content is read-only and inherited automatically (valid YAML becomes a batch)",
    "文本节点（直接写文字 / 路径）": "Text node (write text / a path directly)",
    "；本节点自己写的正文不参与取值": "; text written in this node does not take part in value resolution",
    "本节点正文不参与取值（已连入线 = 继承态）：断开入线才用正文，或先让上游出值": "This node's own text does not take part in value resolution (an inbound wire puts it in inherit mode): disconnect that wire to use the text, or let the upstream produce a value first",
    "继承态下节点正文只作历史保留，下游拿到的是上游的值（上游为空就是空）": "In inherit mode the node's own text is kept only as history; downstream gets the upstream value (empty upstream means empty)",
    "改用正文（断开入线）": "Use own text (disconnect the inbound wire)",
    "断开连进本节点的线：本节点回到「用自己写的正文」，下游立刻能取到它（可 Ctrl+Z 撤销）": "Disconnect the wire(s) feeding this node: it goes back to \"use its own text\" and downstream gets that value right away (Ctrl+Z to undo)",
    "已断开入线：本节点改为使用自己写的正文（Ctrl+Z 可撤销）": "Inbound wire disconnected: this node now uses its own text (Ctrl+Z to undo)",
    "固化": "Freeze",
    "固化当前内容：把继承到的内容写进本节点并切断输入，回到普通输入节点模式（可 Ctrl+Z 撤销）": "Freeze the current content: write the inherited content into this node, cut its input, and return to a normal input node (Ctrl+Z to undo)",
    "已固化：继承到的内容已写入本节点，输入已切断（Ctrl+Z 可撤销）": "Frozen: the inherited content is now written into this node and its input is cut (Ctrl+Z to undo)",
    "上游还没有可固化的内容：等它出值后再试": "Upstream has no content to freeze yet: wait until it produces a value and try again",
    "上游内容与本节点类型不符，无法固化（可换成对应的输入节点）": "The upstream content does not match this node type and cannot be frozen (switch to the matching input node)",
    "入参没取到值（": "Input parameter(s) got no value (",
    " 个）：": "): ",
    "参数「{p}」没取到值：来源文本节点「{s}」挂着上游连线（继承态），它自己写的正文不参与取值 —— 请断开这根入线用正文，或先让上游出值": "Parameter \"{p}\" got no value: the source text node \"{s}\" has an inbound wire (inherit mode), so the text written in it does not take part in value resolution — disconnect that wire to use the text, or let the upstream produce a value first",
    "参数「{p}」没取到值：来源「{s}」暂时没有输出（上游还没跑或结果为空）": "Parameter \"{p}\" got no value: the source \"{s}\" has no output yet (upstream not run, or its result is empty)",
    "参数「{p}」没取到值：来源{kl}「{s}」自己还没有内容（没有上游可等，先给它填上内容 / 选好文件）": "Parameter \"{p}\" got no value: the source {kl} \"{s}\" has no content yet (there is no upstream to wait for — give it content / pick a file first)",
    "输出文件路径（批量模式下自动生成 {文件名}_{输入节点标题} 系列文件）": "Output file path (in batch mode, generates {filename}_{input node title} series files automatically)",
    "MTNode AI工作站 · MTNode AI Orchestrator": "MTNode AI Orchestrator",
    "<div class=\"dsh-plugin-empty\">插件列表不可用（": "<div class=\"dsh-plugin-empty\">Plugin list unavailable (",
    "尺寸 Size（gpt-image-2-vip · auto 或 30 档）": "Size (gpt-image-2-vip · auto or 30 presets)",
    "描述任务…（Enter 换行，Ctrl+Enter 发送；/ 开头输入命令）": "Describe the task… (Enter newline, Ctrl+Enter send; / to start a command)",
    "添加自定义在线源(插件搜索接口 / jsDelivr repo),以标签切换": "Add a custom online source (plugin search API / jsDelivr repo), switch with tabs",
    "添加自定义在线源（MTNode catalog.json / npm search / jsDelivr），以标签切换": "Add a custom online source (MTNode catalog.json / npm search / jsDelivr), switch with tabs",
    "描述任务…（Enter 发送，Shift+Enter 换行；/ 开头输入命令）": "Describe the task… (Enter send, Shift+Enter newline; / to start a command)",
    "输入变化时自动保存（批量 = 每条目一个文件，YAML 项 = 输入节点标题）": "Auto-save on input change (batch = one file per entry; YAML item = input node title)",
    "未配置带 API Key 的文本服务商（设置 · API/配置 → 模型服务）": "No text provider with an API Key configured (Settings · API/Config → Model services)",
    "【压缩任务】把以下对话压缩为一段简明摘要,保留任务目标、关键结论与未完成事项:\n\n": "[Compact task] Compress the following conversation into a concise summary, keeping the goal, key conclusions, and unfinished items:\n\n",
    "响应无图像数据（请检查自定义接口返回格式：{image: url|base64}）": "Response has no image data (check the custom API return format: {image: url|base64})",
    "APIs/Config 全局配置：API Key 与接口地址，所有模型节点自动读取": "APIs/Config global settings: API Key and endpoint; all model nodes read them automatically",
    "例如：读取 E:\\素材 下的全部 txt 并汇总成大纲，保存为 summary.md": "e.g. Read all txt files under E:\\assets and summarize into an outline, save as summary.md",
    "图像 · OpenAI 兼容（images/generations / edits）": "Image · OpenAI-compatible (images/generations / edits)",
    "」？\n\n该操作不可撤销，会话记录将全部丢失。关联的智能任务节点会保留（断开会话关联）。": "\"?\n\nThis cannot be undone; all session history will be lost. Linked agent-task nodes are kept (session link is broken).",
    "导出画布：把当前画布（含图像等资产）打包为 .mtnodes 文件，可迁移到其他电脑": "Export canvas: pack the current canvas (including image assets) into a .mtnodes file, which you can move to another computer",
    "多次尝试：并行运行 N 次（1-10）。N>1 时输出面板出现 1..N 方块 Tab，": "Multi-attempt: run N times in parallel (1-10). When N>1, 1..N square tabs appear on the output panel,",
    "多次尝试：并行运行 N 次（1-10）。N>1 时输出下方出现 1..N 方块 Tab，": "Multi-attempt: run N times in parallel (1-10). When N>1, 1..N square tabs appear below the output,",
    "当前模型按默认可直接识图；若调用报错提示不支持图片输入（未添加多模态模型），请在「设置 → 模型服务」添加支持识图的模型（DeepSeek 官方默认的 deepseek-flash 即可识图），或为该服务商勾选「支持视觉」": "The current model is assumed to read images by default; if the call fails saying image input is unsupported (no multimodal model added), add a model that supports images in \"Settings → Model services\" (DeepSeek Official's default deepseek-flash reads images) or tick \"Supports vision\" for that provider",
    "当前模型不支持图片输入": "The current model does not support image input",
    "设置后,本画布创建的所有智能节点都固定使用该工作目录(节点内只读);留空则每个节点单独设置": "Once set, all agent nodes created on this canvas use this working directory (read-only inside the node); leave empty to set each node separately",
    "「文本处理节点转智能节点」已移除，不能由参数开启（只保留旧节点原状）": "Converting a text-processing node into an agent node has been removed; it cannot be enabled via params (existing nodes keep their state)",
    "</b> 个节点组成一个组（快捷键 G）。组标题仅用于显示；点击组框可整体移动 / 缩放 / 删除。": "</b> nodes into a group (shortcut G). The group title is display-only; click the group box to move / scale / delete it as a whole.",
    "文件方式适合含图像或体积较大的画布；Base64 适合纯文本小画布，可复制到剪贴板后粘贴到另一台客户端。": "File export is better for canvases with images or large size; Base64 is better for small text-only canvases—copy to the clipboard and paste into another client.",
    "参数（空格分隔，如 -y @modelcontextprotocol/server-filesystem）": "Args (space-separated, e.g. -y @modelcontextprotocol/server-filesystem)",
    "确认后将一直使用该供应商 / 模型处理本节点的图像任务（在节点 API 面板更换供应商或模型后重新询问）。": "After confirming, this provider / model will always be used for this node's image tasks (you will be asked again if you change the provider or model in the node's API panel).",
    "<div class=\"dsh-plugin-empty\">安装中（需要联网，可能需要几分钟）…</div>": "<div class=\"dsh-plugin-empty\">Installing (needs network; may take a few minutes)…</div>",
    "这是<b>智能会话</b>画布:可读文件 / 联网 / 执行命令，也可修改当前画布（会弹窗确认，拒绝即停止）。画布上的智能节点不能改图。直接描述你要完成的任务即可。":
      "This is an <b>agent session</b> canvas: the model can read files / network / run commands, and can edit the current canvas (asks for confirm; reject stops the run). Canvas agent nodes cannot edit the graph. Just describe the task you want done.",
    "检测到图像输入，但已保存的服务商都没有视觉模型；请在「模型服务」添加支持图像的服务商（如 opencode 等）并选择其视觉模型": "Image input detected, but none of the saved providers have a vision model; in \"Model services\" add a provider that supports images (e.g. opencode) and select its vision model",
    "\n在任务描述中用 @标题 引用图像；运行时会自动使用视觉模型（DeepSeek 官方用 deepseek-flash 识图，也可改用其它支持识图的服务商）": "\nIn the task description, use @title to reference images; a vision model is used automatically at runtime (DeepSeek Official's deepseek-flash reads images; another vision-capable provider works too)",
    "并行运行 <b>N</b> 次该节点（N 为 1-10 的整数）。N &gt; 1 时：运行后输出面板（Output 下一行）出现 <b>1..N 方块 Tab</b>，": "Run this node <b>N</b> times in parallel (N is an integer from 1-10). When N &gt; 1: after running, the output panel (the row below Output) shows <b>1..N square tabs</b>,",
    "命令:/new 新会话 · /compact 压缩上文 · /plan 规划模式 · /rename 标题 · /export 导出会话 · /permissions 查看权限预设": "Commands: /new new session · /compact compact context · /plan plan mode · /rename title · /export export session · /permissions view permission preset",
    "纯净模式": "Pure mode",
    "纯净": "Pure",
    /* 本轮口径：纯净模式 = 提示词清零 + 只摘 MTNode 自己注入的工具（画布 / 数据库 /
       浏览器 / 识图子代理…），引擎自带的读写 / 命令 / 联网 / read_image 识图照常可用
       （工具面由 dsh/gateway/tool-visibility.mjs 的 PURE_DROP_TOOLS 收口，见
       plugins/tool-restrict-plugin.mjs 的 restrict({ deny })）。会话栏与助手栏同一套词条。 */
    "纯净模式：移除全部 system prompt、技能清单与运行时上下文，摘掉 MTNode 与重型编排工具，仅保留核心基础能力（读写 / 命令 / 联网 / 识图）": "Pure mode: removes all system prompts, skill catalog, and runtime context, and drops MTNode and heavy orchestration tools, keeping only core basic capabilities (read / write / shell / web / image reading)",
    "纯净模式：开启中，点击关闭（MTNode 工具已摘，模型自带能力保留）": "Pure mode: ON — click to turn off (MTNode tools removed, the model's own tools kept)",
    "纯净模式：开启中，点击关闭": "Pure mode: ON — click to turn off",
    "与画布无关": "Canvas-free",
    "与画布无关：该会话不注册任何画布与应用工具（读图 / 改图 / 应用操作都不发），省 token；需要改画布时先关掉它": "Canvas-free: this session registers no canvas or app tools (no canvas read / graph edit / app actions), saving tokens; turn it off first when you do need canvas edits",
    "与画布无关：开启中，点击关闭（本会话不注册任何画布与应用工具）": "Canvas-free: ON — click to turn off (this session registers no canvas or app tools)",
    "自动续跑": "Auto-continue",
    "自动续跑已关": "Auto-continue off",
    "自动续跑：本轮完成且目标未达成、还有下一步时自动接着跑（不打断你，随时可关）": "Auto-continue: when a round finishes but the goal is not met and there is a next step, the session keeps working on its own (it never interrupts you; turn it off any time)",
    "自动续跑已关闭：本轮跑完就停，等你下一条消息": "Auto-continue is off: the session stops when this round finishes and waits for your next message",
    "自动续跑已开启（不再自动追轮）": "Auto-continue is on",
    "自动续跑已关闭（本轮跑完就停）": "Auto-continue is off (the session stops when this round finishes)",
    "自动续跑已到安全上限（": "Auto-continue hit its safety cap (",
    " 轮），已停下；确需继续请再发一句。": " rounds) and stopped; send one more message if you really want it to continue.",
    /* 会话「显示思考」（本次需求：原四档「工作步骤展示」在会话里收回成模式菜单第三枚
       开关，见 app-assist.js agentModeEntryOf("think")）：
       关掉只影响渲染（思考段根本不建 DOM），思考内容照旧随消息存档（不删不裁）。 */
    "显示思考": "Show thinking",
    "关闭后这条会话里整条不显示模型的思考（不是折叠，是真的不出现）；思考内容仍随消息存档，随时可再打开": "Turning it off hides the model's thinking entirely in this session (not collapsed — simply not rendered); the thinking text is still archived with the message and can be shown again any time",
    "显示思考：开启中，点击隐藏这条会话里的模型思考（整条不显示）": "Show thinking: ON — click to hide the model's thinking in this session (not rendered at all)",
    "显示思考：已关闭，点击重新显示这条会话里的模型思考": "Show thinking: OFF — click to show the model's thinking in this session again",
    /* 「模式」菜单每一行都是**整行可点**（点标签 / 说明与点开关同一件事），
       行 tooltip 末尾挂这一句说明；构件与挂法见 app-assist.js buildAgentModeMenu
       里的 paintRowTitle（回归：test/smoke-mode-row-click.js）。 */
    "点击整行也可切换": "Clicking anywhere on the row switches it too",
    "简洁": "Compact",
    "标准": "Standard",
    "详细": "Detailed",
    "完全展开": "Fully expanded",
    "工作步骤展示（新会话默认档位：简洁 = 不显示思考 / 标准 / 详细 / 完全展开 = 思考与工具卡都默认摊开；工具调用一律按时间线内联、不收纳；每会话还可在输入区「模式」菜单里用「显示思考」开关单独隐藏 / 显示思考）": "Working-step display (default level for new sessions: Compact = no thinking / Standard / Detailed / Fully expanded = thinking and tool cards both open; tool calls are always shown inline in timeline order and never bundled away; each session can still use the Modes menu's Show thinking toggle to hide / show thinking on its own)",
    /* ── 会话流标记（本次需求 · 对齐上游 dsh 0.2.0-rc.2 的会话可视化）──────────
       工具卡片标题（上游 conversation 命名空间 tool.title.*） */
    "读取": "Read",
    "读取图片": "Read image",
    "写入": "Write",
    "运行命令": "Run command",
    "搜索文件内容": "Search file contents",
    "查找文件": "Find files",
    "网页搜索": "Web search",
    "网页获取": "Web fetch",
    "更新计划": "Update plan",
    "子智能体": "Subagent",
    /* ── 工具卡片标题 · 非 dsh 工具（本次需求）──────────────────────────────
       不是 dsh 引擎自带的那些工具：MTNode 自有（画布 / 应用 / 识图 / 数据库 / 事实库 /
       素材库 / 长任务状态 / 会话自己的浏览器，注册在 dsh/gateway/*-plugin.mjs）与
       被 MTNode 接管的引擎工具（提问 / 目标 / 子代理 / 后台任务）。卡片上换工具库紫，
       见 renderer/css/dsh.css 的 .dsh-tool-chip.t-custom；「读取画布」「读取图片」
       「更新计划」「子智能体」「AI 事实库」「素材库」几键表内已有，直接复用。 */
    "询问用户": "Ask user",
    "画布应用": "Canvas app",
    "编辑画布": "Edit canvas",
    "数据库查询": "Database query",
    "长任务状态": "Long-task state",
    "浏览器启动": "Browser launch",
    "浏览器快照": "Browser snapshot",
    "浏览器导航": "Browser navigate",
    "浏览器点击": "Browser click",
    "浏览器输入": "Browser type",
    "浏览器按键": "Browser key",
    "浏览器取值": "Browser eval",
    "浏览器等待": "Browser wait",
    "浏览器截图": "Browser screenshot",
    "浏览器标签页": "Browser tabs",
    "浏览器网络": "Browser network",
    "浏览器求助": "Browser help",
    "浏览器释放": "Browser release",
    "建目标": "Create goal",
    "读目标": "Get goal",
    "改目标": "Update goal",
    "派生子智能体": "Fork subagent",
    "列出子智能体": "List agents",
    "发消息": "Send message",
    "中断子智能体": "Interrupt subagent",
    "列出后台任务": "List jobs",
    "读取后台任务": "Read job output",
    "终止后台任务": "Kill job",
    "调试应用窗口": "Debug app window",
    "反查会话": "Recall session",
    /* 工具卡片标题 · **运行时才生成的名字**（任务 3/8 · renderer/app-assist.js 的
       DSH_TOOL_TITLE_RULES 尾巴那三条；取名规则与来源见 docs/tool-names.md）：
       · 重后端注册中心 = br_admin，注册中心自己的管理入口（app-tools.js backendAdminDescriptor
         key 固定 br:__admin__，恒存在，不属于任何登记项）；
       · 本机后端工具 = br_<id>，注册中心里已登记的本机重后端（主进程 backend-registry-store.js
         的 toolNameOf：br_ 前缀 = backend registry，id 里的非 ASCII 压成 _，故名字不可逆推）；
       · 用户工具节点 = mtnode_tool_<base>_<hash>，画布工具节点与工具库 always 条目
         （app-tools.js agentToolAsciiName：人写的工具名转 ASCII 截 24 字符 + djb2 后 5 位）。
       原始 ASCII 工具名不进界面标题（只留在 hover 与 dataset.toolName 上供排查）。 */
    "重后端注册中心": "Backend registry",
    "本机后端工具": "Local backend tool",
    "用户工具节点": "User tool node",
    /* 工具卡片标题 · 收尾补齐（本次热修 · 用户反馈药丸显示裸 skill / working_directory）：
       DSH_TOOL_TITLE_RULES 里新补的那几条规则，label 全在这里给英文。
       「工作目录」表内已有（Working directory），直接复用，不再登记以免覆盖旧译文。 */
    "加载技能": "Load skill",
    "运行工作流": "Run workflow",
    "生成字幕": "Generate subtitles",
    "开发态自验": "Dev-mode self-check",
    "项目清单": "Project manifest",
    "媒体生成": "Generate media",
    "运行画布": "Run canvas",
    "用户工具库": "User tool library",
    "外部会话": "External session",
    "读取媒体": "Read media",
    "截屏标注": "Screenshot markup",
    /* ── 重后端注册中心 · 面板界面（本次需求 · renderer/app-backend-registry.js）──────
       面板标题「重后端注册中心」与工具名两键（重后端注册中心 / 本机后端工具）见上，这里补
       面板自身的状态标签、详情字段、表单与提示语：这批键此前只在代码里被 I18n.t 引用、
       EN 抽屉里没有译文，EN 界面整块回中文。
       边界：**只翻界面文案**。登记项里的 name / desc / 命令 / 路径 / 时间 / 端口都是用户登记
       的数据（或主进程回显），原样显示，不翻译 —— 别把 it.name 之类的值也塞进 I18n.t。
       状态标签的取值见 BR_STATE_TXT / brStateLabel()（切语言后跟着变）。 */
    "启动中": "Starting",
    "异常": "Error",
    "接管": "Adopted",
    "免启动": "No launch needed",
    "＋ 登记工具": "+ Register tool",
    "手动登记一个本机工具（也可以让 Agent 自己登记）":
      "Register a local tool by hand (an agent can register one too)",
    "登记一个本机工具": "Register a local tool",
    "保存登记": "Save registration",
    "已登记：": "Registered: ",
    "注册中心安装": "Installed by the registry",
    "接管本机已有": "Adopted an existing local service",
    "详情 / 调用 / 日志": "Details / call / log",
    "编辑：": "Edit: ",
    "卸载：": "Uninstall: ",
    "确认卸载": "Uninstall",
    "停服务 + 删登记；磁盘文件要勾选才删":
      "Stops the service and removes the registration; files on disk are deleted only when you tick the box",
    "默认只做两件事：停掉服务、删掉这条登记。磁盘文件不动 —— 有些工具装在共享目录里，删了会连累别的东西。":
      "Only two things happen by default: the service is stopped and this registration is removed. Files on disk stay put — some tools live in shared folders, and deleting them would break other things.",
    "同时删除磁盘目录：": "Also delete the disk folder: ",
    "这条登记没有记录安装目录，磁盘文件不会被删":
      "This registration has no install folder recorded, so nothing on disk will be deleted",
    /* 注册中心详情浮层那一格叫「后端安装目录」——**不能**用裸词条「安装目录」：
       那是插件详情浮层摘掉目录行时一并删掉的键（test/smoke-plugin-root.js 钉着它
       不许再以键的形态出现，否则会被后来者当成活词条复用；注释里也不写那个键）。 */
    "后端安装目录": "Backend install folder",
    "登记": "Registered",
    "调用方式": "Call",
    /* 详情浮层 / 表单字段标签（「状态」「来源」「互斥」「端口」「更新」「启动」「命令」
       「描述」等键表内已有，复用，不再重复登记以免覆盖旧译文） */
    "形态": "Form",
    "HTTP 常驻服务": "HTTP service (long-running)",
    "一次性命令行": "One-shot CLI",
    "none（不参与互斥）": "none (no mutual exclusion)",
    "id（字母/数字/. _ -）": "id (letters/digits/. _ -)",
    "WhisperX 词级对齐": "WhisperX word alignment",
    "安装 / 工作目录": "Install / working folder",
    "端口范围": "Port range",
    "健康检查路径": "Health-check path",
    "调用路径": "Call path",
    "baseUrl（接管已在跑的服务时填）": "baseUrl (fill in when adopting an already-running service)",
    "命令（一行一段；http 可用 {port} {dir}，cli 可用 {参数名}）":
      "Command (one segment per line; HTTP may use {port} {dir}, CLI may use {argname})",
    "工具描述（Agent 靠它判断什么时候用这个工具）":
      "Tool description (the agent uses it to decide when to call this tool)",
    "选择…": "Choose…",
    "参数表（JSON 数组：名称 / 类型 / 是否必填 / 说明）":
      "Parameter table (JSON array: name / kind / required / description)",
    "参数表不是合法 JSON：": "Parameter table is not valid JSON: ",
    "参数（JSON 对象，键与参数名一致）": "Arguments (JSON object; keys must match the parameter names)",
    "调用参数（JSON 对象；http 会以 JSON body 发出）":
      "Call arguments (JSON object; HTTP sends it as the JSON body)",
    "调用参数 JSON（按登记的参数表填）": "Call arguments JSON (fill in per the registered parameter table)",
    "调用一次": "Call once",
    "调用中…": "Calling…",
    "参数不是合法 JSON：": "Arguments are not valid JSON: ",
    "看日志": "View log",
    "（没有日志）": "(no log)",
    "看留痕": "View audit trail",
    "（没有留痕）": "(no audit trail)",
    "已停止：": "Stopped: ",
    "还没有登记任何工具。Agent 在任务里需要什么就装什么，装完会登记到这里（全程留痕）；你也可以点右上角「＋ 登记工具」手动加入一个。这一栏为 0 是正常的 —— 它只放 Agent 现场登记的额外后端。":
      "No tools registered yet. An agent installs whatever a task needs and registers it here (fully audited); you can also click “+ Register tool” at the top right to add one by hand. Zero here is normal — this block only holds the extra backends an agent registered on the spot.",
    /* 工具卡片：准备态 / 停停止 / diff 统计 / diff 折叠（「失败」「编辑」「已完成」
       「工具调用」「标准」等键表内已有，直接复用，不再重登记一份以免覆盖旧译文） */
    "正在准备内容 {n} KB": "Preparing content {n} KB",
    "已停止": "Stopped",
    "本次改动：新增 {a} 行，删除 {r} 行": "This change: {a} added, {r} removed",
    "… 其余 {n} 行": "… {n} more lines",
    "收起差异": "Collapse diff",
    /* 轨迹检查器（本次需求）：详情栏可拖宽 + 编辑类事件同款 diff / 参数折叠 */
    "按住左右拖 = 调整详情栏宽度（向左拖变宽 · 双击复位）": "Drag left/right to resize the details pane (drag left to widen · double-click to reset)",
    "文件改动": "File changes",
    "点一下展开原始参数": "Click to expand the raw arguments",
    /* 上下文注入行（上游 message.contextInjection / toolAdded / toolRemoved…） */
    "上下文注入": "Context injection",
    "已添加工具：": "Tool added: ",
    "；已移除工具：": "; tool removed: ",
    "新增 {n} 个工具": "{n} tools added",
    "已移除工具：": "Tool removed: ",
    " · ": " · ",
    "移除 {n} 个工具": "{n} tools removed",
    "新增 {a} 个，移除 {r} 个": "{a} added, {r} removed",
    "上下文发生了变化（工具集增删）。普通上下文注入与系统提示按上游口径不显示。": "The context changed (tools added or removed). Plain context injection and the system prompt stay hidden, matching upstream.",
    /* 轮次过程折叠行（上游 message.turnProcess.*；「已完成」表内已有，复用） */
    "，用时 ": ", took ",
    "{n} 次工具调用": "{n} tool calls",
    "展开 / 收起这一轮的过程（思考与工具调用）": "Expand / collapse this round's process (thinking and tool calls)",
    /* 过程折叠条（本次需求 · 一轮折叠时保留最后的总结回应，见 app-assist.js 的 histProc*）：
       一轮的结论那一行折叠时，过程收成这一行摘要条，最终答复全文留在条下方。
       数字项各自一句词条（拿不到的项整句不出现），逗号那一枚「 · 」表内已有。 */
    "过程": "Process",
    "{n} 步": "{n} steps",
    "思考 {n} 字": "Thinking: {n} chars",
    "用时 {n}": "Took {n}",
    "点击展开过程": "Click to expand the process",
    /* 输入区标记（本次需求 · 上游 ContextMeter 与 QueueDock 的两段分区） */
    "剩余 ": "Remaining ",
    " tok（点开看用量分布）": " tok (click for the usage breakdown)",
    "已插话 · 待本轮下一步生效": "Steered · takes effect at this round's next step",
    /* 会话头部的 View 标签（本次需求 · 上游 conversation.view 环的「对话 / 轨迹」）
       ——「对话」表内已有（Chat），这里只补「轨迹」 */
    "轨迹": "Trajectory",
    /* 会话第三栏「改动」（本次需求 · renderer/app-changes.js）：本会话对所有文件的所有改动，
       一项 = 一个被改过的文件（同一文件的多笔合并成一项），右侧列该文件的历次 diff 片段。 */
    "改动": "Changes",
    "共 {n} 次": "{n} edits",
    "昨天 {t}": "Yesterday {t}",
    "左侧选一个文件": "Pick a file on the left",
    "拖动调整左栏宽度（双击复位）": "Drag to resize the left column (double-click to reset)",
    "本次会话还没有文件改动": "This session has no file changes yet",
    /* 「改动」栏的降级兜底（模块没加载 / 渲染抛错时只给一句明确空态，不静默白屏） */
    "改动视图模块未加载（renderer/app-changes.js）": "Changes view module is not loaded (renderer/app-changes.js)",
    "改动视图渲染失败": "Failed to render the changes view",
    /* 轨迹行的「发起 <时刻>」（app-trajectory.js 的 recLine：T("发起") + 时刻） */
    "发起": "Started",
    /* 轨迹视图（本轮完善 · 分组头 / 工具栏 / 分页 / 跟随 / 检查器）新词条 */
    "第 {n} 轮": "Turn {n}",
    "第 {n} 步": "Step {n}",
    /* 本次需求：顶部搜索条**整条移除** —— 搜索框 placeholder / 回车导航 tooltip /「命中 」
       计数三条词条已随 UI 一起删除（词条表只留还在用的）。
       上一轮移除的右端四枚按钮（上一条 / 下一条 / 全折 / 全展）词条同理，一并清掉。 */
    "↑ 加载更早的步骤": "↑ Load earlier steps",
    "再往前加载一页更早的步骤": "Load one more page of earlier steps",
    "正在加载更早的步骤…": "Loading earlier steps…",
    "↓ 回到底部跟随": "↓ Back to latest",
    "恢复跟随最新的记录": "Resume following the newest records",
    " 步 · 工具 ": " steps · ",
    " 步 · 工具调用 ": " steps · tool calls ",
    "已加载最近 ": "loaded latest ",
    /* 轨迹视图（检查器 / 空态）剩余词条 */
    "复制原文到剪贴板": "Copy the original text to the clipboard",
    "耗时 ": "Duration ",
    "结果 ": "Result ",
    "参数与结果明细在「设置 · 开发者工具」里打开（轨迹本身不受影响）": "Open Settings · Developer tools to see args and results (the trajectory itself is unaffected)",
    "这条会话还没有可看的轨迹（跑一轮之后再看）": "This session has no trajectory to show yet (run a round first)",
    "（空段）": "(empty segment)",
    "错误（无正文）": "Error (no body)",
    "本步 token ": "Step tokens ",
    " 次调用": " calls",
    /* 每步 token 的两步口径（本次需求 · renderer/app-trajectory.js 的 fmtInText /
       tokStepNode）：入 = 计费输入（非缓存输入 + 缓存读 + 缓存写），小字里另报这一步
       真正**新进入历史**的那一份；另补「本步 N 次调用」与「这一行属于第 N 步」两句
       （用户口径：行内不写「未记到」这类状态字，归属只在 tooltip / 检查器里说清）。 */
    "（新增 {n}）": " (new {n})",
    "本步 {n} 次调用": "This step: {n} calls",
    "这一行属于第 {n} 步": "This row belongs to step {n}",
    "本步 token 未记到（这一步没有 usage 记录）": "Step tokens not recorded (no usage event for this step)",
    "（显示在本步最后一段）": " (shown on this step's last segment)",
    /* 会话 · 对话里逐项时刻下方那一行 token（本次需求 · renderer/app-assist.js 的
       dshSegTokTitle）：行内只有「↑计费输入 ↓输出」两个数字，完整明细在悬停里读，
       所以这一句就是那行小字的抬头。 */
    "这一步的 token": "This step's tokens",
    "步间隔 ": "Step gap ",
    /* 会话轨迹「时间上横轴」（本次需求 · renderer/app-trajectory.js 的吸顶横轴 +
       行内读数栏）新词条 */
    "本屏跨度 ": "span in view ",
    /* 会话轨迹横轴**窗口化**（本轮需求 · 同一模块的唯一一条横轴：随滚轮变化的滑窗）：
       读数由「本屏」改口径为「本视窗」，另补空窗提示与「叠 N」计数（固定 3 轨时同轨叠画）。 */
    " 步 · 本视窗跨度 ": " steps · window span ",
    " 步 · 本视窗内无工具调用": " steps · no tool calls in this window",
    "本视窗在这一段里的位置（滑窗带）": "Where this scroll window sits on the whole-session timeline (sliding window)",
    "本视窗内无工具调用": "No tool calls in this window",
    "当前滚动视窗里没有任何带真实时刻的工具调用（时间刻度与色块因此无可标之处）":
      "This scroll window holds no tool call with a real timestamp, so there is nothing to plot",
    "本视窗跨度 ": "window span ",
    "叠 ": "stack ",
    "这一轨上有 ": "This lane holds ",
    " 个调用在时间上重叠（轴内固定 3 轨，重叠的块叠着画）":
      " calls overlapping in time (the axis keeps 3 lanes, so overlapping blocks are stacked)",
    "未记到": "not recorded",
    /* 横轴缩放（本轮需求 · 轴身上滚轮做横向拉伸）：读数末尾那枚缩放倍数 + 它的 tooltip。
       未缩放时一个像素都不出现（读数的其余部分与上一版逐字相同）。 */
    "缩放 ": "zoom ",
    "横轴已横向拉近 ": "Timeline stretched to ",
    "缩放 ": "zoom ",
    /* 工具族名（app-trajectory.js 的 TOOL_FAMILIES.label → familyLabel）：
       「联网」那一条表内别处已有（本文件上方，别重复登记：撞键会让后写的悄悄覆盖前一条）。 */
    "写入与编辑": "Write & edit",
    "交互与计划": "Interaction & planning",
    "画布与自家工具": "Canvas & built-in tools",
    "其它": "Other",
    "×（在轴上滚轮可继续拉近 / 拉远，双击轴或按 Esc 回全轴）":
      "× (wheel over the axis to stretch further in / out; double-click the axis or press Esc to go back to the full session)",
    /* 滑窗带拖动（本轮需求 · renderer/app-trajectory.js [23]）：带自己的 tooltip 加一句
       「怎么拖」，拖动中脚下那一行读数前面多一段「拖动中 · 窗 起–止」，并换一条 tooltip。 */
    "按住拖动可平移这段窗（窗长不变，列表跟随；双击轴或 Esc 回全轴）":
      "Press and drag to pan this window (same window length, the list follows; double-click the axis or press Esc to go back to the full session)",
    "拖动中 · 窗 ": "Dragging · window ",
    "按住滑窗带拖动：窗整体平移（窗长不变），列表跟着滚到窗中点那一行；松手回到常规读数":
      "Press and drag the sliding window: the window pans as a whole (same length) and the list scrolls to the row at its midpoint; release to return to the normal readout",
    "每步 token": "Step tokens",
    /* 点上轴跳窗 + hover 绿线（本轮需求 [25] · renderer/app-trajectory.js）：轴上的点击
       把滑窗移到点到的时刻；指针在轴里时那条绿线挂一枚时刻读数（点一下同样跳过去）。 */
    "点轴上任意时刻可把窗移过去": "Click any point on the axis to move the window there",
    "指针下的时刻（点一下就把视窗移到这一刻）":
      "The time under the pointer (click to move the scroll window to that moment)",
    "时刻取自工具调用的真实时间戳": "The clock time comes from the tool call's real timestamp",
    "这一段没有独立时间戳": "This segment has no timestamp of its own",
    /* 逐项时刻（本轮需求 · 每一项左侧那条恒显时刻）：每一段自己记的起始时刻（随段快照落盘），
       老存档没有这个字段时回落显示所属消息时刻并标「≈」。 */
    "这一项自己的时刻（精确到秒）": "This item's own clock time (to the second)",
    "，耗时 ": ", took ",
    "这一项自己没有独立时刻（老存档的段）：显示的是所属消息的时刻": "This item has no timestamp of its own (segment from an older archive): this is the time of the message it belongs to",
    "这次工具调用的真实时刻与耗时": "The real clock time and duration of this tool call",
    "这一轮的真实时刻（消息时间戳）；思考段本身没有独立时间戳": "The real clock time of this round (the message timestamp); the thinking segment has no timestamp of its own",
    "发起 ": "Started ",
    "耗时": "Duration",
    /* 会话轨迹 · 工具族图例与轴上色块（本次需求 · renderer/app-trajectory.js 的
       TOOL_FAMILIES 与 css/dsh-tokens.css 的 --dsh-fam-*）。
       只登记本表里还没有的族名：「读取」「运行命令」「子代理」「浏览器」「后台任务」
       在本表别处已有（与工具卡片共用同一批词），不重复登记。 */
    "写入与编辑": "Write & edit",
    "交互与计划": "Interaction & planning",
    "画布与自家工具": "Canvas & built-in tools",
    "其它": "Other",
    "子代理轨（这一轨是子代理自己的调用）": "Sub-agent lane (this lane holds that sub-agent's own calls)",
    "本会话各工具族的调用次数": "Tool calls in this session, per tool family",
    "数组": "Array",
    "对象": "Object",
    "树形": "Tree",
    "在 JSON 树与代码之间切换": "Switch between the JSON tree and code",
    "复制参数": "Copy args",
    "复制结果": "Copy result",
    "这活看着要跑很久：可以把它提升为「长周期任务图」，重启后也能接着跑（会话里说一句我就给你搭）。": "This looks like hours of work: it can be promoted to a Long-running task graph that survives a restart (say the word in the chat and I will build it).",
    /* 「模式」chip 菜单（先拷问需求 / 纯净模式 / 自动续跑 / 显示思考 收进一只下拉，
       见 app-assist.js buildAgentModeMenu；助手栏那只 #assistModeMenu 同一套构件） */
    "模式": "Modes",
    "以上开关都只作用于当前会话，随时可改": "All of these apply to this session only and can be changed at any time",
    "以上开关都只作用于右侧助手栏，随时可改": "All of these apply to the right-side assistant panel only and can be changed at any time",
    /* 「先拷问需求（grill-me）」（本次需求 · 会话窗口与助手栏模式菜单的第一枚，默认开） */
    "先拷问需求": "Ask me first (grill-me)",
    "拷问需求": "Grill me",
    "开启 = 这条会话里每轮先自判「像不像需求」，像就先加载内置技能 mtnode-grill-me 问清整个前沿，经你确认无歧义后才动手；默认开启": "On = each round first decides whether it looks like a requirement; if so it loads the built-in skill mtnode-grill-me, clears the whole frontier with one question dialog, and only starts work once you confirm there is no ambiguity (on by default)",
    "先拷问需求：开启中，点击关闭（关闭后直接干活，不再逐轮拷问）": "Ask me first: ON — click to turn off (it will then work straight away without interrogating you each round)",
    "先拷问需求：已关闭，点击开启（像需求 / 开发的那几轮先问清再动手）": "Ask me first: OFF — click to turn on (rounds that look like requirements or development get questioned before any work)",
    "先拷问需求：开启中 —— 这条会话里像需求 / 开发的那几轮会先用询问窗问清，经你确认无歧义后才动手": "Ask me first: ON — rounds in this session that look like requirements or development are cleared with a question dialog before any work starts",
    "先拷问需求：开启中 —— 像需求 / 开发的那几轮会先用询问窗问清再动手": "Ask me first: ON — rounds that look like requirements or development are cleared with a question dialog before any work starts",
    "模式：": "Modes: ",
    /* 「超频模式」（会话 / 助手「模式」菜单第三枚）：思考档固定 Max + 注入极限测试提示词 */
    "超频模式": "Overclock mode",
    "开启 = 模型思考档固定为 Max，并注入「token 预算无上限 · 极限测试模式」提示词": "On = the thinking level is pinned to Max and a \"no token budget · extreme test mode\" prompt is injected",
    "开启 = 思考档固定为 Max，并注入「token 预算无上限 · 极限测试模式」提示词": "On = the thinking level is pinned to Max and a \"no token budget · extreme test mode\" prompt is injected",
    "超频模式：开启中，点击关闭（关闭后思考档回到会话自己的设置）": "Overclock mode: ON — click to turn off (the thinking level goes back to this session's own setting)",
    "超频模式：点击开启（思考档固定 Max，并注入极限测试提示词）": "Overclock mode: click to turn on (thinking pinned to Max, extreme test prompt injected)",
    "（开）": " (on)",
    "（关）": " (off)",
    "目标已达成": "goal reached",
    "清单已跑完": "checklist finished",
    /* 清单未收口 → 自动补「清单同步」轮（app-longrun.js 的 TODO_SYNC_MAX / todoSyncDirective）；
       句尾的「 项）」「 轮）」复用表内既有词条，不重复登记 */
    "清单里有未确认条目：已自动补一轮，让模型标清任务状态": "The checklist has unconfirmed items: one extra round was added so the model marks their status",
    "清单未收口（已补 ": "checklist not closed out (extra rounds used: ",
    "清单未收口（模型未确认这 ": "checklist not closed out (model left these unconfirmed: ",
    /* 收工空转闸（app-longrun.js 的 DONE_STREAK_MAX）：连续几轮都在说完成、清单又没变动 → 停 */
    "清单未收口（同步已补 ": "checklist not closed out (sync rounds used: ",
    " 轮，已停）": " rounds — stopped)",
    "本轮出错，等你处置": "round failed — waiting for you",
    "已终止": "cancelled",
    "已关闭自动续跑": "auto-continue off",
    "已到安全上限 ": "safety cap reached: ",
    " 轮，已停": " rounds — stopped",
    "已续 ": "rounds: ",
    "浏览器活动": "Browser activity",
    "浏览器活动（会话右边栏）：看它开了哪些网页、跑了哪些命令；跟随当前会话，这条会话没有浏览器时不显示": "Browser activity (session right panel): see which pages it opened and which commands it ran — follows the current chat and stays hidden while that chat has no browser",
    "收起浏览器活动栏": "Collapse the browser-activity panel",
    "拖动边框中部调整活动栏宽度": "Drag the middle of the border to resize the activity panel",
    "拖动分界线调整活动栏宽度（整条边界都可拖）": "Drag the divider to resize the activity panel (the whole border is draggable)",
    "拖动调整浏览器画面高度（上下拖动；活动列表占剩下的高度）": "Drag to resize the browser view (up/down; the activity list takes the rest)",
    "筛活动…": "Filter activity…",
    "含其它会话": "Include other chats",
    "清空": "Clear",
    "停止跟随": "Stop following",
    "跟随最新": "Follow latest",
    "正在跟随最新：有新活动就停在最新一条；点一下停止跟随（往上翻旧记录不被拽回底部）": "Following the latest: every new activity keeps the list at the newest row. Click to stop following (scrolling back through older rows will no longer pull you down).",
    "已停止跟随：往上翻旧记录不会被拽回底部；点一下恢复跟随最新": "Not following: scrolling back through older rows stays put. Click to follow the latest again.",
    "还没有活动。会话开始用浏览器后，这里会逐条记下它做了什么、跑了什么命令。": "No activity yet. Once the session starts using the browser, every action and command it runs shows up here.",
    "本会话还没有活动。它用浏览器、跑命令或改文件后，这里会逐条记下。": "No activity in this chat yet. Once it uses the browser, runs commands or edits files, every step shows up here.",
    "含其它会话的活动（勾上＝连其它会话的也一起看；不勾＝只看当前会话）": "Include activity from other chats (checked: show theirs too; unchecked: only the current chat)",
    "活动流已清空": "Activity log cleared",
    "读活动流失败：": "Failed to read the activity log: ",
    "浏览器操作失败：": "Browser action failed: ",
    "复制这段思考原文到剪贴板": "Copy this thinking text to the clipboard",
    "点击打开思考弹窗（上方为译文 / 原文两个标签页，原文按 Markdown 阅读模式显示）":
      "Click to open the thinking dialog (top tabs: translation / original, both shown in Markdown reading mode)",
    "思考原文": "Thinking (original)",
    "原文": "Original",
    "重发失败：": "Resend failed: ",
    "这条会话已经不在，无法重发": "This session no longer exists, cannot resend",
    "已终止本轮": "This round has been stopped",
    "终止本轮": "Stop this round",
    "重发本轮": "Resend this round",
    "自动切真窗口没成功：可以在右栏实况里操作，或再点一次「用真窗口打开」。": "Auto-switching to a real window failed: operate it in the right panel live view, or click “Open a real window” again.",
    "浏览器此刻由另一条会话驱动，没有抢过来：点「用真窗口打开」可以把这只换成带窗口的。": "Another session is driving the browser right now, so it was not taken over: click “Open a real window” to replace it with a windowed one.",
    "⏳ 模型正在等你的回应 · 已等 {n} 秒（不会超时自动跳过）": "⏳ The model is waiting for you · {n}s elapsed (no timeout, it will not skip ahead)",
    /* 运行中指示（css/dsh.css 的 .dsh-live-think / app-assist.js 的 dshLiveThink*）：
       三档相位文案 + 「已等多久」。与上面那条「⏳ 模型正在等你的回应 · 已等 {n} 秒」同口径，
       秒数只显示整数（0 秒整段不显示），不新造词。 */
    "模型思考中…": "Model is thinking…",
    "执行工具中…": "Running a tool…",
    "等待模型响应…": "Waiting for the model…",
    "模型正在处理，已等 {n} 秒": "The model is working · {n}s elapsed",
    "已等 {n} 秒": "{n}s elapsed",
    "已等 {m} 分 {s} 秒": "{m}m {s}s elapsed",
    "已等 {m} 分": "{m}m elapsed",
    "当前外壳没有浏览器桥（老版本）": "This shell has no browser bridge (older build)",
    "没能把真实窗口摆出来：先在右栏实况里操作，或再点一次。": "Could not bring the real window up: operate it in the right panel live view, or click again.",
    "实况": "Live view",
    "收回": "Dock back",
    "收回右栏：把这只会话浏览器放回这里的实况画面（真实窗口重新让位）": "Dock back: put this session's browser picture back into the live view here (the real window steps aside again)",
    "用真窗口打开": "Open in a real window",
    "收回右栏": "Dock back",
    "用一只真实的浏览器窗口打开它（当前无窗口那只会被温和重开成带窗口的）：登录 / 验证码你自己输，密码不进对话": "Open it in a real browser window (the current windowless one is closed gently and reopened with a window): you type the login / captcha yourself — the password never enters the chat",
    "已用真窗口打开：顺手操作即可；做完在求助卡上点「回答」（登录类会自动交还控制权）。": "Opened in a real window: go ahead and operate it; when you are done click \"Answer\" on the help card (a login card hands control back automatically).",
    "已关掉那只无窗口的、重开为真窗口：顺手操作即可；做完在求助卡上点「回答」（登录类会自动交还控制权）。": "Closed the windowless browser and reopened it in a real window: go ahead and operate it; when you are done click \"Answer\" on the help card (a login card hands control back automatically).",
    "点「用真窗口打开」会把当前这只无窗口的浏览器温和关掉、重开一只带窗口的（当前页面地址会带回来；登录态在，不受影响）": "Clicking \"Open in a real window\" closes the current windowless browser gently and reopens one with a real window (the current page address is carried over; logins are unaffected).",
    "暂停观察": "Pause live view",
    "继续观察": "Resume live view",
    "等待浏览器画面…": "Waiting for the browser picture…",
    "正在连接浏览器画面…": "Connecting to the browser picture…",
    /* 「重新连接」（本次需求）：不自愈口径下的手动恢复键 —— 停旧流再开一条 */
    "重新连接": "Reconnect",
    "正在重新连接浏览器画面…": "Reconnecting to the browser picture…",
    "重新连接：停掉当前这条实况流再开一条（画面停在遮罩上 / 一直「连接中…」时按它；不动真实窗口）":
      "Reconnect: drop the current live stream and open a new one (press it when the picture stays on the mask or keeps saying \"connecting…\"; the real window is not touched)",
    "浏览器没在跑：先在会话里让它打开浏览器。": "The browser is not running: let the session open it first.",
    "实况流是空流（网关那边还挂着一条没人收的流）：正在重新连接…":
      "The live stream is empty (a stream nobody is receiving is still open): reconnecting…",
    "连接中…": "connecting…",
    "实况中": "live",
    "未连接": "not connected",
    "已在独立窗口": "in its own window",
    /* 无窗口（headless）那只：会话自动拉起的默认形态（开发 / 会话过程中不弹真窗口） */
    "无窗口运行": "running windowless",
    "已在独立窗口操作；点「收回」回到右栏。": "It is in its own window — operate it there, or click \"Dock back\" to return it to the right panel.",
    "暂停画面更新（重新打开即恢复）": "Pause the picture (resume by clicking again)",
    "已收回：画面回到会话右边栏。": "Docked back: the picture is in the session's right panel again.",
    "浏览器": "Browser",
    "运行中": "running",
    "未启动": "not started",
    "驱动中：": "driven by ",
    "你已接管": "you are driving",
    "你已接管浏览器（Agent 动作已暂停）": "You took over the browser (agent actions are paused)",
    "已交还控制权（Agent 可继续）": "Control handed back (the agent can continue)",
    "你接管了浏览器（Agent 动作已暂停）": "You took over the browser (agent actions paused)",
    "你交还了控制权（Agent 可继续）": "You handed control back (the agent can continue)",
    "【用户接管浏览器】我现在亲自操作浏览器（登录 / 验证码 / 付款一类），你的浏览器动作会被拒绝。请先用 browser_help 说明你需要什么，或等我交还后再继续。": "[User took over the browser] I am driving the browser myself now (login / captcha / payment). Your browser actions will be refused — use browser_help to tell me what you need, or wait until I hand control back.",
    "【用户交还浏览器控制权】你可以继续操作浏览器了；先 browser_snapshot 看一眼当前页面再往下做。": "[User handed browser control back] You may drive the browser again — take a browser_snapshot first, then continue.",
    "需要你登录 / 处理页面验证": "You need to log in / handle the page check",
    "请你验证这个结果": "Please verify this result",
    "需要你补充信息或做选择": "The session needs information or a decision from you",
    "危险动作需要你确认": "A dangerous action needs your confirmation",
    "会话卡住了，需要你帮忙": "The session is stuck and needs your help",
    "浏览器需要你帮忙": "The browser needs your help",
    "会话在浏览器上需要你帮忙（点「浏览器活动」右边栏查看）": "The session needs your help in the browser (open the \"Browser activity\" panel on the right)",
    "浏览器操作需要你确认（点「浏览器活动」右边栏查看）": "A browser action needs your confirmation (open the \"Browser activity\" panel on the right)",
    "浏览器操作需要你确认": "A browser action needs your confirmation",
    "允许这一次": "Allow once",
    "拒绝": "Reject",
    "我已处理，继续": "Done — continue",
    "⏹ 这一轮已经结束": "⏹ This round has ended",
    "⏹ 这一轮已经结束：上面那张卡已收口，模型不再等它了。": "⏹ This round has ended: that card was settled and the model is no longer waiting for it.",
    /* 手机端（Paseo）接管的会话：询问卡不在电脑上开，改落一行痕迹（见 app-db.js 的 ixRemoteDriven） */
    "📱 {what}{title}：这条会话正被手机端接管，电脑上不再弹出询问卡 —— 题面与选项以纯文字发到手机上。":
      "📱 {what}{title}: this session is driven from the phone, so no question card pops up on the desktop — the question and its options go to the phone as plain text.",
    "📱 这条会话已由手机端接管：上面那张询问卡已撤，题面会以纯文字发到手机上作答。":
      "📱 This session is now driven from the phone: that question card was dismissed and the question goes to the phone as plain text.",
    "（这条会话正被手机端接管：提问与选项以纯文字发到手机上，在手机输入框里回一条消息即为答案，会落回这条会话。）":
      "(This session is driven from the phone: the question and its options go there as plain text — reply with a message in the phone's input box and it lands back in this session.)",
    "模型在问你一件事": "The model is asking you something",
    "会话在等你处理浏览器上的事": "The session is waiting for you to handle something in the browser",
    "⏹ 这一轮已经结束：那张浏览器确认卡已收口，你的回应没能送达模型。": "⏹ This round has ended: that browser confirmation card was settled, so your response never reached the model.",
    "⏹ 这一轮已经结束：那张卡已收口，你的回答没能送达模型（可把它作为新消息再发一次）。": "⏹ This round has ended: that card was settled, so your answer never reached the model (you can send it again as a new message).",
    "这一轮已经结束。要从头再跑一遍就点「重发本轮」。": "This round has ended. Click \"Resend this round\" to run it again from the top.",
    "发起这一问的那一轮已经结束，你的回答送不到模型了。": "The round that asked this question has ended; your answer cannot reach the model any more.",
    "发起这次审批的那一轮已经结束，你的选择送不到模型了。": "The round that asked for this approval has ended; your choice cannot reach the model any more.",
    "把这句回答作为新消息发给模型": "Send this answer to the model as a new message",
    "直接新起一轮，把上面这份回答原样发给模型": "Starts a new round and sends the answer above to the model as-is",
    "这张卡上没有写下回答；要接着做，请点上面那行痕迹里的「重发本轮」。": "No answer was written on this card; to carry on, click \"Resend this round\" in the trace line above.",
    "撤掉这张卡": "Dismiss this card",
    "【我对上面审批的回答】": "[My answer to the approval above]",
    " · 已收口 ": " · settled ",
    " 项": " item(s)",
    "提交失败：": "Submit failed: ",
    "点一下看大图": "Click to enlarge",
    "与画布无关：助手本轮不注册任何画布与应用工具，也不再注入整张画布快照，省 token；需要改画布时先关掉它": "Canvas-free: the assistant registers no canvas or app tools and no longer injects the full canvas snapshot, saving tokens; turn it off first when you do need canvas edits",
    "与画布无关：开启中，点击关闭（助手本轮不注册任何画布与应用工具）": "Canvas-free: ON — click to turn off (the assistant registers no canvas or app tools)",
    "本助手已声明「与画布无关」：本轮不注册任何画布工具，也不读画布，只读写文件 / 联网 / 执行命令。\n要总结或搭建工作流，请先关掉「与画布无关」。": "This assistant is declared canvas-free: no canvas tools are registered and the canvas is not read — it only reads/writes files, searches the web and runs commands.\nTurn \"Canvas-free\" off first if you want a canvas summary or a workflow built.",
    "当前工作范围是本画布。我能查看并修改当前画布节点与配置。\n可以说「总结画布」或「搭一个 xxx 工作流」。\n改节点图前会请你确认；要参考其他画布请把工作范围改为「全局」。\n（与画布无关的任务我会自动省掉画布工具，不占 token。）": "Current scope is this canvas. I can read and edit this canvas's nodes and settings.\nTry \"summarize the canvas\" or \"build an xxx workflow\".\nI ask for confirmation before changing the graph; switch scope to Global to consult other canvases.\n(Tasks unrelated to the canvas automatically drop the canvas tools — no token cost.)",
    "只看浏览器": "Browser only",
    "显示活动": "Show activity",
    "收起下方的追踪活动：活动区整块不显示，同时停止追踪（新活动不再记入活动库），实况画面占满右栏；点一下即可恢复": "Collapse the activity feed below: the feed is hidden and tracking stops (new activity is no longer recorded), letting the live view fill the rail; click again to restore",
    "活动区已收起、追踪已停止：新活动不再记入活动库；点一下恢复列表与追踪": "Feed collapsed, tracking stopped: new activity is not recorded; click to restore the list and tracking",
    "插件:https://registry.npmmirror.com/-/v1/search?text=xxx\n技能/MCP:https://data.jsdelivr.com/v1/package/gh/用户/仓库@main": "Plugins: https://registry.npmmirror.com/-/v1/search?text=xxx\nSkills/MCP: https://data.jsdelivr.com/v1/package/gh/user/repo@main",
    "MTNode 目录：http://mt-agent.com/mtnode/ext/catalog.json": "MTNode catalog: http://mt-agent.com/mtnode/ext/catalog.json",
    "插件源返回 npm search 格式；技能源每个子目录含 SKILL.md；MCP 源子目录作为服务器(经 npx @modelcontextprotocol/server-<名> 安装)。": "Plugin sources return npm search format; each skill-source subdirectory contains SKILL.md; MCP source subdirectories are servers (installed via npx @modelcontextprotocol/server-<name>).",
    "MTNode 目录填 catalog.json 即可（官方源已预置）。也可填 npm search 或 jsDelivr repo；技能子目录含 SKILL.md。": "Paste a catalog.json URL for an MTNode catalog (the official source is already built in). npm search and jsDelivr repos still work; skill folders contain SKILL.md.",
    "。可选:mtnode-unattended(无人值守:工作区读写,沙箱拒绝时询问) / workspace-write(读写·逐项审批) / read-only(只读·逐项审批) / danger-full-access(完全放行,不询问)。在 设置 → 智能能力 中切换。": ". Optional: mtnode-unattended (unattended: workspace read/write, asks when the sandbox denies) / workspace-write (read/write · approve each) / read-only (read-only · approve each) / danger-full-access (full access, no prompts). Switch in Settings → Agent capability.",
    "已将 ": "Added ",
    " 个节点移出组": " node(s) removed from the group",
    "已选中组 + ": "Group selected + ",
    " 个节点加入组「": " node(s) added to group \"",
    "所选节点已在该组中": "Selected nodes are already in this group",
    " 个节点：点击把节点加入该组": " node(s): click to add them to this group",
    "请先框选 / 选中节点，或选中一个组": "Box-select / select nodes, or select a group first",
    "所选节点在组内：点击将节点移出该组（脱离）": "Selected nodes are in a group: click to detach them",
    "所选节点分属多个组，请先单独选择一个组内的节点": "Selected nodes belong to different groups; select nodes from one group first",
    "文本节点": "Text Node",
    "图像节点": "Image Node",
    "文本处理节点": "Text Processing Node",
    "图像生成节点": "Image Generation Node",
    "保存文本节点": "Save Text Node",
    "保存图像节点": "Save Image Node",
    "拆分节点": "Split Node",
    "合并节点": "Merge Node",
    "全局节点": "Global Node",
    "全局节点（仅连入 · 广播给所有处理节点）":
      "Global Node (inputs only · broadcasts to processing nodes that opt in)",
    "全局节点（仅连入 · 点左上角彩虹图标引用）":
      "Global Node (inputs only · click the top-left rainbow icon on a node to subscribe)",
    "○ 等待连入（广播给所有处理节点）":
      "○ Waiting for inputs (broadcast to subscribed processing nodes)",
    " 个来源 · 所有处理节点可引用":
      " sources · available to subscribed processing nodes",
    "已引用全局节点": "Now referencing global nodes",
    "已关闭全局节点引用": "Stopped referencing global nodes",
    "已引用全局节点（彩虹）· 提示词需 @ 标题才注入 · 点击关闭 · 拖动移动":
      "Referencing global nodes (rainbow) · content injects only when @-mentioned in the prompt · click to turn off · drag to move",
    "点击开启全局引用（提示词需 @ 标题才注入）· 拖动移动":
      "Click to reference global nodes (@-mention in the prompt to inject) · drag to move",
    "按住拖动移动 · 原地单击编辑文字":
      "Press and drag to move · click in place to edit the text",
    "已开启全局引用，但提示词未 @ 引用任何全局来源，本次未注入内容":
      "Global references are on, but the prompt @-mentions none of the global sources — nothing was injected this run",
    "全局参考": "Global reference",
    "全局 Tag · ": "Global tags · ",
    "Tag 筛选已开 · 点击管理标签": "Tag filter on · click to manage tags",
    "管理 Tag：勾选筛选连入显示，并为连入节点打标":
      "Manage tags: check to filter wired-in chips and stamp tags onto them",
    "勾选 Tag：仅显示带该标的连入节点，并为当前连入节点打上该标。可添加 / 删除 Tag。":
      "Check a tag to show only matching wired-in nodes and stamp it onto them. Add or delete tags here.",
    "暂无 Tag · 点击下方添加": "No tags yet · add one below",
    "删除此 Tag（所有节点上的该标一并移除）":
      "Delete this tag (also removes it from all nodes)",
    "删除 Tag「{tag}」？已打在节点上的该标也会移除。":
      "Delete tag \"{tag}\"? It will also be removed from stamped nodes.",
    "删除 Tag": "Delete tag",
    "＋ 添加 Tag": "+ Add tag",
    "添加 Tag": "Add tag",
    "新 Tag 名称": "New tag name",
    "Tag 名称不能为空": "Tag name cannot be empty",
    "无匹配该 Tag 的连入节点": "No wired-in nodes match the selected tags",
    "智能任务节点": "Agent Task Node",
    "MTNode AI工作站": "MTNode AI Orchestrator",
    "语言": "Language",
    "未加载画布": "No canvas loaded",
    "语音播报全文": "Voice broadcast",
    "最新语音播报": "Latest voice broadcast",
    "最新 Agent 答复": "Latest agent reply",
    "点击展开全文": "Click to expand",
    "还没有语音播报（会回落到最新一轮 Agent 答复）": "No voice broadcast yet (falls back to the latest agent reply)",
    "暂无播报内容": "Nothing broadcast yet",
    "清空这一格的内容（之后的播报 / 答复照常写入）": "Clear this cell (later broadcasts / replies still appear)",
    "设置": "Settings",
    "命令:/new 新会话 · /compact 压缩上文 · /plan 规划 · /rename 改名 · /export 导出 · /permissions 权限预设 · /help": "Commands: /new new session · /compact compact · /plan plan · /rename rename · /export export · /permissions permissions · /help",
    " · 第{turn}轮第{step}步": " · turn {turn} step {step}",
    "移除在线源「{name}」？": "Remove online source \"{name}\"?",
    "工作流编排": "Canvas",
    "↶ 撤销": "↶ Undo",
    "↷ 重做": "↷ Redo",
    "⧉ 复制节点": "⧉ Duplicate",
    "⤢ 居中": "⤢ Fit",
    "▭ 框选": "▭ Box",
    "◫ 组": "◫ Group",
    "设置 · API/配置": "Settings · API/Config",
    "更改名称": "Rename",
    "导出": "Export",
    "预设": "Preset",
    "思考强度": "Thinking",
    "＋ 新会话": "+ New session",
    "可见全局状态 · 修改需确认": "Sees app state · edits need confirm",
    "显示 / 隐藏 Live2D 占位区": "Show / hide Live2D placeholder",
    "清空助手对话": "Clear assistant chat",
    "关闭右侧助手栏": "Close right assistant panel",
    "预留位 · 可接入角色模型": "Reserved · plug in a character model",
    "可询问当前画布状态，或让助手修改画布（每次修改会弹窗确认）": "Ask about the canvas, or have the assistant edit it (each edit asks for confirm)",
    "问助手…（Enter 发送，Shift+Enter 换行）": "Ask the assistant… (Enter send, Shift+Enter newline)",
    "发送": "Send",
    "画布助手（右侧栏）": "Canvas assistant (right panel)",
    "用户拒绝了此次画布修改": "User rejected this canvas edit",
    "更新 ": "Updated ",
    "断开 ": "Disconnected ",
    "重命名画布 → ": "Rename canvas → ",
    "自动排版": "Auto layout",
    "修改画布": "Edit canvas",
    "涉及：": "Involves: ",
    "确认画布修改": "Confirm canvas edit",
    "画布助手请求修改当前画布：": "Canvas assistant requests canvas changes: ",
    "拒绝后本次修改不会生效；可让助手改方案后再试。": "If rejected, this edit will not apply; ask the assistant for another plan.",
    "确认修改": "Confirm edit",
    "我能看到当前画布、节点、连线与配置。\n可以说「总结画布」或「搭一个 xxx 工作流」。\n修改画布前会请你确认。": "I can see the current canvas, nodes, wires, and settings.\nTry \"summarize the canvas\" or \"build a xxx workflow\".\nCanvas edits will ask for your confirmation.",
    "思考中…": "Thinking…",
    "请先终止当前运行": "Stop the current run first",
    "助手失败：": "Assistant failed: ",
    "画布助手失败：": "Canvas assistant failed: ",
    "可见全局状态 · 危险操作需确认": "Sees app state · risky ops need confirm",
    "可查看全部画布列表；改节点图或删除画布会弹窗确认":
      "Can list all canvases; graph edits or deleting a canvas ask for confirm",
    "画布名称不唯一，请改用 id：": "Canvas name is not unique, use id: ",
    "找不到画布：": "Canvas not found: ",
    "缺少 action": "Missing action",
    "未知应用操作：": "Unknown app action: ",
    "确认操作": "Confirm action",
    "确认危险操作": "Confirm risky action",
    "画布助手请求：": "Canvas assistant requests: ",
    "应用操作：": "App action: ",
    "用户拒绝了此次操作": "User rejected this action",
    "已删除画布：": "Deleted canvas: ",
    "将删除该画布及其全部本地数据文件（含节点图像资产）。此操作不可恢复。": "This will delete the canvas and all of its local data files (including node image assets). This cannot be undone.",
    "清空本节点输出与会话（历史 / 工具日志一并重置）": "Clear this node's output and session (history / tool logs reset)",
    "助手会话已清空": "Assistant chat cleared",
    "清空当前画布助手的对话（旧会话只留在左栏会话历史里可回看，重启后不会再自动绑回），下一次输入时新建":
      "Clear this canvas assistant chat (the old session stays in the left session history and is not re-attached after restart); a new one is created on your next message",
    "右侧画布助手的会话：与助手栏是同一份对话；清空＝在这里换一条新的":
      "A session of the right-hand canvas assistant: same conversation as the assistant panel; clearing starts a new one there",
    "画布助手按画布隔离：每张画布各一条会话，切画布自动跟着换":
      "The canvas assistant is scoped by canvas: one chat per canvas, switched automatically when you switch canvases",
    "范围：仅当前画布": "Scope: current canvas",
    "范围：全局": "Scope: global",
    "只读回显：范围是全局偏好，在右侧助手栏的「范围」下拉里改":
      "Read-only: scope is a global preference — change it in the assistant panel's Scope dropdown",
    "留空 = 当前画布 / 应用默认目录…": "Leave empty = current canvas / app default directory…",
    "排队等待中…": "Queued…",
    "拖动边框中部调整助手栏宽度": "Drag the mid-border to resize the assistant",
    "拖动分界线调整助手栏宽度（整条边界都可拖）": "Drag the divider to resize the assistant (the whole border is draggable)",
    "仅图像输入节点可设置 imagePath：": "Only image input nodes accept imagePath: ",
    "载入图像失败：": "Failed to load image: ",
    "⏻ 控制（批量清空 / 执行）": "⏻ Control (batch clear / run)",
    "设为清空：点击 ▶ 清空所有已连接节点的输出": "Set to Clear: click ▶ to clear output of all connected nodes",
    "设为执行：点击 ▶ 运行已连接节点（有依赖先上游，并行同时跑）": "Set to Run: click ▶ to run connected nodes (upstream first if depended on; parallel otherwise)",
    "运行：清空所有已连接节点的输出": "Run: clear output of all connected nodes",
    "运行：执行已连接节点（有依赖先上游，并行同时跑）": "Run: execute connected nodes (upstream first if depended on; parallel otherwise)",
    "未连接任何节点": "No nodes connected",
    "已连接 ": "Connected ",
    "所连接节点无法执行": "Connected nodes cannot be run",
    "从本节点连出，或把其他节点连入：点击 ▶ 对全部已连接节点执行所选操作": "Wire out from this node, or wire other nodes in: click ▶ to apply the selected action to all connected nodes",
    "输出端子（连接到要控制的节点）": "Output port (connect to nodes to control)",
    "已清空 ": "Cleared ",
    "已自动切换至视觉模型：": "Auto-switched to vision model: ",
    "智能节点已匹配服务商与模型：": "Agent node matched provider and model: ",
    "运行中的节点未改模型：": "Running nodes were not re-modeled: ",
    "找不到服务商：": "Provider not found: ",
    "服务商名称不唯一，请改用 id：": "Provider name is not unique, use id instead: ",
    "⧉ 复制绘制": "⧉ Duplicate drawing",
    "已复制绘制：": "Duplicated drawing: ",
    "请先选中节点或绘制": "Select a node or drawing first",
    "箭头": "Arrow",
    "框体": "Box",
    "拖动箭头终点": "Drag arrow end",
    "拖动箭头起点": "Drag arrow start",
    "拖动调整大小": "Drag to resize",
    "✕ 删除绘制": "✕ Delete drawing",
    "删除绘制": "Delete drawing",
    "选取颜色": "Pick color",
    "加粗线条": "Thicker stroke",
    "减细线条": "Thinner stroke",
    "放大字号": "Larger text",
    "缩小字号": "Smaller text",
    "切换颜色": "Cycle color",
    "字号：": "Font size: ",
    " · 点击切换（编辑与预览同时生效）": " · click to cycle (applies to both edit and preview)",
    "调整字号": "Adjust font size",
    "仅用于展示的绘制标注（可改颜色 / 大小）": "Display-only canvas annotation (color / size editable)",
    "已添加绘制：": "Added drawing: ",
    "说明文字": "Note",
    "➔ 箭头": "➔ Arrow",
    "▢ 框体": "▢ Box",
    "Ｔ 文本": "Ｔ Text",
    "绘制": "Draw",
    "其他节点": "Other nodes",
    "其他节点（网络 · 批次拆分 / 合并）": "Other Nodes (network · batch split / merge)",
    "网络 · 接收（监听通道 · 异步转发文本）": "Network · Receive (listen on channel · forward text async)",
    "网络 · 发送（推送到通道 · TCP / UDP）": "Network · Send (push to channel · TCP / UDP)",
    "设置后,本画布智能节点与保存节点的相对路径都相对该目录;改目录即可统一切换落盘位置;留空则各节点单独设置": "Once set, agent nodes and relative save paths use this directory; change it to redirect all saves; leave empty for per-node settings",
    "有工作目录时可用相对路径（如 output.yaml）；改顶栏工作目录后统一落盘到新目录。也可填绝对路径。": "With a working directory set, use a relative path (e.g. output.yaml); changing the toolbar workspace redirects all saves. Absolute paths are also allowed.",
    "相对工作目录或绝对路径（*.png / *.jpg）…": "Relative to working directory or absolute path (*.png / *.jpg)…",
    "相对工作目录或绝对路径（*.md）…": "Relative to working directory or absolute path (*.md)…",
    "相对路径需要先设置工作目录（顶栏），或改用绝对路径": "Relative paths need a working directory (toolbar), or use an absolute path"
  };
  /* ── 本地语音转写（官方本地 SenseVoice）：renderer/app-asr.js 音频 / 视频节点的转录块
     （转录按钮 / 文本区 / 指纹新鲜度 / 运行前闸门）+「语音模型」窗 ──
     识别统一走 dsh 运行时的官方 SenseVoice（与状态栏那枚话筒、应用窗口的 appHost.asr* 同一条
     通道，全应用只此一份模型与缓存），所以这一组词条只有「现况 / 下载 / 语言 / 转录块」这几件事，
     旧后端那套「安装目录 / 环境依赖 / 解码器 / 热词」的词条已随插件一并摘除。 */
  Object.assign(EN, {
    /* 微信 / QQ 通道（renderer/app-im-bridge.js + im-bridge.js）：状态栏那颗 💬 与它的面板 */
    "微信 / QQ 播报与远控": "WeChat / QQ broadcast & remote control",
    "关闭面板（Esc）": "Close panel (Esc)",
    "启用": "Enable",
    "我的 openid": "My openid",
    "先给机器人发一条消息，再从下方审计里「设为本人」":
      "Message the bot once, then use “This is me” in the log below",
    "微信（腾讯 iLink）": "WeChat (Tencent iLink)",
    "重新扫码绑定": "Re-scan to rebind",
    "扫码绑定微信": "Scan to bind WeChat",
    "已绑定": "Bound",
    "未绑定": "Not bound",
    "我的 ilink id": "My iLink id",
    "先给机器人发一条消息，再「设为本人」": "Message the bot once, then use “This is me”",
    /* 「指令前缀」已按用户口径撤掉（指令一律默认 /）：那条词条不留，免得以后有人以为还有这个旋钮 */
    /* 「白名单 QQ / 微信」两栏也撤了（openid / ilink id 就是本人，主进程保存时自动并入白名单） */
    "保存设置": "Save settings",
    "发一条测试播报": "Send a test broadcast",
    "重连": "Reconnect",
    "最近记录": "Recent log",
    "清空": "Clear",
    "设为本人": "This is me",
    "还没有记录": "No records yet",
    "已登记为本人": "Registered as you",
    "已保存（留空则不修改）": "Saved (leave empty to keep)",
    "粘贴一次即可": "Paste once",
    "MTNode 测试播报": "MTNode test broadcast",
    "能看到这条，说明通道已经通了。": "If you can see this, the channel works.",
    "已提交一条测试播报（没收到就看下面的记录）": "Test broadcast queued (check the log below if it never arrives)",
    "已重连": "Reconnected",
    "正在取二维码…": "Fetching the QR code…",
    "请用手机微信扫码": "Scan with WeChat on your phone",
    "微信已绑定": "WeChat bound",
    "已用默认浏览器打开绑定页：用手机微信扫码，或把下面的地址发到手机打开。":
      "Opened the binding page in your default browser — scan it with WeChat, or send the URL below to your phone.",
    "取二维码失败": "Could not fetch the QR code",
    "已连接": "Connected",
    "连接中": "Connecting",
    "未连接": "Disconnected",
    "异常": "Error",
    "未启用": "Disabled",
    "（已启用）": " (on)",
    "（未启用）": " (off)",
    /* ── 任务完成播报的固定格式（im-bridge 的 push → 手机微信 / QQ，正文在
       renderer/app-im-bridge.js 的 pushIm 里拼）：第一行说明这条播报是什么，随后
       项目文件夹 / 会话标题 / 简报内容 各一行。缺项时用下面三条兜底，不留空行。
       「项目文件夹：」「未设置目录」两条前面已有（开发节点的项目文件夹那一组）。 */
    "【MTNode 任务完成】": "[MTNode · Task done]",
    "会话标题：": "Session: ",
    "简报内容：": "Summary: ",
    "未命名会话": "Untitled session",
    "这一轮没有文字摘要": "No summary for this round",
    /* ── 接活会话（im-bridge 的 agent.route：手机消息派给哪条会话执行下一轮）
       "" = 跟随最近一条播报所属的会话、self = IM 会话自己动手、其它值 = 固定那条会话 id。
       面板上下拉与状态行、手机上 /帮助 那张指令表共用这一组，别在别处各写一句。 */
    "接活会话": "Working session",
    "跟随最近播报": "Follow the latest broadcast",
    "IM 会话自己": "This IM session",
    "（本会话）": " (this session)",
    "（已不存在的会话）": " (deleted session)",
    "当前接活：": "Working on: ",
    "当前接活：跟随最近播报（还没有播报，先由本会话处理）":
      "Working on: follow the latest broadcast (nothing broadcast yet — this session handles it)",
    "接活会话已不存在（会回落到本会话）：": "The chosen session no longer exists (falls back to this one): ",
    "手机消息改成跟随最近一条播报的会话": "Phone messages now follow the latest broadcast's session",
    "手机消息改回由 IM 会话自己动手": "Phone messages go back to this IM session",
    "手机消息以后派给「": "Phone messages now go to “",
    /* ── 手机上 /帮助 的指令表（renderer/app-im-agent.js 的 helpText，手机端整段纯文本）
       每条都以「/指令 + 一句说明」的形式出现：改指令时这两边一起改，别只改正则不改说明。 */
    "手机上可以直接发这些（不带斜杠的话就是普通指令，派给当前的接活会话）：":
      "From your phone you can send these (/ off means a normal instruction, routed to the working session):",
    "/切 看有哪些会话，能派给哪一条": "/list — sessions you can hand the message to",
    "/给 2 把消息派给第 2 条（也可以 /给 名字；/给 跟随 恢复跟随最近播报）":
      "/to 2 — hand messages to session 2 (a name works too; /to follow tracks the latest broadcast)",
    "/回 交回 IM 会话自己处理": "/back — handle messages in this IM session again",
    "/模型 看当前模型；/模型 名字 换一只": "/model — show the current model; /model <name> to switch",
    "/压缩 压缩上下文；/清空 清空这条 IM 会话": "/compact — compact context; /clear — clear this IM session",
    "/播报 开 或 /播报 停；/重发 再发一次上一条播报":
      "/push on or /push off; /resend — resend the last broadcast",
    "/确认 执行刚才被拦下的那条；/取消 丢掉它": "/ok — run the blocked one; /cancel — drop it",
    /* ── 目标会话卡在「计划确认」卡上时给手机的两句话（renderer/app-im-agent.js 的 planWaitHint）
       判据是 app-plan.js 的挂起记账（_planDlgPending / _planDlgWait / _planOfferLive），这里只提示，不代点。 */
    "「{name}」正卡在计划确认卡上（那张卡在桌面）：先回桌面点「确认执行」或「取消」，这句我先不发过去（否则会在确认背后白跑一轮）。想换个落点就发 /切 或 /回。":
      "“{name}” is waiting on its plan-confirmation card (that card is on the desktop): click Confirm or Cancel there first — I'm holding this message back so it doesn't run a wasted round behind the dialog. Send /list or /back to route it elsewhere.",
    "「{name}」这一轮只交了一份计划，正等你确认（确认卡在桌面，手机点不到）：回桌面点「确认执行」它才开始跑，跑完会自动播报到手机。":
      "“{name}” only returned a plan this round and is waiting for your confirmation (the card is on the desktop — it can't be tapped from the phone): click Confirm there to start it; the result will be broadcast to your phone when it finishes.",
    /* ── im.guide.*：一站式凭据获取引导（renderer/app-im-bridge.js 的 #imGuide + im-guide.js）
       分组名沿用计划里的 im.guide.*，但本文件的键一律是 T() 里的中文原句（键即原文，zh 直接
       回显键本身），所以这里不写 im.guide.xxx 这种点号键 —— 那样写 t() 永远命中不到。
       面板现在是「QQ / 微信各一块、各一颗按钮」，所以这里按通道排，不再有「QQ ① / 微信 ①」那种分步卡条目：
          · 两个通道各自的状态行 / 一键接通按钮 / 还差什么的说明；
          · 引导会话的过程与失败原因（起不来、超时、答复里没有 json、剪贴板没认出…）；
          · 微信扫码绑定那几行。
       旧分步卡专有的词条（「三步」「一键获取（起 Agent）」「QQ ① / ② / ③」「微信（腾讯 iLink）两步」
       「扫码即绑定」「微信 ① / ②」「凭据已填，还没校验过」「还没有凭据」等）随分步卡一起删了：
       JS 里已无引用，留着就是一片死词条。
       手动区那颗「校验凭据」按钮也删了（真校验只留在引导会话采纳后的那一步），它独占的两条
       「校验凭据」「正在校验并加密保存…」跟着删；采纳后的自动校验还在，只是换了说法
       （「正在加密保存并确认凭据是否可用…」+「凭据可用」/「凭据不可用：」），这三条在上面。
       故意不译的几类（都在同一文件里）：
         · 商品名词：AppID / AppSecret（中英同形，登记了也是原样回显）；
         · 注入给引导会话的正文片段（「【当前面板状态】」「【收尾】」「正文最后给一个 json 代码块…」
           「（来自 MTNode「IM 播报」面板 · …）」「面板里已有 AppID：」「还没有 AppSecret」等）：
           引导正文本身是中文提示词，把标题译成英文只会让同一段里半中半英，更糟；
         · im-guide.js 里运行期拼出来的步骤说明（「QQ 未填完 · 微信未绑定」「最近一次真校验：<时间>」）
           是主进程拼好的整串，键对不上，硬译只会留下半截中文。 */
    "微信": "WeChat",
    /* 状态点（.im-live）的读屏标签：绿点 = 已接通、灰点 = 未接通。面板上不再写
       「QQ 已接通 1020…11」这类状态句（用户口径：状态看那颗点），旧的四条跟着删。 */
    "已接通": "Connected",
    "未接通": "Not connected",
    "一键接通 QQ": "Connect QQ",
    "一键接通微信": "Connect WeChat",
    "点按钮让 Agent 去 QQ 开放平台取 AppID / AppSecret（登录交给你）":
      "Click the button and an agent will fetch the AppID / AppSecret from the QQ open platform (you handle the login)",
    "凭据已保存，正在连 QQ 网关…": "Credentials saved — connecting to the QQ gateway…",
    "已连上 QQ：给机器人发一句话，面板自动认你为本人并完成接通":
      "QQ gateway connected: send the bot one message and this panel registers you automatically",
    "点按钮取二维码，用手机微信扫码确认（码只交给系统浏览器）":
      "Click the button for a QR code and scan it with WeChat (the code only ever goes to your system browser)",
    "已绑定机器人：给机器人发一句话，面板自动认你为本人并完成接通":
      "Bot bound: send it one message and this panel registers you automatically",
    "正在连 QQ 网关；连上后给机器人发一句话就完全接通。":
      "Connecting to the QQ gateway; send the bot one message afterwards to finish.",
    "QQ 凭据已保存，正在连网关；给机器人发一句话就完全接通。":
      "QQ credentials saved — connecting to the gateway; send the bot one message to finish.",
    "已绑定机器人。给机器人发一句话就完成接通（面板会自动登记为本人）。":
      "Bot bound. Send it one message to finish (this panel registers you automatically).",
    "通道报错：": "Channel error: ",
    "已经连上 QQ：给机器人发一句话就完成接通。": "QQ gateway is up — send the bot one message to finish connecting.",
    "QQ 凭据已保存，正在连网关；连不上就展开「配置」看错误。":
      "QQ credentials saved — connecting to the gateway; if it fails, expand “Configure” for the error.",
    /* 通道行右侧那颗「配置」按钮（点开才显示本通道的字段）。
       旧的「手动设置（高级）」折叠区已按用户口径撤掉，那几条只服务它的词条跟着删。 */
    "配置": "Configure",
    /* 状态点第三档的读屏标签（红点 = 通道报错）；绿 / 灰两档见上面的「已接通 / 未接通」 */
    "通道报错": "Channel error",

    "正在加密保存并确认凭据是否可用…":
      "Saving encrypted and checking whether the credentials work…",
    "凭据可用": "Credentials work",
    "凭据不可用：": "Credentials do not work: ",
    /* ── 手机 IM 头像图（主进程 im-avatar.js → preload imAvatar → 面板里那一块）──
       产物是 512×512 的 PNG：图标缩到 76% 居中、四周留白，微信 / QQ 按内切圆裁完四角还在。
       「在文件夹中显示」沿用文件前段既有那条，不重复定义。 */
    "头像图片": "Avatar image",
    "已生成头像（512×512，四周留白防圆形裁切）":
      "Avatar ready (512×512, padded so the round crop never cuts it)",
    "头像生成失败：": "Avatar generation failed: ",
    "正在起引导会话…": "Starting the guide session…",
    "引导已经在跑，等它结束": "A guide is already running — wait for it to finish",
    "引导会话在跑：跟着它开的那一屏操作就行，跑完这里自动采纳。":
      "The guide session is running: follow the screen it opened; this panel adopts the result when it finishes.",
    "引导会话结束了，正在从答复里取凭据…": "The guide session ended — reading the credentials from its reply…",
    "接着上次那条引导会话在跑…": "Following the earlier guide session…",
    /* 「已采纳」在文件前段已有（"Adopted"），这里不重复定义 */
    "已登记为本人：": "Registered as you: ",
    /* ── 最近记录（分页 / 搜索 / 每条收进下拉）与 IM 会话的上下文用量 ── */
    "搜索记录": "Search log",
    "没有匹配的记录": "No matching entries",
    /* 「上一页 / 下一页 / 压缩」文件前段已有同值词条，这里不重复定义 */
    "第 {a} / {b} 页": "Page {a} / {b}",
    "共 {n} 条 · 每页 {p} 条": "{n} entries · {p} per page",
    "上下文：约 {n} tok": "Context: ~{n} tok",
    " / 压缩线 {n}": " / compact at {n}",
    "压缩这条 IM 会话的上下文？较早的消息会折叠成摘要（当前约 {n} tok）。":
      "Compact this IM session's context? Older messages are folded into a summary (currently ~{n} tok).",
    "清空这条 IM 会话的所有消息？播报记录与最近结果不受影响，但「接着刚才那个」的上下文就没了。":
      "Clear every message in this IM session? The push log and recent results stay, but the “continue from earlier” context is gone.",
    "已取消（引导会话本身还在，去会话里按停它）。":
      "Cancelled (the guide session is still there — stop it in the session).",
    "先等这一轮跑完：会话还在运行，插队会把引导话塞进别人的这一轮。":
      "Wait for this round to finish: the session is still running, and cutting in would push the guide text into someone else’s round.",
    "没有可用的会话发送入口（assistSend 未就绪）：展开「配置」手填。":
      "No session send entry is available (assistSend is not ready): expand “Configure” and type the values in.",
    "引导会话超时（20 分钟没有结果）：先看会话里卡在哪，再展开「配置」手填。":
      "The guide session timed out (no result in 20 minutes): see where it got stuck, then expand “Configure” and type the values in.",
    "没能起会话（可能没配模型或网关没起来）：展开「配置」手填。":
      "Could not start a session (no model configured, or the gateway is down): expand “Configure” and type the values in.",
    "引导会话不见了（被删除或换了画布）：重开一次吧。":
      "The guide session is gone (deleted, or the canvas changed): start it once more.",
    "引导会话没跑起来（模型或网关没就绪）：展开「配置」手填。":
      "The guide session never started (model or gateway not ready): expand “Configure” and type the values in.",
    "引导会话结束但没有答复正文：先看会话里是不是报错了。":
      "The guide session ended without reply text: check whether the session reported an error.",
    "没在答复里找到 json 凭据块（```json）：展开「配置」手填。":
      "No json credential block (```json) in the reply: expand “Configure” and type them in.",
    "凭据块缺 AppID 或 AppSecret：展开「配置」手填。":
      "The credential block lacks AppID or AppSecret: expand “Configure” and type them in.",
    "模型没拿到：": "The model could not get them: ",
    "采纳失败（没拿到原因）": "Adoption failed (no reason given)",
    "没拿到原因": "no reason given",

    "二维码过期了：点「扫码绑定微信」重新取一张。":
      "The QR code expired: click “Scan to bind WeChat” for a fresh one.",
    "取不到二维码：": "Could not get the QR code: ",
    "请用手机微信扫码并在手机上确认": "Scan with WeChat on your phone and confirm it there",
    "绑定失败：": "Binding failed: ",
    "机器人": "Bot",
    "已绑定。还没记下你的 ilink id：先给机器人发一句话，再从下面「最近记录」里点「设为本人」。":
      "Bound. Your iLink id is not recorded yet: message the bot once, then click “This is me” in the log below.",
    "已绑定，但还没记下你的 ilink id：先给机器人发一句话，再从下方审计里点「设为本人」。":
      "Bound, but your iLink id is not recorded yet: message the bot once, then click “This is me” in the log below.",
    /* ── IM 会话（renderer/app-im-bridge.js 的 #imAgent → agentHtml / agentAct）──────
       一条固定的「微信 / QQ 播报远控」Agent 会话的控制面：状态行、模型下拉、自动压缩勾选、
       立即压缩 / 清空会话 / 打开这条会话，以及每次动作后那一行回执（成功与失败都在这儿）。
       模型中与「运行中」「第 {n} 轮」「空闲」「没拿到原因」前面已有，不重复定义。
       最后三条是给 renderer/app-im-agent.js（内核，尚未落地）回给手机的那三句预留的：
       内核一旦接上就按这三句发，先登记好，免得英文界面里突然冒中文。 */
    "IM 会话": "IM session",
    "未就绪": "Not ready",
    "IM 会话内核还没加载（renderer/app-im-agent.js）：加载后这里会出现模型、自动压缩与清空按钮。":
      "The IM session kernel has not loaded yet (renderer/app-im-agent.js): once it does, the model picker, auto-compaction and clear controls appear here.",
    "还没有会话": "No session yet",
    /* 拼在「空闲 · 」后面（agentStateText），所以是小写开头、不带前导空格 */
    "已完成 {n} 轮": "completed rounds: {n}",
    "（不在当前服务商清单里）": " (not in this provider’s model list)",
    "接近上限自动压缩": "Auto-compact near the limit",
    "最近一轮：": "Last round: ",
    "还没有跑过": "nothing has run yet",
    "立即压缩": "Compact now",
    "清空会话": "Clear session",
    "打开这条会话": "Open this session",
    "已切换模型：": "Model switched: ",
    "这只模型不属于当前服务商": "That model does not belong to the current provider",
    "这条会话还没建出来": "This session has not been created yet",
    "已开启接近上限自动压缩": "Auto-compaction near the limit is on",
    "已关闭接近上限自动压缩": "Auto-compaction near the limit is off",
    "正在压缩…": "Compacting…",
    "压缩没成功：": "Compaction failed: ",
    "已压缩": "Compacted",
    "正在跑，等这一轮结束再清空": "It is running — wait for this round to end before clearing",
    "清空没成功：": "Could not clear: ",
    "已清空": "Cleared",
    "已打开这条会话": "Opened this session",
    /* 内核（renderer/app-im-agent.js）回给手机的三句，暂未落地 */
    "已排队，前面还有一轮": "Queued behind the round that is running",
    "播报已暂停": "Broadcasts paused",
    "已重发上一条": "Last broadcast sent again",
    /* ── IM 双模轻聊（chat / agent）与英文斜杠指引 ── */
    "对话模式": "Chat mode",
    "轻聊（秒回 · 推荐）": "Light chat (fast · recommended)",
    "工具远控（可操作桌面）": "Agent tools (desktop control)",
    "手机直接发消息 = 轻聊秒回；需要桌面动手发 /do 任务；发 /help 看全部指令。":
      "Send text for fast chat; use /do <task> for desktop tools; send /help for all commands.",
    "已切到工具远控模式（agent）：后续消息直接调用精简桌面工具":
      "Switched to Agent mode: messages will run with slim desktop tools",
    "已切到轻聊模式（chat）：直接聊天秒回，需要工具时发 /do 任务":
      "Switched to Light chat mode: fast replies; send /do <task> when tools are needed",
    "轻聊模式（chat）": "Light chat (chat)",
    "工具模式（agent）": "Agent tools (agent)",
    "MTNode 微信 / QQ 使用指南（当前：{mode}）：": "MTNode WeChat / QQ guide (mode: {mode}):",
    "直接发文字 = 轻聊对话（秒回，可问桌面近况与播报）": "Plain text = fast light chat (knows desktop status & broadcasts)",
    "/do 任务 = 单次调用桌面工具干活（如：/do 查下项目版本）": "/do <task> = run one task with desktop tools (e.g. /do check version)",
    "/mode chat | /mode agent = 切换默认模式（也可直接发 /chat 或 /agent）":
      "/mode chat | /mode agent = switch default mode (or /chat, /agent)",
    "/status = 查看当前模式、接活会话与桌面运行状态": "/status = show current mode, target session & running tasks",
    "/list = 查看有哪些桌面会话可派活": "/list = list desktop sessions you can route to",
    "/to 2 = 把消息派给第 2 条会话（也支持 /to 名字、/to follow 跟随播报）":
      "/to 2 = route messages to session #2 (or /to <name>, /to follow)",
    "/back = 交回 IM 本会话": "/back = switch routing back to this IM session",
    "/model [名字] = 查看或切换当前模型": "/model [name] = show or switch the current model",
    "/push on | /push off = 开启或暂停完成播报；/resend 重发上一条":
      "/push on | /push off = resume or pause broadcasts; /resend resends the last one",
    "/compact = 压缩上下文；/clear = 清空本会话": "/compact = compact context; /clear = clear this IM session",
    "/ok 或 /cancel = 确认或取消高危指令（直接回「确认 / 取消」也行）":
      "/ok or /cancel = confirm or cancel a risky command",
    /* 内核（renderer/app-im-agent.js）回给手机 / 面板的那些句子。
       注入给模型的提示词片段（【最近播报】…、【用户从手机发来】、（提醒：… 不在表里 ——
       它们是人设正文的一部分，翻成英文只会让同一段半中半英。 */
    "会话接口不可用（newAgentSession 缺失），IM 会话没建起来":
      "Session API unavailable (newAgentSession missing) — the IM session was not created",
    "IM 会话没建起来": "The IM session was not created",
    "已送达": "delivered",
    "上下文压缩没有生效（没有可压缩的内容或模型调用失败）":
      "Context compaction had no effect (nothing to compact, or the model call failed)",
    "没跑成：": "Not run: ",
    "这一条是空的，没有执行。": "This message is empty — nothing was executed.",
    "没跑成：会话发送入口不可用（agentSessionSend 缺失）":
      "Not run: the session send entry is unavailable (agentSessionSend missing)",
    "这一轮没有拿到文字答复（可能没跑起来，或者只有工具调用）：可以打开桌面上的「{title}」看现场。":
      "No text reply from this round (it may not have started, or it only made tool calls). Open \"{title}\" on the desktop to see what happened.",
    "（这一轮没有文字输出）": "(this round produced no text)",
    "当前模型：": "Current model: ",
    "可选：": "Available: ",
    "没换成：": "Could not switch: ",
    "用法：/播报 开 或 /播报 停": "Usage: /broadcast on  or  /broadcast off",
    "没设成：": "Could not set: ",
    "播报已恢复": "Broadcasts resumed",
    "还没有可重发的播报": "No broadcast to resend yet",
    "没有等你确认的指令": "There is no command waiting for your confirmation",
    "已取消，这条指令没有执行。": "Cancelled — this command was not executed.",
    "这条指令看着有风险": "This command looks risky",
    "原文：": "Original: ",
    "回复「确认」执行，回复「取消」丢弃。": "Reply \"confirm\" to run it, or \"cancel\" to discard it.",
    "没选模型": "No model selected",
    "只有：": "only: ",
    "压缩入口不可用（agentCompactRun 缺失）":
      "Compaction entry unavailable (agentCompactRun missing)",
    "压缩超时了（模型没有响应），可以稍后再试": "Compaction timed out (the model did not respond) — try again later",
    "（AppID ": "(AppID ",
    /* 本轮新增：转录按钮 / 文本区 / 运行前闸门（音频节点自己转写，文字节点只取文字） */
    "转录": "Transcribe",
    "已转录": "Transcribed",
    "清空转录": "Clear transcript",
    "转录中…（第 {i}/{n} 句）": "Transcribing… (sentence {i}/{n})",
    "把这段音频转成文字（本机 SenseVoice 模型，与麦克风听写同一个）":
      "Turn this audio into text (local SenseVoice model — the same one the microphone dictation uses)",
    "先选择音频文件": "Pick an audio file first",
    "先选择音频文件，再点「转录」": "Pick an audio file first, then click “Transcribe”",
    "（点「转录」把这段音频转成文字；也可以在这里直接改错字）":
      "(Click “Transcribe” to turn this audio into text; you may also fix typos right here)",
    "（先选择音频文件，再点「转录」）": "(Pick an audio file first, then click “Transcribe”)",
    "转录还没完成：": "Transcription did not finish: ",
    "音频文件已变动，但该节点的转录是你手改过的：未自动重转（想刷新请在音频节点上点「重新转录」）":
      "The audio file changed, but this node’s transcript was edited by hand: it was not re-transcribed (click “Re-transcribe” on the audio node to refresh)",
    "音频转写没能完成": "Audio transcription did not complete",
    "全应用同一份：状态栏话筒听写、应用窗口听写、画布音频节点转录都用它，只下载一次":
      "One shared model for the whole app: the status-bar mic, in-app dictation and canvas audio-node transcription all use it, downloaded once",
    "使用范围": "Scope",
    "音频转写": "Audio transcript",
    "本地语音识别（SenseVoice）": "Local speech recognition (SenseVoice)",
    "本地语音转写（SenseVoice）": "Local speech-to-text (SenseVoice)",
    "音频文件不存在或已被移动": "The audio file is missing or was moved.",
    "已重新转写": "Re-transcribed",
    "已转写": "Transcribed",
    "转写中…": "Transcribing…",
    "模型未就绪": "Model not ready",
    /* 冷起窗口（提供者名单为空）：节点这条以前当场报「不可用」，现在与话筒同口径退避重试 */
    "语音服务启动中": "Speech service starting",    "语音服务正在启动（首次约一两秒）：稍等一下再点运行":
      "The speech service is starting (about a second or two on first use): wait a moment and press run again",
    "语音服务不可用": "Speech service unavailable",
    "待转写": "Not transcribed yet",
    "语音模型…": "Speech model…",
    "（点 ▶ 运行时自动转写；也可在此直接改错字）":
      "(Press ▶ to transcribe automatically; you may also fix typos right here)",
    "重新转写": "Re-transcribe",
    "语音识别服务不可用（本机 dsh 运行时的语音能力没起来）":
      "Speech recognition is unavailable (the local dsh runtime exposes no speech service)",
    "语音模型尚未下载": "The speech model has not been downloaded yet",
    "语音模型尚未下载（首次识别会自动下载）":
      "The speech model is not downloaded yet (first use downloads it automatically)",
    "正在下载语音模型（首次使用，约 239MB）":
      "Downloading the speech model (first use, ≈239MB)",
    "语音模型已就绪": "The speech model is ready",
    "语音模型准备失败（可重试下载）": "Speech model preparation failed (you can retry the download)",
    "语音模型还没就绪：先点「下载语音模型」，下载完再转写":
      "The speech model is not ready: click “Download speech model”, then transcribe",
    "语音识别服务不可用：稍后重试（或点「重新检查语音服务」）":
      "Speech recognition is unavailable: retry later (or click “Check the speech service again”)",
    "该语言不被当前语音模型支持": "The current speech model does not support this language",
    "连不上语音服务（检查网络，或确认本地语音服务在运行）":
      "Cannot reach the speech service (check the network, or that the local speech service is running)",
    "语音识别没能完成（稍后再试）": "Speech recognition did not complete (try again later)",
    "语音转写需要工作目录：先打开一张画布（或选好工作目录）再试":
      "Speech-to-text needs a working directory: open a canvas (or pick a working directory) first",
    "状态": "Status",
    "检查中…": "Checking…",
    "预计占用": "Estimated size",
    "识别模型约 239MB（首次使用自动下载到本机，离线可用）":
      "≈239MB model (downloaded to this machine on first use; works offline afterwards)",
    "识别语言": "Language",
    "自动": "Auto",
    "下载源": "Download source",
    "自动（按官方顺序探测）": "Automatic (probe the official order)",
    "下载语音模型": "Download speech model",
    "重新检查": "Check again",
    "下载中…": "Downloading…",
    "正在准备语音模型…": "Preparing the speech model…",
    "关闭": "Close",
    "语音状态未知": "Speech status unknown",
    "状态与设置": "Status & settings",
    "安装失败：": "Install failed: "
  });
  /* ── Breeze（breeze_gen）的两个文本框：renderer/app-nodes.js 的 breezeTextBoxesFor
     （BREEZE_TEXT_BOXES 的 placeholder / title / tip 都在那儿，界面上只留输入框本身）与设置窗那一格
     （renderer/app-canvas.js）。口径：端子有输入 → 只读回显；端子为空 → 可编辑。
     **本节点不做转录**：参考文本由用户填或从端口 2 接进来，所以这里没有 SenseVoice 词条。 */
  Object.assign(EN, {
    "输入文本（需要念的）": "Input text (the words to speak)",
    "参考文本（参考音频对应的文字）": "Reference text (words of the reference audio)",
    "（端口 0 有文本时这里只读回显；没有就写要念的文字）":
      "(Read-only while port 0 has text; otherwise write the words to speak here)",
    "（端口 2 有文本时这里只读回显；没有就写参考音频对应的文字）":
      "(Read-only while port 2 has text; otherwise write the words of the reference audio here)",
    "端子为空时，这个框里的文字就是本次要合成的内容":
      "With the port empty, the text in this box is what gets synthesized",
    "本次要用的参考文本：留空时若选了音色库音色，就用音色库自带的那份":
      "The reference text for this run: left empty, a selected library voice falls back to its own transcript",
    "端子优先：端口 0 有输入时这里只读":
      "Ports win: this box is read-only while port 0 has input",
    "端子优先：端口 2 有输入时这里只读":
      "Ports win: this box is read-only while port 2 has input",
    "清掉这个框里的文字（端子有输入时这一格本来就不归你改）":
      "Clear the text in this box (with a port wired, this box is not yours to edit anyway)",
    "选了音色库音色：这个框留空时，合成用音色库自带的那份参考文本":
      "Library voice selected: with this box empty, synthesis uses the transcript bundled with that voice",
    "文本（端子有输入时只读，端子为空才可编辑）":
      "Text (read-only while a port has input; editable only when the port is empty)",
    "文本区块不可用（renderer/app-nodes.js 未加载）":
      "Text block unavailable (renderer/app-nodes.js is not loaded)",
    "文本区块未能加载（详见控制台）": "Text block failed to load (see the console)",
    "待合成文本为空：请在「输入文本」框里填写，或从端口 0 接上文本来源":
      "Text to synthesize is empty: fill in the “Input text” box, or wire a text source into port 0",
    "参考音频走端口 1（端口 2 接音频 / 视频输入节点时也算参考音频）；端口为空时用设置里的音色":
      "Reference audio comes in on port 1 (an audio/video input node wired to port 2 counts as reference audio too); with the ports empty the voice picked in settings is used",
    "参考音频必须与参考文本成对提供（请在节点的「参考文本」框里填写，或把音频节点的「转写输出」接到端口 2）":
      "Reference audio and reference text must be provided as a pair (fill in the node’s “Reference text” box, or wire the audio node’s “transcript output” into port 2)",
    "参考音频端子（端口 2 的音频）": "Reference audio port (audio from port 2)",
    "参考文稿口接的是音频 / 视频节点：先在它上面点「转录」，把它的转写输出接到本口就是参考文本（本节点不做转录）":
      "Port 2 is wired to an audio/video node: click “Transcribe” on that node first, then wire its transcript output here to become the reference text (this node never transcribes by itself)",
    "这个口上给的是音频 / 视频（不是文字，这里不会显示那串路径）：它会当本节点的参考音频用；参考文本请在框里填，或把音频节点的「转写输出」接到本口":
      "This port carries audio/video, not text (the path is never shown here): it is used as this node’s reference audio, so provide the reference text by filling in the box or by wiring the audio node’s “transcript output” into this port",
  });
  Object.assign(EN, {
    "正在下载工作流：": "Downloading workflow: ",
    "已下载到本机工作流库：": "Downloaded to the local workflow library: ",
    "（用「工作流库」插入到当前画布）":
      " (insert it into the current canvas via the workflow library)",
    "创意工坊": "Creative Workshop",
    "创意工坊：浏览 / 下载公开模板与 Skill，登录后可上传与管理自己的条目":
      "Creative Workshop: browse / download public templates & skills; sign in to upload and manage yours",
    "创意工坊：浏览 / 下载公开模板，登录后可上传与管理自己的模板":
      "Creative Workshop: browse / download public templates & skills; sign in to upload and manage yours",
    "模板": "Templates",
    "技能": "Skills",
    "个技能": " skills",
    " 个技能": " skills",
    "搜索技能、标签或 skillName…": "Search skills, tags, or skillName…",
    "暂无技能": "No skills yet",
    "没有匹配的技能": "No matching skills",
    "官方优先": "Official first",
    "官方": "Official",
    "官方 Skill": "Official skill",
    "技能标题…": "Skill title…",
    "介绍这个技能能做什么…": "Describe what this skill does…",
    "版本": "Version",
    "技能名（不可改）：": "Skill name (immutable): ",
    "标记为官方 Skill（ms2308）": "Mark as official skill (ms2308)",
    "选择 SKILL.md / 附件…": "Choose SKILL.md / extras…",
    "选择 SKILL.md 与附加文件": "Choose SKILL.md and attachments",
    "拖入 SKILL.md 与附加文件": "Drop SKILL.md and attachments here",
    "支持多选文件，或拖入整个技能文件夹；将自动填写标题、描述、版本":
      "Multi-select files, or drop a skill folder; title, description, and version fill automatically",
    "拖入或选择 SKILL.md 与附件（可多选/整夹）；自动填写标题与描述；需含 frontmatter name（kebab-case）":
      "Drop or choose SKILL.md plus extras (multi-select / folder); auto-fills title & description; requires frontmatter name (kebab-case)",
    "已载入技能包": "Loaded skill bundle",
    "请包含 SKILL.md": "Include a SKILL.md",
    "只能包含一个 SKILL.md": "Only one SKILL.md is allowed",
    "未检测到可上传的文件": "No uploadable files detected",
    "已添加附件（未含 SKILL.md，表单字段未改）":
      "Attachments added (no SKILL.md; form fields unchanged)",
    "粘贴 Markdown": "Paste Markdown",
    "粘贴完整 SKILL.md…": "Paste full SKILL.md…",
    "内容为空": "Content is empty",
    "已粘贴 Markdown": "Markdown pasted",
    "最大 1MB": "max 1MB",
    "需含 frontmatter name（kebab-case）": "Requires frontmatter name (kebab-case)",
    "编辑时可只改标题/标签/版本；重选文件会覆盖工坊正文（需填新版本）":
      "When editing you may change title/tags/version only; re-selecting overwrites the workshop body (new version required)",
    "发布技能": "Publish skill",
    "请先选择或粘贴 SKILL.md": "Choose or paste a SKILL.md first",
    "请先选择、粘贴或编写 SKILL.md": "Choose, paste, or write a SKILL.md first",
    "使用本机技能": "Use local skill",
    "选择本机技能": "Choose a local skill",
    "本机暂无可载入的技能": "No local skills to load",
    "载入": "Load",
    "载入后可编辑并发布到工坊（仅上传者可更新已有条目）":
      "After loading, edit and publish to the workshop (only the uploader can update an existing entry)",
    "已载入本机技能": "Loaded local skill",
    "本机技能名与工坊条目不一致，不能覆盖该条目":
      "Local skill name does not match this workshop entry",
    "正在加载工坊正文…": "Loading workshop body…",
    "已加载工坊正文": "Loaded workshop body",
    "已编辑正文": "Body edited",
    "技能正文（可在此直接修改）": "Skill body (edit here)",
    "SKILL.md 全文…": "Full SKILL.md…",
    "可直接改下方正文并保存到工坊（需新版本）；也可从本机技能载入。本机副本不会自动跟着变。":
      "Edit the body below and save to the workshop (new version required); or load a local skill. Local copies do not auto-update.",
    "不可更改 skill name（当前为 ": "Cannot change skill name (current: ",
    "保存本机修改": "Save local changes",
    "已载入本机技能，修改后点「保存本机修改」":
      "Local skill loaded; click “Save local changes” after editing",
    "本机技能已保存（未自动同步工坊）":
      "Local skill saved (not synced to the workshop)",
    "请填写版本号": "Enter a version",
    "确认覆盖工坊中的技能正文？修改立即生效；本机已下载副本需手动更新。":
      "Overwrite the published skill body? Changes apply immediately; local copies stay until you update manually.",
    "覆盖技能": "Overwrite skill",
    "已删除技能": "Skill deleted",
    "下载技能": "Download skill",
    "更新技能": "Update skill",
    "下载技能到本机后，智能节点可通过 / 使用。确定下载？":
      "Download this skill locally so agent nodes can use it via /. Continue?",
    "将用工坊版本覆盖本机技能「{name}」。确定更新？":
      "Overwrite local skill \"{name}\" with the workshop version. Continue?",
    "技能名无效": "Invalid skill name",
    "技能内容解码失败": "Failed to decode skill content",
    "已更新技能 ": "Updated skill ",
    "已下载技能 ": "Downloaded skill ",
    "技能预览": "Skill preview",
    "加载技能中…": "Loading skill…",
    "本机已安装": "Installed locally",
    "工坊有新版本，需手动更新": "Newer workshop version available — update manually",
    "只读预览 · 下载后才会写入本机": "Read-only preview · downloads write to this machine",
    "更新到本机": "Update locally",
    "下载到本机": "Download locally",
    "有更新": "Update available",
    "已更新 ": "Updated ",
    "线上目录已换新版，点此覆盖本机技能":
      "The online catalog has a newer version — click to overwrite the local skill",
    "重新下载并覆盖本机技能": "Download again and overwrite the local skill",
    "将用线上目录版本覆盖本机技能「{name}」。确定更新？":
      "The online catalog version will overwrite the local skill “{name}”. Update?",
    "已安装（可再更新）": "Installed (can update again)",
    "选择 SKILL.md": "Choose SKILL.md",
    "每个文件不能超过 200KB": "Each file must be ≤ 200KB",
    "每个文件不能超过 200KB（当前 ": "Each file must be ≤ 200KB (now ",
    "每个文件 ≤200KB": "≤200KB per file",
    "附加文件（可选，如 schemas.md；每个 ≤200KB）":
      "Extra files (optional, e.g. schemas.md; ≤200KB each)",
    "添加附件…": "Add attachments…",
    "清除附件": "Clear attachments",
    "未选择附件": "No attachments",
    "已选 ": "Selected ",
    " 个附件": " attachment(s)",
    "附加文件不能超过 32 个": "At most 32 extra files",
    "附加文件不要使用 SKILL.md": "Do not use SKILL.md as an attachment",
    "文件名不合法：": "Invalid file name: ",
    "选择技能附加文件": "Choose skill attachments",
    "技能附件": "Skill attachments",
    "技能文件不能超过 1MB": "Skill file must be ≤ 1MB",
    "技能不能超过 1MB（当前 ": "Skill must be ≤ 1MB (now ",
    "文件为空": "File is empty",
    "上传": "Upload",
    "我的": "Mine",
    "登录": "Sign in",
    "注册": "Register",
    "修改密码": "Change password",
    "旧密码": "Current password",
    "新密码（6-72 位）": "New password (6-72 characters)",
    "再次输入新密码": "Confirm new password",
    "两次输入的新密码不一致": "New passwords do not match",
    "新密码不能与旧密码相同": "New password must differ from the current one",
    "密码已修改": "Password updated",
    "退出": "Sign out",
    "用户名": "Username",
    "密码": "Password",
    "昵称": "Nickname",
    "用户名（3-24 位字母、数字或下划线）": "Username (3-24 letters, digits, or _)",
    "密码（6-72 位）": "Password (6-72 characters)",
    "昵称（1-32 位）": "Nickname (1-32 characters)",
    "修改昵称": "Change nickname",
    "昵称已更新": "Nickname updated",
    "请输入昵称": "Enter a nickname",
    "昵称会显示在账户菜单与论坛等处":
      "Your nickname shows in the account menu, forum, and elsewhere",
    "获赞 ": "Likes ",
    "被下载 ": "Downloads ",
    "下载量": "Downloads",
    "点赞量": "Likes",
    "最新": "Newest",
    "搜索模板或标签…": "Search templates or tags…",
    "全部": "All",
    "暂无模板": "No templates yet",
    "没有匹配的模板": "No matching templates",
    "工坊加载中…": "Loading workshop…",
    "加载失败：": "Failed to load: ",
    "创意工坊不可用：": "Creative Workshop unavailable: ",
    "网格视图": "Grid view",
    "列表视图": "List view",
    "知道了": "Got it",
    "工作目录无效": "Invalid working directory",
    "以下工作目录不存在或不是有效文件夹，已自动清空。请重新选择有效目录，以免影响画布助手、智能任务与相对路径保存。":
      "These working directories do not exist or are not valid folders and were cleared. Choose a valid directory so the canvas assistant, agent tasks, and relative save paths keep working.",
    "该路径不存在或不是有效文件夹，已自动清空。请重新选择有效的工作目录。":
      "This path does not exist or is not a valid folder and was cleared. Please choose a valid working directory.",
    "画布工作目录": "Canvas working directory",
    "画布助手工作目录": "Canvas assistant working directory",
    "智能会话": "Agent session",
    /* ── 「无模型」（模型不可见不再弹提示，改成静默的派生状态）──
       判据唯一真源 = renderer/app.js 的 nodeModelGate / nodeModelStaleLabel：节点头摘要与
       节点设置照实显示，画布加载 / 切画布 / 导入模板全程零弹窗，用户点 ▶ 启动时才提示一次。
       原来那套「无效服务商 / 模型」逐个询问 + 批量替换弹窗与整批词条已随功能一并移除。 */
    "无模型": "No model",
    "（无模型）": "(no model)",
    "（本机不存在）": "(not on this machine)",
    "无模型：本机没有该节点的服务商「{name}」，请在节点设置里重新选择服务商与模型":
      "No model: provider \"{name}\" is not on this machine — pick a provider and model in the node settings",
    "无模型：该节点还没选服务商，请在节点设置里选好服务商与模型":
      "No model: this node has no provider yet — pick a provider and model in the node settings",
    "无模型：该服务商在本机没有可用模型，请在设置 · 模型服务里补上模型":
      "No model: this provider has no usable model on this machine — add one in Settings · Model services",
    "无模型：服务商「{name}」在本机没有这一形态的模型，请在设置 · 模型服务里补上模型或改模型类型":
      "No model: provider \"{name}\" has no model of this kind on this machine — add one or fix the model kind in Settings · Model services",
    "无模型：模型「{model}」在本机不存在，请在节点设置里重新选择模型":
      "No model: \"{model}\" is not on this machine — pick another model in the node settings",
    "无模型：本机没有带 API Key 的文本服务商，请在设置 · 模型服务里配一家":
      "No model: no text provider with an API Key on this machine — set one up in Settings · Model services",
    "无模型，未启动：": "No model, not started: ",
    "（请在各自节点的设置里选好服务商与模型）":
      " (pick a provider and model in each node's settings)",
    "（无可用模型）": "(No models available)",
    "工作目录无效，已改用默认目录": "Working directory was invalid; using the default directory",
    "下载": "Download",
    "点赞": "Like",
    "已点赞": "Liked",
    "编辑": "Edit",
    "源码": "Source",
    "表单": "Form",
    "只读节点（拆分出来的那一颗）": "Read-only node (this one was split off)",
    "只读（内容来自上游，改就在上游改）": "Read-only (content comes from upstream; edit it there)",
    "切回 JSON 表单（逐键查看这份只读内容）": "Switch back to the JSON form (read this read-only content key by key)",
    "（只读内容：源码可看，改要在上游改）": " (read-only content: the source is viewable, edit it upstream)",
    "确认删除": "Confirm delete",
    "标题": "Title",
    "功能描述": "Description",
    "标签": "Tags",
    "预览图像（可选，最长边 640）": "Preview image (optional, max side 640)",
    "选择预览图像": "Choose preview image",
    "清除预览": "Clear preview",
    "已清除预览": "Preview cleared",
    "使用当前画布": "Use current canvas",
    "选择 .mtnodes 文件": "Choose .mtnodes file",
    "选择 .mtnodes 模板文件": "Choose .mtnodes template file",
    "粘贴 Base64": "Paste Base64",
    "已选择当前画布": "Using current canvas",
    "已选择文件：": "File selected: ",
    "已粘贴 Base64": "Base64 pasted",
    "请先选择或粘贴模板文件": "Choose or paste a template file first",
    "请填写标题": "Enter a title",
    "上传成功": "Uploaded",
    "已保存修改": "Changes saved",
    "确认覆盖工坊中的模板画布？本地预览/下载缓存将同步更新。":
      "Overwrite the published template canvas in the workshop? Local preview/download cache will be updated.",
    "编辑时可不重新选文件（仅改标题等）；选择新画布将覆盖工坊模板":
      "You can skip the file to edit title/tags only; choosing a new canvas overwrites the workshop template",
    "已删除模板": "Template deleted",
    "导入将打开为新画布，当前画布会保留。确定下载？": "This will open as a new canvas; the current one is kept. Download?",
    "点赞需要登录": "Sign in to like",
    "上传需要登录": "Sign in to upload",
    "请先登录后再上传": "Sign in before uploading",
    "点击选择已有标签，或输入后回车添加": "Click an existing tag, or type and press Enter to add",
    "添加标签…": "Add a tag…",
    "最多 8 个标签": "Up to 8 tags",
    "无预览": "No preview",
    "共 ": "Total ",
    " 个模板": " templates",
    "已登录": "Signed in",
    "未登录": "Not signed in",
    "取消编辑": "Cancel edit",
    "保存修改": "Save changes",
    "发布模板": "Publish",
    "登录成功": "Signed in",
    "注册成功": "Registered",
    "已退出": "Signed out",
    "上一页": "Prev",
    "下一页": "Next",
    "第 ": "Page ",
    " 页": "",
    "将打开为新画布": "Will open as a new canvas",
    "粘贴 .mtnodes 的 Base64 内容：": "Paste Base64 of a .mtnodes file:",
    "模板标题…": "Template title…",
    "介绍这个模板能做什么…": "What this template does…",
    "获赞": "Likes received",
    "被下载": "Downloads received",
    "图像尺寸与文件大小（用于评估视觉输入 token）":
      "Image size and file size (for estimating vision input tokens)",
    "文件名 · 尺寸 · 大小（用于评估视觉输入 token）":
      "Filename · dimensions · size (for estimating vision input tokens)",
    "文件名：": "Filename: ",
    "（无法读取）": "(unavailable)",
    "批量模式：各条目并行运行，输出批量结果":
      "Batch mode: run all items in parallel, output batch results",
    "当前聚合 → 点击改为批量（各条目并行）":
      "Currently Aggregate → click to switch to Batch (all items in parallel)",
    "运行队列": "Run queue",
    " 处理中": " running",
    " 等待": " waiting",
    /* 运行队列汇总计数后缀（同 " running" / " waiting" 的用法：数量 + 后缀） */
    " 会话": " sessions",
    " 后端生成中": " backend generating",
    "处理中": "Running",
    "等待中": "Waiting",
    "点击定位到节点": "Click to focus node",
    "节点不在当前画布": "Node is not on this canvas",
    /* ===== 运行队列 = 全应用运行总览：跨画布定位 / 逐条终止 / 后端生成状态 ===== */
    "跨画布定位": "Click to switch canvas and focus node",
    "点击查看调研进度": "Click to view research progress",
    "点击打开该会话": "Click to open this session",
    "停止该会话": "Stop this session",
    /* 运行队列里的「并行任务」行：计划并行组（看得见 · 停得掉） */
    "并行任务": "Parallel tasks",
    " 并行任务": " parallel tasks",
    "并行": "Parallel",
    "未命名并行组": "Unnamed group",
    "停止该并行任务组": "Stop this parallel task group",
    "停止该会话与并行任务组": "Stop this session and its parallel task group",
    /* 会话列表条目：并行组在跑时条目同样显示「运行中」，悬浮说明它为什么在转圈 */
    "计划并行任务运行中（不打断你继续发消息）":
      "Parallel plan tasks are running (this doesn't block you from sending a new message)",
    "停止画布助手": "Stop canvas assistant",
    "会话已不存在": "Session no longer exists",
    "节点已不存在": "Node no longer exists",
    "排队生成": "Queued generation",
    "在途生成": "Generation in flight",
    "节点预览": "Node preview",
    "点击查看大图": "Click to view full image",
    /* 研究视图里 ```mermaid / ```pele 渲出来的图：灯箱标题与导出失败的提示 */
    "关系图": "Diagram",
    "这张图打不开大图（导出失败）": "Can't open this diagram at full size (export failed)",
    /* 图像预览灯箱：默认整图适应窗口高度，滚轮缩放 / 点击放大 / 拖动平移 */
    "缩小": "Zoom out",
    "放大": "Zoom in",
    "适应窗口": "Fit",
    "整图适应窗口": "Fit the whole image to the window",
    "原始大小": "Actual size (1:1)",
    "滚轮缩放 · 点击放大 · 放大后可拖动平移":
      "Wheel to zoom · click to zoom in (Shift+click out) · drag to pan once zoomed",
    /* 视频大屏（renderer/app-mediaview.js 的 openVideoScreen）：独立预览窗，可拖动 / 可调大小 */
    "视频预览": "Video preview",
    "铺满 / 还原": "Fill the window / restore",
    "拖右下角调整大小": "Drag the bottom-right corner to resize",
    "关闭（Esc）": "Close (Esc)",
    "加载中…": "Loading…",
    "加载模板中…": "Loading template…",
    "已从本地缓存导入": "Imported from local cache",
    "只读预览 · 已缓存，下载时无需重复拉取":
      "Read-only preview · cached; download will not re-fetch",
    "只读预览 · 已写入本地缓存，下载时将直接导入":
      "Read-only preview · cached locally; download will import directly",
    "大小 ": "Size ",
    "模板不能超过 10MB（当前 ": "Template must be ≤ 10MB (now ",
    "上游输出更新时自动保存到指定路径":
      "Auto-save to the path when upstream output updates",
    "管理员": "Admin",
    "最大 10MB": "max 10MB",
    "审批": "Approvals",
    "更新": "Update",
    "下载中": "Downloading",
    "重启并更新": "Restart & update",
    "安装更新": "Install update",
    "发现新版本": "Update available",
    "发现新版本 v": "Update available: v",
    "，是否下载并安装？": " — download and install?",
    "，是否下载更新？": " — download the update?",
    "，点击下载并安装": " — click to download & install",
    "，点此下载（下载完不会自动安装）":
      " — click to download (it will not install by itself)",
    "开始下载并更新": "Download & update",
    "开始下载": "Download",
    "稍后重启": "Later",
    "立即安装并重启": "Install & restart",
    "稍后": "Later",
    "更新已就绪": "Update ready",
    "更新包已下载完毕（v": "Update package downloaded (v",
    "将自动差分下载更新包（仅变更部分），下载完成后静默安装并重启（不弹出安装向导）。当前版本：v":
      "Will differentially download only changed blocks, then silently install and restart (no installer wizard). Current: v",
    "将差分下载更新包（仅变更部分），下载期间可继续使用。下载完成后请重启以完成静默安装。当前版本：v":
      "Will differentially download only changed blocks. You can keep working while it downloads. Restart afterward to finish the silent install. Current: v",
    "将差分下载更新包（仅变更部分），下载期间可继续使用。下载完成后会后台静默安装，安装完毕后自动重新打开应用。当前版本：v":
      "Will differentially download only changed blocks. You can keep working while it downloads. After download, it installs silently in the background and the app reopens automatically. Current: v",
    "安装需要替换正在运行的程序文件，请重启以完成静默安装。选择「稍后重启」后，下次退出应用时也会自动安装。当前版本：v":
      "Installing needs to replace running program files. Restart to finish the silent install. If you choose Later, it will also install the next time you quit. Current: v",
    "安装会在后台静默进行（不弹出安装向导），安装完毕后会自动重新打开应用。选择「稍后」则下次退出应用时再安装。当前版本：v":
      "Installation runs silently in the background (no installer wizard). When it finishes, the app reopens automatically. Choose Later to install the next time you quit. Current: v",
    "正在下载更新…": "Downloading update…",
    "开始下载更新（差分包）…": "Downloading update (differential)…",
    "更新已下载，即将静默安装并重启…": "Update downloaded — silently installing and restarting…",
    "更新已下载完毕，请重启以完成安装": "Update downloaded — restart to finish installing",
    "更新已下载完毕：将后台静默安装，完成后自动重新打开应用":
      "Update downloaded — silent background install, then the app reopens automatically",
    "更新已就绪，点击重启以完成安装": "Update ready — click to restart and finish installing",
    "已下载，点「重启并更新」才会安装（这台机器走静默安装，装完自动重新打开）":
      "Downloaded — click “Restart & update” to install (this machine installs silently; the app reopens automatically)",
    "已选择稍后重启；退出应用时将自动完成安装":
      "Will install when you quit the app",
    "已选择稍后；退出应用时将后台静默安装并自动重新打开":
      "Will silently install and reopen when you quit the app",
    "更新失败：": "Update failed: ",
    /* 设置最底部的「手动更新（同版本号重装）」：不比对版本号，直接重装更新源里那份包 */
    "手动更新（同版本号重装）": "Manual update (reinstall same version)",
    "普通更新只在线上版本号更高时才可用。这里不比对版本号：直接用更新源里那份安装包重装一遍，适合极小更新与测试。下载与静默安装过程与正常更新完全一致，安装时应用会短暂重启。":
      "Regular updates only work when the online version number is higher. This one skips the version comparison and reinstalls the package already on the update server — handy for tiny patches and testing. Download and silent install behave exactly like a normal update; the app restarts briefly while installing.",
    "立即手动更新（重装更新源那份包）": "Manual update (reinstall the package on the server)",
    "不比对版本号，直接用更新源里那份包重装一次（极小更新与测试用）":
      "Skip the version comparison and reinstall the package on the update server (for tiny patches and testing)",
    "确定手动更新？": "Start a manual update?",
    "将不比对版本号，直接用更新源里那份安装包重装一次（可能是同一个版本号 v":
      "The version number will not be compared; the installer on the update server reinstalls directly (it may well be the same version v",
    "）。下载完成后会在后台静默安装并自动重新打开应用；期间请先保存当前工作。":
      "). After downloading it installs silently in the background and the app reopens automatically — save your work first.",
    "手动更新": "Manual update",
    "开始更新": "Start update",
    "正在检查并下载…": "Checking and downloading…",
    "已开始手动更新，将后台静默安装":
      "Manual update started — it will install silently in the background",
    /* 手动更新：本次安装会弹出可见的安装向导（installWizard）时的说法 ——
       文案要指向「安装窗口里看进度」，不再说「静默」。 */
    "已开始手动更新：下载完会弹出安装向导，装完自动重新打开":
      "Manual update started — the installer wizard opens when the download finishes and the app reopens automatically after it",
    "）。下载完成后会弹出安装向导（窗口里显示进度），装完自动重新打开应用；期间请先保存当前工作。":
      "). When the download finishes the installer wizard opens (it shows progress in its window) and the app reopens automatically afterwards — save your work first.",
    "普通更新只在线上版本号更高时才可用。这里不比对版本号：直接用更新源里那份安装包重装一遍，适合极小更新与测试。下载过程与正常更新完全一致，装的时候会弹出安装向导、窗口里显示进度，装完自动重新打开应用。":
      "Regular updates only work when the online version number is higher. This one skips the version comparison and reinstalls the package already on the update server — handy for tiny patches and testing. Downloading behaves exactly like a normal update; when it installs, the installer wizard opens (it shows progress in its window) and the app reopens automatically afterwards.",
    "当前版本不支持手动更新": "This build does not support manual updates",
    "Microsoft Store（MSIX）版不支持应用内更新，请在 Microsoft Store 中获取更新":
      "The Microsoft Store (MSIX) build does not support in-app updates — get updates from the Microsoft Store",
    /* 商店版「有新版本」的提示（应用详情弹窗、右下角版本号蓝色高亮的同一处）：
       OSS 版一般先发，商店包要等审核，所以必须把「最多延后 3 天」说清楚。 */
    "这是 Microsoft Store 版：请在 Microsoft Store 中更新。因为商店审核，新版本上架最多可能延后 3 天。":
      "This is the Microsoft Store build: please update from the Microsoft Store. Because of store review, the new version may reach the store up to 3 days later.",
    "打开 Microsoft Store": "Open Microsoft Store",
    "没能打开 Microsoft Store，请从开始菜单打开":
      "Could not open the Microsoft Store — open it from the Start menu instead",
    "发现新版本，点击下载并安装": "New version available — click to download & install",
    "发现新版本，点此下载（下载完不会自动安装）":
      "New version available — click to download (it will not install by itself)",
    "立即重启安装": "Restart & install now",
    "更新已下载完成，将重启并安装 v": "Update downloaded — will restart and install v",
    "安装过程使用差分块更新，仅下载变更部分。请保存当前工作后继续。":
      "Uses differential blocks (only changes). Save your work before continuing.",
    "审批与权限": "Approvals & permissions",
    "新建工具预设": "New tool preset",
    "一键排版": "Auto layout",
    "同时排版内部": "Include insides",
    "仅排版画布": "Canvas only",
    "是否同时排版节点层内部？\n\n「同时排版内部」会整理各节点层内的子节点；「仅排版画布」只调整顶层节点。":
      "Also layout inside node layers?\n\n“Include insides” tidies children inside each node layer; “Canvas only” adjusts top-level nodes only.",
    "确定进行一键排版？\n\n将按连线与关系线整理节点位置（可撤销）。":
      "Run auto layout?\n\nNodes will be arranged by wires and relation lines (undoable).",
    "确定进行一键排版？\n\n将按连线与关系线整理当前节点层「{title}」内部的节点位置（可撤销）。":
      "Run auto layout?\n\nNodes inside the current node-layer level “{title}” will be arranged by wires and relation lines (undoable).",
    "排版范围：默认只整理当前这一层（这颗节点层内部）；也可改为排版整个画布（顶层节点，连各壳内部一起整理）。":
      "Layout scope: by default only this level (inside this node layer); you may switch to the whole canvas (top-level nodes, including every shell's inside).",
    "排版整个画布": "Layout whole canvas",
    "仅排版当前层级": "Current level only",
    "已整理排版（当前节点层）": "Layout tidied (current node-layer level)",
    "这颗节点层里还没有可排版的节点":
      "No nodes to layout inside this node layer yet",
    "开始排版": "Start layout",
    "请选择排版方式：": "Choose a layout mode:",
    "简单排版": "Simple layout",
    "按连线关系快速整理节点位置（可撤销）":
      "Arrange nodes by wire flow (undoable)",
    "AI排版": "AI layout",
    "由画布助手分析并调整节点与绘制（可撤销，可能需等待）":
      "Canvas assistant analyzes and adjusts nodes and marks (undoable; may take a while)",
    "确定进行简单排版？\n\n将按连线关系整理节点位置（可撤销）。":
      "Run simple layout?\n\nNodes will be arranged by wire flow (undoable).",
    "确定进行 AI 排版？\n\n将由画布助手读取画布并调整节点与绘制位置，可能需要等待一段时间。每次画布改动可撤销。":
      "Run AI layout?\n\nThe canvas assistant will read the canvas and adjust node/mark positions; this may take a while. Each canvas edit is undoable.",
    "开始 AI 排版": "Start AI layout",
    "批次拆分已完成。是否进行重新排版？\n\n可选择简单排版或 AI 排版。":
      "Batch split done. Re-layout?\n\nChoose simple or AI layout.",
    "选择排版方式": "Choose layout",
    "一键排版：简单排版（按连线整理）或 AI 排版（画布助手分析调整，可撤销）":
      "Layout: simple (by wires) or AI (canvas assistant, undoable)",
    "下载模板": "Download template",
    "覆盖模板": "Overwrite template",
    "覆盖": "Overwrite",
    "卸载桌宠": "Uninstall desktop pet",
    "更改数据目录": "Change data directory",
    "迁移配置": "Migrate config",
    "不复制": "Don't copy",
    "重启应用": "Restart app",
    "立即重启": "Restart now",
    "恢复默认目录": "Restore default directory",
    "移除插件": "Remove plugin",
    "移除 MCP": "Remove MCP",
    "卸载插件": "Uninstall plugin",
    "删除会话": "Delete session",
    "确认": "Confirm",
    "审批与权限：权限预设 / 识图许可，可随时调整":
      "Approvals & permissions: preset / vision allow — adjust anytime",
    "审批与权限：权限预设 / 工具许可 / 识图许可，可随时调整":
      "Approvals & permissions: sandbox preset / agent tools / vision — adjust anytime",
    "权限预设已切换：": "Permission preset: ",
    "权限预设（沙箱 + 工具越权审批；下一轮智能任务起生效）":
      "Permission preset (sandbox + tool approval; applies from next agent run)",
    "Agent 工具许可（按类别；默认预设 = 当前产品能力。下一轮任务起写入系统提示，画布/应用/识图为硬拦截）":
      "Agent tool allowlist (by category; Default = current product capabilities. Next run gets a system note; canvas/app/vision are hard-blocked)",
    "Agent 工具许可（按类别：批准 / 询问 / 拒绝；默认全批准。下一轮任务起写入系统提示）":
      "Agent tools by category: Allow / Ask / Deny (all Allow by default). Applied from the next run via system note",
    "画布（MTNode）": "Canvas (MTNode)",
    "读取画布": "Read canvas",
    "节点与连线": "Nodes & wires",
    "创建 / 修改 / 删除普通节点，连接与断开":
      "Create / update / remove ordinary nodes; connect & disconnect",
    "控制类节点": "Control-flow nodes",
    "执行、清空、需求等待、判断、定时、成功/失败终点":
      "Run, clear, wait-for-file, judge, timer, success/fail ends",
    "执行、清空、需求等待、判断、定时、延时、序列、成功/失败终点":
      "Run, clear, wait-for-file, judge, timer, delay, sequence, success/fail ends",
    "每隔（天 / 时 / 分）": "Every (day / hour / min)",
    "当前间隔：": "Interval: ",
    " 天": "d",
    " 时": "h",
    " 分": "m",
    " 秒": "s",
    "抽卡次数": "Roll count",
    "连续生成次数（1–10）；多次时输出命名为 #1、#2 …":
      "Sequential generations (1–10); multiple runs save as #1, #2 …",
    "在文件夹中显示已生成文件": "Show generated file in folder",
    "用系统默认应用打开": "Open with default app",
    "用系统默认应用打开原文件（保留 PDF 原样式）":
      "Open the original file with the system default app (keeps the PDF's original layout)",
    /* ── 面板内 PDF 预览（app-filepeek.js · 主进程 PDF 渲染通道）── */
    "当前窗口没有 PDF 渲染通道，无法在面板里预览；可用「在资源管理器中显示」用系统阅读器打开":
      "This window has no PDF render channel, so it cannot preview the PDF here; use “Show in Explorer” to open it with the system reader",
    "读不出这份 PDF": "Cannot read this PDF",
    "这份 PDF 没有可渲染的页面": "This PDF has no renderable pages",
    "共 {n} 页 · 第 {p} 页": "{n} pages · page {p}",
    /* ── H3 自建 ComfyUI 工作流（video_gen 节点面板 · 库/扫描/注入真源在主进程）── */
    "内置 H3 链（首末帧 / 多参考）": "Built-in H3 chain (first/last frame · multi-ref)",
    "自建 ComfyUI 工作流": "Custom ComfyUI workflow",
    "自建": "Custom",
    "工作流来源": "Workflow source",
    "自建工作流库为空 · 请先在 H3 管理窗口导入":
      "The custom workflow library is empty — import one in the H3 manager first",
    /* 三区库（内置模板 / ComfyUI 镜像 / 我的）在画布节点里的说法 */
    "内置模板": "Built-in templates",
    "ComfyUI 工作流": "ComfyUI workflows",
    "我的工作流": "My workflows",
    "不可直接执行": "Not directly runnable",
    " · 不可直接执行": " · not directly runnable",
    "不可直接执行：": "Not directly runnable: ",
    " · 可在 ComfyUI 中打开查看或调整": " · open it in ComfyUI to inspect or adjust",
    "（可以「打开」进编辑器查看）": " (open it in the editor to view)",
    "库里的工作流都不能直接执行 · 请先在 H3 管理窗口导入可用的 API 图":
      "None of the library workflows can be run directly — import a runnable API graph in the H3 manager first",
    "来自 ComfyUI 的 user/default/workflows（只读）：选中即按这条跑":
      "From ComfyUI's user/default/workflows (read-only): runs this graph directly when selected",
    "内置社区工作流（只读）：选中即直接运行":
      "Built-in community workflow (read-only): runs directly when selected",
    " · 可以「打开」进编辑器查看，或先在管理窗另存 / 导入副本再改":
      " · open it in the editor to look, or save / import a copy in the manager and edit that",
    "这条工作流不能直接执行：": "This workflow cannot be run directly: ",
    "（可以「打开」进编辑器查看，或先另存 / 导入副本再改）":
      " (you can open it in the editor to look, or save / import a copy first and edit that)",
    "（可以「打开」进编辑器查看，或先在库里另存 / 导入副本再改）":
      " (you can open it in the editor to look, or save / import a copy in the library first and edit that)",
    "库里的工作流都不能直接执行 · 请先在 H3 管理窗口另存 / 导入一份":
      "None of the library workflows can be run directly — save / import a copy in the H3 manager first",
    "来自 ComfyUI 的 user/default/workflows（只读）：选中即按这条跑；要改图请先在管理窗「导入副本」":
      "From ComfyUI's user/default/workflows (read-only): selecting it runs this graph as-is; to change it, import a copy in the manager first",
    "内置模板（只读）：选中即按这条跑；要改图请先在管理窗「另存为我的副本」":
      "Built-in template (read-only): selecting it runs this graph as-is; to change it, save your own copy in the manager first",
    "内置模板 · 只读": "Built-in template · read-only",
    "ComfyUI 目录 · 只读": "ComfyUI folder · read-only",
    "视频生成后端未就绪，无法读取自建工作流库": "Video backend not ready — cannot read the custom workflow library",
    "（库为空）": "(library empty)",
    "（库中已无此工作流）": "(no longer in the library)",
    "重新读取工作流（与库内最新图同步参数表）":
      "Re-read the workflow (sync the parameter table with the stored graph)",
    "管理": "Manage",
    "打开 H3 管理窗口 · 导入 / 删除自建工作流": "Open the H3 manager · import / delete custom workflows",
    "正在读取工作流参数…": "Reading workflow parameters…",
    "API 格式": "API format",
    "校验按后端 /object_info 比对节点包（后端未运行时跳过，不阻断生成）":
      "Validation diffs node classes against the backend /object_info (skipped while the backend is down; never blocks generation)",
    "校验节点包": "Validate nodes",
    "正在按后端 /object_info 校验…": "Validating against the backend /object_info…",
    "校验失败：": "Validation failed: ",
    "校验通过": "Validated",
    "缺节点包": "Missing node packs",
    "跳过校验（后端未运行）": "Skipped (backend not running)",
    "未校验": "Not validated",
    "自动（最后一个视频产物）": "Auto (last video artifact)",
    "多个输出节点时指定取哪一个作为本节点的视频产物":
      "When the graph has several output nodes, choose which artifact this node returns",
    "该工作流没有 Save* 输出节点，生成可能拿不到产物":
      "This workflow has no Save* output node — the run may return no artifact",
    "输出节点": "Output node",
    "节点参数映射": "Node parameter mapping",
    "已添加的文本与素材参数会映射为节点连线端子，数值/选项参数在下方直接调节；未添加的字段沿用工作流默认值。":
      "Added text and media parameters become wire ports on the node; numbers and options are edited directly below; other fields keep their workflow defaults.",
    "当前未添加任何参数：全部沿用工作流默认值（可直接按固定图运行）。":
      "No parameters added yet: every field keeps the workflow default (runs the fixed graph as-is).",
    "（选择要添加的工作流参数…）": "(Select workflow parameter to add…)",
    "添加参数": "Add parameter",
    "恢复建议映射": "Restore suggested mapping",
    "丢掉本节点上的改动，按工作流扫描结果重建参数表": "Discard local edits and rebuild the table from the workflow scan",
    "读取工作流失败：": "Failed to read the workflow: ",
    "读取工作流失败": "Failed to read the workflow",
    "刷新工作流失败：": "Failed to refresh the workflow: ",
    " 个自动参数": " automatic parameter(s)",
    "工作流专属参数": "Workflow-specific parameters",
    "可直接在此调节，也可通过 9001 参数端子接入 JSON 按参数键名覆写。":
      "Adjust here directly, or connect a JSON object to the 9001 params port to override by key.",
    "参数键：": "Param key: ",
    "自定义 / 社区 ComfyUI 工作流：点 ⚙ 在设置窗口里切换工作流与调节参数":
      "Custom / community ComfyUI workflow: click ⚙ to switch workflows and adjust parameters",
    "默认 +0%（与 480p 基础档同价）": "Default +0% (same rate as 480p base tier)",
    "基础价对应 480p · 720p 标准 / 1080p 高清按百分比加价":
      "Base rate = 480p · 720p standard / 1080p HD add a % surcharge",
    " 个参数落点已失效（图里改了）": " parameter target(s) vanished (the graph changed)",
    "已同步：新增 ": "Synced: added ",
    " 个建议参数": " suggested parameter(s)",
    "工作流已是最新": "Workflow is up to date",
    "参数类型决定它在节点上占用哪种端子": "The type decides which kind of input port it takes",
    "端子与面板上显示的名称": "Name shown on the port badge and in this panel",
    "端子 ": "Port ",
    "直填": "manual",
    "该参数由节点第 ": "Fed by node port ",
    " 号数据端子注入（端子优先于直填）": " (a wired port overrides the manual value)",
    "超出端子数（图 / 视频 / 音频上限 9 / 3 / 3）：只能用下方直填值":
      "Beyond the port budget (image / video / audio caps are 9 / 3 / 3): use the manual value below",
    "上移（调整端子顺序）": "Move up (reorder ports)",
    "下移（调整端子顺序）": "Move down (reorder ports)",
    "移除此参数": "Remove this parameter",
    "节点 ": "node ",
    "落点已失效": "target vanished",
    "当前工作流图里已找不到这个落点（图被改过）：点 ↻ 刷新或移除该参数":
      "This target no longer exists in the stored graph (it was edited): hit ↻ to refresh, or remove the parameter",
    "注入位置：该节点的该字段": "Injected into this field of that node",
    "种子由上方「种子 / 摇数」统一下发": "the seed is driven by the Seed / Reroll control above",
    "留空 = 用工作流默认值 ": "Blank = workflow default ",
    "工作流参数": "Workflow parameters",
    "已映射的 ComfyUI 工作流参数：可在此直接调节，也可在 9001「参数」端子接入 JSON 对象按参数键名覆写。":
      "Mapped ComfyUI workflow parameters: adjust here directly, or wire a JSON object to the 9001 params port to override by parameter key.",
    "快捷分辨率：": "Quick resolution:",
    "JSON 键：": "JSON key: ",
    "（左侧连线优先于直填；9001 参数端子也可覆写）":
      " (left port wire takes priority; also overridable via 9001 params port)",
    "（可在 9001 参数端子按此键名覆写）": " (overridable via 9001 params port using this key)",
    " 张（连线优先）": " image(s) (wired port takes priority)",
    "留空 = 用工作流默认值": "Blank = workflow default",
    "端口没接数据时用这里的值": "Used when no wire feeds this port",
    "选择素材文件": "Choose media file",
    "素材文件": "Media file",
    "（生成时自动上传到 ComfyUI）": "(uploaded to ComfyUI when the node runs)",
    "自建工作流：时长 / 分辨率 / 后处理由工作流图自身决定":
      "Custom workflow: duration / resolution / post-processing come from the graph itself",
    "自建 ComfyUI 工作流：点 ⚙ 在设置窗口里换工作流 / 改参数映射":
      "Custom ComfyUI workflow: click ⚙ to switch workflows or edit the parameter mapping in the settings window",
    "尺寸比例": "Aspect ratio",
    "自动（按比例默认）": "Auto (by aspect ratio)",
    "输出分辨率": "Output resolution",
    "采样步数": "Sampling steps",
    "24G 优化（默认开，可关）": "24G optimisations (on by default, can turn off)",
    "天": "d",
    "时": "h",
    "分": "m",
    "智能填写": "Smart fill",
    "用自然语言描述计划，由 AI 生成 Cron 表达式":
      "Describe the schedule in natural language; AI fills the cron",
    "智能填写 Cron": "Smart-fill cron",
    "用自然语言描述…": "Describe in plain language…",
    "描述你的定时计划（例如：每个工作日上午 9 点；每小时的第 0 分；每周日 22:30）":
      "Describe your schedule (e.g. weekdays at 9:00; every hour at :00; Sundays 22:30)",
    "请填写计划需求": "Enter a schedule description",
    "正在生成 Cron…": "Generating cron…",
    "生成失败": "Generation failed",
    "生成失败：": "Generation failed: ",
    "无法解析模型返回的 Cron：": "Could not parse cron from model: ",
    "已填写 Cron：": "Cron filled: ",
    "间隔无效（至少 1 分钟）": "Invalid interval (min 1 minute)",
    "延时器": "Delayer",
    "延时器（等待后继续）": "Delayer (wait then continue)",
    "延时": "Delay",
    "延时（天 / 时 / 分）": "Delay (day / hour / min)",
    "控制脉冲到达后等待指定时长再继续":
      "After a control pulse, wait then continue",
    "取消延时": "Cancel delay",
    "立即延时并启用输出端目标": "Delay now and enable output targets",
    "已请求取消延时…": "Canceling delay…",
    "延时中… ": "Delaying… ",
    "已取消": "Canceled",
    "已延时 ": "Delayed ",
    "延时已取消": "Delay canceled",
    "延时结束：": "Delay done: ",
    "等待控制脉冲 · 延时 ": "Waiting for pulse · delay ",
    "有输入端子。控制流到达后等待指定时长，再沿输出继续。也可点 ▶ 立即延时并启用已连接目标。":
      "Has an input. After a control pulse, waits then continues. ▶ delays immediately and enables connected targets.",
    "序列器": "Sequencer",
    "序列器（按序多路）": "Sequencer (ordered outputs)",
    "序列": "Seq",
    "输出路数": "Output lanes",
    "步间间隔（天 / 时 / 分，可全 0）":
      "Gap between steps (d/h/m; all 0 = none)",
    "步间间隔：": "Step gap: ",
    "步间间隔：无（立即接续）": "Step gap: none (immediate)",
    "按序点燃 ": "Fire in order ",
    " 路输出": " outputs",
    "按顺序逐个点燃多路输出": "Fire multiple outputs in order",
    "取消序列": "Cancel sequence",
    "按序触发各输出端连接的目标": "Fire each output's targets in order",
    "已请求取消序列…": "Canceling sequence…",
    "序列 ": "Step ",
    "序列完成": "Sequence done",
    "序列完成：": "Sequence done: ",
    "序列已取消：": "Sequence canceled: ",
    "序列失败：": "Sequence failed: ",
    "序列输出 ": "Sequence out ",
    "有输入端子与多路输出（1…N）。控制流到达后按顺序逐路点燃；可设步间间隔。点 ▶ 可单独试跑序列。":
      "Has an input and outputs 1…N. After a pulse, fires each lane in order; optional gap. ▶ runs the sequence alone.",
    "闸门": "Gate",
    "闸门（全部到达才放行）": "Gate (AND — all inputs)",
    "全部输入到达后才放行": "Release only after all inputs arrive",
    "强制放行（清除到达状态并启用目标）":
      "Force release (clear arrivals and enable targets)",
    "输入路数": "Input lanes",
    "清除到达": "Clear arrivals",
    "清除各输入到达标记，重新等待": "Clear arrival flags and wait again",
    "已清除到达标记": "Arrival flags cleared",
    "未连接输入 · 连接后等待全部到达":
      "No inputs · connect wires, then wait for all",
    "已到 ": "Arrived ",
    " · 全部到达后放行": " · release when all arrive",
    "未连接输入": "No inputs connected",
    "闸门已放行": "Gate released",
    "强制放行": "Force release",
    "闸门放行：": "Gate released: ",
    "闸门失败：": "Gate failed: ",
    "多路输入 AND：已连接的输入端子全部收到控制脉冲后，才沿输出放行一次并清零。▶ 可强制放行。":
      "AND join: after every connected input gets a pulse, fires once and resets. ▶ force-releases.",
    "多路输入 AND：按配置的输入路数，每一路都收到控制脉冲后才放行一次并清零（未接线的口也会挡住放行）。▶ 可强制放行。":
      "AND join by configured lanes: every input port must receive a pulse (unwired ports also block). ▶ force-releases.",
    " · 尚有 ": " · ",
    " 路未接线": " lane(s) unwired",
    "脉冲未落在配置输入口内": "Pulse not on a configured input port",
    "分发": "Splitter",
    "分发（并行多路）": "Splitter (parallel fan-out)",
    "一路入同时点亮多路出": "One in, fire all outs together",
    "取消分发": "Cancel split",
    "并行触发各输出端连接的目标": "Fire all output targets in parallel",
    "已请求取消分发…": "Canceling splitter…",
    "并行点燃 ": "Parallel fire ",
    "并行分发 ": "Parallel split ",
    "分发完成": "Split done",
    "分发完成：": "Split done: ",
    "分发已取消：": "Split canceled: ",
    "分发失败：": "Split failed: ",
    "分发输出 ": "Split out ",
    "一路入、多路出：控制脉冲到达后同时点亮全部输出（序列器的并行版）。▶ 可单独试跑。":
      "One in, many outs: after a pulse, fires all lanes together (parallel sequencer). ▶ solo run.",
    "计数": "Counter",
    "计数（每 N 次放行）": "Counter (every N pulses)",
    "每经过 N 次脉冲放行一次": "Release once every N pulses",
    "计入一次并在达到阈值时放行": "Count once; release when threshold hit",
    "每 N 次放行": "Every N",
    "清零计数": "Reset count",
    "计数已清零": "Count reset",
    "当前 ": "Now ",
    "计数放行": "Counter release",
    "计数 ": "Count ",
    "计数放行：": "Counter released: ",
    "计数失败：": "Counter failed: ",
    "每收到 N 次控制脉冲才放行一次并清零计数。▶ 计入一次。":
      "Releases once every N control pulses, then resets. ▶ counts once.",
    "互斥": "Mutex",
    "互斥（多入选一）": "Mutex (pick one of many)",
    "多路输入择一路放行": "Pick one of many inputs to release",
    "按模式从已连接输入择一路放行":
      "Pick one connected input by mode and release",
    "选择模式": "Select mode",
    "先到优先": "First wins",
    "端口优先（小号优先）": "Port priority (lowest first)",
    "随机一路": "Random lane",
    "多入选一 · ": "Pick one · ",
    "选中输入 ": "Chose input ",
    "请先连接互斥输入": "Connect mutex inputs first",
    "互斥放行：": "Mutex released: ",
    " · 输入 ": " · input ",
    "互斥失败：": "Mutex failed: ",
    "找不到该节点指南": "No guide for this node",
    "指南文件：": "Guide file: ",
    "载入中…": "Loading…",
    "载入失败：": "Failed to load: ",
    "待监视的文件路径": "File path to watch",
    "开始监视文件": "Start watching the file",
    "多路输入 OR：任一输入脉冲即沿输出放行（先到即触发）。▶ 试跑时按模式在已连接输入中择一路标记。":
      "OR join: any input pulse releases the output. ▶ marks one connected input by mode.",
    "闸门输入 ": "Gate in ",
    "（需全部到达）": " (all required)",
    "互斥输入 ": "Mutex in ",
    "绘图": "Drawing",
    "创建 / 修改 / 删除绘制标记": "Create / update / remove marks",
    "排版与成组": "Layout & groups",
    "自动排版、创建组": "Auto-layout and create groups",
    "应用": "App",
    /* 应用节点（kind appnode · renderer/app-appnode.js）*/
    "应用节点": "App node",
    "应用节点（钉一个应用 · 点开弹出独立窗口）": "App node (pin an app · opens its own window)",
    "应用节点（绑定应用 · 点开弹出独立窗口）": "App node (bind an app · opens its own window)",
    "选择应用": "Pick an app",
    "选择应用（一次性）": "Pick an app (one-time)",
    "选一次即固定：之后点卡片弹出独立窗口":
      "Chosen once and fixed: afterwards click the card to open its window",
    "点击弹出独立窗口": "Click to open in its own window",
    "界面已打开（右上角 ✕ 收起）": "Open (close with ✕ at top right)",
    "界面已打开（右上角可收起或停止）": "Open (collapse or stop from the top right)",
    "后台运行中 · 点这里回到界面": "Running in background · click to reopen",
    "已停止 · 点卡片重新启动": "Stopped · click the card to start again",
    /* undock：从画布上的应用节点弹到独立窗口（renderer/app-appnode.js 的 appNodeUndock） */
    "在独立窗口里打开（画布界面会收起）": "Open in an app window (the canvas view collapses)",
    "这个宿主没有独立窗口能力": "This host cannot open app windows",
    "弹出独立窗口失败：": "Could not open the app window: ",
    "已在独立窗口运行 · 点卡片回到画布界面":
      "Running in its own window · click the card to bring it back to the canvas",
    "已在独立窗口打开（画布界面已收起）": "Opened in its own window (the canvas view collapsed)",
    "已在独立窗口打开": "Opened in its own window",
    "完全停止应用": "Stop app completely",
    "结束这个应用的运行（释放内存，数据已保存）；下次点卡片重新启动":
      "End this app's run (frees memory; data is saved); click the card to start it again",
    "完全停止应用（结束运行，释放内存；数据已保存）":
      "Stop the app completely (ends the run, frees memory; data is saved)",
    "应用已停止运行（数据已保存）": "App stopped (data saved)",
    "应用不可用": "App unavailable",
    "应用不可用（目录已不在本机）": "App unavailable (folder is gone)",
    "重新绑定": "Re-bind",
    "确实要重新选择": "Yes, pick another",
    "应用已绑定，不能更换": "This node is already bound and cannot be changed",
    "正在读取本机应用…": "Reading local apps…",
    "本机还没有应用：先去「应用」页新建或下载一个，再回来绑到画布上。":
      "No apps on this machine yet: create or download one in the Apps page, then bind it here.",
    "开发中": "in development",
    "已绑定应用：": "Bound app: ",
    "这张画布还没有工作目录": "This canvas has no working folder yet",
    "这张画布还没有工作目录：先在顶栏选一个文件夹":
      "This canvas has no working folder yet: pick one in the top bar first",
    "这张画布还没有工作目录：应用能开，但数据与文件接口不可用":
      "This canvas has no working folder: the app opens, but data and file APIs are unavailable",
    "建不出应用数据目录": "Could not create the app data folder",
    "绑定的应用在本机找不到了（卸载 / 目录被删）。":
      "The bound app is no longer on this machine (uninstalled or its folder was deleted).",
    "在卡片上点「重新绑定」选一个应用，就会接着用新的那个。":
      "Click \"Re-bind\" on the card and pick an app; the node continues with the new one.",
    "重新载入应用页": "Reload the app page",
    "打开这个应用的数据目录": "Open this app's data folder",
    "收起界面（应用继续在后台运行）": "Collapse (the app keeps running in background)",
    "数据：": "Data: ",
    "应用操作": "App operations",
    "状态、列表、重命名、选中、撤销重做":
      "Status, list, rename, select, undo/redo",
    "状态、列表、重命名、选中、撤销重做、长任务图读取与原地修改":
      "Status, list, rename, select, undo/redo, and reading / editing an existing long-task graph in place",
    "删除画布": "Delete canvas",
    "基础能力（引擎）": "Core capabilities (engine)",
    "读文件": "Read files",
    "浏览与读取工作区文件": "Browse and read workspace files",
    "写文件": "Write files",
    "创建、修改、删除工作区文件": "Create, edit, delete workspace files",
    "终端命令": "Shell",
    "在工作区执行命令": "Run commands in the workspace",
    "联网": "Web",
    "搜索与抓取网页": "Search and fetch web pages",
    "子代理任务": "Subagent tasks",
    "派生子任务": "Spawn sub-tasks",
    "目标与任务清单": "Goals & task lists",
    "跨轮续跑目标 + Todo 清单": "Cross-run goals + Todo list",
    "后台命令与子代理的收流 / 终止": "Collect output from / kill background jobs & subagents",
    "向用户提问": "Ask the user",
    "ask 交互": "ask interaction",
    "识图": "Vision",
    "识图中": "Reading the image",
    "识图（视频）": "Reading the video frames",
    "识图子代理": "Vision subagent",
    "本地媒体（语音 / 视频）": "Local media (speech / video)",
    "audio_transcribe：本地 SenseVoice 转写音频 / 视频，含分段起止秒":
      "audio_transcribe: transcribe audio / video with the local SenseVoice, with segment start / end seconds",
    "音频转写（含字幕时间轴）": "Audio transcription (with subtitle timeline)",
    "audio_transcribe / audio_subtitle：本地 SenseVoice 转写音频 / 视频，含分段起止秒与字幕时间轴":
      "audio_transcribe / audio_subtitle: local SenseVoice for audio / video, with segment times and a subtitle timeline",
    "ffmpeg 处理": "ffmpeg",
    "ffmpeg：探测、抽音轨、抽帧、抽帧识图、任意参数转码":
      "ffmpeg: probe, extract audio, extract frames, describe frames, or run arbitrary arguments",
    "转写语音": "Transcribe audio",
    "默认（当前能力）": "Default (current capabilities)",
    "自定义预设": "Custom preset",
    "自定义": "Custom",
    "新预设名称": "New preset name",
    "重命名预设": "Rename preset",
    "＋ 新建": "+ New",
    "重命名": "Rename",
    "已新建工具预设：": "Created tool preset: ",
    "预设已重命名：": "Preset renamed: ",
    "工具预设已切换：": "Tool preset: ",
    "内置默认预设不能重命名": "Built-in default preset cannot be renamed",
    "内置默认预设不能删除": "Built-in default preset cannot be deleted",
    "删除工具预设「": "Delete tool preset “",
    "」？": "”?",
    "已删除工具预设": "Tool preset deleted",
    "询问 ": "Ask ",
    "拒绝 ": "Deny ",
    " · 已关闭 ": " · off ",
    " 个类别": " categories",
    "当前工具预设不允许：": "Current tool preset does not allow: ",
    "。请在右上角「审批」中调整 Agent 工具许可。":
      ". Adjust Agent tool allowlist in Approvals (top-right).",
    "【Agent 工具许可】当前预设「": "[Agent tools] Active preset “",
    "」。": "”. ",
    "当前预设允许全部已列出的工具类别（与产品默认能力一致）。":
      "This preset allows all listed tool categories (same as the product default).",
    "禁止：": "Denied: ",
    "拒绝：": "Denied: ",
    "询问：": "Ask: ",
    "（调用前会请用户确认）。": " (will ask before use).",
    "批准": "Allow",
    "询问": "Ask",
    "工具许可 · ": "Tool access · ",
    "切换工具预设": "Switch tool preset",
    "全部允许": "Allow all",
    "将当前预设的所有工具设为「批准」": "Set every tool of the current preset to Allow",
    "已全部设为允许": "All tools set to Allow",
    "Agent 请求使用工具：": "Agent requests tool: ",
    "工具许可询问": "Tool permission",
    "用户拒绝": "User denied",
    "禁止项对应的工具不可调用；画布 / 应用 / 识图类调用会被系统直接拒绝。":
      "Do not call denied tools; canvas / app / vision calls are rejected by the app.",
    "拒绝项对应的工具不可调用；画布 / 应用 / 识图类调用会被系统直接拒绝。":
      "Do not call denied tools; canvas / app / vision calls are rejected by the app.",
    "基础能力的禁止项请遵守，不要调用读/写文件、终端、联网、子代理或向用户提问中被关掉的能力。":
      " Honor denied core capabilities: do not read/write files, run a shell, use the web, spawn subagents, or ask the user if that category is off.",
    "与上方「权限预设」独立：那边管沙箱与越权是否询问，这边管 Agent 允许调用哪些能力。可勾选修改当前预设，或「＋ 新建」另存一份。画布/应用/识图会直接拒绝未授权调用；读文件/终端/联网等基础能力写入系统提示约束。":
      "Independent of the sandbox preset above (that one covers sandbox + overreach prompts). This allowlist is which capabilities the agent may use. Edit the current preset or + New to clone. Canvas/app/vision are hard-blocked; file/shell/web are constrained via the system prompt.",
    "与上方「权限预设」独立：那边管沙箱与越权是否询问，这边管 Agent 允许调用哪些能力。批准=直接可用，询问=调用前确认，拒绝=硬拦截。可切换当前预设，或「＋ 新建」另存一份。":
      "Independent of the sandbox preset above. Allow = use freely, Ask = confirm before use, Deny = hard block. Switch the current preset or + New to clone.",
    "识图子代理 mtnode_vision（查看本地图片前的许可）":
      "Vision tool mtnode_vision (permission before reading local images)",
    "识图：始终允许": "Vision: always allow",
    "识图：本会话已允许": "Vision: allowed this session",
    "识图：本会话已拒绝（不再提示）": "Vision: denied this session (no more prompts)",
    "识图：每次询问": "Vision: ask every time",
    "本会话允许": "Allow this session",
    "每次询问": "Ask every time",
    "本会话拒绝": "Deny this session",
    "若智能任务报 mtnode_vision 失败 / 审批被禁用：点「始终允许」或「本会话允许」即可恢复识图。无人值守预设不会弹工具审批；需要逐项确认时请改用「工作区读写 · 逐项审批」。":
      "If mtnode_vision fails or approvals seem disabled: click Always allow or Allow this session. Unattended preset never prompts for tools; switch to Workspace write · approve each when you want prompts.",
    "画布助手改画布": "Canvas assistant canvas edits",
    "自动批准画布修改（不弹确认）": "Auto-approve canvas edits (no confirm)",
    "画布修改确认": "Canvas edit confirmation",
    "画布修改确认：": "Canvas edit confirmation: ",
    "画布编辑（智能会话 / 画布助手）": "Canvas edits (agent session / canvas assistant)",
    "每次修改都弹确认框（默认）": "Confirm every canvas edit (default)",
    "画布编辑直接生效；删除画布 / 插件装卸等危险操作仍会确认":
      "Canvas edits apply directly; dangerous operations (delete canvas / plugin install-remove) still confirm",
    "画布编辑与危险操作（删除画布 / 插件装卸）全部直接生效，不再询问":
      "Canvas edits and dangerous operations (delete canvas / plugin install-remove) all apply directly, no prompts",
    "批准=画布编辑直接生效（危险操作仍确认）；询问=每次确认一次；全部允许=连删除画布 / 插件装卸也不问":
      "Allow = canvas edits apply directly (dangerous operations still confirm); Ask = confirm every time; Allow all = not even delete canvas / plugin install-remove is asked",
    "助手改画布为「全部允许」：mtnode_canvas_edit / 节点层等画布修改，以及删除画布 / 插件装卸等危险操作，都直接生效，不再弹确认。":
      "Canvas edit confirmation is Allow all: mtnode_canvas_edit / node layers and even dangerous operations (delete canvas / plugin install-remove) apply directly without prompting.",
    "助手改画布已批准：mtnode_canvas_edit / 节点层等画布修改直接生效，无需再等确认；删除画布 / 插件装卸等危险操作仍会弹窗确认。":
      "Canvas edits are allowed: mtnode_canvas_edit / node layers apply directly with no extra confirmation; dangerous operations (delete canvas / plugin install-remove) still prompt.",
    "批准=不弹窗；询问=每次确认": "Allow = no prompt; Ask = confirm each time",
    "待确认的修改 · 点击唤回": "Pending change · click to reopen",
    "待确认的修改 ": "Pending changes: ",
    " 笔 · 点击唤回": " · click to reopen",
    "刚才的确认框被关掉了：点这里重新打开（拒绝 / 全部允许 / 确认修改）":
      "The confirmation was closed: click here to reopen it (Deny / Allow all / Confirm edit)",
    "发起该请求的运行结束后，此确认框会自动消失；关闭窗口不会丢弃这次请求，可从右下角「待确认的修改」唤回。":
      "This confirmation disappears when the requesting run ends; closing the window does not drop the request — reopen it from “Pending changes” at the bottom-right.",
    "本次直接生效，且后续画布修改都不再询问（可在「审批」里改回）":
      "Applies now and stops asking for later canvas edits (switch back under Approvals)",
    "已设为「全部允许」：后续画布修改不再询问":
      "Set to Allow all: later canvas edits will not ask",
    "已开启：画布助手改画布不再弹确认": "On: assistant canvas edits skip confirm",
    "已关闭：画布助手改画布需确认": "Off: assistant canvas edits require confirm",
    "识图已被本会话拒绝；请点右上角「审批」改为允许":
      "Vision denied for this session; click Approvals (top-right) to allow",
    "「始终允许」会记住选择；「允许一次」仅本次会话有效。图片会发给已配置的视觉模型。也可随时点右上角「审批」调整。":
      "Always allow is remembered; Allow once lasts this session. Images go to your configured vision model. Adjust anytime via Approvals (top-right).",
    "模型列表（从上到下为使用优先级）": "Models (top = highest priority)",
    "当前优先使用": "Preferred now",
    "拖动或点击箭头调整优先级": "Drag the row, or use the arrows, to change priority",
    "提高优先级": "Higher priority",
    "降低优先级": "Lower priority",
    "移除该模型": "Remove model",
    "暂无模型，请在下方添加": "No models yet — add below",
    "添加模型 id，如 gpt-4o-mini": "Add model id, e.g. gpt-4o-mini",
    "模型已存在": "Model already listed",
    "获取模型": "Fetch models",
    "实时向服务商接口读取当前可用的模型列表并一键加入（只读元信息，不消耗 Token）":
      "Read the provider's currently available models live and add them in one click (read-only metadata, no tokens spent)",
    "获取模型列表": "Fetch model list",
    "获取模型列表失败": "Could not fetch the model list",
    "（可继续手工添加模型）": " (you can keep adding models manually)",
    "接口地址需以 http(s):// 开头": "The endpoint must start with http(s)://",
    "无响应": "No response",
    "当前版本不支持读取模型列表": "This version cannot read the model list",
    "已从服务商接口读取到可用模型（只读元信息，未消耗任何 Token）。勾选要加入下方模型列表的条目：已配置的默认勾上（取消勾选只是不重复添加，不会删除已有项）。":
      "Live models were read from the provider endpoint (read-only metadata, no tokens spent). Tick the ones to add to the model list below: already-configured models are ticked by default (unticking only skips re-adding, it never removes an existing entry).",
    "能吃图": "Takes images",
    "该模型支持图片输入（视觉输入），不是「会画图」":
      "This model accepts image input (vision input) — it does not generate images",
    "新发现": "New",
    "共 {n} 个模型 · 新发现 {m} 个": "{n} models · {m} new",
    "加入所选模型": "Add selected models",
    "已加入 {n} 个模型（新发现 {m} 个）": "Added {n} models ({m} new)",
    "添加": "Add",
    "提高供应商优先级": "Higher provider priority",
    "降低供应商优先级": "Lower provider priority",
    "供应商使用优先级（越小越优先）": "Provider priority (lower # = higher)",
    "（供应商与模型均可排序，越靠前优先级越高）":
      "(Reorder providers and models — higher in the list = higher priority)",

    /* ── 服务商模型策略：白名单 / 黑名单 / 停用 / 三档请求超时 ──
       设置页服务商配置对话框的字段与提示，以及主进程三档超时的报错文案。
       「已停用」复用上面插件那条（Disabled），这里不重复登记。 */
    "模型白名单": "Model allowlist",
    "模型黑名单": "Model denylist",
    "留空 = 不限制；支持 * 与 ? 通配；白名单先收窄，黑名单再剔除":
      "Leave empty = no restriction; * and ? wildcards are supported; the allowlist narrows first, then the denylist removes",
    "当前不限制：全部 ": "No restriction: all ",
    " 个模型都可用": " models are usable",
    "白名单 ": "Allowlist ",
    " 条 · 黑名单 ": " entries · denylist ",
    " 条 · 过滤后可用 ": " entries · usable after filtering ",
    "连接超时（毫秒）": "Connect timeout (ms)",
    "首字节超时（毫秒）": "First-byte timeout (ms)",
    "分块超时（毫秒）": "Chunk idle timeout (ms)",
    "三档都是毫秒，缺省 300000；留空即用缺省。哪一档等超了就在报错里写明哪一档":
      "All three are in milliseconds and default to 300000; leave empty for the default. A timeout names the tier that expired",
    "停用该服务商": "Disable this provider",
    "停用后不出现在模型选择器里（配置与密钥保留）":
      "Disabled providers disappear from the model pickers (config and key are kept)",
    "策略外": "Excluded",
    "该服务商已被停用：不再出现在别处的模型选择里；设置 · 模型服务里取消「停用该服务商」即可恢复。本节点仍按原配置运行。":
      "This provider is disabled, so it no longer shows up in the other model pickers; uncheck Disable this provider under Settings · Model services to bring it back. This node still runs with its original config.",
    "该模型被白名单 / 黑名单排除，不会出现在任何模型选择器里（这里仍可调顺序或删除）":
      "This model is excluded by the allowlist / denylist and will not appear in any model picker (you can still reorder or remove it here)",
    "请求超时（{tier}）": "Request timed out ({tier})",
    "连接超时": "connect timeout",
    "首字节超时": "first-byte timeout",
    "分块超时": "chunk timeout",
    "会话模式：开 · 保留多轮对话历史（再点关闭）":
      "Chat mode: on · keep multi-turn history (click again to turn off)",
    "会话模式：关 · 每次 ▶ 都是新对话，输入框内容保留（点击开启）":
      "Chat mode: off · each ▶ is a fresh chat; prompt text is kept (click to enable)",
    "已开启会话模式：多轮对话": "Chat mode on: multi-turn conversation",
    "已关闭会话模式：每次执行为新对话，提示词保留":
      "Chat mode off: each run is a new chat; prompt is kept",
    "描述任务…（每次 ▶ 为新对话，输入保留；点 💬 开会话模式）":
      "Describe the task… (each ▶ is a fresh chat; text is kept; click 💬 for chat mode)",
    "描述任务…（每次 ▶ 为新对话，输入保留；点 💬 开会话模式；输入 / 呼出技能）":
      "Describe the task… (each ▶ is a fresh chat; text is kept; click 💬 for chat mode; type / for skills)",
    "识图：完全放行（随权限预设）": "Vision: full access (via permission preset)",
    "已尝试：": "Tried:",
    "没有可用的视觉模型；请在「模型服务」把支持识图的服务商排到前面，并把视觉模型排到该服务商列表最前（DeepSeek 官方用 deepseek-flash）":
      "No vision model available; in Model services put a vision-capable provider first and put a vision model at the top of that provider (DeepSeek Official reads images with deepseek-flash)",
    "下载到画布": "Download to canvas",
    "（空画布）": "(Empty canvas)",
    "缩略图 ": "Thumb ",
    "标题：": "Title: ",
    "源文件名：": "Source name: ",
    "资产文件：": "Asset file: ",
    "标题（角色名 / 输出文件后缀）": "Title (character name / output suffix)",
    "空白处或「选择图像」更换文件；点击图像可预览大图":
      "Click empty area or “Choose image” to replace; click the image to preview",
    "预览图像": "Preview image",
    "去背": "Cutout",
    /* ── 图像生成 · 透明背景（双通道差分抠图 Two-Pass Difference Matting）── */
    "透明背景": "Transparent background",
    "透明背景 · 双通道差分抠图": "Transparent bg · two-pass difference matting",
    "背景移除": "Background remove",
    "启用（自动生成黑底基准 + 白底复刻两张图后差分抠图，2 倍 Token）":
      "Enable (auto-generate the pure-black baseline pass + the white replica pass, then difference-matte them; 2× tokens)",
    "自动对齐修正（按前景包围盒与边缘吻合度对齐第 2 通道）":
      "Auto alignment fix (match pass 2 to pass 1 by foreground box and edge agreement)",
    "噪点地板（越低越保留半透明，越高越敢判为全透明，0-128）":
      "Noise floor (lower keeps more semi-transparency, higher punches to fully clear, 0–128)",
    "边缘羽化（只平滑 Alpha 通道，0-128）":
      "Edge feather (smooths the alpha channel only, 0–128)",
    "第 1 通道（基准）注入纯黑背景要求；第 2 通道把第 1 张原图当唯一参考图下发，注入完全一致的纯白背景要求，两图按 α=(bgRange-白+黑)/bgRange 逐像素求出 Alpha —— bgRange 是两张图实际测到的背景色差（模型交的常常是 250 / 8 这种伪黑白，按理想 255 / 0 硬算就会给整幅画蒙上一层薄雾）。只有能把基准图下发的服务商（OpenAI 兼容 / Stability 生图）才会抠图，其余自动跳过并提示。提示词正文由你正常书写，注入段不会显示在你的输入里。":
      "Pass 1 (the baseline) injects a pure-black background request; pass 2 receives that exact image as its only reference and injects the identical request with a pure-white background. Alpha is solved per pixel as α=(bgRange−white+black)/bgRange, where bgRange is the background level actually measured on the two images (models usually deliver a fake 250/8 rather than a perfect 255/0 — hard-coding the ideal value fogs the whole picture). Only providers that can send the baseline image as a reference (OpenAI-compatible / Stability) get matted — the rest are skipped with a notice. Your own prompt stays untouched; the injected block is appended separately.",
    "用已存的两通道重算抠图": "Re-matte from the stored two passes",
    "请先开启透明背景": "Turn on transparent background first",
    "没有可复用的两通道记录：请点 ▶ 重新生成一次":
      "No stored pass pair to reuse: press ▶ to generate once more",
    "重算失败：": "Re-matte failed: ",
    "已按新参数重算 ": "Re-matted ",
    " 张透明背景图像": " transparent image(s) with the new settings",
    "透明背景写入失败": "Failed to write matted image",
    "第 2 通道（纯白背景）调用失败": "Pass 2 (pure white background) call failed",
    "第 2 通道响应无图像数据": "Pass 2 response has no image data",
    "第 2 通道写入失败": "Failed to write pass 2 image",
    "缺少第 1 通道基准图，无法生成第 2 通道": "Missing the pass-1 baseline image, cannot generate pass 2",
    "本服务商无法严格锚定第 2 通道（接口收不到第 1 通道原图）":
      "This provider cannot strictly anchor pass 2 (its API receives no image from pass 1)",
    "透明背景已跳过：": "Transparent background skipped: ",
    "，本次只交付第 1 通道（纯黑背景）原图。可改用 OpenAI 兼容 / Stability 生图，或关掉透明背景。":
      " — delivering only pass 1 (pure black background) this time. Switch to an OpenAI-compatible / Stability image provider, or turn transparent background off.",
    "透明背景完成（双通道差分抠图，耗时 ": "Transparent background done (two-pass matting, ",
    " 秒）": " s)",
    "透明背景抠图未完成，已交付第 1 通道（纯黑背景）原图：":
      "Transparent matting incomplete; delivering the pass-1 (pure black background) image: ",
    "透明背景已开启：每次生成会出 2 张图（纯黑基准 + 严格对齐的纯白复刻），Token 与耗时约 2 倍":
      "Transparent background on: every run now generates 2 images (pure-black baseline + strictly aligned white replica), about 2× tokens and time",
    "透明背景已关闭": "Transparent background off",
    "透明背景（双通道差分抠图）已开启：以下是第 1 通道（纯黑背景 · 唯一基准）请求。运行时会把那张原图当唯一参考图，自动补发第 2 通道（严格复刻、只换纯白背景）并差分出 Alpha —— 共 2 次生成，约 2 倍 Token。\n\n":
      "Transparent background (two-pass difference matting) is on: below is pass 1 (pure black · the sole baseline). At run time that exact image is sent as the only reference, so pass 2 (an identical replica on pure white) is auto-generated and differenced into alpha — 2 generations, about 2× tokens.\n\n",
    "透明背景（双通道差分抠图）已开启，但本服务商无法严格锚定第 2 通道（接口收不到第 1 通道原图）：运行时将跳过抠图，只交付第 1 通道（纯黑背景）这一张，不会另画一张凑数。\n\n":
      "Transparent background (two-pass difference matting) is on, but this provider cannot strictly anchor pass 2 (its API receives no image from pass 1): matting will be skipped at run time and only pass 1 (pure black background) is delivered — no second image will be painted from scratch.\n\n",
    "【透明背景 · 双通道差分抠图｜第 1 通道（基准）：纯黑背景】请把画面中除主体以外的全部背景区域（含天空、地面、投影、环境细节）绘制成完全均匀的纯黑 #000000：无渐变、无纹理、无阴影、无反射、无暗角、无地面投影。主体保持完整清晰，边缘锐利干净，构图居中稳定、四周留出一圈空白边距，主体不得触碰或超出画面边缘。这一张是本次抠图的唯一基准：随后会严格复刻它、只替换背景色来求 Alpha，因此请按最终成品的标准画好主体。":
      "[Transparent background · two-pass difference matting | Pass 1 (baseline): pure black] Paint every area outside the subject (sky, ground, shadows, environment) as perfectly uniform pure black #000000: no gradient, texture, shading, reflection, vignette or cast shadow. Keep the subject complete and crisp with clean edges, centred and stable, with empty margin on all sides and nothing touching the frame edge. This image is the sole baseline for the matte — a second pass will replicate it pixel-for-pixel and only swap the background colour, so draw the subject to final quality.",
    "【透明背景 · 双通道差分抠图｜第 2 通道：纯白背景】请把参考图的背景整体替换为完全均匀的纯白 #FFFFFF：无渐变、无纹理、无光晕、无投影。参考图是本次任务的唯一基准，除背景颜色以外，画面的一切内容必须与它逐像素完全一致——主体的位置、大小、比例、朝向、姿态、轮廓、颜色、纹理、细节、光照、构图与画幅都不得有任何变化；不要重绘主体，不要移动，不要缩放，不要裁切，不要加边框。":
      "[Transparent background · two-pass difference matting | Pass 2: pure white] Replace the reference image's background entirely with perfectly uniform pure white #FFFFFF: no gradient, texture, glow or cast shadow. The reference is the sole baseline for this job: apart from the background colour, every pixel must match it exactly — subject position, size, scale, orientation, pose, silhouette, colours, texture, detail, lighting, composition and canvas bounds must not change at all. Do not repaint, move, scale, crop or add a border.",
    "透明背景 · 双通道差分抠图：已开启\n\n开启后本节点生成的图像会自动变为透明背景（带 Alpha 的 PNG）。\n算法：第 1 次生成纯黑背景，作为整套抠图的唯一基准；随后自动补生成一张以它为唯一参考图、严格对齐的纯白背景图，两图逐像素差分出真实 Alpha（半透明边缘也能保留）。\n\n⚠ 整个过程在内部完成，你只需正常写提示词；但每次出图实际要生成 2 张，Token 与耗时约为 2 倍，请慎用。\n⚠ 只有能把基准图当参考图下发的服务商（OpenAI 兼容 / Stability 生图）才会抠图；其余自动跳过并提示，不会退化成另画一张（两张独立生成的图必然错位，结果就是满屏虚影）。\n\n单击 = 关闭 · 右键 = 调整抠图参数":
      "Transparent background · two-pass difference matting: ON\n\nGenerated images automatically come out with a transparent background (PNG with alpha).\nHow: pass 1 renders on pure black and becomes the sole baseline; pass 2 then receives exactly that image as its only reference and renders an identical, strictly aligned pure-white version, and the two are differenced into real alpha per pixel (semi-transparent edges survive).\n\n⚠ This all happens internally — just write your prompt as usual; but every output costs 2 generations, so tokens and wait are roughly 2×. Use with care.\n⚠ Only providers that can receive the baseline as a reference (OpenAI-compatible / Stability) get matted; the rest are skipped with a notice instead of falling back to a second fresh render (two independent images never line up — that is what produced the ghosting).\n\nClick = off · right-click = matte settings",
    "透明背景 · 双通道差分抠图：已关闭（单击开启）\n\n开启后生成的图像会变为透明背景：先出纯黑背景作为基准，再自动出以它为唯一参考图、严格对齐的纯白背景，两图差分抠出 Alpha。\n\n⚠ 需要生成 2 次图像，因此耗费 2 倍 Token，请慎用。\n⚠ 需要服务商能把基准图当参考图下发（OpenAI 兼容 / Stability 生图），否则自动跳过抠图。\n\n右键 = 调整抠图参数":
      "Transparent background · two-pass difference matting: OFF (click to turn on)\n\nWhen on, output comes with a transparent background: pass 1 renders on pure black as the baseline, then pass 2 renders a strictly aligned pure-white replica that receives exactly that baseline as its only reference, and the two are differenced into an alpha matte.\n\n⚠ It generates the image twice, so it costs 2× tokens — use with care.\n⚠ Requires a provider that can take the baseline as a reference image (OpenAI-compatible / Stability); otherwise matting is skipped.\n\nRight-click = matte settings",
    /* ── 图像生成 · quality / background / 蒙版局部重绘（app.js · app-mask.js ·
          app-canvas.js · app-nodes.js）── */
    "服务商 / 模型 / 尺寸 / 质量 / 背景": "Provider / model / size / quality / background",
    "质量 Quality（low/medium/high/xhigh/max/auto）":
      "Quality (low/medium/high/xhigh/max/auto)",
    "背景 Background": "Background",
    "默认（不传 · 服务商按 auto）": "Default (not sent · provider uses auto)",
    "不透明 opaque": "Opaque",
    "透明 transparent（直出 Alpha PNG）": "Transparent (direct alpha PNG)",
    "蒙版重绘": "Mask inpaint",
    "背景选「透明」时，运行会在提示词末尾自动补上「背景必须为真透明通道」的要求，并禁用头部的差分透明算法按钮（接口已直出 Alpha，双通道抠图纯属多花 2 倍 Token）。注意编辑接口的透明是「重绘去背」，不是精确抠像。":
      "With background = transparent, the run appends a “the background must be a real alpha channel” requirement to the prompt and disables the two-pass difference matting button (the API already returns alpha, so diff matting would just cost 2× tokens for nothing). Note: the edit endpoint’s transparency is “repaint and cut out”, not precise matting.",
    "蒙版局部重绘：节点头部的蒙版小按钮，单击开 / 关（首次开启会打开蒙版编辑器），右键随时重新编辑。编辑器里用透明绿涂抹要重绘的区域，程序把它转成「透明=可编辑」的 Alpha 蒙版，与原图、提示词一起发给 gpt-image-2。":
      "Masked inpainting: the mask button in the node header. Click to toggle on/off (the first time it opens the mask editor); right-click re-opens the editor. Paint the region to repaint in transparent green; the app turns it into an alpha mask where “transparent = editable” and sends it with the image and prompt to gpt-image-2.",
    "【透明背景 · 直出 Alpha】请把主体以外的全部背景生成为真正的透明通道（PNG Alpha）：不要任何底色、不要棋盘格、不要白边或黑边、不要地面投影与光晕；主体边缘干净利落、不留背景残渣。不要把「透明」画成灰色或白色背景，也不要用纯色填充去模拟透明。":
      "[Transparent background · direct alpha] Render everything outside the subject as a real transparent channel (PNG alpha): no base color, no checkerboard, no white or black fringes, no ground shadow, no glow; the subject edges must be clean with no background residue. Do not paint “transparency” as a grey or white background, and do not simulate it with a flat fill.",
    "【蒙版局部重绘 · 只编辑蒙版透明区域】本次请求带有蒙版（mask），蒙版的透明区域就是唯一允许编辑的区域，不透明区域不在本次编辑范围内。\n1）编辑任务：只把蒙版透明区域内的内容按下面的用户要求修改（把透明区域内的对象改为 / 替换为 / 生成为用户提示词所描述的内容），透明区域之外一律不动。\n2）必须保持：蒙版不透明区域内的构图、相机视角与透视、物体位置与大小、轮廓与边缘、光线方向与色温、景深与虚化、整体色调、材质细节与真实摄影质感完全不变；不裁切、不缩放、不旋转、不平移、不加边框、不重新排版画面。\n3）融合要求：新内容自然位于原来的位置，其阴影、反射、遮挡与接触关系必须符合现场光照与透视，边缘过渡干净自然，不新增任何其他物体，不出现蒙版边界痕迹、色块或接缝。\n除蒙版透明区域内的上述修改外，输出图像必须与输入图像逐像素一致。":
      "[Masked inpainting · edit only the mask's transparent area] This request carries a mask; the mask's transparent area is the only editable region, and the opaque area is out of scope for this edit.\n1) Edit task: change only the content inside the mask's transparent area according to the user request below (turn / replace / generate the objects inside the transparent area into what the user prompt describes); leave everything outside the transparent area untouched.\n2) Must stay unchanged: within the mask's opaque area, the composition, camera angle and perspective, object position and size, silhouette and edges, light direction and colour temperature, depth of field and blur, overall tonality, material detail and true photographic quality must remain exactly the same; no cropping, scaling, rotation, shifting, border or re-layout of the frame.\n3) Blending: the new content sits naturally in its original place, its shadows, reflections, occlusion and contact relationships must match the scene's lighting and perspective, edges transition cleanly, no extra objects are added, and no mask boundary lines, patches or seams appear.\nApart from the changes inside the mask's transparent area described above, the output image must be pixel-for-pixel identical to the input image.",
    "差分透明算法已禁用：背景已设为「透明」，接口会直出带 Alpha 的 PNG，不必再花 2 倍 Token 做双通道差分。\n如需差分抠图，请把「背景」改回「默认」或「不透明」。":
      "Difference matting is disabled: background is set to “transparent”, so the API returns an alpha PNG directly — no need to spend 2× tokens on two-pass diffing.\nTo use diff matting, set Background back to “default” or “opaque”.",
    "蒙版局部重绘只支持 OpenAI 兼容的图像服务商（gpt-image-2 的 /images/edits）：当前服务商类型为 ":
      "Masked inpainting only supports OpenAI-compatible image providers (gpt-image-2 /images/edits): the current provider type is ",
    "蒙版局部重绘需要至少一张图像输入：请把要重绘的底图接到本节点（首张图即蒙版背景，蒙版按它的原尺寸绘制）":
      "Masked inpainting needs at least one image input: connect the image to be repainted to this node (the first image is the mask background, and the mask is painted at its full size).",
    "本次以蒙版局部重绘为准：画幅锁定已跳过（补边会改写第 1 张参考图，蒙版就与原图错位了）。如需补边请先关掉蒙版。":
      "Masked inpainting takes precedence this run: aspect-ratio lock was skipped (padding rewrites the first reference image and the mask would no longer line up). Turn the mask off first if you need padding.",
    "蒙版局部重绘": "Masked inpainting",
    "在首张参考图上涂抹要重绘的区域": "Paint the region to repaint on the first reference image",
    "画笔": "Brush",
    "方形": "Rectangle",
    "圆形": "Ellipse",
    "画笔尺寸": "Brush size",
    "羽化半径": "Feather radius",
    "确定并启用": "Apply and enable",
    "这个节点还没有可用的图像输入：请先连入一张图像（首张图会作为蒙版背景），再打开本编辑器。":
      "This node has no usable image input yet: connect an image first (the first image becomes the mask background), then open this editor.",
    "怎么操作：左键涂抹 = 标记「要重绘」的区域；按住右键涂抹 = 擦除标记。画笔尺寸与羽化半径在左侧工具栏调；方形 / 圆形可按住左键拖出一块区域（按住右键拖 = 从标记里减去）。\n它如何影响图像：确定后，程序把「原图 + 蒙版 + 提示词」一起发给 gpt-image-2——涂抹过（透明绿）的区域才会被重绘，没涂到的区域尽量保留原图。提示词只写「要改成什么」即可：程序会自动追加内置的蒙版要求段（只编辑蒙版透明区域 / 编辑任务 / 必须保持：构图·视角·透视·蒙版外物体·光线方向与色温·摄影质感 / 融合要求：阴影·反射·接触关系符合现场光、不新增物体）。\n注意：这是引导式编辑，不是逐像素的硬限制——蒙版边缘附近仍可能有细微变化；把标记比目标物体稍微放大一圈（覆盖边缘 / 阴影）效果更稳。":
      "How to use: left-drag to paint the region to repaint; right-drag to erase the paint. Brush size and feather radius are in the left toolbar; rectangle/ellipse let you drag out an area with the left button (right-drag subtracts from the mask).\nHow it affects the image: the app sends image + mask + prompt to gpt-image-2 — only the painted (transparent green) region is repainted, while the rest is kept as close to the original as possible. Just write what should change: the app automatically appends the built-in mask requirement block (edit only the mask's transparent area / edit task / must stay unchanged: composition, camera angle, perspective, everything outside the mask, light direction and colour temperature, photographic quality / blending: shadows, reflections and contact relationships matching the scene light, no extra objects).\nNote: this is guided editing, not a hard per-pixel limit — pixels near the mask edge may still shift slightly; painting a little beyond the target (covering edges and shadows) gives steadier results.",
    "请先在图上涂抹要重绘的区域，再点「确定并启用」":
      "Paint the region to repaint first, then click “Apply and enable”.",
    "蒙版保存失败：": "Failed to save the mask: ",
    "蒙版已保存并启用：运行时只重绘涂抹过的区域（未涂抹处尽量保持原图）":
      "Mask saved and enabled: only the painted region will be repainted (everything else stays as close to the original as possible).",
    "蒙版局部重绘：已开启\n\n上传原图 + 蒙版 + 提示词，只重绘蒙版里涂抹过的区域：\n· 涂抹过（透明绿）的区域 = 交给模型重绘；\n· 没涂到的区域 = 尽量保持原图不变。\n· 出图画幅 = 首张参考图的像素尺寸（节点自己选的 size 不生效，否则服务端重排输入图会让蒙版错位）。\n\n单击 / 右键 = 打开蒙版编辑器；右下角的「蒙版：启用 / 关闭」开关可随时停用或恢复":
      "Masked inpainting: on\n\nImage + mask + prompt are sent together, and only the painted region is repainted:\n· painted (transparent green) area = handed to the model for repainting;\n· unpainted area = kept as close to the original as possible.\n· Output canvas = the first reference image's pixel size (the node's own size setting is ignored, otherwise the service would re-lay the input image and the mask would no longer line up).\n\nClick / right-click = open the mask editor; the “Mask: on / off” switch at the bottom right turns it off or back on at any time",
    "蒙版局部重绘：已关闭\n\n单击 / 右键 = 打开蒙版编辑器：在首张参考图上涂抹要改的区域，点「确定并启用」把「原图 + 蒙版 + 提示词」一起发给 gpt-image-2，只重绘涂抹过的区域；未涂抹处尽量保持不变。已画过的蒙版会在编辑器里预载，可继续改；右下角开关可重新启用或停用。\n\n⚠ 需要有至少一张图像输入（首张图作为蒙版背景），且服务商为 OpenAI 兼容图像服务商。":
      "Masked inpainting: off\n\nClick / right-click = open the mask editor: paint the region to change on the first reference image, then click “Apply and enable” to send image + mask + prompt to gpt-image-2 and repaint only the painted region. A previously painted mask is preloaded and can be edited further; the switch at the bottom right re-enables or disables it.\n\n⚠ Requires at least one image input (the first becomes the mask background) and an OpenAI-compatible image provider.",
    "蒙版：启用": "Mask: on",
    "蒙版：关闭": "Mask: off",
    "还没有蒙版内容：先在图上涂抹并点「确定并启用」": "No mask yet: paint the region first, then click “Apply and enable”.",
    "还没有蒙版内容：先在图上涂抹并点「确定并启用」，之后这里才能开关":
      "No mask yet: paint the region and click “Apply and enable”; only then can this switch be used.",
    "蒙版已启用：运行时只重绘涂抹过的区域":
      "Mask enabled: only the painted region will be repainted.",
    "蒙版已关闭：运行时不发蒙版；涂抹记录保留，可随时再开启":
      "Mask off: no mask is sent at run time; the paint is kept and can be re-enabled at any time.",
    "蒙版已启用：点一下关闭（运行时不发蒙版，涂抹记录保留，可再开启恢复）":
      "Mask enabled: click to turn it off (no mask is sent at run time; the paint is kept and can be turned back on).",
    "蒙版已关闭：点一下重新启用（运行时按已画的蒙版局部重绘）":
      "Mask off: click to re-enable (the existing mask drives inpainting again).",
    "蒙版需要有背景图：请先把一张图像输入连进本节点（首张图会作为蒙版背景）":
      "A mask needs a background image: connect an image input to this node first (the first image becomes the mask background).",
    "蒙版背景读取失败：": "Failed to read the mask background: ",
    "蒙版局部重绘已关闭": "Masked inpainting disabled",
    "蒙版局部重绘已开启：只重绘涂抹过的区域": "Masked inpainting enabled: only the painted region is repainted",
    "蒙版尚未创建：请先在节点头部打开蒙版编辑器涂抹要重绘的区域":
      "No mask yet: open the mask editor from the node header and paint the region to repaint.",
    "无效的 quality（须为 low/medium/high/xhigh/max/auto 或空）：":
      "Invalid quality (must be low/medium/high/xhigh/max/auto or empty): ",
    "无效的 background（须为 transparent/opaque/auto 或空）：":
      "Invalid background (must be transparent/opaque/auto or empty): ",
    "背景已设为「透明」：请求带 background=transparent（强制 output_format=png），接口直出带 Alpha 通道的 PNG。提示词末尾已自动追加「背景必须是真透明通道」的要求，差分透明算法按钮已禁用（接口已经给透明了，不必再花 2 倍 Token）。注意这是「重绘去背」，不是精确抠像；要像素级抠图请把背景改回默认再用差分抠图。\n\n":
      "Background is set to “transparent”: the request carries background=transparent (forcing output_format=png) and the API returns an alpha-channel PNG. A “background must be a real transparent channel” requirement is appended to the prompt, and the difference-matting button is disabled (the API already gives transparency; no need to spend 2× tokens). Note this is “repaint and cut out”, not precise matting — for pixel-level cut-outs set Background back to default and use difference matting.\n\n",
    "蒙版局部重绘已开启：请求里带 mask（透明区域 = 允许模型重绘，不透明区域 = 尽量保留原图），只对第 1 张 image 生效；蒙版与原图同尺寸原样下发。提示词末尾已自动追加内置的蒙版要求段（只编辑蒙版透明区域 / 编辑任务 / 必须保持 / 融合要求），节点正文只需写「要改成什么」。\n":
      "Masked inpainting is enabled: the request carries a mask (transparent area = the model may repaint it; opaque area = keep as close to the original as possible), applied to the first image only; the mask is sent at the image’s native size. The built-in mask requirement block (edit only the mask's transparent area / edit task / must stay unchanged / blending) is automatically appended to the prompt, so the node body only needs to say what should change.\n",
    "本次以蒙版为准：画幅锁定已跳过（补边会改写第 1 张参考图，蒙版就与原图错位了）。\n":
      "The mask takes precedence: aspect-ratio lock was skipped (padding rewrites the first reference image and the mask would no longer line up).\n",
    "本次请求的 size 跟着首张参考图的像素尺寸走（节点自己选的尺寸不生效）：服务端按 size 出图，size 一旦与蒙版像素不一致就会先重排输入图，蒙版立刻错位、整张主体被重绘。预览里的 image / mask 就是实际下发的路径本身，没有包装。\n":
      "This request's size follows the first reference image's pixel size (the node's own size setting is ignored): the service renders at size, and any mismatch with the mask's pixels makes it re-lay the input image first, which instantly misaligns the mask and repaints the whole subject. The image / mask entries shown in the preview are the actual paths being sent, unwrapped.\n",
    /* ── 请求预览 · multipart：列的是真正下发的表单字段（不再回显内部 __multipart 伪 JSON）── */
    "Body（multipart/form-data · 下面就是真正下发的表单字段 · boundary 由传输层自动生成）：":
      "Body (multipart/form-data · the fields below are exactly what gets sent · the boundary is generated by the transport layer):",
    "像素": "px",
    /* ── 图像生成 · 画幅锁定（与首参考图保持一致长宽比：补边生图 → 出图裁回）── */
    "与首参考图保持一致长宽比": "Match the first reference's aspect ratio",
    "与首参考图保持一致长宽比 · 补边参数":
      "Match first reference's ratio · padding settings",
    "画幅锁定已关闭": "Aspect lock off",
    "画幅锁定已开启：发图前先补边、出图后按同一矩形裁回，输出长宽比 = 首参考图":
      "Aspect lock on: the reference is padded before the request and the result is cropped back to the same rectangle — output ratio = first reference",
    "启用（补边生图 → 出图裁回，不多花一次出图）":
      "Enable (pad → generate → crop back; no extra generation)",
    "输出还原为参考图的原始像素尺寸（默认保留生图分辨率，只保证长宽比一致）":
      "Resize the output back to the reference's exact pixel size (by default the generation resolution is kept and only the aspect ratio matches)",
    "目标画幅（补边补到哪一档）": "Target canvas (which size to pad into)",
    "自动：挑最贴近参考图比例的档位（补边最少 · 推荐）":
      "Auto: pick the size closest to the reference's ratio (least padding · recommended)",
    "跟随节点「尺寸」所选的长宽比": "Follow the ratio chosen in the node's Size field",
    "补边填充方式": "Padding fill",
    "边缘延展（最外一圈像素拉出去，通用）":
      "Edge extend (stretch the outermost pixel row/column; general purpose)",
    "镜像翻转（纹理 / 渐变更自然）": "Mirror (smoother for textures and gradients)",
    "纯白 #FFFFFF": "Pure white #FFFFFF",
    "纯黑 #000000": "Pure black #000000",
    "自定义颜色": "Custom colour",
    "自定义补边颜色（#RRGGBB）": "Custom padding colour (#RRGGBB)",
    "补边只发生在发给模型的那份副本上：你的参考图文件本身不会被改写。出图后程序按同一矩形裁回，因此四周的补边区不会出现在成果里 —— 提示词照常写「换背景 / 改材质」等内容即可。":
      "Padding only happens on the copy sent to the model — your reference file is never rewritten. The program crops the same rectangle back out of the result, so the fill never shows up in the output. Just write your normal prompt (change the background, repaint a region, …).",
    "补边参考图写入失败": "Failed to write the padded reference image",
    "裁回图像写入失败": "Failed to write the cropped-back image",
    "画幅锁定需要至少一张参考图：本次按原设置生成":
      "Aspect lock needs at least one reference image: generating with the original settings this time",
    "画幅锁定跳过：读不到首参考图（":
      "Aspect lock skipped: cannot read the first reference image (",
    "按参考图比例裁回未完成，已交付整幅原图：":
      "Crop-back to the reference ratio failed; delivering the full image: ",
    "已按首参考图裁回画幅：输出 ": "Cropped back to the first reference's frame: output ",
    "（长宽比 ": " (aspect ratio ",
    "【画幅锁定 · 补边生成】第 1 张参考图已被复制并补边到 {genW}×{genH} 画幅：真实内容只在居中矩形 x={x} y={y} 宽 {w} 高 {h} 之内，四周那一圈是程序补出来的填充区，不属于原图。请把填充区当作可自由延展的缓冲区，用与画面一致的风格、透视与光照自然填满，不要在里面留下边框、色带、渐变条、水印或第二个主体。除填充区外，主体的位置、大小、比例与构图必须与参考图保持一致：不得移动、缩放、裁切或重绘主体。出图后程序会按上面这个矩形自动裁回，最终长宽比为 {refW}:{refH}（与首参考图完全一致），所以主体不得超出或贴住该矩形的边缘。":
      "[Aspect lock · padded generation] Reference image #1 has been copied and padded into a {genW}×{genH} canvas: the real content lies only inside the centred rectangle x={x} y={y} width {w} height {h}; the ring around it is program-made fill, not part of the original. Treat that fill as a free extension buffer — continue the image's own style, perspective and lighting, and leave no border, colour band, gradient strip, watermark or second subject inside it. Apart from the fill, the subject's position, size, scale and composition must match the reference exactly: do not move, scale, crop or repaint it. After generation the program crops back to that rectangle, so the final aspect ratio is {refW}:{refH} — identical to the first reference — and the subject must not cross or touch the rectangle's edge.",
    "与首参考图保持一致长宽比：已开启\n\n开启后每次生成自动做三件事（你照常写提示词即可）：\n① 复制第 1 张参考图，等比缩放居中贴进目标画幅，四周补边（默认边缘延展）；\n② 用补边后的副本发请求，补边圈交给模型自然延展；\n③ 出图后按同一矩形把补边裁掉 —— 输出的长宽比与首参考图完全一致。\n\n适合换背景 / 局部重绘 / 保持原构图：主体不会被拉伸或重新构图。\n⚠ 必须连入至少一张参考图，纯文生图时无效。\n\n单击 = 关闭 · 右键 = 补边参数":
      "Match the first reference's aspect ratio: ON\n\nEvery generation then does three things automatically (just write your prompt as usual):\n① copy reference image #1, scale it to fit, centre it in the target canvas and pad the four sides (edge-extend by default);\n② send the padded copy so the model sees a complete canvas and freely extends the padding;\n③ crop the result back with the same rectangle — the output's aspect ratio matches reference #1 exactly.\n\nMade for background swaps, local repaints and keeping the original framing: the subject is never stretched or recomposed.\n⚠ Requires at least one reference image; useless for pure text-to-image.\n\nClick = off · right-click = padding settings",
    "与首参考图保持一致长宽比：已关闭（单击开启）\n\n开启后：先把第 1 张参考图补边到目标画幅再去生图，出图后再按补边量裁回，输出长宽比 = 首参考图长宽比。\n\n适合换背景等「要和原图对得齐」的活儿。\n⚠ 需要连入参考图；不额外增加出图次数。\n\n右键 = 补边参数":
      "Match the first reference's aspect ratio: OFF (click to turn on)\n\nWhen on: reference image #1 is padded into the target canvas before the request, and the result is cropped back by that same padding — output ratio = the first reference's ratio.\n\nHandy for background swaps and any job that has to line up with the original.\n⚠ Needs a connected reference image; costs no extra generation.\n\nRight-click = padding settings",
    "画幅锁定（与首参考图保持一致长宽比）已开启：首参考图 ":
      "Aspect lock (match the first reference's aspect ratio) is on: the first reference ",
    " 会被复制并补边到 ": " will be copied and padded into a ",
    " 画幅（主体落在居中矩形 ": " canvas (the subject lands inside the centred rectangle ",
    "）后再发请求，出图按该矩形裁回 → 最终长宽比 = 参考图长宽比。下方 image 里列的仍是原始参考图路径，运行时会换成补边副本。\n\n":
      ") before the request goes out, and the result is cropped back to that rectangle → final ratio = the reference's ratio. The image path listed below is still the original file; at run time the padded copy is uploaded instead.\n\n",
    "画幅锁定（与首参考图保持一致长宽比）已开启，但本次没有可补边的首参考图（未连入图像输入）：运行时按原尺寸直接生成，不做补边与裁回。\n\n":
      "Aspect lock (match the first reference's aspect ratio) is on, but there is no first reference to pad this time (no image input connected): the run generates at the original size, with no padding and no crop-back.\n\n",
    "无法读取图像": "Cannot read image",
    "文生图每次只生成 1 张：请改写 prompt 为单张描述；多图请用批量条目 / 多个节点 / attempts×N":
      "Image gen produces 1 image per run: rewrite the prompt for a single image; for many images use batch items / multiple nodes / attempts×N",
    "保存节点不能接智能处理节点（智能节点自己会写文件，其后接 save 会把会话内容落盘）":
      "A save node cannot take input from an Agent node (agent_task, or proc_text with agent on): Agent nodes write files themselves — a downstream save would persist session noise",
    "保存路径后缀与输入类型不符": "Save path extension does not match the input type",
    "无效的图像尺寸（须为可选列表之一）：":
      "Invalid image size (must be one of the allowed list): ",
    " · 可用：": " · available: ",
    "未知绘制类型（可用 text / box / arrow）：":
      "Unknown mark kind (use text / box / arrow): ",
    "绘制类型不可更改：": "Mark kind cannot be changed: ",
    "绘制文本不唯一，请改用 id：": "Mark text is not unique; use id: ",
    "找不到绘制：": "Mark not found: ",
    "重复绘制 alias：": "Duplicate mark alias: ",
    "一次最多创建 40 个绘制，已截断":
      "At most 40 marks per edit; extras truncated",
    "绘制 {n} 个": "Drew {n} mark(s)",
    "所选内容已在该组中": "Selection is already in that group",
    "{n} 个节点": "{n} node(s)",
    "{n} 个绘制": "{n} mark(s)",
    "已将 {parts} 加入组「{title}」": "Added {parts} to group “{title}”",
    "请先框选 / 选中节点或绘制，或选中一个组":
      "Select nodes or marks first, or select a group",
    "已将 {n} 项移出组": "Removed {n} item(s) from group",
    "所选内容分属多个组，请先单独选择同一组内的成员":
      "Selection spans multiple groups; pick members from one group",
    "</b> 个成员（节点 / 绘制）组成一个组（快捷键 G）。组标题仅用于显示；点击组框可整体移动 / 缩放 / 删除。":
      "</b> members (nodes / marks) into a group (shortcut G). Title is display-only; drag the frame to move / scale / delete.",
    "已解散组（节点与绘制保留）": "Group disbanded (nodes & marks kept)",
    "删除该组（连同内部节点与绘制）": "Delete group (and its nodes & marks)",
    "✕ 删除组（连同内部节点与绘制）": "✕ Delete group (with nodes & marks)",
    "解散组（保留节点与绘制）": "Disband group (keep nodes & marks)",
    "组输出端子：按住拖到智能节点的「组」输入端子，它就能拿到组内所有节点的清单":
      "Group output: drag onto a smart node's group input and it gets the list of every node in the group",
    "组输入端子：把画布组上的 □ 拖到这里，本节点就能拿到组内所有节点的清单（要正文时按 id 取）":
      "Group input: drag the □ on a canvas group here and this node gets the list of every node in it (read bodies by id)",
    "组线只能接到智能节点的「组」输入端子":
      "A group wire only connects to a smart node's group input",
    "组线只能接到智能节点（智能任务 / 文本智能模式）的「组」输入端子":
      "A group wire only connects to a smart node (agent task / text in agent mode) group input",
    "这是「组」输入端子：请从画布组框上的 □ 拖一根组线进来，普通数据线不接这里":
      "This is a group input: drag a wire from the □ on a canvas group instead — plain data wires don't go here",
    "已断开组线": "Group wires disconnected",
    " · 已断开 {n} 条组线": " · {n} group wire(s) disconnected",
    "组为空已回收 · 已断开 {n} 条组线":
      "Empty group recycled · {n} group wire(s) disconnected",
    "组输出端子：按住拖到智能节点的「组」输入端子，它就能拿到本层内部所有节点的清单与结构":
      "Group output: drag onto a smart node's group input and it gets the list and structure of every node inside this layer",
    "节点层的组线只能接到智能节点的「组」输入端子":
      "A layer group wire only connects to a smart node's group input",
    "这是组输出端子：只能从它拖出组线到智能节点的「组」输入端子":
      "This is a group output: drag a group wire from it onto a smart node's group input",
    "节点层不存在（可能已被删除）": "The node layer is gone (maybe deleted)",
    "该节点层里还没有节点": "This node layer has no nodes yet",
    "节点层已没有内部节点，已自动断开 ": "The node layer has no nodes left; disconnected ",
    "组内找不到成员：": "Group member not found: ",
    "已删除组（含 {n} 个节点{marks}）":
      "Deleted group ({n} node(s){marks})",
    "、{m} 个绘制": ", {m} mark(s)",
    " 项绘制": " mark(s)",
    "在资源管理器中打开该文件夹": "Open this folder in Explorer",
    "在资源管理器里打开这个应用的文件夹（入口页 index.html 所在的那个目录）":
      "Open this app's folder in Explorer (the directory holding the entry page index.html)",
    "先在左栏选一个应用": "Pick an app in the left column first",
    "读不到该应用文件夹（可能在别处被删了）":
      "Cannot read this app's folder (it may have been deleted elsewhere)",
    "已打开应用文件夹：": "Opened the app folder: ",
    "无法打开文件夹：宿主桥未就绪": "Cannot open the folder: the host bridge is not ready",
    "尚未设置工作目录": "No working directory set",
    "无法打开文件夹": "Cannot open folder",
    "无法打开文件夹：": "Cannot open folder: ",
    "框选模式：开启后左键拖拽框选节点与绘制（也可随时按住 Ctrl+左键 框选）":
      "Box-select mode: drag to select nodes and drawings (or hold Ctrl+left-click anytime)",
    "框选模式已开启：左键拖拽框选节点与绘制":
      "Box-select on: drag to select nodes and drawings",
    "组：把选中的节点或绘制组成一个组（快捷键 G）；选中组后再次点击可加入或解散":
      "Group: make a group from selected nodes/marks (G); with a group selected, click again to add or disband",
    "将选中的节点/绘制加入当前组": "Add selected nodes/marks to the current group",
    "解散当前组（保留内部节点与绘制）":
      "Disband current group (keep nodes & marks inside)",
    "⚠ 批量防 N²：节点「{title}」为逐条批量且接入了多路/整批图像，可能导致约 {n}×{n} 次调用。请改用「拆分」选出单项，或改为单线 1:1 批量链，或对该节点使用聚合(agg)。":
      "⚠ Batch N² guard: node “{title}” is per-item batch but has multiple/full-batch image wires — may cause ~{n}×{n} calls. Use a Split node for one item, a 1:1 batch chain, or batchMode=agg.",
    "⚠ 批量防 N²：节点「{title}」的提示词似乎枚举了整批条目，同时又是 batch 逐条运行——请改为只描述当前项，或用拆分/聚合。":
      "⚠ Batch N² guard: node “{title}” prompt lists many batch titles while still in per-item batch — describe only the current item, or use Split / Aggregate.",
    "▦ 排版": "▦ Layout",
    "一键排版：交由画布助手执行整洁排版（可撤销）":
      "Auto layout by wire flow; optionally include node layer insides (undoable)",
    "一键排版：按连线关系整理节点位置；停在节点层里时默认整理当前这一层；可选同时排版节点层内部（可撤销）":
      "Auto layout by wire flow; inside a node layer it tidies the current level by default; optionally include node layer insides (undoable)",
    "一键排版：交由画布助手执行紧凑排版（可撤销）":
      "Auto layout by wire flow (undoable)",
    "确定进行一键排版？\n\n将由画布助手基于 AI 分析并调整画布节点位置，可能需要等待一段时间，请耐心等候。操作可撤销。":
      "Run auto layout?\n\nNodes will be arranged by wire flow (undoable).",
    "批次拆分已完成。是否进行重新排版？\n\n将按连线关系整理节点位置。":
      "Batch split done. Run auto layout?\n\nNodes will be rearranged by wire flow.",
    "画布上没有节点": "No nodes on the canvas",
    "已整理排版": "Layout tidied",
    "已整理排版（含节点层内部）": "Layout tidied (including node layer insides)",
    "排版提示：「{label}」这层排成了长条（宽 {w} × 高 {h}）。节点之间已按 1 个网格间距排开、互不重叠；想更方正可再增删节点或手动微调。":
      "Layout note: level “{label}” came out as a long strip ({w} × {h}). Nodes are spaced exactly one grid apart with no overlap — add/remove nodes or nudge them for a squarer shape.",
    "已紧凑排版": "Compact layout applied",
    "排版失败：": "Layout failed: ",
    "隐藏线：临时把所有连线压到 95% 透明（几乎不可见），排版后看清布局；再次点击恢复":
      "Hide wires: fade every wire to 95% transparency (nearly invisible) so the layout reads clearly; click again to restore",
    "查找（Ctrl+F）：全局搜索画布 / 会话 / 专家团 / 素材库 / 工具库 / 技能 / 模板 / 手册文档":
      "Find (Ctrl+F): search across canvases / sessions / teams / assets / tools / skills / templates / manual docs",
    "显示线：恢复所有连线的正常显示":
      "Show wires: restore normal visibility for all wires",
    "已临时隐藏连线（透明度 95%）": "Wires temporarily hidden (95% transparent)",
    "已恢复显示连线": "Wires restored",
    "简略：画布不再加载图像 / 视频预览（不占显存），本地视频模型可以直接跑；再次点击恢复":
      "Lite: the canvas no longer loads image / video previews (no VRAM cost) so a local video model can run; click again to restore",
    "简略：画布不再加载任何图像 / 视频预览、不铺节点层封面，把显存留给本地视频模型（H3 等）；再次点击恢复":
      "Lite: the canvas loads no image / video previews and paints no node-layer covers, leaving VRAM for local video models (H3 etc.); click again to restore",
    "已开启简略：画布不再加载图像预览（显存留给本地视频模型）":
      "Lite mode on: canvas image previews are no longer loaded (VRAM left for local video models)",
    "已关闭简略：画布图像预览已恢复": "Lite mode off: canvas image previews are back",
    "请整理当前画布排版：先 mtnode_canvas_get 查看每个节点与绘制的 x/y/w/h，再根据现状自行判断，用一次 mtnode_canvas_edit（layout:false）通过 update / updateMarks 校准位置与尺寸。要求美观整洁、间距舒适、图像节点便于观察、面向用户可编辑/操作的节点靠上；框体/文字/箭头等绘制要跟着节点一起调整。不要增删节点、不要改连线，不要调用任何 layout action。完成后用一句话确认。":
      "Tidy the canvas layout: first mtnode_canvas_get to read each node/mark x/y/w/h, then judge yourself and calibrate with one mtnode_canvas_edit (layout:false) via update / updateMarks. Keep it neat with comfortable spacing, image nodes easy to view, user-editable nodes toward the top; move drawings with their nodes. Do not add/remove nodes, change wires, or call any layout action. Confirm in one short sentence when done.",
    "请整理当前画布排版：立刻调用 mtnode_app，action 为 tidy_layout。要求美观整洁、面向用户可编辑/操作的节点靠上；不要增删节点、不要改连线；完成后用一句话确认。":
      "Tidy the canvas layout via mtnode_canvas_edit (not a layout action).",
    "请对当前画布执行紧凑排版：立刻调用 mtnode_app，action 为 compact_layout。不要增删节点、不要改连线；排版完成后用一句话确认。":
      "Tidy the canvas layout via mtnode_canvas_edit (not a layout action).",
    "画布助手正在运行，请稍候或先终止":
      "Canvas assistant is running; wait or stop it first",
    "助手执行中": "Assistant running",
    "收起为左下角条状按钮": "Collapse to bottom-left bar button",
    "（点击展开 / 收起运行队列）": " (click to expand/collapse run queue)",
    "画布助手": "Canvas assistant",
    "画布助手执行中": "Canvas assistant running",
    "点击打开画布助手": "Click to open canvas assistant",
    "全部终止": "Stop all",
    "一键终止队列中全部运行与等待任务（含画布助手）":
      "Stop all running and queued tasks in one click (including the canvas assistant)",
    "当前没有运行中的任务": "No tasks are running",
    "已全部终止": "All stopped",
    " 个运行": " running",
    " 个等待": " queued",
    "需要识图时调用 mtnode_vision，imagePath：\n":
      "When you need to read the image, call mtnode_vision with imagePath:\n",
    "\n需要识图时调用 mtnode_vision，imagePath：\n":
      "\nWhen you need to read the image, call mtnode_vision with imagePath:\n",
    "允许识图子代理？": "Allow vision subagent?",
    "智能助手请求调用识图模型查看本地图片（例如游戏 UI / 截图 OCR）。首次需要你的许可。":
      "The agent wants a vision model to inspect a local image (e.g. game UI / screenshot OCR). Permission is required the first time.",
    "图片：": "Image: ",
    "问题：": "Question: ",
    "「始终允许」会记住选择；「允许一次」仅本次会话有效。图片会发给已配置的视觉模型。":
      "“Always allow” is remembered; “Allow once” lasts this session only. The image is sent to a configured vision model.",
    "始终允许": "Always allow",
    "用户拒绝了识图子代理": "User denied the vision subagent",
    "缺少 imagePath": "Missing imagePath",
    "缺少 question": "Missing question",
    "imagePath 必须是本机绝对路径": "imagePath must be an absolute path on this machine",
    "无法检查文件：": "Cannot check file: ",
    "你是识图子代理。根据用户问题仔细查看图片并作答；只输出与问题相关的观察与结论，不要编造看不到的内容。\n\n问题：":
      "You are a vision subagent. Inspect the image for the user's question; answer with relevant observations only — do not invent what you cannot see.\n\nQuestion: ",
    "识图调用失败": "Vision call failed",
    "等待": "Wait",
    "需求等待": "Wait for file",
    "轮询间隔（秒）": "Poll interval (sec)",
    "监视文件路径：未生成则按间隔轮询，生成后放行下游":
      "Watch a file path: poll until it exists, then unblock downstream",
    "监视文件：未生成则阻塞后续节点，就绪后放行（不输出内容）":
      "Watch file: block until it exists, then unblock (no content output)",
    "停止等待": "Stop waiting",
    "文件已就绪": "File ready",
    "文件已就绪（已放行）": "File ready (unblocked)",
    "尚未检测到文件": "File not detected yet",
    "等待文件生成…": "Waiting for file…",
    "需求文件已生成：": "Required file ready: ",
    "已停止等待": "Stopped waiting",
    "已请求停止等待…": "Stop waiting requested…",
    "相对工作目录或绝对路径（待生成的文件）…":
      "Relative to workspace or absolute path (file to wait for)…",
    "监视路径（绝对路径，或先设工作目录后用相对路径）…":
      "Watch path (absolute, or relative after setting a workspace)…",
    "选择要监视的文件路径": "Choose the file path to watch",
    "选择已有文件路径（只读选取，不会创建、修改或覆盖任何文件）":
      "Pick an existing file path (read-only; never creates, modifies, or overwrites)",
    "在文件夹中显示已就绪文件": "Show ready file in folder",
    "在文件夹中显示监视路径（若文件尚不存在可能无法定位）":
      "Show watch path in folder (may fail if the file does not exist yet)",
    "文件未生成时每隔多少秒检查一次（1–60）":
      "Seconds between checks while the file is missing (1–60)",
    "上游可接智能节点仅作执行顺序；本节点输出为文件路径，供后续节点 @引用或读取。":
      "Upstream agent nodes may wire in for order only; this node outputs the file path for @refs or reading.",
    "控制节点：连到后续节点仅作阻塞；本节点不输出内容。下游请自行读取约定路径的文件。":
      "Control node: wire to later nodes only to block; no content output. Downstream nodes should read the agreed file path themselves.",
    "本节点无输入端子：仅监视文件，用输出端连到下游以防提前运行；不输出内容，下游自行读约定路径。":
      "No input ports: only watches a file and wires out to block early runs; no content output — downstream reads the agreed path.",
    "⏳ 需求等待（监视文件生成）": "⏳ Wait for file (watch until generated)",
    "⏳ 需求等待（监视文件 · 仅阻塞）": "⏳ Wait for file (watch · block only)",
    "⏳ 需求等待（监视文件 · 无输入 · 仅阻塞）":
      "⏳ Wait for file (watch · no input · block only)",
    "控制节点（批量清空 / 执行）": "Control (batch clear / run)",
    "控制节点（清空 / 执行 / 需求等待）": "Control (clear / run / wait for file)",
    /* 弹窗节点（kind popup）：控制流触发时弹出的可编辑文字浮层 */
    "弹窗": "Popup",
    "弹窗（控制流触发 · 文字内容可填写）":
      "Popup (fired by control flow · editable text)",
    "弹窗（触发时弹出 · 可填文字内容）":
      "Popup (opens when triggered · editable text)",
    "弹窗标题（留空用节点标题）": "Popup title (blank = use the node title)",
    "填写弹窗要显示的文字内容…": "Text shown in the popup…",
    "填写要显示的文字内容…": "Write the text to show…",
    "等待控制脉冲 · 到达时弹窗": "Waiting for a control pulse · popup on arrival",
    "控制脉冲到达时弹出一只窗，内容可当场填写 / 修改，确定后继续":
      "A control pulse opens a window; edit the text in place, then confirm to continue",
    "控制流在这里等你确认：可直接改下面的文字，点「确定」继续往下走。":
      "The control flow waits here: edit the text below, then press OK to continue.",
    "弹窗中 · 等待确认…": "Popup open · waiting for confirmation…",
    "已有一只弹窗在等待确认，先处理它":
      "Another popup is already waiting for confirmation — handle it first",
    "弹窗已取消": "Popup canceled",
    "弹窗已经打开：在那只窗里点确定 / 取消":
      "The popup is already open — press OK / Cancel in that window",
    "弹窗已确认：": "Popup confirmed: ",
    "立即弹窗并启用输出端目标": "Open the popup now and fire the connected targets",
    "取消弹窗": "Cancel popup",
    "取消弹窗（控制流停在这里）": "Cancel popup (the control flow stops here)",
    "检查中：": "Checking: ",
    "等待中（第 ": "Waiting (check #",
    " 次）· 每 ": ") · every ",
    " 秒检查 · ": "s · ",
    "监视该文件：未生成时阻塞输出；已生成则输出路径文本供下游 @引用。勿把智能节点会话当作下游输入，改用文件交接。":
      "Watch this file: block until it exists; then output the path for @refs. Do not pipe agent session text as I/O — hand off via files.",
    "监视该文件：未生成时阻塞后续节点；就绪后放行，本节点不输出任何内容。勿把智能节点会话当作下游输入，改用文件交接。":
      "Watch this file: block later nodes until it exists; then unblock with no content output. Do not pipe agent session text as I/O — hand off via files.",
    "监视该文件：未生成时阻塞后续节点；就绪后放行。本节点无输入、不输出内容，仅用输出端连到下游以防提前运行。":
      "Watch this file: block later nodes until it exists; then unblock. No inputs and no content output — wire out only to prevent early runs.",
    "补": "Fill",
    "补缺": "Fill gaps",
    "补缺：开 · 仅执行尚无输出的节点（再点关闭）":
      "Fill gaps: ON · only run nodes with no output (click again to turn off)",
    "补缺：关 · 点击开启后仅执行尚无输出的节点，避免重复跑已有结果":
      "Fill gaps: OFF · click to run only nodes with no output, skip ones that already have results",
    "运行：仅补跑尚无输出的已连接节点":
      "Run: only fill connected nodes that have no output yet",
    "补缺模式：点击 ▶ 只跑尚无输出的已连接节点，已有结果的跳过":
      "Fill-gap mode: ▶ runs only connected nodes without output; skips ones with results",
    "补缺：已连接节点均已有输出，无需执行":
      "Fill gaps: all connected nodes already have output — nothing to run",
    "补缺完成：执行 ": "Fill gaps done: ran ",
    " 个 · 跳过 ": " · skipped ",
    " 个已有输出": " with existing output",
    "来自": "From",
    "连向": "To",
    "点击定位到该节点": "Click to focus this node",
    /* ── 节点层「外观」面板：头部按钮 / 面板标题 / 端子命名（renderer/app-node-cover.js）──
       注：应用商店那条通用的「封面 → Cover」不在这里，别拿它改这里的词。 */
    "外观": "Appearance",
    "节点层外观": "Node layer appearance",
    "已设背景图": "background image set",
    "未设背景图": "no background image",
    "已命名 {n} 个端子": "{n} ports named",
    "端子未命名": "no named ports",
    "（点击设置）": " (click to set up)",
    "端子名称": "Port names",
    "最长 12 字 · 留空即删除": "Max 12 chars · empty removes the name",
    "留空即用默认名": "Leave empty for the default label",
    "给这颗端子起个名字（最长 12 字 · 留空即删除）":
      "Name this port (max 12 chars · clearing it removes the name)",
    "空闲": "Idle",
    "{name}（{tag}）": "{name} ({tag})",
    "项目目录: ": "Project folder: ",
    "工作目录最外层文件夹: ": "Project folder: ",
    /* ── 顶栏「数据不落应用文件夹」红色警示（renderer/app-boot.js 的 paintAppDirWarn：
       index.html 的 #logoWarn，只有主进程 app:dataAudit 真查到命中才显示）── */
    "请勿将文件保存在应用文件夹内，升级或卸载会丢失":
      "Do not save files inside the app folder — upgrades or uninstalls will lose them",
    "应用文件夹 = 应用安装目录（app.getAppPath() 与 exe 同目录）：升级或卸载会覆盖 / 带走里面的文件。":
      "App folder = the app install directory (app.getAppPath() and the folder holding the exe): upgrades or uninstalls overwrite / remove files inside it.",
    "用户数据请放在数据目录（默认 %APPDATA%\\pipeline-console）或自己的项目文件夹里。":
      "Keep user data in the data directory (default %APPDATA%\\pipeline-console) or in your own project folder.",
    "当前检测到这些数据落在应用文件夹内：":
      "These items were detected inside the app folder:",
    "等 {n} 处": "and {n} more",
    "点击此处打开设置 · 配置数据目录":
      "Click to open Settings · Config data directory",
    "设置尚未就绪，请稍后重试": "Settings is not ready yet — please try again in a moment",
    "配置数据目录": "Config data directory",
    "当前路径：": "Current path: ",
    "更改目录…": "Change folder…",
    "选择新的配置数据目录；改完需重启应用生效":
      "Choose a new config data folder; a restart is needed for it to take effect",
    "恢复默认": "Reset to default",
    "清除自定义路径，回到应用默认数据目录":
      "Clear custom path and return to the app default data directory",
    "打开目录": "Open folder",
    "在资源管理器中打开当前配置数据目录":
      "Open the current config data folder in the file manager",
    "错误与崩溃日志": "Error & crash logs",
    /* 设置里的说明提示：无障碍短名（浮层的 aria-label），文案本身是上面那些原文 */
    "存储占用与清理说明": "Storage usage & cleanup — help",
    "错误与崩溃日志说明": "Error & crash logs — help",
    "手动更新说明": "Manual update — help",
    "语音输入说明": "Voice input — help",
    "分段说明": "Segmentation — help",
    "AI 增强说明": "AI enhancement — help",
    "服务商说明": "Provider — help",
    "粘贴导入说明": "Paste import — help",
    "在线源说明": "Online source — help",
    "获取模型列表说明": "Fetch model list — help",
    "中转 Key 用法": "Relay key usage",
    "价目口径": "Price basis",
    "模型白名单说明": "Model allowlist — help",
    "超时说明": "Timeouts — help",
    "模型类型说明": "Model type badge — help",
    "停用说明": "Disable provider — help",
    "Agent 预设说明": "Agent preset — help",
    "节点说明按钮": "Node help button",
    "粘贴图像询问": "Paste image prompt",
    "嵌套深度说明": "Nesting depth — help",
    "委派总开关说明": "Delegation master switch — help",
    "后台并行说明": "Background parallel — help",
    "fork 子代理说明": "Fork subagent — help",
    "自动执行下游说明": "Auto-run downstream — help",
    "提问提示音说明": "Question sound — help",
    "精简工具负载说明": "Lean tool payload — help",
    "开发者工具说明": "Developer tools — help",
    "工作步骤展示说明": "Step display — help",
    "完成音效说明": "Done sound — help",
    "完成音效音量说明": "Done sound volume — help",
    "节点「?」说明按钮": "Node “?” help button",
    "粘贴剪贴板图像时先询问": "Ask before pasting an image",
    "子代理嵌套深度": "Subagent nesting depth",
    "允许子代理委派": "Allow subagent delegation",
    "允许后台并行委派": "Allow background parallel delegation",
    "允许 fork 型子代理": "Allow fork subagents",
    "节点完成后自动执行下游": "Auto-run downstream after a node finishes",
    "提问/审批提示音": "Question / approval sound",
    "精简工具负载": "Lean tool payload",
    "开发者工具": "Developer tools",
    "工作步骤展示": "Step display",
    "任务完成音效": "Task done sound",
    "任务完成弹窗": "Task done popup",
    "任务完成弹窗（应用不在前台时 → 系统通知 + 右下角完成卡片；多件同时完成合成一条「N 项任务已完成」）":
      "Task done popup — when the app is not in the foreground, show a system notification plus a card at the bottom-right; several tasks finishing together are merged into one notice.",
    "完成弹窗说明": "Done popup — help",
    "{n} 项任务已完成": "{n} tasks finished",
    "这一轮已经跑完了": "This round has finished",
    "产物已生成": "Output ready",
    "等待你回应": "Waiting for your reply",
    "等待你确认": "Waiting for your confirmation",
    "模型停在这一步，等你回答后才继续":
      "The model is paused here until you answer",
    "点击查看详情": "Click to see details",
    "点击定位到该任务": "Click to jump to this task",
    "应用内部错误与崩溃会自动写入本地诊断日志（不含 API Key）。导出后可发给开发者协助排查。":
      "Internal errors and crashes are saved to local diagnostic logs (API keys excluded). Export and send them to the developer for troubleshooting.",
    "正在读取日志状态…": "Reading log status…",
    "导出诊断日志…": "Export diagnostic log…",
    "打包环境信息与近期错误日志为 .txt，便于提交":
      "Bundle environment info and recent error logs into a .txt file for submission",
    "打开日志文件夹": "Open logs folder",
    "在资源管理器中打开自动保存的日志目录":
      "Open the auto-saved logs folder in the file manager",
    "日志目录：": "Logs folder: ",
    "error.log：": "error.log: ",
    "尚无 error.log": "No error.log yet",
    "最近崩溃报告：": "Latest crash report: ",
    "尚无崩溃报告": "No crash reports yet",
    "已保存报告数：": "Saved reports: ",
    "诊断日志已导出，请将该文件发送给开发者":
      "Diagnostic log exported — please send this file to the developer",
    "诊断日志已自动保存：": "Diagnostic log auto-saved:\n",
    "应用内部出现错误。可将诊断日志提交给开发者以便排查。":
      "An internal error occurred. You can submit the diagnostic log to the developer.",
    "渲染进程异常退出：": "Renderer process exited abnormally: ",
    "导出诊断日志": "Export diagnostic log",
    "当前由环境变量 MTNODE_DATA_DIR 指定数据目录，无法在设置中更改":
      "Data directory is set by MTNODE_DATA_DIR; cannot change it in Settings",
    "正在重启应用…": "Restarting app…",
    "重启失败：": "Restart failed: ",
    "更改配置数据目录后需要重启应用才能生效。是否继续选择新目录？":
      "Changing the config data directory requires a restart. Continue and choose a new folder?",
    "选择配置数据目录": "Choose config data directory",
    "是否将现有配置（API Key、画布等）复制到新目录？":
      "Copy existing config (API keys, canvases, etc.) to the new folder?",
    "若新目录已有 config.json，则不会覆盖。":
      "If the new folder already has config.json, it will not be overwritten.",
    "更改失败：": "Change failed: ",
    "目录未变化": "Directory unchanged",
    "配置数据目录已更新。需要立即重启应用才能生效，是否现在重启？":
      "Config data directory updated. Restart now for it to take effect?",
    "已保存新路径，请手动重启应用后生效":
      "New path saved; restart the app manually for it to take effect",
    "恢复默认配置数据目录后需要重启应用才能生效。是否继续？":
      "Resetting to the default config data directory requires a restart. Continue?",
    "已恢复默认目录。需要立即重启应用才能生效，是否现在重启？":
      "Default directory restored. Restart now for it to take effect?",
    "已恢复默认路径，请手动重启应用后生效":
      "Default path restored; restart the app manually for it to take effect",
    "无法打开目录：": "Cannot open folder: ",
    "画布备份": "Canvas backup",
    "正在读取备份状态…": "Reading backup status…",
    "打开备份文件夹": "Open backup folder",
    "在资源管理器中打开工作流备份目录":
      "Open the workflow backup folder in the file manager",
    "无法读取：": "Cannot read: ",
    /* 设置 · 存储占用与清理（storage-clean.js + app-settings.js 的同名小节） */
    "存储占用与清理": "Storage usage & cleanup",
    "清理": "Clean",
    "取消清理": "Cancel",
    "统计数据目录里各类冗余的占用，并清理「已经没被 MTNode 用着」的文件：画布资产只清没有任何存档 / 备份 / 回收站引用的；正在运行的画布与正在编辑的文件一律跳过。清理默认把文件搬进系统回收站（可在资源管理器「还原」），只有会话记录与历史回滚数据是永久删除。":
      "Measure how much space each kind of redundant data takes in the data folder, then clean only the files MTNode no longer uses: canvas assets are cleaned only when no save, backup or trash copy references them; canvases that are running and files being edited are skipped. Cleaning moves files to the system recycle bin (restorable in the file manager) — only session logs and leftover rollback data are deleted permanently.",
    "正在统计存储占用…": "Measuring storage usage…",
    "会话记录保留最近": "Keep session logs from the last",
    "超过这些天没动过的会话目录才计入「可清理」":
      "Only session folders untouched for more than this many days count as cleanable",
    "天（只统计，不自动删）": "days (measured only, never deleted automatically)",
    "重新统计": "Rescan",
    "重新扫描各类占用（打开设置时会自动统计一次）":
      "Scan all categories again (opening Settings already scans once)",
    "全部清理": "Clean all",
    "对所有有冗余的分类执行清理（逐类确认一次）":
      "Clean every category that has redundant data (one confirmation for all)",
    "打开数据目录": "Open data folder",
    "在资源管理器中打开当前配置数据目录":
      "Open the current config data folder in the file manager",
    "即将清理：": "About to clean: ",
    " 个文件": " files",
    "永久删除，不进回收站": "permanently deleted, not sent to the recycle bin",
    "非永久删除的项会先搬进系统回收站（失败时回退数据目录下的 .storage-clean 清理暂存区）；可在资源管理器里还原。":
      "Items that are not permanent are moved to the system recycle bin first (falling back to the .storage-clean staging folder in the data folder); restore them from the file manager.",
    "确认清理": "Clean now",
    "正在清理：": "Cleaning: ",
    "清理完成：释放 ": "Cleanup finished: freed ",
    "处理 ": "processed ",
    " 项": " items",
    " 项失败（文件可能被占用）": " item(s) failed (files may be in use)",
    "已清理冗余文件，释放 ": "Redundant files cleaned, freed ",
    "统计失败：": "Measurement failed: ",
    "数据目录：": "Data folder: ",
    "合计 ": "Total ",
    " 个文件，其中可清理 ": " files, of which cleanable: ",
    " 个文件）": " files)",
    "其中可清理 ": "cleanable ",
    " 个会话": " sessions",
    "清理这一类里没被引用的部分": "Clean the unreferenced part of this category",
    "这一类暂时没有可清理的内容": "Nothing cleanable in this category yet",
    "还没有统计数据，请先「重新统计」":
      "No measurement yet — click \"Rescan\" first",
    "没有可清理的内容": "Nothing to clean",
    "份": " copies",
    "最近更新：": "Latest: ",
    "请选择绝对路径": "Choose an absolute path",
    "目录不可写": "Directory is not writable",
    "复制现有配置失败：": "Failed to copy existing config: ",
    "验证": "Verify",
    "验证中…": "Verifying…",
    "向服务商发起无 Token 消耗的校验请求":
      "Send a token-free validation request to the provider",
    "API Key 验证成功（无 Token 消耗）":
      "API Key verified (no token usage)",
    "API Key 验证失败": "API Key validation failed",
    "助手改画布（画布助手 / 智能会话）":
      "Canvas edits (canvas assistant / agent session)",
    "已开启：助手改画布不再弹确认":
      "On: assistant canvas edits skip confirm",
    "已关闭：助手改画布需确认": "Off: assistant canvas edits need confirm",
    "智能会话请求修改当前画布：": "Agent session requests canvas changes: ",
    "智能会话请求：": "Agent session requests: ",
    "拒绝后本次修改不会生效，并立即停止智能会话继续工作。":
      "If rejected, this edit will not apply and the agent session will stop immediately.",
    "已拒绝画布修改，智能会话已停止":
      "Canvas edit rejected; agent session stopped",
    "设置项目目的地文件夹": "Set project destination folder",
    "拆分批次": "Split batch",
    "拆": "S",
    "拆分": "Split",
    "将批次拆成单一节点，并级联拆分下游（聚合节点改为接入全部）":
      "Split the batch into single nodes and cascade-split downstream (aggregate nodes receive all)",
    "该节点不是可拆分的批次（至少 2 条）":
      "This node is not a splittable batch (need at least 2 items)",
    "将批次拆分为 ": "Split batch into ",
    " 个单一节点": " single nodes",
    "，并级联拆分下游 ": ", and cascade-split ",
    "；": "; ",
    " 个聚合节点将接入全部新节点": " aggregate node(s) will connect to all new nodes",
    "。原批次节点会被移除。是否继续？":
      ". The original batch node will be removed. Continue?",
    "已拆分批次：": "Batch split: ",
    " · 下游 ": " · downstream ",
    "批次拆分已完成。是否进行 AI 重新排版？\n\n将由画布助手分析并调整节点位置，可能需要等待一段时间。":
      "Batch split done. Run AI re-layout?\n\nThe canvas assistant will analyze and adjust node positions; this may take a while.",
    "节点操作": "Node actions",
    /* ── 全局搜索浮层（Ctrl+F · renderer/app-search.js） ── */
    "搜索画布、会话、专家团、素材、工具、技能与文档…":
      "Search canvases, sessions, expert team, assets, tools, skills, and docs…",
    "全局搜索": "Global search",
    "至少输入 2 个字符开始搜索": "Type at least 2 characters to search",
    "没有匹配的内容": "No matches",
    "正在搜索…": "Searching…",
    "正在搜索文件内容…": "Searching file contents…",
    "显示更多": "Show more",
    "点开结果后自动关闭": "the panel closes after you open a result",
    "↑↓ 选择 · Enter 打开 · Esc 关闭": "↑↓ select · Enter open · Esc close",
    /* ─ 输入框内查找条（Ctrl+F 焦点在输入框里 · renderer/app-find.js） ── */
    "在本输入框内查找": "Find in this field",
    "上一个命中": "Previous match",
    "下一个命中": "Next match",
    "关闭查找框": "Close the find bar",
    "无匹配": "No match",
    "Enter 下一个 · Shift+Enter 上一个 · Esc 关闭":
      "Enter next · Shift+Enter previous · Esc close",
    /* 替换行（多行文本框才有：文本节点正文 / 源码档） */
    "替换为": "Replace with",
    "替换": "Replace",
    "全部替换": "Replace all",
    "替换当前命中": "Replace this match",
    "替换当前命中（Enter）": "Replace this match (Enter)",
    "替换本框里的全部命中": "Replace every match in this field",
    "已全部替换 {n} 处": "Replaced {n} matches",
    "查找与替换": "Find & replace",
    "查找与替换（Ctrl+F）": "Find & replace (Ctrl+F)",
    "画布（跨画布）": "Canvases (all canvases)",
    "会话记录": "Sessions",
    "素材库与本机文件": "Asset library & local files",
    "模板商店": "Template store",
    "手册文档": "Manual & docs",
    "画布名": "Canvas name",
    "标注 / 便签": "Drawings / notes",
    "节点指南": "Node guide",
    "运行结果": "Run output",
    "步骤": "Steps",
    "批次条目": "Batch items",
    "系统提示": "System prompt",
    "监视路径": "Watch path",
    "程序路径": "Program path",
    "函数 JS": "Function JS",
    "（未命名节点）": "(untitled node)",
    "素材条目": "Asset item",
    "本机文件": "Local file",
    "文件正文": "File contents",
    "会话标题": "Session title",
    "专家": "Expert",
    "专家会话": "Expert chat",
    "群聊发言": "Group message",
    "定位失败：": "Could not jump to the target: ",
    "找不到该技能正文": "Skill body not found",
    "模板商店当前离线，未参与搜索": "The template store is offline and was skipped",
    "智能节点不能读取或编辑画布、修改节点图或创建任务。请使用读写文件、联网、命令、技能与识图完成任务。":
      "Agent nodes cannot read or edit the canvas, change the node graph, or create tasks. Use file read/write, network, commands, skills, and vision instead.",
    "本次运行为智能节点：即使审批预设允许，也不可使用读取画布、节点与连线、控制类节点、绘图、排版与成组、应用操作、删除画布。":
      "This run is an agent node: even if the Approvals preset allows them, canvas read/edit, nodes and wires, control nodes, drawings, layout/groups, app operations, and deleting canvases are unavailable.",
    "工作范围": "Work scope",
    "限制助手可访问的画布范围": "Limit which canvases the assistant may access",
    "全局": "Global",
    "仅当前画布": "Current canvas only",
    "仅操作当前画布；改节点图或删除本画布会弹窗确认":
      "Current canvas only; graph edits or deleting this canvas ask for confirm",
    "该操作允许助手参考其他画布内容，当画布较多时可能导致速度较慢。确定切换为「全局」？":
      "This allows the assistant to reference other canvases; many canvases may slow it down. Switch to Global?",
    "助手的工作范围是「仅当前画布」：本轮只能操作它绑定的那张画布，无法访问其他画布。请将工作范围改为「全局」后再试。":
      "Assistant scope is Current canvas: this turn may only touch the canvas it is bound to. Switch scope to Global and try again.",
    "本会话只能访问它所属的画布，无法读取或操作其他画布。":
      "This session can only access the canvas it belongs to; other canvases are blocked.",
    "工作范围=本会话所属画布：不得读取或操作其他画布内容。":
      "Work scope = the canvas this session belongs to: do not read or modify other canvases.",
    /* ── 局部画布（scope）：只看 / 只改某一颗超级 · 开发节点内部 ── */
    "无效的 scope（要给节点层 / 开发节点的 id 或唯一标题）：":
      "Invalid scope (pass a super / dev node id or unique title): ",
    "scope 界外已跳过：": "Skipped (outside scope): ",
    "（本次只改 ": " (this call only touches ",
    "）": ")",
    "本次编辑被限定在这一颗壳内部：界外节点未改动。":
      "This edit was confined to one shell: nodes outside it were left untouched.",
    "当前可见 = 用户正停在的这颗壳内部。":
      "Visible content = the inside of the shell the user is currently in.",
    "范围 = 这一颗壳内部：界外节点未返回。":
      "Scope = the inside of this one shell: nodes outside it are not returned.",
    "用户当前正停在这颗壳里：{title}（id {id}）。只看 / 只改它内部请传 scope 用这颗壳的标题或 id，配 scopeDepth 决定一层还是整棵 —— 避免整图灌进来浪费 token。":
      "The user is currently inside this shell: {title} (id {id}). To read or edit only its inside, pass scope with this shell's title or id, plus scopeDepth to choose one level or the whole subtree — this avoids pouring the whole graph into context.",
    "当前工作范围是本画布。我能查看并修改当前画布节点与配置。\n可以说「总结画布」或「搭一个 xxx 工作流」。\n改节点图前会请你确认；要参考其他画布请把工作范围改为「全局」。":
      "Scope is this canvas. I can view/edit the current canvas nodes and settings.\nTry \"summarize the canvas\" or \"build a xxx workflow\".\nGraph edits ask for confirm; switch work scope to Global to reference other canvases.",
    "跟随当前画布工作目录": "Follows this canvas working directory",
    "跟随当前画布工作目录（只读）": "Follows this canvas working directory (read-only)",
    "运行中已锁定工作目录，切换画布也不会更改":
      "Working directory is locked for this run; switching canvases will not change it",
    /* ── 会话工作目录「创建即冻结」（本次需求）：失效只提示、不改字段 ── */
    "（已失效）": " (invalid)",
    "这条会话锁定的工作目录已不存在（被删或项目搬家）：会话字段不改，本轮起改用应用默认目录；要换目录请在输入区的工作目录里自己选。":
      "The working directory this session locked no longer exists (deleted or the project moved). The session field is left untouched and this run uses the app default directory instead; pick a new directory in the working-directory field if you want a different one.",
    "⚠ 目录失效": "⚠ dir invalid",
    "这条会话锁定的工作目录已不存在（被删或项目搬家）：会话字段不改，本轮起改用应用默认目录。要换目录请在输入区的工作目录里自己选":
      "The working directory this session locked no longer exists (deleted or the project moved). The session field is left untouched and this run uses the app default directory instead; pick a new directory in the working-directory field to change it",
    /* ── 工作区真源（运行与显示同一口径）：手填 > 画布项目根 > 画布目录 / 默认 ── */
    "手填指定": "set by hand",
    "画布项目根（开发节点 devPath）": "canvas project root (dev node devPath)",
    "应用默认目录": "app default directory",
    "未指定": "not set",
    "本画布有多个项目根，已用第一个；要换另一个请在顶层功能块设置 devPath，或直接手填工作目录。":
      "This canvas declares several project roots — using the first one. To pick another, set devPath on the top-level module block or type a working directory by hand.",
    "本画布有开发节点但尚未设置项目根：在顶层功能块设 devPath 后，工作目录会优先用它。":
      "This canvas has dev nodes but no project root yet: set devPath on the top-level module block and the working directory will prefer it.",
    "跟随所属画布":
      "Follows the canvas this session belongs to",
    "跟随所属画布（本画布未配目录，用应用默认目录）":
      "Follows the canvas this session belongs to (this canvas has no directory — using the app default directory)",
    "留空 = 跟随所属画布（项目根 / 画布工作目录）…":
      "Leave empty = follow the canvas this session belongs to (project root / canvas working directory)…",
    "助手可读写此目录下的文件；留空则跟随所属画布（项目根 / 画布工作目录）":
      "The assistant reads/writes files in this directory; leave empty to follow the canvas this session belongs to (project root / canvas working directory)",
    "这条助手会话还没有绑定画布：下一次发送时绑定当时的画布，此后固定不变":
      "This assistant session has no canvas yet: the next message binds it to the canvas shown then, and it stays fixed after that",
    "画布身份取本会话所属画布（不是你此刻看着的那张）；选中 / 焦点属于那张图，本轮不给。范围=全局时仍可按需传 canvas 读其他画布。":
      "The canvas identity here is the canvas this session belongs to (not the one on your screen); selection / focus belong to that other canvas and are omitted this turn. With scope set to global you can still pass canvas to read others.",
    "生效工作目录：": "Effective working directory: ",
    "来源：本轮开轮时锁定": "Source: locked at the start of this run",
    "点击可改选其它目录（手填优先于画布项目根）":
      "Click to choose another directory (a manual pick outranks the canvas project root)",
    "选择工作区": "Choose a workspace",
    "项目根已并入工作区":
      "Project root merged into the workspace — the agent writes files there",
    "画布上有多个项目根：本轮使用「{p}」，可在上方工作目录里指定其它项目根":
      "This canvas declares several project roots; this run uses “{p}”. Pick another one in the working-directory field above.",
    "我能看到当前画布、节点与配置，也可参考其他画布列表。\n可以说「总结画布」或「搭一个 xxx 工作流」。\n改节点图或删除画布前会请你确认。":
      "I can see the canvas, nodes, and settings, and can list other canvases.\nTry \"summarize the canvas\" or \"build a xxx workflow\".\nGraph edits or deleting a canvas will ask for confirmation.",
    "第{n}张参考图": "reference image {n}",
    "内置": "Built-in",
    "内置技能": "Built-in skill",
    "不可卸载": "Locked",
    "内置技能不可卸载": "Built-in skills cannot be uninstalled",
    "内置技能名不可占用": "Built-in skill names are reserved",
    "输入 / 或 、 呼出技能；会话内还可 /compact 压缩上文、/plan 规划模式。":
      "Type / or 、 for skills; in sessions also /compact and /plan.",
    "。输入 / 或 、 呼出技能列表": ". Type / or 、 to open the skill list",
    "可选组件按需下载，不随主程序安装包分发。":
      "Optional components are downloaded on demand and are not bundled in the installer.",
    "桌宠（Live2D）": "Desktop Pet (Live2D)",
    "BongoChat": "BongoChat",
    "可以聊天的BongoCat！": "BongoCat that can chat!",
    "透明置顶桌宠窗口。默认安装包不包含；下载后可运行与卸载。后续版本支持自定义形象与角色 AI 对话。":
      "Transparent always-on-top pet window. Not included in the default installer; download to run or uninstall. Custom skins and character AI chat come in later versions.",
    "独立桌宠应用：读取 MTNode 配置，随主程序退出而关闭。键鼠联动、窗口穿透、托盘菜单、自定义形象。默认安装包不包含本组件。":
      "Standalone desktop pet: reads MTNode config, quits with the main app. Key/mouse sync, click-through, tray menu, custom skins. Not in the default installer.",
    "未安装": "Not installed",
    "运行中": "Running",
    "下载安装": "Download & install",
    "运行": "Run",
    "停止": "Stop",
    "准备下载…": "Preparing download…",
    "读取清单…": "Reading manifest…",
    "下载中…": "Downloading…",
    "解压安装中…": "Extracting…",
    "完成": "Done",
    "失败：": "Failed: ",
    "桌宠已安装": "Desktop pet installed",
    "（本地包）": " (local pack)",
    "桌宠安装失败：": "Desktop pet install failed: ",
    "启动桌宠失败：": "Failed to start desktop pet: ",
    "卸载桌宠？将删除已下载的运行时文件。":
      "Uninstall the desktop pet? This deletes the downloaded runtime files.",
    "桌宠已卸载": "Desktop pet uninstalled",
    "DSH 插件（扩展 agent 能力；安装后自动重启引擎）":
      "DSH plugins (extend agent capability; engine restarts after install)",
    "DSH 插件（扩展 agent 能力；安装到配置目录，升级后保留；安装后自动重启引擎）":
      "DSH plugins (extend agent capability; installed in the config directory and kept across updates; engine restarts after install)",
    "列出 / 安装 / 移除 / 挂载 DSH 插件":
      "List / install / remove / mount DSH plugins",
    "配置目录": "Config folder",
    "应用内置": "Built-in",
    "DSH 插件接口不可用": "DSH plugin API unavailable",
    "缺少插件名 pkg": "Missing plugin name (pkg)",
    "安装 DSH 插件": "Install DSH plugin",
    "移除 DSH 插件": "Remove DSH plugin",
    "挂载 DSH 插件": "Mount DSH plugin",
    "取消挂载 DSH 插件": "Unmount DSH plugin",
    "将下载并安装到配置目录（应用升级后保留），安装后智能引擎会重启。":
      "Will download into the config directory (kept across app updates); the agent engine restarts after install.",
    "将从配置目录卸载该插件，引擎会重启。":
      "Will uninstall from the config directory; the engine will restart.",
    "更改插件挂载状态后引擎会重启。":
      "Changing mount state restarts the engine.",
    "＋ 安装 DSH 插件": "+ Install DSH plugin",
    "已安装 DSH 插件（点击展开查看 / 管理）":
      "Installed DSH plugins (click to expand / manage)",
    "筛选 DSH 插件（按包名 / 行 id）…":
      "Filter DSH plugins (by package name / row id)…",
    "筛选 DSH 插件（按包名 / 行 id / 描述）…":
      "Filter DSH plugins (by package, row id, or description)…",
    "描述": "Description",
    "用途": "Purpose",
    "选择左侧插件查看说明": "Select a plugin on the left to see its description",
    "暂无描述": "No description",
    "配置片段": "Config snippet",
    "未挂载": "Unmounted",
    "已挂载": "Mounted",
    "管理已装插件…": "Manage installed plugins…",
    "管理 DSH 插件": "Manage DSH plugins",
    "已安装 {n} 个插件（已挂载 {m}）": "Installed {n} plugins ({m} mounted)",
    "用于扩展 Agent 运行时能力（{id}）。":
      "Extends the agent runtime ({id}).",
    "安装中（需要联网，可能需要几分钟）…":
      "Installing (needs network; may take a few minutes)…",
    "DSH 插件列表不可用（": "DSH plugin list unavailable (",
    "无匹配 DSH 插件": "No matching DSH plugins",
    "暂无 DSH 插件（在上方输入 npm 包名安装）":
      "No DSH plugins yet (enter an npm package name above to install)",
    "npm 包名或 GitHub 地址，例如 @scope/pkg":
      "npm package or GitHub URL, e.g. @scope/pkg",
    "核心": "Core",
    "挂载": "Mount",
    "取消挂载": "Unmount",
    "已挂载 ": "Mounted ",
    "已取消挂载 ": "Unmounted ",
    "移除 DSH 插件 ": "Remove DSH plugin ",
    "DSH 插件已安装：": "DSH plugin installed: ",
    /* ── 扩展能力整合界面（设置 · 扩展能力 + 统一管理对话框）── */
    "扩展能力（DSH 插件 · 技能 Skills · MCP 服务器）":
      "Extensions (DSH plugins · Skills · MCP servers)",
    "管理…": "Manage…",
    "扩展能力管理": "Manage extensions",
    "技能 Skills": "Skills",
    "筛选技能（按技能名 / 描述）…":
      "Filter skills (by name / description)…",
    "筛选 MCP 服务器（按名称 / 命令 / URL）…":
      "Filter MCP servers (by name / command / URL)…",
    "本机": "Local",
    "来自工坊": "From workshop",
    "本地创建": "Created locally",
    "技能内容 SKILL.md": "SKILL.md",
    "附带文件": "Bundled files",
    "查看": "View",
    "编辑技能": "Edit skill",
    "创建技能": "Create skill",
    /* 技能正文：添加 / 编辑技能一律走内置 Markdown 阅读 / 编辑器（app-plugins.js） */
    "阅读": "Read",
    "新技能": "New skill",
    "Markdown 编辑器": "Markdown Editor",
    "✎ 用内置 Markdown 编辑器": "✎ Use the built-in Markdown editor",
    "点击用内置 Markdown 编辑器打开":
      "Click to open in the built-in Markdown editor",
    "已写 {n} 字符 · 点击用内置 Markdown 编辑器查看 / 修改":
      "{n} characters written · click to view / edit in the built-in Markdown editor",
    "还没有正文 · 点击用内置 Markdown 编辑器编写":
      "No body yet · click to write it in the built-in Markdown editor",
    "内置 Markdown 编辑器不可用": "Built-in Markdown editor unavailable",
    "技能正文 SKILL.md · 内置 Markdown 编辑器":
      "Skill body SKILL.md · built-in Markdown editor",
    " · 只读": " · read-only",
    "技能名": "Skill name",
    "传输方式": "Transport",
    "命令": "Command",
    "命令 / 参数": "Command / args",
    "添加 MCP 服务器": "Add MCP server",
    "（已挂载 ": " (mounted ",
    "（部分列表不可用：": " (some lists unavailable: ",
    "内置技能只读，不可修改": "Built-in skills are read-only",
    "内置技能请到「设置 → 内置能力 → 内置技能」里修改":
      "To change a built-in skill, use Settings → Built-in capabilities → Built-in skills",
    "选择左侧条目查看说明与管理操作":
      "Select an item on the left to view details and manage it",
    "无匹配 ": "No match for ",
    "暂无 DSH 插件（点上方「＋ 安装插件」）":
      "No DSH plugins yet (click “+ Install plugin” above)",
    "暂无技能（点上方「＋ 创建技能」）":
      "No skills yet (click “+ Create skill” above)",
    "暂无 MCP 服务器（点上方「＋ 添加服务器」）":
      "No MCP servers yet (click “+ Add server” above)",
    "DSH 插件 ": "DSH plugins ",
    "技能 ": "Skills ",
    "MCP ": "MCP ",
    "）· 重新打开设置重试": ") · reopen settings to retry",
    '<div class="dsh-plugin-empty">DSH 插件列表不可用（':
      '<div class="dsh-plugin-empty">DSH plugin list unavailable (',
    "透明置顶桌宠：键鼠联动、窗口穿透、托盘菜单、自定义形象导入。默认安装包不包含本组件。":
      "Transparent always-on-top pet: keyboard/mouse sync, click-through, tray menu, custom skin import. Not bundled in the default installer.",
    "窗口穿透": "Click-through",
    "始终置顶": "Always on top",
    "镜像": "Mirror",
    "悬停隐藏": "Hide on hover",
    "缩放": "Scale",
    "透明度": "Opacity",
    "形象": "Skin",
    "导入形象…": "Import skin…",
    "已导入形象：": "Imported skin: ",
    "全局键鼠钩子未就绪（仍可使用窗口与形象功能）":
      "Global input hook unavailable (window and skins still work)",
    "更新运行时": "Update runtime",
    "任务节点": "Task Node",
    "任务": "Task",
    "节点层": "Node layer",
    "节点层（收纳 · 展开子画布）": "Node layer (pack · expand sub-canvas)",
    "说明：此节点层收纳的内容与用途…":
      "Describe what this node layer packs and why…",
    "展开": "Expand",
    "收起": "Collapse",
    "进入内部画布": "Enter inner canvas",
    "展开后可将节点移入；或进入内部画布编辑":
      "After expand, move nodes in — or enter the inner canvas to edit",
    "将节点拖入此处": "Drag nodes here",
    "拖入节点以收纳；拖出以移出":
      "Drag nodes in to pack; drag out to unpack",
    "节点层子文件夹": "Node layer subfolder",
    "节点层描述": "Node layer description",
    "编辑节点层描述": "Edit node layer description",
    "描述内容": "Description",
    "描述此节点层收纳的内容与用途…": "Describe what this node layer packs…",
    "描述会以小字显示在节点层「文件夹」标题下方；文字过多时自动截断，鼠标悬停可查看全文。留空则不显示。":
      "The description shows as small text under the folder title; long text is truncated and revealed on hover. Leave empty to hide.",
    "填写描述：以小字显示在文件夹标题下方":
      "Add a description: shown as small text under the folder title",
    "当前描述：": "Current description: ",
    "点击编辑": "Click to edit",
    "描述已更新": "Description updated",
    "已清除描述": "Description cleared",
    "收纳的节点数 · 子文件夹": "Packed node count · subfolder",
    "设置后，此节点层内部节点的默认相对路径会落在「工作目录 / 子文件夹」下。已有路径不会自动改写。":
      "After setting, default relative paths for inner nodes go under workspace/subfolder. Existing paths are not rewritten.",
    "设置后，此节点层内部节点的相对路径会落在「工作目录 / 子文件夹」下；内部已有相对路径会自动补上该前缀。":
      "Once set, relative paths inside this node layer resolve under workspace / subfolder; existing relative paths get that prefix automatically.",
    "子文件夹（相对工作目录）": "Subfolder (relative to workspace)",
    "复制节点层 · 修改路径": "Copied node layer · change path",
    "复制出来的节点层带着原路径，直接运行会写回原目录、覆盖原内容。确认后内部保存 / 输出路径会一并改到新路径下。":
      "The copied node layer still carries the original path, so running it would write into the same folder and overwrite the original. After confirming, inner save / output paths move to the new path as well.",
    "　路径（相对工作目录）": " — path (relative to workspace)",
    "节点层路径已更新": "Node layer path updated",
    "子文件夹已设为：": "Subfolder set to: ",
    "已清除子文件夹": "Subfolder cleared",
    "子文件夹：": "Subfolder: ",
    "设置子文件夹（内部节点默认相对路径）":
      "Set subfolder (default relative paths for inner nodes)",
    "设置子文件夹…": "Set subfolder…",
    "收起内部画布": "Collapse inner canvas",
    "展开内部画布": "Expand inner canvas",
    "左上角展开 · 拖入节点收纳": "Expand at top-left · drag nodes in to pack",
    "中键或空白处拖动以平移内部画布":
      "Middle-drag or drag empty area to pan the inner canvas",
    "（拖到内部节点）": " (drag to inner nodes)",
    "（从内部节点拖入）": " (drag from inner nodes)",
    "已展开节点层：": "Expanded node layer: ",
    "已进入节点层：": "Entered node layer: ",
    "进入节点层：": "Enter node layer: ",
    "进入节点层：在完整画布中编辑内部节点":
      "Enter node layer: edit its children on the full canvas",
    "展开节点层：": "Expand node layer: ",
    "展开 / 进入内部画布": "Expand / enter inner canvas",
    "将选中节点移入此节点层": "Move selection into this node layer",
    "移出节点层": "Move out of node layer",
    "已移入 ": "Moved in ",
    "已移出 ": "Moved out ",
    " 节点": " nodes",
    "空": "Empty",
    "内部收纳的节点数量（不含端口）": "Inner node count (ports excluded)",
    "输入端": "Input",
    "输出端": "Output",
    "输出": "Out",
    "把内部节点连到此端口 → 外部输出":
      "Wire inner nodes here → external output",
    "外部输入经此端口 → 内部节点":
      "External input passes here → inner nodes",
    "创建节点层、将节点收纳进子画布（建议审批）":
      "Create node layers / pack nodes into a sub-canvas (approve recommended)",
    "☑ 任务（规划步骤 · 可进入分段解决）": "☑ Task (plan steps · enter to solve in parts)",
    "任务目标 / 本步要解决什么": "Goal / what this step should solve",
    "暂无步骤 · 先拆解再执行或进入内部实现": "No steps yet · split first, then run or enter to implement",
    "＋ 步骤": "+ Step",
    "展开到内部": "Expand inside",
    "把步骤变成内部子任务节点，进入后可分段解决": "Turn steps into inner task nodes; enter to solve them one by one",
    "展开为同层链": "Expand as sibling chain",
    "把步骤变成同层兄弟任务并按序连线，▶ 可链式执行": "Turn steps into same-scope sibling tasks wired in order; ▶ runs the chain",
    "助手拆解": "Assist split",
    "让画布助手根据目标自动拆成任务计划": "Ask the canvas assistant to split the goal into a task plan",
    "已展开为同层任务链 ": "Expanded sibling task chain: ",
    " 步，可 ▶ 按连线顺序执行": " steps; ▶ runs them in wire order",
    "步骤已对应同层任务": "Steps already have sibling tasks",
    "已展开 ": "Expanded ",
    " 个子任务，点击 ↪ 进入": " sub-tasks, click ↪ to enter",
    "步骤已对应内部子任务": "Steps already have inner sub-tasks",
    "先添加步骤再展开": "Add steps before expanding",
    "进入任务：在内部画布分段编排实现": "Enter task: implement this step on its inner canvas",
    "按序执行：先跑内部子任务，再跑内部处理节点": "Run in order: inner sub-tasks first, then inner process nodes",
    "按序执行：内部子任务/处理节点；同层有连线时继续跑后续任务": "Run in order: inner work first; then continue along same-scope wired tasks",
    "已进入任务：": "Entered task: ",
    "返回顶层画布": "Back to top-level canvas",
    "返回上一层": "Back one level",
    "返回上一页": "Back to the previous page",
    "← 返回": "← Back",
    "进入任务：": "Enter task: ",
    "当前任务内部暂无节点": "No nodes inside this task yet",
    "当前任务内部暂无节点或绘图": "No nodes or drawings inside this task yet",
    "暂无节点或绘图": "No nodes or drawings yet",
    "没有匹配「{q}」的节点或绘图": "No nodes or drawings matching \"{q}\"",
    "筛选节点或绘图…": "Filter nodes or drawings…",
    "筛选节点、绘图或节点层…": "Filter nodes, drawings, or node layers…",
    "节点与绘图列表边栏": "Node and drawing list sidebar",
    "当前画布": "Current canvas",
    "展开当前画布列表": "Expand current canvas list",
    "折叠当前画布列表": "Collapse current canvas list",
    "展开节点层树": "Expand node layer tree",
    "折叠节点层树": "Collapse node layer tree",
    "进入节点层画布并定位：": "Enter node layer canvas and locate: ",
    "内部节点数：": "Inner nodes: ",
    "当前节点层内部暂无节点或绘图": "No nodes or drawings inside this node layer yet",
    "节点层": "Super",
    "可从右键菜单添加，或返回上层": "Add via right-click, or go back up",
    "任务状态": "Task status",
    "待办": "Pending",
    "进行中": "In progress",
    "需干涉": "Needs attention",
    "＋ 任务": "+ Task",
    "在内部新增一个子任务（含起点与终点）": "Add an inner sub-task (with start and end)",
    "暂无子任务 · 添加任务或进入内部编排": "No sub-tasks yet · add a task or enter to build the graph",
    "任务目标 / 本任务要解决什么": "Goal / what this task should solve",
    "已添加子任务：": "Added sub-task: ",
    "起点": "Start",
    "成功终点": "Success end",
    "失败终点": "Fail end",
    "固定节点，无法删除": "Pinned node, cannot delete",
    "终点：控制流到达此处决定任务状态": "End: reaching here decides the task status",
    "任务 ▶ 时从此点燃，控制沿连线向后传递": "Task ▶ fires here; control flows downstream",
    "控制流到达此处 → 任务成功": "Control reaching here → task succeeds",
    "控制流到达此处 → 任务失败": "Control reaching here → task fails",
    "额外终点，可删除": "Extra end, can be deleted",
    "起点 / 终点为固定节点，无法删除": "Start / end are pinned and cannot be deleted",
    "已跳过固定的起点 / 终点": "Skipped pinned start / end",
    "起点 / 终点为固定节点，无法复制": "Pinned start / end cannot be duplicated",
    "判断": "Judge",
    "判断节点": "Judge Node",
    "判断（是 / 否）": "Judge (yes / no)",
    "判断标准（可选，默认用所属任务的目标）": "Criteria (optional; defaults to the parent task goal)",
    "判断中…": "Judging…",
    "裁决：是（达成）": "Verdict: yes (met)",
    "裁决：否（未达成）": "Verdict: no (not met)",
    "等待裁决 · 右上 是 / 下 否": "Awaiting verdict · top-right YES / lower NO",
    "是（达成）": "Yes (met)",
    "否（未达成）": "No (not met)",
    "用模型判断目标是否达成，是/否走不同控制路径": "The model judges if the goal was met; yes/no take different paths",
    "运行判断：由模型裁决是 / 否": "Run judge: the model decides yes / no",
    "模型根据任务目标与已有结果判断是否达成；是/否沿不同端子向后传递控制。":
      "The model judges the goal against existing results; yes/no pass control on different ports.",
    "请先填写任务目标或判断标准": "Fill in the task goal or judge criteria first",
    "无法从模型回复中解析是/否": "Could not parse yes/no from the model reply",
    "判断调用失败": "Judge call failed",
    "判断：": "Judge: ",
    "是": "Yes",
    "否": "No",
    "已请求停止判断…": "Stop requested for judge…",
    "缺少起点": "Missing start",
    "需要干涉后才能继续": "Needs attention before it can continue",
    "任务需要干涉：": "Task needs attention: ",
    "任务失败：": "Task failed: ",
    "到达失败终点": "Reached fail end",
    "到达成功终点": "Reached success end",
    "控制流未到达终点": "Control flow did not reach an end",
    "按序执行：从起点沿控制流跑到成功/失败终点":
      "Run in order: fire start and follow control flow to a success/fail end",
    "控制流执行：输入激活起点 · 成功/失败输出控制信号":
      "Control-flow run: input activates start · success/fail emit control signals",
    "控制输入（激活内部起点）": "Control in (activate inner start)",
    "成功（到达成功终点）": "Success (reached success end)",
    "失败（到达失败终点）": "Fail (reached fail end)",
    "成功": "OK",
    "失败": "Fail",
    "控制": "Ctrl",
    "任务节点仅接受控制信号（不接内容连线）":
      "Task nodes only accept control signals (no content wires)",
    "任务控制输入端子已被占用": "Task control input is already occupied",
    "任务节点仅有成功 / 失败控制输出":
      "Task nodes only have success / fail control outputs",
    "让画布助手根据目标自动拆成内部任务图":
      "Ask the canvas assistant to split the goal into an inner task graph",
    " 个任务": " tasks",
    "控制节点": "Control nodes",
    "定时触发器": "Timer",
    "定时触发器节点": "Timer Node",
    "定时触发器（计划 / Cron）": "Timer (schedule / cron)",
    "定时": "Timer",
    "武装": "Armed",
    "模式": "Mode",
    "一次（计划时间）": "Once (scheduled time)",
    "间隔重复": "Interval repeat",
    "Cron 表达式": "Cron expression",
    "每隔（秒）": "Every (sec)",
    "系统本地时间，到点触发一次后自动解除武装":
      "Local system time; fires once then disarms",
    "五段 Cron：分 时 日 月 周（本地时间；周 0/7=周日）":
      "Five-field cron: min hour dom mon dow (local; 0/7=Sun)",
    "立即触发": "Fire now",
    "立刻启用输出端连接的目标（不改变武装状态的下次计划）":
      "Run outgoing targets now (does not change the next armed schedule)",
    "目标 ": "Targets ",
    "无输入端子。▶ 武装后按计划触发；每次触发沿输出端启用目标。也可接在控制流中，脉冲到达时等待下一次计划点再继续。":
      "No inputs. ▶ arms the schedule; each fire runs outgoing targets. In a control-flow pulse it waits for the next schedule point then continues.",
    "请填写计划时间（系统本地时间）": "Enter a scheduled local datetime",
    "Cron 需为 5 段：分 时 日 月 周": "Cron needs 5 fields: min hour dom mon dow",
    "无法解析 Cron 表达式": "Could not parse cron expression",
    "间隔秒数无效": "Invalid interval seconds",
    "未连接任何目标节点": "No target nodes connected",
    "已停止定时触发器：": "Timer stopped: ",
    "定时触发器已武装：": "Timer armed: ",
    "定时触发：": "Timer fired: ",
    " · 已启用 ": " · enabled ",
    " 个目标": " target(s)",
    "已武装 · 下次 ": "Armed · next ",
    "上次 ": "Last ",
    " 次": " times",
    "未武装": "Not armed",
    "控制流等待触发 · ": "Control-flow waiting · ",
    "无法计算下次触发时间": "Could not compute next fire time",
    "按系统时间计划触发，启用输出端连接的目标节点":
      "Fires on a system-time schedule and enables outgoing targets",
    "停止定时触发器": "Stop timer",
    "武装定时触发器：到点后启用已连接目标":
      "Arm timer: when due, enable connected targets",
    "你是任务裁决器。根据「目标」和「已有结果」判断目标是否已经达成。只输出一行：YES 或 NO，不要解释。":
      "You are a task judge. Based on the Goal and existing results, decide if the goal is already met. Output one line only: YES or NO, no explanation.",
    "执行 / 清空": "Run / Clear",
    "需求等待（监视文件）": "Wait for file (watch file)",
    "任务（规划 · 可进入分段解决）": "Task (plan · enter to solve in parts)",
    "步骤：": "Steps:",
    "子任务：": "Sub-tasks:",
    "已执行：": "Ran: ",
    "任务完成：": "Task complete: ",
    "任务执行失败：": "Task failed: ",
    "已请求停止任务…": "Stop requested for task…",
    "标记完成": "Mark done",
    "步骤说明": "Step description",
    "删除该步骤": "Delete this step",
    "无效的父任务：": "Invalid parent task: ",
    " · 内部 ": " · inner ",
    " 个节点": " nodes",
    " 个子任务": " sub-tasks",
    "○ ": "○ ",
    " · 点击 ▶ 按序执行": " · Click ▶ to run in order",
    "◉ 进行中": "◉ In progress",
    "文档": "Docs",
    "使用手册": "User manual",
    "使用手册：界面说明与常见问题":
      "User manual: interface help and FAQ",
    "答疑": "Ask",
    "文档答疑": "Docs Q&A",
    "文档答疑：仅根据本手册回答，不会操作画布":
      "Docs Q&A: answers from this manual only; never edits the canvas",
    "仅根据内置手册作答，不会改画布":
      "Answers from the built-in manual only; does not edit the canvas",
    "筛选目录…": "Filter topics…",
    "搜索目录与正文…": "Search titles & text…",
    "搜索结果": "Search results",
    "本页目录": "On this page",
    "上一篇": "Previous",
    "下一篇": "Next",
    "问手册…（Enter 发送，Shift+Enter 换行）":
      "Ask the manual… (Enter send, Shift+Enter newline)",
    "生成当前画布的高清总览图": "Export a high-resolution overview of this canvas",
    "生成高清总览图": "High-res canvas overview",
    "将导出当前画布全部节点、连线与标注的高清总览图。生成时画面会短暂移动，完成后恢复你的视角。是否继续？":
      "Export a high-resolution overview of every node, wire, and mark on this canvas. The view will pan briefly and then restore. Continue?",
    "正在生成高清总览图…": "Generating high-res overview…",
    "正在生成高清总览图 {cur}/{total}…": "Generating high-res overview {cur}/{total}…",
    "已保存总览图：": "Overview saved: ",
    "生成总览图失败：": "Failed to generate overview: ",
    "当前没有可导出的画布内容": "Nothing on the canvas to export",
    "请先切换到画布": "Switch to the canvas first",
    "正在生成总览图，请稍后重试。":
      "An overview is being generated right now — try again in a moment.",
    "当前环境不支持画布拍照": "This environment cannot capture the canvas",
    "生成总览图失败：主进程没取到画面（MTNode 窗口最小化或不可见）。请先把窗口显示出来再拍。":
      "Failed to generate the overview: the main process got no picture (the MTNode window is minimized or invisible). Show the window first, then capture again.",
    "画布拍照是截屏：只能拍屏幕上正显示的那张画布。本会话所属画布当前不在前台，请先切换到它再拍。":
      "The canvas snapshot is a screen capture: it can only capture the canvas on screen. This session's canvas is in the background — switch to it first.",
    "path 必须是本机绝对路径：": "path must be an absolute local path: ",
    "画布总览图只能保存为 .png：": "A canvas overview can only be saved as .png: ",
    "已拍下整张画布（节点 + 连线 + 标注）。要真的看懂图里内容，把 path 交给 mtnode_vision 识图；拍图期间画面会短暂移动，已自动恢复。":
      "Captured the whole canvas (nodes + wires + marks). To actually read what is in it, hand path to mtnode_vision; the view panned briefly during the capture and has been restored.",
    "可以问「闸门为什么不放行」「如何配置 API Key」等。回答只依据左侧手册。":
      "Try “Why won’t the gate open?” or “How do I set an API Key?”. Answers use the left-hand manual only.",
    "讨论区": "Forum",
    "MTNode 讨论区": "MTNode Forum",
    "MTNode 讨论区：登录后可浏览话题与回复、发话题、回帖并改状态（与创意工坊同一账户）":
      "MTNode Forum: sign in first — then browse topics and replies, post topics, reply and set status (same account as Creative Workshop)",
    "讨论区：登录后可浏览话题与回复、发话题、回帖并改状态（与创意工坊同一账户）":
      "Forum: sign in first — then browse topics and replies, post topics, reply and set status (same account as Creative Workshop)",
    "工作目录（必填）": "Working directory (required)",
    "请选择已存在的文件夹…": "Choose an existing folder…",
    "新建画布必须指定工作目录。智能节点与相对保存路径都相对该目录，缺少目录会导致读写失败。":
      "A new canvas must have a working directory. Agent nodes and relative save paths use it; missing it causes read/write failures.",
    "请选择工作目录": "Choose a working directory",
    "工作目录不存在或不是有效文件夹": "Working directory does not exist or is not a valid folder",
    "打开讨论区": "Open forum",
    "已内置": "Built-in",
    "内置组件可直接打开；桌宠等可选组件按需下载，不随主程序安装包分发。":
      "Optional add-ons such as the forum and desktop pet are downloaded on demand and are not in the installer.",
    "讨论区窗口，与创意工坊共用账户。登录后可浏览话题与回复、发话题、回帖并改状态，话题长期保留。":
      "A forum window sharing the Creative Workshop account. Sign in first, then browse topics and replies, post a topic, reply and set status. Topics are kept long-term.",
    "插件：可选组件（桌宠等），按需下载安装": "Plugins: optional components (desktop pet, etc.), download on demand",
    "插件：讨论区等内置组件，以及可下载的桌宠":
      "Plugins: downloadable forum, desktop pet, and other add-ons",
    "插件：云端目录更新，讨论区等内置组件与可下载插件":
      "Plugins: cloud catalog; download the forum, desktop pet, and other add-ons",
    "插件：云端目录更新，桌宠等按需下载":
      "Plugins: cloud catalog; download the desktop pet and other add-ons on demand",
    "图片过大": "Image is too large",
    "正在拉取云端插件目录…": "Fetching the cloud plugin catalog…",
    "云端目录暂不可用，已显示上次缓存。": "Cloud catalog unavailable; showing the last cached list.",
    "云端目录暂不可用，已显示内置列表。": "Cloud catalog unavailable; showing the built-in list.",
    "刷新目录": "Refresh catalog",
    "请先升级主程序": "Upgrade the app first",
    "安装包校验失败": "Package checksum failed",
    "此插件需升级主程序后才能安装": "Upgrade the app before installing this plugin",
    "下载地址无效": "Download URL is invalid",
    "安装包缺少入口页": "Package is missing its entry page",
    "尚未安装": "Not installed yet",
    "安装包过大": "Package is too large",
    "下载超时": "Download timed out",
    "正在安装…": "Installing…",
    "需升级应用": "App update required",
    "请更新应用以使用此插件": "Update the app to use this plugin",
    "插件已安装": "Plugin installed",
    "插件已更新": "Plugin updated",
    "插件已卸载": "Plugin uninstalled",
    "卸载该插件？将删除已下载的运行时文件。":
      "Uninstall this plugin? Downloaded runtime files will be deleted.",
    "暂无插件": "No plugins",
    "斜杠命令与技能": "Slash commands and skills",
    "暂无匹配的命令或技能": "No matching command or skill",
    "已安装技能": "Installed skill",
    "请使用技能": "Use skill",
    "未另写说明，请按技能默认流程执行。": "No extra instructions; follow the skill’s default flow.",
    "—— 技能说明书（必须遵循）——": "—— Skill instructions (must follow) ——",
    "。输入 / 可呼出技能列表。": " Type / to open the skill list.",
    "。输入 / 呼出技能，或 /help 查看命令": ". Type / to open skills, or /help for commands",
    "描述任务…（Enter 发送，Shift+Enter 换行；输入 / 呼出技能与命令）":
      "Describe a task… (Enter to send, Shift+Enter for a new line; / for skills and commands)",
    "描述任务…（Enter 换行，Ctrl+Enter 发送；输入 / 呼出技能与命令）":
      "Describe a task… (Enter for a new line, Ctrl+Enter to send; / for skills and commands)",
    "命令:输入 / 呼出技能与命令 · /new 新会话 · /compact 压缩上文 · /plan 规划 · /rename 改名 · /export 导出 · /permissions 权限预设 · /help":
      "Type / for skills and commands · /new session · /compact · /plan · /rename · /export · /permissions · /help",
    "问助手…（Enter 发送，Shift+Enter 换行；输入 / 呼出技能）":
      "Ask the assistant… (Enter to send, Shift+Enter for a new line; / for skills)",
    "启用服务": "Start service",
    "关闭服务": "Stop service",
    "移除入口": "Remove entry",
    "仅移除插件入口与控制台缓存，不会删除你设置的安装目录中的项目与模型。":
      "Only removes the plugin entry and console cache. Your install directory (project and models) is kept.",
    "移除插件入口": "Remove plugin entry",
    "已移除入口；安装目录项目已保留": "Entry removed; install directory kept",
    "音乐生成": "Music generation",
    "工作流生成": "Workflow generation",
    "提示词生成": "Prompt generation",
    "其他": "Other",
    "通用": "General",
    "画布搭建": "Canvas building",
    "画布规范": "Canvas rules",
    "开发架构": "Dev architecture",
    "小说写作": "Novel writing",
    "文本生成": "Text generation",
    "视频生成": "Video generation",
    "音频生成": "Audio generation",
    /* 一级子菜单「视频生成 / 音频生成」成员名与新建节点默认标题（后端名） */
    "Minimax H3": "Minimax H3",
    "Minimax H3 节点": "Minimax H3 Node",
    /* 一级子菜单「音频生成」成员：Breeze 语音生成（Breeze TTS 2 本机后端） */
    "语音": "Voice",
    "语音生成节点需要文本来源（待合成文本）":
      "Speech generation node needs a text source (text to synthesize)",
    "打开 H3 控制台日志": "Open H3 console log",
    /* video_gen（H3）参考素材跑前预检的报警文案：端口上有线却取不到值 —— 不再静默丢图 */
    "参考素材取不到内容，本次不会带上：":
      "Reference assets could not be loaded and will NOT be sent this run: ",
    "该端子上有连线但没取到值（素材库未就绪 / 条目文件缺失），请检查后再跑":
      "the port has a wire but no value was resolved (asset library not ready / item file missing) — check it before running again",
    "参考图": "reference image",
    "参考视频": "reference video",
    "音色": "Voice",
    "音色名（后端未就绪时可手填）":
      "Voice id (type it manually when the backend is down)",
    "刷新音色列表": "Refresh voice list",
    "输出格式": "Output format",
    /* Breeze 语音生成 · 执行链（Breeze TTS 2 插件） */
    "启动后端并合成…": "Starting backend and synthesizing…",
    "已取消语音合成": "Speech synthesis cancelled",
    "待合成文本为空": "Text to synthesize is empty",
    "未设置输出路径": "No output path set",
    "合成失败": "Synthesis failed",
    /* breeze_gen：Breeze 语音生成（Breeze TTS 2 本机后端 · 音色克隆 / 设计 / 导演）
       —— 类型骨架（菜单名 / 默认标题 / 端子） + 节点体 UI（音色 / 能力 / 指令 / cfg_scale / 格式 / 状态）
       + 执行链与错误码（管理服务 8772 · 推理引擎 8773 按需拉起；错误文案与后端 code 一一对应）。 */
    /* ── DeepSeek 云端语音（renderer/app-ds-speech.js + 左下角两颗按钮）────────────────
       TTS：POST /v1/tools/tts（整段）/ WSS 同名端点（流式）· voice_id = stella|tide ·
            format = wav|pcm · filter_markdown · ≤10000 计费字符自动分段
       ASR：POST /v1/tools/asr（16 位 PCM WAV / Ogg Opus · ≤8MiB · ≤120 秒，逐句上传）
       两颗节点的 ⚙ 设置窗、节点体、执行回执与错误码，以及状态栏「播报 / 听写」两个引擎开关的文案。
       服务商恒为官方 DeepSeek（id = deepseek），窗里没有服务商行 —— 这是刻意的。 */
    "DeepSeek 语音合成（云端 · 官方 TTS · stella / tide 双音色 · 整段或流式 · 10000 计费字符上限自动分段）":
      "DeepSeek speech synthesis (cloud · official TTS · stella / tide voices · whole or streaming · auto-splits above 10000 billed characters)",
    "DeepSeek 语音识别（云端 · 官方 ASR · 语种自动 · 逐句上传 · 单段 ≤8MiB / ≤120 秒自动切段）":
      "DeepSeek speech recognition (cloud · official ASR · auto language · per-sentence upload · auto-splits beyond 8 MiB / 120 s)",
    "语音识别": "Speech recognition",
    "DeepSeek 官方 TTS（云端）· 端子 0=文本 · 服务商固定，不可切换":
      "DeepSeek official TTS (cloud) · port 0 = text · provider fixed, not switchable",
    "DeepSeek 官方 ASR（云端）· 端子 0=音频 · 服务商固定，不可切换":
      "DeepSeek official ASR (cloud) · port 0 = audio · provider fixed, not switchable",
    "调用 DeepSeek 官方 TTS 合成语音": "Synthesize speech with the official DeepSeek TTS",
    "调用 DeepSeek 官方 ASR 转写音频": "Transcribe audio with the official DeepSeek ASR",    "tide（英文男声）": "tide (English male)",
    "stella（英文女声 · 默认）": "stella (English female · default)",
    "引擎：": "Engine: ",
    "语音播报已开（声音：": "Read-aloud on (voice: ",
    "）· 左键关闭，右键换引擎 / 音色": ") · left-click to turn off, right-click to change engine / voice",
    "语音播报已关 · 左键开启（DeepSeek 云端，无需下载模型），右键换引擎 / 音色":
      "Read-aloud off · left-click to turn on (DeepSeek cloud, no model download), right-click to change engine / voice",    "语音播报已开启（": "Read-aloud turned on (",
    "语音播报已关 · 左键开启": "Read-aloud off · left-click to turn on",    "DeepSeek 语音合成 · ": "DeepSeek speech synthesis · ",
    "DeepSeek 语音识别 · ": "DeepSeek speech recognition · ",
    "DeepSeek ASR": "DeepSeek ASR",
    "音色 / 格式 / 通道 / 输出路径": "Voice / format / mode / output path",
    "断句 / 另存 / 超时": "Sentences / save-as / timeout",
    "音色（voice_id）": "Voice (voice_id)",
    "格式（format）": "Format (format)",
    "整段（POST，推荐）": "Whole (POST, recommended)",
    "流式（WSS，边合成边收）": "Streaming (WSS, synthesized as it plays)",
    "整段": "Whole",
    "流式": "Streaming",
    "过滤 Markdown（filter_markdown）": "Filter Markdown (filter_markdown)",
    "文档默认 true：合成前把 Markdown 记号去掉，避免念出「井号」「星号」":
      "The documented default is true: strips Markdown marks so “hash” and “asterisk” are not read out loud",
    "输出路径（.wav，留空 = 临时目录）": "Output path (.wav; empty = temp folder)",
    "超时（秒）": "Timeout (s)",
    "超时（秒，每段）": "Timeout (s, per segment)",
    "断句停顿（毫秒，0 = 跟随全局设置）": "Sentence pause (ms; 0 = follow the global setting)",
    "另存 txt（留空 = 只出文本端子）": "Also save as .txt (empty = text port only)",
    "断句：跟随全局": "Sentences: follow global",
    "断句 ": "Sentence ",
    "临时目录": "Temp folder",
    "只出文本": "Text only",
    "去 Markdown": "Markdown stripped",
    "保留 Markdown": "Markdown kept",
    "上传口径：逐句 16 位 PCM WAV · 单段 ≤8MiB / ≤120 秒（自动切段）":
      "Upload: one 16-bit PCM WAV per sentence · ≤8 MiB / ≤120 s each (auto-split)",
    "计费：3 元 / 万字符（按计费字符，不足 1 千按 1 千算）。合成产物是 24kHz / 16bit / 单声道 wav。":
      "Billing: CNY 3 per 10k characters (billed characters, rounded up to 1k). Output is 24 kHz / 16-bit / mono wav.",
    "计费：0.78 元 / 小时音频（限时 5 折 0.39 元，按秒计）。语种自动识别，没有语种参数。":
      "Billing: CNY 0.78 per hour of audio (limited-time 50% off, CNY 0.39, billed per second). Language is auto-detected; there is no language parameter.",
    "提供商：官方 DeepSeek（固定，不可切换）· TTS 文档：POST /v1/tools/tts（≤10000 计费字符）":
      "Provider: official DeepSeek (fixed, not switchable) · TTS docs: POST /v1/tools/tts (≤10000 billed characters)",
    "提供商：官方 DeepSeek（固定）· ASR 文档：POST /v1/tools/asr（16 位 PCM WAV，≤8MiB / ≤120 秒）":
      "Provider: official DeepSeek (fixed) · ASR docs: POST /v1/tools/asr (16-bit PCM WAV, ≤8 MiB / ≤120 s)",
    "官方 TTS 单次上限 10000 个计费字符；更长的文本会按句末标点自动分段合成再拼成一份 wav":
      "The official TTS caps one request at 10000 billed characters; longer text is split at sentence ends and joined into one wav",
    "要合成的文本（也可从端口 0 接入文本）": "Text to synthesize (or wire a text source into port 0)",
    "绝对路径，或先设工作目录后用相对路径…": "Absolute path, or a relative path once a working folder is set…",
    "（还没有转写结果）": "(no transcript yet)",
    "音频：等待端口 0 接入": "Audio: waiting for port 0",
    "音频：": "Audio: ",
    "已合成：": "Synthesized: ",
    "已转写：": "Transcribed: ",
    "语音已合成（": "Speech synthesized (",
    "语音已转写": "Speech transcribed",
    "待运行": "Idle",
    "已取消": "Cancelled",
    " 句 / ": " sentences / ",
    " 秒": " s",
    " 段": " segments",
    "云端合成中…": "Synthesizing in the cloud…",
    "云端识别中…": "Recognizing in the cloud…",
    "云端合成失败": "Cloud synthesis failed",
    "云端语音失败": "Cloud speech failed",
    "待合成文本为空：请在节点里填写，或从端口 0 接上文本来源":
      "Nothing to synthesize: type text into the node or wire a text source into port 0",
    "没有音频输入：请从端口 0 接入音频（音频输入节点 / 语音合成 / 保存节点均可）":
      "No audio input: wire audio into port 0 (audio input, speech synthesis or save node all work)",
    "没有可朗读的文本：请填写正文或从端口 0 接入文本":
      "Nothing to speak: fill in the text or wire one into port 0",
    "没有可识别的音频": "No recognizable audio",
    "没有音频路径": "No audio path",
    "音频解码失败": "Audio decoding failed",
    "音频解码模块未加载（app-speech.js）": "Audio decoding module not loaded (app-speech.js)",
    "官方 DeepSeek 提供商没有 API Key：请在「设置 · 模型服务 · DeepSeek」里填写":
      "The official DeepSeek provider has no API key: fill it in Settings · Model services · DeepSeek",
    "找不到官方 DeepSeek 提供商：请在「设置 · 模型服务」里恢复它":
      "Official DeepSeek provider not found: restore it in Settings · Model services",
    "云端语音只允许官方 DeepSeek 提供商": "Cloud speech only accepts the official DeepSeek provider",
    "API Key 无效或已过期：请在「设置 · 模型服务 · DeepSeek」里重新填写":
      "API key invalid or expired: re-enter it in Settings · Model services · DeepSeek",
    "内容审核未通过（Content Exists Risk）：这段文本不能合成":
      "Blocked by content moderation (Content Exists Risk): this text cannot be synthesized",
    "文本太长：单次上限 10000 个计费字符，请拆成多个节点":
      "Text too long: 10000 billed characters per request — split it across several nodes",
    "并发超限（每账号同时最多 50 个请求）：稍等再试":
      "Too many concurrent requests (max 50 per account): wait a moment and retry",
    "服务繁忙（503）：稍后重试": "Service busy (503): retry later",
    "请求超时（504）：服务端合成 / 识别超时，请稍后重试":
      "Request timed out (504): the server timed out synthesizing / recognizing; retry later",
    "上传超时（408）：网络太慢，音频没在 10 分钟内传完":
      "Upload timed out (408): the network was too slow to finish within 10 minutes",
    "请求被拒绝（400）：检查文本 / 音频格式": "Request rejected (400): check the text / audio format",
    "网络错误：检查网络连接 / 代理后再试": "Network error: check the connection / proxy and retry",
    "写不了输出文件：换个输出路径再试": "Cannot write the output file: try another output path",
    "音频超过 8MiB 上限：请缩短音频（本节点会自动切段，仍报这个说明单段就超了）":
      "Audio exceeds the 8 MiB limit: shorten it (this node already splits automatically, so a single segment is over the limit)",
    "音频格式不对：官方 ASR 只收 16 位 PCM WAV / Ogg Opus":
      "Unsupported audio format: the official ASR accepts 16-bit PCM WAV / Ogg Opus only",
    "服务端没有返回音频数据": "The server returned no audio data",
    "合成中途断开：服务端返回的音频不完整，请重试":
      "The stream broke mid-way: the returned audio is incomplete, please retry",
    "本机 Electron 没有内置 WebSocket：请升级应用后再用流式合成":
      "This Electron build has no built-in WebSocket: upgrade the app to use streaming synthesis",
    "本机不支持 WebAudio 播放": "WebAudio playback is unavailable in this build",
    "宿主桥未就绪（dsSpeechTtsFile）": "Host bridge not ready (dsSpeechTtsFile)",
    "宿主桥未就绪（dsSpeechTtsFile）：请重启应用": "Host bridge not ready (dsSpeechTtsFile): restart the app",
    "宿主桥未就绪（dsSpeechTtsStream）": "Host bridge not ready (dsSpeechTtsStream)",
    "宿主桥未就绪（dsSpeechAsr）": "Host bridge not ready (dsSpeechAsr)",
    "宿主桥未就绪（dsSpeechAsr）：请重启应用": "Host bridge not ready (dsSpeechAsr): restart the app",
    /* 状态栏两颗按钮的引擎开关（app-tts.js / app-voice.js） */
    "播报引擎": "Read-aloud engine",
    "本机 MOSS-TTS-Nano（离线 · 默认）": "Local MOSS-TTS-Nano (offline · default)",
    "本机 MOSS-TTS-Nano": "Local MOSS-TTS-Nano",
    "DeepSeek 云端（官方 API · 边合成边播）": "DeepSeek cloud (official API · plays as it synthesizes)",
    "DeepSeek 云端": "DeepSeek cloud",
    "云端音色（voice_id）": "Cloud voice (voice_id)",
    "播报引擎已切换：": "Read-aloud engine switched: ",
    "云端音色已切换：": "Cloud voice switched: ",
    "云端语音播报失败：": "Cloud read-aloud failed: ",
    "云端语音不可用：官方 DeepSeek 提供商没有 API Key（设置 · 模型服务 · DeepSeek）":
      "Cloud speech unavailable: the official DeepSeek provider has no API key (Settings · Model services · DeepSeek)",
    "云端语音模块未加载（renderer/app-ds-speech.js）": "Cloud speech module not loaded (renderer/app-ds-speech.js)",
    "识别引擎": "Dictation engine",
    "本机 SenseVoice（离线 · 默认）": "Local SenseVoice (offline · default)",
    "DeepSeek 云端（官方 API）": "DeepSeek cloud (official API)",
    "识别引擎：DeepSeek 云端（官方 API）": "Dictation engine: DeepSeek cloud (official API)",
    "识别引擎：本机 SenseVoice": "Dictation engine: local SenseVoice",
    "云端识别不可用：官方 DeepSeek 提供商没有 API Key（设置 · 模型服务 · DeepSeek）":
      "Cloud dictation unavailable: the official DeepSeek provider has no API key (Settings · Model services · DeepSeek)",

    "Breeze 语音": "Breeze voice",
    "Breeze 语音节点": "Breeze Voice Node",
    "Breeze 语音生成（文本转语音 · Breeze TTS 2）":
      "Breeze speech (text-to-speech · Breeze TTS 2)",
    /* 节点用途文案（app.js 的 nodeKindPurposeKey）：拖线落点候选表的标签取自它，
       少一条就会在英文界面露出中文（回归见 test/smoke-wire-drop-menu.js [7]） */
    "Breeze 语音生成（文本转语音 · Breeze TTS 2 · 音色克隆 / 设计 / 导演）":
      "Breeze speech (text-to-speech · Breeze TTS 2 · voice cloning / design / direction)",
    "Breeze 语音 · Breeze TTS 2 本机后端 · 文本转语音":
      "Breeze voice · Breeze TTS 2 local backend · text-to-speech",
    "参考音频（音色片段）": "Reference audio (voice clip)",
    "参考文稿（与参考音频逐字一致）":
      "Reference transcript (word-for-word match with the reference audio)",
    "指令（音色设计 / 导演）": "Instruction (voice design / direction)",
    "Breeze 语音生成节点需要文本来源（待合成文本）":
      "Breeze speech generation node needs a text source (text to synthesize)",
    "Breeze 语音生成节点控制输入端子为端口 4":
      "Breeze speech generation node's control input is port 4",
    "调用 Breeze TTS 2 后端合成语音":
      "Synthesize speech with the Breeze TTS 2 backend",
    "打开 Breeze TTS 2 控制台": "Open Breeze TTS 2 console",
    "⚠ Breeze TTS 2 插件未安装：请在「插件 · Breeze TTS 2 本地 TTS」中安装后使用本节点":
      "⚠ Breeze TTS 2 plugin not installed: install it in Plugins · Breeze TTS 2 Local TTS before using this node",
    "插件 · Breeze TTS 2 本地 TTS：设置安装目录 → 安装（需下载 torch / 引擎 / 权重，磁盘留 ≥20GB）":
      "Plugins · Breeze TTS 2 Local TTS: set install folder → Install (downloads torch / engine / weights; keep ≥20 GB of disk free)",
    "音色（空 = 用端子给的参考音频）":
      "Voice (empty = use the reference audio wired into the port)",
    "自动判定": "Auto-detect",
    "音色克隆": "Voice clone",
    "音色设计": "Voice design",
    "音色导演": "Voice direction",
    "指令 instruction": "Instruction",
    "cfg_scale（默认 4，官方建议 instruction 场景用 4）":
      "cfg_scale (default 4; the official guidance is 4 when an instruction is set)",
    "seed": "Seed",
    "Breeze 语音生成中…": "Generating Breeze speech…",
    "Breeze 语音已生成：": "Breeze speech saved: ",
    "Breeze 语音插件未就绪": "Breeze speech plugin not ready",
    "参考音频必须与参考文稿成对提供（请补上「参考文稿」端子，或在控制台音色库里给该音色补上文稿）":
      "Reference audio must be provided together with its reference transcript (wire the reference transcript port, or add a transcript to that voice in the console voice library)",
    "「音色克隆」需要参考音频（接端子或选一个音色）":
      "“Voice clone” needs reference audio (wire the port or pick a voice)",
    "「音色设计」不使用参考音频：音色来自 instruction，请改用「音色导演」或清掉参考音频":
      "“Voice design” does not use reference audio: the voice comes from the instruction — switch to “Voice direction” or clear the reference audio",
    "「音色导演」需要 instruction（描述语气、情绪、节奏）":
      "“Voice direction” needs an instruction (describe tone, emotion, pacing)",
    "引擎正忙（同一时刻只跑一个合成请求），请稍后重试":
      "The engine is busy (only one synthesis request runs at a time) — try again shortly",
    "推理引擎还在加载权重（首次需数十秒到数分钟），请稍后重试":
      "The inference engine is still loading weights (the first load takes tens of seconds to minutes) — try again shortly",
    "无法连接 Breeze TTS 2 推理引擎（请先点「加载模型」，或重新执行本节点）":
      "Cannot reach the Breeze TTS 2 inference engine (click “Load model” first, or run this node again)",
    "本机缺少 ffmpeg，无法转 mp3（请改用 wav / flac，或重装 Breeze TTS 2 后端）":
      "ffmpeg is missing, so the audio cannot be converted to mp3 (switch to wav / flac, or reinstall the Breeze TTS 2 backend)",
    "音频转码失败（请改用 wav / flac，或重装 Breeze TTS 2 后端）":
      "Audio transcoding failed (switch to wav / flac, or reinstall the Breeze TTS 2 backend)",
    "Breeze TTS 2 后端尚未安装或要件不全（请在「插件 · Breeze TTS 2 本地 TTS」中安装）":
      "The Breeze TTS 2 backend is not installed or incomplete (install it in Plugins · Breeze TTS 2 Local TTS)",
    "未找到 Breeze TTS 2 权重（请重新安装，或指定已有权重目录）":
      "Breeze TTS 2 weights not found (reinstall, or point at an existing weights folder)",
    "torch 看不到 CUDA（Breeze TTS 2 需要 NVIDIA GPU，eager 约 7.7GB 显存）":
      "torch cannot see CUDA (Breeze TTS 2 needs an NVIDIA GPU; eager mode takes about 7.7 GB of VRAM)",
    "Breeze TTS 2 音色不存在（请在控制台音色库里重新选择）":
      "Breeze TTS 2 voice not found (pick it again in the console voice library)",
    "Breeze TTS 2 后端未能在规定时间内就绪（可打开插件控制台查看启动日志）":
      "The Breeze TTS 2 backend did not come up in time (open the plugin console for the startup log)",
    "Breeze TTS 2 后端返回空音频（可换一个参考片段或调整 cfg_scale 后重试）":
      "The Breeze TTS 2 backend returned empty audio (try another reference clip or adjust cfg_scale and retry)",
    /* breeze_gen 其余 I18n.t 文案：端子诊断 / 节点体与设置面板提示 / 插件卡片与安装 toast */
    "官方语义：有参考音频且无 instruction = 音色克隆；有 instruction = 音色导演；无参考音频 = 音色设计":
      "Official semantics: reference audio without an instruction = voice clone; with an instruction = voice direction; no reference audio = voice design",
    "参考音频": "Reference audio",
    "参考文稿": "Reference transcript",
    "指令": "Instruction",
    "（只用端子）": "(ports only)",
    "能力 ": "Capability ",
    "参考音频端子": "Reference-audio port",
    "音色库：": "Voice library: ",
    "无参考音频（音色设计）": "No reference audio (voice design)",
    "参考源：": "Reference source: ",
    "参考源（端子优先）": "Reference source (ports first)",
    "参考音频 / 参考文稿走端子（端口 1 / 2，必须成对）；端子为空时用设置里的音色":
      "Reference audio / transcript come from the ports (port 1 / 2, always as a pair); when those ports are empty the voice picked in the settings is used",
    "端口 1 / 2 接了参考音频与文稿时以端子为准；端子为空才用这里的音色（音色库 = 参考音频 + 逐字文稿）":
      "When ports 1 / 2 carry reference audio and transcript the ports win; only when they are empty does this voice apply (a voice = reference audio + word-for-word transcript)",
    "（不用音色库：只用端子的参考音频）":
      "(no voice library: only the reference audio wired into the port)",
    "（缺音频或文稿）": "(missing audio or transcript)",
    "能力 / 音色 / 指令 / cfg_scale / 种子 / 输出格式 / 输出路径":
      "Capability / voice / instruction / cfg_scale / seed / format / output path",
    "指令 instruction（端子为空时用）":
      "Instruction (used when the port is empty)",
    "一位温柔自信的年轻女性，声音清晰，语气亲切（语言要与正文一致）":
      "A gentle, confident young woman, clear voice, warm tone (match the language of the text)",
    "自然语言指令；有 instruction 时官方建议 cfg_scale 用 4":
      "A natural-language instruction; with an instruction the official guidance is cfg_scale 4",
    "采样": "Sampling",
    "指令跟随强度：默认 4（官方建议 instruction 场景用 4）；「音色克隆」（有参考音频、无导演指令）恒为 1.0 —— 引擎的克隆模板不支持 CFG，要调请填一条导演指令":
      "How strongly the instruction is followed: default 4 (the official guidance is 4 when an instruction is set); voice clone (reference audio and no direction instruction) is fixed at 1.0 — the engine's clone template does not support CFG, so add a direction instruction to tune it",
    "（克隆固定）": " (fixed in clone mode)",
    "采样种子（默认 42）：同种子同参考片段可复现同一段语音":
      "Sampling seed (default 42): the same seed and reference clip reproduce the same speech",
    "参考音频端子需要音频来源（音频节点 / 语音生成 / 音乐生成）":
      "The reference-audio port needs an audio source (audio node / speech generation / music generation)",
    "参考文稿端子需要文本来源":
      "The reference-transcript port needs a text source",
    "指令端子需要文本来源": "The instruction port needs a text source",
    "Breeze TTS 2 服务密钥缺失（请先在「插件 · Breeze TTS 2 本地 TTS」启动一次后端）":
      "Breeze TTS 2 service key missing (start the backend once in Plugins · Breeze TTS 2 Local TTS)",
    "cfg_scale 必须大于 0（官方建议 instruction 场景用 4）":
      "cfg_scale must be greater than 0 (the official guidance is 4 for instruction scenarios)",
    "speed 需在 0.25 ~ 4.0 之间": "speed must be between 0.25 and 4.0",
    "后端不支持该输出格式（可选 wav / flac / mp3）":
      "The backend does not support this output format (choose wav / flac / mp3)",
    "Breeze TTS 2 引擎拒绝了这次请求（详情见插件控制台日志）":
      "The Breeze TTS 2 engine rejected this request (see the plugin console log for details)",
    "Breeze TTS 2 引擎启动后退出（详情见插件控制台日志）":
      "The Breeze TTS 2 engine exited after starting (see the plugin console log for details)",
    "Breeze TTS 2 引擎未能在规定时间内就绪（可打开插件控制台查看启动日志）":
      "The Breeze TTS 2 engine did not come up in time (open the plugin console for the startup log)",
    "Breeze TTS 2 需要 Python 3.10+（请检查安装环境）":
      "Breeze TTS 2 needs Python 3.10+ (check the install environment)",
    "Breeze TTS 2 虚拟环境缺少 torch（请重新安装）":
      "The Breeze TTS 2 virtual environment has no torch (reinstall it)",
    "该音色缺少参考音频（请在控制台音色库里补上）":
      "This voice has no reference clip (add one in the console voice library)",
    "（请打开插件控制台查看日志）": " (open the plugin console for logs)",

    /* breeze_gen 角色预设（音色预设）：节点上方「角色」按钮 / 选择跳窗 / 设置里的角色行 */
    /* 提示词两档（渲染层 app-canvas.js 的 promptTierRow）：档位只影响 AI 写提示词的详略 */
    "提示词档位": "Prompt detail",
    "简洁（一句）": "Concise (one line)",
    "详细（四段）": "Detailed (four parts)",
    "一句话说完：性别年龄 + 音色 + 语速 + 情绪 + 场景（Breeze 官方推荐形态）":
      "One sentence with age and gender, timbre, pace, mood and use case (the Breeze-recommended shape)",
    "四段分行：声线类型 / 音色关键词 / 共鸣位置 / 参考质感（信息更密，文本更长）":
      "Four labelled parts: voice type / tone keywords / resonance / reference texture (denser and longer)",
    "角色": "Character",
    "角色（音色预设）": "Character (voice preset)",
    "角色 / 指令 / cfg_scale / 种子 / 输出格式 / 输出路径":
      "Character / instruction / cfg_scale / seed / format / output path",
    "角色：": "Character: ",
    "角色 ": "Character ",
    "第 {n} 组": "Set {n}",
    "{n} 组": "{n} sets",
    "选择角色…": "Choose character…",
    "选择角色": "Choose character",
    "选择角色（音色预设）": "Choose a character (voice preset)",
    "（点击更换角色）": " (click to change)",
    "（未选：走端子 / 音色库）": "(none: ports / voice library)",
    "挑一个角色，再挑它的第几组样本（音频 + 样本文字 + 指令）":
      "Pick a character, then one of its sample sets (audio + sample text + instruction)",
    "不用角色预设：回到端子 / 音色库模式（端口 1 / 2 重新参与）":
      "Drop the character preset and go back to ports / voice library (ports 1 / 2 apply again)",
    "已选角色：参考音频与样本文字都来自这一组，端口 1 / 2 不参与合成；下方指令留空就用这一组自带的指令":
      "Character selected: the reference audio and sample text come from this set and ports 1 / 2 are ignored; leave the instruction below empty to use the set's own instruction",
    "左边挑一个角色": "Pick a character on the left",
    "还没有角色预设。到插件控制台「角色预设」里新建：角色名 + 至少一组（音频样本 + 样本文字 + 指令）。":
      "No character presets yet. Create one in the plugin console under Character presets: a name plus at least one set (audio sample + sample text + instruction).",
    "（没有角色预设）": "(no character presets)",
    "这个角色还没有样本组（至少要一组：音频 + 样本文字）。":
      "This character has no sample sets yet (at least one is required: audio + sample text).",
    "⚠ 缺音频": "⚠ no audio",
    "（没有样本文字）": "(no sample text)",
    "指令：": "Instruction: ",
    "用这一组": "Use this set",
    "角色预设已删除（请重选）": "Character preset deleted (pick one again)",
    "角色预设已删除或不可用，请重选角色":
      "This character preset was deleted or is unavailable — pick a character again",
    "角色预设已删除或不可用（请在节点上方「角色」里重新选一个）":
      "Character preset deleted or unavailable (pick one again via the Character button on the node)",
    "这个角色还没有样本组：请到管理台给它加一组（音频 + 样本文字）":
      "This character has no sample set yet — add one in the console (audio + sample text)",
    "这个角色没有可用的样本组（请到管理台加一组：音频 + 样本文字）":
      "This character has no usable sample set (add one in the console: audio + sample text)",
    "角色这一组缺少音频：请到管理台补上参考音频":
      "This set has no audio — add a reference clip in the console",
    "角色这一组缺少音频（请到管理台补上参考音频）":
      "This set has no audio (add a reference clip in the console)",
    "角色这一组缺少样本文字：请到管理台补上（音频与文字必须成对）":
      "This set has no sample text — add it in the console (audio and text must come as a pair)",
    "参考音频端子（端口 2 的音频）": "Reference-audio port (audio from port 2)",
    /* 节点 head / body 与角色窗标题栏的「角色 + 组名」下拉（含参数端子的报错文案） */
    "组名": "Set",
    "无（走端子 / 音色库）": "None (ports / voice library)",
    "（角色已不可用）": "(character unavailable)",
    "（这个角色没有样本组）": "(this character has no sample set)",
    "（先选角色）": "(pick a character first)",
    "（还没有角色）": "(no characters yet)",
    "选这个节点用哪个角色的声音（不选 = 走端子 / 音色库）":
      "Which character voices this node (none = ports / voice library)",
    "选这个角色用哪一组样本（音频 + 样本文字 + 指令）":
      "Which sample set of this character to use (audio + sample text + instruction)",
    "直接选这个角色用哪一组样本（组名）：选完立刻写回节点并保存":
      "Pick this character's sample set right here: it is written back to the node immediately",
    "试听这一组的参考音（角色样本，不走后端、不重新合成）":
      "Preview this set's reference audio (the character sample itself; no backend, no re-synthesis)",
    "参数里的角色「": "The character in params \"",
    "」对上了多个同名角色：": "\" matched several characters with the same name: ",
    "；请改用角色 id 指定": "; use the character id instead",
    "」没匹配上": "\" did not match anything",
    "（现有：": " (available: ",
    "（现在还没有角色预设）": " (no character presets yet)",
    "对上了多个同名组：": " matched several sets with the same name: ",
    "；请改用组 id 指定": "; use the set id instead",
    "没匹配上": "did not match anything",
    "（这个角色还没有样本组）": "(this character has no sample set yet)",
    "参数给了组名「": "The params give set name \"",
    "」，但节点没有选角色：组名必须挂在角色下面（请同时给 breezePreset，或在节点上先选角色）":
      "\" but the node has no character: a set belongs to a character (pass breezePreset too, or pick a character on the node first)",
    "参数里的角色没匹配上（现在还没有角色预设）":
      "The character in params did not match anything (no character presets yet)",
    "参数里的组名「": "The set name in params \"",
    "」在角色「": "\" was not found in character \"",
    "」里": "\": ",
    "解析角色参数失败：": "Failed to resolve the character params: ",
    "音色（音色库）": "Voice (voice library)",
    "无法连接 Breeze TTS 2 后端（后端可能已退出，请重新执行本节点）":
      "Cannot reach the Breeze TTS 2 backend (it may have exited — run this node again)",
    "补装要件": "Install missing parts",
    "请先在控制台里选择安装目录": "Choose an install folder in the console first",
    "开始安装：需下载 torch / 引擎 / 权重（十几 GB）/ ffmpeg，请留意控制台进度…":
      "Starting the install: it downloads torch / the engine / weights (tens of GB) / ffmpeg — watch the console progress…",
    "安装完成": "Install finished",
    "Breeze TTS 2（实时流式 · 音色克隆 / 设计 / 导演）：参考片段音色库、OpenAI 兼容 TTS API；画布「Breeze 语音」节点。权重仅限研究与非商用。":
      "Breeze TTS 2 (streaming · voice clone / design / direction): reference-clip voice library, OpenAI-compatible TTS API; the canvas Breeze voice node. Weights are research / non-commercial only.",
    "提示词（Structured Caption）": "Prompt (Structured Caption)",
    "歌词（可选：不接则按纯器乐 [instrumental] 生成）":
      "Lyrics (optional: leave unwired for pure instrumental [instrumental])",
    "请连接提示词输入（端子 P）": "Connect a prompt input (port P)",
    "上游「{name}」还没有输出：先运行它（或整层运行）再生成":
      "Upstream “{name}” has no output yet — run it (or run the whole layer) first, then generate",
    "P/L 可能接反：P 像歌词而 L 像提示词，请检查端子":
      "P/L may be swapped: P looks like lyrics and L like a caption — check ports",
    "已有音视频生成任务进行中（全局仅 1 个，禁止并行）：":
      "Another audio/video job is running (global limit: 1): ",
    "已有音视频生成任务进行中，已中断本节点（全局仅 1 个，禁止并行）":
      "Another audio/video job is running; this node was aborted (global limit: 1)",
    "时长（秒，≤150）": "Duration (sec, ≤150)",
    "时长（秒，4–15）": "Duration (sec, 4–15)",
    "时长": "Duration",
    "种子": "Seed",
    "摇数": "Reroll",
    "每次执行种子 +1（默认开启）":
      "Increment seed by +1 on every run (on by default)",
    "每次执行种子 +1。默认关闭：语音固定种子，同一段文字每次输出同一段音频；打开后每次换一个念法":
      "Increment the seed by +1 on every run. Off by default: voice keeps a fixed seed, so the same text yields the same audio every time; when on, each run reads it slightly differently",
    "输出目录": "Output folder",
    "文件名（可选）": "Filename (optional)",
    "随机种子": "Randomize seed",
    "auto CPU offload（24G 推荐）": "auto CPU offload (recommended on 24G)",
    "提示词 · 歌词 · 节点内改时长/种子/输出路径":
      "Prompt · Lyrics · edit duration/seed/output on the node",
    "P=提示词 · L=歌词 · 点击「设置」改时长/种子/输出路径":
      "Prompt · Lyrics · edit duration/seed/output on the node",
    "音乐已生成：": "Music saved: ",
    "已取消音乐生成": "Music generation cancelled",
    /* ── YuE2 音乐生成（yue_gen · 本机 YuE2 后端 · 插件 yue2-local） ── */
    /* 节点名 / 菜单项 / 新建默认标题 */
    "YuE2": "YuE2",
    "YuE2 音乐节点": "YuE2 Music Node",
    "YuE2（歌词→整曲 · 可编辑谱面）": "YuE2 (lyrics → full song · editable score)",
    "YuE2（音乐生成 · 风格提示词 + 歌词 → 整曲 · 可编辑 ABC 谱面）":
      "YuE2 (music · style prompt + lyrics → full song · editable ABC score)",
    "音乐": "Music",
    /* yue_gen 端子：P=风格提示词 · L=歌词 · ABC=谱面（可选）· 控制 */
    "风格": "Style",
    "歌词": "Lyrics",
    "ABC": "ABC",
    "ABC 谱": "ABC score",
    "风格提示词（曲风 / 人声 / 乐器 / 情绪）":
      "Style prompt (genre / vocals / instruments / mood)",
    "歌词（可选：不接 / 留空则按纯器乐 [instrumental] 生成 · 含 [Verse]/[Chorus] 等结构标签）":
      "Lyrics (optional: leave it unwired or empty for pure instrumental [instrumental] · [Verse]/[Chorus] structure tags welcome)",
    "ABC 谱（可选：手工谱面，留空则由模型生成）":
      "ABC score (optional hand-written score; leave empty and the model writes it)",
    /* yue_gen 设置：思维链档位 / 抽卡 / 种子 / 输出路径 / offload */
    "思维链": "Chain of thought",
    "思维链档位": "Chain-of-thought tier",
    "思维链 / 抽卡 / 种子 / 输出路径 / offload":
      "CoT / rolls / seed / output path / offload",
    "full（完整思维链）": "full (full chain of thought)",
    "melody（旋律引导）": "melody (melody guidance)",
    "off（关思维链）": "off (no chain of thought)",
    "YuE2 的思维链（CoT）档位：full 质量最好、melody 更快、off 仅按提示词":
      "YuE2's chain-of-thought (CoT) tier: full has the best quality, melody is faster, off follows the prompt only",
    "思维链 ": "CoT ",
    "引导强度 cfgScale": "Guidance strength (cfgScale)",
    "引导强度 ": "Guidance ",
    "文本引导强度：0 = 用后端默认（官方建议试 1.2）；调高更贴提示词、可能更死板":
      "Text guidance strength: 0 = backend default (the official guide suggests trying 1.2); higher sticks closer to the prompt and can feel stiffer",
    /* yue_gen 节点体 / 执行链状态与报错（未装 / 未就绪 / 缺输入 / 生成中 / 取消 / 失败） */
    "调用 YuE2 本地后端生成音乐": "Generate music with the local YuE2 backend",
    "打开 YuE2 控制台日志": "Open the YuE2 console log",
    "YuE2 · 端子 P=风格提示词 · L=歌词 · ABC=谱面（可选）· 执行时自动启停后端":
      "YuE2 · ports: P=style prompt · L=lyrics · ABC=score (optional) · backend auto start/stop",
    "⚠ YuE2 插件未安装：请在「插件 · YuE2 本地音乐」中安装后使用本节点":
      "⚠ YuE2 plugin not installed: install it in Plugins · YuE2 Local Music before using this node",
    "待生成（端子 P=风格提示词 · L=歌词 · ABC=谱面可选）":
      "Waiting (ports: P=style prompt · L=lyrics · optional ABC score)",
    "请连接风格提示词输入（端子 P），或直接在节点上填写风格提示词":
      "Connect a style-prompt input (port P) or type the style prompt on the node",
    /* 歌词不再必填：未接 / 留空按纯器乐 [instrumental] 提交，旧的「请连接歌词输入」词条随拦截一并删除 */
    "YuE2 音乐插件未就绪": "YuE2 music plugin is not ready",
    "启动后端并生成…": "Starting backend and generating…",
    "生成中…": "Generating…",
    /* yue 缺依赖定向修复（main-yue.js 报错码 missing_dep:<name> / 控制台文案） */
    "缺依赖 ": "Missing dependency ",
    "（点「一键修复」或手动 pip install）": " (click “One-click repair” or run pip install manually)",
    "一键修复": "One-click repair",
    "已自动补装 ": "Auto-installed ",
    /* yue 注意力档位定向修复（main-yue.js 报错码 attention_backend_unsupported / 控制台文案） */
    "注意力档位 ": "Attention backend ",
    " 在本机实测跑不起来": " could not run on this machine (measured)",
    "：本版默认 cudnn，且不自动降级 —— 请显式改档后重试（环境变量 YUE2_ATTENTION_BACKEND=sdpa，":
      ": this build defaults to cudnn and never downgrades — change the tier explicitly and retry (YUE2_ATTENTION_BACKEND=sdpa, ",
    "或在安装目录 .attention-backend 里写单行 sdpa），或换一台支持 cuDNN 注意力的 NVIDIA 显卡；":
      "or write a single-line sdpa into .attention-backend in the install dir), or use an NVIDIA GPU with cuDNN attention; ",
    "不要重下模型、不要装 flash-attn":
      "do not re-download the models and do not install flash-attn",
    " 没生效（生成中途仍报 flash kernel 缺失）：多半是安装目录的 app\\windows_patch.py 没跟上":
      " did not take effect (a flash-kernel error still appears mid-generation): most likely app\\windows_patch.py in the install dir is out of sync",
    "（它与 app\\engine.py 必须同时存在，缺一半会被每轮 sync 覆盖）。点「一键修复」让 Agent 补齐，":
      " (it must coexist with app\\engine.py; with only one of them every sync round overwrites it). Click “One-click repair” to let the Agent restore it, ",
    " 后重启；不要重下模型、不要装 flash-attn":
      " and restart; do not re-download the models and do not install flash-attn",
    "注意力档位不可用": "Attention backend unavailable",
    "注意力档位：": "Attention backend: ",
    /* 插件报错总线：yue 注意力档位「实测跑不起来」那条「为什么按不动」指路文案（整句为键，见
       plugin-error-repair.js 的 NOT_REPAIRABLE.attention_backend_no_cudnn） */
    "本机注意力档位实测跑不起来（默认档 cudnn 跑不了，多半是显卡 / 驱动层面的能力问题）：让 Agent 再跑一遍也不会变好。请在环境变量 YUE2_ATTENTION_BACKEND 里指定别的档（如 sdpa），或在安装目录 .attention-backend 里写单行 sdpa 后重试 —— 本版默认 cudnn 且不自动降级。":
      "This machine's attention tier cannot run at all (the default tier cudnn fails — usually a GPU / driver capability issue): running the Agent again will not help. Point YUE2_ATTENTION_BACKEND at another tier (e.g. sdpa), or write a single-line sdpa into .attention-backend in the install dir and retry — this build defaults to cudnn and never downgrades.",
    /* yue_gen 连线规则报错（connectError：数据端口只吃文本来源 · 控制线固定端口 3） */
    "YuE2 音乐节点需要文本来源（风格提示词 / 歌词 / ABC 谱）":
      "YuE2 music node needs a text source (style prompt / lyrics / ABC score)",
    "YuE2 音乐节点控制输入端子为端口 3":
      "YuE2 music node control input is port 3",
    "已取消图像生成": "Image generation cancelled",
    "若仍要创建节点，edit 必须传 layout:false，且禁止 group。":
      "If you still create nodes, edit must pass layout:false and must not use group.",
    "禁止创建或收纳节点层（canvas_super）。":
      "Creating or packing node layers is forbidden (canvas_super).",
    "创建/收纳节点层需用户审批（canvas_super）。":
      "Creating or packing node layers requires user approval (canvas_super).",
    "无效的节点层：": "Invalid node layer: ",
    "超级": "Super",
    "超级权限 · 外部路径策略": "Super permission · outside-path policy",
    "已开启超级权限：Agent 可访问本机任意位置（用于辅助编程等高级任务）。首次请选择访问工作区以外路径时的策略：":
      "Super permission is on: the agent may access any path on this machine (for advanced coding tasks). Choose how to handle paths outside the workspace:",
    "「是否允许访问」：每次触及未授权的外部路径时弹窗确认（可拒绝 / 允许一次 / 始终允许该路径及子路径）。「直接访问」：不再询问。":
      "“Ask”: prompt each time an unauthorized outside path is touched (Deny / Once / Always for that path and children). “Direct”: no prompts.",
    "是否允许访问": "Ask before access",
    "直接访问": "Direct access",
    "已切换为画布权限（工作区沙箱）": "Switched to canvas permission (workspace sandbox)",
    "已开启超级权限（外部路径将询问）": "Super permission on (will ask for outside paths)",
    "已开启超级权限（外部路径直接访问）": "Super permission on (direct outside access)",
    "超级权限：可访问全主机": "Super permission: full host access",
    " · 外部路径询问": " · ask for outside paths",
    " · 外部路径直接访问": " · direct outside access",
    "（点击切回画布权限）": " (click to return to canvas permission)",
    "画布权限：工作区沙箱（点击开启超级权限）":
      "Canvas permission: workspace sandbox (click to enable super permission)",
    "允许访问外部路径？": "Allow outside path?",
    "超级权限节点请求访问工作区以外的路径。请选择是否允许该路径及其子路径。":
      "This super-permission node wants a path outside the workspace. Allow this path and its children?",
    "路径：": "Path: ",
    "工具：": "Tool: ",
    "说明：": "Detail: ",
    "「始终允许」写入本节点；「允许一次」仅本次运行有效；「拒绝」则阻止本次调用。":
      "“Always” is saved on this node; “Once” lasts for this run; “Deny” blocks this call.",
    "未能解析具体路径，请根据工具与说明判断是否放行。":
      "Could not parse a concrete path; decide from the tool name and details.",
    /* ===== 研究视图（知识图谱 + Markdown 笔记库）===== */
    "研究": "Research",
    /* 研究初始化（整画布投料台 / 文本项 / 队列进度 / 三层折叠） */
    "初始化研究": "Set up research",
    "这个课题还没有初始化": "This topic is not set up yet",
    "初始化是一整块资料库：上面写课题，左边放核心文件，右边放参考资料（都能直接贴 arXiv / DOI / 网页链接、写笔记或检索式）。点「开始处理」才会创建 research/ 目录并交给 agent 处理；以后加了新资料，这颗按钮变成「补充处理」，只处理新内容。":
      "Setup is one full-canvas library board: the topic on top, core files left, references right (both accept arXiv / DOI / web links, free notes and search queries). The research/ folder is only created — and handed to the agent — after you press “Start”; once new material arrives the button becomes “Supplement”, which only processes the new items.",
    "初始化": "Setup",
    "初始化中…": "Setting up…",
    "课题": "Topic",
    "课题名称": "Topic name",
    "这张画布在研究什么": "What this canvas is researching",
    "核心问题": "Core question",
    "一句话写清最想回答的那个问题（可以留空，以后再补）":
      "One sentence for the question you most want answered (optional, can be added later)",
    "这两项会写进 notes/00-课题.md，并带进初始化队列。":
      "Both are written into notes/00-课题.md and carried into the setup queue.",
    "参考资料": "References",
    "核心文件：至少一个；也可以不选文件，直接把正文写进下面的框。":
      "Core files: at least one — or skip files and write the body in the box below.",
    "参考资料：可以留空；PDF 会复用应用内内核转 md，doc / ppt / tex 交给 agent。":
      "References: may be empty; PDFs reuse the in-app PDF kernel for markdown, doc / ppt / tex go to the agent.",
    "（可选）直接写正文：会存成 research/core/初始内容.md":
      "(Optional) write the body directly — saved as research/core/初始内容.md",
    "已放：核心文件 ": "Placed: core files ",
    " 个 · 参考资料 ": " · references ",
    "暂不初始化": "Not now",
    "上一步": "Back",
    "开始处理": "Start",
    "三块同屏：课题、核心文件、参考资料。点「开始处理」才会创建 research/ 并交给 agent。":
      "All three on one screen: topic, core files, references. research/ is created and handed to the agent only when you press “Start”.",
    "旧条目只读；新条目接着排队（id 往后排，旧状态一项不动）":
      "Old items are read-only; new ones queue up behind them (ids continue, old states untouched).",
    "我在写的东西（tex / doc / ppt / 文本 / 链接）": "What I am writing (tex / doc / ppt / text / links)",
    "外部资料（PDF / arXiv / DOI / 笔记 / 检索式）": "External material (PDF / arXiv / DOI / notes / queries)",
    "还没有投料": "Nothing added yet",
    "还没有入队项": "Nothing queued yet",
    "文本 / 链接": "Text / link",
    "检索式": "Search query",
    "贴 arXiv / DOI / 网页链接，或直接写一段笔记（一行一条）":
      "Paste an arXiv / DOI / web link, or write a note (one per line)",
    "交给 agent 去检索，取前 5 篇作为参考资料自动入队":
      "Let the agent search it and queue the top 5 as references",
    "检索式：交给 agent 去检索": "Search query: the agent runs it",
    "文本项：链接 / DOI / arXiv / 笔记（一行一条）": "Text item: link / DOI / arXiv / note (one per line)",
    "投到核心文件": "to core files",
    "投到参考资料": "to references",
    "例如：diffusion model long-context efficiency": "e.g. diffusion model long-context efficiency",
    "例如：https://arxiv.org/abs/2106.12345（也可以直接写一段摘录）":
      "e.g. https://arxiv.org/abs/2106.12345 (or paste an excerpt)",
    "解析并添加": "Parse and add",
    "多行会先给你过一眼再添加": "Multi-line input is previewed first",
    "确认这 ": "Confirm these ",
    " 条（可改类型 / 可删）": " items (change type or remove)",
    "这条不要了": "Drop this one",
    "加入 ": "Add ",
    " 条": " items",
    "网页链接": "Web link",
    "文字笔记": "Text note",
    "条目标题": "Item title",
    "条目内容": "Item content",
    "备注 / 给 agent 的指示": "Note / instruction for the agent",
    "例如：重点看第 4 节；只要实证部分": "e.g. focus on section 4; empirical parts only",
    "编辑条目": "Edit item",
    "改标题 / 写一句给 agent 的交代": "Edit the title or leave a note for the agent",
    "收起编辑": "Close editor",
    "移到参考资料 →": "Move to references →",
    "← 移到核心文件": "← Move to core files",
    "在这一栏与另一栏之间移动（也可以直接拖过去）": "Move between the two columns (or just drag it over)",
    "主稿": "main draft",
    "已入队 · ": "Queued · ",
    "已入队 ": "Queued ",
    "由检索式命中": "from a query",
    "待抓取": "to fetch",
    "已转 md": "converted",
    "仅摘要（存疑）": "abstract only (doubt)",
    "重试此条": "Retry this",
    "剔除": "Drop",
    "把这一项改回待处理并让 agent 重跑": "Set this item back to pending and have the agent retry it",
    "这条不相关：从队列里去掉，并记进 literature/queries.jsonl":
      "Not relevant: remove it from the queue and log it to literature/queries.jsonl",
    "已经开始处理的条目不能剔除（只能重试）": "An item already being processed cannot be dropped (retry instead)",
    "拖动调整两栏宽度（比例会记住）": "Drag to resize the two columns (the ratio is remembered)",
    "核心 ": "Core ",
    " 条 · 参考 ": " · refs ",
    " ｜ ": "  |  ",
    "完成 ": "done ",
    "开始处理（": "Start (",
    " 条）": ")",
    "先写一个课题名（只要有课题名就能开始，资料以后再补）。":
      "Name the topic first (a topic is all you need to start; material can come later).",
    "这一轮没有新改动：先加文件 / 链接 / 笔记 / 检索式，或改课题与指示，再点「补充处理」。":
      "Nothing changed this round: add a file / link / note / query, or edit the topic or instruction, then press “Supplement”.",
    "补充处理": "Supplement",
    "补充处理（": "Supplement (",
    "创建 research/ 目录，把这一批资料交给 agent 处理":
      "Create the research/ folder and hand this batch to the agent",
    "只处理新条目，已有内容不重跑；术语页命中即复用，缺的老库项一并补齐":
      "Only new items are processed; existing content is never redone, term pages are reused when they already exist, and missing legacy pieces are filled in",
    "还没有新改动：加文件 / 链接 / 笔记 / 检索式，或改课题与指示":
      "No changes yet: add a file / link / note / query, or edit the topic or instruction",
    "关掉这块初始化画布，回研究视图（进度在顶栏照常看得到）":
      "Close this setup board and return to the research view (progress stays visible in the top bar)",
    "（已复制进 research/ 的文件会留着，重试可继续）":
      " (files already copied into research/ are kept; retrying continues)",
    "先贴点什么：链接 / DOI / arXiv 编号 / 一段文字 / 检索式。":
      "Paste something first: a link / DOI / arXiv id / text / query.",
    "没认出任何条目。": "No item recognised.",
    "预览里一条都不剩了。": "Nothing left in the preview.",
    "打开资料库，增量添加文件 / 链接 / 笔记 / 检索式":
      "Open the library to add files / links / notes / queries incrementally",
    "选择核心文件（tex / doc / ppt / md / txt…）": "Choose core files (tex / doc / ppt / md / txt…)",
    "选择参考资料（PDF / 文献 / 网页存档…）": "Choose references (PDF / papers / page archives…)",
    "拖入核心文件": "Drop core files here",
    "拖入参考资料": "Drop references here",
    "PDF / 文献 PDF / 网页存档 / bib": "PDF / paper PDFs / page archives / bib",
    "还没有文件": "No files yet",
    "标为主稿（课题正文以它为准）": "Mark as the main draft (the topic body follows it)",
    "从清单里移除（不会删原文件）": "Remove from the list (the original file is kept)",
    "选择文件…": "Choose files…",
    "至少一个（也可改成直接写正文）": "At least one (or write the body directly)",
    "可以为空": "May be empty",
    "收起这个窗口（内容不会丢，可再打开）": "Collapse this window (content is kept, reopen anytime)",
    "队列还没生成。": "The queue has not been created yet.",
    "全部处理完成：可以点顶部「转为图谱」看关系了":
      "All done — press “To graph” at the top to see the relations.",
    "agent 在专用会话里逐篇处理；这一页可以关掉，进度会自己刷新":
      "The agent works through items in a dedicated session; you can close this and the progress keeps refreshing.",
    "重试失败的 ": "Retry ",
    " 项": " failed",
    "待处理": "pending",
    "处理中": "running",
    "跳过": "skipped",
    "这张画布还没有工作目录：先在画布顶栏设置，再回来初始化。":
      "This canvas has no working folder yet: set it in the canvas top bar, then come back.",
    "核心文件必填：拖一个文件进来，或直接在下面写点正文。":
      "A core file is required: drop one in, or write some text below.",
    "复制失败：": "Copy failed: ",
    "初始内容": "Initial content",
    "队列已生成，但会话没起来：": "Queue created, but the session did not start: ",
    "研究初始化：逐项状态、失败重试": "Research setup: per-item status and retry",
    "添加资料": "Add material",
    /* 「＋ 添加内容」对话框（左栏「资料」页那颗按钮，以及左栏拖放文件时预填进来的同一个窗）：
       三段（文件 / 网址 / 给 agent 的指示）+ 底栏计数。行末「网页」「文字」是条目来源的短标签，
       与 RS_ADD_SOURCES 的短码一一对应。 */
    "添加内容": "Add content",
    "文件（拖进来，或点「选择文件…」；可多次追加）":
      "Files (drop them here, or click “Choose files…”; you can add more at any time)",
    "把文件拖到这里": "Drop files here",
    "链接 / DOI / arXiv / 检索式（一行一条，可一次贴多行）":
      "Links / DOI / arXiv / search queries (one per line — paste as many lines as you like)",
    "粘贴链接 / DOI / arXiv 编号 / 检索式，回车加入（Shift+回车换行）":
      "Paste a link / DOI / arXiv id / search query, Enter to add (Shift+Enter for a new line)",
    "给 agent 的指示（可为空）": "Instructions for the agent (optional)",
    "例如：只收实证部分；重点看第 4 节；几篇结论冲突的地方列个表":
      "e.g. keep only the empirical parts; focus on section 4; list where the papers disagree",
    "已添加 {n} 项": "Added {n} item(s)",
    "确认执行（{n} 项）": "Confirm & run ({n})",
    "选择要添加的文件": "Choose files to add",
    "这几行都在列表里了": "Those lines are already in the list",
    "网页": "Web page",
    "文字": "Text",
    /* 初始化已处理标记（投料台队列行 + 研究视图笔记 / 文献行 + 顶栏完成 chip + 只读清单）：
       处理完的东西要在主视图里看得见，所以这几条是同一组文案。 */
    "✓ 已处理": "✓ Done",
    "初始化完成": "Setup complete",
    " 篇已处理": " processed",
    "查看已处理内容": "View processed items",
    "初始化已完成：查看已处理内容（只读清单）":
      "Setup complete: view processed items (read-only list)",
    "初始化已处理：这篇内容已转成笔记与引用":
      "Processed during setup: already turned into notes and citations",
    "初始化已完成，关掉资料库也能看到":
      "Setup is complete — this stays visible after the library is closed",
    "处理完成时间": "Processed at",
    "月": "/",
    "日 ": " ",
    "已处理内容": "Processed items",
    "只读清单：初始化已处理 ": "Read-only list: ",
    " 篇。正文在各笔记与文献里，这里只看结果。":
      " processed item(s). The text lives in the notes and the literature; this list only shows the results.",
    "还没有已处理的内容。": "Nothing has been processed yet.",
    "关掉资料库，回研究视图并定位到第一篇已处理的笔记":
      "Close the library, go back to the research view and jump to the first processed note",

    "折叠（参考资料）": "Folds (references)",
    " 段 · ": " paragraphs · ",
    "折叠": "Fold",
    "打开这篇的折叠视图（1 全文 / 2 关键原句 / 3 主题）":
      "Open this item's fold view (1 full text / 2 key sentences / 3 themes)",
    "这篇还没有折叠：让 agent 按技能生成 literature/folds/":
      "This item has no folds yet: have the agent generate literature/folds/",
    "关键原句": "Key sentences",
    "主题": "Themes",
    /* 节级三档（与三层折叠并存：一个全篇档 + 每节可单独钉住） */
    "一句话": "One sentence",
    "一段话": "One paragraph",
    "原文": "Original",
    "跟随全篇": "Follow the article",
    "每节右上角可单独钉住": "Pin any section from its own menu",
    "缺这一档，显示原文": "This level is missing; showing the original",
    "节级三档": "Section levels",
    /* 术语页（初始化后自动归纳第一层，再靠「引申」长下一层） */
    "术语页": "Term pages",
    "引申": "Derive",
    "让 Agent 再找一轮候选": "Ask the agent for another round of candidates",
    "生成这一层": "Generate this layer",
    "上一批还在等落盘": "The previous batch is still being written",
    /* 资料库入口（原「投料台」入口与补跑） */
    "打开资料库": "Open the library",
    "资料库：再投一批料 / 看处理队列 / 有新改动时点「补充处理」":
      "Library: add more material / watch the queue / press “Supplement” when something changed",
    "补跑一层": "Backfill one layer",
    /* 资料库（原「投料台」）的提示语：改名后与「补充处理」这条新流程一起补上英文 */
    "已加进资料库：点底栏的处理按钮后会把 @":
      "Added to the library: the bottom action will ingest the full text of @",
    " 的全文入库": " into the library",
    "已交给资料库：": "Handed to the library: ",
    "交给资料库失败：": "Failed to hand it to the library: ",
    "资料库正在复制文件 / 转 PDF / 拉起会话，跑完会自己进索引页。可以先去别的视图，回来进度还在。":
      "The library is copying files / converting PDFs / starting the session, and will move on to the index page when done. You can switch views meanwhile — progress is kept.",
    "已追加 ": "Added ",
    "，另有 ": ", plus ",
    " 项失败重排": " failed item(s) requeued",
    "：待处理 ": ": ",
    " 项，只跑这些，已处理的旧内容不重跑":
      " pending item(s) to run — processed content is not redone",
    "：没有待处理的项": ": nothing pending",
    "全文层：作者原文，可编辑（源码）": "Full-text layer: the author's own words, editable (source)",
    "只读投影：从全文折出来的第 ": "Read-only projection folded from the full text, layer ",
    "第 ": "Layer ",
    " 层是只读的（折叠出来的投影）：要改内容，切回「1 全文」层编辑。":
      " is read-only (a projection): to edit, switch back to “1 Full text”.",
    "初始化模块没加载：请重启应用": "The setup module did not load: please restart the app",
    /* 研究视图 / 对话 / 折叠视图里剩下的零散文案（含拼接片段） */
    "选择文件失败：": "File selection failed: ",
    "（已复制进 research/ 的文件会留着，重试可继续）":
      " (files already copied into research/ are kept; retry continues from there)",
    "没拿到文件路径（试试「选择文件…」）": "No file path received (try “Choose file…”)",
    "已收起": "Collapsed",
    "重新打开这个窗口": "Reopen this window",
    "tex / doc / ppt / md / txt": "tex / doc / ppt / md / txt",
    "研究初始化": "Research setup",
    "初始化中…": "Setting up…",
    "会话能力尚未就绪": "Session capability is not ready yet",
    "这条初始化会话已经关掉了：请到会话视图里让它继续":
      "This setup session is closed: resume it from the session view",
    "更新文献库": "Update the library",
    "研究内容绑定当前画布与该画布的工作目录":
      "Research content is bound to the current canvas and its workspace folder",
    "已验证 ": "Verified ",
    "初始化 ": "Setup ",
    " 个节点 / ": " nodes / ",
    " 条关系": " relations",
    "论断": "Claim",
    "提问": "Ask",
    "未选择笔记": "No note selected",
    "写回 md 的 note 块（图谱生成 annotates 边）":
      "Write back as a note block in the md (the graph turns it into an annotates edge)",
    "写回 md 的 claim 块（带来源，进图谱可标验证态）":
      "Write back as a claim block in the md (with sources; the graph can mark it verified)",
    "在正文光标处插入 Pandoc 式引用 [@key]": "Insert a Pandoc-style citation [@key] at the cursor",
    "PDF 全文入库": "Add the full PDF text to the library",
    "笔记里还没有可成图的内容（写 [[链接]] 或 claim 块）":
      "Nothing to turn into a graph yet (add [[links]] or claim blocks)",
    "你在协助用户研究一个课题。下面是笔记《":
      "You are helping the user research a topic. Below is a passage selected from the note “",
    "》里被框选的一段内容：\n\n": "”:\n\n",
    " 层": " layer",
    "要求：① 直接回答，不要客套；② 如果答案指向本文其他地方，用 [[笔记标题]] 指出；③ 如果属于外部依据，给出可核验的出处（作者 年份 标题 / DOI / URL），不确定就明说「不确定」；④ 公式用 $…$ 或 $$…$$ 写，不要用图片。":
      "Rules: (1) answer directly, no pleasantries; (2) if the answer lies elsewhere in this note, point to it with [[note title]]; (3) if it rests on external evidence, give a checkable source (author year title / DOI / URL) and say “not sure” when you are not; (4) write formulas as $…$ or $$…$$, never as images.",
    "研究目录：research": "Research folder: research",
    "笔记": "Notes",
    "文献": "Literature",
    "资料": "References",
    "图谱": "Graph",
    "时间线": "Timeline",
    "力导向": "Force",
    "分层": "Layered",
    "径向": "Radial",
    "适应": "Fit",
    "复位": "Reset",
    "聚焦邻域": "Focus",
    "图谱布局（只影响视图，不改数据）": "Graph layout (view only, data untouched)",
    "按日期排出内容的时间线（无日期的排在最后）": "Lay content out as a timeline by date (undated items last)",
    "把当前所有节点装进可视区（滚轮缩放、空白处拖动平移）":
      "Fit every node into the viewport (wheel to zoom, drag empty space to pan)",
    "清空搜索、筛选、聚焦与路径高亮，回到全图力导向布局":
      "Clear search, filters, focus and path highlight; return to the full force layout",
    "选中节点后按 N 跳邻域收窄视野；再点一次退出聚焦":
      "With a node selected, narrow the view to its N-hop neighborhood; click again to exit focus",
    "搜索节点…（标题 / 正文 / 引用键）": "Search nodes… (title / body / cite key)",
    "只看该验证态下的论断（可多选）": "Show only claims in these verification states (multi-select)",
    "已验证": "Verified",
    "存疑": "Disputed",
    "未验证": "Unverified",
    /* 图谱右栏（点中节点后的详情） */
    "验证态": "Verification",
    "引用键": "Cite key",
    "网址": "URL",
    "日期": "Date",
    "方向": "Angle",
    "父": "Parent",
    "悬空：目标不在库里": "Dangling: the target is not in the library",
    "缺口：父笔记不在库里": "Gap: the parent note is not in the library",
    "这个节点没有可展开的正文（只有标题）。":
      "This node has no body to expand (title only).",
    "这个节点还没有任何关系。": "This node has no relations yet.",
    " 条关系没列出": " more relations not listed",
    "打开正文": "Open article",
    "打开文献": "Open paper",
    /* 载入反馈：文献原文很长时阅读区先盖一层淡纱 + 转圈（app-research.js 的 rsBusyShow） */
    "正在载入…": "Loading…",
    "正在载入原文…": "Loading the full text…",
    "正在读取文献目录…": "Reading the literature folder…",
    "回到笔记视图并定位到这一段（": "Back to the note view, scrolled to this passage (",
    "有全文就直接打开；没有则让 agent 获取这一篇":
      "Opens the full text if it is already downloaded; otherwise lets the agent fetch it",
    /* 获取文献：默认不联网（很贵），只有用户点这里才派 agent 去检索 / 下载 / 转 md / 入库 */
    "获取文献": "Get paper",
    "本地还没有全文：让 agent 联网检索并下载这一篇":
      "No full text locally yet: let the agent search the web and download it",
    "本地还没有全文：点它获取这一篇": "No full text locally yet: click to fetch it",
    "正在获取文献：": "Fetching paper: ",
    "已获取文献：": "Fetched paper: ",
    "已交给 agent 获取：": "Handed to the agent: ",
    "这一篇": "this paper",
    "不再提醒（我已知会联网检索并花 token）":
      "Don't ask again (I understand this searches the web and spends tokens)",
    "将让 agent 联网检索并下载这一篇的全文，再转成 Markdown 入库 —— 会花时间，也会消耗不少 token：":
      "The agent will search the web for this paper, download the full text and convert it to Markdown. That takes time and a fair number of tokens:",
    "【获取文献】只取这一篇，不要顺带检索或下载别的文献。":
      "[Get paper] Only this one — do not search for or download other papers.",
    "文献：": "Paper: ",
    "链接：": "Link: ",
    "全文写到 {path}（或 {path2}），文献库条目的 citeKey 用 @{key}。":
      "Write the full text to {path} (or {path2}); the library citeKey is @{key}.",
    "步骤：① 按 DOI / arXiv / 题名检索并确认是同一篇（认不出就用题名加作者再试一次）；② 抓取全文并转成 Markdown（PDF 走应用内内核，抓不到全文就退摘要并说明）；③ 用 `research-lit.mjs lib <research> add` 写进 `literature/library.json`；④ 需要时补 `literature/folds/<key>.md`；⑤ 回一句回执：拿到了什么、落在哪个路径，没拿到就写清卡在哪。":
      "Steps: (1) look it up by DOI / arXiv / title and confirm it is the same paper (retry with title + author if unsure); (2) fetch the full text and convert it to Markdown (PDF goes through the in-app kernel; fall back to the abstract and say so); (3) register it with `research-lit.mjs lib <research> add` into `literature/library.json`; (4) add `literature/folds/<key>.md` if needed; (5) reply with a receipt: what you got and where it landed, or where it got stuck.",
    "这一行引用的是 @": "This line cites @",
    "：本地有全文就打开，没有就让 agent 获取":
      ": opens the full text if present, otherwise lets the agent fetch it",
    "这一段是文献引用：本地有全文就打开，没有就让 agent 获取":
      "This line is a citation: opens the full text if present, otherwise lets the agent fetch it",
    "这篇在文献库里，但本地没有全文：让 agent 按 DOI / 网址获取这一篇":
      "This paper is in the library but has no local full text: let the agent fetch it by DOI / URL",
    "文献库里没有这一条：让 agent 检索这一篇并入库":
      "This entry is not in the library: let the agent search for it and ingest it",
    "转为图谱": "Open graph",
    "解析全部笔记，重建知识图谱（之后保存时增量更新）":
      "Parse all notes and rebuild the knowledge graph (later saves update it incrementally)",
    "解析全部笔记，重建知识图谱": "Parse all notes and rebuild the knowledge graph",
    "一句话写清最想回答的问题（可以留空）": "State the question you most want answered (optional)",
    "重新读取 research/ 目录（外部编辑器改过文件时用）":
      "Re-read the research/ folder (use after editing files in an external editor)",
    "撤销上一次写入（agent 与手工写入都记在 changes.jsonl）":
      "Undo the last write (agent and manual writes are both logged in changes.jsonl)",
    "创建原文": "Create source note",
    /* 原件（只读）：core/ 与 literature/sources/ 里的非 md 文件，只做打开入口 */
    "原件": "Source file",
    "原件只读，不随编辑改动": "Source files are read-only and never change with edits",
    "打开原件（只读，不随编辑改动）：": "Open the source file (read-only, it never changes with edits): ",
    "（core/ 与 literature/sources/ 里还没有原件）":
      "(No source files yet in core/ or literature/sources/)",
    "打开失败（没有系统打开通道）：": "Could not open (no system open channel): ",
    "这一版被改过（同组有多版都动过）":
      "This version was edited, and so were other versions in this group",
    "按改动最大的那一版重新生成其它版本（会调用模型、消耗 Token，逐条串行跑）":
      "Regenerate the other versions from the most-edited one (calls the model and spends tokens; one by one)",
    "」（改动量最大的那一版）重新生成 ": "\" (the most-edited version) to regenerate ",
    "这一步会调用模型、消耗 Token，且逐条串行跑；同组其它也被改过的版本会一起按它重写。建议在阶段性修改完成后再同步，别每改一句就同步一次。继续吗？":
      "This calls the model and spends tokens, one version after another. Other edited versions in the same group are rewritten from it too. Best to sync after a round of edits rather than after every sentence. Continue?",
    "组里没有别的版本可重写": "No other version in this group to rewrite",
    /* 双链浮空卡（点 `[[…]]` 先弹卡，不直接进页面） */
    "这一页": "This page",
    "新建一条笔记": "New note from this link",
    "让模型先给几个角度的候选，勾选后写成一篇笔记（会调用模型、消耗 Token）":
      "Let the model propose a few angles first; the picked one becomes a note (calls the model, spends tokens)",
    "这一条链接还没有对应内容（点下面那颗钮补一条）":
      "Nothing answers this link yet (use the button below to create it)",
    "这一版被改过（改动集中在这里）":
      "This version was edited (the change lives here)",
    "还原": "Revert",
    "在 notes/ 下新建一篇 Markdown 原文": "Create a new Markdown source note under notes/",
    "新建笔记": "New note",
    "在 notes/ 下新建一篇 Markdown 笔记": "Create a new Markdown note under notes/",
    "新笔记标题": "New note title",
    "未命名笔记": "Untitled note",
    "未命名课题": "Untitled topic",
    "编辑笔记": "Edit note",
    "未保存…": "Unsaved…",
    "在所见即所得与 Markdown 源码之间切换": "Switch between rich text and Markdown source",
    "插入二级标题": "Insert heading",
    "插入公式块": "Insert formula block",
    "插入引用": "Insert citation",
    "插入 Pele 图（flowchart / sequence / mindmap）": "Insert a Pele diagram (flowchart / sequence / mindmap)",
    "流程图": "Flowchart",
    "在光标处插入流程图（mermaid flowchart 代码块，正文里直接渲染成图）":
      "Insert a flowchart at the caret (a mermaid flowchart block, rendered inline as a diagram)",
    "已插入流程图：左边改源码，右边实时预览，点「完成」回到阅读态":
      "Flowchart inserted: edit the source on the left with live preview on the right; hit Done to return to reading view",
    "编辑 Markdown 源码：左边源码、右边实时预览":
      "Edit the Markdown source: source on the left, live preview on the right",
    "收起源码，回到渲染后的阅读态": "Fold the source away and return to the rendered reading view",
    "正文就地编辑": "Edit in place",
    "正文就地编辑：直接改 Markdown，Esc 退出":
      "Editing in place: type straight into the Markdown; press Esc to leave",
    "源码态": "Source",
    "切到源码态（左边源码、右边实时预览）":
      "Switch to source mode (source on the left, live preview on the right)",
    "退出就地编辑（Esc），按阅读态重新渲染":
      "Leave in-place editing (Esc) and re-render as the reading view",
    "未保存（已取消写入）": "Unsaved (write cancelled)",
    "批注栏": "Notes",
    "给选中的这段正文加一条局部批注（只存进 research.json，不改 md 正文）":
      "Attach a local annotation to the selection (stored in research.json only; the md body is not modified)",
    "先在正文里拖选一段，再点这里加局部批注":
      "Select a passage first, then click here to add a local annotation",
    "不绑选段，给整篇写一条批注（列在批注栏顶部；不改 md 正文）":
      "Add a whole-document annotation without a selection (listed on top of the notes pane; the md body is not modified)",
    "拖选正文可加局部批注": "Select a passage to add a local annotation",
    "先在正文里拖选一段": "Select a passage first",
    "写一条批注…（只存进 research.json，不改 md 正文）":
      "Write an annotation… (stored in research.json only; the md body is not modified)",
    "写入批注": "Add annotation",
    "改批注": "Edit annotation",
    "删除这条批注": "Delete this annotation",
    "批注已删除": "Annotation deleted",
    "已写入全文批注": "Annotation added to the whole document",
    "已写入局部批注": "Local annotation added",
    "还没有批注：拖选正文加「局部批注」，或点「全文批注」":
      "No annotations yet: select a passage to add a local one, or click “全文批注”",
    "锚点文字已变更，这条批注已失效": "The anchored text has changed; this annotation no longer matches",
    "锚点文字已变更，批注可能失效": "The anchored text has changed; this annotation may no longer match",
    "未能在正文中找到这条批注的片段": "Could not find this annotation's passage in the text",
    "点这里在正文里定位这一段": "Click to locate this passage in the text",
    "点击修改这条批注": "Click to edit this annotation",
    "关闭便笺（Esc）": "Close the note (Esc)",
    "展开批注栏": "Show the notes pane",
    "收起批注栏": "Hide the notes pane",
    "这篇笔记当前不可编辑": "This note is read-only right now",
    "编辑源码": "Edit source",
    "看渲染": "Show rendered",
    "问模型：这条式子怎么来的": "Ask the model where this formula comes from",
    "公式已更新": "Formula updated",
    "这里改不了原文（只读）": "The note cannot be edited here (read-only)",
    "展开左侧文件栏": "Show the file sidebar",
    "收起左侧文件栏": "Hide the file sidebar",
    "图谱渲染模块没加载（app-research-graph.js）":
      "The graph renderer did not load (app-research-graph.js)",
    "图谱容器挂载失败": "Mounting the graph view failed",
    "图谱打开失败：": "Could not open the graph: ",
    "文献库": "Library",
    "文献库条目数": "Number of library entries",
    "打开文献库：导入 BibTeX / 按 DOI 添加 / 检索 / PDF 入库 / 插入引用 / 折叠":
      "Open the library: import BibTeX / add by DOI / search / add PDF / insert citation / fold",
    "把选区写成论断（claim）": "Turn the selection into a claim",
    "把这段提升成 claim 块，进入图谱并可标验证态":
      "Promote this passage into a claim block; it enters the graph with a verification state",
    "对选区加批注（写回 md 的 note 块）": "Annotate the selection (writes a note block back into the md)",
    "把这段写成 note 块（写回 md）": "Write this passage as a note block (back into the md)",
    "把选区写成待解决问题": "Turn the selection into an open question",
    "批注": "Annotate",
    /* ── 会话局部批注的左侧边栏（renderer/app-annotate.js）── */
    "写你的批注 / 质疑 / 想展开的点…（写完自动随下一条消息发出）":
      "Write your annotation / doubt / point to expand… (sent with your next message automatically)",
    "随本条消息发出": "Goes out with this message",
    "已随消息发出": "Sent with a message",
    "待填写": "Empty",
    "展开批注边栏": "Expand the annotation sidebar",
    "收起批注边栏": "Collapse the annotation sidebar",
    " 条批注：点一下展开边栏": " annotations: click to expand the sidebar",
    "问 AI": "Ask AI",
    "改成论断": "Make claim",
    "就这段提问": "Ask about this",
    "框选询问": "Ask about selection",
    "就这段内容就地提问，结果可一键落图": "Ask about this passage in place; drop the answer into the graph in one click",
    "想问什么？例如：这个式子的前提是什么 / 这句话有反例吗 / 出自哪篇文献":
      "What do you want to ask? e.g. what does this formula assume / is there a counterexample / which paper is this from",
    "提问依据：": "Grounded in: ",
    "复制回答全文": "Copy full answer",
    "选本地 PDF，抽取全文到 literature/pdf/（复用应用内 PDF 解析内核）":
      "Pick a local PDF and extract its text into literature/pdf/ (reuses the in-app PDF parser)",
    "解析 PDF 中…（大文件需要一会儿）": "Parsing PDF… (large files take a while)",
    "PDF 入库": "Add PDF",
    "PDF 入库失败：": "PDF import failed: ",
    "没有解析到文本层（可能是扫描件，需要 OCR）":
      "No text layer found (likely a scan; OCR required)",
    "检索文献": "Search literature",
    "检索中…": "Searching…",
    "查询中…": "Querying…",
    "检索并加入": "Search and add",
    "检索失败：": "Search failed: ",
    "没有结果": "No results",
    "没有结果（换个源或换关键词）": "No results (try another source or keywords)",
    "导入文献（": "Import literature (",
    "导入 BibTeX": "Import BibTeX",
    "粘贴 BibTeX": "Paste BibTeX",
    "从 .bib 文件导入": "Import from a .bib file",
    "按 DOI 添加": "Add by DOI",
    "请输入 DOI": "Enter a DOI",
    "加入": "Add",
    "移除文献": "Remove",
    "从文献库移除（不删 PDF 全文）": "Remove from the library (keeps the PDF full text)",
    "已加入文献库：": "Added to library: ",
    "已入库：": "Imported: ",
    "文献库是空的。导入 BibTeX 或按 DOI / 标题检索后加入。":
      "The library is empty. Import BibTeX, or search by DOI / title and add results.",
    "还没有可成图的内容（写 [[链接]] 或 claim 块）":
      "Nothing graphable yet (add [[links]] or claim blocks)",
    "左侧选一篇笔记，或新建一篇": "Pick a note on the left, or create one",
    "点击查看原图": "Click to view the original",
    "缺图：": "Missing image: ",
    "先打开一篇笔记": "Open a note first",
    "先点一个节点再聚焦": "Select a node before focusing",
    "没有可撤销的改动": "Nothing to undo",
    "已撤销：": "Undone: ",
    "研究内容要落在画布工作目录下的 research/ 目录里。请先在画布顶栏设置工作目录，再回到这里。":
      "Research lives in the research/ folder inside the canvas working folder. Set the working folder in the canvas top bar first, then come back.",
    "去设置工作目录": "Set working folder",
    "请先在画布顶栏设置工作目录": "Set the canvas working folder first",
    "未设置工作目录": "No working folder",
    "会话 · 与当前画布共用上下文": "Session · shares context with this canvas",
    "还没有对话。可以让 agent 解释这一段、找反例、把论断拆成子问题。":
      "No conversation yet. Ask the agent to explain this passage, hunt for counterexamples, or split a claim into sub-questions.",
    "对 agent 说：帮我核实这条论断 / 把这段文献入库 / 补三条反例…":
      "Tell the agent: verify this claim / add this paper / give me three counterexamples…",
    "这里发的消息进入该画布绑定的会话（与「会话」视图同一条），回答会同步到那边":
      "Messages here go to the session bound to this canvas (same one as the Chat view); answers sync back there",
    "还没有绑定会话，发送即新建": "No session bound yet; sending creates one",
    "没有可用的文本模型（设置 · 模型服务）": "No text model available (Settings · Model services)",
    "没有可用的文本模型（设置 · 默认模型）": "No text model available (Settings · Default model)",
    "该服务商没有可用模型": "This provider has no available model",
    "会话不可用": "Session unavailable",
    "会话发送入口不可用": "Session send entry unavailable",
    "调用失败：": "Call failed: ",
    "已刷新": "Refreshed",
    "图谱已更新：": "Graph updated: ",
    "已插入并写入图谱": "Inserted and written into the graph",
    "已写入 ": "Written ",
    "已新建 ": "Created ",
    "用系统浏览器打开": "Open in system browser",
    "插入为批注": "Insert as annotation",
    "插入为论断": "Insert as claim",
    "待解决问题": "Open question",
    "写你的批注": "Write your annotation",
    "写一句可验证的陈述": "Write one falsifiable statement",
    "问题描述": "Question",
    "标题 / 关键词 / 作者": "Title / keywords / authors",
    "没有解析到条目": "No entries parsed",
    "关系 ": "Links ",
    "论断 已验证 ": "Claims verified ",
    "存疑 ": "Disputed ",
    "未验证 ": "Unverified ",
    "悬空链接 ": "Broken links ",
    "路径 ": "Path ",
    "笔记 ": "Notes ",
    /* ===== 通用短词（多处界面共用）===== */
    "返回": "Back",
    "探索": "Explore",
    "已保存": "Saved",
    "存档": "Archives",
    "新建": "New",
    "计划": "Plan",
    "取消": "Cancel",
    "输入": "Input",
    "提交": "Submit",
    "选择": "Select",
    "画布": "Canvas",
    "保存中…": "Saving…",
    "未保存": "Unsaved",
    "思考中": "Thinking",
    "就绪": "Ready",
    "中心": "Hub",
    /* 音频波形预览器（renderer/app-audioview.js）：方角播放条 + 点波形试听 */
    "暂停": "Pause",
    "播放 / 暂停": "Play / Pause",
    "音频预览": "Audio preview",
    "总时长": "Total duration",
    "正在读取波形…": "Reading waveform…",
    /* 惰性取波形（展开态不立刻解码）：波形要等用户表示「我现在要听」或空闲时才读 */
    "点播放或点波形后读取波形":
      "The waveform is read once you press play or click the waveform",
    "点波形试听": "Click the waveform to preview",
    "点击或拖动波形任意位置，从该处试听":
      "Click or drag anywhere on the waveform to play from there",
    "文件较大，未生成波形（仍可点击或拖动进度试听）":
      "File is large, so no waveform was generated (you can still click or drag to preview)",
    "无法解析该音频的波形（仍可点击或拖动进度试听）":
      "Could not decode this audio's waveform (you can still click or drag to preview)",
    "无法播放该音频（本机播放器不支持该格式）":
      "Cannot play this audio (the local player does not support this format)",
    /* 波形播放器的音量调节（按钮 + 滑杆浮层） */
    "音量": "Volume",
    "已静音": "Muted",
    "拖动调节音量，双击恢复 100%": "Drag to adjust volume; double-click to restore 100%",
    "点击选择": "Click to select",
    /* 音频节点现场录制（renderer/app-recaudio.js）：录音面板 / 两个出口 /
       真 mp3 编码与落盘（record_{yyyymmddhhmmss}.mp3 → 工作目录 recordings/）*/
    "录制": "Record",
    "录制中": "Recording",
    "录制中…": "Recording…",
    "录制音频": "Record audio",
    "正在录音…": "Recording…",
    "正在取消…": "Cancelling…",
    "正在生成 mp3…": "Generating mp3…",
    "停止并保存": "Stop and save",
    "取消这次录制？": "Cancel this recording?",
    "继续录制": "Keep recording",
    "丢弃并取消": "Discard and cancel",
    "已经录到的内容会被丢弃，不会写盘。":
      "What has already been recorded will be discarded and not written to disk.",
    "已取消这次录制（未写盘）": "Recording cancelled (nothing was written)",
    "录制中只占内存，停止后才会写盘：":
      "While recording, data stays in memory — it is written to disk only after you stop: ",
    "用系统默认麦克风采集；Esc 等同「取消」（会再问一次）":
      "Captured from the system default microphone; Esc equals Cancel (it asks once more)",
    "按住标题栏拖动面板": "Drag the title bar to move this panel",
    "用麦克风现场录一段：录完落成 record_yyyymmddhhmmss.mp3 并绑定本节点":
      "Record from the microphone: the take becomes record_yyyymmddhhmmss.mp3 and is bound to this node",
    "这一次录制还没结束": "This recording has not finished yet",
    "已经有一次录制在进行中": "A recording is already in progress",
    "录制前请先在顶栏设置工作目录：录好的文件会落在那里的 recordings/ 目录":
      "Set a workspace in the top bar first: the take lands in its recordings/ folder",
    "工作目录就是应用目录：请先在顶栏换一个自己的工作目录再录制":
      "The workspace is the app folder itself — pick your own workspace in the top bar before recording",
    "本机不支持录音采集": "This machine cannot capture audio",
    "录音启动失败": "Could not start recording",
    "麦克风被拒绝：检查系统输入设备与权限":
      "Microphone denied — check the system input device and permission",
    "本机没有可用的麦克风输入设备": "No microphone input device is available",
    "麦克风被其它程序占用（关掉占用它的程序再试）":
      "The microphone is in use by another program (close it and try again)",
    "录音数据没能编码成 mp3：这次录制未保存":
      "The recording could not be encoded to mp3: this take was not saved",
    "mp3 编码器未就绪（renderer/vendor/lame.min.js 没挂上）：这次录制未保存":
      "The mp3 encoder is unavailable (renderer/vendor/lame.min.js not loaded): this take was not saved",
    "mp3 编码器未就绪（renderer/vendor/lame.min.js 没挂上），暂不能录制":
      "The mp3 encoder is unavailable (renderer/vendor/lame.min.js not loaded), so recording is off for now",
    "录音写盘失败：": "Could not write the recording to disk: ",
    "录音处理失败：": "Recording failed: ",
    "已录成音频并绑定到该节点：": "Recorded and bound to this node: ",
    "已处理": "Done",
    "候选": "Option",
    " 个文件": " file(s)",
    "跳过 ": "Skipped ",
    " 项（": " item(s) (",
    "失败 ": "Failed ",
    "有 ": "There ",
    "时间": "Time",
    "工作区": "Workspace",
    "修改": "Modify",
    "新增": "Add",
    "连线": "Wire",
    "标注": "Mark",
    "分组": "Group",
    "节点": "Node",
    "创建": "Create",
    "创建失败：": "Create failed: ",
    "恢复": "Restore",
    "任务进度": "Progress",
    "计划已生成": "Plan generated",
    "重新编译": "Recompile",
    "新画布": "new canvas",
    "技能不存在": "Skill not found",
    /* ===== 数据库节点层（事实收纳 → 副本 → mtnode_db） ===== */
    "数据库": "Database",
    "数据库副本": "Database replica",
    "数据库（事实收纳 · 编译副本供智能节点查询）":
      "Database (fact storage · compile replica for agent queries)",
    "网络节点": "Network Node",
    "执行节点": "Execute Node",
    "节点层/开发节点": "Node layer / Dev Nodes",
    /* ===== 开发节点（功能块 · 项目架构 · 绑定开发会话） ===== */
    "开发": "Dev",
    "开发节点": "Dev node",
    "开发节点（项目架构 · 功能块）":
      "Dev Nodes (project architecture · module blocks)",
    "功能块": "Module block",
    "功能块（模块 · 可细化 · 绑定开发会话）":
      "Module Block (refinable · bound dev session)",
    "文件（细化产物 · 指向源码文件）": "File (refinement · maps to source file)",
    "类": "Class",
    "类（类图元素）": "Class (class-diagram element)",
    "接口": "Interface",
    "接口（类图元素）": "Interface (class-diagram element)",
    "枚举": "Enum",
    "枚举（类图元素）": "Enum (class-diagram element)",
    "在内部新建执行节点（启动器）":
      "New Execute Node Inside (launcher)",
    "按关系线整理内部排版（分层 · 可撤销）":
      "Tidy Inside by Relations (layered · undoable)",
    "已按关系线整理内部排版（{n} 个元素）":
      "Inner layout tidied by relation lines ({n} elements)",
    "该功能块内部还没有子元素，无需整理":
      "This module block has no children to tidy yet",
    "请先选中一个开发节点": "Select a dev node first",
    "模块": "Module",
    "细化": "Refine",
    "细化 · ": "Refine · ",
    "细化（选择深度：只展开本层 / 下钻到无法再细…）":
      "Refine (choose a depth: expand this layer only / drill down until nothing more can split…)",
    "细化：弹窗先选「细化深度」——只展开本层，或深度细化到无法再细（一般到文件级）；确认后在新会话中自顶向下逐层建块（Agent 先给多层梗概 · 经你确认才建节点）；无需或无法细化时也会提示":
      "Refine: the dialog first asks for the refinement DEPTH — expand this layer only, or refine all the way down until nothing can be split further (usually to file level); after you confirm, a new session creates the blocks top-down one layer at a time (the agent shows a multi-layer outline first and only creates nodes with your approval); it also tells you when refining is unnecessary or impossible",
    "确认细化": "Confirm refine",
    "无需细化": "No refinement needed",
    "已跳过细化：该功能块保持现状": "Refinement skipped: this module block stays as it is",
    /* —— 细化「深度」：现状统计 + 对话框单选档位 —— */
    "细化深度": "Refinement depth",
    "细化深度（单选）": "Refinement depth (pick one)",
    "细化深度现状（细化＝深度，非本层展开数量）：":
      "Refinement-depth status (refine means DEPTH, not how many children this layer has): ",
    "当前 0 层（尚未展开下层元素）": "Currently 0 layers deep (no lower elements expanded yet)",
    "当前已 {n} 层 · 已细化到文件级": "Currently {n} layer(s) deep · already refined down to file level",
    "当前已 {n} 层 · {m} 个块未到文件级":
      "Currently {n} layer(s) deep · {m} block(s) not yet at file level",
    "（如 {eg}）": " (e.g. {eg})",
    "深度细化到无法再细": "Deep refine — drill down until nothing more can split",
    "默认：拆出的每个子块都继续判断能否再细，一路下钻到无法进一步细化为止（一般到文件级；文件还可拆类 / 接口 / 枚举），产物为多层开发节点树。":
      "Default: every child block is re-checked for further splitting and the drill-down continues until nothing can be refined any more (usually to file level; a file can still split into class / interface / enum), producing a multi-layer dev-node tree.",
    "只展开本层": "Expand this layer only",
    "仅在本块内创建 1 层子元素，不下钻；之后可在各子块上分别点「细化」。":
      "Create exactly one layer of children inside this block and stop; you can click Refine on each child block later.",
    "如果确实要在这里继续展开，请先通过节点右键菜单把「元素类型」改为文件 / 模块；或到具体的下层文件块上分别点「细化」。":
      "If you really want to expand further here, first switch this node's element type to File / Module via its right-click menu — or click Refine on the individual lower file blocks one by one.",
    "类 / 接口 / 枚举已是架构的最细粒度元素，无需继续细化。":
      "Class / interface / enum are already the finest-grained architecture elements — no further refinement needed.",
    "该文件已展开为类 / 接口 / 枚举，已细化到无法再细。":
      "This file is already expanded into class / interface / enum elements — it cannot be refined any further.",
    "本功能块已细化到无法再细：子树 {n} 层，每片叶子都已到文件 / 类级（未到文件级的块为 0）。":
      "This module block is already refined to the bottom: a {n}-layer subtree whose every leaf reaches file / class level (0 blocks left short of file level).",
    "若还想把某个文件继续拆成类 / 接口 / 枚举，请在该文件块上单独点「细化」。":
      "To split a particular file into class / interface / enum elements, click Refine on that file block itself.",
    "只展开本层（1 层）细化该功能块": "Refine this module block one layer only (a single layer)",
    "深度细化该功能块：逐层下钻到无法再细（一般文件级）":
      "Deep-refine this module block: drill down layer by layer until nothing more can split (usually file level)",
    "确认后将新建一个细化会话：Agent 依据项目真实代码分析本模块的下层元素，先给出内容梗概清单，经你确认后才在该功能块内补充内容。若分析后认为无需或无法继续细化，它会直接告知你原因。":
      "Confirming opens a new refinement session: the agent analyzes this module's lower-level elements against the real code, first shows an outline list, and only adds content inside the module block after you approve. If it finds nothing to refine, it tells you why.",
    "细化范围（可选）": "Refinement scope (optional)",
    "例如：只展开 renderer 目录下的文件；或仅细化某个子模块。留空 = 由 Agent 自行判断。":
      "e.g. only expand files under the renderer folder; or refine just one sub-module. Leave empty = the agent decides.",
    "确认 = 新会话后台运行（工作区 = 项目根目录 · 标题「细化 · 模块名」· 不离开画布）· 取消 / 跳出不清空：再次打开本框接着上次写 · Esc 取消":
      "Confirm = runs in the background in a new session (workspace = project root · titled Refine · module name · you stay on the canvas) · cancelling or stepping away keeps this text — reopen the box and continue where you left off · Esc cancels",
    "用户指定的细化范围：": "User-specified refinement scope: ",
    "细化该功能块": "Refine this module block",
    /* —— 细化任务书抬头（深度口径） —— */
    "本次细化深度：": "Refinement depth this round: ",
    "深度细化（逐层下钻到无法再细，一般到文件级）":
      "Deep refine — drill down layer by layer until nothing more can split (usually file level)",
    "只展开本层（1 层 · 不下钻）": "Expand this layer only (a single layer · no drill-down)",
    "当前子树深度：": "Current subtree depth: ",
    "元素类型": "Element type",
    "元素类型（右键节点可切换）": "Element type (switch via node right-click)",
    "未知元素类型：": "Unknown element type: ",
    "【细化任务】": "[Refine task]",
    "未命名": "Untitled",
    "（暂无概述）": "(no overview yet)",
    "当前概述": "Current overview",
    "现有子元素": "Existing children",
    "现有子元素：": "Existing children: ",
    "本模块已有子元素：": "This module already contains:",
    /* —— 细化任务书步骤：细化＝深度（多层规划树 · 一次确认 · 自顶向下逐层创建） —— */
    "请按以下步骤细化（「细化」指的是**深度**：拆出的子块是否继续下钻，而不是本层展开多少个）：":
      "Refine step by step (「细化」 means DEPTH — whether the blocks you split out keep getting refined, not how many children one layer has):",
    "· 本次为深度细化：规划与创建都必须覆盖多层，一路下钻到无法进一步细化为止（一般 devKind=file；文件还可继续拆类 / 接口 / 枚举，拆不动就停），不得只规划一层就收工。":
      "· This round is a deep refinement: both the plan and the creation must span several layers, drilling down until nothing more can be split (usually devKind=file; a file can still split into class / interface / enum — stop when it cannot), never just one planned layer.",
    "· 本次为只展开本层：仅在本块内创建 1 层子块，不做下钻；每个子块各自还需不需要继续细化，请在梗概里说明，之后由用户到该子块上分别点「细化」。":
      "· This round expands this layer only: create one single layer of child blocks inside this block and do not drill down; state in the outline whether each child still needs refining, so the user can click Refine on it later.",
    "0. 先按深度判断该不该细化：本块是否还能继续下钻、已经下钻到哪一层（见上方「当前子树深度」）。若本元素已无下层结构、或项目根目录内找不到可对应的真实内容，请直接告诉用户「无需 / 无法继续细化」并说明原因（如已细化到无法再细、无对应真实代码），不要创建任何节点。":
      "0. First judge by DEPTH whether refining makes sense: can this block still drill down, and how deep has it already gone (see “Current subtree depth” above). If the element has no lower structure, or the project root holds nothing matching it, tell the user directly that refining is unnecessary / impossible and explain why (already refined to the bottom, no matching real code) — create no nodes.",
    "1. 基于项目根目录内的真实代码/文件，规划本块之下的**整棵结构**：元素层级为 模块 → 文件 → 类 / 接口 / 枚举。深度细化时每一片叶子都要自问「还能不能再拆」：模块拆到真实文件、文件拆到类 / 接口 / 枚举，确实拆不动了才算到底；只展开本层时只需规划紧接下一层。":
      "1. From the real code/files under the project root, plan the WHOLE structure below this block; the element hierarchy is Module → File → Class / Interface / Enum. In deep mode every leaf must ask itself “can it still be split?”: modules down to real files, files down to class / interface / enum — only when nothing can split is it finished. When expanding this layer only, plan just the next layer.",
    "2. 先输出**多层规划树**（缩进表示层级，同层按创建顺序排列）：每个拟建子块标注【名称 · 类型（模块 / 文件 / 类 / 接口 / 枚举）· 是否还需继续下钻（是 / 否 + 一句理由）· 【功能】拟稿（≤80字，面向非技术的说明）· 【实现】拟稿（≤120字，工程实现梗概）· 将用颜色】，供用户审阅；深度模式下叶子应全部落在文件 / 类级，若因证据不足中途停在某个模块块上，请在该节点标注「待续下钻」并在结尾说明。":
      "2. First output a MULTI-LAYER PLAN TREE (indent = level, siblings in creation order): annotate every planned child with [name · type (module / file / class / interface / enum) · still needs drill-down (yes / no + one reason) · 【功能】 draft (≤80 chars, non-technical) · 【实现】 draft (≤120 chars, implementation outline) · planned colour] for the user to review; in deep mode all leaves should land at file / class level — if evidence runs out and you stop at some module block, mark it “drill-down pending” and say so at the end.",
    "3. 一次确认覆盖整棵规划树：明确询问用户是否按这棵树创建（不是逐层反复追问）；在用户确认之前，禁止修改画布。":
      "3. ONE confirmation covers the entire plan tree: ask explicitly whether to create it as planned (do not re-ask layer by layer); never modify the canvas before the user confirms.",
    "4. 用户确认后，自顶向下**逐层创建**：每层各一次 mtnode_canvas_edit —— 该层子块的 kind=super、dev=true、devKind=module|file|class|interface|enum、parentSuperId 指向它的直接父块（第一层的父块 = 本节点，更深层的父块 = 上一层刚创建的块，可用同一批 create 里的 alias 引用），note 必须按两段式规范书写（【功能】非技术说明 + 【实现】工程梗概，与该子块拟稿一致，禁止只写一段）；每个新建的模块块都要顺手带上 devFiles（本模块的核心文件 · 最多 10 条 · 每项是相对项目根 devPath 的路径，如 renderer/app-devnode.js；文件 / 类 / 接口 / 枚举块可留空，最外层项目节点一律不填），别留给以后补。禁止把不同层级一次性平铺到同一层。":
      "4. After confirmation, create TOP-DOWN ONE LAYER AT A TIME: one mtnode_canvas_edit per layer — each child of that layer uses kind=super, dev=true, devKind=module|file|class|interface|enum and a parentSuperId pointing at its DIRECT parent (layer 1's parent = this node, deeper layers' parent = the block just created above, referenced by the alias from the same create batch); its note must follow the two-section spec (【功能】 non-technical description + 【实现】 implementation outline, matching that child's draft — never a single section). Every module block you create must also carry its devFiles right away (that module's core files · up to 10 · each a path relative to the project root devPath, e.g. renderer/app-devnode.js; file / class / interface / enum blocks may leave it empty, and the outermost project block never carries it) — do not defer it to later. Never flatten several levels into one layer.",
    "5. 护栏：单层子块过多（约 >12 个）时分批创建，并在规划树里标出本批未建的部分；本次新建节点总数以约 60 个为上限，触顶或项目内证据不足时立即停下，报告已建到哪一层、还剩哪些分支未展开，并询问用户是否继续下钻（也可让用户在剩余分支的块上各自点「细化」）。":
      "5. Guard rails: if one layer has too many children (roughly more than 12), create them in batches and mark what this batch skipped in the plan tree; cap this round at about 60 new nodes — when you hit the cap or the project evidence runs out, stop immediately, report how deep you got and which branches remain, and ask the user whether to keep drilling down (they can also click Refine on the remaining branches).",
    "6. 落定后回写各父块概述：本节点与本次新建的每个中间层块，都要在 note 第二段「【实现】工程梗概」末尾补一行「子块：A / B / C」（列直接子块名，保持两段式规范，别把整棵子树塞进去）；第一段【功能】仅在职责变化时调整。":
      "6. Afterwards rewrite each parent block's overview: this node and every middle-layer block you created must append a “子块：A / B / C” line at the end of the second 【实现】 section (direct children only, keep the two-section shape — never dump the whole subtree); adjust the first 【功能】 section only if responsibilities changed.",
    "7. 结尾报告最终结果：本次新增到第几层、共多少块、叶子元素类型分布（如：新增 3 层 · 18 块，叶子 = 14 文件 + 4 类），以及还有哪些块标注了「待续下钻」。":
      "7. Close with the final result: how many new layers deep, how many blocks in total, the leaf element-type mix (e.g. +3 layers · 18 blocks, leaves = 14 files + 4 classes), and which blocks are still marked “drill-down pending”.",
    "8. 元素类型与配色请保持准确：模块按功能色卡归类（core 核心运行时 #6db4ff · canvas 画布与交互 #45cfe6 · ai AI 与 Agent #c792ea · data 数据与存储 #4dd0c4 · media 媒体与本地后端 #ff8fa3 · plugin 插件与生态 #f0c14d · build 构建与诊断 #ff9d5c · test 测试与质量 #a8e05f；新建 module 块系统会自动套用，归类不对时再补丁纠正，禁止自创色值），文件 / 类 / 接口 / 枚举 不传 devColor（保留类型默认色 蓝 / 橙 / 紫 / 粉）。":
      "8. Keep element types and colours accurate: colour modules by the function palette (core 核心运行时 #6db4ff · canvas 画布与交互 #45cfe6 · ai AI 与 Agent #c792ea · data 数据与存储 #4dd0c4 · media 媒体与本地后端 #ff8fa3 · plugin 插件与生态 #f0c14d · build 构建与诊断 #ff9d5c · test 测试与质量 #a8e05f; new module blocks get it automatically — patch only when the category is wrong, never invent hex values), and pass no devColor for file / class / interface / enum (they keep their element-type defaults: blue / orange / purple / pink).",
    "9. 元素之间的关系用关系线表达（connect 项加 rel:true，可带 relLabel 文字与 relArrow 箭头，关系线不传数据）；文件节点的标题用相对项目根的路径（如 renderer/app.js，便于「打开」按钮定位源码）。":
      "9. Express relations between elements with relationship wires (connect entries with rel:true, optional relLabel text and relArrow arrows; relation lines carry no data); title file nodes with a path relative to the project root (e.g. renderer/app.js, so the Open button can locate the source).",
    "开发 · ": "Dev · ",
    "【开发任务书】": "[Dev brief]",
    "未命名模块": "Untitled module",
    "模块概述：": "Module overview: ",
    "模块功能（面向非技术）：": "Module role (non-technical): ",
    "实现要点（面向技术）：": "Implementation notes (technical): ",
    "本次开发需求：": "This round's requirements: ",
    "（暂无）": "(none)",
    "（暂无 · 请先说明该模块在业务上做什么、给谁用）":
      "(none yet · state in plain business terms what this module does and who it serves)",
    "（暂无 · 细化或开发时按两段式规范补全）":
      "(none yet · fill it in per the two-section spec during refine or development)",
    "（暂无 · 该块在业务上做什么、给谁用还没写清楚）":
      "(none yet · what this block does and who it serves is not stated)",
    "（暂无 · 实现方案梗概待补）": "(none yet · implementation outline pending)",
    "对照该块概述的【实现】段判断真实完成度：哪些职责已落地、哪些缺失或是半成品（TODO / 空实现 / 未接线的调用 / 缺错误处理 / 无测试）；再用【功能】段核对职责是否偏离。":
      "Check the 【实现】 section to judge real completion: which responsibilities landed, which are missing or half-done (TODO / empty implementations / unwired calls / missing error handling / no tests); then use the 【功能】 section to verify responsibilities have not drifted.",
    "（暂无概述 · 请先补充该模块在项目中的作用）":
      "(no overview yet · describe this module's role in the project first)",
    "项目根目录：": "Project root: ",
    "所属上层模块：": "Parent module: ",
    "请在本项目内实现/完善该模块；完成后请更新画布上该开发节点的概述与状态（devStatus）。":
      "Implement/refine this module within the project; when done, update this dev node's overview and status (devStatus) on the canvas.",
    "本会话由该功能块的「开发 / 细化」对话框新建，只负责该模块；请以项目根目录内的真实代码为准，不要臆测。":
      "This session was created by the module block's Dev / Refine dialog and covers only this module; rely on the real code under the project root — never guess.",
    "项目根目录若有 AGENTS.md（Agent 共识文件），请先读并遵守其中的「目录约定」与「不要修改」清单；新文件按约定放置，清单内路径一律不要改动。":
      "If an AGENTS.md (agent consensus file) exists at the project root, read it first and follow its directory conventions and do-not-modify list; place new files per the conventions and never touch listed paths.",
    "10. 若项目根目录存在 AGENTS.md（Agent 共识文件），先读并遵守：文件节点的路径与新建内容都要符合「目录约定」，不要触碰「不要修改」清单里的路径。":
      "10. If an AGENTS.md (agent consensus file) exists at the project root, read it first and follow it: file-node paths and any new content must match the directory conventions; never touch paths on the do-not-modify list.",
    "11. 本会话按本任务书的步骤执行即可：不要调用 mtnode-dev-architect 技能（该技能仅用于在 MTNode 画布上从零构建开发节点架构，细化任务书已内置全部规则）。":
      "11. Just follow the steps of this brief: do not invoke the mtnode-dev-architect skill (it only builds dev-node architectures from scratch on the MTNode canvas — this refinement brief already contains every rule).",
    "完成后请更新画布上该开发节点的概述（note）与状态（devStatus），并用一句话向用户汇报改了什么。":
      "When done, update this dev node's overview (note) and status (devStatus) on the canvas, and report in one sentence what changed.",
    /* ===== 开发 / 细化对话框 ===== */
    "概述": "Overview",
    "说明": "Notes",
    "请先填写内容": "Please fill in the content first",
    "开发状态": "Dev status",
    "项目根目录": "Project root",
    "下层元素": "Lower elements",
    "（无 · 可点「细化」展开）": "(none · click Refine to expand)",
    "最近一次要求": "Last request",
    "个": "items",
    "请说明本次要开发或迭代的内容；确认后将新建一个绑定该模块的开发会话并在其中运行。":
      "Describe what to build or iterate this round; confirming opens a new dev session bound to this module and runs it there.",
    "尚未设置项目根目录（devPath）：会话工作区将退回默认目录，建议在顶层功能块上先设置项目路径。":
      "No project root (devPath) set yet: the session workspace falls back to the default folder — set the project path on the top-level module block first.",
    "尚未设置项目根目录（devPath）：Agent 无法依据项目真实代码判断可展开的下层内容，建议先在顶层功能块上设置。":
      "No project root (devPath) set yet: the agent cannot judge expandable content from the real code — set it on the top-level module block first.",
    "本次希望开发 / 迭代的内容": "What to develop / iterate this round",
    "例如：补该模块的错误处理与日志；按现有风格新增 XX 接口；重构某文件但不改变对外 API…":
      "e.g. add error handling and logging to this module; add an XX API in the existing style; refactor a file without changing its public API…",
    "请填写本次希望开发或迭代的内容": "Please describe what to develop or iterate this round",
    "开发前需求确认（可选）": "Pre-development requirement check (optional)",
    "先拷问需求（grill-me）": "Grill me on the requirements first (grill-me)",
    /* 会话 / 助手栏【拷问模式】契约正文（app-assist.js 的 GRILL_CONTRACT，整段一条）。
       瘦身口径（本次需求）：只留「触发句 + 收尾卡格式」，询问窗 / multi_select / 前沿 /
       只问不做的细则唯一真源 = 内置技能 mtnode-grill-me（本段不再抄）。 */
    "\n\n【拷问模式 · 先问清再动手】这条会话开着「先拷问需求」。每轮先自判：**这一轮像不像需求 / 开发 / 改东西**（新建或修改文件、画布、节点、配置、方案）——像就先拷问再动手，**拿不准就直接干活**（问答、查资料、解释、闲聊、继续已确认的事都不算需求）。\n要拷问时：先用 skill 工具加载内置技能 mtnode-grill-me 并严格照它执行（询问窗格式、multi_select、前沿口径、只问不做都在里面）。到用户明确「确认无歧义」（或明说「别问了 / 直接做」）之前：**只问不做** —— 不出实施计划、不开工；确有必要可只读查看现状把问题问准。\n收尾那张确认卡按固定格式写：question 的第一行只放一句话题面（如「以上共识是否无误？」），空行之后才是整份共识总结、用 Markdown 写（小标题 + 要点列表，必要时表格），卡片会把它渲染进「📋 总结」区；选项只留两项：「确认无歧义，开始实施（推荐）」与「还要改，我补充」，措辞随交流语言。":
      "\n\n[Grill mode · ask first, then act] This session has “ask me first” switched on. Every round, first judge for yourself: **does this round look like a requirement / development / change** (creating or modifying files, the canvas, nodes, config, a plan) — if so, interrogate before acting; **if unsure, just do the work** (Q&A, looking things up, explanations, small talk, continuing already-confirmed work are not requirements).\nWhen interrogating: first load the built-in skill mtnode-grill-me with the skill tool and follow it strictly (the question-dialog format, multi_select, the frontier rule and ask-only-build-nothing all live there). Until the user explicitly says “no ambiguity” (or “stop asking, just do it”): **ask only, build nothing** — no implementation plan, no work started; when genuinely needed you may look at the current state read-only to sharpen the questions.\nThe closing confirmation card follows a fixed layout: the first line of question holds only a one-sentence prompt (e.g. “Any ambiguity left in the consensus above?”); everything after a blank line is the whole consensus in Markdown (sub-headings, bullet lists, a table when needed), and the card renders it inside its “📋 总结” block; keep exactly two options: “确认无歧义，开始实施（推荐）” and “还要改，我补充” (phrase them in the conversation's language).",
    /* 开发节点任务书的【拷问模式】段（app.js devNodeContractText）：同样只留触发句 + 硬闸，
       细则指向技能。 */
    "【拷问模式·本轮先问不做】该功能块已开启「先拷问需求」：先用 skill 工具加载内置技能 mtnode-grill-me 并严格照它执行（询问窗格式、multi_select、前沿口径、收尾确认卡格式都在里面）；到用户明确「确认无歧义」之前只问不做 —— 不改任何文件、不改画布、不出实施计划、不开工。":
      "[Grill mode · ask this round, build nothing] This module block has “grill me first” switched on: load the built-in skill mtnode-grill-me with the skill tool and follow it strictly (the question-dialog format, multi_select, the frontier rule and the closing-card layout all live there); until the user explicitly says “no ambiguity”: ask only, build nothing — do not modify any file, do not touch the canvas, do not produce an implementation plan, do not start work.",
    "开启 = 本次开发会话先用内置技能 mtnode-grill-me 按轮问清需求，达成共识并经你确认后才动手。":
      "On = this dev session first uses the built-in skill mtnode-grill-me to interrogate the requirements round by round, and only starts work once you confirm the shared understanding.",
    "开始开发": "Start developing",
    /* 开发节点「快速热修」（node.devHotfix，与 devGrill 互斥）：小型 Bug / <2 故事点功能 /
       原型探索 / 紧急热修 / 提案后补丁走最快路径。 */
    "快速热修": "Quick hotfix",
    /* 会话「模式」菜单里的那一枚（st.hotfix，与会话的 grill 互斥）+ 会话侧【快速热修模式】契约 */
    "开启 = 这条会话用最少的步骤修完：定位最小（不摸底全仓）、改动最小（只改必需）、验证最小（跑一次能证明它的检查），不加载拷问技能、不写文档、不写不跑 smoke test；与「先拷问需求」互斥":
      "On = this session finishes in the fewest steps: locate minimally (no whole-repo survey), change minimally (only what is required), verify minimally (one run of the check that proves it); loads no interrogation skill, writes no docs, writes and runs no smoke tests; mutually exclusive with “ask me first”",
    "快速热修：开启中，点击关闭（关闭后回到普通节奏）":
      "Quick hotfix: ON — click to turn off (it goes back to the normal pace)",
    "快速热修：点击开启（只在真有歧义时问一句，不写文档、不写不跑 smoke test）":
      "Quick hotfix: click to turn on (ask one question only when genuinely ambiguous; no docs, no smoke tests)",
    "\n\n【快速热修模式 · 最快修完】这条会话开着「快速热修」：**用最少的步骤把问题修好** ——\n① 定位最小：按线索直取相关文件 / 搜关键词，不摸底全仓、不逐个模块试读；要读的同一轮并发取全。\n② 改动最小：只改必需的那几处，不顺手重构、不动无关文件、不新增依赖。\n③ 验证最小：只跑能直接证明这次改动的那一条命令或检查（跑一次够，拿不准就人工 Review），不跑全量回归 / 全仓 lint。\n④ 零文书：不写任何文档（changelog / DESIGN.md / guides / AGENTS.md 以及任何 .md 文件都不改）；不写、不跑 smoke test；不补单测。\n⑤ 不走计划：不交计划块、不用 todo_write 登记清单、不等确认，直接动手。\n⑥ 只在真卡在歧义时才用 ask_user_question 问卡住的那一点（不加载内置技能 mtnode-grill-me、不走整轮前沿拷问），其余按最合理默认直接做；收尾一句话汇报改了什么 + 验证到哪一步，不列文件清单。":
      "\n\n[Quick hotfix mode · fix it fastest] This session has “quick hotfix” switched on: **fix the problem in the fewest steps** —\n① Locate minimally: go straight at the relevant files / grep for the keywords from the clues you were given; do not survey the whole repo, do not read module by module; fire the reads you need in parallel within one round.\n② Change minimally: touch only what is required — no opportunistic refactors, no unrelated files, no new dependencies.\n③ Verify minimally: run only the one command or check that directly proves this change (one run is enough; when unsure, rely on manual review); no full regression run, no repo-wide lint.\n④ Zero paperwork: write no documentation (never touch changelog / DESIGN.md / guides / AGENTS.md or any .md file); write and run no smoke test; add no unit tests.\n⑤ No plan ceremony: no plan block, no todo_write checklist, no waiting for confirmation — just do the work.\n⑥ Only when genuinely blocked by ambiguity, use ask_user_question for just the blocked point (do not load the built-in skill mtnode-grill-me, do not run the full-frontier interrogation); otherwise take the most reasonable default and finish; close with one sentence about what changed + how far you verified, no file list.",
    "开启 = 用最少的步骤修完：定位最小（不摸底全仓）、改动最小（只改必需）、验证最小（跑一次能证明它的检查），不写文档、不做 smoke test。适合小型 Bug、少于 2 个故事点的功能、原型探索、紧急热修或提案后的补丁。":
      "On = finish in the fewest steps: locate minimally (no whole-repo survey), change minimally (only what is required), verify minimally (one run of the check that proves it), write no docs, run no smoke test. Suited to small bug fixes, features under 2 story points, prototype exploration, urgent hotfixes or patches after a proposal.",
    /* 开发节点任务书的【快速热修模式】段（app.js devNodeContractText）：硬闸写死在这里，
       不另设技能。 */
    "【快速热修模式·最快修完】该功能块已开启「快速热修」（小型 Bug 修复 / 少于 2 个故事点的功能 / 原型探索 / 紧急热修 / 提案后的补丁）：**用最少的步骤把问题修好** —— ① 定位最小（按线索直取相关文件 / 搜关键词，不摸底全仓、不逐个模块试读，要读的同一轮并发取全）；② 改动最小（只改必需的那几处，不顺手重构、不动无关文件、不新增依赖）；③ 验证最小（只跑能直接证明这次改动的那一条命令或检查，不跑全量回归 / 全仓 lint）；④ 零文书（不写任何文档，changelog / DESIGN.md / guides / AGENTS.md 及任何 .md 都不改；不写、不跑 smoke test；不补单测）；⑤ 不走计划（不交计划块、不用 todo_write 登记清单、不等确认，直接动手）；只在真卡在歧义时才用 ask_user_question 问卡住的那一点（不加载内置技能 mtnode-grill-me、不走整轮前沿拷问），其余按最合理默认直接做；收尾只一句话汇报改了什么 + 验证到哪一步，不列文件清单。":
      "[Quick hotfix mode · fix it fastest] This module block has “quick hotfix” switched on (small bug fixes / features under 2 story points / prototype exploration / urgent hotfixes / patches after a proposal): **fix the problem in the fewest steps** — ① Locate minimally (go straight at the relevant files / grep from the clues you were given; no whole-repo survey, no module-by-module reading; fire the reads you need in parallel within one round); ② Change minimally (touch only what is required — no opportunistic refactors, no unrelated files, no new dependencies); ③ Verify minimally (run only the one command or check that directly proves this change; no full regression run, no repo-wide lint); ④ Zero paperwork (write no documentation — never touch changelog / DESIGN.md / guides / AGENTS.md or any .md file; write and run no smoke test; add no unit tests); ⑤ No plan ceremony (no plan block, no todo_write checklist, no waiting for confirmation — just do the work); only when genuinely blocked by ambiguity, use ask_user_question for just the blocked point (do not load the built-in skill mtnode-grill-me, do not run the full-frontier interrogation); otherwise take the most reasonable default; close with one sentence about what changed + how far you verified, no file list.",
    /* 快速热修轮：模型仍交了计划块 → 不弹确认窗、直接按清单开跑（app-plan.js planHotfixAutoStart） */
    "（快速热修：本计划无需确认，已直接按清单执行）":
      "(Quick hotfix: no confirmation needed — the checklist was executed directly)",
    /* 对话框草稿：取消 / 跳出后再次打开，上次没提交的内容仍在（node.devDraft） */    "已恢复上次未提交的内容": "Your unsent text from last time was restored",
    "清空草稿": "Clear draft",
    "丢弃上次未提交的内容，重新填写": "Discard the unsent text and start fresh",
    "开发会话启动失败：": "Failed to start the dev session: ",
    "细化会话启动失败：": "Failed to start the refinement session: ",
    "已创建开发会话「": "Dev session created: ",
    "已创建细化会话「": "Refine session created: ",
    "」并在后台运行（留在画布 · 左下角队列 / 会话列表可看进度）":
      " — running in the background (you stay on the canvas · watch progress in the bottom-left queue / session list)",
    "点击填写本次开发内容（弹窗确认后在新会话中运行 · 工作区 = 项目根目录）":
      "Click to describe this round's work (a dialog confirms, then it runs in a new session · workspace = project root)",
    "开发（填写本次开发内容…）": "Develop (describe this round's work…)",
    "回到该模块最近一次的开发 / 细化会话（不新建会话）":
      "Return to this module's most recent dev / refinement session (no new session)",
    "回到最近一次会话（共 ": "Return to the last session (",
    " 个）": " total)",
    "该功能块还没有开发会话": "This module block has no dev session yet",
    " 个）：": "): ",
    "待开发 ": "pending ",
    "进行中 ": "in progress ",
    "已完成 ": "done ",
    "模块概述": "Module overview",
    "智能能力不可用": "The agent capability is unavailable",
    "请按以下步骤工作：": "Work through these steps:",
    "现在开始只读调研；完成后只输出那个 JSON 对象。":
      "Start the read-only investigation now; when finished output only that JSON object.",
    "【建议任务】请依据项目真实代码与该模块的开发进度，评估这个功能块下一步应该实现哪些内容。":
      "[Suggestion task] Based on the real project code and this module's development progress, assess what this module block should implement next.",
    "摸清现状：目录结构、依赖清单、入口与构建 / 测试脚本，以及与本模块职责直接相关的源码文件（用 glob / grep 定向取证，不要全量读源码）。":
      "1. Get the lay of the land: folder structure, dependency manifests, entry points and build/test scripts, plus the source files directly tied to this module's role (use glob / grep for targeted evidence — never read the whole codebase).",
    "对照「模块概述」判断真实完成度：哪些职责已落地、哪些缺失或是半成品（TODO / 空实现 / 未接线的调用 / 缺错误处理 / 无测试）。":
      "2. Judge the real completion level against the module overview: which responsibilities already exist, which are missing or half-done (TODO / empty stubs / unwired calls / no error handling / untested).",
    "给出恰好 4 条下一步方案：具体到能直接开工（写明要改 / 新增的文件与接口），彼此独立可组合，并尽量覆盖不同层面（功能补全 / 健壮性与测试 / 与相邻模块接线 / 重构与文档）。":
      "3. Give exactly 4 next-step options: concrete enough to start immediately (name the files and APIs to touch), independent and combinable, and spread across layers (feature completion / robustness and tests / wiring with neighbouring modules / refactoring and docs).",
    "若本模块其实已经完备，不要硬凑新功能：改为给出「下一步该做什么」（如按深度继续细化——把子块逐层下钻到文件 / 类级、集成验证、性能与边界、补概述与文档），并在 summary 里说明现状。":
      "4. If the module is actually complete, do not invent features: say what should happen next instead (deepen the refinement — drill the child blocks down layer by layer to file / class level, integration checks, performance and edge cases, overview and docs) and explain the current state in summary.",
    "若用户指定了关注点，优先围绕它给方案；但发现更要紧的问题也要占一条，并在 desc 里说明理由。":
      "5. When the user set a focus, centre the options on it; but if you find something more urgent, still spend one option on it and explain why in desc.",
    "若项目根目录存在 AGENTS.md（Agent 共识文件），先读并遵守：新文件按「目录约定」放置；「不要修改」清单内的路径一律不得建议改动。":
      "6. If an AGENTS.md (agent consensus file) exists at the project root, read it first and obey it: place new files per the directory conventions; never propose touching paths on the do-not-modify list.",
    "共识：若项目根目录有 AGENTS.md，先读并遵守（目录约定 / 不要修改清单），新文件按约定放置。":
      "Consensus: if an AGENTS.md exists at the project root, read it first and follow it (directory conventions / do-not-modify list); place new files accordingly.",
    "给出恰好 ": "give exactly ",
    " 条下一步方案：具体到能直接开工（写明要改 / 新增的文件与接口），彼此独立可组合，并尽量覆盖不同层面（功能补全 / 健壮性与测试 / 与相邻模块接线 / 重构与文档）。":
      " next-step options: concrete enough to start immediately (name the files and APIs to touch), independent and combinable, spread across layers (features / robustness and tests / wiring / docs).",
    "（无）": "(none)",
    /* ===== 开发节点「建议」（AI 评估下一步 → 多选 → 就地开发） ===== */
    "建议": "Suggest",
    "这是上一次生成的方案（未重新调用模型）。想听新的评估：取消后点「建议」→「确认生成建议」，或用下面的「换一批」。数字键勾选 · Ctrl+Enter 开发 · Esc 取消":
      "These are the previous suggestions (no model call). For a fresh assessment press Another batch below, or cancel and confirm again. Number keys toggle · Ctrl+Enter develops · Esc cancels",
    "生成建议": "Generating suggestions",
    "建议生成失败": "Suggestion run failed",
    "建议（上次结果）": "Suggestions (last run)",
    "查看上次建议": "Show last suggestions",
    "确认生成建议": "Confirm · generate suggestions",
    "【AI 建议评估】": "[AI suggestion assessment]",
    "【本轮采纳】": "[Adopted this round]",
    "节点颜色：点击展开 HSV 色板，手动修改外框与呼吸灯颜色":
      "Node color: open the HSV picker to change the frame and glow color",
    "节点颜色": "Node color",
    "恢复元素类型默认色": "Restore element-type default color",
    "无效的 Hex 颜色（示例：#6FE3A5）": "Invalid hex color (e.g. #6FE3A5)",
    /* ===== 开发节点色板「功能色卡」快捷行（分类英文名须与 DEV_FUNC_COLORS.en 一致） ===== */
    "功能色卡": "Function palette",
    "按功能上色": "by function",
    "核心运行时": "Core runtime",
    "画布与交互": "Canvas & interaction",
    "AI 与 Agent": "AI & agents",
    "数据与存储": "Data & storage",
    "媒体与本地后端": "Media & local backends",
    "插件与生态": "Plugins & ecosystem",
    "构建与诊断": "Build & diagnostics",
    "测试与质量": "Tests & quality",
    /* ===== 开发节点 Agent 模型（本功能块 + 未自行选择的子功能块共用） ===== */
    "Agent 模型": "Agent model",
    "Agent 模型：": "Agent model: ",
    "自动": "Auto",
    "自动（跟随默认）": "Auto (follow default)",
    "本轮：": "This round: ",
    "」）": ")",
    "」）· 点击为本功能块单独选择":
      ") · click to give this block its own pick",
    " · 点击修改（未自行选择的子功能块会继承）":
      " · click to change (child blocks without their own pick inherit it)",
    "未选择：本功能块与子功能块的「建议 / 开发 / 细化」跟随默认模型。":
      "Not set: this block and its child blocks follow the default model for Suggest / Develop / Refine.",
    "；在此单独选择后，本功能块及其子树改用它。":
      "; pick one here to switch this block and its whole subtree to it.",
    "本功能块已选择：": "This block uses: ",
    "；其下未自行选择的子功能块一并使用它。":
      "; every child block without its own pick uses it too.",
    "Agent 模型：自动（跟随默认）· 点击选择；选定后本功能块与未自行选择的子功能块都会用它":
      "Agent model: auto (follows the default) · click to choose; this block and every child block without its own pick will use it",
    "跟随默认（不指定）": "Follow default (unset)",
    "暂无可用模型：请先在 设置 → 模型服务 中添加服务商与模型。":
      "No models available yet: add a provider and its models in Settings → Model services first.",
    "换一批": "Another batch",
    "再试一次": "Try again",
    "停止生成": "Stop generating",
    "上次建议": "Last suggestions",
    "本轮关注点": "This round's focus",
    "进度": "Progress",
    "优先": "Priority",
    "常规": "Normal",
    "可延后": "Can wait",
    "刚刚": "just now",
    " 分钟前": " min ago",
    " 小时前": " h ago",
    " 次只读工具调用": " read-only tool calls",
    "（未设置 · 用默认工作区）": "(not set · default workspace)",
    "下一步方案（可多选 · 数字键 1-": "Next-step options (multi-select · keys 1-",
    " 快速勾选）": " toggle)",
    "补充说明（可选 · 会一起交给开发会话）": "Supplement (optional · sent along to the dev session)",
    "AI 评估": "AI assessment",
    "依据（AI 真实读到的代码）": "Evidence (real code the AI read)",
    " 条建议 · ": " suggestions · ",
    " 条方案，本轮要实现：": " options to build this round:",
    "用户已勾选 ": "The user picked ",
    "用户未采纳 AI 提议的方案，按下述补充要求开发：":
      "The user did not adopt the AI options — develop per the supplement below:",
    "本轮明确不做：": "Explicitly out of scope this round: ",
    "（除非实施中发现它是所选项的必要前提，此时先说明理由）":
      "(unless implementing shows it is a prerequisite of a picked option — then explain first)",
    "用户补充：": "User supplement: ",
    "AI 评估：": "AI assessment: ",
    "【按「建议」确认的方案开发】": "[Develop the confirmed suggestions]",
    "目标功能块：": "Target module block: ",
    "（暂无概述 · 该块职责还没写清楚）": "(no overview · this block's role is not written down yet)",
    "（未设置 · 请以会话工作区为项目根）": "(not set · treat the session workspace as the project root)",
    "所属上层链路：": "Ancestor chain:",
    "同层兄弟块（共 ": "Sibling blocks (",
    " 个，本块不在内）：": " total, this one excluded): ",
    "本块已有下层元素（共 ": "Lower elements in this block (",
    "（无 · 尚未细化到文件 / 类）": "(none · not refined into files / classes yet)",
    "画布上的开发进度总览（* 为本块）：": "Dev progress on canvas (* = this block):",
    "本块的历史开发会话：": "Dev sessions of this block:",
    " 个功能块：已完成 ": " module blocks: done ",
    " · 进行中 ": " · in progress ",
    " · 待开发 ": " · pending ",
    "顶层功能块：": "Module tree (* = this block):",
    "其余 ": "the rest ",
    " 个功能块未列出": " module blocks not listed",
    "最近一次会话": "Latest session",
    "更早会话": "Earlier session",
    "要求：": "Asked: ",
    "汇报：": "Reported: ",
    "（另有 ": "(plus ",
    " 个更早会话未列出）": " older sessions not listed)",
    "（该功能块还没有开发 / 细化会话 · 说明还没真正动过手）":
      "(this block has no dev / refine session yet · it has never really been worked on)",
    "上一次 AI 建议（请依据最新现状重评，不要照抄）：":
      "Previous AI suggestions (re-assess against the latest state, do not copy):",
    "用户本轮指定的关注点：": "Focus the user asked for this round: ",
    "已采纳 ": "adopted ",
    " 个": " items",
    "确认后：AI 先只读调研项目里的真实代码与该模块的开发进度（不改文件、不动画布），再给出 4 条「下一步实现什么」的方案。你可以在同一个对话框里多选、补充，然后点该对话框里的「开发」直接开工。":
      "After you confirm: the AI first reads the real code and this module's progress read-only (no file or canvas changes), then returns 4 next-step options. You can multi-select, add your own notes, and press Develop in the same dialog to start work.",
    "尚未设置项目根目录（devPath）：AI 只能在默认工作区里找代码，建议先在顶层功能块上设置项目路径。":
      "No project root (devPath) set: the AI can only search the default workspace — set the project path on the top-level block first.",
    "本轮关注点（可选 · 留空由 AI 自行判断）": "Focus for this round (optional · leave empty to let the AI judge)",
    "例如：这轮只看健壮性和测试；优先把与「网络层」的接线补上；不要引入新依赖…":
      "e.g. this round only robustness and tests; wire up the network layer first; no new dependencies…",
    "确认 = 只读评估（工作区 = 项目根目录）· 生成后可多选 / 换一批 · 取消 / 跳出不清空：再次打开本框接着上次写 · Ctrl+Enter 确认 · Esc 取消":
      "Confirm = read-only assessment (workspace = project root) · afterwards you can multi-select or take another batch · cancelling or stepping away keeps this text — reopen the box and continue where you left off · Ctrl+Enter confirms · Esc cancels",
    "建议：弹窗确认后由 AI 只读调研项目代码与该模块进度，给出 4 条下一步方案（可多选 + 补充，选完点同一对话框里的「开发」即开工）":
      "Suggest: after a confirmation dialog the AI reads the project code and this module's progress (read-only) and returns 4 next-step options — multi-select, add notes, then press Develop in the same dialog to start.",
    "已有上次建议，可直接查看": "Last suggestions available — you can just review them",
    "AI 正在阅读项目代码，评估这个功能块下一步该实现什么。整个过程只读，期间你可以照常操作其它节点。":
      "The AI is reading the project code to decide what this block should implement next. The whole run is read-only — keep working on other nodes meanwhile.",
    "开始只读调研（不改文件、不改画布）· 项目根：":
      "Starting read-only investigation (no file / canvas changes) · project root: ",
    "至少勾选一个方案，或在「补充说明」里写下你要做什么。":
      "Pick at least one option, or write what you want in the supplement box.",
    "模型没有按契约返回方案。可以再试一次，或关掉本框改用「开发」按钮自己填写内容。":
      "The model did not return options in the agreed format. Try again, or close this dialog and fill in the Develop box yourself.",
    "点「开发」= 用当前勾选的方案 + 补充说明，新建该模块的开发会话并直接开工（与「开发」按钮同一条路径，只是内容已替你写好）· 数字键勾选 · Ctrl+Enter 开发 · Esc 取消":
      "Develop = start a new dev session for this module with the picked options plus your supplement (same path as the Develop button, only the content is already written) · number keys toggle · Ctrl+Enter develops · Esc cancels",
    "这是上一次生成的方案（未重新调用模型）。想听新的评估：点「换一批」重新让 AI 判断，或取消后在确认框里选「确认生成建议」。数字键勾选 · Ctrl+Enter 开发 · Esc 取消":
      "These are the previous suggestions (no model call). For a fresh assessment press Another batch, or cancel and choose Confirm · generate suggestions. Number keys toggle · Ctrl+Enter develops · Esc cancels",
    "例如：第 2 条顺便把超时改成可配置；先做最小可运行版本；不要改对外 API…":
      "e.g. option 2 should also make the timeout configurable; ship a minimal runnable version first; do not change the public API…",
    "重新让 AI 评估一轮（覆盖当前方案）": "Let the AI re-assess (replaces the current options)",
    "用当前勾选的方案与补充内容开始开发": "Start developing with the picked options and your supplement",
    "建议（让 AI 评估下一步该实现什么…）": "Suggest (let the AI decide what to build next…)",
    "实施要求：以项目根目录内的真实代码为准；上述方案若与现状冲突，先说清取舍再动手；每完成一项做一次可验证检查（构建 / 运行 / 测试 / 只读命令）。":
      "Implementation rules: follow the real code under the project root; if an option conflicts with reality, explain the trade-off before editing; verify each finished item (build / run / test / read-only command).",
    "完成后更新画布上该开发节点的概述（note）与状态（devStatus），并用一句话汇报改了什么。":
      "When done, update this dev node's overview (note) and status (devStatus) on the canvas and report in one sentence what changed.",
    "本会话是「开发」绑定会话（不读也不改画布）：执行期间与收尾都不得修改画布上任何内容 —— 不改该功能块节点的 title / note / devStatus / devFiles，也不动其它节点或连线；任务完成后在会话里用一句话汇报改了什么。":
      "This session is a dev-bound session (it neither reads nor edits the canvas): during execution or when finishing it must not modify anything on the canvas — it does not change this module block node's title / note / devStatus / devFiles, nor any other node or wire; when done, report in the session in one sentence what you changed.",
    /* 开发任务书瘦身后的新词条（本次需求）：只留五要素 + 收尾要求，静态骨架 ≤ 1500 字。 */
    "（仅供回复 / 文档中指认本模块，不得用它修改画布上任何节点）":
      "(for referring to this module in replies / docs only; never use it to modify any node on the canvas)",
    "（未设置 · 以会话工作区为项目根）":
      "(not set · use the session workspace as the project root)",
    "先读项目根的 AGENTS.md（Agent 共识），遵守其中的「目录约定」与「不要修改」清单，新文件按约定放置。":
      "First read AGENTS.md at the project root (the agent consensus file) and obey its “directory conventions” and “do not modify” list; put new files where it says.",
    "画布禁改：本会话不读取也不修改画布（mtnode_canvas_get / mtnode_app 未注册），画布现状以本任务书为准；执行期间与收尾都不写回任何节点字段（title / note / devStatus / devFiles / 连线 / 排版）。完成后用一句话汇报改了什么。":
      "Canvas is off-limits: this session neither reads nor edits the canvas (mtnode_canvas_get / mtnode_app are not registered) and takes this task brief as the current state; during execution and when finishing it writes back no node field (title / note / devStatus / devFiles / wires / layout). When done, report in one sentence what you changed.",
    "收尾：按两段式规范（【功能】非技术说明 + 【实现】工程梗概）回写概述（note）与状态（devStatus），并用 mtnode_canvas_edit 的 devFiles 补丁回写本模块核心文件列表（≤10 条相对项目根的文件路径 · 最外层项目块不填），然后用一句话汇报改了什么。":
      "When finishing: rewrite the overview (note) in the two-section spec (【功能】 non-technical description + 【实现】 implementation outline), update the status (devStatus), and also patch this module's core file list back through mtnode_canvas_edit's devFiles (≤10 paths relative to the project root · the outermost project block stays empty), then report in one sentence what changed.",
    "本会话只负责该模块，以项目根内的真实代码为准，不要臆测；不要调用 mtnode-dev-architect 技能。":
      "This session covers this module only: base everything on the real code under the project root, never guess, and do not call the mtnode-dev-architect skill.",
    /* ===== 建议调研：可离开 + 完成跳窗（后台作业 devSuggestJobs / sug 运行态） ===== */
    "「": "\"",
    "」的调研已完成，但该功能块已不在当前画布，结果未写入。":
      "\" — the research finished, but this block is no longer on the current canvas; the result was not saved.",
    "」的建议已就绪。检测到你在填写其它窗口，未自动弹出；点该块的「建议」即可查看。":
      "\" — suggestions are ready, but you were filling in another window, so it did not pop up automatically; click this block's \"Suggest\" to view them.",
    "AI 继续后台调研，完成后自动弹出。":
      "AI keeps researching in the background and will pop up when done.",
    "调研中·已转入后台，可点该块的「建议」查看进度。":
      "Research moved to the background — click this block's \"Suggest\" to view progress.",
    "关掉本框，调研继续在后台运行，完成后自动弹出":
      "Close this dialog; research continues in the background and will pop up when done",
    "显式取消这一轮调研（不再有结果；Esc 不会触发本操作）":
      "Explicitly cancel this research round (no result will be produced; Esc does not trigger this)",
    "已接回本轮调研：它仍在进行，未重复发起。":
      "Rejoined this research round: it is still running, not restarted.",
    "调研进度": "Research progress",
    "AI 只读调研进行中 · ": "AI read-only research in progress · ",
    "查看调研进度": "View research progress",
    "这个功能块已经有一轮只读调研在跑（同一块不会重复发起，以免两轮结果互相覆盖）。你可以直接离开去画布上继续操作，或点「查看调研进度」接回去看它读到哪一步；「本轮关注点」要改动得等这轮结束后再生成一轮。":
      "This module block already has a read-only research round running (the same block is never started twice, so two rounds cannot overwrite each other). You can leave and keep working on the canvas, or click \"View research progress\" to see how far it has read; changing \"This round's focus\" has to wait until this round finishes, then start a new round.",
    "⏳ AI 调研中 · 点此看进度":
      "⏳ AI researching · click here for progress",
    "💡 建议已就绪（未查看）": "💡 Suggestions ready (unviewed)",
    "点击打开调研进度：可「返回」继续后台跑，或「停止生成」":
      "Click to open research progress: \"Back\" keeps it running in the background, or \"Stop generating\"",
    "点击查看 AI 给出的方案清单（可多选 + 补充 + 就地开发）":
      "Click to view the AI's option list (multi-select + supplement + develop right away)",
    "状态": "Status",
    /* ===== 开发节点：文件节点「打开」 ===== */
    "打开该文件节点对应的源码文件（标题为相对项目根的路径 · 也支持绝对路径）":
      "Open the source file this file node maps to (title = path relative to the project root; absolute paths also work)",
    "无法定位文件：请先在顶层功能块设置项目根目录（devPath），并把文件节点标题改为相对路径（如 renderer/app.js）":
      "Cannot locate the file: set the project root (devPath) on a top-level block first, and give the file node a relative-path title (e.g. renderer/app.js)",
    "已打开：": "Opened: ",
    /* ===== 开发节点：核心文件列表（devFiles · 最多 10 个 · 项目节点不列举） ===== */
    "核心文件列表 devFiles 仅适用于开发节点":
      "devFiles (core file list) only applies to a dev node",
    "最外层（项目）开发节点不列举核心文件，已忽略 devFiles":
      "The outermost (project) dev node lists no core files — devFiles ignored",
    "devFiles 需是路径数组（每项一条相对项目根的路径）":
      "devFiles must be an array of paths (each one a path relative to the project root)",
    "devFiles 里没有可用的文件路径（已置空）":
      "No usable file path found in devFiles (the list was cleared)",
    "核心文件最多 {n} 个，多余部分已忽略":
      "A block lists at most {n} core files — the extra ones were dropped",
    /* ===== 开发节点：核心文件列表 UI（折叠卡「文件 N」按钮 + 展开面板） ===== */
    "核心文件": "Core files",
    "不存在": "missing",
    "已确认": "confirmed",
    "当前来源": "Current source",
    "自动收集": "Auto-collect",
    "手动 / 会话回写": "Manual / written back by a session",
    "自动收集（尚未确认）": "Auto-collected (not confirmed yet)",
    "自动收集 · 点「编辑」确认": "auto-collected · click “Edit” to confirm",
    "打开项目根": "Open project root",
    "编辑核心文件列表": "Edit core file list",
    "已保存核心文件列表：": "Core file list saved: ",
    "无法定位该文件": "Cannot locate this file",
    "核心文件列表：本功能块最关键的源码文件（点开成列表 · 点任意一行在资源管理器中定位该文件）":
      "Core file list: the source files this module block depends on most (click to expand · click a row to reveal the file in the file manager)",
    "核心文件（每行一个路径）": "Core files (one path per line)",
    "最多 {n} 个 · 相对项目根或绝对路径都可":
      "Up to {n} entries · relative to the project root, or absolute paths",
    "「自动收集 / 清空」只改输入框，点「确定」才写入":
      "“Auto-collect / Clear all” only edits the box above — the list is written when you click “OK”",
    "未设置项目根目录：列表仍可保存，但要设置 devPath 才能定位文件":
      "No project root set: the list can still be saved, but you need a devPath to locate the files",
    "本功能块最关键的源码文件（最多 {n} 个 · 相对项目根 · 由开发 / 细化会话回写或手工编辑，为空时自动收集）":
      "The source files this module block depends on most (up to {n} · paths relative to the project root · written back by a dev / refine session or edited by hand; auto-collected when empty)",
    "编辑本功能块的核心文件（每行一个路径 · 可自动收集 / 清空 · 确认后写入节点）":
      "Edit this block's core files (one path per line · auto-collect / clear available · written to the node after you confirm)",
    "用系统默认方式打开本功能块所属项目的根目录（devPath）":
      "Open this block's project root folder (devPath) with the system default handler",
    "暂无核心文件：点「编辑」逐行填写，或在开发 / 细化会话里回写 devFiles":
      "No core files yet: click “Edit” and enter one path per line, or let a dev / refine session write back devFiles",
    "无法定位该文件：请先在顶层功能块设置项目根目录（devPath），核心文件才能解析成绝对路径":
      "Cannot locate this file: set the project root (devPath) on the top-level block first, so core files resolve to absolute paths",
    "尚未设置项目根目录（devPath）：请先在顶层功能块设置项目路径":
      "No project root (devPath) yet: set the project path on the top-level block first",
    "最外层（项目）开发节点不列举核心文件":
      "The outermost (project) dev node lists no core files",
    /* ===== 开发节点：最外层块的「设置项目文件夹」（devPath）===== */
    "设置项目文件夹": "Set project folder",
    "设置项目文件夹…": "Set project folder…",
    "设置项目文件夹（本功能块的项目根 devPath）":
      "Set the project folder (this block's project root, devPath)",
    "项目文件夹（绝对路径）": "Project folder (absolute path)",
    "选择项目文件夹": "Choose project folder",
    "选择文件夹…": "Choose folder…",
    "弹出系统文件夹窗口，选中后填入":
      "Open the system folder picker and fill in the chosen path",
    "项目文件夹 = 本功能块的项目根（devPath）：开发 / 细化会话的代码搜索、核心文件列表与文件节点都相对它解析，内部子块就近继承，不必重复设置。":
      "The project folder is this block's project root (devPath): dev / refine sessions search code, core-file lists and file nodes relative to it. Nested blocks inherit it from the nearest ancestor — no need to set it again.",
    "项目文件夹只能设在最外层开发节点上":
      "The project folder can only be set on the outermost dev node",
    "项目文件夹已设为：": "Project folder set to: ",
    "已清除项目文件夹": "Project folder cleared",
    "项目文件夹：": "Project folder: ",
    /* ===== 开发节点：运行中徽标 / 呼吸灯边框 ===== */
    "本功能块正在运行（作为节点层被执行）":
      "This module is running (executed as a node layer)",
    "功能块内有节点正在运行（含子开发节点）":
      "A node inside this module is running (including nested dev nodes)",
    "绑定的开发 / 细化会话正在运行":
      "A bound dev / refine session is running",
    /* ===== 开发节点：左下角运行队列（处理节点同款展示） ===== */
    "自身运行中": "This block itself is running",
    "子节点运行中": "Child nodes are running",
    "绑定会话运行中": "A bound dev / refine session is running",
    /* 同一开发节点并行多条开发任务：每行写明归属功能块 + 同块在跑条数
       （行标题都是同一个模块名，不标出来用户看不出是「多条」） */
    " 条开发任务并行": " dev tasks in parallel",
    " · 开发任务": " · dev task",
    "归属功能块": "Owning module block",
    "用户输入": "User input",
    "已停止该功能块的运行任务": "Stopped this module block's running tasks",
    "该功能块已无运行任务": "This module block has no running tasks",
    "建议调研中": "Suggest research running",
    " 次只读调用": " read-only calls",
    "已停止该功能块的建议调研": "Stopped this module block's suggestion research",
    "该功能块已无建议调研": "This module block has no suggestion research running",
    /* ===== 开发节点：问询（AI 只读回答模块问题 · 卡片按钮已移除，对话框保留） ===== */
    "问询": "Ask",
    "问询中": "Ask running",
    "已停止该功能块的调研（建议 / 问询）":
      "Stopped this module block's research (suggest / ask)",
    "该功能块已无建议或问询调研":
      "This module block has no suggest or ask research running",
    "AI 正在只读调研项目代码，回答这个功能块的问题。整个过程只读，期间你可以照常操作其它节点。":
      "The AI is reading the project code to answer your question about this module. The whole run is read-only — keep working on other nodes meanwhile.",
    "（空回答）": "(empty answer)",
    "本次问询只读完成：未改动任何文件与画布。回答已记录到会话「":
      "This ask finished read-only: no files or canvas were changed. The answer is saved to the session “",
    "」，可随时在会话列表查看。想接着实现 / 修改？点该功能块的「开发」按钮正式开工。":
      "” — revisit it anytime in the session list. To implement or modify next, click this module's \"Dev\" button to start work.",
    "问询失败": "Ask failed",
    "可以重试同一问题，或改一改再问。":
      "You can retry the same question, or rephrase it.",
    "返回后台": "Back to background",
    "只隐藏对话框，问询继续在后台跑，完成后自动弹出":
      "Only hides the dialog; the ask keeps running in the background and pops up when done",
    "取消本轮问询": "Cancel this ask round",
    "重试": "Retry",
    "【问询任务】请依据项目真实代码与该模块的开发进度，只读地回答下面的问题。":
      "[Ask task] Answer the following question read-only, based on the real project code and this module's progress.",
    "用户的问题：": "User's question: ",
    "请只读调研后直接给出回答；不要执行任何写入动作。":
      "Investigate read-only and then answer directly; do not perform any write actions.",
    "确认后：AI 先只读调研项目里的真实代码与该模块的开发进度（不改文件、不动画布），然后直接回答你的问题。你可以随时离开去画布上继续操作，回答完成后自动弹出。":
      "After you confirm: the AI first reads the real code and this module's progress read-only (no file or canvas changes), then answers your question directly. You can leave and keep working on the canvas; the answer pops up when ready.",
    "你要问的问题": "Your question",
    "例如：这个模块现在的真实完成度如何？入口在哪？关键文件是哪些？下一步该做什么？为什么这么设计？…":
      "e.g. How complete is this module now? Where is the entry? Which files are key? What's next? Why is it designed this way?…",
    "请填写要问的问题": "Please enter your question",
    "确认 = 只读回答（工作区 = 项目根目录 · 强制只读：不改文件、不改画布）· 取消 / 跳出不清空：再次打开本框接着上次写 · Ctrl+Enter 提交 · Esc 取消":
      "Confirm = read-only answer (workspace = project root · forced read-only: no file or canvas changes) · cancelling or stepping away keeps this text — reopen the box and continue where you left off · Ctrl+Enter submits · Esc cancels",
    "开始问询": "Start ask",
    /* ===== 开发节点：问询会话化（问答留在只读会话里，可回看可追问） ===== */
    "工作方式：用户每提出一个问题，先只读调研项目里的真实代码与该模块的开发进度，再直接给出回答。":
      "How it works: for every question, the AI first reads the real project code and this module's progress read-only, then answers directly.",
    "本会话不做任何修改：不改文件、不改画布、不回写节点概述与开发状态；要动手请让用户点该功能块的「开发」按钮。":
      "This session changes nothing: no files, no canvas, no rewriting the block's summary or dev status — to implement something, have the user click this module's \"Dev\" button.",
    "会话里的每一个问题都要回答；与本模块无关的请求，礼貌说明本会话只负责该模块的问询。":
      "Answer every question in the session; for requests unrelated to this module, politely explain that this session only covers asking about this module.",
    "【只读问询任务书】": "[Read-only ask brief]",
    "问询会话": "Ask session",
    "沿用该功能块已有的只读会话 · 追问接在同一上下文里":
      "Reuses this module's existing read-only session — follow-ups continue in the same context",
    "确认后：AI 先只读调研项目里的真实代码与该模块的开发进度（不改文件、不动画布），然后直接回答你的问题。回答留在该模块的只读会话里，随时可回看、可接着追问。":
      "After you confirm: the AI first reads the real code and this module's progress read-only (no file or canvas changes), then answers directly. The answer stays in this module's read-only session — revisit it and keep asking anytime.",
    "确认 = 新建 / 接入该模块的只读问询会话（工作区 = 项目根目录 · 不改文件、不改画布）· 取消 / 跳出不清空：再次打开本框接着上次写 · Ctrl+Enter 提交 · Esc 取消":
      "Confirm = open or join this module's read-only ask session (workspace = project root · no file or canvas changes) · cancelling or stepping away keeps this text — reopen the box and continue where you left off · Ctrl+Enter submits · Esc cancels",
    /* ===== 执行节点（绑定可执行文件 · 一键启动） ===== */
    "执行节点（绑定可执行文件 · 一键启动）":
      "Execute node (bind an executable · one-click launch)",
    "执行（绑定 .exe / .bat / 任意文件 · 双击运行）":
      "Execute (bind .exe / .bat / any file · double-click to run)",
    "执行": "Run",
    "绑定可执行文件…": "Bind executable…",
    "更换图标…": "Change icon…",
    "更换颜色…": "Change body color…",
    "选择要绑定的可执行文件（.exe / .bat / .cmd / .lnk 或任意系统可打开的文件）":
      "Choose the executable to bind (.exe / .bat / .cmd / .lnk or any system-openable file)",
    "可执行文件": "Executables",
    "全部文件": "All files",
    "已绑定：": "Bound: ",
    "尚未绑定可执行文件：请先右键节点「绑定可执行文件」":
      "No executable bound yet: right-click the node → Bind executable first",
    "尚未绑定可执行文件（点「绑定…」或右键）":
      "No executable bound (click Bind… or right-click)",
    "文件不存在：": "File not found: ",
    "正在启动…": "Launching…",
    "已启动：": "Launched: ",
    "启动失败：": "Launch failed: ",
    "启动失败": "Launch failed",
    "选择图标 · ": "Pick an icon · ",
    "选择颜色 · ": "Pick a color · ",
    "点击图标立即应用到该执行节点（便于快速定位）":
      "Click an icon to apply it to this execute node instantly (easier to spot)",
    "点击颜色立即应用到该执行节点的 body（便于快速定位）":
      "Click a color to apply it to this execute node's body instantly (easier to spot)",
    "默认": "Default",
    "火箭": "Rocket",
    "齿轮": "Gear",
    "终端": "Terminal",
    "播放": "Play",
    "闪电": "Bolt",
    "扳手": "Wrench",
    "文件夹": "Folder",
    "文件": "File",
    "电源": "Power",
    "青绿": "Teal",
    "蓝": "Blue",
    "紫": "Purple",
    "橙": "Orange",
    "红": "Red",
    "粉": "Pink",
    "绿": "Green",
    "棕": "Brown",
    "灰蓝": "Slate",
    /* 执行节点的取词只留「点一下即执行」这一套：旧的两段式预备态词条（点击预备执行 /
       再次点击执行…）随实现一并删除，免得词条与「一键启动」的实际行为再打架。 */
    "先绑定可执行文件": "Bind an executable first",
    "执行：": "Run: ",
    "点击执行（或双击节点直接执行）": "Click to run (or double-click the node to run directly)",
    "正在启动…（按钮可继续点，启动过程不会中断）":
      "Launching… (the button stays clickable; launching is not interrupted)",
    "点击执行 · 双击节点也可执行":
      "Click to run · double-clicking the node runs it too",
    "打开所在位置": "Show in folder",
    "右键节点可更换图标": "Right-click the node to change the icon",
    /* ===== 关系线（UML 风格 · 直线 · 双向箭头 · 线上文字 · 点选节点高亮） ===== */
    "关系线 · 从此节点出发": "Relationship wire · start from this node",
    "关系线：点击目标节点完成连接 · Esc 取消":
      "Relationship wire: click the target node to connect · Esc cancels",
    "已取消关系线": "Relationship wire cancelled",
    "关系线上的文字（如：调用 / 依赖 / 实现 / 包含）":
      "Text on the relationship wire (e.g. calls / depends on / implements / contains)",
    "关系线上的文字（可留空，之后双击线可编辑）":
      "Text on the relationship wire (may be empty; double-click the wire to edit later)",
    "编辑线上文字": "Edit wire label",
    "线上文字": "Wire label",
    "关系线操作": "Relationship wire actions",
    "✎ 编辑线上文字…": "✎ Edit wire label…",
    "箭头方向": "Arrow direction",
    "←→ 双向": "←→ Both ways",
    "→ 正向（起点 → 终点）": "→ Forward (source → target)",
    "← 反向（终点 → 起点）": "← Backward (target → source)",
    "— 无箭头": "— No arrows",
    "✕ 删除关系线": "✕ Delete relationship wire",
    "不能把关系线连到自身": "Cannot connect a relationship wire to itself",
    "关系线仅支持同一层级或直属父子的元素之间":
      "Relationship wires only connect elements on the same level or direct parent/child",
    "这两元素之间已有关系线": "These two elements already have a relationship wire",
    "✓ 已完成": "✓ Done",
    "已完成": "Done",
    "待开发": "Pending",
    "点击进入该模块的开发会话（标题与模块对应 · 工作区 = 项目根目录）":
      "Open this module's bound dev session (titled after the module · workspace = project root)",
    "打开该模块绑定的开发会话（标题与模块对应 · 工作区 = 项目根目录）":
      "Open this module's bound dev session (titled after the module · workspace = project root)",
    " · 状态：已完成": " · status: done",
    " · 状态：进行中": " · status: in progress",
    " · 状态：待开发": " · status: pending",
    "数据库已编译：": "Database compiled: ",
    " 条记录": " records",
    "数据库未编译：点头部 ⚙ 生成副本节点":
      "Not compiled yet: click ⚙ in the header to build the replica",
    "编译数据库：索引子文件夹文件与内部信息节点，并生成/刷新数据库副本节点":
      "Compile database: index subfolder files and inner info nodes, then create/refresh the replica node",
    "已编译 ": "Compiled ",
    " 条 · ": " items · ",
    "未编译 · 点头部 ⚙ 生成数据库副本": "Not compiled · click ⚙ to build the replica",
    "源数据库已删除：副本失效，可删除本节点":
      "Source database deleted: this replica is stale, you can delete it",
    "数据库尚未编译：请展开数据库节点，点头部 ⚙ 编译":
      "Not compiled yet: expand the database node and click ⚙",
    "还有 {n} 条（经 mtnode_db 工具查询）":
      "{n} more (query via the mtnode_db tool)",
    "数据库编译失败：": "Database compile failed: ",
    "当前任务未接入数据库副本：请先在数据库节点上「编译」，再把数据库副本节点连到本节点的输入端":
      "This task is not wired to a database replica: compile the database node first, then connect its replica node to this node's input",
    "数据库中没有该记录：": "No such record in the database: ",
    "calc 仅支持数字与 + - * / % 括号，表达式非法":
      "calc accepts numbers and + - * / % ( ) only; invalid expression",
    "query 需要 q 参数": "query requires the q parameter",
    "数据库中没有匹配该查询的记录": "No records in the database match this query",
    "本任务已接入数据库：": "This task is wired to the database(s): ",
    "1. 一切事实（名称 / 数字 / 价格 / 条款 / 路径）必须通过 mtnode_db 工具查询，回答只陈述工具返回的内容。":
      "1. Every fact (names/numbers/prices/terms/paths) must come from the mtnode_db tool; state only what the tool returns.",
    "2. 每个关键断言都要注明引用来源：[记录id · 标题]。":
      "2. Cite every key assertion as [record-id · title].",
    "3. mtnode_db 查不到的事实，必须明确回答「数据库中没有该信息」，禁止猜测、禁止用自身记忆补全。":
      '3. For facts mtnode_db cannot find, answer exactly "the database has no such information" — never guess or fill in from memory.',
    "4. 数字与日期计算必须用 mtnode_db 的 calc 动作，禁止心算。":
      "4. All numeric/date math must use mtnode_db calc — never mental arithmetic.",
    "5. 数据库未记载但任务需要的推断，必须明确标注「此为推断，数据库未记载」。":
      '5. Inferences not covered by the database must be labelled "inference — not in the database".',
    /* 动作与字段口径的真源是 mtnode_db 的工具描述（dsh/gateway/db-plugin.mjs），
       注记里不再抄一份 write / delete / 返回结构的说明。 */
    "6. 各动作与记录字段的口径以 mtnode_db 工具说明为准（list / get / query / write / delete / calc）；写 / 删之前先 query 确认，避免重复记录。":
      "6. Actions and record fields follow the mtnode_db tool description (list / get / query / write / delete / calc); query first before writing or deleting, so no duplicate records.",
    /* ===== 数据库节点（SQLite/FTS5 · 增量 · 调试控制台） ===== */
    "切换数据库形态：内嵌查询 / calc / 检查更新等调试工具":
      "Switch to database console: query / calc / dirty-check debugging tools",
    "当前：数据库形态（查询 / 调试控制台）· 点击切回节点层形态":
      "Database console mode (query / debug) · click to return to node-layer form",
    "编译数据库（仅手动触发 · 增量）：索引子文件夹文件与内部信息节点，并生成/刷新数据库副本节点":
      "Compile database (manual only · incremental): index subfolder files and inner info nodes, then create/refresh the replica node",
    "未设置工作目录或子文件夹：文件记录无法入库（仅内部信息节点可编译）":
      "No workspace or subfolder set: file records cannot be indexed (only inner info nodes can compile)",
    "SQLite 编译失败": "SQLite compile failed",
    "增量编译完成：+{a} 新增 · ~{u} 更新 · −{r} 移除 · 共 {t} 条":
      "Incremental compile done: +{a} added · ~{u} updated · −{r} removed · {t} total",
    "查询（支持 title: / file: / kind: 过滤）…":
      "Query (supports title: / file: / kind: filters)…",
    "查询": "Query",
    "输入查询内容": "Type a query first",
    "未设置工作目录/子文件夹，无法查询": "No workspace/subfolder set — cannot query",
    "查询失败": "Query failed",
    "无匹配记录": "No matching records",
    "calc：数字 + - * / % ( )": "calc: numbers + - * / % ( )",
    "表达式非法": "Invalid expression",
    "检查更新": "Check changes",
    "编译（增量）": "Compile (incremental)",
    "打开子文件夹": "Open subfolder",
    "未设置工作目录/子文件夹": "No workspace/subfolder set",
    "待入库：+{a} 新增 · ~{c} 变更 · −{r} 移除（点击「编译（增量）」生效）":
      "Pending: +{a} added · ~{c} changed · −{r} removed (run “Compile (incremental)” to apply)",
    "上次增量 +{a}/~{u}/−{r}": "Last increment +{a}/~{u}/−{r}",
    "先设置工作目录与数据库子文件夹，再拖入文件":
      "Set the workspace and database subfolder first, then drop files",
    "已放入 {n} 个文件到数据库子文件夹 · 点击 ⚙ 编译（增量）入库":
      "Copied {n} file(s) into the database subfolder · click ⚙ to compile (incremental)",
    "数据库子文件夹不存在：": "Database subfolder does not exist: ",
    "calc 失败": "calc failed",
    "分支会话「": "Fork session ",
    "」？\n\n将复制该会话的全部消息与设置到新会话，原会话保持不变。": "? This copies all messages and settings to a new session; the original session stays unchanged.",
    "分支会话": "Fork Session",
    "分支": "Fork",
    "归档会话「": "Archive session ",
    "」？\n\n会话将收起到底部「已归档」区，可随时恢复。": "? The session will be collapsed into the Archived section at the bottom; you can restore it anytime.",
    "归档会话": "Archive Session",
    "归档": "Archive",
    "构建工作流": "Build Workflow",
    "构建工作流（选择生成技能 · 填写要求）":
      "Build Workflow (pick a generation skill · fill in requirements)",
    "选择要使用的工具（工作流生成类技能），并填写要求。确认后将新建一个绑定当前画布的独立会话在其中执行（不使用画布助手）。":
      "Pick the tool (a workflow-generation skill) and describe what you need. On confirm, a new standalone session bound to this canvas will run it (the canvas assistant stays untouched).",
    "工具（工作流生成技能）": "Tool (workflow-generation skill)",
    "构建要求": "Requirements",
    "开始构建": "Build",
    "目标画布": "Target canvas",
    "仅显示工作流生成类技能": "Only workflow-generation skills",
    " 个可选工具": " tools available",
    "暂无可用技能": "No skills available",
    "请先填写构建要求": "Please fill in the requirements first",
    "构建 · ": "Build · ",
    "已创建构建会话「": "Build session created: ",
    "技能正文读取失败，未发起构建：": "Could not read the skill body, build not started: ",
    "构建会话启动失败：": "Failed to start the build session: ",
    "该画布的构建会话正在执行中：请等待完成或先终止，再发起构建":
      "This canvas already has a build session running — wait for it to finish or stop it before building again",
    "未找到可用的工作流生成技能：请先在 设置 → 技能 安装 generate-workflow":
      "No workflow-generation skill found: install generate-workflow in Settings → Skills first",
    "例如：读取「素材清单」里的条目，逐条生成商品文案与主图提示词，输出 YAML 并保存；输入节点放上方，再给一个控制节点一键重跑……":
      "e.g. read items from “Asset list”, generate copy + a main-image prompt per item, save as YAML; put inputs on top and add a control node for one-click re-run…",
    "Ctrl+Enter 开始构建 · Esc 取消 · 要求写得越具体（输入来源 / 处理步骤 / 输出格式），生成结果越接近预期":
      "Ctrl+Enter to build · Esc to cancel · the more concrete the requirements (inputs / steps / output format), the closer the result",
    /* 构建工作流 · Agent 设定（与开发节点同一套：模型 / 模式 / 思考强度） */
    "Agent 设定（模型 / 模式 / 思考强度）":
      "Agent settings (model / mode / thinking effort)",
  });

  /* 同功能块新绑定会话沿用上次计划：弹窗预填 / 已完成参考 */
  Object.assign(EN, {
    "沿用上次计划": "Carried from previous plan",
    "上一次确认的清单里还有 ": "The previously confirmed list still has ",
    " 项未完成，已原样预填在下方（可就地增删改）":
      " unfinished item(s), prefilled below (edit / add / remove in place)",
    "；已完成的 ": "; the ",
    " 项保留作记录，不会再跑一遍":
      " finished item(s) are kept for reference and won’t run again",
    "已完成参考（上一次计划 · 不会自动续跑）":
      "Finished reference (previous plan · not auto-resumed)",
    "已完成（沿用 · 不重跑）": "Done (carried · won’t re-run)",
    "已跳过（沿用）": "Skipped (carried)",
  });

  /* 分段渲染（段 = seg）：思考段 / 正文输出段 / 工具段的段头与提示文案。
     只增键，不删改上方既有键；段标签一律带尾随空格与「· 」分隔，便于后接字数。 */
  Object.assign(EN, {
    /* 思考摘要行去掉了开头的 ◉（本轮需求）：字数右侧改挂强度进度条，
       这一条只留「思考 · N」的字面量（本轮用户口径：字数后面的「字」也去掉）。
       旧键 "◉ 思考 · " 已无引用，不留在表里。 */
    "思考 · ": "Thinking · ",
    "输出 · ": "Output · ",
    "工具 · ": "Tool · ",
    "🔧 工具 · ": "🔧 Tool · ",
    "本段思考": "This block's thinking",
    "本段输出": "This block's output",
    "思考段": "Thinking block",
    "输出段": "Output block",
    "工具段": "Tool block",
    "分开显示思考与输出": "Show thinking and output separately",
    "思考与输出已分开显示": "Thinking and output are now shown in separate blocks",
    "点击展开 / 收起本段思考": "Click to expand / collapse this thinking block",
    "点击查看本段思考": "Click to view this thinking block",
    "本段思考（模型内部推理，非回复）": "This block is the model's internal reasoning, not the reply",
    /* 思考强度进度条（本轮需求 · 本轮改为对数分格）：条本身不写刻度数字，
       含义放在 tooltip 里（键文案与 app-assist.js 的 DSH_THINK_SCALE_TIP 逐字一致） */
    "刻度：100 · 1千 · 1万 · 10万（对数分格：100 字 = 1 格，10 万字 = 满格）":
      "Scale: 100 · 1k · 10k · 100k (log scale: 100 chars = 1 cell, 100k chars = full)",
  });

  /* 「思考」翻译（右侧小按钮）：用该会话自己的模型（无思考）逐段翻译思考内容；
     会话那一位取不到才回落「默认模型（优先 flash · 无思考）」。
     只增键，不删改上方既有键。 */
  Object.assign(EN, {
    "翻译": "Translate",
    "翻译中…": "Translating…",
    "重试翻译": "Retry translate",
    "译文": "Translation",
    "⚠ 翻译失败": "⚠ Translation failed",
    "翻译失败": "Translation failed",
    "未返回译文": "The model returned no translation",
    "模型未返回译文": "The model returned no translation",
    "复制译文到剪贴板": "Copy the translation to the clipboard",
    "用默认模型（优先 flash · 无思考）翻译这段思考":
      "Translate this thinking with the default model (flash preferred · no thinking)",
    "用该会话自己的模型（无思考）翻译这段思考":
      "Translate this thinking with this session's own model (no thinking)",
    "翻译质量校验未通过（模型仍在输出原文）":
      "Translation check failed (the model is still echoing the source)",
    /* 失败态里摆在译文框里的那句说明（被拒返回的正文由 dshThinkMdHtml 渲染在它下面） */
    "模型没有给出译文，以下是它本次返回的内容（点「重试翻译」会换一只模型再试）":
      "The model returned no translation. Below is what it actually answered this time (Retry translate switches to another model).",
  });

  /* 403「not eligible」（服务商 / 套餐没买到这个模型）时的换模型询问窗：
     翻译小按钮（app-assist.js）与运行重发闸（app-db.js）共用同一批文案。 */
  Object.assign(EN, {
    "换模型": "Switch model",
    "换并重试": "Switch & retry",
    "不换": "Keep it",
    "换一个模型来翻译？将改用：": "Translate with another model? Will use: ",
    "换一个模型重发这一轮？将改用：": "Retry this turn with another model? Will use: ",
    "模型服务返回 403：该模型/套餐未开通（服务商原话：Access to model denied… not eligible）。":
      "The model service returned 403: this model / plan is not provisioned (provider says: Access to model denied… not eligible).",
    "换模型失败：该服务商没有可用的 API Key":
      "Model switch failed: that provider has no usable API key",
    "当前：": "Current: ",
    "原始报文：": "Raw error: ",
    "已改用：": "Now using: ",
  });

  /* ── Remotion 动效视频（应用插件 remotion） ── */
  Object.assign(EN, {
    "Remotion": "Remotion",
    "Remotion 视频": "Remotion video",
    "Remotion 视频（React 动效合成）": "Remotion video (React motion)",
    "Remotion 视频（React 动效合成 · 本地渲染 mp4）":
      "Remotion video (React motion · rendered locally as mp4)",
    "React 动效合成 · 本地渲染 mp4": "React motion · rendered locally as mp4",
    "服务商 / 模型 / 温度": "Provider / model / temperature",
    "生成动效代码并本地渲染视频": "Generate motion code and render video locally",
    "打开 Remotion 控制台（状态 / 安装 / 日志）":
      "Open Remotion console (status / install / logs)",
    "打开控制台安装": "Open console & install",
    "在控制台窗中设置安装目录并安装（npm install，需联网）":
      "Pick an install directory in the console window, then install (npm install, needs network)",
    "⚠ Remotion 插件未安装：请在「插件」中安装后使用本节点":
      "⚠ Remotion plugin is not installed: install it in Plugins first",
    "插件 · Remotion 动效视频：设置安装目录 → 安装（npm install）":
      "Plugins · Remotion video: pick install dir → install (npm install)",
    "描述文本（视频内容描述）": "Description text (video content)",
    "请接入文本节点": "Connect a text node first",
    "视频输出由下游「保存」节点保存（渲染产物在插件安装目录 out/）":
      "Video output is saved by a downstream Save node (render lands in the plugin install dir out/)",
    "时长（秒，1–60）": "Duration (sec, 1–60)",
    "帧率（fps，1–60）": "Frame rate (fps, 1–60)",
    "分辨率": "Resolution",
    "渲染中 ": "Rendering ",
    "处理中…": "Processing…",
    "描述文本 → LLM 动效合成 → 本地渲染 mp4":
      "Description → LLM motion composition → local mp4 render",
    "LLM 生成动效代码…": "LLM writing motion code…",
    "LLM 未返回动效代码": "LLM returned no motion code",
    "渲染视频…": "Rendering video…",
    "渲染失败": "Render failed",
    "渲染完成但未返回输出路径": "Render finished but no output path returned",
    "已取消 Remotion 渲染": "Remotion render cancelled",
    /* ── Remotion 节点 ↔ 智能会话：会话按钮 / toast / 过程记录 ── */
    "查看生成过程 / 编辑迭代（打开绑定会话）":
      "View the generation process / edit iterations (open the bound session)",
    "已打开会话：可查看过程与编辑迭代":
      "Session opened: view the process and edit iterations here",
    "上次生成完成：视频已输出到 ":
      "Last generation done: video saved to ",
    "上次生成失败：": "Last generation failed: ",
    "上次生成已取消": "Last generation cancelled",
    "生成的动效代码（TSX，可在会话中编辑迭代）：":
      "Generated motion code (TSX — editable & iterable in the session): ",
    "Remotion 描述文本输入端子为端口 1": "Remotion description port is port 1",
    "Remotion 描述端子需要文本来源": "Remotion description port needs a text source",
    "Remotion 控制输入端子为端口 0": "Remotion control port is port 0",
    "Remotion 插件未就绪（请先在插件中安装）":
      "Remotion plugin not ready (install it in Plugins first)",
    "Remotion 插件尚未安装或未就绪（请先在「插件 · Remotion 动效视频」中安装）":
      "Remotion plugin is not installed or not ready (install it in Plugins · Remotion video first)",
    "请为下面这段视频描述编写一个完整的 Remotion Composition.tsx 文件（React 动效合成）。\n":
      "Write a complete Remotion Composition.tsx file (React motion composition) for the video description below.\n",
    "视频描述：": "Video description: ",
    "输出要求（必须全部满足）：": "Requirements (all must be met):",
    "只输出一个完整的 TypeScript 源文件，不要解释、不要 Markdown 代码围栏，文件内容从 import 开始到文件末尾。":
      "Output only one complete TypeScript source file: no explanations, no Markdown fences; the file starts at the import and ends at the last line.",
    "仅允许从 \"remotion\" 和 \"react\" 导入（例如 react 的 useState/useMemo，remotion 的 AbsoluteFill/useCurrentFrame/useVideoConfig/interpolate/spring/Sequence/Img/Audio/Easing 等）；禁止导入任何其它 npm 包。":
      "Import only from \"remotion\" and \"react\" (e.g. useState/useMemo from react; AbsoluteFill/useCurrentFrame/useVideoConfig/interpolate/spring/Sequence/Img/Audio/Easing from remotion); no other npm packages.",
    "导出组件名必须是 Main（export const Main: React.FC = ...），并使用 AbsoluteFill 作为根容器。":
      "The exported component must be named Main (export const Main: React.FC = ...) with AbsoluteFill as the root container.",
    "必须使用 useVideoConfig() 读取 width/height/fps/durationInFrames，不要硬编码视频尺寸与总帧数。":
      "Read width/height/fps/durationInFrames via useVideoConfig(); never hard-code dimensions or total frames.",
    "时长按 ": "Timing: ",
    " 秒 × ": " seconds × ",
    " fps 设计动画节奏；动效要连贯自然（淡入淡出 / 位移 / 缩放 / 颜色过渡至少两种），内容贴合描述，文字用中文。":
      " fps; animate with at least two smooth effects (fade, translate, scale, color transitions), content should match the description, text in Chinese.",
    "所有样式用内联 style 对象（style={{...}}），不要 CSS 文件、不要 class 选择器；颜色用十六进制。":
      "Use inline style objects (style={{...}}) only — no CSS files, no class selectors; colors in hex.",
    "代码必须可被 TypeScript 直接编译（宽松配置下），不要使用未定义变量，不要在顶层执行副作用。":
      "The code must compile under loose TypeScript config: no undefined variables, no top-level side effects.",
    "interpolate 的 inputRange 关键帧数组必须严格递增且元素不重复（从小到大，如 [0,20,60]）；在 map / 循环里按 i 计算关键帧时，后一个帧号必须严格大于前一个（可用 Math.max 兜底），否则渲染会直接失败。":
      "The interpolate() inputRange keyframe array must be strictly increasing with no duplicate frames (e.g. [0,20,60]); when keyframes are computed from i inside map/loops, each later frame must be strictly greater than the previous one (use Math.max as a floor) — otherwise rendering fails.",
    "Remotion API 速查：": "Remotion API cheat sheet:",
    "当前帧号": "current frame number",
    "数值插值（inputRange 必须严格递增、元素不重复）":
      "numeric interpolation (inputRange must be strictly increasing, no duplicate frames)",
    "弹性动画 0→1": "spring animation 0→1",
    "子序列延迟": "delayed sub-sequence",
    "图像 / 音频（本任务不提供外部资源，可不使用）":
      "image / audio (no external assets in this task; optional)",
    "画面尺寸 ": "Canvas size ",
    "参考它设计字号与元素布局（可用百分比 / 相对计算）。":
      "Use it to size fonts and layout elements (percentages / relative math are fine).",
  });

  /* ── Remotion 固化改造：构建 / 试渲染 / 源码编辑器 / 契约报错 ── */
  Object.assign(EN, {
    "构建报错：": "Build error: ",
    "试渲染报错：": "Test render error: ",
    "固化于 ": "Frozen at ",
    " 个文件 · ": " files · ",
    " 颗端子": " ports",
    "构建（Agent 写工程）": "Build (agent writes the project)",
    "按需求让 Agent 写 Remotion 工程，短试渲染通过后固化成脚本（之后运行不再依赖模型）": "Have the agent write a Remotion project from the brief; once the short test render passes it is frozen into a script (runs no longer touch a model)",
    "重新构建": "Rebuild",
    "忽略现有源码，从需求重新写一版工程（旧源码在失败时保留）": "Rewrite the project from the brief, ignoring the current source (the old source is kept if it fails)",
    "试渲染": "Test render",
    "用现有源码渲染 ≤2 秒验证能不能跑通（不占音视频锁，产物即弃）": "Render ≤2 s with the current source to prove it runs (does not take the audio/video lock, output is discarded)",
    "还没有工程源码：先点「构建」": "No project source yet: click Build first",
    "试渲染失败": "Test render failed",
    "试渲染通过": "Test render passed",
    "校验源码": "Check source",
    "只做静态检查（导入白名单 / 入口 Main / 契约），不渲染": "Static checks only (import whitelist / entry Main / contract), no rendering",
    "校验通过：": "Check passed: ",
    "校验失败：": "Check failed: ",
    "还没有工程源码。先在上面写需求点「构建」；Agent 写完并经试渲染验证后会固化在这里，之后可手改。": "No project source yet. Write the brief above and click Build; once the agent's project passes the test render it is frozen here and you can edit it by hand.",
    "新文件名（相对 src/，例如 components/Title.tsx）": "New file name (relative to src/, e.g. components/Title.tsx)",
    "工程文件都放在 src/ 下，入口固定 Composition.tsx（必须导出 Main 与 inputs 契约）": "All project files live under src/; the entry is always Composition.tsx and must export Main plus the inputs contract",
    "保存并校验": "Save & check",
    "写回节点并做静态检查（端子契约会按 inputs 重算；已消失的端子接线会被断开）": "Write back to the node and run the static check (ports are recomputed from inputs; wires on ports that disappeared are dropped)",
    "已保存：": "Saved: ",
    "；断开 ": "; dropped ",
    " 条失效接线": " dead wire(s)",
    "静态检查未通过：": "Static check failed: ",
    "新增文件": "Add file",
    "请填文件名": "Please enter a file name",
    "文件名要有后缀（.tsx / .ts / .css / .json …）": "The file name needs an extension (.tsx / .ts / .css / .json …)",
    "删除该文件": "Delete this file",
    "入口文件 Composition.tsx 不能删": "The entry file Composition.tsx cannot be deleted",
    "端子契约：": "Input contract: ",
    "已固化": "Frozen",
    "未固化": "Not frozen",
    " 端子 · ": " ports · ",
    "功能说明 / 构建 / 构建 Agent / 源码 / 渲染": "Description / build / build agent / source / render",
    "功能说明（与构建无关）": "Description (nothing to do with building)",
    "功能说明": "Description",
    "这个节点是干什么的、什么场景复用它（只作说明，不给 Agent 读；要写构建需求请点下面的「构建…」）": "What this node is for, in which scenes you reuse it (description only — the agent does not read it; to write a build brief use Build… below)",
    "纯说明字段：构建 Agent 与运行期都不读它。画面尺寸 / fps / 时长按下面「渲染」设置；素材由端子注入。": "Pure description: neither the build agent nor the run reads it. Size / fps / duration follow the Render section below; media comes in through the ports.",
    "构建…": "Build…",
    "打开构建弹窗：填这次构建的需求，Agent 写 Remotion 工程，短试渲染通过后固化成脚本": "Open the build dialog: write this build's brief, the agent writes the Remotion project, and once the test render passes it is frozen into a script",
    "构建 / 验证": "Build / verify",
    "构建 Agent 的模型": "Build agent model",
    "源码（固化工程）": "Source (frozen project)",
    "已固化：": "Frozen: ",
    " 颗端子 · 运行只走脚本渲染": " ports · runs are pure script renders",
    "构建": "Build",
    "已固化 → 脚本渲染 mp4": "Frozen → script render to mp4",
    "构建 Remotion 工程": "Build the Remotion project",
    "已有固化工程：默认在它上面迭代，Agent 只改必要的文件。": "A frozen project already exists: by default the agent iterates on it and only touches the files it must.",
    "还没有工程：Agent 会按这段构建需求写出一份可本地渲染的 Remotion 工程。": "No project yet: the agent writes a locally renderable Remotion project from this brief.",
    "构建需求（这次要让 Agent 做出什么视频）": "Build brief (what the agent should make this time)",
    "画面、节奏、文字、素材怎么用…（只用于构建；节点的「功能说明」不会发给 Agent）": "Visuals, pacing, on-screen text, how the media is used… (build only; the node's description is not sent to the agent)",
    "构建需求不能为空：先写清楚要做什么，再开始构建": "The build brief cannot be empty: say what to make first, then build",
    "忽略现有源码，从头重建（不勾 = 在现有源码上迭代）": "Ignore the existing source, rebuild from scratch (unchecked = iterate on the existing source)",
    "忽略现有源码，从头重建（当前还没有源码，勾不勾都一样）": "Ignore the existing source, rebuild from scratch (no source yet, so this changes nothing)",
    "构建会调用一次构建 Agent，并做静态校验 + 短试渲染验证；通过后固化成脚本，之后运行不再调模型。": "Building runs the build agent once, then a static check and a short test render; once it passes the project is frozen into a script and later runs never call a model.",
    "开始构建": "Start building",
    "请先点「构建」，在弹窗里填写构建需求，再开始构建": "Click Build first, write the build brief in the dialog, then start building",
    "请先点「构建」把工程固化下来，或接入素材 / 语音 / 台词再运行": "Click Build to freeze a project first, or wire media / voice / lines before running",
    "构建弹窗不可用（界面脚本未就绪）": "The build dialog is unavailable (UI script not ready)",
    "内置版面：准备素材…": "Built-in layout: preparing media…",
    "复用工程源码：渲染中…": "Reusing the frozen project source: rendering…",
    "功能说明（只描述这个节点做什么 · 构建不读它）": "Description (what this node does · not read by the build)",
    "这个节点是干什么的：给谁看、什么场景复用…（只作说明；要构建请点下方「构建」，在弹窗里写构建需求）": "What this node is for: who watches it, in which scenes you reuse it… (description only; to build, click Build below and write the brief in the dialog)",
    "未固化：点「构建」写出工程并固化成脚本后才能按脚本运行": "Not frozen: click Build to write the project and freeze it into a script; only then can it run",
    "未固化：先点「构建」写出工程 → 之后按脚本渲染 mp4": "Not frozen: click Build to write the project first → afterwards it renders mp4 from the script",
    "打开构建弹窗，填写构建需求 → Agent 写 Remotion 工程并短试渲染验证 → 固化成脚本": "Open the build dialog, write the brief → the agent writes the Remotion project and test-renders it → freeze it into a script",
    "inputs 契约的方括号没有闭合": "The inputs contract's brackets are never closed",
    "端子契约解析失败：": "Failed to parse the input contract: ",
    "端子契约 inputs 必须是一个数组": "The inputs contract must be an array",
    "契约里有一项不是对象，已忽略": "One contract entry is not an object and was ignored",
    "契约项的 key 不合法（须是标识符）：": "Illegal contract key (must be an identifier): ",
    "契约 key 重复，只保留第一项：": "Duplicate contract key, keeping only the first: ",
    "契约项「": "Contract entry “",
    "」的 kind 不认识，按 text 处理：": "” has an unknown kind; treating it as text: ",
    "还没有源码：先点「构建」让 agent 生成，或在设置里粘贴代码": "No source yet: click Build to let the agent write one, or paste code in the settings window",
    "入口文件缺失：": "Entry file missing: ",
    " 里有不允许的 import：": " contains a disallowed import: ",
    "（只允许 react / remotion 与工程内的相对文件）": " (only react / remotion and project-relative files are allowed)",
    "入口没有导出 Main 组件（export const Main = ...）": "The entry does not export a Main component (export const Main = ...)",
    "源码里没有 export const inputs 契约：端子不会自动生成（只有控制口）": "The source declares no `export const inputs` contract: no data ports are generated (control port only)",
    "上一轮构建的合成代码没通过验证，请修好它（只改必要的文件，别推倒重写）。": "The previous build did not pass verification — fix it (touch only the files that need changing; do not start over).",
    "验证报错：": "Verification error: ",
    "你是 MTNode 里 Remotion 视频节点的构建器。按下面的需求，写出一份**可本地渲染**的 Remotion React 工程。": "You build projects for the Remotion video node in MTNode. From the brief below, write a Remotion React project that **renders locally**.",
    "需求：": "Brief: ",
    "工程目录（用文件工具直接写入这里，不要写到别处）：": "Project directory (write here with the file tools; nowhere else): ",
    "硬约束（必须全部满足）：": "Hard constraints (all of them):",
    "入口是 src/Composition.tsx，必须 `export const Main`（React 组件），根容器用 <AbsoluteFill>，不要包 <Composition>。": "The entry is src/Composition.tsx and must `export const Main` (a React component) with <AbsoluteFill> as the root container; do not wrap <Composition>.",
    "可以拆成多个文件（相对 import，例如 ./components/Title），文件都放在 src/ 下；只允许 import \"react\" / \"remotion\" / 工程内相对文件，禁止任何其它 npm 包（不许 npm install）。": "Feel free to split it into several files (relative imports such as ./components/Title), all under src/; only import \"react\" / \"remotion\" / project-relative files — no other npm package (no npm install).",
    "在入口里声明端子契约，宿主据此自动生成节点端子：": "Declare the input contract in the entry; the host derives the node ports from it:",
    "kind 只能是 image / audio / video / text / number / boolean / json；list: true = 这颗端子可接多路（值变成数组）；key 就是组件的 props 键。": "kind is one of image / audio / video / text / number / boolean / json; list: true means the port accepts several wires (the value becomes an array); key is the component's prop name.",
    "组件签名写成 `export const Main: React.FC<Props> = (props) => ...`，Props 与契约一一对应；缺省值要能兜住（没接线时也要能渲染）。": "Type the component as `export const Main: React.FC<Props> = (props) => ...` with Props matching the contract one-to-one; every prop needs a usable default so it renders with nothing wired.",
    " 秒；用 useVideoConfig() 读 width/height/fps/durationInFrames，不要硬编码总帧数，动画按帧插值。": " seconds; read width/height/fps/durationInFrames from useVideoConfig(), never hard-code the frame count, and interpolate animations by frame.",
    "素材 props 的取值约定（宿主注入）：image 收到 data URL 字符串，直接 <Img src={v}/>；audio / video 收到 public/ 下的裸文件名，必须用 remotion 的 staticFile(v) 包一层再给 <Audio>/<OffthreadVideo>；数组端子收到字符串数组。": "How media props arrive (injected by the host): image gets a data URL string, use it directly with <Img src={v}/>; audio / video get a bare file name inside public/ and must go through remotion's staticFile(v) before <Audio>/<OffthreadVideo>; list ports get an array of strings.",
    "interpolate 的 inputRange 必须严格递增且不重复；循环里按 i 算帧号时用 Math.max 兜底。": "interpolate() inputRange must be strictly increasing with no duplicates; when frame numbers come from i inside a loop, floor them with Math.max.",
    "样式用内联 style 对象；文字默认中文。": "Use inline style objects; on-screen text is Chinese by default.",
    "不要跑渲染、不要改工程目录以外的文件、不要写 package.json。": "Do not start renders, do not touch files outside the project directory, and do not write package.json.",
    "下面是当前已有的工程源码（迭代时在此基础上改）：": "The current project source is below (iterate on it):",
    "完成后用一两句话说明你改了哪些文件即可，代码本身写进文件，不要贴在回复里。": "When done, just say in one or two sentences which files you changed; write the code into the files, do not paste it into the reply.",
    "Remotion 构建需要画布工作目录：先在顶栏「工作目录」选一个文件夹": "Remotion build needs a canvas workspace: pick a folder in the top bar's Workspace first",
    "请先在描述框里写需求（构建提示词），再点「构建」": "Write the brief in the description box first, then click Build",
    "本机 Agent 网关不可用（设置 · Agent / DSH 里检查）": "The local agent gateway is unavailable (check Settings · Agent / DSH)",
    "构建中：agent 正在写工程…": "Building: the agent is writing the project…",
    "构建中：第 ": "Building: round ",
    " 轮，agent 正在按报错修复…": " — the agent is fixing the reported errors…",
    "你是 Remotion 动效工程构建器，只负责在给定目录里写 React 源码文件。": "You are a Remotion project builder: your only job is to write React source files into the given directory.",
    "agent 没有写出任何源码文件（构建目录：": "The agent wrote no source files (build directory: ",
    "构建中：短试渲染验证…": "Building: running the short verification render…",
    "试渲染失败（没有返回原因）": "Test render failed (no reason returned)",
    "构建失败：": "Build failed: ",
    "构建失败（已保留上一版源码）": "Build failed (the previous working source was kept)",
    "；已断开 ": "; dropped ",
    " 条契约里已不存在的接线": " wire(s) on ports that no longer exist",
    "构建完成并已固化，运行只走脚本渲染": "Build complete and frozen — runs are now pure script renders",
    "试渲染没有返回结果": "The test render returned no result",
    "请填写描述，或接入视频 / 语音 / 台词": "Write a description, or wire in footage / voice / dialogue",
    "已固化：脚本渲染中…": "Frozen: script rendering…",
    "复用包内合成代码（描述未变），直接渲染…": "Reusing the composition code bundled with the workflow (description unchanged) — rendering…",
    "已按新描述重生成合成代码，渲染视频…": "Regenerated the composition code for the new description — rendering…",
    " · 本次是现场生成，建议点「构建」固化成脚本（之后运行不再依赖模型）": " · this run generated the code live; click Build to freeze it into a script (later runs no longer touch a model)",
    "生成完成：视频已输出到 ": "Done: video saved to ",
    "生成的动效代码（TSX）：": "Generated motion code (TSX): ",
    /* remotion 工程源码 / 端子契约从画布编辑接口写入（applyRemotionSourcePatch 的回执） */
    "remotionFiles 需是 { \"文件路径\": \"源码\" } 对象（路径相对 src/）": "remotionFiles must be an object mapping { \"file path\": \"source\" } (paths relative to src/)",
    "工程文件路径不合法（须是相对 src/ 的路径，不许 ../ 越界）：": "Illegal project file path (must be relative to src/, no ../ escapes): ",
    "工程文件内容必须是字符串：": "Project file contents must be a string: ",
    "remotionFiles 是空对象，未写入工程源码": "remotionFiles is an empty object; no project source was written",
    "工程源码静态校验未通过：": "Project source failed the static check: ",
    "源码已写入，但端子契约保持上一版（修好源码后重写一次 remotionFiles，或在设置里「保存并校验」）": "The source was saved, but the port contract stays on the previous version (fix the source and write remotionFiles again, or use Save & check in the settings window)",
    "契约里已不存在的接线已断开：{n} 条": "{n} wire(s) on ports that no longer exist were dropped",
    "remotionInputs 需是契约数组 [{key,kind,label,list,required,default}]": "remotionInputs must be a contract array [{key,kind,label,list,required,default}]",
    "同时给了 tsx 与 remotionFiles，已按 remotionFiles（多文件工程）优先": "Both tsx and remotionFiles were given; remotionFiles (the multi-file project) wins",
  });

  /* ── 交互卡片（提问 / 审批）的来源标注 + 「稍后」出口 ── */
  Object.assign(EN, {
    "来自：": "From: ",
    "智能节点「{n}」· {w}": "Agent node “{n}” · {w}",
    "智能节点「{n}」": "Agent node “{n}”",
    "开发/细化会话「{n}」": "Dev / refine session “{n}”",
    "功能块「{n}」的建议": "Suggestion for module “{n}”",
    "功能块「{n}」的问询": "Inquiry to module “{n}”",
    "稍后（终止本轮）": "Later (stop this run)",
    "先不回答：终止发起这张卡片的这一轮运行":
      "Answer later: stops the run that raised this card",
    "已稍后处理：本轮已终止": "Deferred — this run was stopped",
    "该询问已失效（发起轮已结束）":
      "This prompt is no longer live (the run that asked has ended)",
    /* 宿主确认框（画布修改 / 危险操作）绑定发起轮次后的自动撤框文案 */
    "发起轮已结束，未执行": "The run that asked has ended — nothing was executed",
    "画布操作已失效（发起轮已结束），未执行":
      "Canvas action is no longer live (the run that asked has ended) — nothing was executed",
    "画布修改询问已自动关闭（发起轮已结束），未执行":
      "Canvas edit prompt auto-dismissed (the run that asked has ended) — nothing was executed",
    "发起该请求的运行结束后，此确认框会自动消失。":
      "This dialog closes on its own once the run that requested it has ended.",
  });

  /* ── 交互卡片的「中断任务」出口（卡片按钮 + 面板头部全部中断） ── */
  Object.assign(EN, {
    "中断任务": "Interrupt task",
    "中断：撤掉本轮全部询问并终止这一轮，模型侧收到「已中断」失败回执（不同于「稍后」）":
      "Interrupt: clears every prompt from this run and stops it — the model gets an explicit “interrupted” failure instead of an answer (unlike “Later”)",
    "已中断该询问": "Prompt interrupted",
    "已中断任务：本轮已终止": "Task interrupted — this run was stopped",
    "全部中断": "Interrupt all",
    "中断所有在途运行并撤掉它们的全部询问卡片":
      "Interrupt every in-flight run and dismiss all of their prompts",
    "已中断全部在途任务（{n} 轮）": "Interrupted all in-flight runs ({n})",
    /* 询问窗可拖：头部是拖拽手柄，拖到窗口底部 = 收进底栏那一条 */
    "按住头部拖动这只窗（拖到底部 = 收进底栏）；双击回到默认位置":
      "Drag this window by its header (drag to the bottom = dock into the status bar); double-click the header to reset its position",
    "已收进底栏：点一下展开，拖回画布上方即恢复":
      "Docked in the status bar — click to expand, or drag it back up over the canvas",
  });

  /* ── 询问卡的「📋 总结」区（本次开发需求）───────────────────────────────
     拷问 / 询问流程的收尾确认卡把整份共识写在 question 里：首行是题面，其余按
     Markdown 渲染进这块带小标题的区块（限高内滚 + 复制源码）。 */
  Object.assign(EN, {
    "📋 总结": "📋 Summary",
    "复制总结 Markdown": "Copy summary Markdown",
    "把这一段总结的 Markdown 原文（渲染前的源码）复制到剪贴板":
      "Copy this summary's Markdown source (before rendering) to the clipboard",
    "已复制总结 Markdown": "Summary Markdown copied",
  });

  /* ── 删除画布安全（锁定目标 · 后台写入互斥 · 回收站软删）───────────────
     删除任何画布都只影响打开弹窗时锁定的那一张，其余画布不会被牵连。 */
  Object.assign(EN, {
    /* 前台画布锁：后台换画布写入期间禁止删除 */
    "智能体正在后台写入画布，请稍候":
      "An agent is writing to a canvas in the background — please wait a moment",
    "当前画布已切换，本框只删除打开时锁定的画布，请重新发起删除":
      "The current canvas has switched. This dialog only deletes the canvas that was locked when it opened — start the deletion again.",
    "读取画布列表失败：": "Failed to read the canvas list: ",
    "画布已不存在，可能已被删除：":
      "Canvas no longer exists — it may already have been deleted: ",
    /* 删除确认弹窗正文（分段拼接：名称 + id + 节点数） */
    "</b>（id <code>": "</b> (id <code>",
    "</code> · 节点 <b>": "</code> · nodes <b>",
    "</b> 个）及其全部本地数据文件（含节点图像资产）。此操作不可恢复。":
      "</b>), together with all of its local data files (including node image assets). This cannot be undone.",
    "请先核对上面的 id 与节点数，确认要删的就是它。":
      "Check the id and node count above first — make sure that is the canvas you mean.",
    /* 删除结果与落点 */
    "删除被拒绝：": "Delete rejected: ",
    "主进程未返回删除结果": "the main process returned no deletion result",
    "画布已删除，已切换到：": "Canvas deleted; switched to: ",
    /* 智能体侧删除入口（受限范围 / 必须显式指定） */
    "当前会话没有绑定画布，无法删除":
      "This session has no bound canvas, so nothing can be deleted",
    "缺少 workflow：请显式指定要删除的画布（id 或名称）。为避免误删，全局范围不会默认删除「当前画布」。":
      "Missing workflow: specify the canvas to delete (id or name). To prevent mis-deletion, the global scope never deletes “the current canvas” by default.",
    "缺少 workflow：请显式指定要删除的画布（id 或名称）。":
      "Missing workflow: specify the canvas to delete (id or name).",
    "删除目标与锁定的画布不一致，已中止：":
      "The delete target differs from the locked canvas — aborted: ",
    "删除目标与确认框里的画布不一致，已中止，请重新发起删除。":
      "The delete target differs from the canvas in the confirmation dialog — aborted. Start the deletion again.",
    "画布名称在确认期间已变化，已中止，请重新确认后删除。":
      "The canvas name changed while you were confirming — aborted. Confirm again, then delete.",
    /* 危险操作确认框摘要（名称 + id + 节点数 + 回收站说明） */
    "未指定画布": "no canvas specified",
    "将删除画布": "Will delete canvas ",
    "（id ": " (id ",
    " · 节点 ": " · nodes ",
    " 个），仅影响这一个画布。":
      "), and it affects this canvas only.",
    "无法定位要删除的画布：": "Cannot locate the canvas to delete: ",
    "画布文件与其图像资产会移入本机回收站目录（%APPDATA%\\pipeline-console\\trash），不会静默物理删除。":
      "The canvas file and its image assets are moved into the local trash folder (%APPDATA%\\pipeline-console\\trash) — nothing is deleted outright.",
    /* 主进程 workflow:delete 的校验与回收站文案（错误原样回传给界面与模型） */
    "非法工作流 id": "Invalid workflow id",
    "删除目标不在画布数据目录内，已拒绝":
      "The delete target lies outside the canvas data folder — rejected",
    "画布文件无法读取，已拒绝删除（请手动检查 save 目录）":
      "The canvas file cannot be read — deletion rejected (check the save folder manually)",
    "画布文件内容异常，已拒绝删除（请手动检查 save 目录）":
      "The canvas file looks malformed — deletion rejected (check the save folder manually)",
    "画布校验不一致，已拒绝删除：磁盘上是":
      "Canvas check failed — deletion rejected. On disk it is",
    "，请求要删的是": " · requested for deletion:",
    "回收站目标路径越界，已拒绝":
      "The trash destination path escapes the data folder — rejected",
    "无法创建回收站目录，画布未删除：":
      "Cannot create the trash folder, canvas not deleted: ",
    "回收站复制校验不一致，画布未删除":
      "Copy verification against the trash folder failed, canvas not deleted",
    "画布已复制到回收站，但源文件被占用无法移除；请关闭占用后重试：":
      "The canvas was copied to the trash folder, but the source is locked and could not be removed — close whatever holds it and retry: ",
    "移入回收站失败，画布未删除：":
      "Moving to the trash folder failed, canvas not deleted: ",
    /* 删画布时「连项目文件夹一起删」（可选项，默认不删；进系统回收站） */
    "同时删除项目文件夹内容": "Also delete the project folder contents",
    "勾选后整个文件夹移入系统回收站（可在资源管理器还原）；不勾则只删画布，文件夹原样保留。":
      "When checked, the whole folder goes to the system recycle bin (restorable in File Explorer); when unchecked only the canvas is deleted and the folder is left untouched.",
    "项目文件夹已一并移入系统回收站（可在资源管理器还原）：":
      "The project folder was moved to the system recycle bin too (restorable in File Explorer): ",
    "这个画布没有设置项目文件夹，没有可一起删除的目录":
      "This canvas has no project folder set, so there is no folder to delete with it",
    "项目文件夹不是绝对路径，已拒绝删除：":
      "The project folder is not an absolute path — deletion rejected: ",
    "项目文件夹不存在或已不是文件夹，已拒绝删除：":
      "The project folder does not exist or is no longer a folder — deletion rejected: ",
    "项目文件夹指向磁盘根目录，已拒绝删除：":
      "The project folder points at a drive root — deletion rejected: ",
    "项目文件夹是受保护的位置（应用目录 / 数据目录 / 用户目录 / 系统目录）或它们的上级/内部，已拒绝删除：":
      "The project folder is a protected location (app folder / data folder / user folder / system folder) or above/inside one — deletion rejected: ",
    "项目文件夹在确认期间已变化，已拒绝删除：磁盘上是":
      "The project folder changed while you were confirming — deletion rejected. On disk it is",
    "，请求删的是": " · requested for deletion:",
    "项目文件夹没能移入系统回收站，画布未删除（请关闭占用它的程序后重试）：":
      "The project folder could not be moved to the system recycle bin, canvas not deleted (close whatever holds it and retry): ",
    "（可以取消勾选「同时删除项目文件夹内容」，只删画布）":
      " (you can uncheck “Also delete the project folder contents” and delete only the canvas)",
    "（注意：项目文件夹已先移入系统回收站，可在资源管理器还原）":
      " (note: the project folder was already moved to the system recycle bin — restorable in File Explorer)",
  });

  /* ── 泛用「文件节点」（上传任意文件 → 自动转为对应输入节点） · 文本导入的两道警告 ── */
  Object.assign(EN, {
    "文件节点（上传任意文件 · 自动转为对应节点）":
      "File node (upload any file · auto-converts to the matching node)",
    "上传文件（任意类型 · 自动转为对应节点）":
      "Upload a file (any type · auto-converts to the matching node)",
    音频节点: "Audio Node",
    视频节点: "Video Node",
    "转换为输入节点": "Convert to input node",
    "手动更改类型：点击直接转换成对应的输入节点":
      "Change type manually: click to convert straight into the matching input node",
    "转换为": "Convert to ",
    "从本机选一个任意类型的文件 · 按文件类型自动转为文本 / 图像 / 音频 / 视频节点":
      "Pick any file from this machine · its type decides whether this becomes a text / image / audio / video node",
    "右键本节点 · 可先手动指定要转成哪种输入节点":
      "Right-click this node to pick the target node type first",
    "也可点上方按钮或右键本节点 · 手动指定要转成哪种输入节点":
      "Or click the mini buttons on the header bar / right-click this node to pick the target input node type",
    "文件节点逻辑未就绪（app.js）": "File node logic not loaded (app.js)",
    "无法识别「{name}」的类型，未做转换":
      "Cannot recognize the type of “{name}” · nothing was converted",
    /* 解析不出来 → 仅保留路径（节点不转换，下游引用到的就是这段路径） */
    "「{name}」解析不出文本，只保留文件路径（下游可引用该路径触发工具）":
      "No text could be parsed from “{name}” — only the file path is kept (downstream can reference that path to trigger a tool)",
    "解析不出文本 · 仅保留文件路径，下游引用到的就是这段路径":
      "Not parseable as text · only the file path is kept — that path is exactly what downstream references",
    "PDF 原样保留（不解析成文本）· 下游引用到的就是这段路径":
      "PDF kept as-is (not converted to text) · that path is exactly what downstream references",
    重新选择文件: "Choose another file",
    "已转为「{t}」：{name}": "Converted to “{t}”: {name}",
    "已转为「{t}」": "Converted to “{t}”",
    上传文件: "Upload a file",
    "文件节点：先上传一个文件，应用会按文件类型自动把它变成对应的输入节点。":
      "File node: upload a file first, and the app turns it into the matching input node by file type.",
    上传: "Upload",
    "文件大于 1 MB": "File larger than 1 MB",
    仍要导入: "Import anyway",
    "无法解析该文件": "This file cannot be parsed",
    "「{name}」有 {size}，超过建议的 {limit}：文本节点正文太长会拖慢画布与预览，也很可能一口超出下游模型的上下文。仍要整个导入吗？":
      "“{name}” is {size}, above the recommended {limit}: a very long text body slows down the canvas and preview, and will likely blow past the downstream model's context. Import it in full anyway?",
    "「{name}」解析不出文本内容：它看起来是二进制文件（压缩包 / Office / 可执行程序…），或编码不是 UTF-8。导进文本节点只会得到一串乱码 —— 图片 / 音频 / 视频请改用对应的输入节点，其它格式先另存为文本。仍要导入吗？":
      "No readable text could be parsed from “{name}”: it looks like a binary file (archive / Office / executable…), or it isn't UTF-8. Importing it into a text node only yields mojibake — use the matching image / audio / video node instead, or save other formats as text first. Import anyway?",
  });

  /* ── 音频 / 视频输入节点（选择文件 · 输出该文件的 URL） ── */
  Object.assign(EN, {
    视频: "Video",
    "音频节点（选择文件 · 输出 URL）": "Audio node (pick a file · outputs its URL)",
    "视频节点（选择文件 · 输出 URL）": "Video node (pick a file · outputs its URL)",
    "音频输入（音频输出 + 转写输出）": "Audio input (audio output + transcript output)",
    "视频输入（视频输出 + 转写输出）": "Video input (video output + transcript output)",
    "选择音频（输入节点）": "Choose audio (input node)",
    "选择视频（输入节点）": "Choose video (input node)",
    选择音频: "Choose audio",
    选择视频: "Choose video",
    未选择音频: "No audio selected",
    未选择视频: "No video selected",
    "点击此处选择，或直接把媒体文件拖到本节点":
      "Click here to choose, or drop a media file onto this node",
    "未绑定音频文件": "no audio file bound",
    "未绑定视频文件": "no video file bound",
    "已继承上游输入（只读）": "inherited from upstream input (read-only)",
    "继承上游输入（只读）": "inherited from upstream input (read-only)",
    "等待上游音频（已继承输入）": "waiting for upstream audio (input inherited)",
    "等待上游视频（已继承输入）": "waiting for upstream video (input inherited)",
    "继承：等待上游音频": "inherited: waiting for upstream audio",
    "继承：等待上游视频": "inherited: waiting for upstream video",
    "继承上游输入（只读）：内容取自接进来的那条线，拔线即恢复本节点自己的文件":
      "Inherited from upstream input (read-only): content comes from the connected wire; disconnect it to restore this node's own file",
    点击在文件夹中显示: "click to reveal in folder",
    "文件不存在或本机播放器无法解码该格式":
      "File is missing, or the local player cannot decode this format",
    "点击此处可更换文件；也可直接把媒体文件拖到本节点":
      "Click here to change the file; you can also drop a media file onto this node",
    "输出 URL": "outputs a URL",
    "输出该文件的 URL": "outputs this file's URL",
    "音频输入 · 音频输出 + 转写输出": "Audio input · audio output + transcript output",
    "视频输入 · 视频输出 + 转写输出": "Video input · video output + transcript output",
    /* 音频 / 视频输入节点的**两个固定输出端子**：0 = 音频输出 / 视频输出（该文件的
       file:/// URL）· 1 = 转写输出（该文件的转写文字，本机 SenseVoice；没有转写内容时
       给空文本）。端子徽标 / 悬浮说明 / canvas_get 的 ports 表三处共用这几个词条。 */
    "音频输出": "Audio output",
    "视频输出": "Video output",
    "转写输出": "Transcript output",
    "音频输出：该文件的 URL（file:///… · 可连进媒体参考端子）":
      "Audio output: this file's URL (file:///… · wire it into a media reference slot)",
    "视频输出：该文件的 URL（file:///… · 可连进媒体参考端子）":
      "Video output: this file's URL (file:///… · wire it into a media reference slot)",
    "转写输出：该文件的转写文字（本机 SenseVoice 识别结果 · 没有转写时是空文本）":
      "Transcript output: this file's transcript (local SenseVoice result · empty text when there is no transcript)",
    "选择并预览本机音视频文件：输出端子给出该文件的 file:/// URL，可连进媒体生成节点的参考端子":
      "Chooses and previews a local audio/video file: its output port gives the file's file:/// URL, wire it into a media-generation reference slot",
    "音频已载入输入节点": "Audio loaded into the input node",
    "视频已载入输入节点": "Video loaded into the input node",
    "此节点只接收音频文件（mp3 / wav / ogg…）":
      "This node only accepts audio files (mp3 / wav / ogg…)",
    "此节点只接收视频文件（mp4 / mov / webm…）":
      "This node only accepts video files (mp4 / mov / webm…)",
    "已载入：": "Loaded: ",
  });

  /* 拖外部文件进画布自动建节点（app.js createNodesFromDroppedFiles 与分类 helper） */
  Object.assign(EN, {
    "【功能】外部拖入画布的文件资源：{name}，仅作引用与快速打开，不参与工作流数据流。\n【实现】绝对路径：{path}":
      "【功能】External file dropped onto the canvas: {name}. Reference and quick-open only — it takes no part in the workflow data flow.\n【实现】Absolute path: {path}",
    "（文件过大，未读入内容 {size}）完整文件见：\n{path}":
      "(File too large to load — {size} skipped.) Full file at:\n{path}",
    "…（正文超过 {size}，已截断，完整内容见原文件：\n{path}）":
      "… (text exceeds {size} and was truncated; the full content is in the original file:\n{path})",
    "已创建 {n} 个节点：": "Created {n} node(s): ",
    "{n} 个文件过大，正文已截断": "{n} file(s) were too large — text truncated",
    "{n} 个文件读不出内容，改为执行节点":
      "{n} file(s) could not be read — turned into Execute nodes",
    "{n} 个文件取不到本机路径，已跳过":
      "{n} file(s) had no local path — skipped",
    创建节点失败: "Failed to create node",
  });
  /* ── 思维精简预设（内部 id 由 sketch 改名为 lean）──────────────────────────
     思考档不再由预设压制：网关已取消按预设压档（旧的 PRESET_EFFORT_CAPS），界面只有
     「标准 / 最强」两档，选什么就按什么跑，所以当年那套「生效档位」文案（chip 后缀 /
     cell tooltip / 弹层标注）连同词条一并删掉，不留死 key。
     档位名与 hint 的唯一真源是 app.js 的 AGENT_PRESETS 表，这里只负责翻译。 */
  Object.assign(EN, {
    "预设 / 模型 / 思考强度": "Preset / Model / Thinking effort",
    /* 旧四档（标准 / PTC / 极简 / 创造）的档位名与说明此前一直没有英文词条——预设菜单与
       设置页都直接 t() 这些串，缺词条时英文界面会漏出中文，本轮一并补齐。 */
    "标准模式": "Standard mode",
    "标准模式（通用档：画布 / 文件 / 内容任务）":
      "Standard mode (general: canvas / file / content tasks)",
    "通用档：画布编排、文件与内容任务兼顾":
      "General preset: canvas orchestration plus file and content tasks, with fuller explanations",
    "PTC 模式": "PTC mode",
    "PTC 模式（写代码 / 改文件 / 跑命令）": "PTC mode (write code / edit files / run commands)",
    "工程档：先读文件再改，改完说明改动与验证方式":
      "Engineering preset: read before editing, then report what changed and how it was verified",
    "极简模式": "Minimal mode",
    "极简模式（默认 · 直奔结果，少解释）":
      "Minimal mode (default — straight to the result, less explaining)",
    "省事档：最少步骤、最少废话，直接给结果":
      "Effort-saving preset: the fewest steps, no filler, just the result",
    "创造模式": "Creative mode",
    "创造模式（自定义 Preset）": "Creative mode (custom preset)",
    "Cordis 插件开发档：遵循 Service / ctx.effect / 类型化事件约定":
      "Cordis plugin-development preset: follows the Service / ctx.effect / typed-event conventions",
    "思维精简": "Lean Thinking",
    "思维精简（思考压成符号骨架：先骨架后干活，最省 token）":
      "Lean Thinking (thinking compressed into a symbolic skeleton: sketch it first, then work — the cheapest on tokens)",
    "思维精简档：思考压成 GOAL / APPROACH / EDGE 符号骨架；思考强度仍按你的设置走":
      "Lean Thinking preset: thinking is compressed into a GOAL / APPROACH / EDGE symbolic skeleton; the thinking level still follows your own setting",
  });
  /* ── 开发节点「Agent 设定」三格弹层（预设 / 模型 / 思考强度 + 就近继承回显）──── */
  Object.assign(EN, {
    "Agent 设定": "Agent settings",
    "Agent 预设": "Agent preset",
    "Agent 预设：": "Agent preset: ",
    "思考强度：": "Thinking effort: ",
    "未选择：本功能块与子功能块的「建议 / 开发 / 细化」跟随默认预设。":
      "Not set: this block and its child blocks follow the default preset for Suggest / Develop / Refine.",
    "未选择：跟随默认思考档（标准）。":
      "Not set: follows the default thinking effort (Standard).",
    "不指定：本功能块与未自行选择的子功能块跟随默认预设。":
      "Unset: this block and child blocks without their own pick follow the default preset.",
    "（继承）": " (inherited)",
    "最强：推理预算最高（更慢、更费 token），不受任何预设影响":
      "Max: the highest reasoning budget (slower, more tokens) — unaffected by any preset",
    "清除本功能块「": "Clear this block's ",
    "」这一格的选择，退回跟随默认（或继承上层）。":
      " pick and fall back to the default (or inherit from the parent block).",
    "标": "Std",
    /* 「强」是共享思考档词汇（AGENT_EFFORT_LABELS）里 xhigh 档的短名（会话 / 助手思考
       强度菜单的「强」档），不再只指开发节点 max 的旧短标：英文按词汇表译为 X-High。 */
    "强": "X-High",
  });
  /* ── 「AI 调用」设定（工具 / 函数节点 · 与开发节点 Agent 设定同一套三格）── */
  Object.assign(EN, {
    "AI 调用": "AI call",
    "AI 调用模型：": "AI call model: ",
    "AI 调用预设：": "AI call preset: ",
    "AI 调用：自动（跟随默认）· 点击选择模型 / 预设 / 思考强度":
      "AI call: Auto (follow default) · click to pick model / preset / thinking effort",
    "AI 调用：": "AI call: ",
    " · 点击修改": " · click to change",
    "（继承自「": " (inherited from \"",
    "」）· 点击为本节点单独选择": "\") · click to pick one for this node",
    "生效范围：": "Scope: ",
    "本工具节点需要借助 AI 时": "whenever this tool node needs AI, it ",
    "本函数节点需要借助 AI 时": "whenever this function node needs AI, it ",
    "本功能块的「建议 / 开发 / 细化」":
      "this block's Suggest / Develop / Refine ",
    "一律按这里的设定调用模型，改动立即生效。":
      "always calls models with the settings below; changes take effect immediately.",
    "未选择：本节点与未自行选择的内部节点跟随默认预设。":
      "Not set: this node and its inner nodes without their own pick follow the default preset.",
    "未选择：本节点需要借助 AI 时跟随默认模型。":
      "Not set: this node follows the default model when it needs AI.",
    "未选择：本节点需要借助 AI 时用设置 · 默认模型里的。":
      "Not set: when this node needs AI it uses the default model from Settings · Default model.",
    "（设置 · 默认模型里的）": " (default model from Settings · Default model)",
    "（设置 · 默认模型里的）· 点击为本节点单独选择":
      " (default model from Settings · Default model) · click to pick one for this node",
    "设置 · 默认模型里的：不选它时本节点就用它。":
      "The default model from Settings · Default model — this node uses it while nothing is picked.",
    "不指定：本节点与未自行选择的内部节点跟随默认预设。":
      "Unset: this node and its inner nodes without their own pick follow the default preset.",
    "本节点已选择：": "This node has picked: ",
    "；其下未自行选择的内部节点一并使用它。":
      " ; its inner nodes without their own pick use it too.",
    "当前继承自「": "Currently inherited from \"",
    "」：": "\": ",
    "；在此单独选择后，本节点改用它。":
      " ; pick one here to make this node use that instead.",
    "已按本工具节点的「AI 调用」设定运行内部 ":
      "Ran inner AI nodes with this tool node's AI-call settings: ",
    " 个 AI 节点": " node(s)",
  });
  /* ── 工具 / 函数节点（T1 渲染层）── 全文案随 T5 统一补，这里先落英文档 */
  Object.assign(EN, {
    "函数": "Function",
    "函数节点（JS 计算 · 参数即端子）": "Function node (JS compute · params as ports)",
    "函数名 fnName（可选）": "Function name fnName (optional)",
    "工具": "Tool",
    "工具节点（参数即端子 · 可展开子画布 · Agent 可调用）":
      "Tool node (params as ports · expandable sub-canvas · agent-callable)",
    "工具名 name（标题默认 = 工具名 · 手动改名后独立）":
      "Tool name (title defaults to the tool name · stays independent after you rename the title)",
    "描述 description（给 Agent / 给人看的用途说明）":
      "Description (what it does / when to use, for the agent and humans)",
    "输入参数（端子 1..n · 端子 0 = 控制入）":
      "Input params (ports 1..n · port 0 = control in)",
    "输出参数（端子 0..n-1 · 末位 = 控制出）":
      "Output params (ports 0..n-1 · last = control out)",
    "添加输入参数": "Add input param",
    "添加输出参数": "Add output param",
    "删除该参数（对应端子一并消失）": "Delete this param (its port disappears too)",
    "（图像）": " (image)",
    "（文本）": " (text)",
    "该端子的数据类型（文本 / 图像）· 改类型即改端子视觉与下游取数口径":
      "Data type of this port (text / image) · changing it restyles the port and resets downstream",
    /* 数组（批量）入参：一个端子可挂多条数据线 · JS 里该参数拿到数组
       （app-canvas.js 设置面板勾选 / 端子徽标 · app-tools.js 测试台多行输入） */
    "数组 · 可接多条线": "Array · accepts several wires",
    "数组端子：可接多条数据线 · JS 里该参数拿到数组（没挂线时是空数组）":
      "Array port: it may take several data wires · in JS this param is an array (empty array when nothing is wired)",
    " · 数组端子：JS 里拿到数组 · 当前挂 {n} 条线（可接多条）":
      " · array port: you get an array in JS · {n} wire(s) attached (several allowed)",
    " · 数组端子（JS 里拿到数组 · 一行一条）":
      " · array port (an array in JS · one value per row)",
    "图像文件路径（一行一条 · 留空的行不注入）":
      "Image file path (one per row · blank rows are not injected)",
    "数组元素（一行一条 · 留空的行不注入）":
      "Array item (one per row · blank rows are not injected)",
    "删除这一条（数组元素的行）": "Remove this row (one array item)",
    "添加一条": "Add a row",
    "当前注入 ": "Injecting ",
    " 条（数组端子 · JS 里拿到数组）":
      " item(s) now (array port · you get an array in JS)",
    "运行工具中…": "Running tool…",
    "运行工具（引擎按 tool 契约执行）": "Run tool (engine executes per the tool contract)",
    "运行函数：执行 JS 代码": "Run function: execute the JS code",
    "待运行 · 点头部 ▶ · 「设置」编辑参数": "Ready · ▶ to run · edit params in Settings",
    "待运行 · 编辑 JS · 点头部 ▶ 执行": "Ready · edit JS · ▶ to run",
    "入参": "Inputs",
    "出参": "Outputs",
    "（未命名工具）": "(unnamed tool)",
    "设置（参数 / 名称 / 描述）": "Settings (params / name / description)",
    "设置（名称 / 描述 / 增删输入输出参数）":
      "Settings (name / description / add or remove input-output params)",
    "已同步标题：": "Title synced: ",
    "控制输入（触发生成 / 运行）": "Control in (trigger run)",
    "输入参数 ": "Input param ",
    "输出参数 ": "Output param ",
    "控制输出（运行完成后触发下游控制目标）":
      "Control out (fires downstream control targets after run)",
    "工具节点：Agent 可调用 · toolConfig 参数即端子（输入 0=控制 · 输出末位=控制）":
      "Tool node: agent-callable · toolConfig params are the ports (input 0 = control · output last = control)",
    "函数节点：JS 计算 · 入参对象 input → 返回值（输入 0=控制 · 输出末位=控制）":
      "Function node: JS compute · input object → return value (input 0 = control · output last = control)",
    "// 纯 JS 计算：入参对象 input = { 参数名: 值 }，return 即输出\n// 文本参数值为字符串 · 图像参数值为 { kind:\"image\", path }":
      "// Pure JS compute: input = { paramName: value }, return the result\n// Text params are strings · image params are { kind:\"image\", path }",
    /* ── 顶栏「工具库」工具库（app-tools.js · tools-store.js）── */
    "工具库": "Tool library",
    /* 工具库清单：搜索框 + 分页（每页 20 条）*/
    "搜索工具（名称 / 描述 / 参数）":
      "Search tools (name / description / params)",
    "按名称 / 描述 / 入出参数名过滤；过滤后仍可插入 / 改名 / 删除":
      "Filter by name / description / input-output param names; filtered entries can still be inserted / renamed / deleted",
    "没有匹配的工具": "No matching tools",
    " 个工具": " tools",
    "从当前画布保存：": "Save from the current canvas:",
    "保存到工具库": "Save to library",
    "工具库不可用（本机存储接口未就绪）": "Tool library unavailable (local storage API not ready)",
    "当前画布没有工具节点": "No tool nodes on the current canvas",
    "当前画布没有可保存的工具节点": "No tool node to save on the current canvas",
    "已保存到工具库：": "Saved to tool library: ",
    "工具名（将用作标题与 Agent 调用名）：": "Tool name (used as title and agent call name):",
    "保存工具到工具库": "Save tool to library",
    "保存": "Save",
    "无法生成工具包（节点结构异常）": "Cannot build the tool package (bad node structure)",
    "工具库中已有同名工具「{name}」：覆盖保存？":
      "A tool named \"{name}\" already exists — overwrite it?",
    "覆盖工具": "Overwrite tool",
    "覆盖保存": "Overwrite & save",
    "保存失败：": "Save failed: ",
    "保存失败": "Save failed",
    "请先打开一个画布": "Open a canvas first",
    "工具包为空，无法插入": "Tool package is empty — cannot insert",
    "已插入工具：": "Inserted tool: ",
    "入 ": "In: ",
    "出 ": "Out: ",
    "内部 ": "inner ",
    " 节点 / ": " nodes / ",
    " 连线": " wires",
    "工具库为空：把画布中的工具节点保存到这里（上方下拉选择），即可在任意画布插入复用。":
      "The library is empty: save a tool node from the canvas (pick it in the dropdown above) and insert it into any canvas later.",
    "会话随时可调用": "Callable by sessions anytime",
    "内置": "Built-in",
    "随应用发版的内置工具：可直接插入 / 试跑，不能改名或删除":
      "Built-in tool shipped with the app: insert and test-run freely, but it cannot be renamed or deleted",
    "内置工具不可删除（它随应用发版，不是本机数据）":
      "A built-in tool cannot be deleted (it ships with the app, it is not local data)",
    "内置工具只能切换「会话随时可调用」，不能改名 / 改描述":
      "A built-in tool only supports the \"callable by sessions anytime\" switch — renaming / editing the description is not allowed",
    "函数条目不支持「会话随时可调用」（该链路跑的是工具节点的内部图）":
      "Function entries do not support \"callable by sessions anytime\" (that path runs a tool node's inner graph)",
    "开：Agent 会话随时可调用该工具；关：仅插入画布后运行（默认关）":
      "On: agent sessions may call this tool anytime; off: it runs only after being inserted into a canvas (default off)",
    "已开启随时可调用：": "Always-callable ON: ",
    "已关闭随时可调用：": "Always-callable OFF: ",
    "插入": "Insert",
    "把该工具插入当前画布（可重复插入）":
      "Insert this tool into the current canvas (may insert repeatedly)",
    "新工具名：": "New tool name:",
    "改名工具": "Rename tool",
    "已改名：": "Renamed: ",
    "改名失败：": "Rename failed: ",
    "改名失败": "Rename failed",
    "从工具库删除「{name}」？（不影响已插入画布的副本）":
      "Delete \"{name}\" from the library? (copies already inserted in canvases are not affected)",
    "删除工具": "Delete tool",
    "已删除工具：": "Deleted tool: ",
    "删除失败：": "Delete failed: ",
    "删除失败": "Delete failed",
    /* ── 工具库开放函数节点（保存 / 插入 / 清单两类徽标 · app-tools.js）── */
    "把选中的工具 / 函数节点保存到工具库":
      "Save the selected tool / function node to the library",
    "可保存：工具节点（带内部子图）/ 函数节点（单节点 JS 计算）":
      "Savable: tool nodes (with their inner graph) / function nodes (single-node JS compute)",
    "函数名（保存进工具库用 · 清单靠它辨认）：":
      "Function name (used when saving into the library · the list shows it):",
    "保存函数到工具库": "Save function to library",
    "当前画布没有工具 / 函数节点": "No tool / function nodes on the current canvas",
    "当前画布没有可保存的工具 / 函数节点":
      "No tool / function node to save on the current canvas",
    "【工具】": "[Tool] ",
    "【函数】": "[Function] ",
    "（未命名函数）": "(unnamed function)",
    "工具库中已有同名条目「{name}」：覆盖保存？":
      "A library entry named \"{name}\" already exists — overwrite it?",
    "函数节点包（JS 计算 · 单节点）":
      "Function node package (JS compute · single node)",
    "工具节点包（节点层变体 · 带内部子图）":
      "Tool node package (node-layer variant · with its inner graph)",
    "单节点（JS 计算）": "single node (JS compute)",
    "已插入函数：": "Inserted function: ",
    "新函数名：": "New function name:",
    "改名函数": "Rename function",
    "工具库为空：把画布中的工具节点 / 函数节点保存到这里（上方下拉选择），即可在任意画布插入复用。":
      "The library is empty: save a tool / function node from the canvas (pick it in the dropdown above) and insert it into any canvas later.",
    /* Agent 改画布时对工具 / 函数节点字段的校验回报（app-nodes.js applyNodePatch） */
    "需是参数数组（每项 {name, kind, list}）：":
      "must be a param array (each {name, kind, list}): ",
    "toolConfig 仅适用于工具节点": "toolConfig only applies to tool nodes",
    "toolConfig 需是对象：{ name, description, inputs, outputs }":
      "toolConfig must be an object: { name, description, inputs, outputs }",
    "jscode 仅适用于函数节点": "jscode only applies to function nodes",
    "toolConfig / fnName / jscode 仅适用于工具 / 函数节点":
      "toolConfig / fnName / jscode only apply to tool / function nodes",
  });
  /* ── 工具 / 函数节点 + 工具库 + func call 链路 —— 双语文案补全 ──
     菜单 / 设置面板 / 工具库对话框 / 随时可调用开关 /
     运行桥与主进程 tools-store.js 校验文案（T1 已在上面落了英文档占位，
     这里补齐运行期真正用到的其余词条）。 */
  Object.assign(EN, {
    /* 顶栏「工具库」按钮与工具库对话框（app-tools.js · app-boot.js btnTools 接线）
       —— 只管本机已保存的工具包 / 函数包；两类节点的创建入口在画布右键菜单「其他节点」下 */
    "工具库：打开本机已保存的工具 / 函数，插入到任意画布复用（新建这两类节点：画布空白处右键 → 其他节点 → 工具）":
      "Tool library: open the tool / function packages saved on this machine and insert them into any canvas (to create these two node types: right-click the canvas → Other Nodes → Tool)",
    /* 新建节点菜单（app.js canvasCreateMenuGroups · 「其他节点」二级菜单） */
    "工具（Agent 可调用 · 入参出参端子）":
      "Tool (agent-callable · input/output param ports)",
    "函数（JS 计算 · 自定义入参出参）":
      "Function (JS compute · custom input/output params)",
    /* 参数 / 来源标注 / 兜底名（app.js · app-canvas.js · tools-store.js） */
    "参数 ": "Param ",
    "未命名工具": "Unnamed tool",
    /* func call 运行桥（app-tools.js · app-nodes.js） */
    "工具节点不存在或已移除": "Tool node no longer exists or was removed",
    "工具「{name}」正在运行，请稍后再调用":
      "Tool \"{name}\" is running — try again shortly",
    "工具节点执行引擎未就绪": "Tool-node execution engine is not ready",
    "工具执行失败：": "Tool run failed: ",
    "工具包不可用或已删除：": "Tool package unavailable or deleted: ",
    "工具包不可用（无法实例化）：": "Tool package cannot be instantiated: ",
    "工具节点不在当前画布（可能已被删除），无法调用：":
      "Tool node is not on the current canvas (it may have been deleted) — cannot call: ",
    "工具「{name}」不可用（不在本次运行的可用清单中）":
      "Tool \"{name}\" is unavailable (not in this run's callable list)",
    "工具节点内部没有可执行的节点":
      "This tool node has no runnable inner nodes",
    "函数节点执行器未加载（js-exec.js）":
      "Function-node executor not loaded (js-exec.js)",
    "函数节点：请先填写 JS 代码": "Function node: write the JS code first",
    "函数节点执行失败：": "Function run failed: ",
    "函数节点完成": "Function run finished",
    /* 主进程 tools-store.js 校验 / 状态文案 */
    "工具库存储未初始化（缺少数据目录）":
      "Tool library storage is not initialized (no data directory)",
    "非法工具 id": "Invalid tool id",
    "工具不存在": "Tool does not exist",
    "工具包格式错误": "Malformed tool package",
    "工具名不能为空": "Tool name cannot be empty",
    /* 工具节点＝超级变体的端子契约（app.js · app-nodes.js · app-canvas.js）
       —— 参数即端子：输入 0=控制 · 1..N=入参；输出 0..M-1=出参 · 末位=控制 */
    " · 参数：": " · param: ",
    "拖入节点，或在此右键新建（左＝参数入 · 右＝参数出）":
      "Drag nodes in, or right-click here to create (left = param inputs · right = param outputs)",
    "没有空闲的输入参数端子": "No free input parameter port",
    "没有空闲的输入参数端子（请在工具设置里增加入参）":
      "No free input parameter port (add an input param in the tool settings)",
    "没有空闲的输出参数端子（请在工具设置里增加出参）":
      "No free output parameter port (add an output param in the tool settings)",
    "控制信号只能连到控制输入端子（端口 0）":
      "Control signals may only connect to the control input port (port 0)",
    "端口 0 是控制输入端子（不接受数据连线）":
      "Port 0 is the control input — data wires are not accepted",
    /* 控制端子只与控制端子相连（app-nodes.js · connectError 的端子归类闸） */
    "该端子是数据端子，不接受控制连线（控制线只能连到控制输入端子）":
      "This port is a data port — control wires are not accepted (a control wire may only connect to a control input port)",
    "该端子是控制输入端子，只接受控制连线（数据线请连数据端子）":
      "This port is the control input — only control wires are accepted (data wires go to data ports)",
    "控制输入端子已被数据线占用":
      "The control input already carries a data wire",
    /* 连线校验 · 端子类型匹配（app-nodes.js · connectError）：参数 kind 就是端子的准入类型 */
    "该工具节点的「设置」": "this tool node's Settings",
    "该函数节点的「设置」": "this function node's Settings",
    "「{p}」是图像参数，只接受图像来源：请把来源节点的图像输出端子连到它，或在{n}里把「{p}」改成文本参数":
      "“{p}” is an image parameter — only image wires may connect to it: run the source node's image output port into it, or change “{p}” to a text param in {n}",
    "「{p}」是文本参数，不接受图像来源：请在{n}里把「{p}」改成图像参数，或改接来源节点的文本输出端子":
      "“{p}” is a text parameter — image wires are not accepted: change “{p}” to an image param in {n}, or run the source node's text output port instead",
    /* 引擎按端子声明类型归一值（app.js normPortValueByKind · 节点摘要提示） */
    "「{p}」是文本端子，收到的图像已按其路径取文本":
      "“{p}” is a text port — the image it received was kept as its path text",
    /* 通用「试跑」台（app-tools.js · 工具节点复用函数节点的测试台） */
    "「测试」仅用于工具 / 函数节点": "“Test” is only for tool / function nodes",
    "工具节点试跑 · ": "Tool node trial run · ",
    "仅测试用，不参与画布运行：测试入参只注入本次执行，工具自身的输出与下游节点保持不变（不进撤销历史）。":
      "Test only — it does not take part in canvas runs: the test inputs are injected just for this execution, the tool's own outputs and its downstream nodes stay untouched (nothing enters the undo history).",
    "试跑会真实执行内部子图（{n} 个内部节点 · 可能产生真实 API 调用），只把结果读回这里，不改工具自身输出。":
      "A trial run really executes the inner graph ({n} inner nodes · may make real API calls); the results are only read back here, the tool's own outputs stay untouched.",
    "该工具内部还没有节点：先展开 / 进入子画布将参数接成处理图，再回来试跑。":
      "This tool has no inner nodes yet: expand or enter its sub-canvas, wire the params into a processing graph, then come back for a trial run.",
    "（内侧无节点汇入该输出端子）": "(no inner node feeds this output port)",
    "（无输出参数 · 在「设置」里添加）": "(no output params · add them in Settings)",
    "▶ 试跑工具": "▶ Trial-run tool",
    "试跑中…": "Trial running…",
    "工具试跑执行器未就绪（app-tools.js）": "Tool trial-run executor is not ready (app-tools.js)",
    "测试不改画布：工具自身的输出与下游取值仍是上次画布 ▶ 的结果。":
      "Testing leaves the canvas alone: the tool's own output and what downstream reads are still from the last ▶ on the canvas.",
    "测试（用自定义入参试跑内部子图 · 仅测试用，不参与画布运行）":
      "Test (trial-run the inner graph with custom inputs · test only, not part of canvas runs)",
  });
  /* ── 函数节点：JS 代码编辑器 / 脚手架 /「测试」台 /「开发」对话框 / 会话契约 —— 双语文案补全
     （app-canvas.js 节点卡片与设置面板 · app-tools.js 测试台与开发弹窗 · app-nodes.js 运行摘要 ·
      app.js 绑定会话注入的契约句子）。中文为真源，英文为译文。 */
  Object.assign(EN, {
    /* JS 代码编辑器工具条（app-canvas.js 节点卡片 · app-tools.js 测试台 · 同一 createJsCodeEditor） */
    "格式化": "Format",
    "按 2 空格缩进就地重排（不改动任何一行的内容）":
      "Re-indent in place with 2-space indents (never touching any line's content)",
    "已格式化": "Formatted",
    "代码已是格式化后的样子": "The code is already formatted",
    "代码为空 · 无需格式化": "Empty code — nothing to format",
    "行": "Ln",
    "JS 代码": "JS code",
    "与节点卡片同一编辑器 · 改动即时写回 node.jscode":
      "The same editor as on the node card · edits write straight back to node.jscode",
    /* 函数 / 工具卡片状态行与按钮 title（app-canvas.js） */
    "运行中…": "Running…",
    "已运行 ": "Ran ",
    "测试": "Test",
    "测试（自定义输入跑一次 JS · 仅测试用，不参与画布运行）":
      "Test (run the JS once with custom inputs · test only, not part of canvas runs)",
    "双击进入子画布": "Double-click to enter the sub-canvas",
    /* JS 脚手架（app-canvas.js 函数节点「设置」面板） */
    "生成脚手架": "Generate scaffold",
    "脚手架：按上面的入参 / 出参名生成 JS 模板（只在点击此按钮时写入，不随参数增删自动改写代码）":
      "Scaffold: build a JS template from the input / output param names above (written only when you click this button — adding or removing params never rewrites your code)",
    "以 input 取入参、末尾 return { 出参名: … }；代码为空直接写入，非空先确认覆盖":
      "Takes inputs through input and ends with return { outputName: … }; empty code is written straight in, non-empty code asks for confirmation first",
    "当前已有 JS 代码。用脚手架覆盖原有代码？（取消＝保留手写代码）":
      "There is already JS code here. Overwrite it with the scaffold? (Cancel = keep your own code)",
    "已生成函数脚手架": "Function scaffold generated",
    /* 函数节点「测试」台（app-tools.js openNodeTestDialog · 与工具节点试跑共用同一对话框骨架） */
    "函数节点测试 · ": "Function node test · ",
    "仅测试用，不参与画布运行：测试入参只注入本次执行，不写节点输出、不级联下游、不进撤销历史。":
      "Test only — it does not take part in canvas runs: the test inputs are injected just for this execution, the node's outputs are not written, nothing cascades downstream and nothing enters the undo history.",
    "JS 代码（return 的键 = 输出参数名 → 分发到各输出端子）":
      "JS code (the keys you return = output param names → dispatched to each output port)",
    "// 在此编写函数体：input = { 参数名: 值 }，return { 输出参数名: 值 }":
      "// Write the function body here: input = { paramName: value }, return { outputParamName: value }",
    "（无输入参数 · 在「设置」里添加）": "(no input params · add them in Settings)",
    "图像文件路径（留空 = 不注入该参数）": "Image file path (blank = this param is not injected)",
    "测试文本（留空 = 不注入该参数）": "Test text (blank = this param is not injected)",
    "输出端子": "Output ports",
    "（尚未运行测试）": "(no test run yet)",
    "错误：": "Error: ",
    "主输出（无出参）": "Main output (no output params)",
    "（return 未含该键 · 未分发）": "(this key is not in the return · not dispatched)",
    "▶ 运行测试": "▶ Run test",
    "测试不改画布：节点输出与下游取值仍是上次画布 ▶ 的结果。":
      "Testing leaves the canvas alone: this node's output and what downstream reads are still from the last ▶ on the canvas.",
    "测试执行器未就绪（app-nodes.js）": "Test executor is not ready (app-nodes.js)",
    "测试完成": "Test finished",
    "测试失败：": "Test failed: ",
    "工具正在运行，请稍后再试": "The tool is running — try again shortly",
    /* 函数节点运行摘要（app-nodes.js） */
    "函数节点完成 · 分发 ": "Function run finished · dispatched to ",
    " 个输出端子": " output ports",
    /* 函数节点「开发」对话框（app-tools.js developFunctionNode · 与开发节点「开发」同一套弹窗） */
    "未命名函数": "Untitled function",
    "函数名": "Function name",
    "节点标题": "Node title",
    "入参端子": "Input ports",
    "端子 0 = 控制入": "port 0 = control in",
    "出参端子": "Output ports",
    "末位 = 控制出": "the last one = control out",
    "会话工作区": "Session workspace",
    "请说明本次要修改或扩展这个函数的哪些行为；确认后将新建一个绑定该函数的会话并在其中运行。":
      "Describe which behaviour of this function to change or extend this round; confirming opens a new session bound to this function and runs it there.",
    "该函数还没有 JS 代码：会话会按现有入出参从零写出函数体。":
      "This function has no JS code yet: the session will write the body from scratch from the current input / output params.",
    "本次希望修改 / 扩展的内容": "What to change / extend this round",
    "例如：入参 text 去掉首尾空白再按标点分句；新增一个 image 入参并把路径原样透传到出参；出错时不要抛异常，改为 return { error }…":
      "e.g. trim the text input then split it on punctuation; add an image input and pass its path straight through to an output; on error don't throw — return { error } instead…",
    "请填写本次希望修改或扩展的内容":
      "Please describe what to change or extend this round",
    "确认 = 新会话后台运行（工作区 = 画布目录 · 标题「函数名」· 只改这一个函数节点 · 不离开画布）· 取消 / 跳出不清空：再次打开本框接着上次写 · Ctrl+Enter 提交 · Esc 取消":
      "Confirm = runs in the background in a new session (workspace = the canvas folder · titled with the function name · it touches this one function node only · you stay on the canvas) · cancelling or stepping away keeps this text — reopen this box and continue where you left off · Ctrl+Enter submits · Esc cancels",
    "已创建函数开发会话「": "Function dev session created: ",
    /* 函数节点卡片「开发」按钮（app-canvas.js · 与开发节点按钮同款样式） */
    "弹窗填写本次要改 / 扩展的内容，确认后新建绑定该函数的会话在其中运行（只改这一个函数节点）":
      "A dialog collects what to change / extend this round; after you confirm, a new session bound to this function runs it (touching this one function node only)",
    " · 已绑定 ": " · bound: ",
    " 个开发会话": " dev sessions",
    "用会话改造 / 扩展本函数": "Rework / extend this function in a session",
    "函数开发会话未就绪（app-tools.js）":
      "Function dev session is not ready (app-tools.js)",
    /* 函数开发任务书 = 绑定会话契约（app-tools.js fnDevContractText · 每轮随系统提示注入） */
    "【函数开发任务书】": "[Function dev brief]",
    "函数节点": "Function node",
    " · 标题：": " · title: ",
    "节点描述：": "Node description: ",
    "入参端子（端子 0 = 控制入，1..N = 各入参，标注 ×N = 列表端子）：":
      "Input ports (port 0 = control in, 1..N = the input params; ×N marks an array port): ",
    "入参端子（端子 0 = 控制入，1..N = 各入参）：":
      "Input ports (port 0 = control in, 1..N = the input params): ",
    "出参端子（0..M-1 = 各出参，末位 = 控制出）：":
      "Output ports (0..M-1 = the output params, the last one = control out): ",
    "JS 代码：共 ": "JS code: ",
    " 行（真实内容以 mtnode_canvas_get 读到的为准）":
      " lines (the real content is whatever mtnode_canvas_get reads)",
    "本会话由该函数节点的「开发」按钮新建，只负责这一个函数；请以画布上该节点的真实配置为准，不要臆测，也不要顺手扩展无关功能。":
      "This session was created by this function node's Dev button and covers this one function only; rely on the node's real configuration on the canvas — never guess, and do not opportunistically extend anything unrelated.",
    "改动边界（必须严格遵守）：① 先用 mtnode_canvas_get 读该节点现状（detail:\"full\"、ids:[本节点标题]），再只用 mtnode_canvas_edit 的 update 补丁本节点的 jscode / inputs / outputs / description（必要时 setTitle 同步函数名）；② 不得新建、删除或改动画布上的任何其它节点，也不得增删连线；③「参数即端子」——改 inputs / outputs 参数表就是改端子，端子数一变已连的线就可能改指别的端子，因此只要动了参数表，就必须在回复里明确提醒用户回画布复核该节点的连线。":
      "Change boundary (strictly required): ① first read this node's current state with mtnode_canvas_get (detail:\"full\", ids:[this node's title]), then only patch this node's jscode / inputs / outputs / description through mtnode_canvas_edit's update (with setTitle as well when the function name needs syncing); ② never create, delete or move any other node on the canvas, and never add or remove wires; ③ params are ports — editing the inputs / outputs table edits the ports, and once the port count changes an existing wire may point at a different param, so whenever you touch the param table you must explicitly remind the user to re-check this node's wires on the canvas.",
    "本节点标题（mtnode_canvas_get 的 ids 与 update 的定位就用它）：":
      "This node's title (use it to target ids and update in mtnode_canvas_get): ",
    "执行契约：jscode 里 input = { 参数名: 值 }（文本参数值为字符串 · 图像参数值为 { kind:\"image\", path } · 标 ×N 的列表端子值恒为数组，即使只连了一条线也是数组，用 for / map 逐项处理，别当单值用），return { 输出参数名: 值 } 按参数名分发到各输出端子（输出端子一律单值，要返回多个值请返回数组给下游标 ×N 的列表入参端子）；保持 2 空格缩进的整洁排版（画布上的代码编辑器带高亮与格式化）。":
      "Execution contract: in jscode, input = { paramName: value } (a text param's value is a string · an image param's value is { kind:\"image\", path } · an ×N array port's value is always an array — even with a single wire in, so loop / map over it instead of treating it as one value), and return { outputParamName: value } is dispatched to each output port by name (output ports are strictly single-valued — to hand several values downstream, return an array aimed at a downstream ×N array input port); keep tidy 2-space indentation (the code editor on the canvas has highlighting and formatting).",
    "需求不明确时先问用户再动手；改完用一句话汇报改了什么（是否动了参数表）。":
      "If the requirement is unclear, ask the user before touching anything; when done, report in one sentence what changed (and whether you touched the param table).",
    "本次开发需求已在任务书中一次性完整给出：请按此执行，不要分两次会话输入重复提交（重复输入会造成上下文割裂与重复开工）。":
      "This round's requirements are already given in full inside the brief: execute them as stated and do not re-submit them through a second session message (duplicate input splits the context and restarts work).",
    "本会话是代码开发工作：不要调用 mtnode-dev-architect 技能（该技能仅用于在 MTNode 画布上构建开发节点架构，开发 / 细化绑定会话不需要它）。":
      "This session is code development work: do not invoke the mtnode-dev-architect skill (that skill only builds dev-node architecture on the MTNode canvas; dev / refinement bound sessions do not need it).",
    /* ===== Gate A：开发绑定会话不读画布（本节点 id 锚点 + 无读画布口径） ===== */
    "本节点 id：": "This node's id: ",
    "（本节点 id 仅供回复 / 文档中指认本模块；本会话不得用它修改画布上任何节点）":
      "(this node id is only for naming this module in replies / documents; this session must not use it to modify any node on the canvas)",
    "本会话不读取画布：mtnode_canvas_get 与 mtnode_app 本轮未注册，画布现状一律以本任务书为准；本会话执行期间与收尾都不得修改画布上的任何节点。":
      "This session does not read the canvas: mtnode_canvas_get and mtnode_app are not registered this round, so canvas state always comes from this brief; this session must not modify any node on the canvas during execution or when finishing.",
    "本轮不注册读画布与应用工具（mtnode_canvas_get / mtnode_app 调用即失败）：画布现状以宿主给的契约为准；本会话不改画布 —— 执行与收尾都不回写本节点的 title / note / devStatus / devFiles，也不改其它任何节点、连线或画布内容。":
      "The canvas-reading and app tools are not registered this round (a call to mtnode_canvas_get / mtnode_app fails outright): canvas state comes from the contract the host gave you; this session does not edit the canvas — during execution or when finishing, it never writes back this node's title / note / devStatus / devFiles, and it changes no other node, wire, or canvas content.",
    /* 工具节点「开发」= 绑定该工具的会话（app-tools.js toolDev* · 与函数节点同一机制，
       作用域 = 本工具节点 + 内部子图；可改 toolConfig 参数 / 描述 / 重建内部子图） */
    "工具开发会话未就绪（app-tools.js）": "Tool dev session is not ready (app-tools.js)",
    "弹窗填写本次要改 / 扩展的内容，确认后新建绑定该工具的会话在其中运行（只改这一个工具节点与它的内部子图）":
      "A dialog collects what to change / extend this round; after you confirm, a new session bound to this tool runs it (touching this one tool node and its inner sub-graph only)",
    "用会话改造 / 扩展本工具": "Rework / extend this tool in a session",
    "【工具开发任务书】": "[Tool dev brief]",
    "工具描述（toolConfig.description · 给 Agent 看的用途说明）：":
      "Tool description (toolConfig.description · the purpose note shown to agents): ",
    "内部子图：": "Inner sub-graph: ",
    "内部子图": "Inner sub-graph",
    "（工具的行为 = 它的内部子图：点 ▶ 或 Agent 调用时按拓扑执行）":
      "(a tool's behavior IS its inner sub-graph: ▶ or an agent call executes it topologically)",
    "（尚无内部节点：会话会按入出参从零搭建内部子图）":
      "(no inner nodes yet: the session will build the inner sub-graph from scratch against the in/out params)",
    " 个内部节点 / ": " inner node(s) / ",
    " 条内部连线": " inner wire(s)",
    "工具名": "Tool name",
    "本会话由该工具节点的「开发」按钮新建，只负责这一个工具节点（含其内部子图）；请以画布上该节点与内部子图的真实配置为准，不要臆测，也不要顺手扩展无关功能。":
      "This session was created by this tool node's Dev button and covers this one tool node (including its inner sub-graph) only; rely on the node's and the sub-graph's real configuration on the canvas — never guess, and do not opportunistically extend anything unrelated.",
    "改动边界（必须严格遵守）：① 先用 mtnode_canvas_get 读该工具节点现状（detail:\"full\"、ids:[本节点标题]；内部子图节点会随画布快照返回），再动手；② 对工具定义用 mtnode_canvas_edit 的 update 补丁本工具节点的 toolConfig（name / description / inputs / outputs，必要时 setTitle 同步工具名）；调整工具行为则在**本工具内部**新建 / 删除 / 改动节点并连线（这些子节点 parentSuperId = 本工具 id，本会话创建的子节点也必须挂在它下面）；③ 不得新建、删除或改动任何其它画布节点，也不得增删本工具内外部之外的连线；④「参数即端子」——改 toolConfig 的 inputs / outputs 参数表就是改端子，端子数一变已连的线就可能改指别的端子，因此只要动了参数表，就必须在回复里明确提醒用户回画布复核该节点的连线。":
      "Change boundary (strictly required): ① first read this tool node's current state with mtnode_canvas_get (detail:\"full\", ids:[this node's title]; the inner sub-graph nodes come back with the canvas snapshot), then start editing; ② for the tool definition, patch this tool node's toolConfig (name / description / inputs / outputs) with mtnode_canvas_edit's update (add setTitle to sync the tool name when needed); to change behavior, create / delete / modify nodes and wires **inside this tool** (those child nodes have parentSuperId = this tool's id, and any node you create must also hang under it); ③ never create, delete or modify any other canvas node, and never add/remove wires outside this tool; ④ params are ports — editing the toolConfig inputs / outputs table edits the ports, and once the port count changes an existing wire may point at a different param, so whenever you touch the param table you must explicitly remind the user to re-check this node's wires on the canvas.",
    "运行语义：工具节点 = super + tool:true 变体，Agent 调用 / 画布 ▶ 执行的都是它的内部子图（先补跑上游，再按拓扑执行内部节点），内部没有可执行节点会报「工具节点内部没有可执行的节点」。内部子图里想放什么就放什么（文本处理 / 智能任务 / 函数 / 保存等），输出要接回本工具的外侧输出端子（内侧汇流），入参由外侧输入端子（参数即端子）注入。":
      "Runtime semantics: a tool node is a super + tool:true variant — both agent calls and canvas ▶ execute its inner sub-graph (upstream first, then inner nodes topologically); with no runnable inner node it errors with “the tool node has no runnable node inside”. Put whatever you like inside (text processing / agent task / function / save…); feed outputs back to the tool's outer output ports (inner confluence) — inputs come from the outer input ports (params are ports).",
    "请说明本次要修改或扩展这个工具的哪些行为；确认后将新建一个绑定该工具的会话并在其中运行（可改 toolConfig 参数 / 描述，也可重建内部子图）。":
      "Describe what behavior to change or extend on this tool; on confirm, a new session bound to this tool runs it (you may change toolConfig params / description, or rebuild the inner sub-graph).",
    "该工具的行为 = 它的内部子图：会话可以按现有入出参从零搭建内部子图，也可以只调参数 / 描述不改内部图。":
      "A tool's behavior is its inner sub-graph: the session can build one from scratch against the current in/out params, or you can just adjust params / description without touching the inner graph.",
    "例如：把内部子图换成先提取关键词再查库的两段流程；新增一个 image 入参并透传到内部函数节点；出错时返回错误文本而不是抛异常…":
      "e.g. rebuild the inner sub-graph into a two-stage flow (extract keywords, then query); add an image input and pass it through to an inner function node; return an error text instead of throwing…",
    "确认 = 新会话后台运行（工作区 = 画布目录 · 标题「工具名」· 只改这一个工具节点与它的内部子图 · 不离开画布）· 取消 / 跳出不清空：再次打开本框接着上次写 · Ctrl+Enter 提交 · Esc 取消":
      "Confirm = a new session runs in the background (workspace = canvas folder · titled with the tool name · only this tool node and its inner sub-graph · stay on the canvas) · Cancel / escape keeps your draft for next time · Ctrl+Enter submits · Esc cancels",
    "已创建工具开发会话「": "Created tool dev session “",
    "已调整参数顺序：端子与已连数据线随参数移位":
      "Param order updated: ports and connected wires moved with the param",
    "拖动把手调整参数顺序（端子与已连数据线随参数移位 · ▲▼ 可逐格移动）":
      "Drag the handle to reorder params (ports and wired data follow the param · ▲▼ move one step)",
    "第 {n} 条输入": "input {n}",
    " · 来源：": " · source: ",
    "（右键断开这一条）": " (right-click to disconnect this one)",
    "空槽：再拖一条数据线进本端子（可无限接）":
      "Empty slot: drag another data wire into this port (no limit)",
    "已断开该槽位对应的数据线": "Disconnected the wire of that slot",
    "该槽位没有连线": "That slot has no wire",
    /* ── 函数 / 工具节点修复：独立线程执行 + 运行队列 + 停止即回收 —— 新文案英文档
       （app.js stopNode / stopAllRuns / 删除节点回收 toast · app-nodes.js 收尾与并发闸 ·
        renderer/js-exec.js 异步执行器错误兜底。中文为真源，英文为译文。） */
    "已取消该节点的排队运行": "Cancelled this node's queued run",
    "已停止并回收 ": "Stopped and reclaimed ",
    " 个进程": " process(es)",
    " 个子代理": " subagent(s)",
    "已停止该节点的运行": "Stopped this node's run",
    "已请求停止运行…": "Stop requested…",
    "已回收 ": "Reclaimed ",
    "回收 ": "reclaimed ",
    " · 回收 ": " · reclaimed ",
    "执行失败": "Execution failed",
    "函数运行没有返回结果（主进程 fn:run）":
      "Function run returned no result (main-process fn:run)",
    "函数运行时未就绪（主进程未暴露 fn:run）——请重启 MTNode 后再试":
      "Function runtime not ready (fn:run not exposed by the main process) — restart MTNode and try again",
    "函数运行时未就绪（主进程未暴露 fn:cancel）":
      "Function runtime not ready (fn:cancel not exposed by the main process)",
    "缺少 runId": "runId is missing",
    "代码为空": "The code is empty",
  });
  /* ── 本地模型显存释放（顶栏「性能」面板的「显存与本地模型」区块 · renderer/app-vram.js
        · 主进程 local-model-vram.js）──
     中文为真源，以下为英文档译文。文案出现在顶栏面板与运行前后的提示上。 */
  Object.assign(EN, {
    "本地模型显存": "Local model VRAM",
    "显存": "VRAM",
    "显存与本地模型": "VRAM & local models",
    "本地模型显存（释放其他后端的显存 / 查看谁占着卡）":
      "Local model VRAM (free other backends / see what holds the GPU)",
    "本地模型显存释放不可用（宿主桥未就绪）":
      "Local model VRAM release is unavailable (host bridge not ready)",
    "没有空闲的本地模型后端需要释放": "No idle local model backend to release",
    "正在释放本地模型显存…": "Freeing local model VRAM…",
    "释放失败：": "Release failed: ",
    "没有需要释放的本地模型后端": "No local model backend needed releasing",
    "没有在跑的本地模型后端，无需释放": "No local model backend is running — nothing to release",
    "已释放 ": "Released ",
    "卸载": "unloaded",
    "停进程": "process stopped",
    "被占用（正在跑别的任务，等它跑完再释放）：":
      "In use (running another job — release after it finishes): ",
    "共腾出约 ": "freed about ",
    "卸载模型 / 停空闲服务": "unloaded models / stopped the idle service",
    "结束后端进程": "backend process ended",
    "未在运行": "not running",
    "正在跑别的任务，未释放": "running another job — not released",
    "显存读数：量不到": "VRAM reading unavailable",
    "腾出 ": "freed ",
    "增加 ": "grew ",
    "有问题": "with issues",
    " · 已释放显存": " · VRAM released",
    "有本地模型正在跑别的任务，本次先不释放它（显存可能不足，建议等它跑完再跑）":
      "A local model is running another job, so it was left alone this time (VRAM may be tight — wait for it to finish)",
    "显卡：": "GPU: ",
    "已用 ": "in use ",
    "显卡读数：量不到（nvidia-smi 不可用）—— 释放仍会保守执行":
      "GPU reading unavailable (nvidia-smi missing) — release still runs conservatively",
    "还没有本地模型后端登记释放能力": "No local model backend has registered release capability yet",
    "释放全部空闲的本地模型显存": "Free VRAM of all idle local models",
    "刷新": "Refresh",
    "正在跑任务的后端不会被释放（不打断别人的活）；画布本地模型节点在运行前会自动释放其他后端，收尾再释放自己。":
      "Backends running a job are never released (other work is not interrupted); canvas local-model nodes release the other backends before a run and release their own afterwards.",
    "最近释放记录": "Recent releases",
    "暂无记录": "No records yet",
    "未运行": "not running",
    "在跑任务中": "running a job",
    "已就绪（空闲，可安全释放）": "ready (idle, safe to release)",
    "关闭": "Close",
    /* 常驻高占用部件（app-vram.js 的 vramHeavyResidents / vramOomHint / vramReleaseResidents
       与「谁占着显存」浮层）：与上面那块同样只在本文件登记一次，别在别处重复。 */
    "常驻占显存的部件": "Resident components holding VRAM",
    "MOSS-TTS 语音": "MOSS-TTS voice",
    "{names}正开着，占着显存": "{names} are running and holding VRAM",
    "没有常驻占显存的部件": "Nothing is resident on the GPU",
    "关掉它们，显存立刻还回来（正在跑任务的后端不在这里，不会被关掉；下次用到会重新加载）":
      "Stopping them frees the VRAM right away (backends busy with a job are not listed here and are left alone; they reload next time they are used)",
    "全部关闭": "Close all",
    "已关掉": "stopped",
    "已释放": "released",
    "没关掉：": "not stopped: ",
    "正在关闭…": "Stopping…",
    /* 显存预检被拦 / 运行期 OOM 的同一句提醒（app-vram.js 的 vramResidentsNotice）：
       两处共用这一条，别在别处再登记一份。 */
    "先关掉这些再跑：顶栏「性能」面板可以一键关掉它们（正在跑的任务不会被关掉）":
      "Stop these first: the Performance panel in the top bar can close them all at once (jobs that are running are never stopped)",
    "关掉它们": "Stop them",
  });
  /* ── 系统资源面板（顶栏「性能」按钮 · renderer/app-perf.js · 主进程 perf-probe.js）──
     中文为真源，以下为英文档译文。读数取不到时一律写「量不到」（不用假数字占位）。
     撞键纪律：本文件别处已登记过的词条（「性能」「已用 」「剩余 」「核心」「显存 」
     「温度」「数据目录」「应用目录」「网络」）这里**不再重复登记** —— 重复登记会让
     后写的那条悄悄覆盖前一条。 */
  Object.assign(EN, {
    "性能总览": "Performance overview",
    "正在采集系统读数…": "Collecting system readings…",
    "正在采集磁盘读数…": "Collecting disk readings…",
    "正在采集网络读数…": "Collecting network readings…",
    "量不到": "unavailable",
    "采样中…": "sampling…",
    "读数更新于 ": "Readings updated at ",
    "轻量项每 ": "light metrics every ",
    " 秒、磁盘与网络每 ": "s, disk & network every ",
    " 秒自动刷新；关闭本窗即停止采样。": "s — sampling stops when this window closes.",
    "可用": "Available",
    "总计": "Total",
    "物理内存": "Physical memory",
    /* 内存 / 磁盘的读数句不用别处已有的「已用 」「剩余 」（那两条在显存区块是
       「in use / Remaining」）—— 这里另开两条，避免撞键把语义改掉 */
    "占用 ": "used ",
    "空闲 ": "free ",
    "型号": "Model",
    "逻辑处理器": "logical processors",
    "每核占用": "Per-core usage",
    "每核占用（只列出前 ": "Per-core usage (first ",
    " 个逻辑核）": " logical cores only)",
    "每核占用：需要两次采样，稍等 1～2 秒": "Per-core usage needs two samples — wait 1–2 s",
    "GPU（显卡）": "GPU",
    "显卡读数：量不到（nvidia-smi 不可用）":
      "GPU reading unavailable (nvidia-smi missing)",
    "利用率": "Utilization",
    "功耗": "Power",
    "风扇": "Fan",
    "磁盘": "Disk",
    "数据盘": "data drive",
    "应用盘": "app drive",
    "数据盘 / 应用盘": "data / app drive",
    "磁盘读数：量不到": "Disk reading unavailable",
    "查看数据目录占用明细…": "View data-folder usage breakdown…",
    "明细与清理在「设置 · 存储占用与清理」里（这里不重做一份清理逻辑，避免误删正在用的文件）。":
      "The breakdown and cleanup live in Settings · Storage usage & cleanup (cleanup is not reimplemented here, to avoid deleting files in use).",
    "网卡读数：量不到": "Network adapter reading unavailable",
    "本机 TCP 连接": "Local TCP connections",
    "已建立 ": "established ",
    "监听 ": "listening ",
    "累计 ": "total ",
    "本地后端端口": "Local backend ports",
    "在监听": "listening",
    "未监听": "not listening",
    "本地模型后端未登记端口，暂不检测端口连接。":
      "No local model backend has registered a port yet, so port reachability is not checked.",
  });
  /* ── 素材库（顶栏按钮 · renderer/app-assets.js 左右栏对话框 · assets-store.js 主进程）──
     中文为真源，以下为英文档译文。 */
  Object.assign(EN, {
    /* 顶栏入口 */
    "素材库": "Asset library",
    "素材库：跨画布的本机素材仓库，按分类打包文本 / 图像 / 音频 / 视频；素材节点引用库内容，删掉画布素材仍在":
      "Asset library: a cross-canvas content vault on this machine — pack text / image / audio / video into categories; asset nodes reference the library, so content survives deleting the canvas",
    "素材库不可用（本机存储接口未就绪）":
      "Asset library unavailable (local storage bridge not ready)",
    /* 首次引导 · 根目录 */
    "读取素材库位置失败：": "Failed to read the asset-library location: ",
    "素材库还没有指定保存位置。\n\n下一步请选择一个文件夹作为素材库根目录（项目目录）。根目录之后不建议改动：更换后内容会重新扫描，已绑定的素材节点需要手动重新绑定。":
      "The asset library has no save location yet.\n\nIn the next step, pick a folder to serve as the library root (project folder). Changing it later is not recommended: a new root triggers a rescan and bound asset nodes must be rebound by hand.",
    "指定素材库根目录": "Set the asset-library root",
    "暂不设置": "Not now",
    "选择素材库根目录（项目目录）": "Choose the asset-library root (project folder)",
    "未选择文件夹，素材库暂不打开": "No folder chosen — the asset library stays closed",
    "设置素材库根目录失败：": "Failed to set the asset-library root: ",
    "素材库根目录：": "Asset-library root: ",
    "更换素材库根目录会导致内容重新扫描：\n\n· 新目录里没有的素材，其节点会变成「素材失联」（节点保留，可手动重新绑定）\n· 旧目录里的文件不会被删除，改回原目录即可再次识别\n\n确定更换？":
      "Changing the asset-library root rescans everything:\n\n· assets missing from the new folder turn into “asset unavailable” nodes (nodes are kept and can be rebound by hand)\n· nothing in the old folder is deleted — switch back and it is recognised again\n\nChange it?",
    "更换素材库根目录": "Change the asset-library root",
    "选择新目录": "Choose a new folder",
    "选择新的素材库根目录": "Choose the new asset-library root",
    "已更换素材库根目录并重新扫描：": "Asset-library root changed and rescanned: ",
    "扫描素材库失败：": "Failed to scan the asset library: ",
    "素材库根目录（在资源管理器里也可直接整理）":
      "Asset-library root (you may also tidy it directly in the file manager)",
    "更改根目录…": "Change root…",
    "更换后内容会重新扫描，失联的素材节点需手动重新绑定":
      "Changing it rescans the library; unavailable asset nodes need a manual rebind",
    "重新扫描素材库目录": "Rescan the asset-library folder",
    /* 备份：整库增量同步副本 */
    "备份…": "Back up…",
    "把素材库增量同步一份副本到指定文件夹（内容没变的文件不重复复制）":
      "Sync an incremental copy of the asset library to a chosen folder (unchanged files are not copied again)",
    "选择素材库备份的目标文件夹": "Choose the destination folder for the asset-library backup",
    "把素材库同步一份副本到：\n":
      "Sync a copy of the asset library to:\n",
    "\n\n· 内容没变的文件不会重复复制，只更新新增 / 改动过的\n· 目标文件夹里已有的其它文件不会被删除\n· 回收站与历史版本（.trash / .versions）不进备份\n\n开始备份？":
      "\n\n· Unchanged files are not copied again — only new / modified ones are updated\n· Other files already in the destination folder are not deleted\n· The recycle folder and history versions (.trash / .versions) are not included\n\nStart the backup?",
    "备份素材库": "Back up the asset library",
    "开始备份": "Start backup",
    "正在备份素材库…（文件多时可能需要一会儿）":
      "Backing up the asset library… (a large library may take a while)",
    "备份失败：": "Backup failed: ",
    "已备份到：": "Backed up to: ",
    "（新复制 {n} 个 / 跳过 {m} 个未变化）":
      " ({n} file(s) copied / {m} unchanged skipped)",
    "（{k} 个文件读取失败）": " ({k} file(s) unreadable)",
    /* 左栏 · 分类 */
    "分类": "Categories",
    "分类 ": "Categories: ",
    "新建文件夹": "New folder",
    "在当前选中的分类下新建文件夹（右键分类可重命名 / 删除）":
      "Create a folder under the selected category (right-click a category to rename / delete)",
    "全部素材（根目录）": "All assets (root)",
    "根目录": "Root",
    "还没有分类：点上方「＋ 新建文件夹」，或直接在资源管理器里建目录。":
      "No categories yet: click “＋ New folder” above, or create folders directly in the file manager.",
    "在此新建子文件夹": "New subfolder here",
    "新建文件夹（分类）名称：": "Name of the new folder (category):",
    "新建分类 · {where}": "New category · {where}",
    "新建文件夹失败：": "Failed to create the folder: ",
    "已新建分类：": "Category created: ",
    "新的文件夹名称：": "New folder name:",
    "重命名分类": "Rename category",
    "重命名「{name}」…": "Rename “{name}”…",
    "已重命名为：": "Renamed to: ",
    "删除「{name}」": "Delete “{name}”",
    /* 删除分类：空 / 非空都能删（整只文件夹进回收站）。有内容时确认框把里面的东西数清 ——
       不再是「非空不许删」，所以这里给的是「会一起没掉什么」，不是「请先移走」。 */
    "删除分类「{name}」？\n\n里面还有 {n} 个素材（共 {m} 条内容）和 {k} 个子分类，会一起删进系统回收站（可在资源管理器里还原）。\n· 引用这些素材的「素材」节点会变成「素材失联」（节点与连线保留，可手动重新绑定）\n· 文件夹里手工放进去的其它文件也一并进回收站\n\n确定删除？":
      "Delete the category “{name}”?\n\nIt still holds {n} asset(s) ({m} content item(s)) and {k} subcategor(ies) — all of them go into the system recycle bin together (you can restore them in the file manager).\n· “Asset” nodes referencing them will show “asset unavailable” (nodes and wires stay; you can rebind by hand)\n· Any other files you dropped into that folder go to the recycle bin as well\n\nDelete it?",
    "删除分类「{name}」？\n\n文件夹会删进系统回收站（可在资源管理器里还原）。":
      "Delete the category “{name}”?\n\nThe folder is deleted into the system recycle bin (you can restore it in the file manager).",
    "删除分类": "Delete category",
    "已删除分类（含 {n} 个素材，进系统回收站）：":
      "Category deleted with {n} asset(s) (moved to the system recycle bin): ",
    "已删除分类（进系统回收站）：":
      "Category deleted (moved to the system recycle bin): ",
    "在资源管理器中打开": "Open in file manager",
    "打不开该目录": "Cannot open that folder",
    /* 左树拖动重排：同级上下挪 / 整段分类搬进别的分类 / 顺序清单与撤销 */
    "移入其它分类…": "Move into another category…",
    "把「{name}」移入分类": "Move “{name}” into category",
    "整个素材库的根目录（把分类 / 素材拖到这一行＝移到根目录）":
      "The library root (drop a category / asset on this row to move it to the root)",
    "已调整顺序（Ctrl+Z 可撤销）": "Order changed (Ctrl+Z to undo)",
    "已移动（Ctrl+Z 可撤销）": "Moved (Ctrl+Z to undo)",
    "已移动 {n} 项（Ctrl+Z 可撤销）": "Moved {n} item(s) (Ctrl+Z to undo)",
    "调整顺序失败：": "Failed to change the order: ",
    "已撤销上一次重排": "Last reorder undone",
    "撤销失败：": "Undo failed: ",
    "无法回滚：目标已存在或原目录已改过，已保持现状。":
      "Cannot roll back: the target already exists or the original folder changed — nothing was restored.",
    /* 右栏 · 素材卡片 */
    "当前位置：": "Current location: ",
    "素材": "Asset",
    "新建素材": "New asset",
    "在当前分类下新建一个素材": "Create an asset in the current category",
    "上传为新素材": "Upload as new asset",
    "选择一个本机文件夹 → 按文件类型自动变成当前分类下的新素材（内容复制入库）":
      "Pick a local folder → it becomes a new asset in the current category, files mapped by type (contents copied into the library)",
    "显示名称": "Display name",
    "例如：主角人设 / 片头音乐": "e.g. Protagonist profile / Opening music",
    "新建素材 · {where}": "New asset · {where}",
    "请填写显示名称": "Please fill in a display name",
    "新建素材失败：": "Failed to create the asset: ",
    "已新建素材：": "Asset created: ",
    "（暂无内容）": "(no content yet)",
    /* 素材包类型徽标（左树素材行 · 卡片 · 详情头）：单一类型复用「文本 / 图像 / 音频 / 视频」词条 */
    "混合": "Mixed",
    "内容类型：": "Content types: ",
    "选择要上传为素材的文件夹": "Choose the folder to upload as an asset",
    "上传失败：": "Upload failed: ",
    "已上传为素材：{name}（内容 {n} 条）": "Uploaded as asset “{name}” ({n} item(s))",
    "已上传为素材：{name}（内容 {n} 条 · 跳过 {s} 个不支持的文件）":
      "Uploaded as asset “{name}” ({n} item(s), {s} unsupported file(s) skipped)",
    "删除素材（删进系统回收站，可在资源管理器里还原）":
      "Delete the asset (deleted into the system recycle bin, restorable in the file manager)",
    "删除素材「{name}」？\n\n素材文件夹会删进系统回收站（可在资源管理器里还原）。已插入画布的「素材」节点会显示为「素材失联」，节点本身保留。":
      "Delete the asset “{name}”?\n\nIts whole folder is deleted into the system recycle bin (you can restore it in the file manager). “Asset” nodes already on a canvas will show “asset unavailable”, but the nodes themselves stay.",
    "删除素材": "Delete asset",
    "已删除素材（进系统回收站）：":
      "Asset deleted (moved to the system recycle bin): ",
    "素材文件夹名（资源管理器里看到的名字）：":
      "Asset folder name (what the file manager shows):",
    "重命名素材文件夹": "Rename asset folder",
    "已重命名文件夹：": "Folder renamed: ",
    "移动素材到分类": "Move asset to category",
    "移动到分类…": "Move to category…",
    "移动": "Move",
    "目标分类": "Target category",
    "移动失败：": "Move failed: ",
    "已移动到：": "Moved to: ",
    "该分类下还没有素材：可先在素材库里「新建素材」或「上传为新素材」，再回来绑定。":
      "No assets in this category yet: use “New asset” or “Upload as new asset” first, then come back to bind one.",
    "这里还是空的。点上方「新建素材」建一个空素材，或「上传为新素材」把本机一个文件夹整体收进库里。":
      "Nothing here yet. Click “New asset” above for an empty one, or “Upload as new asset” to bring a whole local folder into the library.",
    "该分类本身没有素材，内容在子分类里（左侧选择子分类查看）。":
      "This category holds no assets of its own — its content lives in subcategories (pick one on the left).",
    "文件夹：": "Folder: ",
    /* 卡片动作 · 绑定 · 插入（「设置」「删除」「取消」等通用词已有译文，不再重复） */
    "绑定素材库内容": "Bind library content",
    "绑定这个素材": "Bind this asset",
    "用该素材绑定当前节点": "Bind the current node to this asset",
    "设置…": "Settings…",
    "改显示名称 / 描述，管理内容条目（每条＝节点的一对端子）":
      "Edit display name / description and manage content items (each item = one port pair on the node)",
    "素材设置界面尚未就绪": "Asset settings are not ready yet",
    "插入到画布": "Insert into canvas",
    "在当前画布创建一个绑定该素材的「素材」节点（库内容不变）":
      "Create an “Asset” node bound to this asset on the current canvas (library content untouched)",
    "复制到画布": "Copy to canvas",
    "打开文件夹": "Open folder",
    "在文件资源管理器中打开这个素材的文件夹":
      "Open this asset's folder in the file manager",
    "素材内容": "Asset content",
    "点击查看内容（可编辑 / 更换）": "Click to view the content (editable / replaceable)",
    "重新命名（文件夹）": "Rename (folder)",
    "素材节点尚未就绪": "Asset nodes are not ready yet",
    "插入失败：无法创建素材节点": "Insert failed: cannot create the asset node",
    "已插入素材：": "Asset inserted: ",
    /* 单条内容 → 独立节点（素材库条目行的「复制为节点」） */
    "复制为节点": "Copy as node",
    "把这一条正文复制成画布上的独立文本节点（内容内联，与素材库脱钩）":
      "Copy this text into a standalone text node on the canvas (content inlined, detached from the asset library)",
    "把这一条图像复制成画布上的独立图像节点（图片复制进画布资产，与素材库脱钩）":
      "Copy this image into a standalone image node on the canvas (the picture is copied into the canvas assets, detached from the asset library)",
    "只支持文本 / 图像：音频、视频条目暂时不能复制为节点":
      "Only text / image items are supported for now: audio and video items cannot be copied as nodes",
    "这条内容在素材库里已经取不到了：":
      "This content item can no longer be read from the asset library: ",
    "这条内容还没有实体文件，无法复制为图像节点":
      "This content item has no file on disk yet, so it cannot be copied as an image node",
    "画布节点尚未就绪，无法复制": "Canvas nodes are not ready yet — cannot copy",
    "复制失败：无法创建画布节点": "Copy failed: cannot create the canvas node",
    "已复制为独立节点：": "Copied as a standalone node: ",
    /* ── 素材节点（kind asset）：内容条目即端子 · body 内容列表 ── */
    "视频": "Video",
    "无效的输入端子": "Invalid input port",
    "内容 ": "Item ",
    "内容端子 ": "Content port ",
    "内容端子「": "Content port “",
    "输出内容「": "Outputs content “",
    "更换": "Replace",
    "素材节点（绑定素材库 · 内容条目即端子）":
      "Asset node (binds the library · content items are the ports)",
    "）· 与同名输出端子一一对应 · 连入即同步到该条目":
      "” · pairs 1:1 with the output port of the same name · wiring in syncs into that item",
    "）· 文本给字符串 · 图像 / 音频 / 视频给 file:/// URL":
      "” · text yields a string · image / audio / video yield a file:/// URL",
    "左右两个端子同一条目：输出即读出该条目的内容，连入只做检查，点「覆盖」才写入素材库":
      "Both ports are the same item: the output reads that item back, wiring in only checks — click “Overwrite” to write it into the library",
    "覆盖素材内容": "Overwrite asset content",
    "覆盖素材内容？": "Overwrite asset content?",
    "把该端子连入的内容覆盖进素材库（写前会再确认一次，可 Ctrl+Z 撤销）":
      "Overwrite the library item with what this port carries (you will be asked to confirm first · Ctrl+Z to undo)",
    "该端子连入的内容与素材库一致，无需覆盖":
      "This port already matches the library item — nothing to overwrite",
    "用该端子连入的内容覆盖素材库条目「{title}」？原有内容会进历史版本，可 Ctrl+Z 撤销。":
      "Overwrite the library item “{title}” with what this port carries? The previous content goes into version history · Ctrl+Z to undo.",
    "内容文件缺失（素材库里的实体文件不在了）":
      "Content file is missing (the physical file is gone from the asset library)",
    "在此输入文本内容（直接写进素材库该条目）":
      "Type text here (written straight into this library item)",
    "（无图像）点击下方按钮选择": "No image — pick one with the button below",
    "（无内容）点击下方按钮选择": "No content — pick a file with the button below",
    "（无内容）": "(no content)",
    " · 点击打开滑杆（上下拖，编辑与预览同时生效）":
      " · click to open the slider (drag up/down, applies to edit and preview alike)",
    "从本机选一个文件复制进素材库该条目（旧内容先进版本目录，可撤销）":
      "Pick a local file and copy it into this library item (the old one goes to the versions folder first · undoable)",
    "该素材还没有内容：点上方「设置」添加文本 / 图像 / 音频 / 视频":
      "This asset has no content yet: open Settings above to add text / image / audio / video items",
    "写入素材库失败：": "Failed to write into the asset library: ",
    "已保存到素材库：": "Saved to the library: ",
    "已更换内容：": "Content replaced: ",
    "素材节点是内容来源，不接受控制连线（▶ 请连真正要执行的节点）":
      "An asset node is a content source and takes no control wire (point ▶ at nodes that actually run)",
    "该素材还没有内容条目：请先在素材库为它添加内容":
      "This asset has no content items yet: add some in the asset library first",
    "没有与这条线类型匹配的空闲内容端子":
      "No free content port matches this wire’s type",
    "该内容端子已被占用": "That content port is already taken",
    "「{t}」端子是{w}内容，只接受{w}来源（当前是 {g}）：请改接同类来源，或在素材设置里换一个端子":
      "The “{t}” port holds {w} content and only accepts a {w} source (this one is {g}): rewire a matching source, or pick another port in the asset settings",
  });
  /* ── 素材库 · 素材节点的绑定 / 上传 / 失联（renderer/app-assets.js · app-canvas.js）── */
  Object.assign(EN, {
    /* 节点 body：未绑定 / 失联两块引导 */
    "未绑定素材": "Not bound to an asset",
    "绑定＝引用素材库里已有的素材；上传＝把本机一个文件夹整体收进素材库并绑定。内容永远存在素材库里，删掉画布也不会丢。":
      "Bind references an asset already in the library; Upload takes a local folder into the library and binds it. Content lives in the library — deleting the canvas never loses it.",
    "素材失联": "Asset out of reach",
    "素材库里找不到这个素材了（可能已被删除，或素材库根目录换过）。端子与标题保持原样，重新指定根目录或重新绑定即可接上。":
      "The library no longer has this asset (deleted, or the root folder changed). Ports and titles stay exactly as they were — set the root back or rebind to reconnect.",
    "素材库根目录还没有指定：指定后这里会自动接上。":
      "No asset-library root set yet — once you do, this reconnects by itself.",
    "重新绑定…": "Rebind…",
    "绑定…": "Bind…",
    "上传…": "Upload…",
    "重新扫描": "Rescan",
    "打开素材库": "Open asset library",
    "打开素材库，选一个已有素材绑定到本节点（端子按标题保号）":
      "Open the library and pick an existing asset to bind (ports keep their numbers by title)",
    "选本机一个文件夹 → 整体收进素材库成为新素材 → 自动绑定本节点":
      "Pick a local folder → it becomes a new asset in the library → this node binds to it",
    "在资源管理器里找回素材夹 / 换回原根目录后，点这里重新识别":
      "After you restore the asset folder in Explorer (or switch the root back), rescan here",
    "打开素材库对话框（左分类 · 右素材 · 可更改根目录）":
      "Open the asset-library dialog (categories left · assets right · root changeable)",
    "改显示名称 / 描述，并添加内容条目（每条＝一对端子）":
      "Edit display name / description and add content items (each item = one pair of ports)",
    "内容暂不可读：素材失联，重新绑定或找回素材夹后自动恢复":
      "Content unavailable while the asset is out of reach — it comes back after rebinding or restoring the folder",
    /* 浏览态（未 focus）轻量摘要：只列条目标题 + 类型，不读库、不渲染内容本体 */
    "绑定后未选中只显示内容标题；点选本节点才逐条展开内容本体。":
      "Once bound, an unselected node shows item titles only; select it to expand each item’s content.",
    "素材失联：点选本节点后看详情 / 重新绑定":
      "Asset out of reach: select this node to see details / rebind",
    "该素材还没有内容：点选本节点后逐条查看 / 添加":
      "This asset has no content yet: select this node to review / add items",
    "点选本节点后查看 / 编辑内容本体":
      "Select this node to view / edit the content itself",
    /* 头部徽标与 ⚙ */
    "失联": "Lost",
    "还没有绑定素材：在下方点「绑定…」或「上传…」":
      "No asset bound yet: use “Bind…” or “Upload…” below",
    "素材失联：素材库里找不到它了（端子与连线仍按原样保留）":
      "Asset out of reach: the library can’t find it (ports and wires kept as they were)",
    "素材：": "Asset: ",
    "库内路径：": "Library path: ",
    "内容条目：": "Content items: ",
    "设置（显示名称 / 描述 / 内容条目 · 改的就是素材库里那一份）":
      "Settings (display name / description / content items — edits the copy in the library)",
    /* 右键菜单 */
    "重新绑定素材库…（选一个素材接上 · 连线按标题保留）":
      "Rebind library asset… (pick an asset · wires follow titles)",
    "绑定素材库…（引用库里已有素材）": "Bind library asset… (reference something already in the library)",
    "上传…（选本机一个文件夹收进素材库并绑定）":
      "Upload… (take a local folder into the library and bind it)",
    "设置（名称 / 描述 / 内容）": "Settings (name / description / content)",
    "换绑到别的素材…（端子按标题保号）":
      "Rebind to another asset… (ports keep their numbers by title)",
    /* 绑定 / 上传动作回执 */
    "已绑定素材：": "Asset bound: ",
    "已绑定素材：{name}（还没有内容，点节点上的「设置」添加）":
      "Asset bound: {name} (no content yet — open “Settings” on the node to add some)",
    "已重新绑定：{name} · {n} 条对不上标题的连线已断开（Ctrl+Z 可撤销）":
      "Rebound: {name} · {n} wires whose titles no longer match were cut (Ctrl+Z undoes it)",
    "素材库里的内容条目变了：{n} 条对不上标题的连线已断开（可撤销）":
      "The asset’s content items changed in the library: {n} wires with no matching title were cut (undoable)",
    "选择要上传的文件夹（其中的文本 / 图像 / 音频 / 视频会成为素材内容）":
      "Choose the folder to upload (its text / image / audio / video files become the asset’s content)",
    "未选择文件夹，取消上传": "No folder chosen — upload cancelled",
    "已上传到素材库，但绑定节点失败": "Uploaded into the library, but binding the node failed",
    "其中 {n} 个文件类型素材库不收，已跳过": "{n} file(s) of unsupported types were skipped",
    "素材库根目录还没指定：先指定位置，或重新绑定到别处的素材":
      "No asset-library root yet: set one first, or rebind to an asset elsewhere",
    "该素材在素材库里找不到了：选一个素材重新绑定（连线按标题保留）":
      "This asset is no longer in the library: pick one to rebind (wires follow titles)",
    "还没有绑定素材，没有可打开的文件夹": "Nothing is bound yet — there is no folder to open",
    "素材已失联：在素材库里找不到对应文件夹":
      "Asset out of reach: no matching folder found in the library",
    "先绑定素材库内容，再设置它": "Bind the asset first, then edit its settings",
    "素材已失联，先重新绑定才能设置":
      "The asset is out of reach — rebind it before changing settings",
    "素材库界面未就绪（app-assets.js）": "Asset library UI not ready (app-assets.js)",
    "已重新扫描素材库": "Asset library rescanned",
    "重新扫描素材库失败": "Failed to rescan the asset library",
  });

  /* ── 素材库 · 素材设置对话框（renderer/app-assets.js · openAssetSettings）──
     条目 CRUD 与「条目即端子」的文案；中文为真源，以下为英文译文。 */
  Object.assign(EN, {
    "读取失败": "read failed",
    "素材设置": "Asset settings",
    "正在读取素材库…": "Reading the asset library…",
    "该素材已不在素材库里（可能被删除或换了根目录），素材设置已关闭":
      "This asset is no longer in the library (deleted, or the root folder changed) — asset settings closed",
    "素材设置（绑定选择中）": "Asset settings (while binding)",
    "素材文件夹（资源管理器里也能直接整理）":
      "Asset folder (you can also tidy it up in the file explorer)",
    "打开这个素材在素材库里的文件夹": "Open this asset's folder in the library",
    "重新扫描素材库，取库里此刻的内容":
      "Rescan the library and pick up what is on disk right now",
    "这个素材装的是什么（只给人看，不影响端子）":
      "What this asset holds (for humans only; does not affect ports)",
    "内容条目＝节点上的一对端子：这里的标题就是端子名，这里的顺序就是端子顺序。改动直接写进素材库，画布上所有绑定该素材的节点一起跟着变。":
      "A content item IS a pair of ports on the node: its title here is the port label, its order here is the port order. Edits go straight into the library, and every node bound to this asset follows.",
    "＋ 文本": "＋ Text",
    "＋ 图像": "＋ Image",
    "＋ 音频": "＋ Audio",
    "＋ 视频": "＋ Video",
    "从本机选图像文件复制入库（可多选）":
      "Pick image files on this machine and copy them into the library (multi-select)",
    "从本机选音频文件复制入库（可多选）":
      "Pick audio files on this machine and copy them into the library (multi-select)",
    "从本机选视频文件复制入库（可多选）":
      "Pick video files on this machine and copy them into the library (multi-select)",
    "还没有内容：点上方「＋ 文本」上传本机文本文件（或手写一条空正文），或「＋ 图像 / 音频 / 视频」从本机选文件入库。":
      "No content yet: press ＋ Text above to upload local text files (or start an empty body), or ＋ Image / Audio / Video to import those.",
    "拖动把手调整内容顺序（端子与已连数据线随内容移位 · ▲▼ 可逐格移动）":
      "Drag the handle to reorder items (ports and their wires move with them · ▲▼ move one step)",
    "上移一条内容（端子序号一并跟着走）":
      "Move this item up (its port index moves with it)",
    "下移一条内容（端子序号一并跟着走）":
      "Move this item down (its port index moves with it)",
    "端子名（会显示在节点左右两端的端子上）":
      "Port label (shown on both sides of the node)",
    "这条正文正被引用（输出端子已连出）· 点选本节点后可编辑":
      "This text is in use (its output port is wired out) · select the node to edit it",
    "按住上下拖动 = 调整这段正文框的高度（双击复位）":
      "Drag up/down to resize this body box (double-click to reset)",
    "类型在建立时定下（要换类型请新建一条并删掉这条）":
      "The type is fixed at creation (to change it, add a new item and delete this one)",
    "第 {n} 个输入端子 ↔ 第 {n} 个输出端子": "Input port {n} ↔ output port {n}",
    "连入只做检查，点端子上的「覆盖」并确认才写入素材库，输出即读出该条内容":
      "Wiring in only checks; press “Overwrite” on the port and confirm to write it into the library — reading out yields this item's content",
    "（还没有内容）": "(no content yet)",
    "库里的实体文件不在了：换一份内容即可恢复":
      "The file is gone from the library: pick new content to restore it",
    "编辑文本": "Edit text",
    "更换文件": "Replace file",
    "打开正文编辑框（写进素材库该条目的 .txt）":
      "Open the body editor (written into this item's .txt in the library)",
    "从本机选一个文件复制进来顶掉旧内容（旧内容进版本目录）":
      "Pick a local file to copy in over the old one (the old one goes to the versions folder)",
    "删除这条内容（端子一并消失 · 实体文件进回收站）":
      "Delete this item (its ports disappear · the file goes to the trash)",
    "保存素材资料失败：": "Failed to save the asset details: ",
    "已保存素材资料": "Asset details saved",
    "改内容标题失败：": "Failed to rename the content item: ",
    "已改端子名：{old} → {now}": "Port renamed: {old} → {now}",
    "调整内容顺序失败：": "Failed to reorder content: ",
    "已调整内容顺序：端子与已连数据线随内容移位":
      "Content reordered: ports and their wires moved with the items",
    "删除内容「{name}」？\n\n· 节点上这一对端子会消失，挂在它上面的连线一并断开（Ctrl+Z 可复原节点与连线）\n· 实体文件删进系统回收站（可在资源管理器里还原）":
      "Delete the content item “{name}”?\n\n· The pair of ports on the node disappears and any wire on them is cut (Ctrl+Z restores the node and the wires)\n· The file is deleted into the system recycle bin (you can restore it in the file manager)",
    "删除内容": "Delete content",
    "删除内容失败：": "Failed to delete the content item: ",
    "已删除内容：{name}（端子与连线可撤销 · 文件进系统回收站）":
      "Content deleted: {name} (ports and wires undoable · file moved to the system recycle bin)",
    "添加文本内容": "Add text content",
    "标题（＝端子名）": "Title (= port label)",
    "正文": "Body",
    "添加内容失败：": "Failed to add content: ",
    "已添加内容：{name}（末尾多出一对端子）":
      "Content added: {name} (a new pair of ports at the end)",
    "选择要添加的": "Pick the ",
    "文件（可多选）": " files to add (multi-select)",
    "已添加 {n} 条内容": "Added {n} content item(s)",
    "已添加 {n} 条内容（{s} 个文件类型素材库不收，已跳过）":
      "Added {n} content item(s) ({s} file type(s) the library does not accept were skipped)",
    "编辑文本内容 · {name}": "Edit text content · {name}",
    "保存到素材库": "Save to library",
    "写进素材库该条目的 .txt（旧内容先进版本目录 · 可撤销）":
      "Written into this item's .txt in the library (the old one goes to the versions folder first · undoable)",
    /* ── 文本条目也能「上传文件」：＋文本 的两条路 / 表单里的上传 / 条目行上传 ── */
    "新建文本内容：可从本机上传文本文件（可多选），也可手写一条空的正文":
      "New text content: upload text files from this machine (multi-select), or start an empty body and type it",
    "上传本机文本文件…（可多选）": "Upload local text files… (multi-select)",
    "选一个 / 多个文本文件复制进素材库，每个文件一条内容":
      "Pick one or more text files to copy into the library — each file becomes one content item",
    "手写一条空正文…": "Write an empty body by hand…",
    "新建一条空白的文本内容（库内落一个 .txt），在表单里写或再上传文件":
      "Create a blank text item (a .txt inside the library); type in the form or upload a file there",
    "正文（可留空，用下方「上传文件…」从本机导入）":
      "Body (can stay empty — use “Upload file…” below to import from this machine)",
    "上传文件…": "Upload file…",
    "上传文件": "Upload file",
    "从本机选一个文本文件（.txt / .md / .json …）把正文读进来，不用手打":
      "Pick a local text file (.txt / .md / .json …) and read its body in — no need to type it",
    "选择要上传的文本文件": "Choose the text file to upload",
    "读不到这个文件的文本内容：请改选 .txt / .md 这类纯文本文件":
      "Could not read this file as text: please pick a plain-text file such as .txt / .md",
    "已载入本机文本：{name}（可继续编辑，点确定才写进素材库）":
      "Loaded local text: {name} (keep editing if you like — it reaches the library only when you confirm)",
    "从本机选一个文本文件（.txt / .md / .json …）顶掉这条正文（旧内容进版本目录）":
      "Pick a local text file (.txt / .md / .json …) to replace this body (the old one goes to the versions folder)",
    "从本机选一个文本文件（.txt / .md / .json …）导入这条正文（旧内容先进版本目录，可撤销）":
      "Pick a local text file (.txt / .md / .json …) to import into this body (the old one goes to the versions folder first · undoable)",
    "文本文件过大（素材库的文本条目上限 16MB）":
      "the text file is too large (the asset library caps a text item at 16 MB)",
    /* ── 拖放落点反馈（素材库左树 / 右栏卡片区 / 素材设置框条目区共用）── */
    "松开即可添加": "Release to add",
    "拖入本机文件 / 文件夹即可添加":
      "Drag a local file / folder here to add it",
    "将新建素材": "Will create a new asset",
    "已添加 {n} 条内容到「{name}」":
      "Added {n} content item(s) to “{name}”",
    /* 拖入内容被拒 / 落点说清「这一处只收什么」（与上面同一族提示） */
    "拖入的内容素材库不收：这里只收文本 / 图像 / 音频 / 视频文件或文件夹":
      "This drop is not accepted here: the asset library only takes text / image / audio / video files or folders",
    "拖入的内容素材库不收：这里只收文本 / 图像 / 音频 / 视频文件":
      "This drop is not accepted here: the asset library only takes text / image / audio / video files",
    "文件夹请拖到素材库空白处（会新建一个素材）":
      "Drop a folder on the empty area of the asset library (it becomes a new asset)",
    "没有可添加的文件：素材库只收文本 / 图像 / 音频 / 视频":
      "No file can be added: the asset library only takes text / image / audio / video",
    /* 条目只读预览（灯箱）与读不到实体文件时的提示 */
    "预览这条图像内容（框内看图 · 只读，换图走「更换文件」）":
      "Preview this image item (view it in a box · read-only; use “Replace file” to swap it)",
    "只读预览这条正文（要看全 / 临时看一眼用，改内容走「编辑文本」）":
      "Read-only preview of this body (for a full or quick look; use “Edit text” to change it)",
    "预览图像内容 · {name}": "Preview image · {name}",
    "预览视频内容 · {name}": "Preview video · {name}",
    "预览文本内容 · {name}": "Preview text · {name}",
    "这段视频播不了（容器或编码不受支持，或文件读不到）：可用「在资源管理器中显示」交给外部播放器":
      "This video cannot be played here (unsupported container/codec, or the file cannot be read) — use “Show in File Explorer” and open it in an external player",
    "这段视频播不了（容器或编码不受支持）：用「打开原文件」看":
      "This video cannot be played here (unsupported container/codec) — use “Open original file”",
    "这段视频播不了（容器或编码不受支持，或文件读不到）：可用「打开原文件」交给外部播放器":
      "This video cannot be played here (unsupported container/codec, or the file cannot be read) — use “Open original file” to hand it to an external player",
    "这条内容还没有实体文件": "This content item has no file on disk yet",
    "读取失败：": "Read failed: ",
    /* 条目行的行内预览 + 悬停浮层（renderer/app-assets.js · 素材库右栏与素材设置框共用） */
    "内容预览": "Content preview",
    "大文件（{size}）：悬停看全文":
      "Large file ({size}): hover to read the full text",
    "文件缺失": "File missing",
    "正文过长，这里只显示前 20 万字符":
      "Text is very long — only the first 200,000 characters are shown here",
    "音频预览器不可用": "The audio previewer is unavailable",
    "这一类内容没有内嵌预览：用「打开原文件」看":
      "This kind of content has no inline preview — use “Open original file”",
    "打开原文件": "Open original file",
    "用本机默认程序打开这条内容的实体文件":
      "Open this item's file with the system default program",
    "在资源管理器中定位这条内容的实体文件":
      "Reveal this item's file in the file manager",
    "展开波形试听这条音频（鼠标停在这个播放键上即出现浮层）":
      "Expand the waveform to audition this audio (a preview pops up when you hover this play button)",
  });

  /* ── 节点「设置」统一跳窗（NODE_SETTINGS_FORMS · 摘要行 · 节拍 / 网络 / 媒体参数）──
     设置从节点 body 搬进 ⚙ 跳窗后新出现的文案；中文为真源，以下为英文译文。 */
  Object.assign(EN, {
    /* 窗口骨架：标题 / 收尾 / 兜底提示 */
    "设置 · ": "Settings · ",
    "完成并关闭": "Done & close",
    "该节点无可设置项": "This node has nothing to configure",
    "该节点无可设置项。": "This node has nothing to configure.",
    "（无设置项）": "(nothing to configure)",
    "设置表单渲染失败：": "Failed to render the settings form: ",
    "该节点已不在当前画布，设置窗口已关闭":
      "This node is no longer on the current canvas — the settings window was closed",
    "当前设置：": "Current settings: ",
    "点 ⚙ 在设置窗口中修改": "click ⚙ to change it in the settings window",
    "（当前值）": "(current value)",

    /* ⚙ 入口 tooltip（原「API / 设置」折叠按钮 → 一律开窗） */
    "点击打开设置窗口": "click to open the settings window",
    "设置（点击打开设置窗口修改参数）":
      "Settings (click to open the settings window and edit parameters)",

    /* 摘要行：各 kind「窗里能改什么」的一句话 */
    "服务商 / 模型 / 尺寸": "Provider / model / size",
    "预设 / 供应商 / 模型 / 思考强度": "Preset / provider / model / thinking effort",
    "预设 / 供应商 / 模型 / 思考强度 / 工作目录":
      "Preset / provider / model / thinking effort / workspace",
    "（空）点击节点即可编辑任务": "(empty) Click the node to edit the task",
    "预览形态：任务文本只读；点选本节点即可编辑并发送":
      "Preview: the task text is read-only — select this node to edit and send",
    "模式 / 尺寸 / 采样步数 / 显存优化": "Mode / size / sampling steps / VRAM options",
    "函数名 / 描述 / 增删输入输出参数（参数即端子）":
      "Function name / description / add & remove input and output params (a param is a port)",
    "工具名 / 描述 / 增删输入输出参数（参数即端子）":
      "Tool name / description / add & remove input and output params (a param is a port)",
    "保存路径 / 自动保存": "Save path / auto-save",
    "监视路径 / 轮询间隔": "Watched path / poll interval",
    "模式 / 计划时间 / 间隔 / Cron": "Mode / scheduled time / interval / Cron",
    "输出路数 / 步间间隔": "Output count / gap between steps",
    "输入路数 / 选择模式": "Input count / pick mode",
    "监听端口 / 通道 / 协议": "Listen port / channel / protocol",
    "目标地址 / 端口 / 通道 / 协议": "Target address / port / channel / protocol",
    "动作 / 补缺": "Action / fill gaps",

    /* MOSS-Music 音乐理解（moss_music）：预设 / 量化档 / 长音频（模型只剩 Instruct，不再有模型档选择） */
    "任务预设 / 量化档 / 长音频": "Task preset / quantization / long audio",
    "任务预设 / 量化档 / 长音频 / 输出上限":
      "Task preset / quantization / long audio / output cap",
    "单段输出上限": "Output cap per segment",
    "撞上限会自动把这段音频对半再切后合并；调大只影响速度":
      "Hitting the cap re-splits that stretch in half and merges it; raising it only costs speed",
    " · 已自动分块补齐": " · auto-split to stay complete",
    " · ⚠ 输出可能不完整（已达上限）": " · ⚠ output may be incomplete (cap reached)",
    "节点内只显示前 600 字；完整结果走「结果文本 / JSON / md 路径」端口或 md 文件（未截断）":
      "The node only shows the first 600 characters; the full text is on the result / JSON / md-path ports and in the md file (nothing is cut)",
    "输出达到 token 上限，结果可能不完整；可把「单段输出上限」调到 8192 重跑":
      "Output hit the token cap, so the answer may be incomplete; raise the per-segment output cap to 8192 and run again",
    "任务预设": "Task preset",
    "量化档": "Quantization",
    "完整分析": "Full analysis",
    "整曲描述": "Whole-track description",
    "时间戳歌词": "Timestamped lyrics",
    "曲式与和弦": "Form & chords",
    "情绪标签": "Mood tags",
    "长音频：开": "Long audio: on",
    "长音频：关": "Long audio: off",
    "预设决定发给模型的提问；自由提问填了就以它为准":
      "The preset picks the question sent to the model; a free-form question overrides it",
    "int8 ≥16GB · int4 ≥12GB（后端按此档装载；全精度档已移除）":
      "int8 needs ≥16GB · int4 needs ≥12GB (the backend loads at this level; the full-precision tier is gone)",
    "长音频（自动分块，30 分钟以上再开；更慢但不截断）":
      "Long audio (auto-chunking; turn on for 30+ minutes — slower but never truncated)",
    "长音频按静音切块后分段分析再合并，30 分钟以上再开":
      "Long audio splits at silences, analyses each chunk and merges the results; turn it on for 30+ minutes",
    "自由提问（留空用 ⚙ 里的任务预设）":
      "Free-form question (leave empty to use the ⚙ task preset)",
    "自由提问（端口 1 有输入：这里只读回显）":
      "Free-form question (port 1 has input: read-only echo here)",
    "本次提问取端口 1 的文本（预设与框内文字都不作数）；要改请改上游文本":
      "This run asks the text on port 1 (the preset and this box are ignored); edit the upstream text instead",
    "自由提问（预设已忽略）": "Free-form question (preset ignored)",
    "自由提问（预设已忽略） · 接入音频 / 视频 → ▶ 分析":
      "Free-form question (preset ignored) · connect audio / video → ▶ analyse",
    "已终止音乐理解（显存已释放）": "Music understanding stopped (VRAM released)",

    /* 生成类窗内小节与选项（含从内联 .n-api-panel 搬进来的档位） */
    "渲染": "Render",
    "生成": "Generate",
    "生成参数": "Generation parameters",
    "高级参数": "Advanced parameters",
    "自建工作流": "Custom workflow",
    "（未选择）": "(none selected)",
    "显存": "VRAM",
    "offload：关": "offload: off",
    "offload：开": "offload: on",
    "R2V 多参考": "R2V · multiple references",
    "FL2VA 首末帧": "FL2VA · first / last frame",
    "480p（0.4MP 抽卡）": "480p (0.4MP — gacha rolls)",
    "1080p（1920×1088 · 2MP）": "1080p (1920×1088 · 2MP)",
    "帧率 fps（1–60）": "Frame rate fps (1–60)",
    "帧率 fps": "Frame rate fps",
    "match（缩放匹配分辨率）": "match (scale to the output resolution)",
    "max（2048 短边 · 还原度更高更慢）":
      "max (2048 short edge — closer to source, slower)",
    "原生步跳过缓存 · 约 1.4–2×": "Skips native steps via cache · about 1.4–2×",
    "Sage 必须项：需 triton-windows + sageattention 成对安装；未就绪则拒绝启动后端与出片（关闭 = 本节点豁免）":
      "Sage is required: install triton-windows + sageattention as a pair; without it the backend will not start and nothing generates (off = exempt for this node)",
    "Sage 加速已就绪（sageattention + triton 复检通过），可以重试了":
      "Sage Attention is ready (sageattention + triton re-check passed) - you can retry now",
    "补装 Sage 失败：": "Installing Sage failed: ",
    "在该 venv 里补装 triton-windows + 与本机 Python / torch / CUDA 匹配的 sageattention 预编译 wheel，装完立刻复检（已就绪时只复核，不重装）":
      "Install triton-windows plus the prebuilt sageattention wheel matching this machine (Python / torch / CUDA) into that venv, then re-check right away (when it is already ready this only re-checks, it does not reinstall)",
    "按 head 分块降峰值显存": "Chunks per head to lower peak VRAM",
    "FFN 分块降峰值显存": "Chunks the FFN to lower peak VRAM",
    "采样后 unload，避免双 VAE 解码 OOM":
      "Unloads after sampling so two VAE decodes don't OOM",
    "VAE 前卸模型": "Unload the model before VAE",
    "补帧倍数": "Interpolation multiplier",
    "采样 / 质量 / 输出": "Sampling / quality / output",
    "采样器": "Sampler",
    "调度器": "Scheduler",
    "去噪 denoise": "Denoise strength",
    "视频位移 shift": "Video shift",
    "音频位移 shift": "Audio shift",
    "参考图尺寸": "Reference image size",
    "位深": "Bit depth",
    "封装格式": "Container format",
    "编解码": "Codec",
    "EasyCache 缓存区间": "EasyCache step range",
    "Sage 编译（需 Sage 且更慢更占显存）":
      "Sage compile (needs Sage; slower and uses more VRAM)",
    "取消生成请求": "Cancel the generation request",
    /* 排队中的生成节点：那一颗 ■ 摘掉的是「还没起跑」的排队项（本轮：等待中不再点不动） */
    "取消排队（这个任务还没起跑）": "Cancel the queued run (it has not started yet)",
    "该节点没有正在运行或排队中的任务": "This node has no running or queued task",
    "停止运行（立即中止）": "Stop the run (abort immediately)",
    "待运行 · 点头部 ▶ · 头部「设置」窗口里改参数":
      "Queued · press ▶ in the header · edit parameters in the “Settings” window",
    "（数组·多条线）": "(array · one wire per item)",

    /* 视频后处理节点（video_upscale / video_interp · 超分 / 补帧独立于 H3 生成） */
    "视频超分": "Video upscale",
    "视频补帧": "Video interpolation",
    "视频超分节点": "Video Upscale Node",
    "视频补帧节点": "Video Interpolation Node",
    "视频超分（Real-ESRGAN x4 / x2 超分 · 独立后处理）":
      "Video upscale (Real-ESRGAN x4 / x2 · standalone post-process)",
    "视频补帧（RIFE 补帧 · 独立后处理）":
      "Video interpolation (RIFE · standalone post-process)",
    "超分模型 / 倍率 / 目标长边 / 分块流式":
      "Upscale model / ratio / target long side / tiled streaming",
    "超分倍率": "Upscale ratio",
    "x4 倍率（Real-ESRGAN x4plus · 画质最好）":
      "x4 ratio (Real-ESRGAN x4plus · best quality)",
    "x2 倍率（输出只放大 2 倍 · 更快更省显存）":
      "x2 ratio (output magnified 2× only · faster, lighter on VRAM)",
    "输出相对源视频放大的倍数：x2 = 长宽各翻一倍（更快更省显存）；x4 = Real-ESRGAN 原生倍率；逐帧分块流式下倍率不再受内存限制":
      "How much the source is magnified: x2 doubles width and height (faster, lighter on VRAM); x4 is the Real-ESRGAN native ratio; with per-frame tiled streaming the ratio is no longer limited by system RAM",
    "输出长边像素上限（1280–7680）；逐帧分块流式下不再受内存限制；x2 倍率时还会被「源长边 × 2」封顶，源分辨率未知时不缩放":
      "Output long-side cap in pixels (1280–7680); per-frame tiled streaming no longer limits it by system RAM; with the x2 ratio it is additionally capped at source long side × 2, and no scaling is added when the source size is unknown",
    "补帧倍率 / 精度 / 逐帧流式":
      "Interpolation multiplier / precision / per-frame streaming",
    "超分": "Upscale",
    "补帧": "Interpolate",
    "长边": "Long side",
    "超分参数": "Upscale parameters",
    "补帧参数": "Interpolation parameters",
    "超分模型": "Upscale model",
    "目标长边（像素）": "Target long side (px)",
    "逐帧批量 per_batch": "Frame batch per_batch",
    "每次交给超分模型的帧数；低显存安全档保持 1（流式档逐帧处理，此项只影响图兜底链）":
      "Frames handed to the upscale model per call; keep 1 on the low-VRAM safe profile (the stream path is per-frame anyway; this only affects the graph fallback)",
    "24G 安全档": "24G safe profile",
    "低显存安全档（强制逐帧）": "Low-VRAM safe profile (force one frame at a time)",
    "分块 fp16 省显存，16G 机器也能跑 15 秒片；关闭后按 per_batch 批量，更快但更吃显存":
      "Tiled fp16 keeps VRAM low — a 16 GB machine can handle a 15-second clip; turning it off batches by per_batch (faster, hungrier)",
    "分块 tile（像素）": "Tile (px)",
    "流式超分的分块大小（像素）；显存只跟它有关，512 适合 16G 机器，0 = 后端默认 512":
      "Tile size for streaming upscale in pixels; VRAM depends only on it. 512 suits a 16 GB machine, 0 = backend default 512",
    "逐帧分块流式超分：常驻内存只与一个分块有关，与视频时长无关，16G 机器也能跑 15 秒级视频；4K（长边 3840）输出不再受内存限制。":
      "Per-frame tiled streaming upscale: resident memory depends only on one tile, not on clip length, so a 16 GB machine can handle a 15-second video; 4K (long side 3840) output is no longer limited by RAM.",
    "连续处理次数（1–10）；多次时输出命名为 #1、#2 …":
      "Number of passes (1–10); multiple passes are named #1, #2 …",
    "补帧倍率": "Interpolation multiplier",
    "2x（推荐 · 更快更省显存）": "2x (recommended · faster, lighter on VRAM)",
    "4x（更流畅 · 耗时更长）": "4x (smoother · takes longer)",
    "输出帧率相对源视频的倍数：逐帧流式下倍率不再受内存限制，只影响输出帧数与耗时":
      "How much the output frame rate is multiplied; with per-frame streaming the multiplier is no longer limited by RAM — it only affects the frame count and the time it takes",
    "清缓存间隔（帧）": "Cache clear interval (frames)",
    "每 N 帧清一次缓存；流式档每帧算完即写盘，此项只影响图兜底链":
      "Flush the cache every N frames; the stream path writes each frame as soon as it is done, so this only affects the graph fallback",
    "逐帧批量 batch_size": "Frame batch batch_size",
    "每次交给 RIFE 的帧数；流式档逐帧处理，此项只影响图兜底链":
      "Frames handed to RIFE per call; the stream path is per-frame, so this only affects the graph fallback",
    "缩放系数 scale_factor": "Scale factor scale_factor",
    "RIFE 内部缩放系数（1.0=原分辨率）；流式档同样生效，不改变输出分辨率":
      "RIFE internal scale factor (1.0 = native resolution); it applies to the stream path too and never changes the output resolution",
    "低显存安全档": "Low-VRAM safe profile",
    "低精度 fp16 省显存，16G 机器也能跑 15 秒片；关闭后按更高精度跑，更快但更吃显存":
      "Low-precision fp16 keeps VRAM low — a 16 GB machine can handle a 15-second clip; turning it off runs at higher precision (faster, hungrier on VRAM)",
    "逐帧流式补帧：常驻内存只与相邻两帧有关，与视频时长无关，16G 机器也能跑 15 秒级视频；4x 倍率同样不再受内存限制，只是耗时更长。":
      "Per-frame streaming interpolation: resident memory depends only on two adjacent frames, not on clip length, so a 16 GB machine can handle a 15-second video; 4x is likewise no longer limited by RAM, it just takes longer.",
    "1x（仅重编码）": "1x (re-encode only)",
    "控制输入（触发后处理）": "Control input (trigger post-process)",
    "源视频（待处理的视频）": "Source video (to process)",
    "源视频": "Source",
    "可选素材 ": "Optional asset ",
    "素材 ": "Asset ",
    "后处理节点控制输入端子为端口 0":
      "Post-process control input is port 0",
    "源视频端子需要视频文件路径或文本来源":
      "The source-video port needs a video path or a text source",
    "素材端子需要文本或媒体文件路径":
      "The asset port needs text or a media file path",
    /* 视频后处理节点运行态（执行体 / 头部动作 / 状态行） */
    "请连接源视频输入（端子 V）": "Connect a source video (port V)",
    "上游节点": "Upstream node",
    "源视频还没产出：上游「{name}」正在生成 / 排队，等它跑完再执行本节点（端子是连着线的，不是未连接）":
      "The source video is not out yet: upstream “{name}” is generating / queued. Run this node after it finishes (the port is wired, not disconnected).",
    "源视频没有产出：上游「{name}」失败了（{why}）。先修好上游再重跑本节点":
      "No source video was produced: upstream “{name}” failed ({why}). Fix the upstream, then re-run this node.",
    "源视频还没产出：上游「{name}」还没有输出视频。先执行上游，或重新执行本节点":
      "The source video is not out yet: upstream “{name}” has not output a video. Run the upstream first, or re-run this node.",
    "启动后端并处理…": "Starting the backend and processing…",
    "独立后处理 · 执行时自动启停 H3 后端":
      "Standalone post-process · starts/stops the H3 backend automatically",
    "运行视频超分后处理": "Run the video upscale post-process",
    "运行视频补帧后处理": "Run the video interpolation post-process",
    "取消后处理请求": "Cancel the post-process request",
    "源视频 → Real-ESRGAN 超分（x2 / x4）→ 缩放到输出长边":
      "Source video → Real-ESRGAN upscale (x2 / x4) → scale to the output long side",
    "源视频 → 逐帧流式 RIFE 补帧（fps 按倍数重算）":
      "Source video → per-frame streaming RIFE interpolation (fps rescaled by the multiplier)",
    "已取消视频后处理": "Video post-process cancelled",
    " 完成：": " done: ",

    /* save */
    "尚未设置路径。": "No path set yet.",
    "实际指向：": "Actually resolves to: ",
    "暂时无法解析（相对路径需要先在顶栏设工作目录）：":
      "Cannot resolve yet (a relative path needs a workspace folder in the top bar first): ",
    "聚合：全部条目合并保存": "Aggregate: all items saved together",
    "批量：按输入节点标题另存": "Batch: saved per input-node title",
    "（未设置保存路径）": "(no save path set)",
    "自动保存：开": "Auto-save: on",
    "自动保存：关": "Auto-save: off",
    "保存路径": "Save path",
    "文件名": "File name",
    "后缀待定": "suffix pending",
    "直接在这里改输出文件名，不必打开 ⚙；文件名默认不带后缀，输入类型确定后自动补 .md / .png / .wav / .mp4。":
      "Rename the output file right here — no need to open ⚙. The name carries no extension by default; once the input type is known, .md / .png / .wav / .mp4 is appended.",
    "输入类型已确定，落盘时补此后缀": "Input type is known; this extension is appended on save",
    "还没连上输入，内容类型未定，暂不决定后缀":
      "No input wired yet, so the content type — and the extension — is still undecided",
    "还没连上输入，内容类型未定：先写文件名（可不带后缀），落盘时按输入类型补 ":
      "No input wired yet, so the content type is undecided: write the file name (extension optional) and the right one is appended on save: ",
    "后缀由连进来的数据类型固定为 ": "The extension is fixed by the wired data type to ",
    "，写错会自动纠正。": " — wrong spellings are corrected automatically.",
    "聚合：全部条目合并保存为 {路径}": "Aggregate: save every item together as {path}",
    "批量：保存为 {路径}_{输入节点标题}": "Batch: save as {path}_{input node title}",
    "相对工作目录或绝对路径（": "Relative to the workspace folder or absolute (",
    "保存路径（": "Save path (",
    "）…": ")…",
    "有工作目录时可用相对路径；改顶栏工作目录后统一落盘到新目录。也可填绝对路径。后缀由输入类型固定。":
      "With a workspace folder you may use a relative path; changing that folder moves everything into the new one. Absolute paths work too. The extension is fixed by the input type.",
    "输出文件路径（图像 .png / 音频 .wav / 视频 .mp4 / 文本 .md）":
      "Output file path (image .png / audio .wav / video .mp4 / text .md)",

    /* wait_file */
    "（未设置监视路径）": "(no watched path set)",
    "监视路径（待生成的文件）": "Watched path (the file to wait for)",
    "轮询 ": "Polling every ",

    /* 节拍族 */
    " 路": " channel(s)",
    " 路 AND": "-channel AND",
    "多中选一 · ": "One of many · ",
    "间隔 ": "gap ",
    "无间隔": "no gap",
    "（未填）": "(empty)",
    "每隔 ": "every ",
    "下次 ": "next ",
    "计划时间（系统本地时间）": "Scheduled time (system local time)",
    "Cron 表达式（分 时 日 月 周）": "Cron expression (minute hour day month weekday)",
    " 个节点 · 头部 ▶ 武装，body 的「立即触发」不等到点直接跑一次":
      " node(s) · arm it with ▶ in the header; “Trigger now” in the body fires once without waiting",
    "延时时长": "Delay length",
    "延时 ": "Delays ",
    "输出路数（2–8）": "Output count (2–8)",
    "输入路数（2–8）": "Input count (2–8)",
    "每 ": "Every ",
    " 次放行 · 当前 ": " hit(s) before passing · now ",
    "每 N 次放行（2–99）": "Pass every N hits (2–99)",

    /* control */
    "动作": "Action",
    "补缺：只执行尚无输出的节点": "Fill gaps: only run nodes that have no output yet",
    "开启后点 ▶ 只跑还没有结果的已连接节点，避免重复跑已有输出":
      "When on, ▶ runs only the connected nodes that still have no result, so existing output isn't repeated",
    " 个节点：": " node(s): ",
    "尚未连接任何目标节点：从右侧端子拉线到要一键运行的节点。":
      "No target node wired yet: drag from the right-hand port to the node ▶ should run.",
    "（连线在画布上改，不在这里）": "(wires are changed on the canvas, not here)",

    /* 网络族 */
    "目标地址": "Target address",
    "对端地址：本机默认 127.0.0.1，可填远程 IP":
      "Peer address: 127.0.0.1 by default on this machine, remote IPs allowed",
    "监听端口": "Listen port",
    "目标端口": "Target port",
    "（0 = 用全局端口 ": " (0 = use the global port ",
    "节点端口；0=用全局设置端口（当前 ":
      "Node port; 0 = the port from global settings (currently ",
    "通道号（16bit）": "Channel number (16-bit)",
    "通道号（16bit 整数，0–65535）": "Channel number (16-bit integer, 0–65535)",
    "协议": "Protocol",
    "未监听 · 点击「开始监听」": "Not listening · press “Start listening”",
    "▶ 开始监听": "▶ Start listening",
    "■ 停止监听": "■ Stop listening",
    "已停止监听": "Stopped listening",
    "用 netdebug 调试本通道（预填协议/端口/通道，以客户端发送测试帧）":
      "Debug this channel in netdebug (protocol / port / channel prefilled, it sends a test frame as a client)",
    "启动时自动监听": "Listen automatically at startup",
    "勾选后，打开 MTNode 或切换到本画布时自动进入监听状态":
      "When checked, opening MTNode or switching to this canvas starts listening on its own",
    "端口": "Port",
    "全局 ": "global ",
    "通道": "Channel",
    "自动监听": "Auto-listen",
    "开": "on",
    "关": "off",

    /* 媒体生成（music / video / remotion / breeze 语音）参数与摘要 */
    "音色 ": "Voice ",
    "时长（秒）": "Duration (seconds)",
    "时长 ": "Duration ",
    "摇数（每次执行种子 +1）": "Reroll (seed +1 on every run)",
    "抽卡": "Rolls",
    "抽卡 ": "Rolls ",
    "种子 ": "Seed ",
    "格式": "Format",
    "工作流": "Workflow",
    "输出路径": "Output path",
    "输出文件路径；相对路径需先设顶栏工作目录。后缀由输出类型固定（语音跟随所选输出格式）。":
      "Output file path; a relative path needs a workspace folder in the top bar first. The extension is fixed by the output type (audio follows the chosen format).",
    /* ── 保存节点托管口径（媒体生成类一律可以留空输出路径：产物缓存进画布资产目录，
       接了保存节点再由它按自己的保存路径落盘）──
       实现：app.js 的 resolveMediaGenExport(managed) + app-nodes.js 的 mediaGenManagedTag；
       产物先落应用托管目录，命名与落盘归宿主与保存节点。
       这一套的界面文案（状态行的「托管目录 · 画布资产缓存」、路径栏 placeholder / 说明、
       动作按钮 tooltip 等）随各自实现就近登记：状态行那条见上面「未设置路径 / 托管目录」
       那一段（输出路径一族），改文案时两边一起改。 */
    /* H3 分段衔接（长视频）：video_gen 设置窗「生成」段（app-canvas.js 的 section / nsCheck / nsNumber） */
    "分段衔接（长视频无缝衔接）": "Clip chaining (seamless long video)",
    "衔接上一段视频": "Chain from the previous clip",
    "开启后节点多一个「↩ 上一段视频」输入端子：接上一段的成片，逐段生成即可拼成长视频。内置 FL2VA / R2V 都生效。":
      "Adds one more input port, “↩ previous clip”: feed it the finished previous segment and generate piece by piece to stitch a long video. Works in both built-in modes (FL2VA / R2V).",
    "引导帧数": "Guide frames",
    "重绘幅度": "Repaint strength",
    "重绘幅度 0.3–0.6 = 引导加重绘（推荐）：锚定构图并对引导区域重绘，重置画面状态、降低长视频劣化；填 0 = 纯引导。":
      "Repaint strength 0.3–0.6 = guidance plus repaint (recommended): the composition stays anchored while the guided region is repainted, resetting frame state and limiting degradation in long videos; 0 = guidance only.",
    "R2V（多参考）：衔接会占用一路参考视频（上限 3 路，连满时顶掉最后一路 V3），提示词按 <Video N> 引用这一路。":
      "R2V (multi-reference): chaining takes one reference-video slot (3 at most; when all three are wired, the last one — V3 — is replaced), so the prompt refers to it as <Video N>.",
    "自动补写续写声明": "Append the continuation note",
    "运行时在提示词末尾自动补一句官方口径的续写声明（Continue seamlessly from <Video N> …），告诉模型这一路参考视频就是上一段的续写起点。自己已经写过类似要求时可以关掉。":
      "At run time a continuation note in the official wording (“Continue seamlessly from <Video N> …”) is appended to the prompt, telling the model this reference video is where the previous clip continues from. Turn it off if you already wrote such a request yourself.",
    "占用参考视频": "takes reference video",
    "节点头部的蒙版小按钮，单击开 / 关（首次开启会打开蒙版编辑器），右键随时重新编辑。编辑器里用透明绿涂抹要重绘的区域，程序把它转成「透明=可编辑」的 Alpha 蒙版，与原图、提示词一起发给 gpt-image-2。":
      "The mask button on the node header toggles it on/off (the first turn opens the mask editor); right-click reopens the editor anytime. In the editor, paint the area to repaint in transparent green — it is turned into an alpha mask (transparent = editable) and sent to gpt-image-2 together with the source image and the prompt.",
    "接进来的文本按 Markdown 排版成 PDF：标题 / 列表 / 表格 / 代码块 / 图片都渲染，$…$ 与 $$…$$ 公式排成排版结果（与画布预览同一套公式渲染器）。\n\nPDF 只在点节点上的 ▶（或控制节点指挥）时生成，接线与上游更新不会自动落盘。":
      "Wired-in text is laid out as a PDF in Markdown: headings, lists, tables, code blocks and images all render, and $…$ / $$…$$ formulas are typeset (the same formula renderer as the canvas preview).\n\nThe PDF is generated only when you press ▶ on the node (or a control node triggers it); wiring and upstream updates never write it automatically.",
    /* 补：设置面里此前漏译的常用短语（角色 / 端口标签 / 媒体段位） */
    "角色与音色": "Role & voice",
    "{s} 秒": "{s} s",
    "输入参数": "Input parameters",
    "首帧": "First frame",
    "末帧": "Last frame",
    "上一段": "Previous segment",
    "信息": "Info",
    "预设 / 供应商 / 模型 / 思考强度 / 工作目录 / 中间产物":
      "Preset / provider / model / thinking effort / working folder / intermediates",
  });

  /* ── 本地语音后端后台安装（弹窗最小化到状态栏的 ovMin* 一套连同词条已随本轮需求移除） ── */
  Object.assign(EN, {
    "后台继续安装": "Continue in background",
    "安装中…（可点「后台继续安装」关闭此窗，进度在插件卡片上）":
      "Installing… (click \"Continue in background\" to close this window; progress stays on the plugin card)",
    "安装已在后台继续，可在「插件」卡片查看进度":
      "Installation continues in the background; see the plugin card for progress",
    "本地语音后端安装完成，可以开始转写了": "Local speech backend installed — transcription is ready",
    "本地语音后端安装失败：": "Local speech backend installation failed: ",
    "安装完成。": "Installation complete.",
  });

  Object.assign(EN, {
    "打开控制台": "Open console",
    "关闭控制台": "Close console",
  });

  /* ── 八个本地后端插件的卡片新语义 + 详情浮层内嵌 console（renderer/app-plugins.js）──
     本轮共识：插件不再自己呼出独立的后端窗口 → 卡片三颗按钮 = 安装 / 启用 / 控制台（启用只在已装时出现）；
     后端求助信号不再弹窗 → 卡片角标 + 状态行一句；状态与 console 内容显示在插件界面里。 */
  Object.assign(EN, {
    "启动": "Start",
    "启用": "Enable",
    "停用": "Disable",
    "启用中…（首次加载模型可能几分钟）": "Enabling… (the first model load can take minutes)",
    "启用中…（首次加载模型可能几分钟，按钮已置灰）":
      "Enabling… (the first model load can take minutes; the button is disabled)",
    "停用中…": "Disabling…",
    "控制台": "Console",
    "重装": "Reinstall",
    /* 本轮需求：插件卡片的入口 —— 卡片本体不再可点，信息走封面右上角那颗 ⓘ */
    "插件信息": "Plugin info",
    "正在读取插件状态…": "Reading plugin status…",
    "启动中…": "Starting…",
    "更新中…": "Updating…",
    "启动失败：": "Failed to start: ",
    "停止后端失败：": "Failed to stop the backend: ",
    "选择安装目录失败：": "Could not pick the install folder: ",
    " —— 可点「控制台」看日志": " — click “Console” to read the log",
    "后端提示": "Backend notice",
    "后端运行中": "Backend running",
    "后端未运行": "Backend stopped",
    "已安装（无常驻后端）": "Installed (no resident backend)",
    "托盘常驻": "tray resident",
    "清屏": "Clear",
    "已复制控制台内容": "Console content copied",
    "复制失败：请手动选中日志": "Copy failed — select the log manually",
    /* 清除日志 = 真清除（宿主把 console.log 清到 0 字节），不是只清显示 */
    "日志已清空（文件已清空，不是只清显示）": "Log cleared (the file itself is emptied, not just the view)",
    "清空日志失败：": "Could not clear the log: ",
  });

  Object.assign(EN, {
    "安装中…": "Installing…",
    "补装权重": "Download weights",
    "安装（国内镜像）": "Install (CN mirrors)",
  });
  /* ── 顶栏入口快捷键（renderer/app-keys.js）：键位真源 = index.html 的 data-shortcut ──
     快捷键本体与动作在 app-keys.js；hover 提示不再拼接「 · 快捷键 X」，该词条留作
     需要显式书写键位的调用点使用。 */
  Object.assign(EN, {
    "快捷键 {k}": "shortcut {k}",
  });

  /* ── 专家团：统一编辑所有专家的权限（renderer/app-team-recruit.js ·
        renderer/app-teamview.js · renderer/index.html 的 #teamPermAllBtn） ── */
  Object.assign(EN, {
    "权限": "Permissions",
    "统一编辑权限": "Edit permissions for all",
    "统一编辑所有专家的权限": "Edit permissions for all experts",
    "统一编辑入口未就绪": "The bulk permission editor isn't ready",
    "把所选范围内全部专家的权限统一设为下面选定的值；选「保持不变」的项维持各专家原样。":
      "Set every expert in the chosen scope to the values below; items left as “Keep unchanged” stay as they are.",
    "适用范围": "Scope",
    "工具许可": "Tool permissions",
    "工具许可表不可用": "The tool permission table is unavailable",
    "全部画布": "All canvases",
    "共 {n} 位专家": "{n} experts",
    "保持不变": "Keep unchanged",
    "应用更改": "Apply changes",
    "没有需要应用的改动": "Nothing to apply",
    "所选范围内还没有专家": "No experts in the chosen scope",
    "已统一设置 {n} 位专家的权限": "Updated permissions for {n} experts",
    "沙箱与越权审批档；专家只能在此档内收窄，不能扩权":
      "Sandbox and escalation approval preset; experts can only narrow within it, never widen it",
  });

  /* ── 设置窗「改动即时生效」改版（renderer/app-settings.js）：本页取消「保存并关闭」，
        每项改动当场写盘，底部状态行是唯一的落盘回执 ── */
  Object.assign(EN, {
    "改动即时生效": "Changes apply instantly",
    "正在保存…": "Saving…",
    "已即时生效 · ": "Applied · ",
    "保存失败：改动只在当前会话内生效": "Save failed: changes apply to this session only",
    "改动已即时生效，关窗前自动补一次写盘":
      "Changes already take effect; one final write runs when you close this",
    "这张卡的改动已即时生效，点「完成」收窗":
      "This card's changes take effect already; hit Done just to close it",
  });

  /* ── 会话工具条里的 grep 检索摘要（renderer/app-assist.js 的 dshGrepArgLabel ·
        app-plan.js 的计划面板同源）：入参名转成词条，include → 包括 / exclude → 排除 … ──
     这些标签都是「一个词」的通用串，别的功能以后可能也想用同一个键，所以只补表里还没有的：
     已存在的键一概不动（后写的 Object.assign 会悄悄覆盖前一条译文，是最难查的一类回归）。 */
  (function () {
    var grepLabels = {
      "匹配": "Match",
      "路径": "Path",
      "包括": "Include",
      "排除": "Exclude",
      "通配": "Glob",
      "输出模式": "Output mode",
      "多行": "Multiline",
      "忽略大小写": "Ignore case",
      "条数上限": "Max results",
      "偏移": "Offset",
      "上下文": "Context",
    };
    var add = {};
    for (var gk in grepLabels)
      if (!Object.prototype.hasOwnProperty.call(EN, gk)) add[gk] = grepLabels[gk];
    Object.assign(EN, add);
  })();

  /* ── 用户自建应用 · 新建流程（renderer/app-app-flow.js）──
     只补表里还没有的键：已存在的通用串（创建 / 取消 / 未知错误…）一概不动 ——
     后写的 Object.assign 会悄悄覆盖前一条译文，是最难查的一类回归。 */
  (function () {
    var appNewLabels = {
      "新建应用": "New app",
      "应用标题": "App title",
      "给用户看的名字（库页卡片与窗口标题都用它）":
        "The name users see (used on the library card and the window title)",
      "文件夹名": "Folder name",
      "4–64 位字母 / 数字 / 下划线 / 连字符，不能含点、空格或中文（它同时是这张画布的 id）":
        "4–64 letters / digits / underscore / hyphen; no dots, spaces or non-ASCII characters (it is also this canvas's id)",
      "应用会建在应用库根目录下的这个文件夹里（根目录可在库页修改）":
        "The app is created in this folder under the apps root folder (the root can be changed from the library page)",
      "应用目录：": "App folder: ",
      "请填写应用标题": "Please enter an app title",
      "文件夹名不合法：": "Invalid folder name: ",
      "该文件夹名已存在：": "That folder name already exists: ",
      "新建应用失败：": "Could not create the app: ",
      "应用目录已建好，但画布保存失败：":
        "The app folder was created, but saving the canvas failed: ",
      "已新建应用：": "App created: ",
      "应用 id 不合法": "Invalid app id",
      "该应用的画布不存在（可能在别处被删了）":
        "This app's canvas does not exist (it may have been deleted elsewhere)",
      "这个应用给用户做什么（待补全）。":
        "What this app does for the user (still to be filled in).",
      "入口 index.html + app.json；宿主能力走 window.appHost（文本 / 图像生成、本机存储、账号摘要），模型与工具留在主进程与画布一侧。":
        "Entry point index.html + app.json; host capabilities go through window.appHost (text / image generation, local storage, account summary), while models and tools stay on the main-process and canvas side.",
      /* ── 应用能力位（app.json 的 capabilities：textInput / showDictate / showAuthor / imageGen）────
         「应用设置」窗里的能力位复选框与卡片小标都用这一组词条（新建浮层已不再问能力）。 */
      "能力": "Capabilities",
      "需要文字输入": "Needs text input",
      "脚手架会带上语音听写模块（本机语音识别，首次用会自动下载模型）；要不要在窗口底部显示听写条，看下面那一项":
        "The scaffold ships the local dictation module (speech recognition on this machine; the model downloads on first use). Whether the bar shows at the bottom of the window is the next option",
      "显示听写条": "Show dictate bar",
      "在应用窗口底部显示宿主注入的听写条（🎤 听写）；勾上就默认显示，条尾可「收起」（只藏本次窗口，下次打开仍按本声明显示）":
        "Shows the host-injected dictate bar (🎤 Dictate) at the bottom of the app window; on means visible by default, with a “Hide” button that lasts for this window only",
      "作者标签": "Author tag",
      "在应用窗口左下角显示作者标签：平时隐藏，鼠标移上去显示「@作者 - v版本」，点一下看应用详情（作者取 app.json 的 author，没写就用当前登录账号昵称）":
        "Shows an author tag in the app window's bottom-left corner: hidden until you hover it, then “@author - vX.Y.Z”; click it for app details (the author comes from app.json's author, falling back to the signed-in account's nickname)",
      "需要图像生成": "Needs image generation",
      "需要语音合成": "Needs voice synthesis",
      "用 MTNode 已配好的图像能力出图：云端图像服务商（没配就用不了，界面会写清去哪配）":
        "Generates images with MTNode's configured image backends (cloud image providers; unavailable until one is configured, and the UI says where to set it up)",
      "用本机 Breeze TTS 2 合成语音（选音色角色 + 文本 → wav 落进画布工作目录）；以前这条只能跟「画布读写」一起开，现在单独一位":
        "Synthesizes speech with the local Breeze TTS 2 backend (voice preset + text → wav written into the canvas workdir). This used to require canvas read/write; it is its own option now",
      "这个应用需要什么能力：": "Which capabilities does this app need: ",
      "正在读取…": "Reading…",
      "能力没有变化": "Capabilities unchanged",
      /* 本轮改口径：能力位只写 app.json 的声明，入口页一个字都不动（旧的
         「重写入口页」那三句词条随实现一起删掉了） */
      "已更新能力位（入口页未改动，听写条 / 作者标签下次打开应用窗口生效）":
        "Capabilities updated (the entry page was not touched; the dictate bar / author tag applies the next time the app window opens)",
      "能力位只写 app.json 的声明：入口页（index.html）一个字都不动，你手改过的页面内容原样保留；听写条由宿主按声明注入，语音模块文件按需补撤。":
        "Capabilities only write the declaration in app.json: the entry page (index.html) is left byte-for-byte alone, so your hand edits stay. The host injects the dictate bar from that declaration, and the speech module files are added or removed as needed.",
      "这个应用声明的能力（在开发页「预览」条上的「应用设置」里改）":
        "Capabilities this app declares (change them in App settings on the Dev page preview bar)",
    };
    var add = {};
    for (var ak in appNewLabels)
      if (!Object.prototype.hasOwnProperty.call(EN, ak)) add[ak] = appNewLabels[ak];
    Object.assign(EN, add);
  })();

  /* ── llama.cpp 本地模型的「登记链」（本轮） ─────────────────────────────────
     词条分三处用：设置 · 服务商模型行的状态徽标与「部署 / 停止」（app-settings.js）、
     插件卡片上的安装目录冲突告警（app-plugins.js）、运行前自动加载的提示（app-boot.js）。
     与上面那块同口径：只补新词，已有键一律不动。 */
  (function () {
    var llamaNewLabels = {
      /* 状态徽标（插件给的是英文 status key，界面按这四条翻） */
      "未部署": "Not loaded",
      "加载失败": "Load failed",
      "本机 llama.cpp 的模型状态": "Model status in the local llama.cpp",
      "运行时会先自动加载它再继续（最多等 10 分钟）":
        "It is loaded automatically before a run continues (waits up to 10 minutes)",
      /* 模型行上的两颗按钮 */
      "部署": "Load",
      "停止": "Stop",
      "停止这个本地模型（后端服务照旧运行）":
        "Unload this local model (the backend service keeps running)",
      "现在就把这个模型加载起来（首次可能要几十秒）":
        "Load this model now (the first load can take tens of seconds)",
      "当前版本不支持在设置里管理本地模型":
        "This version cannot manage local models from Settings",
      "停止中…": "Stopping…",
      "已停止本地模型": "Local model unloaded",
      "本地模型已就绪": "Local model is ready",
      /* 运行前自动加载（节点 / 会话 / 助手共用） */
      "正在加载本地模型…": "Loading the local model…",
      "本地模型加载失败": "Could not load the local model",
      /* 插件卡片上的安装目录冲突 */
      "端口 ": "Port ",
      " 上跑的是另一份安装目录的 llama.cpp：":
        " is running a llama.cpp from a different install folder: ",
      "；当前插件配置的是 ": "; this plugin is configured for ",
      "。在你选之前，本机模型不会登记进 MTNode（避免把别人那份混进来）。":
        ". Until you choose, local models are not registered into MTNode (so the other copy's models never leak in).",
      "换端口起自己的": "Use our own on a free port",
      "继续用这份": "Keep using that one",
      "处理失败：": "Could not apply: ",
      "已换到端口 ": "Switched to port ",
      "；点「启用」启动这一份": "; press Enable to start this copy",
      "已改为继续使用端口上那份 llama.cpp":
        "Now using the llama.cpp already running on that port",
      "已改为继续使用端口上那份本地大模型服务":
        "Now using the Local LLM service already running on that port",
      "本地大模型工作台：模型探索与量化选择、显存适配评估、国内高速下载、自动接入会话与 OpenAI 兼容 API。":
        "Local LLM workstation: model discovery & quantization picker, VRAM fit estimation, CN-first downloads, chat integration & OpenAI-compatible API.",
      /* 设置 · 服务商卡上的两句状态提示（后端离线 / 安装目录冲突未决） */
      "llama.cpp 后端未启动：上面列的是本机已下载的模型（都标「未部署」）；选中其中任何一个，运行前会自动拉起后端并加载它。":
        "The llama.cpp backend is not running: the list above shows the models already downloaded on this machine (all tagged \u201cNot loaded\u201d). Picking one starts the backend and loads it before the run.",
      "本地大模型后端未启动：上面列的是本机已下载的模型（都标「未部署」）；选中其中任何一个，运行前会自动拉起后端并加载它。":
        "The Local LLM backend is not running: the list above shows the models already downloaded on this machine (all tagged \u201cNot loaded\u201d). Picking one starts the backend and loads it before the run.",
      "安装目录冲突未决：端口上跑的是另一份 llama.cpp，本机模型暂不登记 —— 请到顶栏「插件」的 llama.cpp 卡片上选一次。":
        "Unresolved install-folder conflict: the port is serving a different llama.cpp, so local models are not registered yet \u2014 choose once on the llama.cpp card under Plugins in the top bar.",
      "安装目录冲突未决：端口上跑的是另一份本地大模型服务，本机模型暂不登记 —— 请到顶栏「插件」的「本地大模型」卡片上选一次。":
        "Unresolved install-folder conflict: the port is serving a different Local LLM service, so local models are not registered yet \u2014 choose once on the Local LLM card under Plugins in the top bar.",
    };
    var add = {};
    for (var ak in llamaNewLabels)
      if (!Object.prototype.hasOwnProperty.call(EN, ak)) add[ak] = llamaNewLabels[ak];
    Object.assign(EN, add);
  })();

  /* 工作目录占用与清理（renderer/app-ws-temp.js + 主进程 workspace-temp.js）：
     顶栏工作目录右侧那颗按钮与设置里的同名入口共用同一个面板。
     新词条一律走这张增量表，避免在几百行的大字典里找位置时改错行。 */
  (function () {
    var wsTempLabels = {
      /* ── 顶栏按钮 / 面板骨架 ── */
      "工作目录占用与清理（.mtnode / .mtnode-input / recordings）":
        "Workspace disk usage & cleanup (.mtnode / .mtnode-input / recordings)",
      "工作目录占用与清理": "Workspace disk usage & cleanup",
      "工作目录共 {size} · {n} 个文件": "Workspace total: {size} · {n} files",
      "已排除：": "Excluded: ",
      "清理一律进系统回收站，可在资源管理器还原":
        "Everything is moved to the system Recycle Bin and can be restored in File Explorer",
      "重新统计": "Rescan",
      "清理选中": "Clean selected",
      "关闭": "Close",
      "取消": "Cancel",
      "移入回收站": "Move to Recycle Bin",
      "清理工作目录临时文件": "Clean workspace temp files",
      "正在统计工作目录…": "Scanning the workspace…",
      "统计失败": "Scan failed",
      "当前宿主没有提供统计接口": "This host does not expose the scan API",
      "这张画布还没有工作目录：先在顶栏「工作目录」选一个文件夹":
        "This canvas has no workspace yet: choose a folder in 「Workspace」 on the top bar first",
      "工作目录不存在或不是有效文件夹：请重新选择后再统计":
        "The workspace folder is missing or not a valid folder: pick it again and rescan",
      "这个工作目录里没有 .mtnode / .mtnode-input / recordings，也没有其它 . 开头的临时目录":
        "No .mtnode / .mtnode-input / recordings, and no other dot-folders, in this workspace",
      "已选 {n} 项 · {size}": "Selected {n} items · {size}",
      "尚未勾选": "Nothing selected yet",
      "{n} 个文件": "{n} files",
      "全选 / 全不选这一组": "Select / clear this group",
      "正在渲染：不能清理": "Rendering right now: cannot clean",
      "勾选后点「清理选中」移入系统回收站":
        "Tick items, then press 「Clean selected」 to move them to the Recycle Bin",
      "展开 / 收起明细": "Expand / collapse details",
      "先勾选要清理的项": "Tick what you want to clean first",
      "将把 {n} 项（{size}）移入系统回收站。\n\n正在渲染的工程与其它程序的占用不会被删；删不掉的文件会汇总报告。要清理吗？":
        "Move {n} items ({size}) to the system Recycle Bin?\n\nProjects that are rendering and files held by other programs are left alone; anything that cannot be deleted is reported afterwards.",
      "清理失败：{err}": "Cleanup failed: {err}",
      "已移入回收站：{n} 项 · {size}": "Moved to the Recycle Bin: {n} items · {size}",
      "；{n} 项没删掉（可能正被别的程序占用）：":
        "; {n} items could not be deleted (possibly held by another program): ",
      /* ── 扫描结果里的类别标签与说明 ── */
      "工程源码": "Project source",
      "渲染配置": "Render config",
      "素材副本": "Media copies",
      "校验片": "Verification clip",
      "旧浏览器缓存": "Old browser cache",
      "成片": "Rendered video",
      "粘贴图 / 截图": "Pasted images / screenshots",
      "用户产物": "User output",
      "其它隐藏目录": "Other dot-folders",
      "其它": "Other",
      "渲染工程": "Render project",
      "正在渲染：这一项不会出现在待清理列表里":
        "Rendering right now: this item is not offered for cleanup",
      "属于其它画布，默认不勾选": "Belongs to another canvas: not ticked by default",
      "已经没有对应节点": "No canvas node uses this folder any more",
      "录音是用户产物，默认不勾选":
        "Recordings are your own output, so they are not ticked by default",
      "不是 MTNode 建的目录：只统计，默认不勾选":
        "MTNode did not create this folder: it is measured only and not ticked by default",
      "不在可清理范围内：已跳过": "Not in the cleanable set: skipped",
      "成片默认不清理：清了要重新渲染才能再拿到":
        "Rendered videos are not ticked by default: cleaning them means rendering again",
      /* ── 设置 ·「存储占用与清理」里的入口 ── */
      "工作目录临时文件…": "Workspace temp files…",
      "统计并清理当前画布工作目录里的 .mtnode / .mtnode-input / recordings（打开的是顶栏那颗按钮同一个面板）":
        "Measure and clean .mtnode / .mtnode-input / recordings in this canvas workspace (opens the same panel as the top-bar button)",
      "工作目录里的渲染工程、粘贴图与录音：与顶栏工作目录右侧那颗按钮同一个面板":
        "Render projects, pasted images and recordings in the workspace: same panel as the button right of the top-bar workspace",
    };
    var add = {};
    for (var wk in wsTempLabels)
      if (!Object.prototype.hasOwnProperty.call(EN, wk)) add[wk] = wsTempLabels[wk];
    Object.assign(EN, add);
  })();

  /* ── 子代理运行提示（本次需求）──────────────────────────────────────
     引擎的 subagent 工具一调用就返回，活在后台上跑；父会话那一轮常常先 idle。
     这四个入口（会话工具卡 / 左栏会话行 / 左下运行队列 / 助手栏状态条）的文案
     共用这一批词条，键仍是中文原文（见 I18n.t 的口径）。 */
  (function () {
    var subagentLabels = {
      " 子代理": " subagents",
      "子代理 {n}": "Subagent {n}",
      "运行中": "running",
      "已完成": "done",
      "已失败": "failed",
      "用时 ": "elapsed ",
      "失败原因：": "Failure reason: ",
      "结束原因：": "Stop reason: ",
      "未提供": "not provided",
      "子代理在后台跑：它一调用就立刻返回了，父这一轮可能已经收尾。跑完会自动转成「已完成」，不用等它。":
        "The subagent is running in the background: the call returned immediately, so this turn may already be finished. It flips to done on its own; there is nothing to wait for.",
      "点击打开它所在的那条会话": "Click to open the session it belongs to",
      "所属会话": "Session",
      "中断这只子代理（父会话那一轮已经收尾，停的只是后台子任务）":
        "Interrupt this subagent (the parent turn is already finished; only the background task stops)",
      "找不到这只子代理所属的会话": "The session this subagent belongs to is gone",
      "中断失败": "Interrupt failed",
      "已请求中断该子代理": "Interrupt requested for this subagent",
      "当前引擎不支持中断子代理": "This engine cannot interrupt subagents",
      "该子代理所在的会话已经不在运行": "The session that owns this subagent is no longer running",
      "这条会话还有子代理在后台跑（父这一轮可能已经收尾）：":
        "This session still has subagents running in the background (its own turn may already be finished):",
      "跑完会自动转成「已完成」，不用等它；要停可在左下运行队列里点 ■":
        "They flip to done on their own, so there is nothing to wait for; to stop one, click ■ in the run queue at the bottom left",
    };
    var add = {};
    for (var k in subagentLabels) add[k] = subagentLabels[k];
    Object.assign(EN, add);
  })();

  var locale = "zh";

  function t(key, vars) {
    if (key == null || key === "") return "";
    var s;
    if (locale === "en" && Object.prototype.hasOwnProperty.call(EN, key)) s = EN[key];
    else s = String(key); /* 键就是中文原文：zh 界面原样回显 */
    if (vars && typeof vars === "object") {
      s = s.replace(/\{(\w+)\}/g, function (_, k) {
        return vars[k] == null ? "" : String(vars[k]);
      });
    }
    return s;
  }

  function setLocale(l) {
    locale = l === "en" ? "en" : "zh";
    return locale;
  }

  function getLocale() {
    return locale;
  }

  /* ── Agent 语言口味（交流语言偏好）──────────────────────────────
     界面语言（中 / EN）决定 agent 用什么语言与人交流，并期望它自己与
     它派生的每个 agent 都用该语言回答。真源只在这里，各注入点不得自写一份。
     纯 locale 派生、无 DOM 依赖，渲染层与主进程（require 本文件）共用。 */
  var AGENT_LANG_LABEL = { zh: "中文（简体）", en: "English" };

  function agentLangCode() {
    return locale === "en" ? "en" : "zh";
  }

  function agentLangLabel() {
    return AGENT_LANG_LABEL[agentLangCode()];
  }

  /* 每次 agent 运行注入系统提示的语言段（两种语言各写一份，模型不会漏读） */
  function agentLangTaste() {
    if (agentLangCode() === "en") {
      return [
        "【Language Taste · 交流语言】The MTNode UI language is English (en) — 请用英文与用户交流。",
        "1. Communicate in English throughout: your questions, plans, progress notes, tool-purpose lines, summaries and final answers must all be written in English.",
        "2. Expect the user to write in English, and expect every agent you spawn (subagent, bound dev session, smart node run) to answer in English as well.",
        "3. Keep code, file paths, commands, identifiers and API field names verbatim; quoted source material may stay in its original language with an English explanation.",
        "4. This taste governs communication only — do NOT translate the user's own material: fact-database records, table cells and file bodies you write keep the language of the source.",
        "5. Other sections of this prompt may be written in Chinese — those only describe your duties, they never change the language you answer in.",
        "6. If the user explicitly asks for another language in this conversation, follow the user and keep that choice for the rest of the conversation.",
      ].join("\n");
    }
    return [
      "【语言口味 · 交流语言】当前 MTNode 界面语言为中文（简体）。",
      "1. 全程用中文交流：你的提问、计划、进度说明、工具用途、摘要与最终回答一律用中文书写。",
      "2. 期望用户以中文书写，也期望你派生的每个 agent（子任务、功能块绑定会话、智能节点运行）都用中文回答。",
      "3. 代码、文件路径、命令、标识符与 API 字段名保持原文；引用的外部资料可保留原语言并补一句中文说明。",
      "4. 这条口味只管「交流」，不要翻译用户资料：事实库记录、表格单元格与写回文件的正文都沿用资料原本的语言。",
      "5. 本提示的其它段落可能以英文书写——那些只描述你的职责，不改变你的回答语言。",
      "6. 用户在本会话里明确指定其他语言时，以用户为准，并在该会话中沿用。",
    ].join("\n");
  }

  function applyDom(root) {
    if (typeof document === "undefined") return;
    var doc = root || document;
    var skipLive = {
      ovTitle: 1,
      saveState: 1,
      agentSend: 1,
      assistSend: 1,
      agentCtx: 1,
      logoSub: 1,
    };
    doc.querySelectorAll("[data-i18n]").forEach(function (el) {
      if (skipLive[el.id]) return;
      var key = el.getAttribute("data-i18n");
      if (key) el.textContent = t(key);
    });
    doc.querySelectorAll("[data-i18n-title]").forEach(function (el) {
      var key = el.getAttribute("data-i18n-title");
      if (!key) return;
      var val = t(key);
      /* 键位不再并进 hover 提示：顶栏图标按钮的可见文字已说明自身，键位只由
         renderer/app-keys.js 读 index.html 的 data-shortcut 生效。 */
      /* 顶栏入口用 data-tip 做即时 hover 提示（原生 title 有延迟）：
         .btn-ico = 图标按钮，.tb-view = 画布 / 会话 / 专家团三颗视图按钮。 */
      if (
        el.classList &&
        (el.classList.contains("btn-ico") || el.classList.contains("tb-view"))
      ) {
        el.setAttribute("data-tip", val);
        el.removeAttribute("title");
      } else {
        el.title = val;
      }
    });
    doc.querySelectorAll("[data-i18n-placeholder]").forEach(function (el) {
      var key = el.getAttribute("data-i18n-placeholder");
      if (key) el.placeholder = t(key);
    });
    doc.querySelectorAll("[data-i18n-html]").forEach(function (el) {
      var key = el.getAttribute("data-i18n-html");
      if (key) el.innerHTML = t(key);
    });
  }

  /* ── 素材库 T6：端子连入同步 ＋ 库内容随撤销回滚（中英成对） ── */
  Object.assign(EN, {
    "素材库不可用": "asset library is not available",
    "素材或条目不存在": "asset or content entry not found",
    "素材库正在回滚，请稍等一下再撤销 / 重做":
      "The asset library is still rolling back — please wait a moment before undoing / redoing",
    " · 素材库内容已回滚（{n} 项）":
      " · asset library rolled back ({n} item(s))",
    " · 素材库有 {n} 项没能回滚":
      " · {n} asset library item(s) could not be rolled back",
    "（旧内容仍在该素材的 .versions 目录里）":
      " (the previous copy is still in that asset's .versions folder)",
    "这个端子目前没有连入内容": "this port has nothing wired into it right now",
    "已覆盖到素材库：": "Overwritten into the asset library: ",
    "（Ctrl+Z 可撤销）": " (Ctrl+Z to undo)",
    "覆盖失败：": "Overwrite failed: ",
  });

  /* ── 素材库 T7：主进程侧（assets-store.js）错误串 ──
     这些串由 registerAssetsIpc 收到的 t() 翻译后回传，渲染层原样进 toast（例如
     「删除失败：…」），所以英文界面必须有译文 —— 与 tools-store.js 同一惯例。 */
  Object.assign(EN, {
    "素材库存储未初始化（缺少数据目录）":
      "asset storage is not initialized (no data directory)",
    "尚未指定素材库根目录": "no asset library root folder has been chosen yet",
    "请选择素材库根目录": "choose the asset library root folder",
    "素材库根目录必须是绝对路径": "the asset library root must be an absolute path",
    "该路径不是文件夹": "that path is not a folder",
    /* 备份（assets-store.js · assets:backup） */
    "素材库根目录不存在": "the asset library root folder does not exist",
    "请选择备份的目标文件夹": "choose a destination folder for the backup",
    "备份目标必须是绝对路径": "the backup destination must be an absolute path",
    "备份目标不能是素材库自身或它里面的文件夹":
      "the backup destination cannot be the library itself or a folder inside it",
    "请选择一个存在的文件夹": "choose a folder that exists",
    "非法路径": "illegal path",
    "路径不存在": "that path does not exist",
    "同名文件已存在": "a file with the same name already exists",
    "复制校验不一致，事实库未迁移": "copy verification failed — the fact library was not moved",
    "非法路径（越出素材库根目录）": "illegal path (escapes the asset library root)",
    "缺少路径": "missing path",
    "名称不能为空": "the name cannot be empty",
    "文件夹名称不能为空": "the folder name cannot be empty",
    "目录不存在": "that folder does not exist",
    "素材不存在": "asset not found",
    "内容条目不存在": "content entry not found",
    "内容文件缺失": "the content file is missing",
    "历史版本不存在": "that history version does not exist",
    "源文件不存在": "the source file does not exist",
    "没有内容可写入": "there is nothing to write",
    "写入失败": "write failed",
    /* 回收站两条路都走完东西还在原地（占用）：报失败，绝不糊一个「已删除」的假成功 */
    "删除失败：里面还有文件正被别的程序占用，请关掉它再重试":
      "delete failed: a file inside is still in use by another program — close it and try again",
  });

  /* ── 智能体侧的素材库 / 窗口截图（工具 mtnode_assets · renderer/app-assets.js
     的 assetAgent* / app-db.js 的 handleAssetToolEvent）──
     准备素材类运行（交付 · 素材交付、分镜参考图、界面静帧截图）靠这只工具拿到
     「人物三视图」这类库内素材的本机路径，并把 MTNode 窗口当下拍成静帧 PNG。 */
  Object.assign(EN, {
    "素材库里没有匹配的素材": "no asset in the library matches",
    "素材库里没有这个素材：": "no such asset in the library: ",
    "该素材里没有匹配的内容条目": "that asset has no matching content entry",
    "没有取到内容条目": "no content entry was returned",
    "条目 index = 绑定该素材的素材节点上的端子序号；read 可用 id / rel / itemId / index 取具体一条。":
      "An item index equals the port number of an 素材节点 bound to that asset; read takes a concrete one via id / rel / itemId / index.",
    "把 items[].path 交给 mtnode_vision 看图，或直接作为交付端子对应的文件路径。":
      "Hand items[].path to mtnode_vision to actually look at the picture, or use it as the file path of the matching delivery terminal.",
    "素材库还没有指定保存位置（顶栏「素材库」→ 指定根目录）":
      "the asset library has no root folder yet (top bar 「素材库」→ choose a root folder)",
    "当前环境不支持窗口截图": "this environment cannot take window screenshots",
    "截图只能保存为 .png / .jpg / .webp：": "a screenshot can only be saved as .png / .jpg / .webp: ",
    "截图失败：": "screenshot failed: ",
    "截图失败：主进程没取到画面（MTNode 窗口最小化或不可见）。请先把窗口显示出来再拍。":
      "screenshot failed: the main process got no picture (the MTNode window is minimized or hidden). Show the window first, then retry.",
    "已是宿主写好的静态 PNG（不是录屏）。要核对图里内容，把 path 交给 mtnode_vision；要真的更大更清楚，先让用户把 MTNode 窗口拉大（或传 maximize:true）。":
      "This is a static PNG already written by the host (not a recording). To check what is in it, hand path to mtnode_vision; for a genuinely bigger, clearer still, have the user enlarge the MTNode window (or pass maximize:true).",
    "未知素材操作：": "unknown asset action: ",
    /* 工具许可面板：新增的「素材库与截图」一档 */
    "素材库与截图": "Asset library & screenshots",
    "读素材库 / 窗口截图": "Read library / window screenshot",
    "列出素材库、取内容条目的本机路径、把 MTNode 窗口拍成静帧 PNG":
      "List the library, resolve a content entry's local path, and shoot the MTNode window as a still PNG",
    /* ── 桌面 / 窗口截图（desktop-capture.js · 内置工具「屏幕 / 窗口截图」）── */
    "桌面截图未初始化（缺少输出目录）": "desktop capture is not initialised (no output folder)",
    "桌面截图目前在 Windows 上实现（PowerShell + GDI）：本机是 ":
      "desktop capture is currently implemented on Windows (PowerShell + GDI): this machine runs ",
    "。拍 MTNode 自己的窗口 / 画布请用画布拍照类能力。":
      ". To shoot MTNode's own window / canvas, use the canvas snapshot capability.",
    "截图脚本执行失败": "the capture script failed to run",
    "截图脚本没有返回结果": "the capture script returned no result",
    "截图脚本超时（": "the capture script timed out (",
    " 秒）": " s)",
    "截图脚本退出码 ": "the capture script exited with code ",
    "找不到 PowerShell（桌面截图不可用）":
      "PowerShell was not found (desktop capture is unavailable)",
    "未知截图模式：": "unknown capture mode: ",
    "没找到匹配的窗口（关键字 / hwnd / pid 都对不上）：":
      "no matching window (the keyword / hwnd / pid did not match any window): ",
    "没有匹配的屏幕（屏幕 id / 名称 / 序号都对不上）：":
      "no matching screen (the screen id / device name / index did not match any screen): ",
    "这个窗口当前最小化了（最小化的窗口拍出来只会是黑图）：先把它显示出来再拍 —— ":
      "this window is minimised right now (a minimised window only yields a black picture): show the window first, then shoot — ",
    "取窗口位置失败（窗口可能正在创建 / 关闭）":
      "could not read the window rectangle (the window may be opening or closing)",
    "被拍对象当前没有可见区域（最小化了？）：先把它显示出来再拍":
      "the target currently has no visible area (minimised?): show it first, then shoot",
    "截图区域为空（偏移 / 尺寸超出被拍对象范围？）":
      "the capture region is empty (offset / size outside the target?)",
    "这个窗口当前不在屏幕上（最小化 / 已隐藏），拍出来只会是一张黑图：":
      "this window is not on screen right now (minimised / hidden); the shot would only be a black picture: ",
    "桌面截图后端未接线（主进程未注入 fnRuntime.screenCapture）：mtnode.screenShot 暂不可用":
      "the desktop capture backend is not wired (main.js did not inject fnRuntime.screenCapture): mtnode.screenShot is unavailable",
    "未知的桌面截图动作：": "unknown desktop capture action: ",
    "PDF 解析后端未接线（主进程未注入 fnRuntime.pdfConvert）：mtnode.readPdf 暂不可用":
      "the PDF parsing backend is not wired (main.js did not inject fnRuntime.pdfConvert): mtnode.readPdf is unavailable",
    "未知的 PDF 解析动作：": "unknown PDF parsing action: ",
    "PDF 写出后端未接线（主进程未注入 fnRuntime.pdfWrite）：mtnode.writePdf 暂不可用":
      "the PDF writing backend is not wired (main.js did not inject fnRuntime.pdfWrite): mtnode.writePdf is unavailable",
    /* 函数运行桥（fn-runtime.js）的兜底报错两类：①「桥没接线」（主进程没注入对应
       后端）②「未知动作」。fn-runtime 跑在 worker 线程、不 require 本文件，文案在
       主进程 / 渲染层两个界面语言下都得有译文；未知动作的后缀 「(空)」半角括号也
       一并给词条（桌面截图那条 unknown action 同样用它兜底）。 */
    "mtnode 桥未接线（缺少 call）": "the mtnode bridge is not wired (missing call)",
    "mtnode.ai：函数节点的 AI 调用后端未接线（主进程未注入 fnRuntime.aiCall）":
      "mtnode.ai: the function node's AI call backend is not wired (main.js did not inject fnRuntime.aiCall)",
    "未知的 mtnode 桥调用：": "unknown mtnode bridge call: ",
    "(空)": "(empty)",
    /* ── 函数节点「图像后端」设定（renderer/app-aicall.js 的第二格 · mtnode.image 出图）──
       与「AI 调用」那套并列：按钮 tooltip、弹层、能力小标（参考图 / 强度）都在这块。
       「本机」/「自动」/「关闭」等短词条已在别处，这里只补新句。 */
    "图像后端": "Image backend",
    "云端": "Cloud",
    "支持参考图": "reference images supported",
    "不支持参考图": "no reference images",
    "支持参考强度": "reference strength supported",
    "图像后端：继承自「": "Image backend: inherited from \"",
    "图像后端：本节点已选择：": "Image backend: chosen on this node: ",
    "生效范围：本函数节点的 jscode 里 await mtnode.image(...) 用它出图 / 图生图（产物落本画布资产目录）。":
      "Applies to: await mtnode.image(...) inside this function node's jscode generates / edits images with it (the file lands in this canvas's asset folder).",
    "图像模型与 Key 只留主进程；这里只是选一只已配置好的后端。":
      "Image models and keys stay in the main process; here you only pick a backend that is already configured.",
    "当前继承自「": "Currently inherited from \"",
    "」：": "\": ",
    "本节点已选择：": "Chosen on this node: ",
    "；其下未自行选择的内部节点一并使用它。":
      "; inner nodes that have not picked their own follow it.",
    "重新拉取图像后端列表（刚装完插件或配好服务商时用）。":
      "Reload the image-backend list (use it right after installing a plugin or configuring a provider).",
    "清除本节点「图像后端」这一格的选择，退回跟随默认（或继承上层）。":
      "Clear this node's image-backend choice and fall back to the default (or to the inherited one).",
    /* 应用通道的图像语义（apps-store.js 的 imageSpec / hostImageEdit 与 main.js 的 fnImageCall）：
       主进程也 require 本文件，两条界面语言都要有译文。 */
    "图像编辑需要至少一张参考图（opts.images）":
      "Image editing needs at least one reference image (opts.images)",
    /* 图像后端：选择位与出图失败的新措辞（app-aicall.js / app-app-flow.js / apps-store.js） */
    "图像后端：自动（跟随 MTNode 默认：云端图像服务商优先）":
      "Image backend: auto (follows the MTNode default: cloud image provider first)",
    "未选择：函数节点里的 mtnode.image(...) 跟随 MTNode 默认图像后端（云端图像服务商优先）。":
      "Not selected: await mtnode.image(...) in the function node follows the MTNode default image backend (cloud image provider first).",
    "不指定：用 MTNode 默认的图像后端（云端图像服务商优先）。":
      "Unspecified: use MTNode's default image backend (cloud image provider first).",
    "暂无可用图像后端：请先在 设置 → 模型服务 里配图像服务商。":
      "No image backend available: configure an image provider in Settings → Model services first.",
    "用 MTNode 已配好的图像能力出图：云端图像服务商（没配就用不了，界面会写清去哪配）":
      "Generate with MTNode's configured image capability: a cloud image provider (unavailable until you configure one; the UI says where)",
    "未配置可用的图像后端（请在「设置 · API/配置」里配图像服务商）":
      "No image backend is configured (add an image provider in Settings · API/Config)",
    "当前图像后端不支持参考强度（strength），本次已忽略":
      "The current image backend does not support reference strength; it was ignored this time",
    /* 出图 / 各生成节点共用的通用词条（换行与空格按原文，勿改） */
    "提示词 Prompt（@ 引用输入节点 · 不接线时用它出图）": "Prompt (@-reference input nodes · used when nothing is wired in)",
    "图像不存在（生成后将显示于此）": "No image yet (it appears here once generated)",
    "图像已生成：": "Image saved: ",
    "输出端子（本节点生成的图像 · 可直接连图像保存 / 预览）": "Output port (the image this node generated · wire it straight into save-image / preview)",
    "参考图条件强度": "Reference image strength",
    "步数": "Steps",
    "显存档位": "VRAM tier",
    "思考模式": "Thinking mode",
    "尺寸": "Size",
    "步数 ": "steps ",
    "显存 ": "VRAM ",
    "后端正忙（同时只跑一张图），请等待当前任务结束": "The backend is busy (only one image at a time); wait for the current job to finish",
    "图像生成失败": "Image generation failed",
    "已取消视频生成": "Video generation cancelled",
    "跟随默认（自动）": "Follow default (auto)",
    "刷新清单": "Reload list",
    "重新读取图像后端清单（新装插件 / 刚配好服务商时点它）。": "Reload the image-backend list (use it right after installing a plugin or configuring a provider).",
    "生成音乐：写风格提示词（可加歌词），点 ▶ 得到一段音乐。": "Generate music: write a style prompt (lyrics optional) and press ▶ to get a track.",
    "（可接多张图像 · 最多 10 张）": "(multiple images allowed · up to 10)",
    "FLUX 3 Image Klein（本地图像生成 · 5.6B 蒸馏 · INT8 / BF16 · 提示词 / 多参考图编辑 / 蒙版重绘 / 透明背景）":
      "FLUX 3 Image Klein (local image generation · 5.6B distilled · INT8 / BF16 · prompt / multi-reference edit / mask repaint / transparent background)",
    "FLUX 3 Image Klein（本地图像生成 · INT8 / BF16）": "FLUX 3 Image Klein (local image generation · INT8 / BF16)",
    "MOSS-Music 音乐理解（本地音乐理解 · 音频 / 视频 → 时间戳歌词 / 曲式与和弦 / 情绪标签 / 自由提问）":
      "MOSS-Music understanding (local audio understanding · audio / video → timestamped lyrics / form & chords / mood tags / free-form questions)",
    "Qwen Image 2.1（本地图像生成 · 7B DiT · INT8 / Turbo INT8 双量化 · 提示词 / 多参考图编辑 / 蒙版重绘 / 原生透明背景）":
      "Qwen Image 2.1 (local image generation · 7B DiT · INT8 / Turbo INT8 dual-quant · prompt / multi-reference edit / mask repaint / native transparent background)",
    "Qwen Image 2.1（本地图像生成 · INT8 / Turbo INT8）": "Qwen Image 2.1 (local image generation · INT8 / Turbo INT8)",
    "mtnode.image：函数节点的图像后端未接线（主进程未注入 fnRuntime.imageCall）":
      "mtnode.image: the function node's image backend is not wired (main.js did not inject fnRuntime.imageCall)",
  });

  /* ── 通用词条（目标 / 结束 被节点与运行面板共用）── */
  Object.assign(EN, {
    "目标": "Goal",
    "结束": "End",
  });

  /* ── 统一账户与登录（renderer/app-auth.js / app-store.js / main.js 账户 IPC 共用）──
     来源键即中文原文（locale=zh 时 t() 原样返回），这里只补英文译文；
     新增账户相关文案时同步在此追加，回归由 test/smoke-auth.js 钉住。 */
  Object.assign(EN, {
    /* 顶栏入口 / 账户菜单 */
    "账户": "Account",
    "账户：登录 / 绑定 / 退出": "Account: sign in / bind / sign out",
    "登录 / 注册": "Sign in / Sign up",
    "登录 MTNode 账户": "Sign in to your MTNode account",
    "退出登录": "Sign out",
    "确定要退出登录吗？": "Sign out now?",
    "已退出登录": "Signed out",
    "未绑定手机": "No phone bound",
    "账户服务未就绪": "Account service is not ready",
    "登录方式暂未开放": "No sign-in method is available yet",
    "登录后账号数据随设备同步": "Your account data syncs across devices once signed in",
    "绑定手机": "Bind phone",
    "绑定手机号": "Bind phone number",
    "绑定微信": "Bind WeChat",
    "已绑定微信": "WeChat linked",
    "已绑定手机": "Phone linked",
    "手机号绑定成功": "Phone number bound",
    "微信绑定成功": "WeChat bound",
    "已把微信绑定到当前账号（原临时微信账号已合并）":
      "WeChat linked to your current account (the temporary WeChat account was merged)",
    /* 该微信已绑定其它账号：让用户选「改用该微信登录 / 取消」的选择对话框 */
    "微信已绑定其它账号": "WeChat already bound to another account",
    "该微信已绑定到以下账号，请选择改用该微信登录（切换到该账号）或取消。":
      "This WeChat is already bound to the account below — sign in with this WeChat to switch to that account, or cancel.",
    "改用该微信登录（切换到该账号）": "Sign in with this WeChat (switch to that account)",
    "该账号": "That account",
    "已设置密码": "Password set",
    "未设置密码": "No password set",
    /* 登录对话框 · 通用 */
    "微信扫码": "WeChat scan",
    "手机验证码": "SMS code",
    "账号密码": "Account password",
    "账号密码（二次验证）": "Account password (two-factor verification)",
    "请输入当前密码": "Enter your current password",
    "请输入要绑定的手机号": "Enter the phone number to bind",
    "请输入账号密码完成二次验证": "Enter your account password to complete two-factor verification",
    "手机号": "Phone number",
    "请输入 11 位手机号": "Enter an 11-digit phone number",
    "请输入正确的 11 位手机号": "Enter a valid 11-digit phone number",
    "验证码": "Verification code",
    "6 位验证码": "6-digit code",
    "获取验证码": "Get code",
    "发送中…": "Sending…",
    " 秒后重发": " s to resend",
    "验证码已发送": "Verification code sent",
    "请输入收到的验证码": "Enter the code you received",
    "请输入用户名": "Enter your username",
    "请输入密码": "Enter your password",
    "操作失败，请稍后重试": "Operation failed — please try again later",
    "与主进程通信失败": "Failed to communicate with the main process",
    "登录服务未就绪": "Sign-in service is not ready",
    "登录服务未就绪（主进程账户模块尚未接入）":
      "Sign-in service is not ready (the main-process account module is not wired up yet)",
    "登录服务未就绪：主进程账户模块尚未接入":
      "Sign-in service is not ready: the main-process account module is not wired up yet",
    /* 微信扫码：唯一通道＝系统默认浏览器 */
    "用默认浏览器打开微信登录": "Open WeChat sign-in in the default browser",
    "重新打开微信登录": "Reopen WeChat sign-in",
    "已用默认浏览器打开微信登录，请在浏览器完成扫码或在微信中确认":
      "Opened WeChat sign-in in your default browser — scan the QR code or confirm in WeChat",
    "微信快捷登录": "WeChat quick sign-in",
    "正在打开微信快捷登录…": "Opening WeChat sign-in…",
    "微信登录已超时，请重新点击「用默认浏览器打开微信登录」":
      "WeChat sign-in timed out — click “Open WeChat sign-in in the default browser” again",
    "微信授权成功但绑定未生效，请重试；若持续失败请升级并重新部署账户服务":
      "WeChat authorized successfully but the binding did not take effect — please retry; if it keeps failing, upgrade and redeploy the account service",
    "登录服务暂时不可用，请稍后重试":
      "The sign-in service is temporarily unavailable — please try again later",
    /* 手机验证码 */
    "未注册的手机号将自动创建账号；验证码 5 分钟内有效":
      "An unregistered phone number creates an account automatically; the code is valid for 5 minutes",
    "验证码会发送到该号码，验证通过后手机号即成为登录方式":
      "A code will be sent to this number; once verified the phone number becomes a sign-in method",
    "老用户可用用户名密码登录；登录后可在账户菜单绑定手机 / 微信，再解绑旧密码":
      "Existing users can sign in with username and password; afterwards bind a phone / WeChat from the account menu and then unbind the old password",
    /* 服务端错误码文案（app-auth.js CODE_TEXT / main.js IPC 兜底） */
    "用户名或密码错误": "Incorrect username or password",
    "手机号格式不正确": "Invalid phone number format",
    "密码长度需 6-72 位": "Password must be 6-72 characters",
    "昵称长度需 1-32 位": "Nickname must be 1-32 characters",
    "请求格式不正确": "Invalid request format",
    "验证码错误": "Incorrect verification code",
    "验证码已过期，请重新获取": "The verification code has expired — request a new one",
    "操作太频繁，请稍后再试": "Too many attempts — please try again later",
    "短信服务暂不可用，请稍后再试": "SMS service is temporarily unavailable — please try again later",
    "微信登录暂不可用": "WeChat sign-in is temporarily unavailable",
    "用户名密码注册已停用，请用手机验证码或微信登录":
      "Username/password registration is disabled — use an SMS code or WeChat to sign in",
    "该手机号已被其它账号绑定": "This phone number is already bound to another account",
    "当前账号已绑定其它手机号": "This account already has another phone number bound",
    "该微信已被其它账号绑定": "This WeChat is already bound to another account",
    "该微信已绑定其它账号，请选择改用该微信登录或取消":
      "This WeChat is already bound to another account — choose to sign in with it or cancel",
    "当前账号已绑定微信": "This account already has WeChat bound",
    "请先完成二次验证": "Complete two-factor verification first",
    "二次验证失败": "Two-factor verification failed",
    "登录已失效，请重新登录": "Your session has expired — please sign in again",
    "该登录方式尚未绑定": "That sign-in method is not bound yet",
    "至少保留一种登录方式": "Keep at least one sign-in method",
    "当前账号已设置密码": "This account already has a password",
    "不支持的绑定类型": "Unsupported bind type",
    "不支持的解绑类型": "Unsupported unbind type",
    "登录失败": "Sign-in failed",
    "登录响应缺少凭据": "The sign-in response is missing credentials",
    "修改密码失败": "Failed to change the password",
    "修改昵称失败": "Failed to change the nickname",
    "验证码发送失败": "Failed to send the verification code",
    "微信登录不可用": "WeChat sign-in is unavailable",
    "微信登录失败": "WeChat sign-in failed",
    "获取账号信息失败": "Failed to fetch account information",
    "绑定失败": "Binding failed",
    "解绑失败": "Unbinding failed",
    /* ── 画布左栏「文件」页（renderer/app-sidebar-files.js） ── */
    "粘贴": "Paste",
    "剪切": "Cut",
    "搜索文件…": "Search files…",
    "文件页显示的目录（按画布记忆）": "Folder shown in the Files tab (remembered per canvas)",
    "按类型筛选": "Filter by type",
    "媒体": "Media",
    "刷新文件树": "Refresh the file tree",
    "把剪贴板里的文件粘贴到当前选中文件夹":
      "Paste the clipboard files into the selected folder",
    "（未设置）": "(not set)",
    "项目根：": "Project root: ",
    "自定义：": "Custom: ",
    "浏览…": "Browse…",
    "尚未设置工作目录：请在上方选择画布工作目录、项目根，或「浏览…」选一个文件夹":
      "No working directory yet: pick the canvas working directory or a project root above, or choose a folder via “Browse…”",
    "在右侧文件面板中预览": "Preview in the file panel on the right",
    "搜索：": "Search: ",
    "没有匹配的文件": "No matching files",
    "结果过多，只显示前 ": "Too many results — showing the first ",
    " 条": " items",
    "读取中…": "Loading…",
    "目录不存在或不可读：": "Folder missing or unreadable: ",
    "这个目录是空的": "This folder is empty",
    "复制完整路径": "Copy full path",
    "已复制路径": "Path copied",
    "已复制 ": "Copied ",
    "复制了 ": "Duplicated ",
    "已剪切 ": "Cut ",
    " 项": " item(s)",
    "重命名失败：": "Rename failed: ",
    "已重命名：": "Renamed: ",
    "目标文件夹不存在：": "The target folder does not exist: ",
    "粘贴失败：": "Paste failed: ",
    "已粘贴 ": "Pasted ",
    "已移动 ": "Moved ",
    "（写入系统剪贴板失败：{err}）": " (failed to write the system clipboard: {err})",
    "粘贴中…": "Pasting…",
    "移动中…": "Moving…",
    "中断": "Cancel",
    "正在中断…": "Cancelling…",
    "已中断：完成 {done} / 共 {total} 项":
      "Cancelled: {done} of {total} item(s) finished",
    "正在粘贴中，请稍候": "A paste is already running — please wait",
    "（成功 {ok} / 共 {total} 项）": " ({ok} of {total} item(s) succeeded)",
    "（跳过 {n} 项）": " (skipped {n})",
    "确定删除「{name}」？它会移入系统回收站。":
      "Delete “{name}”? It will be moved to the system recycle bin.",
    "确定删除选中的 {n} 项？它们会移入系统回收站。":
      "Delete the {n} selected item(s)? They will be moved to the system recycle bin.",
    "删除失败（未删除，可能该位置不支持回收站）：":
      "Delete failed (nothing was deleted — this location may not support the recycle bin): ",
    "已删除 ": "Deleted ",
    " 项（在系统回收站）": " item(s) (in the system recycle bin)",
    "这里没有可建节点的文件": "There are no files here to turn into nodes",
    "拖入画布": "Drop onto the canvas",
    "创建节点": "Create nodes",
    "无法预览该文件": "Cannot preview this file",
    "将创建 {n} 个节点：": "Will create {n} node(s): ",
    "；另有 {d} 个文件夹，只取第一层共 {n} 个文件（不递归）":
      "; {d} folder(s) detected — only their top-level {n} file(s) are used (no recursion)",
    "{summary}？创建后可 Ctrl+Z 一次撤销。":
      "{summary}? You can undo the whole batch with Ctrl+Z.",
    "文件名不能为空": "The file name cannot be empty",
    "文件名不能包含路径分隔符": "The file name cannot contain a path separator",
    "不能改动应用目录本身": "The application folder itself cannot be modified",
  });

  /* ── 余额（钱包）：账号菜单的余额行与「余额」入口 + 余额对话框
        （renderer/app-wallet.js · app-auth.js paintMenu · css/wallet.css）──
        窗口标题与菜单项都叫「余额」（原来叫「账户充值」）：这个窗本来就以余额与流水为主，
        而且「充值」已是费用面板的流水类型标签（"Topped up"），同键两义会让英文界面串味。
        带变量的文案一律走 {占位} 键 + I18n.t 第二参。
        **账户资产一律鲸圆币（W coins，1 币 = ¥0.02）**：余额 / 档位 / 订单流水都按币显示，
        只有支付宝实际收付的两处写元 ——「实付 ¥…」与「已退 ¥…」。中文键一律不动
        （i18n 靠中文键查表，改键会让老文案整批掉成中文）。 */
  Object.assign(EN, {
    "余额：": "Balance: ",
    "余额：{amount}": "Balance: {amount}",
    "点「余额」查看明细与付款": "Click “Balance” for details and payment",
    /* 「余额」= Balance 与「（在浏览器中打开）」= (opens in your browser) 不在这里重复登记：
       EN 表里已各有同值条目（费用面板 / 官方充值通道），同键两次不同值会被后写的悄悄覆盖。 */
    "当前鲸圆币": "Current W coins",
    "充值金额": "Top-up amount",
    "自定义金额（币）": "Custom amount (W coins)",
    /* 汇率提示：**唯一一处可见的汇率**，只在余额窗金额区（app-wallet.js #wlRate）。
       账号菜单余额行、设置里的中转卡余额 tooltip 一律不带汇率。 */
    "¥1 = 50 币（1 币 = ¥0.02）": "¥1 = 50 W coins (1 W coin = ¥0.02)",
    /* MTNode 中转服务警示（余额窗**最顶端** + 设置·提供商的中转卡各一份，
       真源 app-wallet.js relayWarnEl；标题行明写「不建议使用任何中转服务」） */
    "⚠ 不建议使用任何中转服务（含本中转）":
      "⚠ Using any relay service is not recommended (including this one)",
    "DeepSeek 官方充值：": "DeepSeek official top-up: ",
    "申请 API Key 与设置方法：": "How to get an API key and set it up: ",
    "查看文档《配置服务商与 API》": "Read the docs “Providers & API”",
    "打开应用内文档，查看怎么申请 API Key 并填进 MTNode":
      "Open the in-app docs to see how to get an API key and put it into MTNode",
    "MTNode 中转仅提供最基本的 DeepSeek 与 GPT-Image-2.5 官方原价模型，供临时使用。":
      "The MTNode relay only offers the most basic DeepSeek and GPT-Image-2.5 models at official list price, for temporary use.",
    "LLM 模型（如 GPT / Claude 等）请不要轻易相信官方以外的任何中转站：它可以轻松把请求换成廉价模型、收集你的隐私信息，甚至直接在本机安装恶意软件。":
      "For LLM models (GPT / Claude and the like), do not trust any relay other than the official one: a relay can easily swap in a cheap model, harvest your private data, or even install malware on your machine.",
    "图像 / 视频 / 音频等因输出内容受限，相对安全。":
      "Image / video / audio requests are comparatively safe because their output is limited in what it can carry.",
    "生成支付宝付款码": "Generate Alipay QR code",
    "请选择或输入充值金额": "Please choose or enter a top-up amount",
    "充值金额需在 {min} – {max} 之间": "The top-up amount must be between {min} and {max} W coins",
    "用支付宝扫码付款": "Scan the code with Alipay to pay",
    "支付宝付款码": "Alipay payment QR code",
    /* 电脑网站支付通道（浏览器收银台）：与窗内扫码是两套文案，按订单带的字段选用 */
    "去支付宝付款": "Pay with Alipay",
    "打开支付宝收银台": "Open the Alipay cashier",
    "重新打开收银台": "Reopen the cashier",
    "在浏览器里完成支付": "Complete the payment in your browser",
    "会在系统浏览器里打开支付宝收银台，可用手机支付宝扫码付款":
      "The Alipay cashier opens in your system browser — scan its code with the Alipay mobile app to pay",
    "无法自动打开浏览器，请手动访问：{url}": "Could not open your browser automatically — please visit: {url}",
    "剩余 {t}": "Time left {t}",
    "我已完成支付": "I have paid",
    "放弃本单": "Discard this order",
    "订单号：{id}": "Order no.: {id}",
    "充值成功": "Top-up successful",
    "充值成功，余额已更新": "Top-up successful — your W-coin balance has been updated",
    "{amount} 已到账": "{amount} credited",
    "到账 ": "Credited ",
    "实付 ": "Paid ",
    "已退 ": "Refunded ",
    "订单已过期": "Order expired",
    "请重新发起充值": "Please start a new top-up",
    "实付金额与订单不符": "The paid amount does not match the order",
    "已记录，请联系管理员核对后处理": "Recorded — please contact the administrator to review and resolve it",
    "支付宝侧还未收到款项，请稍等或重新扫码":
      "Alipay has not confirmed the payment yet — please wait a moment or scan the code again",
    "最近订单": "Recent orders",
    "金额": "Amount",
    "待支付": "Pending",
    "已支付": "Paid",
    "部分退款": "Partially refunded",
    "已退款": "Refunded",
    "已过期": "Expired",
    "已关单": "Closed",
    "金额不符": "Amount mismatch",
    "暂无充值记录": "No top-up records yet",
    "余额变动": "Balance changes",
    "变动": "Change",
    "变动后余额": "Balance after",
    "充值入账": "Top-up credit",
    "退款": "Refund",
    "人工调账": "Manual adjustment",
    /* 中转扣费（本次需求）：每一笔扣费都会写一条流水，相邻连续的会折成一条折叠行 */
    "中转扣费": "Relay charge",
    "中转扣费 {n} 笔": "Relay charges × {n}",
    "打赏支出": "Tip sent",
    "打赏收入": "Tip received",
    "算力租用": "Compute rental",
    "算力收益": "Compute earnings",
    "算力退回": "Compute refund",
    "算力服务费": "Compute service fee",
    "算力中转流量费": "Compute relay traffic",
    "点一下展开 / 收起逐笔明细": "Click to expand / collapse the itemised list",
    "充值到账后可在余额中查看；如长时间未到账，请用「我已完成支付」核对或联系管理员。":
      "Top-ups show up in your balance once credited; if it takes too long, use “I have paid” to re-check or contact the administrator.",
    /* 服务端错误码文案（store-saas 的 code → 用户可读） */
    "支付通道尚未配置，暂时无法充值": "The payment channel is not configured yet — top-up is unavailable",
    "充值功能尚未对该账号开放": "Top-up is not open for this account yet",
    /* 闸门没开（服务端 /api/wallet/config 的 opened=false）时替换充值块的两行说明：
       不是错误码文案（那是撞 403 之后才出现的），而是打开窗就先说清「为什么不能充」。 */
    "充值暂未开放（服务端闸门未开启）": "Top-up is not open right now (server gate is off)",
    "当前账号可以查看余额与流水；充值入口由服务端决定，请稍后重试或联系管理员。":
      "You can still view your balance and history; the top-up entry is controlled by the server — try again later or contact the administrator.",
    /* 余额现拉失败、界面显示的是上次已知值时，那行小字的悬停说明 */
    "这次没取到最新余额，显示的是上次取到的值":
      "Couldn't fetch the latest balance — showing the last value we got",
    "金额无效": "Invalid amount",
    "未支付订单过多，请先完成或等其过期":
      "Too many unpaid orders — complete them first or wait for them to expire",
    "请求过于频繁，请稍后再试": "Too many requests — please try again later",
    "订单不存在或已失效": "The order does not exist or is no longer valid",
    "支付宝接口异常，请稍后重试": "Alipay API error — please try again later",
    "请先登录": "Please sign in first",
    "请求失败（HTTP {code}）": "Request failed (HTTP {code})",
    /* 价格表（app-wallet.js 的 openPriceDialog：余额窗里「价格表」按钮打开的二级弹窗）。
       价目按鲸圆币显示（1 币 = ¥0.02）；「模型」「关闭」已在别处登记，这里不重复。 */
    "价格表": "Pricing",
    "查看模型价格表": "View model pricing",
    "模型价格表": "Model pricing",
    "计费项": "Billed item",
    "单价": "Price",
    "百万 tokens": "1M tokens",
    "张": "image",
    "输入 · 缓存命中": "Input · cache hit",
    "输入 · 缓存未命中": "Input · cache miss",
    "输出 token": "Output tokens",
    "出图（每张）": "Image generation (each)",
    "按 MTNode 中转服务的当前价目计费（1 币 = ¥0.02）；后台改价后这里自动跟着变。":
      "Billed at the MTNode relay's current pricing (1 W coin = ¥0.02); changes made on the server are reflected here automatically.",
    "文本单价为标准时段；高峰时段（北京时间工作日 9:00–12:00 / 14:00–18:00）×{n}":
      "Text prices are for standard hours; peak hours (Beijing time, weekdays 9:00–12:00 / 14:00–18:00) are ×{n}",
  });

  /* ── 打赏（renderer/app-tips.js）与评论（renderer/app-comments.js） ──
     两处共用一套组件与 DOM（讨论区窗口也用同一份渲染层模块），词条只在这里登记一次；
     中文键是唯一真源（缺表项时中文界面原样回显，不会缺字）。金额一律鲸圆币（W coins）。 */
  Object.assign(EN, {
    "打赏作者": "Tip the author",
    "打赏": "Tip",
    "打赏热度": "Tip popularity",
    "打赏作者（鲸圆币）": "Tip the author (W coins)",
    "用鲸圆币支持作者": "Support the author with W coins",
    "打赏所得可用于作者调用 MTNode 中转模型":
      "What the author receives can be spent on calling MTNode relay models",
    "累计打赏 {v}（{n} 次）": "Tipped {v} in total ({n} times)",
    "累计打赏": "Total tipped",
    "累计 {v} · {n} 次": "Total {v} · {n} times",
    "{n} 次": "{n} times",
    "还没有人打赏": "No tips yet",
    /* 卡片金币 icon 的悬停三态（renderer/app-apps.js 的 appsTipsTitleEl）：
       数字还没取回来 / 取失败时**不能**写成「还没有人打赏」——那是谎报（用户报的错报就是这个）。 */
    "正在读取打赏数据…": "Loading tip totals…",
    "打赏数据暂未取到": "Tip totals unavailable right now",
    "打赏名单": "Tip list",
    /* 详情正文打赏条里那行只读记录（app-tips.js 的 detailRecordEl）：整行不可点，悬停才出总次数；
       它右侧那枚打赏 icon 按钮的 tooltip 走下面的「累计打赏 {v}（{n} 次）」/「还没有人打赏」 */
    "打赏记录": "Tips received",
    /* 非作者视角的记录区（只看得到自己打赏出去的那几笔，见 app-tips.js 的 paintList）；
       撤销口已停用，但存量已撤销记录仍要标出来。 */
    "我的打赏记录": "My tips",
    "您": "You",
    "您已打赏 {v} · {n} 次": "You tipped {v} · {n} times",
    "您还没有打赏过这个对象": "You have not tipped this yet",
    "正在读取打赏记录…": "Loading tip records…",
    "名单暂时取不到，稍后重试": "Tip list unavailable — please try again later",
    /* 存量被撤销的打赏（撤销入口已停用，只在历史记录上标一枚小标签）。
       注意**不能**用「已撤销」——那条键在撤销 / 重做语境里已经是 "Undone"（见字典前段），
       这里用不带歧义的新键。 */
    "已作废": "Voided",
    "· {n} 次": "· {n} times",
    "按作者分配（这一个条目有多个作者）": "Split between authors (this entry has several authors)",
    "每位作者右侧填币数：合计不得超过 {v}，最后一个作者自动补齐剩余":
      "Enter coins for each author: the total may not exceed {v}, and the last author fills in the remainder",
    "（你自己）": " (you)",
    "不能给自己打赏：你那一份固定为 0": "You cannot tip yourself — your share is fixed at 0",
    "自动补齐：这一份 = 总额 − 其他作者的份数":
      "Auto-filled: this share = the total minus the other authors' shares",
    "总数不能超过你按的 {v}，已按上限调整": "The total cannot exceed {v} — clamped to the limit",
    "分账之和必须等于你按的 {v}": "The split must add up to exactly {v}",
    "分账金额不合法：请让合计正好等于你按的数额，且作者都在这一组里":
      "Invalid split: make it add up exactly, using authors from this group",
    /* 「打赏名单仅作者本人与管理员可见」这条提示已按需求移除（名单整块不画），词条一并删掉不留死键 */
    "打赏金额": "Tip amount",
    "当前余额": "Current balance",
    /* 额度行与额度置灰已按需求移除（界面不显示「本月剩余额度」，服务端的月闸门仍在）：
       相关的三个词条（本月剩余额度 / 不足最小档位 / 本月额度已用完）不再使用，也不留在表里当死键；
       「本月打赏额度已用完（每月 1 日重置）」保留 —— 它是服务端真回 TIP_MONTH_LIMIT 时窗内那句。 */
    "本月打赏额度已用完（每月 1 日重置）":
      "The monthly tip quota is used up (it resets on the 1st of each month)",
    /* 会话过期（401）与「余额暂时取不到」：打赏窗余额行、余额窗、账号菜单余额行三处共用 */
    "登录已过期，点这里重新登录": "Your sign-in has expired — click here to sign in again",
    "点这里重新登录": "Click here to sign in again",
    "余额暂时取不到，稍后重试": "Balance unavailable right now — please try again later",
    "该条目尚未上架云端，打赏记录不可用":
      "This item has not been published to the cloud yet, so tip records are unavailable",
    "今天已打赏过，明天再来": "Already tipped today — come back tomorrow",
    "今天已给这个对象打赏过，明天再来": "You already tipped this today — come back tomorrow",
    "今天已打赏过": "Already tipped today",
    "余额不足：请到账号菜单里的「余额」充值":
      "Not enough W coins — top up via “Balance” in the account menu",
    "鲸圆币余额不足，先去充值": "Not enough W coins — top up first",
    "不能给自己打赏": "You cannot tip yourself",
    "确认打赏": "Confirm tip",
    "正在打赏…": "Sending tip…",
    "打赏 {v}": "Tip {v}",
    "打赏成功，感谢支持！": "Tip sent — thank you for the support!",
    "登录后可打赏": "Sign in to tip",
    "正在读取打赏信息…": "Loading tip info…",
    "读取失败，请稍后重试": "Could not load — please try again later",
    "重置": "reset",
    "匿名用户": "Anonymous",
    "已删除": "Deleted",
    "回复": "Reply",
    "评论": "Comments",
    "评论 · {t}": "Comments · {t}",
    "查看 / 发表评论": "View / post comments",
    "点击查看评论": "Click to view comments",
    "{n} 条评论": "{n} comments",
    "{n} 人评价": "{n} ratings",
    "{n} 星": "{n} stars",
    "暂无评分": "No ratings yet",
    "评分（选填）": "Rating (optional)",
    "说点什么…（最多 2000 字）": "Say something… (up to 2000 characters)",
    "登录后可以发表评论": "Sign in to comment",
    "发表评论": "Post comment",
    "还没有评论，来说第一句": "No comments yet — be the first to say something",
    "评论不能超过 2000 字": "A comment cannot exceed 2000 characters",
    "评论过于频繁，请稍后再试": "Too many comments — please try again later",
    "确定删除这条评论？": "Delete this comment?",
    "已发表": "Posted",
    "回复 @{n}": "Replying to @{n}",
    "作者": "Author",
    "下载": "Downloads",
    "获赞": "Likes",
    "评分": "Rating",
    "体积": "Size",
    "标签": "Tags",
    "条目": "Item",
    "简介": "Description",
    "未知": "Unknown",
    "应用": "App",
  });

  /* ── 消息（renderer/app-messages.js + css/messages.css · 顶栏「消息」入口与消息窗）──
     打赏 / 评论 / 回复三类日志（云端保存）。按钮三态的 title、角标、列表、动作区全在这张表里；
     中文键是唯一真源，缺表项时英文界面原样回显中文（I18n.t 回退）。
     **消息行只读**（不支持点消息内看应用）：原来那套跳转回执词条（点一下打开对应入口 /
     跳转不支持 / 已打开讨论区 / 条目详情暂时拉不到）已随跳转件一起删除。 */
  Object.assign(EN, {
    "消息": "Messages",
    "消息：打赏 / 评论 / 回复": "Messages: tips · comments · replies",
    "登录后可看消息": "Sign in to see your messages",
    "暂无消息": "No messages",
    "消息服务暂时不可用，稍后重试":
      "Messages are temporarily unavailable — please try again later",
    "还没有消息": "No messages yet",
    "加载更多": "Load more",
    "未读": "Unread",
    "清空全部消息？清空后不可恢复。": "Clear all messages? This cannot be undone.",
    "已清空消息": "Messages cleared",
    "清空失败：": "Clear failed: ",
    "讨论区话题": "Forum topic",
    "讨论区回复": "Forum reply",
    /* 消息窗打开时的兜底提示（app-apps.js 的同一句话也走这条键） */
    "窗口模块未就绪（openOverlay 不存在）":
      "Window module is not ready (openOverlay missing)",
  });

  /* ── 节点「?」说明按钮与说明小窗（renderer/app-nodehelp.js + app-settings.js） ──
     面向非技术用户的最简语言：每条都是「这个节点是干什么的」一句话。 */
  Object.assign(EN, {
    "写文字的地方：在这里打字或粘贴，内容会顺着连线传给后面的节点。":
      "Where you write text: type or paste here; the content flows along the wire to the next node.",
    "放图片的地方：选一张本机图片或拖进来，供后面的节点当参考图。":
      "Where you put an image: pick a local image or drag one in, and later nodes can use it as a reference.",
    "放音频的地方：选一个本机音频文件，把它交给后面做声音的节点。":
      "Where you put audio: pick a local audio file and hand it to a downstream node that makes sound.",
    "放视频的地方：选一个本机视频文件，节点会给出它的文件地址，可接给做视频的节点。":
      "Where you put video: pick a video file, and the node hands out its file path for nodes that make video.",
    "文件节点：一次导入多个本机文件，当成一批内容交给后面的节点。":
      "File node: import several files at once and pass them on as one batch.",
    "让 AI 自己干活：还能读文件、上网、执行命令，把这件事做完。":       "Let the AI do the work: it can read files, browse the web and run commands until the job is done.",     "工具节点：一个能重复使用的小工具，参数就是它的接口，智能体也能调用。":       "Tool node: a reusable little tool whose parameters are its interface — agents can call it too.",     "数据库副本：这台机器上存好的真实资料放在这里，可以查、可以算。":       "Database copy: real material stored on this machine, ready to query and compute on.",     "开发节点：代表项目里的一个功能块，展开能看到里面的结构和代码文件。":       "Dev node: one feature block of a project — expand it to see its structure and code files.",
    "素材节点：把素材库里存好的内容取出来用，每条内容就是一个接口。":
      "Asset node: pull saved content out of the asset library; each entry becomes one port.",
    "数据表：读一个表格文件，或者让智能体帮你建一张表。":
      "Data table: read a spreadsheet file, or let the agent build one for you.",
    "让 AI 处理文字：把要求写进提示词，点 ▶ 就得到结果。":
      "Let AI work on text: write what you want in the prompt, click ▶ and get the result.",
    "让 AI 画图：把想要的画面写成提示词，点 ▶ 生成一张图片。":
      "Let AI draw: describe the picture in the prompt, click ▶ to generate one image.",
    "生成音乐：写一段风格提示词（可加歌词），点 ▶ 得到一段音乐。":
      "Make music: write a style prompt (lyrics optional), click ▶ to get a track.",
    "YuE2 音乐：给歌词和风格提示词，直接唱成带人声与伴奏的整首歌。":
      "YuE2 music: give lyrics and a style prompt to generate a full vocal + instrumental song.",
    "MOSS-Music 音乐理解：听懂一段音频或视频，输出带时间戳的歌词、曲风与和弦分析。":
      "MOSS-Music: analyze a song or video for timestamped lyrics, mood, structure, and chords.",
    "视频超分：把模糊的低分辨率视频逐帧放大到更清晰的画质。":
      "Video upscale: enhance low-resolution video frame by frame to sharper quality.",
    "视频补帧：给视频插帧提速（2 倍 / 4 倍），让画面动作更顺滑。":
      "Video interpolate: boost frame rate (2x / 4x) for smoother motion.",
    "InfiniteTalk 数字人：给一张人物图（或视频）加一段语音，生成口型同步的说话视频。":
      "InfiniteTalk avatar: combine a portrait (or video) with voice audio for a lip-synced talking video.",
    "SoulX 实时数字人：给一张人物图加一段语音，快速生成流畅的口型同步说话视频。":
      "SoulX real-time avatar: combine a portrait with voice audio for a fast lip-synced video.",
    "FLUX 3 本地生图：在你自己显卡上画图或改图，支持多参考图、蒙版和透明背景。":
      "FLUX 3 local image: generate or edit images on your own GPU with multi-refs, masks, and transparency.",
    "Qwen Image 本地生图：在你自己显卡上画图或改图，支持多参考图、蒙版和透明背景。":
      "Qwen Image local: generate or edit images on your own GPU with multi-refs, masks, and transparency.",
    "DeepSeek 云端语音合成：直接用官方云端接口把文字读成语音，不用装本地插件。":
      "DeepSeek cloud TTS: turn text into speech via the official cloud API with no local plugin needed.",
    "DeepSeek 云端语音识别：直接用官方云端接口把音频或视频转成文字，不用装本地插件。":
      "DeepSeek cloud ASR: transcribe audio or video via the official cloud API with no local plugin needed.",
    "文本质检：按你设定的检查规则自动审一遍文字，挑出不符合要求的地方。":
      "Text QA: automatically check text against your rules and flag issues.",
    "图像质检：按规则自动检查图片质量与内容是否达标。":
      "Image QA: automatically check whether an image meets your quality and content rules.",
    "视频质检：按规则自动检查视频画面与规格是否达标。":
      "Video QA: automatically check whether a video meets your rules.",
    "音频质检：按规则自动检查音频内容与质量是否达标。":
      "Audio QA: automatically check whether an audio clip meets your rules.",
    "文件质检：按规则自动检查文件是否存在、格式与内容是否合格。":
      "File QA: automatically check whether a file exists and meets your requirements.",
    "应用节点：把应用中心里的桌面小应用直接嵌到画布上使用，也能弹出独立窗口。":
      "App node: embed a desktop app from the Apps hub on the canvas or pop it out into its own window.",
    "生成视频：用文字或图片描述画面，点 ▶ 得到一段视频。":
      "Make video: describe the shot with text or an image, click ▶ to get a clip.",
    "文字转语音：把文字读出来，点 ▶ 得到一段配音。":
      "Text to speech: have the text read aloud — click ▶ to get a voice track.",
    "动效视频：用代码模板渲染出一段 mp4 视频。":
      "Motion video: render an mp4 from a code template.",
    "收网络消息：守在一个通道上，收到文字就往后传。":
      "Receive over the network: watch a channel and pass on any text that arrives.",
    "发网络消息：把收到的文字发到这个通道的另一端。":
      "Send over the network: push text to the other end of this channel.",
    "启动程序：点一下，就打开这个节点绑定的那个程序。":
      "Launch a program: one click opens the program this node is bound to.",
    "小计算器：写一小段 JS 代码做计算，输入进去、结果出来。":
      "Little calculator: a small piece of JS does the math — values in, result out.",
    "保存结果：把上一步的内容存成文件（文字存成 .md，图片 / 声音 / 视频存成对应格式）。":
      "Save the result: write the previous step to a file (text as .md; images / audio / video in their own formats).",
    "保存结果：把上一步的内容存成文件（文字存成 .md）。":
      "Save the result: write the previous step to a file (text as .md).",
    "保存图片：把上一步生成的图片存成图片文件。":
      "Save the image: write the generated image to an image file.",
    "取出其中一项：把一整批内容挑出单独一条，方便一条一条处理。":
      "Take one item out: pull a single item out of a batch so you can handle them one by one.",
    "合成一批：把多个节点的结果合成一整批，后面按批处理。":
      "Combine into a batch: gather several nodes' results into one batch for batch handling downstream.",
    "让 AI 自己干活：它能读文件、上网、执行命令，独立把这件事做完。":
      "Let AI work on its own: it can read files, search the web and run commands to finish the job by itself.",
    "让 AI 自己干活：不只是写文字，还能读文件、上网、执行命令，把这件事做完。":
      "Let AI work on its own: not just text — it can read files, search the web and run commands to get this done.",
    "任务：把一件复杂的事拆成小步骤，按顺序做完，成功或失败都有终点。":
      "Task: break a complex job into small steps, run them in order, with a success and a failure ending.",
    "收纳盒：把一堆节点装进一个壳里，展开能看里面，收起能让画布清爽。":
      "Storage box: put a group of nodes inside one shell — expand to look inside, collapse to keep the canvas tidy.",
    "等文件：等到指定文件出现，才继续往下走。":
      "Wait for a file: hold here until the given file appears, then continue.",
    "定时器：到点或每隔一段时间，自动触发一次。":
      "Timer: fire once at a set time or every so often.",
    "等一会儿：先等上几秒，再继续往下走。":
      "Wait a moment: pause a few seconds, then continue.",
    "按顺序：把一次触发放成好几路，一个接一个依次发出。":
      "In order: split one trigger into several outputs and release them one after another.",
    "凑齐才走：所有上一环都到了，才放行往下走。":
      "Wait until all arrive: let the flow through only after every upstream branch is done.",
    "分发：把一次触发同时发给好几路。":
      "Fan out: send one trigger to several branches at the same time.",
    "数数：每来 N 次，才放行一次。": "Count: let one pass through every N triggers.",
    "排队：多路同时进来时只放一路过去，避免几件事撞在一起。":
      "Take turns: when several branches arrive at once, let only one through so they don't collide.",
    "判断：按条件选「是」或「否」两条路走。":
      "Decide: pick the “yes” or the “no” branch by a condition.",
    "全局节点：把内容广播给所有需要它的节点，用 @ 标题 引用。":
      "Global node: broadcast its content to every node that needs it — reference it with @Title.",
    "控制按钮：点一下执行或清空对应分支的节点。":
      "Control button: click to run or clear the connected branch of nodes.",
    "控制按钮：点一下就跑这一串流程（分起点、成功、失败三种）。":
      "Control button: one click runs this flow (start, success and failure roles).",
    "数据库副本：里面是这台机器上存好的真实资料，智能体能查它。":
      "Database copy: real records stored on this machine, which the agent can look up.",
    "数据库副本：里面是这台机器上存好的真实资料，可以查、可以算，智能体也用得上。":
      "Database copy: real records stored on this machine that can be searched and computed, and the agent can use it too.",
    "工具节点：像一个能重复使用的小工具，参数就是它的接口，智能体也能随时调用它。":
      "Tool node: a reusable little tool whose parameters are its ports; the agent can call it any time.",
    "开发节点：代表项目里的一个功能块，展开能看到它里面的结构和代码文件。":
      "Dev node: stands for one feature block of the project — expand it to see the structure and code files inside.",
    "开始按钮 ▶：点它就从这里往下跑整条流程。":
      "Start button ▶: click it to run the whole flow from here.",
    "成功终点：流程顺利走到这里，就算成功结束。":
      "Success end: the flow reached here — it finished successfully.",
    "失败终点：流程走不通时会到这里，算失败结束。":
      "Failure end: the flow could not go through, so it ends as a failure.",
    "画布上的一个节点：把上游的内容按它的规则处理后交给下游。":
      "A node on the canvas: it handles what comes in from upstream by its own rule and passes it on.",
    "节点说明：点击查看这个节点是干什么的":
      "Node help: click to see what this node does",
    "节点说明": "Node help",
    "节点「?」说明按钮（点击查看该节点是做什么的；取消勾选则隐藏，默认打开）":
      "Node “?” help button (click to see what the node does; uncheck to hide — on by default)",

    /* ── PDF 生成节点（「文本生成」菜单 · renderer/app-nodes.js savePdfOnce ·
       renderer/app-canvas.js 设置表单 · 主进程 pdf-write.js） ── */
    "PDF生成（文本排版成 PDF · 支持公式）":
      "PDF export (typesets text into a PDF · formulas supported)",
    "PDF": "PDF",
    "选择 PDF 保存位置": "Choose where to save the PDF",
    "用系统默认 PDF 阅读器打开": "Open with the system default PDF reader",
    "保存路径 / PDF 版面": "Save path / PDF layout",
    "PDF 版面": "PDF layout",
    "边距": "Margin",
    "字号": "Font size",
    "页码": "Page numbers",
    "横向": "Landscape",
    "纵向": "Portrait",
    "文档标题": "Document title",
    "可留空；填了就在正文顶部加一行居中大标题（PDF 属性里的标题也用节点标题）":
      "Leave empty for none; if filled, a centred title line is added on top (the node title is used as the PDF title property)",
    "当前版面：": "Current layout: ",
    "聚合：全部条目合并为一个 PDF（{路径}.pdf）":
      "Aggregate: all items merged into one PDF ({路径}.pdf)",
    "批量：保存为 {路径}_{输入节点标题}.pdf":
      "Batch: saved as {路径}_{input node title}.pdf",
    "相对工作目录或绝对路径（*.pdf）…":
      "Relative to the workspace or an absolute path (*.pdf)…",
    "保存路径（*.pdf）…": "Save path (*.pdf)…",
    "输出 PDF 路径。有工作目录时可用相对路径；后缀固定 .pdf，写错会自动纠正。":
      "Output PDF path. With a workspace set you may use a relative path; the extension is always .pdf and is corrected automatically.",
    "上游输出更新时自动生成 PDF 到指定路径":
      "Regenerate the PDF at the given path whenever the upstream output changes",
    "PDF 只在点节点上的 ▶（或控制节点指挥）时生成，接线与上游更新不会自动落盘。":
      "A PDF is generated only when you click ▶ on the node (or a control node triggers it); wiring and upstream updates never auto-export.",
    "留空 = 用输入节点标题（相对工作目录或绝对路径 *.pdf）…":
      "Empty = input node title (relative to the workspace or an absolute *.pdf path)…",
    "留空 = 用输入节点标题（*.pdf）…": "Empty = input node title (*.pdf)…",
    "输出 PDF 路径。留空则默认用输入节点的标题命名；有工作目录时可用相对路径；后缀固定 .pdf，写错会自动纠正。":
      "Output PDF path. Leave empty to name it after the input node's title; with a workspace set a relative path is allowed. The extension is always .pdf and is corrected automatically.",
    "尚未生成（点击 ▶ 生成 PDF）": "Not generated yet (click ▶ to create the PDF)",
    "打开 PDF：用系统默认阅读器打开已生成的 PDF":
      "Open PDF: open the generated PDF in the system default reader",
    "打开 PDF": "Open PDF",
    "尚未生成 PDF：点节点上的 ▶ 生成":
      "No PDF yet — click ▶ on the node to generate it",
    "点击用系统默认应用打开：": "Click to open with the system default app: ",
    /* PDF 应用内预览（renderer/app-pdfview.js）：节点头部 / 卡片按钮 + 阅读浮层 */
    "预览 PDF：应用内翻页查看（预览窗里可用系统阅读器打开）":
      "Preview PDF: page through it in-app (the preview window can hand off to the system reader)",
    "预览 PDF": "Preview PDF",
    "预览这份 PDF：应用内翻页查看（窗里可切到系统阅读器）":
      "Preview this PDF in-app (paging; switch to the system reader inside the window)",
    "预览这件 PDF：应用内翻页查看（窗里可切到系统阅读器）":
      "Preview this PDF artifact in-app (paging; switch to the system reader inside the window)",
    "点击在应用内预览：": "Click to preview in-app: ",
    "应用内预览 PDF（翻页 / 缩放；预览窗里可切到系统阅读器）":
      "Preview the PDF in-app (paging / zoom; switch to the system reader inside the preview)",
    "应用内预览 PDF（翻页 / 缩放；窗里可切到系统阅读器）":
      "Preview the PDF in-app (paging / zoom; switch to the system reader inside the window)",
    "关闭预览（Esc）": "Close the preview (Esc)",
    "上一页（← / PageUp）": "Previous page (← / PageUp)",
    "下一页（→ / PageDown）": "Next page (→ / PageDown)",
    "缩小（Ctrl + 滚轮）": "Zoom out (Ctrl + wheel)",
    "放大（Ctrl + 滚轮）": "Zoom in (Ctrl + wheel)",
    "回到适应宽度（100%）": "Back to fit-width (100%)",
    "适应宽度": "Fit width",
    "系统阅读器": "System reader",
    "用系统默认 PDF 阅读器打开（矢量版式 / 批注 / 可搜索文本）":
      "Open with the system default PDF reader (vector layout / annotations / searchable text)",
    "页码（回车跳转）": "Page number (Enter to jump)",
    "正在渲染第 {n} / {t} 页…": "Rendering page {n} / {t}…",
    "正在渲染…": "Rendering…",
    "正在读取页数…": "Reading the page count…",
    "当前窗口不支持页面渲染": "This window cannot render PDF pages",
    "这份 PDF 需要口令，应用内无法渲染页面 —— 请用系统阅读器打开":
      "This PDF needs a password, so pages cannot be rendered in-app — open it with the system reader",
    "页面渲染失败": "Page rendering failed",
    "PDF 页面": "PDF page",
    "还没有生成 PDF——点节点上的 ▶ 生成":
      "No PDF yet — click ▶ on the node to generate one",
    "直接在这里改输出文件名，不必打开 ⚙；留空则默认用输入节点的标题命名，落盘时自动补 .pdf。":
      "Rename the output file right here instead of opening ⚙; leave it empty to use the input node's title and get .pdf appended automatically.",
    "页面尺寸": "Page size",
    "页边距": "Page margin",
    "正文字号": "Body font size",
    "显示页码": "Show page numbers",
    "横向纸张（宽表格 / 宽公式更合适）":
      "Landscape paper (better for wide tables / wide formulas)",
    "页脚居中显示「当前页 / 总页数」": "Centred “page / total pages” footer",
    "尚未生成（指定路径后点击 ▶）":
      "Not generated yet (set a path, then click ▶)",
    "当前版本没有 PDF 生成通道（缺少 pdf:writeText）":
      "This build has no PDF generation channel (pdf:writeText missing)",
    "没有可生成 PDF 的文本输入": "No text input available to generate a PDF",
    "PDF 生成失败：": "PDF generation failed: ",
    "已生成 PDF → ": "PDF created → ",
    " 个 PDF → ": " PDF files → ",
    "已生成 ": "Created ",
    "生成 PDF：把上一步的文字排成一份像样的 PDF 文件（标题、表格、列表都会排版，公式会画成真正的数学式子）。":
      "PDF export: typesets the previous step's text into a presentable PDF file (headings, tables and lists are laid out; formulas are drawn as real math).",
    "PDF 生成：": "PDF export: ",
    /* 最简语言说明（KIND_HELP）—— 文案改写过，译文按现行文案补齐 */
    "放视频的地方：选一个本机视频文件，把它交给后面做视频的节点。":
      "Where you put video: pick a local video file and hand it to a downstream node that makes video.",
    "文件节点：上传任意文件，按类型自动转成对应的输入节点。":
      "File node: upload any file and it becomes the matching input node by type.",
    "文件节点：一次导入多个文件，当成一批内容交给后面的节点。":
      "File node: import several files at once and pass them on as one batch.",
    "交付节点：长周期任务要你交东西时的落点，每个待交文件 = 一个输入端子（连入或点「⬆ 上传」即算已交），交齐还要到条带点「确认交付完成」。":
      "Delivery node: where a long task collects what you must hand in — each required file is one input port (wiring it or clicking “⬆ Upload” counts as delivered); once all are in, press “Confirm delivery” on the strip.",
    "产出节点：长周期任务跑出来的信息与文件写在这里，你可以直接改，后续环节用改后的内容。":
      "Output node: information and files produced by a long task land here; you can edit them and later steps use the edited version.",
    "产物节点：长任务把每件关键产物（图片缩略图 / 文本摘要）摆到这里，点 ⇢ 用系统程序打开、点 📁 打开所在文件夹。":
      "Artifact node: a long task drops each key artifact here (image thumbnail / text summary); ⇢ opens it in a system app and 📁 opens its folder.",
    "素材节点：把素材库里存好的内容取出来用，一条内容 = 一个端口。":
      "Asset node: pulls saved library content in — one item = one port.",
    "数据表：读一个表格文件，或让智能体帮你建一张表。":
      "Data table: read a spreadsheet file, or let an agent build a table for you.",
    "让 AI 处理文字：把要求写进提示词，点 ▶ 得到结果。":
      "Let AI work on text: write what you want in the prompt and press ▶ to get the result.",
    "让 AI 画图：把想要的画面写成提示词，点 ▶ 生成一张图。":
      "Let AI draw: describe the picture in the prompt and press ▶ to generate one image.",
    "生成音乐：把风格提示词写进提示词（歌词可选），点 ▶ 得到一首曲子。":
      "Generate music: write a style prompt (lyrics optional) and press ▶ to get a track.",
    "Breeze 语音：用 Breeze TTS 2 朗读文字（音色可克隆 / 设计 / 导演）；卡片上可直接填要念的文本与参考文本。":
      "Breeze voice: read text aloud with Breeze TTS 2 (voices can be cloned, designed or directed); type the text and reference text right on the card.",
    "动效视频：用代码模板渲染出一段 mp4。":
      "Motion video: render an mp4 from a code template.",
    "收网络消息：守住一个通道，收到文字就往后传。":
      "Receive network message: hold a channel and pass incoming text downstream.",
    "发网络消息：把文字发到这个通道的另一端。":
      "Send network message: send text to the other end of this channel.",
    "启动程序：点一下，就打开这个节点绑定的程序。":
      "Launch program: one click opens the program bound to this node.",
    "小计算器：写一小段 JS 做计算，输入进去、结果出来。":
      "Mini calculator: run a little JS — input in, result out.",
    "保存结果：把上一步存成文件，文字存 .md，图片 / 声音 / 视频存对应格式。":
      "Save result: store the previous step as a file — .md for text, the matching format for image / audio / video.",
    "生成 PDF：把上一步的文字排成一份 PDF（标题、表格、列表、公式都会排版）。":
      "Generate PDF: lay the previous text out as a PDF (headings, tables, lists and formulas are typeset).",
    "保存结果：把上一步的内容存成 .md 文件。":
      "Save result: store the previous content as a .md file.",
    "取出其中一项：从一整批内容里单独挑出一条，方便逐条处理。":
      "Pick one item: select a single item out of a batch so you can process items one by one.",
    "合成一批：把多个节点的结果合成一整批，供后面按批处理。":
      "Merge into a batch: combine results from several nodes into one batch for later batch processing.",
    "任务：把复杂的事拆成小步骤按顺序做完，成功或失败都有终点。":
      "Task: break a complex job into ordered steps, with a success and a failure endpoint.",
    "收纳盒：把一堆节点装进一个壳里，展开看里面，收起让画布清爽。":
      "Container: put a bunch of nodes inside one shell — expand to look in, collapse to keep the canvas tidy.",
    "等文件：等到指定文件出现才往下走。":
      "Wait for file: continue only after the given file appears.",
    "定时器：到点或每隔一段时间自动触发一次。":
      "Timer: fire at a set time or every interval.",
    "等一会儿：先等几秒再往下走。":
      "Wait a bit: pause a few seconds before continuing.",
    "凑齐才走：所有上一环都到了才放行。":
      "Wait for all: release only when every upstream branch has arrived.",
    "数数：每来 N 次才放行一次。":
      "Counter: release once every N arrivals.",
    "全局节点：把内容广播给需要它的节点，用 @ 标题 引用。":
      "Global node: broadcast content to nodes that need it, referenced as @title.",
    "控制按钮：点一下就跑这一串流程（起点 / 成功 / 失败三种）。":
      "Control button: one click runs this chain (start / success / failure).",
    "数据库副本：里面是这台机器上存好的真实资料，智能体能查。":
      "Database copy: real material stored on this machine that an agent can query.",
    "成功终点：流程顺利走到这里就算成功结束。":
      "Success endpoint: reaching here means the flow finished successfully.",
    "画布上的一个节点：把上游内容按它的规则处理后交给下游。":
      "A node on the canvas: it processes upstream content by its own rule and passes it downstream.",
  });

  /* 插件报错 → 自动修复与修复后重启（renderer/app-repair.js）：报告窗 / 修复结果窗 / 收敛提示 */
  Object.assign(EN, {
    "错误码": "Error code",
    "错误码：": "Error code: ",
    "打开该插件自己的控制台（完整日志在那里）":
      "Open this plugin's own console (the full log lives there)",
    "修复完成（该插件没有登记的服务重启入口，请在插件卡片里手动启动）":
      "repaired (this plugin has no registered service-restart entry — start it manually on the plugin card)",
    "这次自动修复没跑完（会话被终止），后端服务未重启。本条错误的自动修复额度已用完：不会再自动重试，也不会反复弹窗，请对照下面的结论自己处理。":
      "This auto-repair did not finish (the session was terminated), so the backend service was not restarted. The auto-repair quota for this error is spent: it will not retry on its own nor keep popping up — handle it per the verdict below.",
    "自动修复会话结束了，但没拿到成功结论（缺 repair_ok=1 / 结果文件写了 ok=false），后端服务未重启。本条错误的自动修复额度已用完：不会再自动重试，也不会反复弹窗，请对照下面的结论与 reason 处理。":
      "The auto-repair session ended without a success verdict (no repair_ok=1 / the result file says ok=false), so the backend service was not restarted. The auto-repair quota for this error is spent: it will not retry on its own nor keep popping up — handle it per the verdict and reason below.",
    "原错误码": "Original error code",
    "所属画布": "Canvas",
    "出问题的节点": "Failing node",
    "出问题的节点：": "Failing node: ",
    "（未知标题）": "(untitled)",
    "（无标题）": "(no title)",
    "错误正文": "Error text",
    "错误正文：": "Error text: ",
    "插件：": "Plugin: ",
    "插件出错": "Plugin error",
    "插件报错详情已排队（关掉当前窗口后显示）":
      "Plugin error details are queued (shown once the current dialog closes)",
    "插件运行期报错。可以交给「自动修复」：会新建一条看得见的会话（工作区 = 该插件的安装目录）按 skill 的【自我修复】模式分析日志并动手修；也可以先看日志自己处理，或直接忽略。":
      "The plugin failed at runtime. Auto-repair opens a visible session (workspace = that plugin's INSTALL_DIR) that follows the skill's self-repair mode: it reads the log, diagnoses and fixes it. You may also inspect the log yourself or just ignore this.",
    "该插件没有上报安装目录，无法确定可写工作区：自动修复不可用，请打开控制台看日志后手动处理。":
      "This plugin reported no install dir, so a writable workspace cannot be determined: auto-repair is unavailable — open the console and fix it manually.",
    "主进程判定这条错误无法自动修复（让 Agent 再跑一遍也不会变好），请按上面的日志手动处理。":
      "The app judged this error not auto-repairable (another agent pass would not change anything) — handle it per the log above.",
    "新建一条左侧栏会话，把日志与上下文交给它修复（工作区 = INSTALL_DIR）":
      "Create a session in the left sidebar and hand it the log plus context (workspace = INSTALL_DIR)",
    /* 安装窗「交给 mtnode 会话修复」那一轮的首轮提示词（install/app.js 按钮 → 本文件上方
       pluginInstallFixPromptText 生成）：词条必须齐，否则英文界面里这一轮提示词会回落中文 */
    "该插件没有配套的内置 skill：请按日志证据自行判断根因并修复，不要套用不匹配的旧故障剧本。":
      "This plugin ships no matching built-in skill: judge the root cause from the log evidence yourself and fix it — do not apply an unrelated old failure script.",
    "本次动作：": "This action: ",
    "失败步骤：": "Failed step: ",
    "失败原因：": "Failure reason: ",
    "安装窗给的处置建议：": "Advice from the install window: ",
    "=== 该步骤日志尾部（更多上下文）===": "=== Tail of that step's log (more context) ===",
    "纪律（一律遵守）：只允许修改 INSTALL_DIR 内的文件（工作区之外一律不碰）；不要启动后端服务 / ComfyUI / 模型进程；不要删除用户产物目录（output/ 等）；模型与权重已就绪则勿重复下载，只补缺项；先修依赖 / 脚本 / 配置，再考虑重装。":
      "Discipline (always): only modify files under INSTALL_DIR (never touch anything outside the workspace); do not start backend services / ComfyUI / model processes; do not delete user output folders (output/ etc.); do not re-download ready models or weights — fill in only what is missing; fix dependencies / scripts / config first and consider a reinstall last.",
    /* 安装脚本「零非 ASCII」闸门（renderer/app-repair.js 的 pluginRepairAscii* 一族）：
       提示词纪律 + 收尾扫描后的回灌消息 + 结果窗文案，词条必须齐（英文界面不许回落中文） */
    "脚本编码纪律：写 / 改任何 .ps1 / .cmd / .bat（以及安装期辅助 .py）时一律纯 ASCII 英文，注释也算 —— 宿主用 Windows PowerShell 5.1 跑它们，而 5.1 按机器 ANSI 代码页解码无 BOM 的 .ps1，脚本里的中文会把语法解崩。同一条纪律也管安装链会解析的清单 JSON：包里的 manifest.json 会被安装脚本读，它里面的中文同样会在中文 Windows 上把 ConvertFrom-Json 解崩 —— 清单也只写英文纯 ASCII。给用户看的中文一律走同包 steps.json 的 messages 表或界面词条。":
      "Script encoding discipline: write / edit any .ps1 / .cmd / .bat (and install-time helper .py) in pure ASCII English, comments included — the app runs them with Windows PowerShell 5.1, which decodes a BOM-less .ps1 using the machine ANSI code page, so non-ASCII in a script breaks the parser. The same discipline covers the manifest JSON the install chain parses: a pack's manifest.json is read by the install script, and non-ASCII there breaks ConvertFrom-Json on a Chinese Windows just the same — keep that manifest pure ASCII English too. User-facing Chinese goes in the same pack's steps.json messages table or in UI strings.",
    "宿主校验：INSTALL_DIR 里这些安装脚本含非 ASCII —— PowerShell 5.1 在中文 Windows 上会按 ANSI 代码页解码无 BOM 的 .ps1，脚本里的中文会把语法直接解崩：":
      "Host check: these install scripts under INSTALL_DIR contain non-ASCII — PowerShell 5.1 decodes a BOM-less .ps1 with the ANSI code page on a Chinese Windows, so non-ASCII in a script breaks the parser outright:",
    "（非 ASCII 字节 {n}）": " ({n} non-ASCII bytes)",
    "（含 BOM）": " (has BOM)",
    "（还有 {n} 个文件没列出来）": " ({n} more file(s) not listed)",
    "请把这些文件里的中文（含注释）全部改成英文纯 ASCII，脚本行为不要动；改完在本会话回复里再给一次 repair_ok=1 与简要说明。":
      "Rewrite every non-ASCII character in these files (comments included) as pure ASCII English without changing the script's behaviour; when done, reply in this session with repair_ok=1 again plus a short note.",
    "（等共 {n} 个文件）": " (and {n} files in total)",
    "安装脚本仍含非 ASCII（PowerShell 5.1 会按 ANSI 解码而解崩语法）：":
      "Install scripts still contain non-ASCII (PowerShell 5.1 would decode them as ANSI and fail to parse): ",
    "修复会话写出的安装脚本含非 ASCII：已要求它改成英文纯 ASCII":
      "The repair session wrote install scripts containing non-ASCII: it has been asked to rewrite them in pure ASCII English",
    "修复会话写出的安装脚本含非 ASCII（请在会话里让它改成英文纯 ASCII）":
      "The repair session wrote install scripts containing non-ASCII (ask it in the session to rewrite them in pure ASCII English)",
    "完成后：在 INSTALL_DIR 根下写出结果文件（首行 ok=true，可附 reason= 简要根因），并在本会话回复里给出 repair_ok=1 与简要根因。":
      "When done: write the result file under the INSTALL_DIR root (first line ok=true, optionally reason=<brief root cause>) and reply in this session with repair_ok=1 plus the brief root cause.",
    "修不动：结果文件写 ok=false 与 reason=<哪一条没交付 + 具体报错>，并说清还需要用户做什么。":
      "If you cannot fix it: write ok=false and reason=<what was not delivered + the concrete error> into the result file, and state clearly what the user still has to do.",
    "该插件还没有安装目录，会话没有可写的工作区":
      "This plugin has no install dir yet, so a session would have no writable workspace",
    "插件安装修复": "Plugin install repair",
    "修复会话起轮失败：": "Could not start the repair session turn: ",
    "打开插件控制台失败：": "Could not open the plugin console: ",
    "当前版本不支持安装窗": "This build does not support the install window",
    "打开安装窗失败：": "Could not open the install window: ",
    "这条错误已经交给自动修复会话": "This error has already been handed to an auto-repair session",
    "自动修复": "Auto-repair",
    "本条错误的自动修复已经用过一次，请对照修复结果与日志手动处理":
      "Auto-repair for this error has already been used once — check the result and the log, then fix it manually",
    "打开控制台看日志": "Open console & log",
    "打开控制台失败：": "Failed to open the console: ",
    "该插件没有可打开的控制台窗口，请看上面的日志尾部":
      "This plugin has no console window to open; see the log tail above",
    "忽略": "Ignore",
    "关掉本窗，不做任何修复动作": "Close this dialog without doing anything",
    "会话能力尚未就绪，请稍后再试": "Sessions are not ready yet — please try again shortly",
    "请使用 skill「": "Use skill ",
    "」的【自我修复】模式。": " in self-repair mode.",
    "本插件没有配套的内置 skill：请按日志证据自行判断根因并修复，不要套用不匹配的旧故障剧本。":
      "This plugin has no bundled skill: diagnose and fix from the log evidence itself, do not force an old failure script onto it.",
    "当前工作区（可写）= INSTALL_DIR=": "Current workspace (writable) = INSTALL_DIR=",
    "（仅参考，不要当作已安装，也不要改这个目录）":
      " (reference only — not an installed copy, and do not modify this directory)",
    "=== 最近失败焦点（以它为准，更早的 Traceback 可能已过时）===":
      "=== Recent failure focus (trust this one; earlier tracebacks may be stale) ===",
    "=== console 最近尾部（更多上下文）===": "=== Recent console tail (more context) ===",
    "展开：console 最近失败焦点": "Show: recent console failure focus",
    "展开：console 日志尾部": "Show: console log tail",
    "展开：console 日志尾部（共": "Show: console log tail (",
    "行）": " lines)",
    "展开：修复会话末条回复": "Show: last reply of the repair session",
    "修复结果": "Repair result",
    "修复结论": "Repair verdict",
    "未成功 · 服务未重启": "Not fixed · service not restarted",
    "（会话未给出 reason）": "(the session gave no reason)",
    "判定依据": "Verdict source",
    "结果文件": "Result file",
    "查看修复会话": "Open the repair session",
    "切到那条会话，看它到底改了什么、卡在哪一步":
      "Switch to that session to see what it changed and where it stopped",
    "该修复会话已不存在": "That repair session no longer exists",
    "修复会话被终止，没有给出结论": "The repair session was terminated without a verdict",
    "修复会话没有给出结论（正文缺 repair_ok=1 / ok=true）":
      "The repair session gave no verdict (reply lacks repair_ok=1 / ok=true)",
    "自动修复未成功，结论见该修复会话": "Auto-repair did not succeed — see the verdict in that session",
    "自动修复未成功（结论窗没能插进去显示，请看该修复会话）":
      "Auto-repair did not succeed (the verdict dialog could not be shown — see that repair session)",
    "服务已重启": "service restarted",
    "修复完成（该插件无常驻服务，已重跑该节点）":
      "repaired (this plugin has no resident service; the node was re-run)",
    "修复完成，可直接重试（该插件无常驻服务）":
      "repaired — just retry (this plugin has no resident service)",
    "修复完成，但服务重启失败：": "repaired, but restarting the service failed: ",
    "完成后：在 INSTALL_DIR 根下创建标记文件 ":
      "When done: create the marker file ",
    "，并写入结果文件 ":
      " at the INSTALL_DIR root, write the result file ",
    "（首行 ok=true，可附 reason= 已修复的简要根因），然后在本会话回复里给出 repair_ok=1 与简要根因。":
      " (first line ok=true, optionally reason=<root cause>) and then reply repair_ok=1 plus a brief root cause in this session.",
    "修不动：": "If it cannot be fixed: ",
    " 写 ok=false 与 reason=<哪一条没交付 + 具体报错>，并在回复里说清还需要用户做什么。":
      " write ok=false with reason=<which deliverable is missing + the exact error>, and spell out what the user still has to do.",
    "纪律（一律遵守）：只允许修改 INSTALL_DIR 内的文件（工作区之外一律不碰）；不要启动后端服务 / ComfyUI / 模型进程；不要删除用户产物目录（output/ 等）；模型与权重已就绪则勿重复下载，只补缺项；skill 里的「已知故障」章节仅当日志证据确实匹配时才参考。优先修依赖 / 脚本 / 配置，再考虑重装。":
      "Discipline (always obey): only modify files inside INSTALL_DIR (never touch anything outside it); do not start the backend / ComfyUI / model processes; do not delete user output directories (output/ etc.); if models and weights are already in place do not re-download them, only fill the gaps; consult the skill's known-failures section only when the log evidence actually matches. Fix dependencies / scripts / config first, reinstall last.",
  });

  /* 「自动修复」置灰时窗内显示的指路文案（payload.why）：中文原文的真源是主进程
     plugin-error-repair.js 的 NOT_REPAIRABLE / judgeRepairability —— 这里只补译文，
     别再在渲染层抄一份判定清单；改那边文案时同步这里的键。 */
  Object.assign(EN, {
    "安装 / 生成是你主动取消的，不是故障。要再来一次，直接点节点或控制台上的「安装 / 启用」。":
      "You cancelled the install / generation yourself — that is not a failure. To try again, click \"Install / Enable\" on the node or in the console.",
    "后端是你手动停掉的，不是故障。到插件控制台点「启用」即可。":
      "You stopped the backend by hand — that is not a failure. Click \"Enable\" in the plugin console.",
    "为了让别的音视频任务用显存，后端被强制结束了，不是故障。下次执行节点会自动重启它。":
      "The backend was force-stopped to free VRAM for another audio/video task — not a failure. The next node run restarts it automatically.",
    "已经有安装 / 修复任务在跑，等它结束再看。":
      "An install / repair task is already running — wait for it to finish.",
    "全局音视频锁被另一个节点占着（同一时刻只允许 1 个音乐 / 视频任务）。等它跑完或先取消它。":
      "The global audio/video lock is held by another node (only 1 music / video task may run at a time). Wait for it, or cancel it first.",
    "全局音视频锁被另一个任务占着，等它结束再试。":
      "The global audio/video lock is held by another task — try again once it finishes.",
    "磁盘剩余空间不够，重装只会再失败一次。请清理磁盘，或在插件控制台换一个剩余空间足够的安装目录。":
      "Not enough free disk space — reinstalling would just fail again. Free up space, or pick an install directory with enough room in the plugin console.",
    "这些后端需要 NVIDIA 显卡，本机没检测到 —— 自动修复装不上 CUDA 版依赖。":
      "These backends need an NVIDIA GPU, which this machine does not have — auto-repair cannot install the CUDA dependencies.",
    "未检测到可用的 NVIDIA 显卡。换机器 / 插卡，或在插件里显式选「仍装 CPU 版（很慢）」后重新安装。":
      "No usable NVIDIA GPU detected. Use another machine / add a card, or explicitly choose \"Install the CPU version anyway (very slow)\" in the plugin and reinstall.",
    "NVIDIA 驱动太旧（跑不了目标 CUDA 算子）。请把驱动升到支持该 CUDA 的版本再重装 —— 自我修复不会替你更新驱动。":
      "The NVIDIA driver is too old (it cannot run the target CUDA kernels). Update the driver to a version supporting that CUDA, then reinstall — self-repair will not update your driver for you.",
    "这台机器上没检测到可用的 NVIDIA 显卡：装下去也跑不了。换一台有 N 卡的机器再装；若本来就想在这台机器上跑，先把 NVIDIA 驱动装好、确认命令行能执行 nvidia-smi。":
      "No usable NVIDIA GPU was detected on this machine, so installing would produce nothing. Install on a machine with an NVIDIA card, or get the NVIDIA driver working and confirm nvidia-smi runs from the command line first.",
    "显卡在，但 NVIDIA 驱动太旧（这些后端要 cu130 = CUDA 13.0，驱动主版本需 ≥ 580）：自动修复不会替你更新驱动。升级驱动后重新安装即可。":
      "The GPU is there but the NVIDIA driver is too old (these backends want cu130 = CUDA 13.0, driver major >= 580); self-repair will not update your driver. Upgrade the driver and reinstall.",
    "安装脚本没能找到一个可用的 Python 3.11 / 3.12，它自己下载一个也没成功（走 npmmirror 的 python-build-standalone）—— 先确认能访问 registry.npmmirror.com 且 %APPDATA% 可写后重装；或自己装一个 Python 3.11 并重装。":
      "The installer could not find a usable Python 3.11 / 3.12 and fetching one failed too (python-build-standalone via npmmirror): make sure registry.npmmirror.com is reachable and %APPDATA% is writable, then reinstall — or install Python 3.11 yourself and reinstall.",
    "你指定的 Python 太旧：torch 的 cu130 轮子只提供 cp311 及以上。换一个 3.11 / 3.12 的解释器（或清掉 MT_*_CUDA_PYTHON / -CudaPython 让脚本自己取）后重装。":
      "The Python you pointed at is too old: the cu130 torch wheels only ship cp311+. Use a 3.11 / 3.12 interpreter (or clear MT_*_CUDA_PYTHON / -CudaPython and let the installer fetch one) and reinstall.",
    "你指定的 Python 太新：torch 的 cu130 轮子只覆盖到 cp313。换一个 3.11 / 3.12 的解释器（或清掉 MT_*_CUDA_PYTHON / -CudaPython 让脚本自己取）后重装。":
      "The Python you pointed at is too new: the cu130 torch wheels only go up to cp313. Use a 3.11 / 3.12 interpreter (or clear MT_*_CUDA_PYTHON / -CudaPython and let the installer fetch one) and reinstall.",
    "安装目录不合法（盘根 / 系统目录 / 应用目录一律拒绝）。请在插件控制台重选一个普通用户目录。":
      "The install directory is not allowed (drive roots / system dirs / the app folder are all refused). Pick a normal user directory in the plugin console.",
    "安装目录不能是盘根目录。请在插件控制台重选一个子目录。":
      "The install directory cannot be a drive root. Pick a subfolder in the plugin console.",
    "安装目录不能在系统目录下。请在插件控制台重选一个普通用户目录。":
      "The install directory cannot live under a system folder. Pick a normal user directory in the plugin console.",
    "配置里的安装目录与实际目录不一致。请在插件控制台重新指定安装目录。":
      "The configured install directory does not match the actual one. Re-select it in the plugin console.",
    "节点缺少 id（画布数据异常）。重新添加一个该类型节点再跑。":
      "The node has no id (corrupt canvas data). Add a fresh node of that type and run it.",
    "Agent 网关不可用，自我修复需要它。请重启 MTNode 后再试。":
      "The agent gateway is unavailable, and self-repair needs it. Restart MTNode and try again.",
    "控制台日志为空，没有可供 Agent 分析的现场。先跑一次安装或生成再点修复。":
      "The console log is empty — there is nothing for the agent to analyse. Run an install or a generation first, then click repair.",
    "该插件没在报错总线注册，只能人工看日志处理。":
      "This plugin is not registered on the error bus — it can only be handled manually from its log.",
    "该插件既报不出安装目录（INSTALL_DIR = 修复会话的可写工作区），也取不到现场日志：Agent 没有可干的活。请打开它的控制台看完整日志后手动处理。":
      "This plugin reports neither an install dir (INSTALL_DIR = the repair session's writable workspace) nor a live log: the agent has nothing to work with. Open its console, read the full log, and fix it manually.",
  });

  /* ── 工具构建（renderer/app-toolbuild.js 全链 + app-canvas.js 的入口与对话框）──
     汇总本功能全部中文文案的英文词条；已被别处翻译过的键不覆盖（守卫合并）。 */
  Object.assign(
    EN,
    (function () {
      var add = {
        /* 入口 · 状态 */
        "工具构建": "Tool build",
        "构建中": "Building",
        "构建中…": "Building…",
        "就绪": "Ready",
        "构建失败": "Build failed",
        "工具构建进行中：可点头部 🔧 查看进度":
          "Tool build in progress: click the 🔧 in the node header to see progress",
        "工具构建绿灯：已实测通过并入库":
          "Tool build green: verified with the real file and saved to the library",
        "工具构建失败：点头部 🔧 查看日志":
          "Tool build failed: click the 🔧 in the node header to see the log",
        "工具构建进行中：点击查看方案与进度":
          "Tool build in progress: click to view the plan and progress",
        "工具构建已就绪：点击重开方案对话框 / 查看日志 / 重跑实测":
          "Tool build ready: click to reopen the plan dialog / view the log / re-run the test",
        "工具构建失败：点击查看日志并重试":
          "Tool build failed: click to view the log and retry",
        "该处理节点不支持入线文件，可让 AI 搭一个转换工具":
          "This processing node cannot consume the inbound file — the AI can build a converter tool",
        "入线文件：": "Inbound files: ",
        "正在构建工具…": "Building the tool…",
        "构建失败，详见日志": "Build failed — see the log",
        "已启用工具：": "Tool enabled: ",
        /* 对话框骨架 */
        "先写下你希望这个工具做什么（必填）—— AI 按你的需求出方案，不会去读文件内容自己分析；确认后才在画布上搭建工具节点并用这个文件实测。":
          "Write what you want this tool to do first (required) — the AI designs the plan from your requirement and never reads the file content on its own; the tool node is built and tested with this file only after you confirm.",
        "本次需求": "This build's requirement",
        "例如：把这个 .xlsx 的每个 sheet 转成一段带表头的 Markdown 文本，数字不要改格式，空单元格留空…":
          "For example: turn every sheet of this .xlsx into a Markdown block with a header row, keep number formatting, leave empty cells empty…",
        "这段需求会写进方案提示词与开发任务书（随节点保存）；留空时「生成方案 / 确认开发」按钮不可用。":
          "This requirement goes into the plan prompt and the development brief (saved with the node); while it is empty the Generate plan / Confirm & build buttons stay disabled.",
        "请先填写「本次需求」：说清这个工具要做什么":
          "Fill in \u201cThis build's requirement\u201d first: say what this tool must do",
        "按「本次需求」设计转换方案（不读文件内容）":
          "Design the conversion plan from this build's requirement (no file content is read)",
        "按当前「本次需求」重新设计转换方案（需先填好需求）":
          "Redesign the conversion plan from the current requirement (fill the requirement in first)",
        "【工具构建 · 实现问询（第一件事）】":
          "[Tool build · implementation questions (do this first)]",
        "等待你在询问窗里回答开发会话的实现问题…":
          "Waiting for you to answer the development session's implementation questions in the question dialog…",
        "处理节点：": "Processing node: ",
        "文件类型：": "File type: ",
        "文件：": "File: ",
        "（无）": " (none)",
        "未知类型": "Unknown type",
        "方案": "Plan",
        "进度": "Progress",
        "尚未生成方案": "No plan yet",
        "（无日志）": " (no log)",
        "（方案为空）": " (plan is empty)",
        /* 按钮 */
        "生成方案": "Generate plan",
        "重新生成方案": "Regenerate plan",
        "让 AI 读这个文件并给出转换方案":
          "Have the AI read this file and propose a conversion plan",
        "让 AI 重新读这个文件并给出方案":
          "Have the AI read this file again and propose a plan",
        "确认开发": "Confirm & build",
        "按此方案搭建工具节点并实测": "Build the tool node to this plan and test it",
        "查看日志": "View log",
        "查看工具构建日志": "View the tool-build log",
        "重跑实测": "Re-run test",
        "用该文件重新试跑当前工具节点":
          "Test-run the current tool node again with this file",
        "管理工具": "Manage tool",
        "打开工具库": "Open tool library",
        "工具库不可用": "Tool library unavailable",
        /* 进度文案 */
        "正在生成方案…": "Generating plan…",
        "方案已生成": "Plan generated",
        "方案生成失败：": "Plan generation failed: ",
        "开始构建：": "Build started: ",
        "构建完成": "Build finished",
        "构建未通过": "Build did not pass",
        "正在用该文件重跑实测…": "Re-running the on-file test…",
        "构建链未就绪（app-toolbuild.js）": "Build chain not ready (app-toolbuild.js)",
        "缺少文件路径": "Missing file path",
        "智能运行入口未就绪": "Agent run entry not ready",
        "试跑入口未就绪（app-tools.js）": "Test-run entry not ready (app-tools.js)",
        /* 中段 · 连线拦截与方案确认 */
        "该处理节点不支持 {ext} 文件":
          "This processing node does not support {ext} files",
        "文件：{path}": "File: {path}",
        "处理节点：{node}": "Processing node: {node}",
        "该文件无法被当前处理节点直接消费。可以启用「工具构建」：由 AI 先给出转换方案，确认后再在画布上搭建一个工具节点，把这种文件转换成处理节点能消费的内容。":
          "This file cannot be consumed directly by the processing node. You can enable \"Tool build\": the AI first proposes a conversion plan, and after you confirm, a tool node is built on the canvas to convert this kind of file into what the node can consume.",
        "是否启用工具构建？": "Enable tool build?",
        /* 连线拦截（app-nodes.js · connectError）与文件来源的文本出口（app.js · allTextItems） */
        "该节点不支持 {ext} 文件：是否进行「工具构建」？":
          "This node does not support {ext} files — run \"Tool build\"?",
        "调用已注册工具「{name}」：入参 {p} = {path}":
          "Call the registered tool \"{name}\": input {p} = {path}",
        "「{n}」接入的文件还没有可用的构建工具：请在该处理节点上启用「工具构建」；工具绿灯后该文件才能被 @ 引用":
          "\"{n}\" has inbound files without a usable build tool yet: enable \"Tool build\" on that processing node — the file can be @-referenced once the tool is green",
        "启用工具构建": "Enable tool build",
        "暂不": "Not now",
        "确认": "Confirm",
        "确认按此方案开发？": "Build to this plan?",
        "确认后将按此方案在画布上搭建工具节点并接入当前连线；未确认前不会改动画布。":
          "Once confirmed, a tool node is built on the canvas per this plan and wired into the current connection; nothing on the canvas changes before you confirm.",
        "文件类型": "File type",
        "拟建工具名": "Proposed tool name",
        "能力缺口说明": "Capability gap",
        "方案要点": "Approach",
        "输入参数表": "Input parameters",
        "输出参数表": "Output parameters",
        "实测用例": "Test case",
        "失败风险": "Risks",
        "工具构建方案": "Tool build plan",
        /* 下半 · 构建链用户可见文案 */
        "工具构建缺少处理节点": "Tool build is missing the processing node",
        "工具构建缺少文件路径": "Tool build is missing the file path",
        "缺少处理节点": "Missing processing node",
        "画布能力未就绪": "Canvas capability not ready",
        "画布能力未就绪，无法搭建工具节点":
          "Canvas capability not ready — cannot build the tool node",
        "工具节点创建失败": "Failed to create the tool node",
        "开发会话创建失败": "Failed to create the development session",
        "会话发送入口未就绪": "Session send entry not ready",
        "工具库保存入口未就绪": "Tool library save entry not ready",
        "工具库 id：": "Tool library id: ",
        "工具名：": "Tool name: ",
        "构建时间：": "Built at: ",
        "实测文件：": "Test file: ",
        "试跑入参 · ": "Test input · ",
        "▶ 用该文件试跑": "▶ Test-run with this file",
        "试跑中…": "Testing…",
        "请先填写要试跑的文件路径": "Enter the file path to test first",
        "试跑没有返回结果": "Test run returned no result",
        "手动试跑（管理窗）：": "Manual test run (manage dialog): ",
        "该工具已保存进工具库（绿灯）。可在下方用实测文件重新试跑，或进「工具库」改名 / 删除 / 随时可调用。":
          "This tool is saved in the tool library (green). Re-run the on-file test below, or rename / delete / toggle always-callable in the tool library.",
        "该工具节点已不在当前画布（可能被删或被切到别的画布）；可在「工具库」里查看已保存的条目。":
          "That tool node is no longer on this canvas (deleted, or on another canvas); see the saved entry in the tool library.",
        "工具构建绿灯：": "Tool build green: ",
        " · 实测文件：": " · test file: ",
        " · 点击打开工具试跑 / 管理": " · click to open the tool test-run / manage dialog",
        "工具构建未绿灯（实测 ": "Tool build not green (test ",
        " 轮未通过）：已记入节点日志": " rounds failed) — recorded in the node log",
        "本文件实测 ": "The on-file test ",
        " 轮未通过：": " rounds failed: ",
        "实测未通过": "Test failed",
        "通过": "Passed",
        "未通过": "Failed",
        "输出：": "Output: ",
        "错误：": "Error: ",
        "（空）": " (empty)",
        "（错误信息为空）": " (empty error message)",
        "已建工具节点「": "Created tool node \"",
        "」（落点 ": "\" (placed at ",
        "已创建开发会话「": "Created development session \"",
        "开发会话本轮结束": "Development session turn finished",
        " · 结论：": " · verdict: ",
        "（会话无正文结论）": " (session gave no text verdict)",
        "（异常：": " (error: ",
        "第 ": "Round ",
        " 轮实测：": " round test: ",
        "已把实测错误回灌开发会话（第 ":
          "Fed the test error back to the development session (round ",
        " 轮）": " round)",
        "绿灯：": "Green: ",
        " · 工具库 id=": " · tool library id=",
        "（未入库）": " (not in library)",
        "未保存进工具库（用户取消或保存失败）":
          "Not saved to the tool library (cancelled or save failed)",
        "（已用 ": " (verified with ",
        " 实测通过）": " and it passed)",
        "（未命名工具）": " (unnamed tool)",
        "未命名工具": "Unnamed tool",
        "参数 ": "Param ",
        "工具": "Tool",
        "文件": "File",
        "解析 ": "Parse ",
        "开发 · ": "Dev · ",
        "本次开发需求：": "This build's requirement: ",
        "给定文件": "given file",
        "按工具构建任务书：用 ": "Per the tool-build brief: use ",
        " 实测通过这个工具（先按任务书里的问询要求把实现取舍问清）":
          " to verify this tool with the file (first settle the implementation trade-offs through the brief's question round)",
        "默认模型不可用：请到 设置 · 默认模型 里重选一只模型。":
          "The default model is unavailable: pick a model again in Settings · Default model.",
        "默认模型还没设置：请到 设置 · 默认模型 里选一只模型（工具构建、工具开发会话与工具运行都用它）。":
          "No default model yet: pick one in Settings · Default model (tool build, tool dev sessions and tool runs all use it).",
        "默认模型「{model}」在本机不可用（服务商里没有这只模型，或它所属的服务商被停用 / 没填 API Key）：请到 设置 · 默认模型 里重选。":
          "The default model \"{model}\" is unavailable on this machine (no provider lists it, or its provider is disabled / has no API key): pick one again in Settings · Default model.",
        /* ── 设置最上方那块「默认模型」（本次需求：置顶 + 与会话对齐）── */
        "（无可用服务商：请先在下方「提供商配置」里填 API Key）":
          "(No provider available: fill in an API key under Provider settings below first)",
        "默认模型 / Agent 预设已移到设置最上方的「默认模型」那一块。":
          "Default model / Agent preset moved up to the “Default model” block at the top of Settings.",
        "权限预设": "Permission preset",
        " 文件（工具构建自动生成 · 输入 file = 文件绝对路径）":
          " file (auto-generated by tool build · input file = absolute file path)",
        "输入文件的绝对路径": "Absolute path of the input file",
        "目标文件：": "Target file: ",
        "（未给出）": " (not given)",
        "（类型：": " (type: ",
        "能力缺口：": "Capability gap: ",
        "方案要点：": "Approach: ",
        "实测用例（方案里给的）：": "Test case (from the plan): ",
        "失败风险：": "Risks: ",
        "【本次工具构建：本文件实测要求】":
          "[This tool build: on-file test requirements]",
        "【工具构建 · 本文件实测未通过，请修复后本轮内收尾】":
          "[Tool build · the on-file test failed — fix it and wrap up this turn]",
        "【工具开发任务书】": "[Tool development brief]",
        "硬要求：① 工具节点的 toolConfig.inputs 第一个参数必须名为 file（kind 为 text，值为输入文件的绝对路径），且 Inputs / outputs 一律按「参数即端子」维护；② 内部子图负责解析该类型文件（读取该路径的文件、按类型抽取成文本 / 生成图像），把结果汇流到工具的输出端子；③ **必须用上面这个真实文件路径实测通过**：开发完成后会自动用该文件试跑这个工具节点，试跑报错就会把错误回灌到本会话继续修，直到通过为止；④ 不要新建 / 删除 / 改动本工具节点与内部子图之外的任何画布节点或连线。":
          "Hard requirements: (1) the tool node's toolConfig.inputs first parameter must be named file (kind text, value = the input file's absolute path), and inputs / outputs are always maintained as \"parameters are ports\"; (2) the internal graph must parse this file type (read the file at that path, extract text / generate images by type) and route the result to the tool's output ports; (3) **you must pass the on-file test with this real path**: when development finishes the tool node is test-run with this file automatically, and failures are fed back into this session until it passes; (4) do not create / delete / modify any canvas node or wire outside this tool node and its internal graph.",
        "实测的运行现场：工具节点由画布引擎执行，内部子图可用文本处理 / 智能任务 / 函数 / 保存等节点；解析文件若需要读本地文件，走函数节点的 mtnode.readText / mtnode.exec（主进程侧、无 window）. 试跑只读口径：不改工具输出、不级联下游。":
          "Where the test runs: the tool node is executed by the canvas engine; the internal graph may use text processing / agent task / function / save nodes. To read local files, use a function node's mtnode.readText / mtnode.exec (main-process side, no window). The test is read-only: it does not change the tool's output or cascade downstream.",
        "请按此错误定位内部子图 / 参数表的问题并修好它；仍然只准改这一个工具节点与它的内部子图，不要动别的节点与连线。修完用一句话说明改了什么，宿主会自动重新实测。":
          "Use this error to locate and fix the internal graph / parameter table; still only change this one tool node and its internal graph — never other nodes or wires. When done, say in one sentence what you changed; the host re-tests automatically.",
        "试跑错误（工具节点「": "Test error (tool node \"",
        "」）：": "\"): ",
        "（": " (",
        "）": ")",
        "关闭": "Close",
        "取消": "Cancel",
        /* ── 长周期任务的节点层壳与生成工作流预置（renderer/app-longtask-shell.js +
              app-canvas.js 的壳头部徽标）──
           口径：一环节一颗子壳、产出 / 产物落子壳、生成工作流「建好但一律不跑」、
           壳被删不再静默重建。 */
        "长任务": "Long task",
        "环节壳": "Step shell",
        "长周期任务的产出壳": "Output shell of a long-running task",
        "长周期任务的产出壳：": "Output shell of the long-running task: ",
        "长周期任务的产出壳：每个环节一颗子壳，壳内产出 / 产物由任务自动落位；生成工作流由你自己点 ▶ 执行。":
          "Output shell of a long-running task: one step shell per step, with outputs and artifacts placed automatically; you run the generation workflow yourself with ▶.",
        "长任务 · ": "Long task · ",
        "未命名任务": "Untitled task",
        "环节": "Step",
        "【本环节】": "[This step] ",
        "（提示词由长任务按环节自动生成，你可以直接改；改完点本节点的 ▶ 开始生成 —— 生成会消耗额度 / 产生费用）":
          " (this prompt is generated from the step automatically — edit it freely, then press this node's ▶ to generate; generation consumes quota and may cost money)",
        "待你执行": "waiting for you",
        "▶ 由我执行生成": "▶ I run the generation",
        "控制": "Control",
        "图像生成": "Image generation",
        "视频生成": "Video generation",
        "音乐生成": "Music generation",
        "语音合成": "Speech synthesis",
        "已在画布上建立本任务的节点层：": "Created this task's node layer on the canvas: ",
        "已把产出节点收进对应环节的节点层":
          "Moved the output node into its step's node layer",
        "节点层壳已被删除：不再自动重建（点提示里的「重建」可恢复）":
          "The node-layer shell was deleted: it will not be recreated automatically (use \"Rebuild shell\" to restore it)",
        "长任务的节点层壳已被删除：产出暂留在主画布层。需要壳的话在条带里点「重建壳」":
          "The long task's node-layer shell was deleted: outputs stay on the main canvas for now. Use \"Rebuild shell\" in the strip if you want it back",
        "已重建节点层壳：后续产出会落进对应环节子壳":
          "Rebuilt the node-layer shell: later outputs will land in their step shells",
        "重建壳": "Rebuild shell",
        "触发": "Trigger",
        "重建": "Rebuild",
        "节点层壳被删过：点这里重建父壳（后续产出照常落进对应环节子壳）":
          "The node-layer shell was deleted: rebuild the parent shell here (later outputs still land in their step shells)",
        "重建壳失败：长任务壳模块未就绪":
          "Failed to rebuild the shell: the long-task shell module is not ready",
        /* 环节配置（条带检查器）：这一环节要不要生成内容 + 用哪几种生成 */
        "需要生成内容": "Needs generated content",
        "需要生成内容（生成工作流）": "Needs generated content (generation workflow)",
        "勾选后本环节跑到时，会在它的节点层子壳里预置生成节点与控制节点；一律不自动运行，由你点 ▶ 执行":
          "When checked, this step's node-layer shell gets generation and control nodes preset; nothing runs automatically — you press ▶",
        "生成类型": "Generation types",
        "要预置哪几种生成节点（平行摆在同一颗子壳里，各自带提示词与参数）":
          "Which generation nodes to preset (placed side by side in the same step shell, each with its own prompt and settings)",
        /* ── 工具节点「描述自足」（Agent 只凭工具给的信息就能正确调用）──
           数据字段：参数说明 / 可选位 / 调用示例 / 限制与失败情形 /「至少给一个」；
           消费方：app-tools.js 的描述子与失败回执、app-canvas.js 的设置面板与卡片提醒、
           app.js 的 toolSelfSuffMissing 自检、dsh/gateway/tools-plugin.mjs 的 schema。 */
        "本机用户数据目录": "this machine's user-data folder",
        "工具「{name}」的合法用法：": "Valid usage of tool \"{name}\":",
        "· 用途：": "· Purpose: ",
        "· 无入参": "· No inputs",
        "· 以下参数至少给一个：": "· Provide at least one of: ",
        "· 返回：": "· Returns: ",
        "· 限制与失败情形：": "· Limits and failure cases: ",
        "· 最小调用示例（args 一份完整 JSON）：":
          "· Minimal call example (args, a complete JSON object): ",
        "（图像 · 本机绝对路径）": " (image · absolute local path)",
        "（文本）": " (text)",
        " · 可选": " · optional",
        " · 必填": " · required",
        "缺少必填参数：": "Missing required parameter(s): ",
        "以下参数至少要给一个：": "Provide at least one of: ",
        "按调用示例填入": "Fill from call example",
        "调用示例：": "Call example: ",
        "还没有调用示例（在该节点「设置」里写一份，Agent 与你都会用到）":
          "No call example yet (write one in this node's Settings — both you and the agent use it)",
        "用途（描述）": "purpose (description)",
        "每个入参的说明": "description of every input",
        "每个出参的说明": "description of every output",
        "最小调用示例": "minimal call example",
        "调用示例（不是合法 JSON 对象）":
          "call example (not a valid JSON object)",
        "调用示例（键不是入参名：": "call example (keys are not input names: ",
        "限制与失败情形": "limits and failure cases",
        "「至少给一个」的参数组（引用了不存在的入参名）":
          "at-least-one parameter group (references an input that does not exist)",
        "参数说明（这个参数该填什么 · 给 Agent 看）":
          "Parameter description (what goes here · shown to the agent)",
        "参数说明：拼进给模型的参数描述与失败回执（描述自足判据的一项）":
          "Parameter description: goes into the model-facing parameter schema and failure receipts (one of the self-sufficient-description criteria)",
        "（函数节点不参与 Agent 调用）":
          " (function nodes are not callable by the agent)",
        "可选参数：给模型看的必填列表不含它（不勾 = 必填）":
          "Optional parameter: the model-facing required list excludes it (unchecked = required)",
        "可选": "Optional",
        "调用示例 example（一份完整的最小成功调用 · JSON 对象 · 键 = 参数名）":
          "Call example (one complete minimal successful call · JSON object · keys = input names)",
        "会随失败回执一起发给 Agent：接到错误后它照这份示例改参数就能调对":
          "Sent with failure receipts: on error the agent can fix its arguments from this example",
        "限制与失败情形 limits（什么情况下会失败 · 路径与格式规则等）":
          "Limits and failure cases (when it fails · path and format rules, etc.)",
        "例：输出路径必须是绝对路径；落在应用安装目录内会被拒绝；文件不存在会报错":
          "e.g. the output path must be absolute; a path inside the app install folder is refused; a missing file errors out",
        "至少给一个 atLeastOne（一行一组，组内用 / 分隔；如：Markdown内容 / 源文件路径）":
          "At least one of (one group per line, names separated by /; e.g. Markdown内容 / 源文件路径)",
        "这一组参数至少要给一个（Agent 调用前的预检按它判，不用跑一轮内部图才发现）":
          "At least one of this group must be given (the pre-call check uses it, so you do not burn a run to find out)",
        "描述还不自足（Agent 只凭这些信息可能调不对），缺：":
          "Description is not self-sufficient yet (the agent may call it wrong with only this), missing: ",
        "。补齐后 Agent 才能一次调对。":
          ". Fill these in so the agent gets it right the first time.",
        "描述自足检查通过：用途 / 参数含义 / 可选性 / 输出说明 / 调用示例 / 限制与失败情形齐全。":
          "Self-sufficient description check passed: purpose / parameter meanings / optionality / output meanings / call example / limits are all present.",
        "描述不自足（缺 ": "Description not self-sufficient (missing ",
        "）：头部「设置」里补齐，Agent 才能一次调对":
          "): fill it in via the header Settings so the agent gets it right the first time",
        "点头部「设置」补描述 / 参数说明 / 调用示例 / 限制与失败情形":
          "Open header Settings to add the description / parameter descriptions / call example / limits",
      };
      var out = {};
      for (var k in add)
        if (!Object.prototype.hasOwnProperty.call(EN, k)) out[k] = add[k];
      return out;
    })(),
  );

  /* ── 应用中心（renderer/app-apps.js + css/apps.css）：顶栏「应用」入口、
     整屏浮层页的「应用 / 库 / 开发」三页、云端目录与已下载应用的卡片 / 列表 / 按钮、
     同名目录冲突（覆盖 / 改名 / 取消）、卸载确认、导出 zip 与变更探测结果 ──
     首条是**有意覆盖**既有键：`应用` 老译文是「App」（节点右键菜单的工具分组标签），
     这里作为「应用中心」的入口与导航名统一改读「Apps」（同一条键在英文界面下两处都通顺），
     所以它必须走 Object.assign 而不是下面那道「只补缺键」的闸。 */
  Object.assign(EN, {
    "应用": "Apps",
    /* 「开发」这一格在应用中心里是**页名**（与节点右键菜单的「开发」不是一处）：
       用户共识的四项导航读作 应用 Apps / 库 Library / 开发中应用 In development / 开发 Develop，
       所以这里与「应用」同一条**有意覆盖**（老译文是 "Dev"）。 */
    "开发": "Develop",
  });

  /* 其余键只补缺、不改既有译文（与上方最后一块同一写法） */
  Object.assign(
    EN,
    (function () {
      var add = {
        /* 顶栏入口 / 页面骨架 */
        "应用：浏览云端应用目录，下载到本机后用独立窗口运行（已下载的应用在「库」里管理）":
          "Apps: browse the cloud app catalog, download to this computer and run in a separate window (downloaded apps are managed under Library)",
        /* 库页卡片下方那条通栏「启动」（appsLaunchStripEl）+ 同一时间只开一个应用 */
        "在独立窗口里启动这个应用（同一时间只开一个应用）":
          "Launch this app in its own window (only one app can be open at a time)",
        "已关闭另一个应用窗口（同一时间只允许一个应用打开）":
          "Closed the app window that was already open (only one app can be open at a time)",
        "库": "Library",
        /* 本轮需求（用户共识）：左导航 应用 / 库 / 开发中应用 / 开发 —— 第 3 格由原「我的应用」
           改名，装两块：上 = 本机开发中的应用（只读清单）、下 = 我上架到云端的条目 */
        "开发中应用": "In development",
        "库里没有可显示的应用：本机这几个都在开发目录里（在「开发中应用」页）。":
          "Nothing to show under Library: these apps live in the dev folder (see the In-development page).",
        "去「开发中应用」页": "Go to the In-development page",
        "本机开发中的应用（只读清单）· 我上架到云端的条目":
          "Apps in development here (read-only list) · entries you published to the cloud",
        "本机已下载的应用：打开 · 更新 · 二次开发 · 卸载":
          "Apps downloaded to this computer: open · update · secondary development · uninstall",
        "本机开发中的应用": "Apps in development on this computer",
        "我上架到云端": "Published to the cloud",
        "正在读取开发中的应用与你上架到云端的条目…":
          "Reading the apps in development and the entries you published…",
        "搜索我上架到云端的应用（标题 / 描述 / 标签；只管下半块）…":
          "Search the apps you published (title / description / tags; lower block only)…",
        "会话 ": "Sessions ",
        "最后开发 ": "Last worked on ",
        "还没有开发中的应用：到「库」里点「复制到开发文件夹（二次开发）」，或在「开发」页新建一个应用。":
          "No apps in development yet: use “Copy to the dev folder (secondary development)” under Library, or create one on the Develop page.",
        /* 二次开发 = 复制到开发目录（本轮口径）：入口文案 / 冲突二选一 / 落点提示 */
        "复制到开发文件夹（二次开发）": "Copy to the dev folder (secondary development)",
        "开发流程模块未就绪（请重启 MTNode）": "Dev flow module is not ready (restart MTNode)",
        "把这个应用复制一份到开发文件夹（库目录里那份原地不动、仍留在「库」），并给它建 / 复用同名画布与开发节点":
          "Copies this app into the dev folder (the Library copy stays where it is) and creates or reuses its same-name canvas and dev node",
        "这个应用在开发目录里已经有一份了：": "This app already has a copy in the dev folder: ",
        "开发目录里已经有这个应用：怎么办？": "This app is already in the dev folder — what now?",
        "直接覆盖": "Overwrite now",
        "用「库」里这一份整目录覆盖开发目录里那一份，然后接着开发":
          "Replaces the dev-folder copy with this Library copy, then keeps developing",
        "本机代码：整目录换成库里这一份，你在开发目录那份上的改动会丢":
          "My code: the whole folder becomes the Library copy — your edits in the dev folder are lost",
        "退路：覆盖前把旧那份整目录备份到数据目录的 merge-backups（界面不提供回滚入口）":
          "Way back: the old copy is backed up to merge-backups in the data folder first (no roll-back button in the UI)",
        "库目录：不动（那一份仍列在「库」里）": "Library folder: untouched (that copy stays listed under Library)",
        "不需要 Agent：主进程一次做完": "No Agent needed: the main process does it in one go",
        "应用窗口：覆盖前会自动关掉它（如果开着）": "App window: closed automatically before overwriting (if open)",
        "交给 AI 合并": "Merge with AI",
        "保持本机这一份继续用：把对方那一版拉到合并暂存目录，起一条会话让 Agent 逐项对比、问过你才写入":
          "Keeps this local copy: the other version is fetched into the merge staging folder and a session lets the Agent compare item by item and write only after you confirm",
        "两条路都不会自动上架；库目录里那一份始终原样保留。":
          "Neither path auto-publishes; the Library copy is always left as it is.",
        "已复制到开发文件夹：": "Copied to the dev folder: ",
        "已用「库」里这一份覆盖开发目录，接着开发：":
          "Replaced the dev folder with the Library copy, continuing: ",
        "复制到开发文件夹失败：": "Copying to the dev folder failed: ",
        "覆盖开发目录失败：": "Overwriting the dev folder failed: ",
        "已复制到开发文件夹，但画布保存失败：": "Copied to the dev folder, but saving the canvas failed: ",
        "开发目录里已经有这个应用了": "This app is already in the dev folder",
        "这个应用不在库目录里（先把它下载到本机）": "This app is not in the Library folder (download it first)",
        "库目录与开发目录是同一个文件夹：先分开它们再二次开发":
          "The Library and dev folders are the same folder: separate them before secondary development",
        "覆盖前备份失败（没敢动任何东西）：": "Backup before overwriting failed (nothing was touched): ",
        "复制到开发目录失败：": "Copying into the dev folder failed: ",
        "已复制到开发文件夹：库目录里那一份原样保留": "Copied to the dev folder; the Library copy is left as it is",
        /* 来源 / 分支点（本轮需求）：app.json 的 forkOf 内部记录在「选择版本 / 分支树」窗里露一行 */
        "本机这一份基于 v": "This local copy is based on v",
        "来源：": "Source: ",
        "原作者 ": "original author ",
        "浏览云端目录 · 下载到本机后用独立窗口运行":
          "Browse the cloud catalog · download and run in a separate window",
        "本机已下载的应用：打开 · 更新 · 卸载":
          "Apps downloaded to this computer: open · update · uninstall",
        "应用根目录 · 三栏开发台 · 实时预览":
          "App root folder · three-column dev bench · live preview",
        "搜索应用…": "Search apps…",
        "返回 MTNode": "Back to MTNode",
        "返回 MTNode 界面": "Back to the MTNode interface",
        /* 本轮新增（列表模式 / 应用目录按钮 / 详情窗版式 / 下架改删除） */
        "应用目录：更改下载根 / 在资源管理器中打开":
          "App folder: change the download root / open it in Explorer",
        "应用目录（下载到本机的应用都装在这里）":
          "App folder (downloaded apps are installed here)",
        "更改目录…":
          "Change folder…",
        "在资源管理器中打开":
          "Open in Explorer",
        "切换成列表视图（左列表 + 右详情）":
          "Switch to the list view (list on the left, details on the right)",
        "切回卡片网格视图":
          "Switch back to the card grid view",
        "已切换成列表视图":
          "Switched to the list view",
        "已切换成卡片视图":
          "Switched back to the card grid view",
        "运行":
          "Run",
        "下载到本机":
          "Download to this computer",
        "在独立窗口里看详情":
          "Open the details in a separate window",
        "同样的内容在一只可调宽高的窗口里打开":
          "The same content, in a window you can resize freely",
        "云端彻底删除，不可恢复。":
          "Deleted from the cloud for good — this cannot be undone.",
        "删除应用（云端彻底删除，不可恢复）":
          "Delete the app (deleted from the cloud for good, cannot be undone)",
        "云端彻底删除我这一条分支（不可恢复）":
          "Delete my branch from the cloud for good (cannot be undone)",
        "云端彻底删除：这条分支的记录 / 版本包 / 图标 / 上架截图一起删掉，不可恢复":
          "Deleted from the cloud for good: this branch's record, version packages, icon and screenshots all go with it — cannot be undone",
        /* 「这个应用不在商店目录里…」提示按用户口径整条移除（app-apps.js 的 appsVisibilityNoticeOf
           已删）。 */
        "正在读取评论…":
          "Loading comments…",
        "编辑：改描述 / 标题 / 图标 / 标签 / 上架截图":
          "Edit: description / title / icon / tags / screenshots",

/* 搜索框 + 标签筛选（应用页顶部一行） */
        "搜索…": "Search…",
        "标签": "Tags",
        "只看带这个标签的应用：": "Show only apps with this tag: ",
        "取消这个标签的筛选：": "Clear this tag filter: ",
        "另有 ": "Another ",
        " 个标签（搜索或直接浏览找它）": " tags (find them by searching or browsing)",
        "清除标签": "Clear tags",
        "取消全部标签筛选（搜索词保留）":
          "Clear every tag filter (the search text is kept)",
        "清除筛选": "Clear filters",
        "筛选：": "Filter: ",
        "关键词「": "keyword “",
        "标签：": "tags: ",
        " —— 命中 ": " — matched ",
        " 个应用": " apps",
        "没有同时满足「": "No app matches both “",
        "」与标签 ": "” and the tags ",
        " 的应用：清掉一个条件再试。":
          ": drop one of the conditions and try again.",
        "没有带标签 ": "No app carries the tags ",
        " 的应用：点一下标签取消它。":
          ": click the tag to clear it.",
        "应用服务未就绪（主进程应用宿主尚未接入）":
          "The apps service is not ready (the main-process app host is not wired yet)",
        /* 云端目录状态 */
        "正在拉取云端应用目录…": "Loading the cloud app catalog…",
        "正在读取本机应用…": "Reading local apps…",
        /* 页头那条「目录来源 / 拉取时间」状态文字整条移除（2026-10，用户口径）：
           原先这几条词条（「目录已更新」「云端目录已更新（」「云端接口目录（…」
           「云端目录暂时拉不到，显示的是本机缓存（…）」）随之作废 —— 有目录就直接用，
           界面不再解释目录是从哪儿来的、什么时候拉的。 */
        /* 手动刷新（应用中心顶部第 1 行那颗环形箭头按钮 + F5 / Ctrl+R） */
        "刷新云端应用目录": "Refresh the cloud app catalog",
        "重新从云端拉取应用目录": "Fetch the app catalog from the cloud again",
        "正在从云端刷新应用目录…": "Refreshing the app catalog from the cloud…",
        "刷新失败：拉不到云端目录": "Refresh failed — the cloud catalog is unreachable",
        /* 云端**答上了、就是 0 条**：连接没问题，别报「刷新失败」（用户 2026-10-09 报的
           「仍然刷新失败」就是被这一句误导的 —— 他白查了一遍网络，而线上根本没有应用）。 */
        "云端目前没有可上架的应用（目录为空，不是网络问题）":
          "No apps are published in the cloud right now (the catalog is empty — not a network problem)",
        /* 页头「云端答了、只是 0 条」那句（app-apps.js 的 APPS_CAT_EMPTY_HINT）随状态行一起移除：
           「无内容」空态自己会说同一件事（appsPaintEmpty）。 */
        "云端目录里还没有应用：稍后重新进入本页会自动再拉一次。":
          "There are no apps in the cloud catalog yet — reopening this page will fetch it again.",
        /* 应用页「目录拉不到」空态（renderer/app-apps.js 的 appsCatalogDown / appsCatalogKind /
           appsPaintAppsPage）：用户口径：不要成因解释、不要诊断信息 ——
           **连不上**（静态目录与云端接口都没成、本机也没有缓存）只说「无法连接」+ 一颗「重试」；
           **云端答上了、只是 0 条**说「无内容」+ 一颗「刷新」（原来这里什么都不画，用户看到一片空白，
           以为页面坏了 —— 「无内容时显示无内容，不该说无法连接」）。 */
        "无法连接": "Cannot connect",
        "无内容": "No content",
        "刷新": "Refresh",
        "云端返回：": "Cloud returned: ",
        "没有匹配「": "No app matches “",
        "」的应用": "”",
        /* 下载 / 安装 */
        "下载地址": "Download URL",
        "校验 sha256": "sha256",
        "复制校验值": "copy checksum",
        "校验并解包…": "Verifying and unpacking…",
        "准备下载…": "Preparing the download…",
        "下载中 ": "Downloading ",
        "处理中…": "Working…",
        "下载失败：": "Download failed: ",
        "同名应用已存在": "An app with the same name already exists",
        "同名应用已存在：请选择覆盖 / 改名 / 取消":
          "An app with the same name already exists: choose overwrite / rename / cancel",
        "应用根目录里已经有一个同名目录「":
          "The app root folder already contains a folder with the same name, “",
        "」，这次要装的是「": "”, and this install is “",
        "」。": "”.",
        "覆盖 = 只替换上次装进去的应用文件（该应用自己的存储与画布保留）；改名 = 装成另一个目录，两份并存；取消 = 什么都不做。":
          "Overwrite = replace only the app files installed last time (this app's own storage and canvas are kept); Rename = install into another folder, keeping both; Cancel = do nothing.",
        "（同名目录已存在，已改名安装）":
          " (a folder with the same name existed, so it was installed under a new name)",
        /* 下载 / 更新只动库里那一份（用户口径：库中的应用与开发中的应用彻底隔离；
           合并 / 完全替换只在「二次开发」那条入口里出现，见 app-branch-merge.js /
           app-branch-replace.js）—— toast 里必须把这件事说出来。 */
        "（只更新了库里的那一份，开发中的项目文件夹未动）":
          " (only the copy in the library was updated; your project folder was left untouched)",
        "（只装进库里，开发中的项目文件夹未动）":
          " (installed into the library only; your project folder was left untouched)",
        /* 主进程 apps-store.js 的失败码（appsErrText 按码出词，与 app-plugins.js 的
           pluginErrText 同一口径；码的真源是 installFailHint / uninstallApp / openAppWindow） */
        "该应用已有安装任务在跑": "This app already has an install running",
        "应用 id 不合法": "Invalid app id",
        "云端目录里找不到这个应用": "This app is not in the cloud catalog",
        /* 云端目录里没有它（作者已删除）：与「没连上目录」分开说 ——
           用户按这句话该去商店重新找一份，而不是查网络（appsErrText 的两个码）。 */
        "云端目录里已经找不到这个应用（作者已删除），没法再从云端下载":
          "This app is no longer in the cloud catalog (the author deleted it), so it cannot be downloaded from the cloud any more",
        "这次没能连上云端目录：检查网络后重试；离线时只有本机已有的版本能在本机切换":
          "The cloud catalog could not be reached: check your network and retry; offline, only versions already on this computer can be switched",
        "云端目录里该应用的下载地址不合法":
          "The download URL declared for this app in the cloud catalog is not allowed",
        "安装包校验失败（sha256 与云端目录声明不一致）":
          "Package check failed (sha256 does not match what the cloud catalog declares)",
        "安装包解压后缺少入口页": "The package has no entry page after unpacking",
        "下载超时": "Download timed out",
        "安装包超过允许体积上限": "The package exceeds the allowed size limit",
        "该应用不在本机": "That app is not on this computer",
        "应用入口页不存在": "The app's entry page does not exist",
        /* 库页 / 根目录 */
        /* ── 两套根（本次需求：下载的应用与开发的应用严格分开，目录 / 数据 / 删除范围三样都分）──
           下载的进「下载根目录」、开发的进「项目根目录」；数据也各有一棵
           （apps-data/downloaded 与 apps-data/dev）。词条按主进程 kindLabel 的整句给。 */
        /* 详情窗多图画廊（上架截图） */
        "上架截图": "Screenshots",
        "第 {n} 张（点它看大图）": "Shot {n} (click to view)",
        /* 两套根的迁移 / 移除登记 / 截图上传的界面文案（本轮新增，逐条补英文） */
        "没有需要迁移的内容": "Nothing to migrate",
        "没有需要迁移的内容。": "Nothing to migrate.",
        "将搬动 ": "Will move ",
        " 项：": " item(s):",
        "应用目录": "App folder",
        "数据目录": "Data folder",
        " 项目标已存在，不会覆盖：": " target(s) already exist and will NOT be overwritten:",
        "迁移检查失败：": "Migration check failed: ",
        "迁移失败：": "Migration failed: ",
        "已迁移 ": "Migrated ",
        " 项": " item(s)",
        "开始迁移": "Start migration",
        "移除登记失败：": "Removing the registration failed: ",
        "移除登记：": "Remove registration: ",
        "只移除登记：项目文件夹与里面的文件一个都不会删（要删文件请自己在资源管理器里删）":
          "Only the registration is removed: not a single file in the project folder is deleted (delete files yourself in Explorer if you want)",
        "卸载只删它在下载根下的子文件夹与它自己那一棵数据，项目根与开发数据一概不动":
          "Uninstalling removes only its own folder under the download root and its own data tree; the project root and dev data are untouched",
        "下载根": "Download root",
        "项目根": "Project root",
        " 张截图读不出来（文件可能已被移走）：删掉它或重新拍一张再上传":
          " screenshot(s) could not be read (the file may have been moved): delete it or take it again before uploading",
        "上传中…（② 正在上传到云端，请勿关闭窗口）":
          "Uploading… (2/2 uploading to the cloud, do not close this window)",
        "· 截图 ": " · screenshots: ",
        "· 含截图 ": " · with ",
        /* 追加一版时的截图回执（服务端 shots:{added,total}）：截图是**保留旧图 + 去重追加**，
           所以张数按服务端说的算，不说「本地带了几张」。见 renderer/app-publish.js。 */
        "· 新增截图 ": " · new screenshots: ",
        " 张（云端共 ": " (",
        " 张）": " in the cloud)",
        "· 截图已在云端（": " · screenshots already in the cloud (",
        " 张，无重复落盘）": " — nothing was written twice)",
        /* 同版本号覆盖（服务端 replaced === true，用户需求「更新时应当允许同版本更新」） */
        "上传成功（已覆盖 v": "Uploaded (overwrote v",
        "：这一版就地换成了新包，版本号不变）":
          ": this version was replaced in place with the new package, the version number did not change)",
        " · 已覆盖同号版本": " · same version overwritten",
        /* 同号重传但**内容一模一样**（服务端 unchanged === true）：照旧算成功，只是如实说一句 */
        "：这一版与线上那份内容一样，版本号不变）":
          ": this version is byte-identical to the one in the cloud, the version number did not change)",
        " · 内容未变": " · content unchanged",
        /* 上架窗里「同一版已在线上 = 会就地覆盖」的两处提示（本轮改为不拦人） */
        "将覆盖线上已有的 v": "Will overwrite the existing v",
        "：这一版就地换成新包，版本号不变（原先那一版会被替换掉）":
          ": this version is swapped in place, the version number stays the same (the previous build is replaced)",
        "线上已有 v": "The cloud already has v",
        "：这一版会就地换成新包（版本号不变）；要留一份旧版请先改成别的版本号再传。":
          ": this upload replaces that build in place (the version number stays the same); if you want to keep the old build, change the version number before uploading.",
        "已设置：": " is set: ",
        "项目根目录（开发中的应用）": "Project root folder (apps you develop)",
        "选择下载根目录（从应用中心下载的）": "Choose the download root folder (apps from the App Center)",
        "选择项目根目录（开发中的应用）": "Choose the project root folder (apps you develop)",
        /* 旧布局显式迁移（只搬该在项目根却躺在下载根的应用 + 它那一棵数据） */
        "迁移旧布局…": "Migrate old layout…",
        "把「开发中的应用」与它们的数据搬到项目根（先给你看会动哪些目录，确认后才搬）":
          "Move apps you develop (and their data) into the project root — you see exactly what will move before anything happens",
        "两套根当前指向同一个目录：应用目录无需搬动（每条应用按自己的 dev 标记归位）":
          "Both roots currently point at the same folder: nothing to move (each app is classified by its own dev flag)",
        "下载根目录不存在，没有需要搬动的应用":
          "The download root folder does not exist, so there is nothing to migrate",
        "目标目录已存在（同一个 id 在项目根里已有一份）：不覆盖，请自己核对后手动处理":
          "The destination already exists (same id already in the project root): nothing is overwritten — check it yourself",
        "开发中的应用搬进项目根": "Apps you develop move into the project root",
        "目标数据目录已存在：不覆盖（两边都留着，请自己核对后手动合并）":
          "The destination data folder already exists: nothing is overwritten (both are kept — merge them yourself)",
        "开发应用的数据搬进 apps-data/dev": "Data of developed apps moves into apps-data/dev",
        "下载应用的数据搬进 apps-data/downloaded":
          "Data of downloaded apps moves into apps-data/downloaded",
        /* 删除范围（本次需求：删一个绝不误删另一个） */
        "开发中的应用不能卸载（源码就在项目文件夹里）：只能「移除登记」":
          "An app you develop cannot be uninstalled (its source lives in the project folder): you can only remove its registration",
        "移除登记": "Remove registration",
        "移除登记…": "Remove registration…",
        "只移除了登记：项目文件夹与其中的文件全部原样保留（要删文件请在资源管理器里自己删）":
          "Only the registration was removed: the project folder and all its files stay exactly as they are (delete files yourself in Explorer if you want)",
        "确定移除「": "Remove the registration of “",
        "」的登记？项目文件夹与里面的文件一个都不会删（要删文件请自己在资源管理器里删）。":
          "”? Not a single file in the project folder is deleted (delete files yourself in Explorer if you want).",
        "只移除了登记：": "Registration removed only: ",
        "（项目文件夹与文件都还在）": " (project folder and files are all still there)",
        "删除该应用？只删它在下载根下的子文件夹与它自己那一棵数据（apps-data/downloaded/），项目根与开发数据一概不动。":
          "Delete this app? Only its own folder under the download root and its own data tree (apps-data/downloaded/) are deleted; the project root and dev data are untouched.",
        "（已放进回收站）": " (moved to the recycle bin)",
        /* 删除应用（二次确认 → 应用文件夹与该 app 的画布一起进系统回收站；数据 / 会话保留） */
        /* 两只设置窗（本轮需求：库 / 开发的**目录设置** 与 应用自己的**应用设置**必须分开）
           · 右上角齿轮 → 目录设置（app-apps.js 的 appsDirSettingsOpen）：只剩两套根目录；
           · 开发页中栏「预览」列头条那枚 ⚙ → 应用设置（appsAppSettingsOpen）：
             应用文件夹 / 数据目录 / 应用能力 / 预览 / 删除应用。 */
        "目录设置": "Folder settings",
        "目录设置：库目录 / 开发目录": "Folder settings: library root / dev root",
        "应用设置": "App settings",
        "应用设置：应用文件夹 / 数据目录 / 应用能力 / 预览 / 删除应用":
          "App settings: app folder / data folder / capabilities / preview / delete app",
        "库与开发两套根目录在右上角齿轮的「目录设置」里；这里只管这一个应用。":
          "The library and dev roots live in “Folder settings” behind the top-right gear; this window only covers this one app.",
        "库与开发的目录": "Library and dev roots",
        "这两套根目录都可以改：点右侧的「修改」选一个新文件夹（改完会问一句要不要把旧目录里的应用一起搬过去），点「打开」在资源管理器里看它。应用自己的设置（应用文件夹 / 数据目录 / 应用能力 / 预览 / 删除应用）在开发页中栏「预览」条上的「应用设置」里。":
          "Both roots can be changed: use “Modify” on the right to pick a new folder (you are then asked whether to move the apps in the old folder over), or “Open” to see it in File Explorer. Per-app settings (app folder / data folder / capabilities / preview / delete app) live in “App settings” on the Dev page's preview bar.",
        /* 目录设置窗的两枚按钮（词条「修改」「打开」已有，这里不重复登记）
           + 换根时那一句行内确认 + 换根回执（本轮需求） */
        "改开发目录：给「自己开发的应用」换一个根目录（可顺带把旧目录里的应用搬过去）":
          "Change the dev root: pick another folder for the apps you build (the apps in the old folder can be moved over with it)",
        "改库目录：给「从云端下载的应用」换一个根目录（可顺带把旧目录里的应用搬过去）":
          "Change the library root: pick another folder for apps downloaded from the cloud (the apps in the old folder can be moved over with it)",
        "旧目录里有 ": "The old folder holds ",
        " 个这一类的应用：改完根目录后要把它们一起搬过去吗？":
          " app(s) of this kind: move them over after changing the root?",
        "旧目录里没有这一类的应用：直接选新文件夹即可。":
          "The old folder has no apps of this kind: just pick a new folder.",
        "一起搬过去": "Move them over",
        "留在原处": "Leave them where they are",
        "选新文件夹…": "Choose a new folder…",
        "已改到：": "Now set to: ",
        "已搬过去 ": "Moved ",
        " 个应用：": " app(s): ",
        "没有需要搬动的应用（旧目录里没有这一类的应用）":
          "Nothing needed moving (the old folder had no apps of this kind)",
        "只改了根目录：旧目录里的应用留在原处，不再列出来":
          "Only the root was changed: the apps in the old folder stay there and are no longer listed",
        "跳过 ": "Skipped ",
        " 个（原样留在旧目录）：": " (left as-is in the old folder): ",
        "修改失败：": "Could not change it: ",
        "宿主桥未就绪：这次没能修改目录":
          "Host bridge not ready: the folder was not changed this time",
        "目录已改到：": "Folder changed to: ",
        /* 「维持状态」从开发页顶栏搬进应用设置窗（本轮需求）：真源 = config.appsDevKeepState */
        "刷新 / 重载预览前先把页面状态（滚动位置与表单内容）存下来，加载完成后写回；关掉就不存不写。这个选择记在本机配置里，下次打开还是它。":
          "Before reloading the preview, the page state (scroll position and form values) is saved and written back once it has loaded; turn this off and nothing is saved or written back. Your choice is stored in the local config, so it is still there next time.",
        "刷新预览时记住页面状态（滚动位置与表单内容）":
          "Remember the page state (scroll position and form values) when reloading the preview",
        "已开启：刷新预览时记住页面状态（滚动位置与表单内容）":
          "On: the page state (scroll position and form values) is remembered when reloading the preview",
        "已关闭：刷新预览不再记住页面状态":
          "Off: the page state is no longer remembered when reloading the preview",
        "这个应用": "This app",
        "（读不到这个应用）": "(this app cannot be read)",
        "读不到这个应用的应用文件夹（可能在别处被删了）":
          "Cannot read this app's folder (it may have been deleted elsewhere)",
        "先在开发页左栏选一个应用": "Pick an app in the Dev page's left column first",
        "新建的应用默认三位全开；这里是给已有应用改的地方。勾选当场生效（这只窗里没有单独的保存按钮）：只写 app.json 的声明，入口页（index.html）一个字都不动，你手改过的页面内容原样保留；听写条由宿主按声明注入，语音模块文件按需补撤。":
          "New apps start with all three capabilities on; this is where you change an existing app. A click takes effect immediately (this window has no separate Save button): it only writes the declaration in app.json, the entry page (index.html) is left byte-for-byte alone so your hand edits stay. The host injects the dictate bar from that declaration, and the speech module files are added or removed as needed.",
        "能力位没能写进 app.json：": "The capability bit could not be written to app.json: ",
        /* 应用文件夹 / 数据目录两枚「修改」（本轮需求）：只回回执，选目录框与搬动都在主进程。
           应用文件夹那一枚**不弹选目录框**：应用只认 <根>\<应用 id>，能选的落点就是这两套根本身，
           所以界面上是行内二选一（放到库目录 / 放到开发目录）。 */
        "修改应用文件夹：把这个应用搬到库目录或开发目录下（搬完这个应用已打开的窗口会被关掉）":
          "Modify the app folder: move this app under the library root or the dev root (its open window is closed by the move)",
        "修改数据目录：选一个新文件夹放这个应用的数据（旧目录里的数据原地不动）":
          "Modify the data folder: pick a new folder for this app's data (data in the old folder stays where it is)",
        "把这个应用放到哪一套根下？": "Which root should this app live under?",
        "放到开发目录": "Move to the dev root",
        "放到库目录": "Move to the library root",
        "应用只能住在这两套根的根目录下（库目录 / 开发目录）：放进子文件夹里它就找不到了":
          "An app can only live directly under one of the two roots (library / dev): put it in a subfolder and it disappears from the list",
        "在资源管理器中打开这个应用自己的文件夹（入口页 index.html 所在的那个目录）":
          "Open this app's own folder in File Explorer (the folder holding the entry page index.html)",
        "在资源管理器中打开这个应用的数据目录（默认 <数据目录>/apps-data/<id>/）":
          "Open this app's data folder in File Explorer (default <data folder>/apps-data/<id>/)",
        "那个文件夹里已经有一个同名的应用文件夹：先自己处理它，这里不覆盖":
          "That folder already holds an app folder with the same name: deal with it yourself first — nothing is overwritten here",
        "修改应用文件夹失败：": "Could not change the app folder: ",
        "应用文件夹已改到：": "App folder changed to: ",
        "（这个应用已打开的窗口已关闭）": " (the app's open window was closed)",
        "修改数据目录失败：": "Could not change the data folder: ",
        "数据目录已改到：": "Data folder changed to: ",
        "能力位编辑不可用（renderer/app-app-flow.js 未加载）":
          "Capability editing unavailable (renderer/app-app-flow.js not loaded)",
        "能力默认全开（文字输入 / 听写条 / 图像生成）：建好之后可在开发页「预览」条上的「应用设置」里逐位调整。":
          "Capabilities are all on by default (text input / dictate bar / image generation); after creating the app you can flip each bit in “App settings” on the Dev page's preview bar.",
        "决定这个应用入口页的长相；建好之后要换，让这个应用的开发会话按新风格重写入口页":
          "Decides how this app's entry page looks; to change it later, have this app's dev session rewrite the entry page in the new style",
        /* 预览列头条那一行动作钮（本条：刷新 / 应用设置 / 画布；本轮又添 📂 / 启动 / 上架，
           放不下的收进「更多 ▾」） */
        "刷新预览：重新读取应用目录并重载预览窗":
          "Refresh the preview: re-read the app folder and reload the preview",
        "打开这个应用的画布（居中到它的开发节点）":
          "Open this app's canvas (centred on its dev node)",
        "应用文件夹": "App folder",
        "应用文件夹：": "App folder: ",
        "点击在资源管理器中打开": "Click to open in Explorer",
        "先在开发页左栏选一个应用（或在详情窗里打开一个应用）":
          "Pick an app in the Dev page's left column first (or open one in the details window)",
        "（还没建：应用第一次写存储时生成）":
          "(not created yet: it appears the first time the app writes storage)",
        "库目录（\\apps）": "Library root (\\apps)",
        "开发目录（\\apps-dev）": "Dev root (\\apps-dev)",
        "（读不到路径）": "(path unavailable)",
        "打开开发中的应用所在的根目录": "Open the root folder holding apps in development",
        "打开从云端下载的应用所在的根目录": "Open the root folder holding apps downloaded from the cloud",
        "预览地址": "Preview URL",
        "预览状态": "Preview state",
        "独立窗口": "App window",
        "该应用已在独立窗口运行，预览为只读":
          "This app already runs in its own window, so the preview is read-only",
        "关掉它，预览立刻恢复可写": "Close it and the preview becomes writable again",
        "删除应用": "Delete app",
        "二次确认后，把这个应用的应用文件夹与它的画布**一起移入系统回收站**（可在资源管理器里还原）。应用数据、会话与导出包保留。":
          "After a second confirmation, this app's folder and its canvas are moved to the system recycle bin together (restorable in Explorer). App data, sessions and exported packages are kept.",
        "删除不可撤销：应用文件夹与画布一起进回收站":
          "Deleting cannot be undone: the app folder and its canvas both go to the recycle bin",
        "（路径未知）": "(path unknown)",
        "（这个应用还没有画布）": "(this app has no canvas yet)",
        "应用数据、会话与导出包都会保留。": "App data, sessions and exported packages are all kept.",
        "注意：它当前绑定着开发节点，删除后那张画布的开发节点会一起消失。":
          "Note: it is bound to a dev node right now — that canvas and its dev node disappear together.",
        "删除并移入回收站": "Delete and move to recycle bin",
        "确定删除「": "Delete “",
        "」？以下内容会一起移入系统回收站（可在资源管理器里还原）：":
          "”? The following are moved to the system recycle bin together (restorable in Explorer):",
        "应用文件夹：": "App folder: ",
        "｜这个应用没有画布": " | this app has no canvas",
        "｜画布已一并移入回收站": " | the canvas was moved to the recycle bin too",
        "｜但画布没能删除：": " | but the canvas could not be deleted: ",
        "（应用文件夹已放进回收站）": " (app folder moved to the recycle bin)",
        "画布删除能力未就绪": "Canvas deletion is not available",
        "这个应用就是你自己在开发的那一份，没有需要合并的别人的改动":
          "This is the copy you are developing yourself — there are no changes from someone else to merge",
        "二次确认后把这个应用的应用文件夹与它的画布一起移入系统回收站（可在资源管理器还原）；应用数据与会话保留":
          "After a second confirmation, this app's folder and its canvas are moved to the system recycle bin together (restorable in Explorer); app data and sessions are kept",
        "打开这个应用自己的文件夹（入口页 index.html 所在的那个目录）":
          "Open this app's own folder (the directory holding the entry page index.html)",
        "打开这个应用的数据目录（默认 <数据目录>/apps-data/<id>/）":
          "Open this app's data folder (defaults to <data dir>/apps-data/<id>/)",
        "路径未知，打不开": "Path unknown, cannot open",
        /* 开发页 / 会话工作区（bug：应用下列没有会话时会话落到默认目录） */
        "找不到这个应用的项目文件夹：先把它装回来（或修好 app.json），再发本轮需求":
          "Cannot find this app's project folder: bring the app back (or fix its app.json), then send this round's request",
        "这个应用在本机的目录不见了：会话工作区无法确定，本轮不新建会话（避免文件落到默认目录）":
          "This app's folder is gone from this computer: the session workspace cannot be determined, so no session is created (files must not land in the default folder)",
        "找不到这个应用在本机的项目文件夹：会话无法确定工作区（先把它装回来或修好 app.json）":
          "Cannot find this app's project folder on this computer: the session workspace cannot be determined (bring the app back or fix app.json)",
        "已登记为开发中，但项目文件夹没能自动归位（项目根里可能已有一份同名目录）：位置未变，可稍后在「目录设置」里换根时一并搬过去":
          "Registered as in-development, but the project folder could not be moved automatically (the project root may already hold a folder with the same name): nothing changed — migrate manually later from App root folder",
        "应用根目录": "App root folder",
        "应用根目录已设置：": "App root folder set: ",
        "未设置": "Not set",
        /* 开发页：根目录一律有可用路径（本轮需求：不再要求手选），只剩「下载根那一枚不再出现」 */
        "开发中 ": "In development: ",
        "所属应用的目录（开发页）": "This app's folder (Develop page)",
        " 处记录已改指新目录": " recorded path(s) now point at the new folder",
        "更改…": "Change…",
        "设置失败：": "Setup failed: ",
        "还没设置应用根目录": "No app root folder set yet",
        "已下载": "Downloaded",
        "还没有下载任何应用：到「应用」页挑一个下载，它会装进应用根目录。":
          "No app downloaded yet: pick one on the Apps page and it will be installed into the app root folder.",
        "去「应用」页看看": "Go to the Apps page",
        /* 应用设计风格（新建时选 / 开发页换）：清单真源在主进程 apps-store.js 的 APP_STYLES，
           这里只放界面词条；风格名与预览图随每套风格的模板一起维护（templates/app-default） */
        "设计风格": "Design style",
        "预览图就是每种风格真实渲染出来的样子":
          "Each preview is the real page rendered in that style",
        "风格预览图": "style preview",
        "新建应用时的默认风格": "the default style for new apps",
        "极简": "Minimal",
        "科技": "Tech",
        "暖读": "Warm",
        "编辑": "Editorial",
        "终端": "Terminal",
        "玻璃拟态": "Glass",
        "复古印刷": "Retro print",
        "换风格": "Change style",
        "选一种设计风格，按它重写这个应用的入口页：":
          "Pick a design style; the app's entry page is rewritten in it: ",
        "入口页会被这份风格模板覆盖：你在应用目录里手改过的页面内容会没了（assets/ 与数据文件夹不受影响）。":
          "The entry page will be overwritten by this style template: page content you edited inside the app folder is lost (assets/ and the data folder are untouched).",
        "会用这套风格的模板重写应用目录里的入口页（index.html）。你在里面手改过的页面内容会没了，assets/ 与数据文件夹不受影响。":
          "The entry page (index.html) inside the app folder will be rewritten with this style template. Page content you edited there is lost; assets/ and the data folder are untouched.",
        "换成「": "Switch to “",
        "」风格？": "”?",
        "换风格并重写入口页": "Change style and rewrite the page",
        "已经是这个风格了": "This is already the current style",
        "换风格失败：": "Could not change the style: ",
        /* 「（另有 …」是通用碎片（开发页会话列表 app-devnode.js 也在用），不跟着体检词条删 */
        "（另有 ": " (plus ",

        "已换成「": "Style changed to “",
        "」风格": "”",
        "未知的设计风格：": "Unknown design style: ",
        /* 「自定义」那一套（没有预设模板，选中它 = 先去问用户要什么风格）：
           「自定义」本身的英文在通用词条里已有（"自定义": "Custom"），这里不重复 */
        "先问再定": "Asked first",
        "先问要什么风格": "Asks for a style",
        "选中它：开发会话先问你要什么风格（你提要求，或让 AI 按用途提几套方案），再照答案做这个应用":
          "Pick it and the dev session asks what style you want (your own brief, or a few proposals derived from the app's purpose), then builds the app to that answer",
        "选「自定义」= 不套预设长相：建好后开发会话会先问你要什么风格（你直接说要求，或让 AI 按这个应用的用途先提几套方案），再照答案把入口页做出来。":
          "“Custom” means no preset look: right after creation the dev session asks what style you want (state your own brief, or let the AI propose a few directions from the app's purpose), then builds the entry page to that answer.",
        "创建后会停在开发页：接着答一句「要什么风格」，AI 就照它做入口页":
          "After creation you stay on the Develop page: answer the style question there and the AI builds the entry page to it",
        "选「自定义」不会套任何模板：只记下这个选择，把你带回开发页答一句「要什么风格」（你提要求，或让 AI 按这个应用的用途先提几套方案），再照答案重做入口页。":
          "“Custom” applies no template: it only records the choice and takes you back to the Develop page to answer one style question (your own brief, or a few AI proposals from the app's purpose); the entry page is rebuilt from that answer.",
        "改成「自定义」风格？": "Switch to “Custom”?",
        "记下选择并去答一句": "Record it and go answer",
        "记下选择，去答「要什么风格」": "Record it, then answer the style question",
        "会把这个应用的风格记成「自定义」，然后带你回开发页答一句「要什么风格」；这一轮不重写入口页，等风格定下来才按它重做。":
          "Records this app's style as “Custom” and takes you back to the Develop page to answer one style question; the entry page is not rewritten this round — it is rebuilt once the style is settled.",
        "已把风格记成「自定义」：在开发页答一句要什么风格，AI 就照它做入口页":
          "Style recorded as “Custom”: answer the style question on the Develop page and the AI builds the entry page to it",
        "选的是「自定义」风格：下面那句话可以直接发送，也可以改成你自己的风格要求":
          "You picked the “Custom” style: send the line below as is, or rewrite it as your own style brief",
        "选的是「自定义」风格：在下面说一句要什么风格（你已有的输入没被改动）":
          "You picked the “Custom” style: say what style you want below (your existing input was left untouched)",
        "风格选了「自定义」：到开发页说一句要什么风格，AI 就照它做入口页":
          "Style set to “Custom”: go to the Develop page and say what style you want — the AI builds the entry page to it",
        "先问你：这个应用（": "First, a question: for this app (",
        "）用什么风格？你按它的用途提几套方案，或我直接说我的要求":
          ") what style should it use? Propose a few directions from its purpose, or I'll state my own brief",
        "给「": "Set a style for “",
        "」定个风格：我的要求是 ": "”: my brief is ",
        "【自定义风格 · 本轮先问清风格再动代码】这个应用的风格记着「自定义」：它还没有预设长相，所以这一轮**先把风格问清楚**——要么请用户直接说他的风格要求（气质 / 配色 / 字体 / 参考），要么你按这个应用的用途先提出 2–3 套**彼此明显不同**的具体方案让他挑（每套给一个名字 + 一句它长什么样 + 适合什么感觉）；用 ask_user_question 把方案放进 options（推荐项放第一位并在 label 末尾标「（推荐）」），不要只把方案列在正文里。用户选定或给出要求之前，不得改任何代码、也不得开始做页面；风格定下来后再按它改写应用目录里的入口页（index.html），页面结构沿用同一份模板，风格只动视觉。":
          "[Custom style · settle the style first this round] This app's style is recorded as “Custom”: it has no preset look, so **ask about the style first** this round — either have the user state their own requirements (mood / palette / type / references), or propose 2–3 clearly different, concrete directions derived from the app's purpose (each with a name, one line on how it looks, and what it feels like); put the options into ask_user_question options (recommended one first, label ending with “(recommended)”) instead of listing them in prose. Until the user picks one or gives requirements, change no code and build no pages; once the style is settled, rewrite the app folder's entry page (index.html) accordingly, keeping the same page structure and changing only the visuals.",
        "应用目录不存在": "The app folder does not exist",
        "入口页路径不合法": "The entry page path is not allowed",
        /* 打开 / 更新 / 卸载 */
        "在独立窗口里运行这个应用": "Run this app in its own window",
        "这个应用已经开着独立窗口（再点一次把它调到前台）":
          "This app already has its own window open (click again to bring it to the front)",
        "更新到 v": "Update to v",
        "可更新": "Update available",
        "可更新：云端 v": "Update available: cloud v",
        "需要更新的 MTNode": "Needs a newer MTNode",
        "该应用要求的 MTNode 版本高于当前版本":
          "This app requires a newer MTNode than the one installed",
        "卸载应用": "Uninstall app",
        "确定卸载「": "Uninstall “",
        "」？只删除它的应用子文件夹（": "”? Only its own app sub-folder is deleted (",
        "）；画布、会话、它的数据文件夹与其它用户内容一概不动。":
          "); its data folder, canvases, sessions and every other user file are untouched.",
        "卸载只删该应用自己的子文件夹，画布 / 会话 / 其它用户内容不动":
          "Uninstalling deletes only this app's own sub-folder; canvases, sessions and other user content are untouched",
        /* 应用数据目录（默认 <数据目录>/apps-data/<id>/，按应用 id 管理）：
           库 / 开发页每张卡片的 📂 打开它，改位置在应用窗口里 */
        "数据文件夹": "Data folder",
        "这个应用的数据文件夹由用户改过；默认位置是 ": "this app's data folder was changed by the user; the default is ",
        "应用数据超出上限（2MB）": "App data exceeds the 2MB limit",
        "数据文件名不合法": "Invalid data file name",
        "请选择数据文件夹": "Choose a data folder",
        "数据文件夹不能落在应用目录内": "The data folder cannot live inside the app folder",
        "选择这个应用的数据文件夹": "Choose this app's data folder",
        "选择数据文件夹失败": "Choosing the data folder failed",
        "无法打开文件夹：": "Cannot open the folder: ",
        "需要你先选择数据文件夹": "You need to choose the data folder yourself",
        "应用宿主未初始化（缺少数据目录）": "The app host is not initialized (no data directory)",
        "已卸载：": "Uninstalled: ",
        "（已放进回收站）": " (moved to the recycle bin)",
        "卸载失败：": "Uninstall failed: ",
        "｜注意：它当前绑定着开发节点": " | note: it is currently bound to a dev node",
        /* 卡片详情 */
        "应用 id": "App id",
        "入口页": "Entry page",
        "需要的 MTNode 版本": "Required MTNode version",
        "大小": "Size",
        "占用": "On disk",
        "安装时间": "Installed",
        /* 应用详情窗（本轮需求：左图 + 右信息 + 下方文字介绍）右列与介绍块的新词条 */
        "更新时间": "Updated",
        "云端 v": "Cloud v",
        " · 本机 v": " · local v",
        "本机 v": "Local v",
        "作者还没有上传截图": "The author has not uploaded screenshots yet",
        "第 {n} 张": "Image {n}",
        /* 描述框的「预览」（编辑应用窗 / 上架窗共用，见 app-apps.js 的 appsDescPreviewEl） */
        "收起预览": "Hide preview",
        "按 Markdown 渲染这段说明（标题 / 列表 / 链接 / 代码都认）":
          "Renders this description as Markdown (headings / lists / links / code are supported)",
        "还没有写说明：先写几句再预览": "Nothing written yet: type a few lines first",
        "本机目录": "Local folder",
        "窗口尺寸": "Window size",
        "本机 ": "local ",
        "查看详情": "Details",
        "收起详情": "Hide details",
        "（这个应用还没写描述）": "(this app has no description yet)",
        "清单损坏": "Broken manifest",
        "这个目录里没有可读的 app.json（可能是手改坏了）：删掉重装即可恢复":
          "This folder has no readable app.json (it may have been edited by hand): delete and reinstall it to recover",
        "有专属画布": "Has its own canvas",
        "这个应用目录里存着自己的一张画布（": "This app folder holds a canvas of its own (",
        "）；卸载不会动它": "); uninstalling does not touch it",
        /* 导出应用包 / 变更探测 / 开发绑定那一套词条随开发页页脚的工具区一起移除
           （「导出失败：」保留：设置的数据导出与工坊的导出链也在用它） */
        "导出失败：": "Export failed: ",
        /* 开发页顶部菜单条（renderer/app-apps-dev.js + css/apps.css）：
           只允许一行，放不下的项收进「更多 ▾」。 */
        "刷新预览": "Reload preview",
        /* 「维持状态」这个标题词条本轮随那一节一起消失（新家那节的标题是「预览」，
           开关文案是「刷新预览时记住页面状态（滚动位置与表单内容）」—— 已在上面的
           目录设置词条段里） */
        /* 「＋」= 新开发会话（本轮：入口挪到开发页左栏每条应用行右端，工具栏那颗也改成同一枚
           图标；文案只有这一枚「＋」，含义由 tooltip / aria-label 说清）。 */
        "＋": "＋",
        "新开发会话": "New dev session",
        "新开发会话：在本应用下开一条新会话（下一次输入即新建并开工）":
          "New dev session: start one under this app (your next input creates it and begins work)",
        "新开发会话：在这个应用下开一条新会话（点它后写下需求，回车即新建并开工）":
          "New dev session: start one under this app (click it, write what you need, press Enter to create it and begin)",
        "启动": "Launch",
        "拖拽调整栏宽（双击复位这一栏）":
          "Drag to resize this pane (double-click resets it)",
        "更多": "More",
        "更多（放不下的项在这里）：": "More (the items that did not fit): ",
        "点击在资源管理器中打开": "Click to open it in File Explorer",
        /* 开发页中栏预览兜底（renderer/app-apps-dev.js 的 appsDevPreviewStatMsg）：
           拿不到应用目录 / 入口页时盖在 iframe 上的可读提示 + 「重试」（「重试」词条已有）。 */
        "还没有可预览的应用：先新建或安装一个应用":
          "No app to preview yet: create or install one first",
        "正在读取应用目录…": "Reading the app folder…",
        "预览不可用：": "Preview unavailable: ",
        "读不到该应用目录（可能在别处被删了）":
          "Cannot read this app folder (it may have been deleted elsewhere)",
        /* ── 开发页（apps-dev）· 本轮需求：顶栏整体移除 ──────────────────────────────
         *  · 左上角只剩「＋ 新建应用」文字按钮；左栏底部那颗「＋ 新建应用」改成「＋ 新会话」；
         *  · 「📂 应用文件夹 / 启动 / 上架」搬进中栏「预览」列头条，与「刷新 / 应用设置 / 画布」
         *    排成一行（放不下的收进「更多 ▾」）；
         *  · 预览列头条那串状态文字（预览已是最新 · 已连入宿主 · N 个文件…）整体移除
         *    （「预览已连入宿主」那几个词条仍有主：预览栏「应用设置」窗的「预览状态」一行）；
         *  · 「先拷问需求」「维持状态」两枚开关撤下：前者真源仍在开发节点 devGrill（画布上
         *    这个功能块的「开发」对话框里改），后者搬进预览栏「应用设置」窗。 */
        "在资源管理器里打开这个应用的文件夹（入口页 index.html 所在的那个目录）":
          "Open this app's folder in File Explorer (the folder holding the entry page index.html)",
        /* 切应用的轻量加载提示（renderer/app-apps-dev.js 的 appsDevLoadingShow）：
           只在换应用那一下露一行，替掉过去那块整块黑幕。 */
        "正在加载…": "Loading…",
        /* 画布丢了就补一张（app-app-flow.js 的 appsEnsureCanvasForApp）：两条入口共用同一句
           —— 开发页发首轮需求（appsDevEnsureNode）、从应用中心直接发起合并
           （appsDevStartMergeSession）。两条都只在**这次真的新建了画布**时才说这一句。 */
        "已为这个应用新建画布": "Created a new canvas for this app",
      };
      var out = {};
      for (var k in add)
        if (!Object.prototype.hasOwnProperty.call(EN, k)) out[k] = add[k];
      return out;
    })(),
  );

  /* ── 预览态宿主桥（`docs/apps-market.md`；renderer/app-apps-dev.js 的状态行与提示、
     主进程 apps-store.js 的拒绝文案）──
     需求：开发页中栏那只预览 iframe 里也连入 MTNode —— 应用不再退回浏览器本地存储。
     只读 = 该应用已在独立窗口运行（两处同时写同一份存档会互相覆盖）。 */
  Object.assign(EN, {
    "预览已连入宿主": "Preview is connected to the host",
    "预览正在连入宿主…": "Preview is connecting to the host…",
    "预览未连入宿主": "Preview is not connected to the host",
    "预览已连入宿主 · 只读（该应用已在独立窗口运行）":
      "Preview is connected to the host · read-only (this app is already running in its own window)",
    "该应用已在独立窗口运行，预览为只读":
      "This app is already running in its own window, so the preview is read-only",
    "预览里没有可关闭的独立窗口（预览是开发页中栏的一只 iframe）":
      "There is no separate window to close from the preview (the preview is the iframe in the middle column of the dev page)",
    "关掉独立窗口": "Close the separate window",
    "该应用已在独立窗口运行，预览为只读 —— 点这里关掉它，预览就恢复可写":
      "This app is running in its own window, so the preview is read-only — close it here and the preview becomes writable again",
    "预览里也能调用 MTNode 的宿主能力（模型 / 存储 / 账号 / 选图 / 语音）：应用不必退回浏览器本地存储":
      "The preview can call MTNode host capabilities too (models / storage / account / file picking / speech): apps no longer have to fall back to browser-local storage",
    "预览的应用：": "Preview app: ",
    "预览：应用目录里的入口页（相对资源同源加载；已注入宿主桥 → 预览里也能调用 MTNode 的能力）":
      "Preview: the entry page inside the app folder (relative resources resolve same-origin; the host bridge is injected, so the preview can call MTNode capabilities)",
    "宿主桥未就绪": "The host bridge is not ready",
  });

  /* ── 「我的应用」（第 4 页）· 编辑框 · 删除框（renderer/app-apps.js + css/apps.css）──
     这一页只列**我上架到云端的条目**：编辑基本信息（标题 / 描述 / 标签 / 图标 /
     上架截图）、删除我自己那一条分支。 */
  Object.assign(
    EN,
    (function () {
      var add = {
        "我的应用": "My apps",
        "我上架到云端的应用：编辑信息 · 删除":
          "Apps I published to the cloud: edit info · delete",
        "搜索我的应用（标题 / 描述 / 标签）…": "Search my apps (title / description / tags)…",
        /* 列表页 */
        "正在读取你上架到云端的应用…": "Reading the apps you published to the cloud…",
        "云端我上架的条目共 ": "You have ",
        " 个（已载入 ": " app(s) in the cloud (loaded ",
        "暂时拉不到你上架的条目：检查网络 / 登录状态后重进本页（先显示上一次的列表）":
          "Cannot load your published apps right now: check your network / sign-in state and reopen this page (showing the last list for now)",
        /* 空态一句话（用户口径「没有我的应用时只需显示无应用即可」）：这一页不再引导去别页、
           也不再给「你还没上架过」的长句 —— 拉不到与确实没有都归这一句。 */
        "无应用": "No apps",
        "加载更多（已 ": "Load more (",
        "这一页没拉到：检查网络后重试": "This page did not load: check your network and try again",
        /* 卡片上的作者动作 */
        "编辑：改描述 / 标题 / 图标 / 标签 / 上架截图":
          "Edit: description / title / icon / tags / screenshots",
        "删除：只删我这一条分支，其他作者的派生分支与包都不受影响（不可恢复）":
          "Delete: removes only your branch; other authors' branches and packages are untouched (cannot be undone)",
        "编辑…": "Edit…",
        "删除…": "Delete…",
        /* 编辑框 */
        "编辑应用": "Edit app",
        "这条应用的云端条目没载入：确认已登录并在「开发中应用」页刷新后重试":
          "This app's cloud entry is not loaded yet: make sure you are signed in and refresh the My Apps page, then retry",
        "① 基本信息（改完立刻对全站生效）": "① Basic info (takes effect for everyone right away)",
        "标题": "Title",
        "最多 ": "Up to ",
        " 字：应用卡片 / 详情窗显示它": " characters: shown on the app card and detail window",
        "描述": "Description",
        " 字：用户在应用页看到的说明": " characters: the description users see on the App page",
        "② 标签（逗号分隔，最多 ": "② Tags (comma separated, up to ",
        " 个）": ")",
        "空着 = 不写标签（老标签会保留，不会被清掉）":
          "Leave empty to send no tags (existing tags are kept, never wiped)",
        "③ 封面图标（png / jpeg / webp，≤500KB）": "③ Cover icon (png / jpeg / webp, ≤500KB)",
        "选择图片…": "Choose image…",
        "清除图标": "Clear icon",
        "图标超过 500KB：": "The icon is larger than 500KB: ",
        "（换一张更小的，或把它当截图）": " (pick a smaller one, or use it as a screenshot)",
        "当前图标（不动它就保持不变）": "Current icon (kept as is unless you change it)",
        "当前图标（不动它就保持不变；商店封面取自「上架截图」第 1 张）":
          "Current icon (kept as is unless you change it; the store cover comes from the 1st screenshot)",
        "已标记清除：保存后这条应用没有图标（退回底色卡）":
          "Marked for removal: after saving this app has no icon (falls back to a plain card)",
        "新图标": "New icon",
        "④ 上架截图（最多 ": "④ Screenshots (up to ",
        " 张，可拖动排序）": ", drag to reorder)",
        "上架截图 ": "Screenshots ",
        " 张 · 拖动能调整顺序 · 第 1 张同时用作封面来源":
          " · drag to reorder · the first one is also used as the cover",
        "最多 8 张，第 1 张同时当商店封面（卡片与详情头部都用它）与图标（没单独选图标时）。拍窗口前请先在开发页点「启动」。":
          "Up to 8: the first one is both the store cover (used by the card and the detail header) and the icon (when no icon is picked separately). Start the app on the Dev page before capturing its window.",
        "加一张截图：第 1 张就是商店里这张卡的封面。":
          "Add a screenshot: the first one becomes this app's cover in the store.",
        " 张 · 拖动能调整顺序 · 第 1 张同时用作商店封面":
          " · drag to reorder · the first one is also used as the store cover",
        "添加图片…": "Add image…",
        "截图最多 ": "At most ",
        " 张：先删掉一张再加": " screenshots: remove one first",
        "拖动能调整顺序（第 1 张同时用作封面来源）":
          "Drag to reorder (the first one is also used as the cover)",
        "拖动能调整顺序（第 1 张同时用作商店封面）":
          "Drag to reorder (the first one is also used as the store cover)",
        "删掉这张截图（保存后云端不再有它）":
          "Remove this screenshot (it disappears from the cloud after saving)",
        "删除这张截图": "Remove this screenshot",
        "⑤ 声明（必须勾选才能保存）": "⑤ Declaration (required before saving)",
        "保存": "Save",
        "标题不能为空": "The title cannot be empty",
        "保存：改元数据（不发新版本，版本号不动）":
          "Save: edits metadata only (no new version, the version number stays)",
        "请先勾选「我已阅读并同意，责任由我承担」":
          "Please tick “I have read and agree; the responsibility is mine” first",
        "请先勾选声明「我已阅读并同意，责任由我承担」——未勾选不能保存":
          "Tick the declaration “I have read and agree; the responsibility is mine” first — saving is blocked without it",
        "编辑后同步本机": "Sync to this computer",
        "保存成功后，标题 / 描述 / 标签会写回本机同 id 的副本（下载根 + 项目根）；图标不写本机文件。":
          "After saving, the title / description / tags are written back to local copies with the same id (download root + project root); the icon is not written to local files.",
        "已保存：": "Saved: ",
        "（版本号不变，用户立刻看到新信息）":
          " (version unchanged; users see the new info immediately)",
        "截图没生效：云端服务端需要升级后才支持编辑截图（其余修改已保存）":
          "Screenshots did not take effect: the cloud server must be upgraded before screenshots can be edited (your other changes were saved)",
        "本机副本没同步上：": "Local copies were not synced: ",
        "本机没有这个应用，未同步（只改了云端）":
          "This app is not installed here, nothing to sync (only the cloud entry changed)",
        "本机副本已同步：": "Local copies synced: ",
        " 处 app.json": " app.json file(s)",
        "本机副本没同步上（": "Local copies were not synced (",
        " 处写入失败）：": " write failure(s)): ",
        /* 删除框 */
        "删除应用": "Delete app",
        "这个操作不可恢复：你这一条分支的记录、版本包、图标与上架截图会一起从云端下掉。":
          "This cannot be undone: your branch's record, version packages, icon and screenshots are all removed from the cloud.",
        "另有 ": "Another ",
        " 位作者的派生分支会保留，不受影响（别人的版本包一个都不会动）。":
          " author(s) have derived branches that will be kept and are not affected (none of their packages are touched).",
        "这个应用在云端只有你这一条分支：删除后它就是彻底消失了。":
          "This app has only your branch in the cloud: deleting it removes the app completely.",
        "本机已下载的副本不会被删除（要删去「库」页卸载）。":
          "The copy downloaded on this computer is not deleted (uninstall it on the Library page if you want it gone).",
        "本机没有下载过这个应用，删除只影响云端。":
          "This app was never downloaded here; deleting only affects the cloud.",
        "保留的派生分支作者：": "Derived branches kept, by: ",
        "未知作者": "Unknown author",
        "输入应用标题确认": "Type the app title to confirm",
        "必须一字不差地输入「": "Type “",
        "」才能点删除": "” exactly to enable Delete",
        "删除我这一条云端分支（不可恢复）":
          "Delete my cloud branch (cannot be undone)",
        "请先输入应用标题（一字不差）再删除":
          "Type the app title exactly before deleting",
        "标题不一致：请一字不差地输入应用标题":
          "Title does not match: type the app title exactly",
        "删除失败：": "Delete failed: ",
        "已删除：": "Deleted: ",
        "（只删了你这一条分支；本机副本没动）":
          " (only your branch was deleted; local copies were left untouched)",
      };
      var out = {};
      for (var k in add)
        if (!Object.prototype.hasOwnProperty.call(EN, k)) out[k] = add[k];
      return out;
    })(),
  );

  /* ── 上架应用 · 多版本 · 配额 · 声明（`docs/apps-market.md` §七）──
     客户端两侧都读这一份：应用中心的版本树 / 下架重发（renderer/app-apps.js）与
     上架窗（renderer/app-publish.js）。服务端的中文 error 由服务端自己回，不在这里。 */
  Object.assign(EN, {
    "上架": "Publish",
    "上架应用到云端": "Publish this app to the cloud",
    "把当前应用打成包上传到云端：其他用户能在应用中心看到它、下载使用或二次开发":
      "Pack the current app and upload it to the cloud: other users can find it in the App Center, download it, use it or build on it",
    "上架需要先登录": "You need to sign in before publishing",
    "去登录": "Sign in",
    /* 上架窗的登录态三条尾巴（renderer/app-publish.js）：窗内显示「以哪个账号上传」，
       登录态没核到时如实说「没核到」而不是「未登录」，并给「重试读取登录态」。
       「已登录 / 未登录」两条词条在别处已有（本表不重复登记：重复的 Object.assign 只会后盖前）。 */
    "未登录：先登录再上传": "Not signed in: sign in before uploading",
    "正在读取登录态…": "Checking your sign-in state…",
    "登录态没核到（服务端 HTTP {code}）":
      "Could not confirm your sign-in state (server returned HTTP {code})",
    "登录态没核到（连不上账户服务）": "Could not confirm your sign-in state (account service unreachable)",
    "账户服务报错（HTTP {code}）": "The account service returned an error (HTTP {code})",
    "连不上账户服务，请检查网络": "Cannot reach the account service — check your network",
    "登录已失效：请重新登录": "Your session has expired — please sign in again",
    "重试读取登录态": "Check again",
    "本机账户桥未就绪": "The local account bridge is not ready",
    "本机没读到登录凭据：正在向账户服务确认这个账号…":
      "No local credential found: confirming this account with the account service…",
    "版本": "Version",
    " 版": " version(s)",
    " · 最新 v": " · latest v",
    "最新": "Latest",
    "本机已装": "Installed here",
    "根版本（已删）": "Root version (deleted)",
    "上传者 ": "Uploaded by ",
    "下载这一版": "Download this version",
    "云端目录里找不到这个版本（作者可能已删除该版本）":
      "This version is not in the cloud catalog (the author may have deleted it)",
    "我上架的": "Published by me",
    "重新发布": "Publish again",
    "已重新发布，其他用户可再次看到这个应用":
      "Published again — other users can see this app once more",
    "重新发布失败：": "Publishing again failed: ",
    "重新发布：其他用户又能看到并下载这个应用":
      "Publish again: other users can see and download this app once more",
    /* 上架窗（renderer/app-publish.js） */
    "元信息": "Metadata",
    "AI 生成": "Generate with AI",
    "重新生成": "Generate again",
    "正在生成…": "Generating…",
    "标题": "Title",
    "描述": "Description",
    "版本号": "Version",
    "版本说明": "Release note",
    "标签": "Tags",
    "图标": "Icon",
    "截图": "Screenshots",
    "拍应用窗口": "Capture the app window",
    "从本机选图": "Choose an image",
    "封面": "Cover",
    "删除这张": "Remove this one",
    "上架声明": "Publishing declaration",
    "我已阅读并同意，责任由我承担": "I have read and agree; the responsibility is mine",
    "上传中…": "Uploading…",
    "上传": "Upload",
    "取消": "Cancel",
    "首次上架": "First publish",
    "追加版本": "Add a version",
    "本机版本": "Local version",
    "线上版本": "Cloud version",
    /* ⑤ 线上版本区 · 删版本（本轮需求：删除结果常驻一行 + 空版本树不再画幻行 + 老单版记录也能删） */
    "删除选中版本": "Delete selected version(s)",
    "确定删除线上版本 ": "Delete the cloud version(s) ",
    " 吗？包与版本记录会一起下掉，配额当场释放，不能撤销。":
      "? Their packages and version records are removed together, the quota is freed immediately, and this cannot be undone.",
    "已删除 ": "Deleted ",
    "，配额已释放；线上版本区已按服务端重读刷新。":
      ", the quota has been freed; the version list below was re-read from the server.",
    "版本没删掉：": "Nothing was deleted: ",
    " 个版本；还有没删掉的：": " version(s); these could not be deleted: ",
    "部分版本没删掉": "Some versions could not be deleted",
    "你的分支下还没有版本（或版本已被删光）：本次上传会是它的第一版。":
      "Your branch has no versions yet (or they were all deleted): this upload becomes its first version.",
    /* 删版本这条链的失败码（服务端 code → 中文解释，见 app-publish.js 的 pubErrText） */
    "服务端说这一版不存在（可能已被删过，或界面上这一版不是服务端的真版本记录）：点「重新读取」刷一遍版本区":
      "The server says this version does not exist (it may already be deleted, or the list is out of date): click “Reload” to refresh the version list",
    "服务端未启用应用多版本（单版模式）：这一版删不掉，要彻底删掉这个应用请在「开发中应用」页下半块删除它":
      "This server has app versions disabled (single-version mode): this version cannot be deleted here — to delete the app for good, delete it in My Apps",
    "这个 id 下没有你这个账号的分支：删版本只作用于自己的分支":
      "This id has no branch under your account: deleting versions only affects your own branch",
    /* ── 分支树（本轮需求：多层树 · 选好分支后才出下载/覆盖 · 卡片换「其他版本」）── */
    "这一支的版本": "Versions on this branch",
    "其他版本": "Other versions",
    "原作者": "Original author",
    "原作者 ": "Original author ",
    /* 本轮需求 2：详情 / 面板右列**两行** —— 「原作者」= 家族主干那条（第一次上架的那位），
       「作者」= 当前选中的那条分支（在「分支 / 版本」窗里切分支就跟着变）。 */
    "当前选中的这条分支的作者": "Author of the branch selected above",
    "点这一支：选中查看它（这里只作查看，上传只会动你自己那条分支）":
      "Click a branch to select it for viewing (read-only here: uploading only ever touches your own branch)",
    "（这里只作查看，本次上传只会新增 / 更新你自己那条分支）":
      " (read-only here: this upload only adds or updates your own branch)",
    "当前版本作者 ": "Current version by ",
    "已选：": "Selected: ",
    "（下方是这一支的版本与下载）": " (its versions and download are below)",
    "点这一支：下方出现它的版本与下载 / 覆盖入口":
      "Click a branch: its versions and download / overwrite entries appear below",
    "下载这一支并装到本机": "Download this branch and install it",
    "覆盖安装 v": "Overwrite with v",
    "本机现在装的是别一支：会替换本机的应用文件（storage / 数据文件夹 / 画布不受影响）":
      "A different branch is installed: this replaces the app files (storage, the data folder and the canvas are untouched)",
    "本机已装：": "Installed locally: ",
    "（换到别的分支会覆盖本机的应用文件；storage / 数据文件夹 / 画布保留）":
      " (switching branches replaces the app files; storage, the data folder and the canvas are kept)",
    "本机还没装这个应用。": "This app is not installed locally yet.",
    "先在详情里选分支与版本（默认原作者最新版），确认后再装到本机":
      "Pick a branch and a version in the details first (the original author's latest is preselected), then install",
    "打开详情：可选别的作者分支或别的版本（本机已装的那一支会被替换，数据保留）":
      "Open details: pick another author's branch or another version (the installed one is replaced, your data is kept)",
    "更新到本机已装那一支的作者最新版": "Update to the latest version by the author of the installed branch",
    "不会被覆盖：storage/ 、该应用的数据文件夹（data.json 与你自己选过的目录）、它自己的画布。确定更新吗？":
      "Kept intact: storage/, the app's data folder (data.json and any folder you picked), and its own canvas. Update anyway?",
    "覆盖 = 只替换上次装进去的应用文件（app.json / 入口页 / assets 与脚本样式）；不会被覆盖：该应用的 storage/ 、数据文件夹（data.json 与你自己选过的目录）、它自己的画布。改名 = 装成另一个目录，两份并存；取消 = 什么都不做。":
      "Overwrite replaces only the app files installed last time (app.json, the entry page, assets, scripts and styles). Kept intact: the app's storage/, its data folder (data.json and any folder you picked) and its own canvas. Rename installs a second copy in another folder. Cancel does nothing.",
    "原作者（主干）": "Original author (trunk)",
    "这个应用共有 ": "This app has ",
    " 条分支（原作者在最左，其余向右逐级展开）": " branches (the original author is leftmost, others unfold to the right)",
    /* ── 版本合并（拉取对方那一版 → 交给 Agent 在会话里逐项确认后合进本机；本轮需求）──
       口径与产物见 app-branch-merge.js 的文件头；入口与文案在 renderer/app-apps.js，
       会话与契约正文在 renderer/app-apps-dev.js，词条只此一份。
       上半段 = 主进程（app-branch-merge.js）的失败回执原文，下半段 = 界面与会话契约。 */
    "应用 id 不合法": "Invalid app id",
    "要合并的是哪一条分支（缺作者）": "Which branch to merge (author missing)",
    "这个应用不在本机开发目录里（先把它放到开发目录再合并）":
      "This app is not in my local dev folder (put it there first, then merge)",
    "这个应用不在本机开发目录里": "This app is not in my local dev folder",
    "云端目录里没有这一条分支（作者可能已删除）":
      "The cloud catalog has no such branch (the author may have deleted it)",
    "拉不到云端目录（检查网络后重试）": "Cannot reach the cloud catalog (check the network and retry)",
    "这一版没有可用的下载地址": "This version has no usable download URL",
    "下载对方那一版失败：": "Failed to download that version: ",
    "对方那一版的 sha256 与云端目录声明不一致（不敢合）":
      "That version's sha256 does not match the cloud catalog (refusing to merge)",
    "合并前备份失败（没敢动任何东西）：": "Backup before merging failed (nothing was touched): ",
    "暂存目录不可用：": "Staging folder unavailable: ",
    "解包对方那一版失败：": "Failed to unpack that version: ",
    "比对两版差异失败：": "Failed to compare the two versions: ",
    "写暂存元信息失败：": "Failed to write the staging metadata: ",
    "写 app.json 失败：": "Failed to write app.json: ",
    "暂存目录不在合并暂存根下（拒绝删除）": "The staging folder is not under the merge staging root (refusing to delete)",
    "暂存目录与这个应用对不上": "The staging folder does not belong to this app",
    /* 界面：入口 / 提示 / 收尾 */
    "拉取 v": "Fetch v",
    " 交给 Agent 合并": " — merge with AI or replace outright",
    "拉取这一版交给 Agent 合并": "Fetch this version, then merge with AI or replace outright",
    "：拉取到暂存目录，然后二选一：AI 逐项合并，或完全替换（只写本机）":
      ": fetch it into a staging folder, then pick one of two paths: merge with AI, or replace outright (local only)",
    "拉取这一版到本机暂存目录，然后二选一：AI 逐项合并（新建会话，对比差异后逐项确认）或完全替换（删掉本机这一版含画布，直接用对方这一版继续）。都不会自动上架。":
      "Fetch this version into a local staging folder, then pick one of two paths: merge with AI item by item (a new session compares the differences and I confirm each one) or replace outright (my local copy including its canvas is deleted and this version continues). Neither ever auto-publishes.",
    /* 旧词条保留（本轮把入口改成了「二选一」的弹窗，这三句界面已不再引用；
       字典是词条真源，冒烟按它核英文覆盖率 —— 删掉等于把历史词条一并抹了，所以留着）。 */
    "：拉取到暂存目录，新建会话对比差异、逐项确认后合进开发目录（只写本机）":
      ": fetch it into a staging folder, open a new session to compare the differences, then merge into my dev folder after I confirm each one (local only)",
    "拉取这一版到本机暂存目录，新建一条会话对比差异、逐项确认后合进开发目录（只写本机，不会自动上架）":
      "Fetch this version into a local staging folder, then open a new session that compares the differences and merges into my dev folder after I confirm each one (local only, never auto-published)",
    "合并在一条新会话里进行：Agent 对比两版差异、逐项问过你之后才写入本机开发目录；不会自动上架。":
      "The merge runs in a new session: the Agent compares the two versions and only writes to my local dev folder after asking me about each item; nothing is ever auto-published.",    "这个应用已有一次合并在进行（在开发页那条会话里）":
      "A merge for this app is already in progress (in that session on the Dev page)",
    "上次留下的暂存目录还在：这次拉取会先把它清掉。拉取后你再二选一：AI 逐项合并，或完全替换。":
      "The staging folder from last time is still there: this fetch clears it first. After fetching you pick one of the two paths: merge with AI, or replace outright.",
    "两条路二选一：AI 逐项合并（新建一条会话，Agent 对比差异、逐项问过你才写入本机）或完全替换（删掉本机这一版含画布，直接用对方那一版继续）。都不会自动上架。":
      "Two options: merge item by item with AI (a new session where the Agent compares the differences and only writes after asking me about each one), or replace outright (delete my local copy including its canvas and continue from that version). Neither ever auto-publishes.",
    "合并能力尚未就绪（请重启 MTNode）": "Merge support is not ready yet (restart MTNode)",
    "拉取失败：": "Fetch failed: ",
    "已清掉上次留下的暂存目录，重新拉取了对方这一版":
      "Cleared the staging folder left by the previous merge and fetched that version again",
    "已经拉到对方那一版（暂存：": "That version has been fetched (staging: ",
    "），但没能建起合并会话：在开发页手动开一条会话并把暂存目录交给它。":
      "), but the merge session could not be created: open a session manually on the Dev page and hand it that staging folder.",
    "已拉取 ": "Fetched ",
    "：合并会话已开跑（差异 ": ": the merge session has started (",
    " 个文件）": " files differ)",
    "合并收尾：已按你的确认写入本机（对方 v": "Merge wrapped up: written to my machine as you confirmed (their v",
    "），暂存目录已清理": "); the staging folder has been cleaned up",
    "已清掉上次留下的暂存目录，重新拉取了对方这一版但还没选路":
      "Cleared the staging folder from last time and re-fetched that version (path not chosen yet)",
    "两条路都不会自动上架。完全替换不可逆：删掉的本机旧版本只能从备份目录或回收站里自己找回来（界面不提供回滚入口）。":
      "Neither path ever auto-publishes. Replacing outright cannot be undone: the local copy it deletes can only be recovered by hand from the backup folder or the trash (there is no roll-back button).",
    "完全替换：这张画布在盘上已经是新的一份（当前内存里这份内容相同）":
      "Replaced outright: the canvas on disk is already the new one (what is in memory is identical)",
    "完全替换：这张画布已被换成 ": "Replaced outright: this canvas has been swapped for ",
    "的新画布，内存里这份已作废；盘上那份才是新的（改完注意别把它覆盖回去）":
      "'s new canvas; the copy in memory is stale while the one on disk is new (mind not to overwrite it back)",
    /* 完全替换 · 主进程侧的守卫与失败文案（app-branch-replace.js / apps-store.js） */
    "读不到本机开发目录": "Cannot read the local dev folder",
    "这个应用不在本机开发目录里（先把它放到开发目录再替换）":
      "This app is not in the local dev folder (move it there before replacing)",
    "对方那一版不在暂存目录里了（重新拉取一次）":
      "That version is no longer in the staging folder (fetch it again)",
    "暂存目录不在合并暂存根下（拒绝替换）":
      "The staging folder is not under the merge staging root (refusing to replace)",
    "暂存目录与这个应用对不上（先重新拉取一次）":
      "The staging folder does not belong to this app (fetch it again)",
    "这次替换没有对应的暂存目录（先重新拉取一次）":
      "This replacement has no matching staging folder (fetch it again)",
    "旧画布没能移入回收站（替换已中止，什么都没动）：":
      "The old canvas could not be moved to the trash (replacement aborted, nothing was touched): ",
    "那个应用的独立窗口没能关掉（可能正在忙），已中止替换：请先手动关掉它再试":
      "That app's standalone window could not be closed (it may be busy); replacement aborted — close it by hand and try again",
    "删不掉旧版本的应用目录（可能被别的程序占用）：":
      "Cannot delete the old version's app folder (it may be locked by another program): ",
    "替换前备份失败（没敢动任何东西）：": "Backup before replacing failed (nothing was touched): ",
    "替换失败，已回滚到原来的那一份：": "Replacement failed and was rolled back to the previous copy: ",
    /* 二选一（本轮需求）：AI 逐项合并 / 完全替换（不需要 Agent） */
    "怎么用别人这一版？": "How should this version be applied?",
    "（差异 ": " (",
    " 个文件；本机现在是 v": " files differ; my local copy is v",
    "AI 逐项合并": "Merge item by item with AI",
    "新建一条会话：Agent 对比两版差异、逐项问过你之后才改本机（不自动上架）":
      "Opens a new session: the Agent compares the two versions and only changes my machine after asking me about each item (never auto-published)",
    "本机代码：只改你确认过的那些文件（其余原样）": "My code: only the files you confirm are changed (everything else stays as is)",
    "开发画布：保留（合并不动画布 / storage / 数据文件）":
      "Dev canvas: kept (a merge never touches the canvas, storage or data files)",
    "版本号：默认不动": "Version number: unchanged by default",
    "需要 Agent：是（在开发页那条会话里跑）": "Needs the Agent: yes (it runs in that session on the Dev page)",
    "用 AI 合并": "Merge with AI",
    "完全替换": "Replace outright",
    "删掉本机这一版（含开发画布），直接用对方那一版继续开发；不需要 Agent":
      "Delete my local copy (including its dev canvas) and continue development straight from that version; no Agent involved",
    "本机代码：整目录换成对方那一版，你在代码上的改动会丢":
      "My code: the whole folder becomes that version — your code changes are lost",
    "开发画布：删掉，改用对方包里的画布；对方包里没有就建一张同名空画布":
      "Dev canvas: deleted, replaced by the canvas inside their package; if the package has none, an empty canvas of the same name is created",
    "数据文件：保留（storage / data.json / 素材）": "Data files: kept (storage / data.json / assets)",
    "版本号：采用对方那一版的 v": "Version number: adopts their v",
    "退路：替换前做整目录备份，旧画布进本机回收站（界面不提供回滚入口）":
      "Way back: a whole-folder backup is taken first and the old canvas goes to the local trash (no roll-back button in the UI)",
    "应用窗口：替换前会自动关掉它": "App window: closed automatically before replacing",
    "直接完全替换": "Replace outright",
    "两条路都先把对方那一版拉到本机暂存目录（已完成：差异 ":
      "Both paths first fetch that version into the local staging folder (done: ",
    " 个文件，暂存：": " files differ, staging: ",
    "）。两条路都不会自动上架。": "). Neither path ever auto-publishes.",
    "完全替换能力尚未就绪（请重启 MTNode）": "Replace-outright support is not ready yet (restart MTNode)",
    "完全替换失败：": "Replace outright failed: ",
    "完全替换完成：已用 ": "Replaced outright: ",
    " 接替本机这一份（画布：": " now takes over my local copy (canvas: ",
    "沿用对方包里那一张": "kept theirs from the package",
    "新建同名空画布": "new empty canvas with the same name",
    "；备份：": "; backup: ",
    "对方": "the other author",
    /* 会话契约正文（整份随系统提示注入；用户消息位只留一句关键输入） */
    "合并 {author} v{version} 的差异": "Merge {author} v{version} differences",
    "把 {author} v{version} 的差异按我逐项确认的结果合进本机":
      "Merge {author} v{version} differences into my machine as I confirm each item",
    "【版本合并 · 这个会话干什么】把对方那一版合进本机开发目录：先对比差异，再用拷问逐项问过我，然后按我的选择改文件。合并**不修改版本号**（每位作者各算各的），也**不会自动上架**。":
      "[Version merge · what this session does] Merge that version into my local dev folder: first compare the differences, then ask me about every item (grill me), then change files the way I chose. A merge **never changes the version number** (every author keeps their own) and **never auto-publishes**.",
    "· 本机开发目录（要改的就是它）：": "· My local dev folder (this is what gets changed): ",
    "· 对方那一版（只读，一个字都不要改它）：": "· That version (read-only — do not change a single byte of it): ",
    "· 对方：": "· Their side: ",
    " · 版本说明：": " · release notes: ",
    "· 本机版本号（**这次不会改它**）：": "· My local version (**not changed this time**): ",
    "· 合并前整目录备份（要回滚就把它拷回开发目录）：":
      "· Whole-folder backup taken before merging (to roll back, copy it over the dev folder): ",
    "· 文件级差异清单（主进程已比过；add = 对方新增，diff = 两边都有但内容不同，same = 一致，local = 只有我有）：":
      "· File-level difference list (already computed by the main process; add = new on their side, diff = present on both sides with different content, same = identical, local = only mine): ",
    "（二进制）": " (binary)",
    "（另有 ": "(",
    " 个要处理的文件没列在这里，自己扫两边目录补齐）":
      " more files to handle are not listed here — scan both folders to fill the gap)",
    "【必须按这个顺序来】① 先用 skill 工具加载内置技能 mtnode-app-merge，并严格照它执行；② 再加载 mtnode-grill-me，用 ask_user_question 一次问满整个前沿：每个 add / diff 都要问到「怎么覆盖」，外加一问「我这一版要不要跟着动」（默认不动）；③ **用户确认之前，不许改任何文件**；④ 确认之后自己改开发目录（文本用文件工具改，二进制与新增文件用 shell 拷贝）。":
      "[Follow this order] ① Load the bundled skill mtnode-app-merge with the skill tool and follow it strictly; ② then load mtnode-grill-me and use ask_user_question to ask the whole frontier at once: every add / diff needs a “how to apply it” decision, plus one question about whether my own version should move (default: it does not); ③ **do not change any file before the user confirms**; ④ after confirmation, change the dev folder yourself (text with your file tools, binaries and new files by copying them from a shell).",
    "【硬规则】只按拷问结果覆盖差异，不做任何额外改动；「只有我有」的文件一律保留、不用问；不动 storage/、data.json、*.mtnodes 与备份目录；**不许直接改 app.json、不许改版本号**。":
      "[Hard rules] Apply differences only as the grilling decided — make no other change; files that are “only mine” are always kept (no need to ask); never touch storage/, data.json, *.mtnodes or the backup folder; **never edit app.json directly and never change the version number**.",
    "【收尾】把这次采纳的清单写进这个文件：": "[Wrap up] Write the list of what you applied into this file: ",
    "（形如 {\"done\":true,\"files\":[\"index.html\"],\"version\":\"\"}）。主进程见到它就补一条合并留痕并清掉暂存目录。version 留空 = 版本号不动；只有我在拷问里明确要「跟着动」时才填我要的新版本号。":
      " (shape: {\"done\":true,\"files\":[\"index.html\"],\"version\":\"\"}). When the main process sees it, it appends a merge record and deletes the staging folder. Leave version empty = the version number stays; fill in the new version I asked for only when I explicitly said in the grilling that my own version should move.",
    "【不许做的事】不自动上架、不改画布、不动备份目录、不改对方那一版；合并结束前不要删暂存目录。":
      "[Never do] No auto-publishing, no canvas edits, no touching the backup folder, no changing that version; do not delete the staging folder before the merge is over.",
    "还没有可上架的应用：先新建或安装一个应用":
      "No app to publish yet: create or install one first",
    "这个应用的窗口还没打开：先点「启动」，再回来拍图":
      "This app's window is not open yet: click “Launch” first, then capture it",
    /* ── 应用上架统一叫「上架」· 应用 id 锁定 · 截图只在点击时拍（本轮需求；
          renderer/app-publish.js 与 renderer/app-apps-dev.js）──
       ① **新上传与更新统一叫「上架」**：开发页那颗按钮、上架窗的窗标题 / 状态条 / 主按钮 /
           成功提示都只写「上架」，不再按本机上架留痕切成「更新」那套文案；是新建一条还是
           给已有那条追加一版，由结果里那句「（新建应用）/（追加版本）」如实标出；
       ② 应用 id 默认锁定（首次上架也锁，标题不再改写 id），点「修改 id」要过一次二次确认 ——
           改 id = 云端新建一个应用，不再追加版本；
       ③ 截图**只在点「拍应用窗口」时才启动 / 才拍**：开窗不再自动启动应用、不再自动拍
          （用户口径，2026-10 改），窗口没开或最小化时由那一发点击自动启动。 */
    "上架应用": "Publish app",
    "✓ 上架成功": "✓ Published",
    "上架：当前线上 v": "Publish: currently v",
    "上架：把这个应用传到云端（已上架过就是给同一条追加一版）":
      "Publish: upload this app to the cloud (if it is already published, this adds a version to the same entry)",
    /* 这两条补齐（以前只有中文键，英文界面会原样显示中文）：本轮改到这两行文案，顺手登记 */
    "上传上架": "Upload and publish",
    "上架成功": "Published",
    "上传成功：": "Uploaded: ",
    /* 上架结果块：「已排除 N 个开发文件」+ 可展开清单（本轮需求：打包排掉的中途产物可核对，
       见 apps-store.js 的 APP_PACK_EXCLUDE 与 renderer/app-publish.js 的 pubDevExcludedCell） */
    "开发文件": "Dev files",
    "已排除 ": "Excluded ",
    " 个开发文件": " dev file(s)",
    "展开清单": "Show list",
    "收起清单": "Hide list",
    "开发期产物不随包上传（开发目录里的原件一个都不动）；应用自己的文件照旧随包。":
      "Development-time artifacts are not packed (the originals in the app folder are left untouched); the app's own files ship as before.",
    "这些文件只存在于开发过程中（AI 协作笔记 / 开发脚本与探针 / 临时残留 / 画布与长任务图 / 粘贴图临时目录 / 本机调试数据），打包时不随包发给别人；开发目录里的原件一个都不动。":
      "These files only exist during development (AI notes / dev scripts and probes / temp leftovers / canvas and long-task graphs / the paste-image temp folder / local debugging data). They are not packed or sent to anyone, and the originals in the app folder are left untouched.",
    "（清单过长，这里不列）": "(the list is very long — not shown here)",
    "…只列前 ": "…showing the first ",
    " 条（共 ": " entry/entries (of ",
    " 条）": ")",
    /* 应用商店侧：同版本号但判出**内容变了** → 「覆盖安装」（本轮用户需求：
       作者就地重传同一版时，用户在商店也要能把新包覆盖装回本机） */
    "覆盖安装 v": "Overwrite-install v",
    /* 「分支 / 版本」跳窗（renderer/app-apps.js 的 openAppsVersionDlg，本轮需求 4）：
       版本相关的内容整体单独一只窗，外面只留一行「作者 X · vY」+ 主按钮 + 「选择版本…」。 */
    "作者 ": "by ",
    "选择版本": "Choose a version",
    "选择版本…": "Choose a version…",
    "暂无可下载的版本": "No downloadable version",
    "云端目录里没有这个应用的分支信息，暂时没有可选版本":
      "The cloud catalog has no branch information for this app, so there is no version to pick right now",
    "已选": "Selected",
    "打开「分支 / 版本」窗口：切作者分支、挑版本、本机回滚都在里面":
      "Open the branch / version window: switch author branches, pick a version, and see local rollback",
    "打开「分支 / 版本」窗口（默认原作者最新版），选好后在窗里下载":
      "Open the branch / version window (the original author's latest version is preselected) and download from there",
    "装这一版到本机（会替换本机现有的那一份载荷；storage / 数据文件夹 / 画布保留）":
      "Install this version here (it replaces the payload you have locally; storage / data folder / canvas are kept)",
    "作者就地重传了同一版（v": "The author re-uploaded the same version in place (v",
    "）：云端那份包内容已变，覆盖安装把新的换到本机（数据保留）":
      "): the package in the cloud changed, overwrite-install swaps the new one in (your data is kept)",
    "）：覆盖安装把云端那份新包换到本机":
      "): overwrite-install brings the new cloud package to this machine",
    /* 详情窗里的「上架状态」提示（作者自己的应用看不到时才出现） */
    "重新发布（回到商店目录）": "Re-publish (back into the store catalog)",
    /* 「这个应用不在商店目录里…」（长文案那条）同上：整条移除。 */
    /* 应用 id：锁定 / 解锁 / 二次确认 */
    "修改 id": "Change id",
    "修改应用 id": "Change the app id",
    "改应用 id 会在云端新建一个应用：这次不再追加到「":
      "Changing the app id creates a NEW app in the cloud: this upload no longer appends to “",
    "」名下，以后它就是另一条应用（也算新的一条配额）。确认要改 id 吗？":
      "”, and from then on it is a separate app (counting as another app against your quota). Change the id?",
    "已锁定": "Locked",
    "已锁定（上架留痕）：本机目录名 ": "Locked (upload record); local folder name: ",
    "已解锁：改回 ": "Unlocked: setting it back to ",
    " 会自动恢复锁定": " locks it again",
    "已改 id：本次会在云端新建一个应用": "id changed: this upload creates a new app in the cloud",
    "id 默认锁定：要改先点右边「修改 id」（会二次确认）":
      "The id is locked by default: click “Change id” on the right to unlock it (a confirmation follows)",
    "已解锁：改完就是另一个应用（云端会新建一条，不再追加版本）":
      "Unlocked: changing it makes a different app (a new cloud entry, no longer a new version)",
    "已经解锁：直接改上面的 id（改回原值会自动恢复锁定）":
      "Already unlocked: edit the id above (setting it back locks it again)",
    "改 id = 在云端新建一个应用（点它先二次确认）":
      "Changing the id creates a new app in the cloud (clicking asks for confirmation first)",
    "2-64 位小写字母 / 数字 / . _ -，以字母或数字开头；不能是 con / nul / com1 这类 Windows 保留名。默认锁定为本机应用 id：点「修改 id」可以改，但改 id = 在云端新建一个应用（会先让你确认一次）。":
      "2–64 lowercase letters / digits / . _ -, starting with a letter or digit; Windows reserved names such as con / nul / com1 are rejected. Locked to this machine's app id by default: “Change id” unlocks it, but changing the id creates a new app in the cloud (you are asked to confirm first).",
    /* 截图：只在点「拍应用窗口」时才启动 / 才拍（窗口没开 / 最小化时那一发点击会先自动启动） */
    "正在拍应用窗口…": "Capturing the app window…",
    "拍应用窗口失败：": "Capture failed: ",
    "正在启动这个应用（窗口没开或已最小化）…":
      "Launching this app (its window is closed or minimised)…",
    "启动这个应用": "Launch this app",
    "已加入第 ": "Added #",
    " 张（第 1 张是封面）。": " (the first one is the cover).",
    "应用窗口": "App window",
    "还没有截图。": "No screenshots yet.",
    "加一张截图：第 1 张就是商店里这张卡的封面。":
      "Add a screenshot: the first one is this card's cover in the store.",
    "第 1 张同时当商店封面（卡片与详情头部都用它）与图标（没单独选图标时）。开窗不会自动启动这个应用、也不会自动拍：点「拍应用窗口」才启动它并拍（窗口没开或最小化时会自动帮你启动）；一张都不加就上传的话，商店卡片会没有封面。":
      "The first one doubles as the store cover (used by the card and the detail header) and the icon (when no icon is picked). Opening this window neither launches the app nor captures anything: click “Capture the app window” to launch and capture it (it launches the app for you when its window is closed or minimised). Uploading with no screenshot leaves the store card without a cover.",
    /* 草稿：关窗后再开，把上次写的内容带回来时的一句提示 */
    "已恢复上次填写的内容": "Restored what you filled in last time",
    /* 一张截图都没有就上传：拦一句，说清后果（不静默放过、也不硬拦） */
    "还没有截图：商店卡片与详情头部会没有封面（没有单独选图标时，图标也取自第 1 张截图）。确定现在上传吗？":
      "No screenshots yet: the store card and the detail header will have no cover (with no icon picked, the icon comes from the first screenshot too). Upload anyway?",
    "还没有截图": "No screenshots yet",
    "仍然上传": "Upload anyway",
    "回去加一张": "Go back and add one",
    "已停在「还没有截图」这一步：点「拍应用窗口」或「从本机选图…」加一张，再上传。":
      "Stopped at “no screenshots yet”: click “Capture the app window” or “Pick images from this machine…”, then upload.",
    "已取消上传：先加一张截图": "Upload cancelled: add a screenshot first",
    "这条应用云端已有截图：它们不会被删，也不会换封面。":
      "This app already has screenshots in the cloud: they are neither deleted nor replaced as the cover.",
    /* ── 更新时自动带出云端已有截图（本轮需求：每次更新都带着截图，别让作者重加 / 别丢）── */
    "云端已有截图 ": "In the cloud: ",
    " 张（会带着上传，顺序照作者排的；删掉哪张就不再传哪张）。":
      " screenshot(s) — carried into this upload in the author's order (delete one and it stops being sent).",
    "云端已有 ": "In the cloud #",
    "（云端已有）": " (in the cloud)",
    "云端已有的截图这一轮只发内容指纹（不重传字节）：读取失败会把它换成"
      : "Screenshots already in the cloud send only their content fingerprints this round (no bytes); one that fails to read gets replaced with an empty reference placeholder",
    /* ── 图片放宽到 5MB + 内容寻址缓存（本轮需求）──
       上架窗与编辑窗共用这一套：单张 ≤5MB、客户端先压、云端已有同一张图时只发内容指纹不发字节。 */
    "云端已用": "Used in the cloud",
    "云端存储已超上限：服务端会以 QUOTA_BYTES 拒绝，先在上面删掉旧版或多余的截图（已存的内容不会被删，只是不能再新增）。":
      "Cloud storage is over the limit: the server will reject with QUOTA_BYTES. Delete old versions or extra screenshots above first (nothing already stored is deleted — you just cannot add more).",
    "其中 ": "Of which ",
    " 张截图云端已有：这次只发内容指纹，不再重传图片。":
      " screenshots are already in the cloud: this upload sends only their content fingerprints, not the bytes again.",
    "张截图云端已有：只发内容指纹，不再重传图片": "screenshots are already in the cloud: sending only their content fingerprints",
    " 张（其中 ": " (of which ",
    " 张云端已有，只发引用）": " are already in the cloud — sending references only)",
    "云端已有：只发内容指纹": "Already in the cloud: fingerprint only",
    "已压缩 ": "Compressed ",
    "原样上传（已在档内）": "Uploaded as-is (already within limits)",
    "云端没有那份缓存的图片：这次把图片一起重传一遍…": "The cloud does not have that cached image: re-uploading the images now…",
    "截图 ": "Screenshot ",
    " 压到长边 ": " compressed to edge ",
    " 后仍有 ": " is still ",
    "，超过单张 5MB 上限：请先裁切或转小再上传。": ", over the 5MB per-image limit: crop or shrink it before uploading.",
    " 太大（超过 5MB）": " is too large (over 5MB)",
    " 读不出来：删掉它或重新选一张再保存": " cannot be read: delete it or pick another one, then save",
    " 张云端已有：只发内容指纹，不再重传图片": " are already in the cloud: sending only their content fingerprints, not the bytes",
    "第 1 张截图当图标压不到 500KB：请用「图标」单独选一张小图，或换一张更简单的封面截图。":
      "The first screenshot cannot be compressed below 500KB as an icon: pick a small image under “Icon”, or use a simpler cover screenshot.",
    "云端没有那份缓存的图片：把 ": "The cloud does not have that cached image: re-uploading ",
    " 张图一起重传一遍…": " image(s) with bytes…",
    /* ── 作者 · 开发中名单 · 校验值收纳 · 二次开发分支（`docs/apps-market.md` §八，本轮需求）──
       作者：云端条目取 owner（上架账号），本机取 app.json 的作者，空则回落当前登录账号；
       校验值：长哈希收进「ⓘ 校验」小按钮；fork：应用身份 = 应用 id + 作者 uid。 */
    "作者 ": "Author ",
    "作者：云端条目按发布账号，本机应用按 app.json 的作者（没写过则回落当前登录账号）":
      "Author: cloud entries use the publishing account; local apps use app.json's author (falling back to the signed-in account)",
    "来源作者": "Source author",
    "作者 uid": "Author uid",
    "未知作者": "Unknown author",
    "未知": "Unknown",
    "开发中": "In development",
    "开发者信息": "Developer info",
    "安装包校验": "Package checksum",
    "安装包 sha256": "Package sha256",
    "点一下复制完整校验值": "Click to copy the full checksum",
    "已复制校验值": "Checksum copied",
    "复制失败：请手动复制": "Copy failed: please copy it manually",
    "二次开发": "Build on it",
    "会把该应用登记为「开发中」（库页不再列它），并给它建一张同名画布与开发节点；应用目录不动。":
      "Registers this app as “in development” (so the Library no longer lists it) and creates a same-named canvas plus a dev node for it; the app folder itself is untouched.",
    "已进入二次开发：": "Opened for development: ",
    "二次开发失败：": "Could not open it for development: ",
    "打开数据目录": "Open data folder",
    "打开这个应用的数据目录（默认在 MTNode 数据目录下按应用 id 建）":
      "Open this app's data folder (by default created under the MTNode data directory, keyed by app id)",
    "已打开数据目录：": "Data folder opened: ",
    "打开数据目录失败：": "Could not open the data folder: ",
    "先在列表里选一个应用": "Pick an app from the list first",
    "开发流程模块未就绪（renderer/app-app-flow.js 未加载）":
      "The app development module is not ready (renderer/app-app-flow.js not loaded)",
    "库里没有可显示的应用：本机这几个都带着「开发中」标记（在「开发」页）。":
      "Nothing to show in the Library: every app on this machine is marked “in development” (see the Development page).",
    "还没有下载任何应用：到「应用」页挑一个下载，它会装进应用根目录；自己写的应用在「开发」页新建。":
      "No apps downloaded yet: pick one on the Apps page and it installs into the app root folder; apps you write yourself are created on the Development page.",
    "去「开发」页": "Go to the Development page",
    "切换分支": "Switch branch",
    /* ── 同 id 多分支（`docs/apps-market.md` §十，本轮需求）──
       应用身份 = id + 作者 uid：同一个 id 下每个作者一条分支，主干最左、逐级向右；
       非自己的分支只读（不画勾选框与删除按钮），下载按 owner 寻址。 */
    "分支": "Branch",
    "看分支": "Branches",
    "主干": "Trunk",
    "我的分支": "My branch",
    "分支与版本（主干在最左，每个作者向右延伸一级；点某一版就下那一版）":
      "Branches and versions (trunk on the left, each author extends one level right; click a version to download it)",
    "下载这一支": "Download this branch",
    "下载所选": "Download selected",
    "选作者": "Pick an author",
    "选版本": "Pick a version",
    "收起这一分支的版本": "Collapse this branch's versions",
    "展开这一分支的版本": "Expand this branch's versions",
    "本机已装 v": "Installed locally v",
    "个分支 · ": " branches · ",
    " 个版本 · 最新 v": " versions · latest v",
    " 条分支 · ": " branches · ",
    " 个版本": " versions",
    "同一个 id 下有多个作者分支：主干在最左，其余向右延伸；每支每一版都能单独下载":
      "Several authors have branches under this id: the trunk is leftmost and the rest extend right; every version of every branch can be downloaded on its own",
    "切到这一支的分支详情（下载在下面的分支树上，逐版可下）":
      "Switch the detail view to this branch (download from the branch tree below, version by version)",
    "未知作者（无账号名）": "Unknown author (no account name)",
    "已锁定为线上 id": "Locked to the online id",
    "该版本号已存在": "That version already exists",
    "这个应用 id 线上已经有条目：本次上架自动声明为它的二次开发分支（同一个 id 下建你自己的分支）。想改来源就换一个应用 id。":
      "This app id already has entries online: this upload is automatically declared as a branch of it (creating your own branch under the same id). To change the source, use a different app id.",
    "同一个 id 在线上已经有条目：本次会自动声明为「基于它的二次开发」，并新建**你自己的一条分支**（主干在最左、你的分支向右延伸）。唯一取消方式 = 把上面的应用 id 改成别的。":
      "This id already has entries online: this upload is automatically declared as “built on it” and creates your own branch (trunk leftmost, your branch extending right). The only way to cancel is to change the app id above.",
    "线上这个 id 已有 ": "This id already has ",
    " 条作者分支（主干作者：": " author branches online (trunk author: ",
    "）：本次上传会在同一个 id 下新建**你自己的分支**，别人的版本只读。":
      "): this upload creates your own branch under the same id; other authors' versions are read-only.",
    "同 id 已有 ": "This id already has ",
    " 条作者分支（本次为你的新版本）": " author branches (this upload is a new version of yours)",
    " 条作者分支，主干作者：": " author branches, trunk author: ",
    "（本次会在同 id 下新建你的分支）": " (this upload creates your branch under the same id)",
    "这些版本属于账号 ": "These versions belong to ",
    "：只能查看（切分支下载走「应用详情 → 分支」），不能在这里删除。":
      ": view-only (download other branches from “App details → Branches”); they cannot be deleted here.",
    "你的分支": "Your branch",
    "你这条分支线上已有版本 v": "Your branch already has version v",
    "你这条分支的最新版是 v": "Your branch's latest version is v",
    "：这次会作为它的新版本追加（parentVersion = ": ": this will be appended as its new version (parentVersion = ",
    " 条作者分支：本次会在同一个 id 下新建**你的分支**（版本号从 1.0.0 起算，各分支各算各的）。":
      " author branches: this upload creates your branch under the same id (version numbers start at 1.0.0 and count per branch).",
    "首次上架默认 1.0.0；线上已有你自己这个 id 的分支时会自动取「你那条分支的最新版小版本 +1」。":
      "A first upload defaults to 1.0.0; when you already have a branch under this id, it becomes “your branch's latest version +1 patch”.",
    "将追加版本 v": "Will append version v",
    "将在同一个 id 下新建你的分支 v": "Will create your branch under the same id at v",
    "将新建应用 v": "Will create app v",
    "这个应用 id 已被其他账号占用：本次应自动声明为「基于该应用的二次开发」再上传（同一个 id 下建你自己的分支）。若来源下拉被清空了，请把应用 id 改回原 id 后重试。":
      "This app id is taken by another account: the upload should be declared as “built on that app” (creating your own branch under the same id). If the source dropdown got cleared, restore the app id and retry.",
    "你名下已经有这个 id 的应用：请直接追加版本（重新打开本窗会自动判断），不要新建分支。":
      "You already own an app with this id: append a version instead (reopening this window detects it); do not create a new branch.",
    "云端服务端是旧版本（还不支持同版本号覆盖更新）：这一版没传上去。请把服务端升级到最新，或先换一个版本号上传。":
      "The cloud server is an older build (same-version overwrite is not supported yet), so this version was not uploaded. Upgrade the server, or upload under a different version number.",
    "这个 id 下有多条作者分支：删版本请指明分支（本窗会自动带上你自己那条）。":
      "This id has several author branches: deleting a version needs an explicit branch (this window adds yours automatically).",
    "已装": "Installed",
    "更新正在开发的应用": "Update an app in development",
    "仍然更新": "Update anyway",
    " 正在开发中（本机这一份带「开发中」标记）。更新到 v":
      " is in development (the local copy carries the “In development” mark). Updating to v",
    " 会用它包里那批应用文件整目录替换这一份（app.json / 入口页 / assets 与脚本、样式都在内）—— 你在这些文件上的改动会丢；本机存储与该应用自己的画布不动。确定更新吗？":
      " replaces this copy with the app files inside that package (app.json / entry page / assets plus scripts and styles) — any changes you made to those files are lost; local storage and the app's own canvas stay untouched. Update anyway?",
    "二次开发自": "Forked from",
    "基于哪个应用二次开发（可选）": "Builds on which app? (optional)",
    "（原创：不声明来源）": "(Original: no source declared)",
    "（已声明）": "(declared) ",
    "声明后云端条目会记下「二次开发自」这个应用（源 id + 原作者 uid），别人的客户端就能在你的版本与它之间「切换分支」。选「原创」= 不声明，不影响上架；声明也会写进本机 app.json（随包走），以后再上架会自动带回。":
      "Once declared, the cloud entry records which app this builds on (source id + original author uid), so other clients can switch branches between your version and that one. Choosing “Original” declares nothing and does not block publishing; the declaration is also written into the local app.json (and travels with the package), so later uploads bring it back automatically.",
    "这个应用已经在开发中（在「开发」页）": "This app is already in development (see the Development page)",
    "已经有一张同名画布（": "A canvas with the same name already exists (",
    "）：为避免误覆盖，没有迁移。请先改名或删掉那张画布再试。":
      "): nothing was moved, to avoid overwriting it. Rename or delete that canvas first.",
    "已登记为开发中，但画布保存失败：":
      "Registered as in development, but saving the canvas failed: ",
    "本机还没有「开发中」的应用：在「库」页点「二次开发」，或点左上角的「＋ 新建应用」。":
      "No “in development” apps on this machine yet: click “Build on it” on the Library page, or “＋ New app” at the top left.",
    "搜索应用 / 会话…": "Search apps / sessions…",
    "暂无开发中的应用": "No apps in development",
    "没有匹配的应用或会话": "No matching app or session",
    "展开该应用的会话": "Expand this app's sessions",
    "收起该应用的会话": "Collapse this app's sessions",
    "该应用的会话数（不含已归档）": "Sessions of this app (archived not counted)",
    "点这条 = 进入该应用（中栏预览与右栏会话一起换）":
      "Click to enter this app (the preview and the session pane switch with it)",
    "作者：": "Author: ",
    "这个应用不在本机了": "This app is no longer on this machine",
    "只删该应用自己的子文件夹；画布、会话与该应用的存储一概不动":
      "Deletes only this app's own subfolder; canvases, sessions and the app's storage stay untouched",
  });

  /* ── 应用详情对话窗 + 本机多版本（renderer/app-apps.js 的 openAppsDetail / appsSwitchVersion，
        css/apps.css 的 .apps-detail-box；口径见 docs/apps-market.md §九）──
        详情单开一只可调宽高的浮层（不再内联进卡片）；本机多版本**不存历史载荷** ——
        台账只记「当前 + 上一版」两个版本号与各自的下载来源，回滚 = 按来源重新下载那一版。 */
  Object.assign(EN, {
    "详情": "Details",
    "应用详情": "App details",
    /* 封面卡与详情窗（本轮：16:9 封面卡 + 详情里搬进来的本机动作区） */
    "本机应用": "Installed here",
    "数据目录": "Data folder",
    "打开这个应用的数据目录（默认在 MTNode 数据目录下按应用 id 建）":
      "Open this app’s data folder (by default created under the MTNode data folder, keyed by app id)",
    "下载：先在详情里选分支与版本（默认原作者最新版），确认后再装到本机":
      "Download: pick the branch and version in the details first (defaults to the original author’s latest), then install",
    "更新到本机已装那一支的作者最新版（v": "Update to the latest version by the author of the branch installed here (v",
    "本机 v": "here v",
    "在独立窗口里运行这个应用": "Run this app in its own window",
    "单开一只对话窗看详情：说明 / 云端版本 / 本机版本（可回滚）/ 评论":
      "Open a dialog for the details: description / cloud versions / local version (rollback) / comments",
    "拖拽右下角调整窗口大小": "Drag the bottom-right corner to resize",
    "本机版本（可回滚）": "Local versions (rollback)",
    "云端版本（点某一版就下那一版）": "Cloud versions (click a version to download it)",
    "这个应用还没装到本机。": "This app is not installed on this machine.",
    "本机当前": "Current here",
    "上一版": "Previous",
    "回到这一版": "Go back to this version",
    "按台账里记的下载地址重新下载这一版并换成当前版本":
      "Re-download this version from the address recorded in the ledger and make it the current one",
    "本机只留当前与上一版两份记录（不存历史包）：回到上一版要按来源重新下载一次，离线或云端已删除时会如实报错。":
      "Only the current and previous versions are recorded here (no historical packages kept): going back re-downloads it from its source, and will report an error honestly when offline or when the cloud no longer has that version.",
    "还没有可回滚的上一版（本机自建、或只装过这一版）。本机不存历史包，回滚要按来源重新下载，所以没有来源就没有回滚入口。":
      "There is no previous version to roll back to yet (either built here, or only this version was ever installed). No historical packages are kept, and rolling back needs a source to re-download from — no source means no rollback entry.",
    "本机已经是这一版：v": "This machine already has this version: v",
    " 正在开发中（本机这一份带「开发中」标记）。切换版本会按台账来源重新下载那一版，并用它整目录替换本机这一份（app.json / 入口页 / assets 与脚本、样式都在内）—— 你在这些文件上的改动会丢；本机存储与该应用自己的画布不动。确定切换到 v":
      " is in development (this local copy carries the “in development” mark). Switching versions re-downloads that version from its recorded source and replaces this local copy wholesale (app.json / entry page / assets, scripts and styles included) — changes you made to those files are lost; the app's local storage and its own canvas stay untouched. Switch to v",
    " 吗？": "?",
    "切换正在开发的应用的版本": "Switch the version of an app in development",
    "切换并重新下载": "Switch and re-download",
    "已切回 v": "Switched back to v",
    "切换失败：": "Switch failed: ",
    "本机没有这一版的下载来源：它可能是本机自建的那一版，或云端已删除（回滚需要按来源重下）":
      "No download source for this version on this machine: it may be the locally built one, or the cloud no longer has it (rolling back needs a source to re-download from)",
    "这一版的下载地址不在允许的来源里（只认云端目录 / 云端接口）":
      "This version's download address is not from an allowed source (only the cloud catalog / cloud API are accepted)",
    "这一版就是本机当前的版本": "This is already the current version on this machine",
    "没有指定要回滚到哪一版": "No version was specified to roll back to",
    "应用清单损坏（app.json 读不出来）：先修好它再切换版本":
      "Broken app manifest (app.json cannot be read): fix it before switching versions",
    "该应用不在本机": "This app is not on this machine",
  });

  /* ── MTNode 中转服务（账号托管 · renderer/app-relay.js + app-settings.js 的只读卡 +
        main.js 的 relay:me）──
        这张卡只有「充过值」的账号才有；接入信息与模型清单由云端下发，卡上可改的只有
        启用开关与本机优先级。未译即回退中文原文（不报错、不缺字）。 */
  Object.assign(EN, {
    "MTNode 中转服务": "MTNode relay service",
    "账号托管": "Account-managed",
    "接入信息由 MTNode 账号托管": "Connection details are managed by your MTNode account",
    /* 凭据那一行说明（"由账号登录态托管（只读）：…"、"; 有效期至 …"、"；凭据即将到期…"）
       与「本机的账号凭据读不出来…请重新登录一次」那条提示都已按需求**永久删除**：
       · 卡上 API Key 那一格现在显示**完整 Key**（明文，可选中、可复制）+「更换 Key」按钮，
         文案见本文件下面的「中转卡上的明文 Key」那一段；
       · 本机凭据存不住时 auth-store.js 自己改用本机密钥加密重存（零提示），
         中转 401 由主进程静默换票 + 重试，真救不回来只说一句「无效的 API Key」。
       旧词条一并撤掉，别留下没人用的键（同键两义 / 死键都会被 test/smoke-i18n*.js 之类挑出来）。 */
    "无效的 API Key": "Invalid API key",
    "OpenAI 兼容（由 MTNode 账号下发）":
      "OpenAI-compatible (delivered by your MTNode account)",
    "模型清单（云端下发，从上到下为使用优先级）":
      "Model list (delivered from the cloud; top to bottom is priority)",
    /* 逐模型价目（元 + 括号内鲸圆币）：与本地计费用同一份价目，用户能自己核 */
    "价目由云端随账号下发（元为平台账本口径，括号内为鲸圆币，1 币 = ¥0.02）：会话 Token 统计里中转模型按这份价目折算成币。":
      "Prices come down from the cloud with your account (yuan is the platform ledger unit; the parenthesised figure is W coins, 1 W coin = ¥0.02). Relay models in the session Token report are converted with this same list.",
    "按张 ": "Per image ",
    "/张": "/image",
    "入价 ": "In ",
    "/百万": "/1M",
    "（缓存命中 ": " (cache hit ",
    "）· 出价 ": ") · out ",
    " · 高峰 ×": " · peak ×",
    "起）": " and up)",
    "本地计价用的价目（与中转站同一份）：文本按元/百万 token、图像按元/张":
      "The price list used for local billing (same one as the relay): text per yuan/1M tokens, images per yuan/image",
    "账号当前没有可用模型：充值后会自动刷新":
      "No models available for this account yet: the list refreshes automatically after a top-up",
    "可用余额 ": "Available balance ",
    /* 「去充值」/「打开余额（到账后中转清单会自动刷新）」两条随卡上那枚按钮一起撤掉：
       全应用唯一的充值入口在右上角账户菜单的「余额」里（见 renderer/app-auth.js）。
       「刷新」按钮（标题行那颗「刷新中转清单」与卡内那颗「刷新」）已按需求整体移除：
       拉取交给 renderer/app-relay.js 的 syncIfStale（登录态刷新 / 充值到账 / 打开设置时
       自动拉取与重试），所以「刷新中转清单 / 刷新中… / 中转清单已刷新 / 刷新失败…」这一族
       词条一并删掉，别再登记。 */
    "未同步（登录或充值后会自动重试）":
      "Not synced yet (retries automatically after sign-in or top-up)",
    "中转服务暂时不可用，请稍后重试":
      "The relay service is temporarily unavailable, please try again later",
    "上次同步 ": "Last synced ",
    "刷新失败：": "Refresh failed: ",
    "余额不足": "Insufficient balance",
    "余额不足，充值后自动恢复": "Insufficient balance — top up, it recovers automatically",
    /* 余额 > 0 但不够一张图：只有图像停，文本照旧（判据见 app-model-kind.js 的 relayImageShort） */
    "余额不足以出图（一张需 ¥{amount}）：文本仍可用":
      "Balance too low to generate an image (¥{amount} per image): text models still work",
    "MTNode 中转服务余额不足：请充值，到账后会自动恢复":
      "MTNode relay balance is insufficient: top up and it recovers automatically once the payment lands",
    /* 主进程图像闸（main.js 的 checkRelayImageQuota）：余额 > 0 但不够一张图 ——
       只拦图像调用，文本照旧（与云端按应付额 402 同一口径）。 */
    "MTNode 中转服务余额不足以出图（一张需 {amount} 元）：请充值，到账后会自动恢复":
      "MTNode relay balance is too low to generate an image ({amount} CNY per image): top up and it recovers automatically once the payment lands",
    "MTNode 中转服务需要登录账号：请先登录":
      "The MTNode relay needs a signed-in account: sign in first",
    "MTNode 中转服务余额不足：去「设置 · 提供商」充值，到账后本节点照原配置运行。":
      "MTNode relay balance is insufficient: top up under Settings · Providers; this node then runs with its original settings again.",
    "停用后不出现在模型选择器里":
      "Once disabled it no longer appears in model pickers",
    /* ── 凭据失效提示（renderer/app-relay-auth.js + main.js 的 relayAuthFailed）──
       本轮口径（用户明确要求）：**永久移除**「本机凭据读不出来 / 请重新登录一次」这一整族文案
       （代码、词条、横幅一起删），中转 401 由主进程静默换票 + 重试；
       真救不回来只在界面上说一句「无效的 API Key」（词条见上）。
       下面只留「登录态确实没了」时那句**去登录**（不是重登，也不是本机存不住）——
       它的英文键在上面已登记过（同键重复登记会被后写的悄悄覆盖，见 test/smoke-filepeek.js），
       这里不重复写。 */
    "服务端这次没有下发独立中转凭据：稍后会自动重试（与是否重新登录无关）":
      "The server did not issue a relay credential this time; it retries automatically later (re-signing in will not help)",

    /* ── 中转卡上的明文 Key（设置 · 提供商）：完整值 + 复制 + 「更换 Key」──
       本轮口径：中转 Key 就写在本机 config.json 那张卡上、卡上显示全文，
       用户拿它直接配 Codex 等 OpenAI 兼容客户端；换票走按钮（服务端按账号自然日限 5 次）。 */
    "这串就是中转 Key：可直接用于 Codex 等 OpenAI 兼容客户端（Base URL 即上面的接口地址）":
      "This is your relay key: usable directly in Codex and other OpenAI-compatible clients (Base URL is the address above)",
    "可直接用于 Codex 等 OpenAI 兼容客户端：Base URL 就是上面那行接口地址":
      "Usable directly in Codex and other OpenAI-compatible clients: the Base URL is the address line above",
    "复制中转 Key 到剪贴板": "Copy relay key to clipboard",
    "中转 Key 已复制到剪贴板": "Relay key copied to clipboard",
    "还没有取到中转 Key": "No relay key yet",
    "还没有取到中转 Key：请先登录 MTNode 账号（登录后会自动拉取）":
      "No relay key yet: sign in to your MTNode account first (it is fetched automatically after sign-in)",
    "更换 Key": "Change key",
    "更换中转 Key": "Change relay key",
    "换一张新的中转 Key（旧 Key 立即失效）":
      "Switch to a new relay key (the old key stops working immediately)",
    "确定更换中转 Key？": "Change the relay key?",
    "换新的之后旧 Key 立即失效：正在用旧 Key 的其它客户端（Codex、桌宠、别的电脑）需要重新复制这一串。":
      "The old key stops working immediately after the switch: other clients still using it (Codex, the desktop pet, another computer) must copy the new key again.",
    "今日还可更换 {n} 次（每天 5 次）": "{n} key changes left today (5 per day)",
    "已更换中转 Key（旧 Key 已失效）":
      "Relay key changed (the old key no longer works)",
    "更换中转 Key 失败，请稍后重试":
      "Failed to change the relay key, please try again later",
    "今日更换次数已用完（5/5）": "Daily key-change limit reached (5/5)",
    "请先登录 MTNode 账号": "Please sign in to your MTNode account first",
    "服务端没有下发新的中转 Key，请稍后重试":
      "The server did not return a new relay key, please try again later",
    /* "中转服务凭据即将到期：重新登录一次即可领取新的凭据" 已撤：
       到期前的换新由客户端自己完成（renderer/app-relay.js 的 syncIfStale → relay:me），
       不再拿这句话让用户白重登。 */

    /* 「去登录」的英文键在上面已有一条（同键重复登记会被后写的悄悄覆盖）。
       「重新登录」这条**保留**：登录窗等别处仍在用 —— 本轮删的只是
       「本机凭据读不出来 / 请重新登录一次」那一族凭据提示。 */
    "重新登录": "Sign in again",
    /* "；凭据即将到期，重新登录一次即可换新" 与 "；有效期至 " 两条随卡的凭据说明行一起撤掉。 */

    /* ── 剪贴板图像 → 画布（画布 Ctrl+V 询问窗：renderer/app.js 的 clipImageAskDialog；
       设置 · 画布粘贴 小节的开关与这一批同源）── */
    "剪贴板图像": "Clipboard image",
    "剪贴板里检测到 1 张截图（位图）": "Found 1 screenshot (bitmap) on the clipboard",
    "剪贴板里检测到 1 个图片文件：{name}": "Found 1 image file on the clipboard: {name}",
    "剪贴板里检测到 {n} 个图片文件（首个：{name}）":
      "Found {n} image files on the clipboard (first: {name})",
    "图片文件": "image file",
    "共 {n} 张": "{n} in total",
    "载入「{t}」": "Load into “{t}”",
    "粘贴刚才复制的节点": "Paste the nodes copied a moment ago",
    "用这张图创建图像节点": "Create an image node from this image",
    "用这 {n} 张图创建节点": "Create nodes from these {n} images",
    "仍然创建": "Create anyway",
    "这一批图像约 {size}，超过 32MB 提醒线：原样保存会让画布资产明显变大。":
      "These images total about {size}, past the 32MB heads-up line: saving them as-is makes the canvas assets noticeably larger.",
    "确认后会原样复制进当前画布资产，并创建「图像输入」节点；点取消什么都不做。":
      "On confirm they are copied into this canvas' assets as-is and an Image Input node is created; Cancel does nothing at all.",
    "以后不再询问（可在 设置 · 画布粘贴 里改回来）":
      "Don't ask again (turn it back on under Settings · Canvas paste)",
    "已记住：以后画布粘贴图像不再询问（设置 · 画布粘贴 里可改回来）":
      "Remembered: pasting images on the canvas will no longer ask (turn it back on under Settings · Canvas paste)",
    "已用剪贴板图像创建 {n} 个图像节点":
      "Created {n} image node(s) from the clipboard image",
    "剪贴板图像写入失败": "Failed to save the clipboard image",
    "{n} 张写入失败": "{n} image(s) failed to save",
    "画布粘贴": "Canvas paste",
    "粘贴剪贴板图像时先询问（取消勾选 = 以后不再询问）":
      "Ask before pasting a clipboard image (uncheck = don't ask again)",

    /* ── 设置 · 画布预览（预览画质三档：低 192 / 中 320 / 高 640，默认中）──
       取值真源 = renderer/app-canvas.js 的 previewEdge()，界面在 app-settings.js。 */
    "画布预览": "Canvas preview",
    "预览画质": "Preview quality",
    "低（192）": "Low (192)",
    "中（320）": "Medium (320)",
    "高（640）": "High (640)",
    "画布预览说明": "About canvas preview",
    "画布上图像 / 视频预览的清晰度，与显存占用直接相关：档位越低，预览图长边越小，显存占用越少。":
      "How sharp image / video previews on the canvas are. Lower quality means a smaller preview edge and less VRAM used.",
    "预览图长边像素：低 192 / 中 320 / 高 640（默认中）。画布节点、素材库与应用网格的预览都按这一档取图。":
      "Preview edge in pixels: low 192 / medium 320 / high 640 (default medium). Canvas nodes, asset library and app grid previews all use this setting.",

    /* ── 设置 · 窗口（关闭主窗口的行为；真源 = config.json 的 window.closeAction，
       主进程在 main.js 的 close 拦截里读它，第一次点 ✕ 问一次后记住）── */
    "窗口": "Window",
    "关闭主窗口时": "When closing the main window",
    "每次询问": "Ask every time",
    "最小化到任务栏": "Minimize to taskbar",
    "直接退出程序": "Quit the app",
    "关闭窗口行为说明": "About window close behavior",
    "点主窗口右上角 ✕ 时的行为。第一次会问一次并记住你的选择，之后直接按它执行；这里随时可以改。":
      "What happens when you click ✕ on the main window. The first time it asks once and remembers your choice, then follows it; you can change it here anytime.",
    "最小化到任务栏：程序留在后台，正在跑的任务不受影响（托盘图标点回来）。直接退出程序：结束所有运行。":
      "Minimize to taskbar: the app stays in the background and running tasks keep going (click the tray icon to come back). Quit: ends every run.",


    /* ── 「扩展能力管理 → 用户自建插件」面板（renderer/app-plugins.js：user-plugins 清单
       导入 / 重扫 / 试运行 / 诊断 / 修复那一套）──
       英文界面下这块曾整片回退中文：新增面板文案只写进 renderer，漏了这张表。补齐时
       按 app-plugins.js 里的原字面量逐字做键（含前后空格 —— 有几条是拼接用的片段）。 */
    "插件目录": "Plugin directory",
    "版本区间": "Version range",
    "带来什么": "What it brings",
    "本插件需要更新的 MTNode（": "This plugin needs a newer MTNode (",
    " 起）—— 请升级应用后重试": " or newer) — update the app and try again",
    "本插件只支持到 MTNode ": "This plugin only supports MTNode up to ",
    "（当前 ": " (current ",
    "）—— 请联系插件作者更新清单": ") — ask the plugin author to update the manifest",
    "后端（插件不托管 · 需自行启动）：": "Backend (not hosted by the plugin · start it yourself): ",
    "试运行": "Dry run",
    "按清单声明的默认参数真跑一次（本机 HTTP 类会打你本机的接口）":
      "Runs once for real with the defaults declared in the manifest (an HTTP plugin calls an endpoint on this machine)",
    "插件节点模块未加载": "Plugin node module is not loaded",
    "试运行成功：": "Dry run succeeded: ",
    "试运行失败：": "Dry run failed: ",
    "启用（重扫）": "Enable (rescan)",
    "已启用（重启应用后节点生效）": "Enabled (nodes take effect after restarting the app)",
    "重扫目录": "Rescan directory",
    "已重扫插件目录": "Plugin directory rescanned",
    "修复": "Repair",
    "修复完成：": "Repair finished: ",
    "修复未通过：": "Repair did not pass: ",
    "修复完成": "Repair finished",
    "修复未通过": "Repair did not pass",
    "重启应用以生效": "Restart the app to take effect",
    "插件在应用启动时加载：现在重启 MTNode？":
      "Plugins load when the app starts: restart MTNode now?",
    "打开插件目录": "Open plugin directory",
    "诊断导出": "Export diagnostics",
    "诊断包已导出：": "Diagnostics bundle exported: ",
    "交给 Agent 诊断": "Hand to an Agent to diagnose",
    "修复会话不可用": "Repair session is unavailable",
    "（版本区间不匹配）": " (version range mismatch)",
    /* 以下七条是「提示冗余清理」那一轮压缩后的字面量（逐字重抄表单的字段速查 → 只列面板
       没交代的几条；标题「清单格式说明（字段速查）」→「清单要点」），键与 app-plugins.js 逐字对齐 */
    "清单要点": "List essentials",
    "目录：<数据目录>/user-plugins/<插件id>/mtnode-plugin.json（另有 _example 模板可照抄）":
      "Path: <data dir>/user-plugins/<plugin id>/mtnode-plugin.json (an _example template sits there to copy)",
    "顶层键：id / title / version 见上方详情；另有 nodes[]（画布节点）、mcp[]（写进 cordis-user.yml）、skills[]（skills/<name>/SKILL.md 或内联 body）。":
      "Top-level keys: id / title / version are shown in the detail panel above; there are also nodes[] (canvas nodes), mcp[] (written into cordis-user.yml) and skills[] (skills/<name>/SKILL.md or an inline body).",
    "backend：{hint, healthUrl, startCommand} —— 后端由你自己启动，应用不托管":
      "backend: {hint, healthUrl, startCommand} — you start the backend yourself; the app does not host it",
    "模板占位符：{input:端口id} / {inputJson:端口id} / {text} / {param:参数id} / {node:title} / {plugin:id}":
      "Template placeholders: {input:portId} / {inputJson:portId} / {text} / {param:paramId} / {node:title} / {plugin:id}",
    "安全：插件目录里不允许任何会被执行的 JS —— 清单只是一份声明。":
      "Safety: no JS that would be executed is allowed in a plugin directory — the manifest is only a declaration.",
    "同名插件已存在，覆盖安装？": "A plugin with this name already exists. Overwrite it?",
    "导入插件": "Import plugin",
    "已导入插件：": "Plugin imported: ",
    "（重启应用后节点生效）": " (nodes take effect after restarting the app)",
    /* 这三条的键在提示清理那一轮改了字面量（去掉键位教导与冗词），译文沿用原口径 */
    "选择插件目录或 .zip 包导入（导入后自动重扫）":
      "Pick a plugin folder or .zip to import (it is rescanned automatically afterwards)",
    "在文件管理器里打开该目录": "Open that directory in the file manager",
    "自建插件":
      "Own plugins (a folder + mtnode-plugin.json and it just works · survives upgrades · can declare canvas nodes / MCP / skills)",
    "目录：": "Path: ",
    "详情 / 修复 / 节点": "Details / Repair / Nodes",
    "还没有自建插件。点下方「打开插件目录」，把插件文件夹（含 mtnode-plugin.json）放进去，再点「导入插件」或重启应用即可 —— 也可以照抄目录里的 _example 模板。":
      "No own plugins yet. Click “Open plugin directory” below, put your plugin folder (with mtnode-plugin.json) inside, then click “Import plugin” or restart the app — you can also copy the _example template in that directory.",
    /* 插件根目录（本轮需求）：插件对话框顶部一行 + 各插件的默认安装目录口径。
       键与 renderer/app-plugins.js 逐字对齐（含全角「」与半角空格）。 */
    "插件根目录": "Plugin root directory",
    "换目录…": "Change…",
    "选择目录…": "Choose…",
    "打开插件根目录失败：": "Failed to open the plugin root directory: ",
    "在文件管理器里打开插件根目录": "Open the plugin root directory in the file manager",
    "第一次使用先设置「插件根目录」：需要目录的插件会默认装到它下面的子目录（如 根目录\\music）。":
      "Set the “plugin root directory” first: plugins that need a directory install into a subdirectory under it (e.g. root\\music).",
    "已按现有插件目录推断：": "Inferred from your existing plugin directories: ",
    "插件默认装到该根目录下的子目录；单个插件仍可在它的安装窗里换成别的目录。":
      "Plugins install into a subdirectory of this root by default; a single plugin can still be pointed elsewhere in its install window.",
    "当前版本不支持设置插件根目录": "This version does not support setting a plugin root directory",
    "设置插件根目录失败：": "Failed to set the plugin root directory: ",
    "插件根目录已设为：": "Plugin root directory set to: ",
    "还没有设置插件根目录：先在插件界面顶部选一个根目录，":
      "No plugin root directory yet: pick one at the top of the plugins dialog first — ",
    "就会默认装到它下面的「": " will then install into its “",
    "」子目录。": "” subdirectory by default.",
    "取不到这个插件的安装目录，请重开插件界面后再试。":
      "Cannot resolve this plugin's install directory — reopen the plugins dialog and try again.",
    /* 安装目录一行（详情浮层里的目录 / 打开目录 / 恢复默认）已按需求整块摘除：
       目录只在安装窗里显示与修改，插件界面不再写路径，故这几个词条一并删掉。 */
    "默认子目录名：": " default subdirectory: ",
    /* 桌宠卡片上这两条中文在英文界面里原先没对译（英文档回落到中文）—— 顺手补上 */
    "桌宠": "Desktop pet",
    "启动桌宠失败：": "Failed to start the desktop pet: ",
    /* 插件显存门槛（本轮需求）：显存不够的本地后端插件直接隐藏。
       键与 renderer/app-plugins.js 逐字对齐（含全角括号与 ≥）；取值用 I18n.t(key, {…}) 的
       {name} 占位（见 i18n.js 的 t()），免得为「本机 8G」这种夹在句子中间的值再造半截词条。 */
    "显示不支持的插件": "Show unsupported plugins",
    "显存不足的本地后端插件默认隐藏（避免装完跑不起来）":
      "Local backend plugins that need more VRAM are hidden by default (so you don't install one that cannot run)",
    "本机显存 ≈": "this machine ≈",
    "本机显存可能不足（本机 {reading} · 需要 ≥{need}G）":
      "VRAM may be insufficient on this machine (this machine {reading} · needs ≥{need}G)",
    "本机显存不足，无法安装": "Not enough VRAM on this machine — cannot install",
    "本机显存不足": "Not enough VRAM on this machine",
    "本机显存不足，未显示该插件（本机 {reading} · 需要 ≥{need}G）":
      "Hidden: not enough VRAM on this machine (machine {reading} · needs ≥{need}G)",

    /* ── 节点设置：字段说明收进「?」（本轮）；参数严格校验 / 参数说明 ── */
    "参数严格校验": "Strict parameter validation",
    "勾选后：参数 JSON 里出现未知键 / 类型不符时整个节点不运行并报错，而不是逐键回退":
      "When checked, an unknown key or a type mismatch in the parameter JSON rejects the whole payload and the node does not run (instead of falling back key by key).",
    "未接线：运行时按本窗的值": "Not wired: a run uses the values in this dialog",
    "参数端子已接线": "Parameter port is wired",
    "canvas_edit 不再接受 params：节点参数只能通过「参数」端子传入 —— 建一颗 input_text 写参数 JSON，再 connect 到该节点的 toIndex 9001。本次编辑已整笔拒绝，冲突项：":
      "canvas_edit no longer accepts params: node parameters can only come in through the parameter port — create an input_text holding the parameter JSON and connect it to that node's toIndex 9001. This edit was rejected as a whole; conflicting entries: ",
    "已清理节点上由 Agent 直接写入的参数（现在只认「参数」端子），这些节点回到 ⚙ 里的值：":
      "Cleaned up parameters an agent had written straight onto nodes (only the parameter port counts now); these nodes are back on the values in their ⚙ settings: ",
    "PDF 生成": "PDF generation",
    "这颗节点还没有随包带来的中间产物。":
      "This node has no bundled intermediate artifacts yet.",
    "保存到工作流库时会按「中间产物规则」从它的工作目录收集（remotion 的合成代码直接从节点字段带走）。\n\n描述指纹一致时运行直接复用这份产物、不再调用模型；描述改过则自动带着它重生成，新文件写进当前画布的产物目录。":
      "Saving to the workflow library collects them from the node's working directory by the intermediate-artifact rules (remotion's composition code is taken straight from the node field).\n\nWhen the description fingerprint matches, a run reuses the artifact without calling the model; when the description changed it regenerates along with the node, and the new file goes into the current canvas's artifact folder.",
    "运行时在提示词末尾自动补一句官方口径的续写声明（Continue seamlessly from <Video N> …），告诉模型这一路参考视频就是上一段的续写起点。自己已经写过类似要求时可以关掉。\n\nR2V（多参考）：衔接会占用一路参考视频（上限 3 路，连满时顶掉最后一路 V3），提示词按 <Video N> 引用这一路。":
      "Appends an official continuation sentence (Continue seamlessly from <Video N> …) to the end of the prompt at runtime, telling the model this reference video is where the previous segment continues. Turn it off if you already wrote something similar.\n\nR2V (multi-reference): continuation takes one reference-video slot (max 3; when full it evicts the last V3 slot) and the prompt refers to it as <Video N>.",
    "流式超分的分块大小（像素）；显存只跟它有关，512 适合 16G 机器，0 = 后端默认 512。\n\n逐帧分块流式超分：常驻内存只与一个分块有关，与视频时长无关，16G 机器也能跑 15 秒级视频；4K（长边 3840）输出不再受内存限制。":
      "Block size for streaming upscale (pixels); VRAM depends only on it — 512 suits a 16G machine, 0 = backend default 512.\n\nFrame-by-frame block streaming upscale: resident memory depends on one block only, not on video length, so a 16G machine can handle 15-second videos; 4K (long edge 3840) output is no longer memory-bound.",
    "低精度 fp16 省显存，16G 机器也能跑 15 秒片；关闭后按更高精度跑，更快但更吃显存。\n\n逐帧流式补帧：常驻内存只与相邻两帧有关，与视频时长无关，16G 机器也能跑 15 秒级视频；4x 倍率同样不再受内存限制，只是耗时更长。":
      "Low-precision fp16 saves VRAM: a 16G machine can still do 15-second clips; off runs at higher precision — faster but hungrier.\n\nFrame-by-frame streaming interpolation: resident memory depends only on two adjacent frames, not on video length, so a 16G machine can handle 15-second videos; 4x is likewise no longer memory-bound, just slower.",

    /* ── InfiniteTalk 数字人（infinitetalk_gen · 插件 infinitetalk-local）──
       产物与 H3 同为 mp4，但入口是「一张人物图（或一段源视频）+ 一段语音」；
       文案与 guides/nodes/infinitetalk_gen.md 一致。 */
    "InfiniteTalk 数字人": "InfiniteTalk Avatar",
    "InfiniteTalk 数字人节点": "InfiniteTalk Avatar Node",
    "InfiniteTalk 数字人（本地数字人视频 · 人物图或源视频 + 语音 → 口型同步 mp4 · 长音频自动分块续写）":
      "InfiniteTalk Avatar (local talking-avatar video · portrait or source video + voice → lip-synced mp4 · long audio chunked automatically)",
    "InfiniteTalk 数字人（人物图或源视频 + 语音 → 口型同步视频）":
      "InfiniteTalk Avatar (portrait or source video + voice → lip-synced video)",
    "数字人": "Avatar",
    "InfiniteTalk · 执行时自动启停独立 ComfyUI 后端":
      "InfiniteTalk · starts and stops its own ComfyUI backend on demand",
    "调用 InfiniteTalk 数字人后端生成": "Generate with the local InfiniteTalk avatar backend",
    "打开 InfiniteTalk 数字人控制台": "Open the InfiniteTalk avatar console",
    "输出端子（生成的数字人视频 mp4 · 可直接连保存 / 预览）":
      "Output port (the generated avatar mp4 · wire it straight into save / preview)",
    "人物图（I2V 参考形象 · 可接图像节点）":
      "Portrait (I2V reference face · wire an image node here)",
    "源视频（接了就走 V2V：构图跟源视频，按所选画幅缩放）":
      "Source video (wired = V2V: composition follows the source video, scaled to the selected bucket)",
    "人物图": "Portrait",
    "源视频": "Source video",
    "语音（要驱动的说话内容 · 任意音频，自动转 16k 单声道）":
      "Voice (what the avatar should say · any audio, converted to 16k mono)",
    "人物图（端口 0）或源视频（端口 2）+ 语音（端口 1）→ 口型同步 mp4；长音频由宿主自动分块续写":
      "Portrait (port 0) or source video (port 2) + voice (port 1) → lip-synced mp4; long audio is chunked and continued by the host",
    "InfiniteTalk 数字人插件未就绪": "InfiniteTalk avatar plugin is not ready",
    "请连接人物图（端口 0）或源视频（端口 2）":
      "Wire a portrait into port 0 or a source video into port 2",
    "请连接语音（端口 1）": "Wire a voice track into port 1",
    "完成 · ": "Done · ",
    "数字人视频已生成：": "Avatar video generated: ",
    "画幅 / 步数 / 种子 / 提示词 / 输出路径": "Bucket / steps / seed / prompt / output path",
    "画幅": "Bucket",
    "480p（[26:15] 832×480 · 默认）": "480p ([26:15] 832×480 · default)",
    "720p（[5:3] 1280×768 · 更慢 / 更吃显存）":
      "720p ([5:3] 1280×768 · slower / more VRAM)",
    "端口 2 接了源视频 = V2V（构图跟源视频走，按所选画幅缩放）；端口 2 空 = I2V（人物图按中心裁切适配）。":
      "A source video on port 2 means V2V (composition follows the source, scaled to the bucket); an empty port 2 means I2V (the portrait is center-cropped to fit).",
    "默认 4 步（lightx2v 蒸馏档）；调到 8 以上会明显变慢，收益有限":
      "Default 4 steps (lightx2v distilled tier); 8+ is noticeably slower with little gain",
    "每块生成时种子依次 +1": "The seed is bumped by +1 for each chunk",
    "一个人对着镜头自然地说话": "A person speaking naturally to the camera",
    "提示词（端口 3 为空时才用）": "Prompt (used only when port 3 is empty)",
    "负面提示词": "Negative prompt",
    "空 = 用宿主默认（模糊 / 变形 / 多手多指…）":
      "Empty = host default (blurry / distorted / extra hands…)",
    "端口 2 接源视频 = V2V": "Source video on port 2 = V2V",

    /* ── SoulX-FlashHead Lite 实时数字人（soulxflashhead_gen · 插件 soulxflashhead-local）──
       产物同为 mp4，但口径是「实时」：512×512@25fps、整段音频一次流式跑完；
       文案与 guides/nodes/soulxflashhead_gen.md 一致。 */
    "SoulX 实时数字人": "SoulX Real-time Avatar",
    "SoulX 实时数字人节点": "SoulX Real-time Avatar Node",
    "SoulX 实时数字人（本地实时数字人 · SoulX-FlashHead Lite 1.3B · 人物图 + 语音 → 512×512 @25fps 口型同步 mp4 · 整段流式续写 · 40 系卡可实时）":
      "SoulX Real-time Avatar (local real-time avatar · SoulX-FlashHead Lite 1.3B · portrait + voice → 512×512 @25fps lip-synced mp4 · one-pass streaming · real-time on 40-series)",
    "SoulX 实时数字人（人物图 + 语音 → 512×512 @25fps 口型同步视频）":
      "SoulX Real-time Avatar (portrait + voice → 512×512 @25fps lip-synced video)",
    "实时数字人": "Real-time avatar",
    "SoulX-FlashHead Lite · 512×512@25fps 流式 · 执行时自动启停独立后端":
      "SoulX-FlashHead Lite · 512×512@25fps streaming · starts and stops its own backend on demand",
    "调用 SoulX-FlashHead Lite 后端生成（实时数字人）":
      "Generate with the local SoulX-FlashHead Lite backend (real-time avatar)",
    "打开 SoulX 实时数字人控制台": "Open the SoulX real-time avatar console",
    "人物图（要开口的形象 · 可接图像节点）": "Portrait (the face that speaks · wire an image node here)",
    "输出端子（生成的数字人视频 mp4 · 512×512@25fps · 可直接连保存 / 预览）":
      "Output port (the generated avatar mp4 · 512×512@25fps · wire it straight into save / preview)",
    "人物图（端口 0）+ 语音（端口 1）→ 512×512@25fps 口型同步 mp4；整段音频一次流式跑完":
      "Portrait (port 0) + voice (port 1) → 512×512@25fps lip-synced mp4; the whole track runs through in one streaming pass",
    "SoulX 实时数字人插件未就绪": "SoulX real-time avatar plugin is not ready",
    "512×512 · 25fps · 整段流式": "512×512 · 25fps · one-pass streaming",
    "整段流式": "one-pass streaming",
    "步数 / 种子 / 输出路径": "Steps / seed / output path",
    "输出固定 512×512 @25fps（官方 Model_Lite 实时口径）；长音频整段一次流式跑完，宿主不再切块。":
      "Output is fixed at 512×512 @25fps (the official Model_Lite real-time setting); a long track runs through in one streaming pass — the host does not chunk it.",
    "默认 4 步（官方 lite 蒸馏档）；调高会掉出实时区":
      "Default 4 steps (the official lite distilled tier); higher values drop out of real-time",

    /* ── 已下线插件节点（longcat_avatar_gen）──
       插件不再提供，但用户画布上可能还留着旧节点：只读占位 + 删除，不提供迁移。 */
    "插件已移除": "Plugin removed",
    "「LongCat 数字人」插件已下线，这个节点不能再运行。它不会影响画布其它节点，直接删掉即可；已生成的视频仍在原处。":
      "The LongCat avatar plugin has been retired, so this node can no longer run. It does not affect the rest of the canvas — just delete it; videos you already produced stay where they are.",
    "删除这个节点": "Delete this node",
    /* ── 项目 manifest：生成节点的「资产锚定」块（app-canvas.js nsAssetGateFields
       + app-manifest.js 的 requireAsset 闸门文案）── */
    "资产锚定": "Asset anchoring",
    "必须引用资产（requireAsset）": "Require asset (requireAsset)",
    "资产引用（assetRefs · id@rev，逗号分隔）":
      "Asset references (assetRefs · id@rev, comma separated)",
    "资产引用校验未通过": "Asset reference check failed",
    "开启后本节点必须先声明资产引用（形如 char_lin@3），运行前对照工程根 manifest.json 校验：引用不存在 / rev 过期 / 一条都没有（纯文本直出）都会拒跑并点名缺哪一项。工程里还没有 manifest.json 时先让 Agent 调 mtnode_manifest 的 init。":
      "When on, this node must declare asset references (e.g. char_lin@3). Before running, they are checked against <project>/manifest.json: a missing asset, an outdated rev, or no reference at all (plain text-only output) makes the run refuse and names what is missing. If the project has no manifest.json yet, have the agent call mtnode_manifest with action init first.",
    /* ── DeepSeek 官方 API Key 首次使用引导（renderer/app-deepseek-onboard.js
       + 设置里官方供应商那枚「不可删除」角标）── */
    "官方 · 不可删除": "Official · cannot delete",
    "官方 DeepSeek 供应商不允许删除；模型可以手动增删与排序（以后官方上新模型直接在「添加模型」里加）":
      "The official DeepSeek provider cannot be deleted; models can still be added, removed and reordered (add new official models under Add model)",
    "DeepSeek 官方 API Key": "DeepSeek official API key",
    "首次使用引导": "first-run guide",
    "填入 DeepSeek 官方 API Key 就能使用模型能力（只需要填一次）。":
      "Paste your DeepSeek official API key to unlock model capabilities — you only do this once.",
    "如何获取 DeepSeek API Key": "How to get a DeepSeek API key",
    "图文 5 步": "5 illustrated steps",
    "返回填 Key": "Back to the key",
    "使用模型能力前，需要先配置 DeepSeek 官方 API Key。按下面这张海报 5 步就能拿到：":
      "Before any model capability works you need a DeepSeek official API key. The poster below shows the five steps:",
    "海报：如何获取 DeepSeek API Key（注册 / 充值 / 创建 Key / 填进 MTNode）":
      "Poster: how to get a DeepSeek API key (sign up / top up / create the key / paste it into MTNode)",
    "打开 DeepSeek 开放平台（注册 / 充值）↗": "Open the DeepSeek platform (sign up / top up) ↗",
    "API Keys 页面 ↗": "API keys page ↗",
    "API Key（粘贴后自动验证，也可点按钮重试）": "API key (verified automatically once pasted; the button retries)",
    "验证并保存": "Verify & save",
    "只在验证通过后写入「设置 · 模型服务」里的 DeepSeek 供应商；验证请求只读取模型列表，不消耗 Token。":
      "The key is written to the DeepSeek provider in Settings · Model services only after it verifies. Verification only reads the model list and costs no tokens.",
    "稍后配置": "Set it up later",
    "请先粘贴 API Key": "Paste the API key first",
    "当前版本不支持在线验证，请到「设置 · 模型服务」手动填写":
      "This build cannot verify keys online — fill it in manually under Settings · Model services",
    "正在向 DeepSeek 官方校验这个 Key（不消耗 Token）…":
      "Checking this key with DeepSeek official (no tokens used)…",
    "验证失败，Key 未保存": "Verification failed — the key was not saved",
    "验证通过，但配置里找不到 DeepSeek 供应商":
      "Verified, but the DeepSeek provider is missing from the config",
    "验证通过，已写入 DeepSeek 供应商": "Verified — saved to the DeepSeek provider",
    "DeepSeek API Key 已验证并保存": "DeepSeek API key verified and saved",
    "图文指引：注册 / 充值 / 拿 API Key": "Illustrated guide: sign up / top up / get an API key",
    "打开图文海报引导窗（含 Key 输入与验证）":
      "Open the illustrated guide window (with API key input and verification)",
    "还没有配置 DeepSeek 官方 API Key：请在引导窗里填入并验证后再运行":
      "No DeepSeek official API key yet: fill it in and verify it in the guide window, then run again",
    /* ── 文本节点「粘贴截图 → 图像路径 / 识图 二选一」（renderer/app-paste-shot.js）── */
    "粘贴截图": "Paste screenshot",
    "这张截图要怎么放进正文？": "How should this screenshot go into the text?",
    "图像路径": "Image path",
    "识图提示词（可选 · 只对「识图」生效）":
      "Vision prompt (optional · only applies to “Read image”)",
    "要从图里取什么，例如：只取报错那几行 / 把这个表格转成表格 / 列出界面上所有按钮":
      "What to take from the image, e.g. only the error lines / turn this table into a table / list every button in the UI",
    "留空 = 有字逐字转写、没字描述画面。":
      "Leave it empty to transcribe the text, or describe the picture when there is none.",
    "识图（{model}）": "Read image ({model})",
    "识图中…": "Reading the image…",
    "粘贴截图需要先设置画布工作目录：请在弹出的窗口里选一个文件夹":
      "Pasting a screenshot needs a canvas workspace folder first — pick one in the window that just opened",
    "图片落盘不可用，无法识图": "Saving images is unavailable, so the image cannot be read",
    "图片落盘失败，无法识图": "The image could not be saved, so it cannot be read",
    "默认模型「{model}」没有可用的服务商配置：请到 设置 · 默认模型 里重选。":
      "The default model “{model}” has no usable provider config: pick one again under Settings · Default model.",
    "识图入口不可用": "Vision entry is unavailable",
    "默认模型不可用": "Default model unavailable",
    "模型没有返回任何内容": "The model returned nothing",
  });

  /* ── 状态栏「重新编译并重启」（renderer/app-self-rebuild.js + main.js 的 app:selfRebuild，
        脚本 scripts/agent-rebuild.cmd；口径见两边文件头）── */
  Object.assign(EN, {
    "重新编译并重启": "Recompile and restart",
    "重新编译并重启（仅本机开发账号）":
      "Recompile and restart (this dev account only)",
    "重新编译失败": "Recompile failed",
    "重新编译入口不可用": "Recompile entry is unavailable",
    "应用会立即关闭，编译在这只独立控制台窗里继续跑（约几分钟），完成后自动重启。编译失败时窗口会停住并保留日志。":
      "The app closes right away; the build keeps running in its own console window (a few minutes) and the app restarts when it finishes. If the build fails the window stays open with the log.",
    "已开始编译：应用即将关闭，跑完会自动重启。":
      "Build started: the app is closing now and will restart when the build finishes.",
    "日志目录：": "Log folder: ",
    "拉起编译窗超时：系统没有响应 start 命令":
      "Timed out starting the build window: the system did not accept the start command",
    "编译窗没有起来（10 秒内没收到脚本启动信号），已取消退出":
      "The build window did not start (no handshake within 10s), so the app did not quit",
    "开发态不提供重新编译（会连当前调试进程一起杀掉）":
      "Recompile is unavailable in dev mode (it would kill the debug process too)",
    "找不到 scripts\\agent-rebuild.cmd（源码目录不在预期位置）":
      "Cannot find scripts\\agent-rebuild.cmd (the source folder is not where expected)",
  });

  /* ── 研究视图 · 规则表「＋ 变体」面板（renderer/app-research.js 的 rsAddPanel）──
     「添加」只写规则表、不立即生成；旧词条（如「确认并生成」）即便不再使用也一律不删。 */
  Object.assign(EN, {
    "添加": "Add",
    "往这一页的规则表里加一条变体（种类 + 语言）：只写入规则表，不立即生成":
      "Add one more variant to this page's rule table (kind + language): it only writes the rule table, nothing is generated yet",
    "已加入规则表：": "Added to the rule table: ",
    "这一页的规则表里已有 ": "This page's rule table already has ",
    "（未生成 · 点那颗 chip 就地生成）":
      " (not generated yet — click the chip to generate it right here)",
  });

  /* ── 研究视图 · 缺失条目候选面板里的「自定义…」方向（renderer/app-research.js 的
     rsMissingOpen / paintCustom）：提交后仍先走那一行「会消耗 Token」的确认再调模型。 */
  Object.assign(EN, {
    "自定义…": "Custom…",
    "自己写一个方向（提交后同样先确认是否调用模型）":
      "Write your own angle (you still confirm before the model is called)",
    "写下你想补的角度（例如：它在证明里起什么作用）":
      "Write the angle you want (e.g. what role it plays in the proof)",
    "再看别的方向": "Other angles",
  });

  /* ── 研究视图 · 正文字号菜单（renderer/app-research.js 的 rsViewBar / rsFsMenu）──
     按钮与菜单标题共用「正文字号」（已有词条）；档位按钮是纯数字 + px，不进词表。
     旧的 A- / A+（「减小正文字号」「增大正文字号」）已随步进按钮移除，不另补。 */
  Object.assign(EN, {
    "正文字号（11–24）": "Body font size (11–24)",
  });

  /* ── 研究视图 · 公式浮层（renderer/research-reader.js 的 openEq）──
     头部四件 = 公式号 +「编辑 LaTeX」+「放大」+「关闭」；中部渲染式，下部「扩充方向」
     （与术语浮层同一份，见 app-research.js 的 rsMissSuggest）。
     「放大」「关闭」「保存」「取消」「保存中…」复用已有词条，这里只补新出现的那几句。 */
  Object.assign(EN, {
    "编辑 LaTeX": "Edit LaTeX",
    "编辑这条式子的 LaTeX 源码": "Edit the LaTeX source of this formula",
    "把这条式子放大看（再点一次收回）": "Enlarge this formula (click again to restore)",
    "打开公式浮层（编辑 LaTeX / 放大 / 补充方向）":
      "Open the formula panel (edit LaTeX / enlarge / add an angle)",
    "没保存：写入被拒，公式已回到修改前":
      "Not saved: the write was rejected, so the formula is back to how it was",
    "扩充方向": "Add an angle",
  });

  /* ── 研究视图 · 候选面板的「不经过 Agent」那条路 + 断链提醒（app-research.js 的
     rsMissBlank / rsDeadOpen / rsDeadDelete）──
     空笔记 = 只落一个 frontmatter 骨架就打开，不调模型；断链对话框 = 上游标题 / 别名
     改了或被删了之后，别的笔记里还写着 [[旧名字]] 的那些位置列成清单，保留还是删。 */
  Object.assign(EN, {
    "直接新建空笔记": "Create an empty note",
    "不调用模型：只落一个空骨架（标题 + frontmatter），建好就打开，正文由你自己写":
      "No model call: write just an empty skeleton (title + frontmatter) and open it so you can fill it in",
    "新建空笔记失败：": "Failed to create the empty note: ",
    "已新建空笔记 ": "Created the empty note ",
    "（正文由你自己写）": " (fill in the body yourself)",
    "链接被断开：": "Broken links: ",
    "这些笔记里还写着旧名字，点过去已经找不到那篇笔记了。可以保留（一个字节都不动，之后自己改标题或补回那篇），也可以删掉这些链接（只摘掉 [[ ]] 这一层，显示文字留在原处）。":
      "These notes still use the old name, and clicking through no longer finds that note. Keep them (not a byte changes — rename later or restore that note yourself), or drop the links (only the [[ ]] wrapper goes; the visible text stays where it is).",
    "删除这些链接": "Drop these links",
    "保留": "Keep",
    "断开链接": "Broken link",
    "没有改动：这些链接已经不在了": "Nothing changed: those links are already gone",
    "已摘掉 ": "Dropped broken links in ",
    " 篇里的断链（显示文字留在原处）": " note(s) (the visible text stays)",
  });

  /* ── DeepSeek 对话抽屉（renderer/app-deepseek.js + css/deepseek.css）──
     文案出现在：状态栏入口 #btnDeepSeek 的 tooltip、抽屉标题栏、网页没加载出来时那条兜底
     链接（「关闭」复用上面已有的键，不另加）。 */
  Object.assign(EN, {
    "DeepSeek 对话（F2 · 右侧抽屉）":
      "DeepSeek chat (F2 · right-side drawer)",
    "DeepSeek 对话": "DeepSeek chat",
    "网页没加载出来 —— 在系统浏览器中打开":
      "The page did not load — open it in your system browser",
  });

  /* ── 研究视图 · 依据批注让 AI 处理这一篇（renderer/app-research.js 的
     rsAnnoBarRender / rsAnnoAiRun / rsAnnoAiCard / rsAnnoAiAccept + css/research.css）──
     入口按钮 → 就地确认（会消耗 Token）→ 结果卡（±行 diff）→ 采纳并覆盖 / 放弃。
     「已处理」复用上面已有的词条（"已处理": "Done"）；「继续」「取消」「 字」「 行」「模型」
     也复用已有词条，这里只补这一轮新出现的几句。换成英文时注意：带前导空格的几条是拼接用的
     半句（前面接标题、后面接数字），别把空格吃掉。 */
  Object.assign(EN, {
    "让 AI 依据批注处理": "Let AI apply the annotations",
    "查看处理结果": "View result",
    "这份结果还没写进文件：点开看差异，再决定采纳还是放弃":
      "This result is not in the file yet: open it to see the diff, then accept or discard",
    "正在依据批注重写这一篇（正文照常可编辑）；结果出来后再决定是否覆盖":
      "Rewriting this note from the annotations (the text stays editable); decide about overwriting once the result arrives",
    "把这一篇连同 ": "Send this note plus ",
    " 条未处理批注交给模型重写（点了会先确认：会消耗 Token）":
      " unhandled annotations to the model for a rewrite (you confirm first: it spends tokens)",
    "没有未处理的批注：先在批注栏写几条，或把「已处理」的删掉":
      "No unhandled annotations: write a few in the notes pane, or delete the ones marked done",
    "将让 Agent 依据这 ": "The agent will use these ",
    " 条批注重写整篇，会消耗 Token。确认继续？":
      " annotations to rewrite the whole note. This spends tokens — continue?",
    "AI 处理中…": "AI working…",
    "AI 处理失败：": "AI processing failed: ",
    "AI 处理结果": "AI result",
    "AI 结果与原文一致：没有要覆盖的改动":
      "The AI result matches the original: nothing to overwrite",
    "… 其余 ": "… ",
    "展开这段未改动的上下文": "Expand this unchanged context",
    "采纳并覆盖": "Accept and overwrite",
    "把这份结果写回笔记，并把已处理的批注标记为完成":
      "Write this result back into the note and mark the handled annotations as done",
    "放弃": "Discard",
    "丢掉这份结果，笔记不动": "Discard this result; the note stays untouched",
    "已放弃这次处理结果": "Result discarded",
    "已生成处理结果，请确认差异": "Result ready — review the diff",
    "无未处理批注": "No unhandled annotations",
    "模型未返回处理结果": "The model returned no result",
    "折叠的第 2/3 层是只读投影，先回到全文再让 AI 处理":
      "The 2nd/3rd fold level is a read-only projection: go back to the full text before letting AI process it",
    "该服务商还没有 API Key：到 设置 · 服务商 里填上再试":
      "This provider has no API key yet: add one under Settings · Providers and try again",
    "文本模型通道未就绪（设置 · 默认模型）":
      "The text-model channel is not ready (Settings · Default model)",
    "已覆盖原文件": "Overwrote the original file",
    "已覆盖原文件，": "Overwrote the original file, ",
    " 条批注标记为已处理": " annotation(s) marked as done",
    "版本组里这一版被改过，这次覆盖已取消（diff 结果还留着）":
      "This version in the group was edited, so this overwrite was cancelled (the diff is still here)",
    "这份结果来自另一篇笔记，已丢弃": "That result belonged to another note and was discarded",
    "这条批注已经用在一次采纳里：不再进下一轮的 AI 处理":
      "This annotation was used in an accepted round: it no longer feeds the next AI run",
  });

  /* ── 研究视图 · 演示（PPT）入口接线（renderer/app-research.js 的「演示」一段 +
     renderer/app-research-tree.js 的右键项）──
     两处入口：顶栏那颗「演示」图标（点一下直接开编辑器，不弹菜单）/
     树上右键「生成演示…」。落盘与派单都在宿主，
     编辑器自己的文案暂为中文常量（那一轮不做 i18n）。带前导 / 尾随空格的几条是拼接用的半句。 */
  Object.assign(EN, {
    "演示": "Slides",
    "演示：把核心稿与 3-Pass 变体排成一套可放映的页（编辑 / 放映 / 导出 HTML）":
      "Slides: turn the core note and its 3-Pass variants into a deck you can present (edit / present / export HTML)",
    "演示：还没有核心稿件（先投料或新建一篇原文）":
      "Slides: no core note yet (run the intake sheet or create an original first)",
    "还没有核心稿件：先投料或新建一篇原文，再做演示":
      "No core note yet: run the intake sheet or create an original note before making slides",
    "演示模块没加载（research-slides.js / app-research-slides.js）":
      "The slides modules are not loaded (research-slides.js / app-research-slides.js)",
    "演示还没打开（先把初始化卡确认掉），再点一次这条":
      "The slides editor is not open yet (confirm the setup card first), then pick this again",
    "没有可重写的页": "No page to rewrite",
    " 页": " page(s)",
    " 处": "",
    "演示存档没写进去：": "Could not write the deck store: ",
    "演示已导出：": "Slides exported: ",
    "模型重写演示": "Model rewrite of the deck",
    "重写演示": "Rewrite slides",
    "将派一条 Agent 会话，让模型重写「":
      "An agent session will be started to have the model rewrite “",
    "」这一页（会消耗 Token，可能要等几十秒）。继续吗？":
      "” (this spends tokens and may take a while). Continue?",
    "将派一条 Agent 会话，让模型重写整份演示（会消耗 Token，可能要等几十秒）。继续吗？":
      "An agent session will be started to have the model rewrite the whole deck (this spends tokens and may take a while). Continue?",
    "已派给会话，等它写出 ": "Dispatched to the session; waiting for it to write ",
    "超时：会话没有写出 ": "Timed out: the session did not write ",
    "（去左栏那条「重写演示」会话看它卡在哪）":
      " (check the “Rewrite slides” session in the left sidebar to see where it got stuck)",
    "模型写出的演示文稿不是合法 JSON：": "The model's deck output is not valid JSON: ",
    "模型写出的演示文稿里没有 pages：": "The model's deck output has no pages: ",
    "模型写出的页 id 一个都对不上：演示没有改动":
      "None of the page ids from the model match: the deck was left unchanged",
    "模型重写已合进演示：改了 ": "Model rewrite merged into the deck: ",
    "生成演示…": "Generate slides…",
    "在文件管理器打开": "Open in the file manager",
    "你要把一份研究演示（PPT）的讲稿改写得更适合当面讲：一页只说一件事、每条要点一句话、去掉论文腔与朗读不出来的符号。":
      "You are rewriting the script of a research slide deck so it works when spoken aloud: one point per slide, one sentence per bullet, no academic padding and nothing that cannot be read out.",
    "要写的文件（唯一）": "The file to write (the only one)",
    "演示名": "Deck name",
    "只重写下面列出来的这一页：文件里的 pages 只放这一页，其它页一个都不许出现。":
      "Rewrite only the single page listed below: `pages` in the file holds this page and nothing else.",
    "整份都重写：文件里的 pages 覆盖下面列出的每一页，一页都不许漏、也不许新增。":
      "Rewrite the whole deck: `pages` in the file covers every page listed below — none missing, none added.",
    "页 id 原样照抄，一个字都不许改（改了就对不上页，宿主管不了手改）。":
      "Copy every page id exactly (a changed id no longer matches a page and the host cannot apply the edit).",
    "不许编：不新增数字、结论、引文与文献；只能压缩、重排、换更清楚的说法。原文没说的，一个字都别加。":
      "Do not invent: no new numbers, conclusions, quotations or references. Only compress, reorder and rephrase; if the source does not say it, do not add it.",
    "每条要点 ≤ 60 字、一页最多 5 条；标题 ≤ 24 字；讲者备注 2–3 句，写「这一页要讲什么」。":
      "Each bullet ≤ 60 characters, at most 5 per page; titles ≤ 24 characters; speaker notes are 2–3 sentences about what this page says.",
    '输出格式：UTF-8、合法 JSON、不要 Markdown 围栏 —— {"pages":[{"id":"原样照抄","title":"…","kicker":"…","bullets":["…"],"quote":"…","note":"…"}]}':
      'Output format: UTF-8, valid JSON, no Markdown fence — {"pages":[{"id":"copy exactly","title":"…","kicker":"…","bullets":["…"],"quote":"…","note":"…"}]}',
    "需要改写的页（id / 现在的内容）：": "Pages to rewrite (id / current content):",
    "写完只回一句话：写了哪个文件、改了几页。":
      "When done, answer in one line: which file you wrote and how many pages you changed.",
    "硬性要求：": "Hard requirements:",
    "派给会话": "Dispatch to session",
    "派活失败：": "Dispatch failed: ",
    "会话模块没加载（agent 会话不可用）":
      "The session module is not loaded (agent sessions unavailable)",
    "新建会话失败": "Could not create a session",
    "研究目录还没就绪": "The research folder is not ready yet",
  });

  /* ── PDF 解析 · 图元落盘（renderer/pdf-markdown.js 的 pdfMaterializeFigures）──
     把正文里的 {{FIG:name}} / {{PAGE:n}} 换成真图：写 md 同目录的 assets/<mdStem>/，
     写不动 / 渲染失败时退成注记或删行（「未知错误」「写入失败」「图片数据解码失败」
     等半句与已有词条复用，这里只补这条链路新出现的几句）。 */
  Object.assign(EN, {
    "图元没能落盘：没有可写出的目录（先给画布设一个工作目录，或把 PDF 放到可写的位置）":
      "Figures were not saved: there is no writable folder (set a workspace for the canvas, or put the PDF somewhere writable)",
    "（图 {name} 已抽取但未落盘：{err}）":
      "(figure {name} was extracted but not saved: {err})",
    "没有可写出的目录": "no writable folder",
    "本次不落盘": "this run does not write files",
    "图片数据解码失败": "failed to decode the image data",
    "页面图解码失败": "failed to decode the page image",
    "图已抽取但未落盘：": "Figure extracted but not saved: ",
    "（图 {name} 未随解析结果返回）":
      "(figure {name} did not come back with the parse result)",
    "这些图没有随解析结果返回，占位已去掉：":
      "These figures did not come back with the parse result, so their placeholders were dropped: ",
    "整页图表渲染失败，已删掉这一行占位（第 {n} 页）：":
      "Page-chart rendering failed, so that placeholder line was removed (page {n}): ",
    "图元已落盘：{n} 张 → {dir}": "Figures saved: {n} → {dir}",
    "整页图表已出图：{n} 页 → {dir}": "Page charts rendered: {n} page(s) → {dir}",
    "当前版本没有写文件通道（缺少 file:writeBytes）":
      "This build has no file-write channel (file:writeBytes missing)",
    "同名文件太多，换不到可写的文件名":
      "Too many files with the same name; no writable file name left",
    "当前版本没有页面渲染通道（缺少 pdf:render）":
      "This build has no page-render channel (pdf:render missing)",
    "渲染通道没有返回这一页的图片":
      "The render channel returned no image for this page",
  });

  /* ── 研究演示（slides）新增链路：导出视频 / 初始化卡 / 模型改写 ──
     键 = renderer/app-research.js 里 t("…") 的原样中文（含首尾空格与标点，逐条对齐，
     拼接型的那几句必须把空格一起带上，英文才连得顺）；值 = 英文。 */
  Object.assign(EN, {
    /* 研究目录 / 媒体导入与内联 */
    "还没装载研究目录": "The research folder is not loaded yet",
    "选择图片或视频（会复制进研究目录）":
      "Choose images or videos (they are copied into the research folder)",
    "图片 / 视频": "Images / videos",
    "打开选择框失败：": "Could not open the picker: ",
    "有文件没导入：": "Some files were not imported: ",
    "读不出来": "could not be read",
    "这些媒体没能内联进单文件（超过 24MB 或读不出来）：":
      "These media files were not inlined into the single file (over 24 MB or unreadable): ",
    /* 导出视频（Remotion） */
    "视频工程生成器没加载（research-slides-video.js）":
      "The video project generator is not loaded (research-slides-video.js)",
    "主进程没接视频导出接口（research:slidesVideo）":
      "The main process has no video export channel (research:slidesVideo)",
    "已经有一个视频导出在跑：等它结束，或先在顶栏点「取消」":
      "A video export is already running: wait for it to finish, or hit Cancel in the top bar first",
    "视频工程生成失败：": "Could not generate the video project: ",
    "工程没通过静态检查": "the project failed the static checks",
    "视频工程没通过静态检查：":
      "The video project failed the static checks: ",
    "导出视频失败：": "Video export failed: ",
    "（宿主日志：": " (host log: ",
    "视频已导出：": "Video exported: ",
    " · 封面 ": " · cover ",
    "演讲者视图没开起来：": "Could not open the presenter view: ",
    /* 初始化卡 */
    "演示还没生成": "The deck has not been generated yet",
    "没写进 ": "nothing was written to ",
    "初始化卡没加载（app-research-slides-init.js）":
      "The init card is not loaded (app-research-slides-init.js)",
    /* 模型改写提示词（派给会话的那一段） */
    "这是一次可以反复来的改写：每一轮只做这一轮要改的事，改完就停手等下一轮。":
      "This rewrite can happen many times: each round only does what this round asks for, then stops and waits for the next round.",
    "这份演示是讲给谁听的（用户填的 brief，原样照做，别自己另设一套）：":
      "Who this deck is for (the brief the user filled in — follow it as-is, do not invent your own):",
    "用户没填：按「第一次听这个课题的人也能跟上」的默认口径改，别堆术语与缩写。":
      "The user left it empty: use the default stance of someone hearing this topic for the first time being able to follow along — do not pile up jargon and abbreviations.",
    "受众": "audience",
    "场合": "occasion",
    "重点讲透": "explain thoroughly",
    "别出现": "do not mention",
    "额外指示": "extra instructions",
    "用户这一轮想怎么改（原话，可能为空）：":
      "What the user wants changed this round (verbatim, may be empty):",
    "（空）没有额外要求：按下面的原页把该改的改好。":
      "(empty) no extra request: fix what needs fixing on the pages below.",
    "可以读的参考（只读，一个字都不许改）：":
      "Reference you may read (read-only; do not change a single word):",
    "`notes/*.md`（含 `notes/cites/*.md` 里的引文）：需要核对原文、补上下文、确认一句话原本怎么说时读它。":
      "`notes/*.md` (including the quotes in `notes/cites/*.md`): read it when you need to check the source, add context, or confirm how a sentence was originally worded.",
    "`literature/library.json`（CSL-JSON 文献库）：需要核对引文出处、作者年份、引用键时读它；只引用库里真有的条目。":
      "`literature/library.json` (CSL-JSON library): read it when you need to check where a citation comes from, the author and year, or the cite key; only cite entries that really exist in it.",
    "除了上面那个要写的文件，别的文件一律不写、不改、不新建。":
      "Apart from the one file above that you must write, do not write, change or create any other file.",
    "这一轮按用户那句话改：文件里的 pages 只放这一轮真改过的页（宿主按页 id 合并，没写的页保持原样），别顺手把整份重写一遍。":
      "This round follows that sentence: put only the pages you really changed this round into pages (the host merges by page id, so unlisted pages stay as they are) — do not rewrite the whole deck while you are at it.",
    "这一轮就到这里：把该写的写进上面那个文件，然后停手 —— 不要顺手改别的页、不要改页结构（新增 / 删页 / 换页序 / 显隐都不归你）。":
      "That is all for this round: write what needs writing into that file above, then stop — do not touch other pages and do not change page structure (adding / deleting pages, reordering, hiding are not yours to do).",
    "写完后只回一句话：这一轮改了哪几页、每页改了什么。下一轮我会带新的「想怎么改」再来，改写同一个文件即可。":
      "When done, reply with one sentence only: which pages this round changed and what changed on each. Next round I will come back with a new \"what to change\"; just rewrite the same file.",
    /* 对不上时让它修的提示（只重试一次） */
    "上一轮写出的 ": "The file written last round ",
    " 用不了：": " cannot be used: ",
    "。请按提示词里的格式重写这同一个文件（同一个路径、覆盖写，页 id 原样照抄），写完只回一句话。":
      ". Please rewrite this same file in the format given in the prompt (same path, overwrite, copy the page ids verbatim), then reply with one sentence.",
    "模型写出的结果对不上，已回它一句让它修（只重试这一次）":
      "What the model wrote did not match, so it was asked to fix it (this one retry only)",
    "不是合法 JSON（多余的解释或 Markdown 围栏都不行）":
      "not valid JSON (no extra explanation and no Markdown fences)",
    "JSON 里没有 pages 数组": "the JSON has no pages array",
    "pages 里的页 id 一个都对不上，要原样照抄提示词里列出的那些 id":
      "none of the page ids in pages matched — copy the ids listed in the prompt verbatim",
    /* 等模型写出的超时窗（继续等 / 放弃） */
    "已经等了 ": "Already waited ",
    " 分钟，会话还没写出 ": " minute(s) and the session has not written ",
    "。要继续等吗？（选「放弃」就收工，去左栏那条「重写演示」会话看它卡在哪）":
      ". Keep waiting? (Choosing Give up stops here; open the \"Rewrite deck\" session in the left column to see where it is stuck)",
    "还在等模型": "Still waiting for the model",
    "继续等": "Keep waiting",
    "继续等 ": "Still waiting for ",
    "已放弃：会话没有写出 ": "Gave up: the session did not write ",
    /* 撤销这次模型改写（成功 / 没有快照 / 快照读不出来） */
    "没有可撤销的快照：这一份演示还没有模型改写记录":
      "No snapshot to undo: this deck has no model rewrite on record yet",
    "快照读不出来：": "Could not read the snapshot: ",
    "已撤销这次模型改写：回到 ": "Undid this model rewrite: back to ",
    /* ── 截图标注工具（Ctrl+Alt+A · screenshot-overlay.js / renderer/app-screenshot.js）──
       主进程那半边用 I18n.t(...) 给窗口标题与错误文案，浮层那半边用页面里的 T(...)：
       两边共用这同一份字典，所以一条也不能只写在一边。 */
    "矩形": "Rectangle",
    "重新框选": "Reselect area",
    "完成并复制": "Done & copy",
    "截图标注": "Screenshot & annotate",
    "截图失败": "Screenshot failed",
    "截图已结束": "This screenshot session has ended",
    "截图目录不可用": "The capture folder is unavailable",
    "截图写盘失败：": "Could not write the screenshot: ",
    "截图不可用：主进程没有注入截图函数":
      "Screenshot unavailable: the main process did not inject a capture function",
    "截图浮层不可用：缺少窗口或页面路径":
      "Screenshot overlay unavailable: missing window or page path",
    "截图浮层已经打开了，等它关掉再试一次":
      "The screenshot overlay is already open — try again after it closes",
    "截图快捷键没能注册上": "The screenshot shortcut could not be registered",
    "换个占用更少的键位，或先关掉占用它的软件。":
      "Pick a less contested key combo, or close the app that is using it.",
    "快捷键被其它程序占用了：": "The shortcut is taken by another app: ",
    "这个环境不支持全局快捷键": "This environment does not support global shortcuts",
    "导出的图片是空的": "The exported image is empty",
    "生成图片失败：": "Could not render the image: ",
    "没有可复制的内容": "Nothing to copy",
    "系统剪贴板不可用": "The system clipboard is unavailable",
    "图像尺寸：": "Image size: ",
    "图像尺寸：未知": "Image size: unknown",
    "（下列坐标均为裁剪图内像素，原点在左上角）":
      "(coordinates are pixels inside the cropped image, origin at the top-left)",
    "标注清单（编号与图上圆点一一对应）：": "Annotations (numbers match the dots on the image):",
    "（没有写备注）": "(no note)",
    "这次没有标注，只有截图本身。": "No annotations this time — just the screenshot itself.",
    "冻结画面加载失败：": "Could not load the frozen screen: ",
    "截图工具未接线（缺少 preload 桥）": "Screenshot tool not wired (missing preload bridge)",
    "截图工具未接线，无法保存": "Screenshot tool not wired — cannot save",
    /* 截图询问窗可拖动 / 可让开（mtDlgFloat） */
    "最小化（让开画面）": "Minimize (clear the way)",
    "填了图片路径就点「交回」—— 那张图直接交给 Agent，不再冻结屏幕；要现场框选标注才点「开始截图…」。这只窗能拖着标题行挪开，也能点标题行的「—」让开画面：先去画布上把要看的内容摆好，再点「开始截图…」。":
      "Enter an image path and click “Hand it back” — that image goes straight to the agent without freezing the screen; only “Start screenshot…” freezes it for framing and annotating. This window can be dragged by its title bar, or minimised with the “—” button: arrange the canvas first, then click “Start screenshot…”.",
    "写一句要怎么改（回车收笔 · Shift+回车换行）":
      "Say what should change (Enter commits · Shift+Enter for a new line)",
    "已保存，但剪贴板不可用": "Saved, but the clipboard is unavailable",
    "已复制到剪贴板，并把结果交回 Agent": "Copied to the clipboard and handed back to the agent",
    "已复制到剪贴板：粘到 Agent 输入框即可":
      "Copied to the clipboard — paste it into the agent input",
    "拖拽框选要交给 AI 的区域（或悬停高亮窗口、单击选中），松手就能直接标注":
      "Drag to select the area for the AI (or hover a window to highlight it, click to take it) — let go and you are already annotating",
    "方向键微调 · Ctrl+方向键改尺寸 · Enter 完成 · Esc 取消":
      "Arrows nudge · Ctrl+arrows resize · Enter finishes · Esc cancels",
    /* 浮层按钮的悬停提示（screenshot.html 的 data-i18n-title · 带快捷键后缀） */
    "矩形 (1)": "Rectangle (1)",
    "撤销 (Ctrl+Z)": "Undo (Ctrl+Z)",
    "重做 (Ctrl+Y)": "Redo (Ctrl+Y)",
    "重新框选 (R)": "Reselect area (R)",
    "另存为文件 (Ctrl+S)": "Save as file (Ctrl+S)",
    "保存截图": "Save screenshot",
    "PNG 图片": "PNG image",
    "这个环境不支持另存为": "Saving as a file is not supported in this environment",
    "没有可打开的文件": "There is no file to open",
    "这个环境不支持打开文件夹": "Opening a folder is not supported in this environment",
    "已保存到 ": "Saved to ",
    "保存并在剪贴板里写好 Markdown (Enter)":
      "Save and put the Markdown on the clipboard (Enter)",
    "取消 (Esc)": "Cancel (Esc)",
  });

  /* ── 画布录制按钮（renderer/app-take-ui.js + css/take-ui.css）──
     词条出现在：状态栏左下角那颗「● 录制」的键面与 tooltip、录制中的暂停 / 停止两枚
     小按钮、停止后左下角那条提示条（已录制 … · 打开 · ✕）。
     只补表里还没有的键：已存在的通用串（录制 / 暂停 / 已暂停 / 继续录制 / 停止并保存 /
     打开 / 已保存到 … / 没有可打开的文件 / 这个环境不支持打开文件夹）一概不重复登记。 */
  Object.assign(EN, {
    "画布录制": "Canvas recording",
    "开始录制画布操作（录成一条可重放的 take）":
      "Start recording canvas actions as a replayable take",
    "录制中：点 ⏸ 暂停，点 ■ 停止并保存":
      "Recording: click ⏸ to pause, ■ to stop and save",
    "暂停录制": "Pause recording",
    "已录制 {t} · {s}": "Recorded {t} · {s}",
    "打开这条 take 所在的文件夹": "Show this take in its folder",
    "关掉这条提示": "Dismiss this notice",
    "录制没能开始：": "Could not start recording: ",
    "当前没有画布（先打开一张画布再录）":
      "There is no canvas right now (open one before recording)",
    "录制没能保存：": "Could not save the recording: ",
    "录制不可用：window.CanvasTake 未就绪":
      "Recording unavailable: window.CanvasTake is not ready",
    "暂停失败": "Pause failed",
    "继续失败": "Resume failed",
    "打开失败": "Open failed",
    "录制已保存，但没有拿到文件路径": "Saved, but no file path came back",
  });

  /* ── 输入补全（节点无关 · renderer/app-fim.js 的降级气泡「Tab 补全」
     ＋ renderer/app-fim-settings.js 的设置面板 ＋ index.html 状态栏那颗 #btnFim）──
     只补表里还没有的键；「关闭」「服务商」「模型」这些通用词上面早有。
     本段末尾一节是「费用报告 + 服务商 / 模型 合并下拉」那批新词条（面板重构后新增）。 */
  Object.assign(EN, {
    "输入补全": "Input completion",
    "输入补全（点击开关设置面板）": "Input completion (click to open its settings)",
    "启用输入补全（在输入框里按 Tab 采纳）": "Enable input completion (press Tab to accept)",
    "启用输入补全（Ctrl + Tab 开 / 关，输入框里按 Tab 采纳）":
      "Enable input completion (Ctrl+Tab toggles it; press Tab in a field to accept)",
    "输入补全（点击开关设置面板；Ctrl + Tab 开 / 关）":
      "Input completion (click to open its settings; Ctrl+Tab turns it on/off)",
    "触发延迟（毫秒）": "Trigger delay (ms)",
    "最大补全长度（token）": "Max completion length (tokens)",
    /* 「本次统计」/「请求 」/「采纳 」三条已随面板重构下线（那一行整行删除，
       renderer/app-fim-settings.js 不再有 renderStats），词条一并删掉 —— 现在全仓没有
       任何地方再取这三个键，留着只会是死字典条。 */
    "输入内容会发往所选服务商":
      "What you type is sent to the provider you pick here",
    "（没有可用的服务商）": "(no provider available)",
    "（该服务商没有可用的模型）": "(this provider has no available model)",
    "（该服务商没有 flash 模型）": "(this provider has no flash model)",
    "（不支持补全）": " (completion not supported)",
    "关闭（Esc）": "Close (Esc)",
    "Tab 补全": "Tab to complete",
    /* ── 两种触发模式 + 动效 + 状态行（2026-11 本轮）────────────────────── */
    "自动补全（边打字边给出补全）": "Auto completion (complete while you type)",
    "按 Tab 手动补全（第一下触发，第二下采纳）":
      "Tab to complete on demand (first press asks, second accepts)",
    "（推荐）": " (recommended)",
    /* 「状态」这一条本段不再登记：状态行已随面板重构下线，而「状态」是通用词，
       上面（第 4848 / 8888 行那几段）早有 "Status"，这里再写一遍只会让本段覆盖别处。 */
    "已关闭": "Off",
    "没有可用的服务商（去「设置 · 模型服务」配置）":
      "No provider available (configure one in Settings · Models)",
    "当前服务商没有模型": "This provider has no model",
    "就绪：": "Ready: ",
    "就绪，但自动与手动都关着": "Ready, but auto and Tab are both off",
    "上次失败：": "last failure: ",
    "自动": "Auto",
    "Tab 手动": "Tab",
    "Tab 采纳": "Tab to accept",
    "补全中": "Completing",
    "无可补全": "Nothing to complete",
    "再多打几个字再补全": "Type a few more characters first",
    /* 多行补全卡片右上角那行提示（app-fim.js 的 placeCard） */
    "Tab 采纳 · Esc 丢弃": "Tab to accept · Esc to dismiss",
    "补全不可用：没有可用的服务商": "Completion unavailable: no provider",
    "补全不可用：当前服务商没有模型": "Completion unavailable: this provider has no model",
    "补全不可用：宿主桥不在": "Completion unavailable: host bridge missing",
    "补全超时": "Completion timed out",
    "补全失败：请求出错": "Completion failed: request error",
    /* ── 费用报告 + 「服务商 / 模型」合并下拉（2026-11 本轮 · renderer/app-fim-settings.js）──
       摘要行 / 报告表格 / 报告窗标题与两行口径说明用到的新词条。
       「费用」（Cost）、「合计」（Total）、「服务商」（Provider）、「模型」（Model）、
       「出」（Out）、「关闭」（Close）、「按模型」（By model）这些通用词上面早有，
       这里不重复登记（`t()` 是精确查表，重复写只会互相覆盖）。
       注意报告窗那两行说明在面板里各是一句：token 估算一句、记账范围一句 ——
       「应用中心预览形态（iframe）不记账」是后一句分号之后那半句，没有第二个键。 */
    "服务商 / 模型": "Provider / model",
    "费用报告": "Cost report",
    "输入补全 · 费用报告": "Input completion · Cost report",
    "调用": "Calls",
    "调用 ": "Calls ",
    "入": "In",
    "未命中 ": "Miss ",
    "缓存写 ": "Cache write ",
    "清空记录": "Clear records",
    "还没有补全调用记录": "No completion calls recorded yet",
    "按 API 价格计费": "Billed at API list price",
    "价目表为估算": "Prices are estimates",
    "（token 为估算，上游未回 usage 时按 1 token ≈ 2 字符折算）":
      "(Tokens are estimated: when upstream returns no usage, 1 token ≈ 2 characters)",
    "本机所有窗口的补全调用都记在这里（含应用窗口）；应用中心预览形态（iframe）不记账":
      "Completion calls from every window on this machine are counted here (app windows included); the app-center preview form (iframe) is not counted",
  });

  /* ── MT 音频频谱分析（节点 kind = audio_spectrum · renderer/app-audioanalysis.js）──
     词条出现在：右键「音频生成」菜单项与「处理节点」拖线菜单、节点头部「频谱」徽标与 ▶/▤、
     板身的波形播放器 / 热力图 / 事件带与图例、⚙ 设置窗（分析档位 · 事件上限 ·
     响度 · 可视化 · 缓存 · 字段字典）以及分析报告 dialogue。只补表里还没有的键。 */
  Object.assign(EN, {
    "端口 0：等待接入音频或视频（单个端子）": "Port 0: waiting for an audio or video file (single input)",
    "视频（只取音轨）：": "Video (audio track only): ",
    "（还没有分析结果）": "(no analysis yet)",
    "（未交叉验证）": "(not cross-verified)",
    " 拍": " beats",
    "网格可信度 ": "Grid confidence ",
    "警告 ": "warnings ",
    "宿主桥未就绪（audioAnalyze）：请重启应用": "Host bridge not ready (audioAnalyze): restart the app",
    "没有音频输入：请从端口 0 接入音频或视频（音频 / 视频输入节点、生成节点、保存节点均可）": "No audio input: connect audio or video to port 0 (audio/video input, generator or save node all work)",
    "准备分析…": "Preparing analysis…",
    "准备后端：": "Preparing backend: ",
    "分析失败": "Analysis failed",
    "音频分析完成（": "Audio analysis done (",
    " s）：": " s): ",
    "波形播放器未加载（renderer/app-audioview.js）": "Waveform player not loaded (renderer/app-audioview.js)",
    "频谱分析模块未加载（renderer/app-audioanalysis.js）": "Spectrum module not loaded (renderer/app-audioanalysis.js)",
    "热力图频谱：横轴时间、纵轴频率、亮处=能量强。播放时竖线跟着走。图上叠了事件层：黄色柱=能量直方图（每小节一根）、青色齿=重拍，颜色与形状见下方图例（每一项都能单独关）；播放头的呼吸由相位连续驱动（每拍一次 0→1→0 的正弦），跨过重拍时再额外变色变粗强调一下。": "Spectrogram: time on X, frequency on Y, bright = loud. The playhead follows playback. Event layers are drawn on the image: yellow bars = energy histogram (one per bar), cyan ticks = downbeats — see the legend below for colours and shapes (each layer toggles on its own). The playhead breathes continuously off the beat phase (one 0→1→0 sine per beat), with an extra colour/thickness accent when it crosses a downbeat.",
    "跑一次 ▶ 后这里显示热力图频谱（与波形播放器同步）": "Run ▶ once to see the spectrogram here (synced with the player)",
    /* 板身视图折叠条（默认收纳：不画任何图像，省位图解码与叠加层重绘） */
    "波形与频谱": "Waveform & spectrum",
    "点一下收起": "click to collapse",
    "已收起 · 点开显示": "collapsed · click to show",
    "无内容 · 跑一次 ▶ 后显示": "nothing yet · run ▶ to show",
    "收起波形与频谱图：节点上不再绘制任何图像（默认收纳，避免多节点卡顿）": "Collapse the waveform and spectrogram: nothing is drawn on the node (collapsed by default to keep many nodes smooth)",
    "展开波形播放器与频谱热力图（默认收纳：不绘制图像，省掉位图解码与叠加层重绘）": "Expand the waveform player and spectrogram (collapsed by default: no image is drawn, so no bitmap decoding or overlay repaint)",
    "图像区已收纳（点上面的「波形与频谱」展开）": "Image area collapsed (click Waveform & spectrum above to expand)",
    /* 展开态还没有真内容时的轻占位（一屏之内才建波形 / 频谱，占位只按 aspect-ratio 预留高度） */
    "波形与频谱将在进入可见范围时载入（滚到一屏之内即显示）": "The waveform and spectrogram load once the node enters view (scroll it onto screen to show them)",
    "频谱图": "Spectrogram",
    /* 报告入口在「跑一次」期间的两种文案 */
    "分析中…": "Analysing…",
    "正在分析…": "Analysing…",
    "逐拍明细：开": "Per-beat detail: on",
    "逐拍明细：关": "Per-beat detail: off",
    "事件上限 ": "Event limit ",
    "响度：开": "Loudness: on",
    "响度：关": "Loudness: off",
    "缓存：": "Cache: ",
    "图：": "Visuals: ",
    "MT 音频频谱分析 · ": "MT Audio Spectrum · ",
    "MT 音频频谱分析": "MT Audio Spectrum Analysis",
    "频谱分析": "Spectrum analysis",
    "频谱": "Spectrum",
    "分析档位 / 事件上限 / 可视化 / 缓存 / 帧率与偏移": "Detail / event limit / visuals / cache / frame rate & offset",
    "输入端子 = 音频（音频或视频，视频只取音轨）。输出 0 = 分析结果（JSON + 字段字典 fieldGuide）· 输出 1 = 频谱图 · 输出 2 = 控制输出。跑完点 body 上的「查看分析报告」看排版好的报告。": "Input = Audio (audio or video; video uses its audio track). Output 0 = analysis result (JSON + fieldGuide) · output 1 = spectrogram · output 2 = control out. After a run, click View analysis report on the node body.",
    "分析档位": "Detail level",
    "下发逐拍明细（detail）": "Send per-beat detail (detail)",
    "开 = beatGrid.beats[] 逐拍带 onset 强度 / 偏差（更费 token）；关 = 只给 beatsSec 与小节表（推荐）": "On = beatGrid.beats[] carries onset strength / offset per beat (costs more tokens); off = beatsSec and bars only (recommended)",
    "onset 事件上限（按强度取前 N）": "Onset event limit (top N by strength)",
    "额外算 LUFS 响度（慢）": "Also compute LUFS loudness (slow)",
    "只在要按平台响度交付时开；默认关，省一半前端时间": "Turn on only when delivering to a platform loudness target; off by default and saves about half the analysis time",
    "可视化": "Visuals",
    "板身显示的就是它，建议一直开": "This is what the node body shows — keep it on",
    "缓存": "Cache",
    "缓存策略": "Cache policy",
    "给 Agent 的字段字典": "Field guide for agents",
    "字段字典（fieldGuide）": "Field guide (fieldGuide)",
    "精简（默认 · 只给摘要里出现的字段）": "Compact (default · only fields present in the digest)",
    "完整（服务端全量约 186 条 · 更费 token）": "Full (all ~186 server entries · more tokens)",
    "关闭（只给字段名，含义看节点指南）": "Off (field names only; see the node guide)",
    "端口 0 的 JSON 第一层就有 fieldGuide（键 = 字段路径，值 = 一句话说明 + 单位）。精简档只保留这份摘要里真出现的键；完整档把服务端的 186 条全带上，适合把整份产物喂给 Agent 做长线剪辑。": "The JSON on port 0 carries fieldGuide at the top level (key = field path, value = one-line meaning + unit). Compact keeps only the keys that actually appear in this digest; Full brings all 186 server entries — good when an agent will work off the whole thing.",
    "同一份素材 + 同一套参数第二次点 ▶ 会直接命中缓存（秒回）。产物（频谱 PNG）归缓存 LRU 管（2 GiB / 30 天），要长期留存就把输出 1 接「保存图像」节点。": "Same source + same options hits the cache on the second ▶ (instant). The PNGs live under the cache LRU (2 GiB / 30 days) — wire output 1 to a Save Image node to keep them.",
    "MT 音频频谱分析（本机）· 端子 0=音频或视频（只取音轨）· 输出 JSON + 频谱图 · 首次使用自动准备 numpy 后端": "MT Audio Spectrum Analysis (local) · port 0 = audio or video (audio track only) · outputs JSON + spectrogram · sets up its numpy backend on first use",
    /* 端子名（用户口径：输入 = 音频，输出按内容命名） */
    "分析结果": "Analysis result",
    "控制输出": "Control out",
    /* 板身唯一的入口 + 分析报告 dialogue */
    "查看分析报告": "View analysis report",
    "分析报告 · 上次运行失败": "Analysis report · last run failed",
    "分析报告 · 跑一次 ▶ 后生成": "Analysis report · run ▶ to generate",
    "打开分析报告：概览 / 节奏 / 小节 / 事件 / 能量 / 诊断 / 产物": "Open the report: overview / tempo / bars / events / energy / diagnostics / outputs",
    "还没有分析结果：点节点头部的 ▶ 跑一次": "No analysis yet — press ▶ in the node header",
    "分析报告 · ": "Analysis report · ",
    "还没有分析报告": "No analysis report yet",
    "点节点头部的 ▶ 跑一次：报告会写在这里，同时写进输出 0 的 JSON（自带 fieldGuide 字段字典）。": "Press ▶ in the node header: the report shows up here and in the JSON on output 0 (which ships its own fieldGuide).",
    "复制 JSON": "Copy JSON",
    "把输出 0 的那份分析 JSON 复制到剪贴板": "Copy the analysis JSON from output 0",
    "已复制分析 JSON": "Analysis JSON copied",
    "还没有可复制的结果": "Nothing to copy yet",
    "打开完整 JSON": "Open full JSON",
    "这次结果没有落盘路径（缓存 bypass 时仍会写图，但 JSON 随缓存条目）": "No on-disk path for this run (bypass still writes the PNGs; the JSON lives with the cache entry)",
    "宿主未就绪（openOverlay）": "Host not ready (openOverlay)",
    "小节与能量": "Bars & energy",
    "共 ": "Total ",
    "前 40 小节 · 共 ": "First 40 of ",
    " 小节": " bars",
    "拍数": "Beats in bar",
    "低频": "Low end",
    "拍点 ": "Beats: ",
    "重拍 ": "Downbeats: ",
    "小节 ": "Bars: ",
    "节奏与网格": "Tempo & grid",
    "四路交叉验证通过": "Cross-verified by four paths",
    "未通过交叉验证 · 仅供参考": "Not cross-verified · reference only",
    "候选速度（诊断半速 / 倍速误判用）": "Tempo candidates (for half/double-time diagnosis)",
    "事件与切点": "Events & cut points",
    "已按上限截断": "truncated at limit",
    "建议切点（共 ": "Suggested cut points (",
    " 条 · 这里列前 20）": " total · first 20 shown)",
    "网格位": "Grid slot",
    "强度": "Strength",
    "镜头时长档（按拍数换算）": "Shot length tiers (by beat count)",
    "档位": "Tier",
    "秒数": "Seconds",
    "全局电平": "Global level",
    "能量点": "Energy points",
    "相位": "Phase",
    "视频卡点参数": "Video cut-sync parameters",
    " 拍 / 小节": " beats / bar",
    "缺少 BPM": "no BPM yet",
    " 拍）": " beats)",
    "帧数": "Frames",
    " 帧 / 拍 · ": " frames / beat · ",
    " 帧 / 小节": " frames / bar",
    "建议闪拍": "Suggested flash",
    "（≈": "(≈",
    " ms）": " ms)",
    "整帧漂移": "Whole-frame drift",
    " ms / 拍（按帧取整后逐拍累积）": " ms / beat (accumulates per beat after rounding to frames)",
    "可用重拍": "Usable downbeats",
    " · 首个 ": " · first at ",
    "前 12 个重拍的实际触发帧（frame = round((t + 偏移) × ": "Actual trigger frames of the first 12 downbeats (frame = round((t + offset) × ",
    ")）": ")",
    "帧号": "Frame",
    "秒": "sec",
    "一拍通常不是整帧（例如 128 BPM@30fps = 14.06 帧）：帧号一律按 round((t + 偏移) × fps) 逐点算，不要用「每拍 +14 帧」累加，否则越到后面越偏；相邻切点间隔不足 4 帧时改 60 fps 再排。闪拍长度取 1/5 拍：短闪一下看得见，长了会变成频闪。": "A beat is usually not a whole number of frames (128 BPM @30fps = 14.06 frames): compute every frame with round((t + offset) × fps) instead of accumulating “+14 frames per beat”, or the timeline drifts further with every bar. If adjacent cut points are less than 4 frames apart, re-plan at 60 fps. Flash length is 1/5 of a beat: short enough to read as a flash, long enough to be seen.",
    "还没测出 BPM：跑一次 ▶ 后有拍网格才能给帧数。": "No BPM yet: run ▶ once — frame counts need the beat grid.",
    /* 帧号唯一口径 + 视觉偏移 + 相邻切点快切告警 */
    "视觉偏移": "Visual offset",
    "偏移 ": "offset ",
    "视觉偏移（毫秒）": "Visual offset (ms)",
    "实际触发帧 = round((t + 视觉偏移) × fps) · 当前 ": "Actual trigger frame = round((t + visual offset) × fps) · currently ",
    " fps / 偏移 ": " fps / offset ",
    "帧号 = 实际触发帧 = round((t + 偏移) × fps)": "Frame = actual trigger frame = round((t + offset) × fps)",
    "相邻间隔": "Gap",
    "相邻切点间隔 <4 帧：共 ": "Adjacent cut points closer than 4 frames: ",
    " 对（当前 ": " pairs (currently ",
    " fps）：两个切点落在同一帧或相邻帧上，闪拍 / 转场来不及显示。把帧率改到 60 fps 再排，或者把切点拉开。": " fps): both cuts land on the same or a neighbouring frame, so a flash or transition has no time to show. Re-plan at 60 fps, or space the cuts out.",
    "剪辑台 / 编码链比音频晚几帧时填这里：报告里的帧号一律是「实际触发帧 = round((t + 视觉偏移) × fps)」，填 0 就是纯 round(t × fps)。只挪帧号，不改分析结果；相邻切点间隔不足 4 帧时报告会标黄，建议改 60 fps 再排。": "Fill this in when the editor / encoder chain lags the audio by a couple of frames: every frame number in the report is round((t + visual offset) × fps); 0 means plain round(t × fps). It only shifts frame numbers, never the analysis. When adjacent cut points are less than 4 frames apart the report marks them in yellow and suggests re-planning at 60 fps.",
        "能量与相位": "Energy & phases",
    "低频占比": "Low-band share",
    "鼓型": "Drum",
    "警告与诊断": "Warnings & diagnostics",
    "无警告": "No warnings",
    "这份素材没有触发任何警告。": "This source triggered no warnings.",
    "各阶段耗时": "Stage timings",
    "阶段": "Stage",
    "产物与文件": "Outputs & files",
    "自描述摘要 + 字段字典 fieldGuide（同一份 JSON）": "Self-describing digest + fieldGuide (same JSON)",
    "摘要裁剪：": "Digest trimmed: ",
    "表里只列前 ": "Only the first ",
    " 条（共 ": " rows are listed (of ",
    " 条）": ")",
    "拍点": "Beats",
    "段落": "Sections",
    "小节": "Bars",
    "解码器": "Decoder",
    "分析时间": "Analyzed at",
    "命中": "hit",
    "未命中": "miss",
    "重拍相位": "Downbeat phase",
    "首拍": "First beat",
    "重拍方法": "Downbeat method",
    "网格校准": "Grid calibration",
    "拍号未判定": "Time signature unknown",
    "方法": "Method",
    "注意": "Caveat",
    "起止": "Range",
    "拍号": "Time signature",
    "来源": "Source",
    "分数": "Score",
    "前奏": "Intro",
    "主歌": "Verse",
    "副歌": "Chorus",
    "桥段": "Bridge",
    "尾奏": "Outro",
    "未定": "Unknown",
    "底鼓": "Kick",
    "军鼓": "Snare",
    "踩镲": "Hat",
    "打击乐": "Percussion",
    "故障音": "Glitch",
    "未识别": "Unknown",
    "静默": "Silence",
    "低能量": "Low",
    "中能量": "Medium",
    "高能量": "High",
    "频谱热力图": "Spectrogram",
    "拍点叠加": "Beat overlay",
    "波形": "Waveform",
    "能量曲线": "Energy curve",
    "拍轨": "Beat track",
    "中位拍间隔": "Median inter-beat",
    "自相关": "Autocorrelation",
    "倍频纠正": "Fold refine",
    "调用方先验": "User hint",
    "贴近": "Intimate",
    "MT 音频频谱分析（拍点 / BPM / 小节 / 热力图频谱 · JSON 给 Agent）": "MT Audio Spectrum Analysis (beats / BPM / bars / spectrogram · JSON for agents)",
    /* 频谱图上叠的事件层（每层一颗按钮单独开关 · 右侧「事件」是总开关 · 默认显示） */
    "事件": "Events",
    "重拍": "Downbeats",
    "能量直方图": "Energy histogram",
    "小节第一拍（强拍）：贴频谱底边的高齿 + 顶端小方块。卡点闪拍就闪这里": "First beat of a bar (the strong beat): tall tick on the bottom edge of the spectrogram with a small cap — flash here for beat-synced cuts",
    "每小节一根柱（柱高 = 该小节感知能量：近似 K 加权 + 稳健归一，不是裸 RMS）：哪段满、哪段留白一眼看清，闪拍强度与切点照它挑": "One bar per musical bar (height = that bar's perceptual energy: K-weighted and robustly normalised, not raw RMS): see at a glance which parts are full and which are sparse — pick flash strength and cut points from it",
    "点一下只隐藏 / 显示这一层": "Click to hide or show just this layer",
    "这次没有这类数据": "no data of this kind in this run",
    "事件叠加层的总开关：一次全关 / 全开；单层请点左侧图例的每一项。默认显示。": "Master switch for the event overlay: all off / all on at once; use the legend items on the left for a single layer. Shown by default.",
    "这次分析没有可叠的事件（跑一次 ▶ 后就有）": "This run has no events to overlay (run ▶ first)",
    /* 卡点参数行：做卡点闪拍时要对着排的那几个数 */
    "卡点参数：": "Cut-sync: ",
    "卡点参数：等 BPM（跑一次 ▶ 后就有）": "Cut-sync: waiting for BPM (run ▶ first)",
    "每拍 ": "beat ",
    "每小节 ": "bar ",
    " 帧": " frames",
    "闪拍 ": "flash ",
    "做卡点闪拍时直接照这行排：拍长（秒）给时间线，帧数给逐帧工程；闪拍帧数 ≈ 1/5 拍（够亮一下、又不至于变频闪）。帧号一律 frame = round((t + 视觉偏移) × fps) 逐点算，别逐拍累加；漂移量见报告「视频卡点参数」。": "Lay out beat-synced flashes straight from this line: the beat length in seconds goes on a time-based timeline, the frame count goes into a frame-based project; the flash length is ≈1/5 of a beat (bright enough to read, not so long that it becomes a strobe). Every frame number is round((t + visual offset) × fps) — never accumulated beat by beat; see “Video cut-sync parameters” in the report for the drift.",
    "卡点工程不必再手算拍位：docs/audio-analysis/helpers/beatclock.mjs 的六个纯函数（beatAt / phaseAt / sectionAt / curveAt / nextEvent / frameOf）直接吃这份 JSON；Remotion 用法见 guides/nodes/audio_spectrum.md。": "No need to recompute beat positions by hand for a cut-sync edit: the six pure functions in docs/audio-analysis/helpers/beatclock.mjs (beatAt / phaseAt / sectionAt / curveAt / nextEvent / frameOf) take this JSON as-is; Remotion recipes are in guides/nodes/audio_spectrum.md.",
    /* ⚙ 设置窗：事件层四项 + 帧率 */
    "频谱图上的事件层": "Event layers on the spectrogram",
    "总开关：显示事件层": "Master switch: show event layers",
    "板身频谱图上那一整层（下面各项的合计）。关掉后频谱不变、图例还在，随时能再打开；每一项也能在图例上单独点": "The whole overlay on the node's spectrogram (all items below together). Turning it off keeps the spectrogram and the legend — it can be re-opened any time, and each layer can also be toggled from the legend",
    "只控这一层": "controls this layer only",
    "卡点参数按哪个帧率换算": "Frame rate used for the cut-sync parameters",
    "板身那行「卡点参数」与报告里的帧数 / 闪拍帧数都按这个帧率算": "The “Cut-sync” line on the node and the frame / flash counts in the report are all computed at this frame rate",
    /* 分析报告里那几句拼接文案（报告 dialogue 与板身共用） */
    " · 已交叉验证": " · cross-verified",
    " · 未交叉验证": " · not cross-verified",
    " 个重拍": " downbeats",
    "未判出重拍": "No downbeats detected",
    "网格可信度": "Grid confidence",
    "校准 ": "Calibration ",
    "平均 ": "Average ",
    "（源 ": "(source ",
    "容器 / 采样率": "Container / sample rate",
    " · 每拍 ": " · per beat ",
    "事件密度 ": "Event density ",
    " /秒": " /s",
    "事件 ": "Events ",
    "上限 ": "limit ",
    " 秒一格": " s per cell",
    " 点": " points",
    "能量相位": "Energy phase",
    " 条警告": " warnings",
    "完整 JSON": "Full JSON",
    "输出 0": "Output 0",
    "MT 音频频谱分析（本机 · 音频或视频 → 拍点 / BPM / 小节 / onset / 能量 + 热力图频谱 · JSON 自带字段字典给 Agent 读）": "MT Audio Spectrum Analysis (local · audio or video → beats / BPM / bars / onsets / energy + spectrogram · the JSON carries its own field guide for agents)",
    /* ── 会话正文字号档位（renderer/app-assist.js：Ctrl（⌘）+ 滚轮调档 · 10 档 · HUD 回显）──
       键 = 中文原文；{n} 走 I18n.t(key, { n }) 替换（第 1 档显示 1/10）。 */
    "会话正文字号": "Chat body font size",
    "字号 {n}/10": "Font size {n}/10",
    "字号 {n}/10（Ctrl + 滚轮调整）":
      "Font size {n}/10 (Ctrl + wheel to change)",
    "Ctrl + 滚轮调整会话正文大小":
      "Ctrl + wheel to resize the chat body text",
    "Ctrl + 滚轮调整会话正文字号":
      "Ctrl + wheel to change the chat body font size",
    /* ── 版本更新进度条（主进程不自动做任何事：下载完就停住，装与不装由用户点）──
       口径：下载完只停在「已就绪」，等用户点「重启并更新」才会安装；「✕」= 暂不安装
       （包留着、下次点按钮继续）。任何「自动安装 / 退出应用时自动装」都不许再说。 */
    "正在更新 MTNode": "Updating MTNode",
    "安装中": "Installing",
    "暂不安装（已下载的包会保留，下次点按钮继续）":
      "Not now (the downloaded package is kept — click the button again to continue)",
    "正在下载更新包…（下载完不会自动安装，等你点「重启并更新」）":
      "Downloading the update… (it will not install by itself — click “Restart & update” when it finishes)",
    "更新包已就绪，正在静默安装；应用会自动重新打开":
      "The update is ready and installing silently; the app reopens automatically",
    /* installWizard=true（默认档：安装时弹出可见的安装向导）：文案都说「在安装窗口里看进度」，
       但不说「无需点击」——这一次安装本来就是用户点出来的。静默回退时才用静默那一句。 */
    "正在安装：安装窗口里能看到进度，装完应用会自动重新打开":
      "Installing: watch the installer window for progress — the app reopens automatically when it finishes",
    "正在安装：马上弹出安装向导，窗口里显示进度，装完自动重新打开":
      "Installing: the installer wizard opens now and shows progress — the app reopens automatically when it finishes",
    "已下载，点「重启并更新」才会安装（装的时候弹出安装向导，窗口里显示进度，装完自动重新打开）":
      "Downloaded — click “Restart & update” to install (the installer wizard opens with progress in its window; the app reopens automatically afterwards)",
    "已暂不安装：更新包保留，下次点「重启并更新」继续":
      "Not now — the package is kept; click “Restart & update” later to continue",
    "正在静默安装：装完应用会自动重新打开":
      "Installing silently — the app reopens automatically when it finishes",
    "更新失败，可点顶栏「更新」重试":
      "Update failed; click Update in the top bar to retry",
    /* ── 已就绪那一档（已装好，等用户点「重启并更新」）──
       自动链会把更新下好并**在后台静默装好**，所以这一档说的是「点重启即刻生效」，
       并且明说「不会自己重启」——重启永远是用户点出来的那一下。 */
    "后台准备更新（可以继续用）": "Updating in the background (you can keep working)",
    "后台静默安装中（可以继续用）":
      "Installing in the background (you can keep working)",
    "已下载，点「重启并更新」才会安装":
      "Downloaded — click “Restart & update” to install",
    "更新已装好，点「重启并更新」即刻生效（不会自己重启）":
      "Installed — click “Restart & update” to apply it now (it will not restart by itself)",
    "已装好，点「重启并更新」即刻生效；点「暂不安装」也不影响，下次点按钮继续":
      "Installed — click “Restart & update” to apply it; “Not now” changes nothing and the button stays here",
    "更新已装好": "Update installed",
    /* 系统通知（主进程 notifyRestartReady）：标题 + 正文片段，正文 = 片段 + 「 vX」 + 片段 */
    "MTNode 更新已就绪": "MTNode update ready",
    "MTNode 更新已下载": "MTNode update downloaded",
    "已在后台装好": "Installed in the background",
    "：点顶栏「重启并更新」即刻生效（不会自己重启）":
      ": click “Restart & update” in the top bar to apply it (it will not restart by itself)",
    "：这台机器装不了后台预装，点「重启并更新」会静默安装并重启":
      ": this machine cannot stage the update in the background — “Restart & update” installs silently and restarts",
    "：点「重启并更新」即刻生效（不会自己重启）":
      ": click “Restart & update” to apply it now (it will not restart by itself)",
    "更新已下载：这台机器装不了后台预装，点「重启并更新」会静默安装并重启":
      "Update downloaded — this machine cannot stage it in the background; “Restart & update” installs silently and restarts",
    "：会自动在后台下载并静默安装，装好提示你重启":
      ": it downloads and installs silently in the background — you will be asked to restart when it is ready",
    "正在下载更新包…（下载完会自动后台静默安装，装好提示你重启）":
      "Downloading the update… (it then installs silently in the background; you will be asked to restart)",
    "更新已下载完毕：正在后台静默安装，装好后提示你重启（不会自己重启）":
      "Update downloaded — installing silently in the background; you will be asked to restart (it will not restart by itself)",
    "已下载，点「重启并更新」才会静默安装（不弹窗口，装完自动重新打开）":
      "Downloaded — click “Restart & update” to install silently (no window; the app reopens automatically)",
    "已下载，点「重启并更新」会静默安装并重启（不弹窗口）":
      "Downloaded — “Restart & update” installs silently and restarts (no window opens)",
    "正在后台静默安装（可以继续用）：装好会提示你重启，现在不用退出":
      "Installing silently in the background (you can keep working): you will be asked to restart when it is ready — no need to quit now",
    "后台安装": "Installing",
    "后台准备": "Preparing",
    "已就绪": "Ready",
    /* 悬停说明：点这一下会发生什么、以及「暂不安装」会怎样（包留着） */
    "正在后台准备更新（可以继续用）：装好会提示你重启，现在不用退出":
      "Preparing the update in the background (you can keep working): you will be asked to restart when it is ready — no need to quit now",
    "已下载，点「重启并更新」才会安装；点「暂不安装」也不影响，下次点按钮继续":
      "Downloaded — click “Restart & update” to install; “Not now” changes nothing and the button is still there later",
    "已下载，点「重启并更新」才会安装；点「暂不安装」就先把包留着，下次点按钮继续":
      "Downloaded — click “Restart & update” to install; “Not now” keeps the package for the next time",
    /* 「暂不安装」的两句说法（进度条 ✕ 的悬停提示 + toast） */
    "暂不安装：已下载的包会保留，下次点按钮继续":
      "Not now: the downloaded package is kept — click the button again to continue",
    "已暂不安装：更新包保留，下次点按钮继续":
      "Not now — the package is kept; click the button again to continue",
    /* 下载完那一刻：只说事实（点「重启并更新」才会装） */
    "更新已下载完毕：点「重启并更新」才会安装（不会自动装）":
      "Update downloaded — click “Restart & update” to install (nothing installs by itself)",
    /* 就绪态那颗「重启并更新」的三种收场 */
    "正在重启…": "Restarting…",
    "还没能重启更新：": "Could not restart to update: ",
    "；可以再点一次": "; you can click again",
    "还在后台准备更新，稍等片刻再试":
      "still preparing the update in the background — try again in a moment",
    "这次没有可应用的更新（预装的那份已经不在了）":
      "there is no staged update to apply (the pre-installed copy is gone)",
  });

  /* ── 状态栏「AI 工作中」呼吸灯 + AI 工作台 ────────────────────────────────
     两个渲染层文件的全部中文都走这里：
       · renderer/app-ai-work-btn.js —— 按钮三态的 title / aria-label；
       · renderer/app-ai-activity.js —— 活动登记表的阶段名（phaseName：已发出 / 生成中
         / 调用工具 / 等你回应 / 媒体处理 …）、来源名（sourceName：会话 / 节点 / 应用 /
         修复 / 研究视图）与桥接在途表时那几句拼接文案。
     阶段名里「排队中 / 思考中 / 失败 / 已完成 / 已终止」等既有键已在上面的字典里，
     这里只补缺的那些，不重复定义（重复定义会悄悄盖掉上面的译文）。 */
  Object.assign(EN, {
    /* 按钮（三态标题；{n} = 条数，{parts} = 「会话 ×1 · 应用 ×1」） */
    "AI 工作（点开看过程）": "AI activity (click to see what it is doing)",
    "{n} 个 AI 任务进行中：{parts}": "{n} AI task(s) running: {parts}",
    "AI 工作 · {n} 个任务进行中": "AI activity · {n} task(s) running",
    "AI 工作 · 最近一次：{title}": "AI activity · last run: {title}",
    /* 阶段名（app-ai-activity.js 的 PHASE_TEXT 缺的那几个） */
    "已发出": "Sent",
    "生成中": "Writing",
    "调用工具": "Tool call",
    "等你回应": "Waiting for you",
    "媒体处理": "Media",
    /* 来源名（SOURCE_TEXT 缺的那一个） */
    "研究视图": "Research",
    /* 活动内核里拼接用的短句（标题兜底 + 识图 / 变体两条桥接） */
    "AI 任务": "AI task",
    "识图在途": " · vision in flight",
    "识图结束": "vision finished",
    "按 abKey 中止这一次识图请求": "Abort this vision request via its abKey",
    "生成变体": "Generate variants",
    "开始生成变体": "Starting variant generation",
    "变体生成结束": "Variant generation finished",
    "按该批次的 stop() 收手，再按 abKey 中止在途请求":
      "Call that batch's stop(), then abort the in-flight request via its abKey",
    "超时未收尾（登记了没注销），已自动脱离":
      "Timed out without being closed (registered but never unregistered) — detached automatically",
    /* 浮层（renderer/app-ai-work-panel.js）：头部计数、两个动作、空态与提示。
       「关闭 / 终止 / 刚刚 / 步 / 步骤 / 进行中」与「 分钟前 / 小时前 / 天前」都是既有键，
       这里只补缺的，不重复定义（后写的 Object.assign 会悄悄盖掉上面的译文）。 */
    "AI 工作台": "AI activity",
    "{n} 个进行中": "{n} running",
    "最近一次：{title}": "Last run: {title}",
    "超时未收尾": "Timed out",
    "跳过去": "Jump to it",
    "跳过去：{label}": "Jump to it: {label}",
    "跳到这条任务所在的位置": "Jump to where this task is",
    "这条任务没有可跳转的位置": "This task has nowhere to jump to",
    "终止这条 AI 任务（走既有的停止入口）": "Stop this AI task (through the existing stop entry)",
    "这条已经结束了": "This one has finished",
    "这条没有可用的终止入口": "This one has no usable stop entry",
    "（还没有步骤：刚发出，等第一帧）": "(no steps yet: just sent, waiting for the first frame)",
    "还没有 AI 任务在跑": "No AI task is running yet",
    "等它开始跑，这里会一步步显示过程。": "Once one starts, its steps show up here one by one.",
    "找不到可跳转的目标": "Cannot find the target to jump to",
    /* 应用族（任务 7）：应用窗口发起的模型代理调用自动登记成一条活动（apps-store.js 的
       aiActivityTrack）与它的两条降级文案；「应用」这个来源名上面已有。 */
    "AI 文本生成": "AI text generation",
    "AI 出图": "AI image generation",
    "已发出请求": "Request sent",
    "提交出图": "Submitting the image job",
    "提交本机出图": "Submitting the local image job",
    "应用内文本生成没有取消通道：等它自己跑完":
      "In-app text generation has no cancel channel: let it finish",
    "在应用界面里点取消（宿主只在应用侧有出图取消入口）":
      "Cancel it inside the app (the image cancel entry only exists on the app side)",
    "MTNode 主窗口当前不可用：这次 AI 活动上报没有显示（不影响应用自己继续跑）":
      "The MTNode main window is unavailable: this AI activity report was not shown (the app itself keeps running)",
  });

  /* ── 应用界面里的「AI 工作中」过程条（renderer/app-ai-work-app-ui.js）─────────
     这条 UI 跑在**应用窗口**里（独立窗口由 preload-app.js 注入，画布内嵌 iframe 由主进程
     内联进 mtnode-preview:// 的 HTML），那边的 I18n 可能整个不存在 —— 缺它就原样回中文。
     阶段名（排队中 / 已发出 / 思考中 / 生成中 / 调用工具 / 等你回应 / 媒体处理 / 已完成 /
     失败 / 已终止）与「{n} 步」「步」「压缩上下文」「（还没有步骤：刚发出，等第一帧）」
     都是上面的既有键，这里只补缺的四条，不重复定义（重复定义会悄悄盖掉已有译文）。 */
  Object.assign(EN, {
    "AI 工作中的过程": "AI activity in progress",
    "应用 AI 任务": "App AI task",
    "点一下看这条 AI 任务的每一步": "Click to see every step of this AI task",
    "等你确认：{x}": "Waiting for your approval: {x}",
  });

  Object.assign(EN, {
    "自定义 ComfyUI 工作流": "Custom ComfyUI Workflow",
    "内置 MiniMax-H3 模式": "Built-in MiniMax-H3 Mode",
    "内置 FLUX 3 Klein 模式": "Built-in FLUX 3 Klein Mode",
    "内置 Qwen Image 2.1 模式": "Built-in Qwen Image 2.1 Mode",
    "内置 InfiniteTalk 模式": "Built-in InfiniteTalk Mode",
    "在 ComfyUI 中编辑": "Edit in ComfyUI",
    "在统一控制台内嵌 ComfyUI 中打开并双向同步": "Open in embedded ComfyUI editor with two-way sync",
    "打开插件控制台": "Open Plugin Console",
    "控制台": "Console",
    "同步工作流参数与输出": "Sync workflow params and outputs",
    "输出端子映射（勾选即可在节点右侧多路输出）": "Output Port Mapping (check to expose multiple outputs on the right side)",
    "输入参数映射（可切换「端口连线」或「面板直填」）": "Input Parameter Mapping (toggle Port wire vs Panel input)",
    "添加为端口": "Expose as Port",
    "添加为面板": "Add to Panel",
    "（选择工作流节点字段…）": "(Select workflow node field…)",
    "工作流库里的条目均不可直接执行 · 请在控制台新建或导入副本": "No executable workflow found · Create or duplicate one in Console",
    "工作流库为空 · 请先在插件控制台导入 ComfyUI 工作流": "Workflow library is empty · Import a ComfyUI workflow in Console",
    "工作流库接口未就绪，请更新或启用对应 ComfyUI 插件": "Workflow library API unavailable · Check plugin status",
    "至少保留 1 个输出端子": "Keep at least 1 output port",
    "额外依赖模型已就绪：": "Extra dependency models ready: ",
    "缺少额外依赖模型（首次运行时自动拉取）：": "Missing extra dependency models (auto-downloaded on first run): ",
    "立即拉取模型": "Download Models",
    "拉取中…": "Downloading…",
    "正在从稳定镜像拉取社区依赖模型…": "Downloading community dependency models from verified mirrors…",
    "模型拉取失败：": "Model download failed: ",
    "社区依赖模型已就绪": "Community dependency models ready",
    "面板": "Panel",
    "在节点面板中直接调节，不占用左侧连线端子": "Edited directly in the node panel (does not take a left wire port)",
    "可选：接左侧端子或选择本地文件": "Optional: wire left port or browse local file",
    "输出端子名称": "Output port label",
    "端口 ": "Port ",
    "面板": "Panel",
    "点击切换：端口（可从画布连线） / 面板（仅在设置面板填写，保持画布简洁）": "Toggle Port (wireable on canvas) vs Panel (form input only)",
    "多图列表：可直接向该端口连多条图像线（或点浏览多选，当前 ": "Image list: wire multiple images or browse (",
    "多图列表：已直填 ": "Image list: configured ",
    " 张）": " images)",
    " 张（连线优先）": " images (wires take priority)",
    "添加图片": "Add Image",
    "选择参考图像": "Select Reference Image",
    "（多图列表 · 可接多条图像线）": "(Image list · multiple wires accepted)",
    "自建 · ": "Custom · ",
    "自定义 ComfyUI 工作流：点 ⚙ 修改参数与输出映射": "Custom ComfyUI Workflow: click ⚙ to configure params and outputs",
    "启动后端并执行自定义工作流…": "Starting backend & running custom workflow…",
    "执行自定义工作流…": "Running custom workflow…",
    "正在连接云端算力执行工作流…": "Connecting cloud compute for custom workflow…",
    "工作流已生成：": "Workflow output ready: ",
    "打开编辑器失败：": "Failed to open editor: ",
    "自定义 ComfyUI 工作流安全策略": "Custom ComfyUI Workflow Security Policy",
    "允许 L1 安全算子图（免审核静态白名单校验，默认开）": "Allow L1 Safe-Op Graphs (no review · static allowlist · default ON)",
    "允许 L2 官方签名工作流（Ed25519 验签，默认开）": "Allow L2 Signed Workflows (Ed25519 verification · default ON)",
    "仅私密算力桥允许 L3 任意自定义节点（默认关）": "Allow L3 Arbitrary Nodes on Private Bridge Only (default OFF)",
  });

  function listJoin(arr) {
    return (arr || []).join(locale === "en" ? ", " : "、");
  }

  return {
    t: t,
    setLocale: setLocale,
    getLocale: getLocale,
    applyDom: applyDom,
    listJoin: listJoin,
    agentLangCode: agentLangCode,
    agentLangLabel: agentLangLabel,
    agentLangTaste: agentLangTaste,
  };
});
