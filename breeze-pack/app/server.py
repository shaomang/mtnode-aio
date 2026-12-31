"""Breeze TTS 2 本地管理服务（FastAPI）。

对外契约（宿主与第三方都用这一套）：
    GET  /health                  → {"ok":true}（服务自身；引擎状态在 /api/status）
    GET  /api/health              → 同上（兼容旧口径 / 探活）
    GET  /api/status              → 安装 / 引擎 / GPU / 音色 / 许可 汇总（**含 apiKey**，本机回环）
    GET  /api/voices              → 音色库
    POST /api/voices/add          → multipart：voiceId + ref_text + ref_audio
    POST /api/voices/delete       → {"voiceId"}
    POST /api/voices/rename       → {"voiceId","newId"}
    POST /v1/audio/speech         → OpenAI 兼容：JSON 或 multipart，返回音频字节（**引擎没起会自动拉起**）
    POST /api/engine/start|stop   → 起停引擎
    POST /api/shutdown            → 停引擎并退出本服务

引擎按需拉起：`/v1/audio/speech` 与 `/api/preview` 进来先 `ensure_engine()` —— 引擎已在跑就直接用；
没起就在后台线程里拉一次，**本次请求等它就绪**（上限 `BREEZE_ENGINE_WAIT_S`，默认 900s），
超过上限回 `engine_loading`（503，可重试）。以前只有 `/api/engine/start` 会拉起引擎，
「后端在跑但引擎未加载」时合成直接吃 `engine_down` —— 控制台上写着「引擎未加载」，用户以为装坏了。

鉴权：除 /health、/api/health 外都要 `Authorization: Bearer <apiKey>`。
许可：权重与自托管输出受 BreezeBlue Research and Non-Commercial License 约束（仅限研究 / 非商用）。
"""
from __future__ import annotations

import asyncio
import http.client
import os
import re
import sys
import threading
import time
import traceback
import urllib.error
import urllib.request
import uuid
from collections import deque
from contextlib import asynccontextmanager
from pathlib import Path

# 允许 `python -m app <port>` 在安装目录里跑到同目录的包
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from fastapi import FastAPI, File, Form, Header, HTTPException, Request, UploadFile  # noqa: E402
from fastapi.responses import JSONResponse, Response, StreamingResponse  # noqa: E402
from starlette.concurrency import run_in_threadpool  # noqa: E402

from . import audio as audio_mod  # noqa: E402
from . import config, engine, voices  # noqa: E402

app = FastAPI(title="Breeze TTS 2 Manager", version="1.0.0")


@app.exception_handler(Exception)
async def unhandled_exception(request: Request, exc: Exception) -> JSONResponse:
    """未捕获异常一律回带 code 的 JSON（以前 FastAPI 只回纯文本 Internal Server Error：
    画布节点上就只剩这五个字，既看不出原因、也没法按 code 自愈）。"""
    config.log(f"[manager] 未捕获异常 {type(exc).__name__}: {exc}\n{traceback.format_exc()}")
    return JSONResponse(
        status_code=500,
        content={"detail": {"code": "internal_error", "message": f"{type(exc).__name__}: {exc}"}},
    )


STARTED_AT = int(time.time() * 1000)
API_KEY = config.load_api_key()
ENGINE_BUSY_RETRY_S = float(os.environ.get("BREEZE_BUSY_RETRY_S") or 180.0)
# 按需拉起引擎时，单次请求最多等多久就绪（首次要载 ~7.7GB 权重；与 engine.start 的内层等待同量级）。
ENGINE_WAIT_S = float(os.environ.get("BREEZE_ENGINE_WAIT_S") or 900.0)


# ── 鉴权 ──────────────────────────────────────────────────────────────
def require_key(authorization: str | None, x_api_key: str | None) -> None:
    tok = ""
    if authorization and authorization.lower().startswith("bearer "):
        tok = authorization[7:].strip()
    elif x_api_key:
        tok = x_api_key.strip()
    if API_KEY and tok != API_KEY:
        raise HTTPException(status_code=401, detail="unauthorized")


def _err(code: str, message: str = "", status: int = 400) -> HTTPException:
    return HTTPException(status_code=status, detail={"code": code, "message": message or code})


# ── GPU ───────────────────────────────────────────────────────────────
def query_gpu() -> dict | None:
    import subprocess

    try:
        kwargs: dict = {}
        if hasattr(subprocess, "CREATE_NO_WINDOW"):
            kwargs["creationflags"] = subprocess.CREATE_NO_WINDOW
        p = subprocess.run(
            ["nvidia-smi", "--query-gpu=name,memory.used,memory.total,utilization.gpu", "--format=csv,noheader,nounits"],
            capture_output=True,
            text=True,
            timeout=6,
            **kwargs,
        )
        lines = [ln.strip() for ln in (p.stdout or "").splitlines() if ln.strip() and "no devices were found" not in ln.lower()]
        if not lines:
            return None

        # 显存 / 利用率取不到（[N/A]、ERR!）时按 None 处理，绝不把 NaN 发给界面
        def _num(s: str):
            try:
                return int(float(s.strip()))
            except Exception:
                return None

        cards = []
        for line in lines:
            parts = [s.strip() for s in line.split(",")]
            if len(parts) < 4:
                continue
            mem_used, mem_total, util = _num(parts[1]), _num(parts[2]), _num(parts[3])
            if mem_used is None and mem_total is None and util is None:
                continue
            cards.append({"index": len(cards), "name": parts[0], "memUsed": mem_used, "memTotal": mem_total, "util": util})
        if not cards:
            return None
        # 多卡时取占用最高的一张（合成实际发生在那一张），并标出是第几号卡
        cards.sort(key=lambda c: c["memUsed"] or 0, reverse=True)
        g = cards[0]
        mem_pct = round(g["memUsed"] / g["memTotal"] * 1000) / 10 if g["memTotal"] and g["memUsed"] is not None else None
        return {
            "name": (g["name"] + " · GPU" + str(g["index"])) if len(cards) > 1 and g["name"] else g["name"],
            # 单帧形（memUsed / memTotal / util）：与 h3 / music3 同一口径，画布节点面板直读
            "memUsed": g["memUsed"],
            "memTotal": g["memTotal"],
            "util": g["util"],
            "memPct": mem_pct,
            # 旧键名：控制台与插件详情状态行仍读这几个，保留不删
            "memUsedMb": g["memUsed"],
            "memTotalMb": g["memTotal"],
            "utilPct": g["util"],
        }
    except Exception:
        return None


