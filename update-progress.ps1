<#
  更新安装期进度框（独立进程，不依赖主进程存活）
  ─────────────────────────────────────────────────────────────────────────────
  谁拉起它：updater.js 的 showInstallProgress —— 用户点「安装更新 / 重启并更新」、
  应用即将退出之前，主进程把这份脚本复制到 %LOCALAPPDATA%\MTNodeAIO-update\
  （**安装目录之外**：安装目录马上要被覆盖 / 改名），再用
  `cmd /c powershell -NoProfile -NonInteractive -STA -ExecutionPolicy Bypass -WindowStyle Hidden -File …`
  以 windowsHide + stdio ignore 拉起（不带 detached，理由与 update-swap.js 一致：detached 会给
  cmd / powershell 各发一只可见黑终端）。

  为什么必须有这么一只窗：就地静默安装（NSIS /S）与退出瞬间交换这两条路都会先把应用关掉，
  再从「应用没了」到「新版本起来」之间有 20 秒甚至更久的完全静默 —— 用户看不到任何东西，
  就会以为更新失败 / 去手动再点图标，那正好撞上正在被覆盖的安装目录（文件损坏的真实现场）。
  所以这里只做一件事：在应用已经退回桌面的那段时间里，屏幕上始终有一只**不需要用户操作**的
  进度框，装完新版本自己出现时它自动消失。

  进度口径（诚实优先）：静默 NSIS 不吐任何百分比，所以进度条走不确定态（跑马灯），
  真正的「进度感」由三件事给：阶段文案（正在关闭 / 正在安装 / 新版本已启动）、
  已用秒数、以及「请不要关闭窗口，请耐心等待」的提示。绝不假装一个精确百分比。
  （文案纪律：不上屏「文件损坏 / 数据丢失」这类内容 —— 用户要的只是一句耐心等待。）

  退出条件（任一成立即收窗，一个进程都不留）：
    · 发现新版本进程（安装目录里同名 exe、启动时间晚于本窗口）→ 正常收窗
    · AbortFile 出现（主进程发现安装器没起来，落了取消标记）→ 立刻收窗
    · 老进程 12 秒还没退（安装根本没开始，应用还在屏幕上）→ 收窗让开，不遮住应用
    · 超过 MaxWaitMs（默认 180 秒）→ 切成失败态：给一句可照做的说明 + 一颗「重新打开 MTNode」

  结果与日志：追加到 update-progress.log（排障时先看这一份）。
#>
param(
  [int]$AppPid = 0,
  [string]$InstallDir = "",
  [string]$ExeName = "MTNodeAIO.exe",
  [string]$NewVersion = "",
  [string]$LogFile = "",
  [string]$AbortFile = "",
  [int]$MaxWaitMs = 180000,
  [int]$StillRunningMs = 12000
)

$ErrorActionPreference = "Continue"
$ProgressPreference = "SilentlyContinue"
$script:StartedAt = Get-Date
$script:Closed = $false
$script:Failed = $false
$script:LastStage = ""
$script:Timer = $null
$script:Window = $null
$script:ExePath = ""
if ($InstallDir -and $ExeName) {
  try { $script:ExePath = Join-Path $InstallDir $ExeName } catch { }
}
# 自己的 CWD 绝不能停在安装目录：进程的工作目录也持着目录句柄（就地安装要覆盖它）
try { Set-Location -LiteralPath $env:SystemRoot -ErrorAction Stop } catch { }

function Write-Log([string]$msg) {
  if (-not $LogFile) { return }
  $line = "[{0}] {1}" -f (Get-Date).ToString("yyyy-MM-dd HH:mm:ss.fff"), $msg
  try { Add-Content -LiteralPath $LogFile -Value $line -Encoding UTF8 } catch { }
}

function Test-AppAlive([int]$id) {
  if ($id -le 0) { return $false }
  try { return [bool](Get-Process -Id $id -ErrorAction SilentlyContinue) } catch { return $false }
}

