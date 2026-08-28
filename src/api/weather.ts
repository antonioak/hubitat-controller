// Weather + air-quality forecast for the Home screen. Data comes from the Open-Meteo API —
// free, no API key, CORS-enabled — fetched directly from the browser. This keeps the feature
// fully static-first: no backend and no secrets are involved. If the location isn't configured
// or the network call fails, callers render a graceful placeholder.

import type { WeatherConfig } from "../model/types";

const FORECAST_URL = "https://api.open-meteo.com/v1/forecast";
const AIR_QUALITY_URL = "https://air-quality-api.open-meteo.com/v1/air-quality";

export interface WeatherCurrent {
  temperature: number;
  apparentTemperature: number;
  humidity: number;
  windSpeed: number;
  weatherCode: number;
  isDay: boolean;
}

export interface WeatherHour {
  /** ISO local time, e.g. "2026-08-22T15:00". */
  time: string;
  temperature: number;
  weatherCode: number;
  precipProbability: number;
}

export interface WeatherDay {
  /** ISO date, e.g. "2026-08-22". */
  date: string;
  weatherCode: number;
  tempMax: number;
  tempMin: number;
  precipProbability: number;
}

export interface WeatherForecast {
  current: WeatherCurrent;
  /** Next ~24 hours starting at the current hour. */
  hourly: WeatherHour[];
  /** Up to 7 days including today. */
  daily: WeatherDay[];
  units: { temperature: string; wind: string };
}

export interface AirQualityForecast {
  aqi: number;
  standard: "us" | "european";
  pm25: number;
  pm10: number;
  ozone: number;
  no2: number;
  /** Per-day max AQI for the next few days (derived from hourly values). */
  daily: { date: string; aqiMax: number }[];
}

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : NaN);

function resolveUnits(cfg: WeatherConfig) {
  const metric = cfg.units === "metric";
  return {
    temperatureUnit: metric ? "celsius" : "fahrenheit",
    windUnit: metric ? "kmh" : "mph",
    standard: cfg.aqiStandard ?? (metric ? "european" : "us"),
  } as const;
}

export async function fetchWeather(cfg: WeatherConfig): Promise<WeatherForecast> {
  const { temperatureUnit, windUnit } = resolveUnits(cfg);
  const params = new URLSearchParams({
    latitude: String(cfg.latitude),
    longitude: String(cfg.longitude),
    current: "temperature_2m,relative_humidity_2m,apparent_temperature,is_day,weather_code,wind_speed_10m",
    hourly: "temperature_2m,weather_code,precipitation_probability",
    daily: "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max",
    temperature_unit: temperatureUnit,
    wind_speed_unit: windUnit,
    timezone: "auto",
    forecast_days: "7",
  });

  const res = await fetch(`${FORECAST_URL}?${params}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`Weather request failed (${res.status})`);
  const data = await res.json();

  const c = data.current ?? {};
  const current: WeatherCurrent = {
    temperature: num(c.temperature_2m),
    apparentTemperature: num(c.apparent_temperature),
    humidity: num(c.relative_humidity_2m),
    windSpeed: num(c.wind_speed_10m),
    weatherCode: num(c.weather_code),
    isDay: c.is_day === 1 || c.is_day === true,
  };

  // Hourly arrays start at local midnight; slice to the block starting at the current hour.
  const times: string[] = data.hourly?.time ?? [];
  const nowHour = (data.current?.time ?? "").slice(0, 13); // "YYYY-MM-DDTHH"
  let start = times.findIndex((t) => t.slice(0, 13) >= nowHour);
  if (start < 0) start = 0;
  const hourly: WeatherHour[] = times.slice(start, start + 24).map((time, i) => {
    const idx = start + i;
    return {
      time,
      temperature: num(data.hourly?.temperature_2m?.[idx]),
      weatherCode: num(data.hourly?.weather_code?.[idx]),
      precipProbability: num(data.hourly?.precipitation_probability?.[idx]),
    };
  });

  const dTimes: string[] = data.daily?.time ?? [];
  const daily: WeatherDay[] = dTimes.map((date, i) => ({
    date,
    weatherCode: num(data.daily?.weather_code?.[i]),
    tempMax: num(data.daily?.temperature_2m_max?.[i]),
    tempMin: num(data.daily?.temperature_2m_min?.[i]),
    precipProbability: num(data.daily?.precipitation_probability_max?.[i]),
  }));

  return {
    current,
    hourly,
    daily,
    // Use our own clean labels — Open-Meteo returns "mp/h" for miles per hour.
    units: {
      temperature: temperatureUnit === "celsius" ? "°C" : "°F",
      wind: windUnit === "kmh" ? "km/h" : "mph",
    },
  };
}

export async function fetchAirQuality(cfg: WeatherConfig): Promise<AirQualityForecast> {
  const { standard } = resolveUnits(cfg);
  const aqiField = standard === "european" ? "european_aqi" : "us_aqi";
  const params = new URLSearchParams({
    latitude: String(cfg.latitude),
    longitude: String(cfg.longitude),
    current: `${aqiField},pm2_5,pm10,ozone,nitrogen_dioxide`,
    hourly: aqiField,
    timezone: "auto",
    forecast_days: "4",
  });

  const res = await fetch(`${AIR_QUALITY_URL}?${params}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`Air-quality request failed (${res.status})`);
  const data = await res.json();

  const c = data.current ?? {};

  // The air-quality API has no daily rollup — derive each day's peak from the hourly series.
  const times: string[] = data.hourly?.time ?? [];
  const values: number[] = data.hourly?.[aqiField] ?? [];
  const byDay = new Map<string, number>();
  times.forEach((t, i) => {
    const day = t.slice(0, 10);
    const v = num(values[i]);
    if (Number.isNaN(v)) return;
    byDay.set(day, Math.max(byDay.get(day) ?? -Infinity, v));
  });
  const daily = [...byDay.entries()]
    .map(([date, aqiMax]) => ({ date, aqiMax }))
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, 4);

  return {
    aqi: num(c[aqiField]),
    standard,
    pm25: num(c.pm2_5),
    pm10: num(c.pm10),
    ozone: num(c.ozone),
    no2: num(c.nitrogen_dioxide),
    daily,
  };
}

