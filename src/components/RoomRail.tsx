import { useStore } from "../state/store";
import { devicesByRoom, UNASSIGNED_ROOM } from "../model/house";
import { isActive } from "../lib/visual";
import { Icon } from "../lib/icons";

export function RoomRail() {
  const house = useStore((s) => s.house);
  const devices = useStore((s) => s.devices);
  const currentRoom = useStore((s) => s.currentRoom);
  const view = useStore((s) => s.view);
  const setRoom = useStore((s) => s.setRoom);
  const setView = useStore((s) => s.setView);
  const allowedRooms = useStore((s) => s.allowedRooms);

  const byRoom = devicesByRoom(house, Object.values(devices));
  const unassigned = byRoom.get(UNASSIGNED_ROOM) ?? [];

  const activeCount = (roomId: string) =>
    (byRoom.get(roomId) ?? []).filter((d) => isActive(d)).length;

  const visibleRooms = allowedRooms.length
    ? house.rooms.filter((r) => allowedRooms.includes(r.id))
    : house.rooms;

  const rooms = [
    ...visibleRooms,
    ...(!allowedRooms.length && unassigned.length ? [{ id: UNASSIGNED_ROOM, name: "New devices", icon: "refresh" }] : []),
  ];

  return (
    <nav className="rail" aria-label="Rooms">
      <div className="rail-brand">
        <Icon name="home" size={20} color="var(--accent)" />
        <span>{house.homeName}</span>
      </div>
      <button
        className={`room${view === "home" ? " active" : ""}`}
        onClick={() => setView("home")}
        aria-current={view === "home"}
      >
        <Icon name="layout-grid" size={18} />
        <span>Home</span>
      </button>
      {rooms.map((room) => {
        const count = activeCount(room.id);
        const active = view === "room" && room.id === currentRoom;
        return (
          <button
            key={room.id}
            className={`room${active ? " active" : ""}`}
            onClick={() => setRoom(room.id)}
            aria-current={active}
          >
            <Icon name={room.icon} size={18} />
            <span>{room.name}</span>
            {count > 0 && <span className="badge">{count}</span>}
          </button>
        );
      })}
      <div className="rail-spacer" />
      {!allowedRooms.length && (
        <button className="room" onClick={() => useStore.getState().setDefaultRoom(currentRoom)}>
          <Icon name="settings" size={18} />
          <span>Set as default</span>
        </button>
      )}
    </nav>
  );
}
