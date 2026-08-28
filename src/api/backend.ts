import type { AttrValue, ConnectionStatus, DeviceEvent } from "../model/types";

export interface ContentEntry {
  id: string | number;
  name: string;
  play?: string;
}

export interface QueueItem {
  title: string;
  artist?: string;
  album?: string;
}

export interface QueueData {
  items: QueueItem[];
  /** 1-based index of the track playing now; 0 when nothing is playing. */
  currentIndex: number;
}

export interface CalendarEvent {
  id: string;
  title: string;
  /** ISO start/end. For all-day events these are date-only ("YYYY-MM-DD"). */
  start: string;
  end?: string;
  allDay: boolean;
  location?: string;
  /** Source calendar display name, e.g. "Mom", "Kids". */
  calendar?: string;
  /** Source calendar color (hex), for a per-calendar accent dot. */
  color?: string;
}

export interface CalendarData {
  /** False when the backend has no Google credentials yet — render a "connect" prompt. */
  configured: boolean;
  events: CalendarEvent[];
  /** Present when the backend needs a (re)authorization; the URL to open to grant access. */
  authUrl?: string;
  error?: string;
}

export interface TaskItem {
  id: string;
  title: string;
  /** ISO date the task is due ("YYYY-MM-DD"), or undefined for undated tasks. */
  due?: string;
  notes?: string;
  /** Task list this belongs to, e.g. "My Tasks", "Shopping". */
  list: string;
}

export interface TasksData {
  configured: boolean;
  tasks: TaskItem[];
  authUrl?: string;
  error?: string;
}

export interface PhotoItem {
  id: string;
  /** Absolute URL to the proxied image on the backend. */
  url: string;
}

export interface PhotosData {
  configured: boolean;
  photos: PhotoItem[];
  authUrl?: string;
  error?: string;
}

/** Optional date range for the calendar detail view (day switcher). */
export interface CalendarRange {
  /** "YYYY-MM-DD" local start day. */
  start: string;
  /** Number of days to include. */
  days: number;
}

type EventCallback = (e: DeviceEvent) => void;
type StatusCallback = (s: ConnectionStatus) => void;

function coerce(v: AttrValue): AttrValue {
  if (typeof v === "string" && v !== "" && !Number.isNaN(Number(v))) return Number(v);
  return v;
}

export class BackendClient {
  private url: string;
  private ws: WebSocket | null = null;
  private stopped = false;
  private retry = 0;
  connected = false;

  constructor(url: string) {
    this.url = url;
  }

  async ping(): Promise<boolean> {
    try {
      const res = await fetch(`${this.url}/health`, { signal: AbortSignal.timeout(3000) });
      return res.ok;
    } catch {
      return false;
    }
  }

  subscribe(
    sonosDevices: { id: string; label: string }[],
    onEvent: EventCallback,
    onStatus: StatusCallback,
  ): () => void {
    const wsUrl = this.url.replace(/^http/, "ws") + "/events";

    const open = () => {
      if (this.stopped) return;
      onStatus("connecting");
      const ws = new WebSocket(wsUrl);
      this.ws = ws;

      ws.onopen = () => {
        this.retry = 0;
        this.connected = true;
        // Register Sonos devices so the backend can map them to speakers
        ws.send(JSON.stringify({ type: "register", devices: sonosDevices }));
      };

      ws.onmessage = (msg) => {
        try {
          const data = JSON.parse(msg.data as string) as Record<string, unknown>;
          if (data.type === "ready") {
            onStatus("live");
          } else if (data.source === "DEVICE" && data.deviceId != null) {
            onEvent({
              deviceId: String(data.deviceId),
              name: String(data.name),
              value: coerce(data.value as AttrValue),
            });
          }
        } catch {
          // ignore malformed frames
        }
      };

      ws.onclose = () => {
        this.connected = false;
        if (this.stopped) return;
        onStatus("offline");
        this.retry = Math.min(this.retry + 1, 6);
        setTimeout(open, 1000 * this.retry);
      };

      ws.onerror = () => ws.close();
    };

    open();
    return () => {
      this.stopped = true;
      this.ws?.close();
    };
  }

  async sendCommand(deviceId: string, command: string, arg?: string | number): Promise<void> {
    const res = await fetch(`${this.url}/devices/${deviceId}/command`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ command, arg }),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(body.error ?? `Backend command failed (${res.status})`);
    }
  }

  async fetchContent(): Promise<ContentEntry[]> {
    const res = await fetch(`${this.url}/content/all`);
    if (!res.ok) return [];
    return res.json() as Promise<ContentEntry[]>;
  }

  async fetchQueue(deviceId: string): Promise<QueueData> {
    try {
      const res = await fetch(`${this.url}/devices/${deviceId}/queue`);
      if (!res.ok) return { items: [], currentIndex: 0 };
      return (await res.json()) as QueueData;
    } catch {
      return { items: [], currentIndex: 0 };
    }
  }

  async fetchCalendar(range?: CalendarRange): Promise<CalendarData> {
    try {
      const q = range ? `?start=${range.start}&days=${range.days}` : "";
      const res = await fetch(`${this.url}/calendar${q}`, { cache: "no-store" });
      if (!res.ok) return { configured: false, events: [] };
      return (await res.json()) as CalendarData;
    } catch {
      return { configured: false, events: [] };
    }
  }

  async fetchTasks(): Promise<TasksData> {
    try {
      const res = await fetch(`${this.url}/tasks`, { cache: "no-store" });
      if (!res.ok) return { configured: false, tasks: [] };
      return (await res.json()) as TasksData;
    } catch {
      return { configured: false, tasks: [] };
    }
  }

  async fetchPhotos(): Promise<PhotosData> {
    try {
      const res = await fetch(`${this.url}/photos`, { cache: "no-store" });
      if (!res.ok) return { configured: false, photos: [] };
      const data = (await res.json()) as { configured: boolean; photos: { id: string }[]; authUrl?: string; error?: string };
      return {
        configured: data.configured,
        authUrl: data.authUrl,
        error: data.error,
        // The backend returns bare ids; build absolute proxy URLs the <img> tags can load.
        photos: (data.photos ?? []).map((p) => ({ id: p.id, url: `${this.url}/photos/img/${p.id}` })),
      };
    } catch {
      return { configured: false, photos: [] };
    }
  }

  disconnect(): void {
    this.stopped = true;
    this.ws?.close();
  }
}