def _log_tail_lines(n: int = 60) -> list[str]:
    try:
        p = config.LOGS_DIR / "manager.log"
        if not p.is_file():
            return []
        lines = p.read_text("utf-8", "replace").splitlines()
        return lines[-max(1, n) :]
    except Exception:
        return []


def status_payload() -> dict:
    eng = engine.status()
    man: dict = {}
    try:
        import json

        man = json.loads((config.ROOT / "manifest.json").read_text("utf-8"))
    except Exception:
        man = {}
    wd = config.weights_dir()
    vs = voices.list_voices()
    return {
        "ok": True,
        "id": str(man.get("id") or "breeze-tts-local"),
        "version": str(man.get("version") or "1.0.0"),
        "apiKey": API_KEY,
        "port": int(config.load_config().get("apiPort") or config.DEFAULT_API_PORT),
        "project": {
            "root": str(config.ROOT),
            "engine": config.engine_ready(),
            "venv": config.venv_python().is_file(),
            "installed": (config.ROOT / ".install-ok").is_file(),
            "weights": config.weights_ready(),
            "weightsDir": str(wd),
        },
        "engine": eng,
        "queue": {"active": bool(_synth_active), "waiting": len(_synth_waiters)},
        "gpu": query_gpu(),
        "ffmpeg": bool(config.ffmpeg_exe()),
        "formats": list(audio_mod.FORMATS),
        "voices": vs,
        "voiceCount": len(vs),
        "license": {
            "code": "Apache-2.0",
            "weights": "BreezeBlue Research and Non-Commercial License",
            "zh": config.LICENSE_NOTE_ZH,
            "en": config.LICENSE_NOTE_EN,
        },
        "uptimeMs": int(time.time() * 1000) - STARTED_AT,
        "logPath": str(config.LOGS_DIR / "manager.log"),
    }


# ── 基础端点 ──────────────────────────────────────────────────────────
@app.get("/health")
@app.get("/api/health")
def health() -> JSONResponse:
    return JSONResponse({"ok": True, "id": "breeze-tts-local", "uptimeMs": int(time.time() * 1000) - STARTED_AT})


@app.get("/api/status")
def api_status(authorization: str | None = Header(None), x_api_key: str | None = Header(None)) -> JSONResponse:
    # 未鉴权也回一份「不含密钥」的状态：宿主首次探活不需要先拿 key
    if not _key_ok(authorization, x_api_key):
        p = status_payload()
        p.pop("apiKey", None)
        p["needsKey"] = True
        return JSONResponse(p)
    return JSONResponse(status_payload())


def _key_ok(authorization: str | None, x_api_key: str | None) -> bool:
    try:
        require_key(authorization, x_api_key)
        return True
    except HTTPException:
        return False


# ── 引擎按需拉起 ──────────────────────────────────────────────────────
"""引擎默认不常驻（eager 约 7.7GB 显存），但「按需」必须真的按需：

以前只有 `/api/engine/start` 会拉起引擎，管理服务起来后引擎一直是未加载态 ——
控制台显示「引擎未加载」，第一次合成直接吃 `engine_down`（无法连接推理引擎），
用户以为装坏了。现在合成入口先过 `ensure_engine()`：没起就在后台线程拉一次，
本次请求等它就绪（上限 `ENGINE_WAIT_S`），超过上限回可重试的 `engine_loading`。

并发的多个请求共用同一次拉起（`_pull_job`），不会把 7.7GB 权重重复载进显存。
"""
_pull_lock = threading.Lock()
_pull_job: dict = {"job": None}


def _engine_ready() -> bool:
    h = engine.health(engine.engine_port(), timeout=2.0)
    return bool(h and h.get("_code") == 200)


def _run_pull(job: dict, wait_s: float) -> None:
    try:
        job["result"] = engine.start(wait_s=wait_s)
    except engine.EngineError as exc:
        job["error"] = exc
    except Exception as exc:  # noqa: BLE001
        job["error"] = engine.EngineError("engine_spawn_failed", f"拉起引擎时出错：{exc}")
    finally:
        job["done"] = True


def ensure_engine(wait_s: float | None = None) -> dict:
    """引擎没起就拉起并等它就绪（同一时刻只拉一次）；失败抛 engine.EngineError（带短错误码）。"""
    port = engine.engine_port()
    if _engine_ready():
        return {"ok": True, "port": port, "reused": True, "pid": engine.pid()}
    limit = max(30.0, float(wait_s if wait_s is not None else ENGINE_WAIT_S))
    with _pull_lock:
        job = _pull_job.get("job")
        if job is None or job.get("done"):
            job = {"done": False, "result": None, "error": None, "startedAt": time.time()}
            _pull_job["job"] = job
            config.log(f"[engine] 按需拉起（本次最多等 {int(limit)}s 就绪）")
            threading.Thread(target=_run_pull, args=(job, limit), name="breeze-engine-pull", daemon=True).start()
        else:
            config.log("[engine] 已有一次拉起在进行：本次请求等同一个结果")
    deadline = time.time() + limit + 20.0
    while time.time() < deadline:
        if job.get("error") is not None:
            raise job["error"]
        res = job.get("result")
        if res and res.get("ok"):
            return res
        if job.get("done"):
            if _engine_ready():
                return {"ok": True, "port": port, "reused": True, "pid": engine.pid()}
            raise engine.EngineError("engine_start_failed", "引擎拉起流程结束但没有就绪（详情见引擎日志）")
        time.sleep(1.0)
    raise engine.EngineError(
        "engine_loading",
        f"引擎仍在加载权重（已等 {int(limit)}s）：加载完成后这一步会自动可用，稍后重试即可",
    )


