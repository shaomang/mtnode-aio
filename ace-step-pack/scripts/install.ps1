param(
  [string]$InstallDir = "",
  [string]$Variant = "recommended-light",
  [string]$Models = ""
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
$env:PYTHONIOENCODING = "utf-8"

. (Join-Path $PSScriptRoot "step.ps1")

function Write-Info([string]$msg) { Write-Host "[ace-step-install] $msg" }

function Test-Sha256([string]$filePath, [string]$expected) {
  if (-not (Test-Path $filePath)) { return $false }
  if (-not $expected) { return ((Get-Item $filePath).Length -gt 0) }
  $h = (Get-FileHash -Path $filePath -Algorithm SHA256).Hash.ToLowerInvariant()
  return ($h -eq $expected.ToLowerInvariant())
}

function Invoke-DownloadWithFallback([string]$url, [string]$destPath, [string]$sha256, [string]$msUrl = "") {
  if (Test-Sha256 $destPath $sha256) {
    Write-Info "Verified existing file: $destPath"
    return
  }
  $parent = Split-Path -Parent $destPath
  if ($parent -and -not (Test-Path $parent)) { New-Item -ItemType Directory -Force -Path $parent | Out-Null }

  $urls = New-Object System.Collections.ArrayList
  if ($msUrl) {
    [void]$urls.Add($msUrl)
  }
  if ($url -match "^https://huggingface\.co/") {
    $hfBase = if ($env:MT_HF_ENDPOINT) { $env:MT_HF_ENDPOINT } elseif ($env:HF_ENDPOINT) { $env:HF_ENDPOINT } else { "https://hf-mirror.com" }
    $hfMirror = $hfBase.TrimEnd("/")
    $mUrl = ($url -replace "^https://huggingface\.co", $hfMirror)
    if ($urls -notcontains $mUrl) { [void]$urls.Add($mUrl) }
    if ($urls -notcontains $url) { [void]$urls.Add($url) }
  } elseif ($url -match "^https://github\.com/") {
    $proxies = New-Object System.Collections.ArrayList
    if ($env:MT_GH_PROXY) {
      [void]$proxies.Add($env:MT_GH_PROXY.TrimEnd("/"))
    }
    $proxyRaw = if ($env:MTNODE_GH_PROXIES) { $env:MTNODE_GH_PROXIES } else { "https://gh-proxy.com,https://ghproxy.com,https://ghfast.top,https://ghproxy.net" }
    foreach ($p in ($proxyRaw -split "[\s,;]+")) {
      $pt = $p.Trim().TrimEnd("/")
      if ($pt -and ($proxies -notcontains $pt)) { [void]$proxies.Add($pt) }
    }
    foreach ($gp in $proxies) {
      $pu = "$gp/$url"
      if ($urls -notcontains $pu) { [void]$urls.Add($pu) }
    }
    if ($urls -notcontains $url) { [void]$urls.Add($url) }
  } else {
    if ($urls -notcontains $url) { [void]$urls.Add($url) }
  }

  $tmp = "$destPath.part"
  $lastErr = ""
  foreach ($u in $urls) {
    if (Test-Path $tmp) { Remove-Item -Force $tmp -ErrorAction SilentlyContinue }
    Write-Info "Downloading: $u"
    try {
      $prev = $ErrorActionPreference
      $ErrorActionPreference = "Continue"
      & curl.exe -sS -L --fail --connect-timeout 15 --speed-limit 10240 --speed-time 45 --retry 2 --retry-delay 2 -o $tmp $u
      $code = $LASTEXITCODE
      $ErrorActionPreference = $prev
      if ($code -eq 0 -and (Test-Path $tmp) -and (Test-Sha256 $tmp $sha256)) {
        Move-Item -Force $tmp $destPath
        Write-Info "Downloaded OK: $destPath"
        return
      }
      $lastErr = "curl exit=$code or sha256 mismatch for $u"
      Write-Info "Fallback triggered: $lastErr"
    } catch {
      $lastErr = "$($_.Exception.Message)"
      Write-Info "Fallback triggered: $lastErr"
    }
    if (Test-Path $tmp) { Remove-Item -Force $tmp -ErrorAction SilentlyContinue }
  }
  throw "Download failed for $destPath ($lastErr)"
}

function Expand-ZipFast([string]$zipPath, [string]$destDir) {
  if (-not (Test-Path $destDir)) { New-Item -ItemType Directory -Force -Path $destDir | Out-Null }
  $tarExe = Get-Command tar.exe -ErrorAction SilentlyContinue
  if ($tarExe) {
    $prev = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    & $tarExe.Source -xf $zipPath -C $destDir
    $code = $LASTEXITCODE
    $ErrorActionPreference = $prev
    if ($code -eq 0) { return }
    Write-Info "tar.exe failed (code=$code), falling back to Expand-Archive"
  }
  Expand-Archive -Path $zipPath -DestinationPath $destDir -Force
}

if (-not $InstallDir) {
  $InstallDir = Split-Path -Parent $PSScriptRoot
}
$manifestPath = Join-Path $InstallDir "manifest.json"
if (-not (Test-Path $manifestPath)) {
  throw "manifest.json missing in $InstallDir"
}
$manifest = Get-Content -Path $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json

Step-Begin "device" "" 5
$backend = "cpu"
try {
  $prev = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  $nv = & nvidia-smi --query-gpu=name --format=csv,noheader 2>$null
  $code = $LASTEXITCODE
  $ErrorActionPreference = $prev
  if ($code -eq 0 -and $nv) { $backend = "cuda" }
} catch {}
if ($backend -eq "cpu") {
  try {
    $gpus = Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue
    foreach ($g in $gpus) {
      if ($g.Name -match "AMD|Radeon|Intel|Arc") { $backend = "vulkan"; break }
    }
  } catch {}
}
Write-Info "Detected backend: $backend (universal runtime)"
Step-Ok "device" 12 "backend=$backend"

Step-Begin "runtime" "" 15
try {
  $rtDir = Join-Path $InstallDir "runtime"
  $exeHit = $null
  if (Test-Path $rtDir) {
    $exeHit = Get-ChildItem -Path $rtDir -Filter "ace-server.exe" -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
  }
  if (-not $exeHit) {
    $zipPath = Join-Path $InstallDir "downloads\ace-runtime.zip"
    Invoke-DownloadWithFallback $manifest.runtime.url $zipPath $manifest.runtime.sha256
    if (-not (Test-Path $rtDir)) { New-Item -ItemType Directory -Force -Path $rtDir | Out-Null }
    Expand-ZipFast $zipPath $rtDir
    Remove-Item -Force $zipPath -ErrorAction SilentlyContinue
    $exeHit = Get-ChildItem -Path $rtDir -Filter "ace-server.exe" -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
  }
  if (-not $exeHit) { throw "ace-server.exe not found after extracting runtime" }
  Step-Ok "runtime" 35 "exe=$($exeHit.FullName)"
} catch {
  Step-Fail "runtime" "$($_.Exception.Message)"
  throw
}

Step-Begin "weights" "" 40
try {
  $modelsDir = Join-Path $InstallDir "models"
  if (-not (Test-Path $modelsDir)) { New-Item -ItemType Directory -Force -Path $modelsDir | Out-Null }
  $vKey = if ($Variant -and $manifest.variants.$Variant) { $Variant } else { "recommended-light" }
  $items = @($manifest.shared) + @($manifest.variants.$vKey)
  foreach ($f in $items) {
    $dst = Join-Path $modelsDir $f.name
    Invoke-DownloadWithFallback $f.url $dst $f.sha256 $f.modelscopeUrl
  }
  Step-Ok "weights" 88 "variant=$vKey"
} catch {
  Step-Fail "weights" "$($_.Exception.Message)"
  throw
}

Step-Begin "verify" "" 90
try {
  $exeHit = Get-ChildItem -Path (Join-Path $InstallDir "runtime") -Filter "ace-server.exe" -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $exeHit) { throw "ace-server.exe missing" }
  $vKey = if ($Variant -and $manifest.variants.$Variant) { $Variant } else { "recommended-light" }
  foreach ($f in (@($manifest.shared) + @($manifest.variants.$vKey))) {
    $dst = Join-Path $InstallDir "models\$($f.name)"
    if (-not (Test-Path $dst)) { throw "Missing weight: $dst" }
  }
  Step-Ok "verify" 95 "verified"
} catch {
  Step-Fail "verify" "$($_.Exception.Message)"
  throw
}

Step-Begin "smoke" "" 96
try {
  if ($env:MT_SKIP_SMOKE -eq "1") {
    Step-Skip "smoke" "MT_SKIP_SMOKE=1"
  } else {
    $exeHit = Get-ChildItem -Path (Join-Path $InstallDir "runtime") -Filter "ace-server.exe" -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $exeHit) { throw "ace-server.exe missing" }
    $prev = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    $helpOut = & $exeHit.FullName --help 2>&1 | Out-String
    $helpCode = $LASTEXITCODE
    $ErrorActionPreference = $prev
    if ($helpCode -lt 0 -or $helpCode -gt 2) { throw "ace-server.exe --help failed (exit=$helpCode)" }
    if ($helpOut -notmatch "acestep\.cpp|Usage:") { throw "ace-server.exe --help returned unexpected output" }
    Step-Ok "smoke" 100 "ready"
  }
} catch {
  Step-Fail "smoke" "$($_.Exception.Message)"
  throw
}
