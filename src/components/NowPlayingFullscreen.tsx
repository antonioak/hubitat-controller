import { useEffect, useRef, useState } from "react";
import { useStore } from "../state/store";
import { albumArtUrl, hasShuffleRepeat, isShuffleOn, nextRepeatCommand, repeatMode } from "../lib/sonos";
import { visualFor } from "../lib/visual";
import { Icon } from "../lib/icons";
import { AlbumArt } from "./AlbumArt";
import type { QueueData } from "../api/backend";
import type { AttrValue, Device } from "../model/types";

/** Whole seconds → "m:ss". */
function fmtTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

function Slider({
  value,
  min = 0,
  max = 100,
  onCommit,
}: {
  value: number;
  min?: number;
  max?: number;
  onCommit: (v: number) => void;
}) {
  const [v, setV] = useState(value);
  const [dragging, setDragging] = useState(false);
  const lastSent = useRef(0);
  useEffect(() => {
    if (!dragging) setV(value);
  }, [value, dragging]);

  return (
    <div className="slider-row">
      <input
        type="range"
        min={min}
        max={max}
        step={1}
        value={v}
        onChange={(e) => {
          const next = Number(e.target.value);
          setDragging(true);
          setV(next);
          const now = Date.now();
          if (now - lastSent.current > 180) {
            lastSent.current = now;
            onCommit(next);
          }
        }}
        onPointerUp={() => {
          setDragging(false);
          onCommit(v);
        }}
        onKeyUp={() => onCommit(v)}
      />
      <span className="slider-val">{Math.round(v)}</span>
    </div>
  );
}

const num = (v: AttrValue, fallback = 0) =>
  v == null || v === "" ? fallback : Number(v);

function isSonosDevice(device: Device): boolean {
  const t = device.type?.toLowerCase() ?? "";
  return t.includes("sonos") && !t.includes("group") && !t.includes("favorite");
}

function GroupedWith({
  device,
  allDevices,
  onManage,
}: {
  device: Device;
  allDevices: Record<string, Device>;
  onManage: () => void;
}) {
  const groupId = device.attributes.groupId;
  const isGrouped = device.attributes.isGrouped === "on";

  const peers = isGrouped && groupId
    ? Object.values(allDevices).filter(
        (d) => d.id !== device.id && d.attributes.groupId === groupId,
      )
    : [];

  const totalCount = peers.length + 1;
  const visiblePeers = peers.slice(0, 3);

  return (
    <div className="grouped-speakers">
      <span className="grouped-label">{isGrouped ? "Playing on" : "Speakers"}</span>
      <div className="group-chips">
        {visiblePeers.map((p) => (
          <span key={p.id} className="group-chip">
            <Icon name={p.attributes.isGroupCoordinator === "on" ? "music" : "device-speaker"} size={13} />
            {p.room ?? p.label}
          </span>
        ))}
        <button className="group-chip group-chip-manage" onClick={onManage}>
          <Icon name="device-speaker" size={13} />
          {isGrouped ? `Speakers (${totalCount})` : "Speakers"}
        </button>
      </div>
    </div>
  );
}

