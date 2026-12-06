"""Strata inference engine runtime, China-mirror isolation, and mutual-exclusion manager."""
from __future__ import annotations

import hashlib
import json
import os
import re
import shlex
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import httpx

from app import gpu, models
from app.console_log import log_line

VALID_BACKENDS = ("llama.cpp", "strata")
DEFAULT_BACKEND = "llama.cpp"

BACKEND_STATE_PATH = models.ROOT / ".backend.json"
STRATA_ROOT = models.ROOT / "strata"
STRATA_TERMINAL_DIR = STRATA_ROOT / "terminal"
STRATA_CURRENT_DIR = STRATA_TERMINAL_DIR / "current"
STRATA_INSTALL_DIR = STRATA_ROOT / "install"
STRATA_COMPONENTS_DIR = STRATA_ROOT / "components"
STRATA_MODELS_DIR = STRATA_ROOT / "models"
STRATA_SHIMS_DIR = STRATA_ROOT / "shims"
STRATA_DOWNLOAD_DIR = STRATA_ROOT / ".download"
STRATA_SETTINGS_FILE = STRATA_ROOT / "settings.json"
STRATA_INSTALLED_PATH = STRATA_ROOT / ".strata-installed.json"
STRATA_REGISTRY_PATH = STRATA_ROOT / ".strata-registry.json"
STRATA_DEPLOYED_PATH = STRATA_ROOT / ".strata-deployed.json"
STRATA_CONFIGS_PATH = STRATA_ROOT / ".strata-configs.json"

STRATA_PORT_BASE = 8200
STRATA_RELEASE_BASE = "https://github.com/Niko1221/Strata/releases/latest/download"
ALLOWED_GH_PREFIX = "https://github.com/Niko1221/Strata/releases/"
DEFAULT_GH_PROXIES = [
    "https://gh-proxy.com",
    "https://ghfast.top",
    "https://ghproxy.net",
    "https://ghproxy.com",
]

_GH_MIRROR_LOCK = threading.RLock()
_GH_MIRROR_GOOD: str = ""
_GH_MIRROR_GOOD_AT: float = 0.0
_GH_MIRROR_BAD: dict[str, float] = {}
_GH_MIRROR_GOOD_TTL = 600.0
_GH_MIRROR_BAD_TTL = 180.0

BACKEND_LOCK = threading.RLock()
_STATE_LOCK = threading.RLock()
_DEPLOY_LOCK = threading.Lock()
_INSTALL_LOCK = threading.RLock()
_INSTALL_CANCEL = threading.Event()
_NON_NVIDIA_GPU_CACHE: tuple[float, dict[str, Any] | None] | None = None

_INSTALL_STATE: dict[str, Any] = {
    "installing": False,
    "phase": "idle",
    "pct": 0.0,
    "received": 0,
    "total": 0,
    "speedBps": 0,
    "mirrorHost": "",
    "message": "",
    "error": "",
    "version": "",
}


def _log(msg: str) -> None:
    log_line(f"[strata] {msg}")


def _no_window() -> int:
    return getattr(subprocess, "CREATE_NO_WINDOW", 0) if sys.platform == "win32" else 0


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


def _mark_provider_dirty(model_id: str = "") -> None:
    try:
        from app import downloader

        downloader._mark_provider_dirty(model_id)
    except Exception:
        pass


# ── Active Backend State & Mutual Exclusion ──────────────────────────────────


def get_active_backend() -> str:
    with _STATE_LOCK:
        data = _read_json(BACKEND_STATE_PATH, {})
    b = str((data or {}).get("activeBackend") or DEFAULT_BACKEND).strip().lower()
    return b if b in VALID_BACKENDS else DEFAULT_BACKEND


def set_active_backend(backend: str) -> str:
    b = str(backend or "").strip().lower()
    if b not in VALID_BACKENDS:
        raise ValueError(f"unsupported_backend: {backend}")
    with _STATE_LOCK:
        _write_json(BACKEND_STATE_PATH, {"activeBackend": b, "updatedAt": time.time()})
    return b


def select_backend(target: str) -> dict[str, Any]:
    """Switch active backend while strictly enforcing mutual exclusion (only 1 active)."""
    b = str(target or "").strip().lower()
    if b not in VALID_BACKENDS:
        return {"ok": False, "error": f"unsupported_backend: {target}"}

    with BACKEND_LOCK:
        prev = get_active_backend()
        stopped_other = False
        if b == "strata":
            running_llama = [
                i for i in models.load_deployed().get("instances", [])
                if i.get("status") in ("running", "starting")
            ]
            if running_llama:
                _log("switching to strata: stopping running llama.cpp instances")
                models.stop_all(clear_want=False)
                stopped_other = True
        else:
            running_strata = [
                i for i in load_deployed().get("instances", [])
                if i.get("status") in ("running", "starting")
            ]
            if running_strata:
                _log("switching to llama.cpp: stopping running Strata instances")
                stop_all()
                stopped_other = True

        set_active_backend(b)
        _mark_provider_dirty("")
        _log(f"active backend switched: {prev} -> {b} (stoppedOther={stopped_other})")
        return {
            "ok": True,
            "activeBackend": b,
            "previousBackend": prev,
            "stoppedOther": stopped_other,
        }


# ── China Network Helpers (GH Proxy Chain + Shim + Env) ──────────────────────


def gh_proxies() -> list[str]:
    raw = str(os.environ.get("MTNODE_GH_PROXIES") or "").strip()
    if raw:
        items = [p.strip().rstrip("/") for p in re.split(r"[\s,;]+", raw) if p.strip()]
        if items:
            return items
    return list(DEFAULT_GH_PROXIES)


def gh_mark_success(host: str) -> None:
    """Remember the winning GitHub mirror host and clear any prior failure cooldown."""
    h = str(host or "").strip().lower()
    if not h:
        return
    with _GH_MIRROR_LOCK:
        global _GH_MIRROR_GOOD, _GH_MIRROR_GOOD_AT
        _GH_MIRROR_GOOD = h
        _GH_MIRROR_GOOD_AT = time.time()
        _GH_MIRROR_BAD.pop(h, None)


def gh_mark_failure(host: str) -> None:
    """Place a failing GitHub mirror host on short cooldown so subsequent requests skip it first."""
    h = str(host or "").strip().lower()
    if not h:
        return
    with _GH_MIRROR_LOCK:
        global _GH_MIRROR_GOOD, _GH_MIRROR_GOOD_AT
        _GH_MIRROR_BAD[h] = time.time()
        if _GH_MIRROR_GOOD == h:
            _GH_MIRROR_GOOD = ""
            _GH_MIRROR_GOOD_AT = 0.0


def _reset_gh_mirror_state() -> None:
    with _GH_MIRROR_LOCK:
        global _GH_MIRROR_GOOD, _GH_MIRROR_GOOD_AT
        _GH_MIRROR_GOOD = ""
        _GH_MIRROR_GOOD_AT = 0.0
        _GH_MIRROR_BAD.clear()


