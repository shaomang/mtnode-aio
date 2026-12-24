param(
  [string]$InstallDir = "",
  [string]$Variant = "q8_0",
  [string]$Models = ""
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
$env:PYTHONIOENCODING = "utf-8"

. (Join-Path $PSScriptRoot "step.ps1")

function Write-Info([string]$msg) { Write-Host "[ace-flash-install] $msg" }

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

function Detect-RuntimeProfile() {
  try {
    $prev = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    $nv = & nvidia-smi --query-gpu=driver_version --format=csv,noheader 2>$null
    $code = $LASTEXITCODE
    $ErrorActionPreference = $prev
    if ($code -eq 0 -and $nv) {
      $line = ($nv | Select-Object -First 1).ToString().Trim()
      $major = 0
      if ($line -match "^(\d+)") { $major = [int]$Matches[1] }
      if ($major -ge 580) { return "cuda13" }
      return "cuda12"
    }
  } catch {}
  try {
    $gpus = Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue
    foreach ($g in $gpus) {
      if ($g.Name -match "AMD|Radeon|Intel|Arc") { return "vulkan" }
    }
  } catch {}
  return "cpu"
}

function Find-LocalCudaDll([string]$dllName, [string]$installDir, [string]$majorVer) {
  $parentDir = Split-Path -Parent $installDir
  if ($parentDir -and (Test-Path $parentDir)) {
    $sibs = Get-ChildItem -Path $parentDir -Directory -ErrorAction SilentlyContinue
    foreach ($s in $sibs) {
      foreach ($sub in @(
        (Join-Path $s.FullName "runtime"),
        (Join-Path $s.FullName ".venv\Lib\site-packages\torch\lib"),
        (Join-Path $s.FullName ".pylibs\torch\lib")
      )) {
        $cand = Join-Path $sub $dllName
        if ((Test-Path $cand) -and ((Get-Item $cand).Length -gt 0)) {
          return $cand
        }
      }
    }
  }
  $cudaRoot = "C:\Program Files\NVIDIA GPU Computing Toolkit\CUDA"
  if (Test-Path $cudaRoot) {
    $dirs = Get-ChildItem -Path $cudaRoot -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -like "v$majorVer.*" } | Sort-Object Name -Descending
    foreach ($d in $dirs) {
      $cand = Join-Path $d.FullName "bin\$dllName"
      if ((Test-Path $cand) -and ((Get-Item $cand).Length -gt 0)) {
        return $cand
      }
    }
  }
  return $null
}

