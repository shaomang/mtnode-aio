# FLUX 3 Image Klein (Local Image Generation / Editing)

Canvas right-click -> **Processing > Image Generation > FLUX 3 Image Klein** (node kind `flux3klein_gen`, plugin id `flux3-klein-local`).
Independent local ComfyUI backend (default port **8197**) running the official **FLUX 3 Image Klein 5.6B distilled** weights in two precision tiers: **INT8** (default) and **BF16**.

Feature parity with cloud **Image Generation** (`proc_image`): **text-to-image · multi-reference editing (up to 10 images) · mask inpainting · rolls / seed · aspect-ratio buckets · transparent background**.

## Ports
- **Input**: Port 0 = **Prompt** (text) · Port 1 = **Reference Images** (accepts up to 10 wires) · Port 2 = **Control In**
- **Output**: Port 0 = **Image** (connects directly to `save_image`, preview, or `@` reference) · Port 1 = **Control Out**

## Three Workflows
1. **Text-to-image**: Write the prompt directly in the node body (or wire a text node) with no reference images attached.
2. **Reference editing**: Wire 1–10 reference images and describe the desired edit (uses `ModelSamplingFlux` edit schedule + `ReferenceMultiLatent`). Output follows the selected ratio bucket unless mask inpainting is active (which follows reference image #1).
3. **Mask inpainting**: Click the mask button on the node header and paint the region to redraw (requires a reference image wired to Port 1).

## Parameters (Gear Icon)
- **Aspect Ratio**: `1:1` (1024²), `16:9` (1344×768), `3:2` (1248×832), `4:3` (1152×896), `2:3` (832×1248), `3:4` (896×1152), `9:16` (768×1344).
- **Precision**: `INT8 distilled` (5.6GB diffusion + 4.9GB text encoder, works on 8GB VRAM) · `BF16` (11.1GB + 8.9GB, 24GB VRAM recommended for finer detail).
- **Steps**: Default **16**, CFG **1.0**, sampler `euler` + `simple`.
- **Seed / Rolls**: Increments seed by +1 per roll; produces `N` images (or `2N` images when transparent background is enabled).
- **Transparent Background**: Uses a two-pass difference matte (black background baseline -> white background reference pass -> pixel-difference alpha) with controls for noise floor, edge feathering, and auto-alignment. Best for crisp subjects on clean backgrounds.

## Runtime & Troubleshooting
- Shares the global single-job media lock with local music, speech, video, and avatar nodes.
- Auto-starts ComfyUI on Run and keeps it warm for subsequent runs (stop manually via the plugin console).
- Reserve **40GB+** disk space for full setup (or ~21GB for INT8 only). Uninstalling the plugin does not delete generated images in your canvas assets folder.
- Weights are licensed under **FLUX Kommunity License** (free commercial use under $5M annual revenue; verify at https://bfl.ai/legal/flux-kommunity-license).
- If the node displays "Plugin not installed", open **Plugins -> FLUX 3 Image Klein**, pick an install directory, and click Install. Check the plugin console for VRAM readings, logs, and auto-repair options.
