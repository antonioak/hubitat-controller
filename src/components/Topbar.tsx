import { useEffect, useState } from "react";
import { useStore } from "../state/store";
import { devicesByRoom, UNASSIGNED_ROOM } from "../model/house";
import { isActive } from "../lib/visual";

const STATUS_LABEL: Record<string, string> = {
  demo: "Demo mode",
  live: "Connected",
  connecting: "Connecting…",
  offline: "Reconnecting…",
};

function useClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 15000);
    return () => clearInterval(id);
  }, []);
  return now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function Topbar() {
  const house = useStore((s) => s.house);
  const devices = useStore((s) => s.devices);
  const currentRoom = useStore((s) => s.currentRoom);
  const status = useStore((s) => s.status);
  const backendStatus = useStore((s) => s.backendStatus);
  const time = useClock();

  const roomName =
    currentRoom === UNASSIGNED_ROOM
      ? "New devices"
      : (house.rooms.find((r) => r.id === currentRoom)?.name ?? "Home");

  const inRoom = devicesByRoom(house, Object.values(devices)).get(currentRoom) ?? [];
  const activeCount = inRoom.filter((d) => isActive(d)).length;

  return (
    <header className="topbar">
      <div>
        <h1>{roomName}</h1>
        <div className="sub">
          {inRoom.length} {inRoom.length === 1 ? "device" : "devices"} · {activeCount} active
        </div>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        <span style={{ fontSize: 19, fontWeight: 500 }}>{time}</span>
        <span className="status">
          <span className={`dot ${status}`} />
          {STATUS_LABEL[status] ?? status}
        </span>
        {backendStatus !== undefined && (
          <span className="status" title="Mini-PC backend">
            <span className={`dot ${backendStatus}`} />
            {backendStatus === "live" ? "Backend" : backendStatus === "connecting" ? "Backend…" : "Backend offline"}
          </span>
        )}
      </div>
    </header>
  );
}
