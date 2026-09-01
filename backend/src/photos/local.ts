// Family-photo slideshow sourced from a local folder on the mini-PC — no Google, no auth, no token
// expiry. The backend lists renderable image files in the configured directory and serves their
// bytes; the frontend rotates through the returned ids (one per day). Ids are base64url-encoded
// filenames so they're URL-safe; getPhoto rejects anything that resolves outside the folder.
//
// HEIC/HEIF/TIFF/BMP are deliberately excluded — browsers can't render them, so they'd show as a
// broken image in the slideshow (this bit the user before, with iPhone HEIC exports).

import fs from "fs";
import path from "path";

const CONTENT_TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
};
const RENDERABLE = new Set(Object.keys(CONTENT_TYPES));

export interface PhotoRef {
  id: string;
  name: string;
}

const encodeId = (name: string): string => Buffer.from(name, "utf8").toString("base64url");
const decodeId = (id: string): string => Buffer.from(id, "base64url").toString("utf8");

export class LocalPhotosService {
  private cache?: { at: number; photos: PhotoRef[] };
  private static readonly CACHE_MS = 60_000;

  constructor(private readonly dir: string) {}

  /** True when the configured folder exists — otherwise the card shows an "add photos" placeholder. */
  isConfigured(): boolean {
    try {
      return fs.statSync(this.dir).isDirectory();
    } catch {
      return false;
    }
  }

  /** Renderable image files in the folder (cached ~60s), sorted by name for a stable order. */
  listPhotos(): PhotoRef[] {
    if (this.cache && Date.now() - this.cache.at < LocalPhotosService.CACHE_MS) return this.cache.photos;
    const photos = fs
      .readdirSync(this.dir, { withFileTypes: true })
      .filter((e) => e.isFile() && RENDERABLE.has(path.extname(e.name).toLowerCase()))
      .map((e) => ({ id: encodeId(e.name), name: e.name }))
      .sort((a, b) => a.name.localeCompare(b.name));
    this.cache = { at: Date.now(), photos };
    return photos;
  }

  /** One image's bytes for serving to the browser. Rejects ids that escape the folder. */
  getPhoto(id: string): { body: Buffer; contentType: string } | null {
    let name: string;
    try {
      name = decodeId(id);
    } catch {
      return null;
    }
    // Must resolve to a file directly inside the configured folder — no path traversal.
    const full = path.resolve(this.dir, name);
    if (path.dirname(full) !== path.resolve(this.dir)) return null;
    const ext = path.extname(full).toLowerCase();
    if (!RENDERABLE.has(ext)) return null;
    try {
      return { body: fs.readFileSync(full), contentType: CONTENT_TYPES[ext] };
    } catch {
      return null;
    }
  }
}