def gh_proxy_candidates(url: str) -> list[tuple[str, str]]:
    u = str(url or "").strip()
    out: list[tuple[str, str]] = []
    if re.match(r"^https?://(?:www\.)?github\.com/", u, re.IGNORECASE):
        for p in gh_proxies():
            host = urllib.parse.urlparse(p).netloc or p
            out.append((host, f"{p.rstrip('/')}/{u}"))
    out.append((urllib.parse.urlparse(u).netloc or "github.com", u))

    now = time.time()
    with _GH_MIRROR_LOCK:
        good = _GH_MIRROR_GOOD if (_GH_MIRROR_GOOD and (now - _GH_MIRROR_GOOD_AT) < _GH_MIRROR_GOOD_TTL) else ""
        bad_hosts = {h for h, ts in _GH_MIRROR_BAD.items() if (now - ts) < _GH_MIRROR_BAD_TTL}

    if not good and not bad_hosts:
        return out

    preferred: list[tuple[str, str]] = []
    healthy: list[tuple[str, str]] = []
    demoted: list[tuple[str, str]] = []
    for item in out:
        h_low = item[0].strip().lower()
        if good and h_low == good and h_low not in bad_hosts:
            preferred.append(item)
        elif h_low in bad_hosts:
            demoted.append(item)
        else:
            healthy.append(item)
    return preferred + healthy + demoted


def is_allowed_strata_github_url(url: str) -> bool:
    u = str(url or "").strip()
    if not u or not u.startswith(ALLOWED_GH_PREFIX):
        return False
    if any(ch.isspace() or ord(ch) < 32 for ch in u):
        return False
    parsed = urllib.parse.urlparse(u)
    if parsed.scheme != "https" or (parsed.netloc or "").lower() != "github.com":
        return False
    if ".." in parsed.path.split("/"):
        return False
    return True


def _shim_source_code() -> str:
    return '''"""MTNode Strata child-process silence + China mirror URL rewriter."""
import os
import sys
import urllib.parse
import urllib.request

_CREATE_NO_WINDOW = 0x08000000


def _patch_subprocess():
    import subprocess

    popen = subprocess.Popen
    if getattr(popen, "_mtnode_strata_silent", False):
        return
    orig_init = popen.__init__

    def _mtnode_init(self, *args, **kwargs):
        if len(args) < 14 and kwargs.get("startupinfo") is None and not kwargs.get("creationflags"):
            kwargs["creationflags"] = _CREATE_NO_WINDOW
        orig_init(self, *args, **kwargs)

    _mtnode_init.__doc__ = orig_init.__doc__
    popen.__init__ = _mtnode_init
    popen._mtnode_strata_silent = True


def _rewrite_url(url):
    u = str(url or "")
    gh_base = (os.environ.get("MTNODE_STRATA_GHPROXY_BASE") or "").strip()
    if gh_base and u.startswith("https://github.com/Niko1221/Strata/releases/"):
        return gh_base + urllib.parse.quote(u, safe="")
    hf_ep = (os.environ.get("HF_ENDPOINT") or "").strip().rstrip("/")
    if hf_ep and hf_ep != "https://huggingface.co":
        if u.startswith("https://huggingface.co/"):
            return hf_ep + u[len("https://huggingface.co"):]
        if u.startswith("https://hf.co/"):
            return hf_ep + u[len("https://hf.co"):]
    return u


def _patch_urllib():
    opener_cls = urllib.request.OpenerDirector
    if getattr(opener_cls, "_mtnode_strata_mirror", False):
        return
    orig_open = opener_cls.open

    def _mtnode_open(self, fullurl, data=None, timeout=urllib.request._GLOBAL_DEFAULT_TIMEOUT):
        if isinstance(fullurl, str):
            fullurl = _rewrite_url(fullurl)
        elif hasattr(fullurl, "full_url"):
            rewritten = _rewrite_url(fullurl.full_url)
            if rewritten != fullurl.full_url:
                headers = dict(fullurl.header_items())
                req = urllib.request.Request(
                    rewritten,
                    data=fullurl.data,
                    headers=headers,
                    origin_req_host=fullurl.origin_req_host,
                    unverifiable=fullurl.unverifiable,
                    method=fullurl.get_method(),
                )
                fullurl = req
        return orig_open(self, fullurl, data=data, timeout=timeout)

    opener_cls.open = _mtnode_open
    opener_cls._mtnode_strata_mirror = True


if sys.platform == "win32":
    try:
        _patch_subprocess()
    except Exception:
        pass

try:
    _patch_urllib()
except Exception:
    pass
'''


def ensure_strata_shim() -> Path:
    STRATA_SHIMS_DIR.mkdir(parents=True, exist_ok=True)
    target = STRATA_SHIMS_DIR / "sitecustomize.py"
    content = _shim_source_code()
    try:
        if target.is_file() and target.read_text(encoding="utf-8") == content:
            return target
    except Exception:
        pass
    target.write_text(content, encoding="utf-8")
    return target


def _patch_embedded_pth(terminal_dir: Path) -> None:
    """Ensure embedded Python inside Strata Control loads sitecustomize from STRATA_SHIMS_DIR."""
    try:
        for pth in terminal_dir.rglob("*._pth"):
            if not pth.is_file():
                continue
            lines = pth.read_text(encoding="utf-8", errors="ignore").splitlines()
            changed = False
            shim_str = str(STRATA_SHIMS_DIR)
            if shim_str not in lines:
                lines.append(shim_str)
                changed = True
            new_lines: list[str] = []
            saw_site = False
            for ln in lines:
                stripped = ln.strip()
                if stripped == "#import site":
                    new_lines.append("import site")
                    saw_site = True
                    changed = True
                else:
                    if stripped == "import site":
                        saw_site = True
                    new_lines.append(ln)
            if not saw_site:
                new_lines.append("import site")
                changed = True
            if changed:
                pth.write_text("\n".join(new_lines) + "\n", encoding="utf-8")
    except Exception as e:
        _log(f"patch_embedded_pth warning: {e}")


def strata_env(manager_port: int = 8765, preferred_source: str = "auto") -> dict[str, str]:
    shim_dir = ensure_strata_shim().parent
    STRATA_ROOT.mkdir(parents=True, exist_ok=True)
    STRATA_INSTALL_DIR.mkdir(parents=True, exist_ok=True)
    STRATA_COMPONENTS_DIR.mkdir(parents=True, exist_ok=True)
    STRATA_MODELS_DIR.mkdir(parents=True, exist_ok=True)

    env = dict(os.environ)
    hf_ep = str(env.get("HF_ENDPOINT") or "https://hf-mirror.com").strip().rstrip("/")
    ms_ep = str(env.get("MODELSCOPE_ENDPOINT") or "https://www.modelscope.cn").strip().rstrip("/")
    use_hf = preferred_source in ("hf", "hf-mirror", "huggingface")

    env["STRATA_DATA_DIR"] = str(STRATA_ROOT)
    env["STRATA_INSTALL_DIR"] = str(STRATA_INSTALL_DIR)
    env["STRATA_COMPONENTS_DIR"] = str(STRATA_COMPONENTS_DIR)
    env["STRATA_SETTINGS_FILE"] = str(STRATA_SETTINGS_FILE)
    env["STRATA_NO_PATH"] = "1"
    env["STRATA_UPDATE_FEED"] = f"http://127.0.0.1:{int(manager_port)}/api/strata/feed/strata-feed.json"
    env["STRATA_UPDATE_ALLOW_HTTP"] = "1"
    env["MTNODE_STRATA_GHPROXY_BASE"] = f"http://127.0.0.1:{int(manager_port)}/api/strata/ghproxy?url="
    env["HF_ENDPOINT"] = hf_ep
    env["HF_HUB_DISABLE_XET"] = "1"
    env["MODELSCOPE_ENDPOINT"] = ms_ep
    env["STRATA_SOURCE"] = "huggingface" if use_hf else "modelscope"
    env["PYTHONIOENCODING"] = "utf-8"
    env["PYTHONUNBUFFERED"] = "1"

    def _repo_base(repo: str) -> str:
        if use_hf:
            return f"{hf_ep}/{repo}/resolve/main"
        return f"{ms_ep}/models/{repo}/resolve/master"

    env["STRATA_QWEN4_SOURCE"] = _repo_base("strata-engine/Qwen4-35B-A3B-Strata")
    env["STRATA_HY4_SOURCE"] = _repo_base("strata-engine/Hy4-Flash-Strata")
    env["STRATA_LING32_SOURCE"] = _repo_base("strata-engine/Ling-3.2-Air-Strata")
    env["STRATA_INKLING_SOURCE"] = _repo_base("strata-engine/Inkling-2-Mini-Strata")

    py_parts = [str(shim_dir)]
    pack_shims = models.ROOT / "shims"
    if pack_shims.is_dir():
        py_parts.append(str(pack_shims))
    if env.get("PYTHONPATH"):
        py_parts.append(env["PYTHONPATH"])
    env["PYTHONPATH"] = os.pathsep.join(py_parts)
    return env


