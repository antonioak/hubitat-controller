import { create } from "zustand";
import type { AppLink, AttrValue, ConnectionStatus, ContentItem, Device, DeviceEvent, HubClient, HouseModel, WeatherConfig } from "../model/types";
import { DEFAULT_HOUSE } from "../model/house";
import { deriveHouse } from "../model/deriveHouse";
import { loadConfig } from "../api/config";
import { DemoClient } from "../api/demo";
import { DEMO_CONTENT } from "../data/demoContent";
import { HubitatClient, type HubVariable } from "../api/hubitat";
import { BackendClient, type CalendarData, type CalendarRange, type PhotosData, type QueueData, type TasksData } from "../api/backend";
import { BACKEND_OWNED_SONOS_ATTRS, HybridClient } from "../api/hybrid";
import { DEMO_WEATHER_CONFIG } from "../api/weather";
import { groupCommandTarget } from "../lib/sonos";

const ROOM_KEY = "shc.defaultRoom";

/** Which top-level view is showing: the non-room-specific Home overview, or a room's devices. */
export type View = "home" | "room";

function initialView(): View {
  const params = new URLSearchParams(window.location.search);
  const v = params.get("view");
  if (v === "home" || v === "room") return v;
  // A room deep-link (?room=) lands on that room; otherwise the Home overview is the default.
  return params.get("room") ? "room" : "home";
}

function parseAllowedRooms(): string[] {
  const param = new URLSearchParams(window.location.search).get("rooms");
  if (!param) return [];
  return param.split(",").map((s) => s.trim()).filter(Boolean);
}

function initialRoom(house: HouseModel, allowedRooms: string[]): string {
  const visible = allowedRooms.length ? house.rooms.filter((r) => allowedRooms.includes(r.id)) : house.rooms;
  const fromUrl = new URLSearchParams(window.location.search).get("room");
  const stored = localStorage.getItem(ROOM_KEY);
  const candidate = fromUrl ?? stored;
  if (candidate && visible.some((r) => r.id === candidate)) return candidate;
  return visible[0]?.id ?? "";
}

interface AppState {
  ready: boolean;
  status: ConnectionStatus;
  mode: "demo" | "live";
  devices: Record<string, Device>;
  house: HouseModel;
  /** Curated quick-play chips (playlists/favorites) for audio devices. */
  content: ContentItem[];
  /** Deep-link entries for the device detail panel "Open in …" button. */
  appLinks: AppLink[];
  /** Optional prefix prepended to every announcement, e.g. "Hello". */
  announcementPrefix: string;
  /** Number of times to repeat each announcement. */
  announcementRepeat: number;
  /** Seconds to wait between announcement repeats. */
  announcementRepeatDelay: number;
  currentRoom: string;
  /** Top-level view: the Home overview or a room. Home is the default landing view. */
  view: View;
  /** Home-screen weather/air-quality location, or undefined when not configured. */
  weatherConfig?: WeatherConfig;
  /** Room IDs the user is allowed to see. Empty = unrestricted. Set via ?rooms= URL param. */
  allowedRooms: string[];
  /** Device whose detail panel is open, or null. */
  openDeviceId: string | null;
  /** Device whose fullscreen now-playing view is open (for audio devices), or null. */
  fullscreenDeviceId: string | null;
  /** Connection status of the optional mini-PC backend. Undefined when no backend is configured. */
  backendStatus?: ConnectionStatus;
  error?: string;
  init: () => Promise<void>;
  setView: (view: View) => void;
  setRoom: (roomId: string) => void;
  setDefaultRoom: (roomId: string) => void;
  openDevice: (deviceId: string | null) => void;
  openFullscreen: (deviceId: string | null) => void;
  /** Fetch a Sonos device's current play queue + current-track index. Empty unless the backend is connected. */
  fetchQueue: (deviceId: string) => Promise<QueueData>;
  /** Fetch the merged household calendar. Empty unless the backend is connected + configured. */
  fetchCalendar: (range?: CalendarRange) => Promise<CalendarData>;
  /** Fetch incomplete Google Tasks. Empty unless the backend is connected + configured. */
  fetchTasks: () => Promise<TasksData>;
  /** Fetch the family-photo slideshow images. Empty unless the backend is connected + configured. */
  fetchPhotos: () => Promise<PhotosData>;
  /** Read a Hubitat hub variable via the Maker API (always Hubitat, never the backend). */
  getHubVariable: (name: string) => Promise<HubVariable>;
  /** Set a Hubitat hub variable; resolves with the hub's echo of the new value. */
  setHubVariable: (name: string, value: string) => Promise<HubVariable>;
  sendCommand: (deviceId: string, command: string, arg?: string | number) => void;
}

