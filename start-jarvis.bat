@echo off
title J.A.R.V.I.S. Tactical AI Core
cd /d "%~dp0"
echo [J.A.R.V.I.S.] Booting Tactical HUD Server...
start "" http://localhost:3085
node server/index.js
pause
