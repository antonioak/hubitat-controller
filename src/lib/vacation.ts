import type { Device } from "../model/types";

/**
 * Vacation Mode: a Hubitat virtual switch plus two hub DateTime variables. Rule Machine rules on
 * the hub do the work: they turn the switch on at "Vacation Start", off at "Vacation Return",
 * set the thermostat Away/Resume, and run the randomized evening lights while it's on. The
 * dashboard only flips the switch and edits the two variables (through the Maker API).
 */
export const VACATION_SWITCH_LABEL = "Vacation Mode";
export const VACATION_START_VAR = "Vacation Start";
export const VACATION_RETURN_VAR = "Vacation Return";
/** Rule "Vacation - Thermostat Resume" fires this long before the return time. */
export const THERMOSTAT_LEAD_HOURS = 3;

export function isVacationSwitch(d: Device): boolean {
  return d.label.trim().toLowerCase() === VACATION_SWITCH_LABEL.toLowerCase();
}

export function findVacationSwitch(devices: Record<string, Device>): Device | undefined {
  return Object.values(devices).find(isVacationSwitch);
}

/**
 * Hubitat DateTime variables look like "2026-11-20T17:30:00.000-0800": the hub's wall-clock time
 * plus its UTC offset. Returns the "YYYY-MM-DDTHH:mm" part for a datetime-local input, or "" when
 * the value isn't a datetime.
 */
export function hubToInput(value: string | null | undefined): string {
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})/.exec(value ?? "");
  return m ? m[1] : "";
}

/**
 * Like hubToInput, but only for a time still ahead. Past values are leftovers from an earlier
 * trip (a hub variable can't be emptied), so the form shows them as blank, not "scheduled".
 */
export function upcomingInput(value: string | null | undefined, now = Date.now()): string {
  const d = hubToDate(value);
  return d && d.getTime() > now ? hubToInput(value) : "";
}

/** Parse a Hubitat DateTime value to a Date (honoring its offset), or null. */
export function hubToDate(value: string | null | undefined): Date | null {
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)([+-]\d{2}):?(\d{2})$/.exec(value ?? "");
  if (!m) return null;
  const d = new Date(`${m[1]}${m[2]}:${m[3]}`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** A datetime-local input value ("YYYY-MM-DDTHH:mm") as a local-time Date, or null. */
export function inputToDate(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Convert a datetime-local value to Hubitat's DateTime format, using this browser's UTC offset
 * for that date (so DST is right). The tablet and the hub are in the same time zone.
 */
export function inputToHub(value: string): string {
  const d = inputToDate(value);
  if (!d) throw new Error(`Invalid date/time: ${value}`);
  const off = -d.getTimezoneOffset(); // minutes east of UTC
  const sign = off >= 0 ? "+" : "-";
  const abs = Math.abs(off);
  const hh = String(Math.floor(abs / 60)).padStart(2, "0");
  const mm = String(abs % 60).padStart(2, "0");
  return `${value}:00.000${sign}${hh}${mm}`;
}

/** "Fri, Nov 20, 5:30 PM" */
export function fmtVacationTime(d: Date): string {
  return d.toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}
