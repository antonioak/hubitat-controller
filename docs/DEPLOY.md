# Deploying to the Hubitat File Manager

The app builds to a single self-contained `dashboard.html` (~230 KB) with all CSS/JS inlined,
so it serves cleanly from the hub's File Manager. One small JSON file (`shc-config.json`)
supplies your Maker API details at runtime. Rooms and devices are read **live from the hub** —
there is nothing per-home to hardcode.

## 1. Enable the Maker API (get your appId + token)

The dashboard talks to your hub through Hubitat's **Maker API** app. If you haven't set it up:

1. In the Hubitat web UI: **Apps → Add Built-In App → Maker API**.
2. In the Maker API instance, under **Select Devices**, add **every device you want the
   dashboard to control**. Only devices added here are returned by the API and appear in the UI.
   (You can come back and add more later; they show up automatically — no rebuild.)
3. Enable **Allow Access via Local IP Address**. (Served from the hub File Manager, the
   dashboard calls the API same-origin over your LAN.)
4. Click **Done**, then reopen the Maker API instance. It lists endpoint URLs shaped like:

   ```
   http://<hub-ip>/apps/api/27/devices?access_token=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
   ```

   - The number after `/api/` (here `27`) is your **`appId`**.
   - The `access_token` value is your **`token`**.

> Security: treat the token as a secret — it grants control of every device in the Maker API
> app. Never commit it. Regenerate it in Hubitat if it is ever exposed.

## 2. Build

```bash
npm run build:hub
```

Produces `dist/dashboard.html`.

## 3. Create the runtime config

Copy `public/shc-config.example.json` to `shc-config.json` and fill in your details. This file
is read at runtime and kept **out of** the built `dashboard.html`, so the token is never baked
into the bundle.

```jsonc
{
  "appId": "27",                 // from step 1 — the number in the Maker API URL
  "token": "xxxxxxxx-…",         // from step 1 — the access_token value
  "hubUrl": "",                  // leave empty: served from the hub, uses the page origin (same-origin, no CORS)
  "pollIntervalMs": 30000,       // full device re-sync interval (ms); also picks up newly added devices
  "lightTransitionSeconds": 0,   // dimmer fade time; 0 = instant (avoids the slow default fade)
  "content": [                   // optional: curated "quick play" chips in the audio detail panel
    { "play": "loadPlaylist", "number": 1, "label": "My Playlist", "icon": "music" },
    { "play": "loadFavorite", "number": 1, "label": "My Radio Station", "icon": "radio" }
  ]
}
```

### The `content` chips (Sonos quick-play)

Each entry is a one-tap button shown when you open a Sonos player. It declares which Maker API
command starts it:

