@echo off
chcp 65001 >nul
title GES-100 胃电刺激治疗系统
setlocal
set "ROOT=%~dp0"
set "MYSQLD=C:\ges100\mysql\bin\mysqld.exe"
set "MYSQLADMIN=C:\ges100\mysql\bin\mysqladmin.exe"
set "NODE=%~dp0runtime\node-v24.9.0-win-x64\node.exe"

echo.
echo   GES-100 胃电刺激治疗系统
echo   ------------------------------------------
echo   正在检查数据库与服务...

rem ---------- 1. 启动 MySQL（端口 3307） ----------
powershell -NoProfile -ExecutionPolicy Bypass -Command "if(-not (Test-NetConnection -ComputerName 127.0.0.1 -Port 3307 -InformationLevel Quiet -WarningAction SilentlyContinue)){ Start-Process -FilePath 'C:\ges100\mysql\bin\mysqld.exe' -ArgumentList @('--no-defaults','--basedir=C:\ges100\mysql','--datadir=C:\ges100\data','--port=3307','--bind-address=127.0.0.1','--character-set-server=utf8mb4','--collation-server=utf8mb4_0900_ai_ci','--skip-log-bin','--max-connections=200','--console') -WindowStyle Minimized }"

powershell -NoProfile -ExecutionPolicy Bypass -Command "for($i=0;$i -lt 40;$i++){ if(Test-NetConnection -ComputerName 127.0.0.1 -Port 3307 -InformationLevel Quiet -WarningAction SilentlyContinue){ exit 0 }; Start-Sleep -Milliseconds 500 }; exit 1"
if errorlevel 1 (
  echo   [错误] 数据库启动失败，请确认 C:\ges100 目录完整。
  pause
  exit /b 1
)
echo   数据库已就绪：127.0.0.1:3307

rem ---------- 2. 启动 Node 后端（端口 8788） ----------
rem 只有 /api/health 返回 200 才算后端在运行；若端口被其它程序（如静态文件服务）占用，先清理再启动
powershell -NoProfile -ExecutionPolicy Bypass -Command "try{ $r=Invoke-WebRequest 'http://127.0.0.1:8788/api/health' -UseBasicParsing -TimeoutSec 3; if($r.StatusCode -eq 200){ exit 0 } }catch{}; exit 1"
if errorlevel 1 (
  powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-NetTCPConnection -LocalPort 8788 -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique | ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }"
  pushd "%ROOT%server"
  start "GES-100 Server" "%NODE%" server.js
  popd
  powershell -NoProfile -ExecutionPolicy Bypass -Command "for($i=0;$i -lt 40;$i++){ try{ $r=Invoke-WebRequest 'http://127.0.0.1:8788/api/health' -UseBasicParsing -TimeoutSec 2; if($r.StatusCode -eq 200){ exit 0 } }catch{}; Start-Sleep -Milliseconds 500 }; exit 1"
  if errorlevel 1 (
    echo   [错误] 后端服务启动失败。
    pause
    exit /b 1
  )
  echo   后端服务已就绪：http://127.0.0.1:8788/
) else (
  echo   服务已在运行，直接打开浏览器。
)

echo   正在打开浏览器...
powershell -NoProfile -Command "Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' } | ForEach-Object { '  手机访问： http://' + $_.IPAddress + ':8788/  （需与电脑在同一 Wi-Fi）' }"
set "EDGE=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if exist "%EDGE%" (
  start "" "%EDGE%" "http://127.0.0.1:8788/"
) else (
  powershell -NoProfile -ExecutionPolicy Bypass -Command "Start-Process 'http://127.0.0.1:8788/' -ErrorAction SilentlyContinue"
)
echo.
echo   ------------------------------------------
echo   医生端登录：角色选「医生」，口令 1234
echo   关闭「GES-100 Server」窗口即停止网页服务
echo   数据库窗口最小化运行，请勿关闭
echo.
timeout /t 3 >nul
endlocal
