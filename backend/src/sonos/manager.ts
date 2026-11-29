import { SonosManager, SonosDevice, ServiceEvents } from "@svrooij/sonos";
import type { BackendConfig, SpeakerOverride } from "../config";
import type { BackendEvent } from "../ws/broadcaster";
import { getQueue, type QueueEntry } from "./browse";

/** Parse a Sonos time string ("H:MM:SS" or "M:SS") to whole seconds. Returns null for
 * empty/malformed values (streaming radio reports "" or "0:00:00" with no real duration). */
function parseTimeToSeconds(t: unknown): number | null {
  if (typeof t !== "string" || t === "") return null;
  const parts = t.split(":").map(Number);
  if (parts.some((n) => Number.isNaN(n))) return null;
  return parts.reduce((acc, p) => acc * 60 + p, 0);
}

interface SpeakerEntry {
  device: SonosDevice;
  hubitatDeviceId: string;
  name: string;
}

interface GroupInfo {
  coordinatorHubitatId: string;
  memberHubitatIds: string[];
}

// Try to extract a bare room name from a Hubitat label.
// Handles patterns like "Sonos Advanced - Kitchen", "Kitchen Sonos", "Media Room Sonos".
// Falls back to the full label so the caller can still attempt substring matching.
// Map a Sonos AVTransport state to a dashboard status. TRANSITIONING (emitted briefly
// while changing tracks, e.g. on Next) is treated as playing so followers don't flash
// "stopped" for ~1s during the transition.
function mapTransportState(state: string): string {
  if (state === "PLAYING" || state === "TRANSITIONING") return "playing";
  if (state === "PAUSED_PLAYBACK") return "paused";
  return "stopped";
}

function extractSpeakerName(hubitatLabel: string): string {
  return hubitatLabel
    .replace(/^Sonos\s+Advanced\s+-\s+/i, "")
    .replace(/\s+Sonos$/i, "")
    .trim();
}

/** Track metadata the backend owns for a Sonos device. `currentTrackName` is the title the
 *  dashboard displays (it prefers currentTrackName over trackDescription); the backend must
 *  emit it or Hubitat's stale title wins. */
interface TrackMeta {
  currentTrackName?: string;
  trackDescription?: string;
  currentArtistName?: string;
  albumArtURI?: string;
}

export class SonosDeviceManager {
  private manager: SonosManager;
  // hubitatDeviceId -> entry
  private speakers = new Map<string, SpeakerEntry>();
  // Sonos name -> hubitatDeviceId (for fast lookup in event handlers)
  private nameToId = new Map<string, string>();
  // groupId -> group info (coordinator + all members)
  private groups = new Map<string, GroupInfo>();
  // hubitatId -> last known status (to propagate to new group members)
  private lastStatus = new Map<string, string>();
  // hubitatId -> last known track metadata
  private lastMeta = new Map<string, TrackMeta>();
  // hubitatId -> last known Sonos PlayMode (normalized), to gate repeat/shuffle emits
  private lastPlayMode = new Map<string, string>();
  private emit: (event: BackendEvent) => void;
  private overrides: SpeakerOverride[];
  // Periodic timer that polls each playing coordinator's track position.
  private positionTimer?: ReturnType<typeof setInterval>;

  constructor(config: BackendConfig, emit: (event: BackendEvent) => void) {
    this.manager = new SonosManager();
    this.overrides = config.sonos.speakers;
    this.emit = emit;
  }

  async initialize(): Promise<void> {
    // Initialize from manually configured IPs first — reliable on Windows where multicast can fail.
    for (const speaker of this.overrides) {
      try {
        await this.manager.InitializeFromDevice(speaker.ip);
        console.log(`[sonos] connected to ${speaker.name} at ${speaker.ip}`);
      } catch (err) {
        console.warn(`[sonos] could not reach ${speaker.name} at ${speaker.ip}:`, err);
      }
    }

    // Additionally run UPnP discovery to catch any speakers not in the manual list.
    if (this.overrides.length === 0) {
      console.log("[sonos] no manual speakers configured — running UPnP discovery…");
      try {
        await this.manager.InitializeWithDiscovery(15);
      } catch (err) {
        console.error("[sonos] discovery failed:", err);
      }
    }

    console.log(`[sonos] ready with ${this.manager.Devices.length} speaker(s):`, this.manager.Devices.map((d) => d.Name));
  }

