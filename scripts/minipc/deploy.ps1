<#
.SYNOPSIS
  Build the backend bundle and deploy it to the mini-PC over its file share, then restart it.

.DESCRIPTION
  1. Builds the dashboard + backend bundle (npm run build:deploy) unless -SkipBuild.
  2. Connects to the mini-PC share (uses the login saved in Credential Manager).
  3. Compares the bundle with the mini-PC by file hash and copies only what changed:
       dist/, public/dashboard.html (and any other public/ asset), and - only when the
       package files differ - package.json, package-lock.json and node_modules/.
     Never written: backend-config.json, public/shc-config*.json, google-token.json, photos/,
     or anything else that lives only on the mini-PC.
  4. Backs up every file it replaces to deploy/minipc-backup-<timestamp>/ (keeps the newest
     -KeepBackups).
  5. Drops restart.flag (run-backend.ps1 on the mini-PC restarts the backend) and waits for
     /health to report at least as many speakers as before the deploy.

  Target host/share come from scripts/minipc/deploy-target.json (git-ignored; see the
  .example.json next to it).

.EXAMPLE
  npm run deploy:minipc
  npm run deploy:minipc -- -DryRun
  npm run deploy:minipc -- -SkipBuild -NoRestart
#>
[CmdletBinding()]
param(
  [switch]$SkipBuild,   # deploy the bundle already in deploy/backend/
  [switch]$DryRun,      # show what would change; copy nothing, restart nothing
  [switch]$NoRestart,   # copy files but don't restart (new code loads on next restart)
  [switch]$ForceRestart, # restart even when nothing changed
  [int]$KeepBackups = 5,
  [int]$HealthTimeoutSec = 90
)

$ErrorActionPreference = 'Stop'
$started = Get-Date
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$bundle = Join-Path $repo 'deploy\backend'
$cfgPath = Join-Path $PSScriptRoot 'deploy-target.json'

function Step([string]$m) { Write-Host "`n[deploy] $m" -ForegroundColor Cyan }
function Info([string]$m) { Write-Host "  $m" }
function Warn([string]$m) { Write-Host "  WARNING: $m" -ForegroundColor Yellow }
function Fail([string]$m) { Write-Host "`n[deploy] FAILED: $m" -ForegroundColor Red; exit 1 }

# --- Target ------------------------------------------------------------------------------
if (-not (Test-Path $cfgPath)) {
  Fail "missing $cfgPath. Copy deploy-target.example.json to deploy-target.json and set the mini-PC's host and share."
}
$cfg = Get-Content $cfgPath -Raw | ConvertFrom-Json
if (-not $cfg.host -or -not $cfg.share) { Fail "deploy-target.json needs 'host' and 'share'." }
$target = $cfg.host
$share = "\\$target\$($cfg.share)"
$healthUrl = if ($cfg.healthUrl) { $cfg.healthUrl } else { "http://${target}:3001/health" }

function Get-Health {
  try { return Invoke-RestMethod $healthUrl -TimeoutSec 3 } catch { return $null }
}

# --- Build -------------------------------------------------------------------------------
if ($SkipBuild) {
  Step 'Skipping build (-SkipBuild); deploying the existing deploy/backend bundle'
} else {
  Step 'Building dashboard + backend bundle (npm run build:deploy)'
  Push-Location $repo
  try {
    npm run build:deploy
    if ($LASTEXITCODE -ne 0) { Fail "build failed (exit $LASTEXITCODE)" }
  } finally { Pop-Location }
}
if (-not (Test-Path (Join-Path $bundle 'dist\index.js'))) {
  Fail "no bundle at $bundle. Run without -SkipBuild."
}

