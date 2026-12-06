"""Strata China-first model catalog, tiered GPU+RAM+SSD fit estimator, and option resolver."""
from __future__ import annotations

import asyncio
import os
import re
import time
from typing import Any

import httpx

from app import explore, strata_backend

MODELSCOPE_BASE = os.environ.get("MODELSCOPE_ENDPOINT", "https://www.modelscope.cn").rstrip("/")
HF_MIRROR = os.environ.get("HF_ENDPOINT", "https://hf-mirror.com").rstrip("/")
HF_OFFICIAL = "https://huggingface.co"

# Strata nativefit constants (ported from Strata native-fit.ts / launch/catalog.py)
DENSE_GB = 5.0
SYSTEM_ROOM_GB = 10.0

_OPTIONS_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}
_OPTIONS_TTL = 1800.0

STRATA_CATALOG: list[dict[str, Any]] = [
    {
        "id": "strata/Qwen4-35B-A3B-Strata",
        "name": "Qwen4-35B-A3B (Strata 原生包)",
        "author": "strata-engine",
        "strataFamily": "qwen4-35b-a3b",
        "msRepo": "strata-engine/Qwen4-35B-A3B-Strata",
        "hfRepo": "strata-engine/Qwen4-35B-A3B-Strata",
        "params": "35B-A3B",
        "defaultQuant": "Compact",
        "sizeGb": 11.49,
        "downloads": 520000,
        "likes": 2600,
        "tags": ["Strata原生", "MoE 35B-A3B", "多模态", "推荐"],
        "capabilities": ["thinking", "vision", "tools"],
        "summary": "Strata 官方原生 .strata v1.2 分层量化包（Compact / Balanced / Ultra），6GB+ 显存即可启动并支持视觉与 MTP 加速。",
        "updatedAt": "2026-12-05",
        "repoType": "strata",
        "packs": [
            {
                "quant": "Compact",
                "strataModel": "Compact",
                "sizeGb": 11.49,
                "desc": "Strata Compact（12GB 显卡推荐 · 6GB 显存可起）",
                "match": "Compact",
                "recommended": True,
            },
            {
                "quant": "Balanced",
                "strataModel": "Balanced",
                "sizeGb": 22.64,
                "desc": "Strata Balanced（24GB 显卡推荐 · 更高精度）",
                "match": "Balanced",
            },
            {
                "quant": "Ultra",
                "strataModel": "Ultra",
                "sizeGb": 28.08,
                "desc": "Strata Ultra（32GB 显卡推荐 · 最高精度）",
                "match": "Ultra",
            },
        ],
    },
    {
        "id": "strata/Qwen4-35B-A3B-GGUF",
        "name": "Qwen4-35B-A3B (Unsloth GGUF)",
        "author": "unsloth",
        "strataFamily": "qwen4-35b-a3b",
        "msRepo": "unsloth/Qwen4-35B-A3B-GGUF",
        "hfRepo": "unsloth/Qwen4-35B-A3B-GGUF",
        "params": "35B-A3B",
        "defaultQuant": "UD-Q4_K_XL",
        "sizeGb": 20.50,
        "downloads": 471000,
        "likes": 1900,
        "tags": ["Unsloth GGUF", "MoE 35B-A3B", "高吞吐"],
        "capabilities": ["thinking", "vision", "tools"],
        "summary": "Unsloth 官方 Qwen4-35B-A3B 动态量化 GGUF，Strata 引擎自动在显存、内存与 SSD 之间分层调度。",
        "updatedAt": "2026-12-03",
        "repoType": "gguf",
        "packs": [
            {"quant": "UD-IQ3_XXS", "strataModel": "UD-IQ3_XXS", "sizeGb": 14.5, "desc": "Unsloth 动态 3-bit"},
            {"quant": "UD-IQ4_XS", "strataModel": "UD-IQ4_XS", "sizeGb": 17.8, "desc": "Unsloth 紧凑 4-bit"},
            {"quant": "UD-Q4_K_XL", "strataModel": "UD-Q4_K_XL", "sizeGb": 20.5, "desc": "Unsloth 动态高保真 4-bit（推荐）", "recommended": True},
            {"quant": "UD-Q5_K_XL", "strataModel": "UD-Q5_K_XL", "sizeGb": 25.0, "desc": "Unsloth 动态 5-bit"},
            {"quant": "UD-Q6_K_XL", "strataModel": "UD-Q6_K_XL", "sizeGb": 29.8, "desc": "Unsloth 动态 6-bit"},
            {"quant": "UD-Q8_K_XL", "strataModel": "UD-Q8_K_XL", "sizeGb": 38.5, "desc": "Unsloth 动态 8-bit"},
        ],
    },
    {
        "id": "strata/Inkling-2-Mini-Strata",
        "name": "Inkling 2 Mini (Strata 原生包)",
        "author": "strata-engine",
        "strataFamily": "inkling-2-mini",
        "msRepo": "strata-engine/Inkling-2-Mini-Strata",
        "hfRepo": "strata-engine/Inkling-2-Mini-Strata",
        "params": "Mini-MoE",
        "defaultQuant": "SQ-10",
        "sizeGb": 10.47,
        "downloads": 210000,
        "likes": 1150,
        "tags": ["Strata原生", "低显存4G可起", "多模态"],
        "capabilities": ["thinking", "vision", "tools"],
        "summary": "Thinking Machines Inkling 2 Mini 的 Strata 原生分层包（SQ-10 / SQ-15 / SQ-20），4GB 显存即可起跑。",
        "updatedAt": "2026-11-28",
        "repoType": "strata",
        "packs": [
            {"quant": "SQ-10", "strataModel": "SQ-10", "sizeGb": 10.47, "desc": "SQ-10（12GB 显卡推荐 · 4GB 显存可起）", "match": "SQ-10", "recommended": True},
            {"quant": "SQ-15", "strataModel": "SQ-15", "sizeGb": 14.35, "desc": "SQ-15（16GB 显卡推荐）", "match": "SQ-15"},
            {"quant": "SQ-20", "strataModel": "SQ-20", "sizeGb": 19.37, "desc": "SQ-20（24GB 显卡推荐）", "match": "SQv2-20"},
        ],
    },
    {
        "id": "strata/Inkling-2-Mini-GGUF",
        "name": "Inkling 2 Mini (Unsloth GGUF)",
        "author": "unsloth",
        "strataFamily": "inkling-2-mini",
        "msRepo": "unsloth/Inkling-2-Mini-GGUF",
        "hfRepo": "unsloth/Inkling-2-Mini-GGUF",
        "params": "Mini-MoE",
        "defaultQuant": "UD-Q4_K_XL",
        "sizeGb": 17.63,
        "downloads": 135000,
        "likes": 780,
        "tags": ["Unsloth GGUF", "思维链"],
        "capabilities": ["thinking", "tools"],
        "summary": "Inkling 2 Mini 的 Unsloth UD-Q4_K_XL GGUF 版本，兼容 Strata DFlash2 与思维链预算控制。",
        "updatedAt": "2026-11-26",
        "repoType": "gguf",
        "packs": [
            {"quant": "UD-Q4_K_XL", "strataModel": "UD-Q4_K_XL", "sizeGb": 17.63, "desc": "Unsloth 动态高保真 4-bit", "recommended": True},
        ],
    },
    {
        "id": "strata/Qwen3.6-35B-A3B-GGUF",
        "name": "Qwen3.6-35B-A3B (Unsloth GGUF)",
        "author": "unsloth",
        "strataFamily": "qwen36",
        "msRepo": "unsloth/Qwen3.6-35B-A3B-GGUF",
        "hfRepo": "unsloth/Qwen3.6-35B-A3B-GGUF",
        "params": "35B-A3B",
        "defaultQuant": "UD-Q4_K_XL",
        "sizeGb": 20.10,
        "downloads": 360000,
        "likes": 1620,
        "tags": ["Unsloth GGUF", "NVIDIA/AMD", "高代码能力"],
        "capabilities": ["thinking", "tools", "code"],
        "summary": "Qwen3.6-35B-A3B 在 Strata 上的专用推理路径，支持 NVIDIA CUDA 与 AMD HIP 显卡。",
        "updatedAt": "2026-10-18",
        "repoType": "gguf",
        "packs": [
            {"quant": "UD-Q4_K_XL", "strataModel": "UD-Q4_K_XL", "sizeGb": 20.10, "desc": "Unsloth 动态 4-bit（推荐）", "recommended": True},
            {"quant": "UD-Q6_K_XL", "strataModel": "UD-Q6_K_XL", "sizeGb": 29.00, "desc": "Unsloth 动态 6-bit"},
            {"quant": "Q8_0", "strataModel": "Q8_0", "sizeGb": 36.80, "desc": "8-bit 高精度"},
        ],
    },
    {
        "id": "strata/Qwen3.8-Flash-Next-GSQ",
        "name": "Qwen3.8-Flash-Next (ISTA-DASLab GSQ)",
        "author": "ISTA-DASLab",
        "strataFamily": "qwen",
        "msRepo": "ISTA-DASLab/Qwen3.8-Flash-Next-GSQ-RCO-GGUF",
        "hfRepo": "ISTA-DASLab/Qwen3.8-Flash-Next-GSQ-RCO-GGUF",
        "params": "Flash-Next MoE",
        "defaultQuant": "Q2_0",
        "sizeGb": 37.60,
        "downloads": 490000,
        "likes": 2300,
        "tags": ["ISTA-DASLab 推荐", "GPU+RAM 分层", "多模态"],
        "capabilities": ["thinking", "vision", "tools", "code"],
        "summary": "Strata 首选推荐的 Qwen3.8-Flash-Next GSQ-RCO 系列：热点权重驻留 GPU，专家层置入系统内存与 SSD。",
        "updatedAt": "2026-11-10",
        "repoType": "gguf",
        "packs": [
            {"quant": "Q2_0", "strataModel": "Q2_0", "sizeGb": 37.60, "desc": "Q2_0（速度最快 · 需 ~34GB 专家内存 + 10GB 系统）", "recommended": True},
            {"quant": "IQ2_XS", "strataModel": "IQ2_XS", "sizeGb": 39.20, "desc": "IQ2_XS（快且质量更好）"},
            {"quant": "IQ3_XXS", "strataModel": "IQ3_XXS", "sizeGb": 47.00, "desc": "IQ3_XXS（高质量）"},
            {"quant": "IQ3_S", "strataModel": "IQ3_S", "sizeGb": 54.80, "desc": "IQ3_S（接近全精度表现）"},
        ],
    },
    {
        "id": "strata/Hy4-Flash-Strata",
        "name": "Tencent Hy4-Flash (Strata 原生包)",
        "author": "strata-engine",
        "strataFamily": "hy4-flash",
        "msRepo": "strata-engine/Hy4-Flash-Strata",
        "hfRepo": "strata-engine/Hy4-Flash-Strata",
        "params": "Large MoE",
        "defaultQuant": "SQ-64",
        "sizeGb": 48.00,
        "downloads": 180000,
        "likes": 920,
        "tags": ["Strata原生", "腾讯混元", "大内存分层"],
        "capabilities": ["thinking", "vision", "tools"],
        "summary": "腾讯 Hy4-Flash MoE 的 Strata 原生内存分层包（SQ-64 / SQ-96 / SQ-128），适配 64GB~128GB 内存 + 8~16GB 显卡。",
        "updatedAt": "2026-11-22",
        "repoType": "strata",
        "packs": [
            {"quant": "SQ-64", "strataModel": "SQ-64", "sizeGb": 48.00, "desc": "SQ-64（64GB 内存 + 8~16GB 显卡推荐）", "match": "SQ-64", "recommended": True},
            {"quant": "SQ-96", "strataModel": "SQ-96", "sizeGb": 72.00, "desc": "SQ-96（96GB 内存推荐）", "match": "SQ-96"},
            {"quant": "SQ-128", "strataModel": "SQ-128", "sizeGb": 96.00, "desc": "SQ-128（128GB 内存推荐）", "match": "SQ-128"},
        ],
    },
    {
        "id": "strata/Ling-3.2-Air-Strata",
        "name": "Ling-3.2-Air (Strata 原生包)",
        "author": "strata-engine",
        "strataFamily": "ling-3.2-air",
        "msRepo": "strata-engine/Ling-3.2-Air-Strata",
        "hfRepo": "strata-engine/Ling-3.2-Air-Strata",
        "params": "Ling MoE",
        "defaultQuant": "SQ-96",
        "sizeGb": 68.00,
        "downloads": 140000,
        "likes": 710,
        "tags": ["Strata原生", "多模态", "MTP"],
        "capabilities": ["thinking", "vision", "tools"],
        "summary": "inclusionAI Ling-3.2-Air 的 Strata 原生分层包（SQ-96），支持 CUDA / HIP / Metal / Intel Arc SYCL。",
        "updatedAt": "2026-12-01",
        "repoType": "strata",
        "packs": [
            {"quant": "SQ-96", "strataModel": "SQ-96", "sizeGb": 68.00, "desc": "SQ-96（Strata 分层原生包 · 支持全硬件加速）", "match": "SQ-96", "recommended": True},
        ],
    },
]


