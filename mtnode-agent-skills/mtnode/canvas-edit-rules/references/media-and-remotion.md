# 媒体生成与 Remotion 节点详细规范

仅在工作流涉及 `flux3klein_gen`、`qwenimage_gen`、`video_gen`、`breeze_gen`、`yue_gen`、`remotion` 或 `proc_image` 高级图像参数时按需参考；共同口径另见技能 `mtnode-media-gen-nodes`。

## 1. proc_image（云端文生图 / 图生图）
- **端子**：输入 `0` = 提示词 · `1+` = 数据槽（文本与图像引用都收）；输出 `0` = 图像 · 末位 = 控制出。
- **连参考图即图生图**：且 prompt 中**必须写 `@图像标题`**，否则节点看不到图；一次只出 `1` 张图。
- **高级参数**：
  - `maskOn: true`：蒙版局部重绘（透明区重绘，只认第 1 张参考图；`maskPath` 须用户在节点编辑器涂画；需图像输入 + OpenAI 兼容服务商；与 `ratioLockOn` 同开时以蒙版为准，size 钉成首张参考图尺寸）。
  - `bgRmOn: true`：差分抠图输出透明 PNG（先纯黑再纯白差分，约 2 倍 Token，仅支持参考图下发的服务商生效）。
  - `imgQuality`：`low | medium | high | xhigh | max`（空 = auto；勿传旧版 `standard`/`hd`）。
  - `imgBackground`: `"transparent"` 直出 Alpha PNG（自动补「背景透明」并禁用 `bgRmOn`）。
  - `size`：合法值通过 `canvas_get` 传 `sections:["refs"]` 取，缺省 `2048x1360`。

## 2. flux3klein_gen / qwenimage_gen（本机图像生成 / 编辑）
- **固定端子（非增量）**：输入 `0` = 提示词（text）· `1` = 参考图（image，可多接最多 10 张）· `2` = 控制输入；输出 `0` = 图像 `{kind:"image", path}`（直连 `save` 落 `.png`）· `1` = 控制输出。
- **依赖插件**：需先安装本机插件（`flux3-klein-local` / `qwen-image-local`），无插件时红字停跑。
- **分辨率桶**：只接受预设比例桶（`1:1` 1024² · `16:9` 1344×768 · `3:2` 1248×832 · `4:3` 1152×896 · `2:3` 832×1248 · `3:4` 896×1152 · `9:16` 768×1344），勿传 `size` 或自由像素值。
- **抽卡 / 互斥**：`attempts` 1–10；无 `outputPath`（落资产目录）；与音乐/视频共用本地生成互斥锁。

## 3. video_gen（Minimax H3 / 自建 ComfyUI）
- **`videoMode: "fl2va"`**：控制(0) · 提示词(1) · 首帧(2) · 末帧(3)；输出：视频(0) · 控制(1)。
- **`videoMode: "r2v"`**：控制(0) · 提示词(1) · 参考图 I1–I9(2–10) · 参考视频 V1–V3(11–13) · 参考音频 A1–A3(14–16)。
- **自建工作流（`workflowId` 非空）**：控制(0) · 文本(1) · 素材(2+)。
- **输出**：`outputPath`（`.mp4`），不接 `save`；支持 `duration` (4–15)、`outputRes` (`auto|480p|720p|1080p`)、`postEnabled`、`postInterp`、`useCloudCompute`。

## 4. yue_gen & breeze_gen
- **`yue_gen`（音乐生成）**：入 0 = `style` 风格提示词 · 1 = `lyrics` 歌词 · 2 = `abc` 乐谱 · 3 = 控制；出 0 = 音频 · 1 = 控制。`cot`: `full|melody|off`；`audioDuration`, `cfgScale`, `odeSteps`, `temperature`, `topP`, `topK`, `repetitionPenalty`。由 `outputPath` 写出（不接 `save`）。写提示词与歌词前可先加载 `minimax-music-prompt` / `minimax-music-lyrics`。
- **`breeze_gen`（Breeze TTS 2）**：入 0 = 待合成文本 · 1 = 参考音频 · 2 = 参考文稿 · 3 = 指令 · 4 = 控制；出 0 = 音频 · 1 = 控制。`voice`/`breezeVoice`, `breezeMode` (`auto|clone|design|direction`), `breezeInstruction`, `breezeCfgScale`, `breezeSeed`, `breezeFormat` (`wav|flac|mp3`), `breezePreset`, `breezeGroup`。由 `outputPath` 写出（不接 `save`）。

## 5. remotion（动效视频）
- **端子规则**：未固化前无差别端子（`0, 1, 2...` 连一条长一条，数据线与控制线共用）；固化后由 `remotionInputs` 契约决定，末位为控制口。
- **字段**：`text` 仅作画布展示（构建与运行都不读）；`remotionBuildNote` 进构建 Agent；`tsx` (`Composition.tsx` 导出 `Main`)；`remotionFiles` 源码树；`remotionInputs` `[{key,kind,label,list,required,default}]`；`remotionSize`, `fps` (1–60), `duration` (1–60), `backgroundColor`。
- **输出**：无 `outputPath`，渲染的 `.mp4` 由下游 `save` 节点（`.mp4`）落盘。
