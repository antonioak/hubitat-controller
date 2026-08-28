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

  // Favorites and playlists live in different id namespaces (FV:2/N vs SQ:N), so we can't
  // dedup by id. A Sonos playlist saved as a favorite would surface in both lists — drop
  // those by matching title (getFavorites already discards SQ-referencing favorites, so this
  // is just a belt-and-suspenders guard).
  const playlistNames = new Set(playlists.map((p) => p.name.toLowerCase()));
  const extraFavorites = favorites.filter((f) => !playlistNames.has(f.name.toLowerCase()));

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
    const userAdded = items.filter((item) => {
      // Sonos reserves FV:2/0, FV:2/1, FV:2/2 for curated content (Trending Now,
      // Discover Sonos Radio, Sonos Presents). User-added favorites get IDs >= 3.
      const numericId = Number(item.id.replace(/^FV:2\//, ""));
      if (isNaN(numericId) || numericId < 3) return false;
      // Drop folder-type shortcuts (e.g. Amazon Music "My Music" / "Playlists"). These are
      // browse containers, not tracks — the driver can't play them. The container class lives
      // in the still-encoded inner <r:resMD> metadata, so match the class substring directly.
      if ((item.inner ?? "").includes("object.container")) return false;
      // Drop favorites that are really Sonos playlists — they surface separately under SQ:.
      if ((item.inner ?? "").includes("SQ:")) return false;
      return true;
    });
    return userAdded.map((item) => ({
      // The Hubitat driver's loadFavorite takes the numeric FV:2 id (mirrors loadPlaylist,
      // which takes the numeric SQ id). Passing the title matched nothing and silently failed.
      id: item.id.replace(/^FV:2\//, ""),
      name: item.title,
      play: "loadFavorite" as const,
    }));
  } catch (err) {
    console.error("[browse] getFavorites failed:", err);
    return [];
  }
}

export interface QueueEntry {
  title: string;
  artist?: string;
  album?: string;
}

/** Browse the speaker's current play queue (Q:0). A follower's own queue is empty —
 * callers must resolve to the group coordinator before browsing. */
export async function getQueue(device: SonosDevice): Promise<QueueEntry[]> {
  try {
    const result = await device.ContentDirectoryService.Browse({
      ObjectID: "Q:0",
      BrowseFlag: "BrowseDirectChildren",
      Filter: "dc:title,dc:creator,upnp:artist,upnp:album",
      StartingIndex: 0,
      RequestedCount: 200,
      SortCriteria: "",
    });
    const raw = result.Result;
    return raw && typeof raw === "string" ? parseQueueDidl(raw) : [];
  } catch (err) {
    console.error("[browse] getQueue failed:", err);
    return [];
  }
}

function parseQueueDidl(xml: string): QueueEntry[] {
  xml = decodeEntities(xml);
  const items: QueueEntry[] = [];
  const itemRe = /<item\s+id="[^"]*"[^>]*>([\s\S]*?)<\/item>/g;
  const titleRe = /<dc:title>([^<]*)<\/dc:title>/;
  const creatorRe = /<dc:creator>([^<]*)<\/dc:creator>/;
  const artistRe = /<upnp:artist[^>]*>([^<]*)<\/upnp:artist>/;
  const albumRe = /<upnp:album>([^<]*)<\/upnp:album>/;
  for (const [, inner] of xml.matchAll(itemRe)) {
    const title = inner.match(titleRe)?.[1];
    if (!title) continue;
    const artist = inner.match(creatorRe)?.[1] ?? inner.match(artistRe)?.[1];
    const album = inner.match(albumRe)?.[1];
    items.push({
      title: decodeEntities(title),
      artist: artist ? decodeEntities(artist) : undefined,
      album: album ? decodeEntities(album) : undefined,
    });
  }
  return items;
}

interface DidlItem {
  id: string;
  title: string;
  res?: string;
  upnpClass?: string;
  /** Raw inner markup of the <item>/<container> (incl. still-encoded <r:resMD>), for
   *  inspecting nested metadata like the underlying object.container class. */
  inner?: string;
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
        inner,
      });
    }
  }
  return items;
}