# 错误码 → HTTP 状态：输入 / 环境类回 4xx（宿主据此指路），进程与超时类回 5xx（交 Agent 修）。
ENGINE_ERR_STATUS = {
    "engine_loading": 503,
    "engine_stopped": 503,
    "engine_stalled": 504,
    "not_installed": 400,
    "no_weights": 400,
    "bad_python": 400,
    "torch_missing": 400,
    "cuda_unavailable": 400,
}


def ensure_engine_http(wait_s: float | None = None) -> dict:
    """`ensure_engine` 的 HTTP 版：失败转成带 code 的 HTTPException（宿主按 code 分派自愈）。"""
    try:
        return ensure_engine(wait_s)
    except engine.EngineError as exc:
        head = str(exc.message or "").splitlines()[0] if exc.message else ""
        config.log(f"[engine] 拉起失败 {exc.code}: {head}")
        raise _err(exc.code, exc.message, ENGINE_ERR_STATUS.get(exc.code, 500))


# ── 引擎起停 ──────────────────────────────────────────────────────────
@app.post("/api/engine/start")
def engine_start(authorization: str | None = Header(None), x_api_key: str | None = Header(None)) -> JSONResponse:
    require_key(authorization, x_api_key)
    return JSONResponse(ensure_engine_http())


@app.post("/api/engine/stop")
def engine_stop(authorization: str | None = Header(None), x_api_key: str | None = Header(None)) -> JSONResponse:
    require_key(authorization, x_api_key)
    return JSONResponse(engine.stop())


@app.get("/api/engine/log")
def engine_log(n: int = 200, authorization: str | None = Header(None), x_api_key: str | None = Header(None)) -> JSONResponse:
    require_key(authorization, x_api_key)
    return JSONResponse({"ok": True, "tail": engine.log_tail(n)})


@app.get("/api/log")
def manager_log(n: int = 200, authorization: str | None = Header(None), x_api_key: str | None = Header(None)) -> JSONResponse:
    require_key(authorization, x_api_key)
    return JSONResponse({"ok": True, "tail": _log_tail_lines(n)})


# ── 音色库 ────────────────────────────────────────────────────────────
@app.get("/api/voices")
def api_voices(authorization: str | None = Header(None), x_api_key: str | None = Header(None)) -> JSONResponse:
    require_key(authorization, x_api_key)
    return JSONResponse({"ok": True, "items": voices.list_voices()})


@app.post("/api/voices/add")
async def api_voices_add(
    voiceId: str = Form(...),
    ref_text: str = Form(""),
    ref_audio: UploadFile | None = File(None),
    authorization: str | None = Header(None),
    x_api_key: str | None = Header(None),
) -> JSONResponse:
    require_key(authorization, x_api_key)
    data = None
    name = "ref.wav"
    if ref_audio is not None and ref_audio.filename:
        data = await ref_audio.read()
        name = ref_audio.filename
    try:
        entry = voices.save_voice(voiceId, data, name, ref_text)
    except voices.VoiceError as exc:
        raise _err(exc.code, exc.message)
    config.log(f"[voices] add {entry['id']} audio={entry['hasAudio']} text={entry['hasText']}")
    return JSONResponse({"ok": True, "voice": entry})


@app.post("/api/voices/delete")
async def api_voices_delete(request: Request, authorization: str | None = Header(None), x_api_key: str | None = Header(None)) -> JSONResponse:
    require_key(authorization, x_api_key)
    body = await _json_body(request)
    vid = str(body.get("voiceId") or body.get("id") or "").strip()
    if not vid:
        raise _err("voice_id_required", "缺少 voiceId")
    ok = voices.delete_voice(vid)
    if not ok:
        raise _err("voice_not_found", "音色不存在", 404)
    config.log(f"[voices] delete {vid}")
    return JSONResponse({"ok": True})


@app.post("/api/voices/rename")
async def api_voices_rename(request: Request, authorization: str | None = Header(None), x_api_key: str | None = Header(None)) -> JSONResponse:
    require_key(authorization, x_api_key)
    body = await _json_body(request)
    vid = str(body.get("voiceId") or "").strip()
    nid = str(body.get("newId") or "").strip()
    if not vid or not nid:
        raise _err("voice_id_required", "缺少 voiceId / newId")
    try:
        entry = voices.rename_voice(vid, nid)
    except voices.VoiceError as exc:
        raise _err(exc.code, exc.message)
    return JSONResponse({"ok": True, "voice": entry})


@app.get("/api/voices/audio")
def api_voice_audio(voiceId: str, authorization: str | None = Header(None), x_api_key: str | None = Header(None)) -> Response:
    require_key(authorization, x_api_key)
    v = voices.get_voice(voiceId)
    if not v or not v["hasAudio"]:
        raise _err("voice_not_found", "音色或参考音频不存在", 404)
    p = Path(v["audio"])
    mime = "audio/wav"
    if p.suffix.lower() == ".flac":
        mime = "audio/flac"
    elif p.suffix.lower() == ".mp3":
        mime = "audio/mpeg"
    return Response(content=p.read_bytes(), media_type=mime)


@app.post("/api/voices/preview")
async def api_voices_preview(
    voiceId: str = Form(""),
    ref_text: str = Form(""),
    ref_audio: UploadFile | None = File(None),
    authorization: str | None = Header(None),
    x_api_key: str | None = Header(None),
) -> JSONResponse:
    """试听参考片段本身（不做合成）：回 wav 的 base64，控制台直接播。"""
    require_key(authorization, x_api_key)
    import base64

    src_path: Path | None = None
    tmp_created: list[Path] = []
    try:
        if ref_audio is not None and ref_audio.filename:
            tmp = config.temp_root() / ("preview-" + uuid.uuid4().hex + Path(ref_audio.filename).suffix)
            tmp.write_bytes(await ref_audio.read())
            tmp_created.append(tmp)
            src_path = tmp
        elif voiceId:
            v = voices.get_voice(voiceId)
            if not v or not v["hasAudio"]:
                raise _err("voice_not_found", "音色或参考音频不存在", 404)
            src_path = Path(v["audio"])
        if src_path is None:
            raise _err("ref_audio_required", "没有可试听的参考音频")
        mono, rate = audio_mod.read_audio_mono(str(src_path))
        wav = audio_mod.to_wav_bytes(mono, rate)
        return JSONResponse(
            {
                "ok": True,
                "wavBase64": base64.b64encode(wav).decode("ascii"),
                "sampleRate": rate,
                "durationSec": audio_mod.duration_s(mono, rate),
            }
        )
    except audio_mod.AudioError as exc:
        raise _err(exc.code, exc.message)
    finally:
        for p in tmp_created:
            try:
                p.unlink()
            except Exception:
                pass


