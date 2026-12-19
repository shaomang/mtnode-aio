"use strict";
/* ═══════════════════════════════════════════════════════════════════════════
 * MTNode · MiniMax H3 无限流 V2 工作流构造器（h3/h3-wuxian-v2.js）
 *
 * 将 Acheng 无限流 V2 的 4 条实测管线清洗并规范化为纯后端 API 图（无 UI 装饰 / Set-Get /
 * 阻塞调试预览节点），完美对接 MTNode video_gen R2V 多参考端口、=== 多段续写循环与远端算力安全：
 *   · drama      — 文戏流（12 步 8+4 双采循环：DMAD + Combat V2 + VBVR V2）
 *   · drama_fast — 文戏极速流（10 步 4+6 双采循环：轻量速出预览/文戏）
 *   · action     — 武戏流（15 步 12+3 双采循环：Turbo R2V/FL2V + Combat V2/V3 + Motion Repair）
 *   · dance_mv   — 舞蹈/MV流（14 步 10+4 双采循环：Turbo 8+4 + Motion Repair + 可选母带音乐节拍同步）
 *
 * 纯 Node 实现，零 Electron / DOM 依赖。
 * ═══════════════════════════════════════════════════════════════════════════ */

const WUXIAN_V2_VARIANTS = Object.freeze({
  drama: Object.freeze({
    key: "drama",
    titlePrefix: "video/H3_wuxian_drama",
    hasMvAudio: false,
    pass1Sampler: "er_sde",
    pass1Sigmas: "1.0, 0.996, 0.988, 0.975, 0.954, 0.916, 0.825, 0.700, 0.565",
    pass1Loras: Object.freeze([
      Object.freeze({ name: "dmad_minimax_h3_8step_full_critic_comfyui.safetensors", strength: 0.31, label: "一采 LoRA 1 · DMAD 8步加速 (Critic)" }),
      Object.freeze({ name: "H3_Combat_V2.safetensors", strength: 0.6, label: "一采 LoRA 2 · H3_Combat_V2 动态" }),
      Object.freeze({ name: "H3真实质感影帝表演.safetensors", strength: 0.35, optional: true, label: "一采 LoRA 3 · 影帝表演质感" }),
      Object.freeze({ name: "H3-Licon-VBVR-I2V-V2.safetensors", strength: 0.45, label: "一采 LoRA 4 · VBVR-I2V-V2 细节" }),
    ]),
    pass2Sampler: "lcm",
    pass2Sigmas: "0.565, 0.430, 0.290, 0.145, 0",
    pass2Loras: Object.freeze([
      Object.freeze({
        name: "minimax_h3_DMAD_4step_full_lora_avg_rank_39_bf16.safetensors",
        strength: 1.0,
        optional: true,
        fallback: "dmad_minimax_h3_4step_full_critic_comfyui.safetensors",
        label: "二采 LoRA 1 · DMAD 4步精修 (r39)",
      }),
      Object.freeze({ name: "H3_Combat_V2.safetensors", strength: 0.35, label: "二采 LoRA 2 · H3_Combat_V2 动态" }),
      Object.freeze({ name: "H3-Licon-VBVR-I2V-V2.safetensors", strength: 0.35, label: "二采 LoRA 3 · VBVR-I2V-V2 细节" }),
    ]),
  }),

  drama_fast: Object.freeze({
    key: "drama_fast",
    titlePrefix: "video/H3_wuxian_drama_fast",
    hasMvAudio: false,
    pass1Sampler: "er_sde",
    pass1Sigmas: "1.0, 0.998, 0.972973, 0.953, 0.923077",
    pass1Loras: Object.freeze([
      Object.freeze({ name: "dmad_minimax_h3_8step_full_critic_comfyui.safetensors", strength: 0.31, label: "一采 LoRA 1 · DMAD 8步加速 (Critic)" }),
      Object.freeze({ name: "H3_Combat_V2.safetensors", strength: 0.6, label: "一采 LoRA 2 · H3_Combat_V2 动态" }),
      Object.freeze({ name: "H3真实质感影帝表演.safetensors", strength: 0.35, optional: true, label: "一采 LoRA 3 · 影帝表演质感" }),
      Object.freeze({ name: "H3-Licon-VBVR-I2V-V2.safetensors", strength: 0.45, label: "一采 LoRA 4 · VBVR-I2V-V2 细节" }),
    ]),
    pass2Sampler: "lcm",
    pass2Sigmas: "0.923077, 0.822, 0.666667, 0.470588, 0.260870, 0.157143, 0.0",
    pass2Loras: Object.freeze([
      Object.freeze({
        name: "minimax_h3_DMAD_4step_full_lora_avg_rank_39_bf16.safetensors",
        strength: 1.0,
        optional: true,
        fallback: "dmad_minimax_h3_4step_full_critic_comfyui.safetensors",
        label: "二采 LoRA 1 · DMAD 4步精修 (r39)",
      }),
      Object.freeze({ name: "H3_Combat_V2.safetensors", strength: 0.35, label: "二采 LoRA 2 · H3_Combat_V2 动态" }),
      Object.freeze({ name: "H3-Licon-VBVR-I2V-V2.safetensors", strength: 0.35, label: "二采 LoRA 3 · VBVR-I2V-V2 细节" }),
    ]),
  }),

  action: Object.freeze({
    key: "action",
    titlePrefix: "video/H3_wuxian_action",
    hasMvAudio: false,
    pass1Sampler: "er_sde",
    pass1Sigmas: "1.0, 0.996, 0.990, 0.981, 0.968, 0.951, 0.929, 0.912, 0.857, 0.761, 0.666, 0.569, 0.453",
    pass1Loras: Object.freeze([
      Object.freeze({ name: "minimax_h3_ref2v_turbo_8step_v1.1_768p_comfyui_bf16.safetensors", strength: 0.3, label: "一采 LoRA 1 · Ref2V Turbo 8步 v1.1" }),
      Object.freeze({ name: "H3_Combat_V2.safetensors", strength: 0.65, label: "一采 LoRA 2 · H3_Combat_V2 动作" }),
      Object.freeze({ name: "Motion_Repair_V2.safetensors", strength: 0.45, label: "一采 LoRA 3 · Motion_Repair_V2 修复" }),
      Object.freeze({ name: "受击反应(1).safetensors", strength: 0.35, optional: true, label: "一采 LoRA 4 · 受击反应" }),
    ]),
    pass2Sampler: "euler",
    pass2Sigmas: "0.453, 0.32, 0.16, 0",
    pass2Loras: Object.freeze([
      Object.freeze({
        classType: "MiniMaxH3LoRACompatibilityLoaderT8Advanced",
        name: "minimax_h3_fl2v_lightx2v_turbo_4step_v0.1_comfy.safetensors",
        strength: 0.65,
        fileAlphaPolicy: "legacy_tensor_only",
        prefixPolicy: "legacy",
        optional: true,
        fallback: "minimax_h3_fl2v_turbo_4step_v1.2_768p_comfyui_bf16.safetensors",
        label: "二采 LoRA 1 · FL2V LightX2V 4步 [T8]",
      }),
      Object.freeze({ name: "H3_COMBAT_V3.safetensors", strength: 0.5, label: "二采 LoRA 2 · H3_COMBAT_V3 招式精修" }),
      Object.freeze({ name: "Motion_Repair_V2.safetensors", strength: 0.3, label: "二采 LoRA 3 · Motion_Repair_V2 修复" }),
      Object.freeze({ name: "受击反应(1).safetensors", strength: 0.2, optional: true, label: "二采 LoRA 4 · 受击反应" }),
    ]),
  }),

  dance_mv: Object.freeze({
    key: "dance_mv",
    titlePrefix: "video/H3_wuxian_dance_mv",
    hasMvAudio: true,
    pass1Sampler: "er_sde",
    pass1Sigmas: "1.0, 0.996, 0.989, 0.978, 0.962, 0.940, 0.910, 0.845, 0.755, 0.655, 0.550",
    pass1Loras: Object.freeze([
      Object.freeze({ name: "minimax_h3_ref2v_turbo_8step_v1.1_768p_comfyui_bf16.safetensors", strength: 0.85, label: "一采 LoRA 1 · Ref2V Turbo 8步 v1.1" }),
      Object.freeze({ name: "minimax_h3_fl2v_turbo_8step_v1.1_768p_comfyui_bf16.safetensors", strength: 0.5, label: "一采 LoRA 2 · FL2V Turbo 8步 v1.1" }),
      Object.freeze({ name: "DANCE-minimax-h3.safetensors", strength: 0.65, optional: true, label: "一采 LoRA 3 · DANCE-minimax-h3 舞蹈" }),
      Object.freeze({ name: "舞蹈卡点滑块.safetensors", strength: 1.35, optional: true, label: "一采 LoRA 4 · 舞蹈卡点滑块" }),
      Object.freeze({ name: "Motion_Repair_V2.safetensors", strength: 0.3, label: "一采 LoRA 5 · Motion_Repair_V2 修复" }),
      Object.freeze({ name: "MysticXXX_MMH3-V1.safetensors", strength: 0.35, optional: true, label: "一采 LoRA 6 · MysticXXX 质感" }),
    ]),
    pass2Sampler: "er_sde",
    pass2Sigmas: "0.550, 0.420, 0.285, 0.145, 0",
    pass2Loras: Object.freeze([
      Object.freeze({
        name: "minimax_h3_fl2v_turbo_4step_v1.2_768p_comfyui_resized_avg_rank_64_bf16.safetensors",
        strength: 1.0,
        optional: true,
        fallback: "minimax_h3_fl2v_turbo_4step_v1.2_768p_comfyui_bf16.safetensors",
        label: "二采 LoRA 1 · FL2V Turbo 4步 v1.2 r64",
      }),
      Object.freeze({ name: "DANCE-minimax-h3.safetensors", strength: 0.65, optional: true, label: "二采 LoRA 2 · DANCE-minimax-h3 舞蹈" }),
      Object.freeze({ name: "舞蹈卡点滑块.safetensors", strength: 0.35, optional: true, label: "二采 LoRA 3 · 舞蹈卡点滑块" }),
      Object.freeze({ name: "Motion_Repair_V2.safetensors", strength: 0.3, label: "二采 LoRA 4 · Motion_Repair_V2 修复" }),
      Object.freeze({ name: "MysticXXX_MMH3-V1.safetensors", strength: 0.35, optional: true, label: "二采 LoRA 5 · MysticXXX 质感" }),
    ]),
  }),
});

