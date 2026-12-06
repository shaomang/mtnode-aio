"""GGUF model registry, download, deploy via llama-server."""
from __future__ import annotations

import json
import os
import re
import signal
import subprocess
import sys
import threading
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

from huggingface_hub import hf_hub_download, list_repo_files

from app.console_log import log_line
from app.gpu import estimate_fit, estimate_vram_gb, query_gpu, query_system_hardware

ROOT = Path(__file__).resolve().parent.parent
MODELS_DIR = ROOT / "models"
REGISTRY_PATH = ROOT / ".registry.json"
DEPLOYED_PATH = ROOT / ".deployed.json"
WANT_DEPLOYED_PATH = ROOT / ".want-deployed.json"
MODEL_CONFIGS_PATH = ROOT / ".model-configs.json"
BIN_DIR = ROOT / "bin"
MANIFEST_PATH = ROOT / "manifest.json"
TEMPLATES_DIR = ROOT / "templates"
LLAMA_PORT_BASE = 8100

# HF model id -> GGUF source (Unsloth preferred; see avenchat Gemma 4 + llama.cpp guide)
GGUF_SOURCES: dict[str, dict[str, Any]] = {
    "google/gemma-4-E4B-it": {
        "repo": "unsloth/gemma-4-E4B-it-GGUF",
        "file": "gemma-4-E4B-it-Q8_0.gguf",
        "chat_template_repo": "google/gemma-4-E4B-it",
        "quant": "Q8_0",
        "fallbacks": [
            {
                "repo": "unsloth/gemma-4-E4B-it-GGUF",
                "file": "gemma-4-E4B-it-Q4_K_M.gguf",
                "quant": "Q4_K_M",
            },
            {
                "repo": "daniloreddy/gemma-4-E4B-it_GGUF",
                "file": "gemma-4-E4B-it_Q4_K_M.gguf",
                "quant": "Q4_K_M",
            },
            {
                "repo": "mradermacher/gemma-4-E4B-it-GGUF",
                "file": "gemma-4-E4B-it.Q4_K_M.gguf",
                "quant": "Q4_K_M",
            },
        ],
    },
    "google/gemma-4-E2B-it": {
        "repo": "unsloth/gemma-4-E2B-it-GGUF",
        "file": "gemma-4-E2B-it-Q8_0.gguf",
        "chat_template_repo": "google/gemma-4-E2B-it",
        "quant": "Q8_0",
        "fallbacks": [
            {
                "repo": "unsloth/gemma-4-E2B-it-GGUF",
                "file": "gemma-4-E2B-it-Q4_K_M.gguf",
                "quant": "Q4_K_M",
            },
            {
                "repo": "daniloreddy/gemma-4-E2B-it_GGUF",
                "file": "gemma-4-E2B-it_Q4_K_M.gguf",
                "quant": "Q4_K_M",
            },
        ],
    },
}

_log_fn: Callable[[str], None] | None = None
_json_lock = threading.Lock()
_deploy_lock = threading.Lock()
_restore_lock = threading.Lock()

# In-flight model download progress (model_id -> snapshot), served to the UI via /api/downloads.
_downloads: dict[str, dict[str, Any]] = {}
_downloads_lock = threading.Lock()


def _set_download(
    model_id: str,
    phase: str,
    message: str,
    pct: float | None = None,
    received: int = 0,
    total: int = 0,
) -> None:
    with _downloads_lock:
        _downloads[model_id] = {
            "modelId": model_id,
            "phase": phase,
            "message": message,
            "pct": None if pct is None else round(float(pct), 1),
            "received": int(received or 0),
            "total": int(total or 0),
            "updatedAt": time.time(),
        }


def _clear_download(model_id: str) -> None:
    with _downloads_lock:
        _downloads.pop(model_id, None)


def list_downloads() -> list[dict[str, Any]]:
    try:
        from app.downloader import manager

        tasks = manager.list_tasks()
        if tasks:
            return tasks
    except Exception:
        pass
    with _downloads_lock:
        return [dict(v) for v in _downloads.values()]


def _fmt_bytes(n: int) -> str:
    try:
        n = int(n or 0)
        if n <= 0:
            return "0 B"
        if n >= 1024**3:
            return f"{n / 1024**3:.2f} GB"
        if n >= 1024**2:
            return f"{n / 1024**2:.1f} MB"
        return f"{n} B"
    except Exception:
        return ""


def _repo_file_size_via_api(repo: str, fname: str) -> int:
    """兜底：用仓库文件列表元数据取该文件字节数（拿不到 = 0）。

    与 catalog.py 的 `_file_bytes` 同一份口径（siblings 的 size / lfs.size），
    只多一条 huggingface_hub 的 API 调用；镜像 endpoint 跟随 HF_ENDPOINT。
    """
    try:
        from huggingface_hub import HfApi

        info = HfApi().model_info(repo_id=repo, files_metadata=True)
        for sib in getattr(info, "siblings", None) or []:
            if str(getattr(sib, "rfilename", "") or "") != fname:
                continue
            for v in (getattr(sib, "size", None), getattr(getattr(sib, "lfs", None), "size", None)):
                try:
                    n = int(v or 0)
                except Exception:
                    n = 0
                if n > 0:
                    return n
    except Exception:
        pass
    return 0


def _remote_file_size(repo: str, fname: str) -> int:
    """Total size in bytes of a remote HF file (0 when unknown).

    先走文件元数据接口（快、准）。它失败时**再兜一次**仓库文件列表元数据：
    拿不到总量的后果不是少一行提示，而是界面整段下载都算不出百分比（pct 恒为 null），
    用户看到的就只有「下载中…」——真机复现过（27B 那次 14.9GB 全程无百分比）。
    两条路都失败才返回 0（界面按「未知大小 + 已下载字节数」展示，见 _progress_text）。
    """
    try:
        from huggingface_hub import get_hf_file_metadata, hf_hub_url

        meta = get_hf_file_metadata(hf_hub_url(repo_id=repo, filename=fname))
        n = int(getattr(meta, "size", 0) or 0)
        if n > 0:
            return n
    except Exception:
        pass
    return _repo_file_size_via_api(repo, fname)


# Quantization preference when a GGUF repo offers several files (lower = better).
_QUANT_PREFERENCE = [
    "q4_k_m",
    "q5_k_m",
    "q8_0",
    "q6_k",
    "q4_0",
    "q3_k_m",
    "q2_k",
    "f16",
    "bf16",
]


