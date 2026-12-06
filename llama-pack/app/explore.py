"""LM Studio Bionic-style model discovery, quantization picker, and China-first catalog."""
from __future__ import annotations

import asyncio
import os
import re
import time
from datetime import datetime, timezone
from typing import Any
from urllib.parse import quote

import httpx

from app import catalog, gpu, models

MODELSCOPE_BASE = "https://www.modelscope.cn"
MODELSCOPE_SEARCH_API = f"{MODELSCOPE_BASE}/api/v1/dolphin/models"
HF_MIRROR = os.environ.get("HF_ENDPOINT", "https://hf-mirror.com").rstrip("/")
HF_OFFICIAL = "https://huggingface.co"

# Staff Picks: China-verified popular open-weight GGUF repos (ModelScope + HF mirror).
STAFF_PICKS: list[dict[str, Any]] = [
    {
        "id": "Qwen/Qwen2.5-0.5B-Instruct-GGUF",
        "name": "Qwen2.5-0.5B-Instruct",
        "author": "Qwen",
        "msRepo": "Qwen/Qwen2.5-0.5B-Instruct-GGUF",
        "hfRepo": "Qwen/Qwen2.5-0.5B-Instruct-GGUF",
        "params": "0.5B",
        "defaultQuant": "Q4_K_M",
        "sizeGb": 0.46,
        "downloads": 180000,
        "likes": 620,
        "tags": ["轻量", "极速", "中文", "工具调用"],
        "capabilities": ["tools"],
        "summary": "超轻量千问 2.5 指令模型，约 469MB，极速下载与本地测试首选。",
        "updatedAt": "2024-09-19",
    },
    {
        "id": "Qwen/Qwen2.5-3B-Instruct-GGUF",
        "name": "Qwen2.5-3B-Instruct",
        "author": "Qwen",
        "msRepo": "Qwen/Qwen2.5-3B-Instruct-GGUF",
        "hfRepo": "Qwen/Qwen2.5-3B-Instruct-GGUF",
        "params": "3B",
        "defaultQuant": "Q4_K_M",
        "sizeGb": 1.93,
        "downloads": 260000,
        "likes": 890,
        "tags": ["轻量", "日常对话", "中文"],
        "capabilities": ["tools"],
        "summary": "低显存设备友好的 3B 日常对话与摘要模型，8GB 显卡可满速运行。",
        "updatedAt": "2024-09-19",
    },
    {
        "id": "Qwen/Qwen2.5-7B-Instruct-GGUF",
        "name": "Qwen2.5-7B-Instruct",
        "author": "Qwen",
        "msRepo": "Qwen/Qwen2.5-7B-Instruct-GGUF",
        "hfRepo": "Qwen/Qwen2.5-7B-Instruct-GGUF",
        "params": "7B",
        "defaultQuant": "Q4_K_M",
        "sizeGb": 4.46,
        "downloads": 580000,
        "likes": 2100,
        "tags": ["均衡主力", "中文", "工具调用"],
        "capabilities": ["tools"],
        "summary": "8-12GB 显存主力模型，中英文理解、指令遵循与工具调用均衡。",
        "updatedAt": "2024-09-19",
    },
    {
        "id": "Qwen/Qwen2.5-Coder-7B-Instruct-GGUF",
        "name": "Qwen2.5-Coder-7B-Instruct",
        "author": "Qwen",
        "msRepo": "Qwen/Qwen2.5-Coder-7B-Instruct-GGUF",
        "hfRepo": "Qwen/Qwen2.5-Coder-7B-Instruct-GGUF",
        "params": "7B",
        "defaultQuant": "Q4_K_M",
        "sizeGb": 4.46,
        "downloads": 310000,
        "likes": 1450,
        "tags": ["编程", "代码", "工具调用"],
        "capabilities": ["code", "tools"],
        "summary": "专精代码补全、重构与脚本生成的本地编程助手。",
        "updatedAt": "2024-11-12",
    },
    {
        "id": "Qwen/Qwen2.5-14B-Instruct-GGUF",
        "name": "Qwen2.5-14B-Instruct",
        "author": "Qwen",
        "msRepo": "Qwen/Qwen2.5-14B-Instruct-GGUF",
        "hfRepo": "Qwen/Qwen2.5-14B-Instruct-GGUF",
        "params": "14B",
        "defaultQuant": "Q4_K_M",
        "sizeGb": 8.40,
        "downloads": 290000,
        "likes": 1680,
        "tags": ["高智商", "中文", "12-16G显卡"],
        "capabilities": ["tools"],
        "summary": "14B 高质量指令模型，复杂分析与长文本任务表现出色。",
        "updatedAt": "2024-09-19",
    },
    {
        "id": "Qwen/Qwen3-4B-GGUF",
        "name": "Qwen3-4B",
        "author": "Qwen",
        "msRepo": "Qwen/Qwen3-4B-GGUF",
        "hfRepo": "Qwen/Qwen3-4B-GGUF",
        "params": "4B",
        "defaultQuant": "Q4_K_M",
        "sizeGb": 2.38,
        "downloads": 210000,
        "likes": 950,
        "tags": ["思考模式", "轻量", "中文"],
        "capabilities": ["thinking", "tools"],
        "summary": "支持思考/非思考双模式的新一代 Qwen3 轻量主力。",
        "updatedAt": "2025-04-29",
    },
    {
        "id": "Qwen/Qwen3-8B-GGUF",
        "name": "Qwen3-8B",
        "author": "Qwen",
        "msRepo": "Qwen/Qwen3-8B-GGUF",
        "hfRepo": "Qwen/Qwen3-8B-GGUF",
        "params": "8B",
        "defaultQuant": "Q4_K_M",
        "sizeGb": 4.68,
        "downloads": 390000,
        "likes": 1820,
        "tags": ["思考模式", "均衡", "中文"],
        "capabilities": ["thinking", "tools"],
        "summary": "Qwen3 8B 均衡推理模型，兼顾深度思考与对话响应速度。",
        "updatedAt": "2025-04-29",
    },
    {
        "id": "unsloth/DeepSeek-R1-Distill-Qwen-7B-GGUF",
        "name": "DeepSeek-R1-Distill-Qwen-7B",
        "author": "unsloth",
        "msRepo": "unsloth/DeepSeek-R1-Distill-Qwen-7B-GGUF",
        "hfRepo": "unsloth/DeepSeek-R1-Distill-Qwen-7B-GGUF",
        "params": "7B",
        "defaultQuant": "Q4_K_M",
        "sizeGb": 4.46,
        "downloads": 420000,
        "likes": 1950,
        "tags": ["深度思考", "数学推理"],
        "capabilities": ["thinking"],
        "summary": "DeepSeek-R1 蒸馏 7B 推理模型，适合逻辑推演与数学问答。",
        "updatedAt": "2025-01-22",
    },
    {
        "id": "unsloth/gemma-4-E2B-it-GGUF",
        "name": "gemma-4-E2B-it",
        "author": "unsloth",
        "msRepo": "unsloth/gemma-4-E2B-it-GGUF",
        "hfRepo": "unsloth/gemma-4-E2B-it-GGUF",
        "params": "E2B",
        "defaultQuant": "Q4_K_M",
        "sizeGb": 3.19,
        "downloads": 160000,
        "likes": 780,
        "tags": ["Gemma 4", "轻量", "低显存"],
        "capabilities": ["tools"],
        "summary": "Google Gemma 4 E2B 轻量对话版，内置官方 Jinja 模板调优。",
        "updatedAt": "2026-04-01",
    },
    {
        "id": "unsloth/gemma-4-E4B-it-GGUF",
        "name": "gemma-4-E4B-it",
        "author": "unsloth",
        "msRepo": "unsloth/gemma-4-E4B-it-GGUF",
        "hfRepo": "unsloth/gemma-4-E4B-it-GGUF",
        "params": "E4B",
        "defaultQuant": "Q4_K_M",
        "sizeGb": 4.97,
        "downloads": 240000,
        "likes": 1120,
        "tags": ["Gemma 4", "推荐", "高性价比"],
        "capabilities": ["tools"],
        "summary": "Google Gemma 4 E4B 均衡版本，8GB 显存流畅运行。",
        "updatedAt": "2026-04-01",
    },
    {
        "id": "OpenBMB/MiniCPM5-15B-A2.5B-GGUF",
        "name": "MiniCPM5-15B-A2.5B",
        "author": "OpenBMB",
        "msRepo": "OpenBMB/MiniCPM5-15B-A2.5B-GGUF",
        "hfRepo": "OpenBMB/MiniCPM5-15B-A2.5B-GGUF",
        "params": "15B-A2.5B",
        "defaultQuant": "Q4_K_M",
        "sizeGb": 9.20,
        "downloads": 95000,
        "likes": 540,
        "tags": ["MoE", "极快生成", "国产端侧"],
        "capabilities": ["thinking", "tools"],
        "summary": "面壁智能 MoE 端侧大模型，仅 2.5B 激活参数即可获得 15B 级能力。",
        "updatedAt": "2026-11-20",
    },
    {
        "id": "unsloth/Qwen3.8-27B-GGUF",
        "name": "Qwen3.8-27B",
        "author": "unsloth",
        "msRepo": "unsloth/Qwen3.8-27B-GGUF",
        "hfRepo": "unsloth/Qwen3.8-27B-GGUF",
        "params": "27B",
        "defaultQuant": "UD-Q4_K_XL",
        "sizeGb": 16.50,
        "downloads": 806000,
        "likes": 2400,
        "tags": ["24G显存旗舰", "思考模式", "中文"],
        "capabilities": ["thinking", "tools"],
        "summary": "24GB 显存旗舰首选，复杂 Agent 编排与长程推理表现优异。",
        "updatedAt": "2026-09-01",
    },
    {
        "id": "unsloth/Qwen4-35B-A3B-GGUF",
        "name": "Qwen4-35B-A3B",
        "author": "unsloth",
        "msRepo": "unsloth/Qwen4-35B-A3B-GGUF",
        "hfRepo": "unsloth/Qwen4-35B-A3B-GGUF",
        "params": "35B-A3B",
        "defaultQuant": "UD-Q4_K_XL",
        "sizeGb": 20.50,
        "downloads": 471000,
        "likes": 1900,
        "tags": ["旗舰 MoE", "24G显卡", "高吞吐"],
        "capabilities": ["thinking", "tools"],
        "summary": "新一代 35B MoE 架构，每次推理仅激活 3B 参数，兼顾旗舰质量与极高速度。",
        "updatedAt": "2026-12-03",
    },
]

