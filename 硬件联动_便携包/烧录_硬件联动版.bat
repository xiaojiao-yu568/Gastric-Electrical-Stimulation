@echo off
title Flash Hardware-Link (OLED + ST-LINK cmd)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0flash.ps1" "%~dp0firmware\hwlink.hex"
pause
