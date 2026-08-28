// Family-photo slideshow, sourced from a Google Drive folder on the household account. The backend
// lists the image files in the configured folder and proxies their bytes (the browser never sees a
// Google token). The frontend rotates through the returned ids as a slideshow.

import type { GoogleAuth } from "./auth";

const FILES_URL = "https://www.googleapis.com/drive/v3/files";

export interface PhotoRef {
  id: string;
  name: string;
}

export class PhotosService {
  private cache?: { at: number; photos: PhotoRef[] };
  private static readonly CACHE_MS = 5 * 60_000;

  constructor(
    private readonly auth: GoogleAuth,
    private readonly folderId: string,
  ) {}

  /** Image files in the configured Drive folder (cached ~5 min). */
  async listPhotos(): Promise<PhotoRef[]> {
    if (this.cache && Date.now() - this.cache.at < PhotosService.CACHE_MS) return this.cache.photos;

    const token = await this.auth.getAccessToken();
    const params = new URLSearchParams({
      q: `'${this.folderId}' in parents and mimeType contains 'image/' and trashed = false`,
      fields: "files(id,name)",
      pageSize: "200",
      orderBy: "name",
    });
    const res = await fetch(`${FILES_URL}?${params}`, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) throw new Error(`Drive list failed (${res.status}): ${await res.text()}`);
    const photos = ((await res.json()) as { files?: PhotoRef[] }).files ?? [];

    this.cache = { at: Date.now(), photos };
    return photos;
  }

  /** Fetch a single image's bytes for proxying to the browser. */
  async getPhoto(id: string): Promise<{ body: ArrayBuffer; contentType: string } | null> {
    const token = await this.auth.getAccessToken();
    const res = await fetch(`${FILES_URL}/${encodeURIComponent(id)}?alt=media`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      console.warn(`[photos] media fetch failed for ${id} (${res.status})`);
      return null;
    }
    return {
      body: await res.arrayBuffer(),
      contentType: res.headers.get("content-type") ?? "application/octet-stream",
    };
  }
}
