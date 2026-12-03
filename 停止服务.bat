@echo off
chcp 65001 >nul
title GES-100 停止服务
echo 正在停止 GES-100 服务...
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-NetTCPConnection -LocalPort 8788 -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique | ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }"
if exist "C:\ges100\mysql\bin\mysqladmin.exe" (
  "C:\ges100\mysql\bin\mysqladmin.exe" --host=127.0.0.1 --port=3307 --user=root shutdown >nul 2>&1
)
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-NetTCPConnection -LocalPort 3307 -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique | ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }"
echo 已停止。
timeout /t 2 >nul
