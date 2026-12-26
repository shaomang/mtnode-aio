/**
 * MCP prompts 模板正文（三份：接手画布 / 建工作流 / 审阅画布）。
 *
 * 为什么正文写在这里而不是插件里：prompts 是 MCP 面的东西，自家 Agent 没有这个概念，
 * 所以它没有「插件真源」可抄 —— 但**能力口径**仍然只指向真源（资源 URI 与技能名），
 * 不在这里复述建图硬规则（那是 mtnode-canvas-edit-rules 的事）。
 *
 * 每份模板都用同一套骨架：① 先只读看清现状 ② 再动手（写操作要带 baseHash）
 * ③ 收尾自证（回执即事实，别复述）——这是 MTNode 自家 Agent 一路在用的纪律。
 */
"use strict";

const COMMON = [
  "你是通过 MCP 连到本机 MTNode 桌面端的客户端。核心工具（参数以 tools/list 为准）：",
  "- mtnode_canvas_list：列 / 新建 / 打开并居中画布",
  "- mtnode_canvas_get：读画布（默认 view:\"index\" 纯索引；支持 view:\"layout\"|\"config\"|\"full\"、ids/kinds/query/group/scope 与分页）",
  "- mtnode_canvas_edit：改画布（create / upsert / update(含 appendText/replaceText) / connect / arrange / focus）",
  "- mtnode_agent / mtnode_catalog：复杂任务交接给内置 Agent / 按需查其余工具（generate/run/vision/assets/db/facts/media 等）",
  "",
  "两条硬纪律：",
  "1) 改画布前先用 mtnode_canvas_get 拿 contentHash 并作为 baseHash 传回；edit 回执已带新 contentHash，可直接链式编辑。",
  "2) 读图默认 view:\"index\"，要排版用 \"layout\"，要配置用 \"config\"，要正文用 ids:[...] + view:\"full\"。",
  "建图 / 连线 / 批次的完整硬规则在资源 mtnode://skill/mtnode-canvas-edit-rules —— 搭自动化流程前读它，图文陈列可直接用 create/upsert + arrange + focus。",
  "",
  "画布参数：省略 canvas = 当前打开的画布；也可传画布 id 或精确名称（清单见 mtnode_canvas_list）。",
].join("\n");

function takeoverCanvas(args) {
  const canvas = String((args && args.canvas) || "").trim();
  return [
    "# 接手这张画布",
    "",
    COMMON,
    "",
    "## 这次要做的",
    "1. 用 mtnode_canvas_get 读" + (canvas ? "画布「" + canvas + "」" : "当前画布") + "（默认 view:\"index\" 拿节点索引与 contentHash）。",
    "2. 用一句话向用户复述现状：有哪些节点、有没有明显断链或布局杂乱。",
    "3. 要改的节点较多时，先按 view:\"config\" 或 ids:[...] + view:\"full\" 精准取配置与正文。",
    "4. 一次 mtnode_canvas_edit 完成改动（create / upsert / update / connect / arrange / focus），带上 baseHash；回执含新 contentHash，无需整图重读。",
    "5. 收尾只说「改了什么、哪些没做成」。",
  ].join("\n");
}

function buildWorkflow(args) {
  const goal = String((args && args.goal) || "").trim() || "（用户未给出目标，先问清楚要做什么）";
  const canvas = String((args && args.canvas) || "").trim();
  return [
    "# 在 MTNode 画布上建一条可重跑的工作流",
    "",
    COMMON,
    "",
    "## 目标",
    goal,
    "",
    "## 这次要做的",
    "1. 先 mtnode_canvas_get 读" + (canvas ? "画布「" + canvas + "」" : "当前画布") + "，看清已有节点与位置。",
    "2. 读资源 mtnode://skill/mtnode-canvas-edit-rules，按它给的 kind 与端子口径设计：输入（input_text / input_image / input_file）→ 处理（proc_text / proc_image / …）→ 保存（save / save_text / save_image / save_pdf）。",
    "3. 一次 mtnode_canvas_edit 建完整子图（节点 + 连线 + 分区 groups / 文本标注 createMarks），需要陈列图文时用 arrange，需立刻展示给用户可传 focus:true，自动化流可留一个 control 节点（ctrlAction:\"run\"）。",
    "4. 保存类节点的 savePath / outputPath 只能落在用户的数据目录或项目目录 —— 绝不写进应用安装目录。",
    "5. 回执里核 warnings（如有），用回执里的新 contentHash 直接修完再回复。",
    "6. 收尾告诉用户：建了哪些节点、从哪个 control 节点起跑、结果落在哪个路径。",
  ].join("\n");
}

