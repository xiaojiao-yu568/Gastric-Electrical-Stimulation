@echo off
title Flash Monthly-Salary-Cat (OLED animation only)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0flash.ps1" "%~dp0firmware\meowcat.hex"
pause
