# Image Upscale (`image_upscale`)

Single-image super-resolution node powered by **ByteDance SeedVR2 (Comfy-Org/SeedVR2 · Apache-2.0)**. Takes one image and performs one-step diffusion upscaling up to **4K (3840×2160 / 4096px)**.

## Ports
- **Input 0 (Source Image)**: Single image to upscale (PNG / JPG / WebP / BMP).
- **Input 1 (Control)**: Control trigger input.
- **Output 0 (Image)**: Upscaled image (`{ kind: "image", path }`), ready for saving, downstream generation, or video first frames.
- **Output 1 (Control)**: Fires downstream nodes when upscaling completes.

## Key Parameters
- `scaleMode`: Target resolution preset:
  - `4k` (default): Scales long edge to 3840px (e.g., 16:9 outputs 3840×2160), capped by `maxLongSide`;
  - `2k`: Scales long edge to 2048px;
  - `2x` / `4x`: Multiplies dimensions by 2× or 4×, capped by `maxLongSide` (max 4096px).
- `maxLongSide`: Maximum output long edge in pixels (`512–4096`, default `4096`).
- `modelVariant`: `3b_int8` (default · 3.3GB · recommended for 8GB+ VRAM) or `7b_sharp_int8` (7.9GB · 16GB+ VRAM for sharper micro-textures).
- `colorFix`: Color preservation method: `lab` (CIELAB matching, default recommended) / `wavelet` / `adain` / `none`.
- `useCloudCompute`: Delegates upscaling to the encrypted Compute Sharing network when enabled.
