@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  echo Run the workbench first.
  pause
  exit /b 1
)
".venv\Scripts\python.exe" -X utf8 -m backend.private_store set-key
pause
