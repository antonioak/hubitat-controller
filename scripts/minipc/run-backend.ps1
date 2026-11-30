# Runs the SHC backend on the mini-PC and keeps it running.
#  - Restarts it if it exits or crashes.
#  - Restarts it on demand when a file named "restart.flag" appears next to this script, so the
#    build machine can deploy over the file share and trigger a restart without remote-login access.
# Lives in the backend folder on the mini-PC (beside dist/ and package.json); start_backend.bat runs it.

Set-Location $PSScriptRoot

while ($true) {
  Remove-Item restart.flag -ErrorAction SilentlyContinue
  Write-Host "[run-backend] starting backend $(Get-Date -Format s)"
  $p = Start-Process node 'dist/index.js' -NoNewWindow -PassThru

  while (-not $p.HasExited -and -not (Test-Path restart.flag)) { Start-Sleep 2 }

  if ($p.HasExited) {
    # Exited on its own (crash, or port still held by an old instance): pause so a failure that
    # repeats immediately doesn't spin.
    Write-Host "[run-backend] backend exited (code $($p.ExitCode)); restarting in 5s"
    Start-Sleep 5
  } else {
    Write-Host "[run-backend] restart.flag found; restarting"
    Stop-Process $p.Id -Force
    Start-Sleep 1
  }
}
