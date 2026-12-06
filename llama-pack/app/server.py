"""FastAPI management server + OpenAI-compatible proxy to llama-server."""
from __future__ import annotations

import asyncio
import json
import os
import secrets
import sys
import threading
import time
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

import httpx
import uvicorn
from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response, StreamingResponse
from pydantic import BaseModel

from app import catalog, downloader, explore, models, strata_backend, strata_catalog
from app.console_banner import show_service_banner
from app.console_log import log_line
from app.gpu import query_gpu, query_system_hardware

ROOT = Path(__file__).resolve().parent.parent
API_KEY_PATH = ROOT / ".api-key"
DEFAULT_PORT = int(os.environ.get("LLAMA_API_PORT", "8765"))


# 日志落点唯一真源在 app/console_log.py（启动横幅也写它）——服务器不再自己拼 .console.log 路径。
_log = log_line

# ── 后台增量（固化表自动补新）──────────────────────────────────────────────
# 为什么要有它：固化表是「首拉整页落盘冻结 + 只按时间拿增量」，没人点刷新就永远停在
# 上一次的日期，新模型要等用户手动刷新才看得到。这里在服务启动后延迟跑一轮增量，
# 之后每 6h 一轮；失败退避 30min；距上次成功不足 10min 直接跳过（与 _STORE_MIN_INTERVAL 同闸）。
# 硬约束：与 /health 完全解耦 —— 任务里任何异常只记日志，绝不冒泡（否则整个进程起不来）。
_AUTOSYNC_INITIAL_DELAY = 15.0        # 启动后先让界面把固化表画出来，再开始联网
_AUTOSYNC_INTERVAL = 6 * 3600.0       # 稳态间隔
_AUTOSYNC_RETRY = 30 * 60.0           # 失败退避


def _autosync_enabled() -> bool:
    raw = str(os.environ.get("LLAMA_CATALOG_AUTOSYNC", "1")).strip().lower()
    return raw not in ("0", "false", "off", "no")


async def _autosync_loop() -> None:
    delay = _AUTOSYNC_INITIAL_DELAY
    while True:
        await asyncio.sleep(delay)
        delay = _AUTOSYNC_INTERVAL
        try:
            if _refresh_running():
                continue
            # 与 /api/catalog 的「10 分钟免费期」同一口径（catalog._interval_fresh）：
            # 刚核过增量就不再打镜像。
            if catalog._interval_fresh(catalog._store_load()):
                _log("catalog autosync skipped (checked <10min ago)")
                continue
            await catalog.search_models(q="")
            st = catalog.sync_state()
            if st.get("phase") == "error":
                delay = _AUTOSYNC_RETRY
                _log("catalog autosync failed: " + str(st.get("error") or ""))
            else:
                _log(
                    "catalog autosync done: added={} count={}".format(
                        int(st.get("added") or 0), int(catalog.store_info().get("count") or 0)
                    )
                )
        except asyncio.CancelledError:
            raise
        except Exception as e:  # 只记录，绝不抛出（与 /health 解耦）
            delay = _AUTOSYNC_RETRY
            _log("catalog autosync error: " + str(e))


async def _idle_unload_loop() -> None:
    while True:
        await asyncio.sleep(30.0)
        try:
            now = time.time()
            for inst in list(models.load_deployed().get("instances", [])):
                if inst.get("status") != "running":
                    continue
                mid = str(inst.get("modelId") or "").strip()
                if not mid:
                    continue
                cfg = models.get_model_config(mid)
                mins = int(cfg.get("idleUnloadMinutes") or 0)
                if mins <= 0:
                    continue
                last_used = float(inst.get("lastUsedAt") or inst.get("startedAt") or now)
                if now - last_used >= mins * 60:
                    _log(f"idle auto-unload {mid} after {mins}m")
                    await asyncio.to_thread(models.stop_model, mid, False)
            for inst in list(strata_backend.load_deployed().get("instances", [])):
                if inst.get("status") != "running":
                    continue
                mid = str(inst.get("modelId") or "").strip()
                if not mid:
                    continue
                cfg = strata_backend.get_model_config(mid)
                mins = int(cfg.get("idleUnloadMinutes") or 0)
                if mins <= 0:
                    continue
                last_used = float(inst.get("lastUsedAt") or inst.get("startedAt") or now)
                if now - last_used >= mins * 60:
                    _log(f"idle auto-unload strata {mid} after {mins}m")
                    await asyncio.to_thread(strata_backend.stop_model, mid, False)
        except asyncio.CancelledError:
            raise
        except Exception as e:
            _log("idle unload check error: " + str(e))


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    # Default idle: scan local registry only, do not auto-deploy.
    try:
        models.scan_existing_models()
    except Exception as e:
        _log("scan existing failed: " + str(e))
    try:
        strata_backend.scan_existing_models()
    except Exception as e:
        _log("scan strata existing failed: " + str(e))
    task: asyncio.Task | None = None
    if _autosync_enabled():
        task = asyncio.create_task(_autosync_loop(), name="catalog-autosync")
    else:
        _log("catalog autosync disabled (LLAMA_CATALOG_AUTOSYNC=0)")
    idle_task = asyncio.create_task(_idle_unload_loop(), name="idle-unload")
    try:
        yield
    finally:
        if task is not None:
            task.cancel()
        idle_task.cancel()