# ── Strata Terminal One-Click Installer (China Proxy + SHA-256) ──────────────


def strata_cmd_path() -> Path | None:
    if sys.platform == "win32":
        cands = [
            STRATA_CURRENT_DIR / "bin" / "strata.cmd",
            STRATA_CURRENT_DIR / "bin" / "strata.exe",
        ]
    else:
        cands = [STRATA_CURRENT_DIR / "bin" / "strata"]
    for c in cands:
        if c.is_file():
            return c
    return None


def is_installed() -> bool:
    return strata_cmd_path() is not None


def installed_version() -> str:
    meta = _read_json(STRATA_INSTALLED_PATH, {})
    return str((meta or {}).get("version") or "").strip()


def _set_install_state(**fields: Any) -> None:
    with _INSTALL_LOCK:
        _INSTALL_STATE.update(fields)


def get_install_state() -> dict[str, Any]:
    with _INSTALL_LOCK:
        snap = dict(_INSTALL_STATE)
    snap["installed"] = is_installed()
    if not snap.get("version"):
        snap["version"] = installed_version()
    return snap


def _target_platform_key() -> str:
    if sys.platform == "win32":
        return "windows-x86_64"
    if sys.platform == "darwin":
        return "macos-arm64"
    return "linux-x86_64"


def _parse_install_manifest(text: str, platform_key: str) -> dict[str, Any] | None:
    for line in (text or "").splitlines():
        parts = line.strip().split()
        if len(parts) >= 5 and parts[0] == platform_key:
            return {
                "platform": parts[0],
                "version": parts[1],
                "filename": parts[2],
                "sha256": parts[3].lower(),
                "size": int(parts[4]),
            }
    return None


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fp:
        while True:
            buf = fp.read(1024 * 1024)
            if not buf:
                break
            h.update(buf)
    return h.hexdigest().lower()