  /** Called when a dashboard client connects and sends its Sonos device list. */
  registerHubitatDevices(hubitatDevices: { id: string; label: string }[]): void {
    for (const hubDev of hubitatDevices) {
      // Check for a manual override that matches this Hubitat device
      const override = this.overrides.find((o) =>
        o.hubitatDeviceId === hubDev.id ||
        (o.hubitatLabel && o.hubitatLabel.toLowerCase() === hubDev.label.toLowerCase()),
      );

      const speakerName = override?.name ?? extractSpeakerName(hubDev.label);

      // Find the matching discovered Sonos device by IP (if override) or by name
      const sonosDevice = override?.ip
        ? this.manager.Devices.find((d) => d.Host === override.ip)
        : this.manager.Devices.find((d) => d.Name.toLowerCase() === speakerName.toLowerCase());

      if (!sonosDevice) {
        console.warn(`[sonos] no match for Hubitat device "${hubDev.label}" (looking for "${speakerName}")`);
        continue;
      }

      if (!this.speakers.has(hubDev.id)) {
        console.log(`[sonos] mapped "${sonosDevice.Name}" → Hubitat id ${hubDev.id}`);
        const entry: SpeakerEntry = { device: sonosDevice, hubitatDeviceId: hubDev.id, name: sonosDevice.Name };
        this.speakers.set(hubDev.id, entry);
        this.nameToId.set(sonosDevice.Name.toLowerCase(), hubDev.id);
        this.subscribeToDevice(sonosDevice, hubDev.id);
      }
    }

    // Poll group topology once — after ALL speakers are in nameToId — so every member can
    // be resolved and each speaker's coordinator/follower role is known before we snapshot.
    // Individual polls race against an incomplete nameToId map and cannot be relied upon here.
    //
    // Then push a FRESH playback-state snapshot for every mapped speaker. This runs on every
    // (re)connect, not just the first registration. The dashboard seeds each device's `status`
    // from Hubitat's device list, which can be stale ("playing" while the speaker is actually
    // paused) whenever Hubitat's own Sonos event subscription lapses. The backend otherwise
    // only emits `status` on live AVTransport *changes*, so a client that connects while a
    // speaker sits idle would keep Hubitat's stale value indefinitely — the recurring phantom
    // "playing" bug. Re-polling here makes the backend assert its authoritative state on
    // connect. Followers are skipped (their own transport reports STOPPED); reconcileGroupStatus
    // propagates the coordinator's status to them once the fresh polls have settled.
    void this.pollGroupTopology().then(() => {
      for (const [id, entry] of this.speakers) {
        if (this.coordinatorIfFollower(id)) continue;
        void this.pollInitialState(entry.device, id);
      }
      setTimeout(() => this.reconcileGroupStatus(), 1500);
    });
    this.startPositionPolling();
  }

  /** Start the periodic track-position poll (idempotent — only one timer runs). Sonos does
   * not push per-second position events, so we poll each playing coordinator on an interval
   * and let the frontend interpolate between samples. */
  private startPositionPolling(): void {
    if (this.positionTimer) return;
    this.positionTimer = setInterval(() => {
      for (const [id] of this.speakers) {
        // Followers share the coordinator's state; only reconcile coordinators.
        if (this.coordinatorIfFollower(id)) continue;
        void this.reconcileTransportState(id);
      }
    }, 5000);
  }

