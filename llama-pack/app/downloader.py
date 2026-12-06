"""Resumable, pausable, cancellable China-first GGUF download manager."""
from __future__ import annotations

import json
import os
import threading
import time
import uuid
from pathlib import Path
from typing import Any
from urllib.parse import quote

import httpx

from app import models, strata_backend
from app.console_log import log_line

MODELSCOPE_BASE = "https://www.modelscope.cn"
HF_MIRROR = os.environ.get("HF_ENDPOINT", "https://hf-mirror.com").rstrip("/")
HF_OFFICIAL = "https://huggingface.co"

# 下载任务落盘：进程重启后未完成的任务仍留在列表里（断点由 .part 保留，可直接续传）
TASKS_PATH = models.ROOT / ".downloads.json"
# 需要跨重启保留的状态；已结束（completed / cancelled）的不再写盘
KEEP_STATUSES = ("queued", "downloading", "verifying", "paused", "failed")


def _log(msg: str) -> None:
    log_line(f"[download] {msg}")


class _PauseRequested(Exception):
    pass


class _CancelRequested(Exception):
    pass


def _build_url_candidates(
    ms_repo: str,
    hf_repo: str,
    rel_path: str,
    preferred_source: str = "auto",
) -> list[tuple[str, str]]:
    """Build ordered (source_tag, url) list prioritizing China-fast mirrors."""
    enc = quote(rel_path.lstrip("/"), safe="/")
    ms_url = ("modelscope", f"{MODELSCOPE_BASE}/models/{ms_repo}/resolve/master/{enc}") if ms_repo else None
    hfm_url = ("hf-mirror", f"{HF_MIRROR}/{hf_repo}/resolve/main/{enc}") if hf_repo else None
    hf_url = ("huggingface", f"{HF_OFFICIAL}/{hf_repo}/resolve/main/{enc}") if hf_repo else None

    if preferred_source in ("hf", "hf-mirror"):
        chain = [hfm_url, ms_url, hf_url]
    elif preferred_source == "huggingface":
        chain = [hf_url, hfm_url, ms_url]
    else:
        chain = [ms_url, hfm_url, hf_url]
    return [x for x in chain if x is not None]


def _mark_provider_dirty(model_id: str) -> None:
    """Notify MTNode main process immediately via .provider-dirty.json when a download finishes."""
    try:
        llama_data = str(os.environ.get("MTNODE_LLAMA_DATA") or "").strip()
        if not llama_data:
            return
        mtnode_data = Path(llama_data).parent
        dirty_file = mtnode_data / ".provider-dirty.json"
        payload = json.dumps(
            {"at": int(time.time() * 1000), "by": "downloader", "modelId": model_id},
            ensure_ascii=False,
        )
        tmp = dirty_file.with_name(f".provider-dirty.json.tmp{os.getpid()}")
        tmp.write_text(payload, encoding="utf-8")
        os.replace(str(tmp), str(dirty_file))
    except Exception:
        pass