def estimate_strata_fit(
    size_bytes: int,
    hardware: dict[str, Any] | None = None,
    need_mem_gb: float | None = None,
) -> dict[str, Any]:
    """Estimate Strata tiered fit across GPU VRAM -> System RAM -> SSD NVMe."""
    if not size_bytes or size_bytes <= 0:
        if need_mem_gb and need_mem_gb > 0:
            est_gb = round(float(need_mem_gb), 2)
        else:
            return {
                "state": "unknown",
                "label": "大小未知",
                "detail": "未能获取模型文件大小",
                "estMemGb": 0.0,
            }
    else:
        weights_gb = float(size_bytes) / (1024**3)
        est_gb = round(weights_gb + max(0.5, weights_gb * 0.08), 2)

    hw = hardware or strata_backend.query_strata_hardware()
    gpu_info = hw.get("gpu") or {}
    ram_info = hw.get("ram") or {}
    vram_gb = float(gpu_info.get("memTotalMb") or 0.0) / 1024.0
    ram_gb = float(ram_info.get("totalGb") or 0.0)

    if vram_gb > 0 and est_gb <= vram_gb * 0.90:
        return {
            "state": "full_gpu",
            "label": "可完全载入 GPU",
            "detail": f"预计占用 ≈{est_gb:.1f} GB（显存 {vram_gb:.1f} GB，全量 GPU 加速）",
            "estMemGb": est_gb,
        }

    usable_ram = max(0.0, ram_gb - SYSTEM_ROOM_GB)
    combined_budget = vram_gb + usable_ram
    if combined_budget > 0 and est_gb <= combined_budget:
        return {
            "state": "hybrid_gpu_ram",
            "label": "GPU+内存分层运行",
            "detail": (
                f"预计需求 ≈{est_gb:.1f} GB，Strata 自动分层至显卡 ({vram_gb:.1f} GB) + "
                f"可用内存 ({usable_ram:.0f} GB)"
            ),
            "estMemGb": est_gb,
        }

    if ram_gb > 0 or vram_gb > 0:
        return {
            "state": "ssd_spill",
            "label": "需 SSD 换页（较慢）",
            "detail": (
                f"预计需求 ≈{est_gb:.1f} GB，超出当前显存+可用内存预算（≈{combined_budget:.1f} GB），"
                "Strata 将从 SSD 流式加载剩余专家层"
            ),
            "estMemGb": est_gb,
        }

    return {
        "state": "too_large",
        "label": "硬件不足",
        "detail": f"预计需要 ≈{est_gb:.1f} GB，未检测到足够的内存或显卡",
        "estMemGb": est_gb,
    }