_OPTIONS_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}
_OPTIONS_TTL = 1800.0
_SEARCH_CACHE: dict[str, tuple[float, list[dict[str, Any]], str]] = {}
_SEARCH_TTL = 300.0

_SKIP_HINTS = (
    "embedding",
    "bge-",
    "reranker",
    "whisper",
    "-asr",
    "asr-",
    "-tts",
    "tts-",
    "speech",
    "voice",
    "music",
    "yue2",
    "diffusion",
    "flux",
    "stable-diffusion",
    "sdxl",
    "controlnet",
    "clip-",
    "object-detection",
)

_QUANT_LABELS: dict[str, tuple[int, str]] = {
    "UD-Q4_K_XL": (1, "动态高保真 4-bit（Unsloth 推荐）"),
    "Q4_K_M": (2, "均衡 4-bit（体积与质量最佳平衡）"),
    "Q5_K_M": (3, "高质量 5-bit（更稳的逻辑与代码）"),
    "UD-Q5_K_XL": (4, "动态高保真 5-bit"),
    "Q6_K": (5, "准无损 6-bit"),
    "Q8_0": (6, "极高质量 8-bit（显存充足首选）"),
    "UD-Q6_K_XL": (7, "动态 6-bit"),
    "UD-Q8_K_XL": (8, "动态 8-bit"),
    "Q4_K_S": (9, "紧凑 4-bit"),
    "Q4_0": (10, "经典 4-bit"),
    "IQ4_XS": (11, "极紧凑 4-bit"),
    "IQ4_NL": (12, "紧凑 4-bit"),
    "Q3_K_M": (13, "轻量 3-bit（低显存兜底）"),
    "Q3_K_L": (14, "轻量 3-bit"),
    "Q3_K_S": (15, "超轻 3-bit"),
    "Q2_K": (16, "极限压缩 2-bit（画质损失明显）"),
    "IQ2_XXS": (17, "极限 2-bit"),
    "BF16": (18, "原生 BF16 权重（体积巨大）"),
    "F16": (19, "原生 FP16 权重（体积巨大）"),
}


