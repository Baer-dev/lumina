@echo off
REM ============================================================================
REM  Lumina launcher (Hill A) - the whole app, one double-click.
REM  Builds the UI if needed, starts the backend (serves API + UI on :8000),
REM  waits a moment, then opens Lumina in a chromeless app-mode window.
REM ============================================================================

cd /d "%~dp0"

REM --- 1. Build the frontend if it hasn't been built yet ----------------------
if not exist "frontend\dist\index.html" (
  echo [lumina] First run: building the interface, one-time, about 20 seconds...
  pushd frontend
  call npm install
  call npm run build
  popd
)

REM --- 2. Activate the venv (if present) --------------------------------------
if exist "venv\Scripts\activate.bat" call "venv\Scripts\activate.bat"

REM --- 3. Start the backend in its own window ---------------------------------
echo [lumina] Starting Lumina...
start "Lumina backend" cmd /k "cd /d "%~dp0backend" && uvicorn app:app --host 127.0.0.1 --port 8000"

REM --- 4. Give the server a few seconds, then open the app-mode window --------
echo [lumina] Waiting a few seconds for the server to start...
timeout /t 4 /nobreak >nul

set "LURL=http://127.0.0.1:8000"

REM Open in an app-mode (chromeless) window. Edge and Chrome usually aren't on
REM the system PATH even when installed, so we check their real install paths
REM directly rather than relying on `where`. Fall back to a normal browser tab
REM only if neither is found.
set "EDGE=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
set "EDGE2=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
set "CHROME=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
set "CHROME2=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"

if exist "%EDGE%" (
  start "" "%EDGE%" --app=%LURL%
  goto done
)
if exist "%EDGE2%" (
  start "" "%EDGE2%" --app=%LURL%
  goto done
)
if exist "%CHROME%" (
  start "" "%CHROME%" --app=%LURL%
  goto done
)
if exist "%CHROME2%" (
  start "" "%CHROME2%" --app=%LURL%
  goto done
)
REM Last resort: the default browser (a normal tab — still fully works).
start "" "%LURL%"

:done
echo [lumina] Lumina is running. Close the "Lumina backend" window to stop it.