def _local_downloaded_map() -> dict[str, list[dict[str, Any]]]:
    by_repo: dict[str, list[dict[str, Any]]] = {}
    for e in strata_backend.load_registry():
        for k in (e.get("repoId"), e.get("msRepo"), e.get("hfRepo"), e.get("id")):
            s = str(k or "").split(":")[0].strip().lower()
            if s:
                by_repo.setdefault(s, []).append(e)
    return by_repo


def _catalog_item_to_entry(
    s: dict[str, Any],
    hw: dict[str, Any],
    local_map: dict[str, list[dict[str, Any]]],
) -> dict[str, Any]:
    size_bytes = int(float(s.get("sizeGb") or 0) * (1024**3))
    fit = estimate_strata_fit(size_bytes, hw)
    downloaded = bool(
        local_map.get(s["id"].lower())
        or local_map.get(s["msRepo"].lower())
        or local_map.get(s["hfRepo"].lower())
    )
    return {
        "id": s["id"],
        "name": s["name"],
        "author": s["author"],
        "backend": "strata",
        "strataFamily": s["strataFamily"],
        "msRepo": s["msRepo"],
        "hfRepo": s["hfRepo"],
        "params": s.get("params") or "",
        "defaultQuant": s.get("defaultQuant") or "",
        "sizeGb": s.get("sizeGb"),
        "sizeBytes": size_bytes,
        "downloads": s.get("downloads") or 0,
        "likes": s.get("likes") or 0,
        "tags": s.get("tags") or [],
        "capabilities": s.get("capabilities") or [],
        "summary": s.get("summary") or "",
        "updatedAt": s.get("updatedAt") or "",
        "releasedAt": s.get("updatedAt") or "",
        "staffPick": True,
        "source": "modelscope",
        "fit": fit,
        "downloaded": downloaded,
    }