let client: HubClient | null = null;
// Held separately from `client` so on-demand REST queries (e.g. the play queue) can reach the
// backend directly — the HubClient contract only covers listDevices/sendCommand/subscribe.
let backendClient: BackendClient | null = null;
// Hub variables are a Maker API feature outside the HubClient contract — keep the raw Hubitat
// (or demo) client so they're reachable even when `client` is the HybridClient wrapper.
let hubVarClient: HubitatClient | DemoClient | null = null;

// After we send a command we optimistically set the attribute, then ignore inbound events for
// that same attribute until the device CONFIRMS the value we chose (an echo equal to it) or a
// max timeout elapses. A plain time window wasn't enough for slow devices (Tapo switches):
// stale, out-of-order echoes of intermediate drag values (e.g. "level=34") can arrive seconds
// after the final "level=100" and clobber it. Holding until the exact value is confirmed — or
// the timeout — defeats those late echoes while still letting genuine later changes through.
const SUPPRESS_MAX_MS = 5000;
interface PendingCommand {
  value: AttrValue;
  until: number;
}
const pending: Record<string, PendingCommand> = {};
const suppressKey = (id: string, attr: string) => `${id}:${attr}`;
const sameValue = (a: AttrValue, b: AttrValue) => String(a) === String(b);

const suppressAttr = (id: string, attr: string, value: AttrValue) => {
  pending[suppressKey(id, attr)] = { value, until: Date.now() + SUPPRESS_MAX_MS };
};
// True while we're still waiting for the device to confirm a just-sent value for this attr.
const isPending = (id: string, attr: string) => {
  const p = pending[suppressKey(id, attr)];
  return !!p && Date.now() <= p.until;
};
// Decide whether to drop an inbound echo. Drops stale values until the chosen value is
// confirmed (or the window expires), at which point suppression is cleared.
const shouldIgnoreEvent = (id: string, attr: string, value: AttrValue) => {
  const key = suppressKey(id, attr);
  const p = pending[key];
  if (!p) return false;
  if (Date.now() > p.until || sameValue(value, p.value)) {
    delete pending[key];
    return false;
  }
  return true;
};

