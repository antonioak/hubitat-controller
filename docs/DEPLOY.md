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
   http://{hub_ip}/apps/api/27/devices?access_token=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx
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

Then open: `http://{hub_ip}/local/dashboard.html`

The status pill should read **Connected** (it reads **Demo mode** if `shc-config.json` is
missing or still has placeholder `REPLACE_…` values).

## 5. Mount on a tablet (Fully Kiosk Browser)

1. Install **Fully Kiosk Browser** on the tablet.
2. Set the **Start URL** to `http://{hub_ip}/local/dashboard.html`.
3. Enable **fullscreen / kiosk mode** and disable screen timeout as desired.
4. In the app, navigate to the room this tablet lives in and tap **Set as default** — that
   tablet now opens to that room. (Each tablet remembers its own default via local storage;
   you can also pin it with a URL param: `...dashboard.html?room=living`.)

## Updating later

Re-run `npm run build:hub` and re-upload `dashboard.html`. The config file stays as it is.
When you add devices in Hubitat (and to the Maker API app), they appear automatically — no
rebuild needed.

## Migrating to a mini PC (later)

The same `dashboard.html` works unchanged behind any static file server. Add Tailscale on that
box for remote access. A backend can later proxy the Maker API (hiding the token), persist a
house layout server-side, and register a Maker API POST URL for events.
