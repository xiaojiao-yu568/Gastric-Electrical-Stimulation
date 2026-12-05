# GES-100 firmware flasher (portable). Usage: powershell -File flash.ps1 <hexfile>
param([string]$HexFile)

$ErrorActionPreference = 'Stop'

function Find-Cli {
  $cands = @()
  foreach ($pf in @($env:ProgramFiles, ${env:ProgramFiles(x86)})) {
    if ($pf) {
      $cands += (Join-Path $pf 'STMicroelectronics\STM32Cube\STM32CubeProgrammer\bin\STM32_Programmer_CLI.exe')
      $cands += (Get-ChildItem -Path (Join-Path $pf 'STMicroelectronics') -Recurse -Filter 'STM32_Programmer_CLI.exe' -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName)
    }
  }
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
  "ERROR: STM32_Programmer_CLI not found. Install free 'STM32CubeProgrammer' from st.com first."
  pause
  exit 1
}

if (-not ($HexFile -and (Test-Path $HexFile))) {
  "ERROR: hex file not found: $HexFile"
  pause
  exit 1
}

# STM32_Programmer_CLI rejects non-ASCII paths (e.g. Chinese user folder):
# stage the hex file into an English-only directory before flashing.
$stageDir = Join-Path $env:ProgramData 'GES100'
if (-not (Test-Path $stageDir)) { try { New-Item -ItemType Directory -Path $stageDir -Force | Out-Null } catch {} }
if (-not (Test-Path $stageDir)) { $stageDir = $env:SystemDrive + '\' }
try {
  $staged = Join-Path $stageDir (Split-Path $HexFile -Leaf)
  Copy-Item -LiteralPath $HexFile -Destination $staged -Force
  $HexFile = $staged
} catch {
  "  WARN: cannot stage hex to English path, using original path."
}

"============================================================"
"  Flash: $(Split-Path $HexFile -Leaf)"
"  CLI  : $Cli"
"============================================================"
& $Cli -c port=SWD -d "$HexFile" -v -rst
if ($LASTEXITCODE -eq 0) { "  Flash OK! MCU is running." } else { "  Flash FAILED. Close CubeIDE, check ST-LINK wiring." }
"============================================================"