app = FastAPI(title="llama.cpp Local Manager", version="2.0.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


models.set_logger(_log)




def get_api_key() -> str:
    if API_KEY_PATH.exists():
        key = API_KEY_PATH.read_text(encoding="utf-8").strip()
        if key:
            return key
    key = "llama-" + secrets.token_urlsafe(24)
    API_KEY_PATH.write_text(key, encoding="utf-8")
    _log(f"generated api key {key[:12]}…")
    return key


def require_key(authorization: str | None, x_api_key: str | None = None) -> None:
    key = get_api_key()
    token = ""
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization[7:].strip()
    elif x_api_key:
        token = x_api_key.strip()
    if token != key:
        raise HTTPException(status_code=401, detail="invalid_api_key")


def _instance_for_model(model_name: str) -> dict[str, Any] | None:
    models.refresh_deployed_status()
    strata_backend.refresh_deployed_status()
    all_insts = [
        dict(i, backend="llama.cpp") for i in models.load_deployed().get("instances", [])
    ] + [
        dict(i, backend="strata") for i in strata_backend.load_deployed().get("instances", [])
    ]
    for inst in all_insts:
        if inst.get("servedName") == model_name or inst.get("modelId") == model_name:
            return inst
        mid = str(inst.get("modelId") or "")
        if mid.endswith("/" + model_name) or mid.split("/")[-1] == model_name:
            return inst
    return None


class DownloadBody(BaseModel):
    modelId: str
    kind: str = "llm"
    pipelineTag: str = ""
    ggufRepo: str = ""
    ggufFile: str = ""
    quant: str = ""


class DownloadStartBody(BaseModel):
    modelId: str
    msRepo: str = ""
    hfRepo: str = ""
    files: list[str] = []
    ggufFile: str = ""
    quant: str = ""
    totalBytes: int = 0
    preferredSource: str = "auto"
    kind: str = "llm"
    pipelineTag: str = ""
    backend: str = "llama.cpp"
    strataFamily: str = ""
    strataModel: str = ""


class DeployBody(BaseModel):
    modelId: str
    backend: str = ""
    config: dict[str, Any] | None = None


class BackendSelectBody(BaseModel):
    backend: str


class ImportLocalBody(BaseModel):
    filePath: str
    modelId: str = ""
    copyFile: bool = False
    backend: str = "llama.cpp"


class TestModelBody(BaseModel):
    modelId: str
    prompt: str = "请回复：已就绪"


@app.get("/api/health")
async def health():
    return {"ok": True, "ts": time.time(), "engine": strata_backend.get_active_backend()}


def _build_status_payload() -> dict[str, Any]:
    key = get_api_key()
    active = strata_backend.get_active_backend()
    llama_deployed = [dict(i, backend="llama.cpp") for i in models.refresh_deployed_status()]
    strata_deployed = [dict(i, backend="strata") for i in strata_backend.refresh_deployed_status()]
    deployed = strata_deployed + llama_deployed
    eng_devs = models.probe_engine_gpu_devices()
    hw = strata_backend.query_strata_hardware() if active == "strata" else query_system_hardware(models.MODELS_DIR)
    strata_sum = strata_backend.status_summary()
    backends = {
        "llama.cpp": {
            "installed": True,
            "gpuReady": bool(eng_devs),
            "runningCount": sum(1 for i in llama_deployed if i.get("status") in ("running", "starting")),
        },
        "strata": strata_sum,
    }
    return {
        "ok": True,
        "apiBase": f"http://127.0.0.1:{DEFAULT_PORT}/v1",
        "manageBase": f"http://127.0.0.1:{DEFAULT_PORT}",
        "apiKey": key,
        "port": DEFAULT_PORT,
        # 本进程的脚手架根目录（MTNode 插件用它认出「端口上跑的是不是我自己配置的那一份」：
        # 不一致时不静默复用，插件卡片会出告警让用户选，见 llama/main-llama.js 的 llamaRootState）
        "installRoot": str(ROOT),
        "deployed": deployed,
        "deployedModels": models.deployed_model_names() + strata_backend.deployed_model_names(),
        "downloads": models.list_downloads(),
        "gpu": hw.get("gpu") or query_gpu(),
        "engineDevices": eng_devs,
        "gpuReady": bool(eng_devs),
        "hardware": hw,
        "allocatedVramGb": models._allocated_vram_gb(),
        "engine": active,
        "activeBackend": active,
        "backends": backends,
    }


def _build_backend_info_payload() -> dict[str, Any]:
    active = strata_backend.get_active_backend()
    eng_devs = models.probe_engine_gpu_devices()
    llama_deployed = models.refresh_deployed_status()
    return {
        "ok": True,
        "activeBackend": active,
        "backends": {
            "llama.cpp": {
                "installed": True,
                "gpuReady": bool(eng_devs),
                "runningCount": sum(1 for i in llama_deployed if i.get("status") in ("running", "starting")),
            },
            "strata": strata_backend.status_summary(),
        },
    }


@app.get("/api/status")
async def status():
    return await asyncio.to_thread(_build_status_payload)


@app.get("/api/backend")
async def get_backend_info():
    return await asyncio.to_thread(_build_backend_info_payload)


@app.post("/api/backend/select")
async def select_backend_api(body: BackendSelectBody, authorization: str | None = Header(None)):
    require_key(authorization)
    res = await asyncio.to_thread(strata_backend.select_backend, body.backend)
    if not res.get("ok"):
        raise HTTPException(status_code=400, detail=str(res.get("error") or "select_backend_failed"))
    return res


@app.get("/api/strata/status")
async def strata_status_api():
    summary = await asyncio.to_thread(strata_backend.status_summary)
    return {"ok": True, **summary}


@app.post("/api/strata/install")
async def strata_install_api(authorization: str | None = Header(None)):
    require_key(authorization)
    return strata_backend.start_install(DEFAULT_PORT)


@app.post("/api/strata/install/cancel")
async def strata_install_cancel_api(authorization: str | None = Header(None)):
    require_key(authorization)
    return strata_backend.cancel_install()


_STRATA_FEED_CACHE: dict[str, tuple[float, int, dict[str, str], bytes]] = {}
_STRATA_FEED_CACHE_TTL = 300.0
_STRATA_FEED_CACHE_MAX_BYTES = 2 * 1024 * 1024
_CACHEABLE_FEED_SUFFIXES = (
    "/strata-feed.json",
    "/strata-feed.json.sig",
    "/strata-feed-linux-aarch64.json",
    "/strata-feed-linux-aarch64.json.sig",
    "/install-manifest.txt",
)
_NON_HTML_EXTS = (".json", ".sig", ".txt", ".zip", ".tar.gz", ".tar.xz")


async def _proxy_github_release_stream(target_url: str, request: Request) -> Response:
    if not strata_backend.is_allowed_strata_github_url(target_url):
        raise HTTPException(status_code=403, detail="forbidden_proxy_target")

    req_headers = {"User-Agent": "MTNode-Strata-Proxy/1.0"}
    rng = request.headers.get("range")
    if rng:
        req_headers["Range"] = rng

    low_url = target_url.lower()
    is_cacheable = (not rng) and low_url.endswith(_CACHEABLE_FEED_SUFFIXES)
    if is_cacheable:
        cached = _STRATA_FEED_CACHE.get(target_url)
        if cached and cached[0] > time.time():
            return Response(content=cached[3], status_code=cached[1], headers=cached[2])

    last_err = "proxy_failed"
    for host, cand_url in strata_backend.gh_proxy_candidates(target_url):
        client = httpx.AsyncClient(timeout=httpx.Timeout(45.0, connect=5.0), follow_redirects=True)
        try:
            req = client.build_request("GET", cand_url, headers=req_headers)
            resp = await client.send(req, stream=True)
            if resp.status_code >= 400 and resp.status_code != 416:
                strata_backend.gh_mark_failure(host)
                last_err = f"{host}: HTTP {resp.status_code}"
                await resp.aclose()
                await client.aclose()
                continue

            ctype = (resp.headers.get("content-type") or "").lower()
            if low_url.endswith(_NON_HTML_EXTS) and "text/html" in ctype:
                strata_backend.gh_mark_failure(host)
                last_err = f"{host}: html_error_page"
                await resp.aclose()
                await client.aclose()
                continue

            fwd_headers = {}
            for hk in ("content-type", "content-length", "content-range", "accept-ranges", "etag", "last-modified"):
                if hk in resp.headers:
                    fwd_headers[hk] = resp.headers[hk]

            if is_cacheable:
                body = await resp.aread()
                await resp.aclose()
                await client.aclose()
                if not body or len(body) > _STRATA_FEED_CACHE_MAX_BYTES:
                    strata_backend.gh_mark_failure(host)
                    last_err = f"{host}: invalid_feed_size"
                    continue
                if body.lstrip()[:15].lower().startswith((b"<!doctype html", b"<html")):
                    strata_backend.gh_mark_failure(host)
                    last_err = f"{host}: html_body"
                    continue
                if low_url.endswith(".json"):
                    try:
                        json.loads(body)
                    except Exception:
                        strata_backend.gh_mark_failure(host)
                        last_err = f"{host}: invalid_json"
                        continue
                strata_backend.gh_mark_success(host)
                _STRATA_FEED_CACHE[target_url] = (
                    time.time() + _STRATA_FEED_CACHE_TTL,
                    resp.status_code,
                    fwd_headers,
                    body,
                )
                return Response(content=body, status_code=resp.status_code, headers=fwd_headers)

            strata_backend.gh_mark_success(host)

            async def _iter():
                try:
                    async for chunk in resp.aiter_bytes(chunk_size=262144):
                        yield chunk
                finally:
                    await resp.aclose()
                    await client.aclose()

            return StreamingResponse(
                _iter(),
                status_code=resp.status_code,
                headers=fwd_headers,
                media_type=resp.headers.get("content-type", "application/octet-stream"),
            )
        except Exception as e:
            strata_backend.gh_mark_failure(host)
            last_err = f"{host}: {str(e)[:120]}"
            try:
                await client.aclose()
            except Exception:
                pass
            continue

    raise HTTPException(status_code=502, detail=f"strata_proxy_unreachable: {last_err}")


@app.get("/api/strata/feed/{filename:path}")
async def strata_feed_proxy(filename: str, request: Request):
    clean = str(filename or "").lstrip("/")
    if not clean or ".." in clean.split("/") or "\\" in clean:
        raise HTTPException(status_code=400, detail="invalid_feed_path")
    target_url = f"{strata_backend.STRATA_RELEASE_BASE}/{clean}"
    return await _proxy_github_release_stream(target_url, request)


@app.get("/api/strata/ghproxy")
async def strata_gh_proxy(url: str, request: Request):
    return await _proxy_github_release_stream(url, request)


@app.get("/api/gpu")
async def gpu_info():
    eng_devs = models.probe_engine_gpu_devices()
    return {"ok": True, "gpu": query_gpu(), "engineDevices": eng_devs, "gpuReady": bool(eng_devs), "allocatedVramGb": models._allocated_vram_gb()}


@app.get("/api/hardware")
async def hardware_info():
    hw = query_system_hardware(models.MODELS_DIR)
    eng_devs = models.probe_engine_gpu_devices()
    hw["engineDevices"] = eng_devs
    hw["gpuReady"] = bool(eng_devs)
    return {"ok": True, "hardware": hw}


@app.get("/api/explore")
async def api_explore(
    q: str = "",
    source: str = "auto",
    tab: str = "staff",
    sizeBand: str = "",
    fitOnly: bool = False,
    limit: int = 36,
    backend: str = "",
):
    use_backend = (backend or strata_backend.get_active_backend()).strip().lower()
    if use_backend == "strata":
        return await strata_catalog.explore_strata_models(
            q=q,
            source=source,
            tab=tab,
            size_band=sizeBand,
            fit_only=fitOnly,
            limit=limit,
        )
    return await explore.explore_models(
        q=q,
        source=source,
        tab=tab,
        size_band=sizeBand,
        fit_only=fitOnly,
        limit=limit,
    )


@app.get("/api/explore/options")
async def api_explore_options(
    modelId: str = "",
    msRepo: str = "",
    hfRepo: str = "",
    source: str = "auto",
    backend: str = "",
):
    if not modelId.strip():
        raise HTTPException(status_code=400, detail="modelId_required")
    use_backend = (backend or strata_backend.get_active_backend()).strip().lower()
    if use_backend == "strata" or modelId.strip().lower().startswith("strata/"):
        return await strata_catalog.get_strata_model_options(
            model_id=modelId.strip(),
            ms_repo=msRepo.strip(),
            hf_repo=hfRepo.strip(),
            source=source.strip() or "auto",
        )
    return await explore.get_model_options(
        model_id=modelId.strip(),
        ms_repo=msRepo.strip(),
        hf_repo=hfRepo.strip(),
        source=source.strip() or "auto",
    )


def _frozen_catalog(
    q: str,
    kind: str,
    limit: int,
    sort: str,
    size_band: str,
    recent_only: bool,
) -> list[dict[str, Any]]:
    """只读固化表（零网络请求）：过滤 / 排序口径与 catalog.search_models 收尾那段一致。

    为什么单独写这一段：菜单默认必须「无网秒回、离线可用」—— 原路径即便走固化口径
    也会顺手问一次增量（页面挂住几秒到几十秒）。想让后台去补新，走 /api/catalog/refresh，
    别让一次列表请求去碰网络。
    """
    items = catalog._store_frozen_items(kind)
    query = (q or "").strip().lower()
    if query:
        items = [
            x
            for x in items
            if query in str(x.get("id") or "").lower() or query in str(x.get("name") or "").lower()
        ]
    items = catalog._filter_size(items, size_band)
    items = catalog._filter_recent(items, recent_only)
    if sort == "likes":
        items.sort(key=lambda x: int(x.get("likes") or 0), reverse=True)
    else:
        items.sort(key=lambda x: int(x.get("downloads") or 0), reverse=True)
    if not query:
        curated_ids = {x["id"] for x in catalog.CURATED}
        head = [x for x in items if x["id"] in curated_ids]
        tail = [x for x in items if x["id"] not in curated_ids]
        items = head + tail
    limit = max(1, min(int(limit or 50), 100))
    return items[:limit]


@app.get("/api/catalog")
async def model_catalog(
    q: str = "",
    kind: str = "all",
    limit: int = 50,
    sort: str = "downloads",
    sizeBand: str = "",
    recentOnly: bool = False,
    force: bool = False,
    refresh: bool = False,
):
    # 在线模型列表是固化口径（见 app/catalog.py 的 CACHE_PATH）：首拉整页落盘冻结，
    # 之后只按时间拿增量。force=true 才整页重拉（界面不暴露，需要时手工带这个参数）。
    # 默认 refresh=false：只读固化表，一个网络请求都不发（无网秒回、离线可用）；
    # refresh=true 才走原来那条同步路径（拉列表 + 补体积 + 探架构），旧行为原样保留。
    if refresh or force:
        items = await catalog.search_models(q, kind, limit, sort, sizeBand, recentOnly, force)
    else:
        items = _frozen_catalog(q, kind, limit, sort, sizeBand, recentOnly)
    return {
        "ok": True,
        "items": items,
        "mirror": catalog.HF_MIRROR,
        "kinds": list(catalog._CATALOG_KINDS),
        "cache": catalog.store_info(),
    }


@app.get("/api/catalog/sync")
async def catalog_sync():
    """这一轮拉取走到哪一步（界面轮询它画状态条：阶段 / 已用时间 / 已探数量 / 错误）。"""
    st = catalog.sync_state()
    return {
        "phase": str(st.get("phase") or "idle"),
        "elapsedMs": int(st.get("elapsedMs") or 0),
        "page": int(st.get("page") or 0),
        "candTotal": int(st.get("candTotal") or 0),
        "probedSizes": int(st.get("probedSizes") or 0),
        "probedArch": int(st.get("probedArch") or 0),
        "added": int(st.get("added") or 0),
        "error": str(st.get("error") or ""),
        "cache": catalog.store_info(),
    }


# 单飞：一轮刷新在跑时再点刷新只回 running=true，不排队、不叠加。
_REFRESH_TASK: asyncio.Task | None = None


def _refresh_running() -> bool:
    if _REFRESH_TASK is not None and not _REFRESH_TASK.done():
        return True
    return bool(catalog.sync_state().get("running"))


async def _refresh_once() -> None:
    try:
        await catalog.search_models(q="")
    except Exception as e:
        _log("catalog refresh failed: " + str(e))


@app.post("/api/catalog/refresh")
async def catalog_refresh():
    """起一轮增量（后台跑，立刻返回）。

    绝不 await 在这里：search_models 要联网几十秒，同步等会把单进程 uvicorn 的事件循环
    占死（同类教训见 download 里的 to_thread 注释），界面轮询 /api/catalog/sync 拿不到进度。
    """
    global _REFRESH_TASK
    if _refresh_running():
        return {"ok": True, "running": True}
    _REFRESH_TASK = asyncio.create_task(_refresh_once(), name="catalog-refresh")
    return {"ok": True, "running": False}


@app.get("/api/catalog/detail")
async def catalog_detail(modelId: str = ""):
    if not modelId.strip():
        raise HTTPException(status_code=400, detail="modelId_required")
    detail = await catalog.model_detail(modelId.strip())
    return {"ok": True, "detail": detail}


def _list_local_models_sync(backend: str = "all") -> list[dict[str, Any]]:
    b = str(backend or "all").strip().lower()
    items: list[dict[str, Any]] = []
    if b in ("all", "llama.cpp", "llama"):
        for m in models.list_local_models():
            items.append({**m, "backend": "llama.cpp"})
    if b in ("all", "strata"):
        for m in strata_backend.list_local_models():
            items.append({**m, "backend": "strata"})
    return items


@app.get("/api/models")
async def local_models(backend: str = "all"):
    items = await asyncio.to_thread(_list_local_models_sync, backend)
    return {"ok": True, "items": items}


@app.get("/api/downloads")
async def downloads():
    return {"ok": True, "items": downloader.manager.list_tasks()}


@app.post("/api/downloads/start")
async def downloads_start(body: DownloadStartBody, authorization: str | None = Header(None)):
    require_key(authorization)
    res = downloader.manager.start(
        model_id=body.modelId,
        ms_repo=body.msRepo,
        hf_repo=body.hfRepo,
        files=body.files,
        gguf_file=body.ggufFile,
        quant=body.quant,
        total_bytes=body.totalBytes,
        preferred_source=body.preferredSource,
        kind=body.kind,
        pipeline_tag=body.pipelineTag,
        backend=body.backend,
        strata_family=body.strataFamily,
        strata_model=body.strataModel,
        wait=False,
    )
    if not res.get("ok"):
        raise HTTPException(status_code=400, detail=str(res.get("error") or "start_failed"))
    return res


@app.post("/api/downloads/{task_id}/pause")
async def downloads_pause(task_id: str, authorization: str | None = Header(None)):
    require_key(authorization)
    res = downloader.manager.pause(task_id)
    if not res.get("ok"):
        raise HTTPException(status_code=400, detail=str(res.get("error") or "pause_failed"))
    return res


@app.post("/api/downloads/{task_id}/resume")
async def downloads_resume(task_id: str, authorization: str | None = Header(None)):
    require_key(authorization)
    res = downloader.manager.resume(task_id)
    if not res.get("ok"):
        raise HTTPException(status_code=400, detail=str(res.get("error") or "resume_failed"))
    return res


@app.post("/api/downloads/{task_id}/cancel")
async def downloads_cancel(task_id: str, authorization: str | None = Header(None)):
    require_key(authorization)
    res = downloader.manager.cancel(task_id)
    if not res.get("ok"):
        raise HTTPException(status_code=400, detail=str(res.get("error") or "cancel_failed"))
    return res


@app.delete("/api/downloads/{task_id}")
async def downloads_dismiss(task_id: str, authorization: str | None = Header(None)):
    require_key(authorization)
    res = downloader.manager.dismiss(task_id)
    if not res.get("ok"):
        raise HTTPException(status_code=400, detail=str(res.get("error") or "dismiss_failed"))
    return res


@app.post("/api/models/download")
async def download(body: DownloadBody, authorization: str | None = Header(None)):
    require_key(authorization)
    try:
        # 下载必须离开事件循环：models.download_model 是**全同步**的（内部 hf_hub_download
        # 阻塞几分钟到几十分钟），直接 await 会把单进程 uvicorn 的循环占死 ——
        # 于是 /api/downloads 与 /api/status 在下载期间连不上、界面进度永远停在 0%
        # （真机复现：27B 下到 14.9GB 时本机 8765 端口完全无响应）。to_thread 之后
        # 下载期间接口照常应答，进度轮询才拿得到数（Python 3.10+ 内置）。
        info = await asyncio.to_thread(
            models.download_model,
            body.modelId,
            body.kind,
            body.pipelineTag,
            gguf_repo=body.ggufRepo,
            gguf_file=body.ggufFile,
            quant=body.quant,
        )
        if info.get("ok") is False:
            raise HTTPException(status_code=400, detail=str(info.get("error") or "download_failed"))
        return {"ok": True, "model": info}
    except HTTPException:
        raise
    except Exception as e:
        _log(f"download error {body.modelId}: {e}")
        raise HTTPException(status_code=500, detail=str(e)) from e


def _deploy_with_mutex(model_id: str, backend_hint: str, api_key: str, cfg_override: dict[str, Any] | None) -> dict[str, Any]:
    use_strata = (
        str(backend_hint or "").strip().lower() == "strata"
        or strata_backend.has_model(model_id)
    )
    with strata_backend.BACKEND_LOCK:
        if use_strata:
            return strata_backend.deploy_model(model_id, DEFAULT_PORT, cfg_override)
        # Mutual exclusion: stop any running Strata instance before deploying llama.cpp
        strata_backend.stop_all()
        strata_backend.set_active_backend("llama.cpp")
        return models.deploy_model(model_id, api_key, cfg_override)


@app.post("/api/models/deploy")
async def deploy(body: DeployBody, authorization: str | None = Header(None)):
    require_key(authorization)
    # deploy_model 会同步扫架构 / 起子进程 / 落盘（秒级），同样别占着事件循环。
    result = await asyncio.to_thread(_deploy_with_mutex, body.modelId, body.backend, get_api_key(), body.config)
    if not result.get("ok"):
        raise HTTPException(status_code=400, detail=result.get("error", "deploy_failed"))
    return result


@app.get("/api/models/{model_id:path}/config")
async def get_model_cfg(model_id: str, authorization: str | None = Header(None)):
    require_key(authorization)
    if strata_backend.has_model(model_id):
        return {"ok": True, "modelId": model_id, "config": strata_backend.get_model_config(model_id)}
    return {"ok": True, "modelId": model_id, "config": models.get_model_config(model_id)}


@app.put("/api/models/{model_id:path}/config")
async def put_model_cfg(model_id: str, request: Request, authorization: str | None = Header(None)):
    require_key(authorization)
    body = await request.json()
    patch = body if isinstance(body, dict) else {}
    if strata_backend.has_model(model_id):
        saved = strata_backend.save_model_config(model_id, patch)
    else:
        saved = models.save_model_config(model_id, patch)
    return {"ok": True, "modelId": model_id, "config": saved}


@app.post("/api/models/import")
async def import_local_model(body: ImportLocalBody, authorization: str | None = Header(None)):
    require_key(authorization)
    p = Path(body.filePath)
    is_strata = str(body.backend or "").strip().lower() == "strata"
    if is_strata:
        if not p.exists() or (p.is_file() and p.suffix.lower() not in (".gguf", ".strata")):
            raise HTTPException(status_code=400, detail="invalid_strata_or_gguf_file")
        mid = body.modelId.strip() or f"strata-local/{p.stem}"
        info = await asyncio.to_thread(strata_backend.import_local_model, p, mid, body.copyFile)
    else:
        if not p.is_file() or p.suffix.lower() != ".gguf":
            raise HTTPException(status_code=400, detail="invalid_gguf_file")
        mid = body.modelId.strip() or f"local/{p.stem}"
        info = await asyncio.to_thread(models.import_local_gguf, mid, p, body.copyFile)
    if info.get("ok") is False:
        raise HTTPException(status_code=400, detail=str(info.get("error") or "import_failed"))
    downloader._mark_provider_dirty(mid)
    return {"ok": True, "model": info}


@app.post("/api/models/test")
async def test_running_model(body: TestModelBody, authorization: str | None = Header(None)):
    require_key(authorization)
    inst = _instance_for_model(body.modelId)
    if not inst or inst.get("status") != "running":
        raise HTTPException(status_code=400, detail="model_not_running")
    port = int(inst.get("port") or 0)
    served = str(inst.get("servedName") or body.modelId)
    req_model = str(inst.get("upstreamModel") or served)
    t0 = time.time()
    payload = {
        "model": req_model,
        "messages": [{"role": "user", "content": body.prompt}],
        "max_tokens": 64,
        "temperature": 0.2,
    }
    async with httpx.AsyncClient(timeout=60.0) as client:
        r = await client.post(f"http://127.0.0.1:{port}/v1/chat/completions", json=payload)
        r.raise_for_status()
        data = r.json()
    elapsed = max(0.01, time.time() - t0)
    if inst.get("backend") == "strata":
        strata_backend.touch_instance_used(inst["modelId"])
    else:
        models.touch_instance_used(inst["modelId"])
    usage = data.get("usage") or {}
    comp_tokens = int(usage.get("completion_tokens") or 0)
    tps = round(comp_tokens / elapsed, 1) if comp_tokens > 0 else None
    reply = ""
    choices = data.get("choices") or []
    if choices and isinstance(choices[0], dict):
        msg = choices[0].get("message") or {}
        reply = str(msg.get("content") or msg.get("reasoning_content") or "").strip()
    return {
        "ok": True,
        "modelId": inst["modelId"],
        "servedName": served,
        "latencyMs": int(elapsed * 1000),
        "completionTokens": comp_tokens,
        "tokPerSec": tps,
        "reply": reply[:240],
    }


@app.post("/api/models/restore")
async def restore_wanted(authorization: str | None = Header(None)):
    require_key(authorization)
    # 恢复要逐个部署（每个都要起进程），同步跑会把界面卡到「恢复」整段结束。
    return await asyncio.to_thread(models.restore_wanted_deploys, get_api_key())


def _stop_any_model(model_id: str) -> dict[str, Any]:
    if strata_backend.has_model(model_id) or any(
        i.get("modelId") == model_id for i in strata_backend.load_deployed().get("instances", [])
    ):
        return strata_backend.stop_model(model_id)
    return models.stop_model(model_id)


def _delete_any_model(model_id: str) -> dict[str, Any]:
    if strata_backend.has_model(model_id):
        return strata_backend.delete_model(model_id)
    return models.delete_model(model_id)


@app.post("/api/models/stop")
async def stop(body: DeployBody, authorization: str | None = Header(None)):
    require_key(authorization)
    # stop_model 里有 taskkill（同步等待），挪出循环免得「停止」期间界面假死。
    return await asyncio.to_thread(_stop_any_model, body.modelId)


@app.delete("/api/models/{model_id:path}")
async def delete_model(model_id: str, authorization: str | None = Header(None)):
    require_key(authorization)
    # delete_model = 停引擎 + shutil.rmtree（几十 GB 的目录，同步删要好几秒）。
    return await asyncio.to_thread(_delete_any_model, model_id)


@app.post("/api/shutdown")
async def shutdown(authorization: str | None = Header(None)):
    require_key(authorization)
    models.stop_all(clear_want=True)
    strata_backend.stop_all()
    _log("shutdown requested — exiting manager")

    def _exit_soon() -> None:
        time.sleep(0.4)
        os._exit(0)

    threading.Thread(target=_exit_soon, daemon=True, name="llama-exit").start()
    return {"ok": True}




@app.get("/v1/models")
async def openai_models(authorization: str | None = Header(None)):
    require_key(authorization)
    names = models.deployed_model_names() + strata_backend.deployed_model_names()
    data = [{"id": n, "object": "model"} for n in names]
    return {"object": "list", "data": data}


@app.api_route("/v1/{path:path}", methods=["GET", "POST", "PUT", "DELETE", "PATCH"])
async def proxy_v1(path: str, request: Request, authorization: str | None = Header(None)):
    require_key(authorization)
    body = await request.body()
    model_name = ""
    payload_obj: dict[str, Any] | None = None
    if body:
        try:
            parsed = json.loads(body)
            if isinstance(parsed, dict):
                payload_obj = parsed
                model_name = str(parsed.get("model") or "")
        except Exception:
            pass
    inst = _instance_for_model(model_name) if model_name else None
    if not inst:
        running = [
            dict(i, backend="llama.cpp")
            for i in models.load_deployed().get("instances", [])
            if i.get("status") == "running"
        ] + [
            dict(i, backend="strata")
            for i in strata_backend.load_deployed().get("instances", [])
            if i.get("status") == "running"
        ]
        inst = running[0] if len(running) == 1 else None
    if not inst:
        raise HTTPException(status_code=503, detail="no_running_model")
    port = int(inst.get("port") or 0)
    if not port:
        raise HTTPException(status_code=503, detail="engine_not_ready")
    if inst.get("backend") == "strata":
        strata_backend.touch_instance_used(str(inst.get("modelId") or ""))
        upstream_model = str(inst.get("upstreamModel") or "").strip()
        if upstream_model and payload_obj is not None and "model" in payload_obj:
            payload_obj["model"] = upstream_model
            body = json.dumps(payload_obj, ensure_ascii=False).encode("utf-8")
    else:
        models.touch_instance_used(str(inst.get("modelId") or ""))
    url = f"http://127.0.0.1:{port}/v1/{path}"
    headers = {k: v for k, v in request.headers.items() if k.lower() not in ("host", "content-length")}
    client = httpx.AsyncClient(timeout=httpx.Timeout(600.0, connect=10.0))
    try:
        req = client.build_request(request.method, url, content=body, headers=headers)
        resp = await client.send(req, stream=True)
    except httpx.ConnectError as e:
        await client.aclose()
        raise HTTPException(status_code=502, detail="engine_unreachable") from e
    except Exception:
        await client.aclose()
        raise

    ctype = resp.headers.get("content-type", "")
    if "text/event-stream" in ctype:
        async def stream():
            try:
                async for chunk in resp.aiter_bytes():
                    yield chunk
            finally:
                await resp.aclose()
                await client.aclose()

        return StreamingResponse(stream(), media_type="text/event-stream")

    try:
        raw_bytes = await resp.aread()
        return Response(
            content=raw_bytes or b"{}",
            status_code=resp.status_code,
            media_type=ctype.split(";")[0] or "application/json",
        )
    finally:
        await resp.aclose()
        await client.aclose()


def main() -> None:
    port = DEFAULT_PORT
    if len(sys.argv) > 1:
        try:
            port = int(sys.argv[1])
        except ValueError:
            pass
    _log(f"starting manager on :{port}")
    show_service_banner(port)
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning", loop="asyncio")


if __name__ == "__main__":
    main()
