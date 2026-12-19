<#
.SYNOPSIS
  Install ComfyUI + custom nodes for MiniMax H3 (24G), using a CUDA-capable Python.

.PARAMETER CudaPython
  Optional path to a Python that already has CUDA-capable torch.
  If omitted, probes common conda/PATH locations.

.PARAMETER SourceOnly
  Only make sure the ComfyUI source tree is in place (clone when missing), then exit 0.
  install.ps1 calls it this way for its "comfy" step, so the venv / torch / dependency work
  stays in the single (idempotent) full run that the "venv" step performs.
  Without this switch the script behaves exactly as before (source + venv + torch + deps).
#>
[CmdletBinding()]
param(
    [string]$CudaPython = "",
    [switch]$SourceOnly
)

# Force UTF-8 for this process so the host (which decodes our stdout as UTF-8)
# and every native tool we spawn (pip / git / python) agree on one encoding.
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch { }
$OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$env:PYTHONIOENCODING = 'utf-8'

$ErrorActionPreference = "Stop"

# Absolute path to this PowerShell host: a few installation paths shrink PATH (the clean-machine
# smoke test does), and a bare "powershell.exe" then fails with CommandNotFoundException.
$PS_EXE = ""
try { $PS_EXE = [string][System.Diagnostics.Process]::GetCurrentProcess().MainModule.FileName } catch { $PS_EXE = "" }
if (-not $PS_EXE -or -not (Test-Path -LiteralPath $PS_EXE)) {
    $PS_EXE = Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe"
}
if (-not (Test-Path -LiteralPath $PS_EXE)) { $PS_EXE = "powershell.exe" }


# -- CN mirrors (single source of truth: repo root cn-mirrors.js; see docs/mirror-sources.md) --
# A machine-wide pip.ini often carries an unreachable extra-index-url (NVIDIA PyIndex's
# pypi.ngc.nvidia.com is the usual one). Passing --index-url on the command line does NOT
# override extra-index-url, so every package wastes 5 retries. Setting the three PIP_*
# variables below overrides index / extra-index / trusted-host inside this process and every
# child (pip / git / npm inherit them). Do NOT add `pip --isolated`: it ignores environment
# variables, which lets that unreachable extra-index back in.
#
# pip index fallback chain, same order as cn-mirrors.js pipIndexChain():
# Tsinghua -> Aliyun -> USTC -> official PyPI (official is the last resort only).
# Why the chain exists: a single index fails the whole step when the mirror has simply not
# synced one sub-package yet (2026-10 real case: comfyui-workflow-templates 0.11.78 needs
# comfyui-workflow-templates-media-assets-02==0.1.11; Tsinghua 404, USTC 404, Aliyun + PyPI
# both have it). pip prints "No matching distribution found for <pkg> (from versions: none)"
# and a single-index script dies on that line.
$PipIndexChain = @(
    "https://pypi.tuna.tsinghua.edu.cn/simple",
    "https://mirrors.aliyun.com/pypi/simple/",
    "https://mirrors.ustc.edu.cn/pypi/simple/",
    "https://pypi.org/simple"
)
$PipTrustedHostChain = @(
    "pypi.tuna.tsinghua.edu.cn",
    "mirrors.aliyun.com",
    "mirrors.ustc.edu.cn",
    "pypi.org"
)
$PipChainStart = 0
$env:PIP_INDEX_URL       = if ($env:MTNODE_PIP_INDEX) { $env:MTNODE_PIP_INDEX } else { $PipIndexChain[0] }
$env:PIP_EXTRA_INDEX_URL = $env:PIP_INDEX_URL
$env:PIP_TRUSTED_HOST    = "pypi.tuna.tsinghua.edu.cn"
if (-not $env:HF_ENDPOINT)         { $env:HF_ENDPOINT = "https://hf-mirror.com" }
if (-not $env:HF_HUB_DISABLE_XET)  { $env:HF_HUB_DISABLE_XET = "1" }
if (-not $env:npm_config_registry) { $env:npm_config_registry = "https://registry.npmmirror.com" }
Write-Host "[h3-install] mirrors: pip=$env:PIP_INDEX_URL (pip chain Tsinghua -> aliyun -> USTC -> official; one index=N/4 line per attempt) | weights=ModelScope -> $env:HF_ENDPOINT | npm=$env:npm_config_registry"

