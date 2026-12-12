# =============================================================================
# MOSS Image local backend installer (ComfyUI + SFT INT8 + Qwen3.5-9B W4A8 + FLUX2 VAE + Edit r64 LoRA).
#
# HARD RULE -- PURE ASCII, NO BOM.
# Step ids must match ../steps.json: disk / comfy / venv / weights / files / smoke
# =============================================================================
param(
  [string]$InstallDir = "",
  [int]$DiskHintGb = 35,
  [switch]$Force,
  [switch]$SkipWeights,
  [switch]$SkipSmoke,
  [switch]$IncludeBase,
  [string]$WeightsDir = ""
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }

. (Join-Path $PSScriptRoot 'step.ps1')

if (-not $env:HF_ENDPOINT) { $env:HF_ENDPOINT = 'https://hf-mirror.com' }
$env:PYTHONIOENCODING = 'utf-8'
$StepIds = @('disk', 'comfy', 'venv', 'weights', 'files', 'smoke')
$script:Seen = @{}
function Begin-Step([string]$id, [int]$pct) {
  $script:Seen[$id] = $true
  Step-Begin $id '' $pct
}
function Write-Head([string]$msg) { Write-Host ("[mossimage-install] " + $msg) }
function Fail([string]$id, [string]$code, [string]$msg, $params) {
  Step-Fail $id ([ordered]@{ code = $code; params = $params; message = $msg })
  Write-Head ("FAILED at " + $id + ": " + $msg)
  exit 1
}

function Test-Cuda([string]$py) {
  $old = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $out = & $py -c "import torch;print(int(torch.cuda.is_available()))" 2>&1
    $lines = @($out | ForEach-Object { ("" + $_).Trim() } | Where-Object { $_ -ne '' })
    if ($lines.Count -eq 0) { return $false }
    return ($lines[$lines.Count - 1] -eq '1')
  } catch { return $false } finally { $ErrorActionPreference = $old }
}

function Invoke-Native([string]$exe, [string[]]$exeArgs) {
  $old = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    & $exe @exeArgs 2>&1 | ForEach-Object { Write-Head $_ }
    return $LASTEXITCODE
  } finally { $ErrorActionPreference = $old }
}

function Get-PythonVersion([string]$exe, [string[]]$pre) {
  $old = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $out = & $exe @pre -c "import sys;print('%d.%d' % (sys.version_info[0], sys.version_info[1]))" 2>$null
    if ($LASTEXITCODE -ne 0) { return '' }
    $line = @($out | ForEach-Object { ("" + $_).Trim() } | Where-Object { $_ -match '^\d+\.\d+$' } | Select-Object -Last 1)
    if ($line.Count -eq 0) { return '' }
    return $line[0]
  } catch { return '' } finally { $ErrorActionPreference = $old }
}

function Get-UvPython([string]$v) {
  $old = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  try {
    $p = ((& uv python find $v 2>$null | Out-String).Trim())
    if ($LASTEXITCODE -ne 0) { return '' }
    return $p
  } catch { return '' } finally { $ErrorActionPreference = $old }
}

function Resolve-BasePython {
  $cands = @(
    @{ exe = 'py'; pre = @('-3.11') },
    @{ exe = 'py'; pre = @('-3.12') },
    @{ exe = 'python'; pre = @() },
    @{ exe = 'python3'; pre = @() }
  )
  if (Get-Command uv -ErrorAction SilentlyContinue) {
    foreach ($v in @('3.11', '3.12')) {
      $p = Get-UvPython $v
      if ($p -and (Test-Path $p)) { $cands += @{ exe = $p; pre = @() } }
    }
  }
  foreach ($c in $cands) {
    $v = Get-PythonVersion $c.exe $c.pre
    if ($v -eq '3.11' -or $v -eq '3.12') {
      return @{ exe = $c.exe; pre = $c.pre; version = $v }
    }
  }
  return $null
}

$MsRepo = 'Comfy-Org/MOSS-Image'
$HfRepo = 'Comfy-Org/MOSS-Image'
$MirrorRepo = 'Comfy-Org/MOSS-Image'