def _extract_quant(fname: str) -> str:
    """Extract canonical quantization label from a GGUF file or folder path."""
    base = fname.rsplit("/", 1)[-1]
    # Strip shard suffix first: xxx-00001-of-00004.gguf -> xxx
    clean = re.sub(r"-\d{5}-of-\d{5}(?=\.gguf$)", "", base, flags=re.IGNORECASE)
    patterns = [
        r"(UD-?(?:I?Q\d(?:_[A-Z0-9]+)*))",
        r"(?:[-_.])((?:I?Q\d(?:_[A-Z0-9]+)*)|BF16|FP16|F16|F32)(?:\.gguf$|$)",
    ]
    for pat in patterns:
        m = re.search(pat, clean, re.IGNORECASE)
        if m:
            return m.group(1).upper()
    # Check parent folder name (e.g. Q8_0/model-00001-of-00002.gguf)
    if "/" in fname:
        parent = fname.rsplit("/", 2)[-2]
        m = re.search(r"^(UD-?(?:I?Q\d(?:_[A-Z0-9]+)*)|(?:I?Q\d(?:_[A-Z0-9]+)*)|BF16|FP16|F16)$", parent, re.IGNORECASE)
        if m:
            return m.group(1).upper()
    return "GGUF"


def _quant_sort_key(quant: str) -> tuple[int, str]:
    q = quant.upper()
    if q in _QUANT_LABELS:
        return _QUANT_LABELS[q][0], q
    # Fuzzy match prefix
    for k, (rank, _desc) in _QUANT_LABELS.items():
        if k in q:
            return rank + 20, q
    return 99, q


def _quant_desc(quant: str) -> str:
    q = quant.upper()
    if q in _QUANT_LABELS:
        return _QUANT_LABELS[q][1]
    if "Q4" in q:
        return "4-bit 量化（兼顾速度与精度）"
    if "Q5" in q:
        return "5-bit 量化（较高质量）"
    if "Q6" in q:
        return "6-bit 量化（接近原精度）"
    if "Q8" in q:
        return "8-bit 量化（极高精度）"
    if "Q3" in q:
        return "3-bit 量化（低显存省空间）"
    if "Q2" in q or "IQ1" in q:
        return "极低比特压缩（仅紧急省空间使用）"
    if "16" in q:
        return "半精度原始权重"
    return "GGUF 量化版本"