function reviewCanvas(args) {
  const canvas = String((args && args.canvas) || "").trim();
  return [
    "# 只读审阅这张画布",
    "",
    COMMON,
    "",
    "## 这次要做的（**不要改图**）",
    "1. mtnode_canvas_get 读" + (canvas ? "画布「" + canvas + "」" : "当前画布") + "：先 view:\"index\"，再按 view:\"config\" + sections:[\"wires\"] 看端子与连线。",
    "2. 逐条检查这些硬问题（每条指出具体节点名）：",
    "   - 断链：有输入端子的节点没有上游、处理节点没有下游、末端没有保存节点；",
    "   - 参数缺口：proc_text 没写 prompt、proc_image 没写 prompt / size、save 没写路径、timer / net / judge 关键参数空着；",
    "   - 批量与文生图：batchMode=\"batch\" 的输入却把整批内容灌进单次运行、proc_image 一次想出多张；",
    "   - 端子错接：参考图接在端口 0（prompt 位）、固定端子节点接线顺序与 ports 不符；",
    "   - 保存落点：路径落在应用安装目录、后缀与数据类型不符。",
    "3. 输出逐条清单：问题 → 影响 → 建议改法。等用户确认后再改。",
    "4. 全程只读：不要调用 mtnode_canvas_edit / mtnode_app 写动作。",
  ].join("\n");
}

function researchLitReview(args) {
  const topic = String((args && args.topic) || "").trim() || "当前研究课题";
  const canvas = String((args && args.canvas) || "").trim();
  return [
    "# 系统文献综述：" + topic,
    "",
    "通过 `mtnode_research` MCP 工具完成以下流程" + (canvas ? "（画布：" + canvas + "）" : "") + "：",
    "1. `status` 查看课题目录与已有笔记/文献。",
    "2. `search_academic` 检索 OpenAlex / Crossref / arXiv / PubMed / Semantic Scholar。",
    "3. `add_literature` / `import_bibliography` 去重入库并补全摘要与 DOI。",
    "4. `upsert_matrix` 建立文献对比矩阵（研究问题、方法、数据/样本、核心结论、局限性、启示/关联）。",
    "5. `write_note` 产出带 `[@citeKey]` 引用的综述笔记，完成后调用 `audit_evidence` 自检。",
  ].join("\n");
}

function researchRemotionVideo(args) {
  const topic = String((args && args.topic) || "").trim() || "当前研究课题";
  const slug = String((args && args.slug) || "research-video").trim();
  const canvas = String((args && args.canvas) || "").trim();
  return [
    "# 定制 Remotion 学术视频：" + topic,
    "",
    "通过 `mtnode_research` MCP 工具直接使用 MTNode 本地 Remotion 渲染器导出 MP4" + (canvas ? "（画布：" + canvas + "）" : "") + "：",
    "1. `remotion_status` 检查本地 Remotion 环境与允许导入列表。",
    "2. `list_notes` / `read_note` / `get_slide_deck`（slug: `" + slug + "`）读取研究内容。",
    "3. 编写自定义 React / Remotion / Three.js 工程树（`files: { \"Composition.tsx\": \"...\", ... }`，导出 `Main` 与 `inputs`，仅 import `react`, `react-dom`, `remotion`, `three`, `@remotion/three`, `@react-three/fiber` 或相对路径）。",
    "4. 调用 `mtnode_research({ action: \"render_remotion_video\", slug: \"" + slug + "\", files, width: 1920, height: 1080, fps: 30, durationSeconds: 60 })` 渲染输出 MP4。",
  ].join("\n");
}

module.exports = { takeoverCanvas, buildWorkflow, reviewCanvas, researchLitReview, researchRemotionVideo };