# ── 合成 ──────────────────────────────────────────────────────────────
async def _json_body(request: Request) -> dict:
    try:
        j = await request.json()
        return j if isinstance(j, dict) else {}
    except Exception:
        return {}


async def _collect_speech_params(request: Request) -> dict:
    """同时吃 JSON（OpenAI 兼容）与 multipart（官方示例口径）两种请求体。"""
    ctype = str(request.headers.get("content-type") or "")
    if "multipart/form-data" in ctype or "application/x-www-form-urlencoded" in ctype:
        form = await request.form()
        out: dict = {k: v for k, v in form.items() if isinstance(v, str)}
        up = form.get("ref_audio")
        if up is not None and getattr(up, "filename", ""):
            out["_refAudioBytes"] = await up.read()
            out["_refAudioName"] = up.filename
        return out
    return await _json_body(request)


def _pick(d: dict, *names: str) -> str:
    for n in names:
        v = d.get(n)
        if v is not None and str(v).strip() != "":
            return str(v).strip()
    return ""


def _num(d: dict, *names: str, default: float | None = None) -> float | None:
    for n in names:
        v = d.get(n)
        if v is None or str(v).strip() == "":
            continue
        try:
            return float(v)
        except Exception:
            continue
    return default


def _resolve_mode(params: dict) -> str:
    """能力判定：显式 mode 优先；否则按官方语义推导。

    官方语义：有参考音频且无 instruction = 音色克隆；有 instruction = 音色导演；
    无参考音频 = 音色设计。
    """
    mode = _pick(params, "mode", "task").lower()
    alias = {"clone": "clone", "voice_clone": "clone", "克隆": "clone",
             "design": "design", "voice_design": "design", "设计": "design",
             "direction": "direction", "voice_direction": "direction", "导演": "direction"}
    if mode in alias:
        return alias[mode]
    return "auto"


def prepare_request(params: dict, *, tmp_dir: Path) -> dict:
    """把请求参数归一成引擎要的一份请求，并落实参考源优先级（端子 > 音色库）。"""
    text = _pick(params, "text", "input", "prompt")
    if not text:
        raise _err("text_required", "待合成文本为空")

    ref_audio_bytes = params.get("_refAudioBytes")
    ref_audio_path = ""
    if ref_audio_bytes:
        suffix = Path(str(params.get("_refAudioName") or "ref.wav")).suffix or ".wav"
        p = tmp_dir / ("ref-" + uuid.uuid4().hex + suffix)
        p.write_bytes(ref_audio_bytes)
        ref_audio_path = str(p)
    else:
        ref_audio_path = _pick(params, "refAudio", "ref_audio_path", "refAudioPath")
        if not ref_audio_path:
            vid = _pick(params, "voice", "voiceId")
            if vid:
                v = voices.get_voice(vid)
                if v and v["hasAudio"]:
                    ref_audio_path = v["audio"]
                    if not _pick(params, "refText", "ref_text") and v["hasText"]:
                        params = dict(params)
                        params["refText"] = v["text"]
                elif v is None:
                    raise _err("voice_not_found", f"音色不存在：{vid}")

    ref_text = _pick(params, "refText", "ref_text")
    instruction = _pick(params, "instruction", "instruct")
    mode = _resolve_mode(params)
    cfg_scale = _num(params, "cfg_scale", "cfgScale")
    seed = _num(params, "seed")
    speed = _num(params, "speed", default=1.0)
    fmt = (_pick(params, "response_format", "format") or "wav").lower()
    if fmt == "wave":
        fmt = "wav"
    if fmt not in audio_mod.FORMATS:
        raise _err("unsupported_format", f"不支持的输出格式：{fmt}")

    if ref_audio_path and not ref_text:
        raise _err(
            "ref_text_required",
            "给了参考音频就必须同时给参考文稿（两者在官方接口里必须成对）：请填「参考文稿」端子，或在控制台音色库里给该音色补上 ref.txt",
        )
    if ref_text and not ref_audio_path:
        raise _err("ref_audio_required", "给了参考文稿但没有参考音频：请接「参考音频」端子或选一个音色")

    if mode == "auto":
        # 官方语义：有参考音频且无 instruction = 音色克隆；有参考音频且有 instruction = 音色导演；
        # **没有参考音频就是音色设计**（它的音色来自 instruction）——不能因为带了 instruction
        # 就判成导演，否则「音色设计」这条无参考音频的路会被误判掉。
        if ref_audio_path:
            mode = "direction" if instruction else "clone"
        else:
            mode = "design"
    if mode == "clone" and not ref_audio_path:
        raise _err("ref_audio_required", "「音色克隆」需要参考音频（接端子或选音色）")
    if mode == "design" and ref_audio_path:
        # 官方语义：有参考音频 + 有 instruction = 音色导演；设计模式不接受参考音频
        raise _err(
            "mode_conflict",
            "「音色设计」不使用参考音频（它的音色来自 instruction）。请改用「音色导演」或清掉参考音频端子 / 音色",
        )
    if mode == "direction" and not instruction:
        raise _err("instruction_required", "「音色导演」需要 instruction（描述语气、情绪、节奏）")

    if cfg_scale is None:
        # 官方建议：instruction 场景用 4 加强指令跟随；克隆场景保持默认 1
        cfg_scale = 4.0 if instruction else 1.0
    if cfg_scale <= 0:
        raise _err("bad_cfg_scale", "cfg_scale 必须大于 0")
    # 克隆模板 ref_clone_tata 没有负向提示词，引擎只接受 cfg_scale=1.0（否则 ValueError → HTTP 500）。
    # 客户端（如画布节点）会把界面上的 cfg 原样传进来，这里按引擎约束钳制，避免「克隆 + cfg>1」必炸。
    if mode == "clone" and abs(float(cfg_scale) - 1.0) > 1e-6:
        config.log(
            f"[speech] 克隆模式不支持 cfg_scale={cfg_scale}，已钳制为 1.0"
            "（要调 CFG 请填「音色导演指令」走 ref_edit_tata）"
        )
        cfg_scale = 1.0
    if speed is not None and (speed < 0.25 or speed > 4.0):
        raise _err("bad_speed", "speed 需在 0.25 ~ 4.0 之间")

    return {
        "text": text,
        "mode": mode,
        "refAudioPath": ref_audio_path,
        "refText": ref_text,
        "instruction": instruction,
        "cfgScale": float(cfg_scale),
        "seed": int(seed) if seed is not None else 42,
        "speed": float(speed if speed else 1.0),
        "format": fmt,
    }


