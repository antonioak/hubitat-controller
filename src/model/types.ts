// Core domain types shared across demo and live (Hubitat) modes.

export type AttrValue = string | number | boolean | null;

/** A device as the app understands it, normalized from the Maker API or demo data. */
export interface Device {
  id: string;
  label: string;
  /** Hubitat "type" string, e.g. "Generic Component Dimmer". Used only as a hint. */
  type?: string;
  capabilities: string[];
  commands: string[];
  attributes: Record<string, AttrValue>;
  /** Hubitat room name + id, when the Maker API exposes them (drives live room nav). */
  room?: string | null;
  roomId?: string | null;
}

/** A single event pushed from the hub event socket (already normalized). */
export interface DeviceEvent {
  deviceId: string;
  name: string;
  value: AttrValue;
}

/** Organization overlay — never the source of truth for which devices exist. */
export interface HouseModel {
  /** Display name shown in the header. */
  homeName: string;
  rooms: Room[];
  /** deviceId -> roomId. Devices with no entry surface in the "New / Unassigned" group. */
  deviceRoom: Record<string, string>;
  scenes: Scene[];
  favorites: Favorite[];
  /** Optional per-device display overrides. */
  overrides?: Record<string, { label?: string; icon?: string; hidden?: boolean }>;
}

export interface Room {
  id: string;
  name: string;
  /** Tabler icon name (without the "Icon" prefix), e.g. "sofa". */
  icon: string;
}

export interface Scene {
  id: string;
  name: string;
  icon: string;
  /** The Maker API device id this scene activates (virtual switch / scene activator). */
  deviceId: string;
  /** Command to send to activate, defaults to "on". */
  command?: string;
}

/**
 * A curated "quick play" entry for an audio device, supplied via runtime config. Each item
 * declares which Maker API command starts it, so playlists (`loadPlaylist`) and Sonos
 * favorites (`loadFavorite`) can live side by side in one row.
 */
export interface ContentItem {
  /** Command that starts this content, e.g. "loadPlaylist" or "loadFavorite". */
  play: string;
  /** The id/number the command takes (the "#N" playlist or favorite index). */
  number: string | number;
  label: string;
  /** Tabler icon name; defaults to "music". */
  icon?: string;
}

export type FavoriteKind = "device" | "scene" | "playlist";

export interface Favorite {
  id: string;
  kind: FavoriteKind;
  /** For device/scene: the device id. For playlist: the Sonos device id. */
  ref: string;
  label: string;
  icon: string;
  /** For playlist favorites: the Sonos favorite/playlist name to play. */
  playlist?: string;
}

/**
 * Location + unit settings for the Home screen's weather + air-quality forecast. Supplied via
 * runtime config (shc-config.json). No API key is needed — data comes from the keyless,
 * CORS-enabled Open-Meteo API, fetched directly from the browser.
 */
export interface WeatherConfig {
  latitude: number;
  longitude: number;
  /** Display label, e.g. "Home" or a city name. Falls back to a lat/lon string when omitted. */
  locationName?: string;
  /** Temperature/wind units. "imperial" = °F/mph, "metric" = °C/km·h. Defaults to imperial. */
  units?: "imperial" | "metric";
  /** Air-quality index scale. Defaults to "us" for imperial, "european" for metric. */
  aqiStandard?: "us" | "european";
}

/**
 * A deep-link entry for kicking out to a native or web app from the device detail panel.
 * `match` is compared case-insensitively against the device's type string.
 */
export interface AppLink {
  /** Case-insensitive substring matched against device.type, e.g. "Sonos", "Ecobee". */
  match: string;
  /** Button label shown in the panel header, e.g. "Open in Sonos". */
  label: string;
  /** URL or deep-link scheme to open, e.g. "sonos://" or "http://<device-ip>". */
  url: string;
}

export type ConnectionStatus = "demo" | "connecting" | "live" | "offline";

/** The minimal contract both the demo and Hubitat clients implement. */
export interface HubClient {
  readonly mode: "demo" | "live";
  listDevices(): Promise<Device[]>;
  sendCommand(deviceId: string, command: string, arg?: string | number): Promise<void>;
  /** Subscribe to live device events. Returns an unsubscribe function. */
  subscribe(onEvent: (e: DeviceEvent) => void, onStatus: (s: ConnectionStatus) => void): () => void;
}
