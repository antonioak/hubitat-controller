# Smart Home Controller

A custom, end-user-friendly controller for a Hubitat C-8 Pro smart home — built for wall
tablets and phones. Aurora visual design (dark glass, glowing active devices).

- **Rooms** with per-tablet default room, **scenes**, **favorites**, rich **visual device
  status**, and **house-wide Sonos voice announcements**.
- **Automatic device pickup:** the device list and room layout always come live from the
  Hubitat Maker API; newly integrated devices appear on their own — nothing per-home is
  hardcoded. Scenes/favorites/custom names use a built-in default overlay (a hub-loaded
  `house.json` overlay is planned).
- **Static-first:** builds to a single `dashboard.html` served from the Hubitat File Manager.
  Designed to migrate later to a mini PC + backend + Tailscale without a rewrite.

## Quick start

```bash
npm install
npm run dev        # runs in DEMO mode with sample devices — no hub needed
```

Open http://localhost:5173. With no config it runs in demo mode.

### Connect to your hub (local dev)

1. Copy `.env.example` to `.env.local` and set `HUB_URL` to your hub, e.g.
   `HUB_URL=http://192.168.1.50`. The dev server proxies REST + the event websocket so the
   browser sees them as same-origin.
2. Copy `public/shc-config.example.json` to `public/shc-config.json` and fill in your Maker
   API `appId` and `token`. This file is git-ignored — never commit your token. (New to the
   Maker API? See [docs/DEPLOY.md](docs/DEPLOY.md#1-enable-the-maker-api-get-your-appid--token)
   for how to enable it and where the `appId`/`token` come from.)
3. Restart `npm run dev`. The status pill changes from "Demo mode" to "Connected".

## Build + deploy to the hub

```bash
npm run build:hub          # emits dist/dashboard.html (single self-contained file)
```

Upload to the Hubitat File Manager, then open `http://{hub_ip}/local/dashboard.html`.
See [docs/DEPLOY.md](docs/DEPLOY.md) for the full checklist (config files, Fully Kiosk,
default room per tablet).

## Architecture

See the approved plan and [docs/DEPLOY.md](docs/DEPLOY.md). Key pieces:

| Area | File |
| --- | --- |
| Maker API REST client | `src/api/hubitat.ts` |
| Demo (no-hub) client | `src/api/demo.ts` |
| Runtime config loader | `src/api/config.ts` |
| App state store | `src/state/store.ts` |
| Capability → visual mapping | `src/lib/visual.ts` |
| House overlay model | `src/model/house.ts` |
