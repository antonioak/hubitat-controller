---
name: deploy-minipc
description: Build and deploy the backend + dashboard bundle to the mini-PC over its file share, restart the backend remotely, and verify /health. Use when the user asks to deploy, update, push to or restart the mini-PC / backend, or after backend changes once the user has agreed to deploy them.
---

# Deploy to the mini-PC

The deploy is scripted. Run the script and report what it says; don't redo its steps by hand.

```powershell
npm run deploy:minipc
```

What it does: builds the dashboard and backend (`build:deploy`), connects to the share, and copies only the files whose hashes differ (`dist/`, the dashboard, and `node_modules` only when the package files changed). It backs up what it replaces to `deploy/minipc-backup-<timestamp>/`, drops `restart.flag`, and waits until `/health` reports as many speakers as before. It takes about 30–40 s with the build, and about 12 s for the restart alone.

Options (after `--`): `-DryRun` shows what would change. `-SkipBuild` deploys the bundle already built. `-NoRestart` copies files but doesn't restart. `-ForceRestart` restarts even when nothing changed.

Run it with a timeout of at least 5 minutes, because a dependency change copies all of `node_modules`.

## When to run it

- **The user asked to deploy, update or restart the mini-PC:** run it.
- **You just finished backend changes:** build as CLAUDE.md requires. Then offer the deploy rather than doing it unasked. It restarts the live backend, and Sonos control drops out for about 10 s.
- **Not sure what would change:** run `-DryRun` first and show the user the list.

## Rules

- **Never copy files to the share by hand** and never write the mini-PC's own files: `backend-config.json`, `public/shc-config.json`, `google-token.json` and `photos/`. The script already excludes them. If something isn't covered, change the script.
- **Never touch the mini-PC's login or remote access.** Don't use or ask for the Admin password, don't change WinRM/TrustedHosts settings, and don't enable SMB guest access. Access is a limited local account whose login is saved in Credential Manager on this PC.
- The target host and share come from git-ignored `scripts/minipc/deploy-target.json`. Never commit it or write the hostname into tracked files; the repo is public.

## If it fails

| Message | Meaning / fix |
|---|---|
| `missing ...deploy-target.json` | First run on this machine. Copy `deploy-target.example.json` and ask the user for the mini-PC's host and share name. |
| `can't open \\host\share` | Mini-PC is off or asleep, or no saved login. Check `cmdkey /list:<host>`. If that's empty, ask the user to re-save the login with `cmdkey /add:<host> /user:<host>\shcdeploy /pass`; they type the password themselves. |
| `restart.flag was not picked up` | The startup task isn't running `run-backend.ps1`. The files were copied, so ask the user to restart the backend on the mini-PC by hand or check the scheduled task. |
| `backend did not come back` / `reports N of M speakers` | Restart happened but the backend is unhealthy. Check `/health` again after a minute: a speaker may be offline or still rebooting. If it stays down, roll back. |

## Rolling back

Copy the files from the newest `deploy/minipc-backup-*` folder back onto the share, keeping the same relative paths. Then create `restart.flag` in the share's root and check `/health`. Ask the user before rolling back. Backups hold only the files a deploy replaced, and not `node_modules`.
