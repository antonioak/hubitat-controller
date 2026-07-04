import type { SonosDevice } from "@svrooij/sonos";

export interface ContentEntry {
  id: string | number;
  name: string;
  /** Hubitat command to use when playing this item. */
  play: "loadPlaylist" | "loadFavorite";
}

/** Combined content list: SQ: playlists first, then FV:2 favorites that are NOT playlists. */
export async function getCombinedContent(device: SonosDevice): Promise<ContentEntry[]> {
  const [playlists, favorites] = await Promise.all([
    getPlaylists(device),
    getFavorites(device),
  ]);

  // Playlist IDs after stripping "SQ:" prefix, for dedup
  const playlistIds = new Set(playlists.map((p) => String(p.id)));

  // Only keep favorites that are not already covered by a SQ: playlist entry.
  // FV:2 items whose underlying res references an SQ: playlist show up as duplicates.
  const extraFavorites = favorites.filter((f) => {
    const id = String(f.id);
    // Drop if the raw FV: id contains an SQ: reference or matches a known playlist id
    return !id.includes("SQ:") && !playlistIds.has(id);
  });

  return [...playlists, ...extraFavorites];
}

async function getPlaylists(device: SonosDevice): Promise<ContentEntry[]> {
  try {
    const result = await device.ContentDirectoryService.Browse({
      ObjectID: "SQ:",
      BrowseFlag: "BrowseDirectChildren",
      Filter: "dc:title,res,dc:creator,upnp:artist,upnp:album,upnp:albumArtURI",
      StartingIndex: 0,
      RequestedCount: 100,
      SortCriteria: "",
    });

    const raw = result.Result;
    const items = raw && typeof raw === "string" ? parseDidl(raw) : [];
    return items.map((item, i) => ({
      id: item.id.replace(/^SQ:/, "") || String(i + 1),
      name: item.title,
      play: "loadPlaylist" as const,
    }));
  } catch (err) {
    console.error("[browse] getPlaylists failed:", err);
    return [];
  }
}

async function getFavorites(device: SonosDevice): Promise<ContentEntry[]> {
  try {
    const result = await device.ContentDirectoryService.Browse({
      ObjectID: "FV:2",
      BrowseFlag: "BrowseDirectChildren",
      Filter: "dc:title,res,upnp:class",
      StartingIndex: 0,
      RequestedCount: 100,
      SortCriteria: "",
    });

    const raw = result.Result;
    const items = raw && typeof raw === "string" ? parseDidlWithRes(raw) : [];
    // Sonos reserves FV:2/0, FV:2/1, FV:2/2 for curated content (Trending Now,
    // Discover Sonos Radio, Sonos Presents). User-added favorites get IDs >= 3.
    const userAdded = items.filter((item) => {
      const numericId = Number(item.id.replace(/^FV:2\//, ""));
      return !isNaN(numericId) && numericId >= 3;
    });
    return userAdded.map((item) => ({
      id: item.title,
      name: item.title,
      play: "loadFavorite" as const,
    }));
  } catch (err) {
    console.error("[browse] getFavorites failed:", err);
    return [];
  }
}

interface DidlItem {
  id: string;
  title: string;
  res?: string;
  upnpClass?: string;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function parseDidl(xml: string): DidlItem[] {
  return parseDidlWithRes(xml);
}

function parseDidlWithRes(xml: string): DidlItem[] {
  xml = decodeEntities(xml);
  const items: DidlItem[] = [];
  const itemRe = /<(?:item|container)\s+id="([^"]+)"[^>]*>([\s\S]*?)<\/(?:item|container)>/g;
  const titleRe = /<dc:title>([^<]*)<\/dc:title>/;
  const resRe = /<res[^>]*>([^<]*)<\/res>/;
  const classRe = /<upnp:class>([^<]*)<\/upnp:class>/;
  for (const [, id, inner] of xml.matchAll(itemRe)) {
    const titleMatch = inner.match(titleRe);
    if (titleMatch) {
      const resMatch = inner.match(resRe);
      const classMatch = inner.match(classRe);
      items.push({
        id,
        title: decodeEntities(titleMatch[1]),
        res: resMatch?.[1],
        upnpClass: classMatch?.[1],
      });
    }
  }
  return items;
}