def _install_worker(manager_port: int) -> None:
    try:
        _INSTALL_CANCEL.clear()
        STRATA_DOWNLOAD_DIR.mkdir(parents=True, exist_ok=True)
        STRATA_TERMINAL_DIR.mkdir(parents=True, exist_ok=True)
        _set_install_state(
            installing=True,
            phase="manifest",
            pct=2.0,
            received=0,
            total=0,
            speedBps=0,
            mirrorHost="",
            error="",
            message="正在获取 Strata 发布清单（国内代理加速）…",
        )

        manifest_url = f"{STRATA_RELEASE_BASE}/install-manifest.txt"
        manifest_text = ""
        last_err = ""
        with httpx.Client(timeout=httpx.Timeout(20.0, connect=10.0), follow_redirects=True) as client:
            for host, cand_url in gh_proxy_candidates(manifest_url):
                if _INSTALL_CANCEL.is_set():
                    raise RuntimeError("cancelled")
                try:
                    _set_install_state(mirrorHost=host, message=f"正在从 {host} 读取 Strata 清单…")
                    r = client.get(cand_url, headers={"User-Agent": "MTNode-Strata-Installer/1.0"})
                    r.raise_for_status()
                    manifest_text = r.text
                    if _parse_install_manifest(manifest_text, _target_platform_key()):
                        gh_mark_success(host)
                        break
                    gh_mark_failure(host)
                    manifest_text = ""
                except Exception as e:
                    gh_mark_failure(host)
                    last_err = f"{host}: {str(e)[:120]}"
                    manifest_text = ""

        info = _parse_install_manifest(manifest_text, _target_platform_key())
        if not info:
            raise RuntimeError(f"无法获取 Strata 清单（{last_err or 'all_mirrors_failed'}）")

        version = info["version"]
        filename = info["filename"]
        expected_sha = info["sha256"]
        expected_size = int(info["size"])

        _set_install_state(
            version=version,
            phase="downloading",
            total=expected_size,
            pct=5.0,
            message=f"正在下载 Strata Control {version}…",
        )

        archive_path = STRATA_DOWNLOAD_DIR / filename
        part_path = STRATA_DOWNLOAD_DIR / f"{filename}.part"
        archive_url = f"{STRATA_RELEASE_BASE}/{filename}"

        downloaded_ok = False
        if archive_path.is_file() and archive_path.stat().st_size == expected_size:
            if _sha256_file(archive_path) == expected_sha:
                downloaded_ok = True

        if not downloaded_ok:
            dl_timeout = httpx.Timeout(45.0, connect=12.0, read=45.0)
            with httpx.Client(timeout=dl_timeout, follow_redirects=True) as client:
                for host, cand_url in gh_proxy_candidates(archive_url):
                    if _INSTALL_CANCEL.is_set():
                        raise RuntimeError("cancelled")
                    try:
                        existing = part_path.stat().st_size if part_path.is_file() else 0
                        if existing > expected_size:
                            part_path.unlink(missing_ok=True)
                            existing = 0
                        headers = {"User-Agent": "MTNode-Strata-Installer/1.0"}
                        if existing > 0:
                            headers["Range"] = f"bytes={existing}-"
                        _set_install_state(
                            mirrorHost=host,
                            message=f"正在从 {host} 下载 {filename}…",
                        )
                        with client.stream("GET", cand_url, headers=headers) as resp:
                            if resp.status_code == 416 and existing == expected_size:
                                pass
                            else:
                                resp.raise_for_status()
                                mode = "ab" if existing > 0 and resp.status_code == 206 else "wb"
                                cur = existing if mode == "ab" else 0
                                ema_bps = 0.0
                                win_bytes = 0
                                win_t = time.time()
                                last_ui = 0.0
                                with open(part_path, mode) as fp:
                                    for chunk in resp.iter_bytes(chunk_size=1024 * 512):
                                        if _INSTALL_CANCEL.is_set():
                                            raise RuntimeError("cancelled")
                                        if not chunk:
                                            continue
                                        fp.write(chunk)
                                        n = len(chunk)
                                        cur += n
                                        win_bytes += n
                                        now = time.time()
                                        dt = now - win_t
                                        if dt >= 0.45:
                                            inst_bps = win_bytes / dt
                                            ema_bps = inst_bps if ema_bps <= 0 else (0.35 * inst_bps + 0.65 * ema_bps)
                                            win_bytes = 0
                                            win_t = now
                                        if now - last_ui >= 0.35:
                                            last_ui = now
                                            pct = 5.0 + min(80.0, (cur / max(1, expected_size)) * 80.0)
                                            _set_install_state(
                                                received=cur,
                                                total=expected_size,
                                                pct=round(pct, 1),
                                                speedBps=int(ema_bps),
                                                message=f"正在从 {host} 下载 Strata {version}…",
                                            )
                        got_sz = part_path.stat().st_size if part_path.is_file() else 0
                        if got_sz != expected_size:
                            raise RuntimeError(f"size_mismatch {got_sz}/{expected_size}")
                        _set_install_state(
                            phase="verifying",
                            pct=86.0,
                            speedBps=0,
                            message="正在校验 SHA-256 签名…",
                        )
                        if _sha256_file(part_path) != expected_sha:
                            part_path.unlink(missing_ok=True)
                            raise RuntimeError("sha256_mismatch")
                        os.replace(str(part_path), str(archive_path))
                        downloaded_ok = True
                        gh_mark_success(host)
                        break
                    except Exception as e:
                        if str(e) == "cancelled":
                            raise
                        gh_mark_failure(host)
                        last_err = f"{host}: {str(e)[:120]}"
                        _log(f"install download mirror failed ({last_err})")
                        continue

        if not downloaded_ok:
            raise RuntimeError(f"Strata 安装包下载失败（{last_err or 'all_mirrors_failed'}）")

        _set_install_state(phase="extracting", pct=90.0, message="正在解压 Strata 运行时…")
        dest_dir = STRATA_TERMINAL_DIR / version
        incoming_dir = STRATA_TERMINAL_DIR / f"{version}.incoming.{os.getpid()}"
        if incoming_dir.exists():
            shutil.rmtree(incoming_dir, ignore_errors=True)
        incoming_dir.mkdir(parents=True, exist_ok=True)

        if filename.endswith(".zip"):
            with zipfile.ZipFile(archive_path, "r") as zf:
                zf.extractall(incoming_dir)
        else:
            import tarfile

            with tarfile.open(archive_path, "r:*") as tf:
                tf.extractall(incoming_dir)

        exe_rel = Path("bin") / ("strata.cmd" if sys.platform == "win32" else "strata")
        if not (incoming_dir / exe_rel).is_file():
            nested = next((d for d in incoming_dir.iterdir() if d.is_dir() and (d / exe_rel).is_file()), None)
            if not nested:
                raise RuntimeError("解压后的目录中未找到 bin/strata")
            moved = STRATA_TERMINAL_DIR / f"{version}.unwrapped.{os.getpid()}"
            if moved.exists():
                shutil.rmtree(moved, ignore_errors=True)
            shutil.move(str(nested), str(moved))
            shutil.rmtree(incoming_dir, ignore_errors=True)
            incoming_dir = moved

        if dest_dir.exists():
            shutil.rmtree(dest_dir, ignore_errors=True)
        shutil.move(str(incoming_dir), str(dest_dir))

        if STRATA_CURRENT_DIR.exists() or STRATA_CURRENT_DIR.is_symlink():
            if sys.platform == "win32":
                subprocess.run(
                    ["cmd", "/c", "rmdir", str(STRATA_CURRENT_DIR)],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    creationflags=_no_window(),
                )
            if STRATA_CURRENT_DIR.exists():
                shutil.rmtree(STRATA_CURRENT_DIR, ignore_errors=True)

        linked = False
        if sys.platform == "win32":
            r = subprocess.run(
                ["cmd", "/c", "mklink", "/J", str(STRATA_CURRENT_DIR), str(dest_dir)],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                creationflags=_no_window(),
            )
            linked = r.returncode == 0 and (STRATA_CURRENT_DIR / exe_rel).is_file()
        if not linked:
            shutil.copytree(dest_dir, STRATA_CURRENT_DIR)

        ensure_strata_shim()
        _patch_embedded_pth(dest_dir)
        if STRATA_CURRENT_DIR != dest_dir:
            _patch_embedded_pth(STRATA_CURRENT_DIR)

        _set_install_state(phase="verifying", pct=96.0, message="正在验证 Strata CLI…")
        cmd = strata_cmd_path()
        if not cmd:
            raise RuntimeError("strata 命令未就绪")
        env = strata_env(manager_port)
        probe = subprocess.run(
            [str(cmd), "--version"],
            cwd=str(STRATA_ROOT),
            env=env,
            capture_output=True,
            text=True,
            timeout=25,
            creationflags=_no_window(),
        )
        ver_out = (probe.stdout or probe.stderr or "").strip()
        if probe.returncode != 0:
            raise RuntimeError(f"strata --version 失败（exit {probe.returncode}）: {ver_out[:200]}")

        _write_json(
            STRATA_INSTALLED_PATH,
            {
                "ok": True,
                "version": version,
                "cliOutput": ver_out,
                "installedAt": datetime.now(timezone.utc).isoformat(),
            },
        )
        _set_install_state(
            installing=False,
            phase="done",
            pct=100.0,
            received=expected_size,
            total=expected_size,
            speedBps=0,
            version=version,
            error="",
            message=f"Strata {version} 安装完成",
        )
        _log(f"installed Strata {version} ({ver_out})")
    except Exception as e:
        err = str(e)
        msg = "安装已取消" if err == "cancelled" else f"安装失败：{err}"
        _set_install_state(
            installing=False,
            phase="cancelled" if err == "cancelled" else "error",
            speedBps=0,
            error="" if err == "cancelled" else err,
            message=msg,
        )
        _log(f"install error: {err}")


def start_install(manager_port: int = 8765) -> dict[str, Any]:
    with _INSTALL_LOCK:
        if _INSTALL_STATE.get("installing"):
            return {"ok": True, "alreadyRunning": True, "state": get_install_state()}
        _INSTALL_STATE.update(
            {
                "installing": True,
                "phase": "starting",
                "pct": 1.0,
                "received": 0,
                "total": 0,
                "speedBps": 0,
                "error": "",
                "message": "正在准备安装 Strata 运行时…",
            }
        )
    th = threading.Thread(target=_install_worker, args=(manager_port,), daemon=True, name="strata-install")
    th.start()
    return {"ok": True, "state": get_install_state()}


def cancel_install() -> dict[str, Any]:
    _INSTALL_CANCEL.set()
    _set_install_state(message="正在取消安装…")
    return {"ok": True}


# ── Hardware Detection (NVIDIA + AMD + Intel + Apple) ────────────────────────


def _query_non_nvidia_gpu() -> dict[str, Any] | None:
    global _NON_NVIDIA_GPU_CACHE
    now = time.time()
    if _NON_NVIDIA_GPU_CACHE and (now - _NON_NVIDIA_GPU_CACHE[0]) < 120.0:
        return _NON_NVIDIA_GPU_CACHE[1]

    res: dict[str, Any] | None = None
    if sys.platform == "win32":
        try:
            ps = (
                "Get-CimInstance Win32_VideoController | "
                "Select-Object Name,AdapterRAM | ConvertTo-Json -Compress"
            )
            out = subprocess.check_output(
                ["powershell.exe", "-NoProfile", "-Command", ps],
                stderr=subprocess.DEVNULL,
                text=True,
                timeout=6,
                creationflags=_no_window(),
            )
            raw = json.loads(out.strip() or "[]")
            rows = raw if isinstance(raw, list) else ([raw] if isinstance(raw, dict) else [])
            best = None
            best_mb = 0.0
            for item in rows:
                name = str((item or {}).get("Name") or "").strip()
                if not name or "microsoft basic" in name.lower():
                    continue
                ram_bytes = float((item or {}).get("AdapterRAM") or 0)
                mb = round(ram_bytes / (1024 * 1024), 1)
                if mb > best_mb or best is None:
                    best_mb = mb
                    best = {"name": name, "memTotalMb": mb, "memUsedMb": 0.0, "memFreeMb": mb, "memPct": 0.0}
            res = best
        except Exception:
            res = None

    _NON_NVIDIA_GPU_CACHE = (now, res)
    return res