Write-Host "============================================================"
Write-Host "[h3-setup] China mirror notes (required, especially when this machine sits on a mainland-China network):"
Write-Host "  - Python packages: Tsinghua mirror pypi.tuna.tsinghua.edu.cn first, then aliyun / USTC, official PyPI last (every pip call below walks that chain; override the first index with MT_H3_PIP_INDEX)"
Write-Host "  - torch cu130: the Aliyun mirror mirrors.aliyun.com/pytorch-wheels/cu130 first, falling back to the official download.pytorch.org index last (override with MT_H3_TORCH_INDEX)"
Write-Host "  - Weights come from ModelScope first; if git clone fails, fall back through the ghfast.top / gh-proxy.com / ghproxy.net / ghproxy.com proxies"
Write-Host "============================================================"
$Root = Split-Path -Parent $PSScriptRoot
$ComfyRoot = Join-Path $Root "ComfyUI"
$VenvDir = Join-Path $ComfyRoot "venv"
$VenvPy = Join-Path $VenvDir "Scripts\python.exe"

# Run one pip install against the index chain above: try Tsinghua, then aliyun, then USTC,
# official PyPI last. The first success wins; when every index fails, name the missing
# distribution and the sources that were tried, so the install window says what is really
# wrong instead of pointing at the GPU driver.
# IMPORTANT: $PipArgs are the arguments AFTER the 'install' subcommand (e.g. "-U", "pip" or
# "-r", <requirements file>). The "-m pip install" part is added here, so passing "install" again
# would make pip look for a package literally named "install" (real 2026-10 failure mode).
function Install-PipWithFallback {
    param([string[]]$PipArgs)
    $last = 0
    $tail = @()
    for ($i = $PipChainStart; $i -lt $PipIndexChain.Count; $i++) {
        $idx = $PipIndexChain[$i]
        $host_ = $PipTrustedHostChain[$i]
        $n = $i + 1
        Write-Host "[h3-setup] pip index=$n/$($PipIndexChain.Count) host=$host_"
        $env:PIP_INDEX_URL = $idx
        $env:PIP_EXTRA_INDEX_URL = $idx
        $env:PIP_TRUSTED_HOST = $host_
        $prevEap = $ErrorActionPreference
        $ErrorActionPreference = "Continue"
        try {
            $out = @(& $VenvPy -m pip install @PipArgs 2>&1)
            $last = $LASTEXITCODE
        } finally {
            $ErrorActionPreference = $prevEap
        }
        foreach ($l in $out) { Write-Host ([string]$l) }
        $tail = @($out | Select-Object -Last 30)
        if ($last -eq 0) { return }
        if ($n -lt $PipIndexChain.Count) {
            Write-Host "[h3-setup] pip index=$n/$($PipIndexChain.Count) host=$host_ failed (exit $last); falling back to the next index..."
        }
    }
    $miss = ""
    foreach ($l in $tail) {
        if (([string]$l) -match "(?i)No matching distribution found for\s+([^\s\(]+)") { $miss = $Matches[1] }
    }
    $tried = ($PipIndexChain -join " -> ")
    if ($miss) {
        throw "pip install failed: no matching distribution found for $miss. All pip indexes were tried ($tried). That mirror has not synced this package yet; retry install and the script automatically walks to the next index."
    }
    $t = (@($tail | ForEach-Object { ([string]$_).Trim() } | Where-Object { $_ }) -join " / ")
    if ($t.Length -gt 400) { $t = $t.Substring($t.Length - 400) }
    throw "pip install failed on every index ($tried). Last pip output: $t"
}

