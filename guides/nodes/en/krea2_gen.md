# Krea 2 (`krea2_gen`) Local Image Generation

Krea 2 is a 12.9B DiT local image generation model known for **strong aesthetic quality and style controllability**, integrating **4 native workflows + multi-LoRA stacking + style presets + Compute Sharing**.

## Ports

| Side | Port | Meaning | Notes |
| --- | --- | --- | --- |
| **Input** | Port 0 | Prompt | Text input; supports `@` references and global variables |
| **Input** | Port 1 | Reference Image | Accepts **1–3 images**; enables **Style Reference** guidance automatically |
| **Input** | Port 2 | Control In | Triggers generation on incoming control pulse |
| **Output** | Port 0 | Image | Generated `{ kind: "image", path }` for saving, preview, or QA |
| **Output** | Port 1 | Control Out | Fires downstream control targets on completion |

> Switching to a custom ComfyUI workflow in Settings dynamically maps ports to that workflow's declared inputs and outputs.

## Four Built-in Native Workflows

| Mode | `workflowMode` | Core Characteristics | Best For |
| --- | --- | --- | --- |
| **Turbo** | `turbo` (default) | 8 steps, CFG 1.0, `euler` + `simple` | Fast composition tests and everyday images |
| **Two-Stage Hires** | `hires` | Pass 1 base -> `ImageScale(lanczos)` (default 1.5×) -> Pass 2 low-denoise polish (0.42, 6 steps) | Hair, metal, skin texture, and cinematic CG |
| **RAW Undistilled** | `raw` | 40 steps, CFG 3.8, full positive/negative guidance (requires RAW checkpoint) | Peak detail ceiling and strict negative prompting |
| **Style Reference** | `style_ref` | `krea2_style_reference.safetensors` + `TextEncodeQwenImageEditPlus` + `ModelSamplingFlux` | Matching a reference art style or character across shots |

Also supports optional **built-in prompt expansion (Qwen3-VL)** to enrich visual detail automatically.

## Style Presets & Multi-LoRA Library

- **9 Curated Style Presets** in the top of the node's Settings panel one-click configure workflow mode, Hires parameters, precision, and paired LoRA stacks (including anime film lighting, dark fantasy CG, cyberpunk neon, identity consistency, cinematic photo, dark ink, retro anime, RAW, and Aurora Dream Cinema).
- **Multi-LoRA Stacking (up to 8 slots)**: Toggle each slot independently, dial strength (`-2.0` to `2.0`), auto-inject deduplicated trigger words, and download missing LoRAs inline.
- **Console LoRA Library Tab**: Browse **25 verified LoRAs** (11 official `Comfy-Org/Krea-2` + 14 community CG/lighting/consistency LoRAs), filter/search, import local `.safetensors`, or download from custom URLs.

## Compute Sharing
Toggle the **Cloud** icon in the node header to delegate inference to high-VRAM providers over an encrypted channel. Matching automatically carries `requiredLoras` and `:raw:` SKU requirements so only compatible online providers are selected.
