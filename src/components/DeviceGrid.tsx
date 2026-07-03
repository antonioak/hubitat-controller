import { useStore } from "../state/store";
import { devicesByRoom, UNASSIGNED_ROOM } from "../model/house";
import { deviceKind } from "../lib/visual";
import { DeviceTile } from "./DeviceTile";
import type { Device } from "../model/types";

// Order tiles so wide audio tiles and lights lead, sensors trail.
const ORDER: Record<string, number> = {
  light: 0,
  fan: 1,
  audio: 2,
  avr: 3,
  plug: 4,
  climate: 5,
  switch: 6,
  contact: 7,
  motion: 8,
  sensor: 9,
};

function sortDevices(devices: Device[]): Device[] {
  return [...devices].sort((a, b) => (ORDER[deviceKind(a)] ?? 9) - (ORDER[deviceKind(b)] ?? 9));
}

export function DeviceGrid() {
  const house = useStore((s) => s.house);
  const devices = useStore((s) => s.devices);
  const currentRoom = useStore((s) => s.currentRoom);

  const byRoom = devicesByRoom(house, Object.values(devices));
  const roomDevices = sortDevices(byRoom.get(currentRoom) ?? []);

  if (!roomDevices.length) {
    return (
      <div className="section-label" style={{ padding: "24px 2px" }}>
        {currentRoom === UNASSIGNED_ROOM
          ? "No new devices right now."
          : "No devices in this room yet. Assign some in Setup."}
      </div>
    );
  }

  return (
    <div className="grid">
      {roomDevices.map((d) => (
        <DeviceTile key={d.id} device={d} />
      ))}
    </div>
  );
}