async def explore_strata_models(
    q: str = "",
    source: str = "auto",
    tab: str = "staff",
    size_band: str = "",
    fit_only: bool = False,
    limit: int = 40,
) -> dict[str, Any]:
    hw = strata_backend.query_strata_hardware()
    local_map = _local_downloaded_map()
    query = (q or "").strip()
    q_low = query.lower()

    items = [_catalog_item_to_entry(s, hw, local_map) for s in STRATA_CATALOG]
    if query:
        items = [
            x
            for x in items
            if q_low in x["id"].lower()
            or q_low in x["name"].lower()
            or q_low in x["msRepo"].lower()
            or q_low in str(x.get("strataFamily") or "").lower()
            or q_low in str(x.get("summary") or "").lower()
            or any(q_low in str(t).lower() for t in x.get("tags") or [])
        ]

    if tab == "popular":
        items.sort(key=lambda x: int(x.get("downloads") or 0), reverse=True)
    elif tab == "recent":
        items.sort(key=lambda x: str(x.get("updatedAt") or ""), reverse=True)

    if size_band:
        items = [x for x in items if explore._matches_size_band(x, size_band)]
    if fit_only:
        items = [
            x
            for x in items
            if (x.get("fit") or {}).get("state") in ("full_gpu", "hybrid_gpu_ram")
        ]

    used_src = "hf-mirror" if source in ("hf", "hf-mirror") else "modelscope"
    return {
        "ok": True,
        "items": items[: max(1, min(limit, 80))],
        "staffCount": len(items),
        "source": used_src,
        "error": "",
        "hardware": hw,
        "backend": "strata",
    }