def _quant_of(fname: str) -> str:
    """Extract the quant label from a GGUF filename, e.g. 'Qwen-27B-Q4_K_M.gguf' -> 'Q4_K_M'."""
    m = re.search(r"(?:[-_.])(q\d(?:_[a-z0-9]+)*|f16|bf16|fp16)(?:\.|$)", fname, re.IGNORECASE)
    if m:
        return m.group(1).upper()
    return ""


def _quant_rank(fname: str) -> int:
    lower = (fname or "").lower()
    for i, q in enumerate(_QUANT_PREFERENCE):
        if q in lower:
            return i
    return len(_QUANT_PREFERENCE)


def _pick_gguf_file(repo: str) -> dict[str, str]:
    """Pick the best single-file GGUF of a HF repo via list_repo_files.

    Split shards (*-00001-of-00002.gguf) are rejected because downloading a
    single shard yields an unusable model; a repo with only shards is skipped.
    """
    try:
        files = list_repo_files(repo_id=repo)
    except Exception as e:
        log(f"list_repo_files failed {repo}: {str(e)[:160]}")
        return {}
    candidates: list[str] = []
    for f in files or []:
        name = str(f)
        low = name.lower()
        if not low.endswith(".gguf"):
            continue
        if "-of-" in low or "split" in low:
            continue
        candidates.append(name)
    if not candidates:
        return {}
    candidates.sort(key=_quant_rank)
    best = candidates[0]
    return {"repo": repo, "file": best, "quant": _quant_of(best)}


def _find_partial_size(dest_dir: Path, fname: str) -> int:
    """Largest on-disk byte count of the target file (or its .incomplete temp)."""
    if not fname:
        return 0
    best = 0
    try:
        for p in dest_dir.rglob("*"):
            if not p.is_file():
                continue
            if p.name == fname or p.name.endswith(".incomplete"):
                try:
                    best = max(best, p.stat().st_size)
                except OSError:
                    pass
    except Exception:
        pass
    return best


def _progress_text(received: int, total: int) -> str:
    """进度行文案（total=0 时也要说得出「在动」）。"""
    if total > 0:
        return f"下载中 {_fmt_bytes(received)} / {_fmt_bytes(total)}"
    if received > 0:
        return f"下载中（未知大小）已下载 {_fmt_bytes(received)}"
    return "下载中（未知大小）…"


def _publish_download_progress(model_id: str, dest_dir: Path, state: dict[str, Any]) -> None:
    """把当前进度快照写进 _downloads（watcher 与换候选时共用同一份算法）。"""
    fname = str(state.get("fname") or "")
    total = int(state.get("total") or 0)
    received = _find_partial_size(dest_dir, fname)
    pct = (received / total * 100.0) if total > 0 else None
    _set_download(model_id, "download", _progress_text(received, total), pct, received, total)


def _spawn_download_watcher(model_id: str, dest_dir: Path, state: dict[str, Any]) -> threading.Event:
    """Poll the partial file size every second and publish progress to _downloads."""
    stop = threading.Event()

    def watch() -> None:
        # 首帧先发一次：以前要先等满 1 秒，小文件（几十 MB）下完都看不到一行进度。
        while True:
            _publish_download_progress(model_id, dest_dir, state)
            if stop.wait(1.0):
                return

    t = threading.Thread(target=watch, daemon=True, name="dl-watch")
    t.start()
    return stop


def set_logger(fn: Callable[[str], None]) -> None:
    global _log_fn
    _log_fn = fn


def log(msg: str) -> None:
    line = f"[models] {msg}"
    if _log_fn:
        _log_fn(line)
        return
    # 没注入 logger（例如裸跑某个模块做排查）：退回日志文件真源，别写 stdout ——
    # 宿主是用 pythonw + stdio:"ignore" 起的，stdout 是个黑洞（写进去就丢了）。
    log_line(line)


def _read_json(path: Path, default: Any) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return default


def _write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(data, indent=2, ensure_ascii=False)
    tmp = path.with_name(f"{path.name}.{os.getpid()}.{int(time.time() * 1000)}.tmp")
    tmp.write_text(payload, encoding="utf-8")
    os.replace(str(tmp), str(path))


def load_registry() -> list[dict[str, Any]]:
    data = _read_json(REGISTRY_PATH, {"models": []})
    return list(data.get("models") or [])


def save_registry(models: list[dict[str, Any]]) -> None:
    with _json_lock:
        _write_json(REGISTRY_PATH, {"models": models, "updatedAt": time.time()})


def load_deployed() -> dict[str, Any]:
    with _json_lock:
        return _read_json(DEPLOYED_PATH, {"instances": []})


def save_deployed(data: dict[str, Any]) -> None:
    with _json_lock:
        _write_json(DEPLOYED_PATH, data)


def load_want_deployed() -> list[str]:
    with _json_lock:
        data = _read_json(WANT_DEPLOYED_PATH, {"modelIds": []})
    out: list[str] = []
    seen: set[str] = set()
    for x in data.get("modelIds") or []:
        s = str(x or "").strip()
        if s and s not in seen:
            out.append(s)
            seen.add(s)
    return out


def save_want_deployed(ids: list[str]) -> None:
    unique: list[str] = []
    seen: set[str] = set()
    for x in ids:
        s = str(x or "").strip()
        if s and s not in seen:
            unique.append(s)
            seen.add(s)
    with _json_lock:
        _write_json(WANT_DEPLOYED_PATH, {"modelIds": unique})


def remember_want_deployed(model_id: str) -> None:
    mid = str(model_id or "").strip()
    if not mid:
        return
    ids = load_want_deployed()
    if mid not in ids:
        ids.append(mid)
        save_want_deployed(ids)


def forget_want_deployed(model_id: str) -> None:
    mid = str(model_id or "").strip()
    save_want_deployed([x for x in load_want_deployed() if x != mid])


def snapshot_want_deployed() -> list[str]:
    ids = load_want_deployed()
    for inst in load_deployed().get("instances", []):
        if inst.get("status") not in ("running", "starting"):
            continue
        mid = str(inst.get("modelId") or "").strip()
        if mid and mid not in ids:
            ids.append(mid)
    save_want_deployed(ids)
    return ids


def model_dir(model_id: str) -> Path:
    safe = model_id.replace("/", "__")
    return MODELS_DIR / safe


def _bundled_gemma4_template() -> Path:
    return TEMPLATES_DIR / "gemma-4-it.jinja"


def _is_gemma4_model(model_id: str) -> bool:
    mid = str(model_id or "").lower()
    return "gemma" in mid and ("gemma-4" in mid or "gemma4" in mid)