  /**
   * Actively poll one coordinator's real transport state each interval and reconcile it
   * against the cached value. UPnP AVTransport events are unreliable — a PLAY, PAUSE, or
   * STOP transition can be missed (more so after a speaker reboot or a music-service
   * re-auth), which leaves an already-connected dashboard stuck showing the wrong play
   * state until it reconnects. This self-corrects a missed transition in BOTH directions
   * (stale "stopped" over real playback, and phantom "playing" over a real pause) within
   * one interval. On a detected change we refresh full state (status + track + position),
   * since the track metadata may also have gone stale; when already playing we just
   * refresh position (the common case, kept cheap).
   */
  private async reconcileTransportState(coordinatorHubitatId: string): Promise<void> {
    const device = this.speakers.get(coordinatorHubitatId)?.device;
    if (!device) return;
    try {
      const [info, settings] = await Promise.all([
        device.AVTransportService.GetTransportInfo({ InstanceID: 0 }),
        device.AVTransportService.GetTransportSettings({ InstanceID: 0 }),
      ]);
      // Repeat/shuffle mode is also event-driven and can go stale — reconcile it too
      // (emitPlayMode is change-gated, so this is a no-op unless it actually changed).
      if (settings?.PlayMode) this.emitPlayMode(coordinatorHubitatId, String(settings.PlayMode));
      const status = mapTransportState(String(info.CurrentTransportState ?? ""));
      if (status && status !== this.lastStatus.get(coordinatorHubitatId)) {
        await this.pollInitialState(device, coordinatorHubitatId);
      } else if (status === "playing") {
        await this.pollPosition(coordinatorHubitatId);
      }
    } catch {
      // Transient — the next interval will retry.
    }
  }

  /**
   * Map a Sonos PlayMode (NORMAL / REPEAT_ALL / REPEAT_ONE / SHUFFLE / SHUFFLE_NOREPEAT /
   * SHUFFLE_REPEAT_ONE) to the dashboard's shuffle/repeat attributes and emit them. Gated on
   * the last value so periodic reconciles don't spam. Hubitat's own repeat/shuffle
   * attributes freeze on a missed event, so the backend owns these for Sonos.
   */
  private emitPlayMode(hubitatId: string, playMode: string): void {
    const pm = playMode.toUpperCase();
    if (!pm || this.lastPlayMode.get(hubitatId) === pm) return;
    this.lastPlayMode.set(hubitatId, pm);
    const shuffle = pm.startsWith("SHUFFLE") ? "on" : "off";
    const repeatAll = pm === "REPEAT_ALL" || pm === "SHUFFLE" ? "on" : "off";
    const repeatOne = pm === "REPEAT_ONE" || pm === "SHUFFLE_REPEAT_ONE" ? "on" : "off";
    // Emit to the coordinator and, since grouped speakers share a play mode, its followers.
    const targets = [hubitatId];
    for (const group of this.groups.values()) {
      if (group.coordinatorHubitatId === hubitatId && group.memberHubitatIds.length > 1) {
        for (const memberId of group.memberHubitatIds) {
          if (memberId !== hubitatId) targets.push(memberId);
        }
      }
    }
    for (const id of targets) {
      this.emit({ source: "DEVICE", deviceId: id, name: "currentShuffleMode", value: shuffle });
      this.emit({ source: "DEVICE", deviceId: id, name: "currentRepeatAllMode", value: repeatAll });
      this.emit({ source: "DEVICE", deviceId: id, name: "currentRepeatOneMode", value: repeatOne });
    }
  }

  /** Poll one coordinator's GetPositionInfo and emit duration/position to it and its followers. */
  private async pollPosition(coordinatorHubitatId: string): Promise<void> {
    if (this.coordinatorIfFollower(coordinatorHubitatId)) return;
    const device = this.speakers.get(coordinatorHubitatId)?.device;
    if (!device) return;
    try {
      const posInfo = await device.AVTransportService.GetPositionInfo({ InstanceID: 0 });
      this.emitPosition(coordinatorHubitatId, posInfo);
      this.emitMetaFromPositionInfo(coordinatorHubitatId, posInfo);
    } catch {
      // Transient — the next interval will retry.
    }
  }

