import { useEffect, useRef, useState } from "react";
import { useStore } from "../state/store";
import { deviceLabel } from "../model/house";
import { deviceKind, iconAnim, visualFor } from "../lib/visual";
import { albumArtUrl, hasShuffleRepeat, isShuffleOn, nextRepeatCommand, repeatMode } from "../lib/sonos";
import { Icon } from "../lib/icons";
import { AlbumArt } from "./AlbumArt";
import type { AttrValue, Device } from "../model/types";

function AppLinkButton({ device }: { device: Device }) {
  const appLinks = useStore((s) => s.appLinks);
  const type = device.type?.toLowerCase() ?? "";
  const link = appLinks.find((a) => type.includes(a.match.toLowerCase()));
  if (!link) return null;
  return (
    <a
      className="app-link-btn"
      href={link.url}
      target="_blank"
      rel="noreferrer"
      aria-label={link.label}
    >
      <Icon name="external-link" size={13} />
      {link.label}
    </a>
  );
}

const num = (v: AttrValue, fallback = 0) => (v == null || v === "" ? fallback : Number(v));

function parseJson<T>(v: AttrValue, fallback: T): T {
  try {
    return typeof v === "string" ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}

/** Range slider with local drag state that commits the value on release. */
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
          // Stream throttled updates so the device follows the drag in real time.
          const now = Date.now();
          if (now - lastSent.current > 180) {
            lastSent.current = now;
            onCommit(next);
          }
        }}
        onPointerUp={() => {
          setDragging(false);
          onCommit(v); // always land on the exact released value
        }}
        onKeyUp={() => onCommit(v)}
      />
      <span className="slider-val">{Math.round(v)}</span>
    </div>
  );
}

