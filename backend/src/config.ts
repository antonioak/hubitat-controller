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

export interface GoogleConfig {
  /** OAuth 2.0 client credentials for the household Google account. */
  clientId: string;
  clientSecret: string;
  /** Must exactly match a redirect URI registered on the OAuth client. */
  redirectUri: string;
  /** Calendar agenda. Present/absent — calendar is on whenever Google is configured. */
  calendar?: {
    /** Allow-list of calendar IDs. Empty/omitted = every calendar the account subscribes to. */
    calendarIds?: string[];
    /** How many days ahead to fetch. Default 7. */
    daysAhead?: number;
  };
  /** Google Tasks in the agenda. On unless explicitly disabled. */
  tasks?: {
    enabled?: boolean;
  };
  /** Rotating family-photo slideshow, sourced from a Drive folder. Off unless a folder is set. */
  photos?: {
    /** ID of the Drive folder holding the photos (from the folder's URL). */
    driveFolderId?: string;
  };
}

export interface BackendConfig {
  port: number;
  sonos: {
    /** "auto" = UPnP multicast discovery. Manual entries override/supplement. */
    discovery: "auto" | "manual";
    speakers: SpeakerOverride[];
  };
  /** Optional Google integration (calendar + tasks + Drive photos). Absent = all off. */
  google?: GoogleConfig;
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
    google: parseGoogle(raw.google),
  };
}

function parseGoogle(raw: Partial<GoogleConfig> | undefined): GoogleConfig | undefined {
  if (!raw) return undefined;
  const { clientId, clientSecret, redirectUri } = raw;
  if (!clientId || !clientSecret || !redirectUri) {
    console.warn("[config] google block present but missing clientId/clientSecret/redirectUri — integration disabled.");
    return undefined;
  }
  return {
    clientId,
    clientSecret,
    redirectUri,
    calendar: {
      calendarIds: Array.isArray(raw.calendar?.calendarIds) ? raw.calendar!.calendarIds : undefined,
      daysAhead:
        typeof raw.calendar?.daysAhead === "number" && raw.calendar!.daysAhead > 0 ? raw.calendar!.daysAhead : 7,
    },
    tasks: { enabled: raw.tasks?.enabled !== false },
    photos: raw.photos?.driveFolderId ? { driveFolderId: raw.photos.driveFolderId } : undefined,
  };
}