  /**
   * Emit the current track's metadata from a GetPositionInfo result, change-gated on title.
   * A queue track-advance (Next / auto-advance) keeps status = "playing", so the 5s reconcile
   * only refreshes position — and if the AVTransport event carrying the new track was missed
   * (events are unreliable), the title would otherwise stay frozen on the old track forever.
   * GetPositionInfo already carries the live metadata, so parse it here and push it whenever
   * the title has changed, self-correcting a missed track-advance within one interval.
   */
  private emitMetaFromPositionInfo(coordinatorHubitatId: string, posInfo: { TrackMetaData?: unknown }): void {
    const meta = posInfo.TrackMetaData;
    if (!meta || typeof meta !== "object") return;
    const m = meta as { Title?: string; Artist?: string; AlbumArtUri?: string };
    if (!m.Title) return;
    // Gate on the title — unchanged means no track-advance was missed, so stay quiet.
    if (this.lastMeta.get(coordinatorHubitatId)?.currentTrackName === m.Title) return;
    const stored: TrackMeta = { currentTrackName: m.Title, trackDescription: m.Title };
    if (m.Artist) stored.currentArtistName = m.Artist;
    if (m.AlbumArtUri) stored.albumArtURI = String(m.AlbumArtUri);
    this.emitMetaToDevice(coordinatorHubitatId, stored);
    this.propagateMetaToFollowers(coordinatorHubitatId, stored);
  }

  /** Emit trackDuration + trackPosition (seconds) to a coordinator and all its followers. */
  private emitPosition(coordinatorHubitatId: string, posInfo: { TrackDuration?: unknown; RelTime?: unknown }): void {
    const durationSec = parseTimeToSeconds(posInfo.TrackDuration);
    const positionSec = parseTimeToSeconds(posInfo.RelTime);
    if (durationSec == null && positionSec == null) return;
    const targets = [coordinatorHubitatId];
    for (const group of this.groups.values()) {
      if (group.coordinatorHubitatId === coordinatorHubitatId && group.memberHubitatIds.length > 1) {
        for (const memberId of group.memberHubitatIds) {
          if (memberId !== coordinatorHubitatId) targets.push(memberId);
        }
      }
    }
    for (const id of targets) {
      if (durationSec != null) this.emit({ source: "DEVICE", deviceId: id, name: "trackDuration", value: durationSec });
      if (positionSec != null) this.emit({ source: "DEVICE", deviceId: id, name: "trackPosition", value: positionSec });
    }
  }

  private reconcileGroupStatus(): void {
    console.log(`[sonos] reconcile: ${this.groups.size} group(s)`);
    for (const group of this.groups.values()) {
      if (group.memberHubitatIds.length < 2) continue;
      const coordStatus = this.lastStatus.get(group.coordinatorHubitatId);
      const coordMeta = this.lastMeta.get(group.coordinatorHubitatId);
      if (!coordStatus) continue;
      for (const memberId of group.memberHubitatIds) {
        if (memberId === group.coordinatorHubitatId) continue;
        if (this.lastStatus.get(memberId) !== coordStatus) {
          this.lastStatus.set(memberId, coordStatus);
          this.emit({ source: "DEVICE", deviceId: memberId, name: "status", value: coordStatus });
        }
        if (coordMeta) this.emitMetaToDevice(memberId, coordMeta);
      }
    }
  }

  /**
   * If this device is a follower in a multi-speaker group, return its coordinator's
   * Hubitat id. A follower's own AVTransport reports STOPPED (its local queue is empty),
   * so we must ignore its self-reported playback state and metadata — the coordinator
   * is the sole source of truth for a grouped speaker.
   */
  private coordinatorIfFollower(hubitatId: string): string | undefined {
    for (const group of this.groups.values()) {
      if (
        group.memberHubitatIds.length > 1 &&
        group.coordinatorHubitatId !== hubitatId &&
        group.memberHubitatIds.includes(hubitatId)
      ) {
        return group.coordinatorHubitatId;
      }
    }
    return undefined;
  }