def _infer_capabilities(model_id: str, tags: list[str] | None = None, task: str = "") -> list[str]:
    low = (model_id + " " + " ".join(tags or []) + " " + task).lower()
    caps: list[str] = []
    if any(k in low for k in ("r1", "think", "reason", "qwen3", "qwen4", "qwq")):
        caps.append("thinking")
    if any(k in low for k in ("coder", "code", "devstral", "starcoder")):
        caps.append("code")
    if "image-text-to-text" in low or "-vl" in low:
        caps.append("vision")
    if any(k in low for k in ("instruct", "qwen", "gemma", "llama", "mistral")):
        caps.append("tools")
    return caps


def _infer_params(model_id: str) -> str:
    m = re.search(r"[-_](\d+(?:\.\d+)?[BM](?:-A\d+(?:\.\d+)?[BM])?|E\d+B)(?:[-_.]|$)", model_id, re.IGNORECASE)
    return m.group(1).upper() if m else ""


def _is_llm_candidate(model_id: str, tags: list[str] | None = None, task: str = "") -> bool:
    low = model_id.lower()
    if any(h in low for h in _SKIP_HINTS):
        return False
    t = (task or "").lower()
    if t and t not in ("text-generation", "conversational", "image-text-to-text", ""):
        return False
    return True


def _local_downloaded_map() -> dict[str, list[dict[str, Any]]]:
    by_repo: dict[str, list[dict[str, Any]]] = {}
    for e in models.load_registry():
        repo = str(e.get("ggufRepo") or e.get("id") or "").split(":")[0]
        if not repo:
            continue
        by_repo.setdefault(repo.lower(), []).append(e)
    return by_repo


def _fmt_date(val: Any) -> str:
    """Normalize a Unix timestamp or ISO date string into YYYY-MM-DD (UTC)."""
    if val is None or val == "":
        return ""
    if isinstance(val, (int, float)):
        ts = float(val)
        if ts <= 0:
            return ""
        if ts > 1e12:
            ts /= 1000.0
        try:
            return datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%Y-%m-%d")
        except Exception:
            return ""
    s = str(val).strip()
    m = re.match(r"^(\d{4}-\d{2}-\d{2})", s)
    if m:
        return m.group(1)
    try:
        ts = float(s)
        if ts > 0:
            if ts > 1e12:
                ts /= 1000.0
            return datetime.fromtimestamp(ts, tz=timezone.utc).strftime("%Y-%m-%d")
    except Exception:
        pass
    return ""


def _staff_to_item(s: dict[str, Any], hw: dict[str, Any], local_map: dict[str, list[dict[str, Any]]]) -> dict[str, Any]:
    size_bytes = int(round(float(s.get("sizeGb") or 0) * (1024**3)))
    fit = gpu.estimate_fit(size_bytes, hw)
    repo_key = str(s["id"]).lower()
    local_hits = local_map.get(repo_key, [])
    rel = _fmt_date(s.get("releasedAt") or s.get("updatedAt"))
    upd = _fmt_date(s.get("updatedAt") or rel)
    return {
        "id": s["id"],
        "name": s["name"],
        "author": s["author"],
        "msRepo": s.get("msRepo") or s["id"],
        "hfRepo": s.get("hfRepo") or s["id"],
        "source": "modelscope",
        "staffPick": True,
        "params": s.get("params") or _infer_params(s["id"]),
        "defaultQuant": s.get("defaultQuant") or "Q4_K_M",
        "sizeGb": s.get("sizeGb"),
        "downloads": s.get("downloads") or 0,
        "likes": s.get("likes") or 0,
        "tags": list(s.get("tags") or []),
        "capabilities": list(s.get("capabilities") or []),
        "summary": s.get("summary") or "",
        "releasedAt": rel,
        "updatedAt": upd,
        "fit": fit,
        "downloaded": bool(local_hits),
        "downloadedQuants": [str(x.get("quant") or "").upper() for x in local_hits if x.get("quant")],
    }