- **`"play": "loadPlaylist"`** — plays a **Sonos Playlist** by number. This is the reliable path
  for streaming-service playlists (e.g. Amazon Music playlists you've saved as Sonos Playlists).
- **`"play": "loadFavorite"`** — plays a **Sonos Favorite** by number. Reliable for Sonos
  Radio / station favorites; note the Sonos favorites API does **not** return most third-party
  service favorites, so prefer `loadPlaylist` for service content.
- **`number`** — the `#N` index. Find it from the player's `currentPlaylist` / `currentFavorite`
  attribute (it reads `"Playlist #N Name"` / `"Favorite #N Name"` while that item is playing), or
  by running **Get Playlists** / **Get Favorites** on the Sonos Advanced device and reading the
  `playlists` / `favorites` value in its child device's **State Variables**.
- **`label`** is the chip text; **`icon`** is an optional Tabler icon name (defaults to `music`).

Leave `content` out entirely if you don't use it.

## 4. Upload to the hub

In the Hubitat web UI: **Settings → File Manager → + Choose** and upload:

- `dist/dashboard.html`
- `shc-config.json`

Then open: `http://<hub-ip>/local/dashboard.html`

The status pill should read **Connected** (it reads **Demo mode** if `shc-config.json` is
missing or still has placeholder `REPLACE_…` values).

## 5. Mount on a tablet (Fully Kiosk Browser)

1. Install **Fully Kiosk Browser** on the tablet.
2. Set the **Start URL** to `http://<hub-ip>/local/dashboard.html`.
3. Enable **fullscreen / kiosk mode** and disable screen timeout as desired.
4. In the app, navigate to the room this tablet lives in and tap **Set as default** — that
   tablet now opens to that room. (Each tablet remembers its own default via local storage;
   you can also pin it with a URL param: `...dashboard.html?room=living`.)

## Updating later

Re-run `npm run build:hub` and re-upload `dashboard.html`. The config file stays as it is.
When you add devices in Hubitat (and to the Maker API app), they appear automatically — no
rebuild needed.

## Deploy the mini-PC backend (Phase 2 — optional)

The Phase 2 backend (`backend/`) is a small Node/Express service that adds **enhanced Sonos
control** (ad-hoc grouping, authoritative playback state, combined playlists + favorites) and can
**host the dashboard itself** so the dashboard and backend share one origin. It is **additive**:
the Hubitat File Manager copy of the dashboard stays canonical, and nothing outside Sonos depends
on the mini-PC being up. Skip this whole section if the hub dashboard is all you need.

> This repo is the **build machine**. You build a turnkey bundle here, copy it to the mini-PC, and
> run it — **no build and no `npm install` on the target**, as long as it's the same OS + CPU
> architecture (the bundle ships `node_modules`). See `scripts/bundle-backend.mjs`.

### Prerequisites

- **Build machine (this repo):** Node 20+ with the repo deps installed:
  ```bash
  npm install
  npm install --prefix backend
  ```
- **Mini-PC (the target):** just a **Node 20+ runtime** to run `npm start`. Same OS + CPU arch as
  the build machine ⇒ the copied `node_modules` runs as-is; a different arch ⇒ run `npm ci` on the
  target instead (step 5).

### 1. Configure the backend (Sonos)

Copy the template and set the port + how speakers are found:

```bash
cp backend/backend-config.example.json backend/backend-config.json
```

```jsonc
{
  "port": 3001,
  "sonos": {
    "discovery": "auto",   // "auto" = UPnP multicast discovery on the LAN
    "speakers": []         // optional manual overrides (below)
  }
}
```

`discovery: "auto"` finds speakers by UPnP and is enough for most setups. If multicast is flaky on
your network, use `"manual"` and list speakers explicitly:

```jsonc
"speakers": [
  { "ip": "<speaker-ip>", "name": "Living Room" }
  // optional: add "hubitatLabel" or "hubitatDeviceId" if the Hubitat
  // device label doesn't follow the "{name} Sonos" pattern
]
```

This file is git-ignored (it carries speaker IPs); it gets bundled to the mini-PC in step 3.

### 2. Configure the dashboard for the mini-PC

The backend serves the dashboard out of `backend/public/`. Create its runtime config there:

```bash
cp backend/public/shc-config.example.json backend/public/shc-config.json
```

```jsonc
{
  "appId": "27",
  "token": "xxxxxxxx-…",
  "hubUrl": "http://<hub-ip>",               // REQUIRED off-hub — see gotcha
  "backendUrl": "http://<backend-ip>:3001",  // the mini-PC's own address + port
  ...
}
```

> **The one gotcha:** `hubUrl` defaults to the *page origin*. Served from the hub it resolves to the
> hub automatically; served from the mini-PC it would resolve to the mini-PC and every Hubitat
> command would hit the wrong host. When the mini-PC hosts the dashboard you **must set `hubUrl`
> explicitly** to the hub's address. `backendUrl` is what points the dashboard at the backend for
> Sonos.

Both `backend/public/dashboard.html` and `backend/public/shc-config.json` are git-ignored (the
config carries the Maker API token).

### 3. Build the turnkey bundle

From the repo root:

```bash
npm run build:deploy
```

This builds the dashboard, stages it into `backend/public/`, compiles the backend, and assembles a
self-contained bundle at **`deploy/backend/`**:

```
deploy/backend/
  dist/                compiled server
  public/              dashboard.html + shc-config.json  (served at /)
  node_modules/        runtime deps — so the target needs no install
  package.json         defines `npm start`
  package-lock.json
  backend-config.json  port + Sonos config
```

For single-file transfer, `npm run bundle:zip` also emits `deploy/shc-backend-bundle.zip`.
(`deploy/` is git-ignored — platform-specific `node_modules`, plus configs holding the token +
speaker IPs.)

> **Backend-only variant:** to keep serving the dashboard from the hub and use the mini-PC purely
> as the Sonos API, leave `backend/public/` without a dashboard and run `npm run build:backend`
> instead. Then point the hub-hosted dashboard's `backendUrl` at the mini-PC.

### 4. Copy the bundle to the mini-PC

Copy the whole `deploy/backend/` folder (or unzip `shc-backend-bundle.zip`) to the mini-PC — e.g.
`C:\shc-backend\` or `/opt/shc-backend/`. Keep `dist/` and `public/` as siblings; the server
resolves `../public` from `dist/`.

### 5. Start it

Install a **Node 20+ runtime** on the mini-PC if it doesn't have one, then from the copied folder:

```bash
npm start        # = node dist/index.js
```

You should see `[server] listening on http://localhost:3001`. If the target is a **different OS or
CPU arch** than the build machine, the copied `node_modules` won't be compatible — run `npm ci`
once in the folder first (needs the same Node major version).

### 6. Verify

- `http://<backend-ip>:3001/` → the dashboard; the status pill should read **Connected**.
- `http://<backend-ip>:3001/health` → `{"ok":true,"speakers":N}` with your speaker count.

### 7. Keep it running + remote access

- **Run as a service** so it survives reboots: Windows → NSSM or a Task Scheduler "at startup" task
  (or `pm2`); Linux → a `systemd` unit (or `pm2`). Wrap `npm start` (or `node dist/index.js`).
- **Remote access:** install **Tailscale** on the mini-PC and reach it over the tailnet. It's plain
  HTTP on the LAN and the token is still browser-fetched, so don't expose the backend directly to
  the internet — go through the overlay network.

### 8. Connect the household Google account (optional)

The Home screen's **Day at a Glance** agenda (merged calendars + Google Tasks) reads from one
household Google account. The dashboard is static and Google sends no CORS headers, so the backend
proxies everything: it holds a single read-only OAuth refresh token and serves the merged agenda at
`/calendar` and tasks at `/tasks`. Without this block the card just shows "Household calendar isn't
connected yet" — everything else works. (The **family photo** slideshow is separate and needs no
Google account — see step 9.)