def query_strata_hardware() -> dict[str, Any]:
    hw = gpu.query_system_hardware(STRATA_MODELS_DIR)
    if not hw.get("gpu"):
        alt = _query_non_nvidia_gpu()
        if alt:
            hw["gpu"] = alt
    return hw


# ── Strata Model Registry, Configs, Deploy & Lifecycle ───────────────────────


def model_dir(model_id: str) -> Path:
    safe = str(model_id or "").replace("/", "__").replace(":", "__")
    return STRATA_MODELS_DIR / safe


def load_registry() -> list[dict[str, Any]]:
    data = _read_json(STRATA_REGISTRY_PATH, {"models": []})
    return list((data or {}).get("models") or [])


def save_registry(items: list[dict[str, Any]]) -> None:
    with _STATE_LOCK:
        _write_json(STRATA_REGISTRY_PATH, {"models": items, "updatedAt": time.time()})


def has_model(model_id: str) -> bool:
    mid = str(model_id or "").strip()
    if not mid:
        return False
    return any(str(m.get("id") or "") == mid or models.served_name_of(str(m.get("id") or "")) == mid for m in load_registry())


def upsert_registry(model_id: str, **fields: Any) -> dict[str, Any]:
    items = load_registry()
    idx = next((i for i, m in enumerate(items) if m.get("id") == model_id), -1)
    base = {
        "id": model_id,
        "backend": "strata",
        "downloadedAt": time.time(),
        "kind": "llm",
    }
    if idx >= 0:
        base.update(items[idx])
    base.update(fields)
    base["backend"] = "strata"
    if idx >= 0:
        items[idx] = base
    else:
        items.append(base)
    save_registry(items)
    return base


def load_deployed() -> dict[str, Any]:
    with _STATE_LOCK:
        return _read_json(STRATA_DEPLOYED_PATH, {"instances": []})


def save_deployed(data: dict[str, Any]) -> None:
    with _STATE_LOCK:
        _write_json(STRATA_DEPLOYED_PATH, data)


def default_model_config() -> dict[str, Any]:
    return {
        "ctxSize": 32768,
        "kvCacheType": "int8",
        "vision": "auto",
        "parallel": 0,
        "idleUnloadMinutes": 0,
        "extraArgs": "",
    }


def load_all_model_configs() -> dict[str, dict[str, Any]]:
    with _STATE_LOCK:
        data = _read_json(STRATA_CONFIGS_PATH, {})
    return data if isinstance(data, dict) else {}


def get_model_config(model_id: str) -> dict[str, Any]:
    base = default_model_config()
    saved = load_all_model_configs().get(model_id)
    if isinstance(saved, dict):
        base.update({k: v for k, v in saved.items() if v is not None})
    return base


def save_model_config(model_id: str, patch: dict[str, Any]) -> dict[str, Any]:
    with _STATE_LOCK:
        all_cfg = _read_json(STRATA_CONFIGS_PATH, {})
        if not isinstance(all_cfg, dict):
            all_cfg = {}
        cur = default_model_config()
        if isinstance(all_cfg.get(model_id), dict):
            cur.update(all_cfg[model_id])
        for k in ("ctxSize", "kvCacheType", "vision", "parallel", "idleUnloadMinutes", "extraArgs"):
            if k in (patch or {}):
                cur[k] = patch[k]
        all_cfg[model_id] = cur
        _write_json(STRATA_CONFIGS_PATH, all_cfg)
    return cur


def touch_instance_used(model_id: str) -> None:
    with _STATE_LOCK:
        d = _read_json(STRATA_DEPLOYED_PATH, {"instances": []})
        changed = False
        now = time.time()
        for inst in d.get("instances", []):
            if inst.get("modelId") == model_id:
                inst["lastUsedAt"] = now
                changed = True
        if changed:
            _write_json(STRATA_DEPLOYED_PATH, d)


def _model_path_for(entry: dict[str, Any]) -> Path:
    ext = str(entry.get("externalPath") or "").strip()
    if ext:
        ep = Path(ext)
        if ep.exists():
            return ep
    fname = str(entry.get("primaryFile") or entry.get("ggufFile") or "").strip()
    mdir = model_dir(entry["id"])
    if fname and (mdir / fname).is_file():
        return mdir / fname
    return mdir


def local_model_info(entry: dict[str, Any], hardware: dict[str, Any] | None = None) -> dict[str, Any]:
    from app import strata_catalog

    mid = entry["id"]
    mpath = _model_path_for(entry)
    mdir = model_dir(mid)
    size = int(entry.get("sizeBytes") or 0)
    if mdir.is_dir():
        disk_total = sum(p.stat().st_size for p in mdir.rglob("*") if p.is_file() and not p.name.endswith(".part"))
        if disk_total > 0:
            size = disk_total
    elif mpath.is_file():
        size = mpath.stat().st_size

    deployed = next((i for i in load_deployed().get("instances", []) if i.get("modelId") == mid), None)
    cfg = get_model_config(mid)
    hw = hardware or query_strata_hardware()
    fit = strata_catalog.estimate_strata_fit(size, hw)
    has_vision = any(
        "vision" in str(f).lower() or "mmproj" in str(f).lower()
        for f in (entry.get("files") or [])
    )
    return {
        **entry,
        "backend": "strata",
        "path": str(mpath),
        "sizeBytes": size,
        "sizeGb": round(size / (1024**3), 2) if size else 0,
        "fit": fit,
        "config": cfg,
        "deployed": bool(deployed),
        "port": deployed.get("port") if deployed else None,
        "status": deployed.get("status") if deployed else "idle",
        "servedName": (deployed.get("servedName") if deployed else None) or models.served_name_of(mid),
        "upstreamModel": deployed.get("upstreamModel") if deployed else None,
        "error": deployed.get("error") if deployed else None,
        "arch": entry.get("strataFamily") or entry.get("arch") or "strata",
        "archStatus": "confirmed",
        "downloadedDate": models._fmt_ts_date(entry.get("downloadedAt")),
        "hasMmproj": has_vision,
    }


def list_local_models() -> list[dict[str, Any]]:
    items = load_registry()
    if not items:
        return []
    hw = query_strata_hardware()
    return [local_model_info(e, hardware=hw) for e in items]


_LEGACY_FAMILY_ALIASES = {
    "inkling": "inkling-2-mini",
    "hy4": "hy4-flash",
    "ling32": "ling-3.2-air",
}


