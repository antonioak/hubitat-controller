import type { ConnectionStatus, Device, DeviceEvent, HubClient } from "../model/types";
import { DEMO_DEVICES } from "../data/demoDevices";
import { DEMO_CONTENT } from "../data/demoContent";
import type { HubVariable } from "./hubitat";
import { isVacationSwitch, VACATION_RETURN_VAR, VACATION_START_VAR } from "../lib/vacation";

// In-memory client that mimics the hub so the whole UI works with no Maker API. Commands
// mutate local state and emit events, just like the real event socket would.
export class DemoClient implements HubClient {
  readonly mode = "demo" as const;
  private devices = new Map<string, Device>(DEMO_DEVICES.map((d) => [d.id, structuredClone(d)]));
  private listeners = new Set<(e: DeviceEvent) => void>();
  // Mimics the hub's Vacation Start/Return DateTime variables (unset → a past date, as on the hub).
  private hubVars: Record<string, string> = {
    [VACATION_START_VAR]: "2026-01-01T00:00:00.000-0800",
    [VACATION_RETURN_VAR]: "2026-01-01T00:00:00.000-0800",
  };

  async listDevices(): Promise<Device[]> {
    return [...this.devices.values()].map((d) => structuredClone(d));
  }

  private emit(deviceId: string, name: string, value: Device["attributes"][string]) {
    const d = this.devices.get(deviceId);
    if (d) d.attributes[name] = value;
    for (const fn of this.listeners) fn({ deviceId, name, value });
  }

  async sendCommand(deviceId: string, command: string, arg?: string | number): Promise<void> {
    const d = this.devices.get(deviceId);
    if (!d) return;
    switch (command) {
      case "on":
        this.emit(deviceId, "switch", "on");
        break;
      case "off":
        this.emit(deviceId, "switch", "off");
        if (d.capabilities.includes("FanControl")) this.emit(deviceId, "speed", "off");
        break;
      case "setLevel":
        this.emit(deviceId, "level", Number(arg));
        this.emit(deviceId, "switch", Number(arg) > 0 ? "on" : "off");
        break;
      case "setSpeed":
        this.emit(deviceId, "speed", String(arg));
        this.emit(deviceId, "switch", String(arg) === "off" ? "off" : "on");
        break;
      case "play":
        this.emit(deviceId, "status", "playing");
        break;
      case "pause":
        this.emit(deviceId, "status", "paused");
        break;
      case "setVolume":
        this.emit(deviceId, "volume", Number(arg));
        break;
      case "loadPlaylist":
      case "loadFavorite": {
        const item = DEMO_CONTENT.find((c) => c.play === command && String(c.number) === String(arg));
        const label = item?.label ?? "";
        const attr = command === "loadFavorite" ? "currentFavorite" : "currentPlaylist";
        const kind = command === "loadFavorite" ? "Favorite" : "Playlist";
        this.emit(deviceId, attr, `${kind} #${arg} ${label}`.trim());
        this.emit(deviceId, "status", "playing");
        if (label) this.emit(deviceId, "trackDescription", `${label} — sample track`);
        break;
      }
      case "speak":
      case "playText":
        // No state change; a real Sonos would announce here.
        break;
      default:
        break;
    }
    // Momentary scene switches flip back off shortly after activating (Vacation Mode latches).
    if (d.type === "Virtual Switch" && command === "on" && !isVacationSwitch(d)) {
      setTimeout(() => this.emit(deviceId, "switch", "off"), 1200);
    }
  }

  async getHubVariable(name: string): Promise<HubVariable> {
    if (!(name in this.hubVars)) throw new Error(`Hub variable "${name}" unavailable`);
    return { name, value: this.hubVars[name], type: "datetime" };
  }

  async setHubVariable(name: string, value: string): Promise<HubVariable> {
    this.hubVars[name] = value;
    return { name, value, type: "datetime" };
  }

  subscribe(onEvent: (e: DeviceEvent) => void, onStatus: (s: ConnectionStatus) => void): () => void {
    this.listeners.add(onEvent);
    onStatus("demo");
    return () => {
      this.listeners.delete(onEvent);
    };
  }
}