def _ensure_chat_template(model_id: str, entry: dict[str, Any] | None = None) -> Path | None:
    """Ensure Gemma 4 has the official Jinja chat template on disk."""
    if not _is_gemma4_model(model_id):
        return None
    mdir = model_dir(model_id)
    mdir.mkdir(parents=True, exist_ok=True)
    target = mdir / "chat_template.jinja"
    if target.is_file() and target.stat().st_size > 500:
        return target
    src = GGUF_SOURCES.get(model_id) or entry or {}
    repo = str(src.get("chat_template_repo") or model_id).strip()
    os.environ.setdefault("HF_ENDPOINT", "https://hf-mirror.com")
    os.environ["HF_HUB_DISABLE_XET"] = "1"
    try:
        hf_hub_download(
            repo_id=repo,
            filename="chat_template.jinja",
            local_dir=str(mdir),
        )
        if target.is_file():
            log(f"chat template ready {model_id} <- {repo}")
            return target
    except Exception as e:
        log(f"chat template download failed {model_id}: {str(e)[:160]}")
    bundled = _bundled_gemma4_template()
    if bundled.is_file():
        import shutil

        shutil.copy2(bundled, target)
        log(f"chat template copied from bundle -> {target}")
        return target
    return None


def _chat_template_args(model_id: str, entry: dict[str, Any]) -> list[str]:
    tpl_path = _ensure_chat_template(model_id, entry)
    if tpl_path and tpl_path.is_file():
        return ["--jinja", "--chat-template-file", str(tpl_path)]
    chat_tpl = str(entry.get("chatTemplate") or "").strip()
    if chat_tpl:
        return ["--chat-template", chat_tpl]
    return []


def _inference_server_args(model_id: str) -> list[str]:
    """Gemma 4 defaults per Google / avenchat llama.cpp guide."""
    if not _is_gemma4_model(model_id):
        return []
    return [
        "--temp",
        "1.0",
        "--top-p",
        "0.95",
        "--top-k",
        "64",
        "--reasoning",
        "off",
    ]


def served_name_of(model_id: str) -> str:
    s = str(model_id or "").strip()
    if not s:
        return ""
    last = [x for x in s.split("/") if x][-1]
    return last.replace(".", "-").replace(":", "-")


def default_model_config(model_id: str = "") -> dict[str, Any]:
    is_g4 = _is_gemma4_model(model_id)
    return {
        "ctxSize": 32768,
        "gpuLayers": 999,
        "flashAttn": "on",
        "kvCacheType": "",
        "reasoning": "off" if is_g4 else "auto",
        "idleUnloadMinutes": 0,
        "extraArgs": "",
    }


def load_all_model_configs() -> dict[str, dict[str, Any]]:
    with _json_lock:
        data = _read_json(MODEL_CONFIGS_PATH, {})
    return data if isinstance(data, dict) else {}


def get_model_config(model_id: str) -> dict[str, Any]:
    base = default_model_config(model_id)
    saved = load_all_model_configs().get(model_id)
    if isinstance(saved, dict):
        base.update({k: v for k, v in saved.items() if v is not None})
    # Strict GPU-only policy: never allow 0 or partial GPU layer offload.
    base["gpuLayers"] = 999
    return base


def save_model_config(model_id: str, patch: dict[str, Any]) -> dict[str, Any]:
    with _json_lock:
        all_cfg = _read_json(MODEL_CONFIGS_PATH, {})
        if not isinstance(all_cfg, dict):
            all_cfg = {}
        cur = default_model_config(model_id)
        if isinstance(all_cfg.get(model_id), dict):
            cur.update(all_cfg[model_id])
        for k in ("ctxSize", "gpuLayers", "flashAttn", "kvCacheType", "reasoning", "idleUnloadMinutes", "extraArgs"):
            if k in (patch or {}):
                cur[k] = patch[k]
        # Coerce GPU offload to full GPU ("all") so CPU fallback can never persist.
        cur["gpuLayers"] = 999
        all_cfg[model_id] = cur
        _write_json(MODEL_CONFIGS_PATH, all_cfg)
    return cur


def touch_instance_used(model_id: str) -> None:
    with _json_lock:
        d = _read_json(DEPLOYED_PATH, {"instances": []})
        changed = False
        now = time.time()
        for inst in d.get("instances", []):
            if inst.get("modelId") == model_id:
                inst["lastUsedAt"] = now
                changed = True
        if changed:
            _write_json(DEPLOYED_PATH, d)


def gguf_path_for(entry: dict[str, Any]) -> Path:
    ext = str(entry.get("externalPath") or "").strip()
    if ext:
        ep = Path(ext)
        if ep.is_file():
            return ep
    fname = entry.get("ggufFile") or entry.get("fileName") or ""
    return model_dir(entry["id"]) / fname


# ── 引擎支持的架构（部署前的最后一道闸）──────────────────────────────────
# 用户报障：列表把 llama-server 根本不认识的架构也摆出来，装完几个 GB 才在部署时炸
# （llama-<port>.log：`error loading model: unknown model architecture: 'deepseek4_mtp_support'`）。
# 列表侧的白名单在 llama-pack/app/catalog.py（搜索时读 GGUF 文件头）；这里管本地这一侧：
# 手工丢进 models/ 的 GGUF、注册表里历史留下的条目，都要在**拉起 llama-server 之前**判一次。
#
# 判据不手抄白名单：llama.cpp 认架构靠它自己 arch 表里的字符串（llm_arch_from_string），
# 所以直接看**本机这份引擎**的二进制里有没有这个架构名 —— 引擎升版多了/少了架构自动跟着变，
# 不会出现「名单写着支持、引擎其实不支持」的漂移（实测本机 build b10566：gemma4 / qwen35 在册，
# deepseek4_mtp_support / t5 / gpt-oss 不在册）。二进制读不到时不硬判、直接放行（见 check_local_arch）：
# 手抄一份「支持清单」在引擎升版后只会变成新的谎。
_ENGINE_ARCH_BINS = ("llama.dll", "llama-server-impl.dll", "llama-common.dll")
_ENGINE_ARCH_RE = re.compile(rb"(?<![A-Za-z0-9_])[a-z][a-z0-9_]{2,23}(?![A-Za-z0-9_])")
_engine_arch_cache: set[str] | None = None


def _engine_bin_dirs() -> list[Path]:
    """本机引擎二进制可能在的目录（按可信度排）。

    ① 插件起后端时下发的安装目录（llama/main-llama.js 的 silentEnv 传 MTNODE_LLAMA_INSTALL）；
    ② 脚手架自带的 bin/（standalone 跑法，如手工 python -m app）；
    ③ 本文件同级的 ../bin（万一被单独拷出去跑）。
    少了 ① 会踩到「源码目录里根本没有 bin/」→ 扫不出任何架构 → 真能跑的模型被误判。
    """
    out: list[Path] = []
    for d in (os.environ.get("MTNODE_LLAMA_INSTALL"), str(ROOT)):
        root = str(d or "").strip()
        if root:
            out.append(Path(root) / "bin")
    out.append(BIN_DIR)
    uniq: list[Path] = []
    for p in out:
        if p not in uniq:
            uniq.append(p)
    return uniq


