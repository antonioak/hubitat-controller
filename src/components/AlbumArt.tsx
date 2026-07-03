import { useEffect, useState } from "react";
import { Icon } from "../lib/icons";

// Renders album art, falling back to the music icon if there's no URL or the image fails
// to load (e.g. speaker unreachable, or the art URL 404s).
export function AlbumArt({ url, size, className }: { url: string | null; size: number; className?: string }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [url]);

  if (!url || failed) {
    return <Icon name="music" size={Math.round(size * 0.62)} className="tile-icon" />;
  }
  return (
    <img
      src={url}
      alt=""
      className={className}
      onError={() => setFailed(true)}
      style={{ width: size, height: size }}
    />
  );
}