function Ensure-CudaDlls([string]$exeDir, [string]$profile, [string]$installDir, $manifest) {
  if (-not $manifest.cudaLibs) { return }
  if ($profile -eq "cuda13" -and $manifest.cudaLibs.cuda13) {
    foreach ($item in @($manifest.cudaLibs.cuda13)) {
      $dst = Join-Path $exeDir $item.name
      if ((Test-Path $dst) -and ((Get-Item $dst).Length -gt 0)) {
        Write-Info "Verified CUDA DLL: $($item.name)"
        continue
      }
      $local = Find-LocalCudaDll $item.name $installDir "13"
      if ($local) {
        Write-Info "Copying local CUDA DLL: $local -> $dst"
        Copy-Item -Force $local $dst
        continue
      }
      Invoke-DownloadWithFallback $item.url $dst ""
    }
  } elseif ($profile -eq "cuda12" -and $manifest.cudaLibs.cuda12) {
    $req = @($manifest.cudaLibs.cuda12.required)
    $missing = @()
    foreach ($name in $req) {
      $dst = Join-Path $exeDir $name
      if ((Test-Path $dst) -and ((Get-Item $dst).Length -gt 0)) { continue }
      $local = Find-LocalCudaDll $name $installDir "12"
      if ($local) {
        Write-Info "Copying local CUDA DLL: $local -> $dst"
        Copy-Item -Force $local $dst
      } else {
        $missing += $name
      }
    }
    if ($missing.Count -gt 0 -and $manifest.cudaLibs.cuda12.zipUrl) {
      $cuZip = Join-Path $installDir "downloads\cuda12-runtime.zip"
      Invoke-DownloadWithFallback $manifest.cudaLibs.cuda12.zipUrl $cuZip $manifest.cudaLibs.cuda12.zipSha256
      Expand-ZipFast $cuZip $exeDir
      Remove-Item -Force $cuZip -ErrorAction SilentlyContinue
    }
  }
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
$profile = Detect-RuntimeProfile
Write-Info "Detected runtime profile: $profile"
Step-Ok "device" 12 "profile=$profile"

Step-Begin "runtime" "" 15
try {
  $rtDir = Join-Path $InstallDir "runtime"
  $exeHit = $null
  if (Test-Path $rtDir) {
    $exeHit = Get-ChildItem -Path $rtDir -Filter "am-server.exe" -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
  }
  if (-not $exeHit) {
    $rtSpec = $manifest.runtimes.$profile
    if (-not $rtSpec) { throw "No runtime entry for profile $profile" }
    $zipPath = Join-Path $InstallDir "downloads\acemusic-$profile.zip"
    Invoke-DownloadWithFallback $rtSpec.url $zipPath $rtSpec.sha256
    if (-not (Test-Path $rtDir)) { New-Item -ItemType Directory -Force -Path $rtDir | Out-Null }
    Expand-ZipFast $zipPath $rtDir
    Remove-Item -Force $zipPath -ErrorAction SilentlyContinue
    $exeHit = Get-ChildItem -Path $rtDir -Filter "am-server.exe" -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
  }
  if (-not $exeHit) { throw "am-server.exe not found after extracting runtime" }
  Ensure-CudaDlls $exeHit.DirectoryName $profile $InstallDir $manifest
  Step-Ok "runtime" 35 "exe=$($exeHit.FullName)"
} catch {
  Step-Fail "runtime" "$($_.Exception.Message)"
  throw
}

Step-Begin "weights" "" 40
try {
  $modelsDir = Join-Path $InstallDir "models"
  if (-not (Test-Path $modelsDir)) { New-Item -ItemType Directory -Force -Path $modelsDir | Out-Null }
  $vKey = if ($Variant -and $manifest.variants.$Variant) { $Variant } else { "q8_0" }
  $items = @($manifest.decoder) + @($manifest.variants.$vKey)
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
  $exeHit = Get-ChildItem -Path (Join-Path $InstallDir "runtime") -Filter "am-server.exe" -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $exeHit) { throw "am-server.exe missing" }
  $exeDir = $exeHit.DirectoryName
  if ($profile -eq "cuda13") {
    foreach ($dll in @("cublas64_13.dll", "cublasLt64_13.dll")) {
      $p = Join-Path $exeDir $dll
      if (-not (Test-Path $p)) { throw "Missing CUDA 13 DLL: $p" }
    }
  } elseif ($profile -eq "cuda12") {
    foreach ($dll in @("cublas64_12.dll", "cublasLt64_12.dll")) {
      $p = Join-Path $exeDir $dll
      if (-not (Test-Path $p)) { throw "Missing CUDA 12 DLL: $p" }
    }
  }
  $vKey = if ($Variant -and $manifest.variants.$Variant) { $Variant } else { "q8_0" }
  foreach ($f in (@($manifest.decoder) + @($manifest.variants.$vKey))) {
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
    $exeHit = Get-ChildItem -Path (Join-Path $InstallDir "runtime") -Filter "am-server.exe" -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $exeHit) { throw "am-server.exe missing" }
    $prev = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    $helpOut = & $exeHit.FullName --help 2>&1 | Out-String
    $helpCode = $LASTEXITCODE
    $ErrorActionPreference = $prev
    if ($helpCode -lt 0 -or $helpCode -gt 2) { throw "am-server.exe --help failed (exit=$helpCode)" }
    if ($helpOut -notmatch "acemusic\.cpp|Usage:") { throw "am-server.exe --help returned unexpected output" }
    Step-Ok "smoke" 100 "ready"
  }
} catch {
  Step-Fail "smoke" "$($_.Exception.Message)"
  throw
}
