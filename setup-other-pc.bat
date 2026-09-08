@echo off
cd /d "%~dp0"
set "PM2=%AppData%\npm\pm2.cmd"
set "PROJECT=%~dp0"
if "%PROJECT:~-1%"=="\" set "PROJECT=%PROJECT:~0,-1%"

echo ============================================
echo  Dispo-Report Alpha - setup on this PC
echo ============================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo ERROR: Node.js is not installed. Install from https://nodejs.org ^(LTS 20 or 22 recommended^)
  pause
  exit /b 1
)

if not exist ".env" (
  echo ERROR: .env is missing. Copy it from the old PC first.
  pause
  exit /b 1
)

echo [1/6] Installing npm packages...
call npm install
if errorlevel 1 goto :fail

echo [2/6] Applying Node 26 yargs patch...
call node scripts\fix-yargs-node26.cjs
if errorlevel 1 goto :fail

echo [3/6] Checking configuration...
call node check-system.cjs
if errorlevel 1 goto :fail

if not exist "%PM2%" (
  echo [4/6] Installing PM2 globally...
  call npm install -g pm2
) else (
  echo [4/6] PM2 already installed.
)

echo [5/6] Starting scheduler under PM2...
call "%PM2%" delete dispo-report-alpha >nul 2>nul
call "%PM2%" start ecosystem.config.cjs
call "%PM2%" save

echo [6/6] Installing silent logon startup...
(
echo ' Auto-generated - starts Alpha scheduler at Windows logon ^(no window^)
echo Set shell = CreateObject^("WScript.Shell"^)
echo pm2 = shell.ExpandEnvironmentStrings^("%%AppData%%"^) ^& "\npm\pm2.cmd"
echo shell.Run """" ^& pm2 ^& """ resurrect", 0, True
echo shell.Run """" ^& pm2 ^& """ start """"%PROJECT%\ecosystem.config.cjs""""", 0, True
) > "%PROJECT%\pm2-resurrect-hidden.vbs"

copy /Y "%PROJECT%\pm2-resurrect-hidden.vbs" "%AppData%\Microsoft\Windows\Start Menu\Programs\Startup\pm2-resurrect-hidden.vbs" >nul

echo.
echo ============================================
echo  Setup complete
echo ============================================
echo  Dashboard: http://localhost:3849
echo  Schedule:  09:00, 12:00, 15:00 Mon-Fri
echo  Status:    "%PM2%" status
echo  Logs:      "%PM2%" logs dispo-report-alpha
echo.
echo If a slot was missed today, run:
echo   node run-cron-now.cjs 09
echo   node run-cron-now.cjs 12
echo   node run-cron-now.cjs 15
echo.
pause
exit /b 0

:fail
echo.
echo Setup failed. Fix the error above and run this script again.
pause
exit /b 1
