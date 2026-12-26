@echo off
cd /d %~dp0\..
set HOST=127.0.0.1
if "%PORT%"=="" set PORT=3000
start "" npm start
timeout /t 2 >nul
start "" "http://127.0.0.1:%PORT%"
