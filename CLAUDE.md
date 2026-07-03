# Smart Home Controller — Claude Instructions

## After every code change

Always run `npm run build:hub` after making any code changes. This produces `dist/dashboard.html`, the single-file build that gets deployed to the Hubitat hub.

## Dev server

The dev server is configured in `.claude/launch.json` (name: "dev", port 5173). Use the preview tools to verify changes in the browser before reporting done.

## Deployment

Copy `dist/dashboard.html` to the Hubitat File Manager at `http://192.168.1.52/`. See `docs/DEPLOY.md` for full instructions.

## Key files

- `src/components/DeviceDetail.tsx` — device detail panel (audio, light, fan, climate, AVR controls)
- `src/lib/sonos.ts` — Sonos group routing, album art parsing, shuffle/repeat helpers
- `src/state/store.ts` — Zustand store, command dispatch, optimistic updates, event suppression
- `src/model/deriveHouse.ts` — builds room/device model from hub device list
- `src/api/config.ts` — loads `shc-config.json` (token, content chips, announcement settings)
- `public/shc-config.json` — runtime config, git-ignored (contains hub token)

## Security

Never hardcode or commit the Hubitat Maker API token. It is loaded at runtime from git-ignored `public/shc-config.json`. If you see a token in source or settings files, flag it immediately — the token must be regenerated if leaked.

## Architecture constraints

- **Static-first, no backend.** The app is a single `dashboard.html` deployed to Hubitat's file server. No server-side code, no POST endpoints. All hub communication goes through the Maker API and WebSocket from the browser.
- **WebSocket is primary, polling is fallback.** Real-time updates come from `ws://{hub}/eventsocket`. The periodic poll resync exists only as a fallback — do not replace the WebSocket path with polling.
- **Optimistic updates + event suppression must be preserved.** `store.ts` applies optimistic attribute changes immediately on command dispatch, then suppresses inbound event echoes until the device confirms the exact value sent (or 5000ms elapses). This is the `pending`/`shouldIgnoreEvent` system. Do not replace it with a fixed time window — that was v1 and caused slow devices (Tapo switches) to clobber the chosen value with stale echoes.
- **`house.json` is not loaded.** Room/device structure comes entirely from the Maker API (`/devices/all` exposes `room` + `roomId`). `house.json` is reserved for a future organization overlay and is not wired up.

## Sonos gotchas

- **Group commands must route to the coordinator.** Always send play/pause/next/previous/shuffle/repeat/loadPlaylist/loadFavorite to the group coordinator, not the viewed device. Use `groupCommandTarget()` in `src/lib/sonos.ts` — it handles this. Sending to a follower silently drops the command on the Sonos side.
- **`groupCoordinatorName` is unreliable.** Each speaker reports its own name in that field. Identify the coordinator by finding the device with the same `groupId` and `isGroupCoordinator === "on"`.
- **Use `loadPlaylist`, not `loadFavorite`.** This user's content is Amazon Music playlists. `loadFavorite` drops third-party service items. Playlist IDs are in `shc-config.json` as `content[]`.
- **No SSML.** Hubitat does not pass SSML through to Amazon Polly — it speaks the literal `<speak>` tags and plays an error chime. Always send plain text to TTS.
- **Comma is a Maker API arg separator.** A comma in a command argument splits it into two args. Use periods instead of commas in announcement prefixes (e.g. `"Hello."` not `"Hello,"`).
- **`loadPlaylist` autoplays and has an internal retry.** Do not fire rapid sequential `loadPlaylist` calls — they collide. The driver re-checks playback at 2/5/10/30s after load.
- **Dynamic ad-hoc speaker grouping is not supported** by the current Sonos Advanced Controller driver via Maker API. Group devices (`joinPlayersToCoordinator`, `removePlayersFromCoordinator`) only operate on their statically configured member list. Defer dynamic grouping to Phase 2 (mini-PC backend with direct Sonos local API).
