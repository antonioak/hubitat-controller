# Smart Home Controller — Claude Instructions

## After every code change

**Always build after making changes — never leave the tree unbuilt.** Which build depends on what you touched:

- **Frontend only** (`src/`, styles, dashboard UI): `npm run build:hub` — produces `dist/dashboard.html`, the single-file build deployed to the Hubitat hub.
- **Backend only** (`backend/src/`): `npm run build:backend` — compiles `backend/dist/` **and** regenerates the mini-PC deploy bundle at `deploy/backend/` (see "Deployment"). Bundle regeneration is wired into the backend `build` script, so it always happens.
- **Both** frontend and backend: `npm run build:deploy` — runs `build:minipc` (dashboard → `backend/public/`) then the backend build (which bundles). Use this whenever a change spans both, so the deploy bundle carries the fresh dashboard **and** server.

Only `tsc --noEmit` / `npm run typecheck` for a quick check does **not** count as building — it emits nothing. If backend code changed, run a real build so `backend/dist/` and the bundle reflect it.

## Dev server

The dev server is configured in `.claude/launch.json` (name: "dev", port 5173). Use the preview tools to verify changes in the browser before reporting done.

## Deployment

- **Hubitat hub (dashboard):** copy `dist/dashboard.html` to the Hubitat File Manager at `http://<hub-ip>/`.
- **Mini-PC (backend + dashboard):** this repo is the build machine. `npm run build:backend` (or `build:deploy`) stages a turnkey bundle at `deploy/backend/` via `scripts/bundle-backend.mjs` — `dist/` + `public/` + `node_modules/` + `package.json` + `backend-config.json`. Copy that folder to the mini-PC and run `npm start` (no build/install on the target, as long as it is the same OS + CPU arch). `npm run bundle:zip` also emits `deploy/shc-backend-bundle.zip` for single-file transfer. `deploy/` is git-ignored (platform-specific `node_modules`; configs carry the Maker API token + speaker IPs).
- **Deploying to the mini-PC is scripted:** `npm run deploy:minipc` builds, copies only changed files over the mini-PC's file share (never its configs, Google token or photos), backs up what it replaces, restarts the backend via `restart.flag`, and verifies `/health`. Use the `deploy-minipc` skill (`.claude/skills/deploy-minipc/`). Don't copy files to the mini-PC by hand. The target host lives in git-ignored `scripts/minipc/deploy-target.json`.

See `docs/DEPLOY.md` for full instructions.

## Key files

- `src/components/DeviceDetail.tsx` — device detail panel (audio, light, fan, climate, AVR controls)
- `src/lib/sonos.ts` — Sonos group routing, album art parsing, shuffle/repeat helpers
- `src/state/store.ts` — Zustand store, command dispatch, optimistic updates, event suppression
- `src/model/deriveHouse.ts` — builds room/device model from hub device list
- `src/api/config.ts` — loads `shc-config.json` (token, content chips, announcement settings)
- `public/shc-config.json` — runtime config, git-ignored (contains hub token)
- `src/api/hybrid.ts` — `HybridClient` wrapping `HubitatClient` + optional `BackendClient`; routes Sonos commands to the backend, filters Hubitat playback events for Sonos when the backend is live
- `src/api/backend.ts` — `BackendClient`: REST commands + WebSocket events + content enumeration against the mini-PC backend
- `backend/src/sonos/manager.ts` — backend Sonos state: UPnP event subscriptions, group topology, status/track propagation to followers
- `backend/src/sonos/browse.ts` — ContentDirectory Browse for combined playlists (`SQ:`) + favorites (`FV:2`)

## Security

Never hardcode or commit the Hubitat Maker API token. It is loaded at runtime from git-ignored `public/shc-config.json`. If you see a token in source or settings files, flag it immediately — the token must be regenerated if leaked.

## Architecture constraints

- **Static-first dashboard; the backend is optional and additive.** The dashboard is still a single `dashboard.html` deployed to Hubitat's file server, and must work fully with Hubitat alone when no backend is configured. The Phase 2 mini-PC backend (`backend/`) is an *enhancement layer* for Sonos only — if `backendUrl` is absent or unreachable, `store.ts` falls back to `HubitatClient` and everything still works. Never make the dashboard depend on the backend for non-Sonos devices.
- **Hubitat stays canonical; the backend owns Sonos playback state.** Hubitat device IDs are canonical and drive room/device structure. When the backend is live, it is authoritative for Sonos `status`/`trackDescription`/`currentArtistName`/`albumArtURI` — `hybrid.ts` drops Hubitat's events for those attrs and `store.ts` preserves them across poll resyncs. Hubitat doesn't know about ad-hoc groups formed via the local Sonos API and would otherwise report followers as stopped.
- **WebSocket is primary, polling is fallback.** Real-time updates come from `ws://<hub-ip>/eventsocket`. The periodic poll resync exists only as a fallback — do not replace the WebSocket path with polling.
- **Optimistic updates + event suppression must be preserved.** `store.ts` applies optimistic attribute changes immediately on command dispatch, then suppresses inbound event echoes until the device confirms the exact value sent (or 5000ms elapses). This is the `pending`/`shouldIgnoreEvent` system. Do not replace it with a fixed time window — that was v1 and caused slow devices (Tapo switches) to clobber the chosen value with stale echoes.
- **`house.json` is not loaded.** Room/device structure comes entirely from the Maker API (`/devices/all` exposes `room` + `roomId`). `house.json` is reserved for a future organization overlay and is not wired up.