# Base interpreter for the isolated venv.
#
# The old contract here was "a Python that ALREADY has CUDA torch" (the retired Test-CudaPython
# gate above), which is exactly backwards: installing CUDA torch into the isolated venv is what
# script does. On a fresh Windows machine (no conda, python.org / Microsoft Store Python on
# PATH, no torch) every candidate failed and the install died with
#   "Need a Python with CUDA torch. Pass -CudaPython <path> or set MT_H3_CUDA_PYTHON."
# before torch was ever installed -- the 2026-11 user report.
#
# Now the gate is the INTERPRETER VERSION (torch 2.9.1+cu130 wheels are cp311 / cp312 /
# cp313), and when nothing usable exists we fetch one ourselves (uv, else
# python-build-standalone from npmmirror). -CudaPython / MT_H3_CUDA_PYTHON / the legacy
# .cuda-python marker stay honoured as optional overrides. The shared helper keeps the
# probe chain identical across h3 / music3 / yue2 (single source: pack-python/base_python.ps1).
function Get-BasePython {
    $helper = Join-Path $PSScriptRoot "base_python.ps1"
    if (-not (Test-Path -LiteralPath $helper)) {
        throw "base_python.ps1 is missing next to setup_env.ps1 (incomplete pack: reinstall or update the plugin resources)"
    }
    # NB1: never pass an empty string as a parameter value -- PowerShell drops the empty
    #      argument and the call dies with "Missing an argument for parameter 'CacheRoot'".
    #      An omitted -CacheRoot is the documented default (%APPDATA%\pipeline-console\python).
    # NB2: array parameters must be comma-joined when the helper is started with -File.
    #      `-Wanted 3.11 3.12 -Module h3` binds "3.12" to the NEXT parameter, not to -Wanted.
    $hArgs = @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", $helper, "-WantedCsv", "3.11,3.12", "-Module", "h3", "-GpuRequired", "auto")
    $hCache = if ($env:MT_H3_PYTHON_CACHE) { $env:MT_H3_PYTHON_CACHE } else { "" }
    if ($hCache) { $hArgs += @("-CacheRoot", $hCache) }
    if ($CudaPython) { $hArgs += @("-ExplicitPython", $CudaPython) }
    $prevEap = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        $out = @(& $PS_EXE @hArgs 2>&1)
        $code = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $prevEap
    }
    $py = ""
    $ver = ""
    $src = ""
    $fail = ""
    $reason = ""
    foreach ($l in $out) {
        $s = [string]$l
        Write-Host $s
        if ($s -match '^\s*PYTHON=(.+)$') { $py = $Matches[1].Trim() }
        elseif ($s -match '^\s*VERSION=(.+)$') { $ver = $Matches[1].Trim() }
        elseif ($s -match '^\s*SOURCE=(.+)$') { $src = $Matches[1].Trim() }
        elseif ($s -match '^\s*FAILCODE=(.+)$') { $fail = $Matches[1].Trim() }
        elseif ($s -match '^\s*REASON=(.+)$') { $reason = $Matches[1].Trim() }
    }
    if ($code -eq 0 -and $py -and (Test-Path -LiteralPath $py)) {
        Write-Host "Selected base python: $py (Python $ver, via $src)"
        return $py
    }
    # No raw "Need a Python with CUDA torch" text any more: the install window resolves the
    # stable code against steps.json, so the user gets a Chinese reason plus the way out.
    throw ("python_unusable [" + $fail + "] " + $reason)
}

if (-not (Test-Path $VenvPy)) {
    $basePy = Get-BasePython
    # Do NOT use --system-site-packages: it would inherit the old conda torch and
    # clash with the comfy_kitchen shipped by ComfyUI (list[int] annotations), which crashes on startup.
    Write-Host "Creating isolated ComfyUI venv from $basePy (no system-site-packages)..."
    & $basePy -m venv $VenvDir
    if ($LASTEXITCODE -ne 0) { throw "venv creation failed" }
    Set-Content -Path (Join-Path $Root ".cuda-python") -Value $basePy -Encoding utf8
}

# git clone through the China gh proxies: ghfast.top -> gh-proxy.com -> ghproxy.net -> ghproxy.com, direct github.com last
function Invoke-GitClone {
    param([string]$Url, [string]$Dest)
    $urls = @(
        "https://ghfast.top/$Url",
        "https://gh-proxy.com/$Url",
        "https://ghproxy.net/$Url",
        "https://ghproxy.com/$Url",
        $Url
    )
    foreach ($u in $urls) {
        Write-Host "git clone $u"
        if (Test-Path -LiteralPath $Dest) { Remove-Item -Recurse -Force -LiteralPath $Dest -ErrorAction SilentlyContinue }
        & git clone --depth 1 $u $Dest
        if ($LASTEXITCODE -eq 0) { return $true }
    }
    return $false
}