// ---------- Presentation helpers ----------

/** WMO weather code → short label + Icon registry key (day/night aware for clear sky). */
export function describeWeather(code: number, isDay = true): { label: string; icon: string } {
  const clearIcon = isDay ? "sun" : "moon";
  switch (code) {
    case 0:
      return { label: "Clear", icon: clearIcon };
    case 1:
      return { label: "Mainly clear", icon: clearIcon };
    case 2:
      return { label: "Partly cloudy", icon: "cloud" };
    case 3:
      return { label: "Overcast", icon: "cloud" };
    case 45:
    case 48:
      return { label: "Fog", icon: "cloud-fog" };
    case 51:
    case 53:
    case 55:
      return { label: "Drizzle", icon: "cloud-rain" };
    case 56:
    case 57:
      return { label: "Freezing drizzle", icon: "cloud-rain" };
    case 61:
    case 63:
    case 65:
      return { label: "Rain", icon: "cloud-rain" };
    case 66:
    case 67:
      return { label: "Freezing rain", icon: "cloud-rain" };
    case 71:
    case 73:
    case 75:
      return { label: "Snow", icon: "cloud-snow" };
    case 77:
      return { label: "Snow grains", icon: "cloud-snow" };
    case 80:
    case 81:
    case 82:
      return { label: "Rain showers", icon: "cloud-rain" };
    case 85:
    case 86:
      return { label: "Snow showers", icon: "cloud-snow" };
    case 95:
      return { label: "Thunderstorm", icon: "cloud-storm" };
    case 96:
    case 99:
      return { label: "Thunderstorm, hail", icon: "cloud-storm" };
    default:
      return { label: "—", icon: "cloud" };
  }
}

export interface AqiCategory {
  label: string;
  color: string;
  /** 0–1 fill fraction for a gauge, relative to the scale's practical ceiling. */
  fraction: number;
}

export function aqiCategory(aqi: number, standard: "us" | "european"): AqiCategory {
  if (Number.isNaN(aqi)) return { label: "—", color: "var(--text-faint)", fraction: 0 };
  if (standard === "european") {
    const scale: [number, string, string][] = [
      [20, "Good", "#5fd0a8"],
      [40, "Fair", "#9ccb5f"],
      [60, "Moderate", "#e0c04d"],
      [80, "Poor", "#e0904d"],
      [100, "Very poor", "#f07878"],
      [Infinity, "Extremely poor", "#b57edc"],
    ];
    const hit = scale.find(([max]) => aqi <= max)!;
    return { label: hit[1], color: hit[2], fraction: Math.min(aqi / 100, 1) };
  }
  const scale: [number, string, string][] = [
    [50, "Good", "#5fd0a8"],
    [100, "Moderate", "#e0c04d"],
    [150, "Unhealthy (sensitive)", "#e0904d"],
    [200, "Unhealthy", "#f07878"],
    [300, "Very unhealthy", "#b57edc"],
    [Infinity, "Hazardous", "#c85a5a"],
  ];
  const hit = scale.find(([max]) => aqi <= max)!;
  return { label: hit[1], color: hit[2], fraction: Math.min(aqi / 300, 1) };
}

export const DEMO_WEATHER_CONFIG: WeatherConfig = {
  latitude: 40.7128,
  longitude: -74.006,
  locationName: "New York",
  units: "imperial",
};