def _ms_item_to_entry(raw: dict[str, Any], hw: dict[str, Any], local_map: dict[str, list[dict[str, Any]]]) -> dict[str, Any] | None:
    ns = str(raw.get("Path") or "").strip()
    name = str(raw.get("Name") or "").strip()
    if not ns or not name:
        return None
    mid = f"{ns}/{name}"
    if "gguf" not in mid.lower():
        return None
    tasks = [str(t.get("Name") or "") for t in (raw.get("Tasks") or []) if isinstance(t, dict)]
    task = tasks[0] if tasks else ""
    if not _is_llm_candidate(mid, tasks, task):
        return None
    upd = _fmt_date(raw.get("LastUpdatedTime") or raw.get("GmtModified"))
    rel = _fmt_date(raw.get("CreatedTime") or raw.get("GmtCreate") or upd) or upd
    params = _infer_params(mid)
    local_hits = local_map.get(mid.lower(), [])
    # Heuristic size estimate from params when file list hasn't been opened yet
    est_bytes = 0
    if params:
        m = re.match(r"(\d+(?:\.\d+)?)B", params)
        if m:
            est_bytes = int(float(m.group(1)) * 0.62 * (1024**3))
    fit = gpu.estimate_fit(est_bytes, hw) if est_bytes > 0 else {"state": "unknown", "label": "点击查看量化适配", "estMemGb": 0.0}
    return {
        "id": mid,
        "name": name.replace("-GGUF", "").replace("_GGUF", ""),
        "author": ns,
        "msRepo": mid,
        "hfRepo": mid,
        "source": "modelscope",
        "staffPick": False,
        "params": params,
        "defaultQuant": "Q4_K_M",
        "sizeGb": round(est_bytes / (1024**3), 1) if est_bytes else None,
        "sizeEstimated": bool(est_bytes),
        "downloads": int(raw.get("Downloads") or 0),
        "likes": int(raw.get("Stars") or 0),
        "tags": ["GGUF"] + ([params] if params else []),
        "capabilities": _infer_capabilities(mid, tasks, task),
        "summary": str(raw.get("ChineseName") or raw.get("Description") or "")[:160],
        "releasedAt": rel,
        "updatedAt": upd,
        "fit": fit,
        "downloaded": bool(local_hits),
        "downloadedQuants": [str(x.get("quant") or "").upper() for x in local_hits if x.get("quant")],
    }


def _hf_item_to_entry(raw: dict[str, Any], hw: dict[str, Any], local_map: dict[str, list[dict[str, Any]]], source_tag: str) -> dict[str, Any] | None:
    mid = str(raw.get("id") or raw.get("modelId") or "").strip()
    if not mid or "/" not in mid:
        return None
    tag = str(raw.get("pipeline_tag") or raw.get("pipelineTag") or "")
    tags = [str(x) for x in (raw.get("tags") or [])[:12]]
    if not _is_llm_candidate(mid, tags, tag):
        return None
    author, name = mid.split("/", 1)
    params = _infer_params(mid)
    est_bytes = 0
    if params:
        m = re.match(r"(\d+(?:\.\d+)?)B", params)
        if m:
            est_bytes = int(float(m.group(1)) * 0.62 * (1024**3))
    fit = gpu.estimate_fit(est_bytes, hw) if est_bytes > 0 else {"state": "unknown", "label": "点击查看量化适配", "estMemGb": 0.0}
    local_hits = local_map.get(mid.lower(), [])
    upd = _fmt_date(raw.get("lastModified") or raw.get("createdAt"))
    rel = _fmt_date(raw.get("createdAt") or raw.get("lastModified")) or upd
    return {
        "id": mid,
        "name": name.replace("-GGUF", "").replace("_GGUF", ""),
        "author": author,
        "msRepo": mid,
        "hfRepo": mid,
        "source": source_tag,
        "staffPick": False,
        "params": params,
        "defaultQuant": "Q4_K_M",
        "sizeGb": round(est_bytes / (1024**3), 1) if est_bytes else None,
        "sizeEstimated": bool(est_bytes),
        "downloads": int(raw.get("downloads") or 0),
        "likes": int(raw.get("likes") or 0),
        "tags": ["GGUF"] + ([params] if params else []),
        "capabilities": _infer_capabilities(mid, tags, tag),
        "summary": "",
        "releasedAt": rel,
        "updatedAt": upd,
        "fit": fit,
        "downloaded": bool(local_hits),
        "downloadedQuants": [str(x.get("quant") or "").upper() for x in local_hits if x.get("quant")],
    }


async def _search_modelscope(q: str, tab: str, limit: int) -> list[dict[str, Any]]:
    # ModelScope /api/v1/dolphin/models supports Default / GmtModified (rejects Downloads with 400).
    sort_by = "GmtModified" if tab == "recent" else "Default"
    name_query = f"{q.strip()} GGUF" if q.strip() else "GGUF"
    payload = {
        "PageSize": min(max(limit, 12), 40),
        "PageNumber": 1,
        "SortBy": sort_by,
        "Target": "",
        "SingleCriterion": [],
        "Name": name_query,
    }
    async with httpx.AsyncClient(timeout=8.0, follow_redirects=True) as client:
        r = await client.put(
            MODELSCOPE_SEARCH_API,
            json=payload,
            headers={"User-Agent": "MTNode-LocalLLM/2.1", "Content-Type": "application/json"},
        )
        r.raise_for_status()
        j = r.json()
    if int(j.get("Code") or 0) != 200:
        raise RuntimeError(str(j.get("Message") or "modelscope_error"))
    raw_models = ((j.get("Data") or {}).get("Model") or {}).get("Models") or []
    return list(raw_models)


async def _search_hf(endpoint: str, q: str, tab: str, limit: int) -> list[dict[str, Any]]:
    search = q.strip()
    if not search:
        search = "gguf"
    elif "gguf" not in search.lower():
        search = f"{search} gguf"
    params = {
        "search": search,
        "filter": "gguf",
        "limit": min(max(limit * 2, 20), 60),
        "sort": "lastModified" if tab == "recent" else "downloads",
        "direction": "-1",
        "full": "true",
        "config": "false",
    }
    async with httpx.AsyncClient(timeout=9.0, follow_redirects=True) as client:
        r = await client.get(f"{endpoint.rstrip('/')}/api/models", params=params)
        r.raise_for_status()
        data = r.json()
    return data if isinstance(data, list) else []