One OAuth client covers both features. You only grant the scopes for the features you enable:
Calendar is always requested; **Tasks** is added only when you turn it on in the config, so the
consent screen asks for exactly what you use — and only *sensitive* scopes, no *restricted* ones.

**a. Create a Google OAuth client** (one time, free — [Google Cloud Console](https://console.cloud.google.com/)):

1. Create (or pick) a project while signed in as the **household** Google account.
2. **APIs & Services → Library →** enable the APIs for the features you want:
   - **Google Calendar API** — always (the agenda).
   - **Google Tasks API** — for the "Due today" / to-do items on the agenda.
3. **APIs & Services → OAuth consent screen:** User type **External**, fill the app name/support email,
   and add the household account as a **Test user**. Add the scopes matching the APIs you enabled:
   - `.../auth/calendar.readonly`
   - `.../auth/tasks.readonly` (if using Tasks)
4. **APIs & Services → Credentials → Create credentials → OAuth client ID → Web application.**
   Under **Authorized redirect URIs** add exactly:
   `http://localhost:3001/google/oauth/callback`
   Copy the **Client ID** and **Client secret**.

> **Why `localhost` and not the mini-PC's IP?** Google only accepts `http://` redirect URIs on
> `localhost`; a LAN IP would need HTTPS. So run the one-time authorization *from the mini-PC's own
> browser*, or from your laptop over an SSH tunnel:
> ```bash
> ssh -L 3001:localhost:3001 <you>@<backend-ip>
> ```
> then open `http://localhost:3001/google/auth` on the laptop. After this one-time step the token
> is stored on the mini-PC and normal LAN access to the dashboard works.

**b. Add the credentials to `backend-config.json`** on the mini-PC (alongside `port`/`sonos`):

```jsonc
"google": {
  "clientId": "…apps.googleusercontent.com",
  "clientSecret": "…",
  "redirectUri": "http://localhost:3001/google/oauth/callback",
  "calendar": {
    "calendarIds": [],   // [] or omit = every calendar the account subscribes to
    "daysAhead": 7
  },
  "tasks": { "enabled": true }               // omit or set false to skip Tasks
}
```

- **`calendar.calendarIds: []`** (or omit) = every calendar selected in the account's Google Calendar.
  To limit it, list specific IDs (each calendar's *Settings → Integrate calendar → Calendar ID*).
- **`tasks.enabled`** defaults on when the `tasks` block is present; set `false` (or omit the block)
  to leave the Tasks scope unrequested.
- The client secret lives only in this git-ignored file — never commit it.

**c. Authorize once.** Restart the backend, then visit **`/google/auth`** (on the mini-PC, or via the
SSH tunnel above). Sign in as the household account, grant the requested read-only access, and you'll
see "Connected ✓". The refresh token is written to git-ignored `backend/google-token.json`; the
agenda and tasks appear on the dashboard within a few minutes.

- **Re-check status:** `http://<backend-ip>:3001/calendar` → `{"configured":true,"events":[…]}`
  (likewise `/tasks`).
- **Re-authorize** (revoked access, changed account, or newly added scope): delete
  `google-token.json` and repeat step c.

> **⚠️ Test-user apps expire the token every 7 days.** While the OAuth consent screen is in
> **"Testing"** publishing status, Google expires the refresh token after 7 days — the agenda and
> tasks silently go empty and `/calendar` returns `{"configured":true,"events":[],"error":…}`. To
> stop that you'd **Publish** the app to production, but production with sensitive scopes routes into
> Google's verification. Since photos no longer need the *restricted* Drive scope, the remaining
> Calendar/Tasks are only *sensitive* and easier to publish — or just re-authorize (step c) when the
> cards go blank. (Workspace accounts can instead set the consent screen to **Internal**: no expiry,
> no verification.)

### 9. Family photo slideshow (local folder, optional)

The rotating photo on the Home screen is served from a **plain folder of images on the mini-PC** — no
Google account, no cloud, no token that can expire. The backend lists the folder and serves the
bytes at `/photos`; the dashboard shows one photo per day (shuffled, stable across reloads).

1. Put your pictures in a folder on the mini-PC. By default the backend looks in a **`photos/`
   folder beside the bundle** (a sibling of `dist/` and `public/`), i.e. `deploy/backend/photos/`.
   To keep photos outside the deploy folder so redeploys never disturb them, point `dir` at an
   absolute path instead:
   ```jsonc
   "photos": { "dir": "C:\\shc-photos" }   // absolute path (recommended), or "photos" (relative to the bundle)
   ```
   This is a **top-level** block in `backend-config.json`, a sibling of `google` — not inside it.
2. Use **web-renderable formats: JPG, PNG, GIF, WebP, or AVIF.** HEIC/HEIF (the iPhone default),
   TIFF, and BMP are skipped — browsers can't display them, so convert those to JPG first.
3. No restart needed to add/remove pictures — the listing refreshes within ~1 minute (and the
   dashboard picks a new photo at local midnight).
4. **Check status:** `http://<backend-ip>:3001/photos` → `{"configured":true,"photos":[…]}`.
   `configured:false` means the folder doesn't exist yet; an empty `photos` array means it's there
   but holds no renderable images.

### 10. Daily Hubitat hub backup (optional)

The mini-PC can back up the Hubitat hub every day. `scripts/minipc/backup-hub.ps1` asks the hub
for a fresh backup (`/hub/backupDB?fileName=latest`, the same call as the hub UI's download button)
and also saves the File Manager files (`dashboard.html`, `shc-config.json`), which the hub backup
doesn't include. Each run goes into its own `backups/<yyyy-MM-dd_HHmm>/` folder. Folders older
than 60 days are pruned, and the newest 10 are always kept.

1. The bundle carries the scripts in `hub-backup/`, so `npm run deploy:minipc` puts them on the
   mini-PC. A deploy that only changes these scripts doesn't restart the backend.
2. **One-time, on the mini-PC, in an elevated PowerShell:**
   `powershell -ExecutionPolicy Bypass -File "<backend folder>\hub-backup\install-hub-backup.ps1" -Hub <hub-ip>`.
   This registers the "SHC Hubitat Backup" scheduled task, which runs daily at 04:30 as SYSTEM and
   catches up a missed run when the PC comes back on. It then runs once and prints the result.
   Options: `-Dest`, `-User`, `-At 03:00` and `-KeepDays 90`. Re-run the installer to change any of them.
   - **`-Dest <folder>` sets where backups go.** The default is `hub-backup\backups\`. It can be a
     local folder, a second drive or a UNC path like `\\nas\backups\hubitat`. Use the UNC path, not
     a mapped drive letter, because the task can't see mapped drives. Pruning deletes only the
     script's own dated folders, so a shared folder is safe.
   - **`-User <account>` runs the task as that account instead of SYSTEM.** Windows asks for its
     password once, and Task Scheduler stores it. Use it when `-Dest` is a share that needs a
     login or a OneDrive folder, which SYSTEM can't reach.
3. **Check it:** `<backend folder>\hub-backup\last-backup.json` reports `ok`, the time, the
   destination and the sizes. It is written beside the script wherever `-Dest` points, so it's
   always readable over the share from the build machine. `backup.log` in the destination has the history.
4. **Restore:** in the hub UI, go to Settings → Backup and Restore and upload the `.lzf`. Upload
   the File Manager files in the hub's File Manager.

Notes: hub login security must be off, or the script gets a login page and fails loudly. The
backups include `shc-config.json`, which holds the Maker API token, so keep the folder private.
A local backup restores apps, devices and rules, but Z-Wave and Zigbee pairings live on the hub's
radio, so moving to a *replacement* hub needs Hubitat's Hub Protect.

### Updating later

**Automated (recommended):** with the mini-PC's backend folder shared to the build machine,
`npm run deploy:minipc` does the whole update. It builds, copies only the files that changed
(never the mini-PC's `backend-config.json`, `shc-config.json`, `google-token.json` or `photos/`),
backs up what it replaces to `deploy/minipc-backup-<timestamp>/`, restarts the backend, and waits
for `/health`. Add `-- -DryRun` to preview. One-time setup:

1. **Share the backend folder** from the mini-PC to a dedicated non-admin local account. On the
   mini-PC, in an admin PowerShell, run `New-LocalUser shcdeploy …`. Then run
   `Grant-SmbShareAccess -Name backend -AccountName shcdeploy -AccessRight Change`, and
   `icacls "<backend folder>" /grant "shcdeploy:(OI)(CI)M"`.
2. **Save that login on the build machine:** `cmdkey /add:<mini-pc> /user:<mini-pc>\shcdeploy /pass`.
3. **Run the backend through `scripts/minipc/run-backend.ps1`.** Copy it into the backend folder
   and point the startup scheduled task at
   `powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<backend folder>\run-backend.ps1"`.
   In the task's Settings, untick "Stop the task if it runs longer than…". The script restarts the
   backend if it crashes, or within ~2s when a `restart.flag` file appears in the folder.
4. **Point the deploy script at the mini-PC:** copy `scripts/minipc/deploy-target.example.json`
   to `deploy-target.json` (git-ignored) and set `host` + `share`.

**Manual:** re-run `npm run build:deploy` on the build machine and re-copy `deploy/backend/` to the
mini-PC (the bundler skips the `node_modules` copy when deps haven't changed, so rebuilds are fast),
then restart the service. Don't overwrite the mini-PC's own `backend-config.json`,
`public/shc-config.json` or `google-token.json` if they differ from the build machine's. Dashboard-only changes just need the refreshed `public/dashboard.html`. The
`photos/` folder isn't part of the bundle, so re-copying `deploy/backend/` won't touch your pictures
— unless you keep them *inside* it; an absolute `dir` avoids that entirely.
