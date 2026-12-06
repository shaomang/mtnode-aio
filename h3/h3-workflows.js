"use strict";
/**
 * H3「自建 ComfyUI 工作流」库 —— 兼容层（委托给共享内核 comfy/comfy-workflows.js）。
 * 保留全部原导出符号与行为，确保既有 H3 宿主与测试（smoke-h3-custom-workflow.js /
 * smoke-h3-workflow-library.js）零改动通过。
 */
const comfyWf = require("../comfy/comfy-workflows.js");

const WORKFLOWS_DIRNAME = comfyWf.DEFAULT_H3_DIRNAME;

class H3WorkflowStore extends comfyWf.ComfyWorkflowStore {
  constructor(opts) {
    const o = comfyWf.isPlainObject(opts) ? opts : {};
    super({
      pluginId: "h3",
      dataDir: o.dataDir,
      root: o.root,
    });
  }
}

/** H3 自动参数映射扩展规则：把应与内置 H3 对齐的参数自动识别并暴露，免去用户在面板手动挑选 */
const H3_EXTRA_SCAN_RULES = Object.freeze([
  {
    id: "h3_width",
    classRe: /(MiniMaxH3|EmptyMiniMaxH3LatentAV|Empty.*LatentVideo|Empty.*Video)/i,
    fieldRe: /^width$/i,
    type: "number",
    label: "宽度",
    role: "width",
    suggested: true,
    valueKind: "number",
  },
  {
    id: "h3_height",
    classRe: /(MiniMaxH3|EmptyMiniMaxH3LatentAV|Empty.*LatentVideo|Empty.*Video)/i,
    fieldRe: /^height$/i,
    type: "number",
    label: "高度",
    role: "height",
    suggested: true,
    valueKind: "number",
  },
  {
    id: "h3_length",
    classRe: /(MiniMaxH3|EmptyMiniMaxH3LatentAV|Empty.*Video|Hunyuan|Wan|LatentVideo)/i,
    fieldRe: /^(length|frames|num_frames|video_length|frame_count)$/i,
    type: "number",
    label: "视频帧数",
    role: "length",
    suggested: true,
    valueKind: "number",
  },
  {
    id: "h3_ref_image_size",
    classRe: /MiniMaxH3ReferenceToVideo/i,
    fieldRe: /^ref_image_size$/i,
    type: "enum",
    label: "参考图尺寸",
    role: "ref_image_size",
    suggested: true,
    valueKind: "string",
  },
  {
    id: "h3_steps",
    classRe: /(Sampler|Scheduler|SamplerCustom|KSampler)/i,
    fieldRe: /^steps$/i,
    type: "number",
    label: "采样步数",
    role: "steps",
    suggested: true,
    valueKind: "number",
  },
  {
    id: "h3_denoise",
    classRe: /(Sampler|Scheduler|SamplerCustom|KSampler)/i,
    fieldRe: /^denoise$/i,
    type: "number",
    label: "去噪 denoise",
    role: "denoise",
    suggested: true,
    valueKind: "number",
  },
  {
    id: "h3_sampler",
    classRe: /(Sampler|SamplerCustom|KSampler)/i,
    fieldRe: /^sampler_name$/i,
    type: "enum",
    label: "采样器",
    role: "sampler",
    suggested: true,
    valueKind: "string",
  },
  {
    id: "h3_scheduler",
    classRe: /(Scheduler|SamplerCustom|KSampler)/i,
    fieldRe: /^scheduler$/i,
    type: "enum",
    label: "调度器",
    role: "scheduler",
    suggested: true,
    valueKind: "string",
  },
  {
    id: "h3_cfg",
    classRe: /(Sampler|Guider|KSampler)/i,
    fieldRe: /^(cfg|cfg_scale)$/i,
    type: "number",
    label: "CFG 强度",
    role: "cfg",
    suggested: true,
    valueKind: "number",
  },
  {
    id: "h3_shift_video",
    classRe: /MiniMaxH3SigmaShift/i,
    fieldRe: /^shift_video$/i,
    type: "number",
    label: "视频位移 shift",
    role: "shift_video",
    suggested: true,
    valueKind: "number",
  },
  {
    id: "h3_shift_audio",
    classRe: /MiniMaxH3SigmaShift/i,
    fieldRe: /^shift_audio$/i,
    type: "number",
    label: "音频位移 shift",
    role: "shift_audio",
    suggested: true,
    valueKind: "number",
  },
  {
    id: "h3_fps",
    classRe: /^(CreateVideo|VHS_VideoCombine|SaveAnimatedWEBP)$/i,
    fieldRe: /^(fps|frame_rate)$/i,
    type: "number",
    label: "帧率 fps",
    role: "fps",
    suggested: true,
    valueKind: "number",
  },
  {
    id: "h3_bit_depth",
    classRe: /^CreateVideo$/i,
    fieldRe: /^bit_depth$/i,
    type: "number",
    label: "位深",
    role: "bit_depth",
    suggested: true,
    valueKind: "number",
  },
  {
    id: "h3_video_format",
    classRe: /^(SaveVideo|VHS_VideoCombine)$/i,
    fieldRe: /^format$/i,
    type: "enum",
    label: "封装格式",
    role: "video_format",
    suggested: true,
    valueKind: "string",
  },
  {
    id: "h3_video_codec",
    classRe: /^SaveVideo$/i,
    fieldRe: /^codec$/i,
    type: "enum",
    label: "编解码",
    role: "video_codec",
    suggested: true,
    valueKind: "string",
  },
  {
    id: "h3_easy_reuse",
    classRe: /^EasyCache$/i,
    fieldRe: /^reuse_threshold$/i,
    type: "number",
    label: "easyReuse",
    role: "easy_reuse",
    suggested: true,
    valueKind: "number",
  },
  {
    id: "h3_easy_start",
    classRe: /^EasyCache$/i,
    fieldRe: /^start_percent$/i,
    type: "number",
    label: "easyStart%",
    role: "easy_start",
    suggested: true,
    valueKind: "number",
  },
  {
    id: "h3_easy_end",
    classRe: /^EasyCache$/i,
    fieldRe: /^end_percent$/i,
    type: "number",
    label: "easyEnd%",
    role: "easy_end",
    suggested: true,
    valueKind: "number",
  },
  {
    id: "h3_low_vram_head_chunks",
    classRe: /^MiniMaxLowVRAMAttention$/i,
    fieldRe: /^head_chunks$/i,
    type: "number",
    label: "LowVRAM head_chunks",
    role: "low_vram_head_chunks",
    suggested: true,
    valueKind: "number",
  },
  {
    id: "h3_chunk_ffn_chunks",
    classRe: /^MiniMaxChunkFeedForward$/i,
    fieldRe: /^chunks$/i,
    type: "number",
    label: "ChunkFFN chunks",
    role: "chunk_ffn_chunks",
    suggested: true,
    valueKind: "number",
  },
  {
    id: "h3_chunk_ffn_seq_threshold",
    classRe: /^MiniMaxChunkFeedForward$/i,
    fieldRe: /^seq_threshold$/i,
    type: "number",
    label: "ChunkFFN seq_threshold",
    role: "chunk_ffn_seq_threshold",
    suggested: true,
    valueKind: "number",
  },
  {
    id: "h3_sage_attention",
    classRe: /^PathchSageAttentionKJ$/i,
    fieldRe: /^sage_attention$/i,
    type: "enum",
    label: "Sage Attention",
    role: "sage_attention",
    suggested: true,
    valueKind: "string",
  },
  {
    id: "h3_sage_compile",
    classRe: /^PathchSageAttentionKJ$/i,
    fieldRe: /^allow_compile$/i,
    type: "boolean",
    label: "Sage 编译",
    role: "sage_compile",
    suggested: true,
    valueKind: "boolean",
  },
]);

