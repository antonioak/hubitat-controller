import type { Device, HouseModel } from "./types";

// The default house overlay. In demo mode this organizes the sample devices. In live mode
// the app loads house.json from the hub (or starts from this skeleton and lets you build it
// in Setup), while the actual device list always comes from the Maker API.
export const DEFAULT_HOUSE: HouseModel = {
  homeName: "Home",
  rooms: [
    { id: "living", name: "Living room", icon: "sofa" },
    { id: "primary", name: "Primary bed", icon: "bed" },
    { id: "kitchen", name: "Kitchen", icon: "tools-kitchen-2" },
    { id: "office", name: "Office", icon: "briefcase" },
    { id: "patio", name: "Patio", icon: "plant" },
  ],
  deviceRoom: {
    "ceiling-lights": "living",
    "floor-lamp": "living",
    "ceiling-fan": "living",
    sonos: "living",
    denon: "living",
    thermostat: "living",
    "front-motion": "living",
    "tv-plug": "living",
    "bed-lamp": "primary",
    "bed-fan": "primary",
    "kitchen-lights": "kitchen",
    "coffee-plug": "kitchen",
    "office-lights": "office",
    "patio-lights": "patio",
  },
  scenes: [
    { id: "movie", name: "Movie night", icon: "movie", deviceId: "scene-movie" },
    { id: "away", name: "Away", icon: "shield-half", deviceId: "scene-away" },
    { id: "morning", name: "Good morning", icon: "sun-high", deviceId: "scene-morning" },
    { id: "vacation", name: "Vacation", icon: "plane", deviceId: "scene-vacation" },
  ],
  favorites: [
    { id: "f1", kind: "device", ref: "ceiling-lights", label: "Ceiling lights", icon: "bulb" },
    { id: "f2", kind: "scene", ref: "scene-movie", label: "Movie night", icon: "movie" },
    { id: "f3", kind: "playlist", ref: "sonos", label: "Evening jazz", icon: "music", playlist: "Evening Jazz" },
  ],
};

/** The synthetic room id used for devices that have no room assignment yet. */
export const UNASSIGNED_ROOM = "__unassigned__";

/** Resolve a device's effective display label, honoring overrides. */
export function deviceLabel(house: HouseModel, device: Device): string {
  return house.overrides?.[device.id]?.label ?? device.label;
}

/** Device ids that back scenes — these are surfaced in the scenes bar, not as room tiles. */
export function sceneDeviceIds(house: HouseModel): Set<string> {
  return new Set(house.scenes.map((s) => s.deviceId));
}

/** Group device ids by room id, appending an "unassigned" bucket when needed. */
export function devicesByRoom(house: HouseModel, devices: Device[]): Map<string, Device[]> {
  const sceneIds = sceneDeviceIds(house);
  const byRoom = new Map<string, Device[]>();
  for (const room of house.rooms) byRoom.set(room.id, []);
  for (const device of devices) {
    if (house.overrides?.[device.id]?.hidden) continue;
    if (sceneIds.has(device.id)) continue;
    const roomId = house.deviceRoom[device.id] ?? UNASSIGNED_ROOM;
    if (!byRoom.has(roomId)) byRoom.set(roomId, []);
    byRoom.get(roomId)!.push(device);
  }
  return byRoom;
}