const RESOLUTION_ASPECT_OPTIONS = Object.freeze([
  "1:1 (Square)",
  "2:3 (Portrait Photo)",
  "3:2 (Photo)",
  "3:4 (Portrait Standard)",
  "4:3 (Standard)",
  "9:16 (Portrait Widescreen)",
  "16:9 (Widescreen)",
  "21:9 (Ultrawide)",
]);

function addLoraChain(nodes, baseLink, startId, specs) {
  let prev = baseLink;
  let id = startId;
  for (const spec of specs) {
    const nid = String(id++);
    const classType = spec.classType || "LoraLoaderModelOnly";
    const inputs =
      classType === "MiniMaxH3LoRACompatibilityLoaderT8Advanced"
        ? {
            model: prev,
            lora_name: spec.name,
            strength_model: spec.strength,
            file_alpha_policy: spec.fileAlphaPolicy || "legacy_tensor_only",
            prefix_policy: spec.prefixPolicy || "legacy",
          }
        : {
            model: prev,
            lora_name: spec.name,
            strength_model: spec.strength,
          };
    const node = { class_type: classType, inputs };
    const meta = {};
    if (spec.label) meta.title = spec.label;
    if (spec.optional) meta.mtnode_optional_lora = true;
    if (spec.fallback) meta.mtnode_fallback_lora = spec.fallback;
    if (Object.keys(meta).length) node._meta = meta;
    nodes[nid] = node;
    prev = [nid, 0];
  }
  return prev;
}