def _engine_arch_scan() -> set[str] | None:
    """从本机引擎二进制里扫出它认识的架构名（一个二进制都没读到 = None）。"""
    global _engine_arch_cache
    if _engine_arch_cache is not None:
        return _engine_arch_cache or None
    found: set[str] = set()
    for d in _engine_bin_dirs():
        for name in _ENGINE_ARCH_BINS:
            p = d / name
            if not p.is_file():
                continue
            try:
                data = p.read_bytes()
            except Exception:
                continue
            for m in _ENGINE_ARCH_RE.finditer(data):
                found.add(m.group().decode("ascii"))
    _engine_arch_cache = found
    return found or None


def engine_supports_arch(arch: str) -> bool:
    """本机引擎认不认这个 general.architecture。

    引擎二进制读得到 → 以它为准（这就是 llama.cpp 自己的判据）；
    读不到（bin/ 还没下好 / 架构名在二进制里被压缩掉了）→ 返回 True：
    交回给引擎自己报错，别拿一份手抄清单当真理去挡用户。
    """
    a = str(arch or "").strip().lower()
    if not a or a.startswith("unknown"):
        return False  # 本机 no_arch 的模型一律拒（与 llama.cpp 一致）
    scanned = _engine_arch_scan()
    if scanned is None:
        return True
    return a in scanned


def local_gguf_arch(path: Path) -> str:
    """本机 GGUF 文件头的 general.architecture（没有 / 读不动 = 空串）。

    与 catalog.py 的远程探测同一份格式口径（那边读 Range 回来的头，这边读文件前 4MB），
    解析失败时再退一步：扫文件里的 `general.architecture` 键名，取紧随其后的
    「u32 值类型(8=字符串) + u64 长度 + 字符串」——比整段二进制里瞎找更靠得住。
    """
    import struct

    try:
        if not path.is_file():
            return ""
        with open(path, "rb") as fp:
            buf = fp.read(4 * 1024 * 1024)
    except Exception:
        return ""
    if len(buf) < 24 or buf[:4] != b"GGUF":
        return ""
    try:
        version = struct.unpack_from("<I", buf, 4)[0]
        if not 1 <= version <= 3:
            return ""
        n_kv = struct.unpack_from("<Q", buf, 16)[0]
        if n_kv <= 0 or n_kv > 1_000_000:
            raise ValueError("bad kv count")
        mv = memoryview(buf)
        off = 24
        fixed = {0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8}

        def skip_value(typ: int, pos: int) -> int:
            if typ == 8:
                n = struct.unpack_from("<Q", mv, pos)[0]
                return pos + 8 + n
            if typ == 9:
                et = struct.unpack_from("<I", mv, pos)[0]
                cnt = struct.unpack_from("<Q", mv, pos + 4)[0]
                pos += 12
                if cnt > 1_000_000:
                    raise ValueError("array too big")
                for _ in range(cnt):
                    pos = skip_value(et, pos)
                return pos
            return pos + fixed[typ]

        for _ in range(n_kv):
            klen = struct.unpack_from("<Q", mv, off)[0]
            off += 8
            if klen > 4096:
                raise ValueError("key too long")
            key = bytes(mv[off:off + klen]).decode("utf-8", "replace")
            off += klen
            typ = struct.unpack_from("<I", mv, off)[0]
            off += 4
            if key == "general.architecture":
                if typ != 8:
                    return ""
                vlen = struct.unpack_from("<Q", mv, off)[0]
                if vlen > 512:
                    return ""
                return bytes(mv[off + 8:off + 8 + vlen]).decode("utf-8", "replace").strip().lower()
            off = skip_value(typ, off)
        return ""
    except Exception:
        pass
    # 结构化解析没走通（头部字段异常 / 键位错乱）：退回键名附近的定向扫描。
    # 只在键名之后 1KB 内按「u32 类型 + u64 长度 + 字节」读，比全文件瞎找安全。
    i = 0
    while True:
        i = buf.find(b"general.architecture", i)
        if i < 0:
            return ""
        p = i + len(b"general.architecture")
        for _ in range(4):  # 键名后可能有长度前缀 / 分隔字节，允许几次对齐尝试
            if p + 12 <= len(buf):
                typ = struct.unpack_from("<I", buf, p)[0]
                if typ == 8:
                    n = struct.unpack_from("<Q", buf, p + 4)[0]
                    if 0 < n <= 512 and p + 12 + n <= len(buf):
                        val = buf[p + 12:p + 12 + n].decode("utf-8", "replace").strip().lower()
                        if val and all(c.isalnum() or c in "-_." for c in val):
                            return val
            p += 1
        i = p


def check_local_arch(gpath: Path) -> tuple[bool, str, str]:
    """部署前判本地 GGUF 能不能被当前引擎加载 → (ok, arch, errorCode)。

    探不到架构（文件头异常）时放行：让 llama-server 自己去报错，本函数只挡
    「架构名明确探到、且引擎明确不支持」这种已经被证实必炸的情况。
    """
    arch = local_gguf_arch(gpath)
    if not arch:
        return True, "", ""
    if engine_supports_arch(arch):
        return True, arch, ""
    return False, arch, "architecture_not_supported"


def llama_server_bin() -> Path:
    for d in _engine_bin_dirs():
        for name in ("llama-server.exe", "llama-server"):
            p = d / name
            if p.is_file():
                return p
    raise FileNotFoundError("llama-server not found; run install first")


_CUDA_DLL_CACHE: tuple[float, list[str]] | None = None
_GPU_DEVICES_CACHE: tuple[float, list[dict[str, Any]]] | None = None
_DEVICE_RE = re.compile(
    r"^\s*((?:CUDA|Vulkan|ROCm|Metal|SYCL)\d+)\s*:\s*([^(\r\n]+?)(?:\s*\(\s*(\d+)\s*MiB(?:\s*,\s*(\d+)\s*MiB\s*free)?\s*\))?\s*$",
    re.IGNORECASE,
)


def _dir_has_cuda_runtime(d: Path) -> bool:
    if not d.is_dir():
        return False
    has_rt = any(d.glob("cudart64_*.dll"))
    has_blas = any(d.glob("cublas64_*.dll"))
    return has_rt and has_blas