_STRATA_ALLOW_EXT = (
    ".strata",
    ".gguf",
    ".safetensors",
    ".json",
    ".jinja",
    ".tiktoken",
    ".model",
)


def _is_strata_repo_file(name: str) -> bool:
    low = name.lower()
    if any(low.endswith(ext) for ext in _STRATA_ALLOW_EXT):
        return True
    if ".part-" in low:
        return True
    return False


async def _fetch_ms_all_files(repo: str) -> list[dict[str, Any]]:
    files_out: list[dict[str, Any]] = []
    async with httpx.AsyncClient(timeout=12.0, follow_redirects=True) as client:
        r = await client.get(f"{MODELSCOPE_BASE}/api/v1/models/{repo}/repo/files", params={"Revision": "master"})
        r.raise_for_status()
        j = r.json()
        if int(j.get("Code") or 0) != 200:
            raise RuntimeError(str(j.get("Message") or "ms_files_error"))
        top = (j.get("Data") or {}).get("Files") or []
        trees: list[str] = []
        for f in top:
            if f.get("Type") == "tree" and f.get("Path"):
                p = str(f["Path"])
                if not p.startswith("."):
                    trees.append(p)
            else:
                name = str(f.get("Name") or "")
                if _is_strata_repo_file(name):
                    files_out.append(
                        {
                            "path": str(f.get("Path") or name),
                            "name": name,
                            "size": int(f.get("Size") or 0),
                        }
                    )

        if trees:
            async def sub_req(sub: str) -> list[dict[str, Any]]:
                try:
                    sr = await client.get(
                        f"{MODELSCOPE_BASE}/api/v1/models/{repo}/repo/files",
                        params={"Revision": "master", "Root": sub},
                    )
                    if sr.status_code != 200:
                        return []
                    sj = sr.json()
                    res = []
                    for sf in (sj.get("Data") or {}).get("Files") or []:
                        sname = str(sf.get("Name") or "")
                        if _is_strata_repo_file(sname):
                            res.append(
                                {
                                    "path": str(sf.get("Path") or f"{sub}/{sname}"),
                                    "name": sname,
                                    "size": int(sf.get("Size") or 0),
                                }
                            )
                    return res
                except Exception:
                    return []

            sub_lists = await asyncio.gather(*(sub_req(t) for t in trees[:12]), return_exceptions=True)
            for sl in sub_lists:
                if isinstance(sl, list):
                    files_out.extend(sl)
    return files_out


