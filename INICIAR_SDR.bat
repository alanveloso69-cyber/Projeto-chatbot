@echo off
title SDR B2B Prospector - Klyon Digital
cd /d "%~dp0"
echo ========================================================
echo   Iniciando SDR B2B Prospector (WhatsApp X1 + Gemini)
echo ========================================================
echo.
start "" "http://localhost:3000"
call npm start
pause
