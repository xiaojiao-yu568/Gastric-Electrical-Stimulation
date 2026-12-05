﻿﻿# GES-100 · 硬件联动桥接（网页 → 串口 → 单片机 LED）
# 用法：双击「启动硬件联动.bat」，或 powershell -ExecutionPolicy Bypass -File bridge.ps1 -ComPort COM3

param(
  [string]$ComPort = "",   # 留空则自动选第一个串口
  [int]$Baud = 9600,
  [int]$Port = 8799
)

$ErrorActionPreference = 'Stop'

# ---------- 串口 ----------
if (-not $ComPort) {
  $dev = Get-CimInstance Win32_SerialPort -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($dev) { $ComPort = $dev.DeviceID }
}
$serial = $null
if ($ComPort) {
  try {
    $serial = New-Object System.IO.Ports.SerialPort $ComPort, $Baud, 'None', 8, 'One'
    $serial.Open()
    "串口已连接：$ComPort @ $Baud"
  } catch {
    "警告：$ComPort 打开失败（$($_.Exception.Message)）"
    "      脚本继续运行，指令只打印不发送。"
  }
} else {
  "警告：未检测到串口设备，指令只打印不发送。"
}

# ---------- HTTP 服务（仅监听本机回环，无需管理员权限） ----------
$listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $Port)
$listener.Start()
""
"桥接已启动：http://127.0.0.1:$Port"
"等待网页指令中…（关闭此窗口即停止）"
""

function Send-Cmd([string]$cmd) {
  if ($serial -and $serial.IsOpen) { $serial.Write($cmd) }
  $line = "→ 发送 '$cmd'  $(Get-Date -Format 'HH:mm:ss')"
  $line
  try { Add-Content -Path (Join-Path $PSScriptRoot 'bridge.log') -Value $line -Encoding UTF8 } catch {}
}

while ($true) {
  $client = $listener.AcceptTcpClient()
  try {
    $stream = $client.GetStream()
    $stream.ReadTimeout = 3000
    $buf = New-Object byte[] 2048
    $read = $stream.Read($buf, 0, $buf.Length)
    $req = [System.Text.Encoding]::ASCII.GetString($buf, 0, $read)
    $line = ($req -split "`r`n")[0]           # 形如：GET /on HTTP/1.1
    $parts = $line -split ' '
    $method = $parts[0]
    $path = $parts[1]

    $cors = "Access-Control-Allow-Origin: *`r`n" +
            "Access-Control-Allow-Methods: GET, OPTIONS`r`n" +
            "Access-Control-Allow-Headers: Content-Type`r`n" +
            "Access-Control-Allow-Private-Network: true`r`n" +
            "Access-Control-Max-Age: 86400`r`n"

    if ($method -eq 'OPTIONS') {
      $resp = "HTTP/1.1 204 No Content`r`n$cors" + "Content-Length: 0`r`nConnection: close`r`n`r`n"
    } else {
      if ($path -like '/on*')        { Send-Cmd '1' }
      elseif ($path -like '/off*')   { Send-Cmd '0' }
      $resp = "HTTP/1.1 200 OK`r`n$cors" +
              "Content-Type: text/plain; charset=utf-8`r`n" +
              "Content-Length: 2`r`nConnection: close`r`n`r`n" + "ok"
    }
    $bytes = [System.Text.Encoding]::ASCII.GetBytes($resp)
    $stream.Write($bytes, 0, $bytes.Length)
    $stream.Flush()
  } catch {
    "请求处理失败：$($_.Exception.Message)"
  } finally {
    $client.Close()
  }
}
