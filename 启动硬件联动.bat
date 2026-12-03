@echo off
title GES-100 Bridge 8799
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0bridge.ps1" %*
echo.
echo Bridge stopped. Press any key to close.
pause >nul