def _dedupe_registry_items(items: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], int]:
    """Deduplicate Strata registry entries pointing to the same physical model directory."""
    if len(items) <= 1:
        return items, 0

    best_by_key: dict[str, tuple[tuple[Any, ...], dict[str, Any]]] = {}
    order: list[str] = []
    for entry in items:
        mid = str(entry.get("id") or "").strip()
        if not mid:
            continue
        ext = str(entry.get("externalPath") or "").strip()
        if ext:
            try:
                key = f"ext:{str(Path(ext).resolve()).lower()}"
            except OSError:
                key = f"ext:{ext.lower()}"
        else:
            key = f"dir:{model_dir(mid).name.lower()}"

        score = (
            1 if entry.get("source") != "local-scan" else 0,
            1 if entry.get("strataFamily") else 0,
            1 if ":" in mid else 0,
            float(entry.get("downloadedAt") or 0.0),
        )
        if key not in best_by_key:
            best_by_key[key] = (score, entry)
            order.append(key)
        elif score > best_by_key[key][0]:
            best_by_key[key] = (score, entry)

    deduped = [best_by_key[k][1] for k in order]
    removed = len(items) - len(deduped)
    return deduped, removed


def scan_existing_models() -> None:
    items = load_registry()
    deduped, removed = _dedupe_registry_items(items)
    if removed > 0:
        save_registry(deduped)
        _log(f"deduped {removed} duplicate Strata registry entr{'y' if removed == 1 else 'ies'}")

    if not STRATA_MODELS_DIR.is_dir():
        return

    existing_ids = {str(m.get("id") or "").strip() for m in deduped if m.get("id")}
    existing_dir_names = {model_dir(str(m.get("id") or "")).name.lower() for m in deduped if m.get("id")}
    existing_ext_dirs: set[str] = set()
    for m in deduped:
        ext = str(m.get("externalPath") or "").strip()
        if ext:
            try:
                existing_ext_dirs.add(str(Path(ext).resolve()).lower())
            except OSError:
                existing_ext_dirs.add(ext.lower())

    from app import strata_catalog

    for sub in STRATA_MODELS_DIR.iterdir():
        if not sub.is_dir():
            continue
        try:
            sub_resolved = str(sub.resolve()).lower()
        except OSError:
            sub_resolved = str(sub).lower()
        if sub.name.lower() in existing_dir_names or sub_resolved in existing_ext_dirs:
            continue

        files = [
            p for p in sub.rglob("*")
            if p.is_file() and p.suffix.lower() in (".gguf", ".strata")
        ]
        if not files:
            continue

        parts = sub.name.split("__")
        if len(parts) >= 3:
            mid = f"{parts[0]}/{parts[1]}:{':'.join(parts[2:])}"
        else:
            mid = sub.name.replace("__", "/")
        if mid in existing_ids:
            continue

        strata_main = [
            p for p in files
            if p.suffix.lower() == ".strata"
            and not any(tok in p.name.lower() for tok in ("vision", "mtp", "engram"))
        ]
        if strata_main:
            primary = max(strata_main, key=lambda p: p.stat().st_size)
        else:
            primary = max(files, key=lambda p: p.stat().st_size)

        total = sum(p.stat().st_size for p in sub.rglob("*") if p.is_file() and not p.name.endswith(".part"))
        repo_part = mid.split(":", 1)[0].lower()
        tag_part = mid.split(":", 1)[1] if ":" in mid else ""
        cat_match = next((c for c in strata_catalog.STRATA_CATALOG if c["id"].lower() == repo_part), None)
        fam = (cat_match or {}).get("strataFamily") or ""
        s_model = tag_part or (cat_match or {}).get("defaultQuant") or ""
        upsert_registry(
            mid,
            repoId=mid.split(":", 1)[0],
            strataFamily=fam,
            strataModel=s_model,
            msRepo=(cat_match or {}).get("msRepo") or "",
            hfRepo=(cat_match or {}).get("hfRepo") or "",
            primaryFile=primary.name,
            ggufFile=primary.name,
            files=[p.name for p in files],
            sizeBytes=total,
            sizeGb=round(total / (1024**3), 2),
            quant=tag_part or models._quant_of(primary.name) or ("Strata" if primary.suffix.lower() == ".strata" else ""),
            source="local-scan",
            status="downloaded",
        )
        existing_ids.add(mid)
        existing_dir_names.add(sub.name.lower())


def import_local_model(file_path: Path, model_id: str = "", copy_file: bool = False) -> dict[str, Any]:
    p = Path(file_path)
    if not p.exists():
        return {"ok": False, "error": "file_not_found"}
    if p.is_file() and p.suffix.lower() not in (".gguf", ".strata"):
        return {"ok": False, "error": "invalid_strata_or_gguf_file"}

    if p.is_dir():
        candidates = [f for f in p.iterdir() if f.is_file() and f.suffix.lower() in (".gguf", ".strata")]
        if not candidates:
            return {"ok": False, "error": "no_model_files_in_dir"}
        primary = max(candidates, key=lambda f: f.stat().st_size)
        size = sum(f.stat().st_size for f in p.iterdir() if f.is_file())
        mid = model_id.strip() or f"strata-local/{p.name}"
        ext_path = str(p.resolve())
        quant = "Strata" if primary.suffix.lower() == ".strata" else (models._quant_of(primary.name) or "local")
    else:
        primary = p
        size = p.stat().st_size
        mid = model_id.strip() or f"strata-local/{p.stem}"
        quant = "Strata" if p.suffix.lower() == ".strata" else (models._quant_of(p.name) or "local")
        if copy_file:
            dest_dir = model_dir(mid)
            dest_dir.mkdir(parents=True, exist_ok=True)
            target = dest_dir / p.name
            if p.resolve() != target.resolve():
                shutil.copy2(p, target)
            ext_path = ""
        else:
            ext_path = str(p.resolve())

    entry = upsert_registry(
        mid,
        primaryFile=primary.name,
        ggufFile=primary.name,
        externalPath=ext_path,
        sizeBytes=size,
        sizeGb=round(size / (1024**3), 2),
        quant=quant,
        source="local-import",
        status="downloaded",
    )
    return local_model_info(entry)


def _next_port() -> int:
    used = {int(i.get("port") or 0) for i in load_deployed().get("instances", [])}
    port = STRATA_PORT_BASE
    while port in used:
        port += 1
    return port


def _find_listening_pid(port: int) -> int:
    if not port or sys.platform != "win32":
        return 0
    try:
        out = subprocess.check_output(
            [
                "powershell.exe",
                "-NoProfile",
                "-Command",
                f"(Get-NetTCPConnection -LocalPort {int(port)} -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty OwningProcess)",
            ],
            stderr=subprocess.DEVNULL,
            text=True,
            timeout=6,
            creationflags=_no_window(),
        )
        n = int((out or "").strip() or "0")
        return n if n > 0 else 0
    except Exception:
        return 0


def _tcp_port_open(port: int, timeout: float = 0.25) -> bool:
    """Fast loopback TCP check so closed ports don't stall urlopen on Windows."""
    if not port:
        return False
    try:
        with socket.create_connection(("127.0.0.1", int(port)), timeout=timeout):
            return True
    except OSError:
        return False


def _http_models_list(port: int, timeout: float = 1.5) -> list[str] | None:
    if not port or not _tcp_port_open(port, timeout=min(0.25, timeout)):
        return None
    try:
        req = urllib.request.Request(f"http://127.0.0.1:{int(port)}/v1/models")
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            if not (200 <= int(resp.status) < 300):
                return None
            data = json.loads(resp.read().decode("utf-8", "ignore"))
            ids = [str(x.get("id") or "") for x in (data.get("data") or []) if isinstance(x, dict) and x.get("id")]
            return ids
    except Exception:
        return None