# 新版本进程：**按 exe 完整路径认**（Get-Process -Name 用的是进程内部名，不是文件名 —— 复制一份
# notepad.exe 改名后 -Name 一个都认不到，实测踩过），再看启动时间不早于本窗口。
# 老实例的渲染 / GPU 子进程路径相同但启动时间在 StartedAt 之前，被时间这条判据挡掉。
# 全进程枚举比较贵（~200 个），所以内部自带 1.5 秒节流。
$script:NextScanAt = [DateTime]::MinValue
function Find-NewAppPid {
  if (-not $script:ExePath) { return 0 }
  $now = Get-Date
  if ($now -lt $script:NextScanAt) { return 0 }
  $script:NextScanAt = $now.AddMilliseconds(1500)
  $procs = @()
  try { $procs = @(Get-Process -ErrorAction SilentlyContinue) } catch { return 0 }
  foreach ($p in $procs) {
    try {
      if ($p.Id -eq $AppPid) { continue }
      $pth = ""
      try { $pth = [string]$p.Path } catch { continue }
      if (-not $pth) { continue }
      if (-not [string]::Equals($pth, $script:ExePath, [System.StringComparison]::OrdinalIgnoreCase)) { continue }
      $started = $null
      try { $started = $p.StartTime } catch { }
      if (-not $started) { continue }
      if ($started -lt $script:StartedAt.AddSeconds(-2)) { continue }
      Write-Log ("发现新版本进程: id={0} name={1} path={2} start={3}" -f $p.Id, $p.ProcessName, $pth, $started)
      return [int]$p.Id
    } catch { }
  }
  return 0
}

# ── 界面（WPF；静默安装期间唯一还留在屏幕上的东西） ─────────────────────────
$xaml = @'
<Window xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
        Title="MTNode 更新" Width="440" Height="238"
        WindowStartupLocation="CenterScreen" ResizeMode="NoResize"
        WindowStyle="SingleBorderWindow" Topmost="True"
        Background="#1E2026"
        FontFamily="Microsoft YaHei UI, Segoe UI">
  <Grid Margin="22,18,22,16">
    <Grid.RowDefinitions>
      <RowDefinition Height="Auto"/>
      <RowDefinition Height="Auto"/>
      <RowDefinition Height="Auto"/>
      <RowDefinition Height="Auto"/>
      <RowDefinition Height="Auto"/>
      <RowDefinition Height="*"/>
      <RowDefinition Height="Auto"/>
    </Grid.RowDefinitions>
    <TextBlock x:Name="Headline" Grid.Row="0" Text="正在更新 MTNode" FontSize="17" FontWeight="SemiBold" Foreground="#F2F4F8"/>
    <TextBlock x:Name="Subline" Grid.Row="1" Margin="0,7,0,0" FontSize="12" Foreground="#9AA3B2" TextWrapping="Wrap" LineHeight="19"/>
    <ProgressBar x:Name="Bar" Grid.Row="2" Margin="0,14,0,0" Height="6" IsIndeterminate="True" BorderThickness="0" Background="#2A2E38" Foreground="#4C8DFF"/>
    <TextBlock x:Name="Stage" Grid.Row="3" Margin="0,10,0,0" FontSize="12.5" Foreground="#E6EAF2" Text="正在关闭 MTNode…"/>
    <TextBlock x:Name="Elapsed" Grid.Row="4" Margin="0,4,0,0" FontSize="11.5" Foreground="#7C8698" Text=""/>
    <Button x:Name="Fix" Grid.Row="6" Content="重新打开 MTNode" Visibility="Collapsed" HorizontalAlignment="Left"
            Padding="14,6" Background="#4C8DFF" Foreground="#FFFFFF" BorderThickness="0" FontSize="12"/>
  </Grid>
</Window>
'@

try { Add-Type -AssemblyName PresentationFramework -ErrorAction Stop } catch {
  Write-Log ("WPF 加载失败，无法显示进度框: " + $_.Exception.Message)
  exit 1
}
try {
  $script:Window = [Windows.Markup.XamlReader]::Parse($xaml)
} catch {
  Write-Log ("进度框 XAML 解析失败: " + $_.Exception.Message)
  exit 1
}

$headline = $script:Window.FindName("Headline")
$subline = $script:Window.FindName("Subline")
$bar = $script:Window.FindName("Bar")
$stageText = $script:Window.FindName("Stage")
$elapsedText = $script:Window.FindName("Elapsed")
$fixBtn = $script:Window.FindName("Fix")