# --- Connect -----------------------------------------------------------------------------
Step "Connecting to $share"
if (-not (Test-Path $share)) {
  # Windows sometimes caches a failed/closed session as "network path not found"; an explicit
  # net use (which picks up the saved Credential Manager login) clears it.
  cmd /c "net use `"$share`" >nul 2>&1" | Out-Null
}
if (-not (Test-Path $share)) {
  Fail "can't open $share. Is the mini-PC on? Is a login saved for it (cmdkey /list:$target)?"
}
if (-not (Test-Path (Join-Path $share 'dist\index.js'))) {
  Fail "$share doesn't look like the backend folder (no dist\index.js)."
}
Info 'connected'

$before = Get-Health
if ($before -and $before.ok -and [int]$before.speakers -gt 0) {
  # Right after a restart /health briefly reports 0 speakers; only trust a non-zero count.
  $expected = [int]$before.speakers
  Info "backend is up with $expected speaker(s)"
} else {
  $expected = if ($cfg.minSpeakers) { [int]$cfg.minSpeakers } else { 1 }
  Warn "backend isn't answering at $healthUrl right now; will expect $expected speaker(s) after restart"
}

# --- Compare -----------------------------------------------------------------------------
Step 'Comparing bundle with the mini-PC'
# Files the bundle carries but that must never be pushed: the mini-PC's own configs.
$protected = @('backend-config.json', 'public\shc-config.json', 'public\shc-config.example.json', 'google-token.json')

function Test-Differs([string]$rel) {
  $dst = Join-Path $share $rel
  if (-not (Test-Path $dst)) { return $true }
  return (Get-FileHash (Join-Path $bundle $rel)).Hash -ne (Get-FileHash $dst).Hash
}

$candidates = foreach ($dir in 'dist', 'public', 'hub-backup') {
  $src = Join-Path $bundle $dir
  if (Test-Path $src) {
    Get-ChildItem $src -Recurse -File | ForEach-Object { $_.FullName.Substring($bundle.Length + 1) }
  }
}
$changed = @($candidates | Where-Object { $protected -notcontains $_ } | Where-Object { Test-Differs $_ })
$depsChanged = (Test-Differs 'package.json') -or (Test-Differs 'package-lock.json')

if ($changed.Count -eq 0 -and -not $depsChanged) {
  Info 'mini-PC already matches the bundle; nothing to copy'
} else {
  foreach ($rel in $changed) { Info "update  $rel" }
  if ($depsChanged) { Info 'update  package.json, package-lock.json, node_modules/ (dependencies changed)' }
}

if ($DryRun) {
  Step 'Dry run: nothing copied, no restart'
  exit 0
}

$nothingToDo = ($changed.Count -eq 0 -and -not $depsChanged)
if ($nothingToDo -and -not $ForceRestart) {
  Step 'Done: already up to date (use -ForceRestart to restart anyway)'
  exit 0
}

# --- Back up + copy ----------------------------------------------------------------------
if (-not $nothingToDo) {
  $deployDir = Join-Path $repo 'deploy'
  $backup = Join-Path $deployDir ("minipc-backup-" + (Get-Date -Format 'yyyy-MM-dd_HHmmss'))
  Step "Backing up replaced files to $backup"
  $toBackUp = @($changed)
  if ($depsChanged) { $toBackUp += 'package.json', 'package-lock.json' }
  foreach ($rel in $toBackUp) {
    $src = Join-Path $share $rel
    if (Test-Path $src) {
      $dst = Join-Path $backup $rel
      New-Item -ItemType Directory -Force (Split-Path $dst) | Out-Null
      Copy-Item $src $dst
    }
  }
  if ($depsChanged) { Info 'node_modules/ is not backed up (restore it by redeploying an older bundle)' }
  Get-ChildItem $deployDir -Directory -Filter 'minipc-backup-*' |
    Sort-Object LastWriteTime -Descending | Select-Object -Skip $KeepBackups |
    ForEach-Object { Remove-Item $_.FullName -Recurse -Force; Info "pruned old backup $($_.Name)" }

  Step 'Copying to the mini-PC'
  foreach ($rel in $changed) {
    $dst = Join-Path $share $rel
    New-Item -ItemType Directory -Force (Split-Path $dst) | Out-Null
    Copy-Item (Join-Path $bundle $rel) $dst -Force
  }
  if ($depsChanged) {
    # node_modules belongs entirely to the bundle, so mirror it (removes packages no longer used).
    robocopy (Join-Path $bundle 'node_modules') (Join-Path $share 'node_modules') /MIR /R:2 /W:2 /NFL /NDL /NJH /NJS /NP | Out-Null
    if ($LASTEXITCODE -ge 8) { Fail "copying node_modules failed (robocopy exit $LASTEXITCODE)" }
    foreach ($f in 'package.json', 'package-lock.json') { Copy-Item (Join-Path $bundle $f) (Join-Path $share $f) -Force }
  }
  $bad = @($changed | Where-Object { Test-Differs $_ })
  if ($bad.Count -gt 0) { Fail ("copied files don't match the bundle: " + ($bad -join ', ')) }
  Info "copied and verified $($changed.Count) file(s)"
}

# --- Restart -----------------------------------------------------------------------------
# hub-backup\ scripts are run by their own scheduled task, not the server: no restart needed.
$serverChanged = $depsChanged -or @($changed | Where-Object { $_ -notlike 'hub-backup\*' }).Count -gt 0
if (-not $serverChanged -and -not $ForceRestart) {
  Step 'Done: only hub-backup scripts changed; backend not restarted'
  exit 0
}
if ($NoRestart) {
  Step 'Done: files copied; skipped restart (-NoRestart). New code loads on the next restart.'
  exit 0
}
Step 'Restarting the backend'
if (-not (Test-Path (Join-Path $share 'run-backend.ps1'))) {
  Fail 'run-backend.ps1 is not on the mini-PC, so it can''t be restarted remotely. Files are copied; restart the backend by hand.'
}
$flag = Join-Path $share 'restart.flag'
New-Item -ItemType File -Force $flag | Out-Null
$deadline = (Get-Date).AddSeconds(15)
while ((Test-Path $flag) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 500 }
if (Test-Path $flag) {
  Remove-Item $flag -Force -ErrorAction SilentlyContinue
  Fail 'restart.flag was not picked up within 15s - is the startup task running run-backend.ps1? Files are copied; restart the backend by hand.'
}
Info 'restart triggered'

$deadline = (Get-Date).AddSeconds($HealthTimeoutSec)
$h = $null
do {
  Start-Sleep 2
  $h = Get-Health
  if ($h -and $h.ok -and [int]$h.speakers -ge $expected) { break }
} while ((Get-Date) -lt $deadline)

if (-not ($h -and $h.ok)) { Fail "backend did not come back within ${HealthTimeoutSec}s ($healthUrl)" }
if ([int]$h.speakers -lt $expected) {
  Fail "backend is up but reports $($h.speakers) of $expected speaker(s) after ${HealthTimeoutSec}s"
}

$secs = [int]((Get-Date) - $started).TotalSeconds
Step "Done in ${secs}s: backend is up with $($h.speakers) speaker(s)"
exit 0