_STREAM_BROKEN_MSG = (
    "引擎在合成途中中断（HTTP 200 已返回、音频流被提前关闭）："
    "多半是这段文本超出引擎固定批大小的 CUDA graph 桶，已自动改用分段重试"
)


def _is_stream_break(exc: Exception) -> bool:
    """连接在流式正文里被提前断开（区别于「根本连不上」的 engine_down）。"""
    if isinstance(exc, (http.client.IncompleteRead, ConnectionResetError, BrokenPipeError)):
        return True
    if isinstance(exc, urllib.error.URLError) and isinstance(
        getattr(exc, "reason", None), (http.client.IncompleteRead, ConnectionResetError, BrokenPipeError)
    ):
        return True
    return False


# 引擎流式回 PCM 时，连续这么久一个字节都没出 = 已经卡住（不是「长台词在算」）。
# 10 分钟：长台词首帧要等整段前处理 + 首块解码，留足余量；真的挂死也能自己收尾。
STALL_S = float(os.environ.get("BREEZE_STALL_S") or 600.0)


def engine_guard_stop() -> None:
    try:
        engine.stop()
    except Exception as exc:  # noqa: BLE001
        config.log(f"[speech] 卡死后停引擎失败：{exc}")


def _fail_stalled() -> None:
    """合成卡死收尾：报可自愈的错误码，并在后台停掉引擎（复位的唯一可靠办法）。"""
    config.log(f"[speech] 引擎 {int(STALL_S)}s 没有吐任何音频 → 判定卡死，停止引擎释放显存")
    threading.Thread(target=engine_guard_stop, name="breeze-stall-stop", daemon=True).start()
    raise _err(
        "engine_stalled",
        f"引擎合成卡住（连续 {int(STALL_S)}s 没有任何音频输出）：已停止引擎并释放显存，请重试；"
        "长台词请确认没有别的任务在抢显卡",
        504,
    )