function Segmented({
  options,
  value,
  onPick,
}: {
  options: { value: string; label: string }[];
  value: string;
  onPick: (v: string) => void;
}) {
  return (
    <div className="seg-group" role="group">
      {options.map((o) => (
        <button
          key={o.value}
          className={`seg${o.value === value ? " on" : ""}`}
          onClick={() => onPick(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Stepper({ label, value, onStep }: { label: string; value: number; onStep: (d: number) => void }) {
  return (
    <div className="stepper">
      <span className="stepper-label">{label}</span>
      <button aria-label={`Lower ${label}`} onClick={() => onStep(-1)}>
        <Icon name="minus" size={18} />
      </button>
      <span className="stepper-val">{Math.round(value)}°</span>
      <button aria-label={`Raise ${label}`} onClick={() => onStep(1)}>
        <Icon name="plus" size={18} />
      </button>
    </div>
  );
}

const titleCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function isSonosDevice(device: Device): boolean {
  const t = device.type?.toLowerCase() ?? "";
  return t.includes("sonos") && !t.includes("group") && !t.includes("favorite");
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

  // Find the coordinator for this group (may be this device or a peer)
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
    <>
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
    </>
  );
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
  if (!isSonosDevice(device)) return null;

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
    <>
      <label className="ctl-label">{isGrouped ? "Playing on" : "Speakers"}</label>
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
    </>
  );
}

function Controls({ device, send, onManageSpeakers }: { device: Device; send: (c: string, a?: string | number) => void; onManageSpeakers: () => void }) {
  const content = useStore((s) => s.content);
  const allDevices = useStore((s) => s.devices);
  const kind = deviceKind(device);
  const a = device.attributes;
  const on = a.switch === "on";

  if (kind === "light") {
    return (
      <>
        <PowerRow on={on} send={send} />
        <label className="ctl-label">Brightness</label>
        <Slider value={num(a.level, on ? 100 : 0)} onCommit={(v) => send("setLevel", v)} />
      </>
    );
  }

  if (kind === "fan") {
    const speeds = parseJson<string[]>(a.supportedFanSpeeds, ["low", "medium-low", "medium", "medium-high", "high"]);
    const opts = [...speeds, "off"].map((s) => ({ value: s, label: titleCase(s) }));
    return (
      <>
        <PowerRow on={on} send={send} />
        <label className="ctl-label">Speed</label>
        <Segmented options={opts} value={String(a.speed ?? (on ? "" : "off"))} onPick={(v) => send("setSpeed", v)} />
      </>
    );
  }

  if (kind === "audio") {
    const playing = a.status === "playing";
    const muted = a.mute === "muted";
    const track = a.currentTrackName ?? a.trackDescription;
    const artist = a.currentArtistName;
    const rep = repeatMode(device);
    const shuf = isShuffleOn(device);
    const sr = hasShuffleRepeat(device);
    const currentPlaylist = String(a.currentPlaylist ?? "");
    const currentFavorite = String(a.currentFavorite ?? "");
    // Only show chips whose start command this device actually supports.
    const items = content.filter((c) => device.commands.includes(c.play));
    return (
      <>
        <div className="np">
          <AlbumArt url={albumArtUrl(device)} size={64} className="sheet-art" />
          <div className="np-text">
            <div className="np-track">{track ? String(track) : "Nothing playing"}</div>
            {artist && <div className="np-artist">{String(artist)}</div>}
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
          <button aria-label="Previous track" onClick={() => send("previousTrack")}>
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
        {items.length > 0 && (
          <>
            <label className="ctl-label">Favorites</label>
            <div className="fav-list">
              {items.map((c, i) => {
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
          </>
        )}
        <GroupedWith device={device} allDevices={allDevices} onManage={onManageSpeakers} />
        <label className="ctl-label">
          Volume
          <button className="inline-btn" aria-label={muted ? "Unmute" : "Mute"} onClick={() => send(muted ? "unmute" : "mute")}>
            <Icon name={muted ? "volume-off" : "volume"} size={18} />
          </button>
        </label>
        <Slider value={num(a.volume)} onCommit={(v) => send("setVolume", v)} />
      </>
    );
  }

  if (kind === "avr") {
    const inputs = parseJson<Record<string, { code: string; name: string }>>(a.supportedInputs, {});
    const list = Object.values(inputs);
    return (
      <>
        <PowerRow on={on} send={send} />
        <label className="ctl-label">Volume</label>
        <Slider value={num(a.volume)} onCommit={(v) => send("setVolume", v)} />
        {list.length > 0 && (
          <>
            <label className="ctl-label">Input</label>
            <div className="input-grid">
              {list.map((inp) => (
                <button
                  key={inp.name}
                  className={`seg${a.mediaInputSource === inp.name ? " on" : ""}`}
                  onClick={() => send("setInputSource", inp.name)}
                >
                  {inp.name}
                </button>
              ))}
            </div>
          </>
        )}
      </>
    );
  }

  if (kind === "climate") {
    const modes = parseJson<string[]>(a.supportedThermostatModes, ["off", "heat", "cool", "auto"]);
    const mode = String(a.thermostatMode ?? "off");
    const showHeat = mode === "heat" || mode === "auto";
    const showCool = mode === "cool" || mode === "auto";
    return (
      <>
        <div className="climate-now">
          <span className="climate-temp">{Math.round(num(a.temperature))}°</span>
          <span className="climate-meta">
            {a.thermostatOperatingState ? titleCase(String(a.thermostatOperatingState)) : ""}
            {a.humidity != null ? ` · ${Math.round(num(a.humidity))}% humidity` : ""}
          </span>
        </div>
        <label className="ctl-label">Mode</label>
        <Segmented
          options={modes.map((m) => ({ value: m, label: titleCase(m) }))}
          value={mode}
          onPick={(v) => send("setThermostatMode", v)}
        />
        {showHeat && (
          <Stepper
            label="Heat to"
            value={num(a.heatingSetpoint)}
            onStep={(d) => send("setHeatingSetpoint", Math.round(num(a.heatingSetpoint) + d))}
          />
        )}
        {showCool && (
          <Stepper
            label="Cool to"
            value={num(a.coolingSetpoint)}
            onStep={(d) => send("setCoolingSetpoint", Math.round(num(a.coolingSetpoint) + d))}
          />
        )}
      </>
    );
  }

  return null;
}

function PowerRow({ on, send }: { on: boolean; send: (c: string) => void }) {
  return (
    <button className={`power-btn${on ? " on" : ""}`} onClick={() => send(on ? "off" : "on")}>
      <Icon name="power" size={20} />
      {on ? "On" : "Off"}
    </button>
  );
}

export function DeviceDetail() {
  const openId = useStore((s) => s.openDeviceId);
  const device = useStore((s) => (openId ? s.devices[openId] : undefined));
  const allDevices = useStore((s) => s.devices);
  const house = useStore((s) => s.house);
  const close = useStore((s) => s.openDevice);
  const sendCommand = useStore((s) => s.sendCommand);
  const [showSpeakers, setShowSpeakers] = useState(false);

  // Reset speakers panel when opening a different device
  useEffect(() => { setShowSpeakers(false); }, [openId]);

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

  // Cloud thermostats (Ecobee) only show what the hub last polled — changes made in the vendor
  // app don't appear until the hub's next poll. Force a fresh pull when the panel opens.
  useEffect(() => {
    if (!openId) return;
    const d = useStore.getState().devices[openId];
    if (d && deviceKind(d) === "climate" && d.commands.includes("refresh")) {
      sendCommand(openId, "refresh");
    }
  }, [openId, sendCommand]);

  if (!device) return null;
  const v = visualFor(device);
  const send = (c: string, arg?: string | number) => sendCommand(device.id, c, arg);

  return (
    <div className="sheet-overlay" onClick={() => { if (showSpeakers) setShowSpeakers(false); else close(null); }}>
      <div
        className="sheet"
        style={{ ["--tile-accent" as string]: v.accent }}
        role="dialog"
        aria-modal="true"
        aria-label={`${deviceLabel(house, device)} controls`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sheet-head">
          <Icon name={v.icon} size={24} className={`tile-icon ${iconAnim(v)}`} />
          <div style={{ flex: 1 }}>
            <div className="sheet-title">{deviceLabel(house, device)}</div>
            {device.room && <div className="sheet-room">{device.room}</div>}
          </div>
          <AppLinkButton device={device} />
          <button className="sheet-close" aria-label="Close" onClick={() => close(null)}>
            <Icon name="x" size={20} />
          </button>
        </div>
        <div className="sheet-body">
          {showSpeakers
            ? <SpeakersPanel device={device} allDevices={allDevices} send={send} sendTo={(id, c, a) => sendCommand(id, c, a)} />
            : <Controls device={device} send={send} onManageSpeakers={() => setShowSpeakers(true)} />}
        </div>
      </div>
    </div>
  );
}
