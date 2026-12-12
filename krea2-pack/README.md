# Krea 2（本地出图 · 随包脚手架）

`krea2-pack/` 是插件安装窗使用的**随包脚手架**（`build.json` 的 `extraResources` 会把它放到 `resources/krea2-pack`）。宿主会复制到用户指定的安装目录后再执行 `scripts/install.ps1`，自身不含任何大模型权重。

安装产物（全部落在用户选定的安装目录）：

- `<InstallDir>/ComfyUI/` — 独立 ComfyUI 源码
- `<InstallDir>/ComfyUI/venv/` — 隔离 Python（CUDA torch cu128）
- `<InstallDir>/ComfyUI/models/diffusion_models/krea2_turbo_int8_convrot.safetensors`
- `<InstallDir>/ComfyUI/models/text_encoders/qwen3vl_4b_fp8_scaled.safetensors`
- `<InstallDir>/ComfyUI/models/vae/qwen_image_vae.safetensors`
- `<InstallDir>/ComfyUI/models/loras/krea2_style_reference.safetensors`

可选 LoRA 与 RAW / FP8 / BF16 权重可在安装完成后通过 Krea 2 控制台的「LoRA 库」一键下载或导入本地 `.safetensors`。