def _http_health(port: int, timeout: float = 1.0) -> bool:
    if not port or not _tcp_port_open(port, timeout=min(0.25, timeout)):
        return False
    try:
        req = urllib.request.Request(f"http://127.0.0.1:{int(port)}/health")
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            if 200 <= int(resp.status) < 300:
                return True
    except Exception:
        pass
    return _http_models_list(port, timeout=timeout) is not None


def _instance_healthy(inst: dict[str, Any]) -> bool:
    port = int(inst.get("port") or 0)
    pid = int(inst.get("pid") or 0)
    if port and _http_health(port):
        return True
    if pid and models._is_alive(pid):
        return True
    return False


def refresh_deployed_status() -> list[dict[str, Any]]:
    deployed = load_deployed()
    changed = False
    for inst in deployed.get("instances", []):
        if inst.get("status") not in ("running", "starting"):
            continue
        port = int(inst.get("port") or 0)
        if inst.get("status") == "starting" and not (port and _tcp_port_open(port, 0.15)):
            if models._is_alive(int(inst.get("pid") or 0)):
                continue
        if port and _http_health(port):
            if inst.get("status") != "running":
                inst["status"] = "running"
                inst.pop("error", None)
                changed = True
            if not inst.get("upstreamModel"):
                mids = _http_models_list(port)
                if mids:
                    inst["upstreamModel"] = mids[0]
                    changed = True
            continue
        if inst.get("status") == "starting" and models._is_alive(int(inst.get("pid") or 0)):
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


def _detect_qwen4_ple(target: Path) -> str:
    """Detect whether Qwen4-35B-A3B model dir holds Q4 or Q8 PLE GGUF on disk."""
    search_dir = target if target.is_dir() else target.parent
    if not search_dir.is_dir():
        return ""
    try:
        names = [
            p.name.lower()
            for p in search_dir.iterdir()
            if p.is_file() and p.suffix.lower() == ".gguf"
        ]
    except OSError:
        return ""
    has_q4 = any("ple-q4" in n for n in names)
    has_q8 = any("ple-q8" in n for n in names)
    if has_q4 and not has_q8:
        return "q4"
    if has_q8 and not has_q4:
        return "q8"
    return ""


_QWEN4_TOKENIZER_FILES = (
    "tokenizer.json",
    "tokenizer_config.json",
    "chat_template.jinja",
    "generation_config.json",
)


def _ensure_qwen4_tokenizer_files(local_target: Path, entry: dict[str, Any]) -> None:
    """Self-heal missing Qwen4 tokenizer companion files (e.g. chat_template.jinja) from China mirrors."""
    search_dir = local_target if local_target.is_dir() else local_target.parent
    if not search_dir.is_dir():
        return

    missing: list[str] = []
    for name in _QWEN4_TOKENIZER_FILES:
        direct = search_dir / name
        nested = search_dir / "tokenizer" / name
        if (direct.is_file() and direct.stat().st_size > 0) or (nested.is_file() and nested.stat().st_size > 0):
            continue
        missing.append(name)

    if not missing:
        return

    ms_repo = str(entry.get("msRepo") or "strata-engine/Qwen4-35B-A3B-Strata").strip()
    hf_repo = str(entry.get("hfRepo") or "strata-engine/Qwen4-35B-A3B-Strata").strip()
    ms_ep = str(os.environ.get("MODELSCOPE_ENDPOINT") or "https://www.modelscope.cn").strip().rstrip("/")
    hf_ep = str(os.environ.get("HF_ENDPOINT") or "https://hf-mirror.com").strip().rstrip("/")

    with httpx.Client(timeout=httpx.Timeout(20.0, connect=6.0), follow_redirects=True) as client:
        for name in missing:
            urls = [
                f"{ms_ep}/models/{ms_repo}/resolve/master/tokenizer/{name}",
                f"{hf_ep}/{hf_repo}/resolve/main/tokenizer/{name}",
                f"https://huggingface.co/{hf_repo}/resolve/main/tokenizer/{name}",
            ]
            for url in urls:
                try:
                    r = client.get(url, headers={"User-Agent": "MTNode-Strata-Tokenizer/1.0"})
                    if r.status_code != 200:
                        continue
                    ctype = (r.headers.get("content-type") or "").lower()
                    body = r.content
                    if not body or "text/html" in ctype:
                        continue
                    if body.lstrip()[:15].lower().startswith((b"<!doctype html", b"<html")):
                        continue
                    if name.endswith(".json"):
                        json.loads(body)
                    dst = search_dir / name
                    tmp = search_dir / f".{name}.{os.getpid()}.tmp"
                    tmp.write_bytes(body)
                    os.replace(str(tmp), str(dst))
                    _log(f"auto-fetched missing Qwen4 tokenizer file: {name}")
                    break
                except Exception as e:
                    _log(f"fetch tokenizer {name} failed from {url}: {str(e)[:100]}")


def _purge_broken_install_configs() -> None:
    """Remove stale Strata install configs whose converted tokenizer/vocab.json is missing so launch regenerates it."""
    if not STRATA_INSTALL_DIR.is_dir():
        return
    for p in STRATA_INSTALL_DIR.glob("strata-*.json"):
        try:
            cfg = json.loads(p.read_text(encoding="utf-8-sig"))
        except Exception:
            continue
        if not isinstance(cfg, dict):
            continue
        tok = str(cfg.get("tokenizer") or "").strip()
        if tok and not (Path(tok) / "vocab.json").is_file():
            try:
                p.unlink(missing_ok=True)
                _log(f"removed broken strata config missing tokenizer vocab.json: {p.name}")
            except OSError:
                pass


def _reuse_instance(model_id: str) -> dict[str, Any] | None:
    for inst in load_deployed().get("instances", []):
        if inst.get("modelId") != model_id:
            continue
        if inst.get("status") not in ("running", "starting"):
            continue
        if not _instance_healthy(inst):
            continue
        return {"ok": True, "reused": True, **inst}
    return None