  private subscribeToDevice(device: SonosDevice, hubitatId: string): void {
    // Playback state + track metadata
    device.AVTransportService.Events.on(ServiceEvents.ServiceEvent, (data) => {
      // Ignore a follower's own transport/metadata — the coordinator drives its state.
      if (this.coordinatorIfFollower(hubitatId)) return;
      if (data.TransportState !== undefined) {
        this.emitStatus(hubitatId, mapTransportState(String(data.TransportState)));
      }
      if (data.CurrentPlayMode !== undefined) {
        this.emitPlayMode(hubitatId, String(data.CurrentPlayMode));
      }
      if (data.CurrentTrackMetaData && typeof data.CurrentTrackMetaData === "object") {
        const meta = data.CurrentTrackMetaData as { Title?: string; Artist?: string; AlbumArtUri?: string };
        const stored: TrackMeta = {};
        if (meta.Title) {
          // The dashboard shows the title from currentTrackName; emit both so a stale
          // Hubitat currentTrackName can't win.
          stored.currentTrackName = meta.Title;
          stored.trackDescription = meta.Title;
          this.emit({ source: "DEVICE", deviceId: hubitatId, name: "currentTrackName", value: meta.Title });
          this.emit({ source: "DEVICE", deviceId: hubitatId, name: "trackDescription", value: meta.Title });
        }
        if (meta.Artist) { stored.currentArtistName = meta.Artist; this.emit({ source: "DEVICE", deviceId: hubitatId, name: "currentArtistName", value: meta.Artist }); }
        if (meta.AlbumArtUri) { stored.albumArtURI = String(meta.AlbumArtUri); this.emit({ source: "DEVICE", deviceId: hubitatId, name: "albumArtURI", value: String(meta.AlbumArtUri) }); }
        if (Object.keys(stored).length > 0) {
          this.lastMeta.set(hubitatId, { ...this.lastMeta.get(hubitatId), ...stored });
          this.propagateMetaToFollowers(hubitatId, stored);
        }
      }
      // Any transport or track change can shift duration/position (new track, pause, seek).
      // The event itself doesn't carry them, so poll once after a short settle so
      // GetPositionInfo reflects the new track rather than the outgoing one.
      if (data.TransportState !== undefined || data.CurrentTrackMetaData) {
        setTimeout(() => this.pollPosition(hubitatId), 800);
      }
    });

    // Volume + mute
    device.RenderingControlService.Events.on(ServiceEvents.ServiceEvent, (data) => {
      if (data.Volume) {
        const masterVol = Array.isArray(data.Volume)
          ? data.Volume.find((v: { channel: string; val: number }) => v.channel === "Master")?.val
          : undefined;
        if (masterVol !== undefined) {
          this.emit({ source: "DEVICE", deviceId: hubitatId, name: "volume", value: masterVol });
        }
      }
      if (data.Mute) {
        const masterMute = Array.isArray(data.Mute)
          ? data.Mute.find((m: { channel: string; val: boolean }) => m.channel === "Master")?.val
          : undefined;
        if (masterMute !== undefined) {
          this.emit({ source: "DEVICE", deviceId: hubitatId, name: "mute", value: masterMute ? "muted" : "unmuted" });
        }
      }
    });

    // Group membership (ZoneGroupTopology)
    device.ZoneGroupTopologyService.Events.on(ServiceEvents.ServiceEvent, (data) => {
      if (!data.ZoneGroupState) return;
      this.updateGroupState(data.ZoneGroupState as string);
    });

    console.log(`[sonos] subscribed to events for "${device.Name}" (Hubitat id ${hubitatId})`);
  }

  private async pollInitialState(device: SonosDevice, hubitatId: string): Promise<void> {
    try {
      const [info, posInfo, settings] = await Promise.all([
        device.AVTransportService.GetTransportInfo({ InstanceID: 0 }),
        device.AVTransportService.GetPositionInfo({ InstanceID: 0 }),
        device.AVTransportService.GetTransportSettings({ InstanceID: 0 }),
      ]);

      this.emitStatus(hubitatId, mapTransportState(String(info.CurrentTransportState ?? "")));
      this.emitPosition(hubitatId, posInfo);
      if (settings?.PlayMode) this.emitPlayMode(hubitatId, String(settings.PlayMode));

      const meta = posInfo.TrackMetaData;
      if (meta && typeof meta === "object") {
        const m = meta as { Title?: string; Artist?: string; AlbumArtUri?: string };
        const stored: TrackMeta = {};
        if (m.Title) { stored.currentTrackName = m.Title; stored.trackDescription = m.Title; }
        if (m.Artist) stored.currentArtistName = m.Artist;
        if (m.AlbumArtUri) stored.albumArtURI = String(m.AlbumArtUri);
        if (Object.keys(stored).length > 0) this.emitMetaToDevice(hubitatId, stored);
      }
    } catch {
      // Non-fatal — events will populate state as soon as playback changes
    }
  }

