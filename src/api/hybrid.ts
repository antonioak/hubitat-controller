import type { ConnectionStatus, Device, DeviceEvent, HubClient } from "../model/types";
import type { HubitatClient } from "./hubitat";
import type { BackendClient } from "./backend";

function isSonosPlayer(device: Device): boolean {
  const t = device.type?.toLowerCase() ?? "";
  // Only match actual player devices — exclude groups and favorites virtual devices
  return t.includes("sonos") && !t.includes("group") && !t.includes("favorite");
}

// Commands the backend handles directly via Sonos local API.
// Content-loading commands (loadPlaylist, loadFavorite, speak, playText) stay on Hubitat
// because the Sonos driver handles queue/favorites loading and TTS reliably.
const BACKEND_COMMANDS = new Set([
  "play", "pause", "stop", "nextTrack", "previousTrack", "restartTrack", "setTrack",
  "setVolume", "mute", "unmute",
  "shuffleOn", "shuffleOff", "repeatAll", "repeatOne", "repeatNone",
  "joinGroup", "leaveGroup",
]);

// Sonos attributes the backend is authoritative for while it's connected. Hubitat's values for
// these go stale: it doesn't know about ad-hoc groups formed via the local Sonos API, and its
// grouping attrs can stay frozen on a long-dissolved group (e.g. every speaker still reporting
// Living Room as coordinator) — which made groupCommandTarget() route every playlist load to
// Living Room. Used both to drop Hubitat's live events and to preserve values across poll resyncs.
export const BACKEND_OWNED_SONOS_ATTRS = new Set([
  "status", "currentTrackName", "trackDescription", "currentArtistName", "albumArtURI",
  "trackPosition", "trackDuration", "currentShuffleMode", "currentRepeatAllMode", "currentRepeatOneMode",
  "isGrouped", "isGroupCoordinator", "groupId",
]);

export class HybridClient implements HubClient {
  readonly mode = "live" as const;
  private devices: Record<string, Device> = {};
  onBackendStatus: (s: ConnectionStatus) => void = () => {};

  constructor(
    private hubitat: HubitatClient,
    private backend: BackendClient,
  ) {}

  async listDevices(): Promise<Device[]> {
    const list = await this.hubitat.listDevices();
    this.devices = Object.fromEntries(list.map((d) => [d.id, d]));
    return list;
  }

  async sendCommand(deviceId: string, command: string, arg?: string | number): Promise<void> {
    const device = this.devices[deviceId];
    if (device && isSonosPlayer(device) && this.backend.connected && BACKEND_COMMANDS.has(command)) {
      return this.backend.sendCommand(deviceId, command, arg);
    }
    return this.hubitat.sendCommand(deviceId, command, arg);
  }

  subscribe(
    onEvent: (e: DeviceEvent) => void,
    onStatus: (s: ConnectionStatus) => void,
  ): () => void {
    const sonosIds = new Set(Object.values(this.devices).filter(isSonosPlayer).map((d) => d.id));

    // Hubitat is the primary connection — its status drives the UI indicator.
    // Drop Hubitat playback-state and grouping events for Sonos devices when the backend is
    // connected, so they can't overwrite the backend's correct values.
    const filteredEvent = (e: DeviceEvent) => {
      if (sonosIds.has(e.deviceId) && this.backend.connected && BACKEND_OWNED_SONOS_ATTRS.has(e.name)) return;
      onEvent(e);
    };
    const unsubHubitat = this.hubitat.subscribe(filteredEvent, onStatus);

    // Backend events overwrite stale Hubitat Sonos data; its status is tracked separately
    const sonosDevices = Object.values(this.devices).filter(isSonosPlayer).map((d) => ({ id: d.id, label: d.label }));
    const unsubBackend = this.backend.subscribe(sonosDevices, onEvent, this.onBackendStatus);

    return () => {
      unsubHubitat();
      unsubBackend();
    };
  }
}
