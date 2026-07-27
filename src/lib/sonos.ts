import type { Device } from "../model/types";

// The Sonos Advanced Controller reports album art as an HTML snippet like
// `<br><img src="http://<speaker-ip>:1400/getaa?...">`. Pull the absolute URL out of it.
export function albumArtUrl(d: Device): string | null {
  const raw = d.attributes.albumArtURI;
  if (typeof raw !== "string" || !raw) return null;
  const m = raw.match(/src=["']([^"']+)["']/i);
  const url = m?.[1] ?? (raw.startsWith("http") ? raw : null);
  return url && url.startsWith("http") ? url.replaceAll("&amp;", "&") : null;
}

export type RepeatMode = "off" | "all" | "one";

export function repeatMode(d: Device): RepeatMode {
  if (d.attributes.currentRepeatOneMode === "on") return "one";
  if (d.attributes.currentRepeatAllMode === "on") return "all";
  return "off";
}

/** Command to advance the repeat cycle: off -> all -> one -> off. */
export function nextRepeatCommand(mode: RepeatMode): string {
  return mode === "off" ? "repeatAll" : mode === "all" ? "repeatOne" : "repeatNone";
}

export const isShuffleOn = (d: Device) => d.attributes.currentShuffleMode === "on";

/** Only the Advanced driver exposes shuffle/repeat; the built-in Sonos Player does not. */
export const hasShuffleRepeat = (d: Device) =>
  d.commands.includes("shuffleOn") && d.commands.includes("repeatAll");

// Commands that act on GROUP PLAYBACK and only work when sent to the group coordinator.
// The Sonos driver fires these on the target speaker's own websocket using its groupId, but
// Sonos silently drops e.g. skipToPreviousTrack/skipToNextTrack when they arrive on a
// follower's connection — so on a grouped follower they appear dead (the bug the user hit:
// play/next worked on Living Room (coordinator) but not on Kitchen (follower)). Volume/mute
// stay per-speaker and are deliberately NOT in this set.
const GROUP_PLAYBACK_COMMANDS = new Set([
  "play",
  "pause",
  "stop",
  "nextTrack",
  "previousTrack",
  "restartTrack",
  "shuffleOn",
  "shuffleOff",
  "repeatAll",
  "repeatOne",
  "repeatNone",
  "loadPlaylist",
  "loadPlaylistFull",
  "loadFavorite",
  "loadFavoriteFull",
  "setTrack",
]);

/**
 * Resolve which device a command should actually be sent to. For group-playback commands on a
 * grouped follower speaker, that's the group coordinator; otherwise it's the device itself.
 * The coordinator is the speaker sharing this device's `groupId` whose `isGroupCoordinator` is
 * "on" (groupCoordinatorName is unreliable — the driver reports each speaker's own name there).
 */
export function groupCommandTarget(
  devices: Record<string, Device>,
  deviceId: string,
  command: string,
): string {
  if (!GROUP_PLAYBACK_COMMANDS.has(command)) return deviceId;
  const d = devices[deviceId];
  if (!d || d.attributes.isGrouped !== "on" || d.attributes.isGroupCoordinator === "on") {
    return deviceId;
  }
  const groupId = d.attributes.groupId;
  if (!groupId) return deviceId;
  const coordinator = Object.values(devices).find(
    (x) => x.attributes.groupId === groupId && x.attributes.isGroupCoordinator === "on",
  );
  return coordinator?.id ?? deviceId;
}
