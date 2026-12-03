param(
  [int]$Port = 8788,
  [switch]$Lan,
  [switch]$NoOpen
)

$root = [System.IO.Path]::GetFullPath($PSScriptRoot)
$mime = @{
  '.html'       = 'text/html; charset=utf-8'
  '.js'         = 'text/javascript; charset=utf-8'
  '.webmanifest'= 'application/manifest+json; charset=utf-8'
  '.json'       = 'application/json; charset=utf-8'
  '.css'        = 'text/css; charset=utf-8'
  '.png'        = 'image/png'
  '.svg'        = 'image/svg+xml'
  '.txt'        = 'text/plain; charset=utf-8'
  '.ico'        = 'image/x-icon'
}

function Open-AppBrowser {
  if ($NoOpen) { return }
  $edge = Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe'
  if (-not (Test-Path $edge)) {
    $edge = Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe'
  }
  if (Test-Path $edge) {
    Start-Process $edge "http://127.0.0.1:$Port/"
  } else {
    Start-Process "http://127.0.0.1:$Port/"
  }
}

# 服务已在运行时（例如重复双击），直接打开浏览器，避免端口冲突
$probe = New-Object System.Net.Sockets.TcpClient
$alive = $false
try { $probe.Connect('127.0.0.1', $Port); $alive = $true } catch { }
finally { $probe.Close() }
if ($alive) {
  Write-Host ""
  Write-Host "  应用服务已在运行，正在打开浏览器…" -ForegroundColor Green
  $ips = @()
  try {
    $ips = [System.Net.Dns]::GetHostAddresses([System.Net.Dns]::GetHostName()) |
      Where-Object { $_.AddressFamily -eq 'InterNetwork' -and $_.IPAddressToString -notmatch '^(127\.|169\.254\.|172\.2[0-9]\.|172\.3[0-1]\.)' } |
      ForEach-Object { $_.IPAddressToString }
  } catch {}
  foreach ($a in $ips) { Write-Host "  手机访问： http://${a}:$Port/  （需与电脑在同一 Wi-Fi）" -ForegroundColor Cyan }
  Open-AppBrowser
  Start-Sleep -Milliseconds 1500
  exit 0
}

# 同时监听 IPv4（含局域网）和 IPv6 回环（localhost）
$listeners = @()
foreach ($addr in @([System.Net.IPAddress]::Any, [System.Net.IPAddress]::IPv6Loopback)) {
  try {
    $candidate = New-Object System.Net.Sockets.TcpListener -ArgumentList @($addr, $Port)
    $candidate.Start()
    $listeners += $candidate
  } catch {
    if ($candidate -and $candidate.Server) { $candidate.Server.Close() }
  }
}
if ($listeners.Count -eq 0) {
  Write-Host ""
  Write-Host "  端口 $Port 启动失败，可能已被其他程序占用。" -ForegroundColor Red
  Write-Host "  请关闭占用该端口的程序后重试。"
  Read-Host "按回车退出"
  exit 1
}

Write-Host ""
Write-Host "  胃电刺激治疗系统 GES-100 · 本地应用服务" -ForegroundColor Cyan
Write-Host "  ------------------------------------------"
Write-Host "  电脑访问： http://127.0.0.1:$Port/"
$ips = @()
try {
  $ips = [System.Net.Dns]::GetHostAddresses([System.Net.Dns]::GetHostName()) |
    Where-Object { $_.AddressFamily -eq 'InterNetwork' -and $_.IPAddressToString -notmatch '^(127\.|169\.254\.|172\.2[0-9]\.|172\.3[0-1]\.)' } |
    ForEach-Object { $_.IPAddressToString }
} catch {}
foreach ($a in $ips) { Write-Host "  手机访问： http://${a}:$Port/  （需与电脑在同一 Wi-Fi）" }
if (-not $ips) { Write-Host "  未检测到局域网 IP，请检查网络连接。" -ForegroundColor Yellow }
Write-Host "  提示：首次运行如弹出防火墙提示，请允许“专用网络”访问。" -ForegroundColor DarkGray
Write-Host "  ------------------------------------------"
Write-Host "  关闭此窗口即停止服务。" -ForegroundColor DarkGray
Write-Host ""

