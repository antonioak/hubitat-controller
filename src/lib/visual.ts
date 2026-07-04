import type { Device } from "../model/types";

export type DeviceKind =
  | "light"
  | "fan"
  | "audio"
  | "avr"
  | "climate"
  | "motion"
  | "contact"
  | "plug"
  | "switch"
  | "sensor";

// Aurora accent palette, keyed by device category.
export const ACCENTS = {
  light: "#ffb84d",
  fan: "#7fe0d4",
  audio: "#b79bff",
  avr: "#7fb0ff",
  climate: "#ff9d6b",
  motion: "#ff8f6b",
  contact: "#7fb0ff",
  plug: "#7fe0d4",
  switch: "#7aa2ff",
  sensor: "#9aa6b6",
} as const;

const has = (d: Device, cap: string) => d.capabilities.includes(cap);
const looksLikeFan = (d: Device) => /fan/i.test(d.label) || /fan/i.test(d.type ?? "");

export function deviceKind(d: Device): DeviceKind {
  if (has(d, "Thermostat") || has(d, "TemperatureMeasurement")) return "climate";
  if (has(d, "MusicPlayer") || (has(d, "AudioVolume") && !has(d, "MediaInputSource"))) return "audio";
  if (has(d, "MediaInputSource")) return "avr";
  if (has(d, "FanControl") || looksLikeFan(d)) return "fan";
  if (has(d, "MotionSensor")) return "motion";
  if (has(d, "ContactSensor")) return "contact";
  if (has(d, "SwitchLevel")) return "light";
  if (has(d, "Outlet")) return "plug";
  if (has(d, "Switch")) return /light|lamp|bulb/i.test(d.label) ? "light" : "switch";
  return "sensor";
}

/** Is the device in an "active/on" state for the glow treatment? */
export function isActive(d: Device, kind = deviceKind(d)): boolean {
  switch (kind) {
    case "motion":
      return d.attributes.motion === "active";
    case "contact":
      return d.attributes.contact === "open";
    case "audio":
      return d.attributes.status === "playing";
    case "climate": {
      // "On" means the equipment is actually RUNNING — heating, cooling, or moving air —
      // matching the thermostat's own equipment status. An enabled-but-idle system (e.g. an
      // Ecobee set to Heat/Cool but not currently calling for anything) reads as off, so the
      // tile isn't lit/pulsing when nothing is happening. Driven by thermostatOperatingState,
      // NOT thermostatMode (the configured mode) or thermostatFanMode (the fan *setting*, which
      // stays "on" during continuous circulation even while the fan is idle).
      const state = String(d.attributes.thermostatOperatingState ?? "");
      return state.includes("heat") || state.includes("cool") || state.includes("fan");
    }
    default:
      return d.attributes.switch === "on";
  }
}

function titleCase(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * CSS animation class for an active device's status icon. Shared by the tiles and the detail
 * panel so every "on" device animates consistently: fans spin, fireplaces flicker, lights
 * glow, and everything else (plugs, switches, thermostat, audio, motion…) gently pulses.
 * Inactive devices get no animation.
 */
export function iconAnim(v: DeviceVisual): string {
  if (!v.active) return "";
  if (v.icon === "flame") return "flicker";
  if (v.icon === "snowflake" || v.icon === "propeller") return "spin";
  if (v.kind === "light") return "glow";
  return "pulse";
}

/** Whether a device has richer controls worth a detail panel (slider, setpoints, transport). */
export function hasDetail(d: Device, kind = deviceKind(d)): boolean {
  switch (kind) {
    case "light":
    case "climate":
    case "audio":
    case "avr":
      return true;
    case "fan":
      return d.commands.includes("setSpeed");
    default:
      return false;
  }
}

export interface DeviceVisual {
  kind: DeviceKind;
  /** Tabler icon key, resolved to a component in DeviceTile. */
  icon: string;
  accent: string;
  active: boolean;
  status: string;
  /** 0-100 brightness for lights, used to scale the glow. */
  level?: number;
}

export function visualFor(d: Device): DeviceVisual {
  const kind = deviceKind(d);
  const active = isActive(d, kind);
  const accent = ACCENTS[kind];

  switch (kind) {
    case "light": {
      const level = Number(d.attributes.level ?? 100);
      return {
        kind,
        icon: active ? "bulb" : "bulb-off",
        accent,
        active,
        level,
        status: active ? `On · ${Math.round(level)}%` : "Off",
      };
    }
    case "fan": {
      const speed = String(d.attributes.speed ?? (active ? "on" : "off"));
      return {
        kind,
        icon: "propeller",
        accent,
        active,
        status: active ? `On · ${titleCase(speed)}` : "Off",
      };
    }
    case "audio": {
      const track = d.attributes.trackDescription;
      return {
        kind,
        icon: "music",
        accent,
        active,
        status: active && track ? String(track) : titleCase(String(d.attributes.status ?? "stopped")),
      };
    }
    case "avr": {
      const src = d.attributes.mediaInputSource;
      return {
        kind,
        icon: "device-tv",
        accent,
        active,
        status: active ? `On · ${src ?? "—"}` : "Off",
      };
    }
    case "climate": {
      const temp = d.attributes.temperature;
      const mode = String(d.attributes.thermostatMode ?? "off");
      const state = String(d.attributes.thermostatOperatingState ?? "idle");
      // Show what it's actually doing: flame heating, snowflake cooling, the fan propeller when
      // just moving air, plain thermometer when on-but-idle or off. Colors follow suit.
      // "Fanning" is driven by the operating state (real equipment), not thermostatFanMode —
      // the fan *setting* stays "on" during continuous circulation even when the fan is idle.
      const heating = active && state.includes("heat");
      const cooling = active && state.includes("cool");
      const fanning = active && !heating && !cooling && state.includes("fan");
      // Label reflects actual activity (operating state), not the configured mode: an Ecobee
      // set to Heat/Cool but not calling for anything reads "Idle" here — matching the app's
      // equipment status — rather than misleadingly showing "Heat".
      const activity = heating ? "Heating" : cooling ? "Cooling" : fanning ? "Fan" : mode === "off" ? "Off" : "Idle";
      return {
        kind,
        icon: heating ? "flame" : cooling ? "snowflake" : fanning ? "propeller" : "temperature",
        accent: heating ? "#ff7a3d" : cooling ? "#5ab0ff" : fanning ? ACCENTS.fan : accent,
        active,
        status: `${temp != null ? Math.round(Number(temp)) + "°" : "—"} · ${activity}`,
      };
    }
    case "motion":
      return {
        kind,
        icon: "walk",
        accent,
        active,
        status: active ? "Motion" : "Clear",
      };
    case "contact":
      return {
        kind,
        icon: active ? "door-open" : "door",
        accent,
        active,
        status: active ? "Open" : "Closed",
      };
    case "plug":
      return {
        kind,
        icon: "plug-connected",
        accent,
        active,
        status: active ? "On" : "Off",
      };
    default: {
      const fireplace = /fireplace/i.test(d.label);
      return {
        kind,
        icon: fireplace ? "flame" : "power",
        accent: fireplace ? ACCENTS.climate : accent,
        active,
        status: active ? "On" : "Off",
      };
    }
  }
}
