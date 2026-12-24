@echo off
setlocal
set OPENBLAS_NUM_THREADS=1
set OMP_NUM_THREADS=1
cd /d "%~dp0.."
if not exist ".venv\Scripts\python.exe" (
  where uv >nul 2>nul
  if errorlevel 1 (
    py -3.12 -m venv .venv || goto failed
    ".venv\Scripts\python.exe" -m pip install -r requirements.txt || goto failed
  ) else (
    uv venv --python 3.12 .venv || goto failed
    uv pip install --python ".venv\Scripts\python.exe" -r requirements.txt || goto failed
  )
)
".venv\Scripts\python.exe" -c "import nacl,qrcode,httpx,fastapi,openpyxl,rapidocr_onnxruntime" >nul 2>nul
if errorlevel 1 (
  where uv >nul 2>nul
  if errorlevel 1 (
    ".venv\Scripts\python.exe" -m ensurepip || goto failed
    ".venv\Scripts\python.exe" -m pip install -r requirements.txt || goto failed
  ) else (
    uv pip install --python ".venv\Scripts\python.exe" -r requirements.txt || goto failed
  )
)
if not exist "dist\index.html" (
  call npm ci || goto failed
  call npm run build || goto failed
)
".venv\Scripts\python.exe" -X utf8 scripts\launch.py
if errorlevel 1 goto failed
exit /b 0

:failed
echo Could not launch. See README.md for setup.
pause
exit /b 1
