@echo off
cd /d "%~dp0"
set "PM2=%AppData%\npm\pm2.cmd"
if not exist "%PM2%" (
  echo Installing PM2...
  call npm install -g pm2
)

for /f "tokens=5" %%p in ('netstat -ano ^| findstr ":3848" ^| findstr "LISTENING"') do (
  tasklist /FI "PID eq %%p" 2>nul | findstr /I "node.exe" >nul && (
    wmic process where "ProcessId=%%p" get CommandLine 2>nul | findstr /I "pm2" >nul || taskkill /PID %%p /F >nul 2>nul
  )
)

call "%PM2%" delete dispo-report >nul 2>nul
call "%PM2%" start ecosystem.config.cjs
call "%PM2%" save

schtasks /Create /TN "Dispo-Report-PM2" /TR "cmd /c cd /d \"%~dp0\" && \"%PM2%\" resurrect" /SC ONLOGON /RL HIGHEST /F >nul 2>nul

echo.
echo Dispo-Report running under PM2 (auto-restart enabled)
echo Dashboard: http://localhost:3848
echo Scheduler: 09:00, 12:00, 15:00 Mon-Fri
echo Status:    "%PM2%" status
echo Logs:      "%PM2%" logs dispo-report
pause