# 副行只说两句：装完会自动打开、以及「别关窗、耐心等」。
# 不写文件损坏 / 数据丢失这类内容（用户明确要求：只提示不要关闭窗口、耐心等待）。
$verText = if ($NewVersion) { "新版本 v" + $NewVersion } else { "新版本" }
$subline.Text = "正在安装" + $verText + "，完成后会自动打开 MTNode。`n请不要关闭窗口，请耐心等待。"

Write-Log ("进度框启动: appPid={0} install={1} exe={2} {3} pid={4}" -f $AppPid, $InstallDir, $ExeName, $NewVersion, $PID)

function Close-Window([string]$why) {
  if ($script:Closed) { return }
  $script:Closed = $true
  Write-Log ("关闭进度框: " + $why + "（累计 " + [int](((Get-Date) - $script:StartedAt).TotalSeconds) + " 秒）")
  try { if ($script:Timer) { $script:Timer.Stop() } } catch { }
  try { if ($script:Window) { $script:Window.Close() } } catch { }
}

function Set-Stage([string]$text) {
  if ($text -eq $script:LastStage) { return }
  $script:LastStage = $text
  try { $stageText.Text = $text } catch { }
}

function Show-Failed([int]$elapsedSec) {
  if ($script:Failed) { return }
  $script:Failed = $true
  Write-Log ("等新版本超时（{0} 秒）：切到失败态" -f $elapsedSec)
  try {
    $headline.Text = "更新还没有完成"
    $subline.Text = "已经等了 {0} 秒。可以点下面的按钮重新打开 MTNode。" -f $elapsedSec
    $bar.IsIndeterminate = $false
    $bar.Value = 100
    $bar.Foreground = New-Object System.Windows.Media.SolidColorBrush ([System.Windows.Media.Color]::FromRgb(229, 72, 77))
    $stageText.Text = "更新可能被中断了"
    $fixBtn.Visibility = "Visible"
  } catch { }
  try { if ($script:Timer) { $script:Timer.Stop() } } catch { }
}

$fixBtn.Add_Click({
  try {
    if ($script:ExePath -and (Test-Path -LiteralPath $script:ExePath)) {
      Start-Process -FilePath $script:ExePath -WorkingDirectory $InstallDir | Out-Null
      Write-Log "用户点了「重新打开 MTNode」，已拉起 exe"
    } else {
      Write-Log "用户在失败态点了「重新打开 MTNode」，但 exe 不存在"
    }
  } catch {
    Write-Log ("重新打开 MTNode 失败: " + $_.Exception.Message)
  }
  Close-Window "manual_relaunch"
})

function Update-State {
  if ($script:Closed -or $script:Failed) { return }
  $elapsedSec = [int](((Get-Date) - $script:StartedAt).TotalSeconds)
  try { $elapsedText.Text = ("已用时 {0} 秒 · 安装期间无需任何操作" -f $elapsedSec) } catch { }

  if ($AbortFile -and (Test-Path -LiteralPath $AbortFile)) {
    Close-Window "aborted_by_host"
    return
  }

  $newPid = Find-NewAppPid
  if ($newPid -gt 0) {
    Set-Stage "新版本已启动"
    Close-Window ("new_app_pid=" + $newPid)
    return
  }

  if (Test-AppAlive $AppPid) {
    Set-Stage "正在关闭 MTNode…"
    # 老进程一直不退 = 安装根本没开始（应用还在屏幕上）：收窗让开，别遮着它
    if ($elapsedSec * 1000 -ge $StillRunningMs) { Close-Window "app_still_running" }
    return
  }

  Set-Stage "正在安装新版本…"
  if ($elapsedSec * 1000 -ge $MaxWaitMs) { Show-Failed $elapsedSec }
}

$script:Timer = New-Object System.Windows.Threading.DispatcherTimer
$script:Timer.Interval = [TimeSpan]::FromMilliseconds(400)
$script:Timer.Add_Tick({ Update-State })
$script:Timer.Start()

# 关窗外面的 X / Alt+F4 也让脚本干净退出（用户自己关掉不算失败，安装照旧）
$script:Window.Add_Closed({ Close-Window "window_closed" })

try {
  $script:Window.ShowDialog() | Out-Null
} catch {
  Write-Log ("进度框显示失败: " + $_.Exception.Message)
}

Close-Window "script_end"
Write-Log "进度框进程结束"
exit 0
