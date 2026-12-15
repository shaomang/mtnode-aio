# SeedVR2 图像超分辨率（4K · 随包脚手架）

`imageupscale-pack/` 是插件安装窗使用的**随包脚手架**（`build.json` 的 `extraResources` 会把它放到 `resources/imageupscale-pack`）。宿主会复制到用户指定的安装目录后再执行 `scripts/install.ps1`，自身不含任何大模型权重。

安装产物（全部落在用户选定的安装目录）：

- `<InstallDir>/ComfyUI/` — 独立 ComfyUI 源码（含原生 `SeedVR2Preprocess` / `SeedVR2Conditioning` / `SeedVR2PostProcessing` 节点）
- `<InstallDir>/ComfyUI/venv/` — 隔离 Python（CUDA torch cu128 + `comfy-kitchen`）
- `<InstallDir>/ComfyUI/models/diffusion_models/seedvr2_3b_int8_convrot.safetensors`（3.3 GB，默认）
- `<InstallDir>/ComfyUI/models/vae/seedvr2_ema_vae_fp16.safetensors`（478 MB）

可选 `seedvr2_7b_sharp_int8_convrot.safetensors`（约 7.9 GB，适合 16G+ 显存追求极锐纹理）可在控制台内一键下载。