def _matches_size_band(item: dict[str, Any], band: str) -> bool:
    if not band:
        return True
    gb = item.get("sizeGb")
    if gb is None:
        return False
    gb_f = float(gb)
    if band == "lt8":
        return gb_f < 8.0
    if band == "lt16":
        return gb_f < 16.0
    if band == "lt32":
        return gb_f < 32.0
    if band == "gt32":
        return gb_f >= 32.0
    return True


async def explore_models(
    q: str = "",
    source: str = "auto",
    tab: str = "staff",
    size_band: str = "",
    fit_only: bool = False,
    limit: int = 36,
) -> dict[str, Any]:
    """LM Studio Bionic-style explore endpoint: instant Staff Picks + live China-first remote search."""
    hw = gpu.query_system_hardware(models.MODELS_DIR)
    local_map = _local_downloaded_map()
    query = (q or "").strip()
    q_low = query.lower()

    staff_items = [_staff_to_item(s, hw, local_map) for s in STAFF_PICKS]
    if query:
        staff_items = [
            x
            for x in staff_items
            if q_low in x["id"].lower()
            or q_low in x["name"].lower()
            or q_low in str(x.get("summary") or "").lower()
            or any(q_low in str(t).lower() for t in x.get("tags") or [])
        ]

    remote_items: list[dict[str, Any]] = []
    used_source = "staff"
    remote_error = ""

    # On "staff" tab with empty query, still fetch top popular ModelScope items quickly (cached 5 min)
    cache_key = f"{source}|{tab}|{query.lower()}|{limit}"
    cached = _SEARCH_CACHE.get(cache_key)
    if cached and cached[0] > time.time():
        raw_remote, used_source = cached[1], cached[2]
        for raw in raw_remote:
            if used_source == "modelscope":
                ent = _ms_item_to_entry(raw, hw, local_map)
            else:
                ent = _hf_item_to_entry(raw, hw, local_map, used_source)
            if ent:
                remote_items.append(ent)
    else:
        raw_remote = []
        if source in ("auto", "modelscope"):
            try:
                raw_remote = await _search_modelscope(query, tab, limit)
                used_source = "modelscope"
                for raw in raw_remote:
                    ent = _ms_item_to_entry(raw, hw, local_map)
                    if ent:
                        remote_items.append(ent)
            except Exception as e:
                remote_error = f"ModelScope: {str(e)[:120]}"

        # Fallback to HF mirror (and official HF) if needed
        if (source == "hf") or (source == "auto" and not remote_items):
            for ep, tag in ((HF_MIRROR, "hf-mirror"), (HF_OFFICIAL, "huggingface")):
                try:
                    raw_hf = await _search_hf(ep, query, tab, limit)
                    if raw_hf:
                        raw_remote = raw_hf
                        used_source = tag
                        remote_error = ""
                        for raw in raw_hf:
                            ent = _hf_item_to_entry(raw, hw, local_map, tag)
                            if ent:
                                remote_items.append(ent)
                        break
                except Exception as e:
                    remote_error = f"{tag}: {str(e)[:120]}"

        if raw_remote:
            _SEARCH_CACHE[cache_key] = (time.time() + _SEARCH_TTL, raw_remote, used_source)

    # Deduplicate staff + remote
    seen_ids = {x["id"].lower() for x in staff_items}
    merged_remote = [x for x in remote_items if x["id"].lower() not in seen_ids]

    if tab == "popular":
        combined = sorted(staff_items + merged_remote, key=lambda x: int(x.get("downloads") or 0), reverse=True)
    elif tab == "recent":
        combined = sorted(
            merged_remote + staff_items,
            key=lambda x: str(x.get("releasedAt") or x.get("updatedAt") or ""),
            reverse=True,
        )
    else:
        combined = staff_items + merged_remote

    if size_band:
        combined = [x for x in combined if _matches_size_band(x, size_band)]
    if fit_only:
        combined = [
            x
            for x in combined
            if (x.get("fit") or {}).get("state") == "full_gpu"
        ]

    return {
        "ok": True,
        "items": combined[: max(1, min(limit, 80))],
        "staffCount": len([x for x in combined if x.get("staffPick")]),
        "source": used_source,
        "error": remote_error,
        "hardware": hw,
    }


