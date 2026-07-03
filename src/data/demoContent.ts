import type { ContentItem } from "../model/types";

// Sample "quick play" chips used in demo mode so the audio panel is alive with no hub.
// Real deployments supply their own list in shc-config.json (`content`).
export const DEMO_CONTENT: ContentItem[] = [
  { play: "loadPlaylist", number: 1, label: "Chill Mix", icon: "music" },
  { play: "loadPlaylist", number: 2, label: "Focus", icon: "music" },
  { play: "loadPlaylist", number: 3, label: "Top Hits", icon: "music" },
];
