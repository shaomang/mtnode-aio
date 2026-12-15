---
name: image-upscale-local-install
title: SeedVR2 图像超分辨率后端安装
description: 在用户指定目录安装 SeedVR2 图像超分辨率（3B INT8 默认 / 7B Sharp INT8 可选 · 独立 ComfyUI · 端口 8193）后端：探测 GPU / 磁盘 / Python，下载官方 ComfyUI，建隔离 venv 并装 CUDA torch 与依赖（含 comfy-kitchen），通过 ModelScope 主源 / hf-mirror 镜像下载 SeedVR2 3B INT8 扩散权重与 EMA VAE，校验 SeedVR2Conditioning 原生节点后写 .install-ok。
---

# SeedVR2 图像超分辨率后端安装（`image-upscale-local`）

当用户或 MTNode 插件需要在指定目录**安装 / 自我修复**「SeedVR2 图像超分辨率」时使用本 skill。

## 目录约定

```
INSTALL_DIR/
  ComfyUI/                                 官方 ComfyUI（zip 解包，不用 git）
    main.py
    venv/Scripts/python.exe                隔离 Python 3.11 / 3.12（禁止 --system-site-packages）
    models/
      diffusion_models/
        seedvr2_3b_int8_convrot.safetensors        约 3.3GB（默认安装）
        seedvr2_7b_sharp_int8_convrot.safetensors  约 7.9GB（可选，16G+ 显存或传 -Include7B）
      vae/
        seedvr2_ema_vae_fp16.safetensors           约 478MB（默认安装）
  .install-ok                              冒烟通过后写入
```

- **端口**：`8193`（与 MOSS Image 8194 / Krea 2 8195 / Qwen 8196 / FLUX 8197 / SoulX 8198 / InfiniteTalk 8199 / H3 8188 隔离）。
- **安装脚本**：`imageupscale-pack/scripts/install.ps1`（纯 ASCII 无 BOM），支持 `-InstallDir -DiskHintGb -Force -SkipWeights -SkipSmoke -Include7B -WeightsDir`。
- **步骤定义**：`imageupscale-pack/steps.json`（6 步：`disk` → `comfy` → `venv` → `weights` → `files` → `smoke`）。

## 自我修复速查

| 错误码 | 常见原因 | 处置 |
|---|---|---|
| `imageupscale.disk.low_space` | 磁盘剩余不足 18GB | 换至剩余空间 ≥18GB 的目录 |
| `imageupscale.comfy.download_failed` | GitHub 代理失败 | 检查网络或手动解包官方 ComfyUI 到安装目录后重试 |
| `imageupscale.venv.no_python` / `torch_failed` | 缺 Python 3.11/3.12 或 CUDA torch 失败 | 安装 Python 3.11，删 `ComfyUI/venv` 重跑安装 |
| `imageupscale.weights.download_failed` | 权重下载中断 | 用 `-WeightsDir` 复用本地模型，或在控制台重试断点续传（ModelScope + hf-mirror） |
| `imageupscale.files.missing` | `seedvr2_3b_int8_convrot.safetensors` 或 `seedvr2_ema_vae_fp16.safetensors` 缺失 | 检查 `ComfyUI/models/{diffusion_models,vae}` 补全后重跑 |
| `imageupscale.smoke.backend_failed` | ComfyUI 版本过旧未包含 `comfy_extras/nodes_seedvr.py` | 删 `ComfyUI/` 重拉新版源码，确保 `comfy-kitchen` 已安装且 GPU 正常 |