/** 构造清洗后的「无限流 V2」纯后端 API 图 */
function buildWuxianV2Graph(variantKey, uploadedStub, params) {
  const cfg = WUXIAN_V2_VARIANTS[String(variantKey || "drama").trim()] || WUXIAN_V2_VARIANTS.drama;
  const stub = uploadedStub && typeof uploadedStub === "object" ? uploadedStub : {};
  const p = params && typeof params === "object" ? params : {};

  const refs = Array.isArray(stub.refs)
    ? stub.refs
    : ["__optional_ref_image_0__", "__optional_ref_image_1__", "__optional_ref_image_2__"];
  const videos = Array.isArray(stub.videos)
    ? stub.videos
    : ["__optional_ref_video_0__", "__optional_ref_video_1__", "__optional_ref_video_2__"];
  const audios = Array.isArray(stub.audios)
    ? stub.audios
    : ["__optional_ref_audio_0__", "__optional_ref_audio_1__", "__optional_ref_audio_2__"];

  const nodes = {
    /* 1. 模型与注意力基座（严格要求指定 Hybrid DiT + Ultra Heretic CLIP + VAE，缺则通过 COMMUNITY_MODELS 自动拉取或报错提示，禁止降级替代） */
    "575": {
      class_type: "UNETLoader",
      inputs: {
        unet_name: "minimax_h3_hybrid_fl2va_ref2va_b25-49-int8.safetensors",
        weight_dtype: "default",
      },
      _meta: { mtnode_prefer_hybrid_unet: true },
    },
    "128": {
      class_type: "CLIPLoader",
      inputs: {
        clip_name: "qwen3vl_32b_minimax_h3_ultra_uncensored_heretic_int8_convrot.safetensors",
        type: "minimax",
        device: "default",
      },
    },
    "119": {
      class_type: "VAELoader",
      inputs: {
        vae_name: "minimax_h3_video_vae_fp16.safetensors",
      },
    },
    "120": {
      class_type: "VAELoader",
      inputs: {
        vae_name: "minimax_h3_audio_vae_fp32.safetensors",
      },
    },
    "277": {
      class_type: "MiniMaxH3SigmaShift",
      inputs: {
        model: ["575", 0],
        shift_video: Number.isFinite(Number(p.shiftVideo)) ? Number(p.shiftVideo) : 12,
        shift_audio: Number.isFinite(Number(p.shiftAudio)) ? Number(p.shiftAudio) : 3,
      },
    },
    "278": {
      class_type: "ModelAttentionBackend",
      inputs: {
        model: ["277", 0],
        attention: String(p.attentionBackend || "comfy kitchen attention"),
      },
    },

    /* 2. 多段提示词装配器（支持 === 分段 + & N & 单段秒数，#1 默认空串不硬编码原作者测试词） */
    "1": {
      class_type: "PrimitiveStringMultiline",
      inputs: {
        value: "",
      },
    },
    "11": {
      class_type: "PrimitiveInt",
      inputs: {
        value: 1,
      },
    },
    "10": {
      class_type: "PrimitiveInt",
      inputs: {
        value: 0,
      },
    },
    "132": {
      class_type: "PrimitiveFloat",
      inputs: {
        value: Number.isFinite(Number(p.durationSec))
          ? Number(p.durationSec)
          : Number.isFinite(Number(p.defaultDurationSec))
            ? Number(p.defaultDurationSec)
            : 10,
      },
      _meta: { title: "视频总时长 (秒)" },
    },
    "1202": {
      class_type: "StringConcatenate",
      inputs: {
        string_a:
          "===1===2===3===4===5===6===7===8===9===10===11===12===13===14===15===16===17===18===19===20===21===22===23===24===25===26===27===28===29===30===",
        string_b: ["1", 0],
        delimiter: "\n",
      },
    },
    "1203": {
      class_type: "RegexExtract",
      inputs: {
        string: ["1202", 0],
        regex_pattern: "===(\\d+)(?:===(?=\\s*\\S)(?:(?!===(?=\\s*\\S))[\\s\\S])*){30}\\Z",
        mode: "First Group",
        case_insensitive: false,
        multiline: false,
        dotall: false,
        group_index: 1,
      },
    },
    "1204": {
      class_type: "easy convertAnything",
      inputs: {
        "*": ["1203", 0],
        output_type: "int",
      },
    },
    "12": {
      class_type: "ComfyMathExpression",
      inputs: {
        expression: "max(1, (a * (a > 0) + max(c, ceil(d / 15)) * (a <= 0)) - b + 1)",
        "values.a": ["10", 0],
        "values.b": ["11", 0],
        "values.c": ["1204", 0],
        "values.d": ["132", 0],
      },
    },
    "1320": {
      class_type: "ComfyMathExpression",
      inputs: {
        expression: "a / max(1, b)",
        "values.a": ["132", 0],
        "values.b": ["12", 1],
      },
    },
    "14": {
      class_type: "easy forLoopStart",
      inputs: Object.assign(
        {
          total: ["12", 1],
        },
        cfg.hasMvAudio ? { initial_value4: ["1589", 0] } : {},
      ),
    },
    "13": {
      class_type: "ComfyMathExpression",
      inputs: {
        expression: "a + b",
        "values.a": ["14", 1],
        "values.b": ["11", 0],
      },
    },
    "709": {
      class_type: "ComfyMathExpression",
      inputs: {
        expression: "min(a - 1, max(0, b - 1))",
        "values.a": ["13", 1],
        "values.b": ["1204", 0],
      },
    },
    "703": {
      class_type: "StringFormat",
      inputs: {
        "values.a": ["709", 1],
        f_string: "\\A(?:(?:(?!===)[\\s\\S])*===){{{a}}}((?:(?!===)[\\s\\S])*)(?:===|\\Z)",
      },
    },
    "2": {
      class_type: "RegexExtract",
      inputs: {
        string: ["1", 0],
        regex_pattern: ["703", 0],
        mode: "First Group",
        case_insensitive: false,
        multiline: false,
        dotall: false,
        group_index: 1,
      },
    },
    "1212": {
      class_type: "StringFormat",
      inputs: {
        "values.a": ["1320", 0],
        f_string: "& {a} &",
      },
    },
    "1213": {
      class_type: "StringConcatenate",
      inputs: {
        string_a: ["2", 0],
        string_b: ["1212", 0],
        delimiter: "\n___DEFAULT_SEC___\n",
      },
    },
    "4": {
      class_type: "RegexExtract",
      inputs: {
        string: ["1213", 0],
        regex_pattern: "(?:\\A[\\s\\ufeff]*|\\n___DEFAULT_SEC___\\n)&\\s*([0-9]+(?:\\.[0-9]+)?)\\s*&",
        mode: "First Group",
        case_insensitive: false,
        multiline: false,
        dotall: false,
        group_index: 1,
      },
    },
    "5": {
      class_type: "easy convertAnything",
      inputs: {
        "*": ["4", 0],
        output_type: "float",
      },
    },
    "6": {
      class_type: "PrimitiveFloat",
      inputs: {
        value: ["5", 0],
      },
    },
    "7": {
      class_type: "RegexExtract",
      inputs: {
        string: ["2", 0],
        regex_pattern: "\\A[\\s\\ufeff]*(?:&\\s*[0-9]+(?:\\.[0-9]+)?\\s*&)?[\\s\\r\\n]*([\\s\\S]*)\\Z",
        mode: "First Group",
        case_insensitive: false,
        multiline: false,
        dotall: false,
        group_index: 1,
      },
    },
    "9": {
      class_type: "StringConcatenate",
      inputs: {
        string_a: "BUNNY,bunny_crisp_motion",
        string_b: ["7", 0],
        delimiter: "\n",
      },
    },
    "48": {
      class_type: "ComfyMathExpression",
      inputs: {
        expression: "max(22, round(a * 24)) + 22 * (b > 0) + (5 - ((max(22, round(a * 24)) + 22 * (b > 0)) % 17)) % 17",
        "values.a": ["6", 0],
        "values.b": ["14", 1],
        "values.c": ["12", 1],
      },
    },
    "49": {
      class_type: "ComfyMathExpression",
      inputs: {
        expression: "min(c, max(22, round(a * 24)) + 22 * (b > 0))",
        "values.a": ["6", 0],
        "values.b": ["14", 1],
        "values.c": ["48", 1],
      },
    },
    "115": {
      class_type: "PrimitiveInt",
      inputs: {
        value: Number.isFinite(Number(p.width)) ? Number(p.width) : 864,
      },
      _meta: { title: "视频宽度 (Width)" },
    },
    "116": {
      class_type: "PrimitiveInt",
      inputs: {
        value: Number.isFinite(Number(p.height)) ? Number(p.height) : 480,
      },
      _meta: { title: "视频高度 (Height)" },
    },
  };

  /* 3. 标准 MTNode R2V 可选参考槽（3 图 + 3 视频 + 3 音频；支持扩展为 10+ 路并由 pruneUnusedMediaNode 自动裁剪未接槽位） */
  const h3Inputs = {
    clip: ["128", 0],
    vae: ["119", 0],
    audio_vae: ["120", 0],
    prompt: ["9", 0],
    width: ["115", 0],
    height: ["116", 0],
    length: ["48", 1],
    ref_image_size: String(p.refImageSize || "match"),
  };

  refs.slice(0, 3).forEach((tok, idx) => {
    const imgId = String(199 + idx);
    nodes[imgId] = {
      class_type: "LoadImage",
      inputs: {
        image: String(tok || `__optional_ref_image_${idx}__`),
      },
    };
    h3Inputs[`ref_image_${idx}`] = [imgId, 0];
  });

  videos.slice(0, 3).forEach((tok, idx) => {
    const vidId = String(202 + idx * 2);
    const compId = String(203 + idx * 2);
    nodes[vidId] = {
      class_type: "LoadVideo",
      inputs: {
        file: String(tok || `__optional_ref_video_${idx}__`),
      },
    };
    nodes[compId] = {
      class_type: "GetVideoComponents",
      inputs: {
        video: [vidId, 0],
      },
    };
    h3Inputs[`ref_video_${idx}`] = [compId, 0];
    h3Inputs[`ref_video_audio_${idx}`] = [compId, 1];
  });

  audios.slice(0, 3).forEach((tok, idx) => {
    const audId = String(208 + idx);
    nodes[audId] = {
      class_type: "LoadAudio",
      inputs: {
        audio: String(tok || `__optional_ref_audio_${idx}__`),
      },
    };
    h3Inputs[`ref_audio_${idx}`] = [audId, 0];
  });

  nodes["136"] = {
    class_type: "MiniMaxH3ReferenceToVideo",
    inputs: h3Inputs,
  };

  /* 4. 低显存注意力切头 (#1390) + 一采 & 二采双阶段 LoRA 链 + Sol-Attn 稀疏加速 + ChunkFFN 开关 */
  nodes["1390"] = {
    class_type: "MiniMaxLowVRAMAttention",
    inputs: {
      model: ["278", 0],
      head_chunks: Number.isFinite(Number(p.lowVramHeadChunks)) ? Number(p.lowVramHeadChunks) : 8,
    },
  };
  const p1LoraOut = addLoraChain(nodes, ["1390", 0], 1573, cfg.pass1Loras);
  const p2LoraOut = addLoraChain(nodes, ["1390", 0], 1579, cfg.pass2Loras);

  nodes["1403"] = {
    class_type: "BlockSparseAttention",
    inputs: {
      model: p1LoraOut,
      selection: "Sol-Attn (adaptive tau)",
      "selection.tau": Number.isFinite(Number(p.sparseAttnTau)) ? Number(p.sparseAttnTau) : 1.3,
      start_percent: Number.isFinite(Number(p.sparseAttnStart)) ? Number(p.sparseAttnStart) : 0.2,
      end_percent: 1,
      dense_blocks: "0-2,47-49",
      min_tokens: Number.isFinite(Number(p.sparseAttnMinTokens)) ? Number(p.sparseAttnMinTokens) : 12288,
      extra_tokens: Number.isFinite(Number(p.sparseAttnExtraTokens)) ? Number(p.sparseAttnExtraTokens) : 256,
      sink_conditioning: "exact_kv_and_rows",
      verbose: false,
    },
  };
  nodes["1404"] = {
    class_type: "BlockSparseAttention",
    inputs: {
      model: p2LoraOut,
      selection: "Sol-Attn (adaptive tau)",
      "selection.tau": Number.isFinite(Number(p.sparseAttnTau)) ? Number(p.sparseAttnTau) : 1.3,
      start_percent: Number.isFinite(Number(p.sparseAttnStart)) ? Number(p.sparseAttnStart) : 0.2,
      end_percent: 1,
      dense_blocks: "0-2,47-49",
      min_tokens: Number.isFinite(Number(p.sparseAttnMinTokens)) ? Number(p.sparseAttnMinTokens) : 12288,
      extra_tokens: Number.isFinite(Number(p.sparseAttnExtraTokens)) ? Number(p.sparseAttnExtraTokens) : 256,
      sink_conditioning: "exact_kv_and_rows",
      verbose: false,
    },
  };
  nodes["1405"] = {
    class_type: "MiniMaxChunkFeedForward",
    inputs: {
      model: ["1403", 0],
      chunks: 4,
      seq_threshold: 2048,
    },
  };
  nodes["1406"] = {
    class_type: "PrimitiveBoolean",
    inputs: {
      value: p.enableChunkFfn !== false,
    },
  };
  nodes["1408"] = {
    class_type: "MiniMaxChunkFeedForward",
    inputs: {
      model: ["1404", 0],
      chunks: 4,
      seq_threshold: 2048,
    },
  };
  nodes["1409"] = {
    class_type: "easy ifElse",
    inputs: {
      boolean: ["1406", 0],
      on_true: ["1405", 0],
      on_false: ["1403", 0],
    },
  };
  nodes["1410"] = {
    class_type: "easy ifElse",
    inputs: {
      boolean: ["1406", 0],
      on_true: ["1408", 0],
      on_false: ["1404", 0],
    },
  };

  /* 5. 多段续写上下文引导 + 22 帧尾帧渐变加噪 + 音轨羽化 + 可选 T8 语义桥接 */
  nodes["705"] = {
    class_type: "ComfyMathExpression",
    inputs: {
      expression: "a > 0",
      "values.a": ["14", 1],
    },
  };
  nodes["1240"] = {
    class_type: "ComfyMathExpression",
    inputs: {
      expression: "a > 1",
      "values.a": ["12", 1],
    },
  };
  nodes["1303"] = {
    class_type: "PrimitiveInt",
    inputs: { value: 22 },
  };
  nodes["707"] = {
    class_type: "PrimitiveInt",
    inputs: { value: 0 },
  };
  nodes["706"] = {
    class_type: "easy ifElse",
    inputs: {
      boolean: ["705", 2],
      on_true: ["1303", 0],
      on_false: ["707", 0],
    },
  };
  nodes["788"] = {
    class_type: "EmptyImage",
    inputs: {
      width: ["115", 0],
      height: ["116", 0],
      batch_size: 1,
      color: 0,
    },
  };
  nodes["724"] = {
    class_type: "easy ifElse",
    inputs: {
      boolean: ["705", 2],
      on_true: ["14", 2],
      on_false: ["788", 0],
    },
  };
  nodes["749"] = {
    class_type: "MiniMaxH3ContextTaperNoise",
    inputs: {
      images: ["724", 0],
      tail_frames: 22,
      alpha: 0.55,
      alpha_end: 0,
      ramp_frames: 4,
      seed: 0,
      pattern: "poc_chroma_blocks",
      grid_mode: "poc_36x64",
      block_size: 16,
    },
  };
  nodes["1301"] = {
    class_type: "MiniMaxH3AddGuide",
    inputs: {
      positive: ["136", 0],
      latent: ["136", 1],
      frame_idx: 0,
      vae: ["119", 0],
      audio_vae: ["120", 0],
      image: ["749", 0],
      audio: ["14", 4],
    },
  };
  nodes["1302"] = {
    class_type: "MiniMaxH3AudioGuideFeather",
    inputs: {
      positive: ["1301", 0],
      audio_feather_ticks: 7,
    },
  };
  nodes["704"] = {
    class_type: "ComfySwitchNode",
    inputs: {
      switch: ["705", 2],
      on_false: ["136", 0],
      on_true: ["1302", 0],
    },
  };

  /* 6. 可选舞蹈/MV 完整音乐母带分轨 */
  if (cfg.hasMvAudio) {
    nodes["1584"] = {
      class_type: "PrimitiveBoolean",
      inputs: { value: Boolean(p.mvAudioMode === true) },
    };
    nodes["1586"] = {
      class_type: "LoadAudio",
      inputs: {
        audio: String(stub.masterAudio || "__optional_master_audio__"),
      },
    };
    nodes["1589"] = {
      class_type: "PrimitiveInt",
      inputs: { value: 0 },
    };
    nodes["1595"] = {
      class_type: "ComfyMathExpression",
      inputs: {
        expression: "max(1, a - b)",
        "values.a": ["49", 1],
        "values.b": ["706", 0],
      },
    };
    nodes["1596"] = {
      class_type: "ComfyMathExpression",
      inputs: {
        expression: "max(0, a - 22 * (b > 0))",
        "values.a": ["14", 5],
        "values.b": ["14", 1],
      },
    };
    nodes["1597"] = {
      class_type: "ComfyMathExpression",
      inputs: {
        expression: "a + b",
        "values.a": ["14", 5],
        "values.b": ["1595", 1],
      },
    };
    nodes["1599"] = {
      class_type: "PainterAudioCut",
      inputs: {
        audio: ["1586", 0],
        frame_rate: 24,
        head_silence_frames: 0,
        start_frame: ["1596", 1],
        end_frame: ["1597", 1],
        tail_silence_frames: 0,
      },
    };
    nodes["1604"] = {
      class_type: "ComfySwitchNode",
      inputs: {
        switch: ["1584", 0],
        on_false: ["1254", 0],
        on_true: ["14", 1],
      },
    };
    nodes["1605"] = {
      class_type: "MiniMaxH3AddGuide",
      inputs: {
        positive: ["136", 0],
        latent: ["136", 1],
        frame_idx: 0,
        audio_vae: ["120", 0],
        audio: ["1599", 0],
      },
    };
    nodes["1606"] = {
      class_type: "MiniMaxH3AddGuide",
      inputs: {
        positive: ["136", 0],
        latent: ["136", 1],
        frame_idx: 0,
        vae: ["119", 0],
        audio_vae: ["120", 0],
        image: ["749", 0],
        audio: ["1599", 0],
      },
    };
    nodes["1612"] = {
      class_type: "ComfySwitchNode",
      inputs: {
        switch: ["705", 2],
        on_false: ["1605", 0],
        on_true: ["1606", 0],
      },
    };
    nodes["1614"] = {
      class_type: "ComfySwitchNode",
      inputs: {
        switch: ["1584", 0],
        on_false: ["704", 0],
        on_true: ["1612", 0],
      },
    };
    nodes["1617"] = {
      class_type: "ComfySwitchNode",
      inputs: {
        switch: ["1584", 0],
        on_false: ["218", 0],
        on_true: ["1599", 0],
      },
    };
    nodes["1618"] = {
      class_type: "ComfySwitchNode",
      inputs: {
        switch: ["1584", 0],
        on_false: ["218", 0],
        on_true: ["43", 1],
      },
    };
  }

  /* 7. 可选 T8 动作语义桥接（未安装对应节点/权重时由 main-h3.js 与 L1 自动跳过） */
  nodes["1054"] = {
    class_type: "MiniMaxH3SemanticBridgeConfigT8",
    inputs: {
      model_name: "t8_compat/BUNNY_H3_ActionLogic_Bridge_V1_T8_Compat.safetensors",
      enabled: true,
      alpha: 0.1,
      magnitude_match: "per_token",
      token_scope: "all_tokens",
      device: "auto",
      chunk_tokens: 256,
    },
    _meta: { mtnode_optional_t8: true },
  };
  nodes["1055"] = {
    class_type: "MiniMaxH3SemanticBridgeApplyT8",
    inputs: {
      conditioning: cfg.hasMvAudio ? ["1614", 0] : ["704", 0],
      semantic_bridge: ["1054", 0],
    },
    _meta: { mtnode_optional_t8: true },
  };

  /* 8. 双采串联（Pass 1 主构图动态 + Pass 2 DisableNoise 接力精修） */
  nodes["1058"] = {
    class_type: "RandomNoise",
    inputs: { noise_seed: Number.isFinite(Number(p.seed)) ? Number(p.seed) : 965 },
  };
  nodes["895"] = {
    class_type: "KSamplerSelect",
    inputs: { sampler_name: cfg.pass1Sampler },
  };
  nodes["1351"] = {
    class_type: "ManualSigmas",
    inputs: { sigmas: cfg.pass1Sigmas },
  };
  nodes["1057"] = {
    class_type: "BasicGuider",
    inputs: {
      model: ["1409", 0],
      conditioning: ["1055", 0],
    },
  };
  nodes["1059"] = {
    class_type: "SamplerCustomAdvanced",
    inputs: {
      noise: ["1058", 0],
      guider: ["1057", 0],
      sampler: ["895", 0],
      sigmas: ["1351", 0],
      latent_image: ["136", 1],
    },
  };

  nodes["1342"] = {
    class_type: "DisableNoise",
    inputs: {},
  };
  nodes["1433"] = {
    class_type: "KSamplerSelect",
    inputs: { sampler_name: cfg.pass2Sampler },
  };
  nodes["1352"] = {
    class_type: "ManualSigmas",
    inputs: { sigmas: cfg.pass2Sigmas },
  };
  nodes["1071"] = {
    class_type: "BasicGuider",
    inputs: {
      model: ["1410", 0],
      conditioning: ["1055", 0],
    },
  };
  nodes["1072"] = {
    class_type: "SamplerCustomAdvanced",
    inputs: {
      noise: ["1342", 0],
      guider: ["1071", 0],
      sampler: ["1433", 0],
      sigmas: ["1352", 0],
      latent_image: ["1059", 0],
    },
  };

  /* 9. 解码、段间色彩迁移对齐（0-3 / 4-7 / 8-11 三阶渐弱）、视频拼接与循环收束 */
  nodes["219"] = {
    class_type: "VAEDecode",
    inputs: {
      samples: ["1072", 0],
      vae: ["119", 0],
    },
  };
  nodes["218"] = {
    class_type: "VAEDecodeAudio",
    inputs: {
      samples: ["1072", 0],
      vae: ["120", 0],
    },
  };
  nodes["1008"] = {
    class_type: "ImageFromBatch",
    inputs: {
      image: ["219", 0],
      batch_index: 0,
      length: ["49", 1],
    },
  };
  nodes["43"] = {
    class_type: "MiniMaxH3MotionContextTrim",
    inputs: {
      images: ["1008", 0],
      trim_frames: ["706", 0],
      audio: cfg.hasMvAudio ? ["1617", 0] : ["218", 0],
      fps: 24,
      match_tail: true,
    },
  };
  nodes["1333"] = {
    class_type: "ImageFromBatch",
    inputs: {
      image: ["724", 0],
      batch_index: -1,
      length: 1,
    },
  };
  nodes["1321"] = {
    class_type: "ImageFromBatch",
    inputs: { image: ["43", 0], batch_index: 0, length: 4 },
  };
  nodes["1322"] = {
    class_type: "ImageFromBatch",
    inputs: { image: ["43", 0], batch_index: 4, length: 4 },
  };
  nodes["1323"] = {
    class_type: "ImageFromBatch",
    inputs: { image: ["43", 0], batch_index: 8, length: 4 },
  };
  nodes["1324"] = {
    class_type: "ImageFromBatch",
    inputs: { image: ["43", 0], batch_index: 12, length: 4096 },
  };
  nodes["1325"] = {
    class_type: "ColorTransfer",
    inputs: {
      image_target: ["1321", 0],
      image_ref: ["1333", 0],
      method: "mkl_lab",
      source_stats: "target_frame",
      "source_stats.target_index": 0,
      strength: 0.75,
    },
  };
  nodes["1326"] = {
    class_type: "ColorTransfer",
    inputs: {
      image_target: ["1322", 0],
      image_ref: ["1333", 0],
      method: "mkl_lab",
      source_stats: "target_frame",
      "source_stats.target_index": 0,
      strength: 0.45,
    },
  };
  nodes["1327"] = {
    class_type: "ColorTransfer",
    inputs: {
      image_target: ["1323", 0],
      image_ref: ["1333", 0],
      method: "mkl_lab",
      source_stats: "target_frame",
      "source_stats.target_index": 0,
      strength: 0.18,
    },
  };
  nodes["1328"] = {
    class_type: "ImageBatch",
    inputs: { image1: ["1325", 0], image2: ["1326", 0] },
  };
  nodes["1329"] = {
    class_type: "ImageBatch",
    inputs: { image1: ["1328", 0], image2: ["1327", 0] },
  };
  nodes["1330"] = {
    class_type: "ImageBatch",
    inputs: { image1: ["1329", 0], image2: ["1324", 0] },
  };
  nodes["1332"] = {
    class_type: "ComfySwitchNode",
    inputs: {
      switch: ["705", 2],
      on_false: ["43", 0],
      on_true: ["1330", 0],
    },
  };
  nodes["1245"] = {
    class_type: "easy ifElse",
    inputs: {
      boolean: ["1240", 2],
      on_true: ["1332", 0],
      on_false: ["43", 0],
    },
  };
  nodes["1247"] = {
    class_type: "easy ifElse",
    inputs: {
      boolean: ["1240", 2],
      on_true: ["43", 1],
      on_false: ["43", 1],
    },
  };
  nodes["220"] = {
    class_type: "CreateVideo",
    inputs: {
      images: ["1245", 0],
      fps: 24,
      bit_depth: 8,
      color_space: "sRGB",
      audio: ["1247", 0],
    },
  };
  nodes["303"] = {
    class_type: "VRAM_Debug",
    inputs: {
      empty_cache: true,
      gc_collect: true,
      unload_all_models: false,
      any_input: ["220", 0],
    },
  };
  nodes["793"] = {
    class_type: "easy ifElse",
    inputs: {
      boolean: ["705", 2],
      on_true: ["14", 3],
      on_false: ["303", 0],
    },
  };
  nodes["752"] = {
    class_type: "ConcatenateVideo",
    inputs: {
      "videos.video0": ["793", 0],
      "videos.video1": ["303", 0],
      codec: "auto",
    },
  };
  nodes["753"] = {
    class_type: "easy ifElse",
    inputs: {
      boolean: ["705", 2],
      on_true: ["752", 0],
      on_false: ["303", 0],
    },
  };
  nodes["1003"] = {
    class_type: "ImageFromBatch",
    inputs: {
      image: ["1332", 0],
      batch_index: -22,
      length: 22,
    },
  };
  nodes["1386"] = {
    class_type: "PrimitiveInt",
    inputs: { value: 20 },
  };
  nodes["1387"] = {
    class_type: "ComfyMathExpression",
    inputs: {
      expression: "max(0, a - b - 22) + max(1, min(22, c))",
      "values.a": ["49", 1],
      "values.b": ["706", 0],
      "values.c": ["1386", 0],
    },
  };
  nodes["1388"] = {
    class_type: "ImageFromBatch",
    inputs: {
      image: ["1332", 0],
      batch_index: 0,
      length: ["1387", 1],
    },
  };
  nodes["1310"] = {
    class_type: "ComfyMathExpression",
    inputs: {
      expression: "max(0, a - b - 22)",
      "values.a": ["49", 1],
      "values.b": ["706", 0],
    },
  };
  nodes["1311"] = {
    class_type: "MiniMaxH3MotionContextTrim",
    inputs: {
      images: ["1388", 0],
      trim_frames: ["1310", 1],
      audio: ["43", 1],
      fps: 24,
      match_tail: true,
    },
  };
  nodes["1253"] = {
    class_type: "easy ifElse",
    inputs: {
      boolean: ["1240", 2],
      on_true: ["1003", 0],
      on_false: ["14", 1],
    },
  };
  nodes["1254"] = {
    class_type: "easy ifElse",
    inputs: {
      boolean: ["1240", 2],
      on_true: ["1311", 1],
      on_false: ["14", 1],
    },
  };
  nodes["15"] = {
    class_type: "easy forLoopEnd",
    inputs: Object.assign(
      {
        flow: ["14", 0],
        initial_value1: ["1253", 0],
        initial_value2: ["753", 0],
        initial_value3: cfg.hasMvAudio ? ["1604", 0] : ["1254", 0],
      },
      cfg.hasMvAudio ? { initial_value4: ["1597", 1] } : {},
    ),
  };
  nodes["748"] = {
    class_type: "SaveVideo",
    inputs: {
      video: ["15", 1],
      filename_prefix: cfg.titlePrefix,
      format: "auto",
      codec: "auto",
    },
  };

  return nodes;
}

