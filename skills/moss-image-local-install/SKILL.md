---
name: moss-image-local-install
title: MOSS Image 本地出图与 LoRA 后端安装
description: 在用户指定目录安装 MOSS Image（5B DiT + Qwen3.5-9B · 独立 ComfyUI · 端口 8194）后端：探测 GPU / 磁盘 / Python，下载官方 ComfyUI，建隔离 venv 并装 CUDA torch 与依赖，用 ModelScope / hf-mirror 下载 SFT INT8 底座、Qwen3.5-9B W4A8 文本编码器、flux2-vae_small 与 Edit Rank-64 LoRA，跑 CLIPLoader(moss_image) + TextEncodeMOSSImageEdit 冒烟后写 .install-ok；含 BF16 / Base 与社区 LoRA 扩展指引。
---

# MOSS Image 本地出图后端安装（`moss-image-local`）

当用户或 MTNode 插件需要在指定目录**安装 / 自我修复**「MOSS Image（本机图像生成）」时使用本 skill。

## 目录约定

```
INSTALL_DIR/
  ComfyUI/                                 官方 ComfyUI（zip 解包，不用 git）
    main.py
    venv/Scripts/python.exe                隔离 Python 3.11 / 3.12（禁止 --system-site-packages）
    models/
      diffusion_models/
        moss_image_sft_int8_convrot.safetensors    约 5.41GB（默认安装）
        moss_image_sft_bf16.safetensors            约 10.2GB（24G+ 可选）
        moss_image_base_int8_convrot.safetensors   约 5.41GB（可选或 -IncludeBase）
        moss_image_base_bf16.safetensors           约 10.2GB（24G+ 可选）
      text_encoders/
        qwen3.5_9b_w4a8_gptq.safetensors           约 7.34GB（默认安装）
        qwen3.5_9b_int8_convrot.safetensors        约 9.8GB（可选）
      vae/
        flux2-vae_small.safetensors                约 250MB（默认安装）
        flux2-vae.safetensors                      约 335MB（可选）
      loras/
        moss_image_edit_lora_rank_64_bf16.safetensors  约 297MB（默认安装 · 修图必备）
        <用户从「LoRA 库」下载或导入的 .safetensors>
  .install-ok                              冒烟通过后写入
```

- **端口**：`8194`（与 H3 8188 / Krea 2 8195 / Qwen 8196 / FLUX 8197 / SoulX 8198 / InfiniteTalk 8199 隔离）。
- **安装脚本**：`mossimage-pack/scripts/install.ps1`（纯 ASCII 无 BOM），支持 `-InstallDir -DiskHintGb -Force -SkipWeights -SkipSmoke -IncludeBase -WeightsDir`。
- **步骤定义**：`mossimage-pack/steps.json`（6 步：`disk` → `comfy` → `venv` → `weights` → `files` → `smoke`）。

## 安装步骤与注意事项

1. `disk` — 默认建议剩余空间 ≥ **35GB**（SFT INT8 基础全套约 13.3GB；追加 Base 与若干 LoRA 约 25～35GB）。
2. `comfy` — 从 `ghfast.top` → `gh-proxy.com` → GitHub 拉取官方最新 ComfyUI zip（必须包含 `CLIPLoader(type="moss_image")` 与 `TextEncodeMOSSImageEdit`）。
3. `venv` — 先装 `requirements.txt`，清空 `PIP_EXTRA_INDEX_URL` 后装 CUDA torch（cu128 → 阿里云 cu128 → cu126），再校验 `torch.cuda.is_available()`。
4. `weights` — 默认下载 `moss_image_sft_int8_convrot.safetensors`、`qwen3.5_9b_w4a8_gptq.safetensors`、`flux2-vae_small.safetensors` 与 `moss_image_edit_lora_rank_64_bf16.safetensors`；传 `-IncludeBase` 时一并下载 Base INT8。
5. `files` — 核对上述基础件大小达标。
6. `smoke` — 在 8194～8214 寻找空闲端口起 ComfyUI，探测 `/object_info/CLIPLoader` 确认包含 `moss_image` 类型后写出 `.install-ok`。

## 自我修复速查

| 错误码 | 常见原因 | 处置 |
|---|---|---|
| `mossimage.disk.low_space` | 磁盘剩余不足 35GB | 换至大容量盘或清理空间 |
| `comfy.download_failed` | GitHub 代理失败 | 检查网络或手动放置 `ComfyUI.zip` 到安装目录重试 |
| `venv.no_python` / `venv.torch_failed` | 缺 Python 3.11/3.12 或 CUDA torch 装成 CPU 版 | 安装 Python 3.11，删 `ComfyUI/venv` 重跑安装 |
| `weights.download_failed` | 权重下载中断 / 404 | 用 `-WeightsDir` 复用本地已有模型，或在控制台重试断点续传 |
| `files.missing` | VAE / 编码器 / 主模型缺失 | 检查 `ComfyUI/models/{diffusion_models,text_encoders,vae}` 并补全 |
| `smoke.backend_failed` | ComfyUI 版本过旧缺少 `CLIPLoader(moss_image)` 或端口占用 | 删除 `ComfyUI/` 升级拉取新版 ComfyUI，确保 GPU 驱动正常 |