if ($NoOpen) {
  Write-Host "  已跳过自动打开浏览器（-NoOpen）。"
} else {
  Open-AppBrowser
}

$tasks = @()
foreach ($l in $listeners) { $tasks += $l.AcceptTcpClientAsync() }

while ($true) {
  $idx = [System.Threading.Tasks.Task]::WaitAny([System.Threading.Tasks.Task[]]$tasks)
  $client = $tasks[$idx].Result
  $tasks[$idx] = $listeners[$idx].AcceptTcpClientAsync()
  try {
    $stream = $client.GetStream()
    $stream.ReadTimeout = 5000
    $reader = New-Object System.IO.StreamReader -ArgumentList @($stream, [System.Text.Encoding]::ASCII, $false, 1024, $true)
    $reqLine = $reader.ReadLine()
    if ([string]::IsNullOrWhiteSpace($reqLine)) { $client.Close(); continue }
    while ($true) {
      $line = $reader.ReadLine()
      if ($null -eq $line -or $line -eq '') { break }
    }

    $parts = $reqLine.Split(' ')
    $method = $parts[0]
    $rawPath = if ($parts.Length -gt 1) { $parts[1] } else { '/' }
    if ($method -ne 'GET' -and $method -ne 'HEAD') {
      $body = [System.Text.Encoding]::UTF8.GetBytes('405 Method Not Allowed')
      $head = "HTTP/1.1 405 Method Not Allowed`r`nContent-Type: text/plain; charset=utf-8`r`nContent-Length: $($body.Length)`r`nConnection: close`r`n`r`n"
      $hb = [System.Text.Encoding]::ASCII.GetBytes($head)
      $stream.Write($hb, 0, $hb.Length)
      $stream.Write($body, 0, $body.Length)
      $stream.Flush()
      continue
    }

    $pathOnly = $rawPath.Split('?')[0]
    $target = [System.Uri]::UnescapeDataString($pathOnly)
    if ($target -eq '/' -or $target -eq '') { $target = '/胃电刺激治疗系统UI.html' }
    $full = [System.IO.Path]::GetFullPath((Join-Path $root $target.TrimStart('/')))

    if (-not $full.StartsWith($root, [System.StringComparison]::OrdinalIgnoreCase)) {
      $body = [System.Text.Encoding]::UTF8.GetBytes('403 Forbidden')
      $head = "HTTP/1.1 403 Forbidden`r`nContent-Type: text/plain; charset=utf-8`r`nContent-Length: $($body.Length)`r`nConnection: close`r`n`r`n"
      $hb = [System.Text.Encoding]::ASCII.GetBytes($head)
      $stream.Write($hb, 0, $hb.Length); $stream.Write($body, 0, $body.Length); $stream.Flush()
      continue
    }

    if (-not (Test-Path -LiteralPath $full -PathType Leaf)) {
      $body = [System.Text.Encoding]::UTF8.GetBytes('404 Not Found')
      $head = "HTTP/1.1 404 Not Found`r`nContent-Type: text/plain; charset=utf-8`r`nContent-Length: $($body.Length)`r`nConnection: close`r`n`r`n"
      $hb = [System.Text.Encoding]::ASCII.GetBytes($head)
      $stream.Write($hb, 0, $hb.Length); $stream.Write($body, 0, $body.Length); $stream.Flush()
      continue
    }

    $bytes = [System.IO.File]::ReadAllBytes($full)
    $ext = [System.IO.Path]::GetExtension($full).ToLower()
    $ct = $mime[$ext]
    if (-not $ct) { $ct = 'application/octet-stream' }

    $head = "HTTP/1.1 200 OK`r`nContent-Type: $ct`r`nContent-Length: $($bytes.Length)`r`nCache-Control: no-cache`r`nConnection: close`r`n`r`n"
    $hb = [System.Text.Encoding]::ASCII.GetBytes($head)
    $stream.Write($hb, 0, $hb.Length)
    if ($method -ne 'HEAD') { $stream.Write($bytes, 0, $bytes.Length) }
    $stream.Flush()
  } catch {
    # 单个请求失败不影响后续服务
  } finally {
    if ($client) { $client.Close() }
  }
}
