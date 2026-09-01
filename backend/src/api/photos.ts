// Family-photo slideshow routes, mounted at the app root:
//
//   GET /photos          → { configured, photos:[{id,name}] } — ids for the slideshow
//   GET /photos/img/:id  → the image bytes
//
// No auth: photos are plain files on the mini-PC. Degrades cleanly — folder missing/empty →
// {configured:false}/[], so the dashboard shows a placeholder rather than an error.

import { Router } from "express";
import type { LocalPhotosService } from "../photos/local";

export function photosRouter(photos?: LocalPhotosService): Router {
  const router = Router();

  router.get("/photos", (_req, res) => {
    if (!photos?.isConfigured()) return res.json({ configured: false, photos: [] });
    try {
      const list = photos.listPhotos();
      res.json({ configured: true, photos: list.map((p) => ({ id: p.id, name: p.name })) });
    } catch (err) {
      console.error("[photos] list failed:", err);
      res.json({ configured: true, photos: [], error: "Could not read the photo folder." });
    }
  });

  router.get("/photos/img/:id", (req, res) => {
    if (!photos?.isConfigured()) return res.sendStatus(404);
    const img = photos.getPhoto(req.params.id);
    if (!img) return res.sendStatus(404);
    res.setHeader("Content-Type", img.contentType);
    res.setHeader("Cache-Control", "public, max-age=3600");
    res.send(img.body);
  });

  return router;
}
