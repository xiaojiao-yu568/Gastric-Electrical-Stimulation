@echo off
title Flash DDS-Link (OLED + AD9833 + web cmd)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0flash.ps1" "%~dp0firmware\ddslink.hex"
pause
