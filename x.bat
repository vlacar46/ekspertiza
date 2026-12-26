@echo off
setlocal EnableExtensions
cd /d "%~dp0"

set "PORT=8080"
set "URL=http://127.0.0.1:%PORT%/"
rem Phase 0: `x.bat bench` opens the test-only benchmark on the localhost origin (isolated storage from 127.0.0.1 production data).
if /I "%~1"=="bench" set "URL=http://localhost:%PORT%/tests/bench/benchmark.html"

echo.
echo  Napomena: u x.bat rezimu automatski backup i backup API launcher-a nisu dostupni.
echo  Za automatski backup i potpunu zastitu podataka pokrenite EkspertizaLauncher.exe.
echo.
echo  Anime4K Vector Clean Studio - lokalni server
echo  Folder: %CD%
echo  Adresa: %URL%
echo.
echo  Zaustavljanje: Ctrl+C u ovom prozoru
echo.

where python >nul 2>&1
if %ERRORLEVEL%==0 (
  start "" "%URL%"
  python -m http.server %PORT%
  goto :eof
)

where py >nul 2>&1
if %ERRORLEVEL%==0 (
  start "" "%URL%"
  py -3 -m http.server %PORT%
  goto :eof
)

where node >nul 2>&1
if %ERRORLEVEL%==0 (
  start "" "%URL%"
  npx --yes serve -l %PORT% .
  goto :eof
)

echo [!] Nije nadjen Python ni Node.js.
echo.
echo Instaliraj jedno od ovoga:
echo   - Python 3: https://www.python.org/downloads/
echo     (tokom instalacije ukljuci "Add python.exe to PATH")
echo   - Node.js:  https://nodejs.org/
echo.
echo Posle instalacije ponovo pokreni start-server.bat
echo.
pause
exit /b 1