/** 为无限流 V2 图生成标准的 MTNode 端口与面板参数清单 */
function buildWuxianDefaultParams(graph, preset) {
  const g = graph && typeof graph === "object" ? graph : {};
  const entries = Object.entries(g);
  const findId = (pred) => {
    const hit = entries.find(([, n]) => n && pred(n));
    return hit ? String(hit[0]) : "";
  };

  const list = [
    {
      key: "prompt",
      label: "画面提示词（支持 === 分段与 & N & 秒数）",
      type: "text",
      role: "prompt",
      exposure: "port",
      source: { nodeId: "1", field: "value" },
      defaultValue: "",
    },
  ];

  for (let idx = 0; idx < 3; idx++) {
    const token = `__optional_ref_image_${idx}__`;
    const refId = findId((n) => n.class_type === "LoadImage" && n.inputs && n.inputs.image === token);
    if (!refId) continue;
    list.push({
      key: `ref_image_${idx}`,
      label: `参考图 ${idx + 1}`,
      type: "image",
      role: "image",
      exposure: "port",
      optional: true,
      source: { nodeId: refId, field: "image" },
      defaultValue: token,
    });
  }
  for (let idx = 0; idx < 3; idx++) {
    const token = `__optional_ref_video_${idx}__`;
    const vidId = findId((n) => n.class_type === "LoadVideo" && n.inputs && n.inputs.file === token);
    if (!vidId) continue;
    list.push({
      key: `ref_video_${idx}`,
      label: `参考视频 ${idx + 1}`,
      type: "video",
      role: "video",
      exposure: "port",
      optional: true,
      source: { nodeId: vidId, field: "file" },
      defaultValue: token,
    });
  }
  for (let idx = 0; idx < 3; idx++) {
    const token = `__optional_ref_audio_${idx}__`;
    const audId = findId((n) => n.class_type === "LoadAudio" && n.inputs && n.inputs.audio === token);
    if (!audId) continue;
    list.push({
      key: `ref_audio_${idx}`,
      label: `参考音频 ${idx + 1}`,
      type: "audio",
      role: "audio",
      exposure: "port",
      optional: true,
      source: { nodeId: audId, field: "audio" },
      defaultValue: token,
    });
  }

  const masterAudId = findId((n) => n.class_type === "LoadAudio" && n.inputs && n.inputs.audio === "__optional_master_audio__");
  if (masterAudId) {
    list.push({
      key: "master_audio",
      label: "完整音乐母带（MV节拍同步）",
      type: "audio",
      role: "master_audio",
      exposure: "port",
      optional: true,
      source: { nodeId: masterAudId, field: "audio" },
      defaultValue: "__optional_master_audio__",
    });
  }

  const defW = g["115"] && g["115"].inputs && Number.isFinite(Number(g["115"].inputs.value)) ? Number(g["115"].inputs.value) : 864;
  const defH = g["116"] && g["116"].inputs && Number.isFinite(Number(g["116"].inputs.value)) ? Number(g["116"].inputs.value) : 480;
  const defSec = g["132"] && g["132"].inputs && Number.isFinite(Number(g["132"].inputs.value)) ? Number(g["132"].inputs.value) : 10;
  const defStartSeg = g["11"] && g["11"].inputs && Number.isFinite(Number(g["11"].inputs.value)) ? Number(g["11"].inputs.value) : 1;
  const defEndSeg = g["10"] && g["10"].inputs && Number.isFinite(Number(g["10"].inputs.value)) ? Number(g["10"].inputs.value) : 0;
  const defRefSize = (g["136"] && g["136"].inputs && String(g["136"].inputs.ref_image_size || "match")) || "match";
  const defChunkFfn = !!(g["1406"] && g["1406"].inputs && g["1406"].inputs.value === true);
  const abIn = (g["278"] && g["278"].inputs) || {};
  const spIn = (g["1403"] && g["1403"].inputs) || {};
  const shIn = (g["277"] && g["277"].inputs) || {};

  list.push(
    {
      key: "width",
      label: "宽度",
      type: "number",
      role: "width",
      exposure: "panel",
      min: 256,
      max: 2560,
      step: 32,
      source: { nodeId: "115", field: "value" },
      defaultValue: defW,
    },
    {
      key: "height",
      label: "高度",
      type: "number",
      role: "height",
      exposure: "panel",
      min: 256,
      max: 2560,
      step: 32,
      source: { nodeId: "116", field: "value" },
      defaultValue: defH,
    },
    {
      key: "duration_sec",
      label: "视频总时长 (秒)",
      type: "number",
      role: "duration",
      exposure: "panel",
      min: 4,
      max: 60,
      step: 0.5,
      source: { nodeId: "132", field: "value" },
      defaultValue: defSec,
    },
    {
      key: "start_segment",
      label: "起始段落号",
      type: "number",
      role: "start_segment",
      exposure: "panel",
      min: 1,
      max: 30,
      step: 1,
      source: { nodeId: "11", field: "value" },
      defaultValue: defStartSeg,
    },
    {
      key: "end_segment",
      label: "结束段落号 (0=自动全部)",
      type: "number",
      role: "end_segment",
      exposure: "panel",
      min: 0,
      max: 30,
      step: 1,
      source: { nodeId: "10", field: "value" },
      defaultValue: defEndSeg,
    },
    {
      key: "ref_image_size",
      label: "参考图尺寸",
      type: "enum",
      role: "ref_image_size",
      exposure: "panel",
      options: ["match", "max"],
      source: { nodeId: "136", field: "ref_image_size" },
      defaultValue: defRefSize,
    },
    {
      key: "enable_chunk_ffn",
      label: "FFN 显存分块 (防高分辨率 OOM)",
      type: "boolean",
      role: "enable_chunk_ffn",
      exposure: "panel",
      source: { nodeId: "1406", field: "value" },
      defaultValue: defChunkFfn,
    },
  );

  if (g["1584"]) {
    list.push({
      key: "mv_audio_mode",
      label: "启用母带音乐切片对齐 (MV 模式)",
      type: "boolean",
      role: "mv_audio_mode",
      exposure: "panel",
      source: { nodeId: "1584", field: "value" },
      defaultValue: g["1584"].inputs && g["1584"].inputs.value === true,
    });
  }

  const p1Samp = (g["895"] && g["895"].inputs && g["895"].inputs.sampler_name) || "er_sde";
  const p2Samp = (g["1433"] && g["1433"].inputs && g["1433"].inputs.sampler_name) || "lcm";
  list.push(
    {
      key: "pass1_sampler",
      label: "一采采样器 (Pass 1)",
      type: "enum",
      role: "pass1_sampler",
      exposure: "panel",
      options: ["er_sde", "euler", "lcm", "res_multistep", "dpmpp_2m", "dpmpp_2m_sde"],
      source: { nodeId: "895", field: "sampler_name" },
      defaultValue: p1Samp,
    },
    {
      key: "pass2_sampler",
      label: "二采采样器 (Pass 2)",
      type: "enum",
      role: "pass2_sampler",
      exposure: "panel",
      options: ["lcm", "euler", "er_sde", "res_multistep", "dpmpp_2m", "dpmpp_2m_sde"],
      source: { nodeId: "1433", field: "sampler_name" },
      defaultValue: p2Samp,
    },
  );

  const variantCfg =
    preset && preset.wuxianVariant && WUXIAN_V2_VARIANTS[preset.wuxianVariant]
      ? WUXIAN_V2_VARIANTS[preset.wuxianVariant]
      : null;
  const loraNodeIds = entries
    .filter(([nid, n]) => {
      if (!n) return false;
      const cls = String(n.class_type || "");
      return (cls === "LoraLoaderModelOnly" || cls === "MiniMaxH3LoRACompatibilityLoaderT8Advanced") && n.inputs;
    })
    .sort((a, b) => Number(a[0]) - Number(b[0]));
  let p1Idx = 0;
  let p2Idx = 0;
  for (const [nid, n] of loraNodeIds) {
    const idNum = Number(nid);
    const isPass2 = idNum >= 1579;
    const passIdx = isPass2 ? ++p2Idx : ++p1Idx;
    const specList = variantCfg ? (isPass2 ? variantCfg.pass2Loras : variantCfg.pass1Loras) : [];
    const spec = specList[passIdx - 1];
    const metaTitle = n._meta && n._meta.title ? String(n._meta.title).trim() : "";
    const fileStem = String((n.inputs && n.inputs.lora_name) || "")
      .replace(/^.*[\\/]/, "")
      .replace(/\.[^.]+$/, "");
    const label =
      metaTitle ||
      (spec && spec.label) ||
      `${isPass2 ? "二采" : "一采"} LoRA ${passIdx}${fileStem ? " · " + fileStem : ""}`;
    const defStrength =
      n.inputs && Number.isFinite(Number(n.inputs.strength_model))
        ? Number(n.inputs.strength_model)
        : spec
          ? spec.strength
          : 1.0;
    list.push({
      key: `${isPass2 ? "p2" : "p1"}_lora_${passIdx}_strength`,
      label,
      type: "number",
      role: "lora_strength",
      exposure: "panel",
      min: 0,
      max: 2,
      step: 0.05,
      source: { nodeId: String(nid), field: "strength_model" },
      defaultValue: defStrength,
    });
  }

  list.push(
    {
      key: "attention_backend",
      label: "注意力后端",
      type: "enum",
      role: "attention_backend",
      exposure: "panel",
      options: ["comfy kitchen attention", "pytorch attention"],
      source: { nodeId: "278", field: "attention" },
      defaultValue: String(abIn.attention || "comfy kitchen attention"),
    },
    {
      key: "sparse_attn_tau",
      label: "Sol-Attn 稀疏阈值 tau",
      type: "number",
      role: "sparse_attn_tau",
      exposure: "panel",
      min: 0.5,
      max: 3,
      step: 0.05,
      source: { nodeId: "1403", field: "selection.tau" },
      defaultValue: Number.isFinite(Number(spIn["selection.tau"])) ? Number(spIn["selection.tau"]) : 1.3,
    },
    {
      key: "sparse_attn_start",
      label: "Sol-Attn 起始步比",
      type: "number",
      role: "sparse_attn_start",
      exposure: "panel",
      min: 0,
      max: 1,
      step: 0.01,
      source: { nodeId: "1403", field: "start_percent" },
      defaultValue: Number.isFinite(Number(spIn.start_percent)) ? Number(spIn.start_percent) : 0.2,
    },
    {
      key: "sparse_attn_extra_tokens",
      label: "Sol-Attn 额外稠密 tokens",
      type: "number",
      role: "sparse_attn_extra_tokens",
      exposure: "panel",
      min: 0,
      max: 256,
      step: 16,
      source: { nodeId: "1403", field: "extra_tokens" },
      defaultValue: Number.isFinite(Number(spIn.extra_tokens)) ? Number(spIn.extra_tokens) : 256,
    },
    {
      key: "sparse_attn_min_tokens",
      label: "稀疏注意力启用阈值 tokens",
      type: "number",
      role: "sparse_attn_min_tokens",
      exposure: "panel",
      min: 0,
      max: 262144,
      step: 512,
      source: { nodeId: "1403", field: "min_tokens" },
      defaultValue: Number.isFinite(Number(spIn.min_tokens)) ? Number(spIn.min_tokens) : 12288,
    },
    {
      key: "shift_video",
      label: "视频位移 shift",
      type: "number",
      role: "shift_video",
      exposure: "panel",
      min: 0.01,
      max: 100,
      step: 0.1,
      source: { nodeId: "277", field: "shift_video" },
      defaultValue: Number.isFinite(Number(shIn.shift_video)) ? Number(shIn.shift_video) : 12,
    },
    {
      key: "shift_audio",
      label: "音频位移 shift",
      type: "number",
      role: "shift_audio",
      exposure: "panel",
      min: 0.01,
      max: 100,
      step: 0.1,
      source: { nodeId: "277", field: "shift_audio" },
      defaultValue: Number.isFinite(Number(shIn.shift_audio)) ? Number(shIn.shift_audio) : 3,
    },
    {
      key: "fps",
      label: "帧率 fps",
      type: "number",
      role: "fps",
      exposure: "panel",
      min: 1,
      max: 60,
      step: 1,
      source: { nodeId: "220", field: "fps" },
      defaultValue: 24,
    },
    {
      key: "bit_depth",
      label: "位深",
      type: "number",
      role: "bit_depth",
      exposure: "panel",
      min: 8,
      max: 16,
      step: 8,
      source: { nodeId: "220", field: "bit_depth" },
      defaultValue: 8,
    },
    {
      key: "video_format",
      label: "封装格式",
      type: "enum",
      role: "video_format",
      exposure: "panel",
      options: ["auto", "mp4", "webm"],
      source: { nodeId: "748", field: "format" },
      defaultValue: "auto",
    },
    {
      key: "video_codec",
      label: "编解码",
      type: "enum",
      role: "video_codec",
      exposure: "panel",
      options: ["auto", "h264", "vp9"],
      source: { nodeId: "748", field: "codec" },
      defaultValue: "auto",
    },
    {
      key: "seed",
      label: "随机种子",
      type: "seed",
      role: "seed",
      exposure: "panel",
      source: { nodeId: "1058", field: "noise_seed" },
      defaultValue:
        g["1058"] && g["1058"].inputs && Number.isFinite(Number(g["1058"].inputs.noise_seed))
          ? Number(g["1058"].inputs.noise_seed)
          : 0,
    },
  );

  return list;
}

module.exports = {
  WUXIAN_V2_VARIANTS,
  RESOLUTION_ASPECT_OPTIONS,
  buildWuxianV2Graph,
  buildWuxianDefaultParams,
};
