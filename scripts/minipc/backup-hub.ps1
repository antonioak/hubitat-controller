<#
.SYNOPSIS
  Back up the Hubitat hub: a fresh hub database backup plus the File Manager files.

.DESCRIPTION
  1. Asks the hub for a fresh backup (/hub/backupDB?fileName=latest, the same call as the hub
     UI's "Download" button: it creates a new backup and returns it) and saves the .lzf file.
  2. Downloads every top-level File Manager file (dashboard.html, shc-config.json, ...). The hub
     database backup does not include these.
  3. Writes everything to <Dest>\<yyyy-MM-dd_HHmm>\ and checks the backup isn't an error page.
  4. Deletes backup folders older than -KeepDays, but always keeps the newest -KeepMin.
  5. Appends to <Dest>\backup.log and writes <Dest>\last-backup.json (ok/error, time, sizes).
     A copy of last-backup.json also goes beside this script, so the result can be checked over
     the backend share wherever -Dest points, even when -Dest itself is unreachable.

  -Dest can be any local folder, second drive or UNC path; a relative path is taken from this
  script's folder. Pruning only deletes this script's own yyyy-MM-dd_HHmm folders.

  Exit code 0 on success, 1 on failure. Written for Windows PowerShell 5.1 (the mini-PC) and
  safe to run as SYSTEM from a scheduled task. install-hub-backup.ps1 registers that task.

  Note: shc-config.json holds the Maker API token, so the backup folder must stay private.

.EXAMPLE
  .\backup-hub.ps1 -Hub 192.168.1.10
  .\backup-hub.ps1 -Hub 192.168.1.10 -Dest D:\HubBackups -KeepDays 90
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory)] [string]$Hub,   # hub IP or hostname (with or without http://)
  [string]$Dest = (Join-Path $PSScriptRoot 'backups'),
  [int]$KeepDays = 60,
  [int]$KeepMin = 10,
  [int]$TimeoutSec = 300
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'   # Invoke-WebRequest's progress bar is very slow in 5.1
$base = if ($Hub -match '^https?://') { $Hub.TrimEnd('/') } else { "http://$Hub" }
if (-not [System.IO.Path]::IsPathRooted($Dest)) { $Dest = Join-Path $PSScriptRoot $Dest }
$stamp = Get-Date -Format 'yyyy-MM-dd_HHmm'
$folder = Join-Path $Dest $stamp
$logPath = Join-Path $Dest 'backup.log'
$resultPath = Join-Path $Dest 'last-backup.json'
# Status copy beside this script: readable over the backend share wherever -Dest points, and
# still written when -Dest itself is unreachable.
$statusCopy = Join-Path $PSScriptRoot 'last-backup.json'

function Log([string]$m) {
  $line = "$(Get-Date -Format s)  $m"
  Write-Host $line
  try { Add-Content -Path $logPath -Value $line -Encoding UTF8 } catch { }
}

function Save-Result([hashtable]$r) {
  $r.time = (Get-Date).ToString('s')
  $r.hub = $base
  $r.dest = $Dest
  $json = $r | ConvertTo-Json -Depth 4
  foreach ($p in $resultPath, $statusCopy) { try { $json | Set-Content -Path $p -Encoding UTF8 } catch { } }
}

function Get-SafeName([string]$name) {
  $bad = [System.IO.Path]::GetInvalidFileNameChars()
  return (-join ($name.ToCharArray() | ForEach-Object { if ($bad -contains $_) { '_' } else { $_ } })).Trim()
}

