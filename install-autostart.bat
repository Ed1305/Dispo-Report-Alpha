@echo off
cd /d "%~dp0"
echo Installing PM2 if needed...
where pm2 >nul 2>nul
if errorlevel 1 call npm install -g pm2

echo Starting Dispo-Report under PM2...
call pm2 delete dispo-report >nul 2>nul
call pm2 start ecosystem.config.cjs
call pm2 save

echo Registering Windows logon task...
set "NODE=%ProgramFiles%\nodejs\node.exe"
set "PM2=%AppData%\npm\pm2.cmd"
if not exist "%PM2%" set "PM2=pm2"
schtasks /Create /TN "Dispo-Report-PM2" /TR "cmd /c cd /d \"%~dp0\" && \"%PM2%\" resurrect" /SC ONLOGON /RL HIGHEST /F >nul 2>nul

echo.
echo Done. Dashboard: http://localhost:3848
echo Status:  pm2 status
echo Logs:    pm2 logs dispo-report
pause
