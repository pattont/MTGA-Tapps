@echo off
setlocal
cd /d "%~dp0"
if exist "venv\Scripts\python.exe" (
    "venv\Scripts\python.exe" scripts\parser_shadow.py --open %*
) else if exist "..\MTGA-Tapps\venv\Scripts\python.exe" (
    "..\MTGA-Tapps\venv\Scripts\python.exe" scripts\parser_shadow.py --open %*
) else (
    python scripts\parser_shadow.py --open %*
)
if errorlevel 1 pause
