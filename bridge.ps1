# GES-100 · 硬件联动桥接（网页 → 串口 → 单片机 LED）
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
$openError = ''
if ($ComPort) {
  try {
    $serial = New-Object System.IO.Ports.SerialPort $ComPort, $Baud, 'None', 8, 'One'
    $serial.Open()
    "串口已连接：$ComPort @ $Baud"
  } catch {
    $openError = "$ComPort 打开失败（$($_.Exception.Message)）"
    "警告：$openError"
    "      脚本继续运行，指令只打印不发送。"
  }
} else {
  $openError = '未检测到串口设备（检查 USB 转串口线与 CH340 驱动）'
  "警告：$openError"
  "      脚本继续运行，指令只打印不发送。"
}

# ---------- 硬件运行状态（供网页 /status 查询） ----------
$script:portName     = if ($ComPort) { $ComPort } else { '' }
$script:offlineReason = if ($serial -and $serial.IsOpen) { '' } else { $openError }
$script:state        = 0            # 0=空闲 1=治疗中（以最近一次指令为准）
$script:runStart     = $null        # 本次治疗开始时间
$script:fwRun        = $null        # 固件回传的运行秒数（优先）
$script:freqA        = 0
$script:amp          = 0
$script:firmware     = $false       # 是否收到过固件回传
$script:rxBuf        = ''
$script:lastRx       = $null

# ---------- HTTP 服务（仅监听本机回环，无需管理员权限） ----------
$listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $Port)
$listener.Start()
""
"桥接已启动：http://127.0.0.1:$Port"
"等待网页指令中…（关闭此窗口即停止）"
""

function Send-Cmd([string]$cmd) {
  if ($serial -and $serial.IsOpen) { $serial.Write($cmd) }
  # 更新运行状态：'1' 开始计时，'0' 清零
  if ($cmd -eq '1') {
    if (-not $script:runStart) { $script:runStart = Get-Date }
    $script:state = 1
  } else {
    $script:runStart = $null
    $script:fwRun = $null
    $script:state = 0
  }
  $line = "→ 发送 '$cmd'  $(Get-Date -Format 'HH:mm:ss')"
  $line
  try { Add-Content -Path (Join-Path $PSScriptRoot 'bridge.log') -Value $line -Encoding UTF8 } catch {}
}

# 读取单片机回传（非阻塞，每次处理请求前调用一次）
function Pump-Serial {
  if (-not ($serial -and $serial.IsOpen)) { return }
  try {
    if ($serial.BytesToRead -le 0) { return }
    $script:rxBuf += $serial.ReadExisting()
    $script:lastRx = Get-Date
    $script:firmware = $true
    while ($script:rxBuf.Contains("`n")) {
      $i = $script:rxBuf.IndexOf("`n")
      $l = $script:rxBuf.Substring(0, $i).Trim()
      $script:rxBuf = $script:rxBuf.Substring($i + 1)
      if ($l) { Parse-FwLine $l }
    }
  } catch { }
}

# 兼容 "STATUS,state=1,run=12,freq=100,amp=128" 与 JSON 两种回传格式
function Parse-FwLine([string]$line) {
  $map = @{}
  if ($line.StartsWith('{')) {
    try { ($line | ConvertFrom-Json).PSObject.Properties | ForEach-Object { $map[$_.Name.ToLower()] = $_.Value } } catch { return }
  } else {
    foreach ($p in ($line -split '[,\s]+')) {
      $kv = $p -split '='
      if ($kv.Count -eq 2) { $map[$kv[0].ToLower()] = $kv[1] }
    }
  }
  if ($map.ContainsKey('state'))       { $script:state = [int]$map['state'] }
  if ($map.ContainsKey('run_seconds')) { $script:fwRun = [int]$map['run_seconds'] }
  if ($map.ContainsKey('run'))         { $script:fwRun = [int]$map['run'] }
  if ($map.ContainsKey('freq_a'))      { $script:freqA = [double]$map['freq_a'] }
  if ($map.ContainsKey('freq'))        { $script:freqA = [double]$map['freq'] }
  if ($map.ContainsKey('amp'))         { $script:amp = [int]$map['amp'] }
}

# /status 返回体（字段与前端卡片一致）
function Get-StatusJson {
  $now = Get-Date
  $run = 0
  if ($null -ne $script:fwRun) { $run = [int]$script:fwRun }
  elseif ($script:runStart) { $run = [int]($now - $script:runStart).TotalSeconds }
  $o = [ordered]@{
    bridge      = $true
    online      = [bool]($serial -and $serial.IsOpen)
    port        = $script:portName
    baud        = $Baud
    state       = [int]$script:state
    run_seconds = $run
    freq_a      = $script:freqA
    amp         = $script:amp
    firmware    = [bool]$script:firmware
    last_rx     = if ($script:lastRx) { $script:lastRx.ToString('HH:mm:ss') } else { '' }
    reason      = $script:offlineReason
    ts          = $now.ToString('HH:mm:ss')
  }
  return ($o | ConvertTo-Json -Compress)
}

while ($true) {
  Pump-Serial                                  # 先把串口里的回传读干净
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
      $ctype = 'text/plain; charset=utf-8'
      if ($path -like '/status*') {
        $body = Get-StatusJson
        $ctype = 'application/json; charset=utf-8'
      } elseif ($path -like '/on*') {
        Send-Cmd '1'; $body = 'ok'
      } elseif ($path -like '/off*') {
        Send-Cmd '0'; $body = 'ok'
      } else {
        $body = 'ok'
      }
      $len = [System.Text.Encoding]::UTF8.GetByteCount($body)
      $resp = "HTTP/1.1 200 OK`r`n$cors" +
              "Content-Type: $ctype`r`n" +
              "Content-Length: $len`r`nConnection: close`r`n`r`n" + $body
    }
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($resp)
    $stream.Write($bytes, 0, $bytes.Length)
    $stream.Flush()
  } catch {
    "请求处理失败：$($_.Exception.Message)"
  } finally {
    $client.Close()
  }
}