  /**
   * Re-poll group topology after a group membership command. ZoneGroupTopology UPnP
   * events don't reliably reach the backend, so we can't rely on them to detect
   * join/leave — we poll a couple of times to let the Sonos side settle.
   */
  scheduleTopologyRefresh(): void {
    setTimeout(() => this.pollGroupTopology(), 1500);
    setTimeout(() => this.pollGroupTopology(), 4000);
  }

  /**
   * Re-poll a coordinator's track shortly after a track-changing command (Next / Previous /
   * seek). The AVTransport event carrying the new track is unreliable, and the 5s reconcile
   * would otherwise be the only recovery — so poll a couple of times to let Sonos load the
   * new track's metadata, updating the dashboard promptly. `pollPosition` also emits the
   * (change-gated) track metadata, so this refreshes title/artist/art as well as position.
   */
  scheduleTrackRefresh(hubitatId: string): void {
    const coordinator = this.coordinatorIfFollower(hubitatId) ?? hubitatId;
    setTimeout(() => void this.pollPosition(coordinator), 700);
    setTimeout(() => void this.pollPosition(coordinator), 1500);
  }

  /** Poll zone group topology once, after all speakers are registered in nameToId. */
  private async pollGroupTopology(): Promise<void> {
    const anyDevice = this.getAnyDevice();
    if (!anyDevice) return;
    try {
      const zoneInfo = await anyDevice.ZoneGroupTopologyService.GetZoneGroupState();
      if (zoneInfo?.ZoneGroupState) {
        this.updateGroupState(zoneInfo.ZoneGroupState as string);
        console.log(`[sonos] group topology polled: ${this.groups.size} group(s)`);
      }
    } catch (err) {
      console.warn("[sonos] pollGroupTopology failed:", err);
    }
  }

  private propagateMetaToFollowers(coordinatorId: string, meta: TrackMeta): void {
    for (const group of this.groups.values()) {
      if (group.coordinatorHubitatId === coordinatorId && group.memberHubitatIds.length > 1) {
        for (const memberId of group.memberHubitatIds) {
          if (memberId !== coordinatorId) {
            this.emitMetaToDevice(memberId, meta);
          }
        }
      }
    }
  }

  private emitMetaToDevice(hubitatId: string, meta: TrackMeta): void {
    this.lastMeta.set(hubitatId, { ...this.lastMeta.get(hubitatId), ...meta });
    if (meta.currentTrackName) this.emit({ source: "DEVICE", deviceId: hubitatId, name: "currentTrackName", value: meta.currentTrackName });
    if (meta.trackDescription) this.emit({ source: "DEVICE", deviceId: hubitatId, name: "trackDescription", value: meta.trackDescription });
    if (meta.currentArtistName) this.emit({ source: "DEVICE", deviceId: hubitatId, name: "currentArtistName", value: meta.currentArtistName });
    if (meta.albumArtURI) this.emit({ source: "DEVICE", deviceId: hubitatId, name: "albumArtURI", value: meta.albumArtURI });
  }

  private emitStatus(hubitatId: string, status: string): void {
    this.lastStatus.set(hubitatId, status);
    this.emit({ source: "DEVICE", deviceId: hubitatId, name: "status", value: status });

    // If this device is the coordinator of a group, propagate status to all followers.
    for (const group of this.groups.values()) {
      if (group.coordinatorHubitatId === hubitatId && group.memberHubitatIds.length > 1) {
        for (const memberId of group.memberHubitatIds) {
          if (memberId !== hubitatId) {
            this.lastStatus.set(memberId, status);
            this.emit({ source: "DEVICE", deviceId: memberId, name: "status", value: status });
          }
        }
      }
    }
  }