function Ensure-ComfyUI {
    if (Test-Path (Join-Path $ComfyRoot "main.py")) {
        Write-Host "ComfyUI already present: $ComfyRoot"
        return
    }
    Write-Host "Cloning ComfyUI into $ComfyRoot ..."
    $git = Get-Command git -ErrorAction SilentlyContinue
    if (-not $git) { throw "git not found; cannot clone ComfyUI" }
    if (-not (Invoke-GitClone -Url "https://github.com/comfyanonymous/ComfyUI.git" -Dest $ComfyRoot)) {
        throw "git clone ComfyUI failed (direct + gh proxies)"
    }
}

function Ensure-CustomNode {
    param([string]$Name, [string]$Url)
    $dest = Join-Path $ComfyRoot "custom_nodes\$Name"
    if (Test-Path $dest) {
        Write-Host "[skip] custom_nodes/$Name"
        return
    }
    Write-Host "Cloning $Name ..."
    New-Item -ItemType Directory -Force -Path (Join-Path $ComfyRoot "custom_nodes") | Out-Null
    if (-not (Invoke-GitClone -Url $Url -Dest $dest)) { throw "clone $Name failed (direct + gh proxies)" }
}

Ensure-ComfyUI

if ($SourceOnly) {
    Write-Host "[h3-setup] source-only: ComfyUI source is in place at $ComfyRoot (venv / torch / deps skipped)"
    exit 0
}

if (-not (Test-Path $VenvPy)) {
    $basePy = Get-BasePython
    # Do NOT use --system-site-packages: it would inherit the old conda torch and
    # clash with the comfy_kitchen shipped by ComfyUI (list[int] annotations), which crashes on startup.
    Write-Host "Creating isolated ComfyUI venv from $basePy (no system-site-packages)..."
    & $basePy -m venv $VenvDir
    if ($LASTEXITCODE -ne 0) { throw "venv creation failed" }
    Set-Content -Path (Join-Path $Root ".cuda-python") -Value $basePy -Encoding utf8
}

# Preflight: an NVIDIA card with a CUDA 13.0 capable driver is mandatory for H3. install.ps1
# runs this before the step so the failure carries a stable code; here it is a second line of
# defence for a direct `.\scripts\setup_env.ps1` run. The real gate stays the torch cu130
# check below (measured, not guessed).
function Invoke-GpuPreflight {
    $helper = Join-Path $PSScriptRoot "base_python.ps1"
    if (-not (Test-Path -LiteralPath $helper)) { return }
    try {
        & $PS_EXE -NoProfile -ExecutionPolicy Bypass -File $helper -SkipGpuProbe -Module h3 -MinDriverMajor 580 -GpuRequired auto 2>&1 |
            ForEach-Object { Write-Host $_ }
    } catch {
        Write-Host "[h3-setup] gpu preflight could not run: $($_.Exception.Message)"
    }
}

Invoke-GpuPreflight

# Post-venv marker: the only consumer is test/smoke-install-scripts.js [12], which needs to run
# the REAL chain (base Python -> venv) on a clean machine and then stop before the ~3GB
# torch download. Nothing is marked unless the venv was actually created.
if ($env:MT_H3_MARK_STAGE2 -eq "1") { Write-Host "[h3-test] stage2-venv-ready" }

# Explicit override for this package stays on top of the pinned defaults above: it replaces
# the FIRST index of the chain, the aliyun / USTC / official fallbacks stay in place.
if ($env:MT_H3_PIP_INDEX) {
    $PipIndexChain[0] = $env:MT_H3_PIP_INDEX
    Write-Host "[h3-setup] pip chain start overridden by MT_H3_PIP_INDEX: $($PipIndexChain[0])"
}

Write-Host "Installing helper requirements (repo root)..."
try { Install-PipWithFallback -PipArgs @("-U", "pip") }
catch { throw "pip upgrade failed: $($_.Exception.Message)" }