def _find_cuda_runtime_dirs() -> list[str]:
    """Locate CUDA runtime DLL dirs (cudart64 + cublas64) if bin/ lacks companion DLLs."""
    global _CUDA_DLL_CACHE
    now = time.time()
    if _CUDA_DLL_CACHE and (now - _CUDA_DLL_CACHE[0]) < 120.0:
        return list(_CUDA_DLL_CACHE[1])

    out: list[str] = []
    for d in _engine_bin_dirs():
        if d.is_dir():
            out.append(str(d))
    if sys.platform == "win32" and not _dir_has_cuda_runtime(BIN_DIR):
        candidates: list[Path] = []
        cuda_path = str(os.environ.get("CUDA_PATH") or "").strip()
        if cuda_path:
            candidates.append(Path(cuda_path) / "bin")
        toolkit = Path(r"C:\Program Files\NVIDIA GPU Computing Toolkit\CUDA")
        if toolkit.is_dir():
            for sub in sorted(toolkit.iterdir(), reverse=True):
                if sub.is_dir():
                    candidates.append(sub / "bin")
        plugins_parent = ROOT.parent
        if plugins_parent.is_dir():
            for plugin_dir in plugins_parent.iterdir():
                if not plugin_dir.is_dir() or plugin_dir == ROOT:
                    continue
                sp = plugin_dir / ".venv" / "Lib" / "site-packages"
                candidates.append(sp / "torch" / "lib")
                candidates.append(sp / "nvidia" / "cuda_runtime" / "bin")
                candidates.append(sp / "nvidia" / "cublas" / "bin")
        seen = {s.lower() for s in out}
        for c in candidates:
            if _dir_has_cuda_runtime(c):
                s = str(c)
                if s.lower() not in seen:
                    seen.add(s.lower())
                    out.append(s)

    _CUDA_DLL_CACHE = (now, list(out))
    return out


def _cuda_runtime_env() -> dict[str, str]:
    env = dict(os.environ)
    extra = _find_cuda_runtime_dirs()
    if extra:
        cur = env.get("PATH") or env.get("Path") or ""
        env["PATH"] = os.pathsep.join(extra + ([cur] if cur else []))
    return env


def probe_engine_gpu_devices(force: bool = False) -> list[dict[str, Any]]:
    """Query actual GPU devices visible to llama-server (--list-devices)."""
    global _GPU_DEVICES_CACHE
    now = time.time()
    if not force and _GPU_DEVICES_CACHE and (now - _GPU_DEVICES_CACHE[0]) < 60.0:
        return list(_GPU_DEVICES_CACHE[1])

    devices: list[dict[str, Any]] = []
    try:
        server = llama_server_bin()
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if sys.platform == "win32" else 0
        out = subprocess.check_output(
            [str(server), "--list-devices"],
            env=_cuda_runtime_env(),
            stderr=subprocess.STDOUT,
            text=True,
            timeout=12,
            creationflags=flags,
        )
        for line in (out or "").splitlines():
            m = _DEVICE_RE.match(line)
            if not m:
                continue
            devices.append(
                {
                    "id": m.group(1),
                    "name": m.group(2).strip(),
                    "totalMb": int(m.group(3)) if m.group(3) else 0,
                    "freeMb": int(m.group(4)) if m.group(4) else 0,
                }
            )
    except Exception:
        devices = []

    _GPU_DEVICES_CACHE = (now, list(devices))
    return devices


def _fmt_ts_date(ts: Any) -> str:
    try:
        val = float(ts or 0)
        if val <= 0:
            return ""
        if val > 1e12:
            val /= 1000.0
        return datetime.fromtimestamp(val, tz=timezone.utc).strftime("%Y-%m-%d")
    except Exception:
        return ""


def _find_mmproj_path(gpath: Path) -> Path | None:
    try:
        if not gpath.parent.is_dir():
            return None
        cands = [p for p in gpath.parent.glob("*mmproj*.gguf") if p.is_file()]
        if not cands:
            cands = [p for p in gpath.parent.glob("*MMPROJ*.gguf") if p.is_file()]
        if not cands:
            return None
        return max(cands, key=lambda p: p.stat().st_size)
    except Exception:
        return None


def local_model_info(entry: dict[str, Any]) -> dict[str, Any]:
    mid = entry["id"]
    gpath = gguf_path_for(entry)
    size = gpath.stat().st_size if gpath.is_file() else int(entry.get("sizeBytes") or 0)
    if entry.get("files") and len(entry["files"]) > 1:
        mdir = model_dir(mid)
        total_shards = 0
        for fn in entry["files"]:
            fp = mdir / str(fn)
            if fp.is_file():
                total_shards += fp.stat().st_size
        if total_shards > size:
            size = total_shards
    deployed = next(
        (i for i in load_deployed().get("instances", []) if i.get("modelId") == mid),
        None,
    )
    quant = entry.get("quant") or entry.get("ggufQuant") or ""
    vram = entry.get("vramGb") or estimate_vram_gb(mid, size, quant)
    # 架构状态（「已安装」列表要能一眼看出这条为什么起不来）：
    #   confirmed = 探到且引擎支持；unsupported = 探到但引擎不支持（部署会被挡下）；
    #   unconfirmed = 没读到架构（文件头异常 / 文件还没落全）。
    arch = local_gguf_arch(gpath) if gpath.is_file() else ""
    if arch:
        arch_status = "confirmed" if engine_supports_arch(arch) else "unsupported"
    else:
        arch_status = "unconfirmed"
    cfg = get_model_config(mid)
    fit = (
        estimate_fit(size, ctx_tokens=int(cfg.get("ctxSize") or 32768))
        if size
        else {"state": "unknown", "label": "大小未知", "estMemGb": 0.0}
    )
    mmproj = _find_mmproj_path(gpath)
    return {
        **entry,
        "path": str(gpath),
        "sizeBytes": size,
        "sizeGb": round(size / (1024**3), 2) if size else 0,
        "vramGb": vram,
        "fit": fit,
        "config": cfg,
        "deployed": bool(deployed),
        "port": deployed.get("port") if deployed else None,
        "status": deployed.get("status") if deployed else "idle",
        "servedName": (deployed.get("servedName") if deployed else None) or served_name_of(mid),
        "error": deployed.get("error") if deployed else None,
        "arch": arch,
        "archStatus": arch_status,
        "downloadedDate": _fmt_ts_date(entry.get("downloadedAt")),
        "hasMmproj": bool(mmproj),
    }


def list_local_models() -> list[dict[str, Any]]:
    return [local_model_info(e) for e in load_registry()]


