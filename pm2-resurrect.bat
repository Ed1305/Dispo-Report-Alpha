@echo off
cd /d "%~dp0"
call "%AppData%\npm\pm2.cmd" resurrect