# Install CUDA torch inside the venv first, so the old torch in system site-packages is never reused.
# The H3 quantized kernels need the optimized CUDA kernels from cu130; cu124/cu126 "start up but hang on the first step".
Write-Host "Installing CUDA torch (cu130) into venv (required for comfy_kitchen)..."
# Domestic mirror first (fast in China), the pytorch.org official index only as the last resort.
$torchIdx = if ($env:MT_H3_TORCH_INDEX) { $env:MT_H3_TORCH_INDEX } else { "https://mirrors.aliyun.com/pytorch-wheels/cu130" }
$torchIdxOfficial = "https://download.pytorch.org/whl/cu130"
$torchPkgs = @("torch==2.9.1+cu130", "torchvision==0.24.1+cu130", "torchaudio==2.9.1+cu130")
& $VenvPy -m pip install --index-url $torchIdx @torchPkgs
if ($LASTEXITCODE -ne 0) {
    Write-Host "torch cu130 aliyun mirror failed; retrying with the pytorch official index (last resort)..."
    & $VenvPy -m pip install --index-url $torchIdxOfficial @torchPkgs
    if ($LASTEXITCODE -ne 0) {
        throw "torch cu130 install failed (aliyun mirror + official). Please update the NVIDIA driver to one that supports CUDA 13.0, then retry."
    }
}

# Verify the driver is new enough: torch.cuda.is_available() false => the driver does not support CUDA 13.0
$cudaOk = (& $VenvPy -c "import torch; print('y' if torch.cuda.is_available() else 'n')" 2>$null).Trim()
if ($cudaOk -ne "y") {
    throw "torch cu130 loaded but torch.cuda.is_available()=False. NVIDIA driver too old for CUDA 13.0. Update the driver (>= CUDA 13.0 support) and rerun."
}

Install-PipWithFallback -PipArgs @("-r", (Join-Path $Root "requirements.txt"))

Write-Host "Installing ComfyUI requirements..."
$req = Join-Path $ComfyRoot "requirements.txt"
if (Test-Path $req) {
    # The chain matters most here: ComfyUI requirements pin many sub-packages, and a mirror
    # that has not synced one of them fails the whole file with "No matching distribution found".
    try { Install-PipWithFallback -PipArgs @("-r", $req) }
    catch { throw "pip install ComfyUI requirements failed: $($_.Exception.Message)" }
}

# Post-processing runtime deps: the streaming upscale / interpolation scripts
# (post/stream_upscale.py, post/stream_interp.py) resize frames with OpenCV, but ComfyUI's own
# requirements.txt ships numpy / av / kornia only -- no opencv. That gap made every stream
# upscale die with "No module named 'cv2'" on the first resized frame, and the host silently
# fell back to the RAM-hungry graph chain (the 2026-xx report). Install the headless build here
# so a plain re-run of the install repairs an already-installed tree too.
# Pinned below 5.0 on purpose: opencv 5 wheels require numpy>=2, and pulling a numpy major
# upgrade into a working ComfyUI venv is exactly the kind of change that breaks other nodes.
# Not fatal: both scripts fall back to a torch area resize, so a mirror that cannot serve
# opencv must not block the whole install -- say it loudly instead.
Write-Host "Installing post-processing deps (opencv-python-headless<5)..."
try {
    Install-PipWithFallback -PipArgs @("-U", "opencv-python-headless<5")
} catch {
    Write-Host "[h3-setup] [warn] opencv-python-headless install failed: $($_.Exception.Message)"
    Write-Host "[h3-setup] [warn] stream upscale / interp fall back to a torch resize, so post-processing still works; other ComfyUI nodes that import cv2 will not. Re-run the install once a pip mirror serves it."
}