def _group_gguf_files(raw_files: list[dict[str, Any]], hw: dict[str, Any], model_id: str, local_files: set[str]) -> dict[str, Any]:
    """Group single & split GGUF files into quantization download options."""
    mmproj: list[dict[str, Any]] = []
    buckets: dict[str, dict[str, Any]] = {}

    for f in raw_files:
        path = str(f.get("path") or f.get("name") or "").strip()
        if not path or not path.lower().endswith(".gguf"):
            continue
        size = int(f.get("size") or 0)
        low = path.lower()
        base = path.rsplit("/", 1)[-1]
        if "mmproj" in low:
            mmproj.append({"path": path, "name": base, "sizeBytes": size})
            continue
        quant = _extract_quant(path)
        # Split shards: group by shard prefix (remove -00001-of-00004)
        shard_m = re.match(r"^(.*?)-(\d{5})-of-(\d{5})\.gguf$", path, re.IGNORECASE)
        if shard_m:
            group_key = f"{quant}::{shard_m.group(1)}"
            shard_idx = int(shard_m.group(2))
            shard_total = int(shard_m.group(3))
        else:
            group_key = f"{quant}::{path}"
            shard_idx = 1
            shard_total = 1

        b = buckets.setdefault(
            group_key,
            {
                "quant": quant,
                "desc": _quant_desc(quant),
                "files": [],
                "shardCount": shard_total,
                "sizeBytes": 0,
            },
        )
        b["files"].append({"path": path, "name": base, "sizeBytes": size, "shardIdx": shard_idx})
        b["sizeBytes"] += size

    options: list[dict[str, Any]] = []
    for b in buckets.values():
        b["files"].sort(key=lambda x: (x["shardIdx"], x["path"]))
        file_paths = [x["path"] for x in b["files"]]
        primary = file_paths[0]
        primary_name = b["files"][0]["name"]
        sz = int(b["sizeBytes"] or 0)
        fit = gpu.estimate_fit(sz, hw)
        options.append(
            {
                "quant": b["quant"],
                "desc": b["desc"],
                "primaryFile": primary,
                "fileName": primary_name,
                "files": file_paths,
                "shardCount": len(file_paths),
                "sizeBytes": sz,
                "sizeGb": round(sz / (1024**3), 2) if sz > 0 else None,
                "fit": fit,
                "downloaded": primary_name in local_files or primary in local_files,
                "recommended": False,
            }
        )

    options.sort(key=lambda o: (_quant_sort_key(o["quant"]), int(o.get("sizeBytes") or 0)))

    # Mark recommended option: best balance (Q4_K_M / UD-Q4_K_XL / Q5_K_M / Q8_0) that fits GPU
    staff = next((s for s in STAFF_PICKS if s["id"].lower() == model_id.lower()), None)
    preferred_q = str((staff or {}).get("defaultQuant") or "").upper()
    rec_idx = -1
    if preferred_q:
        for i, o in enumerate(options):
            if o["quant"] == preferred_q and o["fit"]["state"] in ("full_gpu", "partial_gpu"):
                rec_idx = i
                break
    if rec_idx < 0:
        for i, o in enumerate(options):
            if o["fit"]["state"] == "full_gpu" and o["quant"] not in ("BF16", "F16", "F32", "Q2_K"):
                rec_idx = i
                break
    if rec_idx < 0:
        for i, o in enumerate(options):
            if o["fit"]["state"] in ("full_gpu", "partial_gpu", "cpu_only"):
                rec_idx = i
                break
    if rec_idx < 0 and options:
        rec_idx = 0
    if rec_idx >= 0:
        options[rec_idx]["recommended"] = True

    return {"options": options, "mmprojFiles": mmproj}


async def _fetch_ms_files(repo: str) -> list[dict[str, Any]]:
    files_out: list[dict[str, Any]] = []
    async with httpx.AsyncClient(timeout=10.0, follow_redirects=True) as client:
        r = await client.get(f"{MODELSCOPE_BASE}/api/v1/models/{repo}/repo/files", params={"Revision": "master"})
        r.raise_for_status()
        j = r.json()
        if int(j.get("Code") or 0) != 200:
            raise RuntimeError(str(j.get("Message") or "ms_files_error"))
        top = ((j.get("Data") or {}).get("Files") or [])
        trees: list[str] = []
        for f in top:
            if f.get("Type") == "tree" and f.get("Path"):
                p = str(f["Path"])
                if not p.startswith(".") and p.upper() != "MTP":
                    trees.append(p)
            elif str(f.get("Name") or "").lower().endswith(".gguf"):
                files_out.append({"path": str(f.get("Path") or f.get("Name")), "name": str(f.get("Name")), "size": int(f.get("Size") or 0)})

        # Query first-level quant subdirectories (e.g. unsloth/Qwen4-35B-A3B-GGUF has Q8_0/, UD-Q4_K_XL/)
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
                    for sf in ((sj.get("Data") or {}).get("Files") or []):
                        if str(sf.get("Name") or "").lower().endswith(".gguf"):
                            res.append({"path": str(sf.get("Path") or f"{sub}/{sf.get('Name')}"), "name": str(sf.get("Name")), "size": int(sf.get("Size") or 0)})
                    return res
                except Exception:
                    return []

            sub_lists = await asyncio.gather(*(sub_req(t) for t in trees[:10]), return_exceptions=True)
            for sl in sub_lists:
                if isinstance(sl, list):
                    files_out.extend(sl)
    return files_out