  /** Poll the coordinator's current track and push it to all followers. Used when a
   * speaker joins a group and the coordinator won't emit a fresh event on its own. */
  private async refreshCoordinatorTrack(coordinatorHubitatId: string, memberHubitatIds: string[]): Promise<void> {
    const device = this.speakers.get(coordinatorHubitatId)?.device;
    if (!device) return;
    try {
      const posInfo = await device.AVTransportService.GetPositionInfo({ InstanceID: 0 });
      this.emitPosition(coordinatorHubitatId, posInfo);
      const meta = posInfo.TrackMetaData;
      if (!meta || typeof meta !== "object") return;
      const m = meta as { Title?: string; Artist?: string; AlbumArtUri?: string };
      const stored: TrackMeta = {};
      if (m.Title) {
        stored.currentTrackName = m.Title;
        stored.trackDescription = m.Title;
      }
      if (m.Artist) stored.currentArtistName = m.Artist;
      if (m.AlbumArtUri) stored.albumArtURI = String(m.AlbumArtUri);
      if (Object.keys(stored).length === 0) return;
      this.emitMetaToDevice(coordinatorHubitatId, stored);
      for (const memberId of memberHubitatIds) {
        if (memberId !== coordinatorHubitatId) this.emitMetaToDevice(memberId, stored);
      }
    } catch {
      // Non-fatal — cached metadata was already propagated by the caller.
    }
  }

  private updateGroupState(zoneGroupStateXml: string): void {
    // The UPnP library returns the XML with HTML entities encoded; decode before parsing.
    const xml = zoneGroupStateXml
      .replace(/&lt;/g, "<").replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
    // Parse the ZoneGroupState XML to extract group membership and coordinator info.
    // Each ZoneGroup has an ID and a Coordinator attribute (RINCON ID of coordinator).
    // ZoneGroupMember elements have UUID and ZoneName attributes.
    const groupMatches = [...xml.matchAll(/<ZoneGroup\s+[^>]*Coordinator="([^"]+)"[^>]*ID="([^"]+)"[^>]*>([\s\S]*?)<\/ZoneGroup>/g)];

    // Track who was a follower before this update so we can re-poll anyone who leaves a group.
    const oldFollowers = new Set<string>();
    for (const group of this.groups.values()) {
      if (group.memberHubitatIds.length > 1) {
        for (const id of group.memberHubitatIds) {
          if (id !== group.coordinatorHubitatId) oldFollowers.add(id);
        }
      }
    }

    // Rebuild the group map fresh each time so dissolved groups don't linger.
    const newGroups = new Map<string, GroupInfo>();
    const newFollowers = new Set<string>();

    for (const [, coordinatorUuid, groupId, membersXml] of groupMatches) {
      // Skip Invisible="1" members: the hidden half of a stereo pair (e.g. Kitchen) is listed as a
      // second member with the same ZoneName, which would otherwise make a lone pair look grouped.
      const memberMatches = [...membersXml.matchAll(/<ZoneGroupMember\s+([^>]*)>/g)]
        .filter(([, attrs]) => !/\bInvisible="1"/.test(attrs))
        .map(([, attrs]) => [attrs, attrs.match(/\bUUID="([^"]+)"/)?.[1], attrs.match(/\bZoneName="([^"]+)"/)?.[1]])
        .filter((m): m is [string, string, string] => !!m[1] && !!m[2]);

      const memberCount = memberMatches.length;
      const isGrouped = memberCount > 1;

      let coordinatorHubitatId: string | undefined;
      const memberHubitatIds: string[] = [];

      for (const [, memberUuid, zoneName] of memberMatches) {
        const hubitatId = this.nameToId.get(zoneName.toLowerCase());
        if (!hubitatId) continue;
        const isCoordinator = memberUuid === coordinatorUuid;
        if (isCoordinator) coordinatorHubitatId = hubitatId;
        memberHubitatIds.push(hubitatId);
        this.emit({ source: "DEVICE", deviceId: hubitatId, name: "isGrouped", value: isGrouped ? "on" : "off" });
        this.emit({ source: "DEVICE", deviceId: hubitatId, name: "isGroupCoordinator", value: isCoordinator ? "on" : "off" });
        this.emit({ source: "DEVICE", deviceId: hubitatId, name: "groupId", value: groupId });
      }

      if (coordinatorHubitatId && memberHubitatIds.length > 0) {
        // Detect newly added members so we can fetch fresh track info for them.
        const prevMembers = new Set(this.groups.get(groupId)?.memberHubitatIds ?? []);
        const hasNewMember = memberHubitatIds.some((id) => id !== coordinatorHubitatId && !prevMembers.has(id));

        newGroups.set(groupId, { coordinatorHubitatId, memberHubitatIds });
        if (isGrouped) {
          for (const id of memberHubitatIds) {
            if (id !== coordinatorHubitatId) newFollowers.add(id);
          }
        }

        // Propagate the coordinator's last known status and track metadata to all followers.
        // Followers don't emit their own AVTransport events, so without this they stay stale.
        if (isGrouped) {
          const coordStatus = this.lastStatus.get(coordinatorHubitatId);
          const coordMeta = this.lastMeta.get(coordinatorHubitatId);
          for (const memberId of memberHubitatIds) {
            if (memberId !== coordinatorHubitatId) {
              if (coordStatus) {
                this.lastStatus.set(memberId, coordStatus);
                this.emit({ source: "DEVICE", deviceId: memberId, name: "status", value: coordStatus });
              }
              if (coordMeta) this.emitMetaToDevice(memberId, coordMeta);
            }
          }

          // A speaker that just joined only gets the coordinator's cached metadata, which may
          // be thin or stale (the coordinator emits no new event on join). Poll the coordinator's
          // live track info once and push it to all followers so the new member shows the
          // correct song immediately.
          if (hasNewMember) this.refreshCoordinatorTrack(coordinatorHubitatId, memberHubitatIds);
        }
      }
    }

    this.groups = newGroups;

    // Anyone who was a follower but no longer is has left the group and become standalone.
    // Their propagated status/track is now stale — re-poll their real state from the speaker.
    for (const departedId of oldFollowers) {
      if (!newFollowers.has(departedId)) {
        const device = this.speakers.get(departedId)?.device;
        if (device) this.pollInitialState(device, departedId);
      }
    }
  }

