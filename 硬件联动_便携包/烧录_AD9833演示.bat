@echo off
title Flash AD9833 Demo (senior handle_test_2)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0flash.ps1" "%~dp0firmware\add9833_demo.hex"
pause
