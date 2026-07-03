# Smart Home Controller — Requirements & Design

A custom, end-user-friendly web controller for a [Hubitat](https://hubitat.com/) smart home,
built for wall-mounted tablets and phones. It talks directly to the Hubitat **Maker API**
(local REST + event websocket) and presents a clean, visual dashboard with an "Aurora" look
(dark glass, glowing active devices).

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
- **Static-first and self-contained:** build to a single HTML file that can be served straight
  from the hub, with a clean migration path to a small always-on server later (for remote
  access) without a rewrite.

## 2. Non-goals (v1)

- No dependency on Home Assistant, vendor clouds, or third-party dashboard subscriptions.
- No server-side logic in the first deployment — the dashboard is pure client-side HTML/CSS/JS
  calling the Maker API directly.
- Remote access is **out of scope for v1** but explicitly designed for later (see §9).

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
- v1 targets Sonos; the design leaves room to extend to other speaker platforms later.

### 4.7 Multi-room audio correctness
- Group-playback commands (play/pause/next/previous/shuffle/repeat/load playlist, etc.) are
  routed to the **group coordinator** when sent from a grouped follower speaker, so transport
  controls work from any room. Per-speaker actions (volume/mute) stay local to that speaker.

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
| Remote access (later) | Small always-on server + VPN/overlay network |

Both the demo and live clients implement one small `HubClient` contract
(`listDevices` / `sendCommand` / `subscribe`), so the rest of the app is agnostic to whether it
is talking to a real hub or sample data.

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
  hub's File Manager and opened at `http://{hub_ip}/local/dashboard.html`.
- **Known limitation:** because v1 has no backend, the runtime config (including the token) is
  fetched by the browser and is therefore readable by anything that can reach the dashboard URL
  on the local network. This is acceptable for a trusted LAN and is the main reason a backend
  proxy is planned before enabling remote access (see §9). Treat the Maker API token as a secret
  and regenerate it in the hub if it is ever exposed.

## 9. Future work

- **Remote access:** move the static file to a small always-on server behind a VPN/overlay
  network. The same `dashboard.html` runs unchanged.
- **Backend proxy:** hide the Maker API token server-side, persist the house layout, and register
  a Maker API event POST URL.
- **In-app setup screen:** manage rooms, scenes, favorites, playlists, and device overrides from
  the UI instead of editing JSON.
- **Additional announcement targets** beyond Sonos.

## 10. Design language ("Aurora")

- Dark, glassy surfaces; per-category accent colors; active devices glow/animate to make state
  legible at a glance from across a room. The look is consistent between device tiles and the
  detail panel.