try {
  try { New-Item -ItemType Directory -Force $Dest | Out-Null }
  catch { throw "can't create or reach the backup folder $Dest ($($_.Exception.Message))" }
  Log "backup starting ($base -> $folder)"
  New-Item -ItemType Directory -Force $folder | Out-Null
  $warnings = @()

  # --- Hub database backup -----------------------------------------------------------------
  $partial = Join-Path $folder 'hub-backup.partial'
  $resp = Invoke-WebRequest "$base/hub/backupDB?fileName=latest" -UseBasicParsing -TimeoutSec $TimeoutSec -OutFile $partial -PassThru
  $disp = [string]$resp.Headers['Content-Disposition']
  $hubName = if ($disp -match 'filename="?([^";]+)"?') { Get-SafeName $Matches[1] } else { "hub-backup_$stamp.lzf" }
  $hubFile = Join-Path $folder $hubName
  Move-Item $partial $hubFile -Force
  $hubBytes = (Get-Item $hubFile).Length

  # An error or login page comes back as small HTML; a real backup is an H2 database file.
  $head = [System.Text.Encoding]::ASCII.GetString([System.IO.File]::ReadAllBytes($hubFile), 0, [Math]::Min(16, $hubBytes))
  if ($hubBytes -lt 100KB -or $head.TrimStart().StartsWith('<')) {
    throw "hub returned $hubBytes bytes that don't look like a backup (starts with '$($head.Trim())'). Is hub login security on?"
  }
  if (-not $head.StartsWith('-- H2')) {
    $warnings += "backup header is '$($head.Trim())', not the expected H2 header; check the file restores"
  }
  Log ("hub backup  {0}  ({1:N0} KB)" -f $hubName, ($hubBytes / 1KB))

  # --- File Manager files --------------------------------------------------------------------
  $fmDir = Join-Path $folder 'file-manager'
  New-Item -ItemType Directory -Force $fmDir | Out-Null
  $list = Invoke-RestMethod "$base/hub/fileManager/json" -TimeoutSec 30
  $files = @($list.files | Where-Object { $_.type -eq 'file' })
  $dirs = @($list.files | Where-Object { $_.type -eq 'dir' } | ForEach-Object { $_.name })
  foreach ($f in $files) {
    $out = Join-Path $fmDir (Get-SafeName $f.name)
    Invoke-WebRequest "$base/local/$([uri]::EscapeDataString($f.name))" -UseBasicParsing -TimeoutSec 60 -OutFile $out
    $got = (Get-Item $out).Length
    if ($f.size -and [long]$f.size -ne $got) { $warnings += "$($f.name): hub lists $($f.size) bytes, downloaded $got" }
  }
  if ($dirs.Count -gt 0) { Log "file manager: subfolders not backed up: $($dirs -join ', ')" }
  Log "file manager  $($files.Count) file(s)"

  # --- Retention -----------------------------------------------------------------------------
  $all = @(Get-ChildItem $Dest -Directory | Where-Object { $_.Name -match '^\d{4}-\d{2}-\d{2}_\d{4}$' } | Sort-Object Name -Descending)
  $cutoff = (Get-Date).AddDays(-$KeepDays)
  $old = @($all | Select-Object -Skip $KeepMin | Where-Object { $_.LastWriteTime -lt $cutoff })
  foreach ($d in $old) { Remove-Item $d.FullName -Recurse -Force; Log "pruned $($d.Name)" }

  foreach ($w in $warnings) { Log "WARNING: $w" }
  Save-Result @{ ok = $true; folder = $stamp; hubFile = $hubName; hubBytes = $hubBytes; files = @($files | ForEach-Object { $_.name }); warnings = $warnings; kept = ($all.Count - $old.Count) }
  Log 'backup ok'
  $code = 0
} catch {
  $msg = $_.Exception.Message
  Log "BACKUP FAILED: $msg"
  # Leave no half-written folder that looks like a good backup.
  if (Test-Path $folder) { Remove-Item $folder -Recurse -Force -ErrorAction SilentlyContinue }
  Save-Result @{ ok = $false; error = $msg }
  $code = 1
}

# Keep the log from growing forever.
$lines = @(Get-Content $logPath -ErrorAction SilentlyContinue)
if ($lines.Count -gt 1000) { try { $lines | Select-Object -Last 500 | Set-Content $logPath -Encoding UTF8 } catch { } }

exit $code