def call_engine(req: dict, *, busy_retry_s: float = ENGINE_BUSY_RETRY_S) -> tuple[bytes, int]:
    """调引擎 /v1/audio/speech，回 (PCM 字节, 采样率)。

    引擎是单并发的：同时两个请求，后到的会吃 409 —— 这里按空闲重试，最多等 busy_retry_s。
    """
    import socket
    import urllib.error
    import urllib.request

    port = engine.engine_port()
    url = f"http://127.0.0.1:{port}/v1/audio/speech"
    boundary = "----breezemgr" + uuid.uuid4().hex
    parts: list[bytes] = []

    def field(name: str, value: str) -> None:
        parts.append(
            f"--{boundary}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n".encode("utf-8")
        )

    field("text", req["text"])
    field("cfg_scale", str(req["cfgScale"]))
    field("seed", str(req["seed"]))
    if req["instruction"]:
        field("instruction", req["instruction"])
    if req["refAudioPath"]:
        p = Path(req["refAudioPath"])
        if not p.is_file():
            raise _err("ref_audio_missing", f"参考音频文件不存在：{p}")
        # 统一转成 24kHz 单声道 wav（引擎对 mp3/m4a 参考音频不一定稳），并补齐至少 160ms 尾静音防急停传染
        norm = config.temp_root() / ("norm-" + uuid.uuid4().hex + ".wav")
        try:
            audio_mod.normalize_ref_audio(str(p), str(norm), pad_tail_ms=160.0)
        except audio_mod.AudioError as exc:
            raise _err(exc.code, exc.message)
        data = norm.read_bytes()
        parts.append(
            (
                f"--{boundary}\r\nContent-Disposition: form-data; name=\"ref_audio\"; filename=\"ref.wav\"\r\n"
                "Content-Type: audio/wav\r\n\r\n"
            ).encode("utf-8")
            + data
            + b"\r\n"
        )
        field("ref_text", req["refText"])
    body = b"".join(parts) + f"--{boundary}--\r\n".encode("ascii")

    deadline = time.time() + max(5.0, float(busy_retry_s))
    attempt = 0
    while True:
        attempt += 1
        r = urllib.request.Request(
            url,
            data=body,
            method="POST",
            headers={
                "Content-Type": f"multipart/form-data; boundary={boundary}",
                "Content-Length": str(len(body)),
            },
        )
        try:
            # 超时是「socket 单次读写」的空闲上限：长台词一次合成要跑几分钟，
            # 但引擎是流式回 PCM —— 只要还在出字节就不算超时；真的一个字节都不再出，
            # 就按 engine_stalled 报错并顺手停引擎（否则请求会挂到 30 分钟超时，
            # 节点一直显示运行中、显存一直占着，就是用户说的「卡死」）。
            with urllib.request.urlopen(r, timeout=STALL_S) as res:
                rate = 0
                try:
                    rate = int(res.headers.get("X-Sample-Rate") or 0)
                except Exception:
                    rate = 0
                chunks: list[bytes] = []
                last_note = time.time()
                while True:
                    c = res.read(65536)
                    if not c:
                        break
                    chunks.append(c)
                    # 长台词要跑几分钟：每 60s 打一行「还在出字节」，出问题时能一眼分清
                    # 「引擎在慢慢算」和「一个字节都没出（卡死）」。
                    if time.time() - last_note > 60:
                        last_note = time.time()
                        got = sum(len(x) for x in chunks)
                        config.log(f"[speech] 引擎仍在出音频：已收 {got / 1024:.0f} KB")
                pcm = b"".join(chunks)
                if not pcm:
                    raise _err("empty_audio", "引擎返回空音频（可换一个参考片段或调整 cfg_scale 后重试）")
                return pcm, rate or audio_mod.SAMPLE_RATE_DEFAULT
        except urllib.error.HTTPError as e:
            detail = ""
            try:
                detail = e.read().decode("utf-8", "replace")[:400]
            except Exception:
                detail = ""
            if e.code == 409 and time.time() < deadline:
                wait_step = 0.25 if attempt == 1 else (0.5 if attempt == 2 else (1.0 if attempt == 3 else 2.0))
                if attempt == 1 or attempt % 5 == 0:
                    config.log(f"[speech] 引擎忙（409），第 {attempt} 次重试…")
                time.sleep(wait_step)
                continue
            if e.code == 409:
                raise _err("busy_engine", "引擎正忙（同一时刻只跑一个合成请求），请稍后重试", 409)
            if e.code == 400:
                raise _err("engine_rejected", f"引擎拒绝了这次请求：{detail or '（无详情）'}")
            if e.code == 500 and "does not define a negative prompt" in detail:
                raise _err(
                    "cfg_scale_unsupported",
                    "克隆模式（有参考音频、无「音色导演指令」）不支持 cfg_scale≠1.0："
                    "请把 cfg_scale 设为 1，或填一条指令改用音色导演（只有那个模板支持 CFG）",
                )
            if e.code == 503:
                raise _err("engine_loading", "引擎还在加载权重（首次启动约需数十秒到数分钟），请稍后重试", 503)
            raise _err("engine_http_" + str(e.code), f"引擎返回 HTTP {e.code}：{detail}")
        except urllib.error.URLError as e:
            if isinstance(getattr(e, "reason", None), (TimeoutError, socket.timeout)):
                _fail_stalled()
            if _is_stream_break(e):
                raise _err("engine_stream_broken", _STREAM_BROKEN_MSG)
            raise _err("engine_down", f"无法连接推理引擎（127.0.0.1:{port}）：{e.reason}")
        except (TimeoutError, socket.timeout):
            _fail_stalled()
        except (http.client.IncompleteRead, ConnectionResetError, BrokenPipeError) as e:
            # 引擎是流式回音频：出错时 HTTP 头（200）已经发出去了，正文才会断。
            # urllib 这里抛的是 IncompleteRead / 连接重置，以前没接住 → manager 冒成 500，
            # 节点上只显示 Internal Server Error。最常见的原因就是引擎固定批大小的
            # CUDA graph 桶装不下这段文本（RuntimeError: ... has no fitting bucket）。
            # 统一当成「文本一次装不下」交给 synthesize_segments 分段兜底重试。
            raise _err("engine_stream_broken", f"{_STREAM_BROKEN_MSG}（{type(e).__name__}）")


def sanitize_filename(name: str) -> str:
    raw = str(name or "").strip()
    if not raw:
        return ""
    raw = re.sub(r"[\\/:*?\"<>|\x00-\x1f]", "_", raw)
    return raw[:120]


# ── 长文本：默认整段一次合成，只有引擎装不下时才兜底分段 ────────────────
# 分段 = 每段各自独立生成一次，音色 / 语气 / 响度会各走各的 —— 用户听到的就是
# 「播到 70~80 秒突然换了一个人」。所以**不再按字数自行切断**：整段原样发一次请求，
# 音色才连贯。
# 引擎那边两条实现层限制（暖机 CUDA graph 桶冻结、max_new_tokens=1500 / max_seq_len=2048）
# 由 engine.py 在启动时放宽到 ≈900 字 / ≈190 秒，常见长台词都能一次合成完。
# 只有引擎确实拒绝（真的超长）时才退回按句子边界分段兜底（控制台写明是兜底）。
SEGMENT_MAX_CHARS = 700  # 兜底分段时每段上限（只在引擎拒绝后才会用到）
SEGMENT_GAP_MS = 120
# 引擎「装不下」的报错特征：命中才分段兜底，其它错误照原样抛给调用方。
_LENGTH_ERROR_HINTS = (
    "no fitting bucket",
    "bucket",
    "too long",
    "sequence length",
    "max_length",
    "max length",
    "maximum context",
    "input is too",
    "token",
    # 引擎流式正文中途断开：绝大多数就是上面的 CUDA graph 桶装不下（HTTP 头已是 200，
    # 只能从连接异常看出来），同样走分段兜底重试。
    "stream_broken",
)


_SENTENCE_END = "。！？!?；;…\n"
_SOFT_BREAK = "，,、：:—～~·"


def _split_long_sentence(sentence: str, limit: int) -> list[str]:
    """没有句末标点的超长句：先按逗号类软标点切，实在没有就硬切。"""
    pieces = [p for p in re.split(r"(?<=[" + _SOFT_BREAK + r"])", sentence) if p.strip()]
    out: list[str] = []
    buf = ""
    for piece in pieces:
        while len(piece) > limit:
            out.append(piece[:limit])
            piece = piece[limit:]
        if not piece:
            continue
        if len(buf) + len(piece) <= limit:
            buf += piece
        else:
            if buf.strip():
                out.append(buf.strip())
            buf = piece
    if buf.strip():
        out.append(buf.strip())
    return [x for x in out if x.strip()]


