/* renderer/nodes/remotion-node.js — 自 renderer/app-nodes.js 拆分 */
/* ── Remotion 视频节点（应用插件 remotion） */

/* Remotion 输出分辨率预设（宽x高，px）定义在 app.js（REMOTION_SIZES，先加载共用）。 */

/* 老路径遗留：内置台词卡版面的**描述关键词**判定。
   运行期不再读任何描述（功能说明 / 构建描述都不参与出片），这个判定已不在调用链上；
   留着只为说明内置版面当初为什么存在，别把它接回去。 */
const REMOTION_BUILTIN_RE =
  /\{\{\s*(hero|narration|voice|bg)\s*\}\}|台词卡|金边|对话屏|台词框|左[^。\n]{0,12}右[^。\n]{0,12}(框|卡|台词)/;

function wantsBuiltinDialoguePage(desc) {
  return REMOTION_BUILTIN_RE.test(String(desc || ""));
}

/* ═══════════ Remotion 固化工程：源码文件树 + 端子契约（唯一真源） */

/* 极小的 JS 字面量解析器：只吃对象 / 数组 / 字符串 / 数字 / 布尔 / null / 裸标识符，
 * 够解析契约里的这些字面量，且**绝不 eval 模型生成的内容**（模型可能写坏东西）。
 * 注释、尾逗号、TS 的 `as const` 都在外层先剥掉。 */
function remotionParseLiteral(text) {
  const s = String(text || "");
  let i = 0;
  const err = (m) => {
    throw new Error(m + "（偏移 " + i + "）");
  };
  const ws = () => {
    for (;;) {
      while (i < s.length && /\s/.test(s[i])) i++;
      if (s[i] === "/" && s[i + 1] === "/") {
        const nl = s.indexOf("\n", i);
        i = nl < 0 ? s.length : nl + 1;
        continue;
      }
      if (s[i] === "/" && s[i + 1] === "*") {
        const end = s.indexOf("*/", i + 2);
        i = end < 0 ? s.length : end + 2;
        continue;
      }
      return;
    }
  };
  const str = () => {
    const q = s[i++];
    let out = "";
    while (i < s.length) {
      const c = s[i++];
      if (c === q) return out;
      if (c === "\\" && i < s.length) {
        const n = s[i++];
        const map = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", v: "\v" };
        if (n === "u") {
          const hex = s.slice(i, i + 4);
          if (/^[0-9a-fA-F]{4}$/.test(hex)) {
            out += String.fromCharCode(parseInt(hex, 16));
            i += 4;
            continue;
          }
        }
        out += map[n] != null ? map[n] : n;
        continue;
      }
      out += c;
    }
    err("字符串没有收尾引号");
  };
  const ident = () => {
    const m = /^[A-Za-z_$][\w$]*/.exec(s.slice(i));
    if (!m) err("这里应该是一个值");
    i += m[0].length;
    return m[0];
  };
  const value = () => {
    ws();
    const c = s[i];
    if (c === undefined) err("值缺失");
    if (c === "{" || c === "[") return container();
    if (c === '"' || c === "'" || c === "`") return str();
    if (c === "-" || c === "+" || /[0-9.]/.test(c)) {
      const m = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/.exec(s.slice(i));
      if (!m) err("数字写法认不出");
      i += m[0].length;
      return Number(m[0]);
    }
    const id = ident();
    if (id === "true") return true;
    if (id === "false") return false;
    if (id === "null" || id === "undefined") return null;
    /* 裸词当字符串（TS 里 kind: image 这种没加引号的写法照样认） */
    return id;
  };
  const container = () => {
    ws();
    const open = s[i++];
    const close = open === "{" ? "}" : "]";
    const out = open === "{" ? {} : [];
    for (;;) {
      ws();
      if (s[i] === close) {
        i++;
        return out;
      }
      if (i >= s.length) err("容器没有收尾");
      if (open === "{") {
        const k =
          s[i] === '"' || s[i] === "'" || s[i] === "`" ? str() : String(ident());
        ws();
        if (s[i] !== ":") err("对象键后面缺少冒号");
        i++;
        out[k] = value();
      } else {
        out.push(value());
      }
      ws();
      if (s[i] === ",") {
        i++;
        continue;
      }
      if (s[i] === close) {
        i++;
        return out;
      }
      err("容器里缺少逗号或收尾");
    }
  };
  const v = value();
  ws();
  return v;
}

/* 从源码里抠出顶层 `export const inputs = [...]` 的字面量正文（字符串 / 注释感知的括号配对） */
function remotionContractLiteralOf(src) {
  const text = String(src || "");
  const m = /export\s+(?:const|let|var)\s+inputs\b[^=\n]*=/.exec(text);
  if (!m) return "";
  let i = text.indexOf("[", m.index + m[0].length);
  if (i < 0) return "";
  const start = i;
  let depth = 0;
  let quote = null;
  for (; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === quote && text[i - 1] !== "\\") quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      quote = c;
      continue;
    }
    if (c === "/" && text[i + 1] === "/") {
      const nl = text.indexOf("\n", i);
      i = nl < 0 ? text.length : nl;
      continue;
    }
    if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end < 0 ? text.length : end + 1;
      continue;
    }
    if (c === "[") depth++;
    else if (c === "]") {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  /* 有 `export const inputs` 但方括号没闭合：null（调用方报「契约语法坏了」），
     与「压根没有契约」的空串区分开 */
  return null;
}

const REMOTION_INPUT_KINDS = ["image", "audio", "video", "text", "number", "boolean", "json"];

/* 契约项归一 → { contract, warnings } */
function remotionNormalizeContractInput(arr) {
  const contract = [];
  const warnings = [];
  const seen = new Set();
  for (const raw of Array.isArray(arr) ? arr : []) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      warnings.push(I18n.t("契约里有一项不是对象，已忽略"));
      continue;
    }
    const key = String(raw.key || "").trim();
    if (!/^[A-Za-z_$][\w$]*$/.test(key)) {
      warnings.push(I18n.t("契约项的 key 不合法（须是标识符）：") + (key || "(空)"));
      continue;
    }
    if (seen.has(key)) {
      warnings.push(I18n.t("契约 key 重复，只保留第一项：") + key);
      continue;
    }
    seen.add(key);
    let kind = String(raw.kind || "text").toLowerCase();
    if (REMOTION_INPUT_KINDS.indexOf(kind) < 0) {
      warnings.push(I18n.t("契约项「") + key + I18n.t("」的 kind 不认识，按 text 处理：") + kind);
      kind = "text";
    }
    contract.push({
      key,
      kind,
      label: String(raw.label || "").trim() || key,
      list: !!raw.list,
      required: !!raw.required,
      ...(raw.default !== undefined ? { default: raw.default } : {}),
    });
  }
  return { contract, warnings };
}

/* 解析契约 → { contract, warnings, error } */
function remotionParseContract(src) {
  const lit = remotionContractLiteralOf(src);
  if (lit === null) return { contract: [], warnings: [], error: I18n.t("inputs 契约的方括号没有闭合") };
  if (!lit) return { contract: [], warnings: [], error: "" };
  let arr;
  try {
    arr = remotionParseLiteral(lit);
  } catch (e) {
    return {
      contract: [],
      warnings: [],
      error: I18n.t("端子契约解析失败：") + ((e && e.message) || String(e)),
    };
  }
  if (!Array.isArray(arr))
    return { contract: [], warnings: [], error: I18n.t("端子契约 inputs 必须是一个数组") };
  const norm = remotionNormalizeContractInput(arr);
  return { contract: norm.contract, warnings: norm.warnings, error: "" };
}

