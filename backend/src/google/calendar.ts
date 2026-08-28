// Calendar agenda: merges upcoming events across every selected calendar on the household account.

import type { GoogleAuth } from "./auth";
import type { GoogleConfig } from "../config";

const CALENDAR_LIST_URL = "https://www.googleapis.com/calendar/v3/users/me/calendarList";

export interface CalendarEvent {
  id: string;
  title: string;
  /** ISO datetime (timed) or ISO date (all-day). */
  start: string;
  end?: string;
  allDay: boolean;
  location?: string;
  /** Calendar (≈ person) this event belongs to. */
  calendar?: string;
  /** Calendar colour (hex) for the agenda's per-person dot. */
  color?: string;
}

interface CalendarListEntry {
  id: string;
  summary: string;
  summaryOverride?: string;
  backgroundColor?: string;
  selected?: boolean;
}

interface GoogleEvent {
  id: string;
  summary?: string;
  location?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
}

export class CalendarService {
  private cache?: { at: number; key: string; events: CalendarEvent[] };
  private static readonly CACHE_MS = 60_000;

  constructor(
    private readonly auth: GoogleAuth,
    private readonly config: NonNullable<GoogleConfig["calendar"]>,
  ) {}

  /** Merged, time-sorted events in [timeMin, timeMax]. Defaults to now → now + daysAhead. */
  async listEvents(timeMinIn?: string, timeMaxIn?: string): Promise<CalendarEvent[]> {
    const now = new Date();
    const timeMin = timeMinIn ?? now.toISOString();
    const timeMax = timeMaxIn ?? new Date(now.getTime() + (this.config.daysAhead ?? 7) * 86_400_000).toISOString();
    const key = `${timeMin}|${timeMax}`;

    if (this.cache && this.cache.key === key && Date.now() - this.cache.at < CalendarService.CACHE_MS) {
      return this.cache.events;
    }

    const token = await this.auth.getAccessToken();
    const calendars = await this.listCalendars(token);
    const perCalendar = await Promise.all(calendars.map((cal) => this.fetchEvents(token, cal, timeMin, timeMax)));
    const events = perCalendar.flat().sort((a, b) => a.start.localeCompare(b.start));

    this.cache = { at: Date.now(), key, events };
    return events;
  }

  private async listCalendars(token: string): Promise<CalendarListEntry[]> {
    const res = await fetch(CALENDAR_LIST_URL, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error(`calendarList failed (${res.status}): ${await res.text()}`);
    const items = ((await res.json()) as { items?: CalendarListEntry[] }).items ?? [];
    const allow = this.config.calendarIds;
    if (allow && allow.length > 0) return items.filter((c) => allow.includes(c.id));
    return items.filter((c) => c.selected !== false);
  }

  private async fetchEvents(
    token: string,
    cal: CalendarListEntry,
    timeMin: string,
    timeMax: string,
  ): Promise<CalendarEvent[]> {
    const params = new URLSearchParams({
      timeMin,
      timeMax,
      singleEvents: "true", // expand recurring events into instances
      orderBy: "startTime",
      showDeleted: "false",
      maxResults: "100",
    });
    const url = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(cal.id)}/events?${params}`;
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) {
      console.warn(`[calendar] events fetch failed for ${cal.summary} (${res.status})`);
      return [];
    }
    const items = ((await res.json()) as { items?: GoogleEvent[] }).items ?? [];
    const name = cal.summaryOverride || cal.summary;
    return items
      .map((ev): CalendarEvent | null => {
        const start = ev.start?.dateTime ?? ev.start?.date;
        if (!start) return null;
        return {
          id: ev.id,
          title: ev.summary?.trim() || "(no title)",
          start,
          end: ev.end?.dateTime ?? ev.end?.date,
          allDay: !ev.start?.dateTime,
          location: ev.location,
          calendar: name,
          color: cal.backgroundColor,
        };
      })
      .filter((e): e is CalendarEvent => e !== null);
  }
}