def split_text_for_engine(text: str, limit: int = SEGMENT_MAX_CHARS) -> list[str]:
    """把台词按句子边界切成每段 ≤ limit 字 —— 标点留在前一段，念出来才连贯。"""
    raw = str(text or "").strip()
    if not raw:
        return []
    if len(raw) <= limit:
        return [raw]
    sentences = [s for s in re.split(r"(?<=[" + _SENTENCE_END + r"])", raw) if s.strip()]
    parts: list[str] = []
    buf = ""
    for sentence in sentences:
        if len(sentence) > limit:
            if buf.strip():
                parts.append(buf.strip())
                buf = ""
            parts.extend(_split_long_sentence(sentence, limit))
            continue
        if len(buf) + len(sentence) <= limit:
            buf += sentence
        else:
            if buf.strip():
                parts.append(buf.strip())
            buf = sentence
    if buf.strip():
        parts.append(buf.strip())
    return [p for p in parts if p.strip()] or [raw[:limit]]


def _is_length_error(exc: Exception) -> bool:
    """这次失败是不是「文本太长、引擎一次装不下」——只认这种才分段兜底。"""
    detail = getattr(exc, "detail", None)
    if isinstance(detail, dict):
        text = f"{detail.get('code', '')} {detail.get('message', '')}"
    else:
        text = str(detail or exc)
    low = text.lower()
    return any(h in low for h in _LENGTH_ERROR_HINTS)


try:
    TAIL_RETRY_MAX = max(0, min(2, int(os.environ.get("BREEZE_TAIL_RETRY_MAX", "1"))))
except Exception:
    TAIL_RETRY_MAX = 1
try:
    TAIL_PAD_MS = max(0.0, min(1000.0, float(os.environ.get("BREEZE_TAIL_PAD_MS", "220"))))
except Exception:
    TAIL_PAD_MS = 220.0
TAIL_RETRY_MAX_SEC = 35.0


def _call_engine_with_tail_guard(req: dict) -> tuple:
    """调引擎并检测末尾是否被截断；短音频命中截断时换 seed 自动重试，最终做硬切防爆音收尾。"""
    pcm, rate = call_engine(req)
    best_samples = audio_mod.pcm16_to_float(pcm)
    best_rate = int(rate or audio_mod.SAMPLE_RATE_DEFAULT)
    best_diag = audio_mod.detect_tail_truncation(best_samples, best_rate)
    dur_s = audio_mod.duration_s(best_samples, best_rate)

    if best_diag.get("abrupt") and TAIL_RETRY_MAX > 0 and dur_s <= TAIL_RETRY_MAX_SEC:
        base_seed = int(req.get("seed") or 0)
        for attempt in range(1, TAIL_RETRY_MAX + 1):
            retry_seed = (base_seed + 7919 * attempt) & 0x7FFFFFFF
            config.log(
                f"[speech] 检测到尾音截断（{best_diag['kind']} zeroTail={best_diag['zeroTailMs']:.1f}ms "
                f"tailR={best_diag['tailRatio']:.2f} edgeR={best_diag['edgeRatio']:.2f} "
                f"sev={best_diag['severity']:.2f}），换 seed={retry_seed} 第 {attempt}/{TAIL_RETRY_MAX} 次重试"
            )
            sub = dict(req)
            sub["seed"] = retry_seed
            try:
                r_pcm, r_rate = call_engine(sub)
            except Exception as exc:  # noqa: BLE001
                config.log(f"[speech] 尾音重试失败，沿用首版音频：{exc}")
                break
            r_samples = audio_mod.pcm16_to_float(r_pcm)
            r_rate_i = int(r_rate or best_rate)
            r_diag = audio_mod.detect_tail_truncation(r_samples, r_rate_i)
            if (not r_diag.get("abrupt")) or float(r_diag.get("severity", 99.0)) < float(best_diag.get("severity", 99.0)):
                best_samples, best_rate, best_diag = r_samples, r_rate_i, r_diag
            if not best_diag.get("abrupt"):
                config.log(
                    f"[speech] 尾音重试成功（第 {attempt} 次，seed={retry_seed}，"
                    f"zeroTail={best_diag['zeroTailMs']:.1f}ms）"
                )
                break

    return audio_mod.polish_tail_if_hard_cut(best_samples, best_rate, min_tail_silence_ms=TAIL_PAD_MS), best_rate


def synthesize_segments(req: dict) -> tuple:
    """合成一条台词：**整段一次合成**（音色连贯），只有引擎因长度拒绝才分段兜底。"""
    import numpy as np

    try:
        return _call_engine_with_tail_guard(req)
    except HTTPException as exc:
        if not _is_length_error(exc):
            raise

    segments = split_text_for_engine(req["text"], SEGMENT_MAX_CHARS)
    if len(segments) <= 1:
        return _call_engine_with_tail_guard(req)

    config.log(
        f"[speech] 引擎一次装不下 {len(req['text'])} 字 → 兜底分 {len(segments)} 段连出"
        f"（每段 ≤{SEGMENT_MAX_CHARS} 字，段间留 {SEGMENT_GAP_MS}ms 停顿；"
        "分段是兜底，音色可能与整段合成略有差异）"
    )
    merged = None
    gap = None
    rate = audio_mod.SAMPLE_RATE_DEFAULT
    for idx, segment in enumerate(segments, 1):
        sub = dict(req)
        sub["text"] = segment
        started = time.time()
        chunk, seg_rate = _call_engine_with_tail_guard(sub)
        if merged is None:
            rate = int(seg_rate or rate)
            gap = np.zeros(int(rate * SEGMENT_GAP_MS / 1000.0), dtype=np.float32)
            merged = chunk
        else:
            merged = np.concatenate([merged, gap, chunk])
        config.log(
            f"[speech] 连出第 {idx}/{len(segments)} 段：{len(segment)} 字 · "
            f"{audio_mod.duration_s(chunk, rate):.1f}s · 用时 {time.time() - started:.1f}s"
        )
    return merged, rate


def write_output(data: bytes, filename: str, fmt: str) -> Path:
    name = sanitize_filename(filename) or ("breeze-" + uuid.uuid4().hex[:10] + "." + fmt)
    p = config.OUT_DIR / name
    if p.exists():
        stamp = time.strftime("%Y%m%d-%H%M%S")
        p = config.OUT_DIR / (p.stem + "-" + stamp + p.suffix)
    config.OUT_DIR.mkdir(parents=True, exist_ok=True)
    p.write_bytes(data)
    return p


