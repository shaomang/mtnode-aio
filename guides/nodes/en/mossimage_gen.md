# MOSS Image (`mossimage_gen`) Local Image Generation

MOSS Image is a 5B single-stream DiT + Qwen3.5-9B local image generation model excelling at **aesthetic realism/anime, long prompt adherence, multi-image instruction editing, and bilingual typography**, with **4 native workflows + Temporal Score Rescaling (TSR) + multi-LoRA stacking + 7 style presets + Compute Sharing**.

## Ports

| Side | Port | Meaning | Notes |
| --- | --- | --- | --- |
| **Input** | Port 0 | Prompt | Text input; supports `@` refs, long paragraphs, and quoted Chinese/English typography |
| **Input** | Port 1 | Reference Image | Accepts **1–3 images**; enables **Edit Rank-64** multi-image editing automatically |
| **Input** | Port 2 | Control In | Triggers generation on incoming control pulse |
| **Output** | Port 0 | Image | Generated `{ kind: "image", path }` for saving, preview, or QA |
| **Output** | Port 1 | Control Out | Fires downstream control targets on completion |

> Switching to a custom ComfyUI workflow in Settings dynamically maps ports to that workflow's declared inputs and outputs.

## Four Built-in Native Workflows

| Mode | `workflowMode` | Core Characteristics | Best For |
| --- | --- | --- | --- |
| **SFT** | `sft` (default) | 25 steps, CFG 2.5, `SkipLayerGuidanceDiTSimple("", "22")` + `er_sde / simple` | Everyday text-to-image, long prompts, and large typography |
| **Two-Stage Hires+TSR** | `hires` | Pass 1 -> `ImageScale(lanczos)` (1.5×) -> `TemporalScoreRescaling(0.95, 1.0)` -> Pass 2 (0.38 denoise, 12 steps) | Movie posters, close-up anime CG, product retouching |
| **Pro-TSR** | `pro_tsr` | `SkipLayerGuidanceDiTSimple` + `ModelSamplingAuraFlow(5.0)` + `TemporalScoreRescaling(0.95)` + `SamplerER_SDE` (30 steps, CFG 3.0) | High-aesthetic lighting, poster layout, complex compositions |
| **Edit Rank-64** | `edit` | Auto-mounts `moss_image_edit_lora_rank_64_bf16.safetensors` + `TextEncodeMOSSImageEdit` + `er_sde/simple` | Outfit swaps, material/style edits, multi-image subject fusion |

Also supports optional **built-in prompt expansion (Qwen3.5 TextGenerateV2)** while keeping quoted Chinese/English text verbatim.

## Style Presets & Multi-LoRA Library

- **7 Curated Style Presets** at the top of the node's Settings modal configure mode, Hires/TSR settings, precision, and paired LoRAs in one click (Poster & Bilingual Typography, Anime Hires CG, Cinematic Portrait Beauty, 3D Chibi, 3D Clay, Watercolor Ink, and Base 30-step Pro-TSR).
- **Multi-LoRA Stacking (up to 5 slots)**: Per-slot toggle, strength slider (`-2.0` to `2.0`), auto-injected deduplicated trigger words, and inline download for missing catalog LoRAs.
- **Console LoRA Library Tab**: Browse **10 verified LoRAs**, search/filter, import local `.safetensors`, or download from custom URLs.

## Compute Sharing
Toggle the **Cloud** icon in the node header to delegate inference to high-VRAM providers over an encrypted channel. Matching automatically carries `requiredLoras` and `:edit:` SKU requirements so only compatible online providers are selected.
