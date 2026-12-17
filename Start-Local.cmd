@echo off
setlocal
cd /d "%~dp0"
set "HOST=127.0.0.1"
set "PORT=8788"
where node.exe >nul 2>&1
if errorlevel 1 (
  echo Please install Node.js 24 and try again.
  pause
  exit /b 1
)
node.exe server.mjs
if errorlevel 1 pause
