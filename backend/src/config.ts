import fs from "fs";
import path from "path";

export interface SpeakerOverride {
  ip: string;
  /** Sonos speaker name as reported by the device. */
  name: string;
  /** Optional: exact Hubitat device label if it doesn't follow the "{name} Sonos" pattern. */
  hubitatLabel?: string;
  /** Optional: explicit Hubitat device ID, skips name matching entirely. */
  hubitatDeviceId?: string;
}

export interface BackendConfig {
  port: number;
  sonos: {
    /** "auto" = UPnP multicast discovery. Manual entries override/supplement. */
    discovery: "auto" | "manual";
    speakers: SpeakerOverride[];
  };
}

const CONFIG_PATH = path.join(__dirname, "..", "backend-config.json");

export function loadConfig(): BackendConfig {
  if (!fs.existsSync(CONFIG_PATH)) {
    console.warn(`[config] backend-config.json not found — using defaults. Copy backend-config.example.json to get started.`);
    return { port: 3001, sonos: { discovery: "auto", speakers: [] } };
  }
  const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8")) as Partial<BackendConfig>;
  return {
    port: raw.port ?? 3001,
    sonos: {
      discovery: raw.sonos?.discovery ?? "auto",
      speakers: raw.sonos?.speakers ?? [],
    },
  };
}