function SpeakersPanel({
  device,
  allDevices,
  send,
  sendTo,
}: {
  device: Device;
  allDevices: Record<string, Device>;
  send: (c: string, a?: string | number) => void;
  sendTo: (deviceId: string, c: string, a?: string | number) => void;
}) {
  const groupId = device.attributes.groupId;
  const isGrouped = device.attributes.isGrouped === "on";

  const coordinator = isGrouped && groupId
    ? Object.values(allDevices).find(
        (d) => d.attributes.groupId === groupId && d.attributes.isGroupCoordinator === "on",
      ) ?? device
    : device;

  const inGroup = isGrouped && groupId
    ? Object.values(allDevices).filter(
        (d) => isSonosDevice(d) && d.attributes.groupId === groupId,
      )
    : [device];

  const available = Object.values(allDevices).filter(
    (d) => isSonosDevice(d) && d.id !== device.id && !(isGrouped && groupId && d.attributes.groupId === groupId),
  );

  return (
    <div className="speakers-panel">
      <label className="ctl-label">In this group</label>
      <div className="speakers-list">
        {inGroup.map((d) => (
          <div key={d.id} className="speaker-row">
            <Icon name="device-speaker" size={16} className="speaker-row-icon" />
            <div className="speaker-row-info">
              <span className="speaker-row-name">{d.room ?? d.label}</span>
              {d.attributes.isGroupCoordinator === "on" && (
                <span className="speaker-row-badge">coordinator</span>
              )}
            </div>
            {d.id !== device.id && (
              <button className="speaker-action remove" onClick={() => sendTo(d.id, "leaveGroup")}>
                Remove
              </button>
            )}
            {d.id === device.id && isGrouped && (
              <button className="speaker-action remove" onClick={() => send("leaveGroup")}>
                Leave
              </button>
            )}
          </div>
        ))}
      </div>
      {available.length > 0 && (
        <>
          <label className="ctl-label">Add a speaker</label>
          <div className="speakers-list">
            {available.map((d) => {
              const status = d.attributes.status === "playing" ? "Playing separately" : "Idle";
              return (
                <div key={d.id} className="speaker-row">
                  <Icon name="device-speaker" size={16} className="speaker-row-icon" />
                  <div className="speaker-row-info">
                    <span className="speaker-row-name">{d.room ?? d.label}</span>
                    <span className="speaker-row-sub">{status}</span>
                  </div>
                  <button
                    className="speaker-action add"
                    onClick={() => sendTo(d.id, "joinGroup", coordinator.id)}
                  >
                    Add
                  </button>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

export function NowPlayingFullscreen() {
  const fullscreenId = useStore((s) => s.fullscreenDeviceId);
  const device = useStore((s) => (fullscreenId ? s.devices[fullscreenId] : undefined));
  const allDevices = useStore((s) => s.devices);
  const close = useStore((s) => s.openFullscreen);
  const sendCommand = useStore((s) => s.sendCommand);
  const fetchQueue = useStore((s) => s.fetchQueue);
  const appLinks = useStore((s) => s.appLinks);
  const content = useStore((s) => s.content);
  const backendLive = useStore((s) => s.backendStatus === "live");
  const [showSpeakers, setShowSpeakers] = useState(false);
  const [queueData, setQueueData] = useState<QueueData>({ items: [], currentIndex: 0 });
  // Refs for pinning the now-playing track into view within the queue's scroll area.
  const queueSectionRef = useRef<HTMLDivElement>(null);
  const currentItemRef = useRef<HTMLDivElement>(null);

  // Track position/duration for the progress bar. The backend samples position every ~5s;
  // between samples we interpolate locally so the bar advances smoothly while playing.
  const a = device?.attributes ?? {};
  const playing = a.status === "playing";
  const track = a.currentTrackName ?? a.trackDescription;
  const posSec = num(a.trackPosition, 0);
  const durationSec = num(a.trackDuration, 0);
  const [displayPos, setDisplayPos] = useState(0);
  // Anchor a wall-clock reference each time a fresh backend sample arrives.
  const anchor = useRef({ pos: 0, at: Date.now() });

  useEffect(() => {
    setShowSpeakers(false);
  }, [fullscreenId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (showSpeakers) setShowSpeakers(false);
        else close(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close, showSpeakers]);

  // Re-anchor whenever the backend reports a new position (track change, seek, periodic sample).
  useEffect(() => {
    anchor.current = { pos: posSec, at: Date.now() };
    setDisplayPos(posSec);
  }, [posSec, fullscreenId]);

  // While playing, tick the displayed position forward from the anchor twice a second.
  useEffect(() => {
    if (!playing) {
      setDisplayPos(anchor.current.pos);
      return;
    }
    const t = setInterval(() => {
      const elapsed = anchor.current.pos + (Date.now() - anchor.current.at) / 1000;
      setDisplayPos(durationSec ? Math.min(elapsed, durationSec) : elapsed);
    }, 500);
    return () => clearInterval(t);
  }, [playing, durationSec]);

  // Fetch the play queue when the view opens or the current track changes. Re-fetching on
  // each track change keeps both the queue contents and the current-track pointer fresh, so
  // advancing/going back re-pins the now-playing track to the top.
  useEffect(() => {
    if (!fullscreenId || !device) return;
    let cancelled = false;
    void fetchQueue(device.id).then((q) => {
      if (!cancelled) setQueueData(q);
    });
    return () => {
      cancelled = true;
    };
  }, [fullscreenId, device, track, fetchQueue]);

  // Pin the now-playing track toward the top of the queue's scroll area on open and whenever the
  // current track changes — so the played tracks sit above (scroll up to see them) and up-next is
  // visible below. Keyed on currentIndex/length, not queueData identity, so the periodic position
  // resync doesn't re-pin and fight a manual scroll. queueSectionRef is the independent scroll
  // column on tablet/desktop; on mobile the section isn't its own scroller, so setting scrollTop is
  // a no-op and the page never yanks away from the album art.
  useEffect(() => {
    const section = queueSectionRef.current;
    const cur = currentItemRef.current;
    if (!section || !cur) return;
    const delta = cur.getBoundingClientRect().top - section.getBoundingClientRect().top;
    if (delta !== 0) section.scrollTop += delta;
  }, [fullscreenId, queueData.currentIndex, queueData.items.length]);

  if (!device) return null;

  const muted = a.mute === "muted";
  const artist = a.currentArtistName;
  const rep = repeatMode(device);
  const shuf = isShuffleOn(device);
  const sr = hasShuffleRepeat(device);
  const pct = durationSec ? Math.round((displayPos / durationSec) * 100) : 0;

  // Render the full queue in its stored (Q:0) order and highlight the track playing now, rather
  // than slicing from it (which chopped off everything above the current track). Q:0 is Sonos's
  // real play order — shuffle physically reorders it — so the rows below the current one are the
  // genuine up-next, and the rows above are what already played (kept visible by scrolling).
  // currentIndex is 1-based; 0 (or out of range) means nothing is playing, so show the whole queue
  // with no highlight. A tapped row's 1-based queue position is just its index + 1.
  const { items: queueItems, currentIndex } = queueData;
  const curPos = currentIndex > 0 && currentIndex <= queueItems.length ? currentIndex - 1 : -1;

  // Quick-play "Favorites" chips, ported from the audio detail view. Only show chips whose
  // start command this device actually supports (loadPlaylist / loadFavorite).
  const currentPlaylist = String(a.currentPlaylist ?? "");
  const currentFavorite = String(a.currentFavorite ?? "");
  const favItems = content.filter((c) => device.commands.includes(c.play));

  const send = (c: string, arg?: string | number) => sendCommand(device.id, c, arg);
  const sendTo = (id: string, c: string, a?: string | number) => sendCommand(id, c, a);

  // Smart "previous": restart the current track if we're more than a few seconds in, otherwise
  // go to the previous track — the familiar iPod/Spotify behavior. Restarting needs the backend's
  // seek (Hubitat can't), so without a live backend (or no position yet) fall back to previousTrack.
  const RESTART_THRESHOLD_S = 3;
  const handlePrevious = () => {
    const elapsed = playing ? anchor.current.pos + (Date.now() - anchor.current.at) / 1000 : anchor.current.pos;
    if (backendLive && elapsed > RESTART_THRESHOLD_S) send("restartTrack");
    else send("previousTrack");
  };

  const type = device.type?.toLowerCase() ?? "";
  const appLink = appLinks.find((a) => type.includes(a.match.toLowerCase()));

  return (
    <div className="fullscreen-overlay" onClick={() => { if (showSpeakers) setShowSpeakers(false); else close(null); }}>
      <div
        className="fullscreen-view"
        style={{ ["--tile-accent" as string]: visualFor(device).accent }}
        role="dialog"
        aria-modal="true"
        aria-label="Now playing"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header with grouped speakers */}
        <div className="fullscreen-header">
          <button className="close-btn" aria-label="Close" onClick={() => close(null)}>
            <Icon name="chevron-down" size={20} />
          </button>
          <span className="header-title">Now playing</span>
          <div style={{ width: 20 }} />
        </div>

        {/* Main content */}
        {!showSpeakers ? (
          <div className="fullscreen-content">
            <div className="np-primary">
              <div className="grouped-section">
                <GroupedWith device={device} allDevices={allDevices} onManage={() => setShowSpeakers(true)} />
              </div>

              <div className="np-section">
                <AlbumArt url={albumArtUrl(device)} size={320} className="np-art" />
              </div>

              <div className="track-info">
                <div className="track-title">{track ? String(track) : "Nothing playing"}</div>
                {artist && <div className="track-artist">{String(artist)}</div>}
              </div>

              <div className="progress-section">
                <div className="slider-row">
                  <span className="progress-time">{fmtTime(displayPos)}</span>
                  <input type="range" min="0" max="100" value={pct} disabled style={{ flex: 1 }} />
                  <span className="progress-time">{durationSec ? fmtTime(durationSec) : "--:--"}</span>
                </div>
              </div>

              <div className="transport">
                {sr && (
                  <button
                    className={`transport-side${shuf ? " on" : ""}`}
                    aria-label="Shuffle"
                    aria-pressed={shuf}
                    onClick={() => send(shuf ? "shuffleOff" : "shuffleOn")}
                  >
                    <Icon name="arrows-shuffle" size={20} />
                  </button>
                )}
                <button aria-label="Previous track" onClick={handlePrevious}>
                  <Icon name="player-prev" size={22} />
                </button>
                <button className="transport-main" aria-label={playing ? "Pause" : "Play"} onClick={() => send(playing ? "pause" : "play")}>
                  <Icon name={playing ? "player-pause" : "player-play"} size={26} />
                </button>
                <button aria-label="Next track" onClick={() => send("nextTrack")}>
                  <Icon name="player-next" size={22} />
                </button>
                {sr && (
                  <button
                    className={`transport-side${rep !== "off" ? " on" : ""}`}
                    aria-label={rep === "one" ? "Repeat one" : rep === "all" ? "Repeat all" : "Repeat off"}
                    aria-pressed={rep !== "off"}
                    onClick={() => send(nextRepeatCommand(rep))}
                  >
                    <Icon name={rep === "one" ? "repeat-once" : "repeat"} size={20} />
                  </button>
                )}
              </div>

              {favItems.length > 0 && (
                <div className="fav-section">
                  <label className="ctl-label">Favorites</label>
                  <div className="fav-list">
                    {favItems.map((c, i) => {
                      const current = c.play === "loadFavorite" ? currentFavorite : currentPlaylist;
                      const active = !!c.label && current.endsWith(c.label);
                      return (
                        <button
                          key={`${c.play}:${c.number}:${i}`}
                          className={`chip${active ? " flash" : ""}`}
                          onClick={() => {
                            send(c.play, c.number);
                            // Restore shuffle/repeat after a brief delay — loadPlaylist resets them.
                            setTimeout(() => {
                              if (sr) {
                                send(shuf ? "shuffleOn" : "shuffleOff");
                                send(rep === "all" ? "repeatAll" : rep === "one" ? "repeatOne" : "repeatNone");
                              }
                            }, 1000);
                          }}
                        >
                          <Icon name={c.icon ?? "music"} size={16} color="var(--accent)" />
                          <span>{c.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="volume-section">
                <label className="ctl-label">
                  Volume
                  <button className="inline-btn" aria-label={muted ? "Unmute" : "Mute"} onClick={() => send(muted ? "unmute" : "mute")}>
                    <Icon name={muted ? "volume-off" : "volume"} size={18} />
                  </button>
                </label>
                <Slider value={num(a.volume)} onCommit={(v) => send("setVolume", v)} />
              </div>
            </div>

            <div className="queue-section" ref={queueSectionRef}>
              <label className="ctl-label">Queue</label>
              <div className="queue-list">
                {queueItems.length === 0 ? (
                  <div className="queue-placeholder">
                    <span className="queue-empty">Queue is empty</span>
                  </div>
                ) : (
                  queueItems.map((item, i) => {
                    const isCurrent = i === curPos;
                    if (isCurrent) {
                      return (
                        <div key={`${item.title}:${i}`} ref={currentItemRef} className="queue-item current">
                          <span className="queue-item-title">{item.title}</span>
                          <span className="queue-item-now">
                            Now playing{item.artist ? ` · ${item.artist}` : ""}
                          </span>
                        </div>
                      );
                    }
                    return (
                      <button
                        key={`${item.title}:${i}`}
                        type="button"
                        className="queue-item queue-item-btn"
                        onClick={() => send("setTrack", i + 1)}
                      >
                        <span className="queue-item-title">{item.title}</span>
                        {item.artist && <span className="queue-item-artist">{item.artist}</span>}
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {appLink && (
              <a
                className="sonos-app-link"
                href={appLink.url}
                target="_blank"
                rel="noreferrer"
                aria-label={appLink.label}
              >
                <Icon name="external-link" size={13} />
                {appLink.label}
              </a>
            )}
          </div>
        ) : (
          <SpeakersPanel device={device} allDevices={allDevices} send={send} sendTo={sendTo} />
        )}
      </div>
    </div>
  );
}
