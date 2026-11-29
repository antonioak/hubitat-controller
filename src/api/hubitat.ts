import type { AppConfig } from "./config";
import type { AttrValue, ConnectionStatus, Device, DeviceEvent, HubClient } from "../model/types";

// Raw shapes returned by the Maker API. Attributes come back either as an array of
// { name, currentValue } or, on some endpoints, as a flat object — we normalize both.
interface RawAttr {
  name: string;
  currentValue: AttrValue;
}
interface RawDevice {
  id: string | number;
  label?: string;
  name?: string;
  type?: string;
  room?: string | null;
  roomId?: string | number | null;
  capabilities?: string[];
  commands?: Array<string | { command: string }>;
  attributes?: RawAttr[] | Record<string, AttrValue>;
}

/** A Hubitat hub variable as the Maker API returns it. */
export interface HubVariable {
  name: string;
  value: string | number | boolean | null;
  type?: string;
}

// The /devices/all response folds some metadata into the attributes object — drop it.
const JUNK_ATTRS = new Set(["dataType", "values"]);

function normalizeAttributes(attrs: RawDevice["attributes"]): Record<string, AttrValue> {
  if (!attrs) return {};
  if (Array.isArray(attrs)) {
    const out: Record<string, AttrValue> = {};
    for (const a of attrs) if (!JUNK_ATTRS.has(a.name)) out[a.name] = coerce(a.currentValue);
    return out;
  }
  const out: Record<string, AttrValue> = {};
  for (const [k, v] of Object.entries(attrs)) if (!JUNK_ATTRS.has(k)) out[k] = coerce(v);
  return out;
}

function coerce(v: AttrValue): AttrValue {
  if (typeof v === "string" && v !== "" && !Number.isNaN(Number(v))) return Number(v);
  return v;
}

function normalizeDevice(raw: RawDevice): Device {
  return {
    id: String(raw.id),
    label: raw.label || raw.name || `Device ${raw.id}`,
    type: raw.type,
    room: raw.room ?? null,
    roomId: raw.roomId != null ? String(raw.roomId) : null,
    capabilities: (raw.capabilities ?? []).filter(Boolean),
    commands: (raw.commands ?? []).map((c) => (typeof c === "string" ? c : c.command)),
    attributes: normalizeAttributes(raw.attributes),
  };
}

export class HubitatClient implements HubClient {
  readonly mode = "live" as const;
  private socket?: WebSocket;
  private stopped = false;
  private retry = 0;

  constructor(private cfg: AppConfig) {}

  private base() {
    return `${this.cfg.hubUrl}/apps/api/${this.cfg.appId}`;
  }

  async listDevices(): Promise<Device[]> {
    const res = await fetch(`${this.base()}/devices/all?access_token=${this.cfg.token}`, {
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`Maker API ${res.status}`);
    const raw = (await res.json()) as RawDevice[];
    return raw.map(normalizeDevice);
  }

  async sendCommand(deviceId: string, command: string, arg?: string | number): Promise<void> {
    let path: string;
    if (arg === undefined) {
      path = command;
    } else if (command === "setLevel") {
      // Pass an explicit transition (level,duration) so the bulb jumps instead of slow-fading.
      // Comma is left literal — the Maker API splits the secondary value on it.
      path = `setLevel/${encodeURIComponent(String(arg))},${this.cfg.lightTransitionSeconds}`;
    } else {
      path = `${command}/${encodeURIComponent(String(arg))}`;
    }
    const res = await fetch(`${this.base()}/devices/${deviceId}/${path}?access_token=${this.cfg.token}`, {
      cache: "no-store",
    });
    if (!res.ok) throw new Error(`Command ${command} failed (${res.status})`);
  }

  /**
   * Read a hub variable. It must be selected in the Maker API app's "hub variables" list, or the
   * hub answers 404 ("not found or not authorized").
   */
  async getHubVariable(name: string): Promise<HubVariable> {
    const res = await fetch(
      `${this.base()}/hubvariables/${encodeURIComponent(name)}?access_token=${this.cfg.token}`,
      { cache: "no-store" },
    );
    if (!res.ok) throw new Error(`Hub variable "${name}" unavailable (${res.status})`);
    return (await res.json()) as HubVariable;
  }

  /** Set a hub variable; returns the hub's echo of the new value. */
  async setHubVariable(name: string, value: string): Promise<HubVariable> {
    const res = await fetch(
      `${this.base()}/hubvariables/${encodeURIComponent(name)}/${encodeURIComponent(value)}?access_token=${this.cfg.token}`,
      { cache: "no-store" },
    );
    if (!res.ok) throw new Error(`Couldn't set "${name}" (${res.status})`);
    return (await res.json()) as HubVariable;
  }

  subscribe(
    onEvent: (e: DeviceEvent) => void,
    onStatus: (s: ConnectionStatus) => void,
  ): () => void {
    const wsBase = this.cfg.hubUrl.replace(/^http/, "ws");
    const open = () => {
      if (this.stopped) return;
      onStatus("connecting");
      const ws = new WebSocket(`${wsBase}/eventsocket`);
      this.socket = ws;
      ws.onopen = () => {
        this.retry = 0;
        onStatus("live");
      };
      ws.onmessage = (msg) => {
        try {
          const data = JSON.parse(msg.data as string);
          if (data.source === "DEVICE" && data.deviceId != null) {
            onEvent({ deviceId: String(data.deviceId), name: data.name, value: coerce(data.value) });
          }
        } catch {
          /* ignore malformed frames */
        }
      };
      ws.onclose = () => {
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
      this.socket?.close();
    };
  }
}