def _upsert_registry(model_id: str, **fields: Any) -> dict[str, Any]:
    models = load_registry()
    idx = next((i for i, m in enumerate(models) if m["id"] == model_id), -1)
    base = {"id": model_id, "downloadedAt": time.time(), "kind": "llm"}
    if idx >= 0:
        base.update(models[idx])
    base.update(fields)
    if idx >= 0:
        models[idx] = base
    else:
        models.append(base)
    save_registry(models)
    return base


def download_model(
    model_id: str,
    kind: str = "llm",
    pipeline_tag: str = "",
    gguf_repo: str = "",
    gguf_file: str = "",
    quant: str = "",
) -> dict[str, Any]:
    """Legacy synchronous download entrypoint: delegates to the China-first DownloadManager."""
    from app.downloader import manager

    src = GGUF_SOURCES.get(model_id)
    repo = gguf_repo or (src.get("repo") if src else "") or model_id
    fname = gguf_file or (src.get("file") if src else "") or ""
    q = quant or (src.get("quant") if src else "") or ""
    res = manager.start(
        model_id=model_id,
        ms_repo=repo,
        hf_repo=repo,
        gguf_file=fname,
        quant=q,
        kind=kind,
        pipeline_tag=pipeline_tag,
        wait=True,
    )
    if not res.get("ok"):
        return res
    task = manager.get_task(res["task"]["id"]) or res["task"]
    if task.get("status") == "completed" and task.get("entry"):
        return task["entry"]
    return {"ok": False, "error": task.get("error") or task.get("status") or "download_failed", "modelId": model_id}


def import_local_gguf(model_id: str, gguf_file: Path, copy_file: bool = True) -> dict[str, Any]:
    gpath = Path(gguf_file)
    if not gpath.is_file():
        return {"ok": False, "error": "file_not_found"}
    quant = _quant_of(gpath.name) or "local"
    if copy_file:
        dest_dir = model_dir(model_id)
        dest_dir.mkdir(parents=True, exist_ok=True)
        target = dest_dir / gpath.name
        if gpath.resolve() != target.resolve():
            import shutil

            shutil.copy2(gpath, target)
        ext_path = ""
    else:
        ext_path = str(gpath.resolve())
    entry = _upsert_registry(
        model_id,
        ggufFile=gpath.name,
        externalPath=ext_path,
        sizeBytes=gpath.stat().st_size,
        sizeGb=round(gpath.stat().st_size / (1024**3), 2),
        chatTemplate="gemma" if "gemma" in model_id.lower() else "chatml",
        quant=quant,
        source="local-import",
        status="downloaded",
    )
    return local_model_info(entry)


def scan_existing_models() -> None:
    """Register GGUF files already on disk (e.g. migrated install dir)."""
    if not MODELS_DIR.is_dir():
        return
    for sub in MODELS_DIR.iterdir():
        if not sub.is_dir():
            continue
        ggufs = list(sub.glob("*.gguf"))
        if not ggufs:
            continue
        mid = sub.name.replace("__", "/")
        if any(m["id"] == mid for m in load_registry()):
            _ensure_chat_template(mid)
            continue
        g = max(ggufs, key=lambda p: p.stat().st_size)
        # 手工 / 迁移进来的 GGUF 也先看一眼架构：不支持的照旧登记（用户能看见、能删），
        # 但日志里留一句，排查「点部署就被拒」时不用猜。
        arch = local_gguf_arch(g)
        if arch and not engine_supports_arch(arch):
            log(f"unsupported architecture {arch} in {sub.name} ({g.name}); deploy will be refused")
        import_local_gguf(mid, g)
        _ensure_chat_template(mid)
        log(f"imported existing {mid} <- {g.name}")


def _allocated_vram_gb() -> float:
    total = 0.0
    for inst in load_deployed().get("instances", []):
        if inst.get("status") == "running":
            total += float(inst.get("vramGb") or 0)
    return total


def _next_port() -> int:
    used = {int(i.get("port") or 0) for i in load_deployed().get("instances", [])}
    port = LLAMA_PORT_BASE
    while port in used:
        port += 1
    return port


def _no_window() -> int:
    """Windows: 子进程别再新开控制台窗口（管理服务自己无控制台，子进程没得继承就会被新建一个窗口）。"""
    return getattr(subprocess, "CREATE_NO_WINDOW", 0) if sys.platform == "win32" else 0


def _is_alive(pid: int | None) -> bool:
    if not pid or pid <= 0:
        return False
    if sys.platform == "win32":
        try:
            out = subprocess.check_output(
                ["tasklist", "/FI", f"PID eq {pid}", "/NH"],
                stderr=subprocess.DEVNULL,
                text=True,
                errors="ignore",
                creationflags=_no_window(),
            )
            return str(pid) in out and "No tasks" not in out
        except Exception:
            return False
    try:
        os.kill(pid, 0)
        return True
    except OSError:
        return False


def _http_ready(port: int, timeout: float = 2.0) -> bool:
    if not port:
        return False
    try:
        req = urllib.request.Request(f"http://127.0.0.1:{int(port)}/health")
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return 200 <= int(resp.status) < 300
    except Exception:
        try:
            req = urllib.request.Request(f"http://127.0.0.1:{int(port)}/v1/models")
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return 200 <= int(resp.status) < 300
        except Exception:
            return False


def _instance_healthy(inst: dict[str, Any]) -> bool:
    port = int(inst.get("port") or 0)
    pid = int(inst.get("pid") or 0)
    if port and _http_ready(port):
        return True
    if pid and _is_alive(pid):
        return True
    return False


def _warmup_engine(port: int, served_name: str, timeout: float = 600.0) -> bool:
    """Run a tiny completion so weights are loaded before marking running."""
    payload = json.dumps(
        {
            "model": served_name,
            "messages": [{"role": "user", "content": "1+1"}],
            "max_tokens": 16,
            "temperature": 0,
        }
    ).encode("utf-8")
    deadline = time.time() + timeout
    while time.time() < deadline:
        if not _http_ready(port, timeout=3.0):
            time.sleep(2)
            continue
        try:
            req = urllib.request.Request(
                f"http://127.0.0.1:{int(port)}/v1/chat/completions",
                data=payload,
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=120) as resp:
                if 200 <= int(resp.status) < 300:
                    return True
        except Exception:
            time.sleep(3)
    return False


