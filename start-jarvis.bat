@echo off
title J.A.R.V.I.S. Tactical AI Core
cd /d "%~dp0"

where node >nul 2>&1
if errorlevel 1 (
    echo [J.A.R.V.I.S.] ERROR: Node.js is not installed.
    echo Please install Node.js ^(LTS^) from https://nodejs.org/ and try again.
    pause
    exit /b 1
)

if not exist "node_modules" (
    echo [J.A.R.V.I.S.] First-time setup: installing dependencies...
    call npm install
    if errorlevel 1 (
        echo [J.A.R.V.I.S.] ERROR: Failed to install dependencies.
        pause
        exit /b 1
    )
)

echo [J.A.R.V.I.S.] Booting Tactical HUD Server...
start "" http://localhost:3085
node server/index.js
pause
