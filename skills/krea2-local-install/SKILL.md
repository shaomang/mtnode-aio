---
name: krea2-local-install
title: Krea 2 本地出图与 LoRA 后端安装
description: 在用户指定目录安装 Krea 2（12.9B DiT · 独立 ComfyUI · 端口 8195）后端：探测 GPU / 磁盘 / Python，下载官方 ComfyUI，建隔离 venv 并装 CUDA torch 与依赖，用 ModelScope / hf-mirror 下载 Turbo INT8 底座、Qwen3-VL-4B 文本编码器、qwen_image_vae 与 Style Reference LoRA，跑 CLIPLoader(krea2) 冒烟后写 .install-ok；含 RAW / FP8 / BF16 与社区 LoRA 扩展指引。
---

# Krea 2 本地出图后端安装（`krea2-local`）

当用户或 MTNode 插件需要在指定目录**安装 / 自我修复**「Krea 2（本机图像生成）」时使用本 skill。

## 目录约定

```
INSTALL_DIR/
  ComfyUI/                                 官方 ComfyUI（zip 解包，不用 git）
    main.py
    venv/Scripts/python.exe                隔离 Python 3.11 / 3.12（禁止 --system-site-packages）
    models/
      diffusion_models/
        krea2_turbo_int8_convrot.safetensors    约 13.49GB（默认安装）
        krea2_turbo_fp8_scaled.safetensors      约 13.14GB（可选扩展）
        krea2_raw_int8_convrot.safetensors      约 13.49GB（RAW 40步精绘，可选或 -IncludeRaw）
        krea2_turbo_bf16.safetensors            约 26.28GB（24G+ 可选）
      text_encoders/
        qwen3vl_4b_fp8_scaled.safetensors       约 5.24GB（默认安装）
        qwen3vl_4b_bf16.safetensors             约 8.88GB（可选）
      vae/
        qwen_image_vae.safetensors              约 254MB（默认安装）
      loras/
        krea2_style_reference.safetensors       约 457MB（默认安装 · 参考引导必备）
        <用户从「LoRA 库」下载或导入的 .safetensors>
  .install-ok                              冒烟通过后写入
```

- **端口**：`8195`（与 H3 8188 / Qwen 8196 / FLUX 8197 / SoulX 8198 / InfiniteTalk 8199 隔离）。
- **安装脚本**：`krea2-pack/scripts/install.ps1`（纯 ASCII 无 BOM），支持 `-InstallDir -DiskHintGb -Force -SkipWeights -SkipSmoke -IncludeRaw -WeightsDir`。
- **步骤定义**：`krea2-pack/steps.json`（6 步：`disk` → `comfy` → `venv` → `weights` → `files` → `smoke`）。

## 安装步骤与注意事项

1. `disk` — 默认建议剩余空间 ≥ **45GB**（Turbo 基础全套约 19.5GB；追加 RAW 与若干 LoRA 约 35～45GB）。
2. `comfy` — 从 `ghfast.top` → `gh-proxy.com` → GitHub 拉取官方最新 ComfyUI zip（必须足够新以支持 `CLIPLoader(type="krea2")`）。
3. `venv` — 先装 `requirements.txt`，清空 `PIP_EXTRA_INDEX_URL` 后装 CUDA torch（cu128 → 阿里云 cu128 → cu126），再校验 `torch.cuda.is_available()`。
4. `weights` — 默认下载 `krea2_turbo_int8_convrot.safetensors`、`qwen3vl_4b_fp8_scaled.safetensors`、`qwen_image_vae.safetensors` 与 `krea2_style_reference.safetensors`；传 `-IncludeRaw` 时一并下载 RAW INT8。
5. `files` — 核对上述基础件大小达标。
6. `smoke` — 在 8195～8215 寻找空闲端口起 ComfyUI，探测 `/object_info/CLIPLoader` 确认包含 `krea2` 类型后写出 `.install-ok`。

## 自我修复速查

| 错误码 | 常见原因 | 处置 |
|---|---|---|
| `krea2.disk.low_space` | 磁盘剩余不足 45GB | 换至大容量盘或清理空间 |
| `comfy.download_failed` | GitHub 代理失败 | 检查网络或手动放置 `ComfyUI.zip` 到安装目录重试 |
| `venv.no_python` / `venv.torch_failed` | 缺 Python 3.11/3.12 或 CUDA torch 装成 CPU 版 | 安装 Python 3.11，删 `ComfyUI/venv` 重跑安装 |
| `weights.download_failed` | 权重下载中断 / 404 | 用 `-WeightsDir` 复用本地已有模型，或在控制台重试断点续传 |
| `files.missing` | VAE / 编码器 / 主模型缺失 | 检查 `ComfyUI/models/{diffusion_models,text_encoders,vae}` 并补全 |
| `smoke.backend_failed` | ComfyUI 版本过旧缺少 `CLIPLoader(krea2)` 或端口占用 | 删除 `ComfyUI/` 升级拉取新版 ComfyUI，确保 GPU 驱动正常 |
