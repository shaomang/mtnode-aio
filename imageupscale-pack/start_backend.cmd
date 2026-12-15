@echo off
setlocal
REM Manual launcher for the SeedVR2 Image Super-Resolution ComfyUI backend (port 8193).
REM The MTNode host starts the very same command itself (imageupscale/main-imageupscale.js);
REM use this only for debugging outside MTNode.
chcp 65001 >nul
set "PYTHONIOENCODING=utf-8"
set "PYTHONUNBUFFERED=1"
cd /d "%~dp0"
if not exist "ComfyUI\main.py" (
  echo [ERROR] ComfyUI missing. Run the plugin installer first.
  exit /b 1
)
if not exist "ComfyUI\venv\Scripts\python.exe" (
  echo [ERROR] venv missing. Run the plugin installer first.
  exit /b 1
)
echo Starting ComfyUI SeedVR2 Image Super-Resolution on 127.0.0.1:8193 ...
cd ComfyUI
venv\Scripts\python.exe main.py --listen 127.0.0.1 --port 8193 --disable-auto-launch %*