try {
  if (-not $InstallDir) { $InstallDir = Join-Path $env:LOCALAPPDATA 'pipeline-console\moss-image-local' }
  $InstallDir = [System.IO.Path]::GetFullPath($InstallDir)
  New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
  $ComfyDir = Join-Path $InstallDir 'ComfyUI'
  $ModelsDir = Join-Path $ComfyDir 'models'
  Write-Head ("install dir: " + $InstallDir)

  # ---------------------------------------------------------------- disk
  Begin-Step 'disk' 2
  try {
    $root = [System.IO.Path]::GetPathRoot($InstallDir)
    $freeGb = [math]::Round((New-Object System.IO.DriveInfo($root)).AvailableFreeSpace / 1GB, 1)
  } catch { $freeGb = -1 }
  if ($freeGb -ge 0 -and $freeGb -lt $DiskHintGb) {
    Fail 'disk' 'mossimage.disk.low_space' ("free disk about " + $freeGb + "GB, below the suggested " + $DiskHintGb + "GB") @{ free = $freeGb; want = $DiskHintGb }
  }
  Write-Head ("free disk: " + $freeGb + "GB")
  Step-Ok 'disk' 5

  # ---------------------------------------------------------------- comfy
  Begin-Step 'comfy' 8
  if (-not (Test-Path (Join-Path $ComfyDir 'main.py'))) {
    $zip = Join-Path $env:TEMP 'comfyui-mossimage.zip'
    $comfyZipUrls = @(
      'https://gh-proxy.com/https://github.com/comfyanonymous/ComfyUI/archive/refs/heads/master.zip',
      'https://codeload.github.com/comfyanonymous/ComfyUI/zip/refs/heads/master',
      'https://github.com/comfyanonymous/ComfyUI/archive/refs/heads/master.zip'
    )
    $ok = $false
    $extract = Join-Path $env:TEMP 'comfyui-mossimage-extract'
    foreach ($u in $comfyZipUrls) {
      try {
        Write-Head ("downloading ComfyUI: " + $u)
        if (Test-Path $zip) { Remove-Item $zip -Force }
        $code = Invoke-Native 'curl.exe' @('-L', '--fail', '--retry', '3', '--connect-timeout', '30', '--max-time', '900', '-o', $zip, $u)
        if ($code -ne 0 -or -not (Test-Path $zip) -or ((Get-Item $zip).Length -lt 1000000)) {
          Write-Head ("ComfyUI download failed (curl exit " + $code + ")")
          continue
        }
        $fh = [System.IO.File]::OpenRead($zip)
        try { $b1 = $fh.ReadByte(); $b2 = $fh.ReadByte() } finally { $fh.Close() }
        if ($b1 -ne 0x50 -or $b2 -ne 0x4B) {
          Write-Head 'ComfyUI archive is not a zip file'
          continue
        }
        if (Test-Path $extract) { Remove-Item $extract -Recurse -Force }
        Expand-Archive -Path $zip -DestinationPath $extract -Force
        $src = Get-ChildItem -Path $extract -Directory | Select-Object -First 1
        if (-not $src -or -not (Test-Path (Join-Path $src.FullName 'main.py'))) {
          Write-Head 'ComfyUI archive did not contain main.py'
          continue
        }
        if (Test-Path $ComfyDir) { Remove-Item $ComfyDir -Recurse -Force }
        Move-Item -Path $src.FullName -Destination $ComfyDir
        $ok = $true
        break
      } catch {
        Write-Head ("ComfyUI download/extract failed: " + $_.Exception.Message)
      }
    }
    if (-not $ok) { Fail 'comfy' 'mossimage.comfy.download_failed' 'could not download the ComfyUI source archive' @{ urls = ($comfyZipUrls -join ' '); tail = '' } }
  } else {
    Write-Head 'ComfyUI already present'
  }
  Step-Ok 'comfy' 20

  # ---------------------------------------------------------------- venv
  Begin-Step 'venv' 25
  $Py = Join-Path $ComfyDir 'venv\Scripts\python.exe'
  if (Test-Path $Py) {
    $venvVer = Get-PythonVersion $Py @()
    if ($venvVer -eq '3.11' -or $venvVer -eq '3.12') {
      Write-Head ("existing venv python: " + $venvVer)
    } else {
      Write-Head ("existing venv python " + $venvVer + " is not 3.11/3.12 -- recreating")
      Remove-Item (Join-Path $ComfyDir 'venv') -Recurse -Force
    }
  }
  if (-not (Test-Path $Py)) {
    $base = Resolve-BasePython
    if (-not $base -and (Get-Command uv -ErrorAction SilentlyContinue)) {
      if (-not $env:UV_PYTHON_INSTALL_MIRROR) {
        $env:UV_PYTHON_INSTALL_MIRROR = 'https://registry.npmmirror.com/-/binary/python-build-standalone'
      }
      foreach ($v in @('3.11', '3.12')) {
        Write-Head ("installing Python " + $v + " with uv")
        $code = Invoke-Native 'uv' @('python', 'install', $v)
        if ($code -ne 0) { continue }
        $p = Get-UvPython $v
        if ($p -and (Test-Path $p)) { $base = @{ exe = $p; pre = @(); version = $v }; break }
      }
    }
    if (-not $base) { Fail 'venv' 'mossimage.venv.no_python' 'no usable Python 3.11/3.12 found on PATH' @{ tail = '' } }
    Write-Head ("base python: " + $base.version + " (" + $base.exe + ")")
    $venvArgs = @($base.pre) + @('-m', 'venv', (Join-Path $ComfyDir 'venv'))
    $venvCode = Invoke-Native $base.exe $venvArgs
    if ($venvCode -ne 0) { Fail 'venv' 'mossimage.venv.create_failed' 'python -m venv failed' @{ venv = $Py; tail = '' } }
  }
  $pipIndex = if ($env:PIP_INDEX_URL) { $env:PIP_INDEX_URL } else { 'https://pypi.tuna.tsinghua.edu.cn/simple' }
  $pipIndexes = @($pipIndex, 'https://pypi.org/simple') | Select-Object -Unique
  $netArgs = @('--no-cache-dir', '--retries', '5', '--timeout', '30', '--disable-pip-version-check')
  $env:PIP_CONFIG_FILE = Join-Path $InstallDir 'pip.ini'
  Set-Content -Path $env:PIP_CONFIG_FILE -Encoding ASCII -Value @('[global]', 'no-cache-dir = true', ('index-url = ' + $pipIndex), 'timeout = 30', 'retries = 5')
  $env:PIP_EXTRA_INDEX_URL = 'https://pypi.org/simple'
  Write-Head ("pip config: " + $env:PIP_CONFIG_FILE)
  Invoke-Native $Py (@('-m', 'pip', 'install', '--upgrade', 'pip', '-i', $pipIndex) + $netArgs) | Out-Null

  function Install-CudaTorch([string]$py, [string]$idx, [string[]]$more) {
    $saved = $env:PIP_EXTRA_INDEX_URL
    $env:PIP_EXTRA_INDEX_URL = $idx
    try {
      return Invoke-Native $py (@('-m', 'pip', 'install') + $more + @('torch', 'torchvision', '--index-url', $idx) + $netArgs)
    } finally { $env:PIP_EXTRA_INDEX_URL = $saved }
  }

  Write-Head 'installing ComfyUI requirements'
  $reqOk = $false
  foreach ($idx in $pipIndexes) {
    $code = Invoke-Native $Py (@('-m', 'pip', 'install', '-r', (Join-Path $ComfyDir 'requirements.txt'), '-i', $idx) + $netArgs)
    if ($code -eq 0) { $reqOk = $true; break }
    Write-Head ("requirements install failed (exit " + $code + ") on " + $idx)
  }
  if (-not $reqOk) { Fail 'venv' 'mossimage.venv.pip_failed' 'ComfyUI requirements could not be installed' @{ venv = $Py; tail = '' } }
  $torchOk = $false
  foreach ($idx in @('https://download.pytorch.org/whl/cu128', 'https://mirrors.aliyun.com/pytorch-wheels/cu128', 'https://download.pytorch.org/whl/cu126')) {
    Write-Head ("installing torch from " + $idx)
    $code = Install-CudaTorch $Py $idx @('--force-reinstall', '--no-deps')
    if ($code -eq 0 -and (Test-Cuda $Py)) { $torchOk = $true; break }
    Write-Head ("torch install from " + $idx + " did not take (exit " + $code + ")")
  }
  if (-not $torchOk) { Fail 'venv' 'mossimage.venv.torch_failed' 'CUDA torch could not be installed' @{ venv = $Py; tail = '' } }
  Write-Head 'torch cuda: ok'
  Step-Ok 'venv' 50

  # ---------------------------------------------------------------- weights
  Begin-Step 'weights' 55
  $want = @(
    @{ rel = 'diffusion_models/moss_image_sft_int8_convrot.safetensors'; mb = 5413 },
    @{ rel = 'text_encoders/qwen3.5_9b_w4a8_gptq.safetensors'; mb = 7343 },
    @{ rel = 'vae/flux2-vae_small.safetensors'; mb = 249 },
    @{ rel = 'loras/moss_image_edit_lora_rank_64_bf16.safetensors'; mb = 297 }
  )
  if ($IncludeBase) {
    $want += @{ rel = 'diffusion_models/moss_image_base_int8_convrot.safetensors'; mb = 5413 }
  }
  $Complete = 0.995
  function Get-Needed([int]$mb) { return [int64]([double]$mb * 1000000 * $Complete) }
  function Test-Weight([string]$path, [int]$mb) {
    if (-not (Test-Path $path)) { return $false }
    return ((Get-Item $path).Length -ge (Get-Needed $mb))
  }
  function Fetch-One([string]$rel, [int]$mb) {
    $dest = Join-Path $ModelsDir ($rel -replace '/', '\')
    New-Item -ItemType Directory -Force -Path (Split-Path $dest -Parent) | Out-Null
    $expect = [int64]$mb * 1000000
    if (Test-Weight $dest $mb) { Write-Head ("present: " + $rel); return }
    if (Test-Path $dest) {
      $len = (Get-Item $dest).Length
      if ($len -lt [int64]($expect * 0.01) -or $len -gt [int64]($expect * 1.05)) {
        Write-Head ("dropping unusable partial " + $rel + " (" + $len + " bytes)")
        Remove-Item $dest -Force
      } else {
        Write-Head ("resuming " + $rel + " at " + $len + " of about " + $expect + " bytes")
      }
    }
    if ($WeightsDir) {
      foreach ($root in @($WeightsDir, (Join-Path $WeightsDir 'models'), (Join-Path $WeightsDir 'ComfyUI\models'))) {
        if (-not (Test-Path $root)) { continue }
        $cand = Join-Path $root ($rel -replace '/', '\')
        if (-not (Test-Path $cand)) { $cand = Join-Path $root (Split-Path $rel -Leaf) }
        if (-not (Test-Path $cand)) { continue }
        if (-not (Test-Weight $cand $mb)) {
          Write-Head ("skipping incomplete local copy " + $cand)
          continue
        }
        Write-Head ("copying from " + $cand)
        if (Test-Path $dest) { Remove-Item $dest -Force }
        Copy-Item $cand $dest -Force
        if (Test-Weight $dest $mb) { Write-Head ("copied: " + $rel); return }
        Write-Head 'copy did not produce a complete file, falling back to download'
        break
      }
    }
    $urls = @(
      ('https://www.modelscope.cn/models/' + $MsRepo + '/resolve/master/' + $rel),
      ('https://www.modelscope.cn/api/v1/models/' + $MsRepo + '/repo?Revision=master&FilePath=' + $rel),
      ($env:HF_ENDPOINT + '/' + $HfRepo + '/resolve/main/' + $rel),
      ($env:HF_ENDPOINT + '/' + $MirrorRepo + '/resolve/main/' + $rel)
    )
    foreach ($round in 1..2) {
      foreach ($u in $urls) {
        Write-Head ("downloading " + $rel + " <- " + $u)
        $code = Invoke-Native 'curl.exe' @('-L', '-sS', '--fail', '--retry', '3', '--retry-all-errors', '--retry-delay', '3', '-C', '-', '--connect-timeout', '30', '--speed-time', '60', '--speed-limit', '2048', '-o', $dest, $u)
        if (Test-Weight $dest $mb) { Write-Head ("done: " + $rel); return }
        $have = 0
        if (Test-Path $dest) { $have = (Get-Item $dest).Length }
        Write-Head ("incomplete (" + $have + " of about " + $expect + " bytes, curl exit " + $code + "), trying next source")
      }
    }
    if (Test-Path $dest) {
      Write-Head ("restarting " + $rel + " from zero (" + (Get-Item $dest).Length + " partial bytes discarded)")
      Remove-Item $dest -Force
    }
    foreach ($u in $urls) {
      Write-Head ("downloading " + $rel + " <- " + $u)
      $code = Invoke-Native 'curl.exe' @('-L', '-sS', '--fail', '--retry', '3', '--retry-all-errors', '--retry-delay', '3', '--connect-timeout', '30', '--speed-time', '60', '--speed-limit', '2048', '-o', $dest, $u)
      if (Test-Weight $dest $mb) { Write-Head ("done: " + $rel); return }
    }
    throw ("weight download failed: " + $rel)
  }
  if (-not $SkipWeights) {
    foreach ($w in $want) {
      try { Fetch-One $w.rel $w.mb }
      catch { Fail 'weights' 'mossimage.weights.download_failed' $_.Exception.Message @{ tail = '' } }
    }
  } else {
    Write-Head 'weights skipped (-SkipWeights)'
  }
  Step-Ok 'weights' 85

  # ---------------------------------------------------------------- files
  Begin-Step 'files' 90
  $required = @(
    @{ rel = 'main.py'; min = 5000 },
    @{ rel = 'venv\Scripts\python.exe'; min = 5000 }
  )
  foreach ($w in $want) { $required += @{ rel = ('models\' + ($w.rel -replace '/', '\')); min = (Get-Needed $w.mb) } }
  $missing = @()
  foreach ($r in $required) {
    $p = Join-Path $ComfyDir $r.rel
    if (-not (Test-Path $p)) { $missing += ($r.rel + ' [absent]'); continue }
    $len = (Get-Item $p).Length
    if ($len -lt $r.min) { $missing += ($r.rel + ' [' + $len + ' of at least ' + $r.min + ' bytes]') }
  }
  if ($missing.Count -gt 0) {
    Fail 'files' 'mossimage.files.missing' ('missing: ' + ($missing -join ', ')) @{ err = ($missing -join ', ') }
  }
  Step-Ok 'files' 94

  # ---------------------------------------------------------------- smoke
  Begin-Step 'smoke' 96
  if (-not $SkipSmoke) {
    $port = 0
    for ($p = 8194; $p -le 8217; $p++) {
      $free = $true
      try {
        $probe = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $p)
        $probe.Start(); $probe.Stop()
      } catch { $free = $false }
      if ($free) { $port = $p; break }
    }
    if ($port -eq 0) {
      Fail 'smoke' 'mossimage.smoke.backend_failed' 'no free port in 8194-8217 for the smoke run' @{ err = 'ports 8194-8217 busy'; tail = '' }
    }
    Write-Head ("smoke port: " + $port)
    $log = Join-Path $InstallDir 'install-smoke.log'
    foreach ($f in @($log, ($log + '.err'))) { if (Test-Path $f) { try { Remove-Item $f -Force } catch { } } }
    $proc = $null
    try {
      $proc = Start-Process -FilePath $Py -ArgumentList @('main.py', '--port', "$port", '--listen', '127.0.0.1', '--disable-auto-launch') -WorkingDirectory $ComfyDir -RedirectStandardOutput $log -RedirectStandardError ($log + '.err') -PassThru -WindowStyle Hidden
      $ready = $false
      $deadline = (Get-Date).AddSeconds(600)
      $waited = 0
      while ((Get-Date) -lt $deadline) {
        Start-Sleep -Seconds 2
        $waited += 2
        try {
          $r = Invoke-WebRequest -UseBasicParsing -Uri ("http://127.0.0.1:" + $port + "/object_info/CLIPLoader") -TimeoutSec 5
          if ($r.StatusCode -eq 200 -and $r.Content -match 'moss_image') { $ready = $true; break }
        } catch { }
        if ($proc.HasExited) { break }
        if (($waited % 60) -eq 0) { Write-Head ("waiting for ComfyUI on port " + $port + " (" + $waited + "s)") }
      }
      if (-not $ready) {
        $tail = ''
        try { $tail = (Get-Content $log -Tail 20 -Encoding UTF8) -join ' | ' } catch { }
        $err = 'CLIPLoader moss_image type missing on port ' + $port
        Fail 'smoke' 'mossimage.smoke.backend_failed' ('ComfyUI did not expose CLIPLoader moss_image (port ' + $port + ', log: ' + $tail + ')') @{ err = $err; tail = $tail }
      }
    } finally {
      if ($proc -and -not $proc.HasExited) { try { & taskkill /PID $proc.Id /T /F 2>&1 | Out-Null } catch { } }
    }
  }
  Set-Content -Path (Join-Path $InstallDir '.install-ok') -Value ("ok`n" + (Get-Date).ToString('o')) -Encoding ASCII
  Step-Ok 'smoke' 100
  Write-Head 'install finished'
  exit 0
} catch {
  Write-Head ("install failed: " + $_.Exception.Message)
  foreach ($id in $StepIds) { if (-not $script:Seen[$id]) { try { Step-Skip $id } catch { } } }
  exit 1
}