async def _fetch_hf_all_files(endpoint: str, repo: str) -> list[dict[str, Any]]:
    async with httpx.AsyncClient(timeout=12.0, follow_redirects=True) as client:
        r = await client.get(f"{endpoint.rstrip('/')}/api/models/{repo}", params={"blobs": "true"})
        r.raise_for_status()
        raw = r.json()
    out: list[dict[str, Any]] = []
    for sib in raw.get("siblings") or []:
        rf = str((sib or {}).get("rfilename") or "")
        if not _is_strata_repo_file(rf):
            continue
        sz = int((sib or {}).get("size") or ((sib or {}).get("lfs") or {}).get("size") or 0)
        out.append({"path": rf, "name": rf.rsplit("/", 1)[-1], "size": sz})
    return out


def _build_strata_native_options(
    cat: dict[str, Any],
    raw_files: list[dict[str, Any]],
    hw: dict[str, Any],
    local_ids: set[str],
) -> list[dict[str, Any]]:
    packs = cat.get("packs") or []
    pack_tokens = [str(p.get("match") or p["quant"]).lower() for p in packs]

    # Identify companion files (tokenizer / PLE / Vision / Loop / MTP / Engram / Chat template) shared across packs.
    has_vision_v2 = any("vision-v2" in str(f.get("path") or "").lower() for f in raw_files)
    companions: list[dict[str, Any]] = []
    for f in raw_files:
        path = str(f.get("path") or "")
        base = path.rsplit("/", 1)[-1].lower()
        if any(tok in base for tok in pack_tokens) and (".strata" in base):
            continue
        if any(
            k in base
            for k in ("tokenizer", "config.json", "ple-", "vision", "loop", "mtp", "engram", "chat_template")
        ) and not base.startswith("."):
            # Prefer Q4 PLE over Q8 PLE by default to keep download smaller
            if "ple-q8" in base:
                continue
            # Prefer Vision-v2 over legacy v1 Vision when both exist in the repo
            if has_vision_v2 and "vision" in base and "vision-v2" not in base:
                continue
            companions.append(f)

    options: list[dict[str, Any]] = []
    for p in packs:
        tok = str(p.get("match") or p["quant"]).lower()
        matched = [
            f for f in raw_files
            if tok in str(f.get("name") or f.get("path") or "").lower()
            and ".strata" in str(f.get("name") or f.get("path") or "").lower()
        ]
        matched.sort(key=lambda x: str(x.get("path") or ""))
        if matched:
            pack_files = matched + companions
            file_paths = [str(f["path"]) for f in pack_files]
            primary = str(matched[0]["path"])
            primary_name = primary.rsplit("/", 1)[-1]
            size_bytes = sum(int(f.get("size") or 0) for f in pack_files)
        else:
            # Offline/metadata-only fallback using known pack filename pattern
            base_name = cat["id"].split("/")[-1].replace("-Strata", "")
            primary_name = f"{base_name}-{p['quant']}.strata"
            primary = primary_name
            file_paths = [primary_name]
            size_bytes = int(float(p.get("sizeGb") or 0) * (1024**3))

        if size_bytes <= 0:
            size_bytes = int(float(p.get("sizeGb") or 0) * (1024**3))

        fit = estimate_strata_fit(size_bytes, hw)
        reg_key = f"{cat['id']}:{p['quant']}".lower()
        options.append(
            {
                "quant": p["quant"],
                "desc": p.get("desc") or "",
                "primaryFile": primary,
                "fileName": primary_name,
                "files": file_paths,
                "shardCount": len(file_paths),
                "sizeBytes": size_bytes,
                "sizeGb": round(size_bytes / (1024**3), 2) if size_bytes > 0 else p.get("sizeGb"),
                "fit": fit,
                "downloaded": reg_key in local_ids or cat["id"].lower() in local_ids,
                "recommended": bool(p.get("recommended")),
                "strataFamily": cat["strataFamily"],
                "strataModel": p.get("strataModel") or p["quant"],
            }
        )
    return options