## Sonos gotchas

- **Group commands must route to the coordinator.** Always send play/pause/next/previous/shuffle/repeat/loadPlaylist/loadFavorite to the group coordinator, not the viewed device. Use `groupCommandTarget()` in `src/lib/sonos.ts` — it handles this. Sending to a follower silently drops the command on the Sonos side.
- **`groupCoordinatorName` is unreliable.** Each speaker reports its own name in that field. Identify the coordinator by finding the device with the same `groupId` and `isGroupCoordinator === "on"`.
- **Use `loadPlaylist`, not `loadFavorite`.** This user's content is Amazon Music playlists. `loadFavorite` drops third-party service items. Playlist IDs are in `shc-config.json` as `content[]`.
- **No SSML.** Hubitat does not pass SSML through to Amazon Polly — it speaks the literal `<speak>` tags and plays an error chime. Always send plain text to TTS.
- **Comma is a Maker API arg separator.** A comma in a command argument splits it into two args. Use periods instead of commas in announcement prefixes (e.g. `"Hello."` not `"Hello,"`).
- **`loadPlaylist` autoplays and has an internal retry.** Do not fire rapid sequential `loadPlaylist` calls — they collide. The driver re-checks playback at 2/5/10/30s after load.
- **Dynamic ad-hoc grouping works only via the backend.** The Maker API driver (`joinPlayersToCoordinator`/`removePlayersFromCoordinator`) only operates on statically configured members. Dynamic grouping is done through the backend's `joinGroup`/`leaveGroup` commands (`@svrooij/sonos` `JoinGroup` / `BecomeCoordinatorOfStandaloneGroup`). These are in `BACKEND_COMMANDS` in `hybrid.ts` and require the backend to be live.

## Backend (Phase 2) Sonos gotchas

These are non-obvious and cost real debugging — do not "simplify" them away.

- **ZoneGroupTopology UPnP events do NOT reliably reach the backend.** You cannot depend on `ZoneGroupTopologyService.Events` to detect join/leave. The backend polls topology instead: once after all speakers register (`pollGroupTopology`), and again after any `joinGroup`/`leaveGroup` command via `scheduleTopologyRefresh()` (polls at 1.5s and 4s to let Sonos settle). Startup group state also comes from this poll, not events.
- **`GetZoneGroupState` returns HTML-entity-encoded XML.** The `ZoneGroupState` payload has `&lt;`/`&quot;` etc., not raw `<`/`"`. `updateGroupState` must decode entities before running the group/member regexes, or it silently parses zero groups.
- **Followers report their own playback as STOPPED.** A grouped follower's local queue is empty, so its own `AVTransportService` events say STOPPED. Ignore a follower's self-reported status/metadata — the coordinator is the sole source of truth. `coordinatorIfFollower()` guards this; the coordinator's status/track is propagated to followers on topology changes and via `reconcileGroupStatus`.
- **A joiner needs the coordinator's live track pushed to it.** The coordinator emits no new AVTransport event when someone joins (its own track didn't change), so a new member only has stale/cached data. On a detected new member, `refreshCoordinatorTrack` polls the coordinator's `GetPositionInfo` and pushes the current track to all followers. A departing member is re-polled with `pollInitialState` to get its real (stopped) state.
- **Map `TRANSITIONING` to "playing".** During track changes (e.g. Next) the coordinator briefly reports `TRANSITIONING`. Treat it as playing (`mapTransportState`) or followers flash "stopped" for ~1s.
- **Combined content: `SQ:` playlists + `FV:2` favorites.** `browse.ts` merges Sonos playlists (played via `loadPlaylist`) with user-added favorites (played via `loadFavorite`). FV:2 IDs 0–2 are Sonos-curated (Trending Now, Discover Sonos Radio, Sonos Presents) — filter to numeric ID ≥ 3 for user-added items. Each entry carries a `play` field telling the frontend which command to use.