/* 节点上的固化工程：{ files, contract, builtAt, hasSource }
 * 来源优先级：remotionFiles（构建产物 / 多文件） > tsxTsx（老的直出单文件） */
function remotionProjectOf(node) {
  const n = node || {};
  const files = n.remotionFiles;
  if (files && typeof files === "object" && String(files["Composition.tsx"] || "").trim()) {
    const contract = Array.isArray(n.remotionInputs) && n.remotionInputs.length
      ? n.remotionInputs
      : remotionParseContract(files["Composition.tsx"]).contract;
    return { files, contract, builtAt: Number(n.remotionBuiltAt) || 0, hasSource: true };
  }
  const one = String(n.tsxTsx || "").trim();
  if (one) {
    return {
      files: { "Composition.tsx": one },
      contract: remotionParseContract(one).contract,
      builtAt: 0,
      hasSource: true,
    };
  }
  return { files: null, contract: [], builtAt: 0, hasSource: false };
}

/* 工程文件名校验：相对 src/ 的路径，不许越界 */
function remotionSafeFileName(name) {
  const n = String(name || "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (!n || n.indexOf("\0") >= 0) return "";
  const parts = n.split("/");
  for (const p of parts) if (!p || p === "." || p === "..") return "";
  return n;
}

/* 静态校验（保存 / 构建后立刻跑，不渲染）： */
function remotionStaticCheck(files, entryName) {
  const errors = [];
  const warnings = [];
  const tree = files && typeof files === "object" ? files : {};
  const entry = String(entryName || "Composition.tsx");
  const names = Object.keys(tree).filter((k) => String(tree[k] || "").trim());
  if (!names.length) errors.push(I18n.t("还没有源码：先点「构建」让 agent 生成，或在设置里粘贴代码"));
  if (names.indexOf(entry) < 0)
    errors.push(I18n.t("入口文件缺失：") + entry);
  const exists = (spec, fromName) => {
    /* 相对 import 按「当前文件所在目录 + 段」解析（支持 ../，不许越出 src/ 根） */
    const parts = remotionSafeFileName(fromName).split("/").slice(0, -1);
    for (const seg of String(spec || "").split("/")) {
      if (!seg || seg === ".") continue;
      if (seg === "..") {
        if (!parts.length) return false;
        parts.pop();
        continue;
      }
      parts.push(seg);
    }
    const joined = parts.join("/");
    if (!joined) return false;
    if (Object.prototype.hasOwnProperty.call(tree, joined)) return true;
    for (const ext of [".tsx", ".ts", ".jsx", ".js", ".css", ".json"]) {
      if (Object.prototype.hasOwnProperty.call(tree, joined + ext)) return true;
    }
    if (Object.prototype.hasOwnProperty.call(tree, joined + "/index.tsx")) return true;
    if (Object.prototype.hasOwnProperty.call(tree, joined + "/index.ts")) return true;
    return false;
  };
  let contractFound = false;
  for (const name of names) {
    const src = String(tree[name] || "");
    const bad = [];
    for (const spec of collectImportSpecs(src)) {
      if (spec.startsWith(".")) {
        if (!exists(spec, name)) bad.push(spec);
        continue;
      }
      if (!customImportAllowed(spec)) bad.push(spec);
    }
    if (bad.length)
      errors.push(
        name +
          I18n.t(" 里有不允许的 import：") +
          bad.join(", ") +
          I18n.t("（只允许 react / remotion / three 与工程内的相对文件）"),
      );
    if (name === entry) {
      if (!/export\s+(?:const|let|var|function|class)\s+Main\b|export\s+default\b/.test(src))
        errors.push(I18n.t("入口没有导出 Main 组件（export const Main = ...）"));
    }
    if (remotionContractLiteralOf(src)) contractFound = true;
  }
  if (!contractFound)
    warnings.push(I18n.t("源码里没有 export const inputs 契约：端子不会自动生成（只有控制口）"));
  const parsed = remotionParseContract(String(tree[entry] || ""));
  if (parsed.error) errors.push(parsed.error);
  for (const w of parsed.warnings) warnings.push(w);
  return { ok: errors.length === 0, errors, warnings, contract: parsed.contract };
}

/* 收集已接线的数据输入 → [{ index, key, text }]。 */
function remotionInputList(node) {
  const out = [];
  const contract = remotionContractOf(node);
  for (const w of wiresTo(node.id)) {
    const idx = Number(w.toIndex);
    if (!(idx >= 0)) continue;
    if (typeof wireFromIsControl === "function" && wireFromIsControl(w)) continue;
    if (contract.length && idx >= contract.length) continue; /* 控制口 */
    const src = nodeById(w.from);
    if (!src) continue;
    let text = "";
    const v = valueFromWire(w, node, 0);
    if (v && typeof v === "object") {
      if (v.path) text = String(v.path);
      else if (v.text != null) text = String(v.text);
      else if (v.url) text = pathFromMediaValue(v);
    } else if (v != null) {
      text = String(v);
    }
    if (!text && src.imageAsset) text = String(src.imageAsset);
    if (!text) {
      const d = displayValueOf(src, node);
      if (d && d.image) text = String(d.image);
      else if (d && d.text != null) text = String(d.text);
    }
    text = String(text || "").trim();
    if (text) out.push({ index: idx, key: contract.length ? contract[idx].key : "", text });
  }
  return out;
}

/* 「台词节拍表」→ 每句起帧（打字节拍）。接头里接了一路满足下面形态的文本时， */
function remotionBeatStarts(inputs, fps) {
  const list = (Array.isArray(inputs) ? inputs : []).map((x) => String((x && x.text) || ""));
  const out = [];
  const f = Math.max(1, Number(fps) || 30);
  for (const text of list) {
    const rows = String(text || "").split(/\r?\n/);
    const starts = [];
    for (const row of rows) {
      const line = row.trim();
      if (!line) continue;
      /* ① 竖线分列：倒数第 3 列是「起(s)」 */
      if (line.includes("|")) {
        const cells = line.split("|").map((s) => s.trim());
        if (cells.length < 4) continue;
        const startCell = cells[cells.length - 3];
        /* 表头行（起(s)）没有数字，跳过 */
        if (!/\d/.test(String(startCell))) continue;
        const n = Number(String(startCell).replace(/[^\d.\-]/g, ""));
        if (!isFinite(n)) continue;
        starts.push(n);
        continue;
      }
      /* ② 时间码开头 */
      const m = line.match(/^(\d+(?:\.\d+)?)\s*(?:s|秒)\b/) || line.match(/^(\d+(?:\.\d+)?)\s+[^\d\s]/);
      if (m) starts.push(Number(m[1]));
    }
    if (starts.length >= 2) {
      let inc = true;
      for (let i = 1; i < starts.length; i++) if (!(starts[i] > starts[i - 1])) inc = false;
      if (inc) {
        const frames = starts.map((s) => Math.round(s * f));
        if (frames.length > out.length) {
          out.length = 0;
          out.push(...frames);
        }
      }
    }
  }
  return out;
}

/* ── 构建期：agent 写工程 → 静态校验 → 短试渲染验证 → 失败回灌自修（最多 3 轮） */

/* 构建目录（与渲染工程同一颗节点目录下的 build/，不污染 src/） */
function remotionBuildDir(node, ws) {
  const root = String(ws || "").replace(/[\\/]+$/, "");
  const id = String((node && node.id) || "default").replace(/[^\w.-]/g, "") || "default";
  return root + "/.mtnode/remotion/" + id + "/build";
}

/* 构建描述（构建弹窗里那段需求）与节点功能说明（node.text）是**两件事**： */
function remotionBuildNoteOf(node) {
  return node ? String(node.remotionBuildNote == null ? "" : node.remotionBuildNote) : "";
}

/* 构建提示词：多文件工程 + 端子契约 + 素材约定（与主进程的注入规则同源）。
 * 需求正文只认 opt.note（构建弹窗里填的那段），不读 node.text。 */
function remotionBuildPrompt(node, opt) {
  opt = opt || {};
  const w = opt.width || 1280;
  const h = opt.height || 720;
  const fps = opt.fps || 30;
  const dur = opt.duration || 5;
  const dir = opt.buildDir || "";
  const prev = String(opt.prevCode || "").trim();
  const err = String(opt.error || "").trim();
  const header = err
    ? I18n.t("上一轮构建的合成代码没通过验证，请修好它（只改必要的文件，别推倒重写）。") +
      "\n\n" +
      I18n.t("验证报错：") +
      "\n" +
      err +
      "\n\n"
    : "";
  return (
    header +
    PS(
      "node.remotion_build",
      I18n.t("你是 MTNode 里 Remotion 视频节点的构建器。按下面的需求，写出一份**可本地渲染**的 Remotion React 工程。"),
    ) +
    "\n\n" +
    I18n.t("需求：") +
    "\n" +
    String(opt.note || "").trim() +
    "\n\n" +
    I18n.t("工程目录（用文件工具直接写入这里，不要写到别处）：") +
    dir +
    "/src/\n" +
    I18n.t("硬约束（必须全部满足）：") +
    "\n" +
    "1. " +
    I18n.t("入口是 src/Composition.tsx，必须 `export const Main`（React 组件），根容器用 <AbsoluteFill>，不要包 <Composition>。") +
    "\n" +
    "2. " +
    I18n.t("可以拆成多个文件（相对 import，例如 ./components/Title），文件都放在 src/ 下；只允许 import \"react\" / \"remotion\" / 工程内相对文件，禁止任何其它 npm 包（不许 npm install）。") +
    "\n" +
    "3. " +
    I18n.t("在入口里声明端子契约，宿主据此自动生成节点端子：") +
    "\n" +
    "   export const inputs = [\n" +
    "     { key: \"hero\", kind: \"image\", label: \"主图\", required: true },\n" +
    "     { key: \"voice\", kind: \"audio\", label: \"旁白\" },\n" +
    "     { key: \"lines\", kind: \"text\", label: \"台词\", list: true },\n" +
    "   ];\n" +
    "   " +
    I18n.t("kind 只能是 image / audio / video / text / number / boolean / json；list: true = 这颗端子可接多路（值变成数组）；key 就是组件的 props 键。") +
    "\n" +
    "4. " +
    I18n.t("组件签名写成 `export const Main: React.FC<Props> = (props) => ...`，Props 与契约一一对应；缺省值要能兜住（没接线时也要能渲染）。") +
    "\n" +
    "5. " +
    I18n.t("画面尺寸 ") +
    w +
    "×" +
    h +
    "、" +
    fps +
    " fps、" +
    dur +
    I18n.t(" 秒；用 useVideoConfig() 读 width/height/fps/durationInFrames，不要硬编码总帧数，动画按帧插值。") +
    "\n" +
    "6. " +
    I18n.t("素材 props 的取值约定（宿主注入）：image 收到 data URL 字符串，直接 <Img src={v}/>；audio / video 收到 public/ 下的裸文件名，必须用 remotion 的 staticFile(v) 包一层再给 <Audio>/<OffthreadVideo>；数组端子收到字符串数组。") +
    "\n" +
    "7. " +
    I18n.t("interpolate 的 inputRange 必须严格递增且不重复；循环里按 i 算帧号时用 Math.max 兜底。") +
    "\n" +
    "8. " +
    I18n.t("样式用内联 style 对象；文字默认中文。") +
    "\n" +
    "9. " +
    I18n.t("不要跑渲染、不要改工程目录以外的文件、不要写 package.json。") +
    "\n\n" +
    (prev
      ? I18n.t("下面是当前已有的工程源码（迭代时在此基础上改）：") + "\n\n" + prev + "\n\n"
      : "") +
    I18n.t("完成后用一两句话说明你改了哪些文件即可，代码本身写进文件，不要贴在回复里。")
  );
}

/* 把 build/src 下的文件读回来 → { "Composition.tsx": "..." }（相对 src/）
 * 只收 since 之后写过的文件（避免上一轮遗留的孤儿文件混进来） */
async function remotionReadBuildTree(buildDir, since) {
  const root = buildDir + "/src";
  const files = {};
  let count = 0;
  const walk = async (dir, rel) => {
    let r;
    try {
      r = await window.api.fileReadDir(dir);
    } catch {
      return;
    }
    const entries = (r && r.entries) || [];
    for (const ent of entries) {
      const childRel = rel ? rel + "/" + ent.name : ent.name;
      if (ent.isDir) {
        if (ent.name === "node_modules" || ent.name.startsWith(".")) continue;
        await walk(dir + "/" + ent.name, childRel);
        continue;
      }
      if (!/\.(tsx|ts|jsx|js|css|json|md|txt)$/i.test(ent.name)) continue;
      /* ent.mtime 是毫秒（file:readDir 口径）；只收本次构建开始之后写出的文件，
         免得上一版构建遗留的文件混进这一版工程 */
      if (since && Number(ent.mtime || 0) && Number(ent.mtime) < since - 2000) continue;
      if (count >= 40) continue;
      let txt = "";
      try {
        const t = await window.api.fileReadText(dir + "/" + ent.name);
        txt = typeof t === "string" ? t : String((t && (t.content != null ? t.content : t.text)) || "");
      } catch {
        continue;
      }
      if (!String(txt || "").trim()) continue;
      if (txt.length > 400000) continue;
      files[childRel] = txt;
      count++;
    }
  };
  await walk(root, "");
  return files;
}

/* 读节点当前工程的源码拼成一段（给 agent 迭代时参考） */
function remotionProjectCodeText(project) {
  const files = (project && project.files) || {};
  return Object.keys(files)
    .sort()
    .map((n) => "// ── " + n + " ──\n" + String(files[n] || ""))
    .join("\n\n");
}

/* 构建 Agent 的模型三项：空 = 跟随全局默认（dshRunOnce 自己回落到设置里的默认） */
function remotionBuildAgentOpts(node) {
  return {
    provider: String(node.buildProvider || "").trim() || undefined,
    model: String(node.buildModel || "").trim() || undefined,
    preset: String(node.buildPreset || "").trim() || undefined,
    effort: String(node.buildEffort || "").trim() || undefined,
  };
}

/* 构建 / 重建（节点上「构建」按钮与设置窗按钮共用）：
 *   轮次 ≤3：agent 写工程 → 静态校验 → 短试渲染 → 通过即固化；不通过把报错回灌再修。
 *   3 轮仍不过：**不动现有源码**（保留上一版可用工程），只把报错写在节点上。 */
async function remotionBuildNode(node, opts) {
  opts = opts || {};
  if (!node || node.running) return;
  const ws = String(typeof wfWorkspace === "function" ? wfWorkspace() : "").trim();
  if (!ws) {
    const msg = I18n.t("Remotion 构建需要画布工作目录：先在顶栏「工作目录」选一个文件夹");
    node.remotionBuildError = msg;
    toast(msg, "warn");
    renderCanvas();
    return;
  }
  /* 构建需求只认构建描述（弹窗里填的那段 / 显式 opts.note）：节点功能说明（node.text）
     不参与构建。空着不构建 —— 不退回功能说明、也不退回上一次的值。 */
  const note = String(opts.note != null ? opts.note : remotionBuildNoteOf(node)).trim();
  if (!note) {
    const msg = I18n.t("请先点「构建」，在弹窗里填写构建需求，再开始构建");
    node.remotionBuildError = msg;
    toast(msg, "warn");
    renderCanvas();
    return;
  }
  node.remotionBuildNote = note;
  if (typeof dshRunOnce !== "function") {
    toast(I18n.t("本机 Agent 网关不可用（设置 · Agent / DSH 里检查）"), "err");
    return;
  }
  const { width, height } = remotionSizeWH(node);
  const duration = Math.max(1, Math.min(60, Number(node.duration) || 5));
  const fps = Math.max(1, Math.min(60, Number(node.fps) || 30));
  const buildDir = remotionBuildDir(node, ws);
  const startedAt = Date.now();
  const prevProject = remotionProjectOf(node);
  const prevCode = opts.fresh ? "" : remotionProjectCodeText(prevProject);

  node.remotionBuildError = "";
  node.remotionVerifyError = "";
  node.remotionBuildPct = 1;
  node.remotionStatus = I18n.t("构建中：agent 正在写工程…");
  renderCanvas();
  /* 构建目录先建出来：agent 的写工具只负责写文件，目录不存在时可能先失败一次 */
  try {
    if (window.api && window.api.fileMkdir) await window.api.fileMkdir(buildDir + "/src");
  } catch {}
  try {
    let lastError = "";
    let nextFiles = null;
    let nextContract = [];
    let verify = null;
    for (let round = 1; round <= 3; round++) {
      node.remotionBuildPct = 4 + (round - 1) * 30;
      node.remotionStatus =
        round === 1
          ? I18n.t("构建中：agent 正在写工程…")
          : I18n.t("构建中：第 ") + round + I18n.t(" 轮，agent 正在按报错修复…");
      renderCanvas();
      const prompt = remotionBuildPrompt(node, {
        width,
        height,
        fps,
        duration,
        buildDir,
        note,
        prevCode: round === 1 ? prevCode : "",
        error: lastError,
      });
      const text = await dshRunOnce(prompt, {
        node,
        workspace: ws,
        writeRoots: [buildDir],
        noCanvas: true,
        systemPrompt:
          PS(
      "node.remotion_write",
      I18n.t("你是 Remotion 动效工程构建器，只负责在给定目录里写 React 源码文件。"),
    ),
        ...remotionBuildAgentOpts(node),
      });
      void text;
      const files = await remotionReadBuildTree(buildDir, startedAt);
      if (!Object.keys(files).length) {
        lastError = I18n.t("agent 没有写出任何源码文件（构建目录：") + buildDir + "/src）";
        continue;
      }
      const check = remotionStaticCheck(files, "Composition.tsx");
      if (!check.ok) {
        lastError = check.errors.join("\n");
        continue;
      }
      nextFiles = files;
      nextContract = check.contract;
      node.remotionBuildPct = 60 + (round - 1) * 10;
      node.remotionStatus = I18n.t("构建中：短试渲染验证…");
      renderCanvas();
      verify = await remotionRunVerify(node, {
        files,
        contract: check.contract,
        description: note,
        width,
        height,
        fps,
        duration: Math.min(2, duration),
      });
      if (verify && verify.ok) {
        lastError = "";
        break;
      }
      lastError =
        (verify && (verify.error || verify.message)) || I18n.t("试渲染失败（没有返回原因）");
      node.remotionVerifyError = lastError;
    }
    if (!nextFiles || !verify || !verify.ok) {
      node.remotionBuildError = lastError || I18n.t("构建失败");
      node.remotionStatus = I18n.t("构建失败：") + node.remotionBuildError;
      toast(I18n.t("构建失败（已保留上一版源码）"), "err");
      renderCanvas();
      scheduleSave();
      return;
    }
    /* 固化：文件树 + 契约 + 时间；老的单文件直出字段清掉，避免两套源码并存 */
    node.remotionFiles = nextFiles;
    node.remotionInputs = nextContract;
    node.remotionBuiltAt = Date.now();
    node.tsx = String(nextFiles["Composition.tsx"] || "");
    node.tsxTsx = "";
    node.remotionVerifyError = "";
    const kept = remotionPruneOrphanWires(node, prevProject.contract);
    node.remotionBuildPct = 100;
    node.remotionStatus =
      I18n.t("已固化：") +
      Object.keys(nextFiles).length +
      I18n.t(" 个文件 · ") +
      nextContract.length +
      I18n.t(" 颗端子") +
      (kept
        ? I18n.t("；已断开 ") + kept + I18n.t(" 条契约里已不存在的接线")
        : "");
    toast(I18n.t("构建完成并已固化，运行只走脚本渲染"), "ok");
    renderCanvas();
    scheduleSave();
  } catch (e) {
    node.remotionBuildError = (e && e.message) || String(e);
    node.remotionStatus = I18n.t("构建失败：") + node.remotionBuildError;
    renderCanvas();
    scheduleSave();
  }
}

/* 构建弹窗（本次需求的核心入口）：点「构建」才弹这一只窗，只在窗里填这次构建的需求。 */
function remotionOpenBuildDialog(node) {
  if (!node) return Promise.resolve();
  if (typeof mtDialogForm !== "function") {
    toast(I18n.t("构建弹窗不可用（界面脚本未就绪）"), "err");
    return Promise.resolve();
  }
  /* 首次开窗做一次无损迁移：老画布上 node.text 写的构建需求 → 构建描述（node.text 不动） */
  if (node.remotionBuildNote == null) node.remotionBuildNote = String(node.text || "");
  const project = remotionProjectOf(node);
  const st = { fresh: false };
  return mtDialogForm({
    title: I18n.t("构建 Remotion 工程"),
    msg: project.hasSource
      ? I18n.t("已有固化工程：默认在它上面迭代，Agent 只改必要的文件。")
      : I18n.t("还没有工程：Agent 会按这段构建需求写出一份可本地渲染的 Remotion 工程。"),
    textarea: {
      label: I18n.t("构建需求（这次要让 Agent 做出什么视频）"),
      value: remotionBuildNoteOf(node),
      rows: 9,
      placeholder: I18n.t(
        "画面、节奏、文字、素材怎么用…（只用于构建；节点的「功能说明」不会发给 Agent）",
      ),
      requiredMsg: I18n.t("构建需求不能为空：先写清楚要做什么，再开始构建"),
    },
    requireText: true,
    custom: (host) => {
      const lab = document.createElement("label");
      lab.style.display = "flex";
      lab.style.alignItems = "center";
      lab.style.gap = "6px";
      lab.style.marginTop = "10px";
      lab.style.fontSize = "12px";
      lab.style.cursor = "pointer";
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = false;
      cb.addEventListener("change", () => {
        st.fresh = !!cb.checked;
      });
      const txt = document.createElement("span");
      txt.textContent = project.hasSource
        ? I18n.t("忽略现有源码，从头重建（不勾 = 在现有源码上迭代）")
        : I18n.t("忽略现有源码，从头重建（当前还没有源码，勾不勾都一样）");
      lab.appendChild(cb);
      lab.appendChild(txt);
      host.appendChild(lab);
    },
    hint: I18n.t(
      "构建会调用一次构建 Agent，并做静态校验 + 短试渲染验证；通过后固化成脚本，之后运行不再调模型。",
    ),
    actions: [
      { id: "cancel", label: I18n.t("取消") },
      { id: "build", label: I18n.t("开始构建"), primary: true },
    ],
  }).then((r) => {
    if (!r || r.action !== "build") return;
    const note = String(r.text || "").trim();
    if (!note) return; /* requireText 已经拦过；这里只是兜底，绝不退回旧值 */
    node.remotionBuildNote = note;
    if (typeof scheduleSave === "function") scheduleSave();
    return remotionBuildNode(node, { note, fresh: st.fresh });
  });
}

/* 契约重建后：同 key 的接线跟着 key 挪到新端子号上；契约里已消失的 key 断开并计数 */
function remotionPruneOrphanWires(node, prevContract) {
  const prev = Array.isArray(prevContract) ? prevContract : [];
  const contract = remotionContractOf(node);
  if (!S.wf || !Array.isArray(S.wf.wires)) return 0;
  const newIndex = new Map();
  contract.forEach((c, i) => {
    if (c && c.key) newIndex.set(String(c.key), i);
  });
  let dropped = 0;
  const kept = [];
  for (const w of S.wf.wires) {
    if (!w || w.rel || w.to !== node.id) {
      kept.push(w);
      continue;
    }
    const idx = Number(w.toIndex) || 0;
    const isCtrl = typeof wireFromIsControl === "function" && wireFromIsControl(w);
    if (idx >= prev.length) {
      /* 老控制口（末位）= 新控制口：控制线保留并挪到新的末位号；数据线断开 */
      if (isCtrl) {
        w.toIndex = contract.length;
        kept.push(w);
      } else dropped++;
      continue;
    }
    const key = prev[idx] && prev[idx].key;
    if (isCtrl || !key || !newIndex.has(String(key))) {
      /* 上一版没有契约（老的无差别端子）时 key 为空：位置不可信，按「已消失」处理 */
      dropped++;
      continue;
    }
    w.toIndex = newIndex.get(String(key));
    kept.push(w);
  }
  if (dropped || kept.length !== (S.wf.wires || []).length) {
    S.wf.wires = kept;
    if (typeof renderCanvas === "function") renderCanvas();
  }
  return dropped;
}

/* 短试渲染（构建验证 / 设置窗「试渲染」）：不占全局音视频互斥锁（共识） */
async function remotionRunVerify(node, p) {
  if (!window.api || !window.api.remotionVerify) {
    return { ok: false, error: I18n.t("Remotion 插件未就绪（请先在插件中安装）") };
  }
  try {
    const r = await window.api.remotionVerify({
      nodeId: node.id,
      workflowId: (S.wf && S.wf.id) || "",
      workspace: String(typeof wfWorkspace === "function" ? wfWorkspace() : "").trim(),
      files: p.files,
      contract: p.contract || [],
      description: p.description || "",
      durationSeconds: p.duration || 2,
      fps: p.fps,
      width: p.width,
      height: p.height,
    });
    return r || { ok: false, error: I18n.t("试渲染没有返回结果") };
  } catch (e) {
    return { ok: false, error: (e && e.message) || String(e) };
  }
}

/* import 白名单与说明符扫描：渲染层的静态校验（remotionStaticCheck）要用，必须在这里有一份。 */
const CUSTOM_IMPORT_ALLOWED = /^(?:react|react-dom|remotion|three|@remotion\/three|@react-three\/fiber)(?:\/|$)/;

/* 模块说明符是否在白名单内（react / remotion 与相对路径放行） */
function customImportAllowed(spec) {
  const s = String(spec || "");
  return s[0] === "." || s[0] === "/" || CUSTOM_IMPORT_ALLOWED.test(s);
}

/* 扫出源码里全部模块说明符（静态 import / require() / 动态 import()） */
function collectImportSpecs(src) {
  const specs = [];
  const push = (s) => {
    if (s && specs.indexOf(s) < 0) specs.push(s);
  };
  let m;
  const reStatic = /(?:^|[\s;{}])import\s[^'"`]*?['"]([^'"]+)['"]/g;
  while ((m = reStatic.exec(src))) push(m[1]);
  const reCall = /(?:require|import)\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  while ((m = reCall.exec(src))) push(m[1]);
  return specs;
}

/* 字段级「保存即静态校验」：改完源码立即校验并重算端子（试渲染另点） */
function remotionApplySourceEdit(node, files) {
  /* 上一版契约要在覆盖 remotionInputs 之前取：接线按 key 翻译到新端子号 */
  const prevContract = remotionContractOf(node);
  const check = remotionStaticCheck(files, "Composition.tsx");
  node.remotionFiles = files;
  node.tsx = String(files["Composition.tsx"] || "");
  node.tsxTsx = "";
  if (check.ok) {
    node.remotionInputs = check.contract;
    node.remotionBuiltAt = Date.now();
    node.remotionVerifyError = "";
    node.remotionBuildError = "";
  } else {
    node.remotionBuildError = check.errors.join("\n");
  }
  const dropped = remotionPruneOrphanWires(node, prevContract);
  return { ok: check.ok, errors: check.errors, warnings: check.warnings, contract: check.contract, dropped };
}

/* 工程文件树归一：{ "相对 src/ 的路径": 源码 }。
   画布编辑接口（remotionFiles）与源码编辑器共用同一条路径校验；任何一项不合法就整份
   拒绝 —— 宁可一个字都没写，也不在节点上留半棵工程。 */
function remotionFilesNormalize(raw) {
  if (raw == null) return { files: null, error: "" };
  if (typeof raw !== "object" || Array.isArray(raw))
    return {
      files: null,
      error: I18n.t('remotionFiles 需是 { "文件路径": "源码" } 对象（路径相对 src/）'),
    };
  const files = {};
  for (const [rawName, src] of Object.entries(raw)) {
    let name = remotionSafeFileName(rawName);
    if (name && /^src\//i.test(name)) name = name.slice(4);
    if (!name)
      return {
        files: null,
        error: I18n.t("工程文件路径不合法（须是相对 src/ 的路径，不许 ../ 越界）：") + rawName,
      };
    if (typeof src !== "string")
      return { files: null, error: I18n.t("工程文件内容必须是字符串：") + name };
    files[name] = src;
  }
  return { files, error: "" };
}

/* 画布编辑接口写 Remotion 工程（Agent 侧唯一入口；applyNodePatch 的 remotion 分支调它）： */
function applyRemotionSourcePatch(node, patch, warnings) {
  if (!node || node.kind !== "remotion" || !patch) return false;
  const warn = (m) => {
    if (warnings) warnings.push(m);
  };
  const who = "（" + (node.title || node.id) + "）";
  let changed = false;
  if (patch.remotionFiles != null) {
    const norm = remotionFilesNormalize(patch.remotionFiles);
    if (norm.error) warn(norm.error + who);
    else if (!Object.keys(norm.files || {}).length)
      warn(I18n.t("remotionFiles 是空对象，未写入工程源码") + who);
    else {
      const r = remotionApplySourceEdit(node, norm.files);
      changed = true;
      for (const w of r.warnings || []) warn(w + who);
      if (!r.ok) {
        for (const e of r.errors || [])
          warn(I18n.t("工程源码静态校验未通过：") + e);
        warn(
          I18n.t(
            "源码已写入，但端子契约保持上一版（修好源码后重写一次 remotionFiles，或在设置里「保存并校验」）",
          ) + who,
        );
      }
      if (r.dropped)
        warn(I18n.t("契约里已不存在的接线已断开：{n} 条", { n: r.dropped }) + who);
    }
  }
  if (patch.remotionInputs != null) {
    if (!Array.isArray(patch.remotionInputs))
      warn(I18n.t("remotionInputs 需是契约数组 [{key,kind,label,list,required,default}]") + who);
    else {
      const norm = remotionNormalizeContractInput(patch.remotionInputs);
      const prev = remotionContractOf(node);
      node.remotionInputs = norm.contract;
      node.remotionBuiltAt = Date.now();
      changed = true;
      for (const w of norm.warnings) warn(w + who);
      const dropped = remotionPruneOrphanWires(node, prev);
      if (dropped)
        warn(I18n.t("契约里已不存在的接线已断开：{n} 条", { n: dropped }) + who);
    }
  }
  return changed;
}

function remotionSizeWH(node) {
  const raw = String(node && node.size || "").trim();
  const m = raw.match(/^(\d{2,5})\s*[x×]\s*(\d{2,5})$/);
  if (m) return { width: Number(m[1]) || 1280, height: Number(m[2]) || 720 };
  return { width: 1280, height: 720 };
}

/* 老路径遗留：单文件直出（tsxTsx）时代的 LLM 提示词模板。
 * 运行期已不再调模型（现场生成整体下线，构建改走 remotionBuildPrompt），本函数不在调用链上；
 * 保留仅为历史对照，别接回去。 */
function remotionTsxPrompt(desc, opt) {
  opt = opt || {};
  const w = opt.width || 1280;
  const h = opt.height || 720;
  const fps = opt.fps || 30;
  const dur = opt.duration || 5;
  return (
    I18n.t("请为下面这段视频描述编写一个完整的 Remotion Composition.tsx 文件（React 动效合成）。\n") +
    I18n.t("视频描述：") +
    "“" +
    desc +
    "”\n\n" +
    I18n.t("输出要求（必须全部满足）：") +
    "\n" +
    "1. " +
    I18n.t("只输出一个完整的 TypeScript 源文件，不要解释、不要 Markdown 代码围栏，文件内容从 import 开始到文件末尾。") +
    "\n" +
    "2. " +
    I18n.t("仅允许从 \"remotion\" 和 \"react\" 导入（例如 react 的 useState/useMemo，remotion 的 AbsoluteFill/useCurrentFrame/useVideoConfig/interpolate/spring/Sequence/Img/Audio/Easing 等）；禁止导入任何其它 npm 包。") +
    "\n" +
    "3. " +
    I18n.t("导出组件名必须是 Main（export const Main: React.FC = ...），并使用 AbsoluteFill 作为根容器。") +
    "\n" +
    "4. " +
    I18n.t("必须使用 useVideoConfig() 读取 width/height/fps/durationInFrames，不要硬编码视频尺寸与总帧数。") +
    "\n" +
    "5. " +
    I18n.t("时长按 ") +
    dur +
    I18n.t(" 秒 × ") +
    fps +
    I18n.t(" fps 设计动画节奏；动效要连贯自然（淡入淡出 / 位移 / 缩放 / 颜色过渡至少两种），内容贴合描述，文字用中文。") +
    "\n" +
    "6. " +
    I18n.t("所有样式用内联 style 对象（style={{...}}），不要 CSS 文件、不要 class 选择器；颜色用十六进制。") +
    "\n" +
    "7. " +
    I18n.t("代码必须可被 TypeScript 直接编译（宽松配置下），不要使用未定义变量，不要在顶层执行副作用。") +
    "\n" +
    "8. " +
    I18n.t("interpolate 的 inputRange 关键帧数组必须严格递增且元素不重复（从小到大，如 [0,20,60]）；在 map / 循环里按 i 计算关键帧时，后一个帧号必须严格大于前一个（可用 Math.max 兜底），否则渲染会直接失败。") +
    "\n\n" +
    I18n.t("Remotion API 速查：") +
    "\n" +
    "- useCurrentFrame(): " +
    I18n.t("当前帧号") +
    "\n" +
    "- interpolate(frame, [a,b], [c,d], {extrapolateLeft/Right: \"clamp\"}): " +
    I18n.t("数值插值（inputRange 必须严格递增、元素不重复）") +
    "\n" +
    "- spring({frame, fps, config: {damping, stiffness, mass}}): " +
    I18n.t("弹性动画 0→1") +
    "\n" +
    "- <Sequence from={n}>…</Sequence>: " +
    I18n.t("子序列延迟") +
    "\n" +
    "- <Img src={\"...\"}/> / <Audio src={\"...\"}/>: " +
    I18n.t("图像 / 音频（本任务不提供外部资源，可不使用）") +
    "\n" +
    "- opacity/transform 过渡示例：opacity: interpolate(frame,[0,20],[0,1],{extrapolateRight:\"clamp\"})；transform: `translateY(${interpolate(...)}px)`" +
    "\n" +
    I18n.t("画面尺寸 ") +
    w +
    "×" +
    h +
    "，" +
    I18n.t("参考它设计字号与元素布局（可用百分比 / 相对计算）。")
  );
}

/* 老路径遗留：描述里的 @引用解析（构建描述与功能说明都不再支持 @ 引用）。
 * 不在调用链上，保留仅为历史对照。 */
function remotionResolveRefs(desc, node) {
  const text = String(desc || "");
  const cands = typeof refCandidates === "function" ? refCandidates(node) : [];
  const unresolved = [];
  if (!text || !cands.length) return { prompt: text, unresolved };
  const prompt = mapAtMentions(text, atRefNamesFor(cands), (hit, raw) => {
    const tok = hit.name || hit.token;
    const c = findCandidateByTitle(cands, tok);
    if (c) return "「" + c.title + "」";
    if (tagByAtToken(tok)) return raw;
    unresolved.push(tok);
    return raw;
  });
  return { prompt, unresolved };
}

async function playRemotionNode(node, quiet) {
  if (!window.api || !window.api.remotionGenerate) {
    toast(I18n.t("Remotion 插件未就绪（请先在插件中安装）"), "err");
    return;
  }
  /* 串行链出队后由 mediaRunPrestart 先点亮了运行态：放行这一次交接 */
  if (node.running && !node._prestart) return;
  if (mediaRunStopped(node)) {
    mediaGenMarkDropped(node, false);
    return;
  }
  /* 全局音视频互斥预检：友好提示（宿主仍会强制取锁） */
  try {
    const st = await window.api.remotionStatus();
    if (!st || !st.installed || !st.runtimeReady) {
      const msg = I18n.t("Remotion 插件尚未安装或未就绪（请先在「插件 · Remotion 动效视频」中安装）");
      node.error = msg;
      node.remotionStatus = msg;
      if (!quiet) toast(msg, "warn");
      renderCanvas();
      return;
    }
    /* 已就绪：同步一次插件缓存，让节点「未安装」警示条及时消失 */
    if (typeof refreshAppPluginsCache === "function") refreshAppPluginsCache();
    const lock = st.lock;
    if (lock && lock.nodeId && lock.nodeId !== node.id) {
      node.error = mediaGenLockBusyMsg(lock);
      node._busyErrAt = Date.now(); /* 见 app.js sweepStaleMediaBusyErrors：新报的别当场扫掉 */
      node.remotionStatus = node.error;
      if (!quiet) toast(node.error, "warn");
      renderCanvas();
      return;
    }
  } catch (_) {}

  /* 运行期一个描述都不读：node.text 是**功能说明**（只给人看），构建描述只在构建时用。 */
  const remotionInputs = remotionInputList(node);
  const runNote = remotionBuildNoteOf(node).trim();
  /* 包内产物的描述指纹：优先构建描述；老画布还没有构建描述时退回 node.text（兼容存量） */
  const artifactDesc = runNote || String(node.text || "").trim();

  /* ── 固化优先（本节点的核心契约） */
  const project = remotionProjectOf(node);
  const frozen = project.hasSource;

  /* ── 直出合成代码优先 ──
     节点里贴了 node.tsxTsx（合成源码）时就按它渲染，不再被内置版面顶掉。 */
  const inlineTsx = frozen ? "" : String(node.tsxTsx || "").trim();

  /* ── 包内中间产物（工作流自带的合成代码） */
  let reusedTsx = "";
  if (!frozen && !inlineTsx) {
    const tsxArt = typeof wfArtifactOf === "function" ? wfArtifactOf(node, "tsx") : null;
    if (tsxArt) {
      if (typeof wfArtifactAckIfNeeded === "function") {
        const okAck = await wfArtifactAckIfNeeded(node);
        if (!okAck) {
          node.remotionStatus = I18n.t("已取消");
          renderCanvas();
          return;
        }
      }
      const txt = await wfArtifactReadText(tsxArt);
      if (
        txt &&
        typeof wfArtifactMatches === "function" &&
        wfArtifactMatches(node, tsxArt, artifactDesc)
      )
        reusedTsx = txt;
    }
  }
  /* 内置版面：未固化、没贴代码、也没有可复用的包内工程 —— 素材 / 语音 / 台词全由端子注入。
     一条线都没接时没有可渲染的东西：提示先构建（运行期不再有模型兜底）。 */
  const wantsBuiltinPage = !frozen && !inlineTsx && !reusedTsx;
  if (wantsBuiltinPage && !remotionInputs.length) {
    const msg = I18n.t("请先点「构建」把工程固化下来，或接入素材 / 语音 / 台词再运行");
    node.remotionStatus = msg;
    renderCanvas();
    if (!quiet) toast(msg, "warn");
    return;
  }

  /* 运行期不再要文本模型：三条零模型路径（固化工程 / 直出代码 / 包内复用 / 内置版面）
     都不调 LLM —— 「无模型」闸门与服务商校验一并取消，构建那一步才验模型。 */

  /* ── 画布工作目录闸门（remotion 的工程与成片都落在这里）──
     <工作目录>/.mtnode/remotion/<节点 id>/ 是宿主唯一的写作点：没有工作目录就没有合法落点，
     绝不退回插件安装目录（那条路会把用户代码写进会被升级覆盖、还要重启才生效的现场）。 */
  const remotionWs = String(typeof wfWorkspace === "function" ? wfWorkspace() : "").trim();
  if (!remotionWs) {
    node.error = I18n.t(
      "Remotion 需要画布工作目录：先在顶栏「工作目录」选一个文件夹再跑（渲染工程与成片会落在 <工作目录>/.mtnode/remotion/<节点>）",
    );
    node.remotionStatus = node.error;
    renderCanvas();
    if (!quiet) toast(node.error, "warn");
    return;
  }

  node.running = true;
  node.error = null;
  node._abKey = uid("ab");
  beginNodeRun(node);
  node.remotionStatus = frozen
    ? I18n.t("已固化：脚本渲染中…")
    : wantsBuiltinPage
      ? I18n.t("内置版面：准备素材…")
      : I18n.t("复用工程源码：渲染中…");
  node.remotionPct = 2;
  renderCanvas();

  const { width, height } = remotionSizeWH(node);
  const duration = Math.max(1, Math.min(60, Number(node.duration) || 5));
  const fps = Math.max(1, Math.min(60, Number(node.fps) || 30));
  let tsx = "";
  if (frozen) {
    /* 固化路径：文件树直接交给主进程，一个模型都不碰 */
    tsx = String((project.files || {})["Composition.tsx"] || "");
    node.remotionPct = 4;
  } else if (wantsBuiltinPage) {
    /* 内置版面：不给 tsx，主进程按结构化参数出模板，素材与台词由下面的 inputs 注入 */
    tsx = "";
  } else {
    /* 节点里贴的合成代码 / 复用的包内工程：不调模型，直接把这份代码交给主进程渲染 */
    tsx = String(reusedTsx || inlineTsx || "").trim();
    if (tsx) node.tsx = tsx;
    node.remotionPct = 4;
    renderCanvas();
  }

  const seed = nextMediaGenSeed(node);
  const t0 = Date.now();
  let ranOk = false;
  try {
    if (node._aborted || !node.running || mediaRunStopped(node)) {
      node.error = null;
      node.remotionStatus = I18n.t("已取消");
      node.remotionPct = 0;
      renderCanvas();
      syncRemotionToSession(node, { desc: runNote, cancelled: true });
      return;
    }
    /* 合成代码优先级：固化工程 > 节点里贴的 tsxTsx / 复用的包内工程；
       内置版面两者都不传，由主进程按结构化参数出模板。 */
    const directTsx = frozen
      ? ""
      : wantsBuiltinPage
        ? ""
        : String(tsx || "").trim() || String(node.tsxTsx || "").trim();
    const r = await window.api.remotionGenerate({
      nodeId: node.id,
      workflowId: (S.wf && S.wf.id) || "",
      /* 画布工作目录：宿主据此把渲染工程与成片落到 <工作目录>/.mtnode/remotion/<节点 id>/
         （路径一律由应用注入，工作目录里不出现任何硬编码路径） */
      workspace: remotionWs,
      /* 固化工程（多文件）：主进程把整棵树写进工程 src/，入口固定 Composition.tsx */
      files: frozen ? project.files : undefined,
      /* 端子契约：主进程据此把已接线输入组装成 props（媒体内联、数组、标量） */
      contract: frozen ? project.contract : undefined,
      /* 动效合成：单文件路径（老节点现场生成 / 直出代码），宿主采用为 src/Composition.tsx */
      prompt: directTsx,
      tsx: directTsx,
      /* 描述原文：运行期不再有描述语义（功能说明只给人看、构建描述只在构建时用），
         固定传空串 —— 主进程按 inputs 与结构化参数出内置版面。 */
      description: "",
      /* 全部已接线数据输入（固化时带 key；老节点无差别端子）：视频 / 图片 → hero，音频 → voice，文本 → narration */
      inputs: remotionInputs,
      /* 打字节拍：接头里若有一路「台词节拍表」，把每句起帧交给模板（成片跟随语音朗读） */
      beatStarts: wantsBuiltinPage ? remotionBeatStarts(remotionInputs, fps) : [],
      backgroundColor: String(node.bgColor || "").trim() || undefined, // 底色（未填则主进程取默认）
      /* 内置版面的标题：节点标题（描述不再参与画面内容） */
      title: String(node.title || "").trim().slice(0, 60) || I18n.t("Remotion 视频"),
      subtitle: "",
      durationSeconds: duration,
      fps,
      width,
      height,
      seed,
    });
    if (node._aborted || (r && (r.error === "cancelled" || r.error === "stopped" || r.cancelled))) {
      node.error = null;
      node.remotionStatus = I18n.t("已取消");
      node.remotionPct = 0;
      syncRemotionToSession(node, { desc: runNote, cancelled: true });
      return;
    }
    if (!r || !r.ok) {
      const err = (r && (r.message || r.error)) || I18n.t("渲染失败");
      if (String(err) === "busy_other_node" || (r && r.error === "busy_other_node")) {
        node.error = I18n.t("已有音视频生成任务进行中，已中断本节点（全局仅 1 个，禁止并行）");
        node._busyErrAt = Date.now();
      } else if (String(err) === "cancelled" || String(err) === "stopped") {
        node.error = null;
        node.remotionStatus = I18n.t("已取消");
        syncRemotionToSession(node, { desc: runNote, cancelled: true });
        return;
      } else {
        node.error = String(err);
      }
      node.remotionStatus = node.error;
      if (!quiet) toast(node.error, "err");
      syncRemotionToSession(node, { desc: runNote, ok: false, error: node.error });
      return;
    }
    const path = String(r.path || r.outputPath || "");
    if (!path) throw new Error(I18n.t("渲染完成但未返回输出路径"));
    node.output = { kind: "video", path, text: path };
    node.ranAt = Date.now();
    ranOk = true;
    node.remotionPct = 100;
    node.remotionStatus = mediaGenDoneMsg(Date.now() - t0);
    if (!quiet) toast(I18n.t("视频已生成：") + path, "ok");
    syncRemotionToSession(node, {
      desc: runNote,
      ok: true,
      tsx,
      path,
      size: width + "x" + height,
      fps,
      duration,
      elapsed: Date.now() - t0,
    });
  } catch (e) {
    if (node._aborted) {
      node.error = null;
      node.remotionStatus = I18n.t("已取消");
      syncRemotionToSession(node, { desc: runNote, cancelled: true });
    } else {
      node.error = (e && e.message) || String(e);
      node.remotionStatus = node.error;
      if (!quiet) toast(node.error, "err");
      syncRemotionToSession(node, { desc: runNote, ok: false, error: node.error });
    }
  } finally {
    const wasStopped = mediaRunStopped(node);
    node.running = false;
    node._aborted = false;
    renderCanvas();
    scheduleSave();
    /* 生成成功：触发控制输出端子（默认端口1，多输出自定义工作流取末位控制端） */
    const ctrlOut =
      isCustomVideoGen(node) && typeof comfyCustomOutputSpecs === "function"
        ? comfyCustomOutputSpecs(node).length
        : 1;
    if (!wasStopped && ranOk && !node.error && nodeHasOutputContent(node))
      await fireControlOutgoing(node, ctrlOut, new Set([node.id]));
  }
}

/* Remotion 节点生成记录 → 绑定智能会话（参照 syncAgentTaskToSession 口径）： */
function syncRemotionToSession(node, info) {
  if (!node || !node.agentSessionId || !info) return;
  const list = agentSessions();
  const sess = list.find((s) => s.id === node.agentSessionId);
  if (!sess) return;
  /* user：本次生成描述（_src:'node-desc' 去重，参照 syncAgentTaskToSession 的 hasUser） */
  const desc = String((info && info.desc) || "").trim();
  if (desc) {
    const marked = sess.messages.find((m) => m._src === "node-desc");
    if (marked) {
      if (marked.content !== desc) marked.content = desc;
    } else {
      const hasUser = sess.messages.some(
        (m) => m.role === "user" && m.content === desc,
      );
      if (!hasUser)
        sess.messages.push({
          role: "user",
          content: desc,
          _src: "node-desc",
          at: Date.now(),
        });
    }
  }
  /* assistant：结果摘要（成功=输出路径+分辨率/fps/时长/耗时+TSX；失败=错误信息；取消=已取消），hasAi 去重 */
  const lines = [];
  if (info.cancelled) {
    lines.push(I18n.t("生成已取消"));
  } else if (!info.ok || info.error) {
    lines.push(I18n.t("生成失败：") + String(info.error || I18n.t("未知错误")));
  } else {
    const meta = [];
    if (String(info.size || "").trim())
      meta.push(String(info.size).trim().replace("x", "×"));
    if (info.duration != null) meta.push(info.duration + "s");
    if (info.fps != null) meta.push(info.fps + "fps");
    if (info.elapsed != null) meta.push((info.elapsed / 1000).toFixed(1) + "s");
    lines.push(
      I18n.t("生成完成：视频已输出到 ") +
        String(info.path || "") +
        (meta.length ? "（" + meta.join(" · ") + "）" : ""),
    );
  }
  const tsx = String(info.tsx || node.tsx || "").trim();
  if (tsx) {
    lines.push(I18n.t("生成的动效代码（TSX）："));
    lines.push("```tsx");
    lines.push(tsx);
    lines.push("```");
  }
  const summary = lines.join("\n");
  if (summary) {
    const hasAi = sess.messages.some(
      (m) => m.role === "assistant" && m.content === summary,
    );
    if (!hasAi) sess.messages.push(assistantMsgFromNode(node, summary));
  }
  /* 生成记录真的写进了这条绑定会话：点名它盖一次时间戳（不是「当前活动会话」） */
  sess.updatedAt = Date.now();
  agentMarkSessionDirty(sess.id);
}

/* 全局媒体生成串行链：video_gen / yue_gen 共享主进程单一后端， */
let _mediaGenChain = Promise.resolve();
/**
 * 本地模型显存释放钩子（renderer/app-vram.js + 主进程 local-model-vram.js）：
 *   起跑前释放**其他**本地后端（别人的显存先还回去），跑完（成功 / 失败 / 被终止都算）
 *   再释放本次自己这个后端 —— 同一模型连跑第二次时，上一轮的模型与残留不会带进下一轮
 *   （minimax H3 连续运行偶发卡死就是这一类）。
 * 纪律：任何释放失败都**不判本次运行失败**；节点没在跑（排队中被终止）/ 桥就绪不了时直接跳过。
 */
function vramHookSkipped(node) {
  if (!node || mediaRunStopped(node)) return true;
  if (node.useCloudCompute === true) return true;
  if (typeof nodeKindCloudOnlyByVram === "function" && nodeKindCloudOnlyByVram(node.kind)) return true;
  return false;
}
function mediaRunPrestart(node) {
  if (!node || !node.id || node.running) return;
  node.running = true;
  beginNodeRun(node);
  node._prestart = true;
  try {
    const ui = ensureBackendUiState(node);
    ui.genPct = 2;
    ui.genMsg = vramHookSkipped(node)
      ? I18n.t("正在匹配云端算力…")
      : I18n.t("正在释放显存，准备起跑…");
  } catch (_) {}
  renderCanvas();
  if (S._deferCanvasForFieldEdit && typeof refreshNodeEl === "function") {
    try {
      refreshNodeEl(node.id);
    } catch (_) {}
  }
  try {
    updateRunQueuePanel();
  } catch (_) {}
}
function isCloudComputeNodeRun(node) {
  return !!(
    node &&
    node.useCloudCompute === true &&
    window.MTNodeCompute &&
    typeof window.MTNodeCompute.resolveTargetFor === "function" &&
    window.MTNodeCompute.resolveTargetFor(node)
  );
}