def _build_strata_gguf_options(
    cat: dict[str, Any],
    raw_files: list[dict[str, Any]],
    hw: dict[str, Any],
    local_ids: set[str],
) -> list[dict[str, Any]]:
    gguf_files = [f for f in raw_files if str(f.get("path") or "").lower().endswith(".gguf")]
    grouped = explore._group_gguf_files(gguf_files, hw, cat["id"], set())
    opts = grouped.get("options") or []
    mmproj = [str(m.get("path") or "") for m in (grouped.get("mmprojFiles") or []) if m.get("path")]

    # Map quant names back to Strata's curated model choices if available
    pack_map = {str(p["quant"]).upper(): p for p in (cat.get("packs") or [])}
    out: list[dict[str, Any]] = []
    for o in opts:
        q_up = str(o.get("quant") or "").upper()
        # Filter out raw F16/BF16 giant repos unless no other options exist
        matched_pack = pack_map.get(q_up)
        # For ISTA-DASLab or Unsloth, also inspect filename if _extract_quant returned generic GGUF
        if not matched_pack:
            fname_up = str(o.get("fileName") or "").upper()
            for pk, pv in pack_map.items():
                if pk in fname_up:
                    matched_pack = pv
                    o["quant"] = pv["quant"]
                    break

        files_list = list(o.get("files") or [])
        if mmproj and mmproj[0] not in files_list:
            files_list.append(mmproj[0])

        sz = int(o.get("sizeBytes") or 0)
        fit = estimate_strata_fit(sz, hw)
        reg_key = f"{cat['id']}:{o['quant']}".lower()
        out.append(
            {
                **o,
                "files": files_list,
                "desc": (matched_pack.get("desc") if matched_pack else o.get("desc")) or o.get("desc") or "",
                "fit": fit,
                "downloaded": reg_key in local_ids or cat["id"].lower() in local_ids,
                "recommended": bool(matched_pack and matched_pack.get("recommended")) or bool(o.get("recommended")),
                "strataFamily": cat["strataFamily"],
                "strataModel": (matched_pack.get("strataModel") if matched_pack else o["quant"]),
            }
        )

    if not out:
        for p in cat.get("packs") or []:
            sz = int(float(p.get("sizeGb") or 0) * (1024**3))
            fit = estimate_strata_fit(sz, hw)
            reg_key = f"{cat['id']}:{p['quant']}".lower()
            out.append(
                {
                    "quant": p["quant"],
                    "desc": p.get("desc") or "",
                    "primaryFile": f"{cat['id'].split('/')[-1]}-{p['quant']}.gguf",
                    "fileName": f"{cat['id'].split('/')[-1]}-{p['quant']}.gguf",
                    "files": [f"{cat['id'].split('/')[-1]}-{p['quant']}.gguf"],
                    "shardCount": 1,
                    "sizeBytes": sz,
                    "sizeGb": p.get("sizeGb"),
                    "fit": fit,
                    "downloaded": reg_key in local_ids,
                    "recommended": bool(p.get("recommended")),
                    "strataFamily": cat["strataFamily"],
                    "strataModel": p.get("strataModel") or p["quant"],
                }
            )
    return out