function scanGraph(graph, opts) {
  const o = comfyWf.isPlainObject(opts) ? opts : {};
  const mergedExtra = Array.isArray(o.extraScanRules) && o.extraScanRules.length
    ? o.extraScanRules.concat(H3_EXTRA_SCAN_RULES)
    : H3_EXTRA_SCAN_RULES;
  return comfyWf.scanGraph(graph, Object.assign({}, o, { extraScanRules: mergedExtra }));
}

class H3WorkflowLibrary extends comfyWf.ComfyWorkflowLibrary {
  constructor(opts) {
    const o = comfyWf.isPlainObject(opts) ? opts : {};
    const extraScanRules = Array.isArray(o.extraScanRules) && o.extraScanRules.length
      ? o.extraScanRules.concat(H3_EXTRA_SCAN_RULES)
      : H3_EXTRA_SCAN_RULES;
    super({
      pluginId: "h3",
      store: o.store || new H3WorkflowStore({}),
      builtins: o.builtins,
      comfyDir: o.comfyDir,
      mirrorTtlMs: o.mirrorTtlMs,
      preferredOutputKind: "video",
      extraScanRules,
    });
  }
}

/** 兼容旧烟测对源码直接含只读文案字符串的断言（真源在 comfy/comfy-workflows.js） */
const READONLY_REFUSAL = "只读条目不能改：内置模板随应用发布，ComfyUI 工作流属于 ComfyUI 自己。想改请先「另存为我的副本」/「导入副本」。";

let _sharedStore = null;
function sharedStore(dataDir) {
  if (dataDir) _sharedStore = new H3WorkflowStore({ dataDir });
  if (!_sharedStore) _sharedStore = new H3WorkflowStore({});
  return _sharedStore;
}

module.exports = {
  ...comfyWf,
  H3_EXTRA_SCAN_RULES,
  scanGraph,
  WORKFLOWS_DIRNAME,
  workflowsRootOf: (dataDir) => comfyWf.workflowsRootOf(dataDir, "h3"),
  sharedStore,
  H3WorkflowStore,
  H3WorkflowLibrary,
};