async def _fetch_hf_files(endpoint: str, repo: str) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    async with httpx.AsyncClient(timeout=10.0, follow_redirects=True) as client:
        r = await client.get(f"{endpoint.rstrip('/')}/api/models/{repo}", params={"blobs": "true"})
        r.raise_for_status()
        raw = r.json()
    out: list[dict[str, Any]] = []
    for sib in raw.get("siblings") or []:
        rf = str((sib or {}).get("rfilename") or "")
        if not rf.lower().endswith(".gguf"):
            continue
        sz = int((sib or {}).get("size") or ((sib or {}).get("lfs") or {}).get("size") or 0)
        out.append({"path": rf, "name": rf.rsplit("/", 1)[-1], "size": sz})
    return out, raw


async def _probe_gguf_header(url: str) -> dict[str, Any]:
    """Quick 256KB Range GET to read general.architecture from GGUF header."""
    try:
        async with httpx.AsyncClient(timeout=5.0, follow_redirects=True) as client:
            r = await client.get(url, headers={"Range": "bytes=0-262143"})
            if r.status_code in (200, 206):
                arch = catalog._gguf_arch_from_head(r.content)
                if arch:
                    supported = models.engine_supports_arch(arch)
                    return {"arch": arch, "archStatus": "confirmed" if supported else "unsupported"}
    except Exception:
        pass
    return {"arch": "", "archStatus": "unconfirmed"}


async def get_model_options(model_id: str, ms_repo: str = "", hf_repo: str = "", source: str = "auto") -> dict[str, Any]:
    """Fetch all GGUF quantizations, hardware fit ratings, and architecture compatibility for a model."""
    mid = str(model_id or "").strip()
    if not mid:
        return {"ok": False, "error": "modelId_required"}

    staff = next((s for s in STAFF_PICKS if s["id"].lower() == mid.lower()), None)
    ms_target = (ms_repo or (staff or {}).get("msRepo") or mid).strip()
    hf_target = (hf_repo or (staff or {}).get("hfRepo") or mid).strip()

    hw = gpu.query_system_hardware(models.MODELS_DIR)
    local_map = _local_downloaded_map()
    local_files = {
        str(e.get("ggufFile") or "")
        for e in local_map.get(mid.lower(), [])
        if e.get("ggufFile")
    }

    cache_key = f"{source}|{ms_target}|{hf_target}"
    cached = _OPTIONS_CACHE.get(cache_key)
    raw_files: list[dict[str, Any]] = []
    used_source = ""
    probe_url = ""
    errors: list[str] = []

    if cached and cached[0] > time.time():
        raw_files = cached[1]["rawFiles"]
        used_source = cached[1]["source"]
        arch_info = cached[1]["archInfo"]
    else:
        if source in ("auto", "modelscope"):
            try:
                raw_files = await _fetch_ms_files(ms_target)
                if raw_files:
                    used_source = "modelscope"
            except Exception as e:
                errors.append(f"ModelScope: {str(e)[:120]}")

        if not raw_files and source in ("auto", "hf", "hf-mirror", "huggingface"):
            for ep, tag in ((HF_MIRROR, "hf-mirror"), (HF_OFFICIAL, "huggingface")):
                try:
                    raw_files, _ = await _fetch_hf_files(ep, hf_target)
                    if raw_files:
                        used_source = tag
                        break
                except Exception as e:
                    errors.append(f"{tag}: {str(e)[:120]}")

        grouped_tmp = _group_gguf_files(raw_files, hw, mid, local_files)
        opts_tmp = grouped_tmp["options"]
        rec_file = next((o["primaryFile"] for o in opts_tmp if o.get("recommended")), opts_tmp[0]["primaryFile"] if opts_tmp else "")
        if rec_file:
            if used_source == "modelscope":
                probe_url = f"{MODELSCOPE_BASE}/models/{ms_target}/resolve/master/{quote(rec_file)}"
            elif used_source == "hf-mirror":
                probe_url = f"{HF_MIRROR}/{hf_target}/resolve/main/{quote(rec_file)}"
            elif used_source == "huggingface":
                probe_url = f"{HF_OFFICIAL}/{hf_target}/resolve/main/{quote(rec_file)}"
        arch_info = await _probe_gguf_header(probe_url) if probe_url else {"arch": "", "archStatus": "unconfirmed"}

        if raw_files:
            _OPTIONS_CACHE[cache_key] = (
                time.time() + _OPTIONS_TTL,
                {"rawFiles": raw_files, "source": used_source, "archInfo": arch_info},
            )

    grouped = _group_gguf_files(raw_files, hw, mid, local_files)
    return {
        "ok": True,
        "modelId": mid,
        "msRepo": ms_target,
        "hfRepo": hf_target,
        "source": used_source or "unavailable",
        "options": grouped["options"],
        "mmprojFiles": grouped["mmprojFiles"],
        "arch": arch_info.get("arch") or "",
        "archStatus": arch_info.get("archStatus") or "unconfirmed",
        "hardware": hw,
        "errors": errors,
    }
