import { useStore } from "../state/store";
import { deviceLabel } from "../model/house";
import { hasDetail, iconAnim, visualFor } from "../lib/visual";
import { albumArtUrl } from "../lib/sonos";
import { Icon } from "../lib/icons";
import { AlbumArt } from "./AlbumArt";
import type { Device } from "../model/types";

function isAudioDevice(device: Device): boolean {
  const t = device.type?.toLowerCase() ?? "";
  return t.includes("sonos") && !t.includes("group") && !t.includes("favorite");
}

export function DeviceTile({ device }: { device: Device }) {
  const house = useStore((s) => s.house);
  const sendCommand = useStore((s) => s.sendCommand);
  const openDevice = useStore((s) => s.openDevice);
  const openFullscreen = useStore((s) => s.openFullscreen);
  const v = visualFor(device);
  const label = deviceLabel(house, device);

  const wide = v.kind === "audio";
  const art = v.kind === "audio" ? albumArtUrl(device) : null;
  const detail = hasDetail(device, v.kind);
  // Climate has no meaningful on/off, so the whole tile opens its panel.
  const tapOpensDetail = v.kind === "climate";

  const onTap = () => {
    if (tapOpensDetail) return openDevice(device.id);
    switch (v.kind) {
      case "audio":
        sendCommand(device.id, v.active ? "pause" : "play");
        break;
      case "motion":
      case "contact":
      case "sensor":
        break;
      default:
        sendCommand(device.id, v.active ? "off" : "on");
    }
  };

  const className = `tile${wide ? " wide" : ""}${v.active ? " active" : " dim"}`;

  return (
    <button
      className={className}
      style={{ ["--tile-accent" as string]: v.accent }}
      onClick={onTap}
      aria-pressed={tapOpensDetail ? undefined : v.active}
      aria-label={`${label}, ${v.status}`}
    >
      {art ? (
        <AlbumArt url={art} size={44} className="tile-art" />
      ) : (
        <Icon name={v.icon} size={wide ? 24 : 26} className={`tile-icon ${iconAnim(v)}`} />
      )}
      <div style={wide ? { flex: 1 } : undefined}>
        <div className="name">{label}</div>
        <div className="status">{v.status}</div>
      </div>
      {wide && v.active && (
        <div className="eq" aria-hidden>
          <span style={{ animationDelay: "0s" }} />
          <span style={{ animationDelay: "0.2s" }} />
          <span style={{ animationDelay: "0.4s" }} />
          <span style={{ animationDelay: "0.1s" }} />
        </div>
      )}
      {detail && !tapOpensDetail && (
        <span
          className="tile-detail"
          role="button"
          tabIndex={0}
          aria-label={`${label} controls`}
          onClick={(e) => {
            e.stopPropagation();
            if (isAudioDevice(device)) {
              openFullscreen(device.id);
            } else {
              openDevice(device.id);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.stopPropagation();
              if (isAudioDevice(device)) {
                openFullscreen(device.id);
              } else {
                openDevice(device.id);
              }
            }
          }}
        >
          <Icon name="adjustments" size={17} />
        </span>
      )}
    </button>
  );
}