Ensure-CustomNode -Name "ComfyUI-MiniMaxH3-TeaCache" -Url "https://github.com/Icyoung/ComfyUI-MiniMaxH3-TeaCache.git"
Ensure-CustomNode -Name "ComfyUI-KJNodes" -Url "https://github.com/kijai/ComfyUI-KJNodes.git"
# 4K upscale / frame-interpolation post-processing: the RIFE VFI interpolation node (the rife model + RealESRGAN weights are fetched by download_models.ps1)
Ensure-CustomNode -Name "ComfyUI-Frame-Interpolation" -Url "https://github.com/Fannovel16/ComfyUI-Frame-Interpolation.git"
# Community Wuxian-V2 multi-segment loop + audio/motion context + semantic bridge + beat-locked MV nodes
Ensure-CustomNode -Name "ComfyUI-Easy-Use" -Url "https://github.com/yolain/ComfyUI-Easy-Use.git"
Ensure-CustomNode -Name "comfyui-minimax-h3-audio-T8" -Url "https://github.com/T8mars/comfyui-minimax-h3-audio-T8.git"
# Guard _PiH3Extension in T8 __init__.py on ComfyUI builds lacking NonCausalViT3DDecoder, and ensure semantic_bridge dir exists
$T8Init = Join-Path $ComfyRoot "custom_nodes\comfyui-minimax-h3-audio-T8\__init__.py"
if (Test-Path -LiteralPath $T8Init) {
    $t8Raw = Get-Content -LiteralPath $T8Init -Raw -Encoding UTF8
    if ($t8Raw) {
        $t8Patched = [regex]::Replace(
            $t8Raw,
            "class _PiH3Extension\(_AnyFlow2Extension\):\r?\n([ \t]+)async def get_node_list\(self\):\r?\n([ \t]+)from \.h3_t8\.nodes_pih3 import NODES\r?\n([ \t]+)return \[\*\(await super\(\)\.get_node_list\(\)\), \*NODES\]",
            { param($m) "class _PiH3Extension(_AnyFlow2Extension):`n$($m.Groups[1].Value)async def get_node_list(self):`n$($m.Groups[2].Value)try:`n$($m.Groups[2].Value)    from .h3_t8.nodes_pih3 import NODES`n$($m.Groups[2].Value)except ImportError:`n$($m.Groups[2].Value)    return await super().get_node_list()`n$($m.Groups[2].Value)return [*(await super().get_node_list()), *NODES]" }
        )
        if ($t8Patched -ne $t8Raw) {
            [System.IO.File]::WriteAllText($T8Init, $t8Patched, (New-Object System.Text.UTF8Encoding($false)))
        }
    }
}
$T8Legacy = Join-Path $ComfyRoot "custom_nodes\comfyui-minimax-h3-audio-T8\h3_t8\modular_sampling\legacy_pass_through_nodes.py"
if (Test-Path -LiteralPath $T8Legacy) {
    $lRaw = Get-Content -LiteralPath $T8Legacy -Raw -Encoding UTF8
    $lOld = "schema.hidden = [io.Hidden.execution_list, io.Hidden.unique_id]"
    $lNew = 'schema.hidden = [h for h in (getattr(io.Hidden, "execution_list", None), io.Hidden.unique_id) if h is not None]'
    if ($lRaw -and $lRaw.Contains($lOld)) {
        [System.IO.File]::WriteAllText($T8Legacy, $lRaw.Replace($lOld, $lNew), (New-Object System.Text.UTF8Encoding($false)))
    }
}
$T8SbDir = Join-Path $ComfyRoot "models\semantic_bridge\t8_compat"
if (-not (Test-Path -LiteralPath $T8SbDir)) {
    New-Item -ItemType Directory -Path $T8SbDir -Force | Out-Null
}
Ensure-CustomNode -Name "ComfyUI-MiniMax-H3-Audio-Guide-Feather" -Url "https://github.com/wjc573/ComfyUI-MiniMax-H3-Audio-Guide-Feather.git"
Ensure-CustomNode -Name "ComfyUI-H3-Motion-Context" -Url "https://github.com/NikoDemon80/ComfyUI-H3-Motion-Context.git"
Ensure-CustomNode -Name "ComfyUI-H3-Context-Noise" -Url "https://github.com/beijinren/ComfyUI-H3-Context-Noise.git"
Ensure-CustomNode -Name "Comfyui-audioLength" -Url "https://github.com/princepainter/Comfyui-audioLength.git"

# Compatibility shim for ComfyUI installs predating built-in ConcatenateVideo
$ConcatShimSrc = Join-Path $PSScriptRoot "mtnode_concat_video_shim.py"
if (Test-Path -LiteralPath $ConcatShimSrc) {
    $ConcatShimDir = Join-Path $ComfyRoot "custom_nodes\mtnode_concat_video_shim"
    if (-not (Test-Path -LiteralPath $ConcatShimDir)) {
        New-Item -ItemType Directory -Path $ConcatShimDir -Force | Out-Null
    }
    Copy-Item -LiteralPath $ConcatShimSrc -Destination (Join-Path $ConcatShimDir "__init__.py") -Force
}

