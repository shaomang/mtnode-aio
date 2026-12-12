# MOSS Image（本地出图 · 随包脚手架）

`mossimage-pack/` 是插件安装窗使用的**随包脚手架**（`build.json` 的 `extraResources` 会把它放到 `resources/mossimage-pack`）。宿主会复制到用户指定的安装目录后再执行 `scripts/install.ps1`，自身不含任何大模型权重。

安装产物（全部落在用户选定的安装目录）：

- `<InstallDir>/ComfyUI/` — 独立 ComfyUI 源码
- `<InstallDir>/ComfyUI/venv/` — 隔离 Python（CUDA torch cu128）
- `<InstallDir>/ComfyUI/models/diffusion_models/moss_image_sft_int8_convrot.safetensors`
- `<InstallDir>/ComfyUI/models/text_encoders/qwen3.5_9b_w4a8_gptq.safetensors`
- `<InstallDir>/ComfyUI/models/vae/flux2-vae_small.safetensors`
- `<InstallDir>/ComfyUI/models/loras/moss_image_edit_lora_rank_64_bf16.safetensors`

可选 LoRA 与 BF16 / Base 权重可在安装完成后通过 MOSS Image 控制台的「LoRA 库」一键下载或导入本地 `.safetensors`。
