# Smart Home Controller — Requirements & Design

A custom, end-user-friendly web controller for a [Hubitat](https://hubitat.com/) smart home,
built for wall-mounted tablets and phones. It talks directly to the Hubitat **Maker API**
(local REST + event websocket) and presents a clean, visual dashboard with an "Aurora" look
(dark glass, glowing active devices). An **optional mini-PC backend** (Phase 2) layers on
enhanced Sonos control and enables remote access — the dashboard runs fully without it.

This document describes *what* the app does and *why* it is built the way it is. For
build-and-deploy steps see [DEPLOY.md](DEPLOY.md).

---

## 1. Goals

- A controller UI that needs **no technical knowledge** of the underlying smart-home system —
  usable by anyone in the household or a visitor.
- Optimized for **tablets and phones**, including tablets permanently mounted in rooms.
- Control any device exposed by the hub, trigger **multi-device scenes** (e.g. "Movie night",
  "Away", "Vacation"), and make **house-wide voice announcements**.
- **Visual** device status — not just text. An on light glows; a running fan spins; an active
  thermostat shows flame/snowflake; everything "on" animates consistently.
- **Static-first and self-contained:** the dashboard builds to a single HTML file that can be
  served straight from the hub and works with Hubitat alone. The clean migration path to a small
  always-on server (for remote access and enhanced Sonos) is now realized as the **optional
  Phase 2 backend** (§6) — added without a rewrite, and without the dashboard depending on it.

## 2. Non-goals

- No dependency on Home Assistant, vendor clouds, or third-party dashboard subscriptions.
- **The dashboard requires no server of its own.** It is pure client-side HTML/CSS/JS calling
  the Maker API directly and always works with Hubitat alone. The Phase 2 backend (§6) is an
  *additive* enhancement layer for Sonos — never a dependency for core device control.
- No always-on infrastructure is *required*. The backend and remote access are opt-in (§6, §9),
  not part of the base hub deployment.

## 3. Target users & devices

- **Users:** household members and guests with no smart-home expertise; an enthusiast owner who
  configures rooms, scenes, and favorites.
- **Hub:** Hubitat (Matter-capable) with the **Maker API** app enabled.
- **Device classes supported by the visual layer:** lights/dimmers, fans, smart plugs/outlets,
  generic switches, motion sensors, contact sensors, thermostats (with temperature), AV
  receivers (input + volume), and audio players (Sonos). New device classes degrade gracefully
  to a generic on/off tile.

## 4. Functional requirements

### 4.1 Device control
- List every device the Maker API exposes and render each as a tile with a category icon,
  accent color, and live status.
- Tap a tile to toggle on/off; open a **detail panel** for devices with richer controls:
  - **Lights:** brightness slider (0–100%); level changes send an explicit transition so bulbs
    jump instead of slow-fading.
  - **Fans:** speed selection (when the device supports `setSpeed`).
  - **Thermostats:** heating/cooling setpoints and mode.
  - **AV receivers:** power, input source, volume.
  - **Audio players:** play/pause, next/previous, volume, shuffle/repeat, playlists/favorites.
- **Optimistic updates:** the UI reflects a command instantly, then reconciles against the
  device's real state from live events. Stale/out-of-order event echoes for an attribute are
  suppressed until the device confirms the chosen value (or a timeout elapses), so a late echo
  of an intermediate slider value can't clobber the final one.

### 4.2 Rooms
- Navigate between rooms via a room rail; each room shows the devices assigned to it.
- In **live mode**, rooms and device-to-room assignments come **straight from the hub**, so a
  newly integrated device automatically appears in the right room with no app change.
- Devices with no room assignment surface in a **"New / Unassigned"** group.
- **Per-tablet default room:** a tablet can be pinned to open on a specific room, remembered in
  local storage (and overridable via a `?room=<id>` URL parameter). The user sets it in-app with
  "Set as default".

### 4.3 Scenes
- Surface multi-device scenes (e.g. "Movie night", "Away", "Good morning", "Vacation") as chips.
- A scene is backed by a hub device (virtual switch / scene activator) and activated by sending
  it a command (default `on`).
- Scenes whose backing device no longer exists are automatically dropped.

### 4.4 Favorites
- A favorites row for quick access to any of:
  - a **device**, a **scene**, or a **playlist** (a named Sonos favorite/playlist).
- Favorites referencing a missing device are automatically dropped.

### 4.5 Visual status
- Each device category has an accent color and an icon that reflects real state.
- Active devices animate by type: lights **glow** (scaled by brightness), fans/cooling **spin**,
  fireplaces/heating **flicker**, and everything else **pulses**. Inactive devices are static.
- "Active" is computed per category — e.g. motion = active, contact = open, audio = playing,
  thermostat = enabled or fan running — not just a raw on/off flag.

### 4.6 House-wide voice announcements
- A text input (plus quick-phrase buttons) broadcasts a spoken message to **every speaker the
  hub exposes** that supports speech (`speak`/`playText`).
- Currently targets Sonos; the design leaves room to extend to other speaker platforms later.

### 4.7 Multi-room audio correctness
- Group-playback commands (play/pause/next/previous/shuffle/repeat/load playlist, etc.) are
  routed to the **group coordinator** when sent from a grouped follower speaker, so transport
  controls work from any room. Per-speaker actions (volume/mute) stay local to that speaker.
- **Ad-hoc grouping** (join/leave speakers on the fly) requires the Phase 2 backend; the Maker
  API driver only operates on statically configured members. When the backend is live it is the
  source of truth for Sonos group topology and playback state (§6).

### 4.8 Demo mode
- With no/placeholder config, the app runs fully in **demo mode** against a built-in sample
  device set — no hub required — so the UI is alive for development and evaluation.

## 5. Connection & live updates

- **REST:** device list via `GET /devices/all`; commands via
  `GET /devices/{id}/{command}[/{arg}]`. Attribute shapes from different endpoints are
  normalized (array-of-`{name,currentValue}` **or** flat object), and numeric strings coerced.
- **Events:** an **event websocket** (`/eventsocket`) pushes device changes in real time, with
  automatic reconnect/backoff. Device events update the matching attribute in place.
- **Periodic resync:** a configurable poll (default 30 s) re-fetches the full device list, which
  also picks up newly integrated devices. In-flight optimistic values are preserved across a
  resync until confirmed.
- **Sonos via the backend (when present):** the mini-PC backend subscribes to Sonos UPnP events
  and pushes real-time playback state (status, track, album art, group topology) to the dashboard
  over its own WebSocket. When the backend is live it is **authoritative for Sonos playback
  state**, and Hubitat's (often stale) Sonos events for those attributes are ignored. Without a
  backend, Sonos state comes from Hubitat like any other device.
- **Connection status** is surfaced to the user as demo / connecting / live / offline.

## 6. Architecture

| Layer | Choice |
| --- | --- |
| Device control & automation | Hubitat hub |
| Device API | Hubitat Maker API (local REST + event websocket) |
| UI | React + TypeScript single-page app |
| State | Zustand store |
| Icons | Tabler icons |
| Build | Vite, bundled to a single self-contained HTML file |
| Tablet display | Fully Kiosk Browser (or any browser) |
| Enhanced Sonos + hosting (optional) | Node/Express mini-PC backend (`@svrooij/sonos`, UPnP events, WebSocket) |
| Remote access (optional) | Backend box on a VPN/overlay network (e.g. Tailscale) |

```mermaid
flowchart TD
    T["Tablets and phones<br/>Fully Kiosk / browser"]
    subgraph DASH["dashboard.html — single-file React SPA"]
        HY["HybridClient<br/>routes commands, falls back"]
        CFG["shc-config.json<br/>appId · token · backendUrl"]
    end
    T --> HY
    HY -. reads .-> CFG
    subgraph HUBITAT["Hubitat — canonical, always required"]
        HC["HubitatClient<br/>REST + /eventsocket"]
        MK["Maker API"]
        HUB["Hubitat hub"]
        DEV["Lights · Fans · Thermostats<br/>AVR · Sensors · Sonos driver"]
        HC --> MK --> HUB --> DEV
    end
    subgraph BACKEND["Mini-PC backend — optional · Phase 2 · Sonos only"]
        BC["BackendClient<br/>REST + WebSocket"]
        BE["Node / Express<br/>@svrooij/sonos"]
        SON["Sonos speakers<br/>local UPnP"]
        BC --> BE --> SON
    end
    HY -->|all non-Sonos, plus Sonos fallback| HC
    HY -->|Sonos commands and live state| BC
```

Both the demo and live clients implement one small `HubClient` contract
(`listDevices` / `sendCommand` / `subscribe`), so the rest of the app is agnostic to whether it
is talking to a real hub or sample data.

### Optional backend (Phase 2)

The dashboard is **static-first and Hubitat-canonical**; the backend is an *additive* Sonos
enhancement layer the dashboard uses when it is configured and reachable, and falls back from
when it is not:

- **`HybridClient`** wraps the Hubitat client and an optional `BackendClient`. Sonos commands
  (transport, grouping, content) route to the backend; everything else goes to Hubitat. If
  `backendUrl` is absent or the backend is unreachable, it transparently falls back to Hubitat,
  so nothing non-Sonos ever depends on the backend.
- **Backend owns Sonos playback state.** It subscribes to Sonos UPnP events, polls group
  topology (UPnP topology events are unreliable), and propagates the coordinator's status/track
  to followers. It is authoritative for `status` / `trackDescription` / `currentArtistName` /
  `albumArtURI`, which Hubitat reports unreliably for ad-hoc groups.
- **Dynamic ad-hoc grouping** (join/leave) is done here via the local Sonos API — impossible
  through the Maker API driver alone.
- **Combined content:** merges Sonos playlists (`SQ:`, played via `loadPlaylist`) with
  user-added favorites (`FV:2`, played via `loadFavorite`) for the quick-play chips.
- **Can host the dashboard.** The backend serves the same `dashboard.html` (static files), so
  the dashboard and backend share one origin; the Hubitat File Manager copy stays canonical.
- **Enables remote access** when the backend box joins a VPN/overlay network (e.g. Tailscale).

### Key modules
| Area | File |
| --- | --- |
| Maker API REST + websocket client | `src/api/hubitat.ts` |
| Demo (no-hub) client | `src/api/demo.ts` |
| Runtime config loader | `src/api/config.ts` |
| App state store (optimistic updates, resync) | `src/state/store.ts` |
| Capability → visual mapping | `src/lib/visual.ts` |
| Sonos grouping / transport helpers | `src/lib/sonos.ts` |
| House overlay model + derivation | `src/model/house.ts`, `src/model/deriveHouse.ts` |
| Hybrid client (Hubitat + backend routing/fallback) | `src/api/hybrid.ts` |
| Backend client (REST + WebSocket + content) | `src/api/backend.ts` |
| Backend server (Express + WebSocket) | `backend/src/index.ts` |
| Backend Sonos state manager (UPnP events, topology) | `backend/src/sonos/manager.ts` |
| Backend combined content browse (`SQ:` + `FV:2`) | `backend/src/sonos/browse.ts` |

## 7. Data model

- **Device** — normalized from the Maker API: `id`, `label`, `type` (hint only), `capabilities`,
  `commands`, `attributes`, and optional Hubitat `room`/`roomId`. The capability set (not the
  type string) drives categorization and which controls are shown.
- **House overlay** — an *organization* layer only, **never** the source of truth for which
  devices exist:
  - `homeName`, `rooms`, `deviceRoom` (device → room), `scenes`, `favorites`, and optional
    per-device `overrides` (label / icon / hidden).
  - In live mode the overlay is derived from hub room data; scenes/favorites are kept only when
    their referenced devices still exist; certain utility device types are hidden by default.

## 8. Configuration, security & deployment

- **Runtime config** (`shc-config.json`) supplies the Maker API `appId`, access `token`, optional
  `hubUrl` (defaults to the page origin for same-origin/no-CORS when served from the hub), poll
  interval, and light-transition seconds. It is **read at runtime** and **never baked into the
  built HTML**.
- **Secrets are not committed.** The config file and the house layout are git-ignored; the repo
  ships only `*.example.json` templates with placeholders.
- **Single-file build** produces one `dashboard.html` (CSS/JS inlined) that can be uploaded to the
  hub's File Manager and opened at `http://<hub-ip>/local/dashboard.html`.
- **Known limitation:** the runtime config (including the Maker API token) is fetched by the
  browser and is therefore readable by anything that can reach the dashboard URL on the local
  network. The Phase 2 backend is currently **Sonos-only** and does not yet proxy the Maker API,
  so this holds whether or not the backend is running. It is acceptable for a trusted LAN; hiding
  the token behind a Maker API proxy is the main hardening step before broad remote access
  (see §9). Treat the Maker API token as a secret and regenerate it in the hub if it is ever
  exposed.

## 9. Future work

- **Done (Phase 2 backend):** the optional mini-PC backend now delivers enhanced Sonos control
  (ad-hoc grouping, authoritative playback state, combined content) and can host the dashboard;
  remote access is available by placing that box on a VPN/overlay network (e.g. Tailscale). See §6.
- **Maker API proxy:** extend the backend to proxy Hubitat and hide the Maker API token
  server-side (the token is still browser-fetched today — see §8), the main step before broad
  remote access.
- **Server-side house layout:** persist rooms/scenes/favorites/overrides in the backend and
  register a Maker API event POST URL, rather than deriving everything per-session.
- **In-app setup screen:** manage rooms, scenes, favorites, playlists, and device overrides from
  the UI instead of editing JSON.
- **Additional announcement targets** beyond Sonos.

## 10. Design language ("Aurora")

- Dark, glassy surfaces; per-category accent colors; active devices glow/animate to make state
  legible at a glance from across a room. The look is consistent between device tiles and the
  detail panel.