  getDevice(hubitatId: string): SonosDevice | undefined {
    return this.speakers.get(hubitatId)?.device;
  }

  getSonosName(hubitatId: string): string | undefined {
    return this.speakers.get(hubitatId)?.name;
  }

  /** Return any ready device — used for household-wide queries like playlist enumeration. */
  getAnyDevice(): SonosDevice | undefined {
    return this.speakers.values().next().value?.device;
  }

  /** The current play queue for a speaker plus the 1-based index of the track playing now.
   * A follower's own queue is empty, so resolve to the group coordinator first — that's where
   * the shared queue and the current-track pointer live. `currentIndex` is 0 when nothing is
   * playing or the position can't be read. Note: Q:0 reflects Sonos's real play order — enabling
   * shuffle physically reorders the queue (and disabling restores the original order), so the
   * items after currentIndex are the genuine up-next under shuffle too. */
  async getQueue(hubitatId: string): Promise<{ items: QueueEntry[]; currentIndex: number }> {
    const coordinatorId = this.coordinatorIfFollower(hubitatId) ?? hubitatId;
    const device = this.speakers.get(coordinatorId)?.device;
    if (!device) return { items: [], currentIndex: 0 };
    const items = await getQueue(device);
    let currentIndex = 0;
    try {
      const posInfo = await device.AVTransportService.GetPositionInfo({ InstanceID: 0 });
      const t = Number(posInfo.Track);
      if (Number.isFinite(t) && t > 0) currentIndex = t;
    } catch {
      // Leave currentIndex at 0 — the frontend then shows the queue from the top with no highlight.
    }
    return { items, currentIndex };
  }

  get deviceCount(): number {
    return this.speakers.size;
  }
}