# ── 合成请求 FIFO 队列（引擎单并发，严禁多线程并发抢占与饿死） ───────────────
_synth_loop: asyncio.AbstractEventLoop | None = None
_synth_active: bool = False
_synth_waiters: deque[asyncio.Future] = deque()


def _ensure_synth_loop() -> asyncio.AbstractEventLoop:
    global _synth_loop, _synth_active, _synth_waiters
    loop = asyncio.get_running_loop()
    if _synth_loop is not loop:
        _synth_loop = loop
        _synth_active = False
        _synth_waiters = deque()
    return loop


def _release_synth_slot() -> None:
    global _synth_active
    while _synth_waiters:
        fut = _synth_waiters.popleft()
        if not fut.done() and not fut.cancelled():
            fut.set_result(True)
            _synth_active = True
            return
    _synth_active = False


@asynccontextmanager
async def _synth_slot(request: Request):
    """严格 FIFO 串行化 /v1/audio/speech 与 /api/preview。

    引擎（breeze_infer.api）是单并发的，并发进入只会互相撞 409 甚至导致先来的请求饿死超 180s；
    这里在事件循环里按到达顺序排队，并支持等待期间客户端断开时立即出队释放。
    """
    global _synth_active
    loop = _ensure_synth_loop()
    if not _synth_active and not _synth_waiters:
        _synth_active = True
    else:
        fut: asyncio.Future = loop.create_future()
        _synth_waiters.append(fut)
        config.log(f"[speech] 进入合成队列（前方有 {len(_synth_waiters)} 个任务，按 FIFO 顺序排队等待）")
        released = False
        try:
            while not fut.done():
                try:
                    await asyncio.wait_for(asyncio.shield(fut), timeout=0.5)
                except asyncio.TimeoutError:
                    if await request.is_disconnected():
                        if not fut.done():
                            fut.cancel()
                            try:
                                _synth_waiters.remove(fut)
                            except ValueError:
                                pass
                        else:
                            released = True
                            _release_synth_slot()
                        config.log("[speech] 排队中的请求已断开，已移出合成队列")
                        raise _err("cancelled", "请求已取消", 499)
        except BaseException:
            if not fut.done():
                fut.cancel()
                try:
                    _synth_waiters.remove(fut)
                except ValueError:
                    pass
            elif not fut.cancelled() and not released:
                _release_synth_slot()
            raise
    try:
        yield
    finally:
        _release_synth_slot()


def _speech_body(params: dict) -> Response:
    """合成的同步主体（跑在工作线程里，见 speech 的注释）。"""
    tmp_dir = config.temp_root()
    req = prepare_request(params, tmp_dir=tmp_dir)
    config.log(
        f"[speech] mode={req['mode']} fmt={req['format']} cfg={req['cfgScale']} seed={req['seed']} "
        f"ref={'yes' if req['refAudioPath'] else 'no'} textLen={len(req['text'])}"
    )
    # 引擎没起就先拉起（首次要载 ~7.7GB 权重）：这才叫「按需」，而不是把失败丢回给用户。
    ensure_engine_http()
    samples, rate = synthesize_segments(req)
    try:
        data, mime = audio_mod.write_audio(samples, rate, req["format"])
    except audio_mod.AudioError as exc:
        raise _err(exc.code, exc.message, 500 if exc.code == "transcode_failed" else 400)

    # 客户端可要求落盘（画布节点直接用回传路径把音频交给下游）
    save = _pick(params, "save") in {"1", "true", "yes"} or bool(_pick(params, "filename"))
    headers = {
        "X-Sample-Rate": str(rate),
        "X-Breeze-Mode": req["mode"],
        "X-Breeze-Duration": f"{audio_mod.duration_s(samples, rate):.3f}",
    }
    if save:
        p = write_output(data, _pick(params, "filename"), req["format"])
        headers["X-Breeze-Path"] = str(p)
    return Response(content=data, media_type=mime, headers=headers)


@app.post("/v1/audio/speech")
async def speech(request: Request, authorization: str | None = Header(None), x_api_key: str | None = Header(None)):
    require_key(authorization, x_api_key)
    params = await _collect_speech_params(request)
    # 合成（含引擎按需拉起）动辄几十秒到几分钟，必须放到工作线程里跑：
    # 以前它在事件循环里同步阻塞，加载期间连 /api/status 都回不了 ——
    # 控制台的徽章就永远刷不出「引擎加载中…」，用户只能看到「未加载」发呆。
    async with _synth_slot(request):
        return await run_in_threadpool(_speech_body, params)


def _preview_body(params: dict) -> dict:
    import base64

    params["response_format"] = "wav"
    req = prepare_request(params, tmp_dir=config.temp_root())
    ensure_engine_http()
    samples, rate = synthesize_segments(req)
    wav = audio_mod.to_wav_bytes(samples, rate)
    return {
        "ok": True,
        "mode": req["mode"],
        "sampleRate": rate,
        "durationSec": audio_mod.duration_s(samples, rate),
        "wavBase64": base64.b64encode(wav).decode("ascii"),
    }


@app.post("/api/preview")
async def api_preview(request: Request, authorization: str | None = Header(None), x_api_key: str | None = Header(None)) -> JSONResponse:
    """控制台试听：合成并回 wav 的 base64（避免控制台再走一次二进制下载）。"""
    require_key(authorization, x_api_key)
    params = await _collect_speech_params(request)
    async with _synth_slot(request):
        return JSONResponse(await run_in_threadpool(_preview_body, params))


# ── 关停 ──────────────────────────────────────────────────────────────
@app.post("/api/shutdown")
def shutdown(authorization: str | None = Header(None), x_api_key: str | None = Header(None)) -> JSONResponse:
    require_key(authorization, x_api_key)
    config.log("[manager] shutdown requested")

    def _bye() -> None:
        time.sleep(0.4)
        try:
            engine.stop()
        except Exception as exc:  # noqa: BLE001
            config.log(f"[manager] 停引擎失败：{exc}")
        os._exit(0)

    import threading

    threading.Thread(target=_bye, daemon=True).start()
    return JSONResponse({"ok": True})