async def get_strata_model_options(
    model_id: str,
    ms_repo: str = "",
    hf_repo: str = "",
    source: str = "auto",
) -> dict[str, Any]:
    mid = str(model_id or "").strip()
    if not mid:
        return {"ok": False, "error": "modelId_required"}

    cat = next((c for c in STRATA_CATALOG if c["id"].lower() == mid.lower()), None)
    ms_target = (ms_repo or (cat or {}).get("msRepo") or mid).strip()
    hf_target = (hf_repo or (cat or {}).get("hfRepo") or mid).strip()
    hw = strata_backend.query_strata_hardware()

    local_ids = {str(m.get("id") or "").lower() for m in strata_backend.load_registry() if m.get("id")}

    cache_key = f"strata|{source}|{ms_target}|{hf_target}"
    cached = _OPTIONS_CACHE.get(cache_key)
    raw_files: list[dict[str, Any]] = []
    used_source = ""
    errors: list[str] = []

    if cached and cached[0] > time.time():
        raw_files = cached[1]["rawFiles"]
        used_source = cached[1]["source"]
    else:
        if source in ("auto", "modelscope"):
            try:
                raw_files = await _fetch_ms_all_files(ms_target)
                if raw_files:
                    used_source = "modelscope"
            except Exception as e:
                errors.append(f"ModelScope: {str(e)[:120]}")

        if not raw_files and source in ("auto", "hf", "hf-mirror", "huggingface"):
            for ep, tag in ((HF_MIRROR, "hf-mirror"), (HF_OFFICIAL, "huggingface")):
                try:
                    raw_files = await _fetch_hf_all_files(ep, hf_target)
                    if raw_files:
                        used_source = tag
                        break
                except Exception as e:
                    errors.append(f"{tag}: {str(e)[:120]}")

        if raw_files:
            _OPTIONS_CACHE[cache_key] = (
                time.time() + _OPTIONS_TTL,
                {"rawFiles": raw_files, "source": used_source},
            )

    if cat and cat.get("repoType") == "strata":
        options = _build_strata_native_options(cat, raw_files, hw, local_ids)
    elif cat:
        options = _build_strata_gguf_options(cat, raw_files, hw, local_ids)
    else:
        # Generic fallback if queried by repo id
        options = _build_strata_gguf_options(
            {"id": mid, "strataFamily": "qwen", "packs": []},
            raw_files,
            hw,
            local_ids,
        )

    fam = (cat or {}).get("strataFamily") or "strata"
    return {
        "ok": True,
        "modelId": mid,
        "msRepo": ms_target,
        "hfRepo": hf_target,
        "source": used_source or ("modelscope" if source != "hf" else "hf-mirror"),
        "options": options,
        "mmprojFiles": [],
        "arch": fam,
        "archStatus": "confirmed",
        "hardware": hw,
        "errors": errors,
        "backend": "strata",
    }