export const useStore = create<AppState>((set, get) => ({
  ready: false,
  status: "connecting",
  mode: "demo",
  devices: {},
  house: DEFAULT_HOUSE,
  content: [],
  appLinks: [],
  announcementPrefix: "",
  announcementRepeat: 1,
  announcementRepeatDelay: 4,
  currentRoom: "",
  view: initialView(),
  weatherConfig: undefined,
  allowedRooms: parseAllowedRooms(),
  openDeviceId: null,
  fullscreenDeviceId: null,
  backendStatus: undefined,

  init: async () => {
    const { mode, config } = await loadConfig();
    const hubitatClient = mode === "live" && config ? new HubitatClient(config) : new DemoClient();
    hubVarClient = hubitatClient;

    // If a backend URL is configured, try to connect and use HybridClient
    let backend: BackendClient | null = null;
    if (config?.backendUrl) {
      const b = new BackendClient(config.backendUrl);
      const reachable = await b.ping();
      if (reachable) {
        backend = b;
        backendClient = b;
        console.log("[store] backend reachable at", config.backendUrl);
      } else {
        console.warn("[store] backend not reachable at", config.backendUrl, "— falling back to Hubitat only");
      }
    }

    if (backend && hubitatClient instanceof HubitatClient) {
      const hybrid = new HybridClient(hubitatClient, backend);
      hybrid.onBackendStatus = (s) => set({ backendStatus: s });
      client = hybrid;

      // Fetch dynamic playlists from backend; fall back to config content if empty
      backend.fetchContent().then((items) => {
        if (items.length > 0) {
          set({
            content: items.map((item) => ({
              play: item.play ?? "loadPlaylist",
              number: item.id,
              label: String(item.name),
              icon: "music",
            })),
          });
        }
      }).catch(() => { /* keep config content on error */ });
    } else {
      client = hubitatClient;
    }
    set({
      content: config?.content?.length ? config.content : client.mode === "demo" ? DEMO_CONTENT : [],
      appLinks: config?.appLinks ?? [],
      announcementPrefix: config?.announcementPrefix ?? "",
      announcementRepeat: config?.announcementRepeat ?? 1,
      announcementRepeatDelay: config?.announcementRepeatDelay ?? 4,
      // Fall back to a demo location so the Home screen renders in demo/preview mode.
      weatherConfig: config?.weather ?? (client.mode === "demo" ? DEMO_WEATHER_CONFIG : undefined),
    });

    try {
      const list = await client.listDevices();
      // Rooms come from the hub in live mode (deriveHouse), or the static overlay in demo.
      const house = deriveHouse(list, DEFAULT_HOUSE);
      set({
        devices: Object.fromEntries(list.map((d) => [d.id, d])),
        house,
        mode: client.mode,
        currentRoom: initialRoom(house, get().allowedRooms),
        ready: true,
      });
    } catch (e) {
      set({
        mode: client.mode,
        status: "offline",
        currentRoom: initialRoom(get().house, get().allowedRooms),
        ready: true,
        error: e instanceof Error ? e.message : "Failed to reach the hub",
      });
    }

    client.subscribe(
      (e: DeviceEvent) => {
        const devices = get().devices;
        const d = devices[e.deviceId];
        if (!d) return;
        if (shouldIgnoreEvent(e.deviceId, e.name, e.value)) return; // drop stale command echoes
        set({
          devices: {
            ...devices,
            [e.deviceId]: { ...d, attributes: { ...d.attributes, [e.name]: e.value } },
          },
        });
      },
      (status: ConnectionStatus) => set({ status }),
    );

    // Periodic resync also picks up newly integrated Hubitat devices automatically.
    if (config?.pollIntervalMs && client.mode === "live") {
      setInterval(async () => {
        try {
          const list = await client!.listDevices();
          // Don't let a full resync clobber values with an in-flight command still pending
          // confirmation — keep the optimistic value for any attribute we're still suppressing.
          // Also preserve backend-owned Sonos attributes when the backend is connected.
          const prev = get().devices;
          const backendLive = get().backendStatus === "live";
          const devices = Object.fromEntries(
            list.map((d) => {
              const old = prev[d.id];
              if (!old) return [d.id, d];
              const attributes = { ...d.attributes };
              for (const attr of Object.keys(old.attributes)) {
                if (isPending(d.id, attr)) { attributes[attr] = old.attributes[attr]; continue; }
                // When backend is connected, keep its authoritative values for Sonos playback state
                const isSonos = (d.type?.toLowerCase() ?? "").includes("sonos");
                if (backendLive && isSonos && BACKEND_OWNED_SONOS_ATTRS.has(attr)) {
                  attributes[attr] = old.attributes[attr];
                }
              }
              return [d.id, { ...d, attributes }];
            }),
          );
          set({ devices, house: deriveHouse(list, DEFAULT_HOUSE) });
        } catch {
          /* keep last known state */
        }
      }, config.pollIntervalMs);
    }
  },

  setView: (view) => set({ view }),

  setRoom: (roomId) => {
    const { allowedRooms } = get();
    if (allowedRooms.length && !allowedRooms.includes(roomId)) return;
    // Selecting a room always leaves the Home overview.
    set({ currentRoom: roomId, view: "room" });
  },

  setDefaultRoom: (roomId) => {
    localStorage.setItem(ROOM_KEY, roomId);
    set({ currentRoom: roomId });
  },

  openDevice: (deviceId) => set({ openDeviceId: deviceId }),

  openFullscreen: (deviceId) => set({ fullscreenDeviceId: deviceId }),

  fetchQueue: (deviceId) =>
    backendClient ? backendClient.fetchQueue(deviceId) : Promise.resolve({ items: [], currentIndex: 0 }),

  fetchCalendar: (range) =>
    backendClient ? backendClient.fetchCalendar(range) : Promise.resolve({ configured: false, events: [] }),

  fetchTasks: () =>
    backendClient ? backendClient.fetchTasks() : Promise.resolve({ configured: false, tasks: [] }),

  fetchPhotos: () =>
    backendClient ? backendClient.fetchPhotos() : Promise.resolve({ configured: false, photos: [] }),

  getHubVariable: (name) =>
    hubVarClient ? hubVarClient.getHubVariable(name) : Promise.reject(new Error("Not connected to the hub")),

  setHubVariable: (name, value) =>
    hubVarClient ? hubVarClient.setHubVariable(name, value) : Promise.reject(new Error("Not connected to the hub")),

  sendCommand: (deviceId, command, arg) => {
    // Optimistic update so the UI responds instantly; events reconcile the truth.
    const devices = get().devices;
    const d = devices[deviceId];
    if (d) {
      const optimistic = { ...d.attributes };
      const touched: string[] = [];
      const apply = (attr: string, value: string | number) => {
        optimistic[attr] = value;
        touched.push(attr);
      };
      if (command === "on") apply("switch", "on");
      else if (command === "off") apply("switch", "off");
      else if (command === "setLevel") {
        apply("level", Number(arg));
        apply("switch", Number(arg) > 0 ? "on" : "off");
      } else if (command === "setSpeed") {
        apply("speed", String(arg));
        apply("switch", String(arg) === "off" ? "off" : "on");
      } else if (command === "setVolume") apply("volume", Number(arg));
      else if (command === "setHeatingSetpoint") apply("heatingSetpoint", Number(arg));
      else if (command === "setCoolingSetpoint") apply("coolingSetpoint", Number(arg));
      else if (command === "setThermostatMode") apply("thermostatMode", String(arg));
      else if (command === "setInputSource") apply("mediaInputSource", String(arg));
      else if (command === "play") apply("status", "playing");
      else if (command === "setTrack") apply("status", "playing");
      else if (command === "pause") apply("status", "paused");
      else if (command === "restartTrack") apply("trackPosition", 0);
      else if (command === "shuffleOn") apply("currentShuffleMode", "on");
      else if (command === "shuffleOff") apply("currentShuffleMode", "off");
      else if (command === "repeatAll") {
        apply("currentRepeatAllMode", "on");
        apply("currentRepeatOneMode", "off");
      } else if (command === "repeatOne") {
        apply("currentRepeatOneMode", "on");
        apply("currentRepeatAllMode", "off");
      } else if (command === "repeatNone") {
        apply("currentRepeatAllMode", "off");
        apply("currentRepeatOneMode", "off");
      }
      for (const attr of touched) suppressAttr(deviceId, attr, optimistic[attr]);
      set({ devices: { ...devices, [deviceId]: { ...d, attributes: optimistic } } });
    }
    // Group-playback commands must hit the group coordinator, not a follower speaker.
    const target = groupCommandTarget(get().devices, deviceId, command);
    client?.sendCommand(target, command, arg).catch((e) => {
      set({ error: e instanceof Error ? e.message : "Command failed" });
    });
  },
}));
