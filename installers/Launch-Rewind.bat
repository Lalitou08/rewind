@echo off
setlocal
cd /d "%~dp0.."

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 18+ is required. Install it from https://nodejs.org
  pause
  exit /b 1
)

echo Starting rewind local app...
node "%~dp0..\bin\rewind.js" app
pause