class DownloadManager:
    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._tasks: dict[str, dict[str, Any]] = self._load_tasks()
        self._controls: dict[str, dict[str, threading.Event]] = {}

    def _load_tasks(self) -> dict[str, dict[str, Any]]:
        """Restore unfinished tasks from disk; anything mid-flight comes back as paused."""
        try:
            raw = json.loads(TASKS_PATH.read_text(encoding="utf-8"))
        except Exception:
            return {}
        if not isinstance(raw, list):
            return {}
        tasks: dict[str, dict[str, Any]] = {}
        for item in raw:
            if not isinstance(item, dict):
                continue
            tid = str(item.get("id") or "").strip()
            if not tid or not item.get("modelId"):
                continue
            if item.get("status") not in KEEP_STATUSES:
                continue
            if item["status"] in ("queued", "downloading", "verifying"):
                item["status"] = "paused"
                item["message"] = "应用重启，下载已中断 · 断点已保留，点「继续下载」即可续传"
            item["speedBps"] = 0
            item["etaSec"] = None
            item.update(self._local_progress(item))
            tasks[tid] = item
        return tasks

    def _dest_dir_for_task(self, task: dict[str, Any]) -> Path:
        if str(task.get("backend") or "").strip().lower() == "strata":
            return strata_backend.model_dir(task["modelId"])
        return models.model_dir(task["modelId"])

    def _local_progress(self, task: dict[str, Any]) -> dict[str, Any]:
        """Recount progress from finished files and .part leftovers on disk."""
        try:
            dest_dir = self._dest_dir_for_task(task)
        except Exception:
            return {}
        received = 0
        for rel in task.get("files") or []:
            name = str(rel).rsplit("/", 1)[-1]
            for p in (dest_dir / name, dest_dir / f"{name}.part"):
                try:
                    if p.is_file():
                        received += p.stat().st_size
                except OSError:
                    pass
        if received <= 0:
            return {}
        total = max(int(task.get("total") or 0), received)
        return {"received": received, "total": total, "pct": round(min(99.9, received / total * 100.0), 1)}

    def _save(self) -> None:
        try:
            with self._lock:
                items = [
                    dict(v)
                    for v in self._tasks.values()
                    if v.get("status") in KEEP_STATUSES
                ]
            tmp = TASKS_PATH.with_name(f".downloads.json.tmp{os.getpid()}")
            tmp.write_text(json.dumps(items, ensure_ascii=False), encoding="utf-8")
            os.replace(str(tmp), str(TASKS_PATH))
        except Exception:
            pass

    def list_tasks(self) -> list[dict[str, Any]]:
        with self._lock:
            items = [dict(v) for v in self._tasks.values()]
        items.sort(key=lambda x: float(x.get("startedAt") or 0), reverse=True)
        return items

    def get_task(self, task_id: str) -> dict[str, Any] | None:
        with self._lock:
            t = self._tasks.get(task_id)
            return dict(t) if t else None

    def find_active_by_model(self, model_id: str, file_name: str = "") -> dict[str, Any] | None:
        with self._lock:
            for t in self._tasks.values():
                if t.get("status") in ("queued", "downloading", "paused", "verifying"):
                    if t.get("modelId") == model_id or (file_name and t.get("ggufFile") == file_name):
                        return dict(t)
        return None

    def _update(self, task_id: str, **fields: Any) -> None:
        with self._lock:
            t = self._tasks.get(task_id)
            if not t:
                return
            t.update(fields)
            t["updatedAt"] = time.time()

    def start(
        self,
        *,
        model_id: str,
        ms_repo: str = "",
        hf_repo: str = "",
        files: list[str] | None = None,
        gguf_file: str = "",
        quant: str = "",
        total_bytes: int = 0,
        preferred_source: str = "auto",
        kind: str = "llm",
        pipeline_tag: str = "",
        backend: str = "llama.cpp",
        strata_family: str = "",
        strata_model: str = "",
        wait: bool = False,
    ) -> dict[str, Any]:
        mid = str(model_id or "").strip()
        if not mid:
            return {"ok": False, "error": "modelId_required"}
        backend_norm = "strata" if str(backend or "").strip().lower() == "strata" else "llama.cpp"
        file_list = [str(f).strip() for f in (files or []) if str(f).strip()]
        if not file_list and gguf_file:
            file_list = [str(gguf_file).strip()]
        if not file_list and backend_norm != "strata":
            # Resolve automatically via models._pick_gguf_file or ModelScope
            picked = models._pick_gguf_file(hf_repo or mid)
            if picked and picked.get("file"):
                file_list = [picked["file"]]
                if not quant:
                    quant = picked.get("quant") or ""
        if not file_list:
            return {"ok": False, "error": "no_gguf_source"}

        primary_rel = file_list[0]
        primary_name = primary_rel.rsplit("/", 1)[-1]

        # If already downloading/paused same file, return existing task
        existing = self.find_active_by_model(mid, primary_name)
        if existing:
            return {"ok": True, "task": existing, "reused": True}

        # Determine registry id: keep clean repo id if repo has no other quant, else repo:quant
        if backend_norm == "strata":
            reg_id = f"{mid}:{quant}" if quant else mid
        else:
            reg_id = mid
            existing_reg = models.load_registry()
            same_repo_other_file = next(
                (m for m in existing_reg if m.get("id") == mid and m.get("ggufFile") and m.get("ggufFile") != primary_name),
                None,
            )
            if same_repo_other_file and quant:
                reg_id = f"{mid}:{quant}"

        task_id = uuid.uuid4().hex[:12]
        now = time.time()
        task = {
            "id": task_id,
            "modelId": reg_id,
            "repoId": mid,
            "displayName": mid.split("/")[-1],
            "backend": backend_norm,
            "strataFamily": strata_family,
            "strataModel": strata_model or quant,
            "msRepo": ms_repo or mid,
            "hfRepo": hf_repo or mid,
            "ggufFile": primary_name,
            "files": file_list,
            "quant": quant,
            "preferredSource": preferred_source or "auto",
            "source": "",
            "sourceHost": "",
            "kind": kind or "llm",
            "pipelineTag": pipeline_tag or "",
            "status": "queued",
            "pct": 0.0,
            "received": 0,
            "total": int(total_bytes or 0),
            "speedBps": 0,
            "etaSec": None,
            "message": "准备下载…",
            "error": "",
            "startedAt": now,
            "updatedAt": now,
            "completedAt": None,
        }
        ctrl = {"pause": threading.Event(), "cancel": threading.Event(), "done": threading.Event()}
        with self._lock:
            self._tasks[task_id] = task
            self._controls[task_id] = ctrl
        self._save()

        t = threading.Thread(target=self._run_task, args=(task_id,), daemon=True, name=f"dl-{task_id}")
        t.start()
        if wait:
            ctrl["done"].wait()
        return {"ok": True, "task": self.get_task(task_id)}

    def pause(self, task_id: str) -> dict[str, Any]:
        with self._lock:
            t = self._tasks.get(task_id)
            ctrl = self._controls.get(task_id)
            if not t or not ctrl:
                return {"ok": False, "error": "task_not_found"}
            if t["status"] not in ("queued", "downloading"):
                return {"ok": False, "error": f"cannot_pause_{t['status']}"}
            ctrl["pause"].set()
            t["message"] = "正在暂停…"
        return {"ok": True, "task": self.get_task(task_id)}

    def resume(self, task_id: str) -> dict[str, Any]:
        with self._lock:
            t = self._tasks.get(task_id)
            ctrl = self._controls.get(task_id)
            if not t:
                return {"ok": False, "error": "task_not_found"}
            if t["status"] not in ("paused", "failed"):
                return {"ok": False, "error": f"cannot_resume_{t['status']}"}
            ctrl = {"pause": threading.Event(), "cancel": threading.Event(), "done": threading.Event()}
            self._controls[task_id] = ctrl
            t["status"] = "queued"
            t["error"] = ""
            t["message"] = "准备继续下载…"
            t["updatedAt"] = time.time()
        self._save()
        th = threading.Thread(target=self._run_task, args=(task_id,), daemon=True, name=f"dl-{task_id}")
        th.start()
        return {"ok": True, "task": self.get_task(task_id)}

    def cancel(self, task_id: str) -> dict[str, Any]:
        with self._lock:
            t = self._tasks.get(task_id)
            ctrl = self._controls.get(task_id)
            if not t:
                return {"ok": False, "error": "task_not_found"}
            if ctrl:
                ctrl["cancel"].set()
            if t["status"] in ("paused", "failed", "queued"):
                self._cleanup_partials(t)
                t["status"] = "cancelled"
                t["speedBps"] = 0
                t["etaSec"] = None
                t["message"] = "已取消"
                t["updatedAt"] = time.time()
                if ctrl:
                    ctrl["done"].set()
            else:
                t["message"] = "正在取消…"
        self._save()
        return {"ok": True, "task": self.get_task(task_id)}

    def dismiss(self, task_id: str) -> dict[str, Any]:
        with self._lock:
            t = self._tasks.get(task_id)
            if not t:
                return {"ok": False, "error": "task_not_found"}
            if t["status"] in ("queued", "downloading", "verifying"):
                return {"ok": False, "error": "task_active"}
            self._tasks.pop(task_id, None)
            self._controls.pop(task_id, None)
        self._save()
        return {"ok": True}

    def _cleanup_partials(self, task: dict[str, Any]) -> None:
        dest_dir = self._dest_dir_for_task(task)
        for rel in task.get("files") or []:
            name = rel.rsplit("/", 1)[-1]
            for suffix in (".part",):
                p = dest_dir / f"{name}{suffix}"
                try:
                    if p.exists():
                        p.unlink()
                except OSError:
                    pass

    def _probe_total(self, client: httpx.Client, url: str) -> int:
        try:
            r = client.get(url, headers={"Range": "bytes=0-0"}, timeout=15.0)
            cr = r.headers.get("content-range") or ""
            if "/" in cr:
                val = int(cr.rsplit("/", 1)[-1].strip())
                if val > 0:
                    return val
            cl = int(r.headers.get("content-length") or 0)
            if r.status_code == 200 and cl > 0:
                return cl
        except Exception:
            pass
        return 0

    def _download_single_file(
        self,
        task_id: str,
        ctrl: dict[str, threading.Event],
        dest_dir: Path,
        rel_path: str,
        candidates: list[tuple[str, str]],
        prior_received: int,
        known_total: int,
    ) -> tuple[Path, int, str]:
        fname = rel_path.rsplit("/", 1)[-1]
        final_path = dest_dir / fname
        part_path = dest_dir / f"{fname}.part"

        min_size = 1 if fname.lower().endswith((".json", ".jinja", ".txt")) else 1024
        if final_path.is_file() and final_path.stat().st_size >= min_size:
            sz = final_path.stat().st_size
            return final_path, sz, "local"

        last_err = ""
        timeout = httpx.Timeout(45.0, connect=12.0, read=45.0)
        with httpx.Client(timeout=timeout, follow_redirects=True) as client:
            for src_tag, url in candidates:
                if ctrl["cancel"].is_set():
                    raise _CancelRequested()
                if ctrl["pause"].is_set():
                    raise _PauseRequested()

                host = url.split("/")[2] if "://" in url else src_tag
                self._update(
                    task_id,
                    status="downloading",
                    source=src_tag,
                    sourceHost=host,
                    message=f"正在从 {host} 下载 {fname}…",
                )
                try:
                    existing = part_path.stat().st_size if part_path.is_file() else 0
                    file_total = self._probe_total(client, url)
                    if file_total > 0 and known_total <= 0:
                        known_total = prior_received + file_total
                        self._update(task_id, total=known_total)

                    if file_total > 0 and existing == file_total:
                        os.replace(str(part_path), str(final_path))
                        return final_path, file_total, src_tag
                    if file_total > 0 and existing > file_total:
                        part_path.unlink(missing_ok=True)
                        existing = 0

                    headers = {"User-Agent": "MTNode-LocalLLM/2.1"}
                    if existing > 0:
                        headers["Range"] = f"bytes={existing}-"

                    with client.stream("GET", url, headers=headers) as resp:
                        if resp.status_code == 416 and file_total > 0 and existing >= file_total:
                            os.replace(str(part_path), str(final_path))
                            return final_path, file_total, src_tag
                        resp.raise_for_status()
                        if resp.status_code == 200:
                            # Server ignored Range: start clean
                            existing = 0
                            cl = int(resp.headers.get("content-length") or 0)
                            if cl > 0:
                                file_total = cl
                                if known_total <= 0:
                                    known_total = prior_received + file_total
                                    self._update(task_id, total=known_total)
                        elif resp.status_code == 206:
                            cr = resp.headers.get("content-range") or ""
                            if "/" in cr:
                                try:
                                    cr_tot = int(cr.rsplit("/", 1)[-1].strip())
                                    if cr_tot > 0:
                                        file_total = cr_tot
                                except ValueError:
                                    pass

                        mode = "ab" if existing > 0 and resp.status_code == 206 else "wb"
                        cur_file_bytes = existing if mode == "ab" else 0
                        ema_bps = 0.0
                        win_bytes = 0
                        win_start = time.time()
                        last_ui = 0.0

                        with open(part_path, mode) as fp:
                            for chunk in resp.iter_bytes(chunk_size=1024 * 512):
                                if ctrl["cancel"].is_set():
                                    raise _CancelRequested()
                                if ctrl["pause"].is_set():
                                    raise _PauseRequested()
                                if not chunk:
                                    continue
                                fp.write(chunk)
                                n = len(chunk)
                                cur_file_bytes += n
                                win_bytes += n

                                now = time.time()
                                dt = now - win_start
                                if dt >= 0.45:
                                    inst_bps = win_bytes / dt
                                    ema_bps = inst_bps if ema_bps <= 0 else (0.35 * inst_bps + 0.65 * ema_bps)
                                    win_bytes = 0
                                    win_start = now

                                if now - last_ui >= 0.4:
                                    last_ui = now
                                    tot_recv = prior_received + cur_file_bytes
                                    tot_all = max(known_total, prior_received + file_total)
                                    pct = round(min(99.9, (tot_recv / tot_all) * 100.0), 1) if tot_all > 0 else 0.0
                                    eta = int((tot_all - tot_recv) / ema_bps) if tot_all > tot_recv and ema_bps > 1024 else None
                                    self._update(
                                        task_id,
                                        received=tot_recv,
                                        total=tot_all,
                                        pct=pct,
                                        speedBps=int(ema_bps),
                                        etaSec=eta,
                                        message=f"正在从 {host} 下载 {fname}",
                                    )

                    # Verify completed file size
                    got = part_path.stat().st_size if part_path.is_file() else 0
                    if file_total > 0 and got != file_total:
                        raise RuntimeError(f"incomplete_file {got}/{file_total}")
                    if got < min_size:
                        raise RuntimeError("downloaded_file_too_small")
                    os.replace(str(part_path), str(final_path))
                    return final_path, got, src_tag

                except (_PauseRequested, _CancelRequested):
                    raise
                except Exception as e:
                    last_err = f"{src_tag}: {str(e)[:180]}"
                    _log(f"source failed ({last_err}) for {rel_path}")
                    continue

        raise RuntimeError(last_err or "all_mirrors_failed")

    def _run_task(self, task_id: str) -> None:
        with self._lock:
            task = self._tasks.get(task_id)
            ctrl = self._controls.get(task_id)
        if not task or not ctrl:
            return

        reg_id = task["modelId"]
        repo_id = task["repoId"]
        is_strata = str(task.get("backend") or "").strip().lower() == "strata"
        dest_dir = self._dest_dir_for_task(task)
        dest_dir.mkdir(parents=True, exist_ok=True)
        files = list(task.get("files") or [])

        try:
            prior_received = 0
            known_total = int(task.get("total") or 0)
            downloaded_paths: list[Path] = []
            used_source = ""

            for rel in files:
                cands = _build_url_candidates(
                    task["msRepo"],
                    task["hfRepo"],
                    rel,
                    task.get("preferredSource") or "auto",
                )
                fpath, fsize, src_tag = self._download_single_file(
                    task_id,
                    ctrl,
                    dest_dir,
                    rel,
                    cands,
                    prior_received,
                    known_total,
                )
                downloaded_paths.append(fpath)
                prior_received += fsize
                if src_tag != "local":
                    used_source = src_tag

            self._update(
                task_id,
                status="verifying",
                pct=99.5,
                speedBps=0,
                etaSec=0,
                message="正在校验模型文件头与配置…",
            )
            primary_path = downloaded_paths[0]
            if is_strata:
                suf = primary_path.suffix.lower()
                with open(primary_path, "rb") as fp:
                    head = fp.read(6)
                if suf == ".gguf" and head[:4] != b"GGUF":
                    raise RuntimeError("invalid_gguf_header")
                if suf == ".strata" and head[:6] != b"STRATA":
                    raise RuntimeError("invalid_strata_header")
                quant = task.get("quant") or models._quant_of(primary_path.name) or "Strata"
                entry = strata_backend.upsert_registry(
                    reg_id,
                    repoId=repo_id,
                    kind=task.get("kind") or "llm",
                    pipelineTag=task.get("pipelineTag") or "",
                    strataFamily=task.get("strataFamily") or "",
                    strataModel=task.get("strataModel") or quant,
                    msRepo=task.get("msRepo") or repo_id,
                    hfRepo=task.get("hfRepo") or repo_id,
                    primaryFile=primary_path.name,
                    ggufFile=primary_path.name,
                    files=[p.name for p in downloaded_paths],
                    sizeBytes=prior_received,
                    sizeGb=round(prior_received / (1024**3), 2),
                    quant=quant,
                    source=used_source or "local",
                    status="downloaded",
                )
                info_entry = strata_backend.local_model_info(entry)
            else:
                with open(primary_path, "rb") as fp:
                    magic = fp.read(4)
                if magic != b"GGUF":
                    raise RuntimeError("invalid_gguf_header")

                tpl_path = models._ensure_chat_template(reg_id, {"chat_template_repo": repo_id})
                quant = task.get("quant") or models._quant_of(primary_path.name)
                entry = models._upsert_registry(
                    reg_id,
                    repoId=repo_id,
                    kind=task.get("kind") or "llm",
                    pipelineTag=task.get("pipelineTag") or "",
                    ggufRepo=repo_id,
                    msRepo=task.get("msRepo") or repo_id,
                    hfRepo=task.get("hfRepo") or repo_id,
                    ggufFile=primary_path.name,
                    files=[p.name for p in downloaded_paths],
                    sizeBytes=prior_received,
                    sizeGb=round(prior_received / (1024**3), 2),
                    chatTemplate="",
                    chatTemplateFile=str(tpl_path) if tpl_path else "",
                    quant=quant,
                    source=used_source or "local",
                    status="downloaded",
                )
                info_entry = models.local_model_info(entry)

            _mark_provider_dirty(reg_id)
            _log(f"completed {reg_id} ({primary_path.name}, {prior_received} bytes) via {used_source}")
            self._update(
                task_id,
                status="completed",
                pct=100.0,
                received=prior_received,
                total=max(known_total, prior_received),
                speedBps=0,
                etaSec=0,
                completedAt=time.time(),
                message="下载完成 · 已登记到本地大模型",
                entry=info_entry,
            )
        except _PauseRequested:
            _log(f"paused {reg_id}")
            self._update(
                task_id,
                status="paused",
                speedBps=0,
                etaSec=None,
                message="已暂停（断点已保留，可随时继续）",
            )
        except _CancelRequested:
            _log(f"cancelled {reg_id}")
            self._cleanup_partials(task)
            self._update(
                task_id,
                status="cancelled",
                speedBps=0,
                etaSec=None,
                message="已取消并清理临时文件",
            )
        except Exception as e:
            err = str(e)[:280]
            _log(f"failed {reg_id}: {err}")
            self._update(
                task_id,
                status="failed",
                speedBps=0,
                etaSec=None,
                error=err,
                message=f"下载失败：{err}",
            )
        finally:
            ctrl["done"].set()
            self._save()


manager = DownloadManager()
