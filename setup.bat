@echo off
rem ============================================================
rem  GhostType Studio - first-run setup (Windows)
rem  Run this from the folder that contains package.json
rem  (the INNER "on-sloth-main" folder if Windows made two).
rem  It checks prerequisites, installs dependencies and tells
rem  you exactly how to start the app.
rem ============================================================
setlocal
cd /d "%~dp0"

echo ============================================================
echo   GhostType Studio - first-run setup
echo ============================================================

where node >nul 2>nul
if errorlevel 1 (
  echo [X] Node.js was not found.
  echo     Install the LTS version from https://nodejs.org,
  echo     then open a NEW terminal and run setup.bat again.
  exit /b 1
)
for /f "delims=" %%v in ('node --version') do set NODE_VER=%%v
echo [OK] Node.js %NODE_VER%

where cargo >nul 2>nul
if errorlevel 1 (
  echo [X] Rust was not found.
  echo     Install it from https://rustup.rs
  echo     Windows ALSO needs Visual Studio 2022 with the
  echo     "Desktop development with C++" workload.
  echo     Then open a NEW terminal and run setup.bat again.
  exit /b 1
)
for /f "delims=" %%v in ('cargo --version') do set CARGO_VER=%%v
echo [OK] %CARGO_VER%

echo.
echo [..] Installing npm dependencies - 1 to 3 minutes, once...
call npm install
if errorlevel 1 (
  echo [X] npm install failed - read the message above.
  exit /b 1
)

echo.
echo ============================================================
echo   SETUP COMPLETE
echo.
echo   Start the app:      npm run dev
echo   Build installer:    npm run build:app
echo.
echo   First start takes 3-10 minutes (Rust compiles once).
echo   When you see the big "GHOSTTYPE IS RUNNING" banner,
echo   the app window is open and everything is built.
echo ============================================================
endlocal
