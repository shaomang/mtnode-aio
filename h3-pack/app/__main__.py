"""python -m app → print install health."""

from __future__ import annotations

import json
import sys
from pathlib import Path

from app import ROOT, comfy_root


MODELS = {
    "fl2va": (
        "models/diffusion_models/minimax_h3_fl2va_pruned_int8_convrot.safetensors",
        "models/diffusion_models/minimax_h3_fl2va_pruned_w6a8.safetensors",
    ),
    "ref2va": (
        "models/diffusion_models/minimax_h3_ref2va_pruned_int8_convrot.safetensors",
        "models/diffusion_models/minimax_h3_ref2va_pruned_w6a8.safetensors",
    ),
    "clip": ("models/text_encoders/qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors",),
    "vae_video": (
        "models/vae/minimax_h3_video_vae_fp16.safetensors",
        "models/vae/minimax_h3_video_vae_int8_convrot.safetensors",
    ),
    "vae_audio": ("models/vae/minimax_h3_audio_vae_fp32.safetensors",),
}

# 4K 超分补帧后处理权重（Real-ESRGAN x4 超分 + RIFE 补帧）
POST_MODELS = {
    "realesrgan_x4plus": "models/upscale_models/RealESRGAN_x4plus.pth",
    "rife47": "custom_nodes/ComfyUI-Frame-Interpolation/ckpts/rife/rife47.pth",
}


def main() -> int:
    cr = comfy_root()
    venv_py = cr / "venv" / "Scripts" / "python.exe"
    report = {
        "root": str(ROOT),
        "comfy": str(cr),
        "comfy_main": (cr / "main.py").is_file(),
        "venv": venv_py.is_file(),
        "models": {},
        "cuda": None,
    }
    for k, rels in MODELS.items():
        cands = rels if isinstance(rels, (tuple, list)) else (rels,)
        report["models"][k] = any((cr / Path(r)).is_file() and (cr / Path(r)).stat().st_size > 1_000_000 for r in cands)

    report["postModels"] = {}
    for k, rel in POST_MODELS.items():
        p = cr / Path(rel)
        report["postModels"][k] = p.is_file() and p.stat().st_size > 1_000_000

    report["postDeps"] = None
    if venv_py.is_file():
        import subprocess

        # 后处理依赖体检（流式超分 / 补帧要 torch / av / numpy / kornia，另加可选的 cv2）：
        # 2026-xx 现场是 ComfyUI 自带 requirements 里没有 opencv，流式超分缩第一帧就
        # ModuleNotFoundError: No module named 'cv2' → 整单不出片、宿主静默回退图链。
        # find_spec 不 import 模块（torch 要几秒），所以这一步跟 cuda 探测一样便宜。
        probe = (
            "import json\n"
            "import importlib.util as u\n"
            "d = {}\n"
            "for n in ['torch', 'av', 'numpy', 'kornia', 'cv2']:\n"
            "    try:\n"
            "        d[n] = u.find_spec(n) is not None\n"
            "    except Exception:\n"
            "        d[n] = False\n"
            "print(json.dumps(d))\n"
        )
        try:
            out = subprocess.check_output(
                [str(venv_py), "-c", probe],
                text=True,
                timeout=60,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0) if sys.platform == "win32" else 0,
            ).strip()
            report["postDeps"] = json.loads(out.splitlines()[-1]) if out else {"error": "empty probe output"}
        except Exception as exc:  # noqa: BLE001
            report["postDeps"] = {"error": str(exc)}

        try:
            out = subprocess.check_output(
                [str(venv_py), "-c", "import torch; print('1' if torch.cuda.is_available() else '0')"],
                text=True,
                timeout=60,
                # 本进程是被宿主以「无控制台」方式拉起的：子进程没控制台可继承就会被 Windows 新建一个窗口
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0) if sys.platform == "win32" else 0,
            ).strip()
            report["cuda"] = out == "1"
        except Exception as exc:  # noqa: BLE001
            report["cuda"] = False
            report["cuda_error"] = str(exc)

    print(json.dumps(report, ensure_ascii=False, indent=2))
    ok = report["comfy_main"] and report["venv"] and report["models"].get("fl2va") and report["models"].get("clip")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
