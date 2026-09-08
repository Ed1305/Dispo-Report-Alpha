@echo off
cd /d "%~dp0"
set "PM2=%AppData%\npm\pm2.cmd"
if not exist "%PM2%" set "PM2=pm2"

echo Stopping Alpha scheduler on THIS PC...
call "%PM2%" stop dispo-report-alpha >nul 2>nul
call "%PM2%" delete dispo-report-alpha >nul 2>nul
call "%PM2%" save

if exist "%AppData%\Microsoft\Windows\Start Menu\Programs\Startup\pm2-resurrect-hidden.vbs" (
  del "%AppData%\Microsoft\Windows\Start Menu\Programs\Startup\pm2-resurrect-hidden.vbs"
  echo Removed logon startup script for Alpha.
)

echo.
echo Alpha scheduler is OFF on this PC.
echo Run setup-other-pc.bat on the other PC instead.
pause
