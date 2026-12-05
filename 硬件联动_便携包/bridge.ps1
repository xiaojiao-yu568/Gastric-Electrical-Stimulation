# GES-100 · ST-LINK Hardware Bridge (portable version)
# Auto-detects STM32_Programmer_CLI on any PC (CubeProgrammer or CubeIDE install).
# Usage: double-click the .bat

param(
  [int]$Port = 8799
)

$ErrorActionPreference = 'Stop'

function Find-Cli {
  $cands = @()
  # 1) Standalone STM32CubeProgrammer (default install paths)
  foreach ($pf in @($env:ProgramFiles, ${env:ProgramFiles(x86)})) {
    if ($pf) {
      $cands += (Join-Path $pf 'STMicroelectronics\STM32Cube\STM32CubeProgrammer\bin\STM32_Programmer_CLI.exe')
      $cands += (Get-ChildItem -Path (Join-Path $pf 'STMicroelectronics') -Recurse -Filter 'STM32_Programmer_CLI.exe' -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName)
    }
  }
  # 2) CubeIDE bundled copy (any version, any drive letter)
  foreach ($drive in @('C:','D:','E:')) {
    if (-not (Test-Path -Path "$drive\" -ErrorAction SilentlyContinue)) { continue }
    $root = "$drive\ST"
    if (Test-Path $root) {
      $cands += (Get-ChildItem -Path $root -Recurse -Filter 'STM32_Programmer_CLI.exe' -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName)
    }
  }
  foreach ($c in $cands) { if ($c -and (Test-Path $c)) { return $c } }
  return $null
}

$Cli = Find-Cli
if (-not $Cli) {
  "ERROR: STM32_Programmer_CLI not found on this PC."
  ""
  "Fix: install the free 'STM32CubeProgrammer' from st.com (default path is fine),"
  "then run this again. No other setup needed."
  ""
  "Press any key to exit..."
  $null = $Host.UI.RawUI.ReadKey('NoEcho,IncludeKeyDown')
  exit 1
}
"CLI found: $Cli"

$CmdAddr = "0x20004000"   # command byte inside MCU SRAM
$TelemAddr = "0x20004010" # telemetry struct inside MCU SRAM (written by firmware)
$TelemSize = 40           # 10 x uint32
$TelemMagic = 0x47455331  # 'GES1'

# ---------- HTTP server (loopback only, no admin needed) ----------
$listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $Port)
$listener.Start()
""
"ST-LINK bridge started: http://127.0.0.1:$Port"
"Command target: SRAM $CmdAddr (1 = LED on, 0 = LED off)"
"Status source : SRAM $TelemAddr (GET /status returns JSON)"
"Waiting for web commands... (close this window to stop)"
"NOTE: keep STM32CubeIDE closed, it would occupy the ST-LINK."
""

function Send-Cmd([string]$cmd) {
  $val = 0
  if ($cmd -eq '1') { $val = 1 }
  $out = & $Cli -c port=SWD mode=HOTPLUG -w32 $CmdAddr $val 2>&1
  if ($LASTEXITCODE -eq 0) {
    $line = "-> OK: wrote $val to $CmdAddr  $(Get-Date -Format 'HH:mm:ss')"
  } else {
    $line = "-> FAIL: ST-LINK write error (board connected? CubeIDE closed?)"
    $out | Select-Object -Last 3 | ForEach-Object { $line += "`n    $_" }
  }
  $line
  try { Add-Content -Path (Join-Path $PSScriptRoot 'bridge.log') -Value $line -Encoding UTF8 } catch {}
}

# Read telemetry struct from MCU SRAM via SWD, return hashtable for JSON
function Get-Status {
  $tmpDir = Join-Path $env:ProgramData 'GES100'
  if (-not (Test-Path $tmpDir)) { try { New-Item -ItemType Directory -Path $tmpDir -Force | Out-Null } catch {} }
  if (-not (Test-Path $tmpDir)) { $tmpDir = $env:SystemDrive + '\' }
  $tmp = Join-Path $tmpDir 'ges100_telem.bin'
  $out = & $Cli -c port=SWD mode=HOTPLUG -u $TelemAddr $TelemSize $tmp 2>&1
  if ($LASTEXITCODE -ne 0) {
    return @{ online = $false; reason = 'no-stlink' }
  }
  if (-not (Test-Path $tmp)) {
    return @{ online = $false; reason = 'read-failed' }
  }
  $b = [System.IO.File]::ReadAllBytes($tmp)
  if ($b.Length -lt $TelemSize) {
    return @{ online = $false; reason = 'short-read' }
  }
  $w = New-Object 'uint32[]' 10
  for ($i = 0; $i -lt 10; $i++) { $w[$i] = [BitConverter]::ToUInt32($b, $i * 4) }
  if ($w[0] -ne $TelemMagic) {
    return @{ online = $false; reason = 'old-firmware' }
  }
  return @{
    online      = $true
    state       = $w[1]
    freq_a      = $w[2]
    freq_b      = $w[3]
    delta_f     = $w[4]
    amp         = $w[5]
    run_seconds = $w[6]
    today_count = $w[7]
    vdd_mv      = $w[8]
    error       = $w[9]
  }
}

while ($true) {
  $client = $listener.AcceptTcpClient()
  try {
    $stream = $client.GetStream()
    $stream.ReadTimeout = 3000
    $buf = New-Object byte[] 2048
    $read = $stream.Read($buf, 0, $buf.Length)
    $req = [System.Text.Encoding]::ASCII.GetString($buf, 0, $read)
    $line = ($req -split "`r`n")[0]           # e.g. GET /on HTTP/1.1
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
      $body = 'ok'
      $ctype = 'text/plain; charset=utf-8'
      if ($path -like '/status*') {
        $s = Get-Status
        $body = $s | ConvertTo-Json -Compress
        $ctype = 'application/json'
      }
      elseif ($path -like '/on*')        { Send-Cmd '1' }
      elseif ($path -like '/off*')       { Send-Cmd '0' }
      $len = [System.Text.Encoding]::UTF8.GetByteCount($body)
      $resp = "HTTP/1.1 200 OK`r`n$cors" +
              "Content-Type: $ctype`r`n" +
              "Content-Length: $len`r`nConnection: close`r`n`r`n" + $body
    }
    $bytes = [System.Text.Encoding]::ASCII.GetBytes($resp)
    $stream.Write($bytes, 0, $bytes.Length)
    $stream.Flush()
  } catch {
    "Request failed: $($_.Exception.Message)"
  } finally {
    $client.Close()
  }
}
