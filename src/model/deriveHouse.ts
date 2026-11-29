import type { Device, HouseModel, Room, Scene, Favorite } from "./types";
import { isVacationSwitch } from "../lib/vacation";

// Utility/non-controllable devices we don't want as dashboard tiles. The Sonos Advanced
// Favorites devices are trigger-only (surfaced in the Favorites row, not as a tile).
const HIDDEN_TYPES = new Set([
  "OpenWeatherMap",
  "Email Notification driver",
  "Sonos Advanced Favorites",
]);

// Preferred ordering for common rooms; anything else sorts alphabetically after these.
const ROOM_ORDER = [
  "living room",
  "kitchen",
  "dining room",
  "media room",
  "primary bedroom",
  "primary bath",
  "office",
  "gym",
  "stairways",
  "half bath",
];

function roomIcon(name: string): string {
  const n = name.toLowerCase();
  if (/kitchen/.test(n)) return "tools-kitchen-2";
  if (/dining/.test(n)) return "armchair";
  if (/living/.test(n)) return "sofa";
  if (/media|theater|theatre/.test(n)) return "device-tv";
  if (/bed/.test(n)) return "bed";
  if (/bath|shower|toilet/.test(n)) return "bath";
  if (/office|study/.test(n)) return "briefcase";
  if (/gym|fitness/.test(n)) return "barbell";
  if (/stair/.test(n)) return "stairs";
  if (/garage/.test(n)) return "car";
  if (/yard|deck|patio|garden|front|outdoor|exterior/.test(n)) return "sun";
  if (/foyer|entry|hall/.test(n)) return "door";
  return "layout-grid";
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
}

function orderKey(name: string): [number, string] {
  const idx = ROOM_ORDER.indexOf(name.toLowerCase());
  return [idx === -1 ? ROOM_ORDER.length : idx, name.toLowerCase()];
}

/**
 * Build the runtime house model. When devices carry Hubitat room info (live mode), rooms and
 * assignments come straight from the hub so new devices land in the right room automatically.
 * Otherwise (demo mode) the static base overlay is returned unchanged. Scenes/favorites from
 * the base are kept only when their referenced devices actually exist.
 */
export function deriveHouse(devices: Device[], base: HouseModel): HouseModel {
  const ids = new Set(devices.map((d) => d.id));
  const keepScene = (s: Scene) => ids.has(s.deviceId);
  const keepFav = (f: Favorite) => ids.has(f.ref);

  // The Vacation Mode switch has its own Home-screen card; keep it out of rooms/"New devices".
  const overrides: HouseModel["overrides"] = { ...base.overrides };
  for (const d of devices) {
    if (isVacationSwitch(d)) overrides[d.id] = { ...overrides[d.id], hidden: true };
  }

  const hasRoomInfo = devices.some((d) => d.room);
  if (!hasRoomInfo) {
    return {
      ...base,
      scenes: base.scenes.filter(keepScene),
      favorites: base.favorites.filter(keepFav),
      overrides,
    };
  }

  const roomNames = new Map<string, string>(); // roomId -> name
  const deviceRoom: Record<string, string> = {};

  for (const d of devices) {
    if (isVacationSwitch(d)) continue;
    if (HIDDEN_TYPES.has(d.type ?? "")) {
      overrides[d.id] = { ...overrides[d.id], hidden: true };
      continue;
    }
    if (!d.room) continue; // unassigned -> handled by the "New devices" bucket
    const roomId = d.roomId ?? slug(d.room);
    roomNames.set(roomId, d.room);
    deviceRoom[d.id] = roomId;
  }

  const rooms: Room[] = [...roomNames.entries()]
    .map(([id, name]) => ({ id, name, icon: roomIcon(name) }))
    .sort((a, b) => {
      const [ai, an] = orderKey(a.name);
      const [bi, bn] = orderKey(b.name);
      return ai - bi || an.localeCompare(bn);
    });

  return {
    homeName: base.homeName,
    rooms,
    deviceRoom,
    scenes: base.scenes.filter(keepScene),
    favorites: base.favorites.filter(keepFav),
    overrides,
  };
}