def _kill_pid(pid: int) -> None:
    if not pid:
        return
    if sys.platform == "win32":
        subprocess.run(
            ["taskkill", "/PID", str(pid), "/T", "/F"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            creationflags=_no_window(),
        )
    else:
        try:
            os.kill(pid, signal.SIGTERM)
        except OSError:
            pass


def can_deploy(
    vram_gb: float,
    gpu_layers: int | str = 999,
    size_bytes: int = 0,
    ctx_tokens: int = 32768,
) -> tuple[bool, str, dict[str, Any] | None]:
    gpu_devices = probe_engine_gpu_devices(force=False)
    if not gpu_devices:
        gpu_devices = probe_engine_gpu_devices(force=True)
    gpu_info = query_gpu()
    if not gpu_devices:
        return (
            False,
            "gpu_backend_unavailable: 未检测到可用的 GPU 推理设备（llama-server --list-devices 为空，可能缺少 CUDA 运行时 DLL 或显卡驱动不兼容）。请在插件卡片点击「重装」修复 CUDA 运行时。",
            gpu_info,
        )
    if not gpu_info and gpu_devices[0].get("totalMb"):
        first = gpu_devices[0]
        gpu_info = {
            "name": first.get("name") or first.get("id") or "GPU",
            "memTotalMb": float(first.get("totalMb") or 0),
            "memFreeMb": float(first.get("freeMb") or first.get("totalMb") or 0),
        }
    if not gpu_info or float(gpu_info.get("memTotalMb") or 0) <= 0:
        return (
            False,
            "gpu_backend_unavailable: 未检测到可用显存。",
            gpu_info,
        )

    if size_bytes > 0:
        fit = estimate_fit(size_bytes, {"gpu": gpu_info}, ctx_tokens=ctx_tokens)
        if fit.get("state") != "full_gpu":
            return False, f"insufficient_vram: {fit.get('detail') or fit.get('label')}", gpu_info
        need_gb = float(fit.get("estMemGb") or vram_gb)
    else:
        need_gb = float(vram_gb or 0)

    allocated = _allocated_vram_gb()
    free = (float(gpu_info.get("memFreeMb") or gpu_info.get("memTotalMb") or 0) / 1024.0) - allocated
    if need_gb > free + 0.5:
        return (
            False,
            f"insufficient_vram: 当前空闲显存不足（需要约 {need_gb:.1f} GB，当前可用 ~{max(0.0, free):.1f} GB）",
            gpu_info,
        )
    return True, "ok", gpu_info


def _tail_log_error(log_file: Path, max_lines: int = 12) -> str:
    try:
        if not log_file.exists():
            return ""
        lines = log_file.read_text(encoding="utf-8", errors="ignore").splitlines()
        tail = [ln.strip() for ln in lines[-max_lines:] if ln.strip()]
        for ln in reversed(tail):
            if "error" in ln.lower() or "Error" in ln:
                return ln[:240]
        return tail[-1][:240] if tail else ""
    except Exception:
        return ""


def _reuse_instance(model_id: str) -> dict[str, Any] | None:
    for inst in load_deployed().get("instances", []):
        if inst.get("modelId") != model_id:
            continue
        if inst.get("status") not in ("running", "starting"):
            continue
        if not _instance_healthy(inst):
            continue
        if inst.get("status") != "running":
            inst["status"] = "running"
            inst.pop("error", None)
            d = load_deployed()
            for i, x in enumerate(d.get("instances", [])):
                if x.get("modelId") == model_id:
                    d["instances"][i] = inst
            save_deployed(d)
        remember_want_deployed(model_id)
        return {"ok": True, "reused": True, **inst}
    return None


def deploy_model(model_id: str, api_key: str = "", config_override: dict[str, Any] | None = None) -> dict[str, Any]:
    import shlex

    entry = next((m for m in load_registry() if m["id"] == model_id), None)
    if not entry:
        return {"ok": False, "error": "not_found"}
    info = local_model_info(entry)
    gpath = Path(info["path"])
    if not gpath.is_file():
        return {"ok": False, "error": "not_downloaded"}
    # 部署前最后一次架构校验：引擎不支持就别拉起 llama-server（起来也只是白等一场
    # 「unknown model architecture」的失败，日志里还会多一条 failed 实例）。
    arch_ok, arch, arch_err = check_local_arch(gpath)
    if not arch_ok:
        log(f"deploy refused {model_id}: unsupported architecture {arch}")
        return {"ok": False, "error": arch_err, "arch": arch, "modelId": model_id}
    if config_override:
        cfg = save_model_config(model_id, config_override)
    else:
        cfg = get_model_config(model_id)
    reused = _reuse_instance(model_id)
    if reused and not config_override:
        return reused
    if reused and config_override:
        stop_model(model_id, forget=False)
    ctx_size = int(cfg.get("ctxSize") or 0)
    size_bytes = int(info.get("sizeBytes") or 0)
    ok, reason, gpu_info = can_deploy(
        float(info["vramGb"]),
        gpu_layers="all",
        size_bytes=size_bytes,
        ctx_tokens=ctx_size or 32768,
    )
    if not ok:
        return {"ok": False, "error": reason, "gpu": gpu_info}
    gpu_devices = probe_engine_gpu_devices()
    if not gpu_devices:
        return {
            "ok": False,
            "error": "gpu_backend_unavailable: 未检测到可用的 GPU 推理设备。",
            "gpu": gpu_info,
        }
    port = _next_port()
    served_name = served_name_of(model_id)
    try:
        server = llama_server_bin()
    except FileNotFoundError as e:
        return {"ok": False, "error": str(e)}
    flash_attn = str(cfg.get("flashAttn") or "on").strip().lower()
    kv_type = str(cfg.get("kvCacheType") or "").strip().lower()
    reasoning = str(cfg.get("reasoning") or "auto").strip().lower()
    dev_csv = ",".join(d["id"] for d in gpu_devices)
    args = [
        str(server),
        "-m",
        str(gpath),
        "--alias",
        served_name,
        "--host",
        "127.0.0.1",
        "--port",
        str(port),
        "-dev",
        dev_csv,
        "-ngl",
        "all",
        "--fit",
        "off",
        "-fa",
        flash_attn if flash_attn in ("on", "off", "auto") else "on",
    ]
    if ctx_size > 0:
        args.extend(["-c", str(ctx_size)])
    if kv_type in ("q8_0", "q4_0", "f16"):
        args.extend(["-ctk", kv_type, "-ctv", kv_type])

    tpl_args = _chat_template_args(model_id, entry)
    if tpl_args:
        args.extend(tpl_args)
    else:
        args.append("--jinja")

    inf_args = _inference_server_args(model_id)
    args.extend(inf_args)
    if reasoning in ("on", "off", "auto") and "--reasoning" not in args:
        args.extend(["--reasoning", reasoning])

    extra = str(cfg.get("extraArgs") or "").strip()
    raw_extra: list[str] = []
    if extra:
        try:
            raw_extra = shlex.split(extra)
        except Exception:
            raw_extra = []
    # Strip any flags that would re-enable CPU fallback (--fit, -fit, -ngl, --gpu-layers, -dev, --device)
    extra_tokens: list[str] = []
    skip_next = False
    _FORBIDDEN_WITH_VAL = {"-ngl", "--gpu-layers", "--n-gpu-layers", "-fit", "--fit", "-dev", "--device"}
    for tok in raw_extra:
        if skip_next:
            skip_next = False
            continue
        low_tok = tok.lower()
        if low_tok in _FORBIDDEN_WITH_VAL:
            skip_next = True
            continue
        if any(low_tok.startswith(f + "=") for f in _FORBIDDEN_WITH_VAL):
            continue
        extra_tokens.append(tok)

    mmproj_path = _find_mmproj_path(gpath)
    if mmproj_path and "--mmproj" not in extra_tokens and "-mm" not in extra_tokens:
        args.extend(["--mmproj", str(mmproj_path), "--mmproj-offload"])

    if not any(t in ("-np", "--parallel") or t.startswith("--parallel=") for t in extra_tokens):
        args.extend(["-np", "1"])
    if extra_tokens:
        args.extend(extra_tokens)

    log(f"deploy {model_id} port={port} ctx={ctx_size or 'auto'} dev={dev_csv} ngl=all fit=off vram~{info['vramGb']}GB")
    log_dir = ROOT / "logs"
    log_dir.mkdir(parents=True, exist_ok=True)
    log_file = log_dir / f"llama-{port}.log"
    flags = 0
    if sys.platform == "win32":
        flags = subprocess.CREATE_NEW_PROCESS_GROUP | getattr(
            subprocess, "CREATE_NO_WINDOW", 0x08000000
        )
    with _deploy_lock:
        reused = _reuse_instance(model_id)
        if reused:
            return reused
        log_fp = open(log_file, "ab")
        proc = subprocess.Popen(
            args,
            cwd=str(ROOT),
            env=_cuda_runtime_env(),
            stdout=log_fp,
            stderr=subprocess.STDOUT,
            creationflags=flags,
        )
        inst = {
            "modelId": model_id,
            "servedName": served_name,
            "port": port,
            "pid": proc.pid,
            "vramGb": info["vramGb"],
            "ctxSize": ctx_size,
            "gpuLayers": "all",
            "gpuDevices": [d["id"] for d in gpu_devices],
            "gpuMode": "gpu_only",
            "status": "starting",
            "startedAt": time.time(),
            "lastUsedAt": time.time(),
            "kind": entry.get("kind") or "llm",
        }
        deployed = load_deployed()
        instances = [i for i in deployed.get("instances", []) if i.get("modelId") != model_id]
        instances.append(inst)
        save_deployed({"instances": instances})
        remember_want_deployed(model_id)

    def _wait_ready() -> None:
        deadline = time.time() + 600
        http_ok = False
        while time.time() < deadline:
            if not _is_alive(proc.pid):
                inst["status"] = "failed"
                inst["error"] = _tail_log_error(log_file) or "process_exited"
                break
            if _http_ready(port):
                http_ok = True
                break
            time.sleep(2)
        else:
            if not http_ok and inst.get("status") == "starting":
                inst["status"] = "failed"
                inst["error"] = "engine_start_timeout"
        if inst.get("status") != "failed" and http_ok:
            log(f"deploy {model_id} warming up on port {port}…")
            if _warmup_engine(port, served_name):
                inst["status"] = "running"
                inst.pop("error", None)
            else:
                inst["status"] = "failed"
                inst["error"] = "engine_warmup_timeout"
        d = load_deployed()
        for i, x in enumerate(d.get("instances", [])):
            if x.get("modelId") == model_id:
                d["instances"][i] = inst
        save_deployed(d)
        if inst.get("status") != "running":
            log(f"deploy {model_id} failed; see {log_file}")
        log(f"deploy {model_id} -> {inst['status']}")

    threading.Thread(target=_wait_ready, daemon=True).start()
    return {"ok": True, **inst}


def stop_model(model_id: str, forget: bool = True) -> dict[str, Any]:
    deployed = load_deployed()
    found = None
    for inst in deployed.get("instances", []):
        if inst.get("modelId") == model_id:
            found = inst
            _kill_pid(int(inst.get("pid") or 0))
    instances = [i for i in deployed.get("instances", []) if i.get("modelId") != model_id]
    save_deployed({"instances": instances})
    if forget:
        forget_want_deployed(model_id)
    if found:
        log(f"stopped {model_id}")
    return {"ok": True, "stopped": bool(found)}


def stop_all(clear_want: bool = False) -> None:
    if clear_want:
        save_want_deployed([])
    else:
        snapshot_want_deployed()
    for inst in list(load_deployed().get("instances", [])):
        mid = inst.get("modelId") or inst.get("model_id") or ""
        stop_model(mid, forget=False)


def restore_wanted_deploys(api_key: str = "") -> dict[str, Any]:
    with _restore_lock:
        ids = snapshot_want_deployed()
        started: list[str] = []
        errors: list[dict[str, str]] = []
        for mid in ids:
            reused = _reuse_instance(mid)
            if reused:
                started.append(mid)
                continue
            result = deploy_model(mid, api_key)
            if result.get("ok"):
                started.append(mid)
            else:
                errors.append({"id": mid, "error": str(result.get("error") or "deploy_failed")})
                log(f"restore skip {mid}: {result.get('error')}")
        return {"ok": True, "modelIds": started, "errors": errors}


def refresh_deployed_status() -> list[dict[str, Any]]:
    deployed = load_deployed()
    changed = False
    for inst in deployed.get("instances", []):
        if inst.get("status") not in ("running", "starting"):
            continue
        if _instance_healthy(inst):
            if inst.get("status") != "running":
                inst["status"] = "running"
                inst.pop("error", None)
                changed = True
            continue
        inst["status"] = "dead"
        inst["error"] = "process_exited"
        changed = True
    if changed:
        save_deployed(deployed)
    return deployed.get("instances", [])


def deployed_model_names() -> list[str]:
    refresh_deployed_status()
    return [
        str(i.get("servedName"))
        for i in load_deployed().get("instances", [])
        if i.get("status") == "running" and i.get("servedName")
    ]


def delete_model(model_id: str) -> dict[str, Any]:
    stop_model(model_id)
    import shutil

    mdir = model_dir(model_id)
    if mdir.exists():
        shutil.rmtree(mdir, ignore_errors=True)
    models = [m for m in load_registry() if m["id"] != model_id]
    save_registry(models)
    log(f"deleted {model_id}")
    return {"ok": True, "id": model_id}
