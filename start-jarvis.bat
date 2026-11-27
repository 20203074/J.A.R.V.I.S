@echo off
setlocal
title J.A.R.V.I.S. Tactical AI Core
cd /d "%~dp0"

set "RUNTIME_NODE=%CD%\.runtime\node"
set "USE_PORTABLE=0"
set "NEED_RUNTIME=1"

if exist "%RUNTIME_NODE%\node.exe" (
    set "USE_PORTABLE=1"
    set "NEED_RUNTIME=0"
) else (
    where node >nul 2>&1
    if not errorlevel 1 call :check_system_node
)

if "%NEED_RUNTIME%"=="1" (
    powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\bootstrap-runtime.ps1"
    if errorlevel 1 (
        echo [J.A.R.V.I.S.] ERROR: Failed to prepare portable Node.js runtime.
        echo Please check your internet connection and try again.
        pause
        exit /b 1
    )
    set "USE_PORTABLE=1"
)

if "%USE_PORTABLE%"=="1" set "PATH=%RUNTIME_NODE%;%PATH%"

if not exist "node_modules\@google\genai" (
    echo [J.A.R.V.I.S.] First-time setup: installing dependencies...
    call npm.cmd install
    if errorlevel 1 (
        echo [J.A.R.V.I.S.] ERROR: Failed to install dependencies.
        pause
        exit /b 1
    )
)

echo [J.A.R.V.I.S.] Booting Tactical HUD Server...
start "" /b powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Milliseconds 1200; Start-Process 'http://localhost:3085'"
node server/index.js
pause
exit /b %errorlevel%

:check_system_node
set "NODE_VER="
for /f "delims=" %%v in ('node -v 2^>nul') do set "NODE_VER=%%v"
if not defined NODE_VER goto :eof
set "NODE_VER=%NODE_VER:v=%"
for /f "tokens=1 delims=." %%m in ("%NODE_VER%") do set "NODE_MAJOR=%%m"
if not defined NODE_MAJOR goto :eof
if %NODE_MAJOR% GEQ 22 set "NEED_RUNTIME=0"
goto :eof
