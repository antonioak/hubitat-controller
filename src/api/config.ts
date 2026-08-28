// Runtime configuration. The Maker API token is NOT baked into the bundle — it is read at
// startup from shc-config.json sitting next to the app (e.g. on the hub at /local/). If the
// file is missing or incomplete, the app falls back to demo mode.

import type { AppLink, ContentItem, WeatherConfig } from "../model/types";

export interface AppConfig {
  appId: string;
  token: string;
  /** Base URL of the hub. Defaults to the page origin (same-origin when served from hub). */
  hubUrl: string;
  pollIntervalMs: number;
  /** Seconds for light dimming transitions. 0 = instant (avoids the slow default fade). */
  lightTransitionSeconds: number;
  /** Curated "quick play" chips (playlists/favorites) shown in the audio detail panel. */
  content: ContentItem[];
  /** Deep-link entries shown as "Open in …" buttons in the device detail panel header. */
  appLinks: AppLink[];
  /**
   * Optional prefix prepended to every announcement (e.g. "Hello"). Omit or set to "" to
   * disable. A comma+space is inserted between the prefix and the message automatically.
   */
  announcementPrefix: string;
  /** Number of times to repeat each announcement. Defaults to 1. */
  announcementRepeat: number;
  /** Seconds to wait between announcement repeats. Defaults to 4. */
  announcementRepeatDelay: number;
  /** Optional URL of the mini-PC backend (e.g. "http://<backend-ip>:3001"). When set, the
   *  dashboard connects to the backend for Sonos commands and real-time state. */
  backendUrl?: string;
  /** Optional Home-screen weather + air-quality location. Absent = the Home screen shows a
   *  "configure your location" prompt instead of a forecast. */
  weather?: WeatherConfig;
}

function parseWeather(raw: unknown): WeatherConfig | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const w = raw as Record<string, unknown>;
  const lat = Number(w.latitude);
  const lon = Number(w.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return undefined;
  const units = w.units === "metric" ? "metric" : "imperial";
  const aqiStandard = w.aqiStandard === "us" || w.aqiStandard === "european" ? w.aqiStandard : undefined;
  return {
    latitude: lat,
    longitude: lon,
    locationName: typeof w.locationName === "string" ? w.locationName : undefined,
    units,
    aqiStandard,
  };
}

function parseAppLinks(raw: unknown): AppLink[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (a): a is AppLink =>
      !!a && typeof a.match === "string" && typeof a.label === "string" && typeof a.url === "string",
  );
}

function parseContent(raw: unknown): ContentItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (c): c is ContentItem =>
      !!c && typeof c.play === "string" && c.number != null && typeof c.label === "string",
  );
}

export interface LoadedConfig {
  mode: "demo" | "live";
  config?: AppConfig;
}

export async function loadConfig(): Promise<LoadedConfig> {
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}shc-config.json`, { cache: "no-store" });
    if (!res.ok) return { mode: "demo" };
    const raw = (await res.json()) as Partial<AppConfig>;
    if (!raw.appId || !raw.token || raw.appId.startsWith("REPLACE_")) {
      return { mode: "demo" };
    }
    const config: AppConfig = {
      appId: raw.appId,
      token: raw.token,
      hubUrl: raw.hubUrl?.trim() || window.location.origin,
      pollIntervalMs: raw.pollIntervalMs ?? 30000,
      lightTransitionSeconds: raw.lightTransitionSeconds ?? 0,
      content: parseContent(raw.content),
      appLinks: parseAppLinks(raw.appLinks),
      announcementPrefix: raw.announcementPrefix ?? "",
      announcementRepeat: raw.announcementRepeat ?? 1,
      announcementRepeatDelay: raw.announcementRepeatDelay ?? 4,
      backendUrl: typeof raw.backendUrl === "string" ? raw.backendUrl.replace(/\/$/, "") : undefined,
      weather: parseWeather(raw.weather),
    };
    return { mode: "live", config };
  } catch {
    return { mode: "demo" };
  }
}
