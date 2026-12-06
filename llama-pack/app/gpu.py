"""GPU, RAM, Disk, and LM Studio Bionic-style hardware fit utilities."""
from __future__ import annotations

import ctypes
import os
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any


def _no_window() -> int:
    """Windows: avoid creating a visible console window for child probes."""
    return getattr(subprocess, "CREATE_NO_WINDOW", 0) if sys.platform == "win32" else 0


def query_gpu() -> dict[str, Any] | None:
    try:
        out = subprocess.check_output(
            [
                "nvidia-smi",
                "--query-gpu=name,memory.used,memory.total,utilization.gpu",
                "--format=csv,noheader,nounits",
            ],
            text=True,
            timeout=5,
            creationflags=_no_window(),
        )
        line = out.strip().splitlines()[0] if out.strip() else ""
        parts = [p.strip() for p in line.split(",")]
        if len(parts) < 4:
            return None
        used = float(parts[1])
        total = float(parts[2])
        util = float(parts[3])
        return {
            "name": parts[0],
            "memUsedMb": used,
            "memTotalMb": total,
            "utilPct": util,
            "memFreeMb": max(0.0, total - used),
            "memPct": round(used / total * 1000) / 10 if total else 0,
        }
    except Exception:
        return None


class _MEMORYSTATUSEX(ctypes.Structure):
    _fields_ = [
        ("dwLength", ctypes.c_ulong),
        ("dwMemoryLoad", ctypes.c_ulong),
        ("ullTotalPhys", ctypes.c_ulonglong),
        ("ullAvailPhys", ctypes.c_ulonglong),
        ("ullTotalPageFile", ctypes.c_ulonglong),
        ("ullAvailPageFile", ctypes.c_ulonglong),
        ("ullTotalVirtual", ctypes.c_ulonglong),
        ("ullAvailVirtual", ctypes.c_ulonglong),
        ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
    ]


def query_ram() -> dict[str, float]:
    """Return total/available/used system RAM in GB."""
    if sys.platform == "win32":
        try:
            stat = _MEMORYSTATUSEX()
            stat.dwLength = ctypes.sizeof(_MEMORYSTATUSEX)
            if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(stat)):
                total_gb = round(stat.ullTotalPhys / (1024**3), 2)
                avail_gb = round(stat.ullAvailPhys / (1024**3), 2)
                return {
                    "totalGb": total_gb,
                    "availGb": avail_gb,
                    "usedGb": round(max(0.0, total_gb - avail_gb), 2),
                    "pct": round((1.0 - avail_gb / total_gb) * 100.0, 1) if total_gb else 0.0,
                }
        except Exception:
            pass
    try:
        pages = os.sysconf("SC_PHYS_PAGES")
        page_sz = os.sysconf("SC_PAGE_SIZE")
        total_gb = round((pages * page_sz) / (1024**3), 2)
        return {"totalGb": total_gb, "availGb": round(total_gb * 0.6, 2), "usedGb": round(total_gb * 0.4, 2), "pct": 40.0}
    except Exception:
        return {"totalGb": 0.0, "availGb": 0.0, "usedGb": 0.0, "pct": 0.0}


def query_disk(target_dir: str | Path | None = None) -> dict[str, float]:
    """Return disk total/free/used GB for the models directory."""
    try:
        p = Path(target_dir) if target_dir else Path(__file__).resolve().parent.parent
        while not p.exists() and p.parent != p:
            p = p.parent
        usage = shutil.disk_usage(str(p))
        total_gb = round(usage.total / (1024**3), 1)
        free_gb = round(usage.free / (1024**3), 1)
        used_gb = round(usage.used / (1024**3), 1)
        return {"totalGb": total_gb, "freeGb": free_gb, "usedGb": used_gb}
    except Exception:
        return {"totalGb": 0.0, "freeGb": 0.0, "usedGb": 0.0}


def query_system_hardware(models_dir: str | Path | None = None) -> dict[str, Any]:
    """Unified hardware telemetry for LM Studio Bionic fit badges & HUD meters."""
    gpu = query_gpu()
    ram = query_ram()
    disk = query_disk(models_dir)
    return {
        "gpu": gpu,
        "ram": ram,
        "disk": disk,
        "cpuThreads": os.cpu_count() or 4,
    }


def estimate_fit(
    size_bytes: int,
    hardware: dict[str, Any] | None = None,
    ctx_tokens: int = 8192,
) -> dict[str, Any]:
    """Estimate whether a GGUF file fits strictly in GPU VRAM (CPU fallback is forbidden)."""
    if not size_bytes or size_bytes <= 0:
        return {
            "state": "unknown",
            "label": "大小未知",
            "detail": "未能获取模型文件大小",
            "estMemGb": 0.0,
        }
    hw = hardware or query_system_hardware()
    gpu = hw.get("gpu") or {}
    vram_total_gb = float(gpu.get("memTotalMb") or 0.0) / 1024.0

    weights_gb = float(size_bytes) / (1024**3)
    kv_gb = max(0.35, min(2.2, (float(ctx_tokens or 8192) / 8192.0) * max(0.35, weights_gb * 0.05)))
    est_gb = round(weights_gb + max(0.45, weights_gb * 0.12) + kv_gb, 2)

    if vram_total_gb > 0 and est_gb <= vram_total_gb * 0.90:
        return {
            "state": "full_gpu",
            "label": "可完全载入 GPU",
            "detail": f"预计占用 ≈{est_gb:.1f} GB（显存 {vram_total_gb:.1f} GB，全量 GPU 加速）",
            "estMemGb": est_gb,
        }
    if vram_total_gb > 0:
        return {
            "state": "too_large",
            "label": "显存不足",
            "detail": f"预计需要 ≈{est_gb:.1f} GB，超出当前显卡 {vram_total_gb:.1f} GB 显存上限",
            "estMemGb": est_gb,
        }
    return {
        "state": "too_large",
        "label": "无可用独显",
        "detail": f"预计需要 ≈{est_gb:.1f} GB 显存，未检测到可用独显",
        "estMemGb": est_gb,
    }


def estimate_vram_gb(model_id: str, size_bytes: int = 0, quant: str = "") -> float:
    q = (quant or "").upper()
    if size_bytes > 0:
        return max(1.0, round(size_bytes / (1024**3) * 1.1, 1))
    mid = model_id.lower()
    if "q2" in q:
        mult = 0.35
    elif "q3" in q:
        mult = 0.45
    elif "q4" in q:
        mult = 0.55
    elif "q5" in q:
        mult = 0.65
    elif "q6" in q or "q8" in q:
        mult = 0.85
    elif "fp16" in q:
        mult = 1.0
    else:
        mult = 0.55
    if "e4b" in mid or "4b" in mid:
        base = 4.0
    elif "e2b" in mid or "2b" in mid:
        base = 2.5
    elif "12b" in mid:
        base = 8.0
    elif "26b" in mid or "31b" in mid:
        base = 16.0
    elif "7b" in mid or "8b" in mid:
        base = 6.0
    else:
        base = 5.0
    return round(base * mult, 1)
