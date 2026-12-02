<#
.SYNOPSIS
  One-time setup on the mini-PC: register a daily Windows Scheduled Task that runs
  backup-hub.ps1, then run it once and show the result.

.DESCRIPTION
  Run in an elevated (Run as administrator) PowerShell on the mini-PC. Running it again updates
  the existing task, so re-run it to change the time, hub, destination or account.

  Where backups go: -Dest, default hub-backup\backups\ beside this script (deploy:minipc never
  touches that folder). Any local folder, second drive or UNC path works, e.g. D:\HubBackups or
  \\nas\backups\hubitat. Pruning only ever deletes the script's own yyyy-MM-dd_HHmm folders, so
  pointing -Dest at a folder that also holds other files is safe.

  Which account runs it: SYSTEM by default, which needs no password and works with nobody logged
  in. SYSTEM can write local folders but can't reach a network share that wants a login, a mapped
  drive letter, or a user's OneDrive. For those, pass -User and Windows asks for that account's
  password (stored by Task Scheduler, not by these scripts).

  Wherever -Dest points, a copy of last-backup.json is also written beside backup-hub.ps1, so
  the result can always be checked over the backend share.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File "<backend folder>\hub-backup\install-hub-backup.ps1" -Hub 192.168.1.10
  ... -Hub 192.168.1.10 -Dest D:\HubBackups -At 03:00 -KeepDays 90
  ... -Hub 192.168.1.10 -Dest \\nas\backups\hubitat -User MINIPC\backupuser
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory)] [string]$Hub,
  [string]$Dest,                      # default: backups\ beside backup-hub.ps1
  [string]$User,                      # default: SYSTEM
  [string]$At = '04:30',
  [int]$KeepDays = 60,
  [string]$TaskName = 'SHC Hubitat Backup'
)

$ErrorActionPreference = 'Stop'
function Fail([string]$m) { Write-Host $m -ForegroundColor Red; exit 1 }

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) { Fail 'Run this from an elevated PowerShell (Run as administrator).' }

$script = Join-Path $PSScriptRoot 'backup-hub.ps1'
if (-not (Test-Path $script)) { Fail "backup-hub.ps1 not found next to this script ($PSScriptRoot)." }

# --- Destination -------------------------------------------------------------------------
if (-not $Dest) { $Dest = Join-Path $PSScriptRoot 'backups' }
if (-not [System.IO.Path]::IsPathRooted($Dest)) { $Dest = Join-Path $PSScriptRoot $Dest }
$Dest = $Dest.TrimEnd('\')
$isUnc = $Dest.StartsWith('\\')
if (-not $isUnc) {
  # A mapped drive letter belongs to this logon session; the scheduled task won't see it.
  $drive = [System.IO.Path]::GetPathRoot($Dest)
  if ((New-Object System.IO.DriveInfo $drive).DriveType -eq 'Network') {
    $unc = (Get-PSDrive $drive.Substring(0, 1) -ErrorAction SilentlyContinue).DisplayRoot
    Fail "$drive is a mapped network drive, which the task can't see. Use the UNC path instead$(if ($unc) { " ($unc)" })."
  }
}
if ($isUnc -and -not $User) {
  Write-Host "WARNING: SYSTEM reaches $Dest as the computer account, which most NAS/workgroup shares refuse. If the first run fails with access denied, re-run with -User <account that can write there>." -ForegroundColor Yellow
}
if ($Dest -match '\\OneDrive' -and -not $User) {
  Fail "$Dest looks like a OneDrive folder. SYSTEM can't sync it; re-run with -User <the account that owns that OneDrive>."
}

# --- Task --------------------------------------------------------------------------------
$arg = "-NoProfile -ExecutionPolicy Bypass -File `"$script`" -Hub $Hub -Dest `"$Dest`" -KeepDays $KeepDays"
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $arg -WorkingDirectory $PSScriptRoot
$trigger = New-ScheduledTaskTrigger -Daily -At $At
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 30) `
  -RestartCount 2 -RestartInterval (New-TimeSpan -Minutes 15) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$common = @{
  TaskName    = $TaskName
  Action      = $action
  Trigger     = $trigger
  Settings    = $settings
  Description = 'Daily Hubitat hub backup (Smart Home Controller scripts/minipc/backup-hub.ps1).'
  Force       = $true
}

if ($User) {
  # The password goes straight from the Windows prompt to Task Scheduler.
  $cred = Get-Credential -UserName $User -Message "Password for $User (the backup task runs as this account)"
  if (-not $cred) { Fail 'No credentials entered; task not registered.' }
  Register-ScheduledTask @common -User $cred.UserName -Password $cred.GetNetworkCredential().Password -RunLevel Highest | Out-Null
  $runAs = $cred.UserName
} else {
  $principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
  Register-ScheduledTask @common -Principal $principal | Out-Null
  $runAs = 'SYSTEM'
}
Write-Host "Registered '$TaskName': daily at $At as $runAs -> $Dest" -ForegroundColor Green

# --- First run ---------------------------------------------------------------------------
Write-Host 'Running it once now...'
$statusCopy = Join-Path $PSScriptRoot 'last-backup.json'
$before = if (Test-Path $statusCopy) { (Get-Item $statusCopy).LastWriteTime } else { $null }
Start-ScheduledTask -TaskName $TaskName
Start-Sleep 3
while ((Get-ScheduledTask -TaskName $TaskName).State -eq 'Running') { Start-Sleep 2 }
$info = Get-ScheduledTaskInfo -TaskName $TaskName
if ($info.LastTaskResult -eq 0) {
  Write-Host 'First backup OK:' -ForegroundColor Green
} else {
  Write-Host "First backup FAILED (task result $($info.LastTaskResult)):" -ForegroundColor Red
}
if ((Test-Path $statusCopy) -and (Get-Item $statusCopy).LastWriteTime -ne $before) {
  Get-Content $statusCopy
} elseif ($info.LastTaskResult -ne 0) {
  Write-Host "No status was written. The task couldn't start the script; check the account and that $Dest is reachable." -ForegroundColor Red
}
