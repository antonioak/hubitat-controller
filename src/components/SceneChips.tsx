import { useState } from "react";
import { useStore } from "../state/store";
import { Icon } from "../lib/icons";

export function SceneChips() {
  const scenes = useStore((s) => s.house.scenes);
  const sendCommand = useStore((s) => s.sendCommand);
  const [flashing, setFlashing] = useState<string | null>(null);

  const activate = (deviceId: string, command = "on") => {
    sendCommand(deviceId, command);
    setFlashing(deviceId);
    setTimeout(() => setFlashing((f) => (f === deviceId ? null : f)), 600);
  };

  if (!scenes.length) return null;

  return (
    <div className="scenes" role="group" aria-label="Scenes">
      {scenes.map((scene) => (
        <button
          key={scene.id}
          className={`chip${flashing === scene.deviceId ? " flash" : ""}`}
          onClick={() => activate(scene.deviceId, scene.command)}
        >
          <Icon name={scene.icon} size={16} color="var(--accent)" />
          <span>{scene.name}</span>
        </button>
      ))}
    </div>
  );
}