def deploy_model(
    model_id: str,
    manager_port: int = 8765,
    config_override: dict[str, Any] | None = None,
) -> dict[str, Any]:
    with BACKEND_LOCK:
        # Mutual exclusion: always stop llama.cpp and any other running Strata model first.
        models.stop_all(clear_want=False)
        set_active_backend("strata")

        entry = next((m for m in load_registry() if m.get("id") == model_id), None)
        if not entry:
            return {"ok": False, "error": "not_found"}

        if not is_installed():
            return {
                "ok": False,
                "error": "strata_not_installed: Strata 运行时尚未安装，请先点击顶部「安装 Strata 运行时」",
            }

        cmd = strata_cmd_path()
        if not cmd:
            return {"ok": False, "error": "strata_not_installed: 未找到 strata 可执行文件"}

        if config_override:
            cfg = save_model_config(model_id, config_override)
        else:
            cfg = get_model_config(model_id)

        reused = _reuse_instance(model_id)
        if reused and not config_override:
            return reused
        stop_all()

        port = _next_port()
        served_name = models.served_name_of(model_id)
        feed_url = f"http://127.0.0.1:{int(manager_port)}/api/strata/feed/strata-feed.json"
        args: list[str] = [
            str(cmd),
            "launch",
            "--port",
            str(port),
            "--access",
            "local",
            "--no-api-key",
            "--data-dir",
            str(STRATA_ROOT),
            "--yes",
            "--no-tui",
            "--restart",
            "--feed",
            feed_url,
        ]

        fam_raw = str(entry.get("strataFamily") or "").strip()
        fam = _LEGACY_FAMILY_ALIASES.get(fam_raw, fam_raw)
        s_model = str(entry.get("strataModel") or "").strip()
        mdir = model_dir(model_id)
        ext_path = str(entry.get("externalPath") or "").strip()
        local_target = Path(ext_path) if ext_path and Path(ext_path).exists() else mdir

        if fam == "qwen4-35b-a3b" and local_target.exists():
            _ensure_qwen4_tokenizer_files(local_target, entry)
        _purge_broken_install_configs()

        if fam and s_model:
            args.extend(["--family", fam, "--model", s_model])
        if local_target.exists():
            # Pass folder (or single file) so Strata adopts already-downloaded China-mirror weights.
            if local_target.is_dir():
                model_files = [
                    p for p in local_target.iterdir()
                    if p.is_file() and p.suffix.lower() in (".gguf", ".strata")
                ]
                if model_files:
                    args.extend(["--model-path", str(local_target)])
            else:
                args.extend(["--model-path", str(local_target)])

        ctx_size = int(cfg.get("ctxSize") or 0)
        if ctx_size > 0:
            args.extend(["--context", str(ctx_size)])

        kv_type = str(cfg.get("kvCacheType") or "").strip().lower()
        if kv_type in ("int8", "q4_0", "k8v4", "k8v8", "fp16", "fp8"):
            args.extend(["--kv", kv_type])

        vision = str(cfg.get("vision") or "auto").strip().lower()
        if vision in ("off", "on", "gpu", "cpu"):
            args.extend(["--vision", vision])

        parallel = int(cfg.get("parallel") or 0)
        if parallel > 0:
            args.extend(["--parallel", str(parallel)])

        extra = str(cfg.get("extraArgs") or "").strip()
        extra_tokens: list[str] = []
        if extra:
            try:
                extra_tokens = shlex.split(extra)
            except Exception:
                extra_tokens = []

        detected_ple = ""
        if fam == "qwen4-35b-a3b" and "--ple" not in extra_tokens:
            detected_ple = _detect_qwen4_ple(local_target)
            if detected_ple:
                args.extend(["--ple", detected_ple])

        if extra_tokens:
            args.extend(extra_tokens)

        log_dir = models.ROOT / "logs"
        log_dir.mkdir(parents=True, exist_ok=True)
        log_file = log_dir / f"strata-{port}.log"
        _log(f"deploy {model_id} port={port} family={fam or '-'} model={s_model or '-'} ple={detected_ple or '-'}")

        flags = 0
        if sys.platform == "win32":
            flags = subprocess.CREATE_NEW_PROCESS_GROUP | _no_window()

        with _DEPLOY_LOCK:
            log_fp = open(log_file, "wb")
            try:
                proc = subprocess.Popen(
                    args,
                    cwd=str(STRATA_ROOT),
                    env=strata_env(manager_port),
                    stdout=log_fp,
                    stderr=subprocess.STDOUT,
                    creationflags=flags,
                )
            finally:
                log_fp.close()
            inst = {
                "modelId": model_id,
                "servedName": served_name,
                "backend": "strata",
                "port": port,
                "pid": proc.pid,
                "ctxSize": ctx_size,
                "status": "starting",
                "startedAt": time.time(),
                "lastUsedAt": time.time(),
                "kind": entry.get("kind") or "llm",
            }
            save_deployed({"instances": [inst]})

        def _wait_ready() -> None:
            # First-time Strata launch may download the GPU engine package via China proxy (up to 15m).
            deadline = time.time() + 900
            ready_ok = False
            exit_seen_at: float | None = None
            while time.time() < deadline:
                if _http_health(port):
                    ready_ok = True
                    break
                rc = proc.poll()
                if rc is not None:
                    if rc != 0:
                        inst["status"] = "failed"
                        inst["error"] = models._tail_log_error(log_file) or f"strata_launch_exit_{rc}"
                        break
                    # `strata launch --no-tui` exits 0 after launching the background server;
                    # give the background HTTP server a brief grace window to answer /health.
                    if exit_seen_at is None:
                        exit_seen_at = time.time()
                    elif time.time() - exit_seen_at > 20.0:
                        inst["status"] = "failed"
                        inst["error"] = models._tail_log_error(log_file) or "strata_server_unreachable"
                        break
                time.sleep(2)
            else:
                if inst.get("status") == "starting":
                    inst["status"] = "failed"
                    inst["error"] = "strata_start_timeout"

            if ready_ok:
                srv_pid = _find_listening_pid(port)
                if srv_pid:
                    inst["pid"] = srv_pid
                mids = _http_models_list(port)
                if mids:
                    inst["upstreamModel"] = mids[0]
                inst["status"] = "running"
                inst.pop("error", None)
                _mark_provider_dirty(model_id)
                _log(f"deploy {model_id} -> running on :{port} (upstream={inst.get('upstreamModel', '')})")
            else:
                _log(f"deploy {model_id} failed: {inst.get('error')}; see {log_file}")

            d = load_deployed()
            for i, x in enumerate(d.get("instances", [])):
                if x.get("modelId") == model_id:
                    d["instances"][i] = inst
            save_deployed(d)

        threading.Thread(target=_wait_ready, daemon=True, name=f"strata-wait-{port}").start()
        return {"ok": True, **inst}


def stop_model(model_id: str, forget: bool = True) -> dict[str, Any]:
    deployed = load_deployed()
    found = None
    for inst in deployed.get("instances", []):
        if inst.get("modelId") == model_id:
            found = inst
            break
    if not found:
        return {"ok": True, "stopped": False}

    port = int(found.get("port") or 0)
    cmd = strata_cmd_path()
    if cmd and cmd.is_file():
        try:
            subprocess.run(
                [str(cmd), "launch", "--stop"],
                cwd=str(STRATA_ROOT),
                env=strata_env(),
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=15,
                creationflags=_no_window(),
            )
        except Exception:
            pass

    pid = int(found.get("pid") or 0)
    if pid:
        models._kill_pid(pid)
    listen_pid = _find_listening_pid(port)
    if listen_pid:
        models._kill_pid(listen_pid)

    instances = [i for i in deployed.get("instances", []) if i.get("modelId") != model_id]
    save_deployed({"instances": instances})
    _mark_provider_dirty(model_id)
    _log(f"stopped {model_id}")
    return {"ok": True, "stopped": True}


def stop_all() -> None:
    for inst in list(load_deployed().get("instances", [])):
        mid = str(inst.get("modelId") or "").strip()
        if mid:
            stop_model(mid)


def delete_model(model_id: str) -> dict[str, Any]:
    stop_model(model_id)
    mdir = model_dir(model_id)
    if mdir.exists():
        shutil.rmtree(mdir, ignore_errors=True)
    items = [m for m in load_registry() if m.get("id") != model_id]
    save_registry(items)
    _mark_provider_dirty(model_id)
    _log(f"deleted {model_id}")
    return {"ok": True, "id": model_id}


def status_summary() -> dict[str, Any]:
    inst_state = get_install_state()
    running_cnt = sum(
        1 for i in load_deployed().get("instances", [])
        if i.get("status") in ("running", "starting")
    )
    return {
        "installed": inst_state["installed"],
        "version": inst_state.get("version") or "",
        "installing": bool(inst_state.get("installing")),
        "installState": inst_state,
        "runningCount": running_cnt,
        "rootDir": str(STRATA_ROOT),
        "modelsDir": str(STRATA_MODELS_DIR),
    }
