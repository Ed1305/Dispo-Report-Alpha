@echo off
cd /d "%~dp0"
echo Starting Dispo-Report with PM2 (auto-restart enabled)...
where pm2 >nul 2>nul
if errorlevel 1 (
  echo PM2 not found. Installing globally...
  call npm install -g pm2
)
call pm2 start ecosystem.config.cjs
call pm2 save
echo.
echo Running. Dashboard: http://localhost:3847
echo Logs: pm2 logs dispo-report
echo Status: pm2 status
pause