# Idempotent: the newer ComfyUI MiniMaxH3ReferenceToVideo uses io.Autogrow nested refs while the plugin sends
# flat keys, so execute needs **legacy_refs to fold flat keys, otherwise it throws comfy_execution_error.
$RefsPatch = Join-Path $PSScriptRoot "patch_h3_autogrow_refs.py"
if (Test-Path -LiteralPath $RefsPatch) {
    Write-Host "Patching MiniMaxH3ReferenceToVideo to fold flat ref keys..."
    & $VenvPy $RefsPatch
    if ($LASTEXITCODE -ne 0) { throw "patch_h3_autogrow_refs failed" }
}

$PatchPy = Join-Path $PSScriptRoot "patch_comfy_kitchen_typing.py"
if (Test-Path -LiteralPath $PatchPy) {
    Write-Host "Patching comfy_kitchen typing for torch.infer_schema..."
    & $VenvPy $PatchPy
    if ($LASTEXITCODE -ne 0) { throw "patch_comfy_kitchen_typing failed" }
}

Write-Host "Smoke: torch cuda + comfy_kitchen typing..."
& $VenvPy -c @"
import torch, torchvision, torchaudio
assert torch.cuda.is_available(), 'cuda not available'
assert torch.__version__.startswith('2.9.1') and 'cu130' in torch.__version__, 'need torch>=2.9.1+cu130, got ' + torch.__version__
print('torch', torch.__version__, 'cuda ok', torch.__file__)
try:
    import comfy_kitchen
    print('comfy_kitchen ok')
except Exception as e:
    raise SystemExit('comfy_kitchen import failed: ' + str(e))
"@
if ($LASTEXITCODE -ne 0) { throw "CUDA / comfy_kitchen smoke failed" }

# Post-processing deps smoke: the streaming upscale / interpolation scripts run in this venv and
# need torch / av / numpy / kornia for real. cv2 is optional there (they fall back to a torch
# resize) but still wanted: report it loudly instead of failing the install, and let the host
# readiness probe point at "re-run the install" when it is missing.
# NB: keep this probe free of double quotes -- a here-string with embedded " is mangled when
# Windows PowerShell 5.1 passes it to a native command (the python source gets truncated).
Write-Host "Smoke: post-processing deps (torch / av / numpy / kornia / cv2)..."
$depsProbe = @"
import importlib.util
must = ['torch', 'av', 'numpy', 'kornia']
bad = []
for m in must:
    try:
        ok = importlib.util.find_spec(m) is not None
    except Exception:
        ok = False
    print(('  ok ' if ok else '  MISSING ') + m)
    if not ok:
        bad.append(m)
try:
    has_cv2 = importlib.util.find_spec('cv2') is not None
except Exception:
    has_cv2 = False
print(('  ok cv2' if has_cv2 else '  MISSING cv2 (optional)'))
if bad:
    raise SystemExit('post-processing deps missing: ' + ','.join(bad))
"@
$prevEap = $ErrorActionPreference
$ErrorActionPreference = "Continue"
try {
    $depsOut = @(& $VenvPy -c $depsProbe 2>&1)
    $depsCode = $LASTEXITCODE
} finally {
    $ErrorActionPreference = $prevEap
}
foreach ($l in $depsOut) { Write-Host ([string]$l) }
if ($depsCode -ne 0) {
    throw "post-processing deps smoke failed (torch / av / numpy / kornia are required by the stream upscale / interp scripts)"
}
$cv2Missing = @($depsOut | Where-Object { ([string]$_) -match '^\s*MISSING cv2' }).Count -gt 0
if ($cv2Missing) {
    Write-Host "[h3-setup] [warn] opencv (cv2) is not importable in this venv: stream upscale / interp fall back to a torch resize (post-processing still runs), but ComfyUI nodes that import cv2 will fail. Re-run the install (or pip install opencv-python-headless) once a pip mirror serves it."
}

# Sage Attention is NOT installed here on purpose: it is a **mandatory** part of the H3 backend
# now, and it is installed by install.ps1's own "sage" step (scripts/sage_install.py) right after
# the venv -- because the prebuilt sageattention wheel must be picked to match this venv's Python /
# torch / CUDA major versions (PyPI only carries the old sageattention 1.0.6), and because a
# failure there has to fail the install (or warn when MT_H3_SAGE_EXEMPT=1 declares the exemption).
# Do not duplicate the logic here: one installer, one verdict.

Write-Host "Setup complete. Next: .\scripts\download_models.ps1"
